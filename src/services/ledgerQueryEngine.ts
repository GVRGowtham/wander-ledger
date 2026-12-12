import { resolveTripFallbackCountries } from '../db/airportsData';
import { formatDistance, milesToKm } from './distanceUtils';
import { FxRateSnapshotsMap } from './fxService';
import {
  AnswerDisplayMode,
  EMPTY_CONVERSATION_CONTEXT,
  LedgerConversationContext,
  LedgerQueryPlan,
  RichQueryIntent,
} from './ledgerChatTypes';
import {
  detectPaymentMethodFromText,
  formatPaymentMethodBadge,
  matchesPaymentMethodFilter,
} from './paymentMethods';
import { convertAmountToPreferred, resolveItemFxRateDate } from './spendCurrencyUtils';
import {
  CountryStamp,
  deriveGlobalTravelGeography,
  GlobalTravelGeography,
  TransitHubSummary,
} from './travelGeography';
import { formatMoney } from '../theme/tokens';
import {
  DistanceUnit,
  Expense,
  ExpenseCategory,
  Flight,
  Memory,
  PackingItem,
  Stay,
  TransportLeg,
  Trip,
  TripPlanPlace,
  TripStop,
  VaultDocument,
} from '../types/models';
import {
  executeOfflineFxQuery,
  executePackingQuery,
  executePlanPlacesQuery,
  executeTransportTelemetryQuery,
  executeTripCaptionQuery,
  executeVaultInfoQuery,
  parseFxConversionFromText,
} from './ledgerExtendedService';

export interface LedgerQueryDataset {
  trips: Trip[];
  expenses: Expense[];
  flights: Flight[];
  transports: TransportLeg[];
  stops: TripStop[];
  stays: Stay[];
  memories: Memory[];
  planPlaces?: TripPlanPlace[];
  packingItems?: PackingItem[];
  vaultDocs?: VaultDocument[];
  fxRates: Record<string, number>;
  fxSnapshots?: FxRateSnapshotsMap;
  homeCurrency: string;
  distanceUnit: DistanceUnit;
}

export interface LedgerMetricPill {
  label: string;
  value: string;
}

export interface MatchedExpenseHit {
  expense: Expense;
  tripTitle: string;
  homeValue: number;
  ocrSnippet?: string;
}

export interface MatchedTripComparison {
  trip: Trip;
  totalSpentHome: number;
  expenseCount: number;
  days: number;
  distanceLabel: string;
  topCategory?: { category: ExpenseCategory; amountHome: number };
}

export interface DaySpendPoint {
  date: string;
  amountHome: number;
  count: number;
}

export type LedgerAnswerKind =
  | 'geography'
  | 'trips_overview'
  | 'spend_total'
  | 'budget_check'
  | 'daily_average'
  | 'day_breakdown'
  | 'category_compare'
  | 'threshold_filter'
  | 'superlative'
  | 'compare'
  | 'receipt_search'
  | 'flights_distance'
  | 'stays'
  | 'memories'
  | 'summary'
  | 'plan_places'
  | 'packing_status'
  | 'transport_telemetry'
  | 'vault_info'
  | 'fx_convert'
  | 'trip_caption'
  | 'open_qa'
  | 'empty';

export interface LedgerAnswer {
  kind: LedgerAnswerKind;
  /** Controls which compact visual attachment (if any) renders below the assistant's chat reply. */
  displayMode: AnswerDisplayMode;
  headline: string;
  subline: string;
  metrics: LedgerMetricPill[];
  categoryBreakdown: Array<{
    category: ExpenseCategory;
    amountHome: number;
    count: number;
  }>;
  dayBreakdown?: DaySpendPoint[];
  matchedCountries?: CountryStamp[];
  matchedTransitHubs?: TransitHubSummary[];
  matchedExpenses: MatchedExpenseHit[];
  matchedTrips: Trip[];
  matchedStays: Array<{ stay: Stay; tripTitle: string; homeCost: number }>;
  matchedFlights: Array<{ flight: Flight; tripTitle: string }>;
  matchedMemories: Array<{ memory: Memory; tripTitle: string }>;
  matchedPlaces?: Array<{ place: TripPlanPlace; tripTitle: string; mapsUrl: string }>;
  matchedPacking?: Array<{ item: PackingItem; tripTitle: string }>;
  matchedVaultDocs?: Array<{
    doc: VaultDocument;
    tripTitle: string;
    expiryLabel: string;
    severity: 'expired' | 'soon' | 'ok' | 'none';
  }>;
  fxConversion?: {
    amount: number;
    from: string;
    to: string;
    converted: number;
    rate: number;
    isLiveEcb: boolean;
  };
  comparison?: MatchedTripComparison[];
  /** Compact, 100% verified text facts strictly scoped to the question asked (zero unrelated noise). */
  factSummaryForAi: string;
  /** Compact chronological trip story / dossier (populated ONLY when open-ended or recap context is needed). */
  tripDossier?: string;
  /** True when the user explicitly asked for a summary/recap or open-ended answer. */
  prefersAiSummary: boolean;
}

export interface LedgerPlanExecutionResult {
  answer: LedgerAnswer;
  nextContext: LedgerConversationContext;
  followUpChips: string[];
  appliedFilterTags: string[];
  deterministicReply: string;
}

export const CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  dining: 'Food & Drink',
  fuel: 'Fuel & Tolls',
  lodging: 'Stays',
  flights: 'Flights',
  transit: 'Transit',
  activities: 'Activities',
  shopping: 'Shopping',
  other: 'Other',
};

const CATEGORY_ALIASES: Record<ExpenseCategory, string[]> = {
  dining: [
    'food',
    'dining',
    'meal',
    'meals',
    'eat',
    'eating',
    'ate',
    'restaurant',
    'restaurants',
    'cafe',
    'coffee',
    'tea',
    'breakfast',
    'lunch',
    'dinner',
    'snack',
    'snacks',
    'drink',
    'drinks',
    'bar',
    'bakery',
  ],
  fuel: [
    'fuel',
    'petrol',
    'diesel',
    'gas',
    'toll',
    'tolls',
    'fastag',
    'parking',
    'ev',
    'charging',
  ],
  lodging: [
    'hotel',
    'hotels',
    'stay',
    'stays',
    'lodging',
    'resort',
    'resorts',
    'airbnb',
    'hostel',
    'ryokan',
    'homestay',
    'room',
    'accommodation',
    'accommodations',
    'villa',
    'cottage',
    'lodge',
  ],
  flights: [
    'flight',
    'flights',
    'airfare',
    'airline',
    'airlines',
    'flying',
    'flew',
    'fly',
    'airport',
  ],
  transit: [
    'transit',
    'transport',
    'transports',
    'train',
    'trains',
    'bus',
    'buses',
    'cab',
    'cabs',
    'taxi',
    'uber',
    'ola',
    'auto',
    'metro',
    'ferry',
    'rental',
    'car',
  ],
  activities: [
    'activity',
    'activities',
    'experience',
    'experiences',
    'tour',
    'tours',
    'safari',
    'museum',
    'park',
    'entry',
    'ticket',
    'tickets',
    'sightseeing',
    'excursion',
    'adventure',
  ],
  shopping: [
    'shopping',
    'shop',
    'shops',
    'souvenir',
    'souvenirs',
    'gift',
    'gifts',
    'clothes',
    'mall',
    'store',
    'market',
    'buy',
    'bought',
  ],
  other: ['other', 'misc', 'miscellaneous'],
};

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const MONTH_PATTERNS: Array<{ month: number; rx: RegExp }> = [
  { month: 1, rx: /\b(?:january|jan)\b/ },
  { month: 2, rx: /\b(?:february|feb)\b/ },
  { month: 3, rx: /\b(?:march|mar)\b/ },
  { month: 4, rx: /\b(?:april|apr)\b/ },
  { month: 5, rx: /\b(?:in|during|for|of|from)\s+may\b/ },
  { month: 6, rx: /\b(?:june|jun)\b/ },
  { month: 7, rx: /\b(?:july|jul)\b/ },
  { month: 8, rx: /\b(?:august|aug)\b/ },
  { month: 9, rx: /\b(?:september|sept|sep)\b/ },
  { month: 10, rx: /\b(?:october|oct)\b/ },
  { month: 11, rx: /\b(?:november|nov)\b/ },
  { month: 12, rx: /\b(?:december|dec)\b/ },
];

const MONTH_WORDS = new Set([
  'january',
  'jan',
  'february',
  'feb',
  'march',
  'mar',
  'april',
  'apr',
  'may',
  'june',
  'jun',
  'july',
  'jul',
  'august',
  'aug',
  'september',
  'sept',
  'sep',
  'october',
  'oct',
  'november',
  'nov',
  'december',
  'dec',
]);

const STOP_WORDS = new Set([
  'a',
  'an',
  'the',
  'in',
  'on',
  'at',
  'to',
  'for',
  'of',
  'from',
  'by',
  'with',
  'without',
  'excluding',
  'exclude',
  'except',
  'minus',
  'apart',
  'other',
  'than',
  'no',
  'not',
  'my',
  'our',
  'me',
  'i',
  'we',
  'did',
  'do',
  'does',
  'was',
  'were',
  'is',
  'are',
  'how',
  'much',
  'many',
  'what',
  'where',
  'when',
  'which',
  'who',
  'find',
  'show',
  'list',
  'get',
  'all',
  'just',
  'only',
  'now',
  'also',
  'that',
  'those',
  'this',
  'it',
  'instead',
  'across',
  'so',
  'far',
  'been',
  'visited',
  'visit',
  'countries',
  'country',
  'cities',
  'city',
  'places',
  'place',
  'spent',
  'spend',
  'spending',
  'cost',
  'costs',
  'total',
  'bill',
  'bills',
  'receipt',
  'receipts',
  'expense',
  'expenses',
  'trip',
  'trips',
  'about',
  'during',
  'vs',
  'versus',
  'and',
  'or',
  'compare',
  'summarize',
  'summary',
  'recap',
  'tell',
  'give',
  'most',
  'more',
  'less',
  'over',
  'under',
  'above',
  'below',
  'greater',
  'least',
  'exceeding',
  'budget',
  'left',
  'remaining',
  'within',
  'blow',
  'blew',
  'per',
  'day',
  'days',
  'daily',
  'average',
  'avg',
  'each',
  'breakdown',
  'biggest',
  'largest',
  'highest',
  'top',
  'longest',
  'shortest',
  'expensive',
  'pricier',
  'priciest',
  'cheapest',
  'cheaper',
  'lowest',
  'smallest',
  'have',
  'had',
  'eat',
  'ate',
  'buy',
  'bought',
  'order',
  'ordered',
  'go',
  'went',
  'stay',
  'stayed',
  'inr',
  'usd',
  'eur',
  'gbp',
  'jpy',
  'rs',
  'rupees',
  'dollars',
]);

export function formatMonthLabel(month: number): string {
  return MONTH_NAMES[month - 1] ?? `Month ${month}`;
}

function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s.]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(s: string): string[] {
  return normalize(s)
    .replace(/\./g, ' ')
    .split(' ')
    .filter((w) => w.length >= 2);
}

function tripDurationDays(t: Trip): number {
  const s = new Date(t.startDate).getTime();
  const e = new Date(t.endDate).getTime();
  if (!Number.isFinite(s) || !Number.isFinite(e) || e < s) return 1;
  return Math.max(1, Math.round((e - s) / 86_400_000) + 1);
}

function resolveEffectiveRates(
  item: {
    date?: string | null;
    fxDate?: string | null;
    payLater?: boolean;
    createdAt?: string | null;
  },
  fxRates: Record<string, number>,
  fxSnapshots?: FxRateSnapshotsMap
): Record<string, number> {
  if (!fxSnapshots) return fxRates;
  const resolved = resolveItemFxRateDate(item);
  if (resolved.isLivePending || !resolved.fxDate) return fxRates;
  return fxSnapshots[resolved.fxDate] ?? fxRates;
}

function expenseHomeAmount(
  e: Expense,
  homeCurrency: string,
  fxRates: Record<string, number>,
  fxSnapshots?: FxRateSnapshotsMap
): number {
  const pref = homeCurrency.toUpperCase();
  const origCurr = (e.localCurrency || e.homeCurrency || pref).toUpperCase();
  if (origCurr === pref) return Math.round((e.localAmount ?? e.homeAmount ?? 0) * 100) / 100;
  if (fxSnapshots) {
    const rates = resolveEffectiveRates(
      { date: e.expenseDate, fxDate: e.fxDate, payLater: e.payLater, createdAt: e.createdAt },
      fxRates,
      fxSnapshots
    );
    return convertAmountToPreferred(e.localAmount, origCurr, pref, rates).amount;
  }
  if ((e.homeCurrency || '').toUpperCase() === pref && e.homeAmount > 0) {
    return e.homeAmount;
  }
  return convertAmountToPreferred(e.localAmount, origCurr, pref, fxRates).amount;
}

function stayHomeAmount(
  st: Stay,
  homeCurrency: string,
  fxRates: Record<string, number>,
  fxSnapshots?: FxRateSnapshotsMap
): number {
  const amt = Number(st.costCash ?? 0);
  if (amt <= 0) return 0;
  const pref = homeCurrency.toUpperCase();
  const origCurr = (st.currency || pref).toUpperCase();
  if (origCurr === pref) return Math.round(amt * 100) / 100;
  const rates = resolveEffectiveRates(
    { date: st.checkIn, fxDate: st.fxDate, payLater: st.payLater, createdAt: st.createdAt },
    fxRates,
    fxSnapshots
  );
  return convertAmountToPreferred(amt, origCurr, pref, rates).amount;
}

function transportHomeAmount(
  tr: TransportLeg,
  homeCurrency: string,
  fxRates: Record<string, number>,
  fxSnapshots?: FxRateSnapshotsMap
): number {
  const amt = Number(tr.costAmount ?? 0);
  if (amt <= 0) return 0;
  const pref = homeCurrency.toUpperCase();
  const origCurr = (tr.currency || pref).toUpperCase();
  if (origCurr === pref) return Math.round(amt * 100) / 100;
  const rates = resolveEffectiveRates(
    { date: tr.startDate, fxDate: tr.fxDate, payLater: tr.payLater, createdAt: tr.createdAt },
    fxRates,
    fxSnapshots
  );
  return convertAmountToPreferred(amt, origCurr, pref, rates).amount;
}

function extractMatchingOcrLine(rawText: string | undefined, needle: string): string | undefined {
  if (!rawText || !needle) return undefined;
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const lowerNeedle = needle.toLowerCase();
  const exact = lines.find((l) => l.toLowerCase().includes(lowerNeedle));
  if (exact) return exact.slice(0, 96);

  const words = tokenize(needle).filter((w) => !STOP_WORDS.has(w));
  if (words.length === 0) return undefined;
  const best = lines.find((l) => {
    const low = l.toLowerCase();
    return words.every((w) => low.includes(w));
  });
  return best ? best.slice(0, 96) : undefined;
}

function detectExcludedCategories(queryNorm: string): {
  excluded: ExpenseCategory[];
  cleanedQuery: string;
} {
  const excluded: ExpenseCategory[] = [];
  let cleaned = queryNorm;
  const exclRx =
    /\b(?:excluding|exclude|without|except|minus|apart from|other than|no)\s+(?:the\s+|my\s+|our\s+|any\s+)?([a-z]+(?:\s+(?:and|&)\s+[a-z]+)?)\b/g;

  let m: RegExpExecArray | null;
  while ((m = exclRx.exec(queryNorm)) !== null) {
    const phraseWords = m[1].split(/\s+/).filter((w) => w !== 'and');
    let matchedAny = false;
    for (const [cat, aliases] of Object.entries(CATEGORY_ALIASES) as Array<
      [ExpenseCategory, string[]]
    >) {
      if (phraseWords.some((w) => aliases.includes(w))) {
        if (!excluded.includes(cat)) excluded.push(cat);
        matchedAny = true;
      }
    }
    if (matchedAny) {
      cleaned = cleaned.replace(m[0], ' ');
    }
  }
  return { excluded, cleanedQuery: cleaned.replace(/\s+/g, ' ').trim() };
}

function detectCategories(queryNorm: string): ExpenseCategory[] {
  const words = new Set(queryNorm.split(' '));
  const found: ExpenseCategory[] = [];
  for (const [cat, aliases] of Object.entries(CATEGORY_ALIASES) as Array<
    [ExpenseCategory, string[]]
  >) {
    if (aliases.some((a) => words.has(a))) {
      found.push(cat);
    }
  }
  return found;
}

function detectYear(queryNorm: string): string | null {
  const explicit = queryNorm.match(/\b(20\d{2})\b/);
  if (explicit) return explicit[1];
  const nowYear = new Date().getFullYear();
  if (/\bthis year\b/.test(queryNorm)) return String(nowYear);
  if (/\blast year\b/.test(queryNorm)) return String(nowYear - 1);
  return null;
}

function detectMonth(queryNorm: string): number | null {
  for (const { month, rx } of MONTH_PATTERNS) {
    if (rx.test(queryNorm)) return month;
  }
  return null;
}

function parseNumericToken(rawNum: string): number | null {
  const clean = rawNum.replace(/,/g, '').trim().toLowerCase();
  if (!clean) return null;
  const mult = clean.endsWith('k') ? 1000 : 1;
  const val = parseFloat(mult === 1000 ? clean.slice(0, -1) : clean);
  return Number.isFinite(val) && val > 0 ? Math.round(val * mult * 100) / 100 : null;
}

function detectAmountThresholds(rawQuery: string): {
  minAmountHome: number | null;
  maxAmountHome: number | null;
} {
  const lower = rawQuery.toLowerCase();
  let minAmountHome: number | null = null;
  let maxAmountHome: number | null = null;

  const minRx =
    /\b(?:over|above|more than|greater than|exceeding|at least|>=)\s*(?:₹|\$|€|£|¥|rs\.?|inr|usd|eur|gbp|jpy)?\s*([\d,]+(?:\.\d+)?k?)\b/i;
  const maxRx =
    /\b(?:under|below|less than|at most|up to|<=)\s*(?:₹|\$|€|£|¥|rs\.?|inr|usd|eur|gbp|jpy)?\s*([\d,]+(?:\.\d+)?k?)\b/i;

  const minMatch = lower.match(minRx);
  if (minMatch) {
    minAmountHome = parseNumericToken(minMatch[1]);
  }
  const maxMatch = lower.match(maxRx);
  if (maxMatch) {
    maxAmountHome = parseNumericToken(maxMatch[1]);
  }

  return { minAmountHome, maxAmountHome };
}

function matchTripsInQuery(
  queryNorm: string,
  trips: Trip[],
  stops: TripStop[],
  geo?: GlobalTravelGeography
): Trip[] {
  const stopsByTrip = new Map<string, string[]>();
  for (const st of stops) {
    const arr = stopsByTrip.get(st.tripId) ?? [];
    arr.push(normalize(st.cityName));
    stopsByTrip.set(st.tripId, arr);
  }

  const scored: Array<{ trip: Trip; score: number }> = [];
  for (const t of trips) {
    const tripGeo = geo?.byTripId[t.id];
    const geoCandidates = tripGeo
      ? [
          ...tripGeo.visitedCountries.map((c) => normalize(c.country)),
          ...tripGeo.visitedPlaces.map((p) => normalize(p.city)),
        ]
      : [];

    const candidates = Array.from(
      new Set([
        normalize(t.title),
        normalize(t.destinationCity),
        normalize(t.destinationCountry),
        ...(stopsByTrip.get(t.id) ?? []),
        ...geoCandidates,
      ])
    ).filter((c) => c.length >= 3);

    let best = 0;
    for (const c of candidates) {
      if (new RegExp(`\\b${c}\\b`).test(queryNorm)) {
        best = Math.max(best, c.length + 10);
      } else if (c.length >= 5 && queryNorm.includes(c)) {
        best = Math.max(best, c.length + 6);
      } else {
        const parts = c.split(' ').filter((w) => w.length >= 4 && !STOP_WORDS.has(w));
        for (const part of parts) {
          if (new RegExp(`\\b${part}\\b`).test(queryNorm)) {
            best = Math.max(best, part.length);
          }
        }
      }
    }
    if (best > 0) {
      scored.push({ trip: t, score: best });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.map((s) => s.trip);
}

/**
 * Compiles a compact, factual snapshot of ALL data for the active trip(s)
 * — including multi-country geography from `deriveGlobalTravelGeography` —
 * sized cleanly for on-device Gemini Nano.
 */
export function buildTripDataDossier(
  targetTrips: Trip[],
  dataset: LedgerQueryDataset,
  maxChars = 2300,
  precomputedGeo?: GlobalTravelGeography
): string {
  const homeCurr = (dataset.homeCurrency || 'USD').toUpperCase();
  const geo =
    precomputedGeo ??
    deriveGlobalTravelGeography(
      dataset.trips,
      dataset.flights,
      dataset.transports,
      dataset.stops
    );

  const tripsToPack =
    targetTrips.length > 0
      ? targetTrips.slice(0, 4)
      : [...dataset.trips]
          .sort((a, b) => b.startDate.localeCompare(a.startDate))
          .slice(0, 4);

  if (tripsToPack.length === 0) {
    return 'No trips recorded in the ledger yet.';
  }

  const lines: string[] = [];

  // Always include concise global passport summary when multiple trips are in scope
  if (tripsToPack.length > 1 && geo.countryStamps.length > 0) {
    lines.push(
      `VISITED COUNTRIES (${geo.countryStamps.length}): ${geo.countryStamps
        .map((c) => `${c.country}${c.cities.length ? ` (${c.cities.slice(0, 4).join(', ')})` : ''}`)
        .join('; ')}${
        geo.transitHubs.length > 0
          ? ` | TRANSIT HUBS: ${geo.transitHubs.map((h) => `${h.city}, ${h.country} (${h.iata})`).join(', ')}`
          : ''
      }`
    );
  }

  for (const t of tripsToPack) {
    const tExps = dataset.expenses.filter((e) => e.tripId === t.id);
    const tStays = dataset.stays.filter((s) => s.tripId === t.id);
    const tFlights = dataset.flights.filter((f) => f.tripId === t.id);
    const tTrans = dataset.transports.filter((tr) => tr.tripId === t.id);
    const tStops = dataset.stops.filter((st) => st.tripId === t.id);
    const tMems = dataset.memories.filter((m) => m.tripId === t.id);
    const tGeo = geo.byTripId[t.id];

    const expSum = tExps.reduce(
      (s, e) => s + expenseHomeAmount(e, homeCurr, dataset.fxRates, dataset.fxSnapshots),
      0
    );
    const staySum = tStays.reduce(
      (s, st) => s + stayHomeAmount(st, homeCurr, dataset.fxRates, dataset.fxSnapshots),
      0
    );
    const transSum = tTrans.reduce(
      (s, tr) => s + transportHomeAmount(tr, homeCurr, dataset.fxRates, dataset.fxSnapshots),
      0
    );
    const totalSpent = Math.round((expSum + staySum + transSum) * 100) / 100;
    const days = tripDurationDays(t);
    const countriesText =
      tGeo?.visitedCountries.length
        ? tGeo.visitedCountries.map((c) => c.country).join(', ')
        : resolveTripFallbackCountries(t).map((c) => c.name).join(', ') || 'Unspecified';

    lines.push(
      `TRIP: "${t.title}" | Countries: ${countriesText} | ${t.startDate} to ${t.endDate} (${days}d) | Vibe: ${t.vibe} | Budget: ${t.budget > 0 ? formatMoney(t.budget, t.homeCurrency || homeCurr) : 'none'} | Total Spent: ${formatMoney(totalSpent, homeCurr)}${t.coTravelers?.length ? ` | Co-travelers: ${t.coTravelers.join(', ')}` : ''}`
    );

    if (tStops.length > 0) {
      lines.push(
        `STOPS: ${tStops
          .map((s) => `${s.cityName}${s.startDate ? ` (${s.startDate})` : ''}`)
          .join(' -> ')}`
      );
    }

    if (tFlights.length > 0) {
      lines.push(
        `FLIGHTS: ${tFlights
          .slice(0, 6)
          .map(
            (f) =>
              `${f.airlineName} ${f.flightNumber} ${f.originIata}->${f.destIata} (${f.departureTime.slice(0, 10)}${f.pnr ? `, PNR ${f.pnr}` : ''}, ${f.distanceMiles}mi)`
          )
          .join('; ')}`
      );
    }

    if (tTrans.length > 0) {
      lines.push(
        `TRANSPORTS: ${tTrans
          .slice(0, 5)
          .map(
            (tr) =>
              `${tr.mode} ${tr.origin}->${tr.destination} (${tr.startDate}${tr.costAmount ? `, ${formatMoney(tr.costAmount, tr.currency || homeCurr)}` : ''})`
          )
          .join('; ')}`
      );
    }

    if (tStays.length > 0) {
      lines.push(
        `STAYS: ${tStays
          .slice(0, 5)
          .map(
            (st) =>
              `${st.name} (${st.stayType}, ${st.checkIn} to ${st.checkOut}, ${st.nights}n, cash ${formatMoney(st.costCash, st.currency)}${st.pointsRedeemed > 0 ? `, ${st.pointsRedeemed} pts` : ''}${st.confirmationCode ? `, conf ${st.confirmationCode}` : ''}${st.address ? `, ${st.address}` : ''})`
          )
          .join('; ')}`
      );
    }

    if (tExps.length > 0) {
      const sortedBills = [...tExps].sort(
        (a, b) =>
          expenseHomeAmount(b, homeCurr, dataset.fxRates, dataset.fxSnapshots) -
          expenseHomeAmount(a, homeCurr, dataset.fxRates, dataset.fxSnapshots)
      );
      const billLimit = tripsToPack.length === 1 ? 16 : 4;
      const billItems = sortedBills.slice(0, billLimit).map((e) => {
        const snippet = e.receiptRawText
          ? e.receiptRawText
              .split(/\r?\n/)
              .map((l) => l.trim())
              .filter((l) => l.length >= 4 && !/^(?:total|gst|cgst|sgst|tax|date)/i.test(l))
              .slice(0, 3)
              .join(' / ')
              .slice(0, 56)
          : e.notes?.slice(0, 48) || '';
        return `${e.expenseDate} ${e.merchant} [${CATEGORY_LABELS[e.category]}] ${formatMoney(e.localAmount, e.localCurrency)}${snippet ? ` (${snippet})` : ''}`;
      });
      lines.push(`BILLS (${tExps.length} total): ${billItems.join('; ')}`);
    }

    if (tMems.length > 0) {
      lines.push(
        `MEMORIES: ${tMems
          .slice(0, 6)
          .map(
            (m) =>
              `${m.capturedAt.slice(0, 10)} "${m.title}"${m.placeName ? ` @ ${m.placeName}` : ''}${m.note ? `: ${m.note.slice(0, 70)}` : ''}`
          )
          .join('; ')}`
      );
    }
  }

  const joined = lines.join('\n');
  return joined.length <= maxChars ? joined : `${joined.slice(0, maxChars - 1)}…`;
}

/**
 * Heuristic used by the Option-C Trips Hub Search Bar to recognize when a user
 * typed a natural-language question (e.g. "how much food in Coorg" or "Dal Fry?")
 * and offer a 1-tap "✨ Ask your ledger" handoff.
 */
export function isLikelyLedgerQuestion(rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (q.length < 4) return false;
  if (q.endsWith('?')) return true;
  return /^(?:how\s+(?:much|many)|what(?:'s|\s+is|\s+was|\s+were|\s+did|\s+countries|\s+cities)|where\s+(?:did|have)|which\s+|when\s+did|who\s+|did\s+i|was\s+|compare\s+|summarize\s+|recap\s+|total\s+|biggest\s+|most\s+expensive|top\s+spend|find\s+bill|show\s+bills|exclude\s+|without\s+|write\s+|give\s+me|list\s+my)\b/.test(
    q
  );
}

function formatTripShortName(trip: Trip): string {
  const rawTitle = (trip.title || '').trim();
  if (rawTitle) {
    const stripped = rawTitle.replace(/\s+trip$/i, '').trim();
    return stripped || rawTitle;
  }
  return (trip.destinationCity || 'Trip').trim();
}

/**
 * Generates contextual, clickable starter questions from the user's actual trips
 * and receipts so Ask My Ledger immediately shows relevant prompts.
 */
export function buildSuggestedQuestions(
  dataset: LedgerQueryDataset,
  scopedTripId?: string
): string[] {
  const scopedTrip = scopedTripId
    ? dataset.trips.find((t) => t.id === scopedTripId)
    : undefined;
  const sortedTrips = [...dataset.trips].sort((a, b) =>
    b.startDate.localeCompare(a.startDate)
  );
  const latestTrip = scopedTrip ?? sortedTrips[0];
  const suggestions: string[] = [];

  if (scopedTrip) {
    const place = formatTripShortName(scopedTrip);
    suggestions.push(`How much did I spend on my ${place} trip?`);

    const tripPacking = (dataset.packingItems ?? []).filter((p) => p.tripId === scopedTrip.id);
    const hasUnpacked = tripPacking.some((p) => !p.packed);
    if (hasUnpacked) {
      suggestions.push(`What's left to pack for ${place}?`);
    }

    const tripPlaces = (dataset.planPlaces ?? []).filter((p) => p.tripId === scopedTrip.id);
    if (tripPlaces.length > 0) {
      suggestions.push(`What places are planned in ${place}?`);
    }

    const hasRoad = dataset.transports.some(
      (t) => t.tripId === scopedTrip.id && (t.mode === 'own_car' || t.mode === 'rental_car')
    );
    if (hasRoad) {
      suggestions.push(`Road trip km & cost per km in ${place}`);
    }

    const otherTrip = sortedTrips.find((t) => t.id !== scopedTrip.id);
    if (otherTrip) {
      suggestions.push(`Compare ${place} vs ${formatTripShortName(otherTrip)}`);
    }

    if (scopedTrip.budget > 0) {
      suggestions.push(`Did I stay under budget in ${place}?`);
    } else {
      suggestions.push(`Write a caption for ${place}`);
    }

    return Array.from(new Set(suggestions)).slice(0, 5);
  }

  if (latestTrip) {
    const place = formatTripShortName(latestTrip);
    suggestions.push(`How much did I spend on my ${place} trip?`);
  }

  if (sortedTrips.length >= 2) {
    const a = formatTripShortName(sortedTrips[0]);
    const b = formatTripShortName(sortedTrips[1]);
    if (a.toLowerCase() !== b.toLowerCase()) {
      suggestions.push(`Compare ${a} vs ${b}`);
    }
  }

  const anyUnpacked = (dataset.packingItems ?? []).some((p) => !p.packed);
  if (anyUnpacked) {
    suggestions.push(`What's left to pack?`);
  }

  const anyVaultDocs = (dataset.vaultDocs ?? []).length > 0;
  if (anyVaultDocs) {
    suggestions.push('Any expiring documents in my Vault?');
  }

  if (sortedTrips.length >= 1) {
    suggestions.push('How many countries have I visited?');
  }

  suggestions.push(`Convert 50 EUR to ${dataset.homeCurrency || 'INR'}`);

  return Array.from(new Set(suggestions)).slice(0, 5);
}

const HIGH_CONFIDENCE_STRUCTURED_INTENTS: RichQueryIntent[] = [
  'geography',
  'trips_overview',
  'payment_breakdown',
  'spend_total',
  'budget_check',
  'daily_average',
  'day_breakdown',
  'category_compare',
  'threshold_filter',
  'superlative',
  'trip_compare',
  'stays',
  'flights_distance',
  'memories',
  'summary',
  'plan_places',
  'packing_status',
  'transport_telemetry',
  'vault_info',
  'fx_convert',
  'trip_caption',
];

const SPECIFIC_NON_GENERIC_INTENTS = new Set<RichQueryIntent>(
  HIGH_CONFIDENCE_STRUCTURED_INTENTS.filter((i) => i !== 'spend_total')
);

/**
 * Safely merges an optional Stage-1 Gemini Nano NLU plan with the deterministic
 * query plan: never allows the small on-device model to downgrade a specific
 * structured intent (e.g. `superlative` or `payment_breakdown`) back to generic
 * `spend_total`, and preserves payment method / trip / threshold filters.
 */
export function mergeQueryPlans(
  deterministicPlan: LedgerQueryPlan,
  nanoPlan: LedgerQueryPlan | null
): LedgerQueryPlan {
  if (!nanoPlan) return deterministicPlan;

  const preventDowngrade =
    nanoPlan.intent === 'spend_total' &&
    SPECIFIC_NON_GENERIC_INTENTS.has(deterministicPlan.intent);

  return {
    ...nanoPlan,
    intent: preventDowngrade ? deterministicPlan.intent : nanoPlan.intent,
    direction: preventDowngrade ? deterministicPlan.direction : nanoPlan.direction,
    tripIds:
      nanoPlan.tripIds.length > 0 ? nanoPlan.tripIds : deterministicPlan.tripIds,
    year: nanoPlan.year ?? deterministicPlan.year,
    month: nanoPlan.month ?? deterministicPlan.month,
    includeCategories:
      nanoPlan.includeCategories.length > 0
        ? nanoPlan.includeCategories
        : deterministicPlan.includeCategories,
    excludeCategories:
      nanoPlan.excludeCategories.length > 0
        ? nanoPlan.excludeCategories
        : deterministicPlan.excludeCategories,
    paymentMethod: nanoPlan.paymentMethod ?? deterministicPlan.paymentMethod ?? null,
    minAmountHome: nanoPlan.minAmountHome ?? deterministicPlan.minAmountHome,
    maxAmountHome: nanoPlan.maxAmountHome ?? deterministicPlan.maxAmountHome,
  };
}

/**
 * 2-Speed Routing Helper: Decides whether a user's freeform message needs
 * Stage-1 Gemini Nano NLU (ambiguous phrasing, pronouns, or complex follow-ups)
 * vs taking the fast deterministic route (0 ms routing -> single Nano reply call ~0.8s).
 */
export function shouldUseNanoNlu(
  rawQuery: string,
  deterministicPlan: LedgerQueryPlan,
  prevContext: LedgerConversationContext
): boolean {
  const q = normalize(rawQuery);
  const hasPronounRef = /\b(?:that|those|them|it|there|this one|that one|the other|which of)\b/.test(
    q
  );
  // If deterministic parser already hit a high-confidence structured tool without ambiguous pronouns, fast-path!
  if (
    !hasPronounRef &&
    HIGH_CONFIDENCE_STRUCTURED_INTENTS.includes(deterministicPlan.intent)
  ) {
    return false;
  }
  // Ambiguous open-ended, pronoun follow-ups, or unparsed receipt searches benefit hugely from Nano NLU
  return (
    hasPronounRef ||
    deterministicPlan.intent === 'open_qa' ||
    deterministicPlan.intent === 'receipt_search' ||
    (prevContext.lastIntent !== null && q.split(' ').length >= 3)
  );
}

/**
 * Parses a natural-language or follow-up message deterministically into a
 * structured `LedgerQueryPlan`, carrying over relevant context from `prevContext`.
 */
export function parseDeterministicQueryPlan(
  rawQuery: string,
  dataset: LedgerQueryDataset,
  prevContext: LedgerConversationContext = EMPTY_CONVERSATION_CONTEXT,
  scopedTripId?: string
): LedgerQueryPlan {
  const query = rawQuery.trim();
  const queryNorm = normalize(query);
  const tripMap = new Map(dataset.trips.map((t) => [t.id, t]));
  const scopedTrip = scopedTripId ? tripMap.get(scopedTripId) : undefined;
  const poolTrips = scopedTrip ? [scopedTrip] : dataset.trips;
  const poolTripIds = new Set(poolTrips.map((t) => t.id));
  const poolStops = dataset.stops.filter((s) => poolTripIds.has(s.tripId));
  const poolFlights = dataset.flights.filter((f) => poolTripIds.has(f.tripId));
  const poolTransports = dataset.transports.filter((tr) => poolTripIds.has(tr.tripId));

  const geo = deriveGlobalTravelGeography(
    poolTrips,
    poolFlights,
    poolTransports,
    poolStops
  );

  const isCompareCueEarly = /\b(?:compare|compared|comparing|vs|versus|against)\b/.test(queryNorm);
  const fullGeoForCompare =
    scopedTrip && isCompareCueEarly
      ? deriveGlobalTravelGeography(
          dataset.trips,
          dataset.flights,
          dataset.transports,
          dataset.stops
        )
      : geo;
  const matchedTrips =
    scopedTrip && !isCompareCueEarly
      ? [scopedTrip]
      : matchTripsInQuery(
          queryNorm,
          isCompareCueEarly ? dataset.trips : poolTrips,
          isCompareCueEarly ? dataset.stops : poolStops,
          fullGeoForCompare
        );

  // Strip matched trip titles / cities BEFORE detecting categories so words inside a trip name
  // (e.g. "Cafe" in "Rasta Cafe", "Park" in "National Park", "Resort" in "Coorg Resort")
  // never falsely trigger a category filter.
  let queryWithoutTripNames = queryNorm;
  if (matchedTrips.length > 0) {
    const tripPhrases = matchedTrips
      .flatMap((t) => [normalize(t.title), normalize(t.destinationCity)])
      .filter((p) => p.length >= 3)
      .sort((a, b) => b.length - a.length);
    for (const phrase of tripPhrases) {
      const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      queryWithoutTripNames = queryWithoutTripNames
        .replace(new RegExp(`\\b${escaped}\\b`, 'g'), ' ')
        .replace(/\s+/g, ' ')
        .trim();
    }
  }

  const { excluded: newlyExcluded, cleanedQuery } =
    detectExcludedCategories(queryWithoutTripNames);
  const newlyIncluded = detectCategories(cleanedQuery).filter(
    (c) => !newlyExcluded.includes(c)
  );
  const detectedYear = detectYear(queryNorm);
  const detectedMonth = detectMonth(queryNorm);
  const { minAmountHome, maxAmountHome } = detectAmountThresholds(query);

  const hasPrevContext =
    prevContext.activeTripIds.length > 0 ||
    prevContext.activeCountries.length > 0 ||
    prevContext.activeYear !== null ||
    prevContext.activeMonth !== null ||
    prevContext.includeCategories.length > 0 ||
    prevContext.excludeCategories.length > 0 ||
    prevContext.lastIntent !== null;

  const isGlobalResetCue =
    /\b(?:all trips|across all|across my trips|so far|overall|every trip|in total across|all my trips)\b/.test(
      queryNorm
    );

  const isExplicitFollowUpCue =
    /^(?:and\b|what about\b|how about\b|now\b|also\b|exclude\b|excluding\b|without\b|except\b|minus\b|only\b|just\b|instead\b|per day\b|daily\b|check budget\b|compare that\b|compare it\b|show me those\b|show those\b|which day\b|most expensive day\b)/.test(
      queryNorm
    ) ||
    /\b(?:instead|that trip|those bills|same trip|excluding|without)\b/.test(queryNorm);

  const hasSuperlativeCue =
    /\b(?:biggest|largest|highest|most expensive|priciest|costliest|top spend|top expense|top bill|max spend|maximum spend|cheapest|lowest|smallest|minimum spend)\b/.test(
      queryNorm
    );

  const isFollowUp =
    hasPrevContext &&
    !isGlobalResetCue &&
    (isExplicitFollowUpCue ||
      (matchedTrips.length === 0 &&
        detectedYear === null &&
        (newlyExcluded.length > 0 ||
          newlyIncluded.length > 0 ||
          minAmountHome !== null ||
          maxAmountHome !== null ||
          hasSuperlativeCue ||
          /\b(?:per day|daily|budget|which day)\b/.test(queryNorm))));

  // Resolve tripIds with follow-up carryover
  let tripIds: string[] = matchedTrips.map((t) => t.id);
  const isCompareCue = isCompareCueEarly;

  if (isCompareCue && tripIds.length === 1) {
    const partnerTripId =
      (scopedTrip && scopedTrip.id !== tripIds[0] ? scopedTrip.id : null) ||
      prevContext.activeTripIds.find((id) => id !== tripIds[0]) ||
      null;
    if (partnerTripId) {
      tripIds = [partnerTripId, tripIds[0]];
    }
  } else if (tripIds.length === 0 && isFollowUp && !scopedTrip) {
    tripIds = [...prevContext.activeTripIds];
  } else if (scopedTrip && tripIds.length === 0) {
    tripIds = [scopedTrip.id];
  }

  // Resolve categories & exclusions with carryover
  let includeCategories = [...newlyIncluded];
  let excludeCategories = [...newlyExcluded];

  if (isFollowUp) {
    if (matchedTrips.length > 0 && newlyIncluded.length === 0 && newlyExcluded.length === 0) {
      includeCategories = [...prevContext.includeCategories];
      excludeCategories = [...prevContext.excludeCategories];
    } else if (newlyExcluded.length > 0 && newlyIncluded.length === 0) {
      includeCategories = prevContext.includeCategories.filter(
        (c) => !newlyExcluded.includes(c)
      );
      excludeCategories = Array.from(
        new Set([...prevContext.excludeCategories, ...newlyExcluded])
      );
    } else if (newlyIncluded.length > 0 && newlyExcluded.length === 0) {
      excludeCategories = prevContext.excludeCategories.filter(
        (c) => !newlyIncluded.includes(c)
      );
    } else if (
      newlyIncluded.length === 0 &&
      newlyExcluded.length === 0 &&
      (minAmountHome !== null ||
        maxAmountHome !== null ||
        hasSuperlativeCue ||
        /\b(?:per day|daily|which day)\b/.test(queryNorm))
    ) {
      includeCategories = [...prevContext.includeCategories];
      excludeCategories = [...prevContext.excludeCategories];
    }
  }

  const year =
    detectedYear ?? (isFollowUp && matchedTrips.length === 0 ? prevContext.activeYear : null);
  const month =
    detectedMonth ?? (isFollowUp && matchedTrips.length === 0 ? prevContext.activeMonth : null);

  // Ask 2.0 high-precision intents
  const isFxConvertIntent = Boolean(
    parseFxConversionFromText(rawQuery, dataset.homeCurrency || 'INR')
  );
  const isPackingIntent =
    /\b(?:pack|packed|packing|unpacked|left to pack|packing list|did i pack|what s left to pack|whats left to pack)\b/.test(
      queryNorm
    );
  const isVaultInfoIntent =
    /\b(?:vault|passport\s+expir|visa|insurance|expiring\s+doc|document\s+expir|driving\s+license|policy\s+number|voucher)/.test(
      queryNorm
    ) && !/\b(?:stamp|stamps)\b/.test(queryNorm);
  const isPlanPlacesIntent =
    /\b(?:pinned|places planned|places to visit|places in|plan for day|day \d+ plan|itinerary for day|unvisited|not visited|still to visit|what places|my plan)\b/.test(
      queryNorm
    ) && !/\b(?:countries|country|stamps)\b/.test(queryNorm);
  const isTransportTelemetryIntent =
    /\b(?:road trip|odometer|km\/l|mileage|cost per km|cost\/km|how many km did i drive|how far did i drive|train pnr|bus pnr|platform|coach|berth|boarding point|bay number)\b/.test(
      queryNorm
    );
  const isCaptionIntent =
    /\b(?:caption|instagram|insta post|shareable recap|social post|write a post)\b/.test(
      queryNorm
    );

  // Detect high-precision intents
  const isGeographyIntent =
    !isVaultInfoIntent &&
    !isPlanPlacesIntent &&
    /\b(?:countries|country|cities|city|passport|stamps|transit hubs|layover|layovers|where have i been|where have we been|places i visited|places visited)\b/.test(
      queryNorm
    ) && !/\b(?:spend|spent|cost|how much|budget|bill|bills|expense|expenses)\b/.test(queryNorm);

  const isTripsOverviewIntent =
    /\b(?:how many trips|list.*trips|all my trips|longest trip|shortest trip|most flights|which trips|my trips in)\b/.test(
      queryNorm
    ) && !/\b(?:spend|spent|cost|how much|budget)\b/.test(queryNorm);

  const isBudgetIntent =
    /\b(?:over budget|under budget|within budget|budget left|remaining budget|how much budget|vs budget|check budget|blow.*budget|blew.*budget|exceed.*budget|my budget)\b/.test(
      queryNorm
    );
  const isDayBreakdownIntent =
    /\b(?:which day|what day|most expensive day|cheapest day|busiest day|highest spend day|day by day|daily breakdown|spend by day|each day)\b/.test(
      queryNorm
    );
  const isDailyAvgIntent =
    /\b(?:per day|daily average|avg per day|average per day|a day|daily spend)\b/.test(
      queryNorm
    );
  const isSummaryIntent =
    /\b(?:summarize|summary|recap|overview|highlight|highlights)\b/.test(queryNorm);
  const isSuperlative = hasSuperlativeCue && !isDayBreakdownIntent;
  const isCheapest = /\b(?:cheapest|lowest|smallest|minimum spend)\b/.test(queryNorm);
  const isCategoryCompareIntent =
    includeCategories.length >= 2 &&
    /\b(?:vs|versus|compare|more on|higher|pricier|cheaper|or)\b/.test(queryNorm);
  const isFlightDistance =
    /\b(?:miles|km|kilometers|distance|how far|flew|fly|flights|airlines|indigo|emirates|etihad|air india|lufthansa|delta|united|ana|jal)\b/.test(
      queryNorm
    ) && !/\b(?:spend|spent|cost|how much|expense|bill|pnr|confirmation)\b/.test(queryNorm);
  const isStaysIntent =
    /\b(?:which hotel|what hotel|where did i stay|where did we stay|hotels|stays|resort|airbnb)\b/.test(
      queryNorm
    ) &&
    !/\b(?:how much|total spend|spent|spend|cost|costs|expense|expenses|excluding|exclude|without)\b/.test(
      queryNorm
    );
  const isMemoriesIntent =
    /\b(?:memories|memory|journal|stories|story|photos)\b/.test(queryNorm) &&
    !isSummaryIntent;
  const isSpendIntent =
    /\b(?:how much|spend|spent|spending|total|cost|costs|expense|expenses|bill|bills)\b/.test(
      queryNorm
    );
  const isOpenQaCue =
    /\b(?:vibe|itinerary|schedule|co traveler|co travelers|cotraveler|who came|who went|who traveled|caption|instagram|write a|suggest|advice|tip|tips|worth it|describe|tell me about|what did we do|what did i do|pnr|confirmation code|points|address|stops|route)\b/.test(
      queryNorm
    );

  // Residual search terms beyond trip names, category aliases, month, year, and threshold numbers
  const resolvedTripObjs = tripIds
    .map((id) => tripMap.get(id))
    .filter((t): t is Trip => Boolean(t));
  const matchedTripWords = new Set(
    resolvedTripObjs.flatMap((t) =>
      tokenize(`${t.title} ${t.destinationCity} ${t.destinationCountry}`)
    )
  );
  const matchedCatWords = new Set(
    [...includeCategories, ...excludeCategories].flatMap((c) => CATEGORY_ALIASES[c])
  );
  // Collect custom payment methods present in this ledger so queries like "How much on HDFC Forex?" match cleanly
  const knownPaymentMethods = Array.from(
    new Set(
      [
        ...dataset.expenses.map((e) => e.paymentMethod),
        ...dataset.stays.map((s) => s.paymentMethod),
        ...dataset.transports.map((t) => t.paymentMethod),
      ]
        .map((m) => (m || '').trim())
        .filter(Boolean)
    )
  );
  const isPaymentBreakdownIntent =
    /\b(?:payment\s*method(?:s)?|how\s+did\s+i\s+pay|paid\s+by|split\s+by\s+payment|payment\s+breakdown)\b/i.test(
      queryNorm
    ) ||
    /\b(?:cash|upi|card|forex)\s+(?:vs|versus|or|compared\s+to)\s+(?:cash|upi|card|forex)\b/i.test(
      queryNorm
    );
  const detectedPaymentMethod = isPaymentBreakdownIntent
    ? null
    : detectPaymentMethodFromText(rawQuery, knownPaymentMethods) ?? null;
  const paymentMethod =
    detectedPaymentMethod ?? (isFollowUp ? prevContext.paymentMethod ?? null : null);

  const paymentStopWords = new Set<string>([
    'upi', 'gpay', 'phonepe', 'paytm', 'cash', 'card', 'cards', 'forex', 'credit', 'debit',
    'bank', 'transfer', 'visa', 'mastercard', 'amex', 'payment', 'payments', 'method', 'methods',
    ...(paymentMethod ? tokenize(paymentMethod) : []),
  ]);

  const residualTerms = tokenize(cleanedQuery).filter(
    (w) =>
      !STOP_WORDS.has(w) &&
      !matchedTripWords.has(w) &&
      !matchedCatWords.has(w) &&
      !MONTH_WORDS.has(w) &&
      !paymentStopWords.has(w) &&
      w !== year &&
      !/^\d+k?$/.test(w)
  );

  let intent: RichQueryIntent = 'spend_total';

  if (isFxConvertIntent) {
    intent = 'fx_convert';
  } else if (isPackingIntent) {
    intent = 'packing_status';
  } else if (isVaultInfoIntent) {
    intent = 'vault_info';
  } else if (isCaptionIntent) {
    intent = 'trip_caption';
  } else if (isTransportTelemetryIntent) {
    intent = 'transport_telemetry';
  } else if (isPlanPlacesIntent) {
    intent = 'plan_places';
  } else if (isGeographyIntent) {
    intent = 'geography';
  } else if (isTripsOverviewIntent) {
    intent = 'trips_overview';
  } else if (isPaymentBreakdownIntent) {
    intent = 'payment_breakdown';
  } else if (isCompareCue && tripIds.length >= 2) {
    intent = 'trip_compare';
  } else if (isCategoryCompareIntent) {
    intent = 'category_compare';
  } else if (isBudgetIntent) {
    intent = 'budget_check';
  } else if (isDayBreakdownIntent) {
    intent = 'day_breakdown';
  } else if (isDailyAvgIntent) {
    intent = 'daily_average';
  } else if (minAmountHome !== null || maxAmountHome !== null) {
    intent = 'threshold_filter';
  } else if (isOpenQaCue) {
    intent = 'open_qa';
  } else if (isSummaryIntent) {
    intent = 'summary';
  } else if (isFlightDistance) {
    intent = 'flights_distance';
  } else if (isStaysIntent) {
    intent = 'stays';
  } else if (isMemoriesIntent) {
    intent = 'memories';
  } else if (isSuperlative) {
    intent = 'superlative';
  } else if (
    (isSpendIntent ||
      includeCategories.length > 0 ||
      excludeCategories.length > 0 ||
      Boolean(paymentMethod) ||
      month !== null ||
      (isFollowUp && matchedTrips.length > 0)) &&
    residualTerms.length === 0
  ) {
    if (
      isFollowUp &&
      matchedTrips.length > 0 &&
      newlyIncluded.length === 0 &&
      newlyExcluded.length === 0 &&
      !detectedPaymentMethod &&
      prevContext.lastIntent &&
      ['budget_check', 'daily_average', 'day_breakdown', 'summary', 'stays', 'geography', 'payment_breakdown'].includes(
        prevContext.lastIntent
      )
    ) {
      intent = prevContext.lastIntent;
    } else {
      intent = 'spend_total';
    }
  } else {
    intent = 'receipt_search';
  }

  return {
    intent,
    tripIds,
    year,
    month,
    includeCategories,
    excludeCategories,
    paymentMethod,
    minAmountHome,
    maxAmountHome,
    direction: isCheapest ? 'lowest' : 'highest',
    perDay: isDailyAvgIntent,
    searchText: residualTerms.length > 0 ? residualTerms.join(' ') : null,
    isFollowUp,
  };
}

/**
 * Deterministically executes a `LedgerQueryPlan` over the user's SQLite data
 * and returns exact results, clean relevant-only `displayMode`, updated working
 * memory, transparent filter tags, and contextual follow-up chips.
 */
export function executeLedgerQueryPlan(
  plan: LedgerQueryPlan,
  dataset: LedgerQueryDataset,
  rawQuery = ''
): LedgerPlanExecutionResult {
  const query = rawQuery.trim();
  const queryNorm = normalize(query);
  const homeCurr = (dataset.homeCurrency || 'USD').toUpperCase();

  // Ask 2.0 Extended Intent Fast-Path
  if (plan.intent === 'fx_convert') {
    const parsedFx = parseFxConversionFromText(query, homeCurr);
    if (parsedFx) {
      return executeOfflineFxQuery(parsedFx, dataset);
    }
  }
  if (plan.intent === 'plan_places') {
    return executePlanPlacesQuery(dataset, plan.tripIds, query);
  }
  if (plan.intent === 'packing_status') {
    return executePackingQuery(dataset, plan.tripIds, query);
  }
  if (plan.intent === 'transport_telemetry') {
    return executeTransportTelemetryQuery(dataset, plan.tripIds, query);
  }
  if (plan.intent === 'vault_info') {
    return executeVaultInfoQuery(dataset, plan.tripIds, query);
  }
  if (plan.intent === 'trip_caption') {
    return executeTripCaptionQuery(dataset, plan.tripIds, query);
  }

  const tripMap = new Map(dataset.trips.map((t) => [t.id, t]));
  const tripTitleOf = (tripId: string) => tripMap.get(tripId)?.title || 'Trip';

  const expHome = (e: Expense) =>
    expenseHomeAmount(e, homeCurr, dataset.fxRates, dataset.fxSnapshots);
  const stayHome = (st: Stay) =>
    stayHomeAmount(st, homeCurr, dataset.fxRates, dataset.fxSnapshots);
  const transHome = (tr: TransportLeg) =>
    transportHomeAmount(tr, homeCurr, dataset.fxRates, dataset.fxSnapshots);

  const resolvedTrips = plan.tripIds
    .map((id) => tripMap.get(id))
    .filter((t): t is Trip => Boolean(t));

  const targetTrips =
    resolvedTrips.length > 0
      ? resolvedTrips
      : plan.year
      ? dataset.trips.filter(
          (t) => t.startDate.startsWith(plan.year!) || t.endDate.startsWith(plan.year!)
        )
      : dataset.trips;
  const targetTripIds = new Set(targetTrips.map((t) => t.id));

  const monthPadded = plan.month ? String(plan.month).padStart(2, '0') : null;

  const filterByScope = <T extends { tripId: string }>(
    items: T[],
    getDate: (item: T) => string
  ): T[] => {
    return items.filter((it) => {
      if (resolvedTrips.length > 0 && !targetTripIds.has(it.tripId)) return false;
      const d = getDate(it) || '';
      if (plan.year) {
        if (resolvedTrips.length === 0 && !d.startsWith(plan.year)) return false;
        if (resolvedTrips.length > 0 && !d.startsWith(plan.year) && !targetTripIds.has(it.tripId)) {
          return false;
        }
      }
      if (monthPadded && d.slice(5, 7) !== monthPadded) return false;
      return true;
    });
  };

  const scopedExpenses = filterByScope(dataset.expenses, (e) => e.expenseDate);
  const scopedFlights = filterByScope(dataset.flights, (f) => f.departureTime);
  const scopedTransports = filterByScope(dataset.transports, (tr) => tr.startDate);
  const scopedStays = filterByScope(dataset.stays, (st) => st.checkIn);
  const scopedStops = dataset.stops.filter((s) => targetTripIds.has(s.tripId));
  const scopedMemories = filterByScope(dataset.memories, (m) => m.capturedAt);

  const pricedScopedStays = scopedStays.filter((st) => (st.costCash ?? 0) > 0);
  const pricedScopedTransports = scopedTransports.filter((tr) => (tr.costAmount ?? 0) > 0);

  const scopedGeo = deriveGlobalTravelGeography(
    targetTrips,
    scopedFlights,
    scopedTransports,
    scopedStops
  );

  const includeCats = plan.includeCategories;
  const excludeCats = plan.excludeCategories;

  const isCatAllowed = (cat: ExpenseCategory): boolean => {
    if (excludeCats.includes(cat)) return false;
    if (includeCats.length > 0 && !includeCats.includes(cat)) return false;
    return true;
  };

  const matchesAmountRange = (amt: number): boolean => {
    if (plan.minAmountHome !== null && amt < plan.minAmountHome) return false;
    if (plan.maxAmountHome !== null && amt > plan.maxAmountHome) return false;
    return true;
  };

  const matchesPayment = (pm?: string): boolean => {
    if (!plan.paymentMethod) return true;
    return matchesPaymentMethodFilter(pm, plan.paymentMethod);
  };

  const filteredExpenses = scopedExpenses.filter(
    (e) =>
      isCatAllowed(e.category) &&
      matchesAmountRange(expHome(e)) &&
      matchesPayment(e.paymentMethod)
  );
  const filteredStays = isCatAllowed('lodging')
    ? pricedScopedStays.filter(
        (st) => matchesAmountRange(stayHome(st)) && matchesPayment(st.paymentMethod)
      )
    : [];
  const filteredTransports = isCatAllowed('transit')
    ? pricedScopedTransports.filter(
        (tr) => matchesAmountRange(transHome(tr)) && matchesPayment(tr.paymentMethod)
      )
    : [];

  const scopeLabel =
    resolvedTrips.length === 1
      ? resolvedTrips[0].title
      : resolvedTrips.length > 1
      ? resolvedTrips.map((t) => t.destinationCity || t.title).join(' & ')
      : plan.month && plan.year
      ? `${formatMonthLabel(plan.month)} ${plan.year}`
      : plan.month
      ? formatMonthLabel(plan.month)
      : plan.year
      ? `Year ${plan.year}`
      : 'All Trips';

  const buildBreakdown = (
    exps: Expense[],
    stays: Stay[] = [],
    transports: TransportLeg[] = []
  ) => {
    const byCat = new Map<ExpenseCategory, { amountHome: number; count: number }>();
    for (const e of exps) {
      const h = expHome(e);
      const cur = byCat.get(e.category) ?? { amountHome: 0, count: 0 };
      cur.amountHome = Math.round((cur.amountHome + h) * 100) / 100;
      cur.count += 1;
      byCat.set(e.category, cur);
    }
    for (const st of stays) {
      const h = stayHome(st);
      if (h <= 0) continue;
      const cur = byCat.get('lodging') ?? { amountHome: 0, count: 0 };
      cur.amountHome = Math.round((cur.amountHome + h) * 100) / 100;
      cur.count += 1;
      byCat.set('lodging', cur);
    }
    for (const tr of transports) {
      const h = transHome(tr);
      if (h <= 0) continue;
      const cur = byCat.get('transit') ?? { amountHome: 0, count: 0 };
      cur.amountHome = Math.round((cur.amountHome + h) * 100) / 100;
      cur.count += 1;
      byCat.set('transit', cur);
    }
    return Array.from(byCat.entries())
      .map(([category, v]) => ({ category, amountHome: v.amountHome, count: v.count }))
      .sort((a, b) => b.amountHome - a.amountHome);
  };

  const buildDayBreakdown = (
    exps: Expense[],
    stays: Stay[],
    transports: TransportLeg[]
  ): DaySpendPoint[] => {
    const byDay = new Map<string, { amountHome: number; count: number }>();
    const add = (dateStr: string, amt: number) => {
      const d = (dateStr || '').slice(0, 10);
      if (!d) return;
      const cur = byDay.get(d) ?? { amountHome: 0, count: 0 };
      cur.amountHome = Math.round((cur.amountHome + amt) * 100) / 100;
      cur.count += 1;
      byDay.set(d, cur);
    };
    for (const e of exps) add(e.expenseDate, expHome(e));
    for (const st of stays) add(st.checkIn, stayHome(st));
    for (const tr of transports) add(tr.startDate, transHome(tr));
    return Array.from(byDay.entries())
      .map(([date, v]) => ({ date, amountHome: v.amountHome, count: v.count }))
      .sort((a, b) => b.amountHome - a.amountHome);
  };

  const computeTotalHome = (exps: Expense[], stays: Stay[], transports: TransportLeg[]) =>
    Math.round(
      (exps.reduce((s, e) => s + expHome(e), 0) +
        stays.reduce((s, st) => s + stayHome(st), 0) +
        transports.reduce((s, tr) => s + transHome(tr), 0)) *
        100
    ) / 100;

  const buildFilterTags = (): string[] => {
    const tags: string[] = [];
    if (resolvedTrips.length === 1) tags.push(`📍 ${resolvedTrips[0].title}`);
    else if (resolvedTrips.length > 1) tags.push(`📍 ${resolvedTrips.length} trips`);
    if (plan.month) tags.push(`📅 ${formatMonthLabel(plan.month)}`);
    if (plan.year) tags.push(`🗓 ${plan.year}`);
    for (const c of includeCats) tags.push(`🏷 ${CATEGORY_LABELS[c]}`);
    for (const c of excludeCats) tags.push(`🚫 Excl. ${CATEGORY_LABELS[c]}`);
    if (plan.paymentMethod) {
      tags.push(formatPaymentMethodBadge(plan.paymentMethod));
    }
    if (plan.minAmountHome !== null) {
      tags.push(`≥ ${formatMoney(plan.minAmountHome, homeCurr)}`);
    }
    if (plan.maxAmountHome !== null) {
      tags.push(`≤ ${formatMoney(plan.maxAmountHome, homeCurr)}`);
    }
    return tags;
  };

  const buildFollowUps = (
    answer: LedgerAnswer,
    activeIntent: RichQueryIntent
  ): string[] => {
    const chips: string[] = [];
    const singleTrip = resolvedTrips.length === 1 ? resolvedTrips[0] : undefined;
    const otherTrip = dataset.trips.find((t) => !targetTripIds.has(t.id));

    if (activeIntent === 'geography') {
      chips.push('Which cities did I visit?');
      chips.push('List my trips');
      if (dataset.flights.length > 0) chips.push('How many miles did I fly?');
    } else if (activeIntent === 'trips_overview') {
      chips.push('How many countries have I visited?');
      if (targetTrips[0]) {
        chips.push(`Summarize my ${formatTripShortName(targetTrips[0])} trip`);
      }
      if (targetTrips.length >= 2) {
        chips.push(
          `Compare ${formatTripShortName(targetTrips[0])} vs ${formatTripShortName(targetTrips[1])}`
        );
      }
    } else if (activeIntent === 'payment_breakdown') {
      chips.push('How much per day?');
      chips.push('Biggest expense');
      if (singleTrip && otherTrip) {
        chips.push(`What about ${formatTripShortName(otherTrip)}?`);
      }
    } else if (
      activeIntent === 'spend_total' ||
      activeIntent === 'summary' ||
      activeIntent === 'budget_check'
    ) {
      if (filteredStays.length > 0 && !excludeCats.includes('lodging')) {
        chips.push('Exclude stays');
      }
      chips.push('How much per day?');
      if (singleTrip && singleTrip.budget > 0 && activeIntent !== 'budget_check') {
        chips.push('Check budget');
      }
      if (answer.categoryBreakdown.length >= 2) {
        const topNonStay = answer.categoryBreakdown.find((b) => b.category !== 'lodging');
        if (topNonStay && includeCats.length === 0) {
          chips.push(`Only ${CATEGORY_LABELS[topNonStay.category]}`);
        }
      }
      chips.push('Which day cost the most?');
      if (singleTrip && otherTrip) {
        chips.push(`Compare with ${formatTripShortName(otherTrip)}`);
      }
    } else if (activeIntent === 'daily_average' || activeIntent === 'day_breakdown') {
      if (filteredStays.length > 0 && !excludeCats.includes('lodging')) {
        chips.push('Exclude stays');
      }
      chips.push('Biggest expense');
      if (singleTrip && singleTrip.budget > 0) chips.push('Check budget');
      if (otherTrip) chips.push(`What about ${formatTripShortName(otherTrip)}?`);
    } else if (activeIntent === 'trip_compare') {
      chips.push('Exclude stays');
      chips.push('Compare food only');
      chips.push('Biggest expense');
    } else if (activeIntent === 'stays') {
      chips.push('Total spend excluding stays');
      chips.push('Summarize this trip');
    } else {
      if (singleTrip) {
        chips.push(`How much did I spend in ${formatTripShortName(singleTrip)}?`);
        chips.push('Which day cost the most?');
      } else {
        chips.push('How many countries have I visited?');
      }
      if (otherTrip) {
        chips.push(`What about ${formatTripShortName(otherTrip)}?`);
      }
    }

    return Array.from(new Set(chips)).slice(0, 3);
  };

  const appliedFilterTags = buildFilterTags();
  const activeCountryNames = scopedGeo.countryStamps.map((c) => c.country);

  const finalize = (
    answer: LedgerAnswer,
    deterministicReply: string,
    overrideIntent: RichQueryIntent = plan.intent
  ): LedgerPlanExecutionResult => ({
    answer,
    nextContext: {
      activeTripIds: resolvedTrips.map((t) => t.id),
      activeCountries: activeCountryNames,
      activeYear: plan.year,
      activeMonth: plan.month,
      includeCategories: includeCats,
      excludeCategories: excludeCats,
      paymentMethod: plan.paymentMethod ?? null,
      minAmountHome: plan.minAmountHome,
      maxAmountHome: plan.maxAmountHome,
      lastIntent: overrideIntent,
      lastSearchText: plan.searchText,
      lastToolSummary: answer.headline,
    },
    followUpChips: buildFollowUps(answer, overrideIntent),
    appliedFilterTags,
    deterministicReply,
  });

  // --- 0C. PAYMENT METHOD BREAKDOWN ("how did I pay?", "UPI vs Cash", "payment method breakdown") ---
  if (plan.intent === 'payment_breakdown') {
    const byPm = new Map<string, { amountHome: number; count: number }>();
    const addPm = (pm: string | undefined, amount: number) => {
      if (amount <= 0) return;
      const key = (pm || '').trim() || 'Unspecified';
      const cur = byPm.get(key) ?? { amountHome: 0, count: 0 };
      cur.amountHome = Math.round((cur.amountHome + amount) * 100) / 100;
      cur.count += 1;
      byPm.set(key, cur);
    };
    for (const e of filteredExpenses) addPm(e.paymentMethod, expHome(e));
    for (const st of filteredStays) addPm(st.paymentMethod, stayHome(st));
    for (const tr of filteredTransports) addPm(tr.paymentMethod, transHome(tr));

    const totalHome = computeTotalHome(filteredExpenses, filteredStays, filteredTransports);
    const entries = Array.from(byPm.entries())
      .map(([method, v]) => ({
        method,
        amountHome: v.amountHome,
        count: v.count,
        sharePct: totalHome > 0 ? Math.round((v.amountHome / totalHome) * 100) : 0,
      }))
      .sort((a, b) => b.amountHome - a.amountHome);

    const summaryLines = entries.map(
      (e) =>
        `${e.method === 'Unspecified' ? 'Unspecified' : formatPaymentMethodBadge(e.method)}: ${formatMoney(e.amountHome, homeCurr)} (${e.sharePct}%, ${e.count} ${e.count === 1 ? 'item' : 'items'})`
    );
    const headline =
      entries.length > 0
        ? `${formatMoney(totalHome, homeCurr)} across ${entries.length} ${entries.length === 1 ? 'Method' : 'Methods'}`
        : `No payment data in ${scopeLabel}`;
    const subline = entries.slice(0, 3).map((e) => `${e.method}: ${formatMoney(e.amountHome, homeCurr)}`).join(' · ');
    const detReply =
      entries.length > 0
        ? `Here's how you paid in ${scopeLabel} (${formatMoney(totalHome, homeCurr)} total): ${summaryLines.join('; ')}.`
        : `No spends with payment methods logged for ${scopeLabel} yet.`;

    return finalize(
      {
        kind: 'spend_total',
        displayMode: entries.length > 0 ? 'compact_spend' : 'text_only',
        headline,
        subline: subline || scopeLabel,
        metrics: entries.slice(0, 4).map((e) => ({
          label: e.method === 'Unspecified' ? 'Unspecified' : formatPaymentMethodBadge(e.method),
          value: formatMoney(e.amountHome, homeCurr),
        })),
        categoryBreakdown: buildBreakdown(filteredExpenses, filteredStays, filteredTransports),
        matchedExpenses: filteredExpenses.slice(0, 8).map((e) => ({
          expense: e,
          tripTitle: tripTitleOf(e.tripId),
          homeValue: expHome(e),
        })),
        matchedTrips: targetTrips.slice(0, 4),
        matchedStays: filteredStays.slice(0, 4).map((st) => ({
          stay: st,
          tripTitle: tripTitleOf(st.tripId),
          homeCost: stayHome(st),
        })),
        matchedFlights: [],
        matchedMemories: [],
        factSummaryForAi: [
          `Scope: ${scopeLabel}. Total spend: ${formatMoney(totalHome, homeCurr)}.`,
          `Payment method breakdown: ${summaryLines.join('; ') || 'none'}.`,
        ].join('\n'),
        prefersAiSummary: true,
      },
      detReply,
      'payment_breakdown'
    );
  }

  // --- 0A. GEOGRAPHY / COUNTRIES / CITIES / PASSPORT ---
  if (plan.intent === 'geography') {
    const countryMap = new Map<string, CountryStamp>();
    for (const c of scopedGeo.countryStamps) {
      countryMap.set(c.code.toUpperCase(), { ...c, cities: [...c.cities] });
    }
    // Defensive strict ISO-249 fallback for road/non-flight trips (never admits "Rasta Cafe" or "Europe")
    for (const t of targetTrips) {
      const tGeo = scopedGeo.byTripId[t.id];
      if (tGeo && tGeo.visitedCountries.length > 0) continue;
      const fallbackCountries = resolveTripFallbackCountries(t);
      for (const fc of fallbackCountries) {
        if (!countryMap.has(fc.code)) {
          countryMap.set(fc.code, {
            code: fc.code,
            country: fc.name,
            flag: fc.flag,
            date: t.startDate,
            lastVisitedDate: t.endDate || t.startDate,
            cities: [],
          });
        }
      }
    }

    const countries = Array.from(countryMap.values());
    const hubs = scopedGeo.transitHubs;
    const uniqueCities = Array.from(
      new Set([
        ...scopedGeo.visitedCities.map((c) => c.city).filter(Boolean),
        ...countries.flatMap((c) => c.cities).filter(Boolean),
      ])
    );
    const askedCities = /\b(?:cities|city|places)\b/.test(queryNorm);

    const countryLines = countries.map(
      (c) =>
        `${c.flag} ${c.country}${c.cities.length > 0 ? ` (${c.cities.join(', ')})` : ''}`
    );
    const hubLine =
      hubs.length > 0
        ? `Transit hubs (<24h airside layovers, not counted as visited countries): ${hubs
            .map((h) => `${h.flag} ${h.country} (${h.city} / ${h.iata})`)
            .join(', ')}.`
        : '';

    const headline = askedCities
      ? `${uniqueCities.length} ${uniqueCities.length === 1 ? 'City' : 'Cities'} across ${countries.length} ${countries.length === 1 ? 'Country' : 'Countries'}`
      : `${countries.length} ${countries.length === 1 ? 'Country' : 'Countries'} Visited`;
    const subline =
      countries.length > 0
        ? `${scopeLabel} · ${countries.map((c) => `${c.flag} ${c.country}`).join(', ')}`
        : `No visited countries recorded for ${scopeLabel} yet.`;

    const factSummaryForAi = [
      `Scope: ${scopeLabel} (${targetTrips.length} ${targetTrips.length === 1 ? 'trip' : 'trips'}).`,
      `Exact visited countries (${countries.length}): ${countryLines.join('; ') || 'none'}.`,
      uniqueCities.length > 0
        ? `Exact visited cities (${uniqueCities.length}): ${uniqueCities.join(', ')}.`
        : '',
      hubLine,
    ]
      .filter(Boolean)
      .join('\n');

    const detReply =
      countries.length > 0
        ? askedCities
          ? `You've visited ${uniqueCities.length} ${uniqueCities.length === 1 ? 'city' : 'cities'} across ${countries.length} ${countries.length === 1 ? 'country' : 'countries'} (${scopeLabel}): ${uniqueCities.slice(0, 12).join(', ')}.`
          : `You've visited ${countries.length} ${countries.length === 1 ? 'country' : 'countries'} across ${targetTrips.length} ${targetTrips.length === 1 ? 'trip' : 'trips'}: ${countries.map((c) => c.country).join(', ')}${hubs.length > 0 ? ` (plus ${hubs.map((h) => h.country).join(', ')} as transit layover)` : ''}.`
        : `No countries are logged for ${scopeLabel} yet.`;

    return finalize(
      {
        kind: 'geography',
        displayMode: 'geo_chips',
        headline,
        subline,
        metrics: [],
        categoryBreakdown: [],
        matchedCountries: countries,
        matchedTransitHubs: hubs,
        matchedExpenses: [],
        matchedTrips: targetTrips.slice(0, 6),
        matchedStays: [],
        matchedFlights: [],
        matchedMemories: [],
        factSummaryForAi,
        prefersAiSummary: true,
      },
      detReply,
      'geography'
    );
  }

  // --- 0B. TRIPS OVERVIEW ("list my trips", "longest trip?", "how many trips?") ---
  if (plan.intent === 'trips_overview') {
    const sortedTrips = [...targetTrips].sort((a, b) => b.startDate.localeCompare(a.startDate));
    const tripFacts = sortedTrips.map((t) => {
      const days = tripDurationDays(t);
      const tGeo = scopedGeo.byTripId[t.id];
      const countries =
        tGeo?.visitedCountries.map((c) => c.country).join(', ') ||
        resolveTripFallbackCountries(t).map((c) => c.name).join(', ') ||
        'Unspecified';
      const tFlights = dataset.flights.filter((f) => f.tripId === t.id).length;
      const tStays = dataset.stays.filter((s) => s.tripId === t.id).length;
      return `"${t.title}" (${t.startDate} to ${t.endDate}, ${days} days, countries: ${countries}, ${tFlights} flights, ${tStays} stays)`;
    });

    const longest = [...sortedTrips].sort((a, b) => tripDurationDays(b) - tripDurationDays(a))[0];
    const askedLongest = /\blongest\b/.test(queryNorm);
    const askedShortest = /\bshortest\b/.test(queryNorm);
    const shortest = [...sortedTrips].sort((a, b) => tripDurationDays(a) - tripDurationDays(b))[0];

    const headline =
      askedLongest && longest
        ? `${longest.title} (${tripDurationDays(longest)} days)`
        : askedShortest && shortest
        ? `${shortest.title} (${tripDurationDays(shortest)} days)`
        : `${sortedTrips.length} ${sortedTrips.length === 1 ? 'Trip' : 'Trips'} in ${scopeLabel}`;

    const detReply =
      askedLongest && longest
        ? `Your longest trip is ${longest.title} (${tripDurationDays(longest)} days, ${longest.startDate} to ${longest.endDate}).`
        : askedShortest && shortest
        ? `Your shortest trip is ${shortest.title} (${tripDurationDays(shortest)} days, ${shortest.startDate} to ${shortest.endDate}).`
        : sortedTrips.length > 0
        ? `You have ${sortedTrips.length} ${sortedTrips.length === 1 ? 'trip' : 'trips'} logged in ${scopeLabel}: ${sortedTrips.map((t) => `${t.title} (${tripDurationDays(t)}d)`).join(', ')}.`
        : `No trips logged for ${scopeLabel} yet.`;

    return finalize(
      {
        kind: 'trips_overview',
        displayMode: 'text_only',
        headline,
        subline: sortedTrips.map((t) => t.title).join(' · '),
        metrics: [],
        categoryBreakdown: [],
        matchedExpenses: [],
        matchedTrips: sortedTrips.slice(0, 6),
        matchedStays: [],
        matchedFlights: [],
        matchedMemories: [],
        factSummaryForAi: `Scope: ${scopeLabel}. Total trips: ${sortedTrips.length}.\nTrips:\n${tripFacts.join('\n')}`,
        prefersAiSummary: true,
      },
      detReply,
      'trips_overview'
    );
  }

  // --- 1. COMPARE TWO TRIPS ---
  if (plan.intent === 'trip_compare' && resolvedTrips.length >= 2) {
    const pair = resolvedTrips.slice(0, 2);
    const comparisons: MatchedTripComparison[] = pair.map((t) => {
      const tExps = dataset.expenses.filter(
        (e) => e.tripId === t.id && isCatAllowed(e.category)
      );
      const tFlights = dataset.flights.filter((f) => f.tripId === t.id);
      const tTrans = dataset.transports.filter((tr) => tr.tripId === t.id);
      const tPricedTrans = isCatAllowed('transit')
        ? tTrans.filter((tr) => (tr.costAmount ?? 0) > 0)
        : [];
      const tPricedStays = isCatAllowed('lodging')
        ? dataset.stays.filter((st) => st.tripId === t.id && (st.costCash ?? 0) > 0)
        : [];
      const totalHome = computeTotalHome(tExps, tPricedStays, tPricedTrans);
      const distKm =
        tFlights.reduce((s, f) => s + milesToKm(f.distanceMiles), 0) +
        tTrans.reduce((s, tr) => s + (tr.distanceKm ?? 0), 0);
      const bd = buildBreakdown(tExps, tPricedStays, tPricedTrans);
      return {
        trip: t,
        totalSpentHome: totalHome,
        expenseCount: tExps.length + tPricedStays.length + tPricedTrans.length,
        days: tripDurationDays(t),
        distanceLabel: formatDistance(distKm, dataset.distanceUnit),
        topCategory: bd[0]
          ? { category: bd[0].category, amountHome: bd[0].amountHome }
          : undefined,
      };
    });

    const diff =
      Math.round(
        Math.abs(comparisons[0].totalSpentHome - comparisons[1].totalSpentHome) * 100
      ) / 100;
    const higher =
      comparisons[0].totalSpentHome >= comparisons[1].totalSpentHome
        ? comparisons[0]
        : comparisons[1];

    const factSummaryForAi = comparisons
      .map(
        (c) =>
          `Trip "${c.trip.title}" (${c.trip.startDate} to ${c.trip.endDate}, ${c.days} days): total spent ${formatMoney(c.totalSpentHome, homeCurr)} (${formatMoney(c.totalSpentHome / c.days, homeCurr)}/day) across ${c.expenseCount} items, distance ${c.distanceLabel}${c.topCategory ? `, top category ${CATEGORY_LABELS[c.topCategory.category]} (${formatMoney(c.topCategory.amountHome, homeCurr)})` : ''}.`
      )
      .join('\n');

    const sub =
      diff > 0
        ? `${higher.trip.title} was ${formatMoney(diff, homeCurr)} higher in total spend.`
        : 'Both trips have identical recorded spend.';

    return finalize(
      {
        kind: 'compare',
        displayMode: 'compact_spend',
        headline: `${comparisons[0].trip.title} vs ${comparisons[1].trip.title}`,
        subline: sub,
        metrics: [
          {
            label: comparisons[0].trip.destinationCity || comparisons[0].trip.title,
            value: formatMoney(comparisons[0].totalSpentHome, homeCurr),
          },
          {
            label: comparisons[1].trip.destinationCity || comparisons[1].trip.title,
            value: formatMoney(comparisons[1].totalSpentHome, homeCurr),
          },
        ],
        categoryBreakdown: [],
        matchedExpenses: [],
        matchedTrips: pair,
        matchedStays: [],
        matchedFlights: [],
        matchedMemories: [],
        comparison: comparisons,
        factSummaryForAi,
        prefersAiSummary: true,
      },
      `${comparisons[0].trip.title} came to ${formatMoney(comparisons[0].totalSpentHome, homeCurr)} vs ${formatMoney(comparisons[1].totalSpentHome, homeCurr)} for ${comparisons[1].trip.title} — ${sub}`
    );
  }

  // --- 2. CATEGORY VS CATEGORY COMPARE ---
  if (plan.intent === 'category_compare' && includeCats.length >= 2) {
    const breakdown = buildBreakdown(filteredExpenses, filteredStays, filteredTransports);
    const catStats = includeCats.map((c) => {
      const hit = breakdown.find((b) => b.category === c);
      return {
        category: c,
        amountHome: hit?.amountHome ?? 0,
        count: hit?.count ?? 0,
      };
    });
    catStats.sort((a, b) => b.amountHome - a.amountHome);
    const winner = catStats[0];
    const runner = catStats[1];
    const diff = Math.round(Math.abs(winner.amountHome - runner.amountHome) * 100) / 100;

    const headline =
      diff > 0
        ? `${CATEGORY_LABELS[winner.category]} is higher by ${formatMoney(diff, homeCurr)}`
        : `${CATEGORY_LABELS[winner.category]} & ${CATEGORY_LABELS[runner.category]} are tied`;
    const subline = `${scopeLabel} · ${catStats
      .map((s) => `${CATEGORY_LABELS[s.category]} ${formatMoney(s.amountHome, homeCurr)}`)
      .join(' vs ')}`;

    return finalize(
      {
        kind: 'category_compare',
        displayMode: 'compact_spend',
        headline,
        subline,
        metrics: catStats.slice(0, 3).map((s) => ({
          label: CATEGORY_LABELS[s.category],
          value: formatMoney(s.amountHome, homeCurr),
        })),
        categoryBreakdown: catStats,
        matchedExpenses: [...filteredExpenses]
          .sort((a, b) => expHome(b) - expHome(a))
          .slice(0, 10)
          .map((e) => ({
            expense: e,
            tripTitle: tripTitleOf(e.tripId),
            homeValue: expHome(e),
          })),
        matchedTrips: targetTrips.slice(0, 4),
        matchedStays: filteredStays.slice(0, 6).map((stay) => ({
          stay,
          tripTitle: tripTitleOf(stay.tripId),
          homeCost: stayHome(stay),
        })),
        matchedFlights: [],
        matchedMemories: [],
        factSummaryForAi: `Category comparison in ${scopeLabel}: ${catStats
          .map((s) => `${CATEGORY_LABELS[s.category]} ${formatMoney(s.amountHome, homeCurr)} (${s.count} items)`)
          .join(' vs ')}. Difference: ${formatMoney(diff, homeCurr)}.`,
        prefersAiSummary: true,
      },
      `${headline} in ${scopeLabel} (${catStats
        .map((s) => `${CATEGORY_LABELS[s.category]}: ${formatMoney(s.amountHome, homeCurr)}`)
        .join(' vs ')}).`
    );
  }

  // --- 3. BUDGET CHECK ---
  if (plan.intent === 'budget_check') {
    const totalSpent = computeTotalHome(filteredExpenses, filteredStays, filteredTransports);
    const totalBudget =
      Math.round(
        targetTrips.reduce((s, t) => {
          if (!t.budget || t.budget <= 0) return s;
          const bCurr = (t.homeCurrency || homeCurr).toUpperCase();
          if (bCurr === homeCurr) return s + t.budget;
          return s + convertAmountToPreferred(t.budget, bCurr, homeCurr, dataset.fxRates).amount;
        }, 0) * 100
      ) / 100;
    const breakdown = buildBreakdown(filteredExpenses, filteredStays, filteredTransports);

    if (totalBudget <= 0) {
      return finalize(
        {
          kind: 'budget_check',
          displayMode: 'compact_spend',
          headline: `${formatMoney(totalSpent, homeCurr)} spent`,
          subline: `No budget is set for ${scopeLabel} yet — you can set one in Trip settings.`,
          metrics: [{ label: 'Total Spent', value: formatMoney(totalSpent, homeCurr) }],
          categoryBreakdown: [],
          matchedExpenses: [],
          matchedTrips: targetTrips.slice(0, 4),
          matchedStays: [],
          matchedFlights: [],
          matchedMemories: [],
          factSummaryForAi: `Scope: ${scopeLabel}. Total spent: ${formatMoney(totalSpent, homeCurr)}. No trip budget is configured yet.`,
          prefersAiSummary: true,
        },
        `You spent ${formatMoney(totalSpent, homeCurr)} in ${scopeLabel}, and there's no budget cap set on this trip yet.`
      );
    }

    const delta = Math.round((totalBudget - totalSpent) * 100) / 100;
    const pctUsed = Math.round((totalSpent / totalBudget) * 100);
    const isOver = delta < 0;
    const headline = isOver
      ? `Over budget by ${formatMoney(Math.abs(delta), homeCurr)}`
      : `Under budget by ${formatMoney(delta, homeCurr)}`;
    const subline = `${scopeLabel} · ${formatMoney(totalSpent, homeCurr)} of ${formatMoney(totalBudget, homeCurr)} (${pctUsed}% used)`;

    return finalize(
      {
        kind: 'budget_check',
        displayMode: 'compact_spend',
        headline,
        subline,
        metrics: [
          { label: 'Spent', value: formatMoney(totalSpent, homeCurr) },
          { label: 'Budget', value: formatMoney(totalBudget, homeCurr) },
          { label: isOver ? 'Over' : 'Remaining', value: formatMoney(Math.abs(delta), homeCurr) },
        ],
        categoryBreakdown: breakdown,
        matchedExpenses: [],
        matchedTrips: targetTrips.slice(0, 4),
        matchedStays: [],
        matchedFlights: [],
        matchedMemories: [],
        factSummaryForAi: `Budget check for ${scopeLabel}: spent ${formatMoney(totalSpent, homeCurr)} out of ${formatMoney(totalBudget, homeCurr)} budget (${pctUsed}% used; ${isOver ? `over by ${formatMoney(Math.abs(delta), homeCurr)}` : `${formatMoney(delta, homeCurr)} remaining`}). Top categories: ${breakdown
          .slice(0, 3)
          .map((b) => `${CATEGORY_LABELS[b.category]} ${formatMoney(b.amountHome, homeCurr)}`)
          .join(', ')}.`,
        prefersAiSummary: true,
      },
      `${isOver ? 'You went over' : "You're under"} your ${scopeLabel} budget by ${formatMoney(Math.abs(delta), homeCurr)} — ${formatMoney(totalSpent, homeCurr)} spent out of ${formatMoney(totalBudget, homeCurr)} (${pctUsed}%).`
    );
  }

  // --- 4. DAILY AVERAGE ---
  if (plan.intent === 'daily_average') {
    const totalHome = computeTotalHome(filteredExpenses, filteredStays, filteredTransports);
    const totalDays = Math.max(
      1,
      targetTrips.reduce((s, t) => s + tripDurationDays(t), 0)
    );
    const perDay = Math.round((totalHome / totalDays) * 100) / 100;
    const days = buildDayBreakdown(filteredExpenses, filteredStays, filteredTransports);

    return finalize(
      {
        kind: 'daily_average',
        displayMode: 'compact_spend',
        headline: `${formatMoney(perDay, homeCurr)} / day`,
        subline: `${scopeLabel} · ${formatMoney(totalHome, homeCurr)} across ${totalDays} ${totalDays === 1 ? 'day' : 'days'}`,
        metrics: [
          { label: 'Per Day', value: formatMoney(perDay, homeCurr) },
          { label: 'Total', value: formatMoney(totalHome, homeCurr) },
          { label: 'Days', value: String(totalDays) },
        ],
        categoryBreakdown: [],
        dayBreakdown: days.slice(0, 6),
        matchedExpenses: [],
        matchedTrips: targetTrips.slice(0, 4),
        matchedStays: [],
        matchedFlights: [],
        matchedMemories: [],
        factSummaryForAi: `Daily average in ${scopeLabel}: ${formatMoney(perDay, homeCurr)}/day (${formatMoney(totalHome, homeCurr)} total over ${totalDays} days).${days[0] ? ` Highest single day: ${days[0].date} (${formatMoney(days[0].amountHome, homeCurr)}).` : ''}`,
        prefersAiSummary: true,
      },
      `You averaged ${formatMoney(perDay, homeCurr)} per day in ${scopeLabel} (${formatMoney(totalHome, homeCurr)} across ${totalDays} days).`
    );
  }

  // --- 5. DAY-BY-DAY SPEND SPIKES ---
  if (plan.intent === 'day_breakdown') {
    const days = buildDayBreakdown(filteredExpenses, filteredStays, filteredTransports);
    const totalHome = computeTotalHome(filteredExpenses, filteredStays, filteredTransports);
    if (days.length === 0) {
      return finalize(
        {
          kind: 'day_breakdown',
          displayMode: 'text_only',
          headline: `No dated spend in ${scopeLabel}`,
          subline: 'Add bills or stays to see a day-by-day spending breakdown.',
          metrics: [],
          categoryBreakdown: [],
          dayBreakdown: [],
          matchedExpenses: [],
          matchedTrips: targetTrips.slice(0, 4),
          matchedStays: [],
          matchedFlights: [],
          matchedMemories: [],
          factSummaryForAi: `No dated expenses or stays found in ${scopeLabel}.`,
          prefersAiSummary: false,
        },
        `There are no dated expenses or stays logged for ${scopeLabel} yet.`
      );
    }

    const picked = plan.direction === 'lowest' ? days[days.length - 1] : days[0];
    const dayExps = filteredExpenses
      .filter((e) => e.expenseDate.startsWith(picked.date))
      .sort((a, b) => expHome(b) - expHome(a));
    const dayStays = filteredStays.filter((st) => st.checkIn.startsWith(picked.date));

    return finalize(
      {
        kind: 'day_breakdown',
        displayMode: 'compact_spend',
        headline: `${picked.date} — ${formatMoney(picked.amountHome, homeCurr)}`,
        subline: `${plan.direction === 'lowest' ? 'Lightest' : 'Most expensive'} day in ${scopeLabel} · ${picked.count} ${picked.count === 1 ? 'item' : 'items'}`,
        metrics: [
          {
            label: plan.direction === 'lowest' ? 'Lowest Day' : 'Peak Day',
            value: formatMoney(picked.amountHome, homeCurr),
          },
          { label: 'Active Days', value: String(days.length) },
          { label: 'Total', value: formatMoney(totalHome, homeCurr) },
        ],
        categoryBreakdown: [],
        dayBreakdown: days.slice(0, 6),
        matchedExpenses: dayExps.slice(0, 10).map((e) => ({
          expense: e,
          tripTitle: tripTitleOf(e.tripId),
          homeValue: expHome(e),
        })),
        matchedTrips: targetTrips.slice(0, 4),
        matchedStays: dayStays.map((stay) => ({
          stay,
          tripTitle: tripTitleOf(stay.tripId),
          homeCost: stayHome(stay),
        })),
        matchedFlights: [],
        matchedMemories: [],
        factSummaryForAi: `${plan.direction === 'lowest' ? 'Lightest' : 'Most expensive'} day in ${scopeLabel}: ${picked.date} with ${formatMoney(picked.amountHome, homeCurr)} across ${picked.count} items. All top days: ${days
          .slice(0, 5)
          .map((d) => `${d.date}: ${formatMoney(d.amountHome, homeCurr)} (${d.count})`)
          .join('; ')}.`,
        prefersAiSummary: true,
      },
      `${picked.date} was your ${plan.direction === 'lowest' ? 'lightest' : 'highest'} spending day in ${scopeLabel} at ${formatMoney(picked.amountHome, homeCurr)} across ${picked.count} ${picked.count === 1 ? 'item' : 'items'}.`
    );
  }

  // --- 6. AMOUNT THRESHOLD FILTER ("bills over ₹1,000", "under ₹500") ---
  if (plan.intent === 'threshold_filter') {
    const totalHome = computeTotalHome(filteredExpenses, filteredStays, filteredTransports);
    const totalCount =
      filteredExpenses.length + filteredStays.length + filteredTransports.length;
    const rangeLabel =
      plan.minAmountHome !== null && plan.maxAmountHome !== null
        ? `between ${formatMoney(plan.minAmountHome, homeCurr)} and ${formatMoney(plan.maxAmountHome, homeCurr)}`
        : plan.minAmountHome !== null
        ? `over ${formatMoney(plan.minAmountHome, homeCurr)}`
        : `under ${formatMoney(plan.maxAmountHome ?? 0, homeCurr)}`;
    const sortedBills = [...filteredExpenses].sort((a, b) => expHome(b) - expHome(a));
    const sortedStays = [...filteredStays].sort((a, b) => stayHome(b) - stayHome(a));

    return finalize(
      {
        kind: 'threshold_filter',
        displayMode: totalCount > 0 ? 'matched_items' : 'text_only',
        headline:
          totalCount > 0
            ? `${totalCount} ${totalCount === 1 ? 'item' : 'items'} ${rangeLabel}`
            : `No items ${rangeLabel}`,
        subline: `${scopeLabel} · Combined total ${formatMoney(totalHome, homeCurr)}`,
        metrics: [
          { label: 'Matched', value: String(totalCount) },
          { label: `Total (${homeCurr})`, value: formatMoney(totalHome, homeCurr) },
        ],
        categoryBreakdown: [],
        matchedExpenses: sortedBills.slice(0, 15).map((e) => ({
          expense: e,
          tripTitle: tripTitleOf(e.tripId),
          homeValue: expHome(e),
        })),
        matchedTrips: targetTrips.slice(0, 4),
        matchedStays: sortedStays.slice(0, 8).map((stay) => ({
          stay,
          tripTitle: tripTitleOf(stay.tripId),
          homeCost: stayHome(stay),
        })),
        matchedFlights: [],
        matchedMemories: [],
        factSummaryForAi: `Items ${rangeLabel} in ${scopeLabel}: ${totalCount} items totaling ${formatMoney(totalHome, homeCurr)}. Top matches: ${[
          ...sortedStays.slice(0, 3).map((st) => `${st.name} ${formatMoney(stayHome(st), homeCurr)}`),
          ...sortedBills.slice(0, 5).map((e) => `${e.merchant} ${formatMoney(expHome(e), homeCurr)}`),
        ].join('; ')}.`,
        prefersAiSummary: true,
      },
      totalCount > 0
        ? `Found ${totalCount} ${totalCount === 1 ? 'entry' : 'entries'} ${rangeLabel} in ${scopeLabel}, totaling ${formatMoney(totalHome, homeCurr)}.`
        : `No bills or stays ${rangeLabel} were found in ${scopeLabel}.`
    );
  }

  // --- 7. TRIP / YEAR SUMMARY ---
  if (plan.intent === 'summary') {
    const totalHome = computeTotalHome(filteredExpenses, filteredStays, filteredTransports);
    const distKm =
      scopedFlights.reduce((s, f) => s + milesToKm(f.distanceMiles), 0) +
      scopedTransports.reduce((s, tr) => s + (tr.distanceKm ?? 0), 0);
    const breakdown = buildBreakdown(filteredExpenses, filteredStays, filteredTransports);
    const topMerchants = [...filteredExpenses]
      .sort((a, b) => expHome(b) - expHome(a))
      .slice(0, 5);
    const staySummaryParts = scopedStays
      .slice(0, 4)
      .map((s) =>
        (s.costCash ?? 0) > 0 ? `${s.name} (${formatMoney(stayHome(s), homeCurr)})` : s.name
      );
    const memTitles = scopedMemories
      .filter((m) => m.isHighlight)
      .concat(scopedMemories.filter((m) => !m.isHighlight))
      .slice(0, 4)
      .map((m) => m.title);

    const summaryCountParts: string[] = [];
    if (
      filteredExpenses.length > 0 ||
      (filteredStays.length === 0 && filteredTransports.length === 0)
    ) {
      summaryCountParts.push(
        `${filteredExpenses.length} ${filteredExpenses.length === 1 ? 'bill' : 'bills'}`
      );
    }
    if (filteredStays.length > 0) {
      summaryCountParts.push(
        `${filteredStays.length} ${filteredStays.length === 1 ? 'stay' : 'stays'}`
      );
    }
    if (filteredTransports.length > 0) {
      summaryCountParts.push(
        `${filteredTransports.length} ${filteredTransports.length === 1 ? 'transport' : 'transports'}`
      );
    }

    const countrySummary =
      scopedGeo.countryStamps.length > 0
        ? `Countries visited: ${scopedGeo.countryStamps.map((c) => c.country).join(', ')}.`
        : '';

    const factLines = [
      `Scope: ${scopeLabel} (${targetTrips.length} ${targetTrips.length === 1 ? 'trip' : 'trips'})`,
      countrySummary,
      `Total spend (including stays & transit): ${formatMoney(totalHome, homeCurr)} across ${summaryCountParts.join(', ')}.`,
      breakdown.length > 0
        ? `Category totals: ${breakdown
            .slice(0, 5)
            .map((b) => `${CATEGORY_LABELS[b.category]} ${formatMoney(b.amountHome, homeCurr)} (${b.count})`)
            .join(', ')}.`
        : 'No expenses logged yet.',
      distKm > 0
        ? `Travel distance: ${formatDistance(distKm, dataset.distanceUnit)} (${scopedFlights.length} flights, ${scopedTransports.length} ground legs).`
        : '',
      staySummaryParts.length > 0 ? `Stays: ${staySummaryParts.join(', ')}.` : '',
      memTitles.length > 0 ? `Highlights: ${memTitles.join(', ')}.` : '',
    ].filter(Boolean);

    const dossier = buildTripDataDossier(targetTrips, dataset, 2200, scopedGeo);

    return finalize(
      {
        kind: 'summary',
        displayMode: 'compact_spend',
        headline: `${scopeLabel} Recap`,
        subline: `${formatMoney(totalHome, homeCurr)} spent · ${summaryCountParts.join(' · ')}${scopedMemories.length > 0 ? ` · ${scopedMemories.length} ${scopedMemories.length === 1 ? 'memory' : 'memories'}` : ''}`,
        metrics: [
          { label: 'Total Spend', value: formatMoney(totalHome, homeCurr) },
          { label: 'Bills', value: String(filteredExpenses.length) },
          ...(distKm > 0
            ? [{ label: 'Distance', value: formatDistance(distKm, dataset.distanceUnit) }]
            : []),
          ...(scopedStays.length > 0
            ? [{ label: 'Stays', value: String(scopedStays.length) }]
            : []),
        ],
        categoryBreakdown: breakdown,
        matchedExpenses: topMerchants.map((e) => ({
          expense: e,
          tripTitle: tripTitleOf(e.tripId),
          homeValue: expHome(e),
        })),
        matchedTrips: targetTrips.slice(0, 6),
        matchedStays: scopedStays.slice(0, 5).map((stay) => ({
          stay,
          tripTitle: tripTitleOf(stay.tripId),
          homeCost: stayHome(stay),
        })),
        matchedFlights: scopedFlights.slice(0, 5).map((flight) => ({
          flight,
          tripTitle: tripTitleOf(flight.tripId),
        })),
        matchedMemories: scopedMemories.slice(0, 5).map((memory) => ({
          memory,
          tripTitle: tripTitleOf(memory.tripId),
        })),
        factSummaryForAi: factLines.join('\n'),
        tripDossier: dossier,
        prefersAiSummary: true,
      },
      `Here's your ${scopeLabel} recap: ${formatMoney(totalHome, homeCurr)} total across ${summaryCountParts.join(', ')}.`
    );
  }

  // --- 8. FLIGHTS & DISTANCE ---
  if (plan.intent === 'flights_distance') {
    const queryWords = tokenize(queryNorm).filter(
      (w) =>
        !STOP_WORDS.has(w) &&
        ![
          'miles',
          'km',
          'kilometers',
          'distance',
          'far',
          'flew',
          'fly',
          'flights',
          'flight',
          'airline',
          'airlines',
        ].includes(w)
    );
    const matchingFlights =
      queryWords.length > 0
        ? scopedFlights.filter((f) => {
            const hay = normalize(
              `${f.airlineName} ${f.airlineCode} ${f.flightNumber} ${f.originIata} ${f.originCity} ${f.destIata} ${f.destCity} ${f.pnr || ''}`
            );
            return queryWords.some((w) => hay.includes(w));
          })
        : scopedFlights;
    const finalFlights = matchingFlights.length > 0 ? matchingFlights : scopedFlights;
    const totalFlightMiles = finalFlights.reduce((s, f) => s + (f.distanceMiles || 0), 0);
    const totalGroundKm = scopedTransports.reduce((s, tr) => s + (tr.distanceKm || 0), 0);
    const totalKm =
      milesToKm(totalFlightMiles) +
      (matchingFlights.length === scopedFlights.length ? totalGroundKm : 0);

    return finalize(
      {
        kind: 'flights_distance',
        displayMode: finalFlights.length > 0 ? 'matched_items' : 'text_only',
        headline:
          finalFlights.length > 0
            ? `${formatDistance(totalKm, dataset.distanceUnit)} across ${finalFlights.length} ${finalFlights.length === 1 ? 'flight' : 'flights'}`
            : `No flights recorded for ${scopeLabel}`,
        subline:
          finalFlights.length > 0
            ? `${scopeLabel} · ${Math.round(totalFlightMiles).toLocaleString()} air miles logged`
            : 'Scan a boarding pass or e-ticket PDF to log flights automatically.',
        metrics: [
          { label: 'Flights', value: String(finalFlights.length) },
          { label: 'Distance', value: formatDistance(totalKm, dataset.distanceUnit) },
        ],
        categoryBreakdown: [],
        matchedExpenses: [],
        matchedTrips: targetTrips.slice(0, 4),
        matchedStays: [],
        matchedFlights: finalFlights.slice(0, 12).map((flight) => ({
          flight,
          tripTitle: tripTitleOf(flight.tripId),
        })),
        matchedMemories: [],
        factSummaryForAi: `Scope: ${scopeLabel}. Flights: ${finalFlights.length}, total distance ${formatDistance(totalKm, dataset.distanceUnit)} (${Math.round(totalFlightMiles).toLocaleString()} air miles). Routes: ${finalFlights
          .slice(0, 8)
          .map(
            (f) =>
              `${f.airlineName} ${f.flightNumber} ${f.originIata}->${f.destIata} (${f.departureTime.slice(0, 10)}${f.pnr ? `, PNR ${f.pnr}` : ''})`
          )
          .join('; ')}.`,
        prefersAiSummary: false,
      },
      finalFlights.length > 0
        ? `You logged ${formatDistance(totalKm, dataset.distanceUnit)} across ${finalFlights.length} ${finalFlights.length === 1 ? 'flight' : 'flights'} in ${scopeLabel}.`
        : `No flights are recorded for ${scopeLabel} yet.`
    );
  }

  // --- 9. STAYS / HOTELS ---
  if (plan.intent === 'stays') {
    const totalNights = scopedStays.reduce((s, st) => s + Math.max(1, st.nights || 1), 0);
    const totalCashHome =
      Math.round(scopedStays.reduce((s, st) => s + stayHome(st), 0) * 100) / 100;
    return finalize(
      {
        kind: 'stays',
        displayMode: scopedStays.length > 0 ? 'matched_items' : 'text_only',
        headline:
          scopedStays.length > 0
            ? `${scopedStays.length} ${scopedStays.length === 1 ? 'Stay' : 'Stays'} in ${scopeLabel}`
            : `No stays recorded for ${scopeLabel}`,
        subline:
          scopedStays.length > 0
            ? `${totalNights} total ${totalNights === 1 ? 'night' : 'nights'} · ${formatMoney(totalCashHome, homeCurr)}`
            : 'Add or scan a hotel confirmation to see stays here.',
        metrics: [
          { label: 'Stays', value: String(scopedStays.length) },
          { label: 'Nights', value: String(totalNights) },
          ...(totalCashHome > 0
            ? [{ label: 'Total Cost', value: formatMoney(totalCashHome, homeCurr) }]
            : []),
        ],
        categoryBreakdown: [],
        matchedExpenses: [],
        matchedTrips: targetTrips.slice(0, 4),
        matchedStays: scopedStays.slice(0, 12).map((stay) => ({
          stay,
          tripTitle: tripTitleOf(stay.tripId),
          homeCost: stayHome(stay),
        })),
        matchedFlights: [],
        matchedMemories: [],
        factSummaryForAi: `Scope: ${scopeLabel}. Stays (${scopedStays.length}, ${totalNights} nights, ${formatMoney(totalCashHome, homeCurr)}): ${scopedStays
          .map(
            (st) =>
              `${st.name} (${st.checkIn} to ${st.checkOut}, ${st.nights}n, ${formatMoney(st.costCash, st.currency)}${st.confirmationCode ? `, conf ${st.confirmationCode}` : ''})`
          )
          .join('; ')}.`,
        prefersAiSummary: false,
      },
      scopedStays.length > 0
        ? `You had ${scopedStays.length} ${scopedStays.length === 1 ? 'stay' : 'stays'} (${totalNights} nights, ${formatMoney(totalCashHome, homeCurr)}) in ${scopeLabel}: ${scopedStays.map((s) => s.name).join(', ')}.`
        : `No stays are logged for ${scopeLabel} yet.`
    );
  }

  // --- 10. MEMORIES ---
  if (plan.intent === 'memories') {
    return finalize(
      {
        kind: 'memories',
        displayMode: scopedMemories.length > 0 ? 'matched_items' : 'text_only',
        headline: `${scopedMemories.length} ${scopedMemories.length === 1 ? 'Memory' : 'Memories'} in ${scopeLabel}`,
        subline:
          scopedMemories.length > 0
            ? `Showing saved stories and highlights for ${scopeLabel}.`
            : 'No memories matched that query yet.',
        metrics: [{ label: 'Memories', value: String(scopedMemories.length) }],
        categoryBreakdown: [],
        matchedExpenses: [],
        matchedTrips: targetTrips.slice(0, 4),
        matchedStays: [],
        matchedFlights: [],
        matchedMemories: scopedMemories.slice(0, 12).map((memory) => ({
          memory,
          tripTitle: tripTitleOf(memory.tripId),
        })),
        factSummaryForAi: `Scope: ${scopeLabel}. ${scopedMemories.length} memories: ${scopedMemories
          .slice(0, 8)
          .map(
            (m) =>
              `${m.title}${m.placeName ? ` at ${m.placeName}` : ''} (${m.capturedAt.slice(0, 10)}${m.note ? `: ${m.note.slice(0, 60)}` : ''})`
          )
          .join('; ')}.`,
        prefersAiSummary: false,
      },
      scopedMemories.length > 0
        ? `Found ${scopedMemories.length} saved ${scopedMemories.length === 1 ? 'memory' : 'memories'} for ${scopeLabel}.`
        : `No memories saved for ${scopeLabel} yet.`
    );
  }

  // --- 11. SUPERLATIVE ("biggest expense", "most expensive stay", "top spending category") ---
  if (plan.intent === 'superlative') {
    const isCheapest = plan.direction === 'lowest';
    if (includeCats.includes('lodging') && filteredStays.length > 0) {
      const sortedStays = [...filteredStays].sort((a, b) => {
        const diff = stayHome(b) - stayHome(a);
        return isCheapest ? -diff : diff;
      });
      const top = sortedStays[0];
      const topCost = stayHome(top);
      return finalize(
        {
          kind: 'superlative',
          displayMode: 'matched_items',
          headline: `${top.name} — ${formatMoney(topCost, homeCurr)}`,
          subline: `${isCheapest ? 'Lowest-cost' : 'Most expensive'} stay in ${scopeLabel} (${top.nights} ${top.nights === 1 ? 'night' : 'nights'}, ${top.checkIn})`,
          metrics: [
            { label: 'Stay Cost', value: formatMoney(topCost, homeCurr) },
            { label: 'Nights', value: String(top.nights) },
          ],
          categoryBreakdown: [],
          matchedExpenses: [],
          matchedTrips: targetTrips.slice(0, 3),
          matchedStays: sortedStays.slice(0, 5).map((stay) => ({
            stay,
            tripTitle: tripTitleOf(stay.tripId),
            homeCost: stayHome(stay),
          })),
          matchedFlights: [],
          matchedMemories: [],
          factSummaryForAi: `${isCheapest ? 'Lowest-cost' : 'Most expensive'} stay in ${scopeLabel}: ${top.name} (${formatMoney(topCost, homeCurr)}, ${top.nights} nights, ${top.checkIn}).`,
          prefersAiSummary: false,
        },
        `Your ${isCheapest ? 'lowest-cost' : 'most expensive'} stay in ${scopeLabel} was ${top.name} at ${formatMoney(topCost, homeCurr)}.`
      );
    }

    const sorted = [...filteredExpenses].sort((a, b) => {
      const diff = expHome(b) - expHome(a);
      return isCheapest ? -diff : diff;
    });
    const sortedStays = [...filteredStays].sort((a, b) => {
      const diff = stayHome(b) - stayHome(a);
      return isCheapest ? -diff : diff;
    });
    const breakdown = buildBreakdown(filteredExpenses, filteredStays, filteredTransports);

    if (/\bcategory\b/.test(queryNorm) && breakdown.length > 0) {
      const topCat = isCheapest ? breakdown[breakdown.length - 1] : breakdown[0];
      return finalize(
        {
          kind: 'superlative',
          displayMode: 'compact_spend',
          headline: `${CATEGORY_LABELS[topCat.category]} — ${formatMoney(topCat.amountHome, homeCurr)}`,
          subline: `${isCheapest ? 'Smallest' : 'Top'} spending category in ${scopeLabel} (${topCat.count} ${topCat.count === 1 ? 'item' : 'items'})`,
          metrics: [
            {
              label: CATEGORY_LABELS[topCat.category],
              value: formatMoney(topCat.amountHome, homeCurr),
            },
            { label: 'Items', value: String(topCat.count) },
          ],
          categoryBreakdown: breakdown,
          matchedExpenses: sorted.slice(0, 5).map((e) => ({
            expense: e,
            tripTitle: tripTitleOf(e.tripId),
            homeValue: expHome(e),
          })),
          matchedTrips: targetTrips.slice(0, 3),
          matchedStays: sortedStays.slice(0, 5).map((stay) => ({
            stay,
            tripTitle: tripTitleOf(stay.tripId),
            homeCost: stayHome(stay),
          })),
          matchedFlights: [],
          matchedMemories: [],
          factSummaryForAi: `${isCheapest ? 'Smallest' : 'Top'} spending category in ${scopeLabel}: ${CATEGORY_LABELS[topCat.category]} with ${formatMoney(topCat.amountHome, homeCurr)} across ${topCat.count} items.`,
          prefersAiSummary: false,
        },
        `${CATEGORY_LABELS[topCat.category]} was your ${isCheapest ? 'smallest' : 'top'} spending category in ${scopeLabel} at ${formatMoney(topCat.amountHome, homeCurr)}.`
      );
    }

    type RankedSpendEntry = {
      title: string;
      amountHome: number;
      date: string;
      category: ExpenseCategory;
    };
    const allRanked: RankedSpendEntry[] = [
      ...filteredExpenses.map((e) => ({
        title: e.merchant,
        amountHome: expHome(e),
        date: e.expenseDate,
        category: e.category,
      })),
      ...filteredStays.map((st) => ({
        title: st.name,
        amountHome: stayHome(st),
        date: st.checkIn,
        category: 'lodging' as ExpenseCategory,
      })),
      ...filteredTransports.map((tr) => ({
        title: tr.title || `${tr.origin} → ${tr.destination}`,
        amountHome: transHome(tr),
        date: tr.startDate,
        category: 'transit' as ExpenseCategory,
      })),
    ].sort((a, b) => {
      const diff = b.amountHome - a.amountHome;
      return isCheapest ? -diff : diff;
    });

    if (allRanked.length > 0) {
      const top = allRanked[0];
      const runnersUp = allRanked.slice(1, 4);
      const runnerText =
        runnersUp.length > 0
          ? ` Next ${isCheapest ? 'smallest' : 'largest'}: ${runnersUp
              .map(
                (r, idx) =>
                  `#${idx + 2} ${r.title} (${CATEGORY_LABELS[r.category]}) at ${formatMoney(r.amountHome, homeCurr)} on ${r.date}`
              )
              .join('; ')}.`
          : '';
      return finalize(
        {
          kind: 'superlative',
          displayMode: 'compact_spend',
          headline: `${top.title} — ${formatMoney(top.amountHome, homeCurr)}`,
          subline: `${isCheapest ? 'Smallest' : 'Biggest'} expense in ${scopeLabel} · ${top.date} (${CATEGORY_LABELS[top.category]})`,
          metrics: [
            {
              label: isCheapest ? 'Lowest' : 'Highest',
              value: formatMoney(top.amountHome, homeCurr),
            },
            { label: 'Category', value: CATEGORY_LABELS[top.category] },
          ],
          categoryBreakdown: [],
          matchedExpenses: sorted.slice(0, 6).map((e) => ({
            expense: e,
            tripTitle: tripTitleOf(e.tripId),
            homeValue: expHome(e),
          })),
          matchedTrips: targetTrips.slice(0, 3),
          matchedStays: sortedStays.slice(0, 5).map((stay) => ({
            stay,
            tripTitle: tripTitleOf(stay.tripId),
            homeCost: stayHome(stay),
          })),
          matchedFlights: [],
          matchedMemories: [],
          factSummaryForAi: `${isCheapest ? 'Smallest' : 'Biggest'} single spend in ${scopeLabel}: #1 ${top.title} (${CATEGORY_LABELS[top.category]}) for ${formatMoney(top.amountHome, homeCurr)} on ${top.date}.${runnerText}`,
          prefersAiSummary: false,
        },
        `Your ${isCheapest ? 'smallest' : 'biggest'} expense in ${scopeLabel} was ${top.title} for ${formatMoney(top.amountHome, homeCurr)} on ${top.date}.`
      );
    }
  }

  // --- 12. SPEND TOTAL BY TRIP / CATEGORY / EXCLUSION / YEAR / MONTH ---
  if (plan.intent === 'spend_total') {
    const totalHome = computeTotalHome(filteredExpenses, filteredStays, filteredTransports);
    const byLocalCurr = new Map<string, number>();
    for (const e of filteredExpenses) {
      const c = (e.localCurrency || homeCurr).toUpperCase();
      byLocalCurr.set(c, (byLocalCurr.get(c) ?? 0) + e.localAmount);
    }
    for (const st of filteredStays) {
      const c = (st.currency || homeCurr).toUpperCase();
      byLocalCurr.set(c, (byLocalCurr.get(c) ?? 0) + st.costCash);
    }
    for (const tr of filteredTransports) {
      const c = (tr.currency || homeCurr).toUpperCase();
      byLocalCurr.set(c, (byLocalCurr.get(c) ?? 0) + (tr.costAmount ?? 0));
    }
    const localParts = Array.from(byLocalCurr.entries()).map(([c, amt]) =>
      formatMoney(amt, c)
    );
    const catLabel =
      includeCats.length > 0
        ? includeCats.map((c) => CATEGORY_LABELS[c]).join(' & ')
        : excludeCats.length > 0
        ? `Excl. ${excludeCats.map((c) => CATEGORY_LABELS[c]).join(', ')}`
        : 'All Categories';
    const breakdown = buildBreakdown(filteredExpenses, filteredStays, filteredTransports);
    const sorted = [...filteredExpenses].sort(
      (a, b) => b.expenseDate.localeCompare(a.expenseDate) || expHome(b) - expHome(a)
    );
    const topByAmount = [...filteredExpenses].sort(
      (a, b) => expHome(b) - expHome(a) || b.expenseDate.localeCompare(a.expenseDate)
    );
    const sortedStays = [...filteredStays].sort(
      (a, b) => stayHome(b) - stayHome(a) || b.checkIn.localeCompare(a.checkIn)
    );

    const countParts: string[] = [];
    if (
      filteredExpenses.length > 0 ||
      (filteredStays.length === 0 && filteredTransports.length === 0)
    ) {
      countParts.push(
        `${filteredExpenses.length} ${filteredExpenses.length === 1 ? 'bill' : 'bills'}`
      );
    }
    if (filteredStays.length > 0) {
      countParts.push(
        `${filteredStays.length} ${filteredStays.length === 1 ? 'stay' : 'stays'}`
      );
    }
    if (filteredTransports.length > 0) {
      countParts.push(
        `${filteredTransports.length} ${filteredTransports.length === 1 ? 'transport' : 'transports'}`
      );
    }

    const totalEntries =
      filteredExpenses.length + filteredStays.length + filteredTransports.length;

    const stayFactText =
      sortedStays.length > 0
        ? ` Stays (included in total): ${sortedStays
            .slice(0, 5)
            .map(
              (st) =>
                `${st.name} ${formatMoney(st.costCash, st.currency)} (${st.nights}n, ${st.checkIn})`
            )
            .join('; ')}.`
        : '';
    const transportFactText =
      filteredTransports.length > 0
        ? ` Ground transport: ${filteredTransports
            .slice(0, 4)
            .map(
              (tr) =>
                `${tr.title || tr.destination} ${formatMoney(tr.costAmount ?? 0, tr.currency || homeCurr)}`
            )
            .join('; ')}.`
        : '';
    const billFactText =
      topByAmount.length > 0
        ? ` Largest bills (highest first): ${topByAmount
            .slice(0, 5)
            .map(
              (e) =>
                `${e.merchant} ${formatMoney(e.localAmount, e.localCurrency)} on ${e.expenseDate}`
            )
            .join('; ')}.`
        : '';

    return finalize(
      {
        kind: 'spend_total',
        displayMode: 'compact_spend',
        headline: formatMoney(totalHome, homeCurr),
        subline: `${catLabel} in ${scopeLabel} · ${countParts.join(' · ')}${localParts.length > 1 ? ` (${localParts.join(' + ')})` : ''}`,
        metrics: [
          { label: `Total (${homeCurr})`, value: formatMoney(totalHome, homeCurr) },
          ...(filteredExpenses.length > 0
            ? [{ label: 'Bills', value: String(filteredExpenses.length) }]
            : []),
          ...(filteredStays.length > 0
            ? [
                {
                  label: filteredStays.length === 1 ? 'Stay' : 'Stays',
                  value: String(filteredStays.length),
                },
              ]
            : []),
          ...(filteredTransports.length > 0
            ? [{ label: 'Transit', value: String(filteredTransports.length) }]
            : []),
          ...(totalEntries > 0 &&
          filteredStays.length === 0 &&
          filteredTransports.length === 0
            ? [
                {
                  label: 'Avg / Bill',
                  value: formatMoney(totalHome / totalEntries, homeCurr),
                },
              ]
            : []),
        ],
        categoryBreakdown: breakdown,
        matchedExpenses: sorted.slice(0, 15).map((e) => ({
          expense: e,
          tripTitle: tripTitleOf(e.tripId),
          homeValue: expHome(e),
        })),
        matchedTrips: targetTrips.slice(0, 4),
        matchedStays: sortedStays.slice(0, 10).map((stay) => ({
          stay,
          tripTitle: tripTitleOf(stay.tripId),
          homeCost: stayHome(stay),
        })),
        matchedFlights: [],
        matchedMemories: [],
        factSummaryForAi: `Scope: ${scopeLabel}, Filter: ${catLabel}. Exact total: ${formatMoney(totalHome, homeCurr)} across ${countParts.join(', ')}${localParts.length > 0 ? ` (${localParts.join(', ')})` : ''}.${stayFactText}${transportFactText}${billFactText}`,
        prefersAiSummary: false,
      },
      `You spent ${formatMoney(totalHome, homeCurr)} (${catLabel}) in ${scopeLabel} across ${countParts.join(', ')}.`
    );
  }

  // --- 13. OPEN-ENDED TRIP Q&A (Chat-First: Text Only, Full Trip Dossier, ZERO noisy card dump!) ---
  if (plan.intent === 'open_qa') {
    const dossier = buildTripDataDossier(targetTrips, dataset, 2300, scopedGeo);
    return finalize(
      {
        kind: 'open_qa',
        displayMode: 'text_only',
        headline: scopeLabel,
        subline: '',
        metrics: [],
        categoryBreakdown: [],
        matchedExpenses: [],
        matchedTrips: targetTrips.slice(0, 3),
        matchedStays: [],
        matchedFlights: [],
        matchedMemories: [],
        factSummaryForAi: dossier,
        tripDossier: dossier,
        prefersAiSummary: true,
      },
      `Here's what I have in your ledger for ${scopeLabel} — ask me anything specific about stops, flights, stays, memories, or costs!`,
      'open_qa'
    );
  }

  // --- 14. DEEP RECEIPT LINE-ITEM & CROSS-LEDGER SEARCH ---
  const searchNeedle = (plan.searchText || queryNorm).trim();
  const searchWords = tokenize(searchNeedle).filter((w) => !STOP_WORDS.has(w));
  const effectiveWords = searchWords.length > 0 ? searchWords : tokenize(searchNeedle);

  const matchesAllWords = (haystack: string): boolean => {
    const low = normalize(haystack);
    if (searchNeedle && low.includes(searchNeedle)) return true;
    return effectiveWords.length > 0 && effectiveWords.every((w) => low.includes(w));
  };

  const matchedExpHits: MatchedExpenseHit[] = [];
  for (const e of filteredExpenses) {
    const combined = `${e.merchant} ${e.notes || ''} ${e.receiptRawText || ''} ${tripTitleOf(e.tripId)}`;
    if (matchesAllWords(combined)) {
      const ocrSnippet =
        extractMatchingOcrLine(e.receiptRawText, searchNeedle) ||
        (e.notes && matchesAllWords(e.notes) ? e.notes.slice(0, 96) : undefined);
      matchedExpHits.push({
        expense: e,
        tripTitle: tripTitleOf(e.tripId),
        homeValue: expHome(e),
        ocrSnippet,
      });
    }
  }
  matchedExpHits.sort((a, b) => b.expense.expenseDate.localeCompare(a.expense.expenseDate));

  const matchedStays = scopedStays
    .filter((st) =>
      matchesAllWords(
        `${st.name} ${st.address || ''} ${st.confirmationCode || ''} ${st.notes || ''}`
      )
    )
    .map((stay) => ({
      stay,
      tripTitle: tripTitleOf(stay.tripId),
      homeCost: stayHome(stay),
    }));

  const matchedFlights = scopedFlights
    .filter((f) =>
      matchesAllWords(
        `${f.airlineName} ${f.airlineCode} ${f.flightNumber} ${f.originIata} ${f.originCity} ${f.destIata} ${f.destCity} ${f.pnr || ''}`
      )
    )
    .map((flight) => ({
      flight,
      tripTitle: tripTitleOf(flight.tripId),
    }));

  const matchedMemories = scopedMemories
    .filter((m) =>
      matchesAllWords(`${m.title} ${m.note} ${m.placeName || ''} ${m.moodSticker || ''}`)
    )
    .map((memory) => ({
      memory,
      tripTitle: tripTitleOf(memory.tripId),
    }));

  const matchedTrips =
    resolvedTrips.length > 0
      ? resolvedTrips
      : dataset.trips.filter((t) =>
          matchesAllWords(`${t.title} ${t.destinationCity} ${t.destinationCountry}`)
        );

  const totalHits =
    matchedExpHits.length +
    matchedStays.length +
    matchedFlights.length +
    matchedMemories.length;

  const matchedExpSumHome =
    Math.round(matchedExpHits.reduce((s, h) => s + h.homeValue, 0) * 100) / 100;

  if (totalHits === 0 && matchedTrips.length === 0) {
    // Graceful text-only open_qa handoff when user asked a full natural question over existing trips
    if (query.split(/\s+/).length >= 4 && targetTrips.length > 0) {
      const dossier = buildTripDataDossier(targetTrips, dataset, 2300, scopedGeo);
      return finalize(
        {
          kind: 'open_qa',
          displayMode: 'text_only',
          headline: scopeLabel,
          subline: '',
          metrics: [],
          categoryBreakdown: [],
          matchedExpenses: [],
          matchedTrips: targetTrips.slice(0, 3),
          matchedStays: [],
          matchedFlights: [],
          matchedMemories: [],
          factSummaryForAi: dossier,
          tripDossier: dossier,
          prefersAiSummary: true,
        },
        `I couldn't find an exact keyword match for "${query}" in ${scopeLabel}.`,
        'open_qa'
      );
    }

    return finalize(
      {
        kind: 'empty',
        displayMode: 'text_only',
        headline: `No matches found for "${query}"`,
        subline:
          'Try asking about a trip, country, hotel, category, budget, or a dish printed on a scanned receipt.',
        metrics: [],
        categoryBreakdown: [],
        matchedExpenses: [],
        matchedTrips: [],
        matchedStays: [],
        matchedFlights: [],
        matchedMemories: [],
        factSummaryForAi: '',
        prefersAiSummary: false,
      },
      `I couldn't find any receipts, stays, or notes matching "${query}".`
    );
  }

  const headline =
    matchedExpHits.length > 0
      ? `${matchedExpHits.length} ${matchedExpHits.length === 1 ? 'bill' : 'bills'} matching "${searchNeedle}" · ${formatMoney(matchedExpSumHome, homeCurr)}`
      : `${totalHits || matchedTrips.length} ${totalHits === 1 ? 'match' : 'matches'} for "${query}"`;

  const subParts: string[] = [];
  if (matchedExpHits.length > 0)
    subParts.push(`${matchedExpHits.length} receipt${matchedExpHits.length === 1 ? '' : 's'}`);
  if (matchedStays.length > 0)
    subParts.push(`${matchedStays.length} stay${matchedStays.length === 1 ? '' : 's'}`);
  if (matchedFlights.length > 0)
    subParts.push(`${matchedFlights.length} flight${matchedFlights.length === 1 ? '' : 's'}`);
  if (matchedMemories.length > 0)
    subParts.push(
      `${matchedMemories.length} memor${matchedMemories.length === 1 ? 'y' : 'ies'}`
    );

  const factSummaryForAi = [
    `Search query "${query}" in ${scopeLabel}: ${subParts.join(', ') || `${matchedTrips.length} trips`}.`,
    matchedExpHits.length > 0
      ? `Matching bills total ${formatMoney(matchedExpSumHome, homeCurr)}: ${matchedExpHits
          .slice(0, 6)
          .map(
            (h) =>
              `${h.expense.merchant} (${formatMoney(h.expense.localAmount, h.expense.localCurrency)} on ${h.expense.expenseDate} in ${h.tripTitle}${h.ocrSnippet ? `; line: "${h.ocrSnippet}"` : ''})`
          )
          .join('; ')}.`
      : '',
    matchedStays.length > 0
      ? `Matching stays: ${matchedStays.map((s) => `${s.stay.name} (${formatMoney(s.homeCost, homeCurr)})`).join(', ')}.`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  return finalize(
    {
      kind: 'receipt_search',
      displayMode: totalHits > 0 ? 'matched_items' : 'text_only',
      headline,
      subline: subParts.length > 0 ? `${scopeLabel} · Found ${subParts.join(', ')}` : scopeLabel,
      metrics: [
        ...(matchedExpHits.length > 0
          ? [
              { label: 'Matched Spend', value: formatMoney(matchedExpSumHome, homeCurr) },
              { label: 'Bills', value: String(matchedExpHits.length) },
            ]
          : []),
        ...(matchedStays.length > 0 ? [{ label: 'Stays', value: String(matchedStays.length) }] : []),
        ...(matchedMemories.length > 0
          ? [{ label: 'Memories', value: String(matchedMemories.length) }]
          : []),
      ],
      categoryBreakdown: [],
      matchedExpenses: matchedExpHits.slice(0, 15),
      matchedTrips: matchedTrips.slice(0, 5),
      matchedStays: matchedStays.slice(0, 8),
      matchedFlights: matchedFlights.slice(0, 8),
      matchedMemories: matchedMemories.slice(0, 8),
      factSummaryForAi,
      prefersAiSummary: false,
    },
    matchedExpHits.length > 0
      ? `Found ${matchedExpHits.length} ${matchedExpHits.length === 1 ? 'bill' : 'bills'} matching "${searchNeedle}" totaling ${formatMoney(matchedExpSumHome, homeCurr)}.`
      : `Found ${subParts.join(', ') || `${matchedTrips.length} matching trips`} for "${query}".`
  );
}

/**
 * Single-turn backwards-compatible entry point over Wanderer's Ledger data.
 */
export function answerLedgerQuestion(
  rawQuery: string,
  dataset: LedgerQueryDataset,
  scopedTripId?: string
): LedgerAnswer {
  if (!normalize(rawQuery)) {
    return {
      kind: 'empty',
      displayMode: 'text_only',
      headline: 'Ask anything about your trips & receipts',
      subline:
        'Try a starter question below or search for any restaurant, hotel, country, or dish on a bill.',
      metrics: [],
      categoryBreakdown: [],
      matchedExpenses: [],
      matchedTrips: [],
      matchedStays: [],
      matchedFlights: [],
      matchedMemories: [],
      factSummaryForAi: '',
      prefersAiSummary: false,
    };
  }
  const plan = parseDeterministicQueryPlan(
    rawQuery,
    dataset,
    EMPTY_CONVERSATION_CONTEXT,
    scopedTripId
  );
  return executeLedgerQueryPlan(plan, dataset, rawQuery).answer;
}
