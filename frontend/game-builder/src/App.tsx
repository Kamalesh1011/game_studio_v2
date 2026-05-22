import React from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { RootState } from './store';
import { Toolbar } from './components/layout/Toolbar';
import { Sidebar } from './components/layout/Sidebar';
import { Canvas } from './components/canvas/Canvas';
import { PropertyInspector } from './components/inspector/PropertyInspector';
import { SceneTree } from './components/scene-tree/SceneTree';
import { AssetLibrary } from './components/assets/AssetLibrary';
import { CollaborationPanel } from './components/collaboration/CollaborationPanel';
import { StatusBar } from './components/layout/StatusBar';
import { CommandHistoryPanel } from './components/history/CommandHistoryPanel';

function App() {
  const { scene, persistence } = useSelector((state: RootState) => state.builder);

  return (
    <BrowserRouter>
      <div className="app-container">
        <Toolbar />
        <div className="app-main">
          <Sidebar>
            <SceneTree />
            <AssetLibrary />
            <CollaborationPanel />
          </Sidebar>

          <div className="app-content">
            <StatusBar scene={scene} persistence={persistence} />
            <div className="canvas-wrapper">
              <Canvas />
            </div>
          </div>

          <div className="app-sidebar-right">
            <PropertyInspector />
            <CommandHistoryPanel />
          </div>
        </div>
      </div>
    </BrowserRouter>
  );
}

export default App;