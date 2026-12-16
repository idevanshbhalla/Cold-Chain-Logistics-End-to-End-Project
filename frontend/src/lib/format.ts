import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'
import type { RuleName } from './types'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

const intFmt = new Intl.NumberFormat('en-US')

export function int(n: number | null | undefined): string {
  return n === null || n === undefined ? '—' : intFmt.format(n)
}

export function num(n: number | null | undefined, digits = 2): string {
  return n === null || n === undefined ? '—' : n.toFixed(digits)
}

export function pct(part: number, whole: number, digits = 1): string {
  if (!whole) return '—'
  return `${((part / whole) * 100).toFixed(digits)}%`
}

export function temp(n: number | null | undefined): string {
  return n === null || n === undefined ? '—' : `${n.toFixed(2)} °C`
}

export function ms(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—'
  if (n < 1000) return `${n} ms`
  return `${(n / 1000).toFixed(1)} s`
}

/** "2024-08-29 00:00:00" -> "2024-08-29 00:00" */
export function ts(s: string | null | undefined): string {
  return s ? s.slice(0, 16) : '—'
}

export function clock(epochSeconds: number | null | undefined): string {
  if (!epochSeconds) return '—'
  return new Date(epochSeconds * 1000).toLocaleString(undefined, {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

export function ago(epochSeconds: number | null | undefined): string {
  if (!epochSeconds) return '—'
  const s = Math.max(0, Math.round(Date.now() / 1000 - epochSeconds))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.round(s / 60)}m ago`
  if (s < 86400) return `${Math.round(s / 3600)}h ago`
  return `${Math.round(s / 86400)}d ago`
}

export const RISK_ORDER = ['Low Risk', 'Moderate Risk', 'High Risk'] as const

export function riskTone(risk: string | null | undefined): 'crit' | 'warn' | 'ok' | 'muted' {
  if (risk === 'High Risk') return 'crit'
  if (risk === 'Moderate Risk') return 'warn'
  if (risk === 'Low Risk') return 'ok'
  return 'muted'
}

export const RULES: Record<RuleName, { short: string; label: string; clause: string; tone: 'crit' | 'warn' }> = {
  temp_above_max: { short: '>4°C', label: 'Temperature above 4.0 °C', clause: '§1', tone: 'crit' },
  temp_below_min: { short: '<0°C', label: 'Temperature below 0.0 °C', clause: '§1', tone: 'warn' },
  tier2_escalation: { short: 'T2', label: 'High Risk + delay > 0.65', clause: '§3', tone: 'crit' },
  port_congestion: { short: '>7', label: 'Port congestion above 7.0', clause: '§2', tone: 'warn' },
}
