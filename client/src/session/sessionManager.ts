/**
 * client/src/session/sessionManager.ts
 *
 * Manages server communication for session lifecycle, file upload,
 * trajectory polling, and data retrieval.
 * Updated to return pIndices and moleculeTypes from trajectory/SS fetches.
 */

import type {
  InitSessionResponse,
  SessionStatusResponse,
  TrajectoryDataResponse,
  SecondaryStructureCode,
  SecondaryStructureResponse,
  MoleculeTypeCode,
} from "../shared/types";
import type { TrajectoryFrame } from "../World/TrajectoryPlayer";
import { SERVER_URL } from '@/config'

const SERVER_BASE = SERVER_URL || "";

// ngrok free tier returns an interstitial page for browser requests unless
// this header is present. Has no effect on non-ngrok servers.
const EXTRA_HEADERS: Record<string, string> = import.meta.env.VITE_SERVER_URL
  ? { "ngrok-skip-browser-warning": "true" }
  : {};
  
const SESSION_STORAGE_KEY = "molecularvr_session_id";
const POLL_INTERVAL_MS = 1500;

 function apiFetch(url: string, init?: RequestInit): Promise<Response> {
    return fetch(url, {
      ...init,
      headers: { ...EXTRA_HEADERS, ...(init?.headers ?? {}) },
    });
  }

export class SessionManager {
  // private sessionId: string | null = null;

  // Compute a deterministic session ID from file metadata.
  // Same files on any device → same ID → hits cached parse result.
  async computeSessionId(
    topologyFile: File,
    trajectoryFile: File | null,
  ): Promise<string> {
    const parts = [
      topologyFile.name,
      String(topologyFile.size),
      String(topologyFile.lastModified),
    ];

    if (trajectoryFile) {
      parts.push(
        trajectoryFile.name,
        String(trajectoryFile.size),
        String(trajectoryFile.lastModified),
      );
    }

    const raw = parts.join("|");
    const hashBuffer = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(raw),
    );
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, "0")).join("");
  }

  getStoredSessionId(): string | null {
    return localStorage.getItem(SESSION_STORAGE_KEY);
  }

  storeSessionId(sessionId: string): void {
    localStorage.setItem(SESSION_STORAGE_KEY, sessionId);
    // this.sessionId = sessionId;
  }

  clearStoredSession(): void {
    localStorage.removeItem(SESSION_STORAGE_KEY);
    // this.sessionId = null;
  }

  // Check server for existing session status (used on refresh).
  async checkExistingSession(
    sessionId: string,
  ): Promise<SessionStatusResponse | null> {
    try {
      const res = await apiFetch(`${SERVER_BASE}/api/status/${sessionId}`);
      console.log(SERVER_BASE);
      if (!res.ok) return null;
      return (await res.json()) as SessionStatusResponse;
    } catch {
      console.log(SERVER_BASE);
      return null;
    }
  }

  // Register session with server. Idempotent — safe to call even if already exists.
  async initSession(
    sessionId: string,
    topologyFile: File,
    trajectoryFile: File | null,
  ): Promise<InitSessionResponse> {
    const res = await apiFetch(`${SERVER_BASE}/api/sessions/init`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId,
        topologyName: topologyFile.name,
        trajectoryName: trajectoryFile?.name ?? null,
      }),
    });

    if (!res.ok) throw new Error(`Session init failed: ${res.statusText}`);
    return (await res.json()) as InitSessionResponse;
  }

  // Upload files to server. Topology always uploaded; trajectory optional.
  async uploadFiles(
    sessionId: string,
    topologyFile: File,
    trajectoryFile: File | null,
  ): Promise<void> {
    const formData = new FormData();
    formData.append("topology", topologyFile);
    if (trajectoryFile) {
      formData.append("trajectory", trajectoryFile);
    }

    const res = await apiFetch(
      `${SERVER_BASE}/api/upload?sessionId=${sessionId}`,
      {
        method: "POST",
        body: formData,
      },
    );

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(
        (body as { error?: string }).error ??
          `Upload failed: ${res.statusText}`,
      );
    }
  }

  // Poll server until trajectory is done or errored. Calls onProgress each poll.
  async pollUntilDone(
    sessionId: string,
    onProgress: (status: SessionStatusResponse) => void,
    signal?: AbortSignal,
  ): Promise<SessionStatusResponse> {
    return new Promise((resolve, reject) => {
      const poll = async () => {
        if (signal?.aborted) {
          reject(new Error("Polling aborted"));
          return;
        }

        try {
          const res = await apiFetch(`${SERVER_BASE}/api/status/${sessionId}`);
          const status = (await res.json()) as SessionStatusResponse;
          onProgress(status);

          if (status.trajectoryStatus === "done") {
            resolve(status);
          } else if (status.trajectoryStatus === "error") {
            reject(
              new Error(
                `Trajectory parsing failed: ${status.errorMessage ?? "unknown error"}`,
              ),
            );
          } else {
            setTimeout(poll, POLL_INTERVAL_MS);
          }
        } catch {
          if (!signal?.aborted) setTimeout(poll, POLL_INTERVAL_MS);
        }
      };

      void poll();
    });
  }

  // Fetch parsed trajectory frames from server and convert to TrajectoryFrame[].
  // Also returns secondary structure and CA indices if DSSP succeeded.
  async fetchTrajectoryFrames(sessionId: string): Promise<{
    frames: TrajectoryFrame[];
    secondaryStructure: SecondaryStructureCode[] | null;
    caIndices: number[];
    pIndices: number[];
    moleculeTypes: Record<string, MoleculeTypeCode>;
  }> {
    const res = await apiFetch(`${SERVER_BASE}/api/trajectory/${sessionId}`);
    if (!res.ok)
      throw new Error(`Failed to fetch trajectory: ${res.statusText}`);

    const data = (await res.json()) as TrajectoryDataResponse;

    const frames = data.frames.map((base64Frame, index) => {
      const binaryString = atob(base64Frame);
      const bytes = new Uint8Array(binaryString.length);
      for (let i = 0; i < binaryString.length; i++) {
        bytes[i] = binaryString.charCodeAt(i);
      }
      return {
        frameIndex: index,
        coordinates: new Float32Array(bytes.buffer),
      };
    });

    return {
      frames,
      secondaryStructure:
        (data.secondaryStructure as SecondaryStructureCode[] | null) ?? null,
      caIndices: data.caIndices ?? [],
      pIndices: data.pIndices ?? [],
      moleculeTypes: data.moleculeTypes ?? {},
    };
  }

  // Upload topology to /api/ss and get secondary structure back directly.
  // Used for topology-only loads (no trajectory) - fast, no polling needed.
  async fetchSecondaryStructureForTopology(
    topologyFile: File,
  ): Promise<{
    secondaryStructure: SecondaryStructureCode[] | null;
    caIndices: number[];
    pIndices: number[];
    moleculeTypes: Record<string, MoleculeTypeCode>;
  }> {
    const formData = new FormData();
    formData.append("topology", topologyFile);

    const res = await apiFetch(`${SERVER_BASE}/api/ss`, {
      method: "POST",
      body: formData,
    });

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(
        (body as { error?: string }).error ??
          `SS fetch failed: ${res.statusText}`,
      );
    }

    const data = (await res.json()) as SecondaryStructureResponse;
    return {
      secondaryStructure:
        (data.secondaryStructure as SecondaryStructureCode[] | null) ?? null,
      caIndices: data.caIndices ?? [],
      pIndices: data.pIndices ?? [],
      moleculeTypes: data.moleculeTypes ?? {},
    };
  }
}