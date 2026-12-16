import { useState } from 'react'
import { ChevronRight, CloudSun, Database, FileSearch, Loader2, CheckCircle2, XCircle } from 'lucide-react'
import { cn, ms } from '../lib/format'
import type { ToolStep } from '../hooks/copilot'
import { Stamp } from './ui/primitives'

const ICONS: Record<string, typeof Database> = {
  query_telemetry_db: Database,
  fetch_corridor_conditions: CloudSun,
  search_compliance_sop: FileSearch,
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

function SqlResult({ r }: { r: Obj }) {
  const cols = (r.columns as string[]) ?? []
  const rows = (r.rows as unknown[][]) ?? []
  return (
    <div>
      <div className="max-h-64 overflow-auto border border-seam">
        <table className="w-full border-collapse text-xs">
          <thead className="sticky top-0 bg-raised">
            <tr>
              {cols.map((c) => (
                <th key={c} className="border-b border-seam px-2 py-1 text-left plate-label whitespace-nowrap">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i} className="border-b border-seam last:border-0">
                {row.map((v, j) => (
                  <td key={j} className="fig whitespace-nowrap px-2 py-1 text-ink-2">
                    {typeof v === 'number' ? (Number.isInteger(v) ? v : v.toFixed(4)) : String(v ?? '—')}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-1 text-2xs text-ink-3">
        {String(r.row_count)} row{r.row_count === 1 ? '' : 's'} returned{r.truncated ? ' · truncated at the 50-row limit' : ''} · read-only as
        USER_FDE_RO
      </p>
    </div>
  )
}

function WeatherResult({ r }: { r: Obj }) {
  const cells: [string, string][] = [
    ['Air temperature', r.air_temperature_c != null ? `${r.air_temperature_c} °C` : '—'],
    ['Wind speed', r.wind_speed_kmh != null ? `${r.wind_speed_kmh} km/h` : '—'],
    ['Precipitation', r.precipitation_mm != null ? `${r.precipitation_mm} mm` : '—'],
    ['Weather code', r.weather_code != null ? String(r.weather_code) : '—'],
  ]
  return (
    <div>
      <div className="seam-grid grid-cols-2 border border-seam sm:grid-cols-4">
        {cells.map(([k, v]) => (
          <div key={k} className="px-2.5 py-1.5">
            <div className="plate-label">{k}</div>
            <div className="fig text-[0.8125rem] text-ink">{v}</div>
          </div>
        ))}
      </div>
      <p className="mt-1 text-2xs text-ink-3">
        <Stamp tone="accent" className="mr-1.5">Live</Stamp>
        {String(r.source)} · observed {String(r.observed_at_utc ?? '—')} UTC at {String(r.latitude)}, {String(r.longitude)} · today, not the
        record's historical time
      </p>
    </div>
  )
}

function SopResult({ r }: { r: Obj }) {
  const passages = (r.passages as Obj[]) ?? []
  if (!passages.length) return <p className="text-xs text-ink-2">{String(r.detail ?? 'No passages found.')}</p>
  return (
    <ol className="space-y-2">
      {passages.map((p, i) => (
        <li key={i} className="border border-seam">
          <div className="flex items-center gap-2 border-b border-seam bg-raised px-2.5 py-1 text-2xs">
            <span className="fig text-ink">{String(p.source_file)}</span>
            {p.section ? <span className="truncate text-ink-3">{String(p.section).split(' > ').pop()}</span> : null}
            <span className="fig ml-auto whitespace-nowrap text-ink-3" title="Cosine similarity returned by Pinecone">
              similarity {Number(p.score).toFixed(3)}
            </span>
          </div>
          <blockquote className="whitespace-pre-wrap px-2.5 py-1.5 text-xs leading-relaxed text-ink-2">{String(p.text)}</blockquote>
        </li>
      ))}
    </ol>
  )
}

export function ToolResultView({ tool, result }: { tool: string; result: unknown }) {
  if (isObj(result) && 'error' in result) {
    return (
      <p className="text-xs text-crit">
        <span className="fig">{String(result.error)}</span>
        {result.detail ? <span className="text-ink-2"> · {String(result.detail)}</span> : null}
      </p>
    )
  }
  if (!isObj(result)) return <pre className="fig whitespace-pre-wrap text-xs text-ink-2">{String(result ?? '')}</pre>
  if (tool === 'query_telemetry_db') return <SqlResult r={result} />
  if (tool === 'fetch_corridor_conditions') return <WeatherResult r={result} />
  if (tool === 'search_compliance_sop') return <SopResult r={result} />
  return <pre className="fig whitespace-pre-wrap text-xs text-ink-2">{JSON.stringify(result, null, 2)}</pre>
}

export function ToolStepRow({ step, defaultOpen = false }: { step: ToolStep; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen)
  const Icon = ICONS[step.tool] ?? Database
  const sql = typeof step.args.sql_query === 'string' ? step.args.sql_query : null
  return (
    <li className="border-b border-seam last:border-0">
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left hover:bg-hover"
      >
        <ChevronRight className={cn('size-3.5 shrink-0 text-ink-3 transition-transform duration-150', open && 'rotate-90')} />
        <Icon className="size-4 shrink-0 text-ink-2" />
        <span className="text-[0.8125rem] text-ink">{step.label}</span>
        <span className="fig hidden truncate text-2xs text-ink-3 sm:inline">{step.tool}</span>
        <span className="ml-auto flex items-center gap-2">
          {step.status === 'running' && <Loader2 className="size-3.5 animate-spin text-accent" aria-label="Running" />}
          {step.status === 'success' && <CheckCircle2 className="size-3.5 text-ok" aria-label="Succeeded" />}
          {step.status === 'error' && <XCircle className="size-3.5 text-crit" aria-label="Failed" />}
          <span className="fig w-16 text-right text-xs text-ink-2">{step.durationMs != null ? ms(step.durationMs) : ''}</span>
        </span>
      </button>
      {open && (
        <div className="space-y-2.5 px-3 pb-3 pl-10">
          <div>
            <div className="plate-label mb-1">Input</div>
            {sql ? (
              <pre className="fig overflow-x-auto whitespace-pre-wrap border border-seam bg-ground px-2.5 py-1.5 text-xs text-ink-2">{sql}</pre>
            ) : (
              <pre className="fig overflow-x-auto border border-seam bg-ground px-2.5 py-1.5 text-xs text-ink-2">
                {JSON.stringify(step.args, null, 2)}
              </pre>
            )}
          </div>
          {step.result !== undefined && (
            <div>
              <div className="plate-label mb-1">Result</div>
              <ToolResultView tool={step.tool} result={step.result} />
            </div>
          )}
        </div>
      )}
    </li>
  )
}
