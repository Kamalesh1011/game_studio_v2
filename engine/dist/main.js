import { Engine } from './index';
// Wait for DOM to load
window.addEventListener('DOMContentLoaded', () => {
    // Get canvas element
    const canvas = document.getElementById('gameCanvas');
    const fpsCounter = document.getElementById('fps-counter');
    if (!canvas) {
        console.error('Canvas element not found');
        return;
    }
    // Create engine instance
    const engine = new Engine(canvas);
    // Get entity manager to create some test entities
    const entityManager = engine.getEntityManager();
    // Create a few test entities with Transform-like objects
    // Note: We're using plain objects here that match the Transform interface
    // In a real implementation, you'd use the actual Transform class
    const colors = ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#ff00ff', '#00ffff'];
    for (let i = 0; i < 8; i++) {
        const entity = entityManager.createEntity();
        // Create a transform-like object
        const transform = {
            x: 100 + (i % 4) * 80,
            y: 100 + Math.floor(i / 4) * 80,
            // We'll add color to our render system to use this
            color: colors[i % colors.length]
        };
        entity.addComponent(transform);
    }
    // Start the engine
    engine.start();
    // Export for debugging
    window.engine = engine;
    // Simple FPS counter
    let frames = 0;
    let lastFpsTime = performance.now();
    const originalGameLoop = engine.gameLoop;
    engine.gameLoop = function () {
        frames++;
        const now = performance.now();
        if (now - lastFpsTime >= 1000) {
            const fps = Math.round((frames * 1000) / (now - lastFpsTime));
            if (fpsCounter) {
                fpsCounter.textContent = `FPS: ${fps}`;
            }
            frames = 0;
            lastFpsTime = now;
        }
        originalGameLoop.call(engine);
    };
});
