/**
 * server/routes/api.ts
 *
 * Express routes. Updated to return pIndices and moleculeTypes from both
 * /api/trajectory and /api/ss so the client can render nucleic acids.
 */

import { Router, type Request, type Response } from "express";
import path from "path";
import { fileURLToPath } from "url";
import { spawn } from "child_process";
import { decode } from "@msgpack/msgpack";
import {
  upsertSession,
  getSession,
  getTrajectoryData,
  getTrajectoryMeta,
} from "../db/database.js";
import {
  parseTrajectoryAsync,
  SUPPORTED_TRAJECTORY_FORMATS,
  SUPPORTED_TOPOLOGY_FORMATS,
} from "../services/trajectoryParser.js";
import { upload } from "../services/uploadMiddleware.js";
import fs from "fs/promises";

import type {
  SessionStatusResponse,
  InitSessionResponse,
  TrajectoryDataResponse,
  SecondaryStructureCode,
  SecondaryStructureResponse,
  MoleculeTypeCode,
} from "../shared/types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DSSP_ONLY_SCRIPT = path.join(__dirname, "../../dssp_only.py");
export const apiRouter = Router();

const SESSION_ID_REGEX = /^[a-f0-9]{64}$/;

function isValidSessionId(id: string): boolean {
  return SESSION_ID_REGEX.test(id);
}

// -- POST /api/sessions/init -------------------------------------------------------
// Client sends { sessionId, topologyName, trajectoryName? } before uploading files.
// Creates the session row if it doesn't exist (idempotent).
apiRouter.post("/sessions/init", (req: Request, res: Response) => {
  const { sessionId, topologyName, trajectoryName } = req.body as {
    sessionId: string;
    topologyName: string;
    trajectoryName?: string;
  };

  if (!sessionId || !topologyName) {
    res.status(400).json({ error: "sessionId and topologyName are required" });
    return;
  }

  if (!isValidSessionId(sessionId)) {
    res.status(400).json({ error: "Invalid sessionId format" });
    return;
  }

  upsertSession(sessionId, topologyName, trajectoryName ?? null);

  const session = getSession(sessionId)!;
  const meta = getTrajectoryMeta(sessionId);

  const response: InitSessionResponse = {
    sessionId,
    trajectoryStatus: session.trajectory_status,
    atomCount: meta?.atom_count ?? null,
    frameCount: meta?.frame_count ?? null,
  };

  res.json(response);
});

// -- GET /api/status/:sessionId ----------------------------------------------------
apiRouter.get("/status/:sessionId", (req: Request, res: Response) => {
  const session = getSession(req.params.sessionId);

  if (!session) {
    res.status(404).json({ error: "Session not found" });
    return;
  }

  const meta = getTrajectoryMeta(req.params.sessionId);

  const response: SessionStatusResponse = {
    sessionId: session.id,
    trajectoryStatus: session.trajectory_status,
    atomCount: meta?.atom_count ?? null,
    frameCount: meta?.frame_count ?? null,
    errorMessage: session.error_message,
  };

  res.json(response);
});

// -- POST /api/upload --------------------------------------------------------------
// Accepts multipart/form-data with fields: sessionId, topology, trajectory?
// Attaches sessionId to req before multer so the filename storage callback can use it.
apiRouter.post(
  "/upload",
  (req: Request, _res: Response, next) => {
    // Multer reads body after this, so we get sessionId from query
    (req as any).sessionId = req.query.sessionId as string;
    next();
  },
  upload.fields([
    { name: "topology", maxCount: 1 },
    { name: "trajectory", maxCount: 1 },
  ]),
  (req: Request, res: Response) => {
    const { sessionId } = req.query as { sessionId: string };

    if (!sessionId) {
      res.status(400).json({ error: "sessionId query param required" });
      return;
    }

    if (!isValidSessionId(sessionId)) {
      res.status(400).json({ error: "Invalid sessionId format" });
      return;
    }

    const session = getSession(sessionId);
    if (!session) {
      res
        .status(404)
        .json({ error: "Session not found. Call /api/sessions/init first." });
      return;
    }

    const files = req.files as
      | { topology?: Express.Multer.File[]; trajectory?: Express.Multer.File[] }
      | undefined;

    const topologyFile = files?.topology?.[0];
    const trajectoryFile = files?.trajectory?.[0];

    if (!topologyFile) {
      res.status(400).json({ error: "topology file is required" });
      return;
    }

    // Validate extensions
    const topologyExt = path.extname(topologyFile.originalname).toLowerCase();
    if (!SUPPORTED_TOPOLOGY_FORMATS.includes(topologyExt)) {
      res.status(400).json({
        error: `Unsupported topology format: ${topologyExt}. Supported: ${SUPPORTED_TOPOLOGY_FORMATS.join(", ")}`,
      });
      return;
    }

    if (trajectoryFile) {
      const trajectoryExt = path
        .extname(trajectoryFile.originalname)
        .toLowerCase();
      if (!SUPPORTED_TRAJECTORY_FORMATS.includes(trajectoryExt)) {
        res.status(400).json({
          error: `Unsupported trajectory format: ${trajectoryExt}. Supported: ${SUPPORTED_TRAJECTORY_FORMATS.join(", ")}`,
        });
        return;
      }

      // Check if already parsed (same session = same files hash, skip re-parse)
      if (
        session.trajectory_status === "done" ||
        session.trajectory_status === "parsing"
      ) {
        res.json({
          status: session.trajectory_status,
          message: "Already processed",
        });
        return;
      }

      // Kick off async parse
      parseTrajectoryAsync(sessionId, topologyFile.path, trajectoryFile.path);
    }

    res.json({
      status: "ok",
      hasTrajectory: !!trajectoryFile,
      trajectoryStatus: trajectoryFile ? "parsing" : "pending",
    });
  },
);

// -- GET /api/trajectory/:sessionId ------------------------------------------------
// Returns parsed trajectory as JSON with base64-encoded frames.
// Each frame is a Base64 string of a Float32Array buffer.
apiRouter.get("/trajectory/:sessionId", (req: Request, res: Response) => {
  const session = getSession(req.params.sessionId);

  if (!session) {
    res.status(404).json({ error: "Session not found" });
    return;
  }

  if (session.trajectory_status !== "done") {
    res.status(202).json({
      error: "Trajectory not ready",
      status: session.trajectory_status,
    });
    return;
  }

  const data = getTrajectoryData(req.params.sessionId);
  if (!data) {
    res
      .status(500)
      .json({ error: "Trajectory data missing despite done status" });
    return;
  }

  // Decode MessagePack blob → array of flat float arrays
  const decodedFrames = decode(data.frames_blob) as number[][];

  // Convert each frame to base64-encoded Float32Array for compact wire transfer
  const base64Frames = decodedFrames.map((flatCoords) => {
    const floatArray = new Float32Array(flatCoords);
    return Buffer.from(floatArray.buffer).toString("base64");
  });

  const secondaryStructure = data.secondary_structure
    ? (JSON.parse(data.secondary_structure) as SecondaryStructureCode[])
    : null;

  const caIndices = JSON.parse(data.ca_indices) as number[];
  const pIndices = JSON.parse(data.p_indices) as number[];
  const moleculeTypes = JSON.parse(data.molecule_types) as Record<string, MoleculeTypeCode>;

  const response: TrajectoryDataResponse = {
    atomCount: data.atom_count,
    frameCount: data.frame_count,
    frames: base64Frames,
    secondaryStructure,
    caIndices,
    pIndices,
    moleculeTypes,
  };

  res.json(response);
});

// -- POST /api/ss --------------------------------------------------------------
// Accepts multipart/form-data with a single "topology" file.
// Runs DSSP synchronously (no trajectory iteration) and returns SS assignment.
// Used when only a topology is uploaded - no trajectory polling needed.
apiRouter.post(
  "/ss",
  upload.fields([{ name: "topology", maxCount: 1 }]),
  async (req: Request, res: Response) => {
    const files = req.files as { topology?: Express.Multer.File[] } | undefined;
    const topologyFile = files?.topology?.[0];

    if (!topologyFile) {
      res.status(400).json({ error: "topology file is required" });
      return;
    }

    try {
      const result = await runDsspOnly(topologyFile.path);
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: `DSSP failed: ${message}` });
    } finally {
      await fs.unlink(topologyFile.path).catch(() => {});
    }
  },
);

function runDsspOnly(topologyPath: string): Promise<SecondaryStructureResponse> {
  return new Promise((resolve, reject) => {
    const python = spawn("python3", [DSSP_ONLY_SCRIPT, topologyPath]);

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
        reject(new Error(`dssp_only exited ${code}.\nstderr: ${stderr}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout) as SecondaryStructureResponse);
      } catch {
        reject(
          new Error(`Failed to parse dssp_only output.\nstdout: ${stdout}`),
        );
      }
    });

    python.on("error", (err) =>
      reject(new Error(`Failed to spawn python3: ${err.message}`)),
    );
  });
}
