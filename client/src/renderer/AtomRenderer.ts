import * as THREE from "three";
import { CPK_COLORS, ELEMENT_RADII } from "../utils/elementProperties";

const VISUAL_SCALE = 1.5;

export class AtomRenderer {
  public mesh: THREE.InstancedMesh;

  private baseRadii: Float32Array;

  constructor(positions: Float32Array, elements: string[]) {
    const atomCount = elements.length;

    const geometry = new THREE.SphereGeometry(1, 8, 8);
    // const material = new THREE.MeshStandardMaterial({ color: 0x00ffcc })
    const material = new THREE.MeshStandardMaterial({
      // vertexColors: true,
      roughness: 0.5,
      // metalness: 0.0,
    });

    this.mesh = new THREE.InstancedMesh(geometry, material, atomCount);

    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const scale = new THREE.Vector3();
    const quaternion = new THREE.Quaternion(); // identity
    const color = new THREE.Color();

    this.baseRadii = new Float32Array(atomCount);

    // const VISUAL_SCALE = 1.5;
    // const dummy = new THREE.Object3D();

    for (let i = 0; i < atomCount; i++) {
      const element = elements[i].toUpperCase();

      // const radius = ELEMENT_RADII[element] ?? ELEMENT_RADII.DEFAULT
      const radius =
        (ELEMENT_RADII[element] ?? ELEMENT_RADII.DEFAULT) * VISUAL_SCALE;

      this.baseRadii[i] = radius; //storing it to scale later

      // position
      position.set(
        positions[i * 3],
        positions[i * 3 + 1],
        positions[i * 3 + 2],
      );

      // scale
      scale.setScalar(radius);
      matrix.compose(position, quaternion, scale);
      this.mesh.setMatrixAt(i, matrix);

      //color
      color.setHex(CPK_COLORS[element] ?? CPK_COLORS.DEFAULT);
      this.mesh.setColorAt(i, color);
    }

    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;

    // Important for correct rendering bounds
    this.mesh.computeBoundingSphere();
  }

  setScale(radius: number): void {
    const dummy = new THREE.Object3D();

    for (let i = 0; i < this.mesh.count; i++) {
      this.mesh.getMatrixAt(i, dummy.matrix);
      dummy.matrix.decompose(dummy.position, dummy.quaternion, dummy.scale);

      dummy.scale.setScalar(this.baseRadii[i] * radius);
      dummy.updateMatrix();

      this.mesh.setMatrixAt(i, dummy.matrix);
    }

    this.mesh.instanceMatrix.needsUpdate = true;
  }

  setColorScheme(elements: string[], scheme: Record<string, number>) {
    const color = new THREE.Color();

    for (let i = 0; i < elements.length; i++) {
      const hex = scheme[elements[i]] ?? 0xff00ff;
      color.setHex(hex);
      this.mesh.setColorAt(i, color);
    }

    this.mesh.instanceColor!.needsUpdate = true;
  }
}
