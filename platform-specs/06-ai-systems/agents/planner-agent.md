# Planner Agent — Engineering Specification

**Agent ID:** `planner-agent`  
**Version:** 1.0.0  
**Classification:** LLM-Backed Specialist Agent  
**Owner:** Platform Infra — AI Systems Team  
**Last Updated:** 2026-05-20

---

## 1. Purpose

The Planner Agent converts a free-text user prompt into a fully structured, validated `GameSpec` JSON object. It acts as the game design architect of the pipeline: all downstream agents (implementer, retrieval, critic) operate from the GameSpec it produces. Its responsibilities are:

- Accept a planning request from the Orchestrator, including the user's prompt, constraints, and personalization history.
- Construct a prompt for Gemini 1.5 Pro using 5-shot examples calibrated to the detected genre.
- Invoke the LLM with structured output mode to guarantee a valid JSON response.
- Validate the resulting GameSpec against the canonical JSON schema.
- Attach per-mechanic and overall confidence scores derived from the model's output logprobs.
- Emit the validated GameSpec (with confidence metadata) back to the Orchestrator.
- If the LLM produces an invalid schema, retry once with the validation error appended.

The Planner Agent does not execute code, access the file system, or modify any game assets. It is a pure LLM-intermediation layer.

---

## 2. Trigger Conditions

| Trigger | Source | Mechanism |
|---|---|---|
| New planning request | Orchestrator Agent | NATS message on `agents.orchestrator.planner.plan_request` |
| LLM validation retry | Internal (self-trigger) | Re-invokes LLM call with error context appended; no new NATS message |

**Consumer group:** `planner-consumers` on NATS stream `AGENT_CMDS`, subject filter `agents.orchestrator.planner.plan_request`.  
**Concurrency model:** Each message is processed by exactly one Planner Agent instance. Multiple replicas may share the consumer group; NATS delivers each message to one consumer.  
**Pre-condition:** The agent checks that `job:{job_id}:planner:output` does not already exist in Redis before beginning (idempotency guard). If it exists and status is `success`, publish the stored output to the reply subject and ACK immediately.

---

## 3. Inputs

### NATS Message Payload: `PlannerRequest`

```typescript
interface PlannerRequest {
  job_id:   string;     // UUID v4
  prompt:   string;     // 1–2000 chars, user's game description
  constraints: {
    max_scenes:       number;    // Maximum allowed scene count, default 10
    genres_allowed:   string[];  // Whitelist of genre strings; empty = all allowed
    features_disabled: string[]; // Feature flag names to exclude (e.g., 'multiplayer', 'procedural_generation')
  };
  user_history_summary: {
    preferred_genres:  string[];     // Top genres from past jobs
    recent_concepts:   ConceptID[];  // Concept IDs used in last 5 jobs
    skill_level:       'beginner' | 'intermediate' | 'expert';
  };
}
```

### Derived Inputs (fetched by the agent)

- **5-shot examples** (from local file system or Redis cache `planner:shot_examples:{genre}`): loaded at startup, refreshed every 5 minutes if `SHOTS_HOT_RELOAD=true`.
- **GameSpec JSON schema** (from `planner:gamspec_schema` Redis key or bundled file): the canonical schema used for structured output and post-LLM validation.
- **Constraint enforcement rules** (from `planner:constraint_rules` Redis key): maps feature flag names to GameSpec field suppressions.

### Input Validation

1. `job_id`: Must parse as UUID v4.
2. `prompt`: Length 1–2000; reject if empty.
3. `constraints.max_scenes`: Integer ≥ 1, ≤ 50.
4. `constraints.genres_allowed`: Each element ≤ 64 chars, known genre strings (validated against a platform enum). Unknown genres logged as warning; unknown items are filtered out.
5. `user_history_summary.skill_level`: Must be one of the three enum values; default to `'intermediate'` if missing.

---

## 4. Outputs

### Reply Message: `PlannerReply`

Published to reply subject `job.{job_id}.planner.done`:

```typescript
interface PlannerReply {
  job_id:      string;
  status:      'success' | 'failure';
  game_spec:   GameSpec | null;         // null on failure
  confidence:  ConfidenceReport | null;
  llm_metadata: LLMMetadata | null;
  error?:      PlannerError;
}

interface ConfidenceReport {
  overall:      number;         // Float 0–1: mean of per-mechanic scores
  per_mechanic: Record<string, number>;  // mechanic_name → confidence 0–1
}

interface LLMMetadata {
  model:           string;    // 'gemini-1.5-pro'
  prompt_tokens:   number;
  output_tokens:   number;
  latency_ms:      number;
  attempts:        number;    // 1 or 2 (if validation retry occurred)
  finish_reason:   string;    // 'stop' | 'max_tokens' | 'error'
}

interface PlannerError {
  code:     'schema_validation_failed' | 'llm_timeout' | 'llm_error' | 'input_invalid';
  message:  string;
  details?: object;
}
```

### Redis Storage

On success, the agent writes:

```
SET job:{job_id}:planner:output <PlannerReply JSON> EX 86400
SET job:{job_id}:planner:status "success" EX 86400
```

On failure:

```
SET job:{job_id}:planner:status "failed" EX 86400
SET job:{job_id}:planner:error <PlannerError JSON> EX 86400
```

### PostgreSQL Episode Insert

At completion (success or failure), insert one row into `agent_episodes` with:

```json
{
  "agent_id": "planner-agent",
  "agent_type": "llm-specialist",
  "job_id": "...",
  "input_summary": {
    "prompt_length": 120,
    "genre_hint": "platformer",
    "skill_level": "intermediate",
    "constraints_active": ["max_scenes=5"]
  },
  "output_summary": {
    "overall_confidence": 0.87,
    "mechanic_count": 4,
    "scene_count": 3,
    "llm_attempts": 1
  },
  "status": "success",
  "duration_ms": 3420
}
```

---

## 5. Workflow

### 5.1 Prompt Construction

```
1. Detect genre hint from prompt:
   a. Run lightweight keyword classification (local: trie over [platformer, shooter, puzzle, RPG, strategy])
   b. If no match: default to 'general'
   c. Store detected genre in working context

2. Select 5-shot examples:
   a. Load example for detected genre (primary)
   b. Fill remaining 4 slots from the other genres in fixed order: platformer, shooter, puzzle, RPG, strategy
   c. If detected genre is 'general': use all 5 in canonical order

3. Apply user history personalization:
   a. skill_level == 'beginner':  append to system prompt: 'Keep mechanics simple. Max 2 active mechanics.'
   b. skill_level == 'expert':    append: 'You may include advanced mechanics such as procedural generation, networked multiplayer, and physics simulations.'
   c. preferred_genres: append: 'The player tends to enjoy: {genres}. Lean toward these if the prompt is ambiguous.'

4. Apply constraints:
   a. features_disabled: convert each to a GameSpec field suppression instruction:
      e.g., features_disabled=['multiplayer'] → append: 'multiplayer_config MUST be null.'
   b. max_scenes: append: 'scenes array MUST NOT exceed {max_scenes} items.'

5. Assemble final prompt:
   a. System message:  'You are a game design architect. Given a player's prompt and their history, produce a complete GameSpec JSON object. Follow the JSON schema exactly. Populate confidence scores for each mechanic based on how clearly the player's intent maps to the mechanic.'
   b. Few-shot block:  5 user/assistant example pairs (user = prompt, assistant = GameSpec JSON)
   c. User message:   'Prompt: {prompt}\n\nConstraints:\n{constraint_block}\n\nPlayer history:\n{history_block}\n\nGenerate the GameSpec JSON:'
```

### 5.2 LLM Invocation

```
Model:        gemini-1.5-pro
Temperature:  0.3
Top-P:        0.95
Max tokens:   4000 (output), 8000 (input)
Response format: application/json (Gemini structured output mode)
Schema:       GameSpec JSON schema (passed as response_schema)

Call sequence:
1. client.generateContent({
     model: 'gemini-1.5-pro',
     generationConfig: {
       temperature: 0.3,
       topP: 0.95,
       maxOutputTokens: 4000,
       responseMimeType: 'application/json',
       responseSchema: GAME_SPEC_SCHEMA
     },
     contents: [{role:'user', parts:[{text: assembled_prompt}]}],
     systemInstruction: {parts:[{text: system_message}]}
   })
2. Parse response.candidates[0].content.parts[0].text as JSON
3. Extract logprobs if available (candidateLogprobs) for confidence scoring
```

**Timeout:** 15 seconds for the LLM HTTP call (separate from the NATS step timeout of 10s — the step timeout governs the entire agent execution including prompt construction and validation).

### 5.3 Confidence Score Derivation

```
If logprobs available:
  For each mechanic in game_spec.mechanics[]:
    mechanic_name = mechanic.name
    token_start, token_end = find token range in output for this mechanic's name field
    avg_logprob = mean(logprobs[token_start:token_end])
    confidence = sigmoid(avg_logprob * 5)  // map [-∞, 0] → [0, 1]
    per_mechanic[mechanic_name] = confidence
  overall = mean(per_mechanic.values())

If logprobs NOT available (model doesn't expose them):
  Fallback: confidence = 1.0 - (output_tokens / 4000) * 0.3
  // Heuristic: longer outputs with more hedging language → lower confidence
  per_mechanic = {mechanic.name: overall for each mechanic}
```

### 5.4 Schema Validation

```
1. Load canonical GameSpec JSON schema from:
   a. Redis key: planner:gamespec_schema (hot cache, refreshed every 5 min)
   b. Fallback: bundled file at /app/schemas/game_spec.json

2. Run JSON Schema validation (Ajv library, draft-2020-12):
   validator.validate(GAME_SPEC_SCHEMA, parsed_game_spec)

3. If valid:
   → Proceed to output construction

4. If invalid:
   a. Extract validation errors: [{instancePath, message, params}]
   b. Construct error summary string: 'Schema validation failed:\n' + errors.join('\n')
   c. If this is attempt 1:
      - Append error summary to user message: '...Your previous response had the following errors:\n{error_summary}\n\nPlease correct them and output valid JSON:'
      - Re-invoke LLM (step 5.2) — this is attempt 2
   d. If this is attempt 2:
      - Return PlannerError{code:'schema_validation_failed', ...}
      - Emit failure event to agents.failures
```

### 5.5 Constraint Enforcement (Post-Validation)

After LLM produces a valid schema:

```
1. Enforce max_scenes: if game_spec.scenes.length > constraints.max_scenes:
   Truncate scenes to first max_scenes items; log warning.
2. Enforce features_disabled: for each disabled feature:
   Set corresponding GameSpec field to null/false/empty per constraint rules table.
3. Enforce genres_allowed: if game_spec.genre NOT IN genres_allowed (and genres_allowed non-empty):
   Return error: genre_not_allowed. Do NOT silently change genre — reject and let orchestrator decide.
```

---

## 6. Memory Model

### Working Memory (Redis)

| Key Pattern | Type | TTL | Purpose |
|---|---|---|---|
| `job:{job_id}:planner:output` | JSON string | 24h | Final PlannerReply for idempotency |
| `job:{job_id}:planner:status` | String | 24h | `'success'` or `'failed'` |
| `job:{job_id}:planner:error` | JSON string | 24h | Error detail on failure |
| `planner:gamespec_schema` | JSON string | 5min | Hot-cached schema definition |
| `planner:shot_examples:{genre}` | JSON string | 5min | Hot-cached 5-shot examples per genre |
| `planner:constraint_rules` | JSON string | 5min | Feature flag → GameSpec field mapping |

### Agent State (In-Process)

The planner holds no persistent in-process state across invocations. All state is stored in Redis. The agent is horizontally stateless — any replica can handle any request.

### Episodic Memory (PostgreSQL)

Episode rows written to `agent_episodes` table (see Section 4 for schema).  
Used by the Orchestrator to retrieve `user_history_summary` for future planner invocations:

```sql
SELECT
  ARRAY_AGG(DISTINCT output_summary->>'genre' ORDER BY started_at DESC) FILTER (WHERE status='success') AS preferred_genres,
  ARRAY_AGG(DISTINCT jsonb_array_elements_text(output_summary->'recent_concepts')) AS recent_concepts,
  MODE() WITHIN GROUP (ORDER BY input_summary->>'skill_level') AS skill_level
FROM agent_episodes
WHERE agent_id = 'planner-agent'
  AND user_id = $1
  AND started_at > NOW() - INTERVAL '30 days'
LIMIT 1;
```

---

## 7. Retry Strategy

### LLM Schema Validation Retry

- **Condition:** Gemini returns a response that fails JSON schema validation.
- **Max retries:** 1 (attempt 1 = initial call; attempt 2 = retry with error appended).
- **Backoff:** None (immediate — the error context is appended inline to the prompt).
- **Exhaustion action:** Emit `PlannerError{code:'schema_validation_failed'}` and fail the step.

### LLM Timeout Retry

- **Condition:** Gemini HTTP call exceeds 15s.
- **Max retries:** 1 (total 2 attempts).
- **Backoff:** 500ms before retry.
- **Exhaustion action:** Emit `PlannerError{code:'llm_timeout'}`, publish to `agents.failures`.

### NATS Delivery Retry (Orchestrator-side)

- The NATS JetStream consumer is configured with `MaxDeliver: 3` and `AckWait: 30s`.
- If the planner agent crashes mid-execution, NATS redelivers to another consumer after 30s.
- The redelivered message hits the idempotency guard: if Redis shows `planner:status=success`, the agent replies with cached output immediately.

### No Retry Conditions

- `input_invalid`: Do not retry — return error immediately.
- `genre_not_allowed`: Do not retry — constraint violation, return error.

---

## 8. Failure Recovery

### Agent Crash Mid-LLM-Call

- If the agent process crashes after LLM call but before Redis write: the NATS message is redelivered (AckWait=30s). The new handler re-invokes the LLM (idempotency key check shows no stored output).
- Duplicate LLM calls are acceptable (LLM is stateless).

### Gemini API Unavailability

- HTTP 429 (rate limit): Retry after `Retry-After` header value (or 5s default), up to 2 additional attempts.
- HTTP 503 (service unavailable): Retry with exponential backoff 1s, 4s.
- HTTP 5xx (other): Retry once after 2s.
- Connection refused / DNS failure: Treat as infrastructure failure, emit to `platform.human_review`.

### Redis Write Failure After LLM Success

- If LLM returns a valid GameSpec but Redis `SET` fails:
  1. Publish the reply directly to the NATS reply subject (so the orchestrator gets the result).
  2. Log a structured warning: `{event:'redis_write_failed', job_id, step:'planner'}`.
  3. Do NOT NATS-ACK the message (leave unacked) — this causes redelivery, but the idempotency guard will fail (no Redis record), triggering a second LLM call.
  4. This is an acceptable trade-off: at-least-once delivery preferred over silently losing results.

### Schema Hot-Cache Miss

- If Redis key `planner:gamespec_schema` is missing (TTL expired, Redis flap):
  - Fall back to bundled file `/app/schemas/game_spec.json`.
  - Asynchronously attempt to re-populate the Redis key.
  - Log warning; do not block the LLM call.

---

## 9. Observability Hooks

### OpenTelemetry Spans

```
Span: planner.plan_request
  Parent: orchestrator.step.planner (trace context propagated via NATS headers)
  Tags:
    agent.id              = 'planner-agent'
    agent.type            = 'llm-specialist'
    job.id                = {job_id}
    step.name             = 'planner'
    llm.model             = 'gemini-1.5-pro'
    llm.temperature       = 0.3
    llm.prompt_tokens     = {n}
    llm.output_tokens     = {n}
    llm.attempts          = {1 or 2}
    game.genre_detected   = {genre}
    game.mechanic_count   = {n}
    confidence.overall    = {float}

  Child spans:
    planner.prompt_construction (tags: shot_count=5, history_applied=true)
    planner.llm_call (tags: attempt=1|2, latency_ms)
    planner.schema_validation (tags: valid=true|false, error_count=n)
    planner.redis_write (tags: key, success=true|false)
```

### Metrics

| Metric | Type | Labels | Description |
|---|---|---|---|
| `planner_requests_total` | Counter | `status`, `llm_attempts` | Total planning requests |
| `planner_llm_duration_ms` | Histogram | `attempt` | Gemini call latency |
| `planner_confidence_score` | Histogram | — | Distribution of overall confidence |
| `planner_schema_validation_failures_total` | Counter | — | Schema failures before retry |
| `planner_token_usage_total` | Counter | `type` (prompt/output) | LLM token consumption |

### Structured Logs

```json
{
  "level": "info",
  "agent": "planner-agent",
  "job_id": "...",
  "event": "llm_call_complete",
  "attempt": 1,
  "prompt_tokens": 5120,
  "output_tokens": 1200,
  "latency_ms": 3100,
  "genre_detected": "platformer",
  "schema_valid": true,
  "confidence_overall": 0.87,
  "trace_id": "...",
  "span_id": "...",
  "timestamp": "2026-05-20T16:00:00.000Z"
}
```

---

## 10. Communication Protocol

### Inbound

| Subject | Stream | Consumer Group | Payload |
|---|---|---|---|
| `agents.orchestrator.planner.plan_request` | `AGENT_CMDS` | `planner-consumers` | `NatsEnvelope<PlannerRequest>` |

### Outbound

| Subject | Type | Payload |
|---|---|---|
| `job.{job_id}.planner.done` | NATS reply (ephemeral) | `NatsEnvelope<PlannerReply>` |
| `agents.failures` | NATS publish (stream: `FAILURES`) | `NatsEnvelope<FailureEvent>` |

### Message Envelope

All messages use the standard platform `NatsEnvelope<T>` wrapper (see `orchestrator-agent.md`, Section 10). Trace context (`traceparent`, `tracestate`) is propagated from inbound to outbound messages to maintain distributed trace continuity.

### Gemini API Communication

- **Endpoint:** `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-pro:generateContent`
- **Auth:** API key via `Authorization: Bearer {GEMINI_API_KEY}` header
- **Protocol:** HTTPS/2, keep-alive connection pool (pool size: 10)
- **Retry transport:** Axios with `axios-retry` interceptor (3 retries, exponential backoff)

---

## 11. Dependency Map

### Runtime Dependencies

| Dependency | Type | Purpose | Failure Impact |
|---|---|---|---|
| NATS JetStream | Message broker | Receive plan requests, send replies | Critical — agent cannot operate |
| Redis (Sentinel) | Working memory | Idempotency, output caching, schema/shot cache | Degraded — schema falls back to file; output may be lost on crash |
| PostgreSQL | Episodic memory | User history read (pre-call), episode write (post-call) | Degraded — planning proceeds without history context |
| Gemini 1.5 Pro API | External LLM | Core planning intelligence | Critical — agent cannot produce output |
| OpenTelemetry Collector | Observability | Trace export | Non-critical |
| Bundled schema file `/app/schemas/game_spec.json` | Local file | Schema validation fallback | Non-critical (Redis primary) |
| Bundled shot examples `/app/shots/{genre}.json` | Local file | Few-shot examples fallback | Non-critical (Redis primary) |

### Configuration

| Config Key | Source | Default | Description |
|---|---|---|---|
| `GEMINI_API_KEY` | Secret (K8s secret) | — | Gemini authentication |
| `GEMINI_MODEL` | Env var | `gemini-1.5-pro` | Model name (allows swap) |
| `LLM_TEMPERATURE` | Env var | `0.3` | Generation temperature |
| `LLM_TIMEOUT_MS` | Env var | `15000` | Per-call Gemini timeout |
| `SHOTS_HOT_RELOAD` | Env var | `true` | Enable 5-min shot cache refresh |
| `REDIS_SENTINEL_URLS` | Env var | — | Redis Sentinel endpoints |
| `NATS_URL` | Env var | — | NATS connection string |
| `POSTGRES_DSN` | Env var | — | PostgreSQL DSN |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Env var | — | Telemetry collector |

### Upstream Agents

- **Orchestrator Agent:** Sole caller. Provides all inputs.

### Downstream Agents

- **None.** The Planner is a leaf agent on the input side — it calls only external APIs (Gemini), not other platform agents.

### Scaling Notes

- Stateless: any number of replicas can serve concurrently (NATS consumer group distributes work).
- Gemini API rate limit: 1000 RPM per API key. At 5 concurrent orchestrators with up to 2 LLM attempts each, max sustained throughput ≈ 300 jobs/min (well within limits).
- Recommend 3–5 Kubernetes replicas with HPA on `planner_requests_total` rate.
