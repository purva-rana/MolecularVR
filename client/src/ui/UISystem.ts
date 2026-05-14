import * as THREE from "three";
import { Pane } from "tweakpane";
// Tweakpane v4: Pane extends FolderApi which has addFolder/addBinding/addButton.
// The bundled TS types are slightly broken (Pane is typed as a subclass that
// doesn't re-export FolderApi methods). Typing as FolderApi fixes the editor
// error without affecting runtime behaviour.
import type { FolderApi } from "tweakpane";
import type { MoleculeController } from "../World/MoleculeController";
import type { Atom } from "../molstar/molstarUtils";
import type { TrajectoryPlayer } from "../World/TrajectoryPlayer";

export class UISystem {
  private pane!: FolderApi;
  private infoPanel!: HTMLDivElement;
  private fullscreenBtn!: HTMLButtonElement;

  // Tracks the Style binding so we can replace it when cartoon unlocks
  private styleBinding: ReturnType<FolderApi["addBinding"]> | null = null;
  private reprFolder!: FolderApi;
  private reprState = {
    mode: "spacefill" as "spacefill" | "ball-stick" | "cartoon",
  };
  private cartoonUnlocked = false;

  private container: HTMLElement;
  private moleculeController: MoleculeController;
  private scene: THREE.Scene;
  private lights: {
    ambient: THREE.AmbientLight;
    hemi: THREE.HemisphereLight;
    keyLight: THREE.DirectionalLight;
  };
  private trajectoryPlayer: TrajectoryPlayer | null;
  private onResetView: () => void;

  constructor(
    container: HTMLElement,
    moleculeController: MoleculeController,
    scene: THREE.Scene,
    lights: {
      ambient: THREE.AmbientLight;
      hemi: THREE.HemisphereLight;
      keyLight: THREE.DirectionalLight;
    },
    trajectoryPlayer?: TrajectoryPlayer,
    onResetView?: () => void,
  ) {
    this.container = container;
    this.moleculeController = moleculeController;
    this.scene = scene;
    this.lights = lights;
    this.trajectoryPlayer = trajectoryPlayer ?? null;
    this.onResetView = onResetView ?? (() => {});
  }

  init(): void {
    this.createInfoPanel();
    this.createFullscreenButton();
    this.initPane();
  }

  // -- Tweakpane GUI for molecule controls --------------------------------------------------
  private initPane(): void {
    const pane = new Pane({ title: "MolecularVR", expanded: true });
    this.pane = pane as unknown as FolderApi; // See comment on import above about Tweakpane types.

    const paneContainer = this.pane.element;
    paneContainer.style.position = "absolute";
    paneContainer.style.top = "20px";
    paneContainer.style.right = "20px";
    // paneContainer.style.width = "230px";
    paneContainer.style.zIndex = "1001";
    paneContainer.style.fontSize = "16px";
    paneContainer.style.fontFamily = "helvetica nueue, segoe ui, sans-serif";
    // paneContainer.style.padding = "4px";
    // paneContainer.style.fontSize = "12px";
    this.container.appendChild(paneContainer);

    // -- Scene ------------------------------------------------------------------------------------
    console.log(this.pane);
    const sceneFolder = this.pane.addFolder({ title: "Scene" });

    const themeState = { theme: "dark" as "dark" | "light" };
    sceneFolder
      .addBinding(themeState, "theme", {
        label: "Theme",
        options: { Dark: "dark", Light: "light" },
      })
      .on("change", (ev: { value: "dark" | "light" }) => {
        this.setTheme(ev.value);
      });

    // -- Molecule ---------------------------------------------------------------------------------

    const representation = this.pane.addFolder({ title: "Representation" });
    this.reprFolder = representation;

    const visibility = { atoms: true, bonds: true };
    representation
      .addBinding(visibility, "atoms", { label: "Show Atoms" })
      .on("change", (ev: { value: boolean }) => {
        this.moleculeController.setVisibility("atoms", ev.value);
      });
    representation
      .addBinding(visibility, "bonds", { label: "Show Bonds" })
      .on("change", (ev: { value: boolean }) => {
        this.moleculeController.setVisibility("bonds", ev.value);
      });

    const colorState = { scheme: "cpk" as "cpk" | "elemental" | "custom" };
    representation
      .addBinding(colorState, "scheme", {
        label: "Color Scheme",
        options: { CPK: "cpk", Elemental: "elemental", Custom: "custom" },
      })
      .on("change", (ev: { value: "cpk" | "elemental" | "custom" }) => {
        this.moleculeController.setColorScheme(ev.value);
      });

    const reprState = this.reprState;
    this.styleBinding = representation
      .addBinding(reprState, "mode", {
        label: "Style",
        options: { Spacefill: "spacefill", "Ball & Stick": "ball-stick" },
      })
      .on("change", (ev: { value: "spacefill" | "ball-stick" | "cartoon" }) => {
        this.moleculeController.setRepresentation(ev.value);
      });

    representation.addButton({ title: "Recenter Molecule" }).on("click", () => this.onResetView());

    // // -- Trajectory placeholder --------------------------------------------------

    // if (this.trajectoryPlayer) {
    //   const trajFolder = this.pane.addFolder({ title: "Trajectory" });

    //   const params = {
    //     play: () => this.trajectoryPlayer?.play(),
    //     pause: () => this.trajectoryPlayer?.pause(),
    //     stop: () => this.trajectoryPlayer?.stop(),
    //     speed: 1.0,
    //     frame: 0,
    //   };

    //   trajFolder.addButton({ title: "Start" }).on("click", params.play);
    //   trajFolder.addButton({ title: "Pause/Resume" }).on("click", params.pause);
    //   trajFolder.addButton({ title: "End" }).on("click", params.stop);

    //   trajFolder.addBinding(params, "speed", { min: 0.1, max: 5, step: 0.1 })
    //     .on("change", (ev: { value: number; }) => {
    //       this.trajectoryPlayer?.setSpeed(ev.value);
    //     });

    //   trajFolder.addBinding(params, "frame", {
    //     min: 0,
    //     max: this.trajectoryPlayer.getFrameCount() - 1,
    //     step: 1,
    //   }).on("change", (ev: { value: number; }) => {
    //     this.trajectoryPlayer?.setFrame(ev.value);
    //   });
    // }
    if (this.trajectoryPlayer) {
      this.activateTrajectoryControls(this.trajectoryPlayer);
    }
  }

  // Call once secondary structure is available.
  // Replaces the Style dropdown with a version that includes Cartoon.
  unlockCartoonMode(): void {
    if (this.cartoonUnlocked) return;
    this.cartoonUnlocked = true;

    // Remove the old binding and re-add with Cartoon included
    this.styleBinding?.dispose();

    this.styleBinding = this.reprFolder
      .addBinding(this.reprState, "mode", {
        label: "Style",
        options: {
          Spacefill: "spacefill",
          "Ball & Stick": "ball-stick",
          Cartoon: "cartoon",
        },
      })
      .on("change", (ev: { value: "spacefill" | "ball-stick" | "cartoon" }) => {
        this.moleculeController.setRepresentation(ev.value);
      });

    console.log("[UISystem] Cartoon mode unlocked");
  }

  // Call this once the trajectory has been fetched and loaded.
  // Adds the Trajectory folder to the Tweakpane if it isn't already there.
  activateTrajectoryControls(player: TrajectoryPlayer): void {
    this.trajectoryPlayer = player;

    const trajFolder = this.pane.addFolder({ title: "Trajectory" });

    const params = {
      speed: 1.0,
      frame: 0,
    };

    trajFolder.addButton({ title: "Play" }).on("click", () => player.play());
    trajFolder.addButton({ title: "Pause" }).on("click", () => player.pause());
    trajFolder.addButton({ title: "Stop" }).on("click", () => player.stop());

    trajFolder
      .addBinding(params, "speed", { min: 0.1, max: 5, step: 0.1 })
      .on("change", (ev: { value: number }) => player.setSpeed(ev.value));

    trajFolder
      .addBinding(params, "frame", {
        min: 0,
        max: player.getFrameCount() - 1,
        step: 1,
      })
      .on("change", (ev: { value: number }) => player.setFrame(ev.value));
  }

  updateInfoPanel(index: number | null, atoms: Atom[]): void {
    if (index === null) {
      this.infoPanel.style.display = "none";
      return;
    }

    const atom = atoms[index];
    if (!atom) {
      this.infoPanel.style.display = "none";
      return;
    }

    const rows: Array<{ label: string; value: string }> = [];

    if (atom.atomName) rows.push({ label: "Atom", value: atom.atomName });
    if (atom.residueName) {
      rows.push({
        label: "Residue",
        value: `${atom.residueName} ${atom.residueSeq}`,
      });
    }
    if (atom.chainId) {
      rows.push({ label: "Chain", value: atom.chainId });
    }

    if (atom.bFactor !== null && Number.isFinite(atom.bFactor)) {
      console.log("inside bFactor check", atom.bFactor);
      rows.push({ label: "B-factor", value: atom.bFactor.toFixed(2) });
    }
    if (atom.occupancy !== null && Number.isFinite(atom.occupancy)) {
      rows.push({ label: "Occupancy", value: atom.occupancy.toFixed(2) });
    }

    const rowsHTML = rows
      .map(
        (r) => `
      <tr>
        <td style="color:rgba(255,255,255,0.38);padding:3px 0;white-space:nowrap">
          ${r.label}
        </td>
        <td style="text-align:right;font-family:monospace;
                   color:rgba(255,255,255,0.82);padding-left:10px">
          ${r.value}
        </td>
      </tr>`,
      )
      .join("");

    this.infoPanel.innerHTML = `
      <div style="
        font-size:22px;font-weight:600;
        color:#4ecba0;font-family:monospace;
        line-height:1;margin-bottom:2px">
        ${atom.element}
      </div>
      <div style="font-size:11px;color:rgba(255,255,255,0.3);margin-bottom:8px">
        index ${index}
      </div>
      <table style="width:100%;font-size:11px;border-collapse:collapse">
        ${rowsHTML}
      </table>`;

    /*
      // Alternative hardcoded version without the loop, for reference:
        <tr>
          <td style="color:rgba(255,255,255,0.35);padding:3px 0">Residue</td>
          <td style="text-align:right;font-family:monospace;color:rgba(255,255,255,0.8)">
            ${atom.residueName} ${atom.residueSeq}
          </td>
        </tr>
        <tr>
          <td style="color:rgba(255,255,255,0.35);padding:3px 0">Chain</td>
          <td style="text-align:right;font-family:monospace;color:rgba(255,255,255,0.8)">
            ${atom.chainId}
          </td>
        </tr>
        <tr>
          <td style="color:rgba(255,255,255,0.35);padding:3px 0">B-factor</td>
          <td style="text-align:right;font-family:monospace;color:rgba(255,255,255,0.8)">
            ${bStr}
          </td>
        </tr>
        <tr>
          <td style="color:rgba(255,255,255,0.35);padding:3px 0">Occupancy</td>
          <td style="text-align:right;font-family:monospace;color:rgba(255,255,255,0.8)">
            ${occStr}
          </td>
        </tr>
      </table>`;
    */

    this.infoPanel.style.display = "block";
  }

  // -- Theme switching (dark/light) --------------------------------------------------
  setTheme(mode: "dark" | "light") {
    if (mode === "dark") {
      this.scene.background = new THREE.Color(0x202020);
      this.lights.ambient.intensity = 0.4;
      this.lights.hemi.intensity = 0.5;
      this.lights.keyLight.intensity = 1.2;
    }

    if (mode === "light") {
      this.scene.background = new THREE.Color(0xd7e4f3); // #d7e4f3 is a light gray-blue that provides good contrast without being too harsh
      this.lights.ambient.intensity = 0.8;
      this.lights.hemi.intensity = 0.7;
      this.lights.keyLight.intensity = 1.5;
    }
  }

  // -- Dual-mode helper ----------------------------------------------------------------
  // Called from World.ts on XR session start/end to hide/show the DOM panel.
  // The in-world three-mesh-ui panel takes over in VR.
  setDOMPanelVisible(visible: boolean): void {
    this.pane.element.style.display = visible ? "" : "none";
    this.infoPanel.style.display = visible ? "" : "none";
    // Fullscreen button irrelevant in VR – hide it too
    this.fullscreenBtn.style.display = visible ? "" : "none";
  }

  // -- Fullscreen toggle ----------------------------------------------------------------
  toggleFullscreen(): void {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(console.error);
      this.fullscreenBtn.textContent = "✕  Exit fullscreen";
    } else {
      document.exitFullscreen();
      this.fullscreenBtn.textContent = "⛶  Fullscreen";
    }
  }

  dispose(): void {
    (this.pane as any).dispose?.();
    this.infoPanel.remove();
    this.fullscreenBtn.remove();
  }

  // -- Private DOM builders ----------------------------------------------------------------
  private createInfoPanel(): void {
    this.infoPanel = document.createElement("div");
    Object.assign(this.infoPanel.style, {
      position: "absolute",
      bottom: "20px",
      left: "20px",
      padding: "10px 14px",
      background: "rgba(13,13,13,0.88)",
      color: "white",
      font: "14px/1.4 system-ui, sans-serif",
      borderRadius: "10px",
      border: "0.5px solid rgba(255,255,255,0.1)",
      display: "none",
      minWidth: "160px",
      // fontFamily: "system-ui, sans-serif",
      backdropFilter: "blur(8px)",
      zIndex: "999",
    });
    this.container.appendChild(this.infoPanel);
  }

  private createFullscreenButton(): void {
    this.fullscreenBtn = document.createElement("button");
    this.fullscreenBtn.textContent = "⛶  Fullscreen";

    Object.assign(this.fullscreenBtn.style, {
      position: "absolute",
      top: "16px",
      left: "16px",
      padding: "6px 12px",
      zIndex: "1000",
      background: "rgba(13,13,13,0.75)",
      color: "rgba(255,255,255,0.6)",
      fontFamily: "system-ui, sans-serif",
      fontSize: "12px",
      border: "0.5px solid rgba(255,255,255,0.12)",
      borderRadius: "6px",
      cursor: "pointer",
    });

    this.fullscreenBtn.onmouseenter = () => {
      this.fullscreenBtn.style.color = "#fff";
    };
    this.fullscreenBtn.onmouseleave = () => {
      this.fullscreenBtn.style.color = "rgba(255,255,255,0.6)";
    };

    this.fullscreenBtn.onclick = () => this.toggleFullscreen();

    this.container.appendChild(this.fullscreenBtn);
  }
}
