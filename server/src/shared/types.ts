// Shared types used by both client and server.
// Client imports from ../../../shared/types, server imports locally.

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

export type SecondaryStructureCode = "H" | "E" | "C";
