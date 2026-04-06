import * as THREE from "three";
import type { Atom, Bond } from "../molstar/molstarUtils";
import { CPK_COLORS } from "../utils/elementProperties";

export class BondRenderer {
  public mesh: THREE.InstancedMesh;
  private bonds: Bond[];

  constructor(atoms: Atom[], bonds: Bond[]) {

    const validBonds = bonds.filter(bond => atoms[bond.a] && atoms[bond.b]);
    const instanceCount = validBonds.length * 2;
    
    this.bonds = validBonds;
    // const instanceCount = bonds.length * 2;

    const geometry = new THREE.CylinderGeometry(0.15, 0.15, 1, 6);
    const material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.5,
      // metalness: 0.0,
    });

    this.mesh = new THREE.InstancedMesh(geometry, material, instanceCount);

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    let index = 0;

    validBonds.forEach((bond) => {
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

      const axis = new THREE.Vector3(0, 1, 0);
      const quaternion = new THREE.Quaternion().setFromUnitVectors(
        axis,
        dir.clone().normalize(),
      );

      // --- HALF 1 (A → midpoint) ---
      const halfLength = length / 2;
      const pos1 = new THREE.Vector3()
        .addVectors(start, midpoint)
        .multiplyScalar(0.5);

      dummy.position.copy(pos1);
      dummy.scale.set(1, halfLength, 1);
      dummy.quaternion.copy(quaternion);
      dummy.updateMatrix();

      this.mesh.setMatrixAt(index, dummy.matrix);

      color.setHex(CPK_COLORS[a.element] ?? 0xffffff);
      this.mesh.setColorAt(index, color);

      index++;

      // --- HALF 2 (midpoint → B) ---
      const pos2 = new THREE.Vector3()
        .addVectors(midpoint, end)
        .multiplyScalar(0.5);

      dummy.position.copy(pos2);
      dummy.scale.set(1, halfLength, 1);
      dummy.quaternion.copy(quaternion);
      dummy.updateMatrix();

      this.mesh.setMatrixAt(index, dummy.matrix);

      color.setHex(CPK_COLORS[b.element] ?? 0xffffff);
      this.mesh.setColorAt(index, color);

      index++;
    });

    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
  }

  updateColors(atoms: Atom[], scheme: Record<string, number>) {
    const color = new THREE.Color();

    let index = 0;

    this.bonds.forEach((bond) => {
      const a = atoms[bond.a];
      const b = atoms[bond.b];

      // if (!a || !b) return;

      // half 1 → atom A
      color.setHex(scheme[a.element] ?? 0x1a977a);
      this.mesh.setColorAt(index++, color);

      // half 2 → atom B
      color.setHex(scheme[b.element] ?? 0x1a977a);
      this.mesh.setColorAt(index++, color);
    });

    this.mesh.instanceColor!.needsUpdate = true;
  }
}
