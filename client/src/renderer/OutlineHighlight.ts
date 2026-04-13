import * as THREE from "three";

/**
 * Creates a prominent outline + overlay effect for highlighting selected atoms.
 * Uses bright yellow color for maximum visibility, similar to Blender's selection.
 */
export class OutlineHighlight {
  private outlineMesh: THREE.Mesh;
  private overlayMesh: THREE.Mesh;
  private pulsePhase: number = 0;
  
  constructor() {
    // Outline material - bright yellow rim with stronger visibility
    const outlineMaterial = new THREE.MeshBasicMaterial({
      color: 0x00d9ff,  // Bright yellow- #ffff00 #00d9ff - cyan
      side: THREE.BackSide,
      transparent: true,
      opacity: 0.9,
      depthTest: true,
      depthWrite: false,
    });

    // Overlay material - yellow glow over the atom
    const overlayMaterial = new THREE.MeshBasicMaterial({
      color: 0x00d9ff,  
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    // Start with unit sphere - will scale to match atom
    const geometry = new THREE.SphereGeometry(1, 32, 24);

    this.outlineMesh = new THREE.Mesh(geometry, outlineMaterial);
    this.outlineMesh.visible = false;
    this.outlineMesh.renderOrder = 999; // Render on top

    this.overlayMesh = new THREE.Mesh(geometry, overlayMaterial);
    this.overlayMesh.visible = false;
    this.overlayMesh.renderOrder = 1000; // Render after outline
  }

  /**
   * Highlight atom at given index with outline + overlay effect
   */
  highlight(
    index: number,
    atomMesh: THREE.InstancedMesh,
    outlineScale: number = 1.5
  ): void {
    const matrix = new THREE.Matrix4();
    atomMesh.getMatrixAt(index, matrix);

    // Get world position and scale
    const position = new THREE.Vector3();
    const rotation = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    matrix.decompose(position, rotation, scale);

    // Transform to world space
    const worldPosition = position.clone();
    atomMesh.localToWorld(worldPosition);

    // Apply parent transforms (atom mesh position/rotation/scale)
    const atomWorldMatrix = new THREE.Matrix4();
    atomMesh.updateWorldMatrix(true, false);
    atomWorldMatrix.copy(atomMesh.matrixWorld);
    
    const atomPos = new THREE.Vector3();
    const atomRot = new THREE.Quaternion();
    const atomScale = new THREE.Vector3();
    atomWorldMatrix.decompose(atomPos, atomRot, atomScale);

    // Final world position
    worldPosition.applyQuaternion(atomRot);
    worldPosition.multiply(atomScale);
    worldPosition.add(atomPos);

    // Calculate final scale
    const finalScale = scale.x * atomScale.x;

    // Position outline (larger)
    this.outlineMesh.position.copy(worldPosition);
    this.outlineMesh.scale.setScalar(finalScale * outlineScale);
    this.outlineMesh.visible = true;

    // Position overlay (same size as atom)
    this.overlayMesh.position.copy(worldPosition);
    this.overlayMesh.scale.setScalar(finalScale);
    this.overlayMesh.visible = true;

    this.pulsePhase = 0; // Reset pulse animation
  }

  /**
   * Animate the highlight (call in render loop)
   */
  animate(deltaTime: number): void {
    if (!this.outlineMesh.visible) return;

    this.pulsePhase += deltaTime * 3; // Pulse speed
    const pulse = 0.8 + Math.sin(this.pulsePhase) * 0.2; // 0.6 to 1.0

    const outlineMat = this.outlineMesh.material as THREE.MeshBasicMaterial;
    const overlayMat = this.overlayMesh.material as THREE.MeshBasicMaterial;
    
    outlineMat.opacity = 0.9 * pulse;
    overlayMat.opacity = 0.4 * pulse;
  }

  /**
   * Clear current highlight
   */
  clearHighlight(): void {
    this.outlineMesh.visible = false;
    this.overlayMesh.visible = false;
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
  addToScene(scene: THREE.Scene | THREE.Group): void {
    scene.add(this.outlineMesh);
    scene.add(this.overlayMesh);
  }

  /**
   * Remove meshes from scene
   */
  removeFromScene(scene: THREE.Scene | THREE.Group): void {
    scene.remove(this.outlineMesh);
    scene.remove(this.overlayMesh);
  }

  dispose(): void {
    this.outlineMesh.geometry.dispose();
    (this.outlineMesh.material as THREE.Material).dispose();
    (this.overlayMesh.material as THREE.Material).dispose();
  }
}