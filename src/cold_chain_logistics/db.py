"""One shared SQLAlchemy engine for the read-only agent identity (USER_FDE_RO).

The engine is created once and reused (connection pooling), every connection gets a
login timeout and a per-statement query timeout, and nothing here ever uses the
admin account.
"""

from __future__ import annotations

import threading
import urllib.parse

from sqlalchemy import create_engine, event
from sqlalchemy.engine import Engine

from .config import get_settings

_engine: Engine | None = None
_lock = threading.Lock()


def _connection_string() -> str:
    s = get_settings()
    return (
        "DRIVER={ODBC Driver 18 for SQL Server};"
        f"SERVER={s.sql_host},{s.sql_port};"
        f"DATABASE={s.sql_database};"
        f"UID={s.sql_agent_user};"
        f"PWD={s.sql_agent_password};"
        "Encrypt=yes;TrustServerCertificate=yes;"
        f"Connection Timeout={s.sql_login_timeout_s};"
        "ApplicationIntent=ReadOnly;"
    )


def get_engine() -> Engine:
    global _engine
    if _engine is None:
        with _lock:
            if _engine is None:
                s = get_settings()
                params = urllib.parse.quote_plus(_connection_string())
                engine = create_engine(
                    f"mssql+pyodbc:///?odbc_connect={params}",
                    pool_pre_ping=True,
                    pool_size=5,
                    max_overflow=5,
                    pool_recycle=1800,
                )

                @event.listens_for(engine, "connect")
                def _set_query_timeout(dbapi_conn, _record):  # pragma: no cover - needs a live server
                    # pyodbc: seconds before a running statement is cancelled.
                    dbapi_conn.timeout = s.sql_query_timeout_s

                _engine = engine
    return _engine


def reset_engine() -> None:
    global _engine
    with _lock:
        if _engine is not None:
            _engine.dispose()
        _engine = None
