import * as THREE from 'three';

export class AtomCloud {
  public mesh: THREE.InstancedMesh;
  public visible: boolean = true; 

  constructor(
    count: number, 
    hexColor: THREE.ColorRepresentation, 
    spread: number
  ) {
    const geometry = new THREE.SphereGeometry(0.5, 16, 16);
    const material = new THREE.MeshStandardMaterial({
      color: hexColor,
      roughness: 0.3,
      metalness: 0.2,
    });

    this.mesh = new THREE.InstancedMesh(geometry, material, count);
    this.initInstances(count, spread, hexColor);
  }

  private initInstances(count: number, spread: number, baseColor: THREE.ColorRepresentation) {
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const base = new THREE.Color(baseColor);

    for (let i = 0; i < count; i++) {
      // 1. Position
      dummy.position.set(
        (Math.random() - 0.5) * spread,
        (Math.random() - 0.5) * spread,
        (Math.random() - 0.5) * spread
      );
      dummy.updateMatrix();
      this.mesh.setMatrixAt(i, dummy.matrix);

      // 2. Color Variation
    //   color.copy(base);
    // //   setHSL(Math.random(), 0.8, 0.6);
    //   color.offsetHSL(0, 0.1, (Math.random() - 0.5) * 0.2); // Slight lightness variation
    //   this.mesh.setColorAt(i, color);
    }

    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  tick(delta: number) {
    // Only animate if visible to save performance
    if (this.mesh.visible) {
      this.mesh.rotation.y += 0.05 * delta;
      this.mesh.rotation.x += 0.02 * delta;
    }
  }

  // Helper for the UI to toggle
  setVisible(isVisible: boolean) {
    this.mesh.visible = isVisible;
  }
}