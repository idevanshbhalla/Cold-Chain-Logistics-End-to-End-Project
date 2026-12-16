import { motion } from 'framer-motion'
import { Check, CheckCheck, Sparkles, X } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { cn, num, riskTone, temp, ts } from '../lib/format'
import type { FleetRecord } from '../lib/types'
import { useCopilot } from '../hooks/copilot'
import { useReviewed } from '../hooks/useReviewed'
import { Button } from './ui/button'
import { EmptyState, Field, Stamp } from './ui/primitives'

/** The three SOP rules, evaluated against the record's real values. */
export function verdicts(r: FleetRecord) {
  const t = r.temperature_c
  const c = r.port_congestion_level
  const d = r.delay_probability
  const high = r.risk_classification === 'High Risk'
  return [
    {
      clause: '§1',
      rule: 'Fresh perishables 0.0–4.0 °C',
      reading: t === null ? 'no reading' : `${t.toFixed(2)} °C`,
      outcome: t === null ? 'n/a' : t > 4 ? 'BREACH' : t < 0 ? 'BELOW RANGE' : 'WITHIN',
      tone: (t === null ? 'muted' : t > 4 ? 'crit' : t < 0 ? 'warn' : 'ok') as 'crit' | 'warn' | 'ok' | 'muted',
      note: 'assumes fresh-perishable cargo; the dataset has no cargo type',
    },
    {
      clause: '§2',
      rule: 'Port congestion above 7.0 suspends standard routing',
      reading: c === null ? 'no reading' : c.toFixed(2),
      outcome: c === null ? 'n/a' : c > 7 ? 'DIVERT' : 'STANDARD',
      tone: (c === null ? 'muted' : c > 7 ? 'warn' : 'ok') as 'crit' | 'warn' | 'ok' | 'muted',
      note: 'SOP scope is Port of LA / Long Beach',
    },
    {
      clause: '§3',
      rule: 'High Risk with delay probability above 0.65',
      reading: `${r.risk_classification ?? '—'} · ${d === null ? '—' : d.toFixed(3)}`,
      outcome: high && (d ?? 0) > 0.65 ? 'TIER 2' : 'NO ESCALATION',
      tone: (high && (d ?? 0) > 0.65 ? 'crit' : 'ok') as 'crit' | 'warn' | 'ok' | 'muted',
      note: 'escalate to the Tier 2 Logistics Manager',
    },
  ]
}

const verdictIcon = { crit: X, warn: X, ok: Check, muted: Check }

export function DataPlate({ record, className }: { record: FleetRecord | null; className?: string }) {
  const navigate = useNavigate()
  const { setDraftContext } = useCopilot()
  const { reviewed, toggle } = useReviewed()

  if (!record) {
    return (
      <div className={cn('border border-seam bg-panel', className)}>
        <EmptyState title="No record selected">Select a row to read its data plate and SOP verdicts.</EmptyState>
      </div>
    )
  }

  const isReviewed = reviewed.has(record.timestamp)
  const lines = verdicts(record)

  return (
    <motion.section
      key={record.timestamp}
      initial={{ clipPath: 'inset(0 0 100% 0)' }}
      animate={{ clipPath: 'inset(0 0 0% 0)' }}
      transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
      aria-label={`Data plate for record ${record.timestamp}`}
      className={cn("flex min-w-0 flex-col border border-seam-strong bg-panel", className)}
    >
      <header className="flex items-center gap-3 border-b border-seam-strong px-3.5 py-2">
        <h2 className="panel-title">Record data plate</h2>
        <span className="text-xs text-ink-3">historical telemetry</span>
        {isReviewed && (
          <Stamp tone="accent" className="ml-auto">
            Reviewed
          </Stamp>
        )}
      </header>

      <div className="seam-grid grid-cols-3 border-b border-seam-strong">
        <Field label="Timestamp" value={ts(record.timestamp)} className="col-span-1" />
        <Field label="Latitude" value={num(record.latitude, 4)} />
        <Field label="Longitude" value={num(record.longitude, 4)} />
        <Field label="Cargo temp" value={temp(record.temperature_c)} tone={(record.temperature_c ?? 0) > 4 ? 'crit' : undefined} />
        <Field
          label="Risk class"
          value={<Stamp tone={riskTone(record.risk_classification)}>{record.risk_classification ?? '—'}</Stamp>}
        />
        <Field label="Delay prob" value={num(record.delay_probability, 3)} />
        <Field label="Port congestion" value={num(record.port_congestion_level, 2)} sub="index 0–10" />
        <Field label="Route risk" value={num(record.route_risk_index, 2)} sub="index 0–10" />
        <Field label="Cargo cond. score" value={num(record.cargo_condition_score, 3)} sub="0–1, undocumented" />
      </div>

      <ol className="divide-y divide-seam">
        {lines.map((l) => {
          const Icon = verdictIcon[l.tone]
          return (
            <li key={l.clause} className="grid grid-cols-[2.25rem_1fr_auto] items-center gap-2 px-3.5 py-2">
              <span className="fig text-sm font-semibold text-ink-2">{l.clause}</span>
              <div className="min-w-0">
                <div className="truncate text-[0.8125rem] text-ink">
                  {l.rule}: <span className="fig">{l.reading}</span>
                </div>
                <div className="truncate text-2xs text-ink-3">{l.note}</div>
              </div>
              <Stamp tone={l.tone}>
                <Icon className="mr-1 size-3" />
                {l.outcome}
              </Stamp>
            </li>
          )
        })}
      </ol>

      <footer className="mt-auto flex items-center gap-2 border-t border-seam-strong px-3.5 py-2.5">
        <Button
          variant="primary"
          onClick={() => {
            setDraftContext(record)
            navigate('/copilot')
          }}
        >
          <Sparkles /> Analyze with AI
        </Button>
        <Button variant="ghost" onClick={() => toggle(record.timestamp)} aria-pressed={isReviewed}>
          <CheckCheck /> {isReviewed ? 'Unmark reviewed' : 'Mark reviewed'}
        </Button>
        <span className="ml-auto hidden text-2xs text-ink-3 2xl:inline">Verdicts computed from SOP v2.4 thresholds</span>
      </footer>
    </motion.section>
  )
}
