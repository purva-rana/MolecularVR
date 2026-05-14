/**
 * cartoon/ProfileBuilder.ts
 *
 * Generates per-spline-point cross-section profiles and blends them
 * across secondary structure boundaries.
 *
 * Each profile is a ring of 2D points in the ribbon's local (side, normal) plane:
 *   side   = wide direction → large coordinate (HALF_WIDTH)
 *   normal = thin direction → small coordinate (HALF_HEIGHT)
 *
 * Helix and sheet are flat ellipses/rectangles, wide along the ribbon face.
 * Coil is a small circular tube.
 * All profiles are resampled to UNIFIED_RING_SIZE vertices for lerp compatibility.
 */

import * as THREE from "three";
import type { Profile, SecondaryStructureCode } from "./types"; ;
import {
  HELIX_HALF_WIDTH, HELIX_HALF_HEIGHT, HELIX_SIDES,
  SHEET_HALF_WIDTH, SHEET_HALF_HEIGHT, ARROW_SCALE,
  COIL_RADIUS, COIL_SIDES, UNIFIED_RING_SIZE} from "./types";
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
  // 4 corners - resampler will smooth these into the unified ring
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

// -- Cached unified-ring base profiles ----------------------------------------------------------------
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

/**
 * Arrow base profile: ARROW_SCALE × sheet width, same height.
 * Used at the N-terminal side of an arrowhead; the extruder then tapers
 * width to zero toward the C-terminal tip.
 */
export const ARROW_BASE_PROFILE = resampleProfile(
  buildRectangleProfile(SHEET_HALF_WIDTH * ARROW_SCALE, SHEET_HALF_HEIGHT),
  UNIFIED_RING_SIZE,
);

export function profileForSS(ss: SecondaryStructureCode): Profile {
  switch (ss) {
    case "H": return HELIX_PROFILE;
    case "E": return SHEET_PROFILE;
    case "C": return COIL_PROFILE;
  }
}


/** Uniform circular tube profile for nucleic acids. */
export function buildNucleicProfiles(totalSegments: number): Profile[] {
  const tubeProfile = resampleProfile(
    buildEllipseProfile(COIL_RADIUS * 1.5, COIL_RADIUS * 1.5, COIL_SIDES),
    UNIFIED_RING_SIZE,
  );
  return Array.from({ length: totalSegments + 1 }, () => tubeProfile);
}