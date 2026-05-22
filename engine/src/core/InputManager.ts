/**
 * Input manager for handling keyboard and mouse input
 */
export class InputManager {
  private canvas: HTMLCanvasElement;
  private keys: Set<string>;
  private mousePosition: { x: number; y: number };
  private mouseButtons: Set<number>;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.keys = new Set();
    this.mousePosition = { x: 0, y: 0 };
    this.mouseButtons = new Set();

    // Keyboard event listeners
    window.addEventListener('keydown', (e) => this.onKeyDown(e));
    window.addEventListener('keyup', (e) => this.onKeyUp(e));

    // Mouse event listeners
    canvas.addEventListener('mousedown', (e) => this.onMouseDown(e));
    canvas.addEventListener('mouseup', (e) => this.onMouseUp(e));
    canvas.addEventListener('mousemove', (e) => this.onMouseMove(e));
    canvas.addEventListener('mouseleave', () => this.onMouseLeave());
  }

  private onKeyDown(event: KeyboardEvent): void {
    this.keys.add(event.key);
  }

  private onKeyUp(event: KeyboardEvent): void {
    this.keys.delete(event.key);
  }

  private onMouseDown(event: MouseEvent): void {
    this.mouseButtons.add(event.button);
  }

  private onMouseUp(event: MouseEvent): void {
    this.mouseButtons.delete(event.button);
  }

  private onMouseMove(event: MouseEvent): void {
    const rect = this.canvas.getBoundingClientRect();
    this.mousePosition.x = event.clientX - rect.left;
    this.mousePosition.y = event.clientY - rect.top;
  }

  private onMouseLeave(): void {
    // Clear mouse buttons when leaving canvas
    this.mouseButtons.clear();
  }

  /**
   * Update input state (call each frame)
   */
  update(): void {
    // Currently just maintains state, but can be expanded
  }

  /**
   * Check if a key is currently pressed
   */
  isKeyPressed(key: string): boolean {
    return this.keys.has(key);
  }

  /**
   * Check if a mouse button is currently pressed
   */
  isMouseButtonPressed(button: number): boolean {
    return this.mouseButtons.has(button);
  }

  /**
   * Get current mouse position relative to canvas
   */
  getMousePosition(): { x: number; y: number } {
    return { ...this.mousePosition };
  }

  /**
   * Check if any key is pressed
   */
  anyKeyPressed(): boolean {
    return this.keys.size > 0;
  }

  /**
   * Get all currently pressed keys
   */
  getPressedKeys(): string[] {
    return Array.from(this.keys);
  }
}