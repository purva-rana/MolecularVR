# Quick Customization Guide

## Highlight Appearance

### Change Outline Color
**File:** `src/renderer/OutlineHighlight.ts` line 22

```typescript
// Default cyan-blue
color: 0x00d9ff,

// Alternatives:
color: 0xff6b35,  // Orange
color: 0x00ff88,  // Green
color: 0xff00ff,  // Magenta
color: 0xffff00,  // Yellow
```

### Change Outline Thickness
**File:** `src/World/MoleculeController.ts` line 137

```typescript
// Default 1.35x scale
this.highlighter.highlight(index, this.atomRenderer.mesh, 1.35);

// Thicker outline
this.highlighter.highlight(index, this.atomRenderer.mesh, 1.6);

// Thinner outline
this.highlighter.highlight(index, this.atomRenderer.mesh, 1.2);
```

### Change Overlay Intensity
**File:** `src/renderer/OutlineHighlight.ts` line 31

```typescript
// Default subtle glow
opacity: 0.25,

// Stronger glow
opacity: 0.5,

// Very subtle
opacity: 0.15,
```

---

## VR Panel Position

**File:** `src/World/World.ts` lines 33-34

### Common Presets:

```typescript
// Default: Right side, eye level, angled inward
const VR_PANEL_POS = new THREE.Vector3(1.1, 1.35, -1.5);
const VR_PANEL_ROT_Y = -0.3;

// Center in front
const VR_PANEL_POS = new THREE.Vector3(0, 1.35, -1.2);
const VR_PANEL_ROT_Y = 0;

// Left side mirror
const VR_PANEL_POS = new THREE.Vector3(-1.1, 1.35, -1.5);
const VR_PANEL_ROT_Y = 0.3;

// Below eye level (desk height)
const VR_PANEL_POS = new THREE.Vector3(1.1, 1.0, -1.5);
const VR_PANEL_ROT_Y = -0.3;

// Far right (peripheral vision)
const VR_PANEL_POS = new THREE.Vector3(1.5, 1.35, -1.8);
const VR_PANEL_ROT_Y = -0.5;
```

---

## UI Panel Colors

**File:** `src/ui/MolecularUIPanel.ts` lines 10-21

```typescript
const Colors = {
  panelBg: new THREE.Color(0x0d0d0d),        // Panel background
  sectionBg: new THREE.Color(0x181818),      // Button/section backgrounds
  accent: new THREE.Color(0x1d9e75),         // Active button color
  accentLight: new THREE.Color(0x4ecba0),    // Accent highlights
  textMain: new THREE.Color(0xcccccc),       // Primary text
  textDim: new THREE.Color(0x666660),        // Secondary text
  textAccent: new THREE.Color(0x4ecba0),     // Highlighted text
  border: new THREE.Color(0x2a2a2a),         // Divider lines
  hover: new THREE.Color(0x252525),          // Hover state
  btnActive: new THREE.Color(0x1d9e75),      // Active buttons
};
```

### Alternative Color Schemes:

```typescript
// Blue theme
const Colors = {
  panelBg: new THREE.Color(0x0a0e1a),
  accent: new THREE.Color(0x2196f3),
  accentLight: new THREE.Color(0x64b5f6),
  textAccent: new THREE.Color(0x64b5f6),
  // ... keep others same
};

// Purple theme
const Colors = {
  panelBg: new THREE.Color(0x1a0d1a),
  accent: new THREE.Color(0x9c27b0),
  accentLight: new THREE.Color(0xba68c8),
  textAccent: new THREE.Color(0xba68c8),
  // ... keep others same
};
```

---

## Panel Size

**File:** `src/ui/MolecularUIPanel.ts` lines 23-24

```typescript
// Default
const PANEL_W = 0.38; // metres in VR
const PANEL_H = 0.52;

// Larger panel
const PANEL_W = 0.45;
const PANEL_H = 0.60;

// Smaller panel  
const PANEL_W = 0.32;
const PANEL_H = 0.45;
```

---

## Molecule Start Position (VR)

**File:** `src/World/World.ts` line 185

```typescript
// Default: in front of user at chest height
this.moleculeController.group.position.set(0, 1.2, -2.0);

// Closer
this.moleculeController.group.position.set(0, 1.2, -1.5);

// Further away
this.moleculeController.group.position.set(0, 1.2, -3.0);

// Higher up
this.moleculeController.group.position.set(0, 1.5, -2.0);
```

---

## Desktop Background Color

**File:** `src/World/World.ts` line 61

```typescript
// Default dark gray
this.scene.background = new THREE.Color(0x202020);

// Alternatives:
this.scene.background = new THREE.Color(0x000000); // Pure black
this.scene.background = new THREE.Color(0x1a1a1a); // Darker gray
this.scene.background = new THREE.Color(0x0a0e1a); // Dark blue
```

---

## Quick Debug Tips

### Check if three-mesh-ui is rendering:
```typescript
// Add to World.ts after line 197
console.log('VR Panel children:', this.vrPanel.root.children.length);
console.log('Interactables:', this.vrPanel.interactables.length);
```

### Verify orbit controls:
```typescript
// Add to World.ts after line 77
console.log('OrbitControls enabled:', this.controls.enabled);
console.log('OrbitControls target:', this.controls.target);
```

### Check highlight system:
```typescript
// Add to MoleculeController.ts after line 138
console.log('Highlighting atom:', index);
console.log('Outline mesh count:', this.highlighter.outlineMesh.count);
```

---

## Common Issues

### Panel too close/far in VR
→ Adjust `VR_PANEL_POS` z-coordinate (line 33 in World.ts)

### Highlight too subtle
→ Increase outline scale from 1.35 to 1.6 (line 137 in MoleculeController.ts)
→ Increase overlay opacity from 0.25 to 0.4 (line 31 in OutlineHighlight.ts)

### Buttons hard to see in VR
→ Increase `PANEL_W` and `PANEL_H` (lines 23-24 in MolecularUIPanel.ts)
→ Brighten `accent` color (line 13 in MolecularUIPanel.ts)

### Text too small in VR
→ Increase fontSize values throughout MolecularUIPanel.ts
→ Example: line 214 change `fontSize: 0.018` to `fontSize: 0.022`