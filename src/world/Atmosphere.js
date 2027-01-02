import * as THREE from 'three';
import { showInMirror } from '../core/post/LiveMirror.js';
import { SKY_GLSL } from './skyModel.js';

/**
 * The sky: a back-side sphere at the top of the atmosphere, shaded with the
 * scattering model in skyModel.js. From orbit it is the glowing limb, from
 * the ground the whole dome: deep overhead, pale at the horizon, bright
 * around the sun and red when it sets. It adds light and never hides stars.
 *
 * Haze over distant ground is done in the ground's own material (see
 * hazeShader.js), because the shell only colours pixels where sky shows.
 */

const VERT = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec3 vWorldPos;
  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
    #include <logdepthbuf_vertex>
  }
`;

const FRAG = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform vec3 uPlanetCenter;
  uniform float uPlanetRadius;
  uniform float uGround;       // the lowest the land goes
  uniform float uAtmoRadius;
  uniform vec3 uSunDir;        // direction FROM planet TOWARD the sun
  uniform vec3 uScatter;       // per-channel scattering coefficients
  varying vec3 vWorldPos;
  ${SKY_GLSL}

  // Ray-sphere intersection; returns (tNear, tFar) or (-1, -1) on miss.
  vec2 raySphere(vec3 ro, vec3 rd, vec3 center, float radius) {
    vec3 oc = ro - center;
    float b = dot(oc, rd);
    float c = dot(oc, oc) - radius * radius;
    float disc = b * b - c;
    if (disc < 0.0) return vec2(-1.0);
    float s = sqrt(disc);
    return vec2(-b - s, -b + s);
  }

  void main() {
    #include <logdepthbuf_fragment>

    vec3 ro = cameraPosition;
    vec3 rd = normalize(vWorldPos - ro);

    vec2 tAtmo = raySphere(ro, rd, uPlanetCenter, uAtmoRadius);
    if (tAtmo.y < 0.0) discard;
    float tNear = max(tAtmo.x, 0.0);
    float tFar = tAtmo.y;

    // Stop the march at the ground: on dry worlds that can lie far below
    // the level the air is measured from.
    vec2 tGround = raySphere(ro, rd, uPlanetCenter, uGround);
    if (tGround.x > 0.0) tFar = min(tFar, tGround.x);
    if (tFar <= tNear) discard;

    float thickness = uAtmoRadius - uPlanetRadius;
    vec3 color = skyRadiance(ro, rd, tNear, tFar, uPlanetCenter, uPlanetRadius, thickness, uSunDir, uScatter);
    // Seen from outside, the limb is a thin bright line; give it its glow.
    float outside = smoothstep(0.6, 2.5, (length(ro - uPlanetCenter) - uPlanetRadius) / thickness);
    // On far planets that line is thinner than a pixel; at full strength it
    // would draw an outline around them.
    float fine = smoothstep(0.003, 0.03, thickness / length(ro - uPlanetCenter));
    gl_FragColor = vec4(color * (1.0 + 1.1 * outside) * mix(0.16, 1.0, fine), 1.0);
  }
`;

export class Atmosphere {
  /**
   * @param {import('./PlanetDescriptor.js').PlanetDescriptor} descriptor
   * @param {THREE.Vector3} planetCenterUniformTarget shared live vector
   * @param {THREE.Vector3} sunDirUniformTarget shared live vector
   */
  constructor(descriptor, planetCenterUniformTarget, sunDirUniformTarget) {
    const atmoRadius = descriptor.radius + descriptor.atmosphereHeight;

    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uPlanetCenter: { value: planetCenterUniformTarget },
        uPlanetRadius: { value: descriptor.radius },
        uAtmoRadius: { value: atmoRadius },
        uGround: { value: descriptor.radius - (descriptor.hasOcean ? 2 : descriptor.relief * 1.3) },
        uSunDir: { value: sunDirUniformTarget },
        uScatter: { value: descriptor.scatterColor },
      },
      side: THREE.BackSide,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.mesh = new THREE.Mesh(
      new THREE.SphereGeometry(atmoRadius, 48, 32),
      this.material,
    );
    // The shell is huge and always "visible" when nearby; skip culling
    // churn (the sphere's bounding volume handles the far case poorly
    // because the camera is often inside it).
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    showInMirror(this.mesh);
  }
}
