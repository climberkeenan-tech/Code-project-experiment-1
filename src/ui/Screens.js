/**
 * Full-screen UI states: the start screen and the death/respawn screen.
 *
 * The start screen doubles as the audio unlock gesture (browsers require a
 * user interaction before an AudioContext may start).
 */
import { loadModelShips, onModelLoaded, getModelTotal } from '../ship/ModelShips.js';
import { PLAYER_SHIP_BY_ID } from '../ship/ShipFactory.js';
import { TitleScene } from './TitleScene.js';

export class Screens {
  /** @param {import('../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;
    this.root = document.getElementById('ui-root');

    this._buildStartScreen();

    game.events.on('player:died', () => {
      // Small delay so the explosion reads before the overlay appears.
      setTimeout(() => this._buildDeathScreen(), 1600);
    });
  }

  _controls() {
    const rows = navigator.maxTouchPoints > 0
      ? [['Left stick', 'steer'], ['Right stick', 'throttle, roll'], ['Fire, Boost', 'buttons on the right'], ['Land, Use', 'set down, step out, talk'], ['Jump', 'hold for the jetpack or to lift a car'], ['Bike', 'call your hoverbike']]
      : [['Mouse', 'steer'], ['W S', 'throttle'], ['A D', 'roll'], ['Shift', 'boost'], ['Space or click', 'fire'],
        ['X', 'brake'], ['L', 'land'], ['E', 'step out, talk, mine'], ['J B', 'hyperdrive, next world'], ['T', 'Exchange'], ['C', 'decoys'], ['F V', 'torch, view on foot'],
        ['Space', 'on foot: jump, hold to fly'], ['Right click', 'on foot: aim'], ['H', 'on foot: hoverbike']];
    return rows.map(([key, what]) => `<div><kbd>${key}</kbd><span>${what}</span></div>`).join('');
  }

  _buildStartScreen() {
    const el = document.createElement('div');
    el.className = 'screen title-screen';
    el.innerHTML = `
      <div class="title-column">
        <h1 class="game-title">Starfall<br>Frontier</h1>
        <div class="mode-choose">
          <button class="mode-btn" data-mode="survival">
            <span class="mode-name" data-el="survival">Survival</span>
            <span class="mode-desc" data-el="career">Explore, trade and fight your way up</span>
          </button>
          <button class="mode-btn creative" data-mode="creative">
            <span class="mode-name">Creative</span>
            <span class="mode-desc">Every ship and upgrade is free</span>
          </button>
        </div>
        <div class="model-loading" data-el="modelLoading">
          <span class="ml-text">Loading ships</span>
          <span class="ml-bar"><span class="ml-fill"></span></span>
        </div>
        <div class="title-links">
          <button class="title-link" data-el="controls">Controls</button>
          <button class="title-link reset-save">Reset progress</button>
        </div>
        <div class="title-controls" data-el="controlList">${this._controls()}</div>
      </div>
      <div class="build-tag">BUILD 42 — the cities</div>
    `;
    this.root.appendChild(el);
    this.root.classList.add('at-title');
    const scene = new TitleScene(this.game);
    const part = (name) => el.querySelector(`[data-el="${name}"]`);
    part('controls').addEventListener('click', () => part('controlList').classList.toggle('open'));
    // The save loads right after the interface is built.
    queueMicrotask(() => {
      const { save, player, progression } = this.game;
      const fresh = !save?.found;
      el.querySelector('.reset-save').style.display = fresh ? 'none' : '';
      if (fresh) return;
      part('survival').textContent = 'Continue';
      part('career').textContent = `Level ${progression?.level ?? 1} · ${player.credits.toLocaleString('en-US')} cr · ${PLAYER_SHIP_BY_ID[player.ships.active]?.name ?? ''}`;
    });

    let launched = false;
    // GATE: the game cannot start until every ship model is fully loaded, so
    // the old procedural stand-ins never flash in before the real hulls.
    let modelsReady = false;
    const loadingEl = el.querySelector('[data-el="modelLoading"]');
    const fill = loadingEl.querySelector('.ml-fill');
    const text = loadingEl.querySelector('.ml-text');
    const total = getModelTotal();
    let loadedCount = 0;
    for (const btn of el.querySelectorAll('.mode-btn')) btn.classList.add('waiting');
    onModelLoaded(() => {
      loadedCount = Math.min(total, loadedCount + 1);
      text.textContent = `Loading ships ${loadedCount} of ${total}`;
      fill.style.width = `${Math.round((loadedCount / total) * 100)}%`;
    });
    loadModelShips().then(() => { // idempotent: joins main.js's load
      modelsReady = true;
      loadingEl.classList.add('done');
      fill.style.width = '100%';
      for (const btn of el.querySelectorAll('.mode-btn')) btn.classList.remove('waiting');
    });

    // `creative` chooses the free-build economy; survival is the normal game.
    const launch = (creative) => {
      if (launched || !modelsReady) return;
      launched = true;
      window.removeEventListener('keydown', onKey);
      this.game.creative = creative;
      this.game.audio.unlock();
      this.game.paused = false;
      scene.end();
      this.root.classList.remove('at-title');
      this.game.events.emit('game:started');
      el.classList.add('hidden');
      setTimeout(() => el.remove(), 700);
    };
    const onKey = (e) => {
      if (e.code === 'Enter' || e.code === 'Space') launch(false); // Survival
      else if (e.code === 'KeyC') launch(true); // Creative
    };
    for (const btn of el.querySelectorAll('.mode-btn')) {
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        launch(btn.dataset.mode !== 'survival');
      });
    }
    window.addEventListener('keydown', onKey);

    // Reset progress: two-tap confirm, wipes the save and reloads fresh.
    const reset = el.querySelector('.reset-save');
    reset.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!reset.dataset.armed) {
        reset.dataset.armed = '1';
        reset.textContent = 'Tap again to erase ALL progress';
        setTimeout(() => {
          reset.dataset.armed = '';
          reset.textContent = 'Reset progress';
        }, 3000);
        return;
      }
      this.game.save?.reset();
      window.location.reload();
    });
  }

  _buildDeathScreen() {
    const el = document.createElement('div');
    el.className = 'screen';
    el.innerHTML = `
      <div class="death-title">Ship Destroyed</div>
      <div class="tagline">Salvage teams recovered part of your cargo</div>
      <div class="prompt">Tap to Redeploy</div>
    `;
    this.root.appendChild(el);

    el.addEventListener(
      'pointerdown',
      () => {
        this.game.events.emit('player:respawn-requested');
        el.classList.add('hidden');
        setTimeout(() => el.remove(), 700);
      },
      { once: true },
    );
  }
}
