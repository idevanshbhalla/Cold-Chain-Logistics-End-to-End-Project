from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query

from .. import telemetry
from ..dependencies import TTLCache, get_cache, get_filters
from ..schemas import FleetPage, FleetRecord, MapResponse, RuleName
from ..telemetry import Filters

router = APIRouter(prefix="/api", tags=["fleet"])

SortField = Query(
    "timestamp",
    pattern="^(timestamp|latitude|longitude|current_temperature_c|cargo_condition_code|risk_classification|"
            "delay_probability|port_congestion_level|route_risk_index)$",
)


@router.get("/fleet", response_model=FleetPage, summary="Paginated telemetry records")
def list_fleet(
    filters: Filters = Depends(get_filters),
    page: int = Query(1, ge=1, le=10_000),
    page_size: int = Query(25, ge=5, le=100),
    sort: str = SortField,
    order: str = Query("desc", pattern="^(asc|desc)$"),
    rule: list[RuleName] = Query(default=[], description="Only records matching any of these SOP rules."),
) -> dict:
    return telemetry.fleet_page(filters, page, page_size, sort, order, rules=list(rule))


@router.get("/fleet/map", response_model=MapResponse, summary="Bounded, evenly spaced sample for the map")
def fleet_map(
    filters: Filters = Depends(get_filters),
    limit: int = Query(2000, ge=100, le=5000),
    cache: TTLCache = Depends(get_cache),
) -> dict:
    return cache.get_or_set(("map", filters.cache_key(), limit), lambda: telemetry.map_points(filters, limit))


@router.get("/fleet/record", response_model=FleetRecord, summary="One record by its timestamp key")
def fleet_record(ts: str = Query(..., pattern=r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$")) -> dict:
    record = telemetry.record_by_timestamp(ts)
    if record is None:
        raise HTTPException(404, detail="No record with that timestamp.")
    return record


@router.get("/incidents", response_model=FleetPage, summary="Records matching SOP rule thresholds (heuristic)")
def incidents(
    filters: Filters = Depends(get_filters),
    rule: list[RuleName] = Query(default=[]),
    page: int = Query(1, ge=1, le=10_000),
    page_size: int = Query(25, ge=5, le=100),
    sort: str = SortField,
    order: str = Query("desc", pattern="^(asc|desc)$"),
) -> dict:
    rules = list(rule) or ["temp_above_max", "tier2_escalation", "port_congestion"]
    return telemetry.fleet_page(filters, page, page_size, sort, order, rules=rules)
