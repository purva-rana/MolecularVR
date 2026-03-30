import * as THREE from "three";
import { VRButton } from "three/addons/webxr/VRButton.js";
import GUI from "lil-gui";

import { createCamera } from "./systems/camera";
import { createRenderer } from "./systems/renderer";
import { createLights } from "./systems/lights";
import { Loop } from "./Loop";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { UIManager } from "../ui/UIManager";

import { ELEMENT_COLORS, CPK_COLORS } from "../utils/elementProperties";
import { MoleculeController } from "./MoleculeController";
import { Cube } from "../components/Cube";
import { InteractionSystem } from "./InteractionSystem";

export class World {
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private loop: Loop;
  private controls: OrbitControls;
  private gui: GUI;

  private moleculeController!: MoleculeController;
  private interaction!: InteractionSystem;

  private ambient!: THREE.AmbientLight;
  private hemi!: THREE.HemisphereLight;
  private keyLight!: THREE.DirectionalLight;

  private scheme: Record<string, number> = CPK_COLORS;
  private ui!: UIManager;
  private infoPanel!: HTMLDivElement;
  private fullscreenBtn!: HTMLButtonElement;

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
    this.moleculeController = new MoleculeController(this.scene);

    // Fetch molecule file
    const response = await fetch("1UBQ.cif");
    const blob = await response.blob();
    const file = new File([blob], "1UBQ.cif");

    // Load molecule
    await this.moleculeController.loadFromFile(file);

    //orbit controls target to center
    this.controls.target.set(0, 0, 0);
    this.controls.update();

    // Initialize interaction system
    this.interaction = new InteractionSystem(
      this.camera,
      this.renderer.domElement,
    );

    this.interaction.initialize(
      this.moleculeController.getAtoms(),
      this.moleculeController.getAtomRenderer().mesh,
      (index) => {
        console.log("Selected atom:", index);
      },
    );

    this.fullscreenBtn = this.ui.createFullscreenButton(() =>
      this.toggleFullscreen(),
    );
    this.infoPanel = this.ui.createInfoPanel();
    /*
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
    */
    const cube = new Cube();
    cube.mesh.position.set(0, 1.6, -2);
    this.scene.add(cube.mesh);
    this.loop.updatables.push(cube);
    this.gui.add(cube.mesh, "visible").name("Show Cube");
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

  /*private uiState = {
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
  */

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
