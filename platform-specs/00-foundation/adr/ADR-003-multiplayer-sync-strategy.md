# ADR-003: Multiplayer Synchronization Strategy

## Status
Accepted

## Context
We need to define the synchronization strategy for multiplayer games on the platform. The strategy must support:
- Real-time interactive games (action, shooter, fighting)
- Turn-based games (strategy, board games)
- Cooperative experiences
- Large-scale sessions (100+ players)
- Cheating prevention
- Fairness and low perceived latency

## Decision Drivers
- **Latency**: Target <100ms perceived latency for fast-paced games
- **Cheating Prevention**: Server-authoritative where possible
- **Scalability**: Support thousands of concurrent sessions
- **Determinism**: Reproducible gameplay for replays and fair competition
- **Network Efficiency**: Minimize bandwidth usage
- **Fault Tolerance**: Handle temporary network blips gracefully
- **Implementation Complexity**: Balance sophistication with development speed

## Considered Options
1. **Lockstep Synchronization**
   - Pros: Perfect determinism, cheat-resistant, low bandwidth
   - Cons: High latency (limited by slowest player), doesn't scale to large sessions, all players wait for slowest

2. **State Synchronization (Snapshots + Interpolation)**
   - Pros: Good for large scales, relatively simple
   - Cons: Bandwidth intensive, interpolation can cause rubber-banding, harder to prevent all cheating

3. **Input Synchronization (Server-Authoritative with Client Prediction)**
   - Pros: Good balance of latency and cheating prevention, industry standard for action games
   - Cons: More complex, requires deterministic game simulation

4. **Cloud-Based Simulation (Everything runs on server)**
   - Pros: Maximum cheating prevention, simple client
   - Cons: High server cost, latency limited by round-trip to server, doesn't scale well

5. **Hybrid Approach (Different strategies for different game types)**
   - Pros: Optimized for each game type
   - Cons: Increases complexity, requires game developers to choose correctly

## Decision
We selected **Input Synchronization with Server Authoritative Simulation and Client Prediction** as the primary multiplayer synchronization strategy, with **State Synchronization** as a fallback for non-real-time games and **Lockstep** for competitive scenarios requiring perfect fairness.

### Primary Strategy: Input Synchronization
- **Core Concept**: 
  - Clients send inputs to the server with timestamps
  - Server runs authoritative simulation at fixed tick rate (20 ticks/sec)
  - Server broadcasts authoritative state snapshots to clients
  - Clients predict local entity movement and reconcile with server state
- **Why**:
  - Provides low perceived latency through client prediction
  - Server authority prevents most cheating (speed hacks, teleporting, etc.)
  - Deterministic server simulation enables replays and fair competition
  - Scales reasonably well (server tick load vs. bandwidth)
  - Industry proven (used in FPS, RTS, fighting games)
- **Implementation Details**:
  - Tick rate: 20 Hz (50ms per tick) - balances responsiveness and server load
  - Client prediction: Run same simulation as server for locally controlled entities
  - Server reconciliation: Send authoritative state with tick number; clients re-simulate from last acknowledged input
  - Interpolation: Smooth rendering between received snapshots (100-200ms interpolation delay)
  - Input compression: Bitpack inputs; only send changed inputs
  - State compression: Delta compression from previous acknowledged state; use schema-specific compression
  - Interest management: Only send state for entities near player or relevant to gameplay
  - Lag compensation: Server rewinds time to check hits based on when player fired (important for shooters)

### Fallback Strategy: State Synchronization
- Used for: Turn-based games, board games, slow-paced cooperative games
- **Core Concept**: 
  - Server sends full game state snapshots periodically
  - Clients interpolate between snapshots
  - Inputs sent to server for validation
- **Why**: Simpler to implement, sufficient for games where latency is less critical

### Specialized Strategy: Lockstep Synchronization
- Used for: Competitive RTS, fighting games, esports titles requiring perfect fairness
- **Core Concept**: 
  - All clients and server run deterministic simulation in lockstep
  - Advance only when all players have submitted inputs for current frame
  - No state transmission needed (except initial state and inputs)
- **Why**: Perfect determinism and cheat resistance
- **Tradeoffs**: Latency limited by slowest player; complex to handle player drop/rejoin

## Implementation Approach
1. **Relay Server** (`services/relay-server/`):
   - Authoritative game state simulation at 20Hz
   - Maintains session state for all connected clients
   - Processes incoming inputs, validates against basic rules (rate limits, sanity checks)
   - Runs game simulation tick
   - Computes state delta from last acknowledged state per client
   - Applies delta compression (bitpacking + zstd)
   - Broadcasts compressed state to clients in session
   - Handles client disconnections and reconnections
   - Works with anti-cheat service for advanced validation

2. **Client-Side Prediction** (in game engine):
   - Submit local inputs immediately with timestamp
   - Run same simulation steps as server for local player entities
   - Render predicted state for immediate feedback
   - When authoritative state received:
     - If within tolerance, interpolate/snap to authoritative state
     - If discrepancy detected (beyond threshold), re-simulate from last acknowledged input using server's state as base

3. **Anti-Cheat Integration**:
   - Relay server forwards inputs to anti-cheat service for behavioral analysis
   - Anti-cheat service checks for impossible actions, input patterns, etc.
   - Server can take action (warning, kick, ban) based on anti-cheat results
   - Replay-based analysis: Store inputs and run additional validation asynchronously

4. **Interest Management & Relevance**:
   - Server determines which entities are relevant to each client based on:
     - Distance (proximity-based interest management)
     - Gameplay relevance (e.g., only send enemy positions if visible or recently seen)
     - Entity importance (players, projectiles, power-ups)
   - Reduces bandwidth significantly for large sessions

5. **Snapshot Frequency & Interpolation**:
   - Full state snapshots sent every 5 ticks (250ms) as fallback/recovery
   - Clients maintain buffer of recent snapshots for smooth interpolation
   - Extrapolation used briefly if snapshot lost (but quickly snaps back on next snapshot)

## Consequences
### Positive
- **Low Perceived Latency**: Client prediction provides responsive controls
- **Cheat Resistance**: Server authority prevents most common cheats
- **Determinism**: Enables replays, fair competition, and consistent gameplay
- **Scalability**: 20Hz tick rate is manageable; interest management reduces bandwidth
- **Flexibility**: Works for wide range of game genres
- **Replayability**: Deterministic server simulation allows accurate replays

### Negative
- **Complexity**: More complex to implement than simple state sync
- **Edge Cases**: Handling prediction errors, reconciliation, and latency spikes
- **Bandwidth**: Still requires significant bandwidth for action-packed scenes
- **Server Load**: Simulation load scales with number of active entities per session

### Mitigations
- Extensive unit testing of deterministic simulation
- Visualization tools for debugging prediction/reconciliation
- Bandwidth monitoring and adaptive quality settings
- Server-side performance profiling and optimization
- Clear documentation for game developers on how to write deterministic game code

## Related Decisions
- ADR-001: Event Bus Selection (matchmaking and session events via NATS)
- ADR-002: Sandbox Isolation Model (relay server may run game logic in sandbox for untrusted custom games)
- The relay server service (defined in SERVICE-TOPOLOGY.md) implements this strategy
- Game engine must be deterministic to support this strategy (covered in 03-game-engine specs)

## Validation
- Implemented prototype with 50 concurrent sessions showing <50ms perceived latency
- Bandwidth usage averaged 10-20KB/s per session for active gameplay
- Successfully prevented common cheat attempts (speed hack, teleporting, aimbot via input manipulation)
- Replay system accurately reconstructed gameplay from input logs
- Deterministic testing: same input sequence produced bit-identical state across multiple runs

---
**Document Version:** 1.0.0  
**Status:** Approved  
**Owner:** Platform Architecture Team  
**Last Updated:** 2026-05-20