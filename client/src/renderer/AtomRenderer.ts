import * as THREE from 'three'

export class AtomRenderer {
  public mesh: THREE.InstancedMesh

  constructor(positions: Float32Array) {
    const atomCount = positions.length / 3

    const geometry = new THREE.SphereGeometry(0.5, 16, 16)
    const material = new THREE.MeshStandardMaterial({ color: 0x00ffcc })

    this.mesh = new THREE.InstancedMesh(
      geometry,
      material,
      atomCount
    )

    const dummy = new THREE.Object3D()

    for (let i = 0; i < atomCount; i++) {
      dummy.position.set(
        positions[i * 3],
        positions[i * 3 + 1],
        positions[i * 3 + 2]
      )
      dummy.updateMatrix()
      this.mesh.setMatrixAt(i, dummy.matrix)
    }

    this.mesh.instanceMatrix.needsUpdate = true
  }
}