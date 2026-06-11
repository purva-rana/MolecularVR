/**
 * cartoon/CartoonRenderer.ts
 *
 * Builds one THREE.Mesh per molecule type (protein / dna / rna) so each
 * polymer layer can be shown or hidden independently via setTypeVisible().
 *
 * The public `mesh` property is a THREE.Group containing up to three child
 * meshes. MoleculeController treats the group as a single scene object and
 * calls mesh.visible to gate the whole cartoon; per-type visibility is
 * controlled via setTypeVisible('protein'|'dna'|'rna', boolean).
 *
 * 
 * Responsibilities:
 *  1. Build ResidueSummary[] from atoms + SS array (via ResidueSummary.ts).
 *  2. Group residues by chain and molecule type.
 *  3. Dispatch each chain to the appropriate builder:
 *       protein   → ProteinChainBuilder
 *       dna / rna → NucleicAcidChainBuilder
 *  4. Add all chain geometries into a single THREE.Group.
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

type MolType = "protein" | "dna" | "rna";

interface TypeMesh {
  mesh: THREE.Mesh;
  positionBuffer: Float32Array | null;
  normalBuffer: Float32Array | null;
  vertexCount: number;
}

export class CartoonRenderer {
  /**
   * A THREE.Group that contains one child Mesh per present molecule type.
   * MoleculeController adds this group to the scene and can toggle
   * `group.visible` to show/hide the whole cartoon at once.
   */
  public mesh: THREE.Group;

  private atoms: Atom[];
  private ssPerResidue: SecondaryStructureCode[];

  // One entry per molecule type that has geometry in the loaded structure.
  private typeMeshes: Map<MolType, TypeMesh> = new Map();

  constructor(atoms: Atom[], ssPerResidue: SecondaryStructureCode[]) {
    this.atoms = atoms;
    this.ssPerResidue = ssPerResidue;

    this.mesh = new THREE.Group();
    this.buildTypeMeshes(atoms);
  }

  // ── Geometry construction ─────────────────────────────────────────────────

  private buildTypeMeshes(atoms: Atom[]): void {
    const allResidues = buildResidueSummaries(atoms, this.ssPerResidue);
    if (allResidues.length < 2) return;

    // Group residues by (moleculeType, chainId) — one entry per chain per type
    const byType = new Map<MolType, Map<string, typeof allResidues>>();

    for (const residue of allResidues) {
      const mt = residue.moleculeType as MolType;
      if (mt !== "protein" && mt !== "dna" && mt !== "rna") continue;
      if (!byType.has(mt)) byType.set(mt, new Map());
      const chainMap = byType.get(mt)!;
      if (!chainMap.has(residue.chainId)) chainMap.set(residue.chainId, []);
      chainMap.get(residue.chainId)!.push(residue);
    }

    for (const [molType, chainMap] of byType) {
      const chainGeos: THREE.BufferGeometry[] = [];
      for (const [, chainResidues] of chainMap) {
        let geo: THREE.BufferGeometry | null = null;
        if (molType === "protein") {
          geo = buildProteinChainGeometry(chainResidues);
        } else {
          geo = buildNucleicChainGeometry(chainResidues, molType);
        }
        if (geo) chainGeos.push(geo);
      }
      if (chainGeos.length === 0) continue;

      const merged = mergeGeometries(chainGeos);
      const material = new THREE.MeshStandardMaterial({
        roughness: 0.55,
        metalness: 0.0,
        side: THREE.DoubleSide,
        vertexColors: true,
      });
      const typeMesh = new THREE.Mesh(merged, material);
      typeMesh.userData.molType = molType;

      this.mesh.add(typeMesh);
      this.typeMeshes.set(molType, {
        mesh: typeMesh,
        positionBuffer: this.extractBuffer(merged, "position"),
        normalBuffer: this.extractBuffer(merged, "normal"),
        vertexCount: merged.getAttribute("position")?.count ?? 0,
      });
    }
  }

  private extractBuffer(
    geo: THREE.BufferGeometry,
    name: string,
  ): Float32Array | null {
    const attr = geo.getAttribute(name) as THREE.BufferAttribute | undefined;
    return attr ? (attr.array as Float32Array) : null;
  }

  // ── Per-type visibility ───────────────────────────────────────────────────

  /**
   * Show or hide the geometry for one molecule type.
   * Called by MoleculeController.setSubsetCartoonEnabled / setSubsetVisible.
   */
  setTypeVisible(molType: MolType, visible: boolean): void {
    const entry = this.typeMeshes.get(molType);
    if (entry) entry.mesh.visible = visible;
  }

  getTypeVisible(molType: MolType): boolean {
    return this.typeMeshes.get(molType)?.mesh.visible ?? false;
  }

  /** True if the renderer has geometry for this molecule type. */
  hasType(molType: MolType): boolean {
    return this.typeMeshes.has(molType);
  }

  // ── Trajectory frame update ───────────────────────────────────────────────

  updatePositions(frameCoords: Float32Array, centroid?: THREE.Vector3): void {
    const cx = centroid?.x ?? 0;
    const cy = centroid?.y ?? 0;
    const cz = centroid?.z ?? 0;

    const updatedAtoms: Atom[] = this.atoms.map((atom, i) => ({
      ...atom,
      x: frameCoords[i * 3] - cx,
      y: frameCoords[i * 3 + 1] - cy,
      z: frameCoords[i * 3 + 2] - cz,
    }));

    // Update each type mesh independently
    for (const [molType, entry] of this.typeMeshes) {
      this.updateTypeMesh(molType, entry, updatedAtoms);
    }
  }

  private updateTypeMesh(
    molType: MolType,
    entry: TypeMesh,
    updatedAtoms: Atom[],
  ): void {
    // Rebuild geometry for this type only
    const allResidues = buildResidueSummaries(updatedAtoms, this.ssPerResidue);
    const chainGeos: THREE.BufferGeometry[] = [];

    // Re-group by chain for this molecule type
    const chainMap = new Map<string, typeof allResidues>();
    for (const r of allResidues) {
      if ((r.moleculeType as MolType) !== molType) continue;
      if (!chainMap.has(r.chainId)) chainMap.set(r.chainId, []);
      chainMap.get(r.chainId)!.push(r);
    }
    for (const [, chainResidues] of chainMap) {
      const geo =
        molType === "protein"
          ? buildProteinChainGeometry(chainResidues)
          : buildNucleicChainGeometry(chainResidues, molType);
      if (geo) chainGeos.push(geo);
    }
    if (chainGeos.length === 0) return;

    const newGeo = mergeGeometries(chainGeos);
    const newPosAttr = newGeo.getAttribute("position") as THREE.BufferAttribute;

    if (entry.positionBuffer && newPosAttr.count === entry.vertexCount) {
      // Fast path: in-place buffer mutation
      const newPos = newPosAttr.array as Float32Array;
      const newNorm = (
        newGeo.getAttribute("normal") as THREE.BufferAttribute | undefined
      )?.array as Float32Array | undefined;
      entry.positionBuffer.set(newPos);
      if (entry.normalBuffer && newNorm) entry.normalBuffer.set(newNorm);

      const posAttr = entry.mesh.geometry.getAttribute(
        "position",
      ) as THREE.BufferAttribute;
      const normAttr = entry.mesh.geometry.getAttribute("normal") as
        | THREE.BufferAttribute
        | undefined;
      posAttr.needsUpdate = true;
      if (normAttr) normAttr.needsUpdate = true;
      newGeo.dispose();
    } else {
      // Slow path: topology changed
      entry.mesh.geometry.dispose();
      entry.mesh.geometry = newGeo;
      entry.positionBuffer = this.extractBuffer(newGeo, "position");
      entry.normalBuffer = this.extractBuffer(newGeo, "normal");
      entry.vertexCount = newPosAttr.count;
    }
  }

  // ── Cleanup ───────────────────────────────────────────────────────────────

  dispose(): void {
    for (const entry of this.typeMeshes.values()) {
      entry.mesh.geometry.dispose();
      (entry.mesh.material as THREE.Material).dispose();
      entry.positionBuffer = null;
      entry.normalBuffer = null;
    }
    this.typeMeshes.clear();
    this.mesh.clear();
  }
}
