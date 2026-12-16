import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Info } from 'lucide-react'
import { FilterBar } from '../components/FilterBar'
import { DataPlate } from '../components/DataPlate'
import { RecordTable, type SortKey } from '../components/RecordTable'
import { Button } from '../components/ui/button'
import { Panel, Stamp } from '../components/ui/primitives'
import { useFilters } from '../hooks/useFilters'
import { useIncidents, useOverview, useRisks } from '../hooks/queries'
import { useReviewed } from '../hooks/useReviewed'
import { cn, int, num, pct } from '../lib/format'
import type { FleetRecord, RuleName } from '../lib/types'

const RULE_DEFS: { id: RuleName; clause: string; title: string; detail: string; tone: 'crit' | 'warn'; countKey: 'temp_above_max_count' | 'tier2_escalation_count' | 'port_congestion_count' | 'temp_below_min_count' }[] = [
  {
    id: 'temp_above_max',
    clause: '§1',
    title: 'Temperature above 4.0 °C',
    detail: 'Critical breach if the cargo is fresh perishables. Cargo type is not in the data.',
    tone: 'crit',
    countKey: 'temp_above_max_count',
  },
  {
    id: 'tier2_escalation',
    clause: '§3',
    title: 'Tier 2 escalation',
    detail: 'High Risk with delay probability above 0.65.',
    tone: 'crit',
    countKey: 'tier2_escalation_count',
  },
  {
    id: 'port_congestion',
    clause: '§2',
    title: 'Port congestion above 7.0',
    detail: 'Standard routing suspended. SOP scope: LA / Long Beach.',
    tone: 'warn',
    countKey: 'port_congestion_count',
  },
  {
    id: 'temp_below_min',
    clause: '§1',
    title: 'Temperature below 0.0 °C',
    detail: 'Outside the fresh-perishables range on the cold side; the SOP names no protocol for it.',
    tone: 'warn',
    countKey: 'temp_below_min_count',
  },
]

export default function RiskIncidents() {
  const { filters } = useFilters()
  const [params, setParams] = useSearchParams()
  const rules = params.getAll('rule').filter((r): r is RuleName => RULE_DEFS.some((d) => d.id === r))
  const activeRules: RuleName[] = rules.length ? rules : ['temp_above_max', 'tier2_escalation', 'port_congestion']
  const [sort, setSort] = useState<SortKey>('timestamp')
  const [order, setOrder] = useState<'asc' | 'desc'>('desc')
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<FleetRecord | null>(null)
  const { reviewed, clear } = useReviewed()

  const overview = useOverview(filters)
  const risks = useRisks(filters)
  const q = useIncidents({ ...filters, rule: activeRules, page, page_size: 25, sort, order })

  useEffect(() => setPage(1), [filters, rules.join(',')])
  useEffect(() => {
    if (!selected && q.data?.items[0]) setSelected(q.data.items[0])
  }, [q.data, selected])

  const toggleRule = (id: RuleName) => {
    const next = activeRules.includes(id) ? activeRules.filter((r) => r !== id) : [...activeRules, id]
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev)
        p.delete('rule')
        ;(next.length ? next : ['temp_above_max']).forEach((r) => p.append('rule', r))
        return p
      },
      { replace: true },
    )
  }

  return (
    <>
      <FilterBar />
      <div className="space-y-3 p-3 md:p-4">
        <p className="flex items-start gap-2 border border-seam bg-panel px-3.5 py-2 text-xs text-ink-2">
          <Info className="mt-0.5 size-3.5 shrink-0 text-accent" />
          Rule-based and on demand: records are matched against the SOP v2.4 thresholds when you open this page. These are potential incidents
          for review, not confirmed ones, and nothing monitors the fleet continuously.
        </p>

        <section aria-label="SOP rules" className="seam-grid grid-cols-1 border border-seam-strong md:grid-cols-2 xl:grid-cols-4">
          {RULE_DEFS.map((r) => {
            const on = activeRules.includes(r.id)
            const n = overview.data?.[r.countKey]
            return (
              <button
                key={r.id}
                aria-pressed={on}
                onClick={() => toggleRule(r.id)}
                className={cn(
                  'cursor-pointer px-3.5 py-3 text-left transition-colors duration-150',
                  on ? 'bg-accent-soft' : 'hover:bg-hover',
                )}
              >
                <div className="flex items-center gap-2">
                  <span className="fig text-xs text-ink-3">{r.clause}</span>
                  <span className={cn('text-[0.8125rem] font-medium', on ? 'text-ink' : 'text-ink-2')}>{r.title}</span>
                  <span
                    aria-hidden
                    className={cn('ml-auto size-3.5 border', on ? 'border-accent bg-accent' : 'border-seam-strong')}
                  />
                </div>
                <div className={cn('fig mt-1.5 text-xl font-medium', r.tone === 'crit' ? 'text-crit' : 'text-warn')}>
                  {n === undefined ? '—' : int(n)}
                </div>
                <div className="mt-0.5 text-2xs text-ink-3">
                  {overview.data && n !== undefined ? `${pct(n, overview.data.total_records)} of filtered records · ` : ''}
                  {r.detail}
                </div>
              </button>
            )
          })}
        </section>

        <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1.5fr)_minmax(380px,1fr)]">
          <Panel
            title="Matching records"
            meta={`any of: ${activeRules.map((r) => RULE_DEFS.find((d) => d.id === r)?.clause + ' ' + RULE_DEFS.find((d) => d.id === r)?.title).join(' · ')}`}
            actions={
              reviewed.size > 0 ? (
                <>
                  <span className="fig text-xs text-ink-3">{int(reviewed.size)} reviewed in this browser</span>
                  <Button size="sm" variant="ghost" onClick={clear}>
                    Reset marks
                  </Button>
                </>
              ) : null
            }
          >
            <div className="h-[620px]">
              <RecordTable
                data={q.data}
                isLoading={q.isLoading}
                error={q.error}
                onRetry={() => q.refetch()}
                sort={sort}
                order={order}
                onSort={(k) => {
                  if (k === sort) setOrder(order === 'asc' ? 'desc' : 'asc')
                  else {
                    setSort(k)
                    setOrder('desc')
                  }
                  setPage(1)
                }}
                page={page}
                onPage={setPage}
                selected={selected?.timestamp}
                onSelect={setSelected}
                columns={['timestamp', 'current_temperature_c', 'risk_classification', 'delay_probability', 'port_congestion_level', 'cargo_condition_code']}
                emptyTitle="No records match the selected rules"
                emptyHint="Select another rule above or widen the filters."
              />
            </div>
          </Panel>
          <div className="space-y-3">
            <DataPlate record={selected} />
            <Panel title="By risk classification" meta="averages over filtered records">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-seam">
                    {['Class', 'Records', 'Avg °C', '>4.0 °C', 'Avg delay', 'Avg cond.'].map((h, i) => (
                      <th key={h} className={cn('plate-label px-3 py-1.5 font-medium', i ? 'text-right' : 'text-left')}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(risks.data?.rows ?? []).map((r) => (
                    <tr key={r.risk_classification} className="border-b border-seam last:border-0">
                      <td className="px-3 py-1.5">
                        <Stamp tone={r.risk_classification === 'High Risk' ? 'crit' : r.risk_classification === 'Moderate Risk' ? 'warn' : 'ok'}>
                          {r.risk_classification?.replace(' Risk', '')}
                        </Stamp>
                      </td>
                      <td className="fig px-3 text-right">{int(r.records)}</td>
                      <td className="fig px-3 text-right">{num(r.avg_temperature_c, 2)}</td>
                      <td className="fig px-3 text-right">{int(r.above_max_count)}</td>
                      <td className="fig px-3 text-right">{num(r.avg_delay_probability, 3)}</td>
                      <td className="fig px-3 text-right">{num(r.avg_cargo_condition_score, 3)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Panel>
          </div>
        </div>
      </div>
    </>
  )
}
