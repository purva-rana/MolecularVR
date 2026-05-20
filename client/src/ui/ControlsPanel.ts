/**
 * ControlsPanel.ts — right sidebar molecular controls.
 *
 * Changes:
 *   a) resetToLoadDefaults() fires ball-stick mode defaults + fires subset callbacks to sync controller
 *   b/c) setSubsetLayers fires subset visibility callbacks immediately so controller matches UI from load
 *       Cartoon defaults: protein/dna/rna ON, everything else OFF
 *   d) applyModeDefaults fires all subset callbacks when switching modes
 *
 *   - Default representation: ball-stick
 *   - Mode-dependent default toggle states (spacefill: atoms ON bonds OFF,
 *     ball-stick: both ON, cartoon: both OFF) applied on repr change
 *   - Toggles are never locked — user can override manually at any time
 *   - Expanded component list: protein, dna, rna, ligand, water, ion, lipid,
 *     solvent, other — each with a child hydrogen toggle
 *   - Cartoon mode: component toggles off by default; enabling a non-protein
 *     component manually shows it (wired in MoleculeController)
 *
 * Public API:
 *   panel.mount(container)
 *   panel.unmount()
 *   panel.setActiveStructureName(name)
 *   panel.unlockCartoonMode()
 *   panel.activateTrajectoryControls(player)
 *   panel.updateAtomInspector(index, atoms)
 *   panel.clearAtomInspector()
 *   panel.onRepresentationChange(cb)
 *   panel.onColorSchemeChange(cb)
 *   panel.onVisibilityChange(cb)
 *   panel.onOpacityChange(cb)
 *   panel.onRecenter(cb)
 *   panel.onScreenshot(cb)
 *   panel.onShare(cb)
 *   panel.onSubsetVisibilityChange(cb)
 */

import type { TrajectoryPlayer } from "../World/TrajectoryPlayer";
import type { Atom } from "../molstar/molstarUtils";
import type { SubsetLayer } from "../World/MoleculeController";
import { CARTOON_POLYMER_LAYERS } from "../World/MoleculeController";

export type RepresentationMode = "spacefill" | "ball-stick" | "cartoon";
export type ColorSchemeMode = "cpk" | "elemental" | "custom";

// Default toggle states per representation mode
const MODE_DEFAULTS: Record<
  RepresentationMode,
  { atoms: boolean; bonds: boolean }
> = {
  spacefill: { atoms: true, bonds: false },
  "ball-stick": { atoms: true, bonds: true },
  cartoon: { atoms: false, bonds: false },
};

const LAYER_LABELS: Record<string, string> = {
  protein: "Protein",
  dna: "DNA",
  rna: "RNA",
  ligand: "Ligand",
  water: "Water",
  ion: "Ions",
  lipid: "Lipids",
  solvent: "Solvent",
  other: "Other",
};

// Preferred display order for base layers
const LAYER_ORDER = [
  "protein",
  "dna",
  "rna",
  "ligand",
  "lipid",
  "water",
  "ion",
  "solvent",
  "other",
];

export class ControlsPanel {
  private panelElement!: HTMLElement;
  private cartoonUnlocked = false;

  private representationMode: RepresentationMode = "ball-stick";
  private colorSchemeMode: ColorSchemeMode = "cpk";
  private showAtoms = true;
  private showBonds = true;
  private opacity = 100;

  // Callbacks
  private representationCallbacks: Array<(mode: RepresentationMode) => void> =
    [];
  private colorSchemeCallbacks: Array<(mode: ColorSchemeMode) => void> = [];
  private visibilityCallbacks: Array<
    (type: "atoms" | "bonds", v: boolean) => void
  > = [];
  private opacityCallbacks: Array<(v: number) => void> = [];
  private recenterCallbacks: Array<() => void> = [];
  private screenshotCallbacks: Array<() => void> = [];
  private shareCallbacks: Array<() => void> = [];
  private subsetVisibilityCallbacks: Array<
    (layer: SubsetLayer, v: boolean) => void
  > = [];

  mount(container: HTMLElement): void {
    this.panelElement = this.buildPanel();
    container.appendChild(this.panelElement);
  }

  unmount(): void {
    this.panelElement?.remove();
  }

  collapse(): void {
    this.panelElement?.classList.add("collapsed");
  }
  expand(): void {
    this.panelElement?.classList.remove("collapsed");
  }

  // -- Public setters -------------------------------------------------------

  setActiveStructureName(name: string): void {
    const subtitle = this.panelElement?.querySelector<HTMLElement>(
      ".mvr-panel-subtitle",
    );
    if (subtitle)
      subtitle.textContent = `Active Structure: ${name.toUpperCase()}`;
  }

  /**
   * Called on every molecule load — resets repr select and atom/bond toggles to
   * ball-stick defaults, fires all callbacks so MoleculeController stays in sync.
   */
  resetToLoadDefaults(): void {
    if (!this.panelElement) return;
    const reprSelect =
      this.panelElement.querySelector<HTMLSelectElement>("#repr-select")!;
    reprSelect.value = "ball-stick";
    this.representationMode = "ball-stick";
    this.applyModeDefaults(
      "ball-stick",
      this.panelElement,
      true /* fireRepresentationCb */,
    );
  }

  /**
   * Builds per-component subset toggles and immediately fires subset visibility
   * callbacks so MoleculeController's state matches the UI without requiring
   * the user to touch any toggle.
   *
   * Default checked states:
   *   ball-stick / spacefill — all components ON
   *   cartoon               — protein/dna/rna ON, everything else OFF
   */
  setSubsetLayers(layers: SubsetLayer[]): void {
    const container =
      this.panelElement?.querySelector<HTMLElement>("#subset-toggles");
    if (!container) return;
    container.innerHTML = "";
    if (layers.length === 0) return;

    // Separate base layers from hydrogen layers
    const baseLayers = layers.filter((l) => !l.endsWith("_h"));
    const hydrogenLayers = new Set(layers.filter((l) => l.endsWith("_h")));

    const sortedBaseLayers = [...baseLayers].sort(
      (a, b) =>
        (LAYER_ORDER.indexOf(a) >= 0 ? LAYER_ORDER.indexOf(a) : 99) -
        (LAYER_ORDER.indexOf(b) >= 0 ? LAYER_ORDER.indexOf(b) : 99),
    );

    const isCartoon = this.representationMode === "cartoon";

    for (const baseLayer of sortedBaseLayers) {
      const defaultChecked = isCartoon
        ? CARTOON_POLYMER_LAYERS.has(baseLayer as any)
        : true;
      const hydrogenLayer = `${baseLayer}_h` as SubsetLayer;
      const hasHydrogens = hydrogenLayers.has(hydrogenLayer);

      // Parent row
      const parentRow = document.createElement("div");
      parentRow.className = "mvr-toggle-row";
      const parentId = `subset-toggle-${baseLayer}`;
      parentRow.innerHTML = `
        <span class="mvr-toggle-label">${LAYER_LABELS[baseLayer] ?? baseLayer}</span>
        <label class="mvr-toggle">
          <input type="checkbox" id="${parentId}" ${defaultChecked ? "checked" : ""} />
          <span class="mvr-toggle-track"></span>
        </label>`;
      container.appendChild(parentRow);

      parentRow
        .querySelector<HTMLInputElement>(`#${parentId}`)!
        .addEventListener("change", (e) => {
          const checked = (e.target as HTMLInputElement).checked;
          this.subsetVisibilityCallbacks.forEach((cb) =>
            cb(baseLayer as SubsetLayer, checked),
          );
        });

      // Fire initial state callback so controller matches the checkbox
      this.subsetVisibilityCallbacks.forEach((cb) =>
        cb(baseLayer as SubsetLayer, defaultChecked),
      );

      // Child hydrogen row
      if (hasHydrogens) {
        const hydrogenRow = document.createElement("div");
        hydrogenRow.className = "mvr-toggle-row";
        hydrogenRow.style.cssText = "padding-left: 20px; opacity: 0.8;";
        const hydrogenId = `subset-toggle-${hydrogenLayer}`;
        hydrogenRow.innerHTML = `
          <span class="mvr-toggle-label" style="font-size: var(--text-body-sm); color: var(--on-surface-variant);">
            ↳ Hydrogens
          </span>
          <label class="mvr-toggle">
            <input type="checkbox" id="${hydrogenId}" ${defaultChecked ? "checked" : ""} />
            <span class="mvr-toggle-track"></span>
          </label>`;
        container.appendChild(hydrogenRow);

        hydrogenRow
          .querySelector<HTMLInputElement>(`#${hydrogenId}`)!
          .addEventListener("change", (e) => {
            const checked = (e.target as HTMLInputElement).checked;
            this.subsetVisibilityCallbacks.forEach((cb) =>
              cb(hydrogenLayer, checked),
            );
          });

        // Fire initial state callback for hydrogens too
        this.subsetVisibilityCallbacks.forEach((cb) =>
          cb(hydrogenLayer, defaultChecked),
        );
      }
    }

    const section =
      this.panelElement?.querySelector<HTMLElement>("#subset-section");
    if (section) section.style.display = layers.length > 0 ? "block" : "none";
  }

  onSubsetVisibilityChange(cb: (layer: SubsetLayer, v: boolean) => void): void {
    this.subsetVisibilityCallbacks.push(cb);
  }

  unlockCartoonMode(): void {
    if (this.cartoonUnlocked) return;
    this.cartoonUnlocked = true;
    const reprSelect =
      this.panelElement?.querySelector<HTMLSelectElement>("#repr-select");
    if (!reprSelect) return;
    const cartoonOption = document.createElement("option");
    cartoonOption.value = "cartoon";
    cartoonOption.textContent = "Cartoon";
    reprSelect.appendChild(cartoonOption);
  }

  activateTrajectoryControls(player: TrajectoryPlayer): void {
    const trajectorySection = this.panelElement?.querySelector<HTMLElement>(
      "#trajectory-section",
    );
    if (!trajectorySection) return;

    trajectorySection.style.display = "flex";

    const playBtn =
      trajectorySection.querySelector<HTMLButtonElement>(".js-traj-play")!;
    const pauseBtn =
      trajectorySection.querySelector<HTMLButtonElement>(".js-traj-pause")!;
    const stopBtn =
      trajectorySection.querySelector<HTMLButtonElement>(".js-traj-stop")!;
    const speedSlider =
      trajectorySection.querySelector<HTMLInputElement>(".js-traj-speed")!;
    const frameSlider =
      trajectorySection.querySelector<HTMLInputElement>(".js-traj-frame")!;
    const frameVal =
      trajectorySection.querySelector<HTMLElement>(".js-traj-frame-val")!;
    const speedVal =
      trajectorySection.querySelector<HTMLElement>(".js-traj-speed-val")!;

    frameSlider.max = String(player.getFrameCount() - 1);

    playBtn.addEventListener("click", () => player.play());
    pauseBtn.addEventListener("click", () => player.pause());
    stopBtn.addEventListener("click", () => player.stop());

    speedSlider.addEventListener("input", () => {
      const v = parseFloat(speedSlider.value);
      speedVal.textContent = `${v.toFixed(1)}×`;
      player.setSpeed(v);
    });

    frameSlider.addEventListener("input", () => {
      const v = parseInt(frameSlider.value);
      frameVal.textContent = String(v);
      player.setFrame(v);
    });
  }

  updateAtomInspector(index: number, atoms: Atom[]): void {
    const atom = atoms[index];
    if (!atom) return;

    const inspector =
      this.panelElement?.querySelector<HTMLElement>("#atom-inspector");
    if (!inspector) return;

    const rows: Array<{ label: string; value: string; highlight?: boolean }> =
      [];
    if (atom.atomName) rows.push({ label: "Atom", value: atom.atomName });
    if (atom.residueName)
      rows.push({
        label: "Residue",
        value: `${atom.residueName} ${atom.residueSeq}`,
        highlight: true,
      });
    if (atom.chainId) rows.push({ label: "Chain", value: atom.chainId });
    if (atom.bFactor != null && isFinite(atom.bFactor))
      rows.push({ label: "B-factor", value: atom.bFactor.toFixed(2) });
    if (atom.occupancy != null && isFinite(atom.occupancy))
      rows.push({ label: "Occupancy", value: atom.occupancy.toFixed(2) });

    const rowsHTML = rows
      .map(
        (r) => `
      <tr>
        <td style="color:var(--on-surface-variant);padding:4px 0;white-space:nowrap;">${r.label}</td>
        <td style="text-align:right;font-family:var(--font-mono);font-size:13px;color:${r.highlight ? "var(--secondary)" : "var(--on-surface)"};">
          ${r.value}
        </td>
      </tr>
    `,
      )
      .join("");

    inspector.innerHTML = `
      <div class="mvr-atom-chip">${atom.element ?? "?"}</div>
      <div class="mvr-atom-index">index ${index}</div>
      <table class="mvr-atom-table">${rowsHTML}</table>`;
    inspector.style.display = "block";
  }

  clearAtomInspector(): void {
    const inspector =
      this.panelElement?.querySelector<HTMLElement>("#atom-inspector");
    if (inspector) inspector.style.display = "none";
  }

  addSceneTreeSection(
    molecules: Array<{
      id: string;
      name: string;
      type: "protein" | "ligand" | "solvent";
    }>,
  ): void {
    const existingSection = this.panelElement?.querySelector(
      "#scene-tree-section",
    );
    if (existingSection) existingSection.remove();

    const section = document.createElement("div");
    section.id = "scene-tree-section";
    section.innerHTML = `
      <div>
        <p class="mvr-section-label">Scene</p>
        <div style="display:flex;flex-direction:column;gap:6px;">
          ${molecules
            .map(
              (mol) => `
            <div style="display:flex;align-items:center;justify-content:space-between;padding:8px var(--space-sm);background:var(--surface-container);border-radius:var(--radius-md);border:1px solid var(--outline-variant);">
              <div style="display:flex;align-items:center;gap:8px;">
                <span style="width:8px;height:8px;border-radius:50%;flex-shrink:0;background:${MOLECULE_TYPE_COLORS[mol.type]};"></span>
                <span style="font-size:var(--text-body-sm);color:var(--on-surface);">${mol.name}</span>
                <span style="font-family:var(--font-mono);font-size:9px;color:var(--outline);letter-spacing:0.06em;text-transform:uppercase;">${mol.type}</span>
              </div>
              <label class="mvr-toggle" style="margin:0;">
                <input type="checkbox" checked data-molecule-id="${mol.id}" class="js-scene-tree-toggle" />
                <span class="mvr-toggle-track"></span>
              </label>
            </div>`,
            )
            .join("")}
        </div>
      </div>
      <div class="mvr-divider"></div>`;
    this.panelElement.insertBefore(section, this.panelElement.firstChild);
  }

  // -- Event registration ---------------------------------------------------

  onRepresentationChange(cb: (mode: RepresentationMode) => void): void {
    this.representationCallbacks.push(cb);
  }
  onColorSchemeChange(cb: (mode: ColorSchemeMode) => void): void {
    this.colorSchemeCallbacks.push(cb);
  }
  onVisibilityChange(cb: (type: "atoms" | "bonds", v: boolean) => void): void {
    this.visibilityCallbacks.push(cb);
  }
  onOpacityChange(cb: (v: number) => void): void {
    this.opacityCallbacks.push(cb);
  }
  onRecenter(cb: () => void): void {
    this.recenterCallbacks.push(cb);
  }
  onScreenshot(cb: () => void): void {
    this.screenshotCallbacks.push(cb);
  }
  onShare(cb: () => void): void {
    this.shareCallbacks.push(cb);
  }

  // -- DOM ------------------------------------------------------------------

  private buildPanel(): HTMLElement {
    const panel = document.createElement("div");
    panel.className = "mvr-panel mvr-panel-right";

    panel.innerHTML = `
      <!-- Header -->
      <div>
        <h2 class="mvr-panel-title">Molecular Controls</h2>
        <p class="mvr-panel-subtitle">Active Structure: —</p>
      </div>

      <div class="mvr-divider"></div>

      <!-- Representation -->
      <div>
        <p class="mvr-section-label">Representation</p>
        <select id="repr-select" class="mvr-select">
          <option value="spacefill">Spacefill</option>
          <option value="ball-stick" selected>Ball &amp; Stick</option>
        </select>
      </div>

      <!-- Color scheme -->
      <div>
        <p class="mvr-section-label">Color Scheme</p>
        <select id="color-select" class="mvr-select">
          <option value="cpk">CPK</option>
          <option value="elemental">Elemental</option>
          <option value="custom">Custom</option>
        </select>
      </div>

      <div class="mvr-divider"></div>

      <!-- Visibility toggles - defaults match ball-stick: both ON -->
      <div>
        <p class="mvr-section-label">Visibility</p>
        <div style="display:flex;flex-direction:column;gap:var(--space-xs);">
          <div class="mvr-toggle-row">
            <span class="mvr-toggle-label">Show Atoms</span>
            <label class="mvr-toggle">
              <input type="checkbox" id="toggle-atoms" checked />
              <span class="mvr-toggle-track"></span>
            </label>
          </div>
          <div class="mvr-toggle-row">
            <span class="mvr-toggle-label">Show Bonds</span>
            <label class="mvr-toggle">
              <input type="checkbox" id="toggle-bonds" checked />
              <span class="mvr-toggle-track"></span>
            </label>
          </div>
        </div>
      </div>

      <!-- Per-component visibility (populated dynamically after molecule load) -->
      <div id="subset-section" style="display:none;">
        <p class="mvr-section-label" style="margin-top:var(--space-sm);">By Component</p>
        <div id="subset-toggles" style="display:flex;flex-direction:column;gap:var(--space-xs);"></div>
      </div>

      <!-- Opacity slider -->
      <div class="mvr-slider-wrap">
        <div class="mvr-slider-header">
          <span class="mvr-section-label" style="margin:0;">Opacity</span>
          <span class="mvr-slider-value js-opacity-val">100%</span>
        </div>
        <input type="range" class="mvr-slider js-opacity-slider" min="0" max="100" value="100" />
      </div>

      <div class="mvr-divider"></div>

      <!-- Atom inspector (hidden until atom picked) -->
      <div class="mvr-atom-inspector" id="atom-inspector" style="display:none;"></div>

      <!-- Trajectory controls (hidden until trajectory loaded) -->
      <div id="trajectory-section" style="display:none;flex-direction:column;gap:var(--space-md);">
        <div class="mvr-divider"></div>
        <div>
          <p class="mvr-section-label">Trajectory</p>
          <div class="mvr-btn-row" style="grid-template-columns:1fr 1fr 1fr;margin-bottom:var(--space-md);">
            <button class="mvr-btn-ghost js-traj-play"  title="Play">▶</button>
            <button class="mvr-btn-ghost js-traj-pause" title="Pause">⏸</button>
            <button class="mvr-btn-ghost js-traj-stop"  title="Stop">⏹</button>
          </div>
          <div class="mvr-slider-wrap" style="margin-bottom:var(--space-sm);">
            <div class="mvr-slider-header">
              <span class="mvr-section-label" style="margin:0;">Frame</span>
              <span class="mvr-slider-value js-traj-frame-val">0</span>
            </div>
            <input type="range" class="mvr-slider js-traj-frame" min="0" max="100" value="0" />
          </div>
          <div class="mvr-slider-wrap">
            <div class="mvr-slider-header">
              <span class="mvr-section-label" style="margin:0;">Speed</span>
              <span class="mvr-slider-value js-traj-speed-val">1.0×</span>
            </div>
            <input type="range" class="mvr-slider js-traj-speed" min="0.1" max="5" step="0.1" value="1" />
          </div>
        </div>
      </div>

      <!-- Bottom actions -->
      <div style="margin-top:auto;display:flex;flex-direction:column;gap:var(--space-sm);">
        <button class="mvr-btn-ghost js-recenter-btn" style="width:100%;">
          ${ICON_CROSSHAIR} Recenter Molecule
        </button>
        <div class="mvr-btn-row">
          <button class="mvr-btn-ghost js-screenshot-btn" title="Screenshot">${ICON_CAMERA}</button>
          <button class="mvr-btn-ghost js-share-btn"      title="Share">${ICON_SHARE}</button>
        </div>
      </div>`;
    this.wireControlEvents(panel);
    return panel;
  }

  private wireControlEvents(panel: HTMLElement): void {
    // Representation — also updates atom/bond toggle defaults when mode changes
    panel
      .querySelector<HTMLSelectElement>("#repr-select")!
      .addEventListener("change", (e) => {
        const mode = (e.target as HTMLSelectElement)
          .value as RepresentationMode;
        this.representationMode = mode;
        this.applyModeDefaults(mode, panel, true);
      });

    // Color scheme
    panel
      .querySelector<HTMLSelectElement>("#color-select")!
      .addEventListener("change", (e) => {
        const mode = (e.target as HTMLSelectElement).value as ColorSchemeMode;
        this.colorSchemeMode = mode;
        this.colorSchemeCallbacks.forEach((cb) => cb(mode));
      });

    // Visibility toggles — manual overrides, never locked
    panel
      .querySelector<HTMLInputElement>("#toggle-atoms")!
      .addEventListener("change", (e) => {
        const checked = (e.target as HTMLInputElement).checked;
        this.showAtoms = checked;
        this.visibilityCallbacks.forEach((cb) => cb("atoms", checked));
      });

    panel
      .querySelector<HTMLInputElement>("#toggle-bonds")!
      .addEventListener("change", (e) => {
        const checked = (e.target as HTMLInputElement).checked;
        this.showBonds = checked;
        this.visibilityCallbacks.forEach((cb) => cb("bonds", checked));
      });

    // Opacity
    const opacitySlider =
      panel.querySelector<HTMLInputElement>(".js-opacity-slider")!;
    const opacityVal = panel.querySelector<HTMLElement>(".js-opacity-val")!;
    opacitySlider.addEventListener("input", () => {
      const v = parseInt(opacitySlider.value);
      this.opacity = v;
      opacityVal.textContent = `${v}%`;
      this.opacityCallbacks.forEach((cb) => cb(v / 100));
    });

    // Action buttons
    panel
      .querySelector(".js-recenter-btn")!
      .addEventListener("click", () =>
        this.recenterCallbacks.forEach((cb) => cb()),
      );
    panel
      .querySelector(".js-screenshot-btn")!
      .addEventListener("click", () =>
        this.screenshotCallbacks.forEach((cb) => cb()),
      );
    panel
      .querySelector(".js-share-btn")!
      .addEventListener("click", () =>
        this.shareCallbacks.forEach((cb) => cb()),
      );

    // Scene tree delegated toggle
    panel.addEventListener("change", (e) => {
      const target = e.target as HTMLInputElement;
      if (!target.classList.contains("js-scene-tree-toggle")) return;
      panel.dispatchEvent(
        new CustomEvent("scene-tree-toggle", {
          bubbles: true,
          detail: {
            moleculeId: target.dataset.moleculeId!,
            visible: target.checked,
          },
        }),
      );
    });
  }

  /**
   * Applies atom/bond toggle defaults for a given mode and fires all callbacks.
   * Also resets all component subset checkboxes to their mode-appropriate defaults
   * and fires subset callbacks for each, keeping controller in sync.
   *
   * fireRepresentationCb: pass true when mode changed (not just on load reset).
   */
  private applyModeDefaults(
    mode: RepresentationMode,
    panel: HTMLElement,
    fireRepresentationCb = false,
  ): void {
    const defaults = MODE_DEFAULTS[mode];

    const atomsToggle = panel.querySelector<HTMLInputElement>("#toggle-atoms")!;
    const bondsToggle = panel.querySelector<HTMLInputElement>("#toggle-bonds")!;
    atomsToggle.checked = defaults.atoms;
    bondsToggle.checked = defaults.bonds;
    this.showAtoms = defaults.atoms;
    this.showBonds = defaults.bonds;

    if (fireRepresentationCb) {
      this.representationCallbacks.forEach((cb) => cb(mode));
    }
    this.visibilityCallbacks.forEach((cb) => cb("atoms", defaults.atoms));
    this.visibilityCallbacks.forEach((cb) => cb("bonds", defaults.bonds));

    // Reset all component toggles to mode-appropriate defaults and fire callbacks
    const subsetContainer = panel.querySelector<HTMLElement>("#subset-toggles");
    if (!subsetContainer) return;

    subsetContainer
      .querySelectorAll<HTMLInputElement>("input[type=checkbox]")
      .forEach((input) => {
        const layer = input.id.replace("subset-toggle-", "") as SubsetLayer;
        const isHydrogenLayer = layer.endsWith("_h");
        const baseLayer = isHydrogenLayer
          ? (layer.slice(0, -2) as SubsetLayer)
          : layer;

        let newChecked: boolean;
        if (mode === "cartoon") {
          // Polymer layers ON, everything else OFF
          newChecked = CARTOON_POLYMER_LAYERS.has(baseLayer as any);
        } else {
          newChecked = true;
        }

        if (input.checked !== newChecked) {
          input.checked = newChecked;
          this.subsetVisibilityCallbacks.forEach((cb) => cb(layer, newChecked));
        }
      });
  }
}

// -- Constants ----------------------------------------------------------------

const MOLECULE_TYPE_COLORS: Record<string, string> = {
  protein: "var(--primary-container)",
  ligand: "var(--secondary)",
  solvent: "var(--outline)",
};

const ICON_CROSSHAIR = `<svg viewBox="0 0 24 24" width="16" height="16" style="stroke:currentColor;fill:none;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round;flex-shrink:0;"><circle cx="12" cy="12" r="10"/><line x1="22" y1="12" x2="18" y2="12"/><line x1="6" y1="12" x2="2" y2="12"/><line x1="12" y1="6" x2="12" y2="2"/><line x1="12" y1="22" x2="12" y2="18"/></svg>`;
const ICON_CAMERA = `<svg viewBox="0 0 24 24" width="16" height="16" style="stroke:currentColor;fill:none;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round;"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>`;
const ICON_SHARE = `<svg viewBox="0 0 24 24" width="16" height="16" style="stroke:currentColor;fill:none;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round;"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>`;
