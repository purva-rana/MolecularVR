# MolecularVR — Setup

## Prerequisites

- Node.js 20+
- Python 3.9+ with MDAnalysis: `pip install MDAnalysis`

## Development

```bash
# From project root
npm install            # installs concurrently
npm run install:all    # installs client + server deps

npm run dev            # starts both Vite (port 5173) and Express (port 3001)
```

Vite proxies `/api` requests to the Express server automatically — no CORS issues in dev.

## Production

Set `VITE_SERVER_URL` in `client/.env` to your deployed server URL, e.g.:
```
VITE_SERVER_URL=https://your-api.example.com
```

Then:
```bash
npm run build
```

## How it works

1. User selects a topology file (`.gro`, `.pdb`, etc.) and optionally a trajectory (`.xtc`, `.trr`, `.dcd`, etc.)
2. A SHA-256 session ID is computed from the file fingerprints — same files on any device = same ID
3. Session ID stored in `localStorage` for refresh recovery
4. **Browser:** Molstar parses topology → molecule renders immediately
5. **Server:** Files uploaded, Python MDAnalysis parses trajectory async, results stored in SQLite as MessagePack
6. Client polls `/api/status/:id` until done → fetches frames → trajectory controls activate
7. On refresh: re-selecting the same files hits the server cache, skipping re-parse

## File structure

```
project/
  client/          — Vite + TypeScript frontend
    src/
      session/     — SessionManager (hashing, polling, fetch)
      ui/          — FileUploadOverlay + UISystem
      World/       — Three.js World, MoleculeController, TrajectoryPlayer
  server/          — Express + TypeScript backend
    src/
      db/          — SQLite via better-sqlite3
      routes/      — /api endpoints
      services/    — multer upload, trajectory parser (spawns Python)
    parse_trajectory.py   — MDAnalysis parser, outputs JSON to stdout
  shared/
    types.ts       — Shared TypeScript interfaces
  molecular_vr.db  — SQLite DB (auto-created on first run)
```

## Supported formats

**Topology:** `.gro` `.pdb` `.cif` `.mmcif` `.mol2` `.xyz`  
**Trajectory:** `.xtc` `.trr` `.dcd` `.nc` `.ncdf` `.crd`
