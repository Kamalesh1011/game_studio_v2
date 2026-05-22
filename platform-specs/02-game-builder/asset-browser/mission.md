# Asset Browser — Mission Document

**Module:** `02-game-builder / asset-browser`
**Version:** 1.0.0
**Status:** Approved
**Owner:** Platform Team — Game Builder
**Last Updated:** 2026-05-20

---

## 1. Mission Statement

> **Make finding and using any asset a 3-second workflow.**

The Asset Browser is the primary interface through which creators discover, preview, and deploy visual, audio, and scripting assets into their games. It aggregates four distinct asset pools — platform-curated assets, creator-owned uploads, marketplace-purchased assets, and AI-generated assets — into a single searchable, filterable, drag-to-canvas experience. The system must feel instant: the moment a creator thinks of an asset, they should be using it.

---

## 2. Problem Statement

### 2.1 Current State of the Art

Existing game creation platforms force creators to break their flow: leave the editor to browse an asset store in a separate browser tab, manually download ZIP files, extract them, re-import into their project, and configure properties. This friction is compounded when assets come from multiple sources — official packs, community uploads, or generative AI tools — each with a different interface and workflow.

### 2.2 Specific Pain Points

| Pain Point | Impact |
|---|---|
| Context switching out of the editor to find assets | Breaks creative flow, averages 45–90 seconds per asset fetch |
| No unified search across platform + marketplace + AI | Creators search three separate systems |
| No instant preview before use | Creators must import to evaluate, then undo if unsuitable |
| No clear license visibility | Creators unknowingly use non-commercial assets in commercial games |
| No AI asset generation integrated into the browser | AI tools exist separately with no pipeline back to the editor |
| Large asset libraries (10k+ files) have no good filtering UX | Creators scroll endlessly through flat lists |

### 2.3 Opportunity

A unified, embedded Asset Browser with sub-100ms search, rich filtering, thumbnail previews, and direct drag-to-canvas integration eliminates all of these pain points in a single product surface. It transforms asset discovery from a chore into a delightful, instant experience that keeps creators in their flow state.

---

## 3. Scope

### 3.1 In Scope

- **Unified asset library UI:** Side panel embedded in the Game Builder that shows all asset types.
- **Four asset pools:** Platform assets (curated by the platform team), creator-owned assets (uploaded by the user), marketplace assets (purchased or free community assets), AI-generated assets (produced by the platform's AI generation service).
- **Asset types covered:** Sprite/image, Tilemap, Audio (SFX, music), Font, Shader, Script (JS/TS).
- **Search:** Full-text search across asset name and tags, returning results in <100ms for libraries up to 10M assets.
- **Filtering:** Filter by type, tags, license (open/commercial/platform-only), source (platform/creator/marketplace/ai), and size.
- **Preview:** In-panel preview of sprites, audio playback, tilemap previews.
- **Drag-to-canvas:** Drag any asset from the browser onto the game canvas to create an entity with that asset attached.
- **CDN delivery:** All asset files delivered from Cloudflare CDN with <50ms p99 globally.
- **Upload flow:** Creators can upload their own assets directly from the browser panel.
- **AI generation trigger:** Creators can describe an asset they want, trigger generation, and have the result appear in their library.

### 3.2 Out of Scope (v1)

- Asset editing / manipulation inside the browser (use dedicated editors).
- Asset version control for creator uploads (tracked at project level).
- Batch asset operations (bulk tag, bulk delete) — deferred to v2.
- Real-time collaborative asset library sharing between co-creators — deferred to v2.
- Support for 3D model formats (.glb, .gltf) — 2D-first platform.

---

## 4. Stakeholders

| Role | Name / Team | Responsibility |
|---|---|---|
| Product Owner | Platform Product Team | Feature requirements, prioritization |
| Tech Lead | Backend Platform Engineering | API + storage architecture |
| Frontend Lead | Game Builder UI Team | Panel UI, drag-to-canvas integration |
| AI Team | AI Services | Generative asset pipeline |
| Content Team | Platform Content | Curated asset quality and licensing |
| Legal | Platform Legal | License schema, compliance |
| Creators (Primary Users) | Creator Community | Core end-user of this feature |

---

## 5. Key Performance Indicators (KPIs)

### 5.1 Latency SLOs

| Metric | Target | Measurement Method |
|---|---|---|
| Search result latency (p99) | < 100ms | Synthetic load test + RUM |
| CDN asset delivery (p99, global) | < 50ms | Cloudflare analytics |
| Asset panel open-to-interactive | < 500ms | RUM trace |
| Presigned URL generation | < 200ms | API trace |
| Thumbnail load after upload | < 5s | Server-side pipeline monitor |

### 5.2 Quality KPIs

| Metric | Target |
|---|---|
| Search relevance (creator finds intended asset in top 5 results) | ≥ 90% |
| Upload success rate (no corruption, no silent failure) | ≥ 99.9% |
| CDN cache hit ratio | ≥ 98% |
| Thumbnail generation success rate | ≥ 99.5% |

### 5.3 Adoption KPIs

| Metric | Target (3 months post-launch) |
|---|---|
| % of game sessions that use Asset Browser | ≥ 70% |
| Median time from opening Asset Browser to first asset drop | < 15 seconds |
| AI asset generation acceptance rate (kept vs. discarded) | ≥ 40% |
| Creator upload volume / month | ≥ 50k assets |

---

## 6. Definition of Done

A feature is considered **Done** when all of the following are true:

1. **Functional:** All in-scope capabilities are implemented and manually verified against the acceptance criteria in the roadmap.
2. **Performance:** All SLOs in §5.1 are verified under load (see testing.md).
3. **Tested:** Unit test coverage ≥ 80% on backend asset service; integration tests cover upload, search, and drag-to-canvas flows end-to-end.
4. **Accessible:** Asset Browser panel meets WCAG 2.1 AA for keyboard navigation, screen reader labels on all interactive elements, and sufficient color contrast.
5. **Documented:** API endpoints documented in OpenAPI 3.1; user-facing help article published.
6. **Monitored:** Latency SLOs instrumented with Prometheus metrics; alert thresholds set; runbook written for on-call.
7. **Licensed:** All platform-curated assets have verified, machine-readable license metadata. License field visible on every asset card.
8. **Secure:** Presigned URL expiry enforced (15-minute TTL); owner-only delete enforced at API level; no CDN URL enumeration (assets behind signed CDN URLs where license requires it).

---

## 7. Success Narrative

Six weeks after launch, a creator opens the Game Builder to add a forest background to their platformer. They type "forest" in the Asset Browser search bar. In under a second, they see platform sprites, marketplace packs, and an AI-generated option. They drag the perfect tileset directly onto the canvas. Total time elapsed: 8 seconds. They never left the editor. That is the experience this module exists to deliver.
