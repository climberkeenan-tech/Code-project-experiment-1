import * as THREE from 'three';
import { SCAN, SCAN_PARS, scanUniforms } from '../world/city/cityScans.js';
import { MIRROR_PARS, mirrorCenter, mirrorUniforms } from '../core/post/LiveMirror.js';

/**
 * Makes a ship's hull hold up close to. The models' own pictures are soft and
 * read as poured metal; over them go painted plates cut by seams, rivets,
 * the scratches and dull patches of a photo-scanned steel sheet, and dirt in
 * the joints. Near a planet the hull mirrors what is really around it.
 */

const PARS = /* glsl */ `
  varying vec3 vHull;
  varying vec3 vHullN;
  uniform float uPlate;
  uniform vec3 uPlanetCenter;
  float hash1h(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash1h(i), hash1h(i + vec2(1.0, 0.0)), f.x), mix(hash1h(i + vec2(0.0, 1.0)), hash1h(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  ${SCAN_PARS}
  ${MIRROR_PARS}
  // Distance to the nearest seam (metres), which side it lies on, a number for the plate.
  vec4 plates(vec2 m) {
    float row = floor(m.y / uPlate);
    float wide = uPlate * (1.2 + 1.3 * hash1h(vec2(row, 3.0)));
    float x = m.x / wide + hash1h(vec2(row, 7.0));
    vec2 f = vec2(fract(x) * wide, m.y - row * uPlate);
    vec2 e = vec2(f.x < wide * 0.5 ? f.x : f.x - wide, f.y < uPlate * 0.5 ? f.y : f.y - uPlate);
    bool side = abs(e.x) < abs(e.y);
    return vec4(side ? abs(e.x) : abs(e.y), side ? sign(e.x) : 0.0, side ? 0.0 : sign(e.y), hash1h(vec2(floor(x), row)));
  }
  float hullRough, hullDirt;
  vec2 hullLean, hullM;
`;

const PLATES = /* glsl */ `
  {
    vec3 w = abs(normalize(vHullN));
    vec2 m = w.y > w.x && w.y > w.z ? vHull.zx : w.x > w.z ? vHull.zy : vHull.xy;
    hullM = m;
    float foot = max(length(dFdx(vHull)), length(dFdy(vHull)));
    vec4 p = plates(m);
    float gap = uPlate * 0.006;
    float seen = 1.0 - smoothstep(gap * 1.6, gap * 7.0, foot);
    float seam = (1.0 - smoothstep(gap * 0.5, gap * 0.5 + max(gap, foot), p.x)) * seen;
    // Rivets along the seams.
    float pitch = uPlate * 0.11;
    vec2 along = vec2((abs(p.y) > 0.5 ? m.y : m.x), p.x - gap * 4.0);
    vec2 r = vec2((fract(along.x / pitch) - 0.5) * pitch, along.y);
    float rivet = (1.0 - smoothstep(gap * 0.9, gap * 0.9 + max(foot, gap * 0.5), length(r))) * (1.0 - smoothstep(gap * 0.5, gap * 2.0, foot));
    Scan k = scanLoose(${SCAN.metal}, m / uPlate * 0.9);
    // Plates were painted on different days.
    float coat = 0.9 + 0.2 * p.w;
    float dirt = smoothstep(uPlate * 0.16, 0.0, p.x) * (0.25 + 0.5 * vnoise(m / uPlate * 7.0)) * seen;
    hullDirt = dirt;
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1))), 0.25);
    diffuseColor.rgb *= mix(vec3(1.0), k.detail, 0.6) * coat * (1.0 - 0.45 * dirt) * (1.0 - 0.5 * seam) * (1.0 - 0.18 * rivet);
    hullRough = k.rough;
    hullLean = k.bump * 0.4 + vec2(p.y, p.z) * seam * 0.45 + r / max(gap, 1e-4) * rivet * 0.35;
  }
`;

/**
 * @param {THREE.MeshStandardMaterial} m
 * @param {number} scale metres per unit of the mesh
 * @param {number} length of the ship, metres
 */
export function dressHull(m, scale, length) {
  const own = { uHullScale: { value: scale }, uPlate: { value: THREE.MathUtils.clamp(length / 16, 0.55, 9) }, uPlanetCenter: mirrorCenter };
  m.userData.hull = [scale, length];
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, own, scanUniforms, mirrorUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHull;\nvarying vec3 vHullN;\nvarying vec3 vHullAt;\nuniform float uHullScale;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHull = position * uHullScale;\nvHullN = normal;\nvHullAt = (modelMatrix * vec4(position, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <clipping_planes_pars_fragment>', `#include <clipping_planes_pars_fragment>\nvarying vec3 vHullAt;\n${PARS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${PLATES}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = clamp(0.46 + roughnessFactor * 0.3 + (hullRough - 0.5) * 0.4 + hullDirt * 0.25, 0.4, 0.95);`)
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= 0.18; // painted, not bare')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = scanLean(normal, hullM, hullLean);')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        {
          float held = uMirrorAt.w * smoothstep(400.0, 120.0, distance(vHullAt - uPlanetCenter, uMirrorAt.xyz));
          if (held > 0.0) {
            vec3 v = normalize(vHullAt - cameraPosition);
            vec3 n = inverseTransformDirection(normal, viewMatrix);
            float rough = clamp(material.roughness + length(fwidth(n)) * 0.5, 0.0, 1.0);
            reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, mirrorAt(vHullAt, reflect(v, n), rough)
              * mirrorShare(clamp(-dot(v, n), 0.0, 1.0), rough, mix(vec3(0.04), diffuseColor.rgb, metalnessFactor)), held);
          }
        }`);
  };
  m.customProgramCacheKey = () => 'ship-hull';
  m.needsUpdate = true;
}
