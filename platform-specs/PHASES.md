# Platform Development Phases: AI-Native Game Creation OS

**Document Version:** 1.0.0  
**Status:** Approved  
**Owner:** Platform Architecture Team  
**Last Updated:** 2026-05-20

---

## Overview

This document defines the nine-phase development plan (Phase 0 through Phase 8) for the AI-Native Game Creation Operating System. Each phase is a self-contained delivery unit with explicit entry criteria, deliverables, API surface, and binary gate criteria before advancement. Phases are time-boxed but gate-controlled — no phase advances without all gate criteria passing.

---

## Phase 0: Foundation

**Duration:** 6 weeks  
**Theme:** Infrastructure, tooling, and governance baseline

### Objectives
- Establish the monorepo structure, CI/CD pipeline, and developer tooling so that all subsequent phases can be built on a reproducible foundation.
- Define and enforce the specification governance model: every module must have an owner, a spec file, and a passing CI lint check before any code is merged.
- Provision the base Kubernetes cluster (GKE Autopilot, us-central1 primary) with namespacing, RBAC, network policies, and cert-manager.
- Stand up the core observability stack (Prometheus, Loki, Grafana, OpenTelemetry Collector) so every subsequent service is instrumented from day one.
- Establish the secrets management baseline (HashiCorp Vault on Kubernetes) with PKI, KV-v2, and database secret engines enabled.

### Modules Delivered
- `infra/terraform/` — GKE, VPC, Cloud SQL, Redis, Cloud Storage Terraform modules
- `infra/helm/` — base Helm chart library with linting and versioning
- `platform-specs/` — specification governance system (see `00-foundation/spec-system.md`)
- `ci/` — GitHub Actions workflows: lint, test, build, spec-validate, image-scan
- `observability/` — OpenTelemetry Collector, Prometheus Operator, Loki stack, Grafana
- `secrets/` — HashiCorp Vault Helm chart + initialization runbook
- `00-foundation/` — all foundation ADRs and governance documents

### Inter-Phase Dependencies
- None (Phase 0 is the root of all dependency chains)

### API Surface Introduced
```
# Health check — Kubernetes liveness/readiness probes
GET /healthz → 200 OK | 503 Service Unavailable
GET /readyz  → 200 OK | 503 Service Unavailable

# Vault status (internal only)
GET /v1/sys/health → VaultHealthResponse
POST /v1/auth/kubernetes/login → VaultTokenResponse
```

### Scaling Implications at 10x
- The Prometheus single-replica scrape model fails beyond ~2,000 targets; Thanos sidecar must be enabled by Phase 3.
- Loki single-tenant mode saturates at ~500 GB/day log ingestion; multi-tenant mode must be configured at Phase 5.
- Vault single cluster handles ~10k req/s; HA mode with 5 nodes required at Phase 5.
- Terraform state backend (GCS bucket + locking) is not affected by 10x, but state file sizes grow — workspace splitting required at Phase 4.

### Deployment Steps
1. Initialize Terraform workspace: `terraform init -backend-config=environments/prod.tfbackend`
2. Apply network layer: `terraform apply -target=module.vpc -target=module.nat`
3. Apply GKE cluster: `terraform apply -target=module.gke`
4. Bootstrap Vault: `kubectl apply -f vault/bootstrap/` then run `vault operator init`
5. Apply cert-manager: `helm upgrade --install cert-manager jetstack/cert-manager --set installCRDs=true`
6. Apply Prometheus Operator: `helm upgrade --install prometheus prometheus-community/kube-prometheus-stack -f observability/values.yaml`
7. Apply Loki stack: `helm upgrade --install loki grafana/loki-stack -f observability/loki-values.yaml`
8. Apply OpenTelemetry Collector: `kubectl apply -f observability/otel-collector.yaml`
9. Run spec validation CI job and confirm zero failures
10. Tag release `foundation/v0.1.0` and publish SBOM

### Gate Criteria
- [ ] `terraform plan` produces zero diff on all modules after initial apply
- [ ] All Kubernetes pods in `monitoring`, `vault`, `cert-manager` namespaces are `Running` for 24 hours
- [ ] Grafana displays active scrape targets for all infra components
- [ ] Vault PKI can issue leaf certificates in <100ms p99
- [ ] CI pipeline completes in <10 minutes on a clean branch
- [ ] Spec validation CI check passes for all `00-foundation/` files
- [ ] Zero `CRITICAL` findings in `trivy` image scans of all base images

---

## Phase 1: Core Platform

**Duration:** 8 weeks  
**Theme:** Authentication, identity, user management, and the API gateway

### Objectives
- Deliver a production-grade authentication service (auth-service) supporting email/password, OAuth2 (Google, GitHub, Discord), and API key authentication with JWT issuance.
- Deploy Kong API Gateway with rate limiting, JWT validation, request logging, and plugin extensibility, routing all external traffic.
- Build the user-profile service with CRDT-safe profile mutations and Postgres backing.
- Implement the notification service (email via SendGrid, in-app via WebSocket, push via FCM) that all subsequent services will use.
- Establish the RBAC model (viewer, creator, pro-creator, moderator, admin, platform-service roles) enforced at the gateway and per-service level.

### Modules Delivered
- `services/auth-service/` — JWT issuance, OAuth2, refresh token rotation, MFA (TOTP)
- `services/user-profile-service/` — user CRUD, avatar storage, preferences
- `services/notification-service/` — email, WebSocket, push notification fan-out
- `services/api-gateway/` — Kong configuration, plugins, routing rules
- `services/rbac-service/` — role assignment, permission evaluation, policy storage
- `libs/go-sdk/auth/` — shared auth middleware library for all Go services

### Inter-Phase Dependencies
- **Requires Phase 0:** Vault (for JWT signing keys), Kubernetes cluster, observability stack, cert-manager

### API Surface Introduced
```
POST   /v1/auth/register         → RegisterResponse
POST   /v1/auth/login            → TokenPairResponse
POST   /v1/auth/refresh          → TokenPairResponse
POST   /v1/auth/logout           → 204 No Content
GET    /v1/auth/oauth/google     → redirect
GET    /v1/auth/oauth/callback   → TokenPairResponse
POST   /v1/auth/mfa/setup        → MFASetupResponse
POST   /v1/auth/mfa/verify       → TokenPairResponse
GET    /v1/users/{userId}        → UserProfileResponse
PATCH  /v1/users/{userId}        → UserProfileResponse
GET    /v1/users/{userId}/roles  → RoleListResponse
POST   /v1/notifications/send    → 202 Accepted
```

### Scaling Implications at 10x
- Auth service: JWT validation is stateless and scales horizontally; refresh token store (Redis) must be clustered (Redis Sentinel or Cluster mode) by Phase 3.
- API Gateway (Kong): Kong DP nodes scale horizontally; Kong CP (control plane) requires HA setup (3 replicas + Postgres) by Phase 2.
- User profile service: Single Postgres primary handles ~5k writes/sec; read replicas required by Phase 3.
- Notification service: SendGrid rate limits at 100 req/s without dedicated IP; IP pool required at Phase 5.

### Deployment Steps
1. Apply auth-service Helm chart: `helm upgrade --install auth-service charts/auth-service -f envs/prod/auth.yaml`
2. Initialize JWT signing keys in Vault: `vault kv put secret/auth/jwt signing_key=@key.pem`
3. Apply Kong Helm chart and configure declarative config via Deck: `deck sync -s kong/deck/`
4. Apply user-profile-service with Cloud SQL proxy sidecar
5. Run database migrations: `kubectl exec ... -- migrate up`
6. Apply RBAC service and seed default roles from `rbac/seeds/roles.yaml`
7. Apply notification-service with SendGrid and FCM credentials from Vault
8. Run integration test suite: `go test ./integration/phase1/...`
9. Enable Kong rate limiting plugin globally
10. Tag `core-platform/v1.0.0`

### Gate Criteria
- [ ] Login → access token → refresh → new access token round-trip completes in <200ms p99
- [ ] RBAC correctly denies 100% of unauthorized requests in integration test suite
- [ ] Kong API gateway uptime is 99.9% over 7-day soak test
- [ ] Notification delivery (email) achieves >98% delivery rate in load test of 10k sends
- [ ] JWT signing key rotation completes without dropping active sessions
- [ ] Zero auth bypasses in OWASP ZAP automated scan

---

## Phase 2: Game Builder

**Duration:** 10 weeks  
**Theme:** The visual game builder UI, asset management, and prompt-to-game pipeline entry point

### Objectives
- Deliver the React-based Game Builder SPA with drag-and-drop scene composition, property editors, and real-time preview integration.
- Build the asset management service: upload, transcode (images, audio, 3D models), CDN delivery via Cloud CDN + Cloud Storage signed URLs, and metadata indexing.
- Implement the concept graph API — the structured semantic layer that maps game elements (mechanics, themes, entities) and their compatibility relationships.
- Deliver the game project service: create, fork, version, publish, and delete game projects with full audit trail.
- Expose the first AI entry point: a prompt analyzer that decomposes a natural-language game description into a concept graph query.

### Modules Delivered
- `frontend/game-builder/` — React + Vite SPA, game scene editor, asset library panel
- `services/asset-service/` — upload, transcode, CDN delivery, metadata
- `services/concept-graph-service/` — concept node/edge CRUD, compatibility queries
- `services/game-project-service/` — project lifecycle, versioning, forking
- `services/prompt-analyzer-service/` — NLP decomposition of game prompts
- `infra/cdn/` — Cloud CDN + Cloud Storage bucket configuration

### Inter-Phase Dependencies
- **Requires Phase 1:** auth-service (user identity), API gateway (routing), user-profile-service

### API Surface Introduced
```
POST   /v1/assets/upload                    → AssetUploadResponse
GET    /v1/assets/{assetId}                 → AssetMetadataResponse
DELETE /v1/assets/{assetId}                 → 204
GET    /v1/assets/signed-url/{assetId}      → SignedUrlResponse
POST   /v1/concepts                         → ConceptNodeResponse
GET    /v1/concepts/{conceptId}/compatible  → ConceptListResponse
POST   /v1/games                            → GameProjectResponse
GET    /v1/games/{gameId}                   → GameProjectResponse
PATCH  /v1/games/{gameId}                   → GameProjectResponse
POST   /v1/games/{gameId}/fork              → GameProjectResponse
GET    /v1/games/{gameId}/versions          → VersionListResponse
POST   /v1/prompts/analyze                  → ConceptGraphQueryResponse
```

### Scaling Implications at 10x
- Asset transcoding is CPU-bound; Cloud Run jobs with concurrency=1 per transcode task; queue depth alert at 1000 pending jobs.
- Cloud Storage signed URLs have a 7-day expiry limit — CDN cache headers must be set to match.
- Concept graph queries over PostgreSQL adjacency tables degrade beyond 1M concepts; Redis cache of hot concepts is mandatory from day one.

### Deployment Steps
1. Create Cloud Storage buckets (raw-assets, transcoded-assets, public-cdn) via Terraform
2. Deploy asset-service with Workload Identity binding to storage buckets
3. Deploy concept-graph-service with PostgreSQL schema migration
4. Seed concept graph with base taxonomy: `kubectl exec concept-graph -- seed --file=seeds/base-concepts.yaml`
5. Deploy game-project-service
6. Deploy prompt-analyzer-service with Gemini API key from Vault
7. Build and deploy frontend SPA to Cloud Storage + Cloud CDN: `npm run build && gsutil rsync -r dist/ gs://platform-builder-prod/`
8. Configure Kong routes for all new services
9. Run E2E tests: `npx playwright test tests/phase2/`
10. Tag `game-builder/v2.0.0`

### Gate Criteria
- [ ] Asset upload to CDN URL delivery completes in <5s for a 10MB image
- [ ] Concept graph compatibility query returns in <20ms p99 for graphs up to 100k concepts
- [ ] Game project create/read/update/delete all return correct results in integration tests
- [ ] Prompt analyzer correctly identifies ≥80% of game mechanics from a golden test set of 200 prompts
- [ ] Frontend Lighthouse score ≥90 on all four dimensions
- [ ] All assets served via CDN with correct Cache-Control headers (max-age ≥ 86400)

---

## Phase 3: Game Engine

**Duration:** 12 weeks  
**Theme:** The in-browser game engine runtime and server-side game execution model

### Objectives
- Deliver the platform game engine: a TypeScript/WebGL engine embedded in the builder and runtime player with a deterministic ECS (Entity-Component-System) architecture.
- Build the game-engine service (Go): server-side game state validation, save/load, replay recording, and AI hook integration.
- Implement the scene compiler: transforms the builder's scene graph into an optimized engine bundle.
- Deliver the game player SPA: the public-facing runtime that loads and runs published games in-browser.
- Establish the game state persistence model: checkpoint saves, replay frames, and cloud sync.

### Modules Delivered
- `engine/` — TypeScript ECS engine, WebGL renderer, input system, audio system
- `services/game-engine-service/` — state validation, save/load, replay API
- `services/scene-compiler-service/` — scene graph → engine bundle compiler
- `frontend/game-player/` — published game runtime SPA
- `libs/engine-sdk/` — TypeScript SDK for game scripting API

### Inter-Phase Dependencies
- **Requires Phase 2:** game-project-service (game definitions), asset-service (game assets), concept-graph-service

### API Surface Introduced
```
POST   /v1/engine/compile              → CompiledBundleResponse
GET    /v1/engine/bundle/{gameId}      → BundleDownloadResponse
POST   /v1/engine/validate-state       → ValidationResponse
POST   /v1/engine/saves                → SaveResponse
GET    /v1/engine/saves/{saveId}       → SaveResponse
POST   /v1/engine/replays              → ReplayResponse
GET    /v1/engine/replays/{replayId}/frames → ReplayFrameStream (WebSocket)
```

### Scaling Implications at 10x
- Scene compilation is CPU-intensive; dedicated Cloud Run jobs with 4 vCPU each; auto-scale 0→100 instances.
- Game bundle delivery must be CDN-cached; bundles are content-addressable (SHA-256) for cache-busting precision.
- Replay frame storage grows at ~1MB/minute of gameplay; Cloud Storage with lifecycle rule (delete after 90 days) required.

### Deployment Steps
1. Build engine TypeScript library: `pnpm build:engine`
2. Deploy scene-compiler-service as Cloud Run job
3. Deploy game-engine-service with Postgres (saves) and Redis (hot saves cache)
4. Deploy game-player SPA to CDN
5. Run engine test suite (1000 determinism tests): `pnpm test:engine`
6. Compile 100 sample games and verify bundle integrity
7. Run performance benchmark: 60fps target on mid-tier hardware
8. Tag `game-engine/v3.0.0`

### Gate Criteria
- [ ] ECS engine maintains 60 FPS on Chrome 120+ with 500 simultaneous entities
- [ ] Scene compilation completes in <30s for a 200-scene project
- [ ] Game save/load round-trip completes in <500ms p99
- [ ] Engine state is deterministic: same inputs produce byte-identical outputs in 100% of replay tests
- [ ] Game bundle size ≤ 5MB (gzipped) for a standard game project

---

## Phase 4: Sandbox Runtime

**Duration:** 10 weeks  
**Theme:** Isolated execution environment for untrusted game code

### Objectives
- Deploy the sandbox-controller service: manages sandbox lifecycle (spawn, monitor, terminate) using Docker with custom seccomp profiles and rootless execution.
- Implement resource quotas per sandbox (CPU: 0.5 vCPU, RAM: 512MB, network: egress-only to approved CDN endpoints, disk: 1GB tmpfs).
- Build the sandbox API gateway: the restricted HTTP/WebSocket interface exposed to sandboxed games.
- Implement the sandbox health monitor: automatic OOMKill detection, CPU throttle alerting, and max-runtime enforcement (default: 30 minutes, configurable).
- Deliver sandbox networking isolation: each sandbox gets its own network namespace with iptables rules blocking all inter-sandbox traffic.

### Modules Delivered
- `services/sandbox-controller/` — spawn, monitor, terminate sandbox containers
- `services/sandbox-gateway/` — restricted API surface for sandboxed code
- `infra/sandbox/seccomp/` — custom seccomp profiles, capability drop lists
- `infra/sandbox/network/` — iptables rules, CNI configuration

### Inter-Phase Dependencies
- **Requires Phase 3:** game engine bundles to execute, game-engine-service for state validation

### API Surface Introduced
```
POST   /v1/sandboxes                         → SandboxResponse (id, status, wsEndpoint)
GET    /v1/sandboxes/{sandboxId}             → SandboxStatusResponse
DELETE /v1/sandboxes/{sandboxId}             → 204
POST   /v1/sandboxes/{sandboxId}/execute     → ExecutionResponse
WS     /v1/sandboxes/{sandboxId}/stream      → SandboxEventStream
GET    /v1/sandboxes/{sandboxId}/logs        → LogsResponse
GET    /v1/sandboxes/{sandboxId}/metrics     → SandboxMetricsResponse
```

### Scaling Implications at 10x
- Each sandbox node runs ~20 containers; 10x concurrent users requires 10x node count; Cluster Autoscaler must use dedicated sandbox node pool.
- Sandbox spawn latency target is 300ms; degrades under node cold-start (3-5 minutes); warm pool of 10 pre-started containers required per node.
- Network namespace creation adds ~50ms per spawn; batch pre-allocation required.

### Deployment Steps
1. Create dedicated GKE node pool: `sandbox-pool` with containerd, seccomp enabled
2. Apply custom seccomp profiles as DaemonSet: `kubectl apply -f sandbox/seccomp-ds.yaml`
3. Deploy sandbox-controller with GKE Workload Identity
4. Deploy sandbox-gateway with mTLS to sandbox-controller
5. Configure iptables rules via CNI plugin (Calico network policy)
6. Run security test suite: 200 sandbox escape attempts, all must fail
7. Run performance test: spawn 100 sandboxes in 60 seconds
8. Tag `sandbox/v4.0.0`

### Gate Criteria
- [ ] Sandbox spawn completes in <300ms p95 on warm nodes
- [ ] Zero successful sandbox escapes in security test suite (200 tests)
- [ ] CPU/RAM quotas enforced: container killed within 5s of exceeding limit
- [ ] All 200+ blocked syscalls confirmed blocked via `strace` validation suite
- [ ] Sandbox-to-sandbox network communication is 100% blocked (tested with 50 inter-sandbox ping attempts)

---

## Phase 5: Multiplayer

**Duration:** 12 weeks  
**Theme:** Real-time multiplayer infrastructure

### Objectives
- Deploy the matchmaking service: room creation, player queuing, skill-based grouping, and lobby management.
- Build the relay-server: a low-latency WebSocket relay for game state delta broadcast using the authoritative server model at 20 ticks/sec.
- Implement the game session service: session lifecycle, participant management, spectator mode, and result recording.
- Deploy the leaderboard service: real-time score tracking with Redis sorted sets, historical persistence to PostgreSQL.
- Establish the anti-cheat foundation: server-side state validation, input rate limiting, and replay-based anomaly flagging.

### Modules Delivered
- `services/matchmaking-service/` — queue management, room allocation
- `services/relay-server/` — WebSocket relay, delta compression, tick management
- `services/game-session-service/` — session lifecycle, participants, results
- `services/leaderboard-service/` — real-time and historical leaderboards
- `services/anti-cheat-service/` — server-side validation, anomaly detection

### Inter-Phase Dependencies
- **Requires Phase 4:** sandbox runtime for server-side game execution
- **Requires Phase 3:** game engine for state validation
- **Requires Phase 1:** auth-service for player identity

### API Surface Introduced
```
POST   /v1/matchmaking/queue             → QueueResponse
DELETE /v1/matchmaking/queue/{queueId}   → 204
GET    /v1/sessions/{sessionId}          → SessionResponse
POST   /v1/sessions/{sessionId}/join     → JoinResponse (wsEndpoint)
WS     /v1/relay/{sessionId}             → GameStateStream
GET    /v1/leaderboards/{gameId}         → LeaderboardResponse
POST   /v1/leaderboards/{gameId}/scores  → 202 Accepted
GET    /v1/anti-cheat/reports/{sessionId} → AnomalyReportResponse
```

### Scaling Implications at 10x
- Relay server: each relay instance handles ~500 concurrent sessions (8 players each = 4000 WebSocket connections); horizontal scale with sticky sessions via Kong.
- Matchmaking queue in Redis: 10M entries; use Redis Cluster with 6 shards.
- Leaderboard sorted sets: Redis ZSET handles 10M members per key efficiently; no change needed until 100M members.

### Deployment Steps
1. Deploy matchmaking-service with Redis queue backend
2. Deploy relay-server cluster (initial: 5 replicas, each on dedicated 8-core node)
3. Deploy game-session-service with PostgreSQL
4. Deploy leaderboard-service with Redis Cluster
5. Deploy anti-cheat-service
6. Configure Kong WebSocket routing for relay endpoints
7. Run multiplayer load test: 10k concurrent sessions, measure tick jitter
8. Tag `multiplayer/v5.0.0`

### Gate Criteria
- [ ] Matchmaking queue-to-room-join latency <2s p95 for full lobbies
- [ ] Relay server tick jitter ≤ 5ms p99 at 20 ticks/sec under 500 concurrent sessions
- [ ] Leaderboard score update propagates to all clients in <100ms p99
- [ ] Anti-cheat correctly flags 95%+ of injected cheating scenarios in test suite
- [ ] Zero session data loss during relay node rolling restart

---

## Phase 6: AI Systems

**Duration:** 14 weeks  
**Theme:** AI agent orchestration, procedural generation, and adaptive game behaviors

### Objectives
- Deploy the AI orchestrator service: manages a graph of AI agents (game designer, art director, narrative writer, QA tester) with task queuing, result aggregation, and human-in-the-loop review gates.
- Build the procedural generation service: uses LLM + concept graph to generate game levels, NPC dialogue, item descriptions, and quest structures.
- Implement the AI playtester agent: runs games in sandboxes autonomously, reports bugs, balance issues, and difficulty metrics.
- Deliver the adaptive difficulty service: real-time player performance analysis with AI-driven parameter adjustments.
- Build the AI asset generation pipeline: text-to-image (Imagen), text-to-3D (placeholder), and text-to-audio integration.

### Modules Delivered
- `services/ai-orchestrator/` — agent graph, task queue, result aggregation
- `services/proc-gen-service/` — level, dialogue, quest generation
- `services/ai-playtester/` — autonomous game testing agent
- `services/adaptive-difficulty-service/` — real-time difficulty adjustment
- `services/ai-asset-gen-service/` — text-to-image, text-to-audio generation
- `libs/agent-sdk/` — shared agent base class, tool definitions, memory interface

### Inter-Phase Dependencies
- **Requires Phase 5:** multiplayer sessions for co-op AI testing
- **Requires Phase 4:** sandbox for AI playtester execution
- **Requires Phase 3:** game engine for AI interaction hooks
- **Requires Phase 2:** concept graph, asset service

### API Surface Introduced
```
POST   /v1/ai/orchestrate                → OrchestrationJobResponse
GET    /v1/ai/jobs/{jobId}               → JobStatusResponse
POST   /v1/ai/generate/level             → GeneratedLevelResponse
POST   /v1/ai/generate/dialogue          → DialogueResponse
POST   /v1/ai/playtest/{gameId}          → PlaytestReportResponse
POST   /v1/ai/assets/generate-image      → GeneratedAssetResponse
PATCH  /v1/ai/difficulty/{sessionId}     → DifficultyAdjustmentResponse
GET    /v1/ai/orchestrate/{jobId}/trace  → AgentTraceResponse
```

### Scaling Implications at 10x
- LLM API calls are the primary cost and latency driver; prompt caching required for repeated concept-graph queries; response caching with 24h TTL.
- AI playtester agents each consume 1 sandbox; 10x load = 10x sandbox pool requirement.
- Image generation latency: 8-12s per image; async queue with webhook callback required.

### Deployment Steps
1. Configure Gemini API keys and rate limits in Vault
2. Deploy ai-orchestrator with NATS JetStream work queue
3. Deploy proc-gen-service
4. Deploy ai-playtester with sandbox-controller integration
5. Deploy adaptive-difficulty-service with game-engine-service integration
6. Deploy ai-asset-gen-service
7. Run AI golden test suite: 500 generation tasks, evaluate quality metrics
8. Tag `ai-systems/v6.0.0`

### Gate Criteria
- [ ] AI orchestrator completes a full game generation pipeline (prompt → playable game) in <5 minutes
- [ ] Procedural level generation produces structurally valid levels in 100% of tests
- [ ] AI playtester detects 80%+ of seeded bugs in test game library
- [ ] Adaptive difficulty adjustments measurably reduce player churn in A/B test (p < 0.05)
- [ ] All AI-generated content passes content safety classifier before delivery

---

## Phase 7: Creator Economy

**Duration:** 10 weeks  
**Theme:** Monetization, marketplace, and creator tools

### Objectives
- Build the marketplace service: game discovery, ratings, featured listings, and search.
- Implement the monetization service: in-game purchases, creator revenue share (70/30 platform split), Stripe integration, and payout automation.
- Deliver the analytics service: creator dashboards showing DAU, session length, retention cohorts, revenue, and funnel analysis.
- Build the moderation service: AI-assisted content review, DMCA handling, appeal workflow, and creator reputation scoring.
- Implement the creator subscription tiers: Free, Pro (USD 9.99/month), Enterprise (custom pricing).

### Modules Delivered
- `services/marketplace-service/` — game catalog, search (Elasticsearch), featured listings
- `services/monetization-service/` — purchases, revenue share, Stripe payouts
- `services/analytics-service/` — event aggregation, dashboard data API, cohort analysis
- `services/moderation-service/` — content review queue, AI classifier, appeal workflow
- `services/subscription-service/` — tier management, Stripe subscription sync

### Inter-Phase Dependencies
- **Requires Phase 6:** AI content moderation, AI-generated game metadata
- **Requires Phase 5:** session analytics input
- **Requires Phase 3:** published game bundles
- **Requires Phase 1:** user identity, payment methods

### API Surface Introduced
```
GET    /v1/marketplace/games             → GameListResponse (paginated)
GET    /v1/marketplace/games/{gameId}    → GameListingResponse
POST   /v1/purchases                     → PurchaseResponse
POST   /v1/payouts/request               → PayoutResponse
GET    /v1/analytics/creator/{userId}    → CreatorDashboardResponse
POST   /v1/moderation/report             → ReportResponse
GET    /v1/subscriptions/current         → SubscriptionResponse
POST   /v1/subscriptions/upgrade         → SubscriptionResponse
```

### Gate Criteria
- [ ] Marketplace search returns results in <200ms p99 with 100k game catalog
- [ ] Stripe payout initiates within 48 hours of payout request (meets Stripe SLA)
- [ ] Analytics dashboard loads in <2s with 90-day data window
- [ ] Moderation AI correctly classifies 95%+ of test content samples
- [ ] Subscription upgrade/downgrade proration calculated correctly in 100% of test cases

---

## Phase 8: Scaling

**Duration:** Ongoing  
**Theme:** Horizontal scale, global distribution, and operational maturity

### Objectives
- Deploy to three additional regions (europe-west1, asia-southeast1, us-east1) with regional traffic steering via Cloud Load Balancing.
- Migrate Prometheus to Thanos for global query federation and 1-year metric retention.
- Implement tiered storage for all databases (Cloud SQL → BigQuery for OLAP, Redis → Memorystore at scale).
- Establish chaos engineering practice: monthly chaos game days with defined blast radius scenarios.
- Achieve SOC 2 Type II certification and GDPR data residency compliance.

### Gate Criteria
- [ ] p99 latency for all core APIs remains within SLO in all 4 regions simultaneously
- [ ] Regional failover completes in <60s with zero data loss for auth and game-project services
- [ ] Chaos game day: platform survives single-region outage with <1% error rate degradation
- [ ] SOC 2 Type II audit report issued with zero critical findings
- [ ] GDPR right-to-erasure request fulfilled in <72 hours end-to-end

---

*End of PHASES.md*
