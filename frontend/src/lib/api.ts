import type {
  ActivityResponse,
  ComplianceDocuments,
  ComplianceSearchResponse,
  FleetPage,
  FleetRecord,
  MapResponse,
  Overview,
  RiskRow,
  RunDetail,
  SystemStatus,
  TrendResponse,
} from './types'

/** Error with the backend's stable code ({"error": {"code", "message"}}) or a network code. */
export class ApiError extends Error {
  code: string
  status: number
  constructor(code: string, message: string, status: number) {
    super(message)
    this.code = code
    this.status = status
  }
}

const TIMEOUT_MS = 45_000

export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new DOMException('timeout', 'TimeoutError')), TIMEOUT_MS)
  if (init.signal) init.signal.addEventListener('abort', () => controller.abort(init.signal?.reason))
  let res: Response
  try {
    res = await fetch(path, {
      ...init,
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', ...(init.headers || {}) },
    })
  } catch (err) {
    clearTimeout(timer)
    if (err instanceof DOMException && (err.name === 'TimeoutError' || controller.signal.reason?.name === 'TimeoutError')) {
      throw new ApiError('TIMEOUT', 'The server took too long to respond.', 0)
    }
    if (err instanceof DOMException && err.name === 'AbortError') throw err
    throw new ApiError('BACKEND_UNREACHABLE', 'Cannot reach the backend API. Is it running on port 8000?', 0)
  }
  clearTimeout(timer)
  if (!res.ok) {
    let code = 'HTTP_ERROR'
    let message = `Request failed (${res.status}).`
    try {
      const body = await res.json()
      code = body?.error?.code ?? code
      message = body?.error?.message ?? message
    } catch {
      /* non-JSON error body, e.g. the dev proxy with the backend down */
      if (res.status === 502 || res.status === 504 || res.status === 500) {
        code = 'BACKEND_UNREACHABLE'
        message = 'Cannot reach the backend API. Is it running on port 8000?'
      }
    }
    throw new ApiError(code, message, res.status)
  }
  return res.json() as Promise<T>
}

export interface FilterParams {
  date_from?: string
  date_to?: string
  risk?: string[]
  condition_min?: number
  condition_max?: number
  temp_min?: number
  temp_max?: number
  bbox?: string
  ts?: string
}

export function toQuery(params: Record<string, unknown>): string {
  const q = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) value.forEach((v) => q.append(key, String(v)))
    else q.set(key, String(value))
  }
  const s = q.toString()
  return s ? `?${s}` : ''
}

export const api = {
  overview: (f: FilterParams, signal?: AbortSignal) =>
    request<Overview>(`/api/analytics/overview${toQuery({ ...f })}`, { signal }),
  temperature: (f: FilterParams, granularity: string, signal?: AbortSignal) =>
    request<TrendResponse>(`/api/analytics/temperature${toQuery({ ...f, granularity })}`, { signal }),
  risks: (f: FilterParams, signal?: AbortSignal) =>
    request<{ rows: RiskRow[]; computed_at: number }>(`/api/analytics/risks${toQuery({ ...f })}`, { signal }),
  fleet: (
    f: FilterParams & { page: number; page_size: number; sort: string; order: string; rule?: string[] },
    signal?: AbortSignal,
  ) => request<FleetPage>(`/api/fleet${toQuery({ ...f })}`, { signal }),
  incidents: (
    f: FilterParams & { page: number; page_size: number; sort: string; order: string; rule?: string[] },
    signal?: AbortSignal,
  ) => request<FleetPage>(`/api/incidents${toQuery({ ...f })}`, { signal }),
  map: (f: FilterParams & { limit: number }, signal?: AbortSignal) =>
    request<MapResponse>(`/api/fleet/map${toQuery({ ...f })}`, { signal }),
  record: (ts: string, signal?: AbortSignal) => request<FleetRecord>(`/api/fleet/record${toQuery({ ts })}`, { signal }),
  documents: (signal?: AbortSignal) => request<ComplianceDocuments>('/api/compliance/documents', { signal }),
  search: (query: string, k: number) =>
    request<ComplianceSearchResponse>('/api/compliance/search', { method: 'POST', body: JSON.stringify({ query, k }) }),
  activity: (limit: number, offset: number, signal?: AbortSignal) =>
    request<ActivityResponse>(`/api/activity${toQuery({ limit, offset })}`, { signal }),
  run: (id: string, signal?: AbortSignal) => request<RunDetail>(`/api/activity/${encodeURIComponent(id)}`, { signal }),
  status: (refresh = false, signal?: AbortSignal) =>
    request<SystemStatus>(`/api/system/status${refresh ? '?refresh=true' : ''}`, { signal }),
  clearThread: (threadId: string) => request<{ cleared: boolean }>(`/api/chat/${threadId}`, { method: 'DELETE' }),
}
