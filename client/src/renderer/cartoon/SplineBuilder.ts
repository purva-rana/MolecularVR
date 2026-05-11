/**
 * cartoon/SplineBuilder.ts
 *
 * Builds the spline and per-point local frames used to extrude the ribbon.
 *
 * Two key improvements over a naive Catmull-Rom through Cα positions:
 *
 * 1. MIDPOINT-SHIFTED CONTROL POINTS (Carson & Bugg 1986, Kraulis 1991)
 *    For helices, the spline runs through the midpoints between consecutive
 *    Cα atoms rather than the Cα atoms themselves. This makes the ribbon
 *    follow the helix cylinder axis instead of zigzagging along the outer
 *    Cα trace, which is the main reason naive implementations look wrong.
 *
 * 2. RODRIGUES PARALLEL TRANSPORT (instead of a sign-flip hack)
 *    At each step the previous side vector is rotated by the minimal
 *    rotation that takes the previous tangent onto the current tangent.
 *    This prevents cumulative twist on curved segments.
 *
 * References:
 *   Carson & Bugg (1986) J. Mol. Graph. 4(2):121–122
 *   Kraulis (1991) J. Appl. Cryst. 24:946–950
 */

import * as THREE from "three";
import type { ResidueSummary, LocalFrame } from "../../shared/types";
import { SEGMENTS_PER_RESIDUE } from "../../shared/types";

// ── Control-point computation ────────────────────────────────────────────────

/**
 * Compute the spline control points for a protein chain.
 *
 * Strategy:
 *  - In helix (H) stretches, use midpoints between consecutive Cα pairs.
 *    This centres the spline on the helix axis.
 *  - Elsewhere, use the Cα positions directly (coil + sheet look fine as-is).
 *
 * A single Cα at a helix↔non-helix boundary keeps both segments connected.
 */
export function buildProteinControlPoints(
  residues: ResidueSummary[],
): THREE.Vector3[] {
  const controlPoints: THREE.Vector3[] = [];
  const n = residues.length;

  for (let i = 0; i < n; i++) {
    const current = residues[i];
    const next = i + 1 < n ? residues[i + 1] : null;

    const currentIsHelix = current.SecondaryStructureCode === "H";
    const nextIsHelix = next?.SecondaryStructureCode === "H";

    if (currentIsHelix && nextIsHelix && next) {
      // Both this and the next residue are helical: use their midpoint.
      controlPoints.push(
        new THREE.Vector3().addVectors(current.caPos, next.caPos).multiplyScalar(0.5),
      );
    } else {
      // Boundary or non-helix: use the Cα directly so the ribbon passes
      // through the actual atom position at strand/coil segments.
      controlPoints.push(current.caPos.clone());
    }
  }

  return controlPoints;
}

/**
 * Compute the spline control points for a nucleic acid chain.
 * Simply uses the phosphorus (P) atom positions — no midpoint shifting needed
 * since P already sits on the backbone axis.
 */
export function buildNucleicControlPoints(
  residues: ResidueSummary[],
): THREE.Vector3[] {
  return residues.map((r) => r.pPos!.clone());
}

// ── Normal-vector source ─────────────────────────────────────────────────────

/**
 * Compute one side vector per residue for protein ribbons.
 *
 * For helices: the side vector points from Cα toward the LOCAL HELIX AXIS,
 * computed as the average of cross-products over a ±2 residue window.
 * This makes the ribbon face inward (toward the helix cylinder), which is
 * the visually correct orientation.
 *
 * For strands / coils: Cα→O is correct and conventional.
 * Fallback to world-Y if O is missing.
 */
export function buildProteinSideVectors(
  residues: ResidueSummary[],
): THREE.Vector3[] {
  const n = residues.length;

  // Pre-compute per-residue raw Cα→O vectors
  const rawSideVectors: THREE.Vector3[] = residues.map((r) =>
    r.oPos
      ? new THREE.Vector3().subVectors(r.oPos, r.caPos).normalize()
      : new THREE.Vector3(0, 1, 0),
  );

  return residues.map((r, i) => {
    if (r.SecondaryStructureCode !== "H") {
      // Non-helix: Cα→O is the right orientation
      return rawSideVectors[i].clone();
    }

    // Helix: estimate local axis from cross-products of consecutive Cα–Cα vectors.
    // Use a window of ±2 residues for stability.
    const windowStart = Math.max(0, i - 2);
    const windowEnd = Math.min(n - 2, i + 2);

    const axisAccumulator = new THREE.Vector3();
    let contributionCount = 0;

    for (let j = windowStart; j < windowEnd; j++) {
      const vecA = new THREE.Vector3()
        .subVectors(residues[j + 1].caPos, residues[j].caPos)
        .normalize();
      if (j + 2 < n) {
        const vecB = new THREE.Vector3()
          .subVectors(residues[j + 2].caPos, residues[j + 1].caPos)
          .normalize();
        // Cross-product gives a vector perpendicular to both, i.e. toward helix axis
        axisAccumulator.addScaledVector(
          new THREE.Vector3().crossVectors(vecA, vecB).normalize(),
          1,
        );
        contributionCount++;
      }
    }

    if (contributionCount === 0 || axisAccumulator.lengthSq() < 1e-8) {
      // Degenerate helix (too short to estimate axis) — fall back to Cα→O
      return rawSideVectors[i].clone();
    }

    // The accumulated cross-product points roughly toward the helix axis.
    // Point the side vector from Cα TOWARD that axis direction.
    return axisAccumulator.normalize();
  });
}

// ── Frame builder ─────────────────────────────────────────────────────────────

/**
 * Build one LocalFrame per spline point using Rodrigues parallel transport.
 *
 * @param splinePoints  Evaluated spline positions.
 * @param splineTangents Tangent at each spline point (from THREE.CatmullRomCurve3).
 * @param residueSideVectors One side vector per residue (from buildProteinSideVectors).
 * @param residueCount  Number of residues (to map spline points back to residues).
 */
export function buildLocalFrames(
  splinePoints: THREE.Vector3[],
  splineTangents: THREE.Vector3[],
  residueSideVectors: THREE.Vector3[],
  residueCount: number,
): LocalFrame[] {
  const totalSegments = splinePoints.length - 1;
  const frames: LocalFrame[] = [];

  // ── Frame 0: seed from the first residue's side vector ────────────────────
  const firstTangent = splineTangents[0].clone().normalize();
  let prevSide = interpolateResidueVector(
    residueSideVectors, 0, residueCount, totalSegments,
  );

  // Project onto the plane perpendicular to tangent so side ⊥ tangent
  prevSide = projectOntoPlane(prevSide, firstTangent);
  if (prevSide.lengthSq() < 1e-10) prevSide.set(0, 1, 0);
  prevSide.normalize();

  frames.push({
    tangent: firstTangent,
    side: prevSide.clone(),
    normal: new THREE.Vector3().crossVectors(firstTangent, prevSide).normalize(),
  });

  // ── Frames 1…N: Rodrigues transport ──────────────────────────────────────
  for (let i = 1; i < splinePoints.length; i++) {
    const currentTangent = splineTangents[i].clone().normalize();

    // Rotate prevSide by the same rotation that takes prevTangent → currentTangent
    const prevTangent = frames[i - 1].tangent;
    const transportedSide = rodriguesRotate(prevSide, prevTangent, currentTangent);

    // Allow the interpolated ribbon-normal hint to gradually steer orientation.
    // We blend 10% toward the "ideal" residue side vector each step so the ribbon
    // doesn't drift far from the physical Cα→O direction over long stretches.
    const idealSide = interpolateResidueVector(
      residueSideVectors, i, residueCount, totalSegments,
    );
    const idealProjected = projectOntoPlane(idealSide, currentTangent);

    let blendedSide: THREE.Vector3;
    if (idealProjected.lengthSq() > 1e-8) {
      idealProjected.normalize();
      blendedSide = transportedSide.clone().lerp(idealProjected, 0.1).normalize();
    } else {
      blendedSide = transportedSide;
    }

    const normal = new THREE.Vector3()
      .crossVectors(currentTangent, blendedSide)
      .normalize();

    frames.push({ tangent: currentTangent, side: blendedSide, normal });
    prevSide = blendedSide;
  }

  return frames;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Interpolate the per-residue side vector array to a continuous spline-point index.
 * Maps spline point i (out of totalSegments+1) → a fractional residue index.
 */
function interpolateResidueVector(
  residueSideVectors: THREE.Vector3[],
  splinePointIndex: number,
  residueCount: number,
  totalSegments: number,
): THREE.Vector3 {
  const t = splinePointIndex / totalSegments;
  const floatResidueIndex = t * (residueCount - 1);
  const indexA = Math.min(Math.floor(floatResidueIndex), residueCount - 2);
  const indexB = Math.min(indexA + 1, residueCount - 1);
  const frac = floatResidueIndex - indexA;

  return residueSideVectors[indexA]
    .clone()
    .lerp(residueSideVectors[indexB], frac);
}

/**
 * Project vector v onto the plane perpendicular to axis (i.e. remove the component
 * along axis). Returns the projected vector (not normalised).
 */
function projectOntoPlane(v: THREE.Vector3, axis: THREE.Vector3): THREE.Vector3 {
  return v.clone().addScaledVector(axis, -v.dot(axis));
}

/**
 * Rotate vector v by the minimal rotation that maps fromDir onto toDir,
 * using Rodrigues' rotation formula.
 *
 * Unlike the sign-flip approach, this handles gradual frame rotation
 * correctly and accumulates no twist on smooth curves.
 */
function rodriguesRotate(
  v: THREE.Vector3,
  fromDir: THREE.Vector3,
  toDir: THREE.Vector3,
): THREE.Vector3 {
  const axis = new THREE.Vector3().crossVectors(fromDir, toDir);
  const sinAngle = axis.length();
  const cosAngle = fromDir.dot(toDir);

  // If the tangents are nearly parallel, no rotation needed
  if (sinAngle < 1e-8) return v.clone();

  axis.divideScalar(sinAngle); // normalise

  // Rodrigues: v_rot = v·cosθ + (axis×v)·sinθ + axis·(axis·v)·(1−cosθ)
  const crossed = new THREE.Vector3().crossVectors(axis, v);
  const dotProduct = axis.dot(v);

  return new THREE.Vector3()
    .addScaledVector(v, cosAngle)
    .addScaledVector(crossed, sinAngle)
    .addScaledVector(axis, dotProduct * (1 - cosAngle));
}

// ── Public spline construction entry points ──────────────────────────────────

export interface SplineData {
  points: THREE.Vector3[];
  tangents: THREE.Vector3[];
  frames: LocalFrame[];
}

/**
 * Build full spline data for a protein chain.
 */
export function buildProteinSpline(residues: ResidueSummary[]): SplineData {
  const controlPoints = buildProteinControlPoints(residues);
  return buildSplineFromControlPoints(
    controlPoints,
    buildProteinSideVectors(residues),
    residues.length,
  );
}

/**
 * Build full spline data for a nucleic acid chain.
 * Orientation defaults to world-Y (no O atom equivalent for nucleic acids).
 */
export function buildNucleicSpline(residues: ResidueSummary[]): SplineData {
  const controlPoints = buildNucleicControlPoints(residues);
  // For nucleic acids we use world-Y as the "side" hint — the tube has
  // circular cross-section so orientation doesn't matter visually.
  const sideVectors = residues.map(() => new THREE.Vector3(0, 1, 0));
  return buildSplineFromControlPoints(controlPoints, sideVectors, residues.length);
}

function buildSplineFromControlPoints(
  controlPoints: THREE.Vector3[],
  residueSideVectors: THREE.Vector3[],
  residueCount: number,
): SplineData {
  const totalSegments = residueCount * SEGMENTS_PER_RESIDUE;

  const curve = new THREE.CatmullRomCurve3(controlPoints, false, "catmullrom", 0.5);

  const points = curve.getPoints(totalSegments);
  const tangents = Array.from({ length: totalSegments + 1 }, (_, i) =>
    curve.getTangent(i / totalSegments).normalize(),
  );
  const frames = buildLocalFrames(points, tangents, residueSideVectors, residueCount);

  return { points, tangents, frames };
}