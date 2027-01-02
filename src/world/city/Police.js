import * as THREE from 'three';
import { Rng } from '../../core/math/rng.js';
import { findRoute } from './routes.js';
import { Gang } from '../../onfoot/Gang.js';
import { Ground } from '../../onfoot/Ground.js';

/**
 * The Wardens: a city's police. Stealing cars, crashing and shooting raise the
 * heat; from one star on, patrol cars come with sirens, along the streets or,
 * if need be, between the towers. Stay out of their sight and they give up;
 * let them box you in and it costs a fine.
 */

const SEEN = 95; // metres they see along a clear line
const NEAR = 9.5;
const TOP = 5;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const CALLS = ['Halt your vehicle and step out.', 'You in the vehicle: pull over. Now.', 'All units, suspect is moving.', 'This is the Wardens. There is nowhere to go.', 'Suspect in sight. Closing in.'];
const WHY = { theft: 'Vehicle theft', crash: 'Reckless driving', ram: 'Assaulting a Warden', shots: 'Shots fired' };

export class Police {
  /** @param {import('../../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;
    this.rng = new Rng('wardens');
    /** 0 = clean. Each whole number is a star. */
    this.heat = 0;
    this.units = [];
    this.site = null;
    this.unseen = 0;
    this.holding = 0; // seconds boxed in
    this.fines = 0;
    this.last = { x: 0, z: 0 };
    game.events.on('city:crime', (e) => this.crime(e.kind, e.site, e.heat));
    game.events.on('drive:hit', ({ speed, other, site }) => {
      if (!site?.city || !other) return;
      if (other.police) this.crime('ram', site, 0.45);
      else if (speed > 5) this.crime('crash', site, 0.12 + speed / 90);
      site.city.crowd?.scare(other.x, other.z, 8 + speed * 0.5);
    });
    /** Wardens out of their cars. */
    this.squads = [];
    game.events.on('onfoot:left', () => this._clear());
    game.events.on('gang:hit', ({ m, mine }) => { if (mine && m.gang.kind === 'warden') this.crime('ram', this.site, 0.16); });
    game.events.on('gang:down', ({ gang, mine }) => { if (mine && gang.kind === 'warden') this.crime('ram', this.site, 0.5); });
    game.events.on('foot:down', ({ by }) => { if (by?.kind === 'warden') this._caught = 0.9; });
  }

  get stars() { return this.heat >= 1 ? Math.min(TOP, Math.floor(this.heat)) : 0; }

  crime(kind, site, heat = null) {
    if (!site?.city?.ready || this.grace > 0) return;
    this.site = site;
    const before = this.stars;
    const watched = this.units.some((u) => this._sees(u));
    const add = heat ?? (kind === 'theft' ? (watched ? 1 : 0.45) : 0.6);
    this.heat = Math.min(TOP + 0.9, this.heat + add * (!before || heat === null ? 1 : 0.45));
    this.fines += 60 + add * 90;
    if (this.stars > before) {
      this.unseen = 0;
      const { me } = site.city;
      this.last = { x: me.x, z: me.z };
      this.game.events.emit('police:wanted', { stars: this.stars, why: WHY[kind] ?? 'Disturbance' });
    }
  }

  /** Somebody gave the order: so many stars, now. */
  order(site, stars, why = 'All units') {
    this.site = site;
    this.grace = 0;
    this.heat = Math.max(this.heat, stars + 0.3);
    this.fines += stars * 90;
    this.unseen = 0;
    const { me } = site.city;
    this.last = { x: me.x, z: me.z };
    this.game.events.emit('police:wanted', { stars: this.stars, why });
  }

  _sees(u) {
    const { me } = this.site.city;
    const d = Math.hypot(u.x - me.x, u.z - me.z, u.h - me.h);
    if (d > SEEN) return false;
    if (d < 14) return true;
    for (let i = 1; i < 8; i++) {
      const t = i / 8;
      if (this.site.city.pushOut(u.x + (me.x - u.x) * t, u.z + (me.z - u.z) * t, 0.2, u.h + (me.h - u.h) * t + 1.4)) return false;
    }
    return true;
  }

  _spawn() {
    const { city } = this.site;
    const { me, plan, traffic } = city;
    const { rng } = this;
    for (let i = 0; i < 60; i++) {
      const s = rng.pick(plan.streets);
      const t = rng.range(0.15, 0.85);
      const p = s.from + (s.to - s.from) * t;
      const x = s.alongX ? p : s.at - 3;
      const z = s.alongX ? s.at + 3 : p;
      const d = Math.hypot(x - me.x, z - me.z);
      if (d < 95 || d > 210) continue;
      if (traffic.cars.some((c) => Math.hypot(c.x - x, c.z - z) < 8)) continue;
      const u = traffic._make('patrol');
      Object.assign(u, { police: true, siren: true, x, z, h: me.h > 12 ? Math.min(me.h, 60) : 0, vx: 0, vz: 0, v: 14, state: 'chase', stuck: 0, back: 0, think: rng.range(0, 0.5), route: [], side: rng.chance(0.5) ? 1 : -1, lane: this.units.length });
      u.yaw = Math.atan2(me.x - x, me.z - z);
      if (!s.alongX) u.yaw = Math.cos(u.yaw) > 0 ? 0 : Math.PI; else u.yaw = Math.sin(u.yaw) > 0 ? Math.PI / 2 : -Math.PI / 2;
      this.units.push(u);
      (traffic.extra ??= []).push(u);
      return;
    }
  }

  _remove(u) {
    this.units.splice(this.units.indexOf(u), 1);
    const extra = this.site?.city?.traffic?.extra;
    const i = extra?.indexOf(u) ?? -1;
    if (i >= 0) extra.splice(i, 1);
  }

  /** Everyone off the street at once, no questions asked. */
  standDown() {
    for (const q of this.squads) q.dispose();
    this.squads.length = 0;
    for (const u of [...this.units]) this._remove(u);
    this.heat = this.fines = this.holding = this.unseen = this._caught = 0;
  }

  _clear() {
    for (const q of this.squads) q.dispose();
    this.squads.length = 0;
    for (const u of [...this.units]) this._remove(u);
    if (this.heat >= 1) this.game.events.emit('police:clear', { quiet: true });
    this.heat = 0;
    this.fines = 0;
    this.holding = 0;
  }

  update(dt) {
    const { game } = this;
    if (!this.site) return;
    const { city } = this.site;
    if (!city?.ready || game.mode !== 'onfoot' || game.cities.near !== this.site) {
      if (this.heat || this.units.length) this._clear();
      this.site = null;
      return;
    }
    this.grace = Math.max(0, (this.grace ?? 0) - dt);
    const { me } = city;
    const { stars } = this;
    for (let i = this.squads.length - 1; i >= 0; i--) {
      const q = this.squads[i];
      if (q.left === 0 ? (q.over = (q.over ?? 0) + dt) > 6 : !stars && q.alert <= 0 && (q.over = (q.over ?? 0) + dt) > 12) { q.dispose(); this.squads.splice(i, 1); }
    }
    if (!stars) {
      this.heat = Math.max(0, this.heat - dt / 45);
      for (const u of [...this.units]) { this._chase(u, dt, null); if (Math.hypot(u.x - me.x, u.z - me.z) > 120) this._remove(u); }
      return;
    }
    if (this._caught > 0) { this._caught -= dt; if (this._caught <= 0) { this._arrest(); return; } }
    if (stars >= 3 && me.foot && me.h < 20) this._deploy();
    const want = Math.min(stars + (stars > 2 ? 1 : 0), game.engine.isMobile ? 4 : 6);
    this._next = (this._next ?? 0) - dt;
    if (this.units.length < want && this._next <= 0) { this._spawn(); this._next = 2.2; }
    for (const u of [...this.units]) if (Math.hypot(u.x - me.x, u.z - me.z) > 330) this._remove(u);

    const seen = this.units.some((u) => this._sees(u));
    if (seen) {
      this.unseen = 0;
      this.last = { x: me.x, z: me.z, h: me.h };
      this._call = (this._call ?? 2) - dt;
      if (this._call <= 0) {
        this._call = this.rng.range(11, 19);
        game.events.emit('comms:line', { name: 'Warden patrol', text: this.rng.pick(CALLS), hostile: true });
      }
    } else if (this.units.length || this.unseen > 0) this.unseen += dt;
    this.searching = this.unseen > 2.5;
    const patience = 9 + stars * 4.5;
    /** 0..1 of the way to being forgotten. */
    this.calm = Math.min(1, this.unseen / patience);
    if (this.calm >= 1) {
      this.heat = 0;
      this.fines = 0;
      for (const u of this.units) { u.siren = false; u.state = 'chase'; }
      game.events.emit('police:clear', {});
      return;
    }
    let close = 0;
    for (const u of this.units) {
      this._chase(u, dt, this.unseen > 2.5 ? this.last : me);
      if (Math.hypot(u.x - me.x, u.z - me.z, u.h - me.h) < NEAR + me.half) close++;
    }
    // Climbing away counts as moving.
    const pace = Math.hypot(me.v, me.foot ? 0 : game.onfoot.driving.car?.vy ?? 0);
    if (close && pace < 3.2) this.holding += dt * (close > 1 ? 1.5 : 1);
    else this.holding = Math.max(0, this.holding - dt * 2);
    if (this.holding > 2.6) this._arrest();
  }

  _arrest() {
    const { game } = this;
    const { stars } = this;
    const fine = Math.min(game.player.credits, Math.round((this.fines + stars * 120) / 10) * 10);
    game.player.credits -= fine;
    const { driving } = game.onfoot;
    const stolen = driving.car && driving.car.kind !== 'wasp';
    if (driving.car) { driving.leave(); if (stolen) driving._park(); }
    this.heat = 0;
    this.fines = 0;
    this.holding = 0;
    this.grace = 7;
    for (const u of this.units) u.siren = false;
    for (const q of this.squads) q.calm();
    this._caught = 0;
    game.events.emit('police:arrest', { fine, stars, stolen });
    game.audio?.playTone?.({ type: 'triangle', freq: 300, freqEnd: 110, duration: 0.9, gain: 0.2 });
  }

  /** Two officers step out of a car that has come to a stop close by. */
  _deploy() {
    const { city } = this.site;
    if (this.squads.reduce((n, q) => n + q.left, 0) >= (this.game.engine.isMobile ? 2 : 4)) return;
    const u = this.units.find((c) => !c.emptied && Math.abs(c.v) < 2 && c.h < 1 && Math.hypot(c.x - city.me.x, c.z - city.me.z) < 34);
    if (!u) return;
    u.emptied = true;
    const side = (k) => ({ x: u.x + Math.cos(u.yaw) * k * (u.wide + 0.7), z: u.z - Math.sin(u.yaw) * k * (u.wide + 0.7), yaw: u.yaw, hp: 120 });
    this._streets = this._streets?.site === this.site ? this._streets : Ground.ofCity(this.site);
    this.squads.push(new Gang(this.game, this._streets, { kind: 'warden', people: [side(1), side(-1)], damage: 5, angry: true, leash: 90 }));
  }

  /** Drive one patrol car towards the quarry, or home when there is none. */
  _chase(u, dt, goal) {
    const { city } = this.site;
    const { plan, traffic, me } = city;
    const { rng } = this;
    if (u.state === 'loose') { u.hurt = 0.7; u.state = 'chase'; }
    u.hurt = Math.max(0, (u.hurt ?? 0) - dt);
    let to = goal;
    if (!to) { u.home ??= rng.pick(plan.crossings); to = u.home; }
    const aloft = goal && (me.h > 9 || u.h > 9);
    const d = Math.hypot(to.x - u.x, to.z - u.z);
    u.think -= dt;
    if (u.think <= 0) {
      u.think = 0.7;
      u.route = aloft || (d < 40 && goal) ? [] : findRoute(plan, u, to).slice(1);
    }
    let aim = to;
    while (u.route.length > 1 && Math.hypot(u.route[0].x - u.x, u.route[0].z - u.z) < 11) u.route.shift();
    if (u.route.length) [aim] = u.route;
    let dx = aim.x - u.x;
    let dz = aim.z - u.z;
    if (goal === me && d < 40 && !u.route.length) { dx += me.vx * 0.4; dz += me.vz * 0.4; }
    let turn = wrap(Math.atan2(dx, dz) - u.yaw);
    // Round whatever is in the way.
    const sin = Math.sin(u.yaw);
    const cos = Math.cos(u.yaw);
    if (u.h < 3) {
      for (const list of [traffic.cars, this.units]) {
        for (const c of list) {
          if (c === u) continue;
          const rx = c.x - u.x;
          const rz = c.z - u.z;
          const f = rx * sin + rz * cos;
          const s = rx * cos - rz * sin;
          if (f < 0 || f > 9 + u.v * 0.7 || Math.abs(s) > 2.3) continue;
          turn += (s > 0 ? -1 : 1) * 0.42 * (1 - f / (10 + u.v * 0.7));
        }
      }
    }
    const top = (goal ? 29 + this.stars * 2.2 : 12) * (aloft ? 1.25 : 1);
    let want = top * (1 - 0.72 * Math.min(1, Math.abs(turn) / 1.1));
    if (goal && me.foot && d < 26) want = Math.min(want, Math.max(0, (d - 6) * 0.9)); // never into someone on foot
    if (goal === me && d < 9 + me.half && me.v < 5) want = 0;
    else if (goal && goal !== me && d < 12) want = 4;
    if (u.back > 0) { u.back -= dt; want = -9; turn = -turn; }
    if (u.hurt > 0) want = Math.min(want, 4);
    u.v += Math.max(-26 * dt, Math.min((goal ? 17 : 8) * dt, want - u.v));
    u.yaw += Math.max(-2.5, Math.min(2.5, turn * 3.2)) * Math.min(1, Math.abs(u.v) / 7) * Math.sign(u.v || 1) * dt;
    u.brake = want < u.v - 2 ? 1 : 0;
    const k = Math.exp(-dt * (u.hurt > 0 ? 1.6 : 7));
    u.vx = Math.sin(u.yaw) * u.v + (u.vx - Math.sin(u.yaw) * u.v) * k;
    u.vz = Math.cos(u.yaw) * u.v + (u.vz - Math.cos(u.yaw) * u.v) * k;
    if (u.spin) { u.yaw += u.spin * dt; u.spin *= Math.exp(-dt * 3); }
    const ox = u.x;
    const oz = u.z;
    u.x += u.vx * dt;
    u.z += u.vz * dt;
    // Up to where the quarry flies; down again only over open road.
    const floor = city.topAt(u.x, u.z, u.h + 1);
    const level = aloft && me.h > 9 ? me.h : plan.onRoad(u.x, u.z) || floor > 2 ? floor : Math.max(floor, Math.min(u.h, 14));
    let climb = Math.max(-13, Math.min(13, (level - u.h) * 1.6));
    let hit = false;
    for (const o of [u.half * 0.55, -u.half * 0.55]) {
      const out = city.pushOut(u.x + Math.sin(u.yaw) * o, u.z + Math.cos(u.yaw) * o, u.wide, u.h + 0.2);
      if (!out) continue;
      u.x += out.x;
      u.z += out.z;
      hit = true;
      if (aloft) climb = 15;
    }
    u.h = Math.max(floor > u.h + 1 ? u.h : floor, u.h + climb * dt);
    if (hit) u.v *= Math.exp(-dt * 2.5);
    u.stuck = Math.hypot(u.x - ox, u.z - oz) < Math.abs(want) * dt * 0.25 && Math.abs(want) > 3 ? u.stuck + dt : 0;
    if (u.stuck > 1.1) { u.stuck = 0; u.back = 1.1; }
    for (const c of traffic.cars) {
      if (Math.abs(c.x - u.x) > 6 || Math.abs(c.z - u.z) > 6 || u.h > 2) continue;
      const gap = traffic.gapTo(c, u.x, u.z);
      if (gap > u.wide) continue;
      const q = Math.hypot(c.x - u.x, c.z - u.z) || 1;
      const nx = (c.x - u.x) / q;
      const nz = (c.z - u.z) / q;
      traffic.knock(c, nx * Math.max(1.5, u.v * 0.3), nz * Math.max(1.5, u.v * 0.3), rng.range(-0.6, 0.6));
      u.x -= nx * (u.wide - gap) * 0.5;
      u.z -= nz * (u.wide - gap) * 0.5;
      u.v *= 0.93;
    }
    for (const o of this.units) {
      if (o === u) continue;
      const q = Math.hypot(o.x - u.x, o.z - u.z);
      if (q < 4.2 && q > 0.01 && Math.abs(o.h - u.h) < 2) { u.x -= ((o.x - u.x) / q) * (4.2 - q) * 0.25; u.z -= ((o.z - u.z) / q) * (4.2 - q) * 0.25; }
    }
    u.lean = THREE.MathUtils.clamp(-turn * (u.h > 3 ? 0.5 : 0.07), -0.5, 0.5);
    u.dip = aloft ? THREE.MathUtils.clamp(-climb * 0.015, -0.2, 0.2) : 0;
  }
}
