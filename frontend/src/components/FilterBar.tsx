import { CalendarRange, X } from 'lucide-react'
import { cn } from '../lib/format'
import { DATA_MAX, DATA_MIN, useFilters } from '../hooks/useFilters'
import { Button } from './ui/button'
import { Input, Select } from './ui/primitives'

const RISKS = ['Low Risk', 'Moderate Risk', 'High Risk'] as const
const BANDS = [
  { label: 'Any score', min: undefined, max: undefined },
  { label: '0.0 – 0.2', min: 0, max: 0.2 },
  { label: '0.2 – 0.4', min: 0.2, max: 0.4 },
  { label: '0.4 – 0.6', min: 0.4, max: 0.6 },
  { label: '0.6 – 0.8', min: 0.6, max: 0.8 },
  { label: '0.8 – 1.0', min: 0.8, max: 1 },
]

/** Filters shared by the data pages; stored in the URL. */
export function FilterBar({ showCondition = true, children }: { showCondition?: boolean; children?: React.ReactNode }) {
  const { filters, setFilter, reset, active } = useFilters()
  const risk = filters.risk ?? []
  const band = BANDS.findIndex((b) => b.min === filters.condition_min && b.max === filters.condition_max)

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-seam bg-panel px-4 py-2">
      <div className="flex items-center gap-1.5">
        <CalendarRange className="size-4 text-ink-3" aria-hidden />
        <label className="sr-only" htmlFor="f-from">From date</label>
        <Input
          id="f-from"
          type="date"
          min={DATA_MIN}
          max={filters.date_to || DATA_MAX}
          value={filters.date_from ?? ''}
          onChange={(e) => setFilter('date_from', e.target.value || undefined)}
          className="fig w-[8.6rem]"
        />
        <span className="text-ink-3">→</span>
        <label className="sr-only" htmlFor="f-to">To date</label>
        <Input
          id="f-to"
          type="date"
          min={filters.date_from || DATA_MIN}
          max={DATA_MAX}
          value={filters.date_to ?? ''}
          onChange={(e) => setFilter('date_to', e.target.value || undefined)}
          className="fig w-[8.6rem]"
        />
        <span className="ml-1 hidden text-2xs text-ink-3 lg:inline">data spans {DATA_MIN} → {DATA_MAX}</span>
      </div>

      <fieldset className="flex items-center gap-1">
        <legend className="sr-only">Risk classification</legend>
        {RISKS.map((r) => {
          const on = risk.includes(r)
          return (
            <button
              key={r}
              aria-pressed={on}
              onClick={() => setFilter('risk', on ? risk.filter((x) => x !== r) : [...risk, r])}
              className={cn(
                'h-7 rounded-[2px] border px-2.5 text-xs font-medium transition-colors duration-150 cursor-pointer',
                on ? 'border-accent bg-accent-soft text-accent' : 'border-seam-strong text-ink-2 hover:bg-hover hover:text-ink',
              )}
            >
              {r}
            </button>
          )
        })}
      </fieldset>

      {showCondition && (
        <div className="flex items-center gap-2">
          <label htmlFor="f-cond" className="text-xs text-ink-3">Cargo condition score</label>
          <Select
            id="f-cond"
            value={band < 0 ? 0 : band}
            onChange={(e) => {
              const b = BANDS[Number(e.target.value)]
              setFilter('condition_min', b.min === undefined ? undefined : String(b.min))
              setFilter('condition_max', b.max === undefined ? undefined : String(b.max))
            }}
            className="fig w-[7.5rem]"
          >
            {BANDS.map((b, i) => (
              <option key={b.label} value={i}>
                {b.label}
              </option>
            ))}
          </Select>
        </div>
      )}

      {children}

      {active && (
        <Button variant="ghost" size="sm" onClick={reset} className="ml-auto">
          <X /> Clear filters
        </Button>
      )}
    </div>
  )
}
