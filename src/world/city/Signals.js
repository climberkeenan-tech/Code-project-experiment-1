import * as THREE from 'three';

/**
 * Traffic lights: a pole at the far right corner of every approach, one head
 * on it and one on an arm over the lanes. The glowing lens is one instance per
 * head that jumps between red, amber and green along with the crossing.
 */

const HEIGHTS = [1.0, 0.68, 0.36]; // red, amber, green above the head's foot
const COLORS = [new THREE.Color(3.2, 0.16, 0.1), new THREE.Color(3.0, 1.35, 0.1), new THREE.Color(0.14, 2.7, 1.2)];
const _m = new THREE.Matrix4();
const _o = new THREE.Matrix4();

export class Signals {
  constructor(city) {
    this.city = city;
    this.heads = [];
    this._next = 0;
  }

  /** Put poles into the city's sheets; called while it is being built. */
  build() {
    const { city } = this;
    for (const c of city.plan.crossings) {
      if (c.arms.length < 3) continue;
      for (const s of c.arms) {
        const way = s.a === c ? -1 : 1; // the way cars come in along the street
        const yaw = s.alongX ? (way * Math.PI) / 2 : way > 0 ? 0 : Math.PI;
        const along = (s.alongX ? c.hx : c.hz) + 0.9;
        const across = (s.alongX ? c.hz : c.hx) + 0.9;
        const x = c.x + Math.sin(yaw) * along - Math.cos(yaw) * across;
        const z = c.z + Math.cos(yaw) * along + Math.sin(yaw) * across;
        const reach = Math.min(7.5, across * 0.62);
        const g = city._small(x, z, yaw);
        const dark = () => g.set('color', 0.05, 0.055, 0.06).set('aSurf', 0.5, 0.45, 0);
        dark();
        g.tube(0.12, 0.09, 6.4, 0, 0, 0, 7);
        g.beam([0, 6.1, 0], [reach, 6.35, 0], 0.11);
        for (const [hx, hy] of [[reach - 0.3, 5.15], [0, 2.9]]) {
          dark();
          g.box(0.42, 1.34, 0.22, hx, hy, -0.16, 0, '');
          for (const h of HEIGHTS) { g.set('color', 0.11, 0.1, 0.1).set('aSurf', 0.3, 0.3, 0); g.box(0.22, 0.22, 0.03, hx, hy + h - 0.1, -0.285, 0, ''); }
          this.heads.push({ c, alongX: s.alongX, x, z, yaw, hx, hy, state: -1 });
        }
        city._addBox(x, z, 0.14, 0.14, 6);
      }
    }
    const lens = new THREE.CircleGeometry(0.135, 14).rotateY(Math.PI);
    this.mesh = new THREE.InstancedMesh(lens, new THREE.MeshBasicMaterial(), this.heads.length);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.heads.length * 3), 3);
    this.mesh.frustumCulled = false;
    city.group.add(this.mesh);
  }

  update(dt, traffic) {
    this._next -= dt;
    if (this._next > 0) return;
    this._next = 0.15;
    let changed = false;
    this.heads.forEach((h, i) => {
      const t = traffic.phase(h.c) - (h.alongX ? 0 : 0.5);
      const state = t >= 0 && t < 0.42 ? 2 : t >= 0.42 && t < 0.465 ? 1 : 0;
      if (state === h.state) return;
      h.state = state;
      changed = true;
      this.city.frameAt(h.x, h.z, h.yaw, 0.15, _m);
      _m.multiply(_o.makeTranslation(h.hx, h.hy + HEIGHTS[state] + 0.01, -0.31));
      this.mesh.setMatrixAt(i, _m);
      this.mesh.setColorAt(i, COLORS[state]);
    });
    if (changed) { this.mesh.instanceMatrix.needsUpdate = true; this.mesh.instanceColor.needsUpdate = true; }
  }

  dispose() { this.mesh?.material.dispose(); this.mesh?.dispose(); }
}
