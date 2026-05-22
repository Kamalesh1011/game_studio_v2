import React from 'react';
import { useDispatch } from 'react-redux';
import { AppDispatch } from '../../store';
import { addComponent } from '../../store/components.slice';

export const Toolbar: React.FC = () => {
  const dispatch = useDispatch<AppDispatch>();

  const handleAddSprite = () => {
    const newSprite: any = {
      id: crypto.randomUUID(),
      type: 'sprite',
      name: 'New Sprite',
      transform: {
        x: 100,
        y: 100,
        width: 64,
        height: 64,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
      },
      properties: {
        asset_id: '',
        tint: '#ffffff',
        alpha: 1,
        anchor_x: 0.5,
        anchor_y: 0.5,
        flip_x: false,
        flip_y: false,
      },
      parent_id: null,
      children: [],
      z_index: 0,
      visible: true,
      locked: false,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    dispatch(addComponent(newSprite));
  };

  const handleAddText = () => {
    const newText: any = {
      id: crypto.randomUUID(),
      type: 'text',
      name: 'New Text',
      transform: {
        x: 100,
        y: 100,
        width: 200,
        height: 50,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
      },
      properties: {
        text: 'Hello World',
        color: '#000000',
        fontSize: 24,
        align: 'center' as const,
      },
      parent_id: null,
      children: [],
      z_index: 0,
      visible: true,
      locked: false,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    dispatch(addComponent(newText));
  };

  return (
    <div className="toolbar">
      <div className="toolbar-group">
        <button onClick={handleAddSprite} className="toolbar-btn">
          Sprite
        </button>
        <button onClick={handleAddText} className="toolbar-btn">
          Text
        </button>
      </div>
      <div className="toolbar-group">
        <button className="toolbar-btn" onClick={() => {
          // Undo functionality would go here
          console.log('Undo');
        }}>
          Undo (Ctrl+Z)
        </button>
        <button className="toolbar-btn" onClick={() => {
          // Redo functionality would go here
          console.log('Redo');
        }}>
          Redo (Ctrl+Y)
        </button>
      </div>
    </div>
  );
};