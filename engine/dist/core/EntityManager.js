import { Entity } from '../ecs/Entity';
/**
 * EntityManager (or World) manages entities and systems.
 */
export class EntityManager {
    constructor() {
        this.entities = new Map();
        this.systems = [];
    }
    /**
     * Create a new entity and add it to the manager.
     * @returns {Entity} the created entity
     */
    createEntity() {
        const id = Math.random().toString(36).substr(2, 9);
        const entity = new Entity(id);
        this.entities.set(id, entity);
        return entity;
    }
    /**
     * Remove an entity by its ID.
     * @param {string} id
     */
    removeEntity(id) {
        this.entities.delete(id);
    }
    /**
     * Get an entity by its ID.
     * @param {string} id
     * @returns {Entity|null}
     */
    getEntity(id) {
        return this.entities.get(id) || null;
    }
    /**
     * Add a system to the manager.
     * @param {System} system
     */
    addSystem(system) {
        this.systems.push(system);
    }
    /**
     * Update all systems.
     * @param {number} deltaTime
     */
    update(deltaTime) {
        for (const system of this.systems) {
            system.update(deltaTime);
        }
    }
    /**
     * Render all systems (if they have a render method).
     * @param {CanvasRenderingContext2D} ctx
     */
    render(ctx) {
        for (const system of this.systems) {
            // If the system has a render method, call it.
            if (typeof system.render === 'function') {
                system.render(ctx);
            }
        }
    }
    /**
     * Get all entities.
     * @returns {Entity[]}
     */
    getAllEntities() {
        return Array.from(this.entities.values());
    }
}
