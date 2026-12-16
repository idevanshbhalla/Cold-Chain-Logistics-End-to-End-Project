"""Typed request and response models for the HTTP API."""

from __future__ import annotations

import re
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

RiskLevel = Literal["Low Risk", "Moderate Risk", "High Risk"]
RuleName = Literal["temp_above_max", "temp_below_min", "tier2_escalation", "port_congestion"]
_UUID = re.compile(r"^[0-9a-fA-F-]{16,64}$")


class ErrorBody(BaseModel):
    code: str
    message: str


class ErrorResponse(BaseModel):
    error: ErrorBody


# ---------- fleet ----------

class FleetRecord(BaseModel):
    timestamp: str
    latitude: float | None
    longitude: float | None
    temperature_c: float | None
    cargo_condition_score: float | None
    risk_classification: str | None
    delay_probability: float | None
    port_congestion_level: float | None
    route_risk_index: float | None
    rule_flags: list[RuleName] = []


class FleetPage(BaseModel):
    items: list[FleetRecord]
    total: int
    page: int
    page_size: int


class MapResponse(BaseModel):
    points: list[FleetRecord]
    total_matching: int
    returned: int
    sample_step: int


# ---------- analytics ----------

class Bucket(BaseModel):
    model_config = ConfigDict(populate_by_name=True)
    from_: float = Field(alias="from")
    to: float
    count: int


class LabelCount(BaseModel):
    label: str | None
    count: int


class GeoCell(BaseModel):
    lat: float
    lon: float
    count: int
    high_risk: int


class Overview(BaseModel):
    model_config = ConfigDict(populate_by_name=True)
    total_records: int
    first_timestamp: str | None
    last_timestamp: str | None
    avg_temperature_c: float | None
    avg_delay_probability: float | None
    avg_cargo_condition_score: float | None
    temp_above_max_count: int
    temp_below_min_count: int
    high_risk_count: int
    tier2_escalation_count: int
    port_congestion_count: int
    risk_distribution: list[LabelCount]
    cargo_condition_bands: list[Bucket]
    delay_probability_histogram: list[Bucket]
    port_congestion_histogram: list[Bucket]
    temperature_histogram: list[Bucket]
    geo_grid: list[GeoCell]
    thresholds: dict[str, float]
    data_source: str = "SQL Server · FDE_VIEWS.VW_ACTIVE_FLEET (historical telemetry)"
    computed_at: float


class TrendPoint(BaseModel):
    period: str
    records: int
    avg_temperature_c: float | None
    min_temperature_c: float | None
    max_temperature_c: float | None
    above_max_count: int
    avg_delay_probability: float | None


class TrendResponse(BaseModel):
    granularity: Literal["day", "week", "month"]
    points: list[TrendPoint]
    computed_at: float


class RiskRow(BaseModel):
    risk_classification: str | None
    records: int
    avg_temperature_c: float | None
    avg_delay_probability: float | None
    avg_cargo_condition_score: float | None
    avg_port_congestion: float | None
    avg_route_risk_index: float | None
    above_max_count: int


class RiskResponse(BaseModel):
    rows: list[RiskRow]
    computed_at: float


# ---------- compliance ----------

class ComplianceSearchRequest(BaseModel):
    query: str = Field(min_length=3, max_length=500)
    k: int = Field(default=4, ge=1, le=10)

    @field_validator("query")
    @classmethod
    def strip(cls, v: str) -> str:
        v = v.strip()
        if len(v) < 3:
            raise ValueError("Query must be at least 3 characters.")
        return v


class Passage(BaseModel):
    source_file: str
    file_format: str | None
    section: str | None
    page_number: int | None
    score: float = Field(description="Cosine similarity returned by Pinecone (higher is more similar).")
    text: str


class ComplianceSearchResponse(BaseModel):
    query: str
    index_name: str | None
    embedding_identity: str | None
    passages: list[Passage]
    latency_ms: int


class PolicyDocument(BaseModel):
    file_name: str
    file_format: str
    size_bytes: int
    modified_at: float
    content_hash: str
    ingestion_status: Literal["indexed", "changed_since_ingestion", "not_ingested"]
    cached_index: str | None


class ComplianceDocumentsResponse(BaseModel):
    documents: list[PolicyDocument]
    index_name: str | None
    embedding_provider: str
    embedding_model: str | None
    index_dimension: int | None
    index_vector_count: int | None
    index_error: str | None


# ---------- chat ----------

class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=4000)
    thread_id: str | None = Field(default=None, description="Client-generated UUID for the conversation.")
    context: dict[str, Any] | None = Field(default=None, description="Optional selected fleet record.")

    @field_validator("thread_id")
    @classmethod
    def valid_thread(cls, v: str | None) -> str | None:
        if v is not None and not _UUID.match(v):
            raise ValueError("thread_id must be a UUID.")
        return v

    @field_validator("message")
    @classmethod
    def not_blank(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("Message is empty.")
        return v.strip()


# ---------- system ----------

class ComponentStatus(BaseModel):
    name: str
    status: Literal["ok", "degraded", "down", "not_configured"]
    latency_ms: int | None = None
    detail: str | None = None


class SystemStatus(BaseModel):
    components: list[ComponentStatus]
    llm_provider: str
    llm_model: str | None
    embedding_provider: str
    embedding_model: str | None
    pinecone_index: str | None
    sql_host: str
    sql_database: str
    sql_identity: str
    agent_ready: bool
    checked_at: float
