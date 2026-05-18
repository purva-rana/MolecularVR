import './ui/tokens.css';
import './ui/Toolbar.css';
import './ui/panels.css';
import { World } from "./World/World";
import { SessionManager } from "./session/sessionManager";
import { injectSpeedInsights } from "@vercel/speed-insights";

injectSpeedInsights();

const container = document.body;
container.style.margin = "0";
container.style.overflow = "hidden";

let world: World | null = null;

async function main() {
  const sessionManager = new SessionManager();

  const storedSessionId = sessionManager.getStoredSessionId();
  if (storedSessionId) {
    const existingSession = await sessionManager.checkExistingSession(storedSessionId);
    if (existingSession) {
      console.log(
        `[main] Prior session found (${storedSessionId.slice(0, 8)}...) — status: ${existingSession.trajectoryStatus}`
      );
    }
  }

  // Start 3D world + UI immediately — cube is default scene content
  world = new World(container);
  world.start();
  world.initUI(container);

  // Loop: each iteration waits for a file load, then replaces the current molecule
  while (true) {
    const { topologyFile, trajectoryFile } = await world.waitForFiles();

    const sessionId = await sessionManager.computeSessionId(topologyFile, trajectoryFile);
    sessionManager.storeSessionId(sessionId);
    await sessionManager.initSession(sessionId, topologyFile, trajectoryFile);

    // Dispose previous molecule (or cube on first load) and load the new one
    await Promise.all([
      trajectoryFile
        ? sessionManager.uploadFiles(sessionId, topologyFile, trajectoryFile)
        : Promise.resolve(),
      world.init(container, topologyFile, trajectoryFile, sessionId),
    ]);

    // Re-register for the next load without waiting for session work
    // (world.init resets moleculeController internals; panel is already collapsed
    //  but user can expand and load again)
  }
}

window.addEventListener("beforeunload", () => {
  world?.dispose();
  world = null;
});

main().catch(console.error);