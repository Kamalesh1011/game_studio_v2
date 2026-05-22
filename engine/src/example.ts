import { EntityManager } from './core/EntityManager';
import { Transform } from './components/Transform';

// Example usage of the ECS

// Create the entity manager (game world)
const entityManager = new EntityManager();

// Create an entity
const entity = entityManager.createEntity();
console.log(`Created entity with ID: ${entity.id}`);

// Add a Transform component to the entity
const transform = new Transform(10, 20, 0);
entity.addComponent(transform);
console.log('Added Transform component');

// Retrieve the Transform component
const retrievedTransform = entity.getComponent(Transform);
if (retrievedTransform) {
  console.log(`Transform position: (${retrievedTransform.x}, ${retrievedTransform.y}, ${retrievedTransform.z})`);
}

// Update the Transform
retrievedTransform!.x = 100;
console.log(`Updated Transform position: (${retrievedTransform!.x}, ${retrievedTransform!.y}, ${retrievedTransform!.z})`);

// Remove the Transform component
entity.removeComponent(Transform);
console.log('Removed Transform component');

// Check if the component is gone
if (!entity.hasComponent(Transform)) {
  console.log('Transform component is no longer on the entity');
}

// Clean up: remove the entity
entityManager.removeEntity(entity.id);
console.log(`Removed entity with ID: ${entity.id}`);