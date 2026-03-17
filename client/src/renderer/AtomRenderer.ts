import * as THREE from "three";

export class AtomRenderer {
  public mesh: THREE.InstancedMesh;

  constructor(positions: Float32Array) {
    const atomCount = positions.length / 3;

    const geometry = new THREE.SphereGeometry(0.5, 8, 8);
    // const material = new THREE.MeshStandardMaterial({ color: 0x00ffcc })
    const material = new THREE.MeshStandardMaterial({
      // vertexColors: true,
    });

    this.mesh = new THREE.InstancedMesh(geometry, material, atomCount);

    const matrix = new THREE.Matrix4()
    const color = new THREE.Color()

    // const dummy = new THREE.Object3D();

    for (let i = 0; i < atomCount; i++) {
      matrix.setPosition(
        positions[i * 3],
        positions[i * 3 + 1],
        positions[i * 3 + 2]
      )
      this.mesh.setMatrixAt(i, matrix);

      color.set(0x00ffcc);
      this.mesh.setColorAt(i, color);
    }

    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true
    }
  }
}
