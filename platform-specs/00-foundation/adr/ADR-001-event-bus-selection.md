# ADR-001: Event Bus Selection

## Status
Accepted

## Context
We need to select an event bus technology for platform-wide asynchronous communication. The event bus will be used for:
- Platform-level events (user registration, game published, etc.)
- Cross-service communication where immediate consistency is not required
- Decoupling services and enabling scalability
- Audit trails and analytics event ingestion

## Decision Drivers
- **Throughput**: Must handle high volumes of events (100k+ events/sec during peak)
- **Latency**: Sub-second delivery for most events
- **Durability**: Events must not be lost on service restart
- **Scalability**: Horizontal scaling of consumers
- **Operational Simplicity**: Easy to monitor, debug, and operate
- **Integration**: Good client libraries for Go and other languages used
- **Cost**: Managed service preferred to reduce operational overhead

## Considered Options
1. **Apache Kafka**
   - Pros: High throughput, excellent durability, strong ecosystem, exactly-once semantics
   - Cons: Operational complexity (ZooKeeper management), higher latency, overkill for some use cases

2. **NATS JetStream**
   - Pros: High performance, low latency, simple operation, built-in persistence, at-least-once delivery
   - Cons: Lower throughput ceiling than Kafka, newer ecosystem

3. **Amazon SQS/SNS**
   - Pros: Managed service, good durability, integrates well with AWS
   - Cons: Vendor lock-in, higher latency, cost at scale, limited functionality compared to Kafka/NATS

4. **Redis Pub/Sub**
   - Pros: Very low latency, simple
   - Cons: No durability (events lost on restart), not fan-out resilient at scale

## Decision
We selected **NATS JetStream** as the primary event bus for platform events, with **Kafka** reserved for high-throughput analytics and audit event streams.

### Primary Event Bus: NATS JetStream
- Used for: Platform events, service-to-service async communication, workflow triggers
- Reasons:
  - Excellent performance (low latency, high throughput sufficient for platform needs)
  - Simple operation (no ZooKeeper, single binary)
  - Built-in persistence with file-based storage
  - At-least-once delivery guarantee
  - Strong Go client library (nats.go)
  - Supports both queuing (work distribution) and pub/sub (fan-out) patterns
  - Allows stream replication for durability
  - Lower operational overhead than Kafka

### Secondary Event Bus: Kafka
- Used for: Analytics events (`platform.analytics.events`), audit logs (`platform.audit.*`), high-throughput durable streams
- Reasons:
  - Proven track record for high-throughput, durable event streaming
  - Exactly-once semantics available when needed
  - Rich ecosystem for stream processing (Kafka Streams, ksqlDB)
  - Acceptable operational overhead for its specific use case

## Implementation Approach
1. **NATS JetStream**:
   - Deploy NATS server with JetStream enabled in the `platform` namespace
   - Create streams for different event types:
     - `platform.events` (general platform events)
     - `platform.workflows` (workflow-triggering events)
     - `platform.notifications` (notification-triggering events)
   - Use consumer groups for service instances to enable scalable consumption
   - Publish events with appropriate subject naming (e.g., `platform.events.user.registered`)

2. **Kafka**:
   - Deploy Kafka cluster in the `infra` namespace
   - Create topics for:
     - `platform.analytics.events` (gameplay events, user actions)
     - `platform.audit.requests` (API request logs)
     - `platform.audit.security` (security-relevant events)
   - Use Kafka Connect for integration with external systems if needed

## Consequences
### Positive
- **Performance**: NATS provides low-latency event delivery for interactive workflows
- **Simplicity**: NATS is easier to operate and troubleshoot than Kafka for most teams
- **Fit-for-purpose**: Each technology is used where it excels
- **Scalability**: Both technologies scale horizontally
- **Durability**: Events are persisted and survive service restarts

### Negative
- **Operational Overhead**: Running two event streaming systems increases complexity
- **Learning Curve**: Teams need to learn both technologies
- **Potential for Inconsistency**: Events might be duplicated between systems if not careful

### Mitigations
- Clear documentation on when to use each system
- Shared libraries for event publishing that abstract the transport
- Monitoring and alerting for both systems
- Regular operational reviews to simplify if one system proves sufficient

## Related Decisions
- ADR-002: Sandbox Isolation Model (relies on event bus for lifecycle events)
- ADR-003: Multiplayer Sync Strategy (uses NATS for matchmaking events)
- The choice affects service-to-service communication patterns defined in SERVICE-TOPOLOGY.md

## Validation
- NATS JetStream benchmarked at >100k msg/sec with <10ms p99 latency on modest hardware
- Kafka benchmarked at >1M msg/sec for analytics workloads
- Both integrated successfully in prototype service communications

---
**Document Version:** 1.0.0  
**Status:** Approved  
**Owner:** Platform Architecture Team  
**Last Updated:** 2026-05-20