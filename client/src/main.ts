import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

document.body.style.margin = "0";
document.body.style.overflow = "hidden";

//base elements: camera, scene, renderer
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x202020);

const camera = new THREE.PerspectiveCamera(
  75,
  window.innerWidth / window.innerHeight,
  0.1,
  1000,
);
camera.position.z = 20;

const renderer = new THREE.WebGLRenderer({antialias: true});
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(window.devicePixelRatio);
document.body.appendChild(renderer.domElement);

//lighting
const ambient = new THREE.AmbientLight(0xffffff, 0.2);
scene.add(ambient);

const directional = new THREE.DirectionalLight(0xffffff, 1);
directional.position.set(5, 5, 5);
scene.add(directional);

const lighthelper = new THREE.DirectionalLightHelper(directional, 1);
scene.add(lighthelper);


//cube
const geometry = new THREE.BoxGeometry(1, 1, 1);
const material = new THREE.MeshStandardMaterial({ color: 0xff6347 });
const cube = new THREE.Mesh(geometry, material);
scene.add(cube);

// atom settings
const atomCount = 5000;
const atomGeometry = new THREE.SphereGeometry(0.5, 16, 16);
const atomMaterial = new THREE.MeshStandardMaterial({
  roughness: 0.3,
  metalness: 0.2,
});

const atomMesh = new THREE.InstancedMesh(atomGeometry, atomMaterial, atomCount);
scene.add(atomMesh);
const color = new THREE.Color();
const matrix = new THREE.Matrix4();

for (let i = 0; i < atomCount; i++) {
  // random molecule-like cluster
  const x = (Math.random() - 0.5) * 60;
  const y = (Math.random() - 0.5) * 60;
  const z = (Math.random() - 0.5) * 60;
  
  matrix.setPosition(x, y, z);
  atomMesh.setMatrixAt(i, matrix);
  
  // random atom color
  color.setHSL(Math.random(), 0.8, 0.6);
  // color.setHex(Math.random() * 0xffffff);
  atomMesh.setColorAt(i, color);
}

atomMesh.instanceColor!.needsUpdate = true;
atomMesh.instanceMatrix.needsUpdate = true;

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true; // Adding a smooth weight to the movement
controls.dampingFactor = 0.05;

function animate() {
  requestAnimationFrame(animate);
  cube.rotation.x = 0.01;
  cube.rotation.y += 0.006;
  cube.rotation.z += 0.01;

  atomMesh.rotation.y += 0.002;
  atomMesh.rotation.x += 0.001;

  controls.update();

  renderer.render(scene, camera);
}
animate();

window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});
