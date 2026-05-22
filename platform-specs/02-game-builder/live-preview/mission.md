# Live Preview System — Mission Document

**System:** AI-Native Game Creation Operating System  
**Component:** `02-game-builder / live-preview`  
**Version:** 1.0.0  
**Status:** Approved  
**Last Updated:** 2026-05-20  
**Owner:** Platform Engineering — Builder Experience Team  

---

## 1. Problem Statement

Game development iteration speed is the single largest predictor of creative output quality. Traditional game engines impose a compile-run-observe cycle that averages 8–30 seconds for small-to-medium projects. Even modern web-based editors typically require a full page reload (2–5 seconds) on every asset or logic change. In an AI-native studio where the game graph is being modified by both the user and an autonomous agent simultaneously, the feedback latency compounds: an agent may make 20–60 incremental changes per minute, and each change must be visually verifiable before the next is applied.

This problem is not purely about speed — it is about the cognitive cost of context switching. Research in flow-state psychology (Csikszentmihalyi, 1990) and software developer experience (Forsgren et al., *Accelerate*, 2018) consistently shows that latency thresholds above 500ms break the user's sense of causal connection between action and result. Above that threshold, users stop trusting the preview and begin mentally disconnecting from the authoring surface.

In the current architecture (v1), every save triggers a full Webpack rebuild, a full iframe reload, and a Phaser scene re-initialization. This cycle averages 3.8 seconds on a mid-range 2024 laptop and 8.2 seconds on a Chromebook-class device. Agent-driven editing sessions are effectively impossible to monitor in real time.

**The consequence:** Users cannot reliably observe the effect of AI-generated edits, which destroys the human-in-the-loop feedback model that makes AI-native game creation trustworthy and valuable.

---

## 2. Mission

> **Reduce the edit-to-playtest cycle to under 500 milliseconds**, delivering an always-on, always-accurate, sandboxed visual preview of the game being built, updated in near-real-time as the builder graph changes — whether changes originate from user interaction or from the AI agent.

The Live Preview system is not a "view" of the game. It is the authoritative runtime representation of the current game state, running in an isolated execution environment that proves the game actually works as built, not merely as described.

---

## 3. Scope

### 3.1 In Scope

- **Sandboxed iframe execution environment** for game runtime, with enforced CSP and no access to parent-frame APIs except via typed postMessage protocol.
- **Hot-reload engine** that applies ComponentDiff patches to a running Phaser scene without restarting the scene lifecycle.
- **State persistence across hot-reloads**: game state (player position, inventory, scene flags) serialized before a patch is applied and restored after.
- **Signed ephemeral URL generation** for game bundle delivery via Cloudflare Workers.
- **In-browser esbuild WASM bundling** for zero-server-round-trip bundle generation on every save.
- **Error overlay system** that captures uncaught exceptions inside the preview iframe and presents them in the parent UI with full stack traces, source mapping, and reset controls.
- **Preview lifecycle management**: create, refresh, destroy, and reconnect preview instances from the builder.
- **WebSocket channel** between preview service and preview iframe for real-time patch delivery.
- **First preview load** within 2 seconds on a standard broadband connection (≥25 Mbps downstream).
- **Hot-reload latency** of under 500ms from user save (or agent commit) to visual update in preview.

### 3.2 Out of Scope

- **Multiplayer/networked preview**: previewing games that require server-authoritative networking is not part of this phase.
- **Mobile device preview**: previewing on physical iOS/Android hardware via BLE or USB bridge is deferred to a later milestone.
- **Performance profiling inside the preview**: detailed frame-time profiling, GPU memory analysis, and draw call inspection belong to the Profiler module.
- **AI agent control of the preview**: the agent may trigger saves that cause hot-reloads, but the agent does not directly control the Phaser runtime or inject scripts into the iframe.
- **Recording / replay of preview sessions**: deferred to a video capture milestone.
- **Cross-origin asset loading**: all assets in preview must be served from the platform CDN; external URLs are blocked by CSP.

---

## 4. Non-Goals

1. **The preview is not a shipping target.** It is an authoring artifact. The preview bundle is optimized for fast reload, not for production performance. Users should not be able to extract or share the preview URL as a finished game link.
2. **The preview is not a test runner.** Automated unit/integration tests for game logic run in the CI pipeline, not in the live preview iframe.
3. **The preview is not a browser DevTools replacement.** While the error overlay surfaces stack traces, full console access, breakpoints, and memory profilers are accessed through the browser's own DevTools by advanced users — not through platform UI we build.
4. **We do not guarantee pixel-perfect parity with the production build.** The preview uses Phaser's canvas renderer with WebGL fallback. The production export may use a different renderer target (e.g., WebGPU). Visual differences are acceptable if they do not affect gameplay logic.
5. **We do not sandbox against resource exhaustion.** CPU and memory limits within the iframe are enforced by the browser and the operating system, not by our platform. Runaway infinite loops in game scripts will freeze the iframe, which the error recovery system will detect and offer a reset for.

---

## 5. Stakeholders

| Role | Name / Team | Interest |
|---|---|---|
| Primary Owner | Builder Experience Team | Defines requirements, accepts deliverables |
| Technical Lead | Platform Infra — Edge Compute | Cloudflare Worker architecture, signed URLs |
| Security Reviewer | Platform Security Team | Sandbox escape prevention, CSP policy |
| AI Agent Team | Game Agent Engineering | Ensures hot-reload supports agent edit frequency |
| Game Runtime Team | Phaser Integration Team | Phaser scene patching protocol |
| QA Lead | Platform QA | Latency benchmarks, sandbox escape test suite |
| Product Manager | Game Builder PM | Feature prioritization, roadmap alignment |
| End Users | Indie game creators, AI-assisted authors | Speed, reliability, zero loss of game state |

---

## 6. Key Performance Indicators (KPIs)

### 6.1 Primary KPIs

| KPI | Target | Measurement Method | Threshold (Fail) |
|---|---|---|---|
| First Preview Load Time | < 2,000ms | Playwright: `DOMContentLoaded` to first Phaser frame rendered | > 3,000ms |
| Hot-Reload Latency (p50) | < 300ms | Instrumented: save timestamp to iframe `patch-applied` event | > 500ms |
| Hot-Reload Latency (p95) | < 500ms | Same instrumentation, percentile over 1,000 saves | > 800ms |
| Hot-Reload Latency (p99) | < 800ms | Same instrumentation | > 1,500ms |
| Sandbox Escape Incidents | 0 | Security audit + automated CSP violation log monitoring | Any escape |
| State Restoration Fidelity | 100% | Post-patch: compare serialized state before vs after | < 99.9% |
| Preview Crash Rate | < 0.5% | Ratio of sessions with error overlay to total sessions | > 2% |
| Memory Leak (1hr session) | < 50MB heap growth | Chrome DevTools Protocol heap snapshot diff | > 150MB |

### 6.2 Secondary KPIs

| KPI | Target |
|---|---|
| esbuild WASM bundle generation time | < 200ms for projects < 10,000 LOC |
| WebSocket reconnection time | < 1,000ms after network interruption |
| Error overlay time-to-display | < 100ms from uncaught exception |
| Preview-to-production visual parity score | ≥ 95% (manual perceptual scoring) |

---

## 7. Success Criteria

The Live Preview system is considered **done** when all of the following conditions are simultaneously true:

1. **Functional**: A user can open the builder, write a Phaser scene, click Save, and see the game running in the preview iframe without any additional action.
2. **Fast**: The p50 hot-reload latency is measured at under 300ms across 1,000 consecutive saves in an automated Playwright test run on a standard CI runner.
3. **Secure**: The security team's full sandbox escape test suite (see `testing.md`) passes with zero violations. The CSP policy is confirmed as correctly applied on every iframe load.
4. **State-preserving**: After a hot-reload, the game resumes from the same logical state (player position, score, scene flags) without any observable reset artifact, verified by automated state-diff tests.
5. **Resilient**: If a game script throws an uncaught exception, the error overlay appears within 100ms, displays the full stack trace with source-mapped file names and line numbers, and a "Reset Preview" button successfully performs a full reload and re-initialization within 3 seconds.
6. **Observable**: All KPIs in Section 6.1 are instrumented and reported to the platform metrics dashboard in real time.
7. **Documented**: Architecture, API specs, and operational runbooks are complete and reviewed by at least two engineers outside the builder team.

---

## 8. Definition of Done (DoD)

A feature or milestone within the Live Preview system is considered done when:

- [ ] Implementation complete with no known P0/P1 bugs.
- [ ] Unit test coverage ≥ 80% for all new modules.
- [ ] Integration tests covering the full hot-reload cycle pass in CI.
- [ ] Playwright E2E tests pass on Chrome 124+, Firefox 125+, and Safari 17+.
- [ ] Performance benchmarks meet or exceed all primary KPIs defined in Section 6.1.
- [ ] Security review signed off by Platform Security Team.
- [ ] Architecture documentation updated to reflect final implementation.
- [ ] Runbook written and reviewed for on-call engineers.
- [ ] Feature flagged and rolled out via progressive delivery (1% → 10% → 50% → 100%).

---

## 9. Constraints and Assumptions

### 9.1 Constraints

- **Browser compatibility**: Must work in Chrome 114+, Firefox 115+, Safari 17+. No IE or legacy Edge.
- **No server-side game execution**: The preview must run entirely client-side except for the signed URL generation (Cloudflare Worker) and the WebSocket relay (preview service).
- **Bundle size budget**: The preview bootstrap bundle (Phaser + runtime shim) must not exceed 1.2MB gzipped.
- **No persistent storage in iframe**: The iframe may use `sessionStorage` for state persistence but not `localStorage`, `IndexedDB`, or cookies. All of these are blocked by the sandbox attribute.

### 9.2 Assumptions

- Users are on devices with at least 4GB RAM and a GPU capable of WebGL 1.0.
- The platform's asset CDN delivers assets with < 50ms TTFB for users on broadband.
- The Cloudflare Worker generating signed URLs has < 10ms cold start latency.
- The game projects in scope during initial rollout have fewer than 20 scenes and fewer than 100 components.

---

*End of Mission Document*
