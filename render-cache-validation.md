# Renderer caching — profiling and validation

November 21, 2026. Before revision: 58d2419. Candidate: renderer color/support caches on codex/aimed-projectiles.

## Why this work comes first

A 1,000-soldier browser CPU profile attributed about 68% of sampled time to the renderer update and its children, compared with about 21% for simulation step and its children. Rewriting instance colors accounted for about 13% including conversion calls; terrain height sampling accounted for about 6%.

The separate simulation-only profile showed crowd movement and steering as a larger target than the projectile-advance function. Those profiles identify opportunities; their sample shares are not a phone performance claim or an additive accounting of all work.

## Changes

- Cache body, weapon, and visor palette keys by display index. Upload only changed color ranges. This remains correct when a soldier dies, display instances compact, weapon selection changes, or a slot is reused.
- Cache terrain support height and shadow tilt per soldier at its interpolated position. Moving positions refresh normally. A terrain identity/rebuild revision invalidates the samples.
- Keep interpolation, animations, shadows, all soldiers, projectiles, collision, damage, and the 60 Hz simulation. There is no visual LOD reduction or physics frequency reduction in this change.

Repeated rendering of the same stationary 1,000-soldier scene now performs zero redundant body/gun/visor color writes, zero support-height queries, and no repeated color-buffer version increments.

## Matched desktop comparison

Three paired captures, alternating before/after order, with 500 soldiers per side kept alive. Both versions use the same fixed seeds, flat map, Low quality, 1440 × 1000 viewport, pixel ratio 1, and disabled adaptive resolution. Each browser capture warms up and measures ten seconds. FPS is uncapped to expose headroom; it is not a normal display refresh-rate claim.

| Metric | Before median | After median | Change |
| --- | ---: | ---: | ---: |
| Render submission CPU | 2.42 ms/frame | 1.82 ms/frame | -25.1% |
| Uncapped FPS | 292.29 | 379.35 | +29.8% |
| Frame p95 | 6.50 ms | 5.80 ms | -10.8% |

All three paired captures showed reduced render time and higher uncapped FPS. The desktop slowed during the third pair, so global before/after ranges overlap. Under the repository's non-overlap rule, the numerical FPS improvement remains provisional. The work-count reduction is directly verified, but these medians are not an accepted cross-device percentage or physical-phone 60 FPS result. Absolute FPS from these captures must not be compared with the earlier shooting measurements taken under different desktop conditions.

- Pair 1: render 2.418 → 1.757 ms/frame; uncapped FPS 295.5 → 392.5.
- Pair 2: render 2.424 → 1.816 ms/frame; uncapped FPS 292.3 → 379.4.
- Pair 3: render 4.163 → 2.777 ms/frame; uncapped FPS 150.1 → 222.9.

Both revisions retained approximately 60 simulation ticks per second and dropped no simulation time during these captures.

## Verification

- npm test: 256 passed, zero failed.
- npm run build: TypeScript and Vite passed.
- node scripts/render-cache-smoke.mjs: stationary reuse, faction colors after death/compaction, weapon color changes, map changes and sampled shadow support all passed.
- GPU pixel checks: hit brightness 17.87 → 244 → 17.87 after recovery; both faction laser colors visible.
- node scripts/projectile-smoke.mjs: desktop/phone projectile visuals, visible miss overrun, and the 1,000-soldier workload passed.
- The broad legacy browser-smoke script remains blocked by pre-existing UI issues (an obsolete title expectation, then a Zoom control overlapped by the upgrade rail). Focused GPU/rendering checks cover this change without altering that UI.
- Shadow-height error remained below 0.000001 u on terraces, blades, and craters.

## Next targets

1. Profile and reduce candidate work in crowded movement and avoidance; safeMove is a major simulation hotspot.
2. Consider writing instance transforms directly or moving cosmetic pose work onto the GPU, if the post-cache renderer still dominates.
3. Validate phone frame pacing and thermal behavior before choosing further visual quality reductions or a worker-based simulation design.

## Reproduction and artifacts

With the local game preview on port 5193:

    node --experimental-strip-types --no-warnings scripts/profile-battle.mjs
    node scripts/render-cache-smoke.mjs
    node scripts/projectile-smoke.mjs
    node scripts/benchmark-render-cache.mjs

BATTLE_URL and BATTLE_CHROMIUM override the preview/browser for the focused checks. COMPARE_RUNS, BATTLE_COUNT (per side), and BATTLE_QUERY customize the paired benchmark; its default is the 1,000-soldier flat map. The benchmark exports an immutable baseline into ignored artifacts and shares local dependencies/public assets through junctions, without changing a live checkout.

[Comparison and individual runs](artifacts/render-cache-benchmark/comparison.json) · [CPU profile summary](artifacts/battle-profile-summary.json) · [GPU/cache report](artifacts/render-cache-browser.json)
