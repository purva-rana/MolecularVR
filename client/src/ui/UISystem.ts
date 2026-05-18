/**
 * UISystem.ts  (rewrite)
 *
 * Orchestrates all UI components and owns the two viewport modes:
 *
 *   DESKTOP MODE  - Toolbar (top) + FileUploadPanel (left) + ControlsPanel (right) + EnterVRButton
 *   VR MODE       - body.vr-active hides all DOM panels; three-mesh-ui takes over
 *
 * Integration points for World.ts:
 *   uiSystem.init()
 *   uiSystem.setVRMode(active)
 *   uiSystem.unlockCartoonMode()
 *   uiSystem.activateTrajectoryControls(player)
 *   uiSystem.updateAtomInspector(index, atoms)
 *   uiSystem.clearAtomInspector()
 *   uiSystem.updateStats(fps, atomCount, memoryMB)
 *   uiSystem.setActiveStructureName(name)
 *   uiSystem.waitForFiles()                        → Promise<SelectedFiles>
 *
 *   // SceneTree (future multi-molecule):
 *   uiSystem.addSceneTreeMolecule({ id, name, type })
 *
 * All Three.js-specific callbacks (setRepresentation etc.) are wired
 * via the on* methods of ControlsPanel internally.
 */

import * as THREE from "three";
import type { MoleculeController } from "../World/MoleculeController";
import type { Atom } from "../molstar/molstarUtils";
import type { TrajectoryPlayer } from "../World/TrajectoryPlayer";

import { Toolbar } from "./Toolbar";
import { FileUploadPanel } from "./FileUploadPanel";
import type { SelectedFiles } from "./FileUploadPanel";
import { ControlsPanel } from "./ControlsPanel";
import { EnterVRButton } from "./EnterVRButton";

export type { SelectedFiles };

export class UISystem {
  private container: HTMLElement;
  private moleculeController: MoleculeController;
  private scene: THREE.Scene;
  private lights: {
    ambient: THREE.AmbientLight;
    hemi: THREE.HemisphereLight;
    keyLight: THREE.DirectionalLight;
  };
  private renderer: THREE.WebGLRenderer;
  private camera!: THREE.Camera; // set by World.ts after OrbitControls init
  private onResetView: () => void;

  private toolbar!: Toolbar;
  private uploadPanel!: FileUploadPanel;
  private controlsPanel!: ControlsPanel;
  private vrButton!: EnterVRButton;

  // FPS tracking
  private frameCount = 0;
  private lastFpsTime = performance.now();
  private currentFPS = 0;

  constructor(
    container: HTMLElement,
    moleculeController: MoleculeController,
    renderer: THREE.WebGLRenderer,
    camera: THREE.Camera,
    scene: THREE.Scene,
    lights: {
      ambient: THREE.AmbientLight;
      hemi: THREE.HemisphereLight;
      keyLight: THREE.DirectionalLight;
    },
    onResetView: () => void = () => {},
  ) {
    this.container = container;
    this.moleculeController = moleculeController;
    this.renderer = renderer;
    this.camera = camera;
    this.scene = scene;
    this.lights = lights;
    this.onResetView = onResetView;
  }

  // -- Lifecycle ----------------------------------------------------------------------------------

  init(): void {
    this.toolbar = new Toolbar();
    this.uploadPanel = new FileUploadPanel();
    this.controlsPanel = new ControlsPanel();
    this.vrButton = new EnterVRButton(this.renderer);

    this.toolbar?.mount(this.container);
    this.uploadPanel?.mount(this.container);
    this.controlsPanel?.mount(this.container);
    this.vrButton?.mount(this.container);

    this.wireToolbarCallbacks();
    this.wireControlsPanelCallbacks();
    this.wireVRCallbacks();
  }

  dispose(): void {
    this.toolbar.unmount();
    this.uploadPanel.unmount();
    this.controlsPanel.unmount();
    this.vrButton.unmount();
  }

  // ── Public API ─────────────────────────────────────────────────────────────

  /** Returns a promise that resolves once the user clicks "Load Molecule". */
  waitForFiles(): Promise<SelectedFiles> {
    return this.uploadPanel.waitForFiles();
  }

  /**
   * Returns a plain object with a tick() method - push it into loop.updatables.
   *
   */
  getTicker(): { tick: () => void } {
    return { tick: () => this.tick() };
  }

  /** Called every frame - keeps FPS counter and stats HUD accurate. */
  tick(): void {
    this.frameCount++;
    const now = performance.now();
    if (now - this.lastFpsTime < 1000) return;

    this.currentFPS = this.frameCount;
    this.frameCount = 0;
    this.lastFpsTime = now;

    // Memory usage (JS heap) - best effort, may be unavailable in some browsers.
    const heapBytes = (performance as any).memory?.usedJSHeapSize as
      | number
      | undefined;
    const memoryMB = heapBytes != null ? Math.round(heapBytes / 1_048_576) : 0;

    this.toolbar?.updateStats({
      fps: this.currentFPS,
      atomCount: this.moleculeController.getAtoms().length,
      memoryMB,
    });
  }

  /** Call after reloading a molecule so UI callbacks target the new controller. */
  setMoleculeController(controller: MoleculeController): void {
    this.moleculeController = controller;
  }

  setActiveStructureName(name: string): void {
    this.toolbar?.setActiveStructureName(name);
    this.controlsPanel?.setActiveStructureName(name);
  }

  unlockCartoonMode(): void {
    this.controlsPanel?.unlockCartoonMode();
  }

  activateTrajectoryControls(player: TrajectoryPlayer): void {
    this.controlsPanel?.activateTrajectoryControls(player);
  }

  updateAtomInspector(index: number | null, atoms: Atom[]): void {
    if (index === null) {
      this.controlsPanel?.clearAtomInspector();
      return;
    }
    this.controlsPanel?.updateAtomInspector(index, atoms);
  }

  clearAtomInspector(): void {
    this.controlsPanel?.clearAtomInspector();
  }

  /** Set desktop/VR mode. Called from World.ts on XR session start/end. */
  setVRMode(active: boolean): void {
    this.toolbar?.setVRMode(active);
    // CSS on body.vr-active handles panel visibility - no JS needed.
  }

  /**
   * SceneTree: call once multi-molecule support is ready.
   * Each molecule (protein, ligand, solvent) gets a toggle row in the left-top
   * section of ControlsPanel. Toggling fires 'scene-tree-toggle' custom event
   * on the panel - World.ts should listen and route to the correct renderer.
   */
  addSceneTreeMolecule(_molecule: {
    id: string;
    name: string;
    type: "protein" | "ligand" | "solvent";
  }): void {
    // ControlsPanel holds an array and re-renders the section on each call.
    // For now we batch externally - caller should pass all molecules at once.
    // This API will be refined when multi-molecule loading lands.
    console.warn(
      "[UISystem] addSceneTreeMolecule: not yet implemented.",
    );
  }

  // ── Private wiring ──────────────────────────────────────────────────────────

  private wireToolbarCallbacks(): void {
    this.toolbar.onThemeToggle((isDark) => this.applyTheme(isDark));
    this.toolbar.onFullscreen(() => this.toggleFullscreen());
    this.toolbar.onSearch((query) => {
      // Future: route to atom search in MoleculeController
      console.log("[UISystem] search:", query);
    });
  }

  private wireControlsPanelCallbacks(): void {
    this.controlsPanel.onRepresentationChange((mode) => {
      this.moleculeController.setRepresentation(mode);
    });

    this.controlsPanel.onColorSchemeChange((mode) => {
      // Map UI option to MoleculeController's scheme names
      const schemeMap: Record<string, "cpk" | "elemental" | "custom"> = {
        cpk: "cpk",
        elemental: "elemental",
        custom: "custom", // extend when SS coloring lands
      };
      this.moleculeController.setColorScheme(schemeMap[mode] ?? "cpk");
    });

    this.controlsPanel.onVisibilityChange((type, visible) => {
      this.moleculeController.setVisibility(type, visible);
    });

    this.controlsPanel.onOpacityChange((opacity) => {
      this.moleculeController.setOpacity(opacity);
    });

    this.controlsPanel.onRecenter(() => this.onResetView());

    this.controlsPanel.onScreenshot(() => this.takeScreenshot());

    this.controlsPanel.onShare(() => {
      navigator.clipboard?.writeText(window.location.href).catch(() => {});
    });
  }

  private wireVRCallbacks(): void {
    this.vrButton.onSessionStart(() => {
      this.setVRMode(true);
    });
    this.vrButton.onSessionEnd(() => {
      this.setVRMode(false);
    });
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  private applyTheme(isDark: boolean): void {
    if (isDark) {
      this.scene.background = new THREE.Color(0x0b1326);
      this.lights.ambient.intensity = 0.4;
      this.lights.hemi.intensity = 0.5;
      this.lights.keyLight.intensity = 1.2;
    } else {
      this.scene.background = new THREE.Color(0xd7e4f3); // #d7e4f3 is a light gray-blue that provides good contrast without being too harsh
      this.lights.ambient.intensity = 0.8;
      this.lights.hemi.intensity = 0.7;
      this.lights.keyLight.intensity = 1.5;
    }
  }

  private toggleFullscreen(): void {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(console.error);
    } else {
      document.exitFullscreen();
    }
  }

  private takeScreenshot(): void {
    // renderer.domElement already has the last rendered frame
    this.renderer.render(
      this.scene,
      this.camera,
    );
    const link = document.createElement("a");
    link.download = `molecular-vr-${Date.now()}.png`;
    link.href = this.renderer.domElement.toDataURL("image/png");
    link.click();
  }
}
