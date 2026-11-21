# Shooting CPU and frame pacing

Measured November 21, 2026. Old hitscan: fab571c. Aimed projectiles with visible miss overrun: 210a564.

## Simulation cost

Three alternating runs per revision, identical flat-map seed and loadout. Every soldier receives extra health so the army stays at full size. Each workload warms for 600 simulation ticks and records 1,200 ticks. Values below are medians of the three mean step timings. These are JavaScript step timings from performance.now, not operating-system process CPU percentages.

| Total soldiers | Loadout | Hitscan ms/step | Projectiles ms/step | Extra ms/step | Change |
| ---: | --- | ---: | ---: | ---: | ---: |
| 200 | rifle | 0.390 | 0.451 | +0.061 | +15.7% |
| 500 | rifle | 2.113 | 2.732 | +0.619 | +29.3% |
| 1,000 | rifle | 4.513 | 5.632 | +1.119 | +24.8% |
| 1,000 | shotgun | 5.171 | 6.177 | +1.005 | +19.4% |

At 1,000 rifle soldiers, mean timings ranged 4.310–5.205 ms for hitscan and 5.456–7.269 ms for projectiles. Median p95 step timing rose from 5.822 to 7.163 ms. The rifle run ranges do not overlap, so the extra simulation cost is a consistent result in this comparison. Shotgun run ranges overlap; its percentage is descriptive rather than a firm regression estimate.

The new work includes per-shot aiming/leading, bolt integration, swept moving-target collision, and delayed damage. Bolts use fixed-capacity arrays and shared spatial grids; no independent full-world rigid body is created per laser. Longer-lived misses also remain eligible to hit another unit.

## Browser throughput

Chromium with Direct3D11 on NVIDIA GeForce RTX 3050 6GB Laptop GPU. Fixed 1440 × 1000 viewport, Low quality, pixel ratio 1, adaptive resolution disabled, 1,000 rifle soldiers kept alive. Both versions use identical explicit battle and terrain seeds. Captures alternate revision order, warm after page setup, and record six seconds each. No screenshots or concurrent test jobs run during capture.

| Revision | Uncapped median FPS | Run range | Median frame p95 |
| --- | ---: | --- | ---: |
| hitscan | 103.5 | 82.1–109.7 | 13.8 ms |
| projectiles | 86.3 | 79.0–91.7 | 15.6 ms |

The uncapped medians suggest reduced rendering/simulation throughput headroom, but the FPS ranges overlap. This is not sufficient to assign a precise stable FPS regression to projectiles.

## Normal frame pacing

Three additional paired captures used the browser's normal frame pacing:

| Revision | Median FPS | Run range | Median simulation Hz |
| --- | ---: | --- | ---: |
| hitscan | 38.4 | 36.9–39.1 | 54.6 |
| projectiles | 41.1 | 35.0–42.2 | 56.8 |

Normal pacing was poor in both versions, with overlapping ranges, long frame stalls, and some dropped simulation time. The ordering changed between captures. This result does not show a consistent projectile-specific FPS loss, and it does not establish stable 60 FPS for either revision on this desktop.

These desktop captures do not establish the physical Pixel 10 target. Hilly maps, mixed vehicles, sustained thermal behavior, and actual phone GPU work remain outside this controlled comparison.

## Reproduction

Run the retained comparison harness:

    node --experimental-strip-types --no-warnings scripts/benchmark-shooting.mjs

The harness exports the two immutable revisions under ignored artifacts/shooting-performance, shares dependencies/static public assets through directory junctions, runs isolated CPU workers, and starts temporary localhost preview servers on ports 5294/5295. The servers close after capture. COMPARE_RUNS controls repetitions. BROWSER_ONLY=1 reuses an existing CPU report; CAPPED_ONLY=1 repeats only normal pacing.

[Raw comparison](artifacts/shooting-performance/comparison.json) includes individual runs, step percentiles, renderer identity, simulation rate, dropped time, volley counts, and projectile-pool counters.

## Related checks

- Miss overrun: the production rifle fixture shows a real miss traveling beyond the target with a 2.16 u visible streak; 253 simulation tests passed.
- New-battle seeds: the browser check confirms exact Restart reproduction, both seeds changing on New Map and Play Again, a changed landscape, and the Battle Seed field updating. The production build passed.
- The flat=1 development URL holds terrain geometry flat; use the ordinary sandbox URL to inspect changing landscapes.
