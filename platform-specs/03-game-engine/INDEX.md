# 03 — Game Engine: Module Index

> **Platform**: AI-native Game Creation Operating System  
> **Directory**: `platform-specs/03-game-engine/`  
> **Total Modules**: 15  
> **Files per Module**: 6 (`mission.md`, `architecture.md`, `tech-stack.md`, `workflows.md`, `roadmap.md`, `testing.md`)

---

## Module Directory

| # | Module | Description |
|---|--------|-------------|
| 01 | [physics-engine](./physics-engine/) | Collision detection (AABB, circle, SAT polygon), rigid body dynamics, constraint solver, and broad-phase spatial hash grid targeting 60 FPS for 100 active bodies |
| 02 | [rendering-engine](./rendering-engine/) | Phaser 3 WebGL pipeline with texture atlas management, camera system, frustum culling, batched sprite rendering (10k sprites at 60fps), and post-processing effects |
| 03 | [scene-management](./scene-management/) | Scene graph of GameObjects, transition effects, additive loading, scene templates, and full serialize/deserialize persistence with lifecycle hooks |
| 04 | [animation-system](./animation-system/) | Frame-based sprite animation, tween engine with easing functions, animation state machines, Spine skeletal runtime integration, blending, and frame-event callbacks |
| 05 | [audio-engine](./audio-engine/) | Web Audio API wrapper with spatial audio, 32-slot audio pool, streaming music, per-category volume, priority system, and audio sprites |
| 06 | [combat-framework](./combat-framework/) | Per-frame hitbox/hurtbox system, damage formula, status effects (burn/freeze/stun/poison), combo detection, combat events, and server-authoritative multiplayer validation |
| 07 | [npc-ai](./npc-ai/) | Behavior tree engine (Selector/Sequence/Condition/Action), A* and NavMesh pathfinding, steering behaviors, perception system, NPC state machine, and LOD scaling |
| 08 | [inventory-system](./inventory-system/) | Grid-based inventory with configurable slots, item schema, drag-and-drop, equipment slots, auto-sort, hotbar, and save-system persistence |
| 09 | [quest-system](./quest-system/) | DAG quest graph, six objective types, quest state machine, branching outcomes, journal UI integration, reward distribution, and prerequisite chains |
| 10 | [dialogue-engine](./dialogue-engine/) | Ink/inkjs scripting runtime, branching with flag/stat conditions, dialogue variables, localization, voice-over integration, emotion states, and typewriter effect |
| 11 | [runtime-scripting](./runtime-scripting/) | Lua 5.4 via Fengari WASM, JS eval with Proxy-based API whitelist, per-frame lifecycle, 50+ platform API methods, hot-reload, error sandboxing, and 2ms budget |
| 12 | [multiplayer-sync](./multiplayer-sync/) | Authoritative Go game server at 20 tick/sec, delta compression, client-side prediction, entity interpolation, 500ms lag compensation rollback, and full packet spec |
| 13 | [ui-hud-framework](./ui-hud-framework/) | HUD component library (health/mana/XP bars, minimap, damage numbers, buff icons, quest tracker, chat), JSON theming, declarative data binding, and resolution responsiveness |
| 14 | [save-system](./save-system/) | Versioned save schema with migrations, 3/unlimited slots by tier, cloud PostgreSQL sync, IndexedDB offline fallback, auto-save, SHA-256 corruption detection, AES-256 encryption |
| 15 | [procedural-generation](./procedural-generation/) | Perlin noise, cellular automata, BSP tree, Poisson disk, wave function collapse, seeded RNG (mulberry32), biome system, and chunk-based 256×256 generation (<100ms) |

---

## File Conventions

Each module directory contains exactly these six specification files:

| File | Purpose |
|------|---------|
| `mission.md` | Goals, non-goals, success metrics, and design principles for the module |
| `architecture.md` | System design, data models, API contracts, and Mermaid diagrams |
| `tech-stack.md` | Libraries, versions, rationale, alternatives considered, and licensing |
| `workflows.md` | Developer and runtime workflows, integration sequences, and data flows |
| `roadmap.md` | Phased delivery plan with milestones, dependencies, and acceptance criteria |
| `testing.md` | Unit, integration, performance, and fuzz test strategies with coverage targets |

---

## Cross-Module Dependencies

```mermaid
graph TD
    PE[physics-engine] --> RE[rendering-engine]
    SM[scene-management] --> RE
    SM --> PE
    SM --> AS[animation-system]
    AS --> AE[audio-engine]
    CF[combat-framework] --> PE
    CF --> AS
    CF --> MS[multiplayer-sync]
    NPC[npc-ai] --> PE
    NPC --> SM
    NPC --> CF
    INV[inventory-system] --> SS[save-system]
    QS[quest-system] --> INV
    QS --> DE[dialogue-engine]
    QS --> SS
    DE --> AE
    RS[runtime-scripting] --> SM
    RS --> PE
    RS --> CF
    MS --> SS
    HUD[ui-hud-framework] --> SM
    HUD --> INV
    HUD --> QS
    PG[procedural-generation] --> SM
    PG --> PE
```

---

*Generated: 2026-05-20 | Spec Version: 1.0.0*
