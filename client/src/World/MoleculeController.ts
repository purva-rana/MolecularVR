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
import {
  IonNames,
  LipidNames,
  SaccharideNames,
  WaterResidueNames,
  AminoAcidResidueNames,
  DnaResidueNames,
  RnaResidueNames,
  MonatomicIonElements,
} from "../molstar/componentSets";
import type {
  SecondaryStructureCode,
  TrajectoryDataResponse,
} from "../shared/types.js";

// Must match AtomRenderer's VISUAL_SCALE constant.
const VISUAL_SCALE_FACTOR = 1.5;

export type RepresentationMode = "spacefill" | "ball-stick" | "cartoon";

// ── SubsetLayer ───────────────────────────────────────────────────────────────

/**
 * Every biological component has a base layer and a paired hydrogen layer
 * (suffix `_h`). Hydrogens and deuterium are always classified into `_h` layers.
 */
export type BaseSubsetLayer =
  | "protein"
  | "dna"
  | "rna"
  | "ligand"
  | "saccharide"
  | "lipid"
  | "water"
  | "ion"
  | "solvent" // non-water, non-ion solvents (DMSO, glycerol, PEG, etc.)
  | "other"; // anything that does not match any category above

export type SubsetLayer =
  | BaseSubsetLayer
  | "protein_h"
  | "dna_h"
  | "rna_h"
  | "ligand_h"
  | "saccharide_h"
  | "lipid_h"
  | "water_h"
  | "ion_h"
  | "solvent_h"
  | "other_h";

/**
 * Polymer layers whose backbone is rendered by the CartoonRenderer.
 * In cartoon mode these layers start with zero-scaled atom instances
 * (the cartoon mesh substitutes for them) unless explicitly re-enabled.
 */
export const CARTOON_POLYMER_LAYERS = new Set<BaseSubsetLayer>([
  "protein",
  "dna",
  "rna",
]);

// ── Classification ────────────────────────────────────────────────────────────

/**
 * Returns the base (non-hydrogen) component layer for an atom.
 *
 * Priority order (highest wins):
 *   1. water      — WaterResidueNames
 *   2. ion        — IonNames (CCD-derived, exhaustive)
 *   3. saccharide — SaccharideNames (CCD-derived)
 *   4. lipid      — LipidNames (Martini + Amber)
 *   5. protein    — AminoAcidResidueNames
 *   6. dna        — DnaResidueNames
 *   7. rna        — RnaResidueNames
 *   8. ion        — element-symbol fallback for monatomic ions
 *   9. ligand     — organic residue (C/N/O/S/P present)
 *  10. other      — everything else
 */
function classifyBaseLayer(atom: Atom): BaseSubsetLayer {
  const res = atom.residueName.trim().toUpperCase();
  const el = atom.element.trim().toUpperCase();

  // Residue-name lookups have highest priority and apply to ALL elements including H/D.
  // This ensures hydrogens of a ligand residue are classified as 'ligand', not 'other'.
  if (WaterResidueNames.has(res)) return "water";
  if (IonNames.has(res)) return "ion";
  if (SaccharideNames.has(res)) return "saccharide";
  if (LipidNames.has(res)) return "lipid";
  if (AminoAcidResidueNames.has(res)) return "protein";
  if (DnaResidueNames.has(res)) return "dna";
  if (RnaResidueNames.has(res)) return "rna";

  // Element-based fallbacks (monatomic ion by element) only apply to non-H/D atoms.
  // For H/D that didn't match any residue-name set, classify as 'ligand' — virtually
  // all unrecognised H/D in structure files come from small-molecule (ligand) residues.
  // This ensures ligand hydrogens appear as 'ligand_h', not 'other_h'.
  if (el === "H" || el === "D") return "ligand";

  // Monatomic ion by element (e.g. a bare ZN not listed by residue name)
  if (MonatomicIonElements.has(el)) return "ion";

  // Organic hetero residue — treat as ligand
  if (el === "C" || el === "N" || el === "O" || el === "S" || el === "P")
    return "ligand";

  return "other";
}

/**
 * Returns the full SubsetLayer, promoting H/D atoms to the `_h` variant of
 * whatever base layer their residue belongs to.
 */
export function classifyAtom(atom: Atom): SubsetLayer {
  const el = atom.element.trim().toUpperCase();
  const base = classifyBaseLayer(atom);
  return el === "H" || el === "D" ? (`${base}_h` as SubsetLayer) : base;
}

// ── Per-subset toggle state ───────────────────────────────────────────────────

/**
 * Holds the three independent boolean toggles for one SubsetLayer.
 *
 * master   — top-level show/hide for the whole component.
 *            When set, atoms and bonds are cascaded to the same value.
 * atoms    — show/hide atom spheres for this layer (independent of bonds).
 * bonds    — show/hide bond cylinders for this layer (independent of atoms).
 *
 * Effective visibility:
 *   atom sphere shown  ⟺  master && atoms
 *   bond shown         ⟺  master && bonds  (for both endpoint layers)
 */
interface SubsetToggleState {
  master: boolean;
  atoms: boolean;
  bonds: boolean;
}

// ── MoleculeController ────────────────────────────────────────────────────────

export class MoleculeController {
  private scene: THREE.Scene;
  private parser = new MolstarParser();

  private atoms: Atom[] = [];
  private centeredAtoms: Atom[] = [];
  private bonds: Bond[] = [];
  private ssPerResidue: SecondaryStructureCode[] | null = null;

  private atomRenderer!: AtomRenderer;
  private bondRenderer!: BondRenderer;
  private cartoonRenderer: CartoonRenderer | null = null;
  private trajectoryPlayer!: TrajectoryPlayer;

  private selectedAtom: number | null = null;

  // Atom index → SubsetLayer (assigned once on load, never mutated)
  private atomLayer: SubsetLayer[] = [];

  // SubsetLayer → sorted list of atom indices belonging to that layer
  private subsetIndices: Map<SubsetLayer, number[]> = new Map();

  // Per-subset toggle state (master / atoms / bonds)
  private toggleState: Map<SubsetLayer, SubsetToggleState> = new Map();

  /**
   * Per-atom boolean: true when that atom's sphere instance should be drawn.
   * Driven by toggleState[layer].master && toggleState[layer].atoms.
   * Written to GPU via AtomRenderer.mesh.setMatrixAt.
   */
  private atomSphereVisible: boolean[] = [];

  /**
   * Per-bond-half-instance boolean flag.
   * Length = validBonds.length * 2 (one entry per half-cylinder).
   * Driven by toggleState[layer].master && toggleState[layer].bonds for the
   * endpoint atom's layer. Written to GPU via BondRenderer.applyBondInstanceVisibility.
   */
  private bondInstanceEnabled: boolean[] = [];

  private scheme: Record<string, number> = CPK_COLORS;
  private currentRepresentation: RepresentationMode = "ball-stick";
  private currentAtomScale: number = 0.4;

  /**
   * Per-base-polymer-layer cartoon visibility flag.
   * Separate from master/atoms/bonds so the cartoon ribbon can be toggled
   * independently in cartoon mode. Defaults to true for all polymer layers.
   */
  private _cartoonLayerEnabled: Map<BaseSubsetLayer, boolean> = new Map();

  public group = new THREE.Group();
  public centroid = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.scene.add(this.group);
  }

  // ── Loading ───────────────────────────────────────────────────────────────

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
    // bondInstanceEnabled must be sized from the renderer's validBonds count, not the
    // raw bonds array (BondRenderer filters out degenerate/missing-atom bonds).
    this.bondInstanceEnabled = new Array(
      this.bondRenderer.getValidBondCount() * 2,
    ).fill(true);
    this._buildSubsetMaps();

    // Default representation is ball-stick; initialises GPU state.
    this.setRepresentation("ball-stick");
    this.setColorScheme("cpk");
    // Sync initial visibility state to AtomRenderer so setScale skips hidden atoms.
    this.atomRenderer.syncVisibilityFlags(this.atomSphereVisible);
  }

  private _buildSubsetMaps(): void {
    this.subsetIndices.clear();
    this.toggleState.clear();

    this.atomLayer = new Array(this.atoms.length);

    for (let i = 0; i < this.atoms.length; i++) {
      const layer = classifyAtom(this.atoms[i]);
      this.atomLayer[i] = layer;
      if (!this.subsetIndices.has(layer)) this.subsetIndices.set(layer, []);
      this.subsetIndices.get(layer)!.push(i);
    }

    // All toggles default ON; representation defaults applied by setRepresentation.
    // atomSphereVisible is reset here; bondInstanceEnabled is sized in loadFromFile
    // after BondRenderer construction so it matches validBonds count exactly.
    this.atomSphereVisible = new Array(this.atoms.length).fill(true);
    // Reset bond flags to true (already sized correctly from loadFromFile).
    this.bondInstanceEnabled.fill(true);

    for (const layer of this.subsetIndices.keys()) {
      this.toggleState.set(layer, { master: true, atoms: true, bonds: true });
    }
  }

  loadSecondaryStructure(ssPerResidue: SecondaryStructureCode[]): void {
    this.ssPerResidue = ssPerResidue;
    this._buildCartoonRenderer();
    console.log(
      `[MoleculeController] Secondary structure loaded (${ssPerResidue.length} residues)`,
    );
  }

  private _buildCartoonRenderer(): void {
    if (!this.ssPerResidue || this.atoms.length === 0) return;
    if (this.cartoonRenderer) {
      this.group.remove(this.cartoonRenderer.mesh);
      this.cartoonRenderer.dispose();
    }
    this.cartoonRenderer = new CartoonRenderer(this.atoms, this.ssPerResidue);
    this.group.add(this.cartoonRenderer.mesh);
    // Re-apply current representation to integrate cartoon mesh into existing state.
    // Also re-run _resetTogglesToModeDefaults so _cartoonLayerEnabled flags are
    // current — needed when SS loads async after the user has already entered cartoon mode.
    if (this.currentRepresentation === "cartoon") {
      this._resetTogglesToModeDefaults("cartoon");
    }
    this._applyRepresentationVisibility(this.currentRepresentation);
  }

  hasSecondaryStructure(): boolean {
    return this.ssPerResidue !== null && this.ssPerResidue.length > 0;
  }

  async loadTrajectoryFromJSON(url: string): Promise<void> {
    const res = await fetch(url);
    const data = (await res.json()) as TrajectoryDataResponse;
    const frames: TrajectoryFrame[] = data.frames.map((b64, i) => {
      const bin = atob(b64);
      const buf = new Uint8Array(bin.length);
      for (let j = 0; j < bin.length; j++) buf[j] = bin.charCodeAt(j);
      return { frameIndex: i, coordinates: new Float32Array(buf.buffer) };
    });
    this.trajectoryPlayer = new TrajectoryPlayer(
      this.atomRenderer,
      this.bondRenderer,
      this.cartoonRenderer,
      this.centroid,
    );
    this.trajectoryPlayer.syncAtomVisible(
      this.atomSphereVisible,
      this.atomRenderer.getBaseRadii(),
      this.currentAtomScale,
    );
    this.trajectoryPlayer.loadFrames(frames);
    console.log(
      `[MoleculeController] Loaded ${frames.length} trajectory frames`,
    );
  }

  loadTrajectoryFromFrames(frames: TrajectoryFrame[]): void {
    this.trajectoryPlayer = new TrajectoryPlayer(
      this.atomRenderer,
      this.bondRenderer,
      this.cartoonRenderer,
      this.centroid,
    );
    this.trajectoryPlayer.syncAtomVisible(
      this.atomSphereVisible,
      this.atomRenderer.getBaseRadii(),
      this.currentAtomScale,
    );
    this.trajectoryPlayer.loadFrames(frames);
    console.log(
      `[MoleculeController] Loaded ${frames.length} trajectory frames from server`,
    );
  }

  private centerMolecule(positions: Float32Array): void {
    const center = computeCentroid(positions);
    this.centroid.copy(center);
    this.atomRenderer.mesh.position.set(0, 0, 0);
    this.bondRenderer.mesh.position.set(0, 0, 0);
    this.group.position.set(-center.x, -center.y, -center.z);
    this.centeredAtoms = this.atoms.map((a) => ({
      ...a,
      x: a.x - center.x,
      y: a.y - center.y,
      z: a.z - center.z,
    }));
  }

  // ── Accessors ─────────────────────────────────────────────────────────────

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

  /** Returns only layers present in the loaded structure. */
  getSubsetLayers(): SubsetLayer[] {
    return Array.from(this.subsetIndices.keys());
  }

  /**
   * Returns a copy of the toggle state for a layer.
   * Used by the UI to read back state after a cascade (e.g. after setSubsetVisible).
   */
  getToggleState(layer: SubsetLayer): SubsetToggleState {
    return {
      ...(this.toggleState.get(layer) ?? {
        master: true,
        atoms: true,
        bonds: true,
      }),
    };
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

  rotate(axis: "x" | "y" | "z", angle: number): void {
    this.group.rotation[axis] += angle;
  }

  // ── Representation ────────────────────────────────────────────────────────

  /**
   * Switches representation mode and resets all per-subset toggles to mode defaults.
   *
   * Mode defaults:
   *   spacefill  — atoms ON  (scale 1.0), bonds OFF
   *   ball-stick — atoms ON  (scale 0.4), bonds ON
   *   cartoon    — polymer layers: atoms OFF, bonds OFF (cartoon mesh handles them)
   *                non-polymer:    atoms OFF, bonds OFF (enabled per-subset)
   */
  setRepresentation(mode: RepresentationMode): void {
    if (!this.atomRenderer || !this.bondRenderer) return;
    if (mode === "cartoon" && !this.cartoonRenderer) {
      console.warn(
        "[MoleculeController] Cartoon unavailable — secondary structure not yet loaded",
      );
      return;
    }
    this.currentRepresentation = mode;
    this._resetTogglesToModeDefaults(mode);
    this._applyRepresentationVisibility(mode);
  }

  /**
   * Resets all per-subset toggle states to the defaults for a given mode.
   * Does NOT push GPU state — that is done by _applyRepresentationVisibility.
   */
  private _resetTogglesToModeDefaults(mode: RepresentationMode): void {
    const atomsDefault = mode !== "cartoon"; // OFF in cartoon, ON elsewhere
    const bondsDefault = mode === "ball-stick"; // ON only in ball-stick

    for (const layer of this.subsetIndices.keys()) {
      const isPolymerLayer = this._isPolymerLayer(layer);
      const master = mode === "cartoon" ? isPolymerLayer : true;
      const atoms = mode === "cartoon" ? false : atomsDefault;
      const bonds = mode === "cartoon" ? false : bondsDefault;
      this.toggleState.set(layer, { master, atoms, bonds });
    }

    // Reset cartoon-layer enabled flags — all polymer layers start with cartoon ON in cartoon mode.
    for (const base of CARTOON_POLYMER_LAYERS) {
      this._cartoonLayerEnabled.set(base, true);
    }
  }

  private _applyRepresentationVisibility(mode: RepresentationMode): void {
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
    // Keep trajectory player in sync so frame updates use the correct mode scale.
    this.trajectoryPlayer?.setModeScale(this.currentAtomScale);

    if (mode === "cartoon") {
      // Zero-scale polymer atom instances individually so enabling the renderer
      // for a non-polymer subset doesn't reveal protein atom spheres.
      this._zeroScalePolymerAtoms();
      // Non-polymer layers start hidden — setSubsetVisible enables them per toggle.
      for (const layer of this.subsetIndices.keys()) {
        if (!this._isPolymerLayer(layer)) {
          const indices = this.subsetIndices.get(layer)!;
          for (const i of indices) this.atomSphereVisible[i] = false;
        }
      }
      // Sync visibility so setScale (called by trajectory player) skips all hidden atoms.
      this.atomRenderer.syncVisibilityFlags(this.atomSphereVisible);
      // All bonds off in cartoon by default.
      this.bondInstanceEnabled.fill(false);
      this.bondRenderer.applyBondInstanceVisibility(this.bondInstanceEnabled);

      this.atomRenderer.mesh.visible = false;
      this.bondRenderer.mesh.visible = false;
    } else {
      // Restore all layers from current toggle state.
      for (const layer of this.subsetIndices.keys()) {
        this._refreshSubsetAtomsGpu(layer);
        this._refreshSubsetBondsGpu(layer);
      }
      this.atomRenderer.mesh.visible = true;
      this.bondRenderer.mesh.visible = mode === "ball-stick";
    }

    if (this.cartoonRenderer) {
      const presentPolymerLayers = Array.from(CARTOON_POLYMER_LAYERS).filter(
        (pl) =>
          this.subsetIndices.has(pl) ||
          this.subsetIndices.has(`${pl}_h` as SubsetLayer),
      );
      // Apply per-type visibility so each polymer type mesh matches its toggle state.
      for (const pl of presentPolymerLayers) {
        const enabled =
          mode === "cartoon" && (this._cartoonLayerEnabled.get(pl) ?? true);
        this.cartoonRenderer.setTypeVisible(pl as any, enabled);
      }
      // Group visible when in cartoon mode and at least one type is shown.
      const anyVisible =
        mode === "cartoon" &&
        presentPolymerLayers.some(
          (pl) => this._cartoonLayerEnabled.get(pl) ?? true,
        );
      this.cartoonRenderer.mesh.visible = anyVisible;
    }
  }

  /** Zero-scales all polymer + polymer_h atom instances and marks them invisible. */
  private _zeroScalePolymerAtoms(): void {
    const mesh = this.atomRenderer.mesh;
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (const base of CARTOON_POLYMER_LAYERS) {
      for (const layer of [base, `${base}_h` as SubsetLayer]) {
        const indices = this.subsetIndices.get(layer);
        if (!indices) continue;
        for (const i of indices) {
          this.atomSphereVisible[i] = false;
          mesh.setMatrixAt(i, zero);
        }
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  // ── Per-subset visibility API ─────────────────────────────────────────────

  /**
   * Master toggle for a component layer.
   *
   * Cascades to child toggles:
   *   visible=true  → atoms=true, bonds=true  (all children ON)
   *   visible=false → atoms=false, bonds=false (all children OFF)
   *
   * Also cascades to the paired hydrogen layer (e.g. 'protein' → 'protein_h').
   *
   * The UI should read back getToggleState() after calling this to update
   * child eye-button states.
   */
  /**
   * Master toggle for a component layer.
   *
   * Sets only the `master` flag — atoms/bonds sub-toggle states are preserved.
   * Effective visibility is `master && atoms` / `master && bonds`, so turning
   * master OFF hides everything, but the child flags remember their state.
   * When master is turned ON, children return to whatever state they were in.
   *
   * Cascades to the paired hydrogen layer only on the master flag, for the
   * same reason: hydrogen child toggle state is preserved independently.
   *
   * The UI cascades child eye-button visual state separately; MoleculeController
   * does not dictate UI state — it only drives GPU visibility.
   */
  /**
   * Master toggle — triggers all children with the new value but does not lock
   * them. Children can be independently re-toggled after this call.
   *
   * What this does:
   *   master, atoms, bonds → all set to `visible`
   *   cartoon (polymer layers in cartoon mode) → set to `visible`
   *   hydrogen layer → master, atoms, bonds all set to `visible`
   *
   * After this call every child is in the same state as the master, but each
   * child's setter remains fully callable — state is not locked.
   */
  setSubsetVisible(layer: SubsetLayer, visible: boolean): void {
    // Set master + all child toggles to the new value
    this._setToggle(layer, "master", visible);
    this._setToggle(layer, "atoms", visible);
    this._setToggle(layer, "bonds", visible);

    // Cascade to cartoon ribbon ONLY for base polymer layers, not their hydrogen layers.
    // Toggling protein_h should never hide the cartoon mesh.
    if (this._isPolymerLayer(layer) && !layer.endsWith("_h")) {
      const base = layer as BaseSubsetLayer;
      this._cartoonLayerEnabled.set(base, visible);
    }

    // Cascade to paired hydrogen layer
    const hydrogenLayer = this._hydrogenLayerOf(layer);
    if (hydrogenLayer) {
      this._setToggle(hydrogenLayer, "master", visible);
      this._setToggle(hydrogenLayer, "atoms", visible);
      this._setToggle(hydrogenLayer, "bonds", visible);
      this._refreshSubsetAtomsGpu(hydrogenLayer);
      this._refreshSubsetBondsGpu(hydrogenLayer);
    }

    this._refreshSubsetAtomsGpu(layer);
    this._refreshSubsetBondsGpu(layer);
    this._handleCartoonMeshUpdate(layer);
    this._syncCartoonMeshRendererVisibility();
  }

  /**
   * Atom-sphere sub-toggle.
   * Shows/hides atom spheres independently of bond cylinders.
   * Master must be ON for this to have any visual effect.
   */
  setSubsetAtomsEnabled(layer: SubsetLayer, enabled: boolean): void {
    this._setToggle(layer, "atoms", enabled);
    this._refreshSubsetAtomsGpu(layer);
    // In cartoon mode, enabling atoms on a polymer layer also needs the renderer visible.
    this._syncCartoonMeshRendererVisibility();
  }

  /**
   * Cartoon-mesh sub-toggle — only meaningful for polymer layers in cartoon mode.
   * Hides/shows the CartoonRenderer ribbon independent of atom/bond state.
   */
  setSubsetCartoonEnabled(layer: SubsetLayer, enabled: boolean): void {
    if (!this.cartoonRenderer || this.currentRepresentation !== "cartoon")
      return;
    if (!this._isPolymerLayer(layer)) return;
    const base = layer.replace(/_h$/, "") as BaseSubsetLayer;
    this._cartoonLayerEnabled.set(base, enabled);
    // Show/hide the specific type mesh (protein ribbon, DNA coil, RNA coil independently).
    this.cartoonRenderer.setTypeVisible(base as any, enabled);
    // The group itself stays visible as long as at least one type is shown.
    const presentPolymerLayers = Array.from(CARTOON_POLYMER_LAYERS).filter(
      (pl) =>
        this.subsetIndices.has(pl) ||
        this.subsetIndices.has(`${pl}_h` as SubsetLayer),
    );
    const anyVisible = presentPolymerLayers.some(
      (pl) => this._cartoonLayerEnabled.get(pl) ?? true,
    );
    this.cartoonRenderer.mesh.visible = anyVisible;
  }

  /**
   * Bond sub-toggle.
   * Shows/hides bond cylinders independently of atom spheres.
   * Master must be ON for this to have any visual effect.
   * Bonds between two atoms of this layer are shown/hidden together.
   * Cross-layer bonds (e.g. ligand–protein) require both layers' bond toggle to be on.
   */
  setSubsetBondsEnabled(layer: SubsetLayer, enabled: boolean): void {
    this._setToggle(layer, "bonds", enabled);
    this._refreshSubsetBondsGpu(layer);
    this._syncCartoonMeshRendererVisibility();
  }

  // ── Internal GPU refresh ──────────────────────────────────────────────────

  /** Mutates toggleState for a given field, creating the entry if absent. */
  private _setToggle(
    layer: SubsetLayer,
    field: keyof SubsetToggleState,
    value: boolean,
  ): void {
    const state = this.toggleState.get(layer);
    if (state) {
      state[field] = value;
    } else {
      this.toggleState.set(layer, {
        master: true,
        atoms: true,
        bonds: true,
        [field]: value,
      });
    }
  }

  /**
   * Pushes atom-sphere instance matrices for `layer` to the GPU.
   *
   * Effective: master && atoms.
   *
   * In cartoon mode, polymer atom spheres respect the explicit toggle — if the
   * user enables them (e.g. protein atoms ON in cartoon mode), they will show
   * on top of the cartoon mesh. The cartoon mesh itself is a separate object
   * and is unaffected.
   */
  private _refreshSubsetAtomsGpu(layer: SubsetLayer): void {
    const indices = this.subsetIndices.get(layer);
    if (!indices || !this.atomRenderer) return;

    const state = this.toggleState.get(layer) ?? {
      master: true,
      atoms: true,
      bonds: true,
    };
    // Effective atom-sphere visibility = atoms flag only. The master toggle is a
    // "trigger all children" convenience — it cascades child flags but does not
    // gate them. Children are independently operative regardless of master state.
    const shouldShow = state.atoms;
    const mesh = this.atomRenderer.mesh;
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    const dummy = new THREE.Object3D();

    for (const i of indices) {
      this.atomSphereVisible[i] = shouldShow;
      if (shouldShow) {
        const atom = this.atoms[i];
        const el = atom.element.trim().toUpperCase();
        const baseRadius =
          (ELEMENT_RADII[el] ?? ELEMENT_RADII["DEFAULT"] ?? 0.4) *
          VISUAL_SCALE_FACTOR;
        dummy.position.set(atom.x, atom.y, atom.z);
        dummy.quaternion.identity();
        dummy.scale.setScalar(baseRadius * this.currentAtomScale);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      } else {
        mesh.setMatrixAt(i, zero);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    // Keep AtomRenderer's visibility mirror in sync so setScale skips hidden atoms.
    this.atomRenderer.syncVisibilityFlags(this.atomSphereVisible);
  }

  /**
   * Updates bondInstanceEnabled[] for `layer` and pushes to the GPU.
   *
   * Effective bond state: master && bonds.
   *
   * Bond visibility is fully independent of atom-sphere visibility, enabling
   * bonds-only rendering (atom spheres hidden, bonds visible).
   *
   * For cross-layer bonds (ligand bonded to protein), BOTH endpoint layers
   * must have their bond toggle on. This is a natural consequence of the
   * per-half-instance model: each half is owned by its endpoint's layer.
   */
  private _refreshSubsetBondsGpu(layer: SubsetLayer): void {
    const state = this.toggleState.get(layer) ?? {
      master: true,
      atoms: true,
      bonds: true,
    };
    // Effective bond visibility = bonds flag only (same rationale as atoms above).
    const enabled = state.bonds;
    const atomSet = new Set(this.subsetIndices.get(layer) ?? []);

    this.bondRenderer.setLayerBondEnabled(
      atomSet,
      enabled,
      this.bondInstanceEnabled,
    );
    this.bondRenderer.applyBondInstanceVisibility(this.bondInstanceEnabled);
  }

  /**
   * In cartoon mode, updates the cartoon mesh visibility when a polymer
   * layer's master toggle changes.
   */
  private _handleCartoonMeshUpdate(layer: SubsetLayer): void {
    if (!this.cartoonRenderer || this.currentRepresentation !== "cartoon")
      return;
    if (!this._isPolymerLayer(layer)) return;
    const base = layer.replace(/_h$/, "") as BaseSubsetLayer;
    // Update the individual type mesh visibility for this specific polymer layer.
    const typeEnabled = this._cartoonLayerEnabled.get(base) ?? true;
    this.cartoonRenderer.setTypeVisible(base as any, typeEnabled);
    // Update group visibility: visible when any present polymer type is enabled.
    const presentPolymerLayers = Array.from(CARTOON_POLYMER_LAYERS).filter(
      (pl) =>
        this.subsetIndices.has(pl) ||
        this.subsetIndices.has(`${pl}_h` as SubsetLayer),
    );
    const anyVisible = presentPolymerLayers.some(
      (pl) => this._cartoonLayerEnabled.get(pl) ?? true,
    );
    this.cartoonRenderer.mesh.visible = anyVisible;
  }

  /**
   * In cartoon mode, shows/hides the atom and bond renderer THREE.Mesh objects
   * based on whether any instance will actually be drawn. Prevents empty draw calls.
   * In non-cartoon modes the renderer meshes are always visible (controlled globally).
   */
  private _syncCartoonMeshRendererVisibility(): void {
    if (this.currentRepresentation !== "cartoon") return;
    const anyAtomVisible = this.atomSphereVisible.some((v) => v);
    const anyBondEnabled = this.bondInstanceEnabled.some((v) => v);
    this.atomRenderer.mesh.visible = anyAtomVisible;
    this.bondRenderer.mesh.visible = anyBondEnabled;
  }

  // ── Colour / opacity ──────────────────────────────────────────────────────

  setColorScheme(mode: "cpk" | "elemental" | "custom"): void {
    if (!this.atomRenderer || !this.bondRenderer) return;
    if (mode === "elemental") this.scheme = ELEMENT_COLORS;
    else if (mode === "custom")
      this.scheme = {
        C: 0xe0e0e0,
        O: 0xff00ff,
        H: 0x1a8ed0,
        N: 0x00ffff,
        S: 0xffff00,
      };
    else this.scheme = CPK_COLORS;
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
    const apply = (mat: THREE.MeshStandardMaterial) => {
      mat.opacity = v;
      mat.transparent = t;
      mat.needsUpdate = true;
    };
    apply(this.atomRenderer.mesh.material as THREE.MeshStandardMaterial);
    apply(this.bondRenderer.mesh.material as THREE.MeshStandardMaterial);
  }

  // ── Atom selection ────────────────────────────────────────────────────────

  handleAtomSelection = (index: number | null): void => {
    if (index === null || index === this.selectedAtom) {
      this.clearSelection();
      return;
    }
    this.highlightAtom(index);
  };

  private highlightAtom(index: number): void {
    // Guard: atoms may be empty if called during a dispose-reload cycle.
    if (!this.atomRenderer || index >= this.atoms.length) return;
    const mesh = this.atomRenderer.mesh;
    const color = new THREE.Color();
    // Restore the previous selection's original colour before highlighting the new atom.
    if (this.selectedAtom !== null && this.selectedAtom < this.atoms.length) {
      color.setHex(
        this.scheme[this.atoms[this.selectedAtom].element.toUpperCase()] ??
          0xffffff,
      );
      mesh.setColorAt(this.selectedAtom, color);
    }
    mesh.setColorAt(index, color.setHex(0xffff00));
    mesh.instanceColor!.needsUpdate = true;
    this.selectedAtom = index;
  }

  private clearSelection(): void {
    if (this.selectedAtom === null) return;
    // Guard: selectedAtom may reference an index from a previously loaded molecule
    // whose atoms array has since been cleared by dispose().
    if (!this.atomRenderer || this.selectedAtom >= this.atoms.length) {
      this.selectedAtom = null;
      return;
    }
    this.atomRenderer.mesh.setColorAt(
      this.selectedAtom,
      new THREE.Color(
        this.scheme[this.atoms[this.selectedAtom].element.toUpperCase()] ??
          0xffffff,
      ),
    );
    this.atomRenderer.mesh.instanceColor!.needsUpdate = true;
    this.selectedAtom = null;
  }

  // ── Utilities ─────────────────────────────────────────────────────────────

  /** True when `layer` or its base is a cartoon polymer layer. */
  private _isPolymerLayer(layer: SubsetLayer): boolean {
    const base = layer.replace(/_h$/, "") as BaseSubsetLayer;
    return CARTOON_POLYMER_LAYERS.has(base);
  }

  /** Returns the hydrogen layer for a base layer, or null if it's already a hydrogen layer. */
  private _hydrogenLayerOf(layer: SubsetLayer): SubsetLayer | null {
    if (layer.endsWith("_h")) return null;
    const hLayer = `${layer}_h` as SubsetLayer;
    return this.subsetIndices.has(hLayer) ? hLayer : null;
  }

  /** True if any CARTOON_POLYMER_LAYERS base layer has master=true. */
  /**
   * @deprecated master flag no longer gates GPU visibility (removed to allow independent
   * child toggles). Retained only for documentation; no current call sites.
   * Safe to remove once confirmed stable.
   */
  private _anyPolymerMasterVisible(): boolean {
    return Array.from(CARTOON_POLYMER_LAYERS).some(
      (pl) => this.toggleState.get(pl)?.master ?? false,
    );
  }

  /**
   * Releases all GPU resources and stops the trajectory player.
   * Called by World before constructing a new MoleculeController.
   */
  dispose(): void {
    this.trajectoryPlayer?.stop();
    // Nulling trajectoryPlayer prevents stale tick() refs from doing work after disposal.
    (this as any).trajectoryPlayer = null;

    if (this.cartoonRenderer) {
      this.group.remove(this.cartoonRenderer.mesh);
      this.cartoonRenderer.dispose();
      this.cartoonRenderer = null;
    }

    this.ssPerResidue = null;
    this.atoms = [];
    this.centeredAtoms = [];
    this.bonds = [];
    this.atomLayer = [];
    this.atomSphereVisible = [];
    this.bondInstanceEnabled = [];
    this.subsetIndices.clear();
    this.toggleState.clear();
    this._cartoonLayerEnabled.clear();
    this.selectedAtom = null;

    this.group.clear(); // removes atomRenderer.mesh and bondRenderer.mesh from scene
    this.parser.dispose();
  }
}
