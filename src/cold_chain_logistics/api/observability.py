"""Lightweight local persistence for agent executions (SQLite, standard library only).

Records only what the backend actually observes: node transitions, tool calls with
measured durations, success/failure, latency and the token usage the provider
returned. Secrets and full tool outputs are never stored; questions are stored
as a short preview only.
"""

from __future__ import annotations

import hashlib
import json
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any

_SCHEMA = """
CREATE TABLE IF NOT EXISTS runs (
    execution_id TEXT PRIMARY KEY,
    thread_hash TEXT NOT NULL,
    started_at REAL NOT NULL,
    ended_at REAL,
    status TEXT NOT NULL,
    provider TEXT,
    model TEXT,
    latency_ms INTEGER,
    input_tokens INTEGER,
    output_tokens INTEGER,
    tool_calls INTEGER DEFAULT 0,
    error_code TEXT,
    error_message TEXT,
    question_preview TEXT
);
CREATE TABLE IF NOT EXISTS events (
    execution_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    ts REAL NOT NULL,
    type TEXT NOT NULL,
    node TEXT,
    tool TEXT,
    duration_ms INTEGER,
    status TEXT,
    detail TEXT,
    PRIMARY KEY (execution_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_runs_started ON runs(started_at DESC);
"""


def thread_hash(thread_id: str) -> str:
    return hashlib.sha256(thread_id.encode()).hexdigest()[:12]


class RunStore:
    def __init__(self, path: Path | str) -> None:
        self.path = str(path)
        if self.path != ":memory:":
            Path(self.path).parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._conn = sqlite3.connect(self.path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        with self._lock:
            if self.path != ":memory:":
                self._conn.execute("PRAGMA journal_mode=WAL")
            self._conn.executescript(_SCHEMA)
            # Runs left 'running' by a previous process can never finish.
            self._conn.execute(
                "UPDATE runs SET status='interrupted', error_code='SERVER_RESTART' WHERE status='running'"
            )
            self._conn.commit()

    def start_run(self, execution_id: str, thread_id: str, provider: str, model: str, question: str) -> None:
        preview = " ".join(question.split())[:140]
        with self._lock:
            self._conn.execute(
                "INSERT INTO runs (execution_id, thread_hash, started_at, status, provider, model, question_preview) "
                "VALUES (?, ?, ?, 'running', ?, ?, ?)",
                (execution_id, thread_hash(thread_id), time.time(), provider, model, preview),
            )
            self._conn.commit()

    def add_event(self, execution_id: str, seq: int, type_: str, *, node: str | None = None,
                  tool: str | None = None, duration_ms: int | None = None, status: str | None = None,
                  detail: dict[str, Any] | None = None) -> None:
        with self._lock:
            self._conn.execute(
                "INSERT OR REPLACE INTO events VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (execution_id, seq, time.time(), type_, node, tool, duration_ms, status,
                 json.dumps(detail) if detail else None),
            )
            self._conn.commit()

    def finish_run(self, execution_id: str, status: str, *, latency_ms: int, input_tokens: int | None,
                   output_tokens: int | None, tool_calls: int, error_code: str | None = None,
                   error_message: str | None = None) -> None:
        with self._lock:
            self._conn.execute(
                "UPDATE runs SET ended_at=?, status=?, latency_ms=?, input_tokens=?, output_tokens=?, "
                "tool_calls=?, error_code=?, error_message=? WHERE execution_id=?",
                (time.time(), status, latency_ms, input_tokens, output_tokens, tool_calls,
                 error_code, (error_message or "")[:300] or None, execution_id),
            )
            self._conn.commit()

    # ---------- reads ----------

    def summary(self) -> dict[str, Any]:
        with self._lock:
            c = self._conn
            totals = dict(c.execute(
                "SELECT COUNT(*) AS total, "
                "SUM(status='completed') AS completed, SUM(status='failed') AS failed, "
                "SUM(status='cancelled') AS cancelled, SUM(status='interrupted') AS interrupted, "
                "AVG(CASE WHEN status='completed' THEN latency_ms END) AS avg_latency_ms, "
                "SUM(input_tokens) AS input_tokens, SUM(output_tokens) AS output_tokens, "
                "SUM(input_tokens IS NOT NULL) AS runs_with_tokens "
                "FROM runs"
            ).fetchone())
            latencies = [r[0] for r in c.execute(
                "SELECT latency_ms FROM runs WHERE status='completed' AND latency_ms IS NOT NULL ORDER BY latency_ms"
            )]
            tools = [dict(r) for r in c.execute(
                "SELECT tool, COUNT(*) AS calls, SUM(status='success') AS succeeded, SUM(status='error') AS failed, "
                "AVG(duration_ms) AS avg_ms, MAX(duration_ms) AS max_ms "
                "FROM events WHERE type='tool_completed' GROUP BY tool ORDER BY calls DESC"
            )]
            errors = [dict(r) for r in c.execute(
                "SELECT error_code, COUNT(*) AS count, MAX(started_at) AS last_seen FROM runs "
                "WHERE error_code IS NOT NULL GROUP BY error_code ORDER BY count DESC"
            )]
            models = [dict(r) for r in c.execute(
                "SELECT provider, model, COUNT(*) AS runs FROM runs GROUP BY provider, model ORDER BY runs DESC"
            )]

        def pct(p: float) -> int | None:
            if not latencies:
                return None
            return int(latencies[min(len(latencies) - 1, int(round(p * (len(latencies) - 1))))])

        totals = {k: (v or 0) if k != "avg_latency_ms" else (int(v) if v else None) for k, v in totals.items()}
        totals["p50_latency_ms"] = pct(0.5)
        totals["p95_latency_ms"] = pct(0.95)
        for t in tools:
            t["avg_ms"] = int(t["avg_ms"]) if t["avg_ms"] is not None else None
        return {"totals": totals, "tools": tools, "errors": errors, "models": models}

    def list_runs(self, limit: int, offset: int) -> list[dict[str, Any]]:
        with self._lock:
            return [dict(r) for r in self._conn.execute(
                "SELECT * FROM runs ORDER BY started_at DESC LIMIT ? OFFSET ?", (limit, offset)
            )]

    def run_events(self, execution_id: str) -> tuple[dict[str, Any] | None, list[dict[str, Any]]]:
        with self._lock:
            run = self._conn.execute("SELECT * FROM runs WHERE execution_id=?", (execution_id,)).fetchone()
            events = [dict(r) for r in self._conn.execute(
                "SELECT seq, ts, type, node, tool, duration_ms, status, detail FROM events "
                "WHERE execution_id=? ORDER BY seq", (execution_id,)
            )]
        for e in events:
            e["detail"] = json.loads(e["detail"]) if e["detail"] else None
        return (dict(run) if run else None), events
