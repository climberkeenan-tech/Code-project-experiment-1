import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { loadRetry } from '../../core/loadRetry.js';
import { Rng } from '../../core/math/rng.js';
import { applyAtmosphericHaze } from '../hazeShader.js';
import { Sheet } from './Sheet.js';
import { KERB, SIDEWALK, pickWeighted } from './CityPlan.js';

/**
 * What stands about on the pavements: hydrants, bins, electricity boxes, café
 * tables, pots, menu boards and tonight's rubbish. All are Poly Haven scans
 * (CC0). Only those near the camera are drawn, past a few steps in a coarser
 * version.
 */

/** Size to draw each at, and the box that stops people: half width, half depth, height. */
const KINDS = {
  hydrant: { scale: 1, solid: [0.18, 0.18, 0.8] },
  bench: { scale: 1, solid: [1.2, 0.35, 0.5] },
  box: { scale: 1.1, solid: [0.3, 0.25, 1.2] },
  trashbag: { scale: 1.15, solid: [0.3, 0.28, 0.5] },
  carton: { scale: 1.1, solid: null },
  cafe: { scale: 1, solid: [0.45, 0.85, 0.8] },
  board: { scale: 0.8, solid: [0.35, 0.3, 1] },
  palm: { scale: 1.25, solid: [0.28, 0.28, 0.5] },
  fern: { scale: 1.3, solid: [0.28, 0.28, 0.5] },
  aloe: { scale: 4.2, solid: [0.3, 0.3, 0.7] },
  grate: { scale: 1, solid: null },
  can: { scale: 0.8, solid: [0.42, 0.25, 0.7] },
};

let loading = null;
/** @type {Map<string, Array<{ geometry: THREE.BufferGeometry, material: THREE.Material, far: boolean }>>} */
const models = new Map();

export function loadStreetProps() {
  const gltf = new GLTFLoader();
  gltf.setMeshoptDecoder(MeshoptDecoder);
  models.set('grate', treeGrate());
  loading ??= Promise.all(Object.keys(KINDS).filter((k) => k !== 'grate').map((name) => loadRetry(() => gltf.loadAsync(`models-glb/street/${name}.glb`))
    .then((file) => models.set(name, unpack(file.scene)))
    .catch((err) => console.warn(`[city] ${name} failed to load`, err))));
  return loading;
}

/** Meshes in metres, standing on the ground with their middle at the origin. */
function unpack(scene) {
  scene.updateMatrixWorld(true);
  const parts = [];
  const all = new THREE.Box3();
  scene.traverse((node) => {
    if (!node.isMesh) return;
    const geometry = new THREE.BufferGeometry();
    for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2]]) {
      const attr = node.geometry.getAttribute(name);
      const data = new Float32Array(attr.count * size);
      for (let i = 0; i < attr.count; i++) for (let c = 0; c < size; c++) data[i * size + c] = attr.getComponent(i, c);
      geometry.setAttribute(name, new THREE.BufferAttribute(data, size));
    }
    geometry.setIndex(node.geometry.index);
    geometry.applyMatrix4(node.matrixWorld);
    geometry.computeBoundingBox();
    all.union(geometry.boundingBox);
    // The loader keeps the node's name on a mesh, or on the group around its parts.
    parts.push({ geometry, material: node.material, far: /^far/.test(node.name) || /^far/.test(node.parent?.name ?? '') });
  });
  for (const { geometry } of parts) geometry.translate(-(all.min.x + all.max.x) / 2, -all.min.y, -(all.min.z + all.max.z) / 2);
  return parts;
}

/** The square of soil a street tree stands in, under an iron grate. */
function treeGrate() {
  const parts = [];
  for (const far of [false, true]) {
    const soil = new Sheet({});
    soil.box(1.5, 0.015, 1.5, 0, 0, 0, 0, 'b');
    const iron = new Sheet({});
    for (const e of [-1, 1]) {
      iron.box(1.62, 0.035, 0.07, 0, 0, e * 0.78);
      iron.box(0.07, 0.035, 1.5, e * 0.78, 0, 0);
      for (let i = 0; i < (far ? 0 : 7); i++) iron.box(1.5, 0.028, 0.05, 0, 0, e * (0.68 - i * 0.085));
      for (let i = 0; i < (far ? 1 : 3); i++) iron.box(0.06, 0.032, 1.5, e * (0.7 - i * 0.25), 0, 0);
    }
    parts.push({ geometry: soil.geometry(), far, material: new THREE.MeshStandardMaterial({ color: far ? 0x3b3029 : 0x2c2119, roughness: 1 }) });
    parts.push({ geometry: iron.geometry(), far, material: new THREE.MeshStandardMaterial({ color: 0x55493f, roughness: 0.6, metalness: 0.5 }) });
  }
  return parts;
}

export class StreetProps {
  /** @param {import('./City.js').City} city */
  constructor(city) {
    this.city = city;
    this.close = city.mobile ? 8 : 14;
    this.reach = city.mobile ? 45 : 85;
    /** @type {Map<string, Array<{ x: number, z: number, m: THREE.Matrix4 }>>} */
    this.places = new Map(Object.keys(KINDS).map((k) => [k, []]));
    this.pools = [];
    this._at = { x: 1e9, z: 0 };
    this._scatter();
    loadStreetProps().then(() => { if (!this.gone) this._build(); });
  }

  put(kind, x, z, yaw, size = 1) {
    const { scale, solid } = KINDS[kind];
    const k = scale * size;
    const m = this.city.frameAt(x, z, yaw, KERB).clone().scale(new THREE.Vector3(k, k, k));
    this.places.get(kind).push({ x, z, m });
    if (solid) this.city._addBox(x, z, solid[0] * size, solid[1] * size, KERB + solid[2] * size, yaw);
  }

  _scatter() {
    const { plan, look } = this.city;
    const rng = new Rng(`props:${this.city.site.name}`);
    const green = look.trees >= 0.5;
    const along = { pots: green ? 7 : 3, cafe: 4, board: 2, box: 2, trash: 2.4, can: 2, none: 5 };

    for (const t of plan.trees) this.put('grate', t.x, t.z, 0);
    for (const b of plan.benches) this.put('bench', b.x, b.z, b.yaw);

    // Against the buildings, on every side that faces a pavement.
    for (const block of plan.blocks) {
      for (const h of plan.buildings) {
        if (h.x < block.x0 || h.x > block.x1 || h.z < block.z0 || h.z > block.z1) continue;
        for (let side = 0; side < 4; side++) {
          const yaw = (side * Math.PI) / 2; // the wall's outward normal: south, east, north, west
          const nx = Math.round(Math.sin(yaw));
          const nz = Math.round(Math.cos(yaw));
          const half = (nx ? h.w : h.d) / 2;
          const L = nx ? h.d : h.w;
          const gap = nx ? (nx > 0 ? block.x1 - h.x : h.x - block.x0) - half : (nz > 0 ? block.z1 - h.z : h.z - block.z0) - half;
          if (gap < 4 || gap > SIDEWALK + 2) continue;
          const at = (u, out) => [h.x + nx * (half + out) + nz * u, h.z + nz * (half + out) - nx * u];
          const n = Math.floor(L / 6);
          for (let i = 0; i < n; i++) {
            const u = ((i + rng.range(0.3, 0.7)) / n - 0.5) * (L - 3);
            const what = pickWeighted(along, rng);
            if (what === 'pots') {
              const kind = rng.pick(green ? ['palm', 'fern', 'aloe'] : ['aloe', 'aloe', 'fern']);
              for (const s of rng.chance(0.6) ? [-1.15, 1.15] : [0]) this.put(kind, ...at(u + s, 0.5), rng.range(0, 6.28), rng.range(0.85, 1.15));
            } else if (what === 'cafe') {
              for (let k = 0; k < rng.int(1, 3); k++) if (Math.abs(u + k * 2.1) < L / 2 - 1) this.put('cafe', ...at(u + k * 2.1, 1.05), yaw + rng.range(-0.15, 0.15) + Math.PI / 2);
              if (rng.chance(0.5)) this.put('board', ...at(u - 1.7, 1.3), yaw + rng.range(-0.3, 0.3));
            } else if (what === 'board') this.put('board', ...at(u, 1.1), yaw + rng.range(-0.3, 0.3));
            else if (what === 'box') this.put('box', ...at(u, 0.35), yaw);
            else if (what === 'can') this.put('can', ...at(u, 0.45), yaw + (rng.chance(0.5) ? 0 : Math.PI));
            else if (what === 'trash') {
              for (let k = 0; k < rng.int(2, 4); k++) this.put('trashbag', ...at(u + k * 0.52, 0.42 + rng.range(0, 0.25)), rng.range(0, 6.28), rng.range(0.85, 1.25));
              if (rng.chance(0.7)) this.put('carton', ...at(u - 0.6, 0.5), rng.range(0, 6.28), rng.range(0.9, 1.3));
            }
          }
        }
      }
    }
    // Hydrants on the kerb.
    for (const s of plan.streets) {
      const side = rng.chance(0.5) ? 1 : -1;
      const p = s.from + (s.to - s.from) * rng.range(0.25, 0.75);
      const o = s.at + side * (s.width / 2 + 0.6);
      const [x, z] = s.alongX ? [p, o] : [o, p];
      if (!plan.lamps.some((l) => Math.hypot(l.x - x, l.z - z) < 1.2) && !plan.trees.some((t) => Math.hypot(t.x - x, t.z - z) < 1.2)) this.put('hydrant', x, z, s.alongX ? (side > 0 ? Math.PI : 0) : side * -Math.PI / 2);
    }
  }

  _build() {
    for (const [kind, places] of this.places) {
      for (const part of models.get(kind) ?? []) {
        const material = part.material.clone();
        material.userData = { live: true, shine: true };
        material.envMapIntensity = 0.15;
        if (material.transparent || material.alphaTest > 0) Object.assign(material, { transparent: false, alphaTest: 0.4, alphaToCoverage: true, side: THREE.DoubleSide });
        applyAtmosphericHaze(material, this.city.planet.hazeUniforms);
        const mesh = new THREE.InstancedMesh(part.geometry, material, Math.min(places.length, part.far ? 160 : 24));
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        mesh.count = 0;
        this.city.group.add(mesh);
        this.pools.push({ places, mesh, far: part.far });
      }
    }
    this._at.x = 1e9;
  }

  /** @param {{ x: number, z: number, h: number }} eye on the city's plan */
  update(eye) {
    if (Math.hypot(eye.x - this._at.x, eye.z - this._at.z) < 2.5) return;
    this._at = { x: eye.x, z: eye.z };
    for (const { places, mesh, far } of this.pools) {
      const from = far ? this.close ** 2 : 0;
      const to = far ? this.reach ** 2 : this.close ** 2;
      let n = 0;
      for (const p of places) {
        if (n >= mesh.instanceMatrix.count) break;
        const d = (p.x - eye.x) ** 2 + (p.z - eye.z) ** 2;
        if (d >= from && d < to) mesh.setMatrixAt(n++, p.m);
      }
      mesh.count = n;
      mesh.visible = n > 0;
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  dispose() {
    this.gone = true;
    for (const { mesh } of this.pools) {
      mesh.material.dispose();
      mesh.dispose();
      mesh.removeFromParent(); // the scans themselves are kept for the next city
    }
  }
}
