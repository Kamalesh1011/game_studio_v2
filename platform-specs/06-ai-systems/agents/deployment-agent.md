# Agent Specification: deployment-agent

**Version:** 1.0.0  
**Last Updated:** 2026-05-20  
**Owner:** AI Systems Platform Team  
**Classification:** Infrastructure Delivery Agent

---

## 1. Purpose

The `deployment-agent` is the final stage of the game creation pipeline. It packages a validated, approved `GameBundle` into a live, publicly accessible web game hosted on the platform's sandbox infrastructure. The agent is responsible for the full delivery lifecycle: bundle validation, asset and code upload to CDN-backed object storage, Kubernetes sandbox provisioning, health verification, DNS registration, and user notification.

The agent handles two sandbox tiers:
- **Ephemeral** sandboxes: 24-hour TTL, used for development iteration and previews
- **Persistent** sandboxes: 720-hour (30-day) TTL, used for published/shared games

The agent is responsible for idempotent deployment — if re-triggered for an already-deployed job, it validates the existing sandbox is healthy and returns its URL without re-deploying. If the sandbox is unhealthy or expired, it re-deploys from the stored bundle artifacts.

The agent does **not** generate or modify game code. Its sole concern is reliable, fast, and observable infrastructure delivery.

---

## 2. Trigger Conditions

**Inbound NATS subject:**
```
agents.orchestrator.deployment-agent.deploy_request
Stream:   AGENT_TASKS
Durable:  deployment-agent-consumer
```

| Trigger | Publisher | Condition |
|---|---|---|
| `game.bundle.approved` | orchestrator (after adversarial-agent) | `AdversarialReport.approved === true` |
| `deploy.retry` | orchestrator | Previous deployment failed; retry authorized |
| `deploy.redeploy` | orchestrator | Sandbox expired; user requests redeploy |
| `manual.deploy_request` | orchestrator | Human-initiated deploy (e.g., for QA environment) |

**Trigger payload:**

```json
{
  "message_type": "deploy_request",
  "job_id": "<UUID>",
  "game_bundle": "<GameBundle>",
  "deploy_config": {
    "sandbox_tier": "ephemeral | persistent",
    "ttl_hours": 24,
    "region": "us-east | eu-west | ap-southeast",
    "custom_domain": "my-game.games.gamestudio.io"
  },
  "user_id": "<UUID>",
  "idempotency_key": "<UUID>",
  "correlation_id": "<UUID>"
}
```

**Idempotency:** If a request with the same `idempotency_key` has already been successfully processed, the agent returns the cached result without re-deploying.

---

## 3. Inputs

```typescript
interface DeployRequest {
  job_id: UUID;
  game_bundle: GameBundle;
  deploy_config: DeployConfig;
  user_id: UUID;
  idempotency_key: UUID;
}

interface DeployConfig {
  sandbox_tier: 'ephemeral' | 'persistent';
  ttl_hours: number;                         // ephemeral: max 24; persistent: max 720
  region: 'us-east' | 'eu-west' | 'ap-southeast';
  custom_domain?: string;                    // Optional custom subdomain; must pass DNS validation
}

interface GameBundle {
  entry_point: string;                       // Must be a relative path ending in .html
  files: BundleFile[];
  assets: AssetManifest;
  manifest: BundleManifest;
}

interface BundleFile {
  path: string;
  content: string;                           // UTF-8 or base64 for binary
  mime_type: string;
  checksum: string;                          // SHA-256 hex
}

interface BundleManifest {
  engine: 'phaser3';
  engine_version: string;
  scene_registry: SceneEntry[];
  dependencies: Dependency[];                // External scripts (e.g., Phaser CDN)
}
```

**Region → Infrastructure mapping:**

| Region | Kubernetes Cluster | R2 Bucket Region | Cloudflare DC |
|---|---|---|---|
| `us-east` | `gke-us-east1-prod` | `WNAM` | `ewr` / `iad` |
| `eu-west` | `gke-eu-west1-prod` | `WEUR` | `ams` / `lhr` |
| `ap-southeast` | `gke-ap-southeast1-prod` | `APAC` | `sin` / `nrt` |

---

## 4. Outputs

```typescript
interface DeployResult {
  job_id: UUID;
  agent_id: string;
  deploy_id: UUID;
  url: string;                               // e.g., https://abc123.games.gamestudio.io
  sandbox_id: string;                        // e.g., "gs-abc123" — Kubernetes deployment name
  status: 'live' | 'failed';
  deploy_duration_ms: number;
  asset_urls: string[];                      // Public CDN URLs for all uploaded assets
  bundle_urls: {
    html: string;                            // Public URL for index.html
    js: string[];                            // Public URLs for JS files
    css: string[];                           // Public URLs for CSS files
  };
  expires_at?: string;                       // ISO 8601 — only for ephemeral sandboxes
  sandbox_metadata: SandboxMetadata;
  created_at: string;                        // ISO 8601
}

interface SandboxMetadata {
  kubernetes_namespace: string;              // 'games'
  deployment_name: string;                   // e.g., 'gs-abc123'
  pod_count: number;                         // Replicas; typically 1 for ephemeral, 2 for persistent
  region: string;
  ingress_ip: string;                        // Load balancer IP
  health_endpoint: string;                   // e.g., https://abc123.games.gamestudio.io/health
  image: string;                             // Container image used (nginx-based static server)
  resource_requests: { cpu: string, memory: string };
}
```

**Output publication:**
- NATS: `agents.deployment-agent.orchestrator.deploy_result`
- NATS: `user.{user_id}.notifications` (user-facing notification)
- PostgreSQL: `agent_episodes`, `episode_type = 'deploy_result'`
- PostgreSQL: `sandboxes` table (live sandbox registry)

---

## 5. Workflow

### 5.1 Initialization

```
1. Consume NATS message from AGENT_TASKS stream
2. Check idempotency:
   cached = await redis.get(`deploy:idempotency:${idempotency_key}`)
   If cached:
     existing_result = JSON.parse(cached)
     // Verify sandbox is still live
     health = await GET ${existing_result.sandbox_metadata.health_endpoint} (timeout: 5s)
     If health.status === 200:
       // Re-publish cached result and ACK
       await nats.publish('agents.deployment-agent.orchestrator.deploy_result', existing_result)
       return  // Idempotent success
     Else:
       log INFO: 'Existing sandbox unhealthy; re-deploying'
       // Continue with full deploy flow
3. Validate inputs (see §5.2)
4. Write Redis state:
   key:   agent:{agent_id}:state:{job_id}
   value: { status: 'initializing', region, sandbox_tier, user_id, started_at: ISO8601 }
   TTL:   86400s
5. Generate sandbox_id: `gs-${job_id.split('-')[0]}`  // e.g., gs-550e8400
6. Start OpenTelemetry root span:
   name: deployment-agent.deploy
   tags: { agent.id, agent.type: 'deployment', job.id, step.name: 'init', region, sandbox_tier }
7. Record deploy_start_time = Date.now()
```

### 5.2 Step 1: Bundle Validation

```
Child span: deployment-agent.bundle_validation

// 1a: Entry point exists
If !game_bundle.files.find(f => f.path === game_bundle.entry_point):
  ABORT: { error: 'entry_point_missing', file: game_bundle.entry_point }

// 1b: All relative imports resolve within the bundle
file_paths = new Set(game_bundle.files.map(f => f.path))
For each JS/HTML file F in game_bundle.files:
  // Extract <script src="..."> tags and import '...' statements
  script_srcs = F.content.matchAll(/<script[^>]+src=["']([^"']+)["']/g)
                  .concat(F.content.matchAll(/(?:import|require)\s*\(?['"]([^'"]+)['"]/g))
  For each src in script_srcs:
    If src.startsWith('./') OR src.startsWith('../'):
      resolved_path = resolve_relative(F.path, src)
      If !file_paths.has(resolved_path) AND !src.startsWith('http'):
        unresolved_imports.push({ file: F.path, import: src, resolved: resolved_path })

If unresolved_imports.length > 0:
  ABORT: { error: 'unresolved_imports', imports: unresolved_imports }

// 1c: No circular dependencies (simple DFS)
dependency_graph = build_dependency_graph(game_bundle.files)
cycles = find_cycles_dfs(dependency_graph)
If cycles.length > 0:
  ABORT: { error: 'circular_dependencies', cycles }

// 1d: Entry HTML references at least one script file
html_scripts = extract_script_srcs(game_bundle.files.find(f => f.path === entry_point).content)
If html_scripts.length === 0:
  ABORT: { error: 'entry_html_no_scripts' }

// 1e: File checksum verification (detect transmission corruption)
For each file F in game_bundle.files:
  computed_checksum = sha256(F.content)
  If computed_checksum !== F.checksum:
    ABORT: { error: 'checksum_mismatch', file: F.path, expected: F.checksum, actual: computed_checksum }

log INFO: 'Bundle validation passed', { file_count, asset_count, unresolved: 0 }
Update Redis status: 'uploading_assets'
```

### 5.3 Step 2: Asset Upload to Cloudflare R2

```
Child span: deployment-agent.asset_upload

R2_ASSET_BUCKET = 'game-assets'
r2_prefix       = `${user_id}/${job_id}/`
r2_endpoint     = `https://${CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com`
cdn_base        = `https://assets.games.gamestudio.io/${user_id}/${job_id}`

asset_urls: string[] = []
upload_concurrency = 10  // Upload 10 assets in parallel

// Group asset files (images, audio, tilemaps) separately from JS/HTML
asset_files = game_bundle.files.filter(f => is_asset_file(f.mime_type))
  // is_asset_file: mime starts with image/ or audio/ or application/octet-stream for tilemaps

// Upload in parallel batches
For each batch of 10 in asset_files:
  await Promise.all(batch.map(async asset => {
    r2_key = r2_prefix + asset.path
    
    // Check if already uploaded (idempotency for retries)
    head_response = await HEAD r2_endpoint/${R2_ASSET_BUCKET}/${r2_key}
      Auth: AWS Signature V4 (CLOUDFLARE_R2_ACCESS_KEY_ID, CLOUDFLARE_R2_SECRET_ACCESS_KEY)
    
    If head_response.status === 200 AND head_response.headers['x-amz-meta-checksum'] === asset.checksum:
      // Already uploaded; skip
      asset_urls.push(`${cdn_base}/${asset.path}`)
      upload_skipped++
      return
    
    // Upload with public-read ACL and checksum metadata
    await PUT r2_endpoint/${R2_ASSET_BUCKET}/${r2_key}
      Auth: AWS Signature V4
      Headers:
        Content-Type:            asset.mime_type
        x-amz-acl:               public-read
        x-amz-meta-checksum:     asset.checksum
        x-amz-meta-job-id:       job_id
        Cache-Control:           public, max-age=86400, immutable  // Assets are content-addressed
      Body: Buffer.from(asset.content, asset.mime_type.startsWith('text') ? 'utf8' : 'base64')
    
    asset_urls.push(`${cdn_base}/${asset.path}`)
  }))

log INFO: 'Asset upload complete', { total: asset_files.length, uploaded, skipped: upload_skipped }
Update Redis: { asset_upload_complete: true, asset_count: asset_files.length }
```

### 5.4 Step 3: HTML/JS Upload to Cloudflare R2

```
Child span: deployment-agent.bundle_upload

R2_BUNDLE_BUCKET = 'game-bundles'
bundle_prefix    = `${user_id}/${job_id}/`
bundle_cdn_base  = `https://cdn.games.gamestudio.io/${user_id}/${job_id}`

code_files = game_bundle.files.filter(f => !is_asset_file(f.mime_type))
bundle_urls = { html: '', js: [], css: [] }

For each code_file in code_files:
  r2_key = bundle_prefix + code_file.path
  
  // HEAD check for idempotency
  head = await HEAD r2_endpoint/${R2_BUNDLE_BUCKET}/${r2_key}
  If head.status === 200 AND head.headers['x-amz-meta-checksum'] === code_file.checksum:
    // Already uploaded
    record_bundle_url(code_file, bundle_cdn_base)
    continue
  
  // Determine cache policy:
  // - JS files: long cache (content-addressed by checksum in filename or etag)
  // - HTML: short cache (may be re-deployed)
  cache_control = code_file.mime_type === 'text/html'
    ? 'public, max-age=60, must-revalidate'
    : 'public, max-age=31536000, immutable'
  
  await PUT r2_endpoint/${R2_BUNDLE_BUCKET}/${r2_key}
    Auth: AWS Signature V4
    Headers:
      Content-Type:        code_file.mime_type
      x-amz-acl:           public-read
      x-amz-meta-checksum: code_file.checksum
      x-amz-meta-job-id:   job_id
      Cache-Control:       cache_control
    Body: Buffer.from(code_file.content, 'utf8')
  
  record_bundle_url(code_file, bundle_cdn_base)

// record_bundle_url helper:
function record_bundle_url(file, base):
  url = `${base}/${file.path}`
  If file.mime_type === 'text/html': bundle_urls.html = url
  Elif file.mime_type === 'application/javascript': bundle_urls.js.push(url)
  Elif file.mime_type === 'text/css': bundle_urls.css.push(url)

log INFO: 'Bundle upload complete', { html: bundle_urls.html, js_count: bundle_urls.js.length }
Update Redis: { bundle_upload_complete: true }
```

### 5.5 Step 4: Kubernetes Sandbox Spawn

```
Child span: deployment-agent.k8s_spawn

KUBECONFIG_SECRET = k8s secret: deployment-agent/kubeconfig-{region}
K8S_NAMESPACE     = 'games'

// Determine resource sizing by tier
resources = sandbox_tier === 'ephemeral'
  ? { requests: { cpu: '50m', memory: '64Mi' }, limits: { cpu: '200m', memory: '256Mi' }, replicas: 1 }
  : { requests: { cpu: '100m', memory: '128Mi' }, limits: { cpu: '500m', memory: '512Mi' }, replicas: 2 }

// Build Kubernetes Deployment manifest
k8s_manifest = {
  apiVersion: 'apps/v1',
  kind: 'Deployment',
  metadata: {
    name: sandbox_id,                        // e.g., 'gs-550e8400'
    namespace: K8S_NAMESPACE,
    labels: {
      'app': sandbox_id,
      'game-studio/job-id': job_id,
      'game-studio/user-id': user_id,
      'game-studio/tier': sandbox_tier,
      'game-studio/region': region,
    },
    annotations: {
      'game-studio/expires-at': expires_at_iso,
      'game-studio/bundle-checksum': sha256(JSON.stringify(bundle_urls)),
    }
  },
  spec: {
    replicas: resources.replicas,
    selector: { matchLabels: { app: sandbox_id } },
    template: {
      metadata: { labels: { app: sandbox_id } },
      spec: {
        containers: [{
          name: 'game-server',
          image: 'nginx:1.25-alpine',        // Minimal static file server
          ports: [{ containerPort: 80 }],
          env: [
            { name: 'BUNDLE_CDN_URL', value: bundle_urls.html },
            { name: 'SANDBOX_ID', value: sandbox_id },
            { name: 'JOB_ID', value: job_id },
          ],
          volumeMounts: [{
            name: 'nginx-config',
            mountPath: '/etc/nginx/conf.d/',
          }],
          resources: resources,
          readinessProbe: {
            httpGet: { path: '/health', port: 80 },
            initialDelaySeconds: 2,
            periodSeconds: 2,
            failureThreshold: 5,
          },
          livenessProbe: {
            httpGet: { path: '/health', port: 80 },
            initialDelaySeconds: 5,
            periodSeconds: 10,
            failureThreshold: 3,
          }
        }],
        volumes: [{
          name: 'nginx-config',
          configMap: { name: `${sandbox_id}-nginx-config` }
        }]
      }
    }
  }
}

// Also create ConfigMap for nginx.conf
// nginx serves the game bundle CDN URL via proxy_pass
nginx_config_content = generate_nginx_config({
  sandbox_id,
  bundle_cdn_url: bundle_urls.html,
  asset_cdn_base: `https://assets.games.gamestudio.io/${user_id}/${job_id}`,
})

configmap_manifest = {
  apiVersion: 'v1',
  kind: 'ConfigMap',
  metadata: { name: `${sandbox_id}-nginx-config`, namespace: K8S_NAMESPACE },
  data: { 'default.conf': nginx_config_content }
}

// Create Service
service_manifest = {
  apiVersion: 'v1',
  kind: 'Service',
  metadata: { name: sandbox_id, namespace: K8S_NAMESPACE },
  spec: {
    selector: { app: sandbox_id },
    ports: [{ port: 80, targetPort: 80 }],
    type: 'ClusterIP'
  }
}

// Apply to Kubernetes API
k8s_client = new KubernetesClient({ kubeconfig: KUBECONFIG_SECRET })

await k8s_client.createOrReplace(K8S_NAMESPACE, 'ConfigMap', configmap_manifest)
await k8s_client.createOrReplace(K8S_NAMESPACE, 'Deployment', k8s_manifest)
await k8s_client.createOrReplace(K8S_NAMESPACE, 'Service', service_manifest)

// Also create CronJob for TTL-based cleanup (for ephemeral sandboxes)
If sandbox_tier === 'ephemeral':
  // Schedule a cleanup job to run at expires_at
  // The TTL controller (separate platform service) handles this; just annotate the deployment
  // game-studio/expires-at annotation already set above

log INFO: 'Kubernetes resources created', { sandbox_id, replicas: resources.replicas, namespace: K8S_NAMESPACE }
Update Redis: { k8s_spawn_complete: true }
```

### 5.6 Step 5: Health Check

```
Child span: deployment-agent.health_check

// Wait for Kubernetes deployment to become ready (up to 30s)
health_endpoint = `https://${sandbox_id}.games.gamestudio.io/health`
// (Before DNS is configured, check via cluster-internal Service IP)
internal_endpoint = `http://${sandbox_id}.games.svc.cluster.local/health`

health_check_start = Date.now()
health_check_interval = 2000   // 2 seconds
health_check_timeout  = 30000  // 30 seconds
health_attempts = 0
is_healthy = false

While Date.now() - health_check_start < health_check_timeout:
  health_attempts++
  
  Try:
    response = await GET internal_endpoint
      Timeout: 3000ms
      Headers: { 'X-Health-Check': 'deployment-agent' }
    
    If response.status === 200 AND response.body.status === 'ok':
      // Verify game bundle reference
      If response.body.sandbox_id === sandbox_id AND response.body.job_id === job_id:
        is_healthy = true
        break
      Else:
        log WARN: 'Health check passed but sandbox_id mismatch', { expected: sandbox_id, actual: response.body.sandbox_id }
        // Still continue — nginx may not have sandbox_id in /health for all configurations
        is_healthy = true
        break
  
  Catch (timeout | connection_refused):
    log DEBUG: `Health check attempt ${health_attempts} failed; retrying in 2s`
    await sleep(health_check_interval)

If !is_healthy:
  // Try one final external check
  external_response = await GET health_endpoint (with 5s timeout) CATCH null
  If external_response?.status === 200:
    is_healthy = true
  Else:
    // All health checks failed
    await k8s_client.delete(K8S_NAMESPACE, 'Deployment', sandbox_id)
    await k8s_client.delete(K8S_NAMESPACE, 'Service', sandbox_id)
    await k8s_client.delete(K8S_NAMESPACE, 'ConfigMap', `${sandbox_id}-nginx-config`)
    ABORT: { error: 'health_check_failed', attempts: health_attempts, duration_ms: Date.now() - health_check_start }

// Get ingress IP from Service
svc = await k8s_client.get(K8S_NAMESPACE, 'Service', sandbox_id)
ingress_ip = svc.status?.loadBalancer?.ingress?.[0]?.ip || 'pending'

log INFO: 'Health check passed', { attempts: health_attempts, duration_ms: Date.now() - health_check_start }
Update Redis: { health_check_complete: true, ingress_ip }
```

### 5.7 Step 6: DNS Configuration

```
Child span: deployment-agent.dns_config

CLOUDFLARE_ZONE_ID   = env.CLOUDFLARE_ZONE_ID
CLOUDFLARE_API_TOKEN = env.CLOUDFLARE_API_TOKEN
CF_API_BASE          = 'https://api.cloudflare.com/client/v4'

// Determine subdomain
subdomain = deploy_config.custom_domain
  ? validate_and_use_custom_domain(deploy_config.custom_domain)
  : `${sandbox_id}.games.gamestudio.io`
  // Custom domain validation: must be *.games.gamestudio.io or pre-verified external domain

// Check if DNS record already exists (idempotency)
list_response = await GET ${CF_API_BASE}/zones/${CLOUDFLARE_ZONE_ID}/dns_records
  Query: { name: subdomain, type: 'CNAME' }
  Headers: { Authorization: Bearer ${CLOUDFLARE_API_TOKEN} }

existing_record = list_response.body.result[0] || null

If existing_record:
  // PATCH to update target (in case LB IP changed)
  await PATCH ${CF_API_BASE}/zones/${CLOUDFLARE_ZONE_ID}/dns_records/${existing_record.id}
    Headers: { Authorization: Bearer ${CLOUDFLARE_API_TOKEN}, Content-Type: application/json }
    Body: {
      type: 'CNAME',
      name: subdomain,
      content: ingress_ip,       // Actually point to LB hostname or IP
      ttl: 60,                   // Short TTL for sandboxes
      proxied: true              // Route through Cloudflare proxy for DDoS protection
    }
  dns_action = 'updated'
Else:
  // POST to create new record
  await POST ${CF_API_BASE}/zones/${CLOUDFLARE_ZONE_ID}/dns_records
    Headers: { Authorization: Bearer ${CLOUDFLARE_API_TOKEN}, Content-Type: application/json }
    Body: {
      type: 'CNAME',
      name: subdomain,
      content: ingress_ip,
      ttl: 60,
      proxied: true
    }
  dns_action = 'created'

// For sandbox tier = 'persistent', also set longer TTL
If sandbox_tier === 'persistent':
  // PATCH TTL to 300s
  await PATCH ... { ttl: 300 }

public_url = `https://${subdomain}`

log INFO: 'DNS configured', { subdomain, action: dns_action, proxied: true }
Update Redis: { dns_complete: true, public_url }
```

### 5.8 Step 7: User Notification

```
Child span: deployment-agent.user_notification

notification_payload = {
  notification_id: uuid(),
  user_id,
  job_id,
  type: 'game_deployed',
  title: 'Your game is live! 🎮',
  message: `Your game is ready to play at ${public_url}`,
  action_url: public_url,
  expires_at: sandbox_tier === 'ephemeral' ? expires_at_iso : null,
  metadata: {
    sandbox_id,
    sandbox_tier,
    region,
    deploy_duration_ms: Date.now() - deploy_start_time
  },
  created_at: new Date().toISOString()
}

// Publish to user-specific NATS subject
await nats.publish(
  `user.${user_id}.notifications`,
  JSON.stringify(notification_payload)
)

// Also write to PostgreSQL notifications table for UI inbox
await db.query(
  INSERT INTO user_notifications (notification_id, user_id, job_id, type, data, created_at)
  VALUES ($1, $2, $3, $4, $5, now())
  ON CONFLICT (notification_id) DO NOTHING,
  [notification_payload.notification_id, user_id, job_id, 'game_deployed', notification_payload]
)

log INFO: 'User notified', { user_id, notification_type: 'game_deployed', url: public_url }
```

### 5.9 Teardown and Report Assembly

```
// Calculate total deploy duration
deploy_duration_ms = Date.now() - deploy_start_time

// Assemble sandbox metadata
sandbox_metadata = {
  kubernetes_namespace: K8S_NAMESPACE,
  deployment_name: sandbox_id,
  pod_count: resources.replicas,
  region,
  ingress_ip,
  health_endpoint: `${public_url}/health`,
  image: 'nginx:1.25-alpine',
  resource_requests: resources.requests
}

// Compute expires_at
expires_at = new Date(Date.now() + deploy_config.ttl_hours * 3600 * 1000).toISOString()

// Assemble DeployResult
deploy_result = {
  job_id, agent_id, deploy_id: uuid(),
  url: public_url, sandbox_id,
  status: 'live',
  deploy_duration_ms,
  asset_urls,
  bundle_urls,
  expires_at: sandbox_tier === 'ephemeral' ? expires_at : undefined,
  sandbox_metadata,
  created_at: new Date().toISOString()
}

// Cache for idempotency
await redis.set(
  `deploy:idempotency:${idempotency_key}`,
  JSON.stringify(deploy_result),
  'EX', deploy_config.ttl_hours * 3600
)

// Write to sandboxes registry
await db.query(
  INSERT INTO sandboxes (sandbox_id, job_id, user_id, url, tier, region, expires_at, status, metadata, created_at)
  VALUES ($1, $2, $3, $4, $5, $6, $7, 'live', $8, now())
  ON CONFLICT (sandbox_id) DO UPDATE SET status = 'live', url = EXCLUDED.url, updated_at = now(),
  [sandbox_id, job_id, user_id, public_url, sandbox_tier, region, expires_at, sandbox_metadata]
)

// Publish result to NATS
await nats.publish('agents.deployment-agent.orchestrator.deploy_result', JSON.stringify(deploy_result))

// Insert into agent_episodes
await db.query(INSERT INTO agent_episodes ...)

// Update Redis final state
await redis.json.set(`agent:${agent_id}:state:${job_id}`, '$', { status: 'complete', url: public_url, deploy_duration_ms })

// End OpenTelemetry root span
span.setAttributes({ status: 'live', url: public_url, deploy_duration_ms })
span.end()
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
  "status": "queued" | "initializing" | "validating" | "uploading_assets" | "uploading_bundle" |
            "k8s_spawning" | "health_checking" | "dns_configuring" | "notifying" | "complete" | "failed",
  "sandbox_tier": "ephemeral" | "persistent",
  "region": string,
  "user_id": string,
  "sandbox_id": string | null,
  "public_url": string | null,
  "ingress_ip": string | null,
  "asset_upload_complete": boolean,
  "asset_count": number,
  "bundle_upload_complete": boolean,
  "k8s_spawn_complete": boolean,
  "health_check_complete": boolean,
  "dns_complete": boolean,
  "deploy_start_time": number,    // Unix ms
  "r2_asset_progress": { "total": number, "uploaded": number },
  "r2_bundle_progress": { "total": number, "uploaded": number },
  "retry_count": number,
  "started_at": "ISO8601",
  "updated_at": "ISO8601"
}
```

**Idempotency cache:**
```
Key:   deploy:idempotency:{idempotency_key}
TTL:   ttl_hours * 3600 seconds
Type:  String (JSON-serialized DeployResult)
```

**Sandbox expiry index:**
```
Key:   sandboxes:expiry:{region}
Type:  Redis Sorted Set
Score: expires_at_unix_timestamp
Member: sandbox_id
Note:  Used by the TTL cleanup service to efficiently find expired sandboxes
```

### 6.2 Episodic Memory (PostgreSQL)

```sql
-- Main agent episode record
INSERT INTO agent_episodes (
  episode_id,          -- deploy_id UUID
  agent_id,
  job_id,
  episode_type,        -- 'deploy_result'
  data,                -- JSONB: full DeployResult
  status,              -- 'live' | 'failed'
  region,
  sandbox_tier,
  deploy_duration_ms,
  created_at
) VALUES (...);

-- Live sandbox registry (queryable by user, expiry, region)
CREATE TABLE IF NOT EXISTS sandboxes (
  sandbox_id       VARCHAR PRIMARY KEY,
  job_id           UUID NOT NULL,
  user_id          UUID NOT NULL,
  url              VARCHAR NOT NULL,
  tier             VARCHAR NOT NULL CHECK (tier IN ('ephemeral', 'persistent')),
  region           VARCHAR NOT NULL,
  status           VARCHAR NOT NULL DEFAULT 'live',
  expires_at       TIMESTAMPTZ,
  metadata         JSONB,
  created_at       TIMESTAMPTZ DEFAULT now(),
  updated_at       TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX ON sandboxes (user_id, status);
CREATE INDEX ON sandboxes (expires_at) WHERE status = 'live';

-- User notifications
INSERT INTO user_notifications (
  notification_id, user_id, job_id, type, data, read, created_at
) VALUES (...);
```

---

## 7. Retry Strategy

| Step | Scenario | Retry Behavior |
|---|---|---|
| Bundle validation | Checksum mismatch | No retry — re-request bundle from orchestrator |
| Asset upload | R2 PUT failure | Retry up to 5× per file with exponential backoff (1s, 2s, 4s, 8s, 16s). Track uploaded set in Redis to avoid re-uploading on job retry |
| Bundle upload | R2 PUT failure | Same as asset upload |
| K8s spawn | API timeout | Retry 3× with 5s backoff. If Deployment already exists (409): verify it belongs to this job_id; if yes, continue to health check |
| K8s spawn | K8s API server unavailable | Retry 5× with 10s backoff. After failure: escalate to `agents.failures` |
| Health check | Timeout (30s exceeded) | Delete K8s resources, re-spawn once. If second spawn also fails health check: emit `status: 'failed'` |
| DNS configuration | Cloudflare API rate limit (429) | Wait for `Retry-After` header duration + 1s, then retry |
| DNS configuration | Cloudflare API error (5xx) | Retry 3× with 5s backoff |
| User notification | NATS publish failure | Retry 3×. After failure: write to `user:{user_id}:notification_outbox` Redis key for async delivery |
| Result publish | NATS publish failure | Retry 3×. After failure: write to Redis outbox |

**Global retry cap:** 3 full deploy attempts per `job_id`. After 3 failures: emit `agents.failures`.

---

## 8. Failure Recovery

### 8.1 Pod Crash Recovery

1. New pod reads Redis state, identifies the step at which crash occurred
2. **Upload steps:** Upload progress in Redis (`r2_asset_progress`, `r2_bundle_progress`) allows resuming from last uploaded file. HEAD checks ensure no double-upload
3. **K8s spawn step:** `kubectl get deployment {sandbox_id} -n games` — if exists, skip spawn, proceed to health check
4. **Health check:** Re-run health check against existing deployment
5. **DNS step:** Cloudflare list query checks if record exists before creating — idempotent
6. **Notification step:** `user:{user_id}:notification_outbox` is checked and drained on recovery

### 8.2 Partial Deploy Cleanup on Failure

If deploy fails at or after K8s spawn, a cleanup routine runs:

```javascript
async function cleanup_failed_deploy(sandbox_id, job_id, region) {
  // 1. Delete K8s resources (best-effort)
  try {
    await k8s.delete('games', 'Deployment', sandbox_id)
    await k8s.delete('games', 'Service', sandbox_id)
    await k8s.delete('games', 'ConfigMap', `${sandbox_id}-nginx-config`)
  } catch (e) { log.warn('K8s cleanup failed', e) }

  // 2. Remove DNS record (best-effort)
  try {
    const record = await cloudflare.listDNSRecord(sandbox_id)
    if (record) await cloudflare.deleteDNSRecord(record.id)
  } catch (e) { log.warn('DNS cleanup failed', e) }

  // 3. R2 assets are NOT deleted on failure — they remain for potential re-deploy
  // (Cleanup handled by separate garbage-collection job based on sandbox status)

  // 4. Update sandbox status in DB
  await db.query(
    "UPDATE sandboxes SET status = 'failed', updated_at = now() WHERE sandbox_id = $1",
    [sandbox_id]
  )
}
```

### 8.3 Full Escalation Path

```
3 failures → agents.failures:
{
  job_id, agent_id, agent_type: 'deployment',
  error_type: 'max_retries_exceeded' | 'health_check_failed' | 'k8s_unavailable',
  user_id,
  region,
  sandbox_tier,
  failed_step: 'validation' | 'asset_upload' | 'bundle_upload' | 'k8s_spawn' | 'health_check' | 'dns'
}
→ orchestrator → platform.human_review
→ PagerDuty alert:
  - P2 (critical) if sandbox_tier === 'persistent' or user_id is PRO tier
  - P3 (high) otherwise
```

---

## 9. Observability Hooks

### 9.1 OpenTelemetry Spans

```
Root: deployment-agent.deploy
  Tags: agent.id, agent.type, job.id, region, sandbox_tier, user_id

  Child: deployment-agent.bundle_validation
    Tags: file_count, asset_count, unresolved_imports (count), circular_deps (count)

  Child: deployment-agent.asset_upload
    Tags: total_assets, uploaded, skipped, total_bytes, duration_ms

  Child: deployment-agent.bundle_upload
    Tags: total_files, uploaded, total_bytes, duration_ms

  Child: deployment-agent.k8s_spawn
    Tags: sandbox_id, replicas, image, namespace, action (create|update)

  Child: deployment-agent.health_check
    Tags: attempts, duration_ms, final_status

  Child: deployment-agent.dns_config
    Tags: subdomain, action (created|updated), proxied, ttl

  Child: deployment-agent.user_notification
    Tags: user_id, notification_type, channel

  Child: deployment-agent.result_publish
    Tags: status, url, deploy_duration_ms
```

### 9.2 Metrics

```
deployment_agent_deploy_duration_seconds{region, tier}       # Histogram (buckets: 5,10,20,30,60,120)
deployment_agent_step_duration_seconds{step, region}         # Histogram
deployment_agent_deploys_total{status, region, tier}         # Counter
deployment_agent_asset_upload_bytes_total{region}            # Counter
deployment_agent_r2_upload_errors_total{bucket, step}        # Counter
deployment_agent_k8s_spawn_errors_total{region, error_type}  # Counter
deployment_agent_health_check_attempts{sandbox_tier}         # Histogram
deployment_agent_dns_operations_total{action, region}        # Counter
deployment_agent_active_deploys                              # Gauge
deployment_agent_live_sandboxes{region, tier}                # Gauge (updated on each deploy/cleanup)
```

### 9.3 Structured Logs

```json
{
  "ts": "ISO8601",
  "level": "INFO",
  "agent_id": "deployment-agent-12",
  "job_id": "UUID",
  "user_id": "UUID",
  "sandbox_id": "gs-550e8400",
  "event": "deploy_complete",
  "url": "https://gs-550e8400.games.gamestudio.io",
  "deploy_duration_ms": 18234,
  "region": "us-east",
  "tier": "ephemeral",
  "trace_id": "string"
}
```

### 9.4 Alerts

```yaml
- alert: DeploymentAgentHighFailureRate
  expr: rate(deployment_agent_deploys_total{status="failed"}[5m]) / rate(deployment_agent_deploys_total[5m]) > 0.1
  for: 5m
  labels: { severity: critical }
  annotations:
    summary: ">10% of deployments are failing"

- alert: DeploymentAgentSlowDeploys
  expr: histogram_quantile(0.95, deployment_agent_deploy_duration_seconds) > 60
  for: 5m
  labels: { severity: warning }
  annotations:
    summary: "p95 deploy latency >60s"

- alert: K8sAPIUnavailable
  expr: rate(deployment_agent_k8s_spawn_errors_total{error_type="api_unavailable"}[2m]) > 0
  for: 1m
  labels: { severity: critical }

- alert: CloudflareRateLimited
  expr: rate(deployment_agent_dns_operations_total{action="rate_limited"}[5m]) > 0.5
  for: 2m
  labels: { severity: warning }
```

---

## 10. Communication Protocol

### 10.1 Inbound Messages

| Subject | Message Type | Action |
|---|---|---|
| `agents.orchestrator.deployment-agent.deploy_request` | `deploy_request` | Begin deployment |
| `agents.orchestrator.deployment-agent.cancel` | `cancel` | Abort deploy, run cleanup |
| `agents.orchestrator.deployment-agent.teardown` | `teardown` | Destroy sandbox and DNS record (sandbox expired) |

**Teardown handler:**
```json
{ "message_type": "teardown", "sandbox_id": "gs-abc123", "reason": "ttl_expired | user_deleted | admin" }
```
Teardown runs `cleanup_failed_deploy()` logic plus marks sandbox `status: 'deleted'` in DB.

### 10.2 Outbound Messages

| Subject | Message Type | Trigger |
|---|---|---|
| `agents.deployment-agent.orchestrator.deploy_result` | `deploy_result` | Deploy complete |
| `user.{user_id}.notifications` | `game_deployed` | Successful deploy |
| `agents.deployment-agent.orchestrator.heartbeat` | `heartbeat` | Every 30s during active deploy |
| `agents.failures` | `failure` | Max retries exceeded |

### 10.3 NATS Configuration

```yaml
subject_prefix:  agents.deployment-agent
stream:          AGENT_TASKS
consumer_name:   deployment-agent-consumer
ack_policy:      explicit
ack_wait:        300s           # Full deploy pipeline including health check can take up to 5 minutes
max_deliver:     4
max_ack_pending: 20             # = max_concurrent
filter_subject:  agents.orchestrator.deployment-agent.*

# Separate stream for user notifications
user_notification_stream: USER_NOTIFICATIONS
  subject_prefix: user.*
  retention: limits
  max_age: 86400s               # Notifications retained 24h
```

### 10.4 Message Schemas

**User notification:**
```json
{
  "notification_id": "UUID",
  "user_id": "UUID",
  "job_id": "UUID",
  "type": "game_deployed",
  "title": "Your game is live! 🎮",
  "message": "Your game is ready at https://gs-550e8400.games.gamestudio.io",
  "action_url": "https://gs-550e8400.games.gamestudio.io",
  "expires_at": "2026-05-21T16:30:00Z",
  "metadata": {
    "sandbox_id": "gs-550e8400",
    "sandbox_tier": "ephemeral",
    "region": "us-east",
    "deploy_duration_ms": 18234
  },
  "created_at": "ISO8601"
}
```

---

## 11. Dependency Map

### 11.1 Runtime Dependencies (Required)

| Dependency | Usage | Failure Impact | Fallback |
|---|---|---|---|
| NATS JetStream | Consume requests, publish results, user notifications | **Critical** | None |
| Redis | Working memory, idempotency cache, sandbox expiry index | **High** | Agent runs; loses idempotency and crash recovery |
| PostgreSQL | Sandbox registry, notifications, episodes | **High** | Agent continues; sandbox not tracked in DB |
| Cloudflare R2 | Asset and bundle storage | **Critical** | Deploy cannot proceed without storage |
| Kubernetes API | Sandbox provisioning | **Critical** | Deploy cannot proceed without K8s |
| Cloudflare DNS API | DNS record management | **High** | Sandbox spawns but URL not resolvable; retry DNS separately |
| OpenTelemetry SDK | Observability | **Low** | Agent runs; observability silently degraded |

### 11.2 Upstream Agent Dependencies

| Agent | Relationship | Pre-condition |
|---|---|---|
| `adversarial-agent` | Gate | `AdversarialReport.approved === true` must be confirmed by orchestrator before deploy |
| `optimization-agent` | Optional upstream | Optimized bundle preferred; original bundle used if opt-agent not in pipeline |
| `orchestrator` | Controller | Routes deploy requests, receives results |

### 11.3 Downstream Services (Not Agents)

| Service | Relationship |
|---|---|
| End user browser | Consumes deployed game URL |
| Cloudflare CDN | Serves R2 assets via CDN edge |
| PagerDuty | Receives alerts on 3× failure escalation |
| TTL Cleanup Service | Tears down expired sandboxes via `teardown` NATS message |

### 11.4 Infrastructure Requirements

| Resource | Specification |
|---|---|
| CPU | 0.5 vCPU per instance (I/O-bound) |
| Memory | 512 MB RAM per instance |
| Max concurrent | 20 (enforced by NATS `max_ack_pending: 20`) |
| Kubernetes namespace | `ai-agents` |
| Network | Outbound to Kubernetes API (regional), Cloudflare R2 (HTTPS), Cloudflare API (HTTPS), NATS |
| IAM / Secrets | K8s ServiceAccount with Deployment/Service/ConfigMap CRUD in `games` namespace; R2 S3-compatible credentials; Cloudflare API token with DNS edit scope |

### 11.5 Dependency Initialization Order

```
1. Redis connection (required for idempotency check on first message)
2. NATS connection
3. PostgreSQL connection pool
4. OpenTelemetry tracer
5. Cloudflare R2 client initialization (validate credentials via HEAD bucket)
6. Kubernetes client initialization per region (validate via GET /apis)
7. Cloudflare API client initialization (validate via GET /user/tokens/verify)
8. NATS consumer subscription (begins receiving deploy requests)
```
