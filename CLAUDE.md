# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repository Overview

This repository contains the specification and documentation for an AI-native Game Creation Operating System. The codebase is organized as a collection of platform specifications rather than executable code at this stage. The primary content resides in the `platform-specs/` directory, which contains detailed architectural documents, module specifications, and implementation roadmaps.

However, there are also implemented services and frontend applications in the `services/` and `frontend/` directories that correspond to Phase 2 (Game Builder) implementation.

## Key Documentation Structure

The platform follows a modular specification approach organized into these top-level domains:

- **00-foundation**: Engineering foundation (spec system, ownership, dependency graph, ADRs)
- **01-platform-core**: Core platform services (auth, creator-profile, social-graph, notifications, analytics)
- **02-game-builder**: Visual game builder (builder-studio, live-preview, collaboration, asset-browser)
- **03-game-engine**: Gameplay engine systems (physics, rendering, scene management, animation, audio, etc.)
- **04-sandbox-runtime**: Isolated execution environments (WASM, Docker, security policies)
- **05-multiplayer**: Multiplayer infrastructure (matchmaking, session management, anti-cheat)
- **06-ai-systems**: AI-native systems (prompt-to-game, concept graph, recommendation engine, AI agents)
- **07-creator-economy**: Marketplace & monetization (asset marketplace, monetization, discovery)
- **08-github-ingestion**: GitHub template ingestion pipeline
- **09-infrastructure**: Platform infrastructure (deployment, observability, autoscaling, IaC)

Each module contains:
- `mission.md`: Goals and objectives
- `architecture.md`: Technical architecture and design decisions  
- `tech-stack.md`: Technology choices and dependencies
- `roadmap.md`: Implementation timeline and milestones
- `workflows.md`: Operational procedures and processes
- `testing.md`: Testing strategies and approaches (where applicable)

## Cross-Cutting Reference Documents

Several key documents provide system-wide context:

- **PHASES.md**: Development phases (0-8) with milestones and gate criteria
- **SERVICE-TOPOLOGY.md**: Complete service graph showing all services, protocols, and data flows
- **EVENT-TOPOLOGY.md**: All event streams (NATS/Kafka topics), producers, consumers, and schemas
- **TECH-STACK.md**: Consolidated technology stack across all modules
- **SECURITY-MODEL.md**: Threat model, trust boundaries, and zero-trust enforcement approach
- **OBSERVABILITY-STRATEGY.md**: Tracing, metrics, and alerting coverage

## Implemented Components (Phase 2: Game Builder)

The following components have been implemented as part of Phase 2:

### Frontend
- **Game Builder**: React + Vite SPA (`frontend/game-builder/`)
  - PixiJS 7.3 for WebGL rendering
  - Redux Toolkit for state management
  - React Hook Form for forms
  - Yjs for real-time collaboration foundation
  - @dnd-kit for drag-and-drop (to be integrated)

### Backend Services
- **Asset Service**: File upload, metadata storage, Google Cloud Storage integration
- **Concept Graph Service**: Concept/edge CRUD, compatibility queries with Redis caching
- **Game Project Service**: Project lifecycle, versioning, forking
- **Prompt Analyzer Service**: NLP decomposition of game prompts (Vertex AI integration placeholder)

### Infrastructure
- **docker-compose.yml**: Orchestration of all services
- PostgreSQL 15 and Redis 7-alpine for data storage

## Common Development Commands

### Infrastructure & Deployment
```bash
# Start all services
docker-compose up

# Start specific services
docker-compose up game-builder asset-service concept-graph-service

# Stop and remove containers
docker-compose down

# Rebuild specific service
docker-compose build <service-name>
```

### Frontend Development (Game Builder)
```bash
# Install dependencies (run once)
cd frontend/game-builder
npm install

# Development server
npm run dev

# Build for production
npm run build

# Preview production build
npm run preview

# Run tests
npm run test

# Lint code
npm run lint

# Format code
npm run format
```

### Backend Development
```bash
# Example for Asset Service (similar for other services)
cd services/asset-service
npm install
npm run dev  # or whatever start script is defined in package.json

# Run tests (where applicable)
npm test
```

### Specification Validation
Validation involves ensuring internal consistency and correctness of specifications:

1. **Cross-reference validation**: Check that IDs, names, and references match across related documents
2. **Interface consistency**: Verify that API definitions, event schemas, and data models align between producer and consumer services
3. **Technology compatibility**: Confirm that technology choices in `tech-stack.md` files are compatible across integrated modules
4. **Phase gate criteria**: Review specifications against the gate criteria in `PHASES.md` for the current development phase

### Contributing to Specifications
When adding or modifying specifications:
1. Update the relevant module's `mission.md`, `architecture.md`, and other supporting documents
2. Ensure cross-references in topology documents (SERVICE-TOPOLOGY.md, EVENT-TOPOLOGY.md) remain accurate
3. Update dependency graphs in `00-foundation/dependency-graph.md` if relationships change
4. Consider impact on ADRs (Architecture Decision Records) in `00-foundation/adr/`

## High-Level Architecture & Structure

### Service-Oriented Microservices Architecture
The platform consists of 24+ microservices organized into 8 clusters, communicating via:
- **gRPC/mTLS**: Internal synchronous, low-latency communication
- **NATS JetStream**: Asynchronous platform operations events
- **Kafka**: High-throughput durable audit/analytics events
- **REST/HTTPS**: External-facing APIs
- **WebSocket**: Bidirectional streaming (game state relay, sandbox streams)

### Key Clusters & Responsibilities
1. **Identity Cluster** (`auth-service`, `user-profile-service`, `rbac-service`): Authentication, authorization, user management
2. **API & Routing** (`api-gateway`): Kong-based ingress with JWT validation, rate limiting, request routing
3. **Content Cluster** (`asset-service`, `concept-graph-service`, `game-project-service`): Asset management, semantic concept graph, project lifecycle
4. **Engine Cluster** (`game-engine-service`, `scene-compiler-service`): Game state validation, scene compilation to engine bundles
5. **Sandbox Cluster** (`sandbox-controller`, `sandbox-gateway`): Isolated execution environments for untrusted code
6. **Multiplayer Cluster** (`matchmaking-service`, `relay-server`, `game-session-service`, `leaderboard-service`, `anti-cheat-service`): Real-time multiplayer infrastructure
7. **AI Cluster** (`ai-orchestrator`, `proc-gen-service`, `ai-asset-gen-service`): AI agent orchestration, procedural generation, asset generation
8. **Creator Economy Cluster** (`marketplace-service`, `monetization-service`, `analytics-service`, `moderation-service`): Marketplace, payments, analytics, content moderation

### Data Flow Patterns
- **Synchronous Requests**: External clients → API Gateway → Service-to-Service gRPC calls
- **Async Events**: Services → NATS/Kafka → Event consumers (analytics, notifications, etc.)
- **Streaming Data**: Relay Server ←→ Game Clients (WebSocket), Sandbox ←→ Game Engine Service

### Technology Stack Highlights
- **Languages**: Go 1.22 (primary backend), TypeScript (frontend/game engine)
- **Databases**: PostgreSQL 15 (primary), Redis 7 (caching/queues), Elasticsearch 8 (search), BigQuery (analytics)
- **Infrastructure**: Kubernetes (GKE), Cloud Storage, Cloud CDN, Terraform, Helm
- **Security**: HashiCorp Vault (secrets), custom seccomp profiles (sandboxes), mTLS service-to-service
- **Observability**: OpenTelemetry, Prometheus, Loki, Grafana (tracing, metrics, logging)

### Development Phases (Per PHASES.md)
Work is organized into 8 phases with specific gate criteria:
- **Phase 0**: Foundation (infrastructure, tooling, governance baseline)
- **Phase 1**: Core Platform (auth, identity, API gateway)
- **Phase 2**: Game Builder (visual builder, asset management, prompt-to-game)
- **Phase 3**: Game Engine (ECS engine, server-side validation)
- **Phase 4**: Sandbox Runtime (isolated execution environments)
- **Phase 5**: Multiplayer (matchmaking, relay servers, session management)
- **Phase 6**: AI Systems (agent orchestration, procedural generation)
- **Phase 7**: Creator Economy (marketplace, monetization, analytics)
- **Phase 8**: Scaling (global distribution, operational maturity)

## Working with AI Agents

The repository extensively documents AI-native systems, particularly in:
- **06-ai-systems/**: Complete specifications for 13 autonomous AI agents
  - Each agent has its own directory with mission, architecture, and workflow documents
  - Key agents include: planner, implementer, synthesizer, retrieval, optimizer, deployment, security, and adversarial agents
- **06-ai-systems/prompt-to-game-engine/**: End-to-end pipeline from natural language prompts to executable game code
- **06-ai-systems/concept-graph-engine/**: Graph schema and relationships for AI-mediated game creation

Understanding these specifications is crucial for working with or extending the AI capabilities of the platform.

## Onboarding Guidance

New contributors should:
1. Start with `platform-specs/INDEX.md` to understand the overall structure
2. Review `PHASES.md` to understand current development focus and milestones
3. Examine `SERVICE-TOPOLOGY.md` and `EVENT-TOPOLOGY.md` for system context
4. Dive into specific module specifications based on their area of interest or contribution focus
5. Consult the 00-foundation documents for engineering processes and standards
6. For implementation work, examine the `services/` and `frontend/` directories for existing code patterns