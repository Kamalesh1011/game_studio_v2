# Agent Specification: optimization-agent

**Version:** 1.0.0  
**Last Updated:** 2026-05-20  
**Owner:** AI Systems Platform Team  
**Classification:** Code Quality Agent

---

## 1. Purpose

The `optimization-agent` improves the runtime performance of generated game code before deployment. It receives a `GameBundle` plus a `PlaywrightPerformanceTrace` produced by the `tester-agent`, identifies concrete bottlenecks across five performance dimensions, applies targeted code transformations, and emits an optimized bundle alongside a precise report quantifying every change.

The agent operates entirely on the static source code and the performance trace — it does not run the game itself (that is the tester-agent's domain). All optimizations are **deterministic, reversible code transformations** applied to the bundle files. Each transformation is individually recorded with before/after snippets so the orchestrator or human reviewer can audit or roll back specific changes.

The agent targets five distinct problem classes:
1. **Unused asset loading** — dead assets inflating load time and bundle size
2. **Inefficient render loops** — quadratic complexity in `update()` functions
3. **Garbage collection pressure** — transient object allocation inside hot loops
4. **Texture atlas misses** — individual image loads that should be batched
5. **Bundle size** — unminified/un-treeshaken output

Only `optimization_targets` listed in the request are processed; if none are specified, all five run.

---

## 2. Trigger Conditions

**Inbound NATS subject:**
```
agents.orchestrator.optimization-agent.optimize_request
Stream:   AGENT_TASKS
Durable:  optimization-agent-consumer
```

| Trigger | Publisher | Condition |
|---|---|---|
| `game.bundle.tested` | `tester-agent` | Performance profile available from test run |
| `game.bundle.merged` | `synthesizer-agent` | Merged bundle optionally routed through optimization |
| `manual.optimize_request` | `orchestrator` | Human-initiated re-optimization (e.g., after spec change) |

**Trigger payload:**

```json
{
  "message_type": "optimize_request",
  "job_id": "<UUID>",
  "game_bundle": "<GameBundle>",
  "performance_profile": "<PlaywrightPerformanceTrace>",
  "optimization_targets": ["fps", "memory", "load_time", "bundle_size"],
  "optimization_budget_ms": 120000,
  "correlation_id": "<UUID>"
}
```

`optimization_budget_ms`: total time budget for all optimizations (default 120s). Agent skips remaining passes if budget is exceeded.

---

## 3. Inputs

```typescript
interface OptimizeRequest {
  job_id: UUID;
  game_bundle: GameBundle;
  performance_profile: PlaywrightPerformanceTrace;
  optimization_targets: OptimizationTarget[];
  optimization_budget_ms?: number;         // Default: 120000
}

type OptimizationTarget = 'fps' | 'memory' | 'load_time' | 'bundle_size';

interface PlaywrightPerformanceTrace {
  trace_id: string;
  job_id: UUID;
  metrics: PerformanceMetrics;
  resource_timings: ResourceTiming[];
  heap_snapshots: HeapSnapshot[];
  frame_timings: FrameTiming[];            // RAF timestamps for FPS calculation
  console_warnings: string[];
}

interface PerformanceMetrics {
  avg_fps: number;                         // Measured over 30s gameplay
  p95_fps: number;                         // 95th percentile FPS
  min_fps: number;
  heap_used_mb: number;                    // Peak heap usage
  heap_growth_rate_mb_per_min: number;     // Memory leak indicator
  load_time_ms: number;                    // Time to first interactive frame
  tti_ms: number;                          // Time to interactive
  total_bundle_size_bytes: number;         // Sum of all loaded JS/CSS/HTML
  total_asset_size_bytes: number;          // Sum of all loaded images/audio
}

interface ResourceTiming {
  url: string;
  initiator_type: 'script' | 'img' | 'audio' | 'fetch' | 'xmlhttprequest';
  duration_ms: number;
  transfer_size_bytes: number;
  used: boolean;                           // Whether the resource was actually referenced post-load
}

interface HeapSnapshot {
  timestamp_ms: number;                    // Relative to game start
  used_js_heap_size: number;
  total_js_heap_size: number;
  object_counts: Record<string, number>;   // Type → count snapshot
}

interface FrameTiming {
  timestamp_ms: number;
  frame_duration_ms: number;              // time between RAF callbacks
}
```

**Validation on receipt:**
- `game_bundle.files` must not be empty
- `performance_profile.metrics` must be present
- `optimization_targets` must contain at least one element (or default to all four)

---

## 4. Outputs

```typescript
interface OptimizeResult {
  job_id: UUID;
  agent_id: string;
  optimization_id: UUID;
  optimized_bundle: GameBundle;
  optimization_report: OptimizationReport;
  status: 'complete' | 'partial' | 'no_changes';
  created_at: string;                      // ISO 8601
}

interface OptimizationReport {
  changes: Change[];
  perf_delta: PerfMetrics;
  optimization_score: number;              // 0.0 – 1.0; composite improvement index
  passes_run: OptimizationTarget[];
  passes_skipped: OptimizationTarget[];    // Skipped due to budget or irrelevance
  budget_consumed_ms: number;
}

interface Change {
  type: OptimizationTarget;
  file: string;                            // Relative path in bundle
  line: number;                            // Line in ORIGINAL file where change was applied
  description: string;                     // Human-readable explanation
  before: string;                          // Original code snippet (max 20 lines)
  after: string;                           // Replacement code snippet (max 20 lines)
  estimated_impact: ChangeImpact;
}

interface ChangeImpact {
  fps_delta_estimate: number | null;       // Estimated FPS improvement
  memory_delta_mb_estimate: number | null; // Estimated MB reduction
  load_time_delta_ms_estimate: number | null;
  bundle_size_delta_bytes_estimate: number | null;
}

interface PerfMetrics {
  fps_delta: number;                        // Positive = improvement
  memory_delta_mb: number;                  // Negative = reduction (improvement)
  load_time_delta_ms: number;               // Negative = reduction (improvement)
  bundle_size_delta_bytes: number;          // Negative = reduction (improvement)
  baseline: PerformanceMetrics;             // From input performance_profile
}
```

**Note on `perf_delta`:** The agent cannot run the game, so `fps_delta` and `memory_delta_mb` are **estimates** derived from static analysis heuristics calibrated against historical optimization runs. `load_time_delta_ms` and `bundle_size_delta_bytes` are **exact** — computed from the actual difference in file sizes before and after transformation.

**optimization_score formula:**
```
fps_improvement      = clamp(fps_delta / max(baseline.avg_fps * 0.2, 1), 0, 1)
memory_improvement   = clamp(-memory_delta_mb / max(baseline.heap_used_mb * 0.3, 1), 0, 1)
load_improvement     = clamp(-load_time_delta_ms / max(baseline.load_time_ms * 0.3, 1), 0, 1)
size_improvement     = clamp(-bundle_size_delta_bytes / max(baseline.total_bundle_size_bytes * 0.2, 1), 0, 1)

optimization_score   = (fps_improvement * 0.35) + (memory_improvement * 0.30) + (load_improvement * 0.20) + (size_improvement * 0.15)
```

**Output publication:**
- NATS: `agents.optimization-agent.orchestrator.optimize_result`
- PostgreSQL: `agent_episodes`, `episode_type = 'optimize_result'`
- R2: `bundles/{job_id}/optimized-{optimization_id}/` (full optimized bundle)
- R2: `reports/{job_id}/optimization-{optimization_id}.json`

---

## 5. Workflow

### 5.1 Initialization

```
1. Consume NATS message from AGENT_TASKS stream
2. Validate inputs
3. Write Redis state:
   key:   agent:{agent_id}:state:{job_id}
   value: { status: 'initializing', targets: [...], started_at: ISO8601 }
   TTL:   86400s
4. Start OpenTelemetry root span:
   name: optimization-agent.optimize
   tags: { agent.id, agent.type: 'optimization', job.id, targets: [...] }
5. Deep-clone input bundle into working_bundle (all changes applied to working_bundle)
6. Record baseline file sizes: Map<path, size_bytes>
```

### 5.2 Pass 1: Unused Asset Removal (`load_time`, `bundle_size`)

```
GOAL: Remove Phaser.Loader calls for assets that are never used in scene code.

Step 1: Build loader call inventory
  For each JS file F in working_bundle:
    Parse F.content using regex:
      loader_calls = F.content.matchAll(
        /this\.load\.(image|atlas|audio|tilemapTiledJSON|spritesheet)\s*\(\s*['"]([^'"]+)['"]/g
      )
    For each match (loader_call):
      loaded_assets[match[2]] = {
        key: match[2],
        type: match[1],
        file: F.path,
        line: line_number_at(F.content, match.index),
        full_call_text: extract_full_statement(F.content, match.index)
      }

Step 2: Build asset usage inventory
  For each JS file F in working_bundle:
    For each asset_key in loaded_assets.keys():
      // Search for usage: add(), create(), createStaticGroup() with this key
      usage_patterns = [
        RegExp(`this\\.add\\.(?:image|sprite|bitmapText|tileSprite)\\s*\\([^)]*['"]${key}['"]`),
        RegExp(`this\\.physics\\.add\\.(?:sprite|image)\\s*\\([^)]*['"]${key}['"]`),
        RegExp(`this\\.add\\.tilemap\\s*\\(\\s*['"]${key}['"]`),
        RegExp(`['"]${key}['"]`),  // Fallback: any string reference to key
      ]
      For each pattern:
        If F.content.search(pattern) !== -1:
          used_assets.add(asset_key)
          break

Step 3: Also check resource_timings for empirical usage
  // Playwright reported which resources were actually loaded and used
  For each ResourceTiming rt in performance_profile.resource_timings:
    If !rt.used AND rt.initiator_type in ['img', 'audio']:
      // Extract asset key from URL
      asset_key_from_url = extract_asset_key(rt.url)
      If asset_key_from_url: empirically_unused.add(asset_key_from_url)

Step 4: Compute unused = loaded_assets.keys() \ used_assets \ required_assets_from_spec
  // required_assets_from_spec: asset keys from game_spec that must be loaded
  unused_assets = loaded_assets.keys().filter(k => !used_assets.has(k))
  
  // Cross-validate with empirical data: only remove if BOTH static analysis AND Playwright agree
  // This prevents false positives from dynamic string construction
  confirmed_unused = unused_assets.filter(k => empirically_unused.has(k))

Step 5: Remove confirmed unused loader calls
  For each asset_key in confirmed_unused:
    entry = loaded_assets[asset_key]
    original_content = working_bundle.files[entry.file].content
    // Remove the loader call line (full statement including semicolon)
    new_content = remove_statement(original_content, entry.full_call_text)
    working_bundle.files[entry.file].content = new_content
    
    changes.push({
      type: 'load_time',
      file: entry.file,
      line: entry.line,
      description: `Removed unused asset loader: this.load.${entry.type}('${asset_key}', ...)`,
      before: entry.full_call_text,
      after: '// [removed: unused asset]',
      estimated_impact: {
        load_time_delta_ms_estimate: -(asset_size_bytes / avg_bandwidth_bytes_per_ms),
        bundle_size_delta_bytes_estimate: -asset_size_bytes
      }
    })
  
  // Also remove the physical asset files from bundle if not referenced by any other asset key
  For each asset_key in confirmed_unused:
    asset_path = working_bundle.assets.find(a => a.key === asset_key)?.path
    If asset_path AND no other loader references this path:
      delete working_bundle.files[asset_path]
      working_bundle.assets = working_bundle.assets.filter(a => a.key !== asset_key)
```

### 5.3 Pass 2: Inefficient Render Loop Rewriting (`fps`)

```
GOAL: Detect O(n²) patterns in update() functions and rewrite to O(n).

Pattern Detection — getAll() inside update loop:
  For each JS file F in working_bundle:
    AST = parse(F.content)  // Using acorn or @babel/parser
    
    For each FunctionDeclaration/MethodDefinition where name === 'update':
      update_body = AST node body
      
      // Pattern: calling getAll()/getChildren()/getMatching() inside the update function body
      // with no caching
      getall_calls = find_calls_in_body(update_body, [
        'getAll', 'getChildren', 'getMatching', 'getGroup', 'getActive'
      ])
      
      For each getall_call:
        // Check if the result is stored in a variable declared INSIDE update()
        // (vs. a class property — that would be pre-cached)
        parent_scope = getall_call.parent_scope
        If parent_scope === update_body:
          // This is O(n²): called every frame, linear scan every call
          
          // Build fix: hoist to class-level property, initialize in create()
          var_name = getall_call.result_variable_name || 'cachedEntities'
          class_name = find_parent_class(AST, getall_call)
          create_method = find_method(class_name, 'create')
          
          // Generate fix
          class_property_init = `this._${var_name} = ${reconstruct_call(getall_call)};`
          update_replacement  = `this._${var_name}`
          
          // Apply transformation
          new_content = apply_transform(F.content, {
            in_create: { insert_after: 'super.create?.()' if present, code: class_property_init },
            in_update: { replace: getall_call.source_text, with: update_replacement }
          })
          working_bundle.files[F.path].content = new_content
          
          changes.push({
            type: 'fps',
            file: F.path,
            line: getall_call.loc.line,
            description: `Hoisted ${getall_call.callee.name}() out of update() loop to class property`,
            before: `update() { const entities = this.${getall_call.callee.name}(); ... }`,
            after:  `create() { this._entities = this.${getall_call.callee.name}(); }\nupdate() { const entities = this._entities; ... }`,
            estimated_impact: {
              fps_delta_estimate: estimate_fps_gain_from_hoist(entity_count_from_profile)
            }
          })

// fps_delta_estimate heuristic:
// Based on historical data: each hoisted getAll() in a scene with ~N entities
// saves approximately N * 0.003ms per frame (linear scan cost at ~300 entities/ms)
// avg_fps_gain = (N * 0.003ms) / frame_time_ms * 60  (in FPS)
```

### 5.4 Pass 3: GC Pressure Reduction (`memory`)

```
GOAL: Eliminate transient object allocation inside update() hot path.

Detection patterns:
  Pattern A: `new Vector2(x, y)` or `new Phaser.Math.Vector2(x, y)` inside update()
  Pattern B: `new Object()` or object literals `{}` created and not assigned to class property
  Pattern C: Array literals `[]` created inside update() for scratch space
  Pattern D: `.split()`, `.map()`, `.filter()` called on strings/arrays inside update()

For each pattern found in update() body:
  
  // Determine if this object is truly transient (not returned, not stored beyond frame)
  If is_transient(ast_node):
    
    // Object pool fix for Vector2:
    If pattern === 'Vector2':
      // In create(): allocate pool
      pool_init = `this._vec2Pool = new Phaser.Math.Vector2(0, 0);`
      
      // In update(): replace new Vector2(x, y) with pool object reuse
      original  = `new Phaser.Math.Vector2(${args})`
      pool_usage = `this._vec2Pool.set(${args})`
      
      Apply transformation to working_bundle
      
    // Object literal fix: hoist and clear/reset each frame
    Elif pattern === 'object_literal' OR pattern === 'array_literal':
      // Hoist declaration to class constructor or create()
      // In update(): just reset the properties instead of re-creating
      original_obj = `const scratch = {};`
      hoisted = `// In create(): this._scratch = {};`
      update_reset = `// In update(): Object.assign(this._scratch, {}); // or manual property reset`
      
      Apply transformation

    changes.push({
      type: 'memory',
      file: F.path,
      line: ast_node.loc.line,
      description: `Object pool pattern applied: ${pattern} allocation hoisted from update()`,
      before: original_snippet,
      after: pool_snippet,
      estimated_impact: {
        memory_delta_mb_estimate: -estimate_gc_pressure_reduction(allocation_rate_from_heap_snapshots)
      }
    })

// GC pressure estimation:
// From HeapSnapshot object_counts: count of Vector2/Object instances
// delta_per_frame = (peak_count - baseline_count) / frame_count_between_snapshots
// gc_pressure_mb_estimate = delta_per_frame * avg_object_size_bytes / 1MB
```

### 5.5 Pass 4: Texture Atlas Batching (`load_time`, `fps`)

```
GOAL: Detect multiple individual image loads that could be a single atlas.

Step 1: Find all this.load.image() calls in preload()/create()
  individual_loads: Map<string, { key, path, width?, height? }> = {}
  
  For each JS file F:
    All matches of /this\.load\.image\s*\(\s*['"]([^'"]+)['"]\s*,\s*['"]([^'"]+)['"]/g
    → individual_loads[key] = { key, path }

Step 2: Group by directory proximity
  // Images from the same directory are atlas candidates
  directory_groups: Map<string, string[]> = {}
  For each {key, path} in individual_loads.values():
    dir = dirname(path)
    directory_groups[dir] = directory_groups[dir] || []
    directory_groups[dir].push(key)

Step 3: Identify atlas opportunity groups (≥3 images in same directory)
  atlas_candidates = directory_groups.entries()
    .filter(([dir, keys]) => keys.length >= 3)

Step 4: For each atlas candidate group:
  atlas_key = `atlas_${sanitize(dir)}`
  
  // Generate TexturePacker config for this group
  texturepacker_config = {
    "algorithm": "MaxRects",
    "maxWidth": 2048,
    "maxHeight": 2048,
    "padding": 2,
    "allowRotation": false,
    "outputFormat": "png",
    "dataFormat": "json",
    "images": keys.map(k => individual_loads[k].path)
  }
  
  // Write TexturePacker config to bundle
  config_path = `assets/atlases/${atlas_key}.tpsheet`
  working_bundle.files[config_path] = {
    path: config_path,
    content: JSON.stringify(texturepacker_config, null, 2),
    mime_type: 'application/json',
    checksum: sha256(content)
  }
  
  // Replace individual load calls with single atlas load
  For each JS file F containing any of these load.image calls:
    For each key in atlas_candidate_keys:
      F.content = F.content.replace(
        /this\.load\.image\s*\(\s*['"]${key}['"]\s*,[^)]+\)/,
        ''  // Remove individual load
      )
    // Insert atlas load (once, in preload)
    insert_before_end_of_preload(F,
      `this.load.atlas('${atlas_key}', 'assets/atlases/${atlas_key}.png', 'assets/atlases/${atlas_key}.json');`
    )
    // Replace all usage references: 'key' → { key: atlas_key, frame: 'key' }
    For each usage_key in atlas_candidate_keys:
      F.content = replace_texture_references(F.content, usage_key, atlas_key, usage_key)
  
  changes.push({
    type: 'load_time',
    file: affected_files[0],
    line: first_load_call_line,
    description: `Batched ${keys.length} individual image loads into atlas '${atlas_key}'`,
    before: keys.map(k => `this.load.image('${k}', '...')`).join('\n'),
    after: `this.load.atlas('${atlas_key}', '...png', '...json')`,
    estimated_impact: {
      load_time_delta_ms_estimate: -(keys.length - 1) * avg_http_round_trip_ms,
      fps_delta_estimate: estimate_atlas_fps_gain(keys.length)
    }
  })
```

### 5.6 Pass 5: Bundle Size Minification (`bundle_size`)

```
GOAL: Run esbuild to minify and treeshake all JS files; measure size delta.

Step 1: Write bundle JS files to temp directory
  tmp_dir = `/tmp/opt-${job_id}/`
  For each JS file F in working_bundle:
    write(tmp_dir + F.path, F.content)

Step 2: Run esbuild
  const esbuild = require('esbuild')
  
  result = await esbuild.build({
    entryPoints: [tmp_dir + working_bundle.entry_point.replace('.html', '.js')],
    bundle: true,
    minify: true,
    treeShaking: true,
    format: 'iife',
    outdir: tmp_dir + 'dist/',
    external: ['phaser'],  // Phaser loaded via CDN; do not bundle
    metafile: true,
    write: true,
  })
  
  // Read esbuild output
  For each output_file in result.metafile.outputs:
    output_content = readFile(output_file.path)
    output_path = output_file.path.replace(tmp_dir + 'dist/', '')
    
    // Record size delta vs. corresponding original file
    original_size = sum(
      result.metafile.outputs[output_file.path].inputs.keys()
        .map(input => original_file_sizes[normalize(input)])
    )
    new_size = output_file.bytes
    
    working_bundle.files[output_path] = {
      path: output_path,
      content: output_content,
      mime_type: 'application/javascript',
      checksum: sha256(output_content)
    }
  
  total_before = sum(original_file_sizes.values() for JS files)
  total_after  = sum(result.metafile.outputs values bytes)
  
  changes.push({
    type: 'bundle_size',
    file: 'dist/game.js',  // esbuild output
    line: 0,
    description: `esbuild minify+treeshake: ${total_before} → ${total_after} bytes (${((1 - total_after/total_before)*100).toFixed(1)}% reduction)`,
    before: `// Original JS: ${(total_before/1024).toFixed(1)} KB across ${js_file_count} files`,
    after:  `// Minified JS: ${(total_after/1024).toFixed(1)} KB (1 bundle)`,
    estimated_impact: {
      load_time_delta_ms_estimate: -(total_before - total_after) / avg_bandwidth_bytes_per_ms,
      bundle_size_delta_bytes_estimate: -(total_before - total_after)
    }
  })

Step 3: Cleanup temp directory
  rm -rf /tmp/opt-${job_id}/
```

### 5.7 PerfMetrics Calculation and Report Assembly

```
// Compute exact bundle_size_delta
original_total_bytes = sum(original_file_sizes.values())
optimized_total_bytes = sum(working_bundle.files.map(f => Buffer.byteLength(f.content, 'utf8')))
bundle_size_delta = optimized_total_bytes - original_total_bytes  // Negative = reduction

// Estimate fps_delta from changes
fps_delta_estimate = sum(changes
  .filter(c => c.type === 'fps')
  .map(c => c.estimated_impact.fps_delta_estimate || 0))

// Estimate memory_delta_mb from changes
memory_delta_estimate = sum(changes
  .filter(c => c.type === 'memory')
  .map(c => c.estimated_impact.memory_delta_mb_estimate || 0))

// Estimate load_time_delta
load_time_delta_estimate = sum(changes
  .map(c => c.estimated_impact.load_time_delta_ms_estimate || 0))

perf_delta = {
  fps_delta:              fps_delta_estimate,
  memory_delta_mb:        memory_delta_estimate,
  load_time_delta_ms:     load_time_delta_estimate,
  bundle_size_delta_bytes: bundle_size_delta,
  baseline:               performance_profile.metrics
}

// Upload optimized bundle to R2
await upload_bundle_to_r2(working_bundle, `bundles/${job_id}/optimized-${optimization_id}/`)

// Write report to R2
report_json = JSON.stringify({ job_id, changes, perf_delta, optimization_score, ... })
await upload_to_r2(`reports/${job_id}/optimization-${optimization_id}.json`, report_json)

// Publish result to NATS
await nats.publish('agents.optimization-agent.orchestrator.optimize_result', JSON.stringify(result))

// Insert into PostgreSQL
await db.query(INSERT INTO agent_episodes ...)

// Update Redis state
await redis.json.set(`agent:${agent_id}:state:${job_id}`, '$', { status: 'complete', ... })
```

---

## 6. Memory Model

### 6.1 Working Memory (Redis)

```
Key:   agent:{agent_id}:state:{job_id}
TTL:   86400s
Type:  Redis JSON

Schema:
{
  "status": "queued" | "initializing" | "pass_unused_assets" | "pass_render_loops" | "pass_gc_pressure" | "pass_texture_atlas" | "pass_bundle_size" | "assembling" | "uploading" | "complete" | "failed",
  "targets": ["fps", "memory", ...],
  "passes_complete": ["load_time"],
  "passes_remaining": ["fps", "memory", "bundle_size"],
  "changes_recorded": number,
  "started_at": "ISO8601",
  "updated_at": "ISO8601",
  "budget_remaining_ms": number,
  "r2_upload_progress": { "total_files": number, "uploaded_files": number },
  "retry_count": number
}
```

### 6.2 Episodic Memory (PostgreSQL)

```sql
INSERT INTO agent_episodes (
  episode_id,          -- optimization_id UUID
  agent_id,
  job_id,
  episode_type,        -- 'optimize_result'
  data,                -- JSONB: full OptimizeResult
  optimization_score,  -- float: denormalized
  bundle_size_delta,   -- integer: denormalized (bytes)
  passes_run,          -- JSONB: array of targets
  created_at
) VALUES (...);

INSERT INTO optimization_changes (
  change_id,           -- UUID
  optimization_id,
  job_id,
  type,                -- OptimizationTarget
  file,
  line_number,
  description,
  fps_delta_estimate,
  memory_delta_estimate,
  load_time_delta_estimate,
  bundle_size_delta,
  created_at
) VALUES (...);
```

---

## 7. Retry Strategy

| Scenario | Behavior |
|---|---|
| AST parse failure on a file | Skip that file for AST-dependent passes (render loop, GC pressure). Apply regex-only passes. Record `change.description: 'AST parse failed; skipped for this file'` |
| esbuild failure | Log WARN, skip bundle_size pass, continue with other passes |
| R2 upload failure | Retry 4× with exponential backoff (2s, 4s, 8s, 16s). After failure: emit result without R2 URL, include base64-encoded bundle in NATS message (only if <5MB) |
| Budget exceeded mid-pass | Stop current pass at current file, skip remaining passes, mark them as `passes_skipped` |
| NATS publish failure | Retry 3×. After failure: write result to Redis outbox |
| Full job failure after 3 attempts | Publish to `agents.failures`, orchestrator escalates |

**No-op detection:** If `changes` array is empty after all passes, emit `status: 'no_changes'` — the bundle is already optimized. This is a valid successful state.

---

## 8. Failure Recovery

### 8.1 Pod Crash Recovery

1. New pod reads Redis state — identifies `status` indicates which pass was in progress
2. Reads `passes_complete` to know which passes produced valid changes
3. Reconstruction: the working bundle is in-memory (lost on crash). Re-run only the incomplete passes against the original `game_bundle` input (re-applied changes from completed passes are re-derived deterministically from the same input)
4. If R2 upload was interrupted: use `r2_upload_progress` to skip already-uploaded files (HEAD check)

### 8.2 Transformation Safety Guard

Before overwriting any bundle file, the agent writes the original to Redis:
```
Key:   agent:{agent_id}:original:{job_id}:{file_path_sha256}
TTL:   3600s
Value: original file content (base64)
```

This allows rollback of any individual transformation by the orchestrator if the adversarial-agent reports a new regression.

### 8.3 Full Escalation Path

```
3 failures → agents.failures → platform.human_review → PagerDuty P3
```

---

## 9. Observability Hooks

### 9.1 OpenTelemetry Spans

```
Root: optimization-agent.optimize
  Tags: agent.id, agent.type, job.id, targets

  Child: optimization-agent.pass.unused_assets
    Tags: loaded_assets, used_assets, unused_confirmed, removed

  Child: optimization-agent.pass.render_loops
    Tags: files_analyzed, patterns_found, patterns_fixed

  Child: optimization-agent.pass.gc_pressure
    Tags: allocations_found, pools_created

  Child: optimization-agent.pass.texture_atlas
    Tags: individual_loads, atlas_groups, atlases_generated

  Child: optimization-agent.pass.bundle_size
    Tags: original_bytes, optimized_bytes, reduction_percent

  Child: optimization-agent.r2_upload
    Tags: files_uploaded, total_bytes, duration_ms

  Child: optimization-agent.result_publish
    Tags: changes_total, optimization_score, status
```

### 9.2 Metrics

```
optimization_agent_pass_duration_seconds{pass}             # Histogram
optimization_agent_changes_applied_total{type}             # Counter
optimization_agent_bundle_size_reduction_bytes             # Histogram
optimization_agent_fps_delta_estimate                      # Histogram
optimization_agent_memory_delta_estimate_mb                # Histogram
optimization_agent_optimization_score                      # Histogram (buckets: 0.1..1.0)
optimization_agent_no_changes_total                        # Counter
optimization_agent_active_jobs                             # Gauge
optimization_agent_budget_exceeded_total                   # Counter
```

### 9.3 Structured Logs

```json
{
  "ts": "ISO8601",
  "level": "INFO",
  "agent_id": "optimization-agent-04",
  "job_id": "UUID",
  "event": "pass_complete",
  "pass": "render_loops",
  "patterns_fixed": 3,
  "files_modified": 2,
  "duration_ms": 1234,
  "trace_id": "string"
}
```

---

## 10. Communication Protocol

### 10.1 Inbound Messages

| Subject | Message Type | Action |
|---|---|---|
| `agents.orchestrator.optimization-agent.optimize_request` | `optimize_request` | Begin optimization |
| `agents.orchestrator.optimization-agent.cancel` | `cancel` | Abort, emit partial result |
| `agents.orchestrator.optimization-agent.rollback` | `rollback` | Restore original for specific change_id |

### 10.2 Outbound Messages

| Subject | Message Type | Trigger |
|---|---|---|
| `agents.optimization-agent.orchestrator.optimize_result` | `optimize_result` | Optimization complete |
| `agents.optimization-agent.orchestrator.heartbeat` | `heartbeat` | Every 30s |
| `agents.failures` | `failure` | Max retries exceeded |

### 10.3 NATS Configuration

```yaml
subject_prefix:  agents.optimization-agent
stream:          AGENT_TASKS
consumer_name:   optimization-agent-consumer
ack_policy:      explicit
ack_wait:        180s          # esbuild + large bundle analysis can take >60s
max_deliver:     4
max_ack_pending: 10
filter_subject:  agents.orchestrator.optimization-agent.*
```

---

## 11. Dependency Map

### 11.1 Runtime Dependencies

| Dependency | Usage | Failure Impact |
|---|---|---|
| NATS JetStream | Consume requests, publish results | **Critical** |
| Redis | State, original file backup for rollback | **High** |
| PostgreSQL | Episodic memory | **Medium** |
| Cloudflare R2 | Optimized bundle storage | **High** |
| acorn / @babel/parser | JS AST parsing for passes 2 and 3 | **Medium** (regex fallback) |
| esbuild (npm) | Bundle minification (pass 5) | **Medium** (pass skipped) |
| OpenTelemetry SDK | Observability | **Low** |

### 11.2 Upstream Agents

| Agent | Provides |
|---|---|
| `tester-agent` | `PlaywrightPerformanceTrace` |
| `implementer-agent` | `GameBundle` (directly, pre-test) |
| `synthesizer-agent` | Merged `GameBundle` |

### 11.3 Downstream Agents

| Agent | Consumes |
|---|---|
| `adversarial-agent` | Optimized `GameBundle` for re-testing |
| `deployment-agent` | Optimized `GameBundle` for deployment |

### 11.4 Infrastructure Requirements

| Resource | Specification |
|---|---|
| CPU | 2 vCPU per instance (esbuild is CPU-intensive) |
| Memory | 1 GB RAM per instance |
| Ephemeral disk | 500 MB (esbuild output, temp bundle files) |
| Max concurrent | 10 |
| Kubernetes namespace | `ai-agents` |
