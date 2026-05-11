/**
 * cartoon/ProteinChainBuilder.ts
 *
 * Builds the ribbon/cartoon geometry for a single protein chain.
 *
 * Pipeline:
 *  1. Build the spline (midpoint-shifted control points, parallel transport frames).
 *  2. Build per-spline-point profiles (blended at SS boundaries).
 *  3. Find arrowhead taper ranges (C-terminal end of each E-strand).
 *  4. Split the spline into ribbon segments + arrowhead segments and extrude each.
 *  5. Add end-caps at chain termini.
 *  6. Merge all geometry pieces into one BufferGeometry.
 *  7. Assign per-vertex SS colours.
 *
 * The arrowhead widening (arrow base is ARROW_BASE_SCALE × sheet width) is
 * handled inside buildArrowheadGeometry in GeometryExtruder — the profiles
 * here are standard sheet profiles up to the taper start.
 */

import * as THREE from "three";
import type { ResidueSummary, SecondaryStructureCode } from "../../shared/types";
import { SEGMENTS_PER_RESIDUE } from "../../shared/types";
import { buildProteinSpline } from "./SplineBuilder";
import { buildBlendedProfiles } from "./ProfileBuilder";
import {
  extrudeRibbon,
  buildEndCap,
  buildArrowheadGeometry,
  findArrowheadRanges,
  mergeGeometries,
} from "./GeometryExtruder";

// -- SS colour scheme (matches MolStar defaults) ------------------------------------------

const SS_COLORS: Record<SecondaryStructureCode, THREE.Color> = {
  H: new THREE.Color(0xff6b6b), // salmon — helix
  E: new THREE.Color(0xf5c542), // gold  — sheet
  C: new THREE.Color(0xc0c0c0), // grey  — coil
};

/**
 * Build the full cartoon geometry for one protein chain.
 *
 * @param residues  Sorted protein residues for this chain (caPos must be valid).
 * @returns A merged BufferGeometry, or null if the chain is too short.
 */
export function buildProteinChainGeometry(
  residues: ResidueSummary[],
): THREE.BufferGeometry | null {
  if (residues.length < 3) return null;

  const n = residues.length;
  const totalSegments = n * SEGMENTS_PER_RESIDUE;

  // -- Spline + frames ---------------------------------------------------------------
  const { points, frames } = buildProteinSpline(residues);

  // -- Profiles (per spline point, blended at SS transitions) --------------------------   
  const profiles = buildBlendedProfiles(residues, totalSegments);

  // -- Find arrowhead zones ---------------------------------------------------------------
  const arrowRanges = findArrowheadRanges(residues, totalSegments);

  // -- Assemble geometry pieces ----------------------------------------------------------------
  const geometryPieces: THREE.BufferGeometry[] = [];

  // Start cap at the N-terminus
  geometryPieces.push(buildEndCap(points[0], frames[0], profiles[0]));

  // Walk through the spline, emitting ribbon segments between arrowhead zones
  let segmentCursor = 0;

  for (const arrowRange of arrowRanges) {
    // Ribbon from cursor up to (and including) the start of this arrowhead
    if (arrowRange.startPoint > segmentCursor + 1) {
      const ribbonEnd = arrowRange.startPoint + 1; // +1 so rings overlap cleanly
      geometryPieces.push(
        extrudeRibbon(
          points.slice(segmentCursor, ribbonEnd),
          frames.slice(segmentCursor, ribbonEnd),
          profiles.slice(segmentCursor, ribbonEnd),
        ),
      );
    }

    // Arrowhead taper geometry
    geometryPieces.push(buildArrowheadGeometry(points, frames, arrowRange));

    segmentCursor = arrowRange.endPoint + 1;
  }

  // Remaining ribbon after the last arrowhead (or the entire ribbon if no sheets)
  if (segmentCursor < points.length - 1) {
    geometryPieces.push(
      extrudeRibbon(
        points.slice(segmentCursor),
        frames.slice(segmentCursor),
        profiles.slice(segmentCursor),
      ),
    );
  }

  // End cap at the C-terminus
  const lastIndex = points.length - 1;
  geometryPieces.push(
    buildEndCap(points[lastIndex], frames[lastIndex], profiles[lastIndex]),
  );

  if (geometryPieces.length === 0) return null;

  // -- Merge, recompute normals, assign SS vertex colours -------------------------------
  const merged = mergeGeometries(geometryPieces);
  merged.computeVertexNormals();
  assignSSVertexColors(merged, residues, totalSegments);

  return merged;
}

// -- Vertex colour assignment -----------------------------------------------------------

/**
 * Assign per-vertex SS colours based on which residue each spline ring belongs to.
 *
 * The merged geometry interleaves ribbon segments and arrowhead geometry, so we
 * map each vertex back to a residue via its position in the vertex array.
 * This is an approximation — it colours each ring by its residue's SS type,
 * which is correct for the ribbon segments and looks fine on arrowheads.
 */
function assignSSVertexColors(
  geo: THREE.BufferGeometry,
  residues: ResidueSummary[],
  totalSegments: number,
): void {
  const posAttr = geo.getAttribute("position") as THREE.BufferAttribute;
  const colors: number[] = [];
  const n = residues.length;

  // Each "ring" of vertices corresponds to one spline point. We estimate which
  // ring a vertex belongs to by its index, then map to a residue.
  // Ring width (UNIFIED_RING_SIZE) is constant across all segment types.
  const RING_SIZE = 12; // UNIFIED_RING_SIZE from types.ts

  for (let i = 0; i < posAttr.count; i++) {
    const ring = Math.floor(i / RING_SIZE);
    const t = ring / Math.max(1, Math.ceil(posAttr.count / RING_SIZE) - 1);
    const residueIndex = Math.min(Math.floor(t * n), n - 1);
    const color = SS_COLORS[residues[residueIndex]?.SecondaryStructureCode ?? "C"];
    colors.push(color.r, color.g, color.b);
  }

  geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
}