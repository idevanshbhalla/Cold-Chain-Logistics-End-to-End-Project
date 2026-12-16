import { useMutation, useQueryClient } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
import { Button } from '../components/ui/button'
import { Dot, ErrorState, Field, Panel, Segmented, Skeleton, Stamp } from '../components/ui/primitives'
import { useSystemStatus } from '../hooks/queries'
import { useTheme, type Theme } from '../hooks/useTheme'
import { api } from '../lib/api'
import { ago, clock } from '../lib/format'

const NAMES: Record<string, string> = {
  backend_api: 'Backend API (FastAPI)',
  sql_server: 'SQL Server (telemetry view)',
  pinecone: 'Pinecone (SOP vector index)',
  weather_api: 'Open-Meteo weather API',
  llm: 'LLM provider',
}

export default function Settings() {
  const status = useSystemStatus()
  const qc = useQueryClient()
  const { theme, setTheme } = useTheme()
  const refresh = useMutation({
    mutationFn: () => api.status(true),
    onSuccess: (d) => qc.setQueryData(['status'], d),
  })
  const d = refresh.data ?? status.data

  return (
    <div className="space-y-3 p-3 md:p-4">
      <Panel
        title="System health"
        meta={d ? `last check ${clock(d.checked_at)} (${ago(d.checked_at)}) · cached 30 s on the server` : undefined}
        actions={
          <Button size="sm" onClick={() => refresh.mutate()} disabled={refresh.isPending}>
            <RefreshCw className={refresh.isPending ? 'animate-spin' : ''} /> Check now
          </Button>
        }
      >
        {status.error && !d ? (
          <ErrorState error={status.error} onRetry={() => status.refetch()} />
        ) : !d ? (
          <Skeleton className="m-3 h-40" />
        ) : (
          <table className="w-full text-[0.8125rem]">
            <thead>
              <tr className="border-b border-seam">
                <th className="plate-label px-3.5 py-2 text-left font-medium">Component</th>
                <th className="plate-label px-3.5 py-2 text-left font-medium">Status</th>
                <th className="plate-label px-3.5 py-2 text-right font-medium">Latency</th>
                <th className="plate-label px-3.5 py-2 text-left font-medium">Detail</th>
              </tr>
            </thead>
            <tbody>
              {d.components.map((c) => (
                <tr key={c.name} className="border-b border-seam last:border-0">
                  <td className="px-3.5 py-2.5 text-ink">
                    <span className="flex items-center gap-2">
                      <Dot tone={c.status === 'ok' ? 'ok' : c.status === 'not_configured' ? 'warn' : 'crit'} />
                      {NAMES[c.name] ?? c.name}
                    </span>
                  </td>
                  <td className="px-3.5">
                    <Stamp tone={c.status === 'ok' ? 'ok' : c.status === 'not_configured' ? 'warn' : 'crit'}>{c.status.replace('_', ' ')}</Stamp>
                  </td>
                  <td className="fig px-3.5 text-right">{c.latency_ms != null ? `${c.latency_ms} ms` : '—'}</td>
                  <td className="fig max-w-[60ch] truncate px-3.5 text-xs text-ink-2" title={c.detail ?? ''}>{c.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        <Panel title="Active configuration" meta="read from the server's .env; change it there and restart the API">
          {d ? (
            <div className="seam-grid grid-cols-2">
              <Field label="LLM provider" value={d.llm_provider} />
              <Field label="LLM model" value={<span className="text-[0.8125rem]">{d.llm_model ?? '—'}</span>} />
              <Field label="Embedding provider" value={d.embedding_provider} />
              <Field label="Embedding model" value={<span className="text-[0.8125rem]">{d.embedding_model ?? '—'}</span>} />
              <Field label="Pinecone index" value={<span className="text-[0.8125rem]">{d.pinecone_index ?? '—'}</span>} />
              <Field label="Agent" value={d.agent_ready ? 'ready' : 'not loaded'} tone={d.agent_ready ? 'ok' : 'crit'} />
              <Field label="SQL host" value={d.sql_host} />
              <Field label="Database · identity" value={<span className="text-[0.8125rem]">{d.sql_database} · {d.sql_identity}</span>} />
            </div>
          ) : (
            <Skeleton className="m-3 h-32" />
          )}
        </Panel>

        <Panel title="Security posture">
          <ul className="divide-y divide-seam text-[0.8125rem]">
            <li className="px-3.5 py-2.5">
              <div className="text-ink">Least-privilege database identity</div>
              <div className="text-xs text-ink-2">The API and agent connect as USER_FDE_RO: SELECT on FDE_VIEWS.VW_ACTIVE_FLEET only, raw table denied.</div>
            </li>
            <li className="px-3.5 py-2.5">
              <div className="text-ink">Parsed SQL guard</div>
              <div className="text-xs text-ink-2">Agent SQL is parsed as T-SQL: one SELECT, only the authorised view, no INTO, EXEC or external data; 15 s timeout, 50 rows.</div>
            </li>
            <li className="px-3.5 py-2.5">
              <div className="text-ink">Secrets stay on the server</div>
              <div className="text-xs text-ink-2">API keys and passwords are never sent to this page; configuration cannot be changed from here.</div>
            </li>
            <li className="px-3.5 py-2.5">
              <div className="text-ink">No authentication yet</div>
              <div className="text-xs text-warn">Intended for local use. Add authentication and HTTPS before exposing it beyond localhost.</div>
            </li>
          </ul>
        </Panel>
      </div>

      <Panel title="Appearance">
        <div className="flex items-center gap-3 px-3.5 py-3 text-[0.8125rem]">
          <span className="text-ink-2">Theme</span>
          <Segmented<Theme>
            label="Theme"
            value={theme}
            onChange={setTheme}
            options={[
              { value: 'dark', label: 'Dark' },
              { value: 'light', label: 'Light' },
            ]}
          />
        </div>
      </Panel>
    </div>
  )
}
