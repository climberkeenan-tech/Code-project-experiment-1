import * as THREE from 'three';
import { applyAtmosphericHaze } from '../hazeShader.js';
import { SKY_MIRROR } from './cityLight.js';

/**
 * Materials for the city's three big meshes.
 *
 *   walls   façades drawn from metres: panes with their own slight tilt that
 *           mirror the sky and the skyline, and behind them furnished rooms
 *           worked out per pixel, lit after dark
 *   solid   concrete, steel and everything else that isn't a window
 *   street  asphalt with its markings, kerbs, slabs
 */

const NOISE = /* glsl */ `
  float hash1(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  vec3 hash3(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yxz + 33.33); return fract((q.xxy + q.yzz) * q.zyx); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash1(i), hash1(i + vec2(1, 0)), f.x), mix(hash1(i + vec2(0, 1)), hash1(i + vec2(1, 1)), f.x), f.y);
  }
  float fbm2(vec2 p) { return vnoise(p) * 0.55 + vnoise(p * 2.3 + 7.1) * 0.28 + vnoise(p * 5.1 + 3.7) * 0.17; }
  // How much of a pixel w wide lies between a and b of a repeating unit.
  float band(float x, float a, float b, float w) {
    float k = clamp((x - a) / max(w, 1e-4) + 0.5, 0.0, 1.0) * clamp((b - x) / max(w, 1e-4) + 0.5, 0.0, 1.0);
    return mix(k, b - a, smoothstep(0.4, 1.0, w));
  }
`;

const WALL_FRAG = /* glsl */ `
  varying vec2 vWallUv;
  varying vec4 vWall;   // seed, pane width, storey height, mullion share
  varying vec4 vGlass;  // spandrel share, mirror strength, style, share lit at night
  uniform vec3 uGlassTint, uNeon[5];
  uniform float uNight;
  float wallGlass;
  vec3 wallNormal;
  ${NOISE}
  ${SKY_MIRROR}

  // A room seen through a pane. p: where the eye's ray meets the glass, in
  // metres from the room's lower left; d: the ray, z going in.
  vec3 room(vec3 size, vec2 p, vec3 d, vec2 id, float lit, vec3 skyAmb) {
    vec3 t3 = (vec3(d.x > 0.0 ? size.x : 0.0, d.y > 0.0 ? size.y : 0.0, size.z) - vec3(p, 0.0)) / (d + vec3(equal(d, vec3(0.0))) * 1e-5);
    float t = max(0.0, min(t3.x, min(t3.y, t3.z)));
    vec3 at = vec3(p, 0.0) + d * t;
    vec3 h = hash3(id + 3.7);
    vec3 paint = mix(vec3(0.62, 0.58, 0.52), vec3(0.32 + h.x * 0.45, 0.34 + h.y * 0.36, 0.34 + h.z * 0.42), step(0.45, h.z));
    vec3 col = paint;
    float lamp = 0.0;
    if (t == t3.y) {
      if (d.y > 0.0) {
        col = vec3(0.72);
        vec2 q = abs(fract(at.xz / vec2(1.8, 1.6)) - 0.5);
        lamp = step(q.x, 0.34) * step(q.y, 0.09);
      } else col = mix(vec3(0.16, 0.11, 0.075), vec3(0.2, 0.21, 0.23), step(0.5, h.y));
    } else if (t == t3.z) {
      // Against the back wall: desks and shelves, screens, a door.
      float desk = step(at.y, 1.05) * step(0.25, hash1(floor(at.xx / 1.3) + id));
      float shelf = step(0.72, hash1(floor(vec2(at.x / 0.9, 0.0)) + id * 1.7)) * step(at.y, 2.3);
      col = mix(col, vec3(0.13, 0.1, 0.08) + 0.12 * hash1(floor(at.xy / vec2(0.3, 0.36)) + id), max(desk, shelf));
      float screen = step(0.8, hash1(floor(vec2(at.x / 1.3, 9.0)) + id)) * step(1.05, at.y) * step(at.y, 1.55) * step(abs(fract(at.x / 1.3) - 0.5), 0.22);
      lamp = screen * 0.35;
    }
    if (size.z > 6.0) {
      // A shop: bright back wall with shelves of goods, a counter, stands in the window.
      vec3 tint = h * 0.5 + 0.25;
      if (t == t3.z || (t == t3.x && d.y <= 0.0)) {
        float along = t == t3.z ? at.x : at.z;
        vec2 g = vec2(along / 0.34, at.y / 0.46);
        float shelf = step(0.16, fract(g.y)) * step(0.1, fract(g.x)) * step(at.y, 2.6) * step(0.3, at.y);
        vec3 goods = hash3(floor(g) + id) * 0.75 + 0.06;
        col = mix(vec3(0.5, 0.46, 0.4) * (0.5 + tint), goods, shelf * step(0.25, h.y));
        lamp = step(2.75, at.y) * step(at.y, 3.25) * step(abs(along - (t == t3.z ? size.x : size.z) * 0.5), 1.3) * 0.5;
      } else if (d.y <= 0.0) col = mix(vec3(0.3, 0.22, 0.15), vec3(0.36), step(0.5, h.x)) * (0.8 + 0.2 * step(0.5, fract(dot(floor(at.xz / 0.8), vec2(0.5)))));
      // Things on show just behind the glass.
      float ts = 0.9 / d.z;
      vec2 s = vec2(p.x + d.x * ts, p.y + d.y * ts);
      float slot = floor(s.x / 1.05);
      vec3 k = hash3(vec2(slot, 4.0) + id);
      float hgt = 0.55 + k.x * 1.25;
      float body = step(abs(fract(s.x / 1.05) - 0.5), 0.2 + 0.1 * k.y) * step(s.y, hgt) * step(0.0, s.x) * step(s.x, size.x);
      float head = step(length(vec2((fract(s.x / 1.05) - 0.5) * 1.05, s.y - hgt - 0.16)), 0.13) * step(0.75, hgt);
      if (ts < t && max(body, head) > 0.5 && k.z > 0.35) {
        col = s.y < 0.32 ? vec3(0.55) : mix(hash3(vec2(slot, 8.0) + id) * 0.8, vec3(0.5), head);
        at.z = 0.9;
        lamp = 0.0;
      }
    }
    float deep = at.z / size.z;
    vec3 day = skyAmb * exp(-at.z * 0.5) * 0.42;
    vec3 warm = mix(vec3(1.0, 0.72, 0.42), mix(vec3(1.0, 0.9, 0.76), vec3(0.72, 0.88, 1.0), step(0.75, h.x)), step(0.4, h.y));
    vec3 glow = warm * lit * (0.34 + 0.3 * at.y / size.y);
    return col * (day + glow) + warm * lamp * lit * 1.7 + vec3(deep * 0.0);
  }

  // What a pane mirrors when it doesn't see open sky: the towers opposite.
  vec3 skylineMirror(vec3 r, vec3 above, float high, vec3 skyAmb) {
    float h = dot(r, above);
    vec3 side = normalize(cross(above, vec3(0.31, 0.83, 0.46)));
    float az = atan(dot(r, side), dot(r, cross(above, side)));
    float col = floor(az * 7.0);
    float tall = (0.1 + 0.95 * hash1(vec2(col, floor(vWall.x)))) * exp(-high / 75.0);
    float mass = smoothstep(tall + 0.05, tall - 0.05, h) * (1.0 - 0.55 * smoothstep(250.0, 900.0, distance(vHazeWorldPos, cameraPosition)));
    vec3 sky = skyMirror(r, above);
    vec2 q = vec2(az * 60.0, h * 42.0);
    float calm = 1.0 - smoothstep(0.15, 0.6, max(fwidth(h) * 42.0, length(fwidth(r)) * 40.0));
    float win = mix(0.4, step(0.35, fract(q.x)) * step(0.4, fract(q.y)), calm);
    vec3 tower = mix(skyAmb, uHazeSun * uHazeLow, 0.35) * (0.26 + 0.24 * hash1(vec2(col, 5.0))) * (1.0 - 0.4 * win)
      + vec3(1.0, 0.74, 0.46) * uNight * win * 0.07;
    return mix(sky, tower, mass);
  }
`;

const WALL_MAIN = /* glsl */ `
  float shop = step(vWallUv.y, 4.8) * step(0.5, vGlass.w);
  float storey = mix(vWall.z, 4.8, shop);
  float pane = mix(vWall.y, 4.2, shop);
  vec2 m = vec2(vWallUv.x, vWallUv.y - mix(4.8 * step(0.5, vGlass.w), 0.0, shop));
  vec2 size = vec2(pane, storey);
  vec2 cell = floor(m / size);
  vec2 f = fract(m / size);
  vec2 fw = fwidth(vWallUv) / size;
  float style = vGlass.z;
  float mull = mix(vWall.w, 0.08, shop);
  float span = mix(vGlass.x, 0.1, shop);
  float top = mix(0.06, 0.2, shop);
  float gx = band(f.x, mull * 0.5, 1.0 - mull * 0.5, fw.x);
  float gy = band(f.y, span, 1.0 - top, fw.y);
  wallGlass = gx * gy;
  float curtain = step(0.26, vGlass.y) * (1.0 - shop); // spandrels are glass too
  float near = 1.0 - smoothstep(0.1, 0.45, max(fw.x, fw.y));
  float seed = floor(vWall.x);
  vec3 above = normalize(vHazeWorldPos - uPlanetCenter);
  vec3 wallColor = vColor;
  float grime = fbm2(vWallUv * vec2(0.11, 0.05) + seed) * 0.5 + fbm2(vWallUv * vec2(1.3, 0.16) + seed) * 0.5;
  wallColor *= 0.8 + 0.32 * grime;
  // Joints between cladding panels.
  vec2 joint = abs(fract(m / (size * vec2(0.5, 1.0))) - 0.5);
  wallColor *= 1.0 - 0.3 * near * max(smoothstep(0.485, 0.495, joint.x), smoothstep(0.49, 0.497, joint.y));
  if (style > 4.5) { // diagonal bracing over the glass
    vec2 q = vWallUv / vec2(vWall.y * 6.0, vWall.z * 6.0);
    float e = min(abs(fract(q.x + q.y) - 0.5), abs(fract(q.x - q.y) - 0.5));
    float fq = fwidth(q.x + q.y);
    float brace = 1.0 - smoothstep(0.035, 0.035 + max(fq, 0.004), e);
    wallGlass *= 1.0 - brace;
    curtain *= 1.0 - brace;
  }
  float glassy = max(wallGlass, curtain);
  diffuseColor.rgb = mix(wallColor, vec3(0.012), glassy);
`;

const WALL_GLASS = /* glsl */ `
  {
    vec3 n = inverseTransformDirection(normal, viewMatrix);
    vec3 up2 = normalize(above - n * dot(n, above));
    vec3 along = cross(up2, n);
    // Panes never sit quite true, which breaks up what they mirror.
    vec2 tilt = (hash3(cell + seed * 3.1).xy - 0.5) * mix(0.014, 0.03, shop) * near;
    tilt += (vec2(vnoise(vWallUv * 0.3 + seed), vnoise(vWallUv * 0.3 + seed + 31.0)) - 0.5) * 0.006;
    wallNormal = normalize(n + along * tilt.x + up2 * tilt.y);
    normal = normalize(mix(normal, (viewMatrix * vec4(wallNormal, 0.0)).xyz, glassy));
  }
`;

const WALL_LIGHT = /* glsl */ `
  if (glassy > 0.001) {
    vec3 skyAmb = mix(uHazeAway, uHazeSun, 0.25) * uHazeLow * 1.5;
    vec3 v = normalize(vHazeWorldPos - cameraPosition);
    vec3 r = reflect(v, wallNormal);
    float face = clamp(-dot(v, wallNormal), 0.0, 1.0);
    float fres = vGlass.y + (1.0 - vGlass.y) * pow(1.0 - face, 5.0);
    if (shop > 0.5) fres = 0.05 + 0.95 * pow(1.0 - face, 5.0);
    vec3 mirror = skylineMirror(r, above, townHigh, skyAmb) * mix(vec3(1.0), uGlassTint * 1.15, 0.65 * (1.0 - shop));
    // Rooms span two or three panes.
    float wide = shop > 0.5 ? 1.0 : 2.0 + step(0.6, hash1(vec2(seed, 1.0)));
    vec2 id = vec2(floor(cell.x / wide), cell.y) + seed * 7.3;
    vec3 dice = hash3(id);
    float share = mix(0.12, 0.2 + (vGlass.w - 0.5) * 0.6, uNight);
    float office = step(0.5, fract(vWall.x));
    // Offices empty out a floor at a time.
    float busy = office > 0.5 ? 0.25 + 2.0 * step(0.58, hash1(vec2(cell.y, seed))) : 1.0;
    float lit = step(dice.x, share * busy);
    if (shop > 0.5) lit = step(dice.x, 0.92);
    // Single rooms show until they are smaller than a pixel.
    float rooms = 1.0 - smoothstep(0.5, 1.3, max(fw.x / wide, fw.y));
    float shine = mix(0.55, 1.5, uNight) * (0.35 + 0.95 * dice.y) * mix(1.0, 0.62, shop);
    vec3 warm = mix(vec3(1.0, 0.7, 0.4), vec3(0.95, 0.9, 0.82), dice.z);
    vec3 inside = skyAmb * 0.06 + warm * mix(share * busy, lit, max(rooms, shop)) * 0.3 * shine;
    if (near > 0.01) {
      vec3 n = wallNormal;
      vec3 up2 = normalize(above - n * dot(n, above));
      vec3 along = cross(up2, n);
      vec3 d = vec3(dot(v, along), dot(v, up2), max(-dot(v, n), 0.02));
      vec2 p = vec2((fract(cell.x / wide + 0.001) * wide + f.x) * size.x, min(f.y * size.y, size.y - 0.37));
      vec3 box = room(vec3(size.x * wide, size.y - 0.35, shop > 0.5 ? 7.0 : 5.2), p, d, id, lit * shine, skyAmb);
      if (shop > 0.5) box += uNeon[int(mod(id.x + id.y * 3.0, 5.0))] * lit * 0.1 * (0.3 + f.y);
      // Blinds drawn part of the way.
      float drop = hash1(cell + seed * 1.3);
      float blind = (1.0 - shop) * step(0.62, drop) * step(1.0 - (drop - 0.62) * 2.2, f.y);
      float slat = 0.75 + 0.25 * step(0.3, fract(m.y * 9.0));
      vec3 cloth = vec3(0.6, 0.57, 0.52) * slat * (skyAmb * 0.3 + warm * lit * shine * 0.22);
      inside = mix(inside, mix(box, cloth, blind), near);
    }
    float clear = wallGlass * (shop > 0.5 ? 1.0 : 1.0 - vGlass.y * 0.5);
    vec3 glass = mirror * fres * (0.25 + 0.75 * townSky(townHere, townHigh)) + inside * clear * (1.0 - fres);
    totalEmissiveRadiance += glass * glassy;
  }
`;

/** Façades. One material per city. */
export function wallMaterial(look, haze, night) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0, envMapIntensity: 0.05 });
  m.userData.townOffset = 0.9;
  applyAtmosphericHaze(m, haze);
  const base = m.onBeforeCompile;
  const neon = Array.from({ length: 5 }, (_, i) => new THREE.Color(look.neon[i % look.neon.length]));
  m.onBeforeCompile = (shader, renderer) => {
    base(shader, renderer);
    shader.uniforms.uGlassTint = { value: new THREE.Color(...look.glass) };
    shader.uniforms.uNeon = { value: neon };
    shader.uniforms.uNight = night;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aWall, aGlass;
        varying vec4 vWall, vGlass;
        varying vec2 vWallUv;`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n vWall = aWall; vGlass = aGlass; vWallUv = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <clipping_planes_pars_fragment>', `#include <clipping_planes_pars_fragment>\n${WALL_FRAG}`)
      .replace('#include <color_fragment>', WALL_MAIN)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(roughness, 0.12, glassy);')
      .replace('#include <normal_fragment_maps>', WALL_GLASS)
      .replace('#include <opaque_fragment>', `${WALL_LIGHT}\n outgoingLight += totalEmissiveRadiance;\n#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'city-wall';
  return m;
}

/** Everything solid: vertex colour, with roughness, metalness and glow per vertex. */
export function solidMaterial(haze, night, { instanced = false } = {}) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, envMapIntensity: 0.2 });
  m.userData.townOffset = 0.6;
  applyAtmosphericHaze(m, haze);
  const base = m.onBeforeCompile;
  m.onBeforeCompile = (shader, renderer) => {
    base(shader, renderer);
    shader.uniforms.uNight = night;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aSurf;\nvarying vec3 vSurf;\nvarying vec3 vSolidPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n vSurf = aSurf; vSolidPos = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <clipping_planes_pars_fragment>', `#include <clipping_planes_pars_fragment>
        varying vec3 vSurf, vSolidPos;
        uniform float uNight;
        ${NOISE}
        ${SKY_MIRROR}`)
      .replace('#include <color_fragment>', `
        float rust = fbm2(vSolidPos.xz * 0.35 + vSolidPos.y * 0.21) * 0.6 + fbm2(vec2(vSolidPos.x + vSolidPos.z, vSolidPos.y) * 1.7) * 0.4;
        diffuseColor.rgb = vColor * (vSurf.z > 0.0 ? 0.25 : 0.78 + 0.36 * rust);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(vSurf.x + (rust - 0.5) * 0.2, 0.04, 1.0);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurf.y;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = vColor * vSurf.z * (0.3 + 0.9 * uNight);')
      .replace('#include <opaque_fragment>', `
        if (vSurf.x < 0.45) {
          vec3 above = normalize(vHazeWorldPos - uPlanetCenter);
          vec3 v = normalize(vHazeWorldPos - cameraPosition);
          vec3 n = inverseTransformDirection(normal, viewMatrix);
          float g = 1.0 - roughnessFactor;
          vec3 f0 = mix(vec3(0.04), diffuseColor.rgb, metalnessFactor);
          outgoingLight += skyMirror(reflect(v, n), above) * townSky(townHere, townHigh)
            * (f0 + (1.0 - f0) * pow(1.0 - clamp(-dot(v, n), 0.0, 1.0), 5.0)) * g * g * 0.9;
        }
        #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => `city-solid${instanced ? ':i' : ''}`;
  return m;
}

/** Roads, pavements and squares, drawn from metres. */
export function streetMaterial(look, haze, night) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0, envMapIntensity: 0.1 });
  m.userData.townOffset = 0.25;
  applyAtmosphericHaze(m, haze);
  const base = m.onBeforeCompile;
  const paving = new THREE.Color(look.paving);
  m.onBeforeCompile = (shader, renderer) => {
    base(shader, renderer);
    shader.uniforms.uNight = night;
    shader.uniforms.uPaving = { value: paving };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aRoad;\nvarying vec4 vRoad;\nvarying vec2 vRoadUv;\nvarying vec2 vSpot;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n vRoad = aRoad; vRoadUv = uv; vSpot = position.xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <clipping_planes_pars_fragment>', `#include <clipping_planes_pars_fragment>
        varying vec4 vRoad; // kind, width, length, seed
        varying vec2 vRoadUv, vSpot;
        uniform vec3 uPaving;
        uniform float uNight;
        float roadWet;
        ${NOISE}
        ${SKY_MIRROR}
        float line(float x, float at, float w, float fw) { fw = max(fw, 0.012); return clamp((w - abs(x - at)) / fw + 0.5, 0.0, 1.0) * min(1.0, 2.0 * w / fw); }`)
      .replace('#include <color_fragment>', `
        vec2 fr = fwidth(vRoadUv);
        float fine = vnoise(vSpot * 9.0) * 0.5 + vnoise(vSpot * 31.0) * 0.5;
        float broad = fbm2(vSpot * 0.16);
        float calm = 1.0 - smoothstep(0.02, 0.12, max(fr.x, fr.y));
        roadWet = 0.0;
        if (vRoad.x < 1.5) {
          vec3 tar = vec3(0.052, 0.054, 0.058) * (0.72 + 0.5 * broad + 0.35 * (fine - 0.5) * calm);
          // Patches, cracks and the darker tracks tyres leave.
          float patch2 = step(0.8, hash1(floor(vSpot / vec2(7.0, 5.0)) + 3.0)) * step(0.2, fract(vSpot.x / 7.0)) * step(0.3, fract(vSpot.y / 5.0));
          tar *= 1.0 - 0.22 * patch2;
          float crack = 1.0 - smoothstep(0.0, 0.03, abs(vnoise(vSpot * 0.7 + 1.4 * vnoise(vSpot * 2.6)) - 0.5));
          tar *= 1.0 - 0.3 * crack * calm * smoothstep(0.5, 0.6, broad);
          float paint = 0.0;
          float x = vRoadUv.x, y = vRoadUv.y, w = vRoad.y * 0.5, len = vRoad.z;
          if (vRoad.x < 0.5) {
            float e = min(y, len - y);
            float open = smoothstep(7.4, 7.5, e);
            float lanes = vRoad.y > 20.0 ? 3.0 : vRoad.y > 15.5 ? 2.0 : 1.0;
            float laneW = (w - 0.5) / lanes;
            paint = max(paint, line(abs(x), 0.16, 0.06, fr.x) * open);
            paint = max(paint, line(abs(x), w - 0.4, 0.06, fr.x) * open * 0.8);
            float dash = step(fract(y / 6.0), 0.42);
            for (float i = 1.0; i < 3.0; i++) if (i < lanes) paint = max(paint, line(abs(x), i * laneW, 0.07, fr.x) * dash * open);
            // Zebra crossing, then the line to stop at.
            float zebra = step(1.1, e) * step(e, 4.6) * band(fract(x / 1.1), 0.22, 0.78, fr.x / 1.1) * step(abs(x), w - 0.5);
            paint = max(paint, zebra);
            float stopSide = (y < len * 0.5 ? step(x, -0.2) : step(0.2, x));
            paint = max(paint, step(5.6, e) * step(e, 6.1) * stopSide * step(abs(x), w - 0.5));
            tar *= 1.0 - 0.12 * smoothstep(0.5, 0.0, abs(abs(fract(abs(x) / laneW) - 0.5) - 0.24) * 4.0) * open;
          }
          paint *= 0.62 + 0.38 * smoothstep(0.28, 0.6, fine * 0.5 + broad * 0.6);
          diffuseColor.rgb = mix(tar, vec3(0.5, 0.49, 0.45), paint * 0.88);
          roadWet = smoothstep(0.68, 0.86, broad + 0.05 * fine) * (1.0 - paint * 0.6) * mix(0.3, 1.0, uNight);
          diffuseColor.rgb *= 1.0 - 0.45 * roadWet;
        } else if (vRoad.x < 2.5) {
          vec2 slab = vSpot / vec2(1.2, 0.6);
          slab.x += 0.5 * mod(floor(slab.y), 2.0);
          vec2 q = abs(fract(slab) - 0.5);
          float gap = max(smoothstep(0.488, 0.496, q.x), smoothstep(0.476, 0.492, q.y)) * calm;
          diffuseColor.rgb = uPaving * (0.66 + 0.16 * hash1(floor(slab)) * calm + 0.22 * broad + 0.1 * (fine - 0.5) * calm) * (1.0 - 0.45 * gap);
        } else {
          diffuseColor.rgb = vec3(0.42, 0.42, 0.41) * (0.75 + 0.3 * broad);
        }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(vRoad.x < 1.5 ? 0.9 : 0.8, 0.08, roadWet);')
      .replace('#include <opaque_fragment>', `
        if (roadWet > 0.01) {
          vec3 above = normalize(vHazeWorldPos - uPlanetCenter);
          vec3 v = normalize(vHazeWorldPos - cameraPosition);
          float fres = 0.03 + 0.97 * pow(1.0 - clamp(-dot(v, above), 0.0, 1.0), 5.0);
          outgoingLight += skyMirror(reflect(v, above), above) * fres * roadWet * 0.7 * townSky(townHere, 0.0);
        }
        #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'city-street';
  return m;
}
