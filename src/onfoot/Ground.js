import * as THREE from 'three';

/**
 * A patch of a planet as a flat plan: x and z in metres around a middle, with
 * the real ground under it. Fights and camps are laid out and thought through
 * on it, in a city (along its streets) or out in the wild.
 */
const _v = new THREE.Vector3();

export class Ground {
  /**
   * @param {any} planet
   * @param {THREE.Vector3} dir unit vector to the middle
   * @param {{ x: THREE.Vector3, z: THREE.Vector3 }} axes
   * @param {number} radius of the middle, from the planet's centre
   */
  constructor(planet, dir, axes, radius) {
    this.planet = planet;
    this.dir = dir;
    this.x = axes.x;
    this.z = axes.z;
    this.radius = radius;
    this.site = null;
    /** Solid boxes: { x, z, hx, hz, yaw, height }. */
    this.blocks = [];
  }

  static ofCity(site) {
    const g = new Ground(site.planet, site.dir, site, site.radius);
    g.site = site;
    return g;
  }

  /** Plan position of a planet-local point. */
  locate(local, out = {}) {
    const u = local.dot(this.dir) / this.radius;
    out.x = local.dot(this.x) / u;
    out.z = local.dot(this.z) / u;
    out.h = local.length() - this.radius;
    return out;
  }

  /** Planet-local point on the ground at a plan position, h metres up. */
  at(x, z, out, h = 0) {
    out.copy(this.dir).multiplyScalar(this.radius).addScaledVector(this.x, x).addScaledVector(this.z, z).normalize();
    const { planet } = this;
    const floor = planet.sampler.height(out.x, out.y, out.z) + (this.site ? this.site.plan.floorAt(x, z) : 0);
    return out.multiplyScalar(planet.radius + floor + h);
  }

  /** Direction of a heading, tangent to the ground. */
  heading(yaw, up, out) {
    out.copy(this.x).multiplyScalar(Math.sin(yaw)).addScaledVector(this.z, Math.cos(yaw));
    return out.addScaledVector(up, -out.dot(up)).normalize();
  }

  /** Way out of everything solid for something round at a spot, or null. */
  pushOut(x, z, r, h = 0) {
    const city = this.site?.city?.ready ? this.site.city.pushOut(x, z, r, h) : null;
    let px = city?.x ?? 0;
    let pz = city?.z ?? 0;
    for (const b of this.blocks) {
      if (h > b.height - 0.1) continue;
      const dx = x + px - b.x;
      const dz = z + pz - b.z;
      const c = Math.cos(b.yaw);
      const s = Math.sin(b.yaw);
      const u = dx * c - dz * s;
      const w = dx * s + dz * c;
      const ou = b.hx + r - Math.abs(u);
      const ow = b.hz + r - Math.abs(w);
      if (ou <= 0 || ow <= 0) continue;
      if (ou < ow) { const k = (Math.sign(u) || 1) * ou; px += c * k; pz -= s * k; } else { const k = (Math.sign(w) || 1) * ow; px += s * k; pz += c * k; }
    }
    return px || pz ? { x: px, z: pz } : null;
  }

  /** Nothing solid between two spots, each h metres over the ground? */
  clear(ax, az, ah, bx, bz, bh) {
    const d = Math.hypot(bx - ax, bz - az);
    const n = Math.ceil(d / 0.9);
    for (let i = 1; i < n; i++) {
      const t = i / n;
      if (this.pushOut(ax + (bx - ax) * t, az + (bz - az) * t, 0.05, ah + (bh - ah) * t)) return false;
    }
    if (d < 9) return true;
    // Hills hide people too.
    const a = this.at(ax, az, new THREE.Vector3(), ah);
    const b = this.at(bx, bz, new THREE.Vector3(), bh);
    for (let i = 1; i < 6; i++) {
      _v.lerpVectors(a, b, i / 6);
      const r = _v.length();
      _v.divideScalar(r);
      if (r < this.planet.radius + this.planet.sampler.height(_v.x, _v.y, _v.z)) return false;
    }
    return true;
  }
}
