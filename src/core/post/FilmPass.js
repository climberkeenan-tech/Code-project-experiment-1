import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

/**
 * The camera: exposure, film response, grade, and output to the screen.
 *
 * On a planet the exposure adapts like an eye. The picture's average
 * brightness is measured on the GPU and the exposure drifts towards what
 * suits it, so a forest floor opens up and a snowfield doesn't burn out. In
 * space it stays fixed (`auto` = 0).
 */

const QUAD_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const METER_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tScene;
  void main() {
    vec3 c = texture2D(tScene, mix(vec2(0.05), vec2(0.95), vUv)).rgb;
    gl_FragColor = vec4(log2(clamp(dot(c, vec3(0.2126, 0.7152, 0.0722)), 0.0015, 4.0)), 0.0, 0.0, 1.0);
  }
`;

const ADAPT_FRAG = /* glsl */ `
  uniform sampler2D tMeter, tBefore;
  uniform float uRate, uBase, uAuto;
  uniform vec3 uRange; // key, least, most
  void main() {
    float average = exp2(textureLod(tMeter, vec2(0.5), 6.0).r);
    float wanted = mix(uBase, clamp(uRange.x / average, uRange.y, uRange.z), uAuto);
    float before = texture2D(tBefore, vec2(0.5)).r;
    gl_FragColor = vec4(mix(before, wanted, uRate), 0.0, 0.0, 1.0);
  }
`;

const FILM_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tDiffuse, tExposure;
  uniform vec2 uTexel;
  uniform float uSaturation, uCurve, uSharpen, uVignette, uSeed;

  // ACES film response (Stephen Hill's fit), as three.js applies it.
  vec3 film(vec3 c) {
    c /= 0.6;
    c = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * c;
    c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
    c = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * c;
    return clamp(c, 0.0, 1.0);
  }
  vec3 encode(vec3 c) { return mix(pow(c, vec3(0.41666)) * 1.055 - 0.055, c * 12.92, vec3(lessThanEqual(c, vec3(0.0031308)))); }

  void main() {
    float exposure = texture2D(tExposure, vec2(0.5)).r;
    vec3 c = texture2D(tDiffuse, vUv).rgb;
    if (uSharpen > 0.0) {
      vec3 n = texture2D(tDiffuse, vUv + vec2(uTexel.x, 0.0)).rgb, s = texture2D(tDiffuse, vUv - vec2(uTexel.x, 0.0)).rgb;
      vec3 e = texture2D(tDiffuse, vUv + vec2(0.0, uTexel.y)).rgb, w = texture2D(tDiffuse, vUv - vec2(0.0, uTexel.y)).rgb;
      vec3 lo = min(c, min(min(n, s), min(e, w))), hi = max(c, max(max(n, s), max(e, w)));
      // Sharpen within the local range only, so edges don't ring.
      c = clamp(c + (c - (n + s + e + w) * 0.25) * uSharpen, lo, hi);
    }
    vec2 q = vUv - 0.5;
    c *= exposure * (1.0 - uVignette * smoothstep(0.12, 0.62, dot(q, q) * 1.35));
    c = encode(film(max(c, 0.0)));
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    vec3 x = clamp(mix(vec3(l), c, uSaturation), 0.0, 1.0);
    x = mix(x, x * x * (3.0 - 2.0 * x), uCurve);
    // A trace of grain breaks up banding in skies and mist.
    float grain = fract(sin(dot(gl_FragCoord.xy + uSeed, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    gl_FragColor = vec4(x + grain * (1.6 / 255.0), 1.0);
  }
`;

const quad = (fragmentShader, uniforms) => new FullScreenQuad(new THREE.ShaderMaterial({
  vertexShader: QUAD_VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
}));

export class FilmPass extends Pass {
  constructor({ mobile = false } = {}) {
    super();
    /** 0 fixed exposure … 1 fully adapting. */
    this.auto = 0;
    /** The most the exposure may open up. */
    this.most = 3.8;
    /** The average brightness to aim for; lower keeps dark worlds dark. */
    this.key = 0.19;
    this._fresh = true;
    const small = (size, mips) => new THREE.WebGLRenderTarget(size, size, {
      type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: mips,
      minFilter: mips ? THREE.LinearMipmapNearestFilter : THREE.NearestFilter, magFilter: THREE.NearestFilter,
    });
    this._meterTarget = small(64, true);
    this._exposure = [small(1, false), small(1, false)];
    this._meter = quad(METER_FRAG, { tScene: { value: null } });
    this._adapt = quad(ADAPT_FRAG, {
      tMeter: { value: this._meterTarget.texture }, tBefore: { value: null }, uRate: { value: 1 },
      uBase: { value: 1.1 }, uAuto: { value: 0 }, uRange: { value: new THREE.Vector3(0.19, 0.8, 3.8) },
    });
    this._film = quad(FILM_FRAG, {
      tDiffuse: { value: null }, tExposure: { value: null }, uTexel: { value: new THREE.Vector2() },
      uSaturation: { value: 1.1 }, uCurve: { value: 0.2 }, uSharpen: { value: mobile ? 0 : 0.55 }, uVignette: { value: 0.3 }, uSeed: { value: 0 },
    });
  }

  /** Jump straight to the right exposure on the next frame (cuts, loading). */
  resetExposure() {
    this._fresh = true;
  }

  setSize(width, height) {
    this._film.material.uniforms.uTexel.value.set(1 / width, 1 / height);
  }

  render(renderer, writeBuffer, readBuffer, deltaTime) {
    this._meter.material.uniforms.tScene.value = readBuffer.texture;
    renderer.setRenderTarget(this._meterTarget);
    this._meter.render(renderer);

    const [before, now] = this._exposure;
    const a = this._adapt.material.uniforms;
    a.tBefore.value = before.texture;
    a.uAuto.value = this.auto;
    a.uRange.value.x = this.key;
    a.uRange.value.z = this.most;
    a.uRate.value = this._fresh ? 1 : 1 - Math.exp(-Math.min(deltaTime, 0.1) * 1.7);
    this._fresh = false;
    renderer.setRenderTarget(now);
    this._adapt.render(renderer);
    this._exposure.reverse();

    const f = this._film.material.uniforms;
    f.tDiffuse.value = readBuffer.texture;
    f.tExposure.value = now.texture;
    f.uSeed.value = (f.uSeed.value + 7.13) % 97;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this._film.render(renderer);
  }

  dispose() {
    for (const rt of [this._meterTarget, ...this._exposure]) rt.dispose();
    for (const q of [this._meter, this._adapt, this._film]) { q.material.dispose(); q.dispose(); }
  }
}
