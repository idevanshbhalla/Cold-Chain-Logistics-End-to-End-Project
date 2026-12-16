import { ArrowDown, ArrowUp, ArrowUpDown, CheckCheck, ChevronLeft, ChevronRight } from 'lucide-react'
import { cn, int, num, RULES, riskTone, ts } from '../lib/format'
import type { FleetPage, FleetRecord } from '../lib/types'
import { useReviewed } from '../hooks/useReviewed'
import { Button } from './ui/button'
import { EmptyState, ErrorState, Skeleton, Stamp } from './ui/primitives'

export type SortKey =
  | 'timestamp'
  | 'latitude'
  | 'longitude'
  | 'current_temperature_c'
  | 'cargo_condition_code'
  | 'risk_classification'
  | 'delay_probability'
  | 'port_congestion_level'
  | 'route_risk_index'

interface Column {
  key: SortKey
  label: string
  align?: 'right'
  render: (r: FleetRecord) => React.ReactNode
  wide?: boolean
}

const ALL_COLUMNS: Column[] = [
  { key: 'timestamp', label: 'Timestamp', render: (r) => ts(r.timestamp), wide: true },
  { key: 'latitude', label: 'Lat', align: 'right', render: (r) => num(r.latitude, 3) },
  { key: 'longitude', label: 'Lon', align: 'right', render: (r) => num(r.longitude, 3) },
  {
    key: 'current_temperature_c',
    label: 'Temp °C',
    align: 'right',
    render: (r) => (
      <span className={cn((r.temperature_c ?? 0) > 4 && 'text-crit font-medium', (r.temperature_c ?? 1) < 0 && 'text-ink-2')}>
        {num(r.temperature_c, 2)}
      </span>
    ),
  },
  {
    key: 'risk_classification',
    label: 'Risk',
    render: (r) => <Stamp tone={riskTone(r.risk_classification)}>{r.risk_classification?.replace(' Risk', '') ?? '—'}</Stamp>,
  },
  { key: 'delay_probability', label: 'Delay prob', align: 'right', render: (r) => num(r.delay_probability, 3) },
  { key: 'port_congestion_level', label: 'Port cong.', align: 'right', render: (r) => num(r.port_congestion_level, 2) },
  { key: 'route_risk_index', label: 'Route risk', align: 'right', render: (r) => num(r.route_risk_index, 2) },
  { key: 'cargo_condition_code', label: 'Cond. score', align: 'right', render: (r) => num(r.cargo_condition_score, 3) },
]

export function RecordTable({
  data,
  isLoading,
  error,
  onRetry,
  sort,
  order,
  onSort,
  page,
  onPage,
  selected,
  onSelect,
  columns,
  showFlags = true,
  emptyTitle = 'No records match these filters',
  emptyHint = 'Widen the date range or clear the risk filter.',
  dense,
}: {
  data?: FleetPage
  isLoading: boolean
  error: unknown
  onRetry?: () => void
  sort: SortKey
  order: 'asc' | 'desc'
  onSort: (k: SortKey) => void
  page: number
  onPage: (p: number) => void
  selected?: string | null
  onSelect: (r: FleetRecord) => void
  columns?: SortKey[]
  showFlags?: boolean
  emptyTitle?: string
  emptyHint?: string
  dense?: boolean
}) {
  const { reviewed } = useReviewed()
  const cols = columns ? ALL_COLUMNS.filter((c) => columns.includes(c.key)) : ALL_COLUMNS
  const items = data?.items ?? []
  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1
  const first = items[0]?.timestamp
  const last = items[items.length - 1]?.timestamp

  if (error && !data) return <ErrorState error={error} onRetry={onRetry} />

  return (
    <div className="flex min-h-0 flex-col">
      {/* Guide words: the first and last record in view, like a lexicon page head. */}
      <div className="flex h-8 items-center gap-3 border-b border-seam px-3.5 text-xs text-ink-3">
        {first ? (
          <span className="fig truncate">
            {ts(first)} <span className="text-ink-3">→</span> {ts(last)}
          </span>
        ) : (
          <span>&nbsp;</span>
        )}
        <span className="ml-auto fig whitespace-nowrap">{data ? `${int(data.total)} records` : ''}</span>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-[0.8125rem]">
          <thead className="sticky top-0 z-10 bg-raised">
            <tr className="border-b border-seam-strong">
              <th className="w-6" aria-label="Reviewed" />
              {cols.map((c) => {
                const active = sort === c.key
                const Icon = active ? (order === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown
                return (
                  <th
                    key={c.key}
                    scope="col"
                    aria-sort={active ? (order === 'asc' ? 'ascending' : 'descending') : 'none'}
                    className={cn('px-2.5 py-0 font-medium', c.align === 'right' ? 'text-right' : 'text-left')}
                  >
                    <button
                      onClick={() => onSort(c.key)}
                      className={cn(
                        'inline-flex h-8 items-center gap-1 whitespace-nowrap plate-label cursor-pointer hover:text-ink',
                        active && 'text-accent',
                        c.align === 'right' && 'flex-row-reverse',
                      )}
                    >
                      {c.label}
                      <Icon className="size-3" />
                    </button>
                  </th>
                )
              })}
              {showFlags && <th className="px-2.5 text-left plate-label">SOP rules</th>}
            </tr>
          </thead>
          <tbody>
            {isLoading && !data
              ? Array.from({ length: 10 }).map((_, i) => (
                  <tr key={i} className="border-b border-seam">
                    <td colSpan={cols.length + 2} className="px-3 py-2">
                      <Skeleton className="h-4 w-full" />
                    </td>
                  </tr>
                ))
              : items.map((r) => {
                  const isSel = selected === r.timestamp
                  const isRev = reviewed.has(r.timestamp)
                  return (
                    <tr
                      key={r.timestamp}
                      onClick={() => onSelect(r)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          onSelect(r)
                        }
                      }}
                      tabIndex={0}
                      aria-selected={isSel}
                      className={cn(
                        'cursor-pointer border-b border-seam transition-colors duration-100',
                        isSel ? 'bg-accent-soft outline outline-1 -outline-offset-1 outline-accent' : 'hover:bg-hover',
                        isRev && !isSel && 'text-ink-3',
                      )}
                    >
                      <td className="pl-2.5 text-center">
                        {isRev && <CheckCheck aria-label="Reviewed" className="size-3.5 text-accent" />}
                      </td>
                      {cols.map((c) => (
                        <td
                          key={c.key}
                          className={cn(
                            'fig whitespace-nowrap px-2.5',
                            dense ? 'py-1' : 'py-1.5',
                            c.align === 'right' && 'text-right',
                          )}
                        >
                          {c.render(r)}
                        </td>
                      ))}
                      {showFlags && (
                        <td className="whitespace-nowrap px-2.5">
                          <div className="flex gap-1">
                            {r.rule_flags
                              .filter((f) => f !== 'temp_below_min')
                              .map((f) => (
                                <Stamp key={f} tone={RULES[f].tone}>
                                  {RULES[f].clause} {RULES[f].short}
                                </Stamp>
                              ))}
                          </div>
                        </td>
                      )}
                    </tr>
                  )
                })}
          </tbody>
        </table>
        {!isLoading && data && items.length === 0 && (
          <EmptyState title={emptyTitle}>{emptyHint}</EmptyState>
        )}
      </div>

      <div className="flex h-10 items-center gap-2 border-t border-seam px-3 text-xs text-ink-2">
        <span className="fig">
          Page {int(page)} of {int(pages)}
        </span>
        {error && data ? <span className="text-crit">Refresh failed; showing previous page.</span> : null}
        <div className="ml-auto flex gap-1">
          <Button size="icon-sm" variant="ghost" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}>
            <ChevronLeft />
          </Button>
          <Button size="icon-sm" variant="ghost" aria-label="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)}>
            <ChevronRight />
          </Button>
        </div>
      </div>
    </div>
  )
}
