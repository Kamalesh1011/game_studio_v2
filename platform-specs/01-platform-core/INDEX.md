# 01-Platform-Core — Engineering Specification Index

**Domain:** Platform Foundation  
**Revision:** 1.0.0  
**Status:** In Progress  
**Owner:** Core Platform Team  
**Last Updated:** 2026-05-20

---

## Overview

The `01-platform-core` domain contains the foundational services that every other platform module depends on. These services are not game-specific; they underpin the entire AI-native Game Creation Operating System — handling identity, relationships, delivery, analytics, and trust boundaries.

All modules in this directory expose REST APIs over HTTPS, publish/subscribe events over NATS JetStream, and authenticate requests using the JWT access tokens issued by the Auth module. Modules are independently deployable Go services running in Kubernetes.

---

## Module Directory

| Module | Description | Owner | SLO | Spec Status |
|---|---|---|---|---|
| [auth](./auth/INDEX.md) | Authentication, authorization, JWT lifecycle, OAuth2, session management | Core Platform Team | 99.9% uptime, <50ms token validation p99 | Draft |
| [creator-profile](./creator-profile/INDEX.md) | Creator identity, avatar, reputation, XP, achievements, portfolio | Core Platform Team | <100ms profile read p99 | Draft |
| [social-graph](./social-graph/INDEX.md) | Follow relationships, activity feeds, fan-out distribution | Core Platform Team | <50ms write p99, <100ms feed read p99 | Draft |
| [notifications](./notifications/INDEX.md) | WebSocket, FCM/APNs push, email — multi-channel notification delivery | Core Platform Team | <100ms WebSocket p99, zero duplicates | Draft |
| [analytics-telemetry](./analytics-telemetry/INDEX.md) | Event ingestion, real-time aggregation, batch reporting, dashboards | Data Platform Team | <10ms ingest p99, <5s dashboard latency | Draft |

---

## Shared Infrastructure Dependencies

All modules in `01-platform-core` depend on the following shared infrastructure, which must be provisioned before any service can run in production:

| Resource | Type | Provisioned By | Notes |
|---|---|---|---|
| PostgreSQL 16 cluster | Managed DB (CloudSQL / RDS) | Platform SRE | Each module owns its own schema/database |
| Redis 7.2 cluster | Managed Cache | Platform SRE | Shared cluster with keyspace segregation |
| NATS JetStream 2.10 | Message broker | Platform SRE | Separate stream per domain |
| Kafka 3.7 | Event streaming | Data Platform SRE | Used by analytics-telemetry only |
| Cloudflare R2 | Object storage | Platform SRE | Shared bucket with prefix namespacing |
| HashiCorp Vault 1.16 | Secrets management | Security Team | All private keys, API secrets |
| Kubernetes 1.30 | Container orchestration | Platform SRE | All services deploy as Deployments |
| Prometheus + Grafana | Observability | Platform SRE | All services expose /metrics |

---

## Cross-Module Event Contracts

Modules communicate asynchronously through NATS JetStream. Events emitted by one module and consumed by another are subject to schema versioning. Breaking changes require a new event type with the old type deprecated over two release cycles.

| Event Type | Publisher | Consumers | Description |
|---|---|---|---|
| `user.created` | auth | creator-profile, notifications | New user registered |
| `user.logged_in` | auth | analytics-telemetry | Login event for DAU tracking |
| `user.logged_out` | auth | analytics-telemetry, social-graph | Session terminated |
| `profile.updated` | creator-profile | social-graph, analytics-telemetry | Profile metadata changed |
| `profile.avatar_updated` | creator-profile | notifications | Avatar CDN URL changed |
| `reputation.level_up` | creator-profile | notifications, analytics-telemetry | User leveled up |
| `achievement.unlocked` | creator-profile | notifications, analytics-telemetry | Achievement earned |
| `user.followed` | social-graph | creator-profile (follower count), notifications, analytics-telemetry | Follow relationship created |
| `user.unfollowed` | social-graph | creator-profile (follower count) | Follow relationship removed |
| `feed.activity_published` | social-graph | notifications (digest), analytics-telemetry | New activity in feed |
| `notification.sent` | notifications | analytics-telemetry | Notification delivery recorded |

---

## API Gateway Integration

All services in `01-platform-core` sit behind the platform API gateway (Kong or Envoy). The gateway handles:
- JWT signature verification (using the auth service public key, cached 1 hour)
- Request ID injection (`X-Request-ID` header)
- Rate limiting (service-level, not endpoint-level — per-service config in Gateway)
- TLS termination
- Service discovery via Kubernetes service DNS

Services must NOT perform JWT signature verification themselves — only claim validation (exp, iss, sub, required permissions).

---

## Inter-Service Authentication

Service-to-service calls use short-lived JWTs with `role: PLATFORM_SERVICE` and a specific `service` claim identifying the caller. These tokens are issued by Vault's JWT secrets engine and rotated every 5 minutes. Services validate the `service` claim against an allowlist.

---

## Observability Standards

Every service in this domain MUST expose:
- `GET /health` — liveness probe (returns `{"status": "ok"}` or 503)
- `GET /ready` — readiness probe (checks DB + Redis connectivity)
- `GET /metrics` — Prometheus metrics in text exposition format
- Structured JSON logs to stdout (parsed by Fluent Bit → Elasticsearch)
- OpenTelemetry traces exported to Jaeger (sampling rate: 1% default, 100% on error)

---

## Spec File Structure (Per Module)

Each module directory contains exactly the following files:

```
{module}/
├── INDEX.md          — Module overview, API summary, dependency graph
├── mission.md        — Mission statement, success criteria, SLOs, failure definition
├── architecture.md   — System design, schemas, sequence diagrams, API contracts
├── tech-stack.md     — Technology choices with versions, rationale, alternatives rejected
├── workflows.md      — Step-by-step operational flows with decision branches
├── roadmap.md        — Phased delivery plan with dependencies and milestones
└── testing.md        — Unit, integration, load, security, and chaos test specifications
```

---

## Revision History

| Version | Date | Author | Changes |
|---|---|---|---|
| 1.0.0 | 2026-05-20 | Core Platform Team | Initial specification |
