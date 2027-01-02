import * as THREE from 'three';
import { Rng } from '../../core/math/rng.js';
import { preload } from '../../life/LifeAssets.js';
import { KERB, SIDEWALK } from './CityPlan.js';
import { CrowdBody } from './CrowdBody.js';

/**
 * The people of one city. They walk the pavements around the player, wait for
 * a gap in the traffic and cross at the zebras, stop to talk, look about and
 * jump clear of cars; nobody ever gets hurt.
 */

const WOMEN = new Set(['scientist', 'scout', 'trader']);
const CLIPS = { m: ['walk', 'idle', 'look', 'talk', 'listen', 'run', 'wave'], f: ['f_walk', 'f_idle', 'look', 'f_talk', 'listen', 'run', 'wave'] };
const PACE = { walk: 1.4, f_walk: 1.29, run: 3.07 };
const KEEP = 118; // metres around the viewer that are populated
const INSET = 3; // of a corner from the kerb
const _m = new THREE.Matrix4();
const _v = new THREE.Vector3();
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

const LINES = {
  any: [
    'First time in {city}? Look up now and then. Everybody does.',
    'You came down in that ship? The pilots here just stare at the traffic all day.',
    'If a taxi is standing empty, people take it. The Wardens pretend not to notice. Mostly.',
    'Rent is a crime up there. Above floor ninety you pay for the view of other people paying for the view.',
    'Hold the lift key in a hover car and it climbs. My cousin parked on a roof once. Once.',
    'They race from the plaza after dark. I only watch. Officially.',
    'The towers hum when the wind turns. You stop hearing it after a year.',
    'Is that a real jetpack? Careful with the signs. They cost more than you.',
    'Couriers make good money here, if they can drive. Most of them can\'t.',
    'The Wardens lose interest if you stay out of sight for a while. So I\'ve heard.',
    'My grandmother landed here when this was three tents and a beacon.',
    'I used to fly haulers. Now I sit behind glass and sign for them.',
    'Mind the kerb. And the cars. And the couriers, especially the couriers.',
  ],
  ice: ['Cold? This is summer.', 'The neon keeps us sane. Try a white-out with no lights.'],
  desert: ['Noon is for lizards and tourists.', 'When the sand comes in, the whole skyline goes orange. Worth seeing once.'],
  ocean: ['You can smell the sea from every street. That\'s the law, practically.'],
  volcanic: ['The ash sweepers start at four. You get used to the noise.', 'The ground is warm in winter. That\'s the good part. The only part.'],
  terran: ['Best coffee on the planet is on the plaza. Worst one too.', 'The forest starts right where the last street ends. People forget that.'],
};
const NAMES = {
  f: ['Mara', 'Ines', 'Yuki', 'Sable', 'Noor', 'Thea', 'Imani', 'Petra', 'Lien', 'Odessa', 'Zuri', 'Freya'],
  m: ['Ilya', 'Tomas', 'Kofi', 'Ansel', 'Ravi', 'Jonah', 'Emeka', 'Lars', 'Mateo', 'Idris', 'Oskar', 'Bao'],
};

export class CityCrowd {
  /** @param {import('../../core/Game.js').Game} game @param {import('./City.js').City} city */
  constructor(game, city) {
    this.game = game;
    this.city = city;
    this.plan = city.plan;
    this.rng = new Rng(`crowd:${city.site.name}`);
    this.people = [];
    this.bodies = [];
    this.time = 0;
    this.mobile = game.engine.isMobile;
    this._map();
    this._load();
  }

  async _load() {
    const names = this.mobile ? ['settler', 'scout', 'engineer', 'trader', 'officer'] : ['settler', 'scout', 'engineer', 'scientist', 'officer', 'trader', 'medic', 'guard'];
    const n = this.mobile ? 38 : 136;
    await preload('people/clips', ...names.map((m) => `people/${m}`));
    let since = performance.now();
    const breathe = async () => { if (performance.now() - since > 5) { await new Promise((r) => setTimeout(r, 0)); since = performance.now(); } };
    for (const name of names) {
      if (this.disposed) return;
      const body = await CrowdBody.create(name, CLIPS[WOMEN.has(name) ? 'f' : 'm'], this.city.planet.hazeUniforms, Math.ceil((n / names.length) * 2.4), breathe);
      if (this.disposed) { body?.dispose(); return; }
      if (!body) continue;
      this.bodies.push(body);
      this.city.group.add(body.group);
    }
    if (!this.bodies.length) return;
    for (let i = 0; i < n; i++) {
      const body = this.bodies[i % this.bodies.length];
      const woman = WOMEN.has(body.name);
      this.people.push({
        body, woman, walk: woman ? 'f_walk' : 'walk', idle: woman ? 'f_idle' : 'idle', name: this.rng.pick(NAMES[woman ? 'f' : 'm']),
        x: 1e6, z: 1e6, h: KERB, yaw: 0, v: 0, pace: this.rng.range(1.15, 1.6), clothes: this.rng.range(0, 1), size: this.rng.range(0.95, 1.05),
        clip: 'look', phase: this.rng.range(0, 1), was: 0, mix: 0, state: 'walk', wait: 0,
      });
    }
    this.fresh = true;
  }

  /** Corners of the pavements and which zebra leads where. */
  _map() {
    const { plan } = this;
    const cells = new Map(plan.blocks.map((b) => [`${b.i},${b.j}`, b]));
    this.corners = [];
    const made = new Map();
    for (const b of plan.blocks) {
      if (b.x1 - b.x0 < 14 || b.z1 - b.z0 < 14) continue;
      const four = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([sx, sz]) => ({ b, sx, sz, x: sx ? b.x1 - INSET : b.x0 + INSET, z: sz ? b.z1 - INSET : b.z0 + INSET, next: [], over: [] }));
      four.forEach((c, k) => { c.next = [four[(k + 1) % 4], four[(k + 3) % 4]]; });
      made.set(b, four);
      this.corners.push(...four);
    }
    for (const c of this.corners) {
      for (const [di, dj] of [[c.sx ? 1 : -1, 0], [0, c.sz ? 1 : -1]]) {
        const b = cells.get(`${c.b.i + di},${c.b.j + dj}`);
        const to = made.get(b)?.find((o) => (di ? o.sx !== c.sx && o.sz === c.sz : o.sz !== c.sz && o.sx === c.sx));
        // The crossing between the two blocks tells when the cars have to wait.
        const i = c.b.i + (c.sx ? 1 : 0);
        const j = c.b.j + (c.sz ? 1 : 0);
        const crossing = plan.crossings.find((q) => q.i === i && q.j === j);
        if (to && crossing) c.over.push({ to, crossing, alongX: !di });
      }
    }
  }

  _place(p, eye, r0, r1) {
    const { rng } = this;
    for (let i = 0; i < 40; i++) {
      const c = rng.pick(this.corners);
      const d = rng.chance(0.5) ? c.next[0] : c.next[1];
      const t = rng.range(0, 1);
      const x = c.x + (d.x - c.x) * t;
      const z = c.z + (d.z - c.z) * t;
      const far = Math.hypot(x - eye.x, z - eye.z);
      if (far < r0 || far > r1) continue;
      p.goal = d;
      p.from = c;
      p.turn = d === c.next[0] ? 0 : 1;
      const side = rng.range(-1.1, 1);
      const along = Math.abs(d.x - c.x) > 1;
      p.x = x + (along ? 0 : side);
      p.z = z + (along ? side : 0);
      if (this.city.pushOut(p.x, p.z, 0.4, 0.2)) continue;
      this._aim(p, d);
      p.yaw = Math.atan2(p.tx - p.x, p.tz - p.z);
      p.state = rng.chance(0.12) ? 'run' : 'walk';
      p.v = p.pace;
      p.group = null;
      p.fear = 0;
      return true;
    }
    return false;
  }

  /** Two or three people standing together somewhere near p. */
  _gather(list, eye, r0, r1) {
    const { rng } = this;
    const lead = list[0];
    const { plaza } = this.plan;
    if (rng.chance(0.4) && Math.hypot(plaza.x - eye.x, plaza.z - eye.z) < r1) {
      const a = rng.range(0, 6.28);
      const r = rng.range(15, 27);
      lead.x = plaza.x + Math.cos(a) * r;
      lead.z = plaza.z + Math.sin(a) * r;
      if (this.city.pushOut(lead.x, lead.z, 1, 0.2)) return;
      lead.goal = this.corners.reduce((best, c) => (Math.hypot(c.x - lead.x, c.z - lead.z) < Math.hypot(best.x - lead.x, best.z - lead.z) ? c : best));
      lead.from = lead.goal.next[0];
    } else if (!this._place(lead, eye, r0, r1)) return;
    const [cx, cz] = [lead.x, lead.z];
    const a = rng.range(0, 6.28);
    const group = { speaker: 0, left: rng.range(3, 7), list };
    list.forEach((p, i) => {
      const b = a + (i / list.length) * Math.PI * 2;
      const r = list.length === 1 ? 0 : 0.55 + list.length * 0.08;
      p.x = cx + Math.cos(b) * r;
      p.z = cz + Math.sin(b) * r;
      p.yaw = list.length === 1 ? rng.range(0, 6.28) : Math.atan2(cx - p.x, cz - p.z);
      p.goal = lead.goal;
      p.from = lead.from;
      p.group = group;
      p.state = 'stand';
      p.stay = rng.range(25, 90);
      p.v = 0;
      p.fear = 0;
    });
  }

  _aim(p, corner) {
    p.goal = corner;
    p.tx = corner.x + this.rng.range(-1.1, 1);
    p.tz = corner.z + this.rng.range(-1.1, 1);
  }

  /** What next, having reached a corner. */
  _choose(p) {
    const c = p.goal;
    const { rng } = this;
    if (c.over.length && rng.chance(0.45)) {
      p.zebra = rng.pick(c.over);
      p.state = 'kerb';
      p.wait = 0;
      return;
    }
    if (rng.chance(0.14)) p.turn = 1 - p.turn;
    this._aim(p, c.next[p.turn]);
  }

  _mayCross({ crossing, alongX }) {
    // While cars along the crossed street have red, with time left to get over.
    const t = this.city.traffic.phase(crossing);
    return alongX ? t > 0.45 && t < 0.72 : t > 0.95 || t < 0.22;
  }

  /** Something alarming happened: everyone near runs from it for a while. */
  scare(x, z, r) {
    for (const p of this.people) {
      const d = Math.hypot(p.x - x, p.z - z);
      if (d > r || p.held) continue;
      p.fear = this.rng.range(4, 8);
      p.fx = x;
      p.fz = z;
      p.group = null;
      p.state = 'flee';
      p.talking = 0;
    }
  }

  /** Someone waits at the kerb, waving for a lift. */
  hail(at, road) {
    const p = this.people.filter((q) => !q.held && !(q.talking > 0)).sort((a, b) => Math.hypot(b.x - at.x, b.z - at.z) - Math.hypot(a.x - at.x, a.z - at.z))[0];
    if (!p) return null;
    Object.assign(p, { held: true, state: 'hail', x: at.x, z: at.z, h: KERB, v: 0, group: null, fear: 0, yaw: Math.atan2(road.x - at.x, road.z - at.z) });
    return p;
  }

  /** They get in: out of sight for now. */
  board(p) { if (p) { p.state = 'gone'; p.x = p.z = 1e6; } }

  /** They get out here and go their way. */
  alight(p, at) {
    if (!p) return;
    Object.assign(p, { held: false, x: at.x, z: at.z, h: KERB, v: 0 });
    this._resume(p);
  }

  release(p) { if (p?.held) { p.held = false; if (p.state !== 'gone') this._resume(p); } }

  /** Whoever sat in a car that is being taken gets out and runs. */
  driverOut(car) {
    const p = this.people.filter((q) => !q.held).sort((a, b) => Math.hypot(b.x - car.x, b.z - car.z) - Math.hypot(a.x - car.x, a.z - car.z))[0];
    if (!p || car.parked) return;
    p.x = car.x + Math.cos(car.yaw) * (car.wide + 0.6);
    p.z = car.z - Math.sin(car.yaw) * (car.wide + 0.6);
    p.h = Math.max(0, car.h);
    p.v = 2;
    p.yaw = car.yaw + Math.PI / 2;
    this.scare(car.x, car.z, 3.5);
  }

  _resume(p) {
    p.goal = this.corners.reduce((best, c) => (Math.hypot(c.x - p.x, c.z - p.z) < Math.hypot(best.x - p.x, best.z - p.z) ? c : best));
    p.state = 'walk';
    p.turn ??= 0;
    this._aim(p, p.goal);
  }

  /** The person within reach, for talking to. */
  nearest(x, z, reach) {
    let best = null;
    for (const p of this.people) {
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < reach && p.state !== 'flee' && p.state !== 'cross' && p.state !== 'run') { reach = d; best = p; }
    }
    return best;
  }

  talkTo(p) {
    p.talking = 7;
    const own = LINES[this.city.planet.descriptor.archetype] ?? [];
    p.said = (p.said ?? this.rng.int(0, 40)) + 1;
    const all = [...LINES.any, ...own];
    return all[(p.said * 7) % all.length].replace('{city}', this.city.site.name);
  }

  /**
   * @param {number} dt
   * @param {{ x: number, z: number, h: number }} eye the viewer on the plan
   * @param {{ x: number, z: number, r: number, v: number, vx: number, vz: number, foot: boolean }} me the player
   */
  update(dt, eye, me) {
    if (!this.people.length) return;
    this.time += dt;
    const { people, rng } = this;
    for (const b of this.bodies) b.clear();
    if (eye.h > 190) { for (const b of this.bodies) b.commit(); return; }
    // Everyone too far away steps in again somewhere nearer, out of close view.
    const idle = people.filter((p) => !p.held && Math.hypot(p.x - eye.x, p.z - eye.z) > KEEP);
    if (idle.length && Math.hypot(eye.x, eye.z) < 620) {
      const r0 = this.fresh ? 7 : 62;
      let k = 0;
      while (k < idle.length) {
        const n = rng.chance(0.3) ? Math.min(rng.int(1, 3), idle.length - k) : 0;
        if (n) this._gather(idle.slice(k, k + n), eye, r0, KEEP - 15);
        else this._place(idle[k], eye, r0, KEEP - 10);
        k += n || 1;
      }
      this.fresh = false;
    }
    for (const p of people) this._step(p, dt, me);
    this._spread(dt, me);
    this._draw(dt, eye);
  }

  _step(p, dt, me) {
    const { rng } = this;
    let want = 0;
    let face = null;
    let clip = p.idle;
    p.road = false;
    if (p.talking > 0) {
      p.talking -= dt;
      face = Math.atan2(me.x - p.x, me.z - p.z);
      clip = p.woman ? 'f_talk' : 'talk';
      if (Math.hypot(me.x - p.x, me.z - p.z) > 6) p.talking = 0;
    } else if (p.state === 'walk' || p.state === 'run' || p.state === 'cross') {
      const dx = p.tx - p.x;
      const dz = p.tz - p.z;
      if (Math.hypot(dx, dz) < 0.5) {
        if (p.state === 'cross') p.state = 'walk';
        if (p.state === 'run') this._aim(p, p.goal.next[p.turn]); else this._choose(p);
      }
      p.road = p.state === 'cross' && !this.plan.blockAt(p.x, p.z);
      face = Math.atan2(p.tx - p.x, p.tz - p.z);
      want = p.state === 'run' ? 2.9 : p.pace * (p.state === 'cross' ? 1.12 : 1);
    } else if (p.state === 'kerb') {
      const { to } = p.zebra;
      face = Math.atan2(to.x - p.x, to.z - p.z);
      p.wait += dt;
      if (this._mayCross(p.zebra)) { p.state = 'cross'; this._aim(p, to); p.turn = rng.int(0, 1); } else if (p.wait > 40) { p.state = 'walk'; this._aim(p, p.goal.next[p.turn]); }
    } else if (p.state === 'stand') {
      const { group } = p;
      if (group.list.length > 1) {
        if (group.list[0] === p) { group.left -= dt; if (group.left < 0) { group.left = rng.range(3, 8); group.speaker = rng.int(0, group.list.length - 1); } }
        clip = group.list[group.speaker] === p ? (p.woman ? 'f_talk' : 'talk') : 'listen';
      } else clip = 'look';
      p.stay -= dt;
      if (p.stay < 0) { p.state = 'walk'; p.turn = rng.int(0, 1); this._aim(p, p.goal); }
    } else if (p.state === 'hail') {
      clip = 'wave';
    } else if (p.state === 'gone') return;
    else if (p.state === 'flee') {
      p.fear -= dt;
      face = Math.atan2(p.x - p.fx, p.z - p.fz) + Math.sin(this.time * 0.7 + p.clothes * 50) * 0.35;
      want = 4.4;
      if (p.fear <= 0) {
        this._resume(p);
      }
    }
    // Out of the way of a car bearing down on them.
    if (!me.foot && me.v > 3) {
      const dx = p.x - me.x;
      const dz = p.z - me.z;
      const along = (dx * me.vx + dz * me.vz) / me.v;
      const side = (dx * me.vz - dz * me.vx) / me.v;
      if (along > -2 && along < me.v * 1.25 + 3 && Math.abs(side) < me.r + 1.5 && me.h < 3) {
        p.dodge = 0.5;
        p.dir = Math.atan2(me.vz * Math.sign(side || 1), -me.vx * Math.sign(side || 1));
        if (p.state !== 'flee') this.scare(me.x, me.z, 7);
      }
    }
    if (p.dodge > 0) {
      p.dodge -= dt;
      face = p.dir;
      want = 6.5;
      p.v = Math.max(p.v, 5);
    }
    if (face !== null) p.yaw += wrap(face - p.yaw) * Math.min(1, dt * (want > 4 ? 14 : 5));
    p.v += (want - p.v) * Math.min(1, dt * (want > 4 ? 9 : 4));
    if (p.v > 0.05) {
      p.x += Math.sin(p.yaw) * p.v * dt;
      p.z += Math.cos(p.yaw) * p.v * dt;
    }
    if (p.v > 0.25) clip = p.v > 2.1 ? 'run' : p.walk;
    if (clip !== p.clip) {
      p.was = p.body.row(p.clip, p.phase);
      p.mix = 1;
      p.clip = clip;
      p.phase = PACE[clip] ? p.phase % 1 : rng.range(0, 1);
    }
    const c = p.body.clips[clip];
    p.phase += PACE[clip] ? (p.v * dt) / (PACE[clip] * c.duration) : dt / c.duration;
    if (p.phase > 1) p.phase -= Math.floor(p.phase);
    p.mix = Math.max(0, p.mix - dt * 4);
    const floor = this.plan.floorAt(p.x, p.z);
    p.h += (floor - p.h) * Math.min(1, dt * 9);
  }

  /** Personal space, walls, and the player shouldering through. */
  _spread(dt, me) {
    const { people } = this;
    const grid = this._grid ??= new Map();
    grid.clear();
    const key = (x, z) => Math.floor(x / 2) * 4096 + Math.floor(z / 2);
    for (const p of people) { const k = key(p.x, p.z); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(p); }
    for (const p of people) {
      for (let i = -1; i <= 1; i++) {
        for (let j = -1; j <= 1; j++) {
          for (const o of grid.get(key(p.x + i * 2, p.z + j * 2)) ?? []) {
            if (o === p || (o.group && o.group === p.group)) continue;
            const dx = p.x - o.x;
            const dz = p.z - o.z;
            const d = Math.hypot(dx, dz);
            if (d > 0.75 || d < 1e-4) continue;
            const push = ((0.75 - d) / d) * Math.min(1, dt * 5);
            const give = p.state === 'stand' ? 0.1 : 1;
            // Step to the right of each other instead of stopping dead.
            p.x += (dx + dz * 0.6) * push * give;
            p.z += (dz - dx * 0.6) * push * give;
          }
        }
      }
      if (me.foot && Math.abs(me.h - p.h) < 1.6) {
        const dx = p.x - me.x;
        const dz = p.z - me.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.62 && d > 1e-4) { const k = Math.min(0.62 - d, dt * 4) / d; p.x += dx * k; p.z += dz * k; }
      }
      const out = this.city.pushOut(p.x, p.z, 0.32, 0.25);
      if (out) { p.x += out.x; p.z += out.z; }
    }
  }

  _draw(dt, eye) {
    const { camera } = this.game.engine;
    const inv = this.city.inverse;
    const ahead = camera.getWorldDirection(_v).transformDirection(inv);
    const near = this.mobile ? 7 : 11;
    for (const p of this.people) {
      const dx = p.x - eye.x;
      const dz = p.z - eye.z;
      const d = Math.hypot(dx, dz, eye.h - p.h - 1);
      if (d > KEEP + 20) continue;
      if (d > 14 && dx * ahead.x + dz * ahead.z < -0.1 * d) continue;
      this.city.frameAt(p.x, p.z, p.yaw, p.h, _m);
      if (p.size !== 1) _m.scale(_s.setScalar(p.size));
      p.body.put(d < near ? 0 : d < near * 3.4 ? 1 : 2, _m, p.body.row(p.clip, p.phase), p.was, p.mix * p.mix * (3 - 2 * p.mix), p.clothes);
    }
    for (const b of this.bodies) b.commit();
  }

  dispose() {
    this.disposed = true;
    for (const b of this.bodies) b.dispose();
    this.bodies = [];
    this.people = [];
  }
}

const _s = new THREE.Vector3();
void SIDEWALK;
