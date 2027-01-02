import * as THREE from 'three';
import { preload } from '../life/LifeAssets.js';
import { Gang } from '../onfoot/Gang.js';
import { Ground } from '../onfoot/Ground.js';
import { PLAYER_SHIP_BY_ID } from '../ship/ShipFactory.js';
import { Actor } from './Actor.js';
import { CAST, MISSIONS } from './storyScript.js';

/**
 * Plays the story: one mission after another, each a list of steps (see
 * storyScript.js). The player can always wander off; the mission waits. Going
 * down, being arrested or losing somebody starts again from the last step
 * marked `keep`.
 *
 * A step is { title, hint, where, begin, tick → true when done, clean, offer,
 * target (on the city's plan) or world (a point), busy, risky, escape, wake }.
 */

const BREAK = 9; // seconds between missions
const clamp = THREE.MathUtils.clamp;
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _up = new THREE.Vector3();
const _d = new THREE.Vector3();
const _s = new THREE.Vector3();
const _p = {};
const flash = new THREE.Color(3.2, 0.7, 0.2);

export class Story {
  /** @param {import('../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;
    /** Missions passed (persisted). */
    this.index = 0;
    this.mission = null;
    this.step = null;
    this.at = 0;
    this.wait = 3;
    this.actors = [];
    /** Lines still to be spoken, and the one being spoken. */
    this.lines = [];
    this.now = null;
    /** A name and share of strength to show at the top, or null. */
    this.boss = null;
    this.mem = {};
    const on = (n, fn) => game.events.on(n, fn);
    on('police:arrest', () => { if (this.step?.begun && this.step.risky) this._fail('Busted'); });
    on('foot:up', () => { if (this.step?.begun && this.step.risky) this._fail('Knocked out'); });
    on('player:respawned', () => { if (this.step?.begun && this.step.air) this._fail('Shot down'); });
    on('city:race', ({ place }) => this.step?.raced?.(place));
    on('drive:hit', ({ speed, other }) => { if (other) this.step?.struck?.(other, speed * 2.3); });
    on('foot:hitcar', ({ car }) => this.step?.struck?.(car, 5));
    on('gang:alert', (gang) => this.step?.alerted?.(gang));
  }

  get total() { return MISSIONS.length; }
  get finished() { return this.index >= MISSIONS.length; }
  /** Something is under way that other city jobs should stay out of. */
  get busy() { return !!this.step?.begun && !!this.step.busy; }
  /** Enemies in the sky belong to the story for now. */
  get airborne() { return !!this.step?.begun && !!this.step.air; }

  serialize() { return { index: this.index }; }
  restore(data) { this.index = clamp(Math.floor(data?.index ?? 0), 0, MISSIONS.length); }

  get home() { return this.game.cities.sites[0]; }

  /** The city a mission plays in. */
  _siteOf(mission) {
    const { home } = this;
    if (!mission.world) return home;
    const far = (s) => s.planet.group.position.distanceTo(home.planet.group.position);
    return this.game.cities.sites.filter((s) => s.planet !== home.planet).sort((a, b) => far(a) - far(b))[0] ?? home;
  }

  /** Where a pilot shot down during a story fight returns to, or null. */
  comeBack(out) {
    const { game, step } = this;
    if (!this.airborne) return null;
    if (step.city) {
      const towards = game.cities.position(this.site, new THREE.Vector3(), 0, 0, 700);
      return { at: game.cities.position(this.site, out, 0, 0, 1500).addScaledVector(this.site.x, 2300), towards };
    }
    const { planet } = game.universe.playerContext;
    out.copy(game.player.position);
    if (planet) { _v.copy(out).sub(planet.group.position); out.copy(_v.setLength(Math.max(_v.length(), planet.radius + 1400))).add(planet.group.position); }
    return { at: out, towards: _w.copy(out).add(_v.set(0.3, 0.1, -1)).clone() };
  }

  // --- Running ----------------------------------------------------------------

  update(dt) {
    const { game } = this;
    this._speaking(dt);
    for (let i = this.actors.length - 1; i >= 0; i--) {
      const a = this.actors[i];
      a.update(dt);
      if (a.gone) { a.dispose(); this.actors.splice(i, 1); }
    }
    if (game.creative || !game.cities.sites.length) return;
    if (!this.mission) {
      if (this.finished || !game.guide?.finished) return;
      this.wait -= dt;
      if (this.wait > 0 || game.cityJobs.task || game.police.stars || game.missions?.active || this.now) return;
      this._open();
      return;
    }
    if (this.pause > 0) {
      this.pause -= dt;
      if (this.reset && this.pause < 1.5) { this.reset(); this.reset = null; }
      if (this.pause <= 0) game.events.emit('story:fail', null);
      return;
    }
    const { step } = this;
    const away = this._away(step);
    if (away) {
      if (step.begun) {
        if (step.escape) { this._next(); return; }
        if (!step.stays) { this._back(); return; }
      }
      this._show(away);
      return;
    }
    if (!step.begun) {
      step.begun = true;
      if (step.busy && game.cityJobs.task) game.cityJobs._end();
      step.time = 0;
      step.begin?.();
    }
    step.time += dt;
    const done = step.tick?.(dt);
    if (this.step !== step) return;
    this._show(step);
    if (done) this._next();
  }

  /** Where to go first, if the step plays somewhere else; null = here. */
  _away(step) {
    const { game } = this;
    const site = this.site;
    const foot = game.mode === 'onfoot';
    const { planet } = site;
    const here = foot && game.onfoot.planet === planet;
    const at = (title, hint) => ({ title, hint, world: (out) => game.cities.position(site, out, 0, 0, 120), label: site.name });
    if (step.where === 'city' && !(here && game.cities.near === site && site.city?.ready)) {
      if (here) return at(`Go to ${site.name}`, 'H calls your hoverbike');
      if (foot) return at(`Fly to ${site.name}`, `It is on ${planet.descriptor.name}. Board your ship`);
      const near = game.player.position.distanceTo(game.cities.position(site, _v)) < 2500;
      return at(near ? `Land in ${site.name}` : `Fly to ${site.name}`, near ? 'Slow down and press L, then E to step outside' : `On ${planet.descriptor.name}. Follow the marker`);
    }
    if (step.where === 'planet' && !here) return at(`Go back to ${planet.descriptor.name}`, 'Land near the city and step outside');
    if (step.where === 'sky') {
      if (foot) return { title: 'Get to your ship', hint: 'Board it with E', world: (out) => out.copy(game.player.position), label: 'Your ship' };
      if (step.city && game.player.position.distanceTo(game.cities.position(site, _v)) > 6500) return at(`Fly to ${site.name}`, 'It is under attack');
    }
    return null;
  }

  _open() {
    const mission = this.mission = MISSIONS[this.index];
    this.site = this._siteOf(mission);
    this.mem = {};
    preload(...new Set(Object.values(CAST).map((c) => c.model).filter(Boolean)));
    this.game.events.emit('story:card', { small: 'Mission', title: mission.title, text: mission.brief, seconds: 6 });
    this.game.audio?.playTone?.({ type: 'triangle', freq: 196, freqEnd: 294, duration: 0.9, gain: 0.16 });
    this._begin(0);
  }

  _begin(i) {
    this.at = i;
    this.step = this.mission.steps[i](this);
  }

  _clean() {
    const { step, game } = this;
    step?.clean?.();
    this.boss = null;
    game.fight.lawful = false;
    this._beam?.();
    this._beam = null;
  }

  _next() {
    this._clean();
    if (this.at + 1 < this.mission.steps.length) { this._begin(this.at + 1); return; }
    this._pass();
  }

  /** Start again from the last place marked to keep. */
  _back() {
    this._clean();
    let i = this.at;
    const { steps } = this.mission;
    while (i > 0) { if (i === this.at ? this.step.keep : steps[i](this).keep) break; i--; }
    this._begin(i);
  }

  _fail(text) {
    const { game } = this;
    this.hush();
    game.events.emit('story:fail', text);
    this._back();
    this.pause = 2.6;
    // Behind the black screen: everybody off, and the player a few streets on.
    this.reset = () => {
      game.police.standDown();
      if (game.mode !== 'onfoot' || game.cities.near !== this.site || !this.city?.ready || !game.cityJobs.site) return;
      if (game.onfoot.driving.car) game.onfoot.driving.leave();
      const { stand, x, z } = game.cityJobs._kerb(110, 230);
      this._place(this._streets(), stand.x, stand.z, x, z);
    };
  }

  _pass() {
    const { game, mission } = this;
    this._leaveAll();
    this.mission = this.step = null;
    this.index++;
    this.wait = BREAK;
    this._show(null);
    game.player.credits += mission.reward;
    game.progression?.addXp(Math.sqrt(mission.reward) * 4);
    game.events.emit('story:card', { small: this.finished ? 'The story is complete' : 'Mission passed', title: mission.title, text: `+${mission.reward.toLocaleString('en-US')} cr`, seconds: this.finished ? 9 : 5, big: true });
    [392, 523, 659, 784].forEach((f, i) => setTimeout(() => game.audio?.playTone?.({ type: 'triangle', freq: f, freqEnd: f, duration: 0.5, gain: 0.15 }), i * 130));
    game.events.emit('story:passed', { mission, index: this.index });
    game.save?.requestSave();
  }

  /** People, cars and camps the mission used go back to the world. */
  _leaveAll() {
    const { game, mem } = this;
    for (const a of this.actors) a.leave();
    for (const c of game.onfoot.driving.props) c.story = null;
    for (const camp of mem.camps ?? []) { camp.held = false; camp.cleared = game.engine.elapsed; }
    if (mem.runner) this._noRunner(mem.runner);
    mem.core?.removeFromParent();
  }

  /** Tell the screen what to do and where. */
  _show(s) {
    const t = s && s.title ? { type: 'story', title: s.title, hint: s.hint ?? '', target: this._plan(s), world: s.world, label: s.label ?? s.title } : null;
    const was = this.task;
    this.task = t;
    if (was?.title === t?.title && was?.hint === t?.hint && !!was === !!t) { if (t) this.game.events.emit('story:aim', t); return; }
    this.game.events.emit('story:task', t);
  }

  /** A step's target on the plan of the city at hand, so the map can show it. */
  _plan(s) {
    const near = this.game.cities.near;
    if (s.target) return near === this.site ? s.target : null;
    if (!s.world || !near || this.game.mode !== 'onfoot') return null;
    const p = this.game.cities.locate(near, s.world(_v), {});
    return p;
  }

  // --- Talking -----------------------------------------------------------------

  /** Queue lines: [who, text, delay before it]. */
  speak(lines, { radio = false } = {}) {
    for (const [who, text, delay = 0.25] of lines) this.lines.push({ who, ...CAST[who], text, delay, radio });
  }

  hush() {
    this.lines.length = 0;
    this.now = null;
    if (this.talk) this._cut();
  }

  /** On to the next line. */
  skip() { if (this.now) this.now.left = 0; }

  _speaking(dt) {
    if (this.now) {
      this.now.left -= dt;
      if (this.now.left > 0) return;
      this.now = null;
    }
    const line = this.lines[0];
    if (line) {
      line.delay -= dt;
      if (line.delay > 0) return;
      this.lines.shift();
      this.now = { ...line, left: 1.4 + line.text.length * 0.053 };
      if (this.talk) { this.talk.shot++; this.talk.t = 0; for (const a of this.actors) a.pose = a === this.talk.actor ? (line.who === 'you' ? 'listen' : 'talk') : a.pose; }
      this.game.audio?.playTone?.({ type: 'sine', freq: line.radio ? 1180 : 430, freqEnd: line.radio ? 880 : 400, duration: 0.06, gain: line.radio ? 0.05 : 0.025 });
      return;
    }
    if (this.talk) { const { then } = this.talk; this._cut(); then(); }
  }

  /** A conversation, filmed. */
  _converse(lines, actor, then) {
    const { game } = this;
    const { onfoot } = game;
    const a = onfoot.avatar;
    const { ground } = actor;
    // Stand face to face, an arm and a half apart.
    const me = ground.locate(_v.copy(a.position).sub(ground.planet.group.position), {});
    let yaw = Math.atan2(me.x - actor.x, me.z - actor.z);
    for (let i = 0; i < 12; i++) {
      const t = yaw + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.5;
      if (!ground.pushOut(actor.x + Math.sin(t) * 1.75, actor.z + Math.cos(t) * 1.75, 0.5, 0.5)) { yaw = t; break; }
    }
    ground.at(actor.x + Math.sin(yaw) * 1.75, actor.z + Math.cos(yaw) * 1.75, a.position, 0.02).add(ground.planet.group.position);
    a.up.copy(a.position).sub(ground.planet.group.position).normalize();
    a.velocity.set(0, 0, 0);
    a.vVel = 0;
    a.grounded = true;
    a.pitch = -0.05;
    actor.point(0, _w).sub(a.position);
    a.forward.copy(_w.addScaledVector(a.up, -_w.dot(a.up)).normalize());
    actor.home = yaw;
    game.fight.drawn = 0;
    onfoot.firstPerson = false;
    this.talk = { actor, then, t: 0, shot: 0, side: 0 };
    this.speak(lines);
    game.events.emit('story:scene');
    onfoot.cinema = (dt, cam) => this._film(dt, cam);
  }

  _cut() {
    const { onfoot } = this.game;
    if (this.talk) { this.talk.actor.pose = null; this.talk = null; }
    onfoot.cinema = null;
    onfoot._camRadius = null;
  }

  /** Over one shoulder, then the other; opening wide, closing in slowly. */
  _film(dt, cam) {
    const { talk, game } = this;
    if (!talk) return;
    talk.t += dt;
    const a = game.onfoot.avatar;
    const me = _v.copy(a.position);
    const them = talk.actor.point(0, _w);
    _up.copy(a.up);
    _d.copy(them).sub(me);
    _d.addScaledVector(_up, -_d.dot(_up)).normalize();
    _s.crossVectors(_d, _up);
    if (!talk.side) {
      // Film from the side with more room.
      const free = (k) => !game.cities.wayOut(_film.copy(me).addScaledVector(_s, k * 2.8).addScaledVector(_up, 1.6), 0.5, _look);
      talk.side = free(1) ? 1 : free(-1) ? -1 : 1;
    }
    const k = talk.side;
    const push = Math.min(1, talk.t / 7);
    const mine = this.now?.who === 'you';
    const eye = _film;
    let fov = 36;
    if (talk.shot <= 1 && !mine) {
      eye.copy(me).addScaledVector(_d, 0.45 - push * 0.15).addScaledVector(_s, k * (3.5 - push * 0.7)).addScaledVector(_up, 1.62);
      _look.copy(me).lerp(them, 0.52).addScaledVector(_up, 1.34);
      fov = 42;
    } else if (mine) {
      eye.copy(them).addScaledVector(_d, 0.72 - push * 0.12).addScaledVector(_s, k * 0.58).addScaledVector(_up, 1.66);
      _look.copy(me).addScaledVector(_up, 1.56).addScaledVector(_s, k * 0.06);
    } else if (talk.shot % 2) {
      eye.copy(them).addScaledVector(_d, -1.15 + push * 0.12).addScaledVector(_s, k * 0.5).addScaledVector(_up, 1.56);
      _look.copy(them).addScaledVector(_up, 1.53);
      fov = 33;
    } else {
      eye.copy(me).addScaledVector(_d, -1.35 + push * 0.2).addScaledVector(_s, k * 0.72).addScaledVector(_up, 1.72);
      _look.copy(them).addScaledVector(_up, 1.45).addScaledVector(_s, k * 0.1);
      fov = 31;
    }
    const out = game.cities.wayOut(eye, 0.3, _out);
    if (out) eye.add(out);
    cam.position.copy(eye);
    cam.up.copy(_up);
    cam.lookAt(_look);
    if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix(); }
  }

  /** What E does right now because of the story: { text, act } or null. */
  offer() {
    const { step } = this;
    if (!step?.begun || this.talk || this.pause > 0) return null;
    return step.offer?.() ?? null;
  }

  // --- Things steps are made of ---------------------------------------------------

  get city() { return this.site.city; }
  get me() { return this.city.me; }

  _streets() { return this._ground?.site === this.site ? this._ground : (this._ground = Ground.ofCity(this.site)); }

  _light(target, color = 0xffc53d, r = 1.4) {
    this._beam?.();
    const { marks } = this.game.cityJobs;
    const mesh = marks?.beam(target.x, target.z, r, color, target.h ?? 0);
    this._beam = () => marks?.remove(mesh);
  }

  _actor(who, ground, x, z, yaw) {
    for (const a of this.actors) if (a.cast === CAST[who]) a.dispose();
    this.actors = this.actors.filter((a) => !a.gone);
    const actor = new Actor(this.game, CAST[who], ground, x, z, yaw);
    this.actors.push(actor);
    return actor;
  }

  _dist(p) { const { me } = this; return Math.hypot(me.x - p.x, me.z - p.z); }

  /** A vehicle standing at the kerb, free to take. */
  _car(kind, spot, paint) {
    const { driving } = this.game.onfoot;
    for (const c of [...driving.props]) if (c.story) driving.dropProp(c);
    const car = driving.place(kind, this.site, spot.x, spot.z, spot.yaw, paint);
    car.story = kind;
    this.mem.car = car;
    return car;
  }

  _carAt(car) {
    const { driving } = this.game.onfoot;
    if (!car?.local || driving.car === car) return null;
    return this.game.cities.locate(this.site, _v.copy(car.local).add(car.planet.group.position), {});
  }

  /** Put the player back on their feet at a spot on a plan. */
  _place(ground, x, z, lx, lz) {
    const a = this.game.onfoot.avatar;
    const centre = ground.planet.group.position;
    ground.at(x, z, a.position, 0.03).add(centre);
    a.up.copy(a.position).sub(centre).normalize();
    ground.at(lx, lz, _v).add(centre).sub(a.position);
    a.forward.copy(_v.addScaledVector(a.up, -_v.dot(a.up)).normalize());
    a.velocity.set(0, 0, 0);
    a.vVel = 0;
    a.pitch = -0.06;
    a.grounded = true;
    this.game.onfoot._camRadius = null;
    return true;
  }

  // --- Steps ---------------------------------------------------------------------

  say(lines) { return { where: 'any', begin: () => this.speak(lines), tick: () => !this.now && !this.lines.length }; }

  call(lines) { return { where: 'any', begin: () => this.speak(lines, { radio: true }), tick: () => !this.now && !this.lines.length }; }

  meet(who, lines, { car = null, paint = null, camp = null } = {}) {
    const { game } = this;
    const { name } = CAST[who];
    const step = {
      where: camp === null ? 'city' : 'planet', title: `Meet ${name}`, hint: 'Follow the yellow line on your map', label: name,
      begin: () => {
        if (camp !== null) {
          const c = this._camp(camp);
          const { box } = c.camp;
          const x = box.x + Math.sin(box.yaw) * 2.6;
          const z = box.z + Math.cos(box.yaw) * 2.6;
          step.actor = this._actor(who, c.camp.ground, x, z, box.yaw);
          step.world = (out) => step.actor.point(1, out);
          step.hint = '';
          return;
        }
        const spot = game.cityJobs._kerb(this.index === 0 ? 30 : 70, this.index === 0 ? 120 : 210);
        const yaw = Math.atan2(spot.x - spot.stand.x, spot.z - spot.stand.z);
        step.actor = this._actor(who, this._streets(), spot.stand.x, spot.stand.z, yaw);
        // The car stands a little further along, so it does not hide them.
        if (car) this._car(car, { ...spot, x: spot.x + Math.sin(spot.yaw) * 4.6, z: spot.z + Math.cos(spot.yaw) * 4.6 }, paint);
        step.target = { x: spot.stand.x, z: spot.stand.z, h: 0 };
        this._light(step.target);
      },
      offer: () => {
        const me = step.actor.ground.locate(_v.copy(game.onfoot.avatar.position).sub(step.actor.ground.planet.group.position), _p);
        if (!step.actor.body || Math.hypot(me.x - step.actor.x, me.z - step.actor.z) > 3.4) return null;
        if (game.police.stars) return { text: 'Lose the Wardens first', act: () => {} };
        return { text: `Press E — Talk to ${name}`, act: () => { this._beam?.(); this._converse(lines, step.actor, () => { step.done = true; }); } };
      },
      tick: () => step.done,
      clean: () => { if (!step.done) step.actor?.dispose(); else this.mem.actor = step.actor; },
    };
    return step;
  }

  /** Get into a given car (or any), with someone coming along. */
  ride(title, who, kind) {
    const { driving } = this.game.onfoot;
    const step = {
      where: 'city', title, hint: kind ? 'Walk up to it and press E' : 'Take any car you like',
      begin: () => { if (kind) { step.target = this._carAt(this.mem.car); if (step.target) this._light(step.target, 0xffc53d, 2.6); } },
      tick: () => (kind ? driving.car?.story === kind : driving.car && driving.car.kind !== 'wasp'),
      clean: () => {
        if (!who || !driving.car) { if (!kind) this.mem.actor?.leave(); return; }
        this.mem.actor?.dispose();
        this.mem.rider = who;
        this.game.audio?.playNoise?.({ duration: 0.12, gain: 0.25, filterFreq: 500, filterEnd: 120 });
      },
    };
    return step;
  }

  drive({ far }, title, hint, { says = [], kind = null } = {}) {
    const { game } = this;
    const { driving } = game.onfoot;
    const need = kind ?? (this.mem.rider ? this.mem.car?.story : null);
    const step = {
      where: 'city', title, hint, busy: true, risky: true,
      begin: () => {
        step.spot = game.cityJobs._kerb(...far);
        this._light(step.spot, 0xffc53d, 3.2);
        this.speak(says);
        step.target = step.spot;
      },
      tick: () => {
        const { car } = driving;
        const right = car && (!need || car.story === need);
        step.title = right ? title : 'Get back in the car';
        step.hint = right ? hint : '';
        step.target = right ? step.spot : this._carAt(this.mem.car) ?? step.spot;
        if (!right && !this._carAt(this.mem.car) && need) { this._fail('The car is gone'); return false; }
        return right && this._dist(step.spot) < 8 && this.me.v < 2.2 && this.me.h < 1.5;
      },
      clean: () => {
        const { rider } = this.mem;
        if (!rider || !step.spot || this._dist(step.spot) > 12) return;
        this.mem.rider = null;
        const { stand } = step.spot;
        const actor = this._actor(rider, this._streets(), stand.x, stand.z, Math.atan2(step.spot.x - stand.x, step.spot.z - stand.z));
        actor.pose = 'talk';
        setTimeout(() => actor.leave(), 7000);
      },
    };
    return step;
  }

  take(kind, { far, paint }, title, hint) {
    const { driving } = this.game.onfoot;
    const step = {
      where: 'city', keep: true, title, hint, label: title,
      begin: () => {
        const spot = this.game.cityJobs._kerb(...far);
        this._car(kind, spot, paint);
        step.target = { x: spot.x, z: spot.z, h: 0 };
        this._light(step.target, 0xffc53d, 2.8);
      },
      tick: () => driving.car === this.mem.car,
    };
    return step;
  }

  lose(stars, says) {
    const { police } = this.game;
    return {
      where: 'city', title: 'Lose the Wardens', hint: 'Get out of their sight and stay out of it, or take to the air', busy: true, risky: true, escape: true,
      begin: () => { police.standDown(); police.order(this.site, stars); this.speak(says, { radio: true }); this.mem.actor?.leave(); },
      tick() { return this.time > 2 && police.stars === 0; },
    };
  }

  /** Something small and glowing that hums. */
  grab(where, title, hint, prompt) {
    const { game } = this;
    const step = {
      where: where.camp === undefined ? 'city' : 'planet', title, hint, keep: true, label: 'Data core',
      begin: () => {
        const core = this.mem.core = makeCore();
        let at;
        let ground;
        if (where.camp !== undefined) {
          const c = this._camp(where.camp);
          ({ ground } = c.camp);
          at = ground.at(c.camp.box.x, c.camp.box.z, new THREE.Vector3(), 0.98);
        } else {
          const roof = this._roof(...where.roof);
          ground = this._streets();
          at = game.cities.position(this.site, new THREE.Vector3(), roof.x, roof.z, roof.h + 0.25).sub(this.site.planet.group.position);
          step.target = roof;
          this._light(roof, 0x55e0ff, 1.1);
        }
        core.position.copy(at);
        core.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), at.clone().normalize());
        ground.planet.group.add(core);
        step.world = (out) => out.copy(at).add(ground.planet.group.position);
      },
      offer: () => (step.world(_v).distanceTo(game.onfoot.avatar.position) < 2.7 && !step.taken ? { text: `Press E — ${prompt}`, act: () => { step.taken = 0.01; game.onfoot.explorer.reachDown(); game.audio?.playTone?.({ type: 'sine', freq: 300, freqEnd: 900, duration: 0.7, gain: 0.14 }); } } : null),
      tick: (dt) => {
        const gem = this.mem.core.userData.gem;
        gem.rotation.y += dt * 1.4;
        gem.scale.setScalar(1 + 0.08 * Math.sin(step.time * 6));
        if (step.taken) step.taken += dt;
        return step.taken > 0.8;
      },
      clean: () => { this.mem.core?.removeFromParent(); this.mem.core = null; },
    };
    return step;
  }

  /** A flat roof of a height, not too far off. */
  _roof(lo, hi) {
    const { city, me } = this;
    let best = null;
    let least = Infinity;
    for (const b of city.plan.buildings) {
      const d = Math.hypot(b.x - me.x, b.z - me.z);
      if (d < 50 || d > 420) continue;
      for (const [u, v] of [[0.25, 0.22], [-0.25, 0.22], [0.25, -0.22], [0, 0]]) {
        const x = b.x + b.w * u;
        const z = b.z + b.d * v;
        const h = city.topAt(x, z, 900);
        if (h < lo || h > hi) continue;
        if ([[2, 0], [-2, 0], [0, 2], [0, -2], [1.5, 1.5]].some(([i, j]) => Math.abs(city.topAt(x + i, z + j, 900) - h) > 0.1)) continue;
        const score = Math.abs(d - 170) + Math.abs(h - (lo + hi) / 2);
        if (score < least) { least = score; best = { x, z, h }; }
      }
    }
    return best ?? { ...this.game.cityJobs._kerb(80, 250).stand, h: 0.2 };
  }

  race(top) {
    const { cityJobs, events } = this.game;
    const step = {
      where: 'city', keep: true, title: `Finish in the top ${top}`, hint: 'Drive to the pink light and stop there', label: 'Race start',
      begin: () => { step.start = cityJobs.starts.find((s) => !s.sky) ?? cityJobs.starts[0]; step.target = step.start; this.mem.actor?.leave(); },
      raced: (place) => {
        if (place <= top) step.won = true;
        else setTimeout(() => events.emit('city:note', { title: 'Not fast enough', sub: 'Juno is laughing. Go back to the start and try again' }), 3600);
      },
      tick: () => step.won || !step.start,
    };
    return step;
  }

  /** One of the raider camps by this city, kept for the story. */
  _camp(i) {
    const all = this.game.camps.sites.filter((s) => s.city === this.site);
    const camp = all[Math.min(i, all.length - 1)];
    camp.held = true;
    (this.mem.camps ??= new Set()).add(camp);
    return camp;
  }

  goCamp(i, title, hint) {
    const step = {
      where: 'planet', title, hint, label: 'Camp',
      begin: () => {
        step.camp = this._camp(i);
        // Whoever lived here before the story came has moved on.
        step.camp.gang?.dispose();
        step.camp.gang = null;
      },
      world: (out) => this.game.camps.position(step.camp ?? this._camp(i), out, 9),
      tick: () => step.camp.away < 85 && !!step.camp.camp,
    };
    return step;
  }

  clear({ camp, n, chief = null }, title, hint, { says = [] } = {}) {
    const { camps } = this.game;
    const site = () => this._camp(camp);
    const step = {
      where: 'planet', title, hint, busy: true, stays: true, label: 'Camp',
      world: (out) => camps.position(site(), out, 9),
      alerted: (gang) => { if (gang === step.gang && !step.said) { step.said = true; this.speak(says); } },
      wake: () => {
        const { ground } = site().camp;
        // On the city's side of the camp, out of their sight.
        const to = ground.locate(_v.copy(this.site.dir).multiplyScalar(ground.radius), {});
        const d = Math.hypot(to.x, to.z) || 1;
        return this._place(ground, (to.x / d) * 62, (to.z / d) * 62, 0, 0);
      },
      tick: () => {
        const c = site();
        if (!c.camp) return false;
        if (!step.gang || c.gang !== step.gang) step.gang = camps.fill(c, { n, chief });
        const { left } = step.gang;
        step.hint = left < n && left ? `${left} left` : hint;
        return left === 0;
      },
    };
    return step;
  }

  /** Someone drives away and has to be stopped. */
  wreck({ kind, paint, name }, title, hint) {
    const { game } = this;
    const step = {
      where: 'city', title, hint, busy: true, risky: true, label: name,
      begin: () => {
        const { traffic, plan } = this.city;
        const { me } = this;
        const from = [...plan.crossings].filter((c) => c.arms.length > 2).sort((a, b) => Math.abs(Math.hypot(a.x - me.x, a.z - me.z) - 75) - Math.abs(Math.hypot(b.x - me.x, b.z - me.z) - 75))[0];
        const car = step.car = this.mem.runner = traffic._make(kind);
        step.line = [from];
        this._flee(step);
        const to = step.line[1];
        Object.assign(car, { runner: true, state: 'race', offset: -2.4, paint: paint ?? car.paint, yaw: Math.atan2(to.x - from.x, to.z - from.z), x: from.x, z: from.z, h: 0, v: 0, leg: 0, along: 0, skill: 0.3, done: 0 });
        (traffic.extra ??= []).push(car);
        step.hp = 100;
        step.target = { x: car.x, z: car.z, h: 0 };
      },
      struck: (car, amount) => { if (car === step.car) step.hp -= amount; },
      tick: (dt) => {
        const { car } = step;
        const d = this._dist(car);
        if (step.hp <= 0) {
          car.v *= Math.exp(-dt * 2.2);
          car.x += Math.sin(car.yaw) * car.v * dt;
          car.z += Math.cos(car.yaw) * car.v * dt;
          step.over = (step.over ?? 0) + dt;
          this._smoke(car, 3);
          return step.over > 1.6;
        }
        car.skill = clamp(0.41 + (40 - d) * 0.0034, 0.22, 0.5);
        while (step.line.length < car.leg + 6) this._flee(step);
        game.cityJobs._rival(car, step.line, dt, false);
        Object.assign(step.target, { x: car.x, z: car.z });
        if (step.hp < 60 && Math.random() < dt * (step.hp < 30 ? 22 : 8)) this._smoke(car, 2);
        this.boss = { name, k: step.hp / 100 };
        step.lost = d > 300 ? (step.lost ?? 0) + dt : 0;
        if (step.lost > 7) this._fail('He got away');
        return false;
      },
      clean: () => { if (step.hp > 0 && step.car) this._noRunner(step.car); },
    };
    return step;
  }

  /** The next turning, away from the player if there is a choice. */
  _flee(step) {
    const { line } = step;
    const at = line.at(-1);
    const from = line.at(-2);
    const node = at.node ?? at;
    const arms = node.arms.map((s) => (s.a === node ? s.b : s.a)).filter((c) => c && c !== (from?.node ?? from) && Math.hypot(c.x, c.z) < 400);
    const { me } = this;
    const pick = (arms.length ? arms : [from?.node ?? from ?? node.arms[0].b]).map((c) => ({ c, s: Math.hypot(c.x - me.x, c.z - me.z) + Math.random() * 130 })).sort((a, b) => b.s - a.s)[0].c;
    if (!at.node) line[line.length - 1] = { x: at.x, z: at.z, h: 0, node: at };
    line.push({ x: pick.x, z: pick.z, h: 0, node: pick });
  }

  _smoke(car, n) {
    this.game.cities.position(this.site, _v, car.x + Math.sin(car.yaw) * car.half * 0.7, car.z + Math.cos(car.yaw) * car.half * 0.7, 1.1);
    this.game.fight.burst(_v, n, flash, 2.2, 0.16);
  }

  _noRunner(car) {
    const extra = this.site.city?.traffic?.extra;
    const i = extra?.indexOf(car) ?? -1;
    if (i >= 0) extra.splice(i, 1);
  }

  /** Raiders drop in around whoever is being looked after. */
  waves({ counts }, title, hint, { says = [] } = {}) {
    const { game } = this;
    const step = {
      where: 'city', title, hint, busy: true, stays: true, k: -1, rest: 2.2,
      begin: () => {
        game.fight.lawful = true;
        this.speak(says);
        step.actor = this.mem.actor ?? this.actors[0];
        if (step.actor) { step.actor.pose = 'crouch'; step.actor.leaving = 0; }
        step.mid = step.actor ? { x: step.actor.x, z: step.actor.z } : { x: this.me.x, z: this.me.z };
        step.target = { ...step.mid, h: 0 };
      },
      wake: () => this._place(this._streets(), step.mid.x + 1.5, step.mid.z + 1.5, step.mid.x + 12, step.mid.z),
      tick: (dt) => {
        game.fight.lawful = true;
        if (step.gang && step.gang.left > 0) { step.hint = `Wave ${step.k + 1} of ${counts.length} · ${step.gang.left} left`; return false; }
        step.rest -= dt;
        if (step.rest > 0) return false;
        if (step.k + 1 >= counts.length) return true;
        step.k++;
        step.rest = 3.5;
        step.old?.dispose();
        step.old = step.gang;
        const ground = this._streets();
        const people = [];
        for (let i = 0; i < 400 && people.length < counts[step.k]; i++) {
          const a = Math.random() * Math.PI * 2;
          const r = 20 + Math.random() * 22;
          const p = { x: step.mid.x + Math.sin(a) * r, z: step.mid.z + Math.cos(a) * r, yaw: a + Math.PI };
          if (ground.pushOut(p.x, p.z, 0.8, 0.5) || this._dist(p) < 13 || people.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 3)) continue;
          people.push(p);
        }
        step.gang = new Gang(game, ground, { people, angry: true, leash: 130, damage: 5 });
        step.gang.alert = 60;
        for (const p of people) game.fight.burst(game.cities.position(this.site, _v, p.x, p.z, 1), 22, flash, 2.6, 0.14);
        this.city.crowd?.scare(step.mid.x, step.mid.z, 60);
        game.audio?.playTone?.({ type: 'sawtooth', freq: 90, freqEnd: 420, duration: 0.6, gain: 0.12 });
        return false;
      },
      clean: () => {
        const { gang, old } = step;
        old?.dispose();
        if (gang) setTimeout(() => gang.dispose(), gang.left ? 0 : 6000);
        if (step.actor) step.actor.pose = null;
      },
    };
    return step;
  }

  /** Into the ship and up. */
  launch(title, hint, height = 900) {
    const { game } = this;
    return {
      where: 'any', title, hint, label: 'Your ship',
      world: (out) => out.copy(game.player.position),
      begin: () => this.mem.actor?.leave(),
      tick: () => {
        if (game.mode !== 'flight' || !game.player.alive) return false;
        const ctx = game.universe.playerContext;
        return !ctx.planet || ctx.altitude > height;
      },
    };
  }

  /** Ships to shoot down, with friends if there are any. */
  dogfight(types, title, hint, { city = false, allies = 0, boss = null, ease = 1, says = [] } = {}) {
    const { game } = this;
    const step = {
      where: 'sky', city, title, hint, busy: true, air: true, stays: true,
      begin: () => {
        const { player } = game;
        const centre = new THREE.Vector3();
        if (city) game.cities.position(this.site, centre, 0, 0, 430);
        else { player.getForward(centre); centre.multiplyScalar(1500).add(player.position); }
        const ctx = game.universe.playerContext;
        // Never inside the planet.
        if (!city && ctx.planet) { _v.copy(centre).sub(ctx.planet.group.position); const r = ctx.planet.radius + Math.max(900, ctx.altitude); if (_v.length() < r) centre.copy(_v.setLength(r)).add(ctx.planet.group.position); }
        step.foes = game.enemies.spawnSquad(centre, types, city ? 380 : 320, city ? 500 : 800);
        const level = PLAYER_SHIP_BY_ID[player.ships.active]?.level ?? 10;
        for (const e of step.foes) {
          const k = 1 + Math.max(0, level - 10) / 110;
          e.hull = e.hullMax = Math.round(e.hullMax * k);
          e.shield = e.shieldMax = Math.round(e.shieldMax * k);
          e.damageScale = 1 + Math.max(0, level - 10) / 150;
          e.story = true;
        }
        if (boss) {
          const [big] = step.foes;
          big.hull = big.hullMax = Math.round(big.hullMax * ease);
          big.shield = big.shieldMax = Math.round(big.shieldMax * ease);
          big.damageScale *= 0.55 + ease * 0.45;
        }
        if (allies) game.traffic.spawnReinforcements(allies);
        this.speak(says, { radio: true });
      },
      tick: () => {
        const [big] = step.foes;
        this.boss = boss && big.alive ? { name: boss, k: (big.hull + big.shield) / (big.hullMax + big.shieldMax) } : null;
        const left = step.foes.filter((e) => e.alive && game.enemies.enemies.includes(e)).length;
        step.hint = left < types.length && left ? `${left} left` : hint;
        return left === 0;
      },
      clean: () => { for (const e of step.foes ?? []) if (e.alive && game.enemies.enemies.includes(e)) game.enemies.remove(e); },
    };
    return step;
  }
}

const _film = new THREE.Vector3();
const _look = new THREE.Vector3();
const _out = new THREE.Vector3();

/** Half a beacon: a dark cradle with light turning in it. */
function makeCore() {
  const g = new THREE.Group();
  const dark = new THREE.MeshStandardMaterial({ color: 0x1b1e23, roughness: 0.4, metalness: 0.8 });
  const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 2.6, 3.6) });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.1, 8), dark);
  base.position.y = 0.05;
  const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.12), glow);
  gem.position.y = 0.34;
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const rib = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.5, 0.05), dark);
    rib.position.set(Math.sin(a) * 0.19, 0.3, Math.cos(a) * 0.19);
    rib.rotation.y = a;
    g.add(rib);
  }
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.018, 8, 28), glow);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.55;
  g.add(base, gem, ring);
  g.traverse((n) => { n.castShadow = true; });
  g.userData.gem = gem;
  return g;
}
