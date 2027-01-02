import * as THREE from 'three';
import { showInMirror } from '../../core/post/LiveMirror.js';
import { Rng } from '../../core/math/rng.js';
import { townAxes } from '../town/Town.js';
import { CITY_GROUND, KERB, SIDEWALK, planCity } from './CityPlan.js';
import { Sheet } from './Sheet.js';
import { Builder } from './towers.js';
import { addSign, signMaterial } from './CitySigns.js';
import { solidMaterial, streetMaterial, wallMaterial } from './cityMaterials.js';
import { townLight } from './cityLight.js';
import { CityTraffic } from './CityTraffic.js';
import { StreetProps } from './StreetProps.js';
import { Signals } from './Signals.js';
import { CityCrowd } from './CityCrowd.js';
import { vehicleClock } from './vehicles.js';

/**
 * One city: raises everything on its plan, and keeps its light.
 *
 * Geometry is in city space: the origin is the middle of the city at street
 * level, y up. The ground follows the planet, so things far from the middle
 * stand lower and lean outwards; `spot` and `frameAt` do that sum.
 *
 * Raising a city takes a second or so of work, spread over many frames.
 */

const SECTOR = 290;
const PLAN_SIZE = 960; // metres covered by the light plan
const SUN_REACH = 520;
const SUN_DEPTH = 2400;
const BUDGET = 7; // ms of building per frame

const _v = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _inv = new THREE.Matrix4();
const BIAS = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

export class City {
  /**
   * @param {import('../../core/Game.js').Game} game
   * @param {{ planet: any, dir: THREE.Vector3, height: number, name: string, plan: object }} site
   */
  constructor(game, site) {
    this.game = game;
    this.site = site;
    this.planet = site.planet;
    this.plan = site.plan;
    this.look = this.plan.look;
    this.radius = this.planet.radius + site.height;
    this.up = site.dir.clone();
    Object.assign(this, townAxes(this.up));
    this.origin = this.up.clone().multiplyScalar(this.radius);
    this.group = new THREE.Group();
    this.group.position.copy(this.origin);
    this.group.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(this.x, this.up, this.z));
    this.uNight = { value: 0 };
    this.uClock = { value: 0 };
    this.night = 0;
    this.lamps = [];
    /** Solid boxes { local, box, r, height }, and a grid to find the near ones. */
    this.boxes = [];
    /** The player as the city sees them, and things left in the road. */
    this.me = { x: 1e6, z: 1e6, h: 0, vx: 0, vz: 0, v: 0, r: 0.4, half: 0.4, foot: true, here: false };
    this.obstacles = [];
    this._grid = new Map();
    this.sectors = new Map();
    this.ready = false;
    this._sunWas = new THREE.Vector3();
    this.mobile = game.engine.isMobile;
  }

  // --- Where things are -----------------------------------------------------

  /** City space for a spot on the ground plan, h metres above the streets. */
  spot(x, z, h = 0, out = new THREE.Vector3()) {
    const R = this.radius;
    const k = (R + h) / Math.hypot(x, R, z);
    return out.set(x * k, R * k - R, z * k);
  }

  /** Frame standing upright at a spot, its z axis turned by yaw from south. */
  frameAt(x, z, yaw = 0, h = 0, out = new THREE.Matrix4()) {
    const p = this.spot(x, z, h, _p);
    _y.set(x, this.radius, z).normalize();
    _x.set(Math.cos(yaw), 0, -Math.sin(yaw)).addScaledVector(_y, -Math.cos(yaw) * _y.x + Math.sin(yaw) * _y.z).normalize();
    _z.crossVectors(_x, _y);
    return out.makeBasis(_x, _y, _z).setPosition(p);
  }

  /** Planet-local point for a spot (the towns' interface). */
  point(x, z, out = new THREE.Vector3(), h = 0) {
    return out.copy(this.origin).addScaledVector(this.x, x).addScaledVector(this.z, z).setLength(this.radius + h);
  }

  /** Ground plan coordinates { x, z, h } of a planet-local point. */
  locate(local, out = {}) {
    const u = local.dot(this.up);
    out.x = (local.dot(this.x) / u) * this.radius;
    out.z = (local.dot(this.z) / u) * this.radius;
    out.h = local.length() - this.radius;
    return out;
  }

  // --- Building ---------------------------------------------------------------

  _sector(x, z) {
    const i = Math.floor(x / SECTOR + 0.5);
    const j = Math.floor(z / SECTOR + 0.5);
    const key = `${i},${j}`;
    if (!this.sectors.has(key)) {
      this.sectors.set(key, {
        at: this.spot(i * SECTOR, j * SECTOR, 20), rng: new Rng(`sector:${key}:${this.site.name}`),
        walls: new Sheet({ uv: 2, color: 3, aWall: 4, aGlass: 4, aSkin: 2 }), solid: new Sheet({ color: 3, aSurf: 3 }),
        signs: new Sheet({ uv: 2, aSign: 3 }), small: new Sheet({ color: 3, aSurf: 3 }),
      });
    }
    return this.sectors.get(key);
  }

  /** Raise the city over several frames. */
  async build() {
    const { plan, look, planet } = this;
    const haze = planet.hazeUniforms;
    let began = performance.now();
    const breathe = async () => {
      if (performance.now() - began < BUDGET || this.hurry) return;
      await new Promise((r) => setTimeout(r));
      began = performance.now();
    };
    this.materials = {
      walls: wallMaterial(look, haze, this.uNight), solid: solidMaterial(haze, this.uNight), street: streetMaterial(look, haze, this.uNight),
      signs: signMaterial(look, haze, this.uNight, this.uClock, this.site.name),
    };
    const street = this._pave();
    this._addMesh(street, this.materials.street, { receive: true });
    await breathe();

    const builder = new Builder({ look });
    for (const b of plan.buildings) {
      const sector = this._sector(b.x, b.z);
      const frame = this.frameAt(b.x, b.z, 0, KERB);
      builder.walls = sector.walls;
      builder.solid = sector.solid;
      sector.walls.frame.copy(frame);
      sector.solid.frame.copy(frame);
      builder.sign = (w, h, at, kind) => addSign(sector.signs, w, h, _m.multiplyMatrices(frame, at), kind, sector.rng);
      builder.block = (cx, cz, hx, hz, top, yaw = 0) => this._addBox(b.x + cx, b.z + cz, hx, hz, top + KERB, yaw);
      builder.raise(b);
      await breathe();
    }
    for (const lamp of plan.lamps) this._lamp(lamp);
    await breathe();
    this.props = new StreetProps(this);
    this.signals = new Signals(this);
    this.signals.build();
    this._plaza();
    this._port();
    for (const p of plan.parks) this._park(p);
    await breathe();
    for (const tree of plan.trees) this._treePit(tree);

    for (const sector of this.sectors.values()) {
      sector.meshes = [
        this._addMesh(sector.walls, this.materials.walls), this._addMesh(sector.solid, this.materials.solid),
      ].filter(Boolean);
      sector.near = [
        this._addMesh(sector.signs, this.materials.signs), this._addMesh(sector.small, this.materials.solid, { cast: true }),
      ].filter(Boolean);
      for (const key of ['walls', 'solid', 'signs', 'small']) sector[key] = null;
      await breathe();
    }
    await this._drawPlan(breathe);
    this._setUpSun();
    this.traffic = new CityTraffic(this.game, this);
    this.crowd = new CityCrowd(this.game, this);
    this.ready = true;
  }

  _addMesh(sheet, material, { cast = false } = {}) {
    if (!sheet.count) return null;
    const mesh = new THREE.Mesh(sheet.geometry(), material);
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    this.group.add(showInMirror(mesh));
    return mesh;
  }

  _addBox(x, z, hx, hz, height, yaw = 0, under) {
    const f = this.frameAt(x, z, yaw);
    const turn = (v) => v.applyQuaternion(this.group.quaternion);
    const ax = turn(new THREE.Vector3().setFromMatrixColumn(f, 0));
    const az = turn(new THREE.Vector3().setFromMatrixColumn(f, 2));
    const box = { local: this.point(x, z), r: Math.hypot(hx, hz), height, box: { ax, az, hx, hz, under }, x, z, hx, hz, yaw };
    this.boxes.push(box);
    const reach = Math.hypot(hx, hz);
    for (let i = Math.floor((x - reach) / 32); i <= Math.floor((x + reach) / 32); i++) {
      for (let j = Math.floor((z - reach) / 32); j <= Math.floor((z + reach) / 32); j++) {
        const key = i * 1000 + j;
        if (!this._grid.has(key)) this._grid.set(key, []);
        this._grid.get(key).push(box);
      }
    }
    return box;
  }

  /** Boxes around a spot on the plan. */
  boxesNear(x, z) {
    return this._grid.get(Math.floor(x / 32) * 1000 + Math.floor(z / 32)) ?? [];
  }

  /**
   * How far a round thing (radius r, feet h metres up) at a spot has to move to
   * be clear of everything solid, or null when it is.
   */
  pushOut(x, z, r, h = 0) {
    let px = 0;
    let pz = 0;
    for (const b of this.boxesNear(x, z)) {
      if (h > b.height - 0.5 || h < (b.box.under ?? -1)) continue;
      const dx = x + px - b.x;
      const dz = z + pz - b.z;
      const c = Math.cos(b.yaw);
      const s = Math.sin(b.yaw);
      const u = dx * c - dz * s;
      const w = dx * s + dz * c;
      const ou = b.hx + r - Math.abs(u);
      const ow = b.hz + r - Math.abs(w);
      if (ou <= 0 || ow <= 0) continue;
      if (ou < ow) { const k = Math.sign(u) * ou; px += c * k; pz -= s * k; } else { const k = Math.sign(w) * ow; px += s * k; pz += c * k; }
    }
    return px || pz ? { x: px, z: pz } : null;
  }

  /** Top of whatever stands at a spot, no higher than `below`. */
  topAt(x, z, below = Infinity) {
    let top = this.plan.floorAt(x, z);
    for (const b of this.boxesNear(x, z)) {
      if (b.height <= top || b.height > below) continue;
      const dx = x - b.x;
      const dz = z - b.z;
      const c = Math.cos(b.yaw);
      const s = Math.sin(b.yaw);
      if (Math.abs(dx * c - dz * s) <= b.hx && Math.abs(dx * s + dz * c) <= b.hz) top = b.height;
    }
    return top;
  }

  // --- Streets --------------------------------------------------------------

  _pave() {
    const { plan } = this;
    const s = new Sheet({ uv: 2, aRoad: 4 });
    const p = new THREE.Vector3();
    const patch = (x0, x1, z0, z1, h, road, uvOf, cell = 16) => {
      s.set('aRoad', ...road);
      const nx = Math.max(1, Math.ceil((x1 - x0) / cell));
      const nz = Math.max(1, Math.ceil((z1 - z0) / cell));
      const base = s.count;
      for (let j = 0; j <= nz; j++) {
        for (let i = 0; i <= nx; i++) {
          const x = x0 + ((x1 - x0) * i) / nx;
          const z = z0 + ((z1 - z0) * j) / nz;
          this.spot(x, z, h, p);
          s.vertex(p.x, p.y, p.z, x / this.radius, 1, z / this.radius, { uv: uvOf ? uvOf(x, z) : [x, z] });
          if (i < nx && j < nz) {
            const k = base + j * (nx + 1) + i;
            s.index.push(k, k + nx + 1, k + 1, k + 1, k + nx + 1, k + nx + 2);
          }
        }
      }
    };
    for (const t of plan.streets) {
      const len = t.to - t.from;
      const h = t.width / 2;
      if (t.alongX) patch(t.from, t.to, t.at - h, t.at + h, 0, [0, t.width, len, t.id], (x, z) => [z - t.at, x - t.from]);
      else patch(t.at - h, t.at + h, t.from, t.to, 0, [0, t.width, len, t.id], (x, z) => [t.at - x, z - t.from]);
    }
    for (const c of plan.crossings) patch(c.x - c.hx, c.x + c.hx, c.z - c.hz, c.z + c.hz, 0, [1, c.hx * 2, c.hz * 2, c.id]);
    for (const b of plan.blocks) {
      if (b.kind === 'park') {
        const w = SIDEWALK;
        patch(b.x0, b.x1, b.z0, b.z0 + w, KERB, [2, 0, 0, 0]);
        patch(b.x0, b.x1, b.z1 - w, b.z1, KERB, [2, 0, 0, 0]);
        patch(b.x0, b.x0 + w, b.z0 + w, b.z1 - w, KERB, [2, 0, 0, 0]);
        patch(b.x1 - w, b.x1, b.z0 + w, b.z1 - w, KERB, [2, 0, 0, 0]);
        patch(b.x - 1.6, b.x + 1.6, b.z0 + w, b.z1 - w, 0.06, [2, 0, 0, 0], null, 6);
        patch(b.x0 + w, b.x1 - w, b.z - 1.6, b.z + 1.6, 0.05, [2, 0, 0, 0], null, 6);
      } else patch(b.x0, b.x1, b.z0, b.z1, KERB, [2, b.x1 - b.x0, b.z1 - b.z0, b.i * 17 + b.j], (x, z) => [x - b.x0, z - b.z0]);
      // Kerbs.
      s.set('aRoad', 3, 0, 0, 0);
      const edge = (x0, z0, x1, z1) => {
        const n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 16);
        for (let i = 0; i < n; i++) {
          const a = [x0 + ((x1 - x0) * i) / n, z0 + ((z1 - z0) * i) / n];
          const c = [x0 + ((x1 - x0) * (i + 1)) / n, z0 + ((z1 - z0) * (i + 1)) / n];
          const u = Math.hypot(a[0] - x0, a[1] - z0);
          s.quad(this.spot(a[0], a[1], -0.3).toArray(), this.spot(c[0], c[1], -0.3).toArray(), this.spot(c[0], c[1], KERB).toArray(), this.spot(a[0], a[1], KERB).toArray(), [u, -0.3, u + Math.hypot(c[0] - a[0], c[1] - a[1]), KERB]);
        }
      };
      edge(b.x0, b.z1, b.x1, b.z1);
      edge(b.x1, b.z1, b.x1, b.z0);
      edge(b.x1, b.z0, b.x0, b.z0);
      edge(b.x0, b.z0, b.x0, b.z1);
    }
    return s;
  }

  // --- Street furniture -------------------------------------------------------

  _small(x, z, yaw = 0, h = KERB) {
    const s = this._sector(x, z).small;
    this.frameAt(x, z, yaw, h, s.frame);
    return s;
  }

  /** Lamp post whose arm reaches out over the road (its +z). */
  _lamp({ x, z, yaw }) {
    const s = this._small(x, z, yaw);
    s.set('color', 0.06, 0.065, 0.07).set('aSurf', 0.45, 0.6, 0);
    s.tube(0.11, 0.07, 7.2, 0, 0, 0, 6, false);
    s.tube(0.2, 0.16, 0.7, 0, 0, 0, 6);
    s.beam([0, 7.1, 0], [0, 7.5, -1.9], 0.09);
    s.box(0.34, 0.1, 1.0, 0, 7.44, -2.1, 0, '');
    s.set('color', 1, 0.78, 0.5).set('aSurf', 0.5, 0, 5);
    s.box(0.26, 0.04, 0.85, 0, 7.4, -2.1, 0, '');
    this._addBox(x, z, 0.14, 0.14, 7);
  }

  /** Trunk, and the square of soil it stands in under an iron grate. */
  _treePit({ x, z }) {
    this._addBox(x, z, 0.22, 0.22, 6);
    const s = this._small(x, z);
    s.set('color', 0.05, 0.036, 0.024).set('aSurf', 1, 0, 0);
    s.box(1.5, 0.015, 1.5, 0, 0, 0);
    s.set('color', 0.09, 0.075, 0.062).set('aSurf', 0.62, 0.5, 0);
    for (const e of [-1, 1]) {
      s.box(1.62, 0.035, 0.07, 0, 0, e * 0.78);
      s.box(0.07, 0.035, 1.5, e * 0.78, 0, 0);
      for (let i = 0; i < 4; i++) {
        s.box(1.5, 0.028, 0.045, 0, 0, e * (0.66 - i * 0.09));
        s.box(0.045, 0.03, 1.5, e * (0.66 - i * 0.2), 0, 0);
      }
    }
  }

  /** The square in the middle: a pool with a ring of light, steps and planters. */
  _plaza() {
    const { plaza } = this.plan;
    const s = this._sector(plaza.x, plaza.z).solid;
    this.frameAt(plaza.x, plaza.z, 0, KERB, s.frame);
    const grey = () => s.set('color', 0.52, 0.5, 0.47).set('aSurf', 0.7, 0, 0);
    grey();
    s.tube(11.5, 11.5, 0.25, 0, 0, 0, 40);
    s.tube(10.5, 10.5, 0.5, 0, 0, 0, 40);
    s.set('color', 0.02, 0.07, 0.09).set('aSurf', 0.05, 0.1, 0);
    s.tube(9.6, 9.6, 0.52, 0, 0, 0, 40);
    grey();
    s.tube(2.6, 2.2, 1.6, 0, 0.5, 0, 24);
    const n = new THREE.Color(this.look.neon[0]);
    s.set('color', n.r, n.g, n.b).set('aSurf', 0.5, 0, 2.2);
    s.tube(10.55, 10.55, 0.06, 0, 0.42, 0, 40, false);
    s.tube(2.3, 2.3, 0.1, 0, 2.0, 0, 24, false);
    this._addBox(plaza.x, plaza.z, 7.4, 7.4, KERB + 0.5);
    this._addBox(plaza.x, plaza.z, 1.8, 1.8, KERB + 2.1);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const x = plaza.x + Math.cos(a) * 21;
      const z = plaza.z + Math.sin(a) * 21;
      const t = this._small(x, z, -a);
      t.set('color', 0.5, 0.48, 0.45).set('aSurf', 0.8, 0, 0);
      t.box(5, 0.5, 2.2, 0, 0, 0);
      t.set('color', 0.06, 0.12, 0.03).set('aSurf', 1, 0, 0);
      t.box(4.6, 0.7, 1.8, 0, 0, 0);
      this._addBox(x, z, 2.5, 1.1, KERB + 0.5, -a);
    }
  }

  /** Landing decks with edge lights. */
  _port() {
    for (const { x, z, r } of this.plan.pads) {
      const s = this._sector(x, z).solid;
      this.frameAt(x, z, 0, KERB, s.frame);
      s.set('color', 0.12, 0.125, 0.13).set('aSurf', 0.85, 0.1, 0);
      s.tube(r, r, 0.5, 0, 0, 0, 32);
      s.set('color', 0.75, 0.62, 0.16).set('aSurf', 0.8, 0, 0);
      const ring = (a, b, y) => {
        for (let i = 0; i < 32; i++) {
          const t0 = (i / 32) * Math.PI * 2;
          const t1 = ((i + 1) / 32) * Math.PI * 2;
          s.quad([Math.cos(t0) * b, y, -Math.sin(t0) * b], [Math.cos(t1) * b, y, -Math.sin(t1) * b], [Math.cos(t1) * a, y, -Math.sin(t1) * a], [Math.cos(t0) * a, y, -Math.sin(t0) * a]);
        }
      };
      ring(r * 0.8, r * 0.84, 0.53);
      ring(r * 0.36, r * 0.4, 0.53);
      for (let i = 0; i < 4; i++) s.box(i % 2 ? r * 0.3 : 0.5, 0.02, i % 2 ? 0.5 : r * 0.3, i % 2 ? (i - 2) * r * 0.6 : 0, 0.52, i % 2 ? 0 : (i - 1) * r * 0.6);
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        s.set('color', i % 2 ? 0.1 : 1, i % 2 ? 0.8 : 0.5, i % 2 ? 1 : 0.15).set('aSurf', 0.5, 0, 4);
        s.box(0.3, 0.12, 0.3, Math.cos(a) * (r - 0.4), 0.5, Math.sin(a) * (r - 0.4), a);
      }
      this._addBox(x, z, r * 0.92, r * 0.38, KERB + 0.5);
      this._addBox(x, z, r * 0.71, r * 0.71, KERB + 0.5);
      this._addBox(x, z, r * 0.38, r * 0.92, KERB + 0.5);
    }
  }

  _park(b) {
    const s = this._sector(b.x, b.z).solid;
    this.frameAt(b.x, b.z, 0, 0.1, s.frame);
    s.set('color', 0.4, 0.39, 0.37).set('aSurf', 0.85, 0, 0);
    s.tube(4.6, 4.6, 0.35, 0, 0, 0, 24);
    s.tube(1.5, 1.2, 1.6, 0, 0.35, 0, 8);
    s.set('color', 0.35, 0.22, 0.09).set('aSurf', 0.35, 0.9, 0);
    // A bronze ring round a globe: the first settlers' memorial.
    s.tube(1.25, 1.25, 0.2, 0, 1.95, 0, 20);
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2;
      const c = ((i + 1) / 18) * Math.PI * 2;
      s.beam([Math.cos(a) * 2, 4.2 + Math.sin(a) * 2, 0], [Math.cos(c) * 2, 4.2 + Math.sin(c) * 2, 0], 0.22);
    }
    s.tube(0.01, 0.9, 0.9, 0, 3.3, 0, 14, false);
    s.tube(0.9, 0.01, 0.9, 0, 4.2, 0, 14, false);
    this._addBox(b.x, b.z, 1.4, 1.4, 6);
  }

  // --- Light ------------------------------------------------------------------

  /** Ground plan of open sky and of the glow of lamps, shop fronts and neon. */
  async _drawPlan(breathe) {
    const N = 256;
    const high = new Float32Array(N * N);
    const cell = PLAN_SIZE / N;
    for (const b of this.boxes) {
      if (b.height < 3) continue;
      const r = b.r + cell;
      const i0 = Math.floor((b.x - r) / cell + N / 2);
      const i1 = Math.ceil((b.x + r) / cell + N / 2);
      const j0 = Math.floor((b.z - r) / cell + N / 2);
      const j1 = Math.ceil((b.z + r) / cell + N / 2);
      const c = Math.cos(b.yaw);
      const s = Math.sin(b.yaw);
      for (let j = Math.max(0, j0); j <= Math.min(N - 1, j1); j++) {
        for (let i = Math.max(0, i0); i <= Math.min(N - 1, i1); i++) {
          const dx = (i + 0.5 - N / 2) * cell - b.x;
          const dz = (j + 0.5 - N / 2) * cell - b.z;
          if (Math.abs(dx * c - dz * s) < b.hx && Math.abs(dx * s + dz * c) < b.hz) high[j * N + i] = Math.max(high[j * N + i], b.height);
        }
      }
    }
    await breathe();
    const M = 512;
    const glow = new Float32Array(M * M * 3);
    const unit = PLAN_SIZE / M;
    const splat = (x, z, reach, r, g, b) => {
      const ci = x / unit + M / 2;
      const cj = z / unit + M / 2;
      const k = reach / unit;
      for (let j = Math.max(0, Math.floor(cj - k)); j <= Math.min(M - 1, cj + k); j++) {
        for (let i = Math.max(0, Math.floor(ci - k)); i <= Math.min(M - 1, ci + k); i++) {
          const d = Math.hypot(i + 0.5 - ci, j + 0.5 - cj) / k;
          if (d >= 1) continue;
          const f = (1 - d * d) ** 2;
          const o = (j * M + i) * 3;
          glow[o] += r * f; glow[o + 1] += g * f; glow[o + 2] += b * f;
        }
      }
    };
    for (const l of this.plan.lamps) splat(l.x - Math.sin(l.yaw) * 2.1, l.z - Math.cos(l.yaw) * 2.1, 15, 0.5, 0.34, 0.19);
    await breathe();
    const c = new THREE.Color();
    for (const b of this.plan.buildings) {
      const shop = b.kind === 'shops' || b.kind === 'housing';
      const rng = new Rng(`glow${b.seed}`);
      for (const [dx, dz, n, along] of [[0, 1, b.w, 1], [0, -1, b.w, 1], [1, 0, b.d, 0], [-1, 0, b.d, 0]]) {
        for (let t = -n / 2 + 3; t < n / 2; t += 6) {
          c.set(this.look.neon[rng.int(0, this.look.neon.length - 1)]);
          const warm = shop ? 0.35 : 0.7;
          const power = (shop ? 0.13 : 0.07) * rng.range(0.4, 1.4);
          splat(b.x + dx * (b.w / 2 + 1.5) + (along ? t : 0), b.z + dz * (b.d / 2 + 1.5) + (along ? 0 : t), 9,
            power * (c.r * (1 - warm) + warm), power * (c.g * (1 - warm) + warm * 0.75), power * (c.b * (1 - warm) + warm * 0.48));
        }
      }
    }
    await breathe();
    const data = new Uint8Array(M * M * 4);
    const DIRS = Array.from({ length: 12 }, (_, i) => [Math.cos((i / 12) * Math.PI * 2), Math.sin((i / 12) * Math.PI * 2)]);
    const sky = new Float32Array(N * N);
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        let open = 0;
        for (const [dx, dz] of DIRS) {
          let steep = 0;
          for (let s = 1; s < 26; s = Math.ceil(s * 1.35)) {
            const a = Math.round(i + dx * s);
            const b = Math.round(j + dz * s);
            if (a < 0 || b < 0 || a >= N || b >= N) break;
            steep = Math.max(steep, high[b * N + a] / (s * cell));
          }
          open += 1 / (1 + steep * steep); // cos² of the skyline's height
        }
        sky[j * N + i] = open / DIRS.length;
      }
      if (j % 16 === 0) await breathe();
    }
    for (let j = 0; j < M; j++) {
      for (let i = 0; i < M; i++) {
        const o = j * M + i;
        for (let k = 0; k < 3; k++) data[o * 4 + k] = Math.min(255, Math.sqrt(glow[o * 3 + k]) * 255);
        // Blend the coarse sky map over its neighbours.
        const x = Math.min(N - 1.001, Math.max(0, (i - 0.5) / 2));
        const y = Math.min(N - 1.001, Math.max(0, (j - 0.5) / 2));
        const a = Math.floor(x);
        const b = Math.floor(y);
        const fx = x - a;
        const fy = y - b;
        const s = (sky[b * N + a] * (1 - fx) + sky[b * N + a + 1] * fx) * (1 - fy) + (sky[Math.min(N - 1, b + 1) * N + a] * (1 - fx) + sky[Math.min(N - 1, b + 1) * N + a + 1] * fx) * fy;
        data[o * 4 + 3] = (0.16 + 0.84 * s) * 255;
      }
    }
    this.planMap = new THREE.DataTexture(data, M, M, THREE.RGBAFormat);
    this.planMap.minFilter = this.planMap.magFilter = THREE.LinearFilter;
    this.planMap.needsUpdate = true;
  }

  _setUpSun() {
    const size = this.mobile ? 1024 : 2048;
    this.sunTarget = new THREE.WebGLRenderTarget(size, size, { depthBuffer: true });
    this.sunTarget.depthTexture = new THREE.DepthTexture(size, size, THREE.UnsignedIntType);
    this.sunTarget.depthTexture.compareFunction = THREE.LessEqualCompare;
    this.sunTarget.depthTexture.minFilter = this.sunTarget.depthTexture.magFilter = THREE.LinearFilter;
    this.sunCamera = new THREE.OrthographicCamera(-SUN_REACH, SUN_REACH, SUN_REACH, -SUN_REACH, 1, SUN_DEPTH);
    this.sunScene = new THREE.Scene();
    const plain = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
    for (const sector of this.sectors.values()) {
      for (const mesh of sector.meshes) {
        const twin = new THREE.Mesh(mesh.geometry, plain);
        twin.matrixAutoUpdate = false;
        this.sunScene.add(twin);
      }
    }
    this.sunMatrix = new THREE.Matrix4();
  }

  /** Redraw the skyline's shadow map once the light has moved a little. */
  _drawSun(toLight) {
    if (toLight.distanceToSquared(this._sunWas) < 6e-6) return;
    this._sunWas.copy(toLight);
    const cam = this.sunCamera;
    cam.position.copy(toLight).multiplyScalar(620).add(_v.set(0, 90, 0));
    cam.up.set(Math.abs(toLight.y) > 0.95 ? 1 : 0, Math.abs(toLight.y) > 0.95 ? 0 : 1, 0);
    cam.lookAt(0, 90, 0);
    cam.updateMatrixWorld(true);
    this.sunMatrix.copy(BIAS).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    const { renderer } = this.game.engine;
    const was = renderer.getRenderTarget();
    const shadows = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(this.sunTarget);
    renderer.clear();
    renderer.render(this.sunScene, cam);
    renderer.setRenderTarget(was);
    renderer.shadowMap.autoUpdate = shadows;
  }

  /**
   * @param {number} dt
   * @param {number} night 0..1
   * @param {number} elapsed
   * @param {THREE.Vector3} toLight towards the sun or moon, world space
   */
  update(dt, night, elapsed, toLight) {
    if (!this.ready) return;
    this.night = this.uNight.value = night;
    this.uClock.value = elapsed % 3600;
    const eye = _v.copy(this.game.engine.camera.position);
    this.group.updateWorldMatrix(true, false);
    _inv.copy(this.group.matrixWorld).invert();
    this.inverse = _inv;
    eye.applyMatrix4(_inv);
    for (const s of this.sectors.values()) {
      const far = eye.distanceTo(s.at);
      for (const mesh of s.near) mesh.visible = far < (this.mobile ? 330 : 620);
    }
    this.eye = (this.eye ?? new THREE.Vector3()).copy(eye);
    this._drawSun(_sun.copy(toLight).transformDirection(_inv));
    vehicleClock.value = elapsed % 1000;
    const up = this.radius + this.eye.y;
    _eye.x = (this.eye.x / up) * this.radius;
    _eye.z = (this.eye.z / up) * this.radius;
    _eye.h = Math.hypot(this.eye.x, up, this.eye.z) - this.radius;
    if (this.site.away < 1500) {
      const step = Math.min(dt, 0.1);
      const { me } = this;
      const { traffic, crowd } = this;
      traffic.hazards.length = 0;
      if (me.here && me.h < 3) traffic.hazards.push({ x: me.x, z: me.z, r: me.foot ? 0.4 : me.r, me: true });
      for (const p of crowd.people) if (p.road) traffic.hazards.push({ x: p.x, z: p.z, r: 0.35 });
      for (const o of this.obstacles) traffic.hazards.push(o);
      traffic.update(step, _eye);
      crowd.update(step, _eye, me);
      this.props.update(_eye);
      this.signals.update(step, traffic);
    }
    townLight.uTownOn.value = 1;
    townLight.uTownFrame.value.copy(_inv);
    townLight.uTownSun.value.copy(this.sunMatrix);
    townLight.tTownSun.value = this.sunTarget.depthTexture;
    townLight.tTownPlan.value = this.planMap;
    townLight.uTownDim.value.set(this.radius, PLAN_SIZE, night, 1 / this.sunTarget.width);
  }

  dispose() {
    this.traffic?.dispose();
    this.crowd?.dispose();
    this.signals?.dispose();
    this.props?.dispose();
    this.group.removeFromParent();
    this.group.traverse((o) => o.geometry?.dispose());
    for (const m of Object.values(this.materials ?? {})) m.dispose();
    this.materials?.signs.userData.map?.dispose();
    this.planMap?.dispose();
    this.sunTarget?.depthTexture.dispose();
    this.sunTarget?.dispose();
  }
}

const _p = new THREE.Vector3();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _sun = new THREE.Vector3();
const _eye = { x: 0, z: 0, h: 0 };
export { CITY_GROUND, planCity };
