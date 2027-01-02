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
  uniform float uSaturation, uContrast, uSharpen, uVignette, uSeed;

  // AgX response (Troy Sobotka's, in the Filament fit three.js uses). Bright
  // colours pale towards white as they do on film instead of turning neon.
  vec3 film(vec3 c) {
    c = mat3(0.6274, 0.0691, 0.0164, 0.3293, 0.9195, 0.0880, 0.0433, 0.0113, 0.8956) * (c * 1.75);
    c = mat3(0.856627153315983, 0.137318972929847, 0.11189821299995, 0.0951212405381588, 0.761241990602591, 0.0767994186031903, 0.0482516061458583, 0.101439036467562, 0.811302368396859) * c;
    c = clamp((log2(max(c, 1e-10)) + 12.47393) / 16.5, 0.0, 1.0);
    vec3 c2 = c * c, c4 = c2 * c2;
    c = 15.5 * c4 * c2 - 40.14 * c4 * c + 31.96 * c4 - 6.868 * c2 * c + 0.4298 * c2 + 0.1191 * c - 0.00232;
    // The look: deeper shadows and fuller colour than the flat base.
    c = pow(max(c, 0.0), vec3(uContrast));
    c = max(mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, uSaturation), 0.0);
    c = mat3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826, -0.11060664309660323, 1.157823702216272, -0.11060664309660294, -0.016493938717834573, -0.016493938717834257, 1.2519364065950405) * c;
    c = pow(max(c, 0.0), vec3(2.2));
    return clamp(mat3(1.6605, -0.1246, -0.0182, -0.5876, 1.1329, -0.1006, -0.0728, -0.0083, 1.1187) * c, 0.0, 1.0);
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
    vec3 x = encode(film(max(c, 0.0)));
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
      uBase: { value: 0.95 }, uAuto: { value: 0 }, uRange: { value: new THREE.Vector3(0.19, 0.8, 3.8) },
    });
    this._film = quad(FILM_FRAG, {
      tDiffuse: { value: null }, tExposure: { value: null }, uTexel: { value: new THREE.Vector2() },
      uSaturation: { value: 1.36 }, uContrast: { value: 1.42 }, uSharpen: { value: mobile ? 0 : 0.55 }, uVignette: { value: 0.3 }, uSeed: { value: 0 },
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
