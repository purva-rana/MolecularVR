/**
 * cartoon/CartoonRenderer.ts
 *
 * Responsibilities:
 *  1. Build ResidueSummary[] from atoms + SS array (via ResidueSummary.ts).
 *  2. Group residues by chain and molecule type.
 *  3. Dispatch each chain to the appropriate builder:
 *       protein   → ProteinChainBuilder
 *       dna / rna → NucleicAcidChainBuilder
 *  4. Merge all chain geometries into a single THREE.Mesh.
 *  5. Handle trajectory frame updates (position patches on existing atom list).
 *
 * This file intentionally contains no geometry math - it only orchestrates the
 * modules above. If you need to tweak rendering behaviour, go to the relevant
 * sub-module rather than touching this file.
 *
 * TRAJECTORY PLAYBACK PERFORMANCE
 * 
 *  - On construction, build geometry and store the position/normal
 *    Float32Array references.
 *  - On updatePositions: recompute the spline from new Cα positions, write
 *    the new vertex positions/normals into the SAME arrays, set needsUpdate.
 *  - No geometry disposal, no GC pressure.
 *
 * NOTE: SS codes are intentionally kept static across trajectory frames.
 * DSSP is run once on frame 0 — rerunning DSSP per-frame would be prohibitively slow
 * and is not expected by users of cartoon representations.
 */

import * as THREE from "three";
import type { Atom } from "../../molstar/molstarUtils";
import type { SecondaryStructureCode } from "./types";
import { buildResidueSummaries } from "./ResidueSummary";
import { buildProteinChainGeometry } from "./ProteinChainBuilder";
import { buildNucleicChainGeometry } from "./NucleicAcidChainBuilder";
import { mergeGeometries } from "./GeometryExtruder";

export class CartoonRenderer {
  public mesh: THREE.Mesh;

  private atoms: Atom[];
  private ssPerResidue: SecondaryStructureCode[];

  // References into the live geometry buffers — updated in-place each frame
  private positionBuffer: Float32Array | null = null;
  private normalBuffer:   Float32Array | null = null;
  private vertexCount = 0;

  constructor(atoms: Atom[], ssPerResidue: SecondaryStructureCode[]) {
    this.atoms        = atoms;
    this.ssPerResidue = ssPerResidue;

    const geometry = this.buildGeometry(atoms);
    this.cacheBufferRefs(geometry);

    this.mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({
        roughness: 0.55,
        metalness: 0.0,
        side: THREE.DoubleSide,
        vertexColors: true,
      }),
    );
  }

  // ── Geometry construction ─────────────────────────────────────────────────

  private buildGeometry(atoms: Atom[]): THREE.BufferGeometry {
    const allResidues = buildResidueSummaries(atoms, this.ssPerResidue);
    if (allResidues.length < 2) return new THREE.BufferGeometry();

    // Group by (chainId, moleculeType)
    const chainMap = new Map<string, typeof allResidues>();
    for (const residue of allResidues) {
      const key = `${residue.chainId}:${residue.moleculeType}`;
      if (!chainMap.has(key)) chainMap.set(key, []);
      chainMap.get(key)!.push(residue);
    }

    const chainGeos: THREE.BufferGeometry[] = [];
    for (const [, chainResidues] of chainMap) {
      const type = chainResidues[0].moleculeType;
      let geo: THREE.BufferGeometry | null = null;
      if (type === "protein") {
        geo = buildProteinChainGeometry(chainResidues);
      } else if (type === "dna" || type === "rna") {
        geo = buildNucleicChainGeometry(chainResidues, type);
      }
      if (geo) chainGeos.push(geo);
    }

    if (chainGeos.length === 0) return new THREE.BufferGeometry();
    return mergeGeometries(chainGeos);
  }

  /** Store references to the geometry's typed arrays so we can update them in-place. */
  private cacheBufferRefs(geo: THREE.BufferGeometry): void {
    const posAttr  = geo.getAttribute("position") as THREE.BufferAttribute | undefined;
    const normAttr = geo.getAttribute("normal")   as THREE.BufferAttribute | undefined;
    this.positionBuffer = posAttr  ? (posAttr.array  as Float32Array) : null;
    this.normalBuffer   = normAttr ? (normAttr.array as Float32Array) : null;
    this.vertexCount    = posAttr  ? posAttr.count : 0;
  }

  // ── Trajectory frame update ───────────────────────────────────────────────

  /**
   * Update cartoon geometry for a new trajectory frame.
   *
   * If the new geometry has the same vertex count as the current one
   * (same topology), positions and normals are updated in-place — no GC.
   * If the count differs (topology changed mid-trajectory — rare), the
   * geometry is fully replaced.
   *
   * @param frameCoords  Flat [x0,y0,z0, x1,y1,z1, …] for ALL atoms.
   * @param centroid     Scene centroid subtracted during initial load.
   */
  updatePositions(frameCoords: Float32Array, centroid?: THREE.Vector3): void {
    const updatedAtoms: Atom[] = this.atoms.map((atom, i) => ({
      ...atom,
      x: frameCoords[i * 3]     - (centroid?.x || 0),
      y: frameCoords[i * 3 + 1] - (centroid?.y || 0),
      z: frameCoords[i * 3 + 2] - (centroid?.z || 0),
    }));

    const newGeo = this.buildGeometry(updatedAtoms);
    const newPosAttr = newGeo.getAttribute("position") as THREE.BufferAttribute;

    if (this.positionBuffer && newPosAttr.count === this.vertexCount) {
      // ── Fast path: in-place buffer mutation ──────────────────────────────
      const newPos  = newPosAttr.array  as Float32Array;
      const newNorm = (newGeo.getAttribute("normal") as THREE.BufferAttribute | undefined)?.array as Float32Array | undefined;

      this.positionBuffer.set(newPos);
      if (this.normalBuffer && newNorm) this.normalBuffer.set(newNorm);

      const posAttr  = this.mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
      const normAttr = this.mesh.geometry.getAttribute("normal")   as THREE.BufferAttribute | undefined;
      posAttr.needsUpdate  = true;
      if (normAttr) normAttr.needsUpdate = true;

      // Dispose the temporary geometry — we copied its data, don't need the object
      newGeo.dispose();
    } else {
      // ── Slow path: full geometry replacement (topology changed) ────────────
      this.mesh.geometry.dispose();
      this.mesh.geometry = newGeo;
      this.cacheBufferRefs(newGeo);
    }
  }

  // ── Cleanup ───────────────────────────────────────────────────────────────

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.positionBuffer = null;
    this.normalBuffer   = null;
  }
}