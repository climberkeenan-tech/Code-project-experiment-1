import * as THREE from 'three';
import { loadRetry } from '../../core/loadRetry.js';
import { applyAtmosphericHaze } from '../hazeShader.js';
import { modelFile, peopleClips, spawnModel } from '../../life/LifeAssets.js';

/**
 * Many people for the price of a few: one civilian's motion clips are recorded
 * once into a picture of bone positions, and the graphics card poses every
 * instance from that. Each person is then only a place, a moment in a clip and
 * a colour for their clothes.
 */

const RATE = 20; // recorded poses per second
const LONGEST = 6; // seconds kept of a clip; its end is blended into its start
const BLEND = 10; // poses of that blend
const LODS = 3;
/** From the second body on, hair cards and the like are still drawn; badges aren't. */
const DETAIL = /stetoskop|equipment/;

/** Brightness of the cloth above and below the belt as painted; 1 for the women's layout; where her trousers end. */
const CLOTH = {
  engineer: [0.056, 0.035, 0, 0], guard: [0.053, 0.0075, 0, 0], medic: [0.518, 0.449, 0, 0], officer: [0.011, 0.0065, 0, 0], settler: [0.15, 0.038, 0, 0],
  scientist: [0.515, 0.0075, 1, 0.4], scout: [0.0217, 0.08, 1, 0.43], trader: [0.07, 0.0075, 1, 0.47],
};

let lodFile = null;
const lods = () => (lodFile ??= loadRetry(() => fetch('models-glb/people/lods.json').then((r) => {
  if (!r.ok) throw new Error(`lods.json: ${r.status}`);
  return r.json();
})).catch(() => ({})));

const unpack = (text) => {
  const raw = atob(text);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return new Uint16Array(bytes.buffer);
};

const PARS = /* glsl */ `
  attribute vec4 skinIndex;
  attribute vec4 skinWeight;
  attribute vec4 aAnim; // row of the pose, row of the one it leaves, share of that one, clothes
  uniform sampler2D tBones;
  uniform vec2 uBones;
  vec4 boneA, boneB, boneC;
  void addPose(float row, float share) {
    float y = (row + 0.5) * uBones.y;
    for (int i = 0; i < 4; i++) {
      float w = skinWeight[i] * share;
      if (w <= 0.0) continue;
      float x = skinIndex[i] * 3.0 + 0.5;
      boneA += w * texture2D(tBones, vec2(x * uBones.x, y));
      boneB += w * texture2D(tBones, vec2((x + 1.0) * uBones.x, y));
      boneC += w * texture2D(tBones, vec2((x + 2.0) * uBones.x, y));
    }
  }
`;
const POSE = /* glsl */ `
  boneA = boneB = boneC = vec4(0.0);
  addPose(aAnim.x, 1.0 - aAnim.z);
  if (aAnim.z > 0.0) addPose(aAnim.y, aAnim.z);
`;
const PLACE = 'vec3 transformed = vec3(dot(boneA, vec4(position, 1.0)), dot(boneB, vec4(position, 1.0)), dot(boneC, vec4(position, 1.0)));';

/** One kind of person, drawable many times over at three levels of detail. */
export class CrowdBody {
  /**
   * @param {string} name model file in people/
   * @param {string[]} clipNames
   * @param {object} haze the planet's haze uniforms
   * @param {number} count most of them at once
   * @param {() => Promise<void>} breathe lets a frame through now and then
   */
  static async create(name, clipNames, haze, count, breathe) {
    const file = modelFile(`people/${name}`);
    const all = peopleClips();
    if (!file || !all) return null;
    const shorter = (await lods())[name] ?? {};
    const self = new CrowdBody();
    self.name = name;
    self.capacity = count;
    await self._record(name, clipNames.map((c) => all[c]), breathe);
    self._build(file, shorter, haze, count);
    return self;
  }

  async _record(name, clips, breathe) {
    const { root, model } = spawnModel(`people/${name}`);
    let skinned = null;
    model.traverse((n) => { if (n.isSkinnedMesh) skinned ??= n; });
    const { bones, boneInverses } = skinned.skeleton;
    this.bones = bones.map((b) => b.name);
    this.inverses = boneInverses;
    this.clips = {};
    let rows = 0;
    for (const c of clips) {
      const cut = c.duration > LONGEST + 1;
      const duration = cut ? LONGEST : c.duration;
      const n = Math.max(2, Math.round(duration * RATE));
      this.clips[c.name] = { start: rows, n, duration, cut };
      rows += n + 1;
    }
    const width = bones.length * 3;
    const data = new Uint16Array(width * rows * 4);
    const half = THREE.DataUtils.toHalfFloat;
    const mixer = new THREE.AnimationMixer(model);
    const m = new THREE.Matrix4();
    for (const c of clips) {
      const { start, n, duration, cut } = this.clips[c.name];
      const lead = cut ? BLEND / RATE : 0;
      mixer.stopAllAction();
      mixer.clipAction(c).play();
      const early = [];
      for (let f = cut ? -BLEND : 0; f <= n; f++) {
        mixer.setTime(lead + ((f === n ? 0 : f) / n) * duration);
        root.updateMatrixWorld(true);
        const t = cut && f >= n - BLEND && f < n ? (f - n + BLEND) / BLEND : 0;
        for (let b = 0; b < bones.length; b++) {
          m.multiplyMatrices(bones[b].matrixWorld, boneInverses[b]);
          const e = m.elements;
          if (f < 0) { early.push(m.clone()); continue; }
          if (t) { const was = early[(f - n + BLEND) * bones.length + b].elements; for (let k = 0; k < 16; k++) e[k] += (was[k] - e[k]) * t; }
          const o = ((start + f) * width + b * 3) * 4;
          for (let r = 0; r < 3; r++) for (let k = 0; k < 4; k++) data[o + r * 4 + k] = half(e[k * 4 + r]);
        }
        if (f % 12 === 11) await breathe();
      }
    }
    mixer.stopAllAction();
    mixer.uncacheRoot(model);
    this.texture = new THREE.DataTexture(data, width, rows, THREE.RGBAFormat, THREE.HalfFloatType);
    this.texture.minFilter = this.texture.magFilter = THREE.LinearFilter;
    this.texture.needsUpdate = true;
    this.size = new THREE.Vector2(1 / width, 1 / rows);
  }

  /** Join the pieces that share a material, all in the first skin's space. */
  _build(file, shorter, haze, count) {
    const parts = new Map();
    file.scene.traverse((mesh) => {
      if (!mesh.isSkinnedMesh) return;
      const link = file.parser.associations.get(mesh);
      const key = mesh.material.name;
      if (!parts.has(key)) parts.set(key, { material: mesh.material, pieces: [] });
      parts.get(key).pieces.push({ mesh, lists: shorter[`${link?.meshes}:${link?.primitives ?? 0}`] });
    });
    this.levels = Array.from({ length: LODS }, () => {
      const matrix = new THREE.InstancedBufferAttribute(new Float32Array(count * 16), 16).setUsage(THREE.DynamicDrawUsage);
      const anim = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage);
      return { matrix, anim, count: 0, meshes: [] };
    });
    this.group = new THREE.Group();
    const v = new THREE.Vector3();
    for (const { material, pieces } of parts.values()) {
      const total = pieces.reduce((s, p) => s + p.mesh.geometry.attributes.position.count, 0);
      const pos = new Float32Array(total * 3);
      const nor = new Float32Array(total * 3);
      const uv = new Float32Array(total * 2);
      const si = new Uint16Array(total * 4);
      const sw = new Float32Array(total * 4);
      const index = Array.from({ length: LODS }, () => []);
      let base = 0;
      for (const { mesh, lists } of pieces) {
        const g = mesh.geometry;
        const { bones, boneInverses } = mesh.skeleton;
        const first = this.bones.indexOf(bones[0].name);
        const fix = this.inverses[first].clone().invert().multiply(boneInverses[0]);
        const turn = new THREE.Matrix3().getNormalMatrix(fix);
        const slot = bones.map((b) => Math.max(0, this.bones.indexOf(b.name)));
        const a = g.attributes;
        for (let i = 0; i < a.position.count; i++) {
          v.fromBufferAttribute(a.position, i).applyMatrix4(fix).toArray(pos, (base + i) * 3);
          v.fromBufferAttribute(a.normal, i).applyMatrix3(turn).normalize().toArray(nor, (base + i) * 3);
          uv[(base + i) * 2] = a.uv.getX(i);
          uv[(base + i) * 2 + 1] = a.uv.getY(i);
          let sum = 0;
          for (let k = 0; k < 4; k++) sum += a.skinWeight.getComponent(i, k);
          for (let k = 0; k < 4; k++) {
            si[(base + i) * 4 + k] = slot[a.skinIndex.getComponent(i, k)];
            sw[(base + i) * 4 + k] = a.skinWeight.getComponent(i, k) / (sum || 1);
          }
        }
        const full = g.index.array;
        for (let l = 0; l < LODS; l++) for (const k of l && lists ? unpack(lists[l - 1]) : full) index[l].push(k + base);
        base += a.position.count;
      }
      const shared = {
        position: new THREE.BufferAttribute(pos, 3), normal: new THREE.BufferAttribute(nor, 3), uv: new THREE.BufferAttribute(uv, 2),
        skinIndex: new THREE.BufferAttribute(si, 4), skinWeight: new THREE.BufferAttribute(sw, 4),
      };
      const look = this._material(material, haze);
      const shadow = this._shadow(material);
      for (let l = 0; l < LODS; l++) {
        if (l > 0 && DETAIL.test(material.name)) continue;
        const g = new THREE.BufferGeometry();
        for (const [n, attr] of Object.entries(shared)) g.setAttribute(n, attr);
        g.setAttribute('aAnim', this.levels[l].anim);
        g.setIndex(index[l]);
        const mesh = new THREE.InstancedMesh(g, look, 1);
        mesh.instanceMatrix = this.levels[l].matrix;
        mesh.customDepthMaterial = shadow;
        mesh.castShadow = l < 2 && !/opacity/.test(material.name);
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        mesh.count = 0;
        mesh.visible = false;
        this.group.add(mesh);
        this.levels[l].meshes.push(mesh);
      }
    }
  }

  _bones(shader) {
    shader.uniforms.tBones = { value: this.texture };
    shader.uniforms.uBones = { value: this.size };
  }

  _material(source, haze) {
    const m = source.clone();
    m.userData = { live: true };
    applyAtmosphericHaze(m, haze);
    const base = m.onBeforeCompile;
    const clothes = /body/.test(source.name);
    m.onBeforeCompile = (shader, renderer) => {
      base(shader, renderer);
      this._bones(shader);
      shader.uniforms.uCloth = { value: new THREE.Vector4(...(CLOTH[this.name] ?? CLOTH.settler)) };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${PARS}\nvarying float vClothes;`)
        .replace('#include <beginnormal_vertex>', `${POSE}
          vClothes = aAnim.w;
          vec3 objectNormal = vec3(dot(boneA.xyz, normal), dot(boneB.xyz, normal), dot(boneC.xyz, normal));`)
        .replace('#include <begin_vertex>', PLACE);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vClothes;\nuniform vec4 uCloth;')
        .replace('#include <map_fragment>', `#include <map_fragment>${clothes ? `
        {
          // Two in five wear the outfit as it was made. The rest get tops and
          // trousers from a rack of ordinary colours; hands, shoes and
          // whatever is much brighter than the cloth (shirts, badges) stay.
          vec2 q = vec2(abs(vMapUv.x - 0.5), fract(vMapUv.y));
          bool woman = uCloth.z > 0.5;
          float hand = woman ? step(0.7, q.y) * step(0.14, q.x) : step(q.y, 0.2) * step(0.235, q.x);
          float shoe = woman ? 0.0 : step(q.y, 0.27) * step(0.09, q.x) * step(q.x, 0.25);
          float neck = woman ? step(q.x, 0.05) * step(0.42, q.y) * step(q.y, 0.56) : 0.0;
          float legs = woman ? step(q.y, uCloth.w) * step(0.22, q.x) : step(0.555, q.y) * step(0.2, q.x);
          float pick = fract(vClothes * (legs > 0.5 ? 53.17 : 17.31));
          vec3 cloth = legs > 0.5
            ? (pick < 0.3 ? vec3(0.018, 0.024, 0.042) : pick < 0.5 ? vec3(0.02) : pick < 0.66 ? vec3(0.2, 0.15, 0.095) : pick < 0.82 ? vec3(0.055, 0.075, 0.12) : vec3(0.06, 0.058, 0.045))
            : (pick < 0.16 ? vec3(0.02, 0.03, 0.062) : pick < 0.3 ? vec3(0.03) : pick < 0.42 ? vec3(0.34, 0.33, 0.31) : pick < 0.53 ? vec3(0.055, 0.062, 0.032)
              : pick < 0.63 ? vec3(0.11, 0.022, 0.022) : pick < 0.74 ? vec3(0.27, 0.19, 0.11) : pick < 0.84 ? vec3(0.15, 0.16, 0.17) : pick < 0.93 ? vec3(0.06, 0.11, 0.17) : vec3(0.3, 0.13, 0.035));
          float shade = dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15)) / (legs > 0.5 ? uCloth.y : uCloth.x);
          float stay = max(max(hand, shoe), max(neck, smoothstep(2.2, 3.2, shade)));
          stay = max(stay, step(fract(vClothes * 5.77), 0.4));
          // White coats are only ever tinted, all over.
          if (uCloth.x > 0.4) { stay = hand; cloth = vClothes < 0.45 ? vec3(0.62) : vClothes < 0.65 ? vec3(0.4, 0.47, 0.54) : vClothes < 0.85 ? vec3(0.5, 0.43, 0.34) : vec3(0.13, 0.17, 0.2); shade = dot(diffuseColor.rgb, vec3(0.34)) / uCloth.x; }
          diffuseColor.rgb = mix(cloth * min(shade, 2.2), diffuseColor.rgb, stay);
        }` : ''}`);
    };
    m.customProgramCacheKey = () => `crowd-${clothes ? 'clothes' : 'other'}`;
    return m;
  }

  _shadow(source) {
    const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: source.alphaTest ? source.map : null, alphaTest: source.alphaTest });
    m.onBeforeCompile = (shader) => {
      this._bones(shader);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${PARS}`)
        .replace('#include <begin_vertex>', `${POSE}\n${PLACE}`);
    };
    m.customProgramCacheKey = () => 'crowd-shadow';
    return m;
  }

  clear() { for (const l of this.levels) l.count = 0; }

  /** Row in the picture for a clip at `phase` 0..1 of its length. */
  row(clip, phase) {
    const c = this.clips[clip];
    return c.start + (phase - Math.floor(phase)) * c.n;
  }

  put(level, matrix, row, was, mix, clothes) {
    const l = this.levels[level];
    if (l.count >= this.capacity) return;
    matrix.toArray(l.matrix.array, l.count * 16);
    const o = l.count * 4;
    l.anim.array[o] = row;
    l.anim.array[o + 1] = was;
    l.anim.array[o + 2] = mix;
    l.anim.array[o + 3] = clothes;
    l.count++;
  }

  commit() {
    for (const l of this.levels) {
      for (const mesh of l.meshes) { mesh.count = l.count; mesh.visible = l.count > 0; }
      if (!l.count) continue;
      l.matrix.needsUpdate = true;
      l.anim.needsUpdate = true;
    }
  }

  dispose() {
    this.group.removeFromParent();
    this.texture.dispose();
    for (const mesh of this.group.children) { mesh.geometry.dispose(); mesh.material.dispose(); mesh.customDepthMaterial.dispose(); }
  }
}
