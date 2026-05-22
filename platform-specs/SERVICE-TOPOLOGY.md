# Service Topology: AI-Native Game Creation OS

**Document Version:** 1.0.0  
**Status:** Approved  
**Owner:** Platform Architecture Team  
**Last Updated:** 2026-05-20

---

## Overview

This document defines the complete service graph for the platform, covering all 24 microservices, their responsibilities, technology stacks, inter-service communication protocols, database ownership, API gateway routing rules, and scaling bottlenecks. The platform is a Kubernetes-native, event-driven system where microservices communicate via gRPC (synchronous, low-latency), NATS JetStream (asynchronous, platform ops events), and Kafka (high-throughput, durable audit/analytics events).

---

## Service Inventory

### Cluster 1: Identity & Access

#### 1. `auth-service`
- **Namespace:** `identity`
- **Responsibility:** Issues and validates JWT access tokens (15-minute expiry) and refresh tokens (30-day expiry). Handles OAuth2 flows (Google, GitHub, Discord), email/password authentication, TOTP-based MFA, and API key management. Rotates JWT signing keys via Vault PKI without session disruption.
- **Tech Stack:** Go 1.22, PostgreSQL 15 (user credentials, refresh tokens), Redis 7 (token denylist, rate limit counters), HashiCorp Vault (JWT signing keys)
- **Replicas:** 3 minimum, HPA max 20 (scales on CPU >60%)
- **Owned Databases:** `auth_db` (PostgreSQL), `auth-redis` (Redis)
- **Exposes:** REST over HTTPS on port 8080; gRPC on port 9090 for internal token validation

#### 2. `user-profile-service`
- **Namespace:** `identity`
- **Responsibility:** Manages user profile data: display name, avatar, bio, preferences, linked accounts, and follower/following relationships. Handles avatar uploads to Cloud Storage via pre-signed URLs.
- **Tech Stack:** Go 1.22, PostgreSQL 15, Redis 7 (profile cache, 5-minute TTL)
- **Replicas:** 2 minimum, HPA max 10
- **Owned Databases:** `user_profile_db` (PostgreSQL)

#### 3. `rbac-service`
- **Namespace:** `identity`
- **Responsibility:** Stores and evaluates role-based access control policies. Provides a binary `IsAllowed(userId, resource, action)` gRPC endpoint called by the API gateway and by individual services for fine-grained authorization. Roles: `viewer`, `creator`, `pro-creator`, `moderator`, `admin`, `platform-service`.
- **Tech Stack:** Go 1.22, PostgreSQL 15 (role assignments, policies), Redis 7 (permission cache, 60-second TTL)
- **Replicas:** 3 minimum (critical path — gateway dependency)
- **Owned Databases:** `rbac_db` (PostgreSQL)

---

### Cluster 2: API & Routing

#### 4. `api-gateway` (Kong Gateway)
- **Namespace:** `gateway`
- **Responsibility:** Single ingress for all external HTTP/WebSocket traffic. Performs JWT validation (calls `auth-service` gRPC), rate limiting (per-tier: free=100 req/min, pro=1000 req/min, enterprise=10000 req/min), request logging to Kafka (`platform.audit.requests`), CORS enforcement, and TLS termination.
- **Tech Stack:** Kong Gateway 3.6 (Kubernetes Ingress Controller mode), Kong DB (PostgreSQL 15 for config persistence), Redis 7 (rate limit state)
- **Replicas:** 5 data plane replicas, 3 control plane replicas
- **Routing Rules:** See "API Gateway Routing" section

#### 5. `notification-service`
- **Namespace:** `platform`
- **Responsibility:** Unified fan-out for all platform notifications. Accepts notification requests from any service via NATS (`platform.notifications.send`), routes to SendGrid (transactional email), FCM (push), or WebSocket (in-app). Maintains WebSocket connection registry in Redis.
- **Tech Stack:** Go 1.22, Redis 7 (WebSocket connection registry, deduplication), SendGrid API, FCM API
- **Replicas:** 2 minimum, HPA max 8

---

### Cluster 3: Content & Assets

#### 6. `asset-service`
- **Namespace:** `content`
- **Responsibility:** Manages the full lifecycle of user-uploaded assets: ingestion, validation (MIME type, file size, content safety scan), transcoding (image resize/compress via libvips, audio normalize via FFmpeg), storage to Cloud Storage, CDN URL generation, and metadata indexing in PostgreSQL. Emits `platform.assets.uploaded` and `platform.assets.ready` events.
- **Tech Stack:** Go 1.22, PostgreSQL 15 (asset metadata), Google Cloud Storage (raw + transcoded), Cloud CDN, Cloud Run Jobs (transcoding workers), Redis 7 (upload session state)
- **Replicas:** 3 API replicas + auto-scaled Cloud Run transcode workers
- **Owned Databases:** `asset_db` (PostgreSQL)

#### 7. `concept-graph-service`
- **Namespace:** `content`
- **Responsibility:** Manages the semantic concept graph: concept nodes (game mechanics, themes, entities, art styles), concept edges (compatibility, requires, conflicts-with, is-a), and hierarchy queries. Used by the AI orchestrator and prompt analyzer to structure game designs. Exposes REST and gRPC interfaces.
- **Tech Stack:** Go 1.22, PostgreSQL 15 with `ltree` extension (concept hierarchy, adjacency tables), Redis 7 (hot concept cache: top 50k concepts by query frequency, 5-minute TTL)
- **Replicas:** 2 minimum, HPA max 6
- **Owned Databases:** `concept_graph_db` (PostgreSQL)

#### 8. `game-project-service`
- **Namespace:** `content`
- **Responsibility:** Manages game project lifecycle: create, read, update, delete, fork, publish, archive. Maintains version history using an append-only event-sourced log per project. Stores project definition JSON in PostgreSQL, large scene data in Cloud Storage. Emits `platform.games.created`, `platform.games.published` events.
- **Tech Stack:** Go 1.22, PostgreSQL 15 (project metadata, version log), Cloud Storage (scene data blobs), Redis 7 (recently accessed projects cache)
- **Replicas:** 3 minimum
- **Owned Databases:** `game_project_db` (PostgreSQL)

---

### Cluster 4: Game Engine

#### 9. `game-engine-service`
- **Namespace:** `engine`
- **Responsibility:** Server-side game operations: state validation, save/load management, replay recording, and cloud sync. Acts as the authoritative state store for synchronous game sessions. Exposes WebSocket endpoint for live engine state streaming.
- **Tech Stack:** Go 1.22, PostgreSQL 15 (saves, replay metadata), Cloud Storage (replay frame blobs, large save files), Redis 7 (active session state cache)
- **Replicas:** 4 minimum, HPA max 30
- **Owned Databases:** `engine_db` (PostgreSQL)

#### 10. `scene-compiler-service`
- **Namespace:** `engine`
- **Responsibility:** Accepts a game project scene graph and compiles it into an optimized engine bundle: tree-shaking unused components, asset reference resolution, code minification, and bundle signing. Deployed as Cloud Run Jobs (on-demand, not persistent).
- **Tech Stack:** Go 1.22 (orchestration), TypeScript/esbuild (compilation), Cloud Run Jobs, Cloud Storage (output bundles)
- **Replicas:** 0 idle; Cloud Run auto-scales 0→50 concurrent jobs

---

### Cluster 5: Sandbox Runtime

#### 11. `sandbox-controller`
- **Namespace:** `sandbox`
- **Responsibility:** Manages the full lifecycle of sandbox containers: spawn (Docker API via containerd socket), monitor (cgroup metrics polling), enforce resource quotas (CPU: 0.5 vCPU, RAM: 512MB), and terminate (graceful or forced). Maintains a warm pool of 10 pre-initialized containers per node to meet the 300ms spawn SLA.
- **Tech Stack:** Go 1.22, containerd gRPC API, cgroups v2, custom seccomp profiles, PostgreSQL 15 (sandbox audit log), Redis 7 (warm pool state, sandbox registry)
- **Node Pool:** Dedicated `sandbox-pool` GKE node pool (n2-standard-8 nodes, seccomp-enabled)
- **Owned Databases:** `sandbox_db` (PostgreSQL)

#### 12. `sandbox-gateway`
- **Namespace:** `sandbox`
- **Responsibility:** The restricted API interface exposed to code running inside sandboxes. Proxies only approved API calls (game state read, asset fetch, leaderboard submit) from sandboxed containers to upstream services, blocking all other outbound traffic. Implements per-sandbox rate limiting.
- **Tech Stack:** Go 1.22 (custom reverse proxy), iptables/nftables (network policy enforcement), Redis 7 (per-sandbox rate limits)
- **Replicas:** 2 per sandbox node (DaemonSet)

---

### Cluster 6: Multiplayer

#### 13. `matchmaking-service`
- **Namespace:** `multiplayer`
- **Responsibility:** Manages matchmaking queues for all games. Supports game-defined queue configuration (team size, skill rating brackets, region preference). Uses Redis sorted sets for queue priority. Emits `platform.matchmaking.matched` events when a full lobby is formed.
- **Tech Stack:** Go 1.22, Redis Cluster (queue state, player ratings), PostgreSQL 15 (queue configuration, historical match records)
- **Replicas:** 3 minimum
- **Owned Databases:** `matchmaking_db` (PostgreSQL)

#### 14. `relay-server`
- **Namespace:** `multiplayer`
- **Responsibility:** The authoritative game state relay. Accepts WebSocket connections from game clients, runs the game simulation at 20 ticks/sec (server-authoritative), applies delta compression to state updates, and broadcasts to all session participants. Each relay instance hosts up to 500 concurrent sessions.
- **Tech Stack:** Go 1.22 (goroutine per session), WebSocket (RFC 6455), custom delta compression (bitpacking + zstd), Redis 7 (session routing registry)
- **Replicas:** 5 minimum, HPA max 50 (scale on active sessions)
- **Affinity:** Anti-affinity rules ensure relay replicas spread across zones

#### 15. `game-session-service`
- **Namespace:** `multiplayer`
- **Responsibility:** Session lifecycle management: create, start, pause, resume, end. Tracks all participants, spectators, and session metadata. Records session results to PostgreSQL. Coordinates with relay-server and anti-cheat-service.
- **Tech Stack:** Go 1.22, PostgreSQL 15 (session records), Redis 7 (active session state)
- **Owned Databases:** `session_db` (PostgreSQL)

#### 16. `leaderboard-service`
- **Namespace:** `multiplayer`
- **Responsibility:** Real-time score ingestion and leaderboard query. Uses Redis ZSET for real-time sorted leaderboards (global, regional, friend). Persists snapshots to PostgreSQL for historical analysis and weekly resets. Handles concurrent score updates with Redis atomic ZADD.
- **Tech Stack:** Go 1.22, Redis Cluster (live leaderboards), PostgreSQL 15 (historical snapshots, weekly archives)
- **Owned Databases:** `leaderboard_db` (PostgreSQL)

#### 17. `anti-cheat-service`
- **Namespace:** `multiplayer`
- **Responsibility:** Server-side validation of player actions. Validates input rates (max inputs/sec per game type), cross-references player position updates against physics simulation, and runs replay-based ML anomaly detection. Flags suspicious sessions for manual review. Does NOT modify game state directly.
- **Tech Stack:** Go 1.22, Python 3.12 (ML anomaly detection worker), PostgreSQL 15 (flag records), Kafka (consumes `platform.sessions.inputs` for async analysis)
- **Owned Databases:** `anticheat_db` (PostgreSQL)

---

### Cluster 7: AI Systems

#### 18. `ai-orchestrator`
- **Namespace:** `ai`
- **Responsibility:** The central coordinator for all AI agent workflows. Maintains an agent graph DAG, routes tasks to specialized agents (game-designer-agent, art-director-agent, narrative-agent, qa-agent), aggregates results, manages human-in-the-loop checkpoints, and persists the full orchestration trace for auditability.
- **Tech Stack:** Go 1.22 (orchestration engine), NATS JetStream (task queue: `ai.tasks.pending`, `ai.tasks.completed`), PostgreSQL 15 (job records, traces), Redis 7 (agent state cache)
- **Owned Databases:** `ai_orchestrator_db` (PostgreSQL)

#### 19. `proc-gen-service`
- **Namespace:** `ai`
- **Responsibility:** Procedural content generation using LLM (Gemini 1.5 Pro) + concept graph context injection. Generates: level layouts (JSON tile maps), NPC dialogue trees, quest structures, item descriptions, and game rule variations. All generation is deterministic given the same seed + concept graph snapshot.
- **Tech Stack:** Go 1.22 (API), Python 3.12 (generation workers), Gemini API, PostgreSQL 15 (generation cache by prompt hash)

#### 20. `ai-asset-gen-service`
- **Namespace:** `ai`
- **Responsibility:** Text-to-image generation (Imagen 3 API), text-to-audio (placeholder — vendor evaluation in progress). Accepts async generation requests, queues them in NATS, returns generated assets to the asset-service pipeline. Content safety filtering is applied before asset delivery.
- **Tech Stack:** Go 1.22, Imagen 3 API, NATS JetStream (generation queue), Cloud Storage (output staging)

---

### Cluster 8: Creator Economy

#### 21. `marketplace-service`
- **Namespace:** `economy`
- **Responsibility:** Game discovery catalog: search (Elasticsearch), featured listings, category browsing, ratings, and reviews. Syncs game metadata from game-project-service on `platform.games.published` events.
- **Tech Stack:** Go 1.22, Elasticsearch 8.x (search index), PostgreSQL 15 (listing metadata, ratings), Redis 7 (featured listings cache)
- **Owned Databases:** `marketplace_db` (PostgreSQL), `marketplace-es` (Elasticsearch)

#### 22. `monetization-service`
- **Namespace:** `economy`
- **Responsibility:** In-game purchase processing, revenue split calculation (70% creator / 30% platform), Stripe payment intent creation, payout scheduling (weekly batched ACH/wire), and transaction ledger. Full double-entry accounting model.
- **Tech Stack:** Go 1.22, PostgreSQL 15 (transaction ledger, payout records), Stripe API, Redis 7 (idempotency key cache)
- **Owned Databases:** `monetization_db` (PostgreSQL)

#### 23. `analytics-service`
- **Namespace:** `economy`
- **Responsibility:** Collects game events from Kafka (`platform.analytics.events`), aggregates into creator dashboard metrics (DAU, MAU, session length, retention, revenue), and serves the analytics query API. Uses BigQuery for OLAP queries on historical data.
- **Tech Stack:** Go 1.22 (API), Apache Beam (stream processing on Dataflow), BigQuery (OLAP), PostgreSQL 15 (pre-aggregated metrics)
- **Owned Databases:** `analytics_db` (PostgreSQL), BigQuery dataset `platform_analytics`

#### 24. `moderation-service`
- **Namespace:** `economy`
- **Responsibility:** Content moderation pipeline: ingest reports (`platform.moderation.reports`), run AI classifier (calls Gemini content safety API), route to human review queue if confidence < 0.9, manage appeal workflow, apply content actions (hide, remove, warn, ban). Maintains creator reputation scores.
- **Tech Stack:** Go 1.22, PostgreSQL 15 (reports, decisions, appeals), Redis 7 (reputation score cache), Gemini Safety API

---

## Service Communication Map

```
Protocol Legend:
  →   REST/HTTPS (synchronous, external-facing or cross-cluster)
  ⇒   gRPC/mTLS (synchronous, internal, low-latency)
  ~~  NATS JetStream (async, platform events)
  ##  Kafka (async, high-throughput, durable)
  <<  WebSocket (bidirectional, streaming)
  ::  Redis Pub/Sub (in-process fan-out)
```

| From | To | Protocol | Subject/Endpoint | Purpose |
|------|----|----|---------|---------|
| api-gateway | auth-service | ⇒ gRPC | `AuthService/ValidateToken` | JWT validation on every request |
| api-gateway | rbac-service | ⇒ gRPC | `RBACService/IsAllowed` | Permission check on protected routes |
| api-gateway | All services | → REST proxy | `/v1/*` | Request forwarding |
| auth-service | user-profile-service | ⇒ gRPC | `UserService/GetUser` | User existence check on login |
| auth-service | notification-service | ~~ NATS | `platform.notifications.send` | Send verification/reset emails |
| auth-service | Vault | → REST | `/v1/secret/auth/*` | JWT signing key retrieval |
| game-project-service | asset-service | ⇒ gRPC | `AssetService/ResolveAsset` | Asset reference validation |
| game-project-service | concept-graph-service | ⇒ gRPC | `ConceptService/QueryCompatible` | Concept validation |
| game-project-service | Kafka | ## Kafka | `platform.games.created` | Game lifecycle events |
| asset-service | Cloud Storage | → GCS API | — | Raw/transcoded asset storage |
| asset-service | notification-service | ~~ NATS | `platform.notifications.send` | Upload complete notification |
| scene-compiler-service | asset-service | ⇒ gRPC | `AssetService/GetSignedUrl` | Resolve assets for bundle |
| scene-compiler-service | game-project-service | ⇒ gRPC | `GameService/GetProject` | Fetch project definition |
| sandbox-controller | game-engine-service | ⇒ gRPC | `EngineService/ValidateState` | State validation |
| sandbox-controller | NATS | ~~ NATS | `platform.sandbox.spawned` | Sandbox lifecycle events |
| matchmaking-service | game-session-service | ⇒ gRPC | `SessionService/CreateSession` | Session creation after match |
| matchmaking-service | relay-server | ⇒ gRPC | `RelayService/AllocateSession` | Relay slot allocation |
| matchmaking-service | NATS | ~~ NATS | `platform.matchmaking.matched` | Match result event |
| relay-server | anti-cheat-service | ⇒ gRPC | `AntiCheatService/ValidateInput` | Synchronous input validation |
| relay-server | Kafka | ## Kafka | `platform.sessions.inputs` | Input log for async analysis |
| relay-server | game-session-service | ⇒ gRPC | `SessionService/RecordTick` | Tick recording |
| relay-server | Clients | << WebSocket | `/v1/relay/{sessionId}` | Game state stream |
| leaderboard-service | Kafka | ## Kafka | `platform.leaderboards.updated` | Score update events |
| ai-orchestrator | proc-gen-service | ⇒ gRPC | `ProcGenService/Generate` | Trigger generation task |
| ai-orchestrator | ai-asset-gen-service | ⇒ gRPC | `AssetGenService/GenerateImage` | Trigger image generation |
| ai-orchestrator | sandbox-controller | ⇒ gRPC | `SandboxService/Spawn` | Spawn playtester sandbox |
| ai-orchestrator | NATS | ~~ NATS | `ai.tasks.pending` | Task dispatch |
| marketplace-service | game-project-service | ⇒ gRPC | `GameService/GetPublished` | Sync published game data |
| marketplace-service | Kafka | ## Kafka consumer | `platform.games.published` | React to new publications |
| monetization-service | Stripe | → REST | Stripe API | Payment processing |
| monetization-service | notification-service | ~~ NATS | `platform.notifications.send` | Payout confirmation |
| analytics-service | Kafka | ## Kafka consumer | `platform.analytics.events` | Event consumption |
| analytics-service | BigQuery | → BQ API | — | OLAP writes |
| moderation-service | ai-orchestrator | ⇒ gRPC | `AIService/ClassifyContent` | AI content classification |
| moderation-service | game-project-service | ⇒ gRPC | `GameService/SetVisibility` | Content takedown |
| moderation-service | Kafka | ## Kafka consumer | `platform.moderation.reports` | Report ingestion |

---

## Full Service Topology Diagram

```mermaid
graph TB
    subgraph External["External Clients"]
        WEB[Web Browser]
        MOB[Mobile Client]
        SDK[Game SDK]
    end

    subgraph Gateway["API Gateway Layer"]
        KONG[api-gateway / Kong]
    end

    subgraph Identity["Identity Cluster"]
        AUTH[auth-service]
        PROF[user-profile-service]
        RBAC[rbac-service]
    end

    subgraph Content["Content Cluster"]
        ASSET[asset-service]
        CONCEPT[concept-graph-service]
        GAME[game-project-service]
    end

    subgraph Engine["Engine Cluster"]
        ENGINESVC[game-engine-service]
        COMPILER[scene-compiler-service]
    end

    subgraph SandboxCluster["Sandbox Cluster"]
        SBCTL[sandbox-controller]
        SBGW[sandbox-gateway]
    end

    subgraph Multiplayer["Multiplayer Cluster"]
        MM[matchmaking-service]
        RELAY[relay-server]
        SESSION[game-session-service]
        LBOARD[leaderboard-service]
        ACHEAT[anti-cheat-service]
    end

    subgraph AICluster["AI Cluster"]
        ORCH[ai-orchestrator]
        PROCGEN[proc-gen-service]
        ASSETGEN[ai-asset-gen-service]
    end

    subgraph Economy["Creator Economy Cluster"]
        MARKET[marketplace-service]
        MONEY[monetization-service]
        ANALYTICS[analytics-service]
        MOD[moderation-service]
    end

    subgraph Infra["Infrastructure"]
        NATS[(NATS JetStream)]
        KAFKA[(Kafka)]
        VAULT[HashiCorp Vault]
        GCS[(Cloud Storage)]
        CDN[Cloud CDN]
        ES[(Elasticsearch)]
        BQ[(BigQuery)]
    end

    WEB -->|HTTPS| KONG
    MOB -->|HTTPS| KONG
    SDK -->|HTTPS/WS| KONG

    KONG -->|gRPC| AUTH
    KONG -->|gRPC| RBAC
    KONG -->|REST proxy| PROF
    KONG -->|REST proxy| ASSET
    KONG -->|REST proxy| CONCEPT
    KONG -->|REST proxy| GAME
    KONG -->|REST proxy| ENGINESVC
    KONG -->|REST proxy| SBCTL
    KONG -->|WS proxy| RELAY
    KONG -->|REST proxy| MM
    KONG -->|REST proxy| SESSION
    KONG -->|REST proxy| LBOARD
    KONG -->|REST proxy| ORCH
    KONG -->|REST proxy| MARKET
    KONG -->|REST proxy| MONEY
    KONG -->|REST proxy| ANALYTICS

    AUTH -->|gRPC| PROF
    AUTH -->|NATS| NATS
    AUTH -->|Vault API| VAULT

    GAME -->|gRPC| ASSET
    GAME -->|gRPC| CONCEPT
    GAME -->|Kafka| KAFKA
    GAME -->|GCS API| GCS

    ASSET -->|GCS API| GCS
    GCS -->|serve| CDN
    COMPILER -->|gRPC| ASSET
    COMPILER -->|gRPC| GAME
    COMPILER -->|GCS API| GCS

    SBCTL -->|Docker API| SBCTL
    SBCTL -->|gRPC| ENGINESVC
    SBCTL -->|NATS| NATS
    SBGW -->|mTLS| ENGINESVC

    MM -->|gRPC| SESSION
    MM -->|gRPC| RELAY
    MM -->|NATS| NATS
    RELAY -->|gRPC| ACHEAT
    RELAY -->|gRPC| SESSION
    RELAY -->|Kafka| KAFKA
    RELAY -->|WebSocket| SDK

    ORCH -->|gRPC| PROCGEN
    ORCH -->|gRPC| ASSETGEN
    ORCH -->|gRPC| SBCTL
    ORCH -->|NATS| NATS
    ASSETGEN -->|GCS API| GCS

    MARKET -->|gRPC| GAME
    MARKET -->|Kafka consumer| KAFKA
    MARKET -->|ES API| ES
    MONEY -->|Stripe API| MONEY
    MONEY -->|NATS| NATS
    ANALYTICS -->|Kafka consumer| KAFKA
    ANALYTICS -->|BQ API| BQ
    MOD -->|gRPC| ORCH
    MOD -->|gRPC| GAME
    MOD -->|Kafka consumer| KAFKA
```

---

## Database Ownership Registry

| Database | Type | Owner Service | Size Estimate (Phase 6) | Backup Policy |
|----------|------|---------------|-------------------------|---------------|
| `auth_db` | PostgreSQL 15 | auth-service | 50 GB | Daily snapshot, 30-day retention |
| `auth-redis` | Redis 7 | auth-service | 4 GB | Replica, no persistence (denylist is reconstructed) |
| `user_profile_db` | PostgreSQL 15 | user-profile-service | 200 GB | Daily snapshot |
| `rbac_db` | PostgreSQL 15 | rbac-service | 5 GB | Daily snapshot |
| `asset_db` | PostgreSQL 15 | asset-service | 500 GB (metadata only) | Daily snapshot |
| `concept_graph_db` | PostgreSQL 15 + ltree | concept-graph-service | 20 GB | Daily snapshot |
| `game_project_db` | PostgreSQL 15 | game-project-service | 1 TB | Continuous WAL archiving to GCS |
| `engine_db` | PostgreSQL 15 | game-engine-service | 2 TB | Continuous WAL archiving |
| `sandbox_db` | PostgreSQL 15 | sandbox-controller | 50 GB | Daily snapshot |
| `matchmaking_db` | PostgreSQL 15 | matchmaking-service | 100 GB | Daily snapshot |
| `session_db` | PostgreSQL 15 | game-session-service | 500 GB | Continuous WAL archiving |
| `leaderboard_db` | PostgreSQL 15 | leaderboard-service | 200 GB | Daily snapshot |
| `anticheat_db` | PostgreSQL 15 | anti-cheat-service | 500 GB | Daily snapshot |
| `ai_orchestrator_db` | PostgreSQL 15 | ai-orchestrator | 200 GB | Daily snapshot |
| `marketplace_db` | PostgreSQL 15 | marketplace-service | 100 GB | Daily snapshot |
| `marketplace-es` | Elasticsearch 8 | marketplace-service | 50 GB | Daily snapshot to GCS |
| `monetization_db` | PostgreSQL 15 | monetization-service | 300 GB | Continuous WAL archiving |
| `analytics_db` | PostgreSQL 15 | analytics-service | 100 GB (pre-agg only) | Daily snapshot |
| BigQuery `platform_analytics` | BigQuery | analytics-service | 10 TB+ | Managed by GCP (7-year retention) |
| Redis Cluster (shared) | Redis 7 Cluster | Various (cache only) | 32 GB total | Replica, no AOF |

---

## API Gateway Routing Rules

Kong is configured declaratively via KongIngress and HTTPRoute resources. All routes require JWT validation except the public auth endpoints and the health check.

```yaml
# Route: Authentication (no JWT required)
- path_prefix: /v1/auth/
  service: auth-service:8080
  plugins: [rate-limit-free, request-logger]
  auth_required: false

# Route: User Profiles (JWT required)
- path_prefix: /v1/users/
  service: user-profile-service:8080
  plugins: [jwt-validate, rate-limit-tiered, request-logger]
  auth_required: true

# Route: Assets (JWT required for write, public for CDN reads)
- path_prefix: /v1/assets/
  service: asset-service:8080
  plugins: [jwt-validate, rate-limit-tiered, request-size-limit-100mb]
  methods: [GET, POST, DELETE]

# Route: Game Projects (JWT required)
- path_prefix: /v1/games/
  service: game-project-service:8080
  plugins: [jwt-validate, rate-limit-tiered, request-logger]

# Route: Sandbox (JWT required, platform-service role)
- path_prefix: /v1/sandboxes/
  service: sandbox-controller:8080
  plugins: [jwt-validate, rbac-check-platform-service, rate-limit-enterprise]

# Route: Relay WebSocket (JWT required, upgrade)
- path_prefix: /v1/relay/
  service: relay-server:8080
  plugins: [jwt-validate, websocket-upgrade, session-sticky]

# Route: Marketplace (public reads, JWT for writes)
- path_prefix: /v1/marketplace/
  service: marketplace-service:8080
  plugins: [conditional-jwt, rate-limit-tiered, cache-public-30s]

# Route: Monetization (JWT + payment-verified header)
- path_prefix: /v1/purchases/
  service: monetization-service:8080
  plugins: [jwt-validate, idempotency-key-required, rate-limit-tiered]

# Route: Analytics (JWT required, creator role)
- path_prefix: /v1/analytics/
  service: analytics-service:8080
  plugins: [jwt-validate, rbac-check-creator, rate-limit-pro]
```

---

## Scaling Bottlenecks by Cluster

### Identity Cluster
- **auth-service:** JWT validation is stateless; bottleneck is Redis denylist lookup (target <1ms). Redis Cluster with 3 shards handles 300k ops/sec — sufficient to Phase 7. Beyond 10M concurrent users, consider distributed token validation without Redis (signed JWT only, shorter expiry).
- **rbac-service:** Permission cache (Redis, 60s TTL) is the scaling lever. Cache hit ratio must be >95%; cache miss triggers PostgreSQL lookup (target <5ms). Alert if miss ratio exceeds 10%.

### Content Cluster
- **asset-service:** Cloud Run transcode workers are independently auto-scaled; no bottleneck. API replicas bottleneck at PostgreSQL write throughput (~5k inserts/sec per instance). Read replicas required at Phase 5.
- **concept-graph-service:** PostgreSQL recursive CTE performance degrades at 10M+ concept nodes; Redis cache of hot concepts is the primary mitigation. Neo4j migration trigger at 10M nodes (see ADR-004).

### Engine Cluster
- **scene-compiler-service:** CPU-bound; Cloud Run handles burst automatically. Cost is the constraint, not throughput.
- **game-engine-service:** WebSocket connections limit per pod (~50k FDs); set `ulimit -n 65536` on all engine pods. HPA on active connection count metric.

### Sandbox Cluster
- **sandbox-controller:** Node pool is the hard scaling constraint; each `n2-standard-8` node hosts 16-20 sandboxes. Auto-scale node pool with 5-minute scale-up budget. Pre-warming warm pool is critical.

### Multiplayer Cluster
- **relay-server:** Each relay pod handles 500 sessions. 100k concurrent sessions = 200 relay pods. Relay pods require dedicated network bandwidth; use GKE Network Endpoint Groups with direct-route optimization.
- **leaderboard-service:** Redis ZSET is O(log N) for ZADD; no degradation until 100M members per set. Bottleneck is Redis Cluster network bandwidth at 10M scores/sec.

### AI Cluster
- **ai-orchestrator:** Bottleneck is Gemini API quota (requests/minute per project). Use Vertex AI endpoint pools with quota allocation across multiple GCP projects for burst handling.

### Economy Cluster
- **analytics-service:** Kafka consumer lag is the primary bottleneck indicator. Scale consumer group to match partition count (48 partitions for `platform.analytics.events`). Dataflow auto-scales workers.
- **marketplace-service:** Elasticsearch indexing throughput may lag during bulk game publish events; use index refresh_interval=30s under high load.

---

*End of SERVICE-TOPOLOGY.md*
