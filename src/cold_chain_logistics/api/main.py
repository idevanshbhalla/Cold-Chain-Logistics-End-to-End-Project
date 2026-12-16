"""FastAPI application: the API layer between the React UI and the existing Python backend.

Run from the project root:
    uv run uvicorn src.cold_chain_logistics.api.main:app --host 127.0.0.1 --port 8000
"""

from __future__ import annotations

import asyncio
import json
import logging
import sys
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path

project_root = Path(__file__).resolve().parents[3]
if str(project_root) not in sys.path:
    sys.path.insert(0, str(project_root))

from fastapi import FastAPI, HTTPException, Request  # noqa: E402
from fastapi.exceptions import RequestValidationError  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402
from fastapi.responses import JSONResponse  # noqa: E402
from sqlalchemy.exc import DBAPIError, OperationalError  # noqa: E402

from src.cold_chain_logistics.config import get_settings  # noqa: E402
from src.cold_chain_logistics.api import telemetry  # noqa: E402
from src.cold_chain_logistics.api.dependencies import TTLCache, load_agent  # noqa: E402
from src.cold_chain_logistics.api.observability import RunStore  # noqa: E402
from src.cold_chain_logistics.api.routes import activity, analytics, chat, compliance, fleet, health  # noqa: E402

_STD_ATTRS = set(logging.LogRecord("", 0, "", 0, "", (), None).__dict__) | {"message", "asctime"}


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        payload = {"ts": round(record.created, 3), "level": record.levelname, "logger": record.name,
                   "event": record.getMessage()}
        payload.update({k: v for k, v in record.__dict__.items() if k not in _STD_ATTRS})
        if record.exc_info:
            payload["exc_type"] = record.exc_info[0].__name__ if record.exc_info[0] else None
        return json.dumps(payload, default=str)


def configure_logging() -> None:
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonFormatter())
    root = logging.getLogger("coldchain")
    root.handlers[:] = [handler]
    root.setLevel(logging.INFO)
    root.propagate = False


log = logging.getLogger("coldchain.api")


@asynccontextmanager
async def lifespan(app: FastAPI):
    configure_logging()
    settings = get_settings()
    app.state.cache = TTLCache(ttl_s=300)
    app.state.store = getattr(app.state, "store", None) or RunStore(settings.observability_db)
    if getattr(app.state, "agent", None) is None:
        # Importing the orchestrator creates the LLM client and compiles the graph once.
        app.state.agent = await asyncio.to_thread(load_agent)
    log.info("startup", extra={"agent_ready": app.state.agent.ready, "llm": app.state.agent.provider,
                               "sql_host": settings.sql_host})

    async def warm_sql():
        # Connect early and pre-compute the default dashboard so the first page load is fast.
        try:
            await asyncio.to_thread(telemetry.ping)
            await asyncio.to_thread(
                app.state.cache.get_or_set, ("overview", telemetry.Filters().cache_key()),
                lambda: {**telemetry.overview(telemetry.Filters()), "computed_at": time.time()},
            )
            log.info("sql_pool_warm")
        except Exception as exc:
            log.warning("sql_warm_failed", extra={"error_type": type(exc).__name__})

    warm = asyncio.create_task(warm_sql())
    yield
    warm.cancel()


app = FastAPI(
    title="Cold-Chain Logistics Command Center API",
    version="1.0.0",
    description="Read-only telemetry analytics, SOP retrieval and a streaming LangGraph agent.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=get_settings().cors_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "DELETE"],
    allow_headers=["Content-Type"],
    expose_headers=["X-Thread-Id", "X-Request-Id"],
)


@app.middleware("http")
async def request_log(request: Request, call_next):
    request_id = uuid.uuid4().hex[:12]
    t0 = time.perf_counter()
    response = await call_next(request)
    response.headers["X-Request-Id"] = request_id
    log.info("request", extra={"request_id": request_id, "method": request.method, "path": request.url.path,
                               "status": response.status_code, "ms": int((time.perf_counter() - t0) * 1000)})
    return response


def _error(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(status_code=status, content={"error": {"code": code, "message": message}})


@app.exception_handler(HTTPException)
async def http_error(_: Request, exc: HTTPException):
    codes = {404: "NOT_FOUND", 409: "CONFLICT", 422: "INVALID_INPUT", 503: "SERVICE_UNAVAILABLE"}
    return _error(exc.status_code, codes.get(exc.status_code, "HTTP_ERROR"), str(exc.detail))


@app.exception_handler(RequestValidationError)
async def validation_error(_: Request, exc: RequestValidationError):
    first = exc.errors()[0] if exc.errors() else {}
    where = ".".join(str(p) for p in first.get("loc", []) if p not in ("body", "query"))
    message = f"{where}: {first.get('msg', 'invalid value')}" if where else first.get("msg", "Invalid input.")
    return _error(422, "INVALID_INPUT", message)


@app.exception_handler(OperationalError)
async def db_unavailable(_: Request, exc: Exception):
    log.warning("database_unavailable", extra={"error_type": type(exc).__name__,
                                                "error": str(getattr(exc, "orig", exc)).splitlines()[0][:300]})
    return _error(503, "DATABASE_UNAVAILABLE",
                  "SQL Server is unreachable or timed out. Check that the database host is running and reachable.")


@app.exception_handler(DBAPIError)
async def db_query_failed(_: Request, exc: Exception):
    log.error("database_query_failed", extra={"error_type": type(exc).__name__,
                                               "error": str(getattr(exc, "orig", exc)).splitlines()[0][:300]})
    return _error(500, "DATABASE_QUERY_FAILED", "The database rejected the query. See the server log for details.")


@app.exception_handler(Exception)
async def unhandled(_: Request, exc: Exception):
    log.exception("unhandled_error")
    return _error(500, "INTERNAL_ERROR", "Unexpected server error.")


for module in (health, fleet, analytics, compliance, chat, activity):
    app.include_router(module.router)
