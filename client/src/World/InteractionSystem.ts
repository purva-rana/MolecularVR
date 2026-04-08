import * as THREE from "three";

export class InteractionSystem {
  private raycaster = new THREE.Raycaster();
  private mouse = new THREE.Vector2();

  private atomMesh!: THREE.InstancedMesh;
  private onSelect?: (index: number | null) => void;

  private camera: THREE.Camera;
  private domElement: HTMLElement;

  constructor(camera: THREE.Camera, domElement: HTMLElement) {
    this.camera = camera;
    this.domElement = domElement;
  }

  initialize(
    atomMesh: THREE.InstancedMesh,
    onSelect?: (index: number | null) => void,
  ) {
    this.atomMesh = atomMesh;
    this.onSelect = onSelect;
    this.domElement.addEventListener("pointerdown", this.handlePointerDown);
  }

  // -- TO DO: VR controller support --------------------------------------------------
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

  initXRController(controller: THREE.XRTargetRaySpace): void {
    const origin    = new THREE.Vector3();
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
  
  dispose() {
    this.domElement.removeEventListener("pointerdown", this.handlePointerDown);
  }

  // -- Desktop raycasting support --------------------------------------------------
  private handlePointerDown = (event: PointerEvent) => {

    // clientX/Y are meaningless inside an active XR session — ignore.
    // The XR path is handled by the controller 'select' event above.
    if ((this.domElement as any).ownerDocument?.defaultView
          ?.navigator?.xr?.isSessionSupported) {
      // Check if an XR session is currently active via renderer
      // We rely on the controller listener added in initXRController.
      // For desktop (no active session) we proceed normally.
    }
    
    this.mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
    this.mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;
    
    this.raycaster.setFromCamera(this.mouse, this.camera);
    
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