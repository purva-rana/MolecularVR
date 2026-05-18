import * as THREE from "three";
import type { Atom, Bond } from "../molstar/molstarUtils";
import { CPK_COLORS } from "../utils/elementProperties";

export class BondRenderer {
  public mesh: THREE.InstancedMesh;
  private validBonds: Bond[];

  constructor(atoms: Atom[], bonds: Bond[]) {

    this.validBonds = bonds.filter(bond => atoms[bond.a] && atoms[bond.b]);
    const instanceCount = this.validBonds.length * 2; //2 half cylinders per bond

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
      if (length < 0.001) return; // degenerate bond — skip without corrupting index

      midpoint.addVectors(start, end).multiplyScalar(0.5);

      const quaternion = new THREE.Quaternion().setFromUnitVectors(
        yAxis,
        dir.clone().normalize(),
      );

      const halfLength = length / 2;

      // --- HALF 1 (A → midpoint) ---
      pos.addVectors(start, midpoint).multiplyScalar(0.5);
      dummy.position.copy(pos);
      dummy.scale.set(1, halfLength, 1);
      dummy.quaternion.copy(quaternion);
      dummy.updateMatrix();

      this.mesh.setMatrixAt(index, dummy.matrix);
      color.setHex(CPK_COLORS[a.element.toUpperCase()] ?? 0xffffff);
      this.mesh.setColorAt(index, color);
      index++;

      // --- HALF 2 (midpoint → B) ---
      pos.addVectors(midpoint, end).multiplyScalar(0.5);
      dummy.position.copy(pos);
      dummy.scale.set(1, halfLength, 1);
      dummy.quaternion.copy(quaternion);
      dummy.updateMatrix();
      this.mesh.setMatrixAt(index, dummy.matrix);
      color.setHex(CPK_COLORS[b.element.toUpperCase()] ?? 0xffffff);
      this.mesh.setColorAt(index, color);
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

      if (!a || !b) { index += 2; continue; } // shouldn't happen, but guarding anyway

      // half 1 → atom A
      color.setHex(scheme[a.element.toUpperCase()] ?? 0x1a977a);
      this.mesh.setColorAt(index++, color);

      // half 2 → atom B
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
        positions[aIdx * 3 + 2] - (centroid?.z || 0)
      );

      end.set(
        positions[bIdx * 3] - (centroid?.x || 0),
        positions[bIdx * 3 + 1] - (centroid?.y || 0),
        positions[bIdx * 3 + 2] - (centroid?.z || 0)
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
        dir.clone().normalize()
      );

      const halfLength = length / 2;

      // HALF 1 (A → midpoint)
      pos.addVectors(start, midpoint).multiplyScalar(0.5);
      dummy.position.copy(pos);
      dummy.scale.set(1, halfLength, 1);
      dummy.quaternion.copy(quaternion);
      dummy.updateMatrix();
      this.mesh.setMatrixAt(index++, dummy.matrix);

      // HALF 2 (midpoint → B)
      pos.addVectors(midpoint, end).multiplyScalar(0.5);
      dummy.position.copy(pos);
      dummy.scale.set(1, halfLength, 1);
      dummy.quaternion.copy(quaternion);
      dummy.updateMatrix();
      this.mesh.setMatrixAt(index++, dummy.matrix);
    }

    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
