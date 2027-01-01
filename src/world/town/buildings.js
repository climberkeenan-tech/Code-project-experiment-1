import * as THREE from 'three';
import { at, chamfered, circle, grow } from './TownKit.js';

/**
 * The buildings of a colony. Each draws itself into a TownKit around the
 * origin with its door facing +Z, and returns what can't be walked through:
 * { r } for round footprints or { hx, hz } for rectangular ones, plus height.
 */

const V = (x, y, z) => new THREE.Vector3(x, y, z);

/** Cross-section of a habitat: a flattened eight-sided tunnel. */
const HAB = [[3.2, 0.2], [3.6, 1.5], [2.7, 3.2], [1.4, 3.8], [-1.4, 3.8], [-2.7, 3.2], [-3.6, 1.5], [-3.2, 0.2]];

export function hab(kit, rng, { bays = 4 } = {}) {
  const bay = 2.9;
  const L = bays * bay;
  const z0 = -L / 2;
  const face = -z0 + 0.36; // end walls stand just proud of the end ribs
  kit.sweep('hull', HAB, -face, face);
  const painted = rng.int(0, bays - 1);
  for (let i = 0; i <= bays; i++) {
    const z = z0 + i * bay;
    const end = i === 0 || i === bays;
    kit.sweep('dark', grow(HAB, end ? 1.06 : 1.035, 0, 1.8), z - (end ? 0.3 : 0.14), z + (end ? 0.3 : 0.14));
    if (i < bays && i === painted) kit.sweep('accent', grow(HAB, 1.01, 0, 1.8), z + 0.55, z + bay - 0.55);
  }
  kit.box('dark', 6.2, 0.5, L - 0.5, 0, 0.1, 0);
  for (let i = 0; i < bays; i++) {
    const z = z0 + (i + 0.5) * bay;
    for (const s of [1, -1]) {
      if (i !== painted && rng.chance(0.75)) kit.window(1.5, 0.85, s * 3.17, 2.35, z, (s * Math.PI) / 2, -0.487, rng.chance(0.55));
      else if (i !== painted) {
        kit.box('dark', 0.35, 1.0, 1.1, s * 3.45, 0.85, z); // service panel
        kit.tube('dark', 0.06, 1.6, s * 3.68, 0.1, z + 0.7, { sides: 8 });
      }
    }
  }
  kit.door(face);
  for (const s of [1, -1]) {
    kit.window(0.8, 0.8, s * 1.95, 1.95, face, 0, 0, true);
    kit.box('accent', 0.9, 0.12, 0.05, s * 1.95, 1.2, face);
    kit.window(1.5, 0.8, s * 1.05, 2.2, -face, Math.PI, 0, rng.chance(0.5));
  }
  kit.box('dark', 2.2, 0.5, 0.4, 0, 3.15, face); // awning light housing
  kit.box('glow', 1.8, 0.05, 0.25, 0, 2.89, face + 0.06);
  // Roof gear.
  for (const x of [-0.75, 0.75]) kit.tube('dark', 0.1, L - 1, x, 3.95, 0, { lying: true, sides: 8 });
  const vents = rng.int(1, 2);
  for (let i = 0; i < vents; i++) {
    const z = rng.range(z0 + 1.6, -z0 - 1.6);
    kit.raise('hull', chamfered(1.0, 1.7, 0.18), 3.75, 4.45, 0, z);
    kit.raise('dark', chamfered(0.8, 1.5, 0.14), 4.45, 4.52, 0, z);
  }
  if (rng.chance(0.6)) kit.dish(0.7, 1.0, 3.8, z0 + 1, rng.range(0, 6), 0.7);
  kit.tube('dark', 0.035, rng.range(1.8, 3.4), -1.1, 3.8, z0 + 0.8, { top: 0.012, sides: 6 });
  return { hx: 3.85, hz: L / 2 + 0.75, height: 4.2 };
}

export function block(kit, rng) {
  const lower = chamfered(9.4, 7.4, 1.0);
  const upper = chamfered(10.4, 6.4, 1.0);
  kit.raise('dark', grow(lower, 1.02), -0.3, 0.3);
  kit.raise('hull', lower, 0.3, 3.3);
  kit.raise('dark', grow(lower, 0.97), 3.3, 3.55);
  kit.raise('hull', upper, 3.55, 6.5, 0, -0.7);
  kit.raise('accent', grow(upper, 1.012), 6.0, 6.32, 0, -0.7);
  kit.raise('dark', grow(upper, 1.02), 6.5, 6.72, 0, -0.7);
  kit.door(3.72);
  for (const x of [-2.9, 2.9]) kit.window(1.8, 1.3, x, 1.9, 3.72, 0, 0, rng.chance(0.7));
  for (const x of [-3.15, -1.05, 1.05, 3.15]) kit.window(1.65, 1.5, x, 4.95, 2.52, 0, 0, rng.chance(0.55));
  for (const s of [-1, 1]) {
    for (const z of [-1.4, 1.2]) kit.window(1.5, 1.1, s * 4.72, 1.9, z, (s * Math.PI) / 2, 0, rng.chance(0.4));
    kit.window(2.6, 1.3, s * 5.22, 4.95, -0.7, (s * Math.PI) / 2, 0, rng.chance(0.5));
  }
  // Balcony over the door, and stairs up to it.
  kit.box('dark', 9.0, 0.16, 1.9, 0, 3.47, 3.45);
  kit.railing(-4.4, 4.3, 4.4, 4.3, 3.55);
  kit.railing(-4.4, 2.7, -4.4, 4.3, 3.55);
  kit.box('glow', 7.6, 0.06, 0.1, 0, 3.36, 4.2);
  for (let i = 0; i < 14; i++) kit.box('dark', 0.34, 0.07, 1.1, 4.6 + (13 - i) * 0.3, 0.22 + i * 0.25, 3.7);
  for (const z of [3.18, 4.22]) kit.beam('dark', V(8.7, 0.05, z), V(4.5, 3.5, z), 0.14);
  kit.beam('dark', V(8.7, 1.1, 4.22), V(4.5, 4.55, 4.22), 0.05);
  for (let i = 0; i < 4; i++) kit.beam('dark', V(8.6 - i * 1.35, 0.1 + i * 1.11, 4.22), V(8.6 - i * 1.35, 1.2 + i * 1.11, 4.22), 0.05);
  // Roof.
  kit.tube('hullTwo', 0.8, 1.5, -3.2, 6.7, -1.2, { sides: 20 });
  kit.tube('dark', 0.84, 0.12, -3.2, 7.3, -1.2, { sides: 20 });
  kit.raise('hull', chamfered(2.4, 1.6, 0.25), 6.7, 7.5, 0.6, -1.6);
  kit.box('dark', 1.8, 0.5, 0.06, 0.6, 7.1, -0.78);
  kit.dish(1.15, 3.4, 6.7, -1.0, rng.range(-1, 1), 0.6);
  return { hx: 5.2, hz: 4.3, height: 7 };
}

/** Glasshouse. `plant(x, y, z, size)` puts something green inside. */
export function dome(kit, rng, { plant } = {}) {
  const R = 6.6;
  const SEG = 16;
  const ROWS = 5;
  kit.raise('dark', circle(R + 0.25, 32), -0.4, 0.25);
  kit.raise('hull', circle(R + 0.08, 32), 0.25, 1.0);
  kit.raise('dark', circle(R + 0.18, 32), 1.0, 1.14);
  const row = (k) => Array.from({ length: SEG }, (_, i) => {
    const el = (k / ROWS) * (Math.PI / 2);
    const az = ((i + (k % 2) / 2) / SEG) * Math.PI * 2;
    return V(Math.cos(az) * Math.cos(el) * R, 1.1 + Math.sin(el) * R * 0.86, Math.sin(az) * Math.cos(el) * R);
  });
  const glass = [];
  const pane = (a, b, c) => glass.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  const top = V(0, 1.1 + R * 0.86, 0);
  for (let k = 0; k < ROWS; k++) {
    const a = row(k);
    const b = k + 1 < ROWS ? row(k + 1) : null;
    for (let i = 0; i < SEG; i++) {
      const j = (i + 1) % SEG;
      if (k) kit.beam('hullTwo', a[i], a[j], 0.1);
      if (!b) {
        kit.beam('hullTwo', a[i], top, 0.1);
        pane(a[i], top, a[j]);
        continue;
      }
      // Rows are offset by half a step, alternately forwards and back.
      const [l, r] = k % 2 ? [b[i], b[j]] : [b[(i + SEG - 1) % SEG], b[i]];
      kit.beam('hullTwo', a[i], l, 0.1);
      kit.beam('hullTwo', a[i], r, 0.1);
      pane(a[i], l, r);
      pane(a[i], r, a[j]);
    }
  }
  kit.tube('dark', 0.7, 0.3, 0, top.y - 0.12, 0, { sides: 12 });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(glass, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((glass.length / 3) * 2), 2));
  // Smooth outward normals: the panes read as one clear bubble.
  const n = glass.slice();
  for (let i = 0; i < n.length; i += 3) V(n[i], n[i + 1] - 1.1, n[i + 2]).normalize().toArray(n, i);
  g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
  kit.add('domeGlass', g, undefined, { uv: true });
  // Vestibule.
  kit.raise('hull', chamfered(3.0, 2.6, 0.3), 0, 2.95, 0, R + 0.5);
  kit.raise('dark', grow(chamfered(3.0, 2.6, 0.3), 1.05), 2.95, 3.12, 0, R + 0.5);
  kit.door(R + 1.8);
  // Planting beds under grow lights.
  kit.raise('soil', circle(R - 0.1, 24), 0, 0.3);
  for (const x of [-3.5, 0, 3.5]) {
    const d = x ? 7.2 : 9.4;
    kit.box('hullTwo', 1.9, 0.75, d, x, 0.45, -0.6);
    kit.box('soil', 1.7, 0.06, d - 0.2, x, 0.84, -0.6);
    kit.box('growLight', 0.12, 0.06, d - 1.6, x, 3.7, -0.6);
    for (let z = -d / 2 + 0.7; z < d / 2 - 0.5; z += 1.05) plant?.(x + rng.range(-0.25, 0.25), 0.8, z - 0.6, rng.range(0.9, 1.6));
  }
  return { r: R + 0.4, height: 7, also: { x: 0, z: R + 0.8, hx: 1.5, hz: 1.4 } };
}

export function stall(kit, rng) {
  for (const x of [-2.3, 2.3]) for (const z of [-1.5, 1.5]) kit.tube('dark', 0.06, z > 0 ? 2.5 : 2.9, x, 0, z, { sides: 8 });
  // Canopy: cloth sagging between its rails, with a hanging front edge.
  const cols = 10;
  const rows = 6;
  const v = [];
  const P = (i, j) => {
    const x = (i / cols - 0.5) * 5.2;
    const t = j / rows;
    const sag = Math.sin(t * Math.PI) * 0.22 * (1 + 0.25 * Math.sin(i * 2.1));
    return j > rows ? [x, 2.5 - 0.32 - 0.05 * (i % 2), 1.78] : [x, 2.95 - t * 0.45 - sag, -1.7 + t * 3.45];
  };
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j <= rows; j++) {
      const [a, b, c, d] = [P(i, j), P(i, j + 1), P(i + 1, j + 1), P(i + 1, j)];
      v.push(...a, ...b, ...c, ...a, ...c, ...d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.computeVertexNormals();
  kit.add('cloth', g);
  kit.raise('hull', chamfered(4.2, 0.8, 0.12), 0, 0.92, 0, 1.0);
  kit.raise('dark', chamfered(4.4, 1.0, 0.12), 0.92, 1.0, 0, 1.0);
  kit.box('accent', 3.4, 0.4, 0.04, 0, 0.5, 1.42);
  for (const y of [0.5, 1.05, 1.6]) kit.box('dark', 4.0, 0.05, 0.5, 0, y, -1.5);
  for (const y of [0.55, 1.1, 1.65]) {
    for (let x = -1.8; x < 1.8; x += rng.range(0.4, 0.75)) {
      const h = rng.range(0.15, 0.38);
      kit.box(rng.pick(['hullTwo', 'accent', 'dark', 'hullTwo']), rng.range(0.2, 0.36), h, 0.3, x, y + h / 2, -1.5);
    }
  }
  kit.box('glow', 3.8, 0.05, 0.05, 0, 2.38, 1.4);
  return { z: 1.0, hx: 2.3, hz: 0.6, height: 1.1 };
}

/** Lattice mast with dishes and a beacon on top. */
export function mast(kit, rng) {
  const H = 24;
  const half = (y) => 1.5 - (y / H) * 1.15;
  const corner = (i, y) => V([1, 1, -1, -1][i] * half(y), y, [1, -1, -1, 1][i] * half(y));
  kit.raise('pad', chamfered(5, 5, 0.6), -0.4, 0.3);
  for (let i = 0; i < 4; i++) {
    kit.beam('hullTwo', corner(i, 0.2), corner(i, H), 0.16);
    for (let y = 0.3, k = 0; y < H - 1; k++) {
      const step = Math.max(1.3, half(y) * 1.9);
      const next = Math.min(H, y + step);
      kit.beam('hullTwo', corner(i, y), corner((i + 1) % 4, next), 0.06);
      kit.beam('hullTwo', corner((i + 1) % 4, y), corner(i, next), 0.06);
      kit.beam('hullTwo', corner(i, next), corner((i + 1) % 4, next), 0.06);
      y = next;
    }
  }
  kit.box('dark', 1.4, 0.15, 1.4, 0, H, 0);
  kit.tube('dark', 0.05, 5, 0, H, 0, { top: 0.015, sides: 6 });
  kit.add('beacon', new THREE.SphereGeometry(0.22, 10, 8), at(0, H + 5, 0));
  kit.add('beacon', new THREE.SphereGeometry(0.14, 10, 8), at(half(13) + 0.1, 13, half(13) + 0.1));
  kit.dish(1.5, 0.9, 15, 0.9, rng.range(0, 1.5), 0.35);
  kit.dish(1.1, -0.9, 18.5, -0.6, rng.range(2.5, 4), 0.2);
  kit.box('hull', 1.6, 2.0, 1.2, 2.9, 1.2, 0);
  return { hx: 1.9, hz: 1.9, height: 24 };
}

export function solar(kit) {
  kit.tube('dark', 0.11, 1.9, 0, 0, 0, { sides: 8 });
  const m = at(0, 2.0, 0, 0, 0.62);
  kit.add('dark', new THREE.BoxGeometry(5.3, 0.1, 2.9), m.clone());
  const g = new THREE.PlaneGeometry(5.1, 2.7, 1, 1).rotateX(-Math.PI / 2).translate(0, 0.06, 0);
  kit.add('solar', g, m.clone(), { uv: true });
  kit.beam('dark', V(-2, 1.95, 0), V(2, 1.95, 0), 0.12);
  return { r: 0.35, height: 3 };
}

/** Pair of pressure tanks with pipework. */
export function tanks(kit, rng) {
  for (const x of [-1.9, 1.9]) {
    kit.tube('hullTwo', 1.25, 5.4, x, 2.0, 0, { lying: true, sides: 28 });
    for (const s of [-1, 1]) {
      kit.add('hullTwo', new THREE.SphereGeometry(1.25, 28, 14, 0, Math.PI).scale(1, 1, 0.55), at(x, 2.0, s * 2.7, s > 0 ? 0 : Math.PI));
      kit.box('dark', 2.3, 1.1, 0.35, x, 0.55, s * 1.8);
      kit.tube('dark', 1.28, 0.12, x, 2.0, s * 1.8, { lying: true, sides: 28 });
    }
    kit.tube('accent', 1.265, 0.5, x, 2.0, 0, { lying: true, sides: 28 });
    kit.tube('dark', 0.09, 0.5, x, 3.2, rng.range(-1, 1), { sides: 8 });
  }
  kit.beam('dark', V(-1.9, 3.5, 0.4), V(1.9, 3.5, 0.4), 0.14);
  kit.beam('dark', V(0, 3.5, 0.4), V(0, 0.2, 0.4), 0.14);
  kit.box('hull', 0.9, 1.3, 0.6, 0, 0.65, 2.3);
  return { hx: 3.3, hz: 3.5, height: 3.6 };
}

export function container(kit, rng, y = 0) {
  const color = new THREE.Color().setHSL(...rng.pick([[0.58, 0.45, 0.32], [0.05, 0.6, 0.35], [0.11, 0.55, 0.42], [0.35, 0.2, 0.3], [0, 0, 0.62]]));
  kit.add('container', new THREE.BoxGeometry(6.06, 2.5, 2.44), at(0, y + 1.3, 0), { color });
  for (const x of [-3, 3]) for (const z of [-1.2, 1.2]) kit.box('dark', 0.16, 2.6, 0.16, x, y + 1.3, z);
  for (const e of [0.05, 2.55]) for (const z of [-1.2, 1.2]) kit.box('dark', 6.1, 0.12, 0.12, 0, y + e, z);
  for (const z of [-0.35, 0.35]) kit.tube('dark', 0.03, 2.2, 3.1, y + 0.2, z, { sides: 6 });
  return { hx: 3.1, hz: 1.3, height: y + 2.6 };
}

export function lamp(kit) {
  kit.tube('dark', 0.16, 0.5, 0, 0, 0, { sides: 10 });
  kit.tube('hullTwo', 0.075, 4.6, 0, 0.4, 0, { top: 0.055, sides: 10 });
  kit.beam('hullTwo', V(0, 4.95, 0), V(0, 5.15, 1.2), 0.08);
  kit.box('dark', 0.34, 0.1, 0.95, 0, 5.14, 1.35);
  kit.box('glow', 0.24, 0.03, 0.8, 0, 5.08, 1.35);
  return { r: 0.2, height: 5 };
}

/** Landing pad with painted rings and edge lights. */
export function landingPad(kit) {
  const R = 11;
  kit.raise('pad', circle(R, 40), -0.7, 0.1);
  kit.raise('dark', circle(R + 0.25, 40), -0.7, 0.02);
  const flat = (g, y) => g.rotateX(-Math.PI / 2).translate(0, y, 0);
  kit.add('stripe', flat(new THREE.RingGeometry(8.4, 8.9, 48), 0.13));
  kit.add('stripe', flat(new THREE.RingGeometry(3.2, 3.5, 40), 0.13));
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const g = flat(new THREE.PlaneGeometry(0.4, 3.6).translate(0, 5.9, 0), 0.13);
    kit.add('stripe', g.rotateY(a));
  }
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    kit.box('glow', 0.3, 0.1, 0.16, Math.cos(a) * (R - 0.35), 0.14, Math.sin(a) * (R - 0.35), -a + Math.PI / 2);
  }
  return null;
}

/** Town sign on two posts, lettering facing +Z. */
export function sign(kit) {
  for (const x of [-2.9, 2.9]) kit.tube('dark', 0.1, 3.5, x, 0, 0, { sides: 8 });
  kit.box('dark', 6.3, 1.7, 0.16, 0, 2.75, 0);
  kit.add('sign', new THREE.PlaneGeometry(6.0, 1.5).translate(0, 2.75, 0.1), undefined, { uv: true });
  kit.box('glow', 6.0, 0.06, 0.12, 0, 3.66, 0.12);
  return { hx: 3.1, hz: 0.25, height: 3.6 };
}
