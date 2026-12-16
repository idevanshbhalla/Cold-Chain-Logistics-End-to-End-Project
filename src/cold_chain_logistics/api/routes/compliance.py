from __future__ import annotations

import hashlib
import json
import time

from fastapi import APIRouter, Depends, HTTPException

from ... import agent_tools
from ...config import env, get_settings
from ..dependencies import TTLCache, get_cache
from ..schemas import ComplianceDocumentsResponse, ComplianceSearchRequest, ComplianceSearchResponse
from .health import _EMBED_MODELS, _INDEXES

router = APIRouter(prefix="/api/compliance", tags=["compliance"])

POLICY_PATTERNS = ("*.md", "*.txt", "*.pdf", "*.csv", "*.xlsx")


def _load_hash_cache() -> dict[str, str]:
    path = get_settings().hash_cache_file
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


@router.get("/documents", response_model=ComplianceDocumentsResponse,
            summary="Policy files on disk, their ingestion state and the active Pinecone index")
def documents(cache: TTLCache = Depends(get_cache)) -> dict:
    s = get_settings()
    index_name = _INDEXES.get(s.embeddings_provider)
    hash_cache = _load_hash_cache()

    docs = []
    files = sorted({p for pattern in POLICY_PATTERNS for p in s.policy_dir.glob(pattern)}) if s.policy_dir.exists() else []
    for path in files:
        content_hash = hashlib.md5(path.read_bytes()).hexdigest()
        cached = hash_cache.get(path.name)
        cached_index = cached.split(":", 1)[0] if cached else None
        cached_hash = cached.rsplit(":", 1)[-1] if cached else None
        if cached and cached_index == index_name and cached_hash == content_hash:
            status = "indexed"
        elif cached and cached_index == index_name:
            status = "changed_since_ingestion"
        else:
            status = "not_ingested"
        stat = path.stat()
        docs.append({
            "file_name": path.name, "file_format": path.suffix.lstrip(".").upper(),
            "size_bytes": stat.st_size, "modified_at": stat.st_mtime, "content_hash": content_hash,
            "ingestion_status": status, "cached_index": cached_index,
        })

    def stats():
        from pinecone import Pinecone

        st = Pinecone(api_key=env("PINECONE_API_KEY")).Index(index_name).describe_index_stats()
        return {"dimension": st.dimension, "count": st.total_vector_count}

    index_error = None
    try:
        info = cache.get_or_set(("pinecone_stats", index_name), stats) if s.pinecone_configured else None
        if info is None:
            index_error = "PINECONE_API_KEY is not configured."
    except Exception as exc:
        info, index_error = None, f"Pinecone unavailable: {type(exc).__name__}"

    return {
        "documents": docs,
        "index_name": index_name,
        "embedding_provider": s.embeddings_provider,
        "embedding_model": _EMBED_MODELS.get(s.embeddings_provider),
        "index_dimension": info["dimension"] if info else None,
        "index_vector_count": info["count"] if info else None,
        "index_error": index_error,
    }


@router.post("/search", response_model=ComplianceSearchResponse,
             summary="Semantic search over the SOP index (retrieval only, no LLM)")
def search(body: ComplianceSearchRequest) -> dict:
    t0 = time.perf_counter()
    try:
        passages = agent_tools.search_sop_passages(body.query, k=body.k)
    except Exception as exc:
        raise HTTPException(503, detail=f"Vector search unavailable ({type(exc).__name__}).") from exc
    info = agent_tools.vector_store_info()
    return {
        "query": body.query,
        "index_name": info.get("index_name"),
        "embedding_identity": info.get("embedding_identity"),
        "passages": passages,
        "latency_ms": int((time.perf_counter() - t0) * 1000),
    }
