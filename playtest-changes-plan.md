# Playtest changes: developer handoff

Prepared December 9, 2026. Scope: plan only; gameplay changes have not been implemented.

## Assignment and integration

Use three developer agents, with one dedicated to soldier AI. This is an assignment proposal, not a request to launch agents yet.

| Agent | Work | Main ownership |
| --- | --- | --- |
| A — Results and Armory | Results summary, weapon kill reporting, overlay positioning/minimizing, unlock sheen, rapid recruitment | `src/campaign-views.ts`, `src/frontend.ts`, `src/frontend-controller.ts`, `src/menu-ship-frontend.ts`, report presentation styles; casualty attribution and report aggregation |
| B — Mission interaction and environment | Right-side mobile abilities, paused purchasing/queued abilities, rocket radius, enemy deployment exclusion margins, Epsilon IV scenery, sniper shot visuals and sound | `src/mission-battle.ts`, `src/deploy-orders.ts` or a shared order helper, `src/mission.css`, `src/config.ts`, `content/library.json`, terrain scenery modules, `src/renderer.ts`, audio modules |
| C — Sniper AI | Strong distance keeping and survivability for sniper carriers | `ai/skills/sniper-range.json`, focused scenarios, necessary AI features/candidates, refreshed AI results |

Coordinate shared files before editing. A owns `MissionAttempt` report types/aggregation; B owns its purchasing/receipt behavior. A owns report/victory CSS sections; B owns deployment/HUD CSS. Any changes to `src/simulation.ts` must be coordinated between A and C. Prefer separate commits for each behavior. Preserve unrelated working-tree changes, including the existing modification to `analytics/builds.json`.

Recommended sequence: agree report/attribution and paused-order interfaces first; complete any shared simulation instrumentation; then capture C's baseline and tune on a stable simulation revision. A's presentation work and B's isolated UI/content work can proceed alongside C. Keep rocket radius identical in before/after AI comparisons; integrate the radius change and rerun affected scenarios afterward. Finish with one integrated mobile playtest. If using two agents, combine A and B and keep C dedicated.

## Common project requirements

- Read `AGENTS.md`, the README project/platform overview, and relevant `CLAUDE.md` guidance. This game runs on Run using its existing SDK integration. These changes need no new backend, external SDK, or external runtime requests. Local verification does not establish hosted compatibility; include a hosted smoke check when a deployed test build is available.
- For visual work, read `skills/pluto-battle-visuals/SKILL.md` and actually open the relevant images. Preserve the established capsule infantry, low-poly environments, and current UI tokens. Use `art/MODELING.md` if creating new models; prefer reusing existing scenery/props for this small dressing pass.
- All collision queries go through `src/world-collision.ts`. Soldier models/poses remain canonical. Commit only your own changes and provide validation evidence. This handoff does not request deployment.

## Agent A: results, rewards, and recruitment

### A1. Three always-visible mission stats

Above the existing two expandable sections, show **Kills**, **Plutonian deaths**, and **Credit change** as three readable numbers, visible immediately with both sections collapsed. Keep the Credits and Soldiers expanders and their detailed information.

- Kills: total enemies defeated in this mission, including ability kills, consistent with the mission ledger. Keep attribution categories available in the details.
- Deaths: actual Plutonian soldier deaths during this mission. Do not count reserves or evacuees. The existing `report.casualties` includes soldiers left behind on retreat, so introduce/use a true death count rather than blindly relabeling casualties. Keep left-behind losses disclosed separately in the detailed report.
- Credit change: signed `report.closing - report.opening`, including this mission's rewards, charges, and refunds. Render positive, negative, and zero clearly. A separately granted campaign completion reward belongs on campaign victory, not retroactively in the mission delta.

Starting points: `reportView` in `src/campaign-views.ts`, `AttemptReport` and completion logic in `src/mission-attempt.ts`. Cover live and simulated results, wins, defeats, evacuation, and retreat.

### A2. Kills by weapon in the existing equipment table

Add a **Kills** column alongside Item / Bought / Kept / Spent / Lost. Include weapon rows with kills even if nothing was purchased during the mission. Nonweapon gear should use a dash rather than implying it caused kills. Keep the table usable on portrait phones.

Record the weapon responsible for the killing damage at damage resolution; carry its identity from launch through projectile impact/explosion. Do not infer it from the shooter's current loadout, currently selected gun, or equipment purchased. The current casualty record stores source identity but no weapon identity.

Count one death once, including multi-pellet shotgun hits and overlapping explosions. Rocket kills remain rocket kills after the launcher is consumed, the shooter changes weapons, or the shooter dies. Exclude friendly deaths from enemy weapon kills. Keep command abilities, enemy self-inflicted deaths, vehicle/environment damage and unattributed deaths separately identified as needed so totals reconcile; do not force them into infantry weapon rows. Include carried-in weapons and define a consistent category for vehicle weapons/secondary blasts. Preserve deterministic damage ordering and replay compatibility, updating replay version/hash coverage if necessary.

Acceptance: a known fixture with rifle, sniper, shotgun, rocket and ability kills produces the expected rows and total; switching weapons before impact does not change attribution.

### A3. Move results upward and minimize both end screens

Top-align the mission results card within safe areas, leaving more of the final battlefield visible below. Preserve readable scrolling for expanded details and short displays.

Add a small accessible minimize button to both mission results and campaign victory. Minimize hides the card and its full-screen scrim, leaving a small, clearly labeled restore control. Allow camera inspection of the final battlefield where existing camera controls support it; suppress combat/equipment input. Restore returns to the same card, expanded sections, and scroll state. Minimizing never resumes combat, accepts results, retries, navigates, grants rewards, or repeats campaign acceptance.

Starting points: `src/frontend.ts` retains the finished battle behind victory; `.mission-result` in `src/mission.css` currently centers the card with a dark scrim. Handle victory without a retained battle gracefully by retaining a restore control over its available background. Preserve the existing explicit live/simulated result actions and navigation contract.

### A4. One-time equipment-unlock sheen

On campaign victory, sweep a brief sheen once across the **Equipment unlocked** container when new equipment is awarded. Do not loop or restart on unrelated renders or minimize/restore. Respect reduced-motion preferences. Keep the reward text readable and restrict the effect to the equipment reward, rather than every award container. Distinguish newly unlocked equipment from already owned rewards if campaigns can be completed again.

### A5. Rapid Armory recruitment

Allow repeated quick taps on recruitment buttons, especially **+10 soldiers**, without waiting for visual feedback to finish. Inspect both the ship and button-menu presenters.

Current code has a controller-wide `busy` guard that drops actions and a presenter that disables buttons while busy; the recruitment flash alone is not established as the cause. Separate feedback timing from purchase acceptance. Serialize accepted taps against the latest balance/roster, or use an equivalent safe transaction queue. Each affordable tap buys exactly one requested batch; never overspend, duplicate recruits, or lose taps solely because an earlier recruitment commit is pending. Reject unaffordable taps promptly and preserve error feedback. Do not broadly remove guards around unrelated purchases/navigation.

Acceptance: ten rapid +10 taps with enough credits add 100 soldiers and deduct exactly their cost, including under an artificially delayed save adapter. Near-zero credits accept only affordable batches; navigation and failed saves leave a consistent roster/balance.

## Agent B: mission controls, balance, and scenery

### B1. Abilities stay on the right on mobile

Place the command-ability controls on the right during deployment, active play, and paused planning. Maintain their order and recognizable position through Deploy/Resume. Avoid overlap with the lower-right squad controls, Deploy/Clear All, safe areas, and long ability lists. Check narrow portrait and landscape layouts. The deployment CSS currently makes equipment and abilities a wrapping horizontal row; adjust the ability layout without unnecessarily moving unrelated equipment controls.

### B2. Pause becomes a planning state

While a running mission is paused, allow targeting equipment onto soldiers and queuing command abilities using the existing deployment interaction patterns. Freeze movement, projectiles, damage, simulation time, ability delays and cooldowns. Preserve camera inspection and selection. A blocking menu/dialog may continue to require dismissal before battlefield interaction; ordinary Pause must leave planning controls usable.

| Action while paused | Credits and state | On Resume |
| --- | --- | --- |
| Buy valid soldier equipment | Charge immediately and equip immediately; final within this mission, with no cancel/refund affordance | Equipment remains; combat continues with it |
| Queue a command ability | Reserve its cost immediately, show its zone and an X cancel control; prevent overspending | Issue once through normal ability validation; delay/cooldown starts at resumed simulation time |
| Cancel a queued ability | Remove the marker and release the reserved credits | Nothing executes |

Reuse targeting, pricing, eligibility and marker behavior, but do not reuse deployment's refund rules for paused equipment: `DeployOrders` refunds equipment when troops are removed and discards purchases when leaving deployment. A paused purchase must not acquire those undo paths. Apply/record mutations without advancing a simulation tick. Preserve existing whole-mission live/simulation transaction rules.

Keep one pending order per ability, matching deployment. Already cooling-down abilities retain normal eligibility rules. Commit queued orders in insertion order exactly once on resume; remove cancellation controls at commitment. Revalidate then, releasing reservations for rejected orders without double charging. Equipment spending must account for ability reservations and vice versa. Repeated pause/resume, backgrounding, and menu reopening must not duplicate casts or lose reservations. Mission end/disposal clears unexecuted orders and settles their reservations. Do not allow orders in results or replay playback.

Starting points: numerous explicit `paused` gates in `src/mission-battle.ts`; `src/deploy-orders.ts`; `MissionAttempt.issue`, receipts and balance. Ensure newly bought sniper equipment brings its existing profile's weapon skill immediately. Record purchases and eventual cast commands deterministically so replays reproduce the same battle.

### B3. Reduce rocket launcher blast radius by 30%

The current factory rocket radius is **4 world units**; set it to **2.8**. This is radius, not area or damage. Change the rocket-specific value, keeping damage, impulse and other explosions unchanged. Inspect factory tuning and mission overrides so fresh missions actually use 2.8; `content/tuning-defaults.json` currently has no rocket override. Preserve explicit player tuning overrides unless an existing reset policy says otherwise, and document their effect during verification. Check tooltips, preview rings, balance fixtures and AI blast estimates for consistency.

### B4. Increase enemy no-deploy areas by two world units

The user's correction is authoritative: enlarge the **unavailable area surrounding enemies**, not the player's deployable area. For every current mission, increase the effective enemy exclusion margin by **+2 world units**, capped at the supported maximum. Preserve enemy positions, formation size, map dimensions, and starting zones.

Starting points: `spawnMargin(level)` in `src/content.ts` (default 8, maximum 40), `enemyClearance` / `formationCircles` / `freeSpawnNodes` in `src/mission.ts`, and authored `spawnMargin` fields in `content/library.json`. Prefer a one-time authored content edit using each level's effective old value, including levels with an omitted value; do not add +2 in multiple layers or silently change defaults for future missions. Epsilon IV is explicitly 2 today, so becomes 4.

Produce an old/new margin audit for every current mission. Check free and preset/choice deployment paths, formation groups, infantry, squads and vehicle crews. Where the cap prevents the full increase, report it. Where +2 would leave inadequate legal deployment capacity or invalidate a mission, report the affected level and the largest viable increase; do not silently ship an unplayable mission or compensate by moving enemies. Validate legal placement, visible exclusion boundaries, and full starting-army deployability on every current campaign mission.

### B5. Dress the space outside Epsilon IV's battlefield

Epsilon IV is a published one-mission campaign. Its level ID is `1403785823-667967081-513658031-2602943539`; campaign ID `3771915158-661579380-3118479143-1294242304`. The mission uses **terraces terrain with the canyon biome**. No additional mission is requested.

Add a restrained pass of props, surface variation/texture and subtle ambient effects outside the level cube, consistent with its mining-outpost setting. Reuse existing low-poly rocks/mining scenery and the current sandy basin language. Keep the playable battlefield readable and the cube boundary clear; avoid large effects or elaborate new models.

Relevant existing implementations: `src/terrain-renderer.ts`, `src/sand-scenery.ts`, `src/meadow-scenery.ts`, `src/biomes.ts`. The sandy skirt/scenery path currently checks terrain archetype `canyon` or `fortress`, so Epsilon's terraces do not receive it despite their canyon biome. Countryside has a separate `scenery: 'meadow'` path. Inspect both as precedents; the biome the user remembered is unconfirmed. Choose a small explicit selection fix or mission/biome scenery setting after reviewing the affected levels, rather than enabling sand on every terrace map.

Background dressing must be render-only: no new collision, cover, smoke sight blocking, spawn restrictions or AI navigation changes. In particular, gameplay smoking-crater effects are not suitable as harmless ambient smoke. Seed placement, keep it outside the battlefield, batch repeated meshes, bound effects, and dispose resources on mission exit. Supply before/after phone captures with matching camera framing and a measured performance comparison on the same setup; disclose if hosted/device validation remains outstanding.

### B6. Give sniper shots more impact

User addition: make the sniper rifle shot/projectile feel more juicy with a **slightly thicker projectile/beam**, a **visible muzzle flash**, a **slightly darker green beam**, and a **different, more kinetic firing sound**.

- Give sniper projectiles their own visual tuning in `src/renderer.ts`. Increase their displayed core width modestly while retaining readability at mobile battlefield zoom. Use a slightly deeper green for Plutonian sniper shots, maintaining a readable core/glow against terrain. Preserve faction recognition for opposing sniper shots. Choose final width/color by comparing the current effect and the revision in motion; avoid making it an oversized beam.
- The renderer already has a short sniper muzzle flash (currently a 0.16 scale flash fading over 0.07 seconds). Improve that existing effect so the shot has a clear, brief burst at the barrel, synchronized with actual firing. Follow the canonical weapon muzzle pose; keep instances/effect counts bounded and avoid per-shot lights.
- Inspect `src/audio.ts`, `src/audio-synthesis.ts` and the existing launch-event routing. Give the sniper a distinct sharp crack with a short, weighty mechanical/low-frequency body and quick decay. It should read as a powerful kinetic shot rather than the ordinary laser sound. Keep it recognizable on phone speakers, avoid clipping/fatiguing peaks during volleys, and honor existing volume, mute, pause and audio-unlock behavior. Use the existing local audio pipeline or bundled assets; no runtime external audio service.
- These are presentation changes: preserve projectile flight, collision size, speed, damage, accuracy, range, cooldown and AI scoring. Trigger sound/flash once per actual shot, including replay playback, rather than when an order is selected or queued. Paused sniper purchases make no firing effect until a shot actually occurs.

Acceptance: provide a short before/after recording with audible sniper shots, close and normal phone-zoom views, plus a mixed rifle/sniper volley. Show the thicker darker-green projectile and muzzle flash in motion, confirm other weapons retain their presentation, and check frame pacing under multiple simultaneous sniper shots. Use the existing projectile/audio browser checks where applicable. Coordinate renderer edits with B5's scenery work; C remains dedicated to the model/weights weapon skill.

## Agent C: sniper distance keeping and survival

Read `.claude/skills/soldier-ai/SKILL.md`, the entire `ai/README.md`, `src/ai/features.ts`, `ai/results/summary.md`, and current model/skill notes before edits or new runs. Weapon-specific behavior belongs in the existing `ai/skills/sniper-range.json`; start with weights, then hidden units, and add features/candidates only if evidence requires them. Use the existing model/weights system; do not introduce a separate hardcoded sniper retreat controller or bypass model scoring with weapon-specific rules. Fix the existing skill in place and keep experiments out of automatically bundled AI directories.

Desired behavior: on receiving a sniper rifle, a skill-enabled soldier promptly chooses to create distance whenever the closest enemy is too close, then maintains a position near maximum usable sniper range while continuing to engage. Distance keeping must respond to the **closest enemy**, rather than looking safe relative to a distant selected target while another enemy approaches.

Use a small stability margin inside actual 3D firing reach. An initial proposed target is roughly 90–95% of range on open ground, with separate enter/exit thresholds to avoid shuffling; determine the final band from measured behavior. This is a tuning proposal, not an exact distance mandated by the user. Retreat through reachable safe ground; account for map edges, obstacles, cover and crowding. Avoid fleeing out of firing range forever, refusing useful shots, walking through danger, or oscillating every decision. Move while enemies close and settle to fire when spacing permits. Keep firing during retreat when existing weapon rules allow it.

Inspect these interactions explicitly:

- Current campaign ranks use v4, v5 and v6 with skills enabled. Test all active player profiles, not only the newest experimental model. Mid-mission equipment assignment should activate the behavior at the next eligible AI decision, including after paused planning.
- `Battlefield.sniperTarget` already favors targets near 22 units, but target selection is not distance keeping. Review candidates, weapon copies, skill gates, commander lines and held cover plans to find what prevents backing away.
- The existing skill discounts `kill` for exposure/closing threats. Its documented failed approach added danger until scores saturated, erasing escape preferences. Do not repeat that blindly.
- Keep noncarrier and skills-off behavior unchanged. Do not turn the built-in profile into a trained model or change rank/profile assignments merely to hide the problem.

Acceptance evidence:

1. A reproducible mid-battle sniper assignment fixture shows an outward movement intent within the next normal decision opportunity when safe retreat exists. Measure time to the chosen distance band, nearest-enemy distance, time inside enemy range, shots/kills and sniper survival.
2. Cover stationary targets, an advancing rifle enemy, a closer enemy different from the aim target, mixed loadouts, commander-led squads, and a blocked/boundary retreat. Show retreat, stable firing, and continuing combat rather than endless kiting/stalls.
3. Compare before/after on identical seeds/settings and show improved distance keeping and specialist survival. Report numeric outcomes and any tradeoff in kills or battle completion. Use practice/tune maps for iteration, validation/holdout only for final confirmation.
4. Run skills-on candidate versus the appropriate control, including `--train cand` and `--train none`. Prove unaffected behavior with saved/compared digests if AI code changes. Repeat scenarios to verify determinism. Benchmark when adding features/candidates/hidden width.
5. Refresh and commit relevant `ai/results/` data and skill notes with measured results. Run scripts directly with Node on PowerShell as documented by the skill. Distinguish historical README results from current measurements.

## Integrated verification and delivery

- Run `npm test` and `npm run build` after integration, plus focused deterministic checks for attribution, paused spending/reservations, rocket boundaries and deployment validity. Use existing tests where appropriate; add regression cases for new transactional and AI behavior.
- Run relevant campaign/frontend/navigation and upgrade browser checks for changed flows. Manually verify portrait-phone results (collapsed, expanded, minimized/restored), campaign rewards, ability placement, rapid recruitment and paused planning. Capture visual evidence for the changed screens and Epsilon background.
- Play a complete Epsilon IV mission: deploy with enlarged exclusions, buy a sniper during pause, queue/cancel/requeue an ability, resume, finish, inspect results, minimize/restore, accept victory, inspect the one-time unlock sheen, and minimize/restore victory. Verify subsequent navigation and rewards remain correct.
- Each developer supplies scoped commits, files changed, test results, observed limits, and any exceptions. The integrating developer resolves shared-file conflicts, reruns affected checks, and reports any unverified hosted behavior. Do not call the work complete solely from screenshots or AI impressions.
