import { Rng } from '../../core/math/rng.js';

/**
 * Draws up a city on paper: streets, blocks, lots, what stands on each, and
 * where lamps, trees, cars and people go. Pure data, the same every time for
 * the same seed.
 *
 * City space: x and z along the ground in metres from the centre (following
 * the planet's curve, see CityFrame), y up. Roads lie at 0, pavements at KERB.
 */

export const CITY_GROUND = { edge: 430, level: 480, blend: 660, sink: 2.4 };
export const KERB = 0.16;
export const SIDEWALK = 4.6;
/** Ground floors are taller than the rest. */
export const SHOP_FLOOR = 4.8;

/** What each kind of world builds with. */
export const LOOKS = {
  terran: {
    walls: [0xd9d6cf, 0xc9c3b6, 0xe6e4df, 0xb9b2a6, 0x9fa4a8, 0xa8785e, 0xcbb79a], glass: [0.62, 0.78, 0.86], accent: 0x2f7fd6, neon: [0x39c6ff, 0xff5a8a, 0xffc24a, 0x6bffb0],
    peak: 205, trees: 1, types: { broadWide: 5, broadTall: 4 }, towers: { glass: 5, twist: 2, taper: 2, round: 2, twin: 1, deco: 1, blades: 3, hex: 1 }, lit: 0.55, wet: 0.7, clad: { brick: 4, stone: 4, concrete: 3, plaster: 2 }, paving: 0xb5b0a6,
  },
  ocean: {
    walls: [0xf0f1ee, 0xe3e8e8, 0xd7dedf, 0xc7d4d6, 0xf2ece0], glass: [0.5, 0.82, 0.86], accent: 0x12a5a0, neon: [0x2fe6e0, 0xff7a59, 0xfff0a0, 0x6aa8ff],
    peak: 185, trees: 1, types: { broadWide: 6, broadTall: 3 }, towers: { round: 4, twist: 4, glass: 3, blades: 2, taper: 2 }, lit: 0.55, wet: 0.8, clad: { plaster: 5, stone: 5, concrete: 1 }, paving: 0xc4c6c0,
  },
  desert: {
    walls: [0xd8b98a, 0xc79f6c, 0xe2cda6, 0xb98a5c, 0xefe0c4], glass: [0.9, 0.74, 0.5], accent: 0xd2691e, neon: [0xffa63d, 0xff5a3c, 0xffe08a, 0x58e0d0],
    peak: 165, trees: 0, types: {}, towers: { deco: 5, taper: 3, zig: 3, hex: 2, round: 2, glass: 1 }, lit: 0.5, wet: 0, clad: { plaster: 5, stone: 5, brick: 1 }, paving: 0xcdb48c,
  },
  ice: {
    walls: [0x4b525c, 0x6c757f, 0x2f353d, 0x8b959e, 0x3d434e], glass: [0.55, 0.68, 0.84], accent: 0xff2d78, neon: [0xff2d8a, 0x2de2ff, 0xa45cff, 0x49ffb5, 0xfff04a],
    peak: 235, trees: 0.25, types: { firOpen: 1, firMid: 1 }, towers: { glass: 4, blades: 4, deco: 2, hex: 2, twin: 2, taper: 1 }, lit: 0.72, wet: 0.75, clad: { concrete: 5, metal: 4, stone: 2 }, paving: 0x8e969c,
  },
  volcanic: {
    walls: [0x3b3634, 0x57504c, 0x2a2625, 0x6e6660, 0x46332b], glass: [0.9, 0.55, 0.36], accent: 0xff6a1f, neon: [0xff7a2a, 0xff3c2a, 0xffc44a, 0x54d0ff],
    peak: 190, trees: 0, types: {}, towers: { blades: 3, deco: 3, hex: 4, taper: 3, glass: 1 }, lit: 0.62, wet: 0.3, clad: { concrete: 4, stone: 3, metal: 2, brick: 2 }, paving: 0x6b6460,
  },
};

export const pickWeighted = (table, rng) => {
  const entries = Object.entries(table);
  let roll = rng.range(0, entries.reduce((s, e) => s + e[1], 0));
  for (const [id, w] of entries) { roll -= w; if (roll <= 0) return id; }
  return entries[0][0];
};

/** Street centrelines along one axis, the widest beside the middle. */
function centrelines(rng, edge) {
  const out = [];
  const first = rng.range(40, 45);
  for (const side of [-1, 1]) {
    let p = first;
    let i = 0;
    while (p < edge + 8) {
      out.push({ at: side * p, width: i === 0 ? 22 : i % 2 ? 14 : 17 });
      p += rng.range(70, 88);
      i++;
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

export function planCity(seed, archetype) {
  const rng = new Rng(seed);
  const look = LOOKS[archetype] ?? LOOKS.terran;
  const { edge } = CITY_GROUND;
  const xs = centrelines(rng, edge);
  const zs = centrelines(rng, edge);
  const plan = {
    look, xs, zs, blocks: [], streets: [], crossings: [], buildings: [], lamps: [], trees: [], benches: [], parks: [], pads: [], kiosks: [], colliders: [],
  };

  // --- Blocks ---
  const grid = xs.slice(1).map(() => zs.slice(1).map(() => null));
  for (let i = 0; i + 1 < xs.length; i++) {
    for (let j = 0; j + 1 < zs.length; j++) {
      const x0 = xs[i].at + xs[i].width / 2;
      const x1 = xs[i + 1].at - xs[i + 1].width / 2;
      const z0 = zs[j].at + zs[j].width / 2;
      const z1 = zs[j + 1].at - zs[j + 1].width / 2;
      const x = (x0 + x1) / 2;
      const z = (z0 + z1) / 2;
      const d = Math.hypot(x, z);
      if (d > edge - 42) continue;
      const block = { i, j, x0, x1, z0, z1, x, z, d, kind: 'build' };
      grid[i][j] = block;
      plan.blocks.push(block);
    }
  }
  const byDistance = [...plan.blocks].sort((a, b) => a.d - b.d);
  byDistance[0].kind = 'plaza';
  const free = (lo, hi) => plan.blocks.filter((b) => b.kind === 'build' && b.d > lo && b.d < hi);
  const landmark = rng.pick(free(40, 110));
  landmark.kind = 'landmark';
  const take = (kind, lo, hi, n) => {
    for (let k = 0; k < n; k++) {
      const list = free(lo, hi);
      if (list.length) rng.pick(list).kind = kind;
    }
  };
  take('port', 260, 400, 1);
  take('park', 90, 210, 1);
  take('park', 210, 340, 2);
  take('market', 120, 300, 2);
  const second = rng.pick(free(200, 300)) ?? landmark;

  // --- Streets and crossings ---
  const cellAt = (i, j) => grid[i]?.[j] ?? null;
  const crossing = new Map();
  const cross = (i, j) => {
    const key = `${i},${j}`;
    if (!crossing.has(key)) {
      const c = { i, j, x: xs[i].at, z: zs[j].at, hx: xs[i].width / 2, hz: zs[j].width / 2, id: plan.crossings.length, arms: [] };
      crossing.set(key, c);
      plan.crossings.push(c);
    }
    return crossing.get(key);
  };
  const addStreet = (a, b, alongX, width) => {
    const street = { a, b, alongX, width, id: plan.streets.length };
    if (alongX) Object.assign(street, { from: a.x + a.hx, to: b.x - b.hx, at: a.z });
    else Object.assign(street, { from: a.z + a.hz, to: b.z - b.hz, at: a.x });
    a.arms.push(street);
    b.arms.push(street);
    plan.streets.push(street);
  };
  for (let j = 0; j < zs.length; j++) for (let i = 0; i + 1 < xs.length; i++) if (cellAt(i, j) || cellAt(i, j - 1)) addStreet(cross(i, j), cross(i + 1, j), true, zs[j].width);
  for (let i = 0; i < xs.length; i++) for (let j = 0; j + 1 < zs.length; j++) if (cellAt(i, j) || cellAt(i - 1, j)) addStreet(cross(i, j), cross(i, j + 1), false, xs[i].width);

  // --- What is allowed to rise where ---
  const skyline = (x, z) => 15 + look.peak * Math.exp(-((Math.hypot(x, z) / 165) ** 2))
    + look.peak * 0.6 * Math.exp(-((Math.hypot(x - second.x, z - second.z) / 85) ** 2));

  let serial = 0;
  const build = (kind, x, z, w, d, h, o = {}) => {
    const b = { kind, x, z, w, d, h, seed: rng.range(0, 1000), wall: rng.pick(look.walls), id: serial++, ...o };
    plan.buildings.push(b);
    return b;
  };

  const lots = (rect, size, out) => {
    const [x0, x1, z0, z1] = rect;
    const w = x1 - x0;
    const d = z1 - z0;
    if (Math.max(w, d) < size * 1.55) { out.push(rect); return out; }
    const t = rng.range(0.42, 0.58);
    if (w > d) { lots([x0, x0 + w * t, z0, z1], size, out); lots([x0 + w * t, x1, z0, z1], size, out); }
    else { lots([x0, x1, z0, z0 + d * t], size, out); lots([x0, x1, z0 + d * t, z1], size, out); }
    return out;
  };

  for (const b of plan.blocks) {
    const inner = [b.x0 + SIDEWALK, b.x1 - SIDEWALK, b.z0 + SIDEWALK, b.z1 - SIDEWALK];
    const w = inner[1] - inner[0];
    const d = inner[3] - inner[2];
    if (b.kind === 'landmark') {
      const s = Math.min(w, d);
      b.building = build('spire', b.x, b.z, s, s, look.peak * 1.32, { landmark: true });
      plan.landmark = b.building;
    } else if (b.kind === 'port') {
      const n = 2;
      for (let i = 0; i < n; i++) plan.pads.push({ x: b.x + (i - 0.5) * w * 0.5, z: b.z, r: Math.min(d / 2 - 2, w / 4 - 1) });
      b.pads = plan.pads;
    } else if (b.kind === 'park') {
      plan.parks.push(b);
    } else if (b.kind === 'market') {
      for (const [x0, x1, z0, z1] of lots(inner, 17, [])) build('shops', (x0 + x1) / 2, (z0 + z1) / 2, x1 - x0 - 0.6, z1 - z0 - 0.6, rng.range(8, 17));
    } else if (b.kind === 'build') {
      const sky = skyline(b.x, b.z);
      const size = sky > 125 ? 52 : sky > 70 ? 30 : 22;
      for (const [x0, x1, z0, z1] of lots(inner, size, [])) {
        const x = (x0 + x1) / 2;
        const z = (z0 + z1) / 2;
        const lw = x1 - x0 - 0.8;
        const ld = z1 - z0 - 0.8;
        const h = Math.max(9, skyline(x, z) * rng.range(0.55, 1.2));
        const slim = Math.min(lw, ld);
        if (h > 52 && slim > 22) build(pickWeighted(look.towers, rng), x, z, lw, ld, Math.min(h, slim * 7.5));
        else if (h > 20) build(rng.chance(0.55) ? 'housing' : 'office', x, z, lw, ld, Math.min(h, 58));
        else build(rng.chance(0.7) ? 'shops' : 'office', x, z, lw, ld, Math.max(9, h));
      }
    }
  }

  // --- Lamps, trees and benches along the streets ---
  for (const s of plan.streets) {
    const len = s.to - s.from;
    const n = Math.max(1, Math.round(len / 27));
    for (const side of [-1, 1]) {
      const off = side * (s.width / 2 + 0.85);
      const block = s.alongX ? cellAt(s.a.i, side < 0 ? s.a.j - 1 : s.a.j) : cellAt(side < 0 ? s.a.i - 1 : s.a.i, s.a.j);
      if (!block) continue;
      const at = (t, o) => (s.alongX ? { x: s.from + len * t, z: s.at + o } : { x: s.at + o, z: s.from + len * t });
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5 + side * 0.18) / n;
        plan.lamps.push({ ...at(t, off), yaw: s.alongX ? (side < 0 ? 0 : Math.PI) : side * -Math.PI / 2 });
      }
      const trees = Math.floor(len / 11);
      for (let k = 0; k < trees; k++) {
        const t = (k + 0.5) / trees;
        if (Math.abs(((t * n + 1) - (0.5 + side * 0.18)) % 1 - 0) < 0.12) continue;
        if (rng.chance(look.trees * 0.72)) plan.trees.push({ ...at(t, side * (s.width / 2 + 1.5)), type: pickWeighted(look.types, rng), scale: rng.range(0.4, 0.6), yaw: rng.range(0, 6.28) });
        else if (rng.chance(0.25)) plan.benches.push({ ...at(t, side * (s.width / 2 + 2.3)), yaw: s.alongX ? (side < 0 ? 0 : Math.PI) : side * -Math.PI / 2 });
      }
    }
  }
  const plaza = byDistance[0];
  plan.plaza = plaza;
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2;
    if (k % 4 && look.trees) plan.trees.push({ x: plaza.x + Math.cos(a) * 23, z: plaza.z + Math.sin(a) * 23, type: pickWeighted(look.types, rng), scale: 0.5, yaw: a * 3 });
  }

  // --- Quick lookups ---
  const cellIndex = (lines, v) => {
    for (let i = 0; i + 1 < lines.length; i++) if (v < lines[i + 1].at) return v < lines[i].at ? -1 : i;
    return -1;
  };
  plan.blockAt = (x, z) => {
    const b = cellAt(cellIndex(xs, x), cellIndex(zs, z));
    return b && x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1 ? b : null;
  };
  const lineAt = (lines, v) => lines.findIndex((l) => Math.abs(v - l.at) < l.width / 2);
  /** On a street or crossing that was really laid? */
  const onRoad = (x, z) => {
    const i = lineAt(xs, x);
    const j = lineAt(zs, z);
    if (i >= 0 && j >= 0) return crossing.has(`${i},${j}`);
    if (i >= 0) { const k = cellIndex(zs, z); return !!(cellAt(i, k) || cellAt(i - 1, k)); }
    if (j >= 0) { const k = cellIndex(xs, x); return !!(cellAt(k, j) || cellAt(k, j - 1)); }
    return false;
  };
  plan.onRoad = onRoad;
  const pathOf = (b, x, z) => {
    const px = x - b.x;
    const pz = z - b.z;
    return Math.abs(px) < 1.9 || Math.abs(pz) < 1.9 || Math.abs(Math.hypot(px, pz) - 12) < 1.7;
  };
  /** Open ground where wild plants may grow: parks, and everything outside. */
  plan.wild = (x, z) => {
    const b = plan.blockAt(x, z);
    if (b) return b.kind === 'park' && x > b.x0 + SIDEWALK && x < b.x1 - SIDEWALK && z > b.z0 + SIDEWALK && z < b.z1 - SIDEWALK && !pathOf(b, x, z);
    if (Math.hypot(x, z) > edge + 30) return true;
    return !onRoad(x, z);
  };
  plan.pathOf = pathOf;
  /** How far the terrain is pushed down to lie hidden beneath the paving. */
  plan.sunk = (x, z) => {
    if (Math.hypot(x, z) > edge + 30) return false;
    const b = plan.blockAt(x, z);
    // A lawn runs on level under the kerb before it drops.
    const lawn = SIDEWALK - 2.6;
    if (b) return !(b.kind === 'park' && x > b.x0 + lawn && x < b.x1 - lawn && z > b.z0 + lawn && z < b.z1 - lawn);
    return onRoad(x, z);
  };
  /** Paving height above the levelled ground. */
  plan.floorAt = (x, z) => {
    const b = plan.blockAt(x, z);
    if (!b) return 0;
    return b.kind === 'park' && x > b.x0 + SIDEWALK && x < b.x1 - SIDEWALK && z > b.z0 + SIDEWALK && z < b.z1 - SIDEWALK ? 0 : KERB;
  };
  return plan;
}
