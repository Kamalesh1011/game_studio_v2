# Builder Studio — Technical Architecture

**Document Version:** 1.0.0  
**Status:** Approved  
**Owner:** Builder Platform Tech Lead  
**Last Updated:** 2026-05-20  

---

## Overview

The Builder Studio is a browser-native visual game editor. Its architecture is designed around three inviolable principles:

1. **Redux store is the single source of truth.** Canvas display objects are ephemeral representations derived from — not owners of — scene state.
2. **Every user action is a Command.** Undo/redo is first-class; any operation that modifies scene state must be wrapped in a Command object.
3. **Real-time collaboration is structural, not bolted on.** Yjs CRDT operates on the same normalized data model as Redux, not as a separate sync layer.

---

## System Architecture Diagram

```mermaid
graph TB
    subgraph Browser["Browser Client"]
        subgraph UI["React 18 UI Layer"]
            Palette["Component Palette\n(@dnd-kit/core)"]
            SceneTree["Scene Tree Panel\n(recursive React)"]
            Inspector["Property Inspector\n(React Hook Form)"]
            Toolbar["Toolbar / Menus"]
        end

        subgraph StateLayer["State Management"]
            Redux["Redux Store\n(RTK Slices)"]
            CmdHistory["CommandHistory\n(undo/redo stacks)"]
            Zustand["Zustand\n(ephemeral UI state)"]
        end

        subgraph CanvasEngine["Canvas Engine"]
            PixiApp["PixiJS Application\n(WebGL renderer)"]
            DisplayTree["Display Object Tree\n(ephemeral)"]
            HitTest["Hit Testing\n(pointer events)"]
        end

        subgraph CollabLayer["Collaboration"]
            YjsDoc["Yjs Y.Doc\n(CRDT)"]
            YWebSocket["y-websocket provider"]
            YReduxBridge["Yjs ↔ Redux Bridge"]
        end
    end

    subgraph Backend["Platform Backend"]
        ProjectAPI["Project API\n(/v1/projects)"]
        SnapshotStore["Snapshot Store\n(Postgres + S3)"]
        CollabServer["Collaboration Server\n(y-websocket)"]
    end

    Palette -->|"DragEnd event"| CmdHistory
    SceneTree -->|"Select / Re-parent"| CmdHistory
    Inspector -->|"Form change (debounced 200ms)"| CmdHistory
    Toolbar -->|"Undo/Redo Ctrl+Z/Y"| CmdHistory

    CmdHistory -->|"command.execute()"| Redux
    CmdHistory -->|"command.undo()"| Redux

    Redux -->|"Store subscription"| PixiApp
    Redux -->|"Selector updates"| UI

    PixiApp --> DisplayTree
    HitTest -->|"Click → select component"| Redux

    Redux -->|"State changes"| YReduxBridge
    YReduxBridge --> YjsDoc
    YjsDoc --> YWebSocket
    YWebSocket -->|"WebSocket"| CollabServer

    Redux -->|"Ctrl+S / auto-save"| ProjectAPI
    ProjectAPI --> SnapshotStore
```

---

## Core Data Model

### Component Entity (TypeScript)

```typescript
/**
 * The canonical representation of a scene component.
 * All fields are persisted; `children` is denormalized for tree traversal performance.
 */
export interface ComponentTransform {
  x: number;          // Canvas X position (pixels, origin top-left)
  y: number;          // Canvas Y position (pixels)
  width: number;      // Bounding box width in pixels (pre-scale)
  height: number;     // Bounding box height in pixels (pre-scale)
  rotation: number;   // Rotation in degrees (clockwise positive)
  scaleX: number;     // Horizontal scale factor (1.0 = no scale)
  scaleY: number;     // Vertical scale factor (1.0 = no scale)
}

export type ComponentType =
  | 'sprite'
  | 'text'
  | 'shape'
  | 'group'
  | 'audio_trigger'
  | 'collision_zone'
  | 'ui_button'
  | 'ui_panel'
  | 'particle_emitter';

export interface SceneComponent {
  id: string;                        // UUID v4, immutable after creation
  type: ComponentType;               // Determines schema for `properties`
  name: string;                      // User-facing label (editable)
  transform: ComponentTransform;
  properties: Record<string, unknown>; // JSONB — validated against component type schema
  parent_id: string | null;          // null = root-level component
  children: string[];                // Ordered array of child component IDs
  z_index: number;                   // Render order within parent (ascending = front)
  visible: boolean;
  locked: boolean;                   // Locked components cannot be selected on canvas
  created_at: string;                // ISO 8601 timestamp
  updated_at: string;                // ISO 8601 timestamp
}
```

### Scene Entity

```typescript
export interface Scene {
  id: string;
  project_id: string;
  name: string;
  width: number;                     // Scene canvas width in pixels
  height: number;                    // Scene canvas height in pixels
  background_color: string;          // CSS hex color
  root_component_ids: string[];      // Ordered top-level component IDs
  created_at: string;
  updated_at: string;
}
```

### Redux Store Shape

```typescript
export interface BuilderStoreState {
  // Normalized component entities
  components: {
    byId: Record<string, SceneComponent>;
    allIds: string[];
  };

  // Active scene metadata
  scene: Scene | null;

  // Selection state
  selection: {
    selectedIds: string[];           // Multi-select support
    anchorId: string | null;         // Primary selection for inspector
    lastClickedId: string | null;
  };

  // Canvas viewport state (not persisted)
  viewport: {
    pan: { x: number; y: number };
    zoom: number;                    // Scale factor (0.1 – 10.0)
    gridEnabled: boolean;
    snapEnabled: boolean;
    snapInterval: number;            // Pixels between snap points
  };

  // Collaboration presence
  presence: {
    collaborators: CollaboratorPresence[];
  };

  // Persistence status
  persistence: {
    isDirty: boolean;
    lastSavedAt: string | null;
    isSaving: boolean;
    saveError: string | null;
  };
}

export interface CollaboratorPresence {
  user_id: string;
  display_name: string;
  avatar_url: string;
  cursor: { x: number; y: number } | null;
  selected_component_id: string | null;
  color: string;                     // Assigned collaboration color
}
```

### Redux Slice Definitions

```typescript
// components.slice.ts
import { createSlice, PayloadAction } from '@reduxjs/toolkit';

interface BatchUpdatePayload {
  updates: Partial<SceneComponent>[];
}

export const componentsSlice = createSlice({
  name: 'components',
  initialState: { byId: {}, allIds: [] } as BuilderStoreState['components'],
  reducers: {
    addComponent: (state, action: PayloadAction<SceneComponent>) => {
      state.byId[action.payload.id] = action.payload;
      state.allIds.push(action.payload.id);
    },
    removeComponent: (state, action: PayloadAction<string>) => {
      delete state.byId[action.payload];
      state.allIds = state.allIds.filter(id => id !== action.payload);
    },
    updateComponent: (state, action: PayloadAction<{ id: string; changes: Partial<SceneComponent> }>) => {
      if (state.byId[action.payload.id]) {
        Object.assign(state.byId[action.payload.id], action.payload.changes, {
          updated_at: new Date().toISOString(),
        });
      }
    },
    batchUpdateComponents: (state, action: PayloadAction<BatchUpdatePayload>) => {
      const ts = new Date().toISOString();
      for (const update of action.payload.updates) {
        if (update.id && state.byId[update.id]) {
          Object.assign(state.byId[update.id], update, { updated_at: ts });
        }
      }
    },
    setComponentParent: (state, action: PayloadAction<{ id: string; newParentId: string | null; insertIndex: number }>) => {
      const { id, newParentId, insertIndex } = action.payload;
      const component = state.byId[id];
      if (!component) return;

      // Remove from old parent
      if (component.parent_id && state.byId[component.parent_id]) {
        state.byId[component.parent_id].children = state.byId[component.parent_id].children.filter(c => c !== id);
      }

      // Add to new parent
      component.parent_id = newParentId;
      if (newParentId && state.byId[newParentId]) {
        state.byId[newParentId].children.splice(insertIndex, 0, id);
      }
    },
  },
});
```

---

## Undo / Redo System

### Command Pattern Interface

```typescript
export interface Command {
  /** Unique identifier for this command instance */
  id: string;

  /** Human-readable description shown in history panel ("Move sprite to (120, 340)") */
  description: string;

  /** Timestamp when the command was executed */
  executedAt: string;

  /**
   * Apply the command's effect to the Redux store.
   * Must be idempotent when called immediately after construction.
   */
  execute(dispatch: AppDispatch, getState: () => BuilderStoreState): void;

  /**
   * Revert the command's effect exactly.
   * Must restore state to before execute() was called.
   */
  undo(dispatch: AppDispatch, getState: () => BuilderStoreState): void;
}
```

### CommandHistory Class

```typescript
const MAX_UNDO_STACK_SIZE = 200;

export class CommandHistory {
  private undoStack: Command[] = [];
  private redoStack: Command[] = [];
  private dispatch: AppDispatch;
  private getState: () => BuilderStoreState;

  constructor(dispatch: AppDispatch, getState: () => BuilderStoreState) {
    this.dispatch = dispatch;
    this.getState = getState;
  }

  execute(command: Command): void {
    command.execute(this.dispatch, this.getState);

    this.undoStack.push(command);
    if (this.undoStack.length > MAX_UNDO_STACK_SIZE) {
      this.undoStack.shift(); // Evict oldest — O(n) acceptable at 200 items
    }

    // New command always clears redo history
    this.redoStack = [];
  }

  undo(): Command | null {
    const command = this.undoStack.pop();
    if (!command) return null;

    command.undo(this.dispatch, this.getState);
    this.redoStack.push(command);
    return command;
  }

  redo(): Command | null {
    const command = this.redoStack.pop();
    if (!command) return null;

    command.execute(this.dispatch, this.getState);
    this.undoStack.push(command);
    return command;
  }

  canUndo(): boolean { return this.undoStack.length > 0; }
  canRedo(): boolean { return this.redoStack.length > 0; }
  getUndoDescription(): string | null { return this.undoStack.at(-1)?.description ?? null; }
  getRedoDescription(): string | null { return this.redoStack.at(-1)?.description ?? null; }
  clear(): void { this.undoStack = []; this.redoStack = []; }
}
```

### Example Command Implementation

```typescript
export class MoveComponentCommand implements Command {
  id = crypto.randomUUID();
  executedAt = new Date().toISOString();
  description: string;

  constructor(
    private componentId: string,
    private previousTransform: ComponentTransform,
    private nextTransform: ComponentTransform,
  ) {
    this.description = `Move "${componentId}" to (${Math.round(nextTransform.x)}, ${Math.round(nextTransform.y)})`;
  }

  execute(dispatch: AppDispatch): void {
    dispatch(componentsSlice.actions.updateComponent({
      id: this.componentId,
      changes: { transform: this.nextTransform },
    }));
  }

  undo(dispatch: AppDispatch): void {
    dispatch(componentsSlice.actions.updateComponent({
      id: this.componentId,
      changes: { transform: this.previousTransform },
    }));
  }
}
```

---

## PixiJS Canvas Engine

The PixiJS Application is initialized once on canvas mount and maintains a one-to-one mapping of Redux `SceneComponent` → PixiJS `DisplayObject`. This mapping is maintained by `CanvasRenderer`, a non-React class that subscribes to the Redux store:

```typescript
export class CanvasRenderer {
  private app: PIXI.Application;
  private displayObjects: Map<string, PIXI.DisplayObject> = new Map();
  private unsubscribe: () => void;

  constructor(canvas: HTMLCanvasElement, store: AppStore) {
    this.app = new PIXI.Application({
      view: canvas,
      backgroundColor: 0xf0f0f0,
      antialias: true,
      resolution: window.devicePixelRatio ?? 1,
      autoDensity: true,
    });

    this.unsubscribe = store.subscribe(() => {
      this.sync(store.getState().components.byId);
    });
  }

  private sync(components: Record<string, SceneComponent>): void {
    // Add/update display objects
    for (const [id, component] of Object.entries(components)) {
      if (!this.displayObjects.has(id)) {
        this.createDisplayObject(component);
      } else {
        this.updateDisplayObject(id, component);
      }
    }

    // Remove deleted display objects
    for (const id of this.displayObjects.keys()) {
      if (!components[id]) {
        this.app.stage.removeChild(this.displayObjects.get(id)!);
        this.displayObjects.delete(id);
      }
    }
  }

  destroy(): void {
    this.unsubscribe();
    this.app.destroy(true);
  }
}
```

---

## Property Inspector

The Property Inspector renders a dynamic form based on the selected component's type. Each component type is described by a JSON Schema document. The `buildFormFromSchema` function converts JSON Schema → React Hook Form field registration:

```typescript
// Example: Sprite component schema
export const SpriteSchema: ComponentPropertySchema = {
  type: 'object',
  title: 'Sprite',
  properties: {
    asset_id: { type: 'string', title: 'Asset', 'ui:widget': 'asset_picker' },
    tint: { type: 'string', title: 'Tint Color', 'ui:widget': 'color_picker', default: '#ffffff' },
    alpha: { type: 'number', title: 'Opacity', minimum: 0, maximum: 1, default: 1 },
    anchor_x: { type: 'number', title: 'Anchor X', minimum: 0, maximum: 1, default: 0.5 },
    anchor_y: { type: 'number', title: 'Anchor Y', minimum: 0, maximum: 1, default: 0.5 },
    flip_x: { type: 'boolean', title: 'Flip Horizontal', default: false },
    flip_y: { type: 'boolean', title: 'Flip Vertical', default: false },
  },
  required: ['asset_id'],
};
```

---

## API Endpoints

### POST /v1/projects

**Create a new project.**

```
Request:
POST /v1/projects
Authorization: Bearer {token}
Content-Type: application/json

{
  "name": "My First Game",
  "template_id": "blank" | "<template-uuid>"
}

Response 201:
{
  "id": "proj_01HZ...",
  "name": "My First Game",
  "owner_id": "usr_...",
  "created_at": "2026-05-20T12:00:00Z",
  "updated_at": "2026-05-20T12:00:00Z",
  "default_scene_id": "scn_...",
  "collaboration_token": "collab_..."
}
```

### GET /v1/projects/{id}

**Load a full project including scene and all components.**

```
Response 200:
{
  "id": "proj_01HZ...",
  "name": "My First Game",
  "scene": {
    "id": "scn_...",
    "width": 1280,
    "height": 720,
    "background_color": "#1a1a2e",
    "root_component_ids": ["cmp_aaa", "cmp_bbb"]
  },
  "components": [
    {
      "id": "cmp_aaa",
      "type": "sprite",
      "name": "Player",
      "transform": { "x": 100, "y": 200, "width": 64, "height": 64, "rotation": 0, "scaleX": 1, "scaleY": 1 },
      "properties": { "asset_id": "ast_...", "tint": "#ffffff", "alpha": 1 },
      "parent_id": null,
      "children": [],
      "z_index": 0,
      "visible": true,
      "locked": false,
      "created_at": "2026-05-20T12:00:01Z",
      "updated_at": "2026-05-20T12:00:01Z"
    }
  ]
}
```

### PATCH /v1/projects/{id}/components

**Batch update components (used by auto-save and collaborative sync).**

```
Request:
PATCH /v1/projects/proj_01HZ.../components
Content-Type: application/json

{
  "updates": [
    {
      "id": "cmp_aaa",
      "transform": { "x": 150, "y": 200, "width": 64, "height": 64, "rotation": 0, "scaleX": 1, "scaleY": 1 }
    }
  ],
  "yjs_clock": 42
}

Response 200:
{
  "updated": ["cmp_aaa"],
  "conflicts": [],
  "server_clock": 43
}
```

### POST /v1/projects/{id}/snapshots

**Save a named checkpoint of the current project state.**

```
Request:
POST /v1/projects/proj_01HZ.../snapshots
Content-Type: application/json

{
  "label": "Before adding enemy AI",
  "scene_data": { /* full scene + components payload */ }
}

Response 201:
{
  "snapshot_id": "snap_...",
  "created_at": "2026-05-20T12:30:00Z",
  "label": "Before adding enemy AI",
  "size_bytes": 18432
}
```

---

## Canvas-to-Redux Data Flow

The canonical data flow is strictly unidirectional:

1. **User Action** (drag, click, form input) → 
2. **Command created** (with previous + next state captured) → 
3. **CommandHistory.execute(command)** → 
4. **command.execute() dispatches Redux action** → 
5. **Redux store updated** → 
6. **CanvasRenderer subscription fires** → 
7. **PixiJS DisplayObjects updated** →
8. **WebGL frame renders** (next animation frame)

PixiJS **never** writes back to Redux. The only exception is pointer event handling on the canvas (click to select, drag to move), which goes through the Command system before touching Redux.

---

## Security Considerations

- All API endpoints require a valid JWT in the `Authorization` header.
- Project data is scoped by `owner_id`; collaborators must be explicitly added.
- The collaboration WebSocket validates the `collaboration_token` on connect; expired tokens (TTL: 24h) require re-authentication.
- Scene data is sanitized on the backend before storage — `properties` JSONB is validated against the component type's schema. Unknown keys are rejected (HTTP 422).
- Canvas rendering uses PixiJS's built-in asset loader, which enforces CORS for external asset URLs.
