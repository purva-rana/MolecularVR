import * as THREE from "three";

export function createCamera() {
  // const camera = new THREE.OrthographicCamera(
  //   window.innerWidth / -2,
  //   window.innerWidth / 2,
  //   window.innerHeight / 2,
  //   window.innerHeight / -2,
  //   0.1,
  //   1000
  // );
  const camera= new THREE.PerspectiveCamera();
  camera.position.set(0, 0, 55);
  return camera;
}