---
name: pluto-battle-visuals
description: Ground Pluto Battle / Plutonian Tactics game art, UI mockups, character models, environments, and screenshots in its actual visual references. Use for this game's visual work; not unrelated games or purely nonvisual simulation changes.
---

# Pluto Battle visual identity

## Current implementation library (consult first)

Repository-relative [docs/visual-reference/README.md](../../docs/visual-reference/README.md) indexes current local captures, the observed style guide, coverage/gaps, canonical asset links and a repeatable capture procedure. Read it and open relevant current images before relying on the historical sources below. Full viewport screenshots, staged game-renderer exports and source-derived icon sheets are labeled separately. Current source and user direction govern.

The current ship/mission/squad UI uses lime holographic tokens from `src/holo-theme.css`; the teal tokens and older squad brief below are historical context. `src/biomes.ts` now defines cream/violet countryside enemies, magenta/yellow jungle enemies, spiked mustard/magenta blasted enemies, stocky teal/amber canyon enemies and boxy orange/cyan snow enemies. The default brown/red capsule remains valid for undressed sandbox enemies. Do not flatten current biome variants into the old default identity. Deployment's squad panel is currently hidden; equipment recipient interaction has evolved. Inspect implementation and current captures before implementing old layout directions.

Read this before visual work in this repository. Paths below are relative to this skill folder unless explicitly repository-relative. Open the relevant images with the available image-viewing tool; reading filenames or this description alone is insufficient visual grounding.

The maintained project copy is `skills/pluto-battle-visuals/SKILL.md` at the repository root. When using an installed personal copy while working in this repository, prefer the maintained project copy if it has newer guidance.

## Visual sources and their roles

| Reference | What it establishes |
| --- | --- |
| `references/battlefield-mobile.png` | Actual gameplay capture: miniature black capsule infantry, bright green visor/team accents, orange opposing army, elevated camera, faceted terrain, restrained geometry. Historical UI; do not copy its old debug/upgrade controls. |
| `references/battlefield-desktop.png` | Actual wider gameplay capture: army scale, simple soldier silhouettes, rectangular weapons, shadows, terrain facets, old plum HUD styling. UI may predate current implementation. |
| `references/bridge-mobile.png` | Actual ship-screen capture: simple angular dark interior, cyan/teal displays, flat readable mobile panels. Prefer current `src/mission.css` for exact UI tokens. |
| Repository `art/plutonian-tactics-app-icon.png` | Established key art: black capsule Plutonians with green slit visors; orange/brown Sectoids with red slit visors; faceted purple ships and terrain, lime lights, gold rank accents. Its cinematic lighting and large title are marketing presentation, not in-game UI requirements. |
| Repository `images/Plutonian Tactics_ Lower Bridge Revealed.png` | Aspirational ship/bridge architecture and purple/lime world identity. The tall humanoid bridge officers are not the infantry design. |
| Repository `art/combat-expansion-v1/` and its `prompts.md` | Feature explorations, modular low-poly props, rust-red environment variants, weapon/cover concepts. Concept status, not proof a feature is implemented. Some drawn infantry have more articulated armor than the actual capsule models. |
| Repository `screenshots/broke-off.png` | Historical, hand-annotated gameplay example; useful for army and terrain scale. Red hand-drawn marks are annotations, not game effects or UI. |

The three bundled captures are copies of `artifacts/combat-mobile.png`, `artifacts/equipment-all-weapons.png`, and `artifacts/bridge-campaign-390.png`. Their source directory is ignored and disposable; these copies keep the references available to new checkouts. They are existing captures, not a claim of freshly captured current UI.

## Character and world constraints

- Infantry silhouette: one short, chunky, upright, faceted capsule body with tiny block feet. No separate realistic human head, long articulated legs, realistic proportions, bulky human shoulder armor, or generic helmeted marine redesign. Let the canonical screenshot and app icon govern.
- Plutonians: black/near-black charcoal bodies with a narrow bright lime visor. Sectoids: orange/brown bodies and red visor. Faction visor colors are `#75ff32` and `#ff352b` in `src/config.ts`; do not recolor player squads as unrelated factions.
- Rank can add gold armor/ornament around the capsule without changing its core silhouette. Inspect `src/rank-armor.ts` when rank detail matters; actual body geometry is in `makeSoldierBody` / `makeRankBody`.
- Weapons and gear use a few simple solid shapes, with visible loadout differences at mobile scale. See `src/renderer.ts`, `src/sniper-model.ts`, and `src/soldier-pose.ts` when matching implemented equipment. Do not invent highly detailed gun meshes.
- Materials are mostly flat/matte with visible polygon facets and simple soft/contact shadows. Lime emissive accents are restrained. Purple/lavender and rust-red alien environments are established variants, not a requirement to paint every floor red.
- Ship/hangar interpretation: broad dark charcoal/plum floor, a few angular faceted supports, sparse lime light strips or markings. Cyan/teal ship displays are also established. Keep the requested environment simple and mobile-feasible; avoid photoreal concrete warehouses, military clutter, elaborate hangar machinery, or cinematic spectacle unless requested.
- Actual screenshots govern implementation claims. Key art can guide mood and shape; expansion concepts can guide proposed features. Identify new screen concepts as concepts rather than fabricated screenshots of a shipped feature.

## UI and squad-screen brief

Use current implementation and current user direction for behavior. Screenshots above contain old HUD/debug layouts and must not cause their reintroduction.

For the squad-management concept established in this project:

- Portrait first. The perspective squad camera pans horizontally between formations and adjusts distance for squad size. Pinch fingers together to pull back to the army, and apart to return to squad view; no Whole army button.
- Square formations left to right: squads sorted largest to smallest, then one unassigned formation sorted internally by rank, row by row.
- Main controls stay within the bottom quarter, spread across compact panels. Back sits in the top-left corner; a chunky + for New squad sits at the bottom-right, just above the menu panel. No scrollbars, instructional filler, formation arrow buttons, or Deploy option here. Do not float an Unassigned label over reserve soldiers.
- Direct equipment recipients: tap individuals, drag a rectangle, All, Clear, and Select owners. Keep the selection across equipment assignments so the same soldiers can share items. No Invert button and no percentage-based squad UI.
- Choose a leader by tapping, then recruit unassigned soldiers by tapping or dragging a rectangle. There is no Add 5 button. Duplicate is prominent in the main squad menu. An unaffordable loadout produces a free same-size copy with no extra gear.
- The Deploy screen has a small lower-right Squads container, just above the Deploy / Clear All buttons. Tap a squad button to arm it, tap ground to place its actual members and inventories, or tap the same button again to cancel before placement. Deployed groups retain their X removal controls; ground taps without a selected squad use unassigned soldiers.
- Game Settings has a default-on Squad Go orders toggle. With it enabled, each deployed squad has an initially unselected arrow beside its X. Selected squads advance at battle start; others stay in place and defend until their overhead arrow is tapped once, then it disappears for that mission. Unassigned soldiers always advance. With the setting off there are no Go arrows and all troops act normally.
- Existing prototype behavior lives in `prototypes/squad-hangar-bottom/`. It is an interaction reference, not an art-style reference. The first ungrounded images in `prototypes/squad-hangar-concepts/01-*.png` through `03-*.png` are superseded visual explorations; use their reference-grounded replacements instead.
- Current mission UI colors in `src/mission.css`: surface `#0c1821`, panel `#14242e`, edges `#395460`, accent `#a1ddd7`, text `#eaf0f3`, money `#f1cf91`. Lime remains the Plutonian character/faction accent; teal UI does not change faction colors.

## Generating and reviewing concepts

For normal generated concepts, use the available imagegen workflow. Include inspected reference images directly, labeling each image's role: gameplay for soldier geometry and scale, icon for the capsule identity and faction colors, bridge art for environment language only. The previous ungrounded squad images should not be supplied as visual identity references.

Carry over the requested layout, but explicitly preserve the capsule infantry. Check outputs for a return to generic human marines, wrong visor/faction colors, overly realistic geometry, oversized UI, and old screenshot controls. Revise if those traits drift. Save new deliverables non-destructively alongside their prompts and reference paths; do not overwrite existing art without a replacement request.
