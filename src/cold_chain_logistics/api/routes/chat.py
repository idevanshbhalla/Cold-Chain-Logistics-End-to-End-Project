from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse

from ..dependencies import AgentHandle, get_agent, get_store
from ..observability import RunStore
from ..schemas import ChatRequest
from ..streaming import run_agent_stream

router = APIRouter(prefix="/api/chat", tags=["chat"])


@router.post("/stream", summary="Run the LangGraph agent and stream execution events (SSE)")
async def chat_stream(
    body: ChatRequest,
    agent: AgentHandle = Depends(get_agent),
    store: RunStore = Depends(get_store),
) -> StreamingResponse:
    if not agent.ready:
        raise HTTPException(503, detail="The agent is not available. Check the LLM configuration on the server.")
    thread_id = body.thread_id or str(uuid.uuid4())
    lock = agent.lock_for(thread_id)
    if lock.locked():
        raise HTTPException(409, detail="This conversation is already running a request.")

    async def events():
        async with lock:
            async for chunk in run_agent_stream(agent, store, body.message, thread_id, body.context):
                yield chunk

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no", "X-Thread-Id": thread_id},
    )


@router.delete("/{thread_id}", summary="Forget a conversation's memory")
async def clear_thread(thread_id: str, agent: AgentHandle = Depends(get_agent)) -> dict:
    try:
        uuid.UUID(thread_id)
    except ValueError:
        raise HTTPException(422, detail="thread_id must be a UUID.")
    if agent.ready:
        checkpointer = getattr(agent.agent, "checkpointer", None)
        if checkpointer is not None and hasattr(checkpointer, "adelete_thread"):
            await checkpointer.adelete_thread(thread_id)
    agent.thread_locks.pop(thread_id, None)
    return {"cleared": True}


