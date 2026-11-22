# Aimed-projectile shooting — implementation and validation

November 21, 2026. Branch: codex/aimed-projectiles. Base revision: fab571c.

## Implemented behavior

Rifle, heavy laser, sniper, shotgun and mounted truck fire use finite-speed energy projectiles. Aim leads observed target velocity and turns at a bounded rate. Independent seeded solid-angle spread produces real misses without changing deployment or steering random streams. Movement widens spread; stationary aim settles over time. Shotguns fire five independent pellets.

A projectile follows its original direction until nearest physical contact, travel expiry or map exit. Engagement range controls launch eligibility; ordinary bolts have a separate travel budget of three times that range. Capsules use relative-motion sweeps; hull casts sweep translation with a conservative rotational envelope. A point-blank enemy does not stop the shooter firing. A muzzle check prevents starting a bolt beyond solid cover. Static terrain uses segment casts; the small projectile clearance includes a lower terrain sample. This is not full rigid-body ballistics or penetration.

Friendly launch lanes retain the existing configurable policy. Crossing allies absorb ordinary bolts without direct friendly damage when blocking is enabled. Smoke occludes aiming but does not absorb already-fired ordinary bolts. Existing straight rockets retain their separate smoke behavior in this slice.

Damage occurs on impact through the simultaneous damage queue. Shooter death does not erase an in-flight shot or its stable owner ID. Results wait for pending projectile/rocket flight and hull destruction, preserving same-resolution mutual-wipe distinctions. Earlier hitscan replays are rejected; current recordings hash aim and flight state.

Weapon choice and commander strength use an inexpensive expected-hit estimate. Four new named model features expose expected accuracy/damage, flight time and settling while preserving legacy feature definitions. The sniper skill received a measured adjustment to value accurate shots and avoid movement when ready. Other accepted model weights were not edited.

Rifle spread was tuned from the proposal's 2/4.5-degree stationary/moving cones to 3/5.5 degrees after the original proposal produced 78 hits in 80 stationary maximum-range samples. Other initial profiles follow the draft. Exact runtime defaults live in src/projectiles.ts.

## Automated checks

- Complete suite: npm test — 253 passed, zero failed.
- Production: npm run build — TypeScript and Vite passed.
- Browser: node scripts/projectile-smoke.mjs — passed desktop (1440 × 1000), phone viewport (390 × 844), delayed impact, five-pellet rendering, and a 1,000-soldier flat-map workload.
- Browser workload after the miss-visibility correction: 600 ticks; 1,244 volleys, 1,069 enemy projectile contacts, 60 peak in-flight bolts, zero pool saturation, zero page errors.
- Whitespace check passed with CRLF allowed for the files that already use it.

Focused tests cover real misses, dodging after launch, unchanged post-launch heading, interception by a different enemy, finite range, rocks, friendly blocking/pass-through, high-speed and crossing-target sweeps, moving hulls, per-pellet damage, atomic pool saturation, compaction, normalized uniform spread, aim settling, leading, posthumous attribution, slot reuse, smoke and replay compatibility.

Legacy instant-hit assertions now distinguish launch from impact. The geometry-only cases use explicit straight projectiles so random aim error does not weaken collision checks. The steering-ID test isolates steering from the separate ID-seeded spread stream.

Initial AI skill comparison, before the miss-visibility correction, used fixed practice seeds 31,43,7,17,23,29,37,41. Updated sniper skill: six survivors and 22 kills; untrained: five and 21. Separate held-out seeds 11,19,47,59,61,67,71,73: updated skill seven survivors and 23 kills; old skill six and 19; untrained four and 17. These are small scenario samples, not campaign-wide balance claims. The comparative skill regression still passes with the longer travel budget.

## Miss visibility correction

The initial slice incorrectly used engagement range as the full travel budget. In 80 fixed maximum-range rifle shots, 25 missed, but none remained rendered past the target. Travel is now independent of target acquisition. Seed 1's actual rifle miss remains visible beyond the target for 0.43 seconds; the production browser fixture uses seed 8 and checks a real launched bolt at z=19.63 while its intended target at z=10.4 remains unharmed. The entire 2.16 u streak is past that soldier. Desktop and phone screenshots are saved as artifacts/shooting-miss-desktop.png and artifacts/shooting-miss-phone.png.

Streaks now represent up to 45 ms of actual flight, clipped to distance already traveled so they cannot extend behind the muzzle. A minimum screen width improves readability at battlefield zoom. Combat version 3 rejects earlier recordings whose projectile travel rules differ.

## Initial desktop headless simulation cost

Existing simulation benchmark: 600 warmup ticks followed by 1,200 measured ticks per workload, all soldiers retained with extra health. Repeated-blast workloads apply 180 explosions.

| Total soldiers | Blasts | Mean step ms | p95 ms | p99 ms |
| ---: | --- | ---: | ---: | ---: |
| 200 | No | 0.189 | 0.297 | 0.405 |
| 200 | Yes | 0.181 | 0.378 | 0.454 |
| 500 | No | 0.768 | 0.991 | 1.151 |
| 500 | Yes | 0.937 | 1.472 | 1.683 |
| 1,000 | No | 2.349 | 3.717 | 4.559 |
| 1,000 | Yes | 2.222 | 3.448 | 4.466 |

These are desktop CPU observations from the initial slice at 8e268dc, before the longer travel budget, with no before/after baseline. Explicit browser stepping and viewport emulation are correctness checks, not frame-rate measurements. Sustained 60 FPS acceptance on a physical Pixel 10, including GPU work and thermal behavior, remains pending.

The subsequent [hitscan/projectile CPU and frame-pacing comparison](shooting-performance.md) measures the visible-miss implementation against fab571c. At 1,000 rifle soldiers the median mean step cost rose from 4.513 to 5.632 ms. Browser frame-pacing results were variable in both revisions; the comparison does not establish stable 60 FPS.

## Reproduction and artifacts

Start the dedicated preview:

    node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5193 --strictPort

Run:

    npm test
    npm run build
    node scripts/projectile-smoke.mjs
    node --experimental-strip-types --no-warnings scripts/simulation-benchmark.mjs

Use BATTLE_URL and BATTLE_CHROMIUM to point the browser check at another preview/browser. Browser output and benchmark JSON live under ignored artifacts/:

- [Desktop screenshot](artifacts/shooting-desktop.png)
- [Phone screenshot](artifacts/shooting-phone.png)
- [Browser report](artifacts/shooting-browser.json)
- [Simulation benchmark](artifacts/simulation-benchmark.json)

Cover objects, cover reservations/stances, guided rockets, the mech, multi-floor structures and aircraft remain the subsequent milestones in [the expansion plan](combat-expansion-plan.md). Current cover geometry is unchanged.
