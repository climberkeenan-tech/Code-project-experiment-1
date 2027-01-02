import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { applyAtmosphericHaze } from '../world/hazeShader.js';
import { plantHaze } from '../world/forest/plantMaterial.js';

/**
 * A short carbine, built from plain shapes: receiver, shrouded barrel with a
 * glowing coil, sight, grip and cell. The muzzle points along +z, the grip
 * sits at the origin.
 */
const DARK = [0.035, 0.038, 0.043];
const METAL = [0.16, 0.165, 0.175];
let shape = null;
let glowShape = null;

const paint = (g, c) => {
  const n = g.attributes.position.count;
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).map((_, i) => c[i % 3]), 3));
  g.deleteAttribute('uv');
  return g.index ? g.toNonIndexed() : g;
};
const box = (w, h, d, x, y, z, c, rx = 0) => paint(new THREE.BoxGeometry(w, h, d).rotateX(rx).translate(x, y, z), c);
const tube = (r, d, x, y, z, c, sides = 10) => paint(new THREE.CylinderGeometry(r, r, d, sides).rotateX(Math.PI / 2).translate(x, y, z), c);

function build(accent) {
  const parts = [
    box(0.05, 0.085, 0.3, 0, 0.055, 0.03, accent), box(0.056, 0.03, 0.33, 0, 0.1, 0.03, DARK),
    box(0.042, 0.13, 0.055, 0, -0.04, -0.01, DARK, 0.25), box(0.04, 0.12, 0.07, 0, -0.03, 0.11, METAL, -0.12),
    box(0.044, 0.07, 0.2, 0, 0.045, -0.2, DARK), box(0.05, 0.12, 0.03, 0, 0.03, -0.305, DARK),
    tube(0.03, 0.2, 0, 0.06, 0.27, DARK, 12), tube(0.017, 0.1, 0, 0.06, 0.41, METAL), tube(0.025, 0.04, 0, 0.06, 0.45, DARK),
    box(0.03, 0.04, 0.1, 0, 0.138, 0.05, DARK), tube(0.018, 0.12, 0, 0.165, 0.05, DARK, 10), box(0.012, 0.02, 0.02, 0, 0.1, 0.33, METAL),
  ];
  return mergeGeometries(parts);
}

const shapes = new Map();

/** @param {{ accent?: number, glow?: THREE.Color }} [look] */
export function makeBlaster({ accent = 0x2b2f35, glow = new THREE.Color(0.5, 2.4, 3.4) } = {}) {
  if (!shapes.has(accent)) shapes.set(accent, build(new THREE.Color(accent).toArray()));
  shape = shapes.get(accent);
  glowShape ??= mergeGeometries([paint(new THREE.TorusGeometry(0.031, 0.0045, 6, 16).translate(0, 0.06, 0.2), [1, 1, 1]), paint(new THREE.TorusGeometry(0.031, 0.0045, 6, 16).translate(0, 0.06, 0.25), [1, 1, 1]),
    paint(new THREE.TorusGeometry(0.031, 0.0045, 6, 16).translate(0, 0.06, 0.3), [1, 1, 1]), box(0.052, 0.012, 0.09, 0, 0.06, 0.1, [1, 1, 1])]);
  const group = new THREE.Group();
  const body = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.6, envMapIntensity: 0.4 });
  applyAtmosphericHaze(body, plantHaze);
  const mesh = new THREE.Mesh(shape, body);
  mesh.castShadow = true;
  const coil = new THREE.Mesh(glowShape, new THREE.MeshBasicMaterial({ color: glow }));
  group.add(mesh, coil);
  /** The muzzle, in the gun's own space. */
  group.userData.muzzle = new THREE.Vector3(0, 0.06, 0.49);
  group.userData.coil = coil.material;
  return group;
}

export function dropBlaster(gun) {
  gun.removeFromParent();
  for (const m of gun.children) m.material.dispose();
}
