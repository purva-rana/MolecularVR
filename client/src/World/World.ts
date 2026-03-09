import * as THREE from "three";
import { VRButton } from 'three/addons/webxr/VRButton.js';
import GUI from 'lil-gui';

import { createCamera } from "./systems/camera";
import { createRenderer } from "./systems/renderer";
import { createLights } from "./systems/lights";
import { Loop } from "./Loop";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

import { Cube } from "../components/Cube";
import { AtomCloud } from "../components/AtomCloud";

export class World {
  private camera: THREE.PerspectiveCamera;
  private scene: THREE.Scene;
  private renderer: THREE.WebGLRenderer;
  private loop: Loop;
  private controls: OrbitControls;
  private gui: GUI;

  constructor(container: HTMLElement) {
    this.camera = createCamera();
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x202020);
    this.renderer = createRenderer();
    container.append(this.renderer.domElement);

    //vr button
    document.body.appendChild(VRButton.createButton(this.renderer));

    //gui
    this.gui = new GUI({title: 'MolecularVR Controls'});

    this.loop = new Loop(this.camera, this.scene, this.renderer);

    // Controls
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.05;
    // Add controls to loop so damping works
    this.loop.updatables.push(this.controls);

    // Lights setup
    const { ambient, directional } = createLights();
    this.scene.add(ambient, directional);

    // Window Resizer
    window.addEventListener("resize", () => this.onResize());

    this.createWorldObjects();
  }

  createWorldObjects() {
    // Creating Cube
    const cube = new Cube();
    cube.mesh.position.set(0, 1.6, -2);
    this.scene.add(cube.mesh);
    this.loop.updatables.push(cube);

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
    this.gui.add(cube.mesh, 'visible').name('Show Cube');
  }

  start() {
    this.loop.start();
  }

  onResize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }
}
