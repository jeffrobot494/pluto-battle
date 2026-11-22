# Cover and large-battle optimizations

The final build reduced CPU render submission time by **9.7%** in the matched 1,000-soldier desktop workload, with separated before/after ranges. Median uncapped FPS increased **13.3%**, but its ranges overlap, so that FPS gain remains provisional. The build skips unnecessary cover collision work and reduces per-soldier rendering work. Physical projectile simulation, cover geometry, AI decisions and visual quality are preserved. The movement-neighborhood cache was removed because collecting its candidates did not consistently repay its cost; movement retains its original early exit on the first blocker.

## Changes

- Cover queries reject exactly empty spatial regions using a summed-area table. Rays wholly above or below all solid cover also return immediately. Destroyed, non-solid rubble is excluded from the collision index. Prefab extents are computed once per kind.
- Terrain traversal sweeps cover once for the whole proposed movement, then checks ground support without repeating cover queries at each sample.
- Avoidance rejects neighbors outside the force radius on either axis before computing their Euclidean distance.
- Ground/shadow rendering precomputes regions proven to have exactly equal terrain heights throughout all five sample positions. Moving soldiers in those regions reuse the exact height and zero slope. Sloped regions retain the original sampling, and terrain changes invalidate the cache.
- A dedicated soldier-pose scratch object omits unused quaternion-to-Euler conversions. Full Euler writes for shadows still update its quaternion. Meshes, poses, animation and instance counts are unchanged.

All soldiers share the terrain and cover indexes. The existing terrain index proves whole regions gentle and rock-free; the new cover index proves whole regions free of solid props. These indexes rebuild when their geometry changes, rather than every tick. Local soldier queries still check exact bodies, and traversal near obstacles retains its detailed tests.

## Correctness checks

The complete final suite passed all **275 tests**, including the fine-grid regression case. The production TypeScript/Vite build passed. Browser checks passed for the cover kit and editor, ground/shadow rendering on multiple terrain types, and real projectile effects; the projectile browser check also passed after removing the movement cache.

An independent deterministic comparison runs six scenarios for 1,200 ticks each: rifles with cover, shotguns, rockets and repeated blasts with airborne soldiers, trucks, opposing controlled movement, and flat ground without cover. It compares SHA-256 hashes of soldier/projectile/rocket/vehicle state and cover health/state every 30 ticks. All **240 state checks matched exactly** against baseline `99c96cd`. This is regression evidence for these scenarios, not proof for every possible input.

Focused tests also check moves after neighbors change position inside one cell, longer blocked fallback moves, cover add/destruction/reset/removal, exact render matrices, and ground/shadow sampling across plateau, triangle and fine-grid boundaries.

## Measurements

The final comparison uses baseline `99c96cd` and optimized build `4376a19`. Medians from three alternating pairs, with 500 soldiers per side:

| Metric | Before | Optimized | Change |
| --- | ---: | ---: | ---: |
| Uncapped FPS | 191.28 | 216.67 | +13.3%, overlapping ranges |
| Frame p95 | 11.40 ms | 10.50 ms | −7.9%, overlapping ranges |
| CPU render submission per frame | 2.93 ms | 2.65 ms | **−9.7%, separated ranges** |
| Simulation time per tick | 6.11 ms | 6.03 ms | −1.3%, overlapping ranges |
| Simulation rate | 60.09 Hz | 60.00 Hz | Approximately 60 Hz in both |
| Dropped simulation time | 0 s | 0 s | None in any capture |

CPU render ranges were **2.74–2.96 ms before** and **2.51–2.70 ms optimized**. Every pair reduced render CPU time. FPS ranged from 181.67–203.16 before and 199.90–222.17 optimized. Two pairs improved average FPS; one declined slightly. Under the repository's separated-range criterion, the evidence supports reduced render CPU cost but does not establish a stable 13.3% FPS improvement. Simulation ranges overlap too, so no reliable simulation-time gain is claimed.

| Pair, alternating order | Before FPS | Optimized FPS | Before p95 | Optimized p95 |
| --- | ---: | ---: | ---: | ---: |
| 1: before → optimized | 181.67 | 222.17 | 12.0 ms | 10.5 ms |
| 2: optimized → before | 191.28 | 216.67 | 11.4 ms | 10.2 ms |
| 3: before → optimized | 203.16 | 199.90 | 10.9 ms | 11.3 ms |

All captures retained exactly 1,000 soldiers, contained 20 cover props and used 16 draw calls. No cover was destroyed during measurement. Absolute FPS differs from the earlier report; only matched before/after runs within a batch support its conclusions.

A separate fixed-work Node comparison used three alternating pairs of isolated workers, 1,000 soldiers, the same canyon and seeds, 240 warmup ticks and 600 measured ticks. Median simulation time changed from **5.36 to 5.16 ms/tick (−3.7%)**, with overlapping ranges of 4.90–6.02 versus 4.21–5.46 ms. Both sides retained all soldiers and fired exactly 843 shots. This CPU-only observation does not establish a stable speedup or a frame-rate gain.

The browser method follows [the original cover frame-rate report](cover-frame-rate.md): immutable source snapshots, isolated Chromium/Vite workers, NVIDIA RTX 3050 6 GB Laptop GPU through ANGLE/D3D11, 1440 × 1000 pixels, Low quality, adaptive resolution disabled, matched ground/rock hashes, camera, equipment, seeds and army size. Each capture warms for 240 ticks plus two running seconds, then samples approximately ten seconds with all soldiers kept alive. Three alternating before/after pairs measure the final uncapped 1,000-soldier build. No profiler runs during these captures.

Simulation time is measured per actual tick. Render time measures CPU submission, not GPU completion. Machine load and thermal behavior were not controlled. These results do not establish 60 FPS on a phone; default frame pacing, destruction bursts and 10,000-soldier acceptance remain unproven for this final build. The earlier candidate's broader captures showed no confirmed improvement under default pacing or at 10,000 soldiers and are not attributed to the final build.

## Reproduce

```powershell
$env:COVER_BASE='99c96cd'
$env:COVER_HEAD='4376a19'
$env:BENCH_SCENES='canyon-1000'
$env:COVER_REPORT_NAME='comparison-optimization-simple.json'
node scripts/benchmark-cover.mjs
node scripts/benchmark-cover-cpu.mjs artifacts/cover-frame-benchmark/source-99c96cd04330 .
node --experimental-strip-types --no-warnings scripts/verify-cover-optimization.mjs artifacts/cover-frame-benchmark/source-99c96cd04330
```

Raw frame captures, CPU profiles, browser screenshots and the equivalence report are under ignored `artifacts/`. The benchmark accepts `COMPARE_RUNS`; optional diagnostic CPU sampling is enabled by creating `artifacts/cover-frame-benchmark/.profile` and occurs after the FPS window. Remove that file for ordinary comparisons. A `.stop` file in the same directory stops the next worker before launching its browser.
