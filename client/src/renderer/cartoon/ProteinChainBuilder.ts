/**
 * cartoon/ProteinChainBuilder.ts
 *
 * COLOUR + BRIDGE-KINK FIX
 * The previous extrudeSSHomogeneous split the ribbon into separate extrudeRibbon
 * calls at every SS boundary. The two meshes shared a boundary ring but had
 * discontinuous normals, producing a hard lighting crease at every helix↔coil
 * transition.
 *
 * Fix: build a per-point color array (one THREE.Color per spline point) then
 * call extrudeRibbon exactly once over the full range. A single continuous mesh
 * has shared normals across SS boundaries — the crease disappears completely.
 */

import * as THREE from "three";
import type { ResidueSummary, SecondaryStructureCode } from "./types";
import { SEGMENTS_PER_RESIDUE } from "./types";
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
  H: new THREE.Color(0xff6b6b), // salmon - helix
  E: new THREE.Color(0xf5c542), // gold   - sheet / arrow
  C: new THREE.Color(0xc0c0c0), // grey   - coil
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

  // -- Per-point color array — one color per spline point --------------------------------
  // This replaces the per-SS-segment extrudeRibbon calls. With a single mesh,
  // normals are shared at SS boundaries and the bridge kink disappears.
  const pointColors: THREE.Color[] = points.map((_, splineIndex) => {
    const t = splineIndex / Math.max(1, totalSegments);
    const residueIndex = Math.min(Math.floor(t * n), n - 1);
    return SS_COLORS[residues[residueIndex]?.SecondaryStructureCode ?? "C"];
  });

  // -- Find arrowhead zones ---------------------------------------------------------------
  const arrowRanges = findArrowheadRanges(residues, totalSegments);

  // -- Assemble geometry pieces ----------------------------------------------------------------
  const geometryPieces: THREE.BufferGeometry[] = [];

  // N-terminus cap
  geometryPieces.push(
    buildEndCap(
      points[0],
      frames[0],
      profiles[0],
      SS_COLORS[residues[0].SecondaryStructureCode],
    ),
  );

  let segmentCursor = 0;

  for (const arrowRange of arrowRanges) {
    // Single ribbon call from cursor to arrowhead start — no SS boundary cuts
    if (arrowRange.startPoint > segmentCursor + 1) {
      geometryPieces.push(
        extrudeRibbon(
          points.slice(segmentCursor, arrowRange.startPoint + 1),
          frames.slice(segmentCursor, arrowRange.startPoint + 1),
          profiles.slice(segmentCursor, arrowRange.startPoint + 1),
          pointColors.slice(segmentCursor, arrowRange.startPoint + 1),
        ),
      );
    }

    geometryPieces.push(
      buildArrowheadGeometry(points, frames, arrowRange, SS_COLORS.E),
    );
    segmentCursor = arrowRange.endPoint + 1;
  }

  // Remaining ribbon after last arrowhead (or whole ribbon if no arrows)
  if (segmentCursor < points.length - 1) {
    geometryPieces.push(
      extrudeRibbon(
        points.slice(segmentCursor),
        frames.slice(segmentCursor),
        profiles.slice(segmentCursor),
        pointColors.slice(segmentCursor),
      ),
    );
  }

  // C-terminus cap
  const lastIndex = points.length - 1;
  geometryPieces.push(
    buildEndCap(
      points[lastIndex],
      frames[lastIndex],
      profiles[lastIndex],
      SS_COLORS[residues[n - 1].SecondaryStructureCode],
    ),
  );

  if (geometryPieces.length === 0) return null;

  const merged = mergeGeometries(geometryPieces);
  merged.computeVertexNormals();
  return merged;
}