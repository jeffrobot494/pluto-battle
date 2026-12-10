# Player observation by build

December 9, 2026. Plan only; nothing here is implemented. Extends [player-observation-plan.md](player-observation-plan.md)
and the viewer described in [analytics.md](analytics.md#starter-campaign-observation).

## Goal

The observation page currently adds every player together. We want to answer: **did the change in build N make players
behave differently from build N‑1?** That needs two views:

- **One build:** the funnel, exits, mission results and sessions for a single build (or a chosen group of builds).
- **Over time:** a few key numbers laid out build by build, annotated with what changed, so trends and regressions show.

## What exists today (checked December 9)

| Data | Split by build? | Notes |
| --- | --- | --- |
| `funnel.csv` (Run `funnel_steps_30d`) | **Yes**: `platform` and `game_version` columns (Run's deploy label, e.g. `1.50.0`) | `buildFunnel()` sums all rows, which double-counts a player seen on two versions/platforms and mixes desktop `web` with phones |
| `timings.csv` (`custom_event_metrics_30d`) | Yes: `platform`, `game_version` | Not shown in the viewer |
| `exits.csv`, `events.csv` | **No** | Need a version-split Run query, or derive from stored sessions |
| Stored sessions (`pluto-journey-proof-v1`) | **No**: no build field in the record or events | `npm run deploy` now always builds the session proof, so every release can carry one once added |
| Every export | Rolling **30 days** | The viewer reads only the newest fetch; builds older than 30 days vanish from it |

The game cannot currently read its own Run version label: the SDK exposes release notes (`getReleaseNotesAsync`), not
"the version I am". So the game needs its own build ID, and we need a record joining it to Run's `game_version`.

Current volume, `starter_campaign_v2`, players reaching step 1: 1.48.0: android 1, mobile-web 1, web 3; 1.49.0: web 3;
1.50.0: android 1, web 1. **About one phone player per build.** See "Sample size" below; it shapes the whole design.

## 1. Build identity and a build log (do first)

Nothing can be attributed to a build retroactively, so this ships before any viewer work.

- **Build ID baked in at build time** (Vite `define`): short git commit, `-dirty` if the tree had uncommitted changes,
  and UTC build time. Add it to `PlayerJourney.payload()` as `build_id` (so aggregate custom events carry it) and to
  the stored session header as `buildId`. This fulfils the "game build ID" already listed in the observation plan's
  Phase 2 session record.
- **Build log** `analytics/builds.json` (committed, small), one entry per deploy, appended by `npm run deploy`:
  - `runVersion` (Run's `game_version` label), `buildId`, `commit`, `deployedAtUtc`
  - `changes`: one or two lines of what changed for players (prompted at deploy, prefilled from commit subjects since the
    previous deploy). These become the annotations on the over-time view; they are what makes a dip interpretable.
  - `funnel` (`starter_campaign_v2`) and `sessionSchema` versions, so the views know where series break
  - `exclude` + reason, for builds that were only internal tests or were broken
- **Verify:** how to obtain the Run version label at deploy time (does `rundot deploy` print it? is it the release
  notes' `versionNumber`?). If it can't be captured automatically, the deploy step asks for it.
- **Backfill** 1.32.0–1.50.0 from Run's release history and git log by date, marked `approximate: true`.

## 2. Keep history beyond 30 days

- Keep every fetch directory (already timestamped). Add a merge step producing `artifacts/analytics/by-build.json`:
  for each funnel × version × platform × step, the snapshot from the newest fetch that contains it, plus the fetch
  dates that cover it. A build whose first days have aged out of the window is marked **partial** rather than shown as
  complete. (Rolling counts for a retired build only shrink as days age out, so the largest seen value is the best
  estimate; record which fetch it came from.)
- Session downloads must accumulate, not replace: the phone keeps only three opens per player, so a session not
  fetched before eviction is gone. Check `fetch-sessions.mjs` never removes previously downloaded session files.
- Fetch on a schedule (at least weekly, ideally daily). A recurring scheduled task can run `analytics:fetch` and
  `sessions:fetch` and the merge.

## 3. Who is counted (filters applied to every view)

- **Platform:** default to phones (`android`, `mobile-web`, plus `ios` if it appears). `web` is a toggle, off by
  default; it is mostly desktop and likely includes your own testing. Scope is mobile players.
- **Developer and tester exclusion** (see section 3a): your plays are kept out at the source, not filtered afterwards.
- **New vs returning:** first-time behaviour is what a funnel measures; a returning player resumes mid-campaign and
  skips steps. Sessions already carry `returning`; the session-based views split on it. Check whether Run can split
  the funnel export by that trait; if not, say so on the page.
- **Funnel version:** never compare `mission_entry_v1` with `starter_campaign_v2`; the over-time view draws a break.
  Any future change to a step's meaning gets a new funnel name.
- **Don't add players across rows.** Run's `unique_players` per platform/version row can't be summed without double
  counting someone who used two. Within one build and platform it's exact; across them label it "player-builds".

## 3a. Keeping the developer's own plays out

Run's aggregate exports can't be filtered by player afterwards, so the game decides at startup whether to report at all.

- **Automatic: Run role.** The SDK's `app.getMyRole()` returns `'owner' | 'editor' | 'none'`. When it returns owner or
  editor, the game sends **no** analytics events or funnel steps and stores no session record. Requires being signed in
  to Run as the creator on each device you test on (no sign-in is added for players).
- **Manual: a tester mark per device**, for when you play as a guest or hand a phone to someone testing for you. Opening
  the hosted game once with a URL flag (e.g. `?tester=1`) or a hidden gesture saves a flag on that device; from then on
  that device reports nothing until cleared (`?tester=0`). A small on-screen "TEST" badge shows it is active, so you can
  see it is working. Verify the hosted URL passes query parameters through to the game; if not, use the gesture.
- **Ordering:** `game_loaded` is currently sent before anything else. Events must be held in a short queue until the
  role and tester flag are known (with a timeout, e.g. 3 s; if the role check fails, report normally and mark
  `role_unknown`), so nothing of yours leaks out first.
- **Record what was excluded locally:** in dev builds, log "analytics suppressed: owner" to the console. No event is sent
  saying a tester played, since that would itself count in exports.
- **Stored sessions already downloaded:** they carry the profile ID. When the role check identifies you, the game shows
  your profile ID in the TEST badge; add it to `analytics/excluded-players.json` so the viewer drops your earlier
  session records too.
- **Old aggregate data can't be cleaned.** Builds before this change keep your plays mixed in; the over-time view marks
  them "may include developer testing". Phone-only filtering is the best available cleanup for those.
- **Verify first:** that `getMyRole()` returns owner on a signed-in phone and `none` for a guest, using a hosted build.

## 4. One-build view

- Build picker at the top: latest build with data by default; each option shows version, deploy date and phone player
  count. Allow picking a **group** of consecutive builds ("1.48–1.50") to pool small ones.
- Header: what changed (from the build log), days live, players, data completeness (partial / complete / still live).
- Funnel for that build with **counts beside every percentage**, a 95% range, and a "previous build" column with the
  difference. Differences are only highlighted when the ranges don't overlap.
- Mission results per mission and mode (existing table, filtered to the build).
- Exits by screen: from stored sessions (per-build), until a version-split Run export is confirmed.
- Sessions list filtered to the build.

## 5. Over-time view

- **A small fixed set of key numbers**, decided once (proposal below), each a line across builds in deploy order, with
  range bars, point size by player count, build-log notes as markers, and funnel-version breaks.
- Grouping control: each build / pooled until at least N phone players (default 20) / by week. Pooling by week is
  often the most readable when builds ship faster than players arrive.
- A step × build table underneath (percentages shaded, counts shown) for drilling in; clicking a column opens the
  one-build view.

Proposed key numbers (new phone players, per build):

1. Reached main menu (title → menu; loading and first impression)
2. Started a first battle (`mission_started`, live)
3. Won the first live mission on the first attempt (sessions)
4. Completed the starter campaign (`campaign_results_viewed`)
5. Median minutes from launch to first battle (sessions or `timings.csv`)

## 6. Statistics shown honestly

- Every percentage displays its `n` (e.g. "1 of 1"). One of one is "100%" with a 95% range of roughly 21–100%: it says
  almost nothing.
- Wilson score interval for proportions; a "too few players" grey state below a threshold (default 10).
- No good/bad colour on a difference unless the ranges separate. State in the page footer that small groups vary by
  chance and that player mix (where they came from, weekday, your share links) also changes between builds.

## 7. Implementation order

1. Build ID + build log + deploy step + backfill (section 1), and developer exclusion (section 3a). Ship both in the
   next deploy: every release without them adds data that can't be attributed or cleaned later.
2. Viewer: platform filter, per-version funnel from the existing `funnel.csv`, counts and ranges, build picker.
   Works immediately on the 1.32–1.50 data already downloaded.
3. Cross-fetch merge and accumulation (section 2), and a scheduled fetch.
4. Sessions carry `buildId`; per-build missions, exits, sessions, new vs returning.
5. Over-time view with key numbers and annotations.
6. Investigate a version-split exits export from Run.

Data logic stays in `scripts/player-observation.ts` with unit tests for: version splitting, no cross-row summing, the
merge rule (partial/complete), pooling, Wilson ranges, and builds with no log entry ("unknown build").

## Open questions

- What threshold should make a build "enough players to judge"? (Default proposed: 20 phone players.)
- How should the version label be captured at deploy: automatically (needs verification) or typed in?
