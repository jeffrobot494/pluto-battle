import assert from 'node:assert/strict';
import test from 'node:test';
import { parseLibrary, sampleLibrary, type Library } from '../src/content.ts';
import { campaignPreview } from '../src/campaign-views.ts';

const withPreview = (preview: unknown): string => {
  const library = sampleLibrary() as Library & { campaigns: Record<string, unknown>[] };
  library.campaigns[0].preview = preview;
  return JSON.stringify(library);
};

test('campaign previews save and load with the library', () => {
  const preview = { image: 'campaign-previews/123-abc.webp', description: 'Dust storms and dug-in snipers.', difficulty: 4 };
  const loaded = parseLibrary(withPreview(preview));
  assert.deepEqual(loaded.campaigns[0].preview, preview);
  assert.deepEqual(parseLibrary(JSON.stringify(loaded)).campaigns[0].preview, preview);
});

test('campaigns without a preview still load', () => {
  const library = sampleLibrary();
  assert.equal(parseLibrary(JSON.stringify(library)).campaigns[0].preview, undefined);
  assert.doesNotThrow(() => parseLibrary(withPreview({})));
});

test('invalid previews are refused', () => {
  for (const preview of [{ difficulty: 0 }, { difficulty: 6 }, { difficulty: 2.5 }, { description: 'x'.repeat(161) },
    { image: '../secret.png' }, { image: 'https://example.com/a.png' }, { image: 'campaign-previews/a.gif' }])
    assert.throws(() => parseLibrary(withPreview(preview)), undefined, JSON.stringify(preview));
});

test('the campaign map shows the authored preview, or a clean fallback', () => {
  const [campaign] = sampleLibrary().campaigns;
  const empty = campaignPreview(campaign);
  assert.match(empty, /campaign-preview-placeholder/);
  assert.match(empty, /unrated/);
  assert.doesNotMatch(empty, /<img|campaign-description/);
  const full = campaignPreview({ ...campaign, preview: { image: 'campaign-previews/x-1.jpg', description: 'Hold the <ridge>.', difficulty: 2 } });
  assert.match(full, /<img src="\.\/campaign-previews\/x-1\.jpg"/);
  assert.match(full, /Hold the &lt;ridge&gt;\./);
  assert.equal(full.match(/<i class="on">/g)?.length, 2);
  assert.doesNotMatch(full, /unrated/);
});
