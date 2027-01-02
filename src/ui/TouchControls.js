/**
 * Touch flight controls.
 *
 * Two dynamic virtual sticks plus FIRE/BOOST buttons:
 *  - Left half of the screen: steering stick (pitch/yaw). The stick spawns
 *    where the thumb lands — no reaching for a fixed widget.
 *  - Right half: thrust stick (vertical = throttle, horizontal = roll).
 *  - Both sticks spring back to neutral on release.
 *
 * The layer stays hidden until the first touch, so desktop players never
 * see phantom buttons. Only buttons that would do something right now are
 * shown: the class names set in `update` say what the moment allows.
 */
/** What the round button says for what the prompt offers. */
const USE_LABELS = { Disembark: 'Exit', Keep: 'Talk', Browse: 'Shop', Hand: 'Give', Recover: 'Take', Open: 'Open' };

export class TouchControls {
  /** @param {import('../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;
    this.input = game.input;

    const root = document.getElementById('ui-root');
    this.layer = document.createElement('div');
    this.layer.className = 'touch-layer';
    this.layer.innerHTML = `
      <div class="touch-zone left" data-zone="steer"></div>
      <div class="touch-zone right" data-zone="thrust"></div>
      <div class="touch-stick" data-stick="steer"><div class="knob"></div></div>
      <div class="touch-stick" data-stick="thrust"><div class="knob"></div></div>
      <button class="touch-btn fire" data-btn="fire">Fire</button>
      <button class="touch-btn boost" data-btn="boost">Boost</button>
      <button class="touch-btn counter" data-btn="counter">Defend</button>
      <button class="touch-btn navcycle" data-btn="navcycle">Nav ▸</button>
      <button class="touch-btn warp" data-btn="warp">Warp</button>
      <button class="touch-btn land" data-btn="land">Land</button>
      <button class="touch-btn fleet" data-btn="fleet">Deploy</button>
      <button class="touch-btn focus" data-btn="focus">Focus</button>
      <button class="touch-btn interact" data-btn="interact">Use</button>
      <button class="touch-btn jump" data-btn="jump">Jump</button>
      <button class="touch-btn torch" data-btn="torch">Light</button>
      <button class="touch-btn view" data-btn="view">View</button>
      <button class="touch-btn call" data-btn="call">Bike</button>
    `;
    root.appendChild(this.layer);

    this._use = this.layer.querySelector('[data-btn="interact"]');
    this._prompt = '';
    game.events.on('onfoot:prompt', (text) => { this._prompt = text; });

    // Switch the touch layer between flight and on-foot button sets.
    game.events.on('onfoot:entered', () => this.layer.classList.add('foot'));
    game.events.on('onfoot:left', () => this.layer.classList.remove('foot'));

    this.sticks = {
      steer: {
        zone: this.layer.querySelector('[data-zone="steer"]'),
        el: this.layer.querySelector('[data-stick="steer"]'),
        knob: this.layer.querySelector('[data-stick="steer"] .knob'),
        pointerId: null,
        cx: 0,
        cy: 0,
      },
      thrust: {
        zone: this.layer.querySelector('[data-zone="thrust"]'),
        el: this.layer.querySelector('[data-stick="thrust"]'),
        knob: this.layer.querySelector('[data-stick="thrust"] .knob'),
        pointerId: null,
        cx: 0,
        cy: 0,
      },
    };

    this.stickRadius = 46; // px of knob travel

    // Reveal touch UI on first touch anywhere.
    window.addEventListener(
      'pointerdown',
      (e) => {
        if (e.pointerType !== 'touch') return;
        this.layer.classList.add('enabled');
        root.classList.add('touch');
      },
      { once: false },
    );

    for (const name of ['steer', 'thrust']) {
      const stick = this.sticks[name];
      stick.zone.addEventListener('pointerdown', (e) => this._stickDown(name, e));
      stick.zone.addEventListener('pointermove', (e) => this._stickMove(name, e));
      stick.zone.addEventListener('pointerup', (e) => this._stickUp(name, e));
      stick.zone.addEventListener('pointercancel', (e) => this._stickUp(name, e));
    }

    // Held buttons (flight: fire/boost; foot: jump) toggle a virtual flag.
    for (const btnName of ['fire', 'boost', 'jump']) {
      const btn = this.layer.querySelector(`[data-btn="${btnName}"]`);
      const set = (value) => {
        this.input.virtual[btnName] = value;
        btn.classList.toggle('held', value);
      };
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        btn.setPointerCapture(e.pointerId);
        set(true);
      });
      btn.addEventListener('pointerup', () => set(false));
      btn.addEventListener('pointercancel', () => set(false));
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    // Edge-triggered buttons.
    for (const [name, flag] of [
      ['interact', 'interactQueued'], ['counter', 'counterQueued'],
      ['warp', 'warpQueued'], ['navcycle', 'warpCycleQueued'],
      ['land', 'landQueued'], ['fleet', 'fleetQueued'],
      ['focus', 'fleetFocusQueued'], ['torch', 'torchQueued'], ['view', 'viewQueued'], ['call', 'callQueued'],
    ]) {
      const btn = this.layer.querySelector(`[data-btn="${name}"]`);
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.input[flag] = true;
        btn.classList.add('held');
      });
      const release = () => btn.classList.remove('held');
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('contextmenu', (ev) => ev.preventDefault());
    }
  }

  update() {
    const { game, layer } = this;
    if (!layer.classList.contains('enabled')) return;
    const ctx = game.universe?.playerContext ?? {};
    const show = (name, on) => layer.classList.toggle(name, !!on);
    const driving = !!game.onfoot?.driving.car;
    if (driving !== this._driving) {
      this._driving = driving;
      layer.querySelector('[data-btn="jump"]').textContent = driving ? 'Lift' : 'Jump';
      layer.classList.toggle('driving', driving);
      document.body.classList.toggle('in-car', driving);
    }
    const verb = this._prompt.split('— ')[1]?.split(' ')[0];
    show('can-use', verb);
    const label = verb === 'Get' ? this._prompt.match(/Get (in|out)/)?.[0] ?? 'Get in' : USE_LABELS[verb] ?? verb ?? 'Use';
    if (this._use.textContent !== label) this._use.textContent = label;
    show('in-space', !ctx.inAtmosphere && !ctx.grounded);
    show('can-land', game.landing?.eligible || game.landing?.active);
    show('has-hangar', game.fleet?.hangar > 0);
    show('has-wing', game.fleet?.escorts.length);
    show('in-danger', game.enemies?.enemies.some((e) => e.position.distanceToSquared(game.player.position) < 4000 ** 2));
  }

  _stickDown(name, e) {
    if (e.pointerType !== 'touch') return;
    const stick = this.sticks[name];
    if (stick.pointerId !== null) return;
    stick.pointerId = e.pointerId;
    stick.zone.setPointerCapture(e.pointerId);
    stick.cx = e.clientX;
    stick.cy = e.clientY;
    stick.el.style.left = `${e.clientX - 55}px`;
    stick.el.style.top = `${e.clientY - 55}px`;
    stick.el.classList.add('visible');
    this._applyStick(name, 0, 0);
  }

  _stickMove(name, e) {
    const stick = this.sticks[name];
    if (stick.pointerId !== e.pointerId) return;
    let dx = (e.clientX - stick.cx) / this.stickRadius;
    let dy = (e.clientY - stick.cy) / this.stickRadius;
    const len = Math.hypot(dx, dy);
    if (len > 1) {
      dx /= len;
      dy /= len;
    }
    this._applyStick(name, dx, dy);
    stick.knob.style.transform =
      `translate(${dx * this.stickRadius}px, ${dy * this.stickRadius}px)`;
  }

  _stickUp(name, e) {
    const stick = this.sticks[name];
    if (stick.pointerId !== e.pointerId) return;
    stick.pointerId = null;
    stick.el.classList.remove('visible');
    stick.knob.style.transform = 'translate(0, 0)';
    this._releaseStick(name);
  }

  _applyStick(name, x, y) {
    const v = this.input.virtual;
    const foot = this.game.mode === 'onfoot';
    if (name === 'steer') {
      if (foot) {
        // Left stick = walk (x strafe, y forward/back).
        v.walk.x = x;
        v.walk.y = y;
        v.walk.active = true;
      } else {
        v.steer.x = x;
        v.steer.y = y;
        v.steer.active = true;
      }
    } else if (foot) {
      // Right stick = look (yaw/pitch).
      v.look.x = x;
      v.look.y = y;
      v.look.active = true;
    } else {
      v.throttle.value = -y; // drag up = thrust forward
      v.throttle.active = true;
      v.roll.value = x;
      v.roll.active = true;
    }
  }

  _releaseStick(name) {
    const v = this.input.virtual;
    if (name === 'steer') {
      v.steer.x = 0;
      v.steer.y = 0;
      v.steer.active = false;
      v.walk.x = 0;
      v.walk.y = 0;
      v.walk.active = false;
    } else {
      v.throttle.value = 0;
      v.throttle.active = false;
      v.roll.value = 0;
      v.roll.active = false;
      v.look.x = 0;
      v.look.y = 0;
      v.look.active = false;
    }
  }
}
