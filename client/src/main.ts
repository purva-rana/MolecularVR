import { World } from "./World/World";
import { injectSpeedInsights } from "@vercel/speed-insights"

let world: World | null = null;

function main() {
  injectSpeedInsights();
  
  const container = document.body;
  container.style.margin = "0";
  container.style.overflow = "hidden";

  // Instantiate the World
  world = new World(container);

  // Start the animation loop
  world.start();
}

window.addEventListener("beforeunload", () => {
  world?.dispose();
  world = null;
});

main();