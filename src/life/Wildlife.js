import * as THREE from 'three';
import { Animal, SPECIES } from './Animal.js';
import { Birds } from './Birds.js';
import { preload } from './LifeAssets.js';

/**
 * Herds around a landing site. Animals keep loosely together, graze, wander
 * and look up; come too close and the one that notices sends them all running.
 */

/** What lives on each kind of world: [species, smallest herd, largest]. */
const HERDS = {
  terran: [['deer', 4, 6], ['horse', 3, 5], ['goat', 3, 5], ['sheep', 4, 6], ['goose', 4, 6]],
  ocean: [['goose', 5, 7], ['goat', 4, 6], ['deer', 3, 5]],
  ice: [['sheep', 4, 7], ['deer', 3, 5]],
  desert: [['camel', 3, 5], ['goat', 3, 5]],
};
const HERDS_HERE = 3;
const ANIMATE_WITHIN = 170;
const SHOW_WITHIN = 340;

const _up = new THREE.Vector3();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _right = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const X = new THREE.Vector3(1, 0, 0);

export class Wildlife {
  /**
   * @param {import('../core/Game.js').Game} game
   * @param {import('../world/Planet.js').Planet} planet
   * @param {THREE.Vector3} centre planet-local landing point
   * @param {(minR: number, maxR: number) => THREE.Vector3|null} findLand
   *   planet-local dry point at that distance
   */
  constructor(game, planet, centre, findLand) {
    this.game = game;
    this.planet = planet;
    this.herds = [];
    this.group = new THREE.Group();
    planet.group.add(this.group);
    const { archetype, hasAtmosphere } = planet.descriptor;
    const pool = [...(HERDS[archetype] ?? [])];
    if (!hasAtmosphere || !pool.length) return;

    for (let i = 0; i < HERDS_HERE && pool.length; i++) {
      const [kind, min, max] = pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
      const at = findLand(i === 0 ? 30 : 60, i === 0 ? 60 : 190);
      if (!at) continue;
      preload(`animals/${kind}`);
      const count = min + Math.floor(Math.random() * (max - min + 1));
      const herd = { kind, spec: SPECIES[kind], home: at, calm: 0, members: [] };
      for (let n = 0; n < count; n++) {
        const at2 = this._near(at, 2 + Math.sqrt(count) * SPECIES[kind].hip * 3.5);
        herd.members.push({
          local: at2, dir: this._near(at, 5).sub(at).normalize(), speed: 0, goal: null,
          mood: 'graze', timer: Math.random() * 6, tilt: 0, tiltWant: 0, tiltAt: 0, animal: null, pace: 0.85 + Math.random() * 0.3,
        });
      }
      this.herds.push(herd);
    }
    const up = _up.copy(centre).normalize();
    const east = new THREE.Vector3(up.y, -up.x, 0);
    if (east.lengthSq() < 0.01) east.set(1, 0, 0).addScaledVector(up, -up.x);
    this.birds = new Birds(this.group, centre, east.normalize());
  }

  /** A random planet-local point on the ground within `r` of another. */
  _near(at, r) {
    const p = at.clone();
    const up = _up.copy(at).normalize();
    _v.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5);
    _v.addScaledVector(up, -_v.dot(up)).normalize();
    return this._ground(p.addScaledVector(_v, Math.sqrt(Math.random()) * r));
  }

  _height(p) {
    const r = p.length();
    return this.planet.sampler.height(p.x / r, p.y / r, p.z / r);
  }

  _ground(p) {
    return p.setLength(this.planet.radius + this._height(p));
  }

  /**
   * @param {number} dt
   * @param {THREE.Vector3|null} walker world position of someone on foot
   */
  update(dt, walker) {
    this.birds?.update(dt);
    const centre = this.planet.group.position;
    const viewer = _w.copy(this.game.engine.camera.position).sub(centre).clone();
    const threat = walker ? walker.clone().sub(centre) : null;
    for (const herd of this.herds) {
      herd.calm = Math.max(0, herd.calm - dt);
      if (threat && herd.calm < 3) {
        const pace = this.game.onfoot?.avatar.velocity.length() ?? 0;
        const shy = herd.spec.shy * (pace > 7 ? 1.25 : pace < 0.5 ? 0.55 : 0.85);
        if (herd.members.some((a) => a.local.distanceToSquared(threat) < shy * shy)) this._bolt(herd, threat);
      }
      for (const a of herd.members) this._live(a, herd, dt, viewer, threat);
    }
  }

  /** The whole herd turns and runs from `threat`. */
  _bolt(herd, threat) {
    herd.calm = 5 + Math.random() * 2;
    const up = _up.copy(herd.home).normalize();
    const away = herd.members[0].local.clone().sub(threat);
    away.addScaledVector(up, -away.dot(up)).normalize();
    // Run for dry land: try straight away first, then to either side.
    for (const turn of [0, 0.6, -0.6, 1.2, -1.2]) {
      const dir = away.clone().applyAxisAngle(up, turn);
      const to = this._ground(herd.members[0].local.clone().addScaledVector(dir, 75));
      if (turn === -1.2 || !this._wet(to)) { herd.home = to; break; }
    }
    for (const a of herd.members) {
      a.mood = 'flee';
      a.timer = herd.calm + Math.random();
      a.goal = this._near(herd.home, 9);
    }
  }

  _wet(p) {
    return this.planet.descriptor.hasOcean && this._height(p) < 0.7;
  }

  _live(a, herd, dt, viewer, threat) {
    const { spec } = herd;
    const distance = a.local.distanceTo(viewer);
    if (!a.animal) {
      if (distance > SHOW_WITHIN) return;
      a.animal = Animal.create(herd.kind);
      if (!a.animal) return;
      this.group.add(a.animal.root);
    }
    a.animal.root.visible = distance < SHOW_WITHIN;

    // What to do next.
    a.timer -= dt;
    if (a.timer <= 0) {
      const roll = Math.random();
      if (a.local.distanceTo(herd.home) > 16 || roll < 0.3) {
        a.mood = 'wander';
        a.goal = this._near(herd.home, 9);
        a.timer = 5 + Math.random() * 7;
        if (this._wet(a.goal)) a.goal = herd.home.clone();
      } else if (roll < 0.45) {
        a.mood = 'watch';
        a.timer = 2 + Math.random() * 4;
      } else {
        a.mood = 'graze';
        a.timer = 6 + Math.random() * 12;
      }
    }
    const up = _up.copy(a.local).normalize();
    a.dir.addScaledVector(up, -a.dir.dot(up)).normalize();
    let want = 0;
    if (a.goal && (a.mood === 'flee' || a.mood === 'wander')) {
      _v.copy(a.goal).sub(a.local);
      _v.addScaledVector(up, -_v.dot(up));
      const left = _v.length();
      if (left < 1.2) {
        a.goal = null;
        a.timer = Math.min(a.timer, Math.random());
      } else {
        want = a.mood === 'flee' ? spec.run * a.pace * Math.min(1, left / 12 + 0.25) : spec.walk * a.pace;
        _v.divideScalar(left);
        this._steer(a, herd, up, _v);
        const turn = Math.atan2(_right.crossVectors(a.dir, _v).dot(up), a.dir.dot(_v));
        const most = (a.mood === 'flee' ? 3.5 : 1.3) * dt;
        a.dir.applyAxisAngle(up, THREE.MathUtils.clamp(turn, -most, most));
      }
    }
    a.speed += (want - a.speed) * (1 - Math.exp(-dt * (want > a.speed ? 2.5 : 1.8)));
    if (a.speed > 0.01) this._ground(a.local.addScaledVector(a.dir, a.speed * dt));

    if (distance > ANIMATE_WITHIN) return;
    // Lie along the slope, measured now and then.
    a.tiltAt -= dt;
    if (a.tiltAt <= 0) {
      a.tiltAt = a.speed > 2 ? 0.12 : 0.5;
      const half = spec.hip * 0.6;
      const fore = this._height(_v.copy(a.local).addScaledVector(a.dir, half));
      const hind = this._height(_v.copy(a.local).addScaledVector(a.dir, -half));
      a.tiltWant = THREE.MathUtils.clamp(-Math.atan2(fore - hind, half * 2), -0.5, 0.5);
    }
    a.tilt += (a.tiltWant - a.tilt) * (1 - Math.exp(-dt * 6));

    const { root } = a.animal;
    root.position.copy(a.local);
    _right.crossVectors(up, a.dir).normalize();
    root.quaternion.setFromRotationMatrix(_m.makeBasis(_right, up, a.dir)).multiply(_q.setFromAxisAngle(X, a.tilt));
    // Keep an eye on whoever is near.
    let look = a.mood === 'watch' ? Math.sin(a.animal.time * 0.5) * 0.8 : 0;
    const wary = threat && a.local.distanceTo(threat) < spec.shy * 2;
    if (wary) {
      _v.copy(threat).sub(a.local);
      look = Math.atan2(_v.dot(_right), _v.dot(a.dir));
      if (Math.abs(look) > 2.4) look = 0;
    }
    a.animal.update(dt, a.speed, { grazing: a.mood === 'graze' && !(wary && a.local.distanceTo(threat) < spec.shy * 1.5), look });
  }

  /** Bend a heading around trunks, rocks and the rest of the herd. */
  _steer(a, herd, up, heading) {
    const push = (at, r, strength) => {
      _w.copy(a.local).sub(at);
      _w.addScaledVector(up, -_w.dot(up));
      const d = _w.length();
      if (d < r && d > 1e-3) heading.addScaledVector(_w, (strength * (1 - d / r)) / d);
    };
    for (const b of herd.members) if (b !== a) push(b.local, herd.spec.hip * 2.2, 1.2);
    for (const c of this.game.vegetation?.colliders ?? []) push(c.local, c.r + herd.spec.girth + 1.2, 2.5);
    heading.normalize();
  }

  dispose() {
    this.planet.group.remove(this.group);
    this.birds?.dispose();
    // Geometry and textures are shared with every other copy of the species;
    // only the per-copy bone textures are ours.
    this.group.traverse((node) => node.skeleton?.dispose());
    this.herds.length = 0;
  }
}
