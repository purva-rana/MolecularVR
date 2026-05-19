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
import { CPK_COLORS, ELEMENT_COLORS, ELEMENT_RADII } from "../utils/elementProperties";
const VISUAL_SCALE_FACTOR = 1.5; // must match AtomRenderer's VISUAL_SCALE
import type {
  SecondaryStructureCode,
  TrajectoryDataResponse,
} from "../shared/types.js";

export type RepresentationMode = "spacefill" | "ball-stick" | "cartoon";

// ── Molecular subset classification ──────────────────────────────────────────
export type SubsetLayer =
  | 'protein' | 'dna' | 'rna'   // polymer types
  | 'ligand'                      // small-molecule heteroatoms
  | 'solvent'                     // water / ions
  | 'hydrogen';                   // H atoms on any layer

const SOLVENT_RESIDUES = new Set([
  'HOH','WAT','SOL','TIP3','TIP4','SPC','NA','CL','K','MG','CA','ZN','FE','MN',
  'CU','NI','CO','NA+','CL-','K+','MG2+','CA2+',
]);
const AMINO_ACIDS = new Set([
  'ALA','ARG','ASN','ASP','CYS','GLN','GLU','GLY','HIS','ILE','LEU','LYS','MET',
  'PHE','PRO','SER','THR','TRP','TYR','VAL','MSE','SEC','PYL','HID','HIE','HIP','CYX',
]);
const DNA_RESIDUES = new Set(['DA','DC','DG','DT','DI']);
const RNA_RESIDUES = new Set(['A','C','G','U','I']);

export function classifyAtom(atom: import('../molstar/molstarUtils').Atom): SubsetLayer {
  const el  = atom.element.toUpperCase();
  const res = atom.residueName.trim().toUpperCase();
  if (SOLVENT_RESIDUES.has(res))  return 'solvent';
  if (el === 'H' || el === 'D') return 'hydrogen';
  if (AMINO_ACIDS.has(res))       return 'protein';
  if (DNA_RESIDUES.has(res))      return 'dna';
  if (RNA_RESIDUES.has(res))      return 'rna';
  return 'ligand'; // anything else with heavy atoms is a small-molecule ligand
}

/*
MoleculeController is responsible for:
- Loading and parsing molecular data (atoms, bonds, secondary structure).
- Managing renderers for different representations (AtomRenderer, BondRenderer, CartoonRenderer).
- Handling trajectory playback via TrajectoryPlayer.
- Managing user interactions like atom selection and representation switching.
*/
export class MoleculeController {
  private scene: THREE.Scene;
  private parser = new MolstarParser();

  private atoms: Atom[] = [];
  private centeredAtoms: Atom[] = []; // atoms with centroid subtracted - used for cartoon geometry
  private bonds: Bond[] = [];
  private ssPerResidue: SecondaryStructureCode[] | null = null;

  private atomRenderer!: AtomRenderer;
  private bondRenderer!: BondRenderer;
  private cartoonRenderer: CartoonRenderer | null = null;

  private trajectoryPlayer!: TrajectoryPlayer;

  private selectedAtom: number | null = null;
  // Maps each subset layer to the atom indices that belong to it
  private subsetIndices: Map<SubsetLayer, number[]> = new Map();
  // Per-subset visibility state (default all visible)
  private subsetVisibility: Map<SubsetLayer, boolean> = new Map();
  private scheme: Record<string, number> = CPK_COLORS;
  private currentRepresentation: RepresentationMode = "spacefill";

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

    // Build per-subset index lists for selective visibility
    this.subsetIndices.clear();
    this.subsetVisibility.clear();
    for (let i = 0; i < this.atoms.length; i++) {
      const layer = classifyAtom(this.atoms[i]);
      if (!this.subsetIndices.has(layer)) this.subsetIndices.set(layer, []);
      this.subsetIndices.get(layer)!.push(i);
    }
    for (const layer of this.subsetIndices.keys()) {
      this.subsetVisibility.set(layer, true);
    }

    this.setRepresentation("spacefill");
    this.setColorScheme("cpk");
  }

  /**
   * Called once secondary structure arrives from the server.
   * Builds CartoonRenderer and adds it to the scene group.
   * Unlocks the cartoon representation button.
   */
  loadSecondaryStructure(ssPerResidue: SecondaryStructureCode[]): void {
    this.ssPerResidue = ssPerResidue;
    this.buildCartoonRenderer();
    console.log(
      `[MoleculeController] Secondary structure loaded (${ssPerResidue.length} residues)`,
    );
  }

  private buildCartoonRenderer(): void {
    if (!this.ssPerResidue || this.atoms.length === 0) return;

    // Dispose previous if switching from existing trajectory frame
    if (this.cartoonRenderer) {
      this.group.remove(this.cartoonRenderer.mesh);
      this.cartoonRenderer.dispose();
    }

    this.cartoonRenderer = new CartoonRenderer(
      this.atoms,
      this.ssPerResidue,
    );
    this.group.add(this.cartoonRenderer.mesh);

    // Respect current representation visibility immediately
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
      for (let i = 0; i < binaryString.length; i++) {
        bytes[i] = binaryString.charCodeAt(i);
      }
      return {
        frameIndex: index,
        coordinates: new Float32Array(bytes.buffer),
      };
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

  // Load pre-decoded TrajectoryFrames directly (from SessionManager.fetchTrajectoryFrames).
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

    // Keep mesh.position at zero so trajectory frames (which apply the centroid
    // offset per-instance) don't double-subtract. Offset the group instead so
    // the molecule appears at the scene origin.
    this.atomRenderer.mesh.position.set(0, 0, 0);
    this.bondRenderer.mesh.position.set(0, 0, 0);
    this.group.position.set(-center.x, -center.y, -center.z);

    // Build a centered copy of atoms for cartoon geometry.
    this.centeredAtoms = this.atoms.map((a) => ({
      ...a,
      x: a.x - center.x,
      y: a.y - center.y,
      z: a.z - center.z,
    }));
  }

  resetTransform(): void {
    // Restore group to the centered position (not world origin) so trajectory
    // frames still render correctly after a recenter.
    this.group.position.set(-this.centroid.x, -this.centroid.y, -this.centroid.z);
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
    this.applyRepresentationVisibility(mode);
  }

  private applyRepresentationVisibility(mode: RepresentationMode): void {
    const showAtoms = mode !== "cartoon";
    const showBonds = mode === "ball-stick";
    const showCartoon = mode === "cartoon";

    this.atomRenderer.mesh.visible = showAtoms;
    this.bondRenderer.mesh.visible = showBonds;
    if (this.cartoonRenderer) {
      this.cartoonRenderer.mesh.visible = showCartoon;
    }

    if (mode === "spacefill") this.atomRenderer.setScale(1.0);
    if (mode === "ball-stick") this.atomRenderer.setScale(0.4);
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
      const color = new THREE.Color(0xffff00);
      this.atomRenderer.mesh.setColorAt(this.selectedAtom, color);
      this.atomRenderer.mesh.instanceColor!.needsUpdate = true;
    }
  }

  setOpacity(opacity: number): void {
    if (!this.atomRenderer || !this.bondRenderer) return;

    const clampedOpacity = Math.max(0, Math.min(1, opacity));
    const transparent = clampedOpacity < 1;

    const atomMaterial = this.atomRenderer.mesh.material as THREE.MeshStandardMaterial;
    atomMaterial.opacity = clampedOpacity;
    atomMaterial.transparent = transparent;
    atomMaterial.needsUpdate = true;

    const bondMaterial = this.bondRenderer.mesh.material as THREE.MeshStandardMaterial;
    bondMaterial.opacity = clampedOpacity;
    bondMaterial.transparent = transparent;
    bondMaterial.needsUpdate = true;
  }

  /** Returns all subset layers present in the loaded molecule. */
  getSubsetLayers(): SubsetLayer[] {
    return Array.from(this.subsetIndices.keys());
  }

  /** Show or hide all atoms belonging to a given subset layer. */
  setSubsetVisibility(layer: SubsetLayer, visible: boolean): void {
    this.subsetVisibility.set(layer, visible);
    const indices = this.subsetIndices.get(layer);
    if (!indices || !this.atomRenderer) return;

    const mesh = this.atomRenderer.mesh;
    const matrix = new THREE.Matrix4();
    const zeroScale = new THREE.Matrix4().makeScale(0, 0, 0);

    for (const i of indices) {
      if (visible) {
        // Restore original matrix: recompute from atom position + element radius
        const atom = this.atoms[i];
        const el = atom.element.toUpperCase();
        const radius =
          (ELEMENT_RADII[el] ?? ELEMENT_RADII.DEFAULT ?? 0.4) * VISUAL_SCALE_FACTOR;
        matrix.compose(
          new THREE.Vector3(atom.x, atom.y, atom.z),
          new THREE.Quaternion(),
          new THREE.Vector3(radius, radius, radius),
        );
        mesh.setMatrixAt(i, matrix);
      } else {
        mesh.setMatrixAt(i, zeroScale);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  setVisibility(type: "atoms" | "bonds", visible: boolean): void {
    if (!this.atomRenderer || !this.bondRenderer) return;

    if (type === "atoms") {
      this.atomRenderer.mesh.visible = visible;
    }

    if (type === "bonds") {
      this.bondRenderer.mesh.visible = visible;
    }
  }

  handleAtomSelection = (index: number | null): void => {
    if (index === null) {
      // if clicked on empty space, clear selection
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

    // Reset previous
    if (this.selectedAtom !== null) {
      const element = this.atoms[this.selectedAtom].element.toUpperCase();
      color.setHex(this.scheme[element] ?? 0xffffff);
      mesh.setColorAt(this.selectedAtom, color);
    }

    // highlight new
    color.setHex(0xffff00);
    mesh.setColorAt(index, color);
    mesh.instanceColor!.needsUpdate = true;
    this.selectedAtom = index;
  }

  private clearSelection(): void {
    if (this.selectedAtom === null) return;

    const mesh = this.atomRenderer.mesh;
    const element = this.atoms[this.selectedAtom].element.toUpperCase();
    const color = new THREE.Color(this.scheme[element] ?? 0xffffff);
    mesh.setColorAt(this.selectedAtom, color);

    mesh.instanceColor!.needsUpdate = true;
    this.selectedAtom = null;
  }

  dispose(): void {
    this.parser.dispose();
  }
}