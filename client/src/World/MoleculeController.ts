import * as THREE from "three";
import { MolstarParser } from "../molstar/molstarParser";
import { computeCentroid } from "../utils/computeCentroid";
import { AtomRenderer } from "../renderer/AtomRenderer";
import { BondRenderer } from "../renderer/BondRenderer";
import { CartoonRenderer } from "../renderer/cartoon/CartoonRenderer";
import type { Atom, Bond } from "../molstar/molstarUtils";
import { TrajectoryPlayer } from "./TrajectoryPlayer";
import type { TrajectoryFrame } from "./TrajectoryPlayer";
import { atomsToFloat32 } from "../molstar/molstarUtils";
import {
  CPK_COLORS,
  ELEMENT_COLORS,
  ELEMENT_RADII,
} from "../utils/elementProperties";
const VISUAL_SCALE_FACTOR = 1.5; // must match AtomRenderer's VISUAL_SCALE
import type {
  SecondaryStructureCode,
  TrajectoryDataResponse,
} from "../shared/types.js";

export type RepresentationMode = "spacefill" | "ball-stick" | "cartoon";

// ── Molecular subset classification ──────────────────────────────────────────
// Base component types — each also gets a paired hydrogen layer (e.g. 'protein_h')
export type SubsetLayer =
  | "protein"
  | "dna"
  | "rna"
  | "ligand"
  | "water"
  | "ion"
  | "lipid"
  | "solvent" // catch-all for unclassified solvents
  | "other" // any remaining heavy atoms
  | "protein_h"
  | "dna_h"
  | "rna_h"
  | "ligand_h"
  | "water_h"
  | "ion_h"
  | "lipid_h"
  | "solvent_h"
  | "other_h";

// Polymer layers that the cartoon mesh represents — visible by default in cartoon mode
export const CARTOON_POLYMER_LAYERS = new Set<SubsetLayer>([
  "protein",
  "dna",
  "rna",
]);

const WATER_RESIDUES = new Set([
  "HOH",
  "WAT",
  "SOL",
  "TIP3",
  "TIP4",
  "TIP5",
  "SPC",
  "SPCE",
  "H2O",
  "OH2",
]);
const ION_RESIDUES = new Set([
  "NA",
  "CL",
  "K",
  "MG",
  "CA",
  "ZN",
  "FE",
  "MN",
  "CU",
  "NI",
  "CO",
  "NA+",
  "CL-",
  "K+",
  "MG2+",
  "CA2+",
  "ZN2+",
  "FE2+",
  "FE3+",
  "LI",
  "RB",
  "CS",
  "SR",
  "BA",
  "AL",
  "F",
  "BR",
  "I",
]);
const LIPID_RESIDUES = new Set([
  "POPC",
  "POPE",
  "DPPC",
  "DOPC",
  "DPPE",
  "DMPC",
  "CHOL",
  "CHL1",
  "POPS",
  "DOPS",
  "POPA",
  "DOPA",
  "POPG",
  "DOPG",
  "DLPC",
  "DSPC",
  "PGPC",
  "LYPC",
  "PAP",
  "PIP",
  "PIP2",
  "PIP3",
  "SM",
  "GM1",
  "PLPC",
  "SOPC",
  "SAPC",
  "SDPC",
  "PUPE",
]);
const AMINO_ACIDS = new Set([
  "ALA",
  "ARG",
  "ASN",
  "ASP",
  "CYS",
  "GLN",
  "GLU",
  "GLY",
  "HIS",
  "ILE",
  "LEU",
  "LYS",
  "MET",
  "PHE",
  "PRO",
  "SER",
  "THR",
  "TRP",
  "TYR",
  "VAL",
  "MSE",
  "SEC",
  "PYL",
  "HID",
  "HIE",
  "HIP",
  "CYX",
  "GLUP",
  "ASPP",
  "LSN",
  "CYSD",
]);
const DNA_RESIDUES = new Set([
  "DA",
  "DC",
  "DG",
  "DT",
  "DI",
  "DA5",
  "DA3",
  "DC5",
  "DC3",
  "DG5",
  "DG3",
  "DT5",
  "DT3",
]);
const RNA_RESIDUES = new Set([
  "A",
  "C",
  "G",
  "U",
  "I",
  "RA",
  "RC",
  "RG",
  "RU",
  "A5",
  "A3",
  "C5",
  "C3",
  "G5",
  "G3",
  "U5",
  "U3",
]);

function classifyBaseComponent(
  atom: Atom,
): Exclude<SubsetLayer, `${string}_h`> {
  const el = atom.element.toUpperCase();
  const res = atom.residueName.trim().toUpperCase();
  if (WATER_RESIDUES.has(res)) return "water";
  if (ION_RESIDUES.has(res)) return "ion";
  if (LIPID_RESIDUES.has(res)) return "lipid";
  if (AMINO_ACIDS.has(res)) return "protein";
  if (DNA_RESIDUES.has(res)) return "dna";
  if (RNA_RESIDUES.has(res)) return "rna";
  if (
    [
      "LI",
      "NA",
      "K",
      "RB",
      "CS",
      "MG",
      "CA",
      "SR",
      "BA",
      "ZN",
      "FE",
      "CU",
      "NI",
      "CO",
      "MN",
      "CR",
      "MO",
    ].includes(el)
  )
    return "ion";
  return el === "C" || el === "N" || el === "O" || el === "S" || el === "P"
    ? "ligand"
    : "other";
}

export function classifyAtom(atom: Atom): SubsetLayer {
  const el = atom.element.toUpperCase();
  const base = classifyBaseComponent(atom);
  return el === "H" || el === "D" ? (`${base}_h` as SubsetLayer) : base;
}

export class MoleculeController {
  private scene: THREE.Scene;
  private parser = new MolstarParser();

  private atoms: Atom[] = [];
  private bonds: Bond[] = [];
  private ssPerResidue: SecondaryStructureCode[] | null = null;

  private atomRenderer!: AtomRenderer;
  private bondRenderer!: BondRenderer;
  private cartoonRenderer: CartoonRenderer | null = null;

  private trajectoryPlayer!: TrajectoryPlayer;

  private selectedAtom: number | null = null;
  private subsetIndices: Map<SubsetLayer, number[]> = new Map();
  // Per-atom visibility state — source of truth for bond masking
  private atomVisible: boolean[] = [];
  // Per-subset visibility state (true = visible)
  private subsetVisibility: Map<SubsetLayer, boolean> = new Map();
  private scheme: Record<string, number> = CPK_COLORS;
  private currentRepresentation: RepresentationMode = "ball-stick";

  // Manual overrides for the global atom/bond toggles — null means "use mode default"
  private manualShowAtoms: boolean | null = null;
  private manualShowBonds: boolean | null = null;

  // Atom scale for the current mode — used when restoring hidden atoms
  private currentAtomScale = 0.4; // ball-stick default

  public group = new THREE.Group();
  public centroid = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.scene.add(this.group);
  }

  async loadFromFile(file: File): Promise<void> {
    const result = await this.parser.parseFile(file);

    this.atoms = result.atoms;
    this.bonds = result.bonds;

    const positions = atomsToFloat32(this.atoms);
    const elements = this.atoms.map((a) => a.element);

    this.atomRenderer = new AtomRenderer(positions, elements);
    this.bondRenderer = new BondRenderer(this.atoms, this.bonds);

    this.group.clear();
    this.group.add(this.atomRenderer.mesh, this.bondRenderer.mesh);

    this.centerMolecule(positions);

    // Build subset index maps
    this.subsetIndices.clear();
    this.subsetVisibility.clear();
    for (let i = 0; i < this.atoms.length; i++) {
      const layer = classifyAtom(this.atoms[i]);
      if (!this.subsetIndices.has(layer)) this.subsetIndices.set(layer, []);
      this.subsetIndices.get(layer)!.push(i);
    }

    // All atoms visible initially
    this.atomVisible = new Array(this.atoms.length).fill(true);
    for (const layer of this.subsetIndices.keys()) {
      this.subsetVisibility.set(layer, true);
    }

    this.manualShowAtoms = null;
    this.manualShowBonds = null;
    this.setRepresentation("ball-stick");
    this.setColorScheme("cpk");
  }

  loadSecondaryStructure(ssPerResidue: SecondaryStructureCode[]): void {
    this.ssPerResidue = ssPerResidue;
    this.buildCartoonRenderer();
    console.log(
      `[MoleculeController] Secondary structure loaded (${ssPerResidue.length} residues)`,
    );
  }

  private buildCartoonRenderer(): void {
    if (!this.ssPerResidue || this.atoms.length === 0) return;
    if (this.cartoonRenderer) {
      this.group.remove(this.cartoonRenderer.mesh);
      this.cartoonRenderer.dispose();
    }
    this.cartoonRenderer = new CartoonRenderer(this.atoms, this.ssPerResidue);
    this.group.add(this.cartoonRenderer.mesh);
    this.applyRepresentationVisibility(this.currentRepresentation);
  }

  hasSecondaryStructure(): boolean {
    return this.ssPerResidue !== null && this.ssPerResidue.length > 0;
  }

  async loadTrajectoryFromJSON(url: string): Promise<void> {
    const res = await fetch(url);
    const data = (await res.json()) as TrajectoryDataResponse;

    const frames: TrajectoryFrame[] = data.frames.map((base64Frame, index) => {
      const binaryString = atob(base64Frame);
      const bytes = new Uint8Array(binaryString.length);
      for (let i = 0; i < binaryString.length; i++)
        bytes[i] = binaryString.charCodeAt(i);
      return { frameIndex: index, coordinates: new Float32Array(bytes.buffer) };
    });

    this.trajectoryPlayer = new TrajectoryPlayer(
      this.atomRenderer,
      this.bondRenderer,
      this.cartoonRenderer,
      this.centroid,
    );
    this.trajectoryPlayer.loadFrames(frames);
    console.log(`[MoleculeController] Loaded ${frames.length} frames`);
  }

  loadTrajectoryFromFrames(frames: TrajectoryFrame[]): void {
    this.trajectoryPlayer = new TrajectoryPlayer(
      this.atomRenderer,
      this.bondRenderer,
      this.cartoonRenderer,
      this.centroid,
    );
    this.trajectoryPlayer.loadFrames(frames);
    console.log(
      `[MoleculeController] Loaded ${frames.length} frames from server`,
    );
  }

  private centerMolecule(positions: Float32Array): void {
    const center = computeCentroid(positions);
    this.centroid.copy(center);
    this.atomRenderer.mesh.position.set(0, 0, 0);
    this.bondRenderer.mesh.position.set(0, 0, 0);
    this.group.position.set(-center.x, -center.y, -center.z);
  }

  resetTransform(): void {
    this.group.position.set(
      -this.centroid.x,
      -this.centroid.y,
      -this.centroid.z,
    );
    this.group.rotation.set(0, 0, 0);
    this.group.scale.set(1, 1, 1);
  }

  getAtoms() {
    return this.atoms;
  }
  getAtomRenderer() {
    return this.atomRenderer;
  }
  getBondRenderer() {
    return this.bondRenderer;
  }
  getCartoonRenderer() {
    return this.cartoonRenderer;
  }
  getTrajectoryPlayer() {
    return this.trajectoryPlayer;
  }
  getCurrentRepresentation(): RepresentationMode {
    return this.currentRepresentation;
  }

  rotate(axis: "x" | "y" | "z", angle: number): void {
    if (!this.group) return;
    this.group.rotation[axis] += angle;
  }

  setRepresentation(mode: RepresentationMode): void {
    if (!this.atomRenderer || !this.bondRenderer) return;

    if (mode === "cartoon" && !this.cartoonRenderer) {
      console.warn(
        "[MoleculeController] Cartoon not available yet — SS not loaded",
      );
      return;
    }

    this.currentRepresentation = mode;
    // Clear manual overrides when switching modes so defaults apply fresh
    this.manualShowAtoms = null;
    this.manualShowBonds = null;
    this.applyRepresentationVisibility(mode);
  }

  /**
   * Mode visibility defaults:
   *   spacefill  → atoms ON (scale 1.0), bonds OFF
   *   ball-stick → atoms ON (scale 0.4), bonds ON
   *   cartoon    → atoms OFF, bonds OFF; cartoon mesh visible per protein subset state
   *
   * Manual overrides from the Show Atoms / Show Bonds toggles are respected when set.
   */
  private applyRepresentationVisibility(mode: RepresentationMode): void {
    const defaultAtoms = mode !== "cartoon";
    const defaultBonds = mode === "ball-stick";
    const showCartoon = mode === "cartoon";

    const showAtoms =
      this.manualShowAtoms !== null ? this.manualShowAtoms : defaultAtoms;
    const showBonds =
      this.manualShowBonds !== null ? this.manualShowBonds : defaultBonds;

    this.atomRenderer.mesh.visible = showAtoms;
    this.bondRenderer.mesh.visible = showBonds;

    if (mode === "spacefill") {
      this.currentAtomScale = 1.0;
      this.atomRenderer.setScale(1.0);
    }
    if (mode === "ball-stick") {
      this.currentAtomScale = 0.4;
      this.atomRenderer.setScale(0.4);
    }
    if (mode === "cartoon") {
      this.currentAtomScale = 0.4;
      this.atomRenderer.setScale(0.4);
    }

    if (this.cartoonRenderer) {
      if (showCartoon) {
        const proteinVisible = this.subsetVisibility.get("protein") ?? true;
        this.cartoonRenderer.mesh.visible = proteinVisible;
      } else {
        this.cartoonRenderer.mesh.visible = false;
      }
    }
  }

  setColorScheme(mode: "cpk" | "elemental" | "custom"): void {
    if (!this.atomRenderer || !this.bondRenderer) return;
    if (mode === "elemental") {
      this.scheme = ELEMENT_COLORS;
    } else if (mode === "custom") {
      this.scheme = {
        C: 0xe0e0e0,
        O: 0xff00ff,
        H: 0x1a8ed0,
        N: 0x00ffff,
        S: 0xffff00,
      };
    } else {
      this.scheme = CPK_COLORS;
    }
    this.atomRenderer.setColorScheme(
      this.atoms.map((a) => a.element),
      this.scheme,
    );
    this.bondRenderer.updateColors(this.atoms, this.scheme);
    if (this.selectedAtom !== null) {
      this.atomRenderer.mesh.setColorAt(
        this.selectedAtom,
        new THREE.Color(0xffff00),
      );
      this.atomRenderer.mesh.instanceColor!.needsUpdate = true;
    }
  }

  setOpacity(opacity: number): void {
    if (!this.atomRenderer || !this.bondRenderer) return;
    const v = Math.max(0, Math.min(1, opacity));
    const t = v < 1;
    (this.atomRenderer.mesh.material as THREE.MeshStandardMaterial).opacity = v;
    (
      this.atomRenderer.mesh.material as THREE.MeshStandardMaterial
    ).transparent = t;
    (
      this.atomRenderer.mesh.material as THREE.MeshStandardMaterial
    ).needsUpdate = true;
    (this.bondRenderer.mesh.material as THREE.MeshStandardMaterial).opacity = v;
    (
      this.bondRenderer.mesh.material as THREE.MeshStandardMaterial
    ).transparent = t;
    (
      this.bondRenderer.mesh.material as THREE.MeshStandardMaterial
    ).needsUpdate = true;
  }

  getSubsetLayers(): SubsetLayer[] {
    return Array.from(this.subsetIndices.keys());
  }

  /**
   * Show or hide atoms for a subset layer, then re-sync bonds so only bonds
   * between two currently-visible atoms are rendered. O(bonds) per call.
   *
   * Special cases:
   *   - 'protein' in cartoon mode also toggles the cartoon mesh.
   *   - Non-protein layers in cartoon mode enable/disable the atom+bond renderers
   *     based on whether any non-protein component is visible.
   */
  setSubsetVisibility(layer: SubsetLayer, visible: boolean): void {
    this.subsetVisibility.set(layer, visible);
    const indices = this.subsetIndices.get(layer);
    if (!indices || !this.atomRenderer) return;

    const mesh = this.atomRenderer.mesh;
    const zeroScale = new THREE.Matrix4().makeScale(0, 0, 0);
    const matrix = new THREE.Matrix4();
    const dummy = new THREE.Object3D();

    for (const i of indices) {
      this.atomVisible[i] = visible;
      if (visible) {
        // Rebuild from atom data — safe even after trajectory updates because
        // we're touching only scale; position is read from the atom array.
        const atom = this.atoms[i];
        const el = atom.element.toUpperCase();
        const baseRadius =
          (ELEMENT_RADII[el] ?? ELEMENT_RADII.DEFAULT ?? 0.4) *
          VISUAL_SCALE_FACTOR;
        dummy.position.set(atom.x, atom.y, atom.z);
        dummy.quaternion.identity();
        dummy.scale.setScalar(baseRadius * this.currentAtomScale);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      } else {
        mesh.setMatrixAt(i, zeroScale);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;

    // Sync bond visibility — hide bonds whose either endpoint is now hidden
    this.bondRenderer.applyAtomVisibilityToBonds(this.atomVisible);

    // Cartoon mode: protein subset visibility drives the cartoon mesh
    if (
      layer === "protein" &&
      this.currentRepresentation === "cartoon" &&
      this.cartoonRenderer
    ) {
      this.cartoonRenderer.mesh.visible = visible;
    }

    // Cartoon mode: toggle atom+bond renderer when non-protein subsets change
    if (
      this.currentRepresentation === "cartoon" &&
      !CARTOON_POLYMER_LAYERS.has(layer as any) &&
      !layer.endsWith("_h")
    ) {
      const anyNonPolymerVisible = Array.from(
        this.subsetVisibility.entries(),
      ).some(
        ([l, v]) =>
          v &&
          !CARTOON_POLYMER_LAYERS.has(l as any) &&
          !l.endsWith("_h") &&
          this.subsetIndices.has(l),
      );
      this.atomRenderer.mesh.visible = anyNonPolymerVisible;
      this.bondRenderer.mesh.visible = anyNonPolymerVisible;
    }
  }

  /** Global atom/bond toggle — stores as manual override, re-syncs bonds when bonds toggled. */
  setVisibility(type: "atoms" | "bonds", visible: boolean): void {
    if (!this.atomRenderer || !this.bondRenderer) return;
    if (type === "atoms") {
      this.manualShowAtoms = visible;
      this.atomRenderer.mesh.visible = visible;
    }
    if (type === "bonds") {
      this.manualShowBonds = visible;
      this.bondRenderer.mesh.visible = visible;
    }
  }

  handleAtomSelection = (index: number | null): void => {
    if (index === null) {
      this.clearSelection();
      return;
    }
    if (this.selectedAtom === index) {
      this.clearSelection();
      return;
    }
    this.highlightAtom(index);
  };

  private highlightAtom(index: number): void {
    const mesh = this.atomRenderer.mesh;
    const color = new THREE.Color();
    if (this.selectedAtom !== null) {
      const element = this.atoms[this.selectedAtom].element.toUpperCase();
      color.setHex(this.scheme[element] ?? 0xffffff);
      mesh.setColorAt(this.selectedAtom, color);
    }
    color.setHex(0xffff00);
    mesh.setColorAt(index, color);
    mesh.instanceColor!.needsUpdate = true;
    this.selectedAtom = index;
  }

  private clearSelection(): void {
    if (this.selectedAtom === null) return;
    const mesh = this.atomRenderer.mesh;
    const element = this.atoms[this.selectedAtom].element.toUpperCase();
    mesh.setColorAt(
      this.selectedAtom,
      new THREE.Color(this.scheme[element] ?? 0xffffff),
    );
    mesh.instanceColor!.needsUpdate = true;
    this.selectedAtom = null;
  }

  dispose(): void {
    this.parser.dispose();
  }
}
