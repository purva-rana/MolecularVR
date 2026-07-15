# MolecularVR — User Guide

---

## 1. What Is MolecularVR?

Molecular dynamics (MD) simulation is one of the most information-dense outputs in computational biology. A single trajectory file can represent microseconds of protein motion, capturing conformational transitions, ligand binding events, and collective domain movements that no static structure can convey. The problem is that most existing tools for visualizing these trajectories are desktop applications designed for a flat screen: you rotate a molecule with a mouse, scrub through frames with a slider, and try to develop spatial intuition about a three-dimensional phenomenon from a two-dimensional projection.

MolecularVR is a browser-based platform that lets you step inside that trajectory.

It runs entirely in a web browser — no installation, no software license, no file conversion pipeline. You upload your topology and trajectory files, the platform parses them server-side, and within seconds you have a responsive 3D visualization with full trajectory playback. Click "Enter VR" on a WebXR-compatible headset, and you are standing in the middle of your molecule, watching it move at life scale.

The platform was built specifically for the gap between what existing tools do well and what researchers actually need during the exploratory phase of an MD study. Tools like Chimera and VMD are excellent for precise, publication-ready analysis, but they require local installation, format-specific workflows, and significant setup time. MolecularVR is designed for the moment when you want to understand a trajectory quickly, share it with a collaborator who does not have VMD configured, or present a dynamic structure to an audience in a way that flat video cannot match.

**Who is it for.** Bioinformaticians, structural biologists, and computational chemists who produce or consume MD trajectories. Graduate students presenting research. Scientists who want to inspect a trajectory from a collaborator without spinning up a local tool. Anyone who has ever wished they could walk around a folding protein.

**A concrete example.** You have run a 100-frame GROMACS trajectory of a GPCR dimer (2RH1, the beta-2 adrenergic receptor) and you want to understand how the transmembrane helices move relative to each other across the ensemble. You drop the `.pdb` topology and `.xtc` trajectory into MolecularVR. The server parses the structure, runs DSSP to assign helix/sheet/coil to each residue, and returns a cartoon ribbon representation with the helices colored red, sheets yellow, and coils grey. You press play, watch the helices flex in the animation loop, then click Enter VR. Standing inside the dimer, you can see that helix 6 of one protomer makes a pronounced outward swing that is invisible in a flat 2D view — it only becomes apparent when you can position your head to look along the helix axis.

That kind of spatial insight is what MolecularVR is built to enable.

---

## 2. Key Features

**Browser-native, zero installation.** The application runs in any modern WebXR-capable browser. No plugins, no desktop software, no conda environments for the user to configure.

**Three representation modes.** Switch between spacefill (van der Waals radii), ball-and-stick, and cartoon ribbon. Cartoon requires a protein or nucleic acid structure and is unlocked automatically once secondary structure assignment completes.

**Server-side trajectory parsing.** Trajectories are parsed server-side using MDAnalysis, which supports XTC, TRR, DCD, NetCDF (NC/NCDF), CRD, DMS, and multi-frame GRO formats. The client never has to interpret binary trajectory bytes, it receives decoded coordinate arrays.

**Secondary structure assignment via DSSP.** DSSP runs on the server on frame 0 of the trajectory (or the uploaded topology for static structures). Helix, sheet, and coil assignments are computed once and kept static across playback, which is consistent with the convention used by VMD and PyMOL. This is scientifically correct: secondary structure is a property of the fold, not of instantaneous geometry at each frame.

**Subset visibility system.** Every loaded structure is classified into component layers: protein, DNA, RNA, ligand, saccharide, lipid, water, ion, solvent, and other — plus paired hydrogen layers for each. Each layer has independent controls for atom spheres, bond cylinders, and (for polymer layers) the cartoon ribbon. You can hide waters while keeping ligands visible, show the cartoon ribbon for protein while showing ball-and-stick for the ligand, and toggle any combination.

**Trajectory playback with speed control.** Once a trajectory is loaded, a playback bar appears in the controls panel. Play, pause, scrub to any frame, and adjust playback speed. The cartoon ribbon updates geometry on each frame without allocating new GPU buffers — position and normal arrays are mutated in place, which keeps frame rates stable across long trajectories.

**Atom selection and inspection.** Click any atom sphere to select it. The controls panel shows element, residue name, chain, and sequence number for the selected atom. The VR panel shows the same information. Clicking again or clicking empty space deselects.

**VR interaction with both controllers.** In VR, trigger grabs and moves the molecule or the floating info panel. Grip scales the molecule. Visual rays from each controller clip to the first intersection point for precise pointing feedback. Both controllers are fully independent.

**Session caching.** Session IDs are SHA-256 hashes of file name, size, and modification timestamp. If you upload the same files again, the server recognizes the session and skips re-parsing — the trajectory is returned from the SQLite cache immediately.

**Screenshot and sharing.** The controls panel has a screenshot button that captures and downloads a snapshot of the current viewport.

**Mobile support.** On narrow viewports, the sidebar panels convert to bottom sheets triggered by floating action buttons. The 3D viewport remains full-screen on all form factors.

**What distinguishes MolecularVR from existing tools.** The distinction from NanoVer is runtime architecture: NanoVer requires a local Python server and desktop client for each user, and targets real-time force feedback simulation rather than trajectory review. MolecularVR is zero-install for the viewer and focuses on trajectory analysis at rest. The distinction from Mol* is the VR-native design and architectural orientation: Mol* is an excellent database viewer with extensive analytical capabilities; MolecularVR is a VR-first environment where spatial interaction with the structure is the primary interface. It also handles server-side session caching so large trajectories are parsed once and shared.

---

## 3. Getting Started

### Accessing the Application

The client is served at the configured URL (either the Vercel deployment or a local Docker instance). No account is required. Open the URL in a WebXR-compatible browser — Chrome or Edge on Windows, Chrome on Android, Safari on Vision Pro. For VR, connect your headset before opening the application.

### Loading Your First Structure

When the application loads, you will see a spinning blue cube in the 3D viewport. This is the default placeholder and disappears the moment a molecule loads. On the left side of the screen, the **Load Structure** panel shows two drop zones:

**Topology (REQUIRED)** — your structure file. Accepted formats: `.gro`, `.pdb`, `.cif`, `.mmcif`, `.mol2`, `.xyz`.

**Trajectory (OPTIONAL)** — your coordinate trajectory. Accepted formats: `.xtc`, `.trr`, `.dcd`, `.nc`, `.ncdf`, `.crd`. If you only upload a topology, you get a static structure with secondary structure assignment and full visualization controls.

Drop files onto the zones or click to browse. When the topology zone shows a filename, the Load Molecule button becomes active. Click it.

**What happens next:**
- The topology is parsed client-side by Mol* for atom and bond extraction. The 3D structure appears within a second or two.
- If you uploaded a trajectory, it is sent to the server and parsed asynchronously. A status indicator reflects parsing progress. For a 100-frame XTC file at typical protein size this takes 10–30 seconds depending on system load.
- DSSP secondary structure assignment runs in parallel (or immediately for topology-only loads). When it completes, the Cartoon option in the representation selector unlocks.

### Understanding the Interface

**Toolbar (top bar):** Shows the loaded structure name, atom count, frames per second, and memory usage. Contains theme toggle (dark/light), fullscreen toggle, and search (not yet active for atom lookup).

**Load Structure panel (left sidebar):** File upload zones and the load button. Collapses to a tab when not needed.

**Molecular Controls panel (right sidebar):** All visualization controls. Representation selector, color scheme, opacity slider, per-subset visibility toggles, atom inspector, trajectory playback bar (appears after trajectory loads), screenshot, and share buttons.

**Enter VR button (bottom center):** Visible when WebXR is detected. Hidden when VR is active.

**Mobile:** Both sidebars are hidden initially. Upload and Controls floating buttons at the bottom of the screen open them as bottom sheets.

### Basic Desktop Navigation

- **Orbit:** Left-click and drag
- **Pan:** Right-click and drag (or two-finger drag on trackpad)
- **Zoom:** Scroll wheel ( or pinch on trackpad)
- **Arrow keys:** Rotate the molecule
- **A key:** Toggle scene axes (X/Y/Z reference lines)
- **R key:** Toggle the VR room floor grid (visible in VR)
- **Recenter button in controls panel:** Returns the molecule to its default orientation and zoom

---

## 4. Core Workflows

### Workflow 1: Static Structure Exploration

Upload a topology file without a trajectory. This is the fastest path to visualization — no server parse, no polling.

1. Drop a `.pdb` or `.gro` file into the Topology zone.
2. Click Load Molecule.
3. The structure appears in ball-and-stick mode by default.
4. While the structure renders, the server runs DSSP on the uploaded file. When it returns (typically 5–15 seconds for a single-chain protein), the Cartoon option in the representation selector unlocks.
5. Switch to Cartoon to see helix, sheet, and coil assignments. Helices are rendered in red, sheets in yellow-gold, coils in light grey.
6. Use the subset visibility panel to show or hide specific component layers. For a typical protein–ligand complex: hide Water and Ion to clean up the view, then examine the ligand in ball-and-stick while the protein is in cartoon.
7. Click any atom to inspect it. The atom inspector shows element, residue name, chain ID, and residue sequence number.

**What to look for:** Color scheme can help. CPK colors the atoms by standard element convention (white H, grey C, blue N, red O). The elemental scheme uses a teal C and vivid colors for heteroatoms. Try switching between CPK and elemental when looking at a ligand binding pocket — teal carbon makes organic ligands easier to distinguish from the protein backbone.

### Workflow 2: Trajectory Playback

Upload a topology and a matched trajectory file.

1. Drop both files. The topology file must match the trajectory — same atom count and order, which is standard practice for GROMACS, AMBER, and NAMD outputs.
2. Click Load Molecule.
3. The static structure appears immediately from the topology parse. Trajectory parsing runs on the server concurrently.
4. When parsing completes, the playback bar appears at the bottom of the Controls panel: play/pause button, frame scrubber, frame counter, and speed slider.
5. Click play. All three renderers update per frame: atom spheres, bond cylinders, and the cartoon ribbon.

**Adjusting playback:** The speed slider controls playback rate in a range of 0.1x to 10x. At the default rate, the animation targets approximately 30 frames of trajectory per second of real time. For a 100-frame trajectory this gives a roughly 3-second loop at 1x speed. Reduce speed to study a specific conformational transition; increase it to survey a long ensemble quickly.

**Scrubbing:** The frame slider lets you jump to any frame directly. This is useful when you want to inspect a specific moment in the trajectory — for example, the frame where a contact distance reaches a minimum.

**Cartoon during playback:** The ribbon geometry is reconstructed per frame from the new Cα positions. Secondary structure codes are kept from frame 0 (DSSP-assigned at load time) — the helix/sheet/coil coloring does not change during playback, which is correct behavior. What changes is the ribbon geometry itself: helix cylinders flex, coil tubes shift, sheet arrows adjust position.

### Workflow 3: VR Exploration

Any loaded structure (static or trajectory) can be taken into VR.

1. Connect your WebXR headset. The "Enter VR" button at the bottom center of the screen becomes visible if WebXR is supported.
2. Click Enter VR. A short session request appears in your headset.
3. On session start, the molecule is automatically scaled and positioned 1.2 metres in front of you at comfortable eye height. Scale is set to 1 Å = 1 cm (scale factor 0.01), so a 50 Å protein appears as a 50 cm model in the room. A dark emerald grid floor appears as a spatial reference.
4. A floating info panel appears in your right field of view. It shows representation controls, atom info, and trajectory playback controls (when a trajectory is loaded).
5. When you exit VR, the molecule returns to its default desktop orientation and scale.

See Section 5 for full VR control documentation.

### Workflow 4: Mixed Protein-Nucleic Acid Systems

MolecularVR recognizes protein, DNA, and RNA chains from residue names. For a nucleosome or protein-DNA complex:

1. Load the trajectory as normal.
2. In the Controls panel, the subset visibility section shows separate rows for Protein and DNA (or RNA).
3. In Cartoon mode, protein chains render as ribbon (helices/sheets/coils) and nucleic acid chains render as orange tubes (DNA) or cyan tubes (RNA) through the phosphorus backbone.
4. Toggle individual chain types independently. For example, hide the protein cartoon and show only the DNA tube to study backbone geometry without the protein obscuring the view.
5. In VR, walking around a nucleosome and looking down the DNA tube axis gives a perspective on helical pitch that is genuinely difficult to develop from flat-screen viewing.

---

## 5. VR Experience

### Entering VR

Click the "Enter VR" button at the bottom of the browser window. Your headset will prompt for permission. Once granted, the scene switches to stereoscopic rendering and roomscale tracking becomes active. Physical walking within your play space moves your viewpoint through the scene.

### Controller Scheme

**Trigger (SELECT):**
- Point your controller at the molecule and pull the trigger to grab it. Hold and move the controller to translate and rotate the molecule in 3D.
- Point at the floating VR panel and pull the trigger to grab and reposition the panel.
- When pointing at a VR panel button and pulling trigger, the button activates (highest priority over grabbing).
- Movement amplification: controller position change is scaled up by 10x for the molecule and 5x for the panel, so small wrist movements produce useful translations.

**Grip (SQUEEZE):**
- Point at the molecule and squeeze to scale it. Moving the controller farther from the molecule's center grows it; moving closer shrinks it. Scale is clamped between 0.1x and 10x of the session-entry scale.

**Visual rays:** Each controller emits a white ray. The ray clips to the first intersected object (molecule or panel), giving accurate pointing feedback without needing to aim at a virtual cursor. In empty space the ray extends 5 metres.

**Both controllers work independently.** You can grab with one and scale with the other, though only the most recently active controller governs each operation.

### VR Panel

The VR info panel is a floating three-mesh-ui panel that appears in your right field of view on session entry. It is not locked to your camera — you can grab and reposition it, and it will stay where you put it. If you do not grab it, it follows a few frames behind your head orientation.

The panel shows:
- Representation mode buttons (Spacefill, Ball+Stick, Cartoon)
- Selected atom information (element, residue, chain, position in sequence)
- Trajectory playback controls when a trajectory is loaded
- Axes and room toggle buttons

### Performance Considerations

MolecularVR is rendered on the host GPU through the browser's WebXR compositor. Performance is primarily determined by atom count and the complexity of the cartoon geometry:

- Structures up to 10,000 atoms run smoothly in VR on a mid-range GPU (RTX 3060 class).
- Structures of 50,000+ atoms may require hiding water and ion layers to maintain frame rate. Use the subset visibility toggles to remove solvent before entering VR.
- Trajectory playback in VR performs well for trajectories with moderate frame counts; the cartoon ribbon geometry update (rebuilding spline from new Cα positions per frame) is the primary cost.
- The current sphere geometry uses 8 subdivision segments. At very close VR range, spheres may appear faceted — this is a known trade-off for performance.

---

## 6. File Formats and Compatibility

### Topology Formats

| Format | Extension | Notes |
|--------|-----------|-------|
| GROMACS GRO | `.gro` | Standard GROMACS coordinate/topology format |
| Protein Data Bank | `.pdb` | Widely supported; avoid very old PDB files with non-standard residue names |
| mmCIF | `.cif`, `.mmcif` | Used by PDB for large structures; fully supported |
| MOL2 (Tripos) | `.mol2` | Common for small molecule / ligand structures |
| XYZ | `.xyz` | Minimal coordinate format; no bond or residue information, so no cartoon mode |

### Trajectory Formats

| Format | Extension | Source |
|--------|-----------|--------|
| GROMACS XTC (compressed) | `.xtc` | GROMACS |
| GROMACS TRR (full precision) | `.trr` | GROMACS |
| CHARMM/NAMD DCD | `.dcd` | CHARMM, NAMD, OpenMM |
| AMBER NetCDF | `.nc`, `.ncdf` | AMBER |
| AMBER CRD | `.crd` | AMBER |
| DMS | `.dms` | DESRES/Maestro |
| Multi-frame GRO | `.gro` | GROMACS (multi-model format) |

### Browser and Hardware Requirements

- **Desktop:** Chrome 90+, Edge 90+, Firefox 90+. Safari is supported for static viewing but WebXR is available only on Safari 16.4+ on Apple Silicon.
- **VR headsets:** Any OpenXR-compatible headset with a WebXR-capable browser on the host PC. Meta Quest 2/3/Pro (via Air Link or USB Link with Chrome), Valve Index, HTC Vive, HP Reverb G2, Apple Vision Pro (Safari).
- **Mobile VR:** Not tested; WebXR on mobile Chrome should technically work with a Cardboard-class headset.
- **GPU:** Any discrete GPU from the last 5 years handles typical protein structures. Integrated graphics works for static structures and small trajectories.
- **File size:** Server accepts files up to 3 GB. Typical XTC trajectories for a 100-frame protein simulation are 1–50 MB; full microsecond trajectories at high time resolution will approach or exceed 1 GB.

### Known Limitations

- The session ID is computed from file name, size, and modification timestamp. If you rename a file without changing its content, it will be re-parsed. This is deliberate — the ID is a cache key, and renaming is treated as a different asset.
- For topology-only loads (no trajectory), secondary structure assignment is sent to the server as a separate request and is returned asynchronously. There is a brief window after load where Cartoon mode is locked; it unlocks automatically when DSSP completes.
- DSSP may produce an all-coil fallback for structures with incomplete backbone atoms (missing O atoms in low-resolution PDB files, some truncated GRO files). Cartoon mode will still work in this case — all residues will render as coil tubes.
- The sharing link copies the current page URL, which always points to the application entry point, not to a pre-loaded session. Recipients need to upload the same files to see the same structure.
- Real-time multi-user sessions are not currently supported. Only the host sees the VR session.

---

## 7. FAQ and Troubleshooting

**The Cartoon mode button stays greyed out.**
DSSP secondary structure assignment is still in progress on the server, or the structure contains no protein or nucleic acid residues (e.g. a solvent-only box). Wait 10–30 seconds after loading. If it remains locked, the structure may be a non-biological system that DSSP cannot assign. Ball-and-stick and spacefill are still fully available.

**The trajectory parsing seems stuck.**
Check the status indicator in the console. If it shows "parsing" for more than a few minutes, the server may have encountered an error. Common causes: the topology and trajectory have mismatched atom counts (check that you used the correct output GRO file from the same GROMACS run that generated the XTC), or the trajectory format is not recognized/ exceeds size limit of 3 GB. Try re-uploading — the session ID system will re-parse since no "done" record exists if file size is within limit.

**Performance drops after loading a large structure.**
Hide the Water and Ion subsets using the visibility toggles. These layers often account for 70–90% of atom count in solvated MD simulations and have no structural information relevant to protein analysis. After hiding them, frame rate typically recovers significantly.

**Atoms look faceted in VR.**
Atom spheres use 8 subdivision segments for performance. At very close range or with a high-resolution headset display, this is visible. This is a known trade-off between rendering quality and frame rate stability in VR.

**"Unsupported topology format" error on upload.**
The file extension must match one of the supported topology formats. XYZ files are supported but provide minimal information. CIF files from the PDB are supported — make sure to use `.cif` or `.mmcif` and not `.ent` (old PDB entry format); rename to `.pdb` if needed.

**The VR panel is not visible when I enter VR.**
The panel spawns in your left field of view but may be behind you or to the side if you were not facing forward when you clicked Enter VR. Try turning around. The panel rebuild button follows your gaze after a few frames unless you have grabbed it, try clicking it to reload menu.

**I cannot see bonds in Cartoon mode.**
In cartoon mode, bonds are hidden by default (the ribbon substitutes for the backbone representation). To show bonds on a specific subset — for example, the ligand — enable the bonds sub-toggle for the Ligand layer in the visibility panel. Protein backbone bonds remain off; showing them overlaid on the cartoon ribbon is visually noisy and not the intended workflow.

**The structure appears at a huge scale in VR.**
Molecular coordinates are in Ångströms. MolecularVR scales by 0.01 on VR entry so 1 Å = 1 cm, placing a typical 50 Å protein at a comfortable 50 cm table-model scale. If the structure appears unusually large, it may be an artifact of the coordinate origin — the platform centers the molecule at the origin before placing it in the VR room, but very large water boxes may have an extreme coordinate spread that affects the bounding estimate.

---

## 8. What's Next

MolecularVR is functional and scientifically accurate, but it is explicitly an early-stage research platform. Several capabilities are in active development or on the near-term roadmap:

**Real-time interactive simulation.** The long-term goal is a mode where users physically manipulate atoms in VR and have those forces fed back to a running MD simulation — not just trajectory playback but live dynamics. This requires a bidirectional simulation engine integrated with the VR interaction system.

**Collaborative multi-user sessions.** Multiple researchers sharing a VR space around the same trajectory, seeing each other's annotations and pointing gestures.

**Persistent shareable sessions.** Moving beyond ngrok tunnels toward production deployment where a session link can be opened days later on a remote server with the trajectory already cached.

**Atom search.** The search bar in the toolbar is built but not yet wired to atom-level queries ("show residue 105, chain A").

**Base plane rendering for nucleic acids.** The current DNA/RNA representation shows the phosphorus backbone as a tube. Nucleotide base planes (the characteristic flat bases of the double helix) are a logical next addition for studying DNA/RNA structure in detail.

If you find bugs, have format compatibility issues, or have suggestions for the platform, reach out to purvarana1617@gmail.com. This platform exists because researchers needed it; feedback from actual use is what drives it forward.
