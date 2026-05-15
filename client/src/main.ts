import './ui/tokens.css';
import './ui/Toolbar.css';
import './ui/panels.css';
import { World } from "./World/World";
import { FileUploadOverlay } from "./ui/FileUploadOverlay";
// import { UISystem } from './ui/UISystem';
import { SessionManager } from "./session/sessionManager";
import { injectSpeedInsights } from "@vercel/speed-insights";

injectSpeedInsights();

const container = document.body;
container.style.margin = "0";
container.style.overflow = "hidden";

let world: World | null = null;

async function main() {
  const sessionManager = new SessionManager();

  // Check if a prior session exists on server (for refresh recovery UX hint)
  const storedSessionId = sessionManager.getStoredSessionId();
  if (storedSessionId) {
    const existingSession = await sessionManager.checkExistingSession(storedSessionId);
    if (existingSession) {
      console.log(
        `[main] Prior session found (${storedSessionId.slice(0, 8)}...) — status: ${existingSession.trajectoryStatus}`
      );
      // Same files re-selected → same hash → server returns cached data immediately
    }
  }

  // Show file selection overlay
  const overlay = new FileUploadOverlay();
  overlay.mount(container);
  const { topologyFile, trajectoryFile } = await overlay.waitForFiles();
  overlay.unmount();
  // await UISystem.waitForFiles();

  // Fingerprint files → session ID (same files on any device = same ID)
  const sessionId = await sessionManager.computeSessionId(topologyFile, trajectoryFile);
  sessionManager.storeSessionId(sessionId);

  // Register session with server (no-op if already exists)
  await sessionManager.initSession(sessionId, topologyFile, trajectoryFile);

  // Initialise Three.js world and start render loop
  world = new World(container);
  world.start();

  // Upload to server and parse topology in browser concurrently.
  // World.init() shows static structure as soon as Molstar parses topology.
  // Trajectory controls appear later once server finishes parsing.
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