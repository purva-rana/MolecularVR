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
 */

import * as THREE from "three";
import type { Atom } from "../../molstar/molstarUtils"; 
import type { SecondaryStructureCode } from "../../shared/types"; 
import { buildResidueSummaries } from "./ResidueSummary";
import { buildProteinChainGeometry } from "./ProteinChainBuilder";
import { buildNucleicChainGeometry } from "./NucleicAcidChainBuilder";
import { mergeGeometries } from "./GeometryExtruder";

export class CartoonRenderer {
  /** The Three.js mesh - add this to your scene / group. */
  public mesh: THREE.Mesh;

  // Kept for updatePositions() - we need atom identity to rebuild geometry
  private atoms: Atom[];
  private ssPerResidue: SecondaryStructureCode[];

  constructor(atoms: Atom[], ssPerResidue: SecondaryStructureCode[]) {
    this.atoms = atoms;
    this.ssPerResidue = ssPerResidue;

    const geometry = this.buildGeometry(atoms);
    const material = new THREE.MeshStandardMaterial({
      roughness: 0.55,
      metalness: 0.2,
      side: THREE.DoubleSide,
      vertexColors: true,
    });

    this.mesh = new THREE.Mesh(geometry, material);
  }

  // -- Geometry construction ------------------------------------------------------------------

  private buildGeometry(atoms: Atom[]): THREE.BufferGeometry {
    // Convert flat atom list → per-residue summaries with molecule-type detection
    const allResidues = buildResidueSummaries(atoms, this.ssPerResidue);

    if (allResidues.length < 2) {
      return new THREE.BufferGeometry(); // nothing to render
    }

    // Group residues by (chainId, moleculeType) so each chain gets its own
    // spline. A chain that switches from protein to nucleic acid mid-way is
    // treated as two separate chains (extremely rare in real structures but
    // handled correctly by the key).
    const chainMap = new Map<string, typeof allResidues>();

    for (const residue of allResidues) {
      const key = `${residue.chainId}:${residue.moleculeType}`;
      if (!chainMap.has(key)) chainMap.set(key, []);
      chainMap.get(key)!.push(residue);
    }

    // Build geometry for each chain and collect
    const chainGeometries: THREE.BufferGeometry[] = [];

    for (const [, chainResidues] of chainMap) {
      const moleculeType = chainResidues[0].moleculeType;
      let chainGeo: THREE.BufferGeometry | null = null;

      if (moleculeType === "protein") {
        chainGeo = buildProteinChainGeometry(chainResidues);
      } else if (moleculeType === "dna" || moleculeType === "rna") {
        chainGeo = buildNucleicChainGeometry(chainResidues, moleculeType);
      }
      // "unknown" molecule type is skipped - no representation 

      if (chainGeo) chainGeometries.push(chainGeo);
    }

    if (chainGeometries.length === 0) return new THREE.BufferGeometry();

    // Merge all chains into one draw call
    return mergeGeometries(chainGeometries);
  }

  // -- Trajectory frame update ------------------------------------------------------------------

  /**
   * Patch atom positions from a trajectory frame and rebuild the cartoon.
   *
   * @param frameCoordinates Flat Float32Array [x0,y0,z0, x1,y1,z1, …] for all atoms.
   * @param centroid         Scene centroid to subtract (matches AtomRenderer centering).
   */
  updatePositions(frameCoordinates: Float32Array, centroid: THREE.Vector3): void {
    const updatedAtoms: Atom[] = this.atoms.map((atom, i) => ({
      ...atom,
      x: frameCoordinates[i * 3]     - centroid.x,
      y: frameCoordinates[i * 3 + 1] - centroid.y,
      z: frameCoordinates[i * 3 + 2] - centroid.z,
    }));

    const newGeometry = this.buildGeometry(updatedAtoms);
    this.mesh.geometry.dispose();
    this.mesh.geometry = newGeometry;
  }

  // ── Cleanup ──────────────────────────────────────────────────────────────

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}