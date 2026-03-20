import * as THREE from "three";
import type { Atom, Bond } from "../molstar/molstarUtils";

export class BondRenderer {
  public mesh: THREE.InstancedMesh;

  constructor(atoms: Atom[], bonds: Bond[]) {
    const geometry = new THREE.CylinderGeometry(0.08, 0.08, 1, 6);
    const material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
    });

    this.mesh = new THREE.InstancedMesh(geometry, material, bonds.length);

    const dummy = new THREE.Object3D();

    bonds.forEach((bond, i) => {
      const a = atoms[bond.a];
      const b = atoms[bond.b];

      if (!a || !b) return;

      const start = new THREE.Vector3(a.x, a.y, a.z);
      const end = new THREE.Vector3(b.x, b.y, b.z);

      const dir = new THREE.Vector3().subVectors(end, start);
      const length = dir.length();

      if (length < 0.001) return;

      const midpoint = new THREE.Vector3()
        .addVectors(start, end)
        .multiplyScalar(0.5);

      // position
      dummy.position.copy(midpoint);

      // scale (Y axis = cylinder height)
      dummy.scale.set(1, length, 1);

      // rotation
      const axis = new THREE.Vector3(0, 1, 0);
      dummy.quaternion.setFromUnitVectors(axis, dir.normalize());

      dummy.updateMatrix();
      this.mesh.setMatrixAt(i, dummy.matrix);
    });

    this.mesh.instanceMatrix.needsUpdate = true;
  }
}