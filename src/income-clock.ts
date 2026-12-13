import type { IncomeClock } from './income.ts';

/** How long to wait for trusted time before deferring settlement (the win and its immediate reward never wait on it). */
const TIME_TIMEOUT_MS = 4000;

const withTimeout = <T>(promise: Promise<T>) => Promise.race([promise,
  new Promise<undefined>(resolve => setTimeout(() => resolve(undefined), TIME_TIMEOUT_MS))]);

/**
 * RUN host server time (epoch ms). See node_modules/@series-inc/rundot-game-sdk docs TIME.md. Undefined on timeout or
 * error: hosted grants never fall back to the device clock.
 */
export function rundotClock(): IncomeClock {
  return {
    async now() {
      try {
        const { default: api } = await import('@series-inc/rundot-game-sdk/api');
        const time = await withTimeout(api.requestTimeAsync());
        const ms = time?.serverTime;
        return typeof ms === 'number' && Number.isSafeInteger(ms) && ms > 0 ? ms : undefined;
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
