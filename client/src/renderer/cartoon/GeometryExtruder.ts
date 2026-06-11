/**
 * cartoon/GeometryExtruder.ts
 *
 * Ring extrusion, arrowhead construction, end-caps, geometry merging.
 *
 * ARROW BUG FIX
 * The previous findArrowheadRanges loop used:
 *   if (!isSheet || nextIsSheet) continue;
 * This fires correctly for simple E→C transitions but misses strands that
 * are adjacent to other strands with a gap — it only ran once per contiguous
 * E run. The new implementation first collects all contiguous E-strand runs,
 * then emits exactly one arrowhead per run at its C-terminal end.
 *
 * COLOUR
 * All geometry-building functions accept an optional THREE.Color stamped as
 * a flat per-vertex "color" attribute, so colours are correct before merging.
 */

import * as THREE from "three";
import type { LocalFrame, Profile, ArrowRange, ResidueSummary } from "./types";
import { ARROW_TAPER_RESIDUES } from "./types";
import { ARROW_BASE_PROFILE } from "./ProfileBuilder";

// -- Ring extrusion ---------------------------------------------------------------------------

/**
 * Extrude a ribbon by transforming each 2D profile ring into 3D world space
 * then stitching adjacent rings into quads (two triangles each).
 *
 * @param splinePoints  Centre positions along the spline.
 * @param frames        Local coordinate frame at each spline point.
 * @param profiles      2D cross-section profile at each spline point.
 *                      All profiles must have the same vertex count.
 * @param colors        One THREE.Color per spline point. Allows a single
 *                      extrudeRibbon call to span SS boundaries without
 *                      cutting the mesh — eliminating transition kinks.
 */
export function extrudeRibbon(
  splinePoints: THREE.Vector3[],
  frames: LocalFrame[],
  profiles: Profile[],
  colors: THREE.Color[],
): THREE.BufferGeometry {
  const ringSize = profiles[0].length;
  const pointCount = splinePoints.length;
  const positions: number[] = [];
  const normals: number[] = [];
  const vertexColors: number[] = [];
  const indices: number[] = [];

  // -- Build one vertex ring per spline point ------------------------------------------------
  for (let i = 0; i < pointCount; i++) {
    const { side, normal } = frames[i];
    const profile = profiles[i];
    const center = splinePoints[i];
    const c = colors[i] ?? new THREE.Color(1, 1, 1);

    for (let j = 0; j < ringSize; j++) {
      const p = profile[j];

      // Transform 2D profile point (p.x along side, p.y along normal) to 3D
      const wx = center.x + side.x * p.x + normal.x * p.y;
      const wy = center.y + side.y * p.x + normal.y * p.y;
      const wz = center.z + side.z * p.x + normal.z * p.y;
      positions.push(wx, wy, wz);

      // Outward normal in the ribbon's plane: side*p.x + normal*p.y, normalised
      const nx = side.x * p.x + normal.x * p.y;
      const ny = side.y * p.x + normal.y * p.y;
      const nz = side.z * p.x + normal.z * p.y;
      const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      normals.push(nx / len, ny / len, nz / len);
      vertexColors.push(c.r, c.g, c.b);
    }
  }

  // -- Stitch adjacent rings into quads (2 triangles per quad) ------------------
  for (let i = 0; i < pointCount - 1; i++) {
    for (let j = 0; j < ringSize; j++) {
      const a = i * ringSize + j;
      const b = i * ringSize + ((j + 1) % ringSize);
      const c = (i + 1) * ringSize + j;
      const d = (i + 1) * ringSize + ((j + 1) % ringSize);
      indices.push(a, b, c, b, d, c);
    }
  }

  return _makeGeo(positions, normals, vertexColors, indices);
}

// -- Flat end-cap ---------------------------------------------------------------

/**
 * Build a flat fan cap for one end of the ribbon (used at chain termini
 * and at the arrowhead tip).
 *
 * @param center  Center point of the cap ring.
 * @param frame   Local frame at that point.
 * @param profile The profile ring to cap.
 * @param color   Optional flat colour stamped onto every vertex. Pass THREE.Color
 */
export function buildEndCap(
  center: THREE.Vector3,
  frame: LocalFrame,
  profile: Profile,
  color?: THREE.Color,
): THREE.BufferGeometry {
  const { side, normal, tangent } = frame;
  const ringSize = profile.length;
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  positions.push(center.x, center.y, center.z);
  normals.push(tangent.x, tangent.y, tangent.z);
  colors.push(color?.r ?? 1, color?.g ?? 1, color?.b ?? 1);

  for (let j = 0; j < ringSize; j++) {
    const p = profile[j];
    positions.push(
      center.x + side.x * p.x + normal.x * p.y,
      center.y + side.y * p.x + normal.y * p.y,
      center.z + side.z * p.x + normal.z * p.y,
    );
    normals.push(tangent.x, tangent.y, tangent.z);
    colors.push(color?.r ?? 1, color?.g ?? 1, color?.b ?? 1);
  }

  for (let j = 0; j < ringSize; j++) {
    indices.push(0, j + 1, ((j + 1) % ringSize) + 1);
  }

  return _makeGeo(positions, normals, colors, indices);
}

// -- Arrowhead taper ---------------------------------------------------------------

/**
 * Build the arrowhead geometry for the C-terminal end of one beta-strand.
 *
 * The arrow base uses ARROW_BASE_PROFILE (ARROW_SCALE × sheet width).
 * Width tapers to near-zero at the tip; height stays constant (flat arrowhead).
 * A flat fan cap is added at the tip.
 *
 * @param splinePoints  ALL spline points of the chain.
 * @param frames        ALL frames of the chain.
 * @param range         Which spline points constitute this arrowhead taper.
 * @param color  Sheet colour, passed through so vertices are correctly coloured.
 */
export function buildArrowheadGeometry(
  splinePoints: THREE.Vector3[],
  frames: LocalFrame[],
  range: ArrowRange,
  color?: THREE.Color,
): THREE.BufferGeometry {
  const { startPoint, endPoint } = range;
  const taperPoints = splinePoints.slice(startPoint, endPoint + 1);
  const taperFrames  = frames.slice(startPoint, endPoint + 1);
  const taperCount   = taperPoints.length;

  const taperProfiles = taperPoints.map((_, i) => {
    const t = taperCount > 1 ? i / (taperCount - 1) : 1;
    // Width tapers from 1 → ~0; height stays at 1 (flat arrowhead, not a spike)
    const widthScale = Math.max(0.03, 1 - t);
    return ARROW_BASE_PROFILE.map(
      (v) => new THREE.Vector2(v.x * widthScale, v.y),
    );
  });

  const flatColor = color ?? new THREE.Color(1, 1, 1);
  const taperColors = taperPoints.map(() => flatColor);

  return mergeGeometries([
    buildEndCap(taperPoints[0], taperFrames[0], taperProfiles[0], color),
    extrudeRibbon(taperPoints, taperFrames, taperProfiles, taperColors),
    buildEndCap(
      taperPoints[taperCount - 1],
      taperFrames[taperCount - 1],
      taperProfiles[taperCount - 1],
      color,
    ),
  ]);
}

// -- Arrow range finder ---------------------------------------------------------------

/**
 * Find one arrowhead range per contiguous beta-strand run.
 *
 * Algorithm:
 *  1. Walk residues, collecting contiguous E-runs as [start, end] residue indices.
 *  2. For each run, the arrowhead occupies the last ARROW_TAPER_RESIDUES
 *     residues of that run, translated to spline-point indices.
 *
 * This correctly handles multiple separate strands in one chain.
 */
export function findArrowheadRanges(
  residues: ResidueSummary[],
  totalSegments: number,
): ArrowRange[] {
  const n = residues.length;
  const ranges: ArrowRange[] = [];

  let strandStart = -1;

  for (let i = 0; i <= n; i++) {
    const isSheet = i < n && residues[i].SecondaryStructureCode === "E";

    if (isSheet && strandStart === -1) {
      strandStart = i; // start of a new strand run
    } else if (!isSheet && strandStart !== -1) {
      // End of a strand run — residues [strandStart, i-1] are all E
      const strandEnd = i - 1;

      // Arrow spans the last ARROW_TAPER_RESIDUES residues of the strand
      const taperStart = Math.max(
        strandStart,
        strandEnd - ARROW_TAPER_RESIDUES + 1,
      );

      // Convert residue indices to spline-point indices.
      // strandEnd is the last E residue (0-based). Its final spline point is
      // at (strandEnd + 1) / n * totalSegments — i.e. the boundary between
      // strandEnd and strandEnd+1. Using exactly that value (not +1 overshoot)
      // keeps the arrowhead tip flush with the strand boundary so the post-arrow
      // ribbon can pick up at endPoint+1 with no gap.
      const splineEnd = Math.min(
        Math.round(((strandEnd + 1) / n) * totalSegments) - 1,
        totalSegments - 1,
      );
      const splineStart = Math.max(
        0,
        Math.round((taperStart / n) * totalSegments),
      );

      if (splineEnd > splineStart) {
        ranges.push({ startPoint: splineStart, endPoint: splineEnd });
      }

      strandStart = -1;
    }
  }

  return ranges;
}

// -- Geometry merge utility ---------------------------------------------------------------

/**
 * Merge an array of BufferGeometries into one.
 * Handles position, normal, and color attributes.
 * Does NOT call computeVertexNormals - caller should do so after merging
 * if smooth normals are wanted.
 */
export function mergeGeometries(
  geos: THREE.BufferGeometry[],
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  let vertexOffset = 0;

  for (const geo of geos) {
    const posAttr = geo.getAttribute("position") as THREE.BufferAttribute;
    const normAttr = geo.getAttribute("normal") as
      | THREE.BufferAttribute
      | undefined;
    const colorAttr = geo.getAttribute("color") as
      | THREE.BufferAttribute
      | undefined;
    const indexAttr = geo.getIndex();

    for (let i = 0; i < posAttr.count; i++) {
      positions.push(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i));
      normals.push(
        normAttr ? normAttr.getX(i) : 0,
        normAttr ? normAttr.getY(i) : 1,
        normAttr ? normAttr.getZ(i) : 0,
      );
      colors.push(
        colorAttr ? colorAttr.getX(i) : 1,
        colorAttr ? colorAttr.getY(i) : 1,
        colorAttr ? colorAttr.getZ(i) : 1,
      );
    }

    if (indexAttr) {
      for (let i = 0; i < indexAttr.count; i++) {
        indices.push(indexAttr.getX(i) + vertexOffset);
      }
    }

    vertexOffset += posAttr.count;
  }

  return _makeGeo(positions, normals, colors, indices);
}

function _makeGeo(
  positions: number[],
  normals: number[],
  colors: number[],
  indices: number[],
): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  return geo;
}