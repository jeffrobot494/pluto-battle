# Portrait squad hangar — direct equipment selection

Open `index.html` in a browser. The portrait frame retains the two fixed camera modes and a bottom panel capped at 25% of the screen. There are no scrollbars, help paragraphs, formation arrows, deployment options, or inverse-selection controls.

## Equipment flow

1. Open a squad and choose Equip.
2. Tap soldiers to toggle them or drag a rectangle across the floor to add recipients. All selects the whole squad; Clear clears the selection. While equipping, drags select rather than navigating to another formation. Done leaves equipment mode and restores swipe navigation.
3. Choose equipment opens the full catalog: sniper rifle, shotgun, rocket launcher, and jumpjets. Each item shows its actual equipped count in this squad. Everyone retains their free default laser rifle; extra equipment can overlap in this interaction prototype.
4. Choose an item. White outlines indicate selected soldiers, blue indicates current owners, gold plus badges show proposed recipients, and red exclamation badges indicate selected soldiers who cannot be funded. The Give button states the exact quantity and total credit cost before purchase.
5. Give applies equipment to those exact previewed recipients. The selection stays intact. Back returns to the catalog, so another item can be given to the same soldiers. For a disjoint loadout, go Back again, Clear, and select a different area.
6. Select owners replaces the selection with the current item's owners. This lets you revisit a group and give it additional equipment.
7. Remove unequips the selected owners and returns items to shared stock. Stock is reused before buying new gear. There are no refunds, duplicate charges, or random recipients. Existing gear and credits from the previous prototype version are preserved; percentage plans are no longer used.

## Army management

Squads sort automatically from largest to smallest, with equal-sized squads ordered by creation ID, followed by one square of unassigned soldiers sorted by rank and then soldier ID, left to right and top to bottom. Swipe the hangar in normal mode to change formations. Whole army pulls back to all formations; tap a formation to focus it.

New squad reserves a square. Choose a leader from Unassigned, then add soldiers individually or with Add 5. Members uses one-record pages for removal. Manage has rename and delete only. Removing members or deleting squads returns soldiers with their equipped gear to Unassigned.

The demo credit balance opens a compact balance/top-up/reset panel. Browser storage is separate from game saves and the original desktop prototype.

## Verification

Run `node --test prototypes/squad-hangar-bottom/equipment-model.test.cjs` from the repository root. Six tests cover overlapping and disjoint loadouts, exact partial-purchase previews, duplicate billing, stock reuse, squad boundaries, and rectangle hit testing. Syntax was checked with `node --check`.

Chrome checks covered entering Equip, selecting 24 soldiers by rectangle, retaining that selection in the full catalog, and displaying the exact affordable/unfunded shotgun recipients. No demo credits were spent during those browser checks.

## Duplicate and phone testing

The main squad menu includes Duplicate. Confirmation shows the same soldier count and the cost of copying the actual equipment assignments, preserving overlap on corresponding replacement soldiers. It draws from unassigned soldiers, assigns a new leader, reuses stock before charging credits, and preserves any gear those soldiers already own. The copy requires enough unassigned soldiers. If the full loadout is unaffordable, it creates a free copy of the same size with no extra equipment; existing gear on recruited soldiers returns to stock. Each copy has its own Duplicate button for quickly building several equal-sized squads.

Squad assembly now has only individual soldier taps and Add 5; there is no quantity field or Add 20 control. Add 5 uses the remaining soldiers if fewer than five are available.

For phone testing, run `node prototypes/squad-hangar-bottom/phone-preview.mjs --serve` from the repository root. It prints the computer's local-network addresses. Open the Wi-Fi address on a phone connected to the same network. The computer and server must stay running. Each refresh serves current source, and only the single bundled prototype is exposed. Stop with Ctrl+C.

Running `node prototypes/squad-hangar-bottom/phone-preview.mjs` without `--serve` creates `phone.html`, a self-contained copy with all scripts and styles included. Transfer this one file for offline testing if the Android file manager/browser supports opening local HTML. Regenerate it after changing source. Browser saves belong to the current device and origin.

The equipment rule suite has nine passing tests, including distinct 20-person copies, overlapping gear, exact costs, free size-only copies when equipment is unaffordable, and rejection without mutation when soldiers are insufficient.
