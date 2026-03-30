import * as THREE from "three";
import { parseWithMolstar } from "../molstar/molstarParser";
import { atomsToFloat32 } from "../utils/pdbParser";
import { computeCentroid } from "../utils/computeCentroid";
import { AtomRenderer } from "../renderer/AtomRenderer";
import { BondRenderer } from "../renderer/BondRenderer";
import type { Atom, Bond } from "../molstar/molstarUtils";

export class MoleculeController {
  private scene: THREE.Scene;

  private atoms: Atom[] = [];
  private bonds: Bond[] = [];

  private atomRenderer!: AtomRenderer;
  private bondRenderer!: BondRenderer;

  public group = new THREE.Group();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.scene.add(this.group);
  }

  async loadFromFile(file: File) {
    const result = await parseWithMolstar(file);

    this.atoms = result.atoms;
    this.bonds = result.bonds;

    const positions = atomsToFloat32(this.atoms);
    const elements = this.atoms.map((a) => a.element);

    this.atomRenderer = new AtomRenderer(positions, elements);
    this.bondRenderer = new BondRenderer(this.atoms, this.bonds);

    this.group.clear();
    this.group.add(this.atomRenderer.mesh, this.bondRenderer.mesh);

    this.centerMolecule(positions);
  }

  private centerMolecule(positions: Float32Array) {
    const center = computeCentroid(positions);
    this.atomRenderer.mesh.position.sub(center);
    this.bondRenderer.mesh.position.sub(center);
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
}