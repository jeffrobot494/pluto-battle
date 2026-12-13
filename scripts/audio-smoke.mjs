import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { launchBattleBrowser, serveBattleBuild } from './battle-browser.mjs';

const url = process.env.BATTLE_URL ?? 'http://localhost:5181/?sandbox=1';
const browser = await launchBattleBrowser();
const errors = [], report = {};
const ids = ['laser', 'plutonianHit', 'sectoidHit', 'plutonianDeath', 'sectoidDeath', 'firework', 'purchase', 'music'];
const levels = [17, 42, 63, 76, 91, 34, 46, 58];
const musicWorkerUrl = /\/music-worker(?:-[\w-]+)?\.(?:js|ts)(?:\?|$)/;
let releaseMusicWorkers;
const musicWorkerGate = new Promise(resolve => { releaseMusicWorkers = resolve; });
try {
  await mkdir('artifacts', { recursive: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await serveBattleBuild(context, url);
  await context.route(musicWorkerUrl, async route => {
    await musicWorkerGate;
    await route.fallback();
  });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url); await page.waitForFunction(() => window.__battle?.ready);
  await page.evaluate(() => window.__battle.setPaused(true));
  assert.equal(await page.locator('#sound-panel').getAttribute('open'), null);
  assert.equal(await page.locator('#sound-panel input[type=range]').count(), 8);
  assert.equal(await page.evaluate(() => window.__battle.audio.state), 'locked');
  await page.click('#sound-panel summary');
  await page.waitForFunction(() => window.__battle.audio.state === 'running');
  // A playback request can wait for synthesis while the game renders, and stop cancels it.
  const pendingMusic = await page.evaluateHandle(async () => {
    const audio = window.__battle.audio;
    const pending = audio.playMusic('victory');
    await new Promise(resolve => requestAnimationFrame(resolve));
    const started = audio.snapshot().played.music;
    audio.stop();
    return { pending, started };
  });
  assert.equal(await pendingMusic.evaluate(({ started }) => started), 0);
  releaseMusicWorkers();
  await pendingMusic.evaluate(async ({ pending }) => { await pending; });
  await pendingMusic.dispose();
  assert.equal(await page.evaluate(() => window.__battle.audio.snapshot().played.music), 0);
  // Keyboard slider input must not fire the game's Space/Pause shortcut.
  await page.locator('#volume-laser').focus(); await page.keyboard.press('Home');
  assert.equal(await page.locator('#level-laser').textContent(), '0%');
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('#level-laser').textContent(), '1%');
  assert.equal(await page.evaluate(() => window.__battle.paused), true);
  for (const [i, id] of ids.entries()) {
    await page.locator(`#volume-${id}`).evaluate((slider, value) => { slider.value = value; slider.dispatchEvent(new Event('input', { bubbles: true })); }, String(levels[i]));
    assert.equal(await page.locator(`#level-${id}`).textContent(), `${levels[i]}%`);
    await page.click(`#preview-${id}`);
  }
  assert.deepEqual(await page.evaluate(() => window.__battle.audio.snapshot().volumes), Object.fromEntries(ids.map((id, i) => [id, levels[i]])));
  // Probe the battle's two mixes (effects and end-of-battle themes), leaving the normal output connected.
  report.signal = await page.evaluate(async ids => {
    const audio = window.__battle.audio, context = audio.context;
    const analyser = context.createAnalyser(), silent = context.createGain();
    analyser.fftSize = 2048; silent.gain.value = 0;
    audio.output.connect(analyser); audio.themeOutput.connect(analyser); analyser.connect(silent); silent.connect(context.destination);
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const rms = () => { const data = new Float32Array(analyser.fftSize); analyser.getFloatTimeDomainData(data); return Math.sqrt(data.reduce((sum, n) => sum + n * n, 0) / data.length); };
    const result = {};
    for (const id of ids) {
      audio.stop(); const level = audio.getVolume(id); audio.setVolume(id, 100);
      if (id === 'music') await audio.playMusic('victory'); else await audio.preview(id);
      await wait(65); const audible = rms();
      audio.stop(); audio.setVolume(id, 0); const before = audio.snapshot().played[id];
      if (id === 'music') await audio.playMusic('victory'); else await audio.preview(id);
      await wait(120);
      result[id] = { audible, muted: rms(), mutedSources: audio.snapshot().played[id] - before };
      audio.setVolume(id, level);
    }
    audio.output.disconnect(analyser); audio.themeOutput.disconnect(analyser); analyser.disconnect(); silent.disconnect();
    return result;
  }, ids);
  for (const [id, signal] of Object.entries(report.signal)) {
    assert.ok(signal.audible > 0.0001, `${id}: ${JSON.stringify(signal)}`);
    assert.ok(signal.muted < 0.000001, `${id}: mute output`);
    assert.equal(signal.mutedSources, 0);
  }
  // The shared effects bus (audio-bus.ts) applies the Sound effects slider to every effect after its own channel.
  report.effectsBus = await page.evaluate(async () => {
    const bus = window.__audioBus(), audio = window.__battle.audio, preferences = window.__audioPreferences;
    const analyser = bus.context.createAnalyser(), silent = bus.context.createGain();
    analyser.fftSize = 2048; silent.gain.value = 0;
    bus.effects.connect(analyser); analyser.connect(silent); silent.connect(bus.context.destination);
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const rms = () => { const data = new Float32Array(analyser.fftSize); analyser.getFloatTimeDomainData(data); return Math.sqrt(data.reduce((sum, n) => sum + n * n, 0) / data.length); };
    const effects = preferences.effectsVolume, level = audio.getVolume('sectoidDeath');
    audio.setVolume('sectoidDeath', 100);
    const measure = async volume => {
      preferences.setEffectsVolume(volume); audio.stop(); await wait(60);
      await audio.preview('sectoidDeath'); await wait(90); return rms();
    };
    const full = await measure(100), quiet = await measure(10);
    audio.stop(); preferences.setEffectsVolume(effects); audio.setVolume('sectoidDeath', level);
    bus.effects.disconnect(analyser); analyser.disconnect(); silent.disconnect();
    return { full, quiet };
  });
  assert.ok(report.effectsBus.full > 0.0001 && report.effectsBus.quiet < report.effectsBus.full * 0.3, `effects slider: ${JSON.stringify(report.effectsBus)}`);
  await page.screenshot({ path: 'artifacts/sound-panel-desktop.png' });
  await page.evaluate(() => window.__battle.restart());
  assert.equal(await page.evaluate(() => window.__battle.audio.snapshot().activeVoices), 0);
  await page.waitForFunction(() => window.__battle.audio.snapshot().played.laser > 2 && window.__battle.sim.totalShots > 10, null, { timeout: 30000 });
  report.combat = await page.evaluate(() => {
    const g = window.__battle; g.setPaused(true); const before = g.audio.snapshot().played;
    for (const slot of [0, g.sim.used / 2]) g.sim.damage(g.sim.id[slot], 1);
    g.audio.update(g.sim); const hits = g.audio.snapshot().played;
    g.audio.stop();
    for (const slot of [0, g.sim.used / 2]) g.sim.damage(g.sim.id[slot], 10000);
    g.audio.update(g.sim); const deaths = g.audio.snapshot().played;
    g.audio.stop(); return { before, hits, deaths, stopped: g.audio.snapshot().activeVoices };
  });
  assert.ok(report.combat.hits.plutonianHit > report.combat.before.plutonianHit);
  assert.ok(report.combat.hits.sectoidHit > report.combat.before.sectoidHit);
  assert.ok(report.combat.deaths.plutonianDeath > report.combat.hits.plutonianDeath);
  assert.ok(report.combat.deaths.sectoidDeath > report.combat.hits.sectoidDeath);
  assert.equal(report.combat.stopped, 0);
  await page.reload(); await page.waitForFunction(() => window.__battle?.ready);
  await page.evaluate(() => window.__battle.setPaused(true));
  for (const [i, id] of ids.entries()) assert.equal(await page.locator(`#volume-${id}`).inputValue(), String(levels[i]));
  await page.click('#sound-panel summary'); await page.click('#diagnostics-toggle');
  assert.equal(await page.locator('#sound-panel').getAttribute('open'), null);
  // <details> fires its toggle event in a later task, so give the panel switch a moment to land.
  await page.click('#sound-panel summary'); await page.locator('#diagnostics').waitFor({ state: 'hidden', timeout: 2000 });
  await page.locator('#sound-panel summary').focus(); await page.keyboard.press('Space');
  assert.equal(await page.locator('#sound-panel').getAttribute('open'), null);
  assert.equal(await page.evaluate(() => window.__battle.paused), true);
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await serveBattleBuild(mobile, url);
  let blockedMusicWorkers = 0;
  await mobile.route(musicWorkerUrl, route => {
    blockedMusicWorkers++;
    return route.abort();
  });
  const phone = await mobile.newPage(); phone.on('pageerror', error => errors.push(error.message));
  await phone.goto(url); await phone.waitForFunction(() => window.__battle?.ready);
  await phone.evaluate(() => window.__battle.setPaused(true));
  assert.equal(await phone.locator('#sound-panel').isVisible(), false);
  const mute = phone.locator('#sound-mute');
  await mute.tap();
  assert.equal(await mute.getAttribute('aria-pressed'), 'true');
  assert.equal(await phone.evaluate(async () => {
    const audio = window.__battle.audio;
    await audio.preview('sectoidDeath');
    return audio.snapshot().played.sectoidDeath;
  }), 0);
  await mute.tap();
  assert.equal(await mute.getAttribute('aria-pressed'), 'false');
  await phone.waitForFunction(() => window.__battle.audio.state === 'running');
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await phone.evaluate(async () => {
    const audio = window.__battle.audio;
    await audio.preview('sectoidDeath');
    return audio.snapshot().played.sectoidDeath;
  }), 1);
  // Both level-end themes must produce audio even when the worker script fails to load.
  report.mobileMusic = await phone.evaluate(async () => {
    const { audio } = window.__battle;
    const music = audio.channels.get('music');
    const analyser = audio.context.createAnalyser();
    const samples = new Float32Array(analyser.fftSize);
    music.connect(analyser);
    const tracks = {};
    for (const track of ['victory', 'defeat']) {
      await audio.playMusic(track);
      await new Promise(resolve => setTimeout(resolve, 180));
      analyser.getFloatTimeDomainData(samples);
      tracks[track] = { duration: audio.music?.buffer.duration, audible: samples.some(sample => Math.abs(sample) > 0.0001) };
    }
    audio.stop();
    music.disconnect(analyser);
    return tracks;
  });
  assert.equal(blockedMusicWorkers, 2);
  assert.deepEqual(report.mobileMusic, {
    victory: { duration: 4.6, audible: true },
    defeat: { duration: 6.4, audible: true },
  });
  await phone.screenshot({ path: 'artifacts/sound-toggle-mobile.png' });
  await phone.setViewportSize({ width: 320, height: 568 });
  await mute.tap();
  assert.equal(await phone.evaluate(() => window.__battle.audio.snapshot().activeVoices), 0);
  const bounds = await mute.boundingBox();
  assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= 320 && bounds.y + bounds.height <= 568);
  assert.deepEqual(errors, []);
  await writeFile('artifacts/audio-report.json', JSON.stringify({ passed: true, report, errors }, null, 2));
  console.log(JSON.stringify({ passed: true, report, errors }, null, 2));
} finally { releaseMusicWorkers(); await browser.close(); }
