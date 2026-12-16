# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

React + TypeScript + Vite, Tailwind CSS, shadcn/ui-style components, Lucide icons, Recharts, Leaflet/OpenStreetMap, TanStack Query, React Router, Framer Motion (restrained). Backend: FastAPI over the existing LangGraph agent, SQL Server and Pinecone. Chosen by the user in the build brief.

## Users

Primary: a refrigerated-freight dispatcher (for example on a night shift) who monitors cold-chain telemetry, investigates risky records and asks an AI copilot for evidence-backed recommendations. Confirmed: design dispatcher-first.
Secondary: hiring managers and interviewers evaluating the project as a portfolio piece for AI / Forward-Deployed Engineer roles. They judge credibility through how realistic and honest the tool is, not through extra explanation layers.

## Product Purpose

Cold-Chain Logistics shows how an AI agent can sit on top of legacy enterprise infrastructure (a SQL Server table with 2000s-style column names), a live external API (weather) and unstructured company knowledge (SOP documents in a vector index) to support real operational decisions. Success: a dispatcher can find risky records, see the applicable SOP clause, and get a recommendation whose every claim traces to a tool result.

## Positioning

Not a generic chatbot or analytics dashboard: every AI answer is grounded in observable tool executions (read-only SQL, live weather, retrieved SOP passages) that the UI shows as they happen, behind a least-privilege database identity and a parsed-SQL guard.

## Operating Context

- Telemetry: SQL Server `ColdChainDB`, view `FDE_VIEWS.VW_ACTIVE_FLEET`, read as `USER_FDE_RO`; hosted on a GCP VM.
- Policy: `data/policy/Cold_Chain_Incident_SOL_v2.md` (Southern California Logistics Operations SOP v2.4) indexed in Pinecone.
- LLM: Groq (free tier, rate limited: 8k tokens/min) or local Ollama.
- Decisions remain with a human dispatcher; AI output is decision support.

## Capabilities and Constraints

- Data is ~32,065 hourly historical records, 2021-01-01 to 2024-08-29. No shipment IDs, vehicle IDs, routes or cargo types. `[Timestamp]` is the unique record key.
- `Cargo_Condition_Code` is a continuous 0-1 score with undocumented meaning, not a category code.
- SOP thresholds: fresh perishables 0.0-4.0 °C (above 4.0 = critical breach); port congestion > 7.0 (LA/Long Beach) suspends standard routing; High Risk with delay probability > 0.65 escalates to Tier 2. The SOP defines no Tier 1.
- Because cargo type is unknown, temperature breaches are potential breaches assuming fresh perishables; incident detection is rule-based and on demand, not continuous monitoring.
- Weather is live; telemetry is historical. They must never be presented as the same timeframe.

## Brand Commitments

Name: "Cold-Chain Logistics" (repository name, confirmed). No fictional company brand.

## Evidence on Hand

Real dataset (Kaggle "logistics and supply chain dataset"), one real SOP document, real agent runs. No customers, benchmarks, business-impact figures or testimonials exist and none may be invented.

## Product Principles

1. Every number is a real query result; never fabricate metrics, scores or citations.
2. Show what the system actually did (tool calls, durations, sources), never hidden reasoning.
3. Historical vs live is always explicit.
4. Least privilege first; the UI never exposes secrets or raw errors.
5. Recommendations support a human decision; nothing claims an action was taken.
