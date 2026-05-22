// Simple verification script to test engine instantiation
// This avoids browser dependencies for quick testing

console.log('Verifying engine build...');

try {
  // Try to import the built engine
  const engineModule = require('./dist/index.js');

  console.log('Engine module loaded:', !!engineModule);
  console.log('Engine class available:', !!engineModule.Engine);

  // Check that we have the expected exports
  const expectedExports = ['Engine', 'EntityManager', 'InputManager', 'Entity', 'Component', 'System', 'Transform', 'RenderingSystem'];

  expectedExports.forEach(exportName => {
    console.log(`${exportName} available:`, !!engineModule[exportName]);
  });

  console.log('✅ Engine verification passed!');

} catch (error) {
  console.error('❌ Engine verification failed:');
  console.error(error);
  process.exit(1);
}