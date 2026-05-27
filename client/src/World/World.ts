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

const VR_PANEL_POS = new THREE.Vector3(0, 1.35, -2.5); // right of molecule, eye height
const VR_PANEL_ROT_Y = -0.3; // slight inward angle toward viewer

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
    this.vrPanel = new MolecularUIPanel(
      this.moleculeController,
      this.scene,
      {
        ambient: this.ambient,
        hemi: this.hemi,
        keyLight: this.keyLight,
      },
      // trajectoryPlayer,       // trajectoryPlayer wired in later via loadTrajectoryFromServer
    );
    this.scene.add(this.vrPanel.root);
    this.vrPanel.placeInWorld(VR_PANEL_POS, VR_PANEL_ROT_Y);
    this.vrPanel.hide(); // start hidden, shown on XR session start
    await this.vrPanel.waitForFonts();
    this.vrPanel.build();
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

      // Hide DOM controls - invisible inside a headset.
      // this.ui.setDOMPanelVisible(true);
      this.controls.enabled = false;
      this.vrPanel.show();

      // Position camera reference so molecule is in front, not inside
      this.moleculeController.group.position.set(20, 1.2, -10.0);
    });

    this.renderer.xr.addEventListener("sessionend", () => {
      console.log("[World] XR session ended");
      // this.ui.setDOMPanelVisible(true);
      this.controls.enabled = true;

      // Detach panel from camera and hide
      this.camera.remove(this.vrPanel.root);
      this.vrPanel.hide();

      // Restore molecule position for desktop mode
      this.moleculeController.group.position.set(0, 0, 0);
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
    // this.keyboard.setTrajectoryPlayer(trajectoryPlayer);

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
      // this.vrPanel?.setTrajectoryPlayer(trajectoryPlayer); // uncomment when VR panel supports late binding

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
