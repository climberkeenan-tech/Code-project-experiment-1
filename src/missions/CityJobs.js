import { Rng } from '../core/math/rng.js';
import { CityMarks } from '../world/city/CityMarks.js';
import { findRoute, routeLength } from '../world/city/routes.js';

/**
 * Work and play in a city: fares in any cab, parcels in any van, and races,
 * on the street or through the air, against three rivals. What's on shows as
 * a task with a target; the map draws the way there.
 */

const PLACES = ['Orbital House', 'the Meridian Exchange', 'Kestrel Motors', 'the Skyline Hotel', 'Halden Court', 'the Night Market', 'Axiom Labs', 'the Old Beacon', 'Pelican Wharf', 'the Glass Gardens', 'Nova Arcade', 'Saint Ansel\'s', 'the Transit Hall', 'Copper Row', 'the Observatory', 'Lantern Street'];
const FARES = ['Quick as you can. I\'m late for a launch.', 'No rush. Well. Some rush.', 'Mind the paint, I know the owner.', 'If you take the sky lane I won\'t tell anyone.', 'My shuttle leaves in ten minutes.', 'Drive like you stole it. Oh.', 'I get sick on corners, so, you know. Gently.', 'The last driver talked the whole way. Please don\'t.'];
const RIVALS = ['Juno', 'Ragnar', 'Vesper'];
const PRIZE = [900, 450, 200, 60];
const money = (n) => `${n.toLocaleString('en-US')} cr`;

export class CityJobs {
  /** @param {import('../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;
    this.rng = new Rng('city-jobs');
    /** What's being done: { type, title, hint, target: { x, z, h }, left, total } or null. */
    this.task = null;
    this.site = null;
    this.starts = [];
    this.streak = 0;
    this.best = {};
    game.events.on('drive:entered', (car) => {
      if (car.kind === 'taxi') this._cab();
      else if (car.kind === 'porter' || car.kind === 'hauler') this._parcels();
    });
    game.events.on('drive:left', () => { if (this.task) this._end(this.task.type === 'race' ? 'Race abandoned' : 'Off duty'); });
    game.events.on('drive:hit', ({ speed }) => { if (this.task?.mood !== undefined && speed > 4) this.task.mood = Math.max(0, this.task.mood - speed / 110); });
  }

  get city() { return this.site?.city ?? null; }

  update(dt) {
    const near = this.game.cities?.near ?? null;
    if (near !== this.site || !near?.city?.ready) {
      if (this.task) this._end();
      this.marks?.dispose();
      this.marks = null;
      this.starts = [];
      this.site = near?.city?.ready ? near : null;
      if (this.site) { this.marks = new CityMarks(this.site.city); this._layRaces(); }
    }
    if (!this.site || this.game.mode !== 'onfoot') return;
    this.marks.update(dt);
    const { me } = this.city;
    const { task } = this;
    if (!task) { this._races(me); return; }
    if (task.wait > 0) { task.wait -= dt; if (task.wait <= 0) task.then(); return; }
    if (task.left !== undefined && !task.held) {
      task.left -= dt;
      if (task.left <= 0) { task.late(); return; }
    }
    task.step?.(dt, me);
  }

  _pay(amount, why) {
    const { game } = this;
    game.player.credits += amount;
    game.progression?.addXp(Math.sqrt(amount) * 6);
    game.events.emit('city:paid', { amount, why });
    game.audio?.playTone?.({ type: 'triangle', freq: 660, freqEnd: 1320, duration: 0.3, gain: 0.18 });
  }

  _aim(target, r = 3.2, color = 0xffc53d) {
    this.marks.remove(this._beam);
    this._beam = target ? this.marks.beam(target.x, target.z, r, color, target.h ?? 0) : null;
    if (this.task) this.task.target = target;
  }

  _begin(task) {
    if (this.task) this._end();
    this.task = task;
    this.game.events.emit('city:task', task);
  }

  _end(text = '') {
    const { task } = this;
    this.task = null;
    task?.clean?.();
    if (this.marks) { this.marks.remove(this._beam); this._beam = null; }
    this.game.events.emit('city:task', null);
    if (text) this.game.events.emit('city:note', { title: text });
  }

  /** A kerbside spot between two distances from the player. */
  _kerb(lo, hi, from = this.city.me) {
    const { plan } = this.city;
    let best = null;
    let least = Infinity;
    for (let i = 0; i < 140; i++) {
      const s = this.rng.pick(plan.streets);
      const p = s.from + (s.to - s.from) * this.rng.range(0.25, 0.75);
      const side = this.rng.chance(0.5) ? 1 : -1;
      const road = side * (s.width / 2 - 1.6);
      const walk = side * (s.width / 2 + 1.1);
      const at = (o) => (s.alongX ? { x: p, z: s.at + o } : { x: s.at + o, z: p });
      const spot = at(road);
      const d = Math.hypot(spot.x - from.x, spot.z - from.z);
      const stand = at(walk);
      const miss = Math.max(0, lo - d, d - hi);
      if (miss > least || !plan.blockAt(stand.x, stand.z) || this.city.pushOut(stand.x, stand.z, 0.5, 0.2)) continue;
      // Parked the way traffic runs on that side.
      best = { ...spot, h: 0, stand, yaw: s.alongX ? (side * Math.PI) / 2 : side > 0 ? Math.PI : 0 };
      least = miss;
      if (!miss) break;
    }
    return best ?? { yaw: 0, x: plan.crossings[0].x, z: plan.crossings[0].z, h: 0, stand: plan.crossings[0] };
  }

  // --- Cabs -------------------------------------------------------------------

  _cab() {
    if (!this.site || this.game.story?.busy) return;
    this.streak = 0;
    this._hail();
    this.game.events.emit('city:note', { title: 'On duty', sub: 'Fares pay by the metre, and tip for speed and a smooth ride' });
  }

  _hail() {
    const spot = this._kerb(60, 230);
    const { crowd } = this.city;
    const who = crowd.hail(spot.stand, spot);
    this._begin({
      type: 'taxi', title: 'Pick up your fare', hint: `${who?.name ?? 'Someone'} is waiting at the kerb`, who,
      clean: () => crowd.release(who),
      step: (dt, me) => {
        if (Math.hypot(me.x - spot.x, me.z - spot.z) > 7.5 || me.v > 2 || me.h > 1.5) return;
        crowd.board(who);
        this._ride(who);
      },
    });
    this._aim(spot);
  }

  _ride(who) {
    const spot = this._kerb(170, 460);
    const way = routeLength(findRoute(this.city.plan, this.city.me, spot));
    const total = way / 12 + 12;
    const place = this.rng.pick(PLACES);
    this.task.clean = null;
    this._begin({
      type: 'taxi', title: `Take ${who?.name ?? 'your fare'} to ${place}`, hint: 'The faster and smoother, the better the tip', left: total, total, mood: 1,
      late: () => { this.streak = 0; this.game.events.emit('city:note', { title: 'Too slow', sub: `${who?.name ?? 'Your fare'} got out and walked` }); this._after(() => this._hail()); },
      step: (dt, me) => {
        const { task } = this;
        if (Math.hypot(me.x - spot.x, me.z - spot.z) > 8 || me.v > 2.2 || me.h > 1.5) return;
        this.streak++;
        const fare = Math.round(40 + way * 0.42);
        const tip = Math.round(fare * 0.8 * (task.left / task.total) * task.mood * (1 + this.streak * 0.08));
        this._pay(fare + tip, `Fare ${money(fare)} + tip ${money(tip)}`);
        this.city.crowd.alight(who, spot.stand);
        this._after(() => this._hail());
      },
    });
    this._aim(spot);
    if (who) this.game.events.emit('comms:line', { name: who.name, text: this.rng.pick(FARES) });
  }

  /** Pause a moment, then go on if still at the wheel. */
  _after(then) {
    this._end();
    this._begin({ type: 'wait', title: 'On duty', hint: 'Waiting for the next call', wait: 1.6, then: () => { if (this.game.onfoot.driving.car) then(); else this._end(); } });
  }

  // --- Parcels ----------------------------------------------------------------

  _parcels() {
    if (!this.site || this.game.story?.busy) return;
    const stops = [];
    let from = this.city.me;
    for (let i = 0; i < 4; i++) { const s = this._kerb(110, 300, from); stops.push(s); from = s; }
    let way = 0;
    from = this.city.me;
    for (const s of stops) { way += routeLength(findRoute(this.city.plan, from, s)); from = s; }
    const total = way / 11 + 26;
    let k = 0;
    this._begin({
      type: 'parcels', title: 'Courier run: 1 of 4', hint: 'Stop in the light to drop each parcel', left: total, total, mood: 1,
      late: () => this._end('Parcels late. No pay.'),
      step: (dt, me) => {
        const s = stops[k];
        if (Math.hypot(me.x - s.x, me.z - s.z) > 7.5 || me.v > 2.5 || me.h > 1.5) return;
        k++;
        this.game.audio?.playTone?.({ type: 'triangle', freq: 520 + k * 90, freqEnd: 900 + k * 90, duration: 0.2, gain: 0.16 });
        if (k < 4) { this.task.title = `Courier run: ${k + 1} of 4`; this.game.events.emit('city:task', this.task); this._aim(stops[k]); return; }
        const { task } = this;
        const base = Math.round(180 + way * 0.35);
        const bonus = Math.round(base * (task.left / task.total) * (0.4 + 0.6 * task.mood));
        this._end();
        this._pay(base + bonus, `Run ${money(base)} + bonus ${money(bonus)}`);
        this.game.events.emit('city:note', { title: 'All parcels delivered', sub: `+${money(base + bonus)}` });
      },
    });
    this._aim(stops[0]);
  }

  // --- Races ------------------------------------------------------------------

  _layRaces() {
    const { plan } = this.city;
    const rng = new Rng(`races:${this.site.name}`);
    const inner = plan.crossings.filter((c) => c.arms.length === 4 && Math.hypot(c.x, c.z) < 300);
    const names = [['Plaza Sprint', false], ['Skyway Cup', true], ['Night Circuit', false]];
    for (const [name, sky] of names) {
      let path = null;
      for (let tries = 0; tries < 40 && !path; tries++) {
        const walk = [rng.pick(inner)];
        let from = null;
        while (walk.length < (sky ? 11 : 10)) {
          const at = walk[walk.length - 1];
          const arms = at.arms.map((s) => (s.a === at ? s.b : s.a)).filter((c) => c && c !== from && Math.hypot(c.x, c.z) < 390 && !walk.slice(-5).includes(c));
          if (!arms.length) break;
          from = at;
          walk.push(rng.pick(arms));
        }
        if (walk.length === (sky ? 11 : 10) && !this.starts.some((s) => s.path[0] === walk[0])) path = walk;
      }
      if (!path) continue;
      const first = path[0];
      const next = path[1];
      const yaw = Math.atan2(next.x - first.x, next.z - first.z);
      const gates = path.slice(1).map((c, i, all) => {
        const to = all[i + 1] ?? c;
        const from = i ? all[i - 1] : first;
        return { x: c.x, z: c.z, h: sky ? 26 + 70 * (0.5 + 0.5 * Math.sin(i * 1.15)) : 0, yaw: Math.atan2(to.x - from.x, to.z - from.z) };
      });
      // The start stands before the first crossing's far side, clear of the junction.
      const sx = first.x + Math.sin(yaw) * (first.hx + 6);
      const sz = first.z + Math.cos(yaw) * (first.hz + 6);
      this.starts.push({ name, sky, path, gates, yaw, x: sx, z: sz, h: 0, mark: this.marks.beam(sx, sz, 5, sky ? 0x49b6ff : 0xff4fa3, 0, 9) });
    }
  }

  _races(me) {
    const { driving } = this.game.onfoot;
    let hint = null;
    const { busy } = this.game.story ?? {};
    for (const s of this.starts) {
      if (busy) { s.mark.visible = false; continue; }
      const d = Math.hypot(me.x - s.x, me.z - s.z);
      s.mark.visible = true;
      if (d > 6 || me.h > 3) continue;
      hint = driving.car ? `Stop here to start the ${s.name}` : `${s.name}: come back with a vehicle`;
      if (driving.car && me.v < 2.5) { this._race(s); return; }
    }
    if (hint !== this._hinted) { this._hinted = hint; this.game.events.emit('city:hint', hint); }
  }

  _race(s) {
    const { game } = this;
    const { traffic, me } = this.city;
    const { driving } = game.onfoot;
    this._hinted = null;
    game.events.emit('city:hint', null);
    for (const q of this.starts) q.mark.visible = false;
    const R = s.sky ? 11 : 9;
    const rings = s.gates.map((g, i) => this.marks.gate(g.x, g.z, g.h + (s.sky ? 1 : 2), R, g.yaw, i === s.gates.length - 1 ? 0xffc53d : s.sky ? 0x49b6ff : 0xff4fa3));
    const show = (k) => rings.forEach((m, i) => this.marks.glow(m, i === k ? 1 : i === k + 1 ? 0.25 : 0));
    show(0);
    // Everyone lines up across the road.
    const side = { x: Math.cos(s.yaw), z: -Math.sin(s.yaw) };
    const pace = (game.story?.busy ? 0.42 : 0.46) + Math.min(0.2, (this.best[s.name]?.wins ?? 0) * 0.05);
    const line = [s, ...s.gates];
    const rivals = RIVALS.map((name, i) => {
      const c = traffic._make(s.sky ? ['falcon', 'vesta', 'falcon'][i] : ['falcon', 'falcon', 'ridge'][i]);
      const o = (i < 1 ? -1 : i) * 3;
      Object.assign(c, { name, race: true, state: 'race', offset: o, yaw: s.yaw, x: s.x + side.x * o, z: s.z + side.z * o, h: 0, v: 0, leg: 0, along: 0, skill: pace + i * 0.045 + this.rng.range(-0.03, 0.05), done: 0 });
      (traffic.extra ??= []).push(c);
      return c;
    });
    driving.line(this.site, s.x, s.z, s.yaw);
    this._arrived = 0;
    let k = 0;
    let time = 0;
    let order = 1;
    const progress = (leg, x, z) => leg * 1000 - Math.hypot(line[leg + 1]?.x - x || 0, line[leg + 1]?.z - z || 0);
    this._begin({
      type: 'race', title: s.name, hint: 'Through every ring, in order', place: 1, of: 4, left: undefined,
      clean: () => {
        rings.forEach((m) => this.marks.remove(m));
        for (const c of rivals) { const i = traffic.extra.indexOf(c); if (i >= 0) traffic.extra.splice(i, 1); }
        driving.hold = 0;
      },
      step: (dt) => {
        const { task } = this;
        if (task.count > 0) {
          const was = Math.ceil(task.count);
          task.count -= dt;
          const now = Math.ceil(task.count);
          if (now !== was) { game.events.emit('city:count', now || 'GO'); game.audio?.playTone?.({ type: 'square', freq: now ? 440 : 880, freqEnd: now ? 440 : 880, duration: now ? 0.14 : 0.4, gain: 0.1 }); }
          driving.hold = task.count > 0 ? 0.2 : 0;
          return;
        }
        time += dt;
        task.clock = time;
        const g = s.gates[k];
        const miss = Math.hypot(me.x - g.x, me.z - g.z);
        task.reach = k + 1 - Math.min(1, miss / (Math.hypot(g.x - line[k].x, g.z - line[k].z) || 1));
        for (const c of rivals) this._rival(c, line, dt, s.sky);
        if (miss < R && Math.abs(me.h - g.h) < (s.sky ? R + 2 : 9)) {
          k++;
          game.audio?.playTone?.({ type: 'triangle', freq: 620, freqEnd: 980, duration: 0.16, gain: 0.16 });
          if (k === s.gates.length) { this._finish(s, order, time); return; }
          show(k);
          task.target = s.gates[k];
          task.hint = `Ring ${k + 1} of ${s.gates.length}`;
          game.events.emit('city:task', task);
        }
        const mine = progress(k, me.x, me.z);
        order = 1 + rivals.filter((c) => c.done || progress(c.leg, c.x, c.z) > mine).length;
        task.place = order;
      },
      count: 3.2,
    });
    this.task.target = s.gates[0];
    game.events.emit('city:count', 3);
  }

  /** One rival along the course: fast on the straights, careful at corners. */
  _rival(c, line, dt, sky) {
    if (c.done) { c.v *= Math.exp(-dt * 1.5); c.x += Math.sin(c.yaw) * c.v * dt; c.z += Math.cos(c.yaw) * c.v * dt; return; }
    if (c.state === 'loose') {
      // Knocked off line: keep only the shove on top of its own way.
      c.dazed = 0.9;
      c.state = 'race';
      c.kx = c.vx - Math.sin(c.yaw) * c.v;
      c.kz = c.vz - Math.cos(c.yaw) * c.v;
      c.vx = c.vz = undefined;
    }
    const a = line[c.leg];
    const b = line[c.leg + 1];
    const next = line[c.leg + 2];
    const long = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const ux = (b.x - a.x) / long;
    const uz = (b.z - a.z) / long;
    const bend = next ? Math.abs(Math.atan2(ux * (next.z - b.z) - uz * (next.x - b.x), ux * (next.x - b.x) + uz * (next.z - b.z))) : 0;
    const left = long - c.along;
    // A rival far in front eases off a little and one left behind pushes, so
    // a race stays a race after one bad corner.
    const mine = this.task?.reach ?? 0;
    const lead = Math.max(-1, Math.min(1, (c.leg + c.along / long - mine) / 1.2));
    const top = c.spec.speed * c.skill * (sky ? 1.02 : 1) * (1 - lead * (lead > 0 ? 0.2 : 0.07));
    const corner = bend > 0.5 ? 15 + left * 0.75 : top;
    c.dazed = Math.max(0, (c.dazed ?? 0) - dt);
    const want = c.dazed ? 5 : Math.min(top, corner);
    c.v += Math.max(-24 * dt, Math.min(c.spec.pull * 0.75 * dt, want - c.v));
    c.along += c.v * dt;
    const tx = a.x + ux * c.along + uz * c.offset;
    const tz = a.z + uz * c.along - ux * c.offset;
    const pull = 1 - Math.exp(-dt * 5);
    const ox = c.x;
    const oz = c.z;
    c.x += ux * c.v * dt * (1 - pull) + (tx - c.x) * pull + (c.kx ?? 0) * dt;
    c.z += uz * c.v * dt * (1 - pull) + (tz - c.z) * pull + (c.kz ?? 0) * dt;
    c.kx = (c.kx ?? 0) * Math.exp(-dt * 3);
    c.kz = (c.kz ?? 0) * Math.exp(-dt * 3);
    const t = Math.min(1, c.along / long);
    c.h += ((a.h + (b.h - a.h) * t) - c.h) * (1 - Math.exp(-dt * 3));
    if (Math.hypot(c.x - ox, c.z - oz) > 0.02) {
      const turn = Math.atan2(Math.sin(Math.atan2(c.x - ox, c.z - oz) - c.yaw), Math.cos(Math.atan2(c.x - ox, c.z - oz) - c.yaw));
      c.yaw += turn * (1 - Math.exp(-dt * 8));
      c.lean = Math.max(-0.5, Math.min(0.5, -turn * (sky ? 1.2 : 0.25)));
    }
    if (c.along >= long) { c.along -= long; c.leg++; if (c.leg >= line.length - 1) c.done = ++this._arrived; }
  }

  _finish(s, place, time) {
    const prize = PRIZE[place - 1];
    const rec = this.best[s.name] ??= { time: Infinity, wins: 0 };
    const record = time < rec.time;
    rec.time = Math.min(rec.time, time);
    if (place === 1) rec.wins++;
    this._end();
    this._pay(prize, s.name);
    this.game.events.emit('city:race', { name: s.name, place, time });
    const nth = ['1st', '2nd', '3rd', '4th'][place - 1];
    this.game.events.emit('city:note', { title: place === 1 ? 'You won' : `${nth} place`, sub: `${time.toFixed(1)} s${record ? ', a new best' : ''} · +${money(prize)}`, big: true });
  }
}
