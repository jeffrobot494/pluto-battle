# command state
Status: approved (locked). Prefix cccm. 2692 triangles, 27 parts, command.glb is cccm_-only. Stairs and commander face +Y; built at origin on z 0.
Anchors: stairs front edge y 2.2; treads y1.6..2.2 (top z .45), y1.0..1.6 (top z .9), riser at y 1.0; deck z 1.35; NEW back edge y -2.4 (flank
outline x +-3.5, front corners (+-2.4,1.3)->(+-3.5,0.1), rear corners (+-3.5,-0.9)->(+-2.3,-2.4)); footprint 7.0 x 4.6 (depth:width 0.66, sheet 0.63).
Rim z 1.35..1.55, 0.35 wide, ends at y 0.3. Chair centre (0,-1.15), seat top z 1.85, arm caps 2.10 (arms 0.26 wide), back top 2.95, back width ~0.95.
Wings centred (+-1.72,-0.1), yawed -28 deg (outer end back, parallel to the front chamfers like the sheet TOP; pair bent +-8 deg), screen field 1.03 x 0.70,
bezel 0.08, panel tilt 38 deg from vertical, screen tops z ~2.43 (1.08 above deck), hulllt hood cap to z 2.55, 2 bold lime bars per screen.
Parts: plinth_dark, dais_hull, shoulder_hulllt, deck_deck, rim_hulllt, stairtread_hulllt, stairblocks_bronze, stairstrip_lime, flanksurround_hulllt, sideframe_dark,
sideslots_lime (3 slots 0.54 tall + slim slot), tabs_bronze (front chamfers + rear chamfers on rim top), rearstrip_dark/lime, panelline_dark (back, sides, rear chamfers),
wingbase_hull, wingcap_hulllt, wingbezel_dark, wingscreen_screen, winggfx_lime, wingkeys_lime/bronze/dark, chair_hull/bronze/hulllt/dark.
Decisions: colours as round 2 (hull .23,.185,.25; hulllt .31,.25,.33). Wing yaw sign flipped vs round 2: the sheet TOP shows each wing's outer end toward the BACK.
Tried and rejected: wing at x 1.85-2.0 (pokes into rim / past front chamfer); wing yaw +22 (outer end forward, opposite of sheet).
Open issues: 1 compare render is darker and has no glow so screens read dull (game renderer is the judge); 2 sheet front orange tabs sit more on the side flats than
our front-chamfer tabs; 3 wing hood and rear wall read slightly tall/boxy from BACK (sheet wings are lower); 4 SIDE compare not comparable (sheet side ~2x too long).
Last preview: preview.png (dir [0,1,1]), compare-top/threequarter/front/side/back.png
USER DECISION (round 4): console wings face the chair, overriding the sheet. Wings centred (+-1.9,-0.25), yaw 145 deg, x scaled 0.82, z scaled 0.7 (30% lower; user meant vertical, not length) (W() in command.forma; user: they clipped the rear side frame), screens face inward to the commander; pair bent +-8 deg. Clear of chair arms (x +-0.62), rim and stair ramps.
USER DECISION (Dec 6, after lock): the commander looks OUT through the front windows (faces -Y, toward the front wall), never with his back to them. In the room the piece is NOT rotated: stairs on the room side (+Y), back edge against the front wall (y -29.4), origin at room (0,-27.0). Chair parts rotated 180 deg about the chair centre (0,-1.15) so it faces -Y; wings unchanged (still face the chair). Footprint 7.0 x 4.6 m: room x -3.5..3.5, y -29.4..-24.8.
USER DECISION (Dec 6, supersedes the front-wall placement above): the station goes against the BACK wall (room y -18.2), centred, facing -Y so the commander sees both the solar-system map and the front windows. Chair flip reverted; command.glb is the authored piece again (stairs and chair face +Y, back edge at y -2.4). ASSEMBLY: rotate 180 deg about z, scale 0.8 ("a little smaller"; footprint 5.6 x 3.7 m, deck 1.08 m), put the origin at room (0,-18.2-2.4*0.8) = (0,-20.1). Room x -2.8..2.8, y -21.9..-18.2; stairs foot at y -21.9. The back wall's door is at x 0 in the prototype: it must move aside (about x +-6.5) in the backwall piece.
