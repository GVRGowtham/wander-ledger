export type FxRatesMap = Record<string, number>; // Base USD = 1.0
export type FxRateSnapshotsMap = Record<string, FxRatesMap>; // Keyed by YYYY-MM-DD

/**
 * Currencies published daily by the European Central Bank via Frankfurter API
 * (plus USD base). Other currencies in DEFAULT_USD_RATES use bundled reference rates.
 */
export const ECB_LIVE_CURRENCIES: ReadonlySet<string> = new Set([
  'USD',
  'AUD',
  'BGN',
  'BRL',
  'CAD',
  'CHF',
  'CNY',
  'CZK',
  'DKK',
  'EUR',
  'GBP',
  'HKD',
  'HUF',
  'IDR',
  'ILS',
  'INR',
  'ISK',
  'JPY',
  'KRW',
  'MXN',
  'MYR',
  'NOK',
  'NZD',
  'PHP',
  'PLN',
  'RON',
  'SEK',
  'SGD',
  'THB',
  'TRY',
  'ZAR',
]);

export function isLiveEcbCurrency(code: string): boolean {
  return ECB_LIVE_CURRENCIES.has((code || '').trim().toUpperCase());
}

/**
 * Bundled offline fallback exchange rates (relative to 1 USD).
 * Automatically refreshed daily from the free Frankfurter (ECB) API when online.
 */
export const DEFAULT_USD_RATES: FxRatesMap = {
  USD: 1.0,
  EUR: 0.95,
  GBP: 0.79,
  JPY: 149.2,
  INR: 85.4,
  CHF: 0.858,
  PLN: 3.98,
  AUD: 1.52,
  CAD: 1.38,
  SGD: 1.33,
  THB: 34.5,
  AED: 3.67,
  KRW: 1380.0,
  MXN: 19.8,
  NZD: 1.66,
  HKD: 7.78,
  MYR: 4.42,
  IDR: 15800.0,
  VND: 25300.0,
  PHP: 58.2,
  CNY: 7.22,
  TWD: 32.3,
  CZK: 23.4,
  HUF: 375.0,
  SEK: 10.6,
  NOK: 10.9,
  DKK: 6.86,
  TRY: 34.3,
  ISK: 138.0,
  RON: 4.58,
  QAR: 3.64,
  SAR: 3.75,
  OMR: 0.385,
  LKR: 294.0,
  NPR: 134.5,
  MVR: 15.4,
  BRL: 5.75,
  ZAR: 17.9,
  EGP: 49.0,
  MAD: 9.9,
  ILS: 3.72,
};

export function convertCurrency(
  amount: number,
  fromCurrency: string,
  toCurrency: string,
  usdRates: FxRatesMap = DEFAULT_USD_RATES
): { converted: number; rate: number } {
  const from = fromCurrency.toUpperCase();
  const to = toCurrency.toUpperCase();

  if (from === to) {
    return { converted: roundTwo(amount), rate: 1 };
  }

  const fromRate = usdRates[from] ?? DEFAULT_USD_RATES[from] ?? 1;
  const toRate = usdRates[to] ?? DEFAULT_USD_RATES[to] ?? 1;

  // amount in USD = amount / fromRate; amount in target = (amount / fromRate) * toRate
  const rate = toRate / fromRate;
  const converted = roundTwo(amount * rate);
  return { converted, rate: Number(rate.toFixed(6)) };
}

function roundTwo(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Fetches fresh daily European Central Bank rates via the free, open-source Frankfurter API.
 * Gracefully falls back to cached/bundled rates when offline.
 */
export async function fetchLatestUsdRates(): Promise<{
  rates: FxRatesMap;
  source: 'live' | 'fallback';
  updatedAt: string;
}> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const res = await fetch('https://api.frankfurter.app/latest?from=USD', {
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { rates?: Record<string, number>; date?: string };
    if (data?.rates) {
      return {
        rates: { ...DEFAULT_USD_RATES, USD: 1.0, ...data.rates },
        source: 'live',
        updatedAt: data.date ?? new Date().toISOString().slice(0, 10),
      };
    }
  } catch {
    // Offline or timeout — silently return bundled fallback
  }

  return {
    rates: { ...DEFAULT_USD_RATES },
    source: 'fallback',
    updatedAt: new Date().toISOString().slice(0, 10),
  };
}

/**
 * Fetches historical European Central Bank rates for a specific past date (YYYY-MM-DD)
 * via the free Frankfurter API (weekends/holidays automatically snap to the prior business day).
 * Returns null if offline, timed out, or if dateYmd is invalid/in the future.
 */
export async function fetchHistoricalUsdRates(dateYmd: string): Promise<{
  rates: FxRatesMap;
  effectiveDate: string;
  source: 'live';
} | null> {
  const clean = (dateYmd || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return null;
  if (clean < '1999-01-04') return null;

  const today = new Date().toISOString().slice(0, 10);
  if (clean > today) return null;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5500);
    const url =
      clean === today
        ? 'https://api.frankfurter.app/latest?from=USD'
        : `https://api.frankfurter.app/${clean}?from=USD`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeout);

    if (!res.ok) return null;
    const data = (await res.json()) as { rates?: Record<string, number>; date?: string };
    if (data?.rates) {
      return {
        rates: { ...DEFAULT_USD_RATES, USD: 1.0, ...data.rates },
        effectiveDate: data.date ?? clean,
        source: 'live',
      };
    }
  } catch {
    // Offline or timeout — caller keeps fallback/cached rates
  }
  return null;
}
