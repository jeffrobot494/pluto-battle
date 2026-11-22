# Cover: measured frame-rate impact

This report records the original cover regression. See [the subsequent optimization comparison](cover-optimization-validation.md) for the collision, movement and rendering changes and their measurements.

The cover feature causes a measurable regression in the matched 1,000-soldier desktop workload. Under default browser frame pacing, median FPS fell **6.1%**, from **54.6 to 51.3**. More noticeably, p95 frame time nearly doubled, from **18.4 to 35.6 ms**. All three pairs had lower average FPS with cover, and the before/after FPS and p95 ranges did not overlap.

This compares `854b940` (immediately before cover) with `4230626` (the implemented cover kits). Both already include the projectile, renderer-cache, army-capacity and larger-level changes. It measures cover as a whole, including changed movement and firing opportunities, rather than isolating one collision function.

## Main result: 500 soldiers per side

| Metric | Before median | With cover median | Change |
| --- | ---: | ---: | ---: |
| Default-paced FPS | 54.58 | 51.26 | −6.1% |
| Frame p95 | 18.40 ms | 35.60 ms | +93.5% |
| Frame p99 | 29.10 ms | 36.30 ms | +24.7%, overlapping ranges |
| Simulation time per tick | 6.83 ms | 9.73 ms | +42.6% |
| Render submission per frame | 3.93 ms | 4.86 ms | +23.7% |
| Simulation rate | 60.08 Hz | 60.15 Hz | Approximately 60 Hz in both |

Simulation and render submission are elapsed main-thread timings, not GPU-completion measurements or CPU-utilization counters. The simulation measurement wraps each actual `sim.step`, so it is per simulation tick rather than averaged over frames containing zero or multiple ticks.

| Pair, alternating order | Before FPS | Cover FPS | Before p95 | Cover p95 |
| --- | ---: | ---: | ---: | ---: |
| 1: before → cover | 54.58 | 46.94 | 18.7 ms | 36.2 ms |
| 2: cover → before | 55.04 | 52.09 | 18.4 ms | 35.1 ms |
| 3: before → cover | 53.70 | 51.26 | 18.4 ms | 35.6 ms |

FPS ranges were **53.70–55.04 before** and **46.94–52.09 with cover**. Simulation ranges were 6.69–7.25 versus 9.68–10.60 ms/tick. Render submission ranges were 3.73–4.05 versus 4.79–5.26 ms/frame. These ranges do not overlap under the repository's comparison rule.

There were 20 generated cover objects. Draw calls were 12 before and 16 with cover, at both ends of every capture. No cover was destroyed during measurement, so synchronous destruction-related navigation rebuilds do not explain this regression. CPU work increased substantially during ordinary movement and firing. Repeated cover collision and visibility queries are the first optimization target; profiling should separate their direct cost from the extra movement caused by cover.

## Other conditions

| Workload | Before median FPS | Cover median FPS | Interpretation |
| --- | ---: | ---: | --- |
| 1,000 soldiers, uncapped | 74.79 | 31.64 | All three pairs slower, but highly variable with overlapping ranges. The −57.7% median is not a stable general penalty. |
| 10,000 soldiers, 256 × 256 level, uncapped | 5.62 | 4.97 | 550 cover props. Ranges overlap; the −11.4% median FPS change remains provisional. Both builds are unplayable in this sustained workload. |
| 10,000 soldiers, automatic tightly fitted level, uncapped | 3.35 | 2.68 | Zero cover objects fit in this seeded layout. A negative control, not a measurement of added-prop cost. Ranges overlap. |

For the roomy 10,000-soldier case, FPS ranges were 5.44–8.49 before and 3.01–5.61 with cover. Simulation time rose from a median 38.40 to 45.01 ms/tick, with separated ranges (26.21–39.23 versus 40.48–75.04 ms). Frame p95 increased from 264.7 to 336.8 ms, also with separated ranges. Median simulation rate was only 22.46 versus 19.90 Hz; the engine dropped 6.50 versus 7.05 simulation seconds during each approximately ten-second capture. Unit count already exceeds real-time capacity before cover.

The 1,000-soldier uncapped captures were especially unstable: before FPS ranged from 64.69–95.39, and cover from 14.22–72.09. One cover run dropped 3.33 simulation seconds; the others dropped 0 and 0.30. These show reduced headroom and possible stalls, but the better-separated default-pacing comparison supports the main conclusion. Modes were measured in separate batches; their absolute FPS should not be compared to infer that uncapping itself slows the game.

## Method and limits

- Headless Chromium with ANGLE/D3D11 on an NVIDIA GeForce RTX 3050 **6 GB Laptop GPU**.
- Isolated browser/Vite worker for each capture; immutable source snapshots; no HMR or file watching in benchmark servers.
- 1440 × 1000 viewport, device scale 1, Low quality, adaptive resolution disabled.
- Camera position, resolution, battlefield dimensions, formation columns and a hash of ground heights/rocks matched within every scenario.
- Rifles for both armies, no other weapons or jumpjets. Battle seed 74319, canyon terrain seed 2. Tuning and AI profiles reset before each run.
- Soldier health raised to keep exactly 1,000 or 10,000 alive. This is sustained-load testing, not a prediction of missions where casualties reduce load.
- 240 explicit warmup ticks, two running warmup seconds, then approximately ten seconds of frame sampling. Three alternating pairs per scenario: 24 browser captures total.
- Roomy stress half-width/half-depth are 128. Packed-control half-extents are 52 × 62.5; it contained zero cover and is not credited as a cover workload.
- Cover stays destructible, but none was destroyed during reported standard/roomy captures. Destruction spikes need a separate burst test before a worst-case frame-time claim.
- Uncapped/extreme-size captures have large variation. The live in-app preview was unavailable to inspect, and other machine load was not controlled. This is a desktop measurement, not physical Pixel 10 acceptance or a guaranteed percentage on other maps/devices.

Optimize repeated cover queries and their allocation/transform cost, then repeat this comparison before adding step 3's cover-selection logic. Preserve physical collisions and visual quality during that work.

## Reproduction

```powershell
node scripts/benchmark-cover.mjs
```

Optional environment variables: `COMPARE_RUNS` (default 3), `BENCH_SCENES` (comma-separated scenario IDs), `COVER_BASE`, `COVER_HEAD`, `COVER_REPORT_NAME` (a JSON filename), `BATTLE_CHROMIUM`, and `BATTLE_SOFTWARE`. Default refs are those above. Port 5192 must be available. Each worker closes its server/browser.

Ignored reports in `artifacts/cover-frame-benchmark/`:

- `comparison-initial.json`: completed 1,000-soldier uncapped/default-pacing and packed 10,000-soldier comparisons.
- `comparison-roomy.json`: additional 10,000-soldier comparison with actual cover.
- `<scenario>-before/after-<pair>.json`: individual captures, including raw intervals, scene identity, live counts, cover/draw/triangle counts, CPU timings and dropped simulation time.

The harness checks soldier counts and ground/rock identity. Review additionally confirmed identical camera/framing metadata in every scenario. Syntax validation passed and all 24 captures completed without page errors. This measurement pass changes the benchmark and documentation only.

