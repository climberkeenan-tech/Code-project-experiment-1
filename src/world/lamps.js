import * as THREE from 'three';

/**
 * Lamp light after dark: street lamps, doorways and the explorer's helmet
 * torch. Instead of adding real lights, which would slow every pixel of every
 * planet day and night, the nearest lamps are handed to the haze shader that
 * all ground, buildings, plants and living things already share (see
 * hazeShader.js). By day the loop is skipped.
 */
export const MAX_LAMPS = 12;

export const lampUniforms = {
  /** xyz in render space, w = reach in metres, squared. */
  uLampAt: { value: Array.from({ length: MAX_LAMPS }, () => new THREE.Vector4(0, 0, 0, 1)) },
  uLampColor: { value: Array.from({ length: MAX_LAMPS }, () => new THREE.Color(0, 0, 0)) },
  uLampCount: { value: 0 },
  uLampUp: { value: new THREE.Vector3(0, 1, 0) },
  /** Helmet torch: xyz position, w = brightness. */
  uTorchAt: { value: new THREE.Vector4(0, 0, 0, 0) },
  uTorchDir: { value: new THREE.Vector3(0, 0, -1) },
};

export const LAMP_PARS = /* glsl */ `
  uniform vec4 uLampAt[${MAX_LAMPS}];
  uniform vec3 uLampColor[${MAX_LAMPS}];
  uniform int uLampCount;
  uniform vec3 uLampUp;
  uniform vec4 uTorchAt;
  uniform vec3 uTorchDir;
  vec3 lampLight(vec3 at, vec3 n) {
    vec3 sum = vec3(0.0);
    for (int i = 0; i < ${MAX_LAMPS}; i++) {
      if (i >= uLampCount) break;
      vec3 to = uLampAt[i].xyz - at;
      float d2 = dot(to, to);
      if (d2 > uLampAt[i].w) continue;
      vec3 l = to * inversesqrt(d2 + 1e-4);
      float fall = 1.0 - d2 / uLampAt[i].w;
      // Lamp heads shine downwards and only a little sideways.
      sum += uLampColor[i] * fall * fall / (1.0 + d2 * 0.05) * smoothstep(-0.25, 0.7, dot(l, uLampUp)) * (0.22 + 0.78 * max(dot(n, l), 0.0));
    }
    if (uTorchAt.w > 0.0) {
      vec3 to = at - uTorchAt.xyz;
      float d = length(to);
      vec3 l = to / max(d, 1e-3);
      float beam = smoothstep(0.84, 0.985, dot(l, uTorchDir));
      float spill = 0.05 * smoothstep(0.2, 0.9, dot(l, uTorchDir));
      float fall = smoothstep(70.0, 8.0, d) / (1.0 + d * d * 0.006);
      sum += vec3(1.0, 0.95, 0.86) * uTorchAt.w * (beam * beam + spill) * fall * (0.15 + 0.85 * max(dot(n, -l), 0.0));
    }
    return sum;
  }
`;

const _p = new THREE.Vector3();
const _up = new THREE.Vector3();

/** Chooses the lamps around the viewer, every frame. */
export class Lamps {
  constructor(game) {
    this.game = game;
    this.limit = game.engine.isMobile ? 6 : MAX_LAMPS;
    /** Torch: on by itself in the dark; F overrides until the next dusk or dawn. */
    this.wanted = null;
    this._dark = false;
    this._torch = 0;
    this._list = [];
  }

  toggleTorch() {
    this.wanted = !(this.wanted ?? this._dark);
    this.game.audio?.playTone?.({ type: 'square', freq: this.wanted ? 1900 : 1300, freqEnd: 900, duration: 0.03, gain: 0.05 });
  }

  update(dt) {
    const { game } = this;
    const planet = game.universe?.playerContext?.planet ?? game.onfoot?.planet;
    const eye = game.engine.camera.position;
    const list = this._list;
    list.length = 0;
    for (const site of game.settlements?.sites ?? []) {
      const { town } = site;
      if (!town?.group.visible || !(town.night > 0.02)) continue;
      const centre = site.planet.group.position;
      for (const lamp of town.lamps) {
        _p.copy(lamp.at).add(centre);
        const d = _p.distanceTo(eye);
        if (d < 90) list.push({ d, x: _p.x, y: _p.y, z: _p.z, lamp, power: town.night * (1 - THREE.MathUtils.smoothstep(d, 60, 90)) });
      }
      lampUniforms.uLampUp.value.copy(town.up);
    }
    const camp = game.camps?.near?.camp;
    if (camp && camp.night.value > 0.02) {
      const centre = game.camps.near.planet.group.position;
      for (const lamp of camp.lamps) {
        _p.copy(lamp.at).add(centre);
        const d = _p.distanceTo(eye);
        if (d < 110) list.push({ d, x: _p.x, y: _p.y, z: _p.z, lamp, power: camp.night.value * camp.flicker });
      }
      lampUniforms.uLampUp.value.copy(game.camps.near.dir);
    }
    list.sort((a, b) => a.d - b.d);
    const n = Math.min(list.length, this.limit);
    for (let i = 0; i < n; i++) {
      const { x, y, z, lamp, power } = list[i];
      // The last ones in the queue fade, so none pops as you walk.
      const queue = list.length > n ? THREE.MathUtils.clamp((list[n].d - list[i].d) / 6, 0, 1) : 1;
      lampUniforms.uLampAt.value[i].set(x, y, z, lamp.reach * lamp.reach);
      lampUniforms.uLampColor.value[i].copy(lamp.color).multiplyScalar(power * queue);
    }
    lampUniforms.uLampCount.value = n;

    // --- Helmet torch ---
    let dark = false;
    const walking = game.mode === 'onfoot' && game.onfoot?.active;
    if (walking && planet) {
      _up.copy(game.onfoot.avatar.position).sub(planet.group.position).normalize();
      const sun = _up.dot(planet.sunDir);
      dark = sun < (this._dark ? -0.02 : -0.06);
      if (dark !== this._dark) this.wanted = null;
      this._dark = dark;
      if (game.input.consumeTorch?.()) this.toggleTorch();
    }
    const on = walking && (this.wanted ?? dark);
    this._torch += ((on ? 1 : 0) - this._torch) * Math.min(1, dt * 14);
    const torch = lampUniforms.uTorchAt.value;
    torch.w = this._torch > 0.01 ? this._torch * 0.75 : 0;
    if (torch.w && walking) {
      const a = game.onfoot.avatar;
      const dir = lampUniforms.uTorchDir.value;
      game.engine.camera.getWorldDirection(dir);
      _p.copy(a.position).addScaledVector(_up, 1.62).addScaledVector(dir, 0.4);
      torch.x = _p.x;
      torch.y = _p.y;
      torch.z = _p.z;
    }
  }
}
