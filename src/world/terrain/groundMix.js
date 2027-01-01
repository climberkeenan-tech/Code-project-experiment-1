import * as THREE from 'three';
import { smoothstep } from '../../core/math/noise.js';

/**
 * CPU twin of the layer weights in TerrainMaterial.js, so plants grow on the
 * ground the player sees: turf on the grass layer, ferns on leaf litter,
 * nothing out of bare rock or snow.
 */

function hash(x, y, z) {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1440662683)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) & 0xffff) / 65535;
}

function valueNoise(x, y, z) {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const k = Math.floor(z);
  const ease = (f) => f * f * (3 - 2 * f);
  const u = ease(x - i);
  const v = ease(y - j);
  const w = ease(z - k);
  const edge = (b, c) => { const a0 = hash(i, j + b, k + c); return a0 + (hash(i + 1, j + b, k + c) - a0) * u; };
  const face = (c) => { const a0 = edge(0, c); return a0 + (edge(1, c) - a0) * v; };
  const a0 = face(0);
  return a0 + (face(1) - a0) * w;
}

const _color = new THREE.Color();
const _biome = new THREE.Vector4();

/**
 * @param {import('../Planet.js').Planet} planet
 * @param {THREE.Vector3} local planet-local surface point
 * @param {THREE.Vector3} dir its unit direction
 * @param {number} height above sea level
 * @param {number} slope 1 - dot(surface normal, dir)
 * @param {object} out receives grass, litter, soil, gravel, rock, sand, snow,
 *   forest and patch (0..1 clumping noise)
 */
export function groundMix(planet, local, dir, height, slope, out) {
  planet.sampler.color(dir, height, slope, planet.up, _color, _biome);
  const n1 = valueNoise(local.x * 0.35, local.y * 0.35, local.z * 0.35);
  const n2 = valueNoise(local.x * 0.047 + 19, local.y * 0.047 + 19, local.z * 0.047 + 19);
  const patch = n1 * 0.45 + n2 * 0.55;
  const s = slope + (patch - 0.5) * 0.1;
  const rock = smoothstep(0.17, 0.32, s);
  const gravel = smoothstep(0.09, 0.2, s) * (1 - rock);
  const snow = smoothstep(0.25, 0.75, _biome.y + (patch - 0.5) * 0.5) * (1 - smoothstep(0.22, 0.4, s));
  let rest = 1 - snow;
  out.snow = snow;
  out.rock = rest * rock; rest -= out.rock;
  out.gravel = rest * gravel; rest -= out.gravel;
  out.sand = rest * smoothstep(0.3, 0.7, _biome.z + (n1 - 0.5) * 0.3); rest -= out.sand;
  out.soil = rest * smoothstep(0.35, 0.8, _biome.w + (patch - 0.5) * 0.9); rest -= out.soil;
  out.litter = rest * smoothstep(0.3, 0.7, _biome.x + (patch - 0.5) * 0.9); rest -= out.litter;
  out.grass = rest;
  out.forest = _biome.x;
  out.patch = patch;
  out.broad = n2;
  return out;
}
