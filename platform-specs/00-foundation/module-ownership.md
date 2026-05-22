# Module Ownership

This document defines the ownership model for every module in the platform. Each module is assigned to an engineering team, which is responsible for its specification, implementation, maintenance, and on-call support.

## Ownership Structure

Every module has:
- **Engineering Lead**: The team responsible for the module.
- **On-Call Rotation**: The team's on-call rotation for handling production issues related to the module.
- **Product Owner**: (Optional) The product stakeholder who prioritizes work on the module.

## Module to Team Mapping

| Module | Engineering Lead | On-Call Rotation | Notes |
|--------|------------------|------------------|-------|
| 00-foundation | Platform Architecture Team | platform-architecture-oncall | Responsible for spec system, governance, and foundation ADRs. |
| 01-platform-core/auth | Core Platform Team | platform-core-oncall | Authentication, OAuth2, JWT, MFA. |
| 01-platform-core/creator-profile | Core Platform Team | platform-core-oncall | User profiles, avatars, preferences. |
| 01-platform-core/social-graph | Core Platform Team | platform-core-oncall | Follow graph, activity feeds, fan-out. |
| 01-platform-core/notifications | Core Platform Team | platform-core-oncall | Notification service (email, push, WebSocket). |
| 01-platform-core/analytics-telemetry | Core Platform Team | platform-core-oncall | Event ingestion, real-time dashboards. |
| 02-game-builder/builder-studio | Builder Team | builder-oncall | Canvas engine, component tree, undo/redo. |
| 02-game-builder/live-preview | Builder Team | builder-oncall | Hot-reload pipeline, iframe sandboxing. |
| 02-game-builder/collaboration | Builder Team | builder-oncall | CRDT model (Yjs), presence, conflict resolution. |
| 02-game-builder/asset-browser | Builder Team | builder-oncall | Asset search, CDN preview, drag-to-canvas. |
| 02-game-builder/monaco-scripting | Builder Team | builder-oncall | In-browser code editor, language server. |
| 03-game-engine/physics-engine | Engine Team | engine-oncall | Collision detection, rigid body, constraints. |
| 03-game-engine/rendering-engine | Engine Team | engine-oncall | 2D rendering, batching, camera system. |
| 03-game-engine/scene-management | Engine Team | engine-oncall | Scene graph, loading, transitions. |
| 03-game-engine/animation-system | Engine Team | engine-oncall | Sprite animation, tweens, state machines. |
| 03-game-engine/audio-engine | Engine Team | engine-oncall | Spatial audio, mixing, streaming. |
| 03-game-engine/combat-framework | Engine Team | engine-oncall | Hitbox/hurtbox, damage, status effects. |
| 03-game-engine/npc-ai | Engine Team | engine-oncall | Behavior trees, pathfinding, state machines. |
| 03-game-engine/inventory-system | Engine Team | engine-oncall | Grid inventory, stacking, persistence. |
| 03-game-engine/quest-system | Engine Team | engine-oncall | Quest graph, objectives, completion tracking. |
| 03-game-engine/dialogue-engine | Engine Team | engine-oncall | Branching dialogue, conditions, actions. |
| 03-game-engine/runtime-scripting | Engine Team | engine-oncall | Lua/JS scripting runtime, API exposure. |
| 03-game-engine/multiplayer-sync | Engine Team | engine-oncall | Authoritative server, delta compression. |
| 03-game-engine/ui-hud-framework | Engine Team | engine-oncall | HUD components, minimap, overlay system. |
| 03-game-engine/save-system | Engine Team | engine-oncall | Serialization, cloud saves, versioning. |
| 03-game-engine/procedural-generation | Engine Team | engine-oncall | World gen, noise, room generation. |
| 04-sandbox-runtime/wasm-runtime | Security/Infra Team | sandbox-oncall | WASM module lifecycle, memory model. |
| 04-sandbox-runtime/docker-isolation | Security/Infra Team | sandbox-oncall | Container spec, seccomp, network namespace. |
| 04-sandbox-runtime/resource-quota | Security/Infra Team | sandbox-oncall | CPU throttling, memory limits, I/O caps. |
| 04-sandbox-runtime/security-policies | Security/Infra Team | sandbox-oncall | Filesystem restrictions, syscall allowlist. |
| 04-sandbox-runtime/exploit-prevention | Security/Infra Team | sandbox-oncall | Runtime monitoring, anomaly detection. |
| 05-multiplayer/matchmaking | Multiplayer Team | multiplayer-oncall | Skill-based matching, lobby management. |
| 05-multiplayer/session-management | Multiplayer Team | multiplayer-oncall | Session lifecycle, reconnection, TTL. |
| 05-multiplayer/state-sync | Multiplayer Team | multiplayer-oncall | Authoritative server, delta compression, rollback. |
| 05-multiplayer/latency-compensation | Multiplayer Team | multiplayer-oncall | Client prediction, interpolation, lag compensation. |
| 05-multiplayer/anti-cheat | Multiplayer Team | multiplayer-oncall | Behavioral analysis, server validation, reporting. |
| 06-ai-systems/prompt-to-game-engine | AI Platform Team | ai-oncall | Prompt → concept graph → spec → code pipeline. |
| 06-ai-systems/concept-graph-engine | AI Platform Team | ai-oncall | Graph schema, node types, edge relationships. |
| 06-ai-systems/recommendation-engine | AI Platform Team | ai-oncall | Personalized game/asset recommendations. |
| 06-ai-systems/agents/ | AI Platform Team | ai-oncall | 13 autonomous AI agents (see subdirectories). |
| 07-creator-economy/asset-marketplace | Economy Team | economy-oncall | Asset listing, purchase, licensing. |
| 07-creator-economy/monetization | Economy Team | economy-oncall | Revenue share, subscriptions, IAP, payouts. |
| 07-creator-economy/game-discovery | Economy Team | economy-oncall | Search, trending, categories, algorithmic feeds. |
| 07-creator-economy/moderation-trust | Economy Team | economy-oncall | Content policy, reporting, appeals. |
| 08-github-ingestion/template-extractor | Data Engineering | ingestion-oncall | Repo scanning, structure analysis. |
| 08-github-ingestion/asset-normalizer | Data Engineering | ingestion-oncall | Format conversion, CDN upload. |
| 08-github-ingestion/mechanic-classifier | Data Engineering | ingestion-oncall | AI-powered gameplay tag classification. |
| 08-github-ingestion/component-mapper | Data Engineering | ingestion-oncall | Map game code to platform components. |
| 08-github-ingestion/game-library | Data Engineering | ingestion-oncall | Template catalog, versioning, remix graph. |
| 09-infrastructure/deployment | SRE Team | sre-oncall | Kubernetes, Helm, namespace strategy. |
| 09-infrastructure/observability | SRE Team | sre-oncall | OpenTelemetry, Prometheus, Grafana. |
| 09-infrastructure/autoscaling | SRE Team | sre-oncall | HPA, KEDA, cold start mitigation. |
| 09-infrastructure/infrastructure-as-code | SRE Team | sre-oncall | Terraform modules, state management. |

## Cross-Cutting Responsibilities


- **Platform Architecture Team**: Owns the spec system, service topology, event topology, and ADRs. Responsible for ensuring architectural consistency across modules.
- **SRE Team**: Owns the infrastructure, observability, and deployment pipelines. Responsible for platform reliability and scalability.
- **Security Lead**: (Role, not a team) Responsible for the security model and threat modeling, working with the Security/Infra Team.

## On-Call Escalation

If an on-call engineer cannot resolve an issue within 15 minutes, they must escalate to the module's engineering lead. If the issue is cross-cutting or involves multiple modules, the Platform Architecture Team must be consulted.

## Updating Ownership

Changes to module ownership must be made by:
1. Updating this file in a pull request.
2. Getting approval from the current engineering lead (if applicable) and the Platform Architecture Team.
3. Updating any relevant documentation (e.g., runbooks, incident response guides) that reference the old ownership.

## Related Specifications

- [spec-system.md](./spec-system.md): How specs are written, versioned, and enforced.
- [dependency-graph.md](./dependency-graph.md): The module dependency tree.
- [workflow-map.md](./workflow-map.md): Cross-system workflow index.
- [SERVICE-TOPOLOGY.md](../SERVICE-TOPOLOGY.md): Detailed service responsibilities and communication patterns.

---
**Document Version:** 1.0.0  
**Status:** Approved  
**Owner:** Platform Architecture Team  
**Last Updated:** 2026-05-20