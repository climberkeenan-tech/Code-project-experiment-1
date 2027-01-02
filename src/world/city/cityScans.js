import { ScanLayers } from '../scanLayers.js';

/**
 * Photo-scanned building and street surfaces, shared by every city.
 * `size` is how many metres one tile of the scan covers.
 */
const LAYERS = [
  { name: 'asphalt', mean: [0.112, 0.1104, 0.0982], rough: 0.9, size: 3 },
  { name: 'tarmac', mean: [0.2403, 0.2245, 0.2126], rough: 0.9, size: 4.04 },
  { name: 'slabs', mean: [0.216, 0.178, 0.1362], rough: 0.85, size: 1.8 },
  { name: 'tiles', mean: [0.0765, 0.0774, 0.0779], rough: 0.7, size: 2.3 },
  { name: 'brick', mean: [0.1254, 0.0503, 0.0192], rough: 0.9, size: 2.5 },
  { name: 'concrete', mean: [0.2664, 0.2371, 0.1618], rough: 0.8, size: 2.71 },
  { name: 'stone', mean: [0.4058, 0.381, 0.357], rough: 0.8, size: 2 },
  { name: 'plaster', mean: [0.4073, 0.3663, 0.3512], rough: 0.85, size: 2 },
  { name: 'metal', mean: [0.0234, 0.0494, 0.0736], rough: 0.5, size: 2.5 },
  { name: 'cast', mean: [0.1561, 0.1359, 0.1024], rough: 0.85, size: 2.4 },
  { name: 'gravel', mean: [0.3094, 0.2825, 0.2393], rough: 0.95, size: 2 },
];

/** Layer numbers by name, for the vertex data and the shaders. */
export const SCAN = Object.fromEntries(LAYERS.map((l, i) => [l.name, i]));

const scans = new ScanLayers('city', LAYERS);

export const scanUniforms = {
  tScanC: scans.albedo,
  tScanD: scans.surface,
  uScanMean: scans.mean,
  uScanSize: { value: LAYERS.map((l) => l.size) },
};

export const loadCityScans = (renderer, options) => scans.load(renderer, options);

/** Needs `vnoise`. */
export const SCAN_PARS = /* glsl */ `
  precision highp sampler2DArray;
  uniform sampler2DArray tScanC, tScanD;
  uniform vec3 uScanMean[${LAYERS.length}];
  uniform float uScanSize[${LAYERS.length}];
  // detail: the scan's colour over its average, so it can carry any tint.
  struct Scan { vec3 detail; float high; vec2 bump; float rough; float ao; };
  Scan scanRaw(int layer, vec2 uv, vec2 dx, vec2 dy) {
    vec4 c = textureGrad(tScanC, vec3(uv, float(layer)), dx, dy);
    vec4 d = textureGrad(tScanD, vec3(uv, float(layer)), dx, dy);
    return Scan(c.rgb / uScanMean[layer], c.a, d.xy * 2.0 - 1.0, d.b, d.a);
  }
  // A surface at m metres.
  Scan scan(int layer, vec2 m) {
    float k = 1.0 / uScanSize[layer];
    return scanRaw(layer, m * k, dFdx(m) * k, dFdy(m) * k);
  }
  // The same for surfaces without a pattern: a second copy, turned and
  // shifted, takes over in blotches so that no tile shows.
  Scan scanLoose(int layer, vec2 m) {
    float k = 1.0 / uScanSize[layer];
    vec2 dx = dFdx(m) * k, dy = dFdy(m) * k;
    Scan a = scanRaw(layer, m * k, dx, dy);
    const mat2 turn = mat2(0.788, 0.616, -0.616, 0.788);
    Scan b = scanRaw(layer, turn * m * k * 0.83 + 0.37, turn * dx * 0.83, turn * dy * 0.83);
    b.bump = b.bump * turn;
    float w = vnoise(m * 0.47) + (b.high - a.high) * 0.5;
    w = smoothstep(0.38, 0.62, w);
    return Scan(mix(a.detail, b.detail, w), mix(a.high, b.high, w), mix(a.bump, b.bump, w), mix(a.rough, b.rough, w), mix(a.ao, b.ao, w));
  }
  // Lean a view-space normal by a bump given along m.
  vec3 scanLean(vec3 n, vec2 m, vec2 bump) {
    vec3 q0 = dFdx(-vViewPosition), q1 = dFdy(-vViewPosition);
    vec2 s0 = dFdx(m), s1 = dFdy(m);
    vec3 a = cross(q1, n), b = cross(n, q0);
    vec3 T = a * s0.x + b * s1.x, B = a * s0.y + b * s1.y;
    float big = max(dot(T, T), dot(B, B));
    return big > 0.0 ? normalize(n + (T * bump.x + B * bump.y) * inversesqrt(big)) : n;
  }
`;
