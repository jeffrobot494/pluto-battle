import raw from '../content/library.json';
import settings from '../content/game-settings.json';
import { parseLibrary, type Library } from './content.ts';
import { parseGameSettings, type GameSettings } from './game-settings.ts';

/** The levels and campaigns authored in the level editor (`npm run editor`), bundled into the game. */
export const CONTENT: Library = parseLibrary(JSON.stringify(raw));
/** AI profiles and player ranks from the editor's Game settings screen, bundled into the game. */
export const GAME_SETTINGS: GameSettings = parseGameSettings(JSON.stringify(settings));
