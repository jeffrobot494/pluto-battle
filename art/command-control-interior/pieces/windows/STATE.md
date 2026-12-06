# windows state
Status: sheet v1 APPROVED (user, Dec 6); model round 1 built (windows.glb, 5 parts, 1988 tris), awaiting user approval. Prefix ccwn. Local origin = room (0,-23.8), same as ccfl; z 0 = slab bottom (assembly lifts to room z 4.95).
Split with the back wall: this piece covers the front, both chamfers and both side walls up to the plane y -18.2 (room). The back wall (ccbw) owns everything at y >= -18.2, including the back corners.
Geometry: leaning shell from model/cc-interior.forma (floor z 4.95, top 8.8); 7 front panes, 1 per chamfer, 4 per side; pane cuts z 5.6..8.3 (sill plinth 0.65 m, top beam 0.5 m).
Parts: frame_hull (shell with pane cuts), trim_bronze (top rim z 8.8..8.92 and sill strip), slots_dark (inset slot on each front/side mullion), lights_lime (sill lights, one per pane), glass_glass (thin pane slabs, alpha 0.35).
Sheet differences: sheet TOP view shows 5 front panes (wrong; FRONT and 3/4 views have 7, model follows those). Lime sill lights come from the sheet, not the concept.
Source windows.forma; export via ~/gt/strip-ccwn.mjs. Previews: windows-game.png, windows-top.png.

Round 2 (user, Dec 6, after viewing): corners were uneven. Frame now authored as the x<=0 half and mirrored, so front corners and back ends are identical left/right (user liked the top-right corner and the bottom-right end). Top rim inner edge now flush with the hull; sill strip uses explicit exact points. 5 parts, 1964 tris.
Round 3 (user, Dec 6): the orange sill strip must follow the curve of the black plinth at the two back ends (the hull's inner edge turns diagonally there). Strip is now built from the hull's own hollow (offset 0.1, sliced at z 5.6), on the x<=0 half and mirrored. 5 parts, 2012 tris.
Round 3b: the strip is also cut by the frame so no sliver pokes out at the end posts (5 parts, 2592 tris).
