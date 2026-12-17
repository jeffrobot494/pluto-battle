import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { build as buildVite } from 'vite';
import { launchBattleBrowser } from './battle-browser.mjs';
import library from '../tests/fixtures/campaign-library.json' with { type: 'json' };

import { groundPoint } from './cockpit-browser.mjs';
const fixture = structuredClone(library);
await mkdir('artifacts', { recursive: true });
await writeFile('artifacts/music-library.json', JSON.stringify(fixture));
const build = resolve('artifacts/music-browser-build');
if (process.env.BATTLE_MUSIC_BUILT !== '1') await buildVite({
  mode: 'browser-test',
  resolve: { alias: { '../content/library.json': resolve('artifacts/music-library.json') } },
  build: { outDir: build },
});

const browser = await launchBattleBrowser(['--autoplay-policy=document-user-activation-required']);
const origin = 'http://localhost:5181', prefix = '/releases/music-v1/';
const errors = [], requests = [], mediaRequests = [], report = {};

async function makePage(options = {}, missingMenu = false, selectedBrowser = browser, sandboxed = false, blockAutoplay = false) {
  const context = await selectedBrowser.newContext({ reducedMotion: 'reduce', ...options });
  await context.addInitScript(blocked => {
    try {
      localStorage.setItem('pluto-battle-controls-mobile-v1', 'tap-to-scale');
      localStorage.setItem('pluto-battle-controls-desktop-v1', 'tap-to-hold');
    } catch { /* The opaque-origin hosting case cannot access browser storage. */ }
    if (blocked) {
      // Exercise recovery deterministically, regardless of the installed browser's autoplay heuristics.
      let interacted = false;
      for (const event of ['pointerdown', 'keydown']) document.addEventListener(event, input => { if (input.isTrusted) interacted = true; }, true);
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        return interacted ? play.call(this)
          : Promise.reject(new DOMException('A user gesture is required.', 'NotAllowedError'));
      };
    }
  }, blockAutoplay);
  await context.route(`${origin}/**`, async route => {
    const url = new URL(route.request().url());
    if (url.pathname.includes('/audio/music/')) {
      requests.push(url.pathname);
      mediaRequests.push({ path: url.pathname, origin: route.request().headers().origin });
    }
    if (missingMenu && url.pathname.endsWith('menu-bgm.mp3')) return route.fulfill({ status: 404, body: '' });
    const file = resolve(build, url.pathname.slice(prefix.length) || 'index.html');
    if (url.pathname.startsWith(prefix) && file.startsWith(build + sep) && existsSync(file) && file.endsWith('.mp3')) {
      // Media seeks require the byte-range responses supplied by real static hosting.
      const bytes = await readFile(file), range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range ?? '');
      const headers = { 'content-type': 'audio/mpeg', 'accept-ranges': 'bytes', 'access-control-allow-origin': '*' };
      if (!range) return route.fulfill({ status: 200, headers, body: bytes });
      const first = Number(range[1]), last = range[2] ? Math.min(Number(range[2]), bytes.length - 1) : bytes.length - 1;
      return route.fulfill({ status: 206, headers: { ...headers, 'content-range': `bytes ${first}-${last}/${bytes.length}` }, body: bytes.subarray(first, last + 1) });
    }
    const headers = { 'access-control-allow-origin': '*' };
    if (sandboxed && file.endsWith('index.html')) headers['content-security-policy'] = 'sandbox allow-scripts allow-forms allow-pointer-lock';
    return url.pathname.startsWith(prefix) && file.startsWith(build + sep) && existsSync(file)
      ? route.fulfill({ path: file, headers }) : route.fulfill({ status: 404, body: '' });
  });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + prefix + '?frontend=ship');
  await page.waitForFunction(() => !!window.__music);
  return { context, page };
}

const snapshot = page => page.evaluate(() => window.__music.snapshot());
const playing = (page, track) => page.waitForFunction(track => {
  const state = window.__music.snapshot();
  return state.track === track && state.state === 'playing' && state.activeTracks.length === 1;
}, track);
const button = (page, name) => page.getByRole('button', { name, exact: true });
/** Title → Start flies into C&C; the menu track keeps playing (title, C&C and Hangar share it). */
async function enterShip(page) {
  await button(page, 'Start').click();
  await page.locator('[data-map-kind=body]:not([data-off])').first().waitFor({ timeout: 30000 });
}
/** Back out of menu screens (and the Settings panel) until the C&C main menu shows. */
async function mainMenu(page) {
  for (let i = 0; i < 20 && !(await page.locator('[data-map-kind=body]:not([data-off])').first().isVisible()); i++) {
    const back = page.locator('.ship-menu-ui [data-back]');
    if (await back.isVisible()) await back.click();
    await page.waitForTimeout(250);
  }
  await page.locator('[data-map-kind=body]:not([data-off])').first().waitFor({ timeout: 15000 });
}
/** Settings → Combat simulator, from the main menu. */
async function openSimulator(page) {
  await button(page, 'Settings').click(); await button(page, 'Combat simulator').click();
  await button(page, 'Start simulation').waitFor({ timeout: 30000 });
}
/** Confirm travel and select the first site on the globe. */
async function openPlanet(page, campaign) {
  await page.locator('[data-map-id="' + campaign.id + '"]').press('Enter');
  await page.locator('[data-travel="' + campaign.id + '"]').press('Enter');
  await playing(page, 'ui');
  await page.locator('[data-map-id="' + campaign.levels[0] + '"]').press('Enter');
  await page.locator('[data-launch="live"]').waitFor();
  assert.equal(await page.locator('[data-launch="simulate"]').count(), 0);
}
const controls = page => page.locator('.game-audio-floating');
const setVolume = (locator, value) => locator.evaluate((input, value) => {
  input.value = String(value); input.dispatchEvent(new Event('input', { bubbles: true }));
}, value);
const rememberVoice = page => page.evaluate(() => { window.__musicVoice = window.__music.current.voice; });
const sameVoice = page => page.evaluate(() => window.__musicVoice === window.__music.current.voice);
async function assertClearOf(page, selector) {
  const audio = await page.locator('.game-audio-floating summary:visible, #sound-mute:visible').first().boundingBox();
  assert.ok(audio, 'an audio control is available');
  for (const box of await page.locator(selector).evaluateAll(nodes => nodes.filter(node => node.getClientRects().length).map(node => {
    const { x, y, width, height } = node.getBoundingClientRect(); return { x, y, width, height };
  }))) assert.ok(audio.x + audio.width <= box.x || box.x + box.width <= audio.x || audio.y + audio.height <= box.y || box.y + box.height <= audio.y, `audio control overlaps ${selector}`);
}

async function deploy(page) {
  await page.locator('[data-launch="live"]').click();
  await page.waitForFunction(() => window.__mission?.hatch?.ready);
  await page.waitForFunction(() => !document.querySelector('.ship-cover[data-on]'));
  await playing(page, 'mission');
  const point = await groundPoint(page, 450, [620, 650, 590, 700, 550]);
  assert.ok(point, 'landing point available in the cockpit');
  await page.mouse.click(point.x, point.y);
  const launch = page.locator('[data-hatch-buzzer][aria-disabled=false]');
  await launch.waitFor();
  await rememberVoice(page);
  await launch.click();
  await page.waitForFunction(() => window.__mission?.hatch?.committed);
  assert.equal(await sameVoice(page), true, 'launch does not restart mission music');
}

async function signal(page) {
  return page.evaluate(async () => {
    const backend = window.__music.backend, context = backend.context;
    const analyser = context.createAnalyser(), silent = context.createGain();
    analyser.fftSize = 2048; silent.gain.value = 0;
    backend.output.connect(analyser); analyser.connect(silent); silent.connect(context.destination);
    const data = new Float32Array(analyser.fftSize);
    let peakRms = 0;
    for (let i = 0; i < 12; i++) {
      await new Promise(resolve => setTimeout(resolve, 100));
      analyser.getFloatTimeDomainData(data);
      peakRms = Math.max(peakRms, Math.sqrt(data.reduce((sum, n) => sum + n * n, 0) / data.length));
    }
    backend.output.disconnect(analyser); analyser.disconnect(); silent.disconnect();
    return peakRms;
  });
}

try {
  const autoplayBrowser = await launchBattleBrowser(['--autoplay-policy=no-user-gesture-required']);
  try {
    const hosted = await makePage({ viewport: { width: 390, height: 844 } }, false, autoplayBrowser, true);
    assert.equal(await hosted.page.evaluate(() => self.origin), 'null', 'RUN sandbox gives the document an opaque origin');
    await playing(hosted.page, 'ui');
    report.hostedSandboxRms = await signal(hosted.page);
    assert.ok(report.hostedSandboxRms > 0.0001, 'the hosted sandbox must output audible title music, not CORS-muted zeroes');
    report.hostedTracks = { ui: report.hostedSandboxRms };
    for (const track of ['mission']) {
      await hosted.page.evaluate(track => window.__music.setContext(track), track);
      await playing(hosted.page, track);
      report.hostedTracks[track] = await signal(hosted.page);
      assert.ok(report.hostedTracks[track] > 0.0001, `${track} music must reach the output in the hosted sandbox`);
    }
    assert.ok(mediaRequests.some(request => request.origin === 'null'), 'hosted music uses a CORS request from the opaque document origin');
    await hosted.context.close();
    const allowed = await makePage({ viewport: { width: 1280, height: 900 } }, false, autoplayBrowser);
    await playing(allowed.page, 'ui');
    report.autoplayRms = await signal(allowed.page);
    assert.ok(report.autoplayRms > 0.0001, 'title music starts audibly without any interaction when autoplay is permitted');
    await allowed.context.close();
  } finally { await autoplayBrowser.close(); }
  const { context, page } = await makePage({ viewport: { width: 1280, height: 900 } }, false, browser, false, true);
  await page.waitForFunction(() => window.__music.failure === 'blocked');
  assert.equal((await snapshot(page)).state, 'locked');
  await controls(page).locator('summary').click(); await playing(page, 'ui');
  report.titleRms = await signal(page);
  assert.ok(report.titleRms > 0.0001, 'the supplied menu track reaches the output on the title screen');
  await setVolume(controls(page).getByRole('slider', { name: 'Music volume' }), 37);
  await setVolume(controls(page).getByRole('slider', { name: 'Sound effects volume' }), 64);
  assert.equal(await page.evaluate(() => window.__audioPreferences.effectsVolume), 64, 'the sound effects slider sets the effects level');
  assert.equal(await page.evaluate(() => window.__audioPreferences.getVolume('music')), 37, 'the effects slider leaves music alone');
  assert.equal((await controls(page).locator('label').nth(1).textContent()).trim(), 'Sound effects 64%');
  await controls(page).getByRole('button', { name: 'Mute audio', exact: true }).click();
  const paused = await snapshot(page);
  await page.waitForTimeout(180);
  assert.equal((await snapshot(page)).position, paused.position);
  await controls(page).getByRole('button', { name: 'Unmute audio', exact: true }).click(); await playing(page, 'ui');
  await page.screenshot({ path: 'artifacts/music-title-desktop.png' });
  await controls(page).locator('summary').click();
  await rememberVoice(page);
  await enterShip(page);
  assert.equal(await sameVoice(page), true, 'title → C&C keeps the same menu source');
  await button(page, 'Armory').click(); await playing(page, 'ui');
  assert.equal(await sameVoice(page), true, 'C&C → Armory keeps the same menu source');
  report.menuRms = await signal(page);
  assert.ok(report.menuRms > 0.0001, 'the supplied menu track reaches the output');
  await rememberVoice(page);
  await button(page, 'Continue').click(); await page.locator('[data-map-kind=body]:not([data-off])').first().waitFor();
  assert.equal(await sameVoice(page), true, 'menu screen changes (Armory → map) keep the same source');
  const uiPosition = (await snapshot(page)).position;
  await page.keyboard.press('Escape'); await mainMenu(page); await playing(page, 'ui');
  await openSimulator(page);
  await playing(page, 'mission');
  report.missionRms = await signal(page);
  assert.ok(report.missionRms > 0.0001, 'the supplied mission track reaches the output');
  await rememberVoice(page);
  await button(page, 'Start simulation').click();
  await page.evaluate(() => window.__battle.setPaused(true));
  assert.equal(await sameVoice(page), true, 'simulation pause keeps mission music');
  const missionPosition = (await snapshot(page)).position;
  await button(page, 'Back to menu').click(); await playing(page, 'ui');
  await mainMenu(page);
  const [campaign] = fixture.campaigns;
  await openPlanet(page, campaign);
  assert.ok((await snapshot(page)).position >= uiPosition, `menu music resumes its previous position: ${JSON.stringify({ before: uiPosition, after: await snapshot(page) })}`);
  await deploy(page);
  assert.ok((await snapshot(page)).position >= missionPosition, 'mission music resumes during deployment');
  await button(page, 'Pause battle').click();
  await page.locator('[data-back]').click();
  const menu = page.getByRole('dialog', { name: 'Battle menu' });
  await menu.getByLabel('Audio settings', { exact: true }).click();
  await setVolume(menu.getByRole('slider', { name: 'Music volume' }), 43);
  assert.equal(await controls(page).locator('input[aria-label="Music volume"]').inputValue(), '43');
  await menu.getByRole('button', { name: 'Resume battle', exact: true }).click();
  assert.equal(await sameVoice(page), true, 'pause dialog and audio settings keep the source');

  const win = async () => {
    await page.evaluate(() => {
      const { sim } = window.__mission;
      for (let i = 0; i < sim.used; i++) if (sim.team[i] === 1 && sim.hp[i] > 0) sim.damage(sim.id[i], 100000);
      for (let i = 0; i < 120 && sim.result === 'running'; i++) sim.step();
    });
    await page.waitForFunction(() => window.__music.snapshot().ducked);
    await page.locator('[data-result-action], [data-results-promote]').first().waitFor();
    assert.equal(await page.locator('[data-hatch-buzzer]').isVisible(), false);
    assert.equal(await page.evaluate(() => window.__mission.hatch.scene.launch.visible), false, 'the painted LAUNCH key leaves with its hit region');
    await playing(page, 'ui');
  };
  await win();
  await assertClearOf(page, '[data-pause]');
  await page.screenshot({ path: 'artifacts/music-results-desktop.png' });
  const advance = async action => {
    const promote = page.locator('[data-results-promote]');
    if (await promote.isVisible()) await promote.click();
    await page.locator('[data-result-action="' + action + '"]:enabled').click();
  };
  await advance('next');
  await page.locator('[data-launch="live"]').waitFor();
  await playing(page, 'ui');
  assert.equal((await snapshot(page)).ducked, false, 'leaving results cancels the previous fanfare');
  await deploy(page);
  await win();
  await advance('return');
  await page.locator('.capture-receipt').waitFor();
  // Returning to the captured globe uses the same UI track as other planet views.
  await playing(page, 'ui');
  await page.keyboard.press('Escape');
  await page.locator('.capture-receipt').waitFor({ state: 'hidden' });
  await page.waitForFunction(() => !window.__music.snapshot().ducked, null, { timeout: 10000 });

  await page.evaluate(() => window.__music.setHidden(true));
  const hidden = await snapshot(page); await page.waitForTimeout(150);
  assert.equal((await snapshot(page)).position, hidden.position);
  await page.evaluate(() => window.__music.setHidden(false)); await playing(page, 'ui');
  await controls(page).locator('summary').click(); await controls(page).getByRole('button', { name: 'Mute audio', exact: true }).click();
  await page.reload(); await page.waitForFunction(() => !!window.__music);
  assert.equal((await snapshot(page)).muted, true);
  assert.equal((await snapshot(page)).volume, 43);
  await context.close();

  const phone = await makePage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await controls(phone.page).locator('summary').tap(); await playing(phone.page, 'ui');
  await setVolume(controls(phone.page).getByRole('slider', { name: 'Music volume' }), 25);
  await phone.page.screenshot({ path: 'artifacts/music-controls-mobile.png' });
  assert.equal(await phone.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await controls(phone.page).locator('summary').tap(); await enterShip(phone.page); await openSimulator(phone.page);
  await playing(phone.page, 'mission');
  await assertClearOf(phone.page, '.army-hud');
  await phone.page.screenshot({ path: 'artifacts/music-mission-mobile.png' });
  await phone.page.evaluate(() => {
    const { sim } = window.__battle;
    for (let i = 0; i < sim.used; i++) if (sim.team[i] === 1 && sim.hp[i] > 0) sim.damage(sim.id[i], 100000);
    sim.step(); window.__battle.setPaused(false);
  });
  await playing(phone.page, 'ui');
  await phone.page.evaluate(() => window.__battle.restart()); await playing(phone.page, 'mission');
  await phone.page.evaluate(() => window.__battle.audio.setMuted(true));
  await phone.page.reload();
  await enterShip(phone.page); await openSimulator(phone.page);
  assert.equal(await phone.page.locator('#sound-mute').getAttribute('aria-pressed'), 'true', 'a newly mounted battle reflects saved mute immediately');
  assert.equal((await snapshot(phone.page)).muted, true);
  await phone.context.close();

  const missing = await makePage({ viewport: { width: 390, height: 844 } }, true);
  await enterShip(missing.page); await button(missing.page, 'Armory').click();
  await missing.page.waitForFunction(() => window.__music.state === 'unavailable');
  await missing.page.waitForTimeout(450);
  assert.deepEqual((await snapshot(missing.page)).activeTracks, []);
  await mainMenu(missing.page); await button(missing.page, 'Armory').click();
  await missing.page.getByRole('heading', { name: 'Recruitment', exact: true }).waitFor();
  await missing.context.close();

  assert.ok(requests.length >= 3);
  assert.ok(requests.every(url => url.startsWith(prefix + 'audio/music/')), 'music uses the versioned hosting path');
  assert.deepEqual(errors, []);
  await writeFile('artifacts/music-report.json', JSON.stringify({ passed: true, report, requests, errors }, null, 2));
  console.log(JSON.stringify({ passed: true, report, errors }, null, 2));
} catch (error) {
  for (const context of browser.contexts()) for (const page of context.pages()) {
    console.log('Music failure state:', await snapshot(page).catch(() => null), errors);
    await page.screenshot({ path: 'artifacts/music-failure.png' }).catch(() => {});
  }
  throw error;
} finally { await browser.close(); }
