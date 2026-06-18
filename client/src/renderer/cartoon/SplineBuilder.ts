/**
 * cartoon/SplineBuilder.ts
 *
 * Builds the spline and per-point local frames used to extrude the ribbon.
 *
 * Side vector strategy: interpolate Cα→O at each spline point for all SS types.
 * In a helix, the O atom consistently points tangentially (perpendicular to the
 * helix axis), so this naturally produces correct ribbon orientation without any
 * helix-center computation. Per-spline-point lerp between adjacent residues'
 * O vectors, project onto tangent plane, sign-coherence pass. No transport needed.
 */

import * as THREE from "three";
import type { ResidueSummary, LocalFrame } from "./types";
import {
  SEGMENTS_PER_RESIDUE,
  HELIX_SPLINE_TENSION,
  STANDARD_SPLINE_TENSION,
} from "./types";

// -- Control points ---------------------------------------------------------------------

function buildProteinControlPoints(
  residues: ResidueSummary[],
): THREE.Vector3[] {
  const n = residues.length;
  return residues.map((r, i) => {
    const next = i + 1 < n ? residues[i + 1] : null;
    if (
      r.SecondaryStructureCode === "H" &&
      next?.SecondaryStructureCode === "H"
    ) {
      return new THREE.Vector3()
        .addVectors(r.caPos, next.caPos)
        .multiplyScalar(0.5);
    }
    return r.caPos.clone();
  });
}

// -- Per-spline-point side vectors (Cα→O interpolated, helix-smoothed) ---------------------
//
// Cα→O encodes ribbon orientation correctly, but in a helix the O atom rotates
// ~100° per residue around the helix axis. Raw lerp between adjacent O vectors
// produces a per-residue step visible as kinks in the extruded ribbon.
//
// Fix: Gaussian-smooth the per-residue O vectors for helix residues only (σ=2).
// This averages over ~4 residues, washing out the per-residue alternation while
// preserving the overall helical orientation. Coil/sheet O vectors are kept raw
// since they carry genuine directional information at residue boundaries.

function gaussianSmoothHelixSideVectors(
  residues: ResidueSummary[],
  rawSideVectors: THREE.Vector3[],
  sigma: number = 2.0,
): THREE.Vector3[] {
  const n = residues.length;
  const radius = Math.ceil(sigma * 3);
  return rawSideVectors.map((raw, i) => {
    if (residues[i].SecondaryStructureCode == "C") return raw;
    const acc = new THREE.Vector3();
    let weightSum = 0;
    for (let k = -radius; k <= radius; k++) {
      const j = i + k;
      if (j < 0 || j >= n) continue;
      const w = Math.exp(-(k * k) / (2 * sigma * sigma));
      acc.addScaledVector(rawSideVectors[j], w);
      weightSum += w;
    }
    return acc.divideScalar(weightSum).normalize();
  });
}

function buildSplinePointSideVectors(
  residues: ResidueSummary[],
  totalSegments: number,
): THREE.Vector3[] {
  const n = residues.length;

  // Build raw per-residue Cα→O vectors
  const rawPerResidue: THREE.Vector3[] = residues.map((r) =>
    r.oPos
      ? new THREE.Vector3().subVectors(r.oPos, r.caPos).normalize()
      : new THREE.Vector3(0, 1, 0),
  );

  // Sign-correct per-residue O vectors before smoothing.
  //
  // In beta strands the carbonyl O alternates ~180° between adjacent residues
  // (each O hydrogen-bonds to the opposite face of the sheet). Without this
  // pass, Gaussian smoothing of opposing vectors cancels to near-zero, which
  // normalises to an arbitrary direction and produces the "violently twisting
  // sheet" artifact visible in the renderer.
  //
  // Apply to ALL residues (not just E) so that coil→sheet boundaries don't
  // re-introduce sign flips at the edge of the smoothing window.
  for (let i = 1; i < n; i++) {
      if (rawPerResidue[i].dot(rawPerResidue[i - 1]) < 0) {
        rawPerResidue[i].negate();
    }
  }

  // Smooth helix residues to remove per-residue ~100° O alternation
  const smoothedPerResidue = gaussianSmoothHelixSideVectors(residues, rawPerResidue);

  // Interpolate smoothed per-residue vectors to per-spline-point resolution
  return Array.from({ length: totalSegments + 1 }, (_, si) => {
    const t = si / totalSegments;
    const floatIndex = t * (n - 1);
    const indexA = Math.min(Math.floor(floatIndex), n - 2);
    const indexB = indexA + 1;
    const frac = floatIndex - indexA;
    return smoothedPerResidue[indexA].clone().lerp(smoothedPerResidue[indexB], frac).normalize();
  });
}

// -- Frame builder — direct projection, sign-coherence only ───────────────────
//
// Matches the monolithic renderer exactly: project the interpolated Cα→O side
// vector onto the plane perpendicular to the tangent, normalize, cross for
// normal. One sign-coherence pass at the end to remove 180° flips.
// No Rodrigues transport — the per-spline Cα→O lerp is stable enough on its own.

function buildLocalFrames(
  splinePoints: THREE.Vector3[],
  splineTangents: THREE.Vector3[],
  splineSideVectors: THREE.Vector3[],
  _residues: ResidueSummary[],
  _n: number,
): LocalFrame[] {
  const frames: LocalFrame[] = [];

  for (let i = 0; i < splinePoints.length; i++) {
    const tangent = splineTangents[i].clone().normalize();
    let side = splineSideVectors[i].clone();
    // Project onto plane perpendicular to tangent
    side.addScaledVector(tangent, -side.dot(tangent));
    if (side.lengthSq() < 1e-10) {
      side = frames.length > 0
        ? frames[frames.length - 1].side.clone()
        : new THREE.Vector3(0, 1, 0);
    }
    side.normalize();
    const normal = new THREE.Vector3().crossVectors(tangent, side).normalize();
    frames.push({ tangent, side, normal });
  }

  // Sign-coherence pass — removes sudden 180° flips
  for (let i = 1; i < frames.length; i++) {
    if (frames[i].side.dot(frames[i - 1].side) < 0) {
      frames[i].side.negate();
      frames[i].normal.negate();
    }
  }

  return frames;
}

// -- Public entry points ---------------------------------------------------------------

export interface SplineData {
  points: THREE.Vector3[];
  tangents: THREE.Vector3[];
  frames: LocalFrame[];
}

export function buildProteinSpline(residues: ResidueSummary[]): SplineData {
  const controlPoints = buildProteinControlPoints(residues);

  const n = residues.length;
  const totalSegments = n * SEGMENTS_PER_RESIDUE;
  const helixCount = residues.filter(
    (r) => r.SecondaryStructureCode === "H",
  ).length;
  const tension =
    helixCount > n / 2 ? HELIX_SPLINE_TENSION : STANDARD_SPLINE_TENSION;

  const curve = new THREE.CatmullRomCurve3(
    controlPoints,
    false,
    "catmullrom",
    tension,
  );
  const points = curve.getPoints(totalSegments);
  const tangents = Array.from({ length: totalSegments + 1 }, (_, i) =>
    curve.getTangent(i / totalSegments).normalize(),
  );

  // Build Cα→O side vectors interpolated per spline point (matches monolithic renderer)
  const sideVectors = buildSplinePointSideVectors(residues, totalSegments);

  const frames = buildLocalFrames(points, tangents, sideVectors, residues, n);
  return { points, tangents, frames };
}

export function buildNucleicSpline(residues: ResidueSummary[]): SplineData {
  const n = residues.length;
  const totalSegments = n * SEGMENTS_PER_RESIDUE;
  const controlPoints = residues.map((r) => r.pPos!.clone());

  const curve = new THREE.CatmullRomCurve3(
    controlPoints,
    false,
    "catmullrom",
    STANDARD_SPLINE_TENSION,
  );
  const points = curve.getPoints(totalSegments);
  const tangents = Array.from({ length: totalSegments + 1 }, (_, i) =>
    curve.getTangent(i / totalSegments).normalize(),
  );
  // Nucleic acids have no O vector — use world Y as a stable constant side hint
  const sideVectors = Array.from(
    { length: totalSegments + 1 },
    () => new THREE.Vector3(0, 1, 0),
  );
  const frames = buildLocalFrames(points, tangents, sideVectors, residues, n);
  return { points, tangents, frames };
}