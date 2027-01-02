import * as THREE from 'three';
import { peopleClips } from './LifeAssets.js';

/**
 * Plays motion-captured clips on one person.
 *
 * Gaits are blended by ground speed and kept in step: each has a measured
 * stride, and the shared stride phase advances by distance covered, so feet
 * stay planted at any speed. Other clips (idles, gestures, crouching) fade in
 * and out over the gait.
 */

/** Ground speed each gait was captured at, m/s. */
const GAITS = { walk: 1.40, run: 3.07, sprint: 5.84, f_walk: 1.29 };
const _foot = new THREE.Vector3();
const footStart = new Map();

/** When in its cycle a gait has the left foot furthest forward. */
function findFootStart(name, clip, person) {
  if (footStart.has(name)) return footStart.get(name);
  const mixer = new THREE.AnimationMixer(person.model);
  mixer.clipAction(clip).play();
  let best = -Infinity;
  let at = 0;
  for (let i = 0; i < 24; i++) {
    mixer.setTime((i / 24) * clip.duration);
    person.root.updateMatrixWorld(true);
    const z = (bone) => person.root.worldToLocal(person.bones[bone].getWorldPosition(_foot)).z;
    const lead = z('Bip01_L_Foot') - z('Bip01_R_Foot');
    if (lead > best) { best = lead; at = i / 24; }
  }
  mixer.stopAllAction();
  mixer.uncacheRoot(person.model);
  footStart.set(name, at);
  return at;
}

export class PersonMotion {
  /**
   * @param {ReturnType<typeof import('./LifeAssets.js').spawnModel>} person
   * @param {{ female?: boolean }} [o] whose walk and idle to use
   */
  constructor(person, { female = false } = {}) {
    this.person = person;
    this.clips = peopleClips();
    this.gaits = female ? ['f_walk', 'run', 'sprint'] : ['walk', 'run', 'sprint'];
    this.idle = female ? 'f_idle' : 'idle';
    for (const name of this.gaits) findFootStart(name, this.clips[name], person);
    this.mixer = new THREE.AnimationMixer(person.model);
    /** 0..1; the left foot leads at 0, the right at 0.5. */
    this.phase = Math.random();
    this._weights = new Map();
    this._actions = new Map();
    this._pose = this.idle;
    this._poseMix = 0;
    // The mixer only writes a bone when its clip moves it, so whatever was
    // added on top (a turned head, a raised arm) is taken off again first.
    this._bones = Object.values(person.bones).map((bone) => ({ bone, turn: bone.quaternion.clone(), at: bone.position.clone() }));
  }

  _action(name) {
    let action = this._actions.get(name);
    if (!action) {
      action = this.mixer.clipAction(this.clips[name]);
      action.setEffectiveWeight(0).play();
      action.time = Math.random() * action.getClip().duration; // nobody in step
      this._actions.set(name, action);
    }
    return action;
  }

  /** Hold a pose clip over the gait until called with null. */
  pose(name) {
    if (name === 'wave' && this._pose !== 'wave') this._action('wave').time = 0;
    this._pose = name ?? this.idle;
    this._posing = !!name;
  }

  /**
   * @param {number} dt
   * @param {number} speed ground speed, m/s (negative walks backwards)
   * @param {number} [air] 0 on the ground … 1 in mid-leap
   */
  update(dt, speed, air = 0) {
    const pace = Math.abs(speed);
    const want = new Map();
    const moving = this._posing ? 0 : Math.min(1, pace / 0.6);

    // Share the gait between the two whose captured speeds bracket ours.
    let stride = 0;
    if (moving > 0) {
      const n = this.gaits.length;
      let hi = this.gaits.findIndex((g) => GAITS[g] >= pace);
      if (hi === -1) hi = n - 1;
      const lo = Math.max(0, hi - 1);
      const a = this.gaits[lo];
      const b = this.gaits[hi];
      const t = lo === hi ? 1 : THREE.MathUtils.clamp((pace - GAITS[a]) / (GAITS[b] - GAITS[a]), 0, 1);
      want.set(a, (1 - t) * moving);
      want.set(b, (want.get(b) ?? 0) + t * moving);
      stride = (1 - t) * GAITS[a] * this.clips[a].duration + t * GAITS[b] * this.clips[b].duration;
      if (lo === hi) stride = GAITS[b] * this.clips[b].duration;
      // Past the fastest capture, half the extra speed is longer strides.
      stride *= Math.sqrt(Math.max(1, pace / GAITS[this.gaits[n - 1]]));
    }
    want.set(this._pose, (want.get(this._pose) ?? 0) + 1 - moving);

    if (stride > 0) {
      const before = this.phase;
      this.phase += ((speed * dt) / stride) * (1 - air * 0.75);
      this.stepped = Math.floor(before * 2) !== Math.floor(this.phase * 2) && air < 0.5;
      this.phase -= Math.floor(this.phase);
    } else {
      this.stepped = false;
    }

    const ease = 1 - Math.exp(-dt * 11);
    for (const name of want.keys()) if (!this._weights.has(name)) this._weights.set(name, 0);
    let total = 0;
    for (const [name, w] of this._weights) {
      const next = w + ((want.get(name) ?? 0) - w) * ease;
      this._weights.set(name, next);
      total += next;
    }
    for (const [name, w] of this._weights) {
      const action = this._action(name);
      const gait = this.gaits.includes(name);
      action.enabled = w > 0.002;
      action.setEffectiveWeight(w / Math.max(total, 1e-4));
      action.setEffectiveTimeScale(gait ? 0 : 1);
      if (gait) action.time = ((this.phase + footStart.get(name)) % 1) * action.getClip().duration;
    }
    for (const b of this._bones) { b.bone.quaternion.copy(b.turn); b.bone.position.copy(b.at); }
    this.mixer.update(dt);
    for (const b of this._bones) { b.turn.copy(b.bone.quaternion); b.at.copy(b.bone.position); }
  }

  dispose() {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.person.model);
  }
}
