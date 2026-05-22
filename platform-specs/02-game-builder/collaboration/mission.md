# Collaboration Mission: Real-Time Multiplayer Co-Editing

**Document Status:** Approved  
**Version:** 1.0.0  
**Last Updated:** 2026-05-20  
**Owner:** Platform Engineering – Game Builder Subsystem  

---

## 1. Mission Statement

Make collaborative game creation feel like Google Docs.

Enable any number of authorized team members (up to 10 simultaneous editors per project) to co-edit a game project in real time — modifying scenes, placing components, editing properties, and reorganizing hierarchies — with full presence awareness, deterministic conflict resolution, and a seamless merge experience that never blocks creative flow.

Every editor sees every other editor's changes within 100 milliseconds at the 99th percentile. Every document reaches convergence automatically, guaranteed by mathematically sound Conflict-free Replicated Data Types (CRDTs). No merge dialogs. No overwrite warnings. No lost work.

---

## 2. Problem Statement

### 2.1 Current State

Game creation is an inherently collaborative discipline: designers, programmers, level builders, and artists contribute simultaneously to a shared project. Yet virtually all existing game creation tools — from Unity to Godot to GDevelop — are fundamentally single-user at the project-file level. Collaboration is achieved through version control (Git), which requires manual commit/merge cycles, produces merge conflicts on binary assets, and provides no real-time awareness of what teammates are working on.

This workflow imposes three categories of hard cost:

| Cost Category | Manifestation |
|---|---|
| **Coordination overhead** | Teams must communicate out-of-band ("I'm editing the Player scene, don't touch it") to avoid conflicts |
| **Merge friction** | Binary or structured file conflicts require manual resolution by a senior developer; work is often discarded |
| **Feedback latency** | Designers cannot see how a level feels until an artist's scene changes are committed and pulled — cycles stretch from hours to days |

### 2.2 Root Cause

The root cause is that game project formats (scenes, prefabs, configuration) are treated as files owned by one process at a time. There is no shared operational state that multiple clients can mutate concurrently with deterministic reconciliation.

### 2.3 Opportunity

CRDTs — specifically the Yjs implementation — provide a production-proven, mathematically guaranteed mechanism for concurrent distributed state. Yjs is already powering real-time collaboration in tools like Jupyter, Cargo, and a growing suite of creative software. The opportunity is to apply this technology to game project structure: scenes, component hierarchies, entity properties, and asset references.

If executed correctly, the experience is indistinguishable from co-editing a Google Doc: you see teammates' cursors, you see their edits live, and your own changes are never blocked or lost.

---

## 3. Scope

### 3.1 In Scope

- **Scene graph co-editing:** Multiple editors can simultaneously add, remove, reorder, and rename nodes in a scene hierarchy.
- **Component property co-editing:** Multiple editors can simultaneously edit properties on the same or different components; field-level last-write-wins merge is applied.
- **Presence awareness:** Each editor's cursor position, selected component, display name, and assigned color are visible to all other editors in real time.
- **Conflict resolution:** All conflicts (concurrent property edits, concurrent deletions) are resolved automatically by Yjs CRDT semantics — no user intervention required.
- **Offline editing with reconnection:** Editors who disconnect continue working locally; their operations are buffered and applied on reconnect without data loss.
- **Persistence:** The collaborative document state is durably persisted to PostgreSQL via Redis, surviving server restarts and crashes.
- **Session history:** Document snapshots are retained for 30 days to support undo, audit, and rollback.

### 3.2 Out of Scope (This Release)

- **Binary asset co-editing:** Textures, audio files, and compiled shaders are versioned separately; this release does not attempt CRDT-based binary merge.
- **Voice/video communication:** Presence awareness covers cursor and selection state only; voice/video is a separate infrastructure concern.
- **Branching and git integration:** CRDT state and Git history are parallel systems; integration is a future roadmap item.
- **More than 10 simultaneous editors:** The initial scaling target is 10 editors per project. Beyond this requires dedicated infrastructure changes that are explicitly deferred.
- **Operational transforms (OT):** OT-based collaboration is not in scope; the architecture is CRDT-native from day one.

---

## 4. Stakeholders

| Stakeholder | Role | Interest |
|---|---|---|
| **Platform Engineering** | Owner / Implementer | Deliver reliable, scalable CRDT infrastructure |
| **Game Builder Team** | Primary consumer | Integrate Yjs client into the editor UI |
| **Designer Persona** | End user | Real-time visibility of teammate changes; no lost work |
| **Programmer Persona** | End user | Reliable sync; conflict semantics that don't corrupt game logic |
| **DevOps / SRE** | Operator | Operational runbooks, monitoring, autoscaling |
| **Product Management** | Goal setter | Shipped feature that drives team plan adoption |
| **Security Engineering** | Reviewer | Authorization enforcement per document; no cross-project data leakage |

---

## 5. Success Criteria and KPIs

### 5.1 Primary Success Criteria

| Criterion | Target | Measurement Method |
|---|---|---|
| **Cursor sync latency** | < 100ms p99 | Synthetic latency test: instrument awareness update round-trip from client emit to all-peers-received |
| **Document convergence** | 100% guaranteed | CRDT mathematical guarantee; verified by convergence test suite (10 clients, 10k random ops) |
| **Simultaneous editors** | 10 per project | Load test: 10 WebSocket clients on single project, 100 ops/s each, 5 minute run |
| **Zero data loss on reconnect** | 100% op recovery | Network partition test: disconnect client at peak write rate, verify all local ops applied on reconnect |
| **Availability** | 99.9% monthly | WebSocket server health check; Redis failover RTO < 30s |

### 5.2 Secondary KPIs

| KPI | Target |
|---|---|
| Memory per editor session (server) | < 50 MB per Y.Doc in active memory |
| Document snapshot write latency | < 200ms p99 (PostgreSQL write) |
| Cold load time (document from PostgreSQL) | < 500ms p95 |
| Server-side CPU at 10 editors, 100 ops/s | < 40% of single-core utilization |

### 5.3 User Experience KPIs

| KPI | Target |
|---|---|
| Peer cursor visible within | 150ms of movement (100ms network + 50ms render) |
| Peer edit visible within | 200ms end-to-end |
| Merge indicator (conflict resolved) | Displayed within 300ms of convergence |

---

## 6. Non-Goals

1. **This is not a locking system.** There are no file locks, no section reservations, and no "I'm editing this" exclusive claims. The system is always-writeable and always-convergent.
2. **This is not a version control replacement.** CRDT history is not a substitute for semantic branching, tagging, or release management. Git or equivalent remains the responsibility of external tooling.
3. **This is not a real-time simulation.** The collaboration layer does not synchronize game runtime state, play-mode, or physics simulation — only the project document structure.
4. **This is not an audit log.** While snapshots are retained, they are not a tamper-proof compliance audit trail.

---

## 7. Timeline Summary

| Phase | Duration | Milestone |
|---|---|---|
| Phase 1 | Weeks 1–2 | y-websocket server operational, basic CRDT sync |
| Phase 2 | Weeks 3–4 | Awareness protocol live, cursors visible |
| Phase 3 | Weeks 5–6 | Redis persistence, snapshot durability |
| Phase 4 | Weeks 7–8 | Conflict resolution UI, merge indicators |
| Phase 5 | Weeks 9–10 | 10-editor load validated, stress test passed |

---

*This document is the canonical source of truth for the collaboration feature's mission, scope, and success criteria. All downstream architecture, tech-stack, and testing documents derive from the requirements stated here.*
