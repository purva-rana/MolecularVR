import type { AtomRenderer } from "../renderer/AtomRenderer";
import type { BondRenderer } from "../renderer/BondRenderer";
import type { CartoonRenderer } from "../renderer/cartoon/CartoonRenderer";
import * as THREE from "three";

export type TrajectoryFrame = {
  frameIndex: number;
  coordinates: Float32Array; // x,y,z interleaved
};

export class TrajectoryPlayer {
  private frames: TrajectoryFrame[] = [];
  private currentFrameIndex = 0;
  private isPlaying = false;
  private playbackSpeed = 1.0; // frames per animation frame
  private lastUpdateTime = 0;

  private atomRenderer: AtomRenderer;
  private bondRenderer: BondRenderer;
  private cartoonRenderer: CartoonRenderer | null;
  private centroid: THREE.Vector3;

  constructor(
    atomRenderer: AtomRenderer,
    bondRenderer: BondRenderer,
    cartoonRenderer: CartoonRenderer | null,
    centroid: THREE.Vector3
  ) {
    this.atomRenderer = atomRenderer;
    this.bondRenderer = bondRenderer;
    this.cartoonRenderer = cartoonRenderer;
    this.centroid = centroid;
  }

  loadFrames(frames: TrajectoryFrame[]): void {
    this.frames = frames;
    this.currentFrameIndex = 0;
    console.log(`[TrajectoryPlayer] Loaded ${frames.length} frames`);
  }

  getFrameCount(): number {
    return this.frames.length;
  }

  getCurrentFrame(): number {
    return this.currentFrameIndex;
  }

  setFrame(index: number): void {
    if (index < 0 || index >= this.frames.length) return;
    this.currentFrameIndex = index;
    this.updateMeshPositions();
  }

  play(): void {
    this.isPlaying = true;
    this.lastUpdateTime = performance.now();
  }

  pause(): void {
    this.isPlaying = false;
  }

  stop(): void {
    this.isPlaying = false;
    this.setFrame(0);
  }

  setSpeed(speed: number): void {
    this.playbackSpeed = Math.max(0.1, Math.min(10, speed));
  }

  tick(): void {
    if (!this.isPlaying || this.frames.length === 0) return;

    const now = performance.now();
    const deltaTime = (now - this.lastUpdateTime) / 1000; // seconds
    this.lastUpdateTime = now;

    // Advance frame based on playback speed
    this.currentFrameIndex += this.playbackSpeed * deltaTime * 30; // ~30 fps target

    // Loop back to start
    if (this.currentFrameIndex >= this.frames.length) {
      this.currentFrameIndex = 0;
    }

    this.updateMeshPositions();
  }

  private updateMeshPositions(): void {
    const frameIndex = Math.floor(this.currentFrameIndex);
    const frame = this.frames[frameIndex];
    if (!frame) return;

    const positions = frame.coordinates;
    const dummy = new THREE.Object3D();

    // Update atom positions
    for (let i = 0; i < this.atomRenderer.mesh.count; i++) {
      this.atomRenderer.mesh.getMatrixAt(i, dummy.matrix);
      dummy.matrix.decompose(dummy.position, dummy.quaternion, dummy.scale);

      // Set new position (centered)
      dummy.position.set(
        positions[i * 3] - this.centroid.x,
        positions[i * 3 + 1] - this.centroid.y,
        positions[i * 3 + 2] - this.centroid.z
      );

      dummy.updateMatrix();
      this.atomRenderer.mesh.setMatrixAt(i, dummy.matrix);
    }

    this.atomRenderer.mesh.instanceMatrix.needsUpdate = true;
    this.atomRenderer.mesh.computeBoundingSphere();

    // Update bond positions (bonds connect atoms, so their geometry updates with atoms)
    this.bondRenderer.updatePositions(positions, this.centroid);

    // Update cartoon ribbon if active and visible
    if (this.cartoonRenderer?.mesh.visible) {
      this.cartoonRenderer.updatePositions(positions, this.centroid);
    }
  }
}