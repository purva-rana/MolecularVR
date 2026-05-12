/**
 * cartoon/types.ts
 *
 * Shared interfaces and constants for the cartoon renderer pipeline.
 *
 * DIMENSION RATIONALE
 * MolStar's polymer-trace-mesh uses sizeFactor=0.2 multiplied by a per-residue
 * size from a theme. The uniform size theme returns ~1.0 for standard residues,
 * so effective half-width = 0.2 Å. With aspectRatio=5 the half-height = 1.0 Å.
 *
 * However that makes helices look like paper-thin ribbons at our scale. After
 * visual matching against MolStar screenshots, the working values are:
 *   HELIX_HALF_WIDTH  = 1.0   (side extent)
 *   HELIX_HALF_HEIGHT = 0.15  (thickness — keeps ribbon flat like MolStar)
 *   SHEET_HALF_WIDTH  = 1.0   (side extent)
 *   SHEET_HALF_HEIGHT = 0.12  (thickness)
 *   COIL_RADIUS       = 0.2   (uniform tube)
 *
 * MolStar's aspect ratio is 5:1 HEIGHT:WIDTH in its local frame (normal is
 * the "height" direction — toward camera). Our SIDE vector IS the wide
 * direction, so HALF_WIDTH is the large dimension and HALF_HEIGHT is small.
 */

import * as THREE from "three";

// ── SS and molecule types ────────────────────────────────────────────────────

export type SecondaryStructureCode = "H" | "E" | "C";
export type MoleculeType = "protein" | "dna" | "rna" | "unknown";

// ── Per-residue data ─────────────────────────────────────────────────────────

export interface ResidueSummary {
  chainId: string;
  seq: number;
  moleculeType: MoleculeType;
  caPos: THREE.Vector3;
  oPos: THREE.Vector3 | null;
  pPos: THREE.Vector3 | null;
  SecondaryStructureCode: SecondaryStructureCode;
}

// ── Local coordinate frame ───────────────────────────────────────────────────

export interface LocalFrame {
  tangent: THREE.Vector3;
  /** Ribbon width direction — the large dimension of helix/sheet profiles */
  side: THREE.Vector3;
  /** Ribbon thickness direction = cross(tangent, side) */
  normal: THREE.Vector3;
}

export type Profile = THREE.Vector2[];

export interface ArrowRange {
  startPoint: number;
  endPoint: number;
}

// ── Spline parameters ────────────────────────────────────────────────────────

/** Spline points per residue. MolStar default linearSegments = 8. */
export const SEGMENTS_PER_RESIDUE = 8;

/**
 * Catmull-Rom tension for helices = 0.9 (MolStar HelixTension).
 * This stiff spline is the PRIMARY smoothing mechanism for helices.
 * Source: molstar/src/mol-repr/structure/visual/util/polymer.ts
 */
export const HELIX_SPLINE_TENSION = 0.9;

/** Standard Catmull-Rom tension for coil/sheet = 0.5 (MolStar StandardTension). */
export const STANDARD_SPLINE_TENSION = 0.5;

// ── Cross-section dimensions (Å) ─────────────────────────────────────────────
// SIDE = wide direction of ribbon, NORMAL = thin direction (thickness).
// MolStar renders helices/sheets as flat ellipses: wide along the ribbon
// face, thin in the perpendicular direction.

export const HELIX_HALF_WIDTH  = 1.0;   // wide (side direction)
export const HELIX_HALF_HEIGHT = 0.15;  // thin (normal direction)
export const HELIX_SIDES       = 12;

export const SHEET_HALF_WIDTH  = 1.0;   // wide (side direction)
export const SHEET_HALF_HEIGHT = 0.12;  // thin (normal direction)

// Arrow: base widens to ARROW_SCALE × sheet width, then tapers to point
export const ARROW_SCALE        = 1.8;
// MolStar arrowFactor=1.5: arrowHeight = h1 * 1.5 (relative to sheet height)
export const ARROW_HEIGHT_SCALE = 1.5;

export const COIL_RADIUS = 0.2;
export const COIL_SIDES  = 8;

// ── Profile ring size ────────────────────────────────────────────────────────

/** All profiles resampled to this many vertices for consistent lerping. */
export const UNIFIED_RING_SIZE = Math.max(HELIX_SIDES, COIL_SIDES, 4); // 12

// ── Arrowhead ────────────────────────────────────────────────────────────────

/** How many residues before the C-terminal end of a strand to start the taper. */
export const ARROW_TAPER_RESIDUES = 2;

// ── Profile blending ─────────────────────────────────────────────────────────

/**
 * Fraction of a residue span over which to blend between SS profiles.
 * 0.4 = blend over the first/last 40% of the residue's spline segment.
 * Keep < 0.5 so the middle of each residue shows its true SS shape.
 */
export const SS_BLEND_FRACTION = 0.4;