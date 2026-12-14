import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { CampaignStore, memoryCampaignStorage } from '../src/campaign-storage.ts';
import { decodeCampaign } from '../src/campaign.ts';
import { parseLibrary } from '../src/content.ts';
import { CreditsAlreadyConsumed, type CreditShop } from '../src/credit-shop.ts';
import { FrontendController, type FrontendSessions } from '../src/frontend-controller.ts';
import { defaultGameSettings } from '../src/game-settings.ts';

const content = {
  library: parseLibrary(readFileSync(new URL('./fixtures/campaign-library.json', import.meta.url), 'utf8')),
  settings: defaultGameSettings(),
};
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

/** A fake RUN shop: `purchase` grants its pack to `server`; `consume` is idempotent per reference, like the server. */
function fakeShop(options: { cancel?: boolean; failConsume?: number } = {}) {
  const grants: Record<string, number> = { credits_500: 500, credits_5000: 5000 };
  const consumed = new Set<string>();
  let failures = options.failConsume ?? 0;
  const shop = {
    server: 0, purchases: 0,
    async purchase(itemId) { shop.purchases++; if (options.cancel) return false; shop.server += grants[itemId]; return true; },
    async owed() { return shop.server; },
    async consume(amount, referenceId) {
      if (failures > 0) { failures--; throw new Error('network'); }
      if (consumed.has(referenceId)) return;
      if (shop.server < amount) throw new CreditsAlreadyConsumed('Insufficient quantity');
      shop.server -= amount; consumed.add(referenceId);
    },
  } satisfies CreditShop & { server: number; purchases: number };
  return shop;
}
async function fixture(shop?: CreditShop, screen: 'armory' | 'income' = 'armory') {
  const store = await CampaignStore.open(memoryCampaignStorage(), content);
  const sessions: FrontendSessions = { async mission() {}, async simulator() {}, close() {} };
  let ids = 0;
  const controller = new FrontendController(content, store, sessions,
    { view() {}, event() {}, checkpoint() {}, describePlayer() {} }, () => `ref-${++ids}`, shop);
  controller.start();
  await controller.navigate(screen);
  await settle();
  return { controller, store };
}

test('buying a credit pack adds its credits once and consumes the server entitlement', async () => {
  const shop = fakeShop();
  const { controller, store } = await fixture(shop);
  const before = store.save.army.credits;
  await controller.buyCredits('credits_500');
  assert.equal(controller.state.error, undefined);
  assert.equal(store.save.army.credits, before + 500);
  assert.equal(store.save.creditClaim, undefined);
  assert.equal(shop.server, 0);
  await controller.buyCredits('credits_5000');
  assert.equal(store.save.army.credits, before + 5500);
});

test('a cancelled checkout changes nothing', async () => {
  const shop = fakeShop({ cancel: true });
  const { controller, store } = await fixture(shop);
  const before = JSON.stringify(store.save);
  await controller.buyCredits('credits_500');
  assert.equal(controller.state.error, undefined);
  assert.equal(JSON.stringify(store.save), before);
});

test('the Income shop finishes an interrupted Armory checkout without adding credits twice', async () => {
  const shop = fakeShop({ failConsume: 1 });
  const { controller, store } = await fixture(shop);
  const before = store.save.army.credits;
  await controller.buyCredits('credits_500');
  assert.ok(controller.state.error);
  assert.equal(store.save.army.credits, before + 500, 'credits are saved before the server consume');
  assert.deepEqual(store.save.creditClaim, { referenceId: 'ref-1', amount: 500 });
  await controller.navigate('campaign');
  await controller.navigate('income');
  await settle(); await settle();
  assert.equal(store.save.creditClaim, undefined);
  assert.equal(store.save.army.credits, before + 500);
  assert.equal(shop.server, 0);
});

test('credits bought before a reload are collected when the Armory opens', async () => {
  const shop = fakeShop();
  shop.server = 5000;
  const { store } = await fixture(shop);
  await settle();
  assert.equal(store.save.army.credits, decodeCampaign(null, content.settings).army.credits + 5000);
  assert.equal(shop.server, 0);
});

test('Income uses the same checkout and returns to its caller', async () => {
  const shop = fakeShop();
  const { controller, store } = await fixture(shop, 'income');
  const before = store.save.army.credits;
  await controller.buyCredits('credits_5000');
  assert.equal(store.save.army.credits, before + 5000);
  assert.equal(shop.server, 0);
  assert.equal(await controller.back(), 'back');
  assert.equal(controller.state.screen, 'home');
});

test('without the RUN shop the Income packs are refused', async () => {
  const { controller, store } = await fixture(undefined, 'income');
  const before = store.save.army.credits;
  assert.equal(controller.canBuyCredits, false);
  await controller.buyCredits('credits_500');
  assert.match(controller.state.error ?? '', /RUN app/);
  assert.equal(store.save.army.credits, before);
});
