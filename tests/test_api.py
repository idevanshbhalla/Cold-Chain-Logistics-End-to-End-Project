from langchain_core.messages import AIMessage
from sqlalchemy.exc import OperationalError

from src.cold_chain_logistics.api import telemetry


def _record(**over):
    rec = {"timestamp": "2024-08-29 00:00:00", "latitude": 38.5, "longitude": -94.5, "temperature_c": 18.8,
           "cargo_condition_score": 0.87, "risk_classification": "High Risk", "delay_probability": 0.99,
           "port_congestion_level": 7.7, "route_risk_index": 2.1,
           "rule_flags": ["temp_above_max", "tier2_escalation", "port_congestion"]}
    rec.update(over)
    return rec


def test_health(client):
    r = client.get("/api/health")
    assert r.status_code == 200 and r.json()["agent_ready"] is True


def test_overview_shape(client):
    r = client.get("/api/analytics/overview")
    body = r.json()
    assert r.status_code == 200
    assert body["total_records"] == 1
    assert body["thresholds"]["temp_max_c"] == 4.0
    assert "computed_at" in body


def test_fleet_pagination_and_filters_are_passed(client, monkeypatch):
    seen = {}

    def fake_page(f, page, size, sort, order, rules=None):
        seen.update(f=f, page=page, size=size, sort=sort, order=order, rules=rules)
        return {"items": [_record()], "total": 1, "page": page, "page_size": size}

    monkeypatch.setattr(telemetry, "fleet_page", fake_page)
    r = client.get("/api/fleet", params={"page": 2, "page_size": 10, "risk": "High Risk", "sort": "delay_probability",
                                         "order": "asc", "date_from": "2024-01-01", "date_to": "2024-01-31"})
    assert r.status_code == 200
    assert r.json()["items"][0]["rule_flags"] == ["temp_above_max", "tier2_escalation", "port_congestion"]
    assert seen["page"] == 2 and seen["size"] == 10 and seen["order"] == "asc"
    assert seen["f"].risks == ["High Risk"]


def test_filter_where_clause_is_parameterized():
    from datetime import date

    f = telemetry.Filters(date_from=date(2024, 1, 1), risks=["High Risk'; DROP TABLE x--"])
    where, params = f.where()
    assert "DROP" not in where
    assert params["risk_0"] == "High Risk'; DROP TABLE x--"


def test_invalid_inputs_return_consistent_errors(client):
    for url in ["/api/fleet?risk=Bogus", "/api/fleet?sort=password", "/api/fleet?page_size=1000",
                "/api/fleet?date_from=2024-02-01&date_to=2024-01-01", "/api/fleet/map?bbox=1,2,3",
                "/api/fleet/record?ts=not-a-date"]:
        r = client.get(url)
        assert r.status_code == 422, url
        assert r.json()["error"]["code"] == "INVALID_INPUT"


def test_database_unavailable_maps_to_503_without_details(client, monkeypatch):
    def down(*a, **k):
        raise OperationalError("SELECT", {}, Exception("Login failed for user 'USER_FDE_RO' PWD=hunter2"))

    monkeypatch.setattr(telemetry, "fleet_page", down)
    r = client.get("/api/fleet")
    assert r.status_code == 503
    assert r.json()["error"]["code"] == "DATABASE_UNAVAILABLE"
    assert "hunter2" not in r.text and "USER_FDE_RO" not in r.text


def test_incidents_default_rules(client, monkeypatch):
    seen = {}

    def fake_page(f, page, size, sort, order, rules=None):
        seen["rules"] = rules
        return {"items": [], "total": 0, "page": page, "page_size": size}

    monkeypatch.setattr(telemetry, "fleet_page", fake_page)
    assert client.get("/api/incidents").status_code == 200
    assert set(seen["rules"]) == {"temp_above_max", "tier2_escalation", "port_congestion"}


def test_compliance_search_validation(client):
    r = client.post("/api/compliance/search", json={"query": "  "})
    assert r.status_code == 422


def test_compliance_search(client, monkeypatch):
    from src.cold_chain_logistics import agent_tools

    monkeypatch.setattr(agent_tools, "search_sop_passages", lambda q, k: [
        {"source_file": "sop.md", "file_format": "MD", "section": "1", "page_number": None, "score": 0.8,
         "text": "0-4 C"}])
    r = client.post("/api/compliance/search", json={"query": "temperature", "k": 2})
    assert r.status_code == 200
    assert r.json()["passages"][0]["score"] == 0.8


def test_chat_stream_endpoint(client):
    from src.cold_chain_logistics.api import main

    main.app.state.agent.agent.final = AIMessage(content="Hello dispatcher")
    r = client.post("/api/chat/stream", json={"message": "hi", "thread_id": "12345678-1234-1234-1234-123456789abc"})
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("text/event-stream")
    assert "event: execution_started" in r.text
    assert "Hello dispatcher" in r.text
    activity = client.get("/api/activity").json()
    assert activity["totals"]["completed"] == 1


def test_chat_rejects_bad_thread_and_empty_message(client):
    assert client.post("/api/chat/stream", json={"message": "hi", "thread_id": "x;drop"}).status_code == 422
    assert client.post("/api/chat/stream", json={"message": "   "}).status_code == 422


def test_chat_unavailable_when_agent_missing(client):
    from src.cold_chain_logistics.api import main
    from src.cold_chain_logistics.api.dependencies import AgentHandle

    main.app.state.agent = AgentHandle(load_error="missing key")
    r = client.post("/api/chat/stream", json={"message": "hi"})
    assert r.status_code == 503 and r.json()["error"]["code"] == "SERVICE_UNAVAILABLE"
