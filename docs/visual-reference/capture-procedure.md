# Capture and refresh

Run from the game repository root with the pinned dependencies installed (`npm ci`, Node 22.14+). `scripts/battle-browser.mjs` uses Playwright Chromium or `BATTLE_CHROMIUM` if configured. `BATTLE_SOFTWARE=1` opts into SwiftShader; record that distinction when comparing appearance. No hosted credentials or deployment are needed.

## Repeatable automated capture

```powershell
node scripts/capture-visual-reference.mjs
node scripts/capture-visual-reference-editor.mjs
node scripts/index-visual-reference.mjs
```

The game capture builds the **actual working tree** into ignored `artifacts/visual-reference-build/` using Vite, bundled Three.js, browser-test mode and the existing DEV tools. It uses a separate Playwright browser context and routes an artificial local origin to those disk files, following the repository's browser-test fallback. It neither needs a listening server nor changes runtime source. The main ship presentation is explicitly requested with `?frontend=ship` because automated browsers otherwise select the plain button frontend.

The capture bundle intentionally includes the existing DEV console to prepare unlocks, ranks and outcomes. **Never deploy it.** Production deployment remains the normal project workflow. These browser tools are not evidence of arbitrary network or backend support in hosted Run.

The editor capture builds its separate entry point into `artifacts/visual-reference-editor-build/`. Its three file-read API responses are served from existing content files; every non-GET request is rejected. It selects saved levels and enters playtests without saving, regenerating terrain or uploading previews.

For a targeted refresh, set `VISUAL_PHASES` to a comma-separated subset of `menus,levels,details,refine,enemies,vehicles,explosions,supplement,variants,sandbox`. `refine` supplies the final isolated weapon angles, resolved ability frames, hit/death feedback, projectiles and replay. `enemies` explicitly sets the flat documentation terrain's biome and rebuilds the renderer so canonical enemy dressing appears without cliffs occluding the closeup (the flat URL normally bypasses biome dressing). `vehicles` frames by hull yaw; `explosions` validates its full 3D blast point. These passes run after the general `details` pass in the helper's fixed order. Each run merges records by path. The default includes all these passes. Set `VISUAL_SKIP_BUILD=1` only when the existing capture bundle exactly matches the source you intend to document; otherwise stale assets/content will be captured. Clear that variable for a full refresh.

```powershell
$env:VISUAL_SKIP_BUILD = '1'
$env:VISUAL_PHASES = 'refine,sandbox'
node scripts/capture-visual-reference.mjs
Remove-Item Env:VISUAL_SKIP_BUILD, Env:VISUAL_PHASES
```

Run the capture scripts sequentially because they share the manifest and stable filenames. If refreshing against intentionally changed visuals, keep the old library in Git history and review the new image diff. Do not refresh the library merely to absorb unexplained differences.

## State preparation

- Fresh contexts start from a new standalone profile. Initial menus, locked progression and unaffordable Armory offers are captured before cheats.
- Existing dev commands `all`, `complete`, `reopen`, `win` and `lose` prepare alternate states. Reopening every campaign re-locks progression gates; capture the starter Epsilon campaign first, then mark Epsilon complete to inspect later planets. No real credit purchases are performed.
- Missions are opened through the real ship UI and actual content library. The eight published missions use the game route; six remaining saved levels use editor playtests. IDs in filenames survive display-name changes.
- Terrain screenshots use seed `74319` for each archetype. Biome captures use compatible shapes (`ice` for snow, `canyon` for canyon), since the sandbox applies only explicit biome palettes and does not remap every `paletteFrom` case.
- Equipment, rank geometry, abilities and prop closeups use existing debug APIs on the running sandbox. They are staged render references, not claims that those states arise naturally at the start of a campaign.
- Model/prop/effect exports call the same WebGL renderer and export its canvas pixels with `toDataURL`; they exclude HTML overlays. Full screen references use ordinary Playwright viewport screenshots.
- Pending and resolved abilities are separate frames. Resolution advances past the configured delay, not an assumed fixed duration. Manifest entries record the resolved simulation tick/state.
- The icon sheet reuses literal SVG paths from the canonical files; its labels/layout are documentation tooling.

## Manual local capture

Use `VISUAL_PHASES=tanks` for the six staged tank views. Run `node scripts/campaign-expansion-smoke.mjs` and `node scripts/campaign-expansion-editor-smoke.mjs` for the campaign expansion screens. The scripts use isolated browser storage and route editor writes to an in-memory fixture.

1. Run `npm run dev` and open the printed URL with `?frontend=ship`. If loopback is unavailable, use the automated disk-routing workflow above.
2. Set a 390×844 portrait viewport at scale 1 for comparison; also check a wide desktop viewport. Wait for boot, ship arrival, cover fade, fonts and model loading to finish.
3. Capture title → Start → Command & Control → planet preview → Attack → globe → selected mission → Deploy → cockpit → Launch → battle → results → capture receipt. Inspect Settings/audio, Armory at top and scrolled, Squad Management and its subpages.
4. Use isolated throwaway profiles for progression, destructive confirmations and forced outcomes. Cancel reset/delete dialogs. Do not touch a real hosted save or make a credit purchase just to obtain a screenshot.
5. Pause the simulator for composition. Use `?sandbox=1&map=canyon&terrain=74319`, `?biome=jungle`, or `?flat=1` for a known scene. Existing dev APIs are described by `src/main.ts`, `src/mission-battle.ts` and the browser smoke scripts.
6. For the editor run `npm run editor`, open the printed URL, choose a saved level and Test level. Do not press Save or Generate terrain unless separately authorized to change content.
7. Save each new capture under the appropriate category, add its route/state/viewport and provenance to the manifest, regenerate the index, and review it at full size.

The campaign-loop browser test can refresh the fixture sequence with `npm run build:browser-fixture` and `node scripts/pluto-loop-smoke.mjs`. It writes screenshots into `artifacts/pluto-loop/run-2`. `node scripts/bridge-review.mjs` exercises travel, rear sites, and tap regions and also captures the authored single-site globe. Review files before copying them into the library. Label borrowed missions and seeded outcomes in the manifest.

Run `node scripts/income-smoke.mjs` for the 390×844 staggered payout and 320×568 pending time captures in `artifacts/income-smoke/`. Review those files before copying them into `screens/`. The script seeds captured planets in an isolated standalone build, and the credit packs appear disabled.

## Review and verification

Run `node scripts/index-visual-reference.mjs` after capture. It checks PNG signatures/dimensions, image-to-manifest coverage, all authored level IDs, local Markdown links and source/image hashes, then writes `catalog.md`, `asset-index.md` and `verification.json`. Missing files, broken links, page errors and outstanding capture failures fail verification; a valid file header does not prove the intended visual state. Run `python scripts/review-visual-reference.py` (Pillow required) to decode every image and create disposable review contact sheets under `artifacts/visual-reference-review/`.

Actually open representative images from every category, including all contact-sheet thumbnails during a broad refresh. Look for loading covers, blank canvases, tiny or obscured subjects, incorrect camera angles, repeated states and an effect still pending despite an active filename. Validate all images decode and have nonuniform pixels with an image decoder. This is visual documentation work; a full simulation/performance suite is not a substitute for looking at the images.

Update [coverage](coverage.md) when a capture is missing or newly added, and update [style](style-guide.md) only after examining current screenshots and source. Link existing assets rather than copying GLBs, textures, maps or art into this directory. Keep concept art and historical captures explicitly separate.
