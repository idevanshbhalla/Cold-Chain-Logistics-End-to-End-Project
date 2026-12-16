import type { ReactNode, SelectHTMLAttributes, InputHTMLAttributes } from 'react'
import { forwardRef } from 'react'
import { AlertTriangle, ChevronDown, Inbox, RotateCw } from 'lucide-react'
import { cn } from '../../lib/format'
import { ApiError } from '../../lib/api'
import { Button } from './button'

type Tone = 'crit' | 'warn' | 'ok' | 'accent' | 'muted'

const toneClass: Record<Tone, string> = {
  crit: 'text-crit bg-crit-soft border-crit/40',
  warn: 'text-warn bg-warn-soft border-warn/40',
  ok: 'text-ok bg-ok-soft border-ok/40',
  accent: 'text-accent bg-accent-soft border-accent/40',
  muted: 'text-ink-2 bg-raised border-seam-strong',
}

/** Stamped status mark: square, bordered, uppercase. */
export function Stamp({ tone = 'muted', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex h-5 items-center border px-1.5 text-2xs font-semibold uppercase tracking-[0.06em] whitespace-nowrap rounded-[2px]',
        toneClass[tone],
        className,
      )}
    >
      {children}
    </span>
  )
}

export function Dot({ tone }: { tone: Tone }) {
  const c = { crit: 'bg-crit', warn: 'bg-warn', ok: 'bg-ok', accent: 'bg-accent', muted: 'bg-ink-3' }[tone]
  return <span aria-hidden className={cn('inline-block size-2 rounded-full', c)} />
}

/** A panel is a region of the plate surface, divided from its neighbours by a 1px seam. */
export function Panel({
  title,
  meta,
  actions,
  children,
  className,
  bodyClassName,
  id,
}: {
  title?: ReactNode
  meta?: ReactNode
  actions?: ReactNode
  children: ReactNode
  className?: string
  bodyClassName?: string
  id?: string
}) {
  return (
    <section id={id} className={cn('flex min-w-0 flex-col border border-seam bg-panel', className)}>
      {(title || actions) && (
        <header className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-seam px-3.5 py-1.5">
          {title && <h2 className="panel-title shrink-0">{title}</h2>}
          {meta && <div className="hidden truncate text-xs text-ink-3 md:block">{meta}</div>}
          {actions && <div className="ml-auto flex shrink-0 items-center gap-1.5">{actions}</div>}
        </header>
      )}
      <div className={cn('min-h-0 flex-1', bodyClassName)}>{children}</div>
    </section>
  )
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn('animate-pulse bg-raised', className)} />
}

export function ErrorState({ error, onRetry, compact }: { error: unknown; onRetry?: () => void; compact?: boolean }) {
  const e = error instanceof ApiError ? error : null
  const hint: Record<string, string> = {
    DATABASE_UNAVAILABLE:
      'SQL Server did not answer. Check that the GCP VM and the legacy-mssql container are running, and that your IP is allowed on port 1433.',
    BACKEND_UNREACHABLE: 'Start the API: uv run uvicorn src.cold_chain_logistics.api.main:app --port 8000',
    SERVICE_UNAVAILABLE: 'A required service is not configured or not reachable. See Settings & System Health.',
    TIMEOUT: 'The request timed out. The database link may be slow; try again.',
  }
  return (
    <div role="alert" className={cn('flex gap-3 text-sm', compact ? 'p-3' : 'p-5')}>
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-crit" />
      <div className="min-w-0 space-y-1">
        <p className="font-medium text-ink">{e?.message ?? 'Something went wrong loading this panel.'}</p>
        {e && hint[e.code] && <p className="text-ink-2">{hint[e.code]}</p>}
        {e && <p className="fig text-2xs text-ink-3">{e.code}</p>}
        {onRetry && (
          <Button size="sm" className="mt-2" onClick={onRetry}>
            <RotateCw /> Retry
          </Button>
        )}
      </div>
    </div>
  )
}

export function EmptyState({ title, children, icon }: { title: string; children?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      <div className="text-ink-3">{icon ?? <Inbox className="size-5" />}</div>
      <p className="font-medium text-ink">{title}</p>
      {children && <div className="max-w-md text-sm text-ink-2">{children}</div>}
    </div>
  )
}

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, children, ...props }, ref) => (
    <div className="relative">
      <select
        ref={ref}
        className={cn(
          'h-8 w-full appearance-none rounded-[2px] border border-seam-strong bg-raised pl-2.5 pr-7 text-[0.8125rem] text-ink',
          'hover:border-ink-3 focus-visible:outline-2',
          className,
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2 top-1/2 size-3.5 -translate-y-1/2 text-ink-3" />
    </div>
  ),
)
Select.displayName = 'Select'

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      'h-8 rounded-[2px] border border-seam-strong bg-raised px-2.5 text-[0.8125rem] text-ink placeholder:text-ink-3',
      'hover:border-ink-3 disabled:opacity-50',
      className,
    )}
    {...props}
  />
))
Input.displayName = 'Input'

/** Segmented control for 2-4 mutually exclusive options. */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T
  onChange: (v: T) => void
  options: { value: T; label: string }[]
  label: string
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex border border-seam-strong rounded-[2px]">
      {options.map((o) => (
        <button
          key={o.value}
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            'h-7 px-2.5 text-xs font-medium transition-colors duration-150 cursor-pointer not-last:border-r not-last:border-seam-strong',
            value === o.value ? 'bg-accent-soft text-accent' : 'text-ink-2 hover:bg-hover hover:text-ink',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** Plate field: engraved label above a stencil value. */
export function Field({
  label,
  value,
  tone,
  sub,
  className,
}: {
  label: ReactNode
  value: ReactNode
  tone?: Tone
  sub?: ReactNode
  className?: string
}) {
  const color = tone ? { crit: 'text-crit', warn: 'text-warn', ok: 'text-ok', accent: 'text-accent', muted: 'text-ink-2' }[tone] : 'text-ink'
  return (
    <div className={cn('min-w-0 px-3 py-2.5', className)}>
      <div className="plate-label">{label}</div>
      <div className={cn('fig mt-0.5 truncate text-[0.9rem] font-medium', color)}>{value}</div>
      {sub && <div className="mt-0.5 text-xs leading-snug text-ink-3">{sub}</div>}
    </div>
  )
}
