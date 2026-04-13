import * as THREE from "three";
import ThreeMeshUI from "three-mesh-ui";
import type { MoleculeController } from "../World/MoleculeController";
import type { Atom } from "../molstar/molstarUtils";

const FONT_JSON = "https://unpkg.com/three-mesh-ui@6.5.4/examples/assets/Roboto-msdf.json";
const FONT_PNG  = "https://unpkg.com/three-mesh-ui@6.5.4/examples/assets/Roboto-msdf.png";

// Colors matching the mockup design tokens
const Colors = {
  panelBg: new THREE.Color(0x0d0d0d),
  sectionBg: new THREE.Color(0x181818),
  accent: new THREE.Color(0x1d9e75), // teal
  accentLight: new THREE.Color(0x4ecba0),
  textMain: new THREE.Color(0xcccccc),
  textDim: new THREE.Color(0x666660),
  textAccent: new THREE.Color(0x4ecba0),
  border: new THREE.Color(0x2a2a2a),
  hover: new THREE.Color(0x252525),
  btnActive: new THREE.Color(0x1d9e75),
};

const PANEL_W = 0.45; // metres in VR world (was 0.38)
const PANEL_H = 0.58; // (was 0.52)
const PAD = 0.014; // (was 0.012)
const ROW_H = 0.048; // (was 0.044)
const BTN_H = 0.042; // (was 0.038)

// -- Helper functions -----------------------------------------------------------------------------
/**
 * three-mesh-ui v7: setState() takes a plain STRING, not an object.
 * setupState() takes the config object.
 * The TS types ship incomplete - we cast to `any` once here and wrap it
 * so call-sites stay typed.
 */
function setupState(
  block: ThreeMeshUI.Block | ThreeMeshUI.Text,
  config: {
    state: string;
    attributes?: Record<string, unknown>;
    onSet?: () => void;
  },
): void {
  (block as any).setupState(config);
}

function setState(
  block: ThreeMeshUI.Block | ThreeMeshUI.Text,
  state: string,
): void {
  (block as any).setState(state);
}

function makeBlock(options: Record<string, unknown>): ThreeMeshUI.Block {
  return new ThreeMeshUI.Block(options as any);
}

function makeText(
  content: string,
  options?: Record<string, unknown>,
): ThreeMeshUI.Text {
  return new ThreeMeshUI.Text({ content, ...options } as any);
}

function updateTextProperties(text: ThreeMeshUI.Text, props: { content?: string; fontColor?: THREE.Color }): void {
  if (props.content !== undefined)
    (text as any).content = props.content;
  if (props.fontColor !== undefined)
    (text as any).fontColor = props.fontColor;
}
function updateBlockProperties(block: ThreeMeshUI.Block, props: { backgroundColor?: THREE.Color; backgroundOpacity?: number }): void {
  if (props.backgroundColor !== undefined)
    (block as any).backgroundColor = props.backgroundColor;
  if (props.backgroundOpacity !== undefined)
    (block as any).backgroundOpacity = props.backgroundOpacity;
}

// -- Main UI class --------------------------------------------------------------------------------

export interface UIButton {
  block: ThreeMeshUI.Block;
  onSelect: () => void;
}

export class MolecularUIPanel {
  public root: ThreeMeshUI.Block;

  // All interactive blocks — collected so World.ts can pass them to the raycaster
  public interactables: UIButton[] = [];

  private moleculeController: MoleculeController;
  private scene: THREE.Scene;

  private infoText!: ThreeMeshUI.Text;
   private fontsReady = false;

  constructor(moleculeController: MoleculeController, scene: THREE.Scene) {
    this.moleculeController = moleculeController;
    this.scene = scene;

    this.root = new ThreeMeshUI.Block({
      width: PANEL_W,
      height: PANEL_H,
      padding: PAD,
      borderRadius: 0.016,
      backgroundColor: Colors.panelBg,
      backgroundOpacity: 0.92,
      fontFamily: FONT_JSON,
      fontTexture: FONT_PNG,
      // fontFamily: 'https://unpkg.com/three-mesh-ui@7.1.4/examples/assets/Roboto-msdf.json',
      // fontTexture: 'https://unpkg.com/three-mesh-ui@7.1.4/examples/assets/Roboto-msdf.png',
      contentDirection: "column",
      justifyContent: "start",
      alignItems: "center",
    });
  }

  async waitForFonts(): Promise<void> {
    // ThreeMeshUI.update() must run for the font loader to process responses.
    // We poll until the FontLibrary reports all fonts loaded.
    return new Promise((resolve) => {
      const check = () => {
        ThreeMeshUI.update();
        // FontLibrary.loaded is true once all registered font assets are ready
        if ((ThreeMeshUI as any).FontLibrary?.loaded !== false) {
          // Extra safety: wait one more frame for GPU texture upload
          requestAnimationFrame(() => {
            this.fontsReady = true;
            resolve();
          });
        } else {
          requestAnimationFrame(check);
        }
      };
      requestAnimationFrame(check);
    });
  }

  // -- Build UI structure ------------------------------------------------------------------------------
  build(): void {
    if (!this.fontsReady) {
      console.warn("[MolecularUIPanel] build() called before fonts ready — text may be broken");
    }
    console.log('[UI] Building MolecularUIPanel...');
    this.addHeader("MolecularVR");
    this.addDivider();
    this.addSectionLabel("REPRESENTATION");
    this.addSegmentedRow(
      "Mode",
      [
        {
          label: "Space fill",
          onSelect: () =>
            this.moleculeController.setRepresentation("spacefill"),
        },
        {
          label: "Ball+stick",
          onSelect: () =>
            this.moleculeController.setRepresentation("ball-stick"),
        },
      ],
      0,
    );
    this.addSegmentedRow(
      "Color",
      [
        {
          label: "CPK",
          onSelect: () => this.moleculeController.setColorScheme("cpk"),
        },
        {
          label: "Elemental",
          onSelect: () => this.moleculeController.setColorScheme("elemental"),
        },
        {
          label: "Custom",
          onSelect: () => this.moleculeController.setColorScheme("custom"),
        },
      ],
      0,
    );
    this.addToggleRow("Atoms", true, (v) =>
      this.moleculeController.setVisibility("atoms", v),
    );
    this.addToggleRow("Bonds", true, (v) =>
      this.moleculeController.setVisibility("bonds", v),
    );
    this.addDivider();
    this.addSectionLabel("TRAJECTORY");
    this.addButtonRow([
      { label: "Start", onSelect: () => { } },
      { label: "Play", onSelect: () => { } },
      { label: "End", onSelect: () => { } },
    ]);
    this.addDivider();
    this.addAtomInfoSection();
    console.log('[UI] Panel build complete. Interactables:', this.interactables.length);
  }

  // -- Section builders ------------------------------------------------------------------------------

  private addHeader(title: string): void {
    const row = makeBlock({
      width: PANEL_W - PAD * 2,
      height: 0.052,
      contentDirection: "row",
      justifyContent: "center",
      alignItems: "center",
      backgroundOpacity: 0,
      margin: 0.006,
    });
    row.add(
      makeText(title, {
        fontSize: 0.022,
        fontColor: Colors.textMain,
      }),
    );
    this.root.add(row);
  }

  private addDivider(): void {
    const line = makeBlock({
      width: PANEL_W - PAD * 4,
      height: 0.001,
      backgroundColor: Colors.border,
      backgroundOpacity: 1,
      margin: 0.006,
    });
    this.root.add(line);
  }

  private addSectionLabel(text: string): void {
    const row = makeBlock({
      width: PANEL_W - PAD * 2,
      height: 0.026,
      contentDirection: "row",
      justifyContent: "start",
      alignItems: "center",
      backgroundOpacity: 0,
      margin: 0.003,
    });
    row.add(
      makeText(text, {
        fontSize: 0.011,
        fontColor: Colors.textDim,
      }),
    );
    this.root.add(row);
  }

  // A row with a label on the left and 2-3 segmented option buttons on the right.
  // activeIndex is the initially selected option.
  private addSegmentedRow(
    label: string,
    options: Array<{ label: string; onSelect: () => void }>,
    activeIndex: number,
  ): void {
    const row = makeBlock({
      width: PANEL_W - PAD * 2,
      height: ROW_H,
      contentDirection: "row",
      justifyContent: "start",
      alignItems: "center",
      backgroundOpacity: 0,
      margin: 0.003,
    });

    row.add(makeText(label, { fontSize: 0.013, fontColor: Colors.textDim }));

    // Spacer to separate label from buttons
    const spacer = makeBlock({
      width: (PANEL_W - PAD * 2) * 0.1,
      height: 0.01,
      backgroundOpacity: 0,
    });
    row.add(spacer);

    const btnW = ((PANEL_W - PAD * 2) * 0.58) / options.length - 0.004;

    const btns: ThreeMeshUI.Block[] = [];

    options.map((opt, i) => {
      const isActive = i === activeIndex;
      const btn = makeBlock({
        width: btnW,
        height: BTN_H,
        borderRadius: 0.006,
        backgroundColor: isActive ? Colors.accent : Colors.sectionBg,
        backgroundOpacity: isActive ? 0.9 : 0.7,
        justifyContent: "center",
        alignItems: "center",
        margin: 0.002,
      });

      btn.add(
        makeText(opt.label, {
          fontSize: 0.012,
          fontColor: isActive ? new THREE.Color(0xffffff) : Colors.textDim,
        }),
      );

      setupState(btn, { state: "idle" });
      setupState(btn, {
        state: "hovered",
        attributes: { backgroundColor: Colors.hover, backgroundOpacity: 0.9 },
      });
      setupState(btn, {
        state: "selected",
        attributes: { backgroundColor: Colors.accent, backgroundOpacity: 0.9 },
        onSet: () => {
          // Reset all siblings to idle appearance
          btns.forEach((b, j) => {
            setState(b, "idle");
            // Recolor text inside sibling buttons
            const t = (b as any).children?.[0];
            if (t)
              updateTextProperties(t, {
                fontColor: j === i ? new THREE.Color(0xffffff) : Colors.textDim,
              });
          });
          opt.onSelect();
        },
      });

      btns.push(btn);

      setState(btn, isActive ? "selected" : "idle");

      this.interactables.push({ block: btn, onSelect: opt.onSelect });
      row.add(btn);
      return btn;
    });

    this.root.add(row);
  }

  // A row with a label and a toggle button (on/off).
  private addToggleRow(
    label: string,
    initialValue: boolean,
    onChange: (value: boolean) => void,
  ): void {
    let current = initialValue;

    const row = makeBlock({
      width: PANEL_W - PAD * 2,
      height: ROW_H,
      contentDirection: "row",
      justifyContent: "start",
      alignItems: "center",
      backgroundOpacity: 0,
      margin: 0.003,
    });

    row.add(makeText(label, { fontSize: 0.013, fontColor: Colors.textDim }));

    // Spacer to push toggle to right
    const spacer = makeBlock({
      width: (PANEL_W - PAD * 2) * 0.55,
      height: 0.01,
      backgroundOpacity: 0,
    });
    row.add(spacer);

    const toggle = makeBlock({
      width: 0.058,
      height: 0.030,
      borderRadius: 0.015,
      backgroundColor: current ? Colors.accent : Colors.sectionBg,
      backgroundOpacity: 0.9,
      justifyContent: "center",
      alignItems: "center",
    });

    const indicator = makeText(current ? "ON" : "OFF", {
      fontSize: 0.012,
      fontColor: current ? new THREE.Color(0xffffff) : Colors.textDim,
    });
    toggle.add(indicator);

    setupState(toggle, { state: "idle" });
    setupState(toggle, { state: "hovered", attributes: { backgroundOpacity: 1.0 } });
    setupState(toggle, {
      state: "selected",
      onSet: () => {
        current = !current;
        updateBlockProperties(toggle, {
          backgroundColor: current ? Colors.accent : Colors.sectionBg,
          backgroundOpacity: 0.9,
        });
        updateTextProperties(indicator, {
          content: current ? "ON" : "OFF",
          fontColor: current ? new THREE.Color(0xffffff) : Colors.textDim,
        });
        setState(toggle, "idle");
        onChange(current);
      },
    });
    setState(toggle, "idle");

    this.interactables.push({ block: toggle, onSelect: () => setState(toggle, "selected") });
    row.add(toggle);
    this.root.add(row);
  }

  // A row of simple action buttons (trajectory controls etc.)
  private addButtonRow(buttons: Array<{ label: string; onSelect: () => void }>): void {
    const row = makeBlock({
      width: PANEL_W - PAD * 2,
      height: ROW_H,
      contentDirection: "row",
      justifyContent: "center",
      alignItems: "center",
      backgroundOpacity: 0,
      margin: 0.003,
      gap: 0.008,
    });

    for (const btn of buttons) {
      const block = makeBlock({
        width: 0.062,
        height: BTN_H,
        borderRadius: 0.021,
        backgroundColor: Colors.sectionBg,
        backgroundOpacity: 0.8,
        justifyContent: "center",
        alignItems: "center",
      });
      block.add(makeText(btn.label, { fontSize: 0.016, fontColor: Colors.textDim }));

      setupState(block, { state: "idle" });
      setupState(block, { state: "hovered", attributes: { backgroundColor: Colors.hover, backgroundOpacity: 1 } });
      setupState(block, {
        state: "selected",
        attributes: { backgroundColor: Colors.accent, backgroundOpacity: 0.9 },
        onSet: () => {
          btn.onSelect();
          setTimeout(() => setState(block, "idle"), 150);
        },
      });
      setState(block, "idle");

      this.interactables.push({ block, onSelect: btn.onSelect });
      row.add(block);
    }

    this.root.add(row);
  }

  // Atom info area — updated via updateAtomInfo()
  private addAtomInfoSection(): void {
    const container = makeBlock({
      width: PANEL_W - PAD * 2,
      height: 0.085,
      backgroundColor: Colors.sectionBg,
      backgroundOpacity: 0.6,
      borderRadius: 0.008,
      contentDirection: "column",
      justifyContent: "center",
      alignItems: "center",
      margin: 0.004,
    });

    this.infoText = makeText("Select an atom", {
      fontSize: 0.012,
      fontColor: Colors.textDim,
    });
    container.add(this.infoText);
    this.root.add(container);
  }

  // -- Update atom info -----------------------------------------------------------------------
  updateAtomInfo(index: number | null, atoms: Atom[]): void {
    if (index === null || !atoms[index]) {
      updateTextProperties(this.infoText, {
        content: "Select an atom",
        fontColor: Colors.textDim,
      });
      return;
    }

    const atom = atoms[index];
    const lines: string[] = [
      `${atom.element}  ${atom.atomName}`,
      `${atom.residueName} ${atom.residueSeq}  Chain ${atom.chainId}`,
    ];
    if (atom.bFactor != null && Number.isFinite(atom.bFactor)) {
      lines.push(`B ${atom.bFactor.toFixed(1)}  Occ ${atom.occupancy?.toFixed(2) ?? "—"}`);
    }

    updateTextProperties(this.infoText, {
      content: lines.join("\n"),
      fontColor: Colors.textAccent,
    });
    // this.infoText.set({ content: lines.join("\n"), fontColor: Colors.textAccent } as any);
  }

  // -- Placement helpers ----------------------------------------------------------------------------

  /** Place panel in world space — used when VR session is active. */
  placeInWorld(position: THREE.Vector3, rotationY = 0): void {
    if (this.root.parent !== null && !(this.root.parent instanceof THREE.Scene)) {
      this.scene.attach(this.root);
    } else if (!this.root.parent) {
      this.scene.add(this.root);
    }
    this.root.position.copy(position);
    this.root.rotation.set(0, rotationY, 0);
  }

  /** Attach panel to camera for desktop screen-space display (not used — desktop uses DOM). */
  placeOnCamera(camera: THREE.Camera): void {
    camera.add(this.root);
    this.root.position.set(0.28, 0.0, -0.55);
    this.root.rotation.set(0, 0, 0);
  }

  show(): void {
    console.log('[UI] Showing VR panel');
    this.root.visible = true;
  }

  hide(): void {
    console.log('[UI] Hiding VR panel');
    this.root.visible = false;
  }

  dispose(): void {
    console.log('[UI] Disposing VR panel');
    this.root.parent?.remove(this.root);
  }
}