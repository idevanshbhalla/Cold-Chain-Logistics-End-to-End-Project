from __future__ import annotations

import asyncio
import time

import requests
from fastapi import APIRouter, Depends, Request

from ...config import env, get_settings
from .. import telemetry
from ..dependencies import AgentHandle, get_agent
from ..schemas import ComponentStatus, SystemStatus

router = APIRouter(tags=["system"])

_EMBED_MODELS = {"CLOUDFLARE": "@cf/baai/bge-large-en-v1.5", "LOCAL": "BAAI/bge-m3"}
_INDEXES = {"CLOUDFLARE": "fde-sop-cloudflare", "LOCAL": "fde-sop-index-local"}


def _timed(name: str, fn) -> ComponentStatus:
    t0 = time.perf_counter()
    try:
        detail = fn()
        return ComponentStatus(name=name, status="ok", latency_ms=int((time.perf_counter() - t0) * 1000), detail=detail)
    except Exception as exc:
        return ComponentStatus(name=name, status="down", latency_ms=int((time.perf_counter() - t0) * 1000),
                               detail=f"{type(exc).__name__}: {str(exc).splitlines()[0][:160]}")


def check_sql() -> ComponentStatus:
    s = get_settings()

    def run():
        telemetry.ping()
        return f"{s.sql_host}:{s.sql_port}/{s.sql_database} as {s.sql_agent_user}"

    return _timed("sql_server", run)


def check_pinecone() -> ComponentStatus:
    s = get_settings()
    if not s.pinecone_configured:
        return ComponentStatus(name="pinecone", status="not_configured", detail="PINECONE_API_KEY missing")
    index = _INDEXES.get(s.embeddings_provider)

    def run():
        from pinecone import Pinecone

        stats = Pinecone(api_key=env("PINECONE_API_KEY")).Index(index).describe_index_stats()
        return f"{index}: {stats.total_vector_count} vectors, {stats.dimension} dim"

    return _timed("pinecone", run)


def check_weather() -> ComponentStatus:
    def run():
        r = requests.get("https://api.open-meteo.com/v1/forecast",
                         params={"latitude": 33.77, "longitude": -118.19, "current": "temperature_2m"}, timeout=5)
        r.raise_for_status()
        return "Open-Meteo reachable"

    return _timed("weather_api", run)


@router.get("/api/health")
def health(request: Request) -> dict:
    return {"status": "ok", "agent_ready": request.app.state.agent.ready, "ts": time.time()}


_STATUS_TTL_S = 30
_status_cache: dict[str, tuple[float, list[ComponentStatus]]] = {}
_status_lock = asyncio.Lock()


@router.get("/api/system/status", response_model=SystemStatus)
async def system_status(refresh: bool = False, agent: AgentHandle = Depends(get_agent)) -> SystemStatus:
    """Live connectivity checks, cached for 30 s (use refresh=true to force)."""
    s = get_settings()
    async with _status_lock:
        hit = _status_cache.get("status")
        if hit and not refresh and time.time() - hit[0] < _STATUS_TTL_S:
            checked_at, components = hit
        else:
            results = await asyncio.gather(
                asyncio.to_thread(check_sql), asyncio.to_thread(check_pinecone), asyncio.to_thread(check_weather)
            )
            llm = ComponentStatus(
                name="llm",
                status="ok" if agent.ready else "down",
                detail=(f"{agent.provider} client initialised (not probed, to save quota)" if agent.ready
                        else f"Agent failed to load: {agent.load_error}"),
            )
            api = ComponentStatus(name="backend_api", status="ok", latency_ms=0, detail="FastAPI responding")
            checked_at, components = time.time(), [api, *results, llm]
            _status_cache["status"] = (checked_at, components)
    return SystemStatus(
        components=components,
        llm_provider=agent.provider or s.llm_provider,
        llm_model=agent.model or s.llm_model,
        embedding_provider=s.embeddings_provider,
        embedding_model=_EMBED_MODELS.get(s.embeddings_provider),
        pinecone_index=_INDEXES.get(s.embeddings_provider),
        sql_host=s.sql_host,
        sql_database=s.sql_database,
        sql_identity=s.sql_agent_user,
        agent_ready=agent.ready,
        checked_at=checked_at,
    )
