import * as THREE from "three";
import ThreeMeshUI from "three-mesh-ui";
import { MoleculeController } from "../World/MoleculeController";
import type { Atom } from "../molstar/molstarUtils";
import type { TrajectoryPlayer } from "../World/TrajectoryPlayer";

const FONT_JSON =
  "https://unpkg.com/three-mesh-ui@6.5.4/examples/assets/Roboto-msdf.json";
const FONT_PNG =
  "https://unpkg.com/three-mesh-ui@6.5.4/examples/assets/Roboto-msdf.png";

/* ─────────────────────────────────────────────────────────────── */
/* Design Tokens (EXACT from uiTest.html) */
/* ─────────────────────────────────────────────────────────────── */

const Colors = {
  panelBg: new THREE.Color(0x000d0d),
  sectionBg: new THREE.Color(0x181818),
  accent: new THREE.Color(0x1d9e75),
  accentLight: new THREE.Color(0x4ecba0),
  textMain: new THREE.Color(0xcccccc),
  textDim: new THREE.Color(0x666660),
  textAccent: new THREE.Color(0x4ecba0),
  border: new THREE.Color(0x2a2a2a),
  hover: new THREE.Color(0x252525),
};

const LIGHT_Colors = {
  panelBg: new THREE.Color(0xffffff),
  sectionBg: new THREE.Color(0xdcdcdc),
  accent: new THREE.Color(0x1d9e75),
  accentLight: new THREE.Color(0x4ecba0),
  textMain: new THREE.Color(0x111111),
  textDim: new THREE.Color(0x888880),
  textAccent: new THREE.Color(0x1d9e75),
  border: new THREE.Color(0xbbbbbb),
  hover: new THREE.Color(0xcccccc),
};

/* Layout (EXACT) */
const PANEL_W = 0.25;
const PANEL_H = 0.38;
const PAD = 0.007;
const ROW_H = 0.026;
const BTN_H = 0.022;
const INNER_W = PANEL_W - PAD * 2;

/* ─────────────────────────────────────────────────────────────── */

function makeBlock(opts: any) {
  return new ThreeMeshUI.Block(opts);
}

function makeText(content: string, opts: any = {}) {
  return new ThreeMeshUI.Text({ content, ...opts });
}

function updateText(text: ThreeMeshUI.Text, props: any) {
  if (props.content !== undefined) (text as any).content = props.content;
  if (props.fontColor !== undefined) (text as any).fontColor = props.fontColor;
}

function updateBlock(block: ThreeMeshUI.Block, props: any) {
  if (props.backgroundColor !== undefined)
    (block as any).backgroundColor = props.backgroundColor;
  if (props.backgroundOpacity !== undefined)
    (block as any).backgroundOpacity = props.backgroundOpacity;
}

/* ─────────────────────────────────────────────────────────────── */

export interface UIButton {
  block: ThreeMeshUI.Block;
  onSelect: () => void;
}

export class MolecularUIPanel {
  public root: ThreeMeshUI.Block;
  public interactables: UIButton[] = [];

  private controller: MoleculeController;
  private scene: THREE.Scene;
  private lights: {
    ambient: THREE.AmbientLight;
    hemi: THREE.HemisphereLight;
    keyLight: THREE.DirectionalLight;
  };
  private trajectoryPlayer: TrajectoryPlayer | null;

  private infoText!: ThreeMeshUI.Text;
  private currentColors = Colors;
  // private fontsReady = false;

  constructor(
    controller: MoleculeController,
    scene: THREE.Scene,
    lights: {
      ambient: THREE.AmbientLight;
      hemi: THREE.HemisphereLight;
      keyLight: THREE.DirectionalLight;
    },
    trajectoryPlayer?: TrajectoryPlayer,
  ) {
    this.controller = controller;
    this.scene = scene;
    this.lights = lights;
    this.trajectoryPlayer = trajectoryPlayer ?? null;

    this.root = new ThreeMeshUI.Block({
      width: PANEL_W,
      height: PANEL_H,
      padding: PAD,
      borderRadius: 0.01,
      backgroundColor: Colors.panelBg,
      backgroundOpacity: 0.92,
      fontFamily: FONT_JSON,
      fontTexture: FONT_PNG,
      contentDirection: "column",
      justifyContent: "start",
      alignItems: "center",
    });
  }

  /* ─────────────────────────────────────────────────────────────── */
  /* FONT READY */
  /* ─────────────────────────────────────────────────────────────── */

  async waitForFonts(): Promise<void> {
    return new Promise((resolve) => {
      const check = () => {
        ThreeMeshUI.update();
        if ((ThreeMeshUI as any).FontLibrary?.loaded !== false) {
          requestAnimationFrame(() => {
            // this.fontsReady = true;
            resolve();
          });
        } else requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    });
  }

  /* ─────────────────────────────────────────────────────────────── */
  /* BUILD */
  /* ─────────────────────────────────────────────────────────────── */

  build(): void {
    console.log("[UI] Building MolecularUIPanel...");
    this.addHeader("MolecularVR");
    this.addDivider();

    /* REPRESENTATION */
    this.addSectionLabel("REPRESENTATION");

    this.addSegmentedRow(
      "Mode",
      [
        {
          label: "Space fill",
          onSelect: () => this.controller.setRepresentation("spacefill"),
        },
        {
          label: "Ball+stick",
          onSelect: () => this.controller.setRepresentation("ball-stick"),
        },
        {
          label: "Cartoon",
          onSelect: () => this.controller.setRepresentation("cartoon"),
        }
      ],
      0,
    );

    this.addSegmentedRow(
      "Color",
      [
        { label: "CPK", onSelect: () => this.controller.setColorScheme("cpk") },
        {
          label: "Elemental",
          onSelect: () => this.controller.setColorScheme("elemental"),
        },
        {
          label: "Custom",
          onSelect: () => this.controller.setColorScheme("custom"),
        },
      ],
      0,
    );

    this.addToggleRow("Atoms", true, (v) =>
      this.controller.setVisibility("atoms", v),
    );
    this.addToggleRow("Bonds", true, (v) =>
      this.controller.setVisibility("bonds", v),
    );

    this.addDivider();

    /* TRAJECTORY */
    if (this.trajectoryPlayer) {
      this.addSectionLabel("TRAJECTORY");
      this.addButtonRow([
        { label: "Start", onSelect: () => this.trajectoryPlayer?.play() },
        { label: "Pause/Play", onSelect: () => this.trajectoryPlayer?.pause() },
        { label: "End", onSelect: () => this.trajectoryPlayer?.stop() },
      ]);

      const frameCount = this.trajectoryPlayer.getFrameCount();

      this.addSliderRow("Frame", 0, frameCount - 1, 0, (v) =>
        this.trajectoryPlayer?.setFrame(Math.floor(v)),
      );

      this.addSliderRow("Speed", 0.1, 5, 1, (v) =>
        this.trajectoryPlayer?.setSpeed(v),
      );

      // this.addSegmentedRow(
      //   "Frame",
      //   [
      //     {
      //       label: "Reset",
      //       onSelect: () => this.trajectoryPlayer?.setFrame(0),
      //     },
      //     {
      //       label: "Prev",
      //       onSelect: () => {
      //         const f = this.trajectoryPlayer!.getCurrentFrame();
      //         this.trajectoryPlayer!.setFrame(Math.max(0, f - 1));
      //       },
      //     },
      //     {
      //       label: "Next",
      //       onSelect: () => {
      //         const f = this.trajectoryPlayer!.getCurrentFrame();
      //         this.trajectoryPlayer!.setFrame(Math.min(frameCount - 1, f + 1));
      //       },
      //     },
      //     {
      //       label: "End",
      //       onSelect: () => this.trajectoryPlayer?.setFrame(frameCount - 1),
      //     },
      //   ],
      //   0,
      // );
    }

    this.addDivider();

    /* THEME */
    this.addSectionLabel("THEME");

    this.addSegmentedRow(
      "Mode",
      [
        { label: "Light", onSelect: () => this.setTheme("light") },
        { label: "Dark", onSelect: () => this.setTheme("dark") },
      ],
      1,
    );

    this.addDivider();
    this.addAtomInfoSection();
    console.log(
      "[UI] Panel build complete. Interactables:",
      this.interactables.length,
    );
  }

  /* ─────────────────────────────────────────────────────────────── */
  /* UI BUILDERS */
  /* ─────────────────────────────────────────────────────────────── */

  private addHeader(title: string) {
    const row = makeBlock({
      width: INNER_W,
      height: 0.026,
      backgroundOpacity: 0,
    });
    row.add(
      makeText(title, {
        fontSize: 0.011,
        fontColor: this.currentColors.textMain,
      }),
    );
    this.root.add(row);
  }

  private addDivider() {
    this.root.add(
      makeBlock({
        width: INNER_W * 0.96,
        height: 0.001,
        backgroundColor: this.currentColors.border,
        backgroundOpacity: 1,
      }),
    );
  }

  private addSectionLabel(text: string) {
    const row = makeBlock({
      width: INNER_W,
      height: 0.013,
      backgroundOpacity: 0,
    });
    row.add(
      makeText(text, {
        fontSize: 0.006,
        fontColor: this.currentColors.textDim,
      }),
    );
    this.root.add(row);
  }

  /* ─────────────────────────────────────────────────────────────── */
  /* SEGMENTED ROW */
  /* ─────────────────────────────────────────────────────────────── */

  private addSegmentedRow(
    label: string,
    options: { label: string; onSelect: () => void }[],
    initialIndex: number,
  ) {
    let active = initialIndex;
    let hovered = -1;

    const row = makeBlock({
      width: INNER_W,
      height: ROW_H,
      contentDirection: "row",
      alignItems: "center",
      backgroundOpacity: 0,
    });

    row.add(
      makeText(label, {
        fontSize: 0.007,
        fontColor: this.currentColors.textDim,
      }),
    );

    const btns: any[] = [];

    const render = () => {
      btns.forEach(({ btn, text }, i) => {
        const isActive = i === active;
        const isHover = i === hovered;

        let bg = this.currentColors.sectionBg;
        let fg = this.currentColors.textDim;
        let op = 0.7;

        if (isActive) {
          bg = this.currentColors.accent;
          fg = new THREE.Color(0xffffff);
          op = 0.9;
        } else if (isHover) {
          bg = this.currentColors.hover;
          fg = this.currentColors.textMain;
          op = 1;
        }

        btn.set({ backgroundColor: bg, backgroundOpacity: op });
        text.set({ fontColor: fg });
      });
    };

    options.forEach((opt, i) => {
      const btn = makeBlock({
        width: 0.05,
        height: BTN_H,
        justifyContent: "center",
        alignItems: "center",
      });

      const text = makeText(opt.label, { fontSize: 0.0065 });
      btn.add(text);

      btn.userData = {
        hover: () => {
          hovered = i;
          render();
        },
        unhover: () => {
          hovered = -1;
          render();
        },
        click: () => {
          active = i;
          hovered = -1;
          render();
          opt.onSelect();
        },
      };

      this.interactables.push({
        block: btn,
        onSelect: () => btn.userData.click(),
      });

      btns.push({ btn, text });
      row.add(btn);
    });

    this.root.add(row);
    render();
  }

  /* ─────────────────────────────────────────────────────────────── */

  private addToggleRow(
    label: string,
    initial: boolean,
    onChange: (v: boolean) => void,
  ) {
    let state = initial;

    const row = makeBlock({
      width: INNER_W,
      height: ROW_H,
      backgroundOpacity: 0,
    });

    row.add(
      makeText(label, {
        fontSize: 0.007,
        fontColor: this.currentColors.textDim,
      }),
    );

    const toggle = makeBlock({
      width: 0.032,
      height: 0.016,
      backgroundColor: state
        ? this.currentColors.accent
        : this.currentColors.sectionBg,
      justifyContent: "center",
      alignItems: "center",
    });

    const text = makeText(state ? "ON" : "OFF", { fontSize: 0.006 });
    toggle.add(text);

    toggle.userData = {
      click: () => {
        state = !state;
        updateBlock(toggle, {
          backgroundColor: state
            ? this.currentColors.accent
            : this.currentColors.sectionBg,
        });
        updateText(text, { content: state ? "ON" : "OFF" });
        onChange(state);
      },
    };

    this.interactables.push({
      block: toggle,
      onSelect: () => toggle.userData.click(),
    });

    row.add(toggle);
    this.root.add(row);
  }

  /* ─────────────────────────────────────────────────────────────── */

  private addButtonRow(buttons: { label: string; onSelect: () => void }[]) {
    const row = makeBlock({
      width: INNER_W,
      height: ROW_H,
      contentDirection: "row",
      justifyContent: "center",
    });

    buttons.forEach((b) => {
      const btn = makeBlock({
        width: 0.028,
        height: BTN_H,
        backgroundColor: this.currentColors.sectionBg,
        justifyContent: "center",
        alignItems: "center",
      });

      btn.add(makeText(b.label, { fontSize: 0.008 }));

      btn.userData = { click: b.onSelect };

      this.interactables.push({
        block: btn,
        onSelect: () => btn.userData.click(),
      });

      row.add(btn);
    });

    this.root.add(row);
  }

  private addSliderRow(
    label: string,
    min: number,
    max: number,
    initial: number,
    onChange: (v: number) => void,
  ) {
    let value = initial;

    const row = makeBlock({
      width: INNER_W,
      height: ROW_H,
      contentDirection: "row",
      alignItems: "center",
      backgroundOpacity: 0,
    });

    // Label
    const labelText = makeText(label, {
      fontSize: 0.007,
      fontColor: this.currentColors.textDim,
    });

    row.add(labelText);

    // Track
    const track = makeBlock({
      width: 0.12,
      height: 0.004,
      backgroundColor: this.currentColors.sectionBg,
      backgroundOpacity: 1,
    });

    // Handle
    const handle = makeBlock({
      width: 0.01,
      height: 0.02,
      backgroundColor: this.currentColors.accent,
    });

    track.add(handle);
    row.add(track);

    // Value text
    const valueText = makeText(String(value), {
      fontSize: 0.006,
      fontColor: this.currentColors.textMain,
    });

    row.add(valueText);

    const updateUI = () => {
      const t = (value - min) / (max - min);
      handle.position.x = (t - 0.5) * 0.12;
      updateText(valueText, { content: value.toFixed(2) });
      // valueText.set({ content: value.toFixed(2) });
    };

    updateUI();

    // Interaction
    handle.userData = {
      dragging: false,

      click: () => {
        handle.userData.dragging = true;
      },

      release: () => {
        handle.userData.dragging = false;
      },

      drag: (x: number) => {
        const t = THREE.MathUtils.clamp(x / 0.12 + 0.5, 0, 1);
        value = min + t * (max - min);
        updateUI();
        onChange(value);
      },
    };

    this.interactables.push({
      block: handle,
      onSelect: () => handle.userData.click(),
    });

    this.root.add(row);
  }

  /* ─────────────────────────────────────────────────────────────── */

  private addAtomInfoSection() {
    const box = makeBlock({
      width: INNER_W,
      height: 0.042,
      backgroundColor: this.currentColors.sectionBg,
      justifyContent: "center",
      alignItems: "center",
    });

    this.infoText = makeText("Select an atom", {
      fontSize: 0.007,
      fontColor: this.currentColors.textDim,
    });

    box.add(this.infoText);
    this.root.add(box);
  }

  /* ─────────────────────────────────────────────────────────────── */

  updateAtomInfo(index: number | null, atoms: Atom[]) {
    if (index === null || !atoms[index]) {
      updateText(this.infoText, { content: "Select an atom" });
      return;
    }

    const a = atoms[index];

    const text = `${a.element} ${a.atomName}\n${a.residueName} ${a.residueSeq}`;

    updateText(this.infoText, {
      content: text,
      fontColor: this.currentColors.textAccent,
    });
  }

  /* ─────────────────────────────────────────────────────────────── */

  setTheme(mode: "light" | "dark") {
    this.currentColors = mode === "light" ? LIGHT_Colors : Colors;

    // this.root.set({
    //   backgroundColor: this.currentColors.panelBg,
    // });
    updateBlock(this.root, { backgroundColor: this.currentColors.panelBg });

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

    // this.controller.setTheme(mode);
  }

  /* ─────────────────────────────────────────────────────────────── */

  placeInWorld(pos: THREE.Vector3, rotY = 0) {
    this.scene.add(this.root);
    this.root.position.copy(pos);
    this.root.rotation.set(0, rotY, 0);
  }

  placeOnCamera(camera: THREE.Camera) {
    camera.add(this.root);
    this.root.position.set(0.28, 0.02, -0.55);
    this.root.rotation.set(0, 0, 0);
  }

  show(): void {
    console.log("[UI] Showing VR panel");
    this.root.visible = true;
  }
  hide(): void {
    console.log("[UI] Hiding VR panel");
    this.root.visible = false;
  }
  dispose(): void {
    console.log("[UI] Disposing VR panel");
    this.root.parent?.remove(this.root);
  }
}
