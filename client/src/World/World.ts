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

export class World {
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private loop: Loop;
  private controls: OrbitControls;
  private keyboard: KeyboardSystem;

  private moleculeController!: MoleculeController;
  private interaction!: InteractionSystem;

  private ambient!: THREE.AmbientLight;
  private hemi!: THREE.HemisphereLight;
  private keyLight!: THREE.DirectionalLight;

  private ui!: UISystem;

  constructor(container: HTMLElement) {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x202020); // #202020 is a dark gray, good for contrast with molecular colors , #dadada is a lighter gray that also works well

    this.camera = createCamera();
    this.renderer = createRenderer();
    container.append(this.renderer.domElement);

    //vr button
    document.body.appendChild(VRButton.createButton(this.renderer));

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
    // keyLight.position.copy(this.camera.position);

    // Window Resizer
    window.addEventListener("resize", () => this.onResize());

    this.init(container);
  }

  private async init(container: HTMLElement) {
    this.moleculeController = new MoleculeController(this.scene);

    // Fetch molecule file
    const response = await fetch("1UBQ.cif");
    const blob = await response.blob();
    const file = new File([blob], "1UBQ.cif");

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

    //ui manager
    this.ui = new UISystem(container, this.moleculeController, this.scene, {
      ambient: this.ambient,
      hemi: this.hemi,
      keyLight: this.keyLight,
    });
    this.ui.init();

    this.keyboard.register("f", () => {
      this.ui.toggleFullscreen();
    });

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

    // window.addEventListener("pointerdown", this.handlePointerDown);

    /* Example cube to test interaction system, can be removed later 
    const cube = new Cube();
    cube.mesh.position.set(0, 1.6, -2);
    this.scene.add(cube.mesh);
    this.loop.updatables.push(cube);
    this.gui.add(cube.mesh, "visible").name("Show Cube");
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

  // private async exitXR() {
  //   const session = this.renderer.xr.getSession();
  //   if (session) {
  //     try {
  //       await session.end();
  //       console.log("XR session ended successfully");
  //     } catch (error) {
  //       console.log("Error ending XR session: ", error);
  //     }
  //   }
  // }
}
