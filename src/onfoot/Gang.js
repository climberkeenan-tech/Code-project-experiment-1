import * as THREE from 'three';
import { BodyPose, newPose } from '../life/BodyPose.js';
import { peopleClips, preload, spawnModel } from '../life/LifeAssets.js';
import { PersonMotion } from '../life/PersonMotion.js';
import { fall } from '../life/motions.js';
import { wearSuit } from '../life/suitMaterial.js';
import { aimPose } from './aimPose.js';
import { dropBlaster, makeBlaster } from './blasterModel.js';

/**
 * A handful of armed people who belong together: raiders in a camp, Wardens
 * out of their cars. They keep watch until they see or hear the player, then
 * spread out, keep their distance, duck behind things and fire in turns.
 */

const LOOKS = {
  raider: { model: 'people/raider', paint: 0xb9a98e, accent: 0xb3392a, glow: new THREE.Color(3.2, 0.5, 0.2), bolt: new THREE.Color(3.4, 0.5, 0.16), gun: 0x5a2a20 },
  chief: { model: 'people/raider', paint: 0x35322f, accent: 0xd9a021, glow: new THREE.Color(3.4, 1.7, 0.2), bolt: new THREE.Color(3.4, 1.5, 0.16), gun: 0x6a5320 },
  warden: { model: 'people/enforcer', paint: 0xe8ecf0, accent: 0x1d3f8f, glow: new THREE.Color(0.4, 1.1, 3.4), bolt: new THREE.Color(0.5, 1.0, 3.4), gun: 0x28324a },
};
const WALK = 1.5;
const RUN = 4.6;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const rnd = (a, b) => a + Math.random() * (b - a);
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _up = new THREE.Vector3();
const _f = new THREE.Vector3();
const _l = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const X = new THREE.Vector3(1, 0, 0);

export class Gang {
  /**
   * @param {import('../core/Game.js').Game} game
   * @param {import('./Ground.js').Ground} ground
   * @param {{ kind?: 'raider'|'warden', people: Array<{ x: number, z: number, chief?: boolean, hp?: number }>, sight?: number, leash?: number, damage?: number, angry?: boolean }} o
   */
  constructor(game, ground, { kind = 'raider', people, sight = 36, leash = 75, damage = 6, angry = false }) {
    this.game = game;
    this.ground = ground;
    this.kind = kind;
    this.sight = sight;
    this.leash = leash;
    this.damage = damage;
    /** Seconds of being on the hunt left; 0 = at ease. */
    this.alert = angry ? 30 : 0;
    this.me = { x: 0, z: 0, h: 0 };
    this.seen = { x: 0, z: 0 };
    this.members = people.map((p) => ({
      gang: this, x: p.x, z: p.z, home: { x: p.x, z: p.z }, yaw: p.yaw ?? rnd(0, 6.28), v: 0, hp: p.hp ?? (p.chief ? 620 : 100), full: p.hp ?? (p.chief ? 620 : 100),
      chief: !!p.chief, big: p.chief ? 1.12 : 1, name: p.name ?? null, state: 'watch', rest: rnd(0, 4), side: Math.random() < 0.5 ? 1 : -1, shift: 0, range: rnd(9, 19), burst: 0, pause: rnd(0.4, 1.8), gapT: 0,
      aim: 0, kick: 0, flinch: 0, t: 0, fell: 0, body: null,
    }));
    preload('people/clips', LOOKS[kind].model);
    game.fight.gangs.add(this);
  }

  get left() { return this.members.filter((m) => m.hp > 0).length; }

  /** Feet of a member, world space. */
  world(m, out) { return out.copy(m.at).add(this.ground.planet.group.position); }

  chest(m, out) {
    this.world(m, out);
    return out.addScaledVector(_up.copy(m.at).normalize(), 1.25 * m.big);
  }

  /** A shot somewhere: whoever is close enough comes looking. */
  hear(world, reach) {
    const p = this.ground.locate(_v.copy(world).sub(this.ground.planet.group.position));
    if (this.members.some((m) => m.hp > 0 && Math.hypot(m.x - p.x, m.z - p.z) < reach)) this.rouse();
  }

  rouse() {
    if (this.alert <= 0) {
      this.game.events.emit('gang:alert', this);
      for (const m of this.members) m.pause = rnd(0.5, 1.9);
    }
    this.alert = 14;
    this.seen.x = this.me.x;
    this.seen.z = this.me.z;
  }

  /** Back to watching, as if nothing had happened. */
  calm() {
    this.alert = 0;
    for (const m of this.members) if (m.hp > 0) { m.hp = Math.max(m.hp, m.full * 0.7); m.state = 'watch'; }
  }

  hit(m, damage, { dir = null, head = false, mine = false } = {}) {
    if (m.hp <= 0) return;
    m.hp -= damage;
    m.flinch = 0.22;
    m.flash = 1;
    this.rouse();
    this.alert = 20;
    if (m.hp > 0) { this.game.events.emit('gang:hit', { m, head, mine }); return; }
    m.hp = 0;
    m.state = 'down';
    m.t = 0;
    const p = this.ground;
    m.push = dir ? { x: dir.dot(p.x) * 2.2, z: dir.dot(p.z) * 2.2 } : { x: 0, z: 0 };
    m.tip = dir && Math.sin(m.yaw) * m.push.x + Math.cos(m.yaw) * m.push.z > 0 ? 1 : -1;
    this.game.audio?.playNoise?.({ duration: 0.3, gain: 0.22, filterFreq: 700, filterEnd: 90 });
    this.game.events.emit('gang:down', { m, gang: this, head, mine, left: this.left });
    if (this.left === 0) this.game.events.emit('gang:cleared', this);
  }

  _raise(m) {
    const look = LOOKS[m.chief ? 'chief' : this.kind];
    const body = peopleClips() && spawnModel(look.model);
    if (!body) return false;
    m.body = body;
    m.motion = new PersonMotion(body);
    m.pose = new BodyPose(body);
    m.scratch = newPose();
    m.suit = wearSuit(body.root, look);
    m.gun = makeBlaster({ accent: look.gun, glow: look.bolt });
    m.look = look;
    body.root.scale.setScalar(m.big);
    body.root.add(m.gun);
    this.ground.planet.group.add(body.root);
    return true;
  }

  update(dt) {
    const { game, ground } = this;
    const { onfoot } = game;
    const here = game.mode === 'onfoot' && onfoot.planet === ground.planet;
    const centre = ground.planet.group.position;
    const view = ground.locate(_v.copy(game.engine.camera.position).sub(centre), this._view ??= {});
    const away = Math.hypot(view.x, view.z);
    void away;
    if (here) {
      ground.locate(_v.copy(onfoot.avatar.position).sub(centre), this.me);
      ground.at(this.me.x, this.me.z, _v);
      this.me.h = ground.radius + this.me.h - _v.length();
    } else { this.me.x = this.me.z = 1e6; this.me.h = 0; this.alert = 0; }
    this.alert = Math.max(0, this.alert - dt);
    const { car } = onfoot.driving;
    const speed = here ? (car ? onfoot.driving.speed : onfoot.avatar.velocity.length()) : 0;
    this.firing = this.members.filter((m) => m.hp > 0 && m.burst > 0).length;
    for (const m of this.members) {
      m.at ??= ground.at(m.x, m.z, new THREE.Vector3());
      const far = Math.hypot(m.x - view.x, m.z - view.z);
      if (!m.body) { if (far > 260 || m.gone || !this._raise(m)) continue; }
      m.body.root.visible = far < 260 && !m.gone;
      if (!m.body.root.visible) continue;
      if (m.hp > 0) {
        if (car && here && speed > 5 && Math.hypot(m.x - this.me.x, m.z - this.me.z) < car.half + 0.4 && this.me.h < 2) {
          this.hit(m, m.chief ? 80 : 300, { dir: _w.copy(car.vel).normalize(), mine: true });
          car.vel.multiplyScalar(0.9);
        } else this._think(m, dt, speed);
      } else this._lie(m, dt);
      this._draw(m, dt, here);
    }
  }

  _think(m, dt, speed) {
    const { ground, me } = this;
    const dx = me.x - m.x;
    const dz = me.z - m.z;
    const d = Math.hypot(dx, dz);
    const toMe = Math.atan2(dx, dz);
    m.flinch = Math.max(0, m.flinch - dt);
    m.look2 = (m.look2 ?? Math.random() * 0.4) - dt;
    if (m.look2 <= 0) {
      m.look2 = 0.28 + Math.random() * 0.2;
      const ahead = Math.abs(wrap(toMe - m.yaw)) < 1.25;
      const reach = this.alert > 0 ? 95 : ahead ? this.sight : 9;
      m.sees = this.game.fight.down <= 0 && d < reach && me.h < 60 && ground.clear(m.x, m.z, 1.55, me.x, me.z, Math.max(0.9, me.h + 1.1));
      if (m.sees) {
        if (this.alert <= 0) this.rouse();
        this.alert = Math.max(this.alert, 9);
        this.seen.x = me.x;
        this.seen.z = me.z;
      }
    }
    let want = 0;
    let face = m.yaw;
    let go = m.yaw;
    let aim = 0;
    if (this.alert <= 0) {
      // On watch: stroll about near the post, stop, look around.
      m.burst = 0;
      if (m.rest > 0) { m.rest -= dt; if (m.rest <= 0) { const a = rnd(0, 6.28); const r = rnd(1, 6); m.to = { x: m.home.x + Math.sin(a) * r, z: m.home.z + Math.cos(a) * r }; } } else {
        const gx = (m.to ?? m.home).x - m.x;
        const gz = (m.to ?? m.home).z - m.z;
        if (Math.hypot(gx, gz) < 0.5 || (m.stuck ?? 0) > 1) { m.rest = rnd(3, 10); m.stuck = 0; } else { go = face = Math.atan2(gx, gz); want = WALK; }
      }
    } else {
      aim = 1;
      face = m.sees ? toMe : Math.atan2(this.seen.x - m.x, this.seen.z - m.z);
      const out = Math.hypot(m.x - m.home.x, m.z - m.home.z);
      m.shift -= dt;
      if (m.shift <= 0) { m.shift = rnd(1.1, 2.8); m.side = Math.random() < 0.5 ? -1 : 1; m.stand = Math.random() < 0.38; }
      if (!m.sees) {
        const gx = this.seen.x - m.x;
        const gz = this.seen.z - m.z;
        if (Math.hypot(gx, gz) > 3 && out < this.leash) { go = Math.atan2(gx, gz) + m.side * 0.35; want = RUN; }
      } else {
        // Hold the distance while stepping sideways.
        const off = d - m.range * (m.chief ? 0.8 : 1);
        const gx = Math.sin(toMe) * THREE.MathUtils.clamp(off / 5, -1, 1) + Math.cos(toMe) * m.side * 0.75;
        const gz = Math.cos(toMe) * THREE.MathUtils.clamp(off / 5, -1, 1) - Math.sin(toMe) * m.side * 0.75;
        go = Math.atan2(gx, gz);
        want = m.burst > 0 || (m.stand && Math.abs(off) < 5) ? 0 : Math.abs(off) > 9 ? RUN : 2.7;
        if (out > this.leash) { go = Math.atan2(m.home.x - m.x, m.home.z - m.z); want = RUN; }
      }
      this._fire(m, dt, d, speed);
    }
    if (m.flinch > 0) want *= 0.2;
    for (const q of this.members) {
      if (q === m || q.hp <= 0) continue;
      const qx = q.x - m.x;
      const qz = q.z - m.z;
      const g = Math.hypot(qx, qz);
      if (g < 1.5 && g > 1e-3) { m.x -= (qx / g) * (1.5 - g) * 2 * dt; m.z -= (qz / g) * (1.5 - g) * 2 * dt; }
    }
    m.v += (want - m.v) * (1 - Math.exp(-dt * 6));
    const ox = m.x;
    const oz = m.z;
    m.x += Math.sin(go) * m.v * dt;
    m.z += Math.cos(go) * m.v * dt;
    const push = ground.pushOut(m.x, m.z, 0.42, 0.6);
    if (push) { m.x += push.x; m.z += push.z; }
    m.going = Math.hypot(m.x - ox, m.z - oz) / Math.max(dt, 1e-3);
    if (want > 1 && m.going < want * 0.3) { m.stuck = (m.stuck ?? 0) + dt; if (m.stuck > 0.5) { m.side *= -1; m.shift = 1.4; } } else m.stuck = 0;
    m.go = go;
    const turn = wrap(face - m.yaw);
    m.yaw += THREE.MathUtils.clamp(turn * (1 - Math.exp(-dt * 9)), -6 * dt, 6 * dt);
    m.aim += (aim - m.aim) * (1 - Math.exp(-dt * 8));
  }

  /** Bursts in turn; the first shots of a fight go wide. */
  _fire(m, dt, d, speed) {
    m.kick = Math.max(0, m.kick - dt * 8);
    m.pause -= dt;
    if (m.burst > 0) {
      m.gapT -= dt;
      if (m.gapT > 0) return;
      m.burst--;
      m.gapT = m.chief ? 0.1 : 0.17;
      if (m.burst === 0) m.pause = m.chief ? rnd(0.8, 1.5) : rnd(1.3, 2.9);
      m.kick = 1;
      const from = m.body.root.visible ? m.gun.localToWorld(m.gun.userData.muzzle.clone()) : this.chest(m, new THREE.Vector3());
      const { avatar: a } = this.game.onfoot;
      const to = a.position.clone().addScaledVector(a.up, 1.05).addScaledVector(a.velocity, (d / 62) * rnd(0.1, 0.9));
      const off = d * (0.028 + Math.min(0.06, speed * 0.005)) * (m.chief ? 0.8 : 1) + 0.12;
      to.x += rnd(-off, off);
      to.y += rnd(-off, off);
      to.z += rnd(-off, off);
      this.game.fight.enemyShot(this, from, to, { damage: this.damage * (m.chief ? 1.35 : 1), color: m.look.bolt });
      return;
    }
    if (m.pause <= 0 && m.sees && m.aim > 0.8 && d < 60 && Math.abs(wrap(Math.atan2(this.me.x - m.x, this.me.z - m.z) - m.yaw)) < 0.5) {
      if (this.firing >= (this.game.engine.isMobile ? 2 : 3)) { m.pause = rnd(0.2, 0.6); return; }
      this.firing++;
      m.burst = m.chief ? 7 : Math.round(rnd(2, 4));
    }
  }

  /** Knocked down, then called home in a flash of light. */
  _lie(m, dt) {
    m.t += dt;
    m.fell = Math.min(1, m.t / 0.55);
    m.aim *= Math.exp(-dt * 9);
    const k = Math.exp(-m.t * 4);
    m.x += m.push.x * k * dt * 3;
    m.z += m.push.z * k * dt * 3;
    if (m.t > 4.2 && !m.leaving) {
      m.leaving = true;
      const at = this.world(m, _w);
      this.game.fight.burst(at, 26, m.look.glow, 2.4, 0.12, _up.copy(m.at).normalize());
    }
    if (m.t > 4.55) { m.gone = true; m.body.root.visible = false; this._shed(m); }
  }

  _draw(m, dt, here) {
    if (!m.body) return;
    const { ground } = this;
    const { root } = m.body;
    ground.at(m.x, m.z, m.at);
    _up.copy(m.at).normalize();
    ground.heading(m.yaw, _up, _f);
    _l.crossVectors(_up, _f);
    _m.makeBasis(_l, _up, _f);
    root.quaternion.setFromRotationMatrix(_m);
    root.position.copy(m.at);
    const e = m.fell;
    if (e > 0) {
      const tip = e * e * (3 - 2 * e);
      root.quaternion.multiply(_q.setFromAxisAngle(X, m.tip * tip * 1.5));
      root.position.addScaledVector(_up, 0.13 * tip);
    }
    // Forward or backward steps, whichever way the feet go.
    const along = m.hp > 0 ? Math.sign(Math.cos(wrap(m.go - m.yaw)) + 0.15) : 1;
    m.motion.pose(null);
    m.motion.update(dt, m.hp > 0 ? m.v * along : 0, 0);
    if (m.fell > 0.02) m.pose.apply(m.fell * 0.75, fall(m.scratch, m.t * (1 - m.fell * 0.97)));
    if (here && m.aim > 0.01) {
      const { avatar: a } = this.game.onfoot;
      _v.copy(a.position).addScaledVector(a.up, 1.1).sub(ground.planet.group.position).sub(m.at).addScaledVector(_up, -1.35).normalize();
      _v.applyQuaternion(_q.copy(root.quaternion).invert());
      _v.z = Math.max(_v.z, 0.25);
      aimPose(m.body, m.pose, m.scratch, m.gun, _v.normalize(), m.aim, m.kick);
    } else m.gun.visible = false;
    m.flash = Math.max(0, (m.flash ?? 0) - dt * 7);
    if (m.suit) m.suit.uFlash.value.copy(m.look.glow).multiplyScalar(m.leaving ? 1.6 : m.flash * 0.35);
  }

  _shed(m) {
    if (!m.body) return;
    m.motion.dispose();
    dropBlaster(m.gun);
    m.body.root.removeFromParent();
    m.body.root.traverse((n) => { n.skeleton?.dispose(); if (n.isMesh && n.material !== undefined) n.material.dispose(); });
    m.body = null;
  }

  dispose() {
    for (const m of this.members) this._shed(m);
    this.game.fight.gangs.delete(this);
  }
}
