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
 * Detail levels are not handled here. Every layer draws everything it holds,
 * and the plant shader fades instances in and out by distance, so nothing has
 * to be rebuilt as the viewer walks.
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

/** A growable set of instance slots drawn by one or more meshes. */
class InstancePool {
  constructor(parts, group, { castShadow, receiveShadow, renderOrder = 0, capacity = 128 }) {
    this.capacity = capacity;
    this.used = 0;
    this.free = [];
    this.matrix = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * 16), 16);
    this.data = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * 4), 4);
    this.matrix.setUsage(THREE.DynamicDrawUsage);
    this.data.setUsage(THREE.DynamicDrawUsage);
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
      mesh.castShadow = castShadow && part.castShadow !== false;
      mesh.receiveShadow = receiveShadow;
      mesh.renderOrder = renderOrder;
      if (part.depthMaterial) mesh.customDepthMaterial = part.depthMaterial;
      group.add(mesh);
      return mesh;
    });
    this._bind();
  }

  _bind() {
    for (const mesh of this.meshes) {
      mesh.instanceMatrix = this.matrix;
      mesh.geometry.setAttribute('aInst', this.data);
      mesh.count = 0;
    }
  }

  _grow() {
    const grow = (attr, itemSize) => {
      const array = new Float32Array(this.capacity * 2 * itemSize);
      array.set(attr.array);
      const next = new THREE.InstancedBufferAttribute(array, itemSize);
      next.setUsage(THREE.DynamicDrawUsage);
      return next;
    };
    // Frees the old matrix buffer. The geometry is left alone: disposing it
    // would also drop vertex buffers that other pools are drawing from.
    for (const mesh of this.meshes) mesh.dispose();
    this.matrix = grow(this.matrix, 16);
    this.data = grow(this.data, 4);
    this.capacity *= 2;
    this._bind();
  }

  add(matrix, x, y, z, w) {
    const slot = this.free.length ? this.free.pop() : this.used++;
    if (slot >= this.capacity) this._grow();
    matrix.toArray(this.matrix.array, slot * 16);
    this.data.setXYZW(slot, x, y, z, w);
    this.dirty = true;
    return slot;
  }

  remove(slot) {
    _zero.toArray(this.matrix.array, slot * 16);
    this.free.push(slot);
    this.dirty = true;
  }

  flush() {
    if (!this.dirty) return;
    this.dirty = false;
    this.matrix.needsUpdate = true;
    this.data.needsUpdate = true;
    for (const mesh of this.meshes) mesh.count = this.used;
  }

  dispose(group) {
    for (const mesh of this.meshes) {
      group.remove(mesh);
      mesh.dispose();
      // The wrapper only; part geometry and materials belong to the caller.
      mesh.geometry.dispose();
    }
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
      castShadow: !!o.castShadow, receiveShadow: o.receiveShadow !== false,
      renderOrder: o.renderOrder, capacity: o.capacity,
    }));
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
        at, size: this.tileSize, random: tileRandom(face, i, j, this.seed),
        collide: (local, r) => (tile.colliders ??= []).push({ local, r }),
      }, emit);
      this.tiles.set(key, tile);
      this.version++;
    }
    for (const pool of this.pools) pool.flush();
    return this.pending.length === 0;
  }

  setVisible(visible) {
    for (const pool of this.pools) for (const mesh of pool.meshes) mesh.visible = visible;
  }

  dispose() {
    for (const pool of this.pools) pool.dispose(this.group);
    this.tiles.clear();
    this.pending.length = 0;
  }
}
