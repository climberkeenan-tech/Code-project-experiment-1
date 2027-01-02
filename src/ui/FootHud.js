/**
 * On foot and in the story: crosshair, health and charge, hits, going down,
 * whoever leads the gang you are fighting, subtitles, and mission titles.
 */
export class FootHud {
  /** @param {import('../core/Game.js').Game} game @param {import('./HUD.js').HUD} hud */
  constructor(game, hud) {
    this.game = game;
    this.hud = hud;
    const el = this.el = document.createElement('div');
    el.className = 'foot-hud';
    el.innerHTML = `
      <div class="fh-red" data-f="red"></div>
      <div class="fh-bars"><i></i><i></i></div>
      <div class="fh-cross" data-f="cross"><u></u><u></u><u></u><u></u><s></s><em data-f="mark"></em></div>
      <div class="fh-body" data-f="body"><div class="fh-health"><div data-f="health"></div></div><div class="fh-cell" data-f="cell"></div></div>
      <div class="fh-boss" data-f="boss"><span></span><div><i></i></div></div>
      <div class="fh-say" data-f="say"><b></b><p></p></div>
      <div class="fh-skip" data-f="skip"></div>
      <div class="fh-card" data-f="card"><small></small><h2></h2><p></p></div>
      <div class="fh-black" data-f="black"><span>Knocked out</span></div>
    `;
    document.getElementById('ui-root').append(el);
    this.f = {};
    for (const n of el.querySelectorAll('[data-f]')) this.f[n.dataset.f] = n;
    this._was = {};
    this.f.skip.textContent = game.engine.isMobile ? 'Tap Use to go on' : 'E to go on';
    this.red = 0;
    this.cardFor = 0;
    const on = (n, fn) => game.events.on(n, fn);
    const again = (node, cls) => { node.classList.remove('hit', 'kill'); void node.offsetWidth; node.classList.add(cls); };
    on('gang:hit', ({ mine, head }) => { if (mine) { again(this.f.mark, 'hit'); game.audio?.playTone?.({ type: 'triangle', freq: head ? 1500 : 980, freqEnd: head ? 1900 : 1100, duration: 0.05, gain: 0.07 }); } });
    on('gang:down', ({ mine, gang, m }) => {
      if (!mine) return;
      again(this.f.mark, 'kill');
      game.audio?.playTone?.({ type: 'triangle', freq: 1200, freqEnd: 500, duration: 0.16, gain: 0.12 });
      if (gang.kind !== 'raider') return;
      const pay = m.chief ? 250 : 15;
      game.player.credits += pay;
      game.progression?.addXp(m.chief ? 90 : 12);
      hud.toast(m.chief ? `${m.name ?? 'Raider chief'} is down` : 'Raider down', `+${pay} cr`);
    });
    on('foot:hurt', ({ amount }) => { this.red = Math.min(1, this.red + 0.25 + amount / 30); });
    on('foot:down', () => { this.f.black.firstElementChild.textContent = 'Knocked out'; this.f.black.classList.add('on'); });
    on('foot:up', () => { if (!(game.story?.pause > 0)) this.f.black.classList.remove('on'); });
    on('story:fail', (text) => { this.f.black.firstElementChild.textContent = text ?? 'Knocked out'; this.f.black.classList.toggle('on', !!text); });
    on('camp:found', (site) => hud.showBanner(site.name, 'Raider camp', 3));
    on('camp:cleared', (site) => hud.showBanner('Camp cleared', site.held ? '' : 'Their strongbox is yours', 3.2));
    on('camp:looted', ({ reward }) => hud.toast('Strongbox', `+${reward.toLocaleString('en-US')} cr`));
    on('story:scene', () => { this.cardFor = 0; this.f.card.classList.remove('on'); });
    on('story:card', ({ small, title, text, seconds = 4.5, big = false }) => {
      const [s, h, p] = this.f.card.children;
      s.textContent = small;
      h.textContent = title;
      p.textContent = text ?? '';
      this.f.card.classList.toggle('big', big);
      this.f.card.classList.add('on');
      this.cardFor = seconds;
    });
  }

  update(dt) {
    const { game, f } = this;
    const { fight } = game;
    const foot = game.mode === 'onfoot';
    const set = (key, value, fn) => { if (this._was[key] !== value) { this._was[key] = value; fn(value); } };
    const armed = foot && fight.out > 0.3 && fight.drawn > 0;
    set('cross', armed, (v) => f.cross.classList.toggle('on', v));
    if (armed) {
      set('hot', fight.onTarget, (v) => f.cross.classList.toggle('hot', v));
      set('open', Math.round(5 + fight.kick * 7 + Math.min(8, game.onfoot.avatar.velocity.length()) * (1 - fight.zoom)), (v) => f.cross.style.setProperty('--open', `${v}px`));
    }
    const show = foot && (fight.health < 99.5 || fight.drawn > 0 || fight.busy);
    set('body', show, (v) => f.body.classList.toggle('on', v));
    if (show) {
      set('health', Math.round(fight.health), (v) => { f.health.style.width = `${v}%`; f.health.style.background = v < 30 ? '#ff5d6c' : v < 60 ? '#ffb454' : '#e9f4ee'; });
      const k = fight.reload > 0 ? 1 - fight.reload / 1.25 : fight.charge / fight.cell;
      set('cell', Math.round(k * 50) + (fight.reload > 0 ? 100 : 0), () => { f.cell.style.setProperty('--k', k); f.cell.classList.toggle('wait', fight.reload > 0); });
    }
    this.red *= Math.exp(-dt * 2.2);
    const red = foot ? Math.min(1, this.red + (fight.health < 35 ? 0.28 + 0.14 * Math.sin(performance.now() / 160) : 0)) : 0;
    set('red', red.toFixed(2), (v) => { f.red.style.opacity = v; });

    let boss = null;
    for (const g of fight.gangs) if (g.alert > 0) boss ??= g.members.find((m) => m.chief && m.hp > 0);
    const big = boss ? { name: boss.name ?? 'Raider chief', k: boss.hp / boss.full } : game.story?.boss ?? null;
    set('boss', big ? Math.ceil(big.k * 100) : -1, (v) => {
      f.boss.classList.toggle('on', v >= 0);
      if (big) { f.boss.firstElementChild.textContent = big.name; f.boss.querySelector('i').style.width = `${v}%`; }
    });

    set('air', !foot, (v) => this.el.classList.toggle('air', v));
    set('cine', !!game.onfoot.cinema, (v) => { this.el.classList.toggle('cine', v); this.hud.el.classList.toggle('cine', v); document.body.classList.toggle('scene', v); });
    set('line', game.story?.now ?? null, (line) => {
      f.say.classList.toggle('on', !!line);
      if (!line) return;
      const [who, text] = f.say.children;
      who.textContent = line.name;
      who.style.color = line.color ?? '#ffd479';
      text.textContent = line.text;
      f.say.classList.toggle('radio', !!line.radio);
    });
    set('skip', !!game.onfoot.cinema && !!game.story?.now, (v) => f.skip.classList.toggle('on', v));
    if (this.cardFor > 0) { this.cardFor -= dt; if (this.cardFor <= 0) f.card.classList.remove('on'); }
  }
}
