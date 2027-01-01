import * as THREE from 'three';
import { applyAtmosphericHaze } from '../world/hazeShader.js';
import { plantHaze } from '../world/forest/plantMaterial.js';

/**
 * A skein of large birds crossing overhead in a loose V, beating their wings
 * and gliding in turns. One instanced draw; the wings bend in the shader.
 */

/** Body, tail fan and two-jointed wings, 1.6 m across, nose along +Z. */
function birdGeometry() {
  const v = [];
  const tri = (...p) => v.push(...p.flat());
  const quad = (a, b, c, d) => { tri(a, b, c); tri(a, c, d); };
  // Body: rings along the spine.
  const rings = [[0.62, 0.012, 0.03], [0.5, 0.032, 0.035], [0.38, 0.035, 0.02], [0.22, 0.085, 0], [0, 0.1, -0.01], [-0.25, 0.055, 0.005], [-0.42, 0.015, 0.02]];
  const SIDES = 8;
  const at = ([z, r, y], i) => [Math.cos((i / SIDES) * Math.PI * 2) * r, y + Math.sin((i / SIDES) * Math.PI * 2) * r * 0.9, z];
  for (let k = 0; k < rings.length - 1; k++) {
    for (let i = 0; i < SIDES; i++) quad(at(rings[k], i), at(rings[k + 1], i), at(rings[k + 1], i + 1), at(rings[k], i + 1));
  }
  quad([-0.03, 0.02, -0.36], [-0.11, 0.02, -0.62], [0.11, 0.02, -0.62], [0.03, 0.02, -0.36]);
  for (const s of [-1, 1]) {
    const lead = [[0.05, 0.16], [0.26, 0.24], [0.5, 0.19], [0.68, 0.06], [0.8, -0.1]];
    const trail = [[0.05, -0.16], [0.26, -0.13], [0.5, -0.12], [0.66, -0.16], [0.8, -0.14]];
    for (let i = 0; i < 4; i++) {
      const p = [lead[i], trail[i], trail[i + 1], lead[i + 1]].map(([x, z]) => [x * s, 0.03, z]);
      if (s > 0) quad(...p); else quad(p[3], p[2], p[1], p[0]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.computeVertexNormals();
  return g;
}

const _m = new THREE.Matrix4();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _pos = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _size = new THREE.Vector3();

export class Birds {
  /**
   * @param {THREE.Group} parent planet-local space
   * @param {THREE.Vector3} centre planet-local point they range around
   * @param {THREE.Vector3} east unit vector tangent there
   */
  constructor(parent, centre, east, count = 11) {
    this.parent = parent;
    this.centre = centre.clone();
    this.up = centre.clone().normalize();
    this.east = east.clone();
    this.north = new THREE.Vector3().crossVectors(this.up, this.east);
    this.angle = Math.random() * Math.PI * 2;
    this.radius = 90 + Math.random() * 70;
    this.height = 32 + Math.random() * 22;
    this.time = { value: Math.random() * 50 };
    this.geometry = birdGeometry();
    this.material = new THREE.MeshStandardMaterial({ color: 0x4a463f, roughness: 0.9, side: THREE.DoubleSide });
    applyAtmosphericHaze(this.material, plantHaze);
    const haze = this.material.onBeforeCompile;
    this.material.onBeforeCompile = (shader) => {
      haze(shader);
      shader.uniforms.uFlap = this.time;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uFlap;')
        .replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
          {
            float id = float(gl_InstanceID);
            float glide = smoothstep(-0.2, 0.5, sin(uFlap * 0.45 + id * 0.6));
            float beat = uFlap * 15.0 + id * 1.9;
            float span = max(0.0, abs(position.x) - 0.05);
            float stroke = mix(0.12, sin(beat) * 0.75 + 0.1, glide);
            float tip = mix(0.05, sin(beat - 0.9) * 0.6, glide);
            transformed.y += span * stroke + max(0.0, span - 0.3) * tip;
            transformed.x *= 1.0 - 0.18 * abs(stroke);
          }`);
    };
    this.material.customProgramCacheKey = () => 'birds';
    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, count);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    parent.add(this.mesh);
    /** Each bird's place in the V, and how it drifts around it. */
    this.birds = Array.from({ length: count }, (_, i) => {
      const rank = Math.ceil(i / 2);
      const side = i % 2 ? 1 : -1;
      return { back: rank * 1.9 + Math.random(), side: side * rank * 1.6 + Math.random() * 0.8, lift: Math.random(), seed: Math.random() * 10, size: 0.9 + Math.random() * 0.25 };
    });
    this.update(0);
  }

  update(dt) {
    this.time.value += dt;
    const t = this.time.value;
    this.angle += (dt * 11) / this.radius;
    const r = this.radius * (1 + 0.25 * Math.sin(t * 0.05));
    _mid.copy(this.centre).addScaledVector(this.up, this.height + 6 * Math.sin(t * 0.13))
      .addScaledVector(this.east, Math.cos(this.angle) * r).addScaledVector(this.north, Math.sin(this.angle) * r);
    _dir.copy(this.east).multiplyScalar(-Math.sin(this.angle)).addScaledVector(this.north, Math.cos(this.angle));
    _right.crossVectors(this.up, _dir).normalize();
    // Bank into the turn.
    _up.copy(this.up).addScaledVector(_right, -0.22).normalize();
    _right.crossVectors(_up, _dir).normalize();
    this.birds.forEach((b, i) => {
      _pos.copy(_mid)
        .addScaledVector(_dir, -b.back + 0.5 * Math.sin(t * 0.7 + b.seed))
        .addScaledVector(_right, b.side + 0.4 * Math.sin(t * 0.5 + b.seed * 2))
        .addScaledVector(_up, b.lift + 0.35 * Math.sin(t * 0.9 + b.seed * 3));
      _m.makeBasis(_right, _up, _dir).scale(_size.setScalar(b.size)).setPosition(_pos);
      this.mesh.setMatrixAt(i, _m);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.parent.remove(this.mesh);
    this.mesh.dispose();
    this.geometry.dispose();
    this.material.dispose();
  }
}
