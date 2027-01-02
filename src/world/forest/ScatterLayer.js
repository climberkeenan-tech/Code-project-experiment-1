import * as THREE from 'three';

/**
 * Streams instanced plants (or rocks) over a planet in small surface tiles.
 *
 * The planet is cut into a fixed grid of tiles on a cube-sphere. Tiles within
 * `radius` of the viewer are generated a few per frame, nearest first; each
 * emits instances into shared pools and gives them back when it drops out of
 * range. A tile's contents depend only on its grid address, so the same plants
 * are always found in the same place.
 *
 * The plant shader fades instances in and out by distance, so nothing has to
 * be regenerated as the viewer walks. What is regenerated, every frame, is the
 * short list of instances worth drawing: `cull` keeps the ones on screen for
 * the picture and, separately, the ones inside the shadow box for shadows.
 */

const FACES = [
  [[1, 0, 0], [0, 0, -1], [0, 1, 0]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
  [[0, 1, 0], [1, 0, 0], [0, 0, -1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
  [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
].map((f) => f.map((v) => new THREE.Vector3(...v)));

const QUARTER = Math.PI / 4;
const _v = new THREE.Vector3();
const _zero = new THREE.Matrix4().makeScale(0, 0, 0);

/** Equal-angle cube-sphere address → unit direction. */
function addressToDir(face, a, b, target) {
  const [n, u, v] = FACES[face];
  return target.copy(n).addScaledVector(u, Math.tan(a * QUARTER))
    .addScaledVector(v, Math.tan(b * QUARTER)).normalize();
}

/** Does a planet-local point lie in the tile (face, i, j)? */
function inTile(pos, face, i, j, divisions) {
  const [n, u, v] = FACES[face];
  const d = pos.dot(n);
  if (d <= 0) return false;
  const a = (Math.atan(pos.dot(u) / d) / QUARTER + 1) * 0.5 * divisions;
  const b = (Math.atan(pos.dot(v) / d) / QUARTER + 1) * 0.5 * divisions;
  return Math.floor(a) === i && Math.floor(b) === j;
}

/** mulberry32 stream seeded from a tile address. */
function tileRandom(face, i, j, seed) {
  let h = (Math.imul(face + 1, 374761393) + Math.imul(i, 668265263)
    + Math.imul(j, 1274126177) + seed) | 0;
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  let a = h ^ (h >>> 16);
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** GPU-side copy of some of a pool's instances, and the meshes drawing them. */
class InstanceView {
  constructor(parts, group, capacity, setup) {
    this.group = group;
    this.meshes = parts.map((part) => {
      // Each mesh needs its own geometry wrapper to carry `aInst`; the vertex
      // buffers themselves stay shared.
      const geometry = new THREE.BufferGeometry();
      for (const [name, attr] of Object.entries(part.geometry.attributes)) {
        geometry.setAttribute(name, attr);
      }
      geometry.setIndex(part.geometry.index);
      const mesh = new THREE.InstancedMesh(geometry, part.material, 1);
      mesh.frustumCulled = false;
      if (part.depthMaterial) mesh.customDepthMaterial = part.depthMaterial;
      setup(mesh);
      group.add(mesh);
      return mesh;
    });
    this.count = 0;
    this.resize(capacity);
  }

  resize(capacity) {
    const buffer = (size) => new THREE.InstancedBufferAttribute(new Float32Array(capacity * size), size)
      .setUsage(THREE.DynamicDrawUsage);
    // Frees the old matrix buffer. The geometry is left alone: disposing it
    // would also drop vertex buffers that other views are drawing from.
    if (this.matrix) for (const mesh of this.meshes) mesh.dispose();
    this.matrix = buffer(16);
    this.data = buffer(4);
    this.capacity = capacity;
    for (const mesh of this.meshes) {
      mesh.instanceMatrix = this.matrix;
      mesh.geometry.setAttribute('aInst', this.data);
    }
  }

  commit(count) {
    this.count = count;
    for (const mesh of this.meshes) mesh.count = count;
    if (!count) return;
    for (const attr of [this.matrix, this.data]) {
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, count * attr.itemSize);
      attr.needsUpdate = true;
    }
  }

  dispose() {
    for (const mesh of this.meshes) {
      this.group.remove(mesh);
      mesh.dispose();
      // The wrapper only; part geometry and materials belong to the caller.
      mesh.geometry.dispose();
    }
  }
}

/** A growable set of instances of one model. */
class InstancePool {
  constructor(parts, group, { castShadow, receiveShadow, draw = true, capacity = 128 }) {
    this.capacity = capacity;
    this.used = 0;
    this.free = [];
    this.matrix = new Float32Array(capacity * 16);
    this.data = new Float32Array(capacity * 4);
    /** Bounding sphere per slot: xyz, radius (negative when the slot is free). */
    this.sphere = new Float32Array(capacity * 4);
    this.radius = 0;
    for (const part of parts) {
      part.geometry.computeBoundingBox();
      const { min, max } = part.geometry.boundingBox;
      // Measured from the root, so it holds for any orientation.
      this.radius = Math.max(this.radius, Math.hypot(
        Math.max(-min.x, max.x), Math.max(-min.y, max.y), Math.max(-min.z, max.z),
      ));
    }
    this.view = draw ? new InstanceView(parts, group, capacity, (mesh) => {
      mesh.castShadow = false;
      mesh.receiveShadow = receiveShadow;
    }) : null;
    const casters = castShadow ? parts.filter((p) => p.depthMaterial) : [];
    this.shade = casters.length ? new InstanceView(casters, group, capacity, (mesh) => {
      mesh.castShadow = true;
      // Present in the shadow pass only.
      mesh.onBeforeRender = () => { mesh.count = 0; };
    }) : null;
  }

  add(matrix, x, y, z, w) {
    const slot = this.free.length ? this.free.pop() : this.used++;
    if (slot >= this.capacity) {
      this.capacity *= 2;
      for (const key of ['matrix', 'data', 'sphere']) {
        const next = new Float32Array(this[key].length * 2);
        next.set(this[key]);
        this[key] = next;
      }
    }
    const e = matrix.elements;
    this.matrix.set(e, slot * 16);
    const k = slot * 4;
    this.data[k] = x; this.data[k + 1] = y; this.data[k + 2] = z; this.data[k + 3] = w;
    const scale = Math.sqrt(Math.max(
      e[0] * e[0] + e[1] * e[1] + e[2] * e[2], e[4] * e[4] + e[5] * e[5] + e[6] * e[6], e[8] * e[8] + e[9] * e[9] + e[10] * e[10],
    ));
    this.sphere[k] = e[12]; this.sphere[k + 1] = e[13]; this.sphere[k + 2] = e[14];
    this.sphere[k + 3] = this.radius * scale + 0.3;
    return slot;
  }

  remove(slot) {
    this.sphere[slot * 4 + 3] = -1;
    this.free.push(slot);
  }

  /** Copy the instances inside all `planes` and within range into `view`. */
  _select(view, planes, viewer, near, far) {
    if (view.capacity < this.capacity) view.resize(this.capacity);
    const { sphere, matrix, data } = this;
    const outM = view.matrix.array;
    const outD = view.data.array;
    const np = planes.length;
    let n = 0;
    for (let slot = 0; slot < this.used; slot++) {
      const k = slot * 4;
      const r = sphere[k + 3];
      if (r < 0) continue;
      const x = sphere[k];
      const y = sphere[k + 1];
      const z = sphere[k + 2];
      const dx = x - viewer.x;
      const dy = y - viewer.y;
      const dz = z - viewer.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > far * far || d2 < near * near) continue;
      let inside = true;
      for (let p = 0; p < np; p += 4) {
        if (planes[p] * x + planes[p + 1] * y + planes[p + 2] * z + planes[p + 3] < -r) { inside = false; break; }
      }
      if (!inside) continue;
      const from = slot * 16;
      const to = n * 16;
      for (let c = 0; c < 16; c++) outM[to + c] = matrix[from + c];
      const q = n * 4;
      outD[q] = data[k]; outD[q + 1] = data[k + 1]; outD[q + 2] = data[k + 2]; outD[q + 3] = data[k + 3];
      n++;
    }
    view.commit(n);
  }

  dispose() {
    this.view?.dispose();
    this.shade?.dispose();
  }
}

export class ScatterLayer {
  /**
   * @param {object} o
   * @param {THREE.Group} o.group parent, in planet-local space
   * @param {number} o.planetRadius
   * @param {number} o.seed
   * @param {Array<Array<{geometry, material, depthMaterial?}>>} o.variants
   * @param {number} o.tileSize metres
   * @param {number} o.radius metres
   * @param {number} [o.capacity] instances to allocate for up front
   * @param {number[]} [o.range] [nearest, farthest] distance that is drawn
   * @param {number} [o.shadowRadius] farthest instance that casts a shadow
   * @param {boolean} [o.draw] false for a layer that only casts shadows
   * @param {(tile: object, emit: Function) => void} o.generate
   */
  constructor(o) {
    this.group = o.group;
    this.planetRadius = o.planetRadius;
    this.seed = o.seed;
    this.radius = o.radius;
    this.generate = o.generate;
    this.divisions = Math.max(1, Math.round((o.planetRadius * Math.PI * 0.5) / o.tileSize));
    this.tileSize = (o.planetRadius * Math.PI * 0.5) / this.divisions;
    this.pools = o.variants.map((parts) => new InstancePool(parts, o.group, {
      castShadow: !!o.castShadow, receiveShadow: o.receiveShadow !== false, draw: o.draw, capacity: o.capacity,
    }));
    this.range = o.range ?? [0, o.radius];
    this.shadowRadius = o.shadowRadius ?? o.radius;
    /** address → { slots: [pool, slot, …], dir, colliders } */
    this.tiles = new Map();
    this.pending = [];
    this._center = new THREE.Vector3(Infinity, 0, 0);
    this.version = 0;
  }

  /** Recompute wanted tiles when the viewer has moved far enough. */
  recenter(groundLocal) {
    if (this._center.distanceTo(groundLocal) < this.tileSize * 0.4) return;
    this._center.copy(groundLocal);
    const reach = this.radius + this.tileSize * 0.75;
    const R = groundLocal.length();
    const n = this.divisions;
    const step = 2 / n;
    const span = Math.ceil((reach / this.tileSize) * 1.35) + 1;
    const wanted = new Set();
    this.pending.length = 0;
    for (let face = 0; face < 6; face++) {
      const [fn, fu, fv] = FACES[face];
      const depth = groundLocal.dot(fn);
      if (depth < R * 0.35) continue;
      const ci = Math.floor((Math.atan(groundLocal.dot(fu) / depth) / QUARTER + 1) / step);
      const cj = Math.floor((Math.atan(groundLocal.dot(fv) / depth) / QUARTER + 1) / step);
      for (let i = Math.max(0, ci - span); i <= Math.min(n - 1, ci + span); i++) {
        for (let j = Math.max(0, cj - span); j <= Math.min(n - 1, cj + span); j++) {
          addressToDir(face, -1 + (i + 0.5) * step, -1 + (j + 0.5) * step, _v);
          const dist = _v.multiplyScalar(R).distanceTo(groundLocal);
          if (dist > reach) continue;
          const key = (face * n + i) * n + j;
          wanted.add(key);
          if (!this.tiles.has(key)) this.pending.push({ key, face, i, j, dist });
        }
      }
    }
    for (const [key, tile] of this.tiles) {
      if (!wanted.has(key)) this._drop(key, tile);
    }
    this.pending.sort((a, b) => b.dist - a.dist); // popped from the end
  }

  _drop(key, tile) {
    for (let s = 0; s < tile.slots.length; s += 2) {
      this.pools[tile.slots[s]].remove(tile.slots[s + 1]);
    }
    this.tiles.delete(key);
    this.version++;
  }

  /** Build pending tiles until `deadline` (performance.now() time). */
  stream(deadline) {
    while (this.pending.length && performance.now() < deadline) {
      const { key, face, i, j } = this.pending.pop();
      const step = 2 / this.divisions;
      const tile = { slots: [], colliders: null };
      const at = (fu, fv, target) => addressToDir(
        face, -1 + (i + fu) * step, -1 + (j + fv) * step, target,
      );
      const emit = (variant, matrix, x = 1, y = 1, z = 1, w = 1) => {
        tile.slots.push(variant, this.pools[variant].add(matrix, x, y, z, w));
      };
      this.generate({
        at, holds: (pos) => inTile(pos, face, i, j, this.divisions), size: this.tileSize, random: tileRandom(face, i, j, this.seed),
        collide: (local, r, soft = false) => (tile.colliders ??= []).push({ local, r, soft }),
      }, emit);
      this.tiles.set(key, tile);
      this.version++;
    }
    return this.pending.length === 0;
  }

  /**
   * Choose what to draw this frame. Planes are packed [nx, ny, nz, d, …] in
   * planet-local space, pointing inwards.
   * @param {Float32Array} screen
   * @param {Float32Array|null} shadows
   * @param {THREE.Vector3} viewer planet-local
   */
  cull(screen, shadows, viewer) {
    for (const pool of this.pools) {
      if (pool.view) pool._select(pool.view, screen, viewer, this.range[0], this.range[1]);
      if (!pool.shade) continue;
      if (shadows) pool._select(pool.shade, shadows, viewer, 0, this.shadowRadius);
      else pool.shade.commit(0);
    }
  }

  setVisible(visible) {
    if (this._visible === visible) return;
    this._visible = visible;
    for (const pool of this.pools) {
      for (const mesh of [...(pool.view?.meshes ?? []), ...(pool.shade?.meshes ?? [])]) mesh.visible = visible;
    }
  }

  dispose() {
    for (const pool of this.pools) pool.dispose();
    this.tiles.clear();
    this.pending.length = 0;
  }
}
