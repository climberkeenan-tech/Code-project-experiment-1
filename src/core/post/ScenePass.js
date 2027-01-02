import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { LiveMirror, MIRROR_PARS, mirrorUniforms } from './LiveMirror.js';

/**
 * Draws the scene and then the light that surfaces can't show by themselves:
 *   - contact shading where things touch or crowd together
 *   - ground mist with sunbeams, cut out by the real shadow map
 *   - the street standing on its head in wet ground. Materials leave how wet a
 *     spot is in the picture's alpha, as 1 - wetness.
 *
 * All are worked out at half resolution from the depth buffer, smoothed
 * without bleeding across edges, and laid over the full-size picture. Only
 * the scene itself is multisampled; the passes after it don't need to be.
 */

const QUAD_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const DEPTH = /* glsl */ `
  uniform highp sampler2D tDepth;
  uniform float uLogFar; // log2(far + 1)
  // Distance along the view axis, undoing the logarithmic depth buffer.
  float viewDepth(vec2 uv) { return exp2(texture2D(tDepth, uv).r * uLogFar) - 1.0; }
`;

const MEASURE_FRAG = /* glsl */ `
  #include <packing>
  varying vec2 vUv;
  ${DEPTH}
  uniform vec2 uTan, uTexel; // half-angle tangents; 1 / half-res size
  uniform mat4 uCamera;      // view → world
  uniform sampler2D tShadow;
  uniform mat4 uShadowMatrix;
  uniform vec3 uCenter;      // planet centre
  uniform float uGround;     // distance from it to the ground nearby
  uniform vec3 uFog;         // density, height scale, reach
  uniform bool uBeams;

  vec3 viewPos(vec2 uv, float z) { return vec3((uv * 2.0 - 1.0) * uTan * z, -z); }

  float contact(vec3 p, float noise) {
    if (p.z < -400.0) return 1.0;
    vec3 r = viewPos(vUv + vec2(uTexel.x, 0.0), viewDepth(vUv + vec2(uTexel.x, 0.0))) - p;
    vec3 l = p - viewPos(vUv - vec2(uTexel.x, 0.0), viewDepth(vUv - vec2(uTexel.x, 0.0)));
    vec3 u = viewPos(vUv + vec2(0.0, uTexel.y), viewDepth(vUv + vec2(0.0, uTexel.y))) - p;
    vec3 d = p - viewPos(vUv - vec2(0.0, uTexel.y), viewDepth(vUv - vec2(0.0, uTexel.y)));
    vec3 n = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(d.z) ? u : d));
    // Reach grows with distance, so far trees still shade one another.
    float reach = max(0.75, -p.z * 0.035);
    vec2 size = min(vec2(reach) / (uTan * -p.z) * 0.5, vec2(0.16));
    float sum = 0.0;
    const int N = 11;
    for (int i = 0; i < N; i++) {
      float a = (float(i) + noise) * 2.39996;
      float rad = sqrt((float(i) + 0.5) / float(N));
      vec2 uv = vUv + vec2(cos(a), sin(a)) * rad * size;
      vec3 v = viewPos(uv, viewDepth(uv)) - p;
      float vv = dot(v, v);
      float fall = max(0.0, 1.0 - vv / (reach * reach));
      sum += fall * max(0.0, dot(v, n) / sqrt(vv + 1e-4) - 0.12);
    }
    return pow(clamp(1.0 - 2.1 * sum / float(N), 0.0, 1.0), 1.25);
  }

  void main() {
    float z = viewDepth(vUv);
    vec3 p = viewPos(vUv, z);
    vec2 cell = floor(gl_FragCoord.xy);
    float noise = fract(52.9829189 * fract(dot(cell, vec2(0.06711056, 0.00583715))));
    float ao = contact(p, noise * 6.28);

    // March through the mist, asking the shadow map which parts are sunlit.
    float lit = 0.0, mist = 0.0;
    if (uFog.x > 0.0) {
      vec3 eye = uCamera[3].xyz;
      vec3 ray = mat3(uCamera) * p;
      float len = length(ray);
      ray /= len;
      float reach = min(len, uFog.z);
      const int STEPS = 14;
      float through = 1.0;
      float before = 0.0;
      for (int i = 0; i < STEPS; i++) {
        float after = pow((float(i) + 1.0) / float(STEPS), 1.5);
        vec3 q = eye + ray * reach * mix(before, after, noise);
        float h = max(length(q - uCenter) - uGround, 0.0);
        float fogStep = 1.0 - exp(-uFog.x * exp(-h / uFog.y) * reach * (after - before));
        before = after;
        float sun = 1.0;
        if (uBeams) {
          vec3 s = (uShadowMatrix * vec4(q, 1.0)).xyz;
          if (all(greaterThan(s, vec3(0.0))) && all(lessThan(s, vec3(1.0)))) {
            sun = step(s.z - 0.0012, unpackRGBAToDepth(texture2D(tShadow, s.xy)));
          }
        }
        lit += through * fogStep * sun;
        mist += through * fogStep;
        through *= 1.0 - fogStep;
      }
    }
    gl_FragColor = vec4(lit, mist, ao, min(z, 60000.0));
  }
`;

const SMOOTH_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tMeasure;
  uniform vec2 uTexel;
  void main() {
    vec4 mid = texture2D(tMeasure, vUv);
    vec3 sum = vec3(0.0);
    float total = 0.0;
    for (int y = -2; y < 2; y++) for (int x = -2; x < 2; x++) {
      vec4 s = texture2D(tMeasure, vUv + (vec2(x, y) + 0.5) * uTexel);
      float w = 1.0 / (0.02 + abs(s.a - mid.a) / (mid.a + 0.1));
      sum += s.rgb * w;
      total += w;
    }
    gl_FragColor = vec4(sum / total, mid.a);
  }
`;

const REFLECT_FRAG = /* glsl */ `
  varying vec2 vUv;
  ${DEPTH}
  uniform sampler2D tScene;
  uniform vec2 uTan;
  uniform mat4 uCamera;
  uniform vec3 uPlanetCenter;
  ${MIRROR_PARS}
  vec2 seenAt(vec3 p) { return p.xy / (uTan * -p.z) * 0.5 + 0.5; }
  void main() {
    gl_FragColor = vec4(0.0);
    float wet = 1.0 - texture2D(tScene, vUv).a;
    float z = viewDepth(vUv);
    if (wet < 0.004 || z > 1200.0) return;
    vec3 p = vec3((vUv * 2.0 - 1.0) * uTan * z, -z);
    vec3 world = uCamera[3].xyz + mat3(uCamera) * p;
    vec3 n = normalize(world - uPlanetCenter) * mat3(uCamera);
    vec3 v = normalize(p);
    float noise = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
    float noise2 = fract(noise * 57.31);
    // Merely damp ground breaks the picture up, mostly lengthwise.
    float rough = clamp(1.15 - wet * 1.3, 0.0, 1.0);
    n = normalize(n + vec3(noise - 0.5, 0.0, noise2 - 0.5) * 0.05 * rough);
    vec3 r = reflect(v, n);
    float shine = 0.02 + 0.98 * pow(1.0 - clamp(-dot(v, n), 0.0, 1.0), 5.0);
    vec3 col = mirrorLevel(world, mat3(uCamera) * r, 0.5 + 4.0 * rough);

    float before = 0.0, t = 0.12 * (1.0 + 0.27 * noise), found = 0.0;
    vec2 uv = vUv;
    for (int i = 0; i < 30; i++) {
      vec3 q = p + r * t;
      if (q.z > -0.15) break;
      uv = seenAt(q);
      if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) break;
      float gap = -q.z - viewDepth(uv);
      if (gap > 0.0 && gap < 0.25 + (t - before) * 1.4) {
        float a = before, b = t;
        for (int k = 0; k < 5; k++) {
          float m = (a + b) * 0.5;
          vec3 c = p + r * m;
          if (-c.z > viewDepth(seenAt(c))) b = m; else a = m;
        }
        uv = seenAt(p + r * b);
        found = 1.0;
        break;
      }
      before = t;
      t *= 1.27;
    }
    vec2 edge = min(uv, 1.0 - uv);
    found *= smoothstep(0.0, 0.06, min(edge.x, edge.y));
    col = mix(col, min(texture2D(tScene, uv).rgb, vec3(12.0)), found);
    gl_FragColor = vec4(col * shine, 1.0);
  }
`;

const LAY_FRAG = /* glsl */ `
  varying vec2 vUv;
  ${DEPTH}
  uniform sampler2D tScene, tMeasure, tReflect;
  uniform bool uWetOn;
  uniform vec2 uTexel, uTan;
  uniform mat4 uCamera;
  uniform vec3 uSunDir, uMistSun, uMistSky;
  uniform float uContact;
  void main() {
    vec4 color = texture2D(tScene, vUv);
    float z = min(viewDepth(vUv), 60000.0);
    // Take the half-size samples that lie at this pixel's own depth.
    vec2 base = (floor(vUv / uTexel - 0.5) + 0.5) * uTexel;
    vec2 f = fract(vUv / uTexel - 0.5);
    vec3 m = vec3(0.0);
    float total = 0.0;
    for (int i = 0; i < 4; i++) {
      vec2 o = vec2(float(i & 1), float(i >> 1));
      vec4 s = texture2D(tMeasure, base + o * uTexel);
      vec2 b = mix(1.0 - f, f, o);
      float w = (b.x * b.y + 0.001) / (0.01 + abs(s.a - z) / (z + 0.1));
      m += s.rgb * w;
      total += w;
    }
    m /= total;
    float bright = dot(color.rgb, vec3(0.2126, 0.7152, 0.0722));
    float ao = mix(1.0, m.b, uContact * (1.0 - 0.6 * smoothstep(0.25, 1.2, bright)));
    vec3 ray = normalize(mat3(uCamera) * vec3((vUv * 2.0 - 1.0) * uTan, -1.0));
    float c = dot(ray, uSunDir);
    float phase = 0.35 + 0.64 / pow(1.36 - 1.2 * c, 1.5) * 0.42;
    color.rgb *= ao;
    float wet = 1.0 - color.a;
    if (uWetOn && wet > 0.004 && z < 1200.0) color.rgb += texture2D(tReflect, vUv).rgb * wet;
    color.rgb = color.rgb * (1.0 - m.g) + uMistSun * phase * m.r + uMistSky * m.g;
    gl_FragColor = vec4(color.rgb, 1.0);
  }
`;

const COPY_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tScene;
  void main() { gl_FragColor = texture2D(tScene, vUv); }
`;

const quad = (fragmentShader, uniforms) => new FullScreenQuad(new THREE.ShaderMaterial({
  vertexShader: QUAD_VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
}));

export class ScenePass extends Pass {
  /**
   * @param {THREE.Scene} scene
   * @param {THREE.PerspectiveCamera} camera
   * @param {{ samples: number, effects: boolean }} o
   */
  constructor(scene, camera, { samples, effects }) {
    super();
    this.scene = scene;
    this.camera = camera;
    /** Contact shading and mist; off on phones, whose GPUs can't spare it. */
    this.effects = effects;
    this.target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples });
    if (effects) {
      this.target.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
    }
    const half = () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
    this.measured = half();
    this.smoothed = half();
    this.reflected = half();
    /** What shiny things see around them; null where the GPU can't spare it. */
    this.mirror = effects ? new LiveMirror(scene, camera) : null;

    const shared = {
      tDepth: { value: this.target.depthTexture ?? null },
      uLogFar: { value: Math.log2(camera.far + 1) },
      uTexel: { value: new THREE.Vector2() },
      uTan: { value: new THREE.Vector2() },
      uCamera: { value: camera.matrixWorld },
    };
    /** Written by the Sun system each frame. */
    this.air = {
      uCenter: { value: new THREE.Vector3() }, uGround: { value: 0 }, uFog: { value: new THREE.Vector3(0, 8, 75) },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uMistSun: { value: new THREE.Color() }, uMistSky: { value: new THREE.Color() },
      uContact: { value: 0.85 },
    };
    /** @type {THREE.DirectionalLight|null} the light whose shadow map carves the beams */
    this.sunLight = null;
    this._measure = quad(MEASURE_FRAG, {
      ...shared, ...this.air, tShadow: { value: null }, uShadowMatrix: { value: new THREE.Matrix4() }, uBeams: { value: false },
    });
    this._smooth = quad(SMOOTH_FRAG, { ...shared, tMeasure: { value: this.measured.texture } });
    this._lay = quad(LAY_FRAG, { ...shared, ...this.air, tScene: { value: this.target.texture }, tMeasure: { value: this.smoothed.texture }, tReflect: { value: this.reflected.texture }, uWetOn: { value: false } });
    this._reflect = quad(REFLECT_FRAG, { ...shared, ...mirrorUniforms, uPlanetCenter: this.air.uCenter, tScene: { value: this.target.texture } });
    this._copy = quad(COPY_FRAG, { tScene: { value: this.target.texture } });
    this._shared = shared;
  }

  setSize(width, height) {
    this.target.setSize(width, height);
    const w = Math.max(1, Math.ceil(width / 2));
    const h = Math.max(1, Math.ceil(height / 2));
    this.measured.setSize(w, h);
    this.smoothed.setSize(w, h);
    this.reflected.setSize(w, h);
    this._shared.uTexel.value.set(1 / w, 1 / h);
  }

  render(renderer, writeBuffer) {
    this.mirror?.render(renderer);
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(this.scene, this.camera);
    if (this.effects) {
      const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
      this._shared.uTan.value.set(tan * this.camera.aspect, tan);
      const u = this._measure.material.uniforms;
      const shadow = this.sunLight?.shadow;
      u.uBeams.value = !!shadow?.map;
      if (shadow?.map) {
        u.tShadow.value = shadow.map.texture;
        u.uShadowMatrix.value = shadow.matrix;
      }
      renderer.setRenderTarget(this.measured);
      this._measure.render(renderer);
      renderer.setRenderTarget(this.smoothed);
      this._smooth.render(renderer);
      const wet = mirrorUniforms.uMirrorAt.value.w > 0;
      this._lay.material.uniforms.uWetOn.value = wet;
      if (wet) {
        renderer.setRenderTarget(this.reflected);
        this._reflect.render(renderer);
      }
    }
    renderer.setRenderTarget(writeBuffer);
    (this.effects ? this._lay : this._copy).render(renderer);
  }

  dispose() {
    this.mirror?.dispose();
    for (const rt of [this.target, this.measured, this.smoothed, this.reflected]) rt.dispose();
    for (const q of [this._measure, this._smooth, this._reflect, this._lay, this._copy]) { q.material.dispose(); q.dispose(); }
  }
}
