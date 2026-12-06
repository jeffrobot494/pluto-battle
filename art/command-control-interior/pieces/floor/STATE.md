# floor state
Status: APPROVED and LOCKED (user, Dec 6). Sheet v6 approved; model round 1 (floor.glb, 9 parts, 596 tris) approved as is. Prefix ccfl. Local origin = room (0,-23.8); slab z 0..0.15; assembly lifts to room z 4.95.
Real room floor (model/cc-interior.forma, z 4.95..5.1 slab): polygon x -8.55..8.55 at the front y -29.4, chamfers to x +-10.1 at y -27.85, straight sides to the back y -18.2 (square back corners). 20.2 x 11.2 m. Front is -Y.
Reserved zones (user, Dec 6, v6): command dais flush on the BACK wall, centred, x -1.75..1.75, y -20.5..-18.2 (3.5 x 2.3, assembly scale 0.5; stairs on its -Y side). Projector centre y -23.8 (room mid-depth; r 2.5 base, amber octagon ring about r 3.0): plain-plate gap of 0.3 m from ring to stair foot. Back lime strips at x +-6.5. The back-wall door (x 0) is covered by the dais and moves aside, about x +-6.5.
Lime strips: 2 per long side (x +-9.2, y -26.5 and -21.5, 1.4 long along y), 2 near the back (x +-6.5, y -19.0, 1.4 long along x), none at the front.
Sheets: v1-v5 superseded; v6 (dais 3.5 x 2.3, projector at mid-depth; current, awaiting approval).
Parts: slab_hull, trim_bronze (perimeter, 0.18 wide), ring_bronze (octagon r3.0), zone_bronze + zone_hulllt (command dais outline and slab), chevron_bronze (two, pointing -Y), pad_dark (r2.5 under the projector), seams_dark (grooves), strips_lime (4 side + 2 back). Source floor.forma, export via strip-ccfl.mjs (~/gt).
Preview: floor-top.png, floor-game.png.

User (Dec 6): the map and projector move 2 ft (0.61 m) toward the windows, so the ring and pad moved to local y -0.61 (room y -24.41). Chevrons, dais zone, seams and strips unchanged.
