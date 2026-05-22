import { Engine } from '../src/index';

describe('Engine', () => {
  let engine: Engine;
  let canvas: HTMLCanvasElement;

  beforeEach(() => {
    // Create a mock canvas
    canvas = document.createElement('canvas');
    canvas.width = 800;
    canvas.height = 600;
    document.body.appendChild(canvas);

    // Create engine
    engine = new Engine(canvas);
  });

  afterEach(() => {
    engine.stop();
    document.body.removeChild(canvas);
  });

  test('should create engine instance', () => {
    expect(engine).toBeInstanceOf(Engine);
  });

  test('should start and stop engine', () => {
    expect(() => engine.start()).not.toThrow();
    expect(() => engine.stop()).not.toThrow();
  });

  test('should have entity manager', () => {
    const entityManager = engine.getEntityManager();
    expect(entityManager).toBeDefined();
  });

  test('should have input manager', () => {
    const inputManager = engine.getInputManager();
    expect(inputManager).toBeDefined();
  });
});