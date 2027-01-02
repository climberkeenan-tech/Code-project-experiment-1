import * as THREE from 'three';
import { peopleClips, spawnModel } from '../life/LifeAssets.js';
import { PersonMotion } from '../life/PersonMotion.js';
import { turnHead } from '../life/turnHead.js';

/** Someone from the story, standing somewhere: waits, talks, walks off. */

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const _up = new THREE.Vector3();
const _f = new THREE.Vector3();
const _l = new THREE.Vector3();
const _v = new THREE.Vector3();
const _m = new THREE.Matrix4();

export class Actor {
  /**
   * @param {import('../core/Game.js').Game} game
   * @param {{ name: string, model: string, female?: boolean }} cast
   * @param {import('../onfoot/Ground.js').Ground} ground
   */
  constructor(game, cast, ground, x, z, yaw) {
    Object.assign(this, { game, cast, ground, x, z, yaw, home: yaw });
    this.at = ground.at(x, z, new THREE.Vector3());
    /** 'talk' | 'listen' | 'crouch' | 'wave' | null */
    this.pose = null;
    this.body = null;
    this.v = 0;
    this.look = 0;
    this.leaving = 0;
    this.gone = false;
  }

  /** World-space point h metres above their feet. */
  point(h, out) {
    return out.copy(this.at).addScaledVector(_up.copy(this.at).normalize(), h).add(this.ground.planet.group.position);
  }

  /** Done here: walk away, and out of the story once nobody is looking. */
  leave() { if (!this.leaving) { this.leaving = 0.01; this.pose = null; } }

  update(dt) {
    const { game, ground } = this;
    const { planet } = ground;
    const a = game.onfoot.avatar;
    const here = game.mode === 'onfoot' && game.onfoot.planet === planet;
    if (!here) { if (this.leaving) this.gone = true; if (this.body) this.body.root.visible = false; return; }
    if (!this.body) {
      const body = peopleClips() && spawnModel(this.cast.model);
      if (!body) return;
      this.body = body;
      this.motion = new PersonMotion(body, { female: this.cast.female });
      planet.group.add(body.root);
    }
    const me = ground.locate(_v.copy(a.position).sub(planet.group.position), this._me ??= {});
    const d = Math.hypot(me.x - this.x, me.z - this.z);
    this.body.root.visible = d < 260;
    if (!this.body.root.visible) { if (this.leaving) this.gone = true; return; }
    const toMe = Math.atan2(me.x - this.x, me.z - this.z);
    let want = 0;
    let face = d < 7 ? toMe : this.home;
    if (this.leaving) {
      this.leaving += dt;
      face = this.go ??= toMe + Math.PI;
      want = this.leaving > 0.8 ? 1.45 : 0;
      if (this.leaving > 30 || (this.leaving > 8 && d > 38)) this.gone = true;
    }
    this.yaw += THREE.MathUtils.clamp(wrap(face - this.yaw) * (1 - Math.exp(-dt * 5)), -3.4 * dt, 3.4 * dt);
    this.v += (want - this.v) * (1 - Math.exp(-dt * 5));
    if (this.v > 0.02) {
      this.x += Math.sin(this.yaw) * this.v * dt;
      this.z += Math.cos(this.yaw) * this.v * dt;
      const push = ground.pushOut(this.x, this.z, 0.4, 0.5);
      if (push) { this.x += push.x; this.z += push.z; this.go += dt * 1.6; }
      ground.at(this.x, this.z, this.at);
    }
    // Nobody stands inside anybody.
    if (!game.onfoot.driving.car && d < 0.62 && d > 1e-3) a.position.addScaledVector(ground.x, ((me.x - this.x) / d) * (0.62 - d)).addScaledVector(ground.z, ((me.z - this.z) / d) * (0.62 - d));

    const { root } = this.body;
    _up.copy(this.at).normalize();
    ground.heading(this.yaw, _up, _f);
    _m.makeBasis(_l.crossVectors(_up, _f), _up, _f);
    root.quaternion.setFromRotationMatrix(_m);
    root.position.copy(this.at);
    const clip = { talk: this.cast.female ? 'f_talk' : 'talk', listen: 'listen', crouch: 'crouch', wave: 'wave' }[this.pose] ?? null;
    this.motion.pose(this.leaving ? null : clip);
    this.motion.update(dt, this.v);
    const turn = d < 12 && !this.leaving ? THREE.MathUtils.clamp(wrap(toMe - this.yaw), -1, 1) : 0;
    this.look += (turn - this.look) * (1 - Math.exp(-dt * 6));
    turnHead(this.body, _up, this.look);
  }

  dispose() {
    this.gone = true;
    if (!this.body) return;
    this.motion.dispose();
    this.body.root.removeFromParent();
    this.body.root.traverse((n) => n.skeleton?.dispose());
    this.body = null;
  }
}
