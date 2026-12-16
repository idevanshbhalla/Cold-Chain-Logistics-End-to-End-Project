from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query

from ..dependencies import get_store
from ..observability import RunStore

router = APIRouter(prefix="/api/activity", tags=["activity"])


@router.get("", summary="Agent execution metrics and recent runs")
def activity(
    limit: int = Query(25, ge=1, le=100),
    offset: int = Query(0, ge=0),
    store: RunStore = Depends(get_store),
) -> dict:
    return {**store.summary(), "runs": store.list_runs(limit, offset)}


@router.get("/{execution_id}", summary="Timeline of one execution")
def execution(execution_id: str, store: RunStore = Depends(get_store)) -> dict:
    run, events = store.run_events(execution_id)
    if run is None:
        raise HTTPException(404, detail="Unknown execution id.")
    return {"run": run, "events": events}
