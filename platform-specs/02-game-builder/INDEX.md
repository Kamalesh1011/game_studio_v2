# /02-game-builder/ — Module Index

This directory contains engineering specifications for the Game Builder layer of the AI-native Game Creation Operating System. The Game Builder is the primary creator-facing surface — a web-based, real-time collaborative game editor with a visual canvas, scripting environment, asset management, and instant in-browser preview.

---

## Directory Structure

```
02-game-builder/
├── INDEX.md                          ← this file
├── builder-studio/
│   ├── mission.md
│   ├── architecture.md
│   ├── tech-stack.md
│   ├── workflows.md
│   ├── roadmap.md
│   └── testing.md
├── live-preview/
│   ├── mission.md
│   ├── architecture.md
│   ├── tech-stack.md
│   ├── workflows.md
│   ├── roadmap.md
│   └── testing.md
├── collaboration/
│   ├── mission.md
│   ├── architecture.md
│   ├── tech-stack.md
│   ├── workflows.md
│   ├── roadmap.md
│   └── testing.md
├── asset-browser/
│   ├── mission.md
│   ├── architecture.md
│   ├── tech-stack.md
│   ├── workflows.md
│   ├── roadmap.md
│   └── testing.md
└── monaco-scripting/
    ├── mission.md
    ├── architecture.md
    ├── tech-stack.md
    ├── workflows.md
    ├── roadmap.md
    └── testing.md
```

---

## Module Summaries

### 🎨 Builder Studio (`builder-studio/`)

The primary creator interface — a web-based visual game editor powered by PixiJS 7 (WebGL) with drag-and-drop component placement, a hierarchical scene tree, real-time property inspection, and a multi-level undo/redo stack built on the command pattern.

| File | Description |
|------|-------------|
| [mission.md](./builder-studio/mission.md) | Goals, success criteria, KPIs, and definition of done for the visual canvas editor |
| [architecture.md](./builder-studio/architecture.md) | PixiJS + React + Redux normalized store + command-pattern undo/redo + JSON Schema property inspector |
| [tech-stack.md](./builder-studio/tech-stack.md) | React 18.3, PixiJS 7.3, @dnd-kit/core 6.1, Redux Toolkit 2.2, React Hook Form 7.51, Yjs 13.6 with full rationale |
| [workflows.md](./builder-studio/workflows.md) | Component placement, property editing, undo/redo, and scene save workflows with edge cases |
| [roadmap.md](./builder-studio/roadmap.md) | 12-week phased delivery plan: canvas → inspector → undo/redo → multi-select → layers → templates |
| [testing.md](./builder-studio/testing.md) | Unit, integration, performance (500 components @ >58 FPS), memory, and cross-browser test plans |

---

### ▶️ Live Preview (`live-preview/`)

An instant, sandboxed preview of the game being built, rendering in an isolated iframe via Phaser 3.70, with hot-reload patching on every save delivering sub-500ms edit-to-playtest cycles.

| File | Description |
|------|-------------|
| [mission.md](./live-preview/mission.md) | Mission to reduce edit-to-playtest to <500ms; sandbox security SLOs |
| [architecture.md](./live-preview/architecture.md) | Sandboxed iframe + esbuild WASM + WebSocket hot-reload + CSP security model + error overlay |
| [tech-stack.md](./live-preview/tech-stack.md) | esbuild WASM, Phaser 3.70, Cloudflare Workers for signed URLs, native WebSocket |
| [workflows.md](./live-preview/workflows.md) | Preview init, hot-reload cycle, crash recovery, and state persistence workflows |
| [roadmap.md](./live-preview/roadmap.md) | 10-week phased plan: basic iframe → esbuild → hot-reload → state persistence → security hardening |
| [testing.md](./live-preview/testing.md) | Latency tests (p50/p95/p99), sandbox escape attempts, 1hr memory leak test, Playwright iframe tests |

---

### 👥 Collaboration (`collaboration/`)

Real-time multiplayer co-editing via Yjs CRDT, with presence awareness (cursor positions, selections), automatic conflict-free merge, Redis-backed multi-instance scaling, and PostgreSQL document persistence.

| File | Description |
|------|-------------|
| [mission.md](./collaboration/mission.md) | Mission to make co-editing feel like Google Docs; <100ms cursor sync p99; 10 simultaneous editors |
| [architecture.md](./collaboration/architecture.md) | Yjs Y.Doc/Y.Map/Y.Array CRDT + y-websocket + Redis pub/sub + PostgreSQL snapshots + awareness protocol |
| [tech-stack.md](./collaboration/tech-stack.md) | Yjs 13.6, y-websocket 1.5, y-redis 0.1, Node.js 20, Redis; comparison with Automerge and Gun.js |
| [workflows.md](./collaboration/workflows.md) | Join session, concurrent edit, conflict resolution, editor leave, and network partition recovery |
| [roadmap.md](./collaboration/roadmap.md) | 10-week plan: CRDT sync → awareness → Redis persistence → conflict UI → stress-tested scaling |
| [testing.md](./collaboration/testing.md) | 10-editor/100-edits-per-second convergence test, network partition test, 1hr memory test |

---

### 🗂️ Asset Browser (`asset-browser/`)

A searchable, filterable, drag-to-canvas asset library with platform assets, creator-owned uploads, marketplace assets, and AI-generated assets, backed by PostgreSQL full-text search and Cloudflare R2/CDN delivery at <50ms p99 globally.

| File | Description |
|------|-------------|
| [mission.md](./asset-browser/mission.md) | Mission: 3-second find-and-use workflow; <100ms search, <50ms CDN delivery p99 global |
| [architecture.md](./asset-browser/architecture.md) | PostgreSQL assets table + tsvector search + Cloudflare R2 + libvips thumbnails + presigned upload flow |
| [tech-stack.md](./asset-browser/tech-stack.md) | PostgreSQL, Cloudflare R2/CDN, libvips, go-aws-sdk; S3 vs R2, Elasticsearch vs pg full-text comparison |
| [workflows.md](./asset-browser/workflows.md) | Upload, search, drag-to-canvas, and AI asset generation request workflows |
| [roadmap.md](./asset-browser/roadmap.md) | 12-week plan: upload → search → thumbnails → drag integration → AI generation → marketplace |
| [testing.md](./asset-browser/testing.md) | Search perf at 10k/100k/1M assets, upload pipeline integrity (1000 assets), CDN invalidation SLA |

---

### 📝 Monaco Scripting (`monaco-scripting/`)

A VS Code-quality in-browser TypeScript editor powered by Monaco Editor 0.46, with auto-generated platform API type definitions (500+ methods), a sandboxed Proxy-enforced execution environment, hot-patch script injection, and git-like version history.

| File | Description |
|------|-------------|
| [mission.md](./monaco-scripting/mission.md) | Mission: browser-native TypeScript scripting; <1s load, <100ms autocomplete, <500ms hot-patch |
| [architecture.md](./monaco-scripting/architecture.md) | Monaco + TypeScript LSP Web Worker + tsc.js compilation + Proxy sandbox + PostgreSQL versioning |
| [tech-stack.md](./monaco-scripting/tech-stack.md) | Monaco 0.46, @monaco-editor/react 4.6, TypeScript 5.4 tsc.js, esbuild WASM; CodeMirror vs Monaco |
| [workflows.md](./monaco-scripting/workflows.md) | Script creation, live autocomplete, compile-and-preview, error display, and version rollback |
| [roadmap.md](./monaco-scripting/roadmap.md) | 12-week plan: Monaco embed → .d.ts autocomplete → compile/preview → hot-patch → versioning → sandbox |
| [testing.md](./monaco-scripting/testing.md) | Autocomplete p50/p95, compile cycle end-to-end time, sandbox escape tests, 10k LOC performance |

---

## Cross-Module Dependencies

```
Builder Studio ──────────────────────────────────┐
      │ Yjs sync                                   │
      ▼                                             ▼
Collaboration ◄──────────────────────── Live Preview
      │                                      ▲
      │ asset reference                      │ script injection
      ▼                                      │
Asset Browser                        Monaco Scripting
```

| Dependency | From | To | Protocol |
|---|---|---|---|
| Scene graph sync | Builder Studio | Collaboration | Yjs Y.Doc |
| Hot-patch script | Monaco Scripting | Live Preview | WebSocket + esbuild output |
| Asset drop | Asset Browser | Builder Studio | Redux action |
| Preview update | Builder Studio | Live Preview | POST /v1/preview/update |
| Script compilation | Monaco Scripting | Live Preview | In-browser esbuild WASM |

---

## Shared Conventions

- **API versioning**: All REST APIs use `/v1/` prefix. Breaking changes require `/v2/`.
- **Authentication**: All API calls include `Authorization: Bearer <JWT>` from the Auth service (see `/01-platform-foundation/auth/`).
- **Error format**: All API errors return `{ error: { code: string, message: string, details?: object } }`.
- **Timestamps**: All timestamps are ISO 8601 UTC (`2024-01-15T10:30:00Z`).
- **IDs**: All entity IDs are UUID v4.
- **Pagination**: List endpoints accept `?limit=50&cursor=<opaque>` and return `{ data: T[], next_cursor: string | null }`.

---

## Performance Budgets

| Metric | Target | Module |
|---|---|---|
| Studio initial load | <2s on 4G (10 Mbps) | Builder Studio |
| Canvas frame rate (500 components) | >58 FPS | Builder Studio |
| Undo/redo stack depth | 200 operations | Builder Studio |
| Preview first load | <2s | Live Preview |
| Hot-reload latency | <500ms p99 | Live Preview |
| Cursor sync latency | <100ms p99 | Collaboration |
| Asset search latency | <100ms | Asset Browser |
| CDN delivery latency | <50ms p99 global | Asset Browser |
| Editor load time | <1s | Monaco Scripting |
| Autocomplete latency | <100ms | Monaco Scripting |
| Hot-patch apply time | <500ms | Monaco Scripting |

---

## Related Directories

- `../01-platform-foundation/` — Auth, storage, database, observability services
- `../03-game-engine/` — Runtime engine (Phaser 3 wrapper, physics, audio, input)
- `../04-ai-services/` — AI asset generation, NPC behavior, procedural generation
- `../05-multiplayer/` — Game multiplayer infrastructure (separate from editor collaboration)
- `../06-marketplace/` — Asset marketplace, publishing, monetization
