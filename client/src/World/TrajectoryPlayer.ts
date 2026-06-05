import type { AtomRenderer } from "../renderer/AtomRenderer";
import type { BondRenderer } from "../renderer/BondRenderer";
import type { CartoonRenderer } from "../renderer/cartoon/CartoonRenderer";
import * as THREE from "three";

export type TrajectoryFrame = {
  frameIndex: number;
  coordinates: Float32Array; // x, y, z interleaved, one triple per atom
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

  /**
   * Per-atom visibility flags — a reference to MoleculeController.atomSphereVisible[].
   * The trajectory player MUST NOT change these; it only reads them to decide whether
   * to update a given atom instance's position without restoring its scale.
   *
   * Set via syncAtomVisible() before the first frame is played.
   */
  private atomVisible: boolean[] = [];

  /**
   * Per-atom base radii — a reference to AtomRenderer.baseRadii (exposed via getter).
   * Used to restore the correct radius when writing a new position for a visible atom.
   */
  private baseRadii: Float32Array = new Float32Array(0);

  /** Current mode scale (0.4 for ball-stick/cartoon, 1.0 for spacefill). */
  private modeScale = 0.4;

  constructor(
    atomRenderer: AtomRenderer,
    bondRenderer: BondRenderer,
    cartoonRenderer: CartoonRenderer | null,
    centroid: THREE.Vector3,
  ) {
    this.atomRenderer = atomRenderer;
    this.bondRenderer = bondRenderer;
    this.cartoonRenderer = cartoonRenderer;
    this.centroid = centroid;
  }

  /**
   * Must be called by MoleculeController after constructing the player and
   * whenever visibility state changes, so position updates stay in sync.
   */
  syncAtomVisible(
    atomVisible: boolean[],
    baseRadii: Float32Array,
    modeScale: number,
  ): void {
    this.atomVisible = atomVisible;
    this.baseRadii = baseRadii;
    this.modeScale = modeScale;
  }

  /** Called by MoleculeController when the representation scale changes. */
  setModeScale(modeScale: number): void {
    this.modeScale = modeScale;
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
    return Math.floor(this.currentFrameIndex);
  }

  setFrame(index: number): void {
    if (index < 0 || index >= this.frames.length) return;
    this.currentFrameIndex = index;
    this.updateMeshPositions();
  }

  getIsPlaying(): boolean {
    return this.isPlaying;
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
    const deltaTime = (now - this.lastUpdateTime) / 1000;
    this.lastUpdateTime = now;

    this.currentFrameIndex += this.playbackSpeed * deltaTime * 30; // ~30 fps target
    if (this.currentFrameIndex >= this.frames.length)
      this.currentFrameIndex = 0;

    this.updateMeshPositions();
  }

  private updateMeshPositions(): void {
    const frame = this.frames[Math.floor(this.currentFrameIndex)];
    if (!frame) return;

    const positions = frame.coordinates;
    const dummy = new THREE.Object3D();
    const mesh = this.atomRenderer.mesh;

    for (let i = 0; i < mesh.count; i++) {
      if (!this.atomVisible[i]) {
        // Atom is hidden — write a zero-scale matrix at the new position so the
        // instance stays hidden but its stored position is current (avoids stale
        // positions if the atom is later shown mid-trajectory).
        dummy.position.set(
          positions[i * 3],
          positions[i * 3 + 1],
          positions[i * 3 + 2],
        );
        dummy.quaternion.identity();
        dummy.scale.setScalar(0);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      } else {
        // Visible atom — update position, preserve correct radius for current mode.
        const radius = (this.baseRadii[i] ?? 0.4) * this.modeScale;
        dummy.position.set(
          positions[i * 3],
          positions[i * 3 + 1],
          positions[i * 3 + 2],
        );
        dummy.quaternion.identity();
        dummy.scale.setScalar(radius);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
    }

    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();

    // Bonds are pure geometry — update positions regardless of visibility.
    // BondRenderer.applyBondInstanceVisibility handles which bonds render.
    this.bondRenderer.updatePositions(positions);

    // Cartoon ribbon only if visible
    if (this.cartoonRenderer?.mesh.visible) {
      this.cartoonRenderer.updatePositions(positions);
    }
  }
}
