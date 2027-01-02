import * as THREE from 'three';
import { getGlowTexture } from '../fx/textures.js';
import { SUN_POSITION, SUN_RADIUS } from '../world/constants.js';

/**
 * The system's star: the single real light source in the game.
 *
 * Three parts:
 *  - a DirectionalLight whose direction tracks sun→player every frame, so
 *    planets near the player are lit correctly (day/night, sunsets);
 *    it also carries the game's one shadow camera, a tight box around the
 *    player for ship-and-nearby-terrain shadows (cheap on mobile)
 *  - an HDR emissive disc at the sun's world position (blooms hard)
 *  - additive glow sprites for corona falloff
 */
/** Against the sun's own intensity. */
const MOONLIGHT = new THREE.Color(0.030, 0.044, 0.078);

export class Sun {
  /** @param {import('../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;

    // Render-space position (absolute minus origin offset, maintained via
    // shift subscription).
    this.position = SUN_POSITION.clone();

    this.light = new THREE.DirectionalLight(0xfff0dc, 3.4);
    this.light.castShadow = true;
    // Leaf shadows need the texel density on desktop; the mobile GPU budget
    // keeps the original 1K.
    const shadowRes = game.engine.isMobile ? 1024 : 3072;
    this.light.shadow.mapSize.set(shadowRes, shadowRes);
    const shadowCam = this.light.shadow.camera;
    shadowCam.right = 0; // sized in _aimShadows()
    shadowCam.near = 1;
    shadowCam.far = 500;
    this.light.shadow.bias = -0.0006;
    game.engine.scene.add(this.light);
    game.engine.scene.add(this.light.target);

    // Ambient fill: faint cool starlight in space, blended toward bright
    // SKYLIGHT near an atmosphere world's day side (update()) — without it,
    // every shadowed leaf and trunk renders blue-black (playtest: "the
    // trees are blue and black").
    this.fill = new THREE.HemisphereLight(0x21293c, 0x0a0c12, 1);
    game.engine.scene.add(this.fill);
    this._spaceSky = new THREE.Color(0x21293c).multiplyScalar(0.55);
    this._spaceGround = new THREE.Color(0x0a0c12).multiplyScalar(0.55);
    this._spaceLight = this.light.color.clone();
    this._tint = new THREE.Color();
    this._anchor = new THREE.Vector3();
    /** Axes across the shadow box, for culling casters. */
    this.shadowRight = new THREE.Vector3();
    this.shadowUp = new THREE.Vector3();
    game.engine.scenePass.sunLight = this.light;
    this._upTmp = new THREE.Vector3();
    this._horizon = new THREE.Color();
    /** Average colour of the ground light bounces off. */
    this._bounce = new THREE.Color(0.16, 0.15, 0.1);

    // The disc: HDR emissive so tone mapping + bloom render a convincing star.
    this.disc = new THREE.Mesh(
      new THREE.SphereGeometry(SUN_RADIUS, 24, 16),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(8.5, 6.7, 4.6), fog: false }) // dimmed per playtest (glare),
    );
    this.disc.position.copy(this.position);
    game.engine.scene.add(this.disc);

    // Corona: two nested additive sprites.
    const glowTex = getGlowTexture(256, 1.6);
    this.corona = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTex,
      color: new THREE.Color(0.3, 0.2, 0.1), // dimmed per playtest
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }));
    this.corona.scale.setScalar(SUN_RADIUS * 3.4);
    this.corona.position.copy(this.position);
    game.engine.scene.add(this.corona);

    this.coronaInner = new THREE.Sprite(new THREE.SpriteMaterial({
      map: getGlowTexture(256, 3.2),
      color: new THREE.Color(1.5, 1.1, 0.58), // dimmed per playtest
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }));
    this.coronaInner.scale.setScalar(SUN_RADIUS * 1.9);
    this.coronaInner.position.copy(this.position);
    game.engine.scene.add(this.coronaInner);

    // Neighbouring systems get their own visible star (disc + coronas share
    // the home star's geometry/materials). The DirectionalLight and shadow
    // rig follow whichever star is NEAREST the player.
    this.extraStars = [];
    for (const sys of (game.starSystems ?? []).slice(1)) {
      const disc = new THREE.Mesh(this.disc.geometry, this.disc.material);
      const corona = new THREE.Sprite(this.corona.material);
      corona.scale.copy(this.corona.scale);
      const coronaInner = new THREE.Sprite(this.coronaInner.material);
      coronaInner.scale.copy(this.coronaInner.scale);
      game.engine.scene.add(disc, corona, coronaInner);
      this.extraStars.push({ sys, disc, corona, coronaInner });
    }

    this._sunDir = new THREE.Vector3();
    this._nearest = new THREE.Vector3();

    game.origin.onShift((delta) => {
      this.position.sub(delta);
      this.disc.position.copy(this.position);
      this.corona.position.copy(this.position);
      this.coronaInner.position.copy(this.position);
    });
  }

  /** Direction from the sun toward a point (i.e. the light's travel dir). */
  getLightDirection(target, point) {
    return target.copy(point).sub(this.position).normalize();
  }

  update() {
    const player = this.game.player;
    if (!player) return;

    // Extra-system stars ride their (origin-shifted) system anchors.
    let nearestPos = this.position;
    let nearestSq = this.position.distanceToSquared(player.position);
    for (const star of this.extraStars) {
      star.disc.position.copy(star.sys.render);
      star.corona.position.copy(star.sys.render);
      star.coronaInner.position.copy(star.sys.render);
      const d = star.sys.render.distanceToSquared(player.position);
      if (d < nearestSq) { nearestSq = d; nearestPos = star.sys.render; }
    }

    // Keep the directional light + shadow box centered on the player, lit
    // from the NEAREST system's star.
    this._sunDir.copy(player.position).sub(nearestPos).normalize();

    // Day/night: near a planet, rotate the light by that planet's spin so
    // the ground lighting agrees with its (rotated) atmosphere terminator —
    // stand on the surface and the sun genuinely crosses the sky.
    const nearPlanet = this.game.universe?.playerContext?.planet;
    if (nearPlanet) {
      this._sunDir.applyAxisAngle(nearPlanet.up, nearPlanet.spinAngle);
    }


    let moonlit = 0;

    // Near a planet the air decides the light: it warms and dims a low sun and
    // turns the sky itself into a light source. Both fade out with altitude,
    // so space and airless worlds keep hard sunlight and dim starlight.
    const ctx = this.game.universe?.playerContext;
    const film = this.game.engine.filmPass;
    const air = this.game.engine.scenePass.air;
    this.light.color.copy(this._spaceLight);
    this.fill.color.copy(this._spaceSky);
    this.fill.groundColor.copy(this._spaceGround);
    this.fill.position.set(0, 1, 0);
    air.uFog.value.x = 0;
    film.auto = 0;
    const mirror = this.game.engine.scenePass.mirror;
    if (mirror) mirror.planetCenter = null;
    let ambience = 0;
    if (nearPlanet && ctx) {
      const d = nearPlanet.descriptor;
      const up = this._upTmp.copy(player.position).sub(nearPlanet.group.position).normalize();
      const elevation = up.dot(nearPlanet.sunDir);
      this.fill.position.copy(up);
      const shell = d.hasAtmosphere ? d.atmosphereHeight : 300;
      const low = THREE.MathUtils.clamp(1.15 - ctx.altitude / shell, 0, 1);
      film.auto = low;
      if (mirror && low > 0.5) mirror.planetCenter = nearPlanet.group.position;
      air.uCenter.value.copy(nearPlanet.group.position);
      // Under a black sky the meter reads far too dark; don't chase it.
      film.most = d.hasAtmosphere ? 3.8 : 0.8;
      // A city at night should read as night: bright signs, dark sky.
      const town = this.game.cities?.near;
      const inTown = town ? 1 - THREE.MathUtils.smoothstep(town.away, 450, 900) : 0;
      film.key = (d.exposureKey ?? 0.19) * (1 - 0.56 * inTown * (town?.city?.night ?? 0));
      const settled = THREE.MathUtils.clamp((1.15 - ctx.altitude / shell - 1) * 10, 0, 1);
      moonlit = d.hasAtmosphere ? settled * THREE.MathUtils.smoothstep(-elevation, 0.11, 0.24) : 0;
      if (moonlit > 0) this._sunDir.copy(nearPlanet.sunDir).addScaledVector(up, -2 * elevation).negate();
      // After sunset the ground itself is in the way of the sun.
      const risen = THREE.MathUtils.smoothstep(elevation, -0.1, 0.03);
      this.light.color.lerp(this._tint.copy(this._spaceLight).multiplyScalar(risen), low);
      if (d.hasAtmosphere) {
        const day = nearPlanet.daylight;
        ambience = low * THREE.MathUtils.smoothstep(elevation, -0.24, -0.08); // stars come out well after sunset
        this.light.color.lerp(this._tint.copy(this._spaceLight).multiply(day.sun).multiplyScalar(1.12), low);
        // Skylight: the dome's average radiance over a hemisphere, lifted a
        // little for the light that bounces around between leaves.
        this._tint.copy(day.zenith).multiplyScalar(0.5).add(this._horizon.copy(day.horizon).multiplyScalar(0.5));
        const sky = this._tint.multiplyScalar(Math.PI * 1.55);
        this.fill.color.lerp(sky, low);
        this._horizon.copy(this.light.color).multiplyScalar(this.light.intensity * Math.max(0, elevation)).add(sky);
        this.fill.groundColor.lerp(this._horizon.multiply(this._bounce), low);

        // Ground mist: thickest at dawn and dusk.
        const mist = Math.exp(-ctx.altitude / 30) * low;
        air.uFog.value.x = mist * (1 - 0.72 * inTown) * d.hazeDensity * (0.0035 + 0.0085 * Math.exp(-Math.max(0, elevation) * 4.5));
        air.uGround.value = this._anchor.distanceTo(nearPlanet.group.position) - (this.game.mode === 'onfoot' ? 0 : ctx.altitude);
        air.uSunDir.value.copy(nearPlanet.sunDir);
        air.uMistSun.value.copy(this.light.color).multiplyScalar(this.light.intensity * 0.3);
        air.uMistSky.value.copy(day.horizon).multiplyScalar(0.7);
      }
    }
    // After dark the sun's lamp stands in for the moon, across the sky from
    // where the sun went down. It changes places while it is out.
    if (moonlit > 0) this.light.color.copy(MOONLIGHT).multiplyScalar(moonlit);
    this._aimShadows(player);
    this._placeDisc(nearPlanet, nearestPos, film.auto);
    /** 0 = deep space/night … 1 = full daylight; the stars and DeepSky fade on it. */
    this.daylight = ambience;
  }

  /**
   * From the ground the sun has to stand where its light comes from, which is
   * turned by the planet's spin. The disc shrinks away at its true place on
   * the way down and grows back, at a natural size, in the local sky.
   */
  _placeDisc(planet, starPos, low) {
    const landed = planet && low > 0.5;
    const size = planet ? Math.abs(low * 2 - 1) : 1;
    for (const star of [this, ...this.extraStars]) {
      const home = star === this ? this.position : star.sys.render;
      const mine = home === starPos;
      star.disc.visible = star.corona.visible = star.coronaInner.visible = mine || !landed;
      if (!mine) continue;
      let scale = Math.max(size, 1e-3);
      for (const part of [star.disc, star.corona, star.coronaInner]) part.position.copy(home);
      if (landed) {
        const eye = this.game.engine.camera.position;
        const distance = home.distanceTo(eye);
        for (const part of [star.disc, star.corona, star.coronaInner]) {
          part.position.copy(eye).addScaledVector(planet.sunDir, distance);
        }
        scale *= Math.min(1, (distance * 0.02) / SUN_RADIUS);
      }
      star.disc.scale.setScalar(scale);
      star.corona.scale.setScalar(SUN_RADIUS * 3.4 * scale);
      star.coronaInner.scale.setScalar(SUN_RADIUS * 1.9 * scale);
    }
  }

  /**
   * Centre the shadow box on whoever is being played. It grows for very large
   * hulls and tightens on foot, where crisp shadows matter most.
   */
  _aimShadows(player) {
    const { shadow } = this.light;
    const walking = this.game.mode === 'onfoot' && this.game.onfoot;
    const half = walking ? Math.min(140, Math.max(62, player.radius * 1.3)) : Math.max(90, player.radius * 1.5);
    const cam = shadow.camera;
    if (cam.right !== half) {
      cam.left = cam.bottom = -half;
      cam.right = cam.top = half;
      cam.far = Math.max(500, 240 + half * 2);
      cam.updateProjectionMatrix();
      // Offset along the surface normal, in metres: a few shadow texels.
      shadow.normalBias = (half * 2 / shadow.mapSize.x) * 1.25;
    }
    // Move the box in whole shadow texels, or every edge crawls as you walk.
    const anchor = this._anchor.copy(walking ? this.game.onfoot.avatar.position : player.position);
    const texel = (half * 2) / shadow.mapSize.x;
    const dir = this._sunDir;
    this.shadowRight.set(0, 1, 0).cross(dir);
    if (this.shadowRight.lengthSq() < 1e-6) this.shadowRight.set(1, 0, 0);
    this.shadowRight.normalize();
    this.shadowUp.crossVectors(dir, this.shadowRight);
    const target = this.light.target.position.copy(anchor);
    const planet = this.game.universe?.playerContext?.planet;
    if (planet) {
      // The grid is fixed to the planet; world space shifts under the player.
      target.sub(planet.group.position);
      for (const axis of [this.shadowRight, this.shadowUp]) {
        const along = target.dot(axis);
        target.addScaledVector(axis, Math.round(along / texel) * texel - along);
      }
      target.add(planet.group.position);
    }
    this.light.position.copy(target).addScaledVector(dir, -180);
  }
}
