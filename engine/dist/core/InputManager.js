/**
 * Input manager for handling keyboard and mouse input
 */
export class InputManager {
    constructor(canvas) {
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
    onKeyDown(event) {
        this.keys.add(event.key);
    }
    onKeyUp(event) {
        this.keys.delete(event.key);
    }
    onMouseDown(event) {
        this.mouseButtons.add(event.button);
    }
    onMouseUp(event) {
        this.mouseButtons.delete(event.button);
    }
    onMouseMove(event) {
        const rect = this.canvas.getBoundingClientRect();
        this.mousePosition.x = event.clientX - rect.left;
        this.mousePosition.y = event.clientY - rect.top;
    }
    onMouseLeave() {
        // Clear mouse buttons when leaving canvas
        this.mouseButtons.clear();
    }
    /**
     * Update input state (call each frame)
     */
    update() {
        // Currently just maintains state, but can be expanded
    }
    /**
     * Check if a key is currently pressed
     */
    isKeyPressed(key) {
        return this.keys.has(key);
    }
    /**
     * Check if a mouse button is currently pressed
     */
    isMouseButtonPressed(button) {
        return this.mouseButtons.has(button);
    }
    /**
     * Get current mouse position relative to canvas
     */
    getMousePosition() {
        return { ...this.mousePosition };
    }
    /**
     * Check if any key is pressed
     */
    anyKeyPressed() {
        return this.keys.size > 0;
    }
    /**
     * Get all currently pressed keys
     */
    getPressedKeys() {
        return Array.from(this.keys);
    }
}
