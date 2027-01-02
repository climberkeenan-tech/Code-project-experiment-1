import * as THREE from 'three';
import { Rng } from '../../core/math/rng.js';
import { SUN_POSITION, UNIVERSE_SEED } from '../constants.js';
import { townAxes } from '../town/Town.js';
import { CITY_GROUND, City, planCity } from './City.js';
import { townLight } from './cityLight.js';

/**
 * Every world with air has one great city. This system picks the ground for
 * each, asks the terrain to level it, raises the city as the player nears its
 * planet and takes it down again when they leave for another.
 */

const NAMES = {
  terran: ['Meridian City', 'New Cascadia', 'Evergate', 'Halden'], ocean: ['Port Azure', 'Pelagia', 'Tidewatch', 'Coral Reach'],
  desert: ['Sandspire', 'Amber Gate', 'Khepri', 'Dunmarrow'], ice: ['Aurora', 'Frosthold', 'Neon Hollow', 'Borealis'], volcanic: ['Cinder Bay', 'Forgeheart', 'Ashmere', 'Emberfall'],
};
const BUILD_WITHIN = 1.9; // planet radii from its centre
const DROP_BEYOND = 3.2;
const NEAR = 900;

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _light = new THREE.Vector3();
const _spot = {};

/** A wide stretch of gentle country, a good walk away from any town. */
function findGround(planet, rng, { near, towns }) {
  const { sampler, descriptor: d, radius, up } = planet;
  let best = null;
  let bestScore = Infinity;
  const e = new THREE.Vector3();
  const n = new THREE.Vector3();
  const p = new THREE.Vector3();
  const tries = near ? 1400 : 420;
  for (let i = 0; i < tries; i++) {
    const dir = new THREE.Vector3(...rng.unitVector()).normalize();
    if (near) dir.lerp(near, 0.55).normalize();
    if (Math.abs(dir.dot(up)) > 0.72) continue;
    const apart = Math.min(...towns.map((t) => Math.acos(THREE.MathUtils.clamp(t.dir.dot(dir), -1, 1)) * radius), Infinity);
    if (apart < 880) continue;
    const h = sampler.height(dir.x, dir.y, dir.z);
    if (d.hasOcean && h < -6) continue;
    e.set(0, 1, 0).cross(dir).normalize();
    n.crossVectors(dir, e);
    let low = h;
    let high = h;
    let sum = h;
    let count = 1;
    for (const r of [240, 470, 640]) {
      for (let k = 0; k < 8; k++) {
        const a = ((k + (r === 470 ? 0.5 : 0)) / 8) * Math.PI * 2;
        p.copy(dir).multiplyScalar(radius).addScaledVector(e, Math.cos(a) * r).addScaledVector(n, Math.sin(a) * r).normalize();
        const q = sampler.height(p.x, p.y, p.z);
        low = Math.min(low, q);
        high = Math.max(high, q);
        sum += q;
        count++;
      }
    }
    const score = high - low + (near ? Math.abs(apart - 1250) * 0.03 : 0) + Math.max(0, h / d.relief) * 20 + (d.archetype === 'ice' ? 0 : Math.max(0, Math.abs(dir.dot(up)) - 0.3) * 60);
    if (score < bestScore) {
      bestScore = score;
      best = { dir, height: Math.max(d.hasOcean ? 4.5 : -1e9, sum / count) };
    }
  }
  return best;
}

export class Cities {
  /** @param {import('../../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;
    /** @type {Array<{ planet: any, dir: THREE.Vector3, height: number, name: string, plan: object, city: City|null }>} */
    this.sites = [];
    /** The city the player is in or close to. */
    this.near = null;
    const used = {};
    const towns = game.settlements?.sites ?? [];
    const home = towns[0]?.planet;
    for (const planet of game.universe?.planets ?? []) {
      const { descriptor: d } = planet;
      if (!d.hasAtmosphere || !NAMES[d.archetype]) continue;
      const mine = towns.filter((t) => t.planet === planet);
      const ground = findGround(planet, new Rng(`${UNIVERSE_SEED}:city:${d.name}`), { near: planet === home ? mine[0].dir : null, towns: mine });
      if (!ground) continue;
      const k = used[d.archetype] = (used[d.archetype] ?? -1) + 1;
      const list = NAMES[d.archetype];
      const name = k < list.length ? list[k] : `${d.name.split(' ')[0]} City`;
      const plan = planCity(`${UNIVERSE_SEED}:streets:${name}`, d.archetype);
      const site = { planet, ...ground, name, plan, city: null, discovered: false, ...townAxes(ground.dir) };
      site.radius = planet.radius + ground.height;
      const { edge, level, blend, sink } = CITY_GROUND;
      void edge;
      planet.sampler.pads.push({
        dir: ground.dir, height: ground.height, inner: Math.cos(level / planet.radius), outer: Math.cos(blend / planet.radius),
        // Under paving the drawn terrain lies lower, so it never pokes through.
        sunk: (x, y, z) => {
          const u = (x * ground.dir.x + y * ground.dir.y + z * ground.dir.z) / site.radius;
          return plan.sunk((x * site.x.x + y * site.x.y + z * site.x.z) / u, (x * site.z.x + y * site.z.y + z * site.z.z) / u) ? sink : 0;
        },
        bare: 0,
      });
      planet.city = site;
      this.sites.push(site);
    }
  }

  /** Plan coordinates of a world-space point near a site: { x, z, h }. */
  locate(site, world, out = _spot) {
    _v.copy(world).sub(site.planet.group.position);
    const u = _v.dot(site.dir) / site.radius;
    out.x = _v.dot(site.x) / u;
    out.z = _v.dot(site.z) / u;
    out.h = _v.length() - site.radius;
    return out;
  }

  /** World position of a spot in a city, h metres up. */
  position(site, out, x = 0, z = 0, h = 0) {
    return out.copy(site.dir).multiplyScalar(site.radius).addScaledVector(site.x, x).addScaledVector(site.z, z)
      .setLength(site.radius + h).add(site.planet.group.position);
  }

  update(dt, elapsed = performance.now() / 1000) {
    const { game } = this;
    if (!game.player) return;
    const onFoot = game.mode === 'onfoot';
    const self = onFoot ? game.onfoot.avatar.position : game.player.position;
    this.near = null;
    for (const site of this.sites) {
      const { planet } = site;
      const far = self.distanceTo(planet.group.position) / planet.radius;
      if (!site.city) {
        if (far < BUILD_WITHIN) this._raise(site);
        continue;
      }
      if (far > DROP_BEYOND) {
        this.leave?.(site);
        site.city.dispose();
        site.city = null;
        continue;
      }
      if (!site.city.ready) continue;
      const away = self.distanceTo(this.position(site, _w));
      const sunUp = planet.sunDir.dot(site.dir);
      const { light } = game.sun;
      _light.copy(light.position).sub(light.target.position).normalize();
      if (_light.dot(site.dir) < 0.02) _light.copy(planet.sunDir);
      if (_light.dot(site.dir) < 0.02) _light.addScaledVector(site.dir, 0.03 - _light.dot(site.dir)).normalize();
      site.city.update(dt, 1 - THREE.MathUtils.smoothstep(sunUp, -0.04, 0.16), elapsed, _light);
      site.away = away;
      if (away < NEAR) this.near = site;
      if (!site.discovered && away < 1500) {
        site.discovered = true;
        game.events.emit('poi:discovered', { site, title: site.name, subtitle: `City of ${planet.descriptor.name}` });
      }
    }
    if (!this.sites.some((s) => s.city?.ready)) townLight.uTownOn.value = 0;
  }

  async _raise(site) {
    const city = site.city = new City(this.game, site);
    await city.build();
    if (site.city !== city) { city.dispose(); return; } // left again meanwhile
    site.planet.group.add(city.group);
    this.game.events.emit('city:raised', site);
  }

  /** Solid boxes around a world-space point. */
  boxesNear(world) {
    const { near } = this;
    if (!near?.city?.ready) return [];
    const s = this.locate(near, world);
    return near.city.boxesNear(s.x, s.z);
  }

  /** Height above the levelled ground of the paving under a world-space point. */
  pavingAt(world) {
    const { near } = this;
    if (!near) return 0;
    const s = this.locate(near, world);
    return Math.hypot(s.x, s.z) < CITY_GROUND.edge + 40 ? near.plan.floorAt(s.x, s.z) : 0;
  }
}
