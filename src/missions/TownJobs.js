import * as THREE from 'three';
import { RARITY_BY_ID } from '../economy/Rarity.js';

/**
 * Work from the people in the towns. Four of them have something to ask, by
 * trade: the flight controller sends parcels to other towns, the warden wants
 * raiders out of orbit, the engineer needs ore, and the xenobiologist counts
 * animals. First word: the offer. Second word: it's yours. One job at a time.
 *
 * Talking goes through Settlements; the current goal shows on the HUD
 * (`job:goal`), and the job is part of the save.
 */

const CARGO = ['water filters', 'seed stock', 'medicine', 'relay parts', 'letters from home', 'beehives'];
const RAIDERS = [
  [20, ['scout', 'scout']],
  [40, ['fighter', 'scout', 'scout']],
  [70, ['fighter', 'fighter', 'scout', 'scout']],
  [999, ['heavy', 'fighter', 'fighter', 'scout']],
];
const PARTS = [['green', 6], ['gray', 16], ['blue', 4]];
const ANIMALS = 6;
const NEAR_ANIMAL = 18;
const COOL_OFF = 90; // seconds before the same person has new work

/** Who gives which kind of job. */
export const JOB_ROLES = { officer: 'courier', guard: 'raiders', engineer: 'parts', scientist: 'survey' };

/** At a post of their own, not strolling about or deep in conversation. */
const atWork = (person) => person.post && !person.post.group;
const round10 = (x) => Math.round(x / 10) * 10;
const _v = new THREE.Vector3();
const _f = new THREE.Vector3();

export class TownJobs {
  /** @param {import('../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;
    game.jobs = this;
    /** @type {null|object} plain data, so it can be saved as it is */
    this.job = null;
    /** Jobs ever finished; varies what is asked next. */
    this.count = 0;
    this._offer = null;
    this._rest = {};
    this._wanted = null; // live raider ships
    this._tick = 0;
    this._said = null;
    game.events.on('dialogue:end', () => { this._offer = null; });
    game.events.on('enemy:killed', (ship) => {
      if (!this._wanted?.delete(ship)) return;
      this.job.have++;
      if (!this._wanted.size) this._finish('guard', 'That was the last of them. The money’s in your account.');
    });
  }

  get _sites() { return this.game.settlements.sites; }

  _site(name) { return this._sites.find((s) => s.name === name); }

  _write(role, site) {
    const level = this.game.progression?.level ?? 1;
    const scale = 1 + Math.min(level, 60) * 0.04;
    const n = this.count + role.length;
    const job = { kind: JOB_ROLES[role], role, from: site.name, have: 0, need: 1 };
    if (job.kind === 'courier') {
      const others = this._sites.filter((s) => s !== site);
      if (!others.length) return null;
      const to = others[n % others.length];
      const far = to.planet.group.position.distanceTo(site.planet.group.position);
      Object.assign(job, { to: to.name, cargo: CARGO[n % CARGO.length], reward: round10((80 + far / 2500) * scale) });
      job.offer = `${to.name} is waiting for a crate of ${job.cargo}. It’s on ${to.planet.descriptor.name}. Fly it over and there’s ${job.reward} credits in it.`;
      job.yes = `It’s in your hold. I’ve set your hyperdrive for ${to.planet.descriptor.name}. Ask for the flight controller.`;
    } else if (job.kind === 'raiders') {
      const ships = RAIDERS.find(([top]) => level < top)[1];
      Object.assign(job, { ships, need: ships.length, reward: round10((40 + ships.length * 35) * scale) });
      job.offer = `${ships.length} raiders are sitting in orbit, waiting for our supply ship. Clear them out and the town will pay you ${job.reward}.`;
      job.yes = 'They’ll show themselves once you’re out of the air. Good hunting.';
    } else if (job.kind === 'parts') {
      const [ore, need] = PARTS[n % PARTS.length];
      const { name, value } = RARITY_BY_ID[ore];
      Object.assign(job, { ore, need, reward: round10(Math.max(50, value * need * 3) * scale) });
      job.offer = `The generator eats ${name}, and we’re out. Bring me ${need} pieces and I’ll pay ${job.reward}. The Exchange won’t come close.`;
      job.yes = 'You’ll find it in the rocks with glowing veins, outside the lamps. I’ll be here.';
    } else {
      Object.assign(job, { need: ANIMALS, reward: round10(60 * scale) });
      job.offer = `I’m counting the wild herds. Get close to ${ANIMALS} animals without starting a stampede, and your notes are worth ${job.reward} to me.`;
      job.yes = 'Walk, don’t run. If they bolt, wait for them to settle.';
    }
    return job;
  }

  /** Is this someone with work to give, who would speak of it now? */
  _hiring(person, site) {
    if (this.job || !atWork(person) || !JOB_ROLES[person.role]) return false;
    return (this._rest[`${site.name}:${person.role}`] ?? 0) < this.game.engine.elapsed;
  }

  /** The player has what this person is waiting for. */
  _handover(person, site) {
    const { job } = this;
    if (!job || !atWork(person) || job.role !== person.role) return false;
    if (job.kind === 'courier') return job.to === site.name;
    return job.kind === 'parts' && job.from === site.name && (this.game.player.inventory[job.ore] ?? 0) >= job.need;
  }

  /** What E would do with this person, if it has to do with work. */
  promptFor(person, site, talking) {
    if (this._handover(person, site)) return this.job.kind === 'courier' ? 'Press E — Hand over the parcel' : 'Press E — Hand over the ore';
    return talking && this._offer?.person === person ? `Press E — Take the job (${this._offer.job.reward} cr)` : null;
  }

  /** What they say about work, or null for small talk. */
  talk(person, site) {
    const { game } = this;
    if (this._handover(person, site)) {
      const { job } = this;
      if (job.kind === 'parts') {
        game.player.inventory[job.ore] -= job.need;
        this._finish(null);
        return `That’s the stuff. ${job.reward} credits, as promised. The lights stay on tonight.`;
      }
      this._finish(null);
      return `You’re the one with the ${job.cargo}? We’ve been watching the sky for you. Here’s your ${job.reward}.`;
    }
    if (this._offer?.person === person) {
      const { job } = this._offer;
      this._offer = null;
      this.job = job;
      if (job.kind === 'courier') game.warp?.aim(this._site(job.to).planet);
      game.audio?.playTone?.({ type: 'sine', freq: 520, freqEnd: 780, duration: 0.2, gain: 0.14 });
      game.events.emit('job:changed');
      return job.yes;
    }
    if (this._hiring(person, site)) {
      const job = this._write(person.role, site);
      if (!job) return null;
      this._offer = { person, job };
      return job.offer;
    }
    return null;
  }

  /** People worth walking up to: `{person, label}` in the town you're in. */
  *markers() {
    const site = this.game.settlements?.near;
    for (const person of site?.people?.people ?? []) {
      if (this._handover(person, site)) yield { person, label: 'Deliver here' };
      else if (this._hiring(person, site)) yield { person, label: 'Job' };
    }
  }

  _finish(role, radio) {
    const { game, job } = this;
    this.job = null;
    this._wanted = null;
    this.count++;
    this._rest[`${job.from}:${job.role}`] = game.engine.elapsed + COOL_OFF;
    game.player.credits += job.reward;
    game.events.emit('job:completed', { reward: job.reward });
    game.events.emit('job:changed');
    game.events.emit('job:goal', { title: this._title(job), hint: `Done · +${job.reward} cr`, done: true });
    if (radio) game.events.emit('comms:line', { name: role === 'guard' ? 'Warden' : 'Xenobiologist', text: radio, hostile: false, delay: 0.8 });
    game.audio?.playTone?.({ type: 'triangle', freq: 660, freqEnd: 1180, duration: 0.4, gain: 0.2 });
    this._tick = 2.4;
  }

  _title(job) {
    switch (job.kind) {
      case 'courier': return `Take the ${job.cargo} to ${job.to}`;
      case 'raiders': return `Clear the raiders over ${job.from} ${job.have}/${job.need}`;
      case 'parts': return `Bring ${RARITY_BY_ID[job.ore].name} to ${job.from} ${Math.min(job.have, job.need)}/${job.need}`;
      default: return `Get close to wild animals ${job.have}/${job.need}`;
    }
  }

  _hint(job) {
    const { game } = this;
    const here = game.universe.playerContext.planet;
    const site = this._site(job.to ?? job.from);
    const touch = game.input.touchActive;
    if (job.kind === 'courier') {
      if (here !== site.planet) return `On ${site.planet.descriptor.name}. ${touch ? 'Tap WARP' : 'Press J'} in space`;
      return 'Ask for the flight controller';
    }
    if (job.kind === 'raiders') return this._wanted ? 'Bring them down' : `Fly up out of the air over ${site.planet.descriptor.name}`;
    if (job.kind === 'parts') return job.have >= job.need ? 'Take it to the engineer' : 'Mine rocks with glowing veins';
    return 'Walk up slowly. Running scares them';
  }

  update(dt) {
    this._tick -= dt;
    if (this._tick > 0) return;
    this._tick = 0.4;
    const { game, job } = this;
    if (!job) {
      if (this._said) { this._said = null; game.events.emit('job:goal', null); }
      return;
    }
    if (job.kind === 'parts') job.have = game.player.inventory[job.ore] ?? 0;
    else if (job.kind === 'survey') this._watchAnimals();
    else if (job.kind === 'raiders') this._watchRaiders();
    if (!this.job) return;
    this._said = { title: this._title(job), hint: this._hint(job), done: false };
    game.events.emit('job:goal', this._said);
  }

  _watchAnimals() {
    const { game, job } = this;
    if (game.mode !== 'onfoot') return;
    _v.copy(game.onfoot.avatar.position).sub(game.onfoot.planet.group.position);
    for (const herd of game.onfoot.scatter?.wildlife?.herds ?? []) {
      if (herd.calm > 0) continue;
      // Shy kinds are counted from just outside the distance that scares them.
      const reach = Math.max(NEAR_ANIMAL, herd.spec.shy * 0.85 + 4);
      for (const a of herd.members) {
        if (a.counted || job.have >= job.need || a.local.distanceTo(_v) > reach) continue;
        a.counted = true;
        job.have++;
        game.audio?.playTone?.({ type: 'sine', freq: 880, freqEnd: 1100, duration: 0.12, gain: 0.1 });
      }
    }
    if (job.have >= job.need) this._finish('scientist', 'Your notes just came through. These are wonderful. You’ve been paid.');
  }

  _watchRaiders() {
    const { game, job } = this;
    const ctx = game.universe.playerContext;
    const site = this._site(job.from);
    if (this._wanted) {
      // They lost you, or you left: they'll be back where they were.
      for (const ship of this._wanted) {
        if (game.enemies.enemies.includes(ship)) continue;
        this._wanted.delete(ship);
        if (!ship.alive) job.have++; // an ally got it
      }
      if (this._wanted.size) return;
      this._wanted = null;
      if (job.have >= job.need) this._finish('guard', 'That was the last of them. The money’s in your account.');
      return;
    }
    if (game.mode !== 'flight' || !game.player.alive || game.warp?.engaged || ctx.planet !== site.planet || ctx.inAtmosphere) return;
    game.player.getForward(_f);
    const at = _v.copy(game.player.position).addScaledVector(_f, 1900).clone();
    const out = at.clone().sub(site.planet.group.position);
    const least = site.planet.influenceRadius + 400;
    if (out.length() < least) at.copy(site.planet.group.position).addScaledVector(out.normalize(), least);
    const squad = game.enemies.spawnSquad(at, job.ships.slice(job.have), 240, 600);
    for (const ship of squad) ship.jobTarget = true;
    this._wanted = new Set(squad);
    game.events.emit('comms:line', { name: 'Warden', text: 'There they are. All yours.', hostile: false });
  }

  serialize() { return { job: this.job, count: this.count }; }

  restore(data) {
    if (!data || typeof data !== 'object') return;
    this.count = Number(data.count) || 0;
    const { job } = data;
    const known = job && Object.values(JOB_ROLES).includes(job.kind) && this._site(job.from)
      && (!job.to || this._site(job.to)) && (!job.ore || RARITY_BY_ID[job.ore]);
    if (known) this.job = job;
  }
}
