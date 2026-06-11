/**
 * shared/types.ts
 *
 * Types shared between server (Node) and client (browser).
 * Update both sides whenever these change.
 */

export type SecondaryStructureCode = "H" | "E" | "C";
export type TrajectoryStatus = "pending" | "parsing" | "done" | "error";

/** Per-chain molecule type string. Matches MoleculeType in cartoon/types.ts. */
export type MoleculeTypeCode = "protein" | "dna" | "rna" | "unknown";

// ── Session endpoints ─────────────────────────────────────────────────────────

export interface InitSessionResponse {
  sessionId: string;
  trajectoryStatus: TrajectoryStatus;
  atomCount: number | null;
  frameCount: number | null;
}

export interface SessionStatusResponse {
  sessionId: string;
  trajectoryStatus: TrajectoryStatus;
  atomCount: number | null;
  frameCount: number | null;
  errorMessage: string | null;
}

// ── Trajectory data endpoint ──────────────────────────────────────────────────

export interface TrajectoryDataResponse {
  atomCount:  number;
  frameCount: number;
  /** Base64-encoded Float32Array per frame: [x0,y0,z0, x1,y1,z1, ...] */
  frames: string[];
  /** Per-protein-residue SS codes from DSSP frame 0, or null. */
  secondaryStructure: SecondaryStructureCode[] | null;
  /** Atom indices (into full atom array) for protein Cα atoms. */
  caIndices: number[];
  /** Atom indices (into full atom array) for nucleic acid P atoms. */
  pIndices: number[];
  /** Map of chainId → molecule type, e.g. { "A": "protein", "B": "dna" } */
  moleculeTypes: Record<string, MoleculeTypeCode>;
}

// ── /api/ss endpoint ─────────────────────────────────────────────────────────

export interface SecondaryStructureResponse {
  secondaryStructure: SecondaryStructureCode[] | null;
  caIndices: number[];
  pIndices: number[];
  moleculeTypes: Record<string, MoleculeTypeCode>;
}