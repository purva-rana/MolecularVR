import Database from "better-sqlite3";
import path from "path";
import { fileURLToPath } from "url";
import type { TrajectoryStatus } from "../shared/types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = path.join(__dirname, "../../molecular_vr.db");

let db: Database.Database;

export function getDb(): Database.Database {
  if (!db) {
    db = new Database(DB_PATH);
    db.pragma("journal_mode = WAL"); // concurrent reads while writing
    db.pragma("foreign_keys = ON");
    initSchema(db);
  }
  return db;
}

export function claimParsingSlot(sessionId: string): boolean {
  const result = getDb()
    .prepare(
      `UPDATE sessions
       SET trajectory_status = 'parsing'
       WHERE id = ? AND trajectory_status = 'pending'`,
    )
    .run(sessionId);
  return result.changes === 1; // true = this caller won the race
}

function initSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id               TEXT    PRIMARY KEY,
      created_at       INTEGER NOT NULL DEFAULT (unixepoch()),
      topology_name    TEXT    NOT NULL,
      trajectory_name  TEXT,
      trajectory_status TEXT NOT NULL DEFAULT 'pending',
      error_message    TEXT
    );

    CREATE TABLE IF NOT EXISTS trajectory_data (
      session_id  TEXT    PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
      atom_count  INTEGER NOT NULL,
      frame_count INTEGER NOT NULL,
      -- MessagePack blob: array of frames, each frame is array of float32 [x,y,z, x,y,z, ...]
      frames_blob BLOB    NOT NULL,
      -- JSON array of 'H'/'E'/'C' per residue from DSSP frame 0. NULL if unavailable.
      secondary_structure  TEXT,
      -- JSON array of CA atom indices (into the full atom array), protein only.
      ca_indices           TEXT    NOT NULL DEFAULT '[]'
    );
  `);
}

// -- Session queries -----------------------------------------------------------

export function upsertSession(
  sessionId: string,
  topologyName: string,
  trajectoryName: string | null,
): void {
  getDb()
    .prepare(
      `INSERT INTO sessions (id, topology_name, trajectory_name, trajectory_status)
       VALUES (@id, @topologyName, @trajectoryName, 'pending')
       ON CONFLICT(id) DO NOTHING`,
    )
    .run({ id: sessionId, topologyName, trajectoryName });
}

export function getSession(sessionId: string) {
  return getDb()
    .prepare(`SELECT * FROM sessions WHERE id = ?`)
    .get(sessionId) as
    | {
        id: string;
        created_at: number;
        topology_name: string;
        trajectory_name: string | null;
        trajectory_status: TrajectoryStatus;
        error_message: string | null;
      }
    | undefined;
}

export function setTrajectoryStatus(
  sessionId: string,
  status: TrajectoryStatus,
  errorMessage?: string,
): void {
  getDb()
    .prepare(
      `UPDATE sessions SET trajectory_status = ?, error_message = ? WHERE id = ?`,
    )
    .run(status, errorMessage ?? null, sessionId);
}

export function saveTrajectoryData(
  sessionId: string,
  atomCount: number,
  frameCount: number,
  framesBlob: Buffer,
  secondaryStructure: string[] | null,
  caIndices: number[],
): void {
  getDb()
    .prepare(
      `INSERT INTO trajectory_data (session_id, atom_count, frame_count, frames_blob, secondary_structure, ca_indices)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_id) DO UPDATE SET
         atom_count  = excluded.atom_count,
         frame_count = excluded.frame_count,
         frames_blob = excluded.frames_blob,
         secondary_structure = excluded.secondary_structure,
         ca_indices          = excluded.ca_indices`,
    )
    .run(
      sessionId,
      atomCount,
      frameCount,
      framesBlob,
      secondaryStructure ? JSON.stringify(secondaryStructure) : null,
      JSON.stringify(caIndices),
    );
}

export function getTrajectoryData(sessionId: string) {
  return getDb()
    .prepare(
      `SELECT atom_count, frame_count, frames_blob, secondary_structure, ca_indices FROM trajectory_data WHERE session_id = ?`,
    )
    .get(sessionId) as
    | {
        atom_count: number;
        frame_count: number;
        frames_blob: Buffer;
        secondary_structure: string | null;
        ca_indices: string;
      }
    | undefined;
}

export function getTrajectoryMeta(sessionId: string) {
  return getDb()
    .prepare(
      `SELECT atom_count, frame_count FROM trajectory_data WHERE session_id = ?`,
    )
    .get(sessionId) as { atom_count: number; frame_count: number } | undefined;
}
