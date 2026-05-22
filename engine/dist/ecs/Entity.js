/**
 * Entity class - a simple object that holds components
 */
export class Entity {
    constructor(id) {
        this.id = id;
        this.components = new Map();
    }
    /**
     * Add a component to the entity
     * @param {Component} component
     * @returns {Entity} this for chaining
     */
    addComponent(component) {
        this.components.set(component.constructor, component);
        return this;
    }
    /**
     * Get a component by its constructor
     * @param {Function} ComponentClass
     * @returns {Component|null}
     */
    getComponent(ComponentClass) {
        return this.components.get(ComponentClass) || null;
    }
    /**
     * Remove a component by its constructor
     * @param {Function} ComponentClass
     * @returns {boolean} true if removed
     */
    removeComponent(ComponentClass) {
        return this.components.delete(ComponentClass);
    }
    /**
     * Check if entity has a component
     * @param {Function} ComponentClass
     * @returns {boolean}
     */
    hasComponent(ComponentClass) {
        return this.components.has(ComponentClass);
    }
}
