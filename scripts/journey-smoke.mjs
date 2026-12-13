import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { build as buildVite } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';
import { playLoop } from './pluto-loop-smoke.mjs';

const build = resolve('artifacts/journey-browser-build');
process.env.VITE_PLAYER_SESSION_PROOF = '1';
await buildVite({ mode: 'browser-test',
  build: { outDir: build } });
const browser = await launchBattleBrowser();
async function context(mobile = true) {
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: mobile, hasTouch: mobile, reducedMotion: 'reduce',
    ...(mobile ? { userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 10) AppleWebKit/537.36 Chrome/132.0.0.0 Mobile Safari/537.36' } : {}) });
  await ctx.route('http://localhost:5181/**', route => {
    const pathname = new URL(route.request().url()).pathname.replace(/^\/releases\/journey-test\/v1\//, '/');
    const file = resolve(build, `.${pathname === '/' ? '/index.html' : pathname}`);
    return file.startsWith(build + sep) && existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
  });
  return ctx;
}
try {
  const ctx = await context();
  await playLoop(await ctx.newPage(), 'http://localhost:5181/?frontend=ship&catalog=epsilon-two-site', 2, {
    returnAfterFirst: true,
    async onCockpitReady(page, attempt) {
      const exits = await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        document.dispatchEvent(new Event('visibilitychange'));
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
        delete document.hidden;
        document.dispatchEvent(new Event('visibilitychange'));
        return window.__journeyEvents.filter(event => event.name === 'session_end');
      });
      assert.equal(exits.length, 1, 'Backgrounding and hiding the page report one exit.');
      const { payload } = exits[0];
      assert.equal(payload.screen, 'deployment');
      assert.equal(payload.last_checkpoint, 'cockpit_ready');
      assert.equal(payload.trigger, 'hidden');
      assert.equal(payload.mission_id, attempt.mission_id);
      assert.equal(payload.attempt_id, attempt.attempt_id);
      assert.equal(payload.mode, 'live');
      await page.getByRole('button', { name: 'Resume battle', exact: true }).click();
    },
  });
  await ctx.close();

  // Exercise the real SDK transport as a native host, including the launch event queued before SDK readiness.
  for (const [playerId, mobile] of [['test-guest-one', true], ['test-guest-two', true], ['test-desktop', false]]) {
    const hosted = await context(mobile), stored = new Map();
    await hosted.exposeFunction('journeyTestHost', raw => {
      const { type, data } = JSON.parse(raw);
      if (!data?.requestId) return null;
      let value = {};
      if (type === 'INITIALIZE_SDK') value = { instanceId: 'journey-test',
        environment: { platform: mobile ? 'android' : 'web', browserInfo: { isMobile: mobile } },
        profile: { id: playerId, username: 'Test', isAnonymous: true }, safeArea: { top: 0, right: 0, bottom: 0, left: 0 } };
      if (type === 'H5_APP_STORAGE_GET_ITEM') value = stored.get(data.key) ?? null;
      if (type === 'H5_APP_STORAGE_SET_ITEM') stored.set(data.key, data.value);
      if (type === 'H5_LEADERBOARD_SUBMIT_SCORE') {
        assert.ok(stored.has('pluto-journey-proof-v1'));
        assert.equal(data.metadata, undefined);
        value = { accepted: true, rank: 1 };
      }
      return { type: 'H5_RESPONSE', data: { requestId: data.requestId, success: true, value } };
    });
    await hosted.addInitScript(() => {
      window.__hostMessages = [];
      window.ReactNativeWebView = { async postMessage(raw) {
        window.__hostMessages.push(JSON.parse(raw));
        const reply = await window.journeyTestHost(raw);
        if (reply) window.dispatchEvent(new MessageEvent('message', { data: reply }));
      } };
    });
    const hostPage = await hosted.newPage();
    await hostPage.goto('http://localhost:5181/releases/journey-test/v1/?frontend=ship&_pid=journey-test&_parent=http%3A%2F%2Frun-host.test');
    await hostPage.locator('[data-start]').click();
    await hostPage.locator('[data-map-id="3771915158-661579380-3118479143-1294242304"]').press('Enter');
    await hostPage.locator('[data-travel]').click();
    await hostPage.waitForFunction(() => window.__hostMessages.some(message => message.type === 'H5_TRACK_FUNNEL_STEP' && message.data.stepNumber === 6), undefined, { timeout: 5000 })
      .catch(async error => { console.log('Hosted test messages:', await hostPage.evaluate(() => window.__hostMessages)); throw error; });
    const messages = await hostPage.evaluate(() => window.__hostMessages);
    assert.deepEqual(messages.filter(message => message.type === 'H5_TRACK_FUNNEL_STEP').map(message => message.data.stepNumber), [1, 2, 3, 4, 5, 6]);
    assert.ok(messages.some(message => message.type === 'H5_LOG_ANALYTICS_EVENT' && message.data.eventName === 'game_loaded'));
    assert.ok(messages.filter(message => message.type === 'H5_TRACK_FUNNEL_STEP').every(message => message.data.funnelName === 'starter_campaign_v3'));
    {
      await hostPage.waitForFunction(() => window.__hostMessages.some(message => message.type === 'H5_LEADERBOARD_SUBMIT_SCORE'), undefined, { timeout: 5000 })
        .catch(async error => { console.log('Storage test messages:', await hostPage.evaluate(() => window.__hostMessages)); throw error; });
      const saved = JSON.parse(stored.get('pluto-journey-proof-v1')).sessions[0];
      assert.equal(saved.playerId, playerId); assert.equal(saved.isAnonymous, true);
      assert.equal(saved.sessionId, await hostPage.evaluate(() => window.__journeyEvents[0].payload.journey_id));
      assert.ok(saved.events.some(event => event.name === 'game_loaded'));
      assert.equal(saved.platform, mobile ? 'mobile' : 'desktop');
    }
    await hosted.close();
  }
  console.log('Journey browser smoke passed: v3 funnel, lifecycle and mocked mobile/desktop SDK transport.');
} finally { await browser.close(); }
