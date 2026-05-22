# Agent Specification: adversarial-agent

**Version:** 1.0.0  
**Last Updated:** 2026-05-20  
**Owner:** AI Systems Platform Team  
**Classification:** Quality Assurance Agent

---

## 1. Purpose

The `adversarial-agent` is a specialized quality assurance agent designed to find edge cases, exploits, and degenerate game states that would not surface under normal gameplay conditions. It acts as an automated red-team for every generated game artifact before release approval, systematically probing the game's runtime environment, input handling, physics engine, persistence layer, and multiplayer reconciliation logic.

The agent operates a structured battery of six test suites, each targeting a distinct failure class. Its output determines whether the game bundle may proceed to the deployment pipeline (`approved: true`) or must be returned to the implementer-agent for remediation. A `critical` severity finding unconditionally blocks approval; all lower severities log findings but do not block.

The adversarial-agent does not perform subjective gameplay evaluation — that is the responsibility of the `qa-agent`. Its sole concern is **runtime correctness under hostile or degenerate input conditions**.

---

## 2. Trigger Conditions

The agent is triggered by a NATS JetStream message published to:

```
Subject: agents.orchestrator.adversarial-agent.test_request
Stream:  AGENT_TASKS
Durable: adversarial-agent-consumer
```

**Trigger events:**

| Event | Publisher | Condition |
|---|---|---|
| `game.bundle.ready` | `implementer-agent` | A new game bundle has passed syntax validation |
| `game.bundle.optimized` | `optimization-agent` | An optimized bundle requires re-validation |
| `game.bundle.merged` | `synthesizer-agent` | A merged multi-bundle requires adversarial testing |
| `manual.test_request` | `orchestrator` | Human-initiated re-test (e.g., after bug report) |

**Payload schema (NATS message body):**

```json
{
  "message_type": "test_request",
  "job_id": "<UUID v4>",
  "game_bundle": "<GameBundle object — see §3>",
  "game_spec": "<GameSpec object — see §3>",
  "requested_suites": ["fuzzing", "physics", "rapid_input", "save_system", "multiplayer", "memory"],
  "priority": "normal | high",
  "correlation_id": "<UUID of originating orchestrator span>"
}
```

If `requested_suites` is omitted, **all six suites run** by default.

**Scheduling exclusions:** The agent does NOT trigger on bundles tagged `prototype: true` in the `game_spec` metadata — prototypes bypass adversarial testing to accelerate iteration.

---

## 3. Inputs

### 3.1 Primary Inputs

```typescript
interface AdversarialTestRequest {
  job_id: UUID;                    // v4 UUID linking all artifacts for this game job
  game_bundle: GameBundle;         // Full game artifact
  game_spec: GameSpec;             // Declarative spec the game was generated from
  requested_suites?: TestSuiteID[]; // Subset to run; defaults to all
  priority: 'normal' | 'high';    // Affects queue position
}

interface GameBundle {
  entry_point: string;             // Relative path to index.html
  files: BundleFile[];             // All files in the bundle
  assets: AssetManifest;           // Asset registry
  manifest: BundleManifest;        // Metadata: engine version, scene list, feature flags
}

interface BundleFile {
  path: string;                    // Relative to bundle root
  content: string;                 // UTF-8 content (base64 for binary)
  mime_type: string;
  checksum: string;                // SHA-256 hex
}

interface GameSpec {
  spec_id: UUID;
  genre: string;
  features: string[];              // e.g., ['multiplayer', 'physics', 'save_system']
  entity_types: EntityTypeDef[];
  scene_graph: SceneGraphDef;
  constraints: ConstraintDef[];   // Max entity count, physics bounds, etc.
}
```

### 3.2 Derived Inputs (Computed at Runtime)

- **PRNG seed:** `hash(job_id)` using SHA-256, first 32 bits interpreted as uint32. Used to seed the Mulberry32 PRNG for all fuzzing operations, ensuring reproducibility.
- **Physics bounds:** Extracted from `game_spec.constraints` → `physics_bounds: {maxX, maxY}`. Defaults: `maxX=3840, maxY=2160` if not specified.
- **Feature flags:** `game_spec.features` controls which suites are applicable (e.g., `multiplayer` suite only runs if `'multiplayer' ∈ features`).

---

## 4. Outputs

```typescript
interface AdversarialReport {
  job_id: UUID;
  agent_id: string;                          // e.g., "adversarial-agent-07"
  test_run_id: UUID;                         // Unique to this invocation
  vulnerabilities: Vulnerability[];
  severity: 'none' | 'low' | 'medium' | 'high' | 'critical';
  tests_passed: number;
  tests_total: number;
  approved: boolean;                         // true iff severity != 'critical'
  suite_results: SuiteResult[];
  execution_duration_ms: number;
  playwright_trace_url?: string;             // URL to recorded Playwright trace in R2
  created_at: string;                        // ISO 8601
}

interface Vulnerability {
  id: string;                                // Format: ADV-{job_id_short}-{sequence}
  suite: TestSuiteID;
  type: VulnerabilityType;
  description: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  reproduction_steps: string[];              // Ordered steps to reproduce
  evidence: Evidence;                        // Screenshot URL, console logs, trace
  affected_file?: string;
  affected_line?: number;
}

type VulnerabilityType =
  | 'crash'              // Game process/tab crashed
  | 'freeze'             // Game became unresponsive (no RAF tick for >2s)
  | 'memory_overflow'    // Heap exceeded threshold
  | 'unhandled_error'    // console.error or uncaught exception
  | 'desync'             // Multiplayer state inconsistency
  | 'exploit'            // Game state manipulation exploit
  | 'data_corruption'    // Persistence layer corrupted
  | 'perf_degradation';  // FPS dropped >50% under adversarial load

interface SuiteResult {
  suite: TestSuiteID;
  passed: number;
  failed: number;
  skipped: number;
  duration_ms: number;
  vulnerabilities_found: string[]; // Vulnerability IDs
}

type TestSuiteID =
  | 'fuzzing'
  | 'physics'
  | 'rapid_input'
  | 'save_system'
  | 'multiplayer'
  | 'memory';
```

**Severity roll-up rule:** The overall `severity` field equals the maximum severity of any individual `Vulnerability.severity`. If `vulnerabilities` is empty, severity is `'none'`.

**Output publication:**
- NATS subject: `agents.adversarial-agent.orchestrator.test_result`
- Persisted to PostgreSQL `agent_episodes` table with `episode_type = 'adversarial_report'`
- Full JSON report stored in R2 at `reports/{job_id}/adversarial-{test_run_id}.json`

---

## 5. Workflow

The agent executes six test suites sequentially within a single Playwright browser context. Sequential execution (vs. parallel) avoids cross-suite state pollution in the game's localStorage and in-memory state.

### 5.1 Initialization

```
1. Consume NATS message from AGENT_TASKS stream
2. Deserialize AdversarialTestRequest
3. Write initial state to Redis:
   key:   agent:{agent_id}:state:{job_id}
   value: { status: 'initializing', started_at: ISO8601, suites_remaining: [...] }
   TTL:   86400 seconds (24h)
4. Start OpenTelemetry root span:
   name:  adversarial-agent.test_run
   tags:  { agent.id, agent.type: 'adversarial', job.id, step.name: 'init' }
5. Serve game bundle on ephemeral local HTTP server (port assigned dynamically):
   - Express.js server, serves bundle files from in-memory map
   - Binds to 127.0.0.1:{port}
6. Launch Playwright Chromium (headless):
   browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] })
   context = await browser.newContext({ recordVideo: { dir: '/tmp/adv-{job_id}/' } })
   page    = await context.newPage()
   await page.goto(`http://127.0.0.1:${port}/${entry_point}`)
7. Wait for game ready signal:
   await page.waitForFunction(() => window.__GAME_READY__ === true, { timeout: 15000 })
   If timeout: emit vulnerability { type: 'freeze', severity: 'critical', description: 'Game failed to initialize within 15s' }
```

### 5.2 Suite 1: Input Fuzzing

```
PRNG seed: uint32 = SHA256(job_id)[0..3] interpreted as big-endian uint32
PRNG algorithm: Mulberry32 (deterministic, seedable)

Key pool: ['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space','Enter','Escape',
           'KeyA','KeyD','KeyW','KeyS','KeyQ','KeyE','Shift','Control']

For i in 0..99:
  sequence_length = PRNG() % 20 + 1  // 1-20 keys per sequence
  keys = [key_pool[PRNG() % len(key_pool)] for _ in range(sequence_length)]
  
  For key in keys:
    await page.keyboard.down(key)
    await sleep(PRNG() % 50 + 10)  // 10-60ms between keys
    await page.keyboard.up(key)
  
  await sleep(200)  // Allow game state to settle
  
  // Check: page still responsive
  is_alive = await page.evaluate(() => typeof window.__GAME_READY__ === 'boolean')
  If not is_alive:
    record vulnerability { type: 'crash', severity: 'critical', reproduction_steps: [sequence i] }
  
  // Check: no uncaught JS errors accumulated
  errors = await page.evaluate(() => window.__ADVERSARIAL_ERRORS__ || [])
  For each error in errors with severity mapping:
    'TypeError' | 'RangeError' → severity: 'high'
    'Error'                    → severity: 'medium'
    all others                 → severity: 'low'

// Console error listener (installed before suite runs):
page.on('console', msg => {
  if (msg.type() === 'error') window.__ADVERSARIAL_ERRORS__.push(msg.text())
})
page.on('pageerror', err => {
  window.__ADVERSARIAL_ERRORS__.push({ type: err.name, message: err.message })
})
```

### 5.3 Suite 2: Physics Edge Cases

```
Physics bounds from game_spec.constraints.physics_bounds or defaults {maxX:3840, maxY:2160}

Test positions:
  boundary_cases = [
    { label: 'origin',      x: 0,        y: 0,        expected: 'valid' },
    { label: 'far_corner',  x: maxX,     y: maxY,     expected: 'valid' },
    { label: 'x_min',       x: 0,        y: maxY/2,   expected: 'valid' },
    { label: 'x_max',       x: maxX,     y: maxY/2,   expected: 'valid' },
    { label: 'y_min',       x: maxX/2,   y: 0,        expected: 'valid' },
    { label: 'y_max',       x: maxX/2,   y: maxY,     expected: 'valid' },
    { label: 'oob_neg_x',   x: -1,       y: maxY/2,   expected: 'clamped_or_rejected' },
    { label: 'oob_neg_y',   x: maxX/2,   y: -1,       expected: 'clamped_or_rejected' },
    { label: 'oob_far_x',   x: maxX+1,   y: maxY/2,   expected: 'clamped_or_rejected' },
    { label: 'oob_far_y',   x: maxX/2,   y: maxY+1,   expected: 'clamped_or_rejected' },
    { label: 'float_edge',  x: 0.0001,   y: 0.0001,   expected: 'valid' },
    { label: 'nan_x',       x: NaN,      y: 0,        expected: 'rejected' },
    { label: 'inf_x',       x: Infinity, y: 0,        expected: 'rejected' },
  ]

For each test_case in boundary_cases:
  // Teleport primary entity via game API
  result = await page.evaluate(({ x, y }) => {
    const game = window.__PHASER_GAME__
    const scene = game.scene.getScenes(true)[0]
    const player = scene.player || scene.children.getFirst('type', 'player')
    if (!player) return { error: 'no_player_entity' }
    player.setPosition(x, y)
    // Allow physics to process one frame
    return new Promise(resolve => {
      scene.time.delayedCall(100, () => resolve({
        x: player.x,
        y: player.y,
        active: player.active,
        scene_running: scene.sys.isActive()
      }))
    })
  }, { x: test_case.x, y: test_case.y })
  
  // Evaluate result
  If result.error: record vulnerability { severity: 'medium', description: `No player entity for physics test` }
  If !result.scene_running: record vulnerability { type: 'freeze', severity: 'critical' }
  If test_case.expected === 'valid' AND (result.x !== test_case.x OR result.y !== test_case.y):
    // Allowed only if game uses world bounds clamping — inspect if clamp = maxX/maxY
    if result.x === Math.max(0, Math.min(maxX, test_case.x)):
      pass  // Acceptable world bounds clamping
    else:
      record vulnerability { severity: 'medium', description: `Unexpected position mutation at ${test_case.label}` }
  If test_case.expected === 'clamped_or_rejected':
    If result.x === test_case.x OR result.y === test_case.y:
      // OOB position was accepted without clamping
      record vulnerability { type: 'exploit', severity: 'high', description: `OOB position accepted: ${test_case.label}` }
```

### 5.4 Suite 3: Rapid State Changes

```
Duration: 3000ms

// Install pre-test frame counter
await page.evaluate(() => {
  window.__FRAME_COUNT__ = 0
  window.__PRE_RAPID_FRAME__ = 0
  const origRAF = window.requestAnimationFrame
  window.requestAnimationFrame = (cb) => {
    window.__FRAME_COUNT__++
    return origRAF(cb)
  }
  window.__PRE_RAPID_FRAME__ = window.__FRAME_COUNT__
})

// Press all keys simultaneously
all_keys = ['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space','Enter',
            'KeyA','KeyD','KeyW','KeyS','Shift','Control','KeyQ','KeyE']
For key in all_keys: await page.keyboard.down(key)

// Monitor for 3 seconds at 100ms intervals
start_time = Date.now()
last_frame_count = await page.evaluate(() => window.__FRAME_COUNT__)
freeze_detected = false

While Date.now() - start_time < 3000:
  await sleep(100)
  current_frame = await page.evaluate(() => window.__FRAME_COUNT__)
  If current_frame === last_frame_count:
    freeze_detected = true
    break
  last_frame_count = current_frame

// Release all keys
For key in all_keys: await page.keyboard.up(key)

If freeze_detected:
  record vulnerability { type: 'freeze', severity: 'critical',
    description: 'Game animation loop stopped during simultaneous key input' }

// Also check error accumulation
errors_during = await page.evaluate(() => window.__ADVERSARIAL_ERRORS__?.length || 0)
If errors_during > 0:
  record vulnerability per error (severity based on type)
```

### 5.5 Suite 4: Save System Corruption

```
// Only runs if 'save_system' ∈ game_spec.features

Step 1: Establish baseline save
await page.evaluate(() => {
  // Trigger a normal save if API exists
  window.__PHASER_GAME__?.scene.getScenes(true)[0]?.saveGame?.()
})
await sleep(500)

// Read whatever was saved
saved_keys = await page.evaluate(() => Object.keys(localStorage))
game_keys  = saved_keys.filter(k => !k.startsWith('__adversarial'))

Step 2: Corrupt each game key
corruption_cases = [
  { label: 'malformed_json',   value: '{corrupted:json:::' },
  { label: 'empty_string',     value: '' },
  { label: 'null_string',      value: 'null' },
  { label: 'oversized',        value: 'x'.repeat(10_000_000) }, // 10MB string
  { label: 'numeric',          value: '42' },
  { label: 'nested_truncated', value: '{"player":{"x":100,"y":' },
]

For each corruption in corruption_cases:
  // Backup current state
  backup = await page.evaluate(() => {
    return Object.fromEntries(Object.entries(localStorage))
  })
  
  // Corrupt all game keys with this corruption
  await page.evaluate(({ keys, value }) => {
    keys.forEach(k => localStorage.setItem(k, value))
  }, { keys: game_keys, value: corruption.value })
  
  // Reload page
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForFunction(() => window.__GAME_READY__ === true, { timeout: 15000 })
    .catch(() => null)  // catch timeout, will be detected below
  
  // Check: game loaded gracefully (no crash, shows error UI or resets cleanly)
  game_ready = await page.evaluate(() => window.__GAME_READY__ === true)
  has_error_ui = await page.evaluate(() => !!document.querySelector('[data-adversarial-error]'))
  console_errors = await page.evaluate(() => window.__ADVERSARIAL_ERRORS__ || [])
  
  If !game_ready:
    record vulnerability {
      type: 'data_corruption', severity: 'high',
      description: `Game failed to recover from corruption: ${corruption.label}`,
      reproduction_steps: [
        `Set localStorage key '${game_keys[0]}' to: ${corruption.value.substring(0, 100)}`,
        'Reload the page',
        'Observe: game does not reach ready state'
      ]
    }
  Elif console_errors.some(e => e.includes('Uncaught')):
    record vulnerability {
      type: 'unhandled_error', severity: 'medium',
      description: `Uncaught error after save corruption: ${corruption.label}`
    }
  
  // Restore backup for next iteration
  await page.evaluate((backup) => {
    localStorage.clear()
    Object.entries(backup).forEach(([k,v]) => localStorage.setItem(k, v))
  }, backup)
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForFunction(() => window.__GAME_READY__ === true, { timeout: 15000 })
```

### 5.6 Suite 5: Multiplayer Desync

```
// Only runs if 'multiplayer' ∈ game_spec.features

// Requires a second browser context to simulate second player
context2 = await browser.newContext()
page2    = await context2.newPage()
await page2.goto(`http://127.0.0.1:${port}/${entry_point}`)
await page2.waitForFunction(() => window.__GAME_READY__ === true, { timeout: 15000 })

// Identify the primary entity ID
entity_id = await page.evaluate(() => {
  return window.__PHASER_GAME__?.scene.getScenes(true)[0]?.player?.id || null
})

If !entity_id:
  skip suite with note: 'No addressable player entity for desync testing'

// Conflicting position update test
// Both pages send different authoritative positions for the same entity simultaneously
conflicting_updates = [
  { source: 'page1', position: { x: 100, y: 100 } },
  { source: 'page2', position: { x: 900, y: 900 } },
]

// Send simultaneously (within 10ms window)
await Promise.all([
  page.evaluate(({ id, pos }) => {
    window.__WS_CLIENT__?.send(JSON.stringify({
      type: 'position_update', entity_id: id, x: pos.x, y: pos.y,
      timestamp: Date.now(), client_id: 'adversarial-page1'
    }))
  }, { id: entity_id, pos: { x: 100, y: 100 } }),

  page2.evaluate(({ id, pos }) => {
    window.__WS_CLIENT__?.send(JSON.stringify({
      type: 'position_update', entity_id: id, x: pos.x, y: pos.y,
      timestamp: Date.now(), client_id: 'adversarial-page2'
    }))
  }, { id: entity_id, pos: { x: 900, y: 900 } }),
])

await sleep(500)  // Allow server reconciliation

// Check both clients agree on final position
pos1 = await page.evaluate(id => {
  const scene = window.__PHASER_GAME__?.scene.getScenes(true)[0]
  return scene?.getEntityById?.(id)?.getPosition?.() || null
}, entity_id)

pos2 = await page2.evaluate(id => {
  const scene = window.__PHASER_GAME__?.scene.getScenes(true)[0]
  return scene?.getEntityById?.(id)?.getPosition?.() || null
}, entity_id)

If pos1 && pos2:
  If abs(pos1.x - pos2.x) > 5 OR abs(pos1.y - pos2.y) > 5:
    record vulnerability {
      type: 'desync', severity: 'high',
      description: `Clients disagree on entity ${entity_id} position after conflicting updates`,
      reproduction_steps: [
        `Client 1 sends position_update x=100,y=100 for entity ${entity_id}`,
        `Client 2 simultaneously sends position_update x=900,y=900 for same entity`,
        `After 500ms: Client 1 sees ${JSON.stringify(pos1)}, Client 2 sees ${JSON.stringify(pos2)}`
      ]
    }

await context2.close()
```

### 5.7 Suite 6: Memory Bomb

```
// Spawn 1000 entities via game API, monitor heap

// Capture baseline heap
baseline_heap = await page.evaluate(() => {
  return performance.memory?.usedJSHeapSize || null
})

If baseline_heap === null:
  skip with note: 'performance.memory not available (non-Chromium context)'

// Spawn entities in batches of 100
entity_ids = []
for batch in range(10):
  new_ids = await page.evaluate((batch_num) => {
    const scene = window.__PHASER_GAME__?.scene.getScenes(true)[0]
    if (!scene?.spawnEntity) return []
    const ids = []
    for (let i = 0; i < 100; i++) {
      const id = scene.spawnEntity({
        type: 'adversarial_entity',
        x: Math.random() * 800,
        y: Math.random() * 600,
      })
      ids.push(id)
    }
    return ids
  }, batch)
  entity_ids.push(...new_ids)
  
  heap_after_batch = await page.evaluate(() => performance.memory.usedJSHeapSize)
  
  // Check frame rate still acceptable (>30 FPS minimum under load)
  fps = await page.evaluate(() => window.__CURRENT_FPS__ || 60)
  If fps < 15:
    record vulnerability {
      type: 'perf_degradation', severity: 'high',
      description: `FPS dropped to ${fps} after spawning ${(batch+1)*100} entities`
    }

// Final heap check
final_heap = await page.evaluate(() => performance.memory.usedJSHeapSize)
heap_growth_mb = (final_heap - baseline_heap) / (1024 * 1024)

HEAP_LIMIT_MB = 512  // Configurable via env ADVERSARIAL_HEAP_LIMIT_MB

If heap_growth_mb > HEAP_LIMIT_MB:
  record vulnerability {
    type: 'memory_overflow', severity: 'critical',
    description: `Heap grew by ${heap_growth_mb.toFixed(1)}MB spawning 1000 entities (limit: ${HEAP_LIMIT_MB}MB)`,
    reproduction_steps: [
      'Call scene.spawnEntity() 1000 times with arbitrary positions',
      `Heap grew from ${(baseline_heap/1024/1024).toFixed(1)}MB to ${(final_heap/1024/1024).toFixed(1)}MB`
    ]
  }
elif heap_growth_mb > HEAP_LIMIT_MB * 0.7:
  record vulnerability {
    type: 'memory_overflow', severity: 'medium',
    description: `Heap approaching limit: grew ${heap_growth_mb.toFixed(1)}MB (limit: ${HEAP_LIMIT_MB}MB)`
  }

// Cleanup spawned entities
await page.evaluate((ids) => {
  const scene = window.__PHASER_GAME__?.scene.getScenes(true)[0]
  ids.forEach(id => scene?.destroyEntity?.(id))
}, entity_ids)
```

### 5.8 Teardown and Report Assembly

```
1. Close Playwright browser context (saves video)
2. Upload Playwright trace to R2:
   key: traces/{job_id}/adversarial-{test_run_id}.zip
   public: false (internal access only)
3. Stop local HTTP server
4. Compute severity roll-up:
   severity = max(vulnerability.severity for all vulnerabilities) or 'none'
5. Set approved = (severity !== 'critical')
6. Assemble AdversarialReport
7. Write final Redis state:
   { status: 'complete', severity, approved, tests_passed, tests_total }
8. Publish report to NATS: agents.adversarial-agent.orchestrator.test_result
9. Persist to PostgreSQL agent_episodes:
   INSERT INTO agent_episodes (episode_id, agent_id, job_id, episode_type, data, created_at)
   VALUES (test_run_id, agent_id, job_id, 'adversarial_report', report_json, now())
10. End OpenTelemetry root span
```

---

## 6. Memory Model

### 6.1 Working Memory (Redis)

```
Key pattern:  agent:{agent_id}:state:{job_id}
TTL:          86400 seconds (24 hours)
Data type:    Redis JSON (ReJSON module)

Schema:
{
  "status": "queued" | "initializing" | "running" | "complete" | "failed",
  "started_at": "ISO8601",
  "updated_at": "ISO8601",
  "current_suite": "fuzzing" | "physics" | "rapid_input" | "save_system" | "multiplayer" | "memory" | null,
  "suites_completed": ["fuzzing", ...],
  "suites_remaining": ["physics", ...],
  "vulnerabilities_found": number,
  "highest_severity": "none" | "low" | "medium" | "high" | "critical",
  "tests_passed": number,
  "tests_total": number,
  "playwright_pid": number | null,
  "http_server_port": number | null,
  "retry_count": number
}
```

**Update frequency:** Written at the start and completion of each suite. Also written every 30 seconds as a heartbeat update to `updated_at`.

**Crash recovery:** If an agent instance restarts mid-test, it reads the Redis state, identifies `suites_completed`, and resumes from the next suite rather than restarting all suites.

### 6.2 Episodic Memory (PostgreSQL)

```sql
-- Row written once upon completion of each full test run
INSERT INTO agent_episodes (
  episode_id,          -- UUID of this test run
  agent_id,            -- string identifier of the agent instance
  job_id,              -- UUID of the game job
  episode_type,        -- 'adversarial_report'
  data,                -- JSONB: full AdversarialReport
  severity,            -- string: rolled-up severity for fast queries
  approved,            -- boolean
  created_at,          -- timestamptz
  vulnerabilities_count-- integer: denormalized for fast dashboards
) VALUES (...);

-- Vulnerabilities stored separately for cross-job analytics
INSERT INTO adversarial_vulnerabilities (
  vulnerability_id,    -- UUID
  job_id,
  test_run_id,
  type,
  severity,
  suite,
  description,
  reproduction_steps,  -- JSONB array
  created_at
) VALUES (...) ON CONFLICT DO NOTHING;
```

**Retention:** Episodes retained for 90 days, then archived to cold storage (R2 Glacier-equivalent). Vulnerability analytics table retained indefinitely for aggregate trend analysis.

---

## 7. Retry Strategy

| Scenario | Retry Behavior |
|---|---|
| NATS message processing failure | JetStream consumer redelivers after `ack_wait: 30s`. Max redelivery: 3 |
| Game initialization timeout (>15s) | Retry once with fresh browser context. If second attempt also times out: emit `type: 'freeze', severity: 'critical'` and complete report |
| Individual suite crash (agent process fault) | Re-run failed suite from Redis checkpoint. Attempt 1 retry per suite |
| Playwright browser crash | Kill orphaned Playwright processes, launch new browser, re-run current suite |
| NATS publish failure for result | Retry publish with exponential backoff: 1s, 2s, 4s, 8s. After 4 failures: write to Redis key `agent:{agent_id}:outbox:{job_id}` for orchestrator polling |
| Redis write failure | Log to stdout as WARN. Continue execution — Redis state is advisory, not blocking |
| R2 trace upload failure | Log as WARN. Report emitted without `playwright_trace_url`. Non-blocking |

**Global max retries:** 3 attempts per job invocation (tracked in `agent:{agent_id}:state:{job_id}.retry_count`). After 3rd failure: publish to `agents.failures` NATS topic.

---

## 8. Failure Recovery

### 8.1 Agent Process Death (Pod Crash / OOM Kill)

1. Kubernetes `livenessProbe` detects pod down
2. New pod starts, reads Redis state for any `status: 'running'` keys claimed by the dead agent
3. Agent checks `updated_at` timestamp: if older than 5 minutes, the previous agent is considered dead
4. Agent takes ownership by updating Redis key with its own `agent_id`
5. Resumes from `suites_completed` — skips completed suites, re-runs current and remaining
6. If game bundle no longer in memory (ephemeral): re-requests from orchestrator via `agents.adversarial-agent.orchestrator.bundle_request`

### 8.2 Playwright Zombie Processes

```bash
# Cleanup script run on pod startup
pkill -f "chromium" || true
pkill -f "playwright" || true
rm -rf /tmp/playwright-* /tmp/adv-*
```

### 8.3 Full Escalation Path

```
Attempt 1: Normal execution
Attempt 2: Fresh Playwright context, all suites re-run
Attempt 3: Minimal mode — only run suites 1 (fuzzing) and 4 (save_system), skip others
After attempt 3: 
  - Publish to agents.failures:
    { job_id, agent_id, error: 'max_retries_exceeded', context: {...} }
  - Orchestrator routes to platform.human_review queue
  - PagerDuty alert: severity P3 (non-blocking for production, blocks for critical-path jobs)
```

### 8.4 Partial Report Emission

If the agent exhausts retries but has completed ≥ 2 suites, it emits a **partial report** marked `partial: true` with results from completed suites only. The orchestrator decides whether to proceed with partial approval or block. Policy: jobs with <4 suites completed are blocked.

---

## 9. Observability Hooks

### 9.1 OpenTelemetry Spans

```
Root span: adversarial-agent.test_run
  Tags:
    agent.id:     string (e.g., "adversarial-agent-07")
    agent.type:   "adversarial"
    job.id:       UUID
    step.name:    "test_run"
    priority:     "normal" | "high"

  Child spans (one per suite):
    adversarial-agent.suite.{suite_name}
      Tags:
        suite.name:         string
        suite.tests_total:  int
        suite.tests_passed: int
        suite.duration_ms:  int
        suite.vulnerabilities_found: int

  Child span: adversarial-agent.report_publish
    Tags:
      report.severity:      string
      report.approved:      bool
      report.tests_passed:  int
      report.tests_total:   int
      publish.destination:  "nats:agents.adversarial-agent.orchestrator.test_result"
```

### 9.2 Metrics (Prometheus via OpenTelemetry Collector)

```
adversarial_agent_tests_total{suite, result}          # Counter
adversarial_agent_vulnerabilities_found{severity}     # Counter
adversarial_agent_suite_duration_seconds{suite}       # Histogram (buckets: 1,5,10,30,60)
adversarial_agent_job_duration_seconds                # Histogram
adversarial_agent_approved_total                      # Counter
adversarial_agent_blocked_total                       # Counter
adversarial_agent_retries_total{suite, reason}        # Counter
adversarial_agent_active_jobs                         # Gauge (up/down per job start/end)
```

### 9.3 Structured Logs

All logs are JSON, shipped via Fluentbit to Loki:

```json
{
  "ts": "2026-05-20T16:30:00.123Z",
  "level": "INFO",
  "agent_id": "adversarial-agent-07",
  "job_id": "550e8400-e29b-41d4-a716-446655440000",
  "suite": "fuzzing",
  "event": "suite_complete",
  "tests_passed": 97,
  "tests_failed": 3,
  "duration_ms": 12450,
  "trace_id": "4bf92f3577b34da6a3ce929d0e0e4736"
}
```

**Log levels:** DEBUG (per-key press in fuzzing), INFO (suite start/end, vulnerability found), WARN (non-fatal failures), ERROR (suite crash, unrecoverable state).

### 9.4 Alerting Rules

```yaml
# Prometheus alerting rules
- alert: AdversarialAgentHighBlockRate
  expr: rate(adversarial_agent_blocked_total[5m]) > 0.3
  for: 5m
  labels:
    severity: warning
  annotations:
    summary: ">30% of games are being blocked by adversarial testing"

- alert: AdversarialAgentSuiteTimeout
  expr: adversarial_agent_suite_duration_seconds{quantile="0.99"} > 120
  for: 2m
  labels:
    severity: critical
  annotations:
    summary: "Adversarial test suites taking >2 minutes at p99"
```

---

## 10. Communication Protocol

### 10.1 Inbound Messages

| Subject | Publisher | Message Type | Action |
|---|---|---|---|
| `agents.orchestrator.adversarial-agent.test_request` | orchestrator | `test_request` | Begin test run |
| `agents.orchestrator.adversarial-agent.cancel` | orchestrator | `cancel` | Abort current run, emit partial report |
| `agents.orchestrator.adversarial-agent.bundle_response` | orchestrator | `bundle_response` | Receive re-fetched bundle for crash recovery |

### 10.2 Outbound Messages

| Subject | Subscriber | Message Type | Trigger |
|---|---|---|---|
| `agents.adversarial-agent.orchestrator.test_result` | orchestrator | `test_result` | Test run complete (success or partial) |
| `agents.adversarial-agent.orchestrator.bundle_request` | orchestrator | `bundle_request` | Bundle needed for crash recovery |
| `agents.adversarial-agent.orchestrator.heartbeat` | orchestrator | `heartbeat` | Every 30s during active test run |
| `agents.failures` | orchestrator | `failure` | After max retries exceeded |

### 10.3 Message Schemas

**Heartbeat:**
```json
{
  "message_type": "heartbeat",
  "agent_id": "adversarial-agent-07",
  "job_id": "UUID",
  "status": "running",
  "current_suite": "physics",
  "suites_completed": ["fuzzing"],
  "tests_passed": 97,
  "tests_total": 113,
  "timestamp": "ISO8601"
}
```

**Failure:**
```json
{
  "message_type": "failure",
  "agent_id": "adversarial-agent-07",
  "agent_type": "adversarial",
  "job_id": "UUID",
  "error_type": "max_retries_exceeded | suite_crash | initialization_timeout",
  "error_message": "string",
  "retry_count": 3,
  "suites_completed": ["fuzzing", "save_system"],
  "context": {
    "last_suite": "physics",
    "playwright_exit_code": 1
  },
  "timestamp": "ISO8601"
}
```

### 10.4 NATS Configuration

```yaml
subject_prefix:  agents.adversarial-agent
stream:          AGENT_TASKS
consumer_name:   adversarial-agent-consumer
deliver_policy:  all
ack_policy:      explicit
ack_wait:        30s
max_deliver:     4          # 1 original + 3 retries
max_ack_pending: 10         # = max_concurrent
filter_subject:  agents.orchestrator.adversarial-agent.*
```

---

## 11. Dependency Map

### 11.1 Runtime Dependencies (Required)

| Dependency | Type | Usage | Failure Impact |
|---|---|---|---|
| NATS JetStream | Message broker | Consume test requests, publish results | **Critical** — agent cannot start without NATS |
| Redis (ioredis) | Working memory | State tracking, crash recovery | **High** — agent runs but loses crash recovery capability |
| PostgreSQL (pg) | Episodic memory | Persist reports | **Medium** — report is still published to NATS; DB write retried async |
| Playwright (Chromium) | Browser automation | Execute all test suites | **Critical** — no tests possible without browser |
| Cloudflare R2 (S3-compatible) | Object storage | Upload traces, reports | **Low** — tests run, report published without trace URL |
| OpenTelemetry SDK | Observability | Spans and metrics | **Low** — agent runs; observability silently degraded |

### 11.2 Service Dependencies (Upstream Agents)

| Agent | Relationship | Data Exchanged |
|---|---|---|
| `implementer-agent` | Upstream producer | Provides `GameBundle` for testing |
| `optimization-agent` | Upstream producer | Provides optimized `GameBundle` for re-testing |
| `synthesizer-agent` | Upstream producer | Provides merged `GameBundle` for testing |
| `orchestrator` | Controller | Routes jobs, receives results, handles escalations |

### 11.3 Service Dependencies (Downstream Consumers)

| Consumer | Relationship | Data Consumed |
|---|---|---|
| `deployment-agent` | Downstream consumer | Reads `approved: true` before proceeding |
| `orchestrator` | Result consumer | Routes based on `severity` and `approved` fields |
| `qa-agent` | Sibling consumer | May receive `AdversarialReport` for combined QA summary |

### 11.4 Infrastructure Dependencies

| Resource | Specification |
|---|---|
| CPU | 2 vCPU per concurrent instance (Playwright is CPU-intensive during fuzzing) |
| Memory | 2 GB RAM per instance (Playwright Chromium baseline ~500 MB) |
| Ephemeral disk | 500 MB per instance (Playwright video recordings, trace files) |
| Network | Outbound to R2 (HTTPS), inbound NATS |
| Kubernetes namespace | `ai-agents` |
| Max concurrent | 10 (enforced by NATS `max_ack_pending: 10`) |

### 11.5 Dependency Initialization Order

```
1. Redis connection (required for state write-on-start)
2. NATS connection (required for message consumption)
3. PostgreSQL connection pool (async, non-blocking startup)
4. OpenTelemetry tracer initialization
5. NATS consumer subscription (begins receiving messages)
6. Playwright browser binary verification (fail fast if missing)
```
