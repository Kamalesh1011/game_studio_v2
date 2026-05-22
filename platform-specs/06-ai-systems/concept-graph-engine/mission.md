# Concept Graph Engine — Mission

## Purpose

The Concept Graph Engine is the **reusable DNA of every game on the platform**. It maintains a living, queryable knowledge graph of game design concepts — their definitions, semantic relationships, compatibility rules, assembly constraints, and usage patterns. Every game created on the platform is ultimately an assembly of concepts drawn from this graph. The engine ensures that concepts are composable, conflict-free, and discoverable.

This is not a document store. It is a **semantic knowledge graph** purpose-built to answer the question: *"Given a set of game design decisions, what other decisions are compatible, required, enhanced, or mutually exclusive?"* No relational database of flat rows can answer that question efficiently across arbitrary traversal depth.

---

## Service Level Objectives

| Operation | Target | Measurement |
|---|---|---|
| Concept query — single node fetch | < 20ms p99 | Redis hit, or PostgreSQL primary-key lookup |
| Compatibility check — direct edge traversal | < 5ms | Redis sorted set lookup |
| Graph traversal — 5 hops BFS | < 50ms p99 | PostgreSQL recursive CTE, depth-limited |
| Embedding similarity search (ANN) | < 30ms p99 | pgvector IVFFLAT index, probes=10 |
| Write operation — concept creation | < 100ms | PostgreSQL INSERT + OpenAI embedding + Redis write |
| Cache hit rate | > 85% | Measured per 5-minute rolling window on API servers |

SLO violations trigger PagerDuty alerts (P2 severity). Sustained violation (>5 min) escalates to P1.

---

## The Ten Concept Node Types

Each node in the graph represents exactly one typed concept. The type system is exhaustive — every design idea in a game belongs to exactly one of these 10 categories.

### 1. `MECHANIC`
A **MECHANIC** is a rule-governed player action and its consequences. Mechanics define what players *do* in the game loop. Examples: `double_jump`, `crafting`, `fog_of_war`, `permadeath`, `deck_building`, `unit_control`, `stamina_management`. A mechanic has input conditions, an action, and an outcome state. Mechanics are the most fundamental nodes in the graph — almost everything else in game design either depends on, enhances, or constrains a mechanic.

### 2. `GENRE`
A **GENRE** is a high-level classification of player experience expectation. Examples: `roguelite`, `tower_defense`, `metroidvania`, `4x_strategy`, `walking_simulator`, `battle_royale`, `city_builder`. Genres carry implicit contract bundles: a GENRE node encodes the set of mechanics, aesthetics, and pacing patterns that players of that genre expect. GENRE nodes act as roots for compatibility inference — they heavily constrain which mechanics and aesthetics are coherent together.

### 3. `AESTHETIC`
An **AESTHETIC** is a sensory and thematic quality of the game experience. Aesthetics describe the *feel* of a game, not what you do in it. Examples: `pixel_art`, `cyberpunk`, `cozy`, `gritty_realistic`, `low_poly`, `hand_drawn`, `synthwave`, `dark_fantasy`, `minimalist`. Aesthetics are compatible or incompatible with other aesthetics and with certain genres. A GENRE node `cozy_farming` strongly enhances AESTHETIC `pastel_color_palette` but conflicts with AESTHETIC `gore`.

### 4. `PROGRESSION_SYSTEM`
A **PROGRESSION_SYSTEM** describes how player power, knowledge, or capability changes over time. Examples: `skill_tree`, `item_level_scaling`, `reputation_faction`, `knowledge_gating`, `prestige_loop`, `seasonal_battle_pass`, `unlock_by_achievement`. Progression systems interact deeply with mechanics and with player psychology concepts. They define the long-term engagement loop beyond the moment-to-moment mechanic.

### 5. `ECONOMY`
An **ECONOMY** is the exchange and resource system within the game. Examples: `loot_drop_rng`, `fixed_shop`, `auction_house`, `crafting_economy`, `energy_timer_monetization`, `time_gating`, `soft_hard_currency`. Economy nodes define how resources are generated, converted, and consumed. Economies interact with progression systems (what resources unlock) and with business model constraints (monetization compatibility).

### 6. `NARRATIVE_STRUCTURE`
A **NARRATIVE_STRUCTURE** is the shape of story delivery within the game. Examples: `linear_campaign`, `procedural_narrative`, `environmental_storytelling`, `branching_dialogue`, `epistolary_logs`, `emergent_narrative`, `no_narrative`. Narrative structures are compatible with some mechanics (exploration supports `environmental_storytelling`) and incompatible with others (`permadeath` conflicts with `linear_campaign` in many implementations).

### 7. `MULTIPLAYER_MODE`
A **MULTIPLAYER_MODE** describes how multiple human players interact in the game session. Examples: `pvp_competitive`, `pve_cooperative`, `asynchronous_pvp`, `local_couch_coop`, `mmo_persistent_world`, `drop_in_drop_out`, `single_player_only`. Multiplayer modes impose hard technical and design constraints: `mmo_persistent_world` REQUIRES `server_authoritative_physics`; `pvp_competitive` CONFLICTS_WITH `pay_to_win_economy`.

### 8. `PLATFORM_CONSTRAINT`
A **PLATFORM_CONSTRAINT** is a technical or UX requirement imposed by the deployment target. Examples: `mobile_touch_first`, `console_gamepad_required`, `pc_mouse_keyboard`, `vr_room_scale`, `web_browser_casual`, `handheld_short_sessions`, `cross_platform_sync`. Platform constraints propagate through the graph: `mobile_touch_first` restricts which mechanics are feasible (complex RTS mechanics are incompatible) and which aesthetics are practical (high polygon counts conflict with `mobile_touch_first`).

### 9. `GAME_FEEL`
A **GAME_FEEL** is the tactile, second-by-second sensory feedback quality of playing the game. Examples: `snappy_controls`, `weighty_physics`, `floaty_movement`, `screen_shake_impact`, `satisfying_audio_feedback`, `responsive_ui_animations`, `input_lag_tolerant`. Game feel is largely independent of genre and mechanic but is compatible or incompatible with certain aesthetics (e.g., `snappy_controls` enhances `action_roguelite` GENRE).

### 10. `PLAYER_PSYCHOLOGY`
A **PLAYER_PSYCHOLOGY** concept describes a motivational or cognitive player behavior pattern the game design intentionally targets. Examples: `loss_aversion_leverage`, `completionist_drive`, `social_comparison`, `curiosity_driven_exploration`, `mastery_seeking`, `relaxation_mode`, `fomo_loop`. Psychology concepts allow game designers to be deliberate about what kind of player motivation they are engineering. They interact strongly with progression systems and economies.

---

## The Five Edge Types

Edges encode the *semantic relationship* between two concept nodes. The edge carries a `weight` (0.0–1.0) representing relationship strength and an optional `conditions` JSONB for conditional constraints.

### 1. `REQUIRES`
**Semantic meaning:** Concept A cannot function without Concept B being present. This is a hard dependency, not a preference.

**Example:** `MECHANIC:online_leaderboard REQUIRES MULTIPLAYER_MODE:pvp_competitive`

Requirement edges are **directional**. They are validated at compose time: if a REQUIRES edge exists and the required concept is absent from the composition, the compose API returns HTTP 422 with a missing-dependency error listing all unfulfilled REQUIRES edges. Weight is always 1.0 for REQUIRES — it is binary.

### 2. `ENHANCES`
**Semantic meaning:** Concept A is made better, more coherent, or more impactful when Concept B is also present. This is a soft recommendation, not a requirement.

**Example:** `GAME_FEEL:snappy_controls ENHANCES GENRE:action_roguelite`

Weight: 0.1–1.0. A weight of 0.9 means "this combination is strongly synergistic (e.g., seen in 80% of top-rated games of this type)." Used by the composition engine to surface high-quality suggestions. Does not block composition.

### 3. `CONFLICTS_WITH`
**Semantic meaning:** Concept A and Concept B cannot coherently coexist in the same game design. This is a hard exclusion enforced at compose time.

**Example:** `ECONOMY:pay_to_win_currency CONFLICTS_WITH MULTIPLAYER_MODE:pvp_competitive`

The compose API returns HTTP 409 if any pair of concepts in the selection has a CONFLICTS_WITH edge between them. Weight encodes conflict severity: 1.0 = absolute conflict (technical impossibility), 0.5 = design incoherence (possible but strongly inadvisable).

### 4. `COMPOSED_OF`
**Semantic meaning:** Concept A is a constituent part of Concept B at a higher level of abstraction. This is a structural hierarchy relationship.

**Example:** `PROGRESSION_SYSTEM:skill_tree COMPOSED_OF MECHANIC:experience_point_gain`

Composed-of edges form a DAG (directed acyclic graph). Cycles are detected and rejected at write time. They are used during traversal to "expand" a high-level concept into its constituent parts, enabling the system to check transitive compatibility.

### 5. `DEPRECATED_BY`
**Semantic meaning:** Concept A has been superseded by Concept B. Concept A still exists in the graph for backward-compatibility of games that used it, but new games should use Concept B.

**Example:** `ECONOMY:energy_timer_v1 DEPRECATED_BY ECONOMY:energy_timer_v2`

Deprecation is a one-to-one replacement signal. The API suppresses deprecated concepts from list/search results by default (`include_deprecated=false`). Games referencing deprecated concepts receive a `deprecation_warning` in their composition validation response.

---

## Why a Graph, Not Just a Database

A traditional relational database answers questions like: *"Give me all mechanics tagged 'combat'."* That is a filtering question. The Concept Graph Engine must answer questions like:

1. *"What mechanics are compatible with `roguelite` genre and `mobile_touch_first` constraint, within 3 relationship hops, excluding anything that conflicts with `permadeath`?"*
2. *"What is the minimum set of additional concepts I must add to make my current selection coherent (all REQUIRES edges satisfied)?"*
3. *"Which of my selected concepts are transitively dependent on `server_authoritative_physics`, which I cannot support?"*

These are **graph traversal and constraint satisfaction questions**. They require BFS/DFS across a web of typed, weighted, directional edges. A SQL JOIN chain is technically capable of expressing this but becomes exponentially more complex with each hop depth and produces query plans that cannot be optimized efficiently past 2–3 hops.

PostgreSQL with pgvector and recursive CTEs is used here rather than a native graph database (Neo4j) because:
- The graph is small enough (< 10M nodes projected over 3 years) that the performance advantage of a native graph store is not necessary
- The team has 100% PostgreSQL expertise vs. 0% Cypher/Gremlin expertise
- Transactional consistency between node and edge mutations is critical and easier in PostgreSQL
- The trigger to migrate to Neo4j is defined explicitly: > 10M nodes OR > 5-hop traversal queries > 10% of query volume

---

## Value Proposition for Game Creators

**Without the Concept Graph Engine**, a creator building a mobile roguelite must manually know: (a) which mechanics are compatible with mobile touch controls, (b) what progression systems pair well with roguelite genre, (c) which economies create predatory monetization conflicts with PvP modes, (d) what game feel elements are expected by roguelite players. This knowledge lives in design documents, blog posts, and experienced designers' heads.

**With the Concept Graph Engine**, the platform encodes this knowledge as a queryable, traversable graph:

- **Discovery**: "Show me all mechanics compatible with my current selections" → instant, ranked list
- **Validation**: "Check if my design is internally coherent" → compose endpoint returns conflict/requirement report
- **Suggestion**: "What should I add to improve my game?" → ENHANCES edges ranked by weight and community quality score
- **Reuse**: Every mechanic, economy, and aesthetic any creator builds is contributed back to the graph (with review), benefiting all future creators
- **AI Integration**: The embedding similarity search lets the AI assistant say "Your game is most similar to Hades (GENRE:roguelite + MECHANIC:permadeath + AESTHETIC:dark_fantasy). Here are mechanics from that cluster." — this similarity is computed over the graph's semantic embedding space, not keyword tags

The graph is the **shared design intelligence** of the platform. It compounds in value with every game created.
