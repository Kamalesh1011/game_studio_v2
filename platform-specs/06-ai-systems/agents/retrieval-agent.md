# Agent Specification: retrieval-agent

**Version:** 1.0.0  
**Last Updated:** 2026-05-20  
**Owner:** AI Systems Platform Team  
**Classification:** Knowledge Retrieval Agent

---

## 1. Purpose

The `retrieval-agent` is the knowledge access layer between the orchestration pipeline and the concept graph / game library. Its responsibility is to produce a curated, conflict-free, ranked set of reusable concepts, code templates, and asset references that the `implementer-agent` will use to construct a game.

The agent translates a semantic query (expressed as a 1536-dimensional embedding vector of the user's parsed intent) into a structured retrieval result that includes:
- **Concepts**: Atomic, reusable game design and code components (e.g., "double-jump mechanic", "parallax background", "health bar UI")
- **Templates**: Pre-built Phaser3 scene scaffolds matched to the detected genre
- **Assets**: Pre-resolved references to art, audio, and tilemap files for the selected concepts
- **Relevance scores**: Ranked confidence values indicating how well each concept matches the query

The agent must guarantee the returned concept set is internally consistent — no two concepts in the result conflict with each other (as determined by the concept graph's composition rules). It removes the lowest-quality conflicting concept from each conflict pair automatically, ensuring the implementer can safely compose all returned concepts without contradiction.

This agent is a **read-only** agent — it does not write to the concept graph or template library. It only reads.

---

## 2. Trigger Conditions

**Inbound NATS subject:**
```
agents.orchestrator.retrieval-agent.retrieval_request
Stream:   AGENT_TASKS
Durable:  retrieval-agent-consumer
```

| Trigger | Publisher | Condition |
|---|---|---|
| `game.spec.parsed` | `spec-interpreter-agent` | Game spec has been parsed into structured intent with embedding |
| `retrieval.retry` | orchestrator | Previous retrieval timed out or returned insufficient concepts |
| `implementer.concepts_insufficient` | `implementer-agent` | Implementer found concepts inadequate during code generation; requests supplemental retrieval |

**Trigger payload:**

```json
{
  "message_type": "retrieval_request",
  "job_id": "<UUID>",
  "query_vector": [0.123, -0.456, ...],
  "concept_types": ["mechanic", "visual_effect", "ui_component", "audio_event"],
  "genre": "platformer",
  "required_concepts": ["concept_uuid_1", "concept_uuid_2"],
  "excluded_concepts": ["concept_uuid_3"],
  "top_k": 20,
  "min_relevance_score": 0.65,
  "allow_partial": true,
  "correlation_id": "<UUID>"
}
```

**Optional fields:**
- `top_k`: default 20; implementer retry requests may increase to 40
- `min_relevance_score`: default 0.65; lower values allow more speculative concepts
- `allow_partial`: if `true`, return results even if `required_concepts` not all available (mark missing ones in output)

---

## 3. Inputs

```typescript
interface RetrievalRequest {
  job_id: UUID;
  query_vector: number[];               // 1536-dim float array (OpenAI text-embedding-3-small format)
  concept_types: ConceptType[];         // Filter to these node types in concept graph
  genre: string;                        // e.g., 'platformer', 'top-down-shooter', 'puzzle'
  required_concepts: ConceptID[];       // Must be included in output regardless of score
  excluded_concepts: ConceptID[];       // Must not appear in output
  top_k?: number;                       // ANN search result count; default 20
  min_relevance_score?: number;         // Score threshold below which concepts are dropped; default 0.65
  allow_partial?: boolean;              // Allow result even if some required_concepts unavailable
}

type ConceptType =
  | 'mechanic'          // Player interaction logic (jump, shoot, dash)
  | 'visual_effect'     // Particle systems, shaders, animations
  | 'ui_component'      // HUD elements, menus, overlays
  | 'audio_event'       // Sound effect triggers and music state machines
  | 'entity_behavior'   // NPC AI, enemy patterns, spawner configs
  | 'scene_structure'   // Scene layout, camera behavior, world bounds
  | 'persistence'       // Save/load systems, leaderboard hooks
  | 'multiplayer'       // Network sync, lobby, matchmaking hooks
  | 'physics_config'    // Gravity, friction, collision groups

type ConceptID = string;  // UUID v4

interface Concept {
  id: ConceptID;
  type: ConceptType;
  name: string;
  description: string;
  quality_score: number;               // 0.0 – 1.0; platform-curated signal
  compatibility_tags: string[];        // e.g., ['phaser3', 'platformer', 'no-multiplayer']
  code_snippet?: string;               // Reference implementation (Phaser3 JS)
  asset_refs: AssetRef[];              // Assets this concept requires
  conflict_with: ConceptID[];          // Concepts this cannot coexist with (from graph edges)
  created_at: string;
  last_updated: string;
}

interface AssetRef {
  concept_id: ConceptID;
  asset_key: string;                   // Phaser asset key
  asset_type: 'image' | 'atlas' | 'audio' | 'tilemap';
  cdn_url: string;                     // Pre-signed Cloudflare R2 URL (expires 1h)
  cdn_url_expires_at: string;          // ISO 8601
  checksum: string;                    // SHA-256
  size_bytes: number;
}

interface Template {
  template_id: string;
  genre: string;
  name: string;
  description: string;
  compatibility_score: number;         // 0.0 – 1.0; computed vs. query_vector
  required_concepts: ConceptID[];      // Concepts this template assumes are present
  excluded_concepts: ConceptID[];      // Concepts this template cannot work with
  file_count: number;
  r2_prefix: string;                   // R2 path prefix for template files
}
```

**Input validation:**
- `query_vector.length` must equal 1536; reject if not
- `concept_types` must contain at least one element; reject if empty
- `required_concepts` and `excluded_concepts` must not overlap; reject if they do
- `top_k` clipped to max 100

---

## 4. Outputs

```typescript
interface RetrievalResult {
  job_id: UUID;
  agent_id: string;
  retrieval_id: UUID;                   // Unique ID for this retrieval invocation
  concepts: Concept[];                  // Selected, conflict-free, relevance-ordered
  templates: Template[];                // Ranked by compatibility_score descending
  assets: AssetRef[];                   // Union of all asset refs from selected concepts
  relevance_scores: number[];           // Parallel array with concepts[]; same index
  missing_required_concepts: ConceptID[]; // required_concepts IDs not found in graph
  retrieval_stats: RetrievalStats;
  created_at: string;                   // ISO 8601
  expires_at: string;                   // ISO 8601 (asset CDN URL expiry minimum)
}

interface RetrievalStats {
  cache_hits: number;                   // Concepts served from Redis concept cache
  api_calls: number;                    // Calls made to concept graph API
  ann_candidates: number;               // Raw ANN results before filtering
  genre_filter_applied: boolean;
  compatibility_check_calls: number;
  conflicts_detected: number;
  conflicts_resolved: number;
  total_duration_ms: number;
  vector_search_duration_ms: number;
  concept_graph_duration_ms: number;
  template_match_duration_ms: number;
  asset_resolution_duration_ms: number;
}
```

**Output publication:**
- NATS: `agents.retrieval-agent.orchestrator.retrieval_result`
- PostgreSQL: `agent_episodes`, `episode_type = 'retrieval_result'`
- Redis cache: concepts cached individually (see §6.1)
- Retrieval result itself cached in Redis for 10 minutes to allow implementer to request supplemental concepts from same retrieval run

---

## 5. Workflow

### 5.1 Initialization

```
1. Consume NATS message; deserialize RetrievalRequest
2. Validate inputs (vector dimension, required/excluded overlap)
   On failure: NACK, publish error to agents.failures
3. Write Redis state:
   key:   agent:{agent_id}:state:{job_id}
   value: { status: 'initializing', started_at: ISO8601, top_k: 20, genre: ... }
   TTL:   86400s
4. Start OpenTelemetry root span:
   name: retrieval-agent.retrieval
   tags: { agent.id, agent.type: 'retrieval', job.id, genre, concept_types: [...] }
5. Initialize working collections:
   gathered_concepts:  Map<ConceptID, Concept>    // dedup-safe by ID
   gathered_templates: Template[]
   cache_hits = 0
   api_calls = 0
```

### 5.2 Step 1: Fetch Required Concepts by ID

```
// Required concepts must be returned regardless of ANN score
// Check Redis cache first, then concept graph API

For each concept_id in required_concepts:
  
  // Redis cache check
  cached = await redis.get(`concept:${concept_id}`)
  If cached:
    gathered_concepts.set(concept_id, JSON.parse(cached))
    cache_hits++
    continue
  
  // Fetch from concept graph API
  response = await GET https://concept-graph.internal/v1/concepts/{concept_id}
    Headers: { Authorization: Bearer ${CONCEPT_GRAPH_API_KEY} }
    Timeout: 5000ms
  
  If response.status === 404:
    missing_required_concepts.push(concept_id)
    If !allow_partial:
      ABORT — emit failure: 'required_concept_not_found'
    continue
  
  concept = response.body as Concept
  
  // Validate concept is not in excluded list
  If excluded_concepts.includes(concept.id):
    ABORT — emit failure: 'required_concept_in_excluded_list' (orchestrator configuration error)
  
  gathered_concepts.set(concept.id, concept)
  api_calls++
  
  // Cache for future lookups
  await redis.set(`concept:${concept.id}`, JSON.stringify(concept), 'EX', 3600)
```

### 5.3 Step 2: Vector ANN Search

```
// POST to concept graph search endpoint
request_body = {
  vector: query_vector,           // 1536-dim float array
  top_k: top_k,                   // default 20
  filters: {
    concept_type: { $in: concept_types },
    id: { $nin: excluded_concepts }
  },
  include_fields: ['id', 'type', 'name', 'description', 'quality_score',
                   'compatibility_tags', 'code_snippet', 'asset_refs',
                   'conflict_with', 'created_at', 'last_updated']
}

ann_start = performance.now()
response = await POST https://concept-graph.internal/v1/concepts/search
  Body: request_body
  Headers: { Authorization: Bearer ${CONCEPT_GRAPH_API_KEY}, Content-Type: application/json }
  Timeout: 10000ms

vector_search_duration_ms = performance.now() - ann_start
api_calls++
ann_results = response.body as { concept: Concept, score: number }[]

// Filter by min_relevance_score
ann_results = ann_results.filter(r => r.score >= min_relevance_score)
ann_candidates = ann_results.length

// Merge into gathered_concepts (required concepts already present — don't overwrite)
For each { concept, score } in ann_results:
  If !gathered_concepts.has(concept.id):
    gathered_concepts.set(concept.id, concept)
    relevance_score_map.set(concept.id, score)
    // Cache individual concept
    If not cached:
      await redis.set(`concept:${concept.id}`, JSON.stringify(concept), 'EX', 3600)
```

### 5.4 Step 3: Genre Filter via Graph Traversal

```
// Fetch genre node from concept graph
genre_response = await GET https://concept-graph.internal/v1/concepts
  Query params: { type: 'Genre', name: genre, limit: 1 }
  Timeout: 5000ms
api_calls++

If genre_response.body.items.length === 0:
  log WARN: `Genre '${genre}' not found in concept graph; skipping genre filter`
  genre_filter_applied = false
Else:
  genre_node = genre_response.body.items[0]
  genre_filter_applied = true
  
  // Traverse COMPOSED_OF edges to get all concepts associated with this genre
  composed_of_response = await GET https://concept-graph.internal/v1/concepts/{genre_node.id}/edges
    Query params: { edge_type: 'COMPOSED_OF', direction: 'outgoing', limit: 100 }
    Timeout: 5000ms
  api_calls++
  
  genre_concept_ids = composed_of_response.body.edges.map(e => e.target_id)
  
  // Boost relevance scores for concepts that appear in genre's COMPOSED_OF edges
  For each concept_id in genre_concept_ids:
    If relevance_score_map.has(concept_id):
      // Apply 10% boost, capped at 1.0
      current_score = relevance_score_map.get(concept_id)
      relevance_score_map.set(concept_id, Math.min(1.0, current_score * 1.1))
    Elif gathered_concepts.has(concept_id):
      // Already fetched as required — assign baseline genre score
      relevance_score_map.set(concept_id, 0.70)
    Else:
      // Genre references a concept not yet fetched — fetch it
      // (but only if within top_k budget)
      If gathered_concepts.size < top_k * 2:
        await fetch_and_cache_concept(concept_id)
```

### 5.5 Step 4: Compatibility Check and Conflict Resolution

```
// Batch compatibility check: send all gathered concept IDs together
all_concept_ids = Array.from(gathered_concepts.keys())

compat_start = performance.now()
compat_response = await POST https://concept-graph.internal/v1/concepts/compose
  Body: { concept_ids: all_concept_ids }
  Headers: { Authorization: Bearer ${CONCEPT_GRAPH_API_KEY} }
  Timeout: 8000ms
api_calls++

conflicts = compat_response.body.conflicts as ConflictPair[]
// ConflictPair: { concept_id_a: string, concept_id_b: string, conflict_reason: string }

conflicts_detected = conflicts.length

// Resolve conflicts: remove lowest quality_score from each conflict pair
For each { concept_id_a, concept_id_b, conflict_reason } in conflicts:
  concept_a = gathered_concepts.get(concept_id_a)
  concept_b = gathered_concepts.get(concept_id_b)
  
  // Required concepts are never removed
  a_is_required = required_concepts.includes(concept_id_a)
  b_is_required = required_concepts.includes(concept_id_b)
  
  If a_is_required AND b_is_required:
    // Conflict between two required concepts — unresolvable
    log ERROR: `Unresolvable conflict between required concepts ${concept_id_a} and ${concept_id_b}`
    emit failure: 'required_concepts_conflict'
    ABORT (orchestrator must resolve at spec level)
  
  Elif a_is_required:
    // Remove B
    gathered_concepts.delete(concept_id_b)
    relevance_score_map.delete(concept_id_b)
    conflicts_resolved++
  
  Elif b_is_required:
    // Remove A
    gathered_concepts.delete(concept_id_a)
    relevance_score_map.delete(concept_id_a)
    conflicts_resolved++
  
  Else:
    // Remove lower quality_score
    loser_id = concept_a.quality_score < concept_b.quality_score ? concept_id_a : concept_id_b
    gathered_concepts.delete(loser_id)
    relevance_score_map.delete(loser_id)
    conflicts_resolved++
    log INFO: `Conflict resolved: removed ${loser_id} (quality: ${loser.quality_score}) vs ${winner_id} (quality: ${winner.quality_score})`

// After conflict resolution, re-check: run a second compose call
// (Conflict resolution may cascade — a removed concept may have been a bridge)
// Only re-check if any conflicts were resolved
If conflicts_resolved > 0:
  final_ids = Array.from(gathered_concepts.keys())
  final_compat = await POST .../v1/concepts/compose { concept_ids: final_ids }
  If final_compat.body.conflicts.length > 0:
    // Run one more resolution pass (max 2 passes total)
    run_conflict_resolution_pass(final_compat.body.conflicts)

compatibility_check_calls = 2 if conflicts_resolved > 0 else 1
```

### 5.6 Step 5: Template Selection

```
// Match genre to template library
template_start = performance.now()

templates_response = await GET https://template-library.internal/v1/templates
  Query params: {
    genre: genre,
    engine: 'phaser3',
    limit: 10,
    sort_by: 'compatibility_score'
  }
  Timeout: 5000ms
api_calls++

raw_templates = templates_response.body.items as Template[]

// Re-rank templates by compatibility with selected concepts
selected_concept_ids = Array.from(gathered_concepts.keys())

For each template in raw_templates:
  // Penalize templates that require excluded concepts
  if template.required_concepts.some(id => excluded_concepts.includes(id)):
    template.compatibility_score *= 0.3
  
  // Penalize templates that conflict with selected concepts
  if template.excluded_concepts.some(id => selected_concept_ids.includes(id)):
    template.compatibility_score *= 0.5
  
  // Boost templates that share required concepts with our selection
  overlap = template.required_concepts.filter(id => selected_concept_ids.includes(id))
  overlap_ratio = overlap.length / template.required_concepts.length
  template.compatibility_score = Math.min(1.0, template.compatibility_score * (1 + overlap_ratio * 0.2))

// Sort descending, take top 3
gathered_templates = raw_templates
  .sort((a, b) => b.compatibility_score - a.compatibility_score)
  .slice(0, 3)

template_match_duration_ms = performance.now() - template_start
```

### 5.7 Step 6: Asset Resolution

```
// Collect all asset refs from selected concepts
asset_start = performance.now()
all_asset_refs: AssetRef[] = []
seen_asset_keys: Set<string> = new Set()

For each concept in gathered_concepts.values():
  For each asset_ref in concept.asset_refs:
    If !seen_asset_keys.has(asset_ref.asset_key):
      // Freshen CDN URL if < 10 minutes remaining before expiry
      expires_at = new Date(asset_ref.cdn_url_expires_at)
      if (expires_at - Date.now()) < 10 * 60 * 1000:
        // Refresh pre-signed URL
        fresh_url = await GET https://asset-service.internal/v1/assets/{asset_ref.asset_key}/url
          Query: { ttl: 3600 }
        asset_ref.cdn_url = fresh_url.url
        asset_ref.cdn_url_expires_at = fresh_url.expires_at
        api_calls++
      
      all_asset_refs.push(asset_ref)
      seen_asset_keys.add(asset_ref.asset_key)

// Cache freshened asset refs
For each asset_ref in all_asset_refs:
  await redis.set(`asset:${asset_ref.asset_key}:url`, asset_ref.cdn_url, 'EX', 3600)

asset_resolution_duration_ms = performance.now() - asset_start
```

### 5.8 Assemble and Publish Result

```
// Sort concepts by relevance score descending
sorted_concepts = Array.from(gathered_concepts.values())
  .sort((a, b) => (relevance_score_map.get(b.id) || 0) - (relevance_score_map.get(a.id) || 0))

sorted_scores = sorted_concepts.map(c => relevance_score_map.get(c.id) || 0)

// Determine CDN URL expiry minimum (the earliest expiry across all assets)
expires_at = all_asset_refs.length > 0
  ? Math.min(...all_asset_refs.map(a => new Date(a.cdn_url_expires_at).getTime()))
  : Date.now() + 3600_000

result = RetrievalResult {
  job_id, agent_id, retrieval_id: uuid(),
  concepts: sorted_concepts,
  templates: gathered_templates,
  assets: all_asset_refs,
  relevance_scores: sorted_scores,
  missing_required_concepts,
  retrieval_stats: { cache_hits, api_calls, ann_candidates, ... },
  created_at: ISO8601,
  expires_at: new Date(expires_at).toISOString()
}

// Cache full result for supplemental requests
await redis.set(
  `retrieval:${job_id}:result`,
  JSON.stringify(result),
  'EX', 600  // 10 minutes
)

// Update Redis state
await redis.json.set(`agent:${agent_id}:state:${job_id}`, '$', { status: 'complete', ... })

// Publish to NATS
await nats.publish('agents.retrieval-agent.orchestrator.retrieval_result', JSON.stringify(result))

// Insert into PostgreSQL
await db.query(INSERT INTO agent_episodes ...)

// End OpenTelemetry span
span.setAttributes({ concepts_returned: sorted_concepts.length, templates_returned: ... })
span.end()
```

---

## 6. Memory Model

### 6.1 Working Memory (Redis)

**Agent state key:**
```
Key:   agent:{agent_id}:state:{job_id}
TTL:   86400s
Type:  Redis JSON
Value:
{
  "status": "queued" | "initializing" | "fetching_required" | "ann_search" | "genre_filter" | "compat_check" | "template_match" | "asset_resolution" | "complete" | "failed",
  "started_at": "ISO8601",
  "updated_at": "ISO8601",
  "genre": "string",
  "top_k": number,
  "cache_hits": number,
  "api_calls": number,
  "concepts_gathered": number,
  "conflicts_resolved": number,
  "retry_count": number
}
```

**Concept cache (shared across all retrieval-agent instances):**
```
Key:   concept:{concept_id}
TTL:   3600s (1 hour)
Type:  String (JSON-serialized Concept)
Note:  Cache invalidated on concept graph update events (subscribed via NATS agents.concept-graph.update)
```

**Asset URL cache:**
```
Key:   asset:{asset_key}:url
TTL:   3600s
Type:  String (CDN URL)
```

**Result cache (for supplemental requests from implementer):**
```
Key:   retrieval:{job_id}:result
TTL:   600s (10 minutes)
Type:  String (JSON-serialized RetrievalResult)
```

### 6.2 Episodic Memory (PostgreSQL)

```sql
INSERT INTO agent_episodes (
  episode_id,          -- retrieval_id UUID
  agent_id,
  job_id,
  episode_type,        -- 'retrieval_result'
  data,                -- JSONB: full RetrievalResult
  genre,               -- denormalized
  concepts_returned,   -- denormalized: integer count
  cache_hit_rate,      -- denormalized: float
  created_at
) VALUES (...);

-- Analytics table for concept popularity
INSERT INTO retrieval_concept_selections (
  retrieval_id,
  concept_id,
  relevance_score,
  job_id,
  genre,
  selected_at
) VALUES (...) ON CONFLICT DO NOTHING;
```

**Concept selection analytics** feed a weekly quality_score update job that boosts concepts frequently selected and succeeding in adversarial testing.

---

## 7. Retry Strategy

| Scenario | Behavior |
|---|---|
| Concept graph API timeout (>10s) | Retry 2× with 2s backoff. After failure: use cached concepts only. If no cache for required concepts: emit failure |
| ANN search API timeout | Retry 2× with 2s backoff. After failure: attempt fallback to keyword search `GET /v1/concepts?keywords={genre}&limit=20` |
| Compatibility check API timeout | Retry 1×. After failure: skip compat check, emit result with `warning: 'compatibility_check_skipped'` in retrieval_stats |
| Template library timeout | Retry 1×. After failure: return empty templates array — implementer falls back to generic template |
| Asset URL refresh failure | Retry 1×. After failure: include asset with expired URL, mark `cdn_url_expires_at` as past, implementer re-fetches |
| Required concept not found | No retry — emit partial result (if `allow_partial: true`) or failure |
| NATS publish failure | Retry 3× with exponential backoff 1s/2s/4s. After failure: write to Redis outbox |
| Full job failure after 3 retries | Publish to `agents.failures`, orchestrator escalates |

**Budget control:** Total API calls are capped at 50 per retrieval request. If budget exceeded, remaining steps use cached data only and the retrieval_stats note `api_budget_exceeded: true`.

---

## 8. Failure Recovery

### 8.1 Cache-First Degradation

If the concept graph API is completely unavailable:
1. Agent serves `required_concepts` from Redis cache (if available)
2. For ANN search, returns cached results from most recent retrieval for same `genre` key: `retrieval:genre:{genre}:latest`
3. Emits result with `retrieval_stats.degraded_mode: true`
4. Logs metric `retrieval_agent_degraded_mode_total` (counter)

### 8.2 Pod Crash Recovery

1. New pod reads Redis state for any `status != 'complete'` job owned by this `agent_id`
2. Checks which step failed (status field indicates step)
3. Result cache may already contain a full result from a prior partial execution — if `retrieval:{job_id}:result` exists in Redis, publish it immediately and complete the job
4. Otherwise, restart from the failed step (required concept fetches already cached)

### 8.3 Full Escalation

```
After 3 failed attempts:
  Publish to agents.failures:
  {
    job_id, agent_id, agent_type: 'retrieval',
    error_type: string,
    required_concepts_missing: string[],
    genre: string,
    api_calls_made: number
  }
  → orchestrator routes to platform.human_review
  → PagerDuty P3 alert
```

---

## 9. Observability Hooks

### 9.1 OpenTelemetry Spans

```
Root: retrieval-agent.retrieval
  Tags: agent.id, agent.type, job.id, genre, top_k, concept_types

  Child: retrieval-agent.fetch_required_concepts
    Tags: count, cache_hits, api_calls

  Child: retrieval-agent.ann_search
    Tags: top_k, candidates_returned, duration_ms, min_score

  Child: retrieval-agent.genre_filter
    Tags: genre, genre_concept_count, applied

  Child: retrieval-agent.compatibility_check
    Tags: concepts_checked, conflicts_found, conflicts_resolved, passes

  Child: retrieval-agent.template_selection
    Tags: candidates, selected, top_score

  Child: retrieval-agent.asset_resolution
    Tags: assets_resolved, urls_refreshed, cache_hits

  Child: retrieval-agent.result_publish
    Tags: concepts_returned, templates_returned, assets_returned
```

### 9.2 Metrics

```
retrieval_agent_request_duration_seconds                   # Histogram
retrieval_agent_concepts_returned{genre}                   # Histogram
retrieval_agent_cache_hit_ratio                            # Gauge (rolling average)
retrieval_agent_api_calls_total{endpoint}                  # Counter
retrieval_agent_conflicts_resolved_total                   # Counter
retrieval_agent_required_concepts_missing_total            # Counter
retrieval_agent_degraded_mode_total                        # Counter
retrieval_agent_active_jobs                                # Gauge
retrieval_agent_ann_candidates{genre}                      # Histogram
retrieval_agent_concept_score_distribution{type}           # Histogram (buckets: 0.5,0.6,0.7,0.8,0.9,1.0)
```

### 9.3 Structured Logs

```json
{
  "ts": "ISO8601",
  "level": "INFO",
  "agent_id": "retrieval-agent-02",
  "job_id": "UUID",
  "event": "ann_search_complete",
  "candidates": 18,
  "after_score_filter": 14,
  "cache_hits": 5,
  "api_calls": 3,
  "duration_ms": 234,
  "trace_id": "string"
}
```

### 9.4 Alerts

```yaml
- alert: RetrievalAgentHighMissRate
  expr: retrieval_agent_required_concepts_missing_total > 5
  for: 5m
  labels: { severity: warning }

- alert: RetrievalAgentDegradedMode
  expr: retrieval_agent_degraded_mode_total > 0
  for: 1m
  labels: { severity: critical }
  annotations:
    summary: "Retrieval agent operating in degraded mode (concept graph unreachable)"
```

---

## 10. Communication Protocol

### 10.1 Inbound Messages

| Subject | Message Type | Action |
|---|---|---|
| `agents.orchestrator.retrieval-agent.retrieval_request` | `retrieval_request` | Begin retrieval |
| `agents.orchestrator.retrieval-agent.cancel` | `cancel` | Abort retrieval, release NATS ack |
| `agents.concept-graph.update` | `concept_updated` | Invalidate Redis concept cache for updated concept_id |

### 10.2 Outbound Messages

| Subject | Message Type | Trigger |
|---|---|---|
| `agents.retrieval-agent.orchestrator.retrieval_result` | `retrieval_result` | Retrieval complete |
| `agents.retrieval-agent.orchestrator.heartbeat` | `heartbeat` | Every 30s |
| `agents.failures` | `failure` | Max retries exceeded |

### 10.3 NATS Configuration

```yaml
subject_prefix:  agents.retrieval-agent
stream:          AGENT_TASKS
consumer_name:   retrieval-agent-consumer
ack_policy:      explicit
ack_wait:        30s
max_deliver:     4
max_ack_pending: 10
filter_subject:  agents.orchestrator.retrieval-agent.*
```

---

## 11. Dependency Map

### 11.1 Runtime Dependencies

| Dependency | Usage | Failure Impact |
|---|---|---|
| NATS JetStream | Message broker | **Critical** |
| Redis | Concept cache, result cache, state | **High** (degrades to cache-miss only mode) |
| Concept Graph API (`concept-graph.internal`) | ANN search, required concept fetch, compat check | **High** (degraded mode fallback) |
| Template Library API (`template-library.internal`) | Template selection | **Medium** (returns empty templates) |
| Asset Service (`asset-service.internal`) | CDN URL refresh | **Low** (expired URLs included as warning) |
| PostgreSQL | Episodic memory | **Low** (async, non-blocking) |
| OpenTelemetry | Observability | **Low** |

### 11.2 Upstream Agents

| Agent | Provides |
|---|---|
| `spec-interpreter-agent` | `query_vector`, `genre`, `required_concepts` |
| `orchestrator` | Routes retrieval requests |

### 11.3 Downstream Agents

| Agent | Consumes |
|---|---|
| `implementer-agent` | `concepts`, `templates`, `assets` — primary consumer |
| `orchestrator` | Receives retrieval result for routing |

### 11.4 Infrastructure Requirements

| Resource | Specification |
|---|---|
| CPU | 0.5 vCPU per instance (I/O-bound; low compute) |
| Memory | 512 MB RAM per instance |
| Max concurrent | 10 |
| Kubernetes namespace | `ai-agents` |
| Network | Internal cluster DNS access to `concept-graph.internal`, `template-library.internal`, `asset-service.internal`; outbound NATS |
