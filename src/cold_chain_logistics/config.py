"""Central, environment-based configuration.

Values come from the project's .env file. Each setting accepts the canonical
UPPER_CASE name and the older mixed-case names used earlier in the project
(Agent_llm, Groq_model), because Windows reads env vars case-insensitively but
Linux (the EC2 deployment) does not.
"""

from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parents[2]
load_dotenv(PROJECT_ROOT / ".env")


def env(*names: str, default: str | None = None) -> str | None:
    for name in names:
        value = os.getenv(name)
        if value is not None and value.strip() != "":
            return value.strip()
    return default


class Settings:
    def __init__(self) -> None:
        self.sql_host = env("SQL_SERVER_HOST", default="localhost")
        self.sql_port = env("SQL_SERVER_PORT", default="1433")
        self.sql_database = env("SQL_DATABASE", default="ColdChainDB")
        self.sql_agent_user = env("SQL_AGENT_USER", default="USER_FDE_RO")
        self.sql_agent_password = env("SQL_AGENT_PASSWORD")
        self.sql_query_timeout_s = int(env("SQL_QUERY_TIMEOUT_S", default="15"))
        self.sql_login_timeout_s = int(env("SQL_LOGIN_TIMEOUT_S", default="5"))

        self.llm_provider = (env("AGENT_LLM", "Agent_llm", default="OLLAMA") or "OLLAMA").upper()
        self.groq_model = env("GROQ_MODEL", "Groq_model", default="openai/gpt-oss-120b")
        self.ollama_model = env("OLLAMA_MODEL", default="qwen2.5:7b")

        self.embeddings_provider = (env("EMBEDDINGS_MODEL", default="LOCAL") or "LOCAL").upper()
        self.pinecone_configured = bool(env("PINECONE_API_KEY"))

        self.cors_origins = [
            o.strip()
            for o in (env("API_CORS_ORIGINS", default="http://localhost:5173,http://127.0.0.1:5173") or "").split(",")
            if o.strip()
        ]
        self.observability_db = PROJECT_ROOT / "data" / "observability" / "agent_runs.sqlite3"
        self.policy_dir = PROJECT_ROOT / "data" / "policy"
        self.hash_cache_file = PROJECT_ROOT / "data" / "cache" / "ingestion_hash_cache.json"
        self.system_prompt_file = PROJECT_ROOT / "src" / "prompts" / "system_prompt.txt"

    @property
    def llm_model(self) -> str | None:
        return self.groq_model if self.llm_provider == "GROQ" else self.ollama_model


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
