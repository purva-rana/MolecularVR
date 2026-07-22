/**
 * MolecularUIPanel.ts
 *
 * three-mesh-ui VR panel — ported from uiPanel.html design.
 *
 * Wiring pattern mirrors ControlsPanel.ts: the panel owns no direct
 * references to scene or lights; all side effects go through
 * MoleculeController and TrajectoryPlayer callbacks.
 *
 * Placement:
 *   placeDesktop(scene)  — adds root to scene at a fixed left-side world
 *                          position, visible outside VR for dev purposes.
 *   placeVR(scene)       — adds root to scene at the right-FOV spawn
 *                          position; the panel is NOT camera-parented so
 *                          users can grab and reposition it freely.
 *
 * The refreshButton mesh is a separate scene object (not a child of root)
 * and should be added to the scene independently.
 *
 * Public API used by World.ts:
 *   panel.build()
 *   panel.placeDesktop(scene)
 *   panel.placeVR(scene)
 *   panel.show() / hide()
 *   panel.setTrajectoryPlayer(player)
 *   panel.updateAtomInfo(index, atoms)
 *   panel.applyRepresentationDefaults(mode)
 *   panel.interactables[]
 *   panel.root
 *   panel.refreshButton     — standalone Three.js mesh for the refresh button
 *   panel.dispose()
 */

import * as THREE from "three";
import ThreeMeshUI from "three-mesh-ui";
import type {
  MoleculeController,
  SubsetLayer,
} from "../World/MoleculeController";
import { CARTOON_POLYMER_LAYERS } from "../World/MoleculeController";
import type { Atom } from "../molstar/molstarUtils";
import type { TrajectoryPlayer } from "../World/TrajectoryPlayer";
import { MODE_DEFAULTS, type RepresentationMode } from "./ControlsPanel";

/* -- Font ---------------------------------------------------------------- */

const FONT_JSON = "/fonts/JetBrainsMono-Regular-msdf.json";
const FONT_PNG = "/fonts/JetBrainsMono-Regular.png";

/* -- Theme --------------------------------------------------------------- */

const PANEL_WIDTH = 0.38;
const CARD_WIDTH = 0.34;
const CONTENT_WIDTH = 0.324; // PANEL_WIDTH minus 0.01 * 2 padding

const COLORS = {
  background: new THREE.Color(0x121413),
  card: new THREE.Color(0x282a29),
  trajectoryCard: new THREE.Color(0x0d1f14), // dark green tint — visually distinct from card bg
  border: new THREE.Color(0x333534),
  accent: new THREE.Color(0x54e98a),
  accentHover: new THREE.Color(0x2ecc71),
  text: new THREE.Color(0xe2e3e0),
  textDim: new THREE.Color(0xbbcbbb),
  danger: new THREE.Color(0xa64040),
  rowBg: new THREE.Color(0x0d0f0e),
  buttonBg: new THREE.Color(0x1a1c1b),
};

const RADIUS = { panel: 0.02, card: 0.006, button: 0.004 };

const FONT_SIZE = { title: 0.022, section: 0.012, body: 0.014, small: 0.013 };

// const BUTTON_HEIGHT = 0.042;
const BUTTON_PADDING = 0.006;
const CHIP_HEIGHT = 0.032;
const CARD_SPACING = 0.004;
const CHIP_GAP = 0.006;
const BUTTON_GAP = 0.016;

/* -- Desktop / VR spawn positions ---------------------------------------- */

// Left side of scene, eye height, angled slightly toward viewer
const DESKTOP_POSITION = new THREE.Vector3(-35, 1.35, -0.1);
const DESKTOP_ROT_Y = 0.4;

// Left of FOV in VR so the molecule (spawned on the forward axis) is not obscured.
// Panel is NOT camera-parented; grab to reposition. HUD button respawns it if lost.
const VR_SPAWN_OFFSET_X = -0.42; // metres left of forward axis
const VR_SPAWN_OFFSET_Y = -0.05; // metres below eye line
const VR_SPAWN_OFFSET_Z = -0.9; // metres in front

/* -- Helpers -------------------------------------------------------------- */

function block(opts: Record<string, unknown>): ThreeMeshUI.Block {
  return new ThreeMeshUI.Block(opts as any);
}

function text(
  content: string,
  opts: Record<string, unknown> = {},
): ThreeMeshUI.Text {
  return new ThreeMeshUI.Text({ content, ...opts } as any);
}

function spacer(width: number): ThreeMeshUI.Block {
  return block({ width, height: 0.001, backgroundOpacity: 0 });
}

/* -- UIButton ------------------------------------------------------------- */

export interface UIButton {
  block: ThreeMeshUI.Block;
  onSelect: () => void;
}

/* -- Panel ---------------------------------------------------------------- */

export class MolecularUIPanel {
  public root: ThreeMeshUI.Block;

  /** Standalone refresh button mesh — add to scene separately. */
  public refreshButton: ThreeMeshUI.Block;

  /** All raycaster targets for World.ts interaction. */
  public interactables: UIButton[] = [];

  private controller: MoleculeController;
  private trajectoryPlayer: TrajectoryPlayer | null;

  // Dynamic text refs updated at runtime
  private frameValueText: ThreeMeshUI.Text | null = null;
  private speedValueText: ThreeMeshUI.Text | null = null;
  private playButtonText: ThreeMeshUI.Text | null = null;

  // Atom info card refs — built once at construction, updated via .set() on
  // selection. Never removed/re-added, so it never trips the layout bug
  // documented on forceRelayout().
  private atomInfoElementText: ThreeMeshUI.Text | null = null;
  private atomInfoNameText: ThreeMeshUI.Text | null = null;
  private atomInfoIndexText: ThreeMeshUI.Text | null = null;
  private atomInfoResidueText: ThreeMeshUI.Text | null = null;
  private atomInfoChainText: ThreeMeshUI.Text | null = null;
  // private atomInfoBFactorText: ThreeMeshUI.Text | null = null;
  // private atomInfoOccupancyText: ThreeMeshUI.Text | null = null;

  // Component visibility toggle refs - built once in buildDynamicComponentsCard,
  // reapplied via applyRepresentationDefaults() on representation switch so the
  // VR panel mirrors ControlsPanel.applyModeDefaults() on desktop.
  private componentToggleRefs: Array<{
    baseLayer: SubsetLayer;
    type: "master" | "atoms" | "bonds" | "H" | "cartoon";
    isPolymer: boolean;
    apply: (active: boolean) => void;
  }> = [];

  constructor(
    controller: MoleculeController,
    trajectoryPlayer?: TrajectoryPlayer,
  ) {
    this.controller = controller;
    this.trajectoryPlayer = trajectoryPlayer ?? null;

    this.root = block({
      width: PANEL_WIDTH,
      padding: 0.01,
      borderRadius: RADIUS.panel,
      backgroundColor: COLORS.background,
      backgroundOpacity: 1,
      fontFamily: FONT_JSON,
      fontTexture: FONT_PNG,
      contentDirection: "column",
      justifyContent: "start",
      alignItems: "center",
    });

    this.refreshButton = this.buildRefreshButton();
  }

  /* -- Placement ------------------------------------------------------------ */

  /**
   * Adds root to scene at a fixed left-side world position for desktop dev use.
   * Also positions the refresh button at top-left below the FileUploadPanel.
   * Safe to call even if already in scene.
   */
  placeDesktop(scene: THREE.Scene): void {
    if (this.root.parent !== scene) {
      scene.add(this.root);
    }
    this.root.position.copy(DESKTOP_POSITION);
    this.root.rotation.set(0, DESKTOP_ROT_Y, 0);
    this.root.scale.setScalar(35);

    // Refresh button: top-left corner, below FileUploadPanel (~y=1.8 at z=-1)
    if (this.refreshButton.parent !== scene) {
      scene.add(this.refreshButton);
    }
    this.refreshButton.position.set(-25, 1.8, -0.1);
    this.refreshButton.rotation.set(0, DESKTOP_ROT_Y, 0);
    this.refreshButton.scale.setScalar(35);
    this.refreshButton.visible = true;
  }

  /**
   * Moves root to the right-FOV VR spawn position.
   * Call on sessionstart; World.ts tickVRPanel will handle grab-repositioning.
   * The refresh button is hidden in VR.
   */
  placeVR(scene: THREE.Scene, xrCamera: THREE.Camera): void {
    if (this.root.parent !== scene) {
      scene.add(this.root);
    }

    // Reset scale — placeDesktop sets scale 35; in VR block widths are in metres so scale must be 1
    this.root.scale.setScalar(1);

    // Spawn left of user's forward direction so the molecule (on the centre axis) is visible.
    // Scale is 1 — ThreeMeshUI block dimensions are already in metres.
    xrCamera.getWorldPosition(this.root.position);
    xrCamera.getWorldQuaternion(this.root.quaternion);
    this.root.translateZ(VR_SPAWN_OFFSET_Z);
    this.root.translateX(VR_SPAWN_OFFSET_X);
    this.root.translateY(VR_SPAWN_OFFSET_Y);

    this.refreshButton.visible = false;
  }

  /* -- Build ---------------------------------------------------------------- */

  build(): void {
    console.log("[MolecularUIPanel] Building...");

    this.root.add(this.buildHeader());
    this.root.add(this.buildRepresentationCard());
    this.root.add(this.buildColorCard());
    this.root.add(this.buildDynamicComponentsCard());
    this.root.add(this.buildAtomInfoCard());
    if (this.trajectoryPlayer) {
      this.root.add(this.buildTrajectoryCard());
    }
    this.root.add(this.buildActionsCard());

    console.log(
      "[MolecularUIPanel] Built. Interactables:",
      this.interactables.length,
    );
  }

  /* -- Lifecycle ------------------------------------------------------------ */

  show(): void {
    this.root.visible = true;
  }

  hide(): void {
    this.root.visible = false;
  }

  dispose(): void {
    // Traverse and dispose all geometries and materials to prevent GPU leaks
    // and remove stale meshes from the scene render list.
    const disposeBlock = (obj: THREE.Object3D) => {
      obj.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.geometry?.dispose();
          if (Array.isArray(mesh.material)) {
            mesh.material.forEach((m) => m.dispose());
          } else {
            (mesh.material as THREE.Material)?.dispose();
          }
        }
      });
    };

    disposeBlock(this.root);
    this.root.parent?.remove(this.root);

    disposeBlock(this.refreshButton);
    this.refreshButton.parent?.remove(this.refreshButton);

    this.interactables = [];
    this.frameValueText = null;
    this.speedValueText = null;
    this.playButtonText = null;
    this.atomInfoElementText = null;
    this.atomInfoNameText = null;
    this.atomInfoIndexText = null;
    this.atomInfoResidueText = null;
    this.atomInfoChainText = null;
    // this.atomInfoBFactorText = null;
    // this.atomInfoOccupancyText = null;
    this.componentToggleRefs = [];
  }

  /* -- Late binding --------------------------------------------------------- */

  setTrajectoryPlayer(player: TrajectoryPlayer): void {
    const wasNull = this.trajectoryPlayer === null;
    this.trajectoryPlayer = player;

    if (wasNull) {
      // Trajectory card wasn't added at build time — insert it before the actions card
      const actionsCard = this.root.children[this.root.children.length - 1];
      const trajectoryCard = this.buildTrajectoryCard();
      this.root.remove(actionsCard);
      this.root.add(trajectoryCard);
      this.root.add(actionsCard);
      // root.add()/remove() does not mark root dirty for Block children — force
      // a full relayout or the actions card (and everything after the insertion
      // point) stays visually and positionally stuck where it was before.
      this.forceRelayout();
      // Force a layout pass so the panel height settles before it is visible
      void this.waitForFonts();
    } else if (this.frameValueText) {
      // Card already present — just update the frame count label
      const frameCount = player.getFrameCount();
      (this.frameValueText as any).set({ content: `0 / ${frameCount - 1}` });
    }
  }

  /* -- Atom info (called by World.ts on atom selection) --------------------- */

  updateAtomInfo(index: number | null, atoms: Atom[]): void {
    const atom = index !== null ? atoms[index] : undefined;

    if (!atom) {
      (this.atomInfoElementText as any)?.set({ content: "-" });
      (this.atomInfoNameText as any)?.set({ content: "-" });
      (this.atomInfoIndexText as any)?.set({ content: "" });
      (this.atomInfoResidueText as any)?.set({ content: "-" });
      (this.atomInfoChainText as any)?.set({ content: "-" });
      // (this.atomInfoBFactorText as any)?.set({ content: "-" });
      // (this.atomInfoOccupancyText as any)?.set({ content: "-" });
      return;
    }

    (this.atomInfoElementText as any)?.set({
      content: atom.element?.trim() || "?",
    });
    (this.atomInfoNameText as any)?.set({
      content: atom.atomName?.trim() || "-",
    });
    (this.atomInfoIndexText as any)?.set({ content: `index ${index}` });

    const residueLabel =
      `${atom.residueName ?? ""} ${atom.residueSeq ?? ""}`.trim();
    (this.atomInfoResidueText as any)?.set({ content: residueLabel || "-" });
    (this.atomInfoChainText as any)?.set({
      content: atom.chainId?.trim() || "-",
    });
    // (this.atomInfoBFactorText as any)?.set({
    //   content:
    //     atom.bFactor != null && isFinite(atom.bFactor)
    //       ? atom.bFactor.toFixed(2)
    //       : "",
    // });
    // (this.atomInfoOccupancyText as any)?.set({
    //   content:
    //     atom.occupancy != null && isFinite(atom.occupancy)
    //       ? atom.occupancy.toFixed(2)
    //       : "",
    // });
  }

  /* -- Representation -> component defaults sync -----------------------------
   * Mirrors ControlsPanel.applyModeDefaults() on desktop: resets every
   * component toggle to the mode's default state and fires the matching
   * MoleculeController setter, so the VR panel and MoleculeController stay
   * in sync the same way the desktop panel does. Called internally when a
   * representation button is clicked in this panel; World.ts can also call
   * it directly if representation is ever switched from the desktop side
   * while the VR panel is mounted.
   */
  applyRepresentationDefaults(mode: RepresentationMode): void {
    const isCartoon = mode === "cartoon";
    const { atoms: atomsDef, bonds: bondsDef } = MODE_DEFAULTS[mode];

    this.componentToggleRefs.forEach((ref) => {
      const masterOn = isCartoon ? ref.isPolymer : true;
      switch (ref.type) {
        case "master":
          ref.apply(masterOn);
          break;
        case "atoms":
          ref.apply(isCartoon ? false : atomsDef);
          break;
        case "bonds":
          ref.apply(isCartoon ? false : bondsDef);
          break;
        case "H":
          ref.apply(masterOn);
          break;
        case "cartoon":
          ref.apply(true);
          break;
      }
    });
  }

  /* -- Panel warmup (poll for stable layout before reveal) ----------------- */

  async waitForFonts(): Promise<void> {
    return new Promise((resolve) => {
      let stableFrames = 0;
      let lastHeight = 0;
      const STABLE_NEEDED = 5;

      const poll = () => {
        ThreeMeshUI.update();
        const currentHeight = (this.root as any).size?.y ?? 0;
        if (
          currentHeight > 0 &&
          Math.abs(currentHeight - lastHeight) < 0.0001
        ) {
          stableFrames++;
        } else {
          stableFrames = 0;
        }
        lastHeight = currentHeight;

        if (stableFrames >= STABLE_NEEDED) {
          requestAnimationFrame(() => resolve());
        } else {
          requestAnimationFrame(poll);
        }
      };
      requestAnimationFrame(poll);
    });
  }

  /**
   * Forces a full layout recompute of the entire panel tree.
   *
   * Why this is necessary: three-mesh-ui's Block.add()/remove() only request
   * an update for INLINE children (text runs). For Block children — every
   * card in this panel — add()/remove() silently rebuilds the children list
   * but never marks the parent dirty. ThreeMeshUI.update() only processes
   * components present in its internal requestedUpdates map, so a structural
   * change (inserting/removing a card) is a complete no-op until something
   * explicitly requests a layout update on an ancestor.
   *
   * This is why setTrajectoryPlayer()'s late card insertion left the actions
   * row visually stuck in its pre-insertion position — and why the old
   * "Refresh UI" button, which only called waitForFonts() (a passive height
   * poll), did nothing: there was never a pending update for it to wait on.
   *
   * Call this anywhere root.add()/root.remove() reorders children, and from
   * the refresh button so it's a genuine fail-safe.
   */
  private forceRelayout(): void {
    (this.root as any).update(true, true, true);
  }

  /* ==========================================================================
     Private builders
  ========================================================================== */

  private buildHeader(): ThreeMeshUI.Block {
    const container = block({
      width: CONTENT_WIDTH,
      padding: 0.02,
      backgroundOpacity: 0,
      justifyContent: "center",
      alignItems: "center",
    });
    container.add(
      text("MOLECULARVR", {
        fontSize: FONT_SIZE.title,
        fontColor: COLORS.accent,
      }),
    );
    return container;
  }

  private buildCard(title: string, hasBackground = false): ThreeMeshUI.Block {
    const card = block({
      width: CARD_WIDTH,
      padding: 0.006,
      margin: CARD_SPACING,
      borderRadius: RADIUS.card,
      backgroundColor: hasBackground ? COLORS.trajectoryCard : COLORS.card,
      backgroundOpacity: hasBackground ? 0.9 : 0,
      contentDirection: "column",
      justifyContent: "start",
      alignItems: "center",
    });

    const headerRow = block({
      width: CONTENT_WIDTH,
      height: 0.028,
      margin: 0.002,
      backgroundOpacity: 0,
      justifyContent: "center",
      alignItems: "start",
    });
    headerRow.add(
      text(title, {
        fontSize: FONT_SIZE.section,
        fontColor: COLORS.text,
      }),
    );
    card.add(headerRow);
    return card;
  }

  private buildDivider(): ThreeMeshUI.Block {
    return block({
      width: CONTENT_WIDTH,
      height: 0.002,
      margin: 0.004,
      backgroundColor: COLORS.border,
      backgroundOpacity: 0.6,
    });
  }

  /* -- Atom info card -------------------------------------------------------
   * Built once at construction (never removed/re-added), so it's immune to
   * the layout bug documented on forceRelayout(). Defaults to "no selection";
   * World.ts drives updateAtomInfo() on every atom pick/deselect.
   */
  private buildAtomInfoCard(): ThreeMeshUI.Block {
    const card = this.buildCard("ATOM INFO");

    const headerColumn = block({
      width: CONTENT_WIDTH,
      backgroundOpacity: 0,
      padding: 0.004,
      contentDirection: "column",
      justifyContent: "start",
      alignItems: "start",
    });

    const elementBlock = block({
      width: CONTENT_WIDTH,
      height: 0.03,
      backgroundOpacity: 0,
      justifyContent: "start",
      alignItems: "center",
    });
    this.atomInfoElementText = text("-", {
      fontSize: FONT_SIZE.title,
      fontColor: COLORS.accent,
    });
    elementBlock.add(this.atomInfoElementText);

    const indexBlock = block({
      width: CONTENT_WIDTH,
      height: 0.016,
      backgroundOpacity: 0,
      justifyContent: "start",
      alignItems: "center",
    });
    this.atomInfoIndexText = text("", {
      fontSize: FONT_SIZE.small,
      fontColor: COLORS.textDim,
    });
    indexBlock.add(this.atomInfoIndexText);

    headerColumn.add(elementBlock);
    headerColumn.add(indexBlock);
    card.add(headerColumn);
    card.add(spacer(0.008));

    const buildDetailRow = (label: string): ThreeMeshUI.Text => {
      const row = block({
        width: CONTENT_WIDTH,
        height: 0.024,
        backgroundOpacity: 0,
        padding: 0.002,
        contentDirection: "row",
        justifyContent: "center",
        alignItems: "center",
      });

      const labelBlock = block({
        width: 0.14,
        height: 0.02,
        backgroundOpacity: 0,
        justifyContent: "start",
        alignItems: "center",
      });
      labelBlock.add(
        text(label, { fontSize: FONT_SIZE.small, fontColor: COLORS.textDim }),
      );

      const valueBlock = block({
        width: CONTENT_WIDTH - 0.14,
        height: 0.02,
        backgroundOpacity: 0,
        justifyContent: "end",
        alignItems: "center",
      });
      const valueText = text("-", {
        fontSize: FONT_SIZE.small,
        fontColor: COLORS.text,
      });
      valueBlock.add(valueText);

      row.add(labelBlock);
      row.add(valueBlock);
      card.add(row);
      return valueText;
    };

    this.atomInfoNameText = buildDetailRow("ATOM");
    this.atomInfoResidueText = buildDetailRow("RESIDUE");
    this.atomInfoChainText = buildDetailRow("CHAIN");
    // this.atomInfoBFactorText = buildDetailRow("B-FACTOR");
    // this.atomInfoOccupancyText = buildDetailRow("OCCUPANCY");

    return card;
  }

  /* -- Generic button builders -------------------------------------------- */

  private buildButton(
    label: string,
    opts: {
      width?: number;
      height?: number;
      active?: boolean;
      hovered?: boolean;
      fontSize?: number;
      backgroundColor?: THREE.Color;
      borderWidth?: number;
    } = {},
  ): { buttonBlock: ThreeMeshUI.Block; labelText: ThreeMeshUI.Text } {
    const isActive = opts.active ?? false;
    const isHovered = opts.hovered ?? false;

    const buttonBlock = block({
      width: opts.width ?? 0.1,
      height: opts.height ?? 0.036,
      padding:
        opts.borderWidth !== undefined ? opts.borderWidth : BUTTON_PADDING,
      borderWidth: opts.borderWidth ?? 0.001,
      borderOpacity: 1,
      borderRadius: RADIUS.button,
      borderColor: isActive || isHovered ? COLORS.accentHover : COLORS.border,
      backgroundColor:
        opts.backgroundColor ??
        (isActive || isHovered ? COLORS.accentHover : COLORS.buttonBg),
      backgroundOpacity: isActive || isHovered ? 0.1 : 0.95,
      justifyContent: "center",
      alignItems: "center",
    });

    const fontColor = isHovered
      ? COLORS.background
      : isActive
        ? COLORS.accent
        : COLORS.text;

    const labelText = text(label, {
      fontSize: opts.fontSize ?? FONT_SIZE.body,
      fontColor,
    });

    buttonBlock.add(labelText);
    return { buttonBlock, labelText };
  }

  private buildChip(
    label: string,
    opts: { width?: number; active?: boolean } = {},
  ): { chipBlock: ThreeMeshUI.Block; labelText: ThreeMeshUI.Text } {
    const isActive = opts.active ?? false;

    const chipBlock = block({
      width: opts.width ?? 0.072,
      height: CHIP_HEIGHT,
      padding: BUTTON_PADDING,
      borderWidth: 0.001,
      borderOpacity: 1,
      borderRadius: RADIUS.button,
      borderColor: COLORS.border,
      backgroundColor: COLORS.buttonBg,
      backgroundOpacity: isActive ? 0.1 : 0.95,
      justifyContent: "center",
      alignItems: "center",
    });

    const labelText = text(label, {
      fontSize: FONT_SIZE.small,
      fontColor: isActive ? COLORS.accent : COLORS.textDim,
    });

    chipBlock.add(labelText);
    return { chipBlock, labelText };
  }

  /**
   * Registers a button as an interactable with active/inactive visual state.
   * Returns the block so callers can lay it out.
   */
  private registerButton(
    buttonBlock: ThreeMeshUI.Block,
    labelText: ThreeMeshUI.Text,
    onClick: () => void,
    initialActive = false,
  ): ThreeMeshUI.Block {
    let active = initialActive;

    const paintActive = (isActive: boolean) => {
      (buttonBlock as any).set({
        borderColor: isActive ? COLORS.accentHover : COLORS.border,
        backgroundOpacity: isActive ? 0.1 : 0.95,
      });
      (labelText as any).set({
        fontColor: isActive ? COLORS.accent : COLORS.text,
      });
    };

    buttonBlock.userData = {
      hover: () => {
        (buttonBlock as any).set({ borderColor: COLORS.accentHover });
      },
      unhover: () => {
        paintActive(active);
      },
      click: () => {
        onClick();
      },
    };

    this.interactables.push({
      block: buttonBlock,
      onSelect: () => {
        buttonBlock.userData.click();
      },
    });

    return buttonBlock;
  }

  /**
   * Builds a segmented control where exactly one button is active.
   */
  private buildSegmentedRow(
    options: Array<{ label: string; onClick: () => void }>,
    initialIndex: number,
    buttonWidth: number,
    rowWidth = CONTENT_WIDTH,
  ): ThreeMeshUI.Block {
    const row = block({
      width: rowWidth,
      backgroundOpacity: 0,
      padding: 0.003,
      contentDirection: "row",
      justifyContent: "center",
      alignItems: "center",
    });

    let activeIndex = initialIndex;

    const buttons: Array<{
      buttonBlock: ThreeMeshUI.Block;
      labelText: ThreeMeshUI.Text;
    }> = [];

    const paintAll = () => {
      buttons.forEach(({ buttonBlock, labelText }, i) => {
        const isActive = i === activeIndex;
        (buttonBlock as any).set({
          borderColor: isActive ? COLORS.accentHover : COLORS.border,
          backgroundColor: isActive ? COLORS.accentHover : COLORS.buttonBg,
          backgroundOpacity: isActive ? 0.1 : 0.95,
        });
        (labelText as any).set({
          fontColor: isActive ? COLORS.accent : COLORS.text,
        });
      });
    };

    row.add(spacer(CHIP_GAP));

    options.forEach((opt, i) => {
      const { buttonBlock, labelText } = this.buildButton(opt.label, {
        width: buttonWidth,
        active: i === initialIndex,
      });

      buttonBlock.userData = {
        hover: () => {
          /* no hover paint — paintAll handles active */
        },
        unhover: () => {
          /* same */
        },
        click: () => {
          activeIndex = i;
          paintAll();
          opt.onClick();
        },
      };

      this.interactables.push({
        block: buttonBlock,
        onSelect: () => buttonBlock.userData.click(),
      });

      buttons.push({ buttonBlock, labelText });
      row.add(buttonBlock);
      row.add(spacer(CHIP_GAP));
    });

    return row;
  }

  /* -- Representation card ------------------------------------------------- */

  private buildRepresentationCard(): ThreeMeshUI.Block {
    const card = this.buildCard("REPRESENTATION");

    const buttonWidth = (CONTENT_WIDTH - CHIP_GAP) / 2;
    const labels: Array<{
      label: string;
      mode: "spacefill" | "ball-stick" | "cartoon";
    }> = [
      { label: "[ BALL+STICK ]", mode: "ball-stick" },
      { label: "[ SPACEFILL ]", mode: "spacefill" },
      { label: "[ CARTOON ]", mode: "cartoon" },
    ];

    let activeIndex = 0;
    const allButtons: Array<{
      buttonBlock: ThreeMeshUI.Block;
      labelText: ThreeMeshUI.Text;
    }> = [];

    const paintAll = () => {
      allButtons.forEach(({ buttonBlock, labelText }, i) => {
        const isActive = i === activeIndex;
        (buttonBlock as any).set({
          borderColor: isActive ? COLORS.accentHover : COLORS.border,
          backgroundColor: isActive ? COLORS.accentHover : COLORS.buttonBg,
          backgroundOpacity: isActive ? 0.1 : 0.95,
        });
        (labelText as any).set({
          fontColor: isActive ? COLORS.accent : COLORS.text,
        });
      });
    };

    for (let rowStart = 0; rowStart < labels.length; rowStart += 2) {
      const gridRow = block({
        width: CONTENT_WIDTH,
        backgroundOpacity: 0,
        contentDirection: "row",
        justifyContent: "center",
        alignItems: "center",
        padding: 0.003,
      });
      gridRow.add(spacer(CHIP_GAP));

      const rowEntries = labels.slice(rowStart, rowStart + 2);
      for (let col = 0; col < rowEntries.length; col++) {
        const idx = rowStart + col;
        const entry = rowEntries[col];
        const { buttonBlock, labelText } = this.buildButton(entry.label, {
          width: buttonWidth,
          active: idx === 0,
        });

        const capturedIdx = idx;
        buttonBlock.userData = {
          hover: () => {},
          unhover: () => {},
          click: () => {
            activeIndex = capturedIdx;
            paintAll();
            this.controller.setRepresentation(entry.mode);
            this.applyRepresentationDefaults(entry.mode);
          },
        };

        this.interactables.push({
          block: buttonBlock,
          onSelect: () => buttonBlock.userData.click(),
        });

        allButtons.push({ buttonBlock, labelText });
        gridRow.add(buttonBlock);
        gridRow.add(spacer(CHIP_GAP));
      }
      card.add(gridRow);
    }

    return card;
  }

  /* -- Color card ---------------------------------------------------------- */

  private buildColorCard(): ThreeMeshUI.Block {
    const card = this.buildCard("COLOR SCHEME");

    const colorOptions: Array<{
      label: string;
      scheme: "cpk" | "elemental" | "custom";
      width: number;
    }> = [
      { label: "CPK", scheme: "cpk", width: 0.08 },
      { label: "ELEMENTAL", scheme: "elemental", width: 0.12 },
      { label: "CUSTOM", scheme: "custom", width: 0.08 },
    ];

    card.add(
      this.buildSegmentedRow(
        colorOptions.map((o) => ({
          label: o.label,
          onClick: () => this.controller.setColorScheme(o.scheme),
        })),
        0,
        0.09,
      ),
    );

    return card;
  }

  /* -- Components card — dynamic, built from detected layers --------------- */

  private buildDynamicComponentsCard(): ThreeMeshUI.Block {
    const card = this.buildCard("COMPONENTS");

    const allLayers = this.controller.getSubsetLayers();

    // Separate base layers from _h hydrogen layers
    const baseLayers = allLayers.filter(
      (l) => !l.endsWith("_h"),
    ) as SubsetLayer[];
    const hydrogenSet = new Set(allLayers.filter((l) => l.endsWith("_h")));

    const LAYER_ORDER = [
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
    const LAYER_LABELS: Record<string, string> = {
      protein: "PROTEIN",
      dna: "DNA",
      rna: "RNA",
      ligand: "LIGAND",
      saccharide: "SACCHARRIDE",
      lipid: "LIPID",
      water: "WATER",
      ion: "ION",
      solvent: "SOLVENT",
      other: "OTHER",
    };

    const sortedBase = [...baseLayers].sort((a, b) => {
      const ai = LAYER_ORDER.indexOf(a as string);
      const bi = LAYER_ORDER.indexOf(b as string);
      return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
    });

    if (sortedBase.length === 0) {
      // Nothing detected yet — show placeholder
      const placeholder = this.buildCard("COMPONENTS");
      const row = block({
        width: CONTENT_WIDTH,
        height: 0.03,
        backgroundOpacity: 0,
        justifyContent: "center",
        alignItems: "center",
      });
      row.add(
        text("NO COMPONENTS", {
          fontSize: FONT_SIZE.small,
          fontColor: COLORS.textDim,
        }),
      );
      placeholder.add(row);
      return placeholder;
    }

    sortedBase.forEach((baseLayer, groupIndex) => {
      const displayName =
        LAYER_LABELS[baseLayer as string] ??
        (baseLayer as string).toUpperCase();
      const isPolymer = CARTOON_POLYMER_LAYERS.has(baseLayer as any);
      const hasHydrogens = hydrogenSet.has(`${baseLayer}_h` as SubsetLayer);

      type ChipDef = {
        label: string;
        type: "atoms" | "bonds" | "H" | "cartoon";
      };
      const chips: ChipDef[] = [
        { label: "ATOMS", type: "atoms" },
        { label: "BONDS", type: "bonds" },
      ];
      if (hasHydrogens) chips.push({ label: "H", type: "H" });
      if (isPolymer) chips.push({ label: "CART", type: "cartoon" });

      const container = block({
        width: CONTENT_WIDTH,
        padding: 0.001,
        margin: 0.003,
        backgroundOpacity: 0,
        contentDirection: "column",
        justifyContent: "start",
        alignItems: "center",
      });

      // Header row: name + ON/OFF toggle
      const headerRow = block({
        width: CONTENT_WIDTH,
        height: 0.03,
        backgroundOpacity: 0,
        contentDirection: "row",
        justifyContent: "center",
        alignItems: "center",
      });

      const nameBlock = block({
        width: 0.24,
        height: 0.03,
        padding: 0.003,
        backgroundOpacity: 0,
        justifyContent: "center",
        textAlign: "left",
      });
      nameBlock.add(
        text(displayName, { fontSize: FONT_SIZE.body, fontColor: COLORS.text }),
      );

      let masterEnabled = this.controller.getToggleState(baseLayer).master;
      const { buttonBlock: toggleBlock, labelText: toggleText } =
        this.buildButton(masterEnabled ? " ON " : "OFF", {
          width: 0.06,
          height: 0.028,
          active: masterEnabled,
        });
      const applyMaster = (active: boolean, fireCallback: boolean) => {
        masterEnabled = active;
        (toggleBlock as any).set({
          borderColor: masterEnabled ? COLORS.accentHover : COLORS.border,
          backgroundColor: masterEnabled ? COLORS.accentHover : COLORS.buttonBg,
          backgroundOpacity: masterEnabled ? 0.1 : 0.95,
        });
        (toggleText as any).set({
          content: masterEnabled ? " ON " : "OFF",
          fontColor: masterEnabled ? COLORS.accent : COLORS.text,
        });
        if (fireCallback) this.controller.setSubsetVisible(baseLayer, masterEnabled);
      };
      toggleBlock.userData = {
        hover: () => {},
        unhover: () => {},
        click: () => applyMaster(!masterEnabled, true),
      };
      this.interactables.push({
        block: toggleBlock,
        onSelect: () => toggleBlock.userData.click(),
      });
      this.componentToggleRefs.push({
        baseLayer,
        type: "master",
        isPolymer,
        apply: (active) => applyMaster(active, true),
      });

      headerRow.add(nameBlock);
      headerRow.add(toggleBlock);
      container.add(headerRow);

      // Chip row
      const chipRow = block({
        width: CONTENT_WIDTH,
        padding: 0.005,
        backgroundOpacity: 0,
        contentDirection: "row",
        justifyContent: "start",
        alignItems: "center",
      });

      chips.forEach((chip) => {
        const layerState = this.controller.getToggleState(baseLayer);
        let chipActive: boolean;
        if (chip.type === "atoms") chipActive = layerState.atoms;
        else if (chip.type === "bonds") chipActive = layerState.bonds;
        else if (chip.type === "H")
          chipActive = this.controller.getToggleState(
            `${baseLayer}_h` as SubsetLayer,
          ).master;
        else chipActive = true; // cartoon: _cartoonLayerEnabled always resets true per mode switch
        const { chipBlock, labelText: chipLabel } = this.buildChip(chip.label, {
          active: chipActive,
        });
        const applyChip = (active: boolean, fireCallback: boolean) => {
          chipActive = active;
          (chipBlock as any).set({
            backgroundOpacity: chipActive ? 0.1 : 0.95,
          });
          (chipLabel as any).set({
            fontColor: chipActive ? COLORS.accent : COLORS.textDim,
          });
          if (!fireCallback) return;
          if (chip.type === "atoms")
            this.controller.setSubsetAtomsEnabled(baseLayer, chipActive);
          else if (chip.type === "bonds")
            this.controller.setSubsetBondsEnabled(baseLayer, chipActive);
          else if (chip.type === "cartoon")
            this.controller.setSubsetCartoonEnabled(
              baseLayer as any,
              chipActive,
            );
          else if (chip.type === "H")
            this.controller.setSubsetVisible(
              `${baseLayer}_h` as SubsetLayer,
              chipActive,
            );
        };
        chipBlock.userData = {
          hover: () => {},
          unhover: () => {},
          click: () => applyChip(!chipActive, true),
        };
        this.interactables.push({
          block: chipBlock,
          onSelect: () => chipBlock.userData.click(),
        });
        this.componentToggleRefs.push({
          baseLayer,
          type: chip.type,
          isPolymer,
          apply: (active) => applyChip(active, true),
        });
        chipRow.add(chipBlock);
        chipRow.add(spacer(CHIP_GAP));
      });

      container.add(chipRow);
      if (groupIndex < sortedBase.length - 1)
        container.add(this.buildDivider());
      card.add(container);
    });

    return card;
  }

  /* -- Trajectory card ----------------------------------------------------- */

  private buildTrajectoryCard(): ThreeMeshUI.Block {
    const card = this.buildCard("TRAJECTORY", true);

    const frameCount = this.trajectoryPlayer?.getFrameCount() ?? 0;
    const frameLabel = frameCount > 0 ? `0 / ${frameCount - 1}` : "-- / --";

    // Frame value row
    const frameRow = this.buildValueRow("FRAME", frameLabel);
    this.frameValueText = frameRow.valueText;
    card.add(frameRow.rowBlock);

    // Playback buttons
    const prevNextRow = block({
      width: CONTENT_WIDTH,
      backgroundOpacity: 0,
      padding: 0.006,
      contentDirection: "row",
      justifyContent: "center",
      alignItems: "center",
    });

    const playbackButtons: Array<{ label: string; onClick: () => void }> = [
      {
        label: "[ PREV ]",
        onClick: () => {
          if (!this.trajectoryPlayer) return;
          const currentFrame = this.trajectoryPlayer.getCurrentFrame();
          this.trajectoryPlayer.setFrame(Math.max(0, currentFrame - 1));
          this.refreshFrameDisplay();
        },
      },
      {
        label: "[ PLAY ]",
        onClick: () => {
          if (!this.trajectoryPlayer) return;
          if (this.trajectoryPlayer.getIsPlaying()) {
            this.trajectoryPlayer.pause();
            if (this.playButtonText) {
              (this.playButtonText as any).set({ content: "[ PLAY ]" });
            }
          } else {
            this.trajectoryPlayer.play();
            if (this.playButtonText) {
              (this.playButtonText as any).set({ content: "[ PAUSE ]" });
            }
          }
        },
      },
      {
        label: "[ NEXT ]",
        onClick: () => {
          if (!this.trajectoryPlayer) return;
          const currentFrame = this.trajectoryPlayer.getCurrentFrame();
          const maxFrame = this.trajectoryPlayer.getFrameCount() - 1;
          this.trajectoryPlayer.setFrame(Math.min(maxFrame, currentFrame + 1));
          this.refreshFrameDisplay();
        },
      },
    ];

    prevNextRow.add(spacer(BUTTON_GAP));
    playbackButtons.forEach(({ label, onClick }, i) => {
      const { buttonBlock, labelText } = this.buildButton(label, {
        width: 0.09,
        borderWidth: 0.0,
      });

      if (i === 1) {
        this.playButtonText = labelText;
      }

      this.registerButton(buttonBlock, labelText, onClick);
      prevNextRow.add(buttonBlock);
      prevNextRow.add(spacer(BUTTON_GAP));
    });
    card.add(prevNextRow);

    // Speed row
    let currentSpeed = 1.0;
    const speedRow = this.buildValueRow("SPEED", "1.0x");
    this.speedValueText = speedRow.valueText;

    const speedControlRow = block({
      width: CONTENT_WIDTH,
      height: 0.05,
      backgroundOpacity: 0,
      contentDirection: "row",
      justifyContent: "center",
      alignItems: "center",
    });

    const { buttonBlock: slowerBlock, labelText: slowerText } =
      this.buildButton("-", {
        width: 0.04,
        height: 0.03,
        backgroundColor: COLORS.rowBg,
      });
    this.registerButton(slowerBlock, slowerText, () => {
      currentSpeed = Math.max(0.1, currentSpeed - 0.25);
      this.trajectoryPlayer?.setSpeed(currentSpeed);
      if (this.speedValueText) {
        (this.speedValueText as any).set({
          content: `${currentSpeed.toFixed(2)}x`,
        });
      }
    });

    const { buttonBlock: fasterBlock, labelText: fasterText } =
      this.buildButton("+", {
        width: 0.04,
        height: 0.03,
        backgroundColor: COLORS.rowBg,
      });
    this.registerButton(fasterBlock, fasterText, () => {
      currentSpeed = Math.min(10, currentSpeed + 0.25);
      this.trajectoryPlayer?.setSpeed(currentSpeed);
      if (this.speedValueText) {
        (this.speedValueText as any).set({
          content: `${currentSpeed.toFixed(2)}x`,
        });
      }
    });

    speedControlRow.add(slowerBlock);
    speedControlRow.add(speedRow.rowBlock);
    speedControlRow.add(fasterBlock);
    card.add(speedControlRow);

    return card;
  }

  /** Builds a labelled value row and returns a ref to the value text node. */
  private buildValueRow(
    label: string,
    value: string,
  ): { rowBlock: ThreeMeshUI.Block; valueText: ThreeMeshUI.Text } {
    const rowBlock = block({
      width: 0.16,
      height: 0.03,
      backgroundOpacity: 1,
      backgroundColor: COLORS.rowBg,
      contentDirection: "row",
      justifyContent: "center",
      alignItems: "start",
    });

    const labelBlock = block({
      width: 0.07,
      height: 0.03,
      backgroundOpacity: 0,
    });
    labelBlock.add(
      text(label, { fontSize: FONT_SIZE.body, fontColor: COLORS.text }),
    );
    rowBlock.add(labelBlock);

    const valueText = text(value, {
      fontSize: FONT_SIZE.body,
      fontColor: COLORS.accent,
    });
    const valueBlock = block({
      width: 0.08,
      height: 0.03,
      backgroundOpacity: 0,
    });
    valueBlock.add(valueText);
    rowBlock.add(valueBlock);

    return { rowBlock, valueText };
  }

  /** Reads current frame from player and updates the frame value label. */
  private refreshFrameDisplay(): void {
    if (!this.trajectoryPlayer || !this.frameValueText) return;
    const cur = this.trajectoryPlayer.getCurrentFrame();
    const max = this.trajectoryPlayer.getFrameCount() - 1;
    (this.frameValueText as any).set({ content: `${cur} / ${max}` });
  }

  /* -- Actions card -------------------------------------------------------- */

  private buildActionsCard(): ThreeMeshUI.Block {
    const card = this.buildCard("ACTIONS");

    const actionRow = block({
      width: CONTENT_WIDTH,
      backgroundOpacity: 0,
      padding: 0.006,
      contentDirection: "row",
      justifyContent: "center",
      alignItems: "center",
    });

    const actions: Array<{ label: string; onClick: () => void }> = [
      {
        label: "RECENTER",
        onClick: () => this.controller.resetTransform(),
      },
      {
        label: "AXES",
        onClick: () =>
          document.dispatchEvent(new CustomEvent("mvr:toggleAxes")),
      },
      {
        label: "ROOM",
        onClick: () =>
          document.dispatchEvent(new CustomEvent("mvr:toggleVRRoom")),
      },
    ];

    actionRow.add(spacer(BUTTON_GAP));
    actions.forEach(({ label, onClick }) => {
      const { buttonBlock, labelText } = this.buildButton(label, {
        width: 0.1,
      });
      this.registerButton(buttonBlock, labelText, onClick);
      actionRow.add(buttonBlock);
      actionRow.add(spacer(BUTTON_GAP));
    });

    card.add(actionRow);
    return card;
  }

  /* -- Refresh button (standalone mesh) ----------------------------------- */

  private buildRefreshButton(): ThreeMeshUI.Block {
    const btn = block({
      width: 0.1,
      height: 0.042,
      padding: 0.006,
      borderRadius: RADIUS.button,
      backgroundColor: COLORS.card,
      backgroundOpacity: 0.95,
      fontFamily: FONT_JSON,
      fontTexture: FONT_PNG,
      justifyContent: "center",
      alignItems: "center",
    });

    btn.add(
      text("REFRESH UI", {
        fontSize: FONT_SIZE.small,
        fontColor: COLORS.textDim,
      }),
    );

    // Wire as interactable so VR controller can also trigger it if needed
    btn.userData = {
      hover: () => {
        (btn as any).set({ backgroundOpacity: 0.5 });
      },
      unhover: () => {
        (btn as any).set({ backgroundOpacity: 0.95 });
      },
      click: () => {
        // Mark the whole tree dirty, then poll for convergence — this is the
        // actual rebuild-UI fail-safe; waitForFonts() alone is a no-op unless
        // something requested an update first. See forceRelayout() for why.
        this.forceRelayout();
        void this.waitForFonts();
        console.log("[MolecularUIPanel] Refresh UI triggered");
      },
    };

    this.interactables.push({
      block: btn,
      onSelect: () => btn.userData.click(),
    });

    return btn;
  }
}
