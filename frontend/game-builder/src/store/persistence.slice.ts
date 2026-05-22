import { createSlice, PayloadAction } from '@reduxjs/toolkit';

export interface PersistenceState {
  isDirty: boolean;
  lastSavedAt: string | null;
  isSaving: boolean;
  saveError: string | null;
}

const initialState: PersistenceState = {
  isDirty: false,
  lastSavedAt: null,
  isSaving: false,
  saveError: null,
};

export const persistenceSlice = createSlice({
  name: 'persistence',
  initialState,
  reducers: {
    setIsDirty: (state, action: PayloadAction<boolean>) => {
      state.isDirty = action.payload;
    },
    setLastSavedAt: (state, action: PayloadAction<string | null>) => {
      state.lastSavedAt = action.payload;
    },
    setIsSaving: (state, action: PayloadAction<boolean>) => {
      state.isSaving = action.payload;
    },
    setSaveError: (state, action: PayloadAction<string | null>) => {
      state.saveError = action.payload;
    },
    resetSaveError: (state) => {
      state.saveError = null;
    },
  },
});

export const {
  setIsDirty,
  setLastSavedAt,
  setIsSaving,
  setSaveError,
  resetSaveError,
} = persistenceSlice.actions;
export default persistenceSlice.reducer;