import * as THREE from 'three';
import ThreeMeshUI from 'three-mesh-ui';

// Colors matching the mockup design tokens
const PANEL_BG    = new THREE.Color(0x0d0d0d);
const PANEL_ALPHA = 0.88;
const ACCENT      = new THREE.Color(0x1d9e75);  // teal
const TEXT_DIM    = new THREE.Color(0x666660);
const TEXT_MAIN   = new THREE.Color(0xcccccc);
const BORDER      = new THREE.Color(0x2a2a2a);

export class MolecularUIPanel {
  public root: ThreeMeshUI.Block;

  constructor() {
    this.root = new ThreeMeshUI.Block({
      width: 0.32,          // ~32cm in VR world units
      height: 0.58,
      padding: 0.012,
      borderRadius: 0.015,
      backgroundColor: PANEL_BG,
      backgroundOpacity: PANEL_ALPHA,
      fontFamily: '/fonts/Roboto-msdf.json',
      fontTexture: '/fonts/Roboto-msdf.png',
    });
  }

  addSectionHeader(label: string) {
    this.root.add(new ThreeMeshUI.Block({
      width: 0.30,
      height: 0.025,
      padding: 0.005,
      backgroundOpacity: 0,
      justifyContent: 'start',
      contentDirection: 'row',
    }).add(
      new ThreeMeshUI.Text({
        content: label.toUpperCase(),
        fontSize: 0.009,
        fontColor: TEXT_DIM,
      })
    ));
  }

  addSegmentedControl(
    options: string[],
    activeIndex: number,
    onChange: (i: number) => void
  ) {
    const row = new ThreeMeshUI.Block({
      width: 0.30,
      height: 0.038,
      contentDirection: 'row',
      backgroundOpacity: 0.3,
      backgroundColor: new THREE.Color(0x000000),
      borderRadius: 0.008,
      padding: 0.004,
      gap: 0.003,
    });

    options.forEach((opt, i) => {
      const btn = new ThreeMeshUI.Block({
        width: 0.30 / options.length - 0.005,
        height: 0.030,
        borderRadius: 0.006,
        backgroundColor: i === activeIndex ? ACCENT : PANEL_BG,
        backgroundOpacity: i === activeIndex ? 0.9 : 0,
        justifyContent: 'center',
      });
      btn.add(new ThreeMeshUI.Text({
        content: opt,
        fontSize: 0.011,
        fontColor: i === activeIndex ? new THREE.Color(0xffffff) : TEXT_DIM,
      }));

      // Interaction state
      btn.setState({ state: 'idle' });
      btn.setState({ state: 'hovered', attributes: { backgroundOpacity: 0.15 } });
      btn.setState({ state: 'selected', onSet: () => onChange(i) });

      row.add(btn);
    });

    this.root.add(row);
    return row;
  }
}