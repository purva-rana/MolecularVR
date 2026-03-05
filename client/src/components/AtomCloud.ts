import * as THREE from 'three';

export class AtomCloud {
  public mesh: THREE.InstancedMesh;

  constructor(count: number = 20000) {
    const geometry = new THREE.SphereGeometry(0.5, 16, 16);
    const material = new THREE.MeshStandardMaterial({
      roughness: 0.3,
      metalness: 0.2,
    });

    this.mesh = new THREE.InstancedMesh(geometry, material, count);
    this.initInstances(count);
  }

  private initInstances(count: number) {
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    for (let i = 0; i < count; i++) {
      // Position
      const spread = 60;
      dummy.position.set(
        (Math.random() - 0.5) * spread,
        (Math.random() - 0.5) * spread,
        (Math.random() - 0.5) * spread
      );
      dummy.updateMatrix();
      this.mesh.setMatrixAt(i, dummy.matrix);

      // Color
      color.setHSL(Math.random(), 0.8, 0.6);
      this.mesh.setColorAt(i, color);
    }
    
    // Explicitly tells Three.js to update buffers
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  tick(delta: number) {
    this.mesh.rotation.y += 0.1 * delta;
    this.mesh.rotation.x += 0.05 * delta;
  }
}