/**
 * Unified input system.
 *
 * All control sources (keyboard, mouse, and the on-screen touch controls)
 * write into one normalized control-state object that gameplay systems read.
 * The flight model never knows *how* the player is steering.
 *
 * Control-state semantics (all axes in [-1, 1]):
 *   pitch    +1 = nose up
 *   yaw      +1 = nose right
 *   roll     +1 = roll right (clockwise from the pilot's seat)
 *   throttle +1 = full forward thrust, -1 = full reverse
 *   strafeX  +1 = thrust right
 *   strafeY  +1 = thrust up
 *   boost    afterburner engaged
 *   brake    flight-assist braking (bleeds velocity quickly)
 *   fire     trigger held
 */
export class Input {
  constructor() {
    this.state = {
      pitch: 0,
      yaw: 0,
      roll: 0,
      throttle: 0,
      strafeX: 0,
      strafeY: 0,
      boost: false,
      brake: false,
      fire: false,
    };

    /**
     * On-foot control state, populated only in 'foot' mode.
     *   moveX +1 = step right, moveZ +1 = step forward
     *   lookX +1 = turn right, lookY +1 = look down (rate, joystick-style)
     *   jump/sprint = held
     */
    this.walk = {
      moveX: 0,
      moveZ: 0,
      lookX: 0,
      lookY: 0,
      turnX: 0, // captured mouse movement this frame, pixels
      turnY: 0,
      jump: false,
      sprint: false,
    };

    /** Active control context, mirrors game.mode: 'flight' | 'foot'. */
    this.mode = 'flight';

    /** Edge-triggered "interact / mine / board / disembark" press. */
    this.interactQueued = false;

    /** Edge-triggered "hail the outpost / open trade" press. */
    this.tradeQueued = false;

    /** Edge-triggered anti-missile countermeasure press. */
    this.counterQueued = false;

    /** Edge-triggered warp engage + cycle-target presses. */
    this.warpQueued = false;
    this.warpCycleQueued = false;

    /** Edge-triggered auto-land toggle press. */
    this.landQueued = false;

    /** Edge-triggered fleet launch/recall press. */
    this.fleetQueued = false;

    /** Edge-triggered fleet focus-fire command press. */
    this.fleetFocusQueued = false;

    /** Edge-triggered first/third-person toggle while on foot. */
    this.viewQueued = false;
    this.torchQueued = false;

    /**
     * Mouse look on foot. While the pointer is locked to the game, movement
     * is added up here (pixels) and turns the view directly. Without the lock
     * (refused, or released with Escape) the cursor steers by its position.
     */
    this.lookDelta = { x: 0, y: 0 };
    /** Element to capture the mouse on while on foot; a click re-captures. */
    this.lockTarget = null;
    /** A menu has the mouse: playing on must not take it back. */
    this.menuOpen = false;

    /** Keys currently held, by KeyboardEvent.code. */
    this.keys = new Set();

    /**
     * Mouse steering vector, normalized to [-1, 1] from screen center, plus
     * the raw pixel position (px/py) for cursor-aimed weapons.
     */
    this.mouse = { x: 0, y: 0, px: 0, py: 0, active: false, buttons: 0 };

    /**
     * Virtual axes written by the touch UI. When a virtual source is active
     * it takes priority over mouse steering for that axis group.
     */
    this.virtual = {
      steer: { x: 0, y: 0, active: false },
      throttle: { value: 0, active: false },
      roll: { value: 0, active: false },
      boost: false,
      fire: false,
      // On-foot virtual axes (written by TouchControls in foot mode).
      walk: { x: 0, y: 0, active: false },
      look: { x: 0, y: 0, active: false },
      jump: false,
    };

    /** True once any touch input has been seen (drives UI layout). */
    this.touchActive = false;

    /** Extra single-shot actions keyed by name, consumed by systems. */
    this.actionQueue = [];

    this._onKeyDown = this._onKeyDown.bind(this);
    this._onKeyUp = this._onKeyUp.bind(this);
    this._onPointerMove = this._onPointerMove.bind(this);
    this._onPointerDown = this._onPointerDown.bind(this);
    this._onPointerUp = this._onPointerUp.bind(this);
    // The right button aims.
    window.addEventListener('contextmenu', (e) => { if (this.mode === 'foot' && !this.menuOpen) e.preventDefault(); });
    this._onBlur = this._onBlur.bind(this);

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('blur', this._onBlur);
  }

  dispose() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('pointerdown', this._onPointerDown);
    window.removeEventListener('pointerup', this._onPointerUp);
    window.removeEventListener('blur', this._onBlur);
  }

  _onKeyDown(e) {
    // Don't fight the browser for shortcuts like cmd/ctrl combos.
    if (e.metaKey || e.ctrlKey) return;
    this.keys.add(e.code);
    if (e.code === 'Space') e.preventDefault();
    // Any key takes the mouse back, should the first try have been refused.
    if (this.mode === 'foot' && this.lockTarget && !e.repeat && !this.menuOpen && !/Escape|KeyT|KeyM|Tab/.test(e.code)) this.lockPointer();
    // Context action (interact / mine / board / disembark) — edge-triggered,
    // ignore auto-repeat so a held key fires once.
    if (e.code === 'KeyE' && !e.repeat) this.interactQueued = true;
    // Hail the outpost exchange (open the shop).
    if (e.code === 'KeyT' && !e.repeat) this.tradeQueued = true;
    // Anti-missile countermeasure.
    if (e.code === 'KeyC' && !e.repeat) this.counterQueued = true;
    // Warp: engage (J) + cycle destination (B).
    if (e.code === 'KeyJ' && !e.repeat) this.warpQueued = true;
    if (e.code === 'KeyB' && !e.repeat) this.warpCycleQueued = true;
    // Auto-land toggle.
    if (e.code === 'KeyL' && !e.repeat) this.landQueued = true;
    // Fleet launch/recall.
    if (e.code === 'KeyG' && !e.repeat) this.fleetQueued = true;
    // Fleet focus-fire: order escorts onto your current target.
    if (e.code === 'KeyF' && !e.repeat && this.mode === 'foot') this.torchQueued = true;
    if (e.code === 'KeyH' && !e.repeat && this.mode === 'foot') this.callQueued = true;
    if (e.code === 'KeyV' && !e.repeat) {
      if (this.mode === 'foot') this.viewQueued = true;
      else this.fleetFocusQueued = true;
    }
  }

  _onKeyUp(e) {
    this.keys.delete(e.code);
  }

  _onPointerMove(e) {
    if (e.pointerType === 'touch') return; // touch is handled by TouchControls
    if (document.pointerLockElement) {
      this.lookDelta.x += e.movementX;
      this.lookDelta.y += e.movementY;
      return;
    }
    const cx = window.innerWidth / 2;
    const cy = window.innerHeight / 2;
    const radius = Math.min(window.innerWidth, window.innerHeight) * 0.42;
    this.mouse.x = clampAxis((e.clientX - cx) / radius);
    this.mouse.y = clampAxis((e.clientY - cy) / radius);
    this.mouse.px = e.clientX;
    this.mouse.py = e.clientY;
    this.mouse.active = true;
  }

  _onPointerDown(e) {
    if (e.pointerType === 'touch') {
      this.touchActive = true;
      return;
    }
    this.mouse.buttons |= 1 << e.button;
    if (this.mode === 'foot' && e.target === this.lockTarget && !this.menuOpen) this.lockPointer();
  }

  _onPointerUp(e) {
    if (e.pointerType === 'touch') return;
    this.mouse.buttons &= ~(1 << e.button);
  }

  _onBlur() {
    // Losing focus mid-flight must never leave thrust or fire latched on.
    this.keys.clear();
    this.mouse.buttons = 0;
  }

  /** Queue a named one-shot action (used by UI buttons, e.g. 'respawn'). */
  pushAction(name) {
    this.actionQueue.push(name);
  }

  /** Consume the edge-triggered interact press (true once per press). */
  consumeInteract() {
    const v = this.interactQueued;
    this.interactQueued = false;
    return v;
  }

  /** Consume a press of "call the bike / sound the horn". */
  consumeCall() {
    const v = this.callQueued;
    this.callQueued = false;
    return v;
  }

  /** Capture the mouse for looking around (call soon after a key or click). */
  lockPointer(element = this.lockTarget) {
    this.lockTarget = element;
    if (this.touchActive || !element?.requestPointerLock || document.pointerLockElement) return;
    // A refusal is fine: the cursor then steers the view by its position.
    try {
      element.requestPointerLock()?.catch?.(() => {});
    } catch { /* refused */ }
  }

  /** Let go of the mouse for a menu; a click on the game takes it back. */
  freePointer() {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  releasePointer() {
    this.lockTarget = null;
    this.freePointer();
  }

  /** Consume the edge-triggered torch switch. */
  consumeTorch() {
    const t = this.torchQueued;
    this.torchQueued = false;
    return t;
  }

  /** Consume the edge-triggered view toggle. */
  consumeView() {
    const v = this.viewQueued;
    this.viewQueued = false;
    return v;
  }

  /** Consume the edge-triggered trade/hail press (true once per press). */
  consumeTrade() {
    const v = this.tradeQueued;
    this.tradeQueued = false;
    return v;
  }

  /** Consume the edge-triggered countermeasure press (true once per press). */
  consumeCounter() {
    const v = this.counterQueued;
    this.counterQueued = false;
    return v;
  }

  /** Consume the edge-triggered warp-engage press. */
  consumeWarp() {
    const v = this.warpQueued;
    this.warpQueued = false;
    return v;
  }

  /** Consume the edge-triggered warp-cycle-target press. */
  consumeWarpCycle() {
    const v = this.warpCycleQueued;
    this.warpCycleQueued = false;
    return v;
  }

  /** Consume the edge-triggered auto-land press. */
  consumeLand() {
    const v = this.landQueued;
    this.landQueued = false;
    return v;
  }

  /** Consume the edge-triggered fleet launch/recall press. */
  consumeFleet() {
    const v = this.fleetQueued;
    this.fleetQueued = false;
    return v;
  }

  /** Consume the edge-triggered fleet focus-fire press. */
  consumeFleetFocus() {
    const v = this.fleetFocusQueued;
    this.fleetFocusQueued = false;
    return v;
  }

  /** Drain and return queued one-shot actions. */
  drainActions() {
    const actions = this.actionQueue;
    this.actionQueue = [];
    return actions;
  }

  /**
   * Recompute the merged control state. Called once per frame before any
   * gameplay system updates.
   */
  update() {
    const s = this.state;
    const k = this.keys;
    const v = this.virtual;

    if (this.mode === 'foot') {
      this._updateWalk();
      // Suppress flight outputs so a parked ship never twitches or fires.
      s.pitch = s.yaw = s.roll = s.throttle = s.strafeX = s.strafeY = 0;
      s.boost = s.brake = s.fire = false;
      return;
    }

    // --- Steering (pitch / yaw) ---
    let pitch = 0;
    let yaw = 0;
    if (v.steer.active) {
      yaw = v.steer.x;
      pitch = -v.steer.y; // stick up (negative y) = nose up
    } else if (this.mouse.active) {
      yaw = applyResponse(this.mouse.x);
      pitch = -applyResponse(this.mouse.y);
    }
    // Keyboard steering overrides/adds for players who prefer keys.
    if (k.has('ArrowUp')) pitch = 1;
    if (k.has('ArrowDown')) pitch = -1;
    if (k.has('ArrowLeft')) yaw = -1;
    if (k.has('ArrowRight')) yaw = 1;
    s.pitch = clampAxis(pitch);
    s.yaw = clampAxis(yaw);

    // --- Roll ---
    let roll = 0;
    if (v.roll.active) roll = v.roll.value;
    if (k.has('KeyA')) roll -= 1;
    if (k.has('KeyD')) roll += 1;
    s.roll = clampAxis(roll);

    // --- Throttle ---
    let throttle = 0;
    if (v.throttle.active) throttle = v.throttle.value;
    if (k.has('KeyW')) throttle = 1;
    if (k.has('KeyS')) throttle = -1;
    s.throttle = clampAxis(throttle);

    // --- Strafe ---
    let strafeX = 0;
    let strafeY = 0;
    if (k.has('KeyQ')) strafeX -= 1;
    if (k.has('KeyE')) strafeX += 1;
    if (k.has('KeyR')) strafeY += 1;
    if (k.has('KeyF')) strafeY -= 1;
    s.strafeX = clampAxis(strafeX);
    s.strafeY = clampAxis(strafeY);

    // --- Buttons ---
    s.boost = v.boost || k.has('ShiftLeft') || k.has('ShiftRight');
    s.brake = k.has('KeyX');
    s.fire = v.fire || k.has('Space') || (this.mouse.buttons & 1) !== 0;
  }

  /** Merge the on-foot control state from keyboard, mouse and touch. */
  _updateWalk() {
    const w = this.walk;
    const k = this.keys;
    const v = this.virtual;

    // --- Movement (WASD / left touch stick) ---
    let mx = 0;
    let mz = 0;
    if (v.walk.active) {
      mx = v.walk.x;
      mz = -v.walk.y; // stick up (negative y) = forward
    }
    if (k.has('KeyW')) mz = 1;
    if (k.has('KeyS')) mz = -1;
    if (k.has('KeyA')) mx = -1;
    if (k.has('KeyD')) mx = 1;
    w.moveX = clampAxis(mx);
    w.moveZ = clampAxis(mz);

    // --- Look (mouse-as-rate / right touch stick / arrow keys) ---
    let lx = 0;
    let ly = 0;
    if (v.look.active) {
      lx = v.look.x;
      ly = v.look.y;
    } else if (this.mouse.active && !document.pointerLockElement) {
      lx = applyResponse(this.mouse.x);
      ly = applyResponse(this.mouse.y);
    }
    w.turnX = this.lookDelta.x;
    w.turnY = this.lookDelta.y;
    this.lookDelta.x = this.lookDelta.y = 0;
    if (k.has('ArrowLeft')) lx = -1;
    if (k.has('ArrowRight')) lx = 1;
    if (k.has('ArrowUp')) ly = -1;
    if (k.has('ArrowDown')) ly = 1;
    w.lookX = clampAxis(lx);
    w.lookY = clampAxis(ly);

    w.jump = v.jump || k.has('Space');
    // On touch, pushing the stick all the way breaks into a sprint.
    w.sprint = k.has('ShiftLeft') || k.has('ShiftRight')
      || (v.walk.active && Math.hypot(v.walk.x, v.walk.y) > 0.97);
  }
}

/** Clamp an axis value into [-1, 1]. */
function clampAxis(x) {
  return x < -1 ? -1 : x > 1 ? 1 : x;
}

/**
 * Dead-zone + soft quadratic response for mouse steering so the ship flies
 * straight when the cursor rests near the center of the screen.
 */
function applyResponse(x) {
  const dead = 0.06;
  const a = Math.abs(x);
  if (a < dead) return 0;
  const t = Math.min(1, (a - dead) / (1 - dead));
  return Math.sign(x) * t * t * (3 - 2 * t); // smooth ramp to full deflection
}
