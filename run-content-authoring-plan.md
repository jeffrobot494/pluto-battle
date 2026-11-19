# RUN editor, whole-workspace publishing, and local Playground: implementation handoff

Revised November 19, 2026 for a two-person team with zero players. This is an implementation plan, not a record of completed implementation or deployment. Read the current checkout and applicable AGENTS.md instructions before changing code.

## 1. Objective and product decisions

Adapt the existing editor so a nontechnical teammate can author levels, campaigns, and gameplay settings in a RUN-hosted app, playtest them, save them, and publish them to the public game without GitHub, builds, terminal commands, or developer involvement in routine content updates.

The developer runs the same frontend and SDK content adapter locally through RUN Playground. A local button copies the hosted team workspace into Playground.

These decisions supersede the earlier per-document storage, selected-publication, catalog/manifest, publication-history, and import-merge proposals:

- One repository; incrementally adapt the existing game and editor. Do not rewrite either.
- Two hosted RUN apps: Development (existing editor plus playable game) and Public (game only), owned by the same RUN creator.
- Reuse the shared gameplay code and RUN SDK. No Railway, custom hosted API, or PostgreSQL.
- Save the complete authoring workspace as one snapshot. Publish the complete saved workspace as one live snapshot. Prefer one UGC record for each, subject to a measured size check.
- Saving changes drafts only. Publishing replaces all live content in the already-deployed Public app; it does not deploy code.
- Keep the existing campaign availability/selection controls. Publish all workspace data, including those choices; do not add per-campaign publishing. Campaigns are not expected to share levels. If they do, whole-workspace publication includes all affected campaigns together.
- Local import replaces the entire local draft snapshot. No merge, conflict detection, import provenance, or preservation of local experiments is required. Explain the overwrite and let the developer export first.
- The hosted editor engine may run ahead of the Public engine to author unreleased content. Engine build equality is not required. Publishing content that needs unreleased code is a team coordination responsibility in V1.
- Repository JSON remains initial seed data, deterministic fixtures, bundled fallback, and portable exports; it is not the primary authoring database.
- There are no players to preserve. Incompatible player progress resets automatically into normal gameplay. Do not add migrations, campaign version pinning, a blocking mismatch screen, or persistent saves merely to implement this rule. The current public flow uses in-memory campaign progress. Revisit continuity at 100 players.
- Reliable author saves still matter. Player reset policy never authorizes deleting drafts.
- V1 assumes one person edits or publishes at a time. No cross-session locking or concurrent-edit guarantees.

The implementation should be: move the existing editor's complete content snapshot into RUN storage, then add publish and local import. Add storage structure only when a measured platform limit requires it.

## 2. Current implementation to build on

Workspace: `C:\Users\jeffr\Documents\my-games\mobile-games\pluto-battle`.

The working tree contains existing modifications and untracked assets/plans. Inspect `git status`, re-read current files, and preserve all existing work. Do not reset, clean, overwrite unrelated changes, or indiscriminately stage files.

| Current file/area | Relevant behavior |
| --- | --- |
| `package.json` | SDK 5.36.0, Three 0.170.0, Vite 6.4.5, TypeScript 5.9.3 at preparation time. Development, editor, build, deploy, unit-test, and browser-smoke scripts exist. Node 22.14+ is documented. |
| `vite.config.ts` | RUN shared-library build plugin, relative assets, ES2022, development file-export and tuning-default endpoints. Browser-test builds bypass RUN library externalization. Playground integration needs checking. |
| `vite.editor.config.ts` | Editor server on 5182 with GET/PUT repository JSON endpoints. These are development-only, not a hosted RUN backend. |
| `editor/main.ts`, `editor/app.ts`, `editor/views.ts` | Existing frontend and authoring workflow. Replace initialization/storage and preserve controls. |
| `editor/storage.ts` | Fetch-based library/settings/tuning storage to replace with the SDK path. |
| `editor/scenes.ts`, `editor/playtest-deploy.ts`, `editor/app.ts` | Existing preview/playtest machinery to reuse. |
| `src/content.ts` | Domain types, logical IDs, parsing, validation, and some economy constants. |
| `src/game-settings.ts` | AI profiles, ranks, controls, Armory prices, and Just Tap settings with shared defaults/parser. |
| `src/tuning.ts`, `src/tuning-panel.ts` | Existing tuning registry, fields, ranges, help, and parser. |
| `src/content-library.ts` | Synchronous imports of the three repository JSON files; retain for seeds/fixtures/fallback. |
| `src/ship.ts` | Bundled globals and module-scope content context; currently uses `memoryCampaignStorage()`. Inject loaded content instead. |
| `src/campaign.ts`, `src/campaign-storage.ts` | Campaign rules, fingerprint, and storage. Replace blocking mismatch behavior with reset; do not build migrations. |
| Mission, simulation, renderer, terrain modules | Shared gameplay; keep SDK transport out of battle logic. |
| `src/rundot-storage.ts`, `src/platform.ts`, `src/analytics.ts` | Existing host detection/fallbacks; audit for Playground. Window nesting alone is insufficient. |
| `content/library.json`, `content/game-settings.json`, `content/tuning-defaults.json` | Preserve authored values and logical IDs when seeding. |
| Tests and browser smoke scripts | Adapt content injection and obsolete mismatch expectations; preserve unrelated changes. |

The installed CLI reported 7.27.0 during planning. `ugc get` supports `--game-id`, `--save`, and `--target-app-id`; verify actual installed commands/output rather than inventing flags.

## 3. Runtime topology and access

```text
Local Vite + RUN Playground
  same editor, gameplay, and SDK content adapter
  separate local draft/live records
  Replace local content with team content -> local-only CLI helper -> hosted draft (read only)

Hosted Development app
  editor + playable game
  private shared draft snapshot + public live snapshot in RUN UGC

Hosted Public app
  game-only build
  cross-app reads of the fixed live record in Development's namespace
```

Use explicit configuration for environment, app role, app IDs, draft ID, live ID, and content source. App/record IDs are nonsecret; credentials are not browser configuration. Fixed record IDs keep ordinary content updates independent of code deployment.

Playground uses a separate backend and can be reset. Hosted IDs do not resolve to the same data there. Hosted drafts and portable exports are the durable source for local imports. Use distinct local and hosted configuration. [Playground documentation](https://github.com/series-ai/venus-sdk-docs/blob/main/rundot-developer-platform/playground.md).

Verify that the two hosted apps actually share the required creator identity. Explicitly configure private draft permissions and public read access to live content. Both teammates must be able to read/update the fixed records. UGC entry ownership/collaboration differs from app editor roles; provision both as needed. A third account must not read private drafts or modify official records. Do not infer privacy from an unlisted Development app. [UGC reference](https://github.com/series-ai/venus-sdk-docs/blob/main/rundot-developer-platform/api/UGC.md).

## 4. Small content model and services

Use one complete snapshot envelope containing a format version, library, game settings, tuning defaults, and minimal save/publication metadata such as an operation ID and timestamp. Preserve existing level/campaign/profile logical IDs. Storage entry IDs are transport addresses, not domain IDs.

Prefer exactly two fixed UGC entries per environment:

- **Draft:** private complete workspace, updated by Save/autosave.
- **Live:** public complete saved workspace, replaced by Publish.

Before choosing this layout, serialize the actual combined envelope and measure its UTF-8 byte size. RUN documents a default 100 KB `data` limit and 100 entries per user per app; verify configured limits and leave practical headroom. If it fits, use single-record writes. Do not add manifests, a separate catalog pointer, dependency records, content-addressed storage, or cleanup jobs preemptively.

If the package does not fit, document the measured size/limit and use only the minimum chunking required. A chunked implementation must assemble and validate the complete snapshot before activation and retain the old usable snapshot on failure. Do not claim pointer-last makes in-place updates to referenced records atomic. Keep chunk storage bounded; do not accumulate publication history or partial uploads indefinitely. Exceeding a size limit must produce a useful error, never truncate content.

Use a small shared service and SDK adapter. Responsibilities are load/save draft, load/publish live, validate/assemble snapshot, and portable import/export. Test fakes are sufficient; no permanent filesystem authoring adapter or generic repository framework.

Pass ordinary validated data into gameplay, for example `{ library, settings, tuning }`. Replace bundled-global consumers on gameplay paths. Editor playtests receive a copy of their current draft through the same game functions; no duplicate engine. Keep network/storage calls out of simulation code.

## 5. Preserve the editor and expose gameplay settings

Reuse the existing frontend, including map generation, placement, deployment modes, campaign ordering/availability, Army setup, AI profiles, ranks, controls, Just Tap settings, Armory prices, and playtests.

- Preserve existing settings controls and add mission tuning using the current registry, ranges, units, labels, and help.
- Audit hardcoded designer-facing economy/gameplay values, including in-mission prices, rewards, and starting-resource defaults. Move appropriate values into shared settings and connect their actual consumers.
- Keep Armory unlock prices distinct from in-mission equipment prices.
- Preserve explicit level-field precedence over global defaults. Use shared validation/default definitions rather than duplicating bounds in controls.
- Keep algorithms, item identities, model code/weights, capacity constraints, rendering, and diagnostics in code. No asset-upload system or generic code editor.
- Keep authored configuration distinct from player audio/control preferences and developer-local tuning overrides.

Workflow: change -> playtest -> save -> publish all saved content. Public gameplay remains unchanged until Publish.

## 6. Saving and basic author protection

Initialize the SDK, authenticate, check team permissions, and load the complete draft snapshot.

- Use explicit Save plus simple debounced autosave through one serialized queue. Disable overlapping Save/Publish/Import operations in the current editor session.
- Show Saved, Saving, and Could not save accurately. Track edits made during an in-flight save so an older response cannot mark newer edits saved or replace them.
- Save the complete captured snapshot in one record write. Do not save library/settings/tuning independently.
- Keep unsaved edits in memory after failure and offer Retry. Warn before leaving with unsaved work where supported. Browser close/reload may still lose unsaved edits; V1 does not promise durable offline recovery.
- Distinguish a missing first-time draft from denied access, network failure, and invalid content. Never turn a failed read into an empty saved workspace or automatically reseed over it.
- Use a save operation ID/readback if needed to resolve an uncertain response. No persistent operation journal or recovery framework.
- Document one active editor at a time; last write wins across sessions. No leases, CAS investigation project, live co-editing, or cross-session stale-write guarantee.
- Provide portable Export and file Import for backup/recovery, using the same snapshot format. File import validates before replacing drafts and never publishes automatically.

There is no revision history, checkpoint system, or automatic backup service in V1.

## 7. Publish all saved content

The editor provides **Publish all saved content**, a simple saved/published status, and **View live game**. Make clear that publication replaces the entire live workspace, including global settings and campaign availability.

1. Flush pending saves and capture one stable complete saved snapshot. If saving fails, stop publication. Later edits remain draft changes.
2. Validate the full proposed live snapshot with shared library/settings/tuning parsers, reference checks, `missionIssue`, `publicationIssue`, and deployment validation where applicable. Report actionable campaign/level/field errors. Draft-only unavailable campaigns may remain incomplete; all playable public campaigns must be valid.
3. Confirm the serialized envelope fits the actual record limit.
4. Replace the fixed live record with that complete snapshot in one write. Never edit live content while saving drafts.
5. Confirm success from the returned record or readback. If the response is uncertain, compare the live operation ID/payload before claiming success or retrying. Retrying the same fixed-record replacement must not create duplicate records.

Verify actual public-reader access and moderation/status behavior using a nonmember account during integration testing. An author's successful read alone is insufficient. Handle publication rejection/failure visibly; do not announce that the game updated when it did not. If moderation can hide the fixed live record, the public loader must still provide its bundled fallback.

No selected-campaign merges, settings-only releases, dependency uploads, catalog switch, publication history, or Restore previous publication in V1. To remove a campaign from gameplay, change its availability/selection in the draft and publish the whole workspace. A valid selection with zero available campaigns is allowed.

Publication is not code deployment. Never put deploy keys in the editor. New mechanics still require developer-deployed supporting code.

## 8. Editor/public engine versions

The hosted Development engine may intentionally be newer than Public. Local unfinished changes do not automatically deploy to either hosted app. Use the same gameplay source/modules within each build, without requiring identical deployed builds.

Use one small content-format version when the payload's shape or interpretation changes; do not bump it for every build. The public loader rejects unsupported formats and uses fallback. This is payload validation, not a full guarantee that all content works on an older engine.

For V1, team coordination governs when content requiring new code can go live. Put a concise warning by Publish that unreleased mechanics require the Public code deployment first. Do not add a build-equality gate, compatibility matrix, deployment orchestration, or automated feature negotiation. Authoring unreleased content remains supported; selective publication can be reconsidered if whole-workspace publishing becomes an actual obstacle.

## 9. Public game loading and progress

- Load the configured fixed live record through SDK cross-app reads; validate and assemble the complete snapshot before gameplay uses it.
- Refresh at a clear boundary such as campaign selection. Never replace settings during a running battle. Keep the active battle's ordinary in-memory snapshot; no historical-content lookup.
- Bound network waits and offer retry with a bundled validated seed fallback. A persistent last-known-good cache is deferred. Keep an already-loaded usable snapshot in memory when a refresh fails.
- A valid package with zero available campaigns shows **No campaigns available**. It must not trigger fallback or resurrect seed campaigns. Missing, inaccessible, malformed, and unsupported packages are load failures and may use fallback.
- Test signed-out/anonymous cross-app reads on the actual host. UGC and Access Gate documentation differ; do not assume authentication behavior. Do not introduce mandatory player login without establishing a need. Report an integration limitation if anonymous users cannot receive published content. [Access Gate reference](https://github.com/series-ai/venus-sdk-docs/blob/main/rundot-developer-platform/api/ACCESS_GATE.md).
- If existing progress is incompatible with the newly loaded context, reset automatically and enter normal flow. No mismatch screen, migration, persistent-save expansion, or old-campaign resolution. Network failure alone is not a progress mismatch.
- Preserve unrelated player audio/control preferences.

## 10. Local Playground and overwrite import

Normal local editing/playtesting uses the same SDK content adapter as hosted editing. Add supported Playground Vite integration and required dependencies according to installed SDK docs. Pin justified dependency changes; do not blindly upgrade SDK/CLI.

Centralize explicit runtime/host detection for SDK initialization, storage, platform, and analytics. Do not rely only on iframe nesting or undocumented globals. Playground settings use SDK storage where applicable.

The required button is **Replace local content with team content**. It imports the hosted complete draft by default, including all library data, profiles, settings, tuning, order, and availability. Show source, overwrite confirmation, progress, and result. Explain that local experiments will be overwritten and offer the existing Export action first. Repeated import replaces the same local draft record, preserving domain IDs without duplication. Import does not publish locally or change the hosted source.

Preferred transfer:

1. A local-only Vite/Node helper reads an allowlisted hosted draft through the authenticated installed RUN CLI.
2. Use documented structured output or `ugc get --save`, parsing files server-side. Verify actual CLI access to the shared private draft; do not scrape pretty terminal output or inspect credential files.
3. Return a portable snapshot to the browser, validate it completely, then replace the fixed Playground draft through the ordinary SDK adapter. No storage-reference remapping is needed for the single-record layout. If measured limits required chunking, remap only transport references.
4. Failed transfer/validation leaves the current local draft unchanged. Report an uncertain destination save and allow retry; do not claim success prematurely.

The helper never writes hosted records. Credentials stay server-side; one-time developer `rundot login` is acceptable. The teammate needs no CLI.

Use `execFile`/`spawn` argument arrays, fixed commands/app IDs, validated record IDs, timeouts, bounded output, and temporary files. No shell-built commands. Bind privileged import to loopback with Host/Origin checks and request authorization; the existing LAN-bound dev server must not expose authenticated reads. Keep ordinary phone testing possible with the privileged helper disabled. Exclude the helper from both hosted builds.

Manual file import/export is backup/recovery, not a substitute for the required button. If a documented SDK transfer path is simpler, use it only after proving cross-environment support. [RUN CLI](https://github.com/series-ai/rundot-cli-releases).

## 11. Builds, bootstrap, and rollout

- Implement on `codex/run-content-authoring` in a separate Git worktree, leaving the original checkout available for other work. The reviewed starting checkpoint is `78627aa` on `master`; it includes the gameplay/assets/plans previously uncommitted. Include subsequent committed plan updates in the worktree's starting point. Check current status before setup and do not lose newer work.
- The current repository branch is `master`; `main` below is the agreed development-branch name, not an existing branch assumption. Establish the development/production branch convention deliberately. Choose `production`'s starting commit from the actual deployed Public build if known; do not assume the current development checkpoint matches production. Branch creation alone must not deploy anything.
- Use only the hosted Development/editor app and the existing Public game app. No second production version or additional hosted test app is required. The editor owns its private draft and public live records; Public reads that live record. Playground alone has separate local data. A Git worktree isolates code, not RUN accounts or hosted records.
- Keep the existing Public deployment until its loader is ready, then test the real integration by updating that same Public app. With zero players, no parallel production rollout, player-preserving cutover, or extra hosted test-record namespace is required. Keep deployments explicit and within the implementing task's authorization.
- Keep one repository with `main` for ongoing development and hosted Development/editor deployments, and `production` for released code and Public deployments. Feature branches are optional for unfinished work. Both branches contain the game, editor, and shared code; do not maintain separate copies of the engine.
- Local development runs the currently checked-out branch against Playground. The hosted editor and Public app each keep their last explicitly deployed build; local edits, commits, merges, and deploying the other app do not update them.
- When releasing, merge the intended tested changes into `production`, then explicitly run the Public deployment command from that branch. Deploy the editor explicitly from `main`. Deployment commands should check the expected branch and configured target app to catch accidental deployments. Do not add automatic deployment merely because a branch changes.
- Record the deployed Git commit for each app in release notes or simple Git tags so either build can be reproduced. No release-management service is required. This plan describes the branch convention; do not create branches, merge work, or deploy merely to implement the plan document.
- Code release and content publication are separate actions. Deploy supporting Public code before publishing a workspace that needs it. Because Publish replaces the whole workspace, coordinate publication while unreleased content is being authored; defer selective publishing until this becomes a real obstacle.
- Keep one repository with explicit Development and Public entry points/build targets. Public must not include editor code through a runtime flag/import chain.
- Preserve RUN relative assets, ES2022, shared-library handling, audio/assets, and platform integrations.
- Provide explicit local Playground, Development build/deploy, and Public build/deploy commands. Avoid an ambiguous deploy target that could upload the editor to Public.
- Keep browser-test fixtures independent of live accounts, using a test-only in-memory adapter.
- Remove or repurpose repository-writing editor/tuning-default endpoints so normal commands have one authoring source.
- Provision fixed draft/live records and team permissions. Seed once from the current three JSON files, preserving values/IDs. Bootstrap must not overwrite subsequent work when rerun.
- Configure Public's Development app/live-record IDs, plus separate Playground IDs. Inspect existing production identity without printing sensitive configuration wholesale.
- Check both builds locally and test the hosted editor before updating the existing Public app for end-to-end verification. Follow actual task deployment authorization; this document does not authorize account changes or deployments.
- Document URLs, commands, one-person-at-a-time editing, whole-workspace Publish, export/import, overwrite behavior, and coordinated code/content rollout.

Hosted code must not depend on local helpers, arbitrary external authentication, browser filesystem access, or a custom API. [RUN runtime constraints](https://github.com/series-ai/venus-sdk-docs/blob/main/rundot-developer-platform/runtime-environment.md).

## 12. Implementation sequence

**A. Prove the small design.** Measure the combined snapshot size. Verify two-app reads, anonymous behavior, fixed-record updates, private team sharing, moderation, Playground initialization, and CLI private-draft reads with disposable content. Record actual results. Continue independent work if account access is missing, but identify unverified integration precisely.

**B. Add snapshot contracts/services.** Shared validation, tiny SDK adapter, target config, portable format, and passed-in gameplay context. No broad restructure.

**C. Convert the editor.** Complete-snapshot saving, basic failure feedback/unsaved warning, settings/tuning controls, and draft-copy playtests. Seed hosted records and permissions.

**D. Add Playground and replace import.** Same SDK path, secure local helper, overwrite confirmation, export, and repeatable import.

**E. Add whole-workspace publishing and Public loading.** Fixed live record, complete validation, fallback, refresh boundary, empty-selection handling, and automatic progress reset where needed.

**F. Verify and document.** Actual two-account workflow, separate builds/deploy targets, relevant tests, teammate instructions, and outstanding external setup.

## 13. Verification and acceptance

Run `npm test`, both production builds, and relevant editor/campaign/settings/tuning/browser coverage. Adapt fixtures; do not run unrelated performance benchmarks solely for a transport change.

Starting validation at checkpoint `78627aa`: `npm run build` passed; `npm test` passed 217/219 with two failures in `tests/ai.test.ts` (rock-fight outcome and untrained-sniper fingerprint); `node scripts/touch-controls-smoke.mjs` launched outside the sandbox but failed the pause assertion in `checkBattlePause` at line 161. These are known starting failures, not a green baseline. Compare failures against this checkpoint when assessing regressions, investigate relevant failures, and report remaining failures accurately. Do not expand content-authoring work into unrelated AI repairs merely to obtain a green suite.

Focused behavioral checks:

- Snapshot round-trip preserves all three content sources, domain IDs, ordering, and availability; byte-size overflow is rejected.
- A save cannot partially update library/settings/tuning or mark newer unsaved edits saved. Failed reads cannot overwrite drafts with empty data.
- Draft saves never change live data. Publish uses one saved snapshot; uncertain fixed-record writes reconcile without duplicate entries.
- Invalid playable campaigns/references/settings cannot publish. Valid empty public selection stays empty rather than loading seeds.
- Import replaces the local draft, includes settings/tuning, repeats without duplicates, and never writes hosted storage. Fetch/validation failure preserves the destination.
- Game and playtest consume the same configured Armory price and a real mission tuning value.
- Unsupported/malformed/unavailable live content falls back; progress mismatch resets without a blocking screen or new persistence system.
- Public build excludes editor, privileged helper, credentials, and wrong deployment targets.

Actual hosted acceptance:

1. The teammate opens Development, signs in, edits levels/campaigns/settings, saves, reloads, and sees the same work without technical setup.
2. Jeff can access/update the same drafts. A third account cannot read private drafts or change official records.
3. Draft playtest uses current draft settings. Public gameplay changes only after Publish, without a code build for supported content changes.
4. Whole-workspace publication updates campaign selection and settings; subsequent draft edits leave live unchanged. Test publication rejection/failure and actual public-reader access.
5. Jeff runs Playground and uses Replace local content with team content. All content/settings appear; a second import overwrites rather than duplicates. Local edits do not change hosted data.
6. Development can run newer gameplay code without a build-equality block. Unsupported content formats have a usable public fallback.
7. Exercise hosted web and native/mobile where available; report actual tested surfaces and anonymous-read results. Do not label untested integrations verified.

## 14. Explicitly deferred

Do not implement these unless an observed requirement makes them necessary:

- Selected-campaign or settings-only publishing and dependency merges.
- Per-document draft/publication records, manifests, catalog switching, or reference graphs when one snapshot fits.
- Publication undo/history, recovery checkpoints, automatic backup services, or persistent operation journals.
- Import merging, provenance tracking, conflict detection, or preservation of local experiments.
- Cross-session concurrency protection, locks, CRDTs, or live co-editing.
- Build-equality gates, compatibility matrices, automated feature negotiation, or deployment orchestration.
- Persistent last-known-good content caching or elaborate offline infrastructure.
- Player-save migrations, old-content retention, campaign pinning, or new persistent campaign saves.
- A rewrite, multiple repositories, general CMS, custom hosted database, generic asset pipeline, multiplayer expansion, or designer deployment service.

Keep user-facing terminology simple: level, campaign, draft, saved, playtest, publish, live, import. Technical versions/IDs belong in diagnostics. No new agent delegation is requested by this document.

The final implementation handoff should state what works, what was actually tested, URLs/commands, remaining setup, and real SDK limitations. Do not silently substitute mocks or manual downloads for the hosted workflow and one-click import.
