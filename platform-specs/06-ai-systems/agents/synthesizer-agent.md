# Agent Specification: synthesizer-agent

**Version:** 1.0.0  
**Last Updated:** 2026-05-20  
**Owner:** AI Systems Platform Team  
**Classification:** Bundle Integration Agent

---

## 1. Purpose

The `synthesizer-agent` merges the outputs of two to five parallel `implementer-agent` instances into a single, internally consistent `GameBundle`. Parallel implementation is used when the orchestrator decomposes a large game specification into independent workstreams — typically by scene partition, render layer, or additive feature module — and dispatches each workstream to a separate implementer. The synthesizer is the integration point that combines these parallel artifacts before downstream testing and deployment.

The agent must produce a merged bundle that:
- Has no duplicate asset keys pointing to different content
- Has no duplicate Phaser scene keys
- Has no JavaScript variable collisions across bundle namespaces
- Maintains a valid dependency graph (no circular references introduced by merging)
- Passes a structural integrity check (all relative imports resolve within the merged bundle)

The synthesizer operates one of three merge strategies (`scene_partition`, `layer_merge`, `additive`) selected by the orchestrator based on how the original game spec was decomposed. It resolves all conflicts described in the incoming `conflict_map` and escalates any unresolvable conflicts to the orchestrator before emitting a partial result.

---

## 2. Trigger Conditions

**Inbound NATS subject:**
```
agents.orchestrator.synthesizer-agent.merge_request
Stream:   AGENT_TASKS
Durable:  synthesizer-agent-consumer
```

| Trigger | Publisher | Condition |
|---|---|---|
| `implementer.all_parallel_complete` | orchestrator | All parallel implementer jobs for a given `parent_job_id` are done |
| `manual.merge_request` | orchestrator | Human-initiated re-merge (e.g., after partial fix) |
| `synthesizer.retry` | orchestrator | Previous merge attempt failed with unresolvable conflicts that have since been patched |

**Trigger payload:**

```json
{
  "message_type": "merge_request",
  "job_id": "<UUID>",
  "parent_job_id": "<UUID>",
  "bundles": ["<GameBundle>", "..."],
  "merge_strategy": "scene_partition | layer_merge | additive",
  "conflict_map": [
    {
      "file": "game.js",
      "bundles": ["bundle_id_0", "bundle_id_1"],
      "conflict_type": "variable_name | scene_key | asset_key"
    }
  ],
  "bundle_priorities": [0, 1, 2],
  "correlation_id": "<UUID>"
}
```

`bundle_priorities`: array of integers (0 = highest priority), used for `additive` last-write-wins resolution. If omitted, priority is assumed equal to bundle index (bundle[0] = highest).

---

## 3. Inputs

```typescript
interface MergeRequest {
  job_id: UUID;
  parent_job_id: UUID;                    // The orchestrator job that spawned the implementers
  bundles: GameBundle[];                  // 2 to 5 bundles; validated on receipt
  merge_strategy: MergeStrategy;
  conflict_map: ConflictEntry[];
  bundle_priorities?: number[];           // Priority per bundle index; lower = higher priority
}

type MergeStrategy = 'scene_partition' | 'layer_merge' | 'additive';

interface ConflictEntry {
  file: string;                           // Relative path where conflict exists
  bundles: [string, string];              // Exactly two bundle IDs in conflict
  conflict_type: ConflictType;
}

type ConflictType = 'variable_name' | 'scene_key' | 'asset_key';

interface GameBundle {
  bundle_id: string;                      // Unique ID for this bundle instance
  entry_point: string;
  files: BundleFile[];
  assets: AssetManifest;
  manifest: BundleManifest;
}

interface BundleManifest {
  engine: 'phaser3';
  engine_version: string;                 // Must match across all bundles — validation step
  scene_registry: SceneEntry[];          // All Phaser scenes declared
  render_layers: RenderLayerDef[];       // Layer ownership (for layer_merge strategy)
  global_vars: string[];                 // Top-level JS variable names declared
  exports: string[];                     // Values exported to window or module.exports
}

interface AssetManifest {
  images: AssetEntry[];
  atlases: AssetEntry[];
  audio: AssetEntry[];
  tilemaps: AssetEntry[];
}

interface AssetEntry {
  key: string;                           // Phaser asset key
  path: string;                          // Relative path to asset file
  checksum: string;                      // SHA-256 of asset content
}
```

**Validation on receipt (before any merging):**
1. `bundles.length` must be in [2, 5] — reject with error if outside range
2. All bundles must declare the same `engine_version` — reject if mismatched
3. All `bundle_id` values must be unique — reject if duplicate
4. `conflict_map` entries must reference valid `bundle_id` values — reject if not

---

## 4. Outputs

```typescript
interface MergeResult {
  job_id: UUID;
  parent_job_id: UUID;
  agent_id: string;
  merged_bundle: GameBundle | null;       // null if unresolvable conflicts blocked merge
  conflicts_resolved: number;
  conflicts_unresolvable: ConflictEntry[];
  merge_report: MergeReport;
  status: 'complete' | 'partial' | 'failed';
  created_at: string;                     // ISO 8601
}

interface MergeReport {
  strategy_used: MergeStrategy;
  files_merged: number;                   // Count of files included in merged bundle
  files_conflicted: number;               // Count of files that had ≥1 conflict
  resolution_actions: ResolutionAction[];
  asset_deduplication: AssetDeduplication;
  dependency_validation: DependencyValidationResult;
  merge_duration_ms: number;
}

interface ResolutionAction {
  conflict_type: ConflictType;
  file: string;
  action: 'namespace_prefix' | 'scene_key_prefix' | 'asset_key_deduplicate' | 'asset_key_rename' | 'last_write_wins';
  original: string;                       // Original identifier
  resolved: string;                       // Resolved identifier
  bundle_source: string;                  // Which bundle the resolved value came from
}

interface AssetDeduplication {
  identical_assets_deduplicated: number;  // Same checksum, same key → kept once
  divergent_assets_renamed: number;       // Same key, different checksum → renamed with prefix
}

interface DependencyValidationResult {
  all_imports_resolve: boolean;
  unresolved_imports: string[];           // Any import paths that do not resolve in merged bundle
  circular_dependencies: string[][];      // Any cycles introduced
}
```

**Output publication:**
- NATS: `agents.synthesizer-agent.orchestrator.merge_result`
- PostgreSQL: `agent_episodes` table, `episode_type = 'merge_result'`
- R2: `bundles/{parent_job_id}/merged-{job_id}/` (full merged bundle files)
- R2: `reports/{job_id}/synthesizer-{job_id}.json` (MergeReport JSON)

---

## 5. Workflow

### 5.1 Initialization

```
1. Consume NATS message from AGENT_TASKS stream; ACK only after successful Redis write
2. Validate inputs (engine_version match, bundle count, bundle_id uniqueness)
   On validation failure: NACK message, publish error to agents.failures
3. Write Redis state:
   key:   agent:{agent_id}:state:{job_id}
   value: { status: 'initializing', strategy: merge_strategy, bundle_count: N, started_at: ISO8601 }
   TTL:   86400s
4. Start OpenTelemetry root span:
   name: synthesizer-agent.merge
   tags: { agent.id, agent.type: 'synthesizer', job.id, step.name: 'init', strategy: merge_strategy }
```

### 5.2 Pre-Merge Analysis

Before any file-level merging, the agent builds a complete picture of conflicts across all bundles:

```
For each bundle B in bundles:
  global_var_index[B.bundle_id] = B.manifest.global_vars
  scene_key_index[B.bundle_id]  = B.manifest.scene_registry.map(s => s.key)
  asset_key_index[B.bundle_id]  = B.assets.images + B.assets.atlases + ...

// Detect all conflicts (including ones not in conflict_map — it may be incomplete)
detected_conflicts = []

// Variable name conflicts: any var declared in >1 bundle
For each var_name in union(all global_var_index values):
  declaring_bundles = bundles where global_var_index[bundle_id].includes(var_name)
  If declaring_bundles.length > 1:
    detected_conflicts.push({ conflict_type: 'variable_name', identifier: var_name, bundles: declaring_bundles })

// Scene key conflicts
For each scene_key in union(all scene_key_index values):
  declaring_bundles = bundles where scene_key_index[bundle_id].includes(scene_key)
  If declaring_bundles.length > 1:
    detected_conflicts.push({ conflict_type: 'scene_key', identifier: scene_key, bundles: declaring_bundles })

// Asset key conflicts (same key, different checksum = divergent)
For each asset_key in union(all asset_key_index keys):
  entries = all AssetEntry where key = asset_key across all bundles
  checksums = unique(entries.map(e => e.checksum))
  If checksums.length > 1:
    detected_conflicts.push({ conflict_type: 'asset_key', identifier: asset_key, bundles: ..., divergent: true })
  Elif entries.length > 1 and checksums.length === 1:
    // Same asset, same content — deduplicate (not a conflict)
    deduplication_list.push(asset_key)

// Merge detected_conflicts with conflict_map (union, deduplicating by identifier+conflict_type)
full_conflict_list = union(detected_conflicts, conflict_map)
```

### 5.3 Strategy Execution: scene_partition

Used when each bundle owns a distinct set of Phaser scenes with no shared global state.

```
ASSUMPTION: Each bundle's scenes reference only assets declared in that bundle.

Step 1: Build the unified scene registry
  merged_scene_registry = []
  For each bundle B (index i):
    For each scene S in B.manifest.scene_registry:
      // Check for key conflict
      If S.key in merged_scene_registry.keys:
        // Apply resolution: prefix with bundle index
        S.key = `b${i}_${S.key}`
        record ResolutionAction { conflict_type: 'scene_key', action: 'scene_key_prefix', original: original_key, resolved: S.key }
      merged_scene_registry.push(S)

Step 2: Merge scene files
  For each bundle B (index i):
    For each file F in B.files where F corresponds to a scene class:
      // Rename scene key references in file content
      For each conflict in full_conflict_list where type='scene_key' and B.bundle_id in bundles:
        F.content = F.content.replaceAll(original_key, resolved_key)
      merged_files.push(F with path prefixed: scenes/b{i}/{F.path})

Step 3: Merge asset manifests
  merged_assets = resolve_asset_conflicts(all bundles' assets, deduplication_list)
  // See §5.6 for resolve_asset_conflicts

Step 4: Build unified entry point
  // Generate new index.html that references all scene files and the unified scene registry
  Generate: merged_index.html
    <script src="phaser.min.js"></script>
    <script src="scenes/b0/scene1.js"></script>
    <script src="scenes/b1/scene2.js"></script>
    ... (all scene files)
    <script src="main.js"></script>  // Generated: registers all scenes in merged_scene_registry

Step 5: Generate main.js
  const config = {
    type: Phaser.AUTO,
    scene: [B0_Scene1, B0_Scene2, B1_Scene3, ...],  // Class references from step 2
    ...physics config from game_spec...
  }
  const game = new Phaser.Game(config)
```

### 5.4 Strategy Execution: layer_merge

Used when bundles own different render layers of the same game world (background rendering, entity rendering, UI overlay).

```
ASSUMPTION: All bundles share the same scene keys. Each bundle only writes to its declared render layers.

Step 1: Validate layer ownership — no two bundles declare the same layer
  For each layer_name in union(all manifest.render_layers.map(l => l.name)):
    owning_bundles = bundles where render_layers includes layer_name
    If owning_bundles.length > 1:
      full_conflict_list.push({ conflict_type: 'layer_ownership', ... })
      // This is UNRESOLVABLE — cannot auto-resolve layer ownership conflicts
      conflicts_unresolvable.push(...)
      escalate_to_orchestrator(conflict)

Step 2: For each scene (assumed shared key across bundles):
  merged_scene_class = new GeneratedPhaserScene(scene_key)
  
  For each bundle B in layer_priority_order (background → entities → UI):
    layer_code = B.files.find(f => f is_layer_implementation_for(scene_key, B.render_layers))
    // Extract layer's create() and update() code blocks via AST parsing
    layer_create_block = extract_function_body(layer_code, 'create')
    layer_update_block = extract_function_body(layer_code, 'update')
    
    // Inject into merged scene with layer depth offset
    merged_scene_class.create_blocks.push({
      layer: B.render_layers[0].name,
      depth_offset: B.render_layers[0].base_depth,  // e.g., background=0, entities=100, UI=1000
      code: layer_create_block
    })
    merged_scene_class.update_blocks.push(layer_update_block)
  
  // Generate merged scene file from accumulated blocks
  merged_scene_file = codegen_scene_file(merged_scene_class)

Step 3: Resolve variable conflicts across layers
  For each conflict in full_conflict_list where type='variable_name':
    For each affected file: apply namespace prefix b{bundle_index}_{var_name}
    record ResolutionAction

Step 4: Merge assets (same as scene_partition Step 3)
```

### 5.5 Strategy Execution: additive

Used when bundles are feature additions layered on a base bundle (e.g., bundle[0] = base game, bundle[1] = achievements module, bundle[2] = analytics module).

```
ASSUMPTION: bundle[0] (or highest priority by bundle_priorities) is the base. Others extend it.

Step 1: Order bundles by priority (lower value = higher priority = applied last = wins)
  ordered_bundles = sort(bundles, key=bundle_priorities)

Step 2: For each file path in union(all bundle.files paths):
  If file appears in only one bundle: include as-is
  If file appears in multiple bundles:
    // Last-write-wins by priority order
    winner = ordered_bundles.last bundle that contains this file
    record ResolutionAction { action: 'last_write_wins', bundle_source: winner.bundle_id }
    merged_files[path] = winner's version of the file

Step 3: Resolve all variable/scene conflicts via namespace prefix (same as scene_partition)

Step 4: Merge entry_point (index.html)
  // Combine all <script> tags, deduplicate same-src entries
  merged_scripts = union(all bundles' script tags)
  // Sort: base scripts first, then additive feature scripts
  merged_index.html = generate with merged_scripts

Step 5: Merge asset manifests
```

### 5.6 Asset Conflict Resolution (All Strategies)

```typescript
function resolve_asset_conflicts(
  all_assets: AssetEntry[][],
  deduplication_list: string[]
): { merged: AssetEntry[], actions: ResolutionAction[] } {

  merged_assets: AssetEntry[] = []
  actions: ResolutionAction[] = []
  seen_keys: Map<string, AssetEntry> = new Map()

  for (const [bundle_index, bundle_assets] of all_assets.entries()) {
    for (const asset of bundle_assets) {
      if (!seen_keys.has(asset.key)) {
        seen_keys.set(asset.key, asset)
        merged_assets.push(asset)
      } else {
        const existing = seen_keys.get(asset.key)!

        if (existing.checksum === asset.checksum) {
          // Identical content → deduplicate silently
          // The first occurrence is kept; this one is dropped
          // (Already counted in deduplication_list)
        } else {
          // Divergent content: rename with bundle index prefix
          const renamed_key = `b${bundle_index}_${asset.key}`
          const renamed_asset = { ...asset, key: renamed_key }
          merged_assets.push(renamed_asset)
          seen_keys.set(renamed_key, renamed_asset)

          actions.push({
            conflict_type: 'asset_key',
            file: asset.path,
            action: 'asset_key_rename',
            original: asset.key,
            resolved: renamed_key,
            bundle_source: `bundle_${bundle_index}`
          })

          // Rewrite all references to this key in bundle's files
          // (applied during file merge step)
          register_asset_rewrite(bundle_index, asset.key, renamed_key)
        }
      }
    }
  }

  return { merged: merged_assets, actions }
}
```

### 5.7 Post-Merge Validation

```
1. Import resolution check:
   For each JS file in merged_bundle:
     Parse import/require statements (regex + simple AST)
     For each import_path:
       If import_path.startsWith('./') or import_path.startsWith('../'):
         resolved = resolve_relative(file.path, import_path)
         If resolved not in merged_bundle.files.map(f => f.path):
           unresolved_imports.push(resolved)

2. Circular dependency check:
   Build dependency graph: for each file, edges to all its imports
   Run DFS cycle detection (Tarjan's algorithm)
   If cycles found: circular_dependencies = cycles

3. Scene registry completeness:
   For each scene_class referenced in main.js (via new Phaser.Game config):
     Verify the class is defined in at least one merged file

4. If unresolved_imports OR circular_dependencies:
   Set status = 'partial'
   Emit merge_result with status='partial', escalate unresolved to orchestrator
```

### 5.8 Teardown and Report Assembly

```
1. Upload merged bundle files to R2: bundles/{parent_job_id}/merged-{job_id}/
2. Upload MergeReport JSON to R2: reports/{job_id}/synthesizer-{job_id}.json
3. Assemble MergeResult object
4. Update Redis state to 'complete' or 'partial'
5. Publish to NATS: agents.synthesizer-agent.orchestrator.merge_result
6. Insert into PostgreSQL agent_episodes
7. End OpenTelemetry root span
```

---

## 6. Memory Model

### 6.1 Working Memory (Redis)

```
Key:   agent:{agent_id}:state:{job_id}
TTL:   86400 seconds
Type:  Redis JSON

Schema:
{
  "status": "queued" | "initializing" | "analyzing" | "merging" | "validating" | "complete" | "partial" | "failed",
  "strategy": "scene_partition" | "layer_merge" | "additive",
  "bundle_count": number,
  "bundles_analyzed": number,
  "files_merged": number,
  "conflicts_detected": number,
  "conflicts_resolved": number,
  "conflicts_unresolvable": number,
  "started_at": "ISO8601",
  "updated_at": "ISO8601",
  "retry_count": number,
  "r2_upload_progress": {
    "total_files": number,
    "uploaded_files": number
  }
}
```

**Crash recovery:** R2 upload progress is tracked so interrupted uploads resume at the correct offset. Files already uploaded are not re-uploaded (checked via R2 HEAD request before PUT).

### 6.2 Episodic Memory (PostgreSQL)

```sql
INSERT INTO agent_episodes (
  episode_id,
  agent_id,
  job_id,
  parent_job_id,
  episode_type,            -- 'merge_result'
  data,                    -- JSONB: full MergeResult
  status,                  -- 'complete' | 'partial' | 'failed'
  strategy_used,           -- denormalized for queries
  conflicts_resolved,      -- denormalized
  conflicts_unresolvable,  -- denormalized
  created_at
) VALUES (...);
```

**Additional table for conflict analytics:**

```sql
INSERT INTO merge_conflicts (
  conflict_id,
  job_id,
  conflict_type,
  identifier,              -- variable name, scene key, or asset key
  bundles_involved,        -- JSONB: bundle_id array
  resolution,              -- 'namespace_prefix' | 'scene_key_prefix' | 'asset_key_rename' | 'last_write_wins' | 'unresolvable'
  resolved_identifier,
  created_at
) VALUES (...);
```

---

## 7. Retry Strategy

| Scenario | Retry Behavior |
|---|---|
| NATS message consumption failure | JetStream redelivery after `ack_wait: 30s`, max 3 redeliveries |
| Input validation failure | No retry — NACK message, publish structured error to `agents.failures` |
| AST parsing failure on a bundle file | Attempt regex-based fallback extraction. If also fails: mark file as unresolvable, continue with remaining files |
| R2 upload failure | Retry with exponential backoff: 2s, 4s, 8s, 16s. After 4 failures: mark upload as deferred, complete merge without R2 URL, retry upload async |
| NATS result publish failure | Retry 3x with 1s backoff. After failure: persist to Redis outbox key `agent:{agent_id}:outbox:{job_id}` for orchestrator poll |
| PostgreSQL write failure | Retry 3x async. Non-blocking. Log as WARN |
| Unresolvable conflicts detected | Do NOT retry — emit partial result immediately, escalate to orchestrator |

**Global retry cap:** 3 full merge attempts per `job_id`. Tracked in Redis `retry_count`.

---

## 8. Failure Recovery

### 8.1 Interrupted Merge (Pod Crash)

1. New pod starts; scans Redis for `status: 'merging'` or `status: 'validating'` keys
2. Reads `r2_upload_progress` to determine which files were already uploaded
3. Re-runs merge from the beginning (merge operations are idempotent; already-uploaded files are skipped via HEAD check)
4. If merge was in `validating` phase: the intermediate merged files exist in memory (re-built) or in a temp R2 prefix `bundles/{parent_job_id}/merged-{job_id}/.tmp/`

### 8.2 Unresolvable Conflict Escalation

```
When conflicts_unresolvable.length > 0:
  1. Emit partial MergeResult (status: 'partial') with:
     - conflicts_unresolvable array
     - All resolved conflicts listed in merge_report
     - merged_bundle: null (or partial merged bundle if only some files affected)
  2. Publish to NATS: agents.synthesizer-agent.orchestrator.escalation_required
     Payload: { job_id, conflicts_unresolvable, suggestion: 'reassign_implementer' }
  3. Orchestrator decides:
     Option A: Re-run specific implementer-agent instances with conflict hints
     Option B: Route to human review
     Option C: Override resolution manually and re-trigger merge
```

### 8.3 Full Failure Path

```
After 3 failed merge attempts:
  Publish to agents.failures:
  {
    job_id, agent_id, agent_type: 'synthesizer',
    error_type: 'max_retries_exceeded',
    bundles_involved: bundle_ids[],
    merge_strategy,
    last_error: string
  }
  → Orchestrator routes to platform.human_review
  → PagerDuty alert (P3 by default, P2 if job is marked high_priority)
```

---

## 9. Observability Hooks

### 9.1 OpenTelemetry Spans

```
Root span: synthesizer-agent.merge
  Tags: agent.id, agent.type: 'synthesizer', job.id, strategy, bundle_count

  Child: synthesizer-agent.pre_merge_analysis
    Tags: conflicts_detected, scenes_total, assets_total, vars_total

  Child: synthesizer-agent.strategy_execution
    Tags: strategy, files_processed, files_conflicted

  Child: synthesizer-agent.asset_resolution
    Tags: deduplicated, renamed

  Child: synthesizer-agent.post_merge_validation
    Tags: unresolved_imports, circular_deps_found

  Child: synthesizer-agent.r2_upload
    Tags: files_uploaded, total_bytes, upload_duration_ms

  Child: synthesizer-agent.result_publish
    Tags: status, conflicts_resolved, conflicts_unresolvable
```

### 9.2 Metrics

```
synthesizer_agent_merge_duration_seconds{strategy}         # Histogram
synthesizer_agent_conflicts_detected_total{type}           # Counter
synthesizer_agent_conflicts_resolved_total{type, action}   # Counter
synthesizer_agent_conflicts_unresolvable_total{type}       # Counter
synthesizer_agent_files_merged_total                       # Counter
synthesizer_agent_assets_deduplicated_total                # Counter
synthesizer_agent_r2_upload_duration_seconds               # Histogram
synthesizer_agent_active_jobs                              # Gauge
synthesizer_agent_retries_total                            # Counter
```

### 9.3 Structured Logs (JSON via Fluentbit → Loki)

```json
{
  "ts": "ISO8601",
  "level": "INFO",
  "agent_id": "synthesizer-agent-03",
  "job_id": "UUID",
  "event": "conflict_resolved",
  "conflict_type": "variable_name",
  "identifier": "playerSpeed",
  "action": "namespace_prefix",
  "resolved": "b1_playerSpeed",
  "file": "game.js",
  "trace_id": "string"
}
```

---

## 10. Communication Protocol

### 10.1 Inbound Messages

| Subject | Message Type | Payload |
|---|---|---|
| `agents.orchestrator.synthesizer-agent.merge_request` | `merge_request` | `MergeRequest` |
| `agents.orchestrator.synthesizer-agent.cancel` | `cancel` | `{ job_id, reason }` |
| `agents.orchestrator.synthesizer-agent.conflict_override` | `conflict_override` | `{ job_id, overrides: ConflictResolutionOverride[] }` |

**conflict_override** allows a human or orchestrator to manually specify resolutions for previously unresolvable conflicts, triggering a retry with those resolutions applied.

### 10.2 Outbound Messages

| Subject | Message Type | Trigger |
|---|---|---|
| `agents.synthesizer-agent.orchestrator.merge_result` | `merge_result` | Merge complete (success or partial) |
| `agents.synthesizer-agent.orchestrator.escalation_required` | `escalation_required` | Unresolvable conflicts detected |
| `agents.synthesizer-agent.orchestrator.heartbeat` | `heartbeat` | Every 30s during merge |
| `agents.failures` | `failure` | After max retries exceeded |

### 10.3 NATS Configuration

```yaml
subject_prefix:  agents.synthesizer-agent
stream:          AGENT_TASKS
consumer_name:   synthesizer-agent-consumer
ack_policy:      explicit
ack_wait:        60s          # Merging large bundles can take up to 60s
max_deliver:     4
max_ack_pending: 5            # = max_concurrent
filter_subject:  agents.orchestrator.synthesizer-agent.*
```

---

## 11. Dependency Map

### 11.1 Runtime Dependencies

| Dependency | Usage | Failure Impact |
|---|---|---|
| NATS JetStream | Consume requests, publish results | **Critical** |
| Redis | Working memory, crash recovery, upload progress | **High** |
| PostgreSQL | Episodic memory | **Medium** |
| Cloudflare R2 | Merged bundle storage | **High** — downstream agents (adversarial, deployment) read from R2 |
| acorn / @babel/parser | AST parsing of JS files for conflict detection | **High** — fallback to regex if AST parsing fails |
| esbuild (library mode) | Bundle integrity validation, circular dep detection | **Medium** |
| OpenTelemetry SDK | Observability | **Low** |

### 11.2 Upstream Agent Dependencies

| Agent | Relationship | Data Provided |
|---|---|---|
| `implementer-agent` (×2-5) | Upstream producers | `GameBundle` instances to be merged |
| `orchestrator` | Controller | Routes merge requests, receives results |

### 11.3 Downstream Agent Dependencies

| Agent | Relationship | Data Consumed |
|---|---|---|
| `adversarial-agent` | Downstream consumer | Receives merged `GameBundle` for testing |
| `optimization-agent` | Downstream consumer | May receive merged `GameBundle` for optimization |
| `deployment-agent` | Downstream consumer | Deploys merged `GameBundle` |

### 11.4 Infrastructure Requirements

| Resource | Specification |
|---|---|
| CPU | 1 vCPU per instance |
| Memory | 1 GB RAM per instance (large bundles with many files) |
| Ephemeral disk | 200 MB per instance (temp files during merge) |
| Max concurrent | 5 (enforced by NATS `max_ack_pending: 5`) |
| Kubernetes namespace | `ai-agents` |
