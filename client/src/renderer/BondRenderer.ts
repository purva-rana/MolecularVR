import * as THREE from "three";
import type { Atom, Bond } from "../molstar/molstarUtils";
import { CPK_COLORS } from "../utils/elementProperties";

/**
 * BondRenderer
 *
 * Renders bonds as pairs of half-cylinders (one per atom endpoint) so each half
 * can be coloured by its atom's element colour.
 *
 * Bond visibility is fully independent of atom-sphere visibility. A bond
 * half-instance is shown when:
 *   - bondInstanceEnabled[instanceIndex] is true   (bonds sub-toggle + master)
 *   - the OTHER half's bondInstanceEnabled is also true (no dangling half-bonds)
 *
 * Atom sphere visibility (atomSphereVisible[]) is NOT used for bond gating here.
 * That separation is intentional: the user can hide atom spheres while keeping
 * bonds visible (bonds-only mode).
 */
export class BondRenderer {
  public mesh: THREE.InstancedMesh;

  // validBonds[n] is the nth bond; instances 2n and 2n+1 are its two halves.
  private validBonds: Bond[];

  // Canonical matrices for each half-instance (position + orientation, scale=halfLength).
  // Stored so we can restore instances after hiding without recomputing geometry.
  private originalMatrices: THREE.Matrix4[] = [];

  // Reference to the last bondInstanceEnabled array passed to applyBondInstanceVisibility.
  // updatePositions re-applies this mask after recomputing geometry so disabled bonds
  // are not accidentally made visible by the position update.
  private lastBondInstanceEnabled: boolean[] | null = null;

  constructor(atoms: Atom[], bonds: Bond[]) {
    this.validBonds = bonds.filter(
      (bond) => atoms[bond.a] != null && atoms[bond.b] != null,
    );
    const instanceCount = this.validBonds.length * 2;

    const geometry = new THREE.CylinderGeometry(0.15, 0.15, 1, 6);
    const material = new THREE.MeshStandardMaterial({ roughness: 0.5 });
    this.mesh = new THREE.InstancedMesh(geometry, material, instanceCount);

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const yAxis = new THREE.Vector3(0, 1, 0);
    const dir = new THREE.Vector3();
    const midpoint = new THREE.Vector3();
    const pos = new THREE.Vector3();

    let idx = 0;
    for (const bond of this.validBonds) {
      const a = atoms[bond.a];
      const b = atoms[bond.b];
      const start = new THREE.Vector3(a.x, a.y, a.z);
      const end = new THREE.Vector3(b.x, b.y, b.z);

      dir.subVectors(end, start);
      const length = dir.length();

      if (length < 0.001) {
        // Degenerate bond — store zero matrices and skip geometry
        const zero = new THREE.Matrix4().makeScale(0, 0, 0);
        this.originalMatrices.push(zero.clone(), zero.clone());
        this.mesh.setMatrixAt(idx, zero);
        this.mesh.setMatrixAt(idx + 1, zero);
        idx += 2;
        continue;
      }

      midpoint.addVectors(start, end).multiplyScalar(0.5);
      const q = new THREE.Quaternion().setFromUnitVectors(
        yAxis,
        dir.clone().normalize(),
      );
      const halfLength = length / 2;

      // Half 1: atom A → midpoint
      pos.addVectors(start, midpoint).multiplyScalar(0.5);
      dummy.position.copy(pos);
      dummy.quaternion.copy(q);
      dummy.scale.set(1, halfLength, 1);
      dummy.updateMatrix();
      this.mesh.setMatrixAt(idx, dummy.matrix);
      this.mesh.setColorAt(
        idx,
        color.setHex(CPK_COLORS[a.element.toUpperCase()] ?? 0xffffff),
      );
      this.originalMatrices.push(dummy.matrix.clone());
      idx++;

      // Half 2: midpoint → atom B
      pos.addVectors(midpoint, end).multiplyScalar(0.5);
      dummy.position.copy(pos);
      dummy.quaternion.copy(q);
      dummy.scale.set(1, halfLength, 1);
      dummy.updateMatrix();
      this.mesh.setMatrixAt(idx, dummy.matrix);
      this.mesh.setColorAt(
        idx,
        color.setHex(CPK_COLORS[b.element.toUpperCase()] ?? 0xffffff),
      );
      this.originalMatrices.push(dummy.matrix.clone());
      idx++;
    }

    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
  }

  /** Returns the number of valid (renderable) bonds. Used to size bondInstanceEnabled[]. */
  getValidBondCount(): number {
    return this.validBonds.length;
  }

  // ── Colour ──────────────────────────────────────────────────────────────────

  updateColors(atoms: Atom[], scheme: Record<string, number>): void {
    const color = new THREE.Color();
    let idx = 0;
    for (const bond of this.validBonds) {
      const a = atoms[bond.a];
      const b = atoms[bond.b];
      if (!a || !b) {
        idx += 2;
        continue;
      }
      this.mesh.setColorAt(
        idx++,
        color.setHex(scheme[a.element.toUpperCase()] ?? 0xffffff),
      );
      this.mesh.setColorAt(
        idx++,
        color.setHex(scheme[b.element.toUpperCase()] ?? 0xffffff),
      );
    }
    this.mesh.instanceColor!.needsUpdate = true;
  }

  // ── Trajectory ──────────────────────────────────────────────────────────────

  /** Recomputes bond geometry from a new flat positions array and updates originalMatrices. */
  updatePositions(positions: Float32Array, centroid?: THREE.Vector3): void {
    const dummy = new THREE.Object3D();
    const yAxis = new THREE.Vector3(0, 1, 0);
    const dir = new THREE.Vector3();
    const midpoint = new THREE.Vector3();
    const pos = new THREE.Vector3();
    const start = new THREE.Vector3();
    const end = new THREE.Vector3();
    const cx = centroid?.x ?? 0;
    const cy = centroid?.y ?? 0;
    const cz = centroid?.z ?? 0;

    let idx = 0;
    for (const bond of this.validBonds) {
      start.set(
        positions[bond.a * 3] - cx,
        positions[bond.a * 3 + 1] - cy,
        positions[bond.a * 3 + 2] - cz,
      );
      end.set(
        positions[bond.b * 3] - cx,
        positions[bond.b * 3 + 1] - cy,
        positions[bond.b * 3 + 2] - cz,
      );

      dir.subVectors(end, start);
      const length = dir.length();
      if (length < 0.001) {
        idx += 2;
        continue;
      }

      midpoint.addVectors(start, end).multiplyScalar(0.5);
      const q = new THREE.Quaternion().setFromUnitVectors(
        yAxis,
        dir.clone().normalize(),
      );
      const halfLength = length / 2;

      pos.addVectors(start, midpoint).multiplyScalar(0.5);
      dummy.position.copy(pos);
      dummy.quaternion.copy(q);
      dummy.scale.set(1, halfLength, 1);
      dummy.updateMatrix();
      this.mesh.setMatrixAt(idx, dummy.matrix);
      this.originalMatrices[idx] = dummy.matrix.clone();
      idx++;

      pos.addVectors(midpoint, end).multiplyScalar(0.5);
      dummy.position.copy(pos);
      dummy.quaternion.copy(q);
      dummy.scale.set(1, halfLength, 1);
      dummy.updateMatrix();
      this.mesh.setMatrixAt(idx, dummy.matrix);
      this.originalMatrices[idx] = dummy.matrix.clone();
      idx++;
    }

    this.mesh.instanceMatrix.needsUpdate = true;

    // Re-apply the visibility mask so bonds that were disabled before the position
    // update remain hidden. Without this, updatePositions would restore all bond
    // instance matrices to their canonical (visible) form, ignoring bondInstanceEnabled.
    if (this.lastBondInstanceEnabled !== null) {
      this.applyBondInstanceVisibility(this.lastBondInstanceEnabled);
    }
  }

  // ── Visibility ──────────────────────────────────────────────────────────────

  /**
   * Writes enabled/disabled state into bondInstanceEnabled[] for every bond
   * half-instance whose endpoint atom belongs to layerAtomIndices.
   *
   * Half 2n   → endpoint is atom A (bond.a)
   * Half 2n+1 → endpoint is atom B (bond.b)
   *
   * Both halves of a bond must be enabled for the bond to render (enforced in
   * applyBondInstanceVisibility). This means: if atom A's layer disables its
   * half, the whole bond disappears even if atom B's layer is enabled — which
   * is the correct behaviour for cross-layer bonds (e.g. ligand–protein).
   * If you want cross-layer bonds always visible, enable both endpoint layers.
   */
  setLayerBondEnabled(
    layerAtomIndices: Set<number>,
    enabled: boolean,
    bondInstanceEnabled: boolean[],
  ): void {
    let idx = 0;
    for (const bond of this.validBonds) {
      if (layerAtomIndices.has(bond.a)) bondInstanceEnabled[idx] = enabled;
      if (layerAtomIndices.has(bond.b)) bondInstanceEnabled[idx + 1] = enabled;
      idx += 2;
    }
  }

  /**
   * Pushes bondInstanceEnabled[] state to the GPU.
   *
   * A bond (both halves) renders when BOTH half-instance flags are true.
   * This prevents dangling half-bonds when one endpoint's layer is disabled.
   *
   * Atom sphere visibility does NOT gate bonds here — bonds are independent
   * of whether atom spheres are drawn. This enables bonds-only rendering.
   */
  applyBondInstanceVisibility(bondInstanceEnabled: boolean[]): void {
    // Keep a reference so updatePositions can re-apply after recomputing geometry.
    this.lastBondInstanceEnabled = bondInstanceEnabled;

    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    let idx = 0;
    for (let b = 0; b < this.validBonds.length; b++) {
      const half1On = bondInstanceEnabled[idx] ?? true;
      const half2On = bondInstanceEnabled[idx + 1] ?? true;
      // Both halves must be enabled — no dangling half-cylinders
      const bothOn = half1On && half2On;
      this.mesh.setMatrixAt(idx, bothOn ? this.originalMatrices[idx] : zero);
      this.mesh.setMatrixAt(
        idx + 1,
        bothOn ? this.originalMatrices[idx + 1] : zero,
      );
      idx += 2;
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /**
   * Legacy method kept for call sites that only have atom visibility.
   * Treats all bond instances as enabled and only gates on atom-sphere visibility.
   * Prefer applyBondInstanceVisibility for new code.
   */
  applyAtomAndBondVisibility(
    // atomSphereVisible: boolean[],
    bondInstanceEnabled: boolean[],
  ): void {
    // Merge: a half-instance shows only when its own flag is on.
    // Atom sphere state is intentionally ignored — bond visibility is independent.
    this.applyBondInstanceVisibility(bondInstanceEnabled);
  }

  /** @deprecated Use applyBondInstanceVisibility. */
  applyAtomVisibilityToBonds(_atomVisible: boolean[]): void {
    // No-op: bond visibility is now fully driven by bondInstanceEnabled[].
    // Callers should migrate to setLayerBondEnabled + applyBondInstanceVisibility.
  }
}
