import * as THREE from 'three';
import { preload, spawnModel, peopleClips } from '../life/LifeAssets.js';
import { PersonMotion } from '../life/PersonMotion.js';

/**
 * The player's body on foot: a suited explorer that walks, runs, leaps, swims
 * and crouches to mine. The controller owns where it is; this class makes it
 * look alive getting there.
 */

const _up = new THREE.Vector3();
const _right = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _tilt = new THREE.Quaternion();
const _parent = new THREE.Quaternion();
const _axis = new THREE.Vector3();
const X = new THREE.Vector3(1, 0, 0);
const Z = new THREE.Vector3(0, 0, 1);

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
    this._look = 0;
    this._crouch = 0;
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
    this.motion = new PersonMotion(person);
    person.root.traverse((node) => {
      if (!node.isMesh) return;
      const m = node.material;
      if (/opacity/.test(m.name)) {
        // The visor: gold-tinted mirror, which also hides the bare face.
        node.material = new THREE.MeshStandardMaterial({ color: 0x8a5a1c, metalness: 1, roughness: 0.12, envMapIntensity: 1.6 });
      } else if (/helmet|flash/.test(m.name)) {
        m.roughness = 0.35;
      }
    });
    this.scene.add(person.root);
  }

  /**
   * @param {number} dt
   * @param {object} s
   * @param {THREE.Vector3} s.position feet, world space
   * @param {THREE.Vector3} s.up
   * @param {THREE.Vector3} s.velocity along the ground
   * @param {THREE.Vector3} s.look where the camera points, tangent
   * @param {boolean} s.grounded
   * @param {boolean} s.swimming
   * @param {boolean} s.visible false in first person
   */
  update(dt, s) {
    if (!this.person) this._spawn();
    if (!this.person) return;
    const { root, bones } = this.person;
    root.visible = s.visible;
    const ease = (rate) => 1 - Math.exp(-dt * rate);
    const speed = s.velocity.length();

    // Turn towards where we're going, at a human rate.
    _up.copy(s.up);
    this.facing.addScaledVector(_up, -this.facing.dot(_up)).normalize();
    let turn = 0;
    if (speed > 0.3) {
      _axis.copy(s.velocity).divideScalar(speed);
      turn = Math.atan2(_right.crossVectors(this.facing, _axis).dot(_up), this.facing.dot(_axis));
      this.facing.applyAxisAngle(_up, turn * ease(10));
    }

    this._air += ((s.grounded || s.swimming ? 0 : 1) - this._air) * ease(9);
    this._swim += ((s.swimming ? 1 : 0) - this._swim) * ease(4);
    this._crouch = Math.max(0, this._crouch - dt);
    this.motion.pose(this._crouch > 0.3 && !s.swimming ? 'crouch' : null);
    this.motion.update(dt, s.swimming ? 1.6 + speed * 0.5 : speed, this._air);

    // Lean into acceleration and into corners; lie flat in the water.
    const gaining = (speed - (this._speed ?? speed)) / Math.max(dt, 1e-3);
    this._speed = speed;
    this._lean += (THREE.MathUtils.clamp(gaining * 0.014, -0.16, 0.16) + speed * 0.006 - this._lean) * ease(6);
    this._roll += (THREE.MathUtils.clamp(-turn * speed * 0.035, -0.2, 0.2) - this._roll) * ease(6);
    _right.crossVectors(_up, this.facing).normalize();
    _m.makeBasis(_right, _up, this.facing);
    root.quaternion.setFromRotationMatrix(_m)
      .multiply(_tilt.setFromAxisAngle(X, this._lean + this._swim * 1.25))
      .multiply(_tilt.setFromAxisAngle(Z, this._roll));
    root.position.copy(s.position).addScaledVector(_up, this._swim * 0.35);

    // The head follows the camera as far as a neck allows.
    _axis.copy(s.look).addScaledVector(_up, -s.look.dot(_up)).normalize();
    let yaw = Math.atan2(_right.crossVectors(this.facing, _axis).dot(_up), this.facing.dot(_axis));
    if (Math.abs(yaw) > 2.2) yaw = 0;
    this._look += (THREE.MathUtils.clamp(yaw, -1.0, 1.0) * (1 - this._swim) - this._look) * ease(7);
    root.updateMatrixWorld(true);
    for (const [name, share] of [['Bip01_Spine2', 0.2], ['Bip01_Neck', 0.35], ['Bip01_Head', 0.45]]) {
      const bone = bones[name];
      bone.parent.getWorldQuaternion(_parent);
      _axis.copy(_up).applyQuaternion(_q.copy(_parent).invert());
      bone.quaternion.premultiply(_q.setFromAxisAngle(_axis, this._look * share));
      bone.updateMatrixWorld(true);
    }
  }

  hide() {
    if (this.person) this.person.root.visible = false;
  }
}
