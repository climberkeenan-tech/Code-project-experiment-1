import * as THREE from 'three';

/**
 * What is in the air around you: snow on frozen worlds, ash and embers over
 * lava, blowing dust in deserts, and on living worlds seeds drifting in the
 * sun by day and fireflies over the grass by night.
 *
 * One cloud of points fills a box that travels with the camera. Each point
 * keeps its place in the world and wraps round to the far side when the box
 * leaves it behind, so you walk through the weather instead of carrying it.
 */

const COUNT = 6000;

/** box: metres across; count: share of COUNT; fall/wind: m/s; size: metres; glow: lit from within. */
const KINDS = {
  snow: { box: 22, count: 1, fall: 1.05, wind: 1.3, wander: 0.5, size: 0.046, color: [0.95, 0.97, 1], alpha: 0.9, glow: 0 },
  ash: { box: 24, count: 0.7, fall: 0.45, wind: 1.1, wander: 0.7, size: 0.042, color: [0.1, 0.14, 0.13], alpha: 0.85, glow: 0 },
  dust: { box: 20, count: 0.8, fall: 0.12, wind: 7.5, wander: 0.9, size: 0.02, color: [0.52, 0.34, 0.17], alpha: 0.55, glow: 0 },
  seeds: { box: 26, count: 0.1, fall: 0.07, wind: 0.5, wander: 0.5, size: 0.017, color: [1, 0.97, 0.86], alpha: 0.6, glow: 0 },
  fireflies: { box: 28, count: 1, fall: 0, wind: 0, wander: 1.5, size: 0.085, color: [0.5, 1, 0.06], alpha: 1, glow: 1 },
};

const vertex = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  uniform vec3 uShift, uUp, uSunDir;
  uniform float uTime, uSize, uWander, uScale, uShare, uKind, uFloor, uAlpha, uBox;
  attribute vec4 aSeed;
  varying float vAlpha;
  varying float vEmber;
  varying float vToSun;
  void main() {
    vec3 p = aSeed.xyz * uBox;
    vEmber = uKind == 1.0 ? step(0.8, aSeed.w) : 0.0;
    float t = uTime * (0.5 + aSeed.w);
    p += uWander * vec3(sin(t * 0.9 + aSeed.y * 40.0), sin(t * 0.7 + aSeed.z * 40.0), cos(t * 0.8 + aSeed.x * 40.0));
    p += uUp * vEmber * uTime * (0.7 + aSeed.x);
    p = mod(p - uShift, uBox) - uBox * 0.5;
    float dist = length(p);
    float high = dot(p, uUp) - uFloor; // above the ground, roughly
    vAlpha = uAlpha * step(fract(aSeed.w * 7.31), uShare) * smoothstep(0.35, 1.3, dist)
      * (1.0 - smoothstep(uBox * 0.36, uBox * 0.5, dist)) * smoothstep(-0.3, 0.2, high);
    if (uKind == 4.0) {
      // Each firefly keeps its own slow beat, low over the grass.
      float beat = sin(uTime * (1.1 + aSeed.x * 0.9) + aSeed.y * 50.0);
      vAlpha *= smoothstep(0.35, 0.95, beat) * (1.0 - smoothstep(1.6, 3.4, high));
    }
    vAlpha *= mix(1.0, 0.35 + 0.65 * sin(uTime * 7.0 + aSeed.y * 60.0), vEmber * 0.5);
    vec4 mv = viewMatrix * vec4((modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz + p, 1.0);
    vToSun = pow(max(dot(normalize(p), uSunDir), 0.0), 6.0);
    if (uKind == 3.0) vAlpha *= 0.15 + 0.85 * vToSun; // seeds show against the sun
    gl_Position = projectionMatrix * mv;
    float px = uSize * (0.6 + 0.8 * aSeed.x) * uScale / max(0.1, -mv.z);
    gl_PointSize = clamp(px, 1.3, 22.0);
    vAlpha *= min(1.0, px / 1.3); // thinner than a pixel: fainter instead
    if (vAlpha < 0.004) gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    #include <logdepthbuf_vertex>
  }
`;

const fragment = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform vec3 uColor, uLight;
  uniform float uGlow;
  varying float vAlpha;
  varying float vEmber;
  varying float vToSun;
  void main() {
    #include <logdepthbuf_fragment>
    float r = length(gl_PointCoord - 0.5) * 2.0;
    float soft = uGlow > 0.5 ? exp(-r * r * 5.0) + smoothstep(0.35, 0.1, r) : smoothstep(1.0, 0.35, r);
    vec3 color = uGlow > 0.5 ? uColor * 1.1 : uColor * uLight * (1.0 + 1.4 * vToSun);
    color = mix(color, vec3(3.6, 1.05, 0.16), vEmber);
    gl_FragColor = vec4(color, soft * vAlpha);
  }
`;

const _up = new THREE.Vector3();
const _local = new THREE.Vector3();
const _wind = new THREE.Vector3();
const mod = (x, n) => x - Math.floor(x / n) * n;

export class Weather {
  /** @param {import('../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;
    const seeds = new Float32Array(COUNT * 4).map(() => Math.random());
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(COUNT * 3), 3));
    geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
    this.uniforms = {
      uShift: { value: new THREE.Vector3() }, uUp: { value: new THREE.Vector3(0, 1, 0) }, uSunDir: { value: new THREE.Vector3() },
      uTime: { value: 0 }, uSize: { value: 0.03 }, uWander: { value: 0 }, uScale: { value: 500 }, uShare: { value: 1 },
      uKind: { value: 0 }, uFloor: { value: -2 }, uAlpha: { value: 0 }, uGlow: { value: 0 }, uBox: { value: 20 },
      uColor: { value: new THREE.Color() }, uLight: { value: new THREE.Color() },
    };
    this.points = new THREE.Points(geometry, new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: vertex, fragmentShader: fragment, transparent: true, depthWrite: false,
    }));
    this.points.frustumCulled = false;
    this.points.visible = false;
    this.points.renderOrder = 5;
    game.engine.scene.add(this.points);
    this.drift = new THREE.Vector3();
    this.kind = null;
    this.amount = 0;
  }

  /** @returns {string|null} what fills the air of this world now */
  _kindFor(planet, sunHeight) {
    const d = planet.descriptor;
    if (!d.hasAtmosphere) return null;
    if (d.archetype === 'ice') return 'snow';
    if (d.archetype === 'volcanic') return 'ash';
    if (d.archetype === 'desert') return 'dust';
    if (d.archetype !== 'terran' && d.archetype !== 'ocean') return null;
    return sunHeight > 0.02 ? 'seeds' : 'fireflies';
  }

  update(dt, elapsed) {
    const { game, uniforms: u, points } = this;
    const { camera } = game.engine;
    const onFoot = game.mode === 'onfoot';
    const planet = onFoot ? game.onfoot.planet : game.universe?.playerContext?.planet;
    let wanted = null;
    let ground = 0;
    let altitude = Infinity;
    if (planet) {
      _local.copy(camera.position).sub(planet.group.position);
      const r = _local.length();
      _up.copy(_local).divideScalar(r);
      altitude = r - planet.radius;
      if (altitude < 400) {
        ground = planet.sampler.height(_up.x, _up.y, _up.z);
        altitude -= planet.descriptor.hasOcean ? Math.max(0.5, ground) : ground;
        if (altitude < 90) wanted = this._kindFor(planet, planet.sunDir.dot(_up));
        // Nothing lives out at sea, and nothing floats under it.
        if ((wanted === 'seeds' || wanted === 'fireflies') && ground < 1.5) wanted = null;
        if (onFoot && game.onfoot.eyeUnder) wanted = null;
        if (wanted === 'fireflies' && game.cities?.near) {
          const s = game.cities.locate(game.cities.near, camera.position);
          if (Math.hypot(s.x, s.z) < 440) wanted = null; // street lamps drown them out
        }
      }
    }
    // One kind fades out before the next begins.
    const on = wanted && wanted === this.kind;
    const speed = onFoot ? 0 : game.player?.speed ?? 0;
    const goal = on ? (1 - Math.min(1, altitude / 90)) * (1 - Math.min(1, speed / 160)) : 0;
    this.amount += (goal - this.amount) * Math.min(1, dt * (on ? 0.9 : 4));
    if (this.amount < 0.01 && wanted !== this.kind) {
      this.kind = wanted;
      this.amount = wanted ? 0.011 : 0;
      const k = KINDS[wanted];
      if (k) {
        u.uKind.value = Object.keys(KINDS).indexOf(wanted);
        u.uSize.value = k.size;
        u.uBox.value = k.box;
        u.uWander.value = k.wander;
        u.uGlow.value = k.glow;
        u.uShare.value = k.count * (game.engine.isMobile ? 0.5 : 1);
        u.uColor.value.setRGB(...k.color);
      }
    }
    points.visible = !!this.kind && this.amount > 0.01 && !!planet;
    if (!points.visible) return;
    const k = KINDS[this.kind];
    const gust = 0.75 + 0.25 * Math.sin(elapsed * 0.37) + 0.2 * Math.sin(elapsed * 1.13);
    _wind.set(0.8, 0, 0.6).addScaledVector(_up, -(0.8 * _up.x + 0.6 * _up.z)).normalize();
    this.drift.addScaledVector(_wind, k.wind * gust * dt).addScaledVector(_up, -k.fall * dt);
    this.drift.set(mod(this.drift.x, k.box), mod(this.drift.y, k.box), mod(this.drift.z, k.box));
    points.position.copy(camera.position);
    u.uShift.value.set(mod(_local.x - this.drift.x, k.box), mod(_local.y - this.drift.y, k.box), mod(_local.z - this.drift.z, k.box));
    u.uUp.value.copy(_up);
    u.uSunDir.value.copy(planet.sunDir);
    u.uTime.value = elapsed % 4000;
    u.uFloor.value = -altitude;
    u.uAlpha.value = k.alpha * this.amount * (this.kind === 'dust' ? 0.55 + 0.45 * gust : 1);
    u.uScale.value = game.engine.renderer.domElement.height / (2 * Math.tan((camera.fov * Math.PI) / 360));
    const day = planet.daylight;
    const lit = THREE.MathUtils.smoothstep(day.elevation, -0.12, 0.2);
    u.uLight.value.copy(day.sun).multiplyScalar(0.75 * lit).addScalar(0.05 + 0.3 * lit);
  }
}
