# Platform Specs — Master Navigation Index

> **Version**: 1.0.0 | **Last Updated**: 2026-05-20 | **Status**: Active Engineering Contract

This document is the canonical entry point for the AI-native Game Creation Operating System specification. Every module, service, agent, and infrastructure component is indexed here.

---

## 🗂️ Top-Level Topology Documents

| File | Description | Owner |
|------|-------------|-------|
| [PHASES.md](./PHASES.md) | Phase 0–8 milestones, gate criteria, inter-phase dependencies | Platform Architecture |
| [SERVICE-TOPOLOGY.md](./SERVICE-TOPOLOGY.md) | Full service graph: all services, protocols, data flows | Infrastructure Lead |
| [EVENT-TOPOLOGY.md](./EVENT-TOPOLOGY.md) | All NATS/Kafka topics, producers, consumers, schemas | Platform Architecture |
| [API-CONTRACTS.md](./API-CONTRACTS.md) | Cross-service API surface, versioning strategy, breaking change policy | API Governance |
| [SECURITY-MODEL.md](./SECURITY-MODEL.md) | Threat model, trust boundaries, zero-trust enforcement | Security Lead |
| [OBSERVABILITY-STRATEGY.md](./OBSERVABILITY-STRATEGY.md) | Tracing, metrics, alerting coverage across all subsystems | SRE Lead |

---

## 📁 Module Directory

### /00-foundation — Engineering Foundation
| File | Description |
|------|-------------|
| [spec-system.md](./00-foundation/spec-system.md) | How specs are written, versioned, and enforced |
| [module-ownership.md](./00-foundation/module-ownership.md) | Owner map: every module → team → on-call |
| [dependency-graph.md](./00-foundation/dependency-graph.md) | Full module dependency tree |
| [workflow-map.md](./00-foundation/workflow-map.md) | Cross-system workflow index |
| [adr/ADR-001](./00-foundation/adr/ADR-001-event-bus-selection.md) | Event bus selection rationale |
| [adr/ADR-002](./00-foundation/adr/ADR-002-sandbox-isolation-model.md) | Sandbox isolation model |
| [adr/ADR-003](./00-foundation/adr/ADR-003-multiplayer-sync-strategy.md) | Multiplayer sync strategy |
| [adr/ADR-004](./00-foundation/adr/ADR-004-concept-graph-storage.md) | Concept graph storage decision |

### /01-platform-core — Core Platform Services
| Module | Description | Phase |
|--------|-------------|-------|
| [auth](./01-platform-core/auth/) | JWT + OAuth2 + session lifecycle | Phase 1 |
| [creator-profile](./01-platform-core/creator-profile/) | Profile schema, avatar system, reputation | Phase 1 |
| [social-graph](./01-platform-core/social-graph/) | Follow graph, activity feeds, fan-out | Phase 1 |
| [notifications](./01-platform-core/notifications/) | WebSocket, push, email channel routing | Phase 1 |
| [analytics-telemetry](./01-platform-core/analytics-telemetry/) | Event ingestion pipeline, real-time dashboards | Phase 1 |

### /02-game-builder — Visual Game Builder
| Module | Description | Phase |
|--------|-------------|-------|
| [builder-studio](./02-game-builder/builder-studio/) | Canvas engine, component tree, undo/redo | Phase 2 |
| [live-preview](./02-game-builder/live-preview/) | Hot-reload pipeline, iframe sandboxing | Phase 2 |
| [collaboration](./02-game-builder/collaboration/) | CRDT model (Yjs), presence, conflict resolution | Phase 2 |
| [asset-browser](./02-game-builder/asset-browser/) | Asset search, CDN preview, drag-to-canvas | Phase 2 |
| [monaco-scripting](./02-game-builder/monaco-scripting/) | In-browser code editor, language server | Phase 2 |

### /03-game-engine — Gameplay Engine Systems
| Module | Description | Phase |
|--------|-------------|-------|
| [physics-engine](./03-game-engine/physics-engine/) | Collision detection, rigid body, constraints | Phase 3 |
| [rendering-engine](./03-game-engine/rendering-engine/) | 2D rendering, batching, camera system | Phase 3 |
| [scene-management](./03-game-engine/scene-management/) | Scene graph, loading, transitions | Phase 3 |
| [animation-system](./03-game-engine/animation-system/) | Sprite animation, tweens, state machines | Phase 3 |
| [audio-engine](./03-game-engine/audio-engine/) | Spatial audio, mixing, streaming | Phase 3 |
| [combat-framework](./03-game-engine/combat-framework/) | Hitbox/hurtbox, damage, status effects | Phase 3 |
| [npc-ai](./03-game-engine/npc-ai/) | Behavior trees, pathfinding, state machines | Phase 3 |
| [inventory-system](./03-game-engine/inventory-system/) | Grid inventory, stacking, persistence | Phase 3 |
| [quest-system](./03-game-engine/quest-system/) | Quest graph, objectives, completion tracking | Phase 3 |
| [dialogue-engine](./03-game-engine/dialogue-engine/) | Branching dialogue, conditions, actions | Phase 3 |
| [runtime-scripting](./03-game-engine/runtime-scripting/) | Lua/JS scripting runtime, API exposure | Phase 3 |
| [multiplayer-sync](./03-game-engine/multiplayer-sync/) | Authoritative server, delta compression | Phase 3 |
| [ui-hud-framework](./03-game-engine/ui-hud-framework/) | HUD components, minimap, overlay system | Phase 3 |
| [save-system](./03-game-engine/save-system/) | Serialization, cloud saves, versioning | Phase 3 |
| [procedural-generation](./03-game-engine/procedural-generation/) | World gen, noise, room generation | Phase 3 |

### /04-sandbox-runtime — Isolated Execution Environments
| Module | Description | Phase |
|--------|-------------|-------|
| [wasm-runtime](./04-sandbox-runtime/wasm-runtime/) | WASM module lifecycle, memory model | Phase 4 |
| [docker-isolation](./04-sandbox-runtime/docker-isolation/) | Container spec, seccomp, network namespace | Phase 4 |
| [resource-quota](./04-sandbox-runtime/resource-quota/) | CPU throttling, memory limits, I/O caps | Phase 4 |
| [security-policies](./04-sandbox-runtime/security-policies/) | Filesystem restrictions, syscall allowlist | Phase 4 |
| [exploit-prevention](./04-sandbox-runtime/exploit-prevention/) | Runtime monitoring, anomaly detection | Phase 4 |

### /05-multiplayer — Multiplayer Infrastructure
| Module | Description | Phase |
|--------|-------------|-------|
| [matchmaking](./05-multiplayer/matchmaking/) | Skill-based matching, lobby management | Phase 5 |
| [session-management](./05-multiplayer/session-management/) | Session lifecycle, reconnection, TTL | Phase 5 |
| [state-sync](./05-multiplayer/state-sync/) | Authoritative server, delta compression, rollback | Phase 5 |
| [latency-compensation](./05-multiplayer/latency-compensation/) | Client prediction, interpolation, lag compensation | Phase 5 |
| [anti-cheat](./05-multiplayer/anti-cheat/) | Behavioral analysis, server validation, reporting | Phase 5 |

### /06-ai-systems — AI-Native Systems
| Module | Description | Phase |
|--------|-------------|-------|
| [prompt-to-game-engine](./06-ai-systems/prompt-to-game-engine/) | Prompt → concept graph → spec → code pipeline | Phase 6 |
| [concept-graph-engine](./06-ai-systems/concept-graph-engine/) | Graph schema, node types, edge relationships | Phase 6 |
| [recommendation-engine](./06-ai-systems/recommendation-engine/) | Personalized game/asset recommendations | Phase 6 |
| [agents/](./06-ai-systems/agents/) | 13 autonomous AI agents — full specs | Phase 6 |

### /07-creator-economy — Marketplace & Monetization
| Module | Description | Phase |
|--------|-------------|-------|
| [asset-marketplace](./07-creator-economy/asset-marketplace/) | Asset listing, purchase, licensing | Phase 7 |
| [monetization](./07-creator-economy/monetization/) | Revenue share, subscriptions, IAP, payouts | Phase 7 |
| [game-discovery](./07-creator-economy/game-discovery/) | Search, trending, categories, algorithmic feeds | Phase 7 |
| [moderation-trust](./07-creator-economy/moderation-trust/) | Content policy, reporting, appeals | Phase 7 |

### /08-github-ingestion — GitHub Template Ingestion Pipeline
| Module | Description | Phase |
|--------|-------------|-------|
| [INGESTION-PIPELINE.md](./08-github-ingestion/INGESTION-PIPELINE.md) | End-to-end pipeline overview | Phase 6 |
| [template-extractor](./08-github-ingestion/template-extractor/) | Repo scanning, structure analysis | Phase 6 |
| [asset-normalizer](./08-github-ingestion/asset-normalizer/) | Format conversion, CDN upload | Phase 6 |
| [mechanic-classifier](./08-github-ingestion/mechanic-classifier/) | AI-powered gameplay tag classification | Phase 6 |
| [component-mapper](./08-github-ingestion/component-mapper/) | Map game code to platform components | Phase 6 |
| [game-library](./08-github-ingestion/game-library/) | Template catalog, versioning, remix graph | Phase 6 |

### /09-infrastructure — Platform Infrastructure
| Module | Description | Phase |
|--------|-------------|-------|
| [deployment](./09-infrastructure/deployment/) | Kubernetes, Helm, namespace strategy | Phase 8 |
| [observability](./09-infrastructure/observability/) | OpenTelemetry, Prometheus, Grafana | Phase 8 |
| [autoscaling](./09-infrastructure/autoscaling/) | HPA, KEDA, cold start mitigation | Phase 8 |
| [infrastructure-as-code](./09-infrastructure/infrastructure-as-code/) | Terraform modules, state management | Phase 8 |

---

## 🏷️ Ownership Quick Reference

| Area | Engineering Lead | On-Call Rotation |
|------|-----------------|-----------------|
| Platform Core | Core Platform Team | platform-core-oncall |
| Game Builder | Builder Team | builder-oncall |
| Game Engine | Engine Team | engine-oncall |
| Sandbox Runtime | Security/Infra Team | sandbox-oncall |
| Multiplayer | Multiplayer Team | multiplayer-oncall |
| AI Systems | AI Platform Team | ai-oncall |
| Creator Economy | Economy Team | economy-oncall |
| GitHub Ingestion | Data Engineering | ingestion-oncall |
| Infrastructure | SRE Team | sre-oncall |

---

## 📊 Spec Completeness Status

All modules: ✅ Complete — Zero placeholders. Every file is an engineering source of truth.
