# Pluto Battle scene editor plan

Updated November 21, 2026.

The first editor is a simple way to open and switch between the game's 3D scenes. A scene can be a level, the ship, or the setting behind a UI screen. The current priority is scene switching and saving.

## Interface

Show the current scene in one large viewport. Put a **File** button at the top, with exactly three commands:

- **New scene** creates a scene with a name and a scene type.
- **Save scene** saves the current scene.
- **Load scene** lists available scenes and opens the selected one.

Display the current scene's name beside File. Keep the rest of the editor out of the way. Do not require campaign progression or unlocks to open a scene.

## Scenes

Every existing level should be directly selectable. Ship and UI scenes should appear in the same Load scene dialog, grouped under clear labels. A UI scene can include both the 3D background and the screen shown over it.

Examples are the ship bridge, start screen, planet selection, and armory. Loading one replaces the scene in the viewport. The UI's own buttons can remain placeholders while the editor workflow is being established.

## Save and load

A scene has a stable ID, a name, a type, and the scene data required to reopen it. Preserve the camera view when saving. Saving an opened scene updates that scene; a newly created scene receives its own ID.

Use the same scene data and rendering code as the game when integrating the real editor. Loading a different scene must clean up the previous scene's renderer resources and event listeners.

The standalone prototype saves to browser storage. In the real editor, connect these commands to the draft workspace storage described in the existing [RUN authoring plan](run-content-authoring-plan.md). Saving a draft does not publish it to the player game.

## Current prototype

The [prototype](prototypes/studio/index.html) now has just the File menu and scene viewport. Load scene lists the current project's level names, plus ship and UI examples. Its simple WebGL scenes are stand-ins, not the actual game maps, models, or screens. Dragging or scrolling changes the camera view; Save scene keeps that view in this browser.

The former Experiment, Assets, Author, and Player preview interface has been removed from this prototype. Asset tuning and phone preview are deferred until the basic scene workflow is useful. Previous prototype storage is left untouched.

## Next implementation step

Replace the stand-ins with the real game's level, ship, and UI scene mounts. Keep the same small File menu. Verify that each scene can be opened directly, saved, and reopened without navigating the campaign or changing source code for routine scene selection.

The first milestone is complete when the developer can switch between a real level, ship scene, and UI scene through File, and save and reload the supported scene state.
