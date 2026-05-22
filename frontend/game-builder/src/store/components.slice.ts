import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import { SceneComponent, ComponentTransform, ComponentType } from '../../types';

export interface ComponentsState {
  byId: Record<string, SceneComponent>;
  allIds: string[];
}

const initialState: ComponentsState = {
  byId: {},
  allIds: [],
};

export const componentsSlice = createSlice({
  name: 'components',
  initialState,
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
    batchUpdateComponents: (state, action: PayloadAction<{ updates: Partial<SceneComponent>[] }>) => {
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

export const {
  addComponent,
  removeComponent,
  updateComponent,
  batchUpdateComponents,
  setComponentParent,
} = componentsSlice.actions;

export default componentsSlice.reducer;