import * as THREE from 'three';
import { EngineGlow } from '../../fx/EngineGlow.js';

/**
 * The ship on a town's landing pad. It waits, lifts off, leaves over the
 * rooftops, and some time later a run brings it back. It keeps away while
 * the player's own ship is standing on the pad.
 */

const HOVER = 24; // metres over the pad before it turns to forward flight
const AWAY = 1150;
const LEGS = { up: 7, out: 9, in: 10, down: 9 }; // seconds
const smooth = (t) => t * t * (3 - 2 * t);
const between = (a, b) => a + Math.random() * (b - a);
const _v = new THREE.Vector3();

export class Shuttle {
  /**
   * @param {import('../../core/Game.js').Game} game
   * @param {THREE.Group} group the parked ship, in town space
   * @param {object} rig what createPlayerShip returned
   * @param {{dead?: boolean}} solid its collider
   */
  constructor(game, group, rig, solid) {
    this.game = game;
    this.group = group;
    this.solid = solid;
    this.home = group.position.clone();
    this.yaw = group.rotation.y;
    group.rotation.order = 'YXZ';
    this.glow = new EngineGlow(group, rig.engines, rig.glowColor, rig.engineScale ?? 1);
    this.state = 'parked';
    this.wait = between(20, 60);
    this.t = 0;
    this._power = 0;
  }

  update(dt, elapsed) {
    const { group } = this;
    this.t += dt;
    let power = 0;
    if (this.state === 'parked') {
      // Engines warm up for the last few seconds.
      power = THREE.MathUtils.clamp((this.t - this.wait + 5) / 5, 0, 1) * 0.35;
      if (this.t > this.wait) this._next('up');
    } else if (this.state === 'up' || this.state === 'down') {
      const k = Math.min(1, this.t / LEGS[this.state]);
      const h = smooth(this.state === 'up' ? k : 1 - k) * HOVER;
      const sway = Math.min(1, h / 4);
      group.position.copy(this.home);
      group.position.y += h;
      group.rotation.set(0.03 * Math.sin(elapsed * 0.9) * sway, this.yaw, 0.035 * Math.sin(elapsed * 1.3) * sway);
      power = 0.5;
      if (k === 1) this._next(this.state === 'up' ? 'out' : 'parked');
    } else if (this.state === 'out' || this.state === 'in') {
      const k = Math.min(1, this.t / LEGS[this.state]);
      const s = (this.state === 'out' ? k * k : (1 - k) ** 2) * AWAY * (this.state === 'out' ? 1 : -1);
      group.position.set(this.home.x - Math.sin(this.yaw) * s, this.home.y + HOVER + Math.abs(s) * 0.2, this.home.z - Math.cos(this.yaw) * s);
      const nose = Math.sin(Math.min(1, k * 1.15) * Math.PI) * (this.state === 'out' ? 0.26 : 0.16);
      group.rotation.set(nose, this.yaw, 0);
      power = this.state === 'out' ? 1 : 0.45;
      if (k === 1) this._next(this.state === 'out' ? 'away' : 'down');
    } else if (this.t > this.wait && !this._taken()) {
      this.yaw = between(0, Math.PI * 2);
      this._next('in');
    }
    this._power += (power - this._power) * Math.min(1, dt * 2.5);
    this.glow.update(this._power - 0.26, this.state === 'out' ? 0.35 : 0, elapsed);
    this._sound();
  }

  _next(state) {
    this.state = state;
    this.t = 0;
    this.solid.dead = state !== 'parked';
    this.group.visible = state !== 'away';
    if (state === 'parked') {
      this.group.position.copy(this.home);
      this.group.rotation.set(0, this.yaw, 0);
      this.wait = between(50, 110);
    } else if (state === 'away') this.wait = between(25, 60);
  }

  /** Is the player's ship standing on this pad? */
  _taken() {
    const { player } = this.game;
    return !!player && this.group.parent.localToWorld(_v.copy(this.home)).distanceTo(player.position) < player.radius + 16;
  }

  _sound() {
    const { audio, engine } = this.game;
    if (!this.loop) {
      if (this._power < 0.05 || !audio?.ready) return;
      this.loop = audio.createLoop({ bus: 'engine', filterFreq: 300 });
      if (!this.loop) return;
    }
    const d = this.group.getWorldPosition(_v).distanceTo(engine.camera.position);
    const near = this.group.visible ? 1 / (1 + (d / 28) ** 2) : 0;
    this.loop.gain.gain.setTargetAtTime(Math.min(0.75, this._power * near * 1.5), audio.time, 0.12);
    this.loop.filter.frequency.setTargetAtTime(160 + 900 * this._power * Math.sqrt(near), audio.time, 0.12);
  }

  dispose() {
    this.loop?.stop();
  }
}
