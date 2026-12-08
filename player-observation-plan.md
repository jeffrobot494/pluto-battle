# Player sessions, checkpoints and mission replays

Updated December 8, 2026. This is the current implementation plan for player observation. It supersedes the replay
scope and delivery order in [replay-and-physics-plan.md](replay-and-physics-plan.md); that document retains the original
design discussion and the separate physics evaluation.

## Purpose

Find out when people play, whether they reach missions, where they stop, whether they retry, and what happens inside
each battle. Deliver useful individual session records before requiring reliable gameplay replay.

**Scope:** Measure player behavior only for mobile players playing on their phones. Tracking or reconciling the same
person across mobile and desktop, or across different devices, is out of scope; do not add sign-in or cross-device
identity requirements for this measurement system. Developer downloads, desktop replay viewing of mobile recordings,
and desktop development/testing remain in scope.

## Current state

| Capability | Status |
| --- | --- |
| Revised 12-step Epsilon IV starter funnel, outcomes, mode and background observations | Implemented in the existing journey/controller pipeline and actual ship/deployment/results mounts; `starter_campaign_v2` is locally verified, not yet deployed |
| Download aggregate reports | Implemented: `npm run analytics:fetch`; see [analytics.md](analytics.md) |
| Hosted delivery of checkpoint events | Confirmed by the first downloaded reports |
| Bounded individual sessions with UTC times and developer download | Opt-in storage extension implemented; one real schema-1 guest session retrieved. Schema 2 adds campaign/mission/mode/attempt metadata; revised collection awaits hosted validation |
| Explicit Retry and Continue actions | Not implemented; repeated mission starts do not prove a retry |
| Battle recorder and viewer | Development prototype in `src/replay.ts`, `src/mission-replay.ts` and `src/mission-battle.ts` |
| Production replay saving, discovery and downloading | Not implemented |
| Reliable playback across devices and game versions | Not established; an older recording desynced against newer code |

An opt-in extension of the existing journey pipeline now provides a small storage/discovery/download proof; see
[the proof and hosted acceptance flow](analytics.md#individual-session-storage-and-retrieval-proof-opt-in). It is locally
tested in its revised schema-2 form; the original schema-1 proof succeeded for one real guest. It does not complete the phases below.

## Model and recording boundaries

One session covers one game open, including menus, deployment, battles and results. Reuse the existing `journey_id`
as its session ID. A reload creates a new session. Backgrounding and returning create foreground segments inside the
same session, rather than manufacturing a new player or a permanent quit.

One battle attempt has one replay. Start the replay when deployment successfully launches combat; stop gameplay
recording when the battle is decided or the player leaves it. Record deployment and results actions in the session
timeline. A retry opens a new deployment and, if the player deploys, a new attempt and replay. It never overwrites or
extends the previous attempt's battle file.

The session viewer follows the links between these pieces:

```text
Launch -> Campaign -> planet -> mission -> deployment
  -> attempt 1 -> defeat -> Retry clicked -> deployment
  -> attempt 2 -> victory -> Continue clicked -> Armory
```

Create the attempt ID when opening deployment, so a player who never presses Deploy still has an identifiable
unfinished attempt. Create its replay only when combat begins. Include a campaign-run ID so repeating the same planet
in one session does not merge distinct runs.

## Phase 1: Aggregate checkpoints — implemented

`mission_entry_v1` is historical and its numbers remain unchanged. New builds emit the approved 12-step
`starter_campaign_v2`, documented in [analytics.md](analytics.md#implemented-funnel), rather than reinterpreting old
numbers. Campaign-screen-shown is removed from the new funnel. Epsilon IV is filtered by its actual content ID;
other campaigns retain contextual events without counting toward starter milestones. No new campaign gating is added.

Start click, completed animation/main-menu mount, first successful placement, Deploy click, initialized battle, and
mounted live campaign results are distinct observations. Simulations carry `mode: simulate` and never imply live
campaign completion. Outcomes remain separate from background/exit signals and preserve the last meaningful action.
Ordinary hosted builds emit aggregate v2 telemetry; individual storage still uses the existing `npm run build:session-proof`
opt-in. See the analytics document for the exact build/deploy commands and schema-1/2 compatibility.
Background signals are observations of hiding, not proof of abandonment. Continue treating host overlays/pause separately.

## Phase 2: Dated sessions and explicit results actions — next

### Session record

Implemented subset: the same per-open journey ID now has a bounded dated record, selected checkpoint/outcome events,
and contextual campaign/run/mission/mode/attempt IDs. `attempt_number_in_open` and `first_attempt_in_open` are scoped
to that page open and split by mode; they do not establish a player's lifetime first attempt. Schema-1 records remain
readable with missing metadata left unknown. The complete record/report/viewer requirements below remain planned.

Store a versioned session header plus a small chronological event log:

- `sessionId`, schema version, game build ID, platform and viewport size.
- `startedAtUtc`, `lastSeenAtUtc` and, only when known, `endedAtUtc`.
- A monotonically increasing event sequence, elapsed milliseconds since launch, event date/time in UTC, screen and action.
- Campaign/run/mission IDs and an attempt ID where relevant.
- Foreground/background observations, navigation failures and explicit departure actions.

Use ISO 8601 UTC timestamps in saved files. Display both date and time in `America/Chicago` by default, including the
time-zone abbreviation, with UTC available in details. Handle daylight saving through the named time zone. The fetch
timestamp is separate from the date/time of play and must not be presented as the session start.

Device wall clocks can be wrong or change. Keep elapsed time and event sequence alongside wall-clock timestamps, use
sequence for ordering within a session, and label timestamps as device-reported. Retain server write/receipt time when
the storage service makes it available; do not claim that it is the exact time of play.

### Attempt record and actions

- IDs: `attemptId`, `sessionId`, `campaignRunId`, `missionId`, attempt number and optional `previousAttemptId`.
- Dates/times: deployment opened, combat started and battle decided; leave absent stages absent.
- Outcome and state: deployment-only, in progress, completed, explicitly left, or interrupted/unknown.
- Optional replay key, recorded-through tick, save revision and upload status.
- Results actions: `mission_retry_clicked` and `mission_continue_clicked`, tied to the completed attempt.
- Record successful retry deployment opening separately, with the previous and new attempt IDs. A failed navigation
  must not be counted as a new battle; surface the failure and leave the previous replay intact.
- Record successful result acceptance separately from pressing Continue. Preserve the existing acceptance operation ID
  so repeated clicks or a retried request do not duplicate an accepted result.

Emit the named results-action events to aggregate analytics too. Keep the detailed relationships and timestamps in
downloadable records: adding them only as analytics parameters does not make per-session rows available in CSV exports.

### Completion checks

- Download a title-only session and see its actual start date/time and last observed screen.
- Follow deployment -> combat -> results -> Retry -> new deployment with correct IDs and timestamps.
- Observe a retry click followed by navigation failure without inventing a successful retry or battle start.
- Count Continue clicked separately from result accepted, including a failed acceptance/retry of that operation.
- Background/resume/pagehide signals do not duplicate exits or imply permanent abandonment.
- A hard close with no final event leaves an unknown end, with the last confirmed activity visible.

## Phase 3: Store, discover and download individual records

Build this for small session logs first, then reuse it for replay payloads:

- Add a storage adapter and bounded write queue. Save new sessions early and update at important transitions,
  periodically (initial target: every 10 seconds while active), and best effort on host pause/page hiding/quit.
- Use per-player RUN `appStorage` for small versioned records. Bound both item count and byte usage, reserve room for
  game settings, and split payloads or use the Files API when recordings exceed practical per-value limits.
- Use stable session/attempt keys and monotonic revisions. Persist payloads before advertising them in an index;
  serialize writes per key so a slow old write cannot replace a newer saved state. If the active Run identity changes
  on the phone, keep queued data in its original player bucket; this does not require reconciling identities across devices.
- Retain a bounded ring of recent sessions/attempts with a documented retention policy. Keep summaries even when an
  older replay is evicted, and mark missing/evicted/incomplete recordings explicitly.
- Recover available pending data on the next launch. Track save acknowledgements and retry transient failures without
  blocking play. Ten-second saving is a target cadence, not a guarantee of losing at most ten seconds: offline play,
  failed writes and OS termination can leave a larger gap.
- Add discovery for players with session records, including players who never enter combat. The original proposal is
  a dedicated leaderboard, absent from game UI, carrying opaque record references and recency. Verify its submission
  limits, pagination and metadata behavior before relying on it. Hiding a board in the UI does not make it private;
  do not put recordings or sensitive session details in leaderboard metadata.
- Add `scripts/fetch-sessions.mjs` and an npm command that download indexed records idempotently, accept an explicit
  player ID for recovery/debugging, and report failed/missing items without silently dropping them.
- Save downloads under gitignored `artifacts/player-sessions/`. Keep recording timestamps inside the records and fetch
  timestamps in a separate manifest. Export a readable session/attempt CSV with UTC and Central display dates/times.

Completion: fetch multiple dated sessions, including a title-only open, retries and an interrupted session; repeat the
fetch without duplicates; verify bounded retention, failed writes, missing payloads and isolation when the active Run
identity changes on the phone. Confirm the target hosted mobile surfaces can save/discover records; surface unsupported
or unidentified sessions as coverage gaps.

## Phase 4: Production battle recording

- Enable mission recording in production through the existing recorder, using the attempt IDs and storage above.
- Capture the initial level, deployed army/spawn, settings, rules, tuning, AI models and all gameplay inputs required
  to rebuild the battle. Include build ID, simulation version and replay schema version.
- Save partial recordings during play and on early departure. Record why capture stopped and through which tick;
  an unfinished battle must not look like a completed battle.
- Finalize the gameplay portion when the battle is decided. Append results/Retry/Continue to the session timeline,
  retaining the completed attempt's replay when the next attempt starts.
- Preserve camera movement and checksums. Expand hash coverage where important state is currently omitted.

Completion: download a completed battle, an early departure and two linked retries from a hosted phone, including
surviving a results-screen close before the next action. Measure recording size and frame-time cost on the phone.

## Phase 5: Reliable playback and session browser

- Pin recordings to their game/simulation build and retain matching viewer builds. Embedded settings/models alone do
  not preserve old simulation behavior. Show unsupported builds explicitly instead of silently using current code.
- Validate Android Chrome and iOS WebKit recordings on the developer's PC with the matching build and checksums.
  Audit native transcendental math in simulation paths and implement deterministic alternatives where required.
  Matching the build is necessary but does not by itself guarantee matching behavior across engines.
- Provide a session list sorted by date/time, showing last screen, attempt counts and recording completeness.
- Open a chronological text/event timeline first. Link each attempt to its battle replay and its results action.
- Preserve the existing speed controls and player/free camera; show checksum drift and stop claiming accurate replay
  beyond the first mismatch. Add restart/seek with re-simulation or verified snapshots.
- Offer either one attempt or continuous session viewing. Continuous viewing crosses results/Retry/deployment as
  timeline segments and loads the next battle file; it does not join incompatible simulations into one replay.

Completion: follow a multi-attempt session in order with date/time, retries, partial endings and missing/evicted replay
states visible. Confirm matching-build phone-to-PC hashes, and detect a deliberately mismatched build or altered state.

## Phase 6: Richer menu playback — later

After dated session logs and mission playback are useful, add normalized taps (including taps on empty space), typed
menu actions and the minimal initial save snapshot needed to rebuild menus. Route mutations through recordable actions
where necessary. Replay menus visually with tap markers while keeping the lightweight text timeline available.

## Delivery and data handling

Implement and verify each phase before depending on it in the next. Dated records and explicit Retry tracking do not
depend on deterministic simulation, so those come first. Publishing is a separate delivery step; local tests do not
establish production collection. None of these additions can reconstruct individual plays from earlier aggregate data.

Record game actions and necessary IDs, avoiding unrelated player details, text entry or device information. Keep raw
downloads out of git and public assets. Define collection disclosure, retention and deletion behavior before broad
rollout, and verify access controls on the chosen storage/index/viewer rather than assuming that a hidden UI is private.
