# Gridlash Engineering Rules (Quality & Performance)

These rules are **mandatory** for all future development in this repository. They lock in the optimizations that eliminated 10–30 ms frame spikes, 60 → 45–48 FPS drops, shader stalls, overdraw bottlenecks, and cross-platform issues across desktop and mobile.

---

## 1. Non-Negotiable Targets
- **Frame rate & pacing**: Locked **55–60 FPS** on mobile and desktop with **sub-10 ms** JS+render frame budget. Never trade steady frame pacing for extra effects.
- **Default quality preset**: `low` (**Performance**) stays the default across all platforms (`DEFAULT_SAVE.settings.quality === 'low'`).
- **Pre-push gate**: Never ship changes without passing `npm run check:perf`, `npm test`, `VITE_ROOM_TRANSPORT=peer npm run build`, and browser verification (`combat.mjs`, `touch.mjs`, `menu.mjs`).

## 2. Hard Quality Preset Caps (`src/config.js`)
| Preset | `dprCap` | `maxPixels` | `shadowSize` | `maxPointLights` | `PostFX` passes | `weaponPhysical` | `atmosphere` |
| --- | ---: | ---: | ---: | ---: | ---: | --- | --- |
| `ultralow` | `<= 1.05` | `<= 720,000` | `0` | `0` | `0` (`off`) | `false` | `false` |
| `low` (Default) | `<= 1.35` | `<= 1,250,000` | `0` | `0` | `0` (`off`) | `false` | `false` |
| `medium` | `<= 1.50` | `<= 1,650,000` | `<= 512` | `<= 1` | `2` (`lite`) | `false` | `true` |
| `high` | `<= 1.75` | `<= 2,300,000` | `<= 1024` | `<= 2` | `4` (`high`) | `false` | `true` |

- Monotonic scaling must always hold: `ultralow < low < medium < high`.
- Never re-enable `weaponPhysical: true` or `shadowSize: 2048` by default.

## 3. Zero Per-Frame Procedural Generation & Mandatory Preloading
- **Cache all procedural assets** persistently with `userData.shared = true`:
  - Map PBR textures (`surfaceCache`, LRU 4), brushed alloy maps (`alloyCache`), contact shadows, station/beacon canvases (`stationTexCache`), sky domes (`skyTexCache`, LRU 4), sun corona (`sharedCoronaTex`), VFX atlas (`vfxAtlas`), and minimap radar bases (`radarBaseCache`).
  - Always guard `disposeMap()` and sky teardown with `!t.userData?.shared` so revisiting maps never renders black textures.
  - Never rebuild map geometry for anisotropy-only changes — update existing textures in place.
  - Reuse LRU `bakedMaps` (cap 2) in `ArenaView.level()`.
- **Preload behind `#loading-screen` (`preloadAndStart()` in `src/game.js`)**:
  - Run in `requestAnimationFrame`-yielded slices before frame 1: arena geometry + static baking, spatial physics grid + cached `Navigation` + radar canvas, all 8 FP weapons + 7 3P remote weapons, 6-bot pool, combat audio bank (`prewarmBatch`), and WebGL shader compilation + warm upload/shadow pass.
  - Buffer incoming multiplayer `snapshot` events while `this._loadingRoom` is set so online matches sync cleanly on start.
  - Unlock Web Audio (`sound.start()`) **synchronously** inside the user gesture before any `await`.

## 4. VFX & Transparent Overdraw Rules (`src/effects.js`)
- All world particles must remain in the **single 1-draw-call pooled `Effects` layer** backed by the pre-baked **512×256 (4×2) procedural `uAtlas` `DataTexture`**.
- **FORBIDDEN** in the VFX fragment shader: `exp()`, `sin()`, `cos()`, `atan()`, `length()`, or multi-branch procedural shape math.
- **REQUIRED** in the VFX fragment shader: single `texture2D(uAtlas, vAtlasUv)` lookup and immediate alpha early-out **`if (a < 0.012) discard;`** to prevent transparent corner blending.
- **Hard overdraw & budget caps**:
  - Near-camera billboard clamps: `smoke <= 0.145 * dist`, `glow <= 0.26 * dist`, `ring <= 0.40 * dist`.
  - Concurrent smoke caps: `tier 0: 3`, `tier 1: 6`, `tier 2: 10`, `tier 3: 14`.
  - Keep idle `draw()` early-out (`live.length === 0`), O(1) `smokeCount`, depth + FOV-cone culling, precomputed RGB floats at `spawn()`, lazy static decal tangent basis, and zero per-particle heap allocations (`new Vector3()` is forbidden in `spawn`/`draw`/`surfaceNormal`).

## 5. Lighting, Shadows, Shaders & PostFX Rules
- **Static baking (`src/render.js`)**: Merge static map meshes (`batchMap`) and freeze static leaves, static lights, sky dome, and sun corona via `freezeStaticGroup()` (`matrixAutoUpdate = false`). **NEVER** set `matrixWorldAutoUpdate = false` on parent containers (`world`, `map.group`) that hold moving actors, drones, hoists, or stations.
- **Shadow maps**: 4-texel camera-snapped frustum, paced at **20 Hz** (High) / **15 Hz** (Balanced), `botCoreShadowsOnly: true`. Force immediate redraw only on map load or `> 4 m` jump.
- **PostFX (`src/postfx.js`)**:
  - `levels = isLite ? 1 : 2` (`maxBloomW <= 320` lite / `<= 448` high) → **2 passes** Balanced, **4 passes** High.
  - Resting `chroma: 0` in all `GRADES` (chromatic aberration only triggers dynamically on `uShotPulse` / `uLowPulse`).
  - No per-pixel `pow()` or `atan()` in `linearToSRGB`, shadow lift, or speed lines; keep `uLowPulse` computed once per frame on CPU.
  - Keep proactive DRS reacting before FPS dips below 55 (`frameAvgMs > targetMs * 0.92` or spike `> targetMs * 1.45`, cooldown `0.35 s`, slow recovery `1.2 s`).
- **Bots & Ambient (`src/batching.js`, `src/render.js`, `src/maps.js`, `src/beacons.js`)**:
  - Keep bots collapsed to **2 `SkinnedMesh`es** with `frustumCulled = true` and fixed bounding spheres; `LOD1` must be `< 72%` of `LOD0`.
  - On High, switch bots to `armor-lite` beyond **9 m** (`7 / 9 m` hysteresis).
  - Stagger analytical 2-bone IK to **30 Hz** for far (`>= 18 m`) or behind-camera bots (always step immediately on spawn/death).
  - Cache enemy laser `wallDistance()` raycasts (~20 Hz / 50 ms), make `held.updateMatrixWorld(true)` conditional, and throttle drones, pulse lights, and station/launch-pad bobbing to **30 Hz**.
  - Keep `buildAtmosphere()` free of `exp()` (use algebraic `(1 - r²)²` falloff).
- **Brightness baseline**: Keep **High** and **Ultra Low** bright, crisp, and legible — never crush dark steel, gun receivers, or bot silhouettes into murky shadows.

## 6. Physics, AI, Audio & Zero-GC Hot-Loop Rules
- **Spatial physics (`src/physics.js`)**: Always use `prewarmPhysics()`, the 2 m padded spatial grid for `move`/`floorAt`/`ceilingAt`/`supportingRamp`/`stepGrenade`, the 4 m CSR 2D DDA grid for `wallDistance()`, and `getCachedNavigation()` across rematches.
- **Simulation & GC (`src/game.js`, `src/botMovement.js`)**:
  - Cap catch-up substeps to `dt > 0.034 ? 2 : 1` so one hiccup never triggers a multi-tick spiral.
  - Stagger heavy multi-candidate bot `plan()` replanning to at most **1 bot per tick** (guard `game._planTick != null` for isolated unit tests).
  - Reuse module-level scratch vectors (`_fRand`, `_fNeg`, `_fBlast`, `_fTarget`, `_bDir`, etc.) — avoid `new Vector3()` / `.clone()` in per-frame or per-shot paths.
- **Audio (`src/audio.js`)**:
  - Use `StereoPannerNode` only — **NO** `HRTF` `PannerNode`.
  - Skip `ConvolverNode` reverb send completely on `low` and `ultralow` and on rapid SFX (`impact/`, `casing/`, `step/`).
  - Throttle `listen()` spatial updates to 30 Hz and enforce active voice caps.

## 7. HUD, CSS & Mobile UI Rules
- **Zero live compositor blur/shadows over gameplay**:
  - `#hud`, `#hud *` must keep `backdrop-filter: none !important`.
  - **NO** live `filter: drop-shadow(...)` on `#crosshair`, `#damage-angle`, `#kill-notice`, or `#death-screen`.
  - **NO** giant blurred `box-shadow: inset 0 0 140px ...` on `#damage-flash` (use a zero-blur radial gradient).
  - **NO** per-frame 3D CSS `perspective(900px) rotateY(...)` transforms in `src/hud.js`.
- **DOM thrashing & layout isolation**:
  - Cache HUD text/style/class values before writing; keep `contain: layout style paint` on HUD panels; throttle minimap `radar()` to `>= 0.15 s` (desktop) / `>= 0.22 s` (mobile).
  - Avoid bare `<header>` / `<footer>` tags inside overlays/loading screens so home menu layout styles in `src/style.css` cannot bleed in.
  - Every UI screen must fit cleanly with zero overflow and `env(safe-area-inset-*)` padding at **`1280×720`**, **`844×390`**, and **`390×844`**.

## 8. Networking & Repository Hygiene
- Preserve cross-platform multiplayer connectivity across Mac, Windows, iOS, and Android (`patchPeerConnection()` early-candidate drain, Phase 2 Native WebRTC over WSS, HiveMQ relay fallback).
- Keep local-only planning files (`GRIDLASH_ROADMAP.md`, `GRIDLASH_ROADMAP.png`) excluded in `.git/info/exclude` — never commit or push them.
- Never modify `~/.config/gh`; use `GH_CONFIG_DIR="$HOME/.config/gh-alt"` for `gh` commands targeting `AasimAmer/gridlash`.
- Always leave zero stray local Vite/Node background servers running.

See [docs/QUALITY_AND_PERF_TEMPLATE.md](docs/QUALITY_AND_PERF_TEMPLATE.md) for the reusable checklist, scorecard, verification protocol, and PR/change report template.
