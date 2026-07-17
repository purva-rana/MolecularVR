import * as THREE from "three";
import ThreeMeshUI from "three-mesh-ui";

import { createCamera } from "./baseComponents/camera";
import { createRenderer } from "./baseComponents/renderer";
import { createLights } from "./baseComponents/lights";
import { Loop } from "./Loop";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

import { MoleculeController } from "./MoleculeController";
import { Cube } from "../components/Cube";
import { InteractionSystem } from "./InteractionSystem";
import { UISystem } from "../ui/UISystem";
import { MolecularUIPanel } from "../ui/MolecularUIPanel";
import { KeyboardSystem } from "./KeyboardSystem";
import { SessionManager } from "../session/sessionManager";
import { XRControllerModule } from "./XRControllerModule";

// -- VR Controls design -------------------------------------------------------
//
//  Trigger (SELECT)   → grab + move/rotate molecule OR VR panel
//                       → atom selection when not grabbing (InteractionSystem)
//  Grip   (SQUEEZE)   → scale molecule or panel (distance-based, 0.1x – 10x)
//  HUD button         → top-right corner of FOV (tick-positioned, always visible)
//                       Click once → hide panel
//                       Click again → respawn panel at current head position + layout reflow
//
//  Panel is world-rooted. Grab to reposition. HUD button respawns it if lost.
//  All controller interaction logic lives in XRControllerModule.ts.
// -----------------------------------------------------------------------------

export class World {
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private loop: Loop;
  private controls: OrbitControls;
  private keyboard: KeyboardSystem;

  private moleculeController!: MoleculeController;
  private defaultCube: Cube | null = null;
  private interaction!: InteractionSystem;
  private ui!: UISystem;
  private vrPanel!: MolecularUIPanel;
  private sessionManager = new SessionManager();
  private xrModule!: XRControllerModule;

  private ambient!: THREE.AmbientLight;
  private hemi!: THREE.HemisphereLight;
  private keyLight!: THREE.DirectionalLight;

  private VRButton!: HTMLElement;
  private onResizeBound = () => this.onResize();

  // Scene helpers
  private axesGroup: THREE.Group | null = null;
  private axesVisible = false;
  private vrRoom: THREE.Group | null = null;
  private vrRoomVisible = true;

  // Guards against duplicate registrations across molecule reloads
  private vrEventsRegistered = false;
  private xrInteractionWired = false;
  private xrTickerRegistered = false;
  private meshUITickerRegistered = false;

  constructor(container: HTMLElement) {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x202020);

    this.camera = createCamera();
    this.renderer = createRenderer();
    container.append(this.renderer.domElement);

    this.loop = new Loop(this.camera, this.scene, this.renderer);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.05;
    this.loop.updatables.push(this.controls);

    this.keyboard = new KeyboardSystem();

    const { ambient, hemi, keyLight, fillLight, backLight } = createLights();
    this.ambient = ambient;
    this.hemi = hemi;
    this.keyLight = keyLight;
    keyLight.castShadow = true;
    this.scene.add(ambient, hemi, keyLight, fillLight, backLight);

    window.addEventListener("resize", this.onResizeBound);
    this.onResize();

    this.defaultCube = new Cube();
    this.scene.add(this.defaultCube.mesh);
    this.loop.updatables.push(this.defaultCube);

    // XRControllerModule lives for the lifetime of the World instance.
    // Controllers are wired on the first init() call and reused across reloads.
    this.xrModule = new XRControllerModule(this.renderer, this.scene);
  }

  /** Initialise only the DOM UI (toolbar + panels) without loading any molecule.
   *  Call on page load so the user sees the 3D viewport immediately.
   */
  initUI(container: HTMLElement): void {
    this.moleculeController = new MoleculeController(this.scene);

    this.ui = new UISystem(
      container,
      this.moleculeController,
      this.renderer,
      this.camera,
      this.scene,
      { ambient: this.ambient, hemi: this.hemi, keyLight: this.keyLight },
      () => this.resetView(),
    );
    this.ui.init();
    const uiTicker = this.ui.getTicker() as any;
    uiTicker._isUiTicker = true;
    this.loop.updatables.push(uiTicker);
  }

  async init(
    container: HTMLElement,
    topologyFile: File,
    trajectoryFile: File | null,
    sessionId: string,
  ) {
    console.log("[World] Initializing...");

    // Remove the default cube on first real molecule load
    if (this.defaultCube) {
      this.scene.remove(this.defaultCube.mesh);
      this.defaultCube.mesh.geometry.dispose();
      (this.defaultCube.mesh.material as THREE.Material).dispose();
      this.defaultCube = null;
    }

    // Drop trajectory tickers from any previous load; everything else survives
    this.loop.updatables = this.loop.updatables.filter(
      (u: any) => u._isTrajectoryTicker !== true,
    );

    if (this.moleculeController) {
      this.moleculeController.dispose();
    }
    this.moleculeController = new MoleculeController(this.scene);

    await this.moleculeController.loadFromFile(topologyFile);
    console.log("[World] Topology loaded — static structure visible");

    this.ui?.setMoleculeController(this.moleculeController);
    this.ui?.setActiveStructureName(topologyFile.name);
    this.ui?.refreshSubsetToggles();

    // -- VR panel -----------------------------------------------------------------
    if (this.vrPanel) this.vrPanel.dispose();
    this.vrPanel = new MolecularUIPanel(this.moleculeController);
    this.vrPanel.build();
    await this.vrPanel.waitForFonts();
    // Dev: show panel in world space on the left so it is inspectable without a headset.
    // this.vrPanel.placeDesktop(this.scene);
    // this.vrPanel.show();
    console.log("[World] VR Panel initialized");

    // Hand fresh instances to XRControllerModule so its grab/interact callbacks
    // always see the current molecule controller and panel
    this.xrModule.setMoleculeController(this.moleculeController);
    this.xrModule.setVRPanel(this.vrPanel);

    // -- Interaction system -------------------------------------------------------
    // Created once and reused across reloads. Recreating it on every reload (the
    // original pattern) leaked the previous instance's "pointerdown" listener on
    // renderer.domElement — each leftover listener still fires on every click,
    // so a toggle button click after N reloads invokes its callback N+1 times,
    // toggling state back and forth and making it look stuck.
    const atomSelectCallback = (index: number | null) => {
      this.moleculeController.handleAtomSelection(index);
      this.ui?.updateAtomInspector(index, this.moleculeController.getAtoms());
      this.vrPanel?.updateAtomInfo(index, this.moleculeController.getAtoms());
    };

    if (!this.interaction) {
      this.interaction = new InteractionSystem(
        this.camera,
        this.renderer.domElement,
      );
      this.interaction.initialize(
        this.moleculeController.getAtomRenderer().mesh,
        atomSelectCallback,
      );
    } else {
      this.interaction.updateTarget(
        this.moleculeController.getAtomRenderer().mesh,
        atomSelectCallback,
      );
    }
    this.interaction.setVRPanelInteractables(
      () => this.vrPanel?.interactables ?? [],
    );
    console.log("[World] Interaction system initialized");

    // -- XR controllers (wired once, reused across reloads) ----------------------
    const [xrController0, xrController1] =
      this.xrModule.setupControllersOnce();

    if (!xrController0.parent) this.scene.add(xrController0);
    if (!xrController1.parent) this.scene.add(xrController1);

    // initXRController adds a 'select' event listener for atom picking.
    // It reads this.mesh via updateTarget() so only needs to run once;
    // calling it again on reload would stack duplicate listeners.
    if (!this.xrInteractionWired) {
      this.interaction.initXRController(xrController0);
      this.interaction.initXRController(xrController1);
      this.xrInteractionWired = true;
    }
    console.log("[World] XR controllers initialized");

    // XR module tick (runs every frame while in VR: grab, scale, HUD, rays)
    if (!this.xrTickerRegistered) {
      this.loop.updatables.push({
        tick: () => this.xrModule.tick(),
        _isXRTicker: true,
      });
      this.xrTickerRegistered = true;
    }

    // -- XR session events (registered once) -------------------------------------
    if (!this.vrEventsRegistered) {
      this.renderer.xr.addEventListener("sessionstart", () => {
        console.log("[World] XR session started");
        this.controls.enabled = false;
        const xrCamera = this.renderer.xr.getCamera();
        this.xrModule.onSessionStart(xrCamera);
        this.vrRoom = this.createVRRoom();
        this.scene.add(this.vrRoom);
        this.vrRoom.visible = this.vrRoomVisible;
      });

      this.renderer.xr.addEventListener("sessionend", () => {
        console.log("[World] XR session ended");
        this.controls.enabled = true;
        this.xrModule.onSessionEnd();
        // Restore panel and molecule to desktop defaults
        this.vrPanel.hide();
        this.vrPanel.placeDesktop(this.scene);
        this.vrPanel.show();
        this.moleculeController.resetTransform();
        if (this.vrRoom) {
          this.scene.remove(this.vrRoom);
          this.disposeVRRoom();
          this.vrRoom = null;
        }
      });

      document.addEventListener("mvr:toggleAxes", () => this.toggleAxes());
      document.addEventListener("mvr:toggleVRRoom", () => this.toggleVRRoom());

      this.vrEventsRegistered = true;
    }

    // ThreeMeshUI must update every frame; register once
    if (!this.meshUITickerRegistered) {
      this.loop.updatables.push({
        tick: () => ThreeMeshUI.update(),
        _isMeshUITicker: true,
      });
      this.meshUITickerRegistered = true;
    }

    // -- Async structure / trajectory loading ------------------------------------
    if (trajectoryFile) {
      // Has trajectory: poll server, then load SS + frames together
      void this.loadTrajectoryFromServer(sessionId);
    } else {
      // Topology-only: request SS immediately, unlock cartoon when done
      void this.loadSecondaryStructureForTopology(topologyFile);
    }

    // -- Keyboard shortcuts ------------------------------------------------------
    const ROT_SPEED = 0.05;
    this.keyboard.register("arrowup", () =>
      this.moleculeController.rotate("x", -ROT_SPEED),
    );
    this.keyboard.register("arrowdown", () =>
      this.moleculeController.rotate("x", ROT_SPEED),
    );
    this.keyboard.register("arrowleft", () =>
      this.moleculeController.rotate("y", -ROT_SPEED),
    );
    this.keyboard.register("arrowright", () =>
      this.moleculeController.rotate("y", ROT_SPEED),
    );
    this.keyboard.register("a", () => this.toggleAxes());
    this.keyboard.register("r", () => this.toggleVRRoom());

    this.ui?.onAxesToggle((visible) => {
      this.axesVisible = visible;
      if (this.axesGroup) this.axesGroup.visible = visible;
    });

    if (!this.axesGroup) {
      this.axesGroup = this.createSceneAxes();
      this.axesGroup.visible = this.axesVisible;
    }
    this.attachAxesToScene();

    this.controls.target.set(0, 0, 0);
    this.controls.update();
    this.controls.saveState();

    this.addDevCredit(container);

    console.log(
      "[World] Initialization complete. Scene contains",
      this.scene.children.length,
      "objects",
    );
  }

  // -- Async loaders ------------------------------------------------------------

  private async loadSecondaryStructureForTopology(
    topologyFile: File,
  ): Promise<void> {
    try {
      console.log("[World] Fetching secondary structure for topology...");
      const { secondaryStructure } =
        await this.sessionManager.fetchSecondaryStructureForTopology(
          topologyFile,
        );
      if (secondaryStructure && secondaryStructure.length > 0) {
        this.moleculeController.loadSecondaryStructure(secondaryStructure);
        this.ui?.unlockCartoonMode();
        console.log("[World] Secondary structure loaded — cartoon unlocked");
      } else {
        console.log(
          "[World] No secondary structure (non-protein or DSSP unavailable)",
        );
      }
    } catch (err) {
      console.warn("[World] Secondary structure fetch failed:", err);
    }
  }

  private async loadTrajectoryFromServer(sessionId: string): Promise<void> {
    try {
      console.log("[World] Polling server for trajectory...");
      await this.sessionManager.pollUntilDone(sessionId, (status) => {
        console.log(`[World] Trajectory status: ${status.trajectoryStatus}`);
      });
      const { frames, secondaryStructure } =
        await this.sessionManager.fetchTrajectoryFrames(sessionId);
      if (secondaryStructure && secondaryStructure.length > 0) {
        this.moleculeController.loadSecondaryStructure(secondaryStructure);
        this.ui?.unlockCartoonMode();
      }
      this.moleculeController.loadTrajectoryFromFrames(frames);
      const trajectoryPlayer = this.moleculeController.getTrajectoryPlayer();
      if (!trajectoryPlayer) return;
      this.loop.updatables.push({
        tick: () => trajectoryPlayer.tick(),
        _isTrajectoryTicker: true,
      });
      this.ui?.activateTrajectoryControls(trajectoryPlayer);
      this.vrPanel?.setTrajectoryPlayer(trajectoryPlayer);
      console.log(`[World] Trajectory active — ${frames.length} frames`);
    } catch (err) {
      console.error("[World] Trajectory load failed:", err);
    }
  }

  // -- Scene helpers ------------------------------------------------------------

  resetView(): void {
    this.moleculeController.resetTransform();
    this.controls.reset();
  }

  private createSceneAxes(): THREE.Group {
    const group = new THREE.Group();
    const HALF_LEN = 100;
    const addAxis = (direction: [number, number, number], color: number) => {
      const points = [
        new THREE.Vector3(...direction).multiplyScalar(-HALF_LEN),
        new THREE.Vector3(...direction).multiplyScalar(HALF_LEN),
      ];
      group.add(
        new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(points),
          new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.35 }),
        ),
      );
    };
    addAxis([1, 0, 0], 0xff4444);
    addAxis([0, 1, 0], 0x44dd44);
    addAxis([0, 0, 1], 0x4488ff);
    return group;
  }

  private attachAxesToScene(): void {
    if (!this.axesGroup) return;
    this.axesGroup.position.set(0, 0, 0);
    if (this.axesGroup.parent !== this.scene) {
      this.scene.add(this.axesGroup);
    }
  }

  private toggleAxes(): void {
    this.axesVisible = !this.axesVisible;
    if (this.axesGroup) this.axesGroup.visible = this.axesVisible;
  }

  private createVRRoom(): THREE.Group {
    const roomGroup = new THREE.Group();
    const grid = new THREE.GridHelper(12, 24, 0x1a4a3a, 0x0d2420);
    const gridMaterials = Array.isArray(grid.material)
      ? (grid.material as THREE.LineBasicMaterial[])
      : [grid.material as THREE.LineBasicMaterial];
    gridMaterials.forEach((m) => {
      m.transparent = true;
      m.opacity = 0.5;
    });
    roomGroup.add(grid);
    const floorMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(12, 12),
      new THREE.MeshBasicMaterial({ color: 0x050f0d, transparent: true, opacity: 0.7 }),
    );
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = -0.002;
    roomGroup.add(floorMesh);
    return roomGroup;
  }

  private disposeVRRoom(): void {
    this.vrRoom?.traverse((child) => {
      const mesh = child as THREE.Mesh;
      mesh.geometry?.dispose();
      const mat = mesh.material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat?.dispose();
    });
  }

  private toggleVRRoom(): void {
    this.vrRoomVisible = !this.vrRoomVisible;
    if (this.vrRoom) this.vrRoom.visible = this.vrRoomVisible;
  }

  private addDevCredit(container: HTMLElement): void {
    if (container.querySelector("[data-dev-credit]")) return;
    const ele = document.createElement("div");
    ele.dataset.devCredit = "1";
    ele.textContent = "MolecularVR, 2026";
    Object.assign(ele.style, {
      position: "absolute",
      bottom: "28px",
      left: "24px",
      fontSize: "11px",
      fontFamily: "system-ui, sans-serif",
      color: "rgb(141, 155, 158)",
      letterSpacing: "0.06em",
      userSelect: "none",
      pointerEvents: "none",
      zIndex: "99",
    });
    container.appendChild(ele);
  }

  // -- Public API ---------------------------------------------------------------

  /** Proxy to UISystem.waitForFiles() — resolves when user clicks Load Molecule. */
  waitForFiles(): Promise<import("../ui/UISystem").SelectedFiles> {
    return this.ui.waitForFiles();
  }

  start(): void {
    console.log("[World] Starting render loop");
    this.loop.start();
    console.log(this.scene.children);
  }

  onResize(): void {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }

  dispose(): void {
    this.loop.stop();
    this.interaction?.dispose();
    this.keyboard?.dispose();
    this.moleculeController?.dispose();
    this.vrPanel?.dispose();
    this.ui?.dispose();
    this.xrModule?.dispose();
    this.controls.dispose();
    this.renderer.dispose();
    this.VRButton?.remove();
    window.removeEventListener("resize", this.onResizeBound);
  }
}