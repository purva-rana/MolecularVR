import { World } from './World/World';

function main() {
  const container = document.body;
  
  container.style.margin = '0';
  container.style.overflow = 'hidden';

  // Instantiate the World
  const world = new World(container);
  
  // Start the animation loop
  world.start();
}

main();