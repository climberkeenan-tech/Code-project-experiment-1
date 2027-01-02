import * as THREE from 'three';

/**
 * Sets of photo-scanned surfaces, each kept in two texture arrays so a shader
 * only spends two samplers on any number of them:
 *   albedo  rgb = colour, a = height
 *   surface r = normal x, g = normal y, b = roughness, a = occlusion
 *
 * On disk a layer is two WebP files: `<name>_c` (colour) and `<name>_d`, a
 * greyscale sheet of five panels (nx, ny, height / ao, roughness). Panels keep
 * the normals out of WebP's chroma subsampling.
 *
 * Loading never blocks the game. Until the scans arrive, and for any that
 * fail to, the arrays hold each layer's average colour and a flat normal.
 */

const TIMEOUT_MS = 20000;
const ATTEMPTS = 3;

export class ScanLayers {
  /**
   * @param {string} dir folder under public/textures, with `hi` and `lo` inside
   * @param {Array<{ name: string, mean: number[], rough: number, size?: number }>} layers
   *   in the order the shader counts them; `mean` is the average colour
   */
  constructor(dir, layers) {
    this.dir = dir;
    this.layers = layers;
    this.albedo = { value: flat(layers.map((l) => [...l.mean.map((v) => Math.round(linearToSrgb(v) * 255)), 128]), THREE.SRGBColorSpace) };
    this.surface = { value: flat(layers.map((l) => [128, 128, Math.round(l.rough * 255), 255]), THREE.NoColorSpace) };
    this.mean = { value: layers.map((l) => new THREE.Vector3(...l.mean)) };
    this._loading = null;
  }

  /**
   * @param {THREE.WebGLRenderer} renderer
   * @param {{ mobile?: boolean }} [options]
   * @returns {Promise<number>} how many layers loaded
   */
  load(renderer, { mobile = false } = {}) {
    this._loading ??= (async () => {
      const size = mobile ? 512 : 1024;
      const base = `${import.meta.env.BASE_URL}textures/${this.dir}/${mobile ? 'lo' : 'hi'}/`;
      const files = await Promise.all(this.layers.map(async ({ name }) => {
        try {
          return await Promise.all([fetchBitmap(`${base}${name}_c.webp`), fetchBitmap(`${base}${name}_d.webp`)]);
        } catch (err) {
          console.warn(`[scans] ${this.dir}/${name} failed to load`, err);
          return null;
        }
      }));
      const loaded = files.filter(Boolean).length;
      if (loaded === 0) return 0;
      const { albedo, surface } = await buildArrays(size, this.layers, files);
      const anisotropy = Math.min(mobile ? 4 : 8, renderer.capabilities.getMaxAnisotropy());
      for (const tex of [albedo, surface]) {
        tex.anisotropy = anisotropy;
        renderer.initTexture(tex);
      }
      this.albedo.value.dispose();
      this.surface.value.dispose();
      this.albedo.value = albedo;
      this.surface.value = surface;
      return loaded;
    })();
    return this._loading;
  }
}

/** One texel per layer. */
function flat(colors, colorSpace) {
  return makeArray(new Uint8Array(colors.flat()), 1, colors.length, colorSpace);
}

async function fetchBitmap(url) {
  for (let attempt = 1; ; attempt++) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(url, { signal: abort.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await createImageBitmap(await res.blob());
    } catch (err) {
      if (attempt >= ATTEMPTS) throw err;
      await new Promise((r) => setTimeout(r, 400 * 2 ** attempt));
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Assemble both arrays; a null entry gets its layer's flat average. */
async function buildArrays(size, list, files) {
  const layers = list.length;
  const texels = size * size;
  const albedo = new Uint8Array(texels * 4 * layers);
  const surface = new Uint8Array(texels * 4 * layers);
  let ctx = null;
  const readPixels = (bitmap, w, h) => {
    if (!ctx) {
      const canvas = document.createElement('canvas');
      canvas.width = size * 3;
      canvas.height = size * 2;
      ctx = canvas.getContext('2d', { willReadFrequently: true });
    }
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();
    return ctx.getImageData(0, 0, w, h).data;
  };

  for (let l = 0; l < layers; l++) {
    const layer = list[l];
    const at = l * texels * 4;
    // One layer a frame, so the title screen keeps moving.
    if (files[l]) await new Promise((r) => setTimeout(r));
    if (!files[l]) {
      const rgb = layer.mean.map((v) => Math.round(linearToSrgb(v) * 255));
      const rough = Math.round(layer.rough * 255);
      for (let i = 0; i < texels; i++) {
        albedo.set([...rgb, 128], at + i * 4);
        surface.set([128, 128, rough, 255], at + i * 4);
      }
      continue;
    }
    const color = readPixels(files[l][0], size, size);
    for (let i = 0; i < texels * 4; i++) albedo[at + i] = color[i];
    const width = size * 3;
    const sheet = readPixels(files[l][1], width, size * 2);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const o = at + (y * size + x) * 4;
        const top = (y * width + x) * 4;
        const bottom = ((y + size) * width + x) * 4;
        surface[o] = sheet[top];
        surface[o + 1] = sheet[top + size * 4];
        albedo[o + 3] = sheet[top + size * 8];
        surface[o + 3] = sheet[bottom];
        surface[o + 2] = sheet[bottom + size * 4];
      }
    }
  }

  return {
    albedo: makeArray(albedo, size, layers, THREE.SRGBColorSpace),
    surface: makeArray(surface, size, layers, THREE.NoColorSpace),
  };
}

function makeArray(data, size, layers, colorSpace) {
  const tex = new THREE.DataArrayTexture(data, size, size, layers);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.colorSpace = colorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

function linearToSrgb(v) {
  return v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
}
