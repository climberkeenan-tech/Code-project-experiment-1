import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Metres covered by one repeat of the panel, concrete and container textures. */
const TILE = 4;

const _n = new THREE.Vector3();
const _p = new THREE.Vector3();
const _a = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const UP = new THREE.Vector3(0, 1, 0);

/** Matrix for something standing at (x, y, z), turned by yaw then tilted. */
export function at(x, y, z, yaw = 0, tilt = 0, roll = 0) {
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), _q.setFromEuler(_e.set(tilt, yaw, roll, 'YXZ')), new THREE.Vector3(1, 1, 1));
}

/** Scale an outline about a point. */
export const grow = (outline, k, cx = 0, cy = 0) => outline.map(([x, y]) => [cx + (x - cx) * k, cy + (y - cy) * k]);

/** Rectangle with cut corners, counter-clockwise. */
export function chamfered(w, d, c) {
  const x = w / 2;
  const y = d / 2;
  return [[x, -y + c], [x, y - c], [x - c, y], [-x + c, y], [-x, y - c], [-x, -y + c], [-x + c, -y], [x - c, -y]];
}

export const circle = (r, n) => Array.from({ length: n }, (_, i) => [Math.cos((i / n) * Math.PI * 2) * r, Math.sin((i / n) * Math.PI * 2) * r]);

/**
 * Collects building parts by material and merges each material into one mesh.
 * Parts are given in the current building's own space (metres, door facing
 * +Z); `place` moves on to the next building.
 */
export class TownKit {
  constructor() {
    this.parts = new Map();
    this.frame = new THREE.Matrix4();
  }

  place(x, z, yaw, y = 0) {
    this.frame.copy(at(x, y, z, yaw));
  }

  /**
   * @param {string} material
   * @param {THREE.BufferGeometry} geometry
   * @param {THREE.Matrix4} [local]
   * @param {{ uv?: boolean, color?: THREE.Color }} [o] uv: keep the geometry's
   *   own texture coordinates instead of projecting them in metres
   */
  add(material, geometry, local, { uv = false, color } = {}) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
    if (local) g.applyMatrix4(local);
    if (!uv) projectUvs(g);
    if (color) {
      const c = new Float32Array(g.attributes.position.count * 3);
      for (let i = 0; i < c.length; i += 3) color.toArray(c, i);
      g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    }
    g.applyMatrix4(this.frame);
    if (!this.parts.has(material)) this.parts.set(material, []);
    this.parts.get(material).push(g);
  }

  box(material, w, h, d, x, y, z, yaw = 0, tilt = 0, roll = 0) {
    this.add(material, new THREE.BoxGeometry(w, h, d), at(x, y, z, yaw, tilt, roll));
  }

  /** Cylinder standing on (x, y, z), or lying along Z. */
  tube(material, r, length, x, y, z, { top = r, lying = false, sides = 16 } = {}) {
    const g = new THREE.CylinderGeometry(top, r, length, sides);
    if (lying) g.rotateX(Math.PI / 2); else g.translate(0, length / 2, 0);
    g.translate(x, y, z);
    this.add(material, g);
  }

  /** Square bar between two points. */
  beam(material, from, to, size) {
    _a.subVectors(to, from);
    const g = new THREE.BoxGeometry(size, _a.length(), size);
    g.applyQuaternion(_q.setFromUnitVectors(UP, _a.normalize()));
    g.translate((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2);
    this.add(material, g);
  }

  /** An outline (counter-clockwise, seen from +Z) swept from z0 to z1. */
  sweep(material, outline, z0, z1, local) {
    this.add(material, sweep(outline, z0, z1), local, { uv: true });
  }

  /** An outline in plan (x, -z) raised from y0 to y1. */
  raise(material, outline, y0, y1, x = 0, z = 0) {
    this.add(material, sweep(outline, y0, y1).rotateX(-Math.PI / 2).translate(x, 0, z), undefined, { uv: true });
  }

  /** A framed pane facing +Z before `yaw` and `tilt`. */
  window(w, h, x, y, z, yaw = 0, tilt = 0, lit = false) {
    const m = at(x, y, z, yaw, tilt);
    const bar = (bw, bh, bx, by) => this.add('dark', new THREE.BoxGeometry(bw, bh, 0.2).translate(bx, by, 0.02), m.clone());
    bar(w + 0.24, 0.12, 0, h / 2 + 0.06);
    bar(w + 0.24, 0.12, 0, -h / 2 - 0.06);
    bar(0.12, h, -w / 2 - 0.06, 0);
    bar(0.12, h, w / 2 + 0.06, 0);
    if (w > 1.3) bar(0.06, h, 0, 0);
    this.add(lit ? 'litGlass' : 'glass', new THREE.PlaneGeometry(w, h).translate(0, 0, 0.05), m.clone(), { uv: true });
  }

  /** Airlock-style door on the wall plane z, facing +Z. */
  door(z, x = 0, y = 0) {
    this.box('dark', 2.0, 2.7, 0.5, x, y + 1.35, z + 0.05);
    this.box('accent', 1.4, 2.25, 0.16, x, y + 1.2, z + 0.28);
    this.box('dark', 0.05, 2.25, 0.18, x, y + 1.2, z + 0.28);
    this.window(0.3, 0.5, x - 0.36, y + 1.65, z + 0.33, 0, 0, true);
    this.window(0.3, 0.5, x + 0.36, y + 1.65, z + 0.33, 0, 0, true);
    this.box('glow', 1.3, 0.07, 0.08, x, y + 2.52, z + 0.33);
    this.box('dark', 2.3, 0.14, 1.2, x, y + 0.07, z + 0.8);
  }

  railing(x0, z0, x1, z1, y) {
    const a = new THREE.Vector3(x0, y, z0);
    const b = new THREE.Vector3(x1, y, z1);
    const n = Math.max(1, Math.round(a.distanceTo(b) / 1.2));
    for (let i = 0; i <= n; i++) {
      const p = a.clone().lerp(b, i / n);
      this.beam('dark', p, p.clone().setY(y + 1.05), 0.05);
    }
    for (const h of [1.05, 0.55]) this.beam('dark', a.clone().setY(y + h), b.clone().setY(y + h), 0.05);
  }

  /** Dish antenna on a stub, looking along yaw and up by `tilt`. */
  dish(r, x, y, z, yaw, tilt) {
    this.tube('dark', 0.07, r, x, y, z);
    const bowl = [];
    for (let i = 0; i <= 6; i++) bowl.push(new THREE.Vector2((i / 6) * r, (i / 6) ** 2 * r * 0.34));
    const g = new THREE.LatheGeometry(bowl, 20).rotateX(Math.PI / 2);
    this.add('hullTwo', g, at(x, y + r, z, yaw, -tilt));
    const m = at(x, y + r, z, yaw, -tilt);
    const tip = new THREE.Vector3(0, 0, r * 0.72).applyMatrix4(m);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      this.beam('dark', new THREE.Vector3(Math.cos(a) * r * 0.85, Math.sin(a) * r * 0.85, r * 0.25).applyMatrix4(m), tip, 0.03);
    }
    this.box('dark', 0.14, 0.14, 0.14, tip.x, tip.y, tip.z);
  }

  /** @returns {Map<string, THREE.BufferGeometry>} */
  finish() {
    const out = new Map();
    for (const [material, parts] of this.parts) {
      out.set(material, mergeGeometries(parts, false));
      for (const p of parts) p.dispose();
    }
    this.parts.clear();
    return out;
  }
}

/** Solid from a convex outline; texture runs along the sweep, in metres. */
function sweep(outline, z0, z1) {
  const v = [];
  const t = [];
  const tri = (points, uvs) => { points.forEach((p) => v.push(...p)); uvs.forEach((p) => t.push(p[0] / TILE, p[1] / TILE)); };
  let run = 0;
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const A = [a[0], a[1], z0];
    const B = [b[0], b[1], z0];
    const C = [b[0], b[1], z1];
    const D = [a[0], a[1], z1];
    tri([A, B, C], [[z0, run], [z0, run + len], [z1, run + len]]);
    tri([A, C, D], [[z0, run], [z1, run + len], [z1, run]]);
    run += len;
  });
  for (let i = 1; i < outline.length - 1; i++) {
    const [a, b, c] = [outline[0], outline[i], outline[i + 1]];
    tri([[...a, z1], [...b, z1], [...c, z1]], [a, b, c]);
    tri([[...a, z0], [...c, z0], [...b, z0]], [a, c, b]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(t, 2));
  g.computeVertexNormals();
  return g;
}

/** Texture coordinates in metres, projected along each face's main axis. */
function projectUvs(g) {
  const { position, normal } = g.attributes;
  const uv = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i += 3) {
    _n.set(0, 0, 0);
    for (let k = 0; k < 3; k++) _n.add(_p.fromBufferAttribute(normal, i + k));
    const ax = Math.abs(_n.x);
    const ay = Math.abs(_n.y);
    const az = Math.abs(_n.z);
    for (let k = 0; k < 3; k++) {
      _p.fromBufferAttribute(position, i + k);
      const [u, w] = ay > ax && ay > az ? [_p.x, _p.z] : ax > az ? [_p.z, _p.y] : [_p.x, _p.y];
      uv[(i + k) * 2] = u / TILE;
      uv[(i + k) * 2 + 1] = w / TILE;
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}
