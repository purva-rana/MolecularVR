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

// Cross-section dimensions in Å, matched to MolStar proportions
export const HELIX_WIDTH = 1.5;
export const HELIX_HEIGHT = 0.3;
export const HELIX_SIDES = 12;

export const SHEET_WIDTH = 1.2;
export const SHEET_HEIGHT = 0.2;

export const COIL_RADIUS = 0.2;
export const COIL_SIDES = 8;

// Arrow taper: how many RESIDUES before the C-terminal end to start widening + tapering
export const ARROW_TAPER_RESIDUES = 2;
// Width multiplier at the base of the arrowhead (before it tapers to a point)
export const ARROW_BASE_SCALE = 1.8;

// Profile blending: transition zone expressed as a fraction of one residue span
// 0.3 = blend over the first/last 30% of each residue's spline segment
export const SS_BLEND_FRACTION = 0.3;

// All profiles are resampled to this vertex count so lerping works
export const UNIFIED_RING_SIZE = Math.max(HELIX_SIDES, COIL_SIDES, 4); // 12
