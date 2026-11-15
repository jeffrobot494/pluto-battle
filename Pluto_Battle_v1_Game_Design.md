# Pluto Battle v1 Game Design

## 1. Game overview

Pluto Battle is a portrait mobile auto-battler set in the far future. The Plutonians, descendants of humans exiled to Pluto, are building an empire by conquering planets. The player chooses a campaign, deploys their army, and buys upgrades while soldiers fight on their own. Each level is a tactical puzzle. Players can try different deployments and purchases, compare the results with what they hoped to achieve, and decide when to advance. Surviving soldiers carry their gear forward and become better fighters as they survive campaigns.

## 2. Title and campaign selection

The title screen leads to Campaign Select. A campaign usually covers one planet and consists of three to five levels played in sequence. Campaigns vary in difficulty, and the player can tackle available campaigns in any order. Each level can be retried until its result is accepted. A completed campaign cannot be replayed.

## 3. Starting a campaign

Each campaign defines a minimum starting troop count and a starting credit amount. The player brings the surviving soldiers from their previous campaign and receives enough new recruits to reach the minimum. If the existing army already exceeds the minimum, the player brings the whole army.

New recruits use **AI model v2**. Returning soldiers retain their AI versions, weapons, and surviving trucks. Unspent credits carry over. The interaction between carried credits and the campaign's starting credit amount is an open economy rule.

## 4. Deployment and blessing

The player may deploy any number of soldiers into a level, up to their entire army. Some levels let the player choose starting positions and split the army into groups. Other levels prescribe one or more starting positions. 

On the Deploy screen, a priest offers the church's blessing in exchange for a **300-bit donation**. For that battle, the first shot that hits each friendly soldier deals zero damage. Each soldier has their own protection, so a hit on one soldier leaves everyone else's protection available. The blessing stays active if the player leaves and resumes deployment. It expires after the battle. It persists across retries, but expires once the player accepts the results of a battle.

## 5. Battle and purchases

Soldiers fight autonomously. During battle, the player's only action is buying upgrades and using their activated abilities. Each enemy kill pays a small credit reward, and each level victory pays a larger lump sum. A narrow win should leave the player enough buying power to make a meaningful purchase in the next fight.

A soldier who receives a new weapon keeps their previous weapons. The existing soldier AI switches between them as circumstances change. Trucks carry up to **three soldiers**. Occupants keep their infantry weapons and can survive the truck's destruction. The game already handles weapon switching and truck occupants.

Shop options unlock cumulatively based on total campaign victories, regardless of which planets the player beats.

| Campaigns beaten | Purchase option added |
| --- | --- |
| 0 | Sniper rifle |
| 1 | Shotgun |
| 2 | Rocket launcher |
| 3 | Truck |

## 6. Attempt outcomes

The objective in every v1 level is to destroy all enemies.

| Battle outcome | Result |
| --- | --- |
| All enemies are destroyed and at least one friendly soldier survives | Win the attempt. The player can retry or accept the result. |
| Both sides lose their last soldier in the same combat resolution before the final level | Lose the attempt. Retry the level. |
| Both sides lose their last soldier in the same combat resolution on the final level | Win the attempt with zero survivors. Accepting it completes the campaign. |
| All friendly soldiers die while enemies remain | Lose the attempt. Retry the level. |

Casualties and equipment losses become permanent when the player accepts the result. A dead soldier's weapons are lost with them at that point.

## 7. Post-Battle, retry, and progression

The Post-Battle screen gives the player a detailed account of the fight.

- Who survived and who died.
- How many kills each soldier earned.
- Credits earned from kills and the level victory payout, where applicable.
- How much the player spent and which upgrades they bought.
- Weapons and trucks retained or lost.

**Retry Level** is available after every attempt, including wins, with unlimited tries. It returns the player to Deploy for the same level with the roster, health, weapons, trucks, and credit balance they had at the start of that level. Attempt-specific losses, purchases, kill rewards, and victory payouts are discarded. The player can change their placements where the level allows it.

**Continue** is available after a win. It saves the result of the current attempt, including casualties, surviving gear, and the remaining credit balance after purchases and rewards. Soldiers who survive heal to full for the next level, then the player goes to that level's Deploy screen. A loss offers Retry Level. Once the player continues, the accepted level is complete.

## 8. Campaign victory

After the player accepts a win on the final level, show a larger, celebratory campaign victory screen. Include campaign-wide battle and spending totals, survivors and casualties, promotions, and any newly unlocked purchase option. Then return to Campaign Select.

Each surviving soldier advances one AI version after a campaign victory, from **v2 to v3** or **v3 to v4**. Player soldiers cap at v4. An accepted final-level mutual wipe earns the campaign victory and counts toward shop unlocks, with zero soldiers to promote.

## 9. Planet identity and content authoring

Each planet has one environment palette and one enemy palette. Environmental objects also have planet-specific designs, so scenery changes in shape or appearance from one planet to the next.

Enemy AI and weapon loadouts are authored in the **level editor**. The easiest campaigns use Built-in AI. The hardest campaigns can use models **v3–v5**. Enemy loadouts are set alongside their AI.

The **campaign editor** defines the campaign's ordered levels, starting troop minimum, starting credits, and the editable shop unlock progression. Levels define whether deployment uses player-selected positions or prescribed starting spots.

## 10. Closed design and tuning decisions

- **Credits across campaigns.** A new campaign's starting credits are added to the carried balance.
- **Blessing damage sources.** The agreed effect covers the first shot that hits each soldier. Rocket splash is counted.
- **Blessing on retry.** The donation and blessing covers all attempts at the level.

## 11. progression

The player starts with no upgrades and no activated abilities, and their soldiers are rank 1 and use the Basic AI. 
Equipment upgrades (sniper rifle, shotgun, rocket launcher, truck) are unlocked at the end of a campaign. From the campaign select screen, the player can see each campaign and see what the reward is. 
Activated Abilities are unlocked in between missions with credits. These are Plasma Barrage, Smokescreen, Reinforments, and Teleportation.
When a soldier survives a campaign, they advance in rank. Each new rank grants a smarter AI model. 