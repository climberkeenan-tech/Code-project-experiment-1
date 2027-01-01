import * as THREE from 'three';
import { spawnModel } from './LifeAssets.js';

/**
 * Procedural movement for the four-legged animals (and the goose), which come
 * rigged but with no animation. Each foot follows its own slice of a shared
 * stride: planted while it travels back under the body, folded while it swings
 * forward. Walking and galloping differ in foot order, stride length and how
 * much the spine flexes, and blend by speed.
 *
 * All leg, spine and neck bones bend in the animal's side plane, so every
 * angle below is a turn about its left-right axis; positive swings a hanging
 * leg backwards and a level neck downwards.
 */

const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion();
const _p = new THREE.Quaternion();
const TAU = Math.PI * 2;

/** Stride position of each foot: hind left, fore left, hind right, fore right. */
const WALK = [0, 0.25, 0.5, 0.75];
const GALLOP = [0, 0.5, 0.12, 0.62];

/**
 * hip: hip height (m); walk/run: m/s; graze: how far the neck bends down to
 * reach the ground, radians; carry: bend that holds the head up (the deer is
 * modelled half-way down); shy: how close you get before they bolt, m.
 */
export const SPECIES = {
  deer: { hip: 0.77, walk: 0.9, run: 9.5, graze: 1.0, carry: -0.6, size: 1.12, shy: 26, girth: 0.3 },
  horse: { hip: 1.26, walk: 1.3, run: 11, graze: 1.45, size: 0.98, shy: 15, girth: 0.5 },
  goat: { hip: 0.56, walk: 0.8, run: 6, graze: 1.55, size: 1.0, shy: 12, girth: 0.3 },
  sheep: { hip: 0.71, walk: 0.7, run: 5.5, graze: 1.25, size: 0.95, shy: 11, girth: 0.35 },
  camel: { hip: 1.45, walk: 1.2, run: 8, graze: 1.5, size: 1.05, shy: 13, girth: 0.6 },
  goose: { hip: 0.28, walk: 0.45, run: 2.6, graze: 1.5, size: 1.1, shy: 9, girth: 0.2, biped: true },
};

export class Animal {
  /** Null until the model has loaded; try again next frame. */
  static create(kind) {
    const model = spawnModel(`animals/${kind}`);
    return model && new Animal(kind, model);
  }

  constructor(kind, { root, model, bones }) {
    this.kind = kind;
    this.spec = SPECIES[kind];
    this.root = root;
    this.size = this.spec.size * (0.88 + Math.random() * 0.2);
    root.scale.setScalar(this.size);
    this.phase = Math.random();
    this.time = Math.random() * 100;
    this.gallop = 0;
    this.graze = 0;
    this.look = 0;
    this._earAt = 0;

    model.updateMatrixWorld(true);
    const rootInverse = root.getWorldQuaternion(new THREE.Quaternion()).invert();
    /** Bone by short name, with its rest pose and bend axes in parent space. */
    this.bones = {};
    model.traverse((bone) => {
      const short = bone.name.replace(/^(roe_)?[a-z]+_/, '').replace(/^Xtra_?/, '');
      if (!bone.isBone && bone.name !== 'Bip01') return;
      const parent = bone.parent.getWorldQuaternion(new THREE.Quaternion()).premultiply(rootInverse).invert();
      this.bones[short] = {
        bone, rest: bone.quaternion.clone(), at: bone.position.clone(),
        x: X.clone().applyQuaternion(parent), y: Y.clone().applyQuaternion(parent),
      };
    });
    this.neck = ['Neck', 'Neck1', 'Neck2'].filter((n) => this.bones[n]);
  }

  /** Bend a bone from its rest pose: `a` in the side plane, `b` sideways. */
  _bend(name, a, b = 0) {
    const j = this.bones[name];
    if (!j) return;
    j.bone.quaternion.copy(j.rest).premultiply(_q.setFromAxisAngle(j.x, a));
    if (b) j.bone.quaternion.premultiply(_p.setFromAxisAngle(j.y, b));
  }

  /**
   * @param {number} dt
   * @param {number} speed m/s over the ground
   * @param {{ grazing?: boolean, look?: number }} mood look: yaw to watch, rad
   */
  update(dt, speed, { grazing = false, look = 0 } = {}) {
    const { spec } = this;
    const ease = (rate) => 1 - Math.exp(-dt * rate);
    this.time += dt;
    const hip = spec.hip * this.size;
    const g = spec.biped ? 0 : THREE.MathUtils.smoothstep(speed, spec.walk * 2.2, spec.run * 0.6);
    this.gallop += (g - this.gallop) * ease(5);
    const moving = THREE.MathUtils.smoothstep(speed, 0.02, 0.35);
    const k = this.gallop;
    const stride = hip * (1.35 + 2.7 * k + Math.max(0, speed / spec.walk - 1) * 0.12 * (1 - k));
    const duty = 0.64 - 0.36 * k;
    this.phase = (this.phase + (speed * dt) / stride) % 1;
    const reach = Math.min(0.85, (stride * duty) / (2 * hip)); // sine of the leg's swing

    for (let i = 0; i < 4; i++) {
      const fore = i % 2 === 1;
      if (spec.biped && fore) continue;
      const side = i < 2 ? 'L' : 'R';
      const p = (this.phase + WALK[i] + (GALLOP[i] - WALK[i]) * k + 1) % 1;
      let along; // 1 foot fully forward … -1 fully back
      let fold = 0;
      if (p < duty) {
        along = 1 - (2 * p) / duty;
      } else {
        const t = (p - duty) / (1 - duty);
        along = -Math.cos(t * Math.PI);
        fold = Math.sin(Math.PI * Math.min(1, t * 1.12)) ** 1.3;
        if (t * 1.12 > 1) fold = 0;
      }
      const swing = -Math.asin(reach * along) * moving;
      fold *= moving * (0.55 + 0.45 * k);
      if (fore) {
        this._bend(`${side}_UpperArm`, swing * 0.55 + fold * 0.3);
        this._bend(`${side}_Forearm`, swing * 0.45 - fold * 0.95);
        this._bend(`${side}_Hand`, fold * 1.5);
        this._bend(`${side}_Finger0`, fold * 0.7 - swing * 0.35);
      } else {
        this._bend(`${side}_Thigh`, swing * 0.8 - fold * 0.45);
        this._bend(`${side}_Calf`, swing * 0.2 + fold * 1.0);
        this._bend(`${side}_Foot`, -fold * (spec.biped ? -0.4 : 0.5));
        this._bend(`${side}_Toe0`, fold * 0.7 - swing * (spec.biped ? 1 : 0.35));
      }
    }

    // The trunk: a gentle double bounce walking, a rocking bound at a gallop.
    const beat = this.phase * TAU;
    const pelvis = this.bones.Bip01;
    const bounce = moving * hip * ((1 - k) * 0.016 * Math.cos(beat * 2) + k * 0.085 * Math.sin(beat - 1.2));
    pelvis.bone.position.copy(pelvis.at);
    pelvis.bone.position.y += (bounce * 100) / this.size;
    const rock = moving * k * 0.11 * Math.sin(beat + 0.3);
    this._bend('Bip01', rock, 0);
    const flex = moving * k * 0.16 * Math.sin(beat + 1.4);
    const breath = Math.sin(this.time * 1.7) * 0.006;
    this._bend('Spine1', flex + breath);
    this._bend('Spine2', -flex * 0.6 + breath);

    // Neck: down to graze (chewing there), up to watch, nodding in step.
    const graze = grazing && speed < 0.3 ? 1 : 0;
    this.graze += (graze - this.graze) * ease(1.8);
    this.look += (THREE.MathUtils.clamp(look, -1.3, 1.3) * (1 - this.graze) - this.look) * ease(3.5);
    const nod = moving * ((1 - k) * 0.05 * Math.sin(beat * 2 + 0.8) + k * 0.1 * Math.sin(beat + 2.4));
    const crop = this.graze * 0.05 * Math.sin(this.time * 2.3);
    const down = (spec.carry ?? 0) * (1 - this.graze) + this.graze * spec.graze + nod + crop + k * moving * 0.18;
    for (const name of this.neck) this._bend(name, down / this.neck.length, this.look / (this.neck.length + 1));
    this._bend('Head', -rock - nod * 0.6 - (spec.carry ?? 0) * (1 - this.graze) * 0.6 - this.graze * spec.graze * 0.25, this.look / (this.neck.length + 1));
    this._bend('Mouth', Math.max(0, Math.sin(this.time * 6)) * 0.12 * this.graze);

    // Ears flick now and then; the tail swishes.
    if (this.time > this._earAt) {
      this._earAt = this.time + 1.5 + Math.random() * 5;
      this._earSide = Math.random() < 0.5 ? 'Ear_L' : 'Ear_R';
      this._flick = 1;
    }
    this._flick = Math.max(0, this._flick - dt * 3.2);
    for (const ear of ['Ear_L', 'Ear_R']) {
      this._bend(ear, 0, ear === this._earSide ? Math.sin(this._flick * 14) * 0.5 * this._flick : 0);
    }
    const sway = Math.sin(this.time * 1.9) * 0.12 + Math.sin(this.time * 0.7) ** 9 * 0.5;
    const hang = this.kind === 'horse' ? 1 - k * 0.8 : 0; // modelled streaming out behind
    this._bend('Tail', k * moving * 0.25 - hang * 0.95, sway);
    this._bend('Tail1', -hang * 0.4, sway * 0.7);
    this._bend('Tail2', 0, sway * 0.5);
  }
}
