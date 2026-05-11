// Shared types used by both client and server.
// Client imports from ../../shared/types, server imports locally.

export type TrajectoryStatus = "pending" | "parsing" | "done" | "error";

export interface SessionStatusResponse {
  sessionId: string;
  trajectoryStatus: TrajectoryStatus;
  atomCount: number | null;
  frameCount: number | null;
  errorMessage: string | null;
}

export interface InitSessionResponse {
  sessionId: string;
  trajectoryStatus: TrajectoryStatus;
  atomCount: number | null;
  frameCount: number | null;
}

// Wire format for trajectory data sent from server to client.
// Frames are flattened: frames[i] = Float32Array of length atomCount*3
export interface TrajectoryDataResponse {
  atomCount: number;
  frameCount: number;
  // Each frame is a base64-encoded float32 array (atomCount * 3 * 4 bytes)
  frames: string[];
  // Secondary structure per residue from DSSP on frame 0. Null if unavailable (e.g. ligand-only).
  secondaryStructure: SecondaryStructureCode[] | null;
  // Atom indices (into the full atom array) of backbone CA atoms, protein only.
  caIndices: number[];
}


/**
 *
 * Shared interfaces and constants for the cartoon renderer pipeline.
 *   Dimension values are matched to MolStar's polymer-trace-mesh defaults:
 *   sizeFactor  = 0.2   (base tube radius, scaled to residue size ~1.0)
 *   aspectRatio = 5     (height = width * 5 for helix and sheet)
 *   arrowFactor = 1.5   (arrow base height = h1 * 1.5)
 *
 * Source: molstar/src/mol-repr/structure/visual/polymer-trace-mesh.ts
 * All other modules import from here .
*/

import * as THREE from "three";

export type SecondaryStructureCode = "H" | "E" | "C";
// -- Molecule type - detected per chain from residue names -------------------------------

export type MoleculeType = "protein" | "dna" | "rna" | "unknown";

// -- Per-residue data extracted from raw atoms -------------------------------

export interface ResidueSummary {
  chainId: string;
  seq: number;
  moleculeType: MoleculeType;

  // Protein: Cα position (required) and backbone O (for ribbon orientation)
  caPos: THREE.Vector3;
  oPos: THREE.Vector3 | null;

  // Nucleic acid: phosphorus backbone atom position
  pPos: THREE.Vector3 | null;

  SecondaryStructureCode: SecondaryStructureCode; // always "C" for nucleic acids
}

// -- Local coordinate frame at each spline point -------------------------------

export interface LocalFrame {
  /** Along the spline direction */
  tangent: THREE.Vector3;
  /** Ribbon width direction (perpendicular to tangent) */
  side: THREE.Vector3;
  /** Ribbon thickness direction = cross(tangent, side) */
  normal: THREE.Vector3;
}

// -- Cross-section profile — 2D points in the ribbon's local (side, normal) plane --

export type Profile = THREE.Vector2[];

// -- Spline range for an arrowhead taper region -------------------------------------

export interface ArrowRange {
  startPoint: number; // first spline point of the taper
  endPoint: number; // last spline point (C-terminal tip)
}

// -- Renderer tuning constants ------------------------------------------------------
// Centralised here so both ProfileBuilder and SplineBuilder can read them.

export const SEGMENTS_PER_RESIDUE = 8; // higher = smoother, more expensive

/**
 * Catmull-Rom tension for helices.
 * MolStar uses HelixTension = 0.9 — much stiffer than the default 0.5.
 * This is the primary reason MolStar helices look smooth: the tighter
 * tension damps out the per-residue Ca zig-zag without requiring midpoint
 * shifting (which is kept as an additional improvement).
 * Source: molstar/src/mol-repr/structure/visual/util/polymer.ts
 */
export const HELIX_SPLINE_TENSION = 0.9;
 
/** Standard tension for coil and sheet. MolStar StandardTension = 0.5. */
export const STANDARD_SPLINE_TENSION = 0.5;

 
// -- Cross-section dimensions -------------------------------------------------------------
// Derived from MolStar: sizeFactor=0.2, aspectRatio=5, arrowFactor=1.5
// Residue "size" from the uniform size theme is 1.0 for standard residues.
 
/** Half-width and half-height of helix ellipse in Å */
export const HELIX_HALF_WIDTH  = 0.2;          // sizeFactor * residueSize
export const HELIX_HALF_HEIGHT = 0.2 * 5;       // width * aspectRatio = 1.0
export const HELIX_SIDES = 12;
 
/** Half-width and half-height of beta-sheet rectangle in Å */
export const SHEET_HALF_WIDTH  = 0.2;
export const SHEET_HALF_HEIGHT = 0.2 * 5;       // same aspect ratio as helix
export const ARROW_HEIGHT_FACTOR = 1.5;          // arrowFactor: arrow tip height = h1 * 1.5
 
/** Coil tube radius in Å */
export const COIL_RADIUS = 0.2;
export const COIL_SIDES = 8;


// Arrow taper: how many RESIDUES before the C-terminal end to start widening + tapering
export const ARROW_TAPER_RESIDUES = 2;
// Width multiplier at the base of the arrowhead (before it tapers to a point)
// export const ARROW_BASE_SCALE = 1.8;

/**
 * Profile blending: transition zone expressed as a fraction of one residue span
 * MolStar uses a shift of 0.5 (StandardShift) which means each spline
 * segment is centred between two residues, giving natural half-residue
 * blending at boundaries. We approximate this with 0.5 here.
 */
export const SS_BLEND_FRACTION = 0.5;

// All profiles are resampled to this vertex count for consistent interpolation and GPU shader logic.
export const UNIFIED_RING_SIZE = Math.max(HELIX_SIDES, COIL_SIDES, 4); // 12
