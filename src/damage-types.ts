/** Damage is classified by the weapon, independently of its cosmetic effect. */
export type DamageType = 'laser' | 'ballistic' | 'cannon' | 'explosive' | 'impact';
export type ArmorProfile = Readonly<Record<DamageType, number>>;

export const UNARMORED: ArmorProfile = {
  laser: 1, ballistic: 1, cannon: 1, explosive: 1, impact: 1,
};
/** Fraction of incoming hull damage that penetrates; identical for both factions. */
export const WALKER_ARMOR: ArmorProfile = {
  laser: .15, ballistic: .10, cannon: .75, explosive: 1, impact: 1,
};
/** Thick plate over a slow construction chassis: lasers and bullets barely mark it; rockets and cannons still bite. */
export const DOZER_ARMOR: ArmorProfile = {
  laser: .25, ballistic: .2, cannon: .6, explosive: .7, impact: .5,
};
export const TANK_ARMOR: ArmorProfile = {
  laser: .20, ballistic: .15, cannon: .75, explosive: 1, impact: .5,
};
