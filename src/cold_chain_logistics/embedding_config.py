import os


def get_embedding_config():
    """Return (embeddings, index_name, dimension, embedding_identity) for EMBEDDINGS_MODEL.

    Provider libraries are imported inside each branch so that choosing CLOUDFLARE
    never loads torch / sentence-transformers into memory.
    """

    provider = os.getenv("EMBEDDINGS_MODEL", "LOCAL").strip().upper()

    if provider == "CLOUDFLARE":
        from langchain_cloudflare import CloudflareWorkersAIEmbeddings

        account_id = os.getenv("CLOUDFLARE_ACCOUNT_ID")
        api_token = os.getenv("CLOUDFLARE_API_TOKEN")
        if not account_id or not api_token:
            raise ValueError("EMBEDDINGS_MODEL=CLOUDFLARE needs CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in .env")

        model_name = "@cf/baai/bge-large-en-v1.5"
        embeddings = CloudflareWorkersAIEmbeddings(
            account_id=account_id,
            api_token=api_token,
            model_name=model_name,
        )
        index_name = "fde-sop-cloudflare"
        dimension = 1024

    elif provider == "LOCAL":
        from langchain_huggingface import HuggingFaceEmbeddings

        model_name = "BAAI/bge-m3"
        embeddings = HuggingFaceEmbeddings(
            model_name=model_name,
            model_kwargs={"device": "cpu"},
        )
        index_name = "fde-sop-index-local"
        dimension = 1024

    else:
        raise ValueError(f"Unsupported embedding provider: {provider}")

    embedding_identity = f"{provider}:{model_name}"

    return embeddings, index_name, dimension, embedding_identity
