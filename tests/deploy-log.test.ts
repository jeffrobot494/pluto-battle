import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendBuildLog, parseDeployResult } from '../scripts/deploy.mjs';

test('deploy result: the JSON line after any human output; failure or no version throws', () => {
  const out = 'Uploading…\nDone\n{"success":true,"gameId":"g1","version":"1.51.0","shareUrl":"x","visibility":"private"}\n';
  assert.equal(parseDeployResult(out).version, '1.51.0');
  assert.throws(() => parseDeployResult('{"success":false,"error":"preflight"}'), /failure/);
  assert.throws(() => parseDeployResult('Deployed!\n'), /no JSON result/);
});

test('build log appends one entry per deploy and skips an exact repeat', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'build-log-')), 'builds.json');
  appendBuildLog(path, { runVersion: '1.51.0', buildId: 'b1' });
  appendBuildLog(path, { runVersion: '1.51.0', buildId: 'b1' });
  appendBuildLog(path, { runVersion: '1.52.0', buildId: 'b2' });
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')).map((e: { runVersion: string }) => e.runVersion), ['1.51.0', '1.52.0']);
});
