# Implementer Agent — Engineering Specification

**Agent ID:** `implementer-agent`  
**Version:** 1.0.0  
**Classification:** Code-Generation Specialist Agent  
**Owner:** Platform Infra — AI Systems Team  
**Last Updated:** 2026-05-20

---

## 1. Purpose

The Implementer Agent transforms a validated `GameSpec` into executable Phaser 3 game code. It is the primary code-generation component of the pipeline, responsible for selecting the appropriate base template, filling template variables with GameSpec data, calling an LLM for custom game logic that cannot be expressed through template substitution, bundling all generated files using esbuild, and returning a complete, self-contained game file tree.

Its responsibilities are:

- Map `GameSpec.genre` to the correct template from the platform template library.
- Perform deterministic template variable substitution for standard entities, scenes, and mechanics.
- Detect "custom" mechanics (those not covered by template slots) and invoke Gemini 1.5 Flash to generate bespoke JavaScript.
- Merge template output with LLM-generated custom code segments.
- Bundle the merged source using esbuild and report the final bundle size.
- Return a structured file tree with the entry point identified.
- On critic-triggered retries, incorporate `improvement_hints` into the code generation prompt.

The Implementer operates in three modes:
1. **`template`** — pure template substitution, no LLM.
2. **`template+llm`** — template base + LLM-generated custom logic.
3. **`pure_llm`** — no matching template; full LLM generation (rare, logged).

Max concurrent instances: **20** (enforced by NATS consumer group concurrency limit, not a process-level counter).

---

## 2. Trigger Conditions

| Trigger | Source | Mechanism |
|---|---|---|
| Initial implementation request | Orchestrator | NATS `agents.orchestrator.implementer.implement_request` |
| Retrieval context update (mid-run) | Orchestrator | NATS `agents.orchestrator.implementer.context_update` (supplemental, non-blocking) |
| Critic-retry implementation request | Orchestrator | Same subject as initial; identified by `retry_context.attempt > 0` field |

**Consumer group:** `implementer-consumers` on NATS stream `AGENT_CMDS`, subject filter `agents.orchestrator.implementer.implement_request`.

**Context update handling:** The agent subscribes to `agents.orchestrator.implementer.context_update` at job start and merges received `ConceptFragment[]` into working context if they arrive before the template-fill phase begins. If the LLM call has already started, context updates are logged but not incorporated (no partial regeneration).

**Idempotency guard:** Check `job:{job_id}:implementer:output:{attempt}` in Redis. If found with status `success` and no `retry_context.attempt` increment, return cached output immediately.

---

## 3. Inputs

### NATS Message Payload: `ImplementRequest`

```typescript
interface ImplementRequest {
  job_id:            string;           // UUID v4
  game_spec:         GameSpec;         // From planner-agent output
  concept_fragments: ConceptFragment[]; // From retrieval-agent (may be empty)
  template_id:       string;           // e.g., 'platformer-base-v2', 'shooter-top-down-v1'
  style_config:      StyleConfig;
  retry_context?: {
    attempt:          number;           // 1-based; 0 = initial run
    improvement_hints: string[];        // From critic-agent CriticReport
    previous_errors:   string[];        // Errors from previous tester runs
  };
}

interface StyleConfig {
  color_palette:     string[];         // HEX color strings [primary, secondary, accent]
  font_family:       string;           // Google Fonts name, e.g., 'Press Start 2P'
  tile_size:         number;           // Pixels, e.g., 32 or 64
  resolution:        {width: number, height: number};
  art_style:         'pixel' | 'vector' | 'photorealistic' | 'cartoon';
}

interface ConceptFragment {
  concept_id:   string;
  fragment_type: 'mechanic' | 'entity' | 'dialogue' | 'level_layout';
  content:      string;    // Raw text or JSON snippet describing the concept
  relevance:    number;    // 0–1 score from retrieval-agent
}
```

### Template Selection Logic

The `template_id` field is set by the Orchestrator based on `game_spec.genre`. However, the Implementer performs its own template validation:

1. Load template manifest from `implementer:templates:manifest` (Redis key, refreshed every 10 min).
2. If `template_id` exists in manifest → load template. (Template files stored in S3: `s3://platform-templates/{template_id}/`)
3. If `template_id` is `'auto'` or not found: run genre→template matching:
   ```
   platformer → 'platformer-base-v2'
   shooter    → 'shooter-top-down-v1'
   puzzle     → 'puzzle-grid-v1'
   rpg        → 'rpg-topdown-v1'
   strategy   → 'strategy-rts-lite-v1'
   default    → 'generic-phaser-v1'
   ```
4. If no template matches: set `generation_method = 'pure_llm'`.

### Template Structure

Each template is a directory of files:
```
{template_id}/
  index.html          ← entry point
  src/
    main.js           ← Phaser game config
    scenes/
      Preload.js      ← asset preloading scene
      Game.js         ← main game scene (contains {{SLOT_*}} markers)
      UI.js           ← HUD scene
    entities/
      Player.js       ← {{SLOT_PLAYER_CLASS}}
      Enemy.js        ← {{SLOT_ENEMY_CLASS}}
    mechanics/
      __custom__.js   ← Placeholder for LLM-generated custom mechanics
  assets/
    manifest.json     ← AssetRef list to be populated
  package.json
```

---

## 4. Outputs

### NATS Reply Payload: `ImplementReply`

Published to `job.{job_id}.implementer.done`:

```typescript
interface ImplementReply {
  job_id:             string;
  status:             'success' | 'failure';
  files:              GameFile[] | null;
  dependencies:       Dependency[] | null;
  entry_point:        string | null;      // e.g., 'index.html'
  bundle_size_bytes:  number | null;
  generation_method:  'template' | 'template+llm' | 'pure_llm';
  game_bundle_url:    string | null;      // S3 pre-signed URL to bundled output
  llm_metadata?:      LLMMetadata;        // Present if LLM was used
  error?:             ImplementerError;
}

interface GameFile {
  filename:   string;       // e.g., 'src/scenes/Game.js'
  content:    string;       // UTF-8 source
  file_type:  'js' | 'html' | 'css' | 'json';
  size_bytes: number;
}

interface Dependency {
  name:     string;         // npm package name
  version:  string;         // semver range, e.g., '^3.60.0'
}

interface ImplementerError {
  code:     'template_not_found' | 'slot_fill_failed' | 'llm_error' | 'bundle_failed' | 'upload_failed';
  message:  string;
  details?: object;
}
```

### Storage

- **S3:** Final game bundle uploaded to `s3://platform-games/{job_id}/bundle/` as a ZIP archive.
- **Redis:**
  - `job:{job_id}:implementer:output:{attempt}` → `ImplementReply` JSON (EX 86400)
  - `job:{job_id}:implementer:status` → `'success'|'failed'` (EX 86400)
  - `job:{job_id}:implementer:bundle_url` → S3 pre-signed URL, TTL = 1h (EX 3600)
- **PostgreSQL:** Episode row in `agent_episodes` with `input_summary` (game_spec summary) and `output_summary` (file count, bundle size, generation method).

---

## 5. Workflow

### 5.1 Template Loading

```
1. Fetch template_id → resolve to S3 path
2. Download template directory from S3 (parallel file downloads, max 10 concurrent)
3. Store files in /tmp/job-{job_id}/ (ephemeral worker filesystem)
4. Verify all expected slots are present:
   Scan all .js files for regex /{{SLOT_[A-Z_]+}}/
   Collect slot names into required_slots[]
5. Build slot manifest: Map<slot_name, GameSpec_field_path>
```

### 5.2 Template Variable Substitution

For each slot in the template, map to a GameSpec field:

```
{{SLOT_PLAYER_CLASS}}      → generate from game_spec.player_entity
{{SLOT_ENEMY_CLASS}}       → generate from game_spec.enemy_entities[]
{{SLOT_SCENE_LIST}}        → generate from game_spec.scenes[]
{{SLOT_ASSET_MANIFEST}}    → generate from game_spec.assets[]
{{SLOT_PHYSICS_CONFIG}}    → game_spec.physics_config as JSON string
{{SLOT_GAME_WIDTH}}        → style_config.resolution.width
{{SLOT_GAME_HEIGHT}}       → style_config.resolution.height
{{SLOT_TILE_SIZE}}         → style_config.tile_size
{{SLOT_FONT_FAMILY}}       → style_config.font_family
{{SLOT_COLOR_PRIMARY}}     → style_config.color_palette[0]
```

**Entity code generation (deterministic):**

```javascript
// Player entity slot fill:
function generatePlayerClass(player_entity: GameSpec['player_entity']): string {
  return `
class Player extends Phaser.GameObjects.Sprite {
  constructor(scene, x, y) {
    super(scene, x, y, '${player_entity.sprite_key}');
    scene.add.existing(this);
    scene.physics.add.existing(this);
    this.body.setGravityY(${player_entity.gravity ?? 300});
    this.speed = ${player_entity.move_speed ?? 200};
    this.jumpForce = ${player_entity.jump_force ?? 400};
    this.maxHealth = ${player_entity.health ?? 100};
    this.health = this.maxHealth;
  }
  // ... standard movement, health, animation methods
}`;
}
```

### 5.3 Custom Mechanic Detection

```
1. For each mechanic in game_spec.mechanics[]:
   a. Check if mechanic.name exists in template.supported_mechanics[] (from template manifest)
   b. If YES: use template's built-in mechanic implementation (already slotted in template)
   c. If NO: mark as custom_mechanic

2. If custom_mechanics.length > 0:
   → Set generation_method = 'template+llm'
   → Proceed to LLM code generation (Section 5.4)
   
3. If custom_mechanics.length == 0:
   → Set generation_method = 'template'
   → Skip to bundling (Section 5.5)
```

### 5.4 LLM Custom Code Generation

**Model:** Gemini 1.5 Flash (faster, cheaper than Pro; adequate for structured code generation)  
**Temperature:** 0.15 (low — minimize hallucinated APIs)  
**Max output tokens:** 4000

```
Prompt structure:
  System: 'You are an expert Phaser 3 (version 3.60) JavaScript developer. 
           Generate clean, working JavaScript class implementations. 
           Use only the Phaser 3 API. 
           Each class must extend the appropriate Phaser base class. 
           Export each class as a named export. 
           Do NOT use TypeScript syntax.'

  Context block (appended):
    'Game context:
     - Genre: {game_spec.genre}
     - Physics: {game_spec.physics_config.type}  (arcade|matter|none)
     - Scene this code runs in: Game scene
     - Available assets: {asset_key_list}
     - Existing classes: Player, Enemy (already defined)
    '

  Concept fragments (if any, relevance ≥ 0.5):
    'Relevant design references:\n{fragment.content}'

  Retry context (if retry_context.attempt > 0):
    'Previous implementation failed with the following feedback:\n{improvement_hints.join('\n')}\n
     Previous tester errors:\n{previous_errors.join('\n')}\n
     Address ALL of the above issues in your new implementation.'

  Per custom mechanic (one generation per mechanic, or batch if ≤ 3):
    'Implement the following game mechanic as a Phaser 3 JavaScript class:
     Mechanic: {mechanic.name}
     Description: {mechanic.description}
     Parameters: {JSON.stringify(mechanic.parameters)}
     Expected behavior: {mechanic.behavior_spec}
     Integrate with: Player class (via scene.player), Enemy class (via scene.enemies group)
    '

  Output format:
    'Respond with ONLY valid JavaScript. No markdown. No comments except JSDoc.'
```

```
Execution:
1. If custom_mechanics.length ≤ 3: batch all into one LLM call
2. If custom_mechanics.length > 3: split into ceil(n/3) calls, parallel execution
3. Each call has individual 20s timeout
4. Stitch returned JS into /tmp/job-{job_id}/src/mechanics/__custom__.js
```

### 5.5 File Assembly & Bundling

```
1. Write all filled template files to /tmp/job-{job_id}/ (overwrite slots)
2. Write __custom__.js with LLM output (if generated)
3. Update package.json with resolved dependencies (phaser: ^3.60.0, plus any from game_spec.dependencies)
4. Run esbuild:
   esbuild /tmp/job-{job_id}/src/main.js \
     --bundle \
     --outfile=/tmp/job-{job_id}/dist/game.bundle.js \
     --platform=browser \
     --target=es2020 \
     --minify \
     --sourcemap=inline \
     --external:phaser   // Phaser loaded via CDN in index.html

   esbuild exit code 0 → success
   esbuild exit code != 0 → capture stderr, return ImplementerError{code:'bundle_failed'}

5. Measure bundle size: stat(/tmp/job-{job_id}/dist/game.bundle.js).size

6. Collect all files for output:
   [index.html, dist/game.bundle.js, assets/manifest.json, package.json]
   Map each to GameFile{filename, content, file_type, size_bytes}

7. Create ZIP archive: /tmp/job-{job_id}/game.zip
   Include: all files from step 6 + original template assets

8. Upload to S3:
   s3.putObject({
     Bucket: 'platform-games',
     Key: `{job_id}/bundle/game.zip`,
     Body: fs.createReadStream('/tmp/job-{job_id}/game.zip'),
     ContentType: 'application/zip',
     Metadata: {job_id, template_id, generation_method}
   })
   Generate pre-signed URL (TTL: 1h)

9. Cleanup: rm -rf /tmp/job-{job_id}/
```

---

## 6. Memory Model

### Working Memory (Redis)

| Key Pattern | Type | TTL | Purpose |
|---|---|---|---|
| `job:{job_id}:implementer:output:{attempt}` | JSON string | 24h | Idempotency cache for each attempt |
| `job:{job_id}:implementer:status` | String | 24h | Latest status |
| `job:{job_id}:implementer:bundle_url` | String | 1h | S3 pre-signed URL |
| `implementer:templates:manifest` | JSON string | 10min | Template registry |
| `implementer:template:{template_id}:files` | Hash (field=filename) | 1h | Cached template file contents |

### Local Filesystem (Ephemeral per invocation)

- All file operations occur in `/tmp/job-{job_id}/` on the worker node.
- This directory is **always** cleaned up after upload (success or failure) via a `finally` block.
- If the process crashes before cleanup: a Kubernetes CronJob runs every 5 minutes to sweep `/tmp/` for directories older than 30 minutes.

### Episodic Memory (PostgreSQL)

```sql
INSERT INTO agent_episodes (
  agent_id,         -- 'implementer-agent'
  job_id,
  user_id,
  started_at, ended_at, status,
  input_summary,    -- {genre, mechanic_count, concept_fragment_count, is_retry}
  output_summary,   -- {file_count, bundle_size_bytes, generation_method, llm_calls}
  duration_ms
) VALUES (...);
```

---

## 7. Retry Strategy

### Transient LLM Failure Retry

| Failure Type | Max Additional Attempts | Backoff |
|---|---|---|
| HTTP 429 (rate limit) | 2 | Respect `Retry-After`; min 5s |
| HTTP 503 / timeout | 2 | Exponential: 2s, 8s |
| Empty / non-JS LLM response | 1 | Immediate; re-prompt with 'Output ONLY JavaScript:' prefix |
| esbuild syntax error in LLM output | 1 | Re-prompt with error: 'Fix the following syntax error: {stderr}' |

### Critic-Triggered Quality Retry

- Triggered by Orchestrator (not by the agent itself).
- Retry number passed as `retry_context.attempt` (1 or 2).
- On retry: `improvement_hints[]` from CriticReport are prepended to LLM prompt.
- Redis key for this attempt: `job:{job_id}:implementer:output:{attempt}` (versioned by attempt number).
- The template base is re-used (not re-downloaded if cached).

### S3 Upload Retry

- Max 3 attempts: backoff 1s, 4s, 16s.
- On exhaustion: emit `ImplementerError{code:'upload_failed'}`, publish to `agents.failures`.

### No Retry

- `template_not_found`: Escalate immediately (configuration error, not transient).
- `bundle_failed` (esbuild hard error after LLM retry): Return failure, let Orchestrator escalate.

---

## 8. Failure Recovery

### esbuild Process Crash

- esbuild runs as a child process (`child_process.spawn` with `stdio: pipe`).
- If esbuild crashes (signal kill, OOM): caught by process `exit` event. Return `bundle_failed` error.
- The LLM-generated code that caused the crash is captured in the error details for debugging.

### S3 Service Unavailability

- AWS S3 SDK with built-in retry (maxAttempts: 3, exponential backoff).
- If S3 is unavailable after retries: store the game files as a Redis HASH (`job:{job_id}:implementer:files`) with individual field per filename (TTL: 2h) as a temporary fallback. Return the Redis key as the `game_bundle_url` field with a special `redis://` scheme prefix. Downstream agents (tester, deployment) are aware of this fallback scheme.
- Alert emitted to `platform.human_review` with `code: s3_unavailable`.

### Worker Node OOM

- Each implementer instance is limited to 1GB RAM (Kubernetes resource limit).
- For large game specs with many custom mechanics, LLM responses may be large. The agent streams LLM output to a temp file rather than buffering in memory.
- esbuild's `--bundle` resolves node_modules from a pre-baked layer (`/opt/node_modules/phaser`), not downloaded at runtime.

### Disk Space Exhaustion

- `/tmp` is limited to 2GB (Kubernetes emptyDir volume per pod).
- At 20 concurrent instances, worst case: 20 × ~100MB = 2GB. Pods use `tmpfs` backed by RAM — monitor with `implementer_tmpfs_usage_bytes` metric.
- If disk write fails: catch ENOSPC error, return `bundle_failed`, clean up immediately.

---

## 9. Observability Hooks

### OpenTelemetry Spans

```
Span: implementer.implement_request
  Parent: orchestrator.step.implementer
  Tags:
    agent.id                    = 'implementer-agent'
    job.id                      = {job_id}
    step.attempt                = {attempt_number}
    impl.template_id            = {template_id}
    impl.generation_method      = 'template' | 'template+llm' | 'pure_llm'
    impl.custom_mechanic_count  = {n}
    impl.llm_calls              = {n}
    impl.bundle_size_bytes      = {n}

  Child spans:
    implementer.template_load       (tags: s3_files_fetched, cached)
    implementer.slot_substitution   (tags: slot_count)
    implementer.llm_call.{i}        (tags: mechanic_name, prompt_tokens, output_tokens, latency_ms)
    implementer.esbuild             (tags: exit_code, duration_ms, minified_size)
    implementer.s3_upload           (tags: bucket, key, size_bytes, duration_ms)
```

### Metrics

| Metric | Type | Labels | Description |
|---|---|---|---|
| `implementer_requests_total` | Counter | `status`, `generation_method` | Total requests |
| `implementer_duration_ms` | Histogram | `generation_method` | End-to-end latency |
| `implementer_bundle_size_bytes` | Histogram | — | Game bundle size distribution |
| `implementer_llm_calls_total` | Counter | `status` | LLM invocations |
| `implementer_esbuild_failures_total` | Counter | — | esbuild failures |
| `implementer_tmpfs_usage_bytes` | Gauge | `pod` | Ephemeral disk usage |
| `implementer_custom_mechanics_total` | Histogram | — | Custom mechanics per job |

### Structured Logs

```json
{
  "level": "info",
  "agent": "implementer-agent",
  "job_id": "...",
  "event": "bundle_complete",
  "template_id": "platformer-base-v2",
  "generation_method": "template+llm",
  "custom_mechanic_count": 2,
  "bundle_size_bytes": 487234,
  "esbuild_duration_ms": 340,
  "total_duration_ms": 8120,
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
| `agents.orchestrator.implementer.implement_request` | `AGENT_CMDS` | `implementer-consumers` | `NatsEnvelope<ImplementRequest>` |
| `agents.orchestrator.implementer.context_update` | `AGENT_CMDS` | `implementer-consumers` | `NatsEnvelope<ContextUpdateEvent>` |

### Outbound

| Subject | Type | Payload |
|---|---|---|
| `job.{job_id}.implementer.done` | NATS reply | `NatsEnvelope<ImplementReply>` |
| `agents.failures` | NATS publish | `NatsEnvelope<FailureEvent>` |
| `platform.human_review` | NATS publish | `NatsEnvelope<HumanReviewRequest>` |

### External Services

| Service | Protocol | Auth |
|---|---|---|
| AWS S3 (`platform-games` bucket) | HTTPS (AWS SDK v3) | IAM role (IRSA) |
| AWS S3 (`platform-templates` bucket) | HTTPS (AWS SDK v3) | IAM role (IRSA, read-only) |
| Gemini 1.5 Flash API | HTTPS | API key |
| esbuild | Child process (local) | N/A |

---

## 11. Dependency Map

### Runtime Dependencies

| Dependency | Type | Purpose | Failure Impact |
|---|---|---|---|
| NATS JetStream | Message broker | Request intake & reply | Critical |
| Redis | Working memory | Idempotency, template cache | Degraded — template re-downloaded, no idempotency |
| AWS S3 (`platform-templates`) | Object store | Template file storage | Critical — cannot load template |
| AWS S3 (`platform-games`) | Object store | Game bundle upload | Degraded — Redis fallback |
| Gemini 1.5 Flash API | External LLM | Custom mechanic code gen | Degraded — fails only if custom mechanics present |
| esbuild (binary, bundled in container) | Local process | JS bundling | Critical |
| PostgreSQL | Episodic memory | Episode persistence | Non-critical |
| OpenTelemetry Collector | Observability | Trace export | Non-critical |

### Configuration

| Config Key | Source | Default | Description |
|---|---|---|---|
| `GEMINI_API_KEY` | K8s Secret | — | Gemini authentication |
| `GEMINI_FLASH_MODEL` | Env var | `gemini-1.5-flash` | Model for code generation |
| `LLM_CODE_TEMPERATURE` | Env var | `0.15` | Temperature for code gen |
| `S3_TEMPLATES_BUCKET` | Env var | `platform-templates` | Template source bucket |
| `S3_GAMES_BUCKET` | Env var | `platform-games` | Game bundle destination bucket |
| `ESBUILD_PATH` | Env var | `/usr/local/bin/esbuild` | esbuild binary path |
| `MAX_CONCURRENT_LLM_CALLS` | Env var | `3` | Parallel LLM calls per job |
| `TEMPLATE_CACHE_TTL_S` | Env var | `600` | Redis template cache TTL |
| `REDIS_SENTINEL_URLS` | Env var | — | Redis Sentinel endpoints |
| `NATS_URL` | Env var | — | NATS connection string |

### Upstream Agents

- **Orchestrator Agent:** Sends `ImplementRequest` (initial or retry).
- **Retrieval Agent:** Sends `ConceptFragment[]` via `context_update` message.

### Downstream Agents

- **None.** Implementer is a leaf producer in the DAG.

### Scaling Notes

- Max 20 concurrent instances enforced by `implementer-consumers` consumer group maxAckPending=20.
- Each instance requires: 1 CPU core (esbuild is CPU-intensive), 1GB RAM, 100MB ephemeral disk.
- Kubernetes HPA on `implementer_requests_total` rate; target: 80% pod utilization.
- Container image includes: Node.js 20, esbuild 0.21, AWS SDK, Gemini SDK. Pre-baked node_modules layer for Phaser 3 at `/opt/node_modules/`.
