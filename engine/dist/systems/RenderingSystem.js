/**
 * Rendering system responsible for drawing entities with position data
 */
export class RenderingSystem {
    constructor(ctx) {
        this.ctx = ctx;
    }
    /**
     * Update the rendering system (currently no logic, but required by System interface)
     */
    update(deltaTime, entityManager) {
        // No update logic needed for basic rendering
    }
    /**
     * Render all entities with position-like data
     * Accepts both proper Component instances and plain objects with x/y properties
     */
    render(entityManager) {
        const entities = entityManager.getAllEntities();
        for (const entity of entities) {
            // Get the transform component - could be a proper Transform class or a plain object
            const transform = entity.getComponent(Object); // Get any component to check for x/y
            // Check if this entity has position-like data (either as a component or directly)
            const posData = transform && typeof transform === 'object' &&
                ('x' in transform && 'y' in transform) &&
                typeof transform.x === 'number' && typeof transform.y === 'number'
                ? transform
                : null;
            if (posData) {
                this.drawTransform(posData);
            }
        }
    }
    /**
     * Draw a transform as a simple rectangle
     */
    drawTransform(transform) {
        this.ctx.save();
        // Set fill color from transform if available, otherwise default
        this.ctx.fillStyle = transform.color || '#00ff00';
        // Draw a rectangle at the transform's position
        const size = 20;
        this.ctx.fillRect(transform.x - size / 2, transform.y - size / 2, size, size);
        this.ctx.restore();
    }
}
