/**
 * Surface look-dev harness: stands the on-foot avatar at named kinds of
 * terrain with the sun at a chosen elevation and writes one PNG per view.
 *
 * The frame loop is stopped and stepped by hand, so the slow software
 * renderer draws only the frames that are captured.
 *
 * Usage:
 *   node tools/surface-shots.mjs <outDir> [--url http://localhost:5173/]
 *     [--views forest:18,forest:45:-25,mountain:30] [--size 1280x720]
 *     [--mobile] [--eval "js run before the first capture"]
 *     [--run <seconds>] [--sprint]   the explorer runs forward first
 *     [--herd <metres>]              the nearest herd grazes that far ahead
 *     [--first]                      first-person view
 *     [--town <n>] [--at x,z,lookX,lookZ] [--cam x,y,z,lookX,lookY,lookZ]
 *                                    for the site "town": which one, where the
 *                                    explorer stands, or a free camera (metres)
 *
 * View syntax: site[:sunElevationDeg[:pitchDeg[:yawDeg[:eyeHeight]]]]
 * Sites: forest, meadow, shore, mountain, cliff, desert, ice, volcanic,
 * rocky, town. Yaw 0 faces 60 degrees off the sun; 60 faces straight at it.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};
const outDir = args[0] ?? 'shots';
const url = opt('url', 'http://localhost:5173/');
const views = opt('views', 'forest:20,forest:50:-30,meadow:35,mountain:30').split(',');
const [width, height] = opt('size', '1280x720').split('x').map(Number);
const mobile = args.includes('--mobile');
const run = Number(opt('run', '0'));
const herd = Number(opt('herd', '0'));
const town = { n: Number(opt('town', '0')), at: opt('at', '20,-3,0,4').split(',').map(Number), cam: opt('cam', null)?.split(',').map(Number) ?? null };
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? '/opt/pw-browsers/chromium',
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--disable-dev-shm-usage'],
});
const page = await browser.newPage({ viewport: { width, height } });
page.setDefaultTimeout(600000);
if (mobile) {
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', {
    get: () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile',
  }));
}
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning' || m.text().startsWith('[shots]')) {
    console.log(`[${m.type()}] ${m.text().slice(0, 1500)}`);
  }
});
page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));

await page.goto(url);
// Stop drawing at once, or the slow renderer starves the loaders.
await page.waitForFunction(() => window.__game && (window.__game.engine.stop(), 1), null, { polling: 50 });
await page.waitForFunction(() => document.querySelector('.model-loading.done'), null, { polling: 250 });
await page.keyboard.press('Enter');

await page.evaluate(() => {
  const g = window.__game;
  window.__near = new URLSearchParams(location.search).has('low');
  const V = g.player.position.constructor;
  const ARCH = { desert: 'desert', ice: 'ice', volcanic: 'volcanic', rocky: 'rocky' };

  const slopeAt = (p, d) => {
    const n = p.sampler.normal(d, 6, new V());
    return 1 - n.dot(d);
  };
  const score = (kind, p, d) => {
    const desc = p.descriptor;
    const h = p.sampler.height(d.x, d.y, d.z);
    const h01 = h / desc.relief;
    if (desc.hasOcean && h < 1.5) return -1;
    const s = slopeAt(p, d);
    const near = (x, c, w) => Math.exp(-(((x - c) / w) ** 2));
    const noise = window.__shotNoise?.(p, d) ?? 0;
    const lat = Math.abs(d.dot(p.up));
    switch (kind) {
      case 'forest': return near(h01, 0.18, 0.07) * near(s, 0.01, 0.03) * noise * (lat < 0.45 ? 1 : 0);
      case 'meadow': return near(h01, 0.14, 0.06) * near(s, 0.01, 0.03) * (1 - noise) * (lat < 0.45 ? 1 : 0);
      case 'volcanic': if (window.__near) return near(h, 5, 3) * near(s, 0.01, 0.04); return near(h01, 0.2, 0.15) * near(s, 0.02, 0.05);
      case 'shore': return near(h, 3, 1.2) * near(s, 0.01, 0.04) * (lat < 0.45 ? 1 : 0);
      case 'mountain': return near(h01, 0.55, 0.12) * near(s, 0.08, 0.08) * (lat < 0.5 ? 1 : 0);
      case 'cliff': return near(h01, 0.35, 0.2) * near(s, 0.35, 0.12) * (lat < 0.5 ? 1 : 0);
      default: return near(h01, 0.2, 0.15) * near(s, 0.02, 0.05);
    }
  };

  window.__shots = {
    async site(kind, town) {
      this.townView = kind === 'town' ? town : null;
      const site = this.townView && g.settlements.sites[town.n];
      this.town = site;
      const planet = site ? site.planet : ARCH[kind]
        ? g.universe.planets.find((p) => p.descriptor.archetype === ARCH[kind])
        : g.universe.planets[0];
      const { SimplexNoise } = await import('/src/core/math/noise.js');
      const bn = new SimplexNoise(`${planet.descriptor.seed}:biome`);
      window.__shotNoise = (p, d) => {
        const n = (bn.noise3(d.x * 7 + 41, d.y * 7 + 41, d.z * 7 + 41) - 0.15) / 0.45;
        return Math.max(0, Math.min(1, n));
      };
      let best = null;
      let bestScore = -1;
      const N = 12000;
      if (site) best = site.dir.clone();
      else for (let i = 0; i < N; i++) {
        const y = 1 - (2 * i) / N;
        const r = Math.sqrt(1 - y * y);
        const a = i * 2.399963;
        const d = new V(Math.cos(a) * r, y, Math.sin(a) * r);
        const sc = score(kind, planet, d);
        if (sc > bestScore) { bestScore = sc; best = d; }
      }
      if (g.onfoot.active) g.onfoot._board();
      if (g.approach.scatter) { g.approach.scatter.dispose(); g.approach.scatter = null; }
      planet.spinRate = 0;
      const h = planet.sampler.height(best.x, best.y, best.z);
      g.player.position.copy(planet.group.position).addScaledVector(best, planet.radius + h + 2);
      g.player.velocity.set(0, 0, 0);
      g.origin.update(g.player.position);
      this.planet = planet;
      this.dir = best;
      await (await import('/src/world/forest/PlantAssets.js')).getPlantAssets().load();
      await (await import('/src/life/LifeAssets.js')).preload('people/explorer', 'people/clips',
        ...['deer', 'horse', 'goat', 'sheep', 'camel', 'goose'].map((n) => `animals/${n}`));
      if (site) {
        await g.settlements._build(site);
        await (await import('/src/life/LifeAssets.js')).preload('people/clips', ...site.people.people.map((p) => `people/${p.model}`));
        const t = site.town.point(town.at[0] + 14, town.at[1] + 10).normalize();
        g.player.position.copy(planet.group.position).addScaledVector(t, planet.radius + site.height + 2);
        console.log(`[shots] ${site.name} on ${planet.descriptor.name} (${planet.descriptor.archetype}), ${site.people.people.length} people`);
      }
      const { loadTerrainTextures } = await import('/src/world/terrain/TerrainTextures.js');
      const layers = await loadTerrainTextures(g.engine.renderer);
      console.log(`[shots] ${kind} on ${planet.descriptor.name} h01=${(h / planet.descriptor.relief).toFixed(2)} score=${bestScore.toFixed(2)} groundLayers=${layers}`);
    },

    sun(elevDeg) {
      const planet = this.planet;
      const target = Math.sin((elevDeg * Math.PI) / 180);
      const star = planet.starRender ?? g.sun.position;
      const base = star.clone().sub(planet.group.position).normalize();
      let bestA = 0;
      let bestE = 9;
      for (let i = 0; i < 1440; i++) {
        const a = (i / 1440) * Math.PI * 2;
        const e = Math.abs(base.clone().applyAxisAngle(planet.up, a).dot(this.dir) - target);
        if (e < bestE) { bestE = e; bestA = a; }
      }
      planet.spinAngle = bestA;
      planet.sunDir.copy(base).applyAxisAngle(planet.up, bestA);
    },

    step(n, dt = 1 / 30) {
      for (let i = 0; i < n; i++) { g.engine.elapsed += dt; g._update(dt, g.engine.elapsed); }
    },

    enter() {
      for (const e of [...g.enemies.enemies]) g.enemies.remove(e);
      g.player.velocity.set(0, 0, 0);
      g.onfoot._disembark(this.planet);
      // Stand clear of the parked hull, in the spot with the most open space.
      const a = g.onfoot.avatar;
      if (this.town) {
        const [x, z] = this.townView.at;
        this.town.town.point(x, z, a.position).add(this.planet.group.position);
        this.settle();
        return;
      }
      const t = new V(0, 1, 0).cross(this.dir).normalize();
      const home = a.position.clone();
      a.position.addScaledVector(t, 30);
      this.step(1);
      this.settle();
      const centre = this.planet.group.position;
      let best = null;
      let room = -1;
      for (let i = 0; i < 90; i++) {
        const p = home.clone().addScaledVector(t.clone().applyAxisAngle(this.dir, (i % 15 - 7) * 0.09), 22 + Math.floor(i / 15) * 4);
        p.addScaledVector(p.clone().sub(centre).normalize(), -this.planet.getAltitude(p) + 0.05);
        const clear = Math.min(9, ...g.vegetation.colliders.map((c) => p.distanceTo(c.local.clone().add(centre)) - c.r));
        if (clear > room) { room = clear; best = p; }
      }
      a.position.copy(best);
      a.velocity.set(0, 0, 0);
      this.step(2);
    },

    look(pitchDeg, yawDeg, eye) {
      const a = g.onfoot.avatar;
      const sun = this.planet.sunDir.clone();
      sun.addScaledVector(a.up, -sun.dot(a.up)).normalize();
      a.forward.copy(sun).applyAxisAngle(a.up, ((60 - yawDeg) * Math.PI) / 180);
      if (this.town) {
        const [x, z, lx, lz] = this.townView.at;
        const { town: t } = this.town;
        a.forward.copy(t.x).multiplyScalar(lx - x).addScaledVector(t.z, lz - z).normalize();
      }
      a.pitch = (pitchDeg * Math.PI) / 180;
      this.eye = eye;
    },

    /** Hold "forward" for a while; the camera ends up where running puts it. */
    run(seconds, sprint) {
      g.input.keys.add('KeyW');
      if (sprint) g.input.keys.add('ShiftLeft');
      for (let t = 0; t < seconds; t += 1 / 30) { g.input.update(); this.step(1); }
      g.input.keys.clear();
    },

    /** Bring the nearest herd into view, grazing. */
    herd(metres) {
      const life = g.onfoot.scatter.wildlife;
      const a = g.onfoot.avatar;
      const centre = this.planet.group.position;
      const h = life.herds[0];
      if (!h) return;
      console.log(`[shots] herd of ${h.members.length} ${h.kind}, others ${life.herds.slice(1).map((x) => x.kind)}`);
      h.spec = { ...h.spec, shy: 1 };
      h.home = a.position.clone().addScaledVector(a.forward, metres).sub(centre);
      life._ground(h.home);
      for (const m of h.members) { m.local.copy(life._near(h.home, 2 + h.members.length * h.spec.hip * 0.9)); m.dir.applyAxisAngle(a.up, Math.random() * 6); }
      this.step(50);
    },

    /** Build every wanted terrain patch now instead of over many frames. */
    settle() {
      // Let the air fill with whatever is in it here.
      const weather = g.systems.find((x) => x.name === 'weather')?.system;
      for (let i = 0; i < 90 && weather; i++) weather.update(1 / 15, (g.engine.elapsed += 1 / 15));
      const terrain = this.planet.terrain;
      const budget = terrain.buildBudgetMs;
      terrain.buildBudgetMs = 1e9;
      g.vegetation.buildBudgetMs = 1e9;
      this.step(12);
      terrain.buildBudgetMs = budget;
      g.vegetation.buildBudgetMs = undefined;
    },

    capture() {
      g.engine.setResolutionScale(1);
      if (this.eye) {
        g.engine.camera.position.addScaledVector(g.onfoot.avatar.up, this.eye - 1.75);
        g.engine.camera.updateMatrixWorld();
        g.vegetation.cullNow();
      }
      if (this.town && this.townView.cam) {
        const c = this.townView.cam;
        const { town: t } = this.town;
        const camera = g.engine.camera;
        const world = (x, y, z) => t.point(x, z).addScaledVector(t.up, y).add(this.planet.group.position);
        camera.position.copy(world(c[0], c[1], c[2]));
        camera.up.copy(t.up);
        camera.lookAt(world(c[3], c[4], c[5]));
        camera.fov = 50;
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld();
        g.vegetation.cullNow();
      }
      const { info } = g.engine.renderer;
      info.autoReset = false;
      info.reset();
      const t0 = performance.now();
      g.engine.filmPass.resetExposure();
      g.engine.composer.render();
      const gl = g.engine.renderer.getContext();
      gl.finish();
      const total = info.render.triangles;
      info.autoReset = true;
      const plants = {};
      for (const layer of g.vegetation.active?.layers ?? []) {
        for (const pool of layer.pools) {
          for (const [view, key] of [[pool.view, layer.name], [pool.shade, `${layer.name}-shadow`]]) {
            if (!view || !layer._visible) continue;
            const tris = view.meshes.reduce((n, m) => n + m.geometry.index.count / 3, 0) * view.count;
            plants[key] = Math.round((plants[key] ?? 0) + tris / 1000);
          }
        }
      }
      console.log(`[shots] plant triangles in thousands ${JSON.stringify(plants)}, whole frame ${Math.round(total / 1000)}`);
      const data = g.engine.canvas.toDataURL('image/png');
      console.log(`[shots] render ${(performance.now() - t0).toFixed(0)} ms, draw calls ${info.render.calls}`);
      return data;
    },
  };
});

const preEval = opt('eval', null);
let currentSite = null;
for (const view of views) {
  const [site, sun = '35', pitch = '-4', yaw = '0', eye = '1.75'] = view.split(':');
  if (site !== currentSite) {
    await page.evaluate((s) => window.__shots.site(s[0], s[1]), [site, town]);
    currentSite = site;
    await page.evaluate((s) => window.__shots.sun(s), Number(sun));
    await page.evaluate(() => { window.__shots.step(3); window.__shots.enter(); });
    if (args.includes('--first')) await page.evaluate(() => { window.__game.onfoot.firstPerson = true; });
    if (preEval) await page.evaluate(preEval);
  }
  const data = await page.evaluate(([s, p, y, e, run, sprint, herd]) => {
    window.__shots.sun(s);
    window.__shots.look(p, y, e);
    window.__shots.settle();
    window.__shots.look(p, y, e);
    window.__shots.step(12, 1 / 15); // let the camera come to rest
    if (herd) window.__shots.herd(herd);
    if (run) window.__shots.run(run, sprint);
    return window.__shots.capture();
  }, [Number(sun), Number(pitch), Number(yaw), Number(eye), run, args.includes('--sprint'), herd]);
  const file = join(outDir, `${view.replaceAll(':', '_')}.png`);
  writeFileSync(file, Buffer.from(data.split(',')[1], 'base64'));
  console.log(`saved ${file}`);
}
await browser.close();
