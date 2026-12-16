import { useCallback, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { FilterParams } from '../lib/api'

/** Data range of the historical telemetry (from the view; used to bound date inputs). */
export const DATA_MIN = '2021-01-01'
export const DATA_MAX = '2024-08-29'

/**
 * Dashboard filters live in the URL, so a filtered view can be bookmarked or shared and
 * survives a reload. Only parameters the API validates are kept.
 */
export function useFilters() {
  const [params, setParams] = useSearchParams()

  const filters: FilterParams = useMemo(() => {
    const risk = params.getAll('risk')
    const cmin = params.get('condition_min')
    const cmax = params.get('condition_max')
    return {
      date_from: params.get('date_from') || undefined,
      date_to: params.get('date_to') || undefined,
      risk: risk.length ? risk : undefined,
      condition_min: cmin ? Number(cmin) : undefined,
      condition_max: cmax ? Number(cmax) : undefined,
    }
  }, [params])

  const setFilter = useCallback(
    (key: keyof FilterParams, value: string | string[] | undefined) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          next.delete(key)
          if (Array.isArray(value)) value.forEach((v) => next.append(key, v))
          else if (value !== undefined && value !== '') next.set(key, value)
          next.delete('page')
          return next
        },
        { replace: true },
      )
    },
    [setParams],
  )

  const reset = useCallback(() => {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        ;['date_from', 'date_to', 'risk', 'condition_min', 'condition_max', 'page'].forEach((k) => next.delete(k))
        return next
      },
      { replace: true },
    )
  }, [setParams])

  const active =
    !!filters.date_from || !!filters.date_to || !!filters.risk?.length ||
    filters.condition_min !== undefined || filters.condition_max !== undefined

  return { filters, setFilter, reset, active }
}
