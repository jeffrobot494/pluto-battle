import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { build as buildVite } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';
import fixture from '../tests/fixtures/campaign-library.json' with { type: 'json' };

const build = resolve('artifacts/journey-browser-build');
await buildVite({ mode: 'browser-test',
  resolve: { alias: { '../content/library.json': resolve('tests/fixtures/campaign-library.json') } },
  build: { outDir: build } });
const browser = await launchBattleBrowser();
async function context() {
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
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
  const [campaign] = fixture.campaigns;
  const level = fixture.levels.find(item => item.id === campaign.levels[0]);
  await page.goto('http://localhost:5181/');
  await page.getByRole('navigation', { name: 'Start screen' }).getByRole('button', { name: 'Campaign', exact: true }).tap();
  await page.getByRole('heading', { name: 'Choose a planet', exact: true }).waitFor();
  assert.deepEqual((await names()).filter(name => name.endsWith('_viewed') || name === 'game_loaded' || name === 'campaign_clicked'),
    ['game_loaded', 'start_screen_viewed', 'campaign_clicked', 'campaign_screen_viewed']);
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
  const checkpoints = ['game_loaded', 'start_screen_viewed', 'campaign_clicked', 'campaign_screen_viewed',
    'planet_selected', 'mission_selected', 'deployment_viewed', 'mission_started'];
  assert.deepEqual((await names()).filter(name => checkpoints.includes(name)), checkpoints);
  const started = await page.evaluate(() => window.__journeyEvents.find(event => event.name === 'mission_started').payload);
  assert.equal(started.returning, false, 'a fresh standalone save is a new player');
  assert.equal((await names()).includes('live_mission_started'), started.mode === 'live', 'only live battles reach step 9');
  assert.deepEqual(errors, []);
  await ctx.close();

  // Exercise the real SDK transport as a native host, including the launch event queued before SDK readiness.
  const hosted = await context();
  await hosted.exposeFunction('journeyTestHost', raw => {
    const { type, data } = JSON.parse(raw);
    if (!data?.requestId) return null;
    let value = {};
    if (type === 'INITIALIZE_SDK') value = { instanceId: 'journey-test',
      profile: { id: 'test-player', username: 'Test' }, safeArea: { top: 0, right: 0, bottom: 0, left: 0 } };
    if (type === 'H5_APP_STORAGE_GET_ITEM') value = null;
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
  await hostPage.getByRole('navigation', { name: 'Start screen' }).getByRole('button', { name: 'Campaign', exact: true }).tap();
  await hostPage.getByRole('heading', { name: 'Choose a planet', exact: true }).waitFor();
  await hostPage.waitForFunction(() => window.__hostMessages.some(message => message.type === 'H5_TRACK_FUNNEL_STEP' && message.data.stepNumber === 4), undefined, { timeout: 5000 })
    .catch(async error => { console.log('Hosted test messages:', await hostPage.evaluate(() => window.__hostMessages)); throw error; });
  const messages = await hostPage.evaluate(() => window.__hostMessages);
  assert.deepEqual(messages.filter(message => message.type === 'H5_TRACK_FUNNEL_STEP').map(message => message.data.stepNumber), [1, 2, 3, 4]);
  assert.ok(messages.some(message => message.type === 'H5_LOG_ANALYTICS_EVENT' && message.data.eventName === 'game_loaded'));
  assert.ok(messages.filter(message => message.type === 'H5_TRACK_FUNNEL_STEP').every(message => message.data.funnelName === 'mission_entry_v1'));
  await hosted.close();
  console.log('Journey browser smoke passed: ordered checkpoints, deployment dropout, combat start, hosted SDK delivery.');
} finally { await browser.close(); }
