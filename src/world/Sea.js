import * as THREE from 'three';
import { COVER_GLSL } from './Clouds.js';
import { applyAtmosphericHaze, skipWhere } from './hazeShader.js';

/**
 * The surface of a planet's sea: open water, a frozen sheet, or lava.
 *
 * The mesh is built by QuadtreeSphere together with each terrain patch, so it
 * has the same level of detail and knows how deep it is at every vertex
 * (`aDepth`). That gives water clear shallows, a soft shoreline with foam, and
 * a colour that deepens away from the coast, from a beach or from orbit.
 */

/** Height of the sea surface above the planet's radius. */
export const SEA_LEVEL = 0.5;

/** Shared clock for every sea. */
export const seaTime = { value: 0 };

let pattern = null;

/**
 * One tileable picture for every sea. R, G: slope of small waves; B: their
 * height; A: distance to the nearest edge in a cell pattern, for foam, cracks
 * in ice, and the glowing seams between plates of lava.
 */
export function seaPattern() {
  if (pattern) return pattern;
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  let seed = 7;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

  // Waves: many small sines with whole numbers of periods, mostly downwind.
  const waves = [];
  for (let i = 0; i < 26; i++) {
    const k = 2 + Math.pow(random(), 1.6) * 17;
    const a = (random() - 0.5) * 2.5;
    const x = Math.round(Math.cos(a) * k), y = Math.round(Math.sin(a) * k);
    const length = Math.hypot(x, y) || 1;
    waves.push({ x: x * Math.PI * 2, y: y * Math.PI * 2, phase: random() * 6.283, amp: 1 / (length * Math.sqrt(length)) });
  }
  const grid = 7;
  const points = Array.from({ length: grid * grid }, () => [random(), random()]);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      let h = 0, sx = 0, sy = 0;
      for (const w of waves) {
        const p = w.x * u + w.y * v + w.phase;
        const c = Math.cos(p) * w.amp;
        h += Math.sin(p) * w.amp;
        sx += c * w.x;
        sy += c * w.y;
      }
      let near = 9, second = 9;
      const gx = Math.floor(u * grid), gy = Math.floor(v * grid);
      for (let j = -1; j <= 1; j++) {
        for (let i = -1; i <= 1; i++) {
          const q = points[((gy + j + grid) % grid) * grid + ((gx + i + grid) % grid)];
          const d = Math.hypot(gx + i + q[0] - u * grid, gy + j + q[1] - v * grid);
          if (d < near) { second = near; near = d; } else if (d < second) second = d;
        }
      }
      const o = (y * size + x) * 4;
      data[o] = THREE.MathUtils.clamp(127.5 + sx * 9, 0, 255);
      data[o + 1] = THREE.MathUtils.clamp(127.5 + sy * 9, 0, 255);
      data[o + 2] = THREE.MathUtils.clamp(127.5 + h * 95, 0, 255);
      data[o + 3] = Math.min(255, (second - near) * 255);
    }
  }
  pattern = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  pattern.wrapS = pattern.wrapT = THREE.RepeatWrapping;
  pattern.magFilter = THREE.LinearFilter;
  pattern.minFilter = THREE.LinearMipmapLinearFilter;
  pattern.generateMipmaps = true;
  pattern.anisotropy = 8;
  pattern.needsUpdate = true;
  return pattern;
}

const PARS = /* glsl */ `
  uniform sampler2D uSea;
  uniform float uSeaTime;
  uniform vec3 uSkyUp;
  varying float vDepth;
  varying vec3 vSeaPos;

  /** The pattern wrapped round the planet: each flat side of a cube, blended. */
  vec4 seaSample(vec3 p, vec3 dx, vec3 dy, vec3 w, float tile, vec2 drift, out vec3 slope) {
    vec4 sum = vec4(0.0);
    slope = vec3(0.0);
    float k = 1.0 / tile;
    if (w.x > 0.01) { vec4 s = textureGrad(uSea, p.zy * k + drift, dx.zy * k, dy.zy * k); sum += s * w.x; slope += vec3(0.0, s.g - 0.5, s.r - 0.5) * w.x; }
    if (w.y > 0.01) { vec4 s = textureGrad(uSea, p.xz * k + drift, dx.xz * k, dy.xz * k); sum += s * w.y; slope += vec3(s.r - 0.5, 0.0, s.g - 0.5) * w.y; }
    if (w.z > 0.01) { vec4 s = textureGrad(uSea, p.xy * k + drift, dx.xy * k, dy.xy * k); sum += s * w.z; slope += vec3(s.r - 0.5, s.g - 0.5, 0.0) * w.z; }
    return sum;
  }
  vec3 seaUp, seaN, seaV;
  float seaFar;
`;

/** Sets up where we are; shared by all three. */
const PLACE = /* glsl */ `
  seaUp = normalize(vSeaPos);
  seaV = normalize(cameraPosition - vHazeWorldPos);
  seaFar = distance(cameraPosition, vHazeWorldPos);
  vec3 seaW = pow(abs(seaUp), vec3(8.0));
  seaW /= seaW.x + seaW.y + seaW.z;
  vec3 seaDx = dFdx(vSeaPos), seaDy = dFdy(vSeaPos);
  vec3 s1, s2, s3, s4;
  float t = uSeaTime;
`;

const WATER = /* glsl */ `{
  ${PLACE}
  // Gusts: wind roughens some stretches and leaves others glassy.
  float gust = smoothstep(0.25, 0.75, seaSample(vSeaPos, seaDx, seaDy, seaW, 1370.0, vec2(t * 0.0011, 0.0), s4).b
    * 0.55 + seaSample(vSeaPos, seaDx, seaDy, seaW, 311.0, vec2(-t * 0.003, t * 0.002), s3).b * 0.45);
  vec4 near = seaSample(vSeaPos, seaDx, seaDy, seaW, 7.3, vec2(t * 0.05, t * 0.022), s1);
  vec4 mid = seaSample(vSeaPos.yzx, seaDx.yzx, seaDy.yzx, seaW.yzx, 31.0, vec2(-t * 0.021, t * 0.03), s2);
  s2 = s2.zxy;
  float calm = smoothstep(0.0, 5.0, vDepth) * 0.75 + 0.25;
  vec3 slope = s1 * (0.14 + 0.16 * gust) + s2 * (0.16 + 0.2 * gust) + s3 * 0.14 + s4 * 0.05;
  slope *= calm * (1.0 - 0.75 * smoothstep(300.0, 9000.0, seaFar));
  seaN = normalize(seaUp - (slope - seaUp * dot(slope, seaUp)));

  // Clear over sand, dark over the deep.
  float d = max(vDepth, 0.0);
  float path = d * (1.0 + 0.8 * (1.0 - max(dot(seaV, seaUp), 0.0)));
  vec3 shallow = vec3(0.022, 0.125, 0.118) + diffuse * 0.4;
  // From high up deep water is almost black; its blue is the air's.
  vec3 open = mix(diffuse, vec3(0.006, 0.024, 0.052) + diffuse * 0.12, smoothstep(600.0, 5000.0, seaFar));
  diffuseColor.rgb = mix(shallow, open, 1.0 - exp(-path * 0.16));
  diffuseColor.a = 1.0 - exp(-path * 0.3);

  // Foam: lines that roll up the beach, and a few whitecaps in the gusts.
  float lace = near.a * 0.6 + mid.a * 0.4;
  float roll = sin(d * 4.2 + t * 0.9 + (mid.b - 0.5) * 7.0) * 0.5 + 0.5;
  float foam = smoothstep(1.25, 0.05, d) * smoothstep(0.55 - 0.4 * roll, 0.0, lace) * (0.35 + 0.65 * roll);
  foam = max(foam, smoothstep(0.1, 0.0, d) * smoothstep(0.75, 0.2, lace) * 0.45);
  foam += smoothstep(0.80, 0.93, near.b * 0.45 + mid.b * 0.55 + gust * 0.12) * smoothstep(0.3, 0.05, near.a) * smoothstep(4.0, 12.0, d) * 0.7;
  foam *= exp(-seaFar / 700.0);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.82, 0.87, 0.88), clamp(foam, 0.0, 1.0));
  diffuseColor.a = max(diffuseColor.a, clamp(foam, 0.0, 0.92));
  // Waves too small to draw still spread the sun's reflection.
  roughnessFactor = mix(0.07, 0.34, smoothstep(20.0, 5000.0, seaFar)) + 0.05 * gust;
  roughnessFactor = mix(roughnessFactor, 0.9, clamp(foam, 0.0, 1.0));
}`;

const ICE = /* glsl */ `{
  ${PLACE}
  vec4 wide = seaSample(vSeaPos, seaDx, seaDy, seaW, 410.0, vec2(0.0), s4);
  vec4 mid = seaSample(vSeaPos.yzx, seaDx.yzx, seaDy.yzx, seaW.yzx, 67.0, vec2(wide.r * 0.2, wide.g * 0.2), s2);
  vec4 near = seaSample(vSeaPos, seaDx, seaDy, seaW, 11.0, vec2(mid.r * 0.12, mid.g * 0.12), s1);
  s2 = s2.zxy;
  float snow = smoothstep(0.42, 0.62, wide.b * 0.45 + mid.b * 0.4 + near.b * 0.15);
  float crack = max(smoothstep(0.045, 0.0, mid.a), smoothstep(0.03, 0.0, near.a) * 0.55) * (1.0 - snow) * exp(-seaFar / 2600.0);
  vec3 ice = diffuse * vec3(0.42, 0.66, 0.82) * (0.75 + 0.5 * near.b);
  diffuseColor.rgb = mix(mix(ice, vec3(0.86, 0.92, 0.95), crack), vec3(0.84, 0.88, 0.92), snow);
  diffuseColor.a = 1.0;
  vec3 slope = s1 * 0.05 + s2 * (0.05 + 0.22 * snow) + s1 * 0.25 * snow;
  seaN = normalize(seaUp - (slope - seaUp * dot(slope, seaUp)) * exp(-seaFar / 1500.0));
  roughnessFactor = mix(0.16 + 0.2 * crack, 0.85, snow);
}`;

const LAVA = /* glsl */ `{
  ${PLACE}
  vec4 wide = seaSample(vSeaPos, seaDx, seaDy, seaW, 520.0, vec2(t * 0.0006, 0.0), s4);
  vec2 warp = (wide.rg - 0.5) * 0.9;
  vec4 mid = seaSample(vSeaPos.yzx, seaDx.yzx, seaDy.yzx, seaW.yzx, 88.0, warp + vec2(t * 0.0012, t * 0.0008), s2);
  vec4 near = seaSample(vSeaPos, seaDx, seaDy, seaW, 17.0, warp * 2.0 + (mid.rg - 0.5) * 0.35 + vec2(t * 0.002, 0.0), s1);
  s2 = s2.zxy;
  // Seams thinner than a pixel would only sparkle; leave their average glow.
  float foot = max(length(seaDx), length(seaDy));
  float seam = max(mix(smoothstep(0.30, 0.0, mid.a), 0.42, smoothstep(0.5, 4.5, foot)),
    mix(smoothstep(0.16, 0.0, near.a) * 0.7, 0.12, smoothstep(0.08, 0.4, foot)));
  float pool = smoothstep(0.60, 0.78, wide.b * 0.6 + mid.b * 0.4);
  float heat = clamp(max(seam * seam, pool) * (0.75 + 0.25 * sin(t * 0.6 + mid.b * 20.0)), 0.0, 1.0);
  // Molten edges where the sea meets the shore; an even glow from far away.
  heat = max(heat, smoothstep(2.2, 0.0, vDepth) * 0.9);
  heat = mix(heat, 0.34 + 0.3 * pool, smoothstep(1500.0, 9000.0, seaFar));
  diffuseColor.rgb = vec3(0.035, 0.03, 0.03) * (0.6 + 0.8 * near.b);
  diffuseColor.a = 1.0;
  totalEmissiveRadiance = diffuse * (heat * heat * 1.5 + heat * 0.12);
  vec3 slope = (s1 * 0.5 + s2 * 0.6) * (1.0 - heat);
  seaN = normalize(seaUp - (slope - seaUp * dot(slope, seaUp)) * exp(-seaFar / 1500.0));
  roughnessFactor = mix(0.75, 0.35, heat);
}`;

/** @returns {'water'|'ice'|'lava'} */
export function seaKind(descriptor) {
  const c = descriptor.oceanColor;
  if (c.r > 1) return 'lava';
  return c.r > 0.3 ? 'ice' : 'water';
}

/**
 * @param {import('./PlanetDescriptor.js').PlanetDescriptor} descriptor
 * @param {object} hazeUniforms the planet's shared uniforms (see hazeShader)
 * @param {THREE.Color} zenith live colour of the sky overhead
 * @param {object} cover the planet's clouds (see coverUniforms)
 */
export function createSeaMaterial(descriptor, hazeUniforms, zenith, cover) {
  const kind = seaKind(descriptor);
  const water = kind === 'water';
  const material = new THREE.MeshStandardMaterial({
    color: descriptor.oceanColor,
    roughness: 0.1,
    metalness: 0,
    transparent: water,
    forceSinglePass: true, // flat, so front and back never need sorting
    side: water ? THREE.DoubleSide : THREE.FrontSide,
  });
  applyAtmosphericHaze(material, hazeUniforms);
  const haze = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    haze(shader, renderer);
    Object.assign(shader.uniforms, cover);
    shader.uniforms.uSea = { value: seaPattern() };
    shader.uniforms.uSeaTime = seaTime;
    shader.uniforms.uSkyUp = { value: zenith };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aDepth;
        uniform vec3 uPlanetCenter;
        uniform float uSeaTime;
        varying float vDepth;
        varying vec3 vSeaPos;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vDepth = aDepth;
        vSeaPos = (modelMatrix * vec4(transformed, 1.0)).xyz - uPlanetCenter;
        ${water ? `{
          // A slow swell near the viewer; finer waves are in the shading.
          float reach = distance(vSeaPos + uPlanetCenter, cameraPosition);
          float size = smoothstep(240.0, 50.0, reach) * smoothstep(0.2, 6.0, aDepth) * 0.16;
          if (size > 0.0) {
            float w = sin(dot(vSeaPos, vec3(0.21, 0.13, 0.17)) + uSeaTime * 1.1)
              + sin(dot(vSeaPos, vec3(-0.14, 0.24, 0.11)) + uSeaTime * 0.9)
              + sin(dot(vSeaPos, vec3(0.31, -0.19, 0.37)) - uSeaTime * 1.5) * 0.5;
            transformed += normalize(vSeaPos) * w * size;
          }
        }` : ''}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${PARS}\n${COVER_GLSL}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${{ water: WATER, ice: ICE, lava: LAVA }[kind]}`)
      .replace('#include <normal_fragment_maps>', `
        if (!gl_FrontFacing) seaN = -seaN;
        normal = normalize((viewMatrix * vec4(seaN, 0.0)).xyz);`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        // Under a sky the sea mirrors that, not the stars.
        reflectedLight.indirectSpecular *= 1.0 - uHazeLow;
        reflectedLight.directSpecular *= 1.0 - 0.5 * smoothstep(1500.0, 8000.0, seaFar);
        {
          float lit = mix(1.0, coverShade(seaUp, uSunDirPlanet), smoothstep(350.0, 1400.0, seaFar));
          reflectedLight.directSpecular *= lit * lit;
          reflectedLight.directDiffuse *= lit;
        }`)
      .replace('#include <opaque_fragment>', `{
          vec3 bounce = reflect(-seaV, seaN);
          float high = max(dot(bounce, seaUp), 0.0);
          float face = 0.5 + 0.5 * dot(bounce, uSunDirPlanet);
          vec3 mirrored = mix(mix(uHazeAway, uHazeSun, face * face * face), uSkyUp, pow(high, 0.5));
          // Close by, what stands on the shore is in it too.
          float held = mirrorHolds(vHazeWorldPos) * smoothstep(260.0, 90.0, seaFar);
          if (held > 0.0) mirrored = mix(mirrored, mirrorAt(vHazeWorldPos, normalize(bounce + seaUp * max(0.02 - dot(bounce, seaUp), 0.0)), 0.06 + roughnessFactor * 0.6), held);
          float facing = clamp(dot(seaN, seaV), 0.0, 1.0);
          float spread = smoothstep(60.0, 3000.0, seaFar);
          float shine = 0.02 + (0.98 - 0.45 * spread) * pow(1.0 - max(facing, 0.05 + 0.1 * spread), 5.0);
          shine *= uHazeLow * (1.0 - roughnessFactor) * ${water ? '1.0' : kind === 'ice' ? '0.8' : '0.2'};
          outgoingLight = outgoingLight * (1.0 - shine) + mirrored * shine;
          ${water ? `diffuseColor.a = gl_FrontFacing ? clamp(diffuseColor.a + shine * smoothstep(0.0, 0.5, vDepth), 0.0, 0.995) : 0.55;` : ''}
        }
        #include <opaque_fragment>`);
    // Patches reach inland, under the ground.
    shader.fragmentShader = skipWhere(shader.fragmentShader, '', 'vDepth < -1.5');
  };
  material.customProgramCacheKey = () => `sea-${kind}`;
  return material;
}
