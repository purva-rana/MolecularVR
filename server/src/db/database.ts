/**
 * server/db/database.ts
 *
 * SQLite schema + query helpers.
 * Added: p_indices (nucleic acid P atoms) and molecule_types (chain→type map).
 */

import Database from "better-sqlite3";
import path from "path";
import { fileURLToPath } from "url";
import type { TrajectoryStatus } from "../shared/types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = process.env.DB_PATH ?? path.join(__dirname, "../../molecular_vr.db");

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
      ca_indices           TEXT    NOT NULL DEFAULT '[]',
       -- JSON [int,...] of P atom indices (nucleic acid)
      p_indices           TEXT    NOT NULL DEFAULT '[]',
      -- JSON {"chainId":"protein"|"dna"|"rna"|"unknown",...}
      molecule_types      TEXT    NOT NULL DEFAULT '{}'
    );
  `);

  
  // Non-destructive migration: add new columns if they don't exist yet
  // (handles existing databases created before this schema update)
  const existingCols = (db.prepare("PRAGMA table_info(trajectory_data)").all() as any[])
    .map((c: any) => c.name as string);

  if (!existingCols.includes("p_indices")) {
    db.exec(`ALTER TABLE trajectory_data ADD COLUMN p_indices TEXT NOT NULL DEFAULT '[]'`);
  }
  if (!existingCols.includes("molecule_types")) {
    db.exec(`ALTER TABLE trajectory_data ADD COLUMN molecule_types TEXT NOT NULL DEFAULT '{}'`);
  }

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
  pIndices: number[],
  moleculeTypes: Record<string, string>
): void {
  getDb()
    .prepare(
      `INSERT INTO trajectory_data (session_id, atom_count, frame_count, frames_blob, secondary_structure, ca_indices, p_indices, molecule_types)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_id) DO UPDATE SET
         atom_count  = excluded.atom_count,
         frame_count = excluded.frame_count,
         frames_blob = excluded.frames_blob,
         secondary_structure = excluded.secondary_structure,
         ca_indices          = excluded.ca_indices,
         p_indices           = excluded.p_indices,
         molecule_types      = excluded.molecule_types`,
    )
    .run(
      sessionId,
      atomCount,
      frameCount,
      framesBlob,
      secondaryStructure ? JSON.stringify(secondaryStructure) : null,
      JSON.stringify(caIndices),
      JSON.stringify(pIndices),
      JSON.stringify(moleculeTypes),
    );
}

export function getTrajectoryData(sessionId: string) {
  return getDb()
    .prepare(
      `SELECT atom_count, frame_count, frames_blob, secondary_structure, ca_indices, p_indices, molecule_types FROM trajectory_data WHERE session_id = ?`,
    )
    .get(sessionId) as
    | {
        atom_count: number;
        frame_count: number;
        frames_blob: Buffer;
        secondary_structure: string | null;
        ca_indices: string;
        p_indices: string;
        molecule_types: string;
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
