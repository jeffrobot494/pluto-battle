# Pluto loop · implementation log

Handoff: `docs/Plutonian-Tactics-Implementation-Plan-12-13.md` (Revision 2, 13 Dec 2026; untracked in the main checkout,
not committed here). This log is refreshed at every integration checkpoint.

## Baseline (§1)

| Item | Value |
| --- | --- |
| Starting commit | `401983a` (local `master`, 64 ahead of `origin/master`) |
| Included patch | `task/hatch-deploy` `7e4f5fa` (black curtain until cockpit + arm models settle), merged cleanly as `d508e3a` |
| Excluded | Another session's **uncommitted** edits in the main checkout (`cockpit-arms.ts`, `hatch-scene.ts`, `mission-battle.ts`, `renderer.ts`, `ship-camera.ts`, portrait PNG) and untracked art/prototypes. Not copied: Package C replaces the four corner arms they tune. Left untouched in the main checkout. |
| Node | v23.10.0 (≥ 22.14) |
| Integration branch / worktree | `codex/pluto-loop-integration` · `C:\Users\jeffr\Documents\my-games\mobile-games\pluto-battle-wt\pluto-loop-integration` (node_modules is a junction to the main checkout's: pinned dependencies were reused without reinstalling) |
| Review branch | `codex/pluto-loop-review` (existing checkout created from `401983a`) |
| Epsilon IV | `3771915158-661579380-3118479143-1294242304`, **1 mission** at baseline. Two-site testing uses the isolated `?catalog=epsilon-two-site` fixture (dev/browser-test only). |

### Baseline test failures (pre-existing, not caused by this work)

`npm test`: 4 failures before any change: `vehicles.test.ts` (U-shaped wall route, open firing pass laps), `dozer.test.ts`
(painted zone one-seat dozer), and `every published campaign mission deploys its full starting army outside the enemy
clearance` (77 s). `tsc --noEmit` clean.

### Baseline browser smokes (measured on `task/hatch-deploy` 7e4f5fa)

- `frontend-smoke.mjs` fails at baseline (timeout at line 48, "Choose a planet" after keyboard activation): pre-existing.
- `campaign-smoke.mjs` fails at baseline (timeout at line 196): pre-existing; on integration it now stops earlier (line 172)
  on an old-flow assertion.
- `promotion-smoke.mjs` and `frontend-navigation-smoke.mjs` assert the old flow (forced Promote button, Simulate
  buttons) and must be rewritten for the new behaviour in G.

## Packages

| Package | Branch | Included checkpoint | Scope |
| --- | --- | --- | --- |
| A · Foundation | `codex/pluto-loop-integration` | `bcded10`, `8c06ee6`, `6c6e813` | Shared controller and route contracts, isolated catalogs, default live cockpit, and the v3 analytics funnel |
| B · Bridge | `codex/pluto-loop-bridge` | `73b02d2` | Pluto, forward C&C, interplanetary jump, hologram, world and site previews |
| C · Cockpit | `codex/pluto-loop-cockpit` | `dc6b460` | Model validation and retry, projected landing X, deployable arm categories, hidden Launch paint and hit regions during results |
| D · Progression | `codex/pluto-loop-progression` | `7b5ff82` | Capture bonus, additive income saves, trusted clock, editor fields and the [balance report](pluto-loop-balance.md) |
| E · Results | `codex/pluto-loop-results` | `2310206` | Compact and detailed reports, promotion batch, navigation and the [layout comparison](pluto-loop-results.md) |
| F · Sound and guidance | Integrated with bridge/cockpit | `6c6e813`, `dc6b460` | Gate cue, cockpit audio, Launch guidance, Mix A and [A/B listening notes](pluto-loop-cockpit-parity.md#cockpit-and-gate-sound) |
| G · End-to-end | `codex/pluto-loop-integration` | Final integration commit | Exact capture attribution, final globe and safe reset, delayed income and lost acknowledgement, strengthened browser coverage and refreshed evidence |

## A · Foundation contracts

- `src/pluto-loop.ts`: `LOOP_PRESENTATION` switches (`simulate: false`; `hatchCampaign` enabled unless `VITE_PLAN_DEPLOYMENT=1`), `PLUTO`,
  `CaptureReceipt`, `IncomeGrant`, `BridgeState`, `ResultActions`, `PlanetRates`.
- `src/income.ts`: stubbed pure API (`campaignRates`, `ownedRates`, `empireRates`, `settleIncome`, `startIncome`) for D.
  `src/income-clock.ts`: `rundotClock()` (SDK `requestTimeAsync`, 4 s timeout, never device time) and dev-only `devClock()`
  (`?income-offset-hours=N`).
- `campaign-progress.ts`: `nextReadyMission` (authored order, wrap once, skip won/unavailable, same planet only).
- `battle-honors.ts`: `promoteHonorees` batch reducer.
- `FrontendController`: `state.bridge` (session location, receipt, income), `travel`, `nextMission`, `returnToShip`
  (`acceptResult` is now an alias), `promoteAll` (one commit, stable op id), `dismissReceipt`, `dismissIncome`,
  `checkIncome` (safe checkpoints only; skipped during attempts), `report.actions`. Live results no longer auto-navigate;
  capture saves start income in the same commit and the receipt is shown over the bridge. Back trail after a battle is
  `home → planet`.
- `BattleOptions`: `deployment: 'hatch' | 'plan'`, `onReady`, `onLoadFailed` (types only; C implements).
- Simulate hidden in ship and button frontends and hints; simulation controller and tests kept.
- `src/catalog-fixtures.ts`: `?catalog=epsilon-two-site|epsilon-three-site` in dev/browser-test builds only.
- Provisional results actions (Next Mission primary + Return to Ship secondary) and bridge receipt card in `frontend.ts`.
- Tests: `tests/pluto-loop.test.ts` (6) plus updated controller/hint tests (old Armory/victory destinations replaced).

## Final integration verification

| Command or check | Outcome |
| --- | --- |
| `npm test`, then focused controller, income and viewer checks | 580 passed and the four baseline simulation failures above. All 58 focused controller and income checks and 10 viewer checks passed. |
| `npm run build` and `npm run build:browser-fixture` | Passed, including TypeScript and the production developer-tool guard. Vite reported its large-chunk warning. |
| `node scripts/pluto-loop-smoke.mjs` | Passed two-site live cockpit, automatic saves, compact actions, capture award, sniper unlock, one-hour payout and duplicate-payout prevention. |
| `npm run test:campaign:browser`, `npm run test:journey:browser` | Passed three-site wrap, two-site Return to Ship, profile reload and simulator gating, narrow report and keyboard controls, native/web mock transport, final attempt attribution and lifecycle. |
| Frontend, navigation, squads, both ship menu smokes, hatch deployment and promotions | Passed integrated browser checks. Promotions covered 320×568, 390×844 and 1280×800. |
| Static audio | Passed browser playback, preferences and cleanup checks with `BATTLE_STATIC=1`. |
| `node --experimental-strip-types --no-warnings scripts/pluto-loop-rollback-smoke.mjs` | Passed all three build switches against a captured profile in mocked Run storage. The test preserved its stored progress, rewards, income cursor and abilities. |
| `node scripts/index-visual-reference.mjs` | Passed for 203 PNGs and 15 authored levels. [Campaign screenshots and provenance](visual-reference/README.md). |

The real Epsilon IV campaign still has only its original mission. The two-site and three-site browser loops use test-only catalogs with borrowed levels, normal Launch input and seeded enemy defeats. These runs exercise navigation and bookkeeping. The standalone preview uses the real catalog. Rates are the documented 10 credits and one recruit per hour per planet, capped at 24 paid hours per settlement. The 30-credit Epsilon IV capture reward is a tuning proposal. The displayed planet remains “Zenovia IV” while its campaign title uses “Zenobia IV.”

The integration checkout retains browser logs in `artifacts/` and the two/three-site snapshots in `artifacts/pluto-loop/run-2` and `run-3`. The bridge worktree retains the matched baseline/exterior, jump, rear-site and tap-region captures. The cockpit worktree retains the X traces, arm studies and source WAVs for the baseline and mixes A/B. Results alternatives are under `artifacts/pluto-loop/results` and can be regenerated with the promotions script.

## Remaining acceptance gaps

- The authored second Epsilon IV mission and natural battle/economy balance still need playtesting. The browser runs seed outcomes.
- Real Run server time, hosted campaign persistence, real-device audio, touch, safe areas, suspend/resume and thermal behavior remain unverified. Browser lifecycle tests and mock SDK transport cover their local contracts.
- The plan path is available before Launch for owned crewed vehicles, squad orders and pre-battle placement. See the [parity audit](pluto-loop-cockpit-parity.md). The dormant simulation path has controller coverage and the public standalone combat simulator has browser coverage. The old `test:simulate-live:browser` expects the removed public campaign Simulate action.
- A matched ten-cycle baseline comparison of frame time, draws, memory, audio sources and input listeners remains outstanding. The three-site loop exercises repeated teardown locally.
