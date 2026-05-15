/**
 * FileUploadPanel.ts
 *
 * Left sidebar — file upload flow.
 * Replaces the old full-screen FileUploadOverlay with a proper
 * side panel that co-exists with the 3D viewport.
 *
 * Flags:
 *   DESKTOP MODE  — positioned as a left sidebar (fixed, top = toolbar height)
 *   VR MODE       — hidden (body.vr-active .mvr-panel { display: none })
 *   MOBILE MODE   — becomes a bottom sheet via CSS alone
 *
 * Public API:
 *   panel.mount(container)
 *   panel.unmount()
 *   panel.waitForFiles() → Promise<SelectedFiles>
 *   panel.collapse()
 *   panel.expand()
 */

export interface SelectedFiles {
  topologyFile: File;
  trajectoryFile: File | null;
}

const TOPOLOGY_EXTS    = ['.gro', '.pdb', '.cif', '.mmcif', '.mol2', '.xyz'];
const TRAJECTORY_EXTS  = ['.xtc', '.trr', '.dcd', '.nc', '.ncdf', '.crd'];

function fileExtension(file: File): string {
  return '.' + file.name.split('.').pop()!.toLowerCase();
}
function isTopologyFile(file: File):   boolean { return TOPOLOGY_EXTS.includes(fileExtension(file)); }
function isTrajectoryFile(file: File): boolean { return TRAJECTORY_EXTS.includes(fileExtension(file)); }

export class FileUploadPanel {
  private panelElement!: HTMLElement;
  private resolveUpload!: (files: SelectedFiles) => void;
  private rejectUpload!:  (err: Error) => void;

  private topologyFile:   File | null = null;
  private trajectoryFile: File | null = null;

  mount(container: HTMLElement): void {
    this.panelElement = this.buildPanel();
    container.appendChild(this.panelElement);
  }

  unmount(): void {
    this.panelElement?.remove();
  }

  waitForFiles(): Promise<SelectedFiles> {
    return new Promise((resolve, reject) => {
      this.resolveUpload = resolve;
      this.rejectUpload  = reject;
    });
  }

  collapse(): void { this.panelElement?.classList.add('collapsed'); }
  expand():   void { this.panelElement?.classList.remove('collapsed'); }

  // -- DOM ------------------------------------------------------------------

  private buildPanel(): HTMLElement {
    const panel = document.createElement('div');
    panel.className = 'mvr-panel mvr-panel-left';

    panel.innerHTML = `
      <div>
        <p style="font-size:var(--text-body-sm);color:var(--on-surface-variant);margin:8px 0 0;line-height:1.5;">
          Load a topology file alone for static view,
          or pair it with a trajectory for animation.
        </p>
      </div>

      ${this.buildDropZone('topology-zone',    'Topology',   'REQUIRED', TOPOLOGY_EXTS)}
      ${this.buildDropZone('trajectory-zone',  'Trajectory', 'OPTIONAL', TRAJECTORY_EXTS)}

      <div id="upload-error" style="
        font-size:var(--text-body-sm);
        color:var(--error);
        display:none;
        line-height:1.4;
      "></div>

      <button class="mvr-btn-primary js-load-btn" disabled>
        Load Molecule
      </button>

      <div style="margin-top:auto;padding-top:var(--space-lg);">
        <p style="font-family:var(--font-mono);font-size:10px;color:var(--outline);letter-spacing:0.06em;">
          MolecularVR by Purva Rana, 2026
        </p>
      </div>
    `;

    this.wireDropZone(
      panel.querySelector<HTMLElement>('#topology-zone')!,
      (file) => this.handleTopologyFile(file, panel)
    );
    this.wireDropZone(
      panel.querySelector<HTMLElement>('#trajectory-zone')!,
      (file) => this.handleTrajectoryFile(file, panel)
    );

    const loadButton = panel.querySelector<HTMLButtonElement>('.js-load-btn')!;
    loadButton.addEventListener('click', () => this.handleLoad(panel));

    return panel;
  }

  private buildDropZone(id: string, label: string, badge: string, exts: string[]): string {
    const badgeColor = badge === 'REQUIRED'
      ? 'color:var(--primary-container);background:rgba(34,211,238,0.08);border:1px solid rgba(34,211,238,0.2);'
      : 'color:var(--outline);background:var(--surface-container);border:1px solid var(--outline-variant);';

    return `
      <div id="${id}" style="
        border: 1px dashed var(--outline-variant);
        border-radius: var(--radius-lg);
        padding: var(--space-md) var(--space-md);
        cursor: pointer;
        user-select: none;
        transition: border-color var(--transition-fast), background var(--transition-fast);
      ">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <span style="font-size:var(--text-body-sm);font-weight:500;color:var(--on-surface);">${label}</span>
          <span style="
            font-family:var(--font-mono);font-size:9px;font-weight:500;
            letter-spacing:0.08em;padding:3px 8px;border-radius:var(--radius-full);
            ${badgeColor}
          ">${badge}</span>
        </div>
        <div class="drop-label" style="font-size:var(--text-body-sm);color:var(--outline);">
          Drop file or click to browse
        </div>
        <div style="margin-top:6px;font-family:var(--font-mono);font-size:10px;color:var(--outline-variant);line-height:1.6;">
          ${exts.join('  ')}
        </div>
        <input type="file" accept="${exts.join(',')}" style="display:none" />
      </div>
    `;
  }

  private wireDropZone(zone: HTMLElement, onFile: (file: File) => void): void {
    const fileInput = zone.querySelector<HTMLInputElement>('input[type=file]')!;

    zone.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', () => {
      if (fileInput.files?.[0]) onFile(fileInput.files[0]);
    });

    zone.addEventListener('dragover', (e) => {
      e.preventDefault();
      zone.style.borderColor = 'var(--primary-container)';
      zone.style.background  = 'rgba(34,211,238,0.04)';
    });
    const resetDrop = () => {
      zone.style.borderColor = '';
      zone.style.background  = '';
    };
    zone.addEventListener('dragleave', resetDrop);
    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      resetDrop();
      const file = (e as DragEvent).dataTransfer?.files[0];
      if (file) onFile(file);
    });
  }

  // -- File handlers --------------------------------------------------------

  private handleTopologyFile(file: File, panel: HTMLElement): void {
    if (!isTopologyFile(file)) {
      this.showError(`"${file.name}" is not a supported topology format.`, panel);
      return;
    }
    this.clearError(panel);
    this.topologyFile = file;
    this.updateDropLabel(panel, '#topology-zone', file.name);
    this.updateLoadButton(panel);
  }

  private handleTrajectoryFile(file: File, panel: HTMLElement): void {
    if (!isTrajectoryFile(file)) {
      this.showError(`"${file.name}" is not a supported trajectory format.`, panel);
      return;
    }
    this.clearError(panel);
    this.trajectoryFile = file;
    this.updateDropLabel(panel, '#trajectory-zone', file.name);
  }

  private handleLoad(panel: HTMLElement): void {
    if (!this.topologyFile) {
      this.showError('Please select a topology file first.', panel);
      return;
    }
    this.resolveUpload({
      topologyFile:   this.topologyFile,
      trajectoryFile: this.trajectoryFile,
    });
    // Collapse after loading so viewport has full width
    this.collapse();
  }

  // -- Helpers --------------------------------------------------------------

  private updateDropLabel(panel: HTMLElement, selector: string, filename: string): void {
    const label = panel.querySelector<HTMLElement>(`${selector} .drop-label`);
    if (!label) return;
    label.textContent = filename;
    label.style.color = 'var(--secondary)';
  }

  private updateLoadButton(panel: HTMLElement): void {
    const btn = panel.querySelector<HTMLButtonElement>('.js-load-btn')!;
    btn.disabled = !this.topologyFile;
  }

  private showError(message: string, panel: HTMLElement): void {
    const errorEl = panel.querySelector<HTMLElement>('#upload-error')!;
    errorEl.textContent    = message;
    errorEl.style.display  = 'block';
  }

  private clearError(panel: HTMLElement): void {
    const errorEl = panel.querySelector<HTMLElement>('#upload-error')!;
    errorEl.style.display = 'none';
  }
}
