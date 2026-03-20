import * as THREE from "three";
import type { Atom, Bond } from "../molstar/molstarUtils";

export class BondRenderer {
  public group: THREE.Group;

  constructor(atoms: Atom[], bonds: Bond[]) {
    this.group = new THREE.Group();

    const material = new THREE.MeshStandardMaterial({ color: 0xffffff });

    bonds.forEach((bond: Bond) => {
      const a = atoms[bond.a];
      const b = atoms[bond.b];

      if (!a || !b) return; // safety

      const start = new THREE.Vector3(a.x, a.y, a.z);
      const end = new THREE.Vector3(b.x, b.y, b.z);

      const dir = new THREE.Vector3().subVectors(end, start);
      const length = dir.length();

      const geometry = new THREE.CylinderGeometry(0.1, 0.1, length, 6);

      const mesh = new THREE.Mesh(geometry, material);

      // midpoint
      const midpoint = new THREE.Vector3()
        .addVectors(start, end)
        .multiplyScalar(0.5);
      mesh.position.copy(midpoint);

      // correct rotation
      const axis = new THREE.Vector3(0, 1, 0);
      mesh.quaternion.setFromUnitVectors(axis, dir.clone().normalize());

      this.group.add(mesh);
      // console.log(atoms.slice(0,5), bonds.slice(0,5))
    });
  }
}