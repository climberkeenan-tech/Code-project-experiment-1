import * as THREE from 'three';
import { PLAYER_SHIP_BY_ID } from '../ship/ShipFactory.js';

/**
 * Reserves: a fight grows before it ends. Each hostile the player destroys
 * calls in up to two more from that group's reserves, which are as many ships
 * as the group had. When the last of them is gone the area is secured and
 * pays a bonus, so standing your ground is a choice with a prize at the end;
 * running is the other one (the hyperdrive calls everything off).
 *
 * Exceptions:
 *  - the apex hunter, the Leviathan's garrison and mission targets have no
 *    reserves of this kind
 *  - a ceiling on live hostiles keeps the swarm fightable, and the frame rate
 *  - capital kills call in smaller escorts, not more capitals
 */

const REINFORCE_CAP = 16; // live-hostile ceiling during an escalation
const DELAY_MIN = 3.5;
const DELAY_MAX = 8;
const SPAWN_MIN = 950;
const SPAWN_MAX = 1500;

/** What answers a kill; anything unlisted sends two of itself. */
const REPLACEMENT = { redcarrier: 'warship', destroyer: 'heavy' };

export class Reinforcements {
  /** @param {import('../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;
    /** @type {Array<{type: string, timer: number}>} */
    this.queue = [];
    /** @type {{reserves: number, kills: number, worth: number}|null} */
    this.fight = null;
    this._check = 0;
    this._dir = new THREE.Vector3();

    game.events.on('enemy:killed', (ship) => {
      if (!ship?.stats || ship.stats.apex) return;
      // Leviathan garrison kills don't escalate — the fortress itself is
      // already streaming endless replacements out of its hangars.
      if (ship.hubGuard) return;
      // Mission kills don't call for revenge — the contract is the fight.
      if (game.missions?.active || ship.jobTarget) return;
      this.fight ??= { reserves: Math.min(8, this._hostiles() + 1), kills: 0, worth: 0 };
      const { fight } = this;
      fight.kills++;
      fight.worth += ship.stats.credits ?? 0;
      const type = REPLACEMENT[ship.type] ?? ship.type;
      const count = Math.min(2, fight.reserves);
      fight.reserves -= count;
      const firstWave = this.queue.length === 0;
      for (let i = 0; i < count; i++) {
        this.queue.push({ type, timer: DELAY_MIN + Math.random() * (DELAY_MAX - DELAY_MIN) });
      }
      if (count && firstWave) {
        game.events.emit('combat:contact', { count, label: 'reinforcements — warp out to escape' });
      }
      if (!count && fight.reserves === 0 && this._hostiles() === 0 && !this.queue.length) this._secured();
    });
  }

  /** Hostiles that belong to this fight and are still near it. */
  _hostiles() {
    const { player, enemies } = this.game;
    return enemies.enemies.filter((e) => e.alive && e.squad && !e.hubGuard && e.position.distanceTo(player.position) < 7000).length;
  }

  _secured() {
    const { kills, worth } = this.fight;
    this.fight = null;
    if (kills < 2) return;
    const bonus = Math.round(worth * 0.5 / 5) * 5;
    this.game.player.credits += bonus;
    this.game.events.emit('combat:secured', { kills, credits: bonus });
  }

  update(dt) {
    if (this.queue.length === 0 && !this.fight) return;
    const game = this.game;
    const player = game.player;

    // The escape hatch: hitting the hyperdrive (or dying) calls off the hunt.
    if (!player || !player.alive || game.warp?.engaged) {
      this.queue.length = 0;
      this.fight = null;
      return;
    }

    // Survivors can also run off or be shot down by allies.
    this._check -= dt;
    if (this.fight && this._check <= 0) {
      this._check = 1;
      if (!this.queue.length && this._hostiles() === 0) this._secured();
    }

    for (let i = this.queue.length - 1; i >= 0; i--) {
      const r = this.queue[i];
      r.timer -= dt;
      if (r.timer > 0) continue;
      this.queue.splice(i, 1);
      const live = game.enemies.enemies.filter((e) => !e.stats?.apex).length;
      if (live >= REINFORCE_CAP) continue; // swarm is already at ceiling
      this._spawn(r.type);
    }
  }

  _spawn(type) {
    const game = this.game;
    const player = game.player;
    const a = Math.random() * Math.PI * 2;
    this._dir.set(Math.cos(a), (Math.random() - 0.5) * 0.5, Math.sin(a)).normalize();
    const pos = player.position.clone()
      .addScaledVector(this._dir, SPAWN_MIN + Math.random() * (SPAWN_MAX - SPAWN_MIN));

    const enemy = game.enemies.spawn(type, pos, player.position.clone(), 3000);

    // Same veteran scaling the director applies to regular squads.
    const level = PLAYER_SHIP_BY_ID[player.ships?.active]?.level ?? 10;
    enemy.damageScale = 1 + Math.max(0, level - 10) / 150;
    const toughness = 1 + Math.max(0, level - 10) / 120;
    enemy.hullMax = Math.round(enemy.hullMax * toughness);
    enemy.hull = enemy.hullMax;
    enemy.shieldMax = Math.round(enemy.shieldMax * toughness);
    enemy.shield = enemy.shieldMax;
  }
}
