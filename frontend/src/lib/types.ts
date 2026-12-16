export type RiskLevel = 'Low Risk' | 'Moderate Risk' | 'High Risk'
export type RuleName = 'temp_above_max' | 'temp_below_min' | 'tier2_escalation' | 'port_congestion'

export interface FleetRecord {
  timestamp: string
  latitude: number | null
  longitude: number | null
  temperature_c: number | null
  cargo_condition_score: number | null
  risk_classification: string | null
  delay_probability: number | null
  port_congestion_level: number | null
  route_risk_index: number | null
  rule_flags: RuleName[]
}

export interface FleetPage {
  items: FleetRecord[]
  total: number
  page: number
  page_size: number
}

export interface MapResponse {
  points: FleetRecord[]
  total_matching: number
  returned: number
  sample_step: number
}

export interface Bucket {
  from: number
  to: number
  count: number
}

export interface Overview {
  total_records: number
  first_timestamp: string | null
  last_timestamp: string | null
  avg_temperature_c: number | null
  avg_delay_probability: number | null
  avg_cargo_condition_score: number | null
  temp_above_max_count: number
  temp_below_min_count: number
  high_risk_count: number
  tier2_escalation_count: number
  port_congestion_count: number
  risk_distribution: { label: string | null; count: number }[]
  cargo_condition_bands: Bucket[]
  delay_probability_histogram: Bucket[]
  port_congestion_histogram: Bucket[]
  temperature_histogram: Bucket[]
  geo_grid: { lat: number; lon: number; count: number; high_risk: number }[]
  thresholds: {
    temp_min_c: number
    temp_max_c: number
    port_congestion_max: number
    escalation_delay_probability: number
  }
  data_source: string
  computed_at: number
}

export interface TrendPoint {
  period: string
  records: number
  avg_temperature_c: number | null
  min_temperature_c: number | null
  max_temperature_c: number | null
  above_max_count: number
  avg_delay_probability: number | null
}

export interface TrendResponse {
  granularity: 'day' | 'week' | 'month'
  points: TrendPoint[]
  computed_at: number
}

export interface RiskRow {
  risk_classification: string | null
  records: number
  avg_temperature_c: number | null
  avg_delay_probability: number | null
  avg_cargo_condition_score: number | null
  avg_port_congestion: number | null
  avg_route_risk_index: number | null
  above_max_count: number
}

export interface Passage {
  source_file: string
  file_format: string | null
  section: string | null
  page_number: number | null
  score: number
  text: string
}

export interface ComplianceSearchResponse {
  query: string
  index_name: string | null
  embedding_identity: string | null
  passages: Passage[]
  latency_ms: number
}

export interface PolicyDocument {
  file_name: string
  file_format: string
  size_bytes: number
  modified_at: number
  content_hash: string
  ingestion_status: 'indexed' | 'changed_since_ingestion' | 'not_ingested'
  cached_index: string | null
}

export interface ComplianceDocuments {
  documents: PolicyDocument[]
  index_name: string | null
  embedding_provider: string
  embedding_model: string | null
  index_dimension: number | null
  index_vector_count: number | null
  index_error: string | null
}

export interface ComponentStatus {
  name: string
  status: 'ok' | 'degraded' | 'down' | 'not_configured'
  latency_ms: number | null
  detail: string | null
}

export interface SystemStatus {
  components: ComponentStatus[]
  llm_provider: string
  llm_model: string | null
  embedding_provider: string
  embedding_model: string | null
  pinecone_index: string | null
  sql_host: string
  sql_database: string
  sql_identity: string
  agent_ready: boolean
  checked_at: number
}

export interface RunRow {
  execution_id: string
  thread_hash: string
  started_at: number
  ended_at: number | null
  status: 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted'
  provider: string | null
  model: string | null
  latency_ms: number | null
  input_tokens: number | null
  output_tokens: number | null
  tool_calls: number
  error_code: string | null
  error_message: string | null
  question_preview: string | null
}

export interface ActivityResponse {
  totals: {
    total: number
    completed: number
    failed: number
    cancelled: number
    interrupted: number
    avg_latency_ms: number | null
    p50_latency_ms: number | null
    p95_latency_ms: number | null
    input_tokens: number
    output_tokens: number
    runs_with_tokens: number
  }
  tools: { tool: string; calls: number; succeeded: number; failed: number; avg_ms: number | null; max_ms: number | null }[]
  errors: { error_code: string; count: number; last_seen: number }[]
  models: { provider: string; model: string; runs: number }[]
  runs: RunRow[]
}

export interface RunEvent {
  seq: number
  ts: number
  type: string
  node: string | null
  tool: string | null
  duration_ms: number | null
  status: string | null
  detail: Record<string, unknown> | null
}

export interface RunDetail {
  run: RunRow
  events: RunEvent[]
}
