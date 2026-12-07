import { readSetting, writeSetting } from './settings-store.ts';

/**
 * Credit packs sold for real money through the RUN shop. Each `itemId` and grant must match an item in
 * `rundot/shop.config.json`, which pins it to a platform price tier; `price` is only the label shown in the Armory.
 */
export const CREDIT_PACKS = [
  { itemId: 'credits_500', credits: 500, price: '$0.99' },
  { itemId: 'credits_5000', credits: 5000, price: '$4.99' },
] as const;
export type CreditPackId = typeof CREDIT_PACKS[number]['itemId'];
/** The consumable entitlement every pack grants. The game consumes it into `army.credits`. */
export const CREDITS_ENTITLEMENT = 'credits';

/** The platform side of buying credits. FrontendController owns moving them into the save. */
export interface CreditShop {
  /** Runs checkout. Resolves true when the order completed, false when the player closed it. */
  purchase(itemId: CreditPackId): Promise<boolean>;
  /** Purchased credits the server holds that the game has not consumed yet. */
  owed(): Promise<number>;
  /** Consumes credits on the server. Idempotent for a given `referenceId`. */
  consume(amount: number, referenceId: string): Promise<void>;
}

/** Thrown by `consume` when the server holds fewer credits than asked, e.g. an earlier consume already landed. */
export class CreditsAlreadyConsumed extends Error {}

/** One idempotency key per intended purchase, kept across reloads until the order resolves (SHOP.md: reuse it on retry). */
export const PURCHASE_KEYS = 'pluto-battle-purchase-keys-v1';
function keys(): Partial<Record<CreditPackId, string>> {
  try { return JSON.parse(readSetting(PURCHASE_KEYS) ?? '{}') ?? {}; } catch { return {}; }
}
function setKey(itemId: CreditPackId, key: string | undefined) {
  const next = keys();
  if (key) next[itemId] = key; else delete next[itemId];
  writeSetting(PURCHASE_KEYS, JSON.stringify(next));
}
const code = (error: unknown) => {
  const value = error as { code?: unknown; message?: unknown } | null;
  return `${value?.code ?? ''} ${value?.message ?? ''}`.toLowerCase();
};

/** The RUN SDK shop. Only usable inside the RUN host. */
export async function rundotCreditShop(): Promise<CreditShop> {
  const { default: api } = await import('@series-inc/rundot-game-sdk/api');
  return {
    async purchase(itemId) {
      const key = keys()[itemId] ?? crypto.randomUUID();
      setKey(itemId, key);
      const attempt = () => api.shop.purchase(itemId, key);
      try {
        let result;
        try { result = await attempt(); }
        catch (error) {
          if (!code(error).includes('stale')) throw error;
          await api.shop.getCatalog(); result = await attempt();
        }
        setKey(itemId, undefined);
        return result.success;
      } catch (error) {
        const reason = code(error);
        if (reason.includes('user_cancelled')) { setKey(itemId, undefined); return false; }
        if (reason.includes('direct-purchase-unavailable')) { setKey(itemId, undefined); throw new Error('Purchases are not available on this device.'); }
        // Pending or unknown: the charge may have landed, so the key stays for the retry.
        if (reason.includes('direct-purchase-pending')) throw new Error('Your purchase is still being confirmed. Try again in a moment.');
        console.warn('Credit purchase failed', error);
        throw new Error('The purchase could not be completed. Try again in a moment.');
      }
    },
    owed: () => api.entitlements.getQuantity(CREDITS_ENTITLEMENT),
    async consume(amount, referenceId) {
      try { await api.entitlements.consumeEntitlement(CREDITS_ENTITLEMENT, amount, undefined, 'Added to campaign credits', referenceId); }
      catch (error) {
        const reason = code(error);
        if (reason.includes('insufficient quantity') || reason.includes('entitlement not found')) throw new CreditsAlreadyConsumed(String(error));
        throw error;
      }
    },
  };
}
