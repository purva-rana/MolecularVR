# MolecularVR - Architecture, Workflow & Code Analysis

---

## 1. Project Architecture

```
MolecularVR/
├── client/                         # Three.js frontend (Vite + TypeScript)
│   └── src/
│       ├── World/                  # Scene orchestration
│       │   ├── World.ts            # Root: scene, camera, renderer, VR, controls
│       │   ├── MoleculeController.ts  # Loads files, owns renderers, handles SS
│       │   ├── TrajectoryPlayer.ts # Frame playback, per-frame mesh updates
│       │   ├── InteractionSystem.ts # VR controller raycasting, atom picking
│       │   └── KeyboardSystem.ts   # Desktop keyboard shortcuts
│       ├── renderer/
│       │   ├── AtomRenderer.ts     # InstancedMesh spheres (spacefill / ball-stick)
│       │   ├── BondRenderer.ts     # InstancedMesh cylinders
│       │   └── cartoon/
│       │       ├── CartoonRenderer.ts      # Orchestrator: builds + updates cartoon mesh
│       │       ├── ProteinChainBuilder.ts  # Per-SS-segment extrusion pipeline
│       │       ├── NucleicAcidChainBuilder.ts  # Tube extrusion for DNA/RNA
│       │       ├── GeometryExtruder.ts     # extrudeRibbon, buildEndCap, arrowheads
│       │       ├── ProfileBuilder.ts       # 2D cross-section profiles + resampling
│       │       ├── SplineBuilder.ts        # CatmullRom spline, local frames (Cα→O)
│       │       ├── ResidueSummary.ts       # Atom[] → ResidueSummary[], SS zipping
│       │       └── types.ts               # Shared constants and interfaces
│       ├── molstar/
│       │   ├── molstarParser.ts    # Thin wrapper: file → atoms + bonds via Mol*
│       │   └── molstarUtils.ts     # Hierarchy extraction, debug tools
│       ├── session/
│       │   └── sessionManager.ts   # HTTP client: upload, poll, fetch trajectory/SS
│       └── ui/
│           ├── FileUploadOverlay.ts
│           ├── MolecularUIPanel.ts  # VR in-world panel (three-mesh-ui)
│           └── UISystem.ts
│
└── server/                         # Node.js + Express backend
    ├── src/
    │   ├── index.ts
    │   ├── routes/api.ts           # POST /api/upload, GET /api/trajectory/:id, POST /api/ss
    │   └── services/
    │       ├── trajectoryParser.ts # Spawns Python, manages session state
    │       └── uploadMiddleware.ts
    ├── parse_trajectory.py         # MDAnalysis: trajectory → frames JSON + DSSP
    └── dssp_only.py                # MDAnalysis: topology-only → DSSP + backbone indices
```

---

## 2. Workflows

### 2.1 Topology-Only Load

```
User drops .gro/.pdb/.cif
        │
        ▼
FileUploadOverlay.ts
  → MolstarParser.parseFile(topologyFile)     [client, Mol* WASM]
        │  atoms[], bonds[]
        ▼
MoleculeController.loadFromFile()
  → AtomRenderer + BondRenderer built
  → molecule centered, spacefill shown
        │
        ▼ (parallel, async)
SessionManager.fetchSecondaryStructureForTopology()
  → POST /api/ss  { topology }
        │
        ▼  [server]
dssp_only.py  →  MDAnalysis.DSSP on frame 0
  → { secondaryStructure[], caIndices[], moleculeTypes }
        │
        ▼  [client]
MoleculeController.loadSecondaryStructure(ss[])
  → CartoonRenderer constructed
  → cartoon representation unlocked
```

### 2.2 Topology + Trajectory Load

```
User drops .gro + .xtc
        │
        ▼
SessionManager.uploadFiles()
  → POST /api/upload  { topology, trajectory }
        │
        ▼  [server]
trajectoryParser.ts spawns parse_trajectory.py
  → MDAnalysis loads universe
  → DSSP on frame 0 (protein only)
  → each frame coordinates → base64 Float32Array
  → { frames[], secondaryStructure[], caIndices[] }  stored in DB
        │
        ▼  [client, polls /api/status/:id]
SessionManager.fetchTrajectoryFrames()
  → TrajectoryFrame[] decoded from base64
        │
        ▼
MoleculeController.loadTrajectoryFromFrames()
  → TrajectoryPlayer.loadFrames()
  → loadSecondaryStructure() → CartoonRenderer
        │
        ▼  [render loop, per-frame]
TrajectoryPlayer.tick()
  → updateMeshPositions()
      → AtomRenderer: matrix decompose/recompose per atom
      → BondRenderer: updatePositions()
      → CartoonRenderer.updatePositions()
            → full geometry rebuild (spline + extrude)
            → in-place buffer copy if vertex count matches
```

### 2.3 Cartoon Geometry Build (per chain)

```
ResidueSummary[] (sorted by chain, seq)
        │
        ▼
buildProteinSpline()
  → buildProteinControlPoints()   helix midpoint smoothing
  → CatmullRomCurve3.getPoints()  N*SEGMENTS_PER_RESIDUE points
  → buildSplinePointSideVectors() Cα→O lerped per spline point
  → Gaussian smooth helix O vectors (σ=2, radius=6)
  → buildLocalFrames()            tangent/side/normal per point
        │
        ▼
buildSSRuns()          contiguous SS segments → [start, end, ss]
findArrowheadRanges()  last ARROW_TAPER_RESIDUES of each E-run
        │
        ▼  for each SS run:
buildSegmentGeometry()
  → profileForSS()      constant profile (H=ellipse, E=rect, C=circle)
  → buildEndCap()       opening face
  → extrudeRibbon()     ring-stitch extrusion
  → buildEndCap()       closing face
  → mergeGeometries()
  → computeVertexNormals()   ← local to this segment only
        │
        ▼  for E runs with arrowhead:
buildArrowheadGeometry()
  → taperProfiles: width 1→0.03 over taper range
  → buildEndCap() base  +  extrudeRibbon()  +  buildEndCap() tip
  → computeVertexNormals()
        │
        ▼
mergeGeometries(allPieces)   final flat geometry, no further normal recompute
```

---

## 3. Performance Analysis

### 3.1 Static Load (one-time cost)

| Operation | Cost | Notes |
|---|---|---|
| Mol* WASM parse | ~50–500ms | Scales with file size; done once |
| DSSP server round-trip | ~200–2000ms | MDAnalysis startup dominates |
| Spline build (150 residues) | ~1ms | 1200 points, simple math |
| Geometry extrusion | ~2–5ms | ~14k vertices, array copies |
| computeVertexNormals × N segments | ~1–2ms | Now called once per segment |

Static load is acceptable. The dominant cost is server DSSP latency, not client geometry.

### 3.2 Per-Frame Trajectory Update (hot path)

This is where the real cost sits.

**CartoonRenderer.updatePositions()** rebuilds the entire geometry every frame:

```
atoms.map(spread)        → new Atom[] allocation  (N objects)
buildGeometry()
  → buildResidueSummaries()  → residueMap, sort, re-zip SS
  → buildProteinSpline()     → new CatmullRomCurve3, getPoints(), getTangents()
  → buildSSRuns()
  → N × buildSegmentGeometry()
      → N × profileForSS() (returns cached profile - fine)
      → extrudeRibbon()      → positions[], normals[], colors[] push loops
      → computeVertexNormals() × segment count
  → mergeGeometries()        → full array copy of all attributes
newGeo.getAttribute()
positionBuffer.set(newPos)   ← only this part is in-place
newGeo.dispose()
```

For a 150-residue chain at 30 fps: approximately **14,000 vertex writes × 3 attributes × 30 fps ≈ 1.26M float writes per second**, plus significant GC pressure from intermediate arrays.

**TrajectoryPlayer.updateMeshPositions()** - secondary issue:

```typescript
const dummy = new THREE.Object3D(); // allocated once per frame call - fine
for (let i = 0; i < atomCount; i++) {
    mesh.getMatrixAt(i, dummy.matrix);
    dummy.matrix.decompose(...)  // matrix decompose per atom - expensive
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
}
```

`decompose` + `updateMatrix` = quaternion math per atom per frame. For 1200 atoms at 30 fps this is ~72k quaternion operations per second that exist only to preserve atom scale, which is constant.

---

## 4. Optimisations

### 4.1 Critical - Cartoon Per-Frame Rebuild

The biggest win available. The full spline + extrusion rebuild is unnecessary every frame since SS is static. Only Cα positions change.

**Current path:** rebuild everything → copy to buffer  
**Optimal path:** update only Cα positions, recompute spline points, write directly to existing position/normal buffers

```typescript
// Store spline point → buffer vertex index mapping at construction time.
// On update: recompute only spline positions and normals, write in-place.
// Skip: buildResidueSummaries, buildSSRuns, findArrowheadRanges,
//       profileForSS, extrudeRibbon structure, mergeGeometries.

private splinePointToVertexRange: Array<[number, number]> = [];

updateSplineInPlace(newCaPositions: Float32Array): void {
    // rebuild spline from Cα only - O(N)
    // write pos/norm directly into this.positionBuffer - no allocation
}
```

This would reduce per-frame work from ~O(N×RING_SIZE) array allocations to O(N) in-place writes.

### 4.2 High - Atom Matrix Update

`TrajectoryPlayer.updateMeshPositions` preserves atom scale and rotation through matrix decompose/recompose, but atom scale is a constant set once and never changed during playback. Replace with direct matrix write:

```typescript
// Current - expensive:
dummy.matrix.decompose(dummy.position, dummy.quaternion, dummy.scale);
dummy.position.set(x, y, z);
dummy.updateMatrix();

// Better - skip decompose, write translation directly into existing matrix:
mesh.getMatrixAt(i, _tempMatrix);
_tempMatrix.elements[12] = x;
_tempMatrix.elements[13] = y;
_tempMatrix.elements[14] = z;
mesh.setMatrixAt(i, _tempMatrix);
```

### 4.3 Medium - atoms.map spread in CartoonRenderer.updatePositions

```typescript
// Current - allocates N new objects per frame:
const updatedAtoms = this.atoms.map((atom, i) => ({
    ...atom,
    x: frameCoords[i * 3] - centroid.x,
    ...
}));

// Better - mutate a reused array of lightweight position holders,
// or pass Float32Array directly into buildResidueSummaries rather than
// routing through the Atom interface.
```

### 4.4 Low - Per-Frame Array Allocations in extrudeRibbon

`positions[]`, `normals[]`, `colors[]`, `indices[]` are allocated as `number[]` and pushed to per call. For the trajectory fast-path (once per-segment rebuild is eliminated), these become irrelevant. If the rebuild is kept as-is, pre-allocating `Float32Array` of known size and using index writes instead of push would reduce GC pressure.

### 4.5 Low - Single Tension for Mixed Chains

```typescript
const tension = helixCount > n / 2 ? HELIX_SPLINE_TENSION : STANDARD_SPLINE_TENSION;
```

This picks one tension for the entire chain based on whether it is majority-helix. A chain with long coil loops and a single large helix will get the wrong tension for one of them. The fix is per-residue tension passed into the spline, or separate spline segments per SS run spliced at the join points - though this adds complexity.

---


