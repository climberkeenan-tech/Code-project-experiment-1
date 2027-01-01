import * as THREE from 'three';
import { damp } from '../core/math/noise.js';

/**
 * Flying for friendly ships in a fight: run in, shoot, sweep past, turn back.
 * (They steer by velocity, unlike hostiles, which fly with the player's own
 * flight model; see EnemyShip.)
 */

const _dir = new THREE.Vector3();
const _up = new THREE.Vector3();
const _side = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const ORIGIN = new THREE.Vector3();

/** Where to fly next in a fight with `target`, written into `out`. */
export function passGoal(ship, target, dt, out) {
  const pass = (ship._pass ??= { away: false, time: 0, dir: new THREE.Vector3() });
  pass.time -= dt;
  const range = ship.position.distanceTo(target.position);
  const close = ship.radius + target.radius + 70;
  if (!pass.away && range < close) {
    // Over, under or beside it, and out the other side.
    pass.away = true;
    pass.time = 2.4 + Math.random() * 1.6;
    pass.dir.copy(ship.velocity).normalize();
    _side.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).cross(pass.dir);
    if (_side.lengthSq() > 1e-4) pass.dir.addScaledVector(_side.normalize(), 0.8).normalize();
  } else if (pass.away && (pass.time <= 0 || range > close + 480)) pass.away = false;
  return pass.away
    ? out.copy(ship.position).addScaledVector(pass.dir, 400)
    : out.copy(target.position).addScaledVector(target.velocity, 0.4);
}

/** Is the nose close enough to `target` for the guns to bear? */
export function canShoot(ship, target) {
  _dir.set(0, 0, -1).applyQuaternion(ship.quaternion);
  return _dir.dot(_up.copy(target.position).sub(ship.position).normalize()) > 0.86;
}

/** Turn towards `direction`, leaning into the turn like an aircraft. */
export function faceAlong(ship, direction, rate, dt) {
  _dir.copy(direction).normalize();
  _side.set(1, 0, 0).applyQuaternion(ship.quaternion);
  const turn = THREE.MathUtils.clamp(_side.dot(_dir) * 1.6, -1, 1);
  _up.set(0, 1, 0).addScaledVector(_side, turn);
  _m.lookAt(ORIGIN, _dir, _up);
  ship.quaternion.slerp(_q.setFromRotationMatrix(_m), damp(rate, dt));
}
