import * as THREE from 'three';
import { applyAtmosphericHaze, skipWhere } from '../hazeShader.js';
import { getTerrainTextureUniforms } from './TerrainTextures.js';
import { COVER_GLSL } from '../Clouds.js';
import { SEA_LEVEL, seaKind, seaPattern } from '../Sea.js';

/**
 * Planet ground material: a MeshStandardMaterial whose albedo, normal,
 * roughness and occlusion come from splatted photo-scan layers.
 *
 * Which layer goes where comes from three sources:
 *   - the `aBiome` vertex attribute (forest floor, snow, sand, bare soil),
 *     computed on the CPU next to the vertex colour
 *   - the per-pixel slope, which exposes gravel and then rock
 *   - each layer's own height map, so borders follow pebbles and leaves
 *     instead of fading like a gradient
 *
 * The vertex colour still carries every world's palette. `uNatural` chooses
 * between the scan's real colours (Earth-like worlds) and the scan used as
 * pure detail over the palette (alien ones).
 *
 * Textures are projected along planet-local axes. Terrain never rotates, so
 * local axes equal world axes and no UVs are needed. Each layer is sampled at
 * up to two of three scales, cross-faded by distance, which hides tiling.
 */

/** How much of the scans' own colour each kind of world keeps. */
const NATURAL = { terran: 0.72, ocean: 0.68, desert: 0.12, rocky: 0.1, ice: 0.18, volcanic: 0.08 };

const PARS = /* glsl */ `
  precision highp sampler2DArray;
  uniform sampler2DArray uTerrainAlbedo;
  uniform sampler2DArray uTerrainSurface;
  uniform vec3 uLayerMean[7];
  uniform vec3 uTerrainCenter;
  uniform vec3 uTerrainSun;
  uniform float uShore; // radius of the water's edge; 0 where there is no water
  uniform float uNatural;
  uniform float uVegetated;
  uniform sampler2D uSea;
  uniform float uMolten; // radius of the lava sea; 0 where there is none
  uniform sampler2D tPaved;  // 1 where a city's paving hides the ground
  uniform mat3 uPavedAxes;   // the city's x, z and up
  uniform vec2 uPavedSize;   // height of its streets; metres across the map, 0: no city
  varying vec4 vBiome;
  varying vec3 vTerrainWorld;

  // Integer hash, so groundMix.js can reproduce it exactly on the CPU.
  float tHash(ivec3 p) {
    uint h = uint(p.x) * 374761393u + uint(p.y) * 668265263u + uint(p.z) * 1440662683u;
    h = (h ^ (h >> 13u)) * 1274126177u;
    return float((h ^ (h >> 16u)) & 0xffffu) / 65535.0;
  }
  float tNoise(vec3 x) {
    ivec3 i = ivec3(floor(x));
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(tHash(i), tHash(i + ivec3(1,0,0)), f.x),
                   mix(tHash(i + ivec3(0,1,0)), tHash(i + ivec3(1,1,0)), f.x), f.y),
               mix(mix(tHash(i + ivec3(0,0,1)), tHash(i + ivec3(1,0,1)), f.x),
                   mix(tHash(i + ivec3(0,1,1)), tHash(i + ivec3(1,1,1)), f.x), f.y), f.z);
  }

  struct TerrainSample { vec4 albedo; vec3 bump; float rough; float ao; };

  // One planar projection of one layer at one scale.
  void tPlane(inout TerrainSample s, vec2 uv, vec2 dx, vec2 dy, float layer, float w, int axis) {
    vec4 a = textureGrad(uTerrainAlbedo, vec3(uv, layer), dx, dy);
    vec4 n = textureGrad(uTerrainSurface, vec3(uv, layer), dx, dy);
    vec2 t = n.xy * 2.0 - 1.0;
    s.albedo += a * w;
    s.bump += (axis == 0 ? vec3(0.0, t.y, t.x) : axis == 1 ? vec3(t.x, 0.0, t.y) : vec3(t.x, t.y, 0.0)) * w;
    s.rough += n.b * w;
    s.ao += n.a * w;
  }

  // Axis-blended projection of one layer at one scale.
  void tProject(inout TerrainSample s, vec3 p, vec3 dpx, vec3 dpy, vec3 axisW, float layer, float w) {
    if (axisW.x > 0.02) tPlane(s, p.zy, dpx.zy, dpy.zy, layer, w * axisW.x, 0);
    if (axisW.y > 0.02) tPlane(s, p.xz, dpx.xz, dpy.xz, layer, w * axisW.y, 1);
    if (axisW.z > 0.02) tPlane(s, p.xy, dpx.xy, dpy.xy, layer, w * axisW.z, 2);
  }

  vec3 tAxisWeights(vec3 n, float sharpness) {
    vec3 w = pow(abs(n), vec3(sharpness));
    w /= w.x + w.y + w.z;
    w = max(w - 0.02, 0.0);
    return w / (w.x + w.y + w.z);
  }
`;

/** Is this ground out of sight under paving? */
const UNDER_PAVING = /* glsl */ `
  bool underPaving() {
    if (uPavedSize.y <= 0.0) return false;
    vec3 q = (vTerrainWorld - uTerrainCenter) * uPavedAxes;
    return q.z > 0.0 && textureLod(tPaved, q.xy * uPavedSize.x / (q.z * uPavedSize.y) + 0.5, 0.0).r > 0.5;
  }`;

/** Runs in place of <color_fragment>; leaves tNormalW/tRough/tAo for later chunks. */
const SPLAT = /* glsl */ `
  vec3 tLocal = vTerrainWorld - uTerrainCenter;
  vec3 tUp = normalize(tLocal);
  vec3 tGeoN = inverseTransformDirection(normalize(vNormal), viewMatrix);
  float tDist = length(vTerrainWorld - cameraPosition);
  vec3 tDx = dFdx(tLocal), tDy = dFdy(tLocal);

  // Broad variation: patches of a few metres and of tens of metres.
  float tN1 = tNoise(tLocal * 0.35);
  float tN2 = tNoise(tLocal * 0.047 + 19.0);
  float tN3 = tNoise(tLocal * 0.0083 + 7.0);
  float tPatch = tN1 * 0.45 + tN2 * 0.55;
  // From orbit those are finer than a pixel; borders wander on a larger scale.
  float tHigh = smoothstep(1200.0, 5000.0, tDist);
  if (tHigh > 0.0) tPatch = mix(tPatch, tN3 * 0.4 + tNoise(tLocal * 0.0021 + 3.0) * 0.6, tHigh);

  // --- Layer weights (groundMix.js mirrors these; change both) ---
  float slope = 1.0 - clamp(dot(tGeoN, tUp), 0.0, 1.0);
  float slopeN = slope + (tPatch - 0.5) * 0.10;
  float wRock = smoothstep(0.2, 0.34, slopeN);
  float wGravel = smoothstep(0.14, 0.26, slopeN) * (1.0 - wRock);
  float wSnow = smoothstep(0.25, 0.75, vBiome.y + (tPatch - 0.5) * 0.5) * (1.0 - smoothstep(0.22, 0.4, slopeN));
  float wSand = smoothstep(0.3, 0.7, vBiome.z + (tN1 - 0.5) * 0.3);
  float wLitter = smoothstep(0.3, 0.7, vBiome.x + (tPatch - 0.5) * 0.9);
  float wSoil = smoothstep(0.35, 0.8, vBiome.w + (tPatch - 0.5) * 0.9);

  float tW[7];
  float rest = 1.0;
  tW[6] = wSnow;            rest -= wSnow;
  tW[4] = rest * wRock;     rest -= tW[4];
  tW[3] = rest * wGravel;   rest -= tW[3];
  tW[5] = rest * wSand;     rest -= tW[5];
  tW[2] = rest * wSoil;     rest -= tW[2];
  tW[1] = rest * wLitter;   rest -= tW[1];
  tW[0] = rest;

  // --- Sampling scales: ~2.4 m tiles at the feet, ~13 m, ~90 m ---
  float fMid = smoothstep(7.0, 34.0, tDist);
  float fFar = smoothstep(90.0, 420.0, tDist);
  vec3 tScaleW = vec3(1.0 - fMid, fMid * (1.0 - fFar), fFar);

  vec3 tGroundAxis = tAxisWeights(tUp, 10.0);
  vec3 tRockAxis = tAxisWeights(tGeoN, 6.0);
  vec3 tAlbedo = vec3(0.0), tBump = vec3(0.0);
  float tRough = 0.0, tAo = 0.0, tTotal = 0.0;

  for (int i = 0; i < 7; i++) {
    if (tW[i] < 0.012) continue;
    bool steep = i == 3 || i == 4;
    vec3 axisW = steep ? tRockAxis : tGroundAxis;
    TerrainSample s = TerrainSample(vec4(0.0), vec3(0.0), 0.0, 0.0);
    float size = i == 4 ? 1.9 : i == 5 ? 1.3 : 1.0;
    if (tScaleW.x > 0.01) { float k = 1.0 / (2.4 * size); tProject(s, tLocal * k, tDx * k, tDy * k, axisW, float(i), tScaleW.x); }
    if (tScaleW.y > 0.01) { float k = 1.0 / (13.0 * size); 
      // Axes are permuted at this scale so its tiling never lines up with the others.
      TerrainSample m = TerrainSample(vec4(0.0), vec3(0.0), 0.0, 0.0);
      tProject(m, tLocal.yzx * k + 0.37, tDx.yzx * k, tDy.yzx * k, axisW.yzx, float(i), tScaleW.y);
      s.albedo += m.albedo; s.bump += m.bump.zxy; s.rough += m.rough; s.ao += m.ao;
    }
    if (tScaleW.z > 0.01) { float k = 1.0 / (90.0 * size); tProject(s, tLocal * k + 0.71, tDx * k, tDy * k, axisW, float(i), tScaleW.z); }

    // Height blending: the taller texel wins near a border.
    float hw = tW[i] * (0.08 + pow(s.albedo.a, 1.5) * 1.6 + tW[i] * 1.5);
    hw *= hw;

    vec3 mean = uLayerMean[i];
    vec3 detail = clamp(s.albedo.rgb / mean, 0.0, 3.2);
    vec3 natural = mean;
    if (i == 0) {
      natural = mix(vec3(0.112, 0.160, 0.042), vec3(0.205, 0.200, 0.078), smoothstep(0.42, 0.78, tN2));
      // Seen from further off a meadow is a patchwork: lush hollows, dry rises,
      // bracken, and tussocks that shade each other.
      float foot = max(length(tDx), length(tDy));
      float lush = tNoise(tLocal * 0.019 + 41.0), fern = tNoise(tLocal * 0.031 + 83.0);
      vec3 field = mix(natural, vec3(0.062, 0.108, 0.030), smoothstep(0.5, 0.78, lush) * 0.85);
      field = mix(field, vec3(0.215, 0.185, 0.085), smoothstep(0.5, 0.2, lush) * 0.5 * smoothstep(0.35, 0.7, tN1 * 0.5 + tN3 * 0.5));
      field = mix(field, vec3(0.120, 0.088, 0.042), smoothstep(0.66, 0.8, fern + (tN1 - 0.5) * 0.24) * 0.6);
      float tuft = mix(tNoise(tLocal * 1.9), 0.5, smoothstep(0.12, 0.5, foot)), clump = mix(tNoise(tLocal * 0.62 + 5.0), 0.5, smoothstep(0.4, 1.6, foot));
      field *= 0.52 + 0.58 * tuft + 0.4 * clump;
      // Blades stand up: against the light they glow, along it they pale.
      vec3 look = normalize(vTerrainWorld - cameraPosition);
      float graze = pow(1.0 - abs(dot(look, tUp)), 3.0);
      field *= 1.0 + graze * (0.35 + 0.5 * pow(max(dot(look, uTerrainSun), 0.0), 2.0));
      natural = mix(natural, field, fMid);
    }
    if (i == 1) natural = mix(vec3(0.118, 0.072, 0.034), vec3(0.165, 0.105, 0.050), tN2);
    if (i == 2) natural = mix(vec3(0.105, 0.078, 0.048), vec3(0.150, 0.115, 0.072), tN2);
    if (i == 3) natural = vec3(0.150, 0.125, 0.092);
    if (i == 4) natural = mix(vec3(0.17, 0.155, 0.135), vec3(0.25, 0.225, 0.19), tN3);
    if (i == 5) natural = vec3(0.42, 0.34, 0.22);
    if (i == 6) natural = vec3(0.74, 0.77, 0.82);
    // Snow and sand keep their colour on every world; rock leans on the palette.
    float own = i == 6 ? max(uNatural, 0.55) : i == 1 ? min(uNatural * 1.3, 1.0) : uNatural;
    vec3 tint = mix(vColor, natural, own * (1.0 - 0.35 * smoothstep(600.0, 5000.0, tDist)));
    tAlbedo += detail * tint * hw;
    tBump += s.bump * hw * (i == 6 ? 0.7 : i == 4 ? 1.35 : 1.0);
    tRough += s.rough * hw;
    tAo += s.ao * hw;
    tTotal += hw;
  }
  tAlbedo /= tTotal; tBump /= tTotal; tRough /= tTotal; tAo /= tTotal;

  tAlbedo *= 0.78 + 0.44 * mix(tPatch, tN3, 0.5 * fMid);
  // Ground the water has just left: dark, and smooth enough to shine.
  if (uShore > 0.0 && tDist < 900.0) {
    float above = length(tLocal) - uShore - (tN1 - 0.5) * 0.35 - (tN2 - 0.5) * 0.5;
    float damp = smoothstep(1.15, 0.25, above) * (1.0 - wSnow);
    tAlbedo *= mix(vec3(1.0), vec3(0.43, 0.41, 0.39), damp);
    tRough = mix(tRough, 0.42, damp * 0.8);
    tBump *= 1.0 - 0.5 * damp;
  }
  diffuseColor.rgb = tAlbedo;

  float bumpK = mix(1.15, 0.55, fFar);
  // --- Lava showing through cracked basalt: near the sea, and in hot patches ---
  vec3 tGlow = vec3(0.0);
  if (uMolten > 0.0) {
    float above = length(tLocal) - uMolten;
    float hot = max(smoothstep(0.58, 0.8, tNoise(tLocal * 0.0042 + 3.0)) * (1.0 - smoothstep(40.0, 130.0, above)), smoothstep(12.0, 0.5, above) * (0.35 + 0.65 * smoothstep(0.3, 0.6, tN2)));
    hot *= 1.0 - smoothstep(0.1, 0.3, slopeN);
    if (hot > 0.01) {
      float foot = max(length(tDx), length(tDy));
      vec3 warp = (vec3(tN1, tN2, tPatch) - 0.5) * 1.6;
      float big = 0.0, fine = 0.0;
      vec3 q = (tLocal + warp) / 74.0, qx = tDx / 74.0, qy = tDy / 74.0;
      if (tGroundAxis.x > 0.02) { big += textureGrad(uSea, q.zy, qx.zy, qy.zy).a * tGroundAxis.x; fine += textureGrad(uSea, q.zy * 4.3, qx.zy * 4.3, qy.zy * 4.3).a * tGroundAxis.x; }
      if (tGroundAxis.y > 0.02) { big += textureGrad(uSea, q.xz, qx.xz, qy.xz).a * tGroundAxis.y; fine += textureGrad(uSea, q.xz * 4.3, qx.xz * 4.3, qy.xz * 4.3).a * tGroundAxis.y; }
      if (tGroundAxis.z > 0.02) { big += textureGrad(uSea, q.xy, qx.xy, qy.xy).a * tGroundAxis.z; fine += textureGrad(uSea, q.xy * 4.3, qx.xy * 4.3, qy.xy * 4.3).a * tGroundAxis.z; }
      // Ragged edges: pebbles and small cracks break the line.
      float wide = (0.025 + 0.075 * hot * hot) * (0.45 + 1.1 * tN1);
      big += (tAlbedo.g / max(vColor.g, 0.01) - 1.0) * 0.012;
      float seam = mix(smoothstep(wide, wide * 0.3, big), wide * 1.3, smoothstep(0.3, 2.2, foot));
      float thin = mix(smoothstep(0.11, 0.02, fine), 0.12, smoothstep(0.05, 0.4, foot)) * smoothstep(0.35, 0.9, hot) * 0.5;
      float heat = max(seam, thin) * hot * (0.55 + 0.45 * tNoise(tLocal * 0.11 + 31.0));
      float warmth = smoothstep(0.5, 0.0, big) * hot;
      tGlow = vec3(2.4, 0.5, 0.08) * (heat * heat * 2.2 + heat * 0.25 + warmth * warmth * 0.035);
      diffuseColor.rgb *= 1.0 - 0.6 * warmth;
    }
  }

  vec3 tNormalW = normalize(tGeoN + (tBump - tGeoN * dot(tBump, tGeoN)) * bumpK);
`;

const PAVED_TEXELS = 1024;
const PAVED_STEP = 2; // metres

/** Where the ground lies well inside the part lowered under the paving. */
function pavedMap(plan) {
  const n = PAVED_TEXELS;
  const at = (i) => (i + 0.5 - n / 2) * PAVED_STEP;
  const low = new Uint8Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) low[j * n + i] = plan.sunk(at(i), at(j)) ? 1 : 0;
  // The ground comes up again in a slope around it: stay two texels clear.
  const data = new Uint8Array(n * n);
  for (let j = 2; j < n - 2; j++) {
    for (let i = 2; i < n - 2; i++) {
      let all = 1;
      for (let b = -2; b <= 2 && all; b++) for (let a = -2; a <= 2; a++) all &= low[(j + b) * n + i + a];
      data[j * n + i] = all * 255;
    }
  }
  const map = new THREE.DataTexture(data, n, n, THREE.RedFormat);
  map.needsUpdate = true;
  return map;
}

/**
 * @param {import('../PlanetDescriptor.js').PlanetDescriptor} descriptor
 * @param {object} hazeUniforms shared per-planet haze uniforms
 * @param {object} cover the planet's clouds (see coverUniforms)
 * @returns {THREE.MeshStandardMaterial}
 */
export function createTerrainMaterial(descriptor, hazeUniforms, cover) {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 1, metalness: 0,
  });
  let hazeHook = null;
  if (descriptor.hasAtmosphere) {
    applyAtmosphericHaze(material, hazeUniforms);
    hazeHook = material.onBeforeCompile;
  }
  const textures = getTerrainTextureUniforms();
  const vegetated = descriptor.archetype === 'terran' || descriptor.archetype === 'ocean';
  const own = {
    tPaved: { value: null },
    uPavedAxes: { value: new THREE.Matrix3() },
    uPavedSize: { value: new THREE.Vector2() },
    uTerrainCenter: hazeUniforms.uPlanetCenter,
    uTerrainSun: hazeUniforms.uSunDirPlanet,
    uShore: { value: descriptor.hasOcean && seaKind(descriptor) === 'water' ? descriptor.radius + SEA_LEVEL : 0 },
    uNatural: { value: NATURAL[descriptor.archetype] ?? 0.1 },
    uVegetated: { value: vegetated ? 1 : 0 },
    uSea: { value: seaPattern() },
    uMolten: { value: descriptor.hasOcean && seaKind(descriptor) === 'lava' ? descriptor.radius + SEA_LEVEL : 0 },
  };

  /** Hardly shade the ground that a standing city covers; no site: all in full. */
  material.userData.pave = (site) => {
    own.tPaved.value?.dispose();
    own.tPaved.value = site ? pavedMap(site.plan) : null;
    own.uPavedSize.value.set(site?.radius ?? 0, site ? PAVED_TEXELS * PAVED_STEP : 0);
    if (site) own.uPavedAxes.value.set(site.x.x, site.z.x, site.dir.x, site.x.y, site.z.y, site.dir.y, site.x.z, site.z.z, site.dir.z);
  };

  material.onBeforeCompile = (shader, renderer) => {
    hazeHook?.(shader, renderer);
    Object.assign(shader.uniforms, textures, own, cover);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aBiome;
        varying vec4 vBiome;
        varying vec3 vTerrainWorld;`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        vBiome = aBiome;
        vTerrainWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${PARS}\n${COVER_GLSL}`)
      .replace('#include <color_fragment>', SPLAT)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(tRough, 0.35, 1.0);')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += tGlow;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(tNormalW, 0.0)).xyz);')
      .replace('#include <aomap_fragment>', `
        reflectedLight.indirectDiffuse *= tAo;
        reflectedLight.indirectSpecular *= tAo * 0.6;
        reflectedLight.directDiffuse *= mix(1.0, tAo, 0.35);
        // Cloud shadows drift over the land; nearby it would show that plants have none.
        reflectedLight.directDiffuse *= mix(1.0, coverShade(tUp, uTerrainSun), smoothstep(350.0, 1400.0, tDist));`);
    // Seen at a low angle there is a slit between lawn and kerb: shaded soil.
    if (hazeHook) {
      shader.fragmentShader = skipWhere(shader.fragmentShader, UNDER_PAVING, 'underPaving()', `
        #include <logdepthbuf_fragment>
        gl_FragColor = vec4(mix(vec3(0.1, 0.085, 0.05), vColor, 0.4) * dot(uHazeAway, vec3(0.3, 0.5, 0.2)), 1.0);`);
    }
  };
  material.customProgramCacheKey = () => `terrain-splat:${descriptor.hasAtmosphere ? 'haze' : 'airless'}`;
  return material;
}
