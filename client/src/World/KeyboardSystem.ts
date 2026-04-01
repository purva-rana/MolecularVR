export class KeyboardSystem {
  private handlers: Record<string, () => void> = {};

  constructor() {
    window.addEventListener("keydown", this.handleKeyDown);
  }

  register(key: string, callback: () => void) {
    this.handlers[key.toLowerCase()] = callback;
  }

  private handleKeyDown = (event: KeyboardEvent) => {
    const key = event.key.toLowerCase();
    if (this.handlers[key]) {
      this.handlers[key]();
    }
  };

  dispose() {
    window.removeEventListener("keydown", this.handleKeyDown);
  }
}