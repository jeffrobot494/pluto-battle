import { STARTER_CAMPAIGN_ID } from './campaign-progress.ts';
import type { Library } from './content.ts';

/**
 * TEST FIXTURES ONLY (dev server and browser-test builds; release builds never import this module). The user authors
 * Epsilon IV's second mission; until it exists, `?catalog=epsilon-two-site` exercises a two-site starter by borrowing an
 * existing level, and `?catalog=epsilon-three-site` a three-site one. The real content/library.json is never changed,
 * and a fixture is never deployed. Evidence gathered with a fixture must say so.
 */
export const CATALOG_FIXTURES = ['epsilon-two-site', 'epsilon-three-site', 'campaign-expansion'] as const;
export const EXPANSION_TEST_LEVEL = '1024374036-1624170414-229889577-87202256';
export type CatalogFixture = typeof CATALOG_FIXTURES[number];

export function fixtureLibrary(library: Library, fixture: CatalogFixture): Library {
  const copy: Library = structuredClone(library);
  const starter = copy.campaigns.find(campaign => campaign.id === STARTER_CAMPAIGN_ID);
  if (!starter) return copy;
  if (fixture === 'campaign-expansion') {
    const candidate = copy.levels.find(level => level.id === EXPANSION_TEST_LEVEL);
    if (candidate && starter.levels.length) starter.levels = [candidate.id, ...starter.levels.filter(id => id !== candidate.id)];
    return copy;
  }
  const wanted = fixture === 'epsilon-two-site' ? 2 : 3;
  // Borrow levels from the other campaigns, in library order (a level reused in two campaigns is a case worth covering).
  const spare = copy.campaigns.filter(campaign => campaign !== starter).flatMap(campaign => campaign.levels).filter(id => !starter.levels.includes(id));
  starter.levels = [...starter.levels, ...spare].slice(0, Math.max(wanted, starter.levels.length));
  return copy;
}

/** The fixture named by `?catalog=` on this page, if any. */
export function requestedFixture(search = location.search): CatalogFixture | undefined {
  const name = new URLSearchParams(search).get('catalog');
  return CATALOG_FIXTURES.find(item => item === name);
}
