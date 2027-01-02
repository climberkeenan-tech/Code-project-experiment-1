import * as THREE from 'three';
import { showInMirror } from '../core/post/LiveMirror.js';

/**
 * Procedural cloud shell.
 *
 * A translucent sphere slightly above the surface whose thickness comes from
 * simplex fBm on the (slowly rotating) shell direction, bent by a second
 * noise so the banks billow. Comparing the thickness with that a little way
 * towards the sun lights one side of every bank and shades the other, and
 * thin edges in front of the sun glow. Fine detail is added only where the
 * camera is close enough to see it.
 */

// Compact 3D simplex noise (Ashima Arts / Ian McEwan, public domain).
const NOISE_GLSL = /* glsl */ `
  vec3 mod289(vec3 x){return x - floor(x * (1.0/289.0)) * 289.0;}
  vec4 mod289(vec4 x){return x - floor(x * (1.0/289.0)) * 289.0;}
  vec4 permute(vec4 x){return mod289(((x*34.0)+1.0)*x);}
  vec4 taylorInvSqrt(vec4 r){return 1.79284291400159 - 0.85373472095314 * r;}
  float snoise(vec3 v){
    const vec2 C = vec2(1.0/6.0, 1.0/3.0);
    const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
    vec3 i  = floor(v + dot(v, C.yyy));
    vec3 x0 = v - i + dot(i, C.xxx);
    vec3 g = step(x0.yzx, x0.xyz);
    vec3 l = 1.0 - g;
    vec3 i1 = min(g.xyz, l.zxy);
    vec3 i2 = max(g.xyz, l.zxy);
    vec3 x1 = x0 - i1 + C.xxx;
    vec3 x2 = x0 - i2 + C.yyy;
    vec3 x3 = x0 - D.yyy;
    i = mod289(i);
    vec4 p = permute(permute(permute(
              i.z + vec4(0.0, i1.z, i2.z, 1.0))
            + i.y + vec4(0.0, i1.y, i2.y, 1.0))
            + i.x + vec4(0.0, i1.x, i2.x, 1.0));
    float n_ = 0.142857142857;
    vec3 ns = n_ * D.wyz - D.xzx;
    vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
    vec4 x_ = floor(j * ns.z);
    vec4 y_ = floor(j - 7.0 * x_);
    vec4 x = x_ * ns.x + ns.yyyy;
    vec4 y = y_ * ns.x + ns.yyyy;
    vec4 h = 1.0 - abs(x) - abs(y);
    vec4 b0 = vec4(x.xy, y.xy);
    vec4 b1 = vec4(x.zw, y.zw);
    vec4 s0 = floor(b0)*2.0 + 1.0;
    vec4 s1 = floor(b1)*2.0 + 1.0;
    vec4 sh = -step(h, vec4(0.0));
    vec4 a0 = b0.xzyw + s0.xzyw*sh.xxyy;
    vec4 a1 = b1.xzyw + s1.xzyw*sh.zzww;
    vec3 p0 = vec3(a0.xy, h.x);
    vec3 p1 = vec3(a0.zw, h.y);
    vec3 p2 = vec3(a1.xy, h.z);
    vec3 p3 = vec3(a1.zw, h.w);
    vec4 norm = taylorInvSqrt(vec4(dot(p0,p0), dot(p1,p1), dot(p2,p2), dot(p3,p3)));
    p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
    vec4 m = max(0.6 - vec4(dot(x0,x0), dot(x1,x1), dot(x2,x2), dot(x3,x3)), 0.0);
    m = m * m;
    return 42.0 * dot(m*m, vec4(dot(p0,x0), dot(p1,x1), dot(p2,x2), dot(p3,x3)));
  }
`;

const VERT = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec3 vObjDir;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  void main() {
    vObjDir = normalize(position);
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
    #include <logdepthbuf_vertex>
  }
`;

const FRAG = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  ${NOISE_GLSL}
  uniform vec3 uSunDir;
  uniform vec3 uColor;
  uniform float uCoverage;
  uniform float uTime;
  varying vec3 vObjDir;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  uniform vec3 uSunLocal;

  // The large shapes only; cheap enough to sample twice for lighting.
  float bulk(vec3 p) {
    return (snoise(p) * 0.5 + snoise(p * 2.15) * 0.25) * 0.5 + 0.5;
  }
  float thickness(vec3 p, float fine) {
    vec3 bend = vec3(snoise(p * 1.7 + 11.3), snoise(p * 1.7 - 7.1), snoise(p * 1.7 + 29.7));
    p += bend * 0.10;
    float n = 0.0, amp = 0.5, freq = 3.4;
    for (int i = 0; i < CLOUD_OCTAVES; i++) {
      float keep = smoothstep(2.0, 5.0, fine / freq);
      if (keep <= 0.0) break;
      float s = snoise(p);
      // Rounded billows in the details, soft drifts in the large shapes.
      n += (i > 1 ? 0.55 - abs(s) * 1.25 : s) * amp * keep;
      p = p * 2.15 + 3.7;
      freq *= 2.15;
      amp *= 0.52;
    }
    return n * 0.5 + 0.5;
  }

  void main() {
    #include <logdepthbuf_fragment>

    vec3 drift = vec3(uTime * 0.5, 0.0, uTime * 0.3);
    vec3 dir = normalize(vObjDir);
    vec3 p = dir * 3.4 + drift;
    // Smallest wave worth drawing at this distance.
    float fine = 1.0 / max(length(dFdx(dir)) + length(dFdy(dir)), 1e-7);
    float here = thickness(p, fine);
    float cover = 1.0 - uCoverage;
    float body = smoothstep(cover, cover + 0.3, here);
    float alpha = smoothstep(0.0, 0.42, body);

    // Denser towards the sun means this side is in the bank's own shade.
    vec3 side = uSunLocal - dir * dot(uSunLocal, dir);
    float ahead = bulk(p + side * 0.10) - bulk(p);
    float shade = clamp(0.72 - ahead * 1.9 - body * 0.30, 0.16, 1.0);

    vec3 viewDir = normalize(vWorldPos - cameraPosition);
    float sunUp = dot(vWorldNormal, uSunDir);
    float glow = pow(max(dot(viewDir, uSunDir), 0.0), 9.0) * (1.0 - body) * 1.6;
    float day = smoothstep(-0.16, 0.22, sunUp);
    vec3 sunlight = mix(vec3(1.0, 0.46, 0.2), vec3(1.0, 0.97, 0.92), smoothstep(-0.05, 0.38, sunUp));
    vec3 skylight = vec3(0.24, 0.31, 0.42);
    vec3 color = uColor * day * (sunlight * (shade + glow) + skylight * (1.0 - 0.5 * body)) + uColor * vec3(0.006, 0.0095, 0.019) * (1.3 - 0.6 * body);

    // Fade at the silhouette so the shell edge doesn't draw a hard ring.
    float rim = abs(dot(viewDir, vWorldNormal));
    alpha *= smoothstep(0.05, 0.32, rim);

    gl_FragColor = vec4(color * 0.82, alpha * 0.9);
  }
`;

const UP = new THREE.Vector3(0, 1, 0);

export class Clouds {
  /**
   * @param {import('./PlanetDescriptor.js').PlanetDescriptor} descriptor
   * @param {THREE.Vector3} sunDirUniformTarget shared live planet→sun vector
   * @param {boolean} [mobile] draw less fine detail
   */
  constructor(descriptor, sunDirUniformTarget, mobile = false) {
    const radius = descriptor.radius * 1.035 + descriptor.relief;
    this.speed = descriptor.clouds.speed;

    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      defines: { CLOUD_OCTAVES: mobile ? 5 : 7 },
      uniforms: {
        uSunLocal: { value: new THREE.Vector3() },
        uSunDir: { value: sunDirUniformTarget },
        uColor: { value: descriptor.clouds.color },
        uCoverage: { value: descriptor.clouds.coverage },
        uTime: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 48, 32), this.material);
    showInMirror(this.mesh);
    this.mesh.renderOrder = 1;
  }

  update(dt, elapsed) {
    this.material.uniforms.uTime.value = elapsed * this.speed;
    // Physical drift: the whole deck slowly rotates around the planet.
    this.mesh.rotation.y += this.speed * 0.6 * dt;
    // The sun as the turning shell sees it.
    const { uSunLocal, uSunDir } = this.material.uniforms;
    uSunLocal.value.copy(uSunDir.value).applyAxisAngle(UP, -this.mesh.rotation.y);
  }
}
