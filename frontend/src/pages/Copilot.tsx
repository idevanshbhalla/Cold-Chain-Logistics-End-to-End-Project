import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Check, Copy, CornerDownLeft, Eraser, RotateCw, Square, X } from 'lucide-react'
import { ToolStepRow } from '../components/ToolResult'
import { Button } from '../components/ui/button'
import { Field, Panel, Stamp } from '../components/ui/primitives'
import { useCopilot, type AssistantMessage, type Message } from '../hooks/copilot'
import { useSystemStatus } from '../hooks/queries'
import { cn, int, ms, num, riskTone, temp, ts } from '../lib/format'

const Markdown = lazy(() => import('../components/Markdown'))

const SUGGESTIONS = [
  'Identify the 5 highest-risk fleet records by delay probability and temperature.',
  'Find records near Los Angeles (lat ~33.8, lon ~-118.1), check the local weather there, and tell me if the cargo temperature violates the SOP for fresh perishables.',
  'What is the current weather at latitude 33.77, longitude -118.19?',
  'Explain the temperature breach SOP and its mitigation protocol.',
  'Compare average cargo condition score across risk classifications.',
  'A record shows 18.8 °C with delay probability 0.999. What investigation steps does the SOP require?',
]

const PHASES = ['Analyzing request', 'Querying SQL telemetry', 'Retrieving weather conditions', 'Searching compliance documents', 'Preparing response']

function Phase({ m }: { m: AssistantMessage }) {
  if (m.status !== 'streaming') return null
  return (
    <div className="flex items-center gap-2 px-3 py-2 text-xs text-ink-2" aria-live="polite">
      <span className="relative flex size-2">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-accent opacity-60" />
        <span className="relative inline-flex size-2 rounded-full bg-accent" />
      </span>
      {m.phase}
      <span className="ml-auto hidden gap-3 text-2xs text-ink-3 md:flex">
        {PHASES.map((p) => (
          <span key={p} className={cn(p === m.phase && 'text-accent')}>{p}</span>
        ))}
      </span>
    </div>
  )
}

function AssistantBlock({ m, isLast }: { m: AssistantMessage; isLast: boolean }) {
  const { retry, busy } = useCopilot()
  const [copied, setCopied] = useState(false)
  const statusTone = m.status === 'done' ? 'ok' : m.status === 'error' ? 'crit' : m.status === 'cancelled' ? 'warn' : 'accent'
  return (
    <article className="border border-seam bg-panel" aria-label="Copilot answer">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-seam px-3 py-1.5 text-xs">
        <span className="font-semibold text-ink">Copilot</span>
        <Stamp tone={statusTone}>{m.status === 'streaming' ? 'running' : m.status}</Stamp>
        {m.model && <span className="fig text-ink-3">{m.provider?.toLowerCase()} · {m.model}</span>}
        <span className="fig ml-auto flex gap-3 text-ink-3">
          {m.tools.length > 0 && <span>{m.tools.length} tool call{m.tools.length > 1 ? 's' : ''}</span>}
          {m.inputTokens != null && <span title="Tokens reported by the provider">{int(m.inputTokens)} in · {int(m.outputTokens)} out</span>}
          {m.latencyMs != null && <span className="w-14 text-right text-ink-2">{ms(m.latencyMs)}</span>}
        </span>
      </header>

      <Phase m={m} />

      {m.tools.length > 0 && (
        <section aria-label="Tool activity" className="border-b border-seam">
          <div className="plate-label px-3 pt-2">Tool activity · observed execution events</div>
          <ul>
            {m.tools.map((t) => (
              <ToolStepRow key={t.callId} step={t} />
            ))}
          </ul>
        </section>
      )}

      {m.content && (
        <div className="px-4 py-3">
          <div className="plate-label mb-1">AI-generated answer · decision support</div>
          <Suspense fallback={<p className="whitespace-pre-wrap text-ink-2">{m.content}</p>}>
            <Markdown text={m.content} />
          </Suspense>
          {m.status === 'streaming' && <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-accent align-middle" aria-hidden />}
        </div>
      )}

      {m.status === 'error' && m.error && (
        <div role="alert" className="border-t border-seam bg-crit-soft px-4 py-2.5 text-[0.8125rem]">
          <span className="font-medium text-crit">{m.error.message}</span>
          <span className="fig ml-2 text-2xs text-ink-3">{m.error.code}</span>
        </div>
      )}
      {m.status === 'cancelled' && (
        <div className="border-t border-seam px-4 py-2 text-xs text-ink-2">Stopped. Tool calls already sent may still have finished on the server.</div>
      )}

      {m.status !== 'streaming' && (
        <footer className="flex items-center gap-1 border-t border-seam px-2 py-1">
          {m.content && (
            <Button
              size="sm"
              variant="ghost"
              onClick={async () => {
                await navigator.clipboard.writeText(m.content)
                setCopied(true)
                setTimeout(() => setCopied(false), 1500)
              }}
            >
              {copied ? <Check /> : <Copy />} {copied ? 'Copied' : 'Copy'}
            </Button>
          )}
          {isLast && (m.status === 'error' || m.status === 'cancelled') && (
            <Button size="sm" variant="ghost" onClick={retry} disabled={busy}>
              <RotateCw /> Retry
            </Button>
          )}
          <span className="ml-auto pr-2 text-2xs text-ink-3">Recommendations need dispatcher approval; no action has been taken.</span>
        </footer>
      )}
    </article>
  )
}

function UserBlock({ m }: { m: Extract<Message, { role: 'user' }> }) {
  return (
    <div className="ml-auto max-w-[78ch]">
      <div className="border border-seam-strong bg-raised px-3.5 py-2.5 text-[0.875rem] text-ink whitespace-pre-wrap">{m.content}</div>
      {m.context && (
        <div className="mt-1 text-right text-2xs text-ink-3">
          with record <span className="fig">{ts(m.context.timestamp)}</span>
        </div>
      )}
    </div>
  )
}

export default function Copilot() {
  const { messages, busy, send, stop, clear, draftContext, setDraftContext, threadId } = useCopilot()
  const status = useSystemStatus()
  const [text, setText] = useState('')
  const endRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const agentDown = status.data && !status.data.agent_ready
  const location = useLocation()
  const navigate = useNavigate()

  // A question handed over from another page (e.g. Compliance search).
  useEffect(() => {
    const prompt = (location.state as { prompt?: string } | null)?.prompt
    if (prompt) {
      setText(`Using the SOP, explain: ${prompt}`)
      inputRef.current?.focus()
      navigate(location.pathname, { replace: true, state: null })
    }
  }, [location, navigate])

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' })
  }, [messages])

  useEffect(() => {
    if (draftContext && !text) {
      setText(
        `Analyze the selected record from ${ts(draftContext.timestamp)}: does it breach any SOP rule, what does the local weather at its coordinates look like now, and what should the dispatcher do?`,
      )
      inputRef.current?.focus()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftContext])

  const submit = () => {
    if (!text.trim() || busy) return
    send(text, draftContext)
    setText('')
  }

  const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant')

  return (
    <div className="grid grid-cols-1 h-full min-h-0 xl:grid-cols-[minmax(0,1fr)_320px]">
      <div className="flex min-h-0 flex-col">
        <div className="min-h-0 flex-1 overflow-auto px-3 py-4 md:px-6">
          <div className="mx-auto max-w-[980px] space-y-4">
            {messages.length === 0 ? (
              <section aria-label="Suggested questions" className="pt-6">
                <h2 className="text-lg font-semibold">Ask about the fleet, the weather or the SOP</h2>
                <p className="mt-1 max-w-[70ch] text-ink-2">
                  The copilot answers with three tools it can actually run: read-only SQL over the telemetry view, live weather from
                  Open-Meteo, and semantic search over the SOP documents. Every tool call is shown with its input, result and duration.
                </p>
                <ul className="mt-5 divide-y divide-seam border border-seam bg-panel">
                  {SUGGESTIONS.map((s) => (
                    <li key={s}>
                      <button
                        onClick={() => {
                          setText(s)
                          inputRef.current?.focus()
                        }}
                        className="flex w-full cursor-pointer items-center gap-3 px-4 py-2.5 text-left text-[0.8125rem] text-ink-2 hover:bg-hover hover:text-ink"
                      >
                        <CornerDownLeft className="size-3.5 shrink-0 text-ink-3" />
                        {s}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : (
              messages.map((m) =>
                m.role === 'user' ? <UserBlock key={m.id} m={m} /> : <AssistantBlock key={m.id} m={m} isLast={m === lastAssistant} />,
              )
            )}
            <div ref={endRef} />
          </div>
        </div>

        <div className="border-t border-seam bg-panel px-3 py-3 md:px-6">
          <div className="mx-auto max-w-[980px]">
            {agentDown && (
              <p role="alert" className="mb-2 text-xs text-crit">
                The agent is not available on the server. See Settings & System Health.
              </p>
            )}
            {draftContext && (
              <div className="mb-2 flex items-center gap-2 text-xs">
                <span className="text-ink-3">Attached record</span>
                <Stamp tone="accent">
                  <span className="fig normal-case">{ts(draftContext.timestamp)}</span>
                </Stamp>
                <span className="fig text-ink-2">
                  {temp(draftContext.temperature_c)} · {draftContext.risk_classification}
                </span>
                <Button size="icon-sm" variant="ghost" aria-label="Remove attached record" onClick={() => setDraftContext(null)}>
                  <X />
                </Button>
              </div>
            )}
            <div className="flex items-end gap-2">
              <label htmlFor="composer" className="sr-only">Message the copilot</label>
              <textarea
                id="composer"
                ref={inputRef}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    submit()
                  }
                }}
                rows={2}
                maxLength={4000}
                placeholder="Ask about records, weather at a coordinate, or what the SOP requires…"
                className="min-h-[3.25rem] flex-1 resize-y rounded-[2px] border border-seam-strong bg-raised px-3 py-2 text-[0.875rem] text-ink placeholder:text-ink-3 hover:border-ink-3"
              />
              {busy ? (
                <Button variant="danger" size="lg" onClick={stop}>
                  <Square /> Stop
                </Button>
              ) : (
                <Button variant="primary" size="lg" onClick={submit} disabled={!text.trim() || agentDown}>
                  Send <CornerDownLeft />
                </Button>
              )}
            </div>
            <p className="mt-1.5 text-2xs text-ink-3">Enter to send · Shift+Enter for a new line · Groq free tier allows about 8,000 tokens per minute</p>
          </div>
        </div>
      </div>

      <aside className="hidden min-h-0 flex-col gap-3 overflow-auto border-l border-seam bg-ground p-3 xl:flex">
        <Panel
          title="Conversation"
          actions={
            <Button size="sm" variant="ghost" onClick={() => void clear()} disabled={!messages.length && !draftContext}>
              <Eraser /> Clear
            </Button>
          }
        >
          <div className="seam-grid grid-cols-2">
            <Field label="Thread" value={threadId.slice(0, 8)} sub="this browser tab only" />
            <Field label="Turns" value={int(messages.filter((m) => m.role === 'user').length)} sub="last 3 sent to the model" />
            <Field label="Provider" value={status.data?.llm_provider ?? '—'} />
            <Field label="Model" value={<span className="text-xs">{status.data?.llm_model ?? '—'}</span>} />
          </div>
        </Panel>

        {draftContext && (
          <Panel title="Attached record">
            <div className="seam-grid grid-cols-2">
              <Field label="Timestamp" value={<span className="text-xs">{ts(draftContext.timestamp)}</span>} />
              <Field label="Temp" value={temp(draftContext.temperature_c)} tone={(draftContext.temperature_c ?? 0) > 4 ? 'crit' : undefined} />
              <Field label="Risk" value={<Stamp tone={riskTone(draftContext.risk_classification)}>{draftContext.risk_classification}</Stamp>} />
              <Field label="Delay prob" value={num(draftContext.delay_probability, 3)} />
            </div>
          </Panel>
        )}

        <Panel title="What the copilot can access">
          <ul className="divide-y divide-seam text-xs">
            <li className="px-3.5 py-2.5">
              <div className="font-medium text-ink">SQL telemetry</div>
              <div className="text-ink-2">One SELECT over FDE_VIEWS.VW_ACTIVE_FLEET as USER_FDE_RO. Parsed and checked before it runs; max 50 rows.</div>
            </li>
            <li className="px-3.5 py-2.5">
              <div className="font-medium text-ink">Live weather</div>
              <div className="text-ink-2">Open-Meteo current conditions for a coordinate. Weather only.</div>
            </li>
            <li className="px-3.5 py-2.5">
              <div className="font-medium text-ink">SOP search</div>
              <div className="text-ink-2">Semantic search over the indexed policy documents in Pinecone.</div>
            </li>
          </ul>
        </Panel>
      </aside>
    </div>
  )
}
