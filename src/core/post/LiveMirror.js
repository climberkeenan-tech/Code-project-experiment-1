import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

/**
 * What the world around the camera looks like, kept in a small cube map and
 * refreshed one side at a time. Paint, glass and visors mirror it, and its
 * blurred levels are the light that nearby walls, streets and sky throw on
 * everything: a sunlit façade warms the shade across the road.
 *
 * Only meshes given to `showInMirror` appear in it: ground, sky, buildings.
 * Off in space and on phones, where materials fall back on a plain sky.
 */

const LAYER = 3;
const SIZE = 128;
const SIDES = [
  [[1, 0, 0], [0, 1, 0]], [[-1, 0, 0], [0, 1, 0]], [[0, 1, 0], [0, 0, -1]],
  [[0, -1, 0], [0, 0, 1]], [[0, 0, 1], [0, 1, 0]], [[0, 0, -1], [0, 1, 0]],
];

const blank = new THREE.WebGLCubeRenderTarget(1);

export const mirrorUniforms = {
  tLiveMirror: { value: blank.texture },
  /** Where the camera stood, from the planet's centre; w: 1 while it is on. */
  uMirrorAt: { value: new THREE.Vector4(0, 0, 0, 0) },
};

/** The planet it was taken on, for materials that have no haze uniforms. */
export const mirrorCenter = { value: new THREE.Vector3() };

/** Needs `uPlanetCenter`. */
export const MIRROR_PARS = /* glsl */ `
  uniform samplerCube tLiveMirror;
  uniform vec4 uMirrorAt;
  // 1 close to where the mirror was taken, 0 where it no longer holds.
  float mirrorHolds(vec3 p) {
    return uMirrorAt.w * smoothstep(170.0, 50.0, distance(p - uPlanetCenter, uMirrorAt.xyz));
  }
  vec3 mirrorLevel(vec3 p, vec3 dir, float level) {
    vec3 off = p - uPlanetCenter - uMirrorAt.xyz;
    off *= min(1.0, 10.0 / max(length(off), 0.01));
    return min(textureLod(tLiveMirror, off + dir * 26.0, level).rgb, vec3(9.0));
  }
  // Seen in a surface of the given roughness.
  vec3 mirrorAt(vec3 p, vec3 dir, float rough) {
    return mirrorLevel(p, dir, clamp(log2(rough * rough * 130.0 + 1.0), 0.0, 6.4));
  }
  // Share of it that comes back: facing, rough, colour seen head-on.
  vec3 mirrorShare(float face, float rough, vec3 f0) {
    vec4 r = rough * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
    float a = min(r.x * r.x, exp2(-9.28 * face)) * r.x + r.y;
    vec2 ab = vec2(-1.04, 1.04) * a + r.zw;
    return f0 * ab.x + ab.y;
  }
`;

/** Let a mesh be seen in the mirror. */
export function showInMirror(mesh) {
  mesh.layers.enable(LAYER);
  return mesh;
}

export class LiveMirror {
  /** @param {THREE.Scene} scene @param {THREE.PerspectiveCamera} eye */
  constructor(scene, eye) {
    this.scene = scene;
    this.eye = eye;
    this.cube = new THREE.WebGLCubeRenderTarget(SIZE, {
      type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, depthBuffer: false,
    });
    this.shot = new THREE.WebGLRenderTarget(SIZE, SIZE, { type: THREE.HalfFloatType });
    this.camera = new THREE.PerspectiveCamera(-90, 1, 0.3, 200_000);
    this.camera.layers.set(LAYER);
    this._side = 0;
    this._tick = 0;
    this._was = new THREE.Vector3(1e9, 0, 0);
    this._at = new THREE.Vector3();
    this._lay = new FullScreenQuad(new THREE.ShaderMaterial({
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: 'varying vec2 vUv; uniform sampler2D tShot; uniform float uNew; void main() { gl_FragColor = vec4(min(texture2D(tShot, vUv).rgb, vec3(40.0)), uNew); }',
      uniforms: { tShot: { value: this.shot.texture }, uNew: { value: 1 } },
      transparent: true, depthTest: false, depthWrite: false,
    }));
    /** Centre of the planet whose ground is near, or null. */
    this.planetCenter = null;
  }

  /** Call once a frame, before the scene is drawn. */
  render(renderer) {
    const u = mirrorUniforms;
    if (!this.planetCenter) {
      u.uMirrorAt.value.w = 0;
      this._was.set(1e9, 0, 0);
      return;
    }
    mirrorCenter.value.copy(this.planetCenter);
    const at = this._at.copy(this.eye.position).sub(this.planetCenter);
    const moved = at.distanceTo(this._was);
    const fresh = moved > 30 || u.uMirrorAt.value.w === 0;
    this._was.copy(at);
    // Standing still, every third frame will do.
    if (!fresh && moved < 0.12 && ++this._tick % 3) return;

    const auto = renderer.shadowMap.autoUpdate;
    const target = renderer.getRenderTarget();
    renderer.shadowMap.autoUpdate = false;
    if (fresh) {
      this.scene.traverse((o) => { if (o.isLight) o.layers.enable(LAYER); });
      u.uMirrorAt.value.w = 0;
      for (let i = 0; i < 6; i++) this._take(renderer, i, 1);
    } else {
      this._take(renderer, this._side, 0.45);
      this._side = (this._side + 1) % 6;
    }
    u.tLiveMirror.value = this.cube.texture;
    u.uMirrorAt.value.set(at.x, at.y, at.z, 1);
    renderer.shadowMap.autoUpdate = auto;
    renderer.setRenderTarget(target);
  }

  _take(renderer, side, share) {
    const [dir, up] = SIDES[side];
    const cam = this.camera;
    cam.position.copy(this.eye.position);
    cam.up.fromArray(up);
    cam.lookAt(cam.position.x + dir[0], cam.position.y + dir[1], cam.position.z + dir[2]);
    cam.updateMatrixWorld();
    renderer.setRenderTarget(this.shot);
    renderer.clear();
    renderer.render(this.scene, cam);
    this._lay.material.uniforms.uNew.value = share;
    const clear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.cube, side);
    this._lay.render(renderer);
    renderer.autoClear = clear;
  }

  dispose() {
    this.cube.dispose();
    this.shot.dispose();
    this._lay.material.dispose();
    this._lay.dispose();
  }
}
