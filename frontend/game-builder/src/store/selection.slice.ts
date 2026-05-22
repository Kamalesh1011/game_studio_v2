import { createSlice, PayloadAction } from '@reduxjs/toolkit';

export interface SelectionState {
  selectedIds: string[];
  anchorId: string | null;
  lastClickedId: string | null;
}

const initialState: SelectionState = {
  selectedIds: [],
  anchorId: null,
  lastClickedId: null,
};

export const selectionSlice = createSlice({
  name: 'selection',
  initialState,
  reducers: {
    setSelectedIds: (state, action: PayloadAction<string[]>) => {
      state.selectedIds = action.payload;
    },
    addToSelection: (state, action: PayloadAction<string>) => {
      if (!state.selectedIds.includes(action.payload)) {
        state.selectedIds.push(action.payload);
      }
    },
    removeFromSelection: (state, action: PayloadAction<string>) => {
      state.selectedIds = state.selectedIds.filter(id => id !== action.payload);
    },
    clearSelection: (state) => {
      state.selectedIds = [];
    },
    setAnchorId: (state, action: PayloadAction<string | null>) => {
      state.anchorId = action.payload;
    },
    setLastClickedId: (state, action: PayloadAction<string | null>) => {
      state.lastClickedId = action.payload;
    },
  },
});

export const {
  setSelectedIds,
  addToSelection,
  removeFromSelection,
  clearSelection,
  setAnchorId,
  setLastClickedId,
} = selectionSlice.actions;
export default selectionSlice.reducer;