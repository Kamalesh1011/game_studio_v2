import { EntityManager } from './EntityManager';
import { RenderingSystem } from '../systems/RenderingSystem';
import { InputManager } from './InputManager';

/**
 * Main game engine class that manages the game loop and core systems
 */
export class Engine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private entityManager: EntityManager;
  private renderingSystem: RenderingSystem;
  private inputManager: InputManager;
  private lastTime: number;
  private isRunning: boolean;
  private animationFrameId: number | null;

  constructor(canvasElement: HTMLCanvasElement) {
    this.canvas = canvasElement;
    this.ctx = canvasElement.getContext('2d')!;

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

  private resizeCanvas(): void {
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
  start(): void {
    if (this.isRunning) return;

    this.isRunning = true;
    this.lastTime = performance.now();
    this.gameLoop();
    console.log('Engine started');
  }

  /**
   * Stop the game loop
   */
  stop(): void {
    if (!this.isRunning) return;

    this.isRunning = false;
    if (this.animationFrameId !== null) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }
    console.log('Engine stopped');
  }

  /**
   * Main game loop
   */
  private gameLoop = (): void => {
    if (!this.isRunning) return;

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

  /**
   * Update game logic
   */
  private update(deltaTime: number): void {
    // Update entity manager (process entity lifecycle)
    this.entityManager.update(deltaTime);

    // Update systems
    this.renderingSystem.update(deltaTime, this.entityManager);
  }

  /**
   * Render the game
   */
  private render(): void {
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
  getEntityManager(): EntityManager {
    return this.entityManager;
  }

  /**
   * Get the input manager
   */
  getInputManager(): InputManager {
    return this.inputManager;
  }
}