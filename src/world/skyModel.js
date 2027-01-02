import * as THREE from 'three';

/**
 * One model of daylight, shared by everything that needs to agree on it: the
 * sky dome (GLSL), and the haze, fog, sunlight and skylight colours (JS).
 *
 * Single scattering with two ingredients. Air (`scatter`, per channel) gives
 * the sky its colour and reddens a low sun; dust is colourless and glows
 * around the sun. Lengths are in units of the atmosphere's thickness.
 */
const AIR = 1.75; // scattering by air at sea level, per thickness, × scatter
const REDDEN = 1.1; // how fast air dims direct sunlight, × scatter
const OZONE = [0.022, 0.045, 0.002]; // high air takes yellow out of long paths: blue hours, rosy horizons
const AGAIN = 0.13; // light that has already bounced about in the sky, which a low sun reddens little
const DUST = 0.16;
const AIR_SCALE = 0.30; // e-folding heights, in thicknesses
const DUST_SCALE = 0.09;
const NIGHT = [0.0042, 0.0078, 0.0175]; // glow of the sky after dark
const LIGHT = 0.62; // radiance of fully lit, optically thick air

export const SKY_GLSL = /* glsl */ `
  // What air takes out of direct sunlight. Always most from the blue end, even
  // on worlds whose skies are red, so their suns stay warm.
  vec3 absorbed(vec3 s) {
    float lo = min(s.r, min(s.g, s.b)), hi = max(s.r, max(s.g, s.b));
    return vec3(lo, s.r + s.g + s.b - lo - hi, hi);
  }
  // Sunlight left after crossing the air above density d at sun height mu.
  vec3 sunThrough(vec3 scatter, float d, float mu) {
    float path = d * ${AIR_SCALE.toFixed(3)} / (max(mu, 0.0) + 0.075);
    return exp(-(absorbed(scatter) * ${REDDEN.toFixed(3)} + 0.02) * path - vec3(${OZONE.join(', ')}) / (max(mu, 0.0) + 0.075)) * smoothstep(-0.2, 0.08, mu);
  }
  vec3 skyRadiance(vec3 ro, vec3 rd, float tNear, float tFar, vec3 center, float radius,
                   float thickness, vec3 sunDir, vec3 scatter) {
    const int STEPS = 14;
    vec3 lit = vec3(0.0);
    vec3 through = vec3(1.0);
    float c = dot(rd, sunDir);
    float phaseAir = 0.92 + 0.35 * c * c; // evened out by repeated scattering
    float phaseDust = 0.4224 / pow(1.5776 - 1.52 * c, 1.5);
    float before = 0.0;
    for (int i = 0; i < STEPS; i++) {
      // Short steps near the viewer, where the air is densest.
      float after = pow(float(i + 1) / float(STEPS), 1.7);
      float t = tNear + (tFar - tNear) * mix(before, after, 0.5);
      float len = (tFar - tNear) * (after - before) / thickness;
      before = after;
      vec3 p = ro + rd * t - center;
      float r = length(p);
      float h = max(r - radius, 0.0) / thickness;
      float air = exp(-h / ${AIR_SCALE.toFixed(3)});
      float dust = exp(-h / ${DUST_SCALE.toFixed(3)});
      vec3 a = scatter * ${AIR.toFixed(3)} * air;
      float m = ${DUST.toFixed(3)} * dust;
      vec3 total = a + m + 1e-5;
      vec3 stepThrough = exp(-total * len);
      vec3 sun = sunThrough(scatter, air, dot(p / r, sunDir));
      float again = ${AGAIN.toFixed(3)} * smoothstep(-0.22, 0.3, dot(p / r, sunDir));
      lit += through * (1.0 - stepThrough) * ((a * phaseAir + m * phaseDust) * sun + a * again) / total;
      through *= stepThrough;
    }
    // Night air is never quite black: a little blue from moons and stars.
    return lit * ${LIGHT.toFixed(3)} + (1.0 - through) * vec3(${NIGHT.join(', ')});
  }
`;

const _p = new THREE.Vector3();

/** JS twin of `sunThrough`. */
export function sunThrough(scatter, density, mu, out) {
  const path = (density * AIR_SCALE) / (Math.max(mu, 0) + 0.075);
  const x = Math.min(1, Math.max(0, (mu + 0.2) / 0.28));
  const visible = x * x * (3 - 2 * x);
  const lo = Math.min(scatter.x, scatter.y, scatter.z);
  const hi = Math.max(scatter.x, scatter.y, scatter.z);
  const pass = (s, k) => Math.exp(-(s * REDDEN + 0.02) * path - OZONE[k] / (Math.max(mu, 0) + 0.075)) * visible;
  return out.setRGB(pass(lo, 0), pass(scatter.x + scatter.y + scatter.z - lo - hi, 1), pass(hi, 2));
}

const _sun = new THREE.Color();

/**
 * Sky colour seen from just above sea level, looking along `rd`.
 * @param {import('./PlanetDescriptor.js').PlanetDescriptor} d
 * @param {THREE.Vector3} up local zenith
 * @param {THREE.Vector3} rd unit view direction (not below the horizon)
 * @param {THREE.Vector3} sunDir planet→sun
 * @param {THREE.Color} out
 */
export function skyColor(d, up, rd, sunDir, out) {
  const H = d.atmosphereHeight;
  const R = d.radius;
  const b = R * up.dot(rd);
  const far = -b + Math.sqrt(b * b + (R + H) ** 2 - R * R);
  const c = rd.dot(sunDir);
  const phaseAir = 0.92 + 0.35 * c * c;
  const phaseDust = 0.4224 / (1.5776 - 1.52 * c) ** 1.5;
  const s = d.scatterColor;
  const scatter = [s.x, s.y, s.z];
  const lit = [0, 0, 0];
  const through = [1, 1, 1];
  const STEPS = 10;
  let before = 0;
  for (let i = 0; i < STEPS; i++) {
    const after = ((i + 1) / STEPS) ** 1.7;
    const t = far * (before + after) * 0.5;
    const len = (far * (after - before)) / H;
    before = after;
    _p.copy(up).multiplyScalar(R).addScaledVector(rd, t);
    const r = _p.length();
    const h = Math.max(0, r - R) / H;
    const air = Math.exp(-h / AIR_SCALE);
    const m = DUST * Math.exp(-h / DUST_SCALE);
    const mu = _p.dot(sunDir) / r;
    sunThrough(s, air, mu, _sun);
    const again = AGAIN * THREE.MathUtils.smoothstep(mu, -0.22, 0.3);
    const sun = [_sun.r, _sun.g, _sun.b];
    for (let k = 0; k < 3; k++) {
      const a = scatter[k] * AIR * air;
      const total = a + m + 1e-5;
      const st = Math.exp(-total * len);
      lit[k] += (through[k] * (1 - st) * ((a * phaseAir + m * phaseDust) * sun[k] + a * again)) / total;
      through[k] *= st;
    }
  }
  const sum = (k) => lit[k] * LIGHT + (1 - through[k]) * NIGHT[k];
  return out.setRGB(sum(0), sum(1), sum(2));
}
