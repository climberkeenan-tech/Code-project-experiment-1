import * as THREE from 'three';
import { Rng } from '../../core/math/rng.js';
import { Fleet, VEHICLES, loadVehicles } from './vehicles.js';

/**
 * Traffic of one city. Cars keep to the right, hold their distance, stop at
 * red lights and for people in the road, and turn at crossings as they like.
 * Above the avenues, fast lanes carry flyers between the towers.
 *
 * Positions are on the city's ground plan (x east, z south); a heading of 0
 * looks south (+z) and grows towards the east.
 */

const CYCLE = 26; // seconds for both directions of a crossing to have had green
const HOVER = 0.14;
const FAR = 75; // coarser bodies beyond this
const GAP = 2.2; // metres kept between standing cars
const _m = new THREE.Matrix4();
const _r = new THREE.Matrix4();
const _e = new THREE.Euler();
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

const lanesOf = (width) => (width > 20 ? 2 : width > 15.5 ? 2 : 1);
const laneWidth = (width) => (width / 2 - 0.5) / (width > 20 ? 3 : width > 15.5 ? 2 : 1);

export class CityTraffic {
  /** @param {import('../../core/Game.js').Game} game @param {import('./City.js').City} city */
  constructor(game, city) {
    this.game = game;
    this.city = city;
    this.plan = city.plan;
    this.rng = new Rng(`traffic:${city.site.name}`);
    /** @type {any[]} */
    this.cars = [];
    this.flyers = [];
    this.fleets = {};
    this.time = this.rng.range(0, 100);
    /** Things cars must not run into besides each other: { x, z, r }. */
    this.hazards = [];
    this._lanes = new Map();
    const mobile = game.engine.isMobile;
    const kinds = Object.keys(VEHICLES).filter((k) => VEHICLES[k].weight > 0);
    const total = kinds.reduce((s, k) => s + VEHICLES[k].weight, 0);
    const pick = () => { let t = this.rng.range(0, total); for (const k of kinds) { t -= VEHICLES[k].weight; if (t <= 0) return k; } return kinds[0]; };
    const n = mobile ? 46 : 120;
    for (let i = 0; i < n; i++) this._enter(this._make(pick()));
    this._layLoops(mobile ? 26 : 84);
    loadVehicles().then(() => {
      if (this.disposed) return;
      const { hazeUniforms } = city.planet;
      const count = {};
      for (const c of [...this.cars, ...this.flyers]) count[c.kind] = (count[c.kind] ?? 0) + 1;
      for (const kind of Object.keys(VEHICLES)) {
        const k = (count[kind] ?? 0) + 14; // room for police and loose ones
        this.fleets[kind] = { near: new Fleet(kind, k, hazeUniforms, city.uNight), far: new Fleet(kind, k, hazeUniforms, city.uNight, { far: true }) };
        city.group.add(this.fleets[kind].near.group, this.fleets[kind].far.group);
      }
    });
  }

  _make(kind) {
    const spec = VEHICLES[kind];
    return {
      kind, spec, half: spec.size[2] / 2, wide: spec.size[0] / 2, paint: new THREE.Color(this.rng.pick(spec.paints)),
      x: 0, z: 0, yaw: 0, h: 0, v: 0, lean: 0, dip: 0, brake: 0, calm: this.rng.range(0.82, 1.12), bob: this.rng.range(0, 6), state: 'lane', wait: 0,
    };
  }

  /** Put a car on a random street, out of sight of `from` if given. */
  _enter(car, from = null, near = 130, within = Infinity) {
    for (let i = 0; i < (within < Infinity ? 70 : 24); i++) {
      const street = this.rng.pick(this.plan.streets);
      const len = street.to - street.from;
      if (len < car.half * 2 + 24) continue;
      car.street = street;
      car.dir = this.rng.chance(0.5) ? 1 : -1;
      car.lane = this.rng.int(0, lanesOf(street.width) - 1);
      car.s = this.rng.range(8 + car.half, len - 10 - car.half);
      car.turn = null;
      car.state = 'lane';
      this._stand(car);
      const far = from ? Math.hypot(car.x - from.x, car.z - from.z) : 1e9;
      if (from && (far < near || far > within)) continue;
      if (this.cars.some((o) => o !== car && Math.hypot(o.x - car.x, o.z - car.z) < o.half + car.half + 4)) continue;
      break;
    }
    car.v = 6;
    if (!this.cars.includes(car)) this.cars.push(car);
  }

  _offset(street, lane) { return (lane + 0.5) * laneWidth(street.width); }

  /** Where a spot along a lane lies: writes x, z and heading into `out`. */
  _spot(street, dir, lane, s, out) {
    const off = this._offset(street, lane);
    const p = dir > 0 ? street.from + s : street.to - s;
    if (street.alongX) { out.x = p; out.z = street.at + dir * off; out.yaw = dir > 0 ? Math.PI / 2 : -Math.PI / 2; } else { out.x = street.at - dir * off; out.z = p; out.yaw = dir > 0 ? 0 : Math.PI; }
    return out;
  }

  _stand(car) { this._spot(car.street, car.dir, car.lane, car.s, car); }

  /** Where in its cycle of lights a crossing is, 0..1. */
  phase(crossing) { return ((this.time + crossing.id * 4.7) % CYCLE) / CYCLE; }

  /** May cars coming along x (or z) enter this crossing? */
  green(crossing, alongX) {
    if (crossing.arms.length < 3) return true;
    const t = this.phase(crossing);
    return alongX ? t < 0.42 : t > 0.5 && t < 0.92;
  }

  /** Choose the way on at the end of the street and lay the curve there. */
  _turn(car) {
    const end = car.dir > 0 ? car.street.b : car.street.a;
    const options = end.arms.filter((a) => a !== car.street);
    const next = options.length ? this.rng.pick(options) : car.street;
    const dir = next === car.street ? -car.dir : next.a === end ? 1 : -1;
    const from = this._spot(car.street, car.dir, car.lane, car.street.to - car.street.from, {});
    const straight = next.alongX === car.street.alongX && next !== car.street;
    const right = !straight && next !== car.street && wrap(this._spot(next, dir, 0, 0, {}).yaw - from.yaw) < 0;
    const lanes = lanesOf(next.width);
    const lane = Math.min(lanes - 1, straight ? car.lane : right ? lanes - 1 : 0);
    const to = this._spot(next, dir, lane, 0, {});
    const reach = Math.hypot(to.x - from.x, to.z - from.z) * (straight ? 0.33 : 0.52);
    const p1 = { x: from.x + Math.sin(from.yaw) * reach, z: from.z + Math.cos(from.yaw) * reach };
    const p2 = { x: to.x - Math.sin(to.yaw) * reach, z: to.z - Math.cos(to.yaw) * reach };
    const pts = [];
    let len = 0;
    for (let i = 0; i <= 14; i++) {
      const t = i / 14;
      const u = 1 - t;
      const x = u * u * u * from.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * to.x;
      const z = u * u * u * from.z + 3 * u * u * t * p1.z + 3 * u * t * t * p2.z + t * t * t * to.z;
      if (i) len += Math.hypot(x - pts[i - 1].x, z - pts[i - 1].z);
      pts.push({ x, z, at: len });
    }
    return { pts, len, next, dir, lane, straight, crossing: end };
  }

  /** Loops of fast lanes above the avenues. */
  _layLoops(n) {
    const { xs, zs } = this.plan;
    const inner = (lines, k) => lines.reduce((best, l, i) => (Math.abs(l.at - k) < Math.abs(lines[best].at - k) ? i : best), 0);
    const loops = [];
    for (const [a, b, h, way] of [[-165, 165, 46, 1], [-250, 90, 72, -1], [-85, 250, 97, 1], [-330, 330, 62, -1]]) {
      const x0 = xs[inner(xs, a)].at;
      const x1 = xs[inner(xs, b)].at;
      const z0 = zs[inner(zs, a)].at;
      const z1 = zs[inner(zs, b)].at;
      if (x1 - x0 < 120 || z1 - z0 < 120) continue;
      loops.push({ x0, x1, z0, z1, h, way, round: 16, len: 2 * (x1 - x0 + z1 - z0) });
    }
    const kinds = ['vesta', 'falcon', 'taxi', 'ridge', 'porter', 'vesta'];
    for (let i = 0; i < n && loops.length; i++) {
      const loop = loops[i % loops.length];
      const car = this._make(this.rng.pick(kinds));
      const k = Math.floor(i / loops.length);
      car.loop = loop;
      car.s = (k / Math.ceil(n / loops.length)) * loop.len + this.rng.range(0, 14);
      car.level = (k % 2) * 7 + this.rng.range(-1, 1);
      car.v = 24 + (k % 2) * 5;
      car.h = loop.h + car.level;
      this.flyers.push(car);
    }
  }

  _fly(car, dt) {
    const { loop } = car;
    car.s = (car.s + car.v * dt) % loop.len;
    const w = loop.x1 - loop.x0;
    const d = loop.z1 - loop.z0;
    const at = (s) => {
      s = ((s % loop.len) + loop.len) % loop.len;
      if (loop.way < 0) s = loop.len - s;
      if (s < w) return [loop.x0 + s, loop.z0];
      if (s < w + d) return [loop.x1, loop.z0 + s - w];
      if (s < 2 * w + d) return [loop.x1 - (s - w - d), loop.z1];
      return [loop.x0, loop.z1 - (s - 2 * w - d)];
    };
    // Averaging three points along the way rounds the corners.
    const r = loop.round;
    const [a, b, c] = [at(car.s - r), at(car.s), at(car.s + r)];
    car.x = (a[0] + 2 * b[0] + c[0]) / 4;
    car.z = (a[1] + 2 * b[1] + c[1]) / 4;
    const yaw = Math.atan2(c[0] - a[0], c[1] - a[1]);
    const bend = wrap(yaw - car.yaw);
    car.lean += (THREE.MathUtils.clamp(-bend / Math.max(dt, 1e-3) * 0.55, -0.6, 0.6) - car.lean) * Math.min(1, dt * 4);
    car.yaw = yaw;
  }

  /** Nearest car to a spot that can be taken. */
  nearest(x, z, reach) {
    let best = null;
    let near = reach;
    for (const c of this.cars) {
      if (c.h > 3 || c.police) continue;
      const d = this.gapTo(c, x, z);
      if (d < near) { near = d; best = c; }
    }
    return best;
  }

  /** Distance from a spot to a car's outline. */
  gapTo(c, x, z) {
    const s = Math.sin(c.yaw);
    const k = Math.cos(c.yaw);
    const dx = x - c.x;
    const dz = z - c.z;
    return Math.hypot(Math.max(0, Math.abs(dx * s + dz * k) - c.half), Math.max(0, Math.abs(dx * k - dz * s) - c.wide));
  }

  /** Take a car out of traffic (it has been stolen). */
  remove(car) {
    const i = this.cars.indexOf(car);
    if (i >= 0) this.cars.splice(i, 1);
  }

  /** Knock a car loose: it slides and spins until it settles. */
  knock(car, vx, vz, spin) {
    if (car.state !== 'loose') { car.vx = Math.sin(car.yaw) * car.v; car.vz = Math.cos(car.yaw) * car.v; car.spin = 0; }
    car.state = 'loose';
    car.vx += vx;
    car.vz += vz;
    car.spin = THREE.MathUtils.clamp(car.spin + spin, -5, 5);
    car.loose = 0;
  }

  /**
   * @param {number} dt
   * @param {{ x: number, z: number }} eye the viewer on the plan
   */
  update(dt, eye) {
    this.time += dt;
    // Traffic gathers around the viewer: whoever drives off comes back in
    // somewhere else, out of sight.
    const keep = 290 + (eye.h ?? 0) * 1.4;
    if (keep < 560 && Math.hypot(eye.x, eye.z) < 640) {
      let moved = 0;
      for (const c of this.cars) {
        if (c.state !== 'lane' || Math.hypot(c.x - eye.x, c.z - eye.z) < keep) continue;
        this._enter(c, eye, this.fresh === undefined ? 25 : 130, keep);
        if (++moved > 5 && this.fresh !== undefined) break;
      }
      this.fresh = false;
    }
    const { hazards } = this;
    const lanes = this._lanes;
    lanes.clear();
    for (const c of this.cars) {
      if (c.state !== 'lane' || c.turn) continue;
      const key = (c.street.id * 4 + c.lane) * 2 + (c.dir > 0 ? 1 : 0);
      if (!lanes.has(key)) lanes.set(key, []);
      lanes.get(key).push(c);
    }
    for (const list of lanes.values()) list.sort((a, b) => a.s - b.s);
    for (const c of this.cars) {
      if (c.state === 'loose') this._slide(c, dt, eye);
      else if (c.state === 'lane') this._drive(c, dt, hazards, lanes);
    }
    for (const c of this.flyers) this._fly(c, dt);
    this._draw(eye);
  }

  _drive(c, dt, hazards, lanes) {
    const len = c.street.to - c.street.from;
    const cruise = Math.min(c.spec.speed * 0.3, 13) * c.calm;
    let free = 60; // clear metres ahead
    if (!c.turn) {
      const left = len - c.s;
      c.plan ??= this._turn(c);
      // Stop at the line unless it's green; don't block a full street beyond.
      const end = c.plan.crossing;
      const line = left - 6.4 - c.half;
      if (line > -2 && !this.green(end, c.street.alongX)) free = Math.min(free, Math.max(0, line));
      const list = lanes.get((c.street.id * 4 + c.lane) * 2 + (c.dir > 0 ? 1 : 0));
      const ahead = list[list.indexOf(c) + 1];
      if (ahead) free = Math.min(free, ahead.s - ahead.half - c.s - c.half - GAP);
    }
    const on = c.turn ?? (len - c.s < 26 ? c.plan : null);
    if (on) {
      const list = lanes.get((on.next.id * 4 + on.lane) * 2 + (on.dir > 0 ? 1 : 0));
      const first = list?.[0];
      const to = c.turn ? c.turn.len - c.along : len - c.s + on.len;
      if (first && first !== c) free = Math.min(free, to + first.s - first.half - c.half - GAP);
      if (!c.turn && !on.straight) free = Math.min(free, Math.max(len - c.s, 0) * 1.1 + 5);
    }
    // People, the player's car and anything else in the way.
    const sin = Math.sin(c.yaw);
    const cos = Math.cos(c.yaw);
    let held = false;
    for (const h of hazards) {
      if (h.car === c) continue;
      const dx = h.x - c.x;
      const dz = h.z - c.z;
      const fore = dx * sin + dz * cos;
      const side = Math.abs(dx * cos - dz * sin);
      if (fore > c.half - 0.5 && fore < c.half + 8 + c.v * 1.3 && side < c.wide + h.r + 0.35) {
        const room = fore - c.half - h.r - 1.2;
        if (room < free) { free = room; held = h.me; }
      }
    }
    const safe = Math.sqrt(Math.max(0, 2 * 5.5 * Math.max(0, free)));
    const want = Math.min(c.turn && !c.turn.straight ? Math.min(cruise, 7) : cruise, safe);
    const pull = want > c.v ? c.spec.pull * 0.28 : -9;
    const was = c.v;
    c.v = pull > 0 ? Math.min(want, c.v + pull * dt) : Math.max(want, c.v + pull * dt);
    const acc = (c.v - was) / Math.max(dt, 1e-3);
    c.brake = acc < -1 || c.v < 0.3 ? 1 : 0;
    c.dip += (THREE.MathUtils.clamp(-acc * 0.006, -0.05, 0.06) - c.dip) * Math.min(1, dt * 5);
    c.wait = held && c.v < 1 ? c.wait + dt : 0;
    if (c.wait > 1.4) { c.wait = -3 - this.rng.range(0, 4); this.honk?.(c); }

    if (!c.turn) {
      c.s += c.v * dt;
      if (c.s >= len) { c.turn = c.plan; c.plan = null; c.along = c.s - len; } else { this._stand(c); c.lean *= 1 - Math.min(1, dt * 4); return; }
    } else c.along += c.v * dt;
    const { turn } = c;
    if (c.along >= turn.len) {
      c.street = turn.next;
      c.dir = turn.dir;
      c.lane = turn.lane;
      c.s = c.along - turn.len;
      c.turn = null;
      this._stand(c);
      return;
    }
    let i = 1;
    while (i < turn.pts.length - 1 && turn.pts[i].at < c.along) i++;
    const a = turn.pts[i - 1];
    const b = turn.pts[i];
    const t = (c.along - a.at) / Math.max(1e-3, b.at - a.at);
    c.x = a.x + (b.x - a.x) * t;
    c.z = a.z + (b.z - a.z) * t;
    const turnBy = wrap(Math.atan2(b.x - a.x, b.z - a.z) - c.yaw);
    c.yaw += turnBy * Math.min(1, dt * 7);
    c.lean += (THREE.MathUtils.clamp(-turnBy * 0.35, -0.09, 0.09) - c.lean) * Math.min(1, dt * 5);
  }

  /** A car that has been hit: friction, walls, and in the end back to work. */
  _slide(c, dt, eye) {
    const k = Math.exp(-dt * 1.3);
    c.vx *= k;
    c.vz *= k;
    c.spin *= Math.exp(-dt * 1.7);
    c.x += c.vx * dt;
    c.z += c.vz * dt;
    c.yaw += c.spin * dt;
    c.v = Math.hypot(c.vx, c.vz);
    c.brake = 1;
    const hit = this.city.pushOut(c.x, c.z, Math.min(c.wide + 0.5, 1.6), 1);
    if (hit) {
      c.x += hit.x;
      c.z += hit.z;
      const l = Math.hypot(hit.x, hit.z) || 1;
      const into = (c.vx * hit.x + c.vz * hit.z) / l;
      if (into < 0) { c.vx -= 1.4 * into * hit.x / l; c.vz -= 1.4 * into * hit.z / l; }
    }
    c.loose += dt;
    if (c.loose > 12 && Math.hypot(c.x - eye.x, c.z - eye.z) > 90) this._enter(c, eye);
  }

  _draw(eye) {
    const { fleets, city } = this;
    if (!fleets.vesta) return;
    for (const f of Object.values(fleets)) { f.near.clear(); f.far.clear(); }
    const reach = this.game.engine.isMobile ? 260 : 620;
    const put = (c) => {
      const d = Math.hypot(c.x - eye.x, c.z - eye.z, c.h - (eye.h ?? 0));
      if (d > reach || c.hidden) return;
      const f = fleets[c.kind];
      this.pose(c, _m);
      (d < FAR ? f.near : f.far).put(_m, c.paint, c.brake + (c.siren ? 2 : 0));
    };
    for (const c of this.cars) put(c);
    for (const c of this.flyers) put(c);
    if (this.extra) for (const c of this.extra) put(c);
    for (const f of Object.values(fleets)) { f.near.commit(); f.far.commit(); }
    void city;
  }

  /** Place of a car in city space, hovering, leaning into turns. */
  pose(c, out) {
    const bob = Math.sin(this.time * 1.9 + c.bob) * 0.025;
    this.city.frameAt(c.x, c.z, c.yaw, c.h + HOVER + bob, out);
    return out.multiply(_r.makeRotationFromEuler(_e.set(c.dip, 0, c.lean)));
  }

  dispose() {
    this.disposed = true;
    for (const f of Object.values(this.fleets)) { f.near.dispose(); f.far.dispose(); }
  }
}
