# Editor audit — 2026-12-07

Read-only audit. Nothing was edited, merged or checked out. I built the editor branch from a `git archive` copy in a temp folder.

## TL;DR

The simple editor was never removed from master. It is still in `editor/` and runs with `npm run editor` (http://localhost:5182). It typechecks and builds on master today. It writes straight to `content/library.json`, which the game bundles. The "standalone app" is the separate `editor` branch, which saves to RUN cloud drafts. That branch is 210 commits behind master and is not needed for today.

**Fastest path to biome levels by 4 pm:** lay out levels in master's editor now. When the biome config lands, set each level's biome by hand in `content/library.json`, or add one dropdown to the editor (about 30 minutes). Details are in section 5.

## 1. Where the editor lives

| Location | What it is | State |
|---|---|---|
| `editor/` on **master** (and `menu-ship-port`) | The simple level and campaign editor. It became its own dev app in `b5e587d` (2026-11-13), separate from the game build, and uses `vite.editor.config.ts`. | Current. It was last changed in `15c5683` (2026-11-27, squads), and mockups were added in `fef36e0` (2026-12-03). |
| Local branch **`editor`** (tip `41ac3dc`, 2026-11-23) | The standalone RUN version, published as "Editor v1.4.0". It has RUN UGC draft/live content, a team-content import plugin, `releases/*.json`, `.env.hosted-*` modes, firebase and RevenueCat. | Not pushed: `origin` has only `master`. |
| `../pluto-mobile` | An older, unrelated editor-first prototype ("Plutonian combat sandbox"). It is not a git repo. | Ignore it. |
| `prototypes/studio/`, `studio-editor-plan.md` | A scene-editor prototype that uses WebGL stand-ins rather than real levels. | Prototype only. |

- **Last master commit before the standalone work started:** `78627aa` (2026-11-19, "Save gameplay updates, source assets, and implementation plans"). The `editor` branch's first unique commit, `cacccad` ("Add RUN workspace authoring…"), sits on top of it.
- **In-repo editor:** it never left master, so there is nothing to restore. `master` HEAD `f3ca5a7` has the latest version.
- **Authorship:** all 15 commits unique to the `editor` branch are authored by Bo Banducci.

## 2. How levels are stored and loaded

- **File:** `content/library.json`, which holds `{ version: 1, levels: Level[], campaigns: Campaign[] }`. It has 12 levels and 2 campaigns, Zenovia IV and Sectoid Prime. The schema and validator are in `src/content.ts` (`Level`, `Campaign`, `parseLibrary`).
- **Loading:** `src/content-library.ts` imports the JSON at build time and runs it through `parseLibrary`. An invalid file throws at startup. A campaign plays its `levels` array of level ids in order (`src/campaign.ts:56`).
- **Fields that decide a level's look today:**
  - `terrain`: an archetype id from `ARCHETYPES` in `src/terrain-archetypes.ts`. There are 11: canyon, terraces, craters, massif, valley, mesas, blades, ice, badlands, fortress, escarpment. Each sets the landform generator plus a full palette for ground, cliff, rocks, sky, lights and backdrop.
  - `seed`: picks the layout.
  - `appearance`: optional `{ground, rock, sky}` hex colours that override the palette (`src/mission.ts:90`).
- **Override to watch:** a campaign's `appearance` replaces every level's `appearance` (`src/campaign.ts:164`: `campaign.appearance ?? level.appearance`). Zenovia IV sets one, so a per-level look inside that campaign is ignored. New biome levels should go in a campaign with no `appearance`, or the biome work has to change that line.
- **Can a level be made by hand?** Yes, and it has been done before: `74fe20f` added "Editor-Test-11-23" to the campaign by editing only `content/library.json`. To do it:
  1. Copy an existing level object.
  2. Give it a new unique `id` matching `[\w-]{1,80}`, such as `green-01`.
  3. Change `name`, `terrain` and `seed`.
  4. Add its id to a campaign's `levels`.
- **Validator limits:** positions are percentages from 3 to 97, width 12–100, length 16–130, enemies at most 500. Unknown extra fields are ignored rather than rejected. That means a new `biome` field won't break loading, but nothing reads it until the biome work does.
- **What you lose by hand-editing:** the map preview and the placement checks for enemy groups and spawns. The editor's playtest gives you those.

## 3. Does the standalone editor still run?

- **Build:** the `editor` branch snapshot passes `tsc --noEmit` with 0 errors, and `vite build --config vite.editor.config.ts --mode playground` succeeds. Its deps differ from master's (it adds firebase and `@revenuecat/purchases-js`), but the build passed using master's `node_modules`.
- **Not verified:** I didn't open it in a browser. Its real save path goes through RUN UGC drafts (`src/run-content.ts`, `scripts/team-content-plugin.ts`), which need `RUN_TEAM_APP_ID`, `RUN_TEAM_DRAFT_ID`, a RUN login and `RUN_ENABLE_TEAM_IMPORT=1`. Playground mode may fall back to local data, but I didn't check.
- **Distance from master:** 210 commits behind and 15 ahead. The merge base is `b157ff8` (2026-11-23).
- **What breaks:** a dry-run merge (`git merge-tree`) of master into `editor` gives **17 conflicting files**:
  - README.md
  - package.json and package-lock.json
  - vite.editor.config.ts
  - src/: campaign-storage, campaign, corpse-renderer, frontend-controller, frontend-menu, game-settings, mission-attempt, mission-battle, mission-replay, placeholder-frontend, renderer, ship, sniper-model
- **Content drift:** its `content/library.json` lacks the Editor-Test-11-23 level that master has, and its `editor/` differs from master's by about 200 lines in each direction.
- **Without a merge:** it renders levels with the Nov 23 game code, so it would show none of today's biome work.

## 4. How the editor chooses a biome

- **Current mechanism:** there is no biome concept yet. `BATTLEFIELD-PLAN.md` doesn't exist and no branch mentions "biome".
- **Terrain:** the editor's only look control is the **Terrain type** dropdown, built from `ARCHETYPES` (`editor/views.ts:58`) and saved to `level.terrain` (`editor/app.ts:290`).
- **Colours:** neither editor has a UI for `appearance`. Those colours were added to the JSON by hand.
- **Map preview:** it uses the game's own `levelTerrain` from `src/mission.ts`, so if the biome config also drives terrain generation, the preview will follow it automatically.
- **Picking up the biome config in master's editor:**
  1. **Dropdown:** add a "Biome" `select()` next to Terrain type, built from the config's list. Copy the `ARCHETYPES` pattern: about 5 lines in `views.ts` and 1 in `app.ts`'s field handler. A fourth biome then shows up with no further editor work, because the list comes from the config.
  2. **Data:** add `biome?: string` to `Level` and check it in `level()` in `src/content.ts`. The biome agent will probably do this anyway.
  3. **Preview (optional):** colour the 2D map by biome.
  4. **Time:** about 30–45 minutes once the config's shape is known. Most of it depends on whether biome sits beside `terrain` or replaces it. If it replaces it, swap the dropdown's source instead of adding one.
- **Standalone editor:** it would need the 17-file merge first, then the same change.

## 5. Recommendation for 4 pm

| Option | Estimate | Notes |
|---|---|---|
| **(a) Hand-edit `content/library.json`** | ~10–15 min per level after the biome config lands | Works today, with no tooling risk. It's blind: no map preview or placement checks. |
| **(b) Use master's in-repo editor and add a biome dropdown** | 0 min to start using it, plus ~30–45 min for the dropdown | Nothing to restore; it's already on master and builds. It gives a real terrain preview and playtests. |
| **(c) Update the standalone `editor` branch** | 3–5+ hours | It needs a 17-conflict merge across core game files, RUN credentials and env setup, and its save path goes to cloud drafts rather than the repo. Not viable today. |

**Do (b), with (a) as the fallback:**

1. **Now:** run `npm run editor` on master and build the levels you need: terrain type, seed, enemy groups, spawns and campaign order. Biome won't change those, so the work carries over.
2. **When the biome agent merges:** add the Biome dropdown, or skip it and type `"biome": "<id>"` into each level in `content/library.json`.
3. **Check the campaign-colour override:** put the new levels in a campaign without `appearance`, or confirm the biome work handles `src/campaign.ts:164`.
4. **Coordinate on `library.json`:** that agent may also edit it, for example to add biome ids to existing levels. Pull its merge before saving from the editor, because the editor rewrites the whole file on save.
