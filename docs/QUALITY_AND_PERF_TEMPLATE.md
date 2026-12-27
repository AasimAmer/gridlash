# Gridlash Quality & Performance Template

Use this template for **every feature, map, weapon, VFX, UI, or optimization change** to keep Gridlash locked at **55–60 FPS** with **sub-10 ms** JS+render frame times across desktop and mobile.

---

## 1. Quality & Performance Budget Scorecard

Every change must stay at or below these hard limits (automatically checked by `npm run check:perf` and `.github/workflows/deploy.yml`):

| Area | Hard Limit / Invariant | Verified By |
| --- | --- | --- |
| **Default preset** | `low` (`Performance`) | `tests/quality.test.js`, `tests/perfBudget.test.js` |
| **Canvas pixels** | `ul <= 720K`, `lo <= 1.25M`, `md <= 1.65M`, `hi <= 2.3M` | `tests/perfBudget.test.js` |
| **DPR caps** | `ul <= 1.05`, `lo <= 1.35`, `md <= 1.50`, `hi <= 1.75` | `tests/perfBudget.test.js` |
| **Shadows** | `ul/lo = 0`, `md <= 512` (15 Hz), `hi <= 1024` (20 Hz), 4-texel snap | `tests/perfBudget.test.js` |
| **Point lights** | `ul = 0`, `lo = 0`, `md <= 1`, `hi <= 2` | `tests/perfBudget.test.js` |
| **PostFX passes** | `ul/lo = 0`, `md = 2` (`maxBloomW <= 320`), `hi = 4` (`maxBloomW <= 448`), resting `chroma = 0` | `tests/perfBudget.test.js` |
| **VFX layer** | 1 draw call, 512×256 `uAtlas`, zero `exp/sin/cos/atan/length` in frag shader, early `discard` | `tests/perfBudget.test.js`, `tests/effects.test.js` |
| **VFX overdraw** | `smoke <= 0.145 * dist`, `glow <= 0.26 * dist`, `ring <= 0.40 * dist`, smoke caps `3/6/10/14` | `tests/perfBudget.test.js` |
| **Characters / 3P weapons** | 2 `SkinnedMesh`es (`frustumCulled = true`), `LOD1 < 72%` of `LOD0`, 3P gun `<= 4` meshes / `< 500` tris | `tests/quality.test.js` |
| **Static world & physics** | `bakedMaps` LRU, `freezeStaticGroup`, `userData.shared`, spatial DDA parity `< 1e-7`, cached `Navigation` | `tests/perfBudget.test.js`, `tests/quality.test.js` |
| **Audio** | `StereoPannerNode` only (no `HRTF`), no reverb on `low`/`ultralow` or rapid SFX | `tests/perfBudget.test.js` |
| **HUD / CSS** | Zero `backdrop-filter`, zero live `drop-shadow`, zero `#damage-flash` `box-shadow`, zero 3D HUD tilt loop | `tests/perfBudget.test.js` |
| **Responsive UI** | Zero overflow at `1280×720`, `844×390`, `390×844` with `env(safe-area-inset-*)` | Playwright visual audit |
| **Console / runtime errors** | `0` console errors, `0` page errors, `0` WebGL shader errors | Browser tests |

---

## 2. Pre-Merge Engineering Checklist

Check every applicable section before committing or pushing:

### Assets, Textures & Preloading
- [ ] New procedural textures, canvases, or sky assets are cached and marked `userData.shared = true`.
- [ ] Teardown paths guard `dispose()` with `!tex.userData?.shared`.
- [ ] Heavy assets (meshes, rigs, audio buffers, nav/physics grids, shaders) are preloaded inside `Game.preloadAndStart()` behind `#loading-screen` — never on the first combat frame.
- [ ] Returning to a previously visited map does **not** render black/missing textures.

### Rendering, Lighting, Shaders & PostFX
- [ ] Static geometry is batched (`batchMap`) and frozen (`freezeStaticGroup`), without setting `matrixWorldAutoUpdate = false` on dynamic parent containers.
- [ ] No new `PointLight`, `MeshPhysicalMaterial`, or full-screen render pass added to `low` or `ultralow`.
- [ ] No per-pixel `pow()`, `exp()`, `atan()`, or unnecessary extra texture fetches added to hot fragment shaders (`effects`, `postfx`, `batching`, `atmosphere`).
- [ ] High and Ultra Low remain bright and legible (dark steel and enemy silhouettes clearly readable).

### VFX & Particles
- [ ] New particle shapes are added to the baked `uAtlas` (or reuse an existing tile) — never reintroduce per-pixel branching trig/exp math.
- [ ] New bursts respect tier budgets, near-camera angular clamps, FOV-cone culling, and zero per-particle heap allocations.

### Physics, AI, Simulation & Audio
- [ ] Physics queries use the pre-baked spatial grid (`prewarmPhysics` / `wallDistance` DDA).
- [ ] Hot loops reuse module-level scratch vectors (`Vector3`) instead of calling `new Vector3()` or `.clone()`.
- [ ] Per-bot heavy work is staggered across ticks or throttled to 20–30 Hz when distant/off-screen.
- [ ] Audio uses `StereoPannerNode` (never `HRTF`) and respects `low`/`ultralow` no-reverb rules.

### HUD, CSS & Mobile Touch
- [ ] No `backdrop-filter`, live `filter: drop-shadow`, giant blurred `box-shadow`, or per-frame 3D CSS transforms over WebGL.
- [ ] Dynamic DOM updates are diff-cached before writing (`put`, `setStyle`, `setCls`).
- [ ] Overlay markup avoids bare `<header>`/`<footer>` tags that collide with `src/style.css`.
- [ ] Verified clean layout at `1280×720`, `844×390`, and `390×844`.

### Networking & Repo Hygiene
- [ ] Multiplayer changes preserve Mac, Windows, iOS, and Android P2P + WSS relay connectivity.
- [ ] `GRIDLASH_ROADMAP.md` and `GRIDLASH_ROADMAP.png` remain excluded in `.git/info/exclude`.
- [ ] Zero stray local Vite/Node background servers left running.

---

## 3. Standard Verification Protocol

Run these commands before pushing any change:

```bash
# 1. Automated performance & quality guardrail checks + full unit tests + production build
npm run check:perf && npm test && VITE_ROOM_TRANSPORT=peer npm run build

# 2. Browser smoke suites (single temporary Vite server with automatic cleanup)
npx vite --port 5173 --strictPort >/tmp/vite-verify.log 2>&1 &
VPID=$!
trap 'kill $VPID 2>/dev/null || true; wait $VPID 2>/dev/null || true' EXIT
for i in $(seq 1 40); do curl -sSf http://localhost:5173/ >/dev/null 2>&1 && break; sleep 0.25; done
node tests/combat.mjs
GAME_URL=http://localhost:5173 node tests/touch.mjs
GAME_URL=http://localhost:5173 node tests/menu.mjs

# 3. Confirm zero stray servers
pgrep -fl "vite|server/index" || echo "Clean: no stray servers"
```

---

## 4. Feature / Optimization Change Report Template

Copy and fill out this summary for major PRs or optimization passes:

```markdown
### Summary
- What changed and why:
- Presets / platforms affected:

### Guardrail Scorecard Check
- [ ] `npm run check:perf` passed
- [ ] `npm test` passed (`X/X`)
- [ ] `VITE_ROOM_TRANSPORT=peer npm run build` succeeded
- [ ] `combat.mjs`, `touch.mjs`, `menu.mjs` passed (`0` console/page errors)
- [ ] Screenshots visually audited (desktop `1280×720`, mobile `844×390` & `390×844`, High & Performance)

### Before vs After Metrics (Same Device / Preset)
| Preset | Metric | Before | After | Delta |
| --- | --- | ---: | ---: | ---: |
| High | JS+Render avg / p99 ms | — | — | — |
| High | Draw calls / quads / PostFX passes | — | — | — |
| Performance | JS+Render avg / p99 ms | — | — | — |
| Performance | Draw calls / quads | — | — | — |

### Known Trade-offs / Follow-ups
- None / list explicitly.
```
