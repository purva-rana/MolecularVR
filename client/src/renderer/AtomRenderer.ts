import * as THREE from "three";
import { CPK_COLORS, ELEMENT_RADII } from "../utils/elementProperties";

const VISUAL_SCALE = 1.5;
// Threshold below which a scale component is considered "zero-scaled" (hidden).
// Using a small epsilon rather than strict 0 to handle floating-point residue
// from decompose/recompose cycles in the trajectory player.
// const HIDDEN_SCALE_THRESHOLD = 1e-6;

export class AtomRenderer {
  public mesh: THREE.InstancedMesh;

  // Per-atom base radius (element VdW radius × VISUAL_SCALE), stored so
  // setScale can recompute per-instance scale without re-reading element data.
  private baseRadii: Float32Array;

  /**
   * Per-atom visibility flag maintained externally by MoleculeController.
   * AtomRenderer itself does not write this — it only reads it in setScale
   * so it can skip hidden instances rather than restoring their radius.
   *
   * Set via syncVisibilityFlags() before calling setScale.
   */
  private atomVisible: boolean[];

  constructor(positions: Float32Array, elements: string[]) {
    const atomCount = elements.length;

    const geometry = new THREE.SphereGeometry(1, 8, 8);
    const material = new THREE.MeshStandardMaterial({ roughness: 0.5 });

    this.mesh = new THREE.InstancedMesh(geometry, material, atomCount);

    this.baseRadii = new Float32Array(atomCount);
    this.atomVisible = new Array(atomCount).fill(true);

    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const scale = new THREE.Vector3();
    const quaternion = new THREE.Quaternion(); // identity
    const color = new THREE.Color();

    for (let i = 0; i < atomCount; i++) {
      const element = elements[i].toUpperCase();
      const radius = (ELEMENT_RADII[element] ?? ELEMENT_RADII.DEFAULT) * VISUAL_SCALE;

      this.baseRadii[i] = radius; //storing it to scale later

      // position
      position.set(
        positions[i * 3],
        positions[i * 3 + 1],
        positions[i * 3 + 2],
      );

      // scale
      scale.setScalar(radius);
      matrix.compose(position, quaternion, scale);
      this.mesh.setMatrixAt(i, matrix);

      //color
      color.setHex(CPK_COLORS[element] ?? CPK_COLORS.DEFAULT);
      this.mesh.setColorAt(i, color);
    }

    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
    this.mesh.computeBoundingSphere();
  }

  /**
   * Called by MoleculeController after every visibility change so setScale
   * knows which instances are currently hidden.
   */
  syncVisibilityFlags(atomVisible: boolean[]): void {
    this.atomVisible = atomVisible;
  }

  /**
   * Applies a uniform mode-scale multiplier to all VISIBLE atom instances.
   * Hidden atoms (atomVisible[i] === false) are left at scale=0 — they must
   * remain invisible until explicitly shown by MoleculeController.
   *
   * @param modeScale  0.4 for ball-stick / cartoon, 1.0 for spacefill
   */
  setScale(modeScale: number): void {
    const dummy = new THREE.Object3D();

    for (let i = 0; i < this.mesh.count; i++) {
      if (!this.atomVisible[i]) continue; // leave hidden atoms at zero scale

      this.mesh.getMatrixAt(i, dummy.matrix);
      dummy.matrix.decompose(dummy.position, dummy.quaternion, dummy.scale);
      dummy.scale.setScalar(this.baseRadii[i] * modeScale);
      dummy.updateMatrix();
      this.mesh.setMatrixAt(i, dummy.matrix);
    }

    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /** Exposes baseRadii so TrajectoryPlayer can recompute per-atom scale each frame. */
  getBaseRadii(): Float32Array {
    return this.baseRadii;
  }

  setColorScheme(elements: string[], scheme: Record<string, number>): void {
    const color = new THREE.Color();
    for (let i = 0; i < elements.length; i++) {
      color.setHex(scheme[elements[i].toUpperCase()] ?? 0xff00ff);
      this.mesh.setColorAt(i, color);
    }
    this.mesh.instanceColor!.needsUpdate = true;
  }
}
