import asyncio
import json

from langchain_core.messages import AIMessage, AIMessageChunk, HumanMessage, ToolMessage

from src.cold_chain_logistics.api.dependencies import AgentHandle
from src.cold_chain_logistics.api.streaming import run_agent_stream

from .conftest import FakeAgent


def parse(chunks):
    out = []
    for chunk in chunks:
        lines = chunk.strip().split("\n")
        out.append((lines[0][len("event: "):], json.loads(lines[1][len("data: "):])))
    return out


def collect(handle, store, message="hi", thread="11111111-1111-1111-1111-111111111111"):
    async def go():
        return [c async for c in run_agent_stream(handle, store, message, thread)]

    return parse(asyncio.run(go()))


def scripted_events():
    meta_r = {"langgraph_node": "reasoner"}
    meta_t = {"langgraph_node": "tools"}
    tool_msg = ToolMessage(content=json.dumps({"columns": ["a"], "rows": [[1]], "row_count": 1, "truncated": False}),
                           tool_call_id="c1", name="query_telemetry_db")
    return [
        {"event": "on_chain_start", "name": "reasoner", "run_id": "n1", "metadata": meta_r, "data": {}},
        {"event": "on_chat_model_stream", "name": "ChatGroq", "run_id": "m1", "metadata": meta_r,
         "data": {"chunk": AIMessageChunk(content="Let me check. ")}},
        {"event": "on_chat_model_end", "name": "ChatGroq", "run_id": "m1", "metadata": meta_r,
         "data": {"output": AIMessage(content="Let me check. ",
                                      tool_calls=[{"name": "query_telemetry_db", "args": {"sql_query": "SELECT"},
                                                   "id": "c1"}],
                                      usage_metadata={"input_tokens": 100, "output_tokens": 10, "total_tokens": 110})}},
        {"event": "on_chain_end", "name": "reasoner", "run_id": "n1", "metadata": meta_r, "data": {}},
        {"event": "on_chain_start", "name": "tools", "run_id": "n2", "metadata": meta_t, "data": {}},
        {"event": "on_tool_start", "name": "query_telemetry_db", "run_id": "t1", "metadata": meta_t,
         "data": {"input": {"sql_query": "SELECT TOP 1 * FROM FDE_VIEWS.VW_ACTIVE_FLEET", "callbacks": object()}}},
        {"event": "on_tool_end", "name": "query_telemetry_db", "run_id": "t1", "metadata": meta_t,
         "data": {"output": tool_msg}},
        {"event": "on_chain_end", "name": "tools", "run_id": "n2", "metadata": meta_t, "data": {}},
        {"event": "on_chat_model_stream", "name": "ChatGroq", "run_id": "m2", "metadata": meta_r,
         "data": {"chunk": AIMessageChunk(content="All good.")}},
        {"event": "on_chat_model_end", "name": "ChatGroq", "run_id": "m2", "metadata": meta_r,
         "data": {"output": AIMessage(content="All good.",
                                      usage_metadata={"input_tokens": 200, "output_tokens": 5, "total_tokens": 205})}},
    ]


def test_stream_event_structure(store):
    agent = FakeAgent(events=scripted_events(), final=AIMessage(content="All good."))
    events = collect(AgentHandle(agent=agent, provider="GROQ", model="m"), store)
    types = [t for t, _ in events]

    assert types[0] == "execution_started"
    assert types[-1] == "answer_completed"
    assert "answer_reset" in types  # text streamed before a tool call is withdrawn
    assert types.index("tool_started") < types.index("tool_completed")

    started = dict(events)["execution_started"]
    assert started["thread_id"] == "11111111-1111-1111-1111-111111111111"
    tool_started = next(d for t, d in events if t == "tool_started")
    assert tool_started["args"] == {"sql_query": "SELECT TOP 1 * FROM FDE_VIEWS.VW_ACTIVE_FLEET"}
    tool_done = next(d for t, d in events if t == "tool_completed")
    assert tool_done["status"] == "success" and tool_done["result"]["row_count"] == 1
    assert isinstance(tool_done["duration_ms"], int)

    done = events[-1][1]
    assert done["content"] == "All good."
    assert done["input_tokens"] == 300 and done["output_tokens"] == 15 and done["tool_calls"] == 1

    run, recorded = store.run_events(started["execution_id"])
    assert run["status"] == "completed"
    assert any(e["type"] == "tool_completed" for e in recorded)


def test_stream_reports_rate_limit_error(store):
    class RateLimitError(Exception):
        status_code = 429

    agent = FakeAgent(events=[], raise_exc=RateLimitError("org_abc123 exceeded TPM"))
    events = collect(AgentHandle(agent=agent, provider="GROQ", model="m"), store)
    assert events[-1][0] == "execution_error"
    assert events[-1][1]["code"] == "LLM_RATE_LIMITED"
    assert "org_abc123" not in events[-1][1]["message"]  # provider text is not echoed


def test_threads_are_passed_through_separately(store):
    agent = FakeAgent(final=AIMessage(content="ok"))
    handle = AgentHandle(agent=agent, provider="GROQ", model="m")
    collect(handle, store, thread="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa")
    collect(handle, store, thread="bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb")
    ids = [cfg["configurable"]["thread_id"] for _, cfg in agent.calls]
    assert ids == ["aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"]


def test_real_langgraph_memory_isolation():
    """Two thread ids on the real graph shape + MemorySaver never see each other's messages."""
    from langgraph.checkpoint.memory import MemorySaver
    from langgraph.graph import START, MessagesState, StateGraph

    def echo(state):
        humans = [m.content for m in state["messages"] if isinstance(m, HumanMessage)]
        return {"messages": [AIMessage(content=" | ".join(humans))]}

    g = StateGraph(MessagesState)
    g.add_node("reasoner", echo)
    g.add_edge(START, "reasoner")
    graph = g.compile(checkpointer=MemorySaver())

    a = {"configurable": {"thread_id": "A"}}
    b = {"configurable": {"thread_id": "B"}}
    graph.invoke({"messages": [HumanMessage("alpha secret")]}, a)
    out_b = graph.invoke({"messages": [HumanMessage("bravo")]}, b)
    out_a = graph.invoke({"messages": [HumanMessage("alpha 2")]}, a)
    assert out_b["messages"][-1].content == "bravo"
    assert out_a["messages"][-1].content == "alpha secret | alpha 2"


def test_recent_context_keeps_tool_pairs_together():
    from src.cold_chain_logistics.orchestrator import recent_context

    msgs = []
    for i in range(5):
        msgs += [HumanMessage(f"q{i}"),
                 AIMessage(content="", tool_calls=[{"name": "t", "args": {}, "id": f"c{i}"}]),
                 ToolMessage(content="r", tool_call_id=f"c{i}"),
                 AIMessage(content=f"a{i}")]
    kept = recent_context(msgs, turns=2)
    assert isinstance(kept[0], HumanMessage) and kept[0].content == "q3"
    assert len(kept) == 8
