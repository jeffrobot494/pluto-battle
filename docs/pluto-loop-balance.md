# Pluto loop · captured-planet income balance (first pass)

Plan §7 D2/D3. **Every number in this document is a tuning proposal for the playtest build, not a decision.** Tune per
planet and record the decision here before any public release.

## What is implemented

| Setting | Proposal | Where |
| --- | --- | --- |
| Credits per captured planet per hour | **10 cr** on all four campaigns | `content/library.json` `creditsPerHour` (editor: Campaigns → Captured planet income) |
| Plutonians per captured planet per hour | **1 recruit** on all four campaigns | `content/library.json` `recruitsPerHour` |
| Default for a campaign without the fields | 10 cr + 1 recruit | `DEFAULT_CREDITS_PER_HOUR` / `DEFAULT_RECRUITS_PER_HOUR` in `src/content.ts` |
| Catch-up cap per absence | **24 hours** per world; older completed hours are consumed and never paid | `INCOME_CATCH_UP_HOURS` in `src/income.ts` |
| Full roster | Recruits beyond `MAX_ARMY` (500) are skipped, credits still pay, `armyFull` is reported; no backlog | `settleIncome` |
| Epsilon IV capture grant | **30 cr** (new; was unset = 0). Exactly one sniper purchase (`CAMPAIGN_PRICES.sniper` = 30) | `content/library.json` `creditReward` |
| Other capture grants | unchanged: Zenovia IV 329, Sectoid Prime 232, Ancient Terra 2,000 | authored |

Settlement pays whole hours only (a partial hour carries over), uses the rates stored at capture, and starts a newly
captured world at its capture time. Only trusted RUN server time is used; without it a capture keeps its win and grant
and the income start waits for the next trusted sync.

## Prices it is measured against (current content and code)

| Item | Price |
| --- | --- |
| Recruit (Armory, level-one rifleman) | 10 cr each (`RECRUIT_PRICE`; `game-settings.json` does not override it) |
| Launch of an owned soldier | free |
| Launch that buys gear at the hatch | shotgun 20, jumpjets 25, sniper 30, rocket 45, truck / walker / dozer 80 |
| Armory abilities | smoke 100, plasma 250, teleport 300, reinforce 350 |
| Kill reward | 1 cr per enemy |
| Mission victory payouts | Zenovia IV 146 / 205 / 309; Sectoid Prime 0 / 0 / 695; Epsilon IV 0; Ancient Terra 0 |
| New player | 100 soldiers, 100 cr |

A recruit is worth its 10 cr Armory price, so at the test rates one captured planet contributes the equivalent of
**about 20 cr per hour** (10 cr + one 10 cr recruit).

## Time away

Paid on return (one settlement). Four planets is the whole current catalog: **40 cr + 4 recruits per hour** before limits.

| Away | 1 planet | 1 planet, cr-equivalent | 4 planets | 4 planets, cr-equivalent | Clipped by the cap (per world) |
| ---: | --- | ---: | --- | ---: | ---: |
| 1 h | 10 cr + 1 | 20 | 40 cr + 4 | 80 | 0 |
| 8 h | 80 cr + 8 | 160 | 320 cr + 32 | 640 | 0 |
| 24 h | 240 cr + 24 | 480 | 960 cr + 96 | 1,920 | 0 |
| 72 h | 240 cr + 24 | 480 | 960 cr + 96 | 1,920 | 48 h (1 planet: 480 cr + 48 recruits forgone; 4 planets: 1,920 cr + 192) |

Reading the table:

- **1 h** with one planet is 10 cr and one recruit (half a shotgun); a small "welcome back", not a reason to wait.
- **8 h** (overnight) with one planet replaces 8 fallen soldiers and buys a rocket and a sniper. With four planets it
  covers a typical Armory ability (smoke 100, plasma 250) and 32 replacements.
- **24 h** with four planets pays 960 cr: about half the Ancient Terra capture grant (2,000), and more than any single
  mission payout (largest 695). This is the strongest argument for lowering late-game rates or the cap if income starts
  to overshadow missions.
- **72 h** pays the same as 24 h: the cap stops long absences from producing a windfall. The forgone hours are shown
  as `clippedHours` and can never be collected by reopening.

## Losses

No measured casualty data was gathered for this pass (behaviour, not balance, was the focus). As an **assumption to
check in the playtest**: a won early mission (Epsilon IV, 15 enemies) loses a handful of soldiers, a Zenovia IV mission
(35–63 enemies) roughly 10–30, and Sectoid Prime / Ancient Terra (100–400 enemies) many more. Measured against that:

- One planet's 24 h income (24 recruits) roughly refills one Zenovia-sized mission's losses.
- Four planets' 24 h income (96 recruits) refills several hard missions, which suggests recruits per hour may need to
  differ by planet (for example higher on the hard worlds whose missions consume soldiers) rather than be flat.

## Time to the 500-soldier cap

From the new player's 100 soldiers, ignoring losses and purchases (400 recruits to go):

| Captured planets | Recruits / h | Continuous hours | Daily check-ins (24 h cap) |
| ---: | ---: | ---: | --- |
| 1 | 1 | 400 h | about 17 days |
| 2 | 2 | 200 h | about 9 days |
| 4 | 4 | 100 h | about 4–5 days |

Once the army is full, recruits stop (no backlog) and only credits continue; the bridge notice says "Army full".

## Open questions to settle before release

1. Flat 10 cr + 1 per planet, or scale by difficulty (Epsilon IV low, Ancient Terra high)?
2. Is a 24 h cap right for a mobile cadence, or should it be shorter (12 h) to reward a second daily visit?
3. Should income ever pay at a full roster in some other form (for example credits instead of skipped recruits)?
4. Epsilon IV's 30 cr capture grant exactly buys one sniper; confirm after the user's second Epsilon IV mission exists.
5. Editorial: the campaign "Last Stand At Zenobia IV" has the planet name "Zenovia IV". Logic uses ids; the spelling is
   flagged for review only and was not changed.
