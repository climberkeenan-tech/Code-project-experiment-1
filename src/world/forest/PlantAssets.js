import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

/**
 * Textures and scanned props the vegetation is made of.
 *
 * Every file loads on its own with a timeout and retries. A file that never
 * arrives costs the plants that need it and nothing else: callers ask for
 * what they want through `texture()` / `prop()` and skip what is missing.
 */

const SHEETS = ['fir', 'leaf', 'weeds', 'fern', 'bark_fir', 'bark_leaf'];
const PROPS = {
  rocks: 'models-glb/props/rocks.glb',
  stones: 'models-glb/props/stones.glb',
  boulder: 'models-glb/props/boulder.glb',
  moonrock: 'models-glb/props/moonrock.glb',
  moonrock2: 'models-glb/props/moonrock2.glb',
  log: 'models-glb/props/log.glb',
  stump: 'models-glb/props/stump.glb',
  stick: 'models-glb/props/stick.glb',
  quiver: 'models-glb/trees/quiver.glb',
  snag: 'models-glb/trees/snag.glb',
};
const TIMEOUT_MS = 20000;
const ATTEMPTS = 3;

async function attempt(load) {
  for (let n = 1; ; n++) {
    let timer;
    try {
      return await Promise.race([load(), new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('timed out')), TIMEOUT_MS);
      })]);
    } catch (err) {
      if (n >= ATTEMPTS) throw err;
      await new Promise((r) => setTimeout(r, 400 * 2 ** n));
    } finally {
      clearTimeout(timer);
    }
  }
}

class PlantAssets {
  constructor() {
    this.textures = new Map();
    this.props = new Map();
    /** Resolves once every file has loaded or given up. */
    this.settled = null;
  }

  load({ mobile = false, maxAnisotropy = 8 } = {}) {
    if (this.settled) return this.settled;
    const jobs = [];
    const loader = new THREE.TextureLoader();
    const dir = `textures/plants/${mobile ? 'lo' : 'hi'}/`;
    for (const sheet of SHEETS) {
      for (const channel of ['c', 'n']) {
        const name = `${sheet}_${channel}`;
        jobs.push(attempt(() => loader.loadAsync(`${dir}${name}.webp`)).then((tex) => {
          tex.colorSpace = channel === 'c' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          tex.anisotropy = Math.min(mobile ? 2 : 8, maxAnisotropy);
          if (sheet.startsWith('bark')) tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
          this.textures.set(name, tex);
        }).catch((err) => console.warn(`[plants] texture ${name} failed to load`, err)));
      }
    }
    const gltf = new GLTFLoader();
    gltf.setMeshoptDecoder(MeshoptDecoder);
    for (const [name, url] of Object.entries(PROPS)) {
      jobs.push(attempt(() => gltf.loadAsync(url)).then((file) => {
        this.props.set(name, extractMeshes(file.scene));
      }).catch((err) => console.warn(`[plants] prop ${name} failed to load`, err)));
    }
    this.settled = Promise.all(jobs).then(() => this);
    return this.settled;
  }

  /** Albedo and normal map of a sheet, or null if the albedo is missing. */
  sheet(name) {
    const map = this.textures.get(`${name}_c`);
    return map ? { map, normalMap: this.textures.get(`${name}_n`) ?? null } : null;
  }
}

/**
 * Flatten a prop file to [{ geometry, map, normalMap }], each resting on y=0
 * and centred. Meshopt stores positions as scaled integers, so they become
 * plain floats before any matrix is applied.
 */
function extractMeshes(scene) {
  scene.updateMatrixWorld(true);
  const out = [];
  scene.traverse((node) => {
    if (!node.isMesh || /LOD[1-9]/.test(node.name + (node.parent?.name ?? ''))) return;
    const src = node.geometry;
    const geometry = new THREE.BufferGeometry();
    for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2]]) {
      const attr = src.getAttribute(name);
      if (!attr) continue;
      const data = new Float32Array(attr.count * size);
      for (let i = 0; i < attr.count; i++) {
        for (let c = 0; c < size; c++) data[i * size + c] = attr.getComponent(i, c);
      }
      geometry.setAttribute(name, new THREE.BufferAttribute(data, size));
    }
    geometry.setIndex(src.index);
    geometry.applyMatrix4(node.matrixWorld);
    geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    geometry.translate(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
    geometry.computeBoundingBox();
    const uv = node.material.map;
    if (uv) uv.anisotropy = 4;
    out.push({ geometry, map: uv ?? null, normalMap: node.material.normalMap ?? null });
  });
  return out;
}

let singleton = null;

export function getPlantAssets() {
  singleton ??= new PlantAssets();
  return singleton;
}
