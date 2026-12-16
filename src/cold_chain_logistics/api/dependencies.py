"""Shared application state and request dependencies."""

from __future__ import annotations

import asyncio
import logging
import threading
import time
from dataclasses import dataclass, field
from datetime import date
from typing import Any, Callable

from fastapi import HTTPException, Query, Request

from .observability import RunStore
from .telemetry import Filters

log = logging.getLogger("coldchain.api")


class TTLCache:
    """Small in-process cache for analytics: the telemetry is historical, so results
    only change when the table is re-ingested."""

    def __init__(self, ttl_s: float, max_items: int = 256) -> None:
        self.ttl_s = ttl_s
        self.max_items = max_items
        self._data: dict[Any, tuple[float, Any]] = {}
        self._lock = threading.Lock()

    def get_or_set(self, key: Any, factory: Callable[[], Any]) -> Any:
        now = time.time()
        with self._lock:
            hit = self._data.get(key)
            if hit and now - hit[0] < self.ttl_s:
                return hit[1]
        value = factory()
        with self._lock:
            if len(self._data) >= self.max_items:
                oldest = min(self._data, key=lambda k: self._data[k][0])
                self._data.pop(oldest, None)
            self._data[key] = (now, value)
        return value

    def clear(self) -> None:
        with self._lock:
            self._data.clear()


@dataclass
class AgentHandle:
    agent: Any = None
    provider: str | None = None
    model: str | None = None
    recursion_limit: int = 16
    load_error: str | None = None
    thread_locks: dict[str, asyncio.Lock] = field(default_factory=dict)

    @property
    def ready(self) -> bool:
        return self.agent is not None

    def lock_for(self, thread_id: str) -> asyncio.Lock:
        lock = self.thread_locks.get(thread_id)
        if lock is None:
            lock = self.thread_locks[thread_id] = asyncio.Lock()
        return lock


def load_agent() -> AgentHandle:
    """Import the existing LangGraph orchestrator once (creates the LLM client once)."""
    try:
        from src.cold_chain_logistics import orchestrator

        return AgentHandle(
            agent=orchestrator.fde_agent,
            provider=orchestrator.LLM_PROVIDER,
            model=orchestrator.LLM_MODEL,
            recursion_limit=orchestrator.RECURSION_LIMIT,
        )
    except Exception as exc:  # missing key, bad provider ...
        log.error("agent_load_failed", extra={"error": str(exc)})
        return AgentHandle(load_error=str(exc)[:300])


def get_agent(request: Request) -> AgentHandle:
    return request.app.state.agent


def get_store(request: Request) -> RunStore:
    return request.app.state.store


def get_cache(request: Request) -> TTLCache:
    return request.app.state.cache


def get_filters(
    date_from: date | None = Query(None, description="Inclusive start date (YYYY-MM-DD)."),
    date_to: date | None = Query(None, description="Inclusive end date (YYYY-MM-DD)."),
    risk: list[str] = Query(default=[], description="Risk classification(s)."),
    condition_min: float | None = Query(None, ge=0, le=1),
    condition_max: float | None = Query(None, ge=0, le=1),
    temp_min: float | None = Query(None, ge=-100, le=100),
    temp_max: float | None = Query(None, ge=-100, le=100),
    bbox: str | None = Query(None, description="south,west,north,east"),
    ts: str | None = Query(None, max_length=19, pattern=r"^\d{4}(-\d{0,2}(-\d{0,2}( \d{0,2}(:\d{0,2}(:\d{0,2})?)?)?)?)?$",
                           description="Timestamp prefix search, e.g. 2024-08-28 14"),
) -> Filters:
    allowed = {"Low Risk", "Moderate Risk", "High Risk"}
    bad = [r for r in risk if r not in allowed]
    if bad:
        raise HTTPException(422, detail=f"Unknown risk classification: {bad[0]}")
    if date_from and date_to and date_from > date_to:
        raise HTTPException(422, detail="date_from must be on or before date_to.")
    box = None
    if bbox:
        try:
            s, w, n, e = (float(x) for x in bbox.split(","))
        except ValueError:
            raise HTTPException(422, detail="bbox must be four numbers: south,west,north,east.")
        if not (-90 <= s <= n <= 90 and -180 <= w <= e <= 180):
            raise HTTPException(422, detail="bbox is outside valid latitude/longitude ranges.")
        box = (s, w, n, e)
    return Filters(
        date_from=date_from, date_to=date_to, risks=sorted(set(risk)),
        condition_min=condition_min, condition_max=condition_max,
        temp_min=temp_min, temp_max=temp_max, bbox=box, ts_prefix=ts,
    )
