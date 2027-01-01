import * as THREE from 'three';

const _up = new THREE.Vector3();
const _parent = new THREE.Quaternion();
const _q = new THREE.Quaternion();
const SHARES = [['Bip01_Spine2', 0.2], ['Bip01_Neck', 0.35], ['Bip01_Head', 0.45]];

/**
 * Turn a person's head (and a little of the shoulders) after their clip has
 * been applied.
 * @param {{ root: THREE.Object3D, bones: Record<string, THREE.Object3D> }} person
 * @param {THREE.Vector3} up world-space up
 * @param {number} yaw radians away from straight ahead
 */
export function turnHead({ root, bones }, up, yaw) {
  root.updateWorldMatrix(true, true);
  for (const [name, share] of SHARES) {
    const bone = bones[name];
    bone.parent.getWorldQuaternion(_parent);
    _up.copy(up).applyQuaternion(_parent.invert());
    bone.quaternion.premultiply(_q.setFromAxisAngle(_up, yaw * share));
    bone.updateMatrixWorld(true);
  }
}
