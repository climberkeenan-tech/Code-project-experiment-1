import * as THREE from 'three';
import { applyAtmosphericHaze } from '../hazeShader.js';
import { SKY_MIRROR } from './cityLight.js';
import { SCAN, SCAN_PARS, scanUniforms } from './cityScans.js';

/**
 * Materials for the city's three big meshes.
 *
 *   walls   scanned brick, stone, concrete, plaster or metal, with windows cut
 *           into it: the eye's ray is followed into each opening, past reveals
 *           the sun shades, to a pane that mirrors the sky and the skyline and
 *           a furnished room behind it, lit after dark
 *   solid   concrete, steel and everything else that isn't a window
 *   street  scanned asphalt with its markings, drains and repairs, kerbs, slabs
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
  varying vec2 vSkin;   // scanned surface, how deep the windows sit
  uniform vec3 uGlassTint, uNeon[5];
  uniform float uNight;
  float wallGlass, wallRough, wallMetal, wallAo, sunOpen;
  vec3 wallNormal;
  ${NOISE}
  ${SCAN_PARS}
  ${SKY_MIRROR}

  // A room seen through a pane. p: where the eye's ray meets the glass, in
  // metres from the room's lower left; d: the ray, z going in.
  vec3 room(vec3 size, vec2 p, vec3 d, vec2 id, float lit, vec3 skyAmb) {
    vec3 t3 = (vec3(d.x > 0.0 ? size.x : 0.0, d.y > 0.0 ? size.y : 0.0, size.z) - vec3(p, 0.0)) / (d + vec3(equal(d, vec3(0.0))) * 1e-5);
    float t = max(0.0, min(t3.x, min(t3.y, t3.z)));
    vec3 at = vec3(p, 0.0) + d * t;
    vec3 h = hash3(id + 3.7);
    vec3 paint = mix(vec3(0.62, 0.58, 0.52), vec3(0.4, 0.42, 0.44) + (h - 0.5) * vec3(0.2, 0.14, 0.17), step(0.45, h.z));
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
    vec3 day = skyAmb * exp(-at.z * 0.5) * 0.42;
    vec3 warm = mix(vec3(1.0, 0.72, 0.42), mix(vec3(1.0, 0.9, 0.76), vec3(0.72, 0.88, 1.0), step(0.75, h.x)), step(0.4, h.y));
    vec3 glow = warm * lit * (0.34 + 0.3 * at.y / size.y);
    return col * (day + glow) + warm * lamp * lit * 1.7;
  }

  // A shop behind its window: a boutique, a café, an electronics store or a grocer.
  vec3 shopRoom(vec3 size, vec2 p, vec3 d, vec2 id, float lit, vec3 skyAmb) {
    vec3 t3 = (vec3(d.x > 0.0 ? size.x : 0.0, d.y > 0.0 ? size.y : 0.0, size.z) - vec3(p, 0.0)) / (d + vec3(equal(d, vec3(0.0))) * 1e-5);
    float t = max(0.0, min(t3.x, min(t3.y, t3.z)));
    vec3 at = vec3(p, 0.0) + d * t;
    vec3 h = hash3(id + 3.7);
    float kind = floor(h.x * 3.999);
    vec3 accent = 0.42 + 0.4 * cos(6.2832 * (h.y + vec3(0.0, 0.35, 0.65)));
    bool clothes = kind < 0.5, cafe = kind > 0.5 && kind < 1.5, tech = kind > 1.5 && kind < 2.5;
    vec3 wall = clothes ? mix(vec3(0.56, 0.53, 0.48), vec3(0.2, 0.19, 0.19), step(0.5, h.z)) : cafe ? vec3(0.17, 0.09, 0.05) : tech ? vec3(0.045, 0.05, 0.062) : vec3(0.3, 0.3, 0.27);
    vec3 col = wall;
    vec3 shine = vec3(0.0);
    vec3 warm = tech ? vec3(0.66, 0.84, 1.0) : cafe ? vec3(1.0, 0.63, 0.33) : mix(vec3(1.0, 0.8, 0.58), vec3(1.0, 0.94, 0.85), h.z);
    if (t == t3.y) {
      if (d.y > 0.0) {
        col = vec3(0.07);
        vec2 q = (fract(at.xz / vec2(1.4, 1.5)) - 0.5) * vec2(1.4, 1.5);
        shine = warm * 9.0 * smoothstep(0.1, 0.07, length(q));
      } else {
        float plank = fract(at.x / 0.19 + floor(at.z / 1.6) * 0.37);
        col = cafe ? vec3(0.13, 0.075, 0.042) * (0.75 + 0.5 * hash1(vec2(floor(at.x / 0.19), floor(at.z / 1.6)))) * smoothstep(0.0, 0.06, plank) : tech ? vec3(0.1, 0.105, 0.115) : vec3(0.27, 0.255, 0.235) * (0.94 + 0.06 * step(0.02, fract(at.x / 1.2)) * step(0.02, fract(at.z / 1.2)));
        // The lights overhead, smeared in the polish.
        vec2 q = (fract(at.xz / vec2(1.4, 1.5)) - 0.5) * vec2(1.4, 1.5);
        shine = warm * 0.16 * exp(-dot(q, q) * 9.0);
      }
    } else {
      float along = t == t3.z ? at.x : at.z + 11.0;
      float y = at.y;
      if (clothes) {
        float slot = floor(along / 0.1);
        vec3 k = hash3(vec2(slot, 3.0) + id);
        vec3 dye = k.x < 0.3 ? vec3(0.035) : k.x < 0.5 ? vec3(0.62, 0.6, 0.56) : k.x < 0.7 ? vec3(0.34, 0.25, 0.17) : k.x < 0.86 ? vec3(0.06, 0.085, 0.16) : mix(accent, vec3(dot(accent, vec3(0.33))), 0.45) * 0.7;
        float fold = 0.6 + 0.4 * sin(fract(along / 0.1) * 3.1416);
        float bay = step(0.12, fract(along / 2.1));
        col = mix(col, dye * fold, bay * step(0.62 + 0.4 * step(0.5, hash1(vec2(floor(along / 2.1), 2.0) + id)) * k.y, y) * step(y, 1.66));
        col = mix(col, vec3(0.5, 0.42, 0.3), step(abs(y - 1.72), 0.018) * bay);
        float pile = floor(along / 0.36);
        vec3 stack = hash3(vec2(pile, floor((y - 2.02) / 0.055)) + id);
        col = mix(col, mix(vec3(0.5), accent, step(0.6, stack.x)) * (0.3 + 0.7 * stack.y), step(2.02, y) * step(y, 2.02 + 0.1 + 0.2 * hash1(vec2(pile, 5.0) + id)) * step(0.12, fract(along / 0.36)) * bay);
        col = mix(col, vec3(0.28, 0.2, 0.13), step(abs(y - 1.995), 0.025));
      } else if (cafe) {
        float row = floor((y - 1.3) / 0.42);
        float up = y - 1.3 - row * 0.42;
        float slot = floor(along / 0.1 + row * 0.5);
        float c = abs(fract(along / 0.1 + row * 0.5) - 0.5) * 0.1;
        vec3 k = hash3(vec2(slot, row) + id);
        float tall = 0.2 + 0.1 * k.x;
        float bottle = step(c, up < tall * 0.62 ? 0.034 : 0.012) * step(up, tall) * step(0.16, k.y) * step(0.0, row) * step(row, 2.5);
        vec3 glassy = k.z < 0.4 ? vec3(0.5, 0.2, 0.04) : k.z < 0.65 ? vec3(0.07, 0.22, 0.08) : k.z < 0.85 ? vec3(0.55, 0.5, 0.4) : vec3(0.35, 0.03, 0.04);
        col = mix(col * (0.7 + 0.3 * step(0.05, fract(y / 0.12))), glassy, bottle);
        shine += glassy * bottle * 0.35;
        col = mix(col, vec3(0.34, 0.2, 0.1), step(abs(up - 0.395), 0.025) * step(-0.5, row) * step(row, 2.5));
        // Chalk on the menu board.
        float board = step(2.66, y) * step(y, 3.5) * step(0.06, fract(along / 2.2)) ;
        float line = step(0.45, fract((y - 2.66) / 0.12)) * step(0.35, hash1(floor(vec2(along / 0.06, (y - 2.66) / 0.12)) + id));
        col = mix(col, vec3(0.022) + 0.5 * line * step(0.3, fract(along / 1.1)), board);
      } else if (tech) {
        vec2 g = vec2(along / 1.25, (y - 0.55) / 0.82);
        vec2 f = fract(g);
        vec3 k = hash3(floor(g) + id);
        float on = step(0.05, f.x) * step(f.x, 0.95) * step(0.06, f.y) * step(f.y, 0.94) * step(0.0, g.y) * step(g.y, 3.0);
        // Landscapes on display: a sky, far hills and the land before them.
        float hour = k.y; // noon to dusk
        float ridge = 0.34 + 0.12 * k.z + 0.07 * sin(f.x * (5.0 + 6.0 * k.x) + k.z * 9.0) + 0.03 * sin(f.x * 23.0 + k.y * 20.0);
        vec3 skyPic = mix(mix(vec3(0.55, 0.68, 0.8), vec3(0.9, 0.5, 0.26), step(0.55, hour)), mix(vec3(0.1, 0.24, 0.5), vec3(0.16, 0.13, 0.3), step(0.55, hour)), smoothstep(0.3, 1.0, f.y));
        vec3 landPic = mix(vec3(0.07, 0.13, 0.04), vec3(0.3, 0.2, 0.1), step(0.6, k.x)) * (0.5 + 0.9 * vnoise(f * vec2(9.0, 22.0) + k.xy * 40.0));
        vec3 pic = mix(landPic, skyPic, smoothstep(ridge - 0.01, ridge + 0.01, f.y));
        shine += pic * on * step(0.25, k.z) * 0.8;
        col = mix(col, vec3(0.01), on);
      } else {
        float row = floor(y / 0.44);
        float up = y - row * 0.44;
        float w = 0.1 + 0.1 * hash1(vec2(row, floor(along / 1.3)) + id);
        float slot = floor(along / w);
        // Whole runs of the same product, as on any shelf.
        vec3 k = hash3(vec2(floor(slot / 5.0), row) + id);
        vec3 pack = k.x < 0.3 ? accent : k.x < 0.5 ? vec3(0.55, 0.52, 0.44) : k.x < 0.68 ? vec3(0.34, 0.06, 0.04) : k.x < 0.84 ? vec3(0.06, 0.18, 0.1) : vec3(0.42, 0.28, 0.08);
        float tall = 0.2 + 0.14 * k.y;
        float full = step(0.08, fract(along / w)) * step(up, tall) * step(0.1, hash1(vec2(slot, row + 9.0) + id)) * step(row, 4.5);
        float label = step(abs(up - tall * 0.5), tall * 0.17);
        col = mix(vec3(0.08, 0.08, 0.075), mix(pack, vec3(0.55), label * 0.65), full);
        col = mix(col, vec3(0.42, 0.42, 0.4), step(0.4, up) * step(row, 4.5));
        if (y > 2.2) col = mix(wall, accent * 0.8, step(2.55, y) * step(y, 3.1));
      }
    }
    // Counter, tables and figures at two distances into the room.
    for (int i = 0; i < 2; i++) {
      float z = i == 0 ? 3.4 : 1.05;
      float ts = z / d.z;
      if (ts > t) continue;
      vec2 s = p + d.xy * ts;
      if (s.x < 0.0 || s.x > size.x || s.y < 0.0) continue;
      float hit = 0.0;
      vec3 c = vec3(0.0);
      vec3 g = vec3(0.0);
      if (i == 0) {
        float a = size.x * (0.1 + 0.35 * h.z);
        if (!clothes || h.y > 0.5) {
          hit = step(a, s.x) * step(s.x, a + size.x * 0.42) * step(s.y, 1.06);
          c = (cafe ? vec3(0.2, 0.11, 0.06) : vec3(0.34, 0.33, 0.31)) * (s.y > 1.0 ? 1.7 : 0.8 + 0.2 * step(0.06, fract(s.x / 0.3)));
          g = warm * step(abs(s.y - 0.12), 0.02) * 0.9;
        }
        if (cafe) { // lamps hung over the bar
          vec2 q = vec2((fract(s.x / 1.1) - 0.5) * 1.1, s.y - 2.35);
          float shade = step(length(q * vec2(1.0, 1.5)), 0.15);
          if (shade > 0.5) { hit = 1.0; c = vec3(0.02); g = warm * 5.0 * step(q.y, -0.04); }
        }
      } else if (clothes) {
        float slot = floor(s.x / 1.5);
        vec3 k = hash3(vec2(slot, 4.0) + id);
        float x = abs(fract(s.x / 1.5) - 0.5) * 1.5;
        float y = s.y - 0.12;
        float half_ = y < 0.0 ? 0.3 : y < 0.84 ? 0.0 : y < 1.0 ? 0.165 : y < 1.18 ? mix(0.165, 0.125, (y - 1.0) / 0.18) : y < 1.44 ? mix(0.125, 0.215, (y - 1.18) / 0.26) : y < 1.52 ? 0.21 - (y - 1.44) * 1.9 : y < 1.6 ? 0.045 : 0.0;
        hit = step(x, half_) + step(abs(x - 0.09), 0.062) * step(0.0, y) * step(y, 0.86) + step(length(vec2(x, (y - 1.69) * 0.78)), 0.088) + step(abs(x - 0.235 + (1.44 - y) * 0.05), 0.034) * step(0.8, y) * step(y, 1.44);
        hit *= step(0.3, k.z);
        vec3 top = k.x < 0.4 ? vec3(0.05) : k.x < 0.7 ? vec3(0.6, 0.57, 0.52) : accent * 0.8;
        c = y < 0.0 ? vec3(0.4) : y > 1.5 ? vec3(0.62, 0.6, 0.57) : y > 0.92 ? top : k.y < 0.5 ? vec3(0.07, 0.08, 0.13) : vec3(0.3, 0.25, 0.19);
        c *= 1.0 - 0.45 * smoothstep(0.0, 0.2, x);
      } else if (cafe) {
        float x = (fract(s.x / 1.9) - 0.5) * 1.9;
        hit = step(abs(s.y - 0.76), 0.022) * step(abs(x), 0.4) + step(abs(x), 0.03) * step(s.y, 0.76) + step(abs(abs(x) - 0.68), 0.17) * (step(abs(s.y - 0.46), 0.03) + step(0.46, s.y) * step(s.y, 0.9) * step(0.8, abs(x))) + step(abs(abs(abs(x) - 0.68) - 0.14), 0.014) * step(s.y, 0.46);
        c = s.y > 0.7 ? vec3(0.3, 0.18, 0.1) : vec3(0.03);
      } else {
        float x = (fract(s.x / 1.4) - 0.5) * 1.4;
        vec3 k = hash3(vec2(floor(s.x / 1.4), 6.0) + id);
        float top = tech ? 0.95 : 0.7;
        hit = step(abs(x), 0.44) * step(s.y, top) * step(0.25, k.x);
        c = tech ? vec3(0.34) : vec3(0.26, 0.17, 0.09) * (0.6 + 0.4 * step(0.15, fract(s.y / 0.17)));
        if (s.y > top && k.x > 0.25) {
          if (tech) { float on = step(abs(x), 0.2) * step(s.y, top + 0.26); hit = on; c = vec3(0.01); g = accent * on * 1.3 * step(abs(x), 0.185) * step(s.y, top + 0.245); }
          else { vec2 q = vec2((fract(x / 0.11) - 0.5) * 0.11, s.y - top - 0.03 - 0.07 * hash1(vec2(floor(x / 0.11), 1.0) + id)); hit = step(length(q), 0.056) * step(abs(x), 0.42); c = k.y < 0.4 ? vec3(0.5, 0.08, 0.03) : k.y < 0.7 ? vec3(0.55, 0.28, 0.03) : vec3(0.16, 0.3, 0.05); }
        }
      }
      if (hit > 0.5) { t = ts; at = vec3(s, z); col = c; shine = g; }
    }
    vec3 day = skyAmb * exp(-at.z * 0.55) * 0.4;
    // Pools of light under each row of spots.
    float pool = 0.62 + 0.38 * cos((at.x / 1.4 - 0.5) * 6.2832) * smoothstep(3.6, 0.5, at.y);
    return col * (day + warm * lit * 0.95 * pool * (tech ? 0.45 : 1.0)) + shine * lit;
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
  float shop = step(vWallUv.y, 4.8) * step(0.4, vGlass.w);
  float storey = mix(vWall.z, 4.8, shop);
  float pane = mix(vWall.y, 4.2, shop);
  vec2 m = vec2(vWallUv.x, vWallUv.y - mix(4.8 * step(0.4, vGlass.w), 0.0, shop));
  vec2 size = vec2(pane, storey);
  vec2 cell = floor(m / size);
  vec2 f = fract(m / size);
  vec2 fw = fwidth(vWallUv) / size;
  float style = vGlass.z;
  float mull = mix(vWall.w, 0.08, shop);
  float span = mix(vGlass.x, 0.1, shop);
  float top = mix(0.06, 0.2, shop);
  float curtain = step(0.26, vGlass.y) * (1.0 - shop); // all glass, spandrels too
  float near = 1.0 - smoothstep(0.1, 0.45, max(fw.x, fw.y));
  float seed = floor(vWall.x);
  vec3 above = normalize(vHazeWorldPos - uPlanetCenter);

  // --- The opening this spot belongs to, and the way in through it ---
  vec3 wallN = inverseTransformDirection(normalize(vNormal), viewMatrix);
  vec3 wallUp = normalize(above - wallN * dot(above, wallN));
  vec3 wallX = cross(wallUp, wallN);
  vec3 eye = normalize(vHazeWorldPos - cameraPosition);
  vec3 into = vec3(dot(eye, wallX), dot(eye, wallUp), max(-dot(eye, wallN), 0.03));
  into.xy += vec2(equal(into.xy, vec2(0.0))) * 1e-5;
  vec3 sun = vec3(dot(uSunDirPlanet, wallX), dot(uSunDirPlanet, wallUp), dot(uSunDirPlanet, wallN));
  vec2 lo = vec2(mull * 0.5, mix(span, 0.022, curtain)) * size;
  vec2 hi = vec2(1.0 - mull * 0.5, 1.0 - mix(top, 0.022, curtain)) * size;
  float open = band(f.x, mull * 0.5, 1.0 - mull * 0.5, fw.x) * band(f.y, lo.y / size.y, hi.y / size.y, fw.y);
  if (style > 4.5) { // diagonal bracing over the glass
    vec2 q = vWallUv / vec2(vWall.y * 6.0, vWall.z * 6.0);
    float e = min(abs(fract(q.x + q.y) - 0.5), abs(fract(q.x - q.y) - 0.5));
    float fq = fwidth(q.x + q.y);
    open *= smoothstep(0.035, 0.035 + max(fq, 0.004), e);
  }
  float deep = vSkin.y * near;
  vec2 from = clamp(f * size, lo, hi);
  vec2 pane2 = from + into.xy / into.z * deep; // where the ray meets the glass
  vec2 over = max(lo - pane2, pane2 - hi);
  vec2 far = (mix(lo, hi, step(0.0, into.xy)) - from) / into.xy;
  float side = open * clamp(max(over.x, over.y) / max(fwidth(vWallUv.x) + fwidth(vWallUv.y), 1e-4) + 0.5, 0.0, 1.0) * step(0.001, deep);
  float back = clamp(min(far.x, far.y) * into.z, 0.0, deep);
  back = mix(deep, back, side);
  vec2 at = from + into.xy / into.z * back;
  pane2 = clamp(pane2, lo, hi);

  // Sun that gets past the edges of the opening.
  sunOpen = 1.0;
  if (open > 0.01 && deep > 0.001) {
    vec2 leave = at + sun.xy / max(sun.z, 0.02) * back;
    vec2 in2 = min(leave - lo, hi - leave);
    float soft = 0.008 + back * 0.03 + (fwidth(vWallUv.x) + fwidth(vWallUv.y)) * 0.5;
    sunOpen = mix(1.0, smoothstep(-soft, soft, min(in2.x, in2.y)) * step(0.0, sun.z), open);
  }

  // Window frames, a bar down wide panes and across tall ones.
  float glazed = band(pane2.y / size.y, mix(0.0, span, curtain), 1.0 - mix(0.0, top, curtain), fw.y);
  float frame = 0.0;
  float px = max(fw.x * size.x, fw.y * size.y);
  if (vSkin.y > 0.15) {
    vec2 e = min(pane2 - lo, hi - pane2);
    float wide = mix(0.055, 0.08, shop);
    frame = 1.0 - smoothstep(wide - px * 0.5, wide + px * 0.5, min(e.x, e.y));
    float w = hi.x - lo.x;
    float bars = floor(w / 1.35 + 0.5);
    if (shop < 0.5 && bars > 1.5) { float b = abs(fract((pane2.x - lo.x) / w * bars + 0.5) - 0.5) * w / bars; frame = max(frame, 1.0 - smoothstep(0.03 - px * 0.5, 0.03 + px * 0.5, b)); }
    float cross2 = mix(hi.y - 0.62, mix(hi.y - 0.75, lo.y + 0.45, step(0.5, hash1(vec2(seed, 8.0)))), 1.0 - shop);
    frame = max(frame, 1.0 - smoothstep(0.03 - px * 0.5, 0.03 + px * 0.5, abs(pane2.y - cross2)));
    frame *= near;
  }
  float glassy = open * (1.0 - side) * (1.0 - frame);
  wallGlass = glassy * glazed;

  // --- The wall itself ---
  int layer = int(vSkin.x + 0.5);
  vec2 spotW = vWallUv + seed * 1.37;
  bool laid = layer == ${SCAN.brick} || layer == ${SCAN.stone};
  Scan s;
  if (laid) s = scan(layer, spotW); else s = scanLoose(layer, spotW);
  vec3 coat = vColor * 0.8;
  if (layer == ${SCAN.brick}) {
    // Fired clay: red, brown, buff or nearly black, house by house.
    float k = hash1(vec2(seed, 21.0));
    coat = k < 0.4 ? vec3(0.2, 0.082, 0.045) : k < 0.62 ? vec3(0.15, 0.083, 0.055) : k < 0.85 ? vec3(0.33, 0.235, 0.145) : vec3(0.075, 0.062, 0.056);
  }
  vec3 wallColor = coat * mix(vec3(dot(s.detail, vec3(0.34))), s.detail, layer == ${SCAN.metal} ? 0.0 : layer == ${SCAN.brick} ? 0.75 : 0.55);
  wallRough = clamp(s.rough, 0.3, 1.0);
  wallMetal = 0.0;
  wallAo = mix(1.0, s.ao, 0.8);
  if (layer == ${SCAN.metal}) { wallRough = mix(0.34, 0.5, s.rough); wallMetal = 0.55; }
  // Weather: soot under ledges, rain streaks below sills, splashes at the foot.
  float broad = fbm2(vWallUv * vec2(0.11, 0.05) + seed);
  float run = fbm2(vec2(vWallUv.x * 2.6, vWallUv.y * 0.13) + seed);
  wallColor *= 0.84 + 0.3 * broad;
  float below = clamp((lo.y - f.y * size.y) / max(lo.y, 0.01), 0.0, 1.0) * (1.0 - curtain);
  float streak = smoothstep(0.42, 0.75, run) * (layer == ${SCAN.metal} ? 0.25 : 0.55);
  wallColor *= 1.0 - streak * (0.35 + 0.65 * (1.0 - below) * step(0.001, below));
  float foot = exp(-max(vWallUv.y, 0.0) * 2.4) * step(0.4, vGlass.w);
  wallColor = mix(wallColor, vec3(0.06, 0.052, 0.042), foot * (0.35 + 0.4 * broad));
  vec2 wallBump = s.bump * (layer == ${SCAN.metal} ? 0.25 : layer == ${SCAN.plaster} ? 0.8 : 1.15) * near;
  if (layer == ${SCAN.metal}) { // joints between panels
    vec2 joint = abs(fract(m / (size * vec2(0.5, 1.0))) - 0.5) ;
    vec2 j = smoothstep(vec2(0.5) - 0.012 / size - fw, vec2(0.5) - 0.006 / size, joint) * near;
    wallColor *= 1.0 - 0.55 * max(j.x, j.y) * (1.0 - open);
  }
  // A sill under each window, and the shade it throws.
  if (vSkin.y > 0.15 && shop < 0.5) {
    vec2 w = f * size;
    float reach = band(w.x, lo.x - 0.07, hi.x + 0.07, px);
    float ledge = band(w.y, lo.y - 0.1, lo.y, px) * reach;
    float shade = smoothstep(lo.y - 0.1 - 0.28 * clamp(sun.y / max(sun.z, 0.15), 0.0, 1.6), lo.y - 0.1, w.y) * step(w.y, lo.y - 0.1 + px) * reach;
    wallColor = mix(wallColor, vec3(dot(coat, vec3(0.34))) * 0.5 + 0.13, ledge * near);
    wallBump *= 1.0 - ledge;
    sunOpen *= 1.0 - 0.8 * shade * near * (1.0 - open);
    wallAo *= 1.0 - 0.35 * shade * near * (1.0 - open);
  }
  // Inside the opening: reveals in the wall's own stuff, darker as they go in.
  if (open > 0.01 && vSkin.y > 0.0) {
    float in3 = deep > 0.0 ? back / deep : 1.0;
    wallAo *= mix(1.0, mix(0.85, 0.4, in3), open * side);
    wallBump *= 1.0 - open;
    vec3 bar = hash1(vec2(seed, 12.0)) < 0.55 ? vec3(0.035, 0.037, 0.04) : hash1(vec2(seed, 13.0)) < 0.5 ? vec3(0.6, 0.59, 0.56) : vec3(0.1, 0.075, 0.055);
    float rim = open * (1.0 - side) * frame;
    wallColor = mix(wallColor, bar, rim);
    wallRough = mix(wallRough, 0.42, rim);
    wallAo *= 1.0 - 0.45 * rim;
  }
  diffuseColor.rgb = mix(wallColor, vec3(0.012), glassy);
`;

const WALL_NORMAL = /* glsl */ `
  {
    // Panes never sit quite true, which breaks up what they mirror.
    vec2 tilt = (hash3(cell + seed * 3.1).xy - 0.5) * mix(0.014, 0.03, shop) * near;
    tilt += (vec2(vnoise(vWallUv * 0.3 + seed), vnoise(vWallUv * 0.3 + seed + 31.0)) - 0.5) * 0.006;
    wallNormal = normalize(wallN + wallX * tilt.x + wallUp * tilt.y);
    vec3 n = normalize(wallN + wallX * wallBump.x + wallUp * wallBump.y);
    vec3 inward = far.x < far.y ? -sign(into.x) * wallX : -sign(into.y) * wallUp;
    n = normalize(mix(n, inward, side));
    normal = normalize((viewMatrix * vec4(mix(n, wallNormal, glassy), 0.0)).xyz);
  }
`;

const WALL_LIGHT = /* glsl */ `
  if (glassy > 0.001) {
    vec3 skyAmb = mix(uHazeAway, uHazeSun, 0.25) * uHazeLow * 1.5;
    vec3 r = reflect(eye, wallNormal);
    float face = clamp(-dot(eye, wallNormal), 0.0, 1.0);
    float fres = vGlass.y + (1.0 - vGlass.y) * pow(1.0 - face, 5.0);
    if (shop > 0.5) fres = 0.05 + 0.95 * pow(1.0 - face, 5.0);
    // Close by, the real street; further off and higher up, an idea of it.
    float real = mirrored * exp(-abs(dot(vHazeWorldPos - uPlanetCenter - uMirrorAt.xyz, above)) / 32.0);
    vec3 mirror = vec3(0.0);
    if (real < 0.99) mirror = skylineMirror(r, above, townHigh, skyAmb) * (0.25 + 0.75 * townSky(townHere, townHigh));
    if (real > 0.01) mirror = mix(mirror, mirrorAt(vHazeWorldPos, r, 0.05), real);
    mirror *= mix(vec3(1.0), uGlassTint * 1.15, 0.65 * (1.0 - shop));
    // Rooms span two or three panes.
    float wide = shop > 0.5 ? 2.0 : 2.0 + step(0.6, hash1(vec2(seed, 1.0)));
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
      vec2 p = vec2(fract(cell.x / wide + 0.001) * wide * size.x + pane2.x, min(pane2.y, size.y - 0.37));
      vec3 area = vec3(size.x * wide, size.y - 0.35, shop > 0.5 ? 7.0 : 5.2);
      vec3 box = shop > 0.5 ? shopRoom(area, p, into, id, lit * shine, skyAmb) : room(area, p, into, id, lit * shine, skyAmb);
      // Blinds drawn part of the way, in the sun where it reaches them.
      float drop = hash1(cell + seed * 1.3);
      float high = pane2.y / size.y;
      float blind = (1.0 - shop) * step(0.62, drop) * step(1.0 - (drop - 0.62) * 2.2, high);
      float slat = 0.75 + 0.25 * step(0.3, fract(pane2.y * 9.0));
      vec3 cloth = vec3(0.6, 0.57, 0.52) * slat * (skyAmb * 0.3 + uHazeSun * uHazeLow * max(sun.z, 0.0) * sunOpen * 0.5 + warm * lit * shine * 0.22);
      inside = mix(inside, mix(box, cloth, blind), near);
    }
    float clear = glazed * (shop > 0.5 ? 1.0 : 1.0 - vGlass.y * 0.5);
    vec3 glass = mirror * fres + inside * clear * (1.0 - fres);
    totalEmissiveRadiance += glass * glassy;
  }
`;

const SUN_SHADED = (shader) => shader.replace('if (uTownOn > 0.5) directLight.color *=', 'directLight.color *= sunOpen;\n      if (uTownOn > 0.5) directLight.color *=');

/** Façades. One material per city. */
export function wallMaterial(look, haze, night) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0, envMapIntensity: 0.05 });
  Object.assign(m.userData, { townOffset: 0.9, live: true });
  applyAtmosphericHaze(m, haze);
  const base = m.onBeforeCompile;
  const neon = Array.from({ length: 5 }, (_, i) => new THREE.Color(look.neon[i % look.neon.length]));
  m.onBeforeCompile = (shader, renderer) => {
    base(shader, renderer);
    Object.assign(shader.uniforms, scanUniforms, {
      uGlassTint: { value: new THREE.Color(...look.glass) }, uNeon: { value: neon }, uNight: night,
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aWall, aGlass;
        attribute vec2 aSkin;
        varying vec4 vWall, vGlass;
        varying vec2 vWallUv, vSkin;`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n vWall = aWall; vGlass = aGlass; vWallUv = uv; vSkin = aSkin;');
    shader.fragmentShader = SUN_SHADED(shader.fragmentShader)
      .replace('#include <clipping_planes_pars_fragment>', `#include <clipping_planes_pars_fragment>\n${WALL_FRAG}`)
      .replace('#include <color_fragment>', WALL_MAIN)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(wallRough, 0.12, glassy);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = wallMetal * (1.0 - glassy);')
      .replace('#include <normal_fragment_maps>', WALL_NORMAL)
      .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= wallAo; reflectedLight.indirectSpecular *= wallAo; reflectedLight.directDiffuse *= mix(1.0, wallAo, 0.3);')
      .replace('#include <opaque_fragment>', `${WALL_LIGHT}\n outgoingLight += totalEmissiveRadiance;\n#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'city-wall';
  return m;
}

/** Everything solid: vertex colour over a scan, with roughness, metalness and glow per vertex. */
export function solidMaterial(haze, night) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, envMapIntensity: 0.2 });
  Object.assign(m.userData, { townOffset: 0.6, live: true });
  applyAtmosphericHaze(m, haze);
  const base = m.onBeforeCompile;
  m.onBeforeCompile = (shader, renderer) => {
    base(shader, renderer);
    Object.assign(shader.uniforms, scanUniforms, { uNight: night });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aSurf;\nvarying vec3 vSurf;\nvarying vec3 vSolidPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n vSurf = aSurf; vSolidPos = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <clipping_planes_pars_fragment>', `#include <clipping_planes_pars_fragment>
        varying vec3 vSurf, vSolidPos;
        uniform float uNight;
        ${NOISE}
        ${SCAN_PARS}
        ${SKY_MIRROR}`)
      .replace('#include <color_fragment>', `
        float rust = fbm2(vSolidPos.xz * 0.35 + vSolidPos.y * 0.21) * 0.6 + fbm2(vec2(vSolidPos.x + vSolidPos.z, vSolidPos.y) * 1.7) * 0.4;
        // The scan is laid on along whichever way the face looks.
        vec3 flatN = abs(cross(dFdx(vSolidPos), dFdy(vSolidPos)));
        vec2 solidM = flatN.y > max(flatN.x, flatN.z) ? vSolidPos.xz : flatN.x > flatN.z ? vSolidPos.zy : vSolidPos.xy;
        bool steel = vSurf.y > 0.25;
        bool rough = vSurf.x > 0.44 && vSurf.z <= 0.0;
        Scan s = Scan(vec3(1.0), 0.5, vec2(0.0), 0.5, 1.0);
        if (rough) s = scanLoose(steel ? ${SCAN.metal} : vSurf.x > 0.92 ? ${SCAN.gravel} : ${SCAN.cast}, solidM);
        vec3 grain = mix(vec3(dot(s.detail, vec3(0.34))), s.detail, steel ? 0.0 : 0.5);
        diffuseColor.rgb = vColor * (vSurf.z > 0.0 ? vec3(0.25) : (rough ? 0.68 : 0.9) * grain * (0.8 + 0.36 * rust));`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(vSurf.x + (rust - 0.5) * 0.2 + (rough ? (s.rough - 0.7) * 0.5 : 0.0), 0.04, 1.0);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurf.y;')
      .replace('#include <normal_fragment_maps>', 'if (rough) normal = scanLean(normal, solidM, s.bump * (steel ? 0.3 : 1.0));')
      .replace('#include <aomap_fragment>', 'if (rough) reflectedLight.indirectDiffuse *= s.ao;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = vColor * vSurf.z * (0.05 + 1.15 * uNight);')
      .replace('#include <opaque_fragment>', `
        if (mirrored > 0.0 || vSurf.x < 0.45) {
          vec3 above = normalize(vHazeWorldPos - uPlanetCenter);
          vec3 v = normalize(vHazeWorldPos - cameraPosition);
          vec3 n = inverseTransformDirection(normal, viewMatrix);
          vec3 r = reflect(v, n);
          float face = clamp(-dot(v, n), 0.0, 1.0);
          float g = max(1.0 - roughnessFactor, 0.0);
          vec3 f0 = mix(vec3(0.04), diffuseColor.rgb, metalnessFactor);
          vec3 shine = vSurf.x < 0.45 ? skyMirror(r, above) * townSky(townHere, townHigh) * (f0 + (1.0 - f0) * pow(1.0 - face, 5.0)) * g * g * 0.9 : vec3(0.0);
          if (mirrored > 0.0) shine = mix(shine, mirrorAt(vHazeWorldPos, r, roughnessFactor) * mirrorShare(face, roughnessFactor, f0) * (rough ? s.ao : 1.0), mirrored);
          outgoingLight += shine;
        }
        #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'city-solid';
  return m;
}

const STREET_MAIN = /* glsl */ `
  vec2 fr = fwidth(vRoadUv);
  float px = max(fr.x, fr.y);
  float calm = 1.0 - smoothstep(0.02, 0.12, px);
  float broad = fbm2(vSpot * 0.16);
  roadWet = 0.0;
  streetMetal = 0.0;
  Scan s;
  if (vRoad.x < 1.5) {
    bool street = vRoad.x < 0.5;
    float x = vRoadUv.x, y = vRoadUv.y, w = vRoad.y * 0.5, len = vRoad.z;
    s = scanLoose(${SCAN.asphalt}, street ? vRoadUv : vSpot);
    vec3 tar = vec3(0.078, 0.077, 0.075) * s.detail;
    // Sun-bleached and stained in patches metres across.
    vec3 stain = texture(tScanC, vec3(vSpot / 17.0, ${SCAN.tarmac}.0)).rgb / uScanMean[${SCAN.tarmac}];
    tar *= (0.5 + 0.5 * stain.g * stain.g) * (0.78 + 0.5 * broad);
    streetRough = mix(0.72, 0.98, s.rough);
    // Where the road was dug up: smoother, darker, with a tarred seam.
    vec2 plot = vec2(3.1, 9.0);
    vec2 pc = floor(vRoadUv / plot);
    if (street && hash1(pc + vRoad.w) > 0.86) {
      vec2 half2 = vec2(0.45 + hash1(pc + 3.0) * 0.8, 0.7 + hash1(pc + 5.0) * 3.0);
      vec2 q = abs((fract(vRoadUv / plot) - 0.5) * plot) - half2;
      float e = max(q.x, q.y) + (vnoise(vSpot * 5.0) - 0.5) * 0.05;
      float inside2 = 1.0 - smoothstep(-px, px, e);
      tar = mix(tar, vec3(0.05, 0.05, 0.052) * mix(vec3(1.0), s.detail, 0.6), inside2 * 0.85);
      float seam = 1.0 - smoothstep(0.025, 0.045 + px, abs(e));
      tar = mix(tar, vec3(0.016), seam * 0.8);
      streetRough = mix(streetRough, 0.5, seam);
    }
    float paint = 0.0;
    float gutter = 0.0;
    if (street) {
      float e = min(y, len - y);
      float open = smoothstep(7.4, 7.5, e);
      float lanes = vRoad.y > 20.0 ? 3.0 : vRoad.y > 15.5 ? 2.0 : 1.0;
      float laneW = (w - 0.5) / lanes;
      paint = max(paint, line(abs(x), 0.16, 0.06, fr.x) * open);
      paint = max(paint, line(abs(x), w - 0.62, 0.06, fr.x) * open * 0.8);
      float dash = step(fract(y / 6.0), 0.42);
      for (float i = 1.0; i < 3.0; i++) if (i < lanes) paint = max(paint, line(abs(x), i * laneW, 0.07, fr.x) * dash * open);
      // Zebra crossing, then the line to stop at.
      float zebra = step(1.1, e) * step(e, 4.6) * band(fract(x / 1.1), 0.22, 0.78, fr.x / 1.1) * step(abs(x), w - 0.5);
      paint = max(paint, zebra);
      float stopSide = (y < len * 0.5 ? step(x, -0.2) : step(0.2, x));
      paint = max(paint, step(5.6, e) * step(e, 6.1) * stopSide * step(abs(x), w - 0.5));
      // Wheels polish two tracks along each lane; oil drips between them.
      float lane = abs(fract(abs(x) / laneW) - 0.5) * laneW;
      float track = exp(-pow((lane - 0.82) / 0.3, 2.0)) * open;
      tar *= 1.0 - 0.2 * track * (0.6 + 0.6 * broad);
      streetRough -= 0.14 * track;
      float oil = exp(-pow(lane / 0.28, 2.0)) * smoothstep(0.35, 0.8, fbm2(vec2(x * 1.4, y * 0.35)));
      tar *= 1.0 - 0.42 * oil * open;
      // Brakes leave long black marks before the stop line.
      float mark = hash1(vec2(floor(y / 23.0), floor(abs(x) / laneW)) + vRoad.w);
      if (mark > 0.72) tar *= 1.0 - 0.35 * exp(-pow((lane - 0.8) / 0.09, 2.0)) * smoothstep(0.0, 0.2, fract(y / 23.0)) * smoothstep(0.62, 0.4, fract(y / 23.0)) * (0.5 + s.high);
      // Concrete gutter with leaf dust in it, and an iron drain now and then.
      float edge = w - abs(x);
      gutter = 1.0 - smoothstep(0.42 - px, 0.42 + px, edge);
      if (edge < 0.9) {
        Scan g = scanLoose(${SCAN.cast}, vRoadUv);
        float joint = smoothstep(0.012 + px, 0.006, abs(fract(y / 3.0) - 0.5) * 3.0) * calm;
        vec3 curb = vec3(0.19, 0.182, 0.168) * g.detail * (0.75 + 0.4 * broad) * (1.0 - 0.6 * joint);
        tar = mix(tar, curb, gutter);
        s.bump = mix(s.bump, g.bump, gutter);
        float dust = smoothstep(0.34, 0.02, edge) * smoothstep(0.3, 0.7, fbm2(vec2(x * 3.0, y * 0.9)) + 0.15);
        tar = mix(tar, vec3(0.07, 0.056, 0.04) * (0.5 + s.high), dust * 0.8);
        float gy = (fract(y / 31.0) - 0.5) * 31.0;
        vec2 q = vec2(edge - 0.24, gy);
        if (abs(q.x) < 0.24 && abs(q.y) < 0.5) {
          float slot = step(abs(q.x), 0.18) * step(abs(q.y), 0.44) * step(0.45, fract(q.y / 0.075));
          tar = mix(vec3(0.07, 0.066, 0.06) * (0.7 + 0.6 * broad), vec3(0.004), slot);
          streetMetal = 1.0 - slot;
          streetRough = 0.5;
          s.bump = vec2(0.0);
        }
      }
      // Manhole covers in the lanes.
      float row = floor(y / 41.0);
      vec2 mh = vec2(x - (hash1(vec2(row, vRoad.w)) - 0.5) * (w * 1.5), (fract(y / 41.0) - 0.3 - 0.4 * hash1(vec2(row, 4.0))) * 41.0);
      float r = length(mh);
      if (r < 0.46) {
        float lid = 1.0 - smoothstep(0.33 - px, 0.33 + px, r);
        float ring = smoothstep(0.335, 0.345, r) * (1.0 - smoothstep(0.40 - px, 0.40 + px, r));
        float groove = smoothstep(0.012, 0.0, abs(r - 0.337));
        vec2 stud = abs(fract(mh / 0.055) - 0.5);
        float knob = step(max(stud.x, stud.y), 0.3) * calm;
        float iron = max(lid, ring);
        tar = mix(tar * (1.0 - 0.5 * smoothstep(0.46, 0.4, r)), vec3(0.085, 0.078, 0.07) * (0.6 + 0.5 * knob * lid + 0.3 * ring) * (1.0 - 0.9 * groove), iron);
        s.bump = mix(s.bump, (fract(mh / 0.055) - 0.5) * (1.0 - step(max(stud.x, stud.y), 0.24)) * lid * 1.2, iron);
        streetMetal = iron * 0.8;
        streetRough = mix(streetRough, 0.46, iron);
        paint *= 1.0 - iron;
      }
    }
    // Paint sits on top of the stones and wears off them first.
    float worn = smoothstep(0.1, 0.5, 1.15 - s.high * 0.8 - 0.75 * smoothstep(0.35, 0.75, broad * 0.6 + 0.4 * vnoise(vSpot * 2.1)));
    paint *= mix(0.55, 1.0, worn);
    diffuseColor.rgb = mix(tar, vec3(0.46, 0.455, 0.43) * (0.75 + 0.3 * s.detail.g), paint * 0.9);
    streetRough = mix(streetRough, 0.62, paint);
    // Water left in the low spots and along the gutter.
    float level = broad + gutter * 0.1 - (1.0 - uWet) * 0.3;
    roadWet = smoothstep(0.55, 0.64, level - (s.high - 0.5) * 0.09) * (1.0 - paint * 0.35);
    float damp = smoothstep(0.44, 0.57, level + 0.05 * s.high);
    diffuseColor.rgb *= 1.0 - 0.5 * damp;
    streetRough = mix(streetRough, 0.45, damp * 0.7);
    s.bump *= 1.0 - roadWet;
  } else if (vRoad.x < 2.5) {
    // From the kerb in: the kerb stone, the pavement, then the lot's own paving.
    vec2 lot = vRoad.y > 1.0 ? min(vRoadUv, vRoad.yz - vRoadUv) : vec2(2.0);
    float edge = min(lot.x, lot.y);
    float fancy = step(4.9, edge) * step(0.3, hash1(vec2(vRoad.w, 2.0)));
    float stoneK = 1.0 - smoothstep(0.3 - px, 0.3 + px, edge);
    vec3 own;
    if (fancy > 0.5) { s = scan(${SCAN.tiles}, vSpot); own = mix(vec3(0.115, 0.114, 0.112), uPaving * 0.34, 0.4); streetRough = clamp(s.rough, 0.35, 1.0); }
    else { s = scan(${SCAN.slabs}, lot.x < lot.y ? vSpot.yx : vSpot); own = mix(vec3(0.215, 0.203, 0.184), uPaving * 0.46, 0.4); streetRough = clamp(s.rough, 0.5, 1.0); }
    vec3 col = own * mix(vec3(dot(s.detail, vec3(0.34))), s.detail, 0.6);
    // No two slabs quite alike.
    vec2 slab = (fancy > 0.5 ? vSpot / 0.46 : (lot.x < lot.y ? vSpot.yx : vSpot) / vec2(0.6, 0.3));
    col *= 0.93 + 0.14 * hash1(floor(slab)) * calm;
    if (stoneK > 0.0) {
      Scan k = scanLoose(${SCAN.cast}, vSpot);
      float along = lot.x < lot.y ? vRoadUv.y : vRoadUv.x;
      float joint = smoothstep(0.012 + px, 0.005, abs(fract(along / 1.2) - 0.5) * 1.2) * calm;
      col = mix(col, vec3(0.225, 0.219, 0.206) * k.detail * (1.0 - 0.55 * joint), stoneK);
      s.bump = mix(s.bump, k.bump, stoneK);
    }
    if (edge < 5.3 && vRoad.y > 1.0) { // steel drain between the city's paving and the lot's
      float slot = 1.0 - smoothstep(0.07, 0.07 + px, abs(edge - 4.9));
      col = mix(col, vec3(0.04) * (0.3 + step(0.4, fract((lot.x < lot.y ? vRoadUv.y : vRoadUv.x) / 0.05))), slot * mix(0.7, 1.0, calm));
    }
    // Trodden dirt, old gum, drips.
    float dirt = fbm2(vSpot * vec2(0.55, 0.5) + 9.0);
    col *= 0.72 + 0.42 * dirt + 0.16 * broad;
    vec2 gumAt = floor(vSpot / 0.62);
    vec3 gum = hash3(gumAt);
    float blob = length((fract(vSpot / 0.62) - 0.2 - 0.6 * gum.xy) * 0.62 * vec2(1.0, 0.8 + 0.4 * gum.z));
    col *= 1.0 - 0.45 * step(0.55, gum.z) * (1.0 - smoothstep(0.012, 0.022 + px, blob)) * calm * step(0.3, edge);
    float spill = smoothstep(0.68, 0.74, fbm2(vSpot * 0.9 + 40.0));
    col *= 1.0 - 0.3 * spill;
    diffuseColor.rgb = col;
    float level = broad - (1.0 - uWet) * 0.3;
    roadWet = smoothstep(0.62, 0.7, level - (s.high - 0.5) * 0.16);
    float damp = smoothstep(0.5, 0.64, level);
    diffuseColor.rgb *= 1.0 - 0.38 * damp;
    streetRough = mix(streetRough, 0.42, damp * 0.6);
    s.bump *= 1.0 - roadWet;
  } else {
    // The kerb's own face: cast stone, scuffed by tyres.
    s = scanLoose(${SCAN.cast}, vRoadUv);
    diffuseColor.rgb = vec3(0.25, 0.243, 0.23) * s.detail * (0.55 + 0.5 * fbm2(vSpot * 1.7)) * (1.0 - 0.5 * smoothstep(0.1, 0.0, vRoadUv.y));
    streetRough = 0.9;
  }
`;

/** Roads, pavements and squares, drawn from metres. */
export function streetMaterial(look, haze, night) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0, envMapIntensity: 0.1 });
  Object.assign(m.userData, { townOffset: 0.25, live: true });
  applyAtmosphericHaze(m, haze);
  const base = m.onBeforeCompile;
  const paving = new THREE.Color(look.paving);
  m.onBeforeCompile = (shader, renderer) => {
    base(shader, renderer);
    Object.assign(shader.uniforms, scanUniforms, { uNight: night, uPaving: { value: paving }, uWet: { value: look.wet } });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aRoad;\nvarying vec4 vRoad;\nvarying vec2 vRoadUv;\nvarying vec2 vSpot;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n vRoad = aRoad; vRoadUv = uv; vSpot = position.xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <clipping_planes_pars_fragment>', `#include <clipping_planes_pars_fragment>
        varying vec4 vRoad; // kind, width, length, seed
        varying vec2 vRoadUv, vSpot;
        uniform vec3 uPaving;
        uniform float uNight, uWet;
        float roadWet, streetRough, streetMetal;
        ${NOISE}
        ${SCAN_PARS}
        ${SKY_MIRROR}
        float line(float x, float at, float w, float fw) { fw = max(fw, 0.012); return clamp((w - abs(x - at)) / fw + 0.5, 0.0, 1.0) * min(1.0, 2.0 * w / fw); }`)
      .replace('#include <color_fragment>', STREET_MAIN)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(clamp(streetRough, 0.2, 1.0), 0.06, roadWet);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = streetMetal;')
      .replace('#include <normal_fragment_maps>', 'normal = scanLean(normal, vRoad.x < 0.5 || vRoad.x > 2.5 ? vRoadUv : vSpot, s.bump * (1.0 - smoothstep(0.02, 0.25, px) * 0.6));')
      .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= s.ao; reflectedLight.directDiffuse *= mix(1.0, s.ao, 0.3);')
      .replace('#include <opaque_fragment>', `
        vec3 above = normalize(vHazeWorldPos - uPlanetCenter);
        vec3 v = normalize(vHazeWorldPos - cameraPosition);
        if (mirrored > 0.0) {
          // The low-angle sheen of dry ground. Standing water is done by ScenePass.
          vec3 n = inverseTransformDirection(normal, viewMatrix);
          outgoingLight += mirrorAt(vHazeWorldPos, reflect(v, n), roughnessFactor) * mirrorShare(clamp(-dot(v, n), 0.0, 1.0), roughnessFactor, vec3(0.035)) * s.ao * mirrored * (1.0 - roadWet);
        }
        if (roadWet > 0.01 && uMirrorAt.w < 0.5) {
          // Only the sky: the houses that would darken most of it are not known.
          float fres = 0.03 + 0.97 * pow(1.0 - clamp(-dot(v, above), 0.0, 1.0), 5.0);
          outgoingLight += skyMirror(reflect(v, above), above) * min(fres, 0.3) * roadWet * 0.5 * townSky(townHere, 0.0);
        }
        #include <opaque_fragment>
        gl_FragColor.a = 1.0 - roadWet;`);
  };
  m.customProgramCacheKey = () => 'city-street';
  return m;
}
