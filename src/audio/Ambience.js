import * as THREE from 'three';
import { seaKind } from '../world/Sea.js';

/**
 * What a place sounds like when you stand in it: wind that rises with height,
 * surf near water, birds by day and crickets by night where things grow, the
 * deep rumble of a lava world, and the generator hum of a town. Everything is
 * synthesised and fades with distance; in space there is only your ship.
 */

const _v = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const between = (a, b) => a + Math.random() * (b - a);

export class Ambience {
  /** @param {import('../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;
    this._look = 0;
    this._bird = 3;
    this._cricket = 1;
    this.near = { water: 0, height: 0, town: 0 };
    game.events.on('onfoot:step', (force) => this._step(force));
  }

  _start() {
    const { audio } = this.game;
    this.wind = audio.createLoop({ filterFreq: 420 });
    this.surf = audio.createLoop({ filterFreq: 900 });
    this.hum = audio.createLoop({ filterFreq: 130 });
    this.roads = audio.createLoop({ filterFreq: 240 });
    this.crowd = audio.createLoop({ filterFreq: 620 });
    return !!this.wind;
  }

  _set(loop, gain, freq = null) {
    const t = this.game.audio.time;
    loop.gain.gain.setTargetAtTime(gain, t, 0.5);
    if (freq) loop.filter.frequency.setTargetAtTime(freq, t, 0.5);
  }

  update(dt, elapsed) {
    const { game } = this;
    const { audio } = game;
    if (!audio?.ready || (!this.wind && !this._start())) return;
    const ctx = game.universe?.playerContext;
    const onFoot = game.mode === 'onfoot';
    const planet = onFoot ? game.onfoot.planet : ctx?.planet;
    // Inside the ship you hear little of it, and only low down.
    const open = onFoot ? 1 : ctx?.inAtmosphere ? 0.3 * Math.max(0, 1 - ctx.altitude / 220) : 0;
    if (!planet?.descriptor.hasAtmosphere || open === 0) {
      for (const loop of [this.wind, this.surf, this.hum, this.roads, this.crowd]) this._set(loop, 0);
      return;
    }
    const d = planet.descriptor;
    _v.copy(onFoot ? game.onfoot.avatar.position : game.player.position).sub(planet.group.position).normalize();

    this._look -= dt;
    if (this._look <= 0) {
      this._look = 0.8;
      this._listen(planet, d);
    }
    const under = onFoot && game.onfoot.eyeUnder;
    const gust = 0.6 + 0.25 * Math.sin(elapsed * 0.31) + 0.15 * Math.sin(elapsed * 0.83 + 2);
    const rough = d.archetype === 'desert' || d.archetype === 'ice' ? 1.7 : 1;
    this._set(this.wind, under ? 0 : open * gust * rough * (0.05 + 0.09 * Math.min(1, this.near.height / 90)), 300 + 260 * gust + 300 * Math.min(1, this.near.height / 120));
    // Waves come in every few seconds.
    const wave = Math.max(0, Math.sin(elapsed * 0.72)) ** 2 * 0.75 + 0.25;
    const lava = d.archetype === 'volcanic';
    if (under) this._set(this.surf, 0.2, 180);
    else this._set(this.surf, open * this.near.water * (lava ? 0.3 : 0.24 * wave), lava ? 110 : 500 + 900 * wave);
    this._set(this.hum, open * this.near.town * 0.16);

    const city = this._city(dt, open, elapsed);

    const alive = d.archetype === 'terran' || d.archetype === 'ocean';
    if (!alive || !onFoot || under) return;
    const sun = planet.sunDir.dot(_v);
    const wild = (1 - this.near.water * 0.6) * (1 - 0.75 * city);
    this._bird -= dt;
    if (this._bird <= 0) {
      this._bird = between(1.2, 6.5);
      if (sun > -0.04) this._sing(wild);
    }
    this._cricket -= dt;
    if (this._cricket <= 0) {
      this._cricket = between(0.5, 0.9);
      if (sun < 0) this._chirp(Math.min(1, -sun * 9) * wild);
    }
  }

  /** Streets: the rush of traffic, voices on the pavement, a horn now and then. @returns {number} how deep in the city, 0..1 */
  _city(dt, open, elapsed) {
    const { near } = this.game.cities ?? {};
    const c = near?.city?.ready ? near.city : null;
    if (!c?.eye) { this._set(this.roads, 0); this._set(this.crowd, 0); return 0; }
    const s = this.game.cities.locate(near, this.game.engine.camera.position);
    const deep = Math.max(0, 1 - Math.max(0, Math.hypot(s.x, s.z) - 380) / 260);
    const up = Math.max(0, 1 - Math.max(0, s.h) / 260);
    this._voices = (this._voices ?? 0) - dt;
    if (this._voices <= 0) {
      this._voices = 0.5;
      let people = 0;
      let cars = 0;
      for (const p of c.crowd.people) { const q = Math.hypot(p.x - s.x, p.z - s.z); if (q < 22) people += 1 - q / 22; }
      for (const k of c.traffic.cars) { const q = Math.hypot(k.x - s.x, k.z - s.z); if (q < 45) cars += (1 - q / 45) * Math.min(1, k.v / 8); }
      this._people = Math.min(1, people / 6) * Math.max(0, 1 - s.h / 20);
      this._cars = Math.min(1, cars / 3.5) * Math.max(0, 1 - s.h / 70);
    }
    this._set(this.roads, open * deep * up * (0.11 + 0.17 * this._cars), 210 + 260 * this._cars);
    this._set(this.crowd, open * this._people * (0.045 + 0.02 * Math.sin(elapsed * 2.3) + 0.018 * Math.sin(elapsed * 3.7 + 1)), 560 + 160 * Math.sin(elapsed * 1.1));
    c.traffic.honk ??= (car) => {
      const at = this.game.cities.locate(near, this.game.engine.camera.position);
      const d = Math.hypot(car.x - at.x, car.z - at.z, at.h);
      if (d < 120) this.game.onfoot.driving.sound.horn(0.8 * (1 - d / 120) ** 1.5, 0.85 + (car.half % 0.3));
    };
    return deep * up;
  }

  /** A foot comes down. @param {number} force 0..1 */
  _step(force) {
    const { onfoot, audio } = this.game;
    const d = onfoot.planet?.descriptor;
    if (!d || !audio.ready || onfoot.swimming) return;
    const loud = Math.min(1, 0.45 + force) * between(0.8, 1.1);
    const wading = d.hasOcean && seaKind(d) === 'water' && this.near.water === 1;
    if (wading) return audio.playNoise({ duration: 0.28, gain: 0.16 * loud, filterFreq: 2600, filterEnd: 500, attack: 0.02, bus: 'ambient' });
    if (this.near.town > 0.35 || this.game.cities?.pavingAt(onfoot.avatar.position) > 0.05) { // paving
      audio.playNoise({ duration: 0.07, gain: 0.2 * loud, filterFreq: 1500, filterEnd: 240, bus: 'ambient' });
    } else if (d.archetype === 'ice') { // the squeak of cold snow
      audio.playNoise({ duration: 0.2, gain: 0.17 * loud, filterFreq: 3400, filterEnd: 1300, attack: 0.045, bus: 'ambient' });
    } else if (d.archetype === 'terran' || d.archetype === 'ocean') { // grass
      audio.playNoise({ duration: 0.15, gain: 0.13 * loud, filterFreq: 1900, filterEnd: 420, attack: 0.03, bus: 'ambient' });
    } else { // grit
      audio.playNoise({ duration: 0.11, gain: 0.18 * loud, filterFreq: 2300, filterEnd: 380, attack: 0.008, bus: 'ambient' });
    }
    audio.playTone({ freq: 74, freqEnd: 44, duration: 0.09, gain: 0.1 * loud, bus: 'ambient' });
  }

  /** How close water, a height and a town are. */
  _listen(planet, d) {
    const h = planet.sampler.height(_v.x, _v.y, _v.z);
    this.near.height = Math.max(0, h);
    let water = 0;
    if (d.hasOcean && seaKind(d) !== 'ice') {
      _a.set(0, 1, 0).cross(_v).normalize();
      _b.crossVectors(_v, _a);
      for (const reach of [0, 18, 45, 90]) {
        for (let k = 0; k < (reach ? 6 : 1); k++) {
          const t = (k / 6) * Math.PI * 2 + reach;
          const x = _v.clone().multiplyScalar(planet.radius).addScaledVector(_a, Math.cos(t) * reach).addScaledVector(_b, Math.sin(t) * reach).normalize();
          if (planet.sampler.height(x.x, x.y, x.z) < 0.5) { water = Math.max(water, 1 - reach / 120); break; }
        }
        if (water) break;
      }
    }
    this.near.water = water;
    const { settlements } = this.game;
    const site = settlements?.near;
    const at = site && settlements.position(site, _a).sub(planet.group.position);
    this.near.town = at ? Math.max(0, 1 - _b.copy(_v).multiplyScalar(at.length()).distanceTo(at) / 75) : 0;
  }

  /** A few notes from one bird. */
  _sing(gain) {
    const { audio } = this.game;
    const base = between(2300, 4300);
    const far = between(0.012, 0.045) * gain;
    const notes = 2 + Math.floor(Math.random() * 4);
    const fall = Math.random() < 0.5 ? 0.78 : 1.24;
    for (let i = 0; i < notes; i++) {
      setTimeout(() => audio.playTone({
        freq: base * between(0.94, 1.06), freqEnd: base * fall, duration: between(0.06, 0.13), gain: far, attack: 0.015, bus: 'ambient',
      }), i * between(95, 150));
    }
  }

  _chirp(gain) {
    const { audio } = this.game;
    const freq = between(4100, 4500);
    for (let i = 0; i < 3; i++) {
      setTimeout(() => audio.playTone({ freq, duration: 0.035, gain: 0.014 * gain, attack: 0.008, bus: 'ambient' }), i * 48);
    }
  }
}
