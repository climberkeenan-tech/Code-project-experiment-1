import * as THREE from 'three';
import { findRoute } from '../world/city/routes.js';

/**
 * What the screen shows in a city and at the wheel: the map with the way to
 * the target, speed, the Wardens' stars, the task in hand and where it leads.
 */

const SPAN = 1000; // metres across the drawn map
const PX = 1.15; // its pixels per metre
const VIEW = { foot: 105, drive: 165 }; // metres from the middle to the rim
const NTH = ['1st', '2nd', '3rd', '4th'];
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();

export class CityHud {
  /** @param {import('../core/Game.js').Game} game @param {import('./HUD.js').HUD} hud */
  constructor(game, hud) {
    this.game = game;
    this.hud = hud;
    const el = this.el = document.createElement('div');
    el.className = 'city-hud';
    el.innerHTML = `
      <div class="ch-stars" data-c="stars">${'<span>★</span>'.repeat(5)}<i data-c="why"></i></div>
      <div class="ch-map"><canvas data-c="map" width="352" height="352"></canvas><b data-c="north">N</b></div>
      <div class="ch-drive" data-c="drive">
        <div class="ch-speed"><span data-c="kmh">0</span><small>km/h</small></div>
        <div class="ch-car" data-c="car"></div>
        <div class="ch-wear"><div data-c="wear"></div></div>
      </div>
      <div class="ch-place" data-c="place"><b></b><small></small></div>
      <div class="ch-count" data-c="count"></div>
      <div class="ch-aim" data-c="aim"><span></span><b></b></div>
      <div class="ch-hold" data-c="hold"><span>Boxed in</span><div><i></i></div></div>
    `;
    hud.el.append(el);
    const task = this.taskEl = document.createElement('div');
    task.className = 'hud-goal city-task';
    task.innerHTML = '<span class="hud-label">City</span><b></b><i></i><div class="ch-timer"><div></div></div>';
    hud.el.querySelector('.hud-left').prepend(task);
    this.c = {};
    for (const n of el.querySelectorAll('[data-c]')) this.c[n.dataset.c] = n;
    this.ctx = this.c.map.getContext('2d');
    this.route = [];
    this.time = 0;
    this._was = {};
    const on = (name, fn) => game.events.on(name, fn);
    // The story's task shows whenever no city job is on.
    on('city:task', (t) => { this.job = t; this._task(t ?? this.story ?? null); });
    on('story:task', (t) => { this.story = t; if (!this.job) this._task(t); });
    on('story:aim', (t) => { this.story = t; if (!this.job) this.task = t; });
    on('city:note', ({ title, sub = '' }) => hud.showBanner(title, sub, 3.2));
    on('city:paid', ({ amount, why }) => hud.toast(why, `+${amount.toLocaleString('en-US')} cr`));
    on('city:hint', (text) => { this.hint = text; });
    on('city:count', (n) => {
      const { count } = this.c;
      count.textContent = n;
      count.classList.remove('pop');
      void count.offsetWidth;
      count.classList.add('pop');
    });
    on('police:wanted', ({ stars, why }) => {
      this.c.why.textContent = why;
      this.c.stars.classList.remove('pop');
      void this.c.stars.offsetWidth;
      this.c.stars.classList.add('pop');
      if (stars === 1) hud.toast('The Wardens are looking for you', '', '#ff8f6b');
    });
    on('police:clear', ({ quiet }) => { if (!quiet) hud.showBanner('You lost them', 'The Wardens have called off the search', 2.6); });
    on('police:arrest', ({ fine, stolen }) => hud.showBanner('Pulled over', `Fined ${fine.toLocaleString('en-US')} cr${stolen ? ' and the vehicle is gone' : ''}`, 4));
    on('drive:entered', (car) => {
      el.classList.add('driving');
      this.c.car.textContent = car.spec.name;
      const touch = game.input.touchActive;
      if (this.taught?.has(car.spec.open)) return;
      (this.taught ??= new Set()).add(car.spec.open);
      hud.showBanner(car.spec.name, touch ? 'Left stick drives · hold Lift to fly' : 'W S drive · A D steer · hold Space to fly · Shift to drift or sink · V view', 6);
    });
    on('drive:left', () => el.classList.remove('driving'));
  }

  _task(t) {
    this.task = t;
    this.taskEl.classList.toggle('visible', !!t);
    if (!t) { this.route = []; return; }
    this.taskEl.children[0].textContent = { taxi: 'Cab', parcels: 'Courier', race: 'Race', wait: 'Cab', story: 'Mission' }[t.type] ?? 'City';
    this.taskEl.children[1].textContent = t.title;
    this.taskEl.children[2].textContent = t.hint ?? '';
    this._routeAt = 0;
  }

  /** The whole city, drawn once. */
  _draw(city) {
    const size = Math.round(SPAN * PX);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const g = canvas.getContext('2d');
    g.scale(PX, PX);
    g.translate(SPAN / 2, SPAN / 2);
    const { plan } = city;
    g.fillStyle = 'rgba(122,140,156,0.95)';
    for (const s of plan.streets) {
      if (s.alongX) g.fillRect(s.from, s.at - s.width / 2, s.to - s.from, s.width);
      else g.fillRect(s.at - s.width / 2, s.from, s.width, s.to - s.from);
    }
    for (const c of plan.crossings) g.fillRect(c.x - c.hx, c.z - c.hz, c.hx * 2, c.hz * 2);
    for (const b of plan.blocks) {
      g.fillStyle = b.kind === 'park' ? '#2c5238' : b.kind === 'plaza' ? '#3b4756' : b.kind === 'port' ? '#3a3f58' : '#1b2530';
      g.fillRect(b.x0, b.z0, b.x1 - b.x0, b.z1 - b.z0);
    }
    for (const b of plan.buildings) {
      const k = Math.min(1, (b.h ?? b.height ?? 20) / 200);
      g.fillStyle = `rgb(${38 + k * 52},${50 + k * 58},${62 + k * 66})`;
      g.fillRect(b.x - b.w / 2, b.z - b.d / 2, b.w, b.d);
    }
    return canvas;
  }

  update(dt) {
    const { game, c, el } = this;
    this.time += dt;
    const site = game.cities?.near;
    const city = site?.city?.ready ? site.city : null;
    const foot = game.mode === 'onfoot';
    const { driving } = game.onfoot;
    const here = foot && !!city;
    if (here !== this._here) { this._here = here; game.shop?.fab.classList.toggle('in-city', here); this.hud.el.classList.toggle('in-city', here); }
    el.classList.toggle('visible', here || (foot && !!driving.car));
    if (!foot) return;
    if (!!driving.car !== this._at) { this._at = !!driving.car; game.shop?.fab.classList.toggle('driving', this._at); }
    if (driving.car) {
      const kmh = Math.round(driving.speed * 3.6);
      if (kmh !== this._was.kmh) { this._was.kmh = kmh; c.kmh.textContent = kmh; }
      const wear = Math.round((1 - driving.car.dent) * 100);
      if (wear !== this._was.wear) { this._was.wear = wear; c.wear.style.width = `${wear}%`; c.wear.style.background = wear < 35 ? '#ff5d6c' : wear < 65 ? '#ffb454' : '#9dffb0'; }
      const alt = driving.flying && driving.height > 2 ? `${driving.car.spec.name} · ${Math.round(driving.height)} m up` : driving.car.spec.name;
      if (alt !== this._was.alt) { this._was.alt = alt; c.car.textContent = alt; }
    }
    if (!here) { c.aim.style.opacity = 0; c.stars.classList.remove('visible'); return; }

    // --- Stars ---
    const { police } = game;
    const { stars } = police;
    c.stars.classList.toggle('visible', stars > 0);
    c.stars.classList.toggle('search', stars > 0 && !!police.searching);
    if (stars !== this._was.stars) { this._was.stars = stars; [...c.stars.querySelectorAll('span')].forEach((s, i) => s.classList.toggle('on', i < stars)); }
    const hold = police.holding > 0.2 && stars ? Math.min(1, police.holding / 2.6) : 0;
    c.hold.style.opacity = hold ? 1 : 0;
    if (hold) c.hold.querySelector('i').style.width = `${hold * 100}%`;

    // --- Task ---
    const { task } = this;
    const timer = this.taskEl.lastElementChild;
    const timed = !!task?.total;
    timer.style.display = timed ? '' : 'none';
    if (timed) {
      const k = Math.max(0, task.left / task.total);
      timer.firstElementChild.style.width = `${k * 100}%`;
      timer.firstElementChild.style.background = k < 0.25 ? '#ff5d6c' : '#ffd479';
    }
    if (task?.type === 'race') {
      const text = `${NTH[(task.place ?? 1) - 1]}`;
      if (text !== this._was.place) { this._was.place = text; c.place.firstElementChild.textContent = text; }
      const clock = (task.clock ?? 0).toFixed(1);
      if (clock !== this._was.clock) { this._was.clock = clock; c.place.lastElementChild.textContent = `of ${task.of} · ${clock} s`; }
      if (this.taskEl.children[2].textContent !== task.hint) this.taskEl.children[2].textContent = task.hint;
    }
    c.place.classList.toggle('visible', task?.type === 'race');
    const hint = !game.onfoot._prompt || driving.car ? this.hint : null;
    if (hint !== this._was.hint) { this._was.hint = hint; if (hint) this.hud.setPrompt(hint); else this.hud.setPrompt(game.onfoot._prompt ?? ''); }

    this._aim(site, task);
    this._next = (this._next ?? 0) - dt;
    if (this._next <= 0) { this._next = 1 / 30; this._map(site, city, task, driving); }
  }

  /** Name and distance over the target, or an arrow at the rim of the screen. */
  _aim(site, task) {
    const { aim } = this.c;
    const t = task?.target;
    if (!t) { aim.style.opacity = 0; return; }
    const { camera } = this.game.engine;
    this.game.cities.position(site, _v, t.x, t.z, (t.h ?? 0) + (task.type === 'race' ? 8 : 5.5));
    const d = _v.distanceTo(camera.position);
    _w.copy(_v).project(camera);
    const behind = _v.sub(camera.position).dot(camera.getWorldDirection(new THREE.Vector3())) < 0;
    let x = _w.x;
    let y = -_w.y;
    if (behind) { x = -x; y = Math.abs(y) + 1; }
    const k = Math.max(Math.abs(x) / 0.9, Math.abs(y) / 0.8, 1);
    x /= k;
    y /= k;
    aim.style.opacity = task.type === 'race' && k === 1 ? 0 : 1;
    aim.style.transform = `translate(${((x + 1) / 2) * innerWidth}px, ${((y + 1) / 2) * innerHeight}px) translate(-50%, -50%)`;
    const text = `${Math.round(d)} m`;
    if (text !== this._was.aim) { this._was.aim = text; aim.lastElementChild.textContent = text; }
    aim.classList.toggle('off', k > 1);
  }

  _map(site, city, task, driving) {
    const { ctx } = this;
    if (this._site !== site) { this._site = site; this._image = this._draw(city); }
    const { me, traffic } = city;
    const S = this.c.map.width;
    const reach = driving.car ? VIEW.drive + Math.min(70, driving.speed * 1.2) : VIEW.foot;
    this._reach = (this._reach ?? reach) + (reach - (this._reach ?? reach)) * 0.06;
    const k = S / 2 / this._reach;
    const { forward } = this.game.onfoot.avatar;
    const yaw = Math.atan2(forward.dot(site.x), forward.dot(site.z));
    const turn = yaw + Math.PI;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, S, S);
    ctx.save();
    ctx.beginPath();
    ctx.arc(S / 2, S / 2, S / 2 - 3, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = '#16251c';
    ctx.fillRect(0, 0, S, S);
    ctx.translate(S / 2, S * 0.56);
    ctx.rotate(turn);
    ctx.scale(k, k);
    ctx.translate(-me.x, -me.z);
    ctx.drawImage(this._image, -SPAN / 2, -SPAN / 2, SPAN, SPAN);

    // The way to the target, worked out again now and then.
    const t = task?.target;
    if (t && task.type !== 'race') {
      if (this.time > (this._routeAt ?? 0)) { this._routeAt = this.time + 0.8; this.route = Math.hypot(t.x - me.x, t.z - me.z) < 45 ? [me, t] : findRoute(city.plan, me, t); }
      ctx.strokeStyle = '#ffc53d';
      ctx.lineWidth = 7 / Math.sqrt(k);
      ctx.lineJoin = ctx.lineCap = 'round';
      ctx.beginPath();
      this.route.forEach((p, i) => (i ? ctx.lineTo(p.x, p.z) : ctx.moveTo(me.x, me.z)));
      ctx.stroke();
    }
    const dot = (x, z, r, color, ring) => {
      // Whatever lies beyond the rim is shown on it.
      const dx = x - me.x;
      const dz = z - me.z;
      const d = Math.hypot(dx, dz);
      const far = this._reach * 0.9;
      if (d > far) { if (!ring) return; x = me.x + (dx / d) * far; z = me.z + (dz / d) * far; }
      ctx.beginPath();
      ctx.arc(x, z, r / k, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      if (ring) { ctx.lineWidth = 2.5 / k; ctx.strokeStyle = 'rgba(0,0,0,0.75)'; ctx.stroke(); }
    };
    for (const s of this.game.cityJobs.starts) if (!task) dot(s.x, s.z, 9, s.sky ? '#49b6ff' : '#ff4fa3', true);
    for (const c of traffic.extra ?? []) {
      if (c.police) dot(c.x, c.z, 9, Math.floor(this.time * 5 + c.lane) % 2 ? '#ff3b3b' : '#4a86ff', true);
      else if (c.race) dot(c.x, c.z, 7, '#ff9f43', true);
    }
    const { left } = driving;
    if (left && left.planet === site.planet) {
      const p = this.game.cities.locate(site, _v.copy(left.local).add(site.planet.group.position));
      dot(p.x, p.z, 7, '#9dffb0', true);
    }
    const ship = this.game.cities.locate(site, this.game.player.position);
    if (Math.hypot(ship.x, ship.z) < 1500) dot(ship.x, ship.z, 8, '#86e7ff', true);
    if (t) dot(t.x, t.z, 11, '#ffc53d', true);
    for (const m of this.extraDots ?? []) dot(m.x, m.z, 9, m.color, true);
    ctx.restore();

    // The player, always pointing up.
    ctx.save();
    ctx.translate(S / 2, S * 0.56);
    ctx.beginPath();
    ctx.moveTo(0, -15); ctx.lineTo(10, 11); ctx.lineTo(0, 5); ctx.lineTo(-10, 11);
    ctx.closePath();
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = 'rgba(0,0,0,0.8)';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fill();
    ctx.restore();
    // North is -z on the plan.
    const a = Math.atan2(-Math.cos(turn), Math.sin(turn));
    this.c.north.style.transform = `translate(${Math.cos(a) * 82}px, ${Math.sin(a) * 82}px)`;
  }
}
