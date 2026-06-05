import * as THREE from "three";
import type { UIButton } from "../ui/MolecularUIPanel";

export class InteractionSystem {
  private raycaster = new THREE.Raycaster();
  private mouse = new THREE.Vector2();

  private atomMesh!: THREE.InstancedMesh;
  private onSelect?: (index: number | null) => void;

  private camera: THREE.Camera;
  private domElement: HTMLElement;
  private getVRPanelInteractables: (() => UIButton[]) | null = null;

  constructor(camera: THREE.Camera, domElement: HTMLElement) {
    this.camera = camera;
    this.domElement = domElement;
  }

  initialize(
    atomMesh: THREE.InstancedMesh,
    onSelect?: (index: number | null) => void,
  ): void {
    this.atomMesh = atomMesh;
    this.onSelect = onSelect;
    this.domElement.addEventListener("pointerdown", this.handlePointerDown);
  }

  // -- VR controller support --------------------------------------------------
  //
  // Call this after initialize() and pass the XR controller object from:
  //   renderer.xr.getController(0)
  //
  // The controller fires a 'select' event (trigger press) which we use to cast
  // a ray from the controller's world position in its facing direction.
  //
  // Example in World.ts:
  //   const ctrl = this.renderer.xr.getController(0);
  //   this.scene.add(ctrl);
  //   this.interaction.initXRController(ctrl);
  //

  /**
   * Updates the raycasting target and selection callback for a new molecule load.
   * Must be called after every loadFromFile so clicks hit the new mesh and invoke
   * the new MoleculeController's handleAtomSelection instead of the old disposed one.
   */
  updateTarget(
    atomMesh: THREE.InstancedMesh,
    onSelect: (index: number | null) => void,
  ): void {
    this.atomMesh = atomMesh;
    this.onSelect = onSelect;
  }

  initXRController(controller: THREE.XRTargetRaySpace): void {
    const origin = new THREE.Vector3();
    const direction = new THREE.Vector3();

    controller.addEventListener("select", () => {
      controller.getWorldPosition(origin);
      // getWorldDirection returns the -Z direction of the controller in world space
      controller.getWorldDirection(direction);

      this.raycaster.set(origin, direction);
      const intersects = this.raycaster.intersectObject(this.atomMesh);

      if (intersects.length === 0) {
        this.onSelect?.(null);
        return;
      }

      const hit = intersects[0];
      if (hit.instanceId !== undefined) {
        this.onSelect?.(hit.instanceId);
      }
    });
  }

  /**
   * Provide a getter for the VR panel interactables so desktop mouse clicks
   * can fire button callbacks directly (no XR controller needed).
   * The getter is called per-click so it always reflects the current panel state
   * after rebuilds.
   */
  setVRPanelInteractables(getter: () => UIButton[]): void {
    this.getVRPanelInteractables = getter;
  }

  dispose(): void {
    this.domElement.removeEventListener("pointerdown", this.handlePointerDown);
  }

  // -- Desktop raycasting support --------------------------------------------------
  private handlePointerDown = (event: PointerEvent) => {
    this.mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
    this.mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;

    this.raycaster.setFromCamera(this.mouse, this.camera);

    // -- VR panel buttons (highest priority, same as in VR) --------------------
    if (this.getVRPanelInteractables) {
      const interactables = this.getVRPanelInteractables();
      const panelMeshes: THREE.Object3D[] = [];
      for (const item of interactables) {
        item.block.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) panelMeshes.push(obj);
        });
      }
      const panelHits = this.raycaster.intersectObjects(panelMeshes, false);
      if (panelHits.length > 0) {
        const hitMesh = panelHits[0].object;
        for (const item of interactables) {
          let isHit = false;
          item.block.traverse((obj) => {
            if (obj === hitMesh) isHit = true;
          });
          if (isHit) {
            item.onSelect();
            return; // consume — don't also select an atom behind the panel
          }
        }
      }
    }

    // -- Atom selection --------------------------------------------------------
    const intersects = this.raycaster.intersectObject(this.atomMesh);

    if (intersects.length === 0) {
      this.onSelect?.(null);
      return;
    }

    const hit = intersects[0];
    if (hit.instanceId !== undefined) {
      this.onSelect?.(hit.instanceId);
    }
  };
}
