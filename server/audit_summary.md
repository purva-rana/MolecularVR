**Codebase: MolecularVR — Server Audit Summary**

**Stack**
- Node/Express + TypeScript server, Vite/Three.js client, SQLite (better-sqlite3), Python/MDAnalysis for trajectory parsing

**Workflow**
- Client hashes file metadata → SHA-256 session ID → init session → upload files → server spawns Python parser → client polls until done → fetch base64-encoded Float32 frames

**Key Design Decisions Audited**
- WAL mode SQLite for concurrent read-during-write
- MessagePack blob storage for frame data (compact, avoids JSON overhead)
- Fire-and-forget parse + polling (trajectory files too large for synchronous HTTP)
- Deterministic session ID = implicit parse cache (same files skip re-parse)
- Python subprocess for MDAnalysis (no viable JS equivalent)

**Bugs & Fixes Applied**
- `UPLOAD_DIR` imported but never used in `api.ts` → removed dead import
- No `sessionId` format validation → added `/^[a-f0-9]{64}$/` regex guard
- Race condition: two simultaneous uploads both pass `pending` status check → replaced read-then-act with atomic `claimParsingSlot()` SQL UPDATE
- `setTrajectoryStatus("parsing")` called redundantly after `claimParsingSlot` already sets it → removed
- Second concurrent request's uploaded files never deleted on early return → added `fs.unlink` in the `if (!claimed)` path
- No post-parse file cleanup → added `fs.unlink` after `saveTrajectoryData`
- Python stdout contamination from MDAnalysis warnings breaks JSON parse → added `warnings.filterwarnings("ignore")` and stdout redirect during import
- No frame count cap → OOM risk on large trajectories → added `MAX_FRAMES` env-var-controlled limit
- CORS origin hardcoded to `localhost:5173` → moved to `CORS_ORIGIN` env var
- DB files (`molecular_vr.db`, `-shm`, `-wal`) committed to repo → added to `.gitignore`