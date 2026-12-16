import { Fragment, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button } from '../components/ui/button'
import { EmptyState, ErrorState, Field, Panel, Skeleton, Stamp } from '../components/ui/primitives'
import { useActivity, useRun } from '../hooks/queries'
import { clock, cn, int, ms } from '../lib/format'
import type { RunEvent } from '../lib/types'

const statusTone = { completed: 'ok', failed: 'crit', cancelled: 'warn', interrupted: 'warn', running: 'accent' } as const

const EVENT_LABEL: Record<string, string> = {
  execution_started: 'Execution started',
  node_started: 'Node entered',
  node_completed: 'Node completed',
  tool_started: 'Tool called',
  tool_completed: 'Tool returned',
  answer_completed: 'Answer completed',
  execution_error: 'Execution failed',
  execution_cancelled: 'Cancelled',
}

function Timeline({ id }: { id: string }) {
  const { data, error, isLoading } = useRun(id)
  if (error) return <ErrorState error={error} compact />
  if (isLoading || !data) return <Skeleton className="m-3 h-24" />
  const t0 = data.events[0]?.ts ?? data.run.started_at
  const visible = data.events.filter((e) => e.type !== 'node_started')
  return (
    <ol className="relative ml-6 border-l border-seam-strong py-2">
      {visible.map((e: RunEvent) => {
        const tone =
          e.status === 'error' ? 'bg-crit' : e.type.startsWith('tool') ? 'bg-accent' : e.type === 'answer_completed' ? 'bg-ok' : 'bg-ink-3'
        const detail = e.detail as Record<string, unknown> | null
        return (
          <li key={e.seq} className="relative grid grid-cols-[64px_minmax(0,1fr)_72px] items-baseline gap-3 py-1 pl-4 pr-3 text-xs">
            <span aria-hidden className={cn('absolute -left-[4.5px] top-2 size-2 rounded-full', tone)} />
            <span className="fig text-ink-3">+{((e.ts - t0) * 1000).toFixed(0)} ms</span>
            <span className="min-w-0">
              <span className="text-ink">{EVENT_LABEL[e.type] ?? e.type}</span>
              {e.node && <span className="fig ml-2 text-ink-2">{e.node}</span>}
              {e.tool && <span className="fig ml-2 text-accent">{e.tool}</span>}
              {detail && 'args' in detail && (
                <span className="fig mt-0.5 block truncate text-2xs text-ink-3">{JSON.stringify(detail.args)}</span>
              )}
              {detail && !('args' in detail) && (
                <span className="fig mt-0.5 block truncate text-2xs text-ink-3">{JSON.stringify(detail)}</span>
              )}
            </span>
            <span className="fig text-right text-ink-2">{e.duration_ms != null ? ms(e.duration_ms) : ''}</span>
          </li>
        )
      })}
    </ol>
  )
}

export default function AgentActivity() {
  const [offset, setOffset] = useState(0)
  const [open, setOpen] = useState<string | null>(null)
  const { data, error, isLoading, refetch } = useActivity(25, offset)

  if (error && !data) return <div className="p-4"><Panel title="Agent activity"><ErrorState error={error} onRetry={() => refetch()} /></Panel></div>
  const t = data?.totals

  return (
    <div className="space-y-3 p-3 md:p-4">
      <section aria-label="Execution totals" className="border border-seam-strong">
        <div className="seam-grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8">
          {!t ? (
            Array.from({ length: 8 }).map((_, i) => <div key={i} className="p-3"><Skeleton className="h-10" /></div>)
          ) : (
            <>
              <Field label="Requests" value={<span className="text-xl">{int(t.total)}</span>} />
              <Field label="Completed" value={<span className="text-xl">{int(t.completed)}</span>} tone="ok" />
              <Field label="Failed" value={<span className="text-xl">{int(t.failed)}</span>} tone={t.failed ? 'crit' : undefined} />
              <Field label="Cancelled / interrupted" value={<span className="text-xl">{int(t.cancelled + t.interrupted)}</span>} />
              <Field label="p50 latency" value={ms(t.p50_latency_ms)} sub="completed runs, end to end" />
              <Field label="p95 latency" value={ms(t.p95_latency_ms)} />
              <Field label="Input tokens" value={int(t.input_tokens)} sub={`reported on ${int(t.runs_with_tokens)} runs`} />
              <Field label="Output tokens" value={int(t.output_tokens)} />
            </>
          )}
        </div>
        <div className="border-t border-seam bg-raised px-3.5 py-1.5 text-2xs text-ink-3">
          Recorded by the API for every copilot request in a local SQLite file (data/observability). Only measured values; tokens appear when the
          provider reports them.
        </div>
      </section>

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-3">
        <Panel title="Tool invocations" className="xl:col-span-2">
          {data && data.tools.length === 0 ? (
            <EmptyState title="No tool calls yet">Ask the <Link className="text-accent underline" to="/copilot">Copilot</Link> a data question.</EmptyState>
          ) : (
            <table className="w-full text-[0.8125rem]">
              <thead>
                <tr className="border-b border-seam">
                  {['Tool', 'Calls', 'Succeeded', 'Failed', 'Avg', 'Max'].map((h, i) => (
                    <th key={h} className={cn('plate-label px-3.5 py-2 font-medium', i ? 'text-right' : 'text-left')}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(data?.tools ?? []).map((r) => (
                  <tr key={r.tool} className="border-b border-seam last:border-0">
                    <td className="fig px-3.5 py-2 text-ink">{r.tool}</td>
                    <td className="fig px-3.5 text-right">{int(r.calls)}</td>
                    <td className="fig px-3.5 text-right text-ok">{int(r.succeeded)}</td>
                    <td className={cn('fig px-3.5 text-right', r.failed ? 'text-crit' : 'text-ink-3')}>{int(r.failed)}</td>
                    <td className="fig px-3.5 text-right">{ms(r.avg_ms)}</td>
                    <td className="fig px-3.5 text-right">{ms(r.max_ms)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
        <Panel title="Errors and models">
          <ul className="divide-y divide-seam text-xs">
            {(data?.errors ?? []).map((e) => (
              <li key={e.error_code} className="flex items-center gap-2 px-3.5 py-2">
                <Stamp tone="crit">{e.error_code}</Stamp>
                <span className="text-ink-3">last {clock(e.last_seen)}</span>
                <span className="fig ml-auto">{int(e.count)}</span>
              </li>
            ))}
            {data && data.errors.length === 0 && <li className="px-3.5 py-2.5 text-ink-3">No errors recorded.</li>}
            {(data?.models ?? []).map((m) => (
              <li key={m.provider + m.model} className="flex items-center gap-2 px-3.5 py-2">
                <span className="text-ink-2">{m.provider}</span>
                <span className="fig text-ink">{m.model}</span>
                <span className="fig ml-auto">{int(m.runs)} runs</span>
              </li>
            ))}
          </ul>
        </Panel>
      </div>

      <Panel title="Executions" meta="select a run to see its LangGraph node and tool timeline">
        {isLoading ? (
          <Skeleton className="m-3 h-40" />
        ) : data && data.runs.length === 0 ? (
          <EmptyState title="No executions recorded yet">Runs appear here as soon as the Copilot answers a question.</EmptyState>
        ) : (
          <table className="w-full text-[0.8125rem]">
            <thead>
              <tr className="border-b border-seam">
                <th className="w-8" />
                {['Started', 'Question', 'Status', 'Tools', 'Tokens in / out', 'Latency'].map((h, i) => (
                  <th key={h} className={cn('plate-label px-3 py-2 font-medium', i >= 3 ? 'text-right' : 'text-left')}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(data?.runs ?? []).map((r) => (
                <Fragment key={r.execution_id}>
                  <tr
                    onClick={() => setOpen(open === r.execution_id ? null : r.execution_id)}
                    className={cn('cursor-pointer border-b border-seam hover:bg-hover', open === r.execution_id && 'bg-raised')}
                    aria-expanded={open === r.execution_id}
                  >
                    <td className="pl-3">
                      <ChevronRight className={cn('size-3.5 text-ink-3 transition-transform', open === r.execution_id && 'rotate-90')} />
                    </td>
                    <td className="fig whitespace-nowrap px-3 py-2 text-ink-2">{clock(r.started_at)}</td>
                    <td className="max-w-[46ch] truncate px-3 text-ink" title={r.question_preview ?? ''}>{r.question_preview}</td>
                    <td className="px-3">
                      <Stamp tone={statusTone[r.status]}>{r.status}</Stamp>
                      {r.error_code && <span className="fig ml-2 text-2xs text-crit">{r.error_code}</span>}
                    </td>
                    <td className="fig px-3 text-right">{int(r.tool_calls)}</td>
                    <td className="fig whitespace-nowrap px-3 text-right text-ink-2">
                      {r.input_tokens != null ? `${int(r.input_tokens)} / ${int(r.output_tokens)}` : '—'}
                    </td>
                    <td className="fig px-3 text-right">{ms(r.latency_ms)}</td>
                  </tr>
                  {open === r.execution_id && (
                    <tr className="border-b border-seam bg-ground">
                      <td colSpan={7}>
                        {r.error_message && <p className="px-6 pt-2 text-xs text-crit">{r.error_message}</p>}
                        <Timeline id={r.execution_id} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
        <div className="flex items-center gap-2 border-t border-seam px-3 py-1.5">
          <span className="fig text-xs text-ink-3">{data ? `${int(offset + 1)}–${int(offset + data.runs.length)} of ${int(data.totals.total)}` : ''}</span>
          <Button size="sm" variant="ghost" className="ml-auto" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 25))}>
            Newer
          </Button>
          <Button size="sm" variant="ghost" disabled={!data || offset + 25 >= data.totals.total} onClick={() => setOffset(offset + 25)}>
            Older
          </Button>
        </div>
      </Panel>
    </div>
  )
}
