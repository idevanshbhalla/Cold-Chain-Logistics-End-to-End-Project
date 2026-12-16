import { ApiError } from './api'

export interface StreamEvent {
  event: string
  data: Record<string, unknown>
}

/** Parse a text/event-stream buffer into complete events plus the unconsumed remainder. */
export function parseSSE(buffer: string): { events: StreamEvent[]; rest: string } {
  const events: StreamEvent[] = []
  const normalized = buffer.replace(/\r\n/g, '\n')
  const blocks = normalized.split('\n\n')
  const rest = blocks.pop() ?? ''
  for (const block of blocks) {
    let event = 'message'
    const dataLines: string[] = []
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim()
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart())
    }
    if (!dataLines.length) continue
    try {
      events.push({ event, data: JSON.parse(dataLines.join('\n')) })
    } catch {
      /* ignore malformed event */
    }
  }
  return { events, rest }
}

/** POST a chat message and invoke onEvent for every server-sent event until the stream ends. */
export async function streamChat(
  body: { message: string; thread_id: string; context?: Record<string, unknown> | null },
  onEvent: (e: StreamEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  let res: Response
  try {
    res = await fetch('/api/chat/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(body),
      signal,
    })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err
    throw new ApiError('BACKEND_UNREACHABLE', 'Cannot reach the backend API. Is it running on port 8000?', 0)
  }
  if (!res.ok || !res.body) {
    let code = 'HTTP_ERROR'
    let message = `Request failed (${res.status}).`
    try {
      const j = await res.json()
      code = j?.error?.code ?? code
      message = j?.error?.message ?? message
    } catch {
      if (res.status >= 500) {
        code = 'BACKEND_UNREACHABLE'
        message = 'Cannot reach the backend API. Is it running on port 8000?'
      }
    }
    throw new ApiError(code, message, res.status)
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const { events, rest } = parseSSE(buffer)
    buffer = rest
    events.forEach(onEvent)
  }
  const { events } = parseSSE(buffer + '\n\n')
  events.forEach(onEvent)
}
