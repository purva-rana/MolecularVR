/**
 * cartoon/NucleicAcidChainBuilder.ts
 *
 * Builds the ribbon geometry for a single DNA or RNA chain.
 *
 * The representation is a uniform circular tube through phosphorus (P) atom
 * positions - analogous to the coil tube in protein cartoon but sized slightly
 * larger. Base planes are not rendered in this initial implementation (that
 * requires nucleotide pairing geometry and is a separate feature).
 *
 * Color: cyan for RNA, orange for DNA - conventional in most viewers.
 *
 * If you later want to add base planes:
 *  - Extract C1' and N1/N9 (glycosidic N) positions per nucleotide.
 *  - Build a flat quad for each base perpendicular to the C1'→N1/N9 vector.
 *  - Color by base identity (A/T/G/C/U).
 */

import * as THREE from "three";
import type { ResidueSummary, MoleculeType } from "./types"; ;
import { buildNucleicSpline } from "./SplineBuilder";
import { buildNucleicProfiles } from "./ProfileBuilder";
import { extrudeRibbon, buildEndCap, mergeGeometries } from "./GeometryExtruder";
import { SEGMENTS_PER_RESIDUE } from "./types"; ;

/** DNA and RNA tube colors (RGB 0–1 range). */
const DNA_COLOR = new THREE.Color(0xff8800); // orange
const RNA_COLOR = new THREE.Color(0x00cccc); // cyan

/**
 * Build a tube mesh for a single nucleic acid chain.
 *
 * @param residues   All nucleic-acid residues of one chain, sorted by seq.
 * @param chainType  "dna" or "rna" - determines tube colour.
 */
export function buildNucleicChainGeometry(
  residues: ResidueSummary[],
  chainType: MoleculeType,
): THREE.BufferGeometry | null {
  if (residues.length < 2) return null;

  const color = chainType === "dna" ? DNA_COLOR : RNA_COLOR;
  const colors = Array(residues.length * SEGMENTS_PER_RESIDUE).fill(color);
  const totalSegments = residues.length * SEGMENTS_PER_RESIDUE;
  const { points, frames } = buildNucleicSpline(residues);
  const profiles = buildNucleicProfiles(totalSegments);

  // Main tube
    const pieces: THREE.BufferGeometry[] = [
    extrudeRibbon(points, frames, profiles, colors),
    buildEndCap(points[0], frames[0], profiles[0], color), //start cap
    buildEndCap(points[points.length - 1], frames[frames.length - 1], profiles[profiles.length - 1], color), //end cap
  ];

  const merged = mergeGeometries(pieces);
  merged.computeVertexNormals();

  // // Assign a flat per-vertex color so the merged geometry can share a
  // // MeshStandardMaterial with vertexColors: true across chains
  // assignFlatColor(merged, chainType === "dna" ? DNA_COLOR : RNA_COLOR);

  return merged;
}

// function assignFlatColor(geo: THREE.BufferGeometry, color: THREE.Color): void {
//   const posAttr = geo.getAttribute("position") as THREE.BufferAttribute;
//   const colors: number[] = [];
//   for (let i = 0; i < posAttr.count; i++) {
//     colors.push(color.r, color.g, color.b);
//   }
//   geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
// }