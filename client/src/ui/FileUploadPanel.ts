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
  private resolveUpload: ((files: SelectedFiles) => void) | null = null;

  private topologyFile:   File | null = null;
  private trajectoryFile: File | null = null;
  private isCollapsed = false;

  mount(container: HTMLElement): void {
    this.panelElement = this.buildPanel();
    container.appendChild(this.panelElement);
  }

  unmount(): void {
    this.panelElement?.remove();
  }

  /**
   * Returns a promise that resolves on the NEXT click of Load Molecule.
   * Can be called multiple times — each call waits for the next load action.
   */
  waitForFiles(): Promise<SelectedFiles> {
    return new Promise((resolve) => {
      this.resolveUpload = resolve;
    });
  }

  collapse(): void {
    this.isCollapsed = true;
    this.panelElement?.classList.add('collapsed');
    this.updateToggleButton();
  }

  expand(): void {
    this.isCollapsed = false;
    this.panelElement?.classList.remove('collapsed');
    this.updateToggleButton();
  }

  toggleCollapse(): void {
    if (this.isCollapsed) this.expand();
    else this.collapse();
  }

  private updateToggleButton(): void {
    this.panelElement?.querySelectorAll<HTMLButtonElement>('.js-panel-toggle').forEach(btn => {
      btn.title = this.isCollapsed ? 'Open file panel' : 'Collapse file panel';
      btn.innerHTML = this.isCollapsed ? ICON_CHEVRON_RIGHT : ICON_CHEVRON_LEFT;
    });
  }

  // -- DOM ------------------------------------------------------------------

  private buildPanel(): HTMLElement {
    const panel = document.createElement('div');
    panel.className = 'mvr-panel mvr-panel-left';

    // Tab button — lives outside scroll area, always clickable even when collapsed
    const toggleTab = document.createElement('button');
    toggleTab.className = 'mvr-panel-toggle-tab js-panel-toggle';
    toggleTab.title = 'Collapse file panel';
    toggleTab.innerHTML = ICON_CHEVRON_LEFT;
    panel.appendChild(toggleTab);

    // Scroll wrapper holds all the actual content
    const scrollWrapper = document.createElement('div');
    scrollWrapper.className = 'mvr-panel-scroll';
    scrollWrapper.innerHTML = `
      <div>
        <h2 class="mvr-panel-title" style="margin:0 0 4px;">Load Structure</h2>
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
      scrollWrapper.querySelector<HTMLElement>('#topology-zone')!,
      (file) => this.handleTopologyFile(file, scrollWrapper)
    );
    this.wireDropZone(
      scrollWrapper.querySelector<HTMLElement>('#trajectory-zone')!,
      (file) => this.handleTrajectoryFile(file, scrollWrapper)
    );

    panel.appendChild(scrollWrapper);

    const loadButton = scrollWrapper.querySelector<HTMLButtonElement>('.js-load-btn')!;
    loadButton.addEventListener('click', () => this.handleLoad(scrollWrapper));

    toggleTab.addEventListener('click', () => this.toggleCollapse());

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
    this.updateDropLabelColor(panel, '#topology-zone', 'var(--secondary)');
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
    this.updateDropLabelColor(panel, '#trajectory-zone', 'var(--secondary)');
  }

  private handleLoad(panel: HTMLElement): void {
    if (!this.topologyFile) {
      this.showError('Please select a topology file first.', panel);
      return;
    }
    if (!this.resolveUpload) return;

    const resolve = this.resolveUpload;
    this.resolveUpload = null;

    resolve({
      topologyFile:   this.topologyFile,
      trajectoryFile: this.trajectoryFile,
    });

    // Reset state for next load
    this.topologyFile   = null;
    this.trajectoryFile = null;
    this.updateDropLabel(panel, '#topology-zone',   'Drop file or click to browse');
    this.updateDropLabelColor(panel, '#topology-zone', 'var(--outline)');
    this.updateDropLabel(panel, '#trajectory-zone', 'Drop file or click to browse');
    this.updateDropLabelColor(panel, '#trajectory-zone', 'var(--outline)');
    this.updateLoadButton(panel);
    // Panel stays open after load, user can collapse manually via the toggle tab.
  }

  // -- Helpers --------------------------------------------------------------

  private updateDropLabel(panel: HTMLElement, selector: string, text: string): void {
    const label = panel.querySelector<HTMLElement>(`${selector} .drop-label`);
    if (!label) return;
    label.textContent = text;
  }

  private updateDropLabelColor(panel: HTMLElement, selector: string, color: string): void {
    const label = panel.querySelector<HTMLElement>(`${selector} .drop-label`);
    if (!label) return;
    label.style.color = color;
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

const ICON_CHEVRON_LEFT  = `<svg viewBox="0 0 24 24" width="16" height="16" style="stroke:currentColor;fill:none;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round;"><polyline points="15 18 9 12 15 6"/></svg>`;
const ICON_CHEVRON_RIGHT = `<svg viewBox="0 0 24 24" width="16" height="16" style="stroke:currentColor;fill:none;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round;"><polyline points="9 18 15 12 9 6"/></svg>`;