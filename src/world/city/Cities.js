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
        planet.terrain.material.userData.pave(null);
        continue;
      }
      if (!site.city.ready) continue;
      const away = self.distanceTo(this.position(site, _w));
      const sunUp = planet.sunDir.dot(site.dir);
      const { light } = game.sun;
      _light.copy(light.position).sub(light.target.position).normalize();
      if (_light.dot(site.dir) < 0.02) _light.copy(planet.sunDir);
      if (_light.dot(site.dir) < 0.02) _light.addScaledVector(site.dir, 0.03 - _light.dot(site.dir)).normalize();
      site.away = away;
      const { me } = site.city;
      me.here = onFoot && game.onfoot.planet === planet && away < 1500;
      if (me.here) game.onfoot.driving.presence(site, me); else { me.x = me.z = 1e6; me.v = 0; }
      site.city.update(dt, 1 - THREE.MathUtils.smoothstep(sunUp, -0.04, 0.16), elapsed, _light);
      if (away < NEAR) this.near = site;
      if (!site.discovered && away < 1500) {
        site.discovered = true;
        game.events.emit('poi:discovered', { site, title: site.name, subtitle: `City of ${planet.descriptor.name}` });
      }
    }
    if (this._talk > 0) {
      this._talk -= dt;
      if (this._talk <= 0 || game.mode !== 'onfoot') { this._talk = 0; game.events.emit('dialogue:end'); }
    }
    if (!this.sites.some((s) => s.city?.ready)) townLight.uTownOn.value = 0;
  }

  async _raise(site) {
    const city = site.city = new City(this.game, site);
    await city.build();
    if (site.city !== city) { city.dispose(); return; } // left again meanwhile
    site.planet.group.add(city.group);
    site.planet.terrain.material.userData.pave(site);
    this.game.events.emit('city:raised', site);
  }

  /** Someone on the pavement within reach, on foot. */
  personNear(world) {
    const { crowd } = this.near?.city ?? {};
    if (!crowd) return null;
    const s = this.locate(this.near, world);
    return s.h < 3 ? crowd.nearest(s.x, s.z, 1.9) : null;
  }

  talk(person) {
    const { near } = this;
    const text = near.city.crowd.talkTo(person);
    this._talk = 6.5;
    this.game.events.emit('dialogue:line', { name: person.name, title: `Citizen of ${near.name}`, text, color: 0x9fd8ff });
  }

  /** Cars are solid to someone on foot, and quick ones send them flying. */
  jostle(a, dt) {
    const { near } = this;
    const { traffic } = near?.city ?? {};
    if (!traffic) return;
    const s = { ...this.locate(near, a.position) };
    if (s.h > 30) return;
    for (const list of [traffic.cars, traffic.extra ?? []]) {
      for (const c of list) {
        if (Math.abs(c.x - s.x) > 9 || Math.abs(c.z - s.z) > 9 || s.h > c.h + c.spec.size[1] - 0.3 || s.h < c.h - 2) continue;
        const sin = Math.sin(c.yaw);
        const cos = Math.cos(c.yaw);
        const f = (s.x - c.x) * sin + (s.z - c.z) * cos;
        const r = (s.x - c.x) * cos - (s.z - c.z) * sin;
        const of = c.half + 0.38 - Math.abs(f);
        const or = c.wide + 0.38 - Math.abs(r);
        if (of <= 0 || or <= 0) continue;
        const kf = of < or ? Math.sign(f) * of : 0;
        const kr = of < or ? 0 : Math.sign(r) * or;
        _v.copy(near.x).multiplyScalar(kf * sin + kr * cos).addScaledVector(near.z, kf * cos - kr * sin);
        a.position.add(_v);
        if (c.v > 4 && f > 0) {
          _v.copy(near.x).multiplyScalar(sin).addScaledVector(near.z, cos);
          a.velocity.addScaledVector(_v, c.v * 0.9 + 2);
          a.vVel = Math.max(a.vVel, 4);
          a.grounded = false;
          this.game.events.emit('onfoot:bumped', c);
        }
      }
    }
    void dt;
  }

  /** Height above ground level of the highest thing at or under a world-space point, or null outside a city. */
  roofUnder(world, slack = 2) {
    const { near } = this;
    if (!near?.city?.ready) return null;
    const s = this.locate(near, world);
    return Math.hypot(s.x, s.z) < CITY_GROUND.edge + 40 ? { h: s.h, top: near.city.topAt(s.x, s.z, s.h + slack) } : null;
  }

  /** Is a world-space point inside a building? */
  solidAt(world) {
    const { near } = this;
    if (!near?.city?.ready) return false;
    const s = this.locate(near, world);
    return s.h > 0 && s.h < 420 && !!near.city.pushOut(s.x, s.z, 0.05, s.h);
  }

  /** Way out of the walls for something round, as a world-space vector, or null. */
  wayOut(world, r, out) {
    const { near } = this;
    if (!near?.city?.ready) return null;
    const s = this.locate(near, world);
    if (s.h > 420 || Math.hypot(s.x, s.z) > CITY_GROUND.edge + 60) return null;
    const push = near.city.pushOut(s.x, s.z, r, s.h - r * 0.5);
    return push ? out.copy(near.x).multiplyScalar(push.x).addScaledVector(near.z, push.z) : null;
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
