/**
 * Base class for all systems
 */
export class System {
    // Systems will have an update method that is called every frame
    // and optionally a render method for rendering systems.
    constructor() {
        // If needed, initialize
    }
    /**
     * Update the system state
     * @param {number} deltaTime - time elapsed since last frame in seconds
     */
    update(deltaTime) {
        // To be implemented by subclasses
    }
    /**
     * Render the system (if applicable)
     * @param {CanvasRenderingContext2D} ctx - rendering context
     */
    render(ctx) {
        // To be implemented by subclasses
    }
}
