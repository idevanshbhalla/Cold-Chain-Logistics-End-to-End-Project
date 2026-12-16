import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { parseSSE } from '../lib/sse'
import { ApiError, request, toQuery } from '../lib/api'
import { verdicts } from '../components/DataPlate'
import { ErrorState } from '../components/ui/primitives'
import Settings from '../pages/Settings'
import type { FleetRecord } from '../lib/types'

afterEach(() => vi.restoreAllMocks())

const record = (over: Partial<FleetRecord> = {}): FleetRecord => ({
  timestamp: '2024-08-29 00:00:00',
  latitude: 38.5,
  longitude: -94.5,
  temperature_c: 18.8,
  cargo_condition_score: 0.87,
  risk_classification: 'High Risk',
  delay_probability: 0.999,
  port_congestion_level: 7.69,
  route_risk_index: 2.1,
  rule_flags: [],
  ...over,
})

describe('SSE parser', () => {
  it('parses complete events and keeps the partial remainder', () => {
    const buf =
      'event: tool_started\ndata: {"tool":"query_telemetry_db"}\n\n' +
      'event: answer_delta\r\ndata: {"text":"Hel"}\r\n\r\n' +
      'event: answer_delta\ndata: {"te'
    const { events, rest } = parseSSE(buf)
    expect(events.map((e) => e.event)).toEqual(['tool_started', 'answer_delta'])
    expect(events[1].data).toEqual({ text: 'Hel' })
    expect(rest).toContain('{"te')
  })

  it('ignores malformed JSON instead of throwing', () => {
    const { events } = parseSSE('event: x\ndata: {not json}\n\n')
    expect(events).toEqual([])
  })
})

describe('SOP verdicts on the data plate', () => {
  it('flags all three rules for a hot, congested, high-risk record', () => {
    const v = verdicts(record())
    expect(v.map((x) => x.outcome)).toEqual(['BREACH', 'DIVERT', 'TIER 2'])
  })

  it('reports within range, standard routing and no escalation', () => {
    const v = verdicts(record({ temperature_c: 2, port_congestion_level: 3, risk_classification: 'Low Risk', delay_probability: 0.9 }))
    expect(v.map((x) => x.outcome)).toEqual(['WITHIN', 'STANDARD', 'NO ESCALATION'])
  })

  it('does not escalate High Risk when delay is exactly 0.65', () => {
    expect(verdicts(record({ delay_probability: 0.65 }))[2].outcome).toBe('NO ESCALATION')
  })
})

describe('API client', () => {
  it('builds repeated query params and skips empty values', () => {
    expect(toQuery({ risk: ['High Risk', 'Low Risk'], page: 2, ts: '', x: undefined })).toBe('?risk=High+Risk&risk=Low+Risk&page=2')
  })

  it('surfaces the backend error code and message', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: { code: 'DATABASE_UNAVAILABLE', message: 'SQL Server is unreachable.' } }), { status: 503 }),
    )
    await expect(request('/api/fleet')).rejects.toMatchObject({ code: 'DATABASE_UNAVAILABLE', status: 503 })
  })

  it('maps a network failure to BACKEND_UNREACHABLE', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
    await expect(request('/api/fleet')).rejects.toMatchObject({ code: 'BACKEND_UNREACHABLE' })
  })
})

describe('error state', () => {
  it('shows the message, a recovery hint and the code', () => {
    render(<ErrorState error={new ApiError('DATABASE_UNAVAILABLE', 'SQL Server is unreachable.', 503)} />)
    expect(screen.getByRole('alert')).toHaveTextContent('SQL Server is unreachable.')
    expect(screen.getByText(/GCP VM/)).toBeInTheDocument()
    expect(screen.getByText('DATABASE_UNAVAILABLE')).toBeInTheDocument()
  })
})

function renderPage(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('Settings page states', () => {
  it('shows a loading skeleton, then real component statuses', async () => {
    let resolve!: (r: Response) => void
    vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise<Response>((r) => (resolve = r)))
    const { container } = renderPage(<Settings />)
    expect(container.querySelector('.animate-pulse')).toBeTruthy()
    resolve(
      new Response(
        JSON.stringify({
          components: [{ name: 'sql_server', status: 'ok', latency_ms: 880, detail: 'host:1433/ColdChainDB as USER_FDE_RO' }],
          llm_provider: 'GROQ',
          llm_model: 'openai/gpt-oss-120b',
          embedding_provider: 'CLOUDFLARE',
          embedding_model: '@cf/baai/bge-large-en-v1.5',
          pinecone_index: 'fde-sop-cloudflare',
          sql_host: 'host',
          sql_database: 'ColdChainDB',
          sql_identity: 'USER_FDE_RO',
          agent_ready: true,
          checked_at: Date.now() / 1000,
        }),
        { status: 200 },
      ),
    )
    expect(await screen.findByText('SQL Server (telemetry view)')).toBeInTheDocument()
    expect(screen.getByText('880 ms')).toBeInTheDocument()
  })

  it('shows an actionable error when the backend is down', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
    renderPage(<Settings />)
    await waitFor(() => expect(screen.getAllByRole('alert')[0]).toHaveTextContent('Cannot reach the backend API'))
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument()
  })
})
