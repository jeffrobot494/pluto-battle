import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { build as buildVite } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';
import fixture from '../tests/fixtures/campaign-library.json' with { type: 'json' };

const build = resolve('artifacts/journey-browser-build');
const starterId = JSON.parse(readFileSync('content/library.json', 'utf8')).campaigns.find(c => c.name === 'Epsilon IV').id;
const journeyFixture = structuredClone(fixture);
journeyFixture.campaigns[0].id = starterId;
journeyFixture.campaigns[0].name = 'Epsilon IV';
journeyFixture.campaigns[0].levels = [journeyFixture.campaigns[0].levels[0]];
mkdirSync('artifacts', { recursive: true });
writeFileSync('artifacts/journey-library.json', JSON.stringify(journeyFixture));
process.env.VITE_PLAYER_SESSION_PROOF = '1';
await buildVite({ mode: 'browser-test',
  resolve: { alias: { '../content/library.json': resolve('artifacts/journey-library.json') } },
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
  await ctx.addInitScript(() => localStorage.setItem('pluto-battle-controls-mobile-v1', 'tap-to-scale'));
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const names = () => page.evaluate(() => window.__journeyEvents.map(event => event.name));
  const [campaign] = journeyFixture.campaigns;
  const level = journeyFixture.levels.find(item => item.id === campaign.levels[0]);
  await page.goto('http://localhost:5181/');
  await page.getByRole('navigation', { name: 'Start screen' }).getByRole('button', { name: 'Campaign', exact: true }).tap();
  await page.getByRole('heading', { name: 'Choose a planet', exact: true }).waitFor();
  assert.deepEqual((await names()).filter(name => name.endsWith('_viewed') || name === 'game_loaded' || name === 'campaign_clicked'),
    ['game_loaded', 'start_screen_viewed', 'campaign_clicked']);
  const planet = page.getByRole('button', { name: `${campaign.name}, Available`, exact: true });
  await planet.tap();
  if (await page.getByText('Select this planet again to begin the campaign.', { exact: true }).isVisible()) await planet.tap();
  await page.getByRole('heading', { name: campaign.name, exact: true }).waitFor();
  const ready = page.getByRole('button', { name: `${level.name}, Ready`, exact: true });
  await ready.tap();
  await page.waitForFunction(() => window.__mission?.deploying);
  assert.ok((await names()).includes('deployment_viewed'));
  assert.ok(!(await names()).includes('mission_started'), 'Opening deployment is not combat entry.');
  // Background while stuck at deployment: duplicate lifecycle signals must produce one exit.
  const exit = await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    document.dispatchEvent(new Event('visibilitychange'));
    const exits = window.__journeyEvents.filter(event => event.name === 'session_end');
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    document.dispatchEvent(new Event('visibilitychange'));
    return exits;
  });
  assert.equal(exit.length, 1);
  assert.equal(exit[0].payload.screen, 'deployment');
  assert.equal(exit[0].payload.last_checkpoint, 'deployment_viewed');
  assert.equal(exit[0].payload.mission_id, level.id);
  const point = await page.evaluate(position => {
    const { sim, renderer } = window.__mission;
    const x = sim.grid.halfWidth * (position.x / 50 - 1), z = sim.grid.halfDepth * (position.z / 50 - 1);
    const screen = renderer.worldScreen(x, sim.terrain.heightAt(x, z), z);
    const rect = document.querySelector('#viewport canvas').getBoundingClientRect();
    return { x: rect.left + screen.x, y: rect.top + screen.y };
  }, level.zones[0]);
  await page.touchscreen.tap(point.x, point.y);
  await page.locator('[data-deploy]:enabled').waitFor();
  await page.getByRole('button', { name: 'Deploy', exact: true }).tap();
  await page.waitForFunction(() => window.__journeyEvents.some(event => event.name === 'mission_started'));
  const checkpoints = ['game_loaded', 'start_screen_viewed', 'campaign_clicked',
    'planet_selected', 'mission_selected', 'deployment_viewed', 'soldiers_placed', 'deploy_clicked', 'mission_started'];
  assert.deepEqual((await names()).filter(name => checkpoints.includes(name)), checkpoints);
  const started = await page.evaluate(() => window.__journeyEvents.find(event => event.name === 'mission_started').payload);
  assert.equal(started.returning, false, 'a fresh standalone save is a new player');
  assert.ok(!(await names()).includes('campaign_screen_viewed'));
  assert.deepEqual(errors, []);
  await ctx.close();

  // The shipping presentation: real Start/arrival, valid placement, simulated win, then live completion/results mount.
  const shipContext = await context(), ship = await shipContext.newPage(), shipErrors = [];
  ship.on('pageerror', error => shipErrors.push(error.message));
  const shipEvents = () => ship.evaluate(() => window.__journeyEvents);
  await ship.goto('http://localhost:5181/?frontend=ship');
  await ship.locator('[data-start]').waitFor({ timeout: 60000 });
  assert.deepEqual((await shipEvents()).filter(e => e.name.endsWith('_viewed')).map(e => e.name), ['start_screen_viewed']);
  await ship.locator('[data-start]').click();
  assert.ok(!(await shipEvents()).some(e => e.name === 'main_menu_viewed'), 'Start intent is not arrival');
  await ship.getByRole('navigation', { name: 'Main menu' }).waitFor({ timeout: 30000 });
  await ship.locator('[data-go="campaign"]').click();
  await ship.locator(`[data-campaign="${starterId}"]`).click();
  await ship.locator('[data-mission]').first().click();
  async function deploy(mode) {
    await ship.locator(`[data-launch="${mode}"]`).click();
    await ship.waitForFunction(() => window.__mission?.deploying);
    await ship.waitForFunction(() => !document.querySelector('.ship-cover')?.hasAttribute('data-on'));
    const before = (await shipEvents()).filter(e => e.name === 'soldiers_placed').length;
    await ship.evaluate(() => window.__mission.deployment.tap(null));
    assert.equal((await shipEvents()).filter(e => e.name === 'soldiers_placed').length, before, 'invalid tap is not placement');
    const point = await ship.evaluate(position => {
      const { sim, renderer } = window.__mission;
      const x = sim.grid.halfWidth * (position.x / 50 - 1), z = sim.grid.halfDepth * (position.z / 50 - 1);
      const screen = renderer.worldScreen(x, sim.terrain.heightAt(x, z), z), rect = renderer.webgl.domElement.getBoundingClientRect();
      return { x: rect.left + screen.x, y: rect.top + screen.y };
    }, level.zones[0]);
    // A retry can restore its plan; clear it before checking a genuinely new placement.
    if (await ship.locator('[data-clear-all]').isVisible()) await ship.locator('[data-clear-all]').click();
    await ship.touchscreen.tap(point.x, point.y);
    await ship.locator('[data-deploy]:enabled').waitFor();
    assert.equal((await shipEvents()).filter(e => e.name === 'soldiers_placed').length, before + 1);
    await ship.locator('[data-deploy]').click();
    await ship.waitForFunction(() => window.__mission && !window.__mission.deploying);
    await ship.evaluate(() => {
      const { sim } = window.__mission;
      for (let i = 0; i < sim.used; i++) if (sim.team[i] === 1 && sim.hp[i] > 0) sim.damage(sim.id[i], 1e9);
      sim.step();
    });
    await ship.locator('[data-report-action]').first().waitFor({ timeout: 15000 });
  }
  await deploy('simulate');
  assert.ok(!(await shipEvents()).some(e => e.name === 'campaign_results_viewed'), 'a simulated win cannot show campaign completion');
  await ship.locator('[data-report-action="missions"]').click();
  await ship.locator('[data-launch="live"]').waitFor();
  await deploy('live');
  assert.ok(!(await shipEvents()).some(e => e.name === 'campaign_results_viewed'), 'victory alone is not results mounting');
  await ship.locator('[data-report-action="continue"]').click();
  await ship.getByRole('heading', { name: 'Campaign victory', exact: true }).waitFor();
  const complete = await shipEvents();
  const ordered = ['game_loaded', 'start_screen_viewed', 'start_clicked', 'main_menu_viewed', 'campaign_clicked',
    'planet_selected', 'mission_selected', 'deployment_viewed', 'soldiers_placed', 'deploy_clicked', 'mission_started', 'campaign_results_viewed'];
  let previous = -1;
  for (const name of ordered) { const index = complete.findIndex(e => e.name === name); assert.ok(index > previous, name); previous = index; }
  const finishes = complete.filter(e => e.name === 'mission_finished');
  assert.deepEqual(finishes.map(e => e.payload.mode), ['simulate', 'live']);
  assert.ok(finishes.every(e => e.payload.outcome === 'plutonians' && e.payload.campaign_id === starterId && e.payload.attempt_id));
  assert.deepEqual(shipErrors, []);
  await shipContext.close();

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
    await hostPage.goto('http://localhost:5181/releases/journey-test/v1/?_pid=journey-test&_parent=http%3A%2F%2Frun-host.test');
    await hostPage.getByRole('navigation', { name: 'Start screen' }).getByRole('button', { name: 'Campaign', exact: true }).click();
    await hostPage.getByRole('heading', { name: 'Choose a planet', exact: true }).waitFor();
    await hostPage.waitForFunction(() => window.__hostMessages.some(message => message.type === 'H5_TRACK_FUNNEL_STEP' && message.data.stepNumber === 5), undefined, { timeout: 5000 })
      .catch(async error => { console.log('Hosted test messages:', await hostPage.evaluate(() => window.__hostMessages)); throw error; });
    const messages = await hostPage.evaluate(() => window.__hostMessages);
    assert.deepEqual(messages.filter(message => message.type === 'H5_TRACK_FUNNEL_STEP').map(message => message.data.stepNumber), [1, 2, 5]);
    assert.ok(messages.some(message => message.type === 'H5_LOG_ANALYTICS_EVENT' && message.data.eventName === 'game_loaded'));
    assert.ok(messages.filter(message => message.type === 'H5_TRACK_FUNNEL_STEP').every(message => message.data.funnelName === 'starter_campaign_v3'));
    if (mobile) {
      await hostPage.waitForFunction(() => window.__hostMessages.some(message => message.type === 'H5_LEADERBOARD_SUBMIT_SCORE'), undefined, { timeout: 5000 })
        .catch(async error => { console.log('Storage test messages:', await hostPage.evaluate(() => window.__hostMessages)); throw error; });
      const saved = JSON.parse(stored.get('pluto-journey-proof-v1')).sessions[0];
      assert.equal(saved.playerId, playerId); assert.equal(saved.isAnonymous, true);
      assert.equal(saved.sessionId, await hostPage.evaluate(() => window.__journeyEvents[0].payload.journey_id));
      assert.ok(saved.events.some(event => event.name === 'game_loaded'));
    } else {
      await hostPage.evaluate(() => new Promise(requestAnimationFrame));
      assert.equal(stored.has('pluto-journey-proof-v1'), false, 'desktop aggregate analytics must not create phone session records');
    }
    await hosted.close();
  }
  console.log('Journey browser smoke passed: existing funnel and two mocked guests saving/discovering the same journey through the SDK.');
} finally { await browser.close(); }
