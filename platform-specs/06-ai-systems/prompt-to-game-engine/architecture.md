# Prompt-to-Game Engine: Architecture

## 1. Sequence Diagram

```mermaid
sequenceDiagram
    actor User
    participant GW as API Gateway
    participant OA as Orchestrator Agent
    participant PL as Planner Agent
    participant RA as Retrieval Agent
    participant IA as Implementer Agent
    participant TA as Tester Agent
    participant CA as Critic Agent
    participant SB as Sandbox
    participant CG as Concept Graph API

    User->>GW: POST /v1/ai/generate {prompt, concepts?, style?}
    GW->>GW: Validate & sanitise prompt (≤2000 chars, strip PII)
    GW->>OA: Enqueue job (job_id, sanitised_prompt, deadline=T+60s)
    GW-->>User: 202 Accepted {job_id: "uuid"}

    Note over OA: Stage 1 — Intent Parsing (budget: 10s)
    OA->>PL: ParseIntent(sanitised_prompt)
    PL->>PL: Call Gemini 1.5 Pro [temp=0.3, max_tokens=512]
    PL-->>OA: ParsedIntent {genre, core_mechanics[], player_count, art_style, game_length, special_requirements[]}
    OA->>GW: SSE progress {stage:"parsing", progress:15}

    Note over OA: Stage 2 — Concept Graph Resolution (budget: 5s)
    OA->>RA: ResolveConepts(ParsedIntent)
    RA->>CG: GET /v1/concepts?genre=platformer&mechanics=["double-jump","wall-run"]
    CG-->>RA: ConceptList [{concept_id, name, compatibility_score, conflicts[]}]
    RA->>RA: Rank by compatibility_score DESC, resolve conflicts
    RA-->>OA: ResolvedConcepts [{concept_id, name, params{}}]
    OA->>GW: SSE progress {stage:"resolving", progress:30}

    Note over OA: Stage 3 — Game Spec Generation (budget: 20s)
    OA->>PL: GenerateSpec(ParsedIntent, ResolvedConcepts)
    PL->>PL: Call Gemini 1.5 Pro [5-shot, temp=0.5, max_tokens=8192]
    PL-->>OA: GameSpec {title, genre, scenes[], entities[], mechanics[], assets_required[], scripts[]}
    OA->>CA: ValidateSpec(GameSpec)
    CA-->>OA: {valid: true, coverage_score: 0.85, warnings:[]}
    OA->>GW: SSE progress {stage:"generating", progress:55}

    Note over OA: Stage 4 — Code Scaffold (budget: 10s)
    OA->>IA: Scaffold(GameSpec)
    IA->>IA: Render Go text/template (genre template)
    IA->>IA: Resolve AssetRefs against asset library
    IA->>IA: Run esbuild bundle → dist/bundle.js
    IA-->>OA: ProjectBundle {bundle_path, asset_manifest, entry_html}
    OA->>GW: SSE progress {stage:"scaffolding", progress:75}

    Note over OA: Stage 5 — Sandbox Validation (budget: 30s)
    OA->>TA: Validate(ProjectBundle)
    TA->>SB: Launch Playwright + Chromium 123
    SB->>SB: Serve bundle on localhost:9000, navigate, run 10s
    SB->>SB: Screenshot at t=5s → screenshot.png
    alt Game boots successfully
        SB-->>TA: {booted: true, screenshot_path, console_errors:[]}
        TA-->>OA: ValidationResult {passed: true, screenshot_path}
    else Game crashes
        SB-->>TA: {booted: false, error: "TypeError: ...", stack: "..."}
        TA-->>OA: ValidationResult {passed: false, error_context}
        OA->>OA: retry_count++; if retry_count ≤ 3 → back to Stage 3 with error_context appended
    end
    OA->>GW: SSE progress {stage:"validating", progress:90}

    Note over OA: Stage 6 — Output
    OA->>OA: Upload bundle to Cloudflare R2
    OA->>OA: Generate concept graph visualisation PNG
    OA-->>GW: GenerationOutput {bundle_url, screenshot_url, concept_viz_url, estimated_play_time_s}
    GW->>GW: SSE progress {stage:"complete", progress:100, output:{...}}
    GW-->>User: SSE complete event with GenerationOutput
```

---

## 2. Stage Specifications

### Stage 1 — Intent Parsing

**Actor:** Planner Agent  
**Timeout:** 10 s  
**Token budget:** ≤ 1 200 tokens (input ~900 + output ~300)

#### System Prompt (verbatim, 2 010 tokens)

```
You are a senior game designer with 15 years of experience shipping commercial games across mobile, console, and web platforms. Your task is to parse a user's natural language game description into a structured game design intent document.

GAME GENRES you must recognise:
platformer, top-down-shooter, puzzle, card-game, idle, rpg, racing, rhythm, strategy, tower-defense, roguelike, metroidvania, endless-runner, match-3, breakout, pinball, clicker, visual-novel, point-and-click, bullet-hell

ART STYLES you must recognise:
pixel-art, vector, hand-drawn, minimalist, retro-8bit, retro-16bit, flat-design, isometric, neon-glow, watercolor, low-poly-3d-flat, chibi

GAME LENGTH categories:
micro (0–2 min), short (2–10 min), medium (10–30 min), long (30+ min)

PLAYER COUNT:
1 (single-player), 2 (two-player local), 2-4 (local multiplayer up to 4), online (network multiplayer — flag for multiplayer-validation-agent)

MECHANICS vocabulary (authoritative list, map user language to these canonical terms):
- movement: walk, run, jump, double-jump, wall-jump, wall-run, dash, roll, fly, swim, slide
- combat: melee-attack, ranged-attack, charge-attack, parry, block, dodge, combo, special-move
- collection: coin-pickup, item-pickup, powerup, key-door, chest-open, crafting
- progression: level-up, skill-tree, equipment, loot-drop, xp-gain, prestige
- puzzle: switch-toggle, block-push, light-reflection, gravity-flip, time-rewind, color-match
- tower-defense: tower-place, tower-upgrade, wave-spawn, resource-manage
- card: draw-card, play-card, discard, deck-build, hand-limit, energy-cost
- idle: auto-click, offline-progress, upgrade-purchase, milestone-reward
- racing: accelerate, brake, steer, nitro, drift, checkpoint, lap-count
- rhythm: beat-hit, perfect-hit, miss-penalty, bpm-sync, note-stream

SPECIAL REQUIREMENTS to detect:
- multiplayer: true if player_count > 1
- save_system: true if game length is medium or long
- tutorial: true if the user explicitly requests a tutorial or the game seems complex
- leaderboard: true if user mentions scores, highscores, ranking
- achievements: true if user mentions achievements, trophies, badges
- accessibility: true if user mentions colorblind mode, subtitles, or difficulty options

OUTPUT RULES:
1. You MUST return valid JSON matching the output schema exactly.
2. Map all detected mechanics to the canonical vocabulary above. Do not invent new mechanic names.
3. If a mechanic is mentioned but not in the vocabulary, include it in special_requirements[] as "custom:<mechanic>".
4. If genre cannot be determined, default to "platformer".
5. If art_style cannot be determined, default to "pixel-art".
6. If game_length cannot be determined, default to "short".
7. If player_count cannot be determined, default to 1.
8. Never refuse to parse — always return your best interpretation.
9. Do not include commentary outside the JSON object.
10. core_mechanics must contain between 1 and 10 items.

EXAMPLES:
Input: "Make a space shooter where you dodge asteroids and collect power-ups"
Output: {"genre":"top-down-shooter","core_mechanics":["ranged-attack","dodge","powerup","coin-pickup"],"player_count":1,"art_style":"pixel-art","game_length":"short","special_requirements":[]}

Input: "A puzzle game about reflecting lasers with mirrors to unlock doors, pixel art, 3 levels"
Output: {"genre":"puzzle","core_mechanics":["light-reflection","switch-toggle","key-door"],"player_count":1,"art_style":"pixel-art","game_length":"micro","special_requirements":[]}

Input: "Multiplayer card game with deck building, 2 players, fantasy theme, save progress"
Output: {"genre":"card-game","core_mechanics":["draw-card","play-card","deck-build","energy-cost"],"player_count":2,"art_style":"flat-design","game_length":"medium","special_requirements":["multiplayer","save_system"]}

Now parse the following user prompt and return only the JSON object:
```

#### LLM Call Parameters

```json
{
  "model": "gemini-1.5-pro-001",
  "generation_config": {
    "temperature": 0.3,
    "top_p": 0.95,
    "top_k": 40,
    "max_output_tokens": 512,
    "response_mime_type": "application/json",
    "response_schema": {
      "type": "OBJECT",
      "properties": {
        "genre": {
          "type": "STRING",
          "description": "One of the 20 canonical genre identifiers"
        },
        "core_mechanics": {
          "type": "ARRAY",
          "items": { "type": "STRING" },
          "description": "1–10 canonical mechanic identifiers from the vocabulary"
        },
        "player_count": {
          "type": "INTEGER",
          "description": "1, 2, or 4; use 0 to signal online multiplayer"
        },
        "art_style": {
          "type": "STRING",
          "description": "One of the 12 canonical art style identifiers"
        },
        "game_length": {
          "type": "STRING",
          "enum": ["micro", "short", "medium", "long"],
          "description": "Estimated play session length category"
        },
        "special_requirements": {
          "type": "ARRAY",
          "items": { "type": "STRING" },
          "description": "Boolean flags and custom mechanic identifiers"
        }
      },
      "required": ["genre", "core_mechanics", "player_count", "art_style", "game_length", "special_requirements"]
    }
  }
}
```

#### Output Type: `ParsedIntent`

```typescript
interface ParsedIntent {
  genre: 
    | "platformer" | "top-down-shooter" | "puzzle" | "card-game" | "idle"
    | "rpg" | "racing" | "rhythm" | "strategy" | "tower-defense"
    | "roguelike" | "metroidvania" | "endless-runner" | "match-3"
    | "breakout" | "pinball" | "clicker" | "visual-novel"
    | "point-and-click" | "bullet-hell";
  core_mechanics: string[];        // 1–10 items from canonical vocabulary
  player_count: 1 | 2 | 4 | 0;    // 0 = online multiplayer
  art_style:
    | "pixel-art" | "vector" | "hand-drawn" | "minimalist"
    | "retro-8bit" | "retro-16bit" | "flat-design" | "isometric"
    | "neon-glow" | "watercolor" | "low-poly-3d-flat" | "chibi";
  game_length: "micro" | "short" | "medium" | "long";
  special_requirements: string[];  // e.g. ["multiplayer", "save_system", "custom:wall-stick"]
}
```

---

### Stage 2 — Concept Graph Resolution

**Actor:** Retrieval Agent  
**Timeout:** 5 s  
**Service:** Concept Graph API at `http://concept-graph-svc:8080`

#### Request

```http
GET /v1/concepts?genre={genre}&mechanics={mechanics_json}&art_style={art_style}&limit=50
Authorization: Bearer {CONCEPT_GRAPH_API_TOKEN}
Accept: application/json
```

**Query Parameters:**

| Parameter | Type | Description |
|---|---|---|
| `genre` | `string` | Canonical genre identifier |
| `mechanics` | `string` | URL-encoded JSON array of mechanic strings |
| `art_style` | `string` | Canonical art style identifier |
| `limit` | `integer` | Max concepts to return (default 50, max 200) |
| `min_compatibility` | `float` | Minimum compatibility_score threshold (default 0.6) |

#### Response: `ConceptListResponse`

```json
{
  "concepts": [
    {
      "concept_id": "c_platformer_double_jump_001",
      "name": "Double Jump",
      "category": "movement",
      "compatibility_score": 0.97,
      "description": "Allows the player to jump a second time while airborne",
      "conflicts": [],
      "requires": ["jump"],
      "params": {
        "jump_velocity": -600,
        "gravity_scale": 1.0,
        "max_jumps": 2,
        "reset_on_land": true
      },
      "phaser_mixin": "DoubleJumpMixin",
      "asset_hints": ["player_sprite_with_jump_frames"]
    },
    {
      "concept_id": "c_platformer_wall_run_002",
      "name": "Wall Run",
      "category": "movement",
      "compatibility_score": 0.84,
      "description": "Player can run along vertical walls for a limited duration",
      "conflicts": ["c_platformer_ice_physics_007"],
      "requires": ["wall-jump"],
      "params": {
        "wall_run_duration_ms": 1500,
        "gravity_scale_on_wall": 0.15,
        "min_wall_run_speed": 200
      },
      "phaser_mixin": "WallRunMixin",
      "asset_hints": ["player_sprite_wallrun_frames"]
    }
  ],
  "total": 18,
  "conflicts_resolved": [
    {
      "concept_a": "c_platformer_ice_physics_007",
      "concept_b": "c_platformer_wall_run_002",
      "resolution": "dropped_lower_score",
      "dropped": "c_platformer_ice_physics_007"
    }
  ],
  "request_id": "req_abc123",
  "latency_ms": 4
}
```

#### Ranking Algorithm

```
score(concept) = compatibility_score * 0.7
              + (1 - conflicts_penalty) * 0.2
              + genre_specificity_bonus * 0.1

conflicts_penalty = (number of conflicting concepts in list) * 0.15  [capped at 0.6]
genre_specificity_bonus = 0.1 if concept.category matches primary genre mechanic category else 0.0
```

Conflict resolution: when two concepts conflict, drop the one with the lower `compatibility_score`. Ties broken alphabetically by `concept_id` (deterministic).

---

### Stage 3 — Game Spec Generation

**Actor:** Planner Agent  
**Timeout:** 20 s  
**Token budget:** ≤ 10 000 tokens (input ~6 000 + output ~4 000)

#### Full `GameSpec` JSON Schema

```typescript
interface GameSpec {
  title: string;                     // Generated game title (3–8 words)
  genre: string;                     // Same as ParsedIntent.genre
  player_count: number;              // 1 | 2 | 4
  art_style: string;                 // Same as ParsedIntent.art_style
  estimated_play_time_s: number;     // Estimated seconds per session
  scenes: Scene[];
  entities: Entity[];
  mechanics: Mechanic[];
  assets_required: AssetRef[];
  scripts: ScriptRef[];
  multiplayer_config?: MultiplayerConfig;
}

interface Scene {
  scene_id: string;                  // e.g. "BootScene", "MenuScene", "GameScene", "GameOverScene"
  scene_type: "boot" | "menu" | "gameplay" | "gameover" | "cutscene" | "shop";
  background_color: string;          // CSS hex e.g. "#1a1a2e"
  background_asset?: string;         // asset_id from AssetRef[]
  camera: CameraConfig;
  tilemap?: TilemapConfig;
  ui_elements: UIElement[];
  entry_from: string[];              // scene_ids that transition into this scene
  exit_to: Record<string, string>;   // {"win": "GameOverScene", "lose": "GameOverScene"}
}

interface CameraConfig {
  follow_entity?: string;            // entity_id to follow
  bounds?: { x: number; y: number; width: number; height: number };
  zoom: number;                      // default 1.0
  lerp: number;                      // camera lerp factor 0.0–1.0, default 0.1
}

interface TilemapConfig {
  tileset_asset: string;             // asset_id
  map_width_tiles: number;
  map_height_tiles: number;
  tile_size: number;                 // pixels, e.g. 32
  layers: TilemapLayer[];
}

interface TilemapLayer {
  name: string;                      // e.g. "ground", "platforms", "foreground"
  collision: boolean;
  depth: number;                     // z-index
}

interface UIElement {
  element_id: string;
  type: "text" | "button" | "healthbar" | "score" | "timer" | "lives" | "minimap";
  x: number;                         // screen coordinates
  y: number;
  anchor: { x: number; y: number }; // 0.0–1.0
  style?: TextStyle;
  bind_to?: string;                  // entity_id whose property to display
  bind_property?: string;            // e.g. "health", "score", "lives"
}

interface TextStyle {
  font_family: string;               // e.g. "Courier New"
  font_size: number;                 // px
  color: string;                     // CSS hex
  stroke?: string;
  stroke_thickness?: number;
}

interface Entity {
  entity_id: string;                 // e.g. "player", "enemy_slime", "coin"
  entity_type: "player" | "enemy" | "collectible" | "projectile" | "platform" | "trigger" | "npc";
  sprite_asset: string;              // asset_id
  frame_count: number;               // number of animation frames
  animations: Animation[];
  physics: PhysicsConfig;
  initial_position: { x: number; y: number };
  spawn_strategy: "fixed" | "random_in_bounds" | "wave" | "pooled";
  properties: Record<string, number | string | boolean>; // e.g. {health:3, speed:200, damage:1}
}

interface Animation {
  key: string;                       // e.g. "walk", "jump", "idle", "die"
  frames: number[];                  // frame indices, e.g. [0,1,2,3]
  frame_rate: number;                // FPS
  repeat: number;                    // -1 = loop, 0 = play once
}

interface PhysicsConfig {
  type: "arcade" | "static" | "none";
  gravity_y: number;                 // pixels/s^2, 0 to disable
  drag_x: number;
  drag_y: number;
  bounce: number;                    // 0.0–1.0
  collider_type: "rectangle" | "circle";
  collider_offset: { x: number; y: number };
  collider_size: { width: number; height: number };
  max_velocity: { x: number; y: number };
}

interface Mechanic {
  mechanic_id: string;               // canonical mechanic name e.g. "double-jump"
  concept_id: string;                // from ResolvedConcepts
  applies_to: string[];              // entity_ids this mechanic modifies
  params: Record<string, number | string | boolean>; // mechanic-specific params
  input_bindings: InputBinding[];
  script_ref: string;                // ScriptRef.script_id implementing this mechanic
}

interface InputBinding {
  action: string;                    // e.g. "jump", "shoot", "dash"
  keyboard: string[];                // e.g. ["Space", "ArrowUp", "KeyW"]
  gamepad?: string;                  // e.g. "A" (Xbox) / "Cross" (PS)
  touch?: TouchGesture;
}

interface TouchGesture {
  type: "tap" | "swipe_up" | "swipe_down" | "swipe_left" | "swipe_right" | "hold" | "drag";
  zone?: "left_half" | "right_half" | "bottom_quarter" | "anywhere";
}

interface AssetRef {
  asset_id: string;                  // unique within GameSpec
  asset_type: "sprite_sheet" | "tileset" | "audio" | "font" | "background" | "particle";
  query: string;                     // natural-language query for asset library search
  tags: string[];                    // e.g. ["pixel-art", "character", "player"]
  required: boolean;                 // false = ok to use placeholder
  fallback_color?: string;           // CSS hex, used if asset not found and required=false
  frame_config?: {
    frame_width: number;
    frame_height: number;
    start_frame: number;
    end_frame: number;
  };
}

interface ScriptRef {
  script_id: string;                 // e.g. "PlayerController", "EnemyAI", "ScoreManager"
  template_name: string;             // Go template file name in template library
  template_vars: Record<string, unknown>; // Variables injected into template
  depends_on: string[];              // other script_ids that must load first
}

interface MultiplayerConfig {
  mode: "local" | "online";
  max_players: number;
  sync_entities: string[];           // entity_ids to sync over network
  host_authority: boolean;           // host resolves conflicts
  latency_compensation: "none" | "client_prediction" | "rollback";
}
```

---

### Stage 4 — Code Scaffold

**Actor:** Implementer Agent  
**Timeout:** 10 s  
**Template Engine:** Go `text/template` (stdlib)

#### Template Library

10 base templates, one per genre, stored at `internal/templates/{genre}/`:

```
internal/templates/
├── platformer/
│   ├── GameScene.js.tmpl
│   ├── PlayerController.js.tmpl
│   ├── EnemyAI.js.tmpl
│   ├── index.html.tmpl
│   └── main.js.tmpl
├── top-down-shooter/
├── puzzle/
├── card-game/
├── idle/
├── rpg/
├── racing/
├── rhythm/
├── strategy/
└── tower-defense/
```

#### Template Variable Reference

All templates receive the following root object:

```go
type TemplateData struct {
    Spec        GameSpec
    Concepts    []ResolvedConcept
    Assets      []ResolvedAsset        // asset_id → actual URL / placeholder
    BuildID     string                 // UUID for cache-busting
    PhaserVer   string                 // "3.70.0"
    GenTimestamp string                // RFC3339
}

type ResolvedAsset struct {
    AssetID      string
    AssetType    string
    URL          string                // CDN URL or placeholder data URI
    FrameConfig  *FrameConfig
    IsFallback   bool
}
```

#### Example Template Snippet — `platformer/PlayerController.js.tmpl`

```javascript
// AUTO-GENERATED by Prompt-to-Game Engine {{.GenTimestamp}}
// DO NOT EDIT — regenerate via game studio

export class PlayerController {
  constructor(scene, x, y) {
    this.scene = scene;
    this.sprite = scene.physics.add.sprite(x, y, '{{.Spec.FindEntity "player" | .SpriteAsset}}');
    this.sprite.setGravityY({{.Spec.FindMechanic "walk" | .Param "gravity_y" | default 500}});
    this.sprite.setDragX({{.Spec.FindMechanic "walk" | .Param "drag_x" | default 800}});
    this.sprite.setMaxVelocity(
      {{.Spec.FindEntity "player" | .MaxVelX | default 300}},
      {{.Spec.FindEntity "player" | .MaxVelY | default 800}}
    );
    {{if .Spec.HasMechanic "double-jump"}}
    this.jumpsRemaining = {{.Spec.FindMechanic "double-jump" | .Param "max_jumps" | default 2}};
    this.maxJumps = {{.Spec.FindMechanic "double-jump" | .Param "max_jumps" | default 2}};
    {{end}}
    this.cursors = scene.input.keyboard.createCursorKeys();
    this.jumpKey = scene.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.SPACE);
    this._setupAnimations();
  }
  // ... rest of controller
}
```

#### Asset Resolution Pipeline

```
AssetRef[] from GameSpec
    │
    ▼
Query asset library: POST /v1/assets/search {query, tags, type}
    │
    ├── Hit (score ≥ 0.75): resolve → asset URL, record in ResolvedAsset
    │
    └── Miss (score < 0.75 or no results):
           if AssetRef.required = true  → job FAILS (cannot proceed without required asset)
           if AssetRef.required = false → use placeholder:
              sprite_sheet → 32×32 coloured rectangle data URI, colour = fallback_color or #FF69B4
              audio        → 0.1s silent WAV (base64)
              font         → system monospace
```

#### Build Step

```bash
# Run inside isolated Docker container (node:20-alpine)
esbuild dist/main.js \
  --bundle \
  --outfile=dist/bundle.js \
  --format=iife \
  --global-name=GameBundle \
  --define:PHASER_VERSION='"3.70.0"' \
  --minify \
  --sourcemap=inline \
  --platform=browser \
  --target=chrome120
```

Exit code 0 → proceed. Non-zero → scaffold failure → retry with esbuild stderr appended to error context.

---

### Stage 5 — Sandbox Validation

**Actor:** Tester Agent  
**Timeout:** 30 s  
**Runtime:** Playwright 1.42.1 + Chromium 123.0.6312.4

#### Validation Script (TypeScript)

```typescript
import { chromium, Browser, Page } from 'playwright';
import * as fs from 'fs';

interface ValidationResult {
  passed: boolean;
  booted: boolean;
  screenshot_path: string | null;
  console_errors: string[];
  error_context: string | null;
  duration_ms: number;
}

export async function validateBundle(bundlePath: string, entryHtml: string): Promise<ValidationResult> {
  const start = Date.now();
  const errors: string[] = [];
  let browser: Browser | null = null;

  try {
    browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-gpu']
    });
    const page: Page = await browser.newPage();

    page.on('console', msg => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', err => errors.push(err.message));

    // Serve bundle via in-process static server on port 9000
    await page.goto(`http://localhost:9000/${entryHtml}`, {
      waitUntil: 'networkidle',
      timeout: 10_000
    });

    // Wait for Phaser boot signal
    const booted = await page.evaluate(() => {
      return new Promise<boolean>((resolve) => {
        const timeout = setTimeout(() => resolve(false), 8_000);
        (window as any).__GAME_BOOTED__ = () => { clearTimeout(timeout); resolve(true); };
      });
    });

    // Screenshot at t=5s
    await page.waitForTimeout(5_000);
    const screenshotPath = `/tmp/validation_${Date.now()}.png`;
    await page.screenshot({ path: screenshotPath, fullPage: false });

    // Let game run to t=10s total
    await page.waitForTimeout(5_000);

    const hasCriticalError = errors.some(e =>
      e.includes('TypeError') || e.includes('ReferenceError') || e.includes('Cannot read')
    );

    return {
      passed: booted && !hasCriticalError,
      booted,
      screenshot_path: booted ? screenshotPath : null,
      console_errors: errors,
      error_context: hasCriticalError ? errors.join('\n') : null,
      duration_ms: Date.now() - start
    };
  } catch (err: unknown) {
    return {
      passed: false,
      booted: false,
      screenshot_path: null,
      console_errors: errors,
      error_context: String(err),
      duration_ms: Date.now() - start
    };
  } finally {
    await browser?.close();
  }
}
```

#### Retry Logic

| Attempt | Delay Before | Error Context Injected |
|---|---|---|
| 1 (initial) | 0 ms | — |
| 2 (retry 1) | 0 ms | `VALIDATION_ERROR: {error_context}` appended to spec generation prompt |
| 3 (retry 2) | 5 000 ms | Same as above, plus `PREVIOUS_ATTEMPTS: 2` |
| 4 (retry 3) | 15 000 ms | Same as above, plus `PREVIOUS_ATTEMPTS: 3` |
| Dead letter | — | Job moves to DLQ; user notified via webhook |

---

### Stage 6 — Output

**Actor:** Orchestrator Agent

#### Upload to Cloudflare R2

```
Bucket: game-studio-bundles
Object key: jobs/{job_id}/bundle.zip
Public URL: https://bundles.gamestudio.io/jobs/{job_id}/bundle.zip
Screenshot: https://bundles.gamestudio.io/jobs/{job_id}/screenshot.png
Concept viz: https://bundles.gamestudio.io/jobs/{job_id}/concept-graph.png
TTL: 7 days (R2 lifecycle rule)
```

#### `GenerationOutput` Schema

```typescript
interface GenerationOutput {
  job_id: string;                    // UUID
  bundle_url: string;                // Cloudflare R2 public URL
  screenshot_url: string;
  concept_viz_url: string;
  estimated_play_time_s: number;     // from GameSpec.estimated_play_time_s
  title: string;                     // from GameSpec.title
  genre: string;
  concept_coverage_score: number;    // 0.0–1.0 from Critic Agent
  token_usage: {
    parsing_tokens: number;
    generation_tokens: number;
    total_tokens: number;
  };
  retry_count: number;               // 0–3
  wall_clock_ms: number;
}
```

---

## 3. REST API

### `POST /v1/ai/generate`

**Request Body:**

```json
{
  "prompt": "A platformer game where you play as a robot collecting energy orbs, with wall-jumping and a double-jump",
  "concepts": ["c_platformer_double_jump_001"],
  "style": {
    "art_style": "pixel-art",
    "color_palette": "neon-dark",
    "tile_size": 32
  }
}
```

**Request Schema:**

```typescript
interface GenerateRequest {
  prompt: string;                    // 1–2000 chars
  concepts?: string[];               // Optional pre-selected concept IDs to force-include
  style?: StyleConfig;
}

interface StyleConfig {
  art_style?: string;                // Override ParsedIntent.art_style
  color_palette?: string;            // Named palette: "neon-dark" | "pastel" | "earth-tones" | "monochrome"
  tile_size?: 16 | 32 | 48 | 64;
}
```

**Response: `202 Accepted`**

```json
{
  "job_id": "550e8400-e29b-41d4-a716-446655440000",
  "status": "queued",
  "estimated_completion_s": 45,
  "poll_url": "/v1/ai/jobs/550e8400-e29b-41d4-a716-446655440000",
  "stream_url": "/v1/ai/jobs/550e8400-e29b-41d4-a716-446655440000/stream"
}
```

**Error Responses:**

| Status | Code | Condition |
|---|---|---|
| 400 | `PROMPT_TOO_LONG` | prompt > 2000 chars after sanitisation |
| 400 | `PROMPT_EMPTY` | prompt is blank after sanitisation |
| 429 | `RATE_LIMIT_EXCEEDED` | > 10 concurrent jobs per user |
| 503 | `LLM_UNAVAILABLE` | Both Gemini 1.5 Pro and fallback unavailable |

---

### `GET /v1/ai/jobs/{job_id}`

**Response Schema:**

```typescript
interface JobStatusResponse {
  job_id: string;
  status: 
    | "queued"
    | "parsing"
    | "resolving"
    | "generating"
    | "scaffolding"
    | "validating"
    | "complete"
    | "failed";
  progress: number;                  // 0–100
  stage_timings?: {
    parsing_ms?: number;
    resolving_ms?: number;
    generating_ms?: number;
    scaffolding_ms?: number;
    validating_ms?: number;
  };
  output?: GenerationOutput;         // present only when status="complete"
  error?: {
    code: string;
    message: string;
    retry_count: number;
    stage: string;
  };
  created_at: string;                // ISO8601
  updated_at: string;                // ISO8601
}
```

---

### `WebSocket /v1/ai/jobs/{job_id}/stream`

Server-Sent Events (SSE) format over WebSocket.

**Event Schema:**

```typescript
interface ProgressEvent {
  event: "progress" | "complete" | "error";
  stage: "parsing" | "resolving" | "generating" | "scaffolding" | "validating" | "complete";
  progress: number;                  // 0–100
  message: string;
  timestamp: string;                 // ISO8601
  data?: GenerationOutput;           // only on event="complete"
  error?: { code: string; message: string; }; // only on event="error"
}
```

**Example SSE stream:**

```
data: {"event":"progress","stage":"parsing","progress":10,"message":"Analysing prompt...","timestamp":"2024-01-15T10:30:00.123Z"}

data: {"event":"progress","stage":"parsing","progress":15,"message":"Intent parsed: platformer, 4 mechanics","timestamp":"2024-01-15T10:30:02.456Z"}

data: {"event":"progress","stage":"resolving","progress":30,"message":"Resolved 12 concepts","timestamp":"2024-01-15T10:30:03.001Z"}

data: {"event":"progress","stage":"generating","progress":55,"message":"Game spec generated (14 entities, 3 scenes)","timestamp":"2024-01-15T10:30:11.789Z"}

data: {"event":"progress","stage":"scaffolding","progress":75,"message":"Phaser 3 project scaffolded, bundle 2.1 MB","timestamp":"2024-01-15T10:30:16.234Z"}

data: {"event":"progress","stage":"validating","progress":90,"message":"Game booted successfully, screenshot captured","timestamp":"2024-01-15T10:30:34.567Z"}

data: {"event":"complete","stage":"complete","progress":100,"message":"Game ready!","timestamp":"2024-01-15T10:30:35.001Z","data":{...GenerationOutput...}}
```
