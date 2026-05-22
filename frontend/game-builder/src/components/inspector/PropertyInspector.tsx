import React from 'react';
import { useSelector } from 'react-redux';
import { RootState } from '../../store';
import { SceneComponent, ComponentType } from '../../types';
import { useForm } from 'react-hook-form';

// Component schemas based on the architecture documentation
const SpriteSchema = {
  type: 'object',
  title: 'Sprite',
  properties: {
    asset_id: { type: 'string', title: 'Asset' },
    tint: { type: 'string', title: 'Tint Color', default: '#ffffff' },
    alpha: { type: 'number', title: 'Opacity', minimum: 0, maximum: 1, default: 1 },
    anchor_x: { type: 'number', title: 'Anchor X', minimum: 0, maximum: 1, default: 0.5 },
    anchor_y: { type: 'number', title: 'Anchor Y', minimum: 0, maximum: 1, default: 0.5 },
    flip_x: { type: 'boolean', title: 'Flip Horizontal', default: false },
    flip_y: { type: 'boolean', title: 'Flip Vertical', default: false },
  },
  required: ['asset_id'],
};

const TextSchema = {
  type: 'object',
  title: 'Text',
  properties: {
    text: { type: 'string', title: 'Text Content' },
    color: { type: 'string', title: 'Text Color', default: '#000000' },
    fontSize: { type: 'number', title: 'Font Size', minimum: 8, maximum: 100, default: 16 },
    align: {
      type: 'string',
      title: 'Alignment',
      enum: ['left', 'center', 'right'],
      default: 'left'
    },
  },
  required: ['text'],
};

const ShapeSchema = {
  type: 'object',
  title: 'Shape',
  properties: {
    color: { type: 'string', title: 'Fill Color', default: '#ff0000' },
    alpha: { type: 'number', title: 'Opacity', minimum: 0, maximum: 1, default: 1 },
  },
  required: ['color'],
};

const schemas: Record<ComponentType, any> = {
  sprite: SpriteSchema,
  text: TextSchema,
  shape: ShapeSchema,
  group: { type: 'object', properties: {} },
  audio_trigger: { type: 'object', properties: {} },
  collision_zone: { type: 'object', properties: {} },
  ui_button: { type: 'object', properties: {} },
  ui_panel: { type: 'object', properties: {} },
  particle_emitter: { type: 'object', properties: {} },
};

export const PropertyInspector: React.FC = () => {
  const { selection, components } = useSelector((state: RootState) => state.builder);
  const selectedId = selection.anchorId || selection.selectedIds[0];
  const selectedComponent = selectedId ? components.byId[selectedId] : null;
  const schema = selectedComponent ? schemas[selectedComponent.type] : null;

  // In a real implementation, we would use react-hook-form with the schema
  // For now, we'll create a simple inspector

  return (
    <div className="property-inspector">
      <div className="inspector-header">
        <h3>Properties</h3>
      </div>

      {!selectedComponent ? (
        <div className="inspector-empty">Select a component to edit properties</div>
      ) : (
        <div className="inspector-content">
          <div className="inspector-section">
            <h4>{selectedComponent.name} ({selectedComponent.type})</h4>

            {/* Basic Properties */}
            <div className="property-group">
              <label>Name:</label>
              <input
                type="text"
                value={selectedComponent.name || ''}
                onChange={(e) => {
                  // In real app, this would dispatch an update command
                  console.log('Name changed:', e.target.value);
                }}
              />
            </div>

            {/* Type-specific properties */}
            {selectedComponent.type === 'sprite' && (
              <div className="property-group">
                <label>Tint Color:</label>
                <input
                  type="color"
                  value={selectedComponent.properties.tint || '#ffffff'}
                  onChange={(e) => {
                    console.log('Tint changed:', e.target.value);
                  }}
                />
              </div>
            )}

            {selectedComponent.type === 'text' && (
              <>
                <div className="property-group">
                  <label>Text:</label>
                  <input
                    type="text"
                    value={selectedComponent.properties.text || ''}
                    onChange={(e) => {
                      console.log('Text changed:', e.target.value);
                    }}
                  />
                </div>
                <div className="property-group">
                  <label>Color:</label>
                  <input
                    type="color"
                    value={selectedComponent.properties.color || '#000000'}
                    onChange={(e) => {
                      console.log('Text color changed:', e.target.value);
                    }}
                  />
                </div>
              </>
            )}

            {selectedComponent.type === 'shape' && (
              <div className="property-group">
                <label>Fill Color:</label>
                <input
                  type="color"
                  value={selectedComponent.properties.color || '#ff0000'}
                  onChange={(e) => {
                    console.log('Shape color changed:', e.target.value);
                  }}
                />
              </div>
            )}
          </div>

          {/* Transform Section */}
          <div className="inspector-section">
            <h4>Transform</h4>
            <div className="property-group">
              <label>X:</label>
              <input
                type="number"
                value={selectedComponent.transform.x}
                onChange={(e) => {
                  console.log('X changed:', e.target.value);
                }}
              />
            </div>
            <div className="property-group">
              <label>Y:</label>
              <input
                type="number"
                value={selectedComponent.transform.y}
                onChange={(e) => {
                  console.log('Y changed:', e.target.value);
                }}
              />
            </div>
            <div className="property-group">
              <label>Width:</label>
              <input
                type="number"
                value={selectedComponent.transform.width}
                min={1}
                onChange={(e) => {
                  console.log('Width changed:', e.target.value);
                }}
              />
            </div>
            <div className="property-group">
              <label>Height:</label>
              <input
                type="number"
                value={selectedComponent.transform.height}
                min={1}
                onChange={(e) => {
                  console.log('Height changed:', e.target.value);
                }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};