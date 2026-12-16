"""Turns LangGraph execution into Server-Sent Events.

Only observable events are emitted: graph node start/end, tool start/end with the
measured duration, answer tokens actually streamed by the LLM, and the final
answer. Hidden model reasoning is never forwarded.

Event types:
  execution_started  node_started  node_completed  tool_started  tool_completed
  answer_delta  answer_reset  answer_completed  execution_error
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
import uuid
from typing import Any, AsyncIterator

from langchain_core.messages import AIMessage, HumanMessage, ToolMessage

from .dependencies import AgentHandle
from .observability import RunStore

log = logging.getLogger("coldchain.agent")

GRAPH_NODES = {"reasoner", "tools"}
EXECUTION_TIMEOUT_S = 150
MAX_RESULT_CHARS = 20_000

TOOL_LABELS = {
    "query_telemetry_db": "Querying SQL telemetry",
    "fetch_corridor_conditions": "Retrieving weather conditions",
    "search_compliance_sop": "Searching compliance documents",
}


def sse(event: str, data: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(data, default=str)}\n\n"


def sanitize_args(args: Any) -> dict[str, Any]:
    if not isinstance(args, dict):
        return {}
    clean = {}
    for key, value in args.items():
        if key.startswith("_") or key in {"callbacks", "config", "run_manager", "tool_call_id"}:
            continue
        if isinstance(value, str) and len(value) > 2000:
            value = value[:2000] + "…"
        clean[key] = value
    return clean


def parse_tool_output(output: Any) -> tuple[str, Any]:
    """Return (status, parsed_result) from a ToolMessage or raw output."""
    content = output.content if isinstance(output, ToolMessage) else output
    if isinstance(content, list):
        content = "".join(c.get("text", "") if isinstance(c, dict) else str(c) for c in content)
    text = str(content)
    try:
        parsed: Any = json.loads(text)
    except (ValueError, TypeError):
        parsed = text[:MAX_RESULT_CHARS]
    status = "error" if (isinstance(parsed, dict) and "error" in parsed) else "success"
    if isinstance(output, ToolMessage) and getattr(output, "status", None) == "error":
        status = "error"
    return status, parsed


def classify_error(exc: BaseException) -> tuple[str, str]:
    name = type(exc).__name__
    text = str(exc)
    status = getattr(exc, "status_code", None) or getattr(getattr(exc, "response", None), "status_code", None)
    if "RateLimit" in name or status == 429 or "rate limit" in text.lower():
        return "LLM_RATE_LIMITED", "The language model provider's rate limit or quota was reached. Wait a minute and retry."
    if "Authentication" in name or status == 401:
        return "LLM_AUTH_FAILED", "The language model provider rejected the API key configured on the server."
    if "GraphRecursionError" in name:
        return "AGENT_STEP_LIMIT", "The agent hit its step limit before finishing. Try a more specific question."
    if isinstance(exc, (asyncio.TimeoutError, TimeoutError)):
        return "EXECUTION_TIMEOUT", f"The request took longer than {EXECUTION_TIMEOUT_S}s and was stopped."
    if "Connect" in name or "connection" in text.lower():
        return "LLM_UNAVAILABLE", "The language model provider could not be reached."
    return "AGENT_ERROR", "The agent failed while processing this request."


def build_user_message(message: str, context: dict[str, Any] | None) -> str:
    if not context:
        return message
    allowed = ["timestamp", "latitude", "longitude", "temperature_c", "cargo_condition_score",
               "risk_classification", "delay_probability", "port_congestion_level", "route_risk_index"]
    lines = [f"- {k}: {context[k]}" for k in allowed if k in context and context[k] is not None]
    if not lines:
        return message
    return (
        f"{message}\n\n[Selected historical telemetry record from FDE_VIEWS.VW_ACTIVE_FLEET]\n" + "\n".join(lines)
    )


async def _repair_pending_tool_calls(agent: Any, config: dict) -> list[ToolMessage]:
    """If a previous turn was cancelled mid-tool, the thread ends with an AI message whose
    tool calls never got results. Providers reject that history, so close them out."""
    try:
        snapshot = await agent.aget_state(config)
    except Exception:
        return []
    messages = (snapshot.values or {}).get("messages", []) if snapshot else []
    if not messages:
        return []
    answered = {m.tool_call_id for m in messages if isinstance(m, ToolMessage)}
    last_ai = next((m for m in reversed(messages) if isinstance(m, AIMessage)), None)
    if not last_ai or not last_ai.tool_calls:
        return []
    return [
        ToolMessage(content=json.dumps({"error": "CANCELLED", "detail": "Cancelled by the user before completion."}),
                    tool_call_id=tc["id"], name=tc.get("name"))
        for tc in last_ai.tool_calls if tc.get("id") not in answered
    ]


async def run_agent_stream(handle: AgentHandle, store: RunStore, message: str, thread_id: str,
                           context: dict[str, Any] | None = None) -> AsyncIterator[str]:
    execution_id = str(uuid.uuid4())
    started = time.perf_counter()
    seq = 0
    tool_count = 0
    in_tokens: int | None = None
    out_tokens: int | None = None
    answer_parts: list[str] = []
    node_starts: dict[str, tuple[str, float]] = {}
    tool_starts: dict[str, tuple[str, float]] = {}

    def record(type_: str, **kw: Any) -> None:
        nonlocal seq
        seq += 1
        try:
            store.add_event(execution_id, seq, type_, **kw)
        except Exception:  # observability must never break the chat
            log.exception("observability_write_failed")

    store.start_run(execution_id, thread_id, handle.provider or "?", handle.model or "?", message)
    log.info("execution_started", extra={"execution_id": execution_id})
    yield sse("execution_started", {
        "execution_id": execution_id, "thread_id": thread_id,
        "provider": handle.provider, "model": handle.model, "ts": time.time(),
    })
    record("execution_started")

    config = {"configurable": {"thread_id": thread_id}, "recursion_limit": handle.recursion_limit}
    status, error_code, error_message = "completed", None, None

    try:
        async with asyncio.timeout(EXECUTION_TIMEOUT_S):
            repairs = await _repair_pending_tool_calls(handle.agent, config)
            inputs = {"messages": [*repairs, HumanMessage(content=build_user_message(message, context))]}

            async for ev in handle.agent.astream_events(inputs, config=config, version="v2"):
                kind = ev.get("event")
                name = ev.get("name")
                run_id = ev.get("run_id")
                meta = ev.get("metadata") or {}
                node = meta.get("langgraph_node")

                if kind == "on_chain_start" and name in GRAPH_NODES and name == node:
                    node_starts[run_id] = (name, time.perf_counter())
                    record("node_started", node=name)
                    yield sse("node_started", {"node": name, "ts": time.time()})

                elif kind == "on_chain_end" and run_id in node_starts:
                    name_, t0 = node_starts.pop(run_id)
                    ms = int((time.perf_counter() - t0) * 1000)
                    record("node_completed", node=name_, duration_ms=ms, status="success")
                    yield sse("node_completed", {"node": name_, "duration_ms": ms})

                elif kind == "on_chat_model_stream" and node == "reasoner":
                    chunk = ev["data"].get("chunk")
                    text = chunk.content if chunk is not None and isinstance(chunk.content, str) else ""
                    if text:
                        answer_parts.append(text)
                        yield sse("answer_delta", {"text": text})

                elif kind == "on_chat_model_end" and node == "reasoner":
                    output = ev["data"].get("output")
                    usage = getattr(output, "usage_metadata", None) or {}
                    if usage:
                        in_tokens = (in_tokens or 0) + int(usage.get("input_tokens") or 0)
                        out_tokens = (out_tokens or 0) + int(usage.get("output_tokens") or 0)
                    if getattr(output, "tool_calls", None):
                        # Text streamed before a tool call is not the final answer.
                        if answer_parts:
                            answer_parts.clear()
                            yield sse("answer_reset", {})

                elif kind == "on_tool_start":
                    tool_count += 1
                    tool_starts[run_id] = (name, time.perf_counter())
                    args = sanitize_args(ev["data"].get("input"))
                    record("tool_started", tool=name, detail={"args": args})
                    yield sse("tool_started", {
                        "call_id": run_id, "tool": name, "label": TOOL_LABELS.get(name, name), "args": args,
                    })

                elif kind in ("on_tool_end", "on_tool_error") and run_id in tool_starts:
                    name_, t0 = tool_starts.pop(run_id)
                    ms = int((time.perf_counter() - t0) * 1000)
                    if kind == "on_tool_error":
                        t_status, result = "error", {"error": "TOOL_EXCEPTION", "detail": str(ev["data"].get("error"))[:300]}
                    else:
                        t_status, result = parse_tool_output(ev["data"].get("output"))
                    summary = None
                    if isinstance(result, dict):
                        summary = {k: result[k] for k in ("error", "detail", "row_count", "truncated") if k in result}
                        if "passages" in result:
                            summary["passages"] = len(result["passages"])
                    record("tool_completed", tool=name_, duration_ms=ms, status=t_status, detail=summary)
                    yield sse("tool_completed", {
                        "call_id": run_id, "tool": name_, "status": t_status, "duration_ms": ms, "result": result,
                    })

            # The checkpointed final message is the authoritative answer.
            final = ""
            snapshot = await handle.agent.aget_state(config)
            msgs = (snapshot.values or {}).get("messages", []) if snapshot else []
            if msgs and isinstance(msgs[-1], AIMessage) and not msgs[-1].tool_calls:
                content = msgs[-1].content
                final = content if isinstance(content, str) else "".join(
                    c.get("text", "") for c in content if isinstance(c, dict))
            if not final:
                final = "".join(answer_parts)
            latency = int((time.perf_counter() - started) * 1000)
            record("answer_completed", duration_ms=latency, status="success")
            yield sse("answer_completed", {
                "execution_id": execution_id, "content": final, "latency_ms": latency,
                "input_tokens": in_tokens, "output_tokens": out_tokens, "tool_calls": tool_count,
            })

    except asyncio.CancelledError:
        status, error_code, error_message = "cancelled", "CANCELLED", "Client disconnected or stopped generation."
        record("execution_cancelled", status="cancelled")
        raise
    except Exception as exc:
        status = "failed"
        error_code, error_message = classify_error(exc)
        log.warning("execution_failed", extra={"execution_id": execution_id, "error_code": error_code,
                                                "error_type": type(exc).__name__})
        record("execution_error", status="error", detail={"code": error_code})
        yield sse("execution_error", {"execution_id": execution_id, "code": error_code, "message": error_message})
    finally:
        latency = int((time.perf_counter() - started) * 1000)
        try:
            store.finish_run(execution_id, status, latency_ms=latency, input_tokens=in_tokens,
                             output_tokens=out_tokens, tool_calls=tool_count,
                             error_code=error_code, error_message=error_message)
        except Exception:
            log.exception("observability_finish_failed")
        log.info("execution_finished", extra={"execution_id": execution_id, "status": status, "latency_ms": latency})
