/**
 * cartoon/SplineBuilder.ts
 *
 * Builds the spline and per-point local frames used to extrude the ribbon.
 *
 * KEY METHODS:
 *
 * 1. HELIX SPLINE TENSION = 0.9  (MolStar HelixTension)
 *    Catmull-Rom with tension 0.9 is very stiff - it stays close to its
 *    control points and damps the per-residue Cα zig-zag. This is the
 *    primary smoothing mechanism used by MolStar.
 *    Source: molstar/src/mol-repr/structure/visual/util/polymer.ts
 *
 * 2. MIDPOINT-SHIFTED CONTROL POINTS  (Carson & Bugg 1986)
 *    For helix residues the spline control point is the midpoint between
 *    consecutive Cα pairs, further centring the ribbon on the cylinder axis.
 *    Source: Carson & Bugg (1986) J. Mol. Graph. 4(2):121-122
 *
 * 3. HELIX NORMALS: GROMACS helixorient algorithm
 *    Per-residue helix cylinder centers are computed from second differences
 *    of consecutive Cα positions (4-atom window). The vector Cα→center is
 *    inward-pointing toward the axis - the correct ribbon face direction.
 *    For sheet/coil the conventional Cα→O vector is used.
 *    Source: MolStar helix-orientation.ts, GROMACS g_helix
 *
 * 4. RODRIGUES PARALLEL TRANSPORT + sign-coherence pass
 *    Frames are propagated by rotating the previous side vector by the
 *    minimal rotation that maps the previous tangent onto the current tangent.
 *    A sign-coherence pass catches any residual flips.
 */

import * as THREE from "three";
import type { ResidueSummary, LocalFrame } from "../../shared/types";
import {
  SEGMENTS_PER_RESIDUE,
  HELIX_SPLINE_TENSION,
  STANDARD_SPLINE_TENSION,
} from "../../shared/types";

// -- GROMACS helixorient: per-residue helix axis centers ----------------------------------

/**
 * Compute the helix cylinder center position for each residue using the
 * same algorithm as GROMACS g_helix and MolStar's helix-orientation.ts.
 *
 * For residue j, the center is derived from a 4-atom window:
 *   r12 = Cα(j-1) - Cα(j-2)
 *   r23 = Cα(j)   - Cα(j-1)
 *   r34 = Cα(j+1) - Cα(j)
 *   diff13 = r12 - r23,  diff24 = r23 - r34
 *   axis = cross(diff13, diff24)
 *   helix_radius = sqrt(|diff24|·|diff13|) / (2·(1 - cos(angle(diff13,diff24))))
 *   center(j) = Cα(j-1) - diff13 · (radius / |diff13|)
 *
 * Terminal residues are handled by projecting the Cα onto the axis
 * direction defined by the nearest computed centers.
 *
 * Returns Float32Array of n*3 floats [cx0,cy0,cz0, ...].
 */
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
    axis.crossVectors(diff13, diff24).normalize();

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
    const ca0 = residues[0].caPos.clone();
    const t0 = ca0.clone().sub(v1).dot(axis);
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
    const caLast = residues[e].caPos.clone();
    const tLast = caLast.clone().sub(v1).dot(axis);
    centers[e * 3] = v1.x + tLast * axis.x;
    centers[e * 3 + 1] = v1.y + tLast * axis.y;
    centers[e * 3 + 2] = v1.z + tLast * axis.z;
  }

  return centers;
}

// ── Control-point computation ─────────────────────────────────────────────────

/** Midpoint-shifted control points for helix; Cα directly for sheet/coil. */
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

function buildNucleicControlPoints(
  residues: ResidueSummary[],
): THREE.Vector3[] {
  return residues.map((r) => r.pPos!.clone());
}

// ── Per-residue side vectors ──────────────────────────────────────────────────

/**
 * Helix: Cα → helixOrientationCenter (inward radial, GROMACS algorithm).
 * Sheet/coil: Cα → O (conventional).
 * Fallback: world-Y when O is missing.
 */
function buildProteinSideVectors(
  residues: ResidueSummary[],
  helixCenters: Float32Array,
): THREE.Vector3[] {
  return residues.map((r, i) => {
    if (r.SecondaryStructureCode === "H") {
      const v = new THREE.Vector3(
        helixCenters[i * 3] - r.caPos.x,
        helixCenters[i * 3 + 1] - r.caPos.y,
        helixCenters[i * 3 + 2] - r.caPos.z,
      );
      return v.lengthSq() > 1e-8 ? v.normalize() : new THREE.Vector3(0, 1, 0);
    }
    return r.oPos
      ? new THREE.Vector3().subVectors(r.oPos, r.caPos).normalize()
      : new THREE.Vector3(0, 1, 0);
  });
}

// ── Frame builder (Rodrigues parallel transport) ─────────────────────────────

function buildLocalFrames(
  splinePoints: THREE.Vector3[],
  splineTangents: THREE.Vector3[],
  residueSideVectors: THREE.Vector3[],
  residueCount: number,
): LocalFrame[] {
  const totalSegments = splinePoints.length - 1;
  const frames: LocalFrame[] = [];

  // Seed from interpolated first-residue side vector
  const seedSide = interpolateResidueVector(
    residueSideVectors,
    0,
    residueCount,
    totalSegments,
  );
  const firstTangent = splineTangents[0].clone().normalize();
  let prevSide = projectOntoPlane(seedSide, firstTangent);
  if (prevSide.lengthSq() < 1e-10) prevSide.set(0, 1, 0);
  prevSide.normalize();

  frames.push({
    tangent: firstTangent,
    side: prevSide.clone(),
    normal: new THREE.Vector3()
      .crossVectors(firstTangent, prevSide)
      .normalize(),
  });

  for (let i = 1; i < splinePoints.length; i++) {
    const T = splineTangents[i].clone().normalize();
    const transported = rodriguesRotate(prevSide, frames[i - 1].tangent, T);
    const cleanSide = projectOntoPlane(transported, T).normalize();
    const finalSide =
      cleanSide.lengthSq() > 1e-10 ? cleanSide : prevSide.clone();
    const N = new THREE.Vector3().crossVectors(T, finalSide).normalize();
    frames.push({ tangent: T, side: finalSide, normal: N });
    prevSide = finalSide;
  }

  // Sign-coherence pass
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
  splineIdx: number,
  residueCount: number,
  totalSegs: number,
): THREE.Vector3 {
  const t = splineIdx / Math.max(1, totalSegs);
  const fi = t * (residueCount - 1);
  const a = Math.min(Math.floor(fi), residueCount - 2);
  const b = Math.min(a + 1, residueCount - 1);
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

  // Per-segment tension: 0.9 for helix, 0.5 otherwise.
  // THREE.CatmullRomCurve3 doesn't support per-segment tension, so we use
  // the dominant tension for the chain. Mixed chains will get a compromise.
  const helixCount = residues.filter(
    (r) => r.SecondaryStructureCode === "H",
  ).length;
  const tension =
    helixCount > n / 2 ? HELIX_SPLINE_TENSION : STANDARD_SPLINE_TENSION;

  const curve = new THREE.CatmullRomCurve3(controlPoints, false, "catmullrom", tension);
  const points = curve.getPoints(totalSegments);
  const tangents = Array.from({ length: totalSegments + 1 }, (_, i) =>
    curve.getTangent(i / totalSegments).normalize(),
  );
  const frames = buildLocalFrames(points, tangents, sideVectors, n);

  return { points, tangents, frames };
}

export function buildNucleicSpline(residues: ResidueSummary[]): SplineData {
  const controlPoints = buildNucleicControlPoints(residues);
  const sideVectors = residues.map(() => new THREE.Vector3(0, 1, 0));
  const n = residues.length;
  const totalSegments = n * SEGMENTS_PER_RESIDUE;
  const curve = new THREE.CatmullRomCurve3(controlPoints, false, "catmullrom", STANDARD_SPLINE_TENSION);
  const points = curve.getPoints(totalSegments);
  const tangents = Array.from({ length: totalSegments + 1 }, (_, i) =>
    curve.getTangent(i / totalSegments).normalize(),
  );
  const frames = buildLocalFrames(points, tangents, sideVectors, n);
  return { points, tangents, frames };
}