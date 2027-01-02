import * as THREE from 'three';
import { Rng } from '../../core/math/rng.js';
import { ellipse, rect, rounded, turned } from './Sheet.js';
import { SHOP_FLOOR, pickWeighted } from './CityPlan.js';
import { SCAN } from './cityScans.js';

/**
 * The buildings of a city. Each kind turns a lot (width, depth, height) into
 * walls, solid parts, signs and the boxes that stop people, cars and ships.
 * All measures are metres in the building's own frame: y up, z to the south.
 */

/** Façade patterns: pane width, storey, mullion share, spandrel share, mirror, style, share lit, window depth. */
const P = {
  curtain: [1.6, 3.8, 0.05, 0.2, 0.34, 0, 0.55, 0.11],
  mirror: [1.5, 3.9, 0.035, 0.12, 0.5, 0, 0.55, 0.07],
  ribbon: [3.2, 3.6, 0.05, 0.42, 0.18, 1, 0.58, 0.24],
  punched: [2.9, 3.5, 0.48, 0.36, 0.12, 2, 0.55, 0.34],
  fins: [1.5, 3.8, 0.4, 0.1, 0.22, 3, 0.6, 0.38],
  home: [3.5, 3.1, 0.34, 0.3, 0.1, 2, 0.6, 0.3],
  brace: [1.7, 3.9, 0.04, 0.16, 0.36, 5, 0.55, 0.12],
};

const _c = new THREE.Color();

export class Builder {
  /**
   * @param {object} o
   * @param {import('./Sheet.js').Sheet} o.walls
   * @param {import('./Sheet.js').Sheet} o.solid
   * @param {(w: number, h: number, at: THREE.Matrix4, kind: string) => void} o.sign
   * @param {(cx: number, cz: number, hx: number, hz: number, top: number, yaw?: number) => void} o.block
   * @param {object} o.look
   */
  constructor(o) {
    Object.assign(this, o);
  }

  start(b) {
    this.b = b;
    this.rng = new Rng(`b${b.seed}`);
    this.seed = Math.floor(b.seed) + (this.rng.chance(0.5) ? 0.7 : 0.2);
    this.clad = SCAN[pickWeighted(this.look.clad, new Rng(`clad${b.seed}`))];
  }

  skin(pattern, color = this.b.wall, tone = 1) {
    const [bay, floor, mull, span, mirror, style, lit, deep] = P[pattern];
    _c.set(color).multiplyScalar(tone);
    this.walls.set('color', _c.r, _c.g, _c.b).set('aWall', this.seed, bay, floor, mull).set('aGlass', span, mirror, style, Math.max(0.5, lit * this.look.lit * 1.7))
      .set('aSkin', mirror > 0.26 ? SCAN.metal : this.clad, deep);
    this.floor = floor;
  }

  paint(color, rough = 0.85, metal = 0, glow = 0) {
    _c.set(color);
    this.solid.set('color', _c.r, _c.g, _c.b).set('aSurf', rough, metal, glow);
  }

  neon(i = this.rng.int(0, 4), power = 1.6) {
    this.paint(this.look.neon[i % this.look.neon.length], 0.5, 0, power);
  }

  /** A wall in tiers with a roof and a parapet. Heights snap to whole storeys. */
  tier(outline, y0, y1, { smooth = false, roof = true, rail = 1.1 } = {}) {
    this.walls.loft([{ y: y0, pts: outline }, { y: y1, pts: outline }], { smooth });
    if (roof) this.roof(outline, y1, rail);
  }

  roof(outline, y, rail = 1.1) {
    this.paint(0x6b6a66, 0.95);
    this.solid.cap(outline, y + 0.05);
    if (rail <= 0) return;
    _c.set(this.b.wall);
    this.paint(_c.getHex(), 0.8);
    const n = outline.length;
    const inner = outline.map(([x, z]) => { const l = Math.hypot(x - this.cx, z - this.cz) || 1; return [x - ((x - this.cx) / l) * 0.4, z - ((z - this.cz) / l) * 0.4]; });
    for (let i = 0; i < n; i++) {
      const a = outline[i];
      const b = outline[(i + 1) % n];
      const c = inner[i];
      const d = inner[(i + 1) % n];
      this.solid.quad([a[0], y, a[1]], [b[0], y, b[1]], [b[0], y + rail, b[1]], [a[0], y + rail, a[1]]);
      this.solid.quad([a[0], y + rail, a[1]], [b[0], y + rail, b[1]], [d[0], y + rail, d[1]], [c[0], y + rail, c[1]]);
      this.solid.quad([d[0], y, d[1]], [c[0], y, c[1]], [c[0], y + rail, c[1]], [d[0], y + rail, d[1]]);
    }
  }

  /** Plant rooms, fans and pipes on a flat roof of w × d. */
  gear(w, d, y, { x = 0, z = 0, mast = false } = {}) {
    const { rng, solid } = this;
    if (Math.min(w, d) < 7) return;
    this.paint(0x8d9094, 0.7, 0.3);
    const n = Math.min(7, Math.round((w * d) / 110) + 1);
    for (let i = 0; i < n; i++) {
      const bw = rng.range(1.8, 4.2);
      const bd = rng.range(1.6, 3.4);
      const bh = rng.range(1.2, 2.6);
      const px = x + rng.range(-0.5, 0.5) * (w - bw - 3);
      const pz = z + rng.range(-0.5, 0.5) * (d - bd - 3);
      this.paint(rng.chance(0.5) ? 0x9a9da0 : 0x6f7478, 0.65, 0.4);
      solid.box(bw, bh, bd, px, y, pz);
      this.paint(0x2a2c2f, 0.8, 0.2);
      if (rng.chance(0.6)) solid.tube(Math.min(bw, bd) * 0.33, Math.min(bw, bd) * 0.33, 0.3, px, y + bh, pz, 10);
      if (rng.chance(0.4)) solid.beam([px, y + 0.4, pz], [px + rng.range(-6, 6), y + 0.4, pz], 0.3);
    }
    if (mast) this.mast(x + w * 0.22, y, z - d * 0.2, rng.range(8, 22));
  }

  mast(x, y, z, h) {
    this.paint(0x84888c, 0.5, 0.7);
    this.solid.tube(0.35, 0.08, h, x, y, z, 6);
    this.paint(0xff2a1c, 0.5, 0, 4);
    this.solid.box(0.5, 0.5, 0.5, x, y + h, z);
  }

  /** Thin uprights standing proud of a wall around an outline. */
  uprights(outline, y0, y1, every, depth = 0.5, wide = 0.22, color = this.b.wall) {
    this.paint(color, 0.45, 0.35);
    const n = outline.length;
    for (let i = 0; i < n; i++) {
      const a = outline[i];
      const b = outline[(i + 1) % n];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const k = Math.floor(len / every);
      const yaw = Math.atan2(-(b[1] - a[1]), b[0] - a[0]);
      for (let j = 0; j <= k; j++) {
        const t = k ? j / k : 0.5;
        this.solid.box(wide, y1 - y0, depth, a[0] + (b[0] - a[0]) * t, y0, a[1] + (b[1] - a[1]) * t, yaw);
      }
    }
  }

  /** Canopy and lit strip over the shop fronts. */
  awning(w, d, color = this.look.accent) {
    const { solid } = this;
    this.paint(0x25282c, 0.5, 0.5);
    for (const [bw, bd, x, z] of [[w + 2.4, 1.2, 0, d / 2 + 0.6], [w + 2.4, 1.2, 0, -d / 2 - 0.6], [1.2, d, w / 2 + 0.6, 0], [1.2, d, -w / 2 - 0.6, 0]]) solid.box(bw, 0.28, bd, x, SHOP_FLOOR - 0.45, z, 0, '');
    this.paint(color, 0.5, 0, 1.3);
    for (const [bw, bd, x, z] of [[w + 2.42, 0.06, 0, d / 2 + 1.21], [w + 2.42, 0.06, 0, -d / 2 - 1.21], [0.06, d + 2.4, w / 2 + 1.21, 0], [0.06, d + 2.4, -w / 2 - 1.21, 0]]) solid.box(bw, 0.1, bd, x, SHOP_FLOOR - 0.36, z);
  }

  /** Name boards over the shops along every side. */
  fascias(w, d) {
    const { rng } = this;
    for (let side = 0; side < 4; side++) {
      const L = side % 2 ? d : w;
      const n = Math.max(1, Math.floor(L / 8.4));
      const half = side % 2 ? w / 2 : d / 2;
      for (let i = 0; i < n; i++) {
        if (rng.chance(0.18)) continue;
        const u = ((i + 0.5) / n - 0.5) * L;
        const m = new THREE.Matrix4().makeRotationY((side * Math.PI) / 2).multiply(new THREE.Matrix4().makeTranslation(u, SHOP_FLOOR + 0.55, half + 1.3));
        this.sign(rng.range(2.6, 3.4), rng.range(1.1, 1.4), m, 'wide');
      }
    }
  }

  /** A lit picture on posts at the edge of a roof. */
  billboard(w, d, y, side = this.rng.int(0, 3)) {
    const L = (side % 2 ? d : w) * 0.72;
    const sw = Math.min(16, L);
    const half = (side % 2 ? w : d) / 2 - 1.2;
    const yaw = (side * Math.PI) / 2;
    const s = Math.sin(yaw);
    const c = Math.cos(yaw);
    const m = new THREE.Matrix4().makeRotationY(yaw).multiply(new THREE.Matrix4().makeTranslation(0, y + 2 + sw / 4, half + 0.25));
    this.sign(sw, sw / 2, m, 'wide');
    this.paint(0x1d2024, 0.6, 0.4);
    this.solid.box(sw + 0.4, sw / 2 + 0.4, 0.4, s * half, y + 1.8, c * half, yaw, '');
    for (const u of [-0.4, 0, 0.4]) {
      const px = c * u * sw + s * half;
      const pz = -s * u * sw + c * half;
      this.solid.box(0.25, 2, 0.25, px, y, pz);
      this.solid.beam([px, y + 1.6 + sw / 3, pz], [px - s * 2.6, y, pz - c * 2.6], 0.16);
    }
  }

  /** A sign flat on one side of a w × d building: side 0 south, 1 east, 2 north, 3 west. */
  signOn(side, w, d, along, y, sw, sh, kind) {
    const yaw = (side * Math.PI) / 2;
    const half = side % 2 ? w / 2 : d / 2;
    const m = new THREE.Matrix4().makeRotationY(yaw).multiply(new THREE.Matrix4().makeTranslation(along, y, half + 0.32));
    this.sign(sw, sh, m, kind);
    this.paint(0x17191c, 0.6, 0.4);
    const s = Math.sin(yaw);
    const c = Math.cos(yaw);
    this.solid.box(sw + 0.3, sh + 0.3, 0.28, c * along + s * (half + 0.15), y - sh / 2 - 0.15, -s * along + c * (half + 0.15), yaw, '');
  }

  /** A narrow sign sticking out over the pavement. */
  blade(side, w, d, along, y, sw, sh) {
    const yaw = (side * Math.PI) / 2;
    const half = side % 2 ? w / 2 : d / 2;
    const s = Math.sin(yaw);
    const c = Math.cos(yaw);
    const out = half + sw / 2 + 0.4;
    for (const turn of [Math.PI / 2, -Math.PI / 2]) {
      const m = new THREE.Matrix4().makeRotationY(yaw).multiply(new THREE.Matrix4().makeTranslation(along + Math.sign(turn) * 0.17, y, out)).multiply(new THREE.Matrix4().makeRotationY(turn));
      this.sign(sw, sh, m, 'tall');
    }
    this.paint(0x17191c, 0.6, 0.4);
    this.solid.box(0.3, sh + 0.2, sw + 0.2, c * along + s * out, y - sh / 2 - 0.1, -s * along + c * out, yaw, '');
  }

  raise(b) {
    this.start(b);
    this.cx = this.cz = 0;
    (KINDS[b.kind] ?? KINDS.office)(this, b);
  }
}

/** Low base filling the lot; returns its height. */
function podium(k, b, h = k.rng.range(9, 17)) {
  const top = SHOP_FLOOR + Math.round((h - SHOP_FLOOR) / 3.8) * 3.8;
  k.skin(k.rng.pick(['ribbon', 'fins', 'curtain']));
  const pts = rounded(b.w, b.d, 1.5, 1);
  k.tier(pts, 0, top);
  k.awning(b.w, b.d);
  k.fascias(b.w, b.d);
  k.block(0, 0, b.w / 2, b.d / 2, top);
  for (let side = 0; side < 4; side++) if (top > 11 && k.rng.chance(0.5)) k.signOn(side, b.w, b.d, k.rng.range(-0.2, 0.2) * b.w, top - 2.9, Math.min(13, b.w * 0.5), Math.min(6.5, b.w * 0.25), 'wide');
  if (k.rng.chance(0.6)) k.blade(k.rng.int(0, 3), b.w, b.d, k.rng.range(-0.4, 0.4) * b.w, top - 1, 2.4, 7.2);
  return top;
}

const snap = (k, h) => Math.round(h / k.floor) * k.floor;

const KINDS = {
  glass(k, b) {
    const base = podium(k, b);
    const { rng } = k;
    k.skin(rng.pick(['curtain', 'mirror', 'curtain']));
    let w = b.w - rng.range(5, 9);
    let d = b.d - rng.range(5, 9);
    const r = rng.pick([0.4, 2, 5, 9]);
    const steps = rng.int(1, 3);
    let y = base;
    for (let i = 0; i < steps; i++) {
      const top = i === steps - 1 ? b.h : base + snap(k, (b.h - base) * (0.5 + i * 0.25));
      const pts = rounded(w, d, r, r > 1 ? 4 : 1);
      k.skin(i ? 'mirror' : 'curtain');
      k.tier(pts, y, top, { smooth: r > 1, rail: i === steps - 1 ? 3.2 : 1.1 });
      k.block(0, 0, w / 2, d / 2, top);
      if (r < 1) k.uprights(rect(w, d), y, top + (i === steps - 1 ? 3 : 0), rng.pick([4.8, 6.4, 9.6]), 0.45);
      y = top;
      if (i < steps - 1) { w *= rng.range(0.72, 0.86); d *= rng.range(0.72, 0.86); }
    }
    k.neon(rng.int(0, 4), 1.4);
    if (rng.chance(0.5)) for (const [x, z] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) k.solid.box(0.25, b.h - base, 0.25, x * (w / 2 + 0.1), base, z * (d / 2 + 0.1));
    k.gear(w, d, b.h, { mast: true });
  },

  twist(k, b) {
    const base = podium(k, b);
    const { rng } = k;
    k.skin(rng.chance(0.5) ? 'mirror' : 'curtain');
    const s = Math.min(b.w, b.d) - 7;
    const turn = rng.range(0.9, 1.8) * (rng.chance(0.5) ? 1 : -1);
    const shape = rounded(s, s, s * 0.18, 4);
    const n = Math.round((b.h - base) / 7.6);
    const rings = Array.from({ length: n + 1 }, (_, i) => ({ y: base + ((b.h - base) * i) / n, pts: turned(shape, (turn * i) / n, 1 - 0.22 * (i / n)) }));
    k.walls.loft(rings, { smooth: true });
    const top = rings[n].pts;
    k.roof(top, b.h, 2.4);
    k.paint(0xf0f0ec, 0.4, 0.3);
    for (let i = 0; i < n; i++) if (i % 2 === 0) { // ledges that show the twist
      const a = rings[i];
      const ring = a.pts.map(([x, z]) => [x * 1.025, z * 1.025]);
      k.solid.loft([{ y: a.y, pts: ring }, { y: a.y + 0.5, pts: ring }], { smooth: true });
      k.solid.cap(ring, a.y + 0.5);
    }
    for (let i = 0; i < 5; i++) k.block(0, 0, s * 0.46 * (1 - 0.03 * i), s * 0.46 * (1 - 0.03 * i), base + ((b.h - base) * (i + 1)) / 5, (turn * (i + 0.5)) / 5);
    k.gear(s * 0.5, s * 0.5, b.h, { mast: true });
  },

  taper(k, b) {
    const base = podium(k, b);
    const { rng } = k;
    k.skin(rng.pick(['brace', 'curtain', 'fins']));
    const w = b.w - 6;
    const d = b.d - 6;
    const end = rng.range(0.34, 0.6);
    const n = 6;
    const ring = (t) => rect(w * (1 - (1 - end) * t ** 1.3), d * (1 - (1 - end) * t ** 1.3));
    const rings = Array.from({ length: n + 1 }, (_, i) => ({ y: base + ((b.h - base) * i) / n, pts: ring(i / n) }));
    k.walls.loft(rings);
    for (let i = 0; i < n; i++) k.block(0, 0, (w / 2) * (1 - (1 - end) * ((i + 0.5) / n) ** 1.3), (d / 2) * (1 - (1 - end) * ((i + 0.5) / n) ** 1.3), rings[i + 1].y);
    k.roof(rings[n].pts, b.h, 1.6);
    // A crown of four blades closing on a needle.
    k.paint(0xd6d8da, 0.35, 0.6);
    const s = Math.min(w, d) * end * 0.5;
    const peak = b.h + Math.min(46, b.h * 0.2);
    for (const [x, z] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) k.solid.beam([x * s * 0.9, b.h, z * s * 0.9], [0, peak, 0], 0.7);
    k.neon(rng.int(0, 4), 2.2);
    k.solid.tube(0.5, 0.12, peak - b.h + 10, 0, b.h, 0, 6);
    k.paint(0xff2a1c, 0.5, 0, 4);
    k.solid.box(0.6, 0.6, 0.6, 0, peak + 10, 0);
  },

  round(k, b) {
    const base = podium(k, b);
    const { rng } = k;
    k.skin(rng.pick(['mirror', 'curtain', 'ribbon']));
    const rx = b.w / 2 - 3.5;
    const rz = b.d / 2 - 3.5;
    const pts = ellipse(rx, rz, 30);
    k.tier(pts, base, b.h, { smooth: true, rail: 2.6 });
    k.paint(0xf2f2ee, 0.4, 0.2);
    const every = rng.pick([1, 2, 4]) * k.floor;
    for (let y = base + every; y < b.h; y += every) {
      const ring = ellipse(rx + 0.55, rz + 0.55, 30);
      k.solid.loft([{ y: y - 0.2, pts: ring }, { y: y + 0.2, pts: ring }], { smooth: true });
      k.solid.cap(ring, y + 0.2);
    }
    k.block(0, 0, rx * 0.93, rz * 0.5, b.h);
    k.block(0, 0, rx * 0.5, rz * 0.93, b.h);
    k.block(0, 0, rx * 0.75, rz * 0.75, b.h);
    // Landing deck on top.
    k.paint(0x3a3e43, 0.8);
    k.solid.tube(Math.min(rx, rz) * 0.5, Math.min(rx, rz) * 0.62, 2.6, 0, b.h, 0, 20);
    k.neon(rng.int(0, 4), 2);
    k.solid.tube(Math.min(rx, rz) * 0.63, Math.min(rx, rz) * 0.63, 0.25, 0, b.h + 2.4, 0, 20, false);
  },

  twin(k, b) {
    const base = podium(k, b);
    k.skin('fins');
    const long = b.w > b.d;
    const w = long ? b.w * 0.36 : b.w - 8;
    const d = long ? b.d - 8 : b.d * 0.36;
    const off = (long ? b.w : b.d) * 0.29;
    for (const s of [-1, 1]) {
      const h = b.h * (s > 0 ? 1 : 0.9);
      const x = long ? s * off : 0;
      const z = long ? 0 : s * off;
      k.cx = x; k.cz = z;
      const pts = rounded(w, d, 2, 2, x, z);
      k.skin('curtain');
      k.tier(pts, base, h, { smooth: true, rail: 2 });
      k.block(x, z, w / 2, d / 2, h);
      k.gear(w, d, h, { x, z, mast: s > 0 });
    }
    k.cx = k.cz = 0;
    k.skin('mirror');
    for (const t of [0.45, 0.75]) {
      const y = base + snap(k, (b.h - base) * t);
      const pts = long ? rect(off * 2 - w + 1, d * 0.4) : rect(w * 0.4, off * 2 - d + 1);
      k.tier(pts, y, y + 7.8, { rail: 0 });
      k.paint(0x2b2f34, 0.6);
      k.solid.cap([...pts].reverse().map(([x, z]) => [x, z]), y);
    }
  },

  deco(k, b) {
    const { rng } = k;
    const pattern = rng.pick(['punched', 'fins']);
    let w = b.w;
    let d = b.d;
    let y = 0;
    const n = rng.int(4, 6);
    k.skin(pattern);
    for (let i = 0; i < n; i++) {
      const top = i === n - 1 ? b.h : SHOP_FLOOR + snap(k, b.h * (0.24 + 0.72 * (i / (n - 1)) ** 0.8) - SHOP_FLOOR);
      const pts = rect(w, d);
      k.skin(pattern);
      k.tier(pts, y, top, { rail: 1.3 });
      k.uprights(pts, y + (i ? 0 : SHOP_FLOOR), top + 1.8, 5.8, 0.7, 0.8);
      k.block(0, 0, w / 2, d / 2, top);
      if (!i) { k.awning(w, d); k.fascias(w, d); }
      y = top;
      w *= rng.range(0.74, 0.88);
      d *= rng.range(0.74, 0.88);
    }
    k.neon(rng.int(0, 4), 1.8);
    k.solid.tube(Math.min(w, d) * 0.3, 0.4, 14, 0, y, 0, 8);
    k.mast(0, y + 13, 0, 14);
  },

  blades(k, b) {
    const base = podium(k, b);
    const { rng } = k;
    const long = b.w > b.d;
    const W = long ? b.w - 6 : b.d - 6;
    const D = long ? b.d - 6 : b.w - 6;
    const slabs = [[-0.3, 0.3, 1], [0, 0.26, 0.86], [0.3, 0.3, 0.7]];
    for (const [at, share, tall] of slabs) {
      const h = base + (b.h - base) * tall;
      const sw = W * (tall === 1 ? 1 : 0.86);
      const sd = D * share;
      const pts = long ? rect(sw, sd, 0, at * D) : rect(sd, sw, at * D, 0);
      k.cx = long ? 0 : at * D;
      k.cz = long ? at * D : 0;
      k.skin(at === 0 ? 'punched' : 'mirror', at === 0 ? 0x2a2d31 : b.wall);
      k.tier(pts, base, h, { rail: 2.2 });
      k.block(k.cx, k.cz, (long ? sw : sd) / 2, (long ? sd : sw) / 2, h);
      k.gear(long ? sw : sd, long ? sd : sw, h, { x: k.cx, z: k.cz, mast: tall === 1 });
    }
    k.cx = k.cz = 0;
    k.neon(rng.int(0, 4), 1.9);
    for (const s of [-1, 1]) {
      const p = [s * (W / 2 + 0.2), -0.15 * D];
      k.solid.box(0.4, b.h - base - 6, 0.4, long ? p[0] : p[1], base, long ? p[1] : p[0]);
    }
  },

  hex(k, b) {
    const base = podium(k, b);
    k.skin('brace');
    const r = Math.min(b.w, b.d) / 2 - 2.5;
    const shape = ellipse(r, r, 6, Math.PI / 6);
    const mid = base + snap(k, (b.h - base) * 0.62);
    k.tier(shape, base, mid, { rail: 1.1 });
    k.block(0, 0, r * 0.87, r * 0.72, mid);
    k.block(0, 0, r * 0.6, r * 0.95, mid);
    const small = ellipse(r * 0.72, r * 0.72, 6, Math.PI / 6);
    k.skin('mirror');
    k.tier(small, mid, b.h, { rail: 2.5 });
    k.block(0, 0, r * 0.62, r * 0.62, b.h);
    k.neon(k.rng.int(0, 4), 1.8);
    for (const ring of [mid + 1.2, b.h + 2.6]) {
      const p = (ring > mid + 2 ? small : shape).map(([x, z]) => [x * 1.01, ring, z * 1.01]);
      for (let i = 0; i < 6; i++) k.solid.beam(p[i], p[(i + 1) % 6], 0.35);
    }
    k.gear(r, r, b.h, { mast: true });
  },

  zig(k, b) {
    let w = b.w;
    let d = b.d;
    let y = 0;
    k.skin('home');
    const n = 7;
    for (let i = 0; i < n; i++) {
      const top = i ? y + Math.max(1, Math.round((b.h * 0.72) / n / 3.1)) * 3.1 : SHOP_FLOOR + 6.2;
      k.skin(i % 2 ? 'home' : 'punched');
      k.tier(rect(w, d), y, top, { rail: 1.2 });
      k.block(0, 0, w / 2, d / 2, top);
      if (!i) k.awning(w, d);
      // Planted terraces.
      k.paint(0x4d6a2c, 1);
      for (const s of [-1, 1]) { k.solid.box(w * 0.8, 0.9, 0.9, 0, top, s * (d / 2 - 1.1)); k.solid.box(0.9, 0.9, d * 0.8, s * (w / 2 - 1.1), top, 0); }
      y = top;
      w = Math.max(6, w - b.w * 0.13);
      d = Math.max(6, d - b.d * 0.13);
    }
    k.paint(0xd9a441, 0.25, 0.9);
    k.solid.tube(w * 0.3, 0.3, 9, 0, y, 0, 4);
  },

  housing(k, b) {
    const { rng } = k;
    k.skin('home');
    const h = SHOP_FLOOR + snap(k, b.h - SHOP_FLOOR);
    const w = b.w - 1.6;
    const d = b.d - 1.6;
    k.tier(rect(w, d), 0, h);
    k.awning(w, d, rng.pick(k.look.neon));
    k.block(0, 0, w / 2, d / 2, h);
    const along = w > d;
    const L = along ? w : d;
    const half = (along ? d : w) / 2;
    const bays = Math.max(2, Math.floor(L / 7));
    for (let y = SHOP_FLOOR; y < h - 1; y += k.floor) {
      for (const s of [-1, 1]) {
        for (let i = 0; i < bays; i++) {
          const u = ((i + 0.5) / bays - 0.5) * L;
          k.paint(0xdcdad3, 0.85);
          const put = (bw, bh, bd, du, dy, out) => (along ? k.solid.box(bw, bh, bd, u + du, y + dy, s * (half + out), 0, '') : k.solid.box(bd, bh, bw, s * (half + out), y + dy, u + du, 0, ''));
          put(4.4, 0.18, 1.4, 0, 0, 0.7);
          k.paint(0x8fa6b2, 0.15, 0.2);
          put(4.4, 0.95, 0.06, 0, 0.18, 1.36);
        }
      }
    }
    k.gear(w, d, h);
    if (rng.chance(0.5)) {
      k.paint(0x7a5a3c, 0.9);
      const x = w * 0.25;
      for (const [lx, lz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) k.solid.box(0.25, 2.4, 0.25, x + lx * 1.3, h, lz * 1.3);
      k.solid.tube(2, 2, 3.4, x, h + 2.4, 0, 12);
      k.solid.tube(2.2, 0.1, 1.2, x, h + 5.8, 0, 12);
    }
    k.fascias(w, d);
    k.blade(rng.int(0, 3), w, d, 0, 9.5, 1.7, 5.1);
    if (rng.chance(0.3)) k.billboard(w, d, h);
  },

  office(k, b) {
    const { rng } = k;
    k.skin(rng.pick(['ribbon', 'curtain', 'punched', 'fins']));
    const h = SHOP_FLOOR + snap(k, b.h - SHOP_FLOOR);
    const r = rng.pick([0.5, 0.5, 4]);
    const pts = rounded(b.w, b.d, r, r > 1 ? 4 : 1);
    k.tier(pts, 0, h, { smooth: r > 1 });
    k.awning(b.w, b.d);
    k.block(0, 0, b.w / 2, b.d / 2, h);
    if (h > 25) {
      const w = b.w * 0.6;
      const d = b.d * 0.6;
      k.skin('curtain');
      k.tier(rect(w, d), h, h + k.floor * 2);
      k.block(0, 0, w / 2, d / 2, h + k.floor * 2);
    } else k.gear(b.w, b.d, h);
    k.fascias(b.w, b.d);
    if (rng.chance(0.4)) k.billboard(b.w, b.d, h);
    if (rng.chance(0.6)) k.signOn(rng.int(0, 3), b.w, b.d, 0, h - 3.4, Math.min(b.w, b.d) * 0.55, Math.min(b.w, b.d) * 0.275, 'wide');
  },

  shops(k, b) {
    const { rng } = k;
    k.skin(rng.pick(['punched', 'home', 'ribbon']));
    const h = SHOP_FLOOR + Math.max(1, Math.round((b.h - SHOP_FLOOR) / k.floor)) * k.floor;
    k.tier(rect(b.w, b.d), 0, h);
    k.awning(b.w, b.d, rng.pick(k.look.neon));
    k.block(0, 0, b.w / 2, b.d / 2, h);
    k.gear(b.w, b.d, h);
    k.fascias(b.w, b.d);
    if (rng.chance(0.35)) k.billboard(b.w, b.d, h);
    for (let side = 0; side < 4; side++) {
      const L = side % 2 ? b.d : b.w;
      if (rng.chance(0.7)) k.signOn(side, b.w, b.d, rng.range(-0.2, 0.2) * L, 6.3, Math.min(6, L * 0.5), Math.min(3, L * 0.25), 'wide');
      if (rng.chance(0.55)) k.blade(side, b.w, b.d, rng.range(-0.38, 0.38) * L, h * 0.55 + 3, 1.3, 3.9);
    }
  },

  /** The one everybody steers by: a three-lobed tower that turns and narrows. */
  spire(k, b) {
    const { rng } = k;
    const R = b.w * 0.42;
    k.skin('fins');
    const foot = ellipse(b.w * 0.5, b.d * 0.5, 36);
    k.tier(foot, 0, SHOP_FLOOR + 3.8, { smooth: true });
    k.block(0, 0, b.w * 0.44, b.d * 0.24, SHOP_FLOOR + 3.8);
    k.block(0, 0, b.w * 0.24, b.d * 0.44, SHOP_FLOOR + 3.8);
    k.block(0, 0, b.w * 0.36, b.d * 0.36, SHOP_FLOOR + 3.8);
    const base = SHOP_FLOOR + 3.8;
    const n = 44;
    const lobes = 36;
    const shape = (t) => {
      const size = R * (1 - 0.72 * t ** 1.25) * (1 + 0.1 * Math.sin(t * Math.PI));
      const turn = t * 2.1;
      return Array.from({ length: lobes }, (_, i) => {
        const a = (i / lobes) * Math.PI * 2;
        const r = size * (1 + 0.13 * Math.cos(3 * a));
        return [Math.cos(a + turn) * r, -Math.sin(a + turn) * r];
      });
    };
    k.skin('mirror');
    const rings = Array.from({ length: n + 1 }, (_, i) => ({ y: base + ((b.h - base) * i) / n, pts: shape(i / n) }));
    k.walls.loft(rings, { smooth: true });
    k.roof(rings[n].pts, b.h, 3);
    const edge = (i, lobe, out) => { const p = rings[i].pts[lobe * 12]; return [p[0] * out, rings[i].y, p[1] * out]; };
    for (let lobe = 0; lobe < 3; lobe++) {
      for (let i = 0; i < n; i++) {
        k.paint(0xe9ebec, 0.35, 0.5);
        k.solid.beam(edge(i, lobe, 1.02), edge(i + 1, lobe, 1.02), 1.1);
        k.paint(k.look.neon[0], 0.5, 0, 2.6);
        k.solid.beam(edge(i, lobe, 1.055), edge(i + 1, lobe, 1.055), 0.3);
      }
    }
    for (let i = 0; i < 8; i++) {
      const t = (i + 0.5) / 8;
      const s = R * (1 - 0.72 * t ** 1.25);
      k.block(0, 0, s * 0.82, s * 0.82, base + ((b.h - base) * (i + 1)) / 8, t * 2.1);
    }
    // Sky deck.
    const deckAt = Math.round(n * 0.74);
    const deckY = rings[deckAt].y;
    const r = R * (1 - 0.72 * (deckAt / n) ** 1.25) * 1.75;
    k.skin('curtain');
    k.walls.loft([{ y: deckY, pts: ellipse(r * 0.7, r * 0.7, 32) }, { y: deckY + 3.8, pts: ellipse(r, r, 32) }, { y: deckY + 7.6, pts: ellipse(r, r, 32) }], { smooth: true });
    k.roof(ellipse(r, r, 32), deckY + 7.6, 1.4);
    k.block(0, 0, r * 0.72, r * 0.72, deckY + 7.6);
    k.paint(k.look.neon[1], 0.5, 0, 2.4);
    k.solid.tube(r * 1.01, r * 1.01, 0.4, 0, deckY + 3.6, 0, 32, false);
    k.paint(0xe9ebec, 0.35, 0.5);
    k.solid.tube(2.4, 0.3, 42, 0, b.h, 0, 10);
    k.neon(0, 3);
    for (const y of [8, 16, 24]) k.solid.tube(3.4 - y * 0.06, 3.4 - y * 0.06, 0.5, 0, b.h + y, 0, 16);
    k.paint(0xff2a1c, 0.5, 0, 5);
    k.solid.box(0.9, 0.9, 0.9, 0, b.h + 42, 0);
    void rng;
  },
};
