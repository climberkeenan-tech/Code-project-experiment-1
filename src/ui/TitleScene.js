import * as THREE from 'three';
import { clamp, damp } from '../core/math/noise.js';

/**
 * What plays behind the start screen: the player's own ship, parked above the
 * home world in the morning light, with the camera drifting slowly past it.
 * Starting the game hands this exact view to the chase camera, which pulls
 * it into place, so there is no cut.
 */

/** Only what you can see keeps running while the menu is up. */
const SEEN = ['universe', 'sun', 'starfield', 'deepSky', 'galaxies'];

export class TitleScene {
  /** @param {import('../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;
    this.time = 0;
    this._home = game.player.position.clone();
    this._f = new THREE.Vector3();
    this._u = new THREE.Vector3();
    this._r = new THREE.Vector3();
    this._look = new THREE.Vector3();
    this._pan = 0;
    game.title = this;
  }

  update(dt, elapsed) {
    const { game } = this;
    const { player } = game;
    const { camera } = game.engine;
    this.time += Math.min(dt, 0.1);
    const t = this.time;

    // Size the shot to the hull, whatever ship the save has you flying.
    const s = Math.max(1, player.radius / 3.2);
    player.getForward(this._f);
    player.getUp(this._u);
    this._r.crossVectors(this._f, this._u);
    const wide = camera.aspect > 1.2;
    const swing = Math.sin(t * 0.05);
    camera.position.copy(player.position)
      .addScaledVector(this._f, (wide ? -25 : -30) * s + 1.5 * s * swing)
      .addScaledVector(this._r, (wide ? -4.5 : -1) * s - 1.8 * s * swing)
      .addScaledVector(this._u, (2.2 + 0.7 * Math.sin(t * 0.037)) * s);
    // Look past the ship so it sits low on the right and the planet fills the
    // sky behind it, clear of the menu.
    this._look.copy(camera.position)
      .addScaledVector(this._f, 30)
      .addScaledVector(this._r, wide ? -4.6 : 0)
      .addScaledVector(this._u, wide ? 2.6 : 5);
    // A gentle push from the pointer makes the scene feel solid.
    const { mouse } = game.input;
    const x = mouse.active ? clamp(mouse.px / window.innerWidth - 0.5, -0.5, 0.5) : 0;
    this._pan += (x - this._pan) * damp(2, dt);
    camera.position.addScaledVector(this._r, this._pan * 1.6 * s);
    camera.up.copy(this._u);
    camera.lookAt(this._look);
    if (camera.fov !== 42) { camera.fov = 42; camera.updateProjectionMatrix(); }

    for (const { name, system } of game.systems) if (SEEN.includes(name)) system.update(dt, elapsed);
    player.glow.update(0.3, 0, elapsed);
    player.position.copy(this._home); // nothing may drift while you read
    player.velocity.set(0, 0, 0);
  }

  /** The game begins: the chase camera takes over from here. */
  end() {
    this.game.title = null;
    this.game.events.emit('camera:from-here');
  }
}
