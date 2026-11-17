export const JUST_TAP = {
  deploymentCount: 5,
  upgradeTargetCount: 3,
  abilityRadius: 5,
  reinforcementCount: 25,
} as const;

export const JUST_TAP_DEPLOY_HINT = `Tap open ground to place up to ${JUST_TAP.deploymentCount} soldiers.`;
