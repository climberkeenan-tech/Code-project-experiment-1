import * as THREE from 'three';
import { applyAtmosphericHaze } from '../hazeShader.js';
import { getPlantAssets } from '../forest/PlantAssets.js';
import { buildBush, buildFern } from '../forest/PlantBuilder.js';
import { createPlayerShip } from '../../ship/ShipFactory.js';
import { TownKit, at } from './TownKit.js';
import * as B from './buildings.js';
import { townAssets } from './TownAssets.js';
import { Shuttle } from './Shuttle.js';

/**
 * One colony, standing on the level ground that Settlements asked the terrain
 * for. Buildings ring a paved plaza; four roads lead out to the landing pad,
 * the solar field, the works yard and the mast.
 *
 * Town space: x and z along the ground from the centre, y up. Coordinates
 * follow the planet's curve through `drop`.
 */

/** Radius of level ground a town needs, and where wild terrain takes over. */
export const TOWN_GROUND = { level: 68, blend: 116 };

const TAU = Math.PI * 2;
const polar = (r, deg) => [Math.cos((deg * Math.PI) / 180) * r, Math.sin((deg * Math.PI) / 180) * r];
/** Yaw that turns +Z from (x, z) towards the centre. */
const inward = (x, z) => Math.atan2(-x, -z);

const LAMPLIGHT = new THREE.Color(0.95, 0.64, 0.34);
const DOORLIGHT = new THREE.Color(0.48, 0.42, 0.34);

/** Directions of town-space x and z at a site, planet-local. */
export function townAxes(up) {
  const x = new THREE.Vector3(0, 1, 0);
  if (Math.abs(up.y) > 0.9) x.set(1, 0, 0);
  x.cross(up).normalize();
  return { x, z: new THREE.Vector3().crossVectors(x, up).normalize() };
}

/** Is this spot paved or under a building? (Keeps grass out.) */
export function builtOn(x, z) {
  const r = Math.hypot(x, z);
  if (r < 19) return true;
  if (r > 66) return false;
  if ((Math.abs(z) < 2.6 && Math.abs(x) < 43) || (Math.abs(x) < 2.6 && Math.abs(z) < 47)) return true;
  if (Math.hypot(x - 53, z) < 11.8) return true;
  const slot = ((Math.floor((Math.atan2(z, x) * 180) / Math.PI / 45) + 0.5) * 45);
  const [cx, cz] = polar(30.5, slot);
  return Math.hypot(x - cx, z - cz) < 7.2;
}

function signTexture(name, motto, accent) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const c = canvas.getContext('2d');
  c.fillStyle = '#e4e2dc';
  c.fillRect(0, 0, 1024, 256);
  c.fillStyle = `#${accent.getHexString()}`;
  c.fillRect(0, 0, 150, 256);
  c.fillStyle = '#e4e2dc';
  c.beginPath();
  c.moveTo(75, 60); c.lineTo(118, 178); c.lineTo(75, 150); c.lineTo(32, 178);
  c.fill();
  c.fillStyle = '#22262b';
  c.textBaseline = 'middle';
  let size = 104;
  do { c.font = `700 ${size}px "Arial Narrow", Arial, sans-serif`; size -= 4; } while (c.measureText(name.toUpperCase()).width > 820);
  c.fillText(name.toUpperCase(), 184, 108);
  c.font = '500 38px Arial, sans-serif';
  c.fillText(motto, 188, 196);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function solarTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const c = canvas.getContext('2d');
  c.fillStyle = '#0a1226';
  c.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 12; i++) {
    for (let j = 0; j < 6; j++) {
      c.fillStyle = `hsl(${220 + ((i * 7 + j * 3) % 5) * 3}, 62%, ${11 + ((i * 5 + j * 11) % 4)}%)`;
      c.fillRect(i * 42.7 + 2, j * 85.3 + 2, 38.7, 81.3);
    }
  }
  c.fillStyle = 'rgba(190,205,225,0.5)';
  for (let i = 0; i < 36; i++) c.fillRect(i * 14.22 + 7, 0, 1, 512);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export class Town {
  /**
   * @param {import('../../core/Game.js').Game} game
   * @param {{ planet: any, dir: THREE.Vector3, height: number, name: string, faction: any }} site
   * @param {import('../../core/math/rng.js').Rng} rng
   */
  constructor(game, site, rng) {
    this.game = game;
    this.site = site;
    this.planet = site.planet;
    this.radius = this.planet.radius + site.height;
    this.group = new THREE.Group();
    this.up = site.dir.clone();
    Object.assign(this, townAxes(this.up));
    this.origin = this.up.clone().multiplyScalar(this.radius);
    this.group.position.copy(this.origin);
    this.group.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(this.x, this.up, this.z));

    /** Planet-local obstacles for walkers and the camera. */
    this.colliders = [];
    /** Where people walk: nodes { x, z } and the indices each leads to. */
    this.nodes = [];
    this.links = [];
    /** Places someone stands: { x, z, yaw, pose, role }. */
    this.posts = [];
    /** For lamps.js: {at, reach, color}. */
    this.lamps = [];
    this.night = 0;
    this._props = new Map();
    this._leaves = [];
    this._night = -1;
    this.accent = new THREE.Color(site.faction.color);
    this.materials = this._createMaterials();
    this._layout(rng);
  }

  drop(x, z) {
    return -(x * x + z * z) / (2 * this.radius);
  }

  /** Town coordinates → planet-local point on the ground. */
  point(x, z, out = new THREE.Vector3()) {
    return out.copy(this.origin).addScaledVector(this.x, x).addScaledVector(this.z, z).setLength(this.radius);
  }

  _createMaterials() {
    const t = townAssets?.textures ?? {};
    const panel = (color, extra = {}) => new THREE.MeshStandardMaterial({
      color, map: t.hull_c, normalMap: t.hull_n, roughnessMap: t.hull_r, roughness: 1.0, metalness: 0.05, envMapIntensity: 0.35, ...extra,
    });
    const lit = (color, emissive, extra = {}) => new THREE.MeshStandardMaterial({ color, emissive, roughness: 0.35, ...extra });
    this.signMap = signTexture(this.site.name, this.site.faction.motto, this.accent);
    this.solarMap = solarTexture();
    const m = {
      hull: panel(0xe9e7e1),
      hullTwo: new THREE.MeshStandardMaterial({ color: 0xd4d3cd, roughness: 0.5, metalness: 0.1, envMapIntensity: 0.35 }),
      accent: panel(this.accent.clone().multiplyScalar(1.15)),
      dark: new THREE.MeshStandardMaterial({ color: 0x2c3036, roughness: 0.55, metalness: 0.5, envMapIntensity: 0.5 }),
      cloth: new THREE.MeshStandardMaterial({ color: this.accent.clone().multiplyScalar(0.9), roughness: 0.95, side: THREE.DoubleSide }),
      pad: new THREE.MeshStandardMaterial({ color: new THREE.Color(2.1, 2.05, 1.95), map: t.pad_c, normalMap: t.pad_n, roughness: 0.92 }),
      soil: new THREE.MeshStandardMaterial({ color: 0x2c2118, roughness: 1 }),
      container: new THREE.MeshStandardMaterial({ vertexColors: true, map: t.container_c, normalMap: t.container_n, roughness: 0.6, metalness: 0.2 }),
      solar: new THREE.MeshStandardMaterial({ map: this.solarMap, roughness: 0.16, metalness: 0.4, envMapIntensity: 0.9 }),
      stripe: new THREE.MeshStandardMaterial({ color: this.accent.clone().lerp(new THREE.Color(1, 1, 1), 0.25), roughness: 0.8 }),
      sign: new THREE.MeshStandardMaterial({ map: this.signMap, emissiveMap: this.signMap, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.6 }),
      glass: new THREE.MeshStandardMaterial({ color: 0x0b1218, roughness: 0.06, metalness: 0.65, envMapIntensity: 1.2 }),
      litGlass: lit(0x161a1c, new THREE.Color(1.0, 0.66, 0.34), { roughness: 0.1, metalness: 0.3, envMapIntensity: 1.0 }),
      domeGlass: new THREE.MeshStandardMaterial({
        color: 0xcfe6ea, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.17, depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 1.4,
      }),
      glow: lit(0xd8e4ea, new THREE.Color(0.72, 0.9, 1.0)),
      growLight: lit(0xe8d8e8, new THREE.Color(1.0, 0.62, 0.95)),
      beacon: lit(0x551111, new THREE.Color(1.0, 0.08, 0.04)),
    };
    for (const material of Object.values(m)) applyAtmosphericHaze(material, this.planet.hazeUniforms);
    return m;
  }

  /** Place a building and turn its footprint into a collider. */
  _put(kit, build, x, z, yaw, options) {
    kit.place(x, z, yaw, this.drop(x, z));
    const foot = build(options);
    for (const f of [foot, foot?.also]) if (f) this._solid(x, z, yaw, f);
    return foot;
  }

  _solid(x, z, yaw, { x: dx = 0, z: dz = 0, r, hx, hz, height = 3 }) {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const local = this.point(x + dx * c + dz * s, z - dx * s + dz * c);
    if (r) {
      this.colliders.push({ local, r, height });
      return;
    }
    const ax = this.x.clone().multiplyScalar(c).addScaledVector(this.z, -s);
    const az = this.x.clone().multiplyScalar(s).addScaledVector(this.z, c);
    this.colliders.push({ local, r: Math.hypot(hx, hz), box: { ax, az, hx, hz }, height });
  }

  _prop(name, x, z, yaw = 0, { scale = 1, y = 0, solid = 0 } = {}) {
    if (!this._props.has(name)) this._props.set(name, []);
    this._props.get(name).push(at(x, this.drop(x, z) + y, z, yaw).scale(new THREE.Vector3(scale, scale, scale)));
    if (solid) this._solid(x, z, yaw, { r: solid, height: 1.1 });
  }

  _layout(rng) {
    const kit = new TownKit();
    const plants = getPlantAssets();

    // --- Buildings round the plaza, between the roads ---
    const plant = (kitFrame) => (x, y, z, size) => this._leaves.push({ m: kitFrame.clone().multiply(at(x, y, z, rng.range(0, TAU))), size, fern: rng.chance(0.35) });
    const slots = [22.5, 67.5, 112.5, 157.5, 202.5, 247.5, 292.5, 337.5];
    const kinds = ['hab', 'block', 'dome', 'hab', 'block', 'hab', 'dome', 'hab'];
    // Each town starts the sequence somewhere else, so no two share a plan.
    const turn = rng.int(0, 7);
    slots.forEach((deg, i) => {
      const kind = kinds[(i + turn) % 8];
      const [x, z] = polar(kind === 'hab' ? 31 : 30, deg);
      const yaw = inward(x, z);
      let foot;
      if (kind === 'dome') foot = this._put(kit, (o) => B.dome(kit, rng, o), x, z, yaw, { plant: plant(at(x, this.drop(x, z), z, yaw)) });
      else if (kind === 'block') foot = this._put(kit, () => B.block(kit, rng), x, z, yaw);
      else foot = this._put(kit, (o) => B.hab(kit, rng, o), x, z, yaw, { bays: rng.int(3, 4) });
      // Over the door.
      const out = (foot.hz ?? foot.r) + (kind === 'dome' ? 2.6 : 0.7);
      this._light(x + Math.sin(yaw) * out, z + Math.cos(yaw) * out, 2.9, 12, DOORLIGHT);
      // Everyday clutter against the walls.
      if (kind !== 'dome') {
        const side = rng.chance(0.5) ? 1 : -1;
        const w = kind === 'hab' ? 4.3 : 5.7;
        const around = (dx, dz) => [x + dx * Math.cos(yaw) + dz * Math.sin(yaw), z - dx * Math.sin(yaw) + dz * Math.cos(yaw)];
        this._prop('cabinet', ...around(side * w, 1.2), yaw + (side * Math.PI) / 2, { solid: 0.4 });
        this._prop('aircon', ...around(-side * w, rng.range(-2, 1)), yaw - (side * Math.PI) / 2, { solid: 0.6, scale: 1.2 });
        for (let k = 0; k < rng.int(2, 4); k++) {
          this._prop(rng.pick(['crate', 'bin', 'barrel', 'case', 'tank']), ...around(side * (w + rng.range(0, 0.9)), 2.4 + k * 0.75), rng.range(0, TAU), { scale: 1.15 });
        }
        this._prop('planter', ...around(1.9, kind === 'hab' ? 7.1 : 5.6), yaw);
        this._prop('planter', ...around(-1.9, kind === 'hab' ? 7.1 : 5.6), yaw);
      }
    });

    // --- Plaza ---
    for (const [deg, post] of [[45, 'trader'], [135, 'vendor'], [225, null]]) {
      const [x, z] = polar(14.5, deg);
      const yaw = inward(x, z);
      if (post) {
        this._put(kit, () => B.stall(kit, rng), x, z, yaw);
        this._light(x, z, 2.5, 9, LAMPLIGHT);
        const [px, pz] = polar(15.1, deg);
        this.posts.push({ x: px, z: pz, yaw, pose: 'stand', role: post });
        for (const k of [-1, 1]) this._prop(rng.pick(['barrel', 'crate', 'case']), ...polar(14.5, deg + k * 12.5), rng.range(0, 6), { scale: 1.1 });
      } else {
        for (const [dx, dz, t] of [[-1.6, 0, 0.3], [1.8, 1.4, 1.9], [0.6, -2.4, 4]]) this._prop('seats', x + dx, z + dz, t, { solid: 0.7 });
      }
    }
    for (let i = 0; i < 6; i++) {
      const [x, z] = polar(3.1, i * 60);
      this._prop('planter', x, z, inward(x, z), { scale: 1.5 });
    }
    kit.place(0, 0, 0);
    kit.raise('hull', Array.from({ length: 16 }, (_, i) => polar(2.1, i * 22.5)), -0.2, 0.7);
    kit.raise('soil', Array.from({ length: 16 }, (_, i) => polar(1.9, i * 22.5)), 0.5, 0.74);
    this._solid(0, 0, 0, { r: 3.5, height: 0.9 });
    for (let i = 0; i < 9; i++) this._leaves.push({ m: at(rng.range(-1.2, 1.2), 0.72, rng.range(-1.2, 1.2), rng.range(0, 6)), size: rng.range(0.9, 1.9), fern: i % 3 === 0 });

    // --- Roads' ends: landing pad, solar field, works yard, mast ---
    const dock = 53;
    this._put(kit, () => B.landingPad(kit), dock, 0, 0);
    this._put(kit, () => B.sign(kit), 36.5, -5.2, Math.PI / 2 + 0.25);
    for (const [x, z, yaw, y] of [[45, 16.5, 0.1, 0], [45.3, 16.3, 0.14, 2.62], [52, 18, -0.06, 0], [44.5, -17, 0.5, 0]]) {
      this._put(kit, () => B.container(kit, rng, y), x, z, yaw);
    }
    for (let i = 0; i < 8; i++) this._prop(['crate', 'case', 'bin'][i % 3], 42 + (i % 4) * 0.8, 12.6 + Math.floor(i / 4) * 0.8, rng.range(0, 0.4), { scale: 1.3 });
    for (let i = 0; i < 6; i++) this._put(kit, () => B.solar(kit), -47 - (i % 2) * 6.6, -11 + Math.floor(i / 2) * 11, Math.PI / 2);
    this._put(kit, () => B.tanks(kit, rng), 7, 47, 0);
    this._put(kit, () => B.tanks(kit, rng), -2.5, 50, 0.1);
    this._prop('generator', 1.5, 41.5, 0.4, { scale: 1.5, solid: 0.7 });
    this._prop('chest', 3.1, 42.4, -0.5, { scale: 1.2, solid: 0.4 });
    for (let i = 0; i < 5; i++) this._prop('barrel', -5 + (i % 3) * 0.66, 42.5 + Math.floor(i / 3) * 0.68, i);
    this._put(kit, () => B.mast(kit, rng), 0, -49, 0.3);
    for (const z of [-6.5, 6.5]) for (let i = 0; i < 2; i++) this._prop('barrier', 40.5, z + Math.sign(z) * i * 1.9, Math.PI / 2, { scale: 1.1, solid: 0.6 });

    // --- Street lamps ---
    for (let i = 0; i < 4; i++) {
      for (const [r, off] of [[20, 9], [33, -6]]) {
        const [x, z] = polar(r, i * 90 + off);
        const [cx, cz] = polar(r, i * 90); // lean out over the road
        const yaw = Math.atan2(cx - x, cz - z);
        this._put(kit, () => B.lamp(kit), x, z, yaw);
        this._light(x + Math.sin(yaw) * 1.35, z + Math.cos(yaw) * 1.35, 4.9, 21, LAMPLIGHT);
      }
    }

    // --- Paving ---
    this._pave(kit);

    // --- Walkways ---
    const node = (r, deg) => {
      const [x, z] = polar(r, deg);
      this.nodes.push({ x, z });
      return this.links.push([]) - 1;
    };
    const link = (a, b) => { this.links[a].push(b); this.links[b].push(a); };
    const ring = Array.from({ length: 8 }, (_, i) => node(8.6, i * 45));
    ring.forEach((a, i) => link(a, ring[(i + 1) % 8]));
    for (let i = 0; i < 4; i++) {
      const near = node(22, i * 90);
      const far = node(i === 0 ? 39 : 37, i * 90);
      link(ring[i * 2], near);
      link(near, far);
      for (const side of [-1, 1]) link(near, node(20.5, i * 90 + side * 19));
    }

    // --- People with somewhere to be ---
    const circleOf = (cx, cz, r, people) => people.forEach(([pose, role], i) => {
      const a = (i / people.length) * TAU + 0.5;
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      this.posts.push({ x, z, yaw: Math.atan2(cx - x, cz - z), pose, role, group: `${cx}` });
    });
    circleOf(...polar(14.2, 315), 0.75, [['talk', 'settler'], ['listen', 'trader'], ['listen', 'scout']]);
    circleOf(38.5, -2.8, 0.7, [['talk2', 'officer'], ['listen', 'engineer']]);
    this.posts.push({ x: 1.6, z: 40.4, yaw: 0.05, pose: 'work', role: 'engineer' });
    this.posts.push({ x: 39.5, z: 4.2, yaw: Math.PI / 2, pose: 'stand', role: 'guard' });
    this.posts.push({ x: 41, z: -4.4, yaw: -Math.PI / 2, pose: 'stand', role: 'officer' });
    this.posts.push({ x: 2.7, z: -25, yaw: 0, pose: 'stand', role: 'scientist' });
    circleOf(...polar(14, 190), 0.7, [['talk', 'medic'], ['f_talk', 'scientist']]);

    // --- Meshes ---
    const SHADOWLESS = new Set(['glass', 'litGlass', 'domeGlass', 'glow', 'growLight', 'beacon', 'stripe', 'sign']);
    for (const [name, geometry] of kit.finish()) {
      const mesh = new THREE.Mesh(geometry, this.materials[name]);
      mesh.castShadow = !SHADOWLESS.has(name) && name !== 'pad';
      mesh.receiveShadow = name !== 'domeGlass';
      if (name === 'domeGlass') mesh.renderOrder = 2;
      this.group.add(mesh);
    }
    this._buildProps();
    this._buildLeaves(plants, rng);
    this._parkShip(rng, dock);
  }

  /** Plaza and roads: thin sheets that follow the ground's curve. */
  _pave(kit) {
    const sheet = (points, cells) => {
      const v = [];
      const put = (p) => v.push(p[0], this.drop(p[0], p[1]) + 0.03, p[1]);
      for (const [a, b, c, d] of cells) for (const i of [a, c, b, a, d, c]) put(points[i]);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
      g.computeVertexNormals();
      kit.place(0, 0, 0);
      kit.add('pad', g);
    };
    const rings = [2, 6, 10, 14, 18.5];
    const N = 40;
    const points = rings.flatMap((r) => Array.from({ length: N }, (_, i) => polar(r, (i / N) * 360)));
    const cells = [];
    for (let k = 0; k < rings.length - 1; k++) for (let i = 0; i < N; i++) cells.push([k * N + i, (k + 1) * N + i, (k + 1) * N + ((i + 1) % N), k * N + ((i + 1) % N)]);
    sheet(points, cells);
    for (let i = 0; i < 80; i++) {
      const [a, b] = [i, i + 1].map((k) => polar(18.5, k * 4.5));
      if (Math.min(...[0, 90, 180, 270, 360].map((d) => Math.abs(d - (i + 0.5) * 4.5))) < 7) continue; // roads
      kit.place(0, 0, 0);
      kit.beam('hullTwo', new THREE.Vector3(a[0], this.drop(...a) + 0.03, a[1]), new THREE.Vector3(b[0], this.drop(...b) + 0.03, b[1]), 0.24);
    }
    for (const r of [7.1, 10.2]) {
      const g = new THREE.RingGeometry(r, r + 0.12, 64).rotateX(-Math.PI / 2).translate(0, 0.045, 0);
      kit.place(0, 0, 0);
      kit.add('stripe', g);
    }
    for (const [deg, to] of [[0, 42.4], [90, 43], [180, 42], [270, 46]]) {
      const road = [];
      const steps = 8;
      for (let i = 0; i <= steps; i++) {
        const r = 18.2 + ((to - 18.2) * i) / steps;
        const [x, z] = polar(r, deg);
        const [sx, sz] = polar(2.2, deg + 90);
        road.push([x - sx, z - sz], [x + sx, z + sz]);
      }
      // Kerbs, and a painted line down the middle.
      kit.place(0, 0, 0);
      for (let i = 0; i < steps; i++) {
        for (const s of [0, 1]) {
          const [a, b] = [road[i * 2 + s], road[i * 2 + 2 + s]].map(([x, z]) => new THREE.Vector3(x, this.drop(x, z) + 0.02, z));
          kit.beam('hullTwo', a, b, 0.2);
        }
        const mid = (k, f) => [0, 1].map((n) => (road[k * 2][n] + road[k * 2 + 1][n]) / 2 * (1 - f) + (road[k * 2 + 2][n] + road[k * 2 + 3][n]) / 2 * f);
        const [a, b] = [mid(i, 0.2), mid(i, 0.7)].map(([x, z]) => new THREE.Vector3(x, this.drop(x, z) - 0.02, z));
        kit.beam('stripe', a, b, 0.12);
      }
      sheet(road, Array.from({ length: steps }, (_, i) => [i * 2, i * 2 + 2, i * 2 + 3, i * 2 + 1]));
    }
  }

  _buildProps() {
    for (const [name, matrices] of this._props) {
      for (const mesh of townAssets?.props.get(name) ?? []) {
        const material = new THREE.MeshStandardMaterial({ map: mesh.map, normalMap: mesh.normalMap, roughness: 0.75, metalness: 0.1, envMapIntensity: 0.3 });
        applyAtmosphericHaze(material, this.planet.hazeUniforms);
        const pool = new THREE.InstancedMesh(mesh.geometry, material, matrices.length);
        matrices.forEach((m, i) => pool.setMatrixAt(i, m));
        pool.computeBoundingSphere();
        pool.castShadow = pool.receiveShadow = true;
        pool.userData.shared = true;
        this.group.add(pool);
      }
    }
  }

  /** Greenery in the glasshouses and planters. */
  _buildLeaves(plants, rng) {
    for (const [fern, sheetName] of [[false, 'leaf'], [true, 'fern']]) {
      const sheet = plants.sheet(sheetName);
      const list = this._leaves.filter((l) => l.fern === fern);
      if (!sheet || !list.length) continue;
      const { leaf: geometry } = fern ? buildFern({ seed: 4, fronds: 11 }) : buildBush({ seed: 9, height: 1, cards: 16 });
      const material = new THREE.MeshStandardMaterial({
        map: sheet.map, normalMap: sheet.normalMap, alphaTest: 0.42, alphaToCoverage: true, side: THREE.DoubleSide, roughness: 0.75,
        color: fern ? new THREE.Color(0.75, 0.95, 0.5) : new THREE.Color(0.55, 0.72, 0.34),
      });
      applyAtmosphericHaze(material, this.planet.hazeUniforms);
      const mesh = new THREE.InstancedMesh(geometry, material, list.length);
      const scale = new THREE.Vector3();
      list.forEach((l, i) => {
        mesh.setMatrixAt(i, l.m.clone().scale(scale.setScalar(l.size * (fern ? 0.9 : 1))));
        mesh.setColorAt(i, new THREE.Color().setScalar(rng.range(0.75, 1.15)));
      });
      mesh.computeBoundingSphere();
      mesh.castShadow = mesh.receiveShadow = true;
      this.group.add(mesh);
    }
  }

  _parkShip(rng, x) {
    const rig = createPlayerShip(rng.pick(['explorer', 'interceptor', 'nighthawk']));
    const box = new THREE.Box3().setFromObject(rig.group);
    const size = box.getSize(new THREE.Vector3());
    const k = Math.min(1.6, 13 / Math.max(size.x, size.z));
    rig.group.scale.multiplyScalar(k);
    rig.group.position.set(x, this.drop(x, 0) + 0.12 - box.min.y * k, 0);
    rig.group.rotation.y = rng.range(0, TAU);
    rig.group.traverse((n) => { if (n.isMesh) n.castShadow = n.receiveShadow = true; });
    this.ship = rig.group;
    this.group.add(rig.group);
    this._solid(x, 0, 0, { r: Math.min(5, (Math.min(size.x, size.z) * k) / 2), height: size.y * k });
    this.shuttle = new Shuttle(this.game, rig.group, rig, this.colliders.at(-1));
  }

  /** A lamp for lamps.js: town metres, height above ground, reach. */
  _light(x, z, height, reach, color) {
    const at = this.point(x, z);
    this.lamps.push({ at: at.addScaledVector(this.up, height), reach, color });
  }

  /** @param {number} night 0 in daylight … 1 after dark */
  update(dt, night, elapsed) {
    this.shuttle.update(dt, elapsed);
    const m = this.materials;
    m.beacon.emissiveIntensity = (elapsed % 2 < 0.25 ? 9 : 0.3) * (0.4 + night * 0.6);
    if (Math.abs(night - this._night) < 0.01) return;
    this._night = this.night = night;
    // The eye opens up in the dark, so lamps need far less than by day.
    m.litGlass.emissiveIntensity = 0.12 + night * 0.16;
    m.glow.emissiveIntensity = 0.35 + night * 0.9;
    m.growLight.emissiveIntensity = 0.8;
    m.sign.emissiveIntensity = night * 0.16;
  }

  dispose() {
    this.shuttle.dispose();
    this.group.removeFromParent();
    this.group.traverse((node) => {
      if (!node.isMesh || this.ship === node || node.userData.shared) return;
      let p = node.parent;
      while (p && p !== this.ship) p = p.parent;
      if (!p) node.geometry.dispose();
    });
    for (const material of Object.values(this.materials)) material.dispose();
    this.signMap.dispose();
    this.solarMap.dispose();
  }
}
