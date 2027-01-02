import * as THREE from 'three';
import { clamp, damp, lerp } from '../core/math/noise.js';
import { Fleet, VEHICLES, loadVehicles } from '../world/city/vehicles.js';
import { SEA_LEVEL } from '../world/Sea.js';
import { newPose } from '../life/BodyPose.js';
import { VehicleSound } from '../audio/VehicleSound.js';

/**
 * Driving: cars, vans and buses taken off the street, and the explorer's own
 * hoverbike, which comes when called on any world.
 *
 * A vehicle glides over streets, hills and water alike. Holding the lift key
 * takes it up between the towers, where it stays until set down again. While
 * one is driven the walking avatar rides along, so everything that follows
 * the avatar keeps working.
 */

const HOVER = 0.14;
const FALL = 17;
const MOUSE_TURN = 0.0023;
const REACH = 2.1; // metres from the bodywork to take it
const CEILING = 420; // metres above the ground
const GLIDE = 7; // steepest step a hull rides up, metres per metre

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _n = new THREE.Vector3();
const _right = new THREE.Vector3();
const _look = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _r = new THREE.Matrix4();
const _e = new THREE.Euler();
const _spot = {};
const _hand = new THREE.Vector3();
const _pole = new THREE.Vector3();
const _rise = new THREE.Vector3(); // _pin needs the others

export class Driving {
  /** @param {import('../core/Game.js').Game} game @param {import('./OnFootController.js').OnFootController} onfoot */
  constructor(game, onfoot) {
    this.game = game;
    this.onfoot = onfoot;
    /** The vehicle being driven, or null. */
    this.car = null;
    /** The last one left standing somewhere. */
    this.left = null;
    /** Others put somewhere for the player to take. */
    this.props = [];
    this.night = { value: 0 };
    this.speed = 0;
    this.shake = 0;
    this._pose = newPose();
    this.sound = new VehicleSound(game);
    this.home = new THREE.Vector3(); // camera direction
    this.orbit = { yaw: 0, pitch: 0, idle: 9 };
    this.time = 0;
    this.paint = new THREE.Color(0xe8590c);
    loadVehicles();
  }

  /** Is the vehicle off the ground? */
  get flying() { return !!this.car?.fly; }

  /** What stands within reach to get into: { car, own }. */
  offer() {
    const { avatar: a, planet } = this.onfoot;
    if (this.left && this.left.planet === planet) {
      const at = this._at(this.left, _v);
      if (at.distanceTo(a.position) < this.left.half + REACH) return { car: this.left, own: true };
    }
    for (const car of this.props) if (car.planet === planet && this._at(car, _v).distanceTo(a.position) < car.half + REACH) return { car, own: true };
    const site = this.game.cities?.near;
    if (!site?.city?.traffic || site.planet !== planet) return null;
    const p = this.game.cities.locate(site, a.position, _spot);
    if (p.h > 3) return null;
    const car = site.city.traffic.nearest(p.x, p.z, REACH);
    return car && car.v < 7 ? { car, own: false } : null;
  }

  promptFor({ car, own }) {
    return `Press E — ${own ? 'Get in' : 'Take'} the ${car.spec.name}`.replace('Get in the Wasp', 'Ride the Wasp').replace('Take the Wasp', 'Ride the Wasp');
  }

  _make(kind, paint) {
    const spec = VEHICLES[kind];
    return { kind, spec, half: spec.size[2] / 2, wide: spec.size[0] / 2, paint, fwd: new THREE.Vector3(), vel: new THREE.Vector3(), vy: 0, turn: 0, pitch: 0, roll: 0, dent: 0, fly: false, brake: 0, siren: false };
  }

  /** Get in. */
  enter({ car: source, own }) {
    const { onfoot, game } = this;
    const a = onfoot.avatar;
    const { planet } = onfoot;
    if (own) {
      this.car = source;
      if (source === this.left) this.left = null;
      else this.props.splice(this.props.indexOf(source), 1);
      a.position.copy(this._at(this.car, _v));
    } else {
      const site = game.cities.near;
      const { traffic, crowd } = site.city;
      traffic.remove(source);
      const car = this.car = this._make(source.kind, source.paint);
      game.cities.position(site, a.position, source.x, source.z, Math.max(source.h, 0));
      car.fwd.copy(site.x).multiplyScalar(Math.sin(source.yaw)).addScaledVector(site.z, Math.cos(source.yaw));
      this._park();
      crowd?.driverOut?.(source);
      game.events.emit('city:crime', { kind: 'theft', site, car: source });
    }
    const { car } = this;
    car.planet = planet;
    a.up.copy(a.position).sub(planet.group.position).normalize();
    car.fwd.addScaledVector(a.up, -car.fwd.dot(a.up)).normalize();
    car.vel.set(0, 0, 0);
    car.vy = 0;
    car.fly = false;
    car.radius = a.position.distanceTo(planet.group.position);
    a.velocity.set(0, 0, 0);
    this._dress(car);
    this.home.copy(a.forward);
    this.orbit.yaw = this.orbit.pitch = 0;
    this.orbit.idle = 9;
    this._reach = 3;
    onfoot.swimming = onfoot.eyeUnder = false;
    onfoot.jet = 0;
    this.sound.start(car.spec);
    game.events.emit('drive:entered', car);
  }

  /** Call the hoverbike: it drops in beside you. */
  summon() {
    const { onfoot, game } = this;
    const a = onfoot.avatar;
    if (this.car || onfoot.swimming) return false;
    if (this.left?.kind === 'wasp') { this._undress(this.left); this.left = null; }
    this._park();
    const car = this._make('wasp', this.paint);
    car.planet = onfoot.planet;
    _right.crossVectors(a.forward, a.up).normalize();
    car.fwd.copy(a.forward);
    _v.copy(a.position).addScaledVector(a.forward, 2.3).addScaledVector(_right, 1).addScaledVector(a.up, 26);
    car.local = _v.clone().sub(onfoot.planet.group.position);
    car.vy = -14;
    car.called = true;
    this._dress(car);
    this.left = car;
    game.audio?.playTone?.({ type: 'sawtooth', freq: 620, freqEnd: 90, duration: 1.1, gain: 0.08 });
    return true;
  }

  /** Stand a vehicle in a city street for the player to take. */
  place(kind, site, x, z, yaw, paint) {
    const car = this._make(kind, new THREE.Color(paint ?? 0xffffff));
    car.planet = site.planet;
    car.local = this.game.cities.position(site, new THREE.Vector3(), x, z, 0.1).sub(site.planet.group.position);
    car.fwd.copy(site.x).multiplyScalar(Math.sin(yaw)).addScaledVector(site.z, Math.cos(yaw));
    this._dress(car);
    this.props.push(car);
    return car;
  }

  dropProp(car) {
    const i = this.props.indexOf(car);
    if (i < 0) return;
    this._undress(car);
    this.props.splice(i, 1);
  }

  /** Hand the vehicle left behind earlier back to the city, or let it go. */
  _park() {
    const { left } = this;
    if (!left) return;
    this._undress(left);
    this.left = null;
  }

  _dress(car) {
    car.fleet ??= new Fleet(car.kind, 1, car.planet.hazeUniforms, this.night);
    if (!car.fleet.group.children.length) { // models still loading
      const { fleet } = car;
      loadVehicles().then(() => { if (car.fleet === fleet) { car.fleet = null; this._dress(car); } });
    }
    car.planet.group.add(car.fleet.group);
  }

  _undress(car) {
    car.fleet?.dispose();
    car.fleet = null;
  }

  /** World position of a vehicle that was left. */
  _at(car, out) { return out.copy(car.local).add(car.planet.group.position); }

  leave() {
    const { car, onfoot, game } = this;
    if (!car) return;
    const a = onfoot.avatar;
    this._park();
    car.local = a.position.clone().sub(car.planet.group.position);
    this.left = car;
    this.car = null;
    _right.crossVectors(car.fwd, a.up).normalize();
    a.position.addScaledVector(_right, -(car.wide + 0.75));
    a.velocity.copy(car.vel).multiplyScalar(0.7).clampLength(0, 14);
    a.vVel = car.fly ? Math.max(car.vy, 3) : 0;
    a.grounded = !car.fly;
    a.forward.copy(this.home).addScaledVector(a.up, -this.home.dot(a.up)).normalize();
    a.pitch = -0.08;
    onfoot._camRadius = null;
    onfoot._boom = 3.7;
    onfoot.explorer.facing.copy(car.fwd);
    car.vel.multiplyScalar(0.3);
    this.sound.stop();
    this.speed = 0;
    game.events.emit('drive:left', car);
  }

  /** Sound the horn: people look, and the car in front may move on. */
  horn() {
    const { car } = this;
    this.sound.horn(1, 1 / Math.max(0.7, car.spec.mass ** 0.25));
    const { near } = this.game.cities;
    if (near?.city?.ready) near.city.crowd.scare(near.city.me.x + near.city.me.vx * 0.5, near.city.me.z + near.city.me.vz * 0.5, 6);
  }

  /** Put the vehicle on a starting line. */
  line(site, x, z, yaw) {
    const { car } = this;
    const a = this.onfoot.avatar;
    if (!car) return;
    this.game.cities.position(site, a.position, x, z, 0);
    car.radius = a.position.distanceTo(car.planet.group.position);
    a.up.copy(a.position).sub(car.planet.group.position).normalize();
    car.fwd.copy(site.x).multiplyScalar(Math.sin(yaw)).addScaledVector(site.z, Math.cos(yaw));
    car.fwd.addScaledVector(a.up, -car.fwd.dot(a.up)).normalize();
    car.vel.set(0, 0, 0);
    car.vy = 0;
    car.fly = false;
    car.rideAt = car.radius;
    this.home.copy(car.fwd);
    this.orbit.yaw = 0;
  }

  /** Throw everything away, when boarding the ship or leaving the planet. */
  clear() {
    if (this.car) { this._undress(this.car); this.car = null; this.sound.stop(); this.game.events.emit('drive:left', null); }
    this._park();
    for (const car of [...this.props]) this.dropProp(car);
  }

  /** Runs every frame on foot: the vehicle that was left, and nightfall. */
  idle(dt) {
    this.time += dt;
    const { planet, avatar: a } = this.onfoot;
    this.night.value = 1 - THREE.MathUtils.smoothstep(planet.sunDir.dot(a.up), -0.04, 0.16);
    for (const car of [...this.props]) {
      const away = car.planet === planet ? this._at(car, _v).distanceTo(a.position) : Infinity;
      if (away > (car.story ? 2500 : 300)) this.dropProp(car); else if (away < 700) this._rest(car, dt);
    }
    const { left } = this;
    if (!left) return;
    if (left.planet !== planet || this._at(left, _v).distanceTo(a.position) > 900) { this._park(); return; }
    this._rest(left, dt);
  }

  /** Nobody in it: it settles and stays. */
  _rest(left, dt) {
    const { planet } = left;
    // It settles to the ground by itself.
    const up = _rise.copy(left.local).normalize();
    left.radius = left.local.length();
    const floor = this._floor(planet, _v, up, left.radius) + planet.radius;
    const gap = left.radius - floor;
    left.vy = gap > 0.02 ? Math.max(left.vy - 9 * dt, left.called ? -Math.max(1.5, gap * 1.6) : -7) : 0;
    left.radius = Math.max(floor, left.radius + left.vy * dt);
    left.vel.multiplyScalar(Math.exp(-dt * 1.6));
    left.local.addScaledVector(left.vel, dt).setLength(left.radius);
    left.pitch *= 1 - damp(3, dt);
    left.roll *= 1 - damp(3, dt);
    left.brake = 0;
    this._pin(left, this._at(left, _v), up);
  }

  /** Height (over the planet's radius) of what the hull rides on at a world point. */
  _floor(planet, world, up, radius) {
    let h = planet.sampler.height(up.x, up.y, up.z);
    const site = this.game.cities?.near;
    if (site?.planet === planet) {
      const p = this.game.cities.locate(site, world, _spot);
      h += this.game.cities.pavingAt(world);
      if (site.city?.ready && Math.hypot(p.x, p.z) < 560) {
        const top = site.city.topAt(p.x, p.z, p.h + 1.1);
        if (top > 0.3) h = Math.max(h, site.radius + top - planet.radius);
      }
    }
    for (const c of this.game.settlements?.near?.town ? this.game.settlements.colliders : []) {
      if (!c.box || c.dead) continue;
      _w.copy(world).sub(planet.group.position).sub(c.local);
      if (Math.abs(_w.dot(c.box.ax)) > c.box.hx || Math.abs(_w.dot(c.box.az)) > c.box.hz) continue;
      const over = _w.dot(up) - c.height;
      if (over > -1.1) h = Math.max(h, radius - planet.radius - over);
    }
    return planet.descriptor.hasOcean ? Math.max(h, SEA_LEVEL + 0.15) : h;
  }

  update(dt) {
    const { car, onfoot, game } = this;
    const a = onfoot.avatar;
    const { planet } = onfoot;
    const centre = planet.group.position;
    const w = game.input.walk;
    const keys = game.input.keys;
    const touch = game.input.touchActive;
    const { spec } = car;
    a.up.copy(a.position).sub(centre).normalize();
    const { up } = a;
    const sink = keys.has('ShiftLeft') || keys.has('ShiftRight');
    const held = this.hold > 0;
    this.hold = Math.max(0, (this.hold ?? 0) - dt);
    const dead = this.stalled > 0 || held;
    const throttle = dead ? 0 : w.moveZ;
    const steer = w.moveX;

    // --- Along the ground ---
    car.fwd.addScaledVector(up, -car.fwd.dot(up)).normalize();
    car.vel.addScaledVector(up, -car.vel.dot(up));
    _right.crossVectors(car.fwd, up).normalize();
    let ahead = car.vel.dot(car.fwd);
    let side = car.vel.dot(_right);
    const top = spec.speed * (car.fly ? 1.12 : 1) * (1 - car.dent * 0.35);
    const was = ahead;
    if (throttle > 0) ahead += spec.pull * throttle * Math.max(0, 1 - (Math.max(ahead, 0) / top) ** 2) * dt + (ahead < 0 ? 20 * dt : 0);
    else if (throttle < 0) ahead = ahead > 1 ? Math.max(0, ahead + 27 * throttle * dt) : Math.max(-9, ahead + spec.pull * 0.6 * throttle * dt);
    else ahead *= Math.exp(-dt * (car.fly ? 0.25 : 0.42));
    if (dead) ahead *= Math.exp(-dt * (held ? 20 : 1.5));
    const drift = sink && !car.fly && Math.abs(ahead) > 8;
    if (drift) ahead *= Math.exp(-dt * 0.35);
    const quick = clamp(Math.abs(ahead) / spec.speed, 0, 1);
    const want = steer * lerp(2.5, 1.0, Math.sqrt(quick)) * clamp(ahead / 6, -1, 1) * (drift ? 1.5 : 1) * (car.fly ? 1.1 : 1);
    car.turn += (want - car.turn) * damp(drift ? 5 : 7.5, dt);
    car.fwd.applyAxisAngle(up, -(car.turn + (car.spin ?? 0)) * dt);
    car.spin = (car.spin ?? 0) * Math.exp(-dt * 3.2);
    const kept = side * Math.exp(-dt * spec.grip * (drift ? 0.42 : 1.7));
    ahead = Math.sign(ahead || 1) * Math.sqrt(ahead * ahead + (side * side - kept * kept) * 0.55);
    side = kept;
    car.vel.copy(car.fwd).multiplyScalar(ahead).addScaledVector(_right, side);
    this.drifting = Math.abs(side) > 4 && !car.fly;

    // --- Up and down ---
    const rise = w.jump && !dead;
    if (rise && !car.fly) { car.fly = true; car.vy = Math.max(car.vy, 2.5); game.events.emit('drive:lift', car); }
    if (car.fly) {
      const climb = rise ? 11 + Math.abs(ahead) * 0.1 : sink ? -13 : touch ? -4.5 : 0;
      car.vy += (climb - car.vy) * damp(rise ? 2.2 : 3.2, dt);
    } else car.vy -= FALL * dt;

    a.position.addScaledVector(car.vel, dt);
    const before = car.radius;
    car.radius += car.vy * dt;
    up.copy(a.position).sub(centre).normalize();
    a.position.copy(centre).addScaledVector(up, car.radius);
    this._solid(car, a, dt);
    up.copy(a.position).sub(centre).normalize();

    // --- What it rides on ---
    const long = car.half * 0.8;
    const probe = (dx, dz) => {
      _v.copy(a.position).addScaledVector(car.fwd, dz).addScaledVector(_right, dx);
      _n.copy(_v).sub(centre).normalize();
      return this._floor(planet, _v, _n, car.radius);
    };
    const mid = probe(0, 0);
    const front = probe(0, long);
    const back = probe(0, -long);
    const edge = [probe(-car.wide, 0), probe(car.wide, 0)];
    let floor = Math.max(mid, (front + back) / 2 - 0.25) + planet.radius;
    const step = floor - before;
    if (step > Math.max(1.3, Math.abs(ahead) * dt * GLIDE)) {
      // A cliff: bounce off it rather than ride up it.
      const into = Math.abs(ahead);
      a.position.addScaledVector(car.vel, -dt * 1.6);
      car.vel.multiplyScalar(-0.3);
      this._hit(into, null);
      up.copy(a.position).sub(centre).normalize();
      floor = this._floor(planet, a.position, up, before) + planet.radius;
    }
    const gap = car.radius - floor;
    if (gap <= 0.02 || (!car.fly && gap < 0.3 && car.vy < 2 && car.vy > -6)) {
      const fall = -car.vy;
      const slope = clamp((front - back) / (2 * long), -0.8, 0.8);
      car.radius = floor;
      if (car.fly ? !rise : fall > 7) this._land(fall);
      car.vy = car.fly && rise ? car.vy : Math.max(0, slope * ahead * 0.9);
      if (!rise) car.fly = false;
    }
    const roof = floor + CEILING;
    if (car.radius > roof) { car.radius = roof; car.vy = Math.min(0, car.vy); }
    a.position.copy(centre).addScaledVector(up, car.radius);
    this.height = car.radius - floor;

    // --- Attitude ---
    const acc = (ahead - was) / Math.max(dt, 1e-3);
    const near = clamp(1 - this.height / 3, 0, 1);
    const pitch = -Math.atan((front - back) / (2 * long)) * near + clamp(-acc * 0.0045, -0.07, 0.09) - (car.fly ? clamp(car.vy * 0.018, -0.22, 0.25) : 0) * (1 - near * 0.5);
    const roll = Math.atan((edge[0] - edge[1]) / (2 * car.wide)) * near + car.turn * Math.min(1, Math.abs(ahead) / 20) * (car.fly ? 0.34 : spec.open ? 0.36 : 0.075) * Math.sign(ahead || 1);
    car.pitch += (clamp(pitch, -0.7, 0.7) - car.pitch) * damp(9, dt);
    car.roll += (clamp(roll, -0.75, 0.75) - car.roll) * damp(8, dt);
    car.brake = throttle < 0 && ahead > -0.5 ? 1 : 0;
    car.rideAt = Math.abs(car.radius - (car.rideAt ?? 0)) > 1.5 ? car.radius : lerp(car.rideAt, car.radius, damp(16, dt));

    this.speed = car.vel.length();
    this.stalled = Math.max(0, (this.stalled ?? 0) - dt);
    a.velocity.copy(car.vel);
    a.vVel = car.vy;
    a.grounded = !car.fly;
    this._pin(car, _v.copy(a.position).addScaledVector(up, car.rideAt - car.radius), up);
    this._rider(dt, car);
    this._camera(dt, car, w);
    this.sound.update(dt, { speed: this.speed, throttle: Math.abs(throttle), lift: car.fly ? 1 : 0, drift: this.drifting ? 1 : 0, siren: car.siren });
  }

  /** Put the drawn body where the vehicle is. */
  _pin(car, world, up) {
    if (!car.fleet) return;
    _right.crossVectors(up, car.fwd).normalize(); // the model's +x, to its left
    _n.crossVectors(_right, up);
    const bob = Math.sin(this.time * 1.9 + (car.half * 7)) * 0.022;
    _m.makeBasis(_right, up, _n).setPosition(_w.copy(world).sub(car.planet.group.position).addScaledVector(up, HOVER + bob));
    _m.multiply(_r.makeRotationFromEuler(_e.set(car.pitch, 0, car.roll)));
    (car.matrix ??= new THREE.Matrix4()).copy(_m);
    car.fleet.clear();
    car.fleet.put(_m, car.paint, car.brake + (car.siren ? 2 : 0));
    car.fleet.commit();
  }

  /** Walls, trees, rocks and other cars. */
  _solid(car, a, dt) {
    const { game, onfoot } = this;
    const centre = onfoot.planet.group.position;
    const reach = Math.max(0, car.half - car.wide);
    const bounce = (nx, depth, along) => {
      // nx: unit vector out of the obstacle, world space.
      a.position.addScaledVector(nx, depth);
      const into = car.vel.dot(nx);
      if (into < 0) {
        car.vel.addScaledVector(nx, -into * 1.32);
        const arm = _w.crossVectors(car.fwd, nx).dot(a.up) * along;
        car.spin = clamp((car.spin ?? 0) + arm * into * 0.06, -2.4, 2.4);
        this._hit(-into, nx);
      }
    };
    const site = game.cities?.near;
    if (site?.city?.ready && site.planet === onfoot.planet) {
      const { city } = site;
      for (const o of [reach, -reach, 0]) {
        _v.copy(a.position).addScaledVector(car.fwd, o);
        const p = game.cities.locate(site, _v, _spot);
        if (Math.hypot(p.x, p.z) > 600) break;
        const out = city.pushOut(p.x, p.z, car.wide, p.h + 0.15);
        if (!out) continue;
        const d = Math.hypot(out.x, out.z);
        _n.copy(site.x).multiplyScalar(out.x / d).addScaledVector(site.z, out.z / d).addScaledVector(a.up, 0);
        _n.addScaledVector(a.up, -_n.dot(a.up)).normalize();
        bounce(_n.clone(), Math.min(d, 2.5), o);
      }
      this._traffic(car, a, site);
    }
    for (const list of [onfoot.scatter?.colliders, game.vegetation?.colliders, game.settlements?.near?.town ? game.settlements.colliders : null, game.camps?.colliders]) {
      for (const c of list ?? []) {
        if (c.dead || c.person || (c.box && site?.city && !c.camp)) continue;
        for (const o of [reach, -reach]) {
          _w.copy(a.position).addScaledVector(car.fwd, o).sub(centre).sub(c.local);
          const along = _w.dot(a.up);
          if (c.box) {
            if (along > c.height - 0.6 || along < -4) continue;
            const x = _w.dot(c.box.ax);
            const z = _w.dot(c.box.az);
            const ox = c.box.hx + car.wide - Math.abs(x);
            const oz = c.box.hz + car.wide - Math.abs(z);
            if (ox <= 0 || oz <= 0) continue;
            _n.copy(ox < oz ? c.box.ax : c.box.az).multiplyScalar(Math.sign(ox < oz ? x : z) || 1);
            bounce(_n.clone(), Math.min(ox, oz), o);
            continue;
          }
          if (Math.abs(along) > 9) continue;
          _w.addScaledVector(a.up, -along);
          const d = _w.length();
          const r = c.r + car.wide * 0.9;
          if (d >= r || d < 1e-4) continue;
          if (c.soft) { car.vel.multiplyScalar(Math.exp(-dt * 1.2)); continue; }
          bounce(_n.copy(_w).divideScalar(d).clone(), r - d, o);
        }
      }
    }
  }

  /** Bump into other cars; they get knocked about by it. */
  _traffic(car, a, site) {
    const { cities } = this.game;
    const { traffic } = site.city;
    const p = { ...cities.locate(site, a.position, _spot) };
    const sin = car.fwd.dot(site.x);
    const cos = car.fwd.dot(site.z);
    const reach = Math.max(0, car.half - car.wide);
    for (const list of [traffic.cars, traffic.flyers, traffic.extra ?? []]) {
      for (const o of list) {
        if (Math.abs(o.h - p.h) > Math.max(o.spec.size[1], car.spec.size[1]) * 0.9) continue;
        const dx = o.x - p.x;
        const dz = o.z - p.z;
        if (Math.hypot(dx, dz) > o.half + car.half + 0.5) continue;
        let best = null;
        for (const s of [reach, 0, -reach]) {
          const cx = p.x + sin * s;
          const cz = p.z + cos * s;
          // Distance from this circle to the other car's box.
          const os = Math.sin(o.yaw);
          const oc = Math.cos(o.yaw);
          const rx = cx - o.x;
          const rz = cz - o.z;
          const f = rx * os + rz * oc;
          const r = rx * oc - rz * os;
          const qf = clamp(f, -o.half, o.half);
          const qr = clamp(r, -o.wide, o.wide);
          let nf = f - qf;
          let nr = r - qr;
          let d = Math.hypot(nf, nr);
          if (d > car.wide) continue;
          if (d < 1e-3) { if (o.half - Math.abs(f) < o.wide - Math.abs(r)) { nf = Math.sign(f) || 1; nr = 0; } else { nr = Math.sign(r) || 1; nf = 0; } d = 1; }
          const depth = car.wide - (f === qf && r === qr ? 0 : Math.hypot(f - qf, r - qr));
          if (!best || depth > best.depth) best = { depth, nx: (nf * os + nr * oc) / d, nz: (nf * oc - nr * os) / d, torque: (qr * nf - qf * nr) / d };
        }
        if (!best) continue;
        const { nx, nz } = best;
        const mine = car.spec.mass;
        const theirs = o.spec.mass;
        const share = theirs / (mine + theirs);
        const vx = car.vel.dot(site.x) - (o.vx ?? Math.sin(o.yaw) * o.v);
        const vz = car.vel.dot(site.z) - (o.vz ?? Math.cos(o.yaw) * o.v);
        const into = vx * nx + vz * nz;
        a.position.addScaledVector(site.x, nx * best.depth * share).addScaledVector(site.z, nz * best.depth * share);
        o.x -= nx * best.depth * (1 - share);
        o.z -= nz * best.depth * (1 - share);
        if (into >= 0) continue;
        const push = -into * 1.25;
        _n.copy(site.x).multiplyScalar(nx).addScaledVector(site.z, nz);
        car.vel.addScaledVector(_n, push * share);
        if (!o.loop) traffic.knock(o, -nx * push * (1 - share), -nz * push * (1 - share), clamp((best.torque / o.half) * push * 0.16, -2.5, 2.5));
        if (-into > 2) this._hit(-into * (0.45 + share * 0.5), _n.clone(), o);
      }
    }
  }

  _land(fall) {
    if (fall < 3) return;
    this.shake = Math.max(this.shake, clamp(fall / 30, 0, 0.5));
    this.game.audio?.playNoise?.({ duration: 0.22, gain: clamp(fall / 40, 0.05, 0.35), filterFreq: 500, filterEnd: 90 });
    if (fall > 16) this.car.dent = Math.min(1, this.car.dent + (fall - 16) / 90);
  }

  /** Something was struck at `speed` m/s. */
  _hit(speed, normal, other = null) {
    if (speed < 2.2) return;
    const { game, car, onfoot } = this;
    const now = this.time;
    if (now - (this._hitAt ?? -1) < 0.12) return;
    this._hitAt = now;
    const k = clamp(speed / 30, 0, 1);
    this.shake = Math.max(this.shake, 0.15 + k * 0.85);
    car.dent = Math.min(1, car.dent + Math.max(0, speed - 7) / 130);
    game.audio?.playNoise?.({ duration: 0.18 + k * 0.5, gain: 0.16 + k * 0.5, filterFreq: 2600 - k * 1200, filterEnd: 120 });
    game.audio?.playTone?.({ type: 'square', freq: 130 - k * 50, freqEnd: 38, duration: 0.14 + k * 0.16, gain: 0.08 + k * 0.16 });
    const at = _w.copy(onfoot.avatar.position).addScaledVector(onfoot.avatar.up, 0.7);
    if (normal) at.addScaledVector(normal, -car.wide);
    game.events.emit('drive:hit', { speed, other, position: at.clone(), site: game.cities?.near ?? null });
  }

  /** The explorer sits on the bike; in anything else the glass hides them. */
  _rider(dt, car) {
    const { explorer, avatar: a } = this.onfoot;
    if (!car.spec.open || !car.matrix) { explorer.hide(); return; }
    const centre = car.planet.group.position;
    explorer.facing.copy(car.fwd);
    explorer.update(dt, {
      position: a.position, up: a.up, velocity: _look.set(0, 0, 0), look: car.fwd, grounded: true, swimming: false, visible: !this.onfoot.firstPerson,
      pose: (e) => {
        const { root } = e.person;
        root.position.set(0, -0.1, -0.16).applyMatrix4(car.matrix).add(centre);
        root.quaternion.setFromRotationMatrix(car.matrix);
        root.updateMatrixWorld(true);
        const p = this._pose;
        p.lean = 0.5 + clamp(this.speed / 90, 0, 0.22);
        p.twist = car.turn * -0.06;
        p.tilt = 0;
        p.nod = -0.42;
        for (let i = 0; i < 2; i++) {
          const s = i ? -1 : 1;
          p.legs[i].upper.set(0.34 * s, -0.42, 0.84);
          p.legs[i].lower.set(-0.06 * s, -0.86, -0.42);
          p.legs[i].end = 0.25;
        }
        e.body.apply(1, p, { arms: false });
        for (let i = 0; i < 2; i++) {
          const s = i ? -1 : 1;
          e.body.reach('arms', i, _hand.set(0.36 * s, 1.17, 0.3), _pole.set(0.8 * s, -0.5, -0.4), p.arms[i]);
          p.arms[i].end = 0;
        }
        e.body.apply(1, p, { torso: false, legs: false });
      },
    });
  }

  _camera(dt, car, w) {
    const cam = this.game.engine.camera;
    const { onfoot } = this;
    const a = onfoot.avatar;
    const { orbit } = this;
    const touch = this.game.input.touchActive;
    const dx = w.turnX * MOUSE_TURN + (touch || Math.abs(w.lookX) === 1 ? w.lookX * 2.2 * dt : 0);
    const dy = w.turnY * MOUSE_TURN + (touch || Math.abs(w.lookY) === 1 ? w.lookY * 1.5 * dt : 0);
    if (Math.abs(dx) + Math.abs(dy) > 1e-4) {
      orbit.idle = 0;
      orbit.yaw -= dx;
      orbit.pitch = clamp(orbit.pitch - dy, -1.0, 0.75);
    } else orbit.idle += dt;
    if (orbit.idle > 1.1 && this.speed > 3) {
      const k = damp(2.4, dt);
      orbit.yaw = Math.atan2(Math.sin(orbit.yaw), Math.cos(orbit.yaw)) * (1 - k);
      orbit.pitch *= 1 - k;
    }
    // The view swings round after the nose, a little late.
    const ahead = car.vel.dot(car.fwd);
    _v.copy(car.fwd);
    if (this.speed > 6 && ahead > 0) _v.addScaledVector(_w.copy(car.vel).divideScalar(this.speed), 0.45).normalize();
    this.home.addScaledVector(a.up, -this.home.dot(a.up)).normalize();
    this.home.lerp(_v, damp(4.2, dt));
    if (this.home.lengthSq() < 0.02) this.home.copy(car.fwd);
    this.home.normalize();
    _look.copy(this.home).applyAxisAngle(a.up, orbit.yaw);
    _right.crossVectors(_look, a.up).normalize();
    const first = onfoot.firstPerson;
    const pitch = (first ? -0.05 : -0.155) + orbit.pitch + (car.fly ? clamp(car.vy * 0.01, -0.14, 0.05) : 0);
    _look.applyAxisAngle(_right, pitch).normalize();
    const tall = car.spec.size[1];
    const eye = _v.copy(a.position).addScaledVector(a.up, car.rideAt - car.radius);
    if (first) eye.addScaledVector(a.up, Math.max(1.2, tall * 0.82)).addScaledVector(car.fwd, car.half * 0.55);
    else {
      eye.addScaledVector(a.up, tall * 0.72 + 0.75);
      const back = car.half * 1.35 + 2.5 + clamp(this.speed / 60, 0, 1) * 1.6;
      const clear = this._clear(eye, _look, back);
      this._reach = clear < this._reach ? clear : lerp(this._reach, clear, damp(4, dt));
      eye.addScaledVector(_look, -this._reach);
      onfoot._liftAboveGround(eye);
    }
    if (this.shake > 0.005) {
      const k = this.shake * this.shake * 0.4;
      eye.addScaledVector(a.up, Math.sin(this.time * 71) * k).addScaledVector(_right, Math.sin(this.time * 57 + 1) * k);
      this.shake *= Math.exp(-dt * 5.5);
    }
    cam.position.copy(eye);
    cam.up.copy(a.up);
    cam.lookAt(_w.copy(eye).add(_look));
    const fov = 60 + clamp(this.speed / 65, 0, 1) * 17;
    if (Math.abs(cam.fov - fov) > 0.05) { cam.fov = lerp(cam.fov, fov, damp(4, dt)); cam.updateProjectionMatrix(); }
    a.forward.copy(_look).addScaledVector(a.up, -_look.dot(a.up)).normalize();
    a.pitch = pitch;
  }

  /** How far back the camera can go before it is inside a building. */
  _clear(from, look, back) {
    const { cities } = this.game;
    const site = cities?.near;
    if (!site?.city?.ready) return back;
    const steps = 9;
    for (let i = 1; i <= steps; i++) {
      const d = (i / steps) * back;
      _w.copy(from).addScaledVector(look, -d);
      const p = cities.locate(site, _w, _spot);
      if (site.city.pushOut(p.x, p.z, 0.45, p.h)) return Math.max(1.2, d - back / steps);
    }
    return back;
  }

  /** What the city's people and cars need to know about the player. */
  presence(site, out) {
    const { avatar: a } = this.onfoot;
    const { car } = this;
    const p = this.game.cities.locate(site, a.position, _spot);
    out.x = p.x;
    out.z = p.z;
    out.h = p.h;
    const v = car ? car.vel : a.velocity;
    out.vx = v.dot(site.x);
    out.vz = v.dot(site.z);
    out.v = Math.hypot(out.vx, out.vz);
    out.r = car ? car.wide : 0.4;
    out.half = car ? car.half : 0.4;
    out.foot = !car;
    return out;
  }
}
