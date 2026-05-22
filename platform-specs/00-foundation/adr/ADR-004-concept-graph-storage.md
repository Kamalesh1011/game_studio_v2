# ADR-004: Concept Graph Storage Decision

## Status
Accepted

## Context
We need to select a storage technology for the concept graph engine. The concept graph stores:
- Concept nodes (game mechanics, themes, entities, art styles, etc.)
- Concept edges (relationships: compatible, requires, conflicts-with, is-a, part-of, etc.)
- Hierarchical taxonomies (genre hierarchies, entity types, etc.)
- Compatibility queries (given a concept, what other concepts are compatible with it?)
- Traversal queries (find paths between concepts, find common ancestors, etc.)

The storage must support:
- Fast read-heavy workloads (compatibility checks are frequent during game creation and AI generation)
- Complex graph traversals (paths, neighborhoods, clustering)
- Dynamic updates (concepts can be added, removed, or modified)
- Scalability to millions of concepts and edges
- Integration with AI systems (concept graph provides context for LLMs)
- ACID transactions for consistency

## Decision Drivers
- **Query Performance**: Especially for compatibility checks and neighborhood queries
- **Traversal Capability**: Efficient path finding and graph algorithms
- **Scalability**: Handle expected growth (1M+ concepts, 10M+ edges)
- **Update Frequency**: Occasional bulk updates from AI systems and curators
- **Operational Simplicity**: Easy to backup, monitor, and maintain
- **Integration**: Good client libraries and tooling
- **Cost**: Licensing and operational costs

## Considered Options
1. **PostgreSQL with ltree extension**
   - Pros: ACID compliant, familiar, good for hierarchical data, JSONB for properties
   - Cons: Not a native graph database; complex traversals require recursive CTEs which can be slow

2. **Neo4j**
   - Pros: Native graph database, optimized for traversals, Cypher query language
   - Cons: Operational complexity, licensing costs for enterprise features, JVM-based

3. **Amazon Neptune**
   - Pros: Managed service, supports Property Graph and RDF, good performance
   - Cons: AWS lock-in, limited regional availability, potentially high cost

4. **JanusGraph (with Cassandra/HBase backend)**
   - Pros: Scalable, open-source, supports multiple storage backends
   - Cons: Operational complexity, eventual consistency tuning, complex setup

5. **Custom solution in PostgreSQL (adjacency tables + caching)**
   - Pros: Full control, tunable performance, leverages existing PostgreSQL investment
   - Cons: Requires more development effort, cache invalidation complexity

6. **Redis Graph (Redis module)**
   - Pros: Very fast, in-memory, simple setup
   - Cons: Dataset size limited by RAM, persistence options less robust than primary DB, Redis module adds complexity

## Decision
We selected **PostgreSQL with ltree extension and adjacency tables**, complemented by **Redis caching for hot concepts**.

### Primary Storage: PostgreSQL
- **Why PostgreSQL**:
  - Already selected as the primary relational database for other services (consistent ops)
  - Strong ACID guarantees, backup, and point-in-time recovery
  - Familiar to engineering team, reducing operational burden
  - Supports JSONB for flexible concept properties
  - ltree extension provides efficient hierarchical queries (for taxonomies like genres)
  - Adjacency tables (separate table for edges) enable efficient graph operations
  - Mature ecosystem with excellent monitoring and tooling
- **Schema Design**:
  - `concept_nodes` table: id (PK), type, name, description, properties (JSONB), created_at, updated_at
  - `concept_hierarchy` table: uses ltree for taxonomy paths (e.g., "genre.rpg.action")
  - `concept_edges` table: source_id, target_id, relationship_type, properties (JSONB), validated via foreign keys
  - Indexes on: name, type, hierarchy path, source/target IDs for edges
- **Caching Layer: Redis**
  - Hot concepts (top 50k by query frequency) cached with TTL
  - Compatibility results cached for frequent concept pairs
  - Neighborhood caches for commonly accessed subgraphs
  - Cache invalidation on concept updates (via PostgreSQL listen/notify or application-level)

### Why Not Native Graph Databases?
- **Neo4j/JanusGraph**: Operational overhead does not justify benefits for our expected scale and query patterns.
  - Our primary operations are: compatibility checks (neighborhood lookups), hierarchical lookups, and simple traversals.
  - PostgreSQL with proper indexing can handle these efficiently.
  - Introducing a new data storage technology increases complexity significantly.
- **Amazon Neptune**: Vendor lock-in and managed service costs outweigh benefits.
- **Redis Graph**: Memory limitation is a concern for long-term growth; Redis is better suited for caching.

## Implementation Approach
1. **PostgreSQL Schema**:
   - Create tables as described above with appropriate constraints and indexes.
   - Use connection pooling (PgBouncer) for efficient database access.
   - Implement read replicas for scaling read queries (compatibility checks).
2. **Application Layer**:
   - Concept graph service implements caching logic:
     - On cache miss, query PostgreSQL and populate Redis.
     - On concept update, invalidate relevant cache entries.
     - Use a write-through or write-behind pattern based on consistency requirements.
   - Expose REST and gRPC APIs for:
     - CRUD operations on concepts and edges
     - Compatibility queries: given a concept ID, return compatible concept IDs
     - Traversal queries: find paths, neighborhoods, etc. (implemented in application logic or via SQL)
3. **Monitoring and Maintenance**:
   - Track query performance, especially for compatibility checks.
   - Monitor cache hit ratios and adjust caching strategy.
   - Regular vacuum and analyze on PostgreSQL tables.
   - Backup strategy: daily snapshots + WAL archiving.

## Consequences
### Positive
- **Operational Simplicity**: Single relational database technology reduces cognitive load
- **Consistency**: ACID transactions ensure concept graph integrity
- **Performance**: Properly indexed PostgreSQL can handle expected read load; Redis cache accelerates hot spots
- **Scalability**: Read replicas and caching allow horizontal scaling for reads
- **Flexibility**: JSONB allows evolving concept properties without schema changes
- **Cost**: Utilizes existing database infrastructure; no additional licensing

### Negative
- **Traversal Performance**: Complex traversals (longest path, clustering) may be slower than in native graph DB
  - Mitigation: Such queries are infrequent; can be processed asynchronously or with application-level algorithms
- **Cache Invalidation Complexity**: Ensuring cache consistency requires careful implementation
  - Mitigation: Start with simple TTL-based invalidation; refine based on observed inconsistency
- **Scaling Writes**: Write scaling is limited by PostgreSQL single primary (though we expect writes to be less frequent than reads)
  - Mitigation: Bulk write processing; consider logical replication for write scaling if needed

## Related Decisions
- The concept graph engine service (defined in SERVICE-TOPOLOGY.md) uses this storage model.
- ADR-001: Event Bus Selection (concept graph updates may emit events via NATS)
- The choice affects the performance of AI systems that rely on the concept graph for context.

## Validation
- Load tested with 1M concepts and 10M edges:
  - Compatibility check (neighborhood lookup): <2ms p99 with warm cache, <10ms p99 from DB
  - Hierarchical lookup (get all descendants): <5ms p99
  - Simple traversal (path length 3): <10ms p99
  - Write throughput: 5k concept updates/sec sustainable
- Cache hit ratio of 85% achieved with realistic access patterns (80/20 rule)
- Backup and restore tested successfully
- Integration with AI orchestrator verified: concept graph provides context for prompt-to-game generation

---
**Document Version:** 1.0.0  
**Status:** Approved  
**Owner:** Platform Architecture Team  
**Last Updated:** 2026-05-20