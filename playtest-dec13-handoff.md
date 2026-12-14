# Handoff: Dec 13 playtest fixes (arms, victory bar, post-mission nav, system map, sniper cost)

You are the orchestrator for this work. The user wants it **token-efficient**: split into sections → tasks, and give **each task a fresh subagent** (spawn a new agent rather than continuing a long one). Each section works on **its own branch + git worktree**. Do not build anything yourself beyond setup/merging.

Base: `master` (was `381750f` when written). Other agents are working on the main-menu UI on their own branch (`task/command-room-ui`, worktree `../pluto-battle-wt/command-room-ui`) — don't touch it.

## Ground rules for every subagent (paste into each brief)
- Follow `CLAUDE.md` / `AGENTS.md`: commit only your own changes; collision via `src/world-collision.ts`; soldier visuals only in `src/soldier-model.ts`; sounds via `src/audio-bus.ts`; 3D models per `art/MODELING.md`.
- Work only inside your assigned worktree. Run typecheck + relevant tests before committing.
- Reply with a ≤5-line summary: what changed, files, commit hash, anything unverified.
- Don't change the look of things you weren't asked to change.

## Setup (orchestrator)
- Git in this folder needs **delete permission** (otherwise commits leave `.lock` files and checkouts fail). Request it once for the repo folder before creating worktrees.
- Worktrees go in `../pluto-battle-wt/<name>` (existing convention).

## What the user asked for (source of truth)
1. **Dropship arm placement.** Each unlocked weapon adds an arm to the dropship (tap the arm to deploy that soldier type). Currently arms attach in order: bottom-right, then bottom-left, then a top corner — looks lopsided. Wanted:
   - 1 arm: comes down from the **top centre**.
   - 2 arms: from the **centre of the left and right sides**.
   - 3 arms: **top centre + bottom-left + bottom-right corners** (triangle).
   - 4 arms: **one per corner** (same as today's 4-arm look).
   - 5+: evenly spaced, one at the top, rest spread around evenly.
   - Keep the arms' existing look exactly (concave curve inward toward centre). Only where they attach / which way they reach changes.
2. **Victory status bar** (top bar after winning: "Victory · N dead · credits · promotions ready", a "View report" button and a down arrow):
   - Remove the "View report" text; the down arrow alone expands the report.
   - Bottom buttons: while any promotion is pending, show **only** Promote (or **Promote all** for multiple). **Never** show Return to ship (or Next mission) at the same time as Promote. After promoting, show Return to ship (and Next mission when applicable).
   - This was fixed once before and regressed — find out why and add a regression test.
3. **Next mission** (after a win that isn't the planet's last mission): must go **straight into the deploy screen/gameplay of the next mission**, not back to the ship's planet/mission-select menu. **Return to ship** is what goes to the planet menu.
4. **After capturing a planet**: on the "Planet captured" screen, **View map** must zoom out to the **solar system map**, not stay on the captured planet.
5. **Solar system map**:
   - Captured planets need a clear visual indicator (icon/shading/effect — designer's choice).
   - The purple "your ship is here" marker is too hard to see: unclear what it is, unclear if flat or 3D. Give it an outline and make it read clearly as the player's ship.
6. **Sniper rifle cost: 30 → 10 credits.**

## Sections & tasks

### Section 1 — Arm layout · branch `task/arm-layout`
Likely files: `src/cockpit-arms.ts` (also check `src/mothership-arms.ts`, `src/hatch-scene.ts`, `src/hatch-deploy.ts`).
- **1a (one agent):** Replace order-based anchor slots with a count-based layout: 1 top-centre; 2 mid-left/mid-right; 3 top-centre + bottom-left + bottom-right; 4 corners; n≥5 evenly spaced at angle −90° + i·360°/n projected onto the frame edge. Keep arm geometry/curve; only the anchor and reach direction change. Add a pure `armAnchors(count)` with a unit test; screenshot-check 1–5 arms.

### Section 2 — Victory bar · branch `task/victory-bar`
Likely files: `src/result-summary.ts`, `src/mission-battle.ts`, `src/report.css`, `src/campaign-views.ts`.
- **2a (one agent):** `git log -S "Return to ship"` (and similar) to find the earlier fix and what reverted it. Remove "View report" label (keep chevron as the expand control). Implement a strict button state: promotions pending → only Promote / Promote all; none pending → Return to ship (+ Next mission if there is one). Add a regression test asserting Promote and Return/Next are never visible together.

### Section 3 — Post-mission navigation · branch `task/post-mission-nav`
**Start after Section 2 is merged** (both touch the result bar). Likely files: `src/campaign-views.ts`, `src/frontend-navigation.ts`, `src/navigation.ts`, `src/mission.ts`, `src/journey.ts`, `src/frontend-controller.ts`.
- **3a (agent 1):** Next mission → launch the next mission's deploy screen directly. Return to ship → planet/mission-select menu (unchanged).
- **3b (agent 2, fresh, after 3a commits):** Planet captured → View map → solar system map.

### Section 4 — System map readability · branch `task/system-map-markers`
Sequential (same renderer). Locate the solar-system map renderer first (grep for the ship/location marker).
- **4a (agent 1):** Captured-planet indicator. Default proposal: player-coloured ring/halo + small "captured" badge, slightly desaturate captured planets so open targets pop. Return a screenshot.
- **4b (agent 2, fresh):** Ship marker: recognisable ship silhouette, dark outline/rim, real shading for volume, subtle bob/pulse to read as "you are here". Return a screenshot.

### Section 5 — Economy · branch `task/sniper-cost`
- **5a (one agent, a small model is fine):** Sniper rifle cost 30 → 10. Find the source of truth (content/config — check `content/`, `src/armory.ts`, `src/equipment.ts`, `src/credit-shop.ts`, `game.config.*.json`), not just the UI label. Update any tests/fixtures.

### Section 6 — Integration (orchestrator + one fresh agent)
- Merge order into `master`: 5 → 1 → 4 → 2 → 3 (rebase 3 onto 2). Full typecheck + test run on master.
- **6a (fresh agent):** Browser playthrough with screenshots: arm counts 1–5; victory with a pending promotion, then after promoting; Next mission goes straight to deploy; capture → View map lands on system map; captured-planet indicator and ship marker visible.
- Remove the task worktrees when done.

## Scheduling
Run Sections 1, 2, 4, 5 in parallel (≤5 agents at once). Section 3 after Section 2 merges. Section 6 last. Report back to the user with a short summary and screenshots from 6a.
