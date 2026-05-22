import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import { Scene } from '../../types';

export interface SceneState {
  scene: Scene | null;
}

const initialState: SceneState = {
  scene: null,
};

export const sceneSlice = createSlice({
  name: 'scene',
  initialState,
  reducers: {
    setScene: (state, action: PayloadAction<Scene | null>) => {
      state.scene = action.payload;
    },
    updateScene: (state, action: PayloadAction<Partial<Scene>>) => {
      if (state.scene) {
        Object.assign(state.scene, action.payload, {
          updated_at: new Date().toISOString(),
        });
      }
    },
    clearScene: (state) => {
      state.scene = null;
    },
  },
});

export const { setScene, updateScene, clearScene } = sceneSlice.actions;
export default sceneSlice.reducer;