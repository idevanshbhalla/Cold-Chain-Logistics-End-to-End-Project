"""Application-controlled, parameterized SQL over FDE_VIEWS.VW_ACTIVE_FLEET.

Everything the dashboards show is computed here by SQL Server (server-side
aggregation). User-supplied filter values are always bound parameters; column
names used for sorting come from a fixed whitelist, never from user text.

Thresholds come from data/policy/Cold_Chain_Incident_SOL_v2.md:
  §1  fresh perishables must stay 0.0-4.0 °C; above 4.0 °C is a critical breach
  §2  port congestion level above 7.0 suspends standard routing (LA / Long Beach)
  §3  "High Risk" with delay probability above 0.65 escalates to Tier 2
The dataset has no cargo type, so §1 counts are "potential" breaches that assume
fresh-perishable cargo.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any

from sqlalchemy import text

from ..db import get_engine

VIEW = "FDE_VIEWS.VW_ACTIVE_FLEET"
TEMP_MAX_C = 4.0
TEMP_MIN_C = 0.0
CONGESTION_MAX = 7.0
ESCALATION_DELAY = 0.65
RISK_LEVELS = ("Low Risk", "Moderate Risk", "High Risk")

COLUMNS = [
    "Timestamp", "Latitude", "Longitude", "Current_Temperature_C", "Cargo_Condition_Code",
    "Risk_Classification", "Delay_Probability", "Port_Congestion_Level", "Route_Risk_Index",
]
SORTABLE = {c.lower(): c for c in COLUMNS}

RULES = {
    "temp_above_max": f"Current_Temperature_C > {TEMP_MAX_C}",
    "temp_below_min": f"Current_Temperature_C < {TEMP_MIN_C}",
    "tier2_escalation": f"(Risk_Classification = 'High Risk' AND Delay_Probability > {ESCALATION_DELAY})",
    "port_congestion": f"Port_Congestion_Level > {CONGESTION_MAX}",
}


@dataclass
class Filters:
    date_from: date | None = None
    date_to: date | None = None
    risks: list[str] = field(default_factory=list)
    condition_min: float | None = None
    condition_max: float | None = None
    temp_min: float | None = None
    temp_max: float | None = None
    bbox: tuple[float, float, float, float] | None = None  # south, west, north, east
    ts_prefix: str | None = None  # e.g. "2024-08-2" (validated digits/dashes/colons only)

    def where(self) -> tuple[str, dict[str, Any]]:
        clauses: list[str] = []
        params: dict[str, Any] = {}
        # [Timestamp] is stored as 'YYYY-MM-DD HH:MM:SS' text, which sorts correctly as a string.
        if self.date_from:
            clauses.append("[Timestamp] >= :date_from")
            params["date_from"] = self.date_from.isoformat()
        if self.date_to:
            clauses.append("[Timestamp] < :date_to")
            params["date_to"] = (self.date_to + timedelta(days=1)).isoformat()
        if self.risks:
            names = []
            for i, risk in enumerate(self.risks):
                names.append(f":risk_{i}")
                params[f"risk_{i}"] = risk
            clauses.append(f"Risk_Classification IN ({', '.join(names)})")
        if self.condition_min is not None:
            clauses.append("Cargo_Condition_Code >= :cond_min")
            params["cond_min"] = self.condition_min
        if self.condition_max is not None:
            clauses.append("Cargo_Condition_Code <= :cond_max")
            params["cond_max"] = self.condition_max
        if self.temp_min is not None:
            clauses.append("Current_Temperature_C >= :temp_min")
            params["temp_min"] = self.temp_min
        if self.temp_max is not None:
            clauses.append("Current_Temperature_C <= :temp_max")
            params["temp_max"] = self.temp_max
        if self.bbox:
            s, w, n, e = self.bbox
            clauses.append("Latitude BETWEEN :s AND :n AND Longitude BETWEEN :w AND :e")
            params.update(s=s, w=w, n=n, e=e)
        if self.ts_prefix:
            clauses.append("[Timestamp] LIKE :ts_prefix")
            params["ts_prefix"] = self.ts_prefix + "%"
        clauses.append("Latitude IS NOT NULL AND Longitude IS NOT NULL")
        return " AND ".join(clauses), params

    def cache_key(self) -> tuple:
        return (self.date_from, self.date_to, tuple(self.risks), self.condition_min,
                self.condition_max, self.temp_min, self.temp_max, self.bbox, self.ts_prefix)


def _rows(sql: str, params: dict[str, Any]) -> list[dict[str, Any]]:
    with get_engine().connect() as conn:
        result = conn.execute(text(sql), params)
        keys = list(result.keys())
        return [dict(zip(keys, row)) for row in result.fetchall()]


def _one(sql: str, params: dict[str, Any]) -> dict[str, Any]:
    rows = _rows(sql, params)
    return rows[0] if rows else {}


def _f(value: Any, digits: int = 4) -> float | None:
    return None if value is None else round(float(value), digits)


def overview(f: Filters) -> dict[str, Any]:
    where, p = f.where()
    k = _one(
        f"""
        SELECT COUNT(*) AS total,
               MIN([Timestamp]) AS first_ts, MAX([Timestamp]) AS last_ts,
               AVG(Current_Temperature_C) AS avg_temp,
               SUM(CASE WHEN {RULES['temp_above_max']} THEN 1 ELSE 0 END) AS temp_above,
               SUM(CASE WHEN {RULES['temp_below_min']} THEN 1 ELSE 0 END) AS temp_below,
               SUM(CASE WHEN Risk_Classification = 'High Risk' THEN 1 ELSE 0 END) AS high_risk,
               SUM(CASE WHEN {RULES['tier2_escalation']} THEN 1 ELSE 0 END) AS tier2,
               SUM(CASE WHEN {RULES['port_congestion']} THEN 1 ELSE 0 END) AS congestion,
               AVG(Delay_Probability) AS avg_delay,
               AVG(Cargo_Condition_Code) AS avg_condition
        FROM {VIEW} WHERE {where}
        """,
        p,
    )
    risk = _rows(
        f"SELECT Risk_Classification AS label, COUNT(*) AS count FROM {VIEW} WHERE {where} "
        "GROUP BY Risk_Classification",
        p,
    )
    order = {r: i for i, r in enumerate(RISK_LEVELS)}
    risk.sort(key=lambda r: order.get(r["label"], 99))

    def histogram(column: str, lo: float, hi: float, bins: int) -> list[dict[str, Any]]:
        width = (hi - lo) / bins
        rows = _rows(
            f"""
            SELECT b, COUNT(*) AS count FROM (
              SELECT CASE WHEN {column} >= :hi THEN :last
                          ELSE CAST(FLOOR(({column} - :lo) / :width) AS INT) END AS b
              FROM {VIEW} WHERE {where} AND {column} IS NOT NULL
            ) x GROUP BY b
            """,
            {**p, "lo": lo, "hi": hi, "width": width, "last": bins - 1},
        )
        counts = {int(r["b"]): r["count"] for r in rows if r["b"] is not None}
        return [
            {"from": round(lo + i * width, 4), "to": round(lo + (i + 1) * width, 4), "count": counts.get(i, 0)}
            for i in range(bins)
        ]

    geo = _rows(
        f"""
        SELECT ROUND(Latitude, 0) AS lat, ROUND(Longitude, 0) AS lon, COUNT(*) AS count,
               SUM(CASE WHEN Risk_Classification = 'High Risk' THEN 1 ELSE 0 END) AS high_risk
        FROM {VIEW} WHERE {where}
        GROUP BY ROUND(Latitude, 0), ROUND(Longitude, 0)
        """,
        p,
    )

    total = k.get("total") or 0
    return {
        "total_records": total,
        "first_timestamp": k.get("first_ts"),
        "last_timestamp": k.get("last_ts"),
        "avg_temperature_c": _f(k.get("avg_temp"), 2),
        "avg_delay_probability": _f(k.get("avg_delay")),
        "avg_cargo_condition_score": _f(k.get("avg_condition")),
        "temp_above_max_count": k.get("temp_above") or 0,
        "temp_below_min_count": k.get("temp_below") or 0,
        "high_risk_count": k.get("high_risk") or 0,
        "tier2_escalation_count": k.get("tier2") or 0,
        "port_congestion_count": k.get("congestion") or 0,
        "risk_distribution": risk,
        "cargo_condition_bands": histogram("Cargo_Condition_Code", 0.0, 1.0, 5),
        "delay_probability_histogram": histogram("Delay_Probability", 0.0, 1.0, 10),
        "port_congestion_histogram": histogram("Port_Congestion_Level", 0.0, 10.0, 10),
        "temperature_histogram": histogram("Current_Temperature_C", -10.0, 40.0, 10),
        "geo_grid": [
            {"lat": float(g["lat"]), "lon": float(g["lon"]), "count": g["count"], "high_risk": g["high_risk"]}
            for g in geo
        ],
        "thresholds": {
            "temp_min_c": TEMP_MIN_C, "temp_max_c": TEMP_MAX_C,
            "port_congestion_max": CONGESTION_MAX, "escalation_delay_probability": ESCALATION_DELAY,
        },
    }


_PERIOD = {
    "month": "LEFT([Timestamp], 7)",
    "day": "LEFT([Timestamp], 10)",
    "week": "CONVERT(char(10), DATEADD(day, 1 - DATEPART(weekday, TRY_CONVERT(datetime2, [Timestamp])), "
            "TRY_CONVERT(date, [Timestamp])), 23)",
}


def temperature_trend(f: Filters, granularity: str) -> list[dict[str, Any]]:
    where, p = f.where()
    period = _PERIOD[granularity]
    rows = _rows(
        f"""
        SELECT {period} AS period, COUNT(*) AS records,
               AVG(Current_Temperature_C) AS avg_temp, MIN(Current_Temperature_C) AS min_temp,
               MAX(Current_Temperature_C) AS max_temp,
               SUM(CASE WHEN {RULES['temp_above_max']} THEN 1 ELSE 0 END) AS above_max,
               AVG(Delay_Probability) AS avg_delay
        FROM {VIEW} WHERE {where}
        GROUP BY {period} ORDER BY period
        """,
        p,
    )
    return [
        {
            "period": r["period"], "records": r["records"],
            "avg_temperature_c": _f(r["avg_temp"], 2), "min_temperature_c": _f(r["min_temp"], 2),
            "max_temperature_c": _f(r["max_temp"], 2), "above_max_count": r["above_max"],
            "avg_delay_probability": _f(r["avg_delay"]),
        }
        for r in rows
    ]


def risk_breakdown(f: Filters) -> list[dict[str, Any]]:
    where, p = f.where()
    rows = _rows(
        f"""
        SELECT Risk_Classification AS risk, COUNT(*) AS records,
               AVG(Current_Temperature_C) AS avg_temp, AVG(Delay_Probability) AS avg_delay,
               AVG(Cargo_Condition_Code) AS avg_condition, AVG(Port_Congestion_Level) AS avg_congestion,
               AVG(Route_Risk_Index) AS avg_route_risk,
               SUM(CASE WHEN {RULES['temp_above_max']} THEN 1 ELSE 0 END) AS above_max
        FROM {VIEW} WHERE {where} GROUP BY Risk_Classification
        """,
        p,
    )
    order = {r: i for i, r in enumerate(RISK_LEVELS)}
    rows.sort(key=lambda r: order.get(r["risk"], 99))
    return [
        {
            "risk_classification": r["risk"], "records": r["records"],
            "avg_temperature_c": _f(r["avg_temp"], 2), "avg_delay_probability": _f(r["avg_delay"]),
            "avg_cargo_condition_score": _f(r["avg_condition"]), "avg_port_congestion": _f(r["avg_congestion"], 2),
            "avg_route_risk_index": _f(r["avg_route_risk"], 2), "above_max_count": r["above_max"],
        }
        for r in rows
    ]


def _record(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "timestamp": row["Timestamp"],
        "latitude": _f(row["Latitude"], 5),
        "longitude": _f(row["Longitude"], 5),
        "temperature_c": _f(row["Current_Temperature_C"], 2),
        "cargo_condition_score": _f(row["Cargo_Condition_Code"]),
        "risk_classification": row["Risk_Classification"],
        "delay_probability": _f(row["Delay_Probability"]),
        "port_congestion_level": _f(row["Port_Congestion_Level"], 2),
        "route_risk_index": _f(row["Route_Risk_Index"], 2),
    }


def rule_flags(record: dict[str, Any]) -> list[str]:
    flags = []
    t = record.get("temperature_c")
    if t is not None and t > TEMP_MAX_C:
        flags.append("temp_above_max")
    if t is not None and t < TEMP_MIN_C:
        flags.append("temp_below_min")
    if record.get("risk_classification") == "High Risk" and (record.get("delay_probability") or 0) > ESCALATION_DELAY:
        flags.append("tier2_escalation")
    if (record.get("port_congestion_level") or 0) > CONGESTION_MAX:
        flags.append("port_congestion")
    return flags


_COLS_SQL = ", ".join(f"[{c}]" for c in COLUMNS)


def fleet_page(f: Filters, page: int, page_size: int, sort: str, order: str,
               rules: list[str] | None = None) -> dict[str, Any]:
    where, p = f.where()
    if rules:
        where += " AND (" + " OR ".join(RULES[r] for r in rules) + ")"
    sort_col = SORTABLE.get(sort.lower(), "Timestamp")
    direction = "ASC" if order.lower() == "asc" else "DESC"
    tiebreak = "" if sort_col == "Timestamp" else ", [Timestamp] DESC"
    total = _one(f"SELECT COUNT(*) AS n FROM {VIEW} WHERE {where}", p).get("n", 0)
    rows = _rows(
        f"SELECT {_COLS_SQL} FROM {VIEW} WHERE {where} "
        f"ORDER BY [{sort_col}] {direction}{tiebreak} "
        "OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY",
        {**p, "offset": (page - 1) * page_size, "limit": page_size},
    )
    items = []
    for r in rows:
        rec = _record(r)
        rec["rule_flags"] = rule_flags(rec)
        items.append(rec)
    return {"items": items, "total": total, "page": page, "page_size": page_size}


def record_by_timestamp(ts: str) -> dict[str, Any] | None:
    row = _one(f"SELECT {_COLS_SQL} FROM {VIEW} WHERE [Timestamp] = :ts", {"ts": ts})
    if not row:
        return None
    rec = _record(row)
    rec["rule_flags"] = rule_flags(rec)
    return rec


def map_points(f: Filters, limit: int) -> dict[str, Any]:
    """Deterministic, evenly spaced sample: every n-th record in time order."""
    where, p = f.where()
    total = _one(f"SELECT COUNT(*) AS n FROM {VIEW} WHERE {where}", p).get("n", 0)
    step = max(1, -(-total // limit)) if total else 1
    rows = _rows(
        f"""
        SELECT TOP (:limit) {_COLS_SQL} FROM (
          SELECT *, ROW_NUMBER() OVER (ORDER BY [Timestamp]) AS rn FROM {VIEW} WHERE {where}
        ) x WHERE (rn - 1) % :step = 0 ORDER BY [Timestamp]
        """,
        {**p, "limit": limit, "step": step},
    )
    points = []
    for r in rows:
        rec = _record(r)
        if rec["latitude"] is None or rec["longitude"] is None:
            continue
        if not (-90 <= rec["latitude"] <= 90 and -180 <= rec["longitude"] <= 180):
            continue
        rec["rule_flags"] = rule_flags(rec)
        points.append(rec)
    return {"points": points, "total_matching": total, "returned": len(points), "sample_step": step}


def ping() -> None:
    _one("SELECT 1 AS ok", {})
