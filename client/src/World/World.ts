import * as THREE from "three";
import { VRButton } from "three/addons/webxr/VRButton.js";
import GUI from "lil-gui";

import { createCamera } from "./systems/camera";
import { createRenderer } from "./systems/renderer";
import { createLights } from "./systems/lights";
import { Loop } from "./Loop";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

import { Cube } from "../components/Cube";
import { atomsToFloat32 } from "../utils/pdbParser";
import { AtomRenderer } from "../renderer/AtomRenderer";
import { BondRenderer } from "../renderer/BondRenderer";
import { computeCentroid } from "../utils/computeCentroid";
import { parseWithMolstar } from "../molstar/molstarParser";
// import { AtomCloud } from "../components/AtomCloud";

export class World {
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private loop: Loop;
  private controls: OrbitControls;
  private gui: GUI;

  constructor(container: HTMLElement) {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x202020);

    this.camera = createCamera();
    this.renderer = createRenderer();
    container.append(this.renderer.domElement);

    //vr button
    document.body.appendChild(VRButton.createButton(this.renderer));

    //gui
    this.gui = new GUI({ title: "MolecularVR Controls" });

    this.loop = new Loop(this.camera, this.scene, this.renderer);

    // Controls
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.05;
    this.loop.updatables.push(this.controls);

    // Lights setup
    const { ambient, hemi, keyLight, fillLight, backLight } = createLights();
    this.scene.add(ambient, hemi, keyLight, fillLight, backLight);
    // keyLight.position.copy(this.camera.position);

    // Window Resizer
    window.addEventListener("resize", () => this.onResize());

    this.init();
  }

  private async init() {
    await this.createWorldObjects();
  }

  private async createWorldObjects() {
    // Creating Cube
    const cube = new Cube();
    cube.mesh.position.set(0, 1.6, -2);
    this.scene.add(cube.mesh);
    this.loop.updatables.push(cube);
    this.gui.add(cube.mesh, "visible").name("Show Cube");

    try {
      const response = await fetch("/1UBQ.pdb");
      if (!response.ok) throw new Error("Failed to load");

      // const pdbText = await response.text();
      // const atoms = parsePDB(pdbText);

      const blob = await response.blob();
      const file = new File([blob], "1UBQ.pdb");

      const result = await parseWithMolstar(file);

      const atoms = result.atoms;
      const bonds = result.bonds;

      const positions = atomsToFloat32(atoms);
      const elements = atoms.map((a) => a.element);

      // console.log("Parsed Atoms:", atoms);
      console.log("Elements:", elements);

      const atomRenderer = new AtomRenderer(positions, elements);
      this.scene.add(atomRenderer.mesh);
      // this.loop.updatables.push(atomRenderer);
      this.gui.add(atomRenderer.mesh, "visible").name("Show Atoms");

      const bondRenderer = new BondRenderer(atoms, bonds);
      this.scene.add(bondRenderer.group);
      this.gui.add(bondRenderer.group, "visible").name("Show Bonds");

      const center = computeCentroid(positions);
      atomRenderer.mesh.position.sub(center);
      bondRenderer.group.position.sub(center);

      //orbit controls target to center
      this.controls.target.set(0, 0, 0);
      this.controls.update();

      console.log(`Loaded ${atoms.length} atoms`);
    } catch (error) {
      console.error("Error loading PDB file:", error);
    }

    /*
    // Creating Atoms
    // const atoms = new AtomCloud(50000);
    // this.scene.add(atoms.mesh);
    // this.loop.updatables.push(atoms);

    // A. Background Cloud (Blue, huge spread, many particles)
    const bgCloud = new AtomCloud(10000, '#3a7bbd', 100);
    this.scene.add(bgCloud.mesh);
    this.loop.updatables.push(bgCloud);

    // B. Core Cloud (Red, tight cluster)
    const coreCloud = new AtomCloud(2000, '#fb80c6', 20);
    this.scene.add(coreCloud.mesh);
    this.loop.updatables.push(coreCloud);

    // C. Highlight Cloud (Gold, medium spread)
    const goldCloud = new AtomCloud(500, '#ffd700', 40);
    this.scene.add(goldCloud.mesh);
    this.loop.updatables.push(goldCloud);

    const cloudsFolder = this.gui.addFolder('Atom Clouds');
    cloudsFolder.add(bgCloud.mesh, 'visible').name('Background Cloud');
    cloudsFolder.add(coreCloud.mesh, 'visible').name('Core Cloud');
    cloudsFolder.add(goldCloud.mesh, 'visible').name('Highlight Cloud');
    */
  }

  start() {
    this.loop.start();
    console.log(this.scene.children);
  }

  onResize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }
}
