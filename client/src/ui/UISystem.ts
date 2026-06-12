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
import type { MoleculeController, SubsetLayer } from "../World/MoleculeController";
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
  private camera!: THREE.Camera; // set by World.ts 
  private onResetView: () => void;

  private toolbar!: Toolbar;
  private uploadPanel!: FileUploadPanel;
  private controlsPanel!: ControlsPanel;
  private vrButton!: EnterVRButton;
  private mobileFABBar: HTMLElement | null = null;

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

    // On mobile, panels are bottom sheets opened by FABs — start both collapsed
    if (window.innerWidth <= 768) {
      this.uploadPanel.collapse();
      this.controlsPanel.collapse();
    }

    this.mobileFABBar = this.buildMobileFABs();
    this.container.appendChild(this.mobileFABBar);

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

  refreshSubsetToggles(): void {
    const layers = this.moleculeController.getSubsetLayers();
    this.controlsPanel.resetToLoadDefaults();  // reset repr select + atom/bond toggles to ball-stick
    this.controlsPanel.setSubsetLayers(layers);
    // Reveal controls FAB on mobile once a molecule is loaded
    this.mobileFABBar?.querySelector<HTMLElement>("#mvr-fab-controls")?.classList.add("visible");
  }

  /** Wire axes visibility callback — called by World.ts after init. */
  onAxesToggle(cb: (visible: boolean) => void): void {
    this.controlsPanel?.onAxesToggle(cb);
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
    // CSS on body.vr-active handles panel/FAB visibility via the !important rule.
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

    this.controlsPanel.onOpacityChange((opacity) => {
      this.moleculeController.setOpacity(opacity);
    });

    this.controlsPanel.onRecenter(() => this.onResetView());

    this.controlsPanel.onSubsetVisibilityChange((layer, visible) => {
      this.moleculeController.setSubsetVisible(layer as SubsetLayer, visible);
    });

    this.controlsPanel.onSubsetAtomsChange((layer, visible) => {
      this.moleculeController.setSubsetAtomsEnabled(layer as SubsetLayer, visible);
    });

    this.controlsPanel.onSubsetBondsChange((layer, visible) => {
      this.moleculeController.setSubsetBondsEnabled(layer as SubsetLayer, visible);
    });

    this.controlsPanel.onSubsetCartoonChange((layer, visible) => {
      this.moleculeController.setSubsetCartoonEnabled(layer as SubsetLayer, visible);
    });

    this.controlsPanel.onScreenshot(() => this.takeScreenshot());

    this.controlsPanel.onShare(() => this.openShareModal());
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

  /**
   * Two floating action buttons for mobile:
   *   Upload FAB  — always visible, opens the file upload bottom sheet
   *   Controls FAB — hidden until a molecule loads (showable via .visible class)
   * Only one panel is open at a time; tapping the active FAB closes it.
   */
  private buildMobileFABs(): HTMLElement {
    const bar = document.createElement("div");
    bar.id = "mvr-mobile-fab";

    const ICON_UPLOAD = `<svg viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>`;
    const ICON_SLIDERS = `<svg viewBox="0 0 24 24"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg>`;

    const uploadBtn = document.createElement("button");
    uploadBtn.className = "mvr-fab-btn";
    uploadBtn.id = "mvr-fab-upload";
    uploadBtn.title = "Load Structure";
    uploadBtn.innerHTML = ICON_UPLOAD;

    const controlsBtn = document.createElement("button");
    controlsBtn.className = "mvr-fab-btn";
    controlsBtn.id = "mvr-fab-controls";
    controlsBtn.title = "Molecular Controls";
    controlsBtn.innerHTML = ICON_SLIDERS;

    bar.appendChild(uploadBtn);
    bar.appendChild(controlsBtn);

    // Track which panel is open so we know whether a tap is open or close
    let activePanel: "upload" | "controls" | null = null;

    const openUpload = () => {
      this.controlsPanel.collapse();
      this.uploadPanel.expand();
      activePanel = "upload";
      uploadBtn.classList.add("active");
      controlsBtn.classList.remove("active");
    };

    const openControls = () => {
      this.uploadPanel.collapse();
      this.controlsPanel.expand();
      activePanel = "controls";
      controlsBtn.classList.add("active");
      uploadBtn.classList.remove("active");
    };

    const closeAll = () => {
      this.uploadPanel.collapse();
      this.controlsPanel.collapse();
      activePanel = null;
      uploadBtn.classList.remove("active");
      controlsBtn.classList.remove("active");
    };

    uploadBtn.addEventListener("click", () => {
      activePanel === "upload" ? closeAll() : openUpload();
    });

    controlsBtn.addEventListener("click", () => {
      activePanel === "controls" ? closeAll() : openControls();
    });

    return bar;
  }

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
    this.renderer.render(
      this.scene,
      this.camera,
    );
    const link = document.createElement("a");
    link.download = `molecular-vr-${Date.now()}.png`;
    link.href = this.renderer.domElement.toDataURL("image/png");
    link.click();
    // return this.renderer.domElement.toDataURL('image/png');
  }


  private openShareModal(): void {
    const imgDataUrl = this.renderer.domElement.toDataURL('image/png');
    const pageUrl    = window.location.href;

    document.querySelector('.mvr-share-modal-backdrop')?.remove();

    const backdrop = document.createElement('div');
    backdrop.className = 'mvr-share-modal-backdrop';
    backdrop.innerHTML = `
      <div class="mvr-share-modal">
        <div class="mvr-share-modal-header">
          <span class="mvr-share-modal-title">Share</span>
          <button class="mvr-icon-btn js-share-close" title="Close">
            <svg viewBox="0 0 24 24" width="18" height="18" style="stroke:currentColor;fill:none;stroke-width:2;stroke-linecap:round;">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>
        <img class="mvr-share-preview" src="${imgDataUrl}" alt="Molecule screenshot" />
        <div class="mvr-share-actions">
          <button class="mvr-btn-primary js-share-download">&#11015; Download Image</button>
          <button class="mvr-btn-secondary js-share-copy-url">&#128279; Copy Link</button>
        </div>
        <div class="mvr-share-url-row">
          <input class="mvr-share-url-input" type="text" readonly value="${pageUrl}" />
        </div>
        <div class="mvr-share-toast" style="display:none;">Link copied!</div>
      </div>`;

    document.body.appendChild(backdrop);

    backdrop.querySelector('.js-share-close')!
      .addEventListener('click', () => backdrop.remove());
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) backdrop.remove();
    });

    backdrop.querySelector('.js-share-download')!
      .addEventListener('click', () => {
        const a = document.createElement('a');
        a.download = `molecular-vr-${Date.now()}.png`;
        a.href = imgDataUrl;
        a.click();
      });

    const copyBtn = backdrop.querySelector<HTMLButtonElement>('.js-share-copy-url')!;
    const toast   = backdrop.querySelector<HTMLElement>('.mvr-share-toast')!;
    copyBtn.addEventListener('click', () => {
      navigator.clipboard.writeText(pageUrl).then(() => {
        toast.style.display = 'block';
        setTimeout(() => { toast.style.display = 'none'; }, 2000);
      });
    });
  }
}