import * as THREE from 'three';

/**
 * Poses a person's body directly, on top of whatever clip is playing: limbs
 * are aimed along directions in body space (x to the person's left, y up
 * through the head, z out of the chest), so swimming, flying, aiming and
 * driving need no recorded motion.
 */

const TORSO = ['Bip01_Pelvis', 'Bip01_Spine', 'Bip01_Spine1', 'Bip01_Spine2', 'Bip01_Neck', 'Bip01_Head'];
const LIMBS = ['L_Clavicle', 'L_UpperArm', 'L_Forearm', 'L_Hand', 'R_Clavicle', 'R_UpperArm', 'R_Forearm', 'R_Hand',
  'L_Thigh', 'L_Calf', 'L_Foot', 'R_Thigh', 'R_Calf', 'R_Foot'].map((n) => `Bip01_${n}`);
const _v = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _root = new THREE.Quaternion();
const X = new THREE.Vector3(1, 0, 0);

/** Rotation whose y runs along `dir` and whose z leans towards `pole`. */
function frame(dir, pole, out) {
  _b.crossVectors(dir, pole).normalize();
  _a.crossVectors(_b, dir);
  _m.makeBasis(_b, dir, _a);
  return out.setFromRotationMatrix(_m);
}

/** Which way an elbow or knee points, given both halves of the limb. */
function bendPole(upper, lower, fallback, out) {
  out.copy(lower).addScaledVector(upper, -lower.dot(upper)).multiplyScalar(-1);
  const bent = out.length();
  _v.copy(fallback).addScaledVector(upper, -fallback.dot(upper)).normalize();
  return out.addScaledVector(_v, 0.3 * (1 - Math.min(1, bent * 1.5)) + 0.02).normalize();
}

/** An empty set of directions for a pose to fill in. */
export function newPose() {
  const limb = () => ({ upper: new THREE.Vector3(), lower: new THREE.Vector3(), end: 0 });
  return { arms: [limb(), limb()], legs: [limb(), limb()], lean: 0, twist: 0, tilt: 0, nod: 0 };
}

export class BodyPose {
  /** @param {{ root: THREE.Object3D, model: THREE.Object3D, bones: Record<string, THREE.Object3D> }} person at rest */
  constructor(person) {
    this.person = person;
    const { root, bones } = person;
    root.updateMatrixWorld(true);
    _root.setFromRotationMatrix(root.matrixWorld).invert();
    this.rest = {};
    const at = {};
    for (const name of ['Bip01', ...TORSO, ...LIMBS]) {
      const bone = bones[name];
      if (!bone) continue;
      bone.getWorldQuaternion(_q);
      this.rest[name] = { world: _root.clone().multiply(_q), local: bone.quaternion.clone(), position: bone.position.clone() };
      at[name] = root.worldToLocal(bone.getWorldPosition(new THREE.Vector3()));
    }
    this.at = at;
    // Each limb's own frame in the rest pose.
    const ELBOW = new THREE.Vector3(0, 0, -1);
    const KNEE = new THREE.Vector3(0, 0.25, 1);
    this.limbs = { arms: [], legs: [] };
    for (const side of ['L', 'R']) {
      for (const [set, a, b, c, pole, end] of [['arms', 'UpperArm', 'Forearm', 'Hand', ELBOW, 'Hand'], ['legs', 'Thigh', 'Calf', 'Foot', KNEE, 'Foot']]) {
        const n = (x) => `Bip01_${side}_${x}`;
        const upper = at[n(b)].clone().sub(at[n(a)]).normalize();
        const lower = at[n(c)].clone().sub(at[n(b)]).normalize();
        const p = bendPole(upper, lower, pole, new THREE.Vector3());
        this.limbs[set].push({
          names: [n(a), n(b), n(end)], fallback: pole, pole: new THREE.Vector3(),
          upper: frame(upper, p, new THREE.Quaternion()).invert(), lower: frame(lower, p, new THREE.Quaternion()).invert(),
          lengths: [at[n(a)].distanceTo(at[n(b)]), at[n(b)].distanceTo(at[n(c)])],
        });
      }
    }
    this._now = {};
    for (const name of Object.keys(this.rest)) this._now[name] = new THREE.Quaternion();
  }

  /** Current rotation of a bone in body space. */
  _world(bone) {
    bone.getWorldQuaternion(_q);
    return _q.premultiply(_root);
  }

  /** Turn `bone` towards a body-space rotation by `w`. */
  _turn(name, target, w) {
    const bone = this.person.bones[name];
    const parent = this._now[name].copy(this._world(bone.parent)).invert();
    bone.quaternion.slerp(parent.multiply(target), w);
    bone.updateMatrixWorld(true);
  }

  /**
   * Blend the body towards `pose`.
   * @param {number} w 0 leaves the clip alone … 1 is all pose
   * @param {ReturnType<typeof newPose>} pose
   * @param {{ torso?: boolean, arms?: boolean, legs?: boolean }} [parts]
   */
  apply(w, pose, { torso = true, arms = true, legs = true } = {}) {
    if (w < 0.004) return;
    const { root, bones } = this.person;
    root.updateMatrixWorld(true);
    _root.setFromRotationMatrix(root.matrixWorld).invert();
    const q = _target;
    if (torso) {
      const hip = bones.Bip01;
      hip.quaternion.slerp(this.rest.Bip01.local, w);
      hip.position.lerp(this.rest.Bip01.position, w);
      hip.updateMatrixWorld(true);
      TORSO.forEach((name, i) => {
        const share = Math.min(1, i / 3);
        q.setFromEuler(_euler.set(pose.lean * share + (i > 3 ? pose.nod * (i - 3) * 0.5 : 0), pose.twist * share, pose.tilt * share, 'YXZ'));
        this._turn(name, q.multiply(this.rest[name].world), w);
      });
    }
    for (const set of ['arms', 'legs']) {
      if (set === 'arms' ? !arms : !legs) continue;
      this.limbs[set].forEach((limb, i) => {
        const want = pose[set][i];
        if (want.upper.lengthSq() < 1e-6) return;
        want.upper.normalize();
        want.lower.normalize();
        bendPole(want.upper, want.lower, limb.fallback, limb.pole);
        this._turn(limb.names[0], frame(want.upper, limb.pole, q).multiply(limb.upper).multiply(this.rest[limb.names[0]].world), w);
        const fore = frame(want.lower, limb.pole, _fore).multiply(limb.lower);
        this._turn(limb.names[1], q.copy(fore).multiply(this.rest[limb.names[1]].world), w);
        this._turn(limb.names[2], q.copy(fore).multiply(_bend.setFromAxisAngle(X, want.end)).multiply(this.rest[limb.names[2]].world), w);
      });
    }
  }

  /**
   * Point an arm or leg so that its end reaches `target` (body space).
   * @param {'arms'|'legs'} set
   * @param {number} side 0 left, 1 right
   * @param {THREE.Vector3} pole which way the elbow or knee should point
   */
  reach(set, side, target, pole, out) {
    const limb = this.limbs[set][side];
    const { root, bones } = this.person;
    const from = root.worldToLocal(bones[limb.names[0]].getWorldPosition(_from));
    const [a, b] = limb.lengths;
    const to = _to.subVectors(target, from);
    const d = Math.min(to.length(), (a + b) * 0.995);
    to.normalize();
    const along = (a * a - b * b + d * d) / (2 * d);
    const off = Math.sqrt(Math.max(0, a * a - along * along));
    _v.copy(pole).addScaledVector(to, -pole.dot(to)).normalize();
    out.upper.copy(to).multiplyScalar(along).addScaledVector(_v, off);
    out.lower.copy(to).multiplyScalar(d).sub(out.upper).normalize();
    out.upper.normalize();
    return out;
  }
}
const _target = new THREE.Quaternion();
const _fore = new THREE.Quaternion();
const _bend = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _from = new THREE.Vector3();
const _to = new THREE.Vector3();

/** Smooth closed curve through keys [time 0..1, x, y, z], sorted by time. */
export function loop(keys, t, out) {
  t -= Math.floor(t);
  const n = keys.length;
  let i = n - 1;
  while (i > 0 && keys[i][0] > t) i--;
  const k0 = keys[(i + n - 1) % n];
  const k1 = keys[i];
  const k2 = keys[(i + 1) % n];
  const k3 = keys[(i + 2) % n];
  const span = (k2[0] - k1[0] + 1) % 1 || 1;
  const s = ((t - k1[0] + 1) % 1) / span;
  const s2 = s * s;
  const s3 = s2 * s;
  const c = (j) => 0.5 * (2 * k1[j] + (k2[j] - k0[j]) * s + (2 * k0[j] - 5 * k1[j] + 4 * k2[j] - k3[j]) * s2 + (3 * k1[j] - k0[j] - 3 * k2[j] + k3[j]) * s3);
  return out.set(c(1), c(2), c(3));
}
