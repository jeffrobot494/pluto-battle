import * as THREE from 'three';
import type { BattleHonor } from './battle-honors.ts';
import type { GameSettings } from './game-settings.ts';
import { rankCap } from './game-settings.ts';
import { rankGrants, specialtyOf, statBonus, type SoldierStats } from './progression.ts';
import { CONFIG, NO_WEAPON, WEAPON_ID, WEAPONS } from './config.ts';
import { makeRankBody, makeSoldierBody, soldierBodyMaterial, soldierRankMaterial, SOLDIER_BODY_COLORS,
  soldierVisorGeometry, soldierVisorMaterial, soldierExpressionAttribute, SOLDIER_VISOR_COLORS,
  soldierGunGeometry, soldierGunMaterial, soldierGunColor, usesSniperModel,
  sniperBodyGeometry, sniperBodyMaterial, sniperLensGeometry, sniperLensMaterial,
  sniperLaserGeometry, sniperLaserMaterial, sniperLaserPose } from './soldier-model.ts';
import { SoldierPose, setGunScale } from './soldier-pose.ts';
import { audioBus, effectsAudible, resumeAudio } from './audio-bus.ts';

/** Called in the tap, so the browser lets the shared audio engine start before a promotion's fanfare. */
export const unlockPromotionSound = () => { if (effectsAudible() && audioBus()) void resumeAudio().catch(() => {}); };
/** A short local fanfare on the shared effects bus (mute and the Sound effects slider); no asset download. */
export function promotionFanfare() {
  if (!effectsAudible()) return;
  try {
    const bus = audioBus(); if (!bus) return;
    void resumeAudio().catch(() => {});
    const context = bus.context;
    [523.25, 659.25, 783.99, 1046.5].forEach((frequency, i) => {
      const voice = context.createOscillator(), gain = context.createGain(), start = context.currentTime + i * .1;
      voice.type = 'triangle'; voice.frequency.value = frequency;
      gain.gain.setValueAtTime(0, start); gain.gain.linearRampToValueAtTime(.045, start + .015);
      gain.gain.exponentialRampToValueAtTime(.001, start + .3);
      voice.connect(gain); gain.connect(bus.effects); voice.start(start); voice.stop(start + .32);
    });
  } catch { /* Promotion remains usable without audio support. */ }
}

/**
 * A single shared 3D stage, regardless of the number of tied honorees. `sound: false` leaves the fanfare to the caller
 * (live results play one per confirmed save, so a batch of fourteen celebrates once). The card's Promote button
 * promotes the shown soldier; it appears only while that soldier can still gain a rank.
 */
export function mountBattleHonors(settings: GameSettings, promote: (id: number) => void, options: { sound?: boolean } = {}) {
  const element = document.createElement('section'); element.className = 'battle-honors';
  element.innerHTML = `<h2>Battle Honors</h2><article class="honor-card">
    <nav class="honor-navigation" aria-label="Recognized soldiers"><button data-prev aria-label="Previous soldier">‹</button><span data-count></span><button data-next aria-label="Next soldier">›</button></nav>
    <div class="honor-showcase"><div class="honor-stage" role="img"><div class="honor-fireworks" aria-hidden="true"></div></div>
    <dl class="honor-kills"><div><dt>Mission kills</dt><dd data-mission></dd></div><div><dt>Lifetime kills</dt><dd data-lifetime></dd></div></dl></div>
    <h3 data-name></h3><p data-rank></p>
    <dl class="honor-stats">${(['health', 'aim', 'speed'] as const).map(key => `<div><dt>${key}</dt><dd data-bonus="${key}"></dd></div>`).join('')}</dl>
    <button type="button" class="honor-promote" data-honor-promote hidden><span aria-hidden="true">★</span> Promote</button>
    <p class="honor-status" role="status" aria-live="polite"></p>
    </article>`;
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => element.querySelector<T>(selector)!;
  const stage = find('.honor-stage'), card = find('.honor-card');
  // Small, bounded DOM bursts: no textures, downloads or additional WebGL passes.
  const fireworks = find('.honor-fireworks');
  for (let burst = 0; burst < 3; burst++) {
    const shell = document.createElement('span'); shell.className = 'honor-firework';
    shell.style.setProperty('--delay', `${280 + burst * 180}ms`);
    for (let i = 0; i < 12; i++) {
      const spark = document.createElement('i'), angle = i * Math.PI / 6 + burst * .3;
      const radius = 28 + (i % 3) * 7;
      spark.style.setProperty('--x', `${Math.cos(angle) * radius}px`);
      spark.style.setProperty('--y', `${Math.sin(angle) * radius}px`);
      spark.style.setProperty('--angle', `${angle}rad`);
      shell.append(spark);
    }
    fireworks.append(shell);
  }
  let honors: BattleHonor[] = [], selected = 0, busy = false, shownId = -1, shownLevel = 0, shownStats: SoldierStats | undefined;
  let frame = 0, animationStart = 0, animationFrom: SoldierStats | undefined, disposed = false;
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); stage.prepend(renderer.domElement);
  renderer.domElement.setAttribute('aria-hidden', 'true');
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(36, 1, .1, 20);
  camera.position.set(1, .65, 2.2); camera.lookAt(0, 0, 0);
  scene.add(new THREE.HemisphereLight(0xedffd0, 0x302036, 2.4));
  const light = new THREE.DirectionalLight(0xffffff, 3); light.position.set(-2, 3, 4); scene.add(light);
  const group = new THREE.Group(); scene.add(group);
  const bodyMaterial = soldierBodyMaterial(); bodyMaterial.color.copy(SOLDIER_BODY_COLORS[0]);
  const body = new THREE.Mesh(makeSoldierBody(CONFIG.soldier.radius), bodyMaterial); group.add(body);
  const rank = makeRankBody(CONFIG.soldier.radius), ranked = new THREE.Mesh(rank.geometry, soldierRankMaterial()); group.add(ranked);
  const visorGeometry = soldierVisorGeometry(); visorGeometry.setAttribute('aExpression', soldierExpressionAttribute(1));
  const visor = new THREE.InstancedMesh(visorGeometry, soldierVisorMaterial(), 1);
  visor.setColorAt(0, SOLDIER_VISOR_COLORS[0]); group.add(visor);
  const gunMaterial = soldierGunMaterial(); gunMaterial.color.copy(soldierGunColor(WEAPON_ID.rifle));
  const gun = new THREE.Mesh(soldierGunGeometry(), gunMaterial); group.add(gun);
  const sniper = new THREE.Group(); group.add(sniper);
  sniper.add(new THREE.Mesh(sniperBodyGeometry(), sniperBodyMaterial()), new THREE.Mesh(sniperLensGeometry(), sniperLensMaterial()));
  const laser = new THREE.Mesh(sniperLaserGeometry(), sniperLaserMaterial()); group.add(laser);
  const pose = new SoldierPose(), target = new THREE.Object3D(); pose.set(0, 0, 0, 0);
  pose.visor(target, CONFIG.soldier.radius); target.updateMatrix(); visor.setMatrixAt(0, target.matrix);
  pose.gun(gun, CONFIG.soldier.radius, 0); setGunScale(gun.scale, WEAPON_ID.rifle, 1);
  const size = () => { const width = stage.clientWidth || 160, height = stage.clientHeight || 150; renderer.setSize(width, height); camera.aspect = width / height; camera.updateProjectionMatrix(); draw(); };
  const draw = () => renderer.render(scene, camera);
  let drag: { id: number; x: number; angle: number } | undefined, angle = Math.atan2(1, 2.2);
  stage.onpointerdown = event => {
    if (drag || (event.pointerType === 'mouse' && event.button !== 0)) return;
    drag = { id: event.pointerId, x: event.clientX, angle }; stage.setPointerCapture(event.pointerId);
  };
  stage.onpointermove = event => {
    if (!drag || drag.id !== event.pointerId) return;
    angle = drag.angle - (event.clientX - drag.x) * .015;
    camera.position.set(Math.sin(angle) * Math.hypot(1, 2.2), .65, Math.cos(angle) * Math.hypot(1, 2.2));
    camera.lookAt(0, 0, 0); draw();
  };
  stage.onpointerup = stage.onpointercancel = event => {
    if (drag?.id === event.pointerId) { drag = undefined; if (stage.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId); }
  };
  stage.onlostpointercapture = () => { drag = undefined; };
  const observer = new ResizeObserver(size); observer.observe(stage);
  const stats = (values: SoldierStats) => { for (const key of ['health', 'aim', 'speed'] as const) find(`[data-bonus="${key}"]`).textContent = statBonus(values[key]); };
  function model(level: number, from = level, progress = 1) {
    // Snap on the real armor at takeoff; scaling it in made it pass through the capsule.
    const visibleLevel = progress < 1 ? from : level;
    body.visible = visibleLevel === 1; ranked.visible = visibleLevel > 1;
    ranked.geometry.setDrawRange(0, rank.indexCountByLevel[Math.min(10, visibleLevel)] ?? 0);
    draw();
  }
  function resetPose() { group.position.set(0, 0, 0); group.scale.set(1, 1, 1); group.rotation.set(0, 0, 0); }
  function animate(now: number) {
    if (disposed || !animationFrom || !shownStats) return;
    const elapsed = now - animationStart;
    const t = reduced() ? 1 : (elapsed % 1250) / 1250;
    const ease = reduced() ? 1 : 1 - (1 - Math.min(1, elapsed / 1000)) ** 3;
    resetPose();
    if (t < 1) {
      // Repeat anticipation, a ballistic hop and a soft landing, keeping feet planted while squashing.
      const crouch = t < .14 ? Math.sin(t / .14 * Math.PI) : 0;
      const flight = Math.max(0, Math.min(1, (t - .14) / .4));
      const hop = 4 * flight * (1 - flight);
      const landing = t >= .54 && t < .74 ? Math.sin((t - .54) / .2 * Math.PI) : 0;
      const squash = crouch * .12 + landing * .09;
      group.scale.set(1 + squash * .5, 1 - squash, 1 + squash * .5);
      group.position.y = hop * .18 - squash * CONFIG.soldier.height / 2;
      group.rotation.z = Math.sin(flight * Math.PI * 2) * .07;
    }
    stats({ health: animationFrom.health + (shownStats.health - animationFrom.health) * ease,
      aim: animationFrom.aim + (shownStats.aim - animationFrom.aim) * ease, speed: animationFrom.speed + (shownStats.speed - animationFrom.speed) * ease });
    model(shownLevel, shownLevel - 1, reduced() || elapsed >= 175 ? 1 : 0);
    if (!reduced()) frame = requestAnimationFrame(animate); else { animationFrom = undefined; card.classList.remove('celebrating'); }
  }
  const unlockSound = unlockPromotionSound;
  const celebrateSound = () => { if (options.sound !== false) promotionFanfare(); };
  function render() {
    const honor = honors[selected]; element.hidden = !honor; if (!honor) return;
    const { soldier } = honor, changed = shownId !== soldier.id, promoted = !changed && soldier.level > shownLevel && honor.promoted;
    const nextStats = rankGrants(settings, soldier.level, specialtyOf(soldier)).stats;
    if (changed) { cancelAnimationFrame(frame); animationFrom = undefined; resetPose(); card.classList.remove('celebrating'); }
    const startCelebration = promoted || (changed && honor.promoted);
    if (startCelebration) {
      animationFrom = promoted ? shownStats : nextStats;
      animationStart = performance.now() - (promoted ? 0 : 1250);
      if (!reduced()) card.classList.add('celebrating');
      if (promoted) celebrateSound();
    }
    shownId = soldier.id; shownLevel = soldier.level; shownStats = nextStats;
    find('[data-name]').textContent = soldier.name;
    // Match the squad hangar's display priority, with the developer heavy rifle above the basic rifle.
    const weapon = [WEAPON_ID.sniper, WEAPON_ID.shotgun, WEAPON_ID.rocket, WEAPON_ID.heavy, WEAPON_ID.rifle]
      .find(id => soldier.inventory & (1 << id)) ?? NO_WEAPON;
    gun.visible = weapon !== NO_WEAPON && !usesSniperModel(weapon);
    sniper.visible = laser.visible = usesSniperModel(weapon);
    gunMaterial.color.copy(soldierGunColor(weapon));
    setGunScale(gun.scale, weapon, 1); gun.updateMatrix();
    sniper.position.copy(gun.position); sniper.quaternion.copy(gun.quaternion); sniper.scale.copy(gun.scale);
    if (laser.visible) sniperLaserPose(gun, laser);
    stage.setAttribute('aria-label', `${soldier.name}, Rank ${soldier.level}, Plutonian soldier, ${weapon === NO_WEAPON ? 'unarmed' : WEAPONS[weapon].name}`);
    find('[data-rank]').textContent = `Rank ${soldier.level}`;
    find('[data-count]').textContent = `${selected + 1} / ${honors.length}`;
    find('[data-mission]').textContent = String(honor.kills); find('[data-lifetime]').textContent = String(soldier.lifetimeKills ?? 0);
    card.classList.toggle('promoted', honor.promoted);
    find('.honor-status').textContent = honor.promoted ? `${soldier.name} promoted to Rank ${soldier.level}` : '';
    find<HTMLButtonElement>('[data-prev]').disabled = busy || selected === 0;
    find<HTMLButtonElement>('[data-next]').disabled = busy || selected === honors.length - 1;
    find('nav').hidden = honors.length === 1;
    const promoteButton = find<HTMLButtonElement>('[data-honor-promote]');
    promoteButton.hidden = !eligible(honor); promoteButton.disabled = busy;
    promoteButton.setAttribute('aria-label', `Promote ${soldier.name}`);
    if (startCelebration) frame = requestAnimationFrame(animate);
    else if (!animationFrom) { stats(nextStats); model(soldier.level); }
  }
  find('[data-prev]').onclick = () => { if (selected > 0) { selected--; render(); } };
  find('[data-next]').onclick = () => { if (selected < honors.length - 1) { selected++; render(); } };
  find<HTMLButtonElement>('[data-honor-promote]').onclick = () => {
    const honor = honors[selected];
    if (!busy && honor && eligible(honor)) { unlockSound(); promote(honor.soldier.id); }
  };
  function eligible(honor: BattleHonor) { return !honor.promoted && honor.soldier.level < rankCap(settings); }
  return { element, hasPending: () => honors.some(eligible),
  /** Shows the first soldier still waiting for a rank (Review one by one), if any. */
  showOutstanding() { const index = honors.findIndex(eligible); if (index >= 0 && index !== selected) { selected = index; render(); } },
  promoteNext() {
    if (busy) return;
    const index = eligible(honors[selected]) ? selected : honors.findIndex(eligible);
    if (index < 0) return;
    selected = index; render(); unlockSound(); promote(honors[selected].soldier.id);
  }, update(next: BattleHonor[], pending: boolean) { honors = next; busy = pending; render(); }, dispose() {
    disposed = true; cancelAnimationFrame(frame); observer.disconnect();
    group.traverse(object => { if (object instanceof THREE.Mesh) { object.geometry.dispose(); const materials = Array.isArray(object.material) ? object.material : [object.material]; materials.forEach(m => m.dispose()); } });
    renderer.dispose();
  } };
}
