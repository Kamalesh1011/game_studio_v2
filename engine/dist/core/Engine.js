import { EntityManager } from './EntityManager';
import { RenderingSystem } from '../systems/RenderingSystem';
import { InputManager } from './InputManager';
/**
 * Main game engine class that manages the game loop and core systems
 */
export class Engine {
    constructor(canvasElement) {
        /**
         * Main game loop
         */
        this.gameLoop = () => {
            if (!this.isRunning)
                return;
            // Calculate delta time
            const currentTime = performance.now();
            const deltaTime = (currentTime - this.lastTime) / 1000; // Convert to seconds
            this.lastTime = currentTime;
            // Update input
            this.inputManager.update();
            // Update game logic (currently just ECS, but will expand)
            this.update(deltaTime);
            // Render
            this.render();
            // Request next frame
            this.animationFrameId = requestAnimationFrame(this.gameLoop);
        };
        this.canvas = canvasElement;
        this.ctx = canvasElement.getContext('2d');
        // Initialize core systems
        this.entityManager = new EntityManager();
        this.renderingSystem = new RenderingSystem(this.ctx);
        this.inputManager = new InputManager(canvasElement);
        this.lastTime = performance.now();
        this.isRunning = false;
        this.animationFrameId = null;
        // Resize canvas to match display size
        this.resizeCanvas();
        // Handle window resize
        window.addEventListener('resize', () => this.resizeCanvas());
    }
    resizeCanvas() {
        // Set canvas size to match its displayed size while maintaining aspect ratio
        const displayWidth = this.canvas.clientWidth;
        const displayHeight = this.canvas.clientHeight;
        if (this.canvas.width !== displayWidth || this.canvas.height !== displayHeight) {
            this.canvas.width = displayWidth;
            this.canvas.height = displayHeight;
            console.log(`Canvas resized to: ${displayWidth}x${displayHeight}`);
        }
    }
    /**
     * Start the game loop
     */
    start() {
        if (this.isRunning)
            return;
        this.isRunning = true;
        this.lastTime = performance.now();
        this.gameLoop();
        console.log('Engine started');
    }
    /**
     * Stop the game loop
     */
    stop() {
        if (!this.isRunning)
            return;
        this.isRunning = false;
        if (this.animationFrameId !== null) {
            cancelAnimationFrame(this.animationFrameId);
            this.animationFrameId = null;
        }
        console.log('Engine stopped');
    }
    /**
     * Update game logic
     */
    update(deltaTime) {
        // Update entity manager (process entity lifecycle)
        this.entityManager.update(deltaTime);
        // Update systems
        this.renderingSystem.update(deltaTime, this.entityManager);
    }
    /**
     * Render the game
     */
    render() {
        // Clear canvas
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        // Render background (optional)
        this.ctx.fillStyle = '#1a1a1a';
        this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
        // Render entities
        this.renderingSystem.render(this.entityManager);
    }
    /**
     * Get the entity manager for adding entities/components
     */
    getEntityManager() {
        return this.entityManager;
    }
    /**
     * Get the input manager
     */
    getInputManager() {
        return this.inputManager;
    }
}
