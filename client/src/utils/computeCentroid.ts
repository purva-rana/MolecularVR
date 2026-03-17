import * as THREE from "three";

export function computeCentroid(positions: Float32Array) {
  const center = new THREE.Vector3()

  const count = positions.length / 3

  for (let i = 0; i < count; i++) {
    center.x += positions[i * 3]
    center.y += positions[i * 3 + 1]
    center.z += positions[i * 3 + 2]
  }

  center.divideScalar(count)
  return center
}