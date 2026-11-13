import raw from '../content/library.json';
import { parseLibrary, type Library } from './content.ts';

/** The levels and campaigns authored in the level editor (`npm run editor`), bundled into the game. */
export const CONTENT: Library = parseLibrary(JSON.stringify(raw));
