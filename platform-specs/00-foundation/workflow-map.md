# Workflow Map

This document provides an index of cross-system workflows in the AI-Native Game Creation Operating System.
Each workflow is a sequence of steps that spans multiple modules and services.
Detailed workflow definitions reside in the respective module's `workflows.md` file.

## Workflow Index

| Workflow Name | Description | Primary Modules Involved | Related Specs |
|---------------|-------------|--------------------------|---------------|
| User Registration | Process for a new user to sign up and verify their account | auth-service, user-profile-service, notification-service | [auth-service/workflows.md](../../01-platform-core/auth/workflows.md), [user-profile-service/workflows.md](../../01-platform-core/creator-profile/workflows.md) |
| Game Creation via Prompt | User describes a game in natural language, AI generates a concept graph, and a game project is created | prompt-analyzer-service, concept-graph-service, game-project-service, ai-orchestrator | [prompt-to-game-engine/workflows.md](../../06-ai-systems/prompt-to-game-engine/workflows.md), [concept-graph-engine/workflows.md](../../06-ai-systems/concept-graph-engine/workflows.md) |
| Visual Game Building | User constructs a game scene using the drag-and-drop editor, sets properties, and previews in real-time | builder-studio, live-preview, asset-browser, monaco-scripting | [builder-studio/workflows.md](../../02-game-builder/builder-studio/workflows.md), [live-preview/workflows.md](../../02-game-builder/live-preview/workflows.md) |
| Real-time Multiplayer Matchmaking | Players join a queue, are matched into a session, and synchronize game state via the relay server | matchmaking-service, game-session-service, relay-server, anti-cheat-service | [matchmaking/workflows.md](../../05-multiplayer/matchmaking/workflows.md), [session-management/workflows.md](../../05-multiplayer/session-management/workflows.md) |
| Asset Upload and Processing | User uploads an asset, which is validated, transcoded, stored, and made available via CDN | asset-service, notification-service | [asset-service/workflows.md](../../01-platform-core/asset-browser/workflows.md) |
| AI-Assisted Playtesting | An AI agent spawns a sandbox, loads a game, plays through it, and reports bugs and balance issues | ai-playtester, sandbox-controller, game-engine-service, analytics-service | [ai-playtester/workflows.md](../../06-ai-systems/agents/ai-playtester/workflows.md) |
| Game Publishing and Marketplace Listing | A completed game is published, its metadata is indexed in the marketplace, and it becomes discoverable | game-project-service, marketplace-service, analytics-service | [game-project-service/workflows.md](../../02-game-builder/game-project-service/workflows.md), [marketplace-service/workflows.md](../../07-creator-economy/asset-marketplace/workflows.md) |
| In-Game Purchase and Revenue Share | User purchases an item or game, payment is processed, revenue is split, and payout is scheduled | monetization-service, Stripe (external), asset-marketplace, game-discovery | [monetization-service/workflows.md](../../07-creator-economy/monetization/workflows.md) |
| Content Moderation Report | A user reports inappropriate content, AI classifies it, and if confirmed, action is taken and creator reputation is affected | moderation-service, ai-orchestrator (for classification), asset-marketplace, game-discovery, user-profile-service | [moderation-service/workflows.md](../../07-creator-economy/moderation-trust/workflows.md) |
| Sandboxed Game Execution | User-created game code is executed in an isolated sandbox with resource limits and security policies | sandbox-controller, sandbox-gateway, game-engine-service | [sandbox-controller/workflows.md](../../04-sandbox-runtime/docker-isolation/workflows.md) |
| Cross-Region Deployment Failover | Traffic is routed to a healthy region during an outage, with state synchronization and minimal disruption | deployment, observability, autoscaling, infrastructure-as-code | [deployment/workflows.md](../../09-infrastructure/deployment/workflows.md) |

## Workflow Definition Guidelines

Each module's `workflows.md` should:
- List workflows that the module participates in.
- For each workflow, describe the module's role and responsibilities.
- Include sequence diagrams or step-by-step descriptions where beneficial.
- Reference other modules' workflows for end-to-end visibility.
- Be kept up-to-date with changes to the module's API or behavior.

## Updating the Workflow Map

When adding a new cross-system workflow:
1. Create or update the relevant module's `workflows.md` to detail the workflow.
2. Add an entry to this table with the workflow name, description, primary modules, and references.
3. Ensure that the workflow does not duplicate existing workflows unless it is a variant.
4. Update the version of this document if it contains breaking changes (though workflow additions are typically additive).

---
**Document Version:** 1.0.0  
**Status:** Approved  
**Owner:** Platform Architecture Team  
**Last Updated:** 2026-05-20