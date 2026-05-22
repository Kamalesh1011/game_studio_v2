# Live Preview System — Technical Architecture

**System:** AI-Native Game Creation Operating System  
**Component:** `02-game-builder / live-preview`  
**Version:** 1.0.0  
**Status:** Approved  
**Last Updated:** 2026-05-20  
**Owner:** Platform Engineering — Builder Experience Team  

---

## 1. Architecture Overview

The Live Preview system is a multi-layer, real-time rendering pipeline that transforms the builder's abstract game graph into a running, playable Phaser scene — updated in under 500ms for every incremental change. The system is composed of five primary subsystems:

1. **In-Browser Bundler** — esbuild WASM compiles game source on every save, in the main thread's Web Worker, producing a minimal ES module bundle.
2. **Preview Service** — A lightweight Node.js/Bun service that holds the diff queue, manages the WebSocket channel to the iframe, and persists signed-URL generation requests to the Cloudflare Worker.
3. **Cloudflare Worker (Edge)** — Generates signed ephemeral URLs for game bundle delivery. Runs at the edge; enforces HMAC-SHA256 URL signing with a 60-second TTL.
4. **Sandboxed Preview Iframe** — An iframe with `sandbox="allow-scripts allow-same-origin"` housing the Phaser runtime, receiving and applying hot-reload patches via a typed postMessage channel from the parent frame, which relays WebSocket messages.
5. **State Manager** — A serialization layer inside the iframe that snapshots game state to `sessionStorage` before each patch and restores it after the Phaser scene re-renders the patched component.

---

## 2. System Diagram

```mermaid
flowchart TD
    subgraph Browser["Browser (Main Frame)"]
        Builder["Builder UI\n(React)"]
        BundlerWorker["esbuild WASM\n(Web Worker)"]
        PreviewHost["Preview Host\n(iframe manager)"]
    end

    subgraph IFrame["Sandboxed iframe\n(allow-scripts allow-same-origin)"]
        PhaserRuntime["Phaser 3.70\nGame Runtime"]
        StateManager["State Manager\n(sessionStorage)"]
        PatchApplicator["Patch Applicator\n(hot-reload engine)"]
        ErrorBoundary["Error Boundary\n(uncaught handler)"]
    end

    subgraph Edge["Edge / Cloud"]
        CFWorker["Cloudflare Worker\n(signed URL gen)"]
        PreviewService["Preview Service\n(WebSocket relay)"]
        BundleCDN["Bundle CDN\n(signed delivery)"]
    end

    Builder -->|"save event\nComponentDiff[]"| BundlerWorker
    BundlerWorker -->|"ES module bundle\n< 200ms"| PreviewHost
    PreviewHost -->|"POST /v1/preview/update"| PreviewService
    PreviewService -->|"WebSocket\nPatchMessage"| PreviewHost
    PreviewHost -->|"postMessage\nPatchMessage"| IFrame
    IFrame --> PatchApplicator
    PatchApplicator --> StateManager
    PatchApplicator --> PhaserRuntime
    PhaserRuntime --> ErrorBoundary
    ErrorBoundary -->|"postMessage\nErrorMessage"| PreviewHost
    PreviewHost -->|"GET signed URL"| CFWorker
    CFWorker -->|"signed URL"| PreviewHost
    PreviewHost -->|"load bundle"| BundleCDN
    BundleCDN -->|"ES module"| IFrame
```

---

## 3. Sandboxed Iframe Environment

### 3.1 Sandbox Attribute

The iframe is created with the following attribute:

```html
<iframe
  id="preview-frame"
  src="about:blank"
  sandbox="allow-scripts allow-same-origin"
  allow="none"
  referrerpolicy="no-referrer"
  loading="eager"
></iframe>
```

**Attribute rationale:**

- `allow-scripts`: Required to run Phaser and the game's JavaScript logic.
- `allow-same-origin`: Required so the iframe can access `sessionStorage` (for state persistence). Without this, `sessionStorage` is unavailable. Note: this does NOT grant access to the parent frame's cookies, localStorage, or DOM — those remain origin-isolated.
- **Not included**: `allow-forms`, `allow-popups`, `allow-top-navigation`, `allow-downloads`, `allow-pointer-lock`, `allow-modals`. All excluded by default.

### 3.2 Content Security Policy Header

Every document served into the preview iframe carries the following CSP header, enforced by the Cloudflare Worker before the signed URL redirects to the CDN:

```
Content-Security-Policy:
  default-src 'none';
  script-src 'self' 'wasm-unsafe-eval';
  style-src 'self' 'unsafe-inline';
  img-src 'self' data: blob:;
  media-src 'self' blob:;
  font-src 'self';
  connect-src 'none';
  worker-src 'none';
  frame-src 'none';
  object-src 'none';
  base-uri 'none';
  form-action 'none';
  upgrade-insecure-requests;
  block-all-mixed-content;
```

**Key decisions:**

- `connect-src 'none'`: The game running in preview cannot make any outbound network requests. `fetch()`, `XMLHttpRequest`, and WebSocket from inside the iframe are all blocked. All platform API calls must be proxied through the postMessage channel to the parent frame.
- `eval` is disabled: The default `script-src` without `'unsafe-eval'` blocks `eval()`, `new Function()`, and `setTimeout(string)`. Game scripts that use dynamic code generation will fail visibly in the error overlay, not silently.
- `wasm-unsafe-eval`: Required to run Phaser's WebGL WASM modules and any game scripts that use AssemblyScript-compiled WASM. This is intentionally narrower than `'unsafe-eval'`.
- `worker-src 'none'`: Web Workers and SharedWorkers cannot be created inside the preview. Game logic must be single-threaded.

### 3.3 postMessage Protocol

The only allowed communication channel between the parent frame and the iframe is `postMessage`. The parent always sends with `targetOrigin` set to the iframe's exact origin (the signed CDN origin). The iframe validates `event.origin` against the allowlist on every received message.

---

## 4. Hot-Reload Architecture

### 4.1 Diff Computation

When the user saves (or the AI agent commits a change), the builder computes a `ComponentDiff[]` array representing only the changed components in the game graph:

```typescript
/**
 * Identifies a single component within the game graph.
 * sceneId: UUID of the scene that owns this component.
 * componentId: UUID of the component within the scene.
 * componentType: Discriminated union tag for the component runtime type.
 */
interface ComponentRef {
  sceneId: string;
  componentId: string;
  componentType: ComponentType;
}

/**
 * Represents the type of change applied to a component.
 * 'add'    — component is new; full serialized props included.
 * 'update' — component exists; only changed props included (sparse update).
 * 'remove' — component deleted; no props needed.
 * 'reorder'— component Z-order changed; newIndex provided.
 */
type DiffOperation = 'add' | 'update' | 'remove' | 'reorder';

/**
 * A single component-level change in the game graph.
 */
interface ComponentDiff {
  op: DiffOperation;
  ref: ComponentRef;
  /** Full props for 'add'; partial props (changed keys only) for 'update'. Absent for 'remove'. */
  props?: Record<string, unknown>;
  /** Only present for op === 'reorder'. */
  newIndex?: number;
  /** Monotonically increasing sequence number for ordering. */
  seq: number;
}

/**
 * The full payload sent from the builder to the preview service.
 */
interface PreviewUpdateRequest {
  sessionId: string;
  projectId: string;
  diffs: ComponentDiff[];
  /** ISO 8601 timestamp of the save event. */
  savedAt: string;
  /** SHA-256 hash of the full game graph at this save point, for integrity checks. */
  graphHash: string;
}
```

### 4.2 HTTP API — POST /v1/preview/update

**Endpoint:** `POST /v1/preview/update`  
**Auth:** Bearer token (session JWT, validated by preview service middleware)  
**Content-Type:** `application/json`  
**Body:** `PreviewUpdateRequest`

**Response (200 OK):**
```typescript
interface PreviewUpdateResponse {
  accepted: true;
  patchId: string;          // UUID for this patch, echoed in WebSocket message
  queueDepth: number;       // Current number of pending patches in the queue
  estimatedDeliveryMs: number; // Preview service's estimate for WS delivery
}
```

**Response (409 Conflict):**
```typescript
interface PreviewUpdateConflictResponse {
  accepted: false;
  reason: 'stale_graph_hash' | 'session_not_found' | 'patch_queue_full';
  currentGraphHash?: string; // Present when reason === 'stale_graph_hash'
}
```

**Response (422 Unprocessable Entity):** Returned when `diffs` is empty, `seq` values are non-monotonic, or `componentType` is unknown.

### 4.3 WebSocket Message Protocol

The WebSocket connection is established between the Preview Service and the preview host (parent frame). The preview host relays messages to the iframe via postMessage.

**Connection URL:**  
`wss://preview.gamestudio.io/v1/ws?sessionId={sessionId}&projectId={projectId}`

All WebSocket messages are JSON-serialized and follow this discriminated union:

```typescript
type WSMessageType =
  | 'patch'
  | 'patch_ack'
  | 'full_reload'
  | 'ping'
  | 'pong'
  | 'error';

interface WSBaseMessage {
  type: WSMessageType;
  /** Millisecond Unix timestamp when message was sent by the service. */
  sentAt: number;
}

/** Server → Client: apply a hot-reload patch */
interface WSPatchMessage extends WSBaseMessage {
  type: 'patch';
  patchId: string;
  diffs: ComponentDiff[];
  /** Serialized bundle patch as a base64-encoded ES module string. */
  bundlePatch: string;
  /** SHA-256 of bundlePatch for integrity verification in iframe. */
  bundlePatchHash: string;
}

/** Client → Server: patch was applied successfully */
interface WSPatchAckMessage extends WSBaseMessage {
  type: 'patch_ack';
  patchId: string;
  /** Measured latency from WSPatchMessage.sentAt to patch-applied in iframe, in ms. */
  appliedLatencyMs: number;
}

/** Server → Client: discard queued patches and reload the full bundle */
interface WSFullReloadMessage extends WSBaseMessage {
  type: 'full_reload';
  reason: 'graph_divergence' | 'scene_switch' | 'explicit_reset' | 'error_recovery';
  newBundleUrl: string; // Signed CDN URL, valid for 60s
}

interface WSPingMessage extends WSBaseMessage { type: 'ping'; }
interface WSPongMessage extends WSBaseMessage { type: 'pong'; }

/** Server → Client: an error occurred in the preview service layer */
interface WSErrorMessage extends WSBaseMessage {
  type: 'error';
  code: PreviewErrorCode;
  message: string;
  patchId?: string; // Present if error relates to a specific patch
}

type PreviewErrorCode =
  | 'PATCH_INTEGRITY_FAILED'
  | 'BUNDLE_GENERATION_FAILED'
  | 'SESSION_EXPIRED'
  | 'QUEUE_OVERFLOW'
  | 'UNKNOWN';
```

### 4.4 postMessage Channel (Parent Frame ↔ Iframe)

```typescript
/** Parent → Iframe: apply a hot-reload patch */
interface IframePatchMessage {
  channel: 'preview';
  type: 'patch';
  patchId: string;
  diffs: ComponentDiff[];
  bundlePatch: string;
  bundlePatchHash: string;
}

/** Parent → Iframe: perform a full reload */
interface IframeFullReloadMessage {
  channel: 'preview';
  type: 'full_reload';
  bundleUrl: string;
}

/** Iframe → Parent: patch was applied */
interface IframePatchAckMessage {
  channel: 'preview';
  type: 'patch_ack';
  patchId: string;
  appliedAt: number;
}

/** Iframe → Parent: uncaught error in game script */
interface IframeErrorMessage {
  channel: 'preview';
  type: 'runtime_error';
  message: string;
  stack: string;
  source: string;
  lineno: number;
  colno: number;
  /** Source-mapped location if source maps available */
  mappedLocation?: {
    file: string;
    line: number;
    column: number;
  };
}

/** Iframe → Parent: game state snapshot (for debugging/persistence) */
interface IframeStateSnapshotMessage {
  channel: 'preview';
  type: 'state_snapshot';
  triggeredBy: 'pre_patch' | 'explicit_request';
  state: SerializedGameState;
}
```

---

## 5. In-Browser Bundle Generation

The esbuild WASM instance runs inside a dedicated Web Worker in the main frame (not inside the iframe). This prevents the bundle compilation from blocking the builder UI thread.

**Build pipeline:**
1. Builder emits `save` event with changed file contents.
2. Web Worker receives changed files and runs `esbuild.build()` with the following configuration:
   - `format: 'esm'`
   - `bundle: true`
   - `minify: false` (preview builds are unminified for debuggability)
   - `sourcemap: 'inline'`
   - `target: ['chrome114', 'firefox115', 'safari17']`
   - `external: ['phaser']` — Phaser is loaded as a module in the iframe's base bundle, not re-bundled on every change.
   - `logLevel: 'silent'`
3. esbuild WASM produces the ES module output in < 200ms for projects under 10,000 LOC.
4. If build errors occur, esbuild reports them in its structured error format; the builder surfaces these as code editor annotations, not as preview crashes.
5. The bundle patch (only the changed modules, as an ES module string) is base64-encoded and sent to the preview service.

**Bundle patch format:** A valid ES module that re-exports only the changed components. The iframe's module registry is updated by dynamic `import()` of a `data:` URL constructed from the base64-decoded patch. This avoids any filesystem access or server round-trip for module delivery.

---

## 6. State Persistence Across Hot-Reloads

Before applying any patch, the State Manager inside the iframe executes the following sequence:

1. **Snapshot**: Traverse the running Phaser scene and serialize all state into a `SerializedGameState` object.
2. **Persist**: Write the serialized state to `sessionStorage` under the key `preview:gameState:{projectId}:{sceneId}`.
3. **Apply patch**: The Patch Applicator applies the `ComponentDiff[]` to the running Phaser scene (see Section 4).
4. **Restore**: After Phaser emits `scene-ready` for any affected scenes, the State Manager reads from `sessionStorage` and applies the stored state back onto the patched scene.

```typescript
interface SerializedGameState {
  sceneId: string;
  timestamp: number;
  player: {
    x: number;
    y: number;
    velocityX: number;
    velocityY: number;
    facing: 'left' | 'right' | 'up' | 'down';
    health: number;
    inventory: string[];
  };
  sceneFlags: Record<string, boolean | number | string>;
  activeDialogue: string | null;
  physics: {
    bodies: Array<{ id: string; x: number; y: number; vx: number; vy: number }>;
  };
}
```

State restoration is **best-effort**: if a patched component no longer has a corresponding game object (e.g., a sprite was removed), the orphaned state for that object is discarded without error. If state restoration itself throws, the State Manager logs the error silently and proceeds with the patched state only (no double-crash scenario).

---

## 7. Error Handling and Recovery

### 7.1 Error Detection

The iframe registers a global `window.onerror` handler and a `window.addEventListener('unhandledrejection', ...)` handler at bootstrap time. These capture all uncaught synchronous exceptions and unhandled Promise rejections from game scripts.

```typescript
window.onerror = (message, source, lineno, colno, error) => {
  const errorMsg: IframeErrorMessage = {
    channel: 'preview',
    type: 'runtime_error',
    message: String(message),
    stack: error?.stack ?? '',
    source: source ?? '',
    lineno: lineno ?? 0,
    colno: colno ?? 0,
  };
  // Attempt source-map lookup via the inline sourcemap in the bundle
  trySourceMap(errorMsg).then(mapped => {
    parent.postMessage({ ...errorMsg, mappedLocation: mapped }, PARENT_ORIGIN);
  });
  return true; // Suppress default browser error logging
};
```

### 7.2 Error Overlay

When the parent frame receives a `runtime_error` postMessage, it renders an error overlay on top of the preview iframe. The overlay:

- Displays the error message in a styled, readable format.
- Shows the full stack trace with source-mapped file names, line numbers, and column numbers.
- Provides a **"Copy Stack Trace"** button.
- Provides a **"Reset Preview"** button that triggers a `WSFullReloadMessage` with `reason: 'error_recovery'`.
- Does not block access to the builder UI (overlay is positioned over the preview panel only).

### 7.3 Full Reset Flow

1. Parent sends `IframeFullReloadMessage` to iframe.
2. Iframe clears `sessionStorage` for the current session.
3. Iframe navigates to the new signed bundle URL (`window.location.replace(bundleUrl)`).
4. Fresh Phaser scene initializes from the current game graph state.
5. State Manager does **not** attempt to restore state after an error-recovery reload.

---

## 8. Signed URL Generation (Cloudflare Worker)

The Cloudflare Worker at `https://preview-sign.gamestudio.io` generates signed URLs for bundle delivery. The signing key is stored in Cloudflare's Secret Store (not in environment variables).

**Signing algorithm:** HMAC-SHA256  
**URL TTL:** 60 seconds  
**Signed parameters:** `projectId`, `bundleVersion`, `sessionId`, `expires` (Unix timestamp)

The signed URL format:
```
https://bundle-cdn.gamestudio.io/preview/{projectId}/{bundleVersion}/game.js
  ?sessionId={sessionId}
  &expires={unixTimestamp}
  &sig={hmacSig}
```

The CDN validates the signature and timestamp before serving the bundle. Requests with expired signatures receive `403 Forbidden`. Signed URLs are single-use: after the first successful fetch, the CDN invalidates the signature.

---

## 9. Performance Budget

| Operation | Target | Measurement Point |
|---|---|---|
| esbuild WASM warm bundle | < 200ms | Web Worker: build start → output ready |
| Signed URL generation (CF Worker) | < 30ms | HTTP round-trip from browser |
| WebSocket message delivery | < 20ms | Server send → client receive |
| postMessage relay | < 2ms | Parent frame → iframe |
| Patch application (Phaser) | < 150ms | Patch Applicator start → `scene-ready` |
| State snapshot (serialize) | < 30ms | State Manager: start → sessionStorage write |
| State restore | < 50ms | State Manager: read → Phaser objects updated |
| **Total hot-reload (p50)** | **< 300ms** | Save event → first frame with patch |
| **Total hot-reload (p95)** | **< 500ms** | Same |

---

*End of Architecture Document*
