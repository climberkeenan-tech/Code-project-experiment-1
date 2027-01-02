import * as THREE from 'three';
import { showInMirror } from '../core/post/LiveMirror.js';
import { loadRetry } from '../core/loadRetry.js';

/**
 * Cloud shell: a translucent sphere slightly above the surface, slowly
 * turning. Its weather is real, one day of it as the VIIRS satellite camera
 * saw the Earth (NASA, public domain), with the land, glare and ice taken out.
 * Every planet turns or mirrors the picture its own way. Comparing the
 * thickness with that a little way towards the sun lights one side of every
 * bank and shades the other, and thin edges in front of the sun glow. Close
 * by, noise carries the detail on below the picture's own.
 */

const weather = { value: null };
{
  const none = new THREE.DataTexture(new Uint8Array([0]), 1, 1, THREE.RedFormat);
  none.needsUpdate = true;
  weather.value = none;
}

export function loadWeather({ mobile = false } = {}) {
  return loadRetry(() => new THREE.TextureLoader().loadAsync(`textures/sky/clouds${mobile ? '_lo' : ''}.webp`)).then((t) => {
    t.format = THREE.RedFormat;
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.MirroredRepeatWrapping;
    t.anisotropy = mobile ? 2 : 8;
    weather.value = t;
  }).catch((err) => console.warn('[sky] clouds failed to load', err));
}

/**
 * Uniforms for a planet's cover, for the clouds and for the shade under them.
 * uCover: turn of the shell (cos, sin), where the picture starts, and mirrored
 * or not. uCoverCut: thickness that starts to show, and the shell's height.
 */
export function coverUniforms(descriptor) {
  const c = descriptor.clouds;
  const h = Math.abs(Math.sin(descriptor.radius * 12.9898 + descriptor.relief * 78.233) * 43758.5453) % 1;
  return {
    tWeather: weather,
    uCover: { value: new THREE.Vector4(1, 0, h, h * 17 % 1 > 0.5 ? 1 : -1) },
    uCoverCut: { value: new THREE.Vector2(c ? 0.36 - 0.55 * c.coverage : 9, c ? 0.035 + descriptor.relief / descriptor.radius : 0) },
  };
}

export const COVER_GLSL = /* glsl */ `
  uniform sampler2D tWeather;
  uniform vec4 uCover;
  uniform vec2 uCoverCut;
  // Cloud cover over direction d of the unturned shell. The picture spans 62
  // degrees either way; the poles are capped with a flat piece of it.
  float coverAt(vec3 d, vec3 dx, vec3 dy) {
    d.y *= uCover.w; dx.y *= uCover.w; dy.y *= uCover.w;
    float flat2 = max(dot(d.xz, d.xz), 1e-4);
    float cap = smoothstep(0.74, 0.86, abs(d.y));
    float c = 0.0;
    if (cap < 1.0) {
      vec2 uv = vec2(atan(d.z, d.x) * 0.15915494 + uCover.z, 0.5 + asin(clamp(d.y, -1.0, 1.0)) / 2.164);
      float k = 1.0 / (sqrt(max(1.0 - d.y * d.y, 1e-4)) * 2.164);
      c += (1.0 - cap) * textureGrad(tWeather, uv,
        vec2((d.x * dx.z - d.z * dx.x) / flat2 * 0.15915494, dx.y * k), vec2((d.x * dy.z - d.z * dy.x) / flat2 * 0.15915494, dy.y * k)).r;
    }
    if (cap > 0.0) {
      const vec2 K = vec2(0.147, 0.43);
      c += cap * textureGrad(tWeather, vec2(0.17 + uCover.z + step(d.y, 0.0) * 0.4, 0.42) + d.xz * K, dx.xz * K, dy.xz * K).r;
    }
    return c;
  }
  vec3 coverTurn(vec3 v) { return vec3(uCover.x * v.x - uCover.y * v.z, v.y, uCover.y * v.x + uCover.x * v.z); }
  float coverBody(float c) { return smoothstep(uCoverCut.x, uCoverCut.x + 0.72, c); }
  // Sunlight that reaches the ground at 'up' through the clouds.
  float coverShade(vec3 up, vec3 sun) {
    if (uCoverCut.x > 1.0) return 1.0;
    vec3 d = coverTurn(normalize(up + sun * uCoverCut.y / max(dot(up, sun), 0.22)));
    return 1.0 - 0.72 * coverBody(coverAt(d, dFdx(d), dFdy(d)));
  }
`;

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
  varying vec3 vObjDir;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  uniform vec3 uSunLocal;
  uniform float uTime;
  ${COVER_GLSL}

  void main() {
    #include <logdepthbuf_fragment>

    vec3 dir = normalize(vObjDir);
    vec3 dx = dFdx(dir), dy = dFdy(dir);
    // Smallest wave worth drawing at this distance.
    float fine = 1.0 / max(length(dx) + length(dy), 1e-7);
    // Close by, the picture only gives the soft lie of the banks: its own
    // pixels are metres wide. Noise draws the rest.
    float near = smoothstep(130.0, 520.0, 0.5 / max(min(length(dx), length(dy)), 1e-7));
    vec3 wx = dx * max(1.0, near * 0.0055 / max(length(dx), 1e-7)), wy = dy * max(1.0, near * 0.0055 / max(length(dy), 1e-7));
    float here = coverAt(dir, wx, wy);
    vec3 side = uSunLocal - dir * dot(uSunLocal, dir);
    float ahead = coverAt(normalize(dir + side * 0.010), wx, wy) * 0.6 + coverAt(normalize(dir + side * 0.028), wx, wy) * 0.4 - here;

    // Below the picture's own detail, billows eat into the edges.
    float amp = mix(0.3, 0.52, near), freq = 46.0, more = 0.0;
    vec3 p = dir * freq + uTime * 0.4;
    for (int i = 0; i < CLOUD_OCTAVES; i++) {
      float keep = smoothstep(3.0, 9.0, fine / freq);
      if (keep <= 0.0) break;
      float s = snoise(p);
      more += mix(i > 0 ? 0.42 - abs(s) : s * 0.6, s * 0.5, near * 0.6) * amp * keep;
      p = p * 2.17 + 3.7;
      freq *= 2.17;
      amp *= 0.55;
    }
    here += more * smoothstep(0.02, 0.25, here) * (1.15 - 0.55 * here);
    float body = mix(coverBody(here), smoothstep(uCoverCut.x - 0.04, uCoverCut.x + 1.05, here), near);
    float alpha = body * (1.75 - 0.75 * body) * 0.97;

    // Denser towards the sun means this side is in the bank's own shade.
    float shade = clamp(0.5 + 0.5 * here - max(ahead, 0.0) * 1.1 - min(ahead, 0.0) * 0.7 - more * 0.45, 0.2, 1.2);
    if (!gl_FrontFacing) shade *= 1.12 - 0.75 * body;

    vec3 viewDir = normalize(vWorldPos - cameraPosition);
    float sunUp = dot(vWorldNormal, uSunDir);
    float glow = pow(max(dot(viewDir, uSunDir), 0.0), 9.0) * (1.0 - body) * 1.6;
    float day = smoothstep(-0.14, 0.1, sunUp) * (0.45 + 0.55 * smoothstep(0.0, 0.65, sunUp));
    vec3 sunlight = mix(vec3(1.0, 0.46, 0.2), vec3(1.0, 0.97, 0.92), smoothstep(-0.05, 0.38, sunUp));
    vec3 skylight = vec3(0.24, 0.31, 0.42);
    vec3 color = uColor * day * (sunlight * (shade + glow) + skylight * (1.0 - 0.5 * body)) + uColor * vec3(0.006, 0.0095, 0.019) * (1.3 - 0.6 * body);

    // Fade at the silhouette so the shell edge doesn't draw a hard ring.
    float rim = abs(dot(viewDir, vWorldNormal));
    alpha *= smoothstep(0.03, 0.2, rim);

    gl_FragColor = vec4(color * 0.6, alpha);
  }
`;

const UP = new THREE.Vector3(0, 1, 0);

export class Clouds {
  /**
   * @param {import('./PlanetDescriptor.js').PlanetDescriptor} descriptor
   * @param {THREE.Vector3} sunDirUniformTarget shared live planet→sun vector
   * @param {object} cover see coverUniforms
   * @param {boolean} [mobile] draw less fine detail
   */
  constructor(descriptor, sunDirUniformTarget, cover, mobile = false) {
    this.cover = cover;
    const radius = descriptor.radius * 1.035 + descriptor.relief;
    this.speed = descriptor.clouds.speed;

    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      defines: { CLOUD_OCTAVES: mobile ? 3 : 6 },
      uniforms: {
        uSunLocal: { value: new THREE.Vector3() },
        uSunDir: { value: sunDirUniformTarget },
        uColor: { value: descriptor.clouds.color },
        ...cover,
        uTime: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 96, 64), this.material);
    showInMirror(this.mesh);
    this.mesh.renderOrder = 1;
  }

  update(dt, elapsed) {
    this.material.uniforms.uTime.value = elapsed * this.speed;
    // Physical drift: the whole deck slowly rotates around the planet.
    this.mesh.rotation.y += this.speed * 0.6 * dt;
    // The sun as the turning shell sees it.
    const { uSunLocal, uSunDir } = this.material.uniforms;
    this.cover.uCover.value.setX(Math.cos(this.mesh.rotation.y)).setY(Math.sin(this.mesh.rotation.y));
    uSunLocal.value.copy(uSunDir.value).applyAxisAngle(UP, -this.mesh.rotation.y);
  }
}
