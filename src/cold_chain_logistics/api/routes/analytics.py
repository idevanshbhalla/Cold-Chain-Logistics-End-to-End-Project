from __future__ import annotations

import time

from fastapi import APIRouter, Depends, Query

from .. import telemetry
from ..dependencies import TTLCache, get_cache, get_filters
from ..schemas import Overview, RiskResponse, TrendResponse
from ..telemetry import Filters

router = APIRouter(prefix="/api/analytics", tags=["analytics"])


@router.get("/overview", response_model=Overview, summary="KPIs and distributions, aggregated in SQL Server")
def overview(filters: Filters = Depends(get_filters), cache: TTLCache = Depends(get_cache)) -> dict:
    return cache.get_or_set(
        ("overview", filters.cache_key()),
        lambda: {**telemetry.overview(filters), "computed_at": time.time()},
    )


@router.get("/temperature", response_model=TrendResponse, summary="Temperature trend per period")
def temperature(
    filters: Filters = Depends(get_filters),
    granularity: str = Query("month", pattern="^(day|week|month)$"),
    cache: TTLCache = Depends(get_cache),
) -> dict:
    return cache.get_or_set(
        ("temperature", filters.cache_key(), granularity),
        lambda: {"granularity": granularity, "points": telemetry.temperature_trend(filters, granularity),
                 "computed_at": time.time()},
    )


@router.get("/risks", response_model=RiskResponse, summary="Averages per risk classification")
def risks(filters: Filters = Depends(get_filters), cache: TTLCache = Depends(get_cache)) -> dict:
    return cache.get_or_set(
        ("risks", filters.cache_key()),
        lambda: {"rows": telemetry.risk_breakdown(filters), "computed_at": time.time()},
    )
