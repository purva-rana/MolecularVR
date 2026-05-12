/**
 * cartoon/types.ts
 */

import * as THREE from "three";

export type SecondaryStructureCode = "H" | "E" | "C";
export type MoleculeType = "protein" | "dna" | "rna" | "unknown";

export interface ResidueSummary {
  chainId: string;
  seq: number;
  moleculeType: MoleculeType;
  caPos: THREE.Vector3;
  oPos: THREE.Vector3 | null;
  pPos: THREE.Vector3 | null;
  SecondaryStructureCode: SecondaryStructureCode;
}

export interface LocalFrame {
  tangent: THREE.Vector3;
  /** Ribbon width direction — large dimension of helix/sheet cross-sections */
  side: THREE.Vector3;
  /** Ribbon thickness direction = cross(tangent, side) */
  normal: THREE.Vector3;
}

export type Profile = THREE.Vector2[];

export interface ArrowRange {
  startPoint: number;
  endPoint: number;
}

// ── Spline ───────────────────────────────────────────────────────────────────

export const SEGMENTS_PER_RESIDUE    = 8;
export const HELIX_SPLINE_TENSION    = 0.9;  // MolStar HelixTension
export const STANDARD_SPLINE_TENSION = 0.5;  // MolStar StandardTension

// ── Cross-section dimensions (Å) ─────────────────────────────────────────────
// HALF_WIDTH = wide direction (side vector), HALF_HEIGHT = thin direction (normal).
// Helices and sheets are flat ribbons: wide face toward viewer, thin face edge-on.

export const HELIX_HALF_WIDTH  = 1.0;
export const HELIX_HALF_HEIGHT = 0.15;
export const HELIX_SIDES       = 12;

export const SHEET_HALF_WIDTH  = 1.0;
export const SHEET_HALF_HEIGHT = 0.12;

/**
 * Arrow: base profile is ARROW_SCALE × sheet width.
 * ARROW_TAPER_RESIDUES controls how many residues the taper spans.
 * 1 residue = 8 spline points — a crisp single-residue arrowhead like MolStar.
 */
export const ARROW_SCALE          = 1.7;
export const ARROW_TAPER_RESIDUES = 1;   // was 2 — too long visually

export const COIL_RADIUS = 0.2;
export const COIL_SIDES  = 8;

export const UNIFIED_RING_SIZE = Math.max(HELIX_SIDES, COIL_SIDES, 4); // 12

/** Fraction of a residue span over which to blend SS profiles at boundaries. */
export const SS_BLEND_FRACTION = 0.4;