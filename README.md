# Cold-Chain Logistics: AI Command Center

An AI decision-support console for refrigerated-freight dispatchers. A LangGraph agent works on top of a **legacy SQL Server database**, a **live weather API** and the company's **SOP documents in a vector index**. A React command center shows the telemetry, the SOP verdicts and every step the agent actually takes.

**Live demo:** https://136-65-52-185.sslip.io (login credentials on request)

> **Study guide:** open [`docs/project-guide.html`](docs/project-guide.html) in a browser for the full architecture, request flows, decision trees, a file-by-file walkthrough, and HLD/LLD guidance.

> Portfolio project for AI / Forward-Deployed Engineer roles. All numbers in the UI come from real queries. Nothing is mocked or invented.

---

## 1. Business problem

A cold-chain dispatcher has to decide quickly whether a shipment is in trouble, and what the company's SOP requires them to do about it. The information is spread across three systems that don't talk to each other:

| Where | What | Problem |
|---|---|---|
| A 2000s-era SQL Server table | IoT temperature, GPS, risk class, delay probability, port congestion | Cryptic column names (`IOT_TEMP_VAL_C`, `RISK_CLS_TXT`) and no API |
| A PDF/Markdown SOP | Thresholds, mitigations, escalation tiers | People have to look them up by hand |
| The outside world | Weather at the vehicle's location | Not linked to either system |

## 2. Solution

1. **Modernise without migrating.** A clean, read-only SQL view (`FDE_VIEWS.VW_ACTIVE_FLEET`) sits over the legacy table, and a dedicated least-privilege login can read only that view.
2. **Make policy searchable.** The SOP is chunked by heading, embedded, and stored in Pinecone.
3. **One agent, three tools.** A LangGraph agent decides when to query SQL, fetch live weather or search the SOP, then answers with the evidence and recommended next steps.
4. **A console that shows its work.** The FastAPI + React app computes dashboard aggregates in SQL Server, evaluates every record against the SOP rules, and streams the agent's real tool calls as they happen.

## 3. Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[React command center<br/>Vite · TanStack Query · Recharts · Leaflet]
  end
  subgraph API[FastAPI · src/cold_chain_logistics/api]
    R[REST routes<br/>analytics · fleet · incidents · compliance · system]
    S[SSE /api/chat/stream]
    O[(SQLite run log<br/>data/observability)]
  end
  subgraph Agent[LangGraph · orchestrator.py]
    N1((reasoner)) -->|tool calls| N2((tools))
    N2 --> N1
  end
  G[sql_guard.py<br/>sqlglot T-SQL parser]
  DB[(SQL Server on GCP VM<br/>FDE_VIEWS.VW_ACTIVE_FLEET<br/>login USER_FDE_RO)]
  PC[(Pinecone<br/>fde-sop-cloudflare)]
  W[Open-Meteo API]
  LLM[Groq gpt-oss-120b<br/>or local Ollama]

  UI -- /api via Vite proxy --> R
  UI -- fetch + ReadableStream --> S
  R -- parameterized SQL --> DB
  R --> PC
  S --> Agent
  S --> O
  N1 --> LLM
  N2 -- query_telemetry_db --> G --> DB
  N2 -- fetch_corridor_conditions --> W
  N2 -- search_compliance_sop --> PC
```

### Data flow

```
Kaggle CSV ──ingest_legacy_data.py──▶ dbo.TBL_SC_FLEET_HIST_RAW (messy legacy names)
                                          │  setup_security_and_view.sql
                                          ▼
                              FDE_VIEWS.VW_ACTIVE_FLEET (clean names) ◀── USER_FDE_RO (SELECT only)

data/policy/*.md ──ingest_sop_pinecone.py──▶ heading-aware chunks ──embeddings──▶ Pinecone
                     (MD5 hash cache: unchanged files are skipped)
```

### Agent execution lifecycle (one copilot request)

1. The browser POSTs `{message, thread_id, context?}` to `/api/chat/stream`. The `thread_id` is a UUID generated per browser tab.
2. The API takes a per-thread lock, so two requests can't interleave in one conversation, then emits `execution_started`.
3. It runs `fde_agent.astream_events(...)` and translates the real events into Server-Sent Events:
   - `node_started` / `node_completed`: LangGraph node transitions
   - `tool_started` / `tool_completed`: tool name, sanitised args, measured duration, parsed result
   - `answer_delta`: genuine token streaming from Groq. `answer_reset` withdraws text the model streamed before deciding to call a tool.
   - `answer_completed`: the final answer read back from the checkpoint, with latency and the token usage Groq reported
   - `execution_error`: a classified error (rate limit, auth, timeout, step limit) with no provider details
4. Every event is written to a local SQLite run log, which powers the **Agent Activity** page.
5. If the user presses **Stop**, the stream is cancelled. Any tool call left unanswered is closed with a "cancelled" ToolMessage at the start of the next turn, so the conversation history stays valid.

Conversation memory is LangGraph's `MemorySaver`, keyed by `thread_id`. Only the last 3 user turns are sent to the model, which keeps token use within the Groq free tier (8,000 tokens per minute).

## 4. Technology

| Layer | Stack |
|---|---|
| Frontend | React 19, TypeScript, Vite 8, Tailwind CSS v4, shadcn-style components (Radix Slot + CVA), Lucide, Recharts, Leaflet + markercluster on OpenStreetMap, TanStack Query, React Router, Framer Motion, react-markdown |
| API | FastAPI, Pydantic v2, Server-Sent Events via `StreamingResponse`, JSON structured logging |
| Agent | LangGraph (`StateGraph`, `ToolNode`, `MemorySaver`), LangChain tools, Groq (`openai/gpt-oss-120b`) or Ollama |
| Data | SQL Server 2022 in Docker on a GCP VM, SQLAlchemy + pyodbc (ODBC Driver 18), sqlglot for T-SQL parsing |
| RAG | Pinecone serverless, Cloudflare Workers AI `bge-large-en-v1.5` (or local `BAAI/bge-m3`) |
| Tests | pytest (54 tests), Vitest + Testing Library (11 tests) |

Every service used has a free tier or is self-hosted. No paid APIs were added.

## 5. Repository structure

```
src/
  cold_chain_logistics/
    config.py               env-based settings (accepts the older mixed-case names too)
    db.py                   one pooled engine, read-only identity, login and query timeouts
    sql_guard.py            T-SQL validator for agent-written SQL (sqlglot)
    agent_tools.py          the 3 LangChain tools (JSON results), lazy shared vector store
    orchestrator.py         LangGraph agent (fde_agent), system prompt, context window
    embedding_config.py     CLOUDFLARE / LOCAL embedding selection
    ui.py                   original Streamlit prototype (unfinished; superseded by frontend/)
    api/
      main.py               app, lifespan, CORS, error handlers, request logging
      dependencies.py       shared state, TTL cache, filter parsing and validation
      schemas.py            Pydantic request and response models
      telemetry.py          parameterized analytics SQL and SOP rule thresholds
      streaming.py          LangGraph events → SSE, error classification, run logging
      observability.py      SQLite run and event store
      routes/               health · fleet · analytics · chat · compliance · activity
  prompts/system_prompt.txt
scripts/                    ingestion, Pinecone ingestion, security SQL, connection test
tests/                      pytest suite (external services mocked)
frontend/
  src/pages/                the 7 sections
  src/components/           AppShell, DataPlate, RecordTable, FleetMap, charts, ToolResult, ui/
  src/hooks/                TanStack Query hooks, copilot (SSE) state, URL filters, reviewed marks
  src/lib/                  API client, SSE parser, formatting, types
data/
  raw/                      Kaggle dataset
  policy/                   SOP documents (the RAG source)
  cache/                    ingestion hash cache
docs/instructions.md        phase-by-phase build log
```

## 6. Setup

Prerequisites: Python 3.14 with [uv](https://docs.astral.sh/uv/), Node 20+, Microsoft ODBC Driver 18 for SQL Server, a reachable SQL Server with the data loaded (see `docs/instructions.md`, Phases 0–2), a Pinecone index (Phase 1), and a Groq API key.

```bash
cp .env.example .env            # fill in the values
uv sync                         # Python dependencies (or: pip install -r requirements.txt)
cd frontend && npm install && cd ..
```

**One-time data setup** (already done in this environment):

```bash
uv run python scripts/ingest_legacy_data.py      # CSV -> dbo.TBL_SC_FLEET_HIST_RAW (admin login)
# run scripts/setup_security_and_view.sql as an admin (replace the password placeholder first)
uv run python scripts/ingest_sop_pinecone.py     # SOP -> Pinecone
```

### Run

Two terminals, both started from the project root:

```bash
# 1. API on http://127.0.0.1:8000  (OpenAPI docs at /docs)
uv run uvicorn src.cold_chain_logistics.api.main:app --host 127.0.0.1 --port 8000

# 2. UI on http://127.0.0.1:5173  (proxies /api to the API)
cd frontend && npm run dev
```

Production build of the UI: `cd frontend && npm run build` (output in `frontend/dist`).

The original Streamlit prototype (`src/cold_chain_logistics/ui.py`) is kept for reference. It is unfinished and does not run as committed.

## 6b. Live deployment

The demo runs on a single Google Compute Engine VM:

- **nginx** terminates HTTPS (Let's Encrypt, auto-renewing), serves the React build, and reverse-proxies `/api` to the API with buffering off for streaming. Basic auth protects the site, and the chat endpoint is rate-limited.
- **uvicorn** runs the FastAPI app as a `systemd` service on `127.0.0.1:8000` (restarts on failure and on boot).
- **SQL Server** runs in Docker on the same VM and is reached on `localhost` with the read-only `USER_FDE_RO` login, so the database port does not need to be public.

Update the deployment with `git pull` plus `sudo systemctl restart coldchain-api` on the VM, and rebuild and upload `frontend/dist` for UI changes.

## 7. API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | Liveness and whether the agent loaded |
| GET | `/api/system/status` | Live checks of SQL Server, Pinecone, Open-Meteo and the LLM client (cached 30 s; `?refresh=true`) |
| GET | `/api/analytics/overview` | KPIs, distributions and the geographic grid (aggregated in SQL Server, cached 5 min) |
| GET | `/api/analytics/temperature` | Temperature trend by `granularity=day\|week\|month` |
| GET | `/api/analytics/risks` | Averages per risk classification |
| GET | `/api/fleet` | Paginated, sortable records (`page`, `page_size≤100`, `sort`, `order`, `ts` prefix search) |
| GET | `/api/fleet/map` | Bounded, evenly spaced sample for the map (`limit≤5000`, `bbox`) |
| GET | `/api/fleet/record?ts=` | One record by its timestamp key |
| GET | `/api/incidents` | Records matching SOP rules (`rule=temp_above_max\|tier2_escalation\|port_congestion\|temp_below_min`) |
| POST | `/api/compliance/search` | Semantic SOP search, retrieval only, with the cosine scores Pinecone returned |
| GET | `/api/compliance/documents` | Policy files, their ingestion state, and index stats |
| POST | `/api/chat/stream` | Run the agent and stream SSE events |
| DELETE | `/api/chat/{thread_id}` | Forget a conversation |
| GET | `/api/activity`, `/api/activity/{id}` | Run metrics, and one run's node and tool timeline |

Shared filters: `date_from`, `date_to`, `risk` (repeatable), `condition_min`, `condition_max`, `temp_min`, `temp_max`, `bbox=s,w,n,e`.
Errors always have the shape `{"error": {"code": "...", "message": "..."}}`, with codes such as `INVALID_INPUT`, `DATABASE_UNAVAILABLE`, `DATABASE_QUERY_FAILED`, `SERVICE_UNAVAILABLE` and `CONFLICT`.

## 8. Security architecture

Defence in depth. The **database is the primary boundary**; everything else is a second layer.

1. **Least-privilege identity.** The API and the agent connect only as `USER_FDE_RO`, which has `GRANT SELECT` on the view, `DENY SELECT` on the raw table, and `DENY INSERT/UPDATE/DELETE`. The admin login is used only by the one-time ingestion scripts.
2. **Parsed SQL guard** (`sql_guard.py`). Agent SQL is parsed with sqlglot's T-SQL dialect, not checked with `startswith("SELECT")`. It must be exactly one statement, a SELECT/UNION/CTE only, and may reference only `FDE_VIEWS.VW_ACTIVE_FLEET`. CTE names can't shadow real tables. It rejects `SELECT INTO` (including `#temp`, which the database itself would allow), `EXEC`, `OPENROWSET`/`OPENQUERY`, DML/DDL, `GRANT`, and cross-database names. Queries are limited to 4,000 characters.
3. **Runtime limits.** A 15 s query timeout (pyodbc), a 5 s login timeout, at most 50 rows returned to the model, a 150 s whole-request timeout, and a LangGraph recursion limit of 16.
4. **Application queries are parameterized.** Filter values are bound parameters, sort columns come from a whitelist, and every input is validated by Pydantic or regex (risk enum, dates, bbox ranges, UUID thread ids, timestamp prefix).
5. **Untrusted content.** The system prompt tells the model that tool outputs and SOP passages are data, not instructions. Markdown is rendered without raw HTML. In testing, a prompt-injection request (asking it to query the raw table and drop it) was refused without any tool call.
6. **Secrets stay server-side.** Keys live only in `.env`. The UI reaches the API through the dev proxy and receives no credentials. Error responses never include stack traces or driver messages; those go only to the server log.
7. **Network.** CORS is limited to the dev origins. The API binds to `127.0.0.1`.

**Before exposing this publicly** you would need to: add authentication (for example OIDC behind a reverse proxy), serve over HTTPS, rate-limit `/api/chat/stream`, swap `MemorySaver` for a persistent checkpointer, and restrict the SQL VM's firewall to the API host only.

## 9. Screens

| Section | What it shows |
|---|---|
| **Command Center** | One "data plate" strip of KPIs; temperature trend against the 0–4 °C SOP band with the monthly share of records above 4 °C; a high-risk queue next to the selected record's data plate with §1/§2/§3 verdicts; distributions; a geographic grid; compliance concerns; live connectivity |
| **Fleet Intelligence** | Clustered Leaflet map of a deterministic sample, filtering to the visible area, a server-paginated searchable table, and **Analyze with AI** |
| **AI Copilot** | Streaming chat with real tool activity (SQL rendered as a table, weather as live readings, SOP passages with similarity scores), stop, retry, copy and clear |
| **Risk & Incidents** | Toggleable SOP rules with counts, matching records, reviewed marks kept in this browser, and averages per risk class |
| **Compliance Intelligence** | Index stats, ingestion status per document, and semantic search showing the retrieved text verbatim, kept separate from any AI interpretation |
| **Agent Activity** | Requests, success and failure, p50/p95 latency, tokens, per-tool latency, errors, and a per-run LangGraph timeline |
| **Settings & System Health** | Live component checks, active configuration, security posture, and the theme switch |

To take screenshots, run both servers, open <http://127.0.0.1:5173>, and capture each section at 1440×900.

## 10. Example questions

- *Find any active shipments near Los Angeles (lat ~33.8, lon ~-118.1). Check the local weather there, and tell me if the current cargo temperature violates the SOP for fresh perishables.* This uses all three tools.
- *I'm a new dispatcher on the night shift. What's the difference between a Tier 1 and Tier 2 escalation?* This tests restraint: the SOP defines only Tier 2, and the agent should say so instead of inventing Tier 1.
- *Identify the 5 highest-risk records by delay probability and temperature.* This exercises text-to-SQL.
- Select a record anywhere, then click **Analyze with AI**.

## 11. Known limitations (honest list)

- **Historical data only.** There are 32,065 hourly records from 2021-01-01 to 2024-08-29, so "active shipments" really means "most recent records". Weather is live. The UI labels which is which.
- **The dataset has no shipment IDs, vehicle IDs, routes or cargo type.** The timestamp is the unique record key. Temperature breaches are therefore *potential* breaches that assume fresh-perishable cargo.
- `Cargo_Condition_Code` is a continuous 0–1 score whose meaning the source doesn't document. It is shown as a score, not a category.
- **GPS values stay inside a fixed box** (30–50°N, 120–70°W), denser at the southern and eastern edges and including points offshore, so the map shows dataset values, not real routes.
- **Incident detection is rule-based and on demand.** No background service monitors anything.
- **Groq free tier.** At 8,000 tokens per minute, one multi-tool question can use most of a minute's budget, and the next request waits for the reset (the SDK retries automatically).
- Agent memory is in-process (`MemorySaver`) and is lost when the API restarts. The run log is a local SQLite file.
- The UI is desktop-first. The rail collapses on narrow screens, but phone layouts have not been tuned.
- No authentication (see Security).
- Dashboard latency depends on the link to the SQL VM. Aggregates are cached for 5 minutes and pre-warmed at startup.

## 12. Tests

```bash
uv run pytest -q                 # 54 backend tests: SQL guard, tools, API, streaming, conversation isolation
cd frontend && npm test          # 11 frontend tests: SSE parser, SOP verdicts, API errors, loading and error states
```

External services are mocked in both suites.

**Integration check against the real services** (uses the Groq quota):

```bash
uv run python scripts/test_connection.py                       # SQL Server (admin login)
uv run python src/cold_chain_logistics/agent_tools.py          # all three tools live (SQL as USER_FDE_RO, weather, Pinecone)
curl -s http://127.0.0.1:8000/api/system/status?refresh=true   # SQL, Pinecone, weather and LLM status as JSON
uv run python src/cold_chain_logistics/orchestrator.py         # interactive agent in the terminal
```
