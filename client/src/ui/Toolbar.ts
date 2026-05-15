/**
 * Toolbar.ts
 *
 * Top bar: logo, live stats HUD, atom search, icon controls.
 * Completely hidden in VR mode (three-mesh-ui panel takes over).
 *
 * Public API:
 *   toolbar.updateStats({ fps, atomCount, memoryMB })
 *   toolbar.setActiveStructureName(name)
 *   toolbar.setVRMode(active)           — hides/shows entire bar
 *   toolbar.onThemeToggle(cb)
 *   toolbar.onFullscreen(cb)
 *   toolbar.onVREnter(cb)
 *   toolbar.onSearch(cb)               — fires on input change
 */

export interface ToolbarStats {
  fps: number;
  atomCount: number;
  memoryMB: number;
}

export class Toolbar {
  private element: HTMLElement;
  private statsFPS!: HTMLElement;
  private statsAtoms!: HTMLElement;
  private statsMem!: HTMLElement;

  private themeCallbacks:     Array<(isDark: boolean) => void> = [];
  private fullscreenCallbacks:Array<() => void> = [];
  private vrEnterCallbacks:   Array<() => void> = [];
  private searchCallbacks:    Array<(query: string) => void> = [];

  private isDark = true;

  constructor() {
    this.element = this.build();
  }

  mount(container: HTMLElement): void {
    container.appendChild(this.element);
  }

  unmount(): void {
    this.element.remove();
  }

  // -- Public setters -------------------------------------------------------

  updateStats(stats: ToolbarStats): void {
    this.statsFPS.textContent   = stats.fps.toFixed(0);
    this.statsAtoms.textContent = stats.atomCount.toLocaleString();
    this.statsMem.textContent   = `${stats.memoryMB}MB`;
  }

  setActiveStructureName(name: string): void {
    const label = this.element.querySelector<HTMLElement>('.mvr-active-structure');
    if (label) label.textContent = name.toUpperCase();
  }

  setVRMode(active: boolean): void {
    document.body.classList.toggle('vr-active', active);
  }

  // -- Event registration ---------------------------------------------------

  onThemeToggle(cb: (isDark: boolean) => void): void {
    this.themeCallbacks.push(cb);
  }
  onFullscreen(cb: () => void): void {
    this.fullscreenCallbacks.push(cb);
  }
  onVREnter(cb: () => void): void {
    this.vrEnterCallbacks.push(cb);
  }
  onSearch(cb: (query: string) => void): void {
    this.searchCallbacks.push(cb);
  }

  // -- DOM ------------------------------------------------------------------

  private build(): HTMLElement {
    const toolbar = document.createElement('div');
    toolbar.id = 'mvr-toolbar';

    toolbar.innerHTML = `
      <span class="mvr-logo">MolecularVR</span>
      <div class="mvr-toolbar-divider"></div>

      <div class="mvr-stats-hud">
        <span class="mvr-stat-item">FPS: <strong class="js-fps">—</strong></span>
        <span class="mvr-stat-item">ATOMS: <strong class="js-atoms">—</strong></span>
        <span class="mvr-stat-item">MEM: <strong class="js-mem">—</strong></span>
        <span class="mvr-stat-item">Active: <strong class="mvr-active-structure">—</strong></span>
      </div>

      <div class="mvr-toolbar-spacer"></div>

      <div class="mvr-search-wrap">
        <span class="mvr-search-icon">
          ${ICON_SEARCH}
        </span>
        <input
          class="mvr-search-input"
          type="text"
          placeholder="Search atoms…"
          autocomplete="off"
          spellcheck="false"
        />
      </div>

      <button class="mvr-icon-btn js-drag-btn" title="Drag mode" aria-label="Drag mode">
        ${ICON_MOVE}
      </button>
      <button class="mvr-icon-btn js-fullscreen-btn" title="Fullscreen" aria-label="Toggle fullscreen">
        ${ICON_FULLSCREEN}
      </button>
      <button class="mvr-icon-btn js-theme-btn" title="Toggle theme" aria-label="Toggle theme">
        ${ICON_MOON}
      </button>
    `;

    this.statsFPS   = toolbar.querySelector('.js-fps')!;
    this.statsAtoms = toolbar.querySelector('.js-atoms')!;
    this.statsMem   = toolbar.querySelector('.js-mem')!;

    this.wireEvents(toolbar);
    return toolbar;
  }

  private wireEvents(toolbar: HTMLElement): void {
    // Search
    const searchInput = toolbar.querySelector<HTMLInputElement>('.mvr-search-input')!;
    searchInput.addEventListener('input', () => {
      this.searchCallbacks.forEach(cb => cb(searchInput.value.trim()));
    });

    // Fullscreen
    const fullscreenBtn = toolbar.querySelector<HTMLButtonElement>('.js-fullscreen-btn')!;
    fullscreenBtn.addEventListener('click', () => {
      this.fullscreenCallbacks.forEach(cb => cb());
      this.updateFullscreenIcon(fullscreenBtn);
    });
    document.addEventListener('fullscreenchange', () => {
      this.updateFullscreenIcon(fullscreenBtn);
    });

    // Theme
    const themeBtn = toolbar.querySelector<HTMLButtonElement>('.js-theme-btn')!;
    themeBtn.addEventListener('click', () => {
      this.isDark = !this.isDark;
      document.documentElement.dataset.theme = this.isDark ? 'dark' : 'light';
      themeBtn.innerHTML = this.isDark ? ICON_MOON : ICON_SUN;
      this.themeCallbacks.forEach(cb => cb(this.isDark));
    });
  }

  private updateFullscreenIcon(btn: HTMLButtonElement): void {
    btn.innerHTML = document.fullscreenElement ? ICON_FULLSCREEN_EXIT : ICON_FULLSCREEN;
  }
}

// -- SVG icon literals (Lucide, 1.5px stroke) --------------------------------

const ICON_SEARCH = `<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>`;

const ICON_MOVE = `<svg viewBox="0 0 24 24"><polyline points="5 9 2 12 5 15"/><polyline points="9 5 12 2 15 5"/><polyline points="15 19 12 22 9 19"/><polyline points="19 9 22 12 19 15"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="12" y1="2" x2="12" y2="22"/></svg>`;

const ICON_FULLSCREEN = `<svg viewBox="0 0 24 24"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>`;

const ICON_FULLSCREEN_EXIT = `<svg viewBox="0 0 24 24"><polyline points="8 3 3 3 3 8"/><polyline points="21 8 21 3 16 3"/><polyline points="3 16 3 21 8 21"/><polyline points="16 21 21 21 21 16"/></svg>`;

const ICON_MOON = `<svg viewBox="0 0 24 24"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`;

const ICON_SUN = `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>`;
