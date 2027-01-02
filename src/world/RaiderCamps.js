import * as THREE from 'three';
import { Rng } from '../core/math/rng.js';
import { Gang } from '../onfoot/Gang.js';
import { Ground } from '../onfoot/Ground.js';
import { townAxes } from './town/Town.js';
import { Sheet } from './city/Sheet.js';
import { solidMaterial } from './city/cityMaterials.js';
import { UNIVERSE_SEED } from './constants.js';

/**
 * Raider camps in the country round the cities: huts, barricades, a mast with
 * a red lamp, and a strongbox worth fighting for. Cleared camps fill up again
 * after a while.
 */

const WAKE = 620; // metres at which a camp is put up
const DROP = 900;
const REFILL = 14 * 60;
const NAMES = ['Ashfall Camp', 'The Rookery', 'Broken Tooth', 'Salt Hollow', 'Dead Orbit', 'Gallows Ridge', 'The Scrapyard', 'Red Lantern', 'Cinder Post', 'Vulture Rock'];
const _v = new THREE.Vector3();
const _q = new THREE.Vector3();
const _m = new THREE.Matrix4();

/** Level, dry ground at a walk or a short ride from the city. */
function findSpot(planet, rng, city, others) {
  const { sampler, radius, descriptor: d } = planet;
  let best = null;
  let least = Infinity;
  for (let i = 0; i < 260; i++) {
    const a = rng.range(0, Math.PI * 2);
    const r = rng.range(760, 1500);
    const dir = city.dir.clone().multiplyScalar(radius).addScaledVector(city.x, Math.cos(a) * r).addScaledVector(city.z, Math.sin(a) * r).normalize();
    if ([...others, ...(city.towns ?? [])].some((o) => Math.acos(THREE.MathUtils.clamp(o.dot(dir), -1, 1)) * radius < 420)) continue;
    const h = sampler.height(dir.x, dir.y, dir.z);
    if (d.hasOcean && h < 4) continue;
    const ax = townAxes(dir);
    let low = h;
    let high = h;
    for (const s of [9, 18]) {
      for (let k = 0; k < 8; k++) {
        _q.copy(dir).multiplyScalar(radius).addScaledVector(ax.x, Math.cos(k * 0.785) * s).addScaledVector(ax.z, Math.sin(k * 0.785) * s).normalize();
        const g = sampler.height(_q.x, _q.y, _q.z);
        low = Math.min(low, g);
        high = Math.max(high, g);
      }
    }
    if (d.hasOcean && low < 2) continue;
    if (high - low < least) { least = high - low; best = { dir, height: h }; if (least < 1.2) break; }
  }
  return best;
}

class Camp {
  constructor(game, site) {
    this.game = game;
    this.site = site;
    const { planet } = site;
    this.night = { value: 0 };
    this.group = new THREE.Group();
    this.ground = new Ground(planet, site.dir, townAxes(site.dir), planet.radius + site.height);
    this.colliders = [];
    this.material = solidMaterial(planet.hazeUniforms, this.night);
    this._build(new Rng(`camp:${site.name}:${planet.descriptor.name}`));
    planet.group.add(this.group);
  }

  /** A frame standing on the ground. */
  _frame(x, z, yaw, h = 0) {
    const at = this.ground.at(x, z, new THREE.Vector3(), h);
    const up = at.clone().normalize();
    const f = this.ground.heading(yaw, up, new THREE.Vector3());
    return _m.makeBasis(new THREE.Vector3().crossVectors(up, f), up, f).setPosition(at);
  }

  _block(x, z, hx, hz, height, yaw) {
    this.ground.blocks.push({ x, z, hx, hz, yaw, height });
    const f = this._frame(x, z, yaw);
    const box = { ax: new THREE.Vector3().setFromMatrixColumn(f, 0), az: new THREE.Vector3().setFromMatrixColumn(f, 2), hx, hz, under: -1.5 };
    this.colliders.push({ local: new THREE.Vector3().setFromMatrixPosition(f), r: Math.hypot(hx, hz), height, box, camp: true });
  }

  _build(rng) {
    const s = new Sheet({ color: 3, aSurf: 3 });
    const col = (c, r, m, g = 0) => { const k = new THREE.Color(c); s.set('color', k.r, k.g, k.b).set('aSurf', r, m, g); };
    const stand = (x, z, yaw, h = 0) => s.frame.copy(this._frame(x, z, yaw, h));
    const paints = [0x7a3b2a, 0x4f5a46, 0x6b6258, 0x3f4a55, 0x8a6a3a];
    // Two or three steel huts with their doors to the fire.
    const huts = rng.int(2, 3);
    const turn = rng.range(0, 6.28);
    for (let i = 0; i < huts; i++) {
      const a = turn + (i / huts) * Math.PI * 2 + rng.range(-0.2, 0.2);
      const r = rng.range(12, 15);
      const x = Math.sin(a) * r;
      const z = Math.cos(a) * r;
      const yaw = a + Math.PI + rng.range(-0.25, 0.25);
      stand(x, z, yaw);
      const paint = rng.pick(paints);
      col(paint, 0.68, 0.35);
      s.box(6.4, 2.75, 2.7, 0, 0.15, 0, 0, '');
      for (let k = -14; k <= 14; k++) { s.box(0.08, 2.5, 0.05, k * 0.215, 0.28, -1.37, 0, ''); if (Math.abs(k * 0.215 - 1.2) > 0.72) s.box(0.08, 2.5, 0.05, k * 0.215, 0.28, 1.37, 0, ''); }
      col(0x1b1d20, 0.5, 0.6);
      s.box(6.5, 0.14, 0.14, 0, 2.86, 1.33, 0, '');
      s.box(6.5, 0.14, 0.14, 0, 2.86, -1.33, 0, '');
      s.box(6.7, 0.3, 2.9, 0, -0.16, 0, 0, '');
      for (const ex of [-3.2, 3.2]) for (const ez of [-1.33, 1.33]) s.box(0.16, 2.8, 0.16, ex, 0.12, ez, 0, '');
      s.box(1.15, 2.15, 0.07, 1.2, 0.3, 1.37, 0, '');
      s.box(1.3, 0.7, 1.1, -1.7, 2.9, 0, 0, '');
      col(0xffa04a, 0.5, 0, 6);
      s.box(0.7, 0.12, 0.06, 1.2, 2.58, 1.42, 0, '');
      s.box(1.5, 0.55, 0.03, -1.4, 1.6, 1.37, 0, '');
      this._block(x, z, 3.3, 1.45, 3, yaw);
    }
    // Crates and barrels to duck behind, closer in.
    for (let i = 0; i < 9; i++) {
      const a = rng.range(0, 6.28);
      const r = rng.range(5.5, 11);
      const x = Math.sin(a) * r;
      const z = Math.cos(a) * r;
      if (this.ground.pushOut(x, z, 1.6, 0.3)) continue;
      const yaw = rng.range(0, 3);
      stand(x, z, yaw);
      if (rng.chance(0.3)) {
        col(rng.pick([0x9a3a22, 0x2f4f5e, 0x7c7f80]), 0.5, 0.5);
        s.tube(0.34, 0.34, 1.0, 0, 0, 0, 12);
        s.tube(0.34, 0.34, 1.0, 0.75, 0, 0.1, 12);
        this._block(x, z, 0.8, 0.45, 1.0, yaw);
        continue;
      }
      const w = rng.range(1.0, 1.5);
      const h = rng.range(0.9, 1.25);
      col(rng.pick([0x5c6048, 0x6f5b3d, 0x4a4f55]), 0.75, 0.15);
      s.box(w, h, w * 0.85, 0, -0.1, 0, 0, '');
      col(0x202225, 0.55, 0.5);
      for (const e of [-0.3, 0.3]) s.box(0.07, h + 0.03, w * 0.87, e * w, -0.1, 0, 0, '');
      if (rng.chance(0.5)) { col(0x6f5b3d, 0.8, 0.1); s.box(w * 0.7, 0.6, w * 0.6, 0.06, h - 0.1, 0, 0.4, ''); }
      this._block(x, z, w / 2, w * 0.43, h, yaw);
    }
    // Barricades facing out.
    for (let i = 0; i < 7; i++) {
      const a = turn + 0.5 + (i / 7) * Math.PI * 2;
      const r = rng.range(19, 22);
      const x = Math.sin(a) * r;
      const z = Math.cos(a) * r;
      if (this.ground.pushOut(x, z, 2.2, 0.3)) continue;
      stand(x, z, a);
      col(0x77756f, 0.9, 0);
      s.box(2.7, 1.0, 0.42, 0, -0.15, 0, 0, '');
      s.box(2.7, 0.3, 0.75, 0, -0.15, 0, 0, '');
      col(0xa33a22, 0.7, 0.1);
      for (let k = -2; k <= 2; k++) s.box(0.24, 0.2, 0.44, k * 0.54, 0.5, 0, 0, '');
      this._block(x, z, 1.4, 0.35, 1.0, a);
    }
    // The fire in a drum, and a mast.
    stand(1.2, -0.8, 0);
    col(0x3a2a22, 0.8, 0.4);
    s.tube(0.42, 0.42, 0.8, 0, 0, 0, 12, false);
    col(0xff7a1e, 0.9, 0, 9);
    s.tube(0.38, 0.3, 0.12, 0, 0.66, 0, 12);
    this._block(1.2, -0.8, 0.42, 0.42, 0.8, 0);
    const mx = Math.sin(turn + 0.9) * 9;
    const mz = Math.cos(turn + 0.9) * 9;
    stand(mx, mz, 0);
    col(0x2a2d31, 0.5, 0.6);
    s.tube(0.14, 0.07, 13, 0, 0, 0, 8);
    for (let k = 1; k < 5; k++) s.box(0.9, 0.05, 0.05, 0, k * 2.6, 0, k, '');
    for (let k = 0; k < 3; k++) s.beam([0, 9.5, 0], [Math.sin(k * 2.1) * 4.2, 0, Math.cos(k * 2.1) * 4.2], 0.025);
    col(0xff2a1a, 0.4, 0, 12);
    s.tube(0.15, 0.15, 0.3, 0, 13, 0, 8);
    col(0x8f2418, 0.85, 0);
    s.box(1.9, 1.1, 0.03, 1.05, 10.6, 0, 0.1, '');
    this._block(mx, mz, 0.2, 0.2, 13, 0);
    // The strongbox, by the back wall of the first hut.
    const ba = turn + Math.PI / huts + 0.1;
    this.box = { x: Math.sin(ba) * 10.5, z: Math.cos(ba) * 10.5, yaw: ba + Math.PI };
    stand(this.box.x, this.box.z, this.box.yaw);
    col(0x23262b, 0.42, 0.7);
    s.box(1.5, 0.62, 0.8, 0, 0, 0, 0, '');
    s.box(1.56, 0.2, 0.86, 0, 0.62, 0, 0, '');
    col(0xffc53d, 0.4, 0, 5);
    s.box(1.2, 0.05, 0.03, 0, 0.5, 0.42, 0, '');
    s.box(0.2, 0.2, 0.04, 0, 0.3, 0.42, 0, '');
    this._block(this.box.x, this.box.z, 0.8, 0.45, 0.8, this.box.yaw);

    const mesh = new THREE.Mesh(s.geometry(), this.material);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    this.group.add(mesh);
    /** Lights for the shared lamp pool (see lamps.js). */
    this.lamps = [{ at: this.ground.at(1.2, -0.8, new THREE.Vector3(), 3.4), reach: 24, color: new THREE.Color(2.6, 1.15, 0.38) }, { at: this.ground.at(this.box.x, this.box.z, new THREE.Vector3(), 2.6), reach: 9, color: new THREE.Color(1.3, 0.95, 0.35) }];
  }

  /** Where raiders stand: round the fire and out by the barricades. */
  posts(n, rng = Math.random) {
    const out = [];
    for (let i = 0; i < 80 && out.length < n; i++) {
      const a = rng() * Math.PI * 2;
      const r = i % 3 === 0 ? 3 + rng() * 2 : 7 + rng() * 11;
      const p = { x: Math.sin(a) * r, z: Math.cos(a) * r };
      if (this.ground.pushOut(p.x, p.z, 0.9, 0.4) || out.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 2.5)) continue;
      out.push(p);
    }
    return out;
  }

  update(dt, elapsed) {
    const sun = this.site.planet.sunDir.dot(this.site.dir);
    this.night.value = 1 - THREE.MathUtils.smoothstep(sun, -0.04, 0.16);
    this.flicker = 1 + 0.16 * Math.sin(elapsed * 11) * Math.sin(elapsed * 7.3);
  }

  dispose() {
    this.group.removeFromParent();
    this.group.traverse((o) => o.geometry?.dispose());
    this.material.dispose();
  }
}

export class RaiderCamps {
  /** @param {import('../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;
    /** @type {Array<{ planet: any, dir: THREE.Vector3, height: number, name: string, camp: Camp|null, gang: Gang|null, cleared: number, story?: boolean }>} */
    this.sites = [];
    let n = 0;
    for (const city of game.cities.sites) {
      const rng = new Rng(`${UNIVERSE_SEED}:camps:${city.name}`);
      city.towns = (game.settlements?.sites ?? []).filter((t) => t.planet === city.planet).map((t) => t.dir);
      const mine = [];
      for (let i = 0; i < 2; i++) {
        const spot = findSpot(city.planet, rng, city, mine);
        if (!spot) continue;
        mine.push(spot.dir);
        this.sites.push({ planet: city.planet, city, ...spot, name: NAMES[n++ % NAMES.length], camp: null, gang: null, cleared: -1e9, looted: false, strength: Math.min(8, 4 + Math.floor(n / 9)) });
      }
    }
    this.near = null;
    game.events.on('gang:cleared', (gang) => {
      const site = this.sites.find((s) => s.gang === gang);
      if (!site) return;
      site.cleared = game.engine.elapsed;
      game.events.emit('camp:cleared', site);
    });
  }

  position(site, out, h = 0) { return out.copy(site.dir).multiplyScalar(site.planet.radius + site.height + h).add(site.planet.group.position); }

  /** Solid things of the camp at hand, for walking, driving and the camera. */
  get colliders() { return this.near?.camp?.colliders ?? []; }

  /** Put raiders into a camp (again). */
  fill(site, o = {}) {
    site.gang?.dispose();
    const people = site.camp.posts(o.n ?? site.strength);
    if (o.chief) people[0] = { ...people[0], chief: true, name: o.chief };
    site.gang = new Gang(this.game, site.camp.ground, { people, ...o });
    site.looted = false;
    site.cleared = -1e9;
    return site.gang;
  }

  update(dt, elapsed) {
    const { game } = this;
    const onFoot = game.mode === 'onfoot';
    const self = onFoot ? game.onfoot.avatar.position : game.player?.position;
    if (!self) return;
    this.near = null;
    for (const site of this.sites) {
      const d = this.position(site, _v).distanceTo(self);
      site.away = d;
      if (!site.camp) {
        if (d > WAKE) continue;
        site.camp = new Camp(game, site);
      } else if (d > DROP) {
        site.gang?.dispose();
        site.camp.dispose();
        site.camp = site.gang = null;
        continue;
      }
      if (!site.gang && !site.held && elapsed - site.cleared > REFILL) this.fill(site);
      site.camp.update(dt, elapsed);
      if (d < 130) this.near = site;
      if (d < 260 && onFoot && !site.found) { site.found = true; game.events.emit('camp:found', site); }
    }
  }

  /** The strongbox within reach, once nobody is left to guard it. */
  boxNear(world) {
    const site = this.near;
    if (!site?.gang || site.looted || site.held) return null;
    const p = site.camp.ground.locate(_v.copy(world).sub(site.planet.group.position));
    return Math.hypot(p.x - site.camp.box.x, p.z - site.camp.box.z) < 2.6 ? { site, locked: site.gang.left > 0 } : null;
  }

  open(site) {
    const { game } = this;
    site.looted = true;
    const reward = 220 + site.strength * 45 + Math.round(Math.random() * 120);
    game.player.credits += reward;
    game.progression?.addXp(6 * Math.sqrt(reward));
    const inv = game.player.inventory;
    inv.purple = (inv.purple ?? 0) + 2;
    game.events.emit('camp:looted', { site, reward });
    game.audio?.playTone?.({ type: 'triangle', freq: 440, freqEnd: 1320, duration: 0.5, gain: 0.2 });
    game.save?.requestSave();
  }
}
