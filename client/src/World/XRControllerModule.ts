/**
 * XRControllerModule.ts
 *
 * All WebXR controller interaction logic extracted from World.ts.
 *
 * Responsibilities:
 *   - Controller setup (rays, event listeners)
 *   - SELECT → grab + rotate molecule or panel
 *   - SQUEEZE → scale molecule or panel (distance-based)
 *   - Molecule spawn positioning on session start
 *   - HUD show/hide menu button (tick-positioned, top-right corner of FOV)
 *   - Panel hover highlighting each frame
 *   - isDescendantOf() for full-depth hit detection across atom / bond / cartoon meshes
 *
 * Wiring in World.ts:
 *   const [ctrl0, ctrl1] = this.xrModule.setupControllersOnce();
 *   scene.add(ctrl0, ctrl1);
 *   interaction.initXRController(ctrl0);
 *   interaction.initXRController(ctrl1);
 *   loop.updatables.push({ tick: () => this.xrModule.tick() });
 *
 * On each molecule/panel swap:
 *   xrModule.setMoleculeController(newController);
 *   xrModule.setVRPanel(newPanel);
 *
 * On session events (World.ts):
 *   renderer.xr.addEventListener("sessionstart", () => xrModule.onSessionStart(renderer.xr.getCamera()));
 *   renderer.xr.addEventListener("sessionend", () => xrModule.onSessionEnd());
 */

import * as THREE from "three";
import ThreeMeshUI from "three-mesh-ui";
import type { MoleculeController } from "./MoleculeController";
import type { MolecularUIPanel } from "../ui/MolecularUIPanel";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Fallback standing eye height when the XR runtime reports camera y < 0.5 m.
 *  Happens with 'local' (non-floor-anchored) reference space on some runtimes. */
const VR_STANDING_EYE_HEIGHT_M = 1.6;

/** Ångström → metre. 50 Å protein × 0.025 ≈ 1.25 m diameter at 1.5 m distance
 *  subtends ~45° on a 100° FOV headset — roughly half the FOV. */
const VR_MOLECULE_SCALE = 0.025;

/** Distance in front of the user where the molecule centroid spawns. */
const VR_MOLECULE_FORWARD_M = 1.5;

/** HUD button offset in camera space (top-right corner of FOV). */
const HUD_FORWARD_M = 0.55;
const HUD_RIGHT_M = 0.20;
const HUD_UP_M = 0.11;

const FONT_JSON = "/fonts/JetBrainsMono-Regular-msdf.json";
const FONT_PNG = "/fonts/JetBrainsMono-Regular.png";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Returns true if `target` is `ancestor` or any descendant of it.
 * Fixes the previous two-level-only check that missed cartoon submeshes
 * (CartoonRenderer.mesh is a Group whose children are the rendered meshes).
 */
function isDescendantOf(
  target: THREE.Object3D,
  ancestor: THREE.Object3D,
): boolean {
  let current: THREE.Object3D | null = target;
  while (current !== null) {
    if (current === ancestor) return true;
    current = current.parent;
  }
  return false;
}

// ---------------------------------------------------------------------------
// XRControllerModule
// ---------------------------------------------------------------------------

export class XRControllerModule {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;

  // Live references — swapped on each molecule reload
  private moleculeController: MoleculeController | null = null;
  private vrPanel: MolecularUIPanel | null = null;

  // XR controllers (created once; exist for the lifetime of the renderer)
  private xrController0!: THREE.XRTargetRaySpace;
  private xrController1!: THREE.XRTargetRaySpace;
  private controllersReady = false;

  // Visual pointer rays
  private rayLeft: THREE.Line | null = null;
  private rayRight: THREE.Line | null = null;

  // Grab state — SELECT (move + rotate)
  private moleculeGrabbedBySelect = false;
  private panelGrabbedBySelect = false;
  private grabbingSelectController: THREE.XRTargetRaySpace | null = null;
  private initialSelectControllerPosition = new THREE.Vector3();
  private initialSelectControllerQuaternion = new THREE.Quaternion();
  private initialMoleculePosition = new THREE.Vector3();
  private initialMoleculeRotation = new THREE.Euler();
  private initialPanelPosition = new THREE.Vector3();
  private initialPanelRotation = new THREE.Euler();

  // Grab state — SQUEEZE (scale)
  private moleculeGrabbedByGrip = false;
  private panelGrabbedByGrip = false;
  private grabbingGripController: THREE.XRTargetRaySpace | null = null;
  private initialGripControllerPosition = new THREE.Vector3();
  private initialGripDistance = 0;
  private initialMoleculeScale = 1;
  private initialPanelScale = 1;

  // Shared raycaster
  private tempMatrix = new THREE.Matrix4();
  private controllerRaycaster = new THREE.Raycaster();

  // HUD show/hide button — tick-positioned at top-right of FOV
  private hudMenuButton: ThreeMeshUI.Block | null = null;
  private hudMenuLabelText: ThreeMeshUI.Text | null = null;

  // XR camera reference (valid only during a session)
  private xrCamera: THREE.Camera | null = null;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
    this.renderer = renderer;
    this.scene = scene;
  }

  // ---------------------------------------------------------------------------
  // External API
  // ---------------------------------------------------------------------------

  setMoleculeController(mc: MoleculeController): void {
    this.moleculeController = mc;
  }

  setVRPanel(panel: MolecularUIPanel): void {
    this.vrPanel = panel;
  }

  /**
   * Creates both XR controllers and wires all event listeners.
   * Idempotent — safe to call on every World.init() reload; only runs once.
   * Caller must scene.add() both returned controllers.
   */
  setupControllersOnce(): [THREE.XRTargetRaySpace, THREE.XRTargetRaySpace] {
    if (this.controllersReady) {
      return [this.xrController0, this.xrController1];
    }

    this.xrController0 = this.renderer.xr.getController(0);
    this.xrController1 = this.renderer.xr.getController(1);

    for (const controller of [this.xrController0, this.xrController1]) {
      controller.addEventListener("selectstart", (e) =>
        this.onSelectStart(e as any),
      );
      controller.addEventListener("selectend", (e) =>
        this.onSelectEnd(e as any),
      );
      controller.addEventListener("squeezestart", (e) =>
        this.onSqueezeStart(e as any),
      );
      controller.addEventListener("squeezeend", (e) =>
        this.onSqueezeEnd(e as any),
      );
      this.addControllerRay(controller);
    }

    // Build HUD button — hidden until a VR session starts
    this.hudMenuButton = this.buildHUDMenuButton();
    this.scene.add(this.hudMenuButton);
    this.hudMenuButton.visible = false;

    this.controllersReady = true;
    return [this.xrController0, this.xrController1];
  }

  /** Call from renderer.xr sessionstart. */
  onSessionStart(xrCamera: THREE.Camera): void {
    this.xrCamera = xrCamera;
    this.spawnMolecule(xrCamera);

    if (this.vrPanel) {
      this.vrPanel.placeVR(this.scene, xrCamera);
      this.vrPanel.show();
      void this.vrPanel.waitForFonts();
    }

    if (this.hudMenuButton) {
      this.hudMenuButton.visible = true;
      this.hudMenuButton.scale.setScalar(1);
    }
    this.updateHUDLabel();
  }

  /** Call from renderer.xr sessionend. */
  onSessionEnd(): void {
    this.xrCamera = null;

    if (this.hudMenuButton) this.hudMenuButton.visible = false;

    // Release any live grabs so they don't bleed into the next session
    this.moleculeGrabbedBySelect = false;
    this.panelGrabbedBySelect = false;
    this.moleculeGrabbedByGrip = false;
    this.panelGrabbedByGrip = false;
    this.grabbingSelectController = null;
    this.grabbingGripController = null;
  }

  /** Add to loop.updatables — runs every frame. */
  tick(): void {
    if (!this.renderer.xr.isPresenting) return;
    if (!this.xrCamera) return;

    this.tickHUDButton();
    this.applyMoleculeSelectTransform();
    this.applyPanelSelectTransform();
    this.applyMoleculeScaleTransform();
    this.applyPanelScaleTransform();
    this.updateRays();
    this.updatePanelHover();
  }

  dispose(): void {
    if (this.hudMenuButton) {
      this.hudMenuButton.traverse((child) => {
        const mesh = child as THREE.Mesh;
        mesh.geometry?.dispose();
        (mesh.material as THREE.Material)?.dispose();
      });
      this.hudMenuButton.parent?.remove(this.hudMenuButton);
      this.hudMenuButton = null;
    }
  }

  // ---------------------------------------------------------------------------
  // Molecule spawn
  // ---------------------------------------------------------------------------

  private spawnMolecule(xrCamera: THREE.Camera): void {
    if (!this.moleculeController) return;

    const cameraPosition = new THREE.Vector3();
    xrCamera.getWorldPosition(cameraPosition);

    // Horizontal-only forward so molecule stays at a fixed height regardless of head pitch
    const cameraForward = new THREE.Vector3(0, 0, -1)
      .applyQuaternion(xrCamera.quaternion)
      .setY(0)
      .normalize();

    const spawnPosition = cameraPosition
      .clone()
      .addScaledVector(cameraForward, VR_MOLECULE_FORWARD_M);

    // Clamp to a sane standing eye height — xrCamera.y is near-zero with 'local' reference space
    const eyeHeight =
      cameraPosition.y > 0.5 ? cameraPosition.y : VR_STANDING_EYE_HEIGHT_M;
    spawnPosition.y = eyeHeight - 0.15;

    const centroid = this.moleculeController.centroid;
    this.moleculeController.group.scale.setScalar(VR_MOLECULE_SCALE);
    this.moleculeController.group.position.set(
      spawnPosition.x - VR_MOLECULE_SCALE * centroid.x,
      spawnPosition.y - VR_MOLECULE_SCALE * centroid.y,
      spawnPosition.z - VR_MOLECULE_SCALE * centroid.z,
    );
  }

  // ---------------------------------------------------------------------------
  // HUD button
  // ---------------------------------------------------------------------------

  private buildHUDMenuButton(): ThreeMeshUI.Block {
    const btn = new ThreeMeshUI.Block({
      width: 0.095,
      height: 0.034,
      padding: 0.006,
      borderRadius: 0.004,
      borderWidth: 0.001,
      borderOpacity: 1,
      borderColor: new THREE.Color(0x333534),
      backgroundColor: new THREE.Color(0x1a1c1b),
      backgroundOpacity: 0.92,
      fontFamily: FONT_JSON,
      fontTexture: FONT_PNG,
      justifyContent: "center",
      alignItems: "center",
    } as any);

    this.hudMenuLabelText = new ThreeMeshUI.Text({
      content: "HIDE MENU",
      fontSize: 0.011,
      fontColor: new THREE.Color(0xe2e3e0),
    } as any);

    btn.add(this.hudMenuLabelText);

    btn.userData = {
      hover: () => (btn as any).set({ backgroundOpacity: 0.5 }),
      unhover: () => (btn as any).set({ backgroundOpacity: 0.92 }),
    };

    return btn;
  }

  /** Update HUD button label to reflect current panel state. */
  private updateHUDLabel(): void {
    if (!this.hudMenuLabelText || !this.vrPanel) return;
    const label = this.vrPanel.root.visible ? "HIDE MENU" : "SHOW MENU";
    (this.hudMenuLabelText as any).set({ content: label });
  }

  /** Tick-position the HUD button relative to camera so it stays in the top-right corner of FOV. */
  private tickHUDButton(): void {
    if (!this.hudMenuButton?.visible || !this.xrCamera) return;
    this.xrCamera.getWorldPosition(this.hudMenuButton.position);
    this.xrCamera.getWorldQuaternion(this.hudMenuButton.quaternion);
    this.hudMenuButton.translateZ(-HUD_FORWARD_M);
    this.hudMenuButton.translateX(HUD_RIGHT_M);
    this.hudMenuButton.translateY(HUD_UP_M);
  }

  private toggleMenu(): void {
    if (!this.vrPanel || !this.xrCamera) return;

    if (this.vrPanel.root.visible) {
      this.vrPanel.hide();
    } else {
      // Respawn at current camera position and force layout reflow
      this.vrPanel.placeVR(this.scene, this.xrCamera);
      this.vrPanel.show();
      void this.vrPanel.waitForFonts();
    }
    this.updateHUDLabel();
  }

  // ---------------------------------------------------------------------------
  // SELECT events (grab + rotate)
  // ---------------------------------------------------------------------------

  private onSelectStart(event: { target: THREE.XRTargetRaySpace }): void {
    const controller = event.target;
    this.setupRaycasterFromController(controller);

    // Priority 1: HUD button
    if (this.hudMenuButton?.visible) {
      const hudHits = this.controllerRaycaster.intersectObject(
        this.hudMenuButton,
        true,
      );
      if (hudHits.length > 0) {
        this.hudMenuButton.userData.hover?.();
        this.toggleMenu();
        return;
      }
    }

    // Priority 2: VR panel UI buttons
    if (this.vrPanel?.root.visible) {
      const panelMeshTargets: THREE.Object3D[] = [];
      for (const interactable of this.vrPanel.interactables) {
        interactable.block.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) panelMeshTargets.push(obj);
        });
      }

      const uiHits = this.controllerRaycaster.intersectObjects(
        panelMeshTargets,
        false,
      );
      if (uiHits.length > 0) {
        const hitMesh = uiHits[0].object;
        for (const interactable of this.vrPanel.interactables) {
          let isHit = false;
          interactable.block.traverse((obj) => {
            if (obj === hitMesh) isHit = true;
          });
          if (isHit) {
            interactable.onSelect();
            return; // consumed — don't also grab
          }
        }
      }
    }

    // Priority 3: grab molecule or panel background
    const grabTargets: THREE.Object3D[] = [];
    if (this.moleculeController?.group)
      grabTargets.push(this.moleculeController.group);
    if (this.vrPanel?.root.visible) {
      this.vrPanel.root.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) grabTargets.push(obj);
      });
    }

    const hits = this.controllerRaycaster.intersectObjects(grabTargets, true);
    if (hits.length === 0) return;

    const hitObject = hits[0].object;
    const moleculeGroup = this.moleculeController?.group;

    if (moleculeGroup && isDescendantOf(hitObject, moleculeGroup)) {
      this.beginMoleculeSelectGrab(controller, moleculeGroup);
      return;
    }

    if (
      this.vrPanel?.root.visible &&
      isDescendantOf(
        hitObject,
        this.vrPanel.root as unknown as THREE.Object3D,
      )
    ) {
      this.beginPanelSelectGrab(controller);
    }
  }

  private onSelectEnd(event: { target: THREE.XRTargetRaySpace }): void {
    if (this.grabbingSelectController !== event.target) return;
    this.moleculeGrabbedBySelect = false;
    this.panelGrabbedBySelect = false;
    this.grabbingSelectController = null;
  }

  private beginMoleculeSelectGrab(
    controller: THREE.XRTargetRaySpace,
    moleculeGroup: THREE.Group,
  ): void {
    this.moleculeGrabbedBySelect = true;
    this.grabbingSelectController = controller;
    this.initialSelectControllerPosition.setFromMatrixPosition(
      controller.matrixWorld,
    );
    this.initialSelectControllerQuaternion.setFromRotationMatrix(
      controller.matrixWorld,
    );
    this.initialMoleculePosition.copy(moleculeGroup.position);
    this.initialMoleculeRotation.copy(moleculeGroup.rotation);
  }

  private beginPanelSelectGrab(controller: THREE.XRTargetRaySpace): void {
    if (!this.vrPanel) return;
    this.panelGrabbedBySelect = true;
    this.grabbingSelectController = controller;
    this.initialSelectControllerPosition.setFromMatrixPosition(
      controller.matrixWorld,
    );
    this.initialSelectControllerQuaternion.setFromRotationMatrix(
      controller.matrixWorld,
    );
    this.initialPanelPosition.copy(this.vrPanel.root.position);
    this.initialPanelRotation.copy(this.vrPanel.root.rotation);
  }

  // ---------------------------------------------------------------------------
  // SQUEEZE events (scale)
  // ---------------------------------------------------------------------------

  private onSqueezeStart(event: { target: THREE.XRTargetRaySpace }): void {
    const controller = event.target;
    this.setupRaycasterFromController(controller);

    // Try molecule first
    if (this.moleculeController?.group) {
      const moleculeHits = this.controllerRaycaster.intersectObjects(
        [this.moleculeController.group],
        true,
      );
      if (
        moleculeHits.length > 0 &&
        isDescendantOf(moleculeHits[0].object, this.moleculeController.group)
      ) {
        this.beginMoleculeGripScale(controller);
        return;
      }
    }

    // Then try panel
    if (this.vrPanel?.root.visible) {
      const panelHits = this.controllerRaycaster.intersectObjects(
        [this.vrPanel.root as unknown as THREE.Object3D],
        true,
      );
      if (
        panelHits.length > 0 &&
        isDescendantOf(
          panelHits[0].object,
          this.vrPanel.root as unknown as THREE.Object3D,
        )
      ) {
        this.beginPanelGripScale(controller);
      }
    }
  }

  private onSqueezeEnd(event: { target: THREE.XRTargetRaySpace }): void {
    if (this.grabbingGripController !== event.target) return;
    this.moleculeGrabbedByGrip = false;
    this.panelGrabbedByGrip = false;
    this.grabbingGripController = null;
  }

  private beginMoleculeGripScale(controller: THREE.XRTargetRaySpace): void {
    if (!this.moleculeController) return;
    this.moleculeGrabbedByGrip = true;
    this.grabbingGripController = controller;
    this.initialGripControllerPosition.setFromMatrixPosition(
      controller.matrixWorld,
    );
    this.initialGripDistance = this.initialGripControllerPosition.distanceTo(
      this.moleculeController.group.position,
    );
    this.initialMoleculeScale = this.moleculeController.group.scale.x;
  }

  private beginPanelGripScale(controller: THREE.XRTargetRaySpace): void {
    if (!this.vrPanel) return;
    this.panelGrabbedByGrip = true;
    this.grabbingGripController = controller;
    this.initialGripControllerPosition.setFromMatrixPosition(
      controller.matrixWorld,
    );
    this.initialGripDistance = this.initialGripControllerPosition.distanceTo(
      this.vrPanel.root.position,
    );
    this.initialPanelScale = this.vrPanel.root.scale.x;
  }

  // ---------------------------------------------------------------------------
  // Per-frame transform application
  // ---------------------------------------------------------------------------

  private applyMoleculeSelectTransform(): void {
    if (
      !this.moleculeGrabbedBySelect ||
      !this.grabbingSelectController ||
      !this.moleculeController?.group
    )
      return;

    const currentPosition = new THREE.Vector3().setFromMatrixPosition(
      this.grabbingSelectController.matrixWorld,
    );
    const positionDelta = currentPosition
      .clone()
      .sub(this.initialSelectControllerPosition);
    this.moleculeController.group.position
      .copy(this.initialMoleculePosition)
      .add(positionDelta.multiplyScalar(10));

    const currentQuat = new THREE.Quaternion().setFromRotationMatrix(
      this.grabbingSelectController.matrixWorld,
    );
    const rotationDelta = currentQuat.multiply(
      this.initialSelectControllerQuaternion.clone().invert(),
    );
    const rotEuler = new THREE.Euler().setFromQuaternion(rotationDelta);
    this.moleculeController.group.rotation.set(
      this.initialMoleculeRotation.x + rotEuler.x,
      this.initialMoleculeRotation.y + rotEuler.y,
      this.initialMoleculeRotation.z + rotEuler.z,
    );
  }

  private applyPanelSelectTransform(): void {
    if (
      !this.panelGrabbedBySelect ||
      !this.grabbingSelectController ||
      !this.vrPanel?.root
    )
      return;

    const currentPosition = new THREE.Vector3().setFromMatrixPosition(
      this.grabbingSelectController.matrixWorld,
    );
    const positionDelta = currentPosition
      .clone()
      .sub(this.initialSelectControllerPosition);
    this.vrPanel.root.position
      .copy(this.initialPanelPosition)
      .add(positionDelta.multiplyScalar(5));

    const currentQuat = new THREE.Quaternion().setFromRotationMatrix(
      this.grabbingSelectController.matrixWorld,
    );
    const rotationDelta = currentQuat.multiply(
      this.initialSelectControllerQuaternion.clone().invert(),
    );
    const rotEuler = new THREE.Euler().setFromQuaternion(rotationDelta);
    this.vrPanel.root.rotation.set(
      this.initialPanelRotation.x + rotEuler.x,
      this.initialPanelRotation.y + rotEuler.y,
      this.initialPanelRotation.z + rotEuler.z,
    );
  }

  private applyMoleculeScaleTransform(): void {
    if (
      !this.moleculeGrabbedByGrip ||
      !this.grabbingGripController ||
      !this.moleculeController?.group
    )
      return;

    const currentPosition = new THREE.Vector3().setFromMatrixPosition(
      this.grabbingGripController.matrixWorld,
    );
    const currentDistance = currentPosition.distanceTo(
      this.moleculeController.group.position,
    );
    const scaleFactor = (currentDistance / this.initialGripDistance) * 5;
    const newScale = Math.max(
      0.1,
      Math.min(10, this.initialMoleculeScale * scaleFactor),
    );
    this.moleculeController.group.scale.setScalar(newScale);
  }

  private applyPanelScaleTransform(): void {
    if (
      !this.panelGrabbedByGrip ||
      !this.grabbingGripController ||
      !this.vrPanel?.root
    )
      return;

    const currentPosition = new THREE.Vector3().setFromMatrixPosition(
      this.grabbingGripController.matrixWorld,
    );
    const currentDistance = currentPosition.distanceTo(
      this.vrPanel.root.position,
    );
    const scaleFactor = (currentDistance / this.initialGripDistance) * 5;
    const newScale = Math.max(
      0.3,
      Math.min(3, this.initialPanelScale * scaleFactor),
    );
    this.vrPanel.root.scale.setScalar(newScale);
  }

  // ---------------------------------------------------------------------------
  // Ray visuals
  // ---------------------------------------------------------------------------

  private setupRaycasterFromController(
    controller: THREE.XRTargetRaySpace,
  ): void {
    this.tempMatrix.identity().extractRotation(controller.matrixWorld);
    this.controllerRaycaster.ray.origin.setFromMatrixPosition(
      controller.matrixWorld,
    );
    this.controllerRaycaster.ray.direction
      .set(0, 0, -1)
      .applyMatrix4(this.tempMatrix);
  }

  private addControllerRay(controller: THREE.XRTargetRaySpace): void {
    const geometry = new THREE.BufferGeometry();
    const positions = new Float32Array([0, 0, 0, 0, 0, -5]);
    geometry.setAttribute(
      "position",
      new THREE.BufferAttribute(positions, 3),
    );
    geometry.setDrawRange(0, 2);

    const rayLine = new THREE.Line(
      geometry,
      new THREE.LineBasicMaterial({
        color: 0xffffff,
        opacity: 0.7,
        transparent: true,
      }),
    );
    rayLine.userData.maxDistance = 5;
    rayLine.name = "ray";
    controller.add(rayLine);

    if (!this.rayLeft) this.rayLeft = rayLine;
    else if (!this.rayRight) this.rayRight = rayLine;
  }

  private updateRays(): void {
    const controllers = [this.xrController0, this.xrController1];
    const rays = [this.rayLeft, this.rayRight];

    const interactableObjects: THREE.Object3D[] = [];
    if (this.moleculeController?.group)
      interactableObjects.push(this.moleculeController.group);
    if (this.vrPanel?.root.visible)
      this.vrPanel.root.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) interactableObjects.push(obj);
      });
    if (this.hudMenuButton?.visible)
      interactableObjects.push(this.hudMenuButton);

    controllers.forEach((controller, index) => {
      this.setupRaycasterFromController(controller);
      const ray = rays[index];
      if (!ray?.geometry) return;

      const hits = this.controllerRaycaster.intersectObjects(
        interactableObjects,
        true,
      );
      const maxDistance = ray.userData.maxDistance || 5;
      const clipDistance =
        hits.length > 0
          ? Math.min(hits[0].distance, maxDistance)
          : maxDistance;

      const positions = ray.geometry.attributes.position
        .array as Float32Array;
      positions[3] = 0;
      positions[4] = 0;
      positions[5] = -clipDistance;
      ray.geometry.attributes.position.needsUpdate = true;
    });
  }

  // ---------------------------------------------------------------------------
  // Panel hover (runs each frame)
  // ---------------------------------------------------------------------------

  private updatePanelHover(): void {
    if (!this.vrPanel) return;

    const meshTargets: THREE.Object3D[] = [];
    for (const interactable of this.vrPanel.interactables) {
      interactable.block.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) meshTargets.push(obj);
      });
    }

    // Reset all hover states
    for (const interactable of this.vrPanel.interactables) {
      interactable.block.userData.unhover?.();
    }
    this.hudMenuButton?.userData.unhover?.();

    const raycaster = new THREE.Raycaster();

    for (const controller of [this.xrController0, this.xrController1]) {
      const origin = new THREE.Vector3();
      const direction = new THREE.Vector3();
      controller.getWorldPosition(origin);
      controller.getWorldDirection(direction);
      raycaster.set(origin, direction);

      // HUD button hover
      if (this.hudMenuButton?.visible) {
        const hudHits = raycaster.intersectObject(this.hudMenuButton, true);
        if (hudHits.length > 0) {
          this.hudMenuButton.userData.hover?.();
        }
      }

      // Panel button hover
      const hits = raycaster.intersectObjects(meshTargets, false);
      if (hits.length > 0) {
        const hitMesh = hits[0].object;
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
}