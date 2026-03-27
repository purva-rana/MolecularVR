export class UIManager {
  private container: HTMLElement;

  constructor(container: HTMLElement) {
    this.container = container;
  }

  createFullscreenButton(onClick: () => void) {
    const fullscreenBtn = document.createElement("button");
    fullscreenBtn.textContent = "Enter Fullscreen Mode";

    fullscreenBtn.style.position = "absolute";
    fullscreenBtn.style.top = "20px";
    fullscreenBtn.style.left = "20px";
    fullscreenBtn.style.padding = "8px 12px";
    fullscreenBtn.style.zIndex = "1000";
    fullscreenBtn.style.background = "rgba(0,0,0,0.6)";
    fullscreenBtn.style.color = "white";
    fullscreenBtn.style.fontFamily = "monospace";
    fullscreenBtn.style.border = "none";
    fullscreenBtn.style.borderRadius = "6px";

    fullscreenBtn.onclick = onClick;

    this.container.appendChild(fullscreenBtn);
    return fullscreenBtn;
  }

  createInfoPanel() {
    const infoPanel = document.createElement("div");

    infoPanel.style.position = "absolute";
    infoPanel.style.bottom = "20px";
    infoPanel.style.left = "20px";
    infoPanel.style.padding = "8px 12px";
    infoPanel.style.background = "rgba(0,0,0,0.6)";
    infoPanel.style.color = "white";
    infoPanel.style.borderRadius = "6px";
    infoPanel.style.display = "none";

    this.container.appendChild(infoPanel);

    return infoPanel;
  }
}