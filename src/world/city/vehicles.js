import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { loadRetry } from '../../core/loadRetry.js';
import { applyAtmosphericHaze } from '../hazeShader.js';
import { SKY_MIRROR } from './cityLight.js';
import { Sheet } from './Sheet.js';

/**
 * Hover vehicles: how each drives, and its shape. Cars and the bike are
 * sculpted models (tools/car); vans, buses and lorries are skins stretched over
 * cross-sections here. Noses point towards +z, the ground is at y = 0.
 */

/** speed m/s, pull m/s², grip 1/s, mass relative to a saloon, weight: how common. */
export const VEHICLES = {
  falcon: { name: 'Kestrel Falcon', size: [2.0, 1.16, 4.6], speed: 62, pull: 21, grip: 3.4, mass: 0.9, weight: 2, paints: [0xc01818, 0xf2b705, 0x1452c8, 0xeeeeee, 0x101114, 0xe8590c, 0x0aa06e] },
  vesta: { name: 'Halden Vesta', size: [1.94, 1.45, 4.9], speed: 46, pull: 13, grip: 3.0, mass: 1, weight: 6, paints: [0xd9dadb, 0x23262a, 0x8c9299, 0x27466b, 0x7a1f1f, 0x4a5b46, 0xb8a888] },
  ridge: { name: 'Halden Ridge', size: [2.1, 1.8, 5.0], speed: 42, pull: 12, grip: 2.7, mass: 1.35, weight: 4, paints: [0x1c1f23, 0xe6e4de, 0x49525b, 0x6b3a22, 0x2f4a3a, 0x9aa3a8] },
  porter: { name: 'Porter Van', size: [2.2, 2.35, 5.6], speed: 36, pull: 9, grip: 2.4, mass: 1.8, weight: 2, paints: [0xf0efea, 0xd8a21a, 0x2f6db0, 0xb5391f] },
  taxi: { name: 'City Cab', size: [1.94, 1.6, 4.9], speed: 46, pull: 13, grip: 3.0, mass: 1, weight: 3, paints: [0xf0a800] },
  loop: { name: 'Loop Bus', size: [2.6, 3.1, 11.4], speed: 27, pull: 6, grip: 1.8, mass: 5, weight: 1, paints: [0xb3262a, 0x1d7a6c, 0x2a56a8] },
  hauler: { name: 'Ox Hauler', size: [2.5, 3.3, 8.6], speed: 30, pull: 7, grip: 1.9, mass: 4, weight: 1, paints: [0xd05a1e, 0x2c5f8a, 0xe2e0da, 0x3b3f45] },
  patrol: { name: 'Patrol Interceptor', size: [1.96, 1.55, 4.9], speed: 58, pull: 18, grip: 3.3, mass: 1.15, weight: 0, paints: [0xf4f5f6] },
  wasp: { name: 'Wasp Hoverbike', size: [0.9, 1.15, 2.5], speed: 58, pull: 24, grip: 3.9, mass: 0.35, weight: 0, open: true, paints: [0xe8590c, 0x10c0b0, 0xd8d8d8] },
};

const SKIN = {
  paint: { color: [1, 1, 1], surf: [0.2, 0, 0], mark: 1 },
  glass: { color: [0.012, 0.014, 0.017], surf: [0.03, 0, 0], mark: 0 },
  dark: { color: [0.022, 0.023, 0.026], surf: [0.5, 0.2, 0], mark: 0 },
  black: { color: [0.006, 0.006, 0.007], surf: [0.8, 0, 0], mark: 0 },
  metal: { color: [0.55, 0.56, 0.58], surf: [0.28, 0.9, 0], mark: 0 },
  white: { color: [0.72, 0.72, 0.71], surf: [0.25, 0, 0], mark: 0 },
  navy: { color: [0.012, 0.022, 0.07], surf: [0.2, 0, 0], mark: 0 },
  head: { color: [1, 0.95, 0.85], surf: [0.3, 0, 7], mark: 0 },
  tail: { color: [1, 0.035, 0.02], surf: [0.3, 0, 2.2], mark: 4 },
  glow: { color: [0.16, 0.6, 1], surf: [0.3, 0, 4], mark: 0 },
  amber: { color: [1, 0.5, 0.08], surf: [0.3, 0, 3], mark: 0 },
  red: { color: [1, 0.03, 0.03], surf: [0.3, 0, 9], mark: 2 },
  blue: { color: [0.05, 0.16, 1], surf: [0.3, 0, 12], mark: 3 },
};

/** Value of a list of [position, value] pairs at p, eased between them. */
function along(list, p) {
  if (p <= list[0][0]) return list[0][1];
  for (let i = 1; i < list.length; i++) {
    if (p > list[i][0]) continue;
    const t = (p - list[i - 1][0]) / (list[i][0] - list[i - 1][0]);
    return list[i - 1][1] + (list[i][1] - list[i - 1][1]) * t * t * (3 - 2 * t);
  }
  return list.at(-1)[1];
}

class Shape {
  constructor() { this.sheet = new Sheet({ color: 3, aSurf: 3, aMark: 1 }); }

  skin(name) {
    const s = SKIN[name];
    this.sheet.set('color', ...s.color).set('aSurf', ...s.surf).set('aMark', s.mark);
    return this.sheet;
  }

  /**
   * Skin over cross-sections.
   * @param {number[]} zs where the sections stand, back to front
   * @param {(z: number) => number[][]} section half outline [x, y] from the
   *   middle of the underside round to the middle of the top
   * @param {(z: number, k: number, n: number) => string} wear what covers the strip k at z
   */
  hull(zs, section, wear) {
    const rows = zs.map((z) => {
      const half = section(z);
      const full = half.map(([x, y]) => [x, y, z]);
      for (let i = half.length - 2; i > 0; i--) full.push([-half[i][0], half[i][1], z]);
      return full;
    });
    const n = rows[0].length;
    const m = rows.length;
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const normal = (r, i) => {
      const p = rows[r][(i + 1) % n];
      const q = rows[r][(i + n - 1) % n];
      const f = rows[Math.min(m - 1, r + 1)][i];
      const g = rows[Math.max(0, r - 1)][i];
      a.set(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
      b.set(f[0] - g[0], f[1] - g[1], f[2] - g[2]);
      return a.cross(b).normalize().toArray();
    };
    const half = section(0).length;
    const { sheet } = this;
    for (let r = 0; r + 1 < m; r++) {
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const k = i < half - 1 ? i : n - 1 - i;
        this.skin(wear((zs[r] + zs[r + 1]) / 2, k, half - 1));
        const corner = (row, col) => sheet.vertex(...rows[row][col], ...normal(row, col));
        const v = corner(r, i);
        corner(r, j);
        corner(r + 1, j);
        corner(r + 1, i);
        sheet.index.push(v, v + 1, v + 2, v, v + 2, v + 3);
      }
    }
    for (const [row, dir] of [[0, -1], [m - 1, 1]]) {
      this.skin(wear(zs[row] + dir * 9, 0, half - 1));
      const mid = rows[row].reduce((s, p) => s + p[1], 0) / n;
      const c = sheet.vertex(0, mid, zs[row], 0, 0, dir);
      for (let i = 0; i < n; i++) sheet.vertex(...rows[row][i], 0, 0, dir);
      for (let i = 0; i < n; i++) {
        const p = c + 1 + i;
        const q = c + 1 + ((i + 1) % n);
        if (dir > 0) sheet.index.push(c, p, q); else sheet.index.push(c, q, p);
      }
    }
  }

  box(name, w, h, d, x, y, z, yaw = 0) { this.skin(name).box(w, h, d, x, y, z, yaw, ''); }

  /** A lift ring: dark casing with light underneath. */
  lifter(x, y, z, r, tall = 0.16) {
    this.skin('dark').tube(r * 0.94, r, tall, x, y, z, 14);
    this.skin('metal').tube(r * 1.03, r * 1.03, 0.035, x, y + tall * 0.55, z, 14, false);
    const s = this.skin('glow');
    const base = s.vertex(x, y - 0.005, z, 0, -1, 0);
    for (let i = 0; i < 14; i++) { const a = (i / 14) * Math.PI * 2; s.vertex(x + Math.cos(a) * r * 0.86, y - 0.005, z - Math.sin(a) * r * 0.86, 0, -1, 0); }
    for (let i = 0; i < 14; i++) s.index.push(base, base + 1 + ((i + 1) % 14), base + 1 + i);
  }

  geometry() { return this.sheet.geometry(); }
}

const steps = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);

const BUILD = {
  /** What a cab and a patrol car carry on the roof. */
  taxi() {
    const s = new Shape();
    s.box('dark', 0.7, 0.05, 0.24, 0, 1.47, -0.5);
    s.box('amber', 0.62, 0.17, 0.18, 0, 1.52, -0.5);
    return s;
  },
  patrol() {
    const s = new Shape();
    s.box('dark', 1.2, 0.06, 0.28, 0, 1.47, -0.45);
    s.box('red', 0.5, 0.1, 0.2, -0.33, 1.53, -0.45);
    s.box('blue', 0.5, 0.1, 0.2, 0.33, 1.53, -0.45);
    s.box('head', 0.12, 0.08, 0.2, 0, 1.53, -0.45);
    s.box('dark', 1.24, 0.36, 0.08, 0, 0.3, 2.5);
    for (const x of [-0.4, 0.4]) s.box('dark', 0.08, 0.5, 0.1, x, 0.26, 2.52);
    return s;
  },
  porter: () => box({ length: 5.6, half: 1.1, high: 2.3, low: 0.38, nose: 1.15, window: (z, k) => (z > 1.0 && k >= 5 && k <= 6), lifters: [1.8, -1.8] }),
  loop: () => box({ length: 11.4, half: 1.3, high: 3.05, low: 0.42, nose: 0.5, window: (z, k) => k >= 5 && k <= 6 && (Math.abs((((z + 20) % 1.7) + 1.7) % 1.7 - 0.85) > 0.1 || z > 5), lifters: [4.2, 0, -4.2], sign: true }),
  hauler() {
    const s = new Shape();
    const cab = (z) => { const w = along([[1.9, 1.16], [3.6, 1.2], [4.3, 0.98]], z); const t = along([[1.9, 2.75], [3.2, 2.7], [3.75, 2.2], [4.1, 1.35], [4.3, 1.0]], z); const b = 0.5; const h = t - b; return [[0, b], [w * 0.9, b], [w, b + h * 0.08], [w, b + h * 0.5], [w * 0.97, b + h * 0.86], [w * 0.88, b + h * 0.97], [0, b + h]]; };
    s.hull([1.9, 2.0, 2.6, 3.0, 3.2, 3.4, 3.6, 3.75, 3.9, 4.05, 4.2, 4.3], cab, (z, k) => (k < 1 ? 'black' : z > 3.18 && z < 3.95 && k >= 4 ? 'glass' : z > 2.55 && z < 3.3 && k === 3 ? 'glass' : z > 4.15 && z < 5 && k === 2 ? 'head' : z > 10 ? 'dark' : 'paint'));
    // Chassis, tanks and steps.
    for (const x of [-0.42, 0.42]) s.box('dark', 0.16, 0.3, 6.6, x, 0.56, -0.95);
    for (const x of [-1, 1]) {
      s.skin('metal');
      s.box('metal', 0.42, 0.46, 1.25, x * 0.98, 0.42, 0.55);
      s.box('black', 0.44, 0.48, 0.05, x * 0.98, 0.41, 0.3);
      s.box('black', 0.44, 0.48, 0.05, x * 0.98, 0.41, 0.85);
      s.box('dark', 0.5, 0.05, 0.5, x * 0.98, 0.42, 1.62);
      // Mirrors and mud flaps.
      s.box('black', 0.06, 0.05, 0.34, x * 1.3, 2.34, 3.25);
      s.box('dark', 0.1, 0.52, 0.24, x * 1.42, 1.86, 3.38);
      s.box('black', 0.5, 0.42, 0.03, x * 0.95, 0.24, -3.72);
      s.box('black', 0.03, 0.34, 2.9, x * 1.2, 0.5, -1.55);
      s.box('tail', 0.3, 0.14, 0.05, x * 0.95, 0.72, -4.33);
      s.box('amber', 0.1, 0.07, 0.03, x * 1.14, 3.1, 1.62);
      for (const z of [1.1, -0.4, -1.9, -3.4]) s.box('amber', 0.02, 0.05, 0.12, x * 1.262, 0.84, z);
      for (const z of [3.1, -1.4, -3.2]) s.lifter(x * 0.9, 0.2, z, 0.42, 0.22);
    }
    // The load: a white box framed in aluminium, doors and bars at the back.
    const load = () => [[0, 0.9], [1.2, 0.9], [1.24, 0.95], [1.24, 3.2], [1.2, 3.25], [0, 3.27]];
    s.hull([-4.28, -4.1, -3, -1.5, 0, 1.42, 1.6], load, (z, k) => (z < -5 || z > 5 ? 'white' : k >= 3 || k < 2 ? 'metal' : z < -4.1 || z > 1.42 ? 'metal' : 'white'));
    for (const x of [-1.26, 1.26]) { s.box('metal', 0.03, 0.14, 5.9, x, 0.92, -1.34); s.box('metal', 0.03, 0.1, 5.9, x, 3.1, -1.34); s.box('paint', 0.022, 0.42, 5.5, x, 1.18, -1.34); }
    for (const x of [-0.95, -0.35, 0.35, 0.95]) s.box('metal', 0.045, 2.2, 0.05, x, 0.98, -4.31);
    s.box('dark', 0.03, 2.3, 0.03, 0, 0.94, -4.29);
    for (const x of [-0.65, 0.65]) s.box('metal', 0.5, 0.05, 0.06, x, 1.9, -4.32);
    s.box('black', 2.3, 0.12, 0.1, 0, 0.5, -4.3);
    // Wind deflector and cooling grille.
    s.hull([1.92, 2.0, 2.3, 2.6, 2.9, 3.15], (z) => { const t = along([[1.92, 3.2], [2.3, 3.16], [3.15, 2.72]], z); const w = along([[1.92, 1.1], [3.15, 0.86]], z); return [[0, 2.66], [w, 2.66], [w, t - 0.08], [w - 0.1, t], [0, t + 0.02]]; }, (z) => (z < -5 ? 'black' : 'paint'));
    for (let i = 0; i < 5; i++) s.box('black', 1.5, 0.05, 0.05, 0, 0.72 + i * 0.1, 4.28);
    s.box('dark', 2.2, 0.26, 0.16, 0, 0.42, 4.26);
    return s;
  },
};

/** Van or bus: one big body with windows let in. */
function box(o) {
  const s = new Shape();
  const L = o.length / 2;
  const top = [[-L, o.high - 0.12], [-L + 0.25, o.high], [L - o.nose - 0.35, o.high], [L - o.nose * 0.55, o.high * 0.84], [L - 0.14, o.low + (o.high - o.low) * 0.36], [L, o.low + (o.high - o.low) * 0.26]];
  if (o.sign) top.splice(3, 3, [L - 0.3, o.high * 0.97], [L, o.high * 0.9]);
  const sec = (z) => {
    const t = along(top, z);
    const b = o.low + Math.max(0, z - L + 0.5) * 0.2 + Math.max(0, -z - L + 0.5) * 0.3;
    const w = o.half * (1 - 0.1 * Math.max(0, (z - L + 0.5) / 0.5) ** 2 - 0.04 * Math.max(0, (-z - L + 0.3) / 0.3) ** 2);
    const h = t - b;
    return [[0, b], [w * 0.88, b], [w * 0.97, b + h * 0.04], [w, b + h * 0.14], [w, b + h * 0.36], [w * 0.995, b + h * 0.46], [w * 0.975, b + h * 0.68], [w * 0.945, b + h * 0.86], [w * 0.86, b + h * 0.965], [w * 0.7, b + h], [0, b + h * 1.01]];
  };
  const zs = [-L, -L + 0.05, -L + 0.25, ...steps(-L + 0.5, L - o.nose - 0.4, Math.round(o.length / 0.42)), ...steps(L - o.nose - 0.25, L - 0.16, 6), L - 0.06, L];
  const shield = (z) => (o.sign ? z > L - 0.4 : z > L - o.nose - 0.35 && z < L - 0.3);
  s.hull(zs, sec, (z, k) => {
    if (z > L + 1) return o.sign ? 'glass' : 'dark';
    if (z < -L - 1) return 'paint';
    if (k < 2) return 'black';
    if (k === 2) return 'dark';
    if (z > L - 0.16 && k === 3) return 'head';
    if (z < -L + 0.1 && (k === 4 || k === 5)) return 'tail';
    if (shield(z) && k >= (o.sign ? 4 : 7)) return 'glass';
    return o.window(z, k) ? 'glass' : 'paint';
  });
  if (o.sign) { s.box('amber', o.half * 1.3, 0.3, 0.06, 0, o.high - 0.42, L + 0.01); s.box('dark', o.half * 1.5, 0.22, o.length * 0.6, 0, o.high, -0.6); for (const x of [-1, 1]) s.box('head', 0.4, 0.14, 0.06, x * 0.8, 0.85, L + 0.01); }
  for (const x of [-1, 1]) for (const z of o.lifters) s.lifter(x * o.half * 0.74, o.low - 0.16, z, 0.36, 0.2);
  return s;
}

/** Bodies sculpted by tools/car, and the kinds that wear them. */
const SCULPTED = { falcon: 'falcon', vesta: 'vesta', taxi: 'vesta', patrol: 'vesta', ridge: 'ridge', wasp: 'wasp' };
const LIVERY = { taxi: 0x14161a, patrol: 0x0c1a3c };

const bodies = new Map();
const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);

/** Load the sculpted bodies; resolves when all have arrived or failed. */
export const loadVehicles = () => Promise.all([...new Set(Object.values(SCULPTED))].map((name) => {
  if (!bodies.has(name)) {
    bodies.set(name, loadRetry(() => loader.loadAsync(`models-glb/cars/${name}.glb`)).then((gltf) => {
      const [near, far] = ['near', 'far'].map((n) => gltf.scene.getObjectByName(n));
      near.updateWorldMatrix(true, false);
      const size = near.matrixWorld.clone().premultiply(new THREE.Matrix4().makeScale(0.01, 0.01, 0.01));
      const plain = (attr, fix) => { const a = new Float32Array(attr.count * attr.itemSize); for (let i = 0; i < a.length; i++) a[i] = attr.getComponent(Math.floor(i / attr.itemSize), i % attr.itemSize); const out = new THREE.BufferAttribute(a, attr.itemSize); return fix ? fix(out) : out; };
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', plain(near.geometry.attributes.position, (a) => a.applyMatrix4(size)));
      g.setAttribute('normal', plain(near.geometry.attributes.normal));
      g.setAttribute('uv', plain(near.geometry.attributes.uv));
      const ready = { geometry: g, near: near.geometry.index, far: far.geometry.index, source: near.material };
      bodies.set(name, ready);
      return ready;
    }).catch((err) => { console.warn(`[city] car ${name} failed to load`, err); bodies.set(name, null); return null; }));
  }
  return bodies.get(name);
}));

/** Time for flashing lights, shared by all vehicles. */
export const vehicleClock = { value: 0 };

const DUST = /* glsl */ `
  {
    vec2 q = vBody.zx * vec2(3.0, 5.0) + vTint.xy * 40.0;
    float speck = sin(q.x + sin(q.y * 1.7)) * sin(q.y * 1.3 + vBody.y * 9.0) * 0.5 + 0.5;
    road = smoothstep(0.85, 0.15, vBody.y + 0.12 * speck) * (0.25 + 0.45 * fract(vTint.g * 91.7 + vTint.b * 37.1));
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.13, 0.115, 0.095), road * 0.55);
  }
`;

/**
 * Paint, glass and lights. Every mesh is instanced; `aTint` is the paint
 * colour, and its w how hard the vehicle brakes (+2: siren on).
 * @param {object} haze
 * @param {{ value: number }} night
 * @param {THREE.Material|null} source a sculpted body's own pictures, or null for vertex colours
 * @param {number} [livery] colour of the doors
 */
function vehicleMaterial(haze, night, source, livery) {
  const m = source ? source.clone() : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1 });
  m.envMapIntensity = 0.25;
  m.userData = { townOffset: 0.5, live: true };
  applyAtmosphericHaze(m, haze);
  const base = m.onBeforeCompile;
  const own = { uNight: night, uClock: vehicleClock, uLivery: { value: new THREE.Color(livery ?? 0xffffff) }, uLiveryOn: { value: livery === undefined ? 0 : 1 } };
  m.onBeforeCompile = (shader, renderer) => {
    base(shader, renderer);
    Object.assign(shader.uniforms, own);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec4 aTint;\nuniform float uClock;\nvarying vec4 vTint;\nvarying vec3 vBody;\n${source ? '' : 'attribute vec3 aSurf;\nattribute float aMark;\nvarying vec3 vSurf;'}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vTint = aTint;
        vBody = position;
        ${source ? '' : `vSurf = aSurf;
        float siren = step(1.5, aTint.w);
        if (aMark > 0.5 && aMark < 1.5) vColor.rgb = aTint.rgb;
        else if (aMark > 3.5) vSurf.z *= 1.0 + 2.6 * (aTint.w - siren * 2.0);
        else if (aMark > 1.5) {
          float beat = fract(uClock * 2.2 + (aMark > 2.5 ? 0.5 : 0.0));
          vSurf.z *= siren * step(beat, 0.5) * step(0.3, fract(beat * 6.0)) + 0.03;
        }`}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <clipping_planes_pars_fragment>', `#include <clipping_planes_pars_fragment>\nvarying vec4 vTint;\nvarying vec3 vBody;\nfloat road; // dust thrown up from the road, 0..1\nuniform float uNight, uLiveryOn;\nuniform vec3 uLivery;\n${source ? 'vec3 carMask;' : 'varying vec3 vSurf;'}\n${SKY_MIRROR}`)
      .replace('#include <opaque_fragment>', `
        {
          vec3 above = normalize(vHazeWorldPos - uPlanetCenter);
          vec3 v = normalize(vHazeWorldPos - cameraPosition);
          vec3 n = inverseTransformDirection(normal, viewMatrix);
          vec3 r = reflect(v, n);
          float g = 1.0 - roughnessFactor;
          vec3 f0 = mix(vec3(0.05), diffuseColor.rgb, metalnessFactor);
          float up = dot(r, above);
          // Under the skyline the paint mirrors streets, not sky.
          float open = smoothstep(-0.05, 0.45 * (1.0 - townSky(townHere, townHigh)) + 0.06, up);
          vec3 sky = mix(uHazeAway * uHazeLow * 0.2 + townGlow(townHere, 0.0) * 0.25, skyMirror(r, above), open);
          ${source ? 'sky *= mix(0.35, 1.0, texelRoughness.r);' : ''}
          float face = clamp(-dot(v, n), 0.0, 1.0);
          // Edges too fine for a pixel would sparkle.
          float fine = clamp(roughnessFactor + length(fwidth(n)) * 0.7, 0.0, 1.0);
          vec3 shine = sky * (f0 + (1.0 - f0) * pow(1.0 - face, 5.0)) * g * g * 1.25;
          if (mirrored > 0.0) {
            // The real street, in the paint and again in the lacquer over it.
            vec3 seen = mirrorAt(vHazeWorldPos, r, fine) * mirrorShare(face, fine, f0);
            float coat = roughnessFactor < 0.55 ? 0.04 + 0.96 * pow(1.0 - face, 5.0) : 0.0;
            seen += mirrorAt(vHazeWorldPos, r, 0.04 + length(fwidth(n)) * 0.4) * coat;
            ${source ? 'seen *= mix(0.3, 1.0, texelRoughness.r);' : ''}
            shine = mix(shine, seen, mirrored);
          }
          outgoingLight += shine;
        }
        #include <opaque_fragment>`);
    if (source) {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <map_fragment>', `#include <map_fragment>
          carMask = texture2D(emissiveMap, vEmissiveMapUv).rgb;
          diffuseColor.rgb = mix(diffuseColor.rgb, mix(vTint.rgb, uLivery, smoothstep(0.35, 0.65, carMask.g) * uLiveryOn) * (0.3 + 0.7 * texture2D(roughnessMap, vRoughnessMapUv).r), smoothstep(0.35, 0.65, carMask.r));
          ${DUST}`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.85, road * 0.8);')
        .replace('#include <emissivemap_fragment>', `{
          vec3 c = diffuseColor.rgb;
          float red = step(c.g, c.r * 0.5);
          float brake = vTint.w - 2.0 * step(1.5, vTint.w);
          totalEmissiveRadiance = c * smoothstep(0.3, 0.7, carMask.b) * mix(6.5, 2.4 + 6.0 * brake, red) * mix(mix(0.025, 0.13, red), 1.1, max(uNight, red * brake));
        }`);
    } else {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <color_fragment>', `diffuseColor.rgb = vColor * (vSurf.z > 0.0 ? 0.2 : 1.0);
          // Seams between body panels, every metre and a half.
          float seam = 1.0 - smoothstep(0.006, 0.012 + fwidth(vBody.z), abs(fract(vBody.z / 1.5) - 0.5) * 1.5);
          if (vSurf.z <= 0.0 && vSurf.x > 0.1) diffuseColor.rgb *= 1.0 - 0.6 * seam * (1.0 - smoothstep(0.02, 0.1, fwidth(vBody.z)));
          ${DUST}`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(max(vSurf.x, 0.05), 0.85, road * 0.8);')
        .replace('#include <normal_fragment_maps>', `
          if (vSurf.y < 0.1 && abs(vSurf.x - 0.25) < 0.01) { // ribbed sides of a load
            float rib = cos(vBody.z * 22.4) * (1.0 - smoothstep(0.05, 0.16, fwidth(vBody.z)));
            vec3 along = dFdx(-vViewPosition) * dFdx(vBody.z) + dFdy(-vViewPosition) * dFdy(vBody.z);
            normal = normalize(normal + along / max(length(along), 1e-9) * rib * 0.3);
          }`)
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurf.y;')
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = vColor * vSurf.z * (0.08 + 1.02 * uNight);');
    }
  };
  m.customProgramCacheKey = () => (source ? 'city-car' : 'city-vehicle');
  return m;
}

const coded = new Map();

/** All vehicles of one kind: up to `count`, each with a place and a paint. */
export class Fleet {
  /**
   * @param {string} kind
   * @param {number} count
   * @param {object} haze the planet's haze uniforms
   * @param {{ value: number }} night
   * @param {{ far?: boolean }} [o] draw the coarser triangles
   */
  constructor(kind, count, haze, night, { far = false } = {}) {
    this.kind = kind;
    this.group = new THREE.Group();
    this.matrix = new THREE.InstancedBufferAttribute(new Float32Array(count * 16), 16).setUsage(THREE.DynamicDrawUsage);
    this.tint = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.capacity = count;
    this.count = 0;
    const body = bodies.get(SCULPTED[kind]);
    if (body?.geometry) this._add(body.geometry, far ? body.far : body.near, vehicleMaterial(haze, night, body.source, LIVERY[kind]));
    if (BUILD[kind]) {
      if (!coded.has(kind)) coded.set(kind, BUILD[kind]().geometry());
      const g = coded.get(kind);
      this._add(g, g.index, vehicleMaterial(haze, night, null));
    }
  }

  _add(source, index, material) {
    const g = new THREE.BufferGeometry();
    for (const [name, attr] of Object.entries(source.attributes)) g.setAttribute(name, attr);
    g.setIndex(index);
    g.setAttribute('aTint', this.tint);
    const mesh = new THREE.InstancedMesh(g, material, 1);
    mesh.instanceMatrix = this.matrix;
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.count = 0;
    this.group.add(mesh);
  }

  clear() { this.count = 0; }

  /** @param {THREE.Matrix4} at @param {THREE.Color} paint @param {number} state brake 0..1, +2 with the siren on */
  put(at, paint, state = 0) {
    if (this.count >= this.capacity) return;
    at.toArray(this.matrix.array, this.count * 16);
    this.tint.array.set([paint.r, paint.g, paint.b, state], this.count * 4);
    this.count++;
  }

  commit() {
    for (const mesh of this.group.children) { mesh.count = this.count; mesh.visible = this.count > 0; }
    this.matrix.needsUpdate = true;
    this.tint.needsUpdate = true;
  }

  dispose() {
    this.group.removeFromParent();
    for (const mesh of this.group.children) mesh.material.dispose();
  }
}
