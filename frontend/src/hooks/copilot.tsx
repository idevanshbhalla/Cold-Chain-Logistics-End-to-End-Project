import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from '../lib/api'
import { streamChat, type StreamEvent } from '../lib/sse'
import type { FleetRecord } from '../lib/types'

export interface ToolStep {
  callId: string
  tool: string
  label: string
  args: Record<string, unknown>
  status: 'running' | 'success' | 'error'
  durationMs?: number
  result?: unknown
}

export interface NodeStep {
  node: string
  durationMs?: number
}

export interface AssistantMessage {
  role: 'assistant'
  id: string
  executionId?: string
  status: 'streaming' | 'done' | 'error' | 'cancelled'
  phase: string
  content: string
  tools: ToolStep[]
  nodes: NodeStep[]
  latencyMs?: number
  inputTokens?: number | null
  outputTokens?: number | null
  model?: string
  provider?: string
  error?: { code: string; message: string }
}

export interface UserMessage {
  role: 'user'
  id: string
  content: string
  context?: FleetRecord | null
}

export type Message = UserMessage | AssistantMessage

interface CopilotState {
  threadId: string
  messages: Message[]
  busy: boolean
  draftContext: FleetRecord | null
  setDraftContext: (r: FleetRecord | null) => void
  send: (text: string, context?: FleetRecord | null) => void
  stop: () => void
  retry: () => void
  clear: () => Promise<void>
}

const Ctx = createContext<CopilotState | null>(null)

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`)

function sessionThread(): string {
  try {
    const existing = sessionStorage.getItem('ccl-thread')
    if (existing) return existing
    const id = uid()
    sessionStorage.setItem('ccl-thread', id)
    return id
  } catch {
    return uid()
  }
}

function contextPayload(r: FleetRecord | null | undefined) {
  if (!r) return null
  const { rule_flags: _flags, ...rest } = r
  void _flags
  return rest as Record<string, unknown>
}

export function CopilotProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [threadId, setThreadId] = useState(sessionThread)
  const [messages, setMessages] = useState<Message[]>([])
  const [busy, setBusy] = useState(false)
  const [draftContext, setDraftContext] = useState<FleetRecord | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  const patch = useCallback((id: string, fn: (m: AssistantMessage) => AssistantMessage) => {
    setMessages((all) => all.map((m) => (m.role === 'assistant' && m.id === id ? fn(m) : m)))
  }, [])

  const run = useCallback(
    async (text: string, context: FleetRecord | null | undefined, thread: string) => {
      const assistantId = uid()
      setMessages((all) => [
        ...all,
        { role: 'user', id: uid(), content: text, context: context ?? null },
        { role: 'assistant', id: assistantId, status: 'streaming', phase: 'Analyzing request', content: '', tools: [], nodes: [] },
      ])
      setBusy(true)
      const controller = new AbortController()
      abortRef.current = controller
      let reasonerRounds = 0

      const onEvent = ({ event, data }: StreamEvent) => {
        switch (event) {
          case 'execution_started':
            patch(assistantId, (m) => ({
              ...m,
              executionId: String(data.execution_id),
              model: data.model as string,
              provider: data.provider as string,
            }))
            break
          case 'node_started':
            if (data.node === 'reasoner') {
              reasonerRounds += 1
              if (reasonerRounds > 1) patch(assistantId, (m) => ({ ...m, phase: 'Preparing response' }))
            }
            break
          case 'node_completed':
            patch(assistantId, (m) => ({
              ...m,
              nodes: [...m.nodes, { node: String(data.node), durationMs: data.duration_ms as number }],
            }))
            break
          case 'tool_started':
            patch(assistantId, (m) => ({
              ...m,
              phase: String(data.label ?? data.tool),
              tools: [
                ...m.tools,
                {
                  callId: String(data.call_id),
                  tool: String(data.tool),
                  label: String(data.label ?? data.tool),
                  args: (data.args as Record<string, unknown>) ?? {},
                  status: 'running',
                },
              ],
            }))
            break
          case 'tool_completed':
            patch(assistantId, (m) => ({
              ...m,
              tools: m.tools.map((t) =>
                t.callId === data.call_id
                  ? { ...t, status: data.status === 'error' ? 'error' : 'success', durationMs: data.duration_ms as number, result: data.result }
                  : t,
              ),
            }))
            break
          case 'answer_delta':
            patch(assistantId, (m) => ({ ...m, phase: 'Writing answer', content: m.content + String(data.text ?? '') }))
            break
          case 'answer_reset':
            patch(assistantId, (m) => ({ ...m, content: '' }))
            break
          case 'answer_completed':
            patch(assistantId, (m) => ({
              ...m,
              status: 'done',
              phase: 'Completed',
              content: String(data.content ?? m.content),
              latencyMs: data.latency_ms as number,
              inputTokens: data.input_tokens as number | null,
              outputTokens: data.output_tokens as number | null,
            }))
            break
          case 'execution_error':
            patch(assistantId, (m) => ({
              ...m,
              status: 'error',
              phase: 'Failed',
              error: { code: String(data.code), message: String(data.message) },
            }))
            break
        }
      }

      try {
        await streamChat({ message: text, thread_id: thread, context: contextPayload(context) }, onEvent, controller.signal)
        patch(assistantId, (m) =>
          m.status === 'streaming'
            ? { ...m, status: 'error', phase: 'Failed', error: { code: 'STREAM_ENDED', message: 'The connection closed before the answer finished.' } }
            : m,
        )
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          patch(assistantId, (m) => ({
            ...m,
            status: 'cancelled',
            phase: 'Stopped',
            tools: m.tools.map((t) => (t.status === 'running' ? { ...t, status: 'error', result: { error: 'CANCELLED' } } : t)),
          }))
        } else {
          const e = err instanceof ApiError ? err : new ApiError('UNKNOWN', 'Unexpected error while streaming.', 0)
          patch(assistantId, (m) => ({ ...m, status: 'error', phase: 'Failed', error: { code: e.code, message: e.message } }))
        }
      } finally {
        abortRef.current = null
        setBusy(false)
        queryClient.invalidateQueries({ queryKey: ['activity'] })
      }
    },
    [patch, queryClient],
  )

  const send = useCallback(
    (text: string, context?: FleetRecord | null) => {
      const trimmed = text.trim()
      if (!trimmed || busy) return
      void run(trimmed, context ?? null, threadId)
      setDraftContext(null)
    },
    [busy, run, threadId],
  )

  const stop = useCallback(() => abortRef.current?.abort(), [])

  const retry = useCallback(() => {
    if (busy) return
    const lastUser = [...messages].reverse().find((m): m is UserMessage => m.role === 'user')
    if (!lastUser) return
    // Drop the failed exchange from the view, then resend the same question.
    setMessages((all) => {
      const idx = all.lastIndexOf(lastUser)
      return idx >= 0 ? all.slice(0, idx) : all
    })
    void run(lastUser.content, lastUser.context ?? null, threadId)
  }, [busy, messages, run, threadId])

  const clear = useCallback(async () => {
    abortRef.current?.abort()
    const old = threadId
    const next = uid()
    try {
      sessionStorage.setItem('ccl-thread', next)
    } catch {
      /* ignore */
    }
    setThreadId(next)
    setMessages([])
    setDraftContext(null)
    try {
      await api.clearThread(old)
    } catch {
      /* the server forgets the old thread on restart anyway */
    }
  }, [threadId])

  const value = useMemo(
    () => ({ threadId, messages, busy, draftContext, setDraftContext, send, stop, retry, clear }),
    [threadId, messages, busy, draftContext, send, stop, retry, clear],
  )
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useCopilot() {
  const v = useContext(Ctx)
  if (!v) throw new Error('useCopilot must be used inside CopilotProvider')
  return v
}
