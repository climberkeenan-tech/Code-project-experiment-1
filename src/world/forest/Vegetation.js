import * as THREE from 'three';
import { smoothstep } from '../../core/math/noise.js';
import { groundMix } from '../terrain/groundMix.js';
import { getPlantAssets } from './PlantAssets.js';
import { createPlantDepthMaterial, createPlantMaterial, plantHaze, plantUniforms } from './plantMaterial.js';
import { builtOn, townAxes } from '../town/Town.js';
import { bakeImpostors, createImpostorMaterial, impostorGeometry } from './Impostors.js';
import {
  buildBroadleaf, buildBush, buildConifer, buildFern, buildGrassPatch, buildWeed,
} from './PlantBuilder.js';
import { ScatterLayer } from './ScatterLayer.js';

/**
 * Everything growing or lying on a planet's surface around the viewer: trees
 * out to about a kilometre, then bushes, ferns, flowers, deadwood and rocks,
 * then grass. It follows the camera both on foot and in low flight.
 *
 * Each group is a ScatterLayer; this file decides what each kind of world
 * grows and where. Placement follows `groundMix`, the same mix the terrain
 * shader paints, so turf stands on grass and ferns on leaf litter.
 */

const _fromTown = new THREE.Vector3();

/** Distances in metres, and blade counts. */
const TIERS = {
  desktop: {
    tree: [46, 53, 145, 154, 950], cover: 58, coverShade: 26, props: 150, litter: 42,
    grass: [
      { tile: 6, pitch: 1, blades: 150, segments: 3, width: 0.013, fade: [0, 0, 9, 15] },
      { tile: 12, pitch: 2, blades: 250, segments: 2, width: 0.022, fade: [8, 14, 32, 44] },
      { tile: 24, pitch: 4, blades: 230, segments: 1, width: 0.055, fade: [30, 42, 88, 118] },
    ],
  },
  mobile: {
    tree: [26, 31, 85, 92, 520], cover: 32, coverShade: 14, props: 90, litter: 22,
    grass: [
      { tile: 6, pitch: 1, blades: 56, segments: 2, width: 0.017, fade: [0, 0, 7, 11] },
      { tile: 12, pitch: 2, blades: 64, segments: 1, width: 0.038, fade: [6, 10, 24, 34] },
    ],
  },
};

/** Tree models shared by every world: [id, builder, options]. */
const TREES = [
  { id: 'firTall', kind: 'conifer', height: 21, crown: 0.42, seed: 11, whorls: 24 },
  { id: 'firMid', kind: 'conifer', height: 17, crown: 0.28, seed: 23, reach: 0.18, whorls: 25 },
  { id: 'firOpen', kind: 'conifer', height: 13, crown: 0.07, seed: 37, reach: 0.2, whorls: 29, fill: 1 },
  { id: 'broadTall', kind: 'broad', height: 15, crown: 0.34, seed: 5, spread: 0.3 },
  { id: 'broadWide', kind: 'broad', height: 11, crown: 0.24, seed: 17, spread: 0.42 },
  { id: 'dead', kind: 'dead', height: 14, crown: 0, seed: 71 },
];
const TREE_INDEX = Object.fromEntries(TREES.map((t, i) => [t.id, i]));

/**
 * What each archetype grows. `trees` weights apply in forest, `open` outside
 * it; densities are the chance that one 5 m slot holds a tree. `scrub` is the
 * tint of the dry tufts that stand in for greenery. `props` count per tile.
 */
const WORLDS = {
  terran: {
    forest: 0.86, meadow: 0.035, green: 1,
    trees: { firTall: 40, firMid: 26, firOpen: 5, broadTall: 18, broadWide: 7, dead: 4 },
    open: { firOpen: 30, broadWide: 50, broadTall: 16, dead: 4 },
  },
  ocean: {
    forest: 0.8, meadow: 0.06, green: 1,
    trees: { broadTall: 52, broadWide: 30, firMid: 14, dead: 4 },
    open: { broadWide: 70, broadTall: 25, dead: 5 },
  },
  ice: {
    forest: 0.16, meadow: 0.1, green: 0, frost: true,
    trees: { firMid: 50, firOpen: 38, dead: 12 }, open: { firMid: 40, firOpen: 45, dead: 15 },
  },
  volcanic: { forest: 0.03, meadow: 0.02, green: 0, trees: { dead: 1 }, open: { dead: 1 } },
  desert: {
    forest: 0, meadow: 0, green: 0, scrub: [1.25, 1.0, 0.62],
    props: { boulder: 2.2, stones: 3, quiver: 0.9, snag: 0.3, stick: 1.2 },
  },
  rocky: { forest: 0, meadow: 0, green: 0, props: { moonrock: 5, moonrock2: 6 } },
};
WORLDS.terran.props = { rocks: 1.5, stones: 2.6, log: 0.4, stump: 0.32, stick: 5 };
WORLDS.ocean.props = { rocks: 1.6, stones: 2.6, log: 0.4, stick: 4 };
WORLDS.ice.props = { rocks: 1.5, boulder: 0.6, log: 0.15, stones: 2 };
WORLDS.volcanic.props = { boulder: 3.2, moonrock: 2.6, stones: 3 };

/** Props too small to be seen from afar or to cast a shadow worth drawing. */
const SMALL = new Set(['stones', 'stick']);

const UP = new THREE.Vector3(0, 1, 0);
const TREE_TILE = 42;
const TREE_SLOTS = 8;

const _dir = new THREE.Vector3();
const _pos = new THREE.Vector3();
/** The ground under the viewer. Only `update` may write it: building tiles reuses every other scratch vector. */
const _ground = new THREE.Vector3();
const _normal = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _spin = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _mix = {};
const _frustum = new THREE.Frustum();
const _screen = new Float32Array(16);
const _shadows = new Float32Array(16);

/** Plant models and materials, built once per page and reused by all planets. */
let kit = null;

function buildKit(engine) {
  const assets = getPlantAssets();
  const tier = engine.isMobile ? TIERS.mobile : TIERS.desktop;
  const sheets = Object.fromEntries(['fir', 'leaf', 'weeds', 'fern', 'bark_fir', 'bark_leaf']
    .map((name) => [name, assets.sheet(name)]));
  const [r0, r0e, r1, r1e, r2] = tier.tree;
  // Each level is fully in before the one it replaces starts to go, so the
  // sky never shows through a tree that is changing over.
  const r0m = (r0 + r0e) / 2;
  const r1m = (r1 + r1e) / 2;
  const TINT = { fir: [1.0, 1.08, 0.9], leaf: [0.37, 0.56, 0.44], bark_fir: [0.95, 0.9, 0.86], bark_leaf: [0.9, 0.88, 0.84] };

  const part = (geometry, sheetName, kind, fade, extra = {}) => {
    const sheet = sheets[sheetName];
    const o = {
      kind, fade, ...extra,
      params: {
        map: sheet.map, normalMap: extra.detail === false ? null : sheet.normalMap,
        color: new THREE.Color(...(extra.tint ?? TINT[sheetName] ?? [1, 1, 1])),
      },
    };
    const material = createPlantMaterial(o);
    const depthMaterial = extra.shadow === false ? undefined
      : createPlantDepthMaterial(material, { ...o, fade: extra.shadowFade ?? fade });
    return { geometry, material, depthMaterial };
  };

  const trees = TREES.map((t) => {
    const leafSheet = t.kind === 'conifer' ? 'fir' : t.kind === 'broad' ? 'leaf' : null;
    const barkSheet = t.kind === 'broad' ? 'bark_leaf' : 'bark_fir';
    if (!sheets[barkSheet] || (leafSheet && !sheets[leafSheet])) return null;
    const build = (detail) => (t.kind === 'broad'
      ? buildBroadleaf({ ...t, detail })
      : buildConifer({ ...t, detail, whorls: t.whorls && Math.round(t.whorls / (detail + 1)), dead: t.kind === 'dead' }));
    const bend = { sway: t.height * 0.011, height: t.height };
    const level = (detail, fade) => {
      const geo = build(detail);
      const opts = { bend, detail: detail === 0, shadow: detail === 1, shadowFade: [0, 0, fade[2], fade[3]] };
      const parts = [part(geo.bark, barkSheet, 'bark', fade, opts)];
      if (geo.leaf) {
        parts.push(part(geo.leaf, leafSheet, 'leaf', fade, {
          ...opts, bend: { ...bend, flutter: t.kind === 'broad' ? 0.035 : 0.018 },
          through: t.kind === 'broad' ? [1.15, 1.3, 0.45] : [0.8, 1.0, 0.35],
        }));
      }
      return { geo, parts };
    };
    const near = level(0, [0, 0, r0m, r0e]);
    const far = level(1, [r0, r0m, r1m, r1e]);
    const shots = [{ geometry: near.geo.bark, map: sheets[barkSheet].map, tint: TINT[barkSheet] }];
    if (near.geo.leaf) shots.push({ geometry: near.geo.leaf, map: sheets[leafSheet].map, tint: TINT[leafSheet], cut: true });
    return { ...t, near: near.parts, far: far.parts, shot: { parts: shots, height: t.height } };
  });
  const present = trees.filter(Boolean);
  const atlas = present.length ? bakeImpostors(engine.renderer, present.map((t) => t.shot)) : null;
  present.forEach((t, row) => { t.row = row; t.cardSize = atlas.sizes[row]; });
  const impostor = atlas && [{ geometry: impostorGeometry(), material: createImpostorMaterial(atlas, [r1, r1m, r2 * 0.86, r2]) }];

  const coverFade = [0, 0, tier.cover * 0.72, tier.cover];
  const cover = {};
  if (sheets.fern) {
    cover.fern = [1, 2, 3].map((seed) => [part(buildFern({ seed, fronds: 9 + seed }).leaf, 'fern', 'leaf', coverFade, {
      shrink: true, bend: { sway: 0.03, flutter: 0.012, height: 0.5, push: 0.38 }, tint: [0.62, 0.78, 0.5], through: [1.1, 1.4, 0.4],
    })]);
  }
  if (sheets.leaf) {
    cover.bush = [4, 9].map((seed) => [part(buildBush({ seed, height: 1.15 }).leaf, 'leaf', 'leaf', coverFade, {
      shrink: true, bend: { sway: 0.05, flutter: 0.02, height: 1.2, push: 0.42 }, tint: [0.42, 0.58, 0.27], through: [1.3, 1.5, 0.45],
    })]);
  }
  if (sheets.fir && sheets.bark_fir) {
    cover.sapling = [41, 52, 63].map((seed) => {
      const geo = buildConifer({ seed, height: 2.6, crown: 0.05, reach: 0.3, detail: 1, whorls: 13, boughs: 6 });
      const o = { shrink: true, bend: { sway: 0.05, flutter: 0.01, height: 2.6, push: 0.3 } };
      return [part(geo.bark, 'bark_fir', 'bark', coverFade, o), part(geo.leaf, 'fir', 'leaf', coverFade, { ...o, through: [0.9, 1.1, 0.4] })];
    });
  }
  if (sheets.weeds) {
    const heights = [0.95, 0.9, 1.0, 1.15, 0.95, 0.55, 0.5, 0.55];
    cover.weed = heights.map((height, cell) => [part(buildWeed({ cell, height }).leaf, 'weeds', 'leaf', coverFade, {
      shrink: true, shadow: false, detail: false, bend: { sway: 0.09, flutter: 0.01, height, push: 0.5 }, through: [1.1, 1.3, 0.5], tint: [0.85, 0.95, 0.7],
    })]);
  }

  const props = {};
  for (const [name, meshes] of assets.props) {
    const reach = SMALL.has(name) ? tier.litter : tier.props;
    const propFade = [0, 0, reach * 0.8, reach];
    // moonrock2 ships its own LOD chain; the other files hold variants.
    props[name] = (name === 'moonrock2' ? meshes.slice(0, 1) : meshes).map((mesh) => {
      const o = { kind: 'solid', fade: propFade, shrink: true, params: { map: mesh.map, normalMap: mesh.normalMap, roughness: 0.92 } };
      if (name === 'quiver') o.params.side = THREE.DoubleSide;
      const material = createPlantMaterial(o);
      return { size: mesh.geometry.boundingBox.getSize(new THREE.Vector3()), parts: [{ geometry: mesh.geometry, material, depthMaterial: SMALL.has(name) ? undefined : createPlantDepthMaterial(material, o) }] };
    });
  }

  const grass = tier.grass.map((g, i) => {
    const geometry = buildGrassPatch({ seed: 100 + i, size: g.pitch, blades: g.blades, height: 1, width: g.width, segments: g.segments });
    return {
      ...g, geometry,
      material: createPlantMaterial({
        kind: 'blades', fade: g.fade, through: [0.9, 1.15, 0.35],
        bend: { sway: 0.13, push: i === 0 ? 0.3 : 0 }, params: { roughness: 0.72 },
      }),
    };
  });
  return { tier, trees, impostor, cover, props, grass };
}

/** Shared tile → height field helper. Fills corner positions and normals. */
function sampleGrid(planet, tile, n, store) {
  const side = n + 1;
  for (let j = 0; j < side; j++) {
    for (let i = 0; i < side; i++) {
      tile.at(i / n, j / n, _dir);
      const h = planet.sampler.height(_dir.x, _dir.y, _dir.z);
      const k = (j * side + i) * 4;
      _dir.multiplyScalar(planet.radius + h);
      store[k] = _dir.x; store[k + 1] = _dir.y; store[k + 2] = _dir.z; store[k + 3] = h;
    }
  }
}

/** Surface position, height and normal at tile coordinates (fu, fv) in 0..1. */
function readGrid(store, n, fu, fv, pos, normal) {
  const side = n + 1;
  const i = Math.min(n - 1, Math.floor(fu * n));
  const j = Math.min(n - 1, Math.floor(fv * n));
  const u = fu * n - i;
  const v = fv * n - j;
  const k00 = (j * side + i) * 4;
  const k10 = k00 + 4;
  const k01 = k00 + side * 4;
  const k11 = k01 + 4;
  const mix = (c) => (store[k00 + c] * (1 - u) + store[k10 + c] * u) * (1 - v)
    + (store[k01 + c] * (1 - u) + store[k11 + c] * u) * v;
  pos.set(mix(0), mix(1), mix(2));
  _a.set(store[k11] - store[k00], store[k11 + 1] - store[k00 + 1], store[k11 + 2] - store[k00 + 2]);
  _b.set(store[k01] - store[k10], store[k01 + 1] - store[k10 + 1], store[k01 + 2] - store[k10 + 2]);
  normal.crossVectors(_a, _b).normalize();
  if (normal.dot(pos) < 0) normal.negate();
  return mix(3);
}

function pickWeighted(table, roll) {
  let total = 0;
  for (const w of Object.values(table)) total += w;
  roll *= total;
  for (const [id, w] of Object.entries(table)) { roll -= w; if (roll <= 0) return id; }
  return Object.keys(table)[0];
}

class PlanetVegetation {
  constructor(game, planet) {
    this.game = game;
    this.planet = planet;
    const d = planet.descriptor;
    this.world = WORLDS[d.archetype] ?? WORLDS.rocky;
    this.group = new THREE.Group();
    planet.group.add(this.group);
    /** Solid trunks and rocks near the walker; read by the on-foot controller. */
    this.colliders = [];
    this._collidersAt = new THREE.Vector3(Infinity, 0, 0);
    this._treeTiles = new Map();
    this._grid = new Float32Array(13 * 13 * 4);
    this.towns = (game.settlements?.sites ?? []).filter((s) => s.planet === planet)
      .map((s) => ({ at: s.dir.clone().multiplyScalar(planet.radius + s.height), ...townAxes(s.dir) }));
    /** The city here, whose plan says where plants may grow. */
    this.city = planet.city ?? null;
    /** Camps keep trees and bushes off their ground. */
    this.camps = (planet.game.camps?.sites ?? []).filter((c) => c.planet === planet).map((c) => c.dir.clone().multiplyScalar(planet.radius + c.height));
    let seed = 0;
    for (const c of String(d.seed ?? d.name)) seed = (Math.imul(seed, 31) + c.charCodeAt(0)) | 0;
    this.seed = seed;
    this.layers = [];
    this._build();
  }

  _layer(name, o) {
    const layer = new ScatterLayer({ group: this.group, planetRadius: this.planet.radius, seed: this.seed + this.layers.length * 7919, ...o });
    layer.name = name;
    layer.ceiling = o.ceiling;
    this.layers.push(layer);
    return layer;
  }

  _build() {
    const { world } = this;
    const { tier } = kit;
    const hasAir = this.planet.descriptor.hasAtmosphere;

    // Nearest things first: each layer streams in this order.
    if (world.green) {
      kit.grass.forEach((g) => this._layer('grass', {
        variants: [[{ geometry: g.geometry, material: g.material }]], tileSize: g.tile, radius: g.fade[3],
        range: [0, g.fade[3]], ceiling: 140, capacity: 1024, generate: (tile, emit) => this._growGrass(g, tile, emit),
      }));
    }
    if (hasAir && world.trees) {
      const present = kit.trees.filter(Boolean);
      const shared = { tileSize: TREE_TILE, seed: this.seed };
      if (present.length) {
        const order = TREES.map((t) => present.findIndex((p) => p.id === t.id));
        const near = (level) => (tile, emit) => {
          for (const t of this._treesOf(tile)) {
            if (order[t.type] < 0) continue;
            emit(order[t.type], t.matrix, t.r, t.g, t.b, 1);
            if (level === 0) tile.collide(t.pos, t.trunk);
          }
        };
        this.trunks = this._layer('trees', { ...shared, variants: present.map((t) => t.near), radius: tier.tree[1], ceiling: 500, generate: near(0) });
        // The simpler model casts the shadows for both, right up to the viewer.
        this._layer('trees', { ...shared, variants: present.map((t) => t.far), radius: tier.tree[3], range: [tier.tree[0], tier.tree[3]], castShadow: true, ceiling: 900, capacity: 512, generate: near(1) });
        this._layer('trees', {
          ...shared, variants: [kit.impostor], radius: tier.tree[4], range: [tier.tree[2], tier.tree[4]], capacity: 8192, ceiling: 2600, receiveShadow: false,
          generate: (tile, emit) => {
            for (const t of this._treesOf(tile)) {
              const model = kit.trees[t.type];
              if (!model) continue;
              const s = t.scale * model.cardSize;
              _m.makeScale(s, s, s).setPosition(t.pos);
              emit(0, _m, model.row, t.yaw, t.lum, t.warm);
            }
          },
        });
      }
    }
    if (world.green || world.scrub) this._buildCover();
    const props = Object.entries(world.props ?? {}).filter(([name]) => kit.props[name]);
    this.solids = this._buildProps(props.filter(([name]) => !SMALL.has(name)), tier.props, 260);
    this._buildProps(props.filter(([name]) => SMALL.has(name)), tier.litter, 90);
  }

  /** Is this spot clear of water, towns and cliffs? */
  _buildable(pos, height) {
    if (this.planet.descriptor.hasOcean && height < 1.2) return false;
    for (const t of this.towns) if (pos.distanceToSquared(t.at) < 88 * 88) return false;
    for (const c of this.camps) if (pos.distanceToSquared(c) < 25 * 25) return false;
    return this._wild(pos, 2.5);
  }

  /** Outside the city, or in one of its parks? `room` metres to spare. */
  _wild(pos, room = 0) {
    const c = this.city;
    if (!c) return true;
    const u = pos.dot(c.dir) / c.radius;
    if (u < 0.5) return true;
    const x = pos.dot(c.x) / u;
    const z = pos.dot(c.z) / u;
    if (x * x + z * z > 500 * 500) return true;
    return c.plan.wild(x, z) && (!room || (c.plan.wild(x + room, z) && c.plan.wild(x - room, z) && c.plan.wild(x, z + room) && c.plan.wild(x, z - room)));
  }

  /** Trees a city planted along its streets that fall in this tile. */
  _plantStreet(tile, list) {
    const { city, planet } = this;
    if (!city?.plan.trees.length || tile.at(0.5, 0.5, _dir).dot(city.dir) < Math.cos(520 / planet.radius)) return;
    city.planted ??= city.plan.trees.map((t) => {
      const pos = new THREE.Vector3().copy(city.dir).multiplyScalar(city.radius).addScaledVector(city.x, t.x).addScaledVector(city.z, t.z).setLength(city.radius + 0.1);
      return { ...t, pos };
    });
    for (const t of city.planted) {
      if (!tile.holds(t.pos)) continue;
      const type = TREE_INDEX[t.type];
      _dir.copy(t.pos).normalize();
      _q.setFromUnitVectors(UP, _dir).premultiply(_spin.setFromAxisAngle(_dir, t.yaw));
      const frost = this.world.frost ? 1.9 : 1;
      list.push({
        type, pos: t.pos, matrix: new THREE.Matrix4().compose(t.pos, _q, _scale.setScalar(t.scale)), scale: t.scale, yaw: t.yaw,
        trunk: 0.12, lum: 1.05 * frost, warm: 0.02, r: 1.1 * frost, g: 1.08 * frost, b: frost,
      });
    }
  }

  /** Trees of one tile; the three detail layers all read the same list. */
  _treesOf(tile) {
    const key = tile.at(0.5, 0.5, _dir).toArray().map((v) => v.toFixed(5)).join();
    let list = this._treeTiles.get(key);
    if (list) return list;
    list = [];
    this._treeTiles.set(key, list);
    if (this._treeTiles.size > 3600) this._treeTiles.delete(this._treeTiles.keys().next().value);

    const { planet, world } = this;
    const relief = planet.descriptor.relief;
    this._plantStreet(tile, list);
    if (!world.trees) return list;
    sampleGrid(planet, tile, TREE_SLOTS, this._grid);
    for (let j = 0; j < TREE_SLOTS; j++) {
      for (let i = 0; i < TREE_SLOTS; i++) {
        const fu = (i + 0.1 + tile.random() * 0.8) / TREE_SLOTS;
        const fv = (j + 0.1 + tile.random() * 0.8) / TREE_SLOTS;
        const roll = tile.random();
        const pick = tile.random();
        const size = tile.random();
        const yaw = tile.random() * Math.PI * 2;
        const lum = 0.78 + tile.random() * 0.42;
        const warm = tile.random() * 0.2 - 0.04;
        if (roll > Math.max(world.forest, world.meadow)) continue;
        const height = readGrid(this._grid, TREE_SLOTS, fu, fv, _pos, _normal);
        if (!this._buildable(_pos, height)) continue;
        _dir.copy(_pos).normalize();
        const slope = 1 - _normal.dot(_dir);
        if (slope > 0.2) continue;
        groundMix(planet, _pos, _dir, height, slope, _mix);
        const h01 = height / relief;
        const treeline = 1 - smoothstep(0.42, 0.62, h01);
        // Thin out towards the forest edge and open small glades inside it.
        const glade = smoothstep(0.2, 0.42, _mix.broad);
        const inForest = smoothstep(0.12, 0.55, _mix.forest) * glade;
        const chance = (world.meadow + (world.forest - world.meadow) * inForest) * treeline * (1 - _mix.rock) * (1 - _mix.sand * 0.9);
        if (roll > chance) continue;
        const id = pickWeighted(inForest > 0.35 ? world.trees : world.open, pick);
        const type = TREE_INDEX[id];
        const model = TREES[type];
        // Smaller near the treeline.
        const scale = (0.68 + size * 0.5) * (0.6 + 0.4 * treeline);
        _q.setFromUnitVectors(UP, _dir);
        _spin.setFromAxisAngle(_dir, yaw);
        _q.premultiply(_spin);
        const pos = _pos.clone().addScaledVector(_dir, -0.12 - slope * 1.6);
        const matrix = new THREE.Matrix4().compose(pos, _q, _scale.setScalar(scale));
        const frost = world.frost ? 1.9 : 1;
        list.push({
          type, pos, matrix, scale, yaw, trunk: (model.height * 0.014 + 0.08) * scale,
          lum: lum * frost, warm: world.frost ? -0.1 : warm,
          r: lum * frost * (1 + warm), g: lum * frost * (1 + warm * 0.35), b: lum * frost * (world.frost ? 1.15 : 1 - warm * 0.5),
        });
      }
    }
    return list;
  }

  /** Under a town's paving or buildings? */
  _paved(pos) {
    for (const t of this.towns) {
      if (pos.distanceToSquared(t.at) > 70 * 70) continue;
      _fromTown.copy(pos).sub(t.at);
      return builtOn(_fromTown.dot(t.x), _fromTown.dot(t.z));
    }
    return false;
  }

  _growGrass(g, tile, emit) {
    const { planet } = this;
    const n = Math.round(g.tile / g.pitch);
    const relief = planet.descriptor.relief;
    sampleGrid(planet, tile, n, this._grid);
    const pitch = tile.size / n;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const turn = Math.floor(tile.random() * 4) * Math.PI / 2;
        const vary = tile.random();
        const height = readGrid(this._grid, n, (i + 0.5) / n, (j + 0.5) / n, _pos, _normal);
        if (planet.descriptor.hasOcean && height < 1.4) continue;
        if (this.towns.length && this._paved(_pos)) continue;
        if (this.city && !this._wild(_pos)) continue;
        _dir.copy(_pos).normalize();
        const slope = 1 - _normal.dot(_dir);
        groundMix(planet, _pos, _dir, height, slope, _mix);
        const h01 = height / relief;
        let cover = _mix.grass * 1.1 + _mix.litter * 0.42 + _mix.soil * 0.3 + _mix.gravel * 0.3;
        cover *= 1 - smoothstep(0.6, 0.82, h01);
        if (cover < 0.05) continue;
        // Lush in the open, shorter and darker beneath the trees.
        const shade = _mix.forest;
        const tall = (0.2 + 0.34 * _mix.patch + 0.1 * vary) * (1 - 0.35 * shade) * (1 - 0.45 * h01);
        const dry = Math.min(1, Math.max(0, _mix.broad * 1.5 - 0.62 + h01 * 0.5)) * (1 - shade * 0.7);
        _q.setFromUnitVectors(UP, _normal);
        _spin.setFromAxisAngle(_normal, turn + 0.1);
        _q.premultiply(_spin);
        _m.compose(_pos, _q, _scale.set(pitch / g.pitch, tall, pitch / g.pitch));
        emit(0, _m,
          0.1 + 0.15 * dry, 0.162 + 0.065 * dry - 0.025 * shade, 0.038 + 0.038 * dry,
          Math.min(1.15, cover));
      }
    }
  }

  _buildCover() {
    const order = [];
    const variants = [];
    for (const [kind, list] of Object.entries(kit.cover)) {
      order.push({ kind, first: variants.length, count: list.length });
      variants.push(...list);
    }
    if (!variants.length) return;
    const find = (kind) => order.find((o) => o.kind === kind);
    const n = 6;
    this.cover = this._layer('cover', {
      variants, tileSize: 12, radius: kit.tier.cover, castShadow: true, shadowRadius: kit.tier.coverShade, ceiling: 120,
      generate: (tile, emit) => {
        sampleGrid(this.planet, tile, n, this._grid);
        const place = (kind, chance, scaleMin, scaleMax, test) => {
          const entry = find(kind);
          const fu = tile.random();
          const fv = tile.random();
          const roll = tile.random();
          const size = tile.random();
          const which = tile.random();
          const yaw = tile.random() * 6.283;
          if (!entry || roll > chance) return;
          const height = readGrid(this._grid, n, fu, fv, _pos, _normal);
          if (!this._buildable(_pos, height)) return;
          _dir.copy(_pos).normalize();
          const slope = 1 - _normal.dot(_dir);
          if (slope > 0.24) return;
          groundMix(this.planet, _pos, _dir, height, slope, _mix);
          if (roll > chance * test(_mix, height / this.planet.descriptor.relief)) return;
          _q.setFromUnitVectors(UP, _b.copy(_dir).lerp(_normal, kind === 'sapling' ? 0 : 0.6).normalize());
          _spin.setFromAxisAngle(_b, yaw);
          _q.premultiply(_spin);
          const s = scaleMin + (scaleMax - scaleMin) * size;
          _m.compose(_pos, _q, _scale.set(s, s * (0.9 + 0.2 * which), s));
          // A bush slows you down and pushes back; a young tree has a stem.
          if (kind === 'bush' && s > 0.5) tile.collide(_pos.clone(), 0.62 * s, true);
          if (kind === 'sapling' && s > 0.55) tile.collide(_pos.clone(), 0.09 * s);
          const lum = 0.8 + 0.4 * which;
          const { scrub } = this.world;
          if (scrub) {
            emit(entry.first + (kind === 'weed' ? 3 : Math.floor(which * entry.count)), _m, lum * scrub[0], lum * scrub[1], lum * scrub[2], 1);
            return;
          }
          const index = kind === 'weed'
            // Nettles and seed heads in shade, flowers and dry stems in the open.
            ? (_mix.forest > 0.4 ? [0, 1, 2, 0, 6][Math.floor(which * 5)] : [2, 3, 4, 5, 6, 7, 4, 5][Math.floor(which * 8)])
            : Math.floor(which * entry.count);
          emit(entry.first + index, _m, lum, lum, lum, 1);
        };
        const low = (h) => 1 - smoothstep(0.4, 0.6, h);
        const { scrub } = this.world;
        if (scrub) {
          for (let k = 0; k < 9; k++) place('weed', 1, 0.35, 1.0, (m) => smoothstep(0.5, 0.72, m.patch) * (1 - m.rock));
          for (let k = 0; k < 2; k++) place('bush', 0.3, 0.3, 0.8, (m) => smoothstep(0.45, 0.65, m.broad) * (1 - m.rock));
          return;
        }
        for (let k = 0; k < 40; k++) {
          // Ferns grow in drifts, with bare litter between them.
          place('fern', 1, 0.7, 1.65, (m, h) => smoothstep(0.15, 0.5, m.forest) * (0.05 + 0.95 * smoothstep(0.42, 0.6, m.patch)) * (m.litter + m.grass * 0.7) * low(h));
        }
        for (let k = 0; k < 16; k++) place('weed', 0.9, 0.6, 1.15, (m, h) => (m.grass + m.soil * 0.6 + m.litter * 0.35) * low(h));
        for (let k = 0; k < 2; k++) place('bush', 0.45, 0.65, 1.5, (m, h) => (m.grass + m.litter) * (0.5 + 0.5 * m.forest) * low(h));
        for (let k = 0; k < 2; k++) place('sapling', 0.36, 0.3, 1.3, (m, h) => smoothstep(0.1, 0.5, m.forest) * low(h));
      },
    });
  }

  /** One layer of rocks or deadwood: [name, how many per 26 m tile][]. */
  _buildProps(table, radius, ceiling) {
    if (!table.length) return null;
    const variants = [];
    const firsts = {};
    for (const [name] of table) {
      firsts[name] = variants.length;
      variants.push(...kit.props[name].map((p) => p.parts));
    }
    const SIZE = { rocks: [0.35, 1.5], stones: [0.18, 0.7], boulder: [0.5, 1.9], moonrock: [0.3, 3.4], moonrock2: [0.25, 2.6], log: [0.9, 1.5], stick: [0.6, 1.5], stump: [0.8, 1.3], quiver: [2.2, 4.4], snag: [1.6, 3.2] };
    const dark = this.planet.descriptor.archetype === 'volcanic' ? 0.32 : 1;
    const n = 8;
    return this._layer('props', {
      variants, tileSize: 26, radius, castShadow: true, ceiling,
      generate: (tile, emit) => {
        sampleGrid(this.planet, tile, n, this._grid);
        for (const [name, perTile] of table) {
          const tries = Math.ceil(perTile * 2);
          for (let k = 0; k < tries; k++) {
            const roll = tile.random();
            const fu = tile.random();
            const fv = tile.random();
            const size = tile.random() ** 2.4;
            const which = Math.floor(tile.random() * kit.props[name].length);
            const yaw = tile.random() * 6.283;
            if (roll > perTile / tries) continue;
            const height = readGrid(this._grid, n, fu, fv, _pos, _normal);
            if (!this._buildable(_pos, height)) continue;
            _dir.copy(_pos).normalize();
            const slope = 1 - _normal.dot(_dir);
            const wood = name === 'log' || name === 'stump' || name === 'stick';
            if (slope > (wood ? 0.12 : 0.4)) continue;
            if (wood || name === 'quiver') {
              groundMix(this.planet, _pos, _dir, height, slope, _mix);
              if (wood && _mix.forest < 0.25) continue;
            }
            const [lo, hi] = SIZE[name];
            const s = lo + (hi - lo) * size;
            const extent = kit.props[name][which].size;
            const standing = name === 'quiver' || name === 'snag';
            const upright = standing ? _dir : _normal;
            _q.setFromUnitVectors(UP, upright);
            _spin.setFromAxisAngle(upright, yaw);
            _q.premultiply(_spin);
            // Lunar samples were scanned at hand size, so those give a width.
            const fit = standing ? s / extent.y : name.startsWith('moonrock') ? s / Math.max(extent.x, extent.z) : s;
            const sink = standing ? 0.08 : extent.y * fit * (name === 'stick' ? 0.06 : wood ? 0.14 : 0.24);
            _pos.addScaledVector(upright, -sink);
            _m.compose(_pos, _q, _scale.setScalar(fit));
            emit(firsts[name] + which, _m, dark, dark, dark, 1);
            const r = standing ? 0.3 : Math.max(extent.x, extent.z) * fit * 0.4;
            if (extent.y * fit > 0.5 && name !== 'log') tile.collide(_pos.clone(), r);
          }
        }
      },
    });
  }

  /**
   * @param {THREE.Vector3} viewer planet-local camera position
   * @param {number} altitude above the ground
   * @param {number} budgetMs time allowed for building tiles this frame
   */
  update(viewer, altitude, budgetMs) {
    _ground.copy(viewer).normalize().multiplyScalar(Math.max(viewer.length() - Math.max(0, altitude), this.planet.radius * 0.9));
    const deadline = performance.now() + budgetMs;
    for (const layer of this.layers) {
      const on = altitude < layer.ceiling;
      layer.setVisible(on);
      if (!on) continue;
      layer.recenter(_ground);
      layer.stream(deadline);
    }
    this.cull(viewer);
    if (altitude < 40 && this._collidersAt.distanceTo(_ground) > 5) this._gatherColliders(_ground.clone());
  }

  /** Pick what the camera and the shadow map will see this frame. */
  cull(viewer) {
    const { engine, sun } = this.game;
    const { camera } = engine;
    camera.updateMatrixWorld();
    const at = this.planet.group.position;
    _frustum.setFromProjectionMatrix(_m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    for (let p = 0; p < 4; p++) { // the sides; distance is handled by range
      const { normal, constant } = _frustum.planes[p];
      _screen.set([normal.x, normal.y, normal.z, constant + normal.dot(at)], p * 4);
    }
    let shadows = null;
    if (sun.light.intensity > 0) {
      shadows = _shadows;
      const half = sun.light.shadow.camera.right;
      _a.copy(sun.light.target.position).sub(at);
      let p = 0;
      for (const axis of [sun.shadowRight, sun.shadowUp]) {
        const mid = axis.dot(_a);
        shadows.set([axis.x, axis.y, axis.z, half - mid, -axis.x, -axis.y, -axis.z, half + mid], p);
        p += 8;
      }
    }
    for (const layer of this.layers) if (layer._visible) layer.cull(_screen, shadows, viewer);
  }

  _gatherColliders(at) {
    this._collidersAt.copy(at);
    this.colliders.length = 0;
    const clear = plantUniforms.uClear.value;
    for (const layer of [this.trunks, this.solids, this.cover]) {
      if (!layer) continue;
      if (layer.pending.length) this._collidersAt.x = Infinity; // still filling in: look again
      for (const tile of layer.tiles.values()) {
        for (const c of tile.colliders ?? []) {
          if (c.local.distanceToSquared(at) > 24 * 24) continue;
          if (c.local.distanceTo(clear) < clear.w) continue;
          this.colliders.push(c);
        }
      }
    }
  }

  get settled() {
    return this.layers.every((l) => !l.pending.length);
  }

  dispose() {
    for (const layer of this.layers) layer.dispose();
    this.planet.group.remove(this.group);
  }
}

const CEILING = 2600;

/** Game system: keeps vegetation alive on whichever planet is close. */
export class Vegetation {
  /** @param {import('../../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;
    /** @type {PlanetVegetation|null} */
    this.active = null;
    this.enabled = true;
    getPlantAssets().load({
      mobile: game.engine.isMobile, maxAnisotropy: game.engine.renderer.capabilities.getMaxAnisotropy(),
    }).then(() => { this.ready = true; });
    this._viewer = new THREE.Vector3();
  }

  get colliders() {
    return this.active?.colliders ?? [];
  }

  /** Redo the visibility pass after moving the camera outside the game loop. */
  cullNow() {
    this.active?.cull(this._viewer.copy(this.game.engine.camera.position).sub(this.active.planet.group.position));
  }

  update(dt) {
    const { game } = this;
    const planet = game.mode === 'onfoot' ? game.onfoot?.planet : game.universe?.playerContext?.planet;
    const altitude = planet ? planet.getAltitude(game.engine.camera.position) : Infinity;
    const wanted = this.enabled && this.ready && planet && altitude < CEILING ? planet : null;
    if (this.active && this.active.planet !== wanted) {
      this.active.dispose();
      this.active = null;
    }
    if (!wanted) return;
    if (!this.active) {
      kit ??= buildKit(game.engine);
      this.active = new PlanetVegetation(game, wanted);
      plantUniforms.uSnow.value = wanted.descriptor.archetype === 'ice' ? 1 : 0;
    }

    const viewer = this._viewer.copy(game.engine.camera.position).sub(planet.group.position);
    plantUniforms.uWindTime.value += dt;
    plantUniforms.uViewer.value.copy(viewer);
    const clear = plantUniforms.uClear.value;
    if (game.mode === 'onfoot') {
      plantUniforms.uWalker.value.copy(game.onfoot.avatar.position).sub(planet.group.position);
      _a.copy(game.player.position).sub(planet.group.position);
      clear.set(_a.x, _a.y, _a.z, game.player.radius * 0.75 + 2);
    } else {
      plantUniforms.uWalker.value.set(0, 0, 1e9);
      clear.w = 0;
    }
    for (const [name, { value }] of Object.entries(planet.hazeUniforms)) {
      if (value.isColor || value.isVector3) plantHaze[name].value.copy(value);
      else plantHaze[name].value = value;
    }
    this.active.update(viewer, altitude, this.buildBudgetMs ?? (game.engine.isMobile ? 2.5 : 4));
  }
}
