import * as THREE from 'three';

/**
 * Light in and around a city, shared by everything that stands there:
 *   - one shadow map of the whole skyline, redrawn as the sun moves, so towers
 *     shade streets, parks and the hills beyond at any distance
 *   - a ground plan of how much open sky each spot sees, and of the glow from
 *     street lamps, shop fronts and neon after dark
 * The haze shader, which all ground, plants, people and buildings share, reads
 * these. Away from cities `uTownOn` is 0 and all of it is skipped.
 */
const blank = (r, g, b, a) => {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1);
  t.needsUpdate = true;
  return t;
};

/** Stands in for the shadow map until there is a city. */
const noShadow = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
noShadow.compareFunction = THREE.LessEqualCompare;
noShadow.needsUpdate = true;

export const townLight = {
  uTownOn: { value: 0 },
  /** World → city space. */
  uTownFrame: { value: new THREE.Matrix4() },
  /** City space → the skyline's shadow map, 0..1. */
  uTownSun: { value: new THREE.Matrix4() },
  tTownSun: { value: noShadow },
  /** rgb: glow on the ground after dark; a: open sky. */
  tTownPlan: { value: blank(0, 0, 0, 255) },
  /** Planet radius at street level, width of the plan, night 0..1, shadow texel. */
  uTownDim: { value: new THREE.Vector4(1, 1, 0, 1 / 2048) },
};

export const TOWN_LIGHT_PARS = /* glsl */ `
  uniform float uTownOn;
  uniform mat4 uTownFrame, uTownSun;
  uniform highp sampler2DShadow tTownSun;
  uniform sampler2D tTownPlan;
  uniform vec4 uTownDim;
  // City space → metres along the ground and height above the streets.
  vec3 townSpot(vec3 p) {
    float r = length(vec3(p.x, uTownDim.x + p.y, p.z));
    float k = uTownDim.x / (uTownDim.x + p.y);
    return vec3(p.x * k, r - uTownDim.x, p.z * k);
  }
  float townSunlight(vec3 p) {
    vec3 q = (uTownSun * vec4(p, 1.0)).xyz;
    if (any(lessThan(q.xy, vec2(0.002))) || any(greaterThan(q.xy, vec2(0.998))) || q.z > 1.0) return 1.0;
    vec2 e = vec2(uTownDim.w, -uTownDim.w) * 0.8;
    float z = q.z - 0.0006;
    return (texture(tTownSun, vec3(q.xy, z)) + texture(tTownSun, vec3(q.xy + e.xx, z)) + texture(tTownSun, vec3(q.xy + e.xy, z))
      + texture(tTownSun, vec3(q.xy + e.yx, z)) + texture(tTownSun, vec3(q.xy + e.yy, z))) * 0.2;
  }
  vec4 townPlan(vec3 spot) {
    vec2 uv = spot.xz / uTownDim.y + 0.5;
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return vec4(0.0, 0.0, 0.0, 1.0);
    return texture2D(tTownPlan, uv);
  }
  float townSky(vec4 plan, float h) { return mix(plan.a, 1.0, 1.0 - exp(-max(h, 0.0) / 45.0)); }
  vec3 townGlow(vec4 plan, float h) { return plan.rgb * plan.rgb * uTownDim.z * 2.2 * exp(-max(h, 0.0) / 6.5); }
`;

const SUN_LINE = 'getDirectionalLightInfo( directionalLight, directLight );';

/** Patch a haze material's fragment shader so city light reaches it. */
export function patchTownLight(shader, { offset = 0.5, live = false, shine = false } = {}) {
  Object.assign(shader.uniforms, townLight);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replace(SUN_LINE, `${SUN_LINE}
      if (uTownOn > 0.5) directLight.color *= townSunlight((uTownFrame * vec4(vHazeWorldPos + uSunDirPlanet * 0.5
        + inverseTransformDirection(geometryNormal, viewMatrix) * ${offset.toFixed(2)}, 1.0)).xyz);`))
    .replace('#include <lights_fragment_end>', `
      float mirrored = ${live ? 'mirrorHolds(vHazeWorldPos)' : '0.0'};
      ${live ? `if (mirrored > 0.0) {
        // Fill light from what really stands around, not just from the sky.
        vec3 n = inverseTransformDirection(normal, viewMatrix);
        irradiance = mix(irradiance, PI * mirrorLevel(vHazeWorldPos, n, 5.6), mirrored);
      }` : ''}
      #include <lights_fragment_end>
      vec4 townHere = vec4(0.0, 0.0, 0.0, 1.0);
      float townHigh = 0.0;
      if (uTownOn > 0.5) {
        vec3 spot = townSpot((uTownFrame * vec4(vHazeWorldPos, 1.0)).xyz);
        townHere = townPlan(spot);
        townHigh = spot.y;
        float open = townSky(townHere, townHigh);
        ${live ? `if (mirrored > 0.0) {
          // The mirror already saw how closed-in the street is where it stood.
          vec3 there = townSpot((uTownFrame * vec4(uMirrorAt.xyz + uPlanetCenter, 1.0)).xyz);
          open = mix(open, clamp(open / max(townSky(townPlan(there), there.y), 0.2), 0.45, 1.3), mirrored);
        }` : ''}
        reflectedLight.indirectDiffuse *= open;
        reflectedLight.indirectDiffuse += diffuseColor.rgb * townGlow(townHere, townHigh);
      }
      ${shine ? `if (mirrored > 0.0) {
        vec3 v = normalize(vHazeWorldPos - cameraPosition);
        vec3 n = inverseTransformDirection(normal, viewMatrix);
        float rough = clamp(roughnessFactor + length(fwidth(n)) * 0.5, 0.0, 1.0);
        reflectedLight.indirectSpecular += mirrored * mirrorAt(vHazeWorldPos, reflect(v, n), rough)
          * mirrorShare(clamp(-dot(v, n), 0.0, 1.0), rough, mix(vec3(0.04), diffuseColor.rgb, metalnessFactor));
      }` : ''}`);
}

/** The sky as polished things see it. Needs the haze uniforms. */
export const SKY_MIRROR = /* glsl */ `
  vec3 skyMirror(vec3 dir, vec3 above) {
    float h = dot(dir, above);
    float toSun = 0.5 + 0.5 * dot(dir, uSunDirPlanet);
    vec3 rim = mix(uHazeAway, uHazeSun, toSun * toSun * toSun);
    vec3 top = uHazeAway * vec3(0.36, 0.52, 0.82);
    vec3 sky = mix(rim, top, smoothstep(0.0, 0.75, h));
    return sky * uHazeLow;
  }
`;
