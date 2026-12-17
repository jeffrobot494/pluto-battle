// Local browser fixture only. Real touch input through Launch, seeded enemy casualties to exercise both save paths.
import assert from 'node:assert/strict';
import { launchBattleBrowser, serveBattleBuild } from './battle-browser.mjs';
import { groundPoint } from './cockpit-browser.mjs';

export async function playLoop(page, url, sites = 2, { onCockpitReady, onFirstResults, returnAfterFirst = false } = {}) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const events = () => page.evaluate(() => window.__journeyEvents ?? []);
  const shot = name => page.screenshot({ path: 'artifacts/pluto-loop/run-' + sites + '/' + name + '.png' });
  const button = selector => page.locator(selector).first();
  const starter = '3771915158-661579380-3118479143-1294242304';
  try {
    await page.goto(url);
    await page.getByRole('button', {name:'Start', exact:true}).tap();
    await button('.bridge-label[data-map-kind=body]').waitFor();
    await shot('bridge');
    await button('[data-map-id="' + starter + '"]').tap({force:true});
    await button('[data-travel]').tap();
    await button('[data-map-kind="site"]:not([data-off])').waitFor();
    const markers = page.locator('[data-map-kind="site"]');
    assert.equal(await markers.count(), sites);
    const ids = await markers.evaluateAll(elements => elements.map(element => element.dataset.mapId));
    await shot('globe');
    // Start at the middle site in the three-site fixture. Next Mission must wrap after winning the last site.
    if (sites === 3) await markers.nth(1).press('Enter');
    else await button('[data-map-kind="site"]:not([data-off])').tap({ force: true });
    await button('[data-launch="live"]').waitFor();
    // Arrival opens the first ready site by itself, so the mission shown is the latest selection.
    const firstMission = (await events()).filter(event => event.name === 'site_selected').at(-1)?.payload.mission_id;
    assert.ok(ids.includes(firstMission), 'Selecting a site records an authored mission ID.');
    const firstIndex = ids.indexOf(firstMission);
    const expectedMissions = [...ids.slice(firstIndex), ...ids.slice(0, firstIndex)];
    let viaNext = false;
    for (let i = 1; i <= sites; i++) {
      // Next Mission skips the briefing and goes straight into the cockpit.
      if (viaNext) assert.equal(await page.locator('[data-launch="live"]').count(), 0, 'Next Mission skips mission select');
      else {
        const deploy = button('[data-launch="live"]');
        await deploy.waitFor();
        assert.equal(await page.locator('[data-launch="simulate"]').count(), 0);
        await shot('briefing-' + i);
        await deploy.tap();
      }
      await page.waitForFunction(() => window.__mission?.hatch?.ready && !document.querySelector('.ship-cover[data-on]'));
      assert.equal(await page.locator('.hatch-arm').count(), 1);
      assert.equal((await events()).filter(e => e.name === 'mission_started').length, i - 1);
      const ready = (await events()).filter(event => event.name === 'cockpit_ready').at(-1);
      assert.equal(ready.payload.mission_id, expectedMissions[i - 1]);
      if (i === 1) await onCockpitReady?.(page, ready.payload);
      const point = await groundPoint(page);
      assert.ok(point);
      await page.touchscreen.tap(point.x, point.y);
      await button('[data-hatch-target]').waitFor();
      await page.waitForTimeout(550);
      await shot('cockpit-' + i);
      await button('[data-hatch-buzzer]').tap();
      await page.waitForFunction(() => window.__mission.hatch.committed && window.__mission.sim.alive[0] > 0);
      await page.evaluate(() => {
        const { sim } = window.__mission;
        for (let j=0; j<sim.used; j++) if (sim.team[j] === 1 && sim.hp[j]>0) sim.damage(sim.id[j], 1e9);
        sim.step();
      });
      const next = button('[data-result-action="next"]');
      const back = button('[data-result-action="return"]');
      const primary = i === sites ? back : next;
      // While awards wait only Promote shows; navigation appears once they are saved.
      await page.locator('[data-results-promote], [data-result-action]').first().waitFor();
      const awards = button('[data-results-promote]');
      if (await awards.count()) { await awards.tap(); await awards.waitFor({ state: 'detached' }); }
      await primary.waitFor();
      await page.waitForFunction(() => document.querySelector('.mission-result .results-nav .primary:not(:disabled)'));
      await shot('results-' + i);
      assert.equal(await next.count(), i === sites ? 0 : 1);
      assert.ok(await primary.evaluate(node => node.classList.contains('primary')));
      assert.equal(await page.locator('[data-hatch-buzzer]:visible, .hatch-arm:visible').count(), 0, 'Results hide cockpit launch controls.');
      assert.equal((await events()).filter(e => e.name === 'capture_viewed').length, 0);
      if (i === 1) await onFirstResults?.(page);
      if (returnAfterFirst && i === 1) {
        await back.tap();
        if (await button('[data-prompt="promote"]').isVisible()) await button('[data-prompt="promote"]').tap();
        const won = markers.and(page.locator('[data-status="won"]'));
        await won.waitFor();
        assert.equal(await won.getAttribute('data-map-id'), firstMission);
        assert.match(await page.locator('.ship-bar h1').innerText(), /1 of 2 sites won/);
        await markers.and(page.locator('[data-status="ready"]')).press('Enter');
        viaNext = false;
      } else {
        viaNext = primary === next;
        await primary.tap();
        if (await button('[data-prompt="promote"]').isVisible()) await button('[data-prompt="promote"]').tap();
      }
    }
    await button('.bridge-receipt [data-return]').waitFor();
    await page.waitForFunction(() => !document.querySelector('.ship-cover[data-on]'));
    await page.waitForTimeout(800);
    await shot('receipt');
    const receipt = page.locator('.bridge-receipt');
    assert.match(await receipt.locator('[data-receipt="grant"]').innerText(), /\+30/i);
    assert.match(await receipt.locator('[data-receipt="unlocked"]').innerText(), /sniper/i);
    assert.equal(await receipt.locator('[data-receipt="unlocked"] .campaign-reward strong svg').count(), 1);
    for (const field of ['rates', 'empire']) {
      assert.match(await receipt.locator('[data-receipt="' + field + '"]').innerText(), /\+\d[\d,]*\/hour[\s\S]*\+\d+ Plutonians?\/hour/i);
    }
    await button('.bridge-receipt [data-return]').tap();
    // View the map zooms out from the captured globe to the system map, with the captured planet marked.
    await button('[data-map-kind="body"][data-map-id="' + starter + '"][data-status="captured"]').waitFor();
    assert.equal(await page.locator('[data-map-kind="site"]').count(), 0, 'View the map leaves the globe');
    assert.equal(await page.locator('.bridge-receipt [data-return]').count(), 0);
    await page.waitForTimeout(800);
    await shot('system-map');
    await page.evaluate(() => { window.__incomeOffsetMs = 3600000; document.dispatchEvent(new Event('visibilitychange')); });
    const notice = button('[data-dismiss-income]');
    await notice.waitFor();
    assert.match(await notice.innerText(), /\+\d[\d,]*.*\+\d+ recruits?/i);
    await notice.click();
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.waitForTimeout(300);
    assert.equal(await notice.count(), 0);
    const log = await events();
    const ordered = ['game_loaded','start_screen_viewed','start_clicked','map_ready','destination_confirmed','globe_arrived','site_selected','deploy_tapped','cockpit_ready','target_set','mission_started','results_viewed','capture_viewed'];
    assert.deepEqual([...new Set(log.map(e=>e.name).filter(name=>ordered.includes(name)))], ordered);
    const captures = log.filter(event => event.name === 'capture_viewed');
    assert.equal(captures.length, 1);
    const starts = log.filter(event => event.name === 'mission_started');
    const finishes = log.filter(event => event.name === 'mission_finished');
    assert.deepEqual(starts.map(event => event.payload.mission_id), expectedMissions);
    assert.equal(new Set(starts.map(event => event.payload.attempt_id)).size, sites);
    assert.equal(finishes.length, sites);
    const attribution = ({ mode, attempt_id, mission_id, campaign_id }) => ({ mode, attempt_id, mission_id, campaign_id });
    for (const [index, { payload }] of starts.entries()) {
      assert.equal(payload.returning, false);
      assert.equal(payload.mode, 'live');
      assert.equal(payload.campaign_id, starter);
      assert.ok(payload.attempt_id);
      assert.deepEqual(attribution(finishes[index].payload), attribution(payload));
      assert.equal(finishes[index].payload.outcome, 'plutonians');
    }
    assert.deepEqual(attribution(captures[0].payload), attribution(starts.at(-1).payload));
    assert.ok(!log.some(e=>['mode_selected','deploy_clicked','soldiers_placed'].includes(e.name)));
    assert.deepEqual(errors, []);
    console.log('Passed bridge to capture with', sites, 'sites');
  } catch (err) {
    console.log(errors, await page.locator('body').innerText(), (await events()).map(e=>e.name));
    await shot('failure');
    throw err;
  }
}

if (import.meta.url === (await import('node:url')).pathToFileURL(process.argv[1]).href) {
  process.env.BATTLE_STATIC = '1';
  const browser = await launchBattleBrowser();
  try {
    const ctx = await browser.newContext({ viewport:{width:390,height:844}, isMobile:true, hasTouch:true, reducedMotion:'reduce' });
    const url = 'http://localhost:5181/?frontend=ship&catalog=epsilon-two-site';
    await serveBattleBuild(ctx,url);
    await playLoop(await ctx.newPage(),url);
  } finally { await browser.close(); }
}
