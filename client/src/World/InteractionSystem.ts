import * as THREE from "three";
import type { Atom } from "../molstar/molstarUtils";
import { CPK_COLORS } from "../utils/elementProperties";

type SelectionCallback = (index: number | null) => void;

export class InteractionSystem {
  private raycaster = new THREE.Raycaster();
  private mouse = new THREE.Vector2();

  private selectedAtom: number | null = null;

  private atoms: Atom[] = [];
  private atomMesh!: THREE.InstancedMesh;
  private scheme = CPK_COLORS;

  private onSelect?: SelectionCallback;
  private camera: THREE.Camera;
  private domElement: HTMLElement;

  constructor( camera: THREE.Camera, domElement: HTMLElement) {
    this.camera = camera;
    this.domElement = domElement;
  }

  initialize(
    atoms: Atom[],
    atomMesh: THREE.InstancedMesh,
    onSelect?: SelectionCallback
  ) {
    this.atoms = atoms;
    this.atomMesh = atomMesh;
    this.onSelect = onSelect;

    this.domElement.addEventListener("pointerdown", this.handlePointerDown);
  }

  dispose() {
    this.domElement.removeEventListener("pointerdown", this.handlePointerDown);
  }

  setColorScheme(scheme: Record<string, number>) {
    this.scheme = scheme;
  }

  private handlePointerDown = (event: PointerEvent) => {
    this.mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
    this.mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;

    this.raycaster.setFromCamera(this.mouse, this.camera);

    const intersects = this.raycaster.intersectObject(this.atomMesh);

    if (intersects.length === 0) return;

    const hit = intersects[0];

    if (hit.instanceId !== undefined) {
      this.selectAtom(hit.instanceId);
    }
  };

  private selectAtom(index: number) {
    if (this.selectedAtom === index) {
      this.clearSelection();
      return;
    }

    this.highlightAtom(index);
    this.selectedAtom = index;

    this.onSelect?.(index);
  }

  private clearSelection() {
    if (this.selectedAtom === null) return;

    const prev = this.selectedAtom;
    const element = this.atoms[prev].element;

    const color = new THREE.Color(this.scheme[element] ?? 0xffffff);
    this.atomMesh.setColorAt(prev, color);
    this.atomMesh.instanceColor!.needsUpdate = true;

    this.selectedAtom = null;
    this.onSelect?.(null);
  }

  private highlightAtom(index: number) {
    const color = new THREE.Color(0xffff00);

    // reset previous
    if (this.selectedAtom !== null) {
      const prev = this.selectedAtom;
      const element = this.atoms[prev].element;

      color.setHex(this.scheme[element] ?? 0xffffff);
      this.atomMesh.setColorAt(prev, color);
    }

    // highlight new
    color.setHex(0xffff00);
    this.atomMesh.setColorAt(index, color);

    this.atomMesh.instanceColor!.needsUpdate = true;
  }
}