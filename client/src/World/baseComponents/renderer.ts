import * as THREE from "three";

export function createRenderer() {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(window.devicePixelRatio);

  // Enabling WebXR
  renderer.xr.enabled = true;

  renderer.shadowMap.enabled = true;
  return renderer;
}