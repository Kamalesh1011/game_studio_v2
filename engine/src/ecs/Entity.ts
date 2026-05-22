/**
 * Entity class - a simple object that holds components
 */
export class Entity {
  id: string;
  components: Map<Function, any>;

  constructor(id: string) {
    this.id = id;
    this.components = new Map<Function, any>();
  }

  /**
   * Add a component to the entity
   * @param {Component} component
   * @returns {Entity} this for chaining
   */
  addComponent(component: any): Entity {
    this.components.set(component.constructor, component);
    return this;
  }

  /**
   * Get a component by its constructor
   * @param {Function} ComponentClass
   * @returns {Component|null}
   */
  getComponent(ComponentClass: Function): any {
    return this.components.get(ComponentClass) || null;
  }

  /**
   * Remove a component by its constructor
   * @param {Function} ComponentClass
   * @returns {boolean} true if removed
   */
  removeComponent(ComponentClass: Function): boolean {
    return this.components.delete(ComponentClass);
  }

  /**
   * Check if entity has a component
   * @param {Function} ComponentClass
   * @returns {boolean}
   */
  hasComponent(ComponentClass: Function): boolean {
    return this.components.has(ComponentClass);
  }
}