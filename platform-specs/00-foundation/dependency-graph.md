# Dependency Graph

This document defines the module dependency tree for the AI-Native Game Creation Operating System.
Dependencies are strictly enforced: a module may only depend on modules that are listed as its dependencies.
Cycles are not allowed.

## Dependency Direction

An arrow A → B means "A depends on B" (B is a dependency of A).
In other words, A cannot function without B; B must be built before A.

## Module Dependencies

Each module's dependencies are listed below. The list is exhaustive.

### 00-foundation
- No dependencies (foundation layer)

### 01-platform-core
- auth-service: 
  - 00-foundation (for spec compliance and ADRs)
- user-profile-service:
  - 00-foundation
  - auth-service (for user ID validation)
- social-graph:
  - 00-foundation
  - user-profile-service (to get user profiles for the graph)
- notifications:
  - 00-foundation
  - auth-service (to get user IDs for sending notifications)
- analytics-telemetry:
  - 00-foundation
  - All services emit analytics events, but the service itself depends on:
    - Kafka (infrastructure, not a module) -> we treat infrastructure as a dependency but it's not in the module graph.
    - For module-to-module: none, but it consumes from Kafka which is fed by other services.

### 02-game-builder
- builder-studio:
  - 00-foundation
  - 01-platform-core/auth (for user identity)
  - 01-platform-core/user-profile-service (for user preferences, avatar)
  - 01-platform-core/notifications (for collaboration notifications)
  - 06-ai-systems/concept-graph-engine (for AI-assisted component suggestions)
  - 06-ai-systems/prompt-to-game-engine (for prompt-to-game entry point)
- live-preview:
  - 00-foundation
  - 02-game-builder/builder-studio (depends on the scene graph from the builder)
  - 03-game-engine/rendering-engine (to render the preview)
  - 03-game-engine/scene-management (to manage the preview scene)
- collaboration:
  - 00-foundation
  - 02-game-builder/builder-studio (to collaborate on the scene)
  - 01-platform-core/auth (for user identity in collaboration)
  - 01-platform-core/user-profile-service (for user details in presence)
- asset-browser:
  - 00-foundation
  - 01-platform-core/auth (for user identity, private assets)
  - 01-platform-core/analytics-telemetry (to track asset views)
  - 06-ai-systems/recommendation-engine (for asset recommendations)
- monaco-scripting:
  - 00-foundation
  - 02-game-builder/builder-studio (to edit scripts for game objects)
  - 06-ai-systems/prompt-to-game-engine (for AI-assisted code generation)

### 03-game-engine
- physics-engine:
  - 00-foundation
  - No other module dependencies (pure logic)
- rendering-engine:
  - 00-foundation
  - physics-engine (for raycasting, etc.)
  - asset-service (to fetch textures, models)
- scene-management:
  - 00-foundation
  - rendering-engine (to manage what is rendered)
  - physics-engine (for scene initialization with physics)
  - asset-service (to load scene assets)
- animation-system:
  - 00-foundation
  - rendering-engine (to animate sprites/models)
- audio-engine:
  - 00-foundation
  - asset-service (to load audio assets)
- combat-framework:
  - 00-foundation
  - physics-engine (for hit detection)
  - animation-system (for hit reactions)
  - asset-service (for hit effects)
- npc-ai:
  - 00-foundation
  - physics-engine (for pathfinding)
  - animation-system (for AI-driven animations)
  - asset-service (for AI models, textures)
- inventory-system:
  - 00-foundation
  - asset-service (for item icons, models)
- quest-system:
  - 00-foundation
  - inventory-system (for quest items)
  - dialogue-engine (for quest dialogue)
  - npc-ai (for quest-giving NPCs)
- dialogue-engine:
  - 00-foundation
  - asset-service (for dialogue portraits, audio)
- runtime-scripting:
  - 00-foundation
  - All engine systems expose APIs for scripting
- multiplayer-sync:
  - 00-foundation
  - physics-engine (to sync physics state)
  - rendering-engine (to sync render state, if needed)
  - animation-system (to sync animation state)
  - npc-ai (to sync NPC state)
  - inventory-system (to sync inventory)
  - quest-system (to sync quest progress)
  - dialogue-engine (to sync dialogue state)
- ui-hud-framework:
  - 00-foundation
  - rendering-engine (to render HUD)
  - asset-service (for HUD icons, fonts)
- save-system:
  - 00-foundation
  - All engine systems (to save their state)
  - asset-service (for save game thumbnails)

### 04-sandbox-runtime
- wasm-runtime:
  - 00-foundation
  - No module dependencies (relies on infrastructure)
- docker-isolation:
  - 00-foundation
  - No module dependencies
- resource-quota:
  - 00-foundation
  - No module dependencies
- security-policies:
  - 00-foundation
  - No module dependencies
- exploit-prevention:
  - 00-foundation
  - sandbox-controller (to receive events and apply policies)

### 05-multiplayer
- matchmaking:
  - 00-foundation
  - auth-service (for user identity, skill rating)
  - user-profile-service (to get user profile for matchmaking)
  - game-session-service (to create sessions after match)
- session-management:
  - 00-foundation
  - auth-service (for user identity)
  - user-profile-service (to get user profile)
  - game-engine-service (to validate game sessions)
- state-sync:
  - 00-foundation
  - game-engine-service (the authoritative state is from the engine)
  - multiplayer-sync (to know what state to sync)
- latency-compensation:
  - 00-foundation
  - state-sync (to adjust for latency)
  - game-engine-service (to run client-side prediction)
- anti-cheat:
  - 00-foundation
  - game-engine-service (to validate actions against game logic)
  - state-sync (to receive inputs for validation)
  - analytics-telemetry (to report anomalies)

### 06-ai-systems
- prompt-to-game-engine:
  - 00-foundation
  - 02-game-builder/concept-graph-engine (to convert prompts to concept graph)
  - 02-game-builder/game-project-service (to create game projects from specs)
- concept-graph-engine:
  - 00-foundation
  - No module dependencies (pure graph service)
- recommendation-engine:
  - 00-foundation
  - 02-game-builder/concept-graph-engine (to understand game mechanics for recommendations)
  - 02-game-builder/game-project-service (to get game metadata)
  - 01-platform-core/analytics-telemetry (to get user behavior)
  - 07-creator-economy/asset-marketplace (to recommend assets)
- agents/:
  - 00-foundation
  - Each agent has specific dependencies, but the agent framework depends on:
    - 06-ai-systems/prompt-to-game-engine (for game generation tasks)
    - 06-ai-systems/concept-graph-engine (for concept context)
    - 04-sandbox-runtime/sandbox-controller (to spawn sandboxes for testing)
    - 03-game-engine/game-engine-service (to validate game state)
    - 05-multiplayer/game-session-service (for multiplayer agent tasks)
    - 06-ai-systems/recommendation-engine (for recommendation tasks)
    - 07-creator-economy/monetization-service (for monetization tasks)
    - 07-creator-economy/marketplace-service (for marketplace tasks)

### 07-creator-economy
- asset-marketplace:
  - 00-foundation
  - 02-game-builder/asset-browser (to get asset metadata)
  - 01-platform-core/auth (for user identity, purchases)
  - 01-platform-core/payment-service (not yet defined, but we assume a payment service in monetization)
  - 06-ai-systems/recommendation-engine (for asset recommendations)
- monetization:
  - 00-foundation
  - 01-platform-core/auth (for user identity)
  - 01-platform-core/user-profile-service (to get user preferences for pricing)
  - 07-creator-economy/asset-marketplace (to list purchasable assets)
  - 07-creator-economy/game-discovery (to promote games for purchase)
  - 09-infrastructure/deployment (for Stripe integration, but infrastructure is not a module)
- game-discovery:
  - 00-foundation
  - 07-creator-economy/asset-marketplace (to show assets in games)
  - 01-platform-core/analytics-telemetry (to get trending games)
  - 06-ai-systems/recommendation-engine (for game recommendations)
- moderation-trust:
  - 00-foundation
  - 06-ai-systems/recommendation-engine (for AI content classification)
  - 07-creator-economy/asset-marketplace (to take down assets)
  - 07-creator-economy/game-discovery (to take down games)
  - 01-platform-core/auth (to ban users)

### 08-github-ingestion
- template-extractor:
  - 00-foundation
  - 06-ai-systems/concept-graph-engine (to classify mechanics)
  - 06-ai-systems/recommendation-engine (to suggest similar templates)
- asset-normalizer:
  - 00-foundation
  - 02-game-builder/asset-browser (to get asset format requirements)
  - 06-ai-systems/ai-asset-gen-service (for AI-based normalization, if used)
- mechanic-classifier:
  - 00-foundation
  - 06-ai-systems/concept-graph-engine (to use the concept graph for classification)
  - 06-ai-systems/recommendation-engine (to find similar mechanics)
- component-mapper:
  - 00-foundation
  - 02-game-builder/builder-studio (to map to platform components)
  - 03-game-engine/ (all systems, to map to engine systems)
- game-library:
  - 00-foundation
  - 08-github-ingestion/template-extractor (to get extracted templates)
  - 08-github-ingestion/asset-normalizer (to get normalized assets)
  - 08-github-ingestion/mechanic-classifier (to get classified mechanics)
  - 08-github-ingestion/component-mapper (to get component mapping)
  - 02-game-builder/game-project-service (to store and manage game projects)

### 09-infrastructure
- deployment:
  - 00-foundation
  - No module dependencies (but depends on Kubernetes, which is infrastructure)
- observability:
  - 00-foundation
  - No module dependencies (but receives data from all services)
- autoscaling:
  - 00-foundation
  - observability (to get metrics for scaling decisions)
- infrastructure-as-code:
  - 00-foundation
  - No module dependencies

## Dependency Rules

1. A module may only depend on modules in the same or lower layers (layers are not strictly defined, but we can think of 00-foundation as the base).
2. Dependencies must be acyclic.
3. If a module depends on another, the depending module must not modify the dependency's API in a breaking way without updating the dependency first and updating the dependency graph accordingly.
4. The dependency graph is the source of truth for build order and deployment order.

## Updating the Dependency Graph

When adding a new dependency between modules:
1. Update the depending module's spec to reflect the new dependency.
2. Update this file to add the dependency edge.
3. Ensure that the change does not introduce a cycle.
4. Update the version of the depending module's spec (if applicable) and the dependency graph.
5. The CI system will validate that the dependency graph is acyclic and that the depending module's spec lists the dependency.

---
**Document Version:** 1.0.0  
**Status:** Approved  
**Owner:** Platform Architecture Team  
**Last Updated:** 2026-05-20