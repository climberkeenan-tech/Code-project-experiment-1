/**
 * First flight: seven small goals that walk a new pilot round the whole game
 * once (fly, land, meet people, mine, sell, fight). One goal shows at a time
 * with the control it needs. Doing things out of order is fine: whatever has
 * been done already is ticked off when its turn comes. Progress is saved, and
 * pilots with a career behind them never see it.
 */

const STEPS = [
  {
    title: 'Fly to Veridian Prime',
    keys: 'W to speed up · mouse to steer · Shift to boost',
    touch: 'Right stick up to fly · left stick to steer',
    done: (g) => g.mode === 'onfoot' || (g.universe.playerContext.planet?.descriptor.archetype && g.universe.playerContext.altitude < 2400),
  },
  {
    title: 'Land at the settlement',
    keys: 'Follow the gold marker down, then press L',
    touch: 'Follow the gold marker down, then tap LAND',
    done: (g) => g.mode === 'onfoot' || g.universe.playerContext.grounded,
  },
  { title: 'Step outside', keys: 'Press E', touch: 'Tap EXIT', done: (g) => g.mode === 'onfoot' },
  { title: 'Talk to someone in town', keys: 'Walk up to anyone and press E', touch: 'Walk up to anyone and tap TALK', event: 'dialogue:line' },
  { title: 'Mine ore', keys: 'Glowing rocks lie outside the town. Press E at one', touch: 'Glowing rocks lie outside the town. Tap MINE at one', event: 'onfoot:mined', times: 3 },
  { title: 'Sell your ore', keys: 'Talk to a trader, or press T for the Exchange', touch: 'Talk to a trader, or tap TRADE', event: 'ore:sold' },
  { title: 'Win a bounty', keys: 'Back in space: press T, open Missions, start one', touch: 'Back in space: tap TRADE, open Missions, start one', event: 'mission:completed' },
];
const REWARD = 20;
const LAST_REWARD = 150;

export class FirstSteps {
  /** @param {import('../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;
    game.guide = this;
    /** Index of the current goal; STEPS.length when finished (persisted). */
    this.step = 0;
    this._seen = {};
    this._check = 0;
    this._pause = 2.5;
    for (const { event } of STEPS) {
      if (event) game.events.on(event, () => { this._seen[event] = (this._seen[event] ?? 0) + 1; });
    }
  }

  get finished() { return this.step >= STEPS.length; }

  update(dt) {
    const { game } = this;
    if (this.finished || game.creative) return;
    this._pause -= dt;
    this._check -= dt;
    if (this._pause > 0 || this._check > 0) return;
    this._check = 0.25;

    const s = STEPS[this.step];
    const count = this._seen[s.event] ?? 0;
    const times = s.times ?? 1;
    const done = s.event ? count >= times : !!s.done(game);
    const touch = game.input.touchActive || navigator.maxTouchPoints > 0;
    game.events.emit('guide:goal', {
      title: times > 1 ? `${s.title} ${Math.min(count, times)}/${times}` : s.title,
      hint: touch ? s.touch : s.keys,
      done,
    });
    if (!done) return;
    this.step++;
    this._pause = 1.6; // let the tick be seen
    game.player.credits += this.finished ? LAST_REWARD : REWARD;
    game.audio?.playTone?.({ type: 'sine', freq: 660, freqEnd: 990, duration: 0.22, gain: 0.14 });
    if (this.finished) {
      game.events.emit('guide:finished', { credits: LAST_REWARD });
    }
    game.save?.requestSave();
  }
}
