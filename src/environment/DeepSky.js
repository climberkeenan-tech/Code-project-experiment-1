import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

/**
 * The galaxy behind everything: a Milky Way with a bright core, dust lanes
 * and star clouds, and a handful of glowing nebulas.
 *
 * It is painted once by the GPU into a cube map, one face per frame while the
 * title screen is up, and costs a single texture read per pixel after that.
 * The cube stores square roots, so eight bits are enough for its dark tones.
 */

/** North pole of the galaxy; Starfield's dense band lies on the same plane. */
export const GALAXY_NORTH = new THREE.Vector3(0.35, 0.85, 0.4).normalize();

const PAINT_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform vec3 uRight, uUp, uForward, uNorth;
  uniform float uSize;

  float hash(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.x + p.y) * p.z);
  }
  float noise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
  float fbm(vec3 p) {
    float s = 0.0, a = 0.5;
    for (int i = 0; i < 6; i++) { s += a * noise(p); p = p.yzx * 2.03 + 17.1; a *= 0.5; }
    return s;
  }
  // Thin bright creases, like the edges of blown gas.
  float ridges(vec3 p) {
    float s = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++) { float n = 1.0 - abs(noise(p) * 2.0 - 1.0); s += a * n * n; p = p.zxy * 2.11 + 9.7; a *= 0.5; }
    return s;
  }
  vec3 nebula(vec3 d, vec3 at, float size, vec3 warm, vec3 cool, float seed) {
    float away = acos(clamp(dot(d, at), -1.0, 1.0)) / size;
    if (away > 1.6) return vec3(0.0);
    vec3 p = d * (2.2 / size) + seed;
    vec3 q = p + 1.5 * vec3(fbm(p), fbm(p + 5.2), fbm(p + 9.1));
    float gas = smoothstep(0.42, 0.86, fbm(q)) + 0.55 * ridges(q * 0.9 + 3.0) * smoothstep(0.38, 0.6, fbm(q + 2.0));
    float dark = smoothstep(0.5, 0.72, fbm(q * 1.7 + 21.0));
    float edge = exp(-away * away * 2.6 * (0.7 + 0.9 * fbm(p * 0.8 + 31.0)));
    vec3 tint = mix(cool, warm, smoothstep(0.25, 0.75, fbm(p * 1.3 + 40.0) + 0.45 - away * 0.35));
    return tint * gas * edge * (1.0 - 0.8 * dark) + vec3(1.0, 0.92, 0.86) * 0.35 * gas * exp(-away * away * 16.0);
  }

  void main() {
    vec2 uv = vUv * 2.0 - 1.0;
    vec3 d = normalize(uForward + uRight * uv.x + uUp * uv.y);
    vec3 east = normalize(cross(vec3(0.0, 0.0, 1.0), uNorth));
    float lat = dot(d, uNorth);
    float core = max(dot(normalize(d - uNorth * lat), east), 0.0);
    core = pow(core, 5.0);

    // The disc of the galaxy, frayed along its edges.
    vec3 wob = vec3(fbm(d * 2.6 + 3.0), fbm(d * 2.6 + 13.0), fbm(d * 2.6 + 23.0)) - 0.5;
    float l = lat + wob.x * 0.16;
    float width = 0.115 + 0.13 * core;
    float band = exp(-l * l / (width * width));
    float clouds = smoothstep(0.24, 0.78, fbm(d * 5.5 + wob * 2.4));
    float glow = band * (0.28 + 0.9 * core) * (0.35 + 1.1 * clouds);
    // Dust in front of it, thickest along the middle.
    float lane = exp(-pow((l + 0.012) / 0.06, 2.0));
    float dust = smoothstep(0.4, 0.68, fbm(d * 7.0 + wob * 3.5 + 50.0)) * (0.35 + 0.65 * lane);
    dust = max(dust, lane * smoothstep(0.34, 0.55, fbm(d * 11.0 + wob * 4.0 + 70.0)) * 0.9);
    vec3 c = mix(vec3(0.5, 0.6, 0.86), vec3(1.0, 0.78, 0.53), clamp(core * 1.1 + clouds * 0.25, 0.0, 1.0)) * glow * 0.15;
    c *= mix(vec3(1.0), vec3(0.16, 0.1, 0.07), clamp(dust, 0.0, 1.0));

    // Stars too faint to draw one by one, thick in the band.
    vec3 cell = floor(d * uSize * 0.5);
    float h = hash(cell + 7.0);
    float chance = 0.004 + 0.085 * glow * (1.0 - 0.85 * dust);
    c += mix(vec3(1.0, 0.8, 0.62), vec3(0.72, 0.84, 1.0), hash(cell + 91.0)) * step(1.0 - chance, h) * (0.03 + 0.2 * pow(hash(cell + 51.0), 5.0));

    // Nebulas: hydrogen red, oxygen teal, and blue where dust mirrors stars.
    c += nebula(d, normalize(vec3(-0.45, 0.22, -0.86)), 0.42, vec3(0.85, 0.2, 0.27), vec3(0.11, 0.38, 0.5), 3.0) * 0.2;
    c += nebula(d, normalize(vec3(0.82, -0.3, 0.42)), 0.34, vec3(0.9, 0.42, 0.17), vec3(0.36, 0.16, 0.5), 27.0) * 0.17;
    c += nebula(d, normalize(vec3(-0.7, -0.5, 0.5)), 0.5, vec3(0.2, 0.32, 0.8), vec3(0.06, 0.42, 0.46), 61.0) * 0.13;
    c += nebula(d, normalize(vec3(0.35, 0.72, 0.6)), 0.3, vec3(0.75, 0.24, 0.5), vec3(0.18, 0.3, 0.72), 88.0) * 0.14;
    c += vec3(0.0011, 0.0014, 0.0024);
    gl_FragColor = vec4(sqrt(c), 1.0);
  }
`;

const SKY_VERT = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    #include <logdepthbuf_vertex>
    // This far out, rounding would clip whole triangles at the far plane. The
    // real depth is written per pixel, so any z inside the view will do.
    gl_Position.z = 0.0;
  }
`;

const SKY_FRAG = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  varying vec3 vDir;
  uniform samplerCube uSky;
  uniform float uGain;
  void main() {
    #include <logdepthbuf_fragment>
    vec3 c = textureCube(uSky, vDir).rgb;
    gl_FragColor = vec4(c * c * uGain, 1.0);
  }
`;

/** Right, up and forward of each cube face, in WebGL's layout. */
const FACES = [
  [[0, 0, -1], [0, -1, 0], [1, 0, 0]], [[0, 0, 1], [0, -1, 0], [-1, 0, 0]],
  [[1, 0, 0], [0, 0, 1], [0, 1, 0]], [[1, 0, 0], [0, 0, -1], [0, -1, 0]],
  [[1, 0, 0], [0, -1, 0], [0, 0, 1]], [[-1, 0, 0], [0, -1, 0], [0, 0, -1]],
];

export class DeepSky {
  /** @param {import('../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;
    const size = game.engine.isMobile ? 512 : 1024;
    this.target = new THREE.WebGLCubeRenderTarget(size, { generateMipmaps: false, minFilter: THREE.LinearFilter, depthBuffer: false });
    this._painter = new FullScreenQuad(new THREE.ShaderMaterial({
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: PAINT_FRAG,
      uniforms: {
        uRight: { value: new THREE.Vector3() }, uUp: { value: new THREE.Vector3() }, uForward: { value: new THREE.Vector3() },
        uNorth: { value: GALAXY_NORTH }, uSize: { value: size },
      },
      depthTest: false, depthWrite: false, toneMapped: false,
    }));
    this._painted = 0;

    this.material = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      uniforms: { uSky: { value: this.target.texture }, uGain: { value: 1 } },
      side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1.45e6, 32, 20), this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -101; // behind the stars
    this.mesh.visible = false;
    game.engine.scene.add(this.mesh);
    game.origin.onShift((delta) => this.mesh.position.sub(delta));
  }

  /** Paint the next face of the cube. */
  _paint() {
    const { renderer } = this.game.engine;
    const u = this._painter.material.uniforms;
    const [right, up, forward] = FACES[this._painted];
    u.uRight.value.fromArray(right);
    u.uUp.value.fromArray(up);
    u.uForward.value.fromArray(forward);
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target, this._painted);
    this._painter.render(renderer);
    renderer.setRenderTarget(before);
    if (++this._painted === FACES.length) {
      this._painter.material.dispose();
      this._painter.dispose();
    }
  }

  update() {
    if (this._painted < FACES.length) return this._paint();
    // Washed out by a bright sky, like the stars.
    const gain = Math.max(0, 1 - (this.game.sun?.daylight ?? 0) * 1.3);
    this.mesh.visible = gain > 0.01;
    this.material.uniforms.uGain.value = gain;
    this.mesh.position.copy(this.game.engine.camera.position);
  }
}
