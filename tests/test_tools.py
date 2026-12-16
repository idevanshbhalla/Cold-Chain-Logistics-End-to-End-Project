import json

import pytest
import requests
from langchain_core.documents import Document

from src.cold_chain_logistics import agent_tools


class _Result:
    def __init__(self, n):
        self.n = n

    def keys(self):
        return ["Timestamp", "Current_Temperature_C"]

    def fetchmany(self, size):
        return [(f"2024-01-01 {i:02d}:00:00", 5.0) for i in range(min(size, self.n))]


class _Conn:
    def __init__(self, n, log):
        self.n, self.log = n, log

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def execute(self, stmt):
        self.log.append(str(stmt))
        return _Result(self.n)


class _Engine:
    def __init__(self, n=200):
        self.n, self.log = n, []

    def connect(self):
        return _Conn(self.n, self.log)


def test_sql_tool_limits_rows(monkeypatch):
    engine = _Engine(n=200)
    monkeypatch.setattr(agent_tools, "get_engine", lambda: engine)
    out = json.loads(agent_tools.query_telemetry_db.invoke("SELECT * FROM FDE_VIEWS.VW_ACTIVE_FLEET"))
    assert out["row_count"] == agent_tools.SQL_MAX_ROWS
    assert out["truncated"] is True
    assert out["columns"] == ["Timestamp", "Current_Temperature_C"]


def test_sql_tool_rejects_destructive_sql_without_touching_db(monkeypatch):
    engine = _Engine()
    monkeypatch.setattr(agent_tools, "get_engine", lambda: engine)
    out = json.loads(agent_tools.query_telemetry_db.invoke("DROP TABLE dbo.TBL_SC_FLEET_HIST_RAW"))
    assert out["error"] == "QUERY_REJECTED"
    assert engine.log == []


def test_sql_tool_rejects_unauthorized_table(monkeypatch):
    engine = _Engine()
    monkeypatch.setattr(agent_tools, "get_engine", lambda: engine)
    out = json.loads(agent_tools.query_telemetry_db.invoke("SELECT * FROM dbo.TBL_SC_FLEET_HIST_RAW"))
    assert out["error"] == "QUERY_REJECTED"
    assert "not allowed" in out["detail"]
    assert engine.log == []


def test_sql_tool_reports_database_errors(monkeypatch):
    def boom():
        raise RuntimeError("login timeout\nsecret stack line")

    monkeypatch.setattr(agent_tools, "get_engine", boom)
    out = json.loads(agent_tools.query_telemetry_db.invoke("SELECT * FROM FDE_VIEWS.VW_ACTIVE_FLEET"))
    assert out["error"] == "DATABASE_ERROR"
    assert "secret stack line" not in out["detail"]


@pytest.mark.parametrize("lat,lon", [(91, 0), (0, 181), (-91, 0), ("abc", 1)])
def test_weather_tool_validates_coordinates(monkeypatch, lat, lon):
    def no_network(*a, **k):
        raise AssertionError("network must not be called")

    monkeypatch.setattr(agent_tools.requests, "get", no_network)
    out = json.loads(agent_tools.fetch_corridor_conditions.func(lat, lon))
    assert out["error"] == "INVALID_COORDINATES"


def test_weather_tool_timeout(monkeypatch):
    def timeout(*a, **k):
        raise requests.Timeout()

    monkeypatch.setattr(agent_tools.requests, "get", timeout)
    out = json.loads(agent_tools.fetch_corridor_conditions.invoke({"latitude": 33.8, "longitude": -118.1}))
    assert out["error"] == "WEATHER_TIMEOUT"


def test_weather_tool_success(monkeypatch):
    class R:
        def raise_for_status(self):
            pass

        def json(self):
            return {"current": {"time": "2026-12-16T04:30", "temperature_2m": 15.2, "wind_speed_10m": 6.9,
                                "precipitation": 0.0, "weather_code": 0}}

    monkeypatch.setattr(agent_tools.requests, "get", lambda *a, **k: R())
    out = json.loads(agent_tools.fetch_corridor_conditions.invoke({"latitude": 33.8, "longitude": -118.1}))
    assert out["air_temperature_c"] == 15.2
    assert "congestion" not in json.dumps(out).lower()  # weather only, no fabricated index


class _Store:
    def similarity_search_with_score(self, query, k):
        return [
            (Document(page_content="Fresh Perishables: 0.0°C to 4.0°C",
                      metadata={"source_file": "sop.md", "file_format": "MD", "Header_3": "1. Temperature"}), 0.81),
            (Document(page_content="Divert to Inland Empire", metadata={"source_file": "sop.md"}), 0.55),
        ][:k]


def test_rag_search_returns_sources_and_real_scores(monkeypatch):
    monkeypatch.setattr(agent_tools, "get_vector_store", lambda: _Store())
    out = json.loads(agent_tools.search_compliance_sop.invoke("temperature rules"))
    first = out["passages"][0]
    assert first["source_file"] == "sop.md"
    assert first["section"] == "1. Temperature"
    assert first["score"] == 0.81


def test_rag_search_handles_outage(monkeypatch):
    def down():
        raise RuntimeError("pinecone down")

    monkeypatch.setattr(agent_tools, "get_vector_store", down)
    out = json.loads(agent_tools.search_compliance_sop.invoke("temperature rules"))
    assert out["error"] == "RETRIEVAL_ERROR"
