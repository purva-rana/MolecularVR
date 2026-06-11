/**
 * EnterVRButton.ts
 *
 * Floating "Enter VR" pill button — positioned at the bottom-center
 * of the viewport, above the 3D canvas.
 *
 * It replaces Three.js's default VRButton.createButton() which has
 * no design alignment with the system. Internally it still delegates
 * to the WebXR session API the same way VRButton does.
 *
 * Flags:
 *   - Hidden when body.vr-active (CSS rule in panels.css)
 *   - Hidden when WebXR is not supported (setSupported(false))
 *   - Changes label to "Exit VR" while session is active
 *
 * Usage:
 *   const vrBtn = new EnterVRButton(renderer);
 *   vrBtn.mount(document.getElementById('app')!);
 *   vrBtn.onSessionStart(() => uiSystem.setVRMode(true));
 *   vrBtn.onSessionEnd(()   => uiSystem.setVRMode(false));
 */

import type { WebGLRenderer } from 'three';

export class EnterVRButton {
  private buttonElement!: HTMLButtonElement;
  private renderer: WebGLRenderer;
  private currentSession: XRSession | null = null;

  private sessionStartCallbacks: Array<() => void> = [];
  private sessionEndCallbacks:   Array<() => void> = [];

  constructor(renderer: WebGLRenderer) {
    this.renderer = renderer;
  }

  mount(container: HTMLElement): void {
    this.buttonElement = this.buildButton();
    container.appendChild(this.buttonElement);
    this.checkXRSupport();
  }

  unmount(): void {
    this.buttonElement?.remove();
  }

  onSessionStart(cb: () => void): void { this.sessionStartCallbacks.push(cb); }
  onSessionEnd(cb: () => void): void   { this.sessionEndCallbacks.push(cb); }

  // -- DOM ------------------------------------------------------------------

  private buildButton(): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.id = 'mvr-enter-vr-btn';
    btn.innerHTML = `${ICON_VR} ENTER VR`;
    btn.addEventListener('click', () => this.handleClick());
    return btn;
  }

  private async checkXRSupport(): Promise<void> {
    if (!navigator.xr) {
      this.buttonElement.style.display = 'none';
      // this.buttonElement.innerHTML = 'VR NOT SUPPORTED';
      return;
    }
    const supported = await navigator.xr.isSessionSupported('immersive-vr').catch(() => false);
    if (!supported) this.buttonElement.style.display = 'none';

  }

  private async handleClick(): Promise<void> {
    if (this.currentSession) {
      await this.currentSession.end();
      return;
    }

    try {
      const session = await navigator.xr!.requestSession('immersive-vr', {
        optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking', 'layers'],
      });

      this.currentSession = session;
      await this.renderer.xr.setSession(session);

      document.body.classList.add('vr-active');
      this.buttonElement.innerHTML = `${ICON_VR} EXIT VR`;

      this.sessionStartCallbacks.forEach(cb => cb());

      session.addEventListener('end', () => {
        this.currentSession = null;
        document.body.classList.remove('vr-active');
        this.buttonElement.innerHTML = `${ICON_VR} ENTER VR`;
        this.sessionEndCallbacks.forEach(cb => cb());
      });
    } catch (err) {
      console.error('[EnterVRButton] Failed to start XR session:', err);
    }
  }
}

const ICON_VR = `<svg viewBox="0 0 24 24" width="16" height="16" style="stroke:currentColor;fill:none;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round;flex-shrink:0;"><path d="M2 8v8a2 2 0 0 0 2 2h3.5l2-3h1l2 3H16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2z"/><circle cx="8.5" cy="12" r="1.5"/><circle cx="15.5" cy="12" r="1.5"/></svg>`;
