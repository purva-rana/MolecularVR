/**
 * cartoon/GeometryExtruder.ts
 *
 * Converts spline points + local frames + per-point profiles into
 * THREE.BufferGeometry via ring extrusion.
 *
 * Also builds the beta-sheet arrowhead geometry: the last ARROW_TAPER_RESIDUES
 * of each E-strand widen to ARROW_BASE_SCALE × sheet width then taper to a
 * point, giving the familiar flat arrowhead found in all canonical viewers.
 *
 * Separation of concerns:
 *  - This module only knows about geometry — it takes already-computed spline
 *    data and profiles and stitches them into triangles.
 *  - It does not know about SS types, chains, or atoms.
 */

import * as THREE from "three";
import type { LocalFrame, Profile, ArrowRange, ResidueSummary } from "../../shared/types";
import { ARROW_TAPER_RESIDUES, SEGMENTS_PER_RESIDUE, ARROW_HEIGHT_FACTOR } from "../../shared/types";
import { ARROW_BASE_PROFILE as ArrowBaseProfile } from "./ProfileBuilder";

// -- Ring extrusion ---------------------------------------------------------------------------

/**
 * Extrude a ribbon by transforming each 2D profile ring into 3D world space
 * using the local frame at that spline point, then stitching adjacent rings
 * into quads (two triangles each).
 *
 * @param splinePoints  Centre positions along the spline.
 * @param frames        Local coordinate frame at each spline point.
 * @param profiles      2D cross-section profile at each spline point.
 *                      All profiles must have the same vertex count.
 */
export function extrudeRibbon(
  splinePoints: THREE.Vector3[],
  frames: LocalFrame[],
  profiles: Profile[],
): THREE.BufferGeometry {
  const ringSize = profiles[0].length;
  const pointCount = splinePoints.length;

  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];

  // -- Build one vertex ring per spline point ------------------------------------------------
  for (let i = 0; i < pointCount; i++) {
    const { side, normal } = frames[i];
    const profile = profiles[i];
    const center = splinePoints[i];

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

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("normal",   new THREE.Float32BufferAttribute(normals, 3));
  geo.setIndex(indices);
  return geo;
}

// -- Flat end-cap ---------------------------------------------------------------

/**
 * Build a flat fan cap for one end of the ribbon (used at chain termini
 * and at the arrowhead tip).
 *
 * @param center  Center point of the cap ring.
 * @param frame   Local frame at that point.
 * @param profile The profile ring to cap.
 */
export function buildEndCap(
  center: THREE.Vector3,
  frame: LocalFrame,
  profile: Profile,
): THREE.BufferGeometry {
  const { side, normal, tangent } = frame;
  const ringSize = profile.length;

  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];

  // Vertex 0: center of cap
  positions.push(center.x, center.y, center.z);
  normals.push(tangent.x, tangent.y, tangent.z);

  // Ring vertices
  for (let j = 0; j < ringSize; j++) {
    const p = profile[j];
    positions.push(
      center.x + side.x * p.x + normal.x * p.y,
      center.y + side.y * p.x + normal.y * p.y,
      center.z + side.z * p.x + normal.z * p.y,
    );
    normals.push(tangent.x, tangent.y, tangent.z);
  }

  // Fan triangles: center → ring[j] → ring[j+1]
  for (let j = 0; j < ringSize; j++) {
    indices.push(0, j + 1, ((j + 1) % ringSize) + 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("normal",   new THREE.Float32BufferAttribute(normals, 3));
  geo.setIndex(indices);
  return geo;
}

// -- Arrowhead taper ---------------------------------------------------------------

/**
 * Build the arrowhead taper geometry for one beta-strand's C-terminal end.
 *
 * The profile widens to ARROW_BASE_SCALE at the start of the taper zone
 * (already baked into the profile list from ProfileBuilder), then tapers
 * from the arrowhead base down to nearly zero at the tip point.
 *
 * @param splinePoints  ALL spline points of the chain.
 * @param frames        ALL frames of the chain.
 * @param range         Which spline points constitute this arrowhead taper.
 */
export function buildArrowheadGeometry(
  splinePoints: THREE.Vector3[],
  frames: LocalFrame[],
  range: ArrowRange,
): THREE.BufferGeometry {
  const { startPoint, endPoint } = range;
  const taperPoints = splinePoints.slice(startPoint, endPoint + 1);
  const taperFrames  = frames.slice(startPoint, endPoint + 1);
  const taperCount   = taperPoints.length;

  // Build tapering profiles: width goes from ARROW_BASE_SCALE → ~0
  const taperProfiles: Profile[] = taperPoints.map((_, i) => {
    const t = taperCount > 1 ? i / (taperCount - 1) : 1;
    // Taper width to near-zero; scale height by ARROW_HEIGHT_FACTOR at base (MolStar arrowFactor=1.5)
    const widthScale = 1 - t * 0.97;
    const heightScale = (1 - t) * ARROW_HEIGHT_FACTOR + t * 0.03; // flares at base, narrows at tip
    return ArrowBaseProfile.map(
      (v) => new THREE.Vector2(v.x * widthScale, v.y * heightScale),
    );
  });

  const shaftGeo = extrudeRibbon(taperPoints, taperFrames, taperProfiles);

  // Tip cap — a flat fan at the very last point
  const tipCapGeo = buildEndCap(
    taperPoints[taperCount - 1],
    taperFrames[taperCount - 1],
    taperProfiles[taperCount - 1],
  );

  return mergeGeometries([shaftGeo, tipCapGeo]);
}

// -- Arrow range finder ---------------------------------------------------------------

/**
 * Identify the spline-point ranges for each beta-strand's arrowhead taper.
 *
 * Each contiguous run of "E" residues that ends (followed by non-E or chain end)
 * gets an arrowhead over its last ARROW_TAPER_RESIDUES residues.
 *
 * Returns an array sorted by startPoint so the main ribbon splitter can process
 * them left-to-right.
 */
export function findArrowheadRanges(
  residues: ResidueSummary[],
  totalSegments: number,
): ArrowRange[] {
  const ranges: ArrowRange[] = [];
  const n = residues.length;

  for (let i = 0; i < n; i++) {
    const isSheet = residues[i].SecondaryStructureCode === "E";
    const nextIsSheet = i + 1 < n && residues[i + 1].SecondaryStructureCode === "E";

    if (isSheet && !nextIsSheet) {
      // This is the C-terminal residue of a strand
      const endSplinePoint = Math.min(
        Math.round(((i + 1) / n) * totalSegments),
        totalSegments,
      );
      // Taper starts ARROW_TAPER_RESIDUES before the end
      const taperResidues = Math.min(ARROW_TAPER_RESIDUES, i + 1);
      const startSplinePoint = Math.max(
        0,
        endSplinePoint - taperResidues * SEGMENTS_PER_RESIDUE,
      );

      ranges.push({ startPoint: startSplinePoint, endPoint: endSplinePoint });
    }
  }

  return ranges;
}

// -- Geometry merge utility ---------------------------------------------------------------

/**
 * Merge multiple BufferGeometries into one.
 * Handles position, normal, and optional color attributes.
 * Avoids importing BufferGeometryUtils to keep the dependency surface small.
 */
export function mergeGeometries(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  let vertexOffset = 0;
  let hasColors = false;

  for (const geo of geos) {
    const posAttr   = geo.getAttribute("position") as THREE.BufferAttribute;
    const normAttr  = geo.getAttribute("normal")   as THREE.BufferAttribute | undefined;
    const colorAttr = geo.getAttribute("color")    as THREE.BufferAttribute | undefined;
    const indexAttr = geo.getIndex();

    if (colorAttr) hasColors = true;

    for (let i = 0; i < posAttr.count; i++) {
      positions.push(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i));
      if (normAttr) {
        normals.push(normAttr.getX(i), normAttr.getY(i), normAttr.getZ(i));
      } else {
        normals.push(0, 1, 0); // placeholder — computeVertexNormals will fix
      }
      if (colorAttr) {
        colors.push(colorAttr.getX(i), colorAttr.getY(i), colorAttr.getZ(i));
      } else {
        colors.push(1, 1, 1);
      }
    }

    if (indexAttr) {
      for (let i = 0; i < indexAttr.count; i++) {
        indices.push(indexAttr.getX(i) + vertexOffset);
      }
    }

    vertexOffset += posAttr.count;
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute("normal",   new THREE.Float32BufferAttribute(normals, 3));
  if (hasColors) {
    merged.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  }
  merged.setIndex(indices);
  return merged;
}