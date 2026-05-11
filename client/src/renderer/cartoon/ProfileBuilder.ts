/**
 * cartoon/ProfileBuilder.ts
 *
 * Generates per-spline-point cross-section profiles and blends them
 * across secondary structure boundaries.
 *
 * Each profile is a ring of 2D points in the ribbon's local (side, normal) plane.
 * All profiles share the same vertex count (UNIFIED_RING_SIZE) so they can be
 * linearly interpolated without index mismatches.
 *
 * Blending strategy: within SS_BLEND_FRACTION of a residue boundary, profiles
 * are lerped from the departing SS shape to the arriving SS shape. This gives
 * smooth geometric transitions without requiring separate geometry segments.
 *
 * Note: the transition from helix/sheet into coil is intentionally kept short
 * (SS_BLEND_FRACTION = 0.3) so boundaries read clearly — the clean visual
 * separation between a helix and a loop is scientifically informative.
 */

import * as THREE from "three";
import type { Profile, SecondaryStructureCode, ResidueSummary } from "../../shared/types";
import {
  HELIX_HALF_WIDTH, HELIX_HALF_HEIGHT, HELIX_SIDES,
  SHEET_HALF_WIDTH, SHEET_HALF_HEIGHT,
  COIL_RADIUS, COIL_SIDES,
  SEGMENTS_PER_RESIDUE, UNIFIED_RING_SIZE, SS_BLEND_FRACTION,
} from "../../shared/types";

// ── Base profile shapes ───────────────────────────────────────────────────────

function buildEllipseProfile(halfWidth: number, halfHeight: number, sides: number): Profile {
  const points: Profile = [];
  for (let i = 0; i < sides; i++) {
    const angle = (i / sides) * Math.PI * 2;
    points.push(new THREE.Vector2(Math.cos(angle) * halfWidth, Math.sin(angle) * halfHeight));
  }
  return points;
}

function buildRectangleProfile(halfWidth: number, halfHeight: number): Profile {
  // 4 corners — resampler will smooth these into the unified ring
  return [
    new THREE.Vector2(-halfWidth, -halfHeight),
    new THREE.Vector2( halfWidth, -halfHeight),
    new THREE.Vector2( halfWidth,  halfHeight),
    new THREE.Vector2(-halfWidth,  halfHeight),
  ];
}

/** Resample a profile to exactly targetCount points via linear interpolation. */
export function resampleProfile(profile: Profile, targetCount: number): Profile {
  if (profile.length === targetCount) return profile;

  const result: Profile = [];
  for (let i = 0; i < targetCount; i++) {
    const t = (i / targetCount) * profile.length;
    const indexA = Math.floor(t) % profile.length;
    const indexB = (indexA + 1) % profile.length;
    const frac = t - Math.floor(t);
    result.push(
      new THREE.Vector2(
        profile[indexA].x + (profile[indexB].x - profile[indexA].x) * frac,
        profile[indexA].y + (profile[indexB].y - profile[indexA].y) * frac,
      ),
    );
  }
  return result;
}

/** Linearly interpolate two same-length profiles. */
export function lerpProfile(a: Profile, b: Profile, t: number): Profile {
  return a.map(
    (v, i) => new THREE.Vector2(v.x + (b[i].x - v.x) * t, v.y + (b[i].y - v.y) * t),
  );
}

// ── Cached unified-ring base profiles ────────────────────────────────────────
// Built once, read by buildBlendedProfiles on every chain.

const HELIX_PROFILE = resampleProfile(
  buildEllipseProfile(HELIX_HALF_WIDTH, HELIX_HALF_HEIGHT, HELIX_SIDES),
  UNIFIED_RING_SIZE,
);

const SHEET_PROFILE = resampleProfile(
  buildRectangleProfile(SHEET_HALF_WIDTH, SHEET_HALF_HEIGHT),
  UNIFIED_RING_SIZE,
);

const COIL_PROFILE = resampleProfile(
  buildEllipseProfile(COIL_RADIUS, COIL_RADIUS, COIL_SIDES),
  UNIFIED_RING_SIZE,
);

/** Arrow base profile: wider than a normal sheet, flat — used at arrowhead entry. */
export const ARROW_BASE_PROFILE = resampleProfile(
  buildRectangleProfile(SHEET_HALF_WIDTH * 1.8, SHEET_HALF_HEIGHT),
  UNIFIED_RING_SIZE,
);

export function profileForSS(ss: SecondaryStructureCode): Profile {
  switch (ss) {
    case "H": return HELIX_PROFILE;
    case "E": return SHEET_PROFILE;
    case "C": return COIL_PROFILE;
  }
}

// ── Per-spline-point profile builder ─────────────────────────────────────────

/**
 * Build one profile per spline point for a protein chain.
 *
 * At each spline point, the profile is the base shape for that residue's SS type,
 * with a lerp blend applied near SS-type boundaries.
 *
 * @param residues     Chain residues in order.
 * @param totalSegments  residues.length * SEGMENTS_PER_RESIDUE
 */
export function buildBlendedProfiles(
  residues: ResidueSummary[],
  totalSegments: number,
): Profile[] {
  const n = residues.length;
  const profiles: Profile[] = [];

  for (let si = 0; si <= totalSegments; si++) {
    const t = si / totalSegments;

    // Map this spline point to a residue index + fractional position within it
    const floatResidueIndex = t * n;
    const residueIndex = Math.min(Math.floor(floatResidueIndex), n - 1);
    const localT = floatResidueIndex - Math.floor(floatResidueIndex); // 0..1 within residue

    const currentSS = residues[residueIndex].SecondaryStructureCode;
    const prevSS = residueIndex > 0 ? residues[residueIndex - 1].SecondaryStructureCode : currentSS;
    const nextSS = residueIndex < n - 1 ? residues[residueIndex + 1].SecondaryStructureCode : currentSS;

    let profile = profileForSS(currentSS);

    // Blend in the first SS_BLEND_FRACTION of the residue's span (entering from prev)
    if (prevSS !== currentSS && localT < SS_BLEND_FRACTION) {
      const blendT = localT / SS_BLEND_FRACTION;
      profile = lerpProfile(profileForSS(prevSS), profile, blendT);
    }
    // Blend in the last SS_BLEND_FRACTION of the residue's span (exiting to next)
    else if (nextSS !== currentSS && localT > 1 - SS_BLEND_FRACTION) {
      const blendT = (localT - (1 - SS_BLEND_FRACTION)) / SS_BLEND_FRACTION;
      profile = lerpProfile(profile, profileForSS(nextSS), blendT);
    }

    profiles.push(profile);
  }

  return profiles;
}

/** Circular profile for a nucleic acid tube — no blending needed. */
export function buildNucleicProfiles(totalSegments: number): Profile[] {
  const tubeProfile = resampleProfile(
    buildEllipseProfile(COIL_RADIUS * 1.5, COIL_RADIUS * 1.5, COIL_SIDES),
    UNIFIED_RING_SIZE,
  );
  // Same profile for every point — it's a uniform tube
  return Array.from({ length: totalSegments + 1 }, () => tubeProfile);
}