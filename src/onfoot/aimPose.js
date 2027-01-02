import * as THREE from 'three';

/** Holding a carbine at the shoulder, pointing along a body-space direction. */
const R_POLE = new THREE.Vector3(-0.75, -1, -0.15);
const L_POLE = new THREE.Vector3(0.6, -1, 0.05);
const _grip = new THREE.Vector3();
const _fore = new THREE.Vector3();
const _side = new THREE.Vector3();
const _up = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _h = new THREE.Vector3();

/**
 * @param {{ root: THREE.Object3D, bones: Record<string, THREE.Object3D> }} person
 * @param {import('../life/BodyPose.js').BodyPose} body
 * @param {ReturnType<typeof import('../life/BodyPose.js').newPose>} pose scratch
 * @param {THREE.Object3D} gun a child of the person's root
 * @param {THREE.Vector3} dir body-space direction to point along
 * @param {number} w 0 lowered … 1 aiming
 * @param {number} kick 0..1 recoil
 */
export function aimPose(person, body, pose, gun, dir, w, kick = 0) {
  gun.visible = w > 0.15;
  if (w < 0.01) return;
  const { root, bones } = person;
  root.updateMatrixWorld(true);
  const shoulder = root.worldToLocal(bones.Bip01_R_UpperArm.getWorldPosition(_h));
  _side.set(0, 1, 0).cross(dir).normalize(); // to the person's left
  _up.crossVectors(dir, _side);
  _grip.copy(shoulder).addScaledVector(_side, 0.1).addScaledVector(_up, -0.06).addScaledVector(dir, 0.3 - kick * 0.05);
  _fore.copy(_grip).addScaledVector(dir, 0.26).addScaledVector(_up, 0.02);
  body.reach('arms', 1, _grip, R_POLE, pose.arms[1]);
  body.reach('arms', 0, _fore, L_POLE, pose.arms[0]);
  pose.arms[0].end = pose.arms[1].end = 0;
  body.apply(w, pose, { torso: false, legs: false });
  // The gun goes where the hand ended up.
  root.worldToLocal(bones.Bip01_R_Hand.getWorldPosition(gun.position));
  gun.position.lerp(_grip, w * 0.8).addScaledVector(dir, 0.07).addScaledVector(_up, 0.02);
  _m.makeBasis(_side, _up, dir);
  gun.quaternion.setFromRotationMatrix(_m);
  gun.scale.setScalar(0.4 + 0.6 * Math.min(1, w * 1.5));
}
