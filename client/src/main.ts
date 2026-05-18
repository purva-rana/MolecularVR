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

  // Check for prior session (for refresh recovery UX hint)
  const storedSessionId = sessionManager.getStoredSessionId();
  if (storedSessionId) {
    const existingSession = await sessionManager.checkExistingSession(storedSessionId);
    if (existingSession) {
      console.log(
        `[main] Prior session found (${storedSessionId.slice(0, 8)}...) — status: ${existingSession.trajectoryStatus}`
      );
    }
  }

  // Start the 3D world immediately — cube renders as the default scene
  world = new World(container);
  world.start();

  // Mount UI panels (toolbar + file upload sidebar + controls panel)
  // This does NOT wait for a file — the viewport is live right away.
  world.initUI(container);

  // Wait for the user to select files and click "Load Molecule"
  const { topologyFile, trajectoryFile } = await world.waitForFiles();

  // Fingerprint files → session ID
  const sessionId = await sessionManager.computeSessionId(topologyFile, trajectoryFile);
  sessionManager.storeSessionId(sessionId);

  // Register session with server (no-op if already exists)
  await sessionManager.initSession(sessionId, topologyFile, trajectoryFile);

  // Upload to server and parse topology in browser concurrently.
  // World.init() disposes the cube, loads the molecule, and updates the active name.
  await Promise.all([
    trajectoryFile
      ? sessionManager.uploadFiles(sessionId, topologyFile, trajectoryFile)
      : Promise.resolve(),
    world.init(container, topologyFile, trajectoryFile, sessionId),
  ]);
}

window.addEventListener("beforeunload", () => {
  world?.dispose();
  world = null;
});

main().catch(console.error);