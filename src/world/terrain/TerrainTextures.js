import { ScanLayers } from '../scanLayers.js';

/** Photo-scanned ground, shared by every planet. Order is the layer index the shader uses. */
export const TERRAIN_LAYERS = [
  { name: 'grass', mean: [0.2918, 0.2482, 0.1198], rough: 0.92 },
  { name: 'litter', mean: [0.0712, 0.0466, 0.0189], rough: 0.9 },
  { name: 'soil', mean: [0.1523, 0.1086, 0.0639], rough: 0.95 },
  { name: 'gravel', mean: [0.1747, 0.1327, 0.0825], rough: 0.9 },
  { name: 'rock', mean: [0.2323, 0.1455, 0.0838], rough: 0.85 },
  { name: 'sand', mean: [0.1505, 0.1178, 0.0781], rough: 0.95 },
  { name: 'snow', mean: [0.379, 0.3786, 0.3886], rough: 0.7 },
];

const scans = new ScanLayers('terrain', TERRAIN_LAYERS);
const shared = { uTerrainAlbedo: scans.albedo, uTerrainSurface: scans.surface, uLayerMean: scans.mean };

/** Shared uniform refs; `loadTerrainTextures` fills them. */
export const getTerrainTextureUniforms = () => shared;

/** @returns {Promise<number>} how many layers loaded */
export const loadTerrainTextures = (renderer, options) => scans.load(renderer, options);
