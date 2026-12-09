import { castRadius, type AbilityId } from './abilities.ts';
import { TUNING } from './tuning.ts';

export const JUST_TAP = {
  deploymentCount: 5,
  upgradeTargetCount: 3,
  abilityRadius: 5,
  reinforcementCount: 25,
} as const;

export const JUST_TAP_DEPLOY_HINT = `Tap open ground to place up to ${JUST_TAP.deploymentCount} soldiers.`;

type AbilitySettingKey = `${Exclude<AbilityId, 'plasma'>}Radius` | 'plasmaDamage' | 'smokeDuration' | 'reinforceCount';
export type JustTapAbilitySettings = Partial<Record<AbilitySettingKey, number>>;
interface AbilitySettingField {
  key: AbilitySettingKey; label: string; min: number; max: number; step: number; placeholder: string;
}

function radiusField(ability: Exclude<AbilityId, 'plasma'>, name: string): AbilitySettingField {
  return { key: `${ability}Radius`, label: `${name} radius (u)`, min: .5, max: 50, step: .1, placeholder: String(JUST_TAP.abilityRadius) };
}
function tuningField(key: 'plasmaDamage' | 'smokeDuration'): AbilitySettingField {
  const { label, unit, min, max, step } = TUNING.find(field => field.key === key)!;
  return { key, label: `${label} (${unit})`, min, max, step, placeholder: 'Tuning default' };
}
export const JUST_TAP_ABILITY_FIELDS: readonly AbilitySettingField[] = [
  tuningField('plasmaDamage'),
  radiusField('smoke', 'Smoke'), tuningField('smokeDuration'),
  radiusField('reinforce', 'Reinforcement'),
  { key: 'reinforceCount', label: 'Reinforcement soldiers', min: 1, max: JUST_TAP.reinforcementCount, step: 1, placeholder: String(JUST_TAP.reinforcementCount) },
  radiusField('teleport', 'Teleport'),
];

export function validJustTapAbilityValue(field: AbilitySettingField, value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= field.min && value <= field.max
    && (field.step !== 1 || Number.isInteger(value));
}

/** Plasma's targeting circle is fixed (PLASMA.targetRadius); the other abilities use their configured radius. */
export const justTapAbilityRadius = (ability: AbilityId, settings?: JustTapAbilitySettings) =>
  ability === 'plasma' ? castRadius(ability, 0) : settings?.[`${ability}Radius`] ?? JUST_TAP.abilityRadius;
