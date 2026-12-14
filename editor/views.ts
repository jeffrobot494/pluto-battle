import { CAMPAIGN_PRICES, DEFAULT_PLANET, MAX_CREDIT_REWARD, MAX_CREDITS_PER_HOUR, MAX_RECRUITS_PER_HOUR, DIFFICULTY_NAMES, MAX_PREVIEW_DESCRIPTION, DEFAULT_SPAWN_MARGIN, MAX_SPAWN_MARGIN, MAX_VICTORY_PAYOUT, MAX_LEVEL_DESCRIPTION, MIN_LEVEL_WIDTH, MAX_LEVEL_WIDTH, MIN_LEVEL_LENGTH, MAX_LEVEL_LENGTH, spawnMargin, enemyCount, MAX_ARMY, missionIssue, type ArmySetup, type Campaign, type Level, type Library, type Position } from '../src/content.ts';
import { ARMY_ITEMS, equipmentPercent, type ArmyEquipment } from '../src/equipment.ts';
import type { Marker } from './map.ts';
import { BUILT_IN_PROFILE, CONTROL_STYLE_OPTIONS, MAX_MOVEMENT_SPEED, MAX_RANKS, MIN_MOVEMENT_SPEED, profileById, profileSummary, profileUses, rankCap, type GameSettings } from '../src/game-settings.ts';
import { JUST_TAP_ABILITY_FIELDS } from '../src/just-tap.ts';
import { DEFAULT_STAT_GROWTH, GROWTH_KEYS, MAX_STAT_GROWTH } from '../src/progression.ts';
import { ARMORY, MAX_ARMORY_PRICE } from '../src/armory.ts';
import { ARCHETYPES, ROLLING_HILLS_MAGNITUDE, archetypeById } from '../src/terrain-archetypes.ts';
import { BIOMES, levelBiome } from '../src/biomes.ts';
import { UPGRADES } from '../src/upgrades.ts';
import { campaignRates } from '../src/income.ts';
import { ALL_COVER_KINDS, COVER_KINDS, COVER_NAMES, MAX_HILLS_MAGNITUDE, type CoverKind, type CoverStyle } from '../src/cover.ts';
import { MAX_FORMATION_SIZE, type GroupFormation } from '../src/group-formation.ts';
import type { BattlefieldPoint, RackWeapon } from '../src/content.ts';
import { VEHICLE_TYPES, type VehicleKey } from '../src/vehicle-types.ts';

export interface AssetTool {
  id: string; vehicle: VehicleKey; rack: RackWeapon; yaw: number; count: number;
  anchor?: BattlefieldPoint; warnings: string[];
}
export const FLEET_ANCHOR_MARKER = '@vehicle-spawn';

export const html = (value: unknown) => String(value).replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char]!));
export const button = (action: string, label: string, attrs = '') => `<button type="button" data-action="${action}" ${attrs}>${label}</button>`;
const options = (values: [string, string][], selected: string) => values.map(([value, label]) => `<option value="${html(value)}" ${value === selected ? 'selected' : ''}>${html(label)}</option>`).join('');
export const select = (label: string, key: string, values: [string, string][], selected: string) =>
  `<label class="editor-field">${label}<select data-field="${key}">${options(values, selected)}</select></label>`;
const nameField = (label: string, key: string, value: string) => `<label class="editor-field">${label}<input data-field="${key}" maxlength="60" value="${html(value)}" required></label>`;
const number = (label: string, key: string, value: number, min: number, max: number) =>
  `<label class="editor-field">${label}<input type="number" inputmode="numeric" data-field="${key}" value="${value}" min="${min}" max="${max}" step="1" required></label>`;
const positionFields = (point: Position, key: string) => `<div class="editor-fields">${number('X from left (%)', key+'-x', point.x, 3, 97)}${number('Y from top (%)', key+'-z', point.z, 3, 97)}</div>`;
function equipmentFields(equipment: ArmyEquipment, trucks: number, prefix: string) {
  return `<div class="editor-fields">${ARMY_ITEMS.map(item => number(`${item.name} (%)`, `${prefix}-kit-${item.id}`, equipmentPercent(equipment, item.id), 0, 100)).join('')}
    ${number('Soldiers in trucks (%)', `${prefix}-trucks`, trucks, 0, 100)}</div>`;
}
function armyFields(army: ArmySetup, settings: GameSettings, showCredits = true) {
  const cap = rankCap(settings);
  return `<div class="editor-fields">${number('Soldiers', 'army-count', army.count, 1, MAX_ARMY)}
    ${number(`Starting rank (1–${cap})`, 'army-level', Math.min(army.level, cap), 1, cap)}${showCredits ? number('Starting credits', 'army-credits', army.credits, 0, 99999) : ''}</div>
    ${equipmentFields(army.equipment, army.trucks, 'army')}${number('Soldiers in walkers (%)', 'army-walkers', army.walkers ?? 0, 0, 100)}`;
}
/** An enemy group's formation: packed around its marker, or an area its soldiers spread out to fill. */
function formationFields(formation: GroupFormation | undefined) {
  const shape = select('Formation', 'group-formation', [['packed', 'Packed'], ['circle', 'Circle'], ['rect', 'Rectangle']], formation?.shape ?? 'packed');
  const size = !formation ? '' : formation.shape === 'circle' ? number('Radius (u)', 'group-radius', formation.radius, 1, MAX_FORMATION_SIZE)
    : `${number('Width (u)', 'group-width', formation.width, 1, MAX_FORMATION_SIZE)}${number('Depth (u)', 'group-depth', formation.depth, 1, MAX_FORMATION_SIZE)}${number('Rotation (°)', 'group-angle', formation.angle, 0, 179)}`;
  return `<div class="editor-fields">${shape}${size}</div>${formation ? `<p class="editor-muted">Soldiers spread evenly over the area, around cover and rocks; walker and truck crews keep room for their vehicles.${formation.shape === 'rect' ? ' A rectangle faces its long side nearer the player, vehicles included.' : ''}</p>` : ''}`;
}
export function markersFor(level: Level, groupId?: string, zone?: number, interactive = false, assets?: AssetTool): Marker[] {
  const starts = level.spawnMode === 'fixed' ? [level.spawn] : level.spawnMode === 'choice' ? level.zones : [];
  return [
    ...starts.map((position, i) => ({ position, label: level.spawnMode === 'fixed' ? 'Spawn' : `Zone ${i+1}`,
      id: String(i), action: interactive ? 'select-zone' : undefined, selected: zone === i })),
    ...level.groups.map((group, i) => ({ position: group.position, label: `G${i+1} · ${group.count}`,
      id: group.id, action: interactive ? 'select-group' : undefined, selected: group.id === groupId, enemy: true })),
    ...(level.cover?.placements ?? []).map(p => ({ position: { x: (p.x / level.width + 0.5) * 100, z: (p.z / level.length + 0.5) * 100 }, label: `C${p.id}`,
      id: String(p.id), action: interactive ? 'select-cover' : undefined })),
    ...(assets ? [
      ...(assets.anchor ? [{ ...assets.anchor, id: FLEET_ANCHOR_MARKER, label: level.vehicleSpawn ? 'Fleet' : 'Fleet (auto)' }] : []),
      ...(level.emptyVehicles ?? []).map((v, i) => ({ ...v, label: `V${i + 1}` })),
      ...(level.weaponRacks ?? []).map(r => ({ ...r, label: `${r.kind === 'sniper' ? 'Sniper' : 'Rocket'} ×${r.count}` })),
    ].map(asset => ({ id: asset.id, asset: true, label: asset.label, action: 'select-asset',
      selected: assets.id === asset.id, position: { x: (asset.x / level.width + .5) * 100, z: (asset.z / level.length + .5) * 100 } })) : []),
  ];
}
export function levelEditor(library: Library, settings: GameSettings, level: Level | undefined, groupId: string, zone: number,
  placing: string, open: Set<string>, coverTool: { id: number; kind: CoverKind; style: CoverStyle; angle: number }, assets: AssetTool) {
  if (!level) return `<div class="editor-heading"><h2>Saved levels</h2>${button('new-level', '+ New level', 'class="primary"')}</div>`;
  const fixed = level.spawnMode === 'fixed', free = level.spawnMode === 'free', point = fixed ? level.spawn : level.zones[zone];
  const group = level.groups.find(group => group.id === groupId);
  const detail = (key: string) => `data-detail="${key}" ${open.has(key) ? 'open' : ''}`;
  const issue = missionIssue(level);
  return `<div class="editor-heading">
      <div><h2 data-level-name>${html(level.name)}</h2><p class="editor-muted" data-level-summary>${enemyCount(level)} enemies · ${level.groups.length} groups</p></div>
      <div class="editor-row">${select('Saved levels', 'active-level', library.levels.map(item => [item.id, item.name]), level.id)}
        ${button('new-level', '+ New level')}${button('test-level', '▶ Test level', `class="primary" ${issue ? 'disabled' : ''}`)}</div>
    </div>
    <div class="editor-grid">
      <div class="editor-stack">
        <section class="editor-panel"><div class="editor-section">
          <div class="editor-row spread"><h3>Battlefield</h3>${button('reroll', '↻ Generate terrain')}</div>
          <div class="editor-fields terrain-fields">
            ${select('Landform', 'terrain', ARCHETYPES.map(item => [item.id, item.name]), level.terrain)}
            ${select('Biome', 'biome', BIOMES.map(item => [item.id, item.name]), levelBiome(level).id)}
            ${number('Width (u)', 'width', level.width, MIN_LEVEL_WIDTH, MAX_LEVEL_WIDTH)}
            ${number('Length (u)', 'length', level.length, MIN_LEVEL_LENGTH, MAX_LEVEL_LENGTH)}
            ${number('Seed', 'seed', level.seed, 0, 0xffffffff)}
          </div>
        </div><div data-map></div>
        <div class="editor-map-note" aria-live="polite">${placing ? `Tap the map to place ${placing === 'cover' ? 'cover' : placing === 'group' ? html(group?.name) : placing.startsWith('asset-') ? 'the battlefield asset' : 'the selected spawn'}.` :
          '<span class="friend">Player spawn</span><span class="foe">Enemy groups</span><span>Select or drag a map marker.</span>'}</div></section>
        <details class="editor-panel" ${detail('test-army')}><summary>Test army <small data-army-count>${level.testArmy.count} soldiers</small></summary>
          <div class="editor-section">${armyFields(level.testArmy, settings)}<p class="editor-muted">Equipment percentages are independent. A soldier can carry multiple weapons.</p></div>
        </details>
        <p class="editor-error" data-mission-issue ${issue ? '' : 'hidden'}>${html(issue)}</p>
      </div>
      <aside class="editor-stack" aria-label="Level settings">
        <details class="editor-panel" ${detail('battlefield-assets')}><summary>Battlefield assets</summary>
          <div class="editor-section">
            <div class="editor-row">${button('place-fleet', 'Place fleet anchor')}${button('reset-fleet', 'Use automatic anchor', level.vehicleSpawn ? '' : 'disabled')}</div>
            <div class="editor-fields">
              ${select('Empty chassis', 'asset-vehicle', VEHICLE_TYPES.map(v => [v.key, v.name]), assets.vehicle)}
              ${number('Facing (°)', 'asset-yaw', Math.round(assets.yaw * 180 / Math.PI), -360, 360)}
              ${select('Rack weapon', 'asset-rack', [['sniper', 'Sniper rifle'], ['rocket', 'Rocket launcher']], assets.rack)}
              ${number('Rack stock', 'asset-count', assets.count, 1, Number.MAX_SAFE_INTEGER)}
            </div>
            <div class="editor-row">${button('place-vehicle', placing === 'asset-vehicle' ? 'Cancel placement' : 'Add vehicle')}
              ${button('place-rack', placing === 'asset-rack' ? 'Cancel placement' : 'Add rack')}
              ${button('duplicate-asset', 'Duplicate selected', assets.id && assets.id !== FLEET_ANCHOR_MARKER ? '' : 'disabled')}
              ${button('delete-asset', 'Delete selected', assets.id && assets.id !== FLEET_ANCHOR_MARKER ? '' : 'disabled')}</div>
            ${assets.warnings.length ? `<ul class="editor-error">${assets.warnings.map(warning => `<li>${html(warning)}</li>`).join('')}</ul>` : ''}
            <div class="editor-row">${button('export-level', 'Export level')}<label class="editor-field">Import level<input type="file" data-field="import-level" accept=".json,application/json"></label></div>
          </div>
        </details>
        <section class="editor-panel editor-section">
          <h3>Battlefield cover</h3>
          <div class="editor-fields">
          ${number('Generated cover density (%)', 'cover-density', Math.round((level.cover?.density ?? 1) * 100), 0, 200)}
          ${number('Rock density (%)', 'cover-rocks', Math.round((level.cover?.rocks ?? 1) * 100), 0, 200)}
          ${level.terrain === 'hills' ? number('Hill magnitude (%)', 'cover-hills', Math.round((level.cover?.hills ?? ROLLING_HILLS_MAGNITUDE) * 100), 0, MAX_HILLS_MAGNITUDE * 100) : ''}
          ${select('Cover style', 'cover-style', [['human', 'Human'], ['sectoid', 'Sectoid']], coverTool.style)}
          ${select('Cover piece', 'cover-kind', COVER_KINDS.map((kind, i) => [kind, COVER_NAMES[coverTool.style][i]]), coverTool.kind)}
          ${select('Authored cover', 'cover-active', [['0', 'New piece'], ...(level.cover?.placements ?? []).map(p => [String(p.id), `C${p.id} · ${COVER_NAMES[p.style][ALL_COVER_KINDS.indexOf(p.kind)]}`] as [string, string])], String(coverTool.id))}
          </div>
          <div class="editor-row">${button('place-cover', placing === 'cover' ? 'Cancel placement' : 'Add cover on map')}${button('move-cover', 'Move selected', coverTool.id ? '' : 'disabled')}${button('rotate-cover', 'Rotate 45°')}${button('delete-cover', 'Delete selected', coverTool.id ? '' : 'disabled')}</div>
          <p class="editor-muted">Rotation: ${Math.round(coverTool.angle * 180 / Math.PI)}°. Props snap to the ground. Low cover has a gold outline; full-height cover has a white outline. Dots and lines show protected positions and edge peeks. Placement checks support, spacing and routes. Authored cover takes priority over generated cover. Rock density scales the small rock obstacles the landform scatters (100% = its default, 0% = none).${level.terrain === 'hills' ? ` Hill magnitude is hill height as a share of the map's height budget (${Math.round(ROLLING_HILLS_MAGNITUDE * 100)}% = default, 0% = flat); above about 35% the steepest sides stop being walkable.` : ''}</p>
        </section>
        <section class="editor-panel editor-section">
          <div class="editor-fields">${nameField('Level name', 'level-name', level.name)}
          ${number('Victory payout (credits)', 'victory-payout', level.victoryPayout ?? 0, 0, MAX_VICTORY_PAYOUT)}</div>
          <label class="editor-field">Description<textarea data-field="level-description" rows="2" maxlength="${MAX_LEVEL_DESCRIPTION}"
            placeholder="Shown on mission select, at most three short lines.">${html(level.description ?? '')}</textarea></label>
          <p class="editor-muted">The victory payout is credited each time the player wins this level.</p>
          <div class="editor-fields">${select('Player spawn', 'spawn-mode', [['fixed','Fixed point'], ['choice','Player chooses a zone'], ['free','Player draws zones']], level.spawnMode)}
          ${free ? number('Exclusion margin (u)', 'spawn-margin', spawnMargin(level), 0, MAX_SPAWN_MARGIN) : ''}</div>
          ${free ? `<p class="editor-muted">Before battle the player draws spawn zones outside the red circles around enemy groups. Bigger zones take more soldiers. The exclusion margin is clear ground beyond each enemy formation (default ${DEFAULT_SPAWN_MARGIN}).</p>` : `${fixed ? '' : `<div class="editor-row">${select('Spawn zone', 'active-zone', level.zones.map((_, i) => [String(i), `Zone ${i+1}`]), String(zone))}
            ${button('new-zone', '+ Zone', level.zones.length < 8 ? '' : 'disabled')}
            ${button('delete-zone', 'Remove', level.zones.length > 1 ? '' : 'disabled')}</div>`}
          ${positionFields(point, 'spawn')}${button('place-spawn', placing === 'spawn' ? 'Cancel placement' : 'Place spawn on map')}`}
        </section>
        <section class="editor-panel editor-section">
          <div class="editor-row spread"><h3>Enemy groups</h3><div class="editor-row">${group ? button('duplicate-group', 'Duplicate') : ''}${button('new-group', '+ Group')}</div></div>
          <div class="editor-fields">${select('Enemy AI', 'enemy-profile', profileOptions(settings), profileById(settings, level.enemyProfile).id)}
          ${group ? select('Selected group', 'active-group', level.groups.map((item, i) => [item.id, `G${i+1} · ${item.name}`]), group.id) : ''}</div>
          ${group ? `<div class="editor-fields">${nameField('Group name', 'group-name', group.name)}${number('Soldiers', 'group-count', group.count, 1, MAX_ARMY)}${number('Crew rank', 'group-level', group.level ?? 1, 1, rankCap(settings))}${number('Soldiers in walkers (%)', 'group-walkers', group.walkers ?? 0, 0, 100)}</div>
            ${positionFields(group.position, 'group')}
            ${formationFields(group.formation)}
            <div class="editor-row">${button('place-group', placing === 'group' ? 'Cancel placement' : 'Place group on map')}${button('delete-group', 'Remove', 'class="danger"')}</div>
            <details ${detail('group-equipment')}><summary>Equipment percentages</summary>${equipmentFields(group.equipment, group.trucks, 'group')}</details>` :
            '<p class="editor-muted">Add a group to place enemies on this map.</p>'}
        </section>
        <div>${button('delete-level', 'Delete level', 'class="danger"')}</div>
      </aside>
    </div>`;
}

/** The campaign map preview (Campaign.preview): image, one-sentence description and difficulty 1–5. */
function previewFields(campaign: Campaign, uploading: boolean) {
  const { image, description = '', difficulty } = campaign.preview ?? {};
  return `<section class="editor-panel editor-section campaign-preview-fields"><h3>Campaign map preview</h3>
    <div class="campaign-preview-image">${image ? `<img src="/${html(image)}" alt="Preview of ${html(campaign.name)}">`
      : `<span class="campaign-preview-empty" style="--planet:${html((campaign.appearance ?? DEFAULT_PLANET).ground)}">No image · the map shows a planet placeholder</span>`}</div>
    <div class="editor-row"><label class="editor-file">${uploading ? 'Uploading…' : image ? 'Replace image' : 'Upload image'}
      <input type="file" accept="image/png,image/jpeg,image/webp" data-field="preview-image" ${uploading ? 'disabled' : ''}></label>
      ${button('remove-preview-image', 'Remove image', image && !uploading ? '' : 'disabled')}</div>
    <p class="editor-muted">For example a shot of the planet that shows its biome. Saved as a 16:9 image up to 960 px wide.</p>
    <label class="editor-field">Description (one sentence)<textarea data-field="preview-description" rows="2" maxlength="${MAX_PREVIEW_DESCRIPTION}"
      placeholder="What the player will face on this planet.">${html(description)}</textarea></label>
    ${select('Difficulty', 'preview-difficulty', [['', 'Not rated'], ...DIFFICULTY_NAMES.map((name, i) => [String(i + 1), `${i + 1} · ${name}`] as [string, string])], difficulty ? String(difficulty) : '')}
  </section>`;
}
/** What still stops a campaign from appearing in the game, or '' when it is ready (the full check is publicationIssue). */
function readinessIssue(campaign: Campaign, ordered: (Level | undefined)[]) {
  if (!ordered.length) return 'Add at least one level.';
  const missing = ordered.findIndex(level => !level);
  if (missing >= 0) return `Level ${missing + 1} is missing from the library.`;
  for (const level of ordered as Level[]) { const issue = missionIssue(level); if (issue) return `${level.name}: ${issue}`; }
  return '';
}

/** Campaign.published ("Available in game") and Campaign.rewards (equipment unlocked by winning the campaign). */
function availabilityFields(library: Library, campaign: Campaign, ordered: (Level | undefined)[]) {
  const shown = campaign.published !== false, issue = readinessIssue(campaign, ordered);
  const rewards = UPGRADES.filter(upgrade => Object.hasOwn(CAMPAIGN_PRICES, upgrade.id));
  return `<section class="editor-panel editor-section">
    <h3>Game availability</h3>
    <label class="editor-upgrade"><input type="checkbox" data-field="campaign-available" ${shown ? 'checked' : ''}>Available in game</label>
    <p class="editor-muted">${shown ? 'This campaign appears in campaign selection in the game.' : 'This campaign is hidden from players. Tick Available in game when it is ready.'}</p>
    <fieldset><legend>Completion rewards</legend>
      <p class="editor-muted">Credits added to the player's balance when they win this campaign.</p>
      ${number('Credit reward', 'campaign-credit-reward', campaign.creditReward ?? 0, 0, MAX_CREDIT_REWARD)}
      <p class="editor-muted">Equipment players unlock by winning this campaign (optional).</p>
      ${rewards.map(upgrade => `<label class="editor-upgrade"><input type="checkbox" data-field="campaign-reward-${upgrade.id}" ${campaign.rewards?.includes(upgrade.id as never) ? 'checked' : ''}>${html(upgrade.name)}</label>`).join('')}
    </fieldset>
    ${incomeFields(campaign)}
    <p class="${issue && shown ? 'editor-error' : 'editor-muted'}" role="status">${issue ? `Not ready for players: ${html(issue)}` : shown ? 'Ready for players.' : 'Ready. Tick Available in game to show it to players.'}</p>
  </section>`;
}

/** Campaign.creditsPerHour / recruitsPerHour, shown resolved (campaignRates) so a campaign without them shows the defaults it pays. */
function incomeFields(campaign: Campaign) {
  const rates = campaignRates(campaign), defaulted = campaign.creditsPerHour === undefined || campaign.recruitsPerHour === undefined;
  return `<fieldset><legend>Captured planet income</legend>
      <p class="editor-muted">Paid every whole hour once the player captures this planet. A save keeps the rates in force at capture.${defaulted ? ' Showing defaults: edit to store them.' : ''}</p>
      <div class="editor-fields">${number('Credits per hour', 'campaign-credits-per-hour', rates.creditsPerHour, 0, MAX_CREDITS_PER_HOUR)}
      ${number('Plutonians per hour', 'campaign-recruits-per-hour', rates.recruitsPerHour, 0, MAX_RECRUITS_PER_HOUR)}</div>
    </fieldset>`;
}

export function campaignEditor(library: Library, settings: GameSettings, campaign: Campaign | undefined, preview: Level | undefined, opening: boolean, uploading = false) {
  if (!campaign) return `<div class="editor-heading"><h2>Saved campaigns</h2>${button('new-campaign', '+ New campaign', 'class="primary"')}</div>`;
  const ordered = campaign.levels.map(id => library.levels.find(level => level.id === id)!);
  const available = library.levels.filter(level => !campaign.levels.includes(level.id));
  const issue = !ordered.length ? 'Add a level to begin.' : ordered.some(missionIssue) ? 'Each level needs a valid enemy deployment before playtesting.' : '';
  return `<div class="editor-heading">
    <div><h2 data-campaign-name>${html(campaign.name)}</h2><p class="editor-muted">${ordered.length} ${ordered.length === 1 ? 'level' : 'levels'} · Planet campaign</p></div>
    <div class="editor-row">${select('Saved campaigns', 'active-campaign', library.campaigns.map(item => [item.id, item.name]), campaign.id)}
      ${button('new-campaign', '+ New campaign')}${button('test-campaign', '▶ Playtest campaign', `class="primary" ${issue ? 'disabled' : ''}`)}</div>
    </div><div class="editor-grid campaign-grid">
      <div class="editor-stack">
        <section class="editor-panel editor-section">${nameField('Planet name', 'campaign-name', campaign.name)}</section>
        ${availabilityFields(library, campaign, ordered)}
        ${previewFields(campaign, uploading)}
        ${preview ? `<section class="editor-panel"><div class="editor-section"><div class="editor-row spread">
          <h3>${html(preview.name)}</h3>${button('edit-preview', 'Edit level')}</div>
          <p class="editor-muted">${html(levelBiome(preview).name)} · ${html(archetypeById(preview.terrain)?.name)} · ${enemyCount(preview)} enemies · ${{ fixed: 'Fixed spawn', choice: 'Player chooses spawn', free: 'Player draws spawn zones' }[preview.spawnMode]}</p></div><div data-map></div></section>` : ''}
        <details class="editor-panel" data-detail="opening-army" ${opening ? 'open' : ''}><summary>Opening army <small data-army-count>${campaign.army.count} soldiers</small></summary>
          <div class="editor-section">${armyFields(campaign.army, settings, false)}<p class="editor-muted">After victory, the survivors advance with their equipment, rank increases, and remaining credits.</p></div>
        </details>
        <div>${button('delete-campaign', 'Delete campaign', 'class="danger"')}</div>
      </div><section class="editor-panel">
        <div class="editor-section"><h3>Level order</h3>
          ${available.length ? `<div class="editor-row">${select('Level to add', 'add-level', available.map(item => [item.id, item.name]), '')}${button('add-to-campaign', '+ Add level')}</div>` : ''}
          ${issue ? `<p class="editor-muted">${html(issue)}</p>` : ''}
        </div>
        <ol class="campaign-order">${ordered.map((level, i) => `<li class="${preview?.id === level.id ? 'selected' : ''}">
          <span class="order-number">${String(i+1).padStart(2, '0')}</span>
          ${button('preview-level', `${html(level.name)}<small>${html(levelBiome(level).name)} · ${html(archetypeById(level.terrain)?.name)} · ${enemyCount(level)} enemies</small>`,
            `class="level-link" data-id="${level.id}" aria-pressed="${preview?.id === level.id}"`)}
          <div class="order-controls">
            ${button('move-up', '↑', `data-id="${level.id}" aria-label="Move ${html(level.name)} up" ${i ? '' : 'disabled'}`)}
            ${button('move-down', '↓', `data-id="${level.id}" aria-label="Move ${html(level.name)} down" ${i === ordered.length - 1 ? 'disabled' : ''}`)}
            ${button('remove-from-campaign', '×', `data-id="${level.id}" aria-label="Remove ${html(level.name)} from campaign"`)}
          </div></li>`).join('')}</ol>
      </section></div>`;
}

const profileOptions = (settings: GameSettings): [string, string][] => settings.profiles.map(p => [p.id, `${p.name} (${profileSummary(p)})`]);
export type SettingsTab = 'profiles' | 'ranks' | 'abilities';
const STAT_LABELS = { aim: 'Aim specialty (% per level)', speed: 'Speed specialty (% per level)', health: 'Health specialty (% per level)', rankHealth: 'Health, every soldier (% per rank-up)' } as const;
/** The Game Settings screen. `models` lists [weight file name, label] pairs; '' is the built-in behaviour. */
export function gameSettingsEditor(settings: GameSettings, library: Library, models: [string, string][], tab: SettingsTab, profileId: string) {
  const tabs = `<nav class="editor-row" aria-label="Game settings tabs">
    ${button('settings-tab', 'AI profiles', `data-id="profiles" aria-pressed="${tab === 'profiles'}"`)}
    ${button('settings-tab', 'Player ranks', `data-id="ranks" aria-pressed="${tab === 'ranks'}"`)}
    ${button('settings-tab', 'Activated abilities', `data-id="abilities" aria-pressed="${tab === 'abilities'}"`)}</nav>`;
  const heading = `<div class="editor-heading"><div><h2>Game settings</h2><p class="editor-muted">These apply to every campaign.</p></div>${tabs}</div>
    <section class="editor-panel editor-section"><div class="editor-fields">
      ${select('Mobile control style', 'mobile-control-style', CONTROL_STYLE_OPTIONS, settings.touchControlStyles.mobile)}
      ${select('Desktop control style', 'desktop-control-style', CONTROL_STYLE_OPTIONS, settings.touchControlStyles.desktop)}
      <label class="editor-field"><span>Squad Go orders</span><input type="checkbox" data-field="squad-go-orders"${settings.squadGoOrders !== false ? ' checked' : ''}></label>
      <label class="editor-field" title="Every soldier, walker and vehicle moves at this share of its normal speed. Blank = 100%."><span>Movement speed (%)</span>
        <input type="number" inputmode="decimal" data-field="movement-speed" min="${MIN_MOVEMENT_SPEED * 100}" max="${MAX_MOVEMENT_SPEED * 100}" step="1"
          placeholder="100" value="${settings.movementSpeed !== undefined ? +(settings.movementSpeed * 100).toFixed(4) : ''}"></label>
    </div></section>`;
  if (tab === 'abilities') return `${heading}<section class="editor-panel editor-section">
    <h3>Armory store costs</h3>
    <p class="editor-muted">One-time unlock cost in credits for each ability. Set 0 for a free unlock, or leave blank to use the default.</p>
    <div class="editor-fields">${ARMORY.map(offer => `<label class="editor-field">${UPGRADES.find(upgrade => upgrade.id === offer.id)!.name} (cr)
      <input type="number" inputmode="numeric" data-field="armory-price-${offer.id}"
        min="0" max="${MAX_ARMORY_PRICE}" step="1" placeholder="${offer.price}" value="${settings.armoryPrices?.[offer.id] ?? ''}">
    </label>`).join('')}</div>
  </section><section class="editor-panel editor-section">
    <h3>Just Tap abilities</h3>
    <p class="editor-muted">Radius sets the area and credit cost. Leave a field blank to use the default.</p>
    <div class="editor-fields">${JUST_TAP_ABILITY_FIELDS.map(field => `<label class="editor-field">${field.label}
      <input type="number" inputmode="${field.step === 1 ? 'numeric' : 'decimal'}" data-field="${field.key}"
        min="${field.min}" max="${field.max}" step="${field.step}" placeholder="${field.placeholder}" value="${settings.justTapAbilities?.[field.key] ?? ''}">
    </label>`).join('')}</div>
  </section>`;
  if (tab === 'ranks') {
    const cap = rankCap(settings);
    return `${heading}<section class="editor-panel editor-section"><div class="editor-row spread"><h3>Player ranks</h3>
        <div class="editor-row">${button('add-rank', '+ Rank', cap < MAX_RANKS ? '' : 'disabled')}${button('remove-rank', 'Remove top rank', cap > 1 ? '' : 'disabled')}</div></div>
      <p class="editor-muted">Survivors rise one rank per mission, up to rank ${cap}. Each rank's soldiers follow its AI profile.</p>
      <ol class="rank-list">${settings.ranks.map((rank, i) => `<li><span class="order-number">${String(i+1).padStart(2, '0')}</span>
        <div class="editor-fields">${nameField('Rank name', `rank-name-${i}`, rank.name)}${select('AI profile', `rank-profile-${i}`, profileOptions(settings), rank.profile)}</div></li>`).join('')}</ol>
    </section><section class="editor-panel editor-section">
      <h3>Stat growth per rank</h3>
      <p class="editor-muted">Each soldier is recruited with a random specialty: Aim, Speed or Health. They get its bonus when recruited and again at every rank-up, and every soldier also gains health at each rank-up. Aim tightens the shot spread, Speed raises walking speed, Health raises full HP. Leave blank for the default.</p>
      <div class="editor-fields">${GROWTH_KEYS.map(key => `<label class="editor-field">${STAT_LABELS[key]}
        <input type="number" inputmode="decimal" data-field="stat-growth-${key}" min="0" max="${MAX_STAT_GROWTH * 100}" step="1"
          placeholder="${DEFAULT_STAT_GROWTH[key] * 100}" value="${settings.statGrowth && settings.statGrowth[key] !== DEFAULT_STAT_GROWTH[key] ? +(settings.statGrowth[key] * 100).toFixed(4) : ''}">
      </label>`).join('')}</div>
    </section>`;
  }
  const profile = profileById(settings, profileId), locked = profile.id === BUILT_IN_PROFILE;
  const uses = profileUses(settings, library, profile.id);
  const used = [...uses.ranks, ...uses.levels.map(name => `level “${name}”`)];
  return `${heading}<section class="editor-panel editor-section">
    <div class="editor-row spread"><h3>AI profiles</h3><div class="editor-row">
      ${select('Profile', 'active-profile', settings.profiles.map(p => [p.id, p.name]), profile.id)}${button('new-profile', '+ New profile')}</div></div>
    ${locked ? '<p class="editor-muted">The built-in profile uses the game&#39;s own soldier behaviour. It can&#39;t be changed or deleted.</p>' : `
      <div class="editor-fields">${nameField('Profile name', 'profile-name', profile.name)}
        ${select('Model', 'profile-model', models, profile.model ?? '')}</div>
      <label class="editor-upgrade"><input type="checkbox" data-field="profile-skills" ${profile.skills ? 'checked' : ''} ${profile.model ? '' : 'disabled'}>
        Weapon skills<small>${profile.model ? 'Each soldier uses the skill for every weapon it carries.' : 'Pick a model first.'}</small></label>`}
    <p class="editor-muted" data-profile-uses>${used.length ? `Used by ${html(used.join(', '))}.` : 'Not used by any rank or level.'}</p>
    ${locked ? '' : `<div>${button('delete-profile', 'Delete profile', 'class="danger"')}</div>`}
  </section>`;
}
