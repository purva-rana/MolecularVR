/**
 * cartoon/ProteinChainBuilder.ts
 *
 * Each SS segment (helix run, coil run, sheet run) is extruded as a fully
 * independent mesh with its own end caps, then computeVertexNormals() is
 * called per-segment before merging. This means:
 *
 *  - No normal bleeding across SS boundaries → clean lighting at transitions.
 *  - Each segment terminates with a flat cap → clean rectangular/circular face.
 *  - Each segment opens with a flat cap (flipped normal) → clean opening face.
 *  - Arrowheads are built from the sheet segment's spline range.
 *  - The coil after an arrowhead starts at the arrowhead tip point (same
 *    position) so there is no spatial gap.
 */

import * as THREE from "three";
import type { ResidueSummary, SecondaryStructureCode } from "./types";
import { SEGMENTS_PER_RESIDUE } from "./types";
import { buildProteinSpline } from "./SplineBuilder";
import { profileForSS } from "./ProfileBuilder";
import {
  extrudeRibbon,
  buildEndCap,
  buildArrowheadGeometry,
  findArrowheadRanges,
  mergeGeometries,
} from "./GeometryExtruder";

const SS_COLORS: Record<SecondaryStructureCode, THREE.Color> = {
  H: new THREE.Color(0xff6b6b),
  E: new THREE.Color(0xf5c542),
  C: new THREE.Color(0xc0c0c0),
};

/** Collect contiguous SS runs as [startSplinePoint, endSplinePoint, ssCode] */
interface SSRun {
  startPoint: number;
  endPoint: number;
  ss: SecondaryStructureCode;
}

function buildSSRuns(
  residues: ResidueSummary[],
  totalSegments: number,
): SSRun[] {
  const n = residues.length;
  const runs: SSRun[] = [];

  let runStart = 0;
  let currentSS = residues[0].SecondaryStructureCode;

  for (let ri = 1; ri <= n; ri++) {
    const ss = ri < n ? residues[ri].SecondaryStructureCode : null;
    if (ss !== currentSS) {
      // Convert residue boundary to spline point boundary
      const splineEnd = Math.round((ri / n) * totalSegments);
      runs.push({
        startPoint: runStart,
        endPoint: Math.min(splineEnd, totalSegments),
        ss: currentSS,
      });
      runStart = Math.round((ri / n) * totalSegments);
      if (ss !== null) currentSS = ss;
    }
  }

  return runs;
}

/**
 * Build one independent segment mesh: extrude + opening cap + closing cap,
 * then computeVertexNormals() so normals are local to this segment only.
 */
function buildSegmentGeometry(
  points: THREE.Vector3[],
  frames: import("./types").LocalFrame[],
  startPoint: number,
  endPoint: number,
  ss: SecondaryStructureCode,
  isFirst: boolean,
  isLast: boolean,
): THREE.BufferGeometry {
  const segPoints = points.slice(startPoint, endPoint + 1);
  const segFrames = frames.slice(startPoint, endPoint + 1);
  const profile = profileForSS(ss);
  const segProfiles = segPoints.map(() => profile);
  const color = SS_COLORS[ss];
  const segColors = segPoints.map(() => color);

  const pieces: THREE.BufferGeometry[] = [];

  // Opening cap (flipped normal — faces back toward previous segment)
  // Skip for the very first segment since N-terminus cap handles it.
  if (!isFirst) {
    pieces.push(buildEndCap(segPoints[0], segFrames[0], profile, color,
    // true
  ));
  }

  pieces.push(extrudeRibbon(segPoints, segFrames, segProfiles, segColors));

  // Closing cap
  const last = segPoints.length - 1;
  // Skip for the very last segment since C-terminus cap handles it.
  if (!isLast) {
    pieces.push(
      buildEndCap(segPoints[last], segFrames[last], profile, color, 
        // false
      ),
    );
  }

  const merged = mergeGeometries(pieces);
  merged.computeVertexNormals(); // local normals — no bleeding to adjacent segments
  return merged;
}

export function buildProteinChainGeometry(
  residues: ResidueSummary[],
): THREE.BufferGeometry | null {
  if (residues.length < 3) return null;

  const n = residues.length;
  const totalSegments = n * SEGMENTS_PER_RESIDUE;

  const { points, frames } = buildProteinSpline(residues);
  const ssRuns = buildSSRuns(residues, totalSegments);
  const arrowRanges = findArrowheadRanges(residues, totalSegments);

  const allPieces: THREE.BufferGeometry[] = [];

  // N-terminus cap
  allPieces.push(
    buildEndCap(
      points[0],
      frames[0],
      profileForSS(residues[0].SecondaryStructureCode),
      SS_COLORS[residues[0].SecondaryStructureCode],
      // false,
    ),
  );

  for (let ri = 0; ri < ssRuns.length; ri++) {
    const run = ssRuns[ri];
    const isFirst = ri === 0;
    const isLast = ri === ssRuns.length - 1;

    if (run.ss === "E") {
      // Find the arrowhead range for this sheet run (if any)
      const arrow = arrowRanges.find(
        (a) => a.startPoint >= run.startPoint && a.endPoint <= run.endPoint,
      );

      if (arrow) {
        // Sheet body before the arrowhead taper (if there is any)
        if (arrow.startPoint > run.startPoint) {
          allPieces.push(
            buildSegmentGeometry(
              points,
              frames,
              run.startPoint,
              arrow.startPoint,
              "E",
              isFirst,
              false,
            ),
          );
        } else if (!isFirst) {
          // No sheet body — just an opening cap at the run start
          const profile = profileForSS("E");
          const cap = buildEndCap(
            points[run.startPoint],
            frames[run.startPoint],
            profile,
            SS_COLORS.E,
            // true,
          );
          cap.computeVertexNormals();
          allPieces.push(cap);
        }

        // Arrowhead (self-contained)
        const arrowGeo = buildArrowheadGeometry(
          points,
          frames,
          arrow,
          SS_COLORS.E,
        );
        arrowGeo.computeVertexNormals();
        allPieces.push(arrowGeo);

        // Post-arrowhead coil starts at the SAME point as the arrowhead tip
        // (endPoint) so there is zero spatial gap. The next SS run handles this
        // — we just need to make sure the next run's opening cap is at endPoint,
        // not endPoint+1. We do this by patching the next run's startPoint.
        if (ri + 1 < ssRuns.length) {
          ssRuns[ri + 1].startPoint = arrow.endPoint;
        }
      } else {
        // Sheet run with no arrowhead — extrude normally
        allPieces.push(
          buildSegmentGeometry(
            points,
            frames,
            run.startPoint,
            run.endPoint,
            "E",
            isFirst,
            isLast,
          ),
        );
      }
    } else {
      allPieces.push(
        buildSegmentGeometry(
          points,
          frames,
          run.startPoint,
          run.endPoint,
          run.ss,
          isFirst,
          isLast,
        ),
      );
    }
  }

  // C-terminus cap
  const lastPoint = points.length - 1;
  allPieces.push(
    buildEndCap(
      points[lastPoint],
      frames[lastPoint],
      profileForSS(residues[n - 1].SecondaryStructureCode),
      SS_COLORS[residues[n - 1].SecondaryStructureCode],
      // false,
    ),
  );

  const merged = mergeGeometries(allPieces);
  // Do NOT call computeVertexNormals() here — each segment already has correct
  // local normals. Recomputing here would average across segment boundaries again.
  return merged;
}
