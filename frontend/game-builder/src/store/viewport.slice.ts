import { createSlice, PayloadAction } from '@reduxjs/toolkit';

export interface ViewportState {
  pan: { x: number; y: number };
  zoom: number;
  gridEnabled: boolean;
  snapEnabled: boolean;
  snapInterval: number;
}

const initialState: ViewportState = {
  pan: { x: 0, y: 0 },
  zoom: 1.0,
  gridEnabled: true,
  snapEnabled: true,
  snapInterval: 10,
};

export const viewportSlice = createSlice({
  name: 'viewport',
  initialState,
  reducers: {
    setPan: (state, action: PayloadAction<{ x: number; y: number }>) => {
      state.pan = action.payload;
    },
    setZoom: (state, action: PayloadAction<number>) => {
      state.zoom = action.payload;
    },
    toggleGrid: (state) => {
      state.gridEnabled = !state.gridEnabled;
    },
    toggleSnap: (state) => {
      state.snapEnabled = !state.snapEnabled;
    },
    setSnapInterval: (state, action: PayloadAction<number>) => {
      state.snapInterval = action.payload;
    },
    resetViewport: (state) => {
      state.pan = { x: 0, y: 0 };
      state.zoom = 1.0;
    },
  },
});

export const {
  setPan,
  setZoom,
  toggleGrid,
  toggleSnap,
  setSnapInterval,
  resetViewport,
} = viewportSlice.actions;
export default viewportSlice.reducer;