import * as THREE from 'three';
import { JOB_ROLES } from '../missions/TownJobs.js';
import { Rng } from '../core/math/rng.js';
import { castPerson, ROLES } from '../world/town/factions.js';
import { peopleClips, preload, spawnModel } from './LifeAssets.js';
import { PersonMotion } from './PersonMotion.js';
import { turnHead } from './turnHead.js';

/**
 * The residents of one town. Some keep a post (stalls, guard duty, repairs),
 * some stand chatting and take turns to speak, and the rest stroll between
 * the plaza, the doors and the landing pad. They notice the player: heads
 * turn, now and then someone waves, and anyone will stop for a talk.
 */

const SHOW_WITHIN = 260;
const ANIMATE_WITHIN = 110;
const WAKE_WITHIN = 420; // start loading models
const WALKERS = { desktop: 6, mobile: 3 };
const STROLL = 1.25; // m/s

const _v = new THREE.Vector3();
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export class Colonists {
  /**
   * @param {import('../core/Game.js').Game} game
   * @param {import('../world/town/Town.js').Town} town
   */
  constructor(game, town) {
    this.game = game;
    this.town = town;
    const rng = new Rng(`colonists:${town.site.name}`);
    this.people = town.posts.map((post) => ({
      ...castPerson(post.role, rng), post, x: post.x, z: post.z, yaw: post.yaw, homeYaw: post.yaw, pose: post.pose,
    }));
    const mobile = game.engine.isMobile;
    if (mobile) this.people = this.people.filter((p, i) => p.post.group || ROLES[p.role].shop || JOB_ROLES[p.role] || i % 2 === 0);
    for (let i = 0; i < (mobile ? WALKERS.mobile : WALKERS.desktop); i++) {
      // Everyone starts on a corner of their own.
      const at = (i * 5 + rng.int(0, 2)) % town.nodes.length;
      const n = town.nodes[at];
      this.people.push({
        ...castPerson(rng.pick(['settler', 'scout', 'engineer', 'medic', 'scientist', 'officer', 'guard']), rng),
        x: n.x, z: n.z, yaw: rng.range(0, 6), at, next: null, rest: rng.range(0, 4),
      });
    }
    for (const p of this.people) {
      p.speed = 0;
      p.look = 0;
      p.said = 0;
      p.stroll = STROLL * rng.range(0.88, 1.12);
      p.body = null;
      // Solid to walk into; `person` keeps the camera from shying away.
      p.solid = { local: new THREE.Vector3(), r: 0.24, height: 1.8, person: true, dead: true };
      town.colliders.push(p.solid);
    }
    /** Turns to speak, by conversation. */
    this.chats = new Map();
  }

  /**
   * @param {number} dt
   * @param {THREE.Vector3} viewer planet-local camera position
   * @param {THREE.Vector3|null} walker planet-local position of the player on foot
   */
  update(dt, viewer, walker) {
    const { town } = this;
    const away = viewer.distanceTo(town.origin);
    if (away > WAKE_WITHIN) {
      if (this._shown) for (const p of this.people) if (p.body) p.body.root.visible = false;
      this._shown = false;
      return;
    }
    this._shown = true;
    if (!peopleClips()) return;

    // Town-space position of the player.
    let px = Infinity;
    let pz = Infinity;
    if (walker) {
      _v.copy(walker).sub(town.origin);
      px = _v.dot(town.x);
      pz = _v.dot(town.z);
    }
    _v.copy(viewer).sub(town.origin);
    const vx = _v.dot(town.x);
    const vz = _v.dot(town.z);

    for (const group of new Set(this.people.map((p) => p.post?.group).filter(Boolean))) {
      let chat = this.chats.get(group);
      if (!chat) this.chats.set(group, chat = { speaker: 0, left: 6 });
      chat.left -= dt;
      if (chat.left <= 0) { chat.speaker++; chat.left = 6 + Math.random() * 9; }
    }

    for (const p of this.people) {
      const seen = Math.hypot(p.x - vx, p.z - vz);
      if (!p.body) {
        const body = seen < SHOW_WITHIN ? spawnModel(`people/${p.model}`) : null;
        if (!body) continue;
        p.body = body;
        p.motion = new PersonMotion(body, { female: p.female });
        body.root.scale.setScalar(0.96 + ((p.name.length * 7) % 9) / 100);
        town.group.add(body.root);
      }
      p.body.root.visible = seen < SHOW_WITHIN;
      p.solid.dead = false;
      town.point(p.x, p.z, p.solid.local);
      if (seen < ANIMATE_WITHIN) this._live(p, dt, px, pz);
    }
  }

  _live(p, dt, px, pz) {
    const near = Math.hypot(px - p.x, pz - p.z);
    const toPlayer = Math.atan2(px - p.x, pz - p.z);
    const met = near < 3.4 || p === this.speaking;
    let want = 0;
    let face = p.yaw;
    let pose = null;

    // Say hello the first time you come by.
    if (near > 30) p.greeted = false;
    if (near < 8 && !p.greeted) {
      p.greeted = true;
      if (Math.random() < 0.45 && p.pose !== 'work') p.waving = 2.7;
    }
    p.waving = Math.max(0, (p.waving ?? 0) - dt);

    if (p.post) {
      const { group } = p.post;
      pose = p.pose;
      if (group) {
        const circle = this.people.filter((q) => q.post?.group === group);
        const mine = circle[this.chats.get(group).speaker % circle.length] === p;
        pose = mine ? (p.female ? 'f_talk' : p.post.x > 0 ? 'talk' : 'talk2') : 'listen';
      } else if (pose === 'stand' && p.female) {
        pose = null;
      }
      face = met && pose !== 'work' && !group ? toPlayer : p.homeYaw;
      if (p === this.speaking) { face = toPlayer; pose = p.female ? 'f_talk' : 'talk'; }
    } else if (met) {
      face = toPlayer;
      pose = p === this.speaking ? (p.female ? 'f_talk' : 'talk') : null;
    } else {
      // Stroll to the next corner, sometimes stopping to look around.
      if (p.rest > 0) {
        p.rest -= dt;
        pose = p.looks ? 'look' : null;
      } else {
        if (p.next === null) {
          const links = this.town.links[p.at];
          const taken = (n) => this.people.some((q) => q !== p && !q.post && (q.at === n || q.next === n));
          const options = links.filter((n) => !taken(n) && (n !== p.from || links.length === 1));
          if (!options.length) {
            p.rest = 1 + Math.random() * 2;
            p.from = null;
            return this._pose(p, dt, 0, face, null, near, toPlayer);
          }
          p.next = options[Math.floor(Math.random() * options.length)];
        }
        const goal = this.town.nodes[p.next];
        // Keep to the right so people pass each other.
        const dx = goal.x - p.x;
        const dz = goal.z - p.z;
        const left = Math.hypot(dx, dz);
        if (left < 0.9) {
          p.from = p.at;
          p.at = p.next;
          p.next = null;
          if (Math.random() < (this.town.links[p.at].length === 1 ? 0.9 : 0.15)) {
            p.rest = 3 + Math.random() * 8;
            p.looks = Math.random() < 0.6;
          }
        } else {
          face = Math.atan2(dx, dz) - Math.min(0.5, 0.45 / left) * (left > 2 ? 1 : 0);
          want = p.stroll;
          for (const q of this.people) {
            if (q === p) continue;
            const qx = q.x - p.x;
            const qz = q.z - p.z;
            const d = Math.hypot(qx, qz);
            if (d < 1.5 && d > 1e-3) {
              const side = wrap(Math.atan2(qx, qz) - face);
              if (Math.abs(side) < 1.2) { face += (side > 0 ? -1 : 1) * 0.7; want *= d < 0.7 ? 0.3 : 0.8; }
              if (d < 0.75) { p.x -= (qx / d) * (0.75 - d) * 3 * dt; p.z -= (qz / d) * (0.75 - d) * 3 * dt; }
            }
          }
        }
      }
    }
    if (p.waving > 0) { pose = 'wave'; want = 0; face = toPlayer; }
    this._pose(p, dt, want, face, pose, near, toPlayer);
  }

  _pose(p, dt, want, face, pose, near, toPlayer) {
    p.speed += (want - p.speed) * (1 - Math.exp(-dt * 5));
    const turn = wrap(face - p.yaw);
    p.yaw += THREE.MathUtils.clamp(turn * (1 - Math.exp(-dt * 5)), -2.6 * dt, 2.6 * dt);
    p.x += Math.sin(p.yaw) * p.speed * dt;
    p.z += Math.cos(p.yaw) * p.speed * dt;

    p.motion.pose(p.speed > 0.25 ? null : pose);
    p.motion.update(dt, p.speed);
    const { root } = p.body;
    root.position.set(p.x, this.town.drop(p.x, p.z) + 0.03, p.z);
    root.rotation.y = p.yaw;

    let look = near < 9 ? wrap(toPlayer - p.yaw) : 0;
    if (Math.abs(look) > 1.9 || p.pose === 'work') look = 0;
    p.look += (THREE.MathUtils.clamp(look, -1.1, 1.1) - p.look) * (1 - Math.exp(-dt * 4));
    if (Math.abs(p.look) > 0.01) turnHead(p.body, this.town.up, p.look);
  }

  /** The person within `reach` metres who is most nearly in front. */
  nearest(walkerLocal, reach) {
    if (!this._shown) return null;
    _v.copy(walkerLocal).sub(this.town.origin);
    const x = _v.dot(this.town.x);
    const z = _v.dot(this.town.z);
    let best = null;
    let closest = reach;
    for (const p of this.people) {
      if (!p.body) continue;
      // Stallholders are spoken to across the counter.
      const d = Math.hypot(p.x - x, p.z - z) - (ROLES[p.role].shop && p.post ? 1.8 : 0);
      if (d < closest) { closest = d; best = p; }
    }
    return best;
  }

  /** What `p` says next. */
  lineFrom(p) {
    const own = ROLES[p.role].lines;
    const town = this.town.site.faction.lines;
    const n = p.said++;
    // Alternate between their job and their town, starting somewhere personal.
    const offset = p.name.length;
    return n % 2 === 0 || ROLES[p.role].shop ? own[(offset + (n >> 1)) % own.length] : town[(offset + (n >> 1)) % town.length];
  }

  preload() {
    preload('people/clips', ...new Set(this.people.map((p) => `people/${p.model}`)));
  }

  dispose() {
    for (const p of this.people) {
      p.motion?.dispose();
      p.body?.root.removeFromParent();
      p.body?.root.traverse((n) => n.skeleton?.dispose());
      p.body = null;
    }
  }
}
