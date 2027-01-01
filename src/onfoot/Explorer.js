import * as THREE from 'three';
import { preload, spawnModel, peopleClips } from '../life/LifeAssets.js';
import { PersonMotion } from '../life/PersonMotion.js';
import { BodyPose, newPose } from '../life/BodyPose.js';
import { breaststroke, crawl, crawlRoll, fall, hover, tread } from '../life/motions.js';
import { wearSuit } from '../life/suitMaterial.js';
import { turnHead } from '../life/turnHead.js';
import { getGlowTexture, getPlumeTexture } from '../fx/textures.js';

/**
 * The player's body on foot: a space-suited explorer that walks, runs, leaps,
 * swims, flies its jetpack and crouches to mine. The controller owns where it
 * is; this class makes it look alive getting there.
 */

const _up = new THREE.Vector3();
const _right = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _tilt = new THREE.Quaternion();
const _axis = new THREE.Vector3();
const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const HIPS = 0.95; // height the body tips about in the water

/** Two jets of flame under the pack's nozzles; lengths in the model's centimetres. */
class JetFlames {
  constructor(person) {
    const spine = person.bones.Bip01_Spine2;
    this.group = new THREE.Group();
    // Body space at the spine, whatever way the bone's own axes run.
    person.root.updateMatrixWorld(true);
    this.group.applyMatrix4(spine.matrixWorld.clone().invert().multiply(person.model.matrixWorld));
    spine.add(this.group);
    const geometry = new THREE.PlaneGeometry(1, 1).translate(0, -0.5, 0);
    const uv = geometry.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i), uv.getY(i));
    const flame = (color) => new THREE.MeshBasicMaterial({
      map: getPlumeTexture(128), color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, side: THREE.DoubleSide,
    });
    const hot = flame(new THREE.Color(1.4, 2.6, 4.2));
    const soft = flame(new THREE.Color(0.9, 0.62, 0.34));
    this.flames = [];
    for (const side of [-1, 1]) {
      const jet = new THREE.Group();
      jet.position.set(side * 16, 109, -21);
      for (const [material, wide, long] of [[soft, 15, 105], [hot, 8, 62]]) {
        for (const turn of [0, Math.PI / 2]) {
          const plane = new THREE.Mesh(geometry, material);
          plane.rotation.y = turn;
          plane.scale.set(wide, long, 1);
          plane.frustumCulled = false;
          jet.add(plane);
        }
      }
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({
        map: getGlowTexture(128, 2.4), color: new THREE.Color(0.6, 1.2, 2.2), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
      }));
      glow.scale.setScalar(34);
      jet.add(glow);
      this.group.add(jet);
      this.flames.push(jet);
    }
    this.group.visible = false;
  }

  /** @param {number} power 0..1 */
  update(power, time) {
    this.group.visible = power > 0.02;
    this.flames.forEach((jet, i) => {
      const flicker = 0.86 + 0.14 * Math.sin(time * 61 + i * 2) * Math.sin(time * 37 + i);
      jet.scale.set(0.6 + power * 0.4, power * flicker, 0.6 + power * 0.4);
    });
  }
}

export class Explorer {
  /** @param {THREE.Scene} scene */
  constructor(scene) {
    this.scene = scene;
    this.person = null;
    /** Direction the body faces, tangent to the ground. */
    this.facing = new THREE.Vector3(0, 0, 1);
    this._lean = 0;
    this._roll = 0;
    this._air = 0;
    this._swim = 0;
    this._dive = 0;
    this._prone = 0;
    this._tip = 0;
    this._jet = 0;
    this._stroke = 0;
    this._look = 0;
    this._crouch = 0;
    this._time = 0;
    this._pose = newPose();
    /** Colours chosen for the suit. */
    this.look = { paint: 0xffffff };
    preload('people/explorer', 'people/clips');
  }

  /** True on the frames a boot lands. */
  get stepped() {
    return !!this.motion?.stepped;
  }

  /** Crouch down to work on something for a moment. */
  reachDown() {
    this._crouch = 1.15;
  }

  _spawn() {
    if (!peopleClips()) return;
    const person = spawnModel('people/explorer');
    if (!person) return;
    this.person = person;
    this.body = new BodyPose(person);
    this.flames = new JetFlames(person);
    this.motion = new PersonMotion(person);
    this.suit = wearSuit(person.root, this.look);
    this.scene.add(person.root);
  }

  /**
   * @param {number} dt
   * @param {object} s
   * @param {THREE.Vector3} s.position feet, world space
   * @param {THREE.Vector3} s.up
   * @param {THREE.Vector3} s.velocity
   * @param {THREE.Vector3} s.look where the camera points, tangent
   * @param {boolean} s.grounded
   * @param {boolean} s.swimming
   * @param {boolean} [s.under] the whole body is under water
   * @param {number} [s.jet] 0..1 how hard the jetpack burns
   * @param {boolean} [s.faceLook] face where the camera looks, not where we go
   * @param {(explorer: Explorer) => void} [s.pose] adds to the pose last
   * @param {boolean} s.visible false in first person
   */
  update(dt, s) {
    if (!this.person) this._spawn();
    if (!this.person) return;
    this._time += dt;
    const { root } = this.person;
    root.visible = s.visible;
    const ease = (rate) => 1 - Math.exp(-dt * rate);
    _up.copy(s.up);
    const climb = s.velocity.dot(_up);
    const flat = _axis.copy(s.velocity).addScaledVector(_up, -climb).length();
    const speed = s.velocity.length();

    // Turn towards where we're going, at a human rate.
    this.facing.addScaledVector(_up, -this.facing.dot(_up)).normalize();
    let turn = 0;
    if (s.faceLook) _axis.copy(s.look).addScaledVector(_up, -s.look.dot(_up)).normalize();
    else if (flat > 0.3) _axis.divideScalar(flat);
    if (s.faceLook || flat > 0.3) {
      turn = Math.atan2(_right.crossVectors(this.facing, _axis).dot(_up), this.facing.dot(_axis));
      this.facing.applyAxisAngle(_up, turn * ease(s.faceLook ? 16 : s.swimming ? 4 : 10));
    }

    const jet = s.jet ?? 0;
    this._air += ((s.grounded || s.swimming ? 0 : 1) - this._air) * ease(9);
    this._aloft = s.grounded || s.swimming ? 0 : (this._aloft ?? 0) + dt;
    this._swim += ((s.swimming ? 1 : 0) - this._swim) * ease(5);
    this._dive += ((s.swimming && s.under ? 1 : 0) - this._dive) * ease(4);
    this._jet += (jet - this._jet) * ease(jet > this._jet ? 14 : 7);
    this._crouch = Math.max(0, this._crouch - dt);
    this.motion.pose(this._crouch > 0.3 && !s.swimming ? 'crouch' : null);
    // Running sideways or backwards while facing ahead.
    const along = s.faceLook && flat > 0.3 ? Math.sign(s.velocity.dot(this.facing) + 0.2) : 1;
    this.motion.update(dt, s.swimming ? 0 : flat * along, this._air);

    // Lean into acceleration and into corners.
    const gaining = (flat - (this._speed ?? flat)) / Math.max(dt, 1e-3);
    this._speed = flat;
    const onFeet = 1 - this._swim;
    this._lean += ((THREE.MathUtils.clamp(gaining * 0.014, -0.16, 0.16) + flat * (0.006 + this._jet * 0.022)) * onFeet - this._lean) * ease(6);
    this._roll += (THREE.MathUtils.clamp(-turn * flat * 0.035, -0.2, 0.2) * onFeet - this._roll) * ease(6);

    // In the water the body stretches out along the way it swims.
    const going = THREE.MathUtils.smoothstep(speed, 0.5, 1.8);
    this._prone += ((s.swimming ? going : 0) - this._prone) * ease(3.5);
    let tip = 0.12;
    if (s.swimming) {
      const along3 = speed > 0.3 ? Math.asin(THREE.MathUtils.clamp(climb / speed, -1, 1)) : 0;
      tip = THREE.MathUtils.lerp(0.14, Math.PI / 2 - (s.under ? along3 : 0.14), going);
    }
    this._tip += ((s.swimming ? tip : 0) - this._tip) * ease(4);
    this._stroke += dt * (s.swimming ? THREE.MathUtils.lerp(0.55, 0.34 + speed * 0.085, going) : 0.4);

    _right.crossVectors(_up, this.facing).normalize();
    _m.makeBasis(_right, _up, this.facing);
    const roll = this._prone * (1 - this._dive) * crawlRoll(this._stroke);
    root.quaternion.setFromRotationMatrix(_m)
      .multiply(_tilt.setFromAxisAngle(X, this._lean + this._tip))
      .multiply(_tilt.setFromAxisAngle(Y, roll))
      .multiply(_tilt.setFromAxisAngle(Z, this._roll));
    root.position.copy(s.position);
    if (this._tip > 0.01) {
      // Tip about the hips, which ride near the surface when swimming flat.
      _axis.copy(Y).applyQuaternion(root.quaternion);
      root.position.addScaledVector(_up, HIPS + this._prone * (1 - this._dive) * 0.32).addScaledVector(_axis, -HIPS);
    }

    const p = this._pose;
    const { body } = this;
    if (this._swim > 0.01) {
      body.apply(this._swim * (1 - this._prone * 0.999), tread(p, this._stroke));
      body.apply(this._swim * this._prone * (1 - this._dive), crawl(p, this._stroke));
      body.apply(this._swim * this._prone * this._dive, breaststroke(p, this._stroke * 0.9));
    }
    if (this._jet > 0.02) body.apply(Math.min(1, this._jet * 1.4) * onFeet, hover(p, this._time, Math.min(1, flat / 14)));
    const falling = THREE.MathUtils.smoothstep(-(s.fall ?? 0), 7, 13) * (1 - Math.min(1, this._jet * 1.5)) * onFeet;
    if (falling > 0.01) body.apply(falling, fall(p, this._time));
    this.flames.update(this._jet, this._time);

    // The head follows the camera as far as a neck allows.
    _axis.copy(s.look).addScaledVector(_up, -s.look.dot(_up)).normalize();
    let yaw = Math.atan2(_right.crossVectors(this.facing, _axis).dot(_up), this.facing.dot(_axis));
    if (Math.abs(yaw) > 2.2) yaw = 0;
    this._look += (THREE.MathUtils.clamp(yaw, -1.0, 1.0) * onFeet - this._look) * ease(7);
    turnHead(this.person, _up, this._look);
    s.pose?.(this);
  }

  hide() {
    if (this.person) this.person.root.visible = false;
  }
}
