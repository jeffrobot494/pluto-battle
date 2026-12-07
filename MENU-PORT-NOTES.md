# Menu port notes (Dec 7)

- `prototypes/main-menu-ship/{main,room-view,deck-interior,ship-files,ticker-font,room-ticker,room-buttons}.js` → copied to `src/menu-ship/`. `main.js` becomes `ship-scene.js`, with its top-level body wrapped in `createShipScene(screen)`, which returns `{ enterRoom, leaveRoom, enterDeck, leaveDeck, dispose }`. The prototype's top bar and room overlay are not created.
- New presentation `src/menu-ship-frontend.ts` (`mountMenuShip`) is a `FrontendView` on the existing `FrontendController`. It owns the title → C&C → submenu overlays (flat 2D, hologram-styled in `src/menu-ship.css`, which uses the map's lime #b8ff1a with glow, scanlines and flicker).
- `app.ts` uses it by default; `?frontend=buttons` keeps the old `placeholder-frontend.ts` menu as the fallback. `start-screen.ts` and the start-scene are no longer the entry.
- C&C entry: the camera path is changed to fly at the C&C window with the Deck dive's green flash (`DIVE_FLASH`). It holds green while the interior GLB loads, then fades.
- Squads: the Deck dive's green flash, then the existing game squad hangar session (`squad-hangar.ts`) is mounted on top. Missions: a fade covers the switch to `mission-battle`.
