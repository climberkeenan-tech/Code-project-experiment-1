import * as THREE from 'three';
import { Rng } from '../core/math/rng.js';

/**
 * Distant spiral galaxies: small camera-following billboards at "optical
 * infinity", painted once at startup. The Milky Way and the nebulas are in
 * DeepSky.js.
 */
export class Galaxies {
  /** @param {import('../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;
    this.group = new THREE.Group();
    game.engine.scene.add(this.group);

    const rng = new Rng('deep-sky');

    // --- Galaxies ---
    for (let i = 0; i < 4; i++) {
      const texture = createGalaxyTexture(`galaxy:${i}`);
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map: texture,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        opacity: rng.range(0.5, 0.8),
      }));
      const [x, y, z] = rng.unitVector();
      sprite.position.set(x, y, z).multiplyScalar(1.34e6);
      sprite.scale.setScalar(rng.range(5e4, 1.1e5));
      sprite.material.rotation = rng.range(0, Math.PI * 2);
      this.group.add(sprite);
    }

    this.group.renderOrder = -99; // just after the starfield

    // Camera-followers update before the origin rebase runs; shift with
    // the world so there's never a one-frame offset of the whole sky.
    game.origin.onShift((delta) => this.group.position.sub(delta));
  }

  _collectSprites() {
    const out = [];
    this.group?.traverse?.((o) => {
      if (o.isSprite) out.push({ material: o.material, base: o.material.opacity });
    });
    return out;
  }

  update() {
    // They wash out inside a daylit atmosphere, same as the stars.
    const daylight = this.game?.sun?.daylight ?? 0;
    for (const s of this._fadeSprites ?? (this._fadeSprites = this._collectSprites())) {
      s.material.opacity = s.base * (1 - daylight * 0.95);
    }
    this.group.position.copy(this.game.engine.camera.position);
  }
}

/** Paint a two-arm spiral galaxy with a warm core. */
function createGalaxyTexture(seed) {
  const size = 128;
  const rng = new Rng(seed);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const center = size / 2;

  ctx.globalCompositeOperation = 'lighter';

  // Core.
  const core = ctx.createRadialGradient(center, center, 0, center, center, size * 0.16);
  core.addColorStop(0, 'rgba(255, 240, 214, 0.9)');
  core.addColorStop(1, 'rgba(255, 240, 214, 0)');
  ctx.fillStyle = core;
  ctx.fillRect(0, 0, size, size);

  // Arms: stippled logarithmic spirals.
  const tilt = rng.range(0.55, 1); // ellipse squash = viewing angle
  for (let arm = 0; arm < 2; arm++) {
    const phase = arm * Math.PI + rng.range(-0.2, 0.2);
    for (let t = 0.4; t < 3.4 * Math.PI; t += 0.05) {
      const r = 2.6 * Math.exp(0.23 * t);
      if (r > center * 0.95) break;
      const jitterR = r + rng.range(-2.5, 2.5);
      const x = center + Math.cos(t + phase) * jitterR;
      const y = center + Math.sin(t + phase) * jitterR * tilt;
      const alpha = 0.10 * (1 - r / center);
      const dot = ctx.createRadialGradient(x, y, 0, x, y, 3.6);
      dot.addColorStop(0, `rgba(200, 215, 255, ${alpha})`);
      dot.addColorStop(1, 'rgba(200, 215, 255, 0)');
      ctx.fillStyle = dot;
      ctx.fillRect(x - 4, y - 4, 8, 8);
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
