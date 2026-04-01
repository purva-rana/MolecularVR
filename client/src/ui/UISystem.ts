import * as THREE from "three";
import GUI from "lil-gui";
import { MoleculeController } from "../World/MoleculeController";

export class UISystem {
  private gui = new GUI({ title: "MolecularVR Controls" });

  private infoPanel!: HTMLDivElement;
  private fullscreenBtn!: HTMLButtonElement;

  private container!: HTMLElement;
  private moleculeController!: MoleculeController;
  private scene!: THREE.Scene;
  private lights: {
    ambient: THREE.AmbientLight;
    hemi: THREE.HemisphereLight;
    keyLight: THREE.DirectionalLight;
  };

  constructor(
    container: HTMLElement,
    moleculeController: MoleculeController,
    scene: THREE.Scene,
    lights: {
      ambient: THREE.AmbientLight;
      hemi: THREE.HemisphereLight;
      keyLight: THREE.DirectionalLight;
    },
  ) {
    this.container = container;
    this.moleculeController = moleculeController;
    this.scene = scene;
    this.lights = lights;
  }

  init() {
    this.createInfoPanel();
    this.createFullscreenButton();
    this.initGUI();
  }

  private initGUI() {
    const state = {
      Theme: "dark",
      Representation: "spacefill",
      ColorScheme: "cpk",
      Atoms: true,
      Bonds: true,
    };

    this.gui
      .add(state, "Theme", ["dark", "light"])
      .onChange((v: "dark" | "light") => {
        this.setTheme(v);
      });

    this.gui
      .add(state, "Representation", ["spacefill", "ball-stick"])
      .onChange((v: "spacefill" | "ball-stick") => {
        this.moleculeController.setRepresentation(v);
      });

    this.gui
      .add(state, "ColorScheme", ["cpk", "elemental", "custom"])
      .name("Color Scheme")
      .onChange((v: "cpk" | "elemental" | "custom") => {
        this.moleculeController.setColorScheme(v);
      });

    this.gui
      .add(state, "Atoms")
      .name("Show Atoms")
      .onChange((v: boolean) => {
        this.moleculeController.setVisibility("atoms", v);
      });

    this.gui
      .add(state, "Bonds")
      .name("Show Bonds")
      .onChange((v: boolean) => {
        this.moleculeController.setVisibility("bonds", v);
      });
  }

  updateInfoPanel(index: number | null, atoms: any[]) {
    if (index === null) {
      this.infoPanel.style.display = "none";
      return;
    }

    const atom = atoms[index];
    this.infoPanel.textContent = `Element ${index}: ${atom.element}`;
    this.infoPanel.style.display = "block";
  }

  setTheme(mode: "dark" | "light") {
    if (mode === "dark") {
      this.scene.background = new THREE.Color(0x202020);

      this.lights.ambient.intensity = 0.4;
      this.lights.hemi.intensity = 0.5;
      this.lights.keyLight.intensity = 1.2;
    }

    if (mode === "light") {
      this.scene.background = new THREE.Color(0xe8eef5);
      this.lights.ambient.intensity = 0.8;
      this.lights.hemi.intensity = 0.7;
      this.lights.keyLight.intensity = 1.5;
    }
  }

  private createInfoPanel() {
    this.infoPanel = document.createElement("div");
    this.infoPanel.style.position = "absolute";
    this.infoPanel.style.bottom = "20px";
    this.infoPanel.style.left = "20px";
    this.infoPanel.style.padding = "8px 12px";
    this.infoPanel.style.background = "rgba(0,0,0,0.6)";
    this.infoPanel.style.color = "white";
    this.infoPanel.style.borderRadius = "6px";
    this.infoPanel.style.display = "none";

    this.container.appendChild(this.infoPanel);
  }

  private createFullscreenButton() {
    this.fullscreenBtn = document.createElement("button");
    this.fullscreenBtn.textContent = "Enter Fullscreen Mode";

    this.fullscreenBtn.style.position = "absolute";
    this.fullscreenBtn.style.top = "20px";
    this.fullscreenBtn.style.left = "20px";
    this.fullscreenBtn.style.padding = "8px 12px";
    this.fullscreenBtn.style.zIndex = "1000";
    this.fullscreenBtn.style.background = "rgba(0,0,0,0.6)";
    this.fullscreenBtn.style.color = "white";
    this.fullscreenBtn.style.fontFamily = "monospace";
    this.fullscreenBtn.style.border = "none";
    this.fullscreenBtn.style.borderRadius = "6px";

    this.fullscreenBtn.onclick = () => {
        this.toggleFullscreen();
    };

    this.container.appendChild(this.fullscreenBtn);
  }

  toggleFullscreen() {
    const elem = document.documentElement;

    if (!document.fullscreenElement) {
      elem.requestFullscreen().catch((err) => {
        console.error("Fullscreen error:", err);
      });
      this.fullscreenBtn.textContent = "Exit Fullscreen";
    } else {
      document.exitFullscreen();
      this.fullscreenBtn.textContent = "Enter Fullscreen";
    }
  }
}
