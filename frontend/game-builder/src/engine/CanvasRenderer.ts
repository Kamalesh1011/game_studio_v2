import * as PIXI from 'pixi.js';
import { SceneComponent } from '../types';

export class CanvasRenderer {
  private app: PIXI.Application;
  private displayObjects: Map<string, PIXI.DisplayObject> = new Map();
  private unsubscribe: () => void;

  constructor(
    canvas: HTMLCanvasElement,
    store: {
      getState: () => {
        components: {
          byId: Record<string, SceneComponent>;
          allIds: string[];
        };
        scene: any;
      };
      dispatch: (action: any) => void;
    }
  ) {
    this.app = new PIXI.Application({
      view: canvas,
      backgroundColor: 0xf0f0f0,
      antialias: true,
      resolution: window.devicePixelRatio ?? 1,
      autoDensity: true,
    });

    this.unsubscribe = store.getState; // Simplified - in real implementation would subscribe to store changes
  }

  private sync(components: Record<string, SceneComponent>): void {
    // Add/update display objects
    for (const [id, component] of Object.entries(components)) {
      if (!this.displayObjects.has(id)) {
        this.createDisplayObject(component);
      } else {
        this.updateDisplayObject(id, component);
      }
    }

    // Remove deleted display objects
    for (const id of this.displayObjects.keys()) {
      if (!components[id]) {
        this.app.stage.removeChild(this.displayObjects.get(id)!);
        this.displayObjects.delete(id);
      }
    }
  }

  private createDisplayObject(component: SceneComponent): PIXI.DisplayObject {
    let displayObject: PIXI.DisplayObject;

    switch (component.type) {
      case 'sprite':
        displayObject = this.createSprite(component);
        break;
      case 'text':
        displayObject = this.createText(component);
        break;
      case 'shape':
        displayObject = this.createShape(component);
        break;
      case 'group':
        displayObject = new PIXI.Container();
        break;
      default:
        displayObject = new PIXI.Container();
    }

    this.applyTransform(displayObject, component.transform);
    displayObject.visible = component.visible;
    this.displayObjects.set(component.id, displayObject);
    this.app.stage.addChild(displayObject);

    return displayObject;
  }

  private updateDisplayObject(id: string, component: SceneComponent): void {
    const displayObject = this.displayObjects.get(id);
    if (!displayObject) return;

    this.applyTransform(displayObject, component.transform);
    displayObject.visible = component.visible;

    // Update type-specific properties
    switch (component.type) {
      case 'sprite':
        this.updateSprite(displayObject as PIXI.Sprite, component);
        break;
      case 'text':
        this.updateText(displayObject as PIXI.Text, component);
        break;
      case 'shape':
        this.updateShape(displayObject as PIXI.Graphics, component);
        break;
    }
  }

  private applyTransform(displayObject: PIXI.DisplayObject, transform: ComponentTransform): void {
    displayObject.position.set(transform.x, transform.y);
    displayObject.rotation = (transform.rotation * Math.PI) / 180; // Convert degrees to radians
    displayObject.scale.set(transform.scaleX, transform.scaleY);
  }

  private createSprite(component: SceneComponent): PIXI.Sprite {
    // In a real implementation, this would load the actual asset
    // For now, we'll create a placeholder rectangle
    const graphics = new PIXI.Graphics();
    graphics.beginFill(0x00ff00);
    graphics.drawRect(0, 0, component.transform.width, component.transform.height);
    graphics.endFill();

    const sprite = PIXI.Sprite.from(graphics.generateCanvasTexture());
    sprite.tint = component.properties?.tint ? parseInt(component.properties.tint.replace('#', '0x'), 16) : 0xffffff;
    sprite.alpha = component.properties?.alpha ?? 1;

    return sprite;
  }

  private updateSprite(sprite: PIXI.Sprite, component: SceneComponent): void {
    sprite.tint = component.properties?.tint ? parseInt(component.properties.tint.replace('#', '0x'), 16) : 0xffffff;
    sprite.alpha = component.properties?.alpha ?? 1;

    // Update size if changed
    if (sprite.width !== component.transform.width || sprite.height !== component.transform.height) {
      sprite.width = component.transform.width;
      sprite.height = component.transform.height;
    }
  }

  private createText(component: SceneComponent): PIXI.Text {
    const text = new PIXI.Text({
      text: component.name,
      style: {
        fontFamily: 'Arial',
        fontSize: 16,
        fill: component.properties?.color ? component.properties.color : '#000000',
        align: 'center',
      }
    });

    // Set initial size based on transform
    text.width = component.transform.width;
    text.height = component.transform.height;

    return text;
  }

  private updateText(text: PIXI.Text, component: SceneComponent): void {
    text.text = component.name;
    text.style.fill = component.properties?.color ? component.properties.color : '#000000';
  }

  private createShape(component: SceneComponent): PIXI.Graphics {
    const graphics = new PIXI.Graphics();

    // Set color from properties or default
    const color = component.properties?.color ? parseInt(component.properties.color.replace('#', '0x'), 16) : 0xff0000;
    const alpha = component.properties?.alpha ?? 1;

    graphics.beginFill(color, alpha);

    // Simple rectangle shape for now
    graphics.drawRect(0, 0, component.transform.width, component.transform.height);
    graphics.endFill();

    return graphics;
  }

  private updateShape(graphics: PIXI.Graphics, component: SceneComponent): void {
    graphics.clear();

    const color = component.properties?.color ? parseInt(component.properties.color.replace('#', '0x'), 16) : 0xff0000;
    const alpha = component.properties?.alpha ?? 1;

    graphics.beginFill(color, alpha);
    graphics.drawRect(0, 0, component.transform.width, component.transform.height);
    graphics.endFill();
  }

  destroy(): void {
    this.unsubscribe();
    this.app.destroy(true);
  }
}