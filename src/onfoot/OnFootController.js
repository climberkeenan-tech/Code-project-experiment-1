import * as THREE from 'three';
import { YIELD } from '../economy/Rarity.js';
import { clamp, damp, lerp } from '../core/math/noise.js';
import { SurfaceScatter } from './SurfaceScatter.js';
import { Explorer } from './Explorer.js';
import { Driving } from './Driving.js';
import { SEA_LEVEL, seaKind } from '../world/Sea.js';

/**
 * On-foot mode, seen over the explorer's shoulder (V switches to first person).
 *
 * When the ship is landed and slow, the player can disembark: the ship parks,
 * this system spawns a walking avatar on the terrain, takes over the camera,
 * and lets the player explore and mine rocks. Boarding returns control to the
 * ship. Walking uses a sphere-aware frame (radial "up", tangent movement) and
 * queries the one terrain sampler via `planet.getAltitude`, so what you walk
 * on exactly matches what you see.
 *
 * Registered right after the universe system so it reads the same-frame
 * `playerContext`; it writes `game.engine.camera` at the end of its own update
 * (the chase camera early-returns while on foot), keeping the camera late.
 */

const EYE_HEIGHT = 1.72;
const RUN_SPEED = 5.6;
const SPRINT_SPEED = 10.5;
const SPEED_UP = 5; // 1/s: how quickly the body reaches its pace…
const SLOW_DOWN = 8; // …and gives it up
const AIR_CONTROL = 1.2;
const JUMP_SPEED = 7.6;
const GRAVITY = 19;
const SWIM_SPEED = 4.5;
const JET_LIFT = 17; // m/s² more than gravity
const JET_CLIMB = 9.5; // m/s, the fastest it lifts
const JET_PACE = 15; // m/s over the ground
const JET_SECONDS = 4.6; // of burning on full tanks
const STEP_UP = 0.55; // ledges this high are walked onto
const FLOAT_DEPTH = 1.35; // feet this far under the surface before swimming
const AIR_SECONDS = 22; // how long you can hold your breath
const AVATAR_RADIUS = 0.45; // for prop collision
const YAW_RATE = 2.4; // rad/s at full look deflection
const PITCH_RATE = 1.8;
const MOUSE_TURN = 0.0023; // rad per pixel of captured mouse movement
const MINE_RANGE = 3.4; // from the rock's side
const BOARD_RANGE = 7; // from the hull

// Shoulder camera.
const BOOM = 3.7;
const SHOULDER = 0.55;
const PIVOT_HEIGHT = 1.58;
const CAMERA_CLEARANCE = 0.3; // above the ground

export class OnFootController {
  /** @param {import('../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;

    /** Avatar state (world-space feet position + tangent frame). */
    this.avatar = {
      position: new THREE.Vector3(),
      forward: new THREE.Vector3(0, 0, -1),
      up: new THREE.Vector3(0, 1, 0),
      pitch: 0,
      vVel: 0,
      grounded: false,
      /** Speed along the ground, m/s. */
      velocity: new THREE.Vector3(),
    };
    /** While set, directs the camera instead of the player. */
    this.cinema = null;
    this.explorer = new Explorer(game.engine.scene);
    this.firstPerson = false;
    /** Cars and the hoverbike. */
    this.driving = new Driving(game, this);
    this._boom = BOOM;
    this._coyote = 0;
    /** Jetpack: fuel left 0..1, and how hard it burns. */
    this.fuel = 1;
    this.jet = 0;
    this._jetReady = false;

    this.planet = null;
    this.scatter = null;
    this._active = false;

    /** 0..1 breath meter; drains underwater, drowning drops your ore. */
    this.air = 1;
    this.swimming = false;
    /** 0 fine … 1 burned, while standing in lava. */
    this.heat = 0;
    this._dry = new THREE.Vector3();
    this.eyeUnder = false;
    /**
     * Ore dropped on drowning: floats at the surface where you sank,
     * marked by the overlay until recovered with E.
     * @type {{planet: object, local: THREE.Vector3, up: THREE.Vector3, mesh: THREE.Mesh, items: Object, phase: number}|null}
     */
    this.oreBag = null;

    // Scratch vectors.
    this._push = new THREE.Vector3();
    this._local2 = new THREE.Vector3();
    this._swim = new THREE.Vector3();
    this._right = new THREE.Vector3();
    this._move = new THREE.Vector3();
    this._eye = new THREE.Vector3();
    this._look = new THREE.Vector3();
    this._lookTarget = new THREE.Vector3();
    this._tmp = new THREE.Vector3();
    this._prompt = '';

    // Expose for the HUD / debugging.
    game.onfoot = this;

    // The avatar is the rebase anchor while on foot, so it must shift with the
    // world like every other positioned entity (mirrors PlayerShip).
    game.origin.onShift((delta) => {
      this.avatar.position.sub(delta);
    });
  }

  get active() { return this._active; }

  /** Total rocks the player is carrying (for HUD). */
  get carrying() {
    let n = 0;
    const inv = this.game.player?.inventory || {};
    for (const id in inv) n += inv[id];
    return n;
  }

  update(dt) {
    const game = this.game;
    const interact = game.input.consumeInteract();

    if (!this._active) {
      // In flight: offer disembark when grounded.
      const ctx = game.universe?.playerContext;
      if (ctx && ctx.grounded) {
        this._emitPrompt('Press E — Disembark');
        if (interact) this._disembark(ctx.groundedPlanet);
      } else if (this._prompt) {
        this._emitPrompt('');
      }
      return;
    }

    const call = game.input.consumeCall();
    const { fight } = game;
    if (fight.down > 0 || this.cinema) {
      // Knocked out, or watching: nothing answers.
      const { walk } = game.input;
      walk.moveX = walk.moveZ = walk.turnX = walk.turnY = walk.lookX = walk.lookY = 0;
      walk.jump = walk.sprint = false;
    }
    this.driving.idle(dt);
    if (this.driving.car) {
      const { driving } = this;
      if (call) { driving.horn(); game.events.emit('drive:horn', driving.car); }
      if (game.input.consumeView()) this.firstPerson = !this.firstPerson;
      driving.update(dt);
      fight.play(dt);
      this.scatter?.update(dt, this.avatar.position);
      this._updateBreath(dt);
      const quick = driving.speed > 9 && !driving.flying;
      // Say how to get out only for a moment after stopping.
      this._still = driving.speed < 1.5 && !game.input.walk.moveZ ? (this._still ?? 0) + dt : 0;
      this._emitPrompt(quick || this._still < 0.6 || this._still > 5 ? '' : driving.flying && driving.height > 3 ? 'Press E — Bail out' : 'Press E — Get out');
      if (interact) driving.leave();
      return;
    }
    if (call) this.driving.summon();
    this._walk(dt);
    this.scatter?.update(dt, this.avatar.position); // wildlife wanders/flees
    this._updateBreath(dt);

    // Dropped-ore bag: bob at the surface; recover it with E when close.
    let nearBag = false;
    if (this.oreBag && this.oreBag.planet === this.planet) {
      const bag = this.oreBag;
      bag.phase += dt;
      bag.mesh.position.copy(bag.local).addScaledVector(bag.up, Math.sin(bag.phase * 1.6) * 0.3);
      bag.mesh.rotation.y += dt * 0.8;
      this._tmp.copy(bag.local).add(this.planet.group.position);
      nearBag = this._tmp.distanceTo(this.avatar.position) < 9;
    }

    // Interaction: recover dropped ore, mine a nearby rock, or board the ship.
    const near = this.scatter?.nearestRock(this.avatar.position, MINE_RANGE);
    const player = game.player;
    const distToShip = this._tmp.copy(player.position).distanceTo(this.avatar.position) - player.radius;

    const person = this.game.settlements?.personNear(this.avatar.position);
    const ride = this.driving.offer();
    const local = person || ride ? null : game.cities?.personNear(this.avatar.position);

    const tale = game.story?.offer();
    const box = game.camps?.boxNear(this.avatar.position);

    if (this.cinema) {
      this._emitPrompt('');
      if (interact) game.story?.skip();
    } else if (tale) {
      this._emitPrompt(tale.text);
      if (interact) tale.act();
    } else if (box) {
      this._emitPrompt(box.locked ? 'Locked while the camp is held' : 'Press E — Open the strongbox');
      if (interact && !box.locked) game.camps.open(box.site);
    } else if (nearBag) {
      this._emitPrompt('Press E — Recover your ore');
      if (interact) this._recoverBag();
    } else if (person) {
      this._emitPrompt(game.settlements.promptFor(person));
      if (interact) game.settlements.talk(person);
    } else if (ride) {
      this._emitPrompt(this.driving.promptFor(ride));
      if (interact) { this.driving.enter(ride); return; }
    } else if (local) {
      this._emitPrompt(`Press E — Talk to ${local.name}`);
      if (interact) game.cities.talk(local);
    } else if (near) {
      this._emitPrompt(`Press E — Mine ${near.rock.rarity.name}`);
      if (interact) this._mine(near.rock);
    } else if (distToShip < BOARD_RANGE) {
      this._emitPrompt('Press E — Board Ship');
      if (interact) this._board();
    } else {
      this._emitPrompt('');
    }

    if (!this._active) return; // just boarded
    if (game.input.consumeView()) this.firstPerson = !this.firstPerson;
    this._updateCamera(dt);
    fight.play(dt);
    this._updateBody(dt);
  }

  /** Drain/refill breath; drowning drops the ore and puts you at the ship. */
  _updateBreath(dt) {
    if (this.eyeUnder) {
      this.air = Math.max(0, this.air - dt / AIR_SECONDS);
    } else {
      this.air = Math.min(1, this.air + dt / 2.5);
    }
    // Emit against the last-SENT state (per-frame deltas are tiny — comparing
    // to the previous frame never crossed any threshold, so the bubbles and
    // the underwater overlay silently never updated).
    if (this._sentUnder !== this.eyeUnder
      || Math.abs(this.air - (this._sentAir ?? -1)) > 0.01) {
      this._sentUnder = this.eyeUnder;
      this._sentAir = this.air;
      this.game.events.emit('onfoot:air', { air01: this.air, under: this.eyeUnder });
    }
    if (this.air <= 0) this._perish();
  }

  /** Lava: a moment to jump back out, then you wake up by the ship. */
  _feelHeat(dt, depth, ground) {
    if (depth < 0.04) {
      this.heat = Math.max(0, this.heat - dt / 2);
      if (ground > SEA_LEVEL + 0.3) this._dry.copy(this.avatar.position).sub(this.planet.group.position);
      return;
    }
    const before = this.heat;
    this.heat += dt / 1.5;
    if (Math.floor(before * 5) !== Math.floor(this.heat * 5)) {
      this.game.events.emit('onfoot:burning', this.heat);
      this.game.audio?.playNoise?.({ duration: 0.35, gain: 0.3, filterFreq: 5200, filterEnd: 900 });
    }
    if (this.heat >= 1) this._perish('lava');
  }

  /** @param {'water'|'lava'} [where] */
  _perish(where = 'water') {
    const game = this.game;
    const player = game.player;
    const a = this.avatar;
    const planet = this.planet;

    // Your ore waits in a glowing bag: afloat where you sank, or on the last
    // solid ground before the lava.
    const inv = player.inventory;
    if (Object.keys(inv).some((k) => inv[k] > 0)) {
      const center = planet.group.position;
      const lava = where === 'lava' && this._dry.lengthSq() > 0;
      const up = (lava ? this._tmp.copy(this._dry) : this._tmp.copy(a.position).sub(center)).normalize().clone();
      const local = up.clone().multiplyScalar(lava ? this._dry.length() + 0.9 : planet.radius + 0.9);
      const mesh = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.9, 0),
        new THREE.MeshStandardMaterial({
          color: 0xffcf4a,
          emissive: new THREE.Color(1.6, 1.1, 0.25),
          roughness: 0.4,
        }),
      );
      mesh.position.copy(local);
      planet.group.add(mesh);
      if (this.oreBag) { // a second drowning replaces the old bag's contents
        this.oreBag.planet.group.remove(this.oreBag.mesh);
      }
      this.oreBag = { planet, local, up, mesh, items: { ...inv }, phase: 0 };
      player.inventory = {};
    }

    // Wake up back at the ship — no ships lost, just your dropped cargo.
    this._standByShip();
    this.air = 1;
    this.heat = 0;
    this.eyeUnder = false;

    game.events.emit('onfoot:drowned', where);
    game.events.emit('onfoot:air', { air01: 1, under: false });
    game.audio?.playNoise?.({ duration: 0.7, gain: 0.4, filterFreq: 300, filterEnd: 60 });
  }

  _recoverBag() {
    const game = this.game;
    const bag = this.oreBag;
    if (!bag) return;
    const inv = game.player.inventory;
    for (const id in bag.items) inv[id] = (inv[id] || 0) + bag.items[id];
    bag.planet.group.remove(bag.mesh);
    bag.mesh.geometry.dispose();
    bag.mesh.material.dispose();
    this.oreBag = null;
    game.audio?.playTone?.({ type: 'triangle', freq: 620, freqEnd: 980, duration: 0.25, gain: 0.22 });
    game.events.emit('pickup:collected', { rarity: 'recovered' });
  }

  // --- Transitions ---

  _disembark(planet) {
    const game = this.game;
    const player = game.player;
    if (!planet) return;

    const a = this.avatar;
    this.planet = planet;
    this._standByShip();
    // Keep the ore and wildlife that were already under the ship.
    this.scatter = game.approach?.adopt?.() ?? new SurfaceScatter(game, planet, a.position);

    this._active = true;
    game.mode = 'onfoot';
    game.input.mode = 'foot';
    game.rebaseAnchor = a.position;

    game.input.lockPointer(game.engine.renderer.domElement);
    game.events.emit('onfoot:entered', planet);
    game.audio?.playTone?.({ type: 'sine', freq: 320, freqEnd: 220, duration: 0.25, gain: 0.16 });
  }

  /** Put the avatar on the ground beside the hull, facing along its nose. */
  _standByShip() {
    const { player } = this.game;
    const { planet, avatar: a } = this;
    const center = planet.group.position;
    a.up.copy(player.position).sub(center).normalize();
    player.getForward(a.forward);
    a.forward.addScaledVector(a.up, -a.forward.dot(a.up)).normalize();
    this._right.crossVectors(a.forward, a.up).normalize();
    const beside = player.radius + 2.5;
    // Prefer a side that is on dry land and not a cliff.
    let best = -Infinity;
    const here = planet.getAltitude(player.position);
    const under = this.game.cities?.roofUnder(player.position, player.radius)?.top ?? 0;
    for (const [r, f] of [[1, 0], [-1, 0], [0.7, 0.7], [-0.7, 0.7], [0, 1], [0, -1]]) {
      this._tmp.copy(player.position).addScaledVector(this._right, r * beside).addScaledVector(a.forward, f * beside);
      const d = this._look.copy(this._tmp).sub(center).normalize();
      // On a roof, stay on the roof.
      const roof = this.game.cities?.roofUnder(this._tmp, player.radius);
      const h = planet.sampler.height(d.x, d.y, d.z) + Math.max(0, roof?.top ?? 0);
      const wet = planet.descriptor.hasOcean && h < 0.6;
      const walled = this.game.cities?.wayOut(this._tmp, 0.6, this._look);
      const score = -(wet ? 100 : 0) - (walled ? 60 : 0) - Math.abs(planet.getAltitude(this._tmp) - Math.max(0, roof?.top ?? 0) - (here - Math.max(0, under)));
      if (score > best + 0.5) {
        best = score;
        a.position.copy(d).multiplyScalar(planet.radius + h + 0.02).add(center);
      }
    }
    a.up.copy(a.position).sub(center).normalize();
    a.forward.addScaledVector(a.up, -a.forward.dot(a.up)).normalize();
    a.pitch = -0.08;
    a.vVel = 0;
    a.velocity.set(0, 0, 0);
    a.grounded = true;
    this._camRadius = null;
    this.explorer.facing.copy(a.forward);
  }

  _board() {
    const game = this.game;
    this.driving.clear();
    this.explorer.hide();
    game.input.releasePointer();
    this._active = false;
    game.mode = 'flight';
    game.input.mode = 'flight';
    game.rebaseAnchor = null;
    this._emitPrompt('');

    if (this.scatter) { this.scatter.dispose(); this.scatter = null; }
    this.planet = null;

    game.events.emit('onfoot:left');
    game.audio?.playTone?.({ type: 'sine', freq: 220, freqEnd: 360, duration: 0.25, gain: 0.16 });
  }

  _mine(rock) {
    const game = this.game;
    const inv = game.player.inventory;
    const id = rock.rarity.id;
    const count = YIELD[id] ?? 1;
    inv[id] = (inv[id] || 0) + count;
    this.scatter.removeRock(rock);
    // Turn to it and crouch.
    this._tmp.copy(rock.localPos).add(this.planet.group.position).sub(this.avatar.position);
    this._tmp.addScaledVector(this.avatar.up, -this._tmp.dot(this.avatar.up));
    if (this._tmp.lengthSq() > 0.01) this.explorer.facing.copy(this._tmp).normalize();
    this.avatar.velocity.set(0, 0, 0);
    this.explorer.reachDown();

    // Rising chime pitched by rarity value so rare finds sound sweeter.
    const base = 500 + Math.min(rock.rarity.value, 500) * 1.2;
    game.audio?.playTone?.({ type: 'triangle', freq: base, freqEnd: base * 1.5, duration: 0.16, gain: 0.2 });
    game.events.emit('pickup:collected', { rarity: id });
    game.events.emit('onfoot:mined', { rarity: rock.rarity, count });
  }

  // --- Movement on the sphere ---

  _walk(dt) {
    const a = this.avatar;
    const planet = this.planet;
    const center = planet.group.position;
    const w = this.game.input.walk;

    // Radial up at the current position.
    a.up.copy(a.position).sub(center).normalize();

    // Yaw: rotate forward around up; keep it tangent.
    const { zoom } = this.game.fight;
    const steady = 1 - zoom * 0.5;
    const turn = (w.lookX * YAW_RATE * dt + w.turnX * MOUSE_TURN) * steady;
    if (turn) a.forward.applyAxisAngle(a.up, -turn);
    a.forward.addScaledVector(a.up, -a.forward.dot(a.up));
    if (a.forward.lengthSq() < 1e-6) a.forward.set(0, 0, -1); // degenerate guard
    a.forward.normalize();

    // Pitch (look up/down), clamped.
    a.pitch = clamp(a.pitch - (w.lookY * PITCH_RATE * dt + w.turnY * MOUSE_TURN) * steady, -1.3, 1.2);

    // Right vector for strafing.
    this._right.crossVectors(a.forward, a.up).normalize();

    // Swimming? (too deep to stand)
    const sea = planet.descriptor.hasOcean ? seaKind(planet.descriptor) : null;
    const hasOcean = sea === 'water' || sea === 'lava'; // ice carries you
    const seaLevel = planet.radius + 0.5;
    let radial = this._tmp.copy(a.position).sub(center).length();
    this.swimming = hasOcean && radial <= seaLevel - FLOAT_DEPTH + (this.swimming ? 0.12 : 0);

    if (this.swimming) {
      // Swim along the LOOK direction — pitch down to dive, up to rise.
      this._swim.copy(a.forward).applyAxisAngle(this._right, a.pitch).normalize();
      this._move.set(0, 0, 0)
        .addScaledVector(this._swim, w.moveZ)
        .addScaledVector(this._right, w.moveX * 0.7);
      if (this._move.lengthSq() > 1) this._move.normalize();
      a.velocity.lerp(this._move.multiplyScalar(SWIM_SPEED * (w.sprint ? 1.5 : 1)), damp(3, dt));
      a.position.addScaledVector(a.velocity, dt);
      // Buoyancy: the suit's air drifts you up; the jump key kicks for it.
      a.vVel += (0.45 - a.vVel) * Math.min(1, dt * 3.5);
      if (w.jump) a.vVel = 3;
      this.jet = 0;
      a.position.addScaledVector(a.up, a.vVel * dt);
      // Can't swim above the surface.
      radial = this._tmp.copy(a.position).sub(center).length();
      const floating = seaLevel - FLOAT_DEPTH;
      if (radial > floating) {
        a.position.addScaledVector(a.up, floating - radial);
        if (a.vVel > 0) a.vVel = 0;
      }
    } else {
      // Horizontal movement in the tangent plane.
      this._move.set(0, 0, 0)
        .addScaledVector(a.forward, w.moveZ)
        .addScaledVector(this._right, w.moveX);
      if (this._move.lengthSq() > 1) this._move.normalize();
      // A half-pushed stick walks; full is a run; wading slows you down.
      const wading = hasOcean ? clamp((seaLevel - radial) / FLOAT_DEPTH, 0, 1) : 0;
      const jetting = this._burn(dt, w);
      const pace = jetting ? JET_PACE : (w.sprint && zoom < 0.3 ? SPRINT_SPEED : RUN_SPEED) * (1 - wading * 0.55) * (1 - zoom * 0.45);
      a.velocity.addScaledVector(a.up, -a.velocity.dot(a.up));
      const rate = jetting ? 1.7 : !a.grounded ? AIR_CONTROL : this._move.lengthSq() > 0.01 ? SPEED_UP : SLOW_DOWN;
      a.velocity.lerp(this._move.multiplyScalar(pace), damp(rate, dt));
      a.position.addScaledVector(a.velocity, dt);

      // Gravity along the radial.
      if (jetting) a.vVel += (JET_CLIMB - a.vVel > 0 ? JET_LIFT + Math.max(0, -a.vVel) * 1.5 : -6) * dt;
      else a.vVel = Math.max(a.vVel - GRAVITY * dt, -55);
      a.position.addScaledVector(a.up, a.vVel * dt);
    }

    // Solid props: trees, palms and ore rocks can't be walked through.
    this._local2.copy(a.position).sub(center);
    for (const colliders of [this.scatter?.colliders, this.game.vegetation?.colliders, this.game.settlements?.colliders, this.game.camps?.colliders]) {
      if (!colliders) continue;
      for (const c of colliders) {
        if (c.dead) continue;
        if (c.box) {
          this._leaveBox(c);
          continue;
        }
        this._push.copy(this._local2).sub(c.local);
        const along = this._push.dot(a.up);
        if (Math.abs(along) > 10) continue; // above the canopy
        this._push.addScaledVector(a.up, -along); // trunk-style side push
        const d = this._push.length();
        const rr = c.r + AVATAR_RADIUS;
        if (d < rr && d > 1e-4) {
          a.position.addScaledVector(this._push.divideScalar(d), rr - d);
          const into = a.velocity.dot(this._push);
          if (into < 0) a.velocity.addScaledVector(this._push, -into); // slide along it
          this._local2.copy(a.position).sub(center);
        }
      }
    }

    this.game.cities?.jostle(a, dt);
    this._local2.copy(a.position).sub(center);

    // Ground follow against the TRUE terrain (unclamped: under the ocean this
    // is the seabed, so you can wade in and swim instead of walking on water).
    this._tmp.copy(a.position).sub(center);
    const rNow = this._tmp.length();
    this._tmp.divideScalar(rNow);
    const bed = planet.sampler.height(this._tmp.x, this._tmp.y, this._tmp.z);
    const paved = bed + (this.game.cities?.pavingAt(a.position) ?? 0);
    const groundH = Math.max(sea === 'ice' ? Math.max(paved, SEA_LEVEL) : paved, this._floorUnder(rNow - planet.radius));
    this._feelHeat(dt, sea === 'lava' ? planet.radius + SEA_LEVEL - rNow : -1, groundH);
    const surfaceR = planet.radius + groundH;
    // Going downhill the feet keep to the ground instead of skipping off it.
    const follow = a.grounded && a.vVel <= 0 ? 0.35 : 0;
    this._coyote = Math.max(0, this._coyote - dt);
    if (rNow <= surfaceR + follow) {
      const fall = a.vVel;
      a.position.addScaledVector(a.up, surfaceR - rNow);
      if (!a.grounded && fall < -4 && !this.swimming) {
        this.game.events.emit('onfoot:step', Math.min(1, -fall / 10));
        this.game.events.emit('onfoot:landed', -fall);
      }
      a.grounded = true;
      a.vVel = 0;
      this._coyote = 0.1;
    } else {
      a.grounded = false;
    }
    if (w.jump && this._coyote > 0 && !this.swimming && !this._jumpHeld) {
      a.vVel = JUMP_SPEED;
      a.grounded = false;
      this._coyote = 0;
    }
    this._jumpHeld = w.jump;

    // Head under? (drives breath + the underwater overlay)
    const eyeR = this._tmp.copy(a.position).sub(center).length() + EYE_HEIGHT;
    this.eyeUnder = this.swimming && hasOcean && eyeR < seaLevel - 0.1;
  }

  /**
   * Hold jump in the air to fly: burns fuel, which comes back on the ground.
   * @returns {boolean} whether the jets are lit
   */
  _burn(dt, w) {
    const a = this.avatar;
    if (a.grounded) {
      this._jetReady = false;
      this.fuel = Math.min(1, this.fuel + dt / 1.6);
    } else if (!w.jump) {
      this._jetReady = true; // let go once since the jump
      this.fuel = Math.min(1, this.fuel + dt / 9);
    } else if (a.vVel < 1.5) {
      this._jetReady = true; // or kept holding past the top of it
    }
    const lit = w.jump && this._jetReady && !a.grounded && this.fuel > (this.jet > 0 ? 0 : 0.06);
    if (lit) this.fuel = Math.max(0, this.fuel - dt / JET_SECONDS);
    this.jet = lit ? 1 : 0;
    return lit;
  }

  /** Everything people have put up around here. */
  _built() {
    const { settlements, camps } = this.game;
    const camp = camps?.colliders ?? [];
    return camp.length ? [...(settlements?.colliders ?? []), ...camp] : settlements?.colliders ?? [];
  }

  /** Turn the view towards a direction, by a share of the way. */
  lookAlong(dir, k) {
    const a = this.avatar;
    const up = dir.dot(a.up);
    this._tmp.copy(dir).addScaledVector(a.up, -up);
    if (this._tmp.lengthSq() < 1e-4) return;
    a.forward.lerp(this._tmp.normalize(), Math.min(1, k)).normalize();
    a.pitch = lerp(a.pitch, Math.asin(clamp(up, -1, 1)), Math.min(1, k));
  }

  /** Height of the highest roof, deck or step right under the feet, or -Infinity. */
  _floorUnder(feet) {
    let best = -Infinity;
    const { radius } = this.planet;
    for (const c of this._built()) {
      if (!c.box || c.dead) continue;
      const off = this._push.copy(this._local2).sub(c.local);
      const { box } = c;
      if (Math.abs(off.dot(box.ax)) > box.hx + 0.1 || Math.abs(off.dot(box.az)) > box.hz + 0.1) continue;
      const above = off.dot(this.avatar.up) - c.height;
      if (above < -STEP_UP - Math.max(0, -this.avatar.vVel) * 0.05) continue;
      best = Math.max(best, feet - above);
    }
    return Math.min(best, radius);
  }

  /** Push the avatar out of an upright box through its nearest side. */
  _leaveBox({ local, box, r, height }) {
    const a = this.avatar;
    const off = this._push.copy(this._local2).sub(local);
    const rise = off.dot(a.up);
    if (off.lengthSq() > (r + 2) ** 2 + height * height || rise > height - STEP_UP || rise < (box.under ?? -400)) return;
    const x = off.dot(box.ax);
    const z = off.dot(box.az);
    const ox = box.hx + AVATAR_RADIUS - Math.abs(x);
    const oz = box.hz + AVATAR_RADIUS - Math.abs(z);
    if (ox <= 0 || oz <= 0) return;
    const out = ox < oz ? this._swim.copy(box.ax).multiplyScalar(Math.sign(x) || 1) : this._swim.copy(box.az).multiplyScalar(Math.sign(z) || 1);
    a.position.addScaledVector(out, Math.min(ox, oz));
    const into = a.velocity.dot(out);
    if (into < 0) a.velocity.addScaledVector(out, -into);
    this._local2.copy(a.position).sub(this.planet.group.position);
  }

  _updateBody(dt) {
    const a = this.avatar;
    this.explorer.update(dt, {
      position: a.position, up: a.up, velocity: a.velocity, look: a.forward,
      grounded: a.grounded || this._coyote > 0, swimming: this.swimming, under: this.eyeUnder,
      jet: this.jet, fall: a.vVel, visible: !this.firstPerson || !!this.cinema, faceLook: (this.game.fight.out > 0.2 || !!this.cinema) && !this.swimming,
      pose: (e) => this.game.fight.dress(e),
    });
    if (this.explorer.stepped && !this.swimming) this.game.events.emit('onfoot:step', a.velocity.length() / 16);
  }

  _updateCamera(dt) {
    const cam = this.game.engine.camera;
    const a = this.avatar;
    const center = this.planet.group.position;
    this._right.crossVectors(a.forward, a.up).normalize();
    this._look.copy(a.forward).applyAxisAngle(this._right, a.pitch).normalize();

    // The camera rides over bumps smoothly while the feet follow every one.
    const feet = this._tmp.copy(a.position).sub(center).length();
    this._camRadius = this._camRadius === null ? feet : lerp(this._camRadius, feet, damp(a.grounded ? 12 : 25, dt));
    const lift = this._camRadius - feet;

    if (this.firstPerson) {
      this._eye.copy(a.position).addScaledVector(a.up, EYE_HEIGHT + lift);
    } else {
      const pivot = this._push.copy(a.position).addScaledVector(a.up, PIVOT_HEIGHT + lift);
      const shoulder = SHOULDER * clamp(this._boom / BOOM, 0.35, 1) + 0.24 * this.game.fight.zoom;
      pivot.addScaledVector(this._right, shoulder);
      const clear = this._clearBoom(pivot);
      // Snap in so nothing ever blocks the view; drift back out.
      this._boom = clear < this._boom ? clear : lerp(this._boom, clear, damp(4, dt));
      this._eye.copy(pivot).addScaledVector(this._look, -this._boom);
      this._liftAboveGround(this._eye);
    }

    if (this.cinema) { this.cinema(dt, cam, a); return; }
    cam.position.copy(this._eye);
    cam.up.copy(a.up);
    cam.lookAt(this._lookTarget.copy(this._eye).add(this._look));

    const rush = clamp((a.velocity.length() - RUN_SPEED) / (SPRINT_SPEED - RUN_SPEED), 0, 1);
    const targetFov = (this.firstPerson ? 70 : 58) + rush * 7 - this.game.fight.zoom * 13;
    if (Math.abs(cam.fov - targetFov) > 0.05) {
      cam.fov = lerp(cam.fov, targetFov, damp(5, dt));
      cam.updateProjectionMatrix();
    }
  }

  /** How far back from `pivot` the camera can go before a trunk, rock or hull. */
  _clearBoom(pivot) {
    const a = this.avatar;
    const center = this.planet.group.position;
    let reach = BOOM * (1 - 0.45 * this.game.fight.zoom);
    const back = this._swim.copy(this._look).negate();
    const flat = Math.hypot(back.dot(a.forward), back.dot(this._right));
    const block = (at, r, height) => {
      // Crossing of the boom with an upright cylinder, seen from above.
      const off = this._local2.subVectors(at, pivot);
      const rise = off.dot(a.up);
      off.addScaledVector(a.up, -rise);
      const along = (off.dot(back)) / Math.max(flat, 1e-3);
      if (along < 0 || along > reach * flat + r) return;
      const miss2 = off.lengthSq() - along * along;
      if (miss2 > r * r) return;
      const hit = (along - Math.sqrt(r * r - miss2)) / Math.max(flat, 1e-3);
      if (hit <= 0.2 || hit > reach) return;
      if (back.dot(a.up) * hit > rise + height) return; // passes over the top
      reach = hit;
    };
    for (const list of [this.scatter?.colliders, this.game.vegetation?.colliders]) {
      for (const c of list ?? []) {
        if (c.dead) continue;
        this._tmp.copy(c.local).add(center);
        if (this._tmp.distanceToSquared(pivot) > 120) continue;
        block(this._tmp, c.r + 0.25, c.r > 0.7 ? c.r * 1.3 : 12);
      }
    }
    for (const c of this._built()) {
      if (c.person) continue;
      this._tmp.copy(c.local).add(center);
      if (this._tmp.distanceToSquared(pivot) > (c.r + BOOM + 1) ** 2) continue;
      if (c.box) reach = Math.min(reach, this._boxHit(pivot, back, this._tmp, c, reach));
      else block(this._tmp, c.r + 0.25, c.height ?? 12);
    }
    const ship = this.game.player;
    const d = this._tmp.subVectors(ship.position, pivot);
    const along = d.dot(back);
    if (along > 0) {
      const miss2 = d.lengthSq() - along * along;
      const r = ship.radius * 0.8;
      if (miss2 < r * r && d.lengthSq() > r * r) reach = Math.min(reach, Math.max(0.6, along - Math.sqrt(r * r - miss2)));
    }
    return Math.max(0.6, reach);
  }

  /** Distance along `dir` from `from` to an upright box centred at `centre`. */
  _boxHit(from, dir, centre, { box, height }, reach) {
    const off = this._local2.subVectors(from, centre);
    let enter = 0;
    let leave = reach;
    for (const [axis, half] of [[box.ax, box.hx + 0.25], [box.az, box.hz + 0.25]]) {
      const o = off.dot(axis);
      const d = dir.dot(axis);
      if (Math.abs(d) < 1e-5) {
        if (Math.abs(o) > half) return reach;
        continue;
      }
      const t0 = (-Math.sign(d) * half - o) / d;
      const t1 = (Math.sign(d) * half - o) / d;
      enter = Math.max(enter, t0);
      leave = Math.min(leave, t1);
      if (enter > leave) return reach;
    }
    if (enter <= 0.05) return reach; // already against it
    const up = this.avatar.up;
    return off.dot(up) + dir.dot(up) * enter > height ? reach : enter;
  }

  _liftAboveGround(point) {
    const { planet } = this;
    const out = this._tmp.copy(point).sub(planet.group.position);
    const r = out.length();
    out.divideScalar(r);
    const ground = planet.radius + planet.sampler.height(out.x, out.y, out.z) + CAMERA_CLEARANCE;
    if (r < ground) point.addScaledVector(out, ground - r);
    // At the surface the camera stays clearly above it or clearly below.
    if (planet.descriptor.hasOcean && !this.eyeUnder) {
      const sea = planet.radius + 0.5 + 0.35;
      const now = Math.max(r, ground);
      if (now < sea) point.addScaledVector(out, sea - now);
    }
  }

  _emitPrompt(text) {
    if (text === this._prompt) return;
    this._prompt = text;
    this.game.events.emit('onfoot:prompt', text);
  }
}
