import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

/**
 * Lens glow: light from very bright pixels spills over its surroundings.
 *
 * The picture is halved again and again with a wide filter, then added back
 * together from the smallest up with a tent filter. Each step is round, so
 * the glow is too, however large, for about 25 texture reads per pixel at half
 * resolution. Adds to the picture in place.
 */

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const DOWN_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tFrom;
  uniform vec2 uTexel;
  uniform float uFirst, uThreshold;
  vec3 at(float x, float y) { return texture2D(tFrom, vUv + uTexel * vec2(x, y)).rgb; }
  // First step only: keep what is bright, and calm single blazing pixels.
  vec3 bright(vec3 c) {
    c = min(c, vec3(14.0));
    float l = max(c.r, max(c.g, c.b));
    float soft = clamp(l - uThreshold * 0.6, 0.0, uThreshold * 0.8);
    return c * max(soft * soft / (uThreshold * 1.6), l - uThreshold) / max(l, 1e-4);
  }
  void main() {
    vec3 a = at(-2.0, 2.0), b = at(0.0, 2.0), c = at(2.0, 2.0);
    vec3 d = at(-2.0, 0.0), e = at(0.0, 0.0), f = at(2.0, 0.0);
    vec3 g = at(-2.0, -2.0), h = at(0.0, -2.0), i = at(2.0, -2.0);
    vec3 j = at(-1.0, 1.0), k = at(1.0, 1.0), l = at(-1.0, -1.0), m = at(1.0, -1.0);
    vec3 sum;
    if (uFirst > 0.5) {
      vec3 parts[5];
      parts[0] = bright((j + k + l + m) * 0.25); parts[1] = bright((a + b + d + e) * 0.25); parts[2] = bright((b + c + e + f) * 0.25);
      parts[3] = bright((d + e + g + h) * 0.25); parts[4] = bright((e + f + h + i) * 0.25);
      float total = 0.0;
      sum = vec3(0.0);
      for (int n = 0; n < 5; n++) {
        float w = (n == 0 ? 0.5 : 0.125) / (1.0 + max(parts[n].r, max(parts[n].g, parts[n].b)));
        sum += parts[n] * w;
        total += w;
      }
      sum /= total;
    } else {
      sum = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
    }
    gl_FragColor = vec4(max(sum, 0.0), 1.0);
  }
`;

const UP_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tFrom;
  uniform vec2 uTexel;
  uniform float uGain;
  vec3 at(float x, float y) { return texture2D(tFrom, vUv + uTexel * vec2(x, y)).rgb; }
  void main() {
    vec3 c = at(0.0, 0.0) * 4.0
      + (at(-1.0, 0.0) + at(1.0, 0.0) + at(0.0, -1.0) + at(0.0, 1.0)) * 2.0
      + at(-1.0, -1.0) + at(1.0, -1.0) + at(-1.0, 1.0) + at(1.0, 1.0);
    gl_FragColor = vec4(c / 16.0 * uGain, 1.0);
  }
`;

const quad = (fragmentShader, uniforms, additive = false) => new FullScreenQuad(new THREE.ShaderMaterial({
  vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false,
  blending: additive ? THREE.AdditiveBlending : THREE.NoBlending,
}));

export class GlowPass extends Pass {
  /**
   * @param {object} o
   * @param {number} o.strength how much glow is added
   * @param {number} o.spread weight of each larger size against the one below
   * @param {number} o.threshold brightness where glow begins
   */
  constructor({ strength = 0.5, spread = 0.8, threshold = 0.9 } = {}) {
    super();
    this.needsSwap = false;
    this.strength = strength;
    this.spread = spread;
    this._levels = [];
    this._down = quad(DOWN_FRAG, { tFrom: { value: null }, uTexel: { value: new THREE.Vector2() }, uFirst: { value: 0 }, uThreshold: { value: threshold } });
    this._up = quad(UP_FRAG, { tFrom: { value: null }, uTexel: { value: new THREE.Vector2() }, uGain: { value: 1 } }, true);
  }

  setSize(width, height) {
    for (const t of this._levels) t.dispose();
    this._levels = [];
    let [w, h] = [width, height];
    // Down to about a dozen pixels, so the largest glow spans the same part of
    // the picture at any resolution.
    while (this._levels.length < 8 && Math.min(w, h) > 14) {
      w = Math.max(1, Math.round(w / 2));
      h = Math.max(1, Math.round(h / 2));
      this._levels.push(new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false }));
    }
  }

  render(renderer, writeBuffer, readBuffer) {
    const levels = this._levels;
    if (!levels.length) return;
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;

    const d = this._down.material.uniforms;
    let from = readBuffer;
    levels.forEach((to, i) => {
      d.tFrom.value = from.texture;
      d.uTexel.value.set(1 / from.width, 1 / from.height);
      d.uFirst.value = i === 0 ? 1 : 0;
      renderer.setRenderTarget(to);
      this._down.render(renderer);
      from = to;
    });

    const u = this._up.material.uniforms;
    let total = 1;
    for (let i = levels.length - 1; i >= 0; i--) {
      const to = i ? levels[i - 1] : readBuffer;
      if (i) total = total * this.spread + 1;
      u.tFrom.value = levels[i].texture;
      u.uTexel.value.set(1 / levels[i].width, 1 / levels[i].height);
      u.uGain.value = i ? this.spread : this.strength / total;
      renderer.setRenderTarget(to);
      this._up.render(renderer);
    }
    renderer.autoClear = autoClear;
  }

  dispose() {
    for (const t of this._levels) t.dispose();
    for (const q of [this._down, this._up]) { q.material.dispose(); q.dispose(); }
  }
}
