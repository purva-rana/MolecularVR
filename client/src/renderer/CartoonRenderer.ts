/**
 * CartoonRenderer.ts
 *
 * Builds cartoon/ribbon geometry from backbone Cα and O atom positions plus
 * per-residue secondary structure codes ('H' | 'E' | 'C').
 *
 * Pipeline per chain:
 *   1. Extract Cα and O positions grouped by chain, ordered by residue seq.
 *   2. Fit a Catmull-Rom spline through Cα positions.
 *   3. Compute a local frame (tangent, side, normal) at each spline point.
 *      - tangent: along the spline
 *      - side: interpolated Cα->O vector (ribbon width direction)
 *      - normal: cross(tangent, side)
 *   4. Assign a cross-section profile per spline point based on SS type,
 *      lerping across SS boundaries to avoid hard edges.
 *   5. Extrude a BufferGeometry by transforming profiles into world space.
 *   6. Build arrowhead caps at the C-terminal end of each beta-sheet strand.
 */

import * as THREE from "three";
import type { Atom } from "../molstar/molstarUtils";
import type { SecondaryStructureCode } from "../../../shared/types.js";

// -- Constants ------------------------------------------------------------------

/** Spline segments per residue - trades quality vs rebuild cost. */
const SEGMENTS_PER_RESIDUE = 6;

/** Blend zone in spline-point units when transitioning between SS types. */
const SS_BLEND_POINTS = 1;

// Cross-section dimensions (Å-scale, matched to MolStar/ChimeraX conventions)
const HELIX_WIDTH = 1.5;
const HELIX_HEIGHT = 0.3;
const HELIX_SIDES = 12;
const SHEET_WIDTH = 1.2;
const SHEET_HEIGHT = 0.2;
const COIL_RADIUS = 0.2;
const COIL_SIDES = 8;

// Arrow taper: last N spline points of each E-strand taper to arrowhead.
const ARROW_TAPER_POINTS = 3;

// -- Cross-section builders -----------------------------------------------------

function buildEllipseProfile(
  halfWidth: number,
  halfHeight: number,
  sides: number,
): THREE.Vector2[] {
  const points: THREE.Vector2[] = [];
  for (let i = 0; i < sides; i++) {
    const angle = (i / sides) * Math.PI * 2;
    points.push(
      new THREE.Vector2(
        Math.cos(angle) * halfWidth,
        Math.sin(angle) * halfHeight,
      ),
    );
  }
  return points;
}

function buildRectangleProfile(
  halfWidth: number,
  halfHeight: number,
): THREE.Vector2[] {
  return [
    new THREE.Vector2(-halfWidth, -halfHeight),
    new THREE.Vector2(halfWidth, -halfHeight),
    new THREE.Vector2(halfWidth, halfHeight),
    new THREE.Vector2(-halfWidth, halfHeight),
  ];
}

function buildCircleProfile(radius: number, sides: number): THREE.Vector2[] {
  return buildEllipseProfile(radius, radius, sides);
}

function getBaseProfile(ss: SecondaryStructureCode): THREE.Vector2[] {
  switch (ss) {
    case "H":
      return buildEllipseProfile(HELIX_WIDTH, HELIX_HEIGHT, HELIX_SIDES);
    case "E":
      return buildRectangleProfile(SHEET_WIDTH, SHEET_HEIGHT);
    case "C":
      return buildCircleProfile(COIL_RADIUS, COIL_SIDES);
  }
}

/**
 * All profiles must have the same vertex count for interpolation.
 * We unify to the coarsest common ring size by resampling.
 */
const UNIFIED_RING_SIZE = Math.max(HELIX_SIDES, COIL_SIDES, 4); // 12

function resampleProfile(
  profile: THREE.Vector2[],
  targetCount: number,
): THREE.Vector2[] {
  if (profile.length === targetCount) return profile;
  const result: THREE.Vector2[] = [];
  for (let i = 0; i < targetCount; i++) {
    const t = (i / targetCount) * profile.length;
    const indexA = Math.floor(t) % profile.length;
    const indexB = (indexA + 1) % profile.length;
    const frac = t - Math.floor(t);
    result.push(
      new THREE.Vector2(
        profile[indexA].x + (profile[indexB].x - profile[indexA].x) * frac,
        profile[indexA].y + (profile[indexB].y - profile[indexA].y) * frac,
      ),
    );
  }
  return result;
}

function lerpProfile(
  profileA: THREE.Vector2[],
  profileB: THREE.Vector2[],
  t: number,
): THREE.Vector2[] {
  return profileA.map(
    (v, i) =>
      new THREE.Vector2(
        v.x + (profileB[i].x - v.x) * t,
        v.y + (profileB[i].y - v.y) * t,
      ),
  );
}

// -- Local frame computation ------------------------------------------------------

interface LocalFrame {
  tangent: THREE.Vector3;
  side: THREE.Vector3;
  normal: THREE.Vector3;
}

/**
 * Build local frames along a spline given tangents and interpolated O-vectors.
 * Uses parallel-transport to avoid sudden flips.
 */
function buildLocalFrames(
  tangents: THREE.Vector3[],
  interpolatedSideVectors: THREE.Vector3[],
): LocalFrame[] {
  const frames: LocalFrame[] = [];

  for (let i = 0; i < tangents.length; i++) {
    const tangent = tangents[i].clone().normalize();
    // Project the side vector onto the plane perpendicular to tangent
    let side = interpolatedSideVectors[i].clone();
    side.addScaledVector(tangent, -side.dot(tangent));
    if (side.lengthSq() < 1e-10) {
      // Degenerate case - fall back to previous frame's side or a world axis
      const prev = frames[i - 1];
      side = prev ? prev.side.clone() : new THREE.Vector3(0, 1, 0);
    }
    side.normalize();

    const normal = new THREE.Vector3().crossVectors(tangent, side).normalize();

    frames.push({ tangent, side, normal });
  }

  // Smooth out any sudden flips in side direction using parallel transport
  for (let i = 1; i < frames.length; i++) {
    if (frames[i].side.dot(frames[i - 1].side) < 0) {
      frames[i].side.negate();
      frames[i].normal.negate();
    }
  }

  return frames;
}

// -- Geometry extrusion ------------------------------------------------------------

function extrudeRibbonGeometry(
  splinePoints: THREE.Vector3[],
  frames: LocalFrame[],
  profiles: THREE.Vector2[][],
): THREE.BufferGeometry {
  const ringSize = profiles[0].length;
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];

  // Build vertex rings
  for (let i = 0; i < splinePoints.length; i++) {
    const frame = frames[i];
    const profile = profiles[i];
    const center = splinePoints[i];

    for (let j = 0; j < ringSize; j++) {
      const p = profile[j];
      // Transform 2D profile point into world space using local frame
      const worldPos = center
        .clone()
        .addScaledVector(frame.side, p.x)
        .addScaledVector(frame.normal, p.y);

      positions.push(worldPos.x, worldPos.y, worldPos.z);
      // Normal points outward from center: side*p.x + normal*p.y
      const outward = frame.side
        .clone()
        .multiplyScalar(p.x)
        .addScaledVector(frame.normal, p.y)
        .normalize();
      normals.push(outward.x, outward.y, outward.z);
    }
  }

  // Stitch rings into quads
  for (let i = 0; i < splinePoints.length - 1; i++) {
    for (let j = 0; j < ringSize; j++) {
      const current = i * ringSize + j;
      const next = i * ringSize + ((j + 1) % ringSize);
      const currentNext = (i + 1) * ringSize + j;
      const nextNext = (i + 1) * ringSize + ((j + 1) % ringSize);
      indices.push(current, next, currentNext);
      indices.push(next, nextNext, currentNext);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setIndex(indices);
  return geometry;
}

/**
 * Build a flat arrowhead cap for the C-terminal end of a beta-sheet strand.
 * Tapers the rectangle cross-section to a point over the last ARROW_TAPER_POINTS.
 */
function buildArrowheadGeometry(
  splinePoints: THREE.Vector3[],
  frames: LocalFrame[],
  sheetProfile: THREE.Vector2[],
): THREE.BufferGeometry {
  const endIndex = splinePoints.length - 1;
  const startIndex = Math.max(0, endIndex - ARROW_TAPER_POINTS);
  const taperSegments = endIndex - startIndex;

  const taperPoints = splinePoints.slice(startIndex);
  const taperFrames = frames.slice(startIndex);

  const taperProfiles: THREE.Vector2[][] = taperPoints.map((_, i) => {
    const t = taperSegments > 0 ? i / taperSegments : 1;
    const widthScale = 1 - t * 0.95; // Never fully zero — avoids degenerate tip ring
    return sheetProfile.map(
      (v) => new THREE.Vector2(v.x * widthScale * 1.8, v.y * 0.5),
    );
  });

  const geometry = extrudeRibbonGeometry(
    taperPoints,
    taperFrames,
    taperProfiles,
  );

  // Add tip cap: fan triangles from center of last ring to each edge
  const lastCenter = taperPoints[taperPoints.length - 1];
  const tipCapPositions: number[] = [];
  const tipCapIndices: number[] = [];

  const ringSize = taperProfiles[0].length;
  const lastFrame = taperFrames[taperFrames.length - 1];
  const lastProfile = taperProfiles[taperProfiles.length - 1];

  // Center vertex
  tipCapPositions.push(lastCenter.x, lastCenter.y, lastCenter.z);

  for (let j = 0; j < ringSize; j++) {
    const p = lastProfile[j];
    const worldPos = lastCenter
      .clone()
      .addScaledVector(lastFrame.side, p.x)
      .addScaledVector(lastFrame.normal, p.y);
    tipCapPositions.push(worldPos.x, worldPos.y, worldPos.z);
  }

  for (let j = 0; j < ringSize; j++) {
    const a = 0;
    const b = j + 1;
    const c = ((j + 1) % ringSize) + 1;
    tipCapIndices.push(a, b, c);
  }

  const capGeo = new THREE.BufferGeometry();
  capGeo.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(tipCapPositions, 3),
  );
  capGeo.setIndex(tipCapIndices);
  capGeo.computeVertexNormals();

  // Merge extruded taper + cap into a single geometry
  const merged = mergeGeometries([geometry, capGeo]);
  return merged;
}

/** Minimal geometry merge (avoids importing BufferGeometryUtils). */
function mergeGeometries(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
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
    const colorAttr = geo.getAttribute("color") as THREE.BufferAttribute | undefined;
    const indexAttr = geo.getIndex();

    for (let i = 0; i < posAttr.count; i++) {
      positions.push(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i));
      if (normAttr) {
        normals.push(normAttr.getX(i), normAttr.getY(i), normAttr.getZ(i));
      } else {
        normals.push(0, 1, 0);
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
  merged.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  merged.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  merged.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));  
  merged.setIndex(indices);
  return merged;
}

// -- Residue grouping -------------------------------------------------------------

interface ResidueSummary {
  chainId: string;
  seq: number;
  caPos: THREE.Vector3;
  oPos: THREE.Vector3 | null;
  ssCode: SecondaryStructureCode;
}

/**
 * Build ResidueSummary list from raw atoms + SS assignment.
 *
 * ssPerResidue is indexed by residue order within the protein selection,
 * not by residueSeq directly — DSSP assigns SS to residues in order.
 * We sort protein residues by (chainId, residueSeq) and zip with ssPerResidue.
 */
function buildResidueSummaries(
  atoms: Atom[],
  ssPerResidue: SecondaryStructureCode[],
): ResidueSummary[] {
  // Group atoms by (chainId, residueSeq)
  const residueMap = new Map<
    string,
    {
      caPos: THREE.Vector3 | null;
      oPos: THREE.Vector3 | null;
      chainId: string;
      seq: number;
    }
  >();

  for (const atom of atoms) {
    // Only backbone atoms — skip non-protein atoms (those without CA typically)
    if (atom.atomName !== "CA" && atom.atomName !== "O") continue;

    const key = `${atom.chainId}:${atom.residueSeq}`;
    if (!residueMap.has(key)) {
      residueMap.set(key, {
        caPos: null,
        oPos: null,
        chainId: atom.chainId,
        seq: atom.residueSeq,
      });
    }
    const entry = residueMap.get(key)!;

    if (atom.atomName === "CA") {
      entry.caPos = new THREE.Vector3(atom.x, atom.y, atom.z);
    } else if (atom.atomName === "O") {
      entry.oPos = new THREE.Vector3(atom.x, atom.y, atom.z);
    }
  }

  // Sort residues by chainId then residueSeq
  const sorted = Array.from(residueMap.values())
    .filter((r) => r.caPos !== null)
    .sort((a, b) => a.chainId.localeCompare(b.chainId) || a.seq - b.seq);

  // Zip with ssPerResidue (same ordering used by DSSP)
  return sorted.map((r, i) => ({
    chainId: r.chainId,
    seq: r.seq,
    caPos: r.caPos!,
    oPos: r.oPos,
    ssCode: ssPerResidue[i] ?? "C",
  }));
}

// -- Public class ------------------------------------------------------------------

export class CartoonRenderer {
  public mesh: THREE.Mesh;

  private ssPerResidue: SecondaryStructureCode[];
  private atoms: Atom[];

  constructor(atoms: Atom[], ssPerResidue: SecondaryStructureCode[]) {
    this.atoms = atoms;
    this.ssPerResidue = ssPerResidue;

    const geometry = this.buildGeometry(atoms);
    const material = new THREE.MeshStandardMaterial({
      roughness: 0.6,
      metalness: 0.0,
      side: THREE.DoubleSide,
      vertexColors: true,
    });
    this.mesh = new THREE.Mesh(geometry, material);
  }

  private buildGeometry(atoms: Atom[]): THREE.BufferGeometry {
    const residues = buildResidueSummaries(atoms, this.ssPerResidue);

    if (residues.length < 3) {
      // Not enough residues to build a spline — return empty geometry
      return new THREE.BufferGeometry();
    }

    // Group residues by chain
    const chainMap = new Map<string, ResidueSummary[]>();
    for (const r of residues) {
      if (!chainMap.has(r.chainId)) chainMap.set(r.chainId, []);
      chainMap.get(r.chainId)!.push(r);
    }

    const chainGeometries: THREE.BufferGeometry[] = [];

    for (const [, chainResidues] of chainMap) {
      if (chainResidues.length < 3) continue;
      const geo = this.buildChainGeometry(chainResidues);
      if (geo) chainGeometries.push(geo);
    }

    if (chainGeometries.length === 0) return new THREE.BufferGeometry();

    const merged = mergeGeometries(chainGeometries);
    // merged.computeVertexNormals();

    this.assignVertexColors(merged, residues, residues.length * SEGMENTS_PER_RESIDUE);

    return merged;
  }

  private buildChainGeometry(
    residues: ResidueSummary[],
  ): THREE.BufferGeometry | null {
    const caPositions = residues.map((r) => r.caPos);
    const n = residues.length;
    const totalSegments = n * SEGMENTS_PER_RESIDUE;

    // Spline through Cα positions
    const curve = new THREE.CatmullRomCurve3(
      caPositions,
      false,
      "catmullrom",
      0.5,
    );
    const splinePoints = curve.getPoints(totalSegments);
    const splineTangents = Array.from({ length: totalSegments + 1 }, (_, i) =>
      curve.getTangent(i / totalSegments),
    );

    // Build interpolated side vectors from Cα→O at each spline point
    // Map each spline point to the nearest residue to get an O atom side vector
    const sideVectors: THREE.Vector3[] = splinePoints.map((_, si) => {
      const t = si / totalSegments;
      const floatIndex = t * (n - 1);
      const indexA = Math.min(Math.floor(floatIndex), n - 2);
      const indexB = indexA + 1;
      const frac = floatIndex - indexA;

      const resA = residues[indexA];
      const resB = residues[indexB];

      // Fallback: use world Y if no O atom (e.g. terminal residue)

      const sideA = resA.oPos
        ? new THREE.Vector3().subVectors(resA.oPos, resA.caPos).normalize()
        : new THREE.Vector3(0, 1, 0);
      const sideB = resB.oPos
        ? new THREE.Vector3().subVectors(resB.oPos, resB.caPos).normalize()
        : new THREE.Vector3(0, 1, 0);

      return sideA.lerp(sideB, frac).normalize();

    });

    const frames = buildLocalFrames(splineTangents, sideVectors);

    // Build per-spline-point profiles with SS-boundary blending
    const profiles: THREE.Vector2[][] = this.buildBlendedProfiles(
      residues,
      totalSegments,
    );

    // Collect arrowhead ranges (C-terminal end of each E-strand)
    const arrowheadRanges = this.findSheetStrandEnds(residues, totalSegments);

    // Main ribbon geometry (excluding taper zones)
    const mainGeos: THREE.BufferGeometry[] = [];
    let segmentStart = 0;

    for (const arrowRange of arrowheadRanges) {
      // Geometry before the arrow taper
      if (arrowRange.startPoint > segmentStart + 1) {
        const slicedPoints = splinePoints.slice(
          segmentStart,
          arrowRange.startPoint + 1,
        );
        const slicedFrames = frames.slice(
          segmentStart,
          arrowRange.startPoint + 1,
        );
        const slicedProfiles = profiles.slice(
          segmentStart,
          arrowRange.startPoint + 1,
        );
        mainGeos.push(
          extrudeRibbonGeometry(slicedPoints, slicedFrames, slicedProfiles),
        );
      }

      // Arrowhead taper geometry
      const arrowPoints = splinePoints.slice(
        arrowRange.startPoint,
        arrowRange.endPoint + 1,
      );
      const arrowFrames = frames.slice(
        arrowRange.startPoint,
        arrowRange.endPoint + 1,
      );
      const sheetBaseProfile = resampleProfile(
        getBaseProfile("E"),
        UNIFIED_RING_SIZE,
      );
      mainGeos.push(
        buildArrowheadGeometry(arrowPoints, arrowFrames, sheetBaseProfile),
      );

      segmentStart = arrowRange.endPoint + 1;
    }

    // Remaining geometry after last arrowhead (or all of it if no sheets)
    if (segmentStart < splinePoints.length - 1) {
      const slicedPoints = splinePoints.slice(segmentStart);
      const slicedFrames = frames.slice(segmentStart);
      const slicedProfiles = profiles.slice(segmentStart);
      mainGeos.push(
        extrudeRibbonGeometry(slicedPoints, slicedFrames, slicedProfiles),
      );
    }

    if (mainGeos.length === 0) return null;

    const chainGeo = mergeGeometries(mainGeos);
    chainGeo.computeVertexNormals();  
    // this.assignVertexColors(chainGeo, residues, totalSegments);
    return chainGeo;
  }

  /**
   * Build per-spline-point profiles with linear blending across SS transitions.
   * Every profile is resampled to UNIFIED_RING_SIZE for consistent vertex count.
   */
  private buildBlendedProfiles(
    residues: ResidueSummary[],
    totalSegments: number,
  ): THREE.Vector2[][] {
    const n = residues.length;
    const profiles: THREE.Vector2[][] = [];

    const helixProfile = resampleProfile(
      getBaseProfile("H"),
      UNIFIED_RING_SIZE,
    );
    const sheetProfile = resampleProfile(
      getBaseProfile("E"),
      UNIFIED_RING_SIZE,
    );
    const coilProfile = resampleProfile(getBaseProfile("C"), UNIFIED_RING_SIZE);

    const profileForSS = (ss: SecondaryStructureCode) => {
      switch (ss) {
        case "H":
          return helixProfile;
        case "E":
          return sheetProfile;
        case "C":
          return coilProfile;
      }
    };

    for (let si = 0; si <= totalSegments; si++) {
      const t = si / totalSegments;
      const residueIndex = Math.min(Math.floor(t * n), n - 1);

      const currentSS = residues[residueIndex].ssCode;
      const currentProfile = profileForSS(currentSS);

      // Check if we're near an SS boundary — blend to next/prev SS type
      const localT = t * n - Math.floor(t * n);
      const prevResidueIndex = Math.max(0, residueIndex - 1);
      const nextResidueIndex = Math.min(n - 1, residueIndex + 1);

      const prevSS = residues[prevResidueIndex].ssCode;
      const nextSS = residues[nextResidueIndex].ssCode;

      let blendedProfile = currentProfile;

      const blendFraction = SS_BLEND_POINTS / SEGMENTS_PER_RESIDUE;

      if (prevSS !== currentSS && localT < blendFraction) {
        const blendT = localT / blendFraction;
        blendedProfile = lerpProfile(
          profileForSS(prevSS),
          currentProfile,
          blendT,
        );
      } else if (nextSS !== currentSS && localT > 1 - blendFraction) {
        const blendT = (localT - (1 - blendFraction)) / blendFraction;
        blendedProfile = lerpProfile(
          currentProfile,
          profileForSS(nextSS),
          blendT,
        );
      }

      profiles.push(blendedProfile);
    }

    return profiles;
  }

  /** Find the C-terminal end ranges of each beta-sheet strand for arrowheads. */
  private findSheetStrandEnds(
    residues: ResidueSummary[],
    totalSegments: number,
  ): Array<{ startPoint: number; endPoint: number }> {
    const ranges: Array<{ startPoint: number; endPoint: number }> = [];
    const n = residues.length;

    let inStrand = false;
    let strandEnd = -1;

    for (let i = 0; i < n; i++) {
      const isSheet = residues[i].ssCode === "E";
      const nextIsSheet = i + 1 < n && residues[i + 1].ssCode === "E";

      if (isSheet && !nextIsSheet) {
        // End of a strand
        strandEnd = i;
        inStrand = false;
      } else if (isSheet) {
        inStrand = true;
      }

      if (strandEnd === i) {
        // Convert residue index to spline point index
        const endSplinePoint = Math.min(
          Math.round((strandEnd / n) * totalSegments),
          totalSegments,
        );
        const startSplinePoint = Math.max(
          0,
          endSplinePoint - ARROW_TAPER_POINTS,
        );
        ranges.push({ startPoint: startSplinePoint, endPoint: endSplinePoint });
        strandEnd = -1;
      }
    }

    return ranges;
  }

  /** Assign per-vertex colors based on secondary structure type. */
  private assignVertexColors(
    geometry: THREE.BufferGeometry,
    residues: ResidueSummary[],
    totalSegments: number,
  ): void {
    const posAttr = geometry.getAttribute("position") as THREE.BufferAttribute;
    if (!posAttr) return;

    // Color scheme: helix = salmon, sheet = yellow-green, coil = light grey
    const SS_COLORS: Record<SecondaryStructureCode, THREE.Color> = {
      H: new THREE.Color(0xff6b6b),
      E: new THREE.Color(0x90d85c),
      C: new THREE.Color(0xd0d0d0),
    };

    const n = residues.length;
    const ringSize = UNIFIED_RING_SIZE;
    const colors: number[] = [];

    // Each spline-point ring contributes ringSize vertices
    const totalRings = Math.ceil(posAttr.count / ringSize);

    for (let ring = 0; ring < totalRings; ring++) {
      const t = ring / Math.max(1, totalRings - 1);
      const residueIndex = Math.min(Math.floor(t * n), n - 1);
      const color = SS_COLORS[residues[residueIndex]?.ssCode ?? "C"];

      for (let j = 0; j < ringSize; j++) {
        colors.push(color.r, color.g, color.b);
      }
    }

    // Trim or pad to match actual vertex count
    while (colors.length < posAttr.count * 3) colors.push(0.8, 0.8, 0.8);

    geometry.setAttribute(
      "color",
      new THREE.Float32BufferAttribute(colors.slice(0, posAttr.count * 3), 3),
    );
  }

  /**
   * Update atom positions from a trajectory frame and rebuild geometry.
   * Only Cα and O positions are used — this is cheap compared to full rebuild.
   */
  updatePositions(
    frameCoordinates: Float32Array,
    centroid: THREE.Vector3,
  ): void {
    // Patch atom positions from frame coordinates (flat x,y,z)
    const updatedAtoms = this.atoms.map((atom, i) => ({
      ...atom,
      x: frameCoordinates[i * 3] - centroid.x,
      y: frameCoordinates[i * 3 + 1] - centroid.y,
      z: frameCoordinates[i * 3 + 2] - centroid.z,
    }));

    const newGeometry = this.buildGeometry(updatedAtoms);
    this.mesh.geometry.dispose();
    this.mesh.geometry = newGeometry;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
