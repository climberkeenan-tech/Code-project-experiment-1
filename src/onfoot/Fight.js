import * as THREE from 'three';
import { newPose } from '../life/BodyPose.js';
import { dropBlaster, makeBlaster } from './blasterModel.js';
import { aimPose } from './aimPose.js';
import { Ground } from './Ground.js';

/**
 * Fighting on foot: the player's blaster, everyone's bolts and where they
 * land, sparks, and the player's health. Gangs (see Gang.js) register here.
 *
 * Everything drawn lives in planet space, so the floating origin may move.
 */

const RATE = 0.135; // seconds between shots
const CELL = 30; // shots before the cell needs a moment
const RECHARGE = 1.25;
const RANGE = 170;
const DAMAGE = 24;
const MINE_SPEED = 260; // of the drawn bolt; the hit itself is instant
const REGEN_AFTER = 4.5;
const BOLTS = 72;
const SPARKS = 320;
const MY_COLOR = new THREE.Color(0.35, 1.9, 3.2);

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _d = new THREE.Vector3();
const _up = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const Z = new THREE.Vector3(0, 0, 1);
const _p = {};

export class Fight {
  /** @param {import('../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;
    /** @type {Set<import('./Gang.js').Gang>} */
    this.gangs = new Set();
    this.health = 100;
    this.hurtFor = 99; // seconds since the last hit
    this.drawn = 0; // seconds the blaster stays up
    this.out = 0; // 0 holstered … 1 at the shoulder
    this.zoom = 0;
    this.charge = CELL;
    this.cell = CELL;
    this.reload = 0;
    this.cool = 0;
    this.kick = 0;
    /** A foe under the crosshair. */
    this.onTarget = false;
    this.down = 0;
    this.pose = newPose();
    this.gun = null;
    this.bolts = [];

    this.group = new THREE.Group();
    const geo = new THREE.CylinderGeometry(1, 1, 1, 6).rotateX(Math.PI / 2);
    this.boltMesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }), BOLTS);
    this.boltMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(BOLTS * 3), 3);
    this.boltMesh.frustumCulled = false;
    this.boltMesh.count = 0;
    this.sparks = Array.from({ length: SPARKS }, () => ({ life: 0, pos: new THREE.Vector3(), vel: new THREE.Vector3(), color: new THREE.Color(), size: 0.05, max: 1, fall: 9 }));
    this._spark = 0;
    const quad = new THREE.PlaneGeometry(1, 1);
    this.sparkMesh = new THREE.InstancedMesh(quad, new THREE.MeshBasicMaterial({ map: glowDot(), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }), SPARKS);
    this.sparkMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(SPARKS * 3), 3);
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.count = 0;
    this.group.add(this.boltMesh, this.sparkMesh);
    game.events.on('onfoot:left', () => { this.drawn = 0; this.bolts.length = 0; });
    game.events.on('onfoot:entered', () => { this.health = 100; this.down = 0; });
  }

  get busy() { return [...this.gangs].some((g) => g.alert > 0 && g.left > 0); }

  // --- The player's side --------------------------------------------------------

  /** Aim and fire; called once the camera is placed. */
  play(dt) {
    const { game } = this;
    const { input, onfoot } = game;
    const { car } = onfoot.driving;
    const touch = input.touchActive;
    const mouse = touch || input.menuOpen ? 0 : input.mouse.buttons;
    const held = !!document.pointerLockElement || input.virtual.fire;
    const able = !onfoot.swimming && this.down <= 0 && !onfoot.cinema;
    const fire = able && (input.virtual.fire || (held && (mouse & 1) !== 0));
    const aim = able && held && (mouse & 4) !== 0;
    this.cool -= dt;
    this.kick = Math.max(0, this.kick - dt * 9);
    if (fire || aim) this.drawn = 5;
    this.drawn = able ? Math.max(0, this.drawn - dt) : 0;
    this.out += ((this.drawn > 0 ? 1 : 0) - this.out) * (1 - Math.exp(-dt * (this.drawn > 0 ? 16 : 7)));
    this.zoom += ((aim ? 1 : touch && fire ? 0.5 : 0) - this.zoom) * (1 - Math.exp(-dt * 11));
    if (this.reload > 0) { this.reload -= dt; if (this.reload <= 0) this.charge = CELL; }
    else if (input.keys.has('KeyR') && this.charge < CELL && able) this._recharge();

    const cam = game.engine.camera;
    cam.getWorldDirection(_d);
    const skip = onfoot.firstPerson || car ? 0 : Math.max(0, _v.copy(onfoot.avatar.position).addScaledVector(onfoot.avatar.up, 1.4).sub(cam.position).dot(_d) + 0.3);
    _w.copy(cam.position).addScaledVector(_d, skip);
    if (this.drawn > 0 || fire) {
      const foe = this._nearAim(_w, _d, touch ? 0.17 : 0.028);
      if (foe) {
        // A little help finding the mark, more of it with a thumb.
        _v.copy(foe).sub(_w).normalize();
        _d.lerp(_v, touch ? 0.85 : 0.5).normalize();
        if (touch && fire) onfoot.lookAlong(_v, dt * 2.5);
      }
      const hit = this.cast(_w, _d, RANGE);
      this.onTarget = !!hit?.member;
      (this.aimAt ??= new THREE.Vector3()).copy(_w).addScaledVector(_d, hit?.t ?? RANGE);
      if (fire && this.cool <= 0 && this.out > 0.55) {
        if (this.charge <= 0) { if (this.reload <= 0) this._recharge(); } else this._shoot(hit);
      }
    } else this.onTarget = false;
  }

  _recharge() {
    this.reload = RECHARGE;
    this.game.audio?.playTone?.({ type: 'sine', freq: 180, freqEnd: 760, duration: RECHARGE * 0.9, gain: 0.05 });
  }

  _shoot(hit) {
    const { game } = this;
    const { onfoot } = game;
    this.cool = RATE;
    this.charge--;
    this.kick = 1;
    const a = onfoot.avatar;
    const from = new THREE.Vector3();
    const { car } = onfoot.driving;
    if (car) from.copy(a.position).addScaledVector(a.up, car.spec.size[1] + 0.1).addScaledVector(car.fwd, car.half * 0.4);
    else if (this.gun?.visible && !onfoot.firstPerson) this.gun.localToWorld(from.copy(this.gun.userData.muzzle));
    else from.copy(game.engine.camera.position).addScaledVector(a.up, -0.16).addScaledVector(onfoot._right, 0.2).addScaledVector(_d, 0.5);
    const loose = 0.003 + Math.min(0.012, a.velocity.length() * 0.0012) * (1 - this.zoom * 0.7);
    const to = this.aimAt.clone();
    if (!hit?.member) { const d = to.distanceTo(from) * loose; to.x += (Math.random() - 0.5) * d; to.y += (Math.random() - 0.5) * d; to.z += (Math.random() - 0.5) * d; }
    this._bolt(from, to, MINE_SPEED, MY_COLOR, null, hit);
    this._burst(from, 4, MY_COLOR, 1.5, 0.05, _d);
    onfoot.avatar.pitch += 0.0035;
    game.audio?.playTone?.({ type: 'sawtooth', freq: 1150, freqEnd: 170, duration: 0.13, gain: 0.085 });
    game.audio?.playNoise?.({ duration: 0.09, gain: 0.16, filterFreq: 3800, filterEnd: 500 });
    game.events.emit('foot:shot', from);
    for (const g of this.gangs) g.hear(from, 75);
    const site = game.cities.near;
    if (site?.city?.ready && !this.lawful) {
      const { me } = site.city;
      site.city.crowd.scare(me.x, me.z, 42);
      this._noise = (this._noise ?? 0) + 1;
      if (this._noise > 5 && !this.busy) { this._noise = 0; game.events.emit('city:crime', { kind: 'shots', site, heat: 0.55 }); }
    }
    if (hit?.member) hit.member.gang.hit(hit.member, DAMAGE * (hit.head ? 2.4 : 1), { from, dir: _d.clone(), head: hit.head, mine: true });
    if (hit?.car) this._hitCar(hit.car, site);
  }

  _hitCar(car, site) {
    const { game } = this;
    car.shot = (car.shot ?? 0) + 1;
    game.events.emit('foot:hitcar', { car, site });
    if (car.police) game.events.emit('city:crime', { kind: 'ram', site, heat: 0.25 });
  }

  /** The nearest foe's chest within an angle of the crosshair. */
  _nearAim(from, dir, angle) {
    let best = null;
    let least = angle;
    for (const g of this.gangs) {
      for (const m of g.members) {
        if (m.hp <= 0 || !m.body) continue;
        const at = g.chest(m, _s);
        const d = at.distanceTo(from);
        if (d > 90) continue;
        const a = Math.acos(THREE.MathUtils.clamp(_v.copy(at).sub(from).dot(dir) / d, -1, 1)) - 0.3 / d;
        if (a < least && g.ground.clear(m.x, m.z, 1.2, g.me.x, g.me.z, g.me.h + 1.4)) { least = a; best = (this._best ??= new THREE.Vector3()).copy(at); }
      }
    }
    return best;
  }

  /**
   * What a shot along a world-space ray meets first.
   * @returns {{ t: number, member?: object, head?: boolean, car?: object } | null}
   */
  cast(from, dir, max) {
    const { game } = this;
    let t = max;
    let out = null;
    for (const g of this.gangs) {
      for (const m of g.members) {
        if (m.hp <= 0 || !m.body) continue;
        const c = g.world(m, _v);
        const up = _up.copy(c).sub(g.ground.planet.group.position).normalize();
        for (const [h, r, head] of [[1.68, 0.19, true], [1.25, 0.36, false], [0.85, 0.32, false], [0.4, 0.27, false]]) {
          const k = m.big ?? 1;
          _s.copy(c).addScaledVector(up, h * k).sub(from);
          const along = _s.dot(dir);
          if (along < 0 || along > t + 1) continue;
          const miss = _s.lengthSq() - along * along;
          const rr = (r * k) ** 2;
          if (miss > rr) continue;
          const at = along - Math.sqrt(rr - miss);
          if (at < t) { t = at; out = { t, member: m, head }; }
        }
      }
    }
    // Camps and streets: walk along the ray.
    const site = game.cities.near;
    if (site?.city?.ready) {
      const { city } = site;
      for (let s = 0.3; s < t; s += 0.8) {
        const q = game.cities.locate(site, _v.copy(from).addScaledVector(dir, s), _p);
        if (q.h > 420) break;
        if (q.h < 0 || city.pushOut(q.x, q.z, 0.04, q.h)) { t = s; out = { t }; break; }
        for (const list of [city.traffic.cars, city.traffic.extra ?? []]) {
          const car = list.find((c) => Math.abs(c.x - q.x) < 6 && Math.abs(c.z - q.z) < 6 && q.h < c.h + c.spec.size[1] && q.h > c.h && city.traffic.gapTo(c, q.x, q.z) < 0.25);
          if (car) { t = s; out = { t, car }; }
        }
      }
    }
    for (const g of this.gangs) {
      if (!g.ground.blocks.length) continue;
      const centre = g.ground.planet.group.position;
      for (let s = 0.3; s < t; s += 0.5) {
        const q = g.ground.locate(_v.copy(from).addScaledVector(dir, s).sub(centre), _p);
        const base = this._height(g, q);
        if (g.ground.pushOut(q.x, q.z, 0.04, base)) { t = s; out = { t }; break; }
      }
    }
    const { planet } = game.onfoot;
    if (planet) {
      for (let s = 1; s < t; s += 2.4) {
        _v.copy(from).addScaledVector(dir, s).sub(planet.group.position);
        const r = _v.length();
        if (r > planet.radius + planet.descriptor.relief * 2 + 40) break;
        _v.divideScalar(r);
        if (r < planet.radius + planet.sampler.height(_v.x, _v.y, _v.z)) { t = s; out = { t }; break; }
      }
    }
    return out;
  }

  _height(g, q) {
    g.ground.at(q.x, q.z, _s);
    return q.h + g.ground.radius - _s.length();
  }

  /** The player is hit. */
  hurt(amount, from = null, by = null) {
    const { game } = this;
    if (this.down > 0 || game.creative || game.mode !== 'onfoot' || game.onfoot.cinema) return;
    const { car } = game.onfoot.driving;
    if (car) { car.dent = Math.min(0.9, car.dent + amount * 0.0016); amount *= 0.35; }
    this.health -= amount;
    this.hurtFor = 0;
    this.by = by;
    game.events.emit('foot:hurt', { amount, from });
    game.audio?.playNoise?.({ duration: 0.16, gain: 0.3, filterFreq: 900, filterEnd: 160 });
    if (this.health > 0) return;
    this.health = 0;
    this.down = 2.6;
    if (car) game.onfoot.driving.leave();
    game.events.emit('foot:down', { by });
    game.audio?.playTone?.({ type: 'sine', freq: 220, freqEnd: 40, duration: 1.4, gain: 0.25 });
  }

  _wake() {
    this.health = 100;
    this.hurtFor = 99;
    this.charge = CELL;
    for (const g of this.gangs) g.calm();
    const { game } = this;
    const { onfoot, cities, cityJobs, story } = game;
    // The story knows where; in a city, a few streets on; else by the ship.
    if (!story?.step?.begun || !story.step.wake?.()) {
      if (cities.near?.city?.ready && cityJobs.site) {
        const { stand, x, z } = cityJobs._kerb(60, 160);
        story._place(Ground.ofCity(cities.near), stand.x, stand.z, x, z);
      } else onfoot._standByShip();
    }
    this.game.events.emit('foot:up', { by: this.by });
  }

  /** The player's arms and gun; runs last in the body's update. */
  dress(explorer) {
    const { person, body } = explorer;
    if (!this.gun || this.gun.parent !== person.root) {
      if (this.gun) dropBlaster(this.gun);
      this.gun = makeBlaster({ accent: 0x3a4048 });
      person.root.add(this.gun);
    }
    const look = _d.copy(this.aimAt ?? _v.set(0, 0, 1));
    if (this.out > 0.01) {
      person.root.updateMatrixWorld(true);
      _v.copy(person.bones.Bip01_R_UpperArm.getWorldPosition(_s));
      look.sub(_v).normalize().applyQuaternion(_q.copy(person.root.quaternion).invert());
      if (this.reload > 0) look.y -= 0.5 * Math.sin((1 - this.reload / RECHARGE) * Math.PI);
      look.normalize();
    } else look.set(0, 0, 1);
    aimPose(person, body, this.pose, this.gun, look, this.out, this.kick);
    this.gun.userData.coil.color.copy(MY_COLOR).multiplyScalar(0.25 + 1.1 * (this.charge / CELL) + this.kick);
  }

  // --- Bolts and sparks -----------------------------------------------------------

  /** World-space shot; `gang` null for the player's own. */
  _bolt(from, to, speed, color, gang = null, hit = null, damage = 0) {
    if (this.bolts.length >= BOLTS) this.bolts.shift();
    const centre = this.game.onfoot.planet.group.position;
    const pos = from.clone().sub(centre);
    const vel = _v.copy(to).sub(from);
    const d = vel.length();
    this.bolts.push({ pos, was: pos.clone(), vel: vel.clone().multiplyScalar(speed / Math.max(d, 1e-3)), left: gang ? 2.2 : d / speed, color, gang, hit, damage });
  }

  /** A foe fires. */
  enemyShot(gang, from, to, { speed = 62, damage = 7, color }) {
    this._bolt(from, to, speed, color, gang, null, damage);
    this._burst(from, 3, color, 1.2, 0.05);
    const far = from.distanceTo(this.game.engine.camera.position);
    const near = 1 / (1 + far / 14);
    this.game.audio?.playTone?.({ type: 'sawtooth', freq: 760, freqEnd: 120, duration: 0.15, gain: 0.13 * near });
    this.game.audio?.playNoise?.({ duration: 0.08, gain: 0.16 * near, filterFreq: 2600, filterEnd: 400 });
  }

  /** Sparks at a world-space point. */
  burst(world, n, color, force = 3, size = 0.07, along = null) {
    this._burst(world, n, color, force, size, along);
  }

  _burst(world, n, color, force, size, along = null) {
    const centre = this.game.onfoot.planet?.group.position;
    if (!centre) return;
    for (let i = 0; i < n; i++) {
      const p = this.sparks[this._spark = (this._spark + 1) % SPARKS];
      p.pos.copy(world).sub(centre);
      p.vel.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(force * 2);
      if (along) p.vel.addScaledVector(along, force * (0.5 + Math.random()));
      p.color.copy(color);
      p.size = size * (0.6 + Math.random() * 0.9);
      p.life = p.max = 0.16 + Math.random() * 0.34;
      p.fall = 9;
    }
  }

  update(dt) {
    const { game } = this;
    const { planet } = game.onfoot;
    const on = game.mode === 'onfoot' && planet;
    if (this.group.parent !== (on ? planet.group : null)) { this.group.removeFromParent(); if (on) planet.group.add(this.group); }
    for (const g of this.gangs) g.update(dt);
    if (!on) { this.health = 100; return; }
    this._noise = Math.max(0, (this._noise ?? 0) - dt * 0.4);
    this.hurtFor += dt;
    if (this.down > 0) { this.down -= dt; if (this.down <= 0.9 && !this._woke) { this._woke = true; this._wake(); } } else this._woke = false;
    if (this.hurtFor > REGEN_AFTER && this.health > 0) this.health = Math.min(100, this.health + dt * 16);
    const centre = planet.group.position;
    const a = game.onfoot.avatar;
    const { car } = game.onfoot.driving;
    const body = _up.copy(a.position).sub(centre).addScaledVector(a.up, 0.95).clone();
    const tall = car ? 0.3 : 0.75;
    const wide = car ? 1.5 : 0.42;
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      b.was.copy(b.pos);
      b.left -= dt;
      b.pos.addScaledVector(b.vel, dt);
      let end = b.left <= 0;
      if (b.gang) {
        // Close enough to the line from knees to head?
        const seg = _v.copy(b.pos).sub(b.was);
        const t = THREE.MathUtils.clamp(_w.copy(body).sub(b.was).dot(seg) / Math.max(seg.lengthSq(), 1e-6), 0, 1);
        const near = _w.copy(b.was).addScaledVector(seg, t).sub(body);
        const along = THREE.MathUtils.clamp(near.dot(a.up), -tall, tall);
        near.addScaledVector(a.up, -along);
        if (near.length() < wide) {
          this.hurt(b.damage, b.was.clone().add(centre), b.gang);
          b.pos.copy(b.was).addScaledVector(seg, t);
          end = true;
        } else if (!end) {
          const q = b.gang.ground.locate(b.pos, _p);
          const h = this._height(b.gang, q);
          if (h < 0 || b.gang.ground.pushOut(q.x, q.z, 0.03, b.gang.ground.site ? q.h : h)) end = true;
        }
        if (end && b.left > 0) this._burst(_v.copy(b.pos).add(centre), 7, b.color, 2.6, 0.07);
      } else if (end && b.hit) {
        const at = _v.copy(b.pos).addScaledVector(b.vel, b.left).add(centre);
        this._burst(at, b.hit.member ? 12 : 9, b.hit.member ? HIT : b.color, 3, 0.075);
      }
      if (end) this.bolts.splice(i, 1);
    }
    this.boltMesh.count = this.bolts.length;
    this.bolts.forEach((b, i) => {
      _s.copy(b.vel).normalize();
      _q.setFromUnitVectors(Z, _s);
      _m.compose(b.pos, _q, _v.set(0.02, 0.02, b.gang ? 1.5 : 2.6));
      this.boltMesh.setMatrixAt(i, _m);
      this.boltMesh.setColorAt(i, b.color);
    });
    this.boltMesh.instanceMatrix.needsUpdate = true;
    this.boltMesh.instanceColor.needsUpdate = true;

    let n = 0;
    const face = game.engine.camera.quaternion;
    for (const p of this.sparks) {
      if (p.life <= 0) continue;
      p.life -= dt;
      p.vel.multiplyScalar(Math.exp(-dt * 2.5)).addScaledVector(a.up, -p.fall * dt);
      p.pos.addScaledVector(p.vel, dt);
      const k = Math.max(0, p.life / p.max);
      _m.compose(p.pos, face, _v.setScalar(p.size * (0.5 + k)));
      this.sparkMesh.setMatrixAt(n, _m);
      this.sparkMesh.setColorAt(n++, _c.copy(p.color).multiplyScalar(k * 1.4));
    }
    this.sparkMesh.count = n;
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    this.sparkMesh.instanceColor.needsUpdate = true;
  }
}
const _c = new THREE.Color();
const HIT = new THREE.Color(3.4, 1.5, 0.35);

function glowDot() {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d');
  const f = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  f.addColorStop(0, '#fff');
  f.addColorStop(0.3, 'rgba(255,255,255,0.75)');
  f.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = f;
  g.fillRect(0, 0, 32, 32);
  return new THREE.CanvasTexture(c);
}
