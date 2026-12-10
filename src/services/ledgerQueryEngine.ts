import { formatDistance, milesToKm } from './distanceUtils';
import { FxRateSnapshotsMap } from './fxService';
import { convertAmountToPreferred, resolveItemFxRateDate } from './spendCurrencyUtils';
import { formatMoney } from '../theme/tokens';
import {
  DistanceUnit,
  Expense,
  ExpenseCategory,
  Flight,
  Memory,
  Stay,
  TransportLeg,
  Trip,
  TripStop,
} from '../types/models';

export interface LedgerQueryDataset {
  trips: Trip[];
  expenses: Expense[];
  flights: Flight[];
  transports: TransportLeg[];
  stops: TripStop[];
  stays: Stay[];
  memories: Memory[];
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

export type LedgerAnswerKind =
  | 'spend_total'
  | 'superlative'
  | 'compare'
  | 'receipt_search'
  | 'flights_distance'
  | 'stays'
  | 'memories'
  | 'summary'
  | 'empty';

export interface LedgerAnswer {
  kind: LedgerAnswerKind;
  headline: string;
  subline: string;
  metrics: LedgerMetricPill[];
  categoryBreakdown: Array<{
    category: ExpenseCategory;
    amountHome: number;
    count: number;
  }>;
  matchedExpenses: MatchedExpenseHit[];
  matchedTrips: Trip[];
  matchedStays: Array<{ stay: Stay; tripTitle: string; homeCost: number }>;
  matchedFlights: Array<{ flight: Flight; tripTitle: string }>;
  matchedMemories: Array<{ memory: Memory; tripTitle: string }>;
  comparison?: MatchedTripComparison[];
  /** Compact, 100% verified text facts safe to pass to on-device Gemini Nano for narration. */
  factSummaryForAi: string;
  /** True when the user explicitly asked for a summary/recap (auto-trigger Gemini Nano if ready). */
  prefersAiSummary: boolean;
}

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

const CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  dining: 'Food & Drink',
  fuel: 'Fuel & Tolls',
  lodging: 'Stays',
  flights: 'Flights',
  transit: 'Transit',
  activities: 'Activities',
  shopping: 'Shopping',
  other: 'Other',
};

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
  'biggest',
  'largest',
  'highest',
  'top',
  'expensive',
  'cheapest',
  'lowest',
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
]);

function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(s: string): string[] {
  return normalize(s)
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

function matchTripsInQuery(
  queryNorm: string,
  trips: Trip[],
  stops: TripStop[]
): Trip[] {
  const stopsByTrip = new Map<string, string[]>();
  for (const st of stops) {
    const arr = stopsByTrip.get(st.tripId) ?? [];
    arr.push(normalize(st.cityName));
    stopsByTrip.set(st.tripId, arr);
  }

  const scored: Array<{ trip: Trip; score: number }> = [];
  for (const t of trips) {
    const candidates = [
      normalize(t.title),
      normalize(t.destinationCity),
      normalize(t.destinationCountry),
      ...(stopsByTrip.get(t.id) ?? []),
    ].filter((c) => c.length >= 3);

    let best = 0;
    for (const c of candidates) {
      if (queryNorm.includes(c)) {
        best = Math.max(best, c.length + 10);
      } else {
        // Match significant individual words from multi-word trip titles (e.g. "Masinagudi" from "Masinagudi Getaway")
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
 * Heuristic used by the Option-C Trips Hub Search Bar to recognize when a user
 * typed a natural-language question (e.g. "how much food in Coorg" or "Dal Fry?")
 * and offer a 1-tap "✨ Ask your ledger" handoff.
 */
export function isLikelyLedgerQuestion(rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (q.length < 4) return false;
  if (q.endsWith('?')) return true;
  return /^(?:how\s+(?:much|many)|what(?:'s|\s+is|\s+was|\s+were)|where\s+did|which\s+|when\s+did|compare\s+|summarize\s+|recap\s+|total\s+|biggest\s+|most\s+expensive|top\s+spend|find\s+bill|show\s+bills)\b/.test(
    q
  );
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
  const latestTrip =
    scopedTrip ??
    [...dataset.trips].sort((a, b) => b.startDate.localeCompare(a.startDate))[0];

  const suggestions: string[] = [];

  if (scopedTrip) {
    const place = scopedTrip.destinationCity || scopedTrip.title;
    suggestions.push(`How much did I spend on food in ${place}?`);
    suggestions.push(`Biggest expense in ${place}?`);
    suggestions.push(`Summarize my ${place} trip`);
    const sampleExp = dataset.expenses.find(
      (e) => e.tripId === scopedTrip.id && e.merchant.length >= 3
    );
    if (sampleExp) {
      suggestions.push(`All bills from ${sampleExp.merchant}`);
    } else {
      suggestions.push(`Which hotel did I stay at in ${place}?`);
    }
    return suggestions.slice(0, 4);
  }

  if (latestTrip) {
    const place = latestTrip.destinationCity || latestTrip.title;
    suggestions.push(`How much did I spend on food in ${place}?`);
    suggestions.push(`Summarize my ${place} trip`);
  }

  const latestYear = latestTrip?.startDate?.slice(0, 4);
  if (latestYear) {
    suggestions.push(`Total spend in ${latestYear}`);
  }

  if (dataset.trips.length >= 2) {
    const sorted = [...dataset.trips].sort((a, b) =>
      b.startDate.localeCompare(a.startDate)
    );
    const a = sorted[0].destinationCity || sorted[0].title;
    const b = sorted[1].destinationCity || sorted[1].title;
    if (a.toLowerCase() !== b.toLowerCase()) {
      suggestions.push(`Compare ${a} vs ${b}`);
    }
  }

  if (dataset.flights.length > 0) {
    suggestions.push('How many miles did I fly?');
  } else {
    suggestions.push('Biggest expense across all trips');
  }

  return Array.from(new Set(suggestions)).slice(0, 4);
}

/**
 * Deterministic, 100% offline query engine over Wanderer's Ledger data.
 * Computes exact multi-currency totals, rankings, comparisons, bookings, and
 * deep receipt line-item hits (`receiptRawText`) in < 10 ms.
 */
export function answerLedgerQuestion(
  rawQuery: string,
  dataset: LedgerQueryDataset,
  scopedTripId?: string
): LedgerAnswer {
  const query = rawQuery.trim();
  const queryNorm = normalize(query);
  const homeCurr = (dataset.homeCurrency || 'USD').toUpperCase();
  const tripMap = new Map(dataset.trips.map((t) => [t.id, t]));
  const tripTitleOf = (tripId: string) => tripMap.get(tripId)?.title || 'Trip';

  if (!queryNorm) {
    return {
      kind: 'empty',
      headline: 'Ask anything about your trips & receipts',
      subline: 'Try a starter question below or search for any restaurant, hotel, or dish on a bill.',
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

  const scopedTrip = scopedTripId ? tripMap.get(scopedTripId) : undefined;
  const poolTrips = scopedTrip ? [scopedTrip] : dataset.trips;
  const poolTripIds = new Set(poolTrips.map((t) => t.id));
  const poolExpenses = dataset.expenses.filter((e) => poolTripIds.has(e.tripId));
  const poolFlights = dataset.flights.filter((f) => poolTripIds.has(f.tripId));
  const poolTransports = dataset.transports.filter((tr) => poolTripIds.has(tr.tripId));
  const poolStays = dataset.stays.filter((st) => poolTripIds.has(st.tripId));
  const poolMemories = dataset.memories.filter((m) => poolTripIds.has(m.tripId));
  const poolStops = dataset.stops.filter((s) => poolTripIds.has(s.tripId));

  const year = detectYear(queryNorm);
  const categories = detectCategories(queryNorm);
  const queryTrips = scopedTrip ? [scopedTrip] : matchTripsInQuery(queryNorm, poolTrips, poolStops);

  const isCompare = /\b(?:compare|vs|versus)\b/.test(queryNorm);
  const isSummary = /\b(?:summarize|summary|recap|overview|highlight|highlights)\b/.test(queryNorm);
  const isSuperlative =
    /\b(?:biggest|largest|highest|most expensive|priciest|top spend|cheapest|lowest)\b/.test(
      queryNorm
    );
  const isCheapest = /\b(?:cheapest|lowest|smallest)\b/.test(queryNorm);
  const isFlightDistance =
    /\b(?:miles|km|kilometers|distance|how far|flew|fly|flights|airlines|indigo|emirates|air india|lufthansa|delta|united|ana|jal)\b/.test(
      queryNorm
    ) && !/\b(?:spend|spent|cost|how much|expense|bill)\b/.test(queryNorm);
  const isStaysIntent =
    /\b(?:which hotel|what hotel|where did i stay|where did we stay|hotels|stays|resort|airbnb)\b/.test(
      queryNorm
    ) && !/\b(?:how much|total spend|spent|spend|cost|costs|expense|expenses)\b/.test(queryNorm);
  const isMemoriesIntent =
    /\b(?:memories|memory|journal|stories|story|photos)\b/.test(queryNorm) &&
    !isSummary;
  const isSpendIntent =
    /\b(?:how much|spend|spent|spending|total|cost|costs|expense|expenses|budget)\b/.test(
      queryNorm
    );

  const expHome = (e: Expense) =>
    expenseHomeAmount(e, homeCurr, dataset.fxRates, dataset.fxSnapshots);
  const stayHome = (st: Stay) =>
    stayHomeAmount(st, homeCurr, dataset.fxRates, dataset.fxSnapshots);
  const transHome = (tr: TransportLeg) =>
    transportHomeAmount(tr, homeCurr, dataset.fxRates, dataset.fxSnapshots);

  // Build helper for category breakdown (expenses + priced stays as lodging + priced transports as transit)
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

  // --- 1. COMPARE TWO TRIPS ---
  if (isCompare && queryTrips.length >= 2) {
    const pair = queryTrips.slice(0, 2);
    const comparisons: MatchedTripComparison[] = pair.map((t) => {
      const tExps = dataset.expenses.filter((e) => e.tripId === t.id);
      const tFlights = dataset.flights.filter((f) => f.tripId === t.id);
      const tTrans = dataset.transports.filter((tr) => tr.tripId === t.id);
      const tPricedTrans = tTrans.filter((tr) => (tr.costAmount ?? 0) > 0);
      const tPricedStays = dataset.stays.filter(
        (st) => st.tripId === t.id && (st.costCash ?? 0) > 0
      );
      const totalHome =
        Math.round(
          (tExps.reduce((sum, e) => sum + expHome(e), 0) +
            tPricedStays.reduce((sum, st) => sum + stayHome(st), 0) +
            tPricedTrans.reduce((sum, tr) => sum + transHome(tr), 0)) *
            100
        ) / 100;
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

    const diff = Math.round(
      Math.abs(comparisons[0].totalSpentHome - comparisons[1].totalSpentHome) * 100
    ) / 100;
    const higher =
      comparisons[0].totalSpentHome >= comparisons[1].totalSpentHome
        ? comparisons[0]
        : comparisons[1];

    const factSummaryForAi = comparisons
      .map(
        (c) =>
          `Trip "${c.trip.title}" (${c.trip.startDate} to ${c.trip.endDate}, ${c.days} days): total spent ${formatMoney(c.totalSpentHome, homeCurr)} across ${c.expenseCount} spend items (bills, stays & transit), distance ${c.distanceLabel}${c.topCategory ? `, top category ${CATEGORY_LABELS[c.topCategory.category]} (${formatMoney(c.topCategory.amountHome, homeCurr)})` : ''}.`
      )
      .join('\n');

    return {
      kind: 'compare',
      headline: `${comparisons[0].trip.title} vs ${comparisons[1].trip.title}`,
      subline:
        diff > 0
          ? `${higher.trip.title} was ${formatMoney(diff, homeCurr)} higher in total spend.`
          : 'Both trips have identical recorded spend.',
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
    };
  }

  // Apply trip + year filters for scoped analysis
  const targetTrips =
    queryTrips.length > 0
      ? queryTrips
      : year
      ? poolTrips.filter((t) => t.startDate.startsWith(year) || t.endDate.startsWith(year))
      : poolTrips;
  const targetTripIds = new Set(targetTrips.map((t) => t.id));

  const filterByScopeAndYear = <T extends { tripId: string }>(
    items: T[],
    getDate: (item: T) => string
  ): T[] => {
    return items.filter((it) => {
      if (queryTrips.length > 0 && !targetTripIds.has(it.tripId)) return false;
      if (year && !getDate(it).startsWith(year) && !targetTripIds.has(it.tripId)) {
        return false;
      }
      if (year && queryTrips.length === 0 && !getDate(it).startsWith(year)) {
        return false;
      }
      return true;
    });
  };

  const scopedExpenses = filterByScopeAndYear(poolExpenses, (e) => e.expenseDate);
  const scopedFlights = filterByScopeAndYear(poolFlights, (f) => f.departureTime);
  const scopedTransports = filterByScopeAndYear(poolTransports, (tr) => tr.startDate);
  const scopedStays = filterByScopeAndYear(poolStays, (st) => st.checkIn);
  const scopedMemories = filterByScopeAndYear(poolMemories, (m) => m.capturedAt);
  const pricedScopedStays = scopedStays.filter((st) => (st.costCash ?? 0) > 0);
  const pricedScopedTransports = scopedTransports.filter((tr) => (tr.costAmount ?? 0) > 0);

  const scopeLabel =
    queryTrips.length === 1
      ? queryTrips[0].title
      : year
      ? `Year ${year}`
      : scopedTrip
      ? scopedTrip.title
      : 'All Trips';

  // --- 2. TRIP / YEAR SUMMARY ---
  if (isSummary) {
    const totalHome =
      Math.round(
        (scopedExpenses.reduce((s, e) => s + expHome(e), 0) +
          pricedScopedStays.reduce((s, st) => s + stayHome(st), 0) +
          pricedScopedTransports.reduce((s, tr) => s + transHome(tr), 0)) *
          100
      ) / 100;
    const distKm =
      scopedFlights.reduce((s, f) => s + milesToKm(f.distanceMiles), 0) +
      scopedTransports.reduce((s, tr) => s + (tr.distanceKm ?? 0), 0);
    const breakdown = buildBreakdown(scopedExpenses, pricedScopedStays, pricedScopedTransports);
    const topMerchants = [...scopedExpenses]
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
    if (scopedExpenses.length > 0 || (pricedScopedStays.length === 0 && pricedScopedTransports.length === 0)) {
      summaryCountParts.push(
        `${scopedExpenses.length} ${scopedExpenses.length === 1 ? 'bill' : 'bills'}`
      );
    }
    if (pricedScopedStays.length > 0) {
      summaryCountParts.push(
        `${pricedScopedStays.length} ${pricedScopedStays.length === 1 ? 'stay' : 'stays'}`
      );
    }
    if (pricedScopedTransports.length > 0) {
      summaryCountParts.push(
        `${pricedScopedTransports.length} ${pricedScopedTransports.length === 1 ? 'transport' : 'transports'}`
      );
    }

    const factLines = [
      `Scope: ${scopeLabel} (${targetTrips.length} ${targetTrips.length === 1 ? 'trip' : 'trips'})`,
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

    return {
      kind: 'summary',
      headline: `${scopeLabel} Recap`,
      subline: `${formatMoney(totalHome, homeCurr)} spent · ${summaryCountParts.join(' · ')}${scopedMemories.length > 0 ? ` · ${scopedMemories.length} ${scopedMemories.length === 1 ? 'memory' : 'memories'}` : ''}`,
      metrics: [
        { label: 'Total Spend', value: formatMoney(totalHome, homeCurr) },
        { label: 'Bills', value: String(scopedExpenses.length) },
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
      prefersAiSummary: true,
    };
  }

  // --- 3. FLIGHTS & DISTANCE ---
  if (isFlightDistance) {
    const queryWords = tokenize(queryNorm).filter(
      (w) =>
        !STOP_WORDS.has(w) &&
        !['miles', 'km', 'kilometers', 'distance', 'far', 'flew', 'fly', 'flights', 'flight', 'airline', 'airlines'].includes(w)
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
    const totalKm = milesToKm(totalFlightMiles) + (matchingFlights.length === scopedFlights.length ? totalGroundKm : 0);

    return {
      kind: 'flights_distance',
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
      factSummaryForAi: `Scope: ${scopeLabel}. Flights: ${finalFlights.length}, total distance ${formatDistance(totalKm, dataset.distanceUnit)}. Routes: ${finalFlights
        .slice(0, 6)
        .map((f) => `${f.airlineName} ${f.flightNumber} ${f.originIata}->${f.destIata} (${f.departureTime.slice(0, 10)})`)
        .join('; ')}.`,
      prefersAiSummary: false,
    };
  }

  // --- 4. STAYS / HOTELS ---
  if (isStaysIntent) {
    const totalNights = scopedStays.reduce((s, st) => s + Math.max(1, st.nights || 1), 0);
    const totalCashHome =
      Math.round(scopedStays.reduce((s, st) => s + stayHome(st), 0) * 100) / 100;
    return {
      kind: 'stays',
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
        .map((st) => `${st.name} (${st.checkIn} to ${st.checkOut}, ${formatMoney(st.costCash, st.currency)})`)
        .join('; ')}.`,
      prefersAiSummary: false,
    };
  }

  // --- 5. MEMORIES ---
  if (isMemoriesIntent) {
    return {
      kind: 'memories',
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
        .slice(0, 6)
        .map((m) => `${m.title}${m.placeName ? ` at ${m.placeName}` : ''} (${m.capturedAt.slice(0, 10)})`)
        .join('; ')}.`,
      prefersAiSummary: false,
    };
  }

  // --- 6. SUPERLATIVE ("biggest expense", "most expensive stay", "top spending category") ---
  if (isSuperlative) {
    if (categories.includes('lodging') && pricedScopedStays.length > 0) {
      const sortedStays = [...pricedScopedStays].sort((a, b) => {
        const diff = stayHome(b) - stayHome(a);
        return isCheapest ? -diff : diff;
      });
      const top = sortedStays[0];
      const topCost = stayHome(top);
      return {
        kind: 'superlative',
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
      };
    }

    const includeStays = categories.length === 0 || categories.includes('lodging');
    const includeTransports = categories.length === 0 || categories.includes('transit');
    const catFiltered =
      categories.length > 0
        ? scopedExpenses.filter((e) => categories.includes(e.category))
        : scopedExpenses;
    const catStays = includeStays ? pricedScopedStays : [];
    const catTransports = includeTransports ? pricedScopedTransports : [];
    const sorted = [...catFiltered].sort((a, b) => {
      const diff = expHome(b) - expHome(a);
      return isCheapest ? -diff : diff;
    });
    const sortedStays = [...catStays].sort((a, b) => {
      const diff = stayHome(b) - stayHome(a);
      return isCheapest ? -diff : diff;
    });
    const breakdown = buildBreakdown(catFiltered, catStays, catTransports);

    if (/\bcategory\b/.test(queryNorm) && breakdown.length > 0) {
      const topCat = isCheapest ? breakdown[breakdown.length - 1] : breakdown[0];
      return {
        kind: 'superlative',
        headline: `${CATEGORY_LABELS[topCat.category]} — ${formatMoney(topCat.amountHome, homeCurr)}`,
        subline: `${isCheapest ? 'Smallest' : 'Top'} spending category in ${scopeLabel} (${topCat.count} ${topCat.count === 1 ? 'item' : 'items'})`,
        metrics: [
          { label: CATEGORY_LABELS[topCat.category], value: formatMoney(topCat.amountHome, homeCurr) },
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
      };
    }

    type RankedSpendEntry = {
      title: string;
      amountHome: number;
      date: string;
      category: ExpenseCategory;
    };
    const allRanked: RankedSpendEntry[] = [
      ...catFiltered.map((e) => ({
        title: e.merchant,
        amountHome: expHome(e),
        date: e.expenseDate,
        category: e.category,
      })),
      ...catStays.map((st) => ({
        title: st.name,
        amountHome: stayHome(st),
        date: st.checkIn,
        category: 'lodging' as ExpenseCategory,
      })),
      ...catTransports.map((tr) => ({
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
      return {
        kind: 'superlative',
        headline: `${top.title} — ${formatMoney(top.amountHome, homeCurr)}`,
        subline: `${isCheapest ? 'Smallest' : 'Biggest'} expense in ${scopeLabel} · ${top.date} (${CATEGORY_LABELS[top.category]})`,
        metrics: [
          { label: isCheapest ? 'Lowest' : 'Highest', value: formatMoney(top.amountHome, homeCurr) },
          { label: 'Category', value: CATEGORY_LABELS[top.category] },
        ],
        categoryBreakdown: breakdown,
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
        factSummaryForAi: `${isCheapest ? 'Smallest' : 'Biggest'} expense in ${scopeLabel}: ${top.title} for ${formatMoney(top.amountHome, homeCurr)} on ${top.date} (${CATEGORY_LABELS[top.category]}).`,
        prefersAiSummary: false,
      };
    }
  }

  // --- 7. SPEND TOTAL BY TRIP / CATEGORY / YEAR ---
  // Check if there are specific non-stopword search terms beyond trip name / category / year (e.g., "Saffron", "Ghee Phulka")
  const matchedTripWords = new Set(
    queryTrips.flatMap((t) =>
      tokenize(`${t.title} ${t.destinationCity} ${t.destinationCountry}`)
    )
  );
  const matchedCatWords = new Set(
    categories.flatMap((c) => CATEGORY_ALIASES[c])
  );
  const residualTerms = tokenize(queryNorm).filter(
    (w) =>
      !STOP_WORDS.has(w) &&
      !matchedTripWords.has(w) &&
      !matchedCatWords.has(w) &&
      w !== year
  );

  // If user asked a spend question with NO residual merchant/dish search term, return exact category/scope total
  if ((isSpendIntent || categories.length > 0) && residualTerms.length === 0) {
    const includeStays = categories.length === 0 || categories.includes('lodging');
    const includeTransports = categories.length === 0 || categories.includes('transit');
    const filtered =
      categories.length > 0
        ? scopedExpenses.filter((e) => categories.includes(e.category))
        : scopedExpenses;
    const filteredStays = includeStays ? pricedScopedStays : [];
    const filteredTransports = includeTransports ? pricedScopedTransports : [];

    const totalHome =
      Math.round(
        (filtered.reduce((s, e) => s + expHome(e), 0) +
          filteredStays.reduce((s, st) => s + stayHome(st), 0) +
          filteredTransports.reduce((s, tr) => s + transHome(tr), 0)) *
          100
      ) / 100;

    const byLocalCurr = new Map<string, number>();
    for (const e of filtered) {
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
      categories.length > 0
        ? categories.map((c) => CATEGORY_LABELS[c]).join(' & ')
        : 'All Categories';
    const breakdown = buildBreakdown(filtered, filteredStays, filteredTransports);
    const sorted = [...filtered].sort(
      (a, b) =>
        b.expenseDate.localeCompare(a.expenseDate) || expHome(b) - expHome(a)
    );
    const sortedStays = [...filteredStays].sort(
      (a, b) => b.checkIn.localeCompare(a.checkIn) || stayHome(b) - stayHome(a)
    );

    const countParts: string[] = [];
    if (filtered.length > 0 || (filteredStays.length === 0 && filteredTransports.length === 0)) {
      countParts.push(`${filtered.length} ${filtered.length === 1 ? 'bill' : 'bills'}`);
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
      filtered.length + filteredStays.length + filteredTransports.length;

    const stayFactText =
      sortedStays.length > 0
        ? ` Stays: ${sortedStays
            .slice(0, 5)
            .map((st) => `${st.name} ${formatMoney(st.costCash, st.currency)} (${st.nights}n, ${st.checkIn})`)
            .join('; ')}.`
        : '';
    const transportFactText =
      filteredTransports.length > 0
        ? ` Ground transport: ${filteredTransports
            .slice(0, 4)
            .map((tr) => `${tr.title || tr.destination} ${formatMoney(tr.costAmount ?? 0, tr.currency || homeCurr)}`)
            .join('; ')}.`
        : '';
    const billFactText =
      sorted.length > 0
        ? ` Top bills: ${sorted
            .slice(0, 5)
            .map((e) => `${e.merchant} ${formatMoney(e.localAmount, e.localCurrency)} on ${e.expenseDate}`)
            .join('; ')}.`
        : '';

    return {
      kind: 'spend_total',
      headline: formatMoney(totalHome, homeCurr),
      subline: `${catLabel} in ${scopeLabel} · ${countParts.join(' · ')}${localParts.length > 1 ? ` (${localParts.join(' + ')})` : ''}`,
      metrics: [
        { label: `Total (${homeCurr})`, value: formatMoney(totalHome, homeCurr) },
        ...(filtered.length > 0
          ? [{ label: 'Bills', value: String(filtered.length) }]
          : []),
        ...(filteredStays.length > 0
          ? [{ label: filteredStays.length === 1 ? 'Stay' : 'Stays', value: String(filteredStays.length) }]
          : []),
        ...(filteredTransports.length > 0
          ? [{ label: 'Transit', value: String(filteredTransports.length) }]
          : []),
        ...(totalEntries > 0 && filteredStays.length === 0 && filteredTransports.length === 0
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
      factSummaryForAi: `Scope: ${scopeLabel}, Category: ${catLabel}. Exact total: ${formatMoney(totalHome, homeCurr)} across ${countParts.join(', ')}${localParts.length > 0 ? ` (${localParts.join(', ')})` : ''}.${stayFactText}${transportFactText}${billFactText}`,
      prefersAiSummary: false,
    };
  }

  // --- 8. DEEP RECEIPT LINE-ITEM & CROSS-LEDGER SEARCH ---
  // Searches merchant, notes, AND full receiptRawText across every bill, plus stays/flights/memories/trips!
  const searchNeedle = residualTerms.length > 0 ? residualTerms.join(' ') : queryNorm;
  const searchWords = residualTerms.length > 0 ? residualTerms : tokenize(queryNorm);

  const matchesAllWords = (haystack: string): boolean => {
    const low = normalize(haystack);
    if (low.includes(searchNeedle)) return true;
    return searchWords.length > 0 && searchWords.every((w) => low.includes(w));
  };

  const expenseBase =
    categories.length > 0
      ? scopedExpenses.filter((e) => categories.includes(e.category))
      : scopedExpenses;

  const matchedExpHits: MatchedExpenseHit[] = [];
  for (const e of expenseBase) {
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
      matchesAllWords(`${st.name} ${st.address || ''} ${st.confirmationCode || ''} ${st.notes || ''}`)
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

  const matchedTrips = queryTrips.length > 0
    ? queryTrips
    : poolTrips.filter((t) =>
        matchesAllWords(`${t.title} ${t.destinationCity} ${t.destinationCountry}`)
      );

  const totalHits =
    matchedExpHits.length +
    matchedStays.length +
    matchedFlights.length +
    matchedMemories.length;

  const matchedExpSumHome = matchedExpHits.reduce((s, h) => s + h.homeValue, 0);

  if (totalHits === 0 && matchedTrips.length === 0) {
    return {
      kind: 'empty',
      headline: `No matches found for "${query}"`,
      subline:
        'Try searching a restaurant, hotel, city, category (like "food" or "fuel"), or a dish printed on a scanned bill.',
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

  const headline =
    matchedExpHits.length > 0
      ? `${matchedExpHits.length} ${matchedExpHits.length === 1 ? 'bill' : 'bills'} matching "${searchNeedle}" · ${formatMoney(matchedExpSumHome, homeCurr)}`
      : `${totalHits || matchedTrips.length} ${totalHits === 1 ? 'match' : 'matches'} for "${query}"`;

  const subParts: string[] = [];
  if (matchedExpHits.length > 0) subParts.push(`${matchedExpHits.length} receipt${matchedExpHits.length === 1 ? '' : 's'}`);
  if (matchedStays.length > 0) subParts.push(`${matchedStays.length} stay${matchedStays.length === 1 ? '' : 's'}`);
  if (matchedFlights.length > 0) subParts.push(`${matchedFlights.length} flight${matchedFlights.length === 1 ? '' : 's'}`);
  if (matchedMemories.length > 0) subParts.push(`${matchedMemories.length} memor${matchedMemories.length === 1 ? 'y' : 'ies'}`);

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
  ]
    .filter(Boolean)
    .join('\n');

  return {
    kind: 'receipt_search',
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
      ...(matchedMemories.length > 0 ? [{ label: 'Memories', value: String(matchedMemories.length) }] : []),
    ],
    categoryBreakdown: buildBreakdown(matchedExpHits.map((h) => h.expense)),
    matchedExpenses: matchedExpHits.slice(0, 15),
    matchedTrips: matchedTrips.slice(0, 5),
    matchedStays: matchedStays.slice(0, 8),
    matchedFlights: matchedFlights.slice(0, 8),
    matchedMemories: matchedMemories.slice(0, 8),
    factSummaryForAi,
    prefersAiSummary: false,
  };
}
