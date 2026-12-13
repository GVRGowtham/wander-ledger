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

/**
 * Normalizes a flight terminal value into a clean compact badge (e.g. "T1", "T2A").
 * Prevents double-T bugs like "TT1" when stored terminal already starts with "T" or "Terminal".
 */
export function formatTerminalBadge(terminal?: string | null): string | null {
  const raw = (terminal ?? '').trim();
  if (!raw) return null;
  const stripped = raw.replace(/^terminal\s*/i, '').replace(/^t(?=\d)/i, '').trim();
  if (!stripped) return null;
  return `T${stripped.toUpperCase()}`;
}

/**
 * Formats a compact, human-readable date range ("Dec 12 – Dec 17, 2026" or "Dec 12 – 17")
 * from ISO YYYY-MM-DD strings. Falls back gracefully if dates are missing/invalid.
 */
export function formatHumanDateRange(
  startYmd?: string | null,
  endYmd?: string | null,
  includeYear = false
): string {
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const parse = (ymd?: string | null) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec((ymd || '').trim());
    if (!m) return null;
    const year = Number(m[1]);
    const month = Number(m[2]) - 1;
    const day = Number(m[3]);
    if (month < 0 || month > 11 || day < 1 || day > 31) return null;
    return { year, month, day, monthLabel: MONTHS[month] };
  };
  const s = parse(startYmd);
  const e = parse(endYmd);
  if (!s && !e) return '';
  if (s && !e) return `${s.monthLabel} ${s.day}${includeYear ? `, ${s.year}` : ''}`;
  if (!s && e) return `${e.monthLabel} ${e.day}${includeYear ? `, ${e.year}` : ''}`;
  if (!s || !e) return '';

  if (s.year === e.year && s.month === e.month && s.day === e.day) {
    return `${s.monthLabel} ${s.day}${includeYear ? `, ${s.year}` : ''}`;
  }
  if (s.year === e.year && s.month === e.month) {
    return `${s.monthLabel} ${s.day} – ${e.day}${includeYear ? `, ${s.year}` : ''}`;
  }
  if (s.year === e.year) {
    return `${s.monthLabel} ${s.day} – ${e.monthLabel} ${e.day}${includeYear ? `, ${s.year}` : ''}`;
  }
  return `${s.monthLabel} ${s.day}, ${s.year} – ${e.monthLabel} ${e.day}, ${e.year}`;
}

export function formatHumanMonthYear(ymd?: string | null): string {
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const m = /^(\d{4})-(\d{2})/.exec((ymd || '').trim());
  if (!m) return (ymd || '').slice(0, 7);
  const monthIdx = Number(m[2]) - 1;
  if (monthIdx < 0 || monthIdx > 11) return (ymd || '').slice(0, 7);
  return `${MONTHS[monthIdx]} ${m[1]}`;
}

export interface QuickAddLocaleExamples {
  placeholder: string;
  merchantPlaceholder: string;
  examples: string[];
}

/**
 * Returns currency- and locale-appropriate natural-language Quick Add examples
 * so USD/EUR/GBP/JPY travelers never see hardcoded Indian UPI/petrol samples.
 */
export function getQuickAddExamplesForCurrency(currencyCode?: string): QuickAddLocaleExamples {
  const code = (currencyCode || 'USD').toUpperCase();
  switch (code) {
    case 'INR':
      return {
        placeholder: 'e.g. 450 coffee at Blue Tokai on UPI',
        merchantPlaceholder: 'e.g. Blue Tokai Cafe',
        examples: [
          '450 coffee at Blue Tokai on UPI',
          '1800 fuel yesterday via Card',
          '1200 dinner split 2 ways',
          '350 airport cab cash',
        ],
      };
    case 'EUR':
      return {
        placeholder: 'e.g. 16 EUR lunch at Cafe Central on Card',
        merchantPlaceholder: 'e.g. Cafe Central',
        examples: [
          '16 EUR lunch at Cafe Central on Card',
          '32 EUR train ticket yesterday',
          '48 EUR dinner split 2 ways',
          '18 EUR museum ticket cash',
        ],
      };
    case 'GBP':
      return {
        placeholder: 'e.g. 12 GBP coffee & pastry on Card',
        merchantPlaceholder: 'e.g. Pret A Manger',
        examples: [
          '12 GBP coffee & pastry on Card',
          '28 GBP rail ticket yesterday',
          '54 GBP dinner split 2 ways',
          '20 GBP taxi cash',
        ],
      };
    case 'CHF':
      return {
        placeholder: 'e.g. 18 CHF coffee in Lucerne on Card',
        merchantPlaceholder: 'e.g. Cafe Heini',
        examples: [
          '18 CHF coffee in Lucerne on Card',
          '46 CHF train ticket yesterday',
          '68 CHF fondue dinner split 2 ways',
          '22 CHF cable car cash',
        ],
      };
    case 'JPY':
      return {
        placeholder: 'e.g. 1200 JPY ramen in Kyoto cash',
        merchantPlaceholder: 'e.g. Ichiran Ramen',
        examples: [
          '1200 JPY ramen in Kyoto cash',
          '2400 JPY Shinkansen snack on Card',
          '5600 JPY izakaya split 2 ways',
          '800 JPY temple entry cash',
        ],
      };
    case 'USD':
    default:
      return {
        placeholder:
          code === 'USD'
            ? 'e.g. $14 coffee at Blue Bottle on Card'
            : `e.g. 25 ${code} lunch at local cafe on Card`,
        merchantPlaceholder: 'e.g. Blue Bottle Coffee',
        examples:
          code === 'USD'
            ? [
                '$14 coffee at Blue Bottle on Card',
                '$42 gas yesterday via Card',
                '$64 dinner split 2 ways',
                '$28 airport cab cash',
              ]
            : [
                `25 ${code} lunch at local cafe on Card`,
                `45 ${code} fuel yesterday via Card`,
                `80 ${code} dinner split 2 ways`,
                `20 ${code} taxi cash`,
              ],
      };
  }
}

/**
 * Formats a mode-accurate leg summary badge for Studio trip cards
 * (never renders an airplane icon for a car/train-only trip).
 */
export function formatStudioLegBadge(
  flightsCount: number,
  transports: Array<{ mode?: string }>
): string {
  const parts: string[] = [];
  if (flightsCount > 0) parts.push(`✈️ ${flightsCount}`);
  let railBus = 0;
  let car = 0;
  let ferry = 0;
  for (const t of transports) {
    if (t.mode === 'own_car' || t.mode === 'rental_car') car += 1;
    else if (t.mode === 'ferry') ferry += 1;
    else railBus += 1;
  }
  if (railBus > 0) parts.push(`🚆 ${railBus}`);
  if (car > 0) parts.push(`🚗 ${car}`);
  if (ferry > 0) parts.push(`⛴️ ${ferry}`);
  return parts.join(' · ');
}

export interface MapLabelCandidate {
  id: string;
  x: number;
  y: number;
  text: string;
  priority?: number;
}

/**
 * Greedy 2D viewBox-space label collision filter for WorldMapSvg.
 * Prevents nearby city labels (e.g. Lucerne + Milan at world zoom) from overlapping,
 * while revealing all labels cleanly as zoom increases (smaller `inv`).
 */
export function filterCollidingMapLabels<T extends MapLabelCandidate>(
  candidates: T[],
  inv: number,
  fontSizeBase = 8.0
): T[] {
  const sorted = [...candidates].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  const placed: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  const kept: T[] = [];
  const charW = fontSizeBase * 0.56 * inv;
  const labelH = fontSizeBase * 1.25 * inv;
  const padX = 2.5 * inv;
  const padY = 1.8 * inv;

  for (const item of sorted) {
    const clean = (item.text || '').trim();
    if (!clean) continue;
    const halfW = (clean.length * charW) / 2 + padX;
    const box = {
      x1: item.x - halfW,
      x2: item.x + halfW,
      y1: item.y - labelH - padY,
      y2: item.y + padY,
    };
    const collides = placed.some(
      (b) => !(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2)
    );
    if (!collides) {
      placed.push(box);
      kept.push(item);
    }
  }
  return kept;
}

