# Squad hangar prototype

Open `index.html` directly in a browser. No build, dependencies, game integration, or server required. State saves locally under a prototype-specific storage key. Use Reset demo to start over.

- Create squad reserves a square on the floor. Click an unassigned soldier for its leader, then click more soldiers (or quick-add five by rank). Done adding soldiers opens the loadout editor.
- Select a squad to zoom in, rename it, change equipment percentages, add/remove members, purchase equipment, preview deployment, or delete it. Whole army fits all formations; drag empty floor to pan and scroll or use +/− to zoom.
- All 240 soldiers are visible as individual shapes. Existing squads appear first, then unassigned soldiers grouped by rank. Soldiers animate between formation positions.
- Percentages define independent equipment targets, rounded to the nearest soldier. Gear can overlap. Each soldier always has a free laser rifle; extra gear is additive in this prototype.
- Purchases fill missing items only, choosing random recipients without that item. Purchases prioritize sniper rifles, then rockets, then jumpjets. Partial purchases leave the targets unchanged and display the shortfall. Budget and prices are illustrative.
- Gear belongs to individual soldiers. Reducing targets does not strip or refund gear. Removing members or deleting squads returns soldiers with their gear. Adding members may increase the missing equipment count.
- Deployment is a preview of actual purchased equipment, not a battle. It does not charge, randomize again, or consume gear. Realtime battlefield handouts are described but not simulated.

Starting scenario: Longshot requests 50 sniper rifles at 200 credits each. The initial 7,600 credits buys exactly 38. Add 5,000 demo credits and purchase again to fill the remaining 12. Add five soldiers to see only the new shortfall.

Run rule checks with `node --test prototypes/squad-hangar/model.test.cjs` from the repository root.
