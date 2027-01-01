import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { loadRetry } from '../../core/loadRetry.js';
import { extractMeshes } from '../forest/PlantAssets.js';

/**
 * Textures and props for settlements. The painted-hull panels were drawn for
 * this game; the concrete, container side and every prop are Poly Haven scans
 * (CC0). Loaded the first time a planet with a town is approached.
 */

const PROPS = ['barrel', 'crate', 'case', 'generator', 'aircon', 'cabinet', 'tank', 'chest', 'seats', 'planter', 'bin', 'barrier'];
const TEXTURES = ['hull_c', 'hull_n', 'hull_r', 'pad_c', 'pad_n', 'container_c', 'container_n'];

let loading = null;
/** @type {{ textures: Record<string, THREE.Texture>, props: Map<string, any[]> }|null} */
export let townAssets = null;

export function loadTownAssets() {
  if (loading) return loading;
  const textures = {};
  const props = new Map();
  const images = new THREE.TextureLoader();
  const gltf = new GLTFLoader();
  gltf.setMeshoptDecoder(MeshoptDecoder);
  loading = Promise.all([
    ...TEXTURES.map((name) => loadRetry(() => images.loadAsync(`textures/town/${name}.webp`)).then((t) => {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 8;
      if (name.endsWith('_c')) t.colorSpace = THREE.SRGBColorSpace;
      textures[name] = t;
    })),
    ...PROPS.map((name) => loadRetry(() => gltf.loadAsync(`models-glb/town/${name}.glb`)).then((file) => {
      props.set(name, extractMeshes(file.scene));
    })),
  ].map((job) => job.catch((err) => console.warn('[town] asset failed to load', err)))).then(() => {
    townAssets = { textures, props };
  });
  return loading;
}
