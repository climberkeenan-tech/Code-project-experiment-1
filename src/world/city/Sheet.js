import * as THREE from 'three';

/**
 * Growing lists of triangles for one material. Parts are given in the frame
 * of whatever is being built (`frame`: metres, y up); everything ends up in
 * one geometry in city space.
 */

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();

export class Sheet {
  /** @param {Record<string, number>} extra names and sizes of extra attributes */
  constructor(extra = {}) {
    this.pos = [];
    this.nrm = [];
    this.index = [];
    this.extra = Object.entries(extra).map(([name, size]) => ({ name, size, data: [] }));
    this.now = Object.fromEntries(this.extra.map((e) => [e.name, new Array(e.size).fill(0)]));
    this.frame = new THREE.Matrix4();
  }

  get count() { return this.pos.length / 3; }

  /** Set an extra attribute for the vertices that follow. */
  set(name, ...values) {
    this.now[name] = values;
    return this;
  }

  vertex(x, y, z, nx, ny, nz, over) {
    const e = this.frame.elements;
    this.pos.push(e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]);
    this.nrm.push(e[0] * nx + e[4] * ny + e[8] * nz, e[1] * nx + e[5] * ny + e[9] * nz, e[2] * nx + e[6] * ny + e[10] * nz);
    for (const { name, size, data } of this.extra) {
      const v = over?.[name] ?? this.now[name];
      for (let i = 0; i < size; i++) data.push(v[i]);
    }
    return this.count - 1;
  }

  /** Flat quad a b c d, counter-clockwise from outside. `uv`: [u0, v0, u1, v1]. */
  quad(a, b, c, d, uv = [0, 0, 1, 1]) {
    _a.fromArray(b).sub(_c.fromArray(a));
    _b.fromArray(d).sub(_c);
    _a.cross(_b).normalize();
    const n = [_a.x, _a.y, _a.z];
    const has = 'uv' in this.now;
    const put = (p, u, v) => this.vertex(p[0], p[1], p[2], n[0], n[1], n[2], has ? { uv: [u, v] } : undefined);
    const i = put(a, uv[0], uv[1]);
    put(b, uv[2], uv[1]);
    put(c, uv[2], uv[3]);
    put(d, uv[0], uv[3]);
    this.index.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }

  /** Box by centre of its base; `skip` leaves out faces: any of 'b', 't'. */
  box(w, h, d, x, y, z, yaw = 0, skip = 'b') {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const p = (sx, sy, sz) => {
      const px = sx * w / 2;
      const pz = sz * d / 2;
      return [x + c * px + s * pz, y + (sy > 0 ? h : 0), z - s * px + c * pz];
    };
    const P = [p(-1, 0, 1), p(1, 0, 1), p(1, 0, -1), p(-1, 0, -1), p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1), p(-1, 1, -1)];
    this.quad(P[0], P[1], P[5], P[4], [0, 0, w, h]);
    this.quad(P[1], P[2], P[6], P[5], [0, 0, d, h]);
    this.quad(P[2], P[3], P[7], P[6], [0, 0, w, h]);
    this.quad(P[3], P[0], P[4], P[7], [0, 0, d, h]);
    if (!skip.includes('t')) this.quad(P[4], P[5], P[6], P[7], [0, 0, w, d]);
    if (!skip.includes('b')) this.quad(P[3], P[2], P[1], P[0], [0, 0, w, d]);
  }

  /** Upright cylinder or cone standing at (x, y, z). */
  tube(r0, r1, h, x, y, z, sides = 10, cap = true) {
    const ring = (r, yy) => Array.from({ length: sides }, (_, i) => {
      const a = (i / sides) * Math.PI * 2;
      return [x + Math.cos(a) * r, yy, z - Math.sin(a) * r];
    });
    const lo = ring(r0, y);
    const hi = ring(r1, y + h);
    const slope = (r0 - r1) / h;
    const base = this.count;
    for (let i = 0; i <= sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const k = 1 / Math.hypot(1, slope);
      const u = (i / sides) * Math.PI * 2 * r0;
      const over = 'uv' in this.now ? [{ uv: [u, 0] }, { uv: [u, h] }] : [];
      this.vertex(...lo[i % sides], Math.cos(a) * k, slope * k, -Math.sin(a) * k, over[0]);
      this.vertex(...hi[i % sides], Math.cos(a) * k, slope * k, -Math.sin(a) * k, over[1]);
      if (i < sides) this.index.push(base + i * 2, base + i * 2 + 2, base + i * 2 + 3, base + i * 2, base + i * 2 + 3, base + i * 2 + 1);
    }
    if (cap && r1 > 0.01) this.cap(hi.map((p) => [p[0], p[2]]), y + h);
  }

  /** Bar of square section between two points. */
  beam(a, b, size) {
    _a.fromArray(b).sub(_b.fromArray(a));
    const len = _a.length();
    _a.divideScalar(len);
    _b.set(Math.abs(_a.y) > 0.9 ? 1 : 0, Math.abs(_a.y) > 0.9 ? 0 : 1, 0).cross(_a).normalize().multiplyScalar(size / 2);
    _c.crossVectors(_a, _b);
    const bb = _b.clone();
    const cc = _c.clone();
    const q = (p, s, t) => [p[0] + bb.x * s + cc.x * t, p[1] + bb.y * s + cc.y * t, p[2] + bb.z * s + cc.z * t];
    const C = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (let i = 0; i < 4; i++) {
      const [s0, t0] = C[i];
      const [s1, t1] = C[(i + 1) % 4];
      this.quad(q(a, s0, t0), q(a, s1, t1), q(b, s1, t1), q(b, s0, t0), [0, 0, size, len]);
    }
    this.quad(q(b, -1, -1), q(b, 1, -1), q(b, 1, 1), q(b, -1, 1));
  }

  /** Flat lid over a convex outline [[x, z], …] running anticlockwise seen from above. */
  cap(outline, y, slope = null) {
    const n = outline.length;
    const base = this.count;
    const has = 'uv' in this.now;
    for (const [x, z] of outline) this.vertex(x, slope ? y + slope(x, z) : y, z, 0, 1, 0, has ? { uv: [x, z] } : undefined);
    for (let i = 1; i + 1 < n; i++) this.index.push(base, base + i, base + i + 1);
  }

  /**
   * Walls through a stack of outlines with equally many points, anticlockwise
   * seen from above. `uv` runs in metres: around the wall, and height.
   * @param {Array<{ y: number, pts: number[][] }>} rings
   * @param {{ smooth?: boolean, u0?: number }} [o]
   */
  loft(rings, { smooth = false, u0 = 0 } = {}) {
    const n = rings[0].pts.length;
    const has = 'uv' in this.now;
    // Distance around the widest ring, so windows line up from floor to floor.
    const wide = rings.reduce((a, b) => (span(b.pts) > span(a.pts) ? b : a)).pts;
    const us = [u0];
    for (let i = 0; i < n; i++) us.push(us[i] + Math.hypot(wide[(i + 1) % n][0] - wide[i][0], wide[(i + 1) % n][1] - wide[i][1]));
    const out = (pts, i) => {
      const p = pts[(i + n - 1) % n];
      const q = pts[(i + 1) % n];
      const dx = q[0] - p[0];
      const dz = q[1] - p[1];
      const l = Math.hypot(dx, dz) || 1;
      return [-dz / l, dx / l];
    };
    for (let r = 0; r + 1 < rings.length; r++) {
      const A = rings[r];
      const B = rings[r + 1];
      const rise = B.y - A.y;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const a = A.pts[i];
        const b = A.pts[j];
        const c = B.pts[j];
        const d = B.pts[i];
        let na;
        let nb;
        let nc;
        let nd;
        if (smooth) {
          const tip = (spanAt(A.pts, i) - spanAt(B.pts, i)) / rise;
          const nn = (pts, k) => { const o = out(pts, k); const l = Math.hypot(1, tip); return [o[0] / l, tip / l, o[1] / l]; };
          na = nn(A.pts, i); nb = nn(A.pts, j); nc = nn(B.pts, j); nd = nn(B.pts, i);
        } else {
          _a.set(b[0] - a[0], 0, b[1] - a[1]);
          _b.set(d[0] - a[0], rise, d[1] - a[1]);
          _a.cross(_b).normalize();
          na = nb = nc = nd = [_a.x, _a.y, _a.z];
        }
        const k = this.vertex(a[0], A.y, a[1], ...na, has ? { uv: [us[i], A.y] } : undefined);
        this.vertex(b[0], A.y, b[1], ...nb, has ? { uv: [us[i + 1], A.y] } : undefined);
        this.vertex(c[0], B.y, c[1], ...nc, has ? { uv: [us[i + 1], B.y] } : undefined);
        this.vertex(d[0], B.y, d[1], ...nd, has ? { uv: [us[i], B.y] } : undefined);
        this.index.push(k, k + 1, k + 2, k, k + 2, k + 3);
      }
    }
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    for (const { name, size, data } of this.extra) g.setAttribute(name, new THREE.Float32BufferAttribute(data, size));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.index, 1) : new THREE.Uint16BufferAttribute(this.index, 1));
    g.computeBoundingSphere();
    return g;
  }
}

const span = (pts) => pts.reduce((s, p, i) => s + Math.hypot(p[0] - pts[(i + 1) % pts.length][0], p[1] - pts[(i + 1) % pts.length][1]), 0);
const spanAt = (pts, i) => Math.hypot(pts[i][0], pts[i][1]);

/** Outlines, anticlockwise seen from above (z towards the viewer). */
export const rect = (w, d, x = 0, z = 0) => [[x - w / 2, z + d / 2], [x + w / 2, z + d / 2], [x + w / 2, z - d / 2], [x - w / 2, z - d / 2]];

export function rounded(w, d, r, steps = 3, x = 0, z = 0) {
  const out = [];
  r = Math.min(r, w / 2 - 0.01, d / 2 - 0.01);
  for (const [sx, sz, a0] of [[1, 1, -Math.PI / 2], [1, -1, 0], [-1, -1, Math.PI / 2], [-1, 1, Math.PI]]) {
    for (let i = 0; i <= steps; i++) {
      const a = a0 + (i / steps) * (Math.PI / 2);
      out.push([x + sx * (w / 2 - r) + Math.cos(a) * r, z + sz * (d / 2 - r) - Math.sin(a) * r]);
    }
  }
  return out;
}

export const ellipse = (rx, rz, n, turn = 0) => Array.from({ length: n }, (_, i) => {
  const a = (i / n) * Math.PI * 2 + turn;
  return [Math.cos(a) * rx, -Math.sin(a) * rz];
});

export const turned = (pts, a, k = 1) => pts.map(([x, z]) => [(x * Math.cos(a) + z * Math.sin(a)) * k, (-x * Math.sin(a) + z * Math.cos(a)) * k]);
