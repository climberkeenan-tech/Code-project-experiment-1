import * as THREE from 'three';
import { applyAtmosphericHaze } from '../hazeShader.js';

/**
 * One material recipe for everything that grows or lies on the ground.
 *
 * Shared behaviour, all in the vertex shader and driven by `plantUniforms`:
 *   - distance fade in/out per detail level (dithered for trees, scaled down
 *     into the ground for small plants), so levels blend instead of popping
 *   - wind: gusts sweep across the ground, trunks sway, leaves flutter
 *   - a clear zone around the parked ship, and grass bending from the player
 *
 * Leaves also let sunlight through: lit from behind they glow, and because the
 * light term carries the shadow, they only do so where the sun reaches them.
 */
export const plantUniforms = {
  uWindTime: { value: 0 },
  /** 1 on frozen worlds: snow lies on everything that faces up. */
  uSnow: { value: 0 },
  uWindDir: { value: new THREE.Vector3(1, 0, 0) },
  /** Viewer and walker, planet-local. */
  uViewer: { value: new THREE.Vector3() },
  uWalker: { value: new THREE.Vector3(0, 0, 1e9) },
  /** xyz centre (planet-local), w radius. */
  uClear: { value: new THREE.Vector4(0, 0, 0, 0) },
};

/** Haze of whichever planet the vegetation is standing on. */
export const plantHaze = {
  uHazeColor: { value: new THREE.Color(0.5, 0.7, 0.9) },
  uHazeDensity: { value: 0 },
  uPlanetCenter: { value: new THREE.Vector3() },
  uSunDirPlanet: { value: new THREE.Vector3(0, 1, 0) },
  uHazeSun: { value: new THREE.Color() },
  uHazeAway: { value: new THREE.Color() },
  uHazeLow: { value: 0 },
};

const VERTEX_PARS = /* glsl */ `
  uniform float uWindTime;
  uniform vec3 uWindDir, uViewer, uWalker;
  uniform vec4 uClear;
  uniform vec4 uFade;    // in start, in end, out start, out end (metres)
  uniform vec4 uBend;    // sway, flutter, height, push
  attribute vec4 aInst;
  varying vec3 vPlantTint;
  varying vec2 vPlantFade;
  varying vec3 vSnowUp, vSnowAt;
`;

const PLACE = /* glsl */ `
  #ifdef USE_INSTANCING
  {
    vec3 iPos = instanceMatrix[3].xyz;
    vec3 iUp = normalize(iPos);
    float iDist = distance(iPos, uViewer);
    vPlantTint = aInst.rgb;
    vSnowUp = (viewMatrix * vec4(iUp, 0.0)).xyz;
    vSnowAt = mat3(instanceMatrix) * position;
    vPlantFade.x = uFade.y > 0.0 ? smoothstep(uFade.x, uFade.y, iDist) : 1.0;
    vPlantFade.y = 1.0 - smoothstep(uFade.z, uFade.w, iDist);
    if (distance(iPos, uClear.xyz) < uClear.w) vPlantFade.y = 0.0;

    vec3 wind = uWindDir - iUp * dot(uWindDir, iUp);
    mat3 iBasis = mat3(instanceMatrix);
    vec3 iScale2 = vec3(dot(iBasis[0], iBasis[0]), dot(iBasis[1], iBasis[1]), dot(iBasis[2], iBasis[2]));
    vec3 windObj = (wind * iBasis) / max(iScale2, vec3(1e-6));
    vec3 wPos = iPos + iBasis * transformed;
    float along = dot(wPos, uWindDir);
    float gust = 0.55 + 0.45 * sin(along * 0.055 - uWindTime * 1.15)
      * sin(along * 0.021 + dot(wPos, vec3(0.031, 0.017, 0.043)) - uWindTime * 0.4);

    #ifdef PLANT_BLADES
      // aBlade: x rank, y height along the blade, z phase
      float keep = smoothstep(aBlade.x - 0.02, aBlade.x + 0.14, aInst.w * vPlantFade.x * vPlantFade.y);
      float t2 = aBlade.y * aBlade.y;
      float shimmer = sin(uWindTime * 3.1 + aBlade.z * 6.28 + along * 0.6);
      transformed = mix(vec3(aBladeRoot.x, 0.0, aBladeRoot.y), transformed, keep);
      transformed.y *= keep;
      transformed += windObj * uBend.x * t2 * (gust + 0.22 * shimmer) * keep;
      vec3 away = iPos + iBasis * vec3(aBladeRoot.x, 0.0, aBladeRoot.y) - uWalker;
      float push = (1.0 - smoothstep(0.25, 0.95, length(away))) * uBend.w * t2;
      transformed += ((normalize(away + 1e-4) * iBasis) / max(iScale2, vec3(1e-6))) * push;
      transformed.y -= push * 0.55 * aBlade.y;
      if (keep <= 0.001) transformed = vec3(0.0);
      vBladeT = aBlade.y;
      vBladeRank = fract(aBlade.x * 7.13 + aBlade.z);
    #else
      float hN = clamp(transformed.y / uBend.z, 0.0, 1.0);
      float phase = dot(iPos, vec3(0.317, 0.181, 0.471));
      float sway = uBend.x * hN * hN * (gust * 0.9 + 0.35 * sin(uWindTime * 1.25 + phase));
      transformed += windObj * sway;
      float flut = uBend.y * (0.4 + 0.6 * hN)
        * sin(uWindTime * 4.3 + phase * 2.3 + transformed.x * 2.7 + transformed.y * 1.9 + transformed.z * 2.1);
      transformed += objectNormal * flut * (0.5 + gust);
      if (uBend.w > 0.0) {
        // Undergrowth gives way to whoever wades through it.
        vec3 away = wPos - uWalker;
        away -= iUp * dot(away, iUp);
        float gap = length(away);
        float push = (1.0 - smoothstep(0.15, 1.0, gap)) * uBend.w * hN;
        transformed += (((away / (gap + 1e-3)) * push - iUp * push * 0.35) * iBasis) / max(iScale2, vec3(1e-6));
      }
      #ifdef PLANT_SHRINK
        transformed *= vPlantFade.x * vPlantFade.y;
      #endif
      if (vPlantFade.x * vPlantFade.y <= 0.001) transformed = vec3(0.0);
    #endif
  }
  #endif
`;

const BLADE_PARS = /* glsl */ `
  attribute vec3 aBlade;
  attribute vec2 aBladeRoot;
  varying float vBladeT;
  varying float vBladeRank;
`;

const DITHER = /* glsl */ `
  {
    float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    if (ign >= vPlantFade.y || ign < 1.0 - vPlantFade.x) discard;
  }
`;

/** Extra light a thin leaf passes when the sun is behind it. */
const TRANSLUCENT = /* glsl */ `
  uniform vec3 uThrough;
  void RE_Direct_Leaf(const in IncidentLight directLight, const in vec3 geometryPosition,
      const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal,
      const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
    RE_Direct_Physical(directLight, geometryPosition, geometryNormal, geometryViewDir,
      geometryClearcoatNormal, material, reflectedLight);
    float back = saturate(0.35 - dot(geometryNormal, directLight.direction));
    float toSun = pow(saturate(dot(-geometryViewDir, directLight.direction)), 3.0);
    reflectedLight.directDiffuse += directLight.color * BRDF_Lambert(material.diffuseColor)
      * uThrough * (0.42 * back + 0.3 * toSun) * (1.0 - 0.9 * lying);
  }
  #undef RE_Direct
  #define RE_Direct RE_Direct_Leaf
`;

/**
 * @param {object} o
 * @param {'leaf'|'bark'|'blades'|'solid'} o.kind
 * @param {number[]} o.fade [inStart, inEnd, outStart, outEnd] in metres
 * @param {boolean} [o.shrink] fade by scaling down rather than dithering
 * @param {{sway?: number, flutter?: number, height?: number, push?: number}} [o.bend]
 * @param {number[]} [o.through] colour of light passing through a leaf
 * @param {object} [o.params] MeshStandardMaterial parameters
 */
/** Snow on upper sides, in clumps. `normal` and `vSnowUp` are in view space. */
const SNOW = /* glsl */ `
  if (uSnow > 0.0) {
    float clump = sin(vSnowAt.x * 3.1 + vSnowAt.y * 1.7) * sin(vSnowAt.y * 4.3 - vSnowAt.z * 2.2) * sin(vSnowAt.z * 3.7 + vSnowAt.x * 1.3)
      + 0.5 * sin(vSnowAt.x * 9.0 - vSnowAt.y * 7.0) * sin(vSnowAt.z * 8.0 + vSnowAt.y * 11.0);
    vec3 snowUp = normalize(vSnowUp);
    // From below you look at the bare undersides of the branches.
    float above = mix(0.3, 1.0, smoothstep(-0.45, 0.35, dot(normalize(vViewPosition), snowUp)));
    lying = smoothstep(0.5, 0.95, dot(normal, snowUp) + clump * 0.5) * above * uSnow;
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.67, 0.74), lying * 0.9);
  }
`;
export function createPlantMaterial(o) {
  const leafy = o.kind === 'leaf' || o.kind === 'blades';
  const material = new THREE.MeshStandardMaterial({
    roughness: 0.85, metalness: 0, envMapIntensity: 0.25,
    side: leafy ? THREE.DoubleSide : THREE.FrontSide,
    vertexColors: o.kind === 'leaf' || o.kind === 'bark',
    ...o.params,
  });
  if (o.kind === 'leaf') {
    material.alphaTest = 0.42;
    material.alphaToCoverage = true;
  }
  const bend = o.bend ?? {};
  const own = {
    uFade: { value: new THREE.Vector4(...o.fade) },
    uBend: { value: new THREE.Vector4(bend.sway ?? 0, bend.flutter ?? 0, bend.height ?? 1, bend.push ?? 0) },
    uThrough: { value: new THREE.Vector3(...(o.through ?? [1, 1, 0.5])) },
  };
  applyAtmosphericHaze(material, plantHaze);
  const hazeHook = material.onBeforeCompile;
  const defines = `${o.kind === 'blades' ? '#define PLANT_BLADES\n' : ''}${o.shrink ? '#define PLANT_SHRINK\n' : ''}`;

  material.onBeforeCompile = (shader, renderer) => {
    hazeHook(shader, renderer);
    Object.assign(shader.uniforms, plantUniforms, own);
    shader.vertexShader = defines + shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}${o.kind === 'blades' ? BLADE_PARS : ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${PLACE}`);
    let fs = defines + shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vPlantTint;
        varying vec2 vPlantFade;
        varying vec3 vSnowUp, vSnowAt;
        uniform float uSnow;
        float lying = 0.0; // snow on this spot, 0..1
        ${o.kind === 'blades' ? 'varying float vBladeT;\nvarying float vBladeRank;' : ''}`);
    if (!o.shrink && o.kind !== 'blades') {
      fs = fs.replace('#include <map_fragment>', `${DITHER}\n#include <map_fragment>`);
    }
    if (o.kind === 'blades') {
      fs = fs.replace('#include <color_fragment>', `
        float root = smoothstep(0.0, 0.75, vBladeT);
        vec3 dry = vec3(0.36, 0.29, 0.13);
        vec3 blade = mix(vPlantTint, dry, step(0.86, vBladeRank) * 0.75);
        blade *= 0.82 + 0.36 * fract(vBladeRank * 9.7);
        diffuseColor.rgb = blade * mix(0.34, 1.12, root);`);
    } else {
      fs = fs.replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vPlantTint;');
    }
    if (o.kind !== 'blades') fs = fs.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${SNOW}`);
    if (leafy) {
      // Cards are lit by the crown's rounded normals on both sides, so the
      // usual back-face flip would turn half of every tree black.
      fs = fs
        .replace('#include <normal_fragment_begin>', `
          vec3 normal = normalize(vNormal);
          #ifdef USE_NORMALMAP_TANGENTSPACE
            mat3 tbn = getTangentFrame(-vViewPosition, normal, vNormalMapUv);
          #endif
          vec3 nonPerturbedNormal = normal;`)
        .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${TRANSLUCENT}`);
      if (o.kind === 'leaf') {
        // Thin needles average away in the smaller mips; win the coverage back.
        fs = fs.replace('#include <map_fragment>', `#include <map_fragment>
          {
            vec2 texel = vMapUv * vec2(textureSize(map, 0));
            float mip = max(0.0, 0.5 * log2(max(dot(dFdx(texel), dFdx(texel)), dot(dFdy(texel), dFdy(texel)))));
            diffuseColor.a *= 1.0 + mip * 0.32;
          }`);
      }
    }
    shader.fragmentShader = fs;
  };
  material.customProgramCacheKey = () => `plant:${o.kind}:${o.shrink ? 1 : 0}`;
  return material;
}

/** Shadow-pass twin of a plant material (same wind, fade and cut-out). */
export function createPlantDepthMaterial(source, o) {
  const material = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide,
    map: o.kind === 'leaf' ? source.map : null, alphaTest: o.kind === 'leaf' ? 0.35 : 0,
  });
  const bend = o.bend ?? {};
  const own = {
    uFade: { value: new THREE.Vector4(...o.fade) },
    uBend: { value: new THREE.Vector4(bend.sway ?? 0, bend.flutter ?? 0, bend.height ?? 1, bend.push ?? 0) },
  };
  const defines = o.shrink ? '#define PLANT_SHRINK\n' : '';
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, plantUniforms, own);
    shader.vertexShader = defines + shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 objectNormal = normal;
        ${PLACE}`);
  };
  material.customProgramCacheKey = () => `plant-depth:${o.kind}:${o.shrink ? 1 : 0}`;
  return material;
}
