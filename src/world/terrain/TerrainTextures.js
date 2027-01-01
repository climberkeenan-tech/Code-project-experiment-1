import * as THREE from 'three';

/**
 * Photo-scanned ground materials, shared by every planet.
 *
 * Seven layers live in two texture arrays so the terrain shader only spends
 * two samplers on them:
 *   uTerrainAlbedo  rgb = albedo, a = height (drives layer-to-layer blending)
 *   uTerrainSurface r = normal x, g = normal y, b = roughness, a = occlusion
 *
 * On disk each layer is two WebP files: `<name>_c` (albedo) and `<name>_d`,
 * a greyscale sheet of five panels (nx, ny, height / ao, roughness). Panels
 * keep the normals out of WebP's chroma subsampling.
 *
 * Loading never blocks the game. Until the textures arrive, and for any layer
 * that fails to, the arrays hold each layer's average colour and a flat
 * normal, so the ground looks like the plain vertex-coloured version.
 */

/** Order is the array layer index used by the shader. */
export const TERRAIN_LAYERS = [
  { name: 'grass', mean: [0.2918, 0.2482, 0.1198], rough: 0.92 },
  { name: 'litter', mean: [0.0712, 0.0466, 0.0189], rough: 0.9 },
  { name: 'soil', mean: [0.1523, 0.1086, 0.0639], rough: 0.95 },
  { name: 'gravel', mean: [0.1747, 0.1327, 0.0825], rough: 0.9 },
  { name: 'rock', mean: [0.2323, 0.1455, 0.0838], rough: 0.85 },
  { name: 'sand', mean: [0.1505, 0.1178, 0.0781], rough: 0.95 },
  { name: 'snow', mean: [0.379, 0.3786, 0.3886], rough: 0.7 },
];

const TIMEOUT_MS = 20000;
const ATTEMPTS = 3;

let shared = null;

/** Shared uniform refs; call `loadTerrainTextures` once to fill them. */
export function getTerrainTextureUniforms() {
  if (!shared) {
    const flat = buildArrays(1, TERRAIN_LAYERS.map(() => null));
    shared = {
      uTerrainAlbedo: { value: flat.albedo },
      uTerrainSurface: { value: flat.surface },
      uLayerMean: { value: TERRAIN_LAYERS.map((l) => new THREE.Vector3(...l.mean)) },
    };
  }
  return shared;
}

let loading = null;

/**
 * @param {THREE.WebGLRenderer} renderer
 * @param {{ mobile?: boolean }} [options]
 * @returns {Promise<number>} how many layers loaded
 */
export function loadTerrainTextures(renderer, { mobile = false } = {}) {
  loading ??= (async () => {
    const uniforms = getTerrainTextureUniforms();
    const size = mobile ? 512 : 1024;
    const base = `${import.meta.env.BASE_URL}textures/terrain/${mobile ? 'lo' : 'hi'}/`;
    const files = await Promise.all(TERRAIN_LAYERS.map(async ({ name }) => {
      try {
        return await Promise.all([
          fetchBitmap(`${base}${name}_c.webp`), fetchBitmap(`${base}${name}_d.webp`),
        ]);
      } catch (err) {
        console.warn(`[terrain] ground layer "${name}" failed to load`, err);
        return null;
      }
    }));
    const loaded = files.filter(Boolean).length;
    if (loaded === 0) return 0;

    const { albedo, surface } = buildArrays(size, files);
    const anisotropy = Math.min(mobile ? 4 : 8, renderer.capabilities.getMaxAnisotropy());
    for (const tex of [albedo, surface]) {
      tex.anisotropy = anisotropy;
      renderer.initTexture(tex);
    }
    uniforms.uTerrainAlbedo.value.dispose();
    uniforms.uTerrainSurface.value.dispose();
    uniforms.uTerrainAlbedo.value = albedo;
    uniforms.uTerrainSurface.value = surface;
    return loaded;
  })();
  return loading;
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
function buildArrays(size, files) {
  const layers = TERRAIN_LAYERS.length;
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

  TERRAIN_LAYERS.forEach((layer, l) => {
    const at = l * texels * 4;
    if (!files[l]) {
      const rgb = layer.mean.map((v) => Math.round(linearToSrgb(v) * 255));
      const rough = Math.round(layer.rough * 255);
      for (let i = 0; i < texels; i++) {
        albedo.set([...rgb, 128], at + i * 4);
        surface.set([128, 128, rough, 255], at + i * 4);
      }
      return;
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
  });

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
