import * as THREE from "three";

export class OutlineHighlight {
  private outlineMesh: THREE.Mesh;
  private overlayMesh: THREE.Mesh;
  // private visible: boolean = false;

  constructor() {
    const geometry = new THREE.SphereGeometry(1, 16, 16);

    const overlayMaterial = new THREE.MeshBasicMaterial({
      color: 0x00d9ff, // subtle yellow #ffff00 //sublte cyan #00d9ff
      // side: THREE.BackSide,
      side: THREE.FrontSide,
      transparent: true,
      opacity: 0.25,
      depthWrite: false,
      depthTest: false, 
    });
    
    const outlineMaterial = new THREE.MeshBasicMaterial({
      color: 0x00d9ff, // subtle yellow #ffff00 //sublte cyan #00d9ff
      side: THREE.BackSide,
      // side: THREE.FrontSide,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
    });

    this.outlineMesh = new THREE.Mesh(geometry, outlineMaterial);
    this.outlineMesh.visible = false;
    this.outlineMesh.renderOrder = 1000; // Ensure it renders on top of atoms

    this.overlayMesh = new THREE.Mesh(geometry, overlayMaterial);
    this.overlayMesh.visible = false;
    this.overlayMesh.renderOrder = 999; // Ensure it renders on top of outline
  }

  /**
   * Highlight atom at given index with outline + overlay effect
   */
  highlight(
    index: number,
    atomMesh: THREE.InstancedMesh,
  ): void {
    const matrix = new THREE.Matrix4();
    atomMesh.getMatrixAt(index, matrix);
    
    // Get world position and scale
    const position = new THREE.Vector3();
    const rotation = new THREE.Quaternion();
    const scale = new THREE.Vector3();

    matrix.decompose(position, rotation, scale);
    
    // Convert local position to world position
    atomMesh.updateMatrixWorld();
    position.applyMatrix4(atomMesh.matrixWorld);
    // atomMesh.localToWorld(position);

    // apply transforms
    this.outlineMesh.position.copy(position);
    this.outlineMesh.quaternion.copy(rotation);
    
    const outlineScale = Math.max(1.03, 1.0 + 0.08 / scale.x);
    this.outlineMesh.scale.copy(scale).multiplyScalar(outlineScale);
    // this.outlineMesh.scale.copy(scale).multiplyScalar(1.2); // Slightly larger for outline

    this.overlayMesh.position.copy(position);
    this.overlayMesh.quaternion.copy(rotation);
    this.overlayMesh.scale.copy(scale).multiplyScalar(outlineScale);

    this.outlineMesh.visible = true;
    this.overlayMesh.visible = true;
    // this.visible = true;
  }


  /**
   * Clear current highlight
   */
  clearHighlight(): void {
    this.outlineMesh.visible = false;
    this.overlayMesh.visible = false;
    // this.visible = false;
  }

  /**
   * Set highlight color
   */
  setColor(color: number): void {
    (this.outlineMesh.material as THREE.MeshBasicMaterial).color.setHex(color);
    (this.overlayMesh.material as THREE.MeshBasicMaterial).color.setHex(color);
  }

  /**
   * Add meshes to scene
   */
  addToScene(moleculeGroup: THREE.Group | THREE.Scene ): void {
    moleculeGroup.add(this.outlineMesh);
    moleculeGroup.add(this.overlayMesh);
  }

  /**
   * Remove meshes from scene
   */
  removeFromScene(moleculeGroup: THREE.Group | THREE.Scene): void {
    moleculeGroup.remove(this.outlineMesh);
    moleculeGroup.remove(this.overlayMesh);
  }

  dispose(): void {
    this.outlineMesh.geometry.dispose();
    (this.outlineMesh.material as THREE.Material).dispose();
    (this.overlayMesh.material as THREE.Material).dispose();
  }
}