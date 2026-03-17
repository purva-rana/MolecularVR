import * as THREE from "three";

export function createLights() {
  const ambient = new THREE.AmbientLight(0xffffff, 0.35);

   const hemi = new THREE.HemisphereLight(
    0xffffff, // sky
    0x444444, // ground
    0.5
  );

  const keyLight = new THREE.DirectionalLight(0xffffff, 0.4);
  keyLight.position.set(5, 5, 5);

  const fillLight = new THREE.DirectionalLight(0xffffff, 0.5);
  fillLight.position.set(-10, 3, 5);

  const backLight = new THREE.DirectionalLight(0xffffff, 0.6);
  backLight.position.set(5, -3, -5);


  const lighthelper1 = new THREE.DirectionalLightHelper(keyLight, 2);
  const lighthelper2 = new THREE.DirectionalLightHelper(fillLight, 3);
  const lighthelper3 = new THREE.DirectionalLightHelper(backLight, 1);

  // const lighthelper = new THREE.DirectionalLightHelper(backLight, 2);
  // scene.add(lighthelper);

  // keyLight.color.set(0xffffff); // neutral
  // fillLight.color.set(0x99bbff); // slight blue
  // backLight.color.set(0xffddaa);

  return { ambient, hemi ,keyLight, fillLight, backLight, lighthelper1, lighthelper2, lighthelper3 };
}
