/**
 * cartoon/ProteinChainBuilder.ts
 *
 * COLOUR FIX
 * The root cause of mixed colours was that ribbon segments between arrowheads
 * were never SS-homogeneous — a single extrudeRibbon call covered helix+coil
 * or coil+helix stretches, and any single-colour assignment was wrong for part
 * of the segment.
 *
 * Fix: split every ribbon segment into SS-homogeneous sub-segments BEFORE
 * calling extrudeRibbon. Each sub-segment covers only spline points whose
 * residue has the same SS code, so the colour passed to extrudeRibbon is
 * always exact. This is what MolStar does: separate geometry per SS type.
 *
 * The arrowhead is kept as a special case (always gold, always at the
 * C-terminal of each E-strand run).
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
    // Ribbon from cursor to arrowhead start — split into SS-homogeneous sub-segments
    if (arrowRange.startPoint > segmentCursor + 1) {
      const ribbonPieces = extrudeSSHomogeneous(
        points,
        frames,
        profiles,
        residues,
        segmentCursor,
        arrowRange.startPoint,
        totalSegments,
        n,
      );
      geometryPieces.push(...ribbonPieces);
    }

    geometryPieces.push(
      buildArrowheadGeometry(points, frames, arrowRange, SS_COLORS.E),
    );
    segmentCursor = arrowRange.endPoint + 1;
  }

  // Remaining ribbon after last arrowhead (or whole ribbon if no arrows)
  if (segmentCursor < points.length - 1) {
    const ribbonPieces = extrudeSSHomogeneous(
      points,
      frames,
      profiles,
      residues,
      segmentCursor,
      points.length - 1,
      totalSegments,
      n,
    );
    geometryPieces.push(...ribbonPieces);
  }

  // C-terminus cap
  const last = points.length - 1;
  geometryPieces.push(
    buildEndCap(
      points[last],
      frames[last],
      profiles[last],
      SS_COLORS[residues[n - 1].SecondaryStructureCode],
    ),
  );

  if (geometryPieces.length === 0) return null;

  const merged = mergeGeometries(geometryPieces);
  merged.computeVertexNormals();
  return merged;
}

// ── SS-homogeneous extrusion ──────────────────────────────────────────────────

/**
 * Split a spline range [startPt, endPt] into contiguous sub-ranges where
 * every spline point maps to the same SS code. Extrude each sub-range with
 * the correct flat colour.
 *
 * This guarantees that every call to extrudeRibbon gets a single colour —
 * eliminating the mixed-colour segments that were causing grey coil sections
 * to appear salmon and vice versa.
 */
function extrudeSSHomogeneous(
  points: THREE.Vector3[],
  frames: import("./types").LocalFrame[],
  profiles: import("./types").Profile[],
  residues: ResidueSummary[],
  startPt: number,
  endPt: number,
  totalSegments: number,
  n: number,
): THREE.BufferGeometry[] {
  const result: THREE.BufferGeometry[] = [];

  // Map each spline point in [startPt, endPt] to its residue's SS code
  function ssAt(splinePt: number): SecondaryStructureCode {
    const t = splinePt / totalSegments;
    const ri = Math.min(Math.floor(t * n), n - 1);
    return residues[ri]?.SecondaryStructureCode ?? "C";
  }

  let segStart = startPt;
  let currentSS = ssAt(startPt);

  for (let sp = startPt + 1; sp <= endPt; sp++) {
    const ss = ssAt(sp);
    if (ss !== currentSS || sp === endPt) {
      // End of a homogeneous run — extrude it
      const runEnd = sp === endPt ? sp : sp; // always include sp as overlap ring
      if (runEnd > segStart) {
        result.push(
          extrudeRibbon(
            points.slice(segStart, runEnd + 1),
            frames.slice(segStart, runEnd + 1),
            profiles.slice(segStart, runEnd + 1),
            SS_COLORS[currentSS],
          ),
        );
      }
      segStart = sp; // next segment starts at the boundary ring (shared vertex)
      currentSS = ss;
    }
  }

  return result;
}