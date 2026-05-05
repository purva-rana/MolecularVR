// FileUploadOverlay renders before the 3D world initialises.
// It resolves with the selected files once the user confirms,
// or immediately if valid files are already drag-dropped.

export interface SelectedFiles {
  topologyFile: File;
  trajectoryFile: File | null;
}

const TOPOLOGY_EXTENSIONS = [".gro", ".pdb", ".cif", ".mmcif", ".mol2", ".xyz"];
const TRAJECTORY_EXTENSIONS = [".xtc", ".trr", ".dcd", ".nc", ".ncdf", ".crd"];

function getExt(file: File): string {
  return "." + file.name.split(".").pop()!.toLowerCase();
}

function isTopology(file: File): boolean {
  return TOPOLOGY_EXTENSIONS.includes(getExt(file));
}

function isTrajectory(file: File): boolean {
  return TRAJECTORY_EXTENSIONS.includes(getExt(file));
}

export class FileUploadOverlay {
  private overlay: HTMLDivElement;
  private resolvePromise!: (files: SelectedFiles) => void;
  private rejectPromise!: (err: Error) => void;

  private topologyFile: File | null = null;
  private trajectoryFile: File | null = null;

  constructor() {
    this.overlay = this.buildDOM();
  }

  mount(container: HTMLElement): void {
    container.appendChild(this.overlay);
  }

  unmount(): void {
    this.overlay.remove();
  }

  // Returns a promise that resolves when the user has selected valid files and clicked Load.
  waitForFiles(): Promise<SelectedFiles> {
    return new Promise((resolve, reject) => {
      this.resolvePromise = resolve;
      this.rejectPromise = reject;
    });
  }

  private buildDOM(): HTMLDivElement {
    const overlay = document.createElement("div");
    overlay.id = "file-upload-overlay";
    Object.assign(overlay.style, {
      position: "fixed",
      inset: "0",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      background: "rgba(10, 10, 10, 0.97)", //"rgba(141, 222, 202, 0.97)",
      zIndex: "9999",
      fontFamily: "system-ui, -apple-system, sans-serif",
    });

    overlay.innerHTML = `
      <div style="
        width: 600px;
        background: rgba(255,255,255,0.03);
        border: 1px solid rgba(255,255,255,0.08);
        border-radius: 16px;
        padding: 36px 40px;
        color: #fff;
      ">
        <h2 style="margin: 0 0 16px; font-size: 32px; font-weight: 600; letter-spacing: 0px;">
          MolecularVR
        </h2>
        <p style="margin: 0 0 28px; font-size: 16px; color: rgba(255,255,255,0.4);">
          Load a topology file alone for static view, or pair it with a trajectory for animation.
        </p>

        ${buildFileRow("topology-drop", "Topology", "Required", TOPOLOGY_EXTENSIONS)}
        <div style="height: 24px;"></div>
        ${buildFileRow("trajectory-drop", "Trajectory", "Optional", TRAJECTORY_EXTENSIONS)}

        <div id="upload-error" style="
          margin-top: 16px;
          font-size: 12px;
          color: #ff6b6b;
          display: none;
        "></div>

        <button id="load-btn" style="
          margin-top: 28px;
          width: 100%;
          padding: 12px;
          background: rgba(78, 203, 160, 0.12);
          border: 1px solid rgba(78, 203, 160, 0.3);
          border-radius: 8px;
          color: #4ecba0;
          font-size: 16px;
          font-weight: 500;
          cursor: pointer;
          transition: background 0.15s;
        ">
          Load Molecule
        </button>
      </div>
    `;

    this.wireEvents(overlay);
    return overlay;
  }

  private wireEvents(overlay: HTMLDivElement): void {
    const loadButton = overlay.querySelector<HTMLButtonElement>("#load-btn")!;
    const errorDiv = overlay.querySelector<HTMLDivElement>("#upload-error")!;

    const setError = (msg: string) => {
      errorDiv.textContent = msg;
      errorDiv.style.display = msg ? "block" : "none";
    };

    // Wire topology drop zone
    this.wireSingleDropZone(
      overlay.querySelector<HTMLDivElement>("#topology-drop")!,
      (file) => {
        if (!isTopology(file)) {
          setError(`"${file.name}" is not a supported topology format.`);
          return;
        }
        setError("");
        this.topologyFile = file;
        updateLabel(overlay, "#topology-drop", file.name);
        updateLoadButtonState(loadButton, this.topologyFile);
      }
    );

    // Wire trajectory drop zone
    this.wireSingleDropZone(
      overlay.querySelector<HTMLDivElement>("#trajectory-drop")!,
      (file) => {
        // Multi-frame GRO is both topology and trajectory — check trajectory first
        if (!isTrajectory(file) && !isTopology(file)) {
          setError(`"${file.name}" is not a supported trajectory format.`);
          return;
        }
        if (!isTrajectory(file)) {
          setError(`"${file.name}" — use a topology format for trajectory or pick an XTC/TRR/DCD.`);
          return;
        }
        setError("");
        this.trajectoryFile = file;
        updateLabel(overlay, "#trajectory-drop", file.name);
      }
    );

    loadButton.onmouseenter = () => {
      if (this.topologyFile)
        loadButton.style.background = "rgba(78, 203, 160, 0.22)";
    };
    loadButton.onmouseleave = () => {
      loadButton.style.background = "rgba(78, 203, 160, 0.12)";
    };

    loadButton.onclick = () => {
      if (!this.topologyFile) {
        setError("Please select a topology file.");
        return;
      }
      setError("");
      this.resolvePromise({
        topologyFile: this.topologyFile,
        trajectoryFile: this.trajectoryFile,
      });
    };
  }

  private wireSingleDropZone(
    zone: HTMLDivElement,
    onFile: (file: File) => void
  ): void {
    const fileInput = zone.querySelector<HTMLInputElement>("input[type=file]")!;

    // Click anywhere on zone to open file picker
    zone.addEventListener("click", () => fileInput.click());

    fileInput.addEventListener("change", () => {
      const file = fileInput.files?.[0];
      if (file) onFile(file);
    });

    zone.addEventListener("dragover", (e) => {
      e.preventDefault();
      zone.style.borderColor = "rgba(78, 203, 160, 0.6)";
      zone.style.background = "rgba(78, 203, 160, 0.05)";
    });

    zone.addEventListener("dragleave", () => {
      zone.style.borderColor = "rgba(255,255,255,0.1)";
      zone.style.background = "transparent";
    });

    zone.addEventListener("drop", (e) => {
      e.preventDefault();
      zone.style.borderColor = "rgba(255,255,255,0.1)";
      zone.style.background = "transparent";
      const file = e.dataTransfer?.files[0];
      if (file) onFile(file);
    });
  }
}

// -- Helpers -----------------------------------------------------------------------

function buildFileRow(
  id: string,
  label: string,
  badge: string,
  extensions: string[]
): string {
  return `
    <div id="${id}" style="
      border: 1px dashed rgba(255,255,255,0.1);
      border-radius: 10px;
      padding: 16px 18px;
      cursor: pointer;
      transition: border-color 0.15s, background 0.15s;
      user-select: none;
    ">
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
        <span style="font-size: 18px; font-weight: 500; color: rgba(255,255,255,0.85);">${label}</span>
        <span style="
          font-size: 12px; font-weight: 600; letter-spacing: 0.05em;
          padding: 2px 8px; border-radius: 20px;
          background: rgba(255,255,255,0.06); color: rgba(255,255,255,0.35);
        ">${badge.toUpperCase()}</span>
      </div>
      <div class="drop-label" style="font-size: 16px; color: rgba(255,255,255,0.3);">
        Drop file or click to browse
      </div>
      <div style="margin-top: 6px; font-size: 12px; color: rgba(255,255,255,0.18);">
        ${extensions.join("  ")}
      </div>
      <input type="file" accept="${extensions.join(",")}" style="display:none" />
    </div>
  `;
}

function updateLabel(overlay: HTMLDivElement, zoneSelector: string, filename: string): void {
  const label = overlay.querySelector<HTMLDivElement>(`${zoneSelector} .drop-label`);
  if (label) {
    label.textContent = filename;
    label.style.color = "#4ecba0";
  }
}

function updateLoadButtonState(button: HTMLButtonElement, topologyFile: File | null): void {
  button.style.opacity = topologyFile ? "1" : "0.5";
}
