import * as THREE from 'three';
import { RARITIES, RARITY_COLOR, rollRarity } from '../economy/Rarity.js';
import { Wildlife } from '../life/Wildlife.js';
import { getPlantAssets } from '../world/forest/PlantAssets.js';

/**
 * Gameplay props spawned around a landing site: mineable ore rocks
 * (rarity-tiered) and wildlife. Plants, deadwood and ordinary rocks belong to
 * the vegetation system (src/world/forest/Vegetation.js).
 *
 * Everything is parented to `planet.group`, so it inherits the planet's
 * floating-origin shifts for free. Built on disembark, disposed on board.
 */

const SCATTER_RADIUS = 420; // how far props spread around the landing point
const ROCK_COUNT = 60;

export class SurfaceScatter {
  /**
   * @param {import('../core/Game.js').Game} game
   * @param {import('../world/Planet.js').Planet} planet
   * @param {THREE.Vector3} centerWorld world-space point to scatter around
   */
  constructor(game, planet, centerWorld) {
    this.game = game;
    this.planet = planet;
    this.center = planet.group.position; // render-space planet center

    /** @type {Array<{mesh: THREE.Mesh, rarity: import('../economy/Rarity.js').Rarity, localPos: THREE.Vector3}>} */
    this.rocks = [];
    /**
     * Ore rocks the avatar cannot walk through: planet-local points + radii.
     * @type {Array<{local: THREE.Vector3, r: number, dead?: boolean}>}
     */
    this.colliders = [];
    this._group = new THREE.Group();
    planet.group.add(this._group);

    // Ore is a scanned boulder veined with its rarity colour; until the scan
    // has loaded, a plain faceted rock stands in.
    const scan = getPlantAssets().props.get('boulder')?.[0] ?? null;
    this._rockGeo = scan?.geometry ?? new THREE.DodecahedronGeometry(1, 0);
    this._ownsRockGeo = !scan;
    this._rockUnit = 1;
    if (scan) {
      const box = scan.geometry.boundingBox;
      this._rockUnit = 2 / Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
    }
    // Shared materials per rarity (never per-rock — avoids GPU program leaks).
    this._rockMats = RARITIES.map((r) => createOreMaterial(r, scan));

    this._buildRocks(centerWorld);
    this.wildlife = new Wildlife(game, planet, centerWorld.clone().sub(this.center), (min, max) => {
      for (let i = 0; i < 12; i++) {
        const s = this._sampleSurface(centerWorld, min, max);
        if (s) return s.point.clone().sub(this.center);
      }
      return null;
    });

    this._tmp = new THREE.Vector3();
  }

  /** True if a world point is on solid ground above any ocean. */
  _isLand(worldPoint) {
    const groundDist = worldPoint.distanceTo(this.center) - this.planet.radius;
    // On ocean worlds, getAltitude clamps sea floor to ~0.5; treat the shore
    // band and below as water so props don't stand in the sea.
    return !this.planet.descriptor.hasOcean || groundDist > 1.0;
  }

  /**
   * Sample a surface point near `centerWorld` at a random offset. Returns the
   * world-space point ON the surface plus the radial up there, or null over water.
   */
  _sampleSurface(centerWorld, minR, maxR) {
    const up0 = this._up0 || (this._up0 = new THREE.Vector3());
    up0.copy(centerWorld).sub(this.center).normalize();
    // Two tangent basis vectors at the landing point.
    const t1 = this._t1 || (this._t1 = new THREE.Vector3());
    const t2 = this._t2 || (this._t2 = new THREE.Vector3());
    t1.set(0, 1, 0);
    if (Math.abs(up0.dot(t1)) > 0.9) t1.set(1, 0, 0);
    t1.crossVectors(up0, t1).normalize();
    t2.crossVectors(up0, t1).normalize();

    const ang = Math.random() * Math.PI * 2;
    const dist = minR + Math.sqrt(Math.random()) * (maxR - minR);
    const p = new THREE.Vector3()
      .copy(centerWorld)
      .addScaledVector(t1, Math.cos(ang) * dist)
      .addScaledVector(t2, Math.sin(ang) * dist);

    // Project onto the actual terrain surface along the radial.
    const alt = this.planet.getAltitude(p);
    const dir = this._tmpDir || (this._tmpDir = new THREE.Vector3());
    dir.copy(p).sub(this.center).normalize();
    p.addScaledVector(dir, -alt); // now p sits on the surface
    if (!this._isLand(p)) return null;
    if (this.planet.city && this.game.cities.position(this.planet.city, t1).distanceTo(p) < 500) return null;
    for (const site of this.game.settlements?.sites ?? []) {
      if (site.planet === this.planet && this.game.settlements.position(site, t1).distanceTo(p) < 84) return null;
    }
    return { point: p, up: dir.clone() };
  }

  /** Build an orientation matrix that stands `+Y` along `up` with random yaw. */
  _standMatrix(point, up, scale, mat) {
    const q = this._q || (this._q = new THREE.Quaternion());
    q.setFromUnitVectors(UP, up);
    // Random spin around the local up so props don't all face the same way.
    const spin = this._spin || (this._spin = new THREE.Quaternion());
    spin.setFromAxisAngle(up, Math.random() * Math.PI * 2);
    q.premultiply(spin);
    // Position/scale are in planet-local space (parented to planet.group).
    const localPoint = this._lp || (this._lp = new THREE.Vector3());
    localPoint.copy(point).sub(this.center);
    mat.compose(localPoint, q, scale);
    return localPoint;
  }

  _buildRocks(centerWorld) {
    const scaleV = new THREE.Vector3();
    const mat4 = new THREE.Matrix4();
    for (let i = 0; i < ROCK_COUNT; i++) {
      const s = this._sampleSurface(centerWorld, 8, SCATTER_RADIUS);
      if (!s) continue;
      const rarity = rollRarity(Math.random);
      const size = 0.7 + Math.random() * 1.3;
      const mesh = new THREE.Mesh(this._rockGeo, this._rockMats[RARITIES.indexOf(rarity)]);
      const unit = size * this._rockUnit;
      scaleV.set(unit, unit * (0.8 + Math.random() * 0.5), unit);
      const localPoint = this._standMatrix(s.point, s.up, scaleV, mat4);
      mesh.applyMatrix4(mat4);
      // Sink slightly so it reads as embedded in the ground.
      mesh.position.copy(localPoint).addScaledVector(s.up, -size * 0.25);
      mesh.castShadow = true;
      this._group.add(mesh);
      const collider = { local: localPoint.clone(), r: size * 1.15 };
      this.colliders.push(collider);
      this.rocks.push({ mesh, rarity, localPos: localPoint.clone(), collider });
    }
  }

  /**
   * Animate wildlife. Called by whoever owns the patch (on-foot controller
   * passes the avatar position so animals notice it; flight passes null).
   * @param {number} dt
   * @param {THREE.Vector3|null} avatarWorld
   */
  update(dt, avatarWorld = null) {
    this.wildlife.update(dt, avatarWorld);
  }

  /**
   * Find the nearest mineable rock within `range` of a world position.
   * @returns {{ rock: object, dist: number } | null}
   */
  nearestRock(worldPos, range) {
    let best = null;
    let bestDist = range;
    for (const rock of this.rocks) {
      this._tmp.copy(this.center).add(rock.localPos);
      const d = this._tmp.distanceTo(worldPos) - (rock.collider?.r ?? 0);
      if (d < bestDist) {
        bestDist = d;
        best = rock;
      }
    }
    return best ? { rock: best, dist: bestDist } : null;
  }

  /** Remove a mined rock from the world (and its collider). */
  removeRock(rock) {
    const i = this.rocks.indexOf(rock);
    if (i === -1) return;
    this._group.remove(rock.mesh);
    this.rocks.splice(i, 1);
    if (rock.collider) rock.collider.dead = true;
  }

  /** Tear down all scattered geometry. */
  dispose() {
    this.planet.group.remove(this._group);
    for (const rock of this.rocks) this._group.remove(rock.mesh);
    this.rocks.length = 0;
    if (this._ownsRockGeo) this._rockGeo.dispose();
    this._rockMats.forEach((m) => m.dispose());
    this.wildlife.dispose();
  }
}

/** Scanned stone with glowing veins in the cracks, coloured by rarity. */
function createOreMaterial(rarity, scan) {
  const vein = RARITY_COLOR[rarity.id].clone();
  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color(rarity.color).lerp(new THREE.Color(0xffffff), 0.45),
    map: scan?.map ?? null, normalMap: scan?.normalMap ?? null,
    emissive: vein.multiplyScalar(0.25 + rarity.emissive * 1.4),
    roughness: 0.6, metalness: 0.25, flatShading: !scan,
  });
  if (!scan) return material;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vOre;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvOre = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vOre;')
      .replace('#include <emissivemap_fragment>', `
        vec3 q = vOre * 5.0 + 0.6 * sin(vOre.yzx * 9.0);
        float seam = abs(sin(q.x + sin(q.y * 1.3)) + sin(q.z + sin(q.x * 0.9)));
        float veins = smoothstep(0.16, 0.0, seam);
        totalEmissiveRadiance *= veins;
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuse, veins * 0.6);`);
  };
  material.customProgramCacheKey = () => 'ore-veins';
  return material;
}

const UP = new THREE.Vector3(0, 1, 0);
