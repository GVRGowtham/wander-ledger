import { Flight, Trip, TripStatus } from '../types/models';

const COUNTRY_TZ_OVERRIDE: Record<string, string> = {
  IN: 'IST (+5:30)',
  LK: 'IST (+5:30)',
  NP: 'NPT (+5:45)',
  AE: 'GST (+4)',
  OM: 'GST (+4)',
  QA: 'AST (+3)',
  SA: 'AST (+3)',
  SG: 'SGT (+8)',
  MY: 'MYT (+8)',
  HK: 'HKT (+8)',
  CN: 'CST (+8)',
  TW: 'CST (+8)',
  PH: 'PHT (+8)',
  JP: 'JST (+9)',
  KR: 'KST (+9)',
  TH: 'ICT (+7)',
  VN: 'ICT (+7)',
  GB: 'GMT/BST',
  IE: 'GMT/IST',
  PT: 'WET (+0)',
  CH: 'CET (+1)',
  FR: 'CET (+1)',
  DE: 'CET (+1)',
  IT: 'CET (+1)',
  ES: 'CET (+1)',
  NL: 'CET (+1)',
  BE: 'CET (+1)',
  AT: 'CET (+1)',
  PL: 'CET (+1)',
  CZ: 'CET (+1)',
  SE: 'CET (+1)',
  NO: 'CET (+1)',
  DK: 'CET (+1)',
  GR: 'EET (+2)',
  TR: 'TRT (+3)',
  NZ: 'NZST (+12)',
};

/**
 * Estimates a clean offline timezone badge from bundled airport longitude + optional country code.
 */
export function estimateUtcOffsetLabelFromLng(lng?: number, countryCode?: string): string | undefined {
  const cc = (countryCode || '').trim().toUpperCase();
  if (cc && COUNTRY_TZ_OVERRIDE[cc]) {
    return COUNTRY_TZ_OVERRIDE[cc];
  }
  if (typeof lng !== 'number' || !Number.isFinite(lng)) return undefined;
  const hrs = Math.max(-12, Math.min(14, Math.round(lng / 15)));
  if (hrs === 0) return 'UTC+0';
  return hrs > 0 ? `UTC+${hrs}` : `UTC${hrs}`;
}

/**
 * Computes arrival day offset (+1, +2, -1, or 0) between departure and arrival ISO dates.
 */
export function computeArrivalDayOffset(departureIso?: string, arrivalIso?: string): number {
  const depDate = (departureIso || '').slice(0, 10);
  const arrDate = (arrivalIso || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(depDate) || !/^\d{4}-\d{2}-\d{2}$/.test(arrDate)) {
    return 0;
  }
  const d0 = Date.parse(`${depDate}T00:00:00Z`);
  const d1 = Date.parse(`${arrDate}T00:00:00Z`);
  if (Number.isNaN(d0) || Number.isNaN(d1)) return 0;
  const diff = Math.round((d1 - d0) / 86400000);
  return Math.max(-1, Math.min(3, diff));
}

export function formatDayOffsetBadge(offsetDays: number): string | null {
  if (offsetDays > 0) return `+${offsetDays}d`;
  if (offsetDays < 0) return `${offsetDays}d`;
  return null;
}

export interface LayoverInfo {
  minutes: number;
  label: string;
  hubIata: string;
  severity: 'tight' | 'ok' | 'long';
}

/**
 * Computes layover duration between two consecutive connecting flights at the same airport.
 * Returns null if the legs don't connect at the same hub or lack valid HH:MM timestamps.
 */
export function computeLayoverInfo(
  legA: Pick<Flight, 'destIata' | 'arrivalTime'>,
  legB: Pick<Flight, 'originIata' | 'departureTime'>
): LayoverInfo | null {
  if (
    !legA.destIata ||
    !legB.originIata ||
    legA.destIata.toUpperCase() !== legB.originIata.toUpperCase()
  ) {
    return null;
  }
  if (legA.arrivalTime.length < 16 || legB.departureTime.length < 16) return null;
  const arrHm = legA.arrivalTime.slice(11, 16);
  const depHm = legB.departureTime.slice(11, 16);
  if (arrHm === '00:00' && depHm === '00:00') return null;

  const tA = Date.parse(`${legA.arrivalTime.slice(0, 16)}:00Z`);
  const tB = Date.parse(`${legB.departureTime.slice(0, 16)}:00Z`);
  if (Number.isNaN(tA) || Number.isNaN(tB)) return null;
  const mins = Math.round((tB - tA) / 60000);
  if (mins <= 0 || mins > 24 * 60) return null;

  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const durStr = h > 0 ? (m > 0 ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
  const severity: LayoverInfo['severity'] =
    mins < 75 ? 'tight' : mins >= 360 ? 'long' : 'ok';
  const hub = legA.destIata.toUpperCase();
  const label =
    severity === 'tight'
      ? `⚠️ Tight ${durStr} layover in ${hub}`
      : `⏱️ ${durStr} layover in ${hub}`;

  return { minutes: mins, label, hubIata: hub, severity };
}

const ULTRA_HIGH_CURRENCIES = new Set(['VND', 'IDR', 'KRW']);
const HIGH_CURRENCIES = new Set([
  'JPY',
  'INR',
  'THB',
  'LKR',
  'NPR',
  'PHP',
  'HUF',
  'ISK',
  'TWD',
  'CLP',
  'COP',
  'PKR',
]);

/**
 * Scales Pocket FX quick-amount chips cleanly to match the denomination of the selected currency.
 */
export function getQuickAmountsForCurrency(currencyCode: string): number[] {
  const code = (currencyCode || 'USD').toUpperCase();
  if (ULTRA_HIGH_CURRENCIES.has(code)) {
    return [50000, 100000, 250000, 500000, 1000000];
  }
  if (HIGH_CURRENCIES.has(code)) {
    return [100, 500, 1000, 5000, 10000];
  }
  return [10, 25, 50, 100, 500];
}

export function getDefaultFxAmountForCurrency(currencyCode: string): string {
  const code = (currencyCode || 'USD').toUpperCase();
  if (ULTRA_HIGH_CURRENCIES.has(code)) return '100000';
  if (HIGH_CURRENCIES.has(code)) return '1000';
  return '50';
}

export function formatCompactQuickChip(value: number): string {
  if (value >= 1_000_000) return `${value / 1_000_000}M`;
  if (value >= 10_000) return `${value / 1000}k`;
  return value.toLocaleString();
}

/**
 * Resolves a smart default expense date for Quick Add:
 * - Active trip: today
 * - Past trip: trip's endDate (never stamps today on a trip from 6 months ago!)
 * - Upcoming trip: trip's startDate
 */
export function resolveQuickAddDefaultDate(
  trip: Pick<Trip, 'startDate' | 'endDate'> | null | undefined,
  todayYmd: string
): string {
  if (!trip) return todayYmd;
  if (todayYmd >= trip.startDate && todayYmd <= trip.endDate) {
    return todayYmd;
  }
  if (todayYmd > trip.endDate && /^\d{4}-\d{2}-\d{2}$/.test(trip.endDate)) {
    return trip.endDate;
  }
  if (todayYmd < trip.startDate && /^\d{4}-\d{2}-\d{2}$/.test(trip.startDate)) {
    return trip.startDate;
  }
  return todayYmd;
}

/**
 * Smart default inner tab when opening a trip:
 * - Upcoming -> Plan (packing & places wishlist)
 * - Active -> Bookings (live flights/stays/Today Mode)
 * - Past -> Memories (Polaroid travelogue)
 */
export function computeSmartDefaultTripTab(
  status: TripStatus
): 'memories' | 'bookings' | 'plan' | 'spend' {
  if (status === 'upcoming') return 'plan';
  if (status === 'active') return 'bookings';
  return 'memories';
}

/**
 * Computes your personal share when splitting a bill N ways offline.
 */
export function computeSplitShare(
  billTotalLocal: number,
  splitWays: number
): { myShareLocal: number; splitWays?: number; billTotalLocal?: number } {
  const safeBill = Number.isFinite(billTotalLocal) && billTotalLocal > 0 ? billTotalLocal : 0;
  const ways = Number.isFinite(splitWays) && splitWays > 1 ? Math.min(20, Math.round(splitWays)) : 1;
  if (ways <= 1 || safeBill <= 0) {
    return { myShareLocal: Math.round(safeBill * 100) / 100 };
  }
  const myShareLocal = Math.round((safeBill / ways) * 100) / 100;
  return {
    myShareLocal,
    splitWays: ways,
    billTotalLocal: Math.round(safeBill * 100) / 100,
  };
}
