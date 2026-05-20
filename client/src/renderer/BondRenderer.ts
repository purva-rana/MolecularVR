import * as THREE from "three";
import type { Atom, Bond } from "../molstar/molstarUtils";
import { CPK_COLORS } from "../utils/elementProperties";

export class BondRenderer {
  public mesh: THREE.InstancedMesh;
  private validBonds: Bond[];
  // Original (visible) matrix per half-instance - lets us restore bonds after hiding
  private originalMatrices: THREE.Matrix4[] = [];

  constructor(atoms: Atom[], bonds: Bond[]) {
    this.validBonds = bonds.filter((bond) => atoms[bond.a] && atoms[bond.b]);
    const instanceCount = this.validBonds.length * 2; // 2 half-cylinders per bond

    const geometry = new THREE.CylinderGeometry(0.15, 0.15, 1, 6);
    const material = new THREE.MeshStandardMaterial({ roughness: 0.5 });

    this.mesh = new THREE.InstancedMesh(geometry, material, instanceCount);

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const yAxis = new THREE.Vector3(0, 1, 0);
    const dir = new THREE.Vector3();
    const midpoint = new THREE.Vector3();
    const pos = new THREE.Vector3();

    let index = 0;

    for (const bond of this.validBonds) {
      const a = atoms[bond.a];
      const b = atoms[bond.b];

      const start = new THREE.Vector3(a.x, a.y, a.z);
      const end = new THREE.Vector3(b.x, b.y, b.z);

      dir.subVectors(end, start);
      const length = dir.length();
      if (length < 0.001) {
        // degenerate bond - store zero matrices and skip
        this.originalMatrices.push(new THREE.Matrix4().makeScale(0, 0, 0));
        this.originalMatrices.push(new THREE.Matrix4().makeScale(0, 0, 0));
        index += 2;
        continue;
      }

      midpoint.addVectors(start, end).multiplyScalar(0.5);
      const quaternion = new THREE.Quaternion().setFromUnitVectors(
        yAxis,
        dir.clone().normalize(),
      );
      const halfLength = length / 2;

      // HALF 1 (A → midpoint)
      pos.addVectors(start, midpoint).multiplyScalar(0.5);
      dummy.position.copy(pos);
      dummy.scale.set(1, halfLength, 1);
      dummy.quaternion.copy(quaternion);
      dummy.updateMatrix();
      this.mesh.setMatrixAt(index, dummy.matrix);
      color.setHex(CPK_COLORS[a.element.toUpperCase()] ?? 0xffffff);
      this.mesh.setColorAt(index, color);
      this.originalMatrices.push(dummy.matrix.clone());
      index++;

      // HALF 2 (midpoint → B)
      pos.addVectors(midpoint, end).multiplyScalar(0.5);
      dummy.position.copy(pos);
      dummy.scale.set(1, halfLength, 1);
      dummy.quaternion.copy(quaternion);
      dummy.updateMatrix();
      this.mesh.setMatrixAt(index, dummy.matrix);
      color.setHex(CPK_COLORS[b.element.toUpperCase()] ?? 0xffffff);
      this.mesh.setColorAt(index, color);
      this.originalMatrices.push(dummy.matrix.clone());
      index++;
    }

    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
  }

  updateColors(atoms: Atom[], scheme: Record<string, number>) {
    const color = new THREE.Color();
    let index = 0;
    for (const bond of this.validBonds) {
      const a = atoms[bond.a];
      const b = atoms[bond.b];
      if (!a || !b) {
        index += 2;
        continue;
      }
      color.setHex(scheme[a.element.toUpperCase()] ?? 0x1a977a);
      this.mesh.setColorAt(index++, color);
      color.setHex(scheme[b.element.toUpperCase()] ?? 0x1a977a);
      this.mesh.setColorAt(index++, color);
    }
    this.mesh.instanceColor!.needsUpdate = true;
  }

  updatePositions(positions: Float32Array, centroid?: THREE.Vector3): void {
    const dummy = new THREE.Object3D();
    const yAxis = new THREE.Vector3(0, 1, 0);
    const dir = new THREE.Vector3();
    const midpoint = new THREE.Vector3();
    const pos = new THREE.Vector3();
    const start = new THREE.Vector3();
    const end = new THREE.Vector3();

    let index = 0;

    for (const bond of this.validBonds) {
      const aIdx = bond.a;
      const bIdx = bond.b;

      start.set(
        positions[aIdx * 3] - (centroid?.x || 0),
        positions[aIdx * 3 + 1] - (centroid?.y || 0),
        positions[aIdx * 3 + 2] - (centroid?.z || 0),
      );
      end.set(
        positions[bIdx * 3] - (centroid?.x || 0),
        positions[bIdx * 3 + 1] - (centroid?.y || 0),
        positions[bIdx * 3 + 2] - (centroid?.z || 0),
      );

      dir.subVectors(end, start);
      const length = dir.length();
      if (length < 0.001) {
        index += 2;
        continue;
      }

      midpoint.addVectors(start, end).multiplyScalar(0.5);
      const quaternion = new THREE.Quaternion().setFromUnitVectors(
        yAxis,
        dir.clone().normalize(),
      );
      const halfLength = length / 2;

      // HALF 1
      pos.addVectors(start, midpoint).multiplyScalar(0.5);
      dummy.position.copy(pos);
      dummy.scale.set(1, halfLength, 1);
      dummy.quaternion.copy(quaternion);
      dummy.updateMatrix();
      this.mesh.setMatrixAt(index, dummy.matrix);
      this.originalMatrices[index] = dummy.matrix.clone();
      index++;

      // HALF 2
      pos.addVectors(midpoint, end).multiplyScalar(0.5);
      dummy.position.copy(pos);
      dummy.scale.set(1, halfLength, 1);
      dummy.quaternion.copy(quaternion);
      dummy.updateMatrix();
      this.mesh.setMatrixAt(index, dummy.matrix);
      this.originalMatrices[index] = dummy.matrix.clone();
      index++;
    }

    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /**
   * Hides or shows individual bond instances based on atom visibility.
   * A bond half-instance is hidden when its endpoint atom is hidden.
   * `atomVisible` is a boolean array indexed by atom index.
   *
   * Only iterates over bond instances (O(bonds)), not atoms — cheap enough
   * to run on every subset toggle.
   */
  applyAtomVisibilityToBonds(atomVisible: boolean[]): void {
    const zeroScale = new THREE.Matrix4().makeScale(0, 0, 0);
    let index = 0;

    for (const bond of this.validBonds) {
      const aVisible = atomVisible[bond.a] ?? false;
      const bVisible = atomVisible[bond.b] ?? false;

      // Half 1 belongs to atom A — hide if A is hidden
      if (aVisible && bVisible) {
        this.mesh.setMatrixAt(index, this.originalMatrices[index]);
      } else {
        this.mesh.setMatrixAt(index, zeroScale);
      }
      index++;

      // Half 2 belongs to atom B — hide if B is hidden
      if (aVisible && bVisible) {
        this.mesh.setMatrixAt(index, this.originalMatrices[index]);
      } else {
        this.mesh.setMatrixAt(index, zeroScale);
      }
      index++;
    }

    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
