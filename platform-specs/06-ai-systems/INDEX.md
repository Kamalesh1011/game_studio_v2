# 06 — AI Systems

**Directory:** `platform-specs/06-ai-systems/`
**Status:** In Development (Phase 6)
**Owner:** AI Platform Team
**Last Updated:** 2026-05-20

---

## Overview

This directory contains full engineering specifications for all AI-powered systems in the Game Studio platform. These systems collectively enable the AI-native creation experience: transforming a natural language prompt into a playable game in under 60 seconds, surfacing the right content to each creator, and orchestrating a fleet of specialized AI agents across the generation pipeline.

---

## Module Index

### 1. Prompt-to-Game Engine
**Directory:** [`prompt-to-game-engine/`](./prompt-to-game-engine/)
**Mission:** Transform any natural language prompt into a complete, playable game draft within 60 seconds.
**Key SLOs:** 90% boot success rate, <60s P95 latency, >70% concept coverage.

| File | Purpose |
|------|---------|
| [mission.md](./prompt-to-game-engine/mission.md) | Mission, success criteria, constraints, out-of-scope |
| [architecture.md](./prompt-to-game-engine/architecture.md) | Full 6-stage pipeline, API contracts, sequence diagram |
| [tech-stack.md](./prompt-to-game-engine/tech-stack.md) | LLM config, template engine, sandbox, cost model |
| [workflows.md](./prompt-to-game-engine/workflows.md) | Step-by-step workflows, retry logic, error handling |
| [roadmap.md](./prompt-to-game-engine/roadmap.md) | Phase 6 milestones: Weeks 1–12 |
| [testing.md](./prompt-to-game-engine/testing.md) | 4 test suites: success rate, latency, quality rubric, regression |

**Primary API:**
```
POST /v1/ai/generate          → {job_id: UUID}
GET  /v1/ai/jobs/{job_id}     → {status, progress, output?}
WS   /v1/ai/jobs/{job_id}/stream → SSE progress events
```

---

### 2. Concept Graph Engine
**Directory:** [`concept-graph-engine/`](./concept-graph-engine/)
**Mission:** Maintain the reusable DNA of all games — a queryable knowledge graph of game design concepts, relationships, and assembly constraints.
**Key SLOs:** <20ms p99 concept query, <5ms compatibility check, <50ms graph traversal (5 hops).

| File | Purpose |
|------|---------|
| [mission.md](./concept-graph-engine/mission.md) | Mission, SLOs, 10 node types, 5 edge types, value proposition |
| [architecture.md](./concept-graph-engine/architecture.md) | PostgreSQL schema, 7 API endpoints, vector search, caching |
| [tech-stack.md](./concept-graph-engine/tech-stack.md) | PostgreSQL 16 + pgvector, Redis, Golang/Fiber, embedding model |
| [workflows.md](./concept-graph-engine/workflows.md) | Concept creation, compatibility check, traversal, ANN search, cache invalidation |
| [roadmap.md](./concept-graph-engine/roadmap.md) | Phase 6–8: core graph → 500 seed concepts → creator contributions |
| [testing.md](./concept-graph-engine/testing.md) | Latency tests, traversal correctness, constraint validation, ANN benchmark |

**Primary API:**
```
GET  /v1/concepts                    → paginated list
GET  /v1/concepts/{id}               → single concept
GET  /v1/concepts/{id}/compatible    → compatible concepts + scores
GET  /v1/concepts/{id}/conflicts     → conflicting concepts
POST /v1/concepts                    → create concept
GET  /v1/concepts/traverse           → subgraph by BFS depth
POST /v1/concepts/compose            → multi-concept composition + conflict check
```

**Graph Schema:**
- **Node types (10):** Genre, GameplayLoop, CombatSystem, InventorySystem, ProgressionSystem, UIPattern, WorldGeneration, MultiplayerMechanic, AIBehavior, DialogueSystem
- **Edge types (5):** REQUIRES, ENHANCES, CONFLICTS_WITH, COMPOSED_OF, DERIVED_FROM
- **Seed data:** 500 curated concepts at launch

---

### 3. Recommendation Engine
**Directory:** [`recommendation-engine/`](./recommendation-engine/)
**Mission:** Surface the right game, template, or asset to each creator at the right moment.
**Key SLOs:** <100ms p99 API latency, >15% CTR (A/B tested), <1hr recommendation freshness.

| File | Purpose |
|------|---------|
| [mission.md](./recommendation-engine/mission.md) | Mission, SLOs, 4 rec types, business metrics |
| [architecture.md](./recommendation-engine/architecture.md) | ALS model, feature signals, A/B testing, API contracts |
| [tech-stack.md](./recommendation-engine/tech-stack.md) | Python/scikit-learn, Spark MLlib, Golang serving, Airflow, Redis |
| [workflows.md](./recommendation-engine/workflows.md) | Event capture, nightly training, serving, A/B assignment, CTR measurement |
| [roadmap.md](./recommendation-engine/roadmap.md) | Phase 7: data infra → popularity → collaborative filtering → full API |
| [testing.md](./recommendation-engine/testing.md) | Offline eval (P@10, R@10, NDCG@10), A/B validation, latency, cold start |

**Primary API:**
```
GET  /v1/recommendations/games      → {items: RecommendedGame[], rec_source}
GET  /v1/recommendations/templates  → {items: RecommendedTemplate[]}
GET  /v1/recommendations/assets     → {items: RecommendedAsset[]}
GET  /v1/recommendations/creators   → {items: RecommendedCreator[]}
POST /v1/recommendations/events     → log click/impression
```

**Model:** ALS (k=50 latent factors), nightly Airflow training pipeline, pre-computed results in Redis.

---

### 4. Agent Subsystem
**Directory:** [`agents/`](./agents/)
**Mission:** A fleet of 13 specialized AI agents that collaboratively generate, test, validate, optimize, and deploy games.
**Orchestration:** NATS JetStream message bus, execution DAG owned by orchestrator-agent.

**Overview Documents:**
| File | Purpose |
|------|---------|
| [agents/INDEX.md](./agents/INDEX.md) | Navigation map for all 13 agent specs |
| [agents/AGENT-ORCHESTRATION-MODEL.md](./agents/AGENT-ORCHESTRATION-MODEL.md) | Full orchestration architecture: NATS, DAG, state, failure, observability |

**Agent Roster:**

#### Core Pipeline Agents (game generation DAG)
| Agent | File | Purpose | Max Concurrent |
|-------|------|---------|----------------|
| Orchestrator | [orchestrator-agent.md](./agents/orchestrator-agent.md) | Owns execution DAG, coordinates all agents | 5 |
| Planner | [planner-agent.md](./agents/planner-agent.md) | Converts prompt → structured GameSpec | 10 |
| Implementer | [implementer-agent.md](./agents/implementer-agent.md) | Generates Phaser 3 game code from GameSpec | 20 |
| Tester | [tester-agent.md](./agents/tester-agent.md) | Automated Playwright tests on generated game | 20 |
| Critic | [critic-agent.md](./agents/critic-agent.md) | 5-dimension quality rubric evaluation | 10 |

#### Analysis Agents
| Agent | File | Purpose | Max Concurrent |
|-------|------|---------|----------------|
| Adversarial | [adversarial-agent.md](./agents/adversarial-agent.md) | Attempts to break game (fuzzing, edge cases) | 10 |
| Security | [security-agent.md](./agents/security-agent.md) | Scans code for vulnerabilities and policy violations | 10 |
| Multiplayer Validator | [multiplayer-validation-agent.md](./agents/multiplayer-validation-agent.md) | Validates multiplayer correctness and desync risk | 5 |

#### Infrastructure Agents
| Agent | File | Purpose | Max Concurrent |
|-------|------|---------|----------------|
| Retrieval | [retrieval-agent.md](./agents/retrieval-agent.md) | Queries concept graph for reusable components | 10 |
| Optimization | [optimization-agent.md](./agents/optimization-agent.md) | Improves FPS, memory, load time, bundle size | 10 |
| Deployment | [deployment-agent.md](./agents/deployment-agent.md) | Deploys game to sandbox (R2 + Kubernetes + DNS) | 20 |
| Synthesizer | [synthesizer-agent.md](./agents/synthesizer-agent.md) | Merges outputs from parallel implementer runs | 5 |
| Sandbox Enforcer | [sandbox-enforcement-agent.md](./agents/sandbox-enforcement-agent.md) | Continuous quota enforcement daemon | 1 (HA pair) |

---

## System Interaction Map

```
User Prompt
    │
    ▼
POST /v1/ai/generate
    │
    ▼
┌─────────────────────────────────────────────┐
│              Orchestrator Agent              │
│  (owns DAG, manages 60s budget, fan-out)    │
└─────────────────────────────────────────────┘
    │              │
    ▼              ▼ (parallel)
Planner       Retrieval Agent
Agent         (concept graph +
(GameSpec)     templates + assets)
    │
    ▼
Implementer Agent
(Phaser 3 code generation)
    │
    ├──────────────┐
    ▼              ▼ (parallel)
Tester         Security Agent
Agent          (vulnerability scan)
    │
    ▼
Critic Agent
(quality rubric 1-10)
    │
    ├── PASS ────────────────┐
    │                        ▼
    │                Deployment Agent
    │                (R2 + K8s + DNS)
    │                        │
    └── FAIL (retry) ────────┘
         │
         ▼
    Implementer (retry with critic hints)
```

---

## Cross-Cutting Concerns

### Observability
- **Tracing:** OpenTelemetry spans for every agent invocation (tags: agent.id, agent.type, job.id, step.name)
- **Metrics:** Prometheus counters/histograms per agent (invocations, duration, failures)
- **Dashboards:** Grafana — "AI Systems Overview", "Agent Pipeline Health", "Recommendation Quality"
- **Alerting:** PagerDuty alerts for: generation failure rate >10%, agent failure escalation, recommendation CTR drop >5% WoW

### Failure Handling
- **Per-agent retries:** max 3, exponential backoff (1s, 5s, 25s)
- **Escalation:** after 3 retries → `platform.human_review` NATS queue → PagerDuty on-call
- **Dead letter:** failed jobs preserved in `job_failures` PostgreSQL table for post-mortem

### Security
- **Agent auth:** each agent type has dedicated NATS credentials (NKey)
- **Secret injection:** Kubernetes secrets mounted as env vars (never baked into images)
- **Generated code isolation:** all generated games run in Wasmtime sandboxes with CPU/memory quotas enforced by sandbox-enforcement-agent

### Cost Controls
- **LLM budget:** $500/month hard cap (tracked per job, blocked if exceeded)
- **Per-generation cost:** ~$0.013–$0.03 (intent parsing + spec generation)
- **Embedding cost:** ~$0.00002/concept for text-embedding-3-small

---

## Technology Summary

| Layer | Technology | Version |
|-------|-----------|---------|
| LLM (primary) | Gemini 1.5 Pro | gemini-1.5-pro-001 |
| LLM (fallback) | Gemini 1.0 Pro | gemini-1.0-pro-002 |
| Game runtime | Phaser 3 | 3.70.0 |
| Code scaffold | Go text/template | stdlib |
| Bundler | esbuild | 0.20.0 |
| Validation browser | Playwright + Chromium | 1.42 / 123 |
| WASM isolation | Wasmtime | 17.0 |
| Graph database | PostgreSQL 16 + pgvector | 0.5.1 |
| Cache | Redis | 7.2 |
| Message bus | NATS JetStream | 2.10 |
| API framework | Golang + Fiber | v2.52 |
| ML training | scikit-learn / Spark MLlib | 1.4 / 3.5 |
| Pipeline orchestration | Apache Airflow | 2.8 |
| Embeddings | OpenAI text-embedding-3-small | 1536 dims |
| Container platform | Kubernetes | 1.29 |
| Object storage | Cloudflare R2 | — |

---

## Related Specs

- [01-platform-foundation/](../01-platform-foundation/) — Core infrastructure, auth, API gateway
- [02-game-engine/](../02-game-engine/) — Phaser 3 runtime, sandbox architecture
- [03-sandbox-security/](../03-sandbox-security/) — Container isolation, quota enforcement
- [04-multiplayer/](../04-multiplayer/) — WebSocket server, authoritative tick loop
- [05-asset-pipeline/](../05-asset-pipeline/) — Asset library, CDN, TexturePacker
- [07-creator-tools/](../07-creator-tools/) — Visual editor, concept browser UI
