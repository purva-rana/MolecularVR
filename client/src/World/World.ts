import * as THREE from "three";
// import { VRButton } from "three/addons/webxr/VRButton.js";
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

// -- VR Controls design ---------------------------------------------------------------------
//
//  Trigger (SELECT)     → grab & move/rotate molecule OR VR panel (position + rotation follow controller)
//                       → atom selection when not grabbing (via InteractionSystem)
//  Grip (SQUEEZE)       → grab & scale molecule (distance-based: move closer = shrink, further = grow)
//                       → scales from 0.1x to 10x based on controller distance from molecule center
//  Visual Rays          → dynamic length clips to first intersection for accurate pointing feedback
//
//  Interaction Priority:
//    - SELECT grabs whichever object ray hits first (molecule or panel)
//    - SQUEEZE only affects molecule (for scaling)
//    - Both controllers work independently with same controls
//
//  Locomotion: WebXR roomscale handles physical walk automatically.
//  For non-roomscale headsets, thumbstick free-locomotion is a future addition.
//
//  Spawn position: camera placed so molecule (centered at origin) is clearly
//  in front at ~1.5m distance, at comfortable eye height.
// ----------------------------------------------------------------------------------------------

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

  private ambient!: THREE.AmbientLight;
  private hemi!: THREE.HemisphereLight;
  private keyLight!: THREE.DirectionalLight;

  private VRButton!: HTMLElement;
  private onResizeBound = () => this.onResize();

  // VR controller interaction state
  private moleculeGrabbedBySelect = false;
  private moleculeGrabbedByGrip = false;
  private panelGrabbedBySelect = false;
  private grabbingController: THREE.XRTargetRaySpace | null = null;
  private initialControllerPosition = new THREE.Vector3();
  private initialControllerQuaternion = new THREE.Quaternion();
  private initialMoleculePosition = new THREE.Vector3();
  private initialMoleculeRotation = new THREE.Euler();
  private initialPanelPosition = new THREE.Vector3();
  private initialPanelRotation = new THREE.Euler();
  private initialControllerDistance = 0;
  private initialMoleculeScale = 1;
  private tempMatrix = new THREE.Matrix4();
  private controllerRaycaster = new THREE.Raycaster();

  // Controller rays for visual feedback
  private rayLeft: THREE.Line | null = null;
  private rayRight: THREE.Line | null = null;

  // Scene helpers
  private axesGroup: THREE.Group | null = null;
  private axesVisible = false;
  private vrRoom: THREE.Group | null = null;
  private vrRoomVisible = true; // shown by default when entering VR
  private vrEventsRegistered = false; // guard against duplicate listeners on reload

  constructor(container: HTMLElement) {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x202020); // #202020 is a dark gray, good for contrast with molecular colors , #dadada is a lighter gray that also works well

    this.camera = createCamera();
    this.renderer = createRenderer();
    container.append(this.renderer.domElement);

    //vr button
    // this.VRButton = VRButton.createButton(this.renderer);
    // document.body.appendChild(this.VRButton);

    this.loop = new Loop(this.camera, this.scene, this.renderer);

    // Controls
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.05;
    this.loop.updatables.push(this.controls);

    // Keyboard system
    this.keyboard = new KeyboardSystem();

    // Lights setup
    const { ambient, hemi, keyLight, fillLight, backLight } = createLights();
    this.ambient = ambient;
    this.hemi = hemi;
    this.keyLight = keyLight;
    keyLight.castShadow = true;
    this.scene.add(ambient, hemi, keyLight, fillLight, backLight);

    // Window Resizer
    window.addEventListener("resize", this.onResizeBound);
    this.onResize(); // set initial size

    // this.init(container); // init() called externally from main.ts after file selection

    // Default cube shown until a molecule is loaded
    this.defaultCube = new Cube();
    this.scene.add(this.defaultCube.mesh);
    this.loop.updatables.push(this.defaultCube);
  }

  /** Initialise only the DOM UI (toolbar + panels) without loading any molecule.
   *  Call this on page load so the user sees the 3D viewport immediately.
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

    // Dispose the default cube now that a real molecule is loading
    if (this.defaultCube) {
      this.scene.remove(this.defaultCube.mesh);
      this.defaultCube.mesh.geometry.dispose();
      (this.defaultCube.mesh.material as THREE.Material).dispose();
      this.defaultCube = null;
    }

    // -- Dispose previous molecule before loading the new one --------------------
    // Strip any trajectory tickers pushed during the previous load so they don't
    // accumulate across reloads. The UI ticker is marked _isUiTicker and survives.
    // The OrbitControls ticker at index 0 has no _isUiTicker flag but is also not
    // a trajectory ticker — keep everything that isn't explicitly a trajectory ticker.
    this.loop.updatables = this.loop.updatables.filter(
      (u: any) => u._isTrajectoryTicker !== true,
    );

    if (this.moleculeController) {
      // dispose() stops the trajectory player, clears cartoon renderer, GPU state.
      this.moleculeController.dispose();
      this.moleculeController = new MoleculeController(this.scene);
    } else {
      this.moleculeController = new MoleculeController(this.scene);
    }

    await this.moleculeController.loadFromFile(topologyFile);
    console.log("[World] Topology loaded — static structure visible");

    // Re-point UISystem callbacks to the fresh controller instance
    this.ui?.setMoleculeController(this.moleculeController);
    // Tell the UI panels the active structure name + refresh subset toggles
    this.ui?.setActiveStructureName(topologyFile.name);
    this.ui?.refreshSubsetToggles();

    // Re-point InteractionSystem to the new atom mesh and new MoleculeController.
    // Without this, clicks after a reload raycst against the disposed mesh and invoke
    // handleAtomSelection on the old controller whose atoms array is empty, causing
    // "Cannot read properties of undefined (reading 'element')".
    this.interaction?.updateTarget(
      this.moleculeController.getAtomRenderer().mesh,
      (index) => {
        this.moleculeController.handleAtomSelection(index);
        this.ui?.updateAtomInspector(index, this.moleculeController.getAtoms());
        this.vrPanel?.updateAtomInfo(index, this.moleculeController.getAtoms());
      },
    );

    // -- VR panel ----------------------------------------------------------------------------
    if (this.vrPanel) {
      this.vrPanel.dispose();
    }
    this.vrPanel = new MolecularUIPanel(this.moleculeController);
    this.vrPanel.build();
    await this.vrPanel.waitForFonts();
    // Dev: show panel in world space on the left so it is inspectable without a headset.
    // this.vrPanel.placeDesktop(this.scene);
    // this.vrPanel.show();
    console.log("[World] VR Panel initialized");

    // -- Initialize interaction system ( Desktop + VR) ------------------------------
    this.interaction = new InteractionSystem(
      this.camera,
      this.renderer.domElement,
    );

    this.interaction.initialize(
      this.moleculeController.getAtomRenderer().mesh,
      (index) => {
        this.moleculeController.handleAtomSelection(index);
        // Update both DOM panel (desktop) and VR mesh panel
        this.ui?.updateAtomInspector(index, this.moleculeController.getAtoms());
        this.vrPanel?.updateAtomInfo(index, this.moleculeController.getAtoms());
      },
    );
    // Wire desktop mouse clicks for VR panel buttons
    this.interaction.setVRPanelInteractables(
      () => this.vrPanel?.interactables ?? [],
    );
    console.log("[World] Interaction system initialized");

    // -- XR controllers -----------------------------------------------------------

    // VR Controller 0 - trigger for atom selection and grabbing, squeeze for scaling
    const xrController0 = this.renderer.xr.getController(0);
    this.scene.add(xrController0);
    this.interaction.initXRController(xrController0);
    this.initVRMoleculeControls(xrController0);
    this.addControllerRay(xrController0);

    // VR controller 1 — optional second controller (mirror controls)
    const xrController1 = this.renderer.xr.getController(1);
    this.scene.add(xrController1);
    this.interaction.initXRController(xrController1);
    this.addControllerRay(xrController1);
    this.initVRMoleculeControls(xrController1);
    console.log("[World] XR controllers initialized");

    // -- VR panel raycasting — wired into Loop so it works in both desktop + VR modes --------------------------------------
    this.loop.updatables.push({
      tick: () => this.tickVRPanel([xrController0, xrController1]),
    });

    console.log("[World] DOM UI system already initialized");

    // (ui ticker registered in initUI())

    // -- Trajectory: fetch from server async (if trajectory was uploaded) ---------
    if (trajectoryFile) {
      // Trajectory path: poll until done, then SS + frames arrive together
      void this.loadTrajectoryFromServer(sessionId);
    } else {
      // Topology-only path: fire SS request immediately, unlock cartoon when done
      void this.loadSecondaryStructureForTopology(topologyFile);
    }

    // -- XR session events -----------------------------------------------------------------
    this.renderer.xr.addEventListener("sessionstart", () => {
      const session = this.renderer.xr.getSession();
      // Prevent XRWebGLBinding construction on emulator
      if (session && !(session as any)._isRealSession) {
        Object.defineProperty(session, "renderState", {
          get: () => ({ baseLayer: null }),
        });
      }
      console.log("[World] XR session started");

      this.controls.enabled = false;

      const xrCamera = this.renderer.xr.getCamera();
      this.vrPanel.placeVR(this.scene, xrCamera);
      this.vrPanel.show();

      // Place molecule in front of the user at table-model scale.
      // Ångström coords × 0.01 = metres  →  50 Å protein ≈ 50 cm across.
      const VR_MOLECULE_SCALE = 0.01;
      const VR_MOLECULE_FORWARD_M = 1.2; // metres ahead of user

      const vrCamPos = new THREE.Vector3();
      xrCamera.getWorldPosition(vrCamPos);

      // Use only the horizontal component of camera forward so the molecule
      // doesn't inherit head pitch (stays at a fixed height in the room).
      const vrForward = new THREE.Vector3(0, 0, -1)
        .applyQuaternion(xrCamera.quaternion)
        .setY(0)
        .normalize();

      const vrMoleculeTarget = vrCamPos
        .clone()
        .addScaledVector(vrForward, VR_MOLECULE_FORWARD_M);
      vrMoleculeTarget.y = vrCamPos.y - 0.1; // slightly below eye line

      const c = this.moleculeController.centroid;
      this.moleculeController.group.scale.setScalar(VR_MOLECULE_SCALE);
      this.moleculeController.group.position.set(
        vrMoleculeTarget.x - VR_MOLECULE_SCALE * c.x,
        vrMoleculeTarget.y - VR_MOLECULE_SCALE * c.y,
        vrMoleculeTarget.z - VR_MOLECULE_SCALE * c.z,
      );

      // Spawn VR room
      this.vrRoom = this.createVRRoom();
      this.scene.add(this.vrRoom);
      this.vrRoom.visible = this.vrRoomVisible;
    });

    this.renderer.xr.addEventListener("sessionend", () => {
      console.log("[World] XR session ended");
      this.controls.enabled = true;

      this.vrPanel.hide();
      this.vrPanel.placeDesktop(this.scene);
      this.vrPanel.show();

      // resetTransform() restores scale(1) and position(-centroid) for desktop
      this.moleculeController.resetTransform();

      // Tear down VR room
      if (this.vrRoom) {
        this.scene.remove(this.vrRoom);
        this.disposeVRRoom();
        this.vrRoom = null;
      }
    });

    // -- ThreeMeshUI update - must run every frame for interaction to work -------------------------
    this.loop.updatables.push({
      tick: () => ThreeMeshUI.update(),
    });

    // -- Keyboard shortcuts ------------------------------------------------------
    // this.keyboard.register("f", () => this.ui.toggleFullscreen());

    const ROT_SPEED = 0.05;

    this.keyboard.register("arrowup", () => {
      this.moleculeController.rotate("x", -ROT_SPEED);
    });

    this.keyboard.register("arrowdown", () => {
      this.moleculeController.rotate("x", ROT_SPEED);
    });

    this.keyboard.register("arrowleft", () => {
      this.moleculeController.rotate("y", -ROT_SPEED);
    });

    this.keyboard.register("arrowright", () => {
      this.moleculeController.rotate("y", ROT_SPEED);
    });

    // 'a' — toggle axes,  'r' — toggle VR room visibility
    this.keyboard.register("a", () => this.toggleAxes());
    this.keyboard.register("r", () => this.toggleVRRoom());

    // VR panel dispatches custom events for axes/room since it can't call World directly
    if (!this.vrEventsRegistered) {
      document.addEventListener("mvr:toggleAxes", () => this.toggleAxes());
      document.addEventListener("mvr:toggleVRRoom", () => this.toggleVRRoom());
      this.vrEventsRegistered = true;
    }

    // Wire axes toggle from the desktop ControlsPanel
    this.ui?.onAxesToggle((visible) => {
      this.axesVisible = visible;
      if (this.axesGroup) this.axesGroup.visible = visible;
    });

    // Create axes group once and attach to the current molecule
    if (!this.axesGroup) {
      this.axesGroup = this.createSceneAxes();
      this.axesGroup.visible = this.axesVisible;
    }
    this.attachAxesToMolecule();

    //orbit controls target to center
    this.controls.target.set(0, 0, 0);
    this.controls.update();
    this.controls.saveState();

    this.addDevCredit(container);

    console.log(
      "[World] Initialization complete. Scene contains",
      this.scene.children.length,
      "objects",
    );

    /* Example cube to test interaction system, can be removed later */
    // const cube = new Cube();
    // cube.mesh.position.set(0, 1.6, -2);
    // this.scene.add(cube.mesh);
    // this.loop.updatables.push(cube);
  }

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
        console.log(`[World] Secondary structure loaded - cartoon unlocked`);
      } else {
        console.log(
          "[World] No secondary structure available (non-protein or DSSP unavailable)",
        );
      }
    } catch (err) {
      console.warn("[World] Secondary structure fetch failed:", err);
      // Non-fatal, spacefill and ball-stick still work fine
    }
  }

  private async loadTrajectoryFromServer(sessionId: string): Promise<void> {
    try {
      console.log("[World] Polling server for trajectory...");
      // Poll until done, then fetch frames
      await this.sessionManager.pollUntilDone(sessionId, (status) => {
        console.log(`[World] Trajectory status: ${status.trajectoryStatus}`);
      });

      const { frames, secondaryStructure } =
        await this.sessionManager.fetchTrajectoryFrames(sessionId);

      // Load SS into cartoon renderer before frames so TrajectoryPlayer can reference it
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

  resetView(): void {
    console.log("[World] Resetting view to default orientation");
    this.moleculeController.resetTransform();
    // this.camera.position.set(0, 0, 55);
    // this.controls.target.set(0, 0, 0);
    // this.controls.update();
    this.controls.reset();
  }

  // -- Scene helpers: axes & VR room -------------------------------------------------------

  private createSceneAxes(): THREE.Group {
    const group = new THREE.Group();
    // Size in Ångströms — extends well past any typical structure
    const HALF_LEN = 100;

    const addAxis = (direction: [number, number, number], color: number) => {
      const points = [
        new THREE.Vector3(...direction).multiplyScalar(-HALF_LEN),
        new THREE.Vector3(...direction).multiplyScalar(HALF_LEN),
      ];
      group.add(
        new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(points),
          new THREE.LineBasicMaterial({
            color,
            transparent: true,
            opacity: 0.35,
          }),
        ),
      );
    };

    addAxis([1, 0, 0], 0xff4444); // X — red
    addAxis([0, 1, 0], 0x44dd44); // Y — green
    addAxis([0, 0, 1], 0x4488ff); // Z — blue

    return group;
  }

  /**
   * Attaches the axes group to the molecule group with position = molecule centroid.
   * This means axes always appear at the molecule's visual centre regardless of
   * group.position offset or VR scale.
   */
  private attachAxesToMolecule(): void {
    if (!this.axesGroup || !this.moleculeController) return;
    this.axesGroup.position.copy(this.moleculeController.centroid);
    if (this.axesGroup.parent !== this.moleculeController.group) {
      this.moleculeController.group.add(this.axesGroup);
    }
  }

  private toggleAxes(): void {
    this.axesVisible = !this.axesVisible;
    if (this.axesGroup) this.axesGroup.visible = this.axesVisible;
  }

  private createVRRoom(): THREE.Group {
    const roomGroup = new THREE.Group();

    // Grid floor — 12 m × 12 m, 0.5 m cell size, emerald tones
    const grid = new THREE.GridHelper(12, 24, 0x1a4a3a, 0x0d2420);
    const gridMaterials = Array.isArray(grid.material)
      ? (grid.material as THREE.LineBasicMaterial[])
      : [grid.material as THREE.LineBasicMaterial];
    gridMaterials.forEach((m) => {
      m.transparent = true;
      m.opacity = 0.5;
    });
    roomGroup.add(grid);

    // Solid dark floor plane underneath the grid for visual depth
    const floorMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(12, 12),
      new THREE.MeshBasicMaterial({
        color: 0x050f0d,
        transparent: true,
        opacity: 0.7,
      }),
    );
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = -0.002; // just below grid lines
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

  // -- VR molecule controls ---------------------------------------------------------------
  // SELECT (trigger) → grab and move/rotate molecule or panel
  // SQUEEZE (grip) → scale molecule based on distance
  private initVRMoleculeControls(controller: THREE.XRTargetRaySpace): void {
    // SELECT events - move and rotate
    controller.addEventListener("selectstart", (event) =>
      this.onSelectStart(event),
    );
    controller.addEventListener("selectend", (event) =>
      this.onSelectEnd(event),
    );

    // SQUEEZE events - scale
    controller.addEventListener("squeezestart", (event) =>
      this.onSqueezeStart(event),
    );
    controller.addEventListener("squeezeend", (event) =>
      this.onSqueezeEnd(event),
    );
  }

  private onSelectStart(event: any): void {
    const controller = event.target as THREE.XRTargetRaySpace;

    this.tempMatrix.identity().extractRotation(controller.matrixWorld);
    this.controllerRaycaster.ray.origin.setFromMatrixPosition(
      controller.matrixWorld,
    );
    this.controllerRaycaster.ray.direction
      .set(0, 0, -1)
      .applyMatrix4(this.tempMatrix);

    // -- 1. Check UI buttons FIRST (highest priority) --------------------------------
    if (this.vrPanel?.root.visible) {
      const uiMeshTargets: THREE.Object3D[] = [];
      for (const interactable of this.vrPanel.interactables) {
        interactable.block.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) uiMeshTargets.push(obj);
        });
      }

      const uiIntersects = this.controllerRaycaster.intersectObjects(
        uiMeshTargets,
        false,
      );

      if (uiIntersects.length > 0) {
        const hitMesh = uiIntersects[0].object;
        for (const interactable of this.vrPanel.interactables) {
          let isHit = false;
          interactable.block.traverse((obj) => {
            if (obj === hitMesh) isHit = true;
          });
          if (isHit) {
            interactable.onSelect(); // fires btn.userData.click()
            console.log("[World - VR] UI button selected");
            return; // consume event — don't grab molecule or panel
          }
        }
      }
    }

    // -- 2. Build grab targets (molecule + panel background) -------------------------
    const grabTargets: THREE.Object3D[] = [];

    if (this.moleculeController?.group) {
      grabTargets.push(this.moleculeController.group);
    }
    if (this.vrPanel?.root.visible) {
      this.vrPanel.root.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) grabTargets.push(obj);
      });
    }

    const intersections = this.controllerRaycaster.intersectObjects(
      grabTargets,
      true,
    );

    if (intersections.length === 0) return;

    const hitObject = intersections[0].object;

    // -- 3. Grab molecule -----------------------------------------------------------
    const moleculeGroup = this.moleculeController?.group;
    const hitMolecule =
      moleculeGroup &&
      (hitObject === moleculeGroup ||
        moleculeGroup.children.includes(hitObject) ||
        hitObject.parent === moleculeGroup);

    if (hitMolecule) {
      this.moleculeGrabbedBySelect = true;
      this.grabbingController = controller;
      this.initialControllerPosition.setFromMatrixPosition(
        controller.matrixWorld,
      );
      this.initialControllerQuaternion.setFromRotationMatrix(
        controller.matrixWorld,
      );
      this.initialMoleculePosition.copy(moleculeGroup.position);
      this.initialMoleculeRotation.copy(moleculeGroup.rotation);
      console.log("[World - VR] Molecule grabbed by SELECT");
      return;
    }

    // -- 4. Grab panel -------------------------------------------------------------
    if (this.vrPanel?.root.visible) {
      let hitPanel = false;
      this.vrPanel.root.traverse((obj) => {
        if (obj === hitObject) hitPanel = true;
      });

      if (hitPanel) {
        this.panelGrabbedBySelect = true;
        this.grabbingController = controller;
        this.initialControllerPosition.setFromMatrixPosition(
          controller.matrixWorld,
        );
        this.initialControllerQuaternion.setFromRotationMatrix(
          controller.matrixWorld,
        );
        this.initialPanelPosition.copy(this.vrPanel.root.position);
        this.initialPanelRotation.copy(this.vrPanel.root.rotation);
        console.log("[World - VR] Panel grabbed by SELECT");
      }
    }
  }

  private onSelectEnd(event: any): void {
    if (
      this.grabbingController === event.target &&
      this.moleculeGrabbedBySelect
    ) {
      this.moleculeGrabbedBySelect = false;
      this.grabbingController = null;
      console.log("[World - VR] Molecule released from SELECT");
    }
    if (this.grabbingController === event.target && this.panelGrabbedBySelect) {
      this.panelGrabbedBySelect = false;
      this.grabbingController = null;
      console.log("[World - VR] Panel released from SELECT");
    }
  }

  private onSqueezeStart(event: any): void {
    const controller = event.target as THREE.XRTargetRaySpace;

    this.tempMatrix.identity().extractRotation(controller.matrixWorld);
    this.controllerRaycaster.ray.origin.setFromMatrixPosition(
      controller.matrixWorld,
    );
    this.controllerRaycaster.ray.direction
      .set(0, 0, -1)
      .applyMatrix4(this.tempMatrix);

    const interactableObjects: THREE.Object3D[] = [];
    if (this.moleculeController?.group) {
      interactableObjects.push(this.moleculeController.group);
    }

    const intersections = this.controllerRaycaster.intersectObjects(
      interactableObjects,
      true,
    );

    if (intersections.length > 0 && this.moleculeController?.group) {
      const hitObject = intersections[0].object;

      if (
        hitObject === this.moleculeController.group ||
        this.moleculeController.group.children.includes(hitObject) ||
        hitObject.parent === this.moleculeController.group
      ) {
        this.moleculeGrabbedByGrip = true;
        this.grabbingController = controller;

        this.initialControllerPosition.setFromMatrixPosition(
          controller.matrixWorld,
        );
        this.initialControllerDistance =
          this.initialControllerPosition.distanceTo(
            this.moleculeController.group.position,
          );
        this.initialMoleculeScale = this.moleculeController.group.scale.x;

        console.log("[World - VR] Molecule grabbed by SQUEEZE for scaling");
      }
    }
  }

  private onSqueezeEnd(event: any): void {
    if (
      this.grabbingController === event.target &&
      this.moleculeGrabbedByGrip
    ) {
      this.moleculeGrabbedByGrip = false;
      this.grabbingController = null;
      console.log("[World - VR] Molecule released from SQUEEZE");
    }
  }

  private updateRayVisuals(
    ray: THREE.Line,
    intersections: THREE.Intersection[],
  ): void {
    if (!ray.geometry) return;

    const positions = ray.geometry.attributes.position.array as Float32Array;
    const maxDistance = ray.userData.maxDistance || 5;

    if (intersections.length > 0) {
      // Clip ray to first intersection
      const distance = Math.min(intersections[0].distance, maxDistance);
      positions[3] = 0;
      positions[4] = 0;
      positions[5] = -distance;
    } else {
      // Full length ray
      positions[3] = 0;
      positions[4] = 0;
      positions[5] = -maxDistance;
    }

    ray.geometry.attributes.position.needsUpdate = true;
  }

  private addControllerRay(controller: THREE.XRTargetRaySpace): void {
    const rayGeometry = new THREE.BufferGeometry();
    const positions = new Float32Array([0, 0, 0, 0, 0, -5]);
    rayGeometry.setAttribute(
      "position",
      new THREE.BufferAttribute(positions, 3),
    );
    rayGeometry.setDrawRange(0, 2);

    const rayMaterial = new THREE.LineBasicMaterial({
      color: 0xffffff,
      opacity: 0.7,
      transparent: true,
    });
    const rayLine = new THREE.Line(rayGeometry, rayMaterial);
    rayLine.userData.maxDistance = 5;
    rayLine.name = "ray";
    controller.add(rayLine);

    // Store references for both controllers
    if (!this.rayLeft) {
      this.rayLeft = rayLine;
    } else if (!this.rayRight) {
      this.rayRight = rayLine;
    }
  }

  private tickVRPanel(controllers: THREE.XRTargetRaySpace[]): void {
    if (!this.renderer.xr.isPresenting) return; // only run in XR mode

    const xrCamera = this.renderer.xr.getCamera();

    // Replace lines 548-553 with:
    if (!this.panelGrabbedBySelect) {
      xrCamera.getWorldPosition(this.vrPanel.root.position);
      xrCamera.getWorldQuaternion(this.vrPanel.root.quaternion);
      this.vrPanel.root.translateZ(-0.8);
      this.vrPanel.root.translateX(0.4);
    }

    // -- Handle molecule manipulation with SELECT (move + rotate) -------------------------
    if (
      this.moleculeGrabbedBySelect &&
      this.grabbingController &&
      this.moleculeController?.group
    ) {
      const currentControllerPosition = new THREE.Vector3();
      currentControllerPosition.setFromMatrixPosition(
        this.grabbingController.matrixWorld,
      );

      const positionDelta = currentControllerPosition
        .clone()
        .sub(this.initialControllerPosition);
      this.moleculeController.group.position
        .copy(this.initialMoleculePosition)
        .add(positionDelta.multiplyScalar(10)); // amplify movement for better VR feel

      // Rotate based on controller rotation
      const currentControllerQuaternion = new THREE.Quaternion();
      currentControllerQuaternion.setFromRotationMatrix(
        this.grabbingController.matrixWorld,
      );

      const rotationDelta = new THREE.Quaternion();
      rotationDelta
        .copy(currentControllerQuaternion)
        .multiply(this.initialControllerQuaternion.clone().invert());

      const rotationEuler = new THREE.Euler().setFromQuaternion(rotationDelta);
      this.moleculeController.group.rotation.set(
        this.initialMoleculeRotation.x + rotationEuler.x,
        this.initialMoleculeRotation.y + rotationEuler.y,
        this.initialMoleculeRotation.z + rotationEuler.z,
      );
    }

    // -- Handle panel manipulation with SELECT (move + rotate) -------------------------
    if (
      this.panelGrabbedBySelect &&
      this.grabbingController &&
      this.vrPanel?.root
    ) {
      const currentControllerPosition = new THREE.Vector3();
      currentControllerPosition.setFromMatrixPosition(
        this.grabbingController.matrixWorld,
      );

      const positionDelta = currentControllerPosition
        .clone()
        .sub(this.initialControllerPosition);
      this.vrPanel.root.position
        .copy(this.initialPanelPosition)
        .add(positionDelta.multiplyScalar(5)); // amplify movement for better VR feel

      // Rotate based on controller rotation
      const currentControllerQuaternion = new THREE.Quaternion();
      currentControllerQuaternion.setFromRotationMatrix(
        this.grabbingController.matrixWorld,
      );

      const rotationDelta = new THREE.Quaternion();
      rotationDelta
        .copy(currentControllerQuaternion)
        .multiply(this.initialControllerQuaternion.clone().invert());

      const rotationEuler = new THREE.Euler().setFromQuaternion(rotationDelta);
      this.vrPanel.root.rotation.set(
        this.initialPanelRotation.x + rotationEuler.x,
        this.initialPanelRotation.y + rotationEuler.y,
        this.initialPanelRotation.z + rotationEuler.z,
      );
    }

    // -- Handle molecule scaling with SQUEEZE ------------------------------------------------
    if (
      this.moleculeGrabbedByGrip &&
      this.grabbingController &&
      this.moleculeController?.group
    ) {
      const currentControllerPosition = new THREE.Vector3();
      currentControllerPosition.setFromMatrixPosition(
        this.grabbingController.matrixWorld,
      );
      const currentDistance = currentControllerPosition.distanceTo(
        this.moleculeController.group.position,
      );
      const scaleFactor =
        (currentDistance / this.initialControllerDistance) * 5;
      const newScale = Math.max(
        0.1,
        Math.min(10, this.initialMoleculeScale * scaleFactor),
      );
      this.moleculeController.group.scale.setScalar(newScale);
    }

    // -- Update ray visuals for all controllers ---------------------------------------------
    const interactableObjects: THREE.Object3D[] = [];

    if (this.moleculeController?.group) {
      interactableObjects.push(this.moleculeController.group);
    }

    if (this.vrPanel?.root.visible) {
      this.vrPanel.root.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          interactableObjects.push(obj);
        }
      });
    }

    controllers.forEach((controller, index) => {
      this.tempMatrix.identity().extractRotation(controller.matrixWorld);
      this.controllerRaycaster.ray.origin.setFromMatrixPosition(
        controller.matrixWorld,
      );
      this.controllerRaycaster.ray.direction
        .set(0, 0, -1)
        .applyMatrix4(this.tempMatrix);

      const ray = index === 0 ? this.rayLeft : this.rayRight;
      if (ray) {
        const intersections = this.controllerRaycaster.intersectObjects(
          interactableObjects,
          true,
        );
        this.updateRayVisuals(ray, intersections);
      }
    });

    // -- VR panel raycasting for UI interaction ---------------------------------------------------------------
    if (!this.vrPanel) return;

    const raycaster = new THREE.Raycaster();

    // Collect all mesh children of interactable blocks in the VR panel for raycasting
    const meshTargets: THREE.Object3D[] = [];
    for (const item of this.vrPanel.interactables) {
      item.block.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) meshTargets.push(obj);
      });
    }

    // Reset all to idle
    for (const interactable of this.vrPanel.interactables) {
      interactable.block.userData.unhover?.();
    }

    // Check intersections for each controller
    for (const controller of controllers) {
      const origin = new THREE.Vector3();
      const direction = new THREE.Vector3();

      controller.getWorldPosition(origin);
      controller.getWorldDirection(direction);
      raycaster.set(origin, direction);

      const intersects = raycaster.intersectObjects(meshTargets, false);

      if (intersects.length > 0) {
        // Find which interactable owns the hit mesh
        const hitMesh = intersects[0].object;
        for (const interactable of this.vrPanel.interactables) {
          let isHit = false;
          interactable.block.traverse((obj) => {
            if (obj === hitMesh) isHit = true;
          });
          if (isHit) {
            interactable.block.userData.hover?.();
            break;
          }
        }
        break;
      }
    }
  }

  private addDevCredit(container: HTMLElement): void {
    const ele = document.createElement("div");
    ele.textContent = "MolecularVR by Purva Rana, 2026";
    Object.assign(ele.style, {
      position: "absolute",
      bottom: "28px",
      left: "24px",
      fontSize: "11px",
      fontFamily: "system-ui, sans-serif",
      color: "rgb(141, 155, 158)", // #859397
      letterSpacing: "0.06em",
      userSelect: "none",
      pointerEvents: "none",
      zIndex: "99",
    });
    container.appendChild(ele);
  }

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

  // Clean up resources and event listeners when the world is disposed
  dispose(): void {
    this.loop.stop();
    this.interaction?.dispose();
    this.keyboard?.dispose();
    this.moleculeController?.dispose();
    this.vrPanel?.dispose();
    this.ui?.dispose();
    this.controls.dispose();
    this.renderer.dispose();
    this.VRButton?.remove();
    window.removeEventListener("resize", this.onResizeBound);
  }
}
