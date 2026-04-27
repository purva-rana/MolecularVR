import * as THREE from "three";
import { MolstarParser } from "../molstar/molstarParser";
import { computeCentroid } from "../utils/computeCentroid";
import { AtomRenderer } from "../renderer/AtomRenderer";
import { BondRenderer } from "../renderer/BondRenderer";
import type { Atom, Bond } from "../molstar/molstarUtils";
import { TrajectoryPlayer } from "./TrajectoryPlayer";
import type { TrajectoryFrame } from "./TrajectoryPlayer";
import { atomsToFloat32 } from "../molstar/molstarUtils";
import { CPK_COLORS, ELEMENT_COLORS } from "../utils/elementProperties";

export class MoleculeController {
  private scene: THREE.Scene;
  private parser = new MolstarParser();

  private atoms: Atom[] = [];
  private bonds: Bond[] = [];

  private atomRenderer!: AtomRenderer;
  private bondRenderer!: BondRenderer;
  private trajectoryPlayer!: TrajectoryPlayer;

  private selectedAtom: number | null = null;
  private scheme: Record<string, number> = CPK_COLORS;

  public group = new THREE.Group();
  public centroid = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.scene.add(this.group);
  }

  async loadFromFile(file: File) {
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

    this.setRepresentation("spacefill");
    this.setColorScheme("cpk");
  }

  async loadTrajectoryFromJSON(url: string) {
    const res = await fetch(url);
    const data = await res.json();

    const frames = data.frames.map((f: any) => ({
      frameIndex: f.frameIndex,
      coordinates: new Float32Array(f.coordinates),
    }));

    this.trajectoryPlayer = new TrajectoryPlayer(
      this.atomRenderer,
      this.bondRenderer,
      this.centroid
    );

    this.trajectoryPlayer.loadFrames(frames);

    console.log(`[MoleculeController] Loaded ${frames.length} frames`);
  }

  // Load pre-decoded TrajectoryFrames directly (from SessionManager.fetchTrajectoryFrames).
  loadTrajectoryFromFrames(frames: TrajectoryFrame[]): void {
    this.trajectoryPlayer = new TrajectoryPlayer(
      this.atomRenderer,
      this.bondRenderer,
      this.centroid
    );
    this.trajectoryPlayer.loadFrames(frames);
    console.log(`[MoleculeController] Loaded ${frames.length} frames from server`);
  }

  // async loadTrajectory(topologyFile: File, trajectoryFile: File) {
  //   const result = await this.parser.parseTrajectory(topologyFile, trajectoryFile);

  //   this.atoms = result.atoms;
  //   this.bonds = result.bonds;

  //   const positions = atomsToFloat32(this.atoms);
  //   const elements = this.atoms.map((a) => a.element);

  //   this.atomRenderer = new AtomRenderer(positions, elements);
  //   this.bondRenderer = new BondRenderer(this.atoms, this.bonds);

  //   this.group.clear();
  //   this.group.add(this.atomRenderer.mesh, this.bondRenderer.mesh);

  //   this.centerMolecule(positions);

  //   // Initialize trajectory player
  //   this.trajectoryPlayer = new TrajectoryPlayer(
  //     this.atomRenderer,
  //     this.bondRenderer,
  //     this.centroid
  //   );
  //   if (frames.length > 0) {
  //     this.trajectoryPlayer.loadFrames(result.frames);
  //   }
  //   // this.trajectoryPlayer.loadFrames(result.frames);

  //   this.setRepresentation("spacefill");
  //   this.setColorScheme("cpk");

  //   console.log(`[MoleculeController] Trajectory loaded with ${result.frames.length} frames`);
  // }

  private centerMolecule(positions: Float32Array) {
    const center = computeCentroid(positions);
    this.atomRenderer.mesh.position.sub(center);
    this.bondRenderer.mesh.position.sub(center);
  }

  getAtoms() { return this.atoms; }

  getAtomRenderer() { return this.atomRenderer; }

  getBondRenderer() { return this.bondRenderer; }

  getTrajectoryPlayer() { return this.trajectoryPlayer; }

  rotate(axis: "x" | "y" | "z", angle: number) {
    if (!this.group) return;
    this.group.rotation[axis] += angle;
  }

  setRepresentation(mode: "spacefill" | "ball-stick") {
    if (!this.atomRenderer || !this.bondRenderer) return;

    this.atomRenderer.mesh.visible = true;
    this.bondRenderer.mesh.visible = mode === "ball-stick";

    this.atomRenderer.setScale(mode === "spacefill" ? 1.0 : 0.4);
  }

  setColorScheme(mode: "cpk" | "elemental" | "custom") {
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

  setVisibility(type: "atoms" | "bonds", visible: boolean) {
    if (!this.atomRenderer || !this.bondRenderer) return;

    if (type === "atoms") {
      this.atomRenderer.mesh.visible = visible;
    }

    if (type === "bonds") {
      this.bondRenderer.mesh.visible = visible;
    }
  }

  handleAtomSelection = (index: number | null) => {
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

  private highlightAtom(index: number) {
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

  private clearSelection() {
    if (this.selectedAtom === null) return;

    const mesh = this.atomRenderer.mesh;
    const element = this.atoms[this.selectedAtom].element.toUpperCase();
    const color = new THREE.Color(this.scheme[element] ?? 0xffffff);
    mesh.setColorAt(this.selectedAtom, color);

    mesh.instanceColor!.needsUpdate = true;
    this.selectedAtom = null;
  }

  dispose() {
    this.parser.dispose();
  }
}
