import * as THREE from 'three';
import { Rng } from '../core/math/rng.js';
import { Colonists } from '../life/Colonists.js';
import { SUN_POSITION, UNIVERSE_SEED } from './constants.js';
import { FACTIONS, ROLES } from './town/factions.js';
import { Town, TOWN_GROUND } from './town/Town.js';
import { loadTownAssets } from './town/TownAssets.js';
import { getPlantAssets } from './forest/PlantAssets.js';

/**
 * Intelligent civilizations (bible): a few chosen worlds host settlements.
 * Most planets stay wild, so finding one is a discovery moment.
 *
 * Three worlds get one town each, on the flattest dry ground among seeded
 * spots. The ground under it is
 * levelled through the planet's own terrain sampler, so walking, landing and
 * rendering all agree. Towns build as the player nears the planet and are
 * parented to the planet group, inheriting origin shifts.
 */

const BUILD_RANGE_MULT = 2.5; // build when within radius × this of the planet
const LIVEABLE = ['terran', 'desert', 'ocean', 'ice'];
const SHOW_WITHIN = 3200;
const TALK_RANGE = 2.6;
const TALK_ENDS = 4.5;

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();

/**
 * The flattest temperate dry land among seeded directions, within a wide
 * circle around `near` if that is given.
 */
function findGround(planet, rng, near = null) {
  const { sampler, descriptor: d, radius, up } = planet;
  let best = null;
  let bestScore = Infinity;
  const e = new THREE.Vector3();
  const n = new THREE.Vector3();
  const p = new THREE.Vector3();
  for (let i = 0; i < (near ? 2600 : 260); i++) {
    const dir = new THREE.Vector3(...rng.unitVector()).normalize();
    if (Math.abs(dir.dot(up)) > 0.6 || (near && dir.dot(near) < 0.86)) continue;
    const h = sampler.height(dir.x, dir.y, dir.z);
    if (d.hasOcean && h < 5) continue;
    e.set(0, 1, 0).cross(dir).normalize();
    n.crossVectors(dir, e);
    let low = h;
    let high = h;
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      p.copy(dir).multiplyScalar(radius).addScaledVector(e, Math.cos(a) * 85).addScaledVector(n, Math.sin(a) * 85).normalize();
      const q = sampler.height(p.x, p.y, p.z);
      low = Math.min(low, q);
      high = Math.max(high, q);
    }
    if (d.hasOcean && low < 2) continue;
    const score = high - low + (h / d.relief) * 12;
    if (score < bestScore) {
      bestScore = score;
      best = { dir, height: (low + high + h) / 3 };
    }
  }
  return best;
}

export class Settlements {
  /** @param {import('../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;
    /** @type {Array<{planet: any, dir: THREE.Vector3, height: number, name: string, faction: any, town: Town|null, people: Colonists|null, discovered: boolean}>} */
    this.sites = [];

    // The green home world first, then the nearest two other kinds of world
    // that animals can live on: people settle where things grow.
    const names = Object.keys(FACTIONS);
    const planets = (game.universe?.planets ?? []).filter((p) => p.descriptor.hasAtmosphere && LIVEABLE.includes(p.descriptor.archetype));
    const home = planets.find((p) => p.descriptor.archetype === 'terran') ?? planets[0];
    const far = (p) => p.group.position.distanceTo(home.group.position);
    const chosen = home ? [home] : [];
    for (const p of [...planets].sort((a, b) => far(a) - far(b))) {
      if (chosen.length < names.length && !chosen.some((c) => c.descriptor.archetype === p.descriptor.archetype)) chosen.push(p);
    }
    for (const planet of chosen) {
      // On the home world it is mid-morning in town when a new game begins,
      // on the side of the planet the player starts from.
      const near = planet === home
        ? SUN_POSITION.clone().sub(planet.group.position).normalize().applyAxisAngle(planet.up, 1.1) : null;
      const ground = findGround(planet, new Rng(`${UNIVERSE_SEED}:town:${planet.descriptor.name}`), near);
      if (!ground) continue;
      planet.sampler.pads.push({
        dir: ground.dir, height: ground.height,
        inner: Math.cos(TOWN_GROUND.level / planet.radius), outer: Math.cos(TOWN_GROUND.blend / planet.radius),
      });
      const name = names[this.sites.length];
      this.sites.push({ planet, ...ground, name, faction: FACTIONS[name], town: null, people: null, discovered: false });
    }
  }

  /** Solid things in whichever town is near, planet-local. */
  get colliders() {
    const town = this.near?.town?.colliders ?? [];
    const boxes = this.game.cities?.boxesNear(this.game.mode === 'onfoot' ? this.game.onfoot.avatar.position : this.game.player.position) ?? [];
    return boxes.length ? [...town, ...boxes] : town;
  }

  /** World position of a town's centre. */
  position(site, out) {
    return out.copy(site.dir).multiplyScalar(site.planet.radius + site.height).add(site.planet.group.position);
  }

  update(dt, elapsed) {
    const { game } = this;
    if (!game.player) return;
    const onFoot = game.mode === 'onfoot';
    const self = onFoot ? game.onfoot.avatar.position : game.player.position;
    this.near = null;
    for (const site of this.sites) {
      const { planet } = site;
      const centre = planet.group.position;
      if (!site.town) {
        if (self.distanceTo(centre) < planet.radius * BUILD_RANGE_MULT) this._build(site);
        continue;
      }
      const away = self.distanceTo(this.position(site, _v));
      site.town.group.visible = away < SHOW_WITHIN;
      if (away > SHOW_WITHIN) continue;
      if (away < 400) this.near = site;
      const sunUp = planet.sunDir.dot(site.dir);
      site.town.update(dt, 1 - THREE.MathUtils.smoothstep(sunUp, -0.06, 0.14), elapsed ?? performance.now() / 1000);
      _w.copy(game.engine.camera.position).sub(centre);
      site.people.update(dt, _w, onFoot ? _v.copy(self).sub(centre).clone() : null);

      if (!site.discovered && away < 900) {
        site.discovered = true;
        game.events.emit('poi:discovered', { site, title: site.name, subtitle: `${site.faction.name} settlement — ${planet.descriptor.name}` });
      }
    }
    this._endTalk(dt, self);
  }

  async _build(site) {
    if (site.building) return;
    site.building = true;
    const { engine } = this.game;
    await Promise.all([loadTownAssets(), getPlantAssets().load({ mobile: engine.isMobile, maxAnisotropy: engine.renderer.capabilities.getMaxAnisotropy() })]);
    site.town = new Town(this.game, site, new Rng(`${UNIVERSE_SEED}:plan:${site.name}`));
    site.people = new Colonists(this.game, site.town);
    site.people.preload();
    site.planet.group.add(site.town.group);
  }

  /** Someone close enough to talk to, or null. */
  personNear(worldPosition) {
    if (!this.near?.people) return null;
    return this.near.people.nearest(_v.copy(worldPosition).sub(this.near.planet.group.position), TALK_RANGE);
  }

  promptFor(person) {
    const work = this.game.jobs?.promptFor(person, this.near, this.talking === person);
    if (work) return work;
    if (ROLES[person.role].shop) return this.talking === person ? 'Press E — Browse the shop' : `Press E — Talk to ${person.name}`;
    return this.talking === person ? 'Press E — Keep talking' : `Press E — Talk to ${person.name}`;
  }

  /** Talk to someone; a second word with a shopkeeper opens the exchange. */
  talk(person) {
    const { people, faction } = this.near;
    if (ROLES[person.role].shop && this.talking === person) {
      this.game.events.emit('shop:open');
      this._quiet();
      return;
    }
    this.talking = person;
    people.speaking = person;
    this._talkFor = 9;
    this.game.events.emit('dialogue:line', { name: person.name, title: `${person.title}, ${faction.name}`, text: this.game.jobs?.talk(person, this.near) ?? people.lineFrom(person), color: faction.color });
  }

  _endTalk(dt, self) {
    if (!this.talking) return;
    this._talkFor -= dt;
    const p = this.talking;
    const gone = !this.near?.town || this.near.town.point(p.x, p.z, _v).add(this.near.planet.group.position).distanceTo(self) > TALK_ENDS + (ROLES[p.role].shop ? 1.8 : 0);
    if (gone || this._talkFor <= 0) this._quiet();
  }

  _quiet() {
    for (const s of this.sites) if (s.people) s.people.speaking = null;
    this.talking = null;
    this.game.events.emit('dialogue:end');
  }
}
