# Starfall Frontier — Complete Developer Handoff

_The **single, current** handoff for everything built so far. **Current build:
BUILD 43.** Development branch `claude/handoff-md-verify-uxi68e`;
every published build is also pushed to the default branch
`claude/3d-space-exploration-game-ogrezx`, whose workflow publishes to
`gh-pages`. This file has three parts:_

- **PART A — The complete game**: everything that exists right now, by topic,
  with current numbers. Read this to understand the game.
- **PART B — Build-by-build history** (base game → BUILD 43): the full
  changelog with per-build rationale and the playtest quotes that drove it.
- **PART C — Deep architecture reference**: the code-level documentation
  (ship system, services, save schema, event catalogue…). Written around
  BUILD 21 — read the **corrections block** at its top first.

Companion docs: `DEPLOY.md` (Netlify click-by-click), `LOCAL_DEV.md` (run on a
Mac / iPhone-over-Wi-Fi), `README.md`.

---

# PART A — THE COMPLETE GAME

## A1. What this is & how it's played

A browser space game (Vite + three.js r170, all JavaScript, no plugins, no
login): fly a 6-DOF ship through a procedurally generated multi-star universe,
descend through atmospheres to planet surfaces **with no loading screens**,
walk on foot, mine, trade, fight, command fleets, raid the enemy fortress —
through photo-scanned forests, and visit towns whose people talk, trade and
give out work (BUILD 41), and through living cities with cars, police, raider
camps and a twelve-mission story (BUILD 42), drawn from photo scans and lit
like a photograph (BUILD 43).

**Publish ritual** (how every build reaches the player): bump the build stamp
in `src/ui/Screens.js` → `npm run build` → zip `dist/` to
`builds/starfall-frontier-buildNN.zip` (delete the old zip) → commit → push the
dev branch → push `HEAD:claude/3d-space-exploration-game-ogrezx` → wait for the
new `gh-pages` SHA (`git ls-remote origin gh-pages`) → hand out the pinned link
`https://rawcdn.githack.com/climberkeenan-tech/Code-project-experiment-1/<gh-pages-SHA>/index.html`.
The SHA-pinned link defeats CDN caching; the player confirms the stamp on the
start screen. localStorage is shared across builds (same origin), so saves
survive updates.

## A2. Game modes (start screen)

| Mode | What it is |
|------|------------|
| **▶ Survival** | The full game: start with the SF-10 and 0 credits, mine/trade/fight to progress. Enter/Space starts it. |
| **✦ Creative** | Unlimited credits, every ship unlocked (mission locks bypassed), purchases free. Saves are sandboxed: creative never writes the survival save. Key `C`. |

_(The BUILD 26–28 World Editor was REMOVED in BUILD 29 — tree quality was
prioritized over designer tooling; see A11 and PART B.)_

Also on the start screen: the model-loading gate (the game cannot start until
all 12 GLB hulls are loaded — no stand-in flash), **Reset progress**
(two-tap confirm), and the hand-edited build stamp.

## A3. The ships — 13 catalog entries, 12 hand-authored GLB hulls

All flyable hulls are player-authored **Meshy** models, compressed to meshopt
GLB (~0.5–1.2 MB each, `public/models-glb/`). Registry: `MODELS` in
`src/ship/ModelShips.js` (url, `targetLength`, `yaw:-Math.PI/2` because Meshy
authors the nose along −X, measured per-thruster `anchors`). Catalog:
`PLAYER_SHIPS` in `src/ship/ShipFactory.js`.

Since BUILD 39 every hull unlocks by **player level** (`unlockLevel`, one new
hull per 10 levels, playtest-chosen order — mission ship-grants are gone).
XP comes from playing, sqrt-scaled so paydays can't skip rungs (BUILD 40):
kills 8·√credits, missions 6·√reward, ore sales 2·√value; cumulative XP to
reach level L = 28·(L−1)^1.8 (level 10 ≈ 1.5k XP — a solid first session;
level 120 ≈ 152k — a campaign). `core/Progression.js`; level shows as "LV n"
on the HUD; creative ignores locks. Level gates AVAILABILITY only — credits
still buy the hull.

| id | name | unlock Lv | cost | hull | shield | weapon | model | special |
|----|------|---------:|-----:|-----:|-------:|-------:|-------|---------|
| `starter` | SF-10 Sentinel | 1 (free) | 0 | 1 | 1 | 1 | starter | — |
| `explorer` | SF-20 Nebula Gunship | 10 | 320 | 1.25 | 1.2 | 1 | gunship | — |
| `interceptor` | SF-30 Kestrel | 20 | 800 | 1.5 | 1.45 | 1 | gunship ×1.18 | — |
| `frigate` | SF-50 Aegis Gunner | 30 | 2,080 | 2.2 | 2.1 | 1.5 | aegis | gunner line |
| `battlecruiser` | SF-70 Bastion Gunner | 40 | 6,400 | 3.4 | 3.1 | 2.0 | bastion | gunner line |
| `sovereign` | SF-100 Sovereign | 50 | 20,800 | 5.2 | 4.6 | 1 | procedural | reserved for a future model |
| `battleship` | SF-85 Obsidian Dreadnought | 60 | 12,800 | 7 | 5.5 | 1 | dreadnought | capital; turrets 4, hangar 4 (belly launch) |
| `carrier` | SF-110 Vanguard | 70 | 40,000 | 11 | 8 | 1 | flagship | capital; turrets 2, **hangar 15** (flank launch); noLanding |
| `aethelred` | SF-200 Aethelred | 80 | 90,000 | 16 | 12 | 2.5 | aethelred | hangar 15 + gunnerHangar 5 (lower-side launch); turrets 4; noLanding |
| `nighthawk` | SF-45 Night Hawk | 90 | 1,400 | 2.0 | 1.9 | 1.4 | nighthawk | G = call 1–40 allied reinforcements |
| `wedge` | SF-55 Void Wedge | 100 | 2,500 | 2.3 | 2.2 | 1.45 | wedge | — |
| `falcon` | SF-60 Falcon | 110 | 5,000 | 2.6 | 2.5 | 1.5 | falcon | — |
| `stardestroyer` | SF-150 Star Destroyer | 120 | 30,000 | 9 | 7 | 2.0 | stardestroyer | G = **fleet call** (A7); turrets 3; noLanding |

_Locked hulls show 🔒 "unlocks at level N" + a level progress bar in the shop
(sorted by unlock level). Catalog `level` mirrors `unlockLevel`._

Non-player hulls: `leviathan` (the enemy fortress, targetLength 2600) and the
enemy fleet flies the same 12 hulls natural-coloured via `ENEMY_MODEL_MAP`
(hostiles are identified by HUD brackets + red radar blips + reddish engine
glow, never by a repaint).

**Engine flames** are measured, not guessed: each model carries per-nozzle
`anchors` measured from rear-facing vertex clusters, one flame per bell,
sized by nozzle spacing (`modelEngineAnchors`). Engine anchors stay UNSCALED
(EngineGlow is parented inside the scaled visual); hardpoints must be scaled
(world-space math). Get this backwards and flames drift into the hull — it
happened once (BUILD 17 fixed it).

## A4. Flight, weapons, feel

6-DOF flight (mouse steer + W/S throttle, A/D roll, Q/E strafe, Shift boost
×2.4, X brake), base max speed 240 × engine multiplier, altitude-scaled speed
in atmosphere, entry heat, gravity. Landing (`L`) auto-lands with full stop —
you can't exit until the ship is stationary. Hyperdrive (`J`) is directional
light-speed flight (steer with the nose, 42 km/s max) that auto-drops at any
planet — or the Leviathan fortress — looming ahead; `B` cycles the nav lock.
Weapons: pooled bolts with cursor aim + magnetic assist, heat/overheat, crew
gunner turrets, `C` fires an anti-missile countermeasure. Enemy homing
missiles fly 680 u/s for 9 s with true axis-angle tracking (2.2 rad/s) — they
genuinely run you down; escape by boosting, out-turning at close range
(turn radius ≈ 300 m), or shooting them with C.

## A5. Enemies

Eight classes (`ENEMY_TYPES`, `src/ai/EnemyShip.js`), all buffed at load by the
two difficulty passes: **hull/shield/damage ×1.25, accuracy +0.08 (cap 0.97),
fire interval ×0.9, detect range ×1.3**. Base (pre-buff) classes:

| type | name | Lv | credits | weapon | notes |
|------|------|---:|--------:|--------|-------|
| scout | Scout | 10 | 20 | bolt | fast, evasive |
| fighter | Fighter | 20 | 50 | bolt | |
| heavy | Heavy Assault | 40 | 160 | bolt | |
| cruiser | Missile Cruiser | 60 | 420 | missile | kites |
| warship | Battlecruiser | 75 | 1,500 | bolt turret | capital |
| redcarrier | Dreadcarrier | 90 | 4,000 | missile turret | deploys fighters |
| destroyer | Planet Destroyer | 100 | 10,000 | missile | boss |
| apex | Ravager Dreadnought | 120 | 25,000 | missile turret | the roaming hunter: always knows where you are, never retreats, radar rim-arc |

**Victim system** (BUILD 24/26): every hostile hunts a chosen victim — the
player, a deployed escort, or an allied traffic ship. Half of every class
(`id % 2 === 0`) prefers blue ships (bias 0.45); the rest prefer the player
but switch to a meaningfully closer ally (bias 1.25). The whole combat FSM
*and* enemy gunfire follow the victim, so allies genuinely get hunted and
killed. The apex only ever hunts the player. Ambient population comes from a
territorial EncounterDirector (regions, cooldowns, despawn 14 km, global cap
10) plus Reinforcements — since BUILD 41 a **finite** reserve
(`min(8, hostiles + 1)` ships per fight); clearing them all fires
`combat:secured` and pays a ~50% bonus. Both are suppressed during missions.

**Squads** (BUILD 41, `src/ai/Squad.js`): ships that spawn together fight
together. A squad hands out attack turns, so only 2–4 (by the player's ship
level, + escorts/4) press the attack while the others flank, extend or cover.
`EnemyShip` states: patrol / chase / attack / extend / flank / evade /
retreat. They fly attack passes (`attackPass.js`), use asteroids for cover,
light burners to catch a fleeing target, lead by relative velocity and talk on
the radio (`comms:line`).

## A6. The Obsidian Leviathan — the enemy HUB (`src/ai/Leviathan.js`)

A planet-scale stationary fortress (radius ≈ 1,083) at absolute
`(430000, 26000, -380000)`: **150,000 hull**, no shield, can't land on it,
never moves. It's a pseudo-enemy inside `enemies.enemies` (shootable, radar
rim-arc via `stats.apex`, kill pays **150,000 cr**) and a nav obstacle (AI
steers around it; enemy bolts die on the hull). ⚠️ Its GLB has inverted
winding — `HubFortress` sets `THREE.DoubleSide` or it's invisible.

**Finding it**: an always-on red **☠ LEVIATHAN <dist>** marker in the target
overlay, and it's a hyperdrive destination (`Leviathan.navTarget`, a
planet-shaped adapter) — lock with B, warp drops you ~19 km out.

**The garrison**: an endless stream out of the hull — 70 live guards
(scout-heavy mix echoing the 1,000-ship design ratios at simulatable scale),
first fill fast (0.12 s/launch ≈ 9 s), losses refilled at 0.6 s forever.
Guards are **fortress veterans** (private stats copies — never mutate the
shared `ENEMY_TYPES`): damage ×1.5, fire ×1.25, accuracy +0.1, detect ≥ 9 km,
hull/shield ×1.4, `fearless` (never retreat), born attacking inside 8 km, and
`hubGuard` (exempt from director despawn and reinforcement escalation).
**ALARM**: any hit on the hub or a guard enrages the entire garrison for 25 s
(refreshed per hit). Scouts screen 4.2–6.6 km out; the rest wrap the hull in
the same "boreto" sphere the player's fleet uses. The garrison stands down
when you leave (34 km) and dies with the fortress.

## A7. Fleet command

- **Carrier wings** (G on a hangar hull): fighters stream out 2-at-a-time from
  the real bay (flanks / belly / lower-side per hull), drawn from purchased
  **hangar stock** (Shop → Hangar; losses are permanent). Roles: guards form a
  Fibonacci-sphere shell around the flagship (defenders — every second guard —
  **never chase past 750 m** and ignore far focus orders), scouts sweep wide
  orbits. Lock-till-kill targeting spreads one-ship-per-enemy; `V` = focus
  fire; recall = fly back and dock at the bay mouth. The mothership hull is
  solid (keep-out sphere).
- **Night Hawk** (`reinforce`): G opens a popup — call **1–40 allied ships**
  that jump in, fight (they take real losses), and leave when done.
- **Star Destroyer** (`fleetCall`): G opens the fleet-composition popup — pick
  up to **50 total ships** across 8 classes (max 1 aethelred / 3 carrier /
  5 battleship / 20 sovereign / 20 battlecruiser / 20 frigate / 25 explorer /
  50 starter); the ask is budget-trimmed to 50 and the fleet jumps to you
  (200 s tours, never leaves mid-fight).
- **Ambient allies** (`FriendlyTraffic`, cap 5): blue-bracket civilians and
  patrols that genuinely fight and die (see victim system).

## A8. Missions — a 75-rung ladder (`src/missions/MissionSystem.js`)

Started from the Shop's Missions tab; targets warp in ahead of you. Rungs 1–10
are handcrafted (including a "fly the SF-10" contract); 11–75 generate
deterministically with waves of 2–6 that grow with depth plus escorts on most
rungs (rung 75 is an 11-ship raid). Missions are **private fights**: no
ambient spawns, no reinforcements, and any gate-crasher that wasn't there at
start is swept when the contract ends. Missions pay **credits only** since
BUILD 39 (ship-grants removed — hulls unlock by player level, see A3);
rewards feed XP at 6·√reward. `missionIndex` persists in the save.

## A9. The universe

- **Three star systems**: the home system (13 planets, divisor-7 pinned
  orbits) plus **Meridian Reach** and **Karyx Expanse** at ±1.5 M units, each
  with its own sun and planets; "Entering/Leaving <system>" banners via
  `Universe._updateSystemTransit` (0.64 hysteresis), nearest-star lighting.
- **Planets** (`src/world/Planet.js`): quadtree cube-sphere LOD terrain from a
  single seeded sampler (continents/hills/ridged mountains/plateaus/canyons/
  craters/detail **+ the player's sculpt layer** — see A11), biome vertex
  colours with forest bands visible from orbit, oceans (two LODs, scrolling
  ripples, murky underwater), atmosphere + haze + fly-through clouds,
  day/night as a sun sweep (terrain never rotates — collision assumes a
  static frame), settlements on three worlds, wildlife, POIs
  (stations/wrecks/caches/anomalies with guard squads).
- **Asteroid fields**: instanced rocks that **tumble in place** (amortized ⅓
  per frame, distance-gated), free-roaming drifters, all breakable (bolts
  chip → break; salvage chance) and damaging on collision, multi-cell
  spatial-hash collision.

## A10. On foot

Land, stop fully, `E` (phone: EXIT) to step out. Third-person shoulder camera
by default, `V` for first person; the mouse is captured on click. Sphere
walking with radial gravity, momentum, jump, sprint, helmet torch (`F`,
automatic in the dark), ore mining, solid trees/rocks/buildings, swimming with
an air meter. Drowning or burning drops your ore in a recoverable bag.

- **Seas** (`src/world/Sea.js`): one mesh per terrain patch, with depth per
  vertex. `seaKind()` is `water` (swim), `ice` (walk on it) or `lava` (1.5 s
  before you burn and wake up by the ship).
- **Explorer, people, animals** (`src/onfoot/Explorer.js`, `src/life/`): rigged
  Microsoft Rocketbox models; the space suits are our own sculpted meshes on
  that skeleton (the BUILD 41 explorer was a recoloured firefighter).
  `BodyPose` aims limbs directly on top of the clip: swimming, the jetpack,
  driving and aiming need no recorded motion. `PersonMotion` blends gaits by speed; `Wildlife`
  herds graze, watch and bolt; `Birds` are instanced.
- **Weather** (`src/world/Weather.js`): one cloud of 6,000 points that wraps
  around the camera. Snow, ash and embers, dust, seeds, fireflies.
- **Towns** (`src/world/Settlements.js`, `src/world/town/`): three colonies on
  ground the terrain sampler levels for them (`sampler.pads`). `Colonists`
  stand at posts, chat in groups and stroll; `factions.js` has names and lines.
  `Shuttle.js` makes the ship on the pad come and go.
- **Jobs** (`src/missions/TownJobs.js`): flight controller = courier, warden =
  raiders in orbit, engineer = ore, xenobiologist = animal survey. First talk
  offers, second accepts, one job at a time, saved as `jobs`.
- **Jetpack**: hold `Space` in the air. Fuel lasts 4.6 s and refills on the ground.
- **First flight** (`src/missions/FirstSteps.js`, `game.guide`): three goals
  (fly, land in Meridian City, step outside), saved as `guide`. Old saves skip it.
  The story takes over from there.

## A10b. Cities (BUILD 42, `src/world/city/`)

Every world with air has one city; `game.cities.sites[0]` is Meridian City on
Veridian Prime. `near` is the one within 900 m, and only that one is built.

- **Coordinates**: a city is a flat plan in metres, x east and z south, with
  heading yaw = (sin yaw, cos yaw). `cities.locate(site, world, out)` goes to
  {x, z, h}, `cities.position(site, out, x, z, h)` comes back. Traffic keeps right.
- **Plan and towers**: `CityPlan` lays out streets, blocks and buildings from a
  seed; `towers.js` builds them into a few big meshes; `cityMaterials.js` draws
  the windows, the rooms behind them and the shop interiors in the shader.
  `cityLight.js` gives the whole city sun shadows. ⚠️ Flags that travel in a
  varying must not sit on the value they are tested against: the "has shops"
  flag was 0.5 tested with `step(0.5, …)` and glittered.
- **Traffic** (`CityTraffic`, `Signals`, `vehicles.js`): 120 cars and 84 flyers,
  instanced, with lights, lanes and queues. Cars in `traffic.extra` (police,
  rivals, the story's runner) are drawn and solid as well.
- **Driving** (`src/onfoot/Driving.js`): take any vehicle with `E`; `Space` lifts
  it off. `place()` stands a car somewhere, `H` calls your own hoverbike.
- **Wardens** (`Police.js`): wanted stars, patrols, arrests, officers on foot
  from three stars. `order(site, stars, why)` and `standDown()` are for scripts.
- **City work** (`src/missions/CityJobs.js`): cab fares, couriers, three races.
  Off while `story.busy`. Race rivals ease off when far ahead of the player.
- **Map** (`src/ui/CityHud.js`): minimap with a route, wanted stars, speed.

## A10c. Fighting on foot and the story (BUILD 42)

- **Fight** (`src/onfoot/Fight.js`, `game.fight`): LMB fires, RMB aims. Health
  comes back after a pause; at zero you wake up at a kerb or by your ship.
  `Gang` runs the opponents (raiders, Wardens, chiefs) on a `Ground`, a flat
  plan of the place with its walls and cover.
- **Camps** (`src/world/RaiderCamps.js`, `game.camps`): two near every city, with
  a strongbox. They refill after 14 minutes; `held` reserves one for the story.
- **Story** (`src/missions/Story.js`, script in `storyScript.js`): a mission is a
  list of step functions, e.g. `(s) => s.meet(...)`. A step with `keep: true` is
  a checkpoint. Saved as `story {index}`, restarted from the top of the mission
  after a reload. Shot down during it, you keep your ship and come back near the
  fight. `_converse` films a dialogue and blocks input through `onfoot.cinema`.
- **XP**: city jobs give √cr × 6, story missions √cr × 4. All twelve missions
  together reach about level 10, so the SF-20 stays the only ship unlocked there.

## A10d. How the picture is made (BUILD 43)

- **Scans**: `world/scanLayers.js` packs photo scans into texture arrays; the
  city set is `world/city/cityScans.js` (`scan`, `scanLoose`, `scanLean` in
  GLSL), also used by `ship/hullMaterial.js` for plated, painted hulls.
- **Live mirror** (`core/post/LiveMirror.js`): a 128² cube map around the
  camera, one side refreshed per frame, off in space and on phones. Only meshes
  given to `showInMirror` are in it. Materials take its light with
  `userData.live` and its reflection with `userData.shine`.
  ⚠️ Set `userData` BEFORE `applyAtmosphericHaze`, which replaces
  `onBeforeCompile` and the cache key. After a jump from day to night it needs
  six frames or more to catch up.
- **Street objects** (`world/city/StreetProps.js`): scanned models near the
  camera in a near and a far version, solid through `city._addBox`.
- **Film response** (`core/post/FilmPass.js`): AgX, so that bright colours pale
  as on film. ⚠️ Judge colours in the game, not in the source pictures.
- **Clouds** (`world/Clouds.js`): one day of satellite weather
  (`public/textures/sky/`), turned or mirrored per planet, with noise only
  below the picture's own detail. `coverUniforms`/`COVER_GLSL` are shared with
  the ground and the sea for cloud shadows, which fade out within 350 m.

- **Hidden ground** (`skipWhere` in `world/hazeShader.js`): the logarithmic
  depth buffer makes the card shade every surface in full, hidden or not. So
  ground under a standing city (`material.userData.pave(site)`) and sea under
  land are skipped by a branch at the top of the shader. This made a street
  frame 43 % cheaper in the software renderer. ⚠️ A bare `discard` saves nothing.

## A11. Planet surfaces (rewritten in BUILD 41)

The BUILD 29–37 forest (`ForestAssets`, `SurfaceScatter._buildForest`) is
gone. What replaced it:

- **Ground** (`src/world/terrain/TerrainMaterial.js`): seven photo-scanned
  layers splatted by biome, slope and height map, triplanar at three scales.
  `groundMix.js` mirrors the weights on the CPU; change both together.
  Volcanic worlds add glowing cracks (`uMolten`).
- **Plants** (`src/world/forest/`): `PlantBuilder` grows trees and bushes in
  code from scanned bark and leaf textures; `Vegetation` streams them in tiles
  around the camera (`ScatterLayer`), deterministic per planet;
  `Impostors` bakes far trees from four sides. All share `plantMaterial.js`:
  wind, dithered fades, translucent leaves, snow on ice worlds.
  ⚠️ `applyAtmosphericHaze` overwrites `onBeforeCompile`: call it first, then
  wrap. ⚠️ Don't add keys to `planet.hazeUniforms` unless `plantHaze` has them.
- **Light** (`src/world/skyModel.js`): sky, haze, sun and ambient colour come
  from one scattering model with a GLSL and a JS twin. `lamps.js` adds town
  lamps and the torch without real lights.
- **Camera** (`src/core/post/`): ScenePass → GlowPass → FilmPass. Exposure
  adapts near planets towards `filmPass.key` (per world: `exposureKey`).
- A day lasts about 24–34 minutes.
- Dev harness: `node tools/surface-shots.mjs <outDir> --size 960x540 --views
  ice:22:-3:120:3` (place:sun height:pitch:yaw:camera height). It stops the
  engine at once, or the software renderer starves the model loaders.

## A12. Economy, progression, persistence

**Shop** (Outpost Exchange, `T` or the TRADE button): Sell (ore, rarity-tiered
incl. gold) · Upgrades (engine/weapon/shield — **per ship**, they die with the
hull) · Ships (catalog + 🔒 mission locks with progress bars) · Missions ·
Hangar (buy attack fighters / gunner ships for carrier bays) · Crew
(engineer/gunners) · Repair. Creative mode: everything visible, buyable, free.

**Death economy**: the active ship, its hold, and onboard crew are lost;
stored ships and banked credits survive; respawn in the cheapest owned hull.

**Persistence** (all localStorage, survives build updates):

| key | contents |
|-----|----------|
| save slot (v3, `SaveGame.js`) | credits, resources, inventory, crew, owned/active ships, **per-ship upgrades**, hangar stock, missionIndex, POI discoveries |

Creative never writes the save slot. Autosave fires on the significant events
list (kills, purchases, missions, fleet losses…). Stale `starfall.props.v1` /
`starfall.sculpt.v1` keys from the removed World Editor are ignored (harmless).

## A13. UI, HUD, audio

DOM HUD (hull/shield, location/credits/cargo/fleet, speed/altitude, boost/
weapon-heat meters, hyperdrive line with lock name + distance, alerts,
banners for every major event), radar (blips + planet/apex/fortress rim
arcs), canvas target overlay (enemy brackets with health, blue ally boxes,
missile marks, off-screen arrows, warp marker, ☠ Leviathan marker, on-foot
ship/ore arrows), damage vignette, hitmarkers, underwater/air-meter overlays,
touch controls, death/respawn screens. Since BUILD 41: a live title scene
(`src/ui/TitleScene.js`), goal and job panels and a radio on the left, small
toasts on the right for money and kills, Saira as the typeface.

**Touch** (`src/ui/TouchControls.js`): two sticks that appear under the
thumbs. Buttons are shown only when they would do something; the round USE
button takes its name from the prompt (EXIT, TALK, MINE, TAKE…). `.touch` on
`#ui-root` switches the HUD layout.

Audio is 100% synthesized WebAudio (engine loops, lasers, missiles,
explosions, UI chimes, music) — zero audio assets. `src/audio/Ambience.js`
adds wind, surf, birds, crickets, lava, town hum and footsteps.

## A14. Controls reference

**Flight**: mouse steer · W/S throttle · A/D roll · Q/E strafe · R/F vertical
· Shift boost · X brake · Space/LMB fire · C countermeasure · E interact ·
T shop · J hyperdrive · B cycle warp target · L auto-land · G fleet
launch/recall (or Night Hawk / Star Destroyer popups) · V focus fire ·
N nav markers · Esc close popups.
**On foot**: WASD walk · mouse/arrows look · Space jump, hold for the jetpack ·
Shift sprint · LMB fire · RMB aim · E talk/mine/take/board · H call the
hoverbike · F torch · V first/third person · T shop.
**Driving**: W/S · A/D · Space up · Shift drift or sink · E get out · V view.

## A15. Dev workflow

- **Test harness**: `node tools/screenshot.mjs <url> <png> <waitMs>
  '<actionsJson>'` (headless Chromium; actions `tap/key/wait/eval/evalFile/
  shot`; `window.__game` exposed; deterministic testing = `g.paused=true` +
  manual `system.update(0.05)` loops). **Hard-won lesson (BUILD 28): also
  drive REAL input** — `key` holds and positional `tap` clicks — because
  synthetic `dispatchEvent`/direct method calls masked three shipping bugs
  (the horizon freeze, the hidden-shop click eater, stale camera matrices).
  Headless sim runs ~10× slower than wall clock; calibrate assertions.
- **Meshy asset pipeline** (ships AND future props): user attaches a GLB in
  chat → `gltf-transform resize --width 1024 --height 1024` → `gltf-transform
  optimize --compress meshopt --texture-compress webp --simplify-error 0.001`
  → drop in `public/models-glb/` → register in `MODELS` (+ measure thruster
  anchors for flyables) → catalog entry. Models are gated behind the
  start-screen loader.
- **Network in this workspace** (checked in BUILD 41): the environment's policy
  decides; Poly Haven downloads now work directly. Older notes in PART B that
  call it blocked are outdated. Unreal marketplace assets are UE-only by
  licence and format.
  BUILD 29 sourced Poly Haven CC0 photogrammetry via public GitHub mirrors of
  the CC0 originals (legal — see `docs/ASSET_LICENSES.md`); user-uploaded
  Meshy GLBs remain the other channel.
- Don't upgrade three casually — custom shader chunks (haze, logdepth, forest
  wind) are keyed to r170 internals.

## A16. Known gaps & pending

- Frame rate has only been checked in a software renderer. Low flight over a
  town draws about 1,050 calls and 1.3 M triangles; if phones struggle, larger
  terrain patches (33×33) would roughly quarter the 320 terrain calls.
- A city street draws about 300–550 calls and 2 M triangles on a computer, half
  that on a phone. Real frame rates have not been measured.
- Rocketbox people have no lip movement, and the dialogue has no voices.
- The story restarts a mission from its beginning after a reload.
- `sovereign` still flies the procedural hull (reserved for a future model).
- The Leviathan doesn't persist its destruction (respawns next session) —
  arguably a feature (endless raid target).
- PART C's tables predate BUILD 22+ (see its corrections block).

## A17. Build history at a glance

| build | headline |
|------:|----------|
| base→8 | seamless planetfall game: flight, combat, planets, on-foot, shop, crew, warp, capitals, saves |
| 9–12 | GLB fast-loading ships · balance · fleet/flagship/flames · Survival/Creative |
| 13 | natural-colour enemies · staggered bay launches |
| 14 | Aethelred flagship + gunner-ship line + per-ship weapon mults |
| 15 | allied traffic that fights + blue boxes |
| 16 | fleet roles (guard shell + scouts) + lock-till-kill |
| 17 | mega-update: flame anchors, water/swimming, per-ship upgrades, solid nature, asteroid damage, creative sandbox, on-foot arrows… |
| 18 | 3 star systems · missions · fleet sphere · hangar economy |
| 19 | Night Hawk (mission reward + 1–40 reinforcement call) |
| 20 | model-loading gate |
| 21 | mission isolation (private fights) |
| 22 | fleet call · 4 new hulls · the Obsidian Leviathan · tumbling rocks |
| 23 | Leviathan findable: ☠ marker + warp lock + fast garrison fill |
| 24 | +25% enemies · victim system (allies die) · defender leash · harder missions · fortress veterans-lite |
| 25 | homing missiles actually hunt · on-foot nature editor (v1) |
| 26 | standalone World Editor · aggression pass 2 |
| 27 | terrain sculpting (raise/lower/flatten) · three-low-poly prefabs |
| 28 | editor made real: horizon-freeze cap, hidden-shop click eater, stale-matrix ray · DELETE/CLEAR/SAVE FILE · bundled worldDesign.json |
| 29 | **photoreal forests**: World Editor + sculpting REMOVED · Poly Haven photogrammetry trees (CC0) · deterministic lattice + LOD rings + impostors · wind shader · hero 877k-tri tree |
| 30 | **dense forests**: ~120k-tuft grass carpet (no bare ground) · bush layer · thicker tree lattice · leaf-alpha recovery (solid-card fix) · foliage translucency · flight/full patch grades |
| 31 | **grounded forests**: slope gate + slope-proportional sinking (no floaters) · far-ring LOD burial · slope-aware hero · density up again |
| 32 | **living forests**: planetary daylight ambience (fixes blue-black foliage) · correlated leaf tints · jacaranda de-purpled · unlit day-scaled impostors · 3× grass, +80% trees · mobile detail tier |
| 33 | **grounded shade**: instanced contact-shadow discs under every tree (the shadow map only covers ±90 m) · deep-forest soil floor · deadwood weights trimmed |
| 34 | **true colors**: stars/nebulas fade out in daylight · impostor haze instancing bug fixed (sprites fogged as if at the planet CENTER — the washed-out pale ring) |
| 35 | **photo grade**: post-tonemap color grade (saturation 1.14 + gentle S-curve — kills the pastel wash) · taller broadleafs/bushes for overlapping canopies |
| 36 | **living ground**: mottle frequencies fixed (×61 ≈ 330 m period — invisible in one view; now two octaves at ~30 m/~7 m) |
| 37 | **phone forests**: mobile tier exercised end-to-end in the harness (force `engine.isMobile` before disembark) · mobile grass 20→34/clump (~115k tufts — the phone view is the judged view) |
| 38 | **reliable assets**: fault-tolerant loaders — quorum-ready forest + per-file timeout/retry (one stalled file no longer renders ZERO trees) · ship-load retry (no more procedural "missing new designs") · 15.3 MB hero.glb → 4.1 MB, optional |
| 39 | **level up**: player XP/level system (`core/Progression.js`) — every ship unlocks by LEVEL, one per 10 levels in playtest order (SF-10 free → SF-150 at 120); mission ship-grants removed; save v4 (`xp`) |
| 40 | **paced progression**: XP sqrt-scaled (kills 8·√cr, missions 6·√reward, ore 2·√value) + steeper curve 28·(L−1)^1.8 — level 10 unlocks the SF-20 ONLY (one apex bounty used to jump ~50 levels); save v5 discards v4's credit-inflated xp |
| 41 | **the overhaul**: scanned ground, grown forests, real seas, sky and light model · third-person explorer, animals, weather · three towns with people, jobs and traffic · squad AI with finite reserves · title scene, first-flight goals, HUD and phone layout |
| 42 | **the cities**: a skyline on every world with air · traffic, crowds, driving and flying · Wardens with wanted stars · cabs, couriers, races · combat on foot, raider camps · a twelve-mission story · our own space suit, swimming, jetpack · plants that are solid and don't flicker |
| 43 | **photoreal**: streets, walls and hulls in photo scans · windows with depth · a live mirror for paint, glass and puddles · scanned street objects · film response, air and twilight · clouds from a real day of satellite weather, with shadows |

Full details for every build: PART B below.

---

# PART B — BUILD-BY-BUILD HISTORY

## 0. Change history

The complete arc, oldest → newest. Earlier phases are compressed; recent builds
(the "spaceship + balance + modes" cycle) are itemized because they're what a
returning reader most needs.

### Base game (10 build phases, pre-handoff)
Seamless 3D space flight + combat: 6DOF flight model, chase camera, pooled
laser combat, a 9-planet procedural single-star system with **seamless
planetfall** (quadtree cube-sphere LOD terrain, atmosphere/cloud/haze shaders,
gravity, altitude-scaled speed), starfield/nebulas/asteroids, POI exploration
(stations/wrecks/anomalies), a territorial encounter director, DOM HUD + radar,
and a fully synthesized WebAudio soundscape. **All procedural, no binary assets.**

### "Playable half" + bible-completion cycles
On-foot mode (disembark, sphere-walk, tiered mining) + credits economy; the
**Outpost Exchange** shop (sell ore, buy engine/weapon/shield upgrades, repair);
combat classes with levels/rewards + homing missiles + threat overlay; **warp**
(target-lock light-speed travel); **crew** (engineer/gunner); an owned-**ship
collection** (buy/store/swap, levels 10→100); **day/night** (sun-sweep, terrain
never rotates); wildlife; seeded **civilizations**; and **capital ships + a
carrier fleet** of AI escorts. Save schema v2 (credits/inventory/crew/ships).

### Hand-modeled ships (the "spaceship integration" this repo is named for)
Four player-authored **Meshy** hulls were brought in as GLB and wired so they
**hot-swap** over the procedural stand-ins as they stream in: `starter`
(Nebula Sentinel), `gunship` (Nebula Vanguard), `dreadnought` (Obsidian
Dreadnought), `flagship` (Star-Destroyer carrier). Enemies fly the same hulls,
red-tinted (**dropped in BUILD 13** — now natural-coloured). Added an apex hunter +
reinforcement swarms. See [§1](#1-the-ship-system-read-this-first).

### BUILD 9 — fast-loading ships
The four hulls were **86 MB of raw FBX**; compressed to **~3.7 MB of
meshopt-GLB** (10× fewer tris, 1K WebP textures) loaded via `GLTFLoader` +
`MeshoptDecoder`. Whole deployable game ≈ 4.5 MB. Netlify config added.

### Deploy readiness (verified, not assumed)
`netlify.toml` pins **Node 22** and forces devDependency install
(`NPM_FLAGS=--include=dev`) so the Vite build can't fail on the classic
"vite: not found." Verified end-to-end incl. serving the unzipped build as a
bare static site (the real "Netlify Drop" path). Full guide in **`DEPLOY.md`**.

### BUILD 10 — balance
Ship prices **×1.6** (carrier lands on **40,000 cr**): 0 / 320 / 800 / 2080 /
6400 / 20800 / 12800 / 40000. Enemy **laser** bolts now deal a **flat 70** to
the player (`ENEMY_LASER_DAMAGE`, `WeaponSystem`); missiles unchanged.

### BUILD 11 — fleet, flagship, flames
- **Deploy Attack Ships**: capital hulls launch a wing of generic AI attack
  fighters — **battleship 4, carrier 15** — via **G** / the **Deploy** button;
  press again to recall. Fighters are expendable (no owned-ship loss). See [§11](#11-gameplay-systems-on-foot-warp-crew-fleet-economy-poi-landing).
- **Bigger flagship**: `targetLength` 60 → **100** (~11× a fighter, radius ~38);
  shadow ortho box widened to ±90.
- **Engine flames scale with hull** (`EngineGlow` `sizeScale`, `rig.engineScale`)
  so capitals get big flames; per-model **nozzle** tuning (`ModelShips` `NOZZLES`)
  places the flame on each hull's thrusters. See [§1.8](#18-anchor-derivation-why-muzzlesnozzles-land-where-they-do).

### BUILD 12 — Survival / Creative mode
The start screen now offers **Survival** (normal economy) or **Creative** at
load-in. Creative sets **`game.creative`**; the Outpost Exchange treats every
purchase as free + always-affordable and credit readouts show **∞**. Session-only
— never written to the save (can't inflate a survival file). See [§12](#12-ui--audio).

### BUILD 13 — fleet launch/formation rework + natural-colour enemies
Playtest feel pass on the **G**-key wing and the enemy livery:
- **Enemies are no longer red-tinted.** `getEnemyModelProto` clones the hull
  materials into a faction set but leaves their **natural colours** — hostiles
  are told apart by the HUD target brackets, the red radar blips and their
  engine glow, not a repaint. See [§1.4](#14-the-glb-load-pipeline-modelshipsjs)/[§1.7](#17-enemies-fly-the-players-hulls-natural-coloured).
- **Fighters stream out two at a time** instead of all appearing at once — a
  launch queue in `FleetSystem` releases one pair per wave (`LAUNCH_INTERVAL`),
  one fighter per flank so each side is single-file.
- **Launch port depends on the hull:** the carrier ejects from its **flanks**,
  the smaller battleship drops fighters out of its **belly** (`_launchPort`).
- **Formation is a shell AROUND the flagship**, not a rear queue — escorts ring
  the hull on all sides over three fore/aft depths (`EscortShip` `_slotPos`).
- **Free-engage escorts spread across hostiles.** `_acquire` sorts the in-range
  enemies and each fighter picks a **different** one by slot, so the wing no
  longer dogpiles the single nearest ship (focus-fire **V** still converges all).
- **Recall docks at the launch port** (flank/belly) via `esc.docked`, rather
  than merging into the hull centre. See [§11](#11-gameplay-systems-on-foot-warp-crew-fleet-economy-poi-landing).

### BUILD 14 — Aethelred flagship + gunner-ship line
A new player-authored hull and a mid-tier gun overhaul:
- **`aethelred` model** (5th hand-authored hull): the "Aethelred" deep-space
  cruiser, compressed 25 MB → **1.17 MB** (simplify + meshopt + 1K WebP).
  `targetLength 300` — **~3× the flagship**, the biggest hull in the game
  (radius ≈ 115). Registered in `MODELS`/`NOZZLES` like the others.
- **New apex ship `aethelred`** (`SF-200 Aethelred`, Lv150, 90,000 cr): the new
  best ship, so the carrier + battleship are now the #2/#3 capitals. Hull 16 /
  shield 12, `noLanding`, and a **mixed launch wing**: `hangar 15` light
  fighters **+ `gunnerHangar 5`** gunner ships, ejected from its **lower-side**
  bays (`launchPort: 'lowerside'`).
- **`weapon` catalog multiplier** (new field): scales the player's bolt damage
  (`WeaponSystem` player-fire `× statMult.weapon`). Aethelred 2.5×.
- **Gunner-ship line:** `frigate` (SF-50) and `battlecruiser` (SF-70) now fly
  the **`gunship` hull** (scaled 1.4× / 1.7×) instead of the procedural fighter,
  with heavier guns — **SF-50 `weapon 1.5`, SF-70 `weapon 2.0`**. Temporary hull
  reuse until their own models are authored. `sovereign` (SF-100) stays
  procedural, reserved for a future model.
- **Gunner-ship escorts:** the wing's 5 gunner ships fly the `frigate` variant
  (`GUNNER_SHIP`) and out-hit the light fighters (escort bolt `8 × catalog
  weapon`). See [§11](#11-gameplay-systems-on-foot-warp-crew-fleet-economy-poi-landing).
- **Adaptive shadow box:** `Sun.js` now grows the shadow-cam ortho box to
  `max(90, radius×1.5)` so the huge Aethelred still shadows; small hulls keep
  the tight, sharp ±90 box.

### BUILD 15 — friendly ships in the wild + blue ally boxes
Space now has a **good side** you can see:
- **`FriendlyTraffic`** (`src/ai/FriendlyTraffic.js`, `game.traffic`): up to **5
  ambient allied ships** (natural-hull civilian craft — Trader/Hauler/Patrol/…
  callsigns; ~12% chance of a capital) wander waypoints picked near the player,
  with soft obstacle avoidance. Spawn 2.5–7 km out, despawn beyond 16 km,
  re-checked every 3 s. **Purely decorative:** enemies ignore them, weapons pass
  through them, they never fight. Registered between `reinforcements` and
  `weapons`; `onShift` moves ships + waypoints.
- **Blue ally brackets** (`TargetOverlay`): friendly ships — deployed wing craft
  AND ambient traffic — get calm **blue corner boxes** (`FRIENDLY_RANGE 6000`),
  with a name label inside 3200 u (`WINGMAN` / callsign). No off-screen arrows
  (arrows stay reserved for threats/objectives) and no health bars.
- **Blue radar blips** for traffic (`Radar`); escorts stay green.

### BUILD 16 — fleet roles: guard shell + scouts, lock-till-kill targeting
Playtest-driven rework of the wing AI (the user wanted a protective screen, far
scouts, and one-ship-per-enemy pursuit):
- **Roles** (`EscortShip.role`, assigned in `FleetSystem.launch`): **~1/3 of the
  fighters become SCOUTS** — wide world-aligned patrol orbits 1.3–2 km out
  (`_orbitAng`/`_orbitRate`, ~30 s laps, 1.15× speed) sweeping for hostiles.
  The rest of the fighters **plus all gunner ships are GUARDS** — the
  protective shell ring around the hull. Guards launch first (screen forms),
  scouts streak out last. Blue bracket labels show the role (GUARD/SCOUT).
- **Lock-till-kill targeting** (`_acquire`): each craft keeps its `target`
  until it **dies** (or flees past `CHASE_LEASH 5200` from the player) — no
  mid-fight switching. Fresh picks take the nearest hostile with the **fewest
  wingmates already locked on** (claims tally over `fleet.escorts`), so the
  wing spreads one-per-enemy before doubling up. Focus-fire **V** still
  overrides everything.
- **Role engagement ranges:** guards react to hostiles within `GUARD_SELF_RANGE
  800` of themselves or `GUARD_DEFEND_RANGE 1200` of the flagship; scouts hunt
  anything within `SCOUT_HUNT_RANGE 2800` of their patrol.
- Verified via harness: 20-craft Aethelred wing = 15 guards (dist 137–150) +
  5 scouts (1330–1884); 4 warships → all claimed 6/6/6/2 with the far one
  scout-only; 0 target switches while targets lived.

### BUILD 17 — the mega-update (autonomous ultracode session)
Everything from the user's big playtest list, in one build:
- **SF-50 + SF-70 real hulls:** two new player-authored models — `aegis`
  (Obsidian Dreadnought mk2, 28.7 MB → 1.17 MB, targetLength 16) and `bastion`
  (Crimson Dreadnought, 30.2 MB → 1.40 MB, targetLength 20). `frigate`/
  `battlecruiser` now fly them (no more scaled-gunship placeholders). The
  Aethelred's 5 gunner-ship escorts inherit the aegis hull automatically.
- **Perfect thruster flames:** (1) fixed a double-scaling bug — engine anchors
  were pre-multiplied by ship scale although EngineGlow parents flames INSIDE
  the scaled visual, so scaled hulls (all enemies, modelScale variants) had
  flames inside/behind the hull; (2) every hull now carries **authored
  per-thruster anchors** in `MODELS[id].anchors`, measured from the mesh
  (rear-facing vertex clustering + mirror-pair symmetry — see the analysis
  method in the BUILD 17 commit); multi-nozzle hulls get one flame per bell
  (starter 6, gunship 4, dreadnought 4, flagship 6, aethelred 6, aegis 8,
  bastion 5); (3) flame size derives from nozzle SPACING (no blobbing).
  `modelEngineAnchors()` in ShipFactory is the single source.
- **Allies fight:** traffic ships engage hostiles near themselves (1600 u) or
  the player (1300 u), lock-till-kill, `fromPlayer` bolts (kills credit you);
  enemy fire now sweeps traffic (WeaponSystem) and their deaths route via
  `CombatSystem → traffic.onTrafficDestroyed` (no rewards, no reinforcements).
- **Fleet docking rework:** escorts treat the mothership hull as SOLID (keep-
  out sphere 0.7×radius + slide, bays sit outside it) and only despawn ON
  their bay slot (`esc.docked`) — the 45 u proximity-vanish is gone.
- **Economy integrity:** creative sessions never write the save (sandbox);
  "Reset progress" two-tap button on the start screen (`SaveGame.reset()`);
  survival starts at 0 credits with a clean save.
- **Per-ship upgrades (save v3):** `player.upgradesByShip` keyed by hull id;
  `player.upgrades` aliases the ACTIVE ship's entry; shop/anomalies upgrade
  only the flown hull; a destroyed hull takes its upgrades with it; legacy
  flat saves migrate onto the active ship on load.
- **Landing:** gentle touchdowns SETTLE (velocity zeroed, no bounce; crashes
  still bounce); disembark requires a COMPLETE stop (speed < 2, was 32).
- **On-foot water v1:** oceans are swimmable (ground-follow uses the UNCLAMPED
  terrain sampler on foot — seabed, not the water surface); swim along the
  look direction (jump = rise), slower than walking; breath meter (~22 s) as
  popping HUD bubbles + underwater blue overlay; drowning drops your ore in a
  glowing bag floating at the surface (amber overlay marker + arrow), refills
  air and puts you back at the ship — ships are never lost; recover with E.
  Ocean surface: opacity 0.985 (no see-through), scrolling procedural ripple
  bumpMap (`getWaterBumpTexture`, animated in `Planet.update`).
- **On-foot solidity + nature:** trees/palms/ore rocks are HARD (scatter
  exposes `colliders`; controller push-out); TREE_COUNT 560, GRASS_COUNT 1600;
  **beach palms** on hot ocean worlds (desert/terran/volcanic shoreline band);
  critters turn smoothly and FACE their travel direction (yaw was missing).
- **On-foot navigation:** overlay shows "YOUR SHIP · N m" marker/arrow, plus
  the amber ore-bag marker.
- **Asteroids:** `sphereHit` now scans every overlapped grid cell (the old
  single-cell probe missed most contacts — big hulls plowed through rocks);
  rocks have HP and BREAK under fire (`damageRock`: sparks → burst + salvage;
  drifters removed, statics zero-scaled); each field spawns up to 6 slow
  free-roaming DRIFTER rocks (individual meshes, shootable, collide).
- **Brightness pass:** sun disc/coronas dimmed ~35 % (DirectionalLight
  untouched), entry glow softened, clouds dimmed (`×0.85`, alpha 0.7).
- **FX:** salvage shards restyled warm ember (the "blue things" are gone);
  ship explosions ~45 % bigger.
- **Ore:** high-tier weights buffed (red 5.5, purple 3.0, white 1.4, gold 0.6
  — gold is actually findable now).
- **World:** 4 new OUTER planets (deck 8→12, divisor pinned to 7 so the
  original eight keep their exact orbits; system now reaches ~340 k).
- **UX:** `N` toggles nav markers; "press G" fleet hint on boarding a carrier
  hull; drowned/air/nav banners.
- **Still open (user to supply/decide):** tree model swap-in (their Emerald
  Canopy re-export), animal + ore model replacements, multi-solar-system
  galaxy (big feature — needs its own design pass).

### BUILD 18 — three star systems, missions, fleet sphere, hangar economy
Second autonomous playtest-response session:
- **Two neighbour star systems** (`Meridian Reach`, `Karyx Expanse`), each a
  full 8-planet system with its own seed/star ~1.5M units out
  (`UniverseGenerator`, `game.starSystems`). Each planet is lit/tinted by its
  OWN star (`planet.starRender`); the DirectionalLight + shadow rig follow the
  NEAREST star (`Sun.extraStars`). Crossing systems fires
  **"Entering the X System"** banners (`Universe._updateSystemTransit`,
  20% hysteresis). 29 planets total.
- **Missions** (`src/missions/MissionSystem.js`, `game.missions`): a 7-rung
  bounty ladder in the Exchange (Missions tab). Start → the target spawns
  1.5 km ahead (shop auto-closes so you watch it arrive); any destruction of
  it pays the reward and unlocks the next rung. `missionIndex` persists.
- **Hangar economy:** `player.hangarStock {fighter, gunner}` (persisted;
  default 15/5). Launch draws from stock; a craft destroyed in battle is
  deducted; replacements bought in the Exchange **Hangar tab** (60/240 cr),
  capped at the active hull's slots. `fleet:ship-lost` autosaves.
- **Fleet sphere + defenders:** guards distribute over a Fibonacci SPHERE
  (player at the dead center of the ball, not a flat ring); every second
  guard is a **defender** that holds the shell unless hostiles come within
  600 u of the flagship, so the wing never leaves you unprotected.
- **Allies genuinely die now:** enemy fire targets the nearest allied ship
  (wing craft AND traffic) 55% of the time when comparable range.
- **Underwater fixed:** the air/overlay event only fired on large deltas —
  per-frame drains never crossed it, so bubbles/blue murk NEVER showed in
  real play. Now emits against last-sent state; murk opacity raised.
- **SF-100 Sovereign** flies the `bastion` hull at `modelScale 1.5` until its
  own model is authored.
- **Removed `SpaceDust`** (the drifting debris specks) per playtest.
- Save additions: `hangarStock`, `missionIndex` (still v3).

### BUILD 19 — the Night Hawk (mission reward + reinforcement call)
- **`nighthawk` model** (8th hull, player-authored "Nightfall" interceptor):
  14.7 MB → 302 KB, targetLength 12, 3 measured thruster anchors.
- **SF-45 Night Hawk** catalog entry: `missionLocked` (shop shows a 🔒 row
  with a mission progress bar until the ladder is done), `reinforce: true`,
  1400 cr, gun ×1.4. **Completing ALL missions grants the first one free**
  (`MissionSystem._complete` pushes it into `ships.owned` + the
  `mission:allcomplete` banner); replacements are bought normally.
- **Reinforcement call:** on a `reinforce` hull, **G** opens a popup
  (HUD `.reinforce-popup`, pauses the game) asking how many allied ships
  (1–40, clamped). Confirming emits `reinforce:call` →
  `FriendlyTraffic.spawnReinforcements(n)`: n combat allies ring in around
  the player (mixed starter/explorer/frigate hulls, `ship.reinforcement`),
  fight with the normal ally AI, and cruise off after a ~150 s tour —
  never mid-fight. Regression-checked: G on carriers still launches the wing.
- **Missions ladder → 10 rungs** with multi-ship contracts (`ships` array;
  `remaining` Set tracked per kill + `mission:progress` banners): adds a
  5-ship pirate fleet, a Gunner Ship, a 3-ship Gunner fleet, and a Gunner
  Ship that must be fought **flying the SF-10** (`requiresShip` gate — the
  Start button demands the hull).
- **Ship tooltips:** hovering a Ships-tab row lists every stat/special
  (`Shop._shipFeatures`).
- Verified end-to-end twice: full-ladder grind incl. the requires-ship gate
  both ways, unlock grant, save round-trip, popup clamp (99→40, −3→1),
  40-ship wave all locking the apex, tour-expiry both branches, zero errors.

### BUILD 20 — model-loading gate (no more stand-in flash)
The start screen now **blocks launch until every GLB hull is loaded**
(`Screens` joins `loadModelShips()`; progress bar "LOADING SHIP MODELS n/8" →
"ALL SHIPS READY"; mode buttons get `.waiting` until the promise resolves).
Player, enemies, escorts and traffic therefore always spawn on their REAL
models — the procedural stand-ins can no longer render first. The hot-swap
path remains only as recovery for a failed download.

### BUILD 21 — mission isolation (no gate-crashers)
While a contract is live (`missions.active`): the **EncounterDirector spawns
nothing**, **Reinforcements never queue** (mission kills aren't "revenge"
kills — guard runs before MissionSystem completes, listener order matters),
and a not-yet-spawned **ApexHunter waits**. `MissionSystem` snapshots the
pre-mission enemy list; on completion/loss `_sweepUninvited()` despawns any
hostile that appeared during the fight and wasn't part of it (e.g. fighters a
mission carrier deployed) — pre-existing ambient enemies are left alone, and
normal spawning resumes the moment the contract ends.

### BUILD 22 — fleet call, 4 new hulls, the Obsidian Leviathan, tumbling rocks
Four new Meshy GLBs in `public/models-glb/` (same compress pipeline):
**stardestroyer** (SF-150, `fleetCall`, mission-25 reward, `noLanding`),
**falcon** (SF-60, mission-40 reward), **wedge** (SF-55 Void Wedge, level 50,
mission-50 reward), **leviathan** (targetLength 2600 — not a player hull).
Aethelred moved up to **level 75 / mission-75 reward** ("overpowered" per
playtest). All flyables have measured `anchors`; **leviathan.glb has inverted
winding** — `HubFortress` sets `THREE.DoubleSide` on its materials or it's
invisible from outside (bit us once; don't remove).

**Missions**: ladder auto-generates to **75 deterministic rungs**;
`_complete()` grants any catalog ship with `unlockAt === index` FREE and emits
`mission:shipunlock` (HUD banner). Shop shows 🔒 rows with progress bars for
`unlockAt` hulls; `_buyShip` refuses early buys — **creative mode bypasses all
locks** (everything visible/buyable/free).

**Fleet call** (Star Destroyer): G emits `fleetcall:prompt` → HUD popup with 8
ship rows (max 1 aethelred / 3 carrier / 5 battleship / 20 sovereign / 20
battlecruiser / 20 frigate / 25 explorer / 50 starter), running total, budget
trimmed to **50 total** → `fleetcall:call {variants}` →
`FriendlyTraffic.spawnFleet` (200 s tours, never leave mid-fight). G routing in
FleetSystem: `fleetCall` → popup, else `reinforce` (Night Hawk) → popup, else
normal launch/recall.

**Obsidian Leviathan** (`src/ai/Leviathan.js`): the enemy HUB — a
planet-scale (radius ≈ 1083) stationary fortress at absolute
`(430000, 26000, -380000)`, **150,000 hull**, no shield. It's a pseudo-enemy
pushed into `enemies.enemies` (player/ally bolts hit it; radar rim-arc via
`stats.apex`; kill pays 150,000 cr) AND into `game.obstacles` (AI steers
around; enemy bolts die on it). Garrison: endless stream out of the hull —
GUARD_CAP 70 live, 0.6 s interval, scout-heavy mix (48 scouts / 6+6
fighter+heavy / 4 cruiser / 2+2+2 capitals at cap), scouts screen 4200–6600
out, the rest wrap the hull "boreto" style. Guards carry `hubGuard = true`:
**EncounterDirector never despawns them** and **Reinforcements never escalate
off their kills**. Stream pauses during missions; garrison stands down (self-
despawns) when the player leaves (34 km); everything dies with the fortress
(`leviathan:contact` / `leviathan:destroyed` HUD banners).

**Asteroids move** (playtest: "the space rocks aren't moving"): every rock
tumbles in place — per-rock quaternion + axis/rate in the rock record,
amortized ⅓ of the field per frame, distance-gated (radius + 5 km),
`DynamicDrawUsage`; drifter count raised to `min(10, rocks/18)`.

### BUILD 23 — the Leviathan is findable (playtest: "I don't see the huge ship")
BUILD 22 shipped the fortress **unreachable**: warp only auto-dropped at
planets, so at 42 km/s you overshot it, and nothing pointed at it 590 km out.
Three fixes:
- **`Leviathan.navTarget`** — a planet-shaped adapter (`group.position` is the
  LIVE hub position, `influenceRadius` 6000, `descriptor.name`
  `'☠ OBSIDIAN LEVIATHAN'`). `WarpSystem.destinations` = planets + adapter
  while the hub stands; **B cycles onto it, nav-assist bends onto it, and the
  auto-drop leaves you ~19 km out** — inside ACTIVE_RANGE, outside the scout
  screen. Cleared on fall (stale `targetIndex` wraps safely).
- **Always-on red ☠ nav marker** in TargetOverlay (diamond + `☠ LEVIATHAN
  N km`, off-screen arrow otherwise; hidden by N, replaced by the normal
  hostile brackets inside APEX_REVEAL, gone once the hub falls).
- **Fast first fill**: the garrison streams at `FILL_INTERVAL` 0.12 s until it
  first hits GUARD_CAP (≈9 s — full shell by the time you fly in from the
  drop), then `STREAM_INTERVAL` 0.6 s for refills; reaching cap arms the full
  0.6 s delay so a kill is never replaced instantly. Stand-down resets to
  fast fill for the next visit.

### BUILD 24 — difficulty pass (playtest: "really easy, beat it in 23 min")
- **+25% enemy power**: `ENEMY_TYPES` hull/shield/damage scaled ×1.25 once at
  module load in `EnemyShip.js` — every spawn path inherits it.
- **Victim system** (`EnemyShip.victim`, `_pickVictim`): hostiles hunt the
  player OR an allied ship (escorts + traffic). Score = distanceSq × bias²;
  every third ship (`id % 3 === 0`) is an ally-hunter (bias 0.55), the rest
  prefer the player (allies at 1.6×). Sticky ~1.2–2 s re-pick; apex always
  hunts the player. The whole FSM (chase/attack/kite/retreat/evade/lead) and
  `WeaponSystem._updateEnemyFire` now aim at `victim` — movement and gunfire
  agree, so blue ships genuinely die. The old 55%-random fire-share block in
  WeaponSystem was REPLACED by victim-based targeting.
- **Defender leash** (`EscortShip`): `DEFENDER_LEASH = 750` — defenders drop
  any target (sticky or V-ordered) farther than that from the flagship and
  fall back to the shell ("guard ships still leave my side" fix).
- **Harder generated missions**: rungs 11–75 waves of 2–6 (+depth), escorts
  on most rungs — final rung is an 11-ship raid. First 10 handcrafted rungs
  untouched.
- **Fortress veterans** ("I defeated the Leviathan in minutes"): every
  garrison ship gets a PRIVATE stats copy (never mutate shared ENEMY_TYPES):
  damage ×1.5, fireInterval ×0.8, accuracy +0.1 (cap 0.95), detectRange ≥
  9000; hull/shield ×1.4; `fearless = true` (never retreats — checked in the
  EnemyShip retreat rule); born in `chase` when the player is within 8 km or
  the alarm is up. **ALARM**: any `combat:hit-confirmed` on the hub or a
  guard sets a 25 s garrison-wide rage (all patrol → chase), refreshed per
  hit, cleared on stand-down.

### BUILD 25 — homing missiles fixed + the Nature Editor
**Missiles** (playtest: "the missiles don't go at you and hit your ship") —
TWO compounding bugs: (1) speed 300 was slower than most cruise speeds and
the 6 s lifetime expired mid-chase → now 680 u/s / 9 s / turn 2.2 rad/s /
fuse 8; (2) the homing steer turned by `1 − cos(rate·dt)` ≈ 0.6%/frame
(quadratically tiny) → replaced with a TRUE axis-angle rotation at the full
turn-rate step (`_axis` scratch). Escapes that still work: boost away,
out-turn at close range (turn radius ≈ 300 m), C-key countermeasure.

**Nature Editor** (`src/world/NatureEditor.js`, playtest: "place the bushes
and rocks and trees"): ON FOOT, **P** toggles a palette bar (8 props: oak,
pine, palm, bush, flowers, rock, boulders, grass) · **click the ground** to
plant at the aimed point (camera-ray march vs `planet.getAltitude`, ≤90 m)
· **1–8** select · **X** removes nearest (≤12 m) · 500/planet cap.
Persistence: own localStorage key `starfall.props.v1` (NOT the save slot —
decorating carries between creative and survival on purpose), planet-local
coords, meshes parented to `planet.group` (origin shifts free; terrain never
rotates). Every prop variant is baked into ONE merged non-indexed geometry
(`mergeParts`, cached per `type:variant`) so each placement is a single
draw call; grass casts no shadow. Props are flat-shaded fBm blobs + vertex
colour gradients; to add a Meshy GLB prop later, add a PROPS entry whose
`geo()` returns its geometry. Live groups build lazily on first on-foot
visit per session (`_ensureBuilt`); note placeProp must NOT double-spawn on
the first build (the `wasBuilt` guard — bit us once).

**UE asset reality check** (recorded for future asks): Unreal
Marketplace/Fab assets are licensed+formatted for Unreal only; kenney.nl /
quaternius.com / polyhaven.com are unreachable from the workspace proxy.
Real scanned/modelled props should come in as user-uploaded GLBs (Meshy
chat attachments — the ship pipeline) and get added to PROPS.

### BUILD 26 — the standalone WORLD EDITOR + aggression pass 2
**World Editor** (`src/editor/WorldEditor.js`; playtest: "the planetary
editor is for me… it shouldn't be an in-game experience, I want to use it
like Unreal Engine"): third start-screen button (`data-mode="editor"` →
creative boot + `editor:enter` event). Unreal-viewport controls:
RIGHT-DRAG look (yaw around planet radial, pitch around camera right),
WASD fly / E-Q up-down / SHIFT ×5 / WHEEL fly-speed, green ground-cursor
ring follows the mouse (adaptive ray-march vs `getAltitude`, ≤6 km),
LEFT-CLICK plants, X deletes nearest-to-cursor, 1-8 palette, [ ] hops
planets (arrive day side via `planet.sunDir`), EXIT reloads. Mechanics:
`game.editorMode` flag (EncounterDirector/ApexHunter/Reinforcements/
FriendlyTraffic/Leviathan all early-return on it — empty skies),
`game.mode='editor'` + `input.mode='foot'` (zeroes all flight controls so
WASD never thrusts/fires the ship), the invisible player ship is PINNED to
the editor camera each frame (terrain LOD/origin rebase anchors keep
working; hull/shield pinned full), WorldEditor registered AFTER
ChaseCamera so its camera write wins the frame. HUD hidden via
`hud.el.style.display`.

**NatureEditor** is now the pure data/render layer (store + spawn +
persistence; `placeProp`/`removeNearest(planet, point)`); the in-game
on-foot P palette was REMOVED (`PROPS`/`MAX_PER_PLANET` exported for the
editor). Placements still auto-build on `onfoot:entered` so designs appear
in the real game.

**Aggression pass 2** (playtest: "still not aggressive… kill more blue
guys"): ENEMY_TYPES load-time buff extended — accuracy +0.08 (cap 0.97),
fireInterval ×0.9, detectRange ×1.3; victim system now HALF ally-hunters
(`id % 2 === 0`, bias 0.45) and player-preferrers switch at bias 1.25.

### BUILD 27 — landscape tools + library prefabs (playtest: "tools that I
### can use to develop the landscape… real trees and rocks")
**Terrain sculpting.** The height sampler gained a SCULPT layer
(`terrainHeight.js`): a mutable `sculpts` array applied after all
procedural layers — strokes are `{x,y,z: unit dir, cr: chord radius, r2,
amt, flat, h0}` with a smoothstep falloff; `flat` lerps toward `h0`
(FLATTEN), else adds `amt` (RAISE/LOWER −). Because visuals AND collision
share the sampler, sculpted ground is instantly walkable/landable, and
lowering below sea level floods (the ocean sphere is fixed at sea level —
free lakes). `QuadtreeSphere.invalidateRegion(centerLocal, worldRadius)`
releases overlapping patch meshes; the normal LOD queue rebuilds them
closest-first within a few frames. Persistence: `sculptStore.js`
(`starfall.sculpt.v1`, MAX_STROKES 400/planet, `r2` derived not stored),
loaded in the Planet constructor so every boot (game or editor) shows the
same landscape.
**Editor tools**: PLACE/RAISE/LOWER/FLATTEN buttons (T cycles), hold LEFT
to sculpt (0.12 s ticks, amt = brushRadius×0.08), WHEEL sizes the brush on
sculpt tools (10–400 m; fly speed on PLACE), ring cursor shows the true
brush footprint with per-tool colours, FLATTEN anchors at first-touch
height. Saves per stroke.
**Library prefabs** (`three-low-poly` 1.0.1, MIT, installed
`--legacy-peer-deps` — its peer wants three ≥0.180, we pin 0.170; it only
uses stable APIs and tree-shakes to ~12 kB gz): palette is now 9 entries —
Tree/Rock/Boulder/MossyRock are `pre()` prefab builds (random variation
per placement), normalized to a target height by MEASURED bounding box
(`modelScale`/`modelLift` in `_spawn` — the raw prefabs are library-scene
scale and land HUGE otherwise; bit us once). Old `oakParts`/`rockParts`/
`boulderParts` factories are dead code. Prop-store `t` indices are stable
(0 tree, 5 rock, 6 boulder, 8 mossy rock is NEW).
**Assets reality (again)**: UE marketplace is UE-only; kenney/quaternius/
polyhaven/jsdelivr/unpkg all blocked from the workspace; npm registry and
GitHub raw ARE reachable. Real scanned models should come as user Meshy
GLB uploads → new PROPS entries.

### BUILD 28 — the editor actually works (three real-input bugs)
Playtest: "it isn't working, I can't move around… can't place things…
doesn't work at all… no way to delete." All found by driving REAL browser
input in the harness (`key`/`tap` actions) — synthetic `placeProp()` calls
and dispatched events had hidden every one of them:
1. **Horizon freeze**: the ground-cursor ray-march had no iteration cap; a
   ray skimming the horizon took thousands of expensive `getAltitude`
   samples PER FRAME. Now ≤110 samples (adaptive stride grows with both
   altitude and distance). ~6 ms / 200 calls.
2. **Hidden shop ate clicks**: `.shop-tab`/`.shop-btn`/etc. force
   `pointer-events:auto`, overriding the hidden overlay's `none` — the
   INVISIBLE panel hit-tested over mid-screen and its cancelled
   pointerdowns suppressed the game's derived mouse events beneath.
   Fix: `.shop-screen.hidden * { pointer-events:none !important }`.
   Also: the Shop can NEVER open in editorMode (opening pauses the game,
   which froze the editor solid — T key or the TRADE fab did this), the
   fab hides on editor:enter.
3. **Stale camera matrices**: the cursor ray came from `unproject(cam)` →
   `camera.matrixWorld`, which is only rebuilt at render and can carry
   another system's transform. The ray is now built from the editor's OWN
   `_quat` + fov/aspect and marches from `_pos` — no camera-matrix
   dependency. (Editor listeners are `pointer*` events now, too.)
New in this build: **🗑 DELETE tool** (click a prop to remove it; X still
works), **CLEAR button** (two-click confirm — wipes ALL props+sculpts on
the current planet and rebuilds its terrain), **💾 SAVE FILE** (downloads
`starfall-world-design.json` = localStorage props+sculpts merged over the
bundled defaults), **bundled world design** (`src/world/worldDesign.json`,
imported statically by NatureEditor + sculptStore as per-planet fallback —
paste a player's exported file there to SHIP their design to everyone),
**arrow-key look** (trackpad/Chromebook-friendly), compact bottom-docked
editor bar (the tall centered bar used to cover mid-screen and swallow
clicks on small windows).

### BUILD 29 — photoreal forests (the World Editor is gone)
Direction change: "the current trees are not realistic enough, and the
environment needs to reach AAA quality before any other development
continues. Remove the World Editor completely."

**Removed** (BUILD 26–28 tooling and everything only it used):
`src/editor/WorldEditor.js`, `NatureEditor.js` (placed-prop store +
three-low-poly palette), `sculptStore.js`, `worldDesign.json`, the terrain
sampler's sculpt layer, `QuadtreeSphere.invalidateRegion`, the start-screen
editor button + `editor:enter` event, all `editorMode` guards (Shop + 5 AI
spawners), the `nature:full` banner, ~90 lines of editor CSS, and the
`three-low-poly` dependency (also killed the duplicate three.js instance it
pulled in). Old localStorage design keys are simply ignored.

**Replaced the cone-and-blob vegetation with real photogrammetry** — see
A11 for the full architecture. Highlights: Poly Haven CC0 scans (fir /
island broadleafs / jacaranda / quiver / snags / log / stump / fern) sourced
via reachable GitHub mirrors, compressed to meshopt GLB with EMBEDDED LOD1
nodes (`tools`-side pipeline; ~24 MB total); a deterministic planet-local
8 m tree lattice (hash → species/size/yaw/tint) so patch rebuilds never
reshuffle the forest; three detail rings (LOD0 ≤ 70 m / LOD1 ≤ 200 m /
4-tri baked impostors to 420 m) re-centered when the player walks 90 m; an
instancing-safe wind shader (sway + leaf flutter — the library default
breaks InstancedMesh); haze patched with an instanceMatrix fix; forest
density driven by the SAME biome mask as the orbital forest bands; one
877k-triangle hero scan per landing site; ferns + tinted grass undergrowth;
desktop shadows 1024→2048.

**Hard-won lessons**: (1) meshopt-quantized GLB positions are normalized
int16 — baking node transforms into them clamps every vertex to [-1,1] and
the whole forest renders as unit BOXES; convert positions to float32 first.
(2) On a 3.2 km-radius planet the on-foot horizon is ~100 m — density inside
that radius is all that matters on the ground, while the impostor ring is
what makes low flight read as unbroken canopy. (3) Flat impostor quads catch
full sun where a real canopy self-occludes — bake them dark (×0.43) and dim
the material again (×0.6) or the far ring glows.

Verified via the harness: forest builds on landing (zero console errors),
wind confirmed by frame-diff (only foliage silhouettes moved), trunk
collision push-out exact (r + avatar radius), patch disposal on boarding,
LOD counts per ring, aerial + ground screenshots reviewed.

### BUILD 30 — dense forests (playtest: "so much grass you can't see the
### ground… much more trees and bushes")
- **Grass carpet**: the grass lattice now drops 24–30 tufts per accepted
  cell (clumps share the cell's terrain sample — that's what keeps ~120k
  instances placeable in ~100 ms), tufts widened (non-uniform `wide` scale),
  p≈0.95 everywhere on vegetated land, radius 200 m with graded taper.
  One InstancedMesh → one draw call, ~0.8 M tris.
- **Bush layer**: the island2 scan re-registered at shrub scale (1.2–2.4 m),
  own lattice to 130 m, everywhere (pFloor 0.22) and denser in the woods.
- **Denser woods**: tree lattice 8 m → 7 m, in-mask cell probability 0.78
  (+ scattered meadow trees pFloor 0.14); RING0 62 m / RING1 140 m with a
  55 m re-center so the player always stands among LOD0 scans.
- **Leaf-alpha recovery**: the mirror "forest" GLBs carried JPEG (alphaless)
  leaf textures — leaf cards were solid black rectangles up close. The
  pipeline keys alpha from the black-background leaf photos
  (`max(r,g,b)` ramp) and sets MASK 0.35. Fixed fir twigs, both island
  trees, jacaranda, and the hero's leaves.
- **Foliage translucency**: `gl_FragColor.rgb += albedo × 0.38 × dayFactor`
  injected into the haze block for leaf materials — backlit canopies and
  grass read as light-transmitting instead of black; fades across the
  terminator so nothing glows at night.
- **Flight vs full patches**: ApproachScatter patches are 'flight'-grade
  (LOD1 + impostors only); OnFoot adoption calls `setFullDetail()`.
- **Terrain**: soil-dark multiplier `(1 − band × 0.24)` + luminance mottle
  under the grass band; desktop keeps 2K shadows.
- Verified: ground-level coverage (no bare terrain in the near field),
  forest-interior and aerial screenshots, collision/disposal unchanged,
  zero console errors, production bundle smoke-tested.

### BUILD 31 — grounded forests (playtest: "floating trees and bushes")
Three float sources, three fixes (all in `SurfaceScatter`):
1. **Hillside hover**: placements had no slope awareness — a tree's flat
   root disc floats off the downhill side. Now `_slopeAt` probes the
   gradient (2 extra height samples; ~8 m-block cache for ground cover):
   slopes > 0.55 get no trees/bushes (cliffs stay bare, which also reads
   right), and every placement sinks by `slope × (root-disc + clump
   offset)`.
2. **Clump-member float**: grass members reuse their cell's height sample —
   the slope-proportional sink now hugs them to hillsides.
3. **Far-terrain LOD mismatch**: trees sit on the ANALYTIC height, but the
   rendered far terrain is a coarser quadtree mesh that can dip below it —
   far rings sink extra (+0.3 m LOD1, +0.9 m impostors).
The hero picks flat ground (slope ≤ 0.3) and beds its root flare in.
Density up again per playtest: terran in-mask 0.84, bushes pFloor 0.30.

### BUILD 32 — living forests (playtest: "the trees are blue and black")
Root causes of the blue-black look, all fixed:
1. **Deep-space ambient on a daylit surface**: the only fill light was the
   starlight hemisphere (0x21293c — dark BLUE) — every shadowed leaf and
   trunk rendered blue-black. `Sun.update` now blends the hemisphere toward
   bright SKYLIGHT (sky 0xa8bdd6 / ground 0x5c5a40, intensity up to 1.4)
   when the player is inside an atmosphere on the day side; fades with
   altitude and across the terminator, so space and night keep the old dim
   fill. This one change transformed the forest.
2. **Blue-rolled tint jitter**: per-instance leaf tints used independent RGB
   randoms — a low-R/high-B roll made a whole canopy blue. Tints are now a
   correlated luminance + warm (yellow-green) lean; blue is never boosted.
3. **Jacaranda blooms purple** (it's a real jacaranda) — blossom layer
   multiplied toward green (0.72, 0.95, 0.58).
4. **Impostors**: Lambert sprites facing away from the sun took only the
   (blue) sky ambient — the horizon ring went blue-grey. Now UNLIT with a
   dayFactor brightness hook (`× (0.22 + 0.85·day)` before the haze mix),
   baked at 512² with a dark-green lean (0x5c6b54) and loose bake cutoff so
   fir needles survive; runtime cutoff 0.24.
Also: foliage translucency 0.38 → 0.5.

**Density** (playtest: "+200% grass, +80% trees, grass covers everything"):
tree lattice 7 m → 6 m with meadow floor 0.29 (in-mask ≈ 1.0); grass grid
3.0 m × 48 tufts/clump × width 1.9–2.6 → ~160k instances to 200 m (sink now
capped at half tuft height — the slope sink was burying hillside grass);
bushes grid 5.2 / floor 0.38; deadwood weights trimmed toward living
broadleafs. **Mobile tier**: `engine.isMobile` shrinks the detail rings
(LOD0 36 m / LOD1 95 m) and the grass carpet (20/clump, 130 m) so phones
hold frame rate; rings are per-instance fields now, not consts.

### BUILD 33 — grounded shade
- **Contact-shadow discs**: one soft radial-gradient disc instanced under
  every near/mid tree, bush and log (`ForestAssets._makeAoDisc`,
  transparent unlit black, polygon-offset above the terrain). The real
  shadow map only covers ±90 m around the player — beyond it trees looked
  pasted on. One InstancedMesh per patch.
- **Deep-forest floor**: terrain colour lerps toward leaf-litter soil
  (0x241d12 × mask·band·0.38) under dense canopy, so grass peek-through
  reads as earth.
- Deadwood (quiver/snag/log) mix weights trimmed toward living broadleafs —
  the shore band read as a wall of dead tan trees.

### BUILD 34 — true colors
- **Stars out by day**: the starfield shader gains a `uDaylight` uniform
  (from `Sun.daylight`, the same planetary-ambience factor) — stars and
  nebulas fade to nothing inside a daylit atmosphere. A starry noon sky
  was the biggest "space game" tell on the ground.
- **Impostor haze bug**: the sprite material had the haze hook WITHOUT the
  instancing fix, so `vHazeWorldPos` for every instanced quad resolved to
  the planet-group origin — the planet CENTER, kilometres away → ~40% haze
  wash + garbage dayFactor. That was the pale washed-out impostor ring that
  survived every earlier tint change. One vertex-shader patch fixed the
  whole horizon.

### BUILD 35 — photo grade
- **Color grade pass** (`Engine.js` ColorGradeShader, after the OutputPass
  so it works in LDR sRGB): saturation 1.14 + a 22% smoothstep S-curve.
  ACES alone read slightly pastel/washed — "game", not "photo".
- Broadleafs + bushes grown ~15% so canopies overlap into a continuous
  mid-story (island1 6.5–11 m, island2 5–8.5 m, bush 1.4–2.8 m).

### BUILD 36 — living ground
Terrain colour noise frequencies are PER-RADIAN on the unit sphere: the
grassland mottle at ×61 had a ~330 m wavelength on a 3,200 m planet —
invisible within a single view, so ground between grass still read
flat-colored. Now two octaves (×680 ≈ 30 m, ×2900 ≈ 7 m, ±11%) give the
soil visible small-scale life. Rule of thumb for future colour noise:
wavelength ≈ 2πR / frequency.

### BUILD 37 — phone forests
The playtests happen on a PHONE, but every headless verification ran the
desktop path. New harness trick: eval `game.engine.isMobile = true`
BEFORE disembarking and the freshly-built scatter takes the mobile tier —
verified clean (no errors, rings/counts correct). The mobile grass carpet
at 20/clump left visible bare ground (exactly the playtest complaint), so
mobile is now 34/clump (~115k tufts; grass is 6 tris/tuft — even phones
afford a real carpet, and the QualityManager still owns resolution).

### BUILD 38 — reliable assets (playtest: "new MacBook — no trees, some ship designs missing")
A fresh machine on a real network exposed a loader fragility that localhost
never hits. REPRODUCED in the harness (tools/repro-hero.mjs — route a GLB to
STALL): with hero.glb hung, the old code rendered **0 tree meshes / 0 tree
colliders**; every other species had loaded fine.

- **Root cause (trees)**: `ForestAssets.load()` flipped `ready` only inside a
  single `Promise.all` over ALL 12 tree GLBs. A REJECT was caught (graceful
  skip), but a STALL — the 15.3 MB hero.glb on a slow link — left one element
  pending forever, so `ready` never flipped and the forest never built.
  `SurfaceScatter._buildForest` re-awaited the same dead promise, so it never
  recovered.
- **Root cause (ships)**: `loadModelShips()` treated a per-hull GLB failure as
  terminal (error callback → resolve, NO retry) — a transient CDN blip left
  that hull on its procedural stand-in permanently = "new designs missing".
- **Fixes**:
  1. Forest load is now QUORUM-based: `ready` flips as soon as ~6 species load
     (or all settle), so no single slow/stalled file can delay the trees. Each
     file has a per-file TIMEOUT (10 s essential / 25 s optional) + RETRY (on
     real errors, not timeouts). Verified: stalling hero OR an essential (fir)
     still renders a full forest.
  2. The heavy hero is now `optional: true` — it streams fire-and-forget and is
     never on the critical path (and was pointlessly gating even ice/desert
     worlds that never place it).
  3. `loadModelShips()` gained per-file timeout + 3× retry with backoff, so a
     transient failure recovers instead of shipping a stand-in. Verified with
     tools/repro-ship.mjs (fail a hull once → retry loads it).
  4. **hero.glb 15.3 MB → 4.1 MB**: LOD0 decimated to ~9% (~79k tris) + 1K
     textures (build-trees.mjs `lod0` field). Every tree asset is now ≤ 4.1 MB,
     under the CDN's large-file ceiling. Total tree payload 24 MB → 13 MB.
- Both loaders import the meshopt decoder from different specifiers
  (three/addons vs three/examples/jsm) — three's package exports alias them to
  the SAME file, Vite dedupes; harmless (a red-herring ruled out).

### BUILD 39 — level up (playtest: "all ships unlockable by level… every
### ten levels we unlock a new ship")
- **`core/Progression.js`** — player XP/level. XP = kill credit rewards +
  mission rewards + half of ore-sale value (`ore:sold`, new Shop event).
  Cumulative XP to reach level L = 10·(L−1)² (level 10 ≈ 810 XP, level 120
  ≈ 142k). Level DERIVED from xp — only `xp` persists (save v4), so the
  curve can be retuned without migrations. Emits `level:up` per level.
- **The ladder** (`unlockLevel` in PLAYER_SHIPS, playtest-chosen order):
  SF-10 lv1 free · SF-20 lv10 · SF-30 lv20 · SF-50 lv30 · SF-70 lv40 ·
  SF-100 lv50 · SF-85 lv60 · SF-110 lv70 · SF-200 lv80 · SF-45 lv90 ·
  SF-55 lv100 · SF-60 lv110 · SF-150 lv120. Prices unchanged — level gates
  AVAILABILITY, credits still buy the hull. Catalog `level` = unlockLevel.
- **Missions** no longer grant ships (`unlockAt` removed everywhere); they
  pay credits which feed XP. The Ships tab lists the ladder in unlock order
  with 🔒 "unlocks at level N" + a level progress bar; `_buyShip` gates on
  `progression.level`; creative bypasses locks as always. HUD: "LV n" under
  credits + level-up banners (special banner when the level unlocks a hull).
- Verified in-harness: 12 locked at lv1, deny-buy when locked, 810 XP →
  lv10 → SF-20 unlock+purchase, lv120+ → 0 locked, save v4 roundtrip
  (flush → wipe → load → xp/level restored).

### BUILD 40 — paced progression (playtest: "i was able to reach levle ten
### and get most of the ships. i wnt to be at levle ten an get the sf20 only")
- BUILD 39's XP **equaled credits** — a single 25k apex bounty was ~level 50
  on the 10·(L−1)² curve, so one good fight unlocked most of the catalog.
- **`core/Progression.js` retuned**: XP is now **sqrt-scaled** off credit
  value — kills 8·√credits (scout ≈ 36 XP, apex ≈ 1.3k, Leviathan ≈ 3.1k),
  missions 6·√reward, ore sales 2·√value. Curve steepened to
  **28·(L−1)^1.8**: level 10 = 1,461 XP, level 50 ≈ 31k, level 120 ≈ 152k.
  From a FRESH save the apex bounty alone is level 9; the Leviathan's 150k
  is level 14 — big paydays are a chunk of a ladder, never the ladder.
- **Save v5** (`SaveGame.js`): `xp` is only honoured from v5+ saves — v4
  totals were credit-inflated and would defeat the retune, so existing
  testers restart at level 1 (credits/ships/upgrades untouched).
- Verified in-harness (12 checks): lv1 locks + deny-buy, 1,461 XP → exactly
  lv10 → SF-20 purchasable while the SF-30 still DENIES with 9.9M credits,
  200k more XP → lv139 → 0 locked, save v5 roundtrip, fake v4 blob with
  999,999 xp → discarded (level 1), v5 blob with 1,461 xp → level 10.

### BUILD 41 — the overhaul (playtest: "make this 10 times better… I don't
### like the planets up close… the AI definitely sucks… real other of life")
- **Planets**: see A11. Every surface, plant, sea and sky was replaced.
  Frozen worlds have snowy trees and seas you can walk on; volcanic worlds are
  black basalt with lava in the cracks.
- **On foot**: see A10. Visible explorer, animals, weather, towns, jobs.
- **Combat**: see A5. The old AI never hit a pilot flying straight and sent
  two new ships for every kill, forever. Simulated fights now: a starter ship
  flying straight dies in ~20 s, one that weaves survives, and a good pilot
  clears the area and is paid for it.
- **First minutes**: new start position facing the home world, title scene,
  seven guided goals. Haven Reach stands on the sunny side facing the start.
- **Bugs found by playing**: on a computer `E` strafed the landed ship, which
  kept the hatch shut; on phones USE was hidden in flight, so nobody could
  leave the ship at all; loads gave up when the computer was merely busy.
- **Removed**: the BUILD 29–37 tree GLBs except `quiver` and `snag`.
- Save: new keys `guide` and `jobs`; older saves load unchanged.

### BUILD 42 — the cities (playtest: "why am I a firefighter?… no swimming
### animations… plants flicker and you can walk through them… I want it to be
### GTA six level… more like skyscrapers and everything")
- **Explorer**: new sculpted suit; the old body was Rocketbox's firefighter.
  Real strokes in the water, treading, and a jetpack.
- **Plants**: no more flicker (tiles were thrown away and rebuilt while you
  ran), and trunks, bushes and rocks are solid.
- **Cities**: see A10b. **Combat and story**: see A10c.
- **Bugs found by playing**: heads and arms wound up frame by frame because the
  animation mixer only writes bones that move (`PersonMotion` now takes off what
  was added on top before each step); cars left standing were drawn flat; the
  sky shader stopped at sea level, which drew a dark wall behind dry worlds'
  basins (`uGround` in `Atmosphere.js`); `E` was lost in a third of tries just
  after landing because the hull hops on its gear; and `W` alone could not take
  off, so there is now a vertical take-off (`Universe._takeOff`).
- Save: new key `story`; older saves load unchanged.

### BUILD 43 — photoreal (playtest: "I love it I really want to work on art
### and graphics. The goal is photorealism.")

An art build; no rule of the game changed.

- **City**: asphalt, paving, brick, stone, plaster and concrete from photo
  scans; windows set into the walls with sills and shade; hydrants, benches,
  café tables, bins, boxes and planters as scanned objects; trees in iron
  grates; rebuilt lorries; people in ordinary clothes; neon rests by day.
- **Light**: a live mirror of the street in paint, glass, visors and puddles;
  AgX film response; clearer air close by; twilight that stays blue (ozone and
  multiple scattering in the sky model).
- **Nature**: patchier meadows, calmer leaves, clear shallows over wet sand.
- **Space**: clouds from real satellite weather that shade land and sea, deep
  water that is almost black from orbit, the veil of air over the ground.
- **Ships**: hulls read as painted plates instead of poured chrome.

### Local dev + browser-only play
**`LOCAL_DEV.md`** + a **`run.command`** launcher let a Mac run the game locally
(`npm start`) with no deploy, incl. iPhone-over-Wi-Fi testing. On a locked-down
machine where you can't install anything (no Node), skip local dev entirely:
deploy once via Netlify (browser-only) and play the resulting URL in any browser
(DuckDuckGo included — the game makes no third-party requests).

---


---

# PART C — DEEP ARCHITECTURE REFERENCE

> ⚠️ **Corrections block — read first.** The sections below were written
> around BUILD 21 and are accurate at the code level EXCEPT where later
> builds moved things. Trust PART A / PART B (and the source) over these
> tables where they disagree:
>
> - **Hulls**: the `MODELS` registry now has **12** entries, not 7 — add
>   `nighthawk` (12), `stardestroyer` (120), `falcon` (13), `wedge` (14),
>   `leviathan` (2600, fortress-only, needs DoubleSide) to §1.3's table. All
>   flyables carry measured `anchors` (so §1.8's "no per-model anchor
>   metadata" is obsolete — bounds formulas are only the fallback).
> - **Catalog**: `PLAYER_SHIPS` has **13** entries, not 9 — see PART A A3 for
>   the current table (nighthawk/wedge/falcon/stardestroyer added;
>   `unlockLevel`, `reinforce`, `fleetCall` are new catalog fields — the
>   mission-reward `unlockAt` field existed BUILD 18–38 and was replaced by
>   the level ladder in BUILD 39).
> - **Enemy stats** (§ enemy tables): `ENEMY_TYPES` are buffed at module load
>   (hull/shield/damage ×1.25, accuracy +0.08 cap 0.97, fireInterval ×0.9,
>   detectRange ×1.3) and the AI hunts a **victim** (player OR allied ship),
>   not hard-wired to the player. Missiles: speed 680, life 9 s, turn 2.2,
>   fuse 8, true axis-angle steering.
> - **Modes**: `game.mode` is `'flight' | 'onfoot'` again — BUILD 29 removed
>   the World Editor (and `game.editorMode`) entirely.
> - **System order** now: `player → asteroids:* → universe → onfoot →
>   warp → landing → approach → settlements → poi → director → enemies →
>   apex → leviathan → reinforcements → traffic → weapons → combat → crew →
>   fleet → missions → explosions → pickups → sun → camera →
>   starfield → nebulas → ship-sounds → music → hud → radar → targets → shop`
>   (SpaceDust removed; nature/world-editor came in BUILD 25–26 and went
>   away again in BUILD 29).
> - **New systems not documented below** (see PART A + PART B):
>   `ai/Leviathan.js`, `world/forest/ForestAssets.js` + the BUILD 29
>   photoreal forest in `SurfaceScatter`, MissionSystem's
>   75-rung ladder + `unlockAt` grants, HUD's fleet-call/reinforce popups,
>   FriendlyTraffic's `spawnReinforcements`/`spawnFleet`. The BUILD 25–28
>   nature/sculpt/editor systems were removed in BUILD 29.
> - **Save schema** is **v3** (per-ship upgrades `upgradesByShip`, hangar
>   stock, missionIndex), not v2.
> - **Universe**: 13 home planets + two neighbour systems (`game.starSystems`),
>   not a single 9-planet system.
> - **Storage**: creative mode never writes the save slot ("creative save
>   sandbox", BUILD 17).
> - The changelog sections formerly at the top of this file now live in
>   PART B, so §0 references still work — they just moved.

## 1. The Ship System (read this first)

### 1.1 The `ShipRig` contract — the shape every ship produces
Every ship in the game (player, enemy, escort, even POI wrecks) is a **`ShipRig`**
object produced by `src/ship/ShipFactory.js`:

```
ShipRig = {
  group:      THREE.Group      // the visual mesh tree
  engines:    THREE.Vector3[]  // nozzle anchor positions in SHIP-LOCAL space (EngineGlow)
  hardpoints: THREE.Vector3[]  // weapon muzzle positions in SHIP-LOCAL space (WeaponSystem)
  radius:     number           // bounding-sphere radius (collision, camera leash, shield size)
  glowColor:  THREE.Color      // engine-glow tint (the ONLY visual catalog field a model rig keeps)
  modeled?:   boolean          // false = a procedural STAND-IN awaiting a GLB; true/absent = final
}
```

`ShipBase` (`src/ship/ShipBase.js`) wraps a rig into a flyable ship: `object3D` is the
outer physics `Group` (transform + velocity), `visual` is `rig.group` added inside it
(for banking/recoil cosmetics). `ShipBase` copies `radius`, `engines`, `hardpoints`,
`glowColor` off the rig and sets `rigModeled = rig.modeled !== false`. **Ship forward is
local `-Z`, up is `+Y`** — the global convention. Defense model: shields absorb first,
hull second; `applyDamage(amount)` returns `{shieldAbsorbed, hullDamage, destroyed}`.
`ShipBase` defaults: `hullMax 100, shieldMax 100, shieldRegenRate 9/s, shieldRegenDelay 3.5s`.

### 1.2 Two ways a rig is built
`createPlayerShip(variantId='starter')` (`ShipFactory.js:259`) decides in this order:
1. **`v.model` set → `buildModelRig(v.model, glowColor, v.modelScale ?? 1)`.** Returns
   `null` while the GLB is still loading, so it falls through.
2. **`v.capital` set →** `buildPlayerCarrier` (`capital==='carrier'`) or
   `buildPlayerBattleship` — dedicated procedural silhouettes for capitals with no model.
3. **else → the procedural fighter recipe** (cached primitive geometry: fuselage, canopy,
   wing, fins, nacelles, cannons). `radius = 3.2 * v.scale`.

Because the `PlayerShip` constructor runs **before** models finish loading, the player
**always boots on the procedural stand-in** and hot-swaps to the GLB when it arrives
(see §1.6).

### 1.3 `MODELS` registry — the seven hand-authored hulls
`src/ship/ModelShips.js` is **the single place hand-authored hulls enter the game.**
The `MODELS` registry, verbatim:

| id | url | targetLength | yaw | pitch | in-game name |
|----|-----|-------------:|-----|------:|--------------|
| `starter` | `models-glb/starter.glb` | 9 | `-Math.PI/2` | 0 | Nebula Sentinel |
| `gunship` | `models-glb/gunship.glb` | 11 | `-Math.PI/2` | 0 | Nebula Vanguard (also SF-50/SF-70 gunner ships, scaled) |
| `dreadnought` | `models-glb/dreadnought.glb` | 32 | `-Math.PI/2` | 0 | Obsidian Dreadnought (mid capital) |
| `flagship` | `models-glb/flagship.glb` | 100 | `-Math.PI/2` | 0 | Star-Destroyer carrier ("vast, ~11× a fighter") |
| `aethelred` | `models-glb/aethelred.glb` | 300 | `-Math.PI/2` | 0 | Aethelred cruiser (**biggest**, ~3× the flagship, radius ≈ 115) |
| `aegis` | `models-glb/aegis.glb` | 16 | `-Math.PI/2` | 0 | SF-50 Aegis Gunner (also the fleet's gunner-ship escorts) |
| `bastion` | `models-glb/bastion.glb` | 20 | `-Math.PI/2` | 0 | SF-70 Bastion Gunner |

- **`yaw: -Math.PI/2` for all seven**: Meshy authors the nose along **`-X`**; the yaw
  rotates it onto game-forward **`-Z`**. Every new model authored the same way uses the
  same yaw.
- **`anchors`** (BUILD 17): authored per-thruster nozzle anchors in normalized proto
  space, measured from the mesh (rear-facing vertex clusters, mirror-paired). Consumed by
  `modelEngineAnchors()`; flames sit one-per-bell and size by nozzle spacing.
- **`targetLength`** is the in-game size knob. **Caveat:** `normalize()` scales by the
  **largest** bounding dimension (`max(x,y,z)`), *not* strictly length — a hull wider
  than it is long ends up shorter than `targetLength`.
- The files live in `public/models-glb/` (served static, **not** bundled by Vite):
  `dreadnought.glb` ~1.20 MB · `aethelred.glb` ~1.17 MB · `flagship.glb` ~1.00 MB ·
  `gunship.glb` ~0.80 MB · `starter.glb` ~0.83 MB (~5 MB total).

### 1.4 The GLB load pipeline (`ModelShips.js`)
- `loadModelShips()` — idempotent singleton (`loadPromise`). Uses `GLTFLoader` **with
  `loader.setMeshoptDecoder(MeshoptDecoder)`** — the GLBs are **meshopt-compressed**
  (`EXT_meshopt_compression`); a plain `GLTFLoader` will fail to parse them. Loads all
  four in parallel via `Promise.all`; **each model resolves individually** and never
  rejects — on load error it logs `[models] <id> load failed (procedural fallback stays)`
  and the stand-in stays forever (no retry).
- `onModelLoaded(cb)` — per-model arrival listener; fires as **each** model finishes (so
  the fleet upgrades hull-by-hull on a slow connection). Already-loaded ids are replayed
  synchronously when you subscribe, so **subscribe only after `player`/`enemies` exist**
  (main.js does this correctly).
- `getModelProto(id)` → normalized prototype or `null`. Consumed only by
  `buildModelRig`.
- `getEnemyModelProto(id)` → **faction variant** (BUILD 13: **no red tint**): clones the
  base proto once and clones each source material once (`matCache` by uuid) but leaves the
  **natural colours**, caches in `enemyProtos`. **Every enemy clone of a model shares one
  material set** — do not mutate an enemy clone's material per-ship or you repaint the whole
  faction. (Hostiles are read from HUD brackets / red radar blips / engine glow, not the hull.)
- `normalize(obj, spec)` steps: `updateMatrixWorld` → Box3 → recenter (`obj.position.sub(center)`)
  → wrap in an inner `Group` with `rotation.set(pitch, yaw, 0)` (re-axises nose to `-Z`)
  → `inner.scale.setScalar(targetLength / maxDim)` → mesh `castShadow`/`receiveShadow`,
  `material.side = FrontSide`, Phong `shininess = min(shininess ?? 30, 60)` → re-measure and
  store `proto.userData.shipBounds = {length: z-size, width: x-size, height: y-size,
  rearZ: box.max.z, noseZ: box.min.z}`. **All gameplay anchors derive from `shipBounds`.**

### 1.5 `PLAYER_SHIPS` — the full catalog (`ShipFactory.js`)
Nine entries, in catalog order. `PLAYER_SHIP_BY_ID` is `Object.fromEntries(...)`.
Multipliers scale off the 100-hull/100-shield baseline.

| id | name | Lv | cost (cr) | hull | shield | engine | crew | model / capital | flags |
|----|------|---:|----------:|-----:|-------:|-------:|-----:|-----------------|-------|
| `starter` | SF-10 Sentinel | 10 | 0 | 1 | 1 | 1 | 2 | model `starter` | — |
| `explorer` | SF-20 Nebula Gunship | 20 | 320 | 1.25 | 1.2 | 1.08 | 3 | model `gunship` | — |
| `interceptor` | SF-30 Kestrel | 30 | 800 | 1.5 | 1.45 | 1.18 | 3 | model `gunship`, **`modelScale 1.18`** | — |
| `frigate` | SF-50 Aegis Gunner | 50 | 2080 | 2.2 | 2.1 | 1.28 | 4 | model **`aegis`** | **`weapon 1.5`** |
| `battlecruiser` | SF-70 Bastion Gunner | 70 | 6400 | 3.4 | 3.1 | 1.38 | 5 | model **`bastion`** | **`weapon 2.0`**, `twinFin`, `quadEngines` |
| `sovereign` | SF-100 Sovereign | 100 | 20800 | 5.2 | 4.6 | 1.5 | 7 | **procedural** (reserved for a future model) | `twinFin`, `quadEngines` |
| `battleship` | SF-85 Obsidian Dreadnought | 85 | 12800 | 7 | 5.5 | 1.05 | 6 | model `dreadnought`, `capital 'battleship'` | `turrets 4`, **`hangar 4`** |
| `carrier` | SF-110 Vanguard | 110 | 40000 | 11 | 8 | 0.85 | 8 | model `flagship`, `capital 'carrier'` | `turrets 2`, **`hangar 15`**, **`noLanding`** |
| `aethelred` | SF-200 Aethelred | 150 | 90000 | 16 | 12 | 0.8 | 12 | model `aethelred`, `capital 'carrier'` | `turrets 4`, **`hangar 15`** + **`gunnerHangar 5`**, **`launchPort 'lowerside'`**, **`weapon 2.5`**, **`noLanding`** |

_Hangars launch generic **attack craft** (§11 Fleet), not owned ships; the Aethelred launches a mixed wing (15 fighters + 5 gunner ships)._

Every entry also carries `scale` (procedural-fallback size only), `hullColor`,
`accentColor` (fallback-only), and `glow: [r,g,b]` (an HDR triple — **used by EngineGlow
in BOTH the model and procedural paths**, the one visual field that survives into a model
rig).

**Which catalog fields matter where:**
- **Both paths:** `glow`, `hull`/`shield`/`engine`/`crew`/`turrets`/`hangar`/`gunnerHangar`/`capital`/`launchPort`/`noLanding`/`weapon`, `model`/`modelScale`.
- **Procedural fallback only (dead weight once a model loads):** `scale`, `hullColor`, `accentColor`, `twinFin`, `quadEngines`.
- **`weapon`** (new in BUILD 14): multiplies the player's bolt damage in `WeaponSystem` (default 1). **`gunnerHangar`/`launchPort`**: see [§11](#11-gameplay-systems-on-foot-warp-crew-fleet-economy-poi-landing).

**Note:** only `sovereign` (Lv 100) still flies the **procedural fighter recipe** —
reserved for a future hand-modeled hull. `frigate`/`battlecruiser` were moved onto the
`gunship` hull in BUILD 14 (the "gunner ship" line).

### 1.6 The hot-swap: how a GLB replaces a stand-in
`main.js:175-180`, run **after** `save.load()` + `player.applyUpgrades()` (so the
*restored* active ship is what swaps):
```js
loadModelShips();
onModelLoaded((id) => {
  const variant = PLAYER_SHIP_BY_ID[player.ships.active];
  if (variant?.model === id) player.refreshShip();  // rebuild the player's hull in place
  enemies.refreshModels();                           // every live enemy upgrades its hull
});
```
- **Player side:** `PlayerShip.refreshShip()` nulls `ships.active` (to defeat `setShip`'s
  same-id guard) then `setShip(id)`. `setShip` removes the old visual, disposes the old
  `ShieldEffect`, builds the new rig, swaps `radius`/`engines`/`hardpoints`/`glowColor`,
  makes a new `EngineGlow` + `ShieldEffect(radius*1.4)`, calls `applyUpgrades()`,
  **full-heals** (`hull=hullMax, shield=shieldMax`), and emits `'ship:changed'` with the
  catalog entry. Transform + velocity are preserved (seamless mid-flight swap).
  - ⚠️ Because `refreshShip` fires from `onModelLoaded`, a model arriving mid-combat
    **repairs the player for free**.
- **Enemy side:** `EnemyManager.refreshModels()` → each `EnemyShip.refreshVisual()`
  (no-op if `rigModeled` or dead; bails if the new rig is still `modeled===false`;
  otherwise swaps visual/anchors and rebuilds `EngineGlow` + `ShieldEffect(radius*1.35,
  Color(1.6,0.8,0.4))`).

### 1.7 Enemies fly the player's hulls, natural-coloured
`ENEMY_MODEL_MAP` (`ShipFactory.js:451-463`) maps **all 8 enemy classes** to a hero model,
so `ENEMY_BUILDERS` (the ~180 lines of procedural enemy silhouettes) are now **pure
fallbacks** used only during a cold load or after a failed download:

| enemy class | model | scale | notes |
|-------------|-------|------:|-------|
| `scout` | `starter` | 0.85 | |
| `fighter` | `starter` | 1.05 | |
| `heavy` | `starter` | 1.5 | |
| `cruiser` | `gunship` | 1.35 | |
| `destroyer` | `gunship` | 2.1 | |
| `warship` | `dreadnought` | 0.9 | mid capital |
| `redcarrier` | `flagship` | 0.75 | smaller than your carrier |
| `apex` | `flagship` | 1.25 | the apex — bigger than everything |

`createEnemyShip(type)` clones the faction proto (natural colours, shared materials), derives
anchors from `shipBounds` (**hardpoints `±W*0.3`, not the player's `±W*0.34`** — see gotcha),
sets `glowColor = Color(5.4,0.6,0.5)` (a reddish **engine glow** — the hull itself is untinted)
and `modeled: true`. When the model isn't ready it builds
a procedural stand-in via `ENEMY_BUILDERS[type]` scaled by `ENEMY_SCALE` (`scout 1.6,
fighter 1.5, heavy 1.4, cruiser 1.35, destroyer/warship/redcarrier 1.0, apex 1.3`) and
flags `rig.modeled = !mm` so `refreshVisual` upgrades it later. **`apex` has no builder** —
it falls back to the `destroyer` builder.

### 1.8 Anchor derivation (why muzzles/nozzles land where they do)
`buildModelRig` (`ShipFactory.js:346-365`), all in ship-local space off `shipBounds`:
- `engines = [ (±W*0.16, 0, rearZ*scale*0.92) ]`
- `hardpoints = [ (±W*0.34, 0, noseZ*scale*0.45) ]`
- `radius = (length*scale) / 2.6` → e.g. flagship ≈ 60/2.6 ≈ 23.
There is **no per-model anchor metadata** — nozzle/muzzle positions are pure
bounds-formula guesses. A `MODELS` field for authored anchors is the obvious extension
point if a new hull's guns/engines land wrong.

### 1.9 Every system that touches ships (the coupling map)
A new ship added to `PLAYER_SHIPS` is picked up automatically by all of these — but this
is the list to check when reorganizing:

| Consumer | What it reads / does | File |
|----------|----------------------|------|
| `PlayerShip` | `statMult` = active catalog entry; `setShip`/`refreshShip`/`applyUpgrades`; `statMult.engine` multiplies thrust & max speed | `ship/PlayerShip.js` |
| `Shop` (Ships tab) | renders every `PLAYER_SHIPS` entry; `_buyShip`/`_selectShip` → `player.setShip` | `ui/Shop.js:143,277` |
| `SaveGame` | validates `owned`/`active` against `PLAYER_SHIP_BY_ID`; fallback id `'starter'` | `core/SaveGame.js:91` |
| `CombatSystem` | on death, switches to **cheapest owned** by `PLAYER_SHIP_BY_ID[id].cost`; fallback `'starter'` | `combat/CombatSystem.js:69` |
| `EncounterDirector` | difficulty tiers from `PLAYER_SHIP_BY_ID[active].level` | `ai/EncounterDirector.js:206` |
| `Reinforcements` | same `level`-based veteran scaling | `ai/Reinforcements.js:81` |
| `LandingSystem` | `statMult.noLanding` blocks landing (`tooLarge`) | `ship/LandingSystem.js:40` |
| `FleetSystem` | `statMult.hangar` gates launch; wing = N generic attack fighters | `fleet/FleetSystem.js` |
| `EscortShip` | `createPlayerShip(variantId)`, `PLAYER_SHIP_BY_ID[variantId] ?? starter` | `fleet/EscortShip.js:36` |
| `CrewManager` | `statMult.crew` (capacity), `statMult.turrets` (gunner stations); fires from `player.hardpoints` | `crew/CrewManager.js` |
| `ChaseCamera` | leash `hullScale = max(1, radius/3.2)` — capitals get a longer boom | `camera/ChaseCamera.js:79` |
| `Radar` | `ENEMY_BLIP` size keyed by `enemy.type` (fallback 2.6) | `ui/Radar.js:26` |
| `TargetOverlay` | boss bracket for `type==='destroyer'` or `stats.apex` | `ui/TargetOverlay.js:145` |
| `POIFactory` | `createWreck` builds its hulk from `createEnemyShip('heavy')` scaled 2.6 | `exploration/POIFactory.js:90` |
| `main.js` | the hot-swap hook (`variant.model === id`) | `main.js:177` |

### 1.10 Ship gotchas (learn these before editing)
- **Hardpoints must be manually scaled; engines must not.** `hardpoints` are consumed in
  **world-space** math without the group transform, so every scale must
  `multiplyScalar` them (`ShipFactory.js:313,504`). Engine anchors are **not** scaled
  because `EngineGlow` sprites are parented inside the scaled visual group. Get this wrong
  and muzzle flashes/laser origins silently drift.
- **`setShip` has a same-id guard** (`PlayerShip.js:252`). Any in-place rebuild must go
  through `refreshShip` (which nulls `ships.active` first). `setShip(active)` is a silent
  no-op.
- **`setShip`/`refreshShip` full-heal** — a model arriving mid-combat repairs the player.
- **`normalize()` scales by the largest bounding dimension**, not length.
- **`shipBounds` is measured after re-axising** (`length = z`, `rearZ = +Z` stern,
  `noseZ` negative). Enemy clones share the **same** `shipBounds` reference.
- **GLBs need `setMeshoptDecoder(MeshoptDecoder)`** — any new load site must register it.
- **Model load failures never retry** and surface only as `console.warn`.
- **Removing/renaming a catalog id is a save hazard** — `SaveGame` silently drops unknown
  owned ids (and their purchase cost). If all owned ids become invalid, the collection
  resets to `['starter']`. The literal `'starter'` is hard-coded as the fallback in
  `SaveGame`, `CombatSystem`, and `EscortShip`.
- **`geometryCache`/`materialCache` in `ShipFactory` and the `EngineGlow`/`ShieldEffect`
  caches are never evicted** — mutating a returned geometry/material affects every ship of
  that class. Ship `dispose()` deliberately keeps shared geometry (only disposes `shieldFx`).
- **Stale FBX-era comments to ignore:** `ShipFactory.js:210-216` says `/models/starter.fbx`;
  `ModelShips.js:134` says "raw FBX scene"; `main.js:172` says "86MB of FBX". Reality: 4
  meshopt GLBs under `public/models-glb/` totaling ~3.7 MB, loaded with `GLTFLoader`.

---

## 2. Adding a New Spaceship — the exact process

This is the "how do we organize things for the new spaceships" answer. Adding a
model-backed player ship touches **exactly two files plus one asset**; everything else
(Shop, save, respawn, escorts, difficulty) is generic over the catalog.

### 2.1 Steps
1. **Author & compress the model.** In Meshy (or any tool), author the hull with the
   **nose along `-X`, up `+Y`** (the registry's `yaw:-Math.PI/2` rotates it onto game-forward
   `-Z`). Export FBX, then run the compression pipeline (§2.2) to a **meshopt GLB**
   (~1 MB target). Aim for the whole-game budget: currently ~4.5 MB.
2. **Drop the file** at `public/models-glb/<id>.glb`.
3. **Register the model** in `src/ship/ModelShips.js` `MODELS` (`:21-52`):
   ```js
   <id>: { url: 'models-glb/<id>.glb', targetLength: <in-game length>, yaw: -Math.PI/2, pitch: 0 },
   ```
   Remember `targetLength` scales the **largest** bounding dimension. Class bands today:
   fighters 9–11, mid capital 32, flagship 60.
4. **Add the catalog entry** in `src/ship/ShipFactory.js` `PLAYER_SHIPS` (`:209-250`):
   ```js
   { id: '<id>', name: 'SF-XX Name', level: <N>, cost: <cr>,
     hull: <mult>, shield: <mult>, engine: <mult>, crew: <n>,
     model: '<id>',            // or reuse an existing model + `modelScale: <k>`
     scale: <k>,               // procedural-fallback size (used until the GLB lands)
     hullColor: 0x……, accentColor: 0x……,   // fallback-only
     glow: [r, g, b],          // HDR triple — USED in both paths (EngineGlow)
     // optional: twinFin, quadEngines (fallback-only),
     //           turrets, hangar, capital: 'battleship'|'carrier', noLanding
   },
   ```
5. **(Optional) Give enemies the hull.** Add an `ENEMY_MODEL_MAP` entry
   (`ShipFactory.js:451`). If it's a **new enemy class** (not just a new skin), also add an
   `ENEMY_TYPES` stat block (`ai/EnemyShip.js:20`), an `ENEMY_SCALE` fallback entry, an
   `ENEMY_BUILDERS` fallback silhouette, a `Radar` `ENEMY_BLIP` size, and — if it deploys
   in encounters — a `TIER_SQUADS` (`ai/EncounterDirector.js:34`) and/or `REPLACEMENT`
   (`ai/Reinforcements.js:25`) entry.
6. **Nothing else.** Shop, save validation, cheapest-ship respawn, escort deployability,
   and the hot-swap are all generic. Bump the start-screen build stamp
   (`src/ui/Screens.js:37`) for the playtest.

### 2.2 The model-compression pipeline (dev deps are already installed)
No conversion script is committed — the invocation was run ad hoc. The pipeline that took
the four hulls from 86 MB of FBX to 3.7 MB of GLB (commit `3321fc4`):
- **`fbx2gltf`** (dev dep `fbx2gltf@0.9.7-p1`): FBX → glTF.
- **`@gltf-transform/cli`** + **`@gltf-transform/extensions`** (`4.4.1`): meshopt
  compression + mesh simplification (~10× fewer triangles) + 1K WebP textures → ~1 MB GLB.
- Result loads via `GLTFLoader` + `MeshoptDecoder` (already wired in `loadModelShips`).
- **Writing a committed `tools/` conversion script is an open TODO** — the raw FBX sources
  were deleted from the repo; they survive only inside `builds/starfall-frontier-build8.zip`
  at commit `9a17b4d`, or from the original Meshy exports.

### 2.3 Known pain points when adding ships (candidates for the "reorganize" work)
- **Anchor derivation is duplicated** between `buildModelRig` (player, hardpoints `±W*0.34`)
  and `createEnemyShip`'s model path (`±W*0.3`) with divergent constants — a shared helper
  would remove drift risk.
- **Two size knobs** are easy to desync: `modelScale` scales the loaded model, `scale`
  scales only the procedural fallback.
- **Fallback-only fields** (`hullColor`/`accentColor`/`twinFin`/`quadEngines`) are dead
  weight once a model loads but still required for a plausible stand-in.
- **`createMaterials` is called before the model check** (`ShipFactory.js:262`), so a
  material set is built/cached even for model ships (harmless, wasted work).
- **Very large hulls** stress ship-size couplings: the shadow ortho box (now **adaptive**,
  `max(90, radius×1.5)` — BUILD 14), the asteroid spatial-hash `sphereHit` (assumes a small
  radius vs `cellSize 96`), the landing touchdown gate (uses `radius`), and chase-cam framing.
  A hull much larger than the flagship needs `noLanding` (the Aethelred sets it) and a look
  at those. The Aethelred (radius ≈ 115) is the current stress case.

---

## 3. Project goal & current state

**Goal:** a seamless, mobile-browser 3D space-exploration + combat game — fly a 6DOF
fighter through open space, descend through a planet's atmosphere to its surface and back
**with no loading screens**, explore a procedurally generated single-star system, mine,
trade, fight pirates, command a fleet. Tone: a simplified No Man's Sky / Elite / Star Wars
blend, exploration-first with combat as punctuation. Every subsystem is written to expand
without rewriting the core.

**Current state (all verified via the headless harness — boot → cruise → combat →
planetfall, zero console errors):** full flight model, chase camera, 8 enemy classes +
apex boss + reinforcement swarms, pooled laser/missile combat with cursor-aim assist, a
9-planet procedural system with seamless planetfall, quadtree cube-sphere LOD terrain,
atmosphere/cloud/haze shaders, day/night, on-foot walking + tiered mining, an Outpost
Exchange shop (sell/upgrades/ships/crew/repair), hireable crew, a carrier fleet of AI
escorts, hyperdrive, auto-landing, settlements/POIs, wildlife, four hand-modeled hulls
that hot-swap in, and a fully synthesized WebAudio soundscape. Persistence is
`localStorage` only.

---

## 4. Architecture & composition

Vite single-page app; all game code under `src/` (~9,000 lines JS + `src/ui/hud.css`).
Architecture is a **service/system composition**: `Game` owns shared services and an
ordered list of systems, each with an `update(dt, elapsed)` method. **Registration order
in `main.js` IS update order.**

### `main.js` registration order (simulation → camera → dressing → UI)
`player → universe → onfoot → warp → landing → approach → settlements → poi → director →
enemies → apex → reinforcements → traffic → weapons → combat → crew → fleet → missions → explosions → pickups →
sun → camera → starfield → nebulas → dust → ship-sounds → music → hud → radar → targets →
shop`, then `TouchControls` + `Screens` (constructed, not registered as update systems).
After that: a `visibilitychange` audio suspend hook, `SaveGame.load()` + `applyUpgrades()`,
then `loadModelShips()` + the `onModelLoaded` hot-swap hook, `game.start()`, and
`window.__game = game` for the harness/console.

### `Game` service container (`core/Game.js`)
- **Services:** `engine, events, input, audio, origin` (`FloatingOrigin(8192)`), `quality`.
- **Cross-system slots** (wired via `Game`, not singletons): `player, universe, enemies,
  weapons, poi, sun, explosions, pickups, obstacles[]` (`{position, radius, planet?}`
  sphere colliders), `asteroidFields[]`, `entryHeat` (0..1), plus `onfoot, warp, crew,
  fleet, landing, approach, apexSystem, reinforcements`.
- **`mode`:** `'flight' | 'onfoot'` (set by the on-foot controller). **`rebaseAnchor`:**
  `Vector3|null` — floating-origin anchor override (on-foot points it at the avatar).
- **`paused`:** `true` initially. When paused, systems don't update but `quality.update`
  still runs.
- **Per-frame `_update`:** `input.update()` → each `system.update(dt, elapsed)` if not
  paused → `origin.update(rebaseAnchor || player.position)` → `quality.update(dt)`.

---

## 5. Core services

### Engine (`core/Engine.js`)
- `WebGLRenderer`: `antialias:false` (MSAA on the composer target instead),
  **`logarithmicDepthBuffer:true`**, `powerPreference:'high-performance'`, `stencil:false`.
  `ACESFilmicToneMapping`, exposure `1.1`, shadows on (`PCFSoftShadowMap`).
- Camera: `fov 68, near 0.1, far 2,000,000` — the log depth buffer exists precisely for
  this range.
- Post chain: HalfFloat MSAA target (samples 2 mobile / 4 desktop) → `RenderPass` →
  `UnrealBloomPass(res 512², strength 0.65, radius 0.5, threshold 0.85)` → `OutputPass`.
  **Bloom threshold 0.85 → engine-glow emissives must exceed it to bloom.**
- Dynamic resolution: `pixelRatio = min(devicePixelRatio, 2) * resolutionScale`; initial
  scale `0.85` mobile / `1.0` desktop.
- Frame tick: `dt = min((now-last)/1000, 0.05)`, first frame `1/60`. `setAnimationLoop`.

### EventBus (`core/EventBus.js`)
`on/once/emit` only, fully synchronous, `Map<string, Set<fn>>`. `emit` iterates a copy so
handlers may unsubscribe mid-dispatch. **No error isolation** — one throwing handler aborts
the rest of that emit. Event names live at their emit sites (see [§13](#13-eventbus-catalogue)).

### Input (`core/Input.js`) — complete key map
- **Flight axes** (all `[-1,1]`): `pitch` (+up), `yaw` (+right), `roll` (+right), `throttle`,
  `strafeX`, `strafeY`, plus `boost`, `brake`, `fire`.
- **Flight keys:** `W/S` throttle ±1 · `A/D` roll −1/+1 · `Q/E` strafeX −1/+1 · `R/F`
  strafeY +1/−1 · Arrows pitch/yaw (`Up`=pitch+1, `Down`=pitch−1, `Left`=yaw−1,
  `Right`=yaw+1) · `Shift` boost · `X` brake · `Space`/LMB fire.
- **Edge-triggered (consume-once):** `E` interact/mine/board/disembark · `T` trade/hail ·
  `C` countermeasure · `J` warp engage · `B` warp cycle target · `L` auto-land toggle ·
  `G` fleet launch/recall · `V` fleet focus-fire.
- **On-foot keys:** `WASD` walk · Arrows look (`Left/Right`=lookX, `Up`=lookY−1,
  `Down`=lookY+1) · `Space` jump · `Shift` sprint; mouse = look **rate**.
- Priority: virtual (touch) axes → mouse → keyboard override. Mouse steering normalizes
  over `min(vw,vh)*0.42`, dead zone `0.06`, smoothstep-squared response. `blur` clears all
  keys/buttons so thrust/fire never latch. Ctrl/Meta combos are ignored entirely.
- ⚠️ **Mode-string mismatch:** `game.mode` uses `'onfoot'`; `input.mode` compares against
  `'foot'`. They're separate fields — a mode switch must set both (`game.mode='onfoot'`,
  `input.mode='foot'`).

### FloatingOrigin (`core/FloatingOrigin.js`)
Rebases the world when `|anchor|² ≥ 8192²`: passes a **shared scratch** `delta` to every
`onShift(cb)` subscriber, which must **subtract** it from every world position it tracks
(velocities unaffected). Consume `delta` immediately — never retain the reference.
`offset` accumulates total shift so `absolute = render + offset` (used by radar/respawn).
**Forgetting to subscribe is the #1 source of teleport/jitter bugs** — check it whenever
you add anything positioned in the world.

### AudioEngine (`core/AudioEngine.js`)
Fully procedural WebAudio — **zero audio assets.** Graph: source → per-bus gain
(`sfx 0.9, engine 0.55, music 0.5, ambient 0.6`) → master → compressor → destination.
`unlock()` must run from a user gesture (start-screen tap); every method no-ops until
`ctx.state==='running'`. Primitives: `playTone`, `playNoise` (2 s shared white-noise loop),
`createLoop` (persistent loop → `{gain, filter, stop()}`, returns `null` before unlock).
`setMuted()` exists but nothing calls it (no volume UI).

### QualityManager (`core/QualityManager.js`)
Tunes `resolutionScale` to hold frame rate. Over ≥1 s windows: below 42 fps → `−0.1`
(floor `0.55`, cooldown 2 s); above 57 fps → `+0.05` (cap `0.9` mobile / `1.0` desktop,
cooldown 3 s). Runs even while paused. Smoothed `fps` (EMA α=0.05) is exposed for the
`?debug` HUD.

### ObjectPool (`core/ObjectPool.js`)
`acquire`/`release` (double-release guarded), optional `reset` callback, `prewarm`,
`releaseAll`, `forEachActive` (iterates a snapshot so items can be released mid-iteration).
Pools in play: 24 bolts, 12 pickups, 4 explosions (all pre-attached to the scene once).

### Math (`core/math/rng.js`, `noise.js`)
`Rng(seed)` = `mulberry32(hash32(seed))` with `range/int/chance/pick/unitVector/gaussian`.
**Convention: one `Rng` per procedural domain** (child seeds `hash32(seed + ':label')`),
so consumption order in one system never perturbs another's — adding a shared-stream
consumer changes the universe for existing seeds. `SimplexNoise(seed).noise3/fbm/ridged/
billow` (each planet gets its own permutation). Exports `smoothstep, lerp, clamp,
damp(rate,dt)=1-e^(-rate·dt)` — integrators use `damp`, never raw per-frame lerps.

---

## 6. Save system (full schema)

`core/SaveGame.js` — the whole persistence layer. `KEY = 'starfall-frontier-save-v1'`
(the key literal keeps `v1` even though `SCHEMA_VERSION = 2` — the key is the identity,
version lives inside the payload). Default `LocalStorageAdapter` ({read, write}) is
**swappable** for a future cloud adapter (pure `serialize()` snapshot + `rev`/`savedAt`
for last-write-wins).

**`serialize()` shape** (`:107-125`), exactly:
```
{ version: 2, rev: ++_rev, savedAt: Date.now(),
  resources, credits,
  inventory:  { ...player.inventory },           // shallow copy
  upgrades:   player.upgrades,                    // LIVE REFERENCE, not copied
  crew:       [ { role, name, stars } ],          // ids NOT persisted
  ships:      { owned: [...owned], active },
  discoveredSites: [ poi.site.id … ] }
```
**Autosave triggers** (1500 ms debounce): `poi:discovered, enemy:killed, player:respawned,
pickup:collected, shop:purchase, crew:changed, ship:changed, onfoot:left`. `visibilitychange`
(hidden) and `pagehide` force an immediate `flush()`.

**Load** (`:59-104`), called once from `main.js:168`: restores `rev`/`resources`/`credits`;
copies only `RARITY_IDS` inventory keys and only `engine`/`weapon`/`shield` upgrade keys;
`CrewManager.restore`; **`ships.owned` filtered through `PLAYER_SHIP_BY_ID`** (unknown ids
dropped, empty → `['starter']`), `active` must be valid and owned else `owned[0]`, then
`player.setShip(active)`; POI discovery restored (accepts v2 `discoveredSites` or legacy
`discovered` — the **only** migration handling). **`version` is never read.**

**Does NOT persist:** position/velocity, hull/shield values, escort fleet, enemy state,
world/POI positions (only discovery booleans), settings, crew ids, on-foot state.

⚠️ `serialize()` bumps `_rev` (not pure). `upgrades` is a live reference. Storage failures
are fully silent. Up to 1.5 s of progress can be lost on a hard crash.

---

## 7. World, planets & terrain

- **Seed:** `UNIVERSE_SEED = 'starfall-7741'` (`world/constants.js`). `SUN_POSITION = (0,0,0)`,
  `SUN_RADIUS = 5000`, `PLAYER_SPAWN = (1200, 800, 46000)`. Determinism: everything derives
  from the seed with a suffix (`:planet:N`, `:field:inner`, `:civilizations`, per-planet
  noise fields `:continent`/`:hill`/`:mountain`/…).
- **9 planets:** hand-tuned terran homeworld "Veridian Prime" at `(11200, 1600, 37500)`
  (radius 3200, gravity 26, atmosphere 340, ocean) + 8 generated on a golden-angle spiral
  (55k–235k out), `ARCHETYPE_DECK = ['ocean','ice','desert','volcanic','rocky','terran',
  'ice','desert']`. Archetype modifiers tune gravity, craters, haze, clouds, ocean color;
  `rocky` worlds are airless.
- **The single terrain sampler** — `createTerrainSampler(descriptor)` (`world/terrainHeight.js`)
  is the **single source of truth for height/normal/color**, shared by the quadtree mesher,
  `Planet.getAltitude`/`getSurfaceNormal` collision, `Settlements` placement, and scatter.
  **"What you see is exactly what you hit." Do not add a second height source.** 8 layered
  simplex fields: continents → hills → ridged mountains → plateaus → canyons → analytic
  craters → detail.
- **Quadtree cube-sphere LOD** (`world/terrain/QuadtreeSphere.js`): 6-face,
  `resolution 17`, `maxDepth 8`, `splitFactor 3.0`, **`buildBudgetMs 3.5`** (always builds
  ≥1 patch even over budget). Pooled geometries + shared Uint16 index; skirts for
  crack-free LOD. Descending fast sharpens over a few frames — expected, not a bug.
- **Gameplay coupling** (`world/Universe.js`, per frame): inverse-square gravity with
  3-radii fade; exponential atmospheric drag; **`envSpeedScale`** = `clamp(altitude/700, 1,
  24)` written to `player.envSpeedScale` — the seamless-planetfall trick (fighter speed at
  the deck, 24× in deep space, **no mode switch — don't replace with a hard cap**); entry
  heat → `game.entryHeat`; wind audio; terrain collision for player + enemies;
  grounded/disembark detection. Autopilot touchdowns are damage-free.
- **Day/night:** each planet sweeps a shared `sunDir` vector around its tilted polar axis
  (day length 540–900 s). **The terrain mesh NEVER rotates** — collision samplers assume a
  static local frame; the terminator sweeps "for free" from `sunDir`. `Sun.js` rotates the
  ground light by the same `spinAngle` to match.
- **Custom shaders (`Atmosphere`, `Clouds`, `hazeShader`) all include the four
  `logdepthbuf` chunks** — mandatory against the logarithmic depth buffer. Their uniforms
  hold **live references** to `planet.group.position` / `planet.sunDir` — mutate in place,
  never clone/replace.
- **`ApproachScatter`** builds a forest patch under the ship below 1500 u (teardown 2200,
  rebuild-dist 300), parented to `planet.group`; `adopt()` hands the live patch to the
  on-foot controller on disembark (no double forests). **`Settlements`** places up to 3 lit
  towns on atmosphere worlds (built within `radius*3`, discovered within `radius*0.5`).

---

## 8. Environment & camera

- **Sun** (`environment/Sun.js`): the game's **single real light** — a `DirectionalLight`
  (0xfff0dc, intensity 3.4) with the **only shadow camera**. BUILD 14: the ortho box is now
  **adaptive — `max(90, player.radius×1.5)`** (recomputed only on change), so a small hull
  keeps a tight ±90 box (sharp shadows) while the huge Aethelred (radius ≈ 115) still fits.
  Tracks the player. Plus a HemisphereLight fill and HDR disc + corona sprites.
- **Sky dressing** (`Starfield` 5200+2800 stars, `Nebulas` 5 painted sprites + 4 galaxies,
  `SpaceDust` 220 wrap points) is **glued to `camera.position` each frame** at optical
  infinity, and each also subscribes to `onShift` — both are required or the sky pops for
  one frame on every rebase. Starfield shader includes `logdepthbuf`.
- **AsteroidField** (`environment/AsteroidField.js`): hundreds of rocks as **3
  InstancedMeshes** (one shared material) with a CPU uniform-grid spatial hash (`cellSize
  96`). `sphereHit(pos, radius)` (checks **one** cell — correct only for small query radii)
  serves both player collision/bounce and `WeaponSystem` bolts (spark + **14% salvage drop
  = "mining"**). 3 fields: inner cluster near spawn + 2 outer.
- **SpaceEnvMap**: one-shot PMREM cubemap baked at startup for `scene.environment` — sun
  highlight fixed to the spawn-relative direction, never re-baked.
- **ChaseCamera** (`camera/ChaseCamera.js`): lagged-quaternion chase, `baseOffset (0, 2.4,
  10.0)`, `baseFov 68`. **Leash scales with hull:** `hullScale = max(1, player.radius/3.2)`
  multiplies the whole offset + speed pull-back — this is how capitals get a longer boom
  (3.2 is the fighter baseline radius). Trauma² shake (from `camera:shake` events), dynamic
  FOV (+9 boost, +22 warp, +speed). Early-returns on foot (first-person owns the camera).

---

## 9. Combat & FX

- **`WeaponSystem`** owns **every** projectile in one 24-entry `ObjectPool` (each entry
  holds player/enemy/missile meshes; `bolt.mesh` is a pointer). Constants:
  `PLAYER_BOLT_SPEED 950`, `ENEMY_BOLT_SPEED 480`, `PLAYER_DAMAGE 50` (× `upgrades.weapon`),
  `PLAYER_FIRE_INTERVAL 0.13`, `HIT_FORGIVENESS 1.35`, `ASSIST_CONE 0.12 rad`,
  `ASSIST_RANGE 1600`, heat +5.5/shot cooling 26/s (overheat 100, unlock ≤30). Missiles:
  speed 300, life 6 s, turn 1.6 rad/s, 6-unit proximity fuse.
- **Aim:** desktop cursor-aim unprojects the mouse ray (1400 u out); **magnetic assist**
  snaps to a lead-predicted intercept within a ~7° cone (`assistTarget` is read by
  `TargetOverlay` and `FleetSystem`). Touch fires straight ahead.
- **Hit resolution** is **swept** (segment prevPos→pos vs sphere): enemies `radius*1.35`,
  escorts `*1.1`, player exact, missiles fixed 6. **Terrain test:** a bolt inside an
  `obstacle.radius` dies only if `obstacle.planet.getAltitude(pos) <= 0` (the single-sampler
  contract — this is what makes low-altitude combat possible). Bolt `prevPos` **must** be
  rebased in `onShift` alongside `position`.
- **`CombatSystem`**: `'ship:destroyed'` fans out to three independent listeners
  (rewards/removal, `Pickups` drop, `Explosions`). **Death economy** (`_respawnPlayer`):
  **lost** = active ship (removed from `owned`), inventory, 30% of resources; **kept** =
  stored ships + credits; switches to the **cheapest owned** ship; respawn at
  `PLAYER_SPAWN − origin.offset`. Ramming: per-enemy 0.6 s cooldown, damage
  `clamp(relSpeed*0.12, 8, 40)` (enemy takes 1.4×). Iterates a **copy** of the enemies
  array (the destroyed handler splices it).
- **FX** (all pooled/cached, all `onShift`-aware where world-positioned): `Explosions`
  (4-layer pooled), `EngineGlow` (per-nozzle sprite + crossed plume, materials cached by
  color, parented into the ship visual), `ShieldEffect` (per-ship fresnel bubble at
  `radius*1.4`, geometry cached by radius, `uHitPos` stored **ship-local** so the highlight
  rides the hull, shader includes `logdepthbuf`), `textures.js` (procedural canvas
  glow/plume/bolt textures cached by key — zero image assets).
- **Gunner/escort fire** calls `game.weapons.fire(..., {fromPlayer:true})` — the flag is
  **both** the "which targets" switch **and** the "kill credit" switch, so their kills pay
  the player. Changing it silently breaks the reward economy.

---

## 10. Enemy AI & population

- **`ENEMY_TYPES`** (`ai/EnemyShip.js:20`) — 8 stat blocks:

  | type | Lv | credits | weapon | hull | shield | dmg | fireRange | notes |
  |------|---:|--------:|--------|-----:|-------:|----:|----------:|-------|
  | scout | 10 | 20 | bolt | 28 | 12 | 9 | 300 | fast, fragile |
  | fighter | 20 | 50 | bolt | 50 | 25 | 15 | 360 | baseline |
  | heavy | 40 | 160 | bolt | 150 | 70 | 28 | 460 | Heavy Assault |
  | cruiser | 60 | 420 | missile | 240 | 130 | 48 | 1100 | kites at 620 |
  | warship | 75 | 1500 | bolt | 900 | 400 | 18 | 700 | turret (no alignment) |
  | redcarrier | 90 | 4000 | missile | 1500 | 700 | 55 | 1300 | turret, deploys fighters |
  | destroyer | 100 | 10000 | missile | 2200 | 1000 | 70 | 1500 | Planet Destroyer boss |
  | apex | 120 | 25000 | missile | 6000 | 2500 | 85 | 1600 | turret, deploys, never despawns |

- **FSM:** `PATROL / CHASE / ATTACK / EVADE / RETREAT` with proportional steering,
  sphere-obstacle avoidance (`game.obstacles`), reactive dodging (chance = `evadeSkill`),
  and retreat below 28% hull (apex exempt). Same `integrate()`/thrust physics as the player.
- **`EncounterDirector`**: `GLOBAL_CAP 10` (non-apex), `CHECK_INTERVAL 2s`,
  `DESPAWN_RANGE 14000`. Territorial regions (POI guards, 5 pirate territories, capital
  patrols tiers 6/7, 1 Destroyer patrol, ~35% of planets contested). One tier-scaled squad
  per eligible region per check (`TIER_SQUADS` 1→7); difficulty tier + veteran hull/shield/
  damage scaling from `PLAYER_SHIP_BY_ID[active].level` (**default 10 if a new ship omits
  `level`**). Spawn ring 1000–1700 u from the player.
- **`ApexHunter`**: one Lv120 "Ravager Dreadnought" spawned 60 km out after a 90 s delay;
  `detectRange 1e9` so it always chases; excluded from caps/despawn/reinforcements; above
  5000 u it **teleport-cruises** toward the player at `clamp(dist*0.012, 140, 1400)/s`; pays
  25,000 cr then respawns after 600 s. Drawn as a red radar rim-arc at any distance.
- **`Reinforcements`**: every non-apex kill queues **2 replacements** (3.5–8 s delay, cap
  16 live). `redcarrier→warship`, `destroyer→heavy`; anything else sends two of itself.
  **Engaging the hyperdrive or dying clears the queue** — the only escape.
- ⚠️ Three different live caps coexist (director 10, carrier-deploy 14, reinforce 16);
  reinforcements can push population past the director cap. `EncounterDirector`'s header
  comment ("cap of 6", "1.6–2.4 km") is **stale** — trust the constants.

---

## 11. Gameplay systems (on-foot, warp, crew, fleet, economy, POI, landing)

- **On-foot** (`onfoot/OnFootController.js`, `game.onfoot`): land → **`E` disembark** →
  first-person sphere-walk (`EYE_HEIGHT 1.75`, `WALK_SPEED 17`, `SPRINT 1.9×`, `JUMP 11`,
  `GRAVITY 24`, radial up) → **`E` mine** rocks within 6.5 u → **`E` board** within 12 u.
  Avatar is the rebase anchor (`game.rebaseAnchor = avatar.position`). `SurfaceScatter`
  dresses the site (60 mineable rocks, 420 trees, 800 grass, ≤10 critters, 6 birds — one
  shared material per rarity tier, parented to `planet.group`, airless worlds lifeless).
- **Economy** (`economy/Rarity.js`): 7 tiers — `gray` Common Ore 1 cr, `green` Verdite 2,
  `blue` Cobalt Cryst 10, `red` Pyronite 20, `purple` Void Amethyst 50, `white` Lumen Shard
  100, `gold` Aurum Core 500 (weights fall 60→0.12). **Rarity ids are inventory + save
  keys — renaming corrupts saves.**
- **Warp** (`warp/WarpSystem.js`, `game.warp`): `J` = charge (0.9 s) → cruise; `B` cycles
  target planet. Cruise **owns `player.velocity`** (ramps to `MAX_CRUISE 42000 u/s`; player
  skips its own thrust/damping). Auto-drops only for planets in a tight ~26° ahead-cone
  (`dot > 0.9`) — deliberately narrow so the planet you just left doesn't yank you back.
  `engaged` gives +22 camera FOV and clears reinforcements.
- **Crew** (`crew/CrewManager.js`, `game.crew`): engineer auto-repairs (`1.2 + stars*1.6`
  hp/s); gunners auto-fire pooled bolts (`fromPlayer:true`), one per turret station
  (`statMult.turrets`), each on a different target within 700 u. `crewCost = round(20 +
  (stars-1)*70)` → 20/90/160/230/300 (the "20→500" JSDoc is **stale**). Capacity
  `statMult.crew ?? 3`. **Roster wiped on `player:respawned`** (crew die with the ship);
  persisted otherwise.
- **Fleet** (`fleet/FleetSystem.js` + `EscortShip.js`, `game.fleet`): on a capital hull,
  **`G`** / the **Deploy** button launches a fresh wing of generic AI **attack fighters**
  (`ATTACK_FIGHTER = 'starter'`), up to `statMult.hangar` (**battleship 4, carrier 15**).
  BUILD 13: they **stream out two at a time** (a launch queue releases one pair per
  `LAUNCH_INTERVAL` wave — one fighter per flank, so each side is single file) from the
  **carrier's flanks** or the **battleship's belly** (`_launchPort`); then hold a **shell
  formation around the hull** (`EscortShip._slotPos` — a full ring over three fore/aft
  depths, not a rear queue). On **free engage** each fighter picks a **different** hostile
  (`_acquire` sorts the in-range enemies and indexes by slot, so they don't dogpile the
  nearest); **`V`** / **Focus** overrides that and converges the whole wing on one target
  (aim-assist lock else nearest ≤3000 u). `G` again **recalls** — they fly back and **dock
  at the launch port** (flank/belly, via `esc.docked`). Auto-recall on atmosphere/death/foot.
  Hangar craft are **expendable** — `onEscortDestroyed` just removes the craft (no
  owned-collection loss). Non-capital hulls (`hangar 0`) emit `fleet:denied`.
  **BUILD 14 mixed wing:** a hull with a **`gunnerHangar`** (the Aethelred: 15 + 5) also
  launches that many **gunner ships** (`GUNNER_SHIP = 'frigate'`) after the light fighters —
  they out-hit fighters (escort bolt = `8 × catalog weapon`, so a frigate gunner does 12 vs
  a fighter's 8). The Aethelred ejects the wing from its **lower-side** bays
  (`launchPort: 'lowerside'`, near the belly spikes). `_launchQueue` entries are
  `{variant, slot, role, roleIndex, roleCount}` so one queue mixes craft types and roles.
  **BUILD 16 roles:** ~1/3 of fighters = **scouts** (wide 1.3–2 km patrol orbits, hunting
  within 2800 u); remaining fighters + all gunners = **guards** (shell ring, defending
  within 1200 u of the flagship / 800 u of themselves). **Lock-till-kill:** every craft
  keeps its target until it dies; fresh picks go to the least-claimed nearest hostile
  (one-per-enemy spread). See the BUILD 16 changelog entry for constants.
- **POIs** (`exploration/POISystem.js` + `POIFactory.js`, `game.poi`): 2 stations, 3
  wrecks, ≤4 satellites, 3 anomalies, caches in outer asteroid fields. Signal ping (6000 u)
  → build (12000) → discovery (300). Anomalies grant **permanent** `+0.12` to an
  engine/shield/weapon upgrade; others drop salvage. Seeded `${UNIVERSE_SEED}:poi`, ids
  `${kind}:${index}` (persistence-stable — changing counts/order breaks `restoreDiscovered`).
- **Landing** (`ship/LandingSystem.js`, `game.landing`): **`L`** below 3200 u → autopilot
  bleeds tangential speed, descends `clamp(alt*0.6, 6, 120)`, levels with terrain,
  damage-free touchdown at `altitude ≤ radius+0.8 && speed<14`. Strong stick cancels.
  **Airless worlds are landable** (no atmosphere check — a playtest fix, don't re-add it).
  `statMult.noLanding` blocks it (only the carrier) with the "FLAGSHIP TOO LARGE TO LAND"
  hint.

---

## 12. UI & audio

- **HUD** (`ui/HUD.js`): DOM over a fixed `#ui-root` (`pointer-events:none`, z-index 10).
  Readouts: hull/shield bars (`transform:scaleX`), speed, altitude, location, credits,
  resources, cargo, **fleet count** (`game.fleet.escorts.length`), hostile contacts
  (enemies within 3500 u), boost, **heat bar (inverted — full = cool)**, banner, alerts
  (missiles → terrain pull-up → hull/shield), warp readout, land hint, damage vignette,
  entry glow. Subscribes to ~20 events. `?debug` adds fps/scale/draws/tris.
- **Radar** (`ui/Radar.js`): ship-oriented minimap on a 236² canvas (shown 118², 2×
  supersample), 20 Hz. Disc range 3200 u, planet rings to 40000. `ENEMY_BLIP` size per
  `enemy.type`; apex drawn as a throbbing red rim-arc at any distance; escorts green,
  ambient allied traffic **blue** (BUILD 15).
- **TargetOverlay** (`ui/TargetOverlay.js`): full-screen canvas — enemy brackets (+ **blue
  friendly brackets**, BUILD 15) +
  `Lv{n} {class}` labels + health pips, off-screen arrows, incoming-missile markers, cyan
  warp-destination marker, mouse reticle. Boss pulse for `destroyer`/`apex`. `MAX_RANGE
  12000`, `APEX_REVEAL 2600`.
- **TouchControls** (`ui/TouchControls.js`): two dynamic virtual sticks + 10 buttons
  (Fire, Boost, Defend=`C`, Nav=`B`, Warp=`J`, Land=`L`, Fleet=`G`, Attack=`V`, Use=`E`,
  Jump). Revealed on first touch; swaps flight↔foot button sets on mode change.
- **Screens** (`ui/Screens.js`): start screen + death/respawn. The start screen is the
  audio-unlock gesture and offers a **mode choice at load-in — Survival or Creative**
  (`.mode-btn` buttons; keyboard **Enter/Space** = Survival, **C** = Creative). The chosen
  button calls `launch(creative)`, which sets **`game.creative`**, unlocks audio, unpauses,
  and emits `game:started`. Contains the **BUILD stamp**. ⚠️ **The build stamp is a
  hand-edited `<div class="build-tag">` string in `Screens.js`** (currently `'BUILD 28 —
  editor fixed: move/place/delete/save all work now'`) — no build-time injection; bump it manually per
  playtest.
- **Shop** (`ui/Shop.js`): pause-the-game modal, hailed with **`T`** (interim — no physical
  station yet). Tabs: **Sell Ore** (per-tier, Sell All), **Upgrades** (engine/weapon/shield,
  `+0.15`/level, cost `40 + 35*level`), **Ships** (renders `PLAYER_SHIPS`; Active/Select/
  Buy), **Crew** (hire/dismiss, 4 rotating recruits), **Repair** (`ceil(missing*0.8)` cr).
  **Creative mode:** two helpers gate the economy — `_afford(cost)` (`game.creative ||
  credits >= cost`) and `_spend(cost)` (a no-op in creative). Every buy path (ship/upgrade/
  crew/repair) routes through them, and the credit readout shows **`∞`** — so creative is
  truly unlimited without touching `player.credits` (keeps the save clean). The HUD credit
  readout mirrors this (`HUD.js`: `game.creative ? '∞' : credits`).
- **Audio**: `Music.js` (generative 3-voice pad + echo melody + combat drone that rises
  when an enemy is chasing/attacking within 2200 u; ducks with atmosphere density) and
  `ShipSounds.js` (2 detuned saws + sine sub + noise wash tracking throttle/speed/boost;
  speed normalized against `240 * envSpeedScale`).

---

## 13. EventBus catalogue

Named events emitted across the game (subscribe/emit sites in parentheses where useful):

**Combat/ships:** `ship:destroyed {ship, byPlayer}` · `combat:hit-confirmed {target, killed}`
· `combat:reward {credits, name}` · `combat:contact {count, label}` · `enemy:killed` ·
`enemy:detected-player` · `enemy:retreating` · `player:hit {damage}` · `player:died` ·
`player:respawn-requested` · `player:respawned` · `missile:incoming {count}` ·
`missile:cleared` · `missile:destroyed` · `ship:changed` (payload = catalog entry) ·
`shop:purchase`.

**Movement/world:** `planet:entered` / `planet:left` · `player:can-disembark` /
`player:cannot-disembark` · `camera:shake` (number) · `player:boost-start` /
`player:boost-end`.

**On-foot/warp/fleet/landing:** `onfoot:entered` / `onfoot:left` / `onfoot:prompt` /
`onfoot:mined` · `warp:target` / `warp:charging` / `warp:engaged` / `warp:aborted` /
`warp:dropped {reason, planet}` · `fleet:launched` / `fleet:recalling` / `fleet:recalled` /
`fleet:focus` / `fleet:free` / `fleet:no-wing` / `fleet:denied` / `fleet:empty` /
`fleet:ship-lost` · `landing:hint` / `landing:engaged` / `landing:disengaged` /
`player:autolanded`.

**Economy/exploration/crew/UI:** `pickup:collected` · `poi:signal` / `poi:discovered` ·
`crew:changed` · `game:started` · `shop:open` / `shop:closed`.

⚠️ Some HUD strings hard-code key names (`'press C'`, `'[J]'`, `'[B]'`) — rebinding a key
means editing those strings too.

---

## 14. Build, deploy & the test harness

- **Stack:** `three ^0.170.0` (only runtime dep), `vite ^6.0.0`. Dev deps:
  `playwright-core` (harness), `fbx2gltf` + `@gltf-transform/cli` + `@gltf-transform/
  extensions` (the model-compression pipeline). Node 22 verified. Package is `private`,
  `type:module`, v1.0.0.
- **Scripts:** `npm install`; `npm run dev` (LAN-exposed via `server.host:true` for phone
  testing); `npm run build` (→ `dist/`); `npm run preview`. No test/lint script.
- **Vite config:** `base: './'` (host from any sub-path), `target es2020`,
  `chunkSizeWarningLimit 1200`.
- **`index.html`:** the only HTML file — `<canvas id="game-canvas">` + `<div id="ui-root">`,
  `viewport-fit=cover`, inline critical CSS only; inline SVG favicon (no binary). Everything
  else is `src/ui/hud.css`.
- **Models are served from `public/`** (static copy, not bundled) via relative URLs — works
  because `base:'./'`. Renaming/moving a GLB breaks at **runtime**, not build time.
- **Netlify** (`netlify.toml`): `command = "npm run build"`, `publish = "dist"`,
  `NODE_VERSION="22"`, `NPM_FLAGS="--include=dev"` (so Vite, a devDependency, always
  installs). Connect the repo in the browser → Deploy; the default branch is deploy-ready.
  Full click-by-click in **`DEPLOY.md`**. Alternative: drag
  `builds/starfall-frontier-build28.zip` into Netlify Drop.
- **`builds/starfall-frontier-build28.zip`** (~10 MB): a committed ready-to-serve `dist`
  (index.html + JS/CSS + the 12 GLBs). Convention: one zip per published build, old one
  deleted. **Don't gitignore `builds/` or `public/models-glb/`.**
- **Local dev** (`LOCAL_DEV.md`, `run.command`, `.nvmrc`): `npm start` (= `vite --open`)
  runs the game on a Mac with hot-reload and a LAN URL for iPhone testing — no deploy.
  `run.command` is a double-click launcher (best via `git clone`; a Download-ZIP copy
  drops its executable bit). **On a locked-down machine where nothing can be installed,**
  skip local dev — deploy once to Netlify (browser-only) and open the resulting URL in any
  browser (DuckDuckGo included; the game issues no third-party requests).
- **Harness** (`tools/screenshot.mjs`): `node tools/screenshot.mjs <url> <out.png> <waitMs>
  '<actionsJson>'`. Actions: `tap` (clicks fixed 450,250 — assumes 900×500 `VIEWPORT`),
  `key {code, ms}`, `wait {ms}`, `eval {js}`, `evalFile {path}` (undocumented in the
  header), `shot {path}`. Env: `CHROMIUM_PATH` (default `/opt/pw-browsers/chromium`),
  `VIEWPORT` (`WxH`). SwiftShader software GL — perf is not representative. `window.__game`
  is the live `Game`.
- **Git:** branch `claude/focused-meitner-73h1gk`, HEAD `af3a3d9`, clean. Repo owner
  `climberkeenan-tech`. The last HANDOFF update was `e99aabf`; since then 11 commits landed
  the hero-model era (4 Meshy hulls, enemy remap, apex hunter, reinforcements, ~70% price
  cut, Netlify config, build stamp, and the 86 MB→3.7 MB meshopt-GLB compression).

---

## 15. Known bugs, stale comments & debt
_Only issues substantiated by the code._
- **Stale FBX/count comments:** `ShipFactory.js:210-216` (`/models/*.fbx`),
  `ModelShips.js:134` ("raw FBX scene"), `main.js:172` ("86MB of FBX") — all now 4 GLBs.
  `EncounterDirector` header ("cap of 6", "1.6–2.4 km") vs constants (10, 1000–1700).
  `CrewManager` cost JSDoc ("20→500" vs formula max 300). Enemy-type JSDoc annotations
  ("scout|fighter|heavy" — 8 types exist).
- **README is partially stale:** "bundle ships no binary assets" is no longer true (4 GLBs);
  the desktop key table omits `V` (fleet focus) and `T` (shop).
- **No committed FBX→GLB conversion script** — the pipeline was ad hoc; raw FBX sources
  were deleted (recoverable only from `builds/…build8.zip` in git history).
- **Anchor derivation duplicated** with divergent hardpoint constants (`0.34` vs `0.3`).
- **Shop is hailable from anywhere** (`T`) — interim until a physical callable carrier.
- **No audio mute/volume/pause/settings UI** — `AudioEngine.setMuted()` exists, unused.
- **No tests, no CI** — verification is manual via the screenshot harness only.
- **Real-device iOS/Android testing has not been done** — only headless Chromium.
- **Single-cell `sphereHit`** degrades asteroid collision for very large ship radii
  (notably the Aethelred, radius ≈ 115).
- **Chase-cam framing for the Aethelred** is functional but not cinematic — the ship is so
  large (radius ≈ 115) that the auto-scaled leash pulls the camera far back, so it can read
  small next to a planet. A capital-specific camera tune is a polish TODO.

---

## 16. Design decisions to respect
- **Floating origin** rebases at 8192 u — any system storing a world position **must**
  subscribe to `game.origin.onShift(delta)` and subtract it. #1 source of subtle bugs.
- **One terrain sampler per planet** feeds mesher + collision + AI + scatter — never add a
  second height source, and never rotate terrain geometry (day/night is a sun-sweep).
- **Everything is procedural except the 4 hero ship GLBs** — no other binary assets; keep
  the soundscape, FX textures, planets, and enemy fallbacks procedural.
- **`logarithmicDepthBuffer` is ON** — every custom `ShaderMaterial` must include the four
  `logdepthbuf` chunks.
- **Ship convention:** forward `-Z`, up `+Y`. Input axes map to angular rates in `PlayerShip`.
- **Frame-rate independence:** `dt` clamped to 0.05 s; use `damp()`, not raw lerps.
- **Speed is altitude-scaled** (`envSpeedScale`) — the mechanism behind seamless planetfall.
  Don't replace with a hard cap.
- **Encounters are territory-based and capped** by design (exploration-first).
- **Determinism:** all procedural content derives from `UNIVERSE_SEED`; one `Rng` per domain.
- **`fromPlayer:true`** on gunner/escort bolts is load-bearing for kill credit — don't flip it.

---

## 17. ToDo (prioritized)
1. **Dedicated hulls for the gunner-ship line + `sovereign`.** SF-50/SF-70 currently borrow
   the `gunship` hull (scaled) and `sovereign` still flies the procedural fighter recipe —
   all three want their own authored models (the user is designing 2 more). Follow
   [§2](#2-adding-a-new-spaceship-the-exact-process). Also: a **capital-specific camera tune**
   so the huge Aethelred frames cinematically.
2. **Commit a `tools/` FBX→GLB conversion script** so the model pipeline is reproducible
   (dev deps are already installed).
3. **Refactor the duplicated anchor derivation** (`buildModelRig` vs `createEnemyShip`) into
   a shared helper, and optionally add authored anchor metadata to `MODELS` so a new hull's
   guns/engines don't rely on bounds guesses.
4. **Callable outpost carrier + first-person interior** (reuse the `Shop` modal on dock;
   reuse the on-foot controller) — the biggest remaining vision piece.
5. **Slow planet rotation is done; polish per-planet lighting for distant worlds.**
6. **Settings/pause UI** — wire `AudioEngine.setMuted()` + volume.
7. **Automated smoke test + CI** — promote the harness into a GitHub Actions build.
8. **Update README + the stale comments** listed in [§15](#15-known-bugs-stale-comments--debt).

---

## 18. Instructions for the next developer
1. **Start here:** `npm install && npm run dev`, open the printed URL, tap to launch, fly.
   Then read `src/main.js` (composition), `src/core/Game.js` (services), and
   `src/world/Universe.js` (how planets couple to gameplay) — those three give you the whole
   mental model. For ships, read [§1](#1-the-ship-system-read-this-first) then
   `src/ship/ShipFactory.js` + `src/ship/ModelShips.js`.
2. **Before changing anything positioned in the world,** understand the floating-origin
   contract — forgetting `onShift` is the #1 way to introduce teleport/jitter bugs.
3. **To add a ship, follow [§2](#2-adding-a-new-spaceship-the-exact-process) exactly** — two
   files + one GLB. Verify orientation with a four-angle turntable via the harness before
   trusting the nose/scale.
4. **Verify with the harness, not just by reading code:**
   `node tools/screenshot.mjs http://localhost:5173 out.png 4000 '[{"type":"tap"},{"type":"key","code":"KeyW","ms":2000}]'`,
   then look at the PNG. Check the console for zero errors.
5. **Keep the constraints** in [§16](#16-design-decisions-to-respect): floating origin, one
   terrain sampler, `logdepthbuf` chunks, determinism, mobile budget (pool, instance, avoid
   per-frame allocation), and the ~1 MB-per-ship / ~4.5 MB whole-game download budget.
6. **Commit discipline:** work on the existing feature branch, commit in focused units,
   re-run the harness before pushing, and bump the build stamp (`src/ui/Screens.js:37`) +
   `builds/…zip` for playtest builds. There are no tests to lean on.
