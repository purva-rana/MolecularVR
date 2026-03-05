import * as THREE from 'three';

export class Cube {
  public mesh: THREE.Mesh;

  constructor() {
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const material = new THREE.MeshStandardMaterial({ color: 0xff6347 });
    this.mesh = new THREE.Mesh(geometry, material);
  }

  // The World will call this every frame
  tick(delta: number) {
    // using delta ensures speed is consistent across 60hz or 144hz monitors
    this.mesh.rotation.x = 0.01; // Static rotation 
    this.mesh.rotation.y += 2 * delta; 
    this.mesh.rotation.z += 1 * delta;
  }
}