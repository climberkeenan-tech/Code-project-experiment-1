import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clone as cloneRig } from 'three/addons/utils/SkeletonUtils.js';
import { loadRetry } from '../core/loadRetry.js';
import { applyAtmosphericHaze } from '../world/hazeShader.js';
import { plantHaze } from '../world/forest/plantMaterial.js';
import { dressSuit } from './suitMaterial.js';

/**
 * People and animals: rigged models from the Microsoft Rocketbox library
 * (MIT), converted by hand to compact GLBs, and the motion clips that drive
 * every person. Models load the first time something asks for them.
 *
 * Model files are in centimetres and face +Z with their feet at the origin.
 */

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
const files = new Map();
const ready = new Map();

/** Load a file once; resolves to its GLTF, or null if it can't be had. */
function load(path, prepare) {
  if (!files.has(path)) {
    files.set(path, loadRetry(() => loader.loadAsync(`models-glb/${path}.glb`)).then((gltf) => {
      prepare?.(gltf);
      ready.set(path, gltf);
      return gltf;
    }).catch((err) => {
      console.warn(`[life] ${path} failed to load`, err);
      return null;
    }));
  }
  return files.get(path);
}

function prepareModel(gltf) {
  gltf.scene.traverse((node) => {
    if (!node.isMesh) return;
    node.castShadow = true;
    node.receiveShadow = true;
    // The bind-pose bounds are too small for a running pose.
    node.frustumCulled = false;
    const m = node.material;
    if (/^suit_/.test(m.name)) {
      dressSuit(m);
      return;
    }
    m.envMapIntensity = 0.3;
    // Their UVs run bottom-up, so the loader's flip of the green channel,
    // meant for top-down ones, has to be undone.
    m.normalScale.set(0.9, 0.9);
    if (m.transparent) {
      m.transparent = false;
      m.alphaTest = 0.35;
      m.alphaToCoverage = true;
      node.castShadow = false;
    }
    if (/head/.test(m.name)) m.roughness = 0.55;
    m.userData.live = true;
    applyAtmosphericHaze(m, plantHaze);
  });
}

/** Start loading models that will be needed soon. */
export const preload = (...paths) => Promise.all(paths.map((p) => load(p, p.endsWith('clips') ? null : prepareModel)));

/**
 * A new animatable copy of a model, or null while it is still loading (ask
 * again next frame). `root` is in metres.
 */
export function spawnModel(path) {
  const gltf = ready.get(path);
  if (!gltf) {
    preload(path);
    return null;
  }
  const root = new THREE.Group();
  const model = cloneRig(gltf.scene);
  model.scale.multiplyScalar(0.01);
  root.add(model);
  const bones = {};
  model.traverse((node) => { if (node.isBone || node.name.startsWith('Bip01')) bones[node.name] = node; });
  return { root, model, bones };
}

/** The loaded file itself, or null while loading. */
export function modelFile(path) {
  if (!ready.has(path)) preload(path);
  return ready.get(path) ?? null;
}

/** Motion clips by name, or null while loading. */
export function peopleClips() {
  const gltf = ready.get('people/clips');
  if (!gltf) {
    preload('people/clips');
    return null;
  }
  gltf.byName ??= Object.fromEntries(gltf.animations.map((c) => [c.name, c]));
  return gltf.byName;
}
