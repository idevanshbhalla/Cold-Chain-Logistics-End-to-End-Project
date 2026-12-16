import sys
from pathlib import Path
from typing import Annotated, TypedDict

from langchain_core.messages import BaseMessage, HumanMessage, SystemMessage
from langgraph.checkpoint.memory import MemorySaver
from langgraph.graph import START, StateGraph
from langgraph.graph.message import add_messages
from langgraph.prebuilt import ToolNode, tools_condition

# ===============================================
# 1. SETUP & PATH RESOLUTION
# ===============================================

script_dir = Path(__file__).resolve().parent
project_root = script_dir.parents[1]

if str(project_root) not in sys.path:
    sys.path.insert(0, str(project_root))

from src.cold_chain_logistics.agent_tools import (  # noqa: E402
    fetch_corridor_conditions,
    query_telemetry_db,
    search_compliance_sop,
)
from src.cold_chain_logistics.config import get_settings  # noqa: E402

settings = get_settings()


class AgentState(TypedDict):
    messages: Annotated[list[BaseMessage], add_messages]


# =============================================
# 2. FACTORY INITIALIZATION: AGENT REASONER LLM
# =============================================

AGENT_LLM_SETTING = settings.llm_provider

if AGENT_LLM_SETTING == "GROQ":
    from langchain_groq import ChatGroq

    from src.cold_chain_logistics.config import env

    model_name = settings.groq_model
    groq_api_key = env("GROQ_API_KEY")
    if not groq_api_key:
        raise ValueError("Missing GROQ_API_KEY in .env")

    print(f"Brain Mode: Groq Cloud [{model_name}]")
    llm = ChatGroq(
        model=model_name,
        temperature=0,
        max_tokens=2048,
        api_key=groq_api_key,
        max_retries=2,
        timeout=60,
    )

elif AGENT_LLM_SETTING == "OLLAMA":
    from langchain_ollama import ChatOllama

    model_name = settings.ollama_model
    print(f"Brain Mode: Local Ollama [{model_name}]")
    llm = ChatOllama(model=model_name, temperature=0, num_predict=1024)

else:
    raise ValueError(f"Unsupported LLM provider: {AGENT_LLM_SETTING}")

LLM_PROVIDER = AGENT_LLM_SETTING
LLM_MODEL = model_name

fde_tools = [
    query_telemetry_db,
    fetch_corridor_conditions,
    search_compliance_sop,
]

llm_with_tools = llm.bind_tools(fde_tools)


def load_system_prompt() -> str:
    try:
        return settings.system_prompt_file.read_text(encoding="utf-8")
    except FileNotFoundError:
        print(f"Warning: could not find {settings.system_prompt_file}; using a minimal prompt.")
        return "You are a helpful AI cold-chain logistics assistant."


SYSTEM_PROMPT = SystemMessage(content=load_system_prompt())

# Hard stop for runaway tool loops (each reasoner->tools round trip is 2 steps).
RECURSION_LIMIT = 16

# Only the most recent turns are sent to the LLM. The full history stays in the
# checkpointer; this keeps prompt size (and free-tier token usage) bounded.
CONTEXT_TURNS = 3


def recent_context(messages: list[BaseMessage], turns: int = CONTEXT_TURNS) -> list[BaseMessage]:
    """Slice from the start of the N-th most recent user turn, so tool calls and their
    results are never separated."""
    starts = [i for i, m in enumerate(messages) if isinstance(m, HumanMessage)]
    if len(starts) <= turns:
        return messages
    return messages[starts[-turns]:]


# ==============================
# 3. GRAPH ARCHITECTURE ASSEMBLY
# ==============================


def reasoning_node(state: AgentState):
    # The system prompt is prepended on every call instead of being stored in the
    # thread, so every conversation always gets it, including after a restart.
    history = [m for m in state["messages"] if not isinstance(m, SystemMessage)]
    messages = [SYSTEM_PROMPT, *recent_context(history)]
    response = llm_with_tools.invoke(messages)
    return {"messages": [response]}


print("Compiling LangGraph FDE Orchestrator...")

graph_builder = StateGraph(AgentState)
graph_builder.add_node("reasoner", reasoning_node)
graph_builder.add_node("tools", ToolNode(fde_tools))
graph_builder.add_edge(START, "reasoner")
graph_builder.add_conditional_edges("reasoner", tools_condition)
graph_builder.add_edge("tools", "reasoner")

# MemorySaver keeps each conversation (thread_id) in process memory.
fde_agent = graph_builder.compile(checkpointer=MemorySaver())


# ============================================
# 4. CHAT LOOP TESTING PANEL
# ============================================

if __name__ == "__main__":
    print("\n" + "=" * 55)
    print("FDE SUPPLY CHAIN ORCHESTRATOR STATE MACHINE ONLINE")
    print(f"CONFIGURED EXECUTION: [LLM: {LLM_PROVIDER} {LLM_MODEL}] -> [Embeddings: {settings.embeddings_provider}]")
    print("=" * 55 + "\n")

    thread_config = {"configurable": {"thread_id": "production_test_1"}, "recursion_limit": RECURSION_LIMIT}

    while True:
        user_input = input("\nDispatcher > ").strip()
        if user_input.lower() in ["exit", "quit"]:
            break
        if not user_input:
            continue

        try:
            events = fde_agent.stream(
                {"messages": [("user", user_input)]},
                config=thread_config,
                stream_mode="updates",
            )
            for event in events:
                for node_name, node_state in event.items():
                    if node_name == "tools":
                        print("[System] External tool executed...")
                    elif node_name == "reasoner":
                        latest_msg = node_state["messages"][-1]
                        if latest_msg.content and not latest_msg.tool_calls:
                            print(f"\nFDE Agent:\n{latest_msg.content}")
        except Exception as e:
            print(f"\nAgent Execution Error: {e}")
