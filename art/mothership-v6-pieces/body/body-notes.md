# body (head + top deck), structure only. Round 4: irregular blocks, thicker head

Forma part: `body_preview` (one union, material `hull` (0.55,0.5,0.6), flat).
- Bbox: x -60.9..60.2, y -48.8..46.9, z -11.0..17.6 (about 121 x 96 x 28.6 m).
- Mesh: 5440 verts / 10892 faces, watertight (WT ok, NM 0). Volume 177234.6.
- Renders: body-front.png, body-iso.png, body-left.png (round 4). body-back.png, if present, is stale (round 1).
- `body.forma` holds exactly the operations used. In the session the part was built in the same stages
  (`_t1`/`_t2` block groups, then rim, then `_x1`, then `_x3`, then the cuts, then the additions), using the same
  parameters as the file.

## Changes in round 4
- **Rim (16 blocks, irregular):** each block has its own outward scale (s 0.94 to 1.07, so neighbours differ by
  up to about 7 m in reach), its own angular length and its own top and bottom.
  - Lengths mix long blocks of about 28 to 36 m (spans of 30 to 36 degrees) with short ones of about 10 to 15 m
    (14 to 16 degrees).
  - Tops are staggered from 8.6 to 9.8. Bottoms are staggered from -6.2 to -4.4.
  - The left/right pattern is roughly balanced but not mirrored.
  - Front block: 258..282 degrees, s 1.04. The hangar blocks are s 1.0: left 166..196, right 350..20.
- **Underside (13 blocks):** irregular widths of 18 to 34 degrees, with outward scale 0.96 to 1.05.
- **Upper tier A (13 plates) and tier B (11 plates):** irregular widths. Tier A plates have s 0.97 to 1.05; tier B
  plates have s 1.0 to 1.05 at their base, and all of them taper to the same edge under the deck.
- **Thicker head:** the rim now runs from about z -6.2 to 9.8, and the underside goes down to z -11.0 (was -6).
  The head is now about 28.6 m tall.
- **Underbody socket:** an octagonal recess 32 x 25, cut 0.8 m into the bottom face. **The bottom face is now at
  z = -11.0, and the socket floor is at z = -10.2.** The underbody should attach at z about -11 (was -6.5).
- **Unchanged:**
  - Deck: z 17.6, octagon 70 x 52 at (0, 0.6), top clear. Its collar step is now 72 x 54 at z 16.4..17.1.
  - Hangars at real sizes:
    - Front: 10 x 3.6 m, recess about 1 m deep.
    - Left: 8.5 x 4.4 m at y -8.
    - Right: 8.5 x 4.4 m at y +6.
  - The 44 m V-dipping brow bar.
  - 22 framed window slots.
- **Small geometry fixes, so the union stays valid:** surfaces that were exactly coplanar are now offset slightly.
  - Rim core top: 8.9.
  - Underside blocks start at z -10.8.
  - Tier A plate tops: z 13.5. Tier B plate bottoms: z 13.7.
  - Tier B core top: z 16.95.
  - Deck collar top: z 17.1.

## Open issues
- The side hangar insets trim the side blocks, so x reaches about +-60 rather than +-61.
- A few window insets on the sloped tiers read as notches open at the top.
- The head is still wide and flat overall (121 x 28.6 m), though thicker than in round 3.
