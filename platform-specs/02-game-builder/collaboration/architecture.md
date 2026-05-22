# Collaboration Architecture: CRDT-Based Real-Time Co-Editing

**Document Status:** Approved  
**Version:** 1.0.0  
**Last Updated:** 2026-05-20  
**Owner:** Platform Engineering – Collaboration Subsystem  

---

## 1. System Overview

The collaboration subsystem enables up to 10 simultaneous editors to co-edit a game project document in real time. The architecture is built on **Yjs**, a high-performance CRDT library, surfaced via a **y-websocket** server tier, with **Redis** providing pub/sub fanout across server instances and **PostgreSQL** providing durable document persistence.

The design guarantees:

1. **Strong eventual consistency** — all clients that have received the same set of operations will have identical document state, regardless of the order in which those operations arrived.
2. **No coordination required for writes** — clients never wait for a server round-trip before applying their own edits; local application is instant, server reconciliation is asynchronous.
3. **Zero data loss on partition** — operations buffered during a network disconnect are replayed on reconnect via Yjs's vector clock diffing mechanism.

---

## 2. Architecture Diagram

```mermaid
graph TD
    subgraph Clients["Editor Clients (up to 10)"]
        C1["Editor 1\n(Yjs + y-websocket provider)"]
        C2["Editor 2\n(Yjs + y-websocket provider)"]
        CN["Editor N\n(Yjs + y-websocket provider)"]
    end

    subgraph WSLayer["WebSocket Server Tier (Node.js 20, y-websocket)"]
        WS1["WS Instance 1\n(y-websocket + awareness)"]
        WS2["WS Instance 2\n(y-websocket + awareness)"]
    end

    subgraph PersistLayer["Persistence Layer"]
        RD["Redis 7\n(pub/sub + y-redis adapter\ndoc buffer)"]
        PG["PostgreSQL 15\n(ydoc_snapshots table\nydoc_ops table)"]
    end

    C1 <-->|"WSS\n(binary Yjs updates)"| WS1
    C2 <-->|"WSS\n(binary Yjs updates)"| WS1
    CN <-->|"WSS\n(binary Yjs updates)"| WS2

    WS1 <-->|"Redis pub/sub\nchannel: collab:{projectId}"| RD
    WS2 <-->|"Redis pub/sub\nchannel: collab:{projectId}"| RD

    WS1 -->|"Snapshot write\nevery 60s or 50 ops"| PG
    WS2 -->|"Snapshot write"| PG
    WS1 -->|"Load snapshot on\nfirst client join"| PG
    RD -->|"y-redis: buffer\npending ops"| PG
```

---

## 3. Y.Doc Structure

A single `Y.Doc` instance represents the complete mutable state of one game project. The document is structured as follows:

```
Y.Doc (root)
├── Y.Map "metadata"
│     ├── "projectId"         → string
│     ├── "projectName"       → string
│     ├── "engineVersion"     → string
│     └── "createdAt"         → number (Unix timestamp ms)
│
├── Y.Map "scenes"
│     ├── "{sceneId}"         → Y.Map (SceneDoc)
│     │     ├── "id"          → string
│     │     ├── "name"        → string
│     │     ├── "hierarchy"   → Y.Array<string> (ordered entity IDs)
│     │     └── "background"  → Y.Map { color: string, image: string | null }
│     └── ...
│
├── Y.Map "entities"
│     ├── "{entityId}"        → Y.Map (EntityDoc)
│     │     ├── "id"          → string
│     │     ├── "name"        → string
│     │     ├── "sceneId"     → string
│     │     ├── "parentId"    → string | null
│     │     └── "components"  → Y.Map<string, Y.Map> (ComponentDoc by componentId)
│     └── ...
│
└── Y.Map "assets"
      ├── "{assetId}"         → Y.Map (AssetRef)
      │     ├── "id"          → string
      │     ├── "type"        → "texture" | "audio" | "script" | "font"
      │     ├── "url"         → string
      │     └── "checksum"    → string
      └── ...
```

### TypeScript Type Definitions

```typescript
// =====================================================================
// Awareness State
// Represents the ephemeral presence data for a single connected editor.
// Stored in Yjs awareness (NOT in Y.Doc — not persisted).
// =====================================================================
export interface AwarenessState {
  /** Unique user identifier from the auth system */
  userId: string;
  /** Human-readable display name shown in the UI */
  displayName: string;
  /** Hex color assigned to this user's cursor and indicators */
  color: string; // e.g. "#E91E8C"
  /** Current cursor/pointer X position in canvas coordinates */
  cursor_x: number | null;
  /** Current cursor/pointer Y position in canvas coordinates */
  cursor_y: number | null;
  /** The currently selected entity ID, or null if nothing selected */
  selected_entity_id: string | null;
  /** The currently selected component ID within the entity, or null */
  selected_component_id: string | null;
  /** The scene the editor is currently viewing */
  active_scene_id: string | null;
  /** ISO 8601 timestamp of the last activity — used for idle detection */
  last_active: string;
}

// =====================================================================
// Y.Doc Structural Types
// These describe the shape of the data inside the Yjs document.
// They are NOT plain objects — they are Y.Map / Y.Array instances at
// runtime. These types are used for documentation and casting purposes.
// =====================================================================

export interface YProjectMetadata {
  projectId: string;
  projectName: string;
  engineVersion: string;
  createdAt: number;
}

export interface YComponentDoc {
  componentId: string;
  componentType: string; // e.g. "Transform", "SpriteRenderer", "Collider2D"
  // Component properties are stored as flat key-value pairs in this Y.Map.
  // Property values must be serializable: string | number | boolean | null.
  [propertyKey: string]: string | number | boolean | null;
}

export interface YEntityDoc {
  id: string;
  name: string;
  sceneId: string;
  parentId: string | null;
  // components: Y.Map<componentId, Y.Map<YComponentDoc>>
}

export interface YSceneDoc {
  id: string;
  name: string;
  // hierarchy: Y.Array<entityId: string> — ordered list of root entity IDs
  // background: Y.Map<{ color: string; image: string | null }>
}

export interface YAssetRef {
  id: string;
  type: 'texture' | 'audio' | 'script' | 'font' | 'tilemap';
  url: string;
  checksum: string;
  uploadedBy: string; // userId
  uploadedAt: number; // Unix ms
}

// =====================================================================
// WebSocket Message Protocol
// =====================================================================

/** Sent by client on first connect, identifies the document to load */
export interface SyncRequestMessage {
  type: 'sync-request';
  projectId: string;
  /** Yjs state vector encoded as base64 */
  stateVector: string;
}

/** Sent by server after loading the document from Redis/PostgreSQL */
export interface SyncResponseMessage {
  type: 'sync-response';
  /** Yjs diff update encoded as base64 — contains ops client is missing */
  update: string;
}

/** Sent by either party — a Yjs binary update (operations) */
export interface YjsUpdateMessage {
  type: 'update';
  /** Binary Yjs update encoded as base64 */
  update: string;
  /** Origin client ID — used to prevent echo */
  origin: string;
}

/** Awareness update containing presence state for one or more clients */
export interface AwarenessUpdateMessage {
  type: 'awareness';
  /** Serialized awareness update (Yjs awareness binary format, base64) */
  update: string;
}
```

---

## 4. Redis Key Schema

All Redis keys are namespaced to prevent collisions across environments and projects.

| Key Pattern | Type | TTL | Description |
|---|---|---|---|
| `collab:doc:{projectId}:state` | String (binary) | 24h (sliding) | Full Y.Doc state snapshot (encoded with `Y.encodeStateAsUpdate`) — used for warm loading |
| `collab:doc:{projectId}:pending_ops` | List | 24h | Individual Yjs update binaries buffered since last PostgreSQL snapshot; popped on snapshot write |
| `collab:doc:{projectId}:op_count` | Integer | 24h | Count of operations since last snapshot; triggers snapshot at 50 |
| `collab:doc:{projectId}:clock` | String | 24h | The Yjs state vector (encoded) of the last-persisted snapshot — used for diff-on-reconnect |
| `collab:awareness:{projectId}` | Hash | Session TTL | Map of `clientId → JSON(AwarenessState)` — built from Yjs awareness updates |
| `collab:session:{sessionId}` | String | 8h | JSON blob mapping `{ projectId, userId, clientId, connectedAt }` |
| `collab:pubsub:{projectId}` | Channel | N/A | Redis pub/sub channel for broadcasting Yjs updates across WS server instances |
| `collab:lock:{projectId}:snapshot` | String (NX) | 30s | Distributed lock to prevent concurrent snapshot writes from multiple WS instances |

---

## 5. Conflict Resolution Scenarios

### 5.1 Concurrent Component Property Edit

**Scenario:** Editor A and Editor B simultaneously change the `x` position property of the same Transform component on the same entity.

```
t=0ms   A sets entity["e1"].components["transform"]["x"] = 100
t=0ms   B sets entity["e1"].components["transform"]["x"] = 250
t=50ms  A receives B's update; Yjs merges
t=50ms  B receives A's update; Yjs merges
```

**Resolution:** Y.Map uses last-write-wins (LWW) per key, determined by Yjs's logical clock (Lamport timestamp embedded in each operation). Both A and B will converge to the same value — whichever update had the higher logical timestamp. The resolution is deterministic: given the same set of operations, all clients will always reach the same state.

**Acceptability:** For visual position properties (x, y, z, rotation, scale), LWW is semantically acceptable. The last intentional edit wins, which reflects expected user intent in a game editing context. A merge indicator is displayed in the UI on the entity for 2 seconds to signal that a concurrent change occurred.

### 5.2 Concurrent Entity Deletion

**Scenario:** Editor A deletes entity `e5` from scene `s1` while Editor B simultaneously edits a property on entity `e5`.

```
t=0ms   A deletes entity["e5"] (removes from scenes["s1"].hierarchy Y.Array, 
         and sets entities["e5"] to deleted state via tombstone)
t=0ms   B edits entities["e5"].components["sprite"]["color"] = "#FF0000"
t=60ms  Both receive each other's updates
```

**Resolution:** Yjs tombstones handle deletion by marking the position in the Y.Array as deleted — it cannot be resurrected by a concurrent insert at the same position. The entity deletion wins. Editor B's property edit on a deleted entity is applied but the entity remains deleted from the scene hierarchy. The UI must detect this state (entity is in `entities` map but not in any `hierarchy` array) and display a toast: *"Entity 'Sprite_05' was deleted by [Editor A]. Your changes were not applied."*

### 5.3 Concurrent Scene Hierarchy Reorder

**Scenario:** Editor A moves entity `e3` to position 0 in the hierarchy. Simultaneously, Editor B moves entity `e7` to position 0.

**Resolution:** Y.Array is a sequence CRDT. Concurrent inserts at the same position are resolved by Yjs using client ID as a tiebreaker, producing a deterministic order that may differ from either client's intent but is consistent across all peers. The result is that both entities appear at the top, in a deterministically resolved order. No data is lost.

---

## 6. WebSocket Server API

### 6.1 Connection Endpoint

```
WSS /collab/{projectId}?token={jwt}
```

**Authentication:** The JWT is validated on connection. The token must contain `userId`, `projectId` (must match URL), and `permissions` (`read` | `write`). Read-only tokens may receive updates but their `update` messages are rejected by the server.

**Connection Lifecycle:**

1. Client connects → server validates JWT.
2. Server loads Y.Doc from Redis (`collab:doc:{projectId}:state`) or PostgreSQL if Redis miss.
3. Server sends `sync-response` with diff from client's state vector.
4. Server broadcasts client's awareness state to all peers.
5. Bidirectional update streaming begins.

### 6.2 Server-Side Update Handling

```typescript
// Pseudocode: y-websocket server update handler
wss.on('connection', async (ws, req) => {
  const { projectId } = parseUrl(req.url);
  const token = validateJwt(req.query.token);
  const doc = await loadOrCreateDoc(projectId); // from Redis or PG

  // Step 1: Sync — send missing ops to new client
  const stateVector = decodeClientStateVector(ws.syncRequest);
  const diff = Y.encodeStateAsUpdate(doc, stateVector);
  ws.send(encodeMessage({ type: 'sync-response', update: toBase64(diff) }));

  // Step 2: Receive updates from this client
  ws.on('message', (data) => {
    const msg = decodeMessage(data);
    if (msg.type === 'update') {
      Y.applyUpdate(doc, fromBase64(msg.update));
      broadcastToRoom(projectId, data, ws); // broadcast to other local clients
      publishToRedis(projectId, data);       // publish to other WS instances
      bufferOp(projectId, msg.update);       // buffer for PG snapshot
      incrementOpCount(projectId);           // trigger snapshot if needed
    }
    if (msg.type === 'awareness') {
      broadcastAwareness(projectId, data, ws);
    }
  });

  ws.on('close', () => {
    removeAwareness(projectId, ws.clientId);
    scheduleSnapshot(projectId); // snapshot on editor leave
  });
});
```

---

## 7. Persistence: Snapshot Strategy

### 7.1 Snapshot Triggers

| Trigger | Action |
|---|---|
| Every 60 seconds (wall clock) | Write full Y.Doc snapshot to PostgreSQL |
| Every 50 operations | Write full Y.Doc snapshot to PostgreSQL |
| Editor disconnects | Write full Y.Doc snapshot to PostgreSQL |
| Server shutdown signal (SIGTERM) | Write all active docs to PostgreSQL before exit |

### 7.2 PostgreSQL Schema

```sql
-- Full document snapshots (one row = one point-in-time capture)
CREATE TABLE ydoc_snapshots (
    id              BIGSERIAL PRIMARY KEY,
    project_id      UUID NOT NULL,
    snapshot_data   BYTEA NOT NULL,          -- Y.encodeStateAsUpdate output
    state_vector    BYTEA NOT NULL,           -- Y.encodeStateVector output
    op_count        INTEGER NOT NULL DEFAULT 0,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by      TEXT NOT NULL             -- WS server instance ID
);
CREATE INDEX idx_ydoc_snapshots_project ON ydoc_snapshots(project_id, created_at DESC);

-- Individual operations log (for fine-grained history / audit)
CREATE TABLE ydoc_ops (
    id              BIGSERIAL PRIMARY KEY,
    project_id      UUID NOT NULL,
    op_data         BYTEA NOT NULL,           -- raw Yjs update binary
    client_id       TEXT NOT NULL,
    user_id         UUID NOT NULL,
    applied_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_ydoc_ops_project ON ydoc_ops(project_id, applied_at ASC);
```

### 7.3 Load Sequence (Cold Start)

1. Query Redis for `collab:doc:{projectId}:state` → if present, decode and return.
2. If Redis miss → query `ydoc_snapshots` for the latest snapshot: `SELECT snapshot_data WHERE project_id = $1 ORDER BY created_at DESC LIMIT 1`.
3. Decode snapshot into a new `Y.Doc` with `Y.applyUpdate`.
4. Query `ydoc_ops` for any operations after the snapshot timestamp: `SELECT op_data WHERE project_id = $1 AND applied_at > $snapshotTime ORDER BY applied_at ASC`.
5. Apply each op in order to bring the document to latest state.
6. Write reconstructed state back to Redis.
7. Return document.

---

## 8. Reconnection Protocol

When a client loses connectivity and reconnects:

1. Client's `y-websocket` provider reconnects automatically (exponential backoff: 500ms, 1s, 2s, 4s, 8s, max 30s).
2. During disconnection, the client's local Y.Doc continues to accept edits — these are stored as pending updates in the provider's buffer.
3. On reconnect, client sends `sync-request` with its current state vector.
4. Server computes `Y.encodeStateAsUpdate(serverDoc, clientStateVector)` — the minimal diff of operations the client is missing.
5. Server responds with `sync-response` containing this diff.
6. Client applies the diff locally.
7. Client sends all its buffered (offline) updates to the server.
8. Server applies client's buffered updates; broadcasts to all peers.
9. All clients converge to the same state. Guaranteed by CRDT properties.

---

*This document is authoritative for the collaboration subsystem architecture. Implementation must conform to the schemas, key structures, and conflict resolution behaviors defined here.*
