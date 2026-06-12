/**
 * ControlsPanel.ts
 *
 * Right-sidebar molecular controls.
 *
 * Component tree per detected layer:
 *
 *   ▼  👁  Protein                ← chevron + master eye + label (header row)
 *        👁  Atoms                ← indented child eye button
 *        👁  Bonds
 *        👁  Hydrogens            ← only when hydrogen layer is present
 *
 * Behaviour:
 *   - Master eye ON  → all child eyes turn ON,  callbacks fire for each child.
 *   - Master eye OFF → all child eyes turn OFF, callbacks fire for each child.
 *   - Child eyes are independently togglable after that.
 *   - On representation change all eyes are reset to mode defaults.
 *   - Global "Show Atoms / Show Bonds" section removed — redundant with tree.
 */

import type { TrajectoryPlayer } from "../World/TrajectoryPlayer";
import type { Atom } from "../molstar/molstarUtils";
import type { SubsetLayer } from "../World/MoleculeController";
import { CARTOON_POLYMER_LAYERS } from "../World/MoleculeController";

export type RepresentationMode = "spacefill" | "ball-stick" | "cartoon";
export type ColorSchemeMode = "cpk" | "elemental" | "custom";

// -- Mode defaults -------------------------------------------------------------

interface ModeDefault {
  atoms: boolean;
  bonds: boolean;
}
const MODE_DEFAULTS: Record<RepresentationMode, ModeDefault> = {
  spacefill: { atoms: true, bonds: false },
  "ball-stick": { atoms: true, bonds: true },
  cartoon: { atoms: false, bonds: false },
};

// -- Labels / ordering ---------------------------------------------------------

const LAYER_LABELS: Partial<Record<string, string>> = {
  protein: "Protein",
  dna: "DNA",
  rna: "RNA",
  ligand: "Ligand",
  saccharide: "Saccharide",
  lipid: "Lipids",
  water: "Water",
  ion: "Ions",
  solvent: "Solvent",
  other: "Other",
};

const LAYER_ORDER: string[] = [
  "protein",
  "dna",
  "rna",
  "ligand",
  "saccharide",
  "lipid",
  "water",
  "ion",
  "solvent",
  "other",
];

// -- SVG icons -----------------------------------------------------------------

const ICON_EYE = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none"
  stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
  <circle cx="12" cy="12" r="3"/>
</svg>`;

const ICON_EYE_OFF = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none"
  stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
  <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8
           a18.45 18.45 0 0 1 5.06-5.94
           M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8
           a18.5 18.5 0 0 1-2.16 3.19
           m-6.72-1.07a3 3 0 1 1-4.24-4.24"/>
  <line x1="1" y1="1" x2="23" y2="23"/>
</svg>`;

const ICON_CHEVRON_RIGHT = `<svg viewBox="0 0 24 24" width="11" height="11" fill="none"
  stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
  <polyline points="9 18 15 12 9 6"/>
</svg>`;

const ICON_CHEVRON_DOWN = `<svg viewBox="0 0 24 24" width="11" height="11" fill="none"
  stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
  <polyline points="6 9 12 15 18 9"/>
</svg>`;

const ICON_CROSSHAIR = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none"
  stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"
  style="flex-shrink:0">
  <circle cx="12" cy="12" r="10"/>
  <line x1="22" y1="12" x2="18" y2="12"/>
  <line x1="6"  y1="12" x2="2"  y2="12"/>
  <line x1="12" y1="6"  x2="12" y2="2"/>
  <line x1="12" y1="22" x2="12" y2="18"/>
</svg>`;

const ICON_CAMERA = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none"
  stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
  <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/>
  <circle cx="12" cy="13" r="4"/>
</svg>`;

const ICON_SHARE = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none"
  stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
  <circle cx="18" cy="5"  r="3"/>
  <circle cx="6"  cy="12" r="3"/>
  <circle cx="18" cy="19" r="3"/>
  <line x1="8.59"  y1="13.51" x2="15.42" y2="17.49"/>
  <line x1="15.41" y1="6.51"  x2="8.59"  y2="10.49"/>
</svg>`;

// -- ControlsPanel -------------------------------------------------------------

export class ControlsPanel {
  private panelElement!: HTMLElement;
  private cartoonUnlocked = false;
  private representationMode: RepresentationMode = "ball-stick";

  // Callbacks fired toward MoleculeController via UISystem
  private representationCbs: Array<(mode: RepresentationMode) => void> = [];
  private colorSchemeCbs: Array<(mode: ColorSchemeMode) => void> = [];
  private opacityCbs: Array<(v: number) => void> = [];
  private recenterCbs: Array<() => void> = [];
  private screenshotCbs: Array<() => void> = [];
  private shareCbs: Array<() => void> = [];
  private axesCbs: Array<(visible: boolean) => void> = [];
  // Per-subset callbacks — layer is always the exact SubsetLayer (base or _h)
  private subsetMasterCbs: Array<(layer: SubsetLayer, v: boolean) => void> = [];
  private subsetAtomsCbs: Array<(layer: SubsetLayer, v: boolean) => void> = [];
  private subsetBondsCbs: Array<(layer: SubsetLayer, v: boolean) => void> = [];
  private subsetCartoonCbs: Array<(layer: SubsetLayer, v: boolean) => void> =
    [];

  // -- Lifecycle -------------------------------------------------------------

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

  setActiveStructureName(name: string): void {
    const el = this.panelElement?.querySelector<HTMLElement>(
      ".mvr-panel-subtitle",
    );
    if (el) el.textContent = `Active Structure: ${name.toUpperCase()}`;
  }

  // -- Reset on load ---------------------------------------------------------

  /**
   * Called by UISystem.refreshSubsetToggles() on every new molecule load.
   * Resets the representation select to ball-stick and fires the representation
   * callback so MoleculeController syncs, then fires atom/bond visibility defaults.
   */
  resetToLoadDefaults(): void {
    if (!this.panelElement) return;

    // Remove the cartoon option if it was added for a previous structure.
    // It will be re-added by unlockCartoonMode() when SS data arrives.
    const sel =
      this.panelElement.querySelector<HTMLSelectElement>("#repr-select")!;
    const cartoonOpt = sel.querySelector<HTMLOptionElement>(
      'option[value="cartoon"]',
    );
    if (cartoonOpt) sel.removeChild(cartoonOpt);
    this.cartoonUnlocked = false;

    sel.value = "ball-stick";
    this.representationMode = "ball-stick";

    // Hide trajectory section — it will re-appear when activateTrajectoryControls
    // is called for the new molecule (only if a trajectory was uploaded).
    const trajSection = this.panelElement.querySelector<HTMLElement>(
      "#trajectory-section",
    );
    if (trajSection) trajSection.style.display = "none";

    // Fire repr callback so MoleculeController.setRepresentation is called.
    this.representationCbs.forEach((cb) => cb("ball-stick"));
  }

  // -- Component tree --------------------------------------------------------

  /**
   * Builds the collapsible component tree from the detected layers.
   * Fires initial callbacks for every toggle so MoleculeController state
   * matches the UI from the moment the molecule is loaded.
   */
  setSubsetLayers(layers: SubsetLayer[]): void {
    const container =
      this.panelElement?.querySelector<HTMLElement>("#subset-toggles");
    if (!container) return;
    container.innerHTML = "";
    if (layers.length === 0) return;

    const baseLayers = layers.filter((l) => !l.endsWith("_h"));
    const hydrogenLayers = new Set(layers.filter((l) => l.endsWith("_h")));

    const sortedBase = [...baseLayers].sort((a, b) => {
      const ai = LAYER_ORDER.indexOf(a);
      const bi = LAYER_ORDER.indexOf(b);
      return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
    });

    const isCartoon = this.representationMode === "cartoon";
    const { atoms: atomsDef, bonds: bondsDef } =
      MODE_DEFAULTS[this.representationMode];

    for (const baseLayer of sortedBase) {
      const hydrogenLayer = `${baseLayer}_h` as SubsetLayer;
      const hasHydrogens = hydrogenLayers.has(hydrogenLayer);

      // In cartoon mode: polymer master ON (cartoon mesh shows), non-polymer OFF.
      const masterDefault = isCartoon
        ? CARTOON_POLYMER_LAYERS.has(baseLayer as any)
        : true;
      // In cartoon mode atoms/bonds always start OFF (cartoon handles polymers;
      // non-polymer layers need explicit enable).
      const atomsDefault = isCartoon ? false : atomsDef;
      const bondsDefault = isCartoon ? false : bondsDef;
      const hMasterDefault = masterDefault;

      const node = this.buildLayerNode(
        baseLayer as SubsetLayer,
        hasHydrogens ? hydrogenLayer : null,
        masterDefault,
        atomsDefault,
        bondsDefault,
        hMasterDefault,
      );
      container.appendChild(node);

      // Fire initial state so MoleculeController is in sync from load.
      this.subsetMasterCbs.forEach((cb) =>
        cb(baseLayer as SubsetLayer, masterDefault),
      );
      this.subsetAtomsCbs.forEach((cb) =>
        cb(baseLayer as SubsetLayer, atomsDefault),
      );
      this.subsetBondsCbs.forEach((cb) =>
        cb(baseLayer as SubsetLayer, bondsDefault),
      );
      if (hasHydrogens) {
        this.subsetMasterCbs.forEach((cb) => cb(hydrogenLayer, hMasterDefault));
        this.subsetAtomsCbs.forEach((cb) => cb(hydrogenLayer, atomsDefault));
        this.subsetBondsCbs.forEach((cb) => cb(hydrogenLayer, bondsDefault));
      }
    }

    const section =
      this.panelElement?.querySelector<HTMLElement>("#subset-section");
    if (section) section.style.display = "block";
  }

  /**
   * Builds one tree node: a header row + an initially-collapsed children div.
   *
   * Header:  [chevron]  [master-eye]  Label
   * Children (indented, left-border):
   *   [eye] Atoms
   *   [eye] Bonds
   *   [eye] Hydrogens   ← only when hydrogenLayer != null
   */
  private buildLayerNode(
    baseLayer: SubsetLayer,
    hydrogenLayer: SubsetLayer | null,
    masterDefault: boolean,
    atomsDefault: boolean,
    bondsDefault: boolean,
    hMasterDefault: boolean,
  ): HTMLElement {
    const label = LAYER_LABELS[baseLayer as string] ?? baseLayer;
    const isPolymer = CARTOON_POLYMER_LAYERS.has(baseLayer as any);
    const isCartoon = this.representationMode === "cartoon";

    // -- Wrapper --------------------------------------------------------------
    const wrapper = document.createElement("div");
    wrapper.className = "mvr-tree-node";

    // -- Header ---------------------------------------------------------------
    const header = document.createElement("div");
    header.className = "mvr-tree-header";
    header.innerHTML = `
      <button class="mvr-tree-chevron js-chevron" aria-expanded="false">${ICON_CHEVRON_RIGHT}</button>
      <button class="mvr-eye-btn js-master-eye ${masterDefault ? "active" : ""}"
              data-layer="${baseLayer}"
              title="Show/hide ${label}">${masterDefault ? ICON_EYE : ICON_EYE_OFF}</button>
      <span class="mvr-tree-label">${label}</span>`;
    wrapper.appendChild(header);

    // -- Children -------------------------------------------------------------
    const children = document.createElement("div");
    children.className = "mvr-tree-children";

    // For polymer layers, always build the Cartoon row — it is hidden via CSS
    // display:none when not in cartoon mode and revealed by applyModeDefaults.
    // Building it at construction time avoids timing issues with async SS loading.
    const childDefs: Array<{
      label: string;
      layer: SubsetLayer;
      type: "atoms" | "bonds" | "master" | "cartoon";
      active: boolean;
      hiddenOutsideCartoon?: boolean;
    }> = [
      ...(isPolymer
        ? [
            {
              label: "Cartoon",
              layer: baseLayer,
              type: "cartoon" as const,
              active: isCartoon,
              hiddenOutsideCartoon: true,
            },
          ]
        : []),
      { label: "Atoms", layer: baseLayer, type: "atoms", active: atomsDefault },
      { label: "Bonds", layer: baseLayer, type: "bonds", active: bondsDefault },
      ...(hydrogenLayer
        ? [
            {
              label: "Hydrogens",
              layer: hydrogenLayer,
              type: "master" as const,
              active: hMasterDefault,
            },
          ]
        : []),
    ];

    for (const def of childDefs) {
      const row = document.createElement("div");
      row.className = "mvr-tree-child-row";
      // Cartoon row is hidden when not in cartoon mode, shown by applyModeDefaults.
      if (def.hiddenOutsideCartoon && !isCartoon) row.style.display = "none";
      row.innerHTML = `
        <button class="mvr-eye-btn js-child-eye ${def.active ? "active" : ""}"
                data-layer="${def.layer}"
                data-type="${def.type}"
                title="${def.label}">${def.active ? ICON_EYE : ICON_EYE_OFF}</button>
        <span class="mvr-tree-child-label">${def.label}</span>`;
      children.appendChild(row);
    }

    wrapper.appendChild(children);

    // -- Events ---------------------------------------------------------------

    // Chevron: expand / collapse children
    header
      .querySelector<HTMLButtonElement>(".js-chevron")!
      .addEventListener("click", () => {
        const expanded = children.classList.toggle("expanded");
        const chevron = header.querySelector<HTMLButtonElement>(".js-chevron")!;
        chevron.setAttribute("aria-expanded", String(expanded));
        chevron.innerHTML = expanded ? ICON_CHEVRON_DOWN : ICON_CHEVRON_RIGHT;
      });

    // Master eye: sets all children to the same state and fires each child callback.
    // This is a trigger — children update to match master — but children remain
    // independently clickable afterward (state is not locked).
    header
      .querySelector<HTMLButtonElement>(".js-master-eye")!
      .addEventListener("click", () => {
        const masterBtn =
          header.querySelector<HTMLButtonElement>(".js-master-eye")!;
        const nowOn = !masterBtn.classList.contains("active");
        this.setEyeActive(masterBtn, nowOn);

        // Update every child eye to match master and fire its callback.
        children
          .querySelectorAll<HTMLButtonElement>(".js-child-eye")
          .forEach((childBtn) => {
            this.setEyeActive(childBtn, nowOn);
            // Restore full opacity — children are never locked/disabled.
            childBtn.style.opacity = "";
            this.fireChildCallback(childBtn, nowOn);
          });

        // Fire master callback so controller cascades all flags.
        this.subsetMasterCbs.forEach((cb) => cb(baseLayer, nowOn));
      });

    // Individual child eyes — always independently clickable.
    children.addEventListener("click", (e) => {
      const btn = (e.target as Element).closest<HTMLButtonElement>(
        ".js-child-eye",
      );
      if (!btn) return;
      const nowOn = !btn.classList.contains("active");
      this.setEyeActive(btn, nowOn);
      this.fireChildCallback(btn, nowOn);
    });

    return wrapper;
  }

  /** Fires the correct callback based on data-type. */
  private fireChildCallback(btn: HTMLButtonElement, value: boolean): void {
    const layer = btn.dataset.layer as SubsetLayer;
    const type = btn.dataset.type as "atoms" | "bonds" | "master" | "cartoon";
    if (type === "atoms") this.subsetAtomsCbs.forEach((cb) => cb(layer, value));
    else if (type === "bonds")
      this.subsetBondsCbs.forEach((cb) => cb(layer, value));
    else if (type === "master")
      this.subsetMasterCbs.forEach((cb) => cb(layer, value));
    else if (type === "cartoon")
      this.subsetCartoonCbs.forEach((cb) => cb(layer, value));
  }

  private setEyeActive(btn: HTMLButtonElement, active: boolean): void {
    btn.classList.toggle("active", active);
    btn.innerHTML = active ? ICON_EYE : ICON_EYE_OFF;
  }

  // -- Mode change -----------------------------------------------------------

  /**
   * Resets all tree eye buttons to mode-appropriate defaults and fires all
   * callbacks so MoleculeController stays in sync.
   * Called on representation select change.
   */
  private applyModeDefaults(mode: RepresentationMode): void {
    this.representationMode = mode;
    const isCartoon = mode === "cartoon";
    const { atoms: atomsDef, bonds: bondsDef } = MODE_DEFAULTS[mode];

    const container =
      this.panelElement?.querySelector<HTMLElement>("#subset-toggles");
    if (!container) return;

    container
      .querySelectorAll<HTMLElement>(".mvr-tree-node")
      .forEach((node) => {
        const masterBtn =
          node.querySelector<HTMLButtonElement>(".js-master-eye")!;
        const baseLayer = masterBtn.dataset.layer as SubsetLayer;
        const isPolymer = CARTOON_POLYMER_LAYERS.has(baseLayer as any);
        const masterOn = isCartoon ? isPolymer : true;
        const atomsOn = isCartoon ? false : atomsDef;
        const bondsOn = isCartoon ? false : bondsDef;
        const children = node.querySelector<HTMLElement>(".mvr-tree-children")!;

        // -- Show or hide the Cartoon child row based on mode ----------------
        // The row is always in the DOM (built in buildLayerNode) but hidden outside cartoon mode.
        if (isPolymer) {
          const cartoonRow =
            children
              .querySelector<HTMLElement>('[data-type="cartoon"]')
              ?.closest<HTMLElement>(".mvr-tree-child-row") ?? null;
          if (cartoonRow) cartoonRow.style.display = isCartoon ? "" : "none";
        }

        // -- Update master eye -------------------------------------------------
        this.setEyeActive(masterBtn, masterOn);
        this.subsetMasterCbs.forEach((cb) => cb(baseLayer, masterOn));

        // -- Update existing child eyes ----------------------------------------
        node
          .querySelectorAll<HTMLButtonElement>(".js-child-eye")
          .forEach((childBtn) => {
            const type = childBtn.dataset.type as
              | "atoms"
              | "bonds"
              | "master"
              | "cartoon";
            const layer = childBtn.dataset.layer as SubsetLayer;
            let newOn: boolean;
            if (type === "master") {
              newOn = masterOn;
              this.subsetMasterCbs.forEach((cb) => cb(layer, newOn));
            } else if (type === "atoms") {
              newOn = atomsOn;
              this.subsetAtomsCbs.forEach((cb) => cb(layer, newOn));
            } else if (type === "bonds") {
              newOn = bondsOn;
              this.subsetBondsCbs.forEach((cb) => cb(layer, newOn));
            } else if (type === "cartoon") {
              newOn = true;
              this.subsetCartoonCbs.forEach((cb) => cb(layer, newOn));
            } else {
              newOn = bondsOn;
            }
            this.setEyeActive(childBtn, newOn);
            childBtn.style.opacity = masterOn ? "" : "0.4";
          });
      });
  }

  // -- Cartoon unlock --------------------------------------------------------

  unlockCartoonMode(): void {
    if (this.cartoonUnlocked) return;
    this.cartoonUnlocked = true;
    const sel =
      this.panelElement?.querySelector<HTMLSelectElement>("#repr-select");
    if (!sel) return;
    const opt = document.createElement("option");
    opt.value = "cartoon";
    opt.textContent = "Cartoon";
    sel.appendChild(opt);
  }

  // -- Trajectory controls ---------------------------------------------------

  activateTrajectoryControls(player: TrajectoryPlayer): void {
    const section = this.panelElement?.querySelector<HTMLElement>(
      "#trajectory-section",
    );
    if (!section) return;
    section.style.display = "flex";

    section
      .querySelector<HTMLButtonElement>(".js-traj-play")!
      .addEventListener("click", () => player.play());
    section
      .querySelector<HTMLButtonElement>(".js-traj-pause")!
      .addEventListener("click", () => player.pause());
    section
      .querySelector<HTMLButtonElement>(".js-traj-stop")!
      .addEventListener("click", () => player.stop());

    const speedSlider =
      section.querySelector<HTMLInputElement>(".js-traj-speed")!;
    const frameSlider =
      section.querySelector<HTMLInputElement>(".js-traj-frame")!;
    const speedVal = section.querySelector<HTMLElement>(".js-traj-speed-val")!;
    const frameVal = section.querySelector<HTMLElement>(".js-traj-frame-val")!;

    frameSlider.max = String(player.getFrameCount() - 1);
    speedSlider.addEventListener("input", () => {
      const v = parseFloat(speedSlider.value);
      speedVal.textContent = `${v.toFixed(1)}×`;
      player.setSpeed(v);
    });
    frameSlider.addEventListener("input", () => {
      const v = parseInt(frameSlider.value, 10);
      frameVal.textContent = String(v);
      player.setFrame(v);
    });
  }

  // -- Atom inspector --------------------------------------------------------

  updateAtomInspector(index: number, atoms: Atom[]): void {
    const atom = atoms[index];
    if (!atom) return;
    const el = this.panelElement?.querySelector<HTMLElement>("#atom-inspector");
    if (!el) return;

    const rows: Array<[string, string, boolean?]> = [
      ["Atom", atom.atomName ?? "", false],
      ["Residue", `${atom.residueName ?? ""} ${atom.residueSeq ?? ""}`, true],
      ["Chain", atom.chainId ?? "", false]
    ];
    if (atom.bFactor != null && isFinite(atom.bFactor)) {
      rows.push(["B-factor", atom.bFactor.toFixed(2), false])
    }

    if (atom.occupancy != null && isFinite(atom.occupancy)) {
      rows.push(["Occupancy", atom.occupancy.toFixed(2), false]);
    }
  
    const filteredRows = rows.filter(([, v]) => v !== "");

    el.innerHTML = `
      <div class="mvr-atom-chip">${atom.element ?? "?"}</div>
      <div class="mvr-atom-index">index ${index}</div>
      <table class="mvr-atom-table">
        ${filteredRows
          .map(
            ([label, value, hi]) => `
          <tr>
            <td style="color:var(--on-surface-variant);padding:4px 0;white-space:nowrap;">${label}</td>
            <td style="text-align:right;font-family:var(--font-mono);font-size:13px;
                       color:${hi ? "var(--secondary)" : "var(--on-surface)"};">${value}</td>
          </tr>`,
          )
          .join("")}
      </table>`;
    el.style.display = "block";
  }

  clearAtomInspector(): void {
    const el = this.panelElement?.querySelector<HTMLElement>("#atom-inspector");
    if (el) el.style.display = "none";
  }

  // -- Scene tree ------------------------------------------------------------

  addSceneTreeSection(
    molecules: Array<{
      id: string;
      name: string;
      type: "protein" | "ligand" | "solvent";
    }>,
  ): void {
    this.panelElement?.querySelector("#scene-tree-section")?.remove();
    const section = document.createElement("div");
    section.id = "scene-tree-section";
    const COLORS: Record<string, string> = {
      protein: "var(--primary-container)",
      ligand: "var(--secondary)",
      solvent: "var(--outline)",
    };
    section.innerHTML = `
      <div>
        <p class="mvr-section-label">Scene</p>
        <div style="display:flex;flex-direction:column;gap:6px;">
          ${molecules
            .map(
              (m) => `
            <div style="display:flex;align-items:center;justify-content:space-between;
                        padding:8px var(--space-sm);background:var(--surface-container);
                        border-radius:var(--radius-md);border:1px solid var(--outline-variant);">
              <div style="display:flex;align-items:center;gap:8px;">
                <span style="width:8px;height:8px;border-radius:50%;flex-shrink:0;background:${COLORS[m.type]};"></span>
                <span style="font-size:var(--text-body-sm);color:var(--on-surface);">${m.name}</span>
                <span style="font-family:var(--font-mono);font-size:9px;color:var(--outline);text-transform:uppercase;">${m.type}</span>
              </div>
              <label class="mvr-toggle" style="margin:0;">
                <input type="checkbox" checked data-molecule-id="${m.id}" class="js-scene-tree-toggle"/>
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

  // -- Callback registration -------------------------------------------------

  onRepresentationChange(cb: (mode: RepresentationMode) => void): void {
    this.representationCbs.push(cb);
  }
  onColorSchemeChange(cb: (mode: ColorSchemeMode) => void): void {
    this.colorSchemeCbs.push(cb);
  }
  onOpacityChange(cb: (v: number) => void): void {
    this.opacityCbs.push(cb);
  }
  onRecenter(cb: () => void): void {
    this.recenterCbs.push(cb);
  }
  onScreenshot(cb: () => void): void {
    this.screenshotCbs.push(cb);
  }
  onShare(cb: () => void): void {
    this.shareCbs.push(cb);
  }
  onAxesToggle(cb: (visible: boolean) => void): void {
    this.axesCbs.push(cb);
  }
  onSubsetVisibilityChange(cb: (layer: SubsetLayer, v: boolean) => void): void {
    this.subsetMasterCbs.push(cb);
  }
  onSubsetAtomsChange(cb: (layer: SubsetLayer, v: boolean) => void): void {
    this.subsetAtomsCbs.push(cb);
  }
  onSubsetBondsChange(cb: (layer: SubsetLayer, v: boolean) => void): void {
    this.subsetBondsCbs.push(cb);
  }
  onSubsetCartoonChange(cb: (layer: SubsetLayer, v: boolean) => void): void {
    this.subsetCartoonCbs.push(cb);
  }

  // -- DOM construction ------------------------------------------------------

  private buildPanel(): HTMLElement {
    const panel = document.createElement("div");
    panel.className = "mvr-panel mvr-panel-right";

    panel.innerHTML = `
      <style>
        /* -- Component tree styles ----------------------------------------- */
        .mvr-tree-node         { display:flex; flex-direction:column; }
        .mvr-tree-header       { display:flex; align-items:center; gap:4px; padding:3px 0; }
        .mvr-tree-children     {
          display:none; flex-direction:column; gap:2px;
          margin-left:18px;
          padding-left:10px;
          border-left:1px solid var(--outline-variant);
          margin-top:2px;
          padding-bottom:2px;
        }
        .mvr-tree-children.expanded { display:flex; }
        .mvr-tree-child-row    { display:flex; align-items:center; gap:6px; padding:2px 0; }
        .mvr-tree-label        {
          font-size:var(--text-body-sm, 13px);
          font-weight:500;
          color:var(--on-surface);
          user-select:none;
          flex:1;
        }
        .mvr-tree-child-label  {
          font-size:12px;
          color:var(--on-surface-variant);
          user-select:none;
        }
        .mvr-tree-chevron {
          background:none; border:none; cursor:pointer;
          color:var(--on-surface-variant);
          padding:2px; border-radius:4px;
          display:flex; align-items:center; justify-content:center;
          width:18px; height:18px; flex-shrink:0;
          transition:color 0.12s;
        }
        .mvr-tree-chevron:hover { color:var(--on-surface); }
        .mvr-eye-btn {
          background:none; border:none; cursor:pointer;
          color:var(--outline);
          padding:3px; border-radius:4px;
          display:flex; align-items:center; justify-content:center;
          width:22px; height:22px; flex-shrink:0;
          transition:color 0.12s, background 0.12s;
        }
        .mvr-eye-btn:hover          { color:var(--on-surface); background:var(--surface-container); }
        .mvr-eye-btn.active         { color:var(--primary, #6ea3d4); }
        .mvr-eye-btn.active:hover   { color:var(--on-surface); }
      </style>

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

      <!-- Per-component tree (hidden until molecule loaded) -->
      <div id="subset-section" style="display:none;">
        <p class="mvr-section-label">By Component</p>
        <div id="subset-toggles" style="display:flex;flex-direction:column;gap:6px;"></div>
      </div>

      <!-- Opacity -->
      <div class="mvr-slider-wrap">
        <div class="mvr-slider-header">
          <span class="mvr-section-label" style="margin:0;">Opacity</span>
          <span class="mvr-slider-value js-opacity-val">100%</span>
        </div>
        <input type="range" class="mvr-slider js-opacity-slider" min="0" max="100" value="100"/>
      </div>

      <div class="mvr-divider"></div>

      <!-- Atom inspector -->
      <div class="mvr-atom-inspector" id="atom-inspector" style="display:none;"></div>

      <!-- Trajectory controls -->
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
            <input type="range" class="mvr-slider js-traj-frame" min="0" max="100" value="0"/>
          </div>
          <div class="mvr-slider-wrap">
            <div class="mvr-slider-header">
              <span class="mvr-section-label" style="margin:0;">Speed</span>
              <span class="mvr-slider-value js-traj-speed-val">1.0×</span>
            </div>
            <input type="range" class="mvr-slider js-traj-speed" min="0.1" max="5" step="0.1" value="1"/>
          </div>
        </div>
      </div>

      <!-- Bottom actions -->
      <div style="margin-top:auto;display:flex;flex-direction:column;gap:var(--space-sm);">
        <div class="mvr-toggle-row">
          <span class="mvr-toggle-label">Show Axes</span>
          <label class="mvr-toggle">
            <input type="checkbox" class="js-axes-toggle"/>
            <span class="mvr-toggle-track"></span>
          </label>
        </div>
        <button class="mvr-btn-ghost js-recenter-btn" style="width:100%;">
          ${ICON_CROSSHAIR} Recenter Molecule
        </button>
        <div class="mvr-btn-row">
          <button class="mvr-btn-ghost js-screenshot-btn" title="Screenshot">${ICON_CAMERA}</button>
          <button class="mvr-btn-ghost js-share-btn"      title="Share">${ICON_SHARE}</button>
        </div>
      </div>`;

    this.wireEvents(panel);
    return panel;
  }

  private wireEvents(panel: HTMLElement): void {
    panel
      .querySelector<HTMLSelectElement>("#repr-select")!
      .addEventListener("change", (e) => {
        const mode = (e.target as HTMLSelectElement)
          .value as RepresentationMode;
        this.representationCbs.forEach((cb) => cb(mode));
        this.applyModeDefaults(mode);
      });

    panel
      .querySelector<HTMLSelectElement>("#color-select")!
      .addEventListener("change", (e) => {
        this.colorSchemeCbs.forEach((cb) =>
          cb((e.target as HTMLSelectElement).value as ColorSchemeMode),
        );
      });

    const opacitySlider =
      panel.querySelector<HTMLInputElement>(".js-opacity-slider")!;
    const opacityVal = panel.querySelector<HTMLElement>(".js-opacity-val")!;
    opacitySlider.addEventListener("input", () => {
      const v = parseInt(opacitySlider.value, 10);
      opacityVal.textContent = `${v}%`;
      this.opacityCbs.forEach((cb) => cb(v / 100));
    });

    panel
      .querySelector(".js-recenter-btn")!
      .addEventListener("click", () => this.recenterCbs.forEach((cb) => cb()));
    panel
      .querySelector(".js-screenshot-btn")!
      .addEventListener("click", () =>
        this.screenshotCbs.forEach((cb) => cb()),
      );
    panel
      .querySelector(".js-share-btn")!
      .addEventListener("click", () => this.shareCbs.forEach((cb) => cb()));

    const axesCheckbox = panel.querySelector<HTMLInputElement>(".js-axes-toggle")!;
    axesCheckbox.addEventListener("change", () => {
      this.axesCbs.forEach((cb) => cb(axesCheckbox.checked));
    });
  }
}