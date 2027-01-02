import { LAMP_PARS, lampUniforms } from './lamps.js';
import { TOWN_LIGHT_PARS, patchTownLight } from './city/cityLight.js';
import { MIRROR_PARS, mirrorUniforms } from '../core/post/LiveMirror.js';

/**
 * Aerial-perspective haze injection for standard materials.
 *
 * The atmosphere shell (Atmosphere.js) only shades sky pixels; the ground
 * itself must fade toward the horizon color with distance or planets look
 * like vacuum-sealed dioramas. This helper patches a MeshStandardMaterial
 * via onBeforeCompile to blend fragment color toward a per-planet haze
 * tint using:
 *
 *   haze = 1 - exp(-distance × density)
 *
 * Blue light is scattered out of the way sooner than red, and the first few
 * hundred metres stay clear.
 *
 * where density is driven per-frame from the camera's altitude (thick near
 * the surface, vanishing in orbit). Near the ground the tint is the sky's own
 * colour at the horizon, towards and away from the sun, so hills melt into
 * the sky behind them; from orbit it is a flat tint that dims and reddens
 * through the day-night terminator.
 */

/**
 * @param {import('three').Material} material material to patch. Its userData may
 *   hold `townOffset` (see cityLight.js) and `live`: take fill light from the
 *   live mirror instead of the plain sky, and `shine`: reflect it as well
 * @param {object} uniforms shared uniform refs owned by the Planet:
 *   uHazeColor {value: THREE.Color}
 *   uHazeDensity {value: number}    effective density, set per-frame
 *   uPlanetCenter {value: THREE.Vector3} render-space center
 *   uSunDirPlanet {value: THREE.Vector3} planet→sun direction
 *   uHazeSun, uHazeAway {value: THREE.Color} horizon sky facing the sun / away
 *   uHazeLow {value: number} 0 in orbit … 1 near the ground
 */
export function applyAtmosphericHaze(material, uniforms) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uHazeColor = uniforms.uHazeColor;
    shader.uniforms.uHazeDensity = uniforms.uHazeDensity;
    shader.uniforms.uPlanetCenter = uniforms.uPlanetCenter;
    shader.uniforms.uSunDirPlanet = uniforms.uSunDirPlanet;
    shader.uniforms.uHazeSun = uniforms.uHazeSun;
    shader.uniforms.uHazeAway = uniforms.uHazeAway;
    shader.uniforms.uHazeLow = uniforms.uHazeLow;
    Object.assign(shader.uniforms, lampUniforms, mirrorUniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vHazeWorldPos;',
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        {
          // Instanced plants must haze at their own position, not the mesh's.
          vec4 hazePos = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            hazePos = instanceMatrix * hazePos;
          #endif
          vHazeWorldPos = (modelMatrix * hazePos).xyz;
        }`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vHazeWorldPos;
        uniform vec3 uHazeColor;
        uniform float uHazeDensity;
        uniform vec3 uPlanetCenter;
        uniform vec3 uSunDirPlanet;
        uniform vec3 uHazeSun, uHazeAway;
        uniform float uHazeLow;
        ${LAMP_PARS}
        ${TOWN_LIGHT_PARS}
        ${MIRROR_PARS}`,
      )
      .replace(
        '#include <dithering_fragment>',
        `{
          if (uLampCount > 0 || uTorchAt.w > 0.0) {
            gl_FragColor.rgb += diffuseColor.rgb * lampLight(vHazeWorldPos, inverseTransformDirection(normal, viewMatrix));
          }
          // Only the part of the way that runs through air counts: without the
          // limit, far planets drown in their own haze.
          float hazeDist = min(distance(vHazeWorldPos, cameraPosition), 12000.0);
          hazeDist *= mix(1.0, hazeDist / (hazeDist + 320.0), uHazeLow);
          vec3 haze = 1.0 - exp(-hazeDist * uHazeDensity * mix(vec3(1.0), vec3(0.72, 0.98, 1.34), uHazeLow));
          // Day factor at the fragment: haze glows on the day side, goes
          // dark across the terminator, with a warm band in between.
          vec3 up = normalize(vHazeWorldPos - uPlanetCenter);
          float day = dot(up, uSunDirPlanet);
          float dayFactor = clamp(day * 1.6 + 0.5, 0.0, 1.0);
          vec3 sunsetTint = vec3(0.9, 0.45, 0.22);
          float sunsetBand = smoothstep(0.35, 0.0, abs(day - 0.05)) * 0.85;
          vec3 hazeTint = mix(uHazeColor, sunsetTint, sunsetBand) * dayFactor;
          float facing = 0.5 + 0.5 * dot(normalize(vHazeWorldPos - cameraPosition), uSunDirPlanet);
          hazeTint = mix(hazeTint, mix(uHazeAway, uHazeSun, facing * facing * facing), uHazeLow);
          // From outside, the air over the ground veils it, most at the limb.
          float outside = 1.0 - uHazeLow;
          if (outside > 0.0) {
            float steep = max(dot(up, normalize(cameraPosition - vHazeWorldPos)), 0.07);
            vec3 veil = 1.0 - exp(-vec3(0.018, 0.032, 0.055) / steep);
            haze = max(haze, veil * outside);
            hazeTint = mix(hazeTint, uHazeColor * vec3(0.75, 0.95, 1.25) * clamp(day * 1.5 + 0.12, 0.0, 1.0), outside * 0.8);
          }
          // Cap so terrain never fully dissolves into the sky color.
          gl_FragColor.rgb = mix(gl_FragColor.rgb, hazeTint, min(haze, 0.88));
        }
        #include <dithering_fragment>`,
      );
    patchTownLight(shader, { offset: material.userData.townOffset, live: material.userData.live, shine: material.userData.shine });
  };
  // Distinct programs per haze-patched material.
  const { townOffset, live, shine } = material.userData;
  material.customProgramCacheKey = () => `atmospheric-haze:${townOffset ?? ''}:${live ? 1 : 0}:${shine ? 1 : 0}`;
}

/**
 * A fragment shader that does no work where `test` holds. With a logarithmic
 * depth buffer the card shades every surface in full, hidden or not, and a
 * plain `discard` at the top may still run the rest. `instead`: cheap shading.
 */
export function skipWhere(fragmentShader, pars, test, instead = 'discard;') {
  return `${fragmentShader.replace('void main() {', `${pars}\nvoid shade() {`)}
    void main() { if (${test}) { ${instead} } else { shade(); } }`;
}
