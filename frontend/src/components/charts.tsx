import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { cn, int, pct } from '../lib/format'
import type { Bucket, TrendPoint } from '../lib/types'

const axis = { stroke: 'var(--c-text-3)', fontSize: 11, fontFamily: 'var(--font-mono)' }

function TooltipBox({ children }: { children: React.ReactNode }) {
  return <div className="border border-seam-strong bg-raised px-2.5 py-2 text-xs shadow-[0_6px_18px_rgb(0_0_0/0.3)]">{children}</div>
}

export function TemperatureTrend({ points, height = 250 }: { points: TrendPoint[]; height?: number }) {
  const data = points.map((p) => ({ ...p, share: p.records ? (p.above_max_count / p.records) * 100 : 0 }))
  const temps = data.map((d) => d.avg_temperature_c ?? 0)
  const lo = Math.floor(Math.min(-1, ...temps) - 1)
  const hi = Math.ceil(Math.max(5, ...temps) + 1)
  return (
    <ResponsiveContainer width="100%" height={height}>
      <ComposedChart data={data} margin={{ top: 14, right: 8, bottom: 4, left: 0 }}>
        <CartesianGrid stroke="var(--c-grid)" vertical={false} />
        <XAxis dataKey="period" tick={axis} tickLine={false} axisLine={{ stroke: 'var(--c-seam)' }} minTickGap={28} />
        <YAxis yAxisId="t" tick={axis} tickLine={false} axisLine={false} width={40} tickFormatter={(v) => `${v}°`} domain={[lo, hi]} allowDecimals={false} />
        <YAxis yAxisId="s" orientation="right" tick={axis} tickLine={false} axisLine={false} width={40} domain={[0, 100]} tickFormatter={(v) => `${v}%`} />
        <Bar yAxisId="s" dataKey="share" fill="var(--c-crit)" fillOpacity={0.16} isAnimationActive={false} name="Share above 4.0 °C" />
        <ReferenceArea yAxisId="t" y1={0} y2={4} fill="var(--c-band)" stroke="none" />
        <ReferenceLine yAxisId="t" y={4} stroke="var(--c-crit)" strokeDasharray="4 3" strokeWidth={1}
          label={{ value: 'SOP max 4.0 °C', position: 'insideTopLeft', fill: 'var(--c-crit)', fontSize: 10 }} />
        <ReferenceLine yAxisId="t" y={0} stroke="var(--c-ok)" strokeOpacity={0.5} strokeWidth={1} />
        <Line yAxisId="t" dataKey="avg_temperature_c" stroke="var(--c-accent)" strokeWidth={2} dot={false} isAnimationActive={false} name="Average" />
        <Tooltip
          cursor={{ stroke: 'var(--c-seam-strong)' }}
          content={({ active, payload }) => {
            if (!active || !payload?.length) return null
            const p = payload[0].payload as TrendPoint
            return (
              <TooltipBox>
                <div className="fig mb-1 font-medium text-ink">{p.period}</div>
                <div className="fig grid grid-cols-[auto_auto] gap-x-3 text-ink-2">
                  <span>Average</span>
                  <span className="text-right text-ink">{p.avg_temperature_c?.toFixed(2)} °C</span>
                  <span>Min / max</span>
                  <span className="text-right">{p.min_temperature_c?.toFixed(1)} / {p.max_temperature_c?.toFixed(1)}</span>
                  <span>Above 4.0 °C</span>
                  <span className="text-right text-crit">{int(p.above_max_count)} ({pct(p.above_max_count, p.records)})</span>
                  <span>Records</span>
                  <span className="text-right">{int(p.records)}</span>
                </div>
              </TooltipBox>
            )
          }}
        />
      </ComposedChart>
    </ResponsiveContainer>
  )
}

/** Compact histogram over fixed bins returned by the API. */
export function Histogram({
  buckets,
  label,
  format = (b) => `${b.from}–${b.to}`,
  threshold,
  height = 120,
  tone = 'var(--c-text-2)',
}: {
  buckets: Bucket[]
  label: string
  format?: (b: Bucket) => string
  threshold?: { at: number; label: string }
  height?: number
  tone?: string
}) {
  const total = buckets.reduce((s, b) => s + b.count, 0)
  const data = buckets.map((b) => ({
    ...b,
    name: format(b),
    over: threshold ? b.from >= threshold.at : false,
  }))
  return (
    <figure aria-label={label}>
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={data} margin={{ top: 6, right: 4, bottom: 0, left: 4 }} barCategoryGap={2}>
          <XAxis dataKey="name" tick={{ ...axis, fontSize: 9 }} tickLine={false} axisLine={{ stroke: 'var(--c-seam)' }} interval="preserveStartEnd" />
          <YAxis hide />
          <Tooltip
            cursor={{ fill: 'var(--c-hover)' }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null
              const b = payload[0].payload as Bucket & { name: string }
              return (
                <TooltipBox>
                  <div className="fig text-ink">{b.name}</div>
                  <div className="fig text-ink-2">
                    {int(b.count)} records · {pct(b.count, total)}
                  </div>
                </TooltipBox>
              )
            }}
          />
          <Bar
            dataKey="count"
            isAnimationActive={false}
            shape={(props: unknown) => {
              const p = props as { x: number; y: number; width: number; height: number; payload: { over: boolean } }
              return <rect x={p.x} y={p.y} width={p.width} height={p.height} fill={p.payload.over ? 'var(--c-warn)' : tone} />
            }}
          />
        </BarChart>
      </ResponsiveContainer>
      {threshold && (
        <figcaption className="mt-1 text-2xs text-ink-3">
          <span className="mr-1 inline-block size-2 bg-warn align-middle" /> {threshold.label}
        </figcaption>
      )}
    </figure>
  )
}

/** One horizontal bar split by risk class, with exact counts below. */
export function RiskBar({ rows }: { rows: { label: string | null; count: number }[] }) {
  const total = rows.reduce((s, r) => s + r.count, 0)
  const tone: Record<string, string> = { 'Low Risk': 'bg-ok', 'Moderate Risk': 'bg-warn', 'High Risk': 'bg-crit' }
  return (
    <div>
      <div className="flex h-3 w-full overflow-hidden" role="img" aria-label="Risk classification distribution">
        {rows.map((r) => (
          <div key={r.label} className={cn(tone[r.label ?? ''] ?? 'bg-ink-3')} style={{ width: `${(r.count / (total || 1)) * 100}%` }} />
        ))}
      </div>
      <dl className="mt-3 space-y-1.5">
        {rows.map((r) => (
          <div key={r.label} className="flex items-center gap-2 text-[0.8125rem]">
            <span className={cn('size-2', tone[r.label ?? ''] ?? 'bg-ink-3')} aria-hidden />
            <dt className="text-ink-2">{r.label}</dt>
            <dd className="fig ml-auto text-ink">{int(r.count)}</dd>
            <dd className="fig w-14 text-right text-ink-3">{pct(r.count, total)}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
