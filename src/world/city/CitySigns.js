import * as THREE from 'three';
import { applyAtmosphericHaze } from '../hazeShader.js';
import { Rng } from '../../core/math/rng.js';

/**
 * Shop signs, neon and billboards: one picture sheet drawn here, lit from
 * behind, and one mesh per city quarter that uses it.
 */

const SIZE = 2048;
const WIDE = [
  ['NOVA COLA', 'taste the dawn'], ['KESTREL', 'hover motors'], ['TSUKI RAMEN', 'open all night'], ['ORBIT AIR', 'every world, every day'],
  ['HALDANE', 'bank of the frontier'], ['PULSE', 'live music'], ['ION CAFÉ', 'coffee · cakes'], ['LUMEN', 'light for living'],
  ['STARFALL MOTORS', 'drive beyond'], ['AURORA HOTEL', 'rooms from 40 cr'], ['ZERO-G GYM', 'lift anything'], ['COBALT LABS', 'better by design'],
  ['HALCYON', 'homes in the sky'], ['VANTA', 'after dark'], ['MERIDIAN+', 'stream everything'], ['GRAV', 'shoes that fly'],
];
const TALL = ['HOTEL', 'RAMEN', 'KARAOKE', 'ARCADE', 'PHARMA', 'NOODLES', 'ORBIT', 'DANCE'];
const LAST = [['POLICE', ''], ['METRO', 'line 1 · loop'], ['GALLERY', 'free entry'], ['TAXI', '']];

const css = (c, a = 1) => `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${a})`;

function drawSheet(look, seed) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const c = canvas.getContext('2d');
  const rng = new Rng(seed);
  c.fillStyle = '#050608';
  c.fillRect(0, 0, SIZE, SIZE);
  const ink = (i) => new THREE.Color(look.neon[i % look.neon.length]).convertLinearToSRGB();
  const fit = (text, max, size, font) => { do { c.font = `${font} ${size}px "Arial Narrow", Arial, sans-serif`; size -= 3; } while (c.measureText(text).width > max && size > 10); return size; };
  const wide = (x, y, [name, line], i) => {
    const a = ink(i);
    const b = ink(i + 2);
    const kind = i % 4;
    c.save();
    c.beginPath();
    c.rect(x + 2, y + 2, 508, 252);
    c.clip();
    c.translate(x, y);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    if (kind === 0) { // glowing letters on black
      c.fillStyle = '#07080c';
      c.fillRect(0, 0, 512, 256);
      c.strokeStyle = css(b);
      c.lineWidth = 8;
      c.strokeRect(18, 18, 476, 220);
      c.shadowColor = css(a);
      c.shadowBlur = 34;
      c.fillStyle = css(a.clone().lerp(new THREE.Color(1, 1, 1), 0.55));
      fit(name, 430, 116, '800');
      c.fillText(name, 256, 112);
      c.fillText(name, 256, 112);
      c.shadowBlur = 12;
      c.fillStyle = css(b.clone().lerp(new THREE.Color(1, 1, 1), 0.3));
      fit(line, 420, 40, '500');
      c.fillText(line, 256, 194);
    } else if (kind === 1) { // flat colour with a round mark
      c.fillStyle = css(a);
      c.fillRect(0, 0, 512, 256);
      c.fillStyle = 'rgba(0,0,0,0.82)';
      c.fillRect(0, 196, 512, 60);
      c.fillStyle = '#ffffff';
      c.beginPath();
      c.arc(92, 100, 54, 0, 7);
      c.fill();
      c.fillStyle = css(a);
      c.beginPath();
      c.moveTo(92, 58); c.lineTo(128, 130); c.lineTo(92, 112); c.lineTo(56, 130);
      c.fill();
      c.fillStyle = '#ffffff';
      fit(name, 320, 92, '800');
      c.fillText(name, 330, 102);
      fit(line, 440, 36, '500');
      c.fillText(line, 256, 227);
    } else if (kind === 2) { // dusk picture with a skyline
      const g = c.createLinearGradient(0, 0, 0, 256);
      g.addColorStop(0, css(b));
      g.addColorStop(0.65, css(a));
      g.addColorStop(1, '#10060c');
      c.fillStyle = g;
      c.fillRect(0, 0, 512, 256);
      c.fillStyle = 'rgba(255,245,220,0.9)';
      c.beginPath();
      c.arc(380, 118, 58, 0, 7);
      c.fill();
      c.fillStyle = '#0a0810';
      for (let k = 0; k < 26; k++) { const h = rng.range(24, 96); c.fillRect(k * 20, 256 - h, 18, h); }
      c.fillStyle = '#ffffff';
      fit(name, 440, 100, '800');
      c.textAlign = 'left';
      c.fillText(name, 30, 84);
      fit(line, 400, 34, '500');
      c.fillText(line, 32, 148);
    } else { // stripes
      c.fillStyle = '#f2f0ea';
      c.fillRect(0, 0, 512, 256);
      c.save();
      c.translate(256, 128);
      c.rotate(-0.5);
      for (let k = -8; k < 9; k++) { c.fillStyle = k % 2 ? css(a) : css(b); c.fillRect(-500, k * 46 + 190, 1000, 40); }
      c.restore();
      c.fillStyle = '#14161a';
      fit(name, 450, 112, '900');
      c.fillText(name, 256, 94);
      c.fillStyle = '#ffffff';
      fit(line, 440, 40, '700');
      c.fillText(line, 256, 212);
    }
    c.restore();
  };
  WIDE.forEach((w, i) => wide((i % 4) * 512, Math.floor(i / 4) * 256, w, i));
  TALL.forEach((word, i) => {
    const x = i * 256;
    const y = 1024;
    const a = ink(i + 1);
    c.save();
    c.beginPath();
    c.rect(x + 2, y + 2, 252, 764);
    c.clip();
    c.fillStyle = i % 2 ? '#090a0e' : css(a, 1);
    c.fillRect(x, y, 256, 768);
    c.strokeStyle = i % 2 ? css(a) : '#ffffff';
    c.lineWidth = 10;
    c.strokeRect(x + 16, y + 16, 224, 736);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const size = Math.min(150, 690 / word.length);
    c.font = `800 ${size}px Arial, sans-serif`;
    c.shadowColor = css(a);
    c.shadowBlur = i % 2 ? 30 : 0;
    c.fillStyle = i % 2 ? css(a.clone().lerp(new THREE.Color(1, 1, 1), 0.5)) : '#ffffff';
    [...word].forEach((letter, k) => c.fillText(letter, x + 128, y + 384 + (k - (word.length - 1) / 2) * size));
    c.restore();
  });
  LAST.forEach((w, i) => wide(i * 512, 1792, w, i * 4 + (i === 0 ? 1 : 0)));
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Where a picture lies on the sheet: [u0, v0, u1, v1]. */
function cell(kind, n) {
  const box = kind === 'tall' ? [(n % 8) * 256, 1024, 256, 768] : kind === 'police' ? [0, 1792, 512, 256] : kind === 'metro' ? [512, 1792, 512, 256] : [(n % 4) * 512, Math.floor((n % 16) / 4) * 256, 512, 256];
  const [x, y, w, h] = box.map((v) => v / SIZE);
  const e = 3 / SIZE;
  return [x + e, 1 - y - h + e, x + w - e, 1 - y - e];
}

const _p = new THREE.Vector3();

/** Put a w × h picture with its middle at the origin of `at`, facing +z. */
export function addSign(sheet, w, h, at, kind, rng) {
  const uv = cell(kind, rng.int(0, 15));
  sheet.set('aSign', rng.range(0, 100), h, rng.chance(0.18) ? 1 : 0);
  const p = (x, y) => _p.set(x * w / 2, y * h / 2, 0).applyMatrix4(at).toArray();
  sheet.quad(p(-1, -1), p(1, -1), p(1, 1), p(-1, 1), uv);
}

export function signMaterial(look, haze, night, clock, seed) {
  const map = drawSheet(look, seed);
  const m = new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.35, emissive: 0xffffff, emissiveMap: map, envMapIntensity: 0.1 });
  m.userData.live = true;
  applyAtmosphericHaze(m, haze);
  const base = m.onBeforeCompile;
  m.onBeforeCompile = (shader, renderer) => {
    base(shader, renderer);
    shader.uniforms.uNight = night;
    shader.uniforms.uClock = clock;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aSign;\nvarying vec3 vSign;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n vSign = aSign;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <clipping_planes_pars_fragment>', '#include <clipping_planes_pars_fragment>\nvarying vec3 vSign;\nuniform float uNight, uClock;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          float t = uClock + vSign.x * 7.0;
          // Big screens glow in rows and now and then sweep; a few neons stutter.
          float sweep = smoothstep(0.06, 0.0, abs(fract(t * 0.11) * 1.4 - 0.2 - fract(vEmissiveMapUv.x * 4.0)));
          float stutter = vSign.z > 0.5 ? step(0.25, fract(sin(floor(t * 9.0)) * 43.17)) * 0.6 + 0.4 : 1.0;
          totalEmissiveRadiance *= (0.5 + 1.15 * uNight) * (1.0 + 0.35 * sweep) * stutter;
        }`);
  };
  m.customProgramCacheKey = () => 'city-sign';
  m.userData.map = map;
  return m;
}
