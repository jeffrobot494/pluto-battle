import raw from '../content/library.json';
import settings from '../content/game-settings.json';
import tuningDefaults from '../content/tuning-defaults.json';
import { parseLibrary, type Library } from './content.ts';
import { parseGameSettings, type GameSettings } from './game-settings.ts';
import { parseTuningDefaults, type TuningDefaults } from './tuning.ts';

/** The levels and campaigns authored in the level editor (`npm run editor`), bundled into the game. */
export const CONTENT: Library = parseLibrary(JSON.stringify(raw));
/** AI profiles and player ranks from the editor's Game settings screen, bundled into the game. */
export const GAME_SETTINGS: GameSettings = parseGameSettings(JSON.stringify(settings));
/** Tuning saved from the sandbox's "Save to defaults" button, bundled into the game. Pass it to missions. */
export const TUNING_DEFAULTS: TuningDefaults = parseTuningDefaults(JSON.stringify(tuningDefaults));
