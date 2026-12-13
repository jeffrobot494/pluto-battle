import type { IncomeClock } from './income.ts';

/** How long to wait for trusted time before deferring settlement (the win and its immediate reward never wait on it). */
const TIME_TIMEOUT_MS = 4000;

/** `promise`, or undefined once TIME_TIMEOUT_MS passes first. The timer is cleared either way. */
async function withTimeout<T>(promise: Promise<T>): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([promise, new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), TIME_TIMEOUT_MS); })]);
  } finally { clearTimeout(timer); }
}

/**
 * RUN host server time (epoch ms). See node_modules/@series-inc/rundot-game-sdk docs TIME.md. Undefined on timeout or
 * error: hosted grants never fall back to the device clock.
 */
export function rundotClock(): IncomeClock {
  return {
    async now() {
      try {
        // RundotGameAPI.requestTimeAsync() → ServerTimeData { serverTime: epoch ms, ... } (SDK 5.36 TIME.md).
        const time = await withTimeout(import('@series-inc/rundot-game-sdk/api').then(({ default: api }) => api.requestTimeAsync()));
        const ms = time?.serverTime;
        // Whole milliseconds: a fractional server time must not leave income unsettleable.
        const whole = typeof ms === 'number' && Number.isFinite(ms) ? Math.floor(ms) : NaN;
        return Number.isSafeInteger(whole) && whole > 0 ? whole : undefined;
      } catch (reason) { console.warn('Trusted time unavailable; income deferred', reason); return undefined; }
    },
  };
}

/**
 * Dev and browser-test builds only: the device clock, shifted by `?income-offset-hours=N` (or window.__incomeOffsetMs)
 * so income can be exercised without waiting. Never used in release or hosted builds.
 */
export function devClock(): IncomeClock {
  const hours = Number(new URLSearchParams(location.search).get('income-offset-hours') ?? 0);
  return {
    async now() {
      const extra = (window as unknown as { __incomeOffsetMs?: number }).__incomeOffsetMs ?? 0;
      return Date.now() + (Number.isFinite(hours) ? hours * 3_600_000 : 0) + extra;
    },
  };
}
