# Starter campaign observation

The `PlayerJourney` emits the versioned **`starter_campaign_v3`** funnel (the Pluto loop: bridge map → globe → cockpit)
and schema-2 events. The full [player-observation roadmap](player-observation-plan.md) still separates checkpoints from
later input/replay viewing.

## Current funnel: `starter_campaign_v3`

| Step | Event | Actual trigger |
| --- | --- | --- |
| 1 | `game_loaded` | The analytics module executes, before settings/title rendering. |
| 2 | `start_screen_viewed` | The ship title and Start button are mounted. |
| 3 | `start_clicked` | Start is tapped. |
| 4 | `map_ready` | The bridge's system map is visible and selectable after the arrival in C&C (ship view only). |
| 5 | `destination_confirmed` | Confirm Attack on a planet preview (before the jump plays). |
| 6 | `globe_arrived` | The controller has moved the ship and opened that planet's globe (`travel`). |
| 7 | `site_selected` | A mission site's preview opens (pushed `mission-details`; Next Mission also counts). |
| 8 | `deploy_tapped` | The single live **Deploy** action opens the mission. |
| 9 | `cockpit_ready` | The battle reports its first complete frame (`onReady`), cockpit and arms included. |
| 10 | `target_set` | The first valid landing mark (X) of the battle (`onTargetSet`). |
| 11 | `mission_started` | The first accepted launch: the battle clock starts. |
| 12 | `results_viewed` | The finished battle's results first become visible (live only). |
| 13 | `capture_viewed` | The capture receipt mounts on the bridge, attributed to the live attempt that completed the planet. |

Steps 5–13 are filtered to Epsilon IV's content ID. Every step counts once per page open; nothing is synthesized for an
action that no longer exists (there is no mode choice, placement step or separate Deploy click in this flow). Mode stays
in the context (`live`). The v2 names below are still emitted as plain events where their behaviour still exists (for
example `mission_selected`, `deploy_clicked` from the placement path), and stored sessions keep both name sets.

## Previous funnel: `starter_campaign_v2` (interpret older records with this table)

| Step | Event | Actual trigger |
| --- | --- | --- |
| 1 | `game_loaded` | The existing analytics module executes, before settings/title rendering. |
| 2 | `start_screen_viewed` | The ship title and Start button are mounted. Controller `home` alone does not count. |
| 3 | `start_clicked` | Start is clicked, before attempting the opening animation. |
| 4 | `main_menu_viewed` | Main-menu controls mount after the ship's arrival signal and menu delay. A click alone does not count. |
| 5 | `campaign_clicked` | Campaigns (or Continue to an existing campaign) is invoked from the main menu. |
| 6 | `planet_selected` | Epsilon IV selection commits and opens its mission-selection screen. |
| 7 | `mission_selected` | A mission's Live or Simulate action opens deployment; context includes `mode`. |
| 8 | `deployment_viewed` | The deployment session mounts successfully. |
| 9 | `soldiers_placed` | The first valid, nonempty soldier preview placement in this deployment succeeds. Invalid taps/draft zones/restored plans alone do not count. |
| 10 | `deploy_clicked` | The enabled Deploy button is clicked, before saving/launching. A save or launch failure does not imply step 11. |
| 11 | `mission_started` | The battle initializes and leaves deployment. Mode is `live` or `simulate`. |
| 12 | `campaign_results_viewed` | The live campaign-victory/results UI actually mounts after completion and result acceptance. A battle win or simulated finale does not count. |

Steps 6–12 are filtered to Epsilon IV's content ID `3771915158-661579380-3118479143-1294242304`.
Other campaigns still emit contextual custom events but cannot satisfy those starter steps. Campaign gating is unchanged.
The identity comes from `content/library.json`, not the editable display name or campaign ordering. Alternate button/3D
frontends lack this ship's Start/arrival sequence and do not fabricate steps 3–4. Returning players who resume an existing
campaign do not fabricate a new planet selection. Do not treat skipped steps in these paths as proven failures.

Each eligible funnel step counts once per page open. Custom events retain repeat visits, deployments and later missions.
Current mission events carry `campaign_id`, `mission_id`, `mission_index`, `mode`, `attempt_id`,
`attempt_number_in_open`, and `first_attempt_in_open`. The ordinal counts deployment opens per campaign run/mission/mode
in this page open, including a deployment left before battle; it is **not** a lifetime first-attempt guarantee.
`mission_finished` retains the outcome (`plutonians` = win, `sectoids` = loss), mode and attempt context; a loss is not an
exit. `mission_retreat` retains outcome/context separately. Per-mission win-rate reports, lifetime attempt tracking,
all-tap recording and the viewer remain future work.

`screen_view` retains previous screen/dwell time. `session_end` is a separate hidden/pagehide/host-quit observation;
it retains `last_action` and `last_action_elapsed_seconds` without replacing them with the exit signal. Duplicate exit
signals are suppressed until visibility resumes. Hiding is not proof of permanent abandonment, and an OS kill can lose
an exit event. `navigation_error` is diagnostic and does not replace the last meaningful action. Hosted saved progress
sets the existing `returning` trait. No new player/session identity or lifecycle listeners were added.

## Historical compatibility and downloads

`mission_entry_v1` retains its historical nine-step meaning: loaded, title, Campaign, campaign screen, planet, mission,
deployment, battle, live battle. The placement flow used `starter_campaign_v2`. The bridge and cockpit flow uses `starter_campaign_v3`. The removed
campaign-screen checkpoint is not in v2. Earlier v1 builds sometimes skipped resumed-campaign steps; the December 8
v1 fix synthesized resumed steps and added the separate live-battle step. Interpret old exports by their original
funnel/build, not by the table above. Reused custom-event names now carry `schema_version: 2`.

`npm run analytics:fetch` remains the existing aggregate report command. It downloads `funnel.csv`, `exits.csv`,
`events.csv`, and `timings.csv` under `artifacts/analytics/<fetch timestamp>/`; select **`starter_campaign_v3`** for
the current funnel. The viewer shows v2 when the selected platform has no v3 rows yet. Reports aggregate 30 days; they do not provide session
playback or automatically split first-attempt win percentages. Warehouse delivery can be delayed and top-event exports
can truncate events. Run groups by host session, which may span reloads, while our journey ID is one page open.

**Viewer:** with `npm run dev` running, open `/player-observation.html`. It shows the starter funnel (Aggregate, all
hosted players, from the latest `funnel.csv`), stored sessions and per-mission win % (from the latest `sessions:fetch`,
session-proof players only), and Performance: FPS, JS heap and DOM size percentiles from Run's own `game_heartbeat`
(which the host sends; our code does not), per game version and Run platform, from the latest `timings.csv`. These are
30-day aggregates with no per-session or per-mission link, and only the median and upper percentiles. Its Refresh button runs `analytics:fetch` and `sessions:fetch`, so it needs `rundot` signed
in. A Platform picker (All / Mobile / Desktop) filters every view: the funnel maps Run's `android`, `ios` and `mobile-web`
to Mobile and `web` (or anything else) to Desktop; stored sessions use their own `platform`, shown under each player. The
page's data logic is `scripts/player-observation.ts`.

Standalone play sends nothing to Run. Dev/browser-test builds retain `window.__journeyEvents` for local verification.
The editor's battle playtests and replay viewer do not install these campaign callbacks. SDK failures do not block play.
Ordinary hosted builds emit the revised aggregate funnel; **individual records still require the existing opt-in build**
described below.

## Individual-session storage and retrieval proof (opt-in)

This extends the existing `PlayerJourney` pipeline: the same `journey_id`, events and lifecycle callbacks feed aggregate
analytics and a tiny stored record. It adds no second tracker, input listeners, sign-in flow, room, or external server.
Normal builds keep this extension disabled. This proof stores hosted players on every platform; each session records
`platform` (`mobile` or `desktop`, from SDK `system.isMobile()` at connect). Records saved before the field existed came from
builds that stored phones only, so the viewer counts them as mobile. It does not implement every tap or production battle recording. See the [observation roadmap](player-observation-plan.md) for those later phases.

`src/journey-storage.ts` writes only `pluto-journey-proof-v1` in per-player Run `appStorage`: up to three page opens,
64 selected events per open, and 128 KiB total. Each record has the existing journey ID, `getProfile().id`, optional
`isAnonymous`, device-reported UTC timestamps, and all twelve checkpoint names plus mission outcomes, retreats, navigation failures and exit observations.
Schema-2 events retain bounded campaign/mission/mode/attempt and last-action context.
Overflow keeps launch plus the latest events and counts dropped events. Older opens are evicted. Other save keys are
never changed, cleared or exported by this proof. Unknown/invalid identity, unreadable/incompatible history and SDK
errors stop or defer collection without blocking play. Failed writes retry on the next selected event; there is no
guaranteed final save, offline queue recovery, or periodic heartbeat in this small proof.

After an acknowledged save, the same adapter submits a recency score to the `player_sessions_v1` / `alltime` leaderboard.
There is **no raw event data, recording, storage key or session ID in leaderboard metadata**. The board is still public:
Run exposes the player's leaderboard profile/handle and approximate recency score. Not rendering it in game does not
make it private. This is a small discovery experiment, not a private analytics index. A rejected/failed submission leaves
the stored record available by known player ID; another selected event after 60 seconds can retry discovery. Existing
indexed players remain discoverable even when a later submission is rejected by cooldown or keep-best rules.

### Verified capabilities and remaining hosted test

The installed SDK is 5.36.0. Its documented storage/profile/leaderboard methods support the adapter. The current
[Profile API](https://github.com/series-ai/venus-sdk-docs/blob/main/rundot-developer-platform/api/PROFILE.md) describes
`id` as stable and `isAnonymous` as optional; this does not prove identity survives cleared browser data or changes of device.
The [Storage API](https://github.com/series-ai/venus-sdk-docs/blob/main/rundot-developer-platform/api/STORAGE.md) scopes
`appStorage` to a player. It does not enumerate all storage owners. Discovery therefore uses the documented
[Leaderboard API and creator CLI](https://github.com/series-ai/venus-sdk-docs/blob/main/rundot-developer-platform/api/LEADERBOARD.md).
Storage and leaderboard methods are not listed as login-gated in the
[Access Gate API](https://github.com/series-ai/venus-sdk-docs/blob/main/rundot-developer-platform/api/ACCESS_GATE.md);
the two-guest acceptance test still requires real hosted guests rather than mocks.

Read-only CLI checks on December 8, 2026 confirmed creator access to this game's leaderboard config and score listing.
The original proof was then deployed privately by the user: one real guest session was retrieved with 12 events and
two mission wins. That schema-1 record did not retain mode/mission/attempt context; absent legacy fields remain unknown.
The revised v2 instrumentation is locally tested but has not been deployed or verified with a real phone. Local tests
cover the actual ship animation, invalid/valid placements, Simulate versus Live, actual campaign-results mounting,
save/discovery ordering, bounds, failures, old-record retention, and two mocked guest downloads.

Run's CLI config lookup returned the older public release while the private proof board existed and contained the
guest. The downloader now falls back to the fixed `player_sessions_v1` alltime instance when public config omits it;
its manifest labels `private-board-fallback`. An empty fallback is reported as unresolved deployment/discovery, not
successful full coverage. This is a narrow read-only fix; it does not change a release or server config.

The storage key remains `pluto-journey-proof-v1` so existing guest records are found. Bundle schema 2 accepts schema-1
history and preserves retained legacy sessions unchanged. New sessions carry `eventSchemaVersion: 2`; absent means
legacy schema 1. Downloaded session files set `schemaVersion` accordingly. They do not invent new metadata for old
events. The existing three-session retention still evicts older opens normally.

### Prepare and run the hosted proof

Use the isolated checkout containing this implementation. Do not run a normal deployment from the saved checkout and
assume this code was included. Deployment is a separate, explicitly authorized step; nothing in this document deploys it.

1. Run `npm run build:session-proof`. This sets `VITE_PLAYER_SESSION_PROOF=1` for that build only. Inspect the target
   game configuration before any deployment. `npm run build` produces a normal build with collection disabled.
2. With explicit deployment authorization, deploy the proof build and `rundot/leaderboard.config.json` together.
   `npm run deploy` does both: it runs `npm run build:session-proof`, then `rundot deploy`, so every release stores
   sessions. (A plain `npm run build` followed by `rundot deploy` ships with collection off.) It also appends the
   bundle's build ID (`dist/build-id.txt`) and the version Run assigned (`rundot deploy --json`) to
   `analytics/builds.json`; commit that file. It is the only link from a stored session's `buildId` to Run's
   `game_version`, and the observation page labels builds from it. Extra arguments pass to rundot:
   `npm run deploy -- --bump Patch`.
   The config retains the existing default mode and alltime/daily periods and adds the discovery mode. It changes the
   global minimum leaderboard duration from 10 to 0 seconds so title-only opens can be indexed immediately; cooldown
   remains 60 seconds. No existing scores are reset. The default CLI config query can show the public release;
   also use `npm run sessions:fetch` to check the private discovery board.
3. Only after the proof is deployed, open that hosted build as two distinct guests in mobile browsers, ideally on two
   phones. Do not sign in. Use Start → main menu → Campaigns → Epsilon IV; try a simulation and a live battle,
   then Continue through the completed live campaign to the campaign-results screen before backgrounding/closing it. On one phone reopen
   the game and repeat. Do not clear its browser data between those two opens. Wait for ordinary saves to settle before
   closing; an abrupt close is an additional failure case, not a delivery guarantee.
4. On the developer PC, with creator-authorized `rundot login`, run `npm run sessions:fetch`. It automatically discovers
   the board from CLI config or the private-board fallback, reads up to 50 entries, and downloads **only** the proof key with `rundot storage get`.
   Inspect `artifacts/player-sessions/proof/manifest.json` and the per-session JSON files: require two different guest
   player IDs and distinct journey IDs, and check that reopening retained that phone's earlier open. Verify existing
   campaign/settings saves still work. Repeat the download: session filenames are stable, so repeats do not duplicate them.
5. If discovery fails, retain the error and use `npm run sessions:fetch -- --player <known-profile-id>` for diagnosis.
   This bypasses discovery only; it does not prove automatic discovery. Obtain that ID from authorized host/debug
   inspection, not by adding a player login. Report rejected guest submits, permission errors or missing data as failed
   acceptance criteria. Do not introduce sign-in, multiplayer or a custom backend to work around them.

Options: repeat `--player` for multiple known IDs, `--game-id` for an explicitly chosen app, `--limit` (1–500), or
`--out` for a local output folder. The tool runs read-only creator CLI commands and reports individual failures with a
nonzero exit status; its manifest separates fetch time from device-reported play time. CLI listing has no cursor option:
reaching the requested limit is flagged as potentially truncated. This is sufficient for the two-guest proof, not
established complete discovery for a large player population. Downloads remain gitignored.

Proof limits: simultaneous tabs can race on this single history key; identity is checked before writes but a host
identity switch during an in-flight RPC is not established safe. Do not test account switching with queued writes as
a supported feature. No cross-device player reconciliation is required. A normal build disables new proof writes;
existing proof records and leaderboard entries remain until explicitly removed through a separately authorized action.
