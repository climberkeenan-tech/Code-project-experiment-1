import * as THREE from 'three';
import { applyAtmosphericHaze } from '../world/hazeShader.js';
import { plantHaze } from '../world/forest/plantMaterial.js';

/**
 * The material of the space suits (explorer, raider, enforcer).
 *
 * Their models carry a mask picture in the emissive slot: red marks the parts
 * that take the suit's main colour, green its accent, blue what glows. Polished
 * parts, the visor above all, mirror the sky they stand under.
 */

const HEAD = /* glsl */ `
  uniform vec3 uPaint, uAccent, uGlow, uFlash;
  uniform float uAccentOn;
  vec3 suitMask;
`;

/** Turn a loaded suit material into one that can be recoloured. */
export function dressSuit(material) {
  const own = {
    uPaint: { value: new THREE.Color(1, 1, 1) },
    uAccent: { value: new THREE.Color(1, 1, 1) },
    uAccentOn: { value: 0 },
    uGlow: { value: new THREE.Color(0.5, 2.2, 3.2) },
    uFlash: { value: new THREE.Color(0, 0, 0) },
  };
  material.userData.suit = own;
  material.envMapIntensity = 0.3;
  material.userData.live = true;
  applyAtmosphericHaze(material, plantHaze);
  const haze = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    haze(shader, renderer);
    Object.assign(shader.uniforms, own);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${HEAD}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        suitMask = smoothstep(0.3, 0.7, texture2D(emissiveMap, vEmissiveMapUv).rgb);
        diffuseColor.rgb *= mix(vec3(1.0), uPaint, suitMask.r);
        {
          float lum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
          diffuseColor.rgb = mix(diffuseColor.rgb, uAccent * min(lum / 0.17, 1.5), suitMask.g * uAccentOn);
        }`)
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = suitMask.b * uGlow + uFlash;')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        {
          vec3 toEye = normalize(vViewPosition);
          vec3 mirror = inverseTransformDirection(reflect(-toEye, normal), viewMatrix);
          vec3 above = normalize(vHazeWorldPos - uPlanetCenter);
          float h = dot(mirror, above);
          float toSun = 0.5 + 0.5 * dot(mirror, uSunDirPlanet);
          vec3 rim = mix(uHazeAway, uHazeSun, toSun * toSun * toSun);
          vec3 sky = mix(rim, uHazeAway * vec3(0.42, 0.55, 0.8), smoothstep(0.0, 0.7, h));
          sky = mix(sky, rim * 0.16, smoothstep(0.03, -0.12, h));
          float gloss = 1.0 - roughnessFactor;
          vec3 f0 = mix(vec3(0.04), diffuseColor.rgb * 1.6 + 0.12, metalnessFactor);
          float edge = pow(1.0 - clamp(dot(toEye, normal), 0.0, 1.0), 5.0);
          vec3 shine = sky * (f0 + (1.0 - f0) * edge * gloss) * gloss * gloss * uHazeLow;
          if (mirrored > 0.0) shine = mix(shine, mirrorAt(vHazeWorldPos, mirror, roughnessFactor) * mirrorShare(clamp(dot(toEye, normal), 0.0, 1.0), roughnessFactor, f0), mirrored);
          reflectedLight.indirectSpecular += shine;
        }`);
  };
  material.customProgramCacheKey = () => 'suit';
  return material;
}

/**
 * Give one person their own copy of the suit's material in chosen colours.
 * @param {THREE.Object3D} root
 * @param {{ paint?: number, accent?: number, glow?: THREE.Color }} [look]
 * @returns {object} its uniforms, to change later
 */
export function wearSuit(root, look = {}) {
  let own = null;
  root.traverse((node) => {
    if (!node.isMesh || !node.material.userData.suit) return;
    const copy = node.material.clone();
    copy.userData = {};
    node.material = dressSuit(copy);
    own = copy.userData.suit;
  });
  if (own) paintSuit(own, look);
  return own;
}

export function paintSuit(own, { paint, accent, glow }) {
  if (paint !== undefined) own.uPaint.value.set(paint);
  if (accent !== undefined) {
    own.uAccent.value.set(accent);
    own.uAccentOn.value = 1;
  }
  if (glow) own.uGlow.value.copy(glow);
}
