"""Shared fixtures. External services (SQL Server, Pinecone, Groq, Open-Meteo) are mocked:
these tests never touch the network or a real database."""

from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

# Make the orchestrator importable without real credentials.
os.environ.setdefault("GROQ_API_KEY", "test-key-not-used")
os.environ.setdefault("PINECONE_API_KEY", "test-key-not-used")


class FakeAgent:
    """Stands in for the compiled LangGraph: replays a scripted astream_events sequence."""

    def __init__(self, events=None, final=None, raise_exc=None):
        self.events = events or []
        self.final = final
        self.raise_exc = raise_exc
        self.calls = []
        self.checkpointer = None

    async def astream_events(self, inputs, config=None, version=None):
        self.calls.append((inputs, config))
        for ev in self.events:
            yield ev
        if self.raise_exc:
            raise self.raise_exc

    async def aget_state(self, config):
        class Snap:
            values = {"messages": [self.final] if self.final is not None else []}

        return Snap()


@pytest.fixture
def store():
    from src.cold_chain_logistics.api.observability import RunStore

    return RunStore(":memory:")


@pytest.fixture
def client(monkeypatch, store):
    from fastapi.testclient import TestClient

    from src.cold_chain_logistics.api import main, telemetry
    from src.cold_chain_logistics.api.dependencies import AgentHandle

    monkeypatch.setattr(telemetry, "ping", lambda: None)
    monkeypatch.setattr(telemetry, "overview", lambda f: _fake_overview())
    main.app.state.store = store
    main.app.state.agent = AgentHandle(agent=FakeAgent(), provider="GROQ", model="test-model")
    with TestClient(main.app) as c:
        yield c
    main.app.state.agent = None
    main.app.state.store = None


def _fake_overview():
    bucket = [{"from": 0.0, "to": 1.0, "count": 1}]
    return {
        "total_records": 1, "first_timestamp": "2024-01-01 00:00:00", "last_timestamp": "2024-01-01 00:00:00",
        "avg_temperature_c": 5.0, "avg_delay_probability": 0.7, "avg_cargo_condition_score": 0.3,
        "temp_above_max_count": 1, "temp_below_min_count": 0, "high_risk_count": 1, "tier2_escalation_count": 1,
        "port_congestion_count": 0, "risk_distribution": [{"label": "High Risk", "count": 1}],
        "cargo_condition_bands": bucket, "delay_probability_histogram": bucket,
        "port_congestion_histogram": bucket, "temperature_histogram": bucket,
        "geo_grid": [{"lat": 34.0, "lon": -118.0, "count": 1, "high_risk": 1}],
        "thresholds": {"temp_min_c": 0.0, "temp_max_c": 4.0, "port_congestion_max": 7.0,
                       "escalation_delay_probability": 0.65},
    }
