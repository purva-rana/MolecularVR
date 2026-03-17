import * as THREE from "three";

export function createLights() {
  const ambient = new THREE.AmbientLight(0xffffff, 0.4);

  const keyLight = new THREE.DirectionalLight(0xffffff, 0.8);
  keyLight.position.set(5, 5, 5);

  const fillLight = new THREE.DirectionalLight(0xffffff, 0.4);
  fillLight.position.set(-5, 3, -5);

  const backLight = new THREE.DirectionalLight(0xffffff, 0.3);
  backLight.position.set(0, 5, -10);

  const lighthelper = new THREE.DirectionalLightHelper(backLight, 2);
  // scene.add(lighthelper);

  keyLight.color.set(0xffffff); // neutral
  fillLight.color.set(0x99bbff); // slight blue
  backLight.color.set(0xffddaa);

  return { ambient, keyLight, fillLight, backLight, lighthelper };
}
