import * as THREE from 'three';
import { ShipBase } from '../ship/ShipBase.js';
import { createEnemyShip } from '../ship/ShipFactory.js';
import { EngineGlow } from '../fx/EngineGlow.js';
import { ShieldEffect } from '../fx/ShieldEffect.js';
import { Rng } from '../core/math/rng.js';
import { damp, clamp, lerp } from '../core/math/noise.js';

/**
 * Enemy ship classes. Stats shape behavior as much as durability: scouts
 * detect far, turn hard and dodge constantly but melt under fire; the Planet
 * Destroyer is a slow, near-unkillable boss you avoid until much later.
 *
 * Balance philosophy (from the design bible / playtest): enemies move slower
 * than the player's cruise so they never feel unfair to catch, are large
 * enough to hit, and actually land shots (per-class `accuracy`), scaling in
 * threat by `level`. `credits` is the kill reward; `weapon` selects laser vs
 * homing missile; `displayName` shows in target boxes.
 */
export const ENEMY_TYPES = {
  scout: {
    displayName: 'Scout', level: 10, credits: 20, weapon: 'bolt', accuracy: 0.6,
    hull: 28, shield: 12, accel: 90, maxSpeed: 150, turnRate: 1.9,
    fireRange: 300, fireInterval: 1.2, damage: 9, detectRange: 1200,
    evadeSkill: 0.4, attackRunTime: 4, resources: 2,
  },
  fighter: {
    displayName: 'Fighter', level: 20, credits: 50, weapon: 'bolt', accuracy: 0.7,
    hull: 50, shield: 25, accel: 80, maxSpeed: 140, turnRate: 1.4,
    fireRange: 360, fireInterval: 0.9, damage: 15, detectRange: 950,
    evadeSkill: 0.28, attackRunTime: 6, resources: 4,
  },
  heavy: {
    displayName: 'Heavy Assault', level: 40, credits: 160, weapon: 'bolt', accuracy: 0.8,
    hull: 150, shield: 70, accel: 60, maxSpeed: 105, turnRate: 0.8,
    fireRange: 460, fireInterval: 1.6, damage: 28, detectRange: 850,
    evadeSkill: 0.12, attackRunTime: 9, resources: 10,
  },
  cruiser: {
    displayName: 'Missile Cruiser', level: 60, credits: 420, weapon: 'missile', accuracy: 0.85,
    hull: 240, shield: 130, accel: 45, maxSpeed: 90, turnRate: 0.6,
    fireRange: 1100, fireInterval: 3.2, damage: 48, detectRange: 1400,
    evadeSkill: 0.08, attackRunTime: 14, resources: 16,
    kiteRange: 620, // prefers to hold this distance and lob missiles
  },
  destroyer: {
    displayName: 'Planet Destroyer', level: 100, credits: 10000, weapon: 'missile', accuracy: 0.9,
    hull: 2200, shield: 1000, accel: 22, maxSpeed: 55, turnRate: 0.22,
    fireRange: 1500, fireInterval: 2.4, damage: 70, detectRange: 2400,
    evadeSkill: 0.02, attackRunTime: 40, resources: 60,
    kiteRange: 900,
  },
  // --- Red-faction capitals (fleet-combat expansion) ---
  // `turret: true` = multi-directional fire: no nose alignment needed, so
  // these slow hulls stay dangerous from any angle.
  warship: {
    displayName: 'Battlecruiser', level: 75, credits: 1500, weapon: 'bolt', accuracy: 0.8,
    turret: true,
    hull: 900, shield: 400, accel: 30, maxSpeed: 70, turnRate: 0.3,
    fireRange: 700, fireInterval: 0.55, damage: 18, detectRange: 1600,
    evadeSkill: 0.02, attackRunTime: 30, resources: 30,
    kiteRange: 420,
  },
  // THE APEX: a roaming hunter dreadnought — the highest-level threat. It
  // always knows where you are and closes in slowly, forever. It shows on
  // the radar like a planet (a nav arc, not an arrow) and only earns threat
  // arrows once it's near enough to actually hit you. Avoid it — or bring a
  // fleet and end it for the biggest bounty in the game.
  apex: {
    displayName: 'Ravager Dreadnought', level: 120, credits: 25000, weapon: 'missile',
    accuracy: 0.92, turret: true, deploys: 'fighter', apex: true,
    hull: 6000, shield: 2500, accel: 20, maxSpeed: 58, turnRate: 0.2,
    fireRange: 1600, fireInterval: 2.0, damage: 85, detectRange: 1e9,
    evadeSkill: 0, attackRunTime: 9999, resources: 120,
    kiteRange: 900,
  },
  // Deploys escort fighters while it fights — kill the carrier to stop the flow.
  redcarrier: {
    displayName: 'Dreadcarrier', level: 90, credits: 4000, weapon: 'missile', accuracy: 0.85,
    turret: true, deploys: 'fighter',
    hull: 1500, shield: 700, accel: 24, maxSpeed: 60, turnRate: 0.24,
    fireRange: 1300, fireInterval: 3.5, damage: 55, detectRange: 2000,
    evadeSkill: 0.01, attackRunTime: 40, resources: 45,
    kiteRange: 800,
  },
};

// Playtest: "the game is really easy — make the enemy ships more dangerous,
// raise their power by 25%." A flat buff to every hostile's hull, shield,
// and gun, applied once at load so every spawn path gets it.
// Second pass ("the enemy ships are still not aggressive"): sharper aim,
// faster trigger fingers, and they pick fights from noticeably farther out.
for (const stats of Object.values(ENEMY_TYPES)) {
  stats.hull = Math.round(stats.hull * 1.25);
  stats.shield = Math.round(stats.shield * 1.25);
  stats.damage = Math.round(stats.damage * 1.25);
  stats.accuracy = Math.min(0.97, (stats.accuracy ?? 0.7) + 0.08);
  stats.fireInterval *= 0.9;
  stats.detectRange = Math.round(stats.detectRange * 1.3);
}

/** What a pilot is doing. */
const State = {
  PATROL: 'patrol', // flying formation between waypoints
  CHASE: 'chase', // closing in
  ATTACK: 'attack', // a gun run, or circling and shelling for big ships
  EXTEND: 'extend', // past the target and away, to turn back with room
  FLANK: 'flank', // waiting for a turn, working round behind the target
  EVADE: 'evade', // someone is shooting at me
  RETREAT: 'retreat', // badly hurt
};

const BOLT_SPEED = 480; // as in WeaponSystem
/** How far each class flies past before turning back. */
const EXTEND_TO = { scout: 340, fighter: 460, heavy: 620 };

let nextEnemyId = 1;

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _n = new THREE.Vector3();

/**
 * A hostile ship and the pilot inside it.
 *
 * Movement uses the same "smoothed angular rates + forward thrust" model as
 * the player, so enemies obey identical flight feel and can never cheat
 * physics. A pilot turns a wanted direction into pitch and yaw.
 *
 * Small craft fight in passes: close in leading the target, fire bursts,
 * break off before colliding, extend, turn back. Only a few may attack the
 * player at once (EnemyManager.mayAttack); the others work their way round
 * behind. Someone with the player on their tail breaks, corkscrews, brakes,
 * hides behind a rock or drags the player past a wingman. Capital ships
 * circle at their preferred range and fire from any angle.
 */
export class EnemyShip extends ShipBase {
  /**
   * @param {import('../core/Game.js').Game} game
   * @param {keyof typeof ENEMY_TYPES} type
   * @param {THREE.Vector3} homeCenter patrol anchor (render space)
   * @param {number} patrolRadius
   */
  constructor(game, type, homeCenter, patrolRadius = 600) {
    super(createEnemyShip(type));
    this.game = game;
    this.type = type;
    this.stats = ENEMY_TYPES[type];
    this.id = nextEnemyId++;
    this.big = !!(this.stats.turret || this.stats.kiteRange);

    this.hullMax = this.hull = this.stats.hull;
    this.shieldMax = this.shield = this.stats.shield;
    this.shieldRegenRate = 6;
    this.shieldRegenDelay = 5;

    this.state = State.PATROL;
    this.homeCenter = homeCenter.clone();
    this.patrolRadius = patrolRadius;
    this.rng = new Rng(`enemy:${this.id}:${Math.random()}`);

    /** @type {import('./Squad.js').Squad|null} set by the manager */
    this.squad = null;
    /** Holds one of the turns to attack the player. */
    this.cleared = false;
    this.slot = 0;
    this.callsign = 'Raider';

    // Patrol waypoint (regenerated on arrival).
    this.waypoint = new THREE.Vector3();
    this._pickPatrolWaypoint();

    // Combat timers.
    this.fireCooldown = this.rng.range(0, this.stats.fireInterval);
    this.stateTime = 0;
    this._lostSightTime = 0;
    this._runTime = 0;
    this._burst = 0;
    this._think = this.rng.range(0, 0.25);
    /** No new dodge before this runs out: everyone can be hit sometimes. */
    this._dodgeRest = 0;
    this._dodge = 'break';
    this._dodgeTime = 0;
    this._dodgeDir = new THREE.Vector3();
    this._shelter = null;
    this._extendTo = 400;
    this._patched = false;
    /** Burner: above 1 flies faster than the class's fighting speed. */
    this._burn = 1;
    this._agility = 1;
    /** Side this ship circles to, and the axis big ships orbit about. */
    this._hand = this.id % 2 ? 1 : -1;
    this._orbitAxis = new THREE.Vector3(this.rng.range(-0.5, 0.5), this._hand, this.rng.range(-0.5, 0.5)).normalize();

    /** Weapon system reads this to spawn bolts. */
    this.triggerHeld = false;

    /**
     * Who this ship is hunting: the player, a deployed escort, or an allied
     * traffic ship (playtest: "have them be killing some blue ships and even
     * my ships"). A third of every class prefers the blue ships; re-picked
     * every second or two so locks stay sticky but never stale.
     */
    this.victim = null;
    this._victimTimer = this.rng.range(0, 1.2);

    /** Encounter-director region this ship belongs to (null = scripted). */
    this.region = null;

    this.glow = new EngineGlow(this.visual, this.engines, this.glowColor, this.engineScale);
    this.shieldFx = new ShieldEffect(
      this.object3D, this.radius * 1.35, new THREE.Color(1.6, 0.8, 0.4),
    );
    this._throttle = 0;

    // Scratch vectors (per-instance so ships can't corrupt each other).
    this._toTarget = new THREE.Vector3();
    this._desired = new THREE.Vector3();
    this._local = new THREE.Vector3();
    this._quatInv = new THREE.Quaternion();
    this._avoid = new THREE.Vector3();
    this._fwd = new THREE.Vector3();
  }

  /**
   * Swap the procedural stand-in hull for the real red-tinted model once it
   * finishes streaming in (slow connections spawn enemies before the FBX
   * downloads land). No-op when the ship already wears its model.
   */
  refreshVisual() {
    if (this.rigModeled || !this.alive) return;
    const rig = createEnemyShip(this.type);
    if (rig.modeled === false) return; // model still not ready
    this.object3D.remove(this.visual);
    this.shieldFx.dispose();
    this.visual = rig.group;
    this.object3D.add(this.visual);
    this.radius = rig.radius;
    this.engines = rig.engines;
    this.hardpoints = rig.hardpoints;
    this.glowColor = rig.glowColor;
    this.engineScale = rig.engineScale ?? 1;
    this.rigModeled = true;
    this.glow = new EngineGlow(this.visual, this.engines, this.glowColor, this.engineScale);
    this.shieldFx = new ShieldEffect(
      this.object3D, this.radius * 1.35, new THREE.Color(1.6, 0.8, 0.4),
    );
  }

  _pickPatrolWaypoint() {
    const [x, y, z] = this.rng.unitVector();
    this.waypoint.copy(this.homeCenter).add(
      new THREE.Vector3(x, y, z).multiplyScalar(this.rng.range(0.3, 1) * this.patrolRadius),
    );
  }

  /** In the fight and not busy saving their own skin. */
  get canHelp() {
    return !this.big && (this.state === State.FLANK || this.state === State.CHASE || this.state === State.EXTEND);
  }

  /** Called by combat when this ship takes a hit. */
  notifyHit() {
    if (!this.alive) return;
    // Getting shot mid-patrol brings the whole squad.
    if (this.state === State.PATROL) this._raiseAlarm();
    else if (this.rng.chance(this.stats.evadeSkill * 1.3)) this._startDodge();
  }

  /** Called by combat when player fire passes close by. */
  notifyNearMiss() {
    if (!this.alive || this.state === State.PATROL) return;
    if (this.rng.chance(this.stats.evadeSkill * 0.8)) this._startDodge();
  }

  /** Run for it (the leader is dead, or the hull is nearly gone). */
  flee() {
    if (this.fearless || this.stats.apex) return;
    this._setState(State.RETREAT);
  }

  /** A wingman asked for help: drop everything and go for their attacker. */
  assist() {
    this._setState(State.CHASE);
    this._eager = 5;
  }

  /** Time until the next shot: two quick ones, then a breath. */
  nextShotDelay() {
    const { fireInterval, weapon } = this.stats;
    const spread = 0.85 + Math.random() * 0.3;
    if (this.big || weapon === 'missile') return fireInterval * spread;
    this._burst ^= 1;
    return this._burst ? 0.17 : (fireInterval * 2.5 - 0.17) * spread;
  }

  /**
   * Choose who to hunt. The player is the default prey, but allied ships
   * are fair game: each candidate is scored by distance with a per-ship
   * bias — ally-hunters (every third ship) see blue ships as "closer",
   * everyone else needs an ally to be genuinely nearer to switch. The apex
   * only ever hunts the player.
   */
  _pickVictim(dt, playerAlive) {
    const game = this.game;
    const player = game.player;
    if (this.stats.apex) {
      this.victim = playerAlive ? player : null;
      return this.victim;
    }
    this._victimTimer -= dt;
    const current = this.victim;
    const currentValid = current
      && (current === player ? playerAlive : current.alive);
    if (currentValid && this._victimTimer > 0) return current;
    if (!currentValid) this.victim = null;
    this._victimTimer = 1.2 + this.rng.range(0, 0.8);

    // Playtest round 2: "they need to kill more blue guys" — HALF of every
    // class hunts allied ships by preference now, and even player-hunters
    // switch to a blue ship that's meaningfully closer.
    const allyBias = this.id % 2 === 0 ? 0.45 : 1.25;
    let best = playerAlive ? player : null;
    let bestScore = playerAlive
      ? this.position.distanceToSquared(player.position) : Infinity;
    const consider = (ship) => {
      if (!ship || !ship.alive) return;
      const score = this.position.distanceToSquared(ship.position) * allyBias * allyBias;
      if (score < bestScore) { bestScore = score; best = ship; }
    };
    for (const esc of game.fleet?.escorts ?? []) consider(esc);
    for (const ally of game.traffic?.ships ?? []) consider(ally);
    this.victim = best;
    return best;
  }

  _raiseAlarm() {
    for (const m of this.squad?.members ?? [this]) {
      if (m.state === State.PATROL) m._setState(State.CHASE);
    }
    this.squad?.say(this.squad.leader, 'contact');
    this.game.events.emit('enemy:detected-player', this);
  }

  _setState(state) {
    if (this.state === state) return;
    this.state = state;
    this.stateTime = 0;
    // Hand the turn to attack back unless this is the attack.
    if (state !== State.ATTACK && state !== State.CHASE) this.cleared = false;
    if (state === State.ATTACK) this._runTime = this.stats.attackRunTime * this.rng.range(0.7, 1.2);
    if (state === State.EXTEND) {
      // Past the target and off to one side, never straight back into it.
      this.getForward(this._dodgeDir);
      const [x, y, z] = this.rng.unitVector();
      this._dodgeDir.addScaledVector(_v.set(x, y, z), 0.55).normalize();
      this._extendTo = (EXTEND_TO[this.type] ?? 450) * this.rng.range(0.8, 1.3);
    }
  }

  // ------------------------------------------------------------------
  // Dodging
  // ------------------------------------------------------------------

  /** Is the player lined up on this ship and close enough to hurt it? */
  _underTheGun() {
    const { player } = this.game;
    if (!player?.alive || this.game.mode !== 'flight') return false;
    _v.copy(this.position).sub(player.position);
    const d = _v.length();
    return d < 750 && player.getForward(_w).dot(_v) > d * 0.982;
  }

  _startDodge() {
    if (this.big || this._dodgeRest > 0 || this.state === State.EVADE) return;
    const { player } = this.game;
    const from = _v.copy(player.position).sub(this.position);
    const d = from.length();
    from.divideScalar(Math.max(d, 1e-3));
    this.getForward(this._fwd);
    const behind = from.dot(this._fwd) < -0.2;
    const { rng } = this;

    let move = rng.chance(0.5) ? 'corkscrew' : 'break';
    let time = rng.range(1.0, 1.9);
    const shelter = rng.chance(0.4) ? this._findShelter(player) : null;
    const helper = behind ? this.squad?.helperFor(this) : null;
    if (shelter) {
      move = 'cover';
      time = 4;
      this._shelter = shelter;
      this.squad?.say(this, 'cover');
    } else if (helper && rng.chance(0.6)) {
      // Lead the player past a wingman, who turns in on them.
      move = 'drag';
      time = 3.2;
      this._shelter = helper;
      helper.assist();
      this.squad.say(this, 'tail');
      this.squad.say(helper, 'assist', 1.9);
    } else if (behind && d < 280 && rng.chance(0.45)) {
      move = 'brake';
      time = 1.3;
      this.squad?.say(this, 'overshoot');
    }
    this._dodge = move;
    this._dodgeTime = time;
    // Across the line of fire, whichever way is less of a turn.
    const [x, y, z] = rng.unitVector();
    this._dodgeDir.set(x, y, z).cross(from);
    if (this._dodgeDir.lengthSq() < 0.05) this._dodgeDir.set(0, 1, 0);
    this._dodgeDir.normalize();
    if (this._dodgeDir.dot(this._fwd) < -0.2) this._dodgeDir.negate();
    this._dodgeDir.addScaledVector(this._fwd, 0.35).normalize();
    this._dodgeRest = time + rng.range(1.2, 3.2) * (1.5 - this.stats.evadeSkill);
    this._setState(State.EVADE);
  }

  /** A rock nearby to put between this ship and the player. */
  _findShelter(player) {
    let best = null;
    let bestD = 700 ** 2;
    for (const field of this.game.asteroidFields ?? []) {
      if (field.center.distanceTo(this.position) > field.radius * 1.3) continue;
      _w.copy(this.position).sub(field.center);
      _n.copy(player.position).sub(field.center);
      for (const rock of field.rocks) {
        if (rock.dead || rock.r < Math.max(14, this.radius * 1.5)) continue;
        const d = (rock.x - _w.x) ** 2 + (rock.y - _w.y) ** 2 + (rock.z - _w.z) ** 2;
        const toPlayer = (rock.x - _n.x) ** 2 + (rock.y - _n.y) ** 2 + (rock.z - _n.z) ** 2;
        if (d < bestD && d < toPlayer) { bestD = d; best = { field, rock }; }
      }
    }
    return best;
  }

  // ------------------------------------------------------------------
  // Every frame
  // ------------------------------------------------------------------

  update(dt, elapsed) {
    this.shieldFx.update(dt);
    if (!this.alive) return;
    this.stateTime += dt;
    this.fireCooldown -= dt;
    this._dodgeRest -= dt;
    this._eager = Math.max(0, (this._eager ?? 0) - dt);

    const player = this.game.player;
    const victim = this._pickVictim(dt, player && player.alive);
    const range = victim
      ? this._toTarget.copy(victim.position).sub(this.position).length()
      : Infinity;

    this._burn = 1;
    this._agility = 1;
    this.triggerHeld = false;
    const pace = this._decide(dt, victim, range);
    this._keepClear(victim, range);
    this._avoidObstacles();
    this._steerToward(this._desired, dt);
    this._applyThrust(pace, dt);

    // Common integration + defense.
    this.integrate(dt);
    this.updateDefense(dt);
    this.glow.update(this._throttle, clamp((this._burn - 1) * 1.6, 0, 0.9), elapsed + this.id);
  }

  /** Choose what to do; sets `_desired` and returns how hard to push. */
  _decide(dt, victim, range) {
    const { stats, squad } = this;

    if (stats.apex && victim && this.state === State.PATROL) this._setState(State.CHASE);
    // Hurt badly: get out. The apex and the fortress garrison never do.
    if (!stats.apex && !this.fearless && !this._patched && this.state !== State.RETREAT
      && this.hull / this.hullMax < 0.28) {
      this._setState(State.RETREAT);
      squad?.say(this, 'retreat');
      this.game.events.emit('enemy:retreating', this);
    }
    if (!victim && this.state !== State.PATROL && this.state !== State.RETREAT) this._setState(State.PATROL);

    // A glance over the shoulder a few times a second.
    this._think -= dt;
    if (this._think <= 0) {
      this._think = 0.25;
      if (this.state !== State.PATROL && this.state !== State.RETREAT
        && this._underTheGun() && this.rng.chance(stats.evadeSkill * 0.55)) this._startDodge();
    }

    switch (this.state) {
      case State.PATROL: return this._patrol(victim, range);
      case State.CHASE: return this._chase(dt, victim, range);
      case State.ATTACK: return this.big ? this._circle(dt, victim, range) : this._gunRun(dt, victim, range);
      case State.FLANK: return this._flank(victim, range);
      case State.EXTEND:
        this._desired.copy(this._dodgeDir);
        this._burn = 1.35;
        if (range > this._extendTo || this.stateTime > 5) this._setState(State.CHASE);
        return 1;
      case State.EVADE: return this._evade(victim);
      default: return this._retreat(victim, range);
    }
  }

  _patrol(victim, range) {
    if (victim && range < this.stats.detectRange) {
      this._raiseAlarm();
      return 1;
    }
    const lead = this.squad?.leader;
    if (!lead || lead === this || lead.state !== State.PATROL) {
      if (this.position.distanceTo(this.waypoint) < 60 + this.radius) this._pickPatrolWaypoint();
      this._desired.copy(this.waypoint).sub(this.position).normalize();
      return 0.45;
    }
    // Wingmen sit in a V behind the leader and match its pace.
    const rank = Math.ceil(this.slot / 2);
    const gap = lead.radius + this.radius + 26;
    _v.set((this.slot % 2 ? 1 : -1) * rank * gap, rank * gap * 0.12, rank * gap * 0.9)
      .applyQuaternion(lead.quaternion).add(lead.position).sub(this.position);
    const off = _v.length();
    lead.getForward(_w);
    this._desired.copy(_v).divideScalar(Math.max(off, 1e-3)).lerp(_w, clamp(1 - off / 120, 0, 0.85)).normalize();
    return clamp(0.45 + (_v.dot(_w) / 160), 0.2, 1);
  }

  _chase(dt, victim, range) {
    const { stats } = this;
    this._pursue(victim, range);
    // Burners until the guns reach, so nobody can simply cruise away. They
    // stop short of the player's own boost, which still outruns everyone.
    if (range > stats.fireRange * 0.7 && !this.big) {
      const wanted = victim.velocity.length() + clamp((range - stats.fireRange * 0.5) * 0.35, 15, 170);
      this._burn = clamp(wanted / stats.maxSpeed, 1, 3);
    }

    // Lose interest if the prey outruns detection for a while.
    this._lostSightTime = range > stats.detectRange * 1.8 ? this._lostSightTime + dt : 0;
    if (this._lostSightTime > 5) {
      this._lostSightTime = 0;
      this._setState(State.PATROL);
    } else if (this.big) {
      if (range < Math.min(stats.fireRange, (stats.kiteRange ?? 500) * 1.35)) this._setState(State.ATTACK);
      this.triggerHeld = range < stats.fireRange && stats.turret;
    } else if (range > stats.fireRange * 2.4) this.cleared = false;
    else if (range < stats.fireRange * 1.9 && !this._eager && !this.game.enemies.mayAttack(this)) {
      this._setState(State.FLANK);
      this.squad?.say(this, 'flank');
    } else if (range < stats.fireRange && this._isAlignedWith(victim, 0.9)) {
      this._setState(State.ATTACK);
    }
    return 1;
  }

  /** Small craft: in, guns, out. */
  _gunRun(dt, victim, range) {
    const { stats } = this;
    this._pursue(victim, range);
    this._runTime -= dt;
    const contact = this.radius + victim.radius + 45;
    this.triggerHeld = range < stats.fireRange && this._isAlignedWith(victim, 0.955);
    if (range < contact || this._runTime <= 0 || (this.stateTime > 1.2 && !this._isAlignedWith(victim, 0.25))) {
      this._setState(State.EXTEND);
    } else if (range > stats.fireRange * 1.35) this._setState(State.CHASE);
    // Bleed speed near the merge.
    return clamp(range / 240, 0.5, 1);
  }

  /** Big ships: broadside on, holding their favourite distance. */
  _circle(dt, victim, range) {
    const { stats } = this;
    const hold = stats.kiteRange ?? 500;
    _v.copy(this.position).sub(victim.position).divideScalar(Math.max(range, 1));
    this._desired.crossVectors(this._orbitAxis, _v);
    if (this._desired.lengthSq() < 0.05) this._desired.set(1, 0, 0);
    this._desired.normalize().addScaledVector(_v, clamp(((hold - range) / hold) * 2.2, -1.4, 1.4)).normalize();
    this.triggerHeld = range < stats.fireRange && (stats.turret || this._isAlignedWith(victim, -0.3));
    if (range > stats.fireRange * 1.4) this._setState(State.CHASE);
    if (stats.deploys) this._deploy(dt);
    return 0.8;
  }

  /** Waiting for a turn: work round to the target's blind side. */
  _flank(victim, range) {
    const { stats } = this;
    victim.getForward(_w);
    _v.copy(this.position).sub(victim.position);
    const behind = -_v.dot(_w) / Math.max(range, 1);
    // A point behind and to one side; the slot keeps flankers apart.
    _n.set(this._hand, 0.35 * ((this.slot % 3) - 1), 0).applyQuaternion(victim.quaternion);
    this._desired.copy(victim.position).addScaledVector(_w, -380).addScaledVector(_n, 300 + this.slot * 45)
      .addScaledVector(victim.velocity, 0.8).sub(this.position);
    const off = this._desired.length();
    this._desired.divideScalar(Math.max(off, 1));
    this._burn = clamp((victim.velocity.length() * 1.1) / stats.maxSpeed, 1, 2.2);
    const ready = behind > 0.35 || off < 160 || this.stateTime > 5;
    if (this._eager || (ready && this.game.enemies.mayAttack(this))) this._setState(State.CHASE);
    return range > 1200 || off > 250 ? 1 : 0.75;
  }

  _evade(victim) {
    this._agility = 1.3;
    this._burn = 1.25;
    let pace = 1;
    if (this._dodge === 'corkscrew') {
      const a = this.stateTime * 3.4 * this._hand;
      this.getForward(this._fwd);
      _v.set(Math.cos(a), Math.sin(a), 0).applyQuaternion(this.quaternion);
      this._desired.copy(this._fwd).addScaledVector(_v, 1.1).normalize();
    } else if (this._dodge === 'brake') {
      // Chop the throttle, and turn onto whoever shoots past.
      this._burn = 1;
      pace = 0.2;
      this.getForward(this._desired).addScaledVector(this._dodgeDir, this.stateTime > 0.5 ? 1 : 0.25).normalize();
    } else if (this._dodge === 'drag' && this._shelter?.alive) {
      this._desired.copy(this._shelter.position).sub(this.position).normalize()
        .addScaledVector(this._dodgeDir, 0.35 * Math.sin(this.stateTime * 3)).normalize();
    } else if (this._dodge === 'cover' && this._shelter?.rock) {
      const { field, rock } = this._shelter;
      _n.set(rock.x, rock.y, rock.z).add(field.center);
      _v.copy(_n).sub(this.game.player.position).normalize();
      this._desired.copy(_n).addScaledVector(_v, rock.r * 2 + 50).sub(this.position).normalize();
    } else this._desired.copy(this._dodgeDir);

    if (this.stateTime > this._dodgeTime) {
      this._shelter = null;
      this._setState(victim ? State.CHASE : State.PATROL);
      if (this._dodge === 'brake') this._eager = 3;
    }
    return pace;
  }

  _retreat(victim, range) {
    this._burn = 1.3;
    const danger = victim ?? this.game.player;
    this._desired.copy(this.position).sub(danger.position).normalize();
    // Weave, or the run home is a shooting gallery.
    _v.set(Math.cos(this.stateTime * 1.9), Math.sin(this.stateTime * 1.3), 0).applyQuaternion(this.quaternion);
    this._desired.addScaledVector(_v, 0.45).normalize();
    if (!victim || range > 1700 || this.stateTime > 22) {
      // Safe: patch the worst of it up, once, and come back for more.
      if (this.hull / this.hullMax < 0.28) {
        this.hull = this.hullMax * 0.4;
        this._patched = true;
        this.squad?.say(this, 'back');
      }
      this._setState(State.PATROL);
      this._pickPatrolWaypoint();
    }
    return 1;
  }

  // ------------------------------------------------------------------
  // Steering
  // ------------------------------------------------------------------

  /** Nose ahead of the target, where the shots have to go. */
  _pursue(victim, range) {
    const t = clamp(range / BOLT_SPEED, 0, 1.4);
    this._desired.copy(victim.position).sub(this.position)
      .addScaledVector(victim.velocity, t).addScaledVector(this.velocity, -t * 0.5);
    if (this._desired.lengthSq() > 1e-4) this._desired.normalize();
    else this.getForward(this._desired);
  }

  /** Don't fly into comrades or the target. */
  _keepClear(victim, range) {
    for (const other of this.game.enemies.enemies) {
      if (other === this || !other.alive) continue;
      _v.copy(this.position).sub(other.position);
      const room = this.radius + other.radius + 40;
      const d2 = _v.lengthSq();
      if (d2 > room * room || d2 < 1e-4) continue;
      const d = Math.sqrt(d2);
      this._desired.addScaledVector(_v, ((1 - d / room) * 1.4) / d);
    }
    if (victim) {
      const room = this.radius + victim.radius + 30;
      if (range < room) this._desired.addScaledVector(_v.copy(this.position).sub(victim.position), 1.8 / Math.max(range, 1));
    }
    // Rocks straight ahead: go over the top.
    if (!this.big) {
      for (const field of this.game.asteroidFields ?? []) {
        if (field.center.distanceTo(this.position) > field.radius * 1.5) continue;
        _v.copy(this.position).addScaledVector(this.velocity, 0.55);
        if (field.sphereHit(_v, this.radius + 12)) {
          this.getUp(_w);
          this._desired.addScaledVector(_w, 1.3);
        }
      }
    }
    this._desired.normalize();
  }

  /** Carriers launch escorts while engaged (capped so the swarm stays fair). */
  _deploy(dt) {
    this._deployCooldown = (this._deployCooldown ?? 2) - dt;
    if (this._deployCooldown > 0 || this.game.enemies.enemies.length >= 14) return;
    this._deployCooldown = 9;
    const at = this.position.clone();
    at.x += (Math.random() - 0.5) * 60;
    at.y += 20;
    const fighter = this.game.enemies.spawn(this.stats.deploys, at, this.homeCenter);
    fighter.region = this.region;
    fighter.state = State.CHASE; // launches hot
  }

  /** True when the nose points near the given ship. */
  _isAlignedWith(ship, minDot) {
    this.getForward(this._fwd);
    this._toTarget.copy(ship.position).sub(this.position).normalize();
    return this._fwd.dot(this._toTarget) > minDot;
  }

  /**
   * Deflect the desired direction around registered sphere obstacles
   * (planets and large bodies publish into `game.obstacles`).
   */
  _avoidObstacles() {
    const obstacles = this.game.obstacles;
    if (!obstacles) return;
    for (const obstacle of obstacles) {
      const margin = obstacle.radius * 1.15 + 120;
      this._avoid.copy(this.position).sub(obstacle.position);
      const dist = this._avoid.length();
      if (dist > margin * 2.5) continue;
      // Blend in a radial push that dominates as we approach the surface.
      const push = clamp(1 - (dist - margin) / margin, 0, 1);
      if (push > 0) {
        this._avoid.divideScalar(Math.max(dist, 1e-3));
        this._desired.addScaledVector(this._avoid, push * 2.2).normalize();
      }
    }
  }

  /** Proportional controller: world direction → pitch/yaw/roll rates. */
  _steerToward(worldDir, dt) {
    const turnRate = this.stats.turnRate * this._agility;
    this._quatInv.copy(this.quaternion).invert();
    this._local.copy(worldDir).applyQuaternion(this._quatInv);

    // Forward is -Z: derive angular errors.
    const yawError = Math.atan2(this._local.x, -this._local.z);
    const horiz = Math.hypot(this._local.x, this._local.z);
    const pitchError = Math.atan2(this._local.y, horiz);

    const response = damp(6, dt);
    this.angularRates.x = lerp(
      this.angularRates.x, clamp(pitchError * 2.5, -turnRate, turnRate), response,
    );
    this.angularRates.y = lerp(
      this.angularRates.y, clamp(-yawError * 2.5, -turnRate * 0.85, turnRate * 0.85), response,
    );
    // Bank into the turn — reads naturally and hides yaw slip.
    this.angularRates.z = lerp(
      this.angularRates.z, clamp(-yawError * 1.4, -2.2, 2.2), response,
    );
  }

  /**
   * Release per-instance GPU resources. Geometry and class materials are
   * shared caches and stay alive; only the shield bubble is per-ship.
   */
  dispose() {
    this.shieldFx.dispose();
  }

  _applyThrust(speedFactor, dt) {
    const stats = this.stats;
    this.getForward(this._fwd);
    this.velocity.addScaledVector(this._fwd, stats.accel * this._burn * dt);
    this.velocity.multiplyScalar(Math.exp(-0.6 * dt));

    const maxSpeed = stats.maxSpeed * speedFactor * this._burn;
    const speed = this.velocity.length();
    if (speed > maxSpeed) {
      this.velocity.multiplyScalar(Math.pow(speed / maxSpeed, -Math.min(1, 8 * dt)));
    }
    this._throttle = clamp(speed / stats.maxSpeed, 0, 1);
  }
}
