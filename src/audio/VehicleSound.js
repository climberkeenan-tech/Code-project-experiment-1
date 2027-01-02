/**
 * Hover drive: two detuned oscillators for the motor, filtered noise for the
 * air under it, a whine that rises with speed, and the siren.
 */
export class VehicleSound {
  /** @param {import('../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;
    this.on = null;
  }

  start(spec) {
    this.stop();
    const { audio } = this.game;
    if (!audio?.ready) return;
    const { ctx } = audio;
    const out = ctx.createGain();
    out.gain.value = 0;
    out.connect(audio.buses.engine);
    const low = ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 300;
    low.connect(out);
    const osc = (type, gain, to) => {
      const o = ctx.createOscillator();
      o.type = type;
      const g = ctx.createGain();
      g.gain.value = gain;
      o.connect(g);
      g.connect(to);
      o.start();
      return { o, g };
    };
    const heavy = Math.min(2.2, Math.max(0.55, spec.mass ** 0.5));
    this.on = {
      out, heavy, low,
      a: osc('sawtooth', 0.3, low), b: osc('square', 0.16, low), whine: osc('triangle', 0.0, out), siren: osc('square', 0, out),
      air: audio.createLoop({ bus: 'engine', filterFreq: 500, gain: 0 }), skid: audio.createLoop({ bus: 'sfx', filterFreq: 1800, gain: 0 }),
    };
    out.gain.setTargetAtTime(0.5, ctx.currentTime, 0.15);
    audio.playTone({ type: 'sine', freq: 90, freqEnd: 210, duration: 0.5, gain: 0.16 });
  }

  update(dt, { speed, throttle, lift, drift, siren }) {
    const { on } = this;
    if (!on) return;
    const t = this.game.audio.ctx.currentTime;
    const set = (param, v, k = 0.07) => param.setTargetAtTime(v, t, k);
    const pitch = (52 + speed * 2.5 + throttle * 16 + lift * 14) / on.heavy;
    set(on.a.o.frequency, pitch);
    set(on.b.o.frequency, pitch * 1.507);
    set(on.low.frequency, 220 + speed * 26 + throttle * 360);
    set(on.whine.o.frequency, 300 + speed * 17 + lift * 130);
    set(on.whine.g.gain, 0.012 + throttle * 0.02 + Math.min(0.03, speed * 0.0006));
    if (on.air) { set(on.air.gain.gain, 0.05 + Math.min(0.5, speed * 0.008) + lift * 0.09); set(on.air.filter.frequency, 380 + speed * 38); }
    if (on.skid) set(on.skid.gain.gain, drift ? 0.16 : 0, 0.05);
    set(on.siren.g.gain, siren ? 0.035 : 0);
    if (siren) set(on.siren.o.frequency, (t * 1.1) % 1 < 0.5 ? 640 : 860, 0.03);
  }

  /** A horn, near (1) or far off (towards 0). */
  horn(gain = 1, pitch = 1) {
    const { audio } = this.game;
    for (const f of [311, 392]) audio?.playTone?.({ type: 'sawtooth', freq: f * pitch, freqEnd: f * pitch * 0.99, duration: 0.42, gain: 0.07 * gain, attack: 0.02, bus: 'sfx' });
  }

  stop() {
    const { on } = this;
    if (!on) return;
    this.on = null;
    const { ctx } = this.game.audio;
    on.out.gain.setTargetAtTime(0, ctx.currentTime, 0.12);
    setTimeout(() => {
      for (const v of [on.a, on.b, on.whine, on.siren]) { try { v.o.stop(); } catch { /* stopped */ } v.g.disconnect(); }
      on.air?.stop();
      on.skid?.stop();
      on.out.disconnect();
    }, 700);
  }
}
