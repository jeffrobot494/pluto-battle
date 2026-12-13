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
| Integration branch / worktree | `codex/pluto-loop-integration` · `C:\Users\jeffr\Documents\my-games\mobile-games\pluto-battle-wt\pluto-loop-integration` (node_modules is a junction to the main checkout's: remove it with `cmd /c rmdir` before `git worktree remove`) |
| Review branch | `codex/pluto-loop-review` (created at the end from `401983a`) |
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

| Package | Owner | Branch | Status | Notes |
| --- | --- | --- | --- | --- |
| A · Foundation | lead | `codex/pluto-loop-integration` | contracts landed | see below |
| B · Bridge | worker | `codex/pluto-loop-bridge` | — | |
| C · Cockpit | worker | `codex/pluto-loop-cockpit` | — | |
| D · Progression | worker | `codex/pluto-loop-progression` | merged (7b5ff82) | `incomeByCampaign` additive save field; 10 cr + 1 recruit/h test rates; 24 h catch-up cap; Epsilon IV `creditReward: 30` (proposal); 19 income tests + 2 campaign tests; `docs/pluto-loop-balance.md`. Lead follow-up f06b451: background income conflicts no longer show an error. Hosted time/storage unverified until run in the RUN host. |
| E · Results | worker | `codex/pluto-loop-results` | started from f06b451 | |
| F · Sound & guidance | worker | `codex/pluto-loop-sound` | — | |
| G · End-to-end | lead | integration | — | |

## A · Foundation contracts

- `src/pluto-loop.ts`: `LOOP_PRESENTATION` switches (`simulate: false`; `hatchCampaign` off until C passes), `PLUTO`,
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
