import { configureStore, combineReducers } from '@reduxjs/toolkit';
import { componentsReducer } from './components.slice';
import { sceneReducer } from './scene.slice';
import { selectionReducer } from './selection.slice';
import { viewportReducer } from './viewport.slice';
import { persistenceReducer } from './persistence.slice';
import { presenceReducer } from './presence.slice';
import {
  persistStore,
  persistReducer,
  FLUSH,
  REHYDRATE,
  PAUSE,
  PERSIST,
  PURGE,
  REGISTER,
} from 'redux-persist';
import storage from 'redux-persist/lib/storage';

// Combine reducers
const rootReducer = combineReducers({
  components: componentsReducer,
  scene: sceneReducer,
  selection: selectionReducer,
  viewport: viewportReducer,
  persistence: persistenceReducer,
  presence: presenceReducer,
});

// Persist configuration
const persistConfig = {
  key: 'builder-state',
  storage,
  whitelist: ['components', 'scene', 'persistence'], // Only persist what's needed
};

const persistedReducer = persistReducer(persistConfig, rootReducer);

// Create store
export const store = configureStore({
  reducer: persistedReducer,
  middleware: (getDefaultMiddleware) =>
    getDefaultMiddleware({
      serializableCheck: {
        ignoredActions: [FLUSH, REHYDRATE, PAUSE, PERSIST, PURGE, REGISTER],
      },
    }),
  devTools: process.env.NODE_ENV !== 'production',
});

// Create persistor
export const persistor = persistStore(store);

// Types
export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;