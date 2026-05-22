# Orchestrator Agent — Engineering Specification

**Agent ID:** `orchestrator-agent`  
**Version:** 1.0.0  
**Classification:** Control-Plane Agent  
**Owner:** Platform Infra — AI Systems Team  
**Last Updated:** 2026-05-20

---

## 1. Purpose

The Orchestrator Agent is the central execution controller for every `GameGenerationJob`. It owns the lifecycle of the directed acyclic graph (DAG) that coordinates all downstream specialist agents (planner, implementer, retrieval, tester, critic, deployment, security). Its responsibilities are:

- Accept inbound job requests, validate them, and allocate job-scoped resources.
- Construct and validate the static DAG definition for the job.
- Dispatch work to specialist agents via NATS JetStream, enforcing per-step timeouts.
- Fan out to parallel branches and fan in results with consistency guarantees.
- Manage critic-triggered retry loops for the implementer (up to 2 re-runs).
- Track DAG progress in Redis and persist final episode state to PostgreSQL.
- Emit structured observability events at every DAG transition.
- Apply admission control: at most 5 concurrent orchestrator instances across the cluster.

The Orchestrator does not perform any game logic itself. It is a pure control-flow engine whose correctness determines the reliability of the entire generation pipeline.

---

## 2. Trigger Conditions

The agent is activated under the following conditions:

| Trigger | Source | Mechanism |
|---|---|---|
| New job submission | API Gateway | NATS publish to `agents.gateway.orchestrator.job_submitted` |
| Job priority escalation | User action / SLO watchdog | NATS publish to `agents.platform.orchestrator.job_escalated` |
| Orchestrator crash recovery | Kubernetes pod restart | On startup, scan Redis for keys matching `job:*:state` with status `in_progress`, resume each |
| Manual retry (admin) | Admin console | NATS publish to `agents.admin.orchestrator.force_retry` with existing `job_id` |

**Admission gate:** Before accepting a new trigger, the agent checks the `platform:orchestrator:active_count` Redis counter (atomic INCR / DECR). If count ≥ 5, publish a `job_queued` event to `agents.orchestrator.gateway.job_queued` and return. The API Gateway maintains a durable NATS JetStream queue (`JOBS_QUEUE` stream, subject `jobs.pending.*`, work-queue retention policy) from which the orchestrator re-pulls when a slot opens.

---

## 3. Inputs

### Primary Input: `GameGenerationJob`

```typescript
interface GameGenerationJob {
  job_id:     string;          // UUID v4, globally unique
  prompt:     string;          // 1–2000 UTF-8 characters; whitespace-stripped
  concepts:   ConceptID[];     // 0–10 opaque string identifiers referencing the concept library
  priority:   'low' | 'normal' | 'high' | 'critical';
  user_id:    string;          // UUID v4 of the authenticated user
  timeout_ms: number;          // Default: 60000; range [10000, 300000]
  created_at: string;          // ISO-8601 timestamp set by API Gateway
  idempotency_key: string;     // SHA-256(user_id + prompt + created_at), checked for dedup
}
```

### Input Validation Rules

1. `job_id`: Must parse as UUID v4. Reject if already present in `job:{job_id}:state` Redis key (idempotency — return existing state).
2. `prompt`: Length 1–2000 after trimming. Reject empty strings. Reject if `idempotency_key` matches an existing job completed within 60s (anti-spam).
3. `concepts`: Array length 0–10. Each element must be a non-empty string ≤ 128 chars.
4. `priority`: Must be one of the four enum values (case-sensitive).
5. `timeout_ms`: Clamp to [10000, 300000] silently; do not reject — log a warning if clamped.
6. `user_id`: Must parse as UUID v4.

Validation failures emit `agents.orchestrator.gateway.job_rejected` with a structured `ValidationError[]` payload.

---

## 4. Outputs

### Per-step Outputs (emitted in real-time to the event bus)

Each DAG step completion is published to `agents.orchestrator.{user_id}.step_complete`:

```typescript
interface StepCompleteEvent {
  job_id:    string;
  step_name: string;       // e.g., 'planner', 'implementer', 'tester'
  status:    'success' | 'failure' | 'timeout';
  duration_ms: number;
  output_ref:  string;    // Redis key where step output is stored
  timestamp:   string;    // ISO-8601
}
```

### Final Output: `JobCompletionEvent`

Published to `agents.orchestrator.{user_id}.job_complete`:

```typescript
interface JobCompletionEvent {
  job_id:            string;
  status:            'success' | 'failed' | 'timed_out' | 'cancelled';
  game_bundle_url:   string | null;     // null on failure
  critic_report:     CriticReport | null;
  test_report:       TestReport | null;
  total_duration_ms: number;
  dag_execution_log: DagStepLog[];      // ordered list of all step attempts
  error?:            OrchestratorError;
}

interface DagStepLog {
  step_name:   string;
  attempt:     number;     // 1-based
  status:      'success' | 'failure' | 'timeout' | 'skipped';
  started_at:  string;
  ended_at:    string;
  agent_id:    string;     // which agent instance handled this step
  span_id:     string;     // OpenTelemetry span ID for correlation
}
```

### Redis State (live job snapshot)

Key: `job:{job_id}:state` (TTL: 24h, refreshed on each write)

```json
{
  "job_id": "...",
  "status": "in_progress",
  "dag_cursor": "tester",
  "step_states": {
    "planner":     {"status": "success", "output_ref": "job:{id}:planner:output"},
    "implementer": {"status": "success", "attempt": 1, "output_ref": "..."},
    "retrieval":   {"status": "success", "output_ref": "..."},
    "tester":      {"status": "in_progress", "started_at": "..."}
  },
  "critic_retry_count": 0,
  "allocated_at": "...",
  "last_updated": "..."
}
```

---

## 5. Workflow

### 5.1 Startup & Resource Allocation

```
1. Receive GameGenerationJob from NATS consumer group `orchestrator-consumers`
2. Validate inputs (Section 3)
3. Check idempotency: GET job:{job_id}:state → if exists, return current state and ACK
4. Acquire admission slot: INCR platform:orchestrator:active_count
   → if result > 5: DECR and re-publish to NATS JOBS_QUEUE with NACK (re-queue)
5. Create job context:
   SET job:{job_id}:state {status:'initializing', ...} EX 86400
   SET job:{job_id}:meta {user_id, priority, timeout_ms, created_at} EX 86400
6. Start root OpenTelemetry span: name='orchestrator.job', tags={job.id, user.id, priority}
7. Emit job_started event to agents.orchestrator.{user_id}.job_started
```

### 5.2 DAG Execution

The DAG is executed in the following phases:

#### Phase 1 — Step 1: Planner Agent (timeout: 10s)

```
1. Build PlannerRequest from job inputs + user_history_summary (fetched from PostgreSQL)
2. Publish to agents.orchestrator.planner.plan_request (NATS, per-subject stream)
3. Subscribe to reply: job.{job_id}.planner.done (NATS request-reply, timeout=10s)
4. On success:
   - Validate GameSpec (JSON schema check)
   - Store at job:{job_id}:planner:output (Redis, EX 86400)
   - Update dag_cursor → 'planner_done'
5. On timeout/failure → Retry logic (Section 7)
```

#### Phase 2 — Steps 2a & 2b: Implementer + Retrieval (parallel, timeout: 20s / 5s)

```
1. Fan-out: publish simultaneously to:
   - agents.orchestrator.implementer.implement_request (reply: job.{job_id}.implementer.done)
   - agents.orchestrator.retrieval.retrieve_request    (reply: job.{job_id}.retrieval.done)
2. Await both replies via concurrent NATS subscriptions:
   - Use a WaitGroup / Promise.all equivalent with independent per-subject timeouts
   - implementer_result: wait up to 20s
   - retrieval_result:   wait up to 5s
3. If retrieval completes before implementer:
   - Store at job:{job_id}:retrieval:output
   - If implementer is still running: forward retrieval results as a NATS update to
     agents.orchestrator.implementer.context_update (implementer MAY use them)
4. Both results collected (or retrieval timed out — treat as empty ConceptFragments[]):
   - Store implementer output at job:{job_id}:implementer:output
   - Update dag_cursor → 'implementer_done'
```

#### Phase 3 — Step 3: Tester Agent (timeout: 30s)

```
1. Build TestRequest from implementer output (game_bundle_url) + test_config defaults
2. Publish to agents.orchestrator.tester.test_request (reply: job.{job_id}.tester.done)
3. Await reply up to 30s
4. Store TestReport at job:{job_id}:tester:output
5. Update dag_cursor → 'tester_done'
```

#### Phase 4 — Step 4: Critic Agent (timeout: 15s)

```
1. Build CriticRequest from:
   - game_bundle (from implementer output)
   - screenshot_url (from tester output)
   - test_report   (from tester output)
   - game_spec     (from planner output)
2. Publish to agents.orchestrator.critic.critique_request (reply: job.{job_id}.critic.done)
3. Await reply up to 15s
4. Store CriticReport at job:{job_id}:critic:output
5. Evaluate: CriticReport.pass == true → Phase 5a; false → Phase 5b
```

#### Phase 5a — Deployment + Security (parallel, on PASS)

```
1. Fan-out simultaneously:
   - agents.orchestrator.deployment.deploy_request  (reply: job.{job_id}.deployment.done, timeout=20s)
   - agents.orchestrator.security.scan_request      (reply: job.{job_id}.security.done,   timeout=10s)
2. Await both with independent timeouts
3. Security failure (scan found critical issues): block deployment, emit job_blocked,
   escalate to platform.human_review
4. Deployment success: extract game_bundle_url from deployment reply
5. Finalize job: status='success', emit JobCompletionEvent
```

#### Phase 5b — Implementer Retry (on FAIL, max 2 retries)

```
1. Increment job:{job_id}:state.critic_retry_count
2. If critic_retry_count > 2:
   → Fail job: status='failed', reason='max_critic_retries_exceeded'
   → Escalate to platform.human_review
3. Build retry ImplementRequest with:
   - original game_spec
   - improvement_hints from CriticReport
   - retry_context: {attempt: critic_retry_count, previous_errors: [...]}
4. Publish to agents.orchestrator.implementer.implement_request
5. Resume from Phase 3 (re-run tester → re-run critic)
```

### 5.3 Timeout Handling

The orchestrator tracks a job-level deadline:

```
job_deadline = job.created_at + job.timeout_ms
```

Before dispatching each step, check: `now() >= job_deadline`. If so, cancel all pending NATS subscriptions, mark job as `timed_out`, DECR admission counter, emit event.

---

## 6. Memory Model

### Working Memory (Redis)

| Key Pattern | Type | TTL | Purpose |
|---|---|---|---|
| `job:{job_id}:state` | JSON string | 24h (refreshed on write) | Live DAG execution state |
| `job:{job_id}:meta` | JSON string | 24h | Immutable job metadata |
| `job:{job_id}:{step}:output` | JSON string | 24h | Per-step output payloads |
| `platform:orchestrator:active_count` | Integer | No TTL | Admission control counter |
| `platform:orchestrator:job_index` | Sorted set (score=created_at) | No TTL | Active job lookup by time |

All Redis writes use `SET ... EX 86400 XX` (update existing) or `SET ... EX 86400 NX` (create only) to avoid race conditions. Atomic multi-key operations use Lua scripts or Redis pipelines.

### Episodic Memory (PostgreSQL)

Table: `agent_episodes`

```sql
INSERT INTO agent_episodes (
  episode_id,       -- UUID, new per job
  agent_id,         -- 'orchestrator-agent'
  agent_type,       -- 'control-plane'
  job_id,
  user_id,
  started_at,
  ended_at,
  status,           -- 'success' | 'failed' | 'timed_out'
  dag_log,          -- JSONB: DagStepLog[]
  input_summary,    -- JSONB: {prompt_length, concept_count, priority}
  output_summary,   -- JSONB: {game_bundle_url, mean_critic_score, test_passed}
  critic_retries,
  total_duration_ms
) VALUES (...);
```

This record is inserted at job completion (success or failure). It feeds the user history retrieval that enriches subsequent planner invocations.

---

## 7. Retry Strategy

### Per-Step Retry (transient failures)

| Step | Max Retries | Backoff | On Exhaustion |
|---|---|---|---|
| planner | 2 | exponential: 500ms, 2s | Fail job, escalate |
| implementer (transient) | 2 | 1s, 4s | Fail job, escalate |
| retrieval | 1 | 500ms | Continue with empty fragments |
| tester | 2 | 2s, 8s | Fail job (cannot test) |
| critic | 2 | 500ms, 2s | Fail job, escalate |
| deployment | 3 | 1s, 4s, 16s | Fail job, escalate |
| security | 2 | 1s, 4s | Escalate, block deployment |

### Critic-Triggered Implementer Retry (quality loop)

- Maximum 2 quality-loop retries (not counted against transient retry budget).
- Each retry receives `improvement_hints[]` from the CriticReport.
- Retry attempt number is appended to the implementer's NATS message as `retry_context.attempt`.

### Timeout Retry Policy

- Step timeouts are treated as transient failures and consume the per-step retry budget.
- The retry uses the same timeout value (not extended).
- Exception: if job-level deadline would be exceeded by retry, skip retry and fail the step immediately.

---

## 8. Failure Recovery

### Pod Crash Recovery

On orchestrator pod startup:

```
1. Scan Redis: SCAN 0 MATCH job:*:state COUNT 100
2. For each key, GET and deserialize
3. Filter: status == 'in_progress' AND last_updated < now() - 30s (stale)
4. For each stale job:
   a. Re-acquire admission slot (INCR active_count, enforce ≤5)
   b. Resume from dag_cursor (re-dispatch the in-progress step)
   c. Log recovery event to OpenTelemetry with span tag recovery=true
```

### NATS Consumer Group Failover

- Orchestrators join consumer group `orchestrator-consumers` on stream `JOBS`.
- If an orchestrator instance dies mid-processing, NATS redelivers the message to another group member after `ack_wait=60s`.
- The receiving instance checks Redis state and either resumes or detects completion (idempotency guard).

### Redis Unavailability

- If Redis write fails during job initialization: abort job, do not increment counter, return error to API Gateway.
- If Redis read fails mid-job: use in-memory state (agent process memory) for that job instance only; log degraded mode warning; attempt Redis reconnect every 5s.
- Redis connection uses Sentinel/Cluster mode with automatic failover; client library: `ioredis` with `lazyConnect: false`, `reconnectOnError: always`.

### NATS Unavailability

- All NATS publishes use JetStream with `ackPolicy=explicit` and `maxDeliver=5`.
- If NATS publish fails (connection error): retry with exponential backoff up to 3 times (100ms, 500ms, 2s) before treating as infrastructure failure.
- Infrastructure failure: write job state as `infrastructure_error` to Redis, emit to `platform.human_review`.

---

## 9. Observability Hooks

### OpenTelemetry Spans

Every orchestrator instance creates a root span per job:

```
Span: orchestrator.job
  Tags:
    agent.id         = 'orchestrator-agent'
    agent.type       = 'control-plane'
    job.id           = {job_id}
    job.priority     = {priority}
    user.id          = {user_id}
    job.prompt_len   = {prompt.length}
    job.concept_cnt  = {concepts.length}
  
  Child spans (one per DAG step):
    orchestrator.step.{step_name}
      Tags:
        step.name    = {step_name}
        step.attempt = {attempt_number}
        step.timeout_ms = {timeout}
      Events:
        step_dispatched  (on NATS publish)
        step_reply_received (on NATS reply)
        step_stored      (on Redis write)
```

### Metrics (Prometheus / OpenMetrics)

| Metric | Type | Labels | Description |
|---|---|---|---|
| `orchestrator_jobs_total` | Counter | `status`, `priority` | Total completed jobs |
| `orchestrator_job_duration_ms` | Histogram | `priority`, `status` | End-to-end job latency |
| `orchestrator_active_jobs` | Gauge | — | Current active_count from Redis |
| `orchestrator_step_duration_ms` | Histogram | `step`, `status` | Per-step latency |
| `orchestrator_critic_retries_total` | Counter | — | Total quality-loop retries triggered |
| `orchestrator_admission_rejections_total` | Counter | — | Jobs rejected at admission gate |

### Structured Logs

All logs emitted as JSON to stdout, collected by the platform log aggregator (e.g., Loki/Fluentbit):

```json
{
  "level": "info",
  "agent": "orchestrator-agent",
  "job_id": "...",
  "step": "planner",
  "event": "step_dispatched",
  "attempt": 1,
  "trace_id": "...",
  "span_id": "...",
  "timestamp": "2026-05-20T16:00:00.000Z"
}
```

---

## 10. Communication Protocol

### NATS Subject Schema

All subjects follow: `agents.{from_agent}.{to_agent}.{message_type}`

| Direction | Subject | Stream | Consumer Group |
|---|---|---|---|
| Gateway → Orchestrator | `agents.gateway.orchestrator.job_submitted` | `JOBS` | `orchestrator-consumers` |
| Orchestrator → Planner | `agents.orchestrator.planner.plan_request` | `AGENT_CMDS` | `planner-consumers` |
| Planner → Orchestrator (reply) | `job.{job_id}.planner.done` | Ephemeral | — |
| Orchestrator → Implementer | `agents.orchestrator.implementer.implement_request` | `AGENT_CMDS` | `implementer-consumers` |
| Implementer → Orchestrator (reply) | `job.{job_id}.implementer.done` | Ephemeral | — |
| Orchestrator → Retrieval | `agents.orchestrator.retrieval.retrieve_request` | `AGENT_CMDS` | `retrieval-consumers` |
| Retrieval → Orchestrator (reply) | `job.{job_id}.retrieval.done` | Ephemeral | — |
| Orchestrator → Tester | `agents.orchestrator.tester.test_request` | `AGENT_CMDS` | `tester-consumers` |
| Tester → Orchestrator (reply) | `job.{job_id}.tester.done` | Ephemeral | — |
| Orchestrator → Critic | `agents.orchestrator.critic.critique_request` | `AGENT_CMDS` | `critic-consumers` |
| Critic → Orchestrator (reply) | `job.{job_id}.critic.done` | Ephemeral | — |
| Orchestrator → Deployment | `agents.orchestrator.deployment.deploy_request` | `AGENT_CMDS` | `deployment-consumers` |
| Orchestrator → Security | `agents.orchestrator.security.scan_request` | `AGENT_CMDS` | `security-consumers` |
| Orchestrator → Failures | `agents.failures` | `FAILURES` | `failure-monitor` |
| Orchestrator → Human Review | `platform.human_review` | `ESCALATIONS` | `review-queue` |
| Orchestrator → User | `agents.orchestrator.{user_id}.job_complete` | `NOTIFICATIONS` | — |

### Message Envelope

All NATS messages use the following envelope:

```typescript
interface NatsEnvelope<T> {
  envelope_version: '1.0';
  message_id:   string;    // UUID, for dedup
  job_id:       string;
  from_agent:   string;
  to_agent:     string;
  message_type: string;
  sent_at:      string;    // ISO-8601
  payload:      T;
  trace_context: {          // W3C trace context for span propagation
    traceparent: string;
    tracestate:  string;
  };
}
```

### Request-Reply Pattern

For fan-in of parallel agents, the orchestrator uses NATS request-reply with a unique reply subject per job+step. The orchestrator subscribes to the reply subject before publishing the request, ensuring no race condition:

```
1. sub = nats.subscribe(`job.{job_id}.{step}.done`)
2. nats.publish(`agents.orchestrator.{step}.{msg_type}`, payload, replyTo=`job.{job_id}.{step}.done`)
3. result = await sub.next(timeout=step_timeout_ms)
4. sub.unsubscribe()
```

---

## 11. Dependency Map

### Runtime Dependencies

| Dependency | Type | Purpose | Failure Impact |
|---|---|---|---|
| NATS JetStream | Message broker | All agent communication | Critical — job cannot proceed |
| Redis (Sentinel cluster) | Working memory | Job state, admission control | Critical — job aborted on init failure; degraded in-memory fallback mid-job |
| PostgreSQL | Episodic memory | Episode persistence | Non-critical — log warning, continue |
| OpenTelemetry Collector | Observability | Trace/metric export | Non-critical — traces dropped |
| Planner Agent | Downstream | Step 1 execution | Fail job if unreachable after retries |
| Implementer Agent | Downstream | Steps 2a, 5b execution | Fail job if unreachable after retries |
| Retrieval Agent | Downstream | Step 2b execution | Continue with empty fragments |
| Tester Agent | Downstream | Step 3 execution | Fail job if unreachable after retries |
| Critic Agent | Downstream | Step 4 execution | Fail job if unreachable after retries |
| Deployment Agent | Downstream | Step 5a execution | Fail job if unreachable after retries |
| Security Agent | Downstream | Step 6 execution | Block + escalate |
| API Gateway | Upstream caller | Job submission source | N/A (fire-and-forget from gateway) |

### Configuration Dependencies

| Config Key | Source | Default | Description |
|---|---|---|---|
| `ORCHESTRATOR_MAX_CONCURRENT` | Env var | `5` | Admission gate ceiling |
| `NATS_URL` | Env var | — | NATS server connection string |
| `REDIS_SENTINEL_URLS` | Env var | — | Redis Sentinel endpoints |
| `POSTGRES_DSN` | Env var | — | PostgreSQL connection string |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Env var | — | OpenTelemetry collector endpoint |
| `JOB_DEFAULT_TIMEOUT_MS` | Env var | `60000` | Default job timeout |
| `CRITIC_PASS_THRESHOLD_NORMAL` | Env var | `7.0` | Critic pass threshold for normal jobs |
| `CRITIC_PASS_THRESHOLD_HIGH` | Env var | `6.0` | Critic pass threshold for high-priority jobs |
| `HUMAN_REVIEW_QUEUE` | Env var | `platform.human_review` | Escalation subject |

### Scaling Constraints

- Max 5 concurrent instances enforced at the process level via Redis counter (not Kubernetes replicas).
- Kubernetes deployment may run N replicas (N > 5), but at most 5 will be active at once; the rest idle-poll the JOBS_QUEUE.
- Each instance consumes ~150MB base memory + ~50MB per active job.
- Recommended: 3 Kubernetes replicas with `maxConcurrentJobs=2` env var per replica (totals 6 slots — slight over-provision for rollout safety).
