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

  dispose() {
    this.domElement.removeEventListener("pointerdown", this.handlePointerDown);
  }

  private handlePointerDown = (event: PointerEvent) => {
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
