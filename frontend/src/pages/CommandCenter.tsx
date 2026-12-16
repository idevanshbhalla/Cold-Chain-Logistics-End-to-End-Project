import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import { FilterBar } from '../components/FilterBar'
import { DataPlate } from '../components/DataPlate'
import { RecordTable, type SortKey } from '../components/RecordTable'
import { Histogram, RiskBar, TemperatureTrend } from '../components/charts'
import { GeoGridMap } from '../components/FleetMap'
import { ErrorState, Field, Panel, Segmented, Skeleton, Stamp, Dot } from '../components/ui/primitives'
import { useFilters } from '../hooks/useFilters'
import { useFleet, useOverview, useSystemStatus, useTemperature } from '../hooks/queries'
import { ago, int, num, pct, ts } from '../lib/format'
import type { FleetRecord } from '../lib/types'

type Gran = 'month' | 'week' | 'day'

function KpiPlate() {
  const { filters } = useFilters()
  const { data, error, isLoading, refetch, isFetching } = useOverview(filters)
  if (error && !data) return <div className="border border-seam bg-panel"><ErrorState error={error} onRetry={() => refetch()} /></div>
  const d = data
  return (
    <section aria-label="Key figures" className="border border-seam-strong">
      <div className="seam-grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6">
        {isLoading || !d ? (
          Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="px-3.5 py-3">
              <Skeleton className="mb-2 h-3 w-24" />
              <Skeleton className="h-6 w-20" />
            </div>
          ))
        ) : (
          <>
            <Field
              label="Telemetry records"
              value={<span className="text-xl">{int(d.total_records)}</span>}
              sub={`${ts(d.first_timestamp)} → ${ts(d.last_timestamp)}`}
            />
            <Field
              label="Potential breaches >4.0 °C"
              tone="crit"
              value={<span className="text-xl">{int(d.temp_above_max_count)}</span>}
              sub={`${pct(d.temp_above_max_count, d.total_records)} · assumes fresh perishables`}
            />
            <Field
              label="Tier 2 escalation candidates"
              tone="crit"
              value={<span className="text-xl">{int(d.tier2_escalation_count)}</span>}
              sub="High Risk and delay > 0.65 (§3)"
            />
            <Field
              label="High Risk records"
              value={<span className="text-xl">{int(d.high_risk_count)}</span>}
              sub={pct(d.high_risk_count, d.total_records) + ' of records'}
            />
            <Field
              label="Avg delay probability"
              value={<span className="text-xl">{num(d.avg_delay_probability, 3)}</span>}
              sub="mean over filtered records"
            />
            <Field
              label="Avg cargo temperature"
              value={<span className="text-xl">{num(d.avg_temperature_c, 2)} °C</span>}
              sub={`${int(d.temp_below_min_count)} records below 0.0 °C`}
            />
          </>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-seam bg-raised px-3.5 py-1.5 text-2xs text-ink-3">
        <span>
          Source: SQL Server · <span className="fig">FDE_VIEWS.VW_ACTIVE_FLEET</span> · historical, hourly
        </span>
        {d && <span className="fig">latest record {ts(d.last_timestamp)}</span>}
        {d && <span className="ml-auto">{isFetching ? 'refreshing…' : `aggregated ${ago(d.computed_at)}`}</span>}
      </div>
    </section>
  )
}

function Trend() {
  const { filters } = useFilters()
  const [gran, setGran] = useState<Gran>('month')
  const { data, error, isLoading, refetch } = useTemperature(filters, gran)
  return (
    <Panel
      title="Cargo temperature"
      meta={<span className="flex items-center gap-3"><span className="flex items-center gap-1.5"><span className="h-0.5 w-3 bg-accent" />average °C</span><span className="flex items-center gap-1.5"><span className="size-2 bg-crit/40" />share of records above 4.0 °C (right axis)</span><span className="flex items-center gap-1.5"><span className="size-2 bg-ok/25" />SOP 0.0–4.0 °C band</span></span>}
      actions={
        <Segmented
          label="Granularity"
          value={gran}
          onChange={setGran}
          options={[
            { value: 'month', label: 'Month' },
            { value: 'week', label: 'Week' },
            { value: 'day', label: 'Day' },
          ]}
        />
      }
    >
      <div className="px-2 pt-1 pb-2">
        {error && !data ? (
          <ErrorState error={error} onRetry={() => refetch()} compact />
        ) : isLoading || !data ? (
          <Skeleton className="m-2 h-[230px]" />
        ) : data.points.length === 0 ? (
          <p className="p-6 text-center text-ink-2">No records in this range.</p>
        ) : (
          <TemperatureTrend points={data.points} />
        )}
      </div>
    </Panel>
  )
}

function Queue() {
  const { filters } = useFilters()
  const [sort, setSort] = useState<SortKey>('timestamp')
  const [order, setOrder] = useState<'asc' | 'desc'>('desc')
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<FleetRecord | null>(null)
  const q = {
    ...filters,
    risk: ['High Risk'],
    page,
    page_size: 10,
    sort,
    order,
  }
  const { data, error, isLoading, refetch } = useFleet(q)
  useEffect(() => {
    if (!selected && data?.items[0]) setSelected(data.items[0])
  }, [data, selected])

  return (
    <div className="grid grid-cols-1 min-h-0 gap-3 xl:grid-cols-[minmax(0,1.25fr)_minmax(380px,1fr)]">
      <Panel
        title="High-risk queue"
        meta="most recent High Risk records first"
        actions={
          <Link to="/incidents" className="flex items-center gap-1 text-xs text-accent hover:underline">
            Open Risk & Incidents <ArrowRight className="size-3.5" />
          </Link>
        }
      >
        <RecordTable
          data={data}
          isLoading={isLoading}
          error={error}
          onRetry={() => refetch()}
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
          columns={['timestamp', 'current_temperature_c', 'risk_classification', 'delay_probability']}
          dense
        />
      </Panel>
      <DataPlate record={selected} />
    </div>
  )
}

function Distributions() {
  const { filters } = useFilters()
  const { data, error, refetch } = useOverview(filters)
  if (error && !data) return null
  return (
    <Panel title="Distributions" meta="server-side aggregates over the filtered records">
      {!data ? (
        <Skeleton className="m-3 h-40" />
      ) : (
        <div className="seam-grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4">
          <div className="p-3.5">
            <div className="plate-label mb-3">Risk classification</div>
            <RiskBar rows={data.risk_distribution} />
          </div>
          <div className="p-3.5">
            <div className="plate-label mb-1">Cargo condition score</div>
            <Histogram buckets={data.cargo_condition_bands} label="Cargo condition score bands" format={(b) => `${b.from.toFixed(1)}`} />
            <p className="mt-1 text-2xs text-ink-3">Dataset score 0–1; meaning not documented by the source.</p>
          </div>
          <div className="p-3.5">
            <div className="plate-label mb-1">Delay probability</div>
            <Histogram
              buckets={data.delay_probability_histogram}
              label="Delay probability"
              format={(b) => b.from.toFixed(1)}
              threshold={{ at: 0.7, label: '≥ 0.7 (§3 trigger is > 0.65)' }}
            />
          </div>
          <div className="p-3.5">
            <div className="plate-label mb-1">Port congestion level</div>
            <Histogram
              buckets={data.port_congestion_histogram}
              label="Port congestion"
              format={(b) => String(b.from)}
              threshold={{ at: 7, label: '> 7.0 suspends standard routing (§2)' }}
            />
          </div>
        </div>
      )}
      {error && data && <button className="px-3 pb-2 text-xs text-crit" onClick={() => refetch()}>Refresh failed. Retry</button>}
    </Panel>
  )
}

function GeoAndConcerns() {
  const { filters } = useFilters()
  const { data } = useOverview(filters)
  const status = useSystemStatus()
  return (
    <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1.6fr)_minmax(320px,1fr)]">
      <Panel title="Geographic distribution" meta="1° grid cells · size = records · colour = High Risk share" bodyClassName="flex flex-col">
        {data ? <GeoGridMap cells={data.geo_grid} height={340} /> : <Skeleton className="h-[340px]" />}
        <p className="border-t border-seam px-3.5 py-1.5 text-2xs text-ink-3">Every GPS reading sits inside a fixed box (30–50°N, 120–70°W), denser toward the southern and eastern edges and including points offshore. The map shows dataset values, not real routes.</p>
      </Panel>
      <div className="flex flex-col gap-3">
        <Panel title="Potential compliance concerns" meta="rule matches, not confirmed incidents">
          {data ? (
            <ul className="divide-y divide-seam text-[0.8125rem]">
              {[
                { clause: '§1', label: 'Above 4.0 °C (if fresh perishables)', n: data.temp_above_max_count, tone: 'crit' as const, rule: 'temp_above_max' },
                { clause: '§3', label: 'Tier 2 escalation candidates', n: data.tier2_escalation_count, tone: 'crit' as const, rule: 'tier2_escalation' },
                { clause: '§2', label: 'Port congestion above 7.0', n: data.port_congestion_count, tone: 'warn' as const, rule: 'port_congestion' },
              ].map((r) => (
                <li key={r.rule}>
                  <Link to={`/incidents?rule=${r.rule}`} className="flex items-center gap-3 px-3.5 py-2.5 hover:bg-hover">
                    <span className="fig w-6 text-ink-3">{r.clause}</span>
                    <span className="text-ink-2">{r.label}</span>
                    <Stamp tone={r.tone} className="ml-auto">
                      <span className="fig">{int(r.n)}</span>
                    </Stamp>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <Skeleton className="m-3 h-24" />
          )}
        </Panel>
        <Panel title="Connectivity" meta={status.data ? `checked ${ago(status.data.checked_at)}` : undefined}>
          {status.error ? (
            <ErrorState error={status.error} compact />
          ) : (
            <ul className="divide-y divide-seam text-[0.8125rem]">
              {(status.data?.components ?? []).map((c) => (
                <li key={c.name} className="flex items-center gap-2.5 px-3.5 py-2">
                  <Dot tone={c.status === 'ok' ? 'ok' : c.status === 'not_configured' ? 'warn' : 'crit'} />
                  <span className="text-ink-2">{c.name.replace('_', ' ')}</span>
                  <span className="fig ml-auto text-xs text-ink-3">{c.latency_ms !== null ? `${c.latency_ms} ms` : c.status}</span>
                </li>
              ))}
              {!status.data && <li className="p-3"><Skeleton className="h-16" /></li>}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  )
}

export default function CommandCenter() {
  return (
    <>
      <FilterBar />
      <div className="space-y-3 p-3 md:p-4">
        <KpiPlate />
        <Trend />
        <Queue />
        <Distributions />
        <GeoAndConcerns />
      </div>
    </>
  )
}
