import * as THREE from 'three';

/** Light columns and race gates standing in a city. */

const _at = new THREE.Vector3();

const BEAM = /* glsl */ `
  varying vec2 vUv;
  uniform vec3 uColor;
  uniform float uTime, uGain, uNear, uTall;
  #include <common>
  #include <logdepthbuf_pars_fragment>
  void main() {
    #include <logdepthbuf_fragment>
    // A dashed line of light on the ground, a low shimmer over it, and from
    // further off a faint column to steer by.
    float high = vUv.y * uTall;
    float dash = smoothstep(0.08, 0.12, abs(fract(vUv.x * 28.0 + uTime * 0.12) - 0.5) * 0.62);
    float line = smoothstep(0.07, 0.03, high) * (0.35 + 0.65 * dash);
    float low = exp(-high * 3.2) * (0.16 + 0.05 * sin(vUv.x * 50.0 + uTime * 1.7));
    float far = pow(1.0 - vUv.y, 1.6) * 0.055 * uNear;
    gl_FragColor = vec4(mix(uColor, vec3(1.0), 0.18) * uGain * (line * 2.6 + low + far), 1.0);
  }
`;
const VERT = /* glsl */ `
  varying vec2 vUv;
  #include <common>
  #include <logdepthbuf_pars_vertex>
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    #include <logdepthbuf_vertex>
  }
`;

const beamShape = new THREE.CylinderGeometry(1, 1, 1, 40, 1, true).translate(0, 0.5, 0);
const gateShape = new THREE.TorusGeometry(1, 0.035, 10, 72);

export class CityMarks {
  constructor(city) {
    this.city = city;
    this.all = new Set();
    this.time = 0;
  }

  _add(mesh) {
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = false;
    this.city.group.add(mesh);
    this.all.add(mesh);
    return mesh;
  }

  /** A ring of light round a spot, with a faint column over it from afar. */
  beam(x, z, r, color, h = 0, tall = 14) {
    const mesh = this._add(new THREE.Mesh(beamShape, new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: BEAM, uniforms: { uColor: { value: new THREE.Color(color) }, uTime: { value: 0 }, uGain: { value: 0.55 }, uNear: { value: 1 }, uTall: { value: tall } },
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    })));
    this.city.frameAt(x, z, 0, h, mesh.matrix);
    mesh.matrix.multiply(new THREE.Matrix4().makeScale(r, tall, r));
    mesh.userData.r = r;
    return mesh;
  }

  /** A ring to drive or fly through, facing along `yaw`. */
  gate(x, z, h, r, yaw, color) {
    const mesh = this._add(new THREE.Mesh(gateShape, new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(2.2), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })));
    this.city.frameAt(x, z, yaw, h, mesh.matrix);
    mesh.matrix.multiply(new THREE.Matrix4().makeScale(r, r, r));
    mesh.userData.base = mesh.material.color.clone();
    return mesh;
  }

  /** How strongly a gate shows: the next one bright, the one after it dim. */
  glow(mesh, k) { mesh.material.color.copy(mesh.userData.base).multiplyScalar(k); mesh.visible = k > 0; }

  remove(mesh) {
    if (!mesh || !this.all.delete(mesh)) return;
    mesh.removeFromParent();
    mesh.material.dispose();
  }

  update(dt) {
    this.time += dt;
    const eye = this.city.game.engine.camera.position;
    for (const m of this.all) {
      const u = m.material.uniforms;
      if (!u) continue;
      u.uTime.value = this.time;
      // Close up the column thins out, so it never hides what stands in it.
      const d = _at.setFromMatrixPosition(m.matrixWorld).distanceTo(eye) - m.userData.r;
      u.uNear.value = THREE.MathUtils.smoothstep(d, 12, 60);
    }
  }

  dispose() { for (const m of [...this.all]) this.remove(m); }
}
