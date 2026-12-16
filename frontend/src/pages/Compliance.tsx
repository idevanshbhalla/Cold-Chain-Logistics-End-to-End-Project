import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { FileText, Search, Sparkles } from 'lucide-react'
import { Button } from '../components/ui/button'
import { EmptyState, ErrorState, Field, Input, Panel, Select, Skeleton, Stamp } from '../components/ui/primitives'
import { useDocuments } from '../hooks/queries'
import { useCopilot } from '../hooks/copilot'
import { api } from '../lib/api'
import { clock, int, ms } from '../lib/format'

const EXAMPLES = ['fresh perishables temperature range', 'what to do when the cooling unit fails', 'port congestion diversion', 'Tier 2 escalation']

export default function Compliance() {
  const docs = useDocuments()
  const navigate = useNavigate()
  const { setDraftContext } = useCopilot()
  const [query, setQuery] = useState('')
  const [k, setK] = useState(4)
  const search = useMutation({ mutationFn: (q: string) => api.search(q, k) })

  const run = (q: string) => {
    const t = q.trim()
    if (t.length < 3) return
    setQuery(t)
    search.mutate(t)
  }

  const statusTone = { indexed: 'ok', changed_since_ingestion: 'warn', not_ingested: 'crit' } as const
  const statusLabel = { indexed: 'Indexed', changed_since_ingestion: 'Changed since ingestion', not_ingested: 'Not ingested' }

  return (
    <div className="space-y-3 p-3 md:p-4">
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1fr)_420px]">
        <Panel title="Vector index" meta="the knowledge the copilot's SOP tool searches">
          {docs.error && !docs.data ? (
            <ErrorState error={docs.error} onRetry={() => docs.refetch()} />
          ) : !docs.data ? (
            <Skeleton className="m-3 h-16" />
          ) : (
            <div className="seam-grid grid-cols-2 md:grid-cols-5">
              <Field label="Pinecone index" value={<span className="text-[0.8125rem]">{docs.data.index_name ?? '—'}</span>} />
              <Field label="Embedding provider" value={docs.data.embedding_provider} />
              <Field label="Embedding model" value={<span className="text-xs">{docs.data.embedding_model ?? '—'}</span>} />
              <Field label="Dimension" value={docs.data.index_dimension ?? '—'} />
              <Field
                label="Vectors (chunks)"
                value={docs.data.index_vector_count ?? '—'}
                tone={docs.data.index_error ? 'crit' : undefined}
                sub={docs.data.index_error ?? 'live from Pinecone'}
              />
            </div>
          )}
        </Panel>

        <Panel title="Policy documents" meta="data/policy on the server">
          {docs.data && docs.data.documents.length === 0 ? (
            <EmptyState title="No policy documents found">
              Add .md, .txt, .pdf, .csv or .xlsx files to data/policy and run scripts/ingest_sop_pinecone.py.
            </EmptyState>
          ) : (
            <ul className="divide-y divide-seam">
              {(docs.data?.documents ?? []).map((d) => (
                <li key={d.file_name} className="flex items-center gap-2.5 px-3.5 py-2.5">
                  <FileText className="size-4 shrink-0 text-ink-3" />
                  <div className="min-w-0">
                    <div className="fig truncate text-[0.8125rem] text-ink">{d.file_name}</div>
                    <div className="fig text-2xs text-ink-3">
                      {d.file_format} · {int(d.size_bytes)} bytes · modified {clock(d.modified_at)}
                    </div>
                  </div>
                  <Stamp tone={statusTone[d.ingestion_status]} className="ml-auto">
                    {statusLabel[d.ingestion_status]}
                  </Stamp>
                </li>
              ))}
              {!docs.data && !docs.error && <li className="p-3"><Skeleton className="h-10" /></li>}
            </ul>
          )}
        </Panel>
      </div>

      <Panel title="Semantic search" meta="retrieval only: shows the policy text exactly as indexed, no AI interpretation">
        <form
          className="flex flex-wrap items-center gap-2 border-b border-seam px-3.5 py-3"
          onSubmit={(e) => {
            e.preventDefault()
            run(query)
          }}
        >
          <div className="relative min-w-[260px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
            <label htmlFor="sop-q" className="sr-only">Search the SOP</label>
            <Input
              id="sop-q"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. what to do when cargo temperature exceeds the limit"
              className="h-9 w-full pl-8"
              maxLength={500}
            />
          </div>
          <label htmlFor="sop-k" className="text-xs text-ink-3">Passages</label>
          <Select id="sop-k" value={k} onChange={(e) => setK(Number(e.target.value))} className="fig w-16">
            {[2, 3, 4, 6, 8].map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </Select>
          <Button type="submit" variant="primary" disabled={query.trim().length < 3 || search.isPending}>
            {search.isPending ? 'Searching…' : 'Search'}
          </Button>
        </form>

        {search.error ? (
          <ErrorState error={search.error} onRetry={() => run(query)} />
        ) : search.isPending ? (
          <div className="space-y-2 p-3.5">
            <Skeleton className="h-20" />
            <Skeleton className="h-20" />
          </div>
        ) : search.data ? (
          <div>
            <div className="flex flex-wrap items-center gap-3 px-3.5 py-2 text-2xs text-ink-3">
              <span className="fig">{search.data.passages.length} passages · {ms(search.data.latency_ms)}</span>
              <span>Similarity is the cosine score Pinecone returned (higher is closer); it is not a probability.</span>
              <Button
                size="sm"
                variant="secondary"
                className="ml-auto"
                onClick={() => {
                  setDraftContext(null)
                  navigate('/copilot', { state: { prompt: search.data.query } })
                }}
              >
                <Sparkles /> Ask the Copilot to interpret
              </Button>
            </div>
            {search.data.passages.length === 0 ? (
              <EmptyState title="No passages returned">Try different wording.</EmptyState>
            ) : (
              <ol className="divide-y divide-seam border-t border-seam">
                {search.data.passages.map((p, i) => (
                  <li key={i} className="grid grid-cols-1 gap-x-4 gap-y-1 px-3.5 py-3 md:grid-cols-[220px_minmax(0,1fr)]">
                    <div className="space-y-1 text-xs">
                      <div className="fig text-ink">{p.source_file}</div>
                      {p.section && <div className="text-ink-2">{p.section.split(' > ').pop()}</div>}
                      <div className="fig text-ink-3">
                        similarity {p.score.toFixed(3)}
                        {p.page_number ? ` · page ${p.page_number}` : ''}
                      </div>
                      <div className="h-1 w-full bg-raised" aria-hidden>
                        <div className="h-1 bg-accent" style={{ width: `${Math.max(0, Math.min(1, p.score)) * 100}%` }} />
                      </div>
                    </div>
                    <blockquote className="max-w-[80ch] whitespace-pre-wrap border-l border-seam-strong pl-3 text-[0.8125rem] leading-relaxed text-ink-2">
                      {p.text}
                    </blockquote>
                  </li>
                ))}
              </ol>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2 px-3.5 py-4 text-xs text-ink-3">
            Try:
            {EXAMPLES.map((e) => (
              <button
                key={e}
                onClick={() => run(e)}
                className="cursor-pointer border border-seam-strong px-2 py-1 text-ink-2 hover:bg-hover hover:text-ink rounded-[2px]"
              >
                {e}
              </button>
            ))}
          </div>
        )}
      </Panel>
    </div>
  )
}
