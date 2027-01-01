import * as THREE from 'three';

/**
 * Grows plant geometry from scanned parts.
 *
 * Trees are a tapered, flared trunk plus cards that each carry a photo-real
 * branch (see public/textures/plants). Cards are folded along the stem and
 * bend under their own weight, so a crown has depth from every side. This is
 * how film and game foliage is usually made: a 20 m fir costs about 3,000
 * triangles where its scan costs 7.8 million.
 *
 * Every builder returns `{ bark?, leaf? }` BufferGeometry. Leaf and bark both
 * carry a grey vertex colour holding baked occlusion (dark crown core).
 */

const UP = new THREE.Vector3(0, 1, 0);

export function seeded(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Mesher {
  constructor() {
    this.pos = []; this.nor = []; this.uv = []; this.col = []; this.idx = [];
  }

  vertex(p, n, u, v, shade) {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    this.uv.push(u, v);
    this.col.push(shade, shade, shade);
    return this.pos.length / 3 - 1;
  }

  /** Tube through `points` with per-point `radii`; bark tiles every `tile` m. */
  tube(points, radii, sides, { tile = 1, lobes = 0, shade = () => 1, seed = 0 } = {}) {
    const rings = [];
    const t = new THREE.Vector3();
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const p = new THREE.Vector3();
    const n = new THREE.Vector3();
    let length = 0;
    const around = Math.max(1, Math.round((radii[0] * Math.PI * 2) / tile));
    points.forEach((c, k) => {
      const prev = points[Math.max(0, k - 1)];
      const next = points[Math.min(points.length - 1, k + 1)];
      t.subVectors(next, prev).normalize();
      if (k > 0) length += c.distanceTo(points[k - 1]);
      a.set(1, 0, 0).addScaledVector(t, -t.x);
      if (a.lengthSq() < 0.05) a.set(0, 0, 1).addScaledVector(t, -t.z);
      a.normalize();
      b.crossVectors(t, a);
      const ring = [];
      for (let s = 0; s <= sides; s++) {
        const ang = (s / sides) * Math.PI * 2;
        n.copy(a).multiplyScalar(Math.cos(ang)).addScaledVector(b, Math.sin(ang));
        // Root flare lobes fade out with height.
        const lobe = lobes * Math.exp(-c.y * 2.2) * (0.5 + 0.5 * Math.sin(ang * 4 + seed));
        p.copy(c).addScaledVector(n, radii[k] * (1 + lobe));
        ring.push(this.vertex(p, n, (s / sides) * around, length / tile, shade(c)));
      }
      rings.push(ring);
    });
    for (let k = 0; k < rings.length - 1; k++) {
      for (let s = 0; s < sides; s++) {
        const [q, r] = [rings[k], rings[k + 1]];
        this.idx.push(q[s], q[s + 1], r[s], q[s + 1], r[s + 1], r[s]);
      }
    }
  }

  /**
   * A branch card: stem runs from `base` along `dir`, folded down either side
   * of the stem by `fold` and sagging by `droop` × length at the tip.
   */
  card({ base, dir, face, length, width, cell, cells, segments = 2, fold = 0.35, droop = 0, normalAt, shade }) {
    const side = new THREE.Vector3().crossVectors(dir, face).normalize();
    const n = new THREE.Vector3().crossVectors(side, dir).normalize();
    const p = new THREE.Vector3();
    const rows = [];
    for (let k = 0; k <= segments; k++) {
      const t = k / segments;
      const row = [];
      for (const s of fold ? [-1, 0, 1] : [-1, 1]) {
        p.copy(base).addScaledVector(dir, length * t)
          .addScaledVector(UP, -droop * length * t * t)
          .addScaledVector(side, s * width * 0.5 * Math.cos(fold))
          .addScaledVector(n, -Math.abs(s) * width * 0.5 * Math.sin(fold));
        row.push(this.vertex(
          p, normalAt(p, n), (cell + 0.5 + s * 0.495) / cells, 0.003 + t * 0.99, shade(p, t),
        ));
      }
      rows.push(row);
    }
    for (let k = 0; k < segments; k++) {
      for (let s = 0; s < rows[0].length - 1; s++) {
        const [q, r] = [rows[k], rows[k + 1]];
        this.idx.push(q[s], q[s + 1], r[s], q[s + 1], r[s + 1], r[s]);
      }
    }
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

/** Gently wandering trunk centreline. */
function trunkPath(height, rings, wander, rand) {
  const px = rand() * 6.28;
  const pz = rand() * 6.28;
  const at = (y) => new THREE.Vector3(
    Math.sin(y * 0.33 + px) * wander * (y / height) - Math.sin(px) * wander * (y / height) * 0.5,
    y,
    Math.sin(y * 0.27 + pz) * wander * (y / height),
  );
  const ys = [];
  for (let k = 0; k <= rings; k++) ys.push(height * (k / rings) ** 1.5);
  return { at, ys };
}

/**
 * Fir / spruce. `crown` is where living branches start (0 = ground, as on a
 * lone tree; 0.45 = tall bare trunk, as in dense forest).
 * @param {{ seed: number, height: number, crown: number, reach?: number, dead?: boolean, detail: 0|1,
 *   whorls?: number, boughs?: number, fill?: number }} o whorls of boughs up
 *   the trunk; fill is the chance of hanging twigs under each
 */
export function buildConifer({ seed, height, crown, reach = 0.17, dead = false, detail, whorls, boughs, fill = 0.62 }) {
  const rand = seeded(seed);
  const wood = new Mesher();
  const leaf = new Mesher();
  const near = detail === 0;
  const baseR = height * 0.0125 + 0.05;
  const path = trunkPath(height, near ? 11 : 4, height * 0.012, rand);
  const radiusAt = (y) => baseR * (1 - 0.94 * (y / height)) * (1 + 0.75 * Math.exp(-y * 1.9));
  const buried = [new THREE.Vector3(0, -0.5, 0), ...path.ys.map(path.at)];
  wood.tube(buried, buried.map((p) => radiusAt(Math.max(0, p.y))), near ? 10 : 5, {
    tile: 1.1, lobes: near ? 0.55 : 0, seed,
    shade: (p) => 0.72 + 0.28 * Math.min(1, p.y / 1.2) - (p.y > height * crown ? 0.2 : 0),
  });

  // Dead snapped branches on the shaded lower trunk.
  if (near) {
    const stubs = dead ? 34 : Math.round(height * crown * 2.2);
    for (let k = 0; k < stubs; k++) {
      const y = height * (dead ? 0.15 + rand() * 0.8 : 0.1 + rand() * crown);
      const ang = rand() * 6.28;
      const len = (0.35 + rand() * 1.1) * (dead ? 1.5 * (1.1 - y / height) : 1);
      const a = path.at(y);
      const b = a.clone().add(new THREE.Vector3(
        Math.cos(ang) * len, (rand() - 0.62) * len * 0.6, Math.sin(ang) * len,
      ));
      wood.tube([a, b], [0.022, 0.004], 3, { tile: 1, shade: () => 0.6 });
    }
  }
  if (dead) return { bark: wood.build() };

  const crownY = height * crown;
  const crownH = height - crownY;
  const radial = new THREE.Vector3();
  const normalAt = (p, n) => {
    const axis = path.at(Math.max(0, Math.min(height, p.y)));
    radial.set(p.x - axis.x, 0, p.z - axis.z);
    const d = radial.length();
    radial.multiplyScalar(1 / Math.max(d, 0.05)).multiplyScalar(0.75);
    radial.y = 0.62;
    return radial.addScaledVector(n, 0.75).normalize().clone();
  };
  const maxReach = height * reach;
  const shadeAt = (p) => {
    const axis = path.at(Math.max(0, Math.min(height, p.y)));
    const out = Math.hypot(p.x - axis.x, p.z - axis.z) / Math.max(0.3, maxReach);
    return 0.42 + 0.58 * Math.min(1, out * 1.5 + 0.35 * ((p.y - crownY) / crownH));
  };

  const spacing = crownH / (whorls ?? (near ? 21 : 11));
  let turn = rand() * 6.28;
  for (let y = crownY; y < height - 0.1; y += spacing * (0.8 + rand() * 0.4)) {
    const t = (y - crownY) / crownH;
    // Longest about a fifth of the way up; lower, shaded boughs are thinner.
    const profile = Math.min(1, 0.62 + t * 2.0) * (1 - t) ** 0.82 + 0.05;
    const count = boughs ?? (near ? 5 + Math.round(rand() * 1.5) : 4);
    turn += 0.9;
    for (let k = 0; k < count; k++) {
      const ang = turn + (k / count) * 6.283 + (rand() - 0.5) * 0.6;
      const length = maxReach * profile * (0.78 + rand() * 0.4) * 1.22;
      const pitch = -0.28 + t * 0.95 + (rand() - 0.5) * 0.22;
      const dir = new THREE.Vector3(
        Math.cos(ang) * Math.cos(pitch), Math.sin(pitch), Math.sin(ang) * Math.cos(pitch),
      );
      const roll = (rand() - 0.5) * 0.7;
      const face = UP.clone().applyAxisAngle(dir, roll);
      const droop = 0.16 + (1 - t) * 0.16;
      const cell = Math.floor(rand() * 3);
      const width = length * (near ? 0.56 : 0.72);
      const base = path.at(y);
      leaf.card({
        base, dir, face, length, width, cell, cells: 4, segments: near ? 3 : 1,
        fold: 0.42, droop, normalAt, shade: shadeAt,
      });
      // Hanging twigs under the bough close the gaps seen from the side.
      if (rand() < (near ? fill : fill * 0.65)) {
        leaf.card({
          base, dir, face: UP.clone().applyAxisAngle(dir, 1.35 + rand() * 0.4), length: length * 0.92,
          width: width * 0.72, cell: (cell + 1) % 3, cells: 4, segments: near ? 2 : 1,
          fold: 0, droop: droop * 1.15, normalAt, shade: shadeAt,
        });
      }
    }
  }
  // Leader shoot.
  for (let k = 0; k < 2; k++) {
    leaf.card({
      base: path.at(height * 0.955), dir: UP, face: new THREE.Vector3(Math.cos(k * 1.57), 0, Math.sin(k * 1.57)),
      length: height * 0.085, width: height * 0.045, cell: 3, cells: 4, segments: 1, fold: 0,
      normalAt, shade: () => 1,
    });
  }
  return { bark: wood.build(), leaf: leaf.build() };
}

/**
 * Broadleaf: limbs fan out of the trunk into an egg-shaped crown whose shell
 * is filled with leafy branch cards.
 * @param {{ seed: number, height: number, spread?: number, crown?: number, detail: 0|1 }} o
 */
export function buildBroadleaf({ seed, height, spread = 0.36, crown = 0.3, detail }) {
  const rand = seeded(seed);
  const wood = new Mesher();
  const leaf = new Mesher();
  const near = detail === 0;
  const baseR = height * 0.02 + 0.06;
  const forkY = height * (crown + 0.12);
  const path = trunkPath(height * 0.8, near ? 9 : 4, height * 0.03, rand);
  const centre = new THREE.Vector3(0, height * (crown + (1 - crown) * 0.52), 0);
  const rx = height * spread;
  const ry = height * (1 - crown) * 0.5;
  const radiusAt = (y) => baseR * (1 - 0.8 * (y / (height * 0.8))) * (1 + 0.8 * Math.exp(-y * 2.1));
  const trunk = [new THREE.Vector3(0, -0.5, 0), ...path.ys.map(path.at)];
  wood.tube(trunk, trunk.map((p) => radiusAt(Math.max(0, p.y))), near ? 10 : 5, {
    tile: 1.0, lobes: near ? 0.5 : 0, seed,
    shade: (p) => 0.72 + 0.28 * Math.min(1, p.y / 1.2) - (p.y > forkY ? 0.3 : 0),
  });

  const limbs = [];
  const limbCount = near ? 9 : 5;
  for (let k = 0; k < limbCount; k++) {
    const ang = k * 2.399 + rand() * 0.5;
    const y0 = height * (crown * 0.85 + (0.68 - crown * 0.85) * (k / limbCount));
    const start = path.at(y0);
    const lift = 0.1 + 0.75 * (k / limbCount);
    const end = new THREE.Vector3(
      Math.cos(ang) * rx * 0.72 * (1 - lift * 0.45), centre.y + ry * (lift - 0.25), Math.sin(ang) * rx * 0.72 * (1 - lift * 0.45),
    );
    const mid = start.clone().lerp(end, 0.5);
    mid.y -= height * 0.02;
    mid.x += (rand() - 0.5) * height * 0.04;
    mid.z += (rand() - 0.5) * height * 0.04;
    const points = [start, mid, end];
    const r0 = radiusAt(y0) * 0.55;
    wood.tube(points, [r0, r0 * 0.6, r0 * 0.2], near ? 6 : 3, { tile: 1, shade: () => 0.62 });
    limbs.push(points);
  }

  const normal = new THREE.Vector3();
  const normalAt = (p, n) => {
    normal.set((p.x - centre.x) / rx, (p.y - centre.y) / ry + 0.25, (p.z - centre.z) / rx).normalize();
    return normal.addScaledVector(n, n.dot(normal) < 0 ? -0.4 : 0.4).normalize().clone();
  };
  const shadeAt = (p) => {
    const d = Math.hypot((p.x - centre.x) / rx, (p.y - centre.y) / ry, (p.z - centre.z) / rx);
    return 0.34 + 0.66 * Math.min(1, Math.max(0, d - 0.35) * 1.35) * (0.72 + 0.28 * Math.min(1, (p.y - centre.y) / ry * 0.5 + 0.5));
  };
  const clusters = near ? 165 : 62;
  const size = height * (near ? 0.155 : 0.235);
  const base = new THREE.Vector3();
  for (let k = 0; k < clusters; k++) {
    const u = 1 - (2 * (k + 0.5)) / clusters;
    const ang = k * 2.39996 + rand() * 0.4;
    const shell = 0.58 + 0.34 * Math.sqrt(rand());
    const r = Math.sqrt(1 - u * u);
    // Uneven radius gives the crown separate masses with sky between them.
    const lump = 0.86 + 0.2 * Math.sin(ang * 3 + seed) * Math.sin(u * 5 + seed * 1.7);
    const out = new THREE.Vector3(Math.cos(ang) * r, u, Math.sin(ang) * r);
    if (u < -0.82) continue;
    base.set(centre.x + out.x * rx * shell * lump, centre.y + u * ry * shell, centre.z + out.z * rx * shell * lump);
    const dir = out.clone().multiplyScalar(0.75).add(new THREE.Vector3((rand() - 0.5) * 0.9, 0.28 + rand() * 0.4, (rand() - 0.5) * 0.9)).normalize();
    const face = new THREE.Vector3(rand() - 0.5, rand() - 0.2, rand() - 0.5).normalize();
    const length = size * (0.8 + rand() * 0.45);
    const start = base.clone().addScaledVector(dir, -length * 0.35);
    for (let c = 0; c < 2; c++) {
      leaf.card({
        base: start, dir, face: face.clone().applyAxisAngle(dir, c * 1.45), length, width: length,
        cell: Math.floor(rand() * 3), cells: 4, segments: 1, fold: near ? 0.3 : 0, droop: 0.08,
        normalAt, shade: shadeAt,
      });
    }
    if (near && k % 3 === 0) {
      let best = limbs[0][2];
      let bestD = Infinity;
      for (const l of limbs) for (const q of l) { const d = q.distanceToSquared(start); if (d < bestD) { bestD = d; best = q; } }
      wood.tube([best, start.clone().lerp(best, 0.45).add(new THREE.Vector3(0, -0.1, 0)), start], [0.035, 0.022, 0.01], 3, { shade: () => 0.55 });
    }
  }
  return { bark: wood.build(), leaf: leaf.build() };
}

/** Leafy shrub: branch cards fanning out of one root. */
export function buildBush({ seed, height, cards = 15 }) {
  const rand = seeded(seed);
  const leaf = new Mesher();
  const normalAt = (p, n) => new THREE.Vector3(p.x, p.y * 0.6 + height * 0.35, p.z).normalize()
    .addScaledVector(n, 0.3).normalize();
  for (let k = 0; k < cards; k++) {
    const ang = k * 2.4 + rand();
    const lean = 0.18 + 0.95 * Math.sqrt((k + 0.5) / cards);
    const dir = new THREE.Vector3(Math.cos(ang) * Math.sin(lean), Math.cos(lean), Math.sin(ang) * Math.sin(lean));
    const length = height * (0.85 + rand() * 0.35);
    leaf.card({
      base: new THREE.Vector3((rand() - 0.5) * 0.25 * height, -0.06, (rand() - 0.5) * 0.25 * height),
      dir, face: new THREE.Vector3(-Math.sin(ang), rand() * 0.6, Math.cos(ang)).normalize(),
      length, width: length, cell: k % 4, cells: 4, segments: 2, fold: 0.3, droop: 0.1 + lean * 0.12,
      normalAt, shade: (p) => 0.4 + 0.6 * Math.min(1, Math.hypot(p.x, p.y, p.z) / height),
    });
  }
  return { leaf: leaf.build() };
}

/** UV rectangles of the four fronds in the fern scan (u0, u1, base v, tip v). */
const FRONDS = [
  [0.075, 0.255, 0.07, 0.895], [0.325, 0.445, 0.24, 0.965], [0.56, 0.69, 0.485, 0.975], [0.715, 0.875, 0.235, 0.9],
];

/** Fern: a rosette of arching fronds. */
export function buildFern({ seed, fronds = 11, length = 0.62 }) {
  const rand = seeded(seed);
  const mesh = new Mesher();
  const p = new THREE.Vector3();
  for (let k = 0; k < fronds; k++) {
    const ang = k * 2.4 + rand() * 0.7;
    const inner = k / fronds;
    const len = length * (1.12 - inner * 0.45) * (0.85 + rand() * 0.3);
    const rise = 0.62 + inner * 0.62 + (rand() - 0.5) * 0.2;
    const [u0, u1, v0, v1] = FRONDS[Math.floor(rand() * 4)];
    const half = len * ((u1 - u0) / (v1 - v0)) * 0.55;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const rows = [];
    let x = 0.015;
    let y = -0.02;
    const segs = 5;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const pitch = rise - t * (1.55 + (1 - inner) * 0.5);
      if (s) { x += Math.cos(pitch) * (len / segs); y += Math.sin(pitch) * (len / segs); }
      const row = [];
      for (const side of [-1, 0, 1]) {
        p.set(ca * x - sa * side * half, y - Math.abs(side) * half * 0.35, sa * x + ca * side * half);
        const n = new THREE.Vector3(-Math.sin(pitch) * ca, Math.cos(pitch), -Math.sin(pitch) * sa)
          .add(new THREE.Vector3(-sa * side * 0.45, 0.35, ca * side * 0.45)).normalize();
        row.push(mesh.vertex(p, n, (u0 + u1) / 2 + side * (u1 - u0) / 2, v0 + (v1 - v0) * t, 0.38 + 0.62 * Math.min(1, t * 2.1)));
      }
      rows.push(row);
    }
    for (let s = 0; s < segs; s++) {
      for (let c = 0; c < 2; c++) {
        const [q, r] = [rows[s], rows[s + 1]];
        mesh.idx.push(q[c], q[c + 1], r[c], q[c + 1], r[c + 1], r[c]);
      }
    }
  }
  return { leaf: mesh.build() };
}

/** Wildflower / tall-grass / nettle clump: crossed cards of one atlas cell. */
export function buildWeed({ cell, height }) {
  const mesh = new Mesher();
  for (let k = 0; k < 3; k++) {
    const ang = k * 1.047 + 0.3;
    mesh.card({
      base: new THREE.Vector3(Math.sin(ang) * 0.02, -0.02, Math.cos(ang) * 0.02), dir: UP,
      face: new THREE.Vector3(Math.cos(ang), 0, Math.sin(ang)), length: height, width: height / 2,
      cell, cells: 8, segments: 2, fold: 0, droop: 0,
      normalAt: (p, n) => new THREE.Vector3(0, 1, 0).addScaledVector(n, 0.35).normalize(),
      shade: (p, t) => 0.5 + 0.5 * Math.min(1, t * 4),
    });
  }
  return { leaf: mesh.build() };
}

/**
 * A square patch of grass blades, `size` metres across.
 * Attributes: aBlade (rank, height fraction, phase) and aBladeRoot (x, z).
 */
export function buildGrassPatch({ seed, size, blades, height, width, segments }) {
  const rand = seeded(seed);
  const pos = [];
  const nor = [];
  const blade = [];
  const root = [];
  const idx = [];
  const side = Math.ceil(Math.sqrt(blades));
  for (let b = 0; b < blades; b++) {
    const rx = (((b % side) + rand()) / side - 0.5) * size * 1.04;
    const rz = ((Math.floor(b / side) + rand()) / side - 0.5) * size * 1.04;
    const ang = rand() * 6.283;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const h = height * (0.5 + rand() * 0.65);
    const w = width * (0.7 + rand() * 0.6);
    const lean = (0.12 + rand() * 0.55) * h;
    // Neighbouring ranks must not sit next to each other, or density changes
    // would clear the patch from one corner.
    const rank = rand();
    const phase = rand();
    const first = pos.length / 3;
    for (let s = 0; s <= segments; s++) {
      const t = s / segments;
      const half = (w / 2) * (1 - t) ** 0.7;
      const out = lean * t * t;
      const y = h * (t - 0.22 * t * t * (lean / h));
      const nx = ca * 0.55;
      const nz = sa * 0.55;
      for (const e of s === segments ? [0] : [-1, 1]) {
        pos.push(rx + ca * out - sa * half * e, y - 0.03, rz + sa * out + ca * half * e);
        // Rounded across the blade, biased upward so turf lights evenly.
        nor.push(nx - sa * e * 0.35, 0.95, nz + ca * e * 0.35);
        blade.push(rank, t, phase);
        root.push(rx, rz);
      }
    }
    for (let s = 0; s < segments; s++) {
      const q = first + s * 2;
      if (s === segments - 1) idx.push(q, q + 1, q + 2);
      else idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('aBlade', new THREE.Float32BufferAttribute(blade, 3));
  g.setAttribute('aBladeRoot', new THREE.Float32BufferAttribute(root, 2));
  g.setIndex(idx);
  return g;
}
