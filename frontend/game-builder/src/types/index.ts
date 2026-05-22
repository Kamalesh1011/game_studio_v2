// Scene Component Types based on Builder Studio Architecture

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

export interface ComponentTransform {
  x: number;          // Canvas X position (pixels, origin top-left)
  y: number;          // Canvas Y position (pixels)
  width: number;      // Bounding box width in pixels (pre-scale)
  height: number;     // Bounding box height in pixels (pre-scale)
  rotation: number;   // Rotation in degrees (clockwise positive)
  scaleX: number;     // Horizontal scale factor (1.0 = no scale)
  scaleY: number;     // Vertical scale factor (1.0 = no scale)
}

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

export interface CollaboratorPresence {
  user_id: string;
  display_name: string;
  avatar_url: string;
  cursor: { x: number; y: number } | null;
  selected_component_id: string | null;
  color: string;                     // Assigned collaboration color
}

export interface BuilderStoreState {
  components: {
    byId: Record<string, SceneComponent>;
    allIds: string[];
  };
  scene: Scene | null;
  selection: {
    selectedIds: string[];
    anchorId: string | null;
    lastClickedId: string | null;
  };
  viewport: {
    pan: { x: number; y: number };
    zoom: number;
    gridEnabled: boolean;
    snapEnabled: boolean;
    snapInterval: number;
  };
  persistence: {
    isDirty: boolean;
    lastSavedAt: string | null;
    isSaving: boolean;
    saveError: string | null;
  };
  presence: {
    collaborators: CollaboratorPresence[];
  };
}