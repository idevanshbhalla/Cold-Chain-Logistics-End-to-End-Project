import os
import hashlib
import json
import time
import sys
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

import pandas as pd
import pypdf
from dotenv import load_dotenv
from pinecone import Pinecone, ServerlessSpec
from langchain_core.documents import Document
from langchain_huggingface import HuggingFaceEmbeddings
from langchain_openai import OpenAIEmbeddings
from langchain_pinecone import PineconeVectorStore
from langchain_text_splitters import MarkdownHeaderTextSplitter, RecursiveCharacterTextSplitter

os.environ["HF_HUB_DISABLE_SYMLINKS_WARNING"] = "true"

script_dir = Path(__file__).resolve().parent
project_root = script_dir.parent
load_dotenv(project_root / ".env")

PINECONE_API_KEY = os.getenv("PINECONE_API_KEY")
if not PINECONE_API_KEY:
    raise ValueError("Missing PINECONE_API_KEY in .env")

# Setup clean production data cache path
cache_dir = project_root / "data" / "cache"
cache_dir.mkdir(parents=True, exist_ok=True)
HASH_CACHE_FILE = cache_dir / "ingestion_hash_cache.json"

hash_cache = {}
if HASH_CACHE_FILE.exists():
    try:
        with open(HASH_CACHE_FILE, "r", encoding="utf-8") as f:
            hash_cache = json.load(f)
    except Exception:
        hash_cache = {}

# ==========================================
# 2. DYNAMIC ENVIRONMENT ROUTING
# ==========================================
EMBEDDINGS_MODEL_SETTING = os.getenv("EMBEDDINGS_MODEL", "LOCAL").strip().upper()

if EMBEDDINGS_MODEL_SETTING == "OPENAI":
    print("🤖 Mode: Utilizing Cloud OpenAI Embeddings (1536 Dim)...")
    embeddings = OpenAIEmbeddings()
    INDEX_NAME = "fde-sop-index-openai"
    TARGET_DIMENSION = 1536
else:
    local_model_target = (
        os.getenv("LOCAL_EMBEDDING_MODEL")
        or os.getenv("Local_Embedding_model")
        or "BAAI/bge-m3"
    ).strip()

    print(f"🤗 Mode: Local Fallback Settings Activated. Launching [{local_model_target}]")
    embeddings = HuggingFaceEmbeddings(
        model_name=local_model_target,
        model_kwargs={"device": "cpu"},
    )
    INDEX_NAME = "fde-sop-index-local"
    TARGET_DIMENSION = 1024

# ===========================
# 3. PINECONE PROVISIONING
# ===========================
print(f"Connecting to Pinecone Index Target: [{INDEX_NAME}]...")
pc = Pinecone(api_key=PINECONE_API_KEY)

existing_indexes = pc.list_indexes().names()
PINECONE_CLOUD = os.getenv("PINECONE_CLOUD", "aws").strip().lower()
PINECONE_REGION = os.getenv("PINECONE_REGION", "us-east-1").strip()

if INDEX_NAME in existing_indexes:
    desc = pc.describe_index(INDEX_NAME)
    if desc.dimension != TARGET_DIMENSION:
        print(f"⚠️ Purging mismatched {desc.dimension} dim index...")
        pc.delete_index(INDEX_NAME)
        existing_indexes = [name for name in existing_indexes if name != INDEX_NAME]

if INDEX_NAME not in existing_indexes:
    print(
        f"Creating isolated target index: {INDEX_NAME} "
        f"({TARGET_DIMENSION} Dim, {PINECONE_CLOUD}/{PINECONE_REGION})..."
    )
    pc.create_index(
        name=INDEX_NAME,
        dimension=TARGET_DIMENSION,
        metric="cosine",
        spec=ServerlessSpec(cloud=PINECONE_CLOUD, region=PINECONE_REGION),
    )

print("Waiting for the Pinecone index to become ready...")
deadline = time.monotonic() + 300
while True:
    description = pc.describe_index(INDEX_NAME)
    status = getattr(description, "status", None)
    ready = getattr(status, "ready", None) if status is not None else None
    if ready is True:
        break
    if time.monotonic() >= deadline:
        raise TimeoutError(f"Pinecone index '{INDEX_NAME}' did not become ready within 5 minutes")
    time.sleep(5)

index_client = pc.Index(INDEX_NAME)
vector_store = PineconeVectorStore(index_name=INDEX_NAME, embedding=embeddings)

# ================================
# 4. ROBUST POLYMORPHIC PARSER
# ================================

def parse_and_chunk_document(doc_path: Path) -> list[Document]:
    ext = doc_path.suffix.lower()
    raw_chunks: list[Document] = []
    text_splitter = RecursiveCharacterTextSplitter(chunk_size=600, chunk_overlap=60)

    if ext == ".md":
        headers_to_split_on = [("#", "Header_1"), ("##", "Header_2"), ("###", "Header_3")]
        md_splitter = MarkdownHeaderTextSplitter(headers_to_split_on=headers_to_split_on)
        raw_text = doc_path.read_text(encoding="utf-8")
        header_docs = md_splitter.split_text(raw_text)
        raw_chunks = text_splitter.split_documents(header_docs)

    elif ext == ".txt":
        raw_text = doc_path.read_text(encoding="utf-8")
        raw_docs = [Document(page_content=raw_text)]
        raw_chunks = text_splitter.split_documents(raw_docs)

    elif ext == ".pdf":
        pdf_docs = []
        try:
            with open(doc_path, "rb") as f:
                reader = pypdf.PdfReader(f)
                for page_num, page in enumerate(reader.pages):
                    page_text = page.extract_text()
                    if page_text and page_text.strip():
                        pdf_docs.append(
                            Document(
                                page_content=page_text,
                                metadata={"page_number": page_num + 1},
                            )
                        )
            raw_chunks = text_splitter.split_documents(pdf_docs)
        except Exception as e:
            print(f"❌ Error parsing PDF {doc_path.name}: {e}")
            return []

    elif ext in [".csv", ".xlsx"]:
        try:
            df = pd.read_csv(doc_path) if ext == ".csv" else pd.read_excel(doc_path)
        except Exception as e:
            print(f"❌ Error reading table: {e}")
            return []

        table_docs = []
        for idx, row in df.iterrows():
            row_dict = row.to_dict()
            row_items = [
                f"{str(col)}: {str(val)}"
                for col, val in row_dict.items()
                if pd.notna(val) and str(val).strip() != ""
            ]
            if row_items:
                row_text = " | ".join(row_items)
                table_docs.append(
                    Document(page_content=row_text, metadata={"row_index": int(idx)})
                )
        raw_chunks = text_splitter.split_documents(table_docs)

    valid_chunks = []
    for chunk in raw_chunks:
        clean_text = chunk.page_content.strip()
        if clean_text:
            chunk.page_content = clean_text
            valid_chunks.append(chunk)

    return valid_chunks


# =====================================
# 5. INCREMENTAL PIPELINE WITH BATCHING
# =====================================

policy_dir = project_root / "data" / "policy"
if not policy_dir.exists():
    policy_dir.mkdir(parents=True, exist_ok=True)

target_patterns = ["*.md", "*.txt", "*.pdf", "*.csv", "*.xlsx"]
current_files = {}

for pattern in target_patterns:
    for file_path in policy_dir.glob(pattern):
        current_files[file_path.name] = file_path

print(f"Found {len(current_files)} policy file(s) in {policy_dir}...")

# Preserve the cache for unchanged and failed files.  The identity includes the
# active index and embedding configuration, forcing re-ingestion after resets or mode changes.
updated_cache = dict(hash_cache) if isinstance(hash_cache, dict) else {}
cache_modified = False

cached_filenames = set(updated_cache.keys())
current_filenames = set(current_files.keys())
deleted_files = cached_filenames - current_filenames

for deleted_file in deleted_files:
    print(f"🗑️ Detected deleted file {deleted_file}. Purging from Pinecone...")
    try:
        index_client.delete(filter={"source_file": {"$eq": deleted_file}})
        updated_cache.pop(deleted_file, None)
        cache_modified = True
    except Exception as e:
        print(f"❌ Failed to purge {deleted_file}: {e}")

embedding_identity = EMBEDDINGS_MODEL_SETTING
if EMBEDDINGS_MODEL_SETTING != "OPENAI":
    embedding_identity = f"LOCAL:{local_model_target}"

for file_name, file_path in current_files.items():
    file_bytes = file_path.read_bytes()
    file_hash = hashlib.md5(file_bytes).hexdigest()
    cache_identity = f"{INDEX_NAME}:{embedding_identity}:{file_hash}"

    if updated_cache.get(file_name) == cache_identity:
        print(f"✨ Skipped (Unchanged): {file_name}")
        continue

    print(f"🔄 Processing updates: {file_name}...")

    try:
        try:
            index_client.delete(filter={"source_file": {"$eq": file_name}})
        except Exception:
            pass

        chunks = parse_and_chunk_document(file_path)
        if not chunks:
            print(f"  ⚠️ No valid text chunks extracted from {file_name}.")
            continue

        explicit_ids = []
        for idx, chunk in enumerate(chunks):
            chunk.metadata["source_file"] = file_name
            chunk.metadata["file_format"] = file_path.suffix.replace(".", "").upper()
            chunk.metadata["document_type"] = "Compliance Asset"
            explicit_ids.append(f"{file_name}-chunk-{idx}")

        batch_size = 100
        total_chunks = len(chunks)
        print(f"  📤 Upserting {total_chunks} chunk(s) in batches of {batch_size}...")

        for i in range(0, total_chunks, batch_size):
            batch_docs = chunks[i : i + batch_size]
            batch_ids = explicit_ids[i : i + batch_size]
            vector_store.add_documents(documents=batch_docs, ids=batch_ids)

        updated_cache[file_name] = cache_identity
        cache_modified = True

    except Exception as e:
        print(f"❌ Error during ingestion of {file_name}: {e}")

# ==========================================
# 6. SYNC HASH CACHE
# ==========================================
if cache_modified:
    with open(HASH_CACHE_FILE, "w", encoding="utf-8") as f:
        json.dump(updated_cache, f, indent=4)
    print("✅ Ingestion & cache update complete.")
else:
    print("🌴 Index is already up-to-date.")