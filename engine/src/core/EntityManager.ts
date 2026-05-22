import { Entity } from '../ecs/Entity';
import { System } from '../ecs/System';

/**
 * EntityManager (or World) manages entities and systems.
 */
export class EntityManager {
  private entities: Map<string, Entity> = new Map();
  private systems: System[] = [];

  /**
   * Create a new entity and add it to the manager.
   * @returns {Entity} the created entity
   */
  createEntity(): Entity {
    const id = Math.random().toString(36).substr(2, 9);
    const entity = new Entity(id);
    this.entities.set(id, entity);
    return entity;
  }

  /**
   * Remove an entity by its ID.
   * @param {string} id
   */
  removeEntity(id: string) {
    this.entities.delete(id);
  }

  /**
   * Get an entity by its ID.
   * @param {string} id
   * @returns {Entity|null}
   */
  getEntity(id: string): Entity | null {
    return this.entities.get(id) || null;
  }

  /**
   * Add a system to the manager.
   * @param {System} system
   */
  addSystem(system: System) {
    this.systems.push(system);
  }

  /**
   * Update all systems.
   * @param {number} deltaTime
   */
  update(deltaTime: number) {
    for (const system of this.systems) {
      system.update(deltaTime);
    }
  }

  /**
   * Render all systems (if they have a render method).
   * @param {CanvasRenderingContext2D} ctx
   */
  render(ctx: CanvasRenderingContext2D) {
    for (const system of this.systems) {
      // If the system has a render method, call it.
      if (typeof (system as any).render === 'function') {
        (system as any).render(ctx);
      }
    }
  }

  /**
   * Get all entities.
   * @returns {Entity[]}
   */
  getAllEntities(): Entity[] {
    return Array.from(this.entities.values());
  }
}