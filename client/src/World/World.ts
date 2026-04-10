import * as THREE from "three";
import { VRButton } from "three/addons/webxr/VRButton.js";

import { createCamera } from "./baseComponents/camera";
import { createRenderer } from "./baseComponents/renderer";
import { createLights } from "./baseComponents/lights";
import { Loop } from "./Loop";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

import { MoleculeController } from "./MoleculeController";
// import { Cube } from "../components/Cube";
import { InteractionSystem } from "./InteractionSystem";
import { UISystem } from "../ui/UISystem";
import { KeyboardSystem } from "./KeyboardSystem";
// import { MolecularUIPanel } from "../ui/MolecularUIPanel";

export class World {
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private loop: Loop;
  private controls: OrbitControls;
  private keyboard: KeyboardSystem;

  private moleculeController!: MoleculeController;
  private interaction!: InteractionSystem;
  private ui!: UISystem;

  private ambient!: THREE.AmbientLight;
  private hemi!: THREE.HemisphereLight;
  private keyLight!: THREE.DirectionalLight;

  private VRButton!: HTMLElement;
  private onResizeBound = () => this.onResize();
  // private uiPanel!: MolecularUIPanel;

  constructor(container: HTMLElement) {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x202020); // #202020 is a dark gray, good for contrast with molecular colors , #dadada is a lighter gray that also works well

    this.camera = createCamera();
    this.renderer = createRenderer();
    container.append(this.renderer.domElement);

    //vr button
    this.VRButton = VRButton.createButton(this.renderer);
    document.body.appendChild(this.VRButton);

    this.loop = new Loop(this.camera, this.scene, this.renderer);

    // Controls
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.05;
    this.loop.updatables.push(this.controls);

    // Keyboard system
    this.keyboard = new KeyboardSystem();

    // Lights setup
    const { ambient, hemi, keyLight, fillLight, backLight } = createLights();
    this.ambient = ambient;
    this.hemi = hemi;
    this.keyLight = keyLight;
    keyLight.castShadow = true;
    this.scene.add(ambient, hemi, keyLight, fillLight, backLight);

    // Window Resizer
    window.addEventListener("resize", this.onResizeBound);

    this.init(container);
  }

  private async init(container: HTMLElement) {
    this.moleculeController = new MoleculeController(this.scene);

    // Fetch molecule file
    const response = await fetch("abeta_10ns.gro");
    const blob = await response.blob();
    const file = new File([blob], "abeta_10ns.gro");

    // Load molecule
    await this.moleculeController.loadFromFile(file);

    // Initialize interaction system
    this.interaction = new InteractionSystem(
      this.camera,
      this.renderer.domElement,
    );

    this.interaction.initialize(
      // this.moleculeController.getAtoms(),
      this.moleculeController.getAtomRenderer().mesh,
      (index) => {
        this.moleculeController.handleAtomSelection(index);

        this.ui.updateInfoPanel(index, this.moleculeController.getAtoms());
      },
    );

    // XR controller setup
    const xrController = this.renderer.xr.getController(0);
    this.interaction.initXRController(xrController);
    this.scene.add(xrController);

    // ui manager (DOM)
    this.ui = new UISystem(container, this.moleculeController, this.scene, {
      ambient: this.ambient,
      hemi: this.hemi,
      keyLight: this.keyLight,
    });
    this.ui.init();

    // ── Dual-mode: swap DOM ↔ in-world UI on XR session events ───────────────
    this.renderer.xr.addEventListener("sessionstart", () => {
      // Hide Tweakpane + DOM overlays — they're invisible inside a headset.
      // The three-mesh-ui panel (MolecularUIPanel, phase 2) takes over here.
      this.ui.setDOMPanelVisible(false);

      // Disable orbit controls — XR has its own locomotion
      //      // If you have a three-mesh-ui panel, detach from camera → world space
      // const meshPanel = this.ui.getMeshUIPanel();
      // if (meshPanel) {
      //   this.scene.attach(meshPanel);
      //   meshPanel.position.set(1.4, 1.3, -1.8);   // right of molecule, eye height
      //   meshPanel.rotation.y = -0.3;
      // }
      this.controls.enabled = false;
    });

    this.renderer.xr.addEventListener("sessionend", () => {
      this.ui.setDOMPanelVisible(true);
      this.controls.enabled = true;

      //      const meshPanel = this.ui.getMeshUIPanel();
      // if (meshPanel) {
      //   this.camera.attach(meshPanel);
      //   meshPanel.position.set(0.38, 0.02, -0.8); // screen-space right
      //   meshPanel.rotation.set(0, 0, 0);
      // }
    });

    this.keyboard.register("f", () => this.ui.toggleFullscreen());

    const ROT_SPEED = 0.05;

    this.keyboard.register("arrowup", () => {
      this.moleculeController.rotate("x", -ROT_SPEED);
    });

    this.keyboard.register("arrowdown", () => {
      this.moleculeController.rotate("x", ROT_SPEED);
    });

    this.keyboard.register("arrowleft", () => {
      this.moleculeController.rotate("y", -ROT_SPEED);
    });

    this.keyboard.register("arrowright", () => {
      this.moleculeController.rotate("y", ROT_SPEED);
    });

    //orbit controls target to center
    this.controls.target.set(0, 0, 0);
    this.controls.update();

    /* Example cube to test interaction system, can be removed later 
    const cube = new Cube();
    cube.mesh.position.set(0, 1.6, -2);
    this.scene.add(cube.mesh);
    this.loop.updatables.push(cube);
    this.gui.add(cube.mesh, "visible").name("Show Cube");
    */
  }

  start(): void {
    this.loop.start();
    console.log(this.scene.children);
  }

  onResize(): void {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }

  // Clean up resources and event listeners when the world is disposed
  dispose(): void {
    this.loop.stop();
    this.interaction?.dispose();
    this.keyboard?.dispose();
    this.moleculeController?.dispose();
    this.ui?.dispose();
    this.controls.dispose();
    this.renderer.dispose();
    this.VRButton?.remove();
    window.removeEventListener("resize", this.onResizeBound);
  }
}
