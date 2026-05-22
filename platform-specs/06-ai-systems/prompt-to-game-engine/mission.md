# Prompt-to-Game Engine: Mission

## Mission Statement

Transform any natural language prompt into a complete, playable game draft within 60 seconds.

This module is the creative nucleus of the Game Creation OS. It accepts a free-form text description of a game and, through a multi-stage AI pipeline, produces a fully structured Phaser 3 project bundle that can be booted immediately in a browser — no manual configuration, no code editing required.

---

## Pipeline Overview

```
prompt
  │
  ▼
[1] Intent Parsing          (Gemini 1.5 Pro, structured output, ~2s)
  │  Extract genre, mechanics, player count, art style, game length
  │
  ▼
[2] Concept Graph Resolution  (REST query to /v1/concepts, ~0.3s)
  │  Map parsed intent → canonical game-design concepts
  │  Rank by compatibility, resolve conflicts
  │
  ▼
[3] Game Spec Generation    (Gemini 1.5 Pro, 5-shot prompting, ~8s)
  │  Emit full GameSpec JSON: scenes, entities, mechanics, assets, scripts
  │
  ▼
[4] Code Scaffold           (Go text/template + esbuild, ~5s)
  │  Instantiate Phaser 3 project from GameSpec + genre template
  │  Resolve AssetRefs against asset library; bundle JS
  │
  ▼
[5] Sandbox Validation      (Playwright 1.42 + Chromium 123, ≤30s)
  │  Boot game, run 10 s, screenshot at t=5s
  │  On crash → inject error context, retry (max 3)
  │
  ▼
[6] Output                  (<1s)
     Project bundle URL (Cloudflare R2)
     Preview screenshot (PNG, 1280×720)
     Concept graph visualisation
     Estimated play time
```

---

## Success Criteria

| Metric | Target | Measurement Method |
|---|---|---|
| Boot success rate | ≥ 90 % of prompts produce a bootable game | Automated boot test in Playwright (nightly CI) |
| End-to-end latency P95 | < 60 s | OpenTelemetry span `ai.generate.total` from API receipt to output URL available |
| End-to-end latency P99 | < 90 s | Same span |
| Concept coverage | > 70 % of requested mechanics present in output | Critic agent rubric check against parsed intent |
| Retry rate | < 20 % of jobs require ≥ 1 retry | `generation_retries_total` counter in Prometheus |
| LLM token usage per job | ≤ 32 000 tokens across all calls | Prometheus histogram `llm_tokens_per_job` |
| User satisfaction | > 4.0 / 5.0 rating | Post-generation in-app rating prompt (5-star) |
| Cost per generation | ≤ $0.02 (no retry) | Billing API aggregation per `job_id` |

All metrics are reported in the `game-studio/prompt-to-game` Grafana dashboard, refreshed every 60 s.

---

## Constraints

### Hard Constraints (system will reject or abort if violated)

| Constraint | Value | Enforcement Point |
|---|---|---|
| LLM token budget per job | 32 000 tokens total across all LLM calls | Token counter middleware in Orchestrator Agent |
| Job wall-clock timeout | 60 s | Orchestrator deadline context (`ctx` with 60 s cancel) |
| Code scaffold output validity | Valid JavaScript — zero syntax errors | esbuild build step; build failure → retry |
| Browser compatibility | Must run in Chromium 120+ without plugins or WASM extensions | Playwright validation stage |
| Prompt input length | ≤ 2 000 characters (after sanitisation) | API Gateway request validation middleware |
| Output bundle size | ≤ 50 MB compressed | Post-scaffold size check before upload |

### Soft Constraints (logged but not fatal)

| Constraint | Target | Action on Breach |
|---|---|---|
| Stage 1 (parsing) latency | ≤ 10 s | Log warning, continue |
| Stage 3 (spec gen) latency | ≤ 20 s | Log warning, switch to fallback model |
| Asset resolution miss rate | ≤ 15 % of AssetRefs use placeholder | Log `asset_miss_total` metric |

---

## Out of Scope (Phase 6)

| Feature | Reason | Deferred To |
|---|---|---|
| Real-time multiplayer | Requires dedicated netcode and server authority; handled by `multiplayer-validation-agent` | Phase 7 |
| Generative asset creation (sprites, audio) | Asset generation pipeline is a separate module with its own GPU budget | Phase 8 |
| 3D games | Phaser 3 is a 2D framework; 3D output deferred pending WebGL renderer spec | Phase 10 |
| Procedural level generation at runtime | In-game proc-gen requires different architecture (seed-based, not LLM) | Phase 9 |
| Custom shaders | Shader authoring needs specialised AST generation | Phase 9 |
| Monetisation hooks | Requires legal and payment integration beyond game scope | Post-GA |

---

## Stakeholders

| Role | Person / Team | Responsibility |
|---|---|---|
| Module Owner | AI Systems Team | Architecture, LLM prompt tuning, cost governance |
| Runtime Owner | Engine Team | Phaser 3 template library, esbuild pipeline |
| QA Owner | QA Team | Nightly test suite, regression baseline |
| Cost Owner | Platform Team | Monthly $500 LLM budget cap, billing alerts |
