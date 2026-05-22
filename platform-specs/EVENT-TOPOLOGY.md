# Event Topology: AI-Native Game Creation OS

**Document Version:** 1.0.0  
**Status:** Approved  
**Owner:** Platform Architecture Team  
**Last Updated:** 2026-05-20

---

## Overview

The platform operates a dual event bus architecture:

- **NATS JetStream** — primary event bus for low-latency platform operations, real-time AI agent coordination, sandbox lifecycle events, and notification dispatch. Target latency: <5ms publish-to-consumer.
- **Apache Kafka** — high-throughput durable event log for analytics, audit trails, session input recording, and any event requiring multi-day retention with guaranteed delivery. Target throughput: 10M msg/sec.

Events are defined using a Protobuf-compatible schema. All messages are serialized as Protocol Buffers (binary). Schema evolution follows the backward-compatible field addition rule: never remove or renumber fields. All events include a common header.

---

## Common Event Envelope

```protobuf
// common/v1/envelope.proto
message EventEnvelope {
  string event_id       = 1;  // UUID v4, globally unique
  string event_type     = 2;  // e.g., "platform.auth.user_registered"
  string source_service = 3;  // e.g., "auth-service"
  int64  timestamp_ms   = 4;  // Unix epoch milliseconds
  string correlation_id = 5;  // Trace correlation ID (matches OTEL trace ID)
  string schema_version = 6;  // Semver of the payload schema, e.g., "1.0.0"
  bytes  payload        = 7;  // Protobuf-serialized event-specific message
}
```

---

## NATS JetStream Configuration

### Stream: `PLATFORM_AUTH`

| Property | Value |
|----------|-------|
| **Stream Name** | `PLATFORM_AUTH` |
| **Subjects** | `platform.auth.>` |
| **Retention Policy** | `LimitsPolicy` (time-based) |
| **Max Age** | 7 days |
| **Max Message Size** | 64 KB |
| **Storage** | File (SSD) |
| **Replicas** | 3 |
| **Discard Policy** | `DiscardOld` |
| **Max Messages** | 10,000,000 |

**Consumer Groups:**
- `auth-notification-consumer` — notification-service; delivers-to `platform.auth.user_registered`, `platform.auth.password_reset_requested`; AckPolicy: `AckExplicit`; MaxDeliver: 5; AckWait: 30s
- `auth-analytics-consumer` — analytics-service; delivers-to `platform.auth.>`; AckPolicy: `AckExplicit`; MaxDeliver: 3; AckWait: 60s

**Subjects and Schemas:**

```protobuf
// Subject: platform.auth.user_registered
message UserRegisteredEvent {
  string user_id        = 1;
  string email          = 2;
  string display_name   = 3;
  string auth_provider  = 4;  // "email", "google", "github", "discord"
  int64  registered_at  = 5;
  string ip_address     = 6;
  string country_code   = 7;
}

// Subject: platform.auth.login_succeeded
message LoginSucceededEvent {
  string user_id       = 1;
  string auth_provider = 2;
  int64  logged_in_at  = 3;
  string ip_address    = 4;
  string user_agent    = 5;
  bool   mfa_used      = 6;
}

// Subject: platform.auth.login_failed
message LoginFailedEvent {
  string email_or_id   = 1;
  string failure_reason = 2;  // "invalid_password", "account_locked", "mfa_required"
  int64  attempted_at  = 3;
  string ip_address    = 4;
  int32  attempt_count = 5;
}

// Subject: platform.auth.password_reset_requested
message PasswordResetRequestedEvent {
  string user_id     = 1;
  string email       = 2;
  string reset_token = 3;  // SHA-256 hash only, not plaintext
  int64  expires_at  = 4;
}

// Subject: platform.auth.token_revoked
message TokenRevokedEvent {
  string user_id    = 1;
  string jti        = 2;  // JWT ID that was revoked
  string reason     = 3;  // "logout", "admin_revoke", "security_event"
  int64  revoked_at = 4;
}
```

---

### Stream: `PLATFORM_GAMES`

| Property | Value |
|----------|-------|
| **Stream Name** | `PLATFORM_GAMES` |
| **Subjects** | `platform.games.>` |
| **Retention Policy** | `LimitsPolicy` |
| **Max Age** | 30 days |
| **Max Message Size** | 1 MB |
| **Storage** | File (SSD) |
| **Replicas** | 3 |
| **Discard Policy** | `DiscardOld` |
| **Max Messages** | 50,000,000 |

**Consumer Groups:**
- `games-marketplace-consumer` — marketplace-service; subjects: `platform.games.published`, `platform.games.unpublished`; AckExplicit; MaxDeliver: 5
- `games-compiler-consumer` — scene-compiler-service; subjects: `platform.games.compile_requested`; AckExplicit; MaxDeliver: 3; MaxAckPending: 50
- `games-analytics-consumer` — analytics-service; subjects: `platform.games.>`; AckExplicit; MaxDeliver: 3

**Subjects and Schemas:**

```protobuf
// Subject: platform.games.created
message GameCreatedEvent {
  string game_id          = 1;
  string creator_user_id  = 2;
  string title            = 3;
  string description      = 4;
  repeated string tags    = 5;
  string visibility       = 6;  // "private", "unlisted", "public"
  int64  created_at       = 7;
  bool   is_fork          = 8;
  string forked_from_id   = 9;  // only if is_fork == true
}

// Subject: platform.games.published
message GamePublishedEvent {
  string game_id          = 1;
  string creator_user_id  = 2;
  string bundle_hash      = 3;  // SHA-256 of compiled bundle
  string bundle_url       = 4;
  string thumbnail_url    = 5;
  repeated string genre_concepts = 6;
  string version          = 7;
  int64  published_at     = 8;
  bool   monetization_enabled = 9;
  double price_usd        = 10;
}

// Subject: platform.games.compile_requested
message GameCompileRequestedEvent {
  string game_id     = 1;
  string project_version = 2;
  string requester_id   = 3;
  int64  requested_at   = 4;
  string priority       = 5;  // "low", "normal", "high"
}

// Subject: platform.games.deleted
message GameDeletedEvent {
  string game_id          = 1;
  string deleted_by       = 2;
  string reason           = 3;  // "creator_request", "moderation", "admin"
  int64  deleted_at       = 4;
  bool   content_preserved = 5;  // GDPR: is content preserved for legal hold?
}
```

---

### Stream: `PLATFORM_SANDBOX`

| Property | Value |
|----------|-------|
| **Stream Name** | `PLATFORM_SANDBOX` |
| **Subjects** | `platform.sandbox.>` |
| **Retention Policy** | `LimitsPolicy` |
| **Max Age** | 7 days |
| **Max Message Size** | 256 KB |
| **Storage** | File (SSD) |
| **Replicas** | 3 |
| **Discard Policy** | `DiscardOld` |

**Consumer Groups:**
- `sandbox-monitor-consumer` — observability pipeline; all subjects; AckExplicit
- `sandbox-analytics-consumer` — analytics-service; AckExplicit; MaxDeliver: 3

**Subjects and Schemas:**

```protobuf
// Subject: platform.sandbox.spawned
message SandboxSpawnedEvent {
  string sandbox_id    = 1;
  string game_id       = 2;
  string user_id       = 3;
  string node_id       = 4;  // Kubernetes node name
  int64  spawned_at    = 5;
  int32  spawn_latency_ms = 6;
  string purpose       = 7;  // "play", "ai_playtester", "preview"
}

// Subject: platform.sandbox.terminated
message SandboxTerminatedEvent {
  string sandbox_id         = 1;
  string game_id            = 2;
  string user_id            = 3;
  int64  terminated_at      = 4;
  string termination_reason = 5;  // "user_exit", "timeout", "oom_kill", "cpu_throttle", "security_violation"
  int64  lifetime_ms        = 6;
  double peak_cpu_usage     = 7;
  int64  peak_mem_bytes     = 8;
}

// Subject: platform.sandbox.security_violation
message SandboxSecurityViolationEvent {
  string sandbox_id    = 1;
  string game_id       = 2;
  string user_id       = 3;
  string violation_type = 4;  // "blocked_syscall", "network_policy_violation", "resource_exhaustion"
  string syscall_name  = 5;
  int64  detected_at   = 6;
  string raw_event     = 7;
}
```

---

### Stream: `PLATFORM_MATCHMAKING`

| Property | Value |
|----------|-------|
| **Stream Name** | `PLATFORM_MATCHMAKING` |
| **Subjects** | `platform.matchmaking.>` |
| **Retention Policy** | `LimitsPolicy` |
| **Max Age** | 3 days |
| **Max Message Size** | 128 KB |
| **Replicas** | 3 |

**Subjects and Schemas:**

```protobuf
// Subject: platform.matchmaking.player_queued
message PlayerQueuedEvent {
  string queue_id     = 1;
  string user_id      = 2;
  string game_id      = 3;
  int32  skill_rating = 4;
  string region       = 5;
  int64  queued_at    = 6;
}

// Subject: platform.matchmaking.matched
message MatchedEvent {
  string match_id         = 1;
  string game_id          = 2;
  repeated string user_ids = 3;
  string session_id       = 4;
  string relay_endpoint   = 5;  // WebSocket URL for the assigned relay
  int64  matched_at       = 6;
  int32  queue_wait_ms    = 7;
}
```

---

### Stream: `AI_TASKS`

| Property | Value |
|----------|-------|
| **Stream Name** | `AI_TASKS` |
| **Subjects** | `ai.tasks.>` |
| **Retention Policy** | `WorkQueuePolicy` |
| **Max Age** | 24 hours |
| **Max Message Size** | 4 MB |
| **Replicas** | 3 |
| **Delivery Policy** | `DeliverAll` |

**Consumer Groups:**
- `ai-procgen-worker` — proc-gen-service workers (pull consumer); MaxAckPending: 20
- `ai-assetgen-worker` — ai-asset-gen-service workers (pull consumer); MaxAckPending: 10
- `ai-playtester-worker` — ai-playtester workers (pull consumer); MaxAckPending: 5

**Subjects and Schemas:**

```protobuf
// Subject: ai.tasks.pending
message AITaskEvent {
  string task_id       = 1;
  string job_id        = 2;
  string task_type     = 3;  // "generate_level", "generate_dialogue", "generate_image", "playtest"
  string requester_id  = 4;
  string game_id       = 5;
  bytes  parameters    = 6;  // task-type-specific parameters (Protobuf encoded)
  string priority      = 7;  // "low", "normal", "high", "urgent"
  int64  created_at    = 8;
  int64  deadline_ms   = 9;  // absolute deadline; drop after this
}

// Subject: ai.tasks.completed
message AITaskCompletedEvent {
  string task_id       = 1;
  string job_id        = 2;
  string task_type     = 3;
  bool   success       = 4;
  bytes  result        = 5;  // task-type-specific result (Protobuf encoded)
  string error_message = 6;
  int64  completed_at  = 7;
  int32  duration_ms   = 8;
  int32  token_count   = 9;  // LLM tokens consumed (0 for non-LLM tasks)
}
```

---

### Stream: `PLATFORM_NOTIFICATIONS`

| Property | Value |
|----------|-------|
| **Stream Name** | `PLATFORM_NOTIFICATIONS` |
| **Subjects** | `platform.notifications.>` |
| **Retention Policy** | `LimitsPolicy` |
| **Max Age** | 24 hours |
| **Max Message Size** | 64 KB |
| **Replicas** | 3 |

```protobuf
// Subject: platform.notifications.send
message SendNotificationEvent {
  string notification_id  = 1;
  string user_id          = 2;
  string channel          = 3;  // "email", "push", "in_app", "all"
  string template_id      = 4;
  map<string, string> template_vars = 5;
  string priority         = 6;  // "low", "normal", "high"
  int64  send_at          = 7;  // 0 = immediate
}
```

---

## Kafka Topics Configuration

Kafka cluster: 6 brokers, replication factor 3 for all production topics.

### Topic: `platform.analytics.events`

| Property | Value |
|----------|-------|
| **Topic Name** | `platform.analytics.events` |
| **Partitions** | 48 |
| **Replication Factor** | 3 |
| **Retention** | 30 days (1,296,000,000 ms) |
| **Retention Bytes** | 10 TB per partition |
| **Compression** | `lz4` |
| **Max Message Size** | 1 MB |

**Consumer Groups:**
- `analytics-stream-processor` — Dataflow/Beam job; offset: earliest; auto.offset.reset: earliest; max.poll.records: 500
- `analytics-dashboard-aggregator` — analytics-service; offset: latest; max.poll.records: 100

```protobuf
// analytics event — sent by every service on meaningful user actions
message AnalyticsEvent {
  string event_id       = 1;
  string event_name     = 2;  // e.g., "game_session_started", "asset_uploaded"
  string user_id        = 3;
  string game_id        = 4;
  string session_id     = 5;
  string source_service = 6;
  int64  timestamp_ms   = 7;
  map<string, string> properties = 8;
  string country_code   = 9;
  string platform       = 10;  // "web", "mobile"
}
```

---

### Topic: `platform.audit.requests`

| Property | Value |
|----------|-------|
| **Topic Name** | `platform.audit.requests` |
| **Partitions** | 24 |
| **Replication Factor** | 3 |
| **Retention** | 1 year (31,536,000,000 ms) |
| **Compression** | `gzip` |
| **Max Message Size** | 256 KB |

**Consumer Groups:**
- `audit-log-archiver` — writes to BigQuery `platform_analytics.audit_log`; offset: earliest

```protobuf
message APIRequestAuditEvent {
  string request_id     = 1;
  string user_id        = 2;
  string method         = 3;
  string path           = 4;
  int32  status_code    = 5;
  int32  latency_ms     = 6;
  string ip_address     = 7;
  string user_agent     = 8;
  int64  timestamp_ms   = 9;
  string api_version    = 10;
  string error_code     = 11;  // empty if success
}
```

---

### Topic: `platform.sessions.inputs`

| Property | Value |
|----------|-------|
| **Topic Name** | `platform.sessions.inputs` |
| **Partitions** | 96 (partitioned by session_id) |
| **Replication Factor** | 3 |
| **Retention** | 7 days |
| **Compression** | `snappy` |
| **Max Message Size** | 64 KB |

**Consumer Groups:**
- `anticheat-ml-analyzer` — anti-cheat-service ML worker; processes replay frame sequences; max.poll.records: 1000
- `replay-recorder` — game-engine-service; writes to Cloud Storage; max.poll.records: 200

```protobuf
message SessionInputEvent {
  string session_id   = 1;
  string user_id      = 2;
  string game_id      = 3;
  int64  tick_number  = 4;
  int64  timestamp_ms = 5;
  bytes  input_state  = 6;   // bitpacked input state for the tick
  bytes  position     = 7;   // encoded Vec3 (x, y, z as float32)
  double delta_time   = 8;
}
```

---

### Topic: `platform.moderation.reports`

| Property | Value |
|----------|-------|
| **Topic Name** | `platform.moderation.reports` |
| **Partitions** | 12 |
| **Replication Factor** | 3 |
| **Retention** | 90 days |
| **Compression** | `gzip` |

**Consumer Groups:**
- `moderation-pipeline` — moderation-service; offset: earliest; max.poll.records: 50

```protobuf
message ContentReportEvent {
  string report_id      = 1;
  string reporter_id    = 2;
  string content_type   = 3;  // "game", "comment", "profile", "asset"
  string content_id     = 4;
  string reason         = 5;  // "spam", "inappropriate", "copyright", "harassment"
  string description    = 6;
  int64  reported_at    = 7;
  repeated string evidence_urls = 8;
}
```

---

### Topic: `platform.leaderboards.updated`

| Property | Value |
|----------|-------|
| **Topic Name** | `platform.leaderboards.updated` |
| **Partitions** | 24 |
| **Replication Factor** | 3 |
| **Retention** | 30 days |
| **Compression** | `lz4` |

```protobuf
message LeaderboardScoreEvent {
  string game_id      = 1;
  string user_id      = 2;
  string session_id   = 3;
  int64  score        = 4;
  string leaderboard_type = 5;  // "global", "weekly", "regional"
  string region       = 6;
  int64  achieved_at  = 7;
  map<string, int64> breakdown = 8;  // score components for analytics
}
```

---

### Topic: `platform.assets.lifecycle`

| Property | Value |
|----------|-------|
| **Topic Name** | `platform.assets.lifecycle` |
| **Partitions** | 12 |
| **Replication Factor** | 3 |
| **Retention** | 30 days |
| **Compression** | `gzip` |

```protobuf
message AssetLifecycleEvent {
  string asset_id      = 1;
  string owner_id      = 2;
  string event_type    = 3;  // "uploaded", "transcoded", "cdn_ready", "deleted", "content_flagged"
  string asset_type    = 4;  // "image", "audio", "model", "sprite"
  int64  file_size     = 5;
  string cdn_url       = 6;
  string mime_type     = 7;
  int64  timestamp_ms  = 8;
}
```

---

## Delivery Guarantees Summary

| Bus | Topic/Stream | Producer Guarantee | Consumer Guarantee |
|-----|-------------|-------------------|--------------------|
| NATS | `PLATFORM_AUTH` | `AckAll` (quorum) | `AckExplicit` (at-least-once) |
| NATS | `PLATFORM_GAMES` | `AckAll` (quorum) | `AckExplicit` (at-least-once) |
| NATS | `PLATFORM_SANDBOX` | `AckLeader` | `AckExplicit` (at-least-once) |
| NATS | `AI_TASKS` | `AckAll` (quorum) | `AckExplicit` (exactly-once via idempotency) |
| NATS | `PLATFORM_NOTIFICATIONS` | `AckLeader` | `AckExplicit` (at-least-once) |
| Kafka | `platform.analytics.events` | `acks=1` (performance priority) | `auto.commit=false`, manual offset commit |
| Kafka | `platform.audit.requests` | `acks=all`, `min.insync.replicas=2` | Manual commit, at-least-once |
| Kafka | `platform.sessions.inputs` | `acks=1` | Manual commit, at-least-once |
| Kafka | `platform.moderation.reports` | `acks=all` | Manual commit, at-least-once |

---

*End of EVENT-TOPOLOGY.md*
