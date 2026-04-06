import { World } from "./World/World";
import { injectSpeedInsights } from "@vercel/speed-insights"

function main() {
  injectSpeedInsights();
  
  const container = document.body;

  container.style.margin = "0";
  container.style.overflow = "hidden";

  // Instantiate the World
  const world = new World(container);

  // Start the animation loop
  world.start();
}

main();