/**
 * server/services/trajectoryParser.ts
 *
 * Spawns parse_trajectory.py and writes results to the database.
 * Now threads pIndices and moleculeTypes through the pipeline.
 */

import { spawn } from "child_process";
import { encode } from "@msgpack/msgpack";
import path from "path";
import { fileURLToPath } from "url";
import {
  claimParsingSlot,
  setTrajectoryStatus,
  saveTrajectoryData,
  getSession,
} from "../db/database.js";
import fs from "fs/promises";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PYTHON_SCRIPT = path.join(__dirname, "../../parse_trajectory.py");

// Supported trajectory formats by extension
export const SUPPORTED_TRAJECTORY_FORMATS = [
  ".xtc",
  ".trr",
  ".dcd",
  ".nc",
  ".ncdf",
  ".crd",
  ".dms",
  ".gro", // multi-frame gro
];

export const SUPPORTED_TOPOLOGY_FORMATS = [
  ".gro",
  ".pdb",
  ".cif",
  ".mmcif",
  ".mol2",
  ".xyz",
];

/**
 * Kicks off async trajectory parsing. Returns immediately.
 * Updates DB as parsing progresses.
 */
export function parseTrajectoryAsync(
  sessionId: string,
  topologyPath: string,
  trajectoryPath: string,
): void {
  // Fire and forget - caller doesn't await this
  void _parse(sessionId, topologyPath, trajectoryPath);
}

async function _parse(
  sessionId: string,
  topologyPath: string,
  trajectoryPath: string,
): Promise<void> {
  const claimed = claimParsingSlot(sessionId);
  if (!claimed) {
    //cleanup redundant files from duplicate request
    await Promise.all([
      fs.unlink(topologyPath).catch(() => {}),
      fs.unlink(trajectoryPath).catch(() => {}),
    ]);
    return; // another process already owns this parse
  }

  const session = getSession(sessionId);
  if (!session) return;

  try {
    const result = await runPythonParser(topologyPath, trajectoryPath);

    // Pack frames as MessagePack: array of Float32Arrays (one per frame)
    // Each inner array is atomCount*3 floats (x0,y0,z0, x1,y1,z1, ...)
    const encodedBlob = Buffer.from(encode(result.frames));

    saveTrajectoryData(
      sessionId,
      result.atomCount,
      result.frames.length,
      encodedBlob,
      result.secondaryStructure,
      result.caIndices,
      result.pIndices,
      result.moleculeTypes,
    );

    await Promise.all([
      fs.unlink(topologyPath).catch(() => {}),
      fs.unlink(trajectoryPath).catch(() => {}),
    ]);

    setTrajectoryStatus(sessionId, "done");
    console.log(
      `[Parser] Session ${sessionId}: parsed ${result.frames.length} frames, ${result.atomCount} atoms`,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[Parser] Session ${sessionId} failed:`, message);
    setTrajectoryStatus(sessionId, "error", message);
  }
}

interface ParseResult {
  atomCount: number;
  frames: number[][]; // frames[i] = flat float array [x,y,z, x,y,z, ...]
  secondaryStructure: string[] | null;
  caIndices: number[];
  pIndices: number[];
  moleculeTypes: Record<string, string>;
}

function runPythonParser(
  topologyPath: string,
  trajectoryPath: string,
): Promise<ParseResult> {
  return new Promise((resolve, reject) => {
    const python = spawn("python3", [
      PYTHON_SCRIPT,
      topologyPath,
      trajectoryPath,
    ]);

    let stdout = "";
    let stderr = "";

    python.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });

    python.stderr.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      stderr += text;

      // LIVE PYTHON LOGGING
      process.stderr.write(text);
    });

    python.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`Python parser exited ${code}.\nstderr: ${stderr}`));
        return;
      }

      try {
        const result = JSON.parse(stdout) as ParseResult;
        resolve(result);
      } catch {
        reject(
          new Error(
            `Failed to parse Python output as JSON.\nstdout: ${stdout}`,
          ),
        );
      }
    });

    python.on("error", (err) => {
      reject(new Error(`Failed to spawn python3: ${err.message}`));
    });
  });
}
