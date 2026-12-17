import { generator } from './generator.ts';
import { dailyLoadout } from '../src/mission.ts';
import { CAMPAIGN_PRICES, ENEMY_REWARD, MAX_CREDIT_REWARD, MAX_CREDITS_PER_HOUR, MAX_RECRUITS_PER_HOUR, MAX_DIFFICULTY, MAX_LEVEL_DESCRIPTION, MAX_PREVIEW_DESCRIPTION, makeCampaign, makeGroup, makeId, makeLevel, missionIssue, parseLibrary, SPAWN_MODES,
  DEFAULT_SPAWN_MARGIN, type ArmySetup, type SpawnMode, type Campaign, type EnemyGroup, type Level, type Library } from '../src/content.ts';
import { NEW_PLAYER_CREDITS, newDeployPlan } from '../src/campaign.ts';
import { campaignRates } from '../src/income.ts';
import { ARMY_ITEMS } from '../src/equipment.ts';
import { terrainMap } from './map.ts';
import { COVER_KINDS, MAX_HILLS_MAGNITUDE, type CoverKind, type CoverStyle, type CoverPlacement, type CoverSettings } from '../src/cover.ts';
import { ROLLING_HILLS_MAGNITUDE } from '../src/terrain-archetypes.ts';
import { battlefieldAssetWarnings, defaultVehicleSpawn, levelTerrain } from '../src/mission.ts';
import { VEHICLE_KEYS, type VehicleKey } from '../src/vehicle-types.ts';
import { biomeById } from '../src/biomes.ts';
import { defaultFormation } from '../src/group-formation.ts';
import { WEIGHTS, modelLabel } from '../src/ai-catalog.ts';
import { loadGameSettings, loadLibrary, loadTuningDefaults, saveGameSettings, saveLibrary, uploadCampaignPreview } from './storage.ts';
import { parseTuningDefaults } from '../src/tuning.ts';
import { button, campaignEditor, FLEET_ANCHOR_MARKER, gameSettingsEditor, html, levelEditor, markersFor, select, type AssetTool, type SettingsTab } from './views.ts';
import { BUILT_IN_PROFILE, MAX_RANKS, deleteProfile, isTouchControlStyle, makeProfile, parseGameSettings, profileById, profileUses,
  defaultGameSettings, MAX_MOVEMENT_SPEED, MIN_MOVEMENT_SPEED, validMovementSpeed, type GameSettings } from '../src/game-settings.ts';
import { JUST_TAP_ABILITY_FIELDS, validJustTapAbilityValue } from '../src/just-tap.ts';
import { DEFAULT_STAT_GROWTH, GROWTH_KEYS, MAX_STAT_GROWTH, validStatGrowth } from '../src/progression.ts';
import { ARMORY, MAX_ARMORY_PRICE, validArmoryPrice } from '../src/armory.ts';
import { openingArmy, type MissionArmy, type MissionResult } from '../src/mission.ts';
import { detectPlatform } from '../src/platform.ts';
import type { DeployPlan } from '../src/mission-deploy.ts';
import { missionReplayName, type MissionReplay } from '../src/mission-replay.ts';
import { downloadJson } from '../src/save-file.ts';
import { SceneManager } from './scenes.ts';
import { type PricedUpgradeId } from '../src/upgrades.ts';
import './editor.css';

type Editor = 'generator' | 'level-editor' | 'campaign-editor' | 'game-settings';
interface Playtest {
  title: string; campaign: boolean; levels: Level[]; index: number; army: MissionArmy;
  /** Deployment choices for the current level, kept across retries. */
  daily?: boolean; plan: DeployPlan;
}
/** Campaign preview images are cropped to 16:9 and scaled to at most this width before upload, to keep the game download small. */
const PREVIEW_WIDTH = 960;
async function previewImage(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  // Crop to 16:9 around the centre, then scale down.
  const cropW = Math.min(bitmap.width, bitmap.height * 16 / 9), cropH = cropW * 9 / 16;
  const width = Math.round(Math.min(PREVIEW_WIDTH, cropW)), height = Math.round(width * 9 / 16);
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  canvas.getContext('2d')!.drawImage(bitmap, (bitmap.width - cropW) / 2, (bitmap.height - cropH) / 2, cropW, cropH, 0, 0, width, height);
  bitmap.close();
  const encode = (type: string) => new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, 0.85));
  const webp = await encode('image/webp');
  const blob = webp?.type === 'image/webp' ? webp : await encode('image/jpeg');
  if (!blob) throw new Error('The image could not be encoded.');
  return blob;
}
const numberValue = (field: HTMLInputElement) => {
  const value = Number.isFinite(field.valueAsNumber) ? Math.round(field.valueAsNumber) : Number(field.defaultValue);
  return Math.max(Number(field.min), Math.min(Number(field.max), value));
};

/** Where a duplicated group goes: the nearest clear spot beside the original (right first, then left,
 *  behind, ahead and the diagonals, then twice as far), staying on the map and off other groups. */
function duplicateSpot(level: Level, from: { x: number; z: number }) {
  const STEP = 8, CLEAR = 6, round = (v: number) => Math.round(v * 10) / 10;
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];
  for (const ring of [1, 2, 3]) for (const [dx, dz] of dirs) {
    const x = from.x + dx * STEP * ring, z = from.z + dz * STEP * ring;
    if (x < 3 || x > 97 || z < 3 || z > 97) continue;
    if (level.groups.every(g => Math.hypot(g.position.x - x, g.position.z - z) >= CLEAR)) return { x: round(x), z: round(z) };
  }
  return { x: round(Math.min(97, from.x + STEP)), z: from.z };
}

export async function mountEditors(root: HTMLElement) {
  const scenes = new SceneManager(root);
  let library: Library, loadError = '';
  root.innerHTML = '<div class="editor-loading" role="status">Loading the editor library…</div>';
  try {
    library = parseLibrary(await loadLibrary());
    for (const level of library.levels) if (level.spawnMode === 'free') level.zones = [];
  } catch (reason) {
    console.error('Content library unavailable', reason);
    library = { version: 1, levels: [], campaigns: [] };
    loadError = 'content/library.json could not be opened, so saving is off to protect it. Fix the file and reload.';
  }
  let settings: GameSettings, settingsError = '';
  try { settings = parseGameSettings(await loadGameSettings()); }
  catch (reason) {
    console.error('Game settings unavailable', reason);
    settings = defaultGameSettings();
    settingsError = 'content/game-settings.json could not be opened, so the defaults are shown and saving the settings is off to protect it. Fix the file and reload.';
  }
  let settingsTab: SettingsTab = 'profiles', profileId = BUILT_IN_PROFILE;
  const models: [string, string][] = [['', 'Built-in (no model)'], ...[...WEIGHTS.keys()].map(name => [name, modelLabel(name)] as [string, string])];
  let editor: Editor = 'level-editor';
  let levelId = library.levels[0]?.id ?? '', campaignId = library.campaigns[0]?.id ?? '';
  let groupId = library.levels[0]?.groups[0]?.id ?? '', zone = 0, previewId = '';
  let placing: '' | 'spawn' | 'group' | 'cover' | 'asset-fleet' | 'asset-vehicle' | 'asset-rack' = '', pendingDelete = false, uploading = false;
  const coverTool: { id: number; kind: CoverKind; style: CoverStyle; angle: number } = { id: 0, kind: 'barricade', style: 'human', angle: 0 };
  const assetTool: AssetTool = { id: '', vehicle: 'zenobian-tank', rack: 'sniper', yaw: 0, count: 1, warnings: [] };
  const assetTuning = await loadTuningDefaults().then(parseTuningDefaults).catch(() => ({}));
  const worldPoint = (level: Level, point: { x: number; z: number }) =>
    ({ x: Math.round((point.x / 100 - .5) * level.width * 100) / 100, z: Math.round((point.z / 100 - .5) * level.length * 100) / 100 });
  const asset = (level: Level, id = assetTool.id) => level.emptyVehicles?.find(v => v.id === id) ?? level.weaponRacks?.find(r => r.id === id);
  function selectAsset(level: Level, id: string) {
    assetTool.id = id;
    const selected = asset(level, id);
    if (selected && 'yaw' in selected) Object.assign(assetTool, { vehicle: selected.kind, yaw: selected.yaw });
    else if (selected) Object.assign(assetTool, { rack: selected.kind, count: selected.count });
  }
  let dirty = false, saving = false, revision = 0, status = '', error = false;
  let run: Playtest | undefined;
  let mapHost: HTMLElement;
  const scroll = { generator:0, 'level-editor': 0, 'campaign-editor': 0, 'game-settings': 0 };
  const details = new Set<string>();
  const level = () => library.levels.find(item => item.id === levelId);
  const campaign = () => library.campaigns.find(item => item.id === campaignId);
  const group = () => level()?.groups.find(item => item.id === groupId);
  const preview = () => {
    const order = campaign()?.levels ?? [];
    return library.levels.find(item => item.id === (order.includes(previewId) ? previewId : order[0]));
  };
  const spawn = (level: Level) => level.spawnMode === 'fixed' ? level.spawn : level.zones[zone];
  const activeStage = () => root.querySelector<HTMLElement>('.editor-scroll');

  function chooseLevel(id = '') {
    levelId = id; groupId = level()?.groups[0]?.id ?? ''; zone = 0; placing = ''; coverTool.id = 0; assetTool.id = '';
  }
  function changed() {
    dirty = true; revision++; status = ''; error = false;
  }
  function setStatus(message: string, failed = false) {
    status = message; error = failed;
    const label = root.querySelector<HTMLElement>('[data-editor-status]');
    if (label) { label.textContent = status; label.classList.toggle('editor-error', error); }
  }
  function updateSave() {
    const save = root.querySelector<HTMLButtonElement>('[data-action=save]');
    const state = root.querySelector<HTMLElement>('[data-save-state]');
    if (save) { save.disabled = saving || Boolean(loadError); save.textContent = saving ? 'Saving…' : 'Save'; }
    if (state) state.textContent = loadError ? 'Session only' : dirty ? 'Unsaved changes' : 'Library & game settings';
  }
  let saveQueued = false;
  async function save() {
    if (loadError) return;
    if (saving) { saveQueued = true; return; }
    saving = true; updateSave();
    const savedRevision = revision;
    try {
      await saveLibrary(`${JSON.stringify(library, null, 2)}\n`);
      if (!settingsError) await saveGameSettings(`${JSON.stringify(settings, null, 2)}\n`);
      if (revision === savedRevision) dirty = false;
      setStatus(settingsError ? 'Library saved. Game settings were not saved because content/game-settings.json could not be opened.' : 'Saved.', Boolean(settingsError));
    } catch { setStatus('The library or game settings could not be saved. Your edits are still open. Try saving again.', true); }
    finally { saving = false; updateSave(); if (saveQueued) { saveQueued = false; void save(); } }
  }
  function drawEditorMap() {
    if (editor === 'game-settings') return;
    const target = editor === 'level-editor' ? level() : preview();
    if (!target || !mapHost) return;
    try {
      if (editor === 'campaign-editor') terrainMap(mapHost, target, markersFor(target));
      else terrainMap(mapHost, target, markersFor(target, groupId, zone, true, assetTool), placing ? point => {
        if (placing === 'cover') {
          const id = coverTool.id || Math.max(0, ...(target.cover?.placements ?? []).map(p => p.id)) + 1;
          const prop: CoverPlacement = { id, kind: coverTool.kind, style: coverTool.style, angle: coverTool.angle, version: 1,
            x: Math.round((point.x / 100 - 0.5) * target.width * 10) / 10, z: Math.round((point.z / 100 - 0.5) * target.length * 10) / 10 };
          if (!editCover(target, [...(target.cover?.placements ?? []).filter(p => p.id !== id), prop])) return;
          coverTool.id = id;
        } else if (placing === 'asset-fleet') {
          target.vehicleSpawn = worldPoint(target, point); assetTool.id = FLEET_ANCHOR_MARKER;
        } else if (placing === 'asset-vehicle') {
          const id = makeId();
          (target.emptyVehicles ??= []).push({ id, kind: assetTool.vehicle, yaw: assetTool.yaw, ...worldPoint(target, point) });
          selectAsset(target, id);
        } else if (placing === 'asset-rack') {
          const id = makeId();
          (target.weaponRacks ??= []).push({ id, kind: assetTool.rack, count: assetTool.count, ...worldPoint(target, point) });
          selectAsset(target, id);
        } else if (placing === 'group') group()!.position = point;
        else Object.assign(spawn(target), point);
        placing = ''; changed(); renderEditor();
      } : undefined, (id, point, isAsset) => {
        if (isAsset) {
          const moved = asset(target, id);
          if (id === FLEET_ANCHOR_MARKER) target.vehicleSpawn = worldPoint(target, point);
          else if (moved) Object.assign(moved, worldPoint(target, point));
          else return;
          selectAsset(target, id); details.add('battlefield-assets');
        } else {
          const moved = target.groups.find(item => item.id === id);
          if (!moved) return;
          moved.position = point; groupId = id;
        }
        changed(); renderEditor();
      });
    } catch (reason) { mapHost.textContent = reason instanceof Error ? reason.message : 'The terrain preview could not be generated.'; }
  }
  const renderGenerator = generator(library,assetTuning,()=>{changed();updateSave();},save,
    l=>{chooseLevel(l.id);editor='level-editor';showEditor();},
    l=>begin([l],l.testArmy,l.name,false,true));
  function showEditor(focus?: string) {
    const editorAtMount = editor;
    scenes.open(editorAtMount, host => {
      host.className = 'editor-scroll';
      renderEditor(focus);
      const listeners = new AbortController();
      const options = { signal: listeners.signal };
      host.addEventListener('click', editorClick, options);
      host.addEventListener('change', editorChange, options);
      host.addEventListener('toggle', event => {
        const target = event.target;
        if (!(target instanceof HTMLDetailsElement) || !target.isConnected || !target.dataset.detail) return;
        if (target.open) details.add(target.dataset.detail);
        else details.delete(target.dataset.detail);
      }, { ...options, capture: true });
      return () => { scroll[editorAtMount] = host.scrollTop; listeners.abort(); };
    });
  }
  function renderEditor(focus?: string) {
    const host = activeStage()!;
    const currentScroll = host.firstChild ? host.scrollTop : scroll[editor];
    const selectedLevel = level(), selectedCampaign = campaign();
    if (editor === 'level-editor' && selectedLevel) {
      try {
        assetTool.anchor = selectedLevel.vehicleSpawn ?? defaultVehicleSpawn(selectedLevel, assetTuning);
        assetTool.warnings = battlefieldAssetWarnings(selectedLevel, assetTuning);
      } catch { assetTool.anchor = selectedLevel.vehicleSpawn; assetTool.warnings = ['Battlefield ground could not be validated.']; }
    }
    const references = selectedLevel ? library.campaigns.filter(item => item.levels.includes(selectedLevel.id)).length : 0;
    host.innerHTML = `<header class="editor-chrome"><div class="editor-chrome-inner">
      <div class="editor-brand"><span aria-hidden="true"></span><strong>Pluto Battle</strong></div>
      <nav class="editor-row" aria-label="Editors">
        ${button('show-levels', 'Level editor', `aria-pressed="${editor === 'level-editor'}"`)}
        ${button('show-campaigns', 'Campaign editor', `aria-pressed="${editor === 'campaign-editor'}"`)}
        ${button('show-generator', 'Level Generator', `aria-pressed="${editor === 'generator'}"`)}
        ${button('show-settings', 'Game settings', `aria-pressed="${editor === 'game-settings'}"`)}
      </nav>
      <div class="editor-row editor-save"><small data-save-state></small>${button('save', 'Save library')}</div>
    </div></header>
    <main class="editor-body">
      ${loadError ? `<p class="editor-error" role="alert">${html(loadError)}</p>` : ''}
      ${settingsError && editor === 'game-settings' ? `<p class="editor-error" role="alert">${html(settingsError)}</p>` : ''}
      ${pendingDelete ? `<section class="editor-panel editor-section deletion" aria-label="Confirm deletion">
        <strong>Delete ${html(editor === 'level-editor' ? selectedLevel?.name : editor === 'campaign-editor' ? selectedCampaign?.name : profileById(settings, profileId).name)}?</strong>
        ${editor === 'level-editor' && references ? `<p>This removes the level from ${references} ${references === 1 ? 'campaign' : 'campaigns'}.</p>` : ''}
        ${editor === 'game-settings' ? profileDeleteNote() : ''}
        <div class="editor-row">${button('confirm-delete', 'Delete', 'class="danger"')}${button('cancel-delete', 'Cancel')}</div>
      </section>` : ''}
      ${editor === 'generator' ? '<div class="generator"></div>' : editor === 'level-editor' ? levelEditor(library, settings, selectedLevel, groupId, zone, placing, details, coverTool, assetTool)
        : editor === 'campaign-editor' ? campaignEditor(library, settings, selectedCampaign, preview(), details.has('opening-army'), uploading)
        : gameSettingsEditor(settings, library, models, settingsTab, profileId)}
      <p class="editor-status" data-editor-status aria-live="polite"></p>
    </main>`;
    mapHost = host.querySelector<HTMLElement>('[data-map]')!;
    if(editor==='generator') renderGenerator(host.querySelector<HTMLElement>('.generator')!);
    else drawEditorMap();
    updateSave(); setStatus(status, error);
    host.scrollTop = currentScroll;
    if (focus) host.querySelector<HTMLElement>(focus)?.focus();
  }
  function profileDeleteNote() {
    const { ranks, levels } = profileUses(settings, library, profileId);
    if (!ranks.length && !levels.length) return '<p>No rank or level uses this profile.</p>';
    const list = (names: string[]) => html(names.map(name => `“${name}”`).join(', '));
    return `<p>${[ranks.length ? `Ranks ${list(ranks)}` : '', levels.length ? `levels ${list(levels)}` : ''].filter(Boolean).join(' and ')} use it and will switch to Built-in.</p>`;
  }
  function settingsChange(field: HTMLInputElement | HTMLSelectElement, key: string) {
    const profile = settings.profiles.find(p => p.id === profileId);
    const rank = /^rank-(name|profile)-(\d+)$/.exec(key);
    const abilitySetting = JUST_TAP_ABILITY_FIELDS.find(field => field.key === key);
    const armoryOffer = ARMORY.find(offer => key === `armory-price-${offer.id}`);
    const growthKey = GROWTH_KEYS.find(stat => key === `stat-growth-${stat}`);
    if (key === 'active-profile') { profileId = field.value; pendingDelete = false; renderEditor(`[data-field="${key}"]`); return; }
    if (key === 'mobile-control-style' || key === 'desktop-control-style') {
      if (!isTouchControlStyle(field.value)) return;
      const platform = key === 'mobile-control-style' ? 'mobile' : 'desktop';
      settings.touchControlStyles[platform] = field.value;
    } else if (key === 'squad-go-orders' && field instanceof HTMLInputElement) {
      settings.squadGoOrders = field.checked;
    } else if (key === 'movement-speed' && field instanceof HTMLInputElement) {
      if (!field.value && !field.validity.badInput) delete settings.movementSpeed;
      else if (validMovementSpeed(field.valueAsNumber / 100)) settings.movementSpeed = field.valueAsNumber / 100;
      else {
        field.value = settings.movementSpeed !== undefined ? String(+(settings.movementSpeed * 100).toFixed(4)) : '';
        setStatus(`Enter a percentage between ${MIN_MOVEMENT_SPEED * 100} and ${MAX_MOVEMENT_SPEED * 100}.`, true);
        return;
      }
    } else if (armoryOffer && field instanceof HTMLInputElement) {
      const prices = settings.armoryPrices ?? {};
      if (!field.value && !field.validity.badInput) delete prices[armoryOffer.id];
      else if (validArmoryPrice(field.valueAsNumber)) prices[armoryOffer.id] = field.valueAsNumber;
      else {
        field.value = String(prices[armoryOffer.id] ?? '');
        setStatus(`Enter a whole number between 0 and ${MAX_ARMORY_PRICE}.`, true);
        return;
      }
      if (Object.keys(prices).length) settings.armoryPrices = prices;
      else delete settings.armoryPrices;
    } else if (abilitySetting && field instanceof HTMLInputElement) {
      const abilities = settings.justTapAbilities ?? {};
      const value = field.valueAsNumber;
      if (!field.value && !field.validity.badInput) delete abilities[abilitySetting.key];
      else if (validJustTapAbilityValue(abilitySetting, value)) abilities[abilitySetting.key] = value;
      else {
        field.value = String(abilities[abilitySetting.key] ?? '');
        setStatus(`Enter a ${abilitySetting.step === 1 ? 'whole number' : 'number'} between ${abilitySetting.min} and ${abilitySetting.max}.`, true);
        return;
      }
      if (Object.keys(abilities).length) settings.justTapAbilities = abilities;
      else delete settings.justTapAbilities;
    } else if (growthKey && field instanceof HTMLInputElement) {
      const growth = { ...DEFAULT_STAT_GROWTH, ...settings.statGrowth };
      if (!field.value && !field.validity.badInput) growth[growthKey] = DEFAULT_STAT_GROWTH[growthKey];
      else if (validStatGrowth(field.valueAsNumber / 100)) growth[growthKey] = field.valueAsNumber / 100;
      else {
        field.value = settings.statGrowth ? String(settings.statGrowth[growthKey] * 100) : '';
        setStatus(`Enter a percentage between 0 and ${MAX_STAT_GROWTH * 100}.`, true);
        return;
      }
      if (GROWTH_KEYS.some(stat => growth[stat] !== DEFAULT_STAT_GROWTH[stat])) settings.statGrowth = growth;
      else delete settings.statGrowth;
    } else if (rank) {
      const item = settings.ranks[Number(rank[2])];
      if (rank[1] === 'profile') item.profile = field.value;
      else updateText(field as HTMLInputElement, item.name = field.value.trim() || (field as HTMLInputElement).defaultValue);
    } else if (profile && profile.id !== BUILT_IN_PROFILE) {
      if (key === 'profile-name') updateText(field as HTMLInputElement, profile.name = field.value.trim() || (field as HTMLInputElement).defaultValue, undefined, '[data-field=active-profile]');
      if (key === 'profile-model') { profile.model = field.value || null; if (!profile.model) profile.skills = false; }
      if (key === 'profile-skills') profile.skills = (field as HTMLInputElement).checked;
    }
    changed(); updateSave(); setStatus('');
    if (key === 'profile-model') renderEditor(`[data-field="${key}"]`);
  }
  /** Campaign.preview fields; empty values are removed so older and unrated campaigns read the same. */
  function setPreview(planet: Campaign, values: Partial<NonNullable<Campaign['preview']>>) {
    const next = { ...planet.preview, ...values };
    for (const key of Object.keys(next) as (keyof typeof next)[]) if (next[key] === undefined || next[key] === '') delete next[key];
    if (Object.keys(next).length) planet.preview = next; else delete planet.preview;
    changed(); updateSave(); setStatus('');
  }
  function previewChange(planet: Campaign, field: HTMLInputElement | HTMLSelectElement, key: string) {
    if (key === 'preview-difficulty') {
      const value = Number(field.value);
      setPreview(planet, { difficulty: Number.isInteger(value) && value >= 1 && value <= MAX_DIFFICULTY ? value : undefined });
    } else if (key === 'preview-description') {
      const text = field.value.replace(/\s+/g, ' ').trim().slice(0, MAX_PREVIEW_DESCRIPTION);
      field.value = text;
      setPreview(planet, { description: text || undefined });
    } else if (key === 'preview-image' && field instanceof HTMLInputElement && field.files?.[0]) void uploadPreview(planet, field.files[0]);
  }
  async function uploadPreview(planet: Campaign, file: File) {
    if (uploading) return;
    if (loadError) { setStatus('Preview images need the editor server; this session cannot save.', true); return; }
    uploading = true; renderEditor('[data-field=preview-image]');
    try {
      const image = await uploadCampaignPreview(planet.id, await previewImage(file));
      setPreview(planet, { image });
      status = 'Preview image uploaded. Save the library to keep it.';
    } catch (reason) {
      status = `The preview image could not be uploaded: ${reason instanceof Error ? reason.message : String(reason)}`; error = true;
    } finally { uploading = false; }
    if (editor === 'campaign-editor') renderEditor('[data-field=preview-image]'); else setStatus(status, error);
  }
  function updateText(input: HTMLInputElement, text: string, heading?: string, picker?: string) {
    input.value = text; input.defaultValue = text;
    if (heading) root.querySelector(heading)!.textContent = text;
    if (picker) root.querySelector(`${picker} option:checked`)!.textContent = text;
  }
  function armyChange(army: ArmySetup, key: string, value: number) {
    const item = ARMY_ITEMS.find(item => key === `army-kit-${item.id}`);
    if (item) army.equipment[item.id] = value;
    else if (key === 'army-count') {
      army.count = value; root.querySelector('[data-army-count]')!.textContent = `${value} soldiers`;
    } else if (key === 'army-level') army.level = value;
    else if (key === 'army-credits') army.credits = value;
    else if (key === 'army-trucks') army.trucks = value;
    else if (key === 'army-walkers') army.walkers = value;
  }
  function editCover(target: Level, placements: CoverPlacement[]) {
    const settings: CoverSettings = { ...target.cover, density: target.cover?.density ?? 1, placements };
    try { levelTerrain({ ...target, cover: settings }); }
    catch (reason) { setStatus(reason instanceof Error ? reason.message : 'Cover placement is not valid.', true); return false; }
    target.cover = settings; changed(); return true;
  }
  function editorChange(event: Event) {
    const field = event.target as HTMLInputElement | HTMLSelectElement, key = field.dataset.field;
    if (!key || key === 'add-level') return;
    if (editor === 'game-settings') { settingsChange(field, key); return; }
    const current = level(), item = group(), planet = campaign();
    if (editor === 'level-editor' && key === 'import-level' && field instanceof HTMLInputElement && field.files?.[0]) {
      void field.files[0].text().then(raw => {
        const parsed = parseLibrary(raw);
        if (parsed.levels.length !== 1) throw new Error('Choose an export containing one level.');
        const [imported] = parsed.levels;
        if (library.levels.some(level => level.id === imported.id)) imported.id = makeId();
        library.levels.push(imported); chooseLevel(imported.id);
        changed(); renderEditor();
      }).catch(reason => setStatus(reason instanceof Error ? reason.message : 'The level could not be imported.', true));
      return;
    }
    if (current && key.startsWith('asset-')) {
      const selected = asset(current);
      if (key === 'asset-vehicle' && VEHICLE_KEYS.includes(field.value as VehicleKey)) {
        assetTool.vehicle = field.value as VehicleKey;
        if (selected && 'yaw' in selected) { selected.kind = assetTool.vehicle; changed(); }
      } else if (key === 'asset-rack' && (field.value === 'sniper' || field.value === 'rocket')) {
        assetTool.rack = field.value;
        if (selected && 'count' in selected) { selected.kind = assetTool.rack; changed(); }
      } else if (key === 'asset-yaw' && field instanceof HTMLInputElement) {
        assetTool.yaw = numberValue(field) * Math.PI / 180;
        if (selected && 'yaw' in selected) { selected.yaw = assetTool.yaw; changed(); }
      } else if (key === 'asset-count' && field instanceof HTMLInputElement) {
        assetTool.count = numberValue(field);
        if (selected && 'count' in selected) { selected.count = assetTool.count; changed(); }
      }
      renderEditor(`[data-field="${key}"]`); return;
    }
    if (planet && key.startsWith('preview-')) { previewChange(planet, field, key); return; }
    if (editor === 'campaign-editor' && planet && key === 'campaign-credit-reward') {
      const value = Number(field.value);
      if (!Number.isInteger(value) || value < 0 || value > MAX_CREDIT_REWARD) { field.value = String(planet.creditReward ?? 0); return; }
      if (value) planet.creditReward = value; else delete planet.creditReward;
      changed(); return;
    }
    if (editor === 'campaign-editor' && planet && (key === 'campaign-credits-per-hour' || key === 'campaign-recruits-per-hour')) {
      // Both rates are stored together, so a campaign never keeps one explicit rate and one silent default.
      const rates = campaignRates(planet), credits = key === 'campaign-credits-per-hour', value = Number(field.value);
      const max = credits ? MAX_CREDITS_PER_HOUR : MAX_RECRUITS_PER_HOUR;
      if (!Number.isInteger(value) || value < 0 || value > max) { field.value = String(credits ? rates.creditsPerHour : rates.recruitsPerHour); return; }
      planet.creditsPerHour = credits ? value : rates.creditsPerHour;
      planet.recruitsPerHour = credits ? rates.recruitsPerHour : value;
      changed(); renderEditor(`[data-field="${key}"]`); return;
    }
    if (editor === 'campaign-editor' && planet && (key === 'campaign-available' || key.startsWith('campaign-reward-')) && field instanceof HTMLInputElement) {
      if (key === 'campaign-available') planet.published = field.checked;
      else {
        const id = key.slice('campaign-reward-'.length) as PricedUpgradeId;
        if (!Object.hasOwn(CAMPAIGN_PRICES, id)) return;
        const rewards = (planet.rewards ?? []).filter(item => item !== id);
        planet.rewards = field.checked ? [...rewards, id] : rewards;
      }
      changed(); renderEditor(`[data-field="${key}"]`); return;
    }
    if (current && key.startsWith('cover-')) {
      if (key === 'cover-active') {
        coverTool.id = Number(field.value);
        const p = current.cover?.placements.find(p => p.id === coverTool.id);
        if (p) Object.assign(coverTool, { kind: p.kind, style: p.style, angle: p.angle });
      } else if (key === 'cover-density') {
        const density = Number(field.value) / 100;
        if (!Number.isFinite(density) || density < 0 || density > 2) return;
        current.cover = { ...current.cover, density, placements: current.cover?.placements ?? [] }; changed();
      } else if (key === 'cover-rocks' || key === 'cover-hills') {
        const hills = key === 'cover-hills', value = Number(field.value) / 100, max = hills ? MAX_HILLS_MAGNITUDE : 2;
        if (!Number.isFinite(value) || value < 0 || value > max) return;
        const settings: CoverSettings = { ...current.cover, density: current.cover?.density ?? 1, placements: current.cover?.placements ?? [], [hills ? 'hills' : 'rocks']: value };
        // More rocks, or reshaped ground, can upset authored cover: validate like a cover edit.
        try { levelTerrain({ ...current, cover: settings }); }
        catch (reason) {
          setStatus(reason instanceof Error ? reason.message : `${hills ? 'Hill magnitude' : 'Rock density'} is not valid.`, true);
          field.value = String(Math.round((hills ? current.cover?.hills ?? ROLLING_HILLS_MAGNITUDE : current.cover?.rocks ?? 1) * 100)); return;
        }
        current.cover = settings; changed();
      } else {
        if (key === 'cover-style' && (field.value === 'human' || field.value === 'sectoid')) coverTool.style = field.value;
        if (key === 'cover-kind' && (COVER_KINDS as readonly string[]).includes(field.value)) coverTool.kind = field.value as CoverKind;
        if (coverTool.id && !editCover(current, (current.cover?.placements ?? []).map(p => p.id === coverTool.id ? { ...p, kind: coverTool.kind, style: coverTool.style } : p))) return;
      }
      placing = ''; renderEditor(`[data-field="${key}"]`); return;
    }
    if (current && key === 'level-description') {
      const text = field.value.replace(/\s+/g, ' ').trim().slice(0, MAX_LEVEL_DESCRIPTION);
      field.value = text;
      if (text) current.description = text; else delete current.description;
      changed(); updateSave(); setStatus(''); return;
    }
    if (field instanceof HTMLSelectElement) {
      placing = ''; pendingDelete = false;
      if (key === 'active-level') chooseLevel(field.value);
      if (key === 'active-group') groupId = field.value;
      if (key === 'active-zone') zone = Number(field.value);
      if (key === 'active-campaign') { campaignId = field.value; previewId = ''; }
      if (current && key === 'terrain') { current.terrain = field.value; changed(); }
      // Picking a biome means using its look, so hand-set colours (Level.appearance, no editor UI) are dropped.
      if (current && key === 'biome' && biomeById(field.value)) { current.biome = field.value; delete current.appearance; changed(); }
      if (current && key === 'spawn-mode') {
        current.spawnMode = SPAWN_MODES.includes(field.value as SpawnMode) ? field.value as SpawnMode : 'fixed';
        if (current.spawnMode === 'free') current.zones = [];
        else if (current.spawnMode === 'choice' && !current.zones.length) current.zones = [{ ...current.spawn }];
        zone = 0;
        changed();
      }
      const formed = current?.groups.find(item => item.id === groupId);
      if (formed && key === 'group-formation') {
        if (field.value === 'circle' || field.value === 'rect') formed.formation = defaultFormation(field.value, formed.count); else delete formed.formation;
        changed();
      }
      if (current && key === 'enemy-profile') {
        if (field.value === BUILT_IN_PROFILE) delete current.enemyProfile; else current.enemyProfile = field.value;
        changed();
      }
      renderEditor(`[data-field="${key}"]`);
      return;
    }
    if (field.type === 'text') {
      const value = field.value.trim() || field.defaultValue;
      if (current && key === 'level-name') updateText(field, current.name = value, '[data-level-name]', '[data-field=active-level]');
      if (planet && key === 'campaign-name') updateText(field, planet.name = value, '[data-campaign-name]', '[data-field=active-campaign]');
      if (current && item && key === 'group-name') {
        updateText(field, item.name = value);
        root.querySelector('[data-field=active-group] option:checked')!.textContent = `G${current.groups.indexOf(item)+1} · ${value}`;
      }
    } else if (field.type === 'number') {
      const value = numberValue(field);
      field.value = field.defaultValue = String(value);
      const army = editor === 'level-editor' ? current?.testArmy : planet?.army;
      if (key.startsWith('army-') && army) armyChange(army, key, value);
      else if (current) {
        updateLevelNumber(current, item, key, value);
        if (['width','length','seed','spawn-margin','spawn-x','spawn-z','group-x','group-z','group-count','group-radius','group-width','group-depth','group-angle'].includes(key)) {
          changed(); renderEditor(`[data-field="${key}"]`); return;
        }
      }
    }
    changed(); updateSave(); setStatus('');
  }
  function updateLevelNumber(level: Level, item: EnemyGroup | undefined, key: string, value: number) {
    if (key === 'width' || key === 'length' || key === 'seed') level[key] = value;
    if (key === 'width' || key === 'length') {
      const axis = key === 'width' ? 'x' : 'z', half = value / 2;
      for (const point of [level.vehicleSpawn, ...level.emptyVehicles ?? [], ...level.weaponRacks ?? []]) {
        if (point) point[axis] = Math.max(-half, Math.min(half, point[axis]));
      }
    }
    if (key === 'spawn-margin') { if (value === DEFAULT_SPAWN_MARGIN) delete level.spawnMargin; else level.spawnMargin = value; }
    if (key === 'victory-payout') { if (value) level.victoryPayout = value; else delete level.victoryPayout; }
    if (key === 'spawn-x' || key === 'spawn-z') spawn(level)[key === 'spawn-x' ? 'x' : 'z'] = value;
    if (!item) return;
    if (key === 'group-x' || key === 'group-z') item.position[key === 'group-x' ? 'x' : 'z'] = value;
    if (key === 'group-count') item.count = value;
    if (key === 'group-trucks') item.trucks = value;
    if (key === 'group-walkers') item.walkers = value;
    if (key === 'group-level') item.level = value;
    const f = item.formation;
    if (f?.shape === 'circle' && key === 'group-radius') f.radius = value;
    if (f?.shape === 'rect' && key === 'group-width') f.width = value;
    if (f?.shape === 'rect' && key === 'group-depth') f.depth = value;
    if (f?.shape === 'rect' && key === 'group-angle') f.angle = value;
    const weapon = ARMY_ITEMS.find(item => key === `group-kit-${item.id}`);
    if (weapon) item.equipment[weapon.id] = value;
  }
  function editorClick(event: MouseEvent) {
    const clicked = (event.target as Element).closest<HTMLButtonElement>('button[data-action]');
    if (!clicked) return;
    const action = clicked.dataset.action, id = clicked.dataset.id ?? '';
    const current = level(), planet = campaign();
    let focus: string | undefined;
    switch (action) {
      case 'select-asset': if (current) selectAsset(current, id); details.add('battlefield-assets'); placing = ''; break;
      case 'place-fleet': placing = placing === 'asset-fleet' ? '' : 'asset-fleet'; break;
      case 'reset-fleet': if (current) { delete current.vehicleSpawn; changed(); } break;
      case 'place-vehicle': placing = placing === 'asset-vehicle' ? '' : 'asset-vehicle'; break;
      case 'place-rack': placing = placing === 'asset-rack' ? '' : 'asset-rack'; break;
      case 'duplicate-asset': {
        const selected = current && asset(current);
        if (!current || !selected) break;
        const copyId = makeId(), x = Math.max(-current.width / 2 + .5, Math.min(current.width / 2 - .5, selected.x + 4));
        if ('yaw' in selected) (current.emptyVehicles ??= []).push({ ...selected, x, id: copyId });
        else (current.weaponRacks ??= []).push({ ...selected, x, id: copyId });
        selectAsset(current, copyId); changed(); break;
      }
      case 'delete-asset': if (current) {
        current.emptyVehicles = current.emptyVehicles?.filter(v => v.id !== assetTool.id);
        current.weaponRacks = current.weaponRacks?.filter(r => r.id !== assetTool.id);
        assetTool.id = ''; changed();
      } break;
      case 'export-level':
        if (current) void downloadJson(JSON.stringify({ version: 1, levels: [current], campaigns: [] }, null, 2), `${current.id}.json`)
          .catch(reason => setStatus(String(reason), true));
        return;
      case 'place-cover': coverTool.id = 0; placing = placing === 'cover' ? '' : 'cover'; break;
      case 'move-cover': if (coverTool.id) placing = 'cover'; break;
      case 'select-cover': {
        const p = current?.cover?.placements.find(p => p.id === Number(id));
        if (p) Object.assign(coverTool, { id: p.id, kind: p.kind, style: p.style, angle: p.angle });
        placing = ''; break;
      }
      case 'rotate-cover': {
        const angle = (coverTool.angle + Math.PI / 4) % (Math.PI * 2);
        if (coverTool.id && current && !editCover(current, (current.cover?.placements ?? []).map(p => p.id === coverTool.id ? { ...p, angle } : p))) return;
        coverTool.angle = angle; break;
      }
      case 'delete-cover':
        if (current) editCover(current, (current.cover?.placements ?? []).filter(p => p.id !== coverTool.id));
        coverTool.id = 0; placing = ''; break;
      case 'show-generator': case 'show-levels': case 'show-campaigns': case 'show-settings':
        editor = action === 'show-generator' ? 'generator' : action === 'show-levels' ? 'level-editor' : action === 'show-campaigns' ? 'campaign-editor' : 'game-settings';
        pendingDelete = false; placing = ''; showEditor(`[data-action=${action}]`); return;
      case 'save': void save(); return;
      case 'new-level': {
        const fresh: Level = { ...makeLevel(), spawnMode: 'free', zones: [] }; library.levels.push(fresh); chooseLevel(fresh.id);
        fresh.vehicleSpawn = defaultVehicleSpawn(fresh, assetTuning);
        pendingDelete = false; focus = '[data-field=level-name]'; changed(); break;
      }
      case 'new-campaign': {
        const fresh = makeCampaign(); library.campaigns.push(fresh); campaignId = fresh.id; previewId = '';
        pendingDelete = false; focus = '[data-field=campaign-name]'; changed(); break;
      }
      case 'select-group': groupId = id; placing = ''; focus = '[data-field=active-group]'; break;
      case 'select-zone': zone = Number(id); placing = ''; focus = '[data-field=spawn-x]'; break;
      case 'place-spawn': case 'place-group': {
        const target = action === 'place-spawn' ? 'spawn' : 'group';
        placing = placing === target ? '' : target; break;
      }
      case 'new-zone': {
        current!.zones.push({ x: 50, z: 75 }); zone = current!.zones.length - 1; placing = 'spawn'; changed(); break;
      }
      case 'delete-zone': current!.zones.splice(zone, 1); zone = 0; placing = ''; changed(); break;
      case 'new-group': {
        const fresh = makeGroup(current!.groups.length); current!.groups.push(fresh);
        groupId = fresh.id; placing = 'group'; changed(); focus = '[data-field=group-name]'; break;
      }
      case 'duplicate-group': {
        const source = group(); if (!source) break;
        const copy: EnemyGroup = { ...structuredClone(source), id: makeId(), name: `${source.name} copy`, position: duplicateSpot(current!, source.position) };
        current!.groups.splice(current!.groups.indexOf(source) + 1, 0, copy);
        groupId = copy.id; placing = 'group'; changed(); break;
      }
      case 'delete-group':
        current!.groups = current!.groups.filter(item => item.id !== groupId);
        groupId = current!.groups[0]?.id ?? ''; placing = ''; changed(); break;
      case 'reroll': current!.seed = crypto.getRandomValues(new Uint32Array(1))[0]; changed(); break;
      case 'settings-tab': settingsTab = id === 'ranks' || id === 'abilities' ? id : 'profiles'; pendingDelete = false; focus = `[data-action=settings-tab][data-id=${settingsTab}]`; break;
      case 'new-profile': {
        const fresh = makeProfile(settings); settings.profiles.push(fresh); profileId = fresh.id;
        pendingDelete = false; focus = '[data-field=profile-name]'; changed(); break;
      }
      case 'add-rank':
        if (settings.ranks.length < MAX_RANKS) settings.ranks.push({ name: `Rank ${settings.ranks.length + 1}`, profile: settings.ranks.at(-1)!.profile });
        focus = `[data-field="rank-name-${settings.ranks.length - 1}"]`; changed(); break;
      case 'remove-rank': if (settings.ranks.length > 1) settings.ranks.pop(); focus = '[data-action=remove-rank]'; changed(); break;
      case 'delete-profile': case 'delete-level': case 'delete-campaign': pendingDelete = true; focus = '[data-action=cancel-delete]'; break;
      case 'cancel-delete': pendingDelete = false; break;
      case 'confirm-delete':
        if (editor === 'game-settings') { deleteProfile(settings, library, profileId); profileId = BUILT_IN_PROFILE; }
        else if (editor === 'level-editor') {
          library.levels = library.levels.filter(item => item.id !== levelId);
          for (const campaign of library.campaigns) campaign.levels = campaign.levels.filter(id => id !== levelId);
          chooseLevel(library.levels[0]?.id);
        } else {
          library.campaigns = library.campaigns.filter(item => item.id !== campaignId);
          campaignId = library.campaigns[0]?.id ?? '';
        }
        pendingDelete = false; changed(); break;
      case 'remove-preview-image': if (planet) setPreview(planet, { image: undefined }); focus = '[data-field=preview-image]'; break;
      case 'preview-level': previewId = id; focus = `[data-action=preview-level][data-id="${id}"]`; break;
      case 'edit-preview': chooseLevel(preview()!.id); editor = 'level-editor'; showEditor(); return;
      case 'add-to-campaign': {
        const add = root.querySelector<HTMLSelectElement>('[data-field=add-level]')!.value;
        planet!.levels.push(add); previewId = add; changed(); break;
      }
      case 'remove-from-campaign': planet!.levels = planet!.levels.filter(item => item !== id); changed(); break;
      case 'move-up': case 'move-down': {
        const from = planet!.levels.indexOf(id), to = from + (action === 'move-up' ? -1 : 1);
        [planet!.levels[from], planet!.levels[to]] = [planet!.levels[to], planet!.levels[from]];
        previewId = id; changed(); focus = `[data-action=preview-level][data-id="${id}"]`; break;
      }
      case 'test-level': begin([current!], current!.testArmy, current!.name, false); return;
      case 'test-campaign': begin(planet!.levels.map(id => library.levels.find(item => item.id === id)!), { ...planet!.army, credits: NEW_PLAYER_CREDITS }, planet!.name, true); return;
      default: return;
    }
    renderEditor(focus);
  }

  function begin(levels: Level[], setup: ArmySetup, title: string, campaign: boolean, daily=false) {
    if (!levels.length || levels.some(missionIssue)) return;
    run = { title, campaign, daily, levels: structuredClone(levels), index: 0, army: openingArmy(setup, levels[0].seed, settings), plan: newDeployPlan() };
    if(daily){
      const weapons=levels[0].daily!.friendly.flatMap((g,i)=>Array.from(dailyLoadout(g,levels[0].seed+i)));
      run.army.soldiers.forEach((soldier,i)=>soldier.inventory=weapons[i]);
    }
    placing = ''; pendingDelete = false; void showBrief();
  }
  function back() { run = undefined; showEditor(); }
  function playtestScreen(content: string, onClick: (action: string) => void) {
    scenes.open('battle', host => {
      host.className = 'editor-scroll';
      host.innerHTML = `<header class="editor-chrome"><div class="editor-chrome-inner">
        <div class="editor-brand"><span aria-hidden="true"></span><strong>Pluto Battle</strong></div>
        ${button('back', '← Back to editor')}</div></header><main class="editor-body playtest-body">${content}</main>`;
      const events = new AbortController();
      host.addEventListener('click', event => {
        const target = (event.target as Element).closest<HTMLButtonElement>('button[data-action]');
        if (!target) return;
        const action = target.dataset.action!;
        if (action === 'back') back(); else onClick(action);
      }, { signal: events.signal });
      document.addEventListener('keydown', event => { if (event.code === 'Escape') back(); }, { signal: events.signal });
      return () => events.abort();
    });
  }
  /** Opens the battle on its deploy phase: the real battlefield, where the player places their army. */
  async function showBrief() {
    const test = run!, level = test.levels[test.index];
    try {
      // Read the tuning defaults every time, so values saved from the sandbox apply without reloading the editor.
      const [{ mountMissionBattle }, tuning, platform] = await Promise.all([
        import('../src/mission-battle.ts'), loadTuningDefaults().then(parseTuningDefaults), detectPlatform(),
      ]);
      if (run !== test) return;
      const controlStyle = settings.touchControlStyles[platform];
      // Watching a replay (D panel, dev builds) ends this battle; leaving the replay returns to the deploy phase.
      scenes.open('battle', host => mountMissionBattle(host, { level, army: test.army, spawn: test.daily ? {counts:level.daily!.friendly.map(g=>g.count),zones:[]} : undefined, settings, controlStyle, tuning, plan: test.plan,
        leaveLabel: '← Back to editor', leave: back, finish: showResult, watch: replay => watchReplay(replay, () => void showBrief()) }));
    } catch (reason) {
      if (run !== test) return;
      playtestScreen(`<section class="editor-panel editor-section result-panel"><div><p class="editor-muted">${html(level.name)}</p><h2>The battle could not open</h2></div>
        <p class="editor-error" role="alert">${html(reason instanceof Error ? reason.message : String(reason))}</p>
        <div class="editor-row">${button('back', 'Return to editor', 'class="primary"')}</div></section>`, () => {});
    }
  }
  /** Dev builds: plays a mission replay on the battle screen; `leave` is where its back button goes. */
  function watchReplay(replay: MissionReplay, leave: () => void) {
    void import('../src/mission-battle.ts').then(({ mountMissionBattle, replayOptions }) => {
      scenes.open('battle', host => mountMissionBattle(host, replayOptions(replay, { leaveLabel: '← Leave replay', leave, watch: next => watchReplay(next, leave) })));
    });
  }
  /**
   * The battle's results: over the battlefield when `overlay` is given (the battle screen's results panel),
   * otherwise on a screen of their own (coming back from watching the replay).
   */
  function showResult(result: MissionResult, replay?: MissionReplay, overlay?: HTMLElement) {
    const test = run!, won = result.outcome === 'plutonians', more = test.index + 1 < test.levels.length;
    const title = won ? (test.campaign && !more ? 'Planet conquered' : 'Victory') : result.outcome === 'draw' ? 'Draw' : 'Defeat';
    const tone = won ? 'won' : result.outcome === 'draw' ? 'draw' : 'lost';
    const content = `<section class="editor-panel editor-section result-panel ${tone}"><div><p class="editor-muted">${html(test.levels[test.index].name)}</p><h2>${title}</h2></div>
      <p>${result.army.soldiers.length} survivors · ${test.army.soldiers.length - result.army.soldiers.length} casualties</p>
      <p>${result.defeated} ${result.defeated === 1 ? 'enemy' : 'enemies'} defeated · ${result.defeated * ENEMY_REWARD} credits earned · ${result.spent} spent · ${result.army.credits} remaining</p>
      <div class="editor-row">${won && more ? button('next', 'Next level →', 'class="primary"') : button('back', 'Return to editor', 'class="primary"')}
        ${!won || !test.campaign ? button('retry', 'Retry level') : ''}</div>
      ${replay ? `<div class="editor-row">${button('save-replay', 'Save replay file')}${button('watch-replay', 'Watch replay')}</div><p class="editor-muted" data-replay-status role="status"></p>` : ''}</section>`;
    const act = (action: string) => {
      if (action === 'back') back();
      if (action === 'save-replay' && replay) void downloadJson(JSON.stringify(replay), missionReplayName(replay)).then(where => { const note = root.querySelector('[data-replay-status]'); if (note) note.textContent = `Replay saved to ${where}`; });
      if (action === 'watch-replay' && replay) watchReplay(replay, () => showResult(result, replay));
      if (action === 'next') { test.index++; test.army = result.army; test.plan = newDeployPlan(); void showBrief(); }
      // A retry keeps the placements, as the game does.
      if (action === 'retry') void showBrief();
    };
    if (!overlay) { playtestScreen(content, act); return; }
    // The overlay lives inside the battle screen, so its listener goes when the screen closes.
    overlay.innerHTML = content;
    overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-label', title);
    overlay.addEventListener('click', event => {
      const target = (event.target as Element).closest<HTMLButtonElement>('button[data-action]');
      if (target) act(target.dataset.action!);
    });
    overlay.querySelector<HTMLButtonElement>('button.primary')?.focus({ preventScroll: true });
  }
  showEditor();
  window.addEventListener('pagehide', event => { if (!event.persisted) scenes.close(); });
}
