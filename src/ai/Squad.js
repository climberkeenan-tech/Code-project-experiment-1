/**
 * Ships that fly and fight together: one leads, the rest hold formation on
 * patrol, cover each other in a fight and lose heart when the leader dies.
 */

const CALLSIGN = {
  scout: 'Jackal', fighter: 'Viper', heavy: 'Hammer', cruiser: 'Lancer', destroyer: 'Ruin',
  warship: 'Bastille', redcarrier: 'Nest', apex: 'Ravager',
};

const LINES = {
  contact: ['Contact. Weapons free.', 'There. One ship. Take it.', 'I see them. Spread out.', 'Fresh meat on the scope.'],
  flank: ['Going round behind them.', 'Keep them busy, I’m circling.', 'Coming in from the side.'],
  tail: ['They’re on me! Get them off!', 'I can’t shake them!', 'On my tail! Somebody help!'],
  assist: ['Hold on, I’m coming.', 'I’ve got them. Break away!', 'Turning in on them now.'],
  overshoot: ['Hitting the brakes.', 'Let them fly past.'],
  cover: ['Using the rocks.', 'Lose them in the debris.'],
  retreat: ['I’m hit bad. Pulling out.', 'Hull’s going. I’m out!', 'Breaking off, breaking off!'],
  back: ['Patched up. Coming back in.', 'Not done with you yet.'],
  leaderDown: ['They got the boss!', 'Lead is down! Lead is down!'],
  scatter: ['I’m not dying for this. Run!', 'Forget it, scatter!'],
  avenge: ['You’ll pay for that.', 'All of you, on them. Now.'],
  alone: ['Just you and me, then.', 'They’re all gone… fine.'],
};

export class Squad {
  constructor(game) {
    this.game = game;
    /** @type {import('./EnemyShip.js').EnemyShip[]} */
    this.members = [];
    this._said = {};
  }

  get leader() {
    return this.members[0] ?? null;
  }

  add(ship) {
    ship.squad = this;
    ship.callsign = `${CALLSIGN[ship.type] ?? 'Raider'} ${this.members.length + 1}`;
    // Alternating sides, so wingmen form a V behind the leader.
    ship.slot = this.members.length;
    this.members.push(ship);
  }

  /** A member died or left. */
  remove(ship, killed) {
    const i = this.members.indexOf(ship);
    if (i === -1) return;
    this.members.splice(i, 1);
    this.members.forEach((m, k) => { m.slot = k; });
    if (!killed || !this.members.length) return;
    const next = this.members[0];
    if (i === 0) {
      // Small craft may bolt when their leader dies; the rest get angry.
      const runs = this.members.filter((m) => m.type === 'scout' && !m.fearless && m.rng.chance(0.3));
      this.say(next, 'leaderDown');
      for (const m of runs) m.flee();
      if (runs.length) this.say(runs[0], 'scatter', 2.2);
      else this.say(next, 'avenge', 2.2);
    } else if (this.members.length === 1) this.say(next, 'alone', 1);
  }

  /** The free wingman best placed to help `ship`. */
  helperFor(ship) {
    let best = null;
    let bestD = 1600 ** 2;
    for (const m of this.members) {
      if (m === ship || !m.alive || !m.canHelp) continue;
      const d = m.position.distanceToSquared(ship.position);
      if (d < bestD) { bestD = d; best = m; }
    }
    return best;
  }

  /** Put a line on the radio; the HUD decides whether there is room for it. */
  say(ship, topic, delay = 0) {
    const { game } = this;
    const now = game.engine.elapsed;
    if (!ship?.alive || now < (this._said[topic] ?? -1)) return;
    if (ship.position.distanceTo(game.player.position) > 3500) return;
    this._said[topic] = now + 9 + Math.random() * 8;
    const lines = LINES[topic];
    game.events.emit('comms:line', { name: ship.callsign, text: lines[Math.floor(Math.random() * lines.length)], hostile: true, delay });
  }
}
