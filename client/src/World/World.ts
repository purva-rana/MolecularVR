import * as THREE from "three";
import { VRButton } from "three/addons/webxr/VRButton.js";
import GUI from "lil-gui";

import { createCamera } from "./systems/camera";
import { createRenderer } from "./systems/renderer";
import { createLights } from "./systems/lights";
import { Loop } from "./Loop";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { UIManager } from "../ui/UIManager";

// import { Cube } from "../components/Cube";
import { atomsToFloat32 } from "../utils/pdbParser";
import { AtomRenderer } from "../renderer/AtomRenderer";
import { BondRenderer } from "../renderer/BondRenderer";
import { computeCentroid } from "../utils/computeCentroid";
import { parseWithMolstar } from "../molstar/molstarParser";
import type { Atom, Bond } from "../molstar/molstarUtils";
import { ELEMENT_COLORS, CPK_COLORS } from "../utils/elementProperties";
// import { TrajectoryController } from "../utils/trajectoryController";
// import { parseTopologyAndTrajectory } from "../molstar/molstarTrajectory";
// import { extractFrames } from "../molstar/extractFrames";

// import { AtomCloud } from "../components/AtomCloud";

export class World {
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private loop: Loop;
  private controls: OrbitControls;
  private gui: GUI;
  private raycaster = new THREE.Raycaster();
  private mouse = new THREE.Vector2();

  private moleculeGroup!: THREE.Group;
  private atoms: Atom[] = [];
  private bonds: Bond[] = [];
  private atomRenderer!: AtomRenderer;
  private bondRenderer!: BondRenderer;
  // private elements: string[] = [];
  private selectedAtom: number | null = null;

  private ambient!: THREE.AmbientLight;
  private hemi!: THREE.HemisphereLight;
  private keyLight!: THREE.DirectionalLight;

  private scheme: Record<string, number> = CPK_COLORS;
  private ui!: UIManager;
  private infoPanel!: HTMLDivElement;
  private fullscreenBtn!: HTMLButtonElement;

  // private trajectoryController!: TrajectoryController;
  // private frames: Float32Array[] = [];

  constructor(container: HTMLElement) {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x202020); // #202020 is a dark gray, good for contrast with molecular colors , #dadada is a lighter gray that also works well

    this.camera = createCamera();
    this.renderer = createRenderer();
    container.append(this.renderer.domElement);

    //vr button
    document.body.appendChild(VRButton.createButton(this.renderer));

    //gui
    this.gui = new GUI({ title: "MolecularVR Controls" });
    //ui manager
    this.ui = new UIManager(container);

    this.loop = new Loop(this.camera, this.scene, this.renderer);

    // Controls
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.05;
    this.loop.updatables.push(this.controls);

    // Lights setup
    const { ambient, hemi, keyLight, fillLight, backLight } = createLights();
    this.ambient = ambient;
    this.hemi = hemi;
    this.keyLight = keyLight;
    keyLight.castShadow = true;
    this.scene.add(ambient, hemi, keyLight, fillLight, backLight);
    // keyLight.position.copy(this.camera.position);

    // Window Resizer
    window.addEventListener("resize", () => this.onResize());

    window.addEventListener("keydown", (e) => {
      if (e.key === "f") this.toggleFullscreen();

      if (!this.moleculeGroup) return;

      const speed = 0.05;

      if (e.key === "ArrowUp") {
        this.moleculeGroup.rotation.x -= speed;
      }
      if (e.key === "ArrowDown") {
        this.moleculeGroup.rotation.x += speed;
      }
      if (e.key === "ArrowLeft") {
        this.moleculeGroup.rotation.y -= speed;
      }
      if (e.key === "ArrowRight") {
        this.moleculeGroup.rotation.y += speed;
      }
    });

    this.init();
  }

  private async init() {
    await this.createWorldObjects();

    this.fullscreenBtn = this.ui.createFullscreenButton(() =>
      this.toggleFullscreen(),
    );
    this.infoPanel = this.ui.createInfoPanel();

    this.gui
      .add(this.uiState, "theme", ["dark", "light"])
      .name("Theme")
      .onChange((value: "dark" | "light") => {
        this.setTheme(value);
      });

    this.gui
      .add(this.uiState, "representation", ["spacefill", "ball-stick"])
      .name("Representation")
      .onChange((value: "spacefill" | "ball-stick") => {
        this.setRepresentation(value);
      });

    this.gui
      .add(this.uiState, "colorScheme", ["cpk", "elemental", "custom"])
      .name("Color Scheme")
      .onChange((value: "cpk" | "elemental" | "custom") => {
        this.setColorScheme(value);
      });

    window.addEventListener("pointerdown", this.handlePointerDown);
  }

  private async createWorldObjects() {
    // const exitButtonGeometry = new THREE.PlaneGeometry(0.2, 0.1);
    // const exitButtonMaterial = new THREE.MeshBasicMaterial({color: 0xff0000})
    // const exitButton = new THREE.Mesh(exitButtonGeometry, exitButtonMaterial);

    // exitButton.position.set(0, 1.5, -1.5);
    // exitButton.visible = false;
    // this.scene.add(exitButton);

    // this.renderer.xr.addEventListener('sessionstart', ()=> {exitButton.visible = true});
    // this.renderer.xr.addEventListener('sessionend', ()=> {exitButton.visible = false});
    // Creating Cube
    // const cube = new Cube();
    // cube.mesh.position.set(0, 1.6, -2);
    // this.scene.add(cube.mesh);
    // this.loop.updatables.push(cube);
    // this.gui.add(cube.mesh, "visible").name("Show Cube");

    try {
      const topologyFile = await fetch("1UBQ.cif");
      if (!topologyFile.ok) throw new Error("Failed to load");

      const topologyBlob = await topologyFile.blob();
      const topologyFileObj = new File([topologyBlob], "1UBQ.cif");

      // const trajectoryFile = await fetch("abeta_10ns.xtc");
      // if (!trajectoryFile.ok) throw new Error("Failed to load");

      // const trajectoryBlob = await trajectoryFile.blob();
      // const trajectoryFileObj = new File([trajectoryBlob], "abeta_10ns.xtc");

      // const { atoms, bonds, trajectory } = await parseTopologyAndTrajectory(
      //   topologyFileObj,
      //   trajectoryFileObj,
      // );
      // this.atoms = atoms;
      // this.bonds = bonds;

      const result = await parseWithMolstar(topologyFileObj);
      this.atoms = result.atoms;
      this.bonds = result.bonds;

      const positions = atomsToFloat32(this.atoms);
      const elements = this.atoms.map((a) => a.element);
      this.atomRenderer = new AtomRenderer(positions, elements);
      this.bondRenderer = new BondRenderer(this.atoms, this.bonds);
      // this.scene.add(this.atomRenderer.mesh);
      // this.loop.updatables.push(atomRenderer);

      this.moleculeGroup = new THREE.Group();
      // this.moleculeGroup.rotation.order = "YXZ";

      this.moleculeGroup.add(this.atomRenderer.mesh);
      this.moleculeGroup.add(this.bondRenderer.mesh);

      this.scene.add(this.moleculeGroup);

      this.gui.add(this.atomRenderer.mesh, "visible").name("Show Atoms");
      this.gui.add(this.bondRenderer.mesh, "visible").name("Show Bonds");
      // this.elements = elements;

      /*this.frames = extractFrames(trajectory);
      this.trajectoryController = new TrajectoryController(
        this.frames,
        this.atomRenderer.mesh,
      );

      this.loop.updatables.push({
        update: () => this.trajectoryController.update(),
      });

      this.gui.add({ play: () => this.trajectoryController.play() }, "play");
      this.gui.add({ pause: () => this.trajectoryController.pause() }, "pause");
      */

      const center = computeCentroid(positions);
      // this.moleculeGroup.position.sub(center);
      this.atomRenderer.mesh.position.sub(center);
      this.bondRenderer.mesh.position.sub(center);

      //orbit controls target to center
      this.controls.target.set(0, 0, 0);
      this.controls.update();
      console.log(this.moleculeGroup.position);

      console.log(`Loaded ${this.atoms.length} atoms`);

      this.setRepresentation("spacefill");
    } catch (error) {
      console.error("Error loading topology file:", error);
    }
  }

  private async exitXR() {
    const session = this.renderer.xr.getSession();
    if (session) {
      try {
        await session.end();
        console.log("XR session ended successfully");
      } catch (error) {
        console.log("Error ending XR session: ", error);
      }
    }
  }

  private handlePointerDown = (event: PointerEvent) => {
    this.onPointerDown(event);
  };

  private onPointerDown(event: PointerEvent) {
    this.mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
    this.mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;

    this.raycaster.setFromCamera(this.mouse, this.camera);

    const intersects = this.raycaster.intersectObject(this.moleculeGroup, true);

    if (intersects.length > 0) {
      const intersection = intersects[0];

      if (
        intersection.object === this.atomRenderer.mesh &&
        intersection.instanceId !== undefined
      ) {
        this.onAtomSelected(intersection.instanceId);
      }
    }
  }

  private onAtomSelected(index: number) {
    if (this.selectedAtom === index) {
      this.clearSelection();
      return;
    }
    this.highlightAtom(index);
  }

  private clearSelection() {
    if (this.selectedAtom === null) return;

    const mesh = this.atomRenderer.mesh;
    const color = new THREE.Color();

    const prev = this.selectedAtom;
    const element = this.atoms[prev].element;

    color.setHex(this.scheme[element] ?? 0xffffff);
    mesh.setColorAt(prev, color);

    mesh.instanceColor!.needsUpdate = true;

    this.selectedAtom = null;
    this.infoPanel.style.display = "none";
  }

  private highlightAtom(index: number) {
    const mesh = this.atomRenderer.mesh;
    const color = new THREE.Color();

    // reset previous
    if (this.selectedAtom !== null) {
      const prev = this.selectedAtom;
      const element = this.atoms[prev].element;
      color.setHex(this.scheme[element] ?? 0xffffff);
      mesh.setColorAt(prev, color);
    }

    // highlight new
    color.setHex(0xffff00);
    mesh.setColorAt(index, color);

    mesh.instanceColor!.needsUpdate = true;

    this.selectedAtom = index;
    const atom = this.atoms[index];
    this.infoPanel.textContent = `Element ${index}: ${atom.element}`;
    this.infoPanel.style.display = "block";
  }

  private uiState = {
    theme: "dark",
    representation: "spacefill",
    colorScheme: "cpk",
  };

  private setRepresentation(mode: "spacefill" | "ball-stick") {
    this.uiState.representation = mode;

    this.atomRenderer.mesh.visible = true;
    this.bondRenderer.mesh.visible = mode === "ball-stick";

    if (mode === "spacefill") {
      this.atomRenderer.setScale(0.8);
    } else if (mode === "ball-stick") {
      this.atomRenderer.setScale(0.3);
    }
  }

  setTheme(mode: "dark" | "light") {
    this.uiState.theme = mode;

    if (mode === "dark") {
      this.scene.background = new THREE.Color(0x202020);

      this.ambient.intensity = 0.4;
      this.hemi.intensity = 0.5;
      this.keyLight.intensity = 1.2;
    }

    if (mode === "light") {
      this.scene.background = new THREE.Color(0xe8eef5);
      this.ambient.intensity = 0.8;
      this.hemi.intensity = 0.7;
      this.keyLight.intensity = 1.5;
    }
  }

  setColorScheme(mode: "cpk" | "elemental" | "custom") {
    this.uiState.colorScheme = mode;

    // let scheme: Record<string, number>;
    // this.scheme = {};
    if (mode === "elemental") {
      this.scheme = ELEMENT_COLORS;
    } else if (mode === "custom") {
      this.scheme = {
        C: 0xe0e0e0, // white
        O: 0xff00ff, // magenta
        H: 0x1a8ed0, // green
        N: 0x00ffff, // cyan
        S: 0xffff00, // yellow
      };
    } else {
      this.scheme = CPK_COLORS;
    }

    this.atomRenderer.setColorScheme(
      this.atoms.map((a) => a.element),
      this.scheme,
    );
    this.bondRenderer.updateColors(this.atoms, this.scheme);
  }

  toggleFullscreen() {
    const elem = document.documentElement;

    if (!document.fullscreenElement) {
      this.fullscreenBtn.textContent = "Exit Fullscreen";
      elem.requestFullscreen().catch((err) => {
        console.error("Fullscreen error:", err);
      });
    } else {
      this.fullscreenBtn.textContent = "Enter Fullscreen";
      document.exitFullscreen();
    }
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
