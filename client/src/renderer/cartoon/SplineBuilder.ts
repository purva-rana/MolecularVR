/**
 * cartoon/SplineBuilder.ts
 *
 * Builds the spline and per-point local frames used to extrude the ribbon.
 *
 * HELIX OSCILLATION FIX
 * The previous version computed GROMACS helix centers per-residue and interpolated
 * them linearly between spline points. Because the center direction changes by
 * ~5-15° per residue (the helix turns ~100° per residue but the center vector
 * rotates more slowly), linear interpolation still produced sub-residue steps
 * visible as a crimped/wavy ribbon.
 *
 * Fix: smooth the per-residue side vectors with a Gaussian kernel (σ=2 residues)
 * BEFORE building control points and frames. This removes the per-residue step
 * while preserving the overall helix axis orientation. MolStar achieves the same
 * effect by averaging helix centers over a wider window during their
 * helixOrientationCenter computation.
 *
 * COIL ORIENTATION
 * The drift-correction approach (steer toward Cα→O hint when drift > 45°) was
 * re-introducing oscillation because Cα→O itself oscillates every residue in
 * helices (O points alternately in/out of the helix). The correction was
 * firing on helix boundary spline points.
 *
 * Fix: use the smoothed side vectors for ALL SS types (the smoothing handles
 * both helix centers and Cα→O coil vectors). No per-step drift correction.
 * Pure Rodrigues transport from a well-seeded first frame is stable.
 */

import * as THREE from "three";
import type { ResidueSummary, LocalFrame } from "./types";
import {
  SEGMENTS_PER_RESIDUE,
  HELIX_SPLINE_TENSION,
  STANDARD_SPLINE_TENSION,
} from "./types";

// ── Gaussian smoothing ────────────────────────────────────────────────────────

/**
 * Smooth a per-residue vector array with a Gaussian kernel.
 * σ=2 residues means the kernel has meaningful weight over ±4 residues.
 * This is the key fix for helix oscillation: abrupt per-residue changes in
 * the helix center direction become a smooth curve after smoothing.
 */
function gaussianSmoothVectors(
  vectors: THREE.Vector3[],
  sigma: number = 2.0,
): THREE.Vector3[] {
  const n = vectors.length;
  const radius = Math.ceil(sigma * 3); // kernel half-width (3σ captures 99.7%)
  const result: THREE.Vector3[] = [];

  for (let i = 0; i < n; i++) {
    const acc = new THREE.Vector3();
    let weightSum = 0;

    for (let k = -radius; k <= radius; k++) {
      const j = i + k;
      if (j < 0 || j >= n) continue;
      const w = Math.exp(-(k * k) / (2 * sigma * sigma));
      acc.addScaledVector(vectors[j], w);
      weightSum += w;
    }

    result.push(acc.divideScalar(weightSum).normalize());
  }

  return result;
}

// ── GROMACS helixorient ───────────────────────────────────────────────────────

function computeHelixOrientationCenters(
  residues: ResidueSummary[],
): Float32Array {
  const n = residues.length;
  const centers = new Float32Array(n * 3);
  const a1 = new THREE.Vector3(),
    a2 = new THREE.Vector3();
  const a3 = new THREE.Vector3(),
    a4 = new THREE.Vector3();
  const r12 = new THREE.Vector3(),
    r23 = new THREE.Vector3(),
    r34 = new THREE.Vector3();
  const diff13 = new THREE.Vector3(),
    diff24 = new THREE.Vector3();
  const axis = new THREE.Vector3(),
    v1 = new THREE.Vector3(),
    v2 = new THREE.Vector3();

  for (let i = 3; i < n; i++) {
    const j = i - 2; // residue index being computed

    a1.copy(residues[i - 3].caPos);
    a2.copy(residues[i - 2].caPos);
    a3.copy(residues[i - 1].caPos);
    a4.copy(residues[i].caPos);
    r12.subVectors(a2, a1);
    r23.subVectors(a3, a2);
    r34.subVectors(a4, a3);
    diff13.subVectors(r12, r23);
    diff24.subVectors(r23, r34);

    const cosAngle = Math.cos(diff13.angleTo(diff24));
    const d13 = diff13.length();
    const d24 = diff24.length();
    const radius = Math.sqrt(d24 * d13) / Math.max(2.0, 2.0 * (1.0 - cosAngle));

    // Center at j: a2 minus inward radial vector
    v1.copy(diff13).multiplyScalar(radius / Math.max(d13, 1e-8));
    v1.subVectors(a2, v1);
    centers[j * 3] = v1.x;
    centers[j * 3 + 1] = v1.y;
    centers[j * 3 + 2] = v1.z;

    // Center at j+1: a3 minus inward radial vector
    v2.copy(diff24).multiplyScalar(radius / Math.max(d24, 1e-8));
    v2.subVectors(a3, v2);
    centers[(j + 1) * 3] = v2.x;
    centers[(j + 1) * 3 + 1] = v2.y;
    centers[(j + 1) * 3 + 2] = v2.z;
  }

  if (n >= 4) {
    // First residue: project Cα(0) onto axis through centers[1] and centers[2]
    v1.set(centers[3], centers[4], centers[5]);
    v2.set(centers[6], centers[7], centers[8]);
    axis.subVectors(v1, v2).normalize();
    const t0 = residues[0].caPos.clone().sub(v1).dot(axis);
    centers[0] = v1.x + t0 * axis.x;
    centers[1] = v1.y + t0 * axis.y;
    centers[2] = v1.z + t0 * axis.z;

    // Last residue: project Cα(n-1) onto axis through centers[n-2] and centers[n-3]
    const e = n - 1;
    v1.set(
      centers[(e - 1) * 3],
      centers[(e - 1) * 3 + 1],
      centers[(e - 1) * 3 + 2],
    );
    v2.set(
      centers[(e - 2) * 3],
      centers[(e - 2) * 3 + 1],
      centers[(e - 2) * 3 + 2],
    );
    axis.subVectors(v1, v2).normalize();
    const tL = residues[e].caPos.clone().sub(v1).dot(axis);
    centers[e * 3] = v1.x + tL * axis.x;
    centers[e * 3 + 1] = v1.y + tL * axis.y;
    centers[e * 3 + 2] = v1.z + tL * axis.z;
  }

  return centers;
}

// ── Control points ────────────────────────────────────────────────────────────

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

// ── Per-residue side vectors (raw then smoothed) ──────────────────────────────

/**
 * Build raw per-residue side vectors then smooth with a Gaussian.
 *
 *   H residues: Cα → GROMACS helix center (inward radial)
 *   E / C:      Cα → O
 *
 * Smoothing with σ=2 removes the abrupt per-residue changes in helix center
 * direction that caused sub-residue oscillation in the final ribbon.
 */
function buildProteinSideVectors(
  residues: ResidueSummary[],
  helixCenters: Float32Array,
): THREE.Vector3[] {
  const raw: THREE.Vector3[] = residues.map((r, i) => {
    if (r.SecondaryStructureCode === "H") {
      const v = new THREE.Vector3(
        helixCenters[i * 3] - r.caPos.x,
        helixCenters[i * 3 + 1] - r.caPos.y,
        helixCenters[i * 3 + 2] - r.caPos.z,
      );
      if (v.lengthSq() > 1e-8) return v.normalize();
    }
    if (r.oPos)
      return new THREE.Vector3().subVectors(r.oPos, r.caPos).normalize();
    return new THREE.Vector3(0, 1, 0);
  });

  // Smooth to remove per-residue step artifacts
  return gaussianSmoothVectors(raw, 2.0);
}

// ── Frame builder ─────────────────────────────────────────────────────────────
//
// Strategy derived from visual testing:
//   - Pure Rodrigues transport gives the right curl shape but drifts over long helices
//   - Blend 0.3 toward hint gives right curl + corrects drift, but kinks at SS boundaries
//     because the hint oscillates where coil Cα→O vectors meet helix center vectors
//   - Hard-set from hint is wrong: the hint points INWARD (center - Cα, radially),
//     not tangentially, so hard-setting side from it orients the ribbon face incorrectly
//
// Solution: transport + blend toward hint, but only when the hint is stable.
// "Stable" = at least HELIX_BOUNDARY_GUARD residues away from any SS transition.
// Near boundaries, fall back to pure transport to avoid kink artifacts.

const HELIX_BOUNDARY_GUARD = 2; // residues on each side of SS boundary to skip blending
const HELIX_BLEND_STRENGTH = 0.3;

function buildLocalFrames(
  splinePoints: THREE.Vector3[],
  splineTangents: THREE.Vector3[],
  residueSideVectors: THREE.Vector3[],
  residues: ResidueSummary[],
  n: number,
): LocalFrame[] {
  const totalSegments = splinePoints.length - 1;
  const frames: LocalFrame[] = [];

  // Pre-compute which residue indices are "interior helix" — far enough from
  // any SS boundary that the hint vector is stable and worth blending toward.
  const isHelixInterior = new Uint8Array(n);
  for (let ri = 0; ri < n; ri++) {
    if (residues[ri].SecondaryStructureCode !== "H") continue;
    let nearBoundary = false;
    for (let d = 1; d <= HELIX_BOUNDARY_GUARD; d++) {
      const prev = ri - d;
      const next = ri + d;
      if (prev >= 0 && residues[prev].SecondaryStructureCode !== "H") { nearBoundary = true; break; }
      if (next < n  && residues[next].SecondaryStructureCode !== "H") { nearBoundary = true; break; }
    }
    if (!nearBoundary) isHelixInterior[ri] = 1;
  }

  // Seed frame 0
  const seedSide = interpolateResidueVector(residueSideVectors, 0, n, totalSegments);
  const firstTangent = splineTangents[0].clone().normalize();
  let prevSide = projectOntoPlane(seedSide, firstTangent).normalize();
  if (prevSide.lengthSq() < 1e-10) prevSide.set(0, 1, 0);

  frames.push({
    tangent: firstTangent,
    side: prevSide.clone(),
    normal: new THREE.Vector3().crossVectors(firstTangent, prevSide).normalize(),
  });

  for (let i = 1; i < splinePoints.length; i++) {
    const T = splineTangents[i].clone().normalize();

    // Rodrigues transport is always the base
    const transported = rodriguesRotate(prevSide, frames[i - 1].tangent, T);
    let side = projectOntoPlane(transported, T).normalize();
    if (side.lengthSq() < 1e-10) side = prevSide.clone();

    // Only blend toward hint in helix interior — avoids kinks at SS boundaries
    const t = i / Math.max(1, totalSegments);
    const residueIndex = Math.min(Math.floor(t * n), n - 1);
    if (isHelixInterior[residueIndex]) {
      const hint = interpolateResidueVector(residueSideVectors, i, n, totalSegments);
      const hintProjected = projectOntoPlane(hint, T).normalize();
      if (hintProjected.lengthSq() > 1e-10) {
        side = side.clone().lerp(hintProjected, HELIX_BLEND_STRENGTH).normalize();
      }
    }

    const N = new THREE.Vector3().crossVectors(T, side).normalize();
    frames.push({ tangent: T, side, normal: N });
    prevSide = side;
  }

  // Sign-coherence pass — prevents sudden 180° flips
  for (let i = 1; i < frames.length; i++) {
    if (frames[i].side.dot(frames[i - 1].side) < 0) {
      frames[i].side.negate();
      frames[i].normal.negate();
    }
  }

  return frames;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function interpolateResidueVector(
  vectors: THREE.Vector3[],
  idx: number,
  n: number,
  totalSegs: number,
): THREE.Vector3 {
  const t = idx / Math.max(1, totalSegs);
  const fi = t * (n - 1);
  const a = Math.min(Math.floor(fi), n - 2);
  const b = Math.min(a + 1, n - 1);
  return vectors[a].clone().lerp(vectors[b], fi - a);
}

function projectOntoPlane(
  v: THREE.Vector3,
  axis: THREE.Vector3,
): THREE.Vector3 {
  return v.clone().addScaledVector(axis, -v.dot(axis));
}

function rodriguesRotate(
  v: THREE.Vector3,
  from: THREE.Vector3,
  to: THREE.Vector3,
): THREE.Vector3 {
  const axis = new THREE.Vector3().crossVectors(from, to);
  const sinA = axis.length();
  const cosA = from.dot(to);
  if (sinA < 1e-8) return v.clone();
  axis.divideScalar(sinA);
  return new THREE.Vector3()
    .addScaledVector(v, cosA)
    .addScaledVector(new THREE.Vector3().crossVectors(axis, v), sinA)
    .addScaledVector(axis, axis.dot(v) * (1 - cosA));
}

// ── Public entry points ────────────────────────────────────────────────────────

export interface SplineData {
  points: THREE.Vector3[];
  tangents: THREE.Vector3[];
  frames: LocalFrame[];
}

export function buildProteinSpline(residues: ResidueSummary[]): SplineData {
  const controlPoints = buildProteinControlPoints(residues);
  const helixCenters = computeHelixOrientationCenters(residues);
  const sideVectors = buildProteinSideVectors(residues, helixCenters);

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
  const frames = buildLocalFrames(points, tangents, sideVectors, residues, n);
  return { points, tangents, frames };
}

export function buildNucleicSpline(residues: ResidueSummary[]): SplineData {
  const n = residues.length;
  const totalSegments = n * SEGMENTS_PER_RESIDUE;
  const controlPoints = residues.map((r) => r.pPos!.clone());
  const sideVectors = residues.map(() => new THREE.Vector3(0, 1, 0));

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
  const frames = buildLocalFrames(points, tangents, sideVectors, residues, n);
  return { points, tangents, frames };
}