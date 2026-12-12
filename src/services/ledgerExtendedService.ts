import { formatMoney } from '../theme/tokens';
import {
  ExpenseCategory,
  PackingCategory,
  PackingItem,
  PlanPlaceCategory,
  Trip,
  TripPlanPlace,
  VaultDocCategory,
  VaultDocument,
} from '../types/models';
import { CURRENCY_BY_CODE } from './currencyDirectory';
import { formatDistance, milesToKm } from './distanceUtils';
import { convertCurrency, isLiveEcbCurrency } from './fxService';
import type {
  LedgerAnswer,
  LedgerPlanExecutionResult,
  LedgerQueryDataset,
} from './ledgerQueryEngine';
import {
  EMPTY_CONVERSATION_CONTEXT,
  LedgerConversationContext,
  RichQueryIntent,
} from './ledgerChatTypes';
import {
  computeRoadTripStats,
  computeTransportLegDistanceKm,
} from './multimodalService';
import {
  buildPlanPlaceMapsUrl,
  PACKING_CATEGORY_META,
  PLAN_PLACE_CATEGORY_META,
  resolvePlanPlaceLocationHint,
} from './planAndPackingService';
import { parseNaturalExpenseDeterministic } from './quickAddParser';
import { getTodayYmd } from './spendCurrencyUtils';

/**
 * Typed conversational write actions for Ask My Ledger 2.0 (Option A safety model):
 * - `expense_draft`: requires 1-tap [✓ Save Expense] / [Cancel] confirmation before writing to SQLite.
 * - `place_added`: saved immediately to Plan -> Places with 1-tap [🗺️ Maps] & [Undo].
 * - `packing_updated`: saved/checked immediately in Plan -> Packing with 1-tap [Undo].
 */
export type ChatActionPayload =
  | {
      type: 'expense_draft';
      status: 'pending' | 'saved' | 'cancelled';
      tripId: string;
      tripTitle: string;
      merchant: string;
      amount: number;
      currency: string;
      category: ExpenseCategory;
      paymentMethod?: string;
      date: string;
      savedExpenseId?: string;
    }
  | {
      type: 'place_added';
      status: 'saved' | 'undone';
      tripId: string;
      tripTitle: string;
      place: TripPlanPlace;
      mapsUrl: string;
    }
  | {
      type: 'packing_updated';
      status: 'saved' | 'undone';
      tripId: string;
      tripTitle: string;
      mode: 'add' | 'check' | 'uncheck';
      itemLabels: string[];
      addedIds?: string[];
      toggledItems?: Array<{ id: string; prevPacked: boolean }>;
    };

export interface ParsedChatWriteIntent {
  action: 'add_expense' | 'add_place' | 'add_packing' | 'check_packing' | 'uncheck_packing';
  tripId: string;
  tripTitle: string;
  // Expense fields
  amount?: number;
  currency?: string;
  merchant?: string;
  expenseCategory?: ExpenseCategory;
  paymentMethod?: string;
  date?: string;
  // Place fields
  placeTitle?: string;
  dayNumber?: number;
  timeHint?: string;
  placeCategory?: PlanPlaceCategory;
  address?: string;
  // Packing fields
  packingItems?: string[];
  packingCategory?: PackingCategory;
}

const CURRENCY_ALIASES: Record<string, string> = {
  '₹': 'INR',
  rs: 'INR',
  'rs.': 'INR',
  inr: 'INR',
  rupee: 'INR',
  rupees: 'INR',
  '$': 'USD',
  usd: 'USD',
  dollar: 'USD',
  dollars: 'USD',
  '€': 'EUR',
  eur: 'EUR',
  euro: 'EUR',
  euros: 'EUR',
  '£': 'GBP',
  gbp: 'GBP',
  pound: 'GBP',
  pounds: 'GBP',
  chf: 'CHF',
  franc: 'CHF',
  francs: 'CHF',
  '¥': 'JPY',
  jpy: 'JPY',
  yen: 'JPY',
  aed: 'AED',
  dirham: 'AED',
  dirhams: 'AED',
  sgd: 'SGD',
  thb: 'THB',
  baht: 'THB',
  aud: 'AUD',
  cad: 'CAD',
  myr: 'MYR',
  idr: 'IDR',
  vnd: 'VND',
  krw: 'KRW',
  hkd: 'HKD',
  nzd: 'NZD',
  pln: 'PLN',
  lkr: 'LKR',
  npr: 'NPR',
  sar: 'SAR',
  qar: 'QAR',
  omr: 'OMR',
  try: 'TRY',
};

function resolveCurrencyToken(token: string | undefined): string | null {
  if (!token) return null;
  const clean = token.trim().toLowerCase().replace(/[?.!,]+$/, '');
  if (CURRENCY_ALIASES[clean]) return CURRENCY_ALIASES[clean];
  const upper = clean.toUpperCase();
  if (CURRENCY_BY_CODE[upper]) return upper;
  return null;
}

function emptyAnswerBase(
  kind: LedgerAnswer['kind'],
  headline: string,
  subline: string,
  factSummaryForAi: string,
  displayMode: LedgerAnswer['displayMode'] = 'text_only'
): LedgerAnswer {
  return {
    kind,
    displayMode,
    headline,
    subline,
    metrics: [],
    categoryBreakdown: [],
    matchedExpenses: [],
    matchedTrips: [],
    matchedStays: [],
    matchedFlights: [],
    matchedMemories: [],
    factSummaryForAi,
    prefersAiSummary: kind === 'trip_caption',
  };
}

function resolveTargetTrip(
  dataset: LedgerQueryDataset,
  preferredTripIds: string[],
  rawText: string,
  scopedTripId?: string
): Trip | null {
  const low = (rawText || '').toLowerCase();
  // Explicit trip mention in message wins
  for (const t of dataset.trips) {
    const titleLow = t.title.toLowerCase();
    const shortTitle = titleLow.replace(/\s+trip$/i, '').trim();
    const cityLow = (t.destinationCity || '').toLowerCase();
    if (
      (titleLow.length >= 3 && low.includes(titleLow)) ||
      (shortTitle.length >= 3 && low.includes(shortTitle)) ||
      (cityLow.length >= 3 && low.includes(cityLow))
    ) {
      return t;
    }
  }
  if (preferredTripIds.length > 0) {
    const hit = dataset.trips.find((t) => t.id === preferredTripIds[0]);
    if (hit) return hit;
  }
  if (scopedTripId) {
    const hit = dataset.trips.find((t) => t.id === scopedTripId);
    if (hit) return hit;
  }
  const sorted = [...dataset.trips].sort((a, b) => b.startDate.localeCompare(a.startDate));
  return sorted[0] ?? null;
}

function makeNextContext(
  prev: LedgerConversationContext,
  intent: RichQueryIntent,
  tripIds: string[],
  summary: string
): LedgerConversationContext {
  return {
    ...prev,
    activeTripIds: tripIds.length > 0 ? tripIds : prev.activeTripIds,
    lastIntent: intent,
    lastToolSummary: summary.slice(0, 140),
  };
}

/**
 * 1. Instant Offline Currency Conversion inside Chat
 * Matches queries like "How much is 45 CHF in INR?", "Convert 120 EUR to rupees", "50 USD in INR".
 */
export function parseFxConversionFromText(
  text: string,
  homeCurrency: string
): { amount: number; from: string; to: string } | null {
  const clean = text.trim();
  const symMatch = clean.match(
    /(?:convert|how\s+much\s+is|what\s+is|exchange)?\s*([₹$€£¥])\s*(\d[\d,]*(?:\.\d+)?)\s*(?:to|in|into)\s*([a-zA-Z]{2,10}\.?)/i
  );
  if (symMatch) {
    const amount = parseFloat(symMatch[2].replace(/,/g, ''));
    const from = resolveCurrencyToken(symMatch[1]);
    const to = resolveCurrencyToken(symMatch[3]);
    if (Number.isFinite(amount) && amount > 0 && from && to && from !== to) {
      return { amount, from, to };
    }
  }

  const codeMatch = clean.match(
    /(?:convert|how\s+much\s+is|what(?:'s|\s+is)|change)?\s*(\d[\d,]*(?:\.\d+)?)\s*([a-zA-Z₹$€£¥]{1,10}\.?)\s+(?:to|in|into)\s+([a-zA-Z₹$€£¥]{1,10}\.?)/i
  );
  if (codeMatch) {
    const amount = parseFloat(codeMatch[1].replace(/,/g, ''));
    const from = resolveCurrencyToken(codeMatch[2]);
    const to = resolveCurrencyToken(codeMatch[3]);
    if (Number.isFinite(amount) && amount > 0 && from && to && from !== to) {
      return { amount, from, to };
    }
  }

  // "convert 50 EUR" -> default to home currency
  const singleMatch = clean.match(
    /\bconvert\s+(\d[\d,]*(?:\.\d+)?)\s*([a-zA-Z₹$€£¥]{1,10}\.?)\b/i
  );
  if (singleMatch) {
    const amount = parseFloat(singleMatch[1].replace(/,/g, ''));
    const from = resolveCurrencyToken(singleMatch[2]);
    const to = (homeCurrency || 'INR').toUpperCase();
    if (Number.isFinite(amount) && amount > 0 && from && from !== to) {
      return { amount, from, to };
    }
  }

  return null;
}

export function executeOfflineFxQuery(
  params: { amount: number; from: string; to?: string },
  dataset: LedgerQueryDataset,
  prevContext: LedgerConversationContext = EMPTY_CONVERSATION_CONTEXT
): LedgerPlanExecutionResult {
  const from = (params.from || 'USD').toUpperCase();
  const to = (params.to || dataset.homeCurrency || 'INR').toUpperCase();
  const amount = Number.isFinite(params.amount) && params.amount > 0 ? params.amount : 1;
  const { converted, rate } = convertCurrency(amount, from, to, dataset.fxRates);
  const liveEcb = isLiveEcbCurrency(from) && isLiveEcbCurrency(to);
  const rateStr = rate >= 10 ? rate.toFixed(2) : rate.toFixed(4);
  const headline = `${formatMoney(amount, from)} = ${formatMoney(converted, to)}`;
  const subline = `1 ${from} = ${rateStr} ${to} · ${liveEcb ? 'Cached ECB rate (offline ready)' : 'Bundled reference rate'}`;
  const reply = `${formatMoney(amount, from)} is about ${formatMoney(converted, to)} (1 ${from} = ${rateStr} ${to}, ${liveEcb ? 'using your cached ECB rate' : 'using the offline reference rate'}).`;

  const answer = emptyAnswerBase('fx_convert', headline, subline, `${headline}. ${subline}.`, 'matched_items');
  answer.fxConversion = { amount, from, to, converted, rate, isLiveEcb: liveEcb };
  answer.metrics = [
    { label: from, value: formatMoney(amount, from) },
    { label: to, value: formatMoney(converted, to) },
    { label: 'Rate', value: `1 = ${rateStr}` },
  ];

  return {
    answer,
    deterministicReply: reply,
    nextContext: makeNextContext(prevContext, 'fx_convert', prevContext.activeTripIds, headline),
    followUpChips: [`Convert ${amount} ${to} to ${from}`, `Log ${amount} ${from} expense`],
    appliedFilterTags: [`💱 ${from} → ${to}`],
  };
}

/**
 * 2. Plan & Places Q&A ("What's my plan for Day 2?", "Unvisited places?")
 */
export function executePlanPlacesQuery(
  dataset: LedgerQueryDataset,
  tripIds: string[],
  rawQuery: string,
  prevContext: LedgerConversationContext = EMPTY_CONVERSATION_CONTEXT,
  opts?: { dayNumber?: number; filter?: 'all' | 'todo' | 'done' }
): LedgerPlanExecutionResult {
  const low = rawQuery.toLowerCase();
  const allPlaces = dataset.planPlaces ?? [];
  const targetTrip = resolveTargetTrip(dataset, tripIds, rawQuery);
  const tripIdSet = tripIds.length > 0 ? new Set(tripIds) : targetTrip ? new Set([targetTrip.id]) : null;

  let dayNumber = opts?.dayNumber;
  if (!dayNumber) {
    const dm = low.match(/\bday\s+(\d{1,2})\b/);
    if (dm) dayNumber = parseInt(dm[1], 10);
  }
  const filter =
    opts?.filter ??
    (/\b(unvisited|left|remaining|not\s+visited|still\s+to\s+visit|to\s+visit)\b/.test(low)
      ? 'todo'
      : /\b(visited|done|already\s+went)\b/.test(low)
        ? 'done'
        : 'all');

  const filtered = allPlaces.filter((p) => {
    if (tripIdSet && !tripIdSet.has(p.tripId)) return false;
    if (dayNumber && p.dayNumber !== dayNumber) return false;
    if (filter === 'todo' && p.visited) return false;
    if (filter === 'done' && !p.visited) return false;
    return true;
  });

  const tripById = new Map(dataset.trips.map((t) => [t.id, t]));
  const matchedPlaces = filtered.map((place) => {
    const t = tripById.get(place.tripId);
    const stays = dataset.stays.filter((s) => s.tripId === place.tripId);
    const stops = dataset.stops.filter((s) => s.tripId === place.tripId);
    const hint = t
      ? resolvePlanPlaceLocationHint(place, t, stays, stops)
      : { cityHint: undefined, countryHint: undefined };
    return {
      place,
      tripTitle: t?.title || 'Trip',
      mapsUrl: buildPlanPlaceMapsUrl(place, hint.cityHint, hint.countryHint),
    };
  });

  const scopeLabel = targetTrip ? targetTrip.title : 'your trips';
  const dayLabel = dayNumber ? ` on Day ${dayNumber}` : '';

  if (matchedPlaces.length === 0) {
    const msg = dayNumber
      ? `No places are pinned for Day ${dayNumber} in ${scopeLabel} yet. You can say "Add <place> to Day ${dayNumber}" to pin one!`
      : filter === 'todo'
        ? `You've visited all pinned places in ${scopeLabel} (or haven't pinned any yet)!`
        : `No places are pinned in ${scopeLabel} yet. Try saying "Pin <place name> to Day 1"!`;
    const ans = emptyAnswerBase('plan_places', 'No pinned places found', scopeLabel, msg, 'text_only');
    return {
      answer: ans,
      deterministicReply: msg,
      nextContext: makeNextContext(prevContext, 'plan_places', targetTrip ? [targetTrip.id] : tripIds, msg),
      followUpChips: targetTrip ? [`What's left to pack for ${targetTrip.title}?`] : [],
      appliedFilterTags: [targetTrip ? `📍 ${targetTrip.title}` : '📍 Places'],
    };
  }

  const visitedCount = matchedPlaces.filter((m) => m.place.visited).length;
  const todoCount = matchedPlaces.length - visitedCount;
  const previewNames = matchedPlaces
    .slice(0, 5)
    .map((m) => {
      const meta = PLAN_PLACE_CATEGORY_META[m.place.category] ?? PLAN_PLACE_CATEGORY_META.sight;
      const dayTag = m.place.dayNumber ? `Day ${m.place.dayNumber}` : 'Anytime';
      return `${meta.emoji} ${m.place.title} (${dayTag}${m.place.timeHint ? `, ${m.place.timeHint}` : ''}${m.place.visited ? ' ✓' : ''})`;
    })
    .join('; ');

  const headline = `${matchedPlaces.length} ${matchedPlaces.length === 1 ? 'place' : 'places'}${dayLabel} · ${todoCount} left`;
  const subline = `${scopeLabel} · ${visitedCount}/${matchedPlaces.length} visited`;
  const reply = `You have ${matchedPlaces.length} pinned ${matchedPlaces.length === 1 ? 'place' : 'places'}${dayLabel} for ${scopeLabel} (${todoCount} remaining): ${previewNames}.`;
  const facts = `${headline} in ${scopeLabel}. Places: ${previewNames}.`;

  const ans = emptyAnswerBase('plan_places', headline, subline, facts, 'matched_items');
  ans.matchedPlaces = matchedPlaces.slice(0, 10);

  return {
    answer: ans,
    deterministicReply: reply,
    nextContext: makeNextContext(prevContext, 'plan_places', targetTrip ? [targetTrip.id] : tripIds, headline),
    followUpChips: [`What's left to pack?`, `Pin a place for Day ${(dayNumber || 1) + 1}`],
    appliedFilterTags: [
      `📍 ${scopeLabel}`,
      ...(dayNumber ? [`Day ${dayNumber}`] : []),
      ...(filter !== 'all' ? [filter === 'todo' ? 'Unvisited' : 'Visited'] : []),
    ],
  };
}

/**
 * 3. Smart Packing Checklist Q&A ("What's left to pack?", "Did I pack my charger?")
 */
export function executePackingQuery(
  dataset: LedgerQueryDataset,
  tripIds: string[],
  rawQuery: string,
  prevContext: LedgerConversationContext = EMPTY_CONVERSATION_CONTEXT,
  opts?: { filter?: 'all' | 'todo' | 'done'; itemSearch?: string }
): LedgerPlanExecutionResult {
  const low = rawQuery.toLowerCase();
  const allPacking = dataset.packingItems ?? [];
  const targetTrip = resolveTargetTrip(dataset, tripIds, rawQuery);
  const tripIdSet = tripIds.length > 0 ? new Set(tripIds) : targetTrip ? new Set([targetTrip.id]) : null;

  const tripItems = allPacking.filter((i) => !tripIdSet || tripIdSet.has(i.tripId));
  const scopeLabel = targetTrip ? targetTrip.title : 'your trips';

  // Detect specific item question: "did I pack my charger?" / "is passport packed?"
  let itemSearch = opts?.itemSearch?.trim().toLowerCase() || '';
  if (!itemSearch) {
    const m =
      low.match(/did\s+i\s+pack\s+(?:my\s+|the\s+|a\s+)?([a-z0-9\s-]{2,35})\??/i) ||
      low.match(/is\s+(?:my\s+|the\s+)?([a-z0-9\s-]{2,35})\s+packed\??/i);
    if (m) itemSearch = m[1].trim().toLowerCase();
  }

  const tripById = new Map(dataset.trips.map((t) => [t.id, t]));

  if (itemSearch) {
    const hits = tripItems.filter((i) => i.label.toLowerCase().includes(itemSearch));
    if (hits.length === 0) {
      const reply = `"${itemSearch}" isn't on your ${scopeLabel} packing list yet. Say "Add ${itemSearch} to my packing list" if you want me to add it!`;
      const ans = emptyAnswerBase('packing_status', 'Not on packing list', scopeLabel, reply, 'text_only');
      return {
        answer: ans,
        deterministicReply: reply,
        nextContext: makeNextContext(prevContext, 'packing_status', targetTrip ? [targetTrip.id] : tripIds, reply),
        followUpChips: [`Add ${itemSearch} to my packing list`, `What's left to pack?`],
        appliedFilterTags: [`🎒 ${scopeLabel}`],
      };
    }
    const statusLines = hits
      .map((i) => `${i.label} (${i.packed ? 'packed ✓' : 'not packed yet'})`)
      .join(', ');
    const allPacked = hits.every((i) => i.packed);
    const reply = allPacked
      ? `Yes! ${statusLines} in ${scopeLabel}.`
      : `Not yet — ${statusLines} in ${scopeLabel}. You can tap it below to mark it packed!`;
    const ans = emptyAnswerBase(
      'packing_status',
      allPacked ? 'Packed ✓' : 'Still to pack',
      scopeLabel,
      reply,
      'matched_items'
    );
    ans.matchedPacking = hits.map((item) => ({
      item,
      tripTitle: tripById.get(item.tripId)?.title || scopeLabel,
    }));
    return {
      answer: ans,
      deterministicReply: reply,
      nextContext: makeNextContext(prevContext, 'packing_status', targetTrip ? [targetTrip.id] : tripIds, reply),
      followUpChips: allPacked ? [`What's left to pack?`] : [`Mark ${hits[0].label} as packed`, `What's left to pack?`],
      appliedFilterTags: [`🎒 ${scopeLabel}`],
    };
  }

  const filter =
    opts?.filter ??
    (/\b(left|remaining|unpacked|to\s+pack|still\s+need|missing)\b/.test(low)
      ? 'todo'
      : /\b(already\s+packed|done\s+packing|packed\s+items)\b/.test(low)
        ? 'done'
        : 'all');

  const filtered = tripItems.filter((i) => {
    if (filter === 'todo') return !i.packed;
    if (filter === 'done') return i.packed;
    return true;
  });

  if (tripItems.length === 0) {
    const msg = `Your packing list for ${scopeLabel} is empty. Say "Add passport, charger, and jacket to my packing list" to start one!`;
    const ans = emptyAnswerBase('packing_status', 'Empty packing list', scopeLabel, msg, 'text_only');
    return {
      answer: ans,
      deterministicReply: msg,
      nextContext: makeNextContext(prevContext, 'packing_status', targetTrip ? [targetTrip.id] : tripIds, msg),
      followUpChips: [`Add charger and sunglasses to packing list`],
      appliedFilterTags: [`🎒 ${scopeLabel}`],
    };
  }

  const packedCount = tripItems.filter((i) => i.packed).length;
  const remainingCount = tripItems.length - packedCount;
  const pct = Math.round((packedCount / tripItems.length) * 100);
  const shown = filtered.slice(0, 10);
  const names = shown.map((i) => `${i.label}${i.quantity && i.quantity > 1 ? ` ×${i.quantity}` : ''}`).join(', ');

  const headline =
    remainingCount === 0
      ? `100% packed (${packedCount}/${tripItems.length}) 🎉`
      : `${remainingCount} ${remainingCount === 1 ? 'item' : 'items'} left to pack (${pct}%)`;
  const subline = `${scopeLabel} · ${packedCount} of ${tripItems.length} packed`;
  const reply =
    remainingCount === 0
      ? `You're 100% packed for ${scopeLabel} — all ${tripItems.length} items are checked off!`
      : filter === 'done'
        ? `You've packed ${packedCount} of ${tripItems.length} items (${pct}%) for ${scopeLabel}: ${names}.`
        : `You have ${remainingCount} of ${tripItems.length} items left to pack for ${scopeLabel} (${pct}% done): ${names}${filtered.length > shown.length ? `, and ${filtered.length - shown.length} more` : ''}.`;

  const ans = emptyAnswerBase('packing_status', headline, subline, `${headline}. ${reply}`, 'matched_items');
  ans.matchedPacking = shown.map((item) => ({
    item,
    tripTitle: tripById.get(item.tripId)?.title || scopeLabel,
  }));

  return {
    answer: ans,
    deterministicReply: reply,
    nextContext: makeNextContext(prevContext, 'packing_status', targetTrip ? [targetTrip.id] : tripIds, headline),
    followUpChips:
      remainingCount > 0 && shown[0]
        ? [`Mark ${shown[0].label} as packed`, `What places are planned?`]
        : [`What places are planned?`],
    appliedFilterTags: [`🎒 ${scopeLabel}`, `${pct}% packed`],
  };
}

/**
 * 4. Multimodal Train / Bus / Road Trip Telemetry Q&A
 */
export function executeTransportTelemetryQuery(
  dataset: LedgerQueryDataset,
  tripIds: string[],
  rawQuery: string,
  prevContext: LedgerConversationContext = EMPTY_CONVERSATION_CONTEXT,
  opts?: { mode?: string }
): LedgerPlanExecutionResult {
  const low = rawQuery.toLowerCase();
  const targetTrip = resolveTargetTrip(dataset, tripIds, rawQuery);
  const tripIdSet = tripIds.length > 0 ? new Set(tripIds) : targetTrip ? new Set([targetTrip.id]) : null;

  const transports = dataset.transports.filter((t) => !tripIdSet || tripIdSet.has(t.tripId));
  const expenses = dataset.expenses.filter((e) => !tripIdSet || tripIdSet.has(e.tripId));
  const scopeLabel = targetTrip ? targetTrip.title : 'your trips';
  const homeCurr = (dataset.homeCurrency || 'INR').toUpperCase();

  const wantsRoad =
    opts?.mode === 'car' ||
    opts?.mode === 'road' ||
    /\b(road\s*trip|car|drive|driven|odometer|km\/l|mileage|fuel|petrol|diesel|toll|cost\s+per\s+km|cost\/km)\b/.test(low);
  const wantsRailBus =
    opts?.mode === 'train' ||
    opts?.mode === 'bus' ||
    /\b(train|bus|pnr|coach|berth|platform|bay|boarding|station)\b/.test(low);

  if (transports.length === 0) {
    const msg = `No road, train, bus, or ferry legs are logged for ${scopeLabel} yet.`;
    const ans = emptyAnswerBase('transport_telemetry', 'No ground transport logged', scopeLabel, msg, 'text_only');
    return {
      answer: ans,
      deterministicReply: msg,
      nextContext: makeNextContext(prevContext, 'transport_telemetry', targetTrip ? [targetTrip.id] : tripIds, msg),
      followUpChips: [`Total spend for ${scopeLabel}`],
      appliedFilterTags: [`🚗 ${scopeLabel}`],
    };
  }

  const roadStats = computeRoadTripStats({
    transports,
    expenses,
    distanceUnit: dataset.distanceUnit,
    preferredCurrency: homeCurr,
    fxRates: dataset.fxRates,
    fxSnapshots: dataset.fxSnapshots,
  });

  if (roadStats.hasRoadTrip && (wantsRoad || !wantsRailBus)) {
    const parts: string[] = [];
    if (roadStats.totalDistanceDisplay > 0) {
      parts.push(`${roadStats.totalDistanceDisplay.toLocaleString()} ${roadStats.distanceUnitLabel} driven`);
    }
    if (roadStats.fuelAndTollsHome > 0) {
      parts.push(`${formatMoney(roadStats.fuelAndTollsHome, homeCurr)} on fuel & tolls`);
    }
    if (roadStats.costPerUnit !== null) {
      parts.push(`${formatMoney(roadStats.costPerUnit, homeCurr)}/${roadStats.distanceUnitLabel}`);
    }
    if (roadStats.kmPerLiter !== null) {
      parts.push(`${roadStats.kmPerLiter} km/L efficiency`);
    }

    const carRoutes = transports
      .filter((t) => t.mode === 'own_car' || t.mode === 'rental_car')
      .map((t) => `${t.origin} → ${t.destination} (${formatDistance(computeTransportLegDistanceKm(t), dataset.distanceUnit)})`)
      .join('; ');

    const headline =
      roadStats.totalDistanceDisplay > 0
        ? `${roadStats.totalDistanceDisplay.toLocaleString()} ${roadStats.distanceUnitLabel} driven`
        : `${roadStats.carLegsCount} road trip ${roadStats.carLegsCount === 1 ? 'leg' : 'legs'}`;
    const subline = `${scopeLabel} · ${parts.slice(1).join(' · ') || carRoutes}`;
    const reply = `For ${scopeLabel}, your road trip stats are: ${parts.join(', ')}${carRoutes ? ` (${carRoutes})` : ''}.`;

    const ans = emptyAnswerBase('transport_telemetry', headline, subline, reply, 'compact_spend');
    ans.metrics = [
      { label: 'Driven', value: `${roadStats.totalDistanceDisplay} ${roadStats.distanceUnitLabel}` },
      { label: 'Fuel & Tolls', value: formatMoney(roadStats.fuelAndTollsHome, homeCurr) },
      ...(roadStats.costPerUnit !== null
        ? [{ label: `Cost / ${roadStats.distanceUnitLabel}`, value: formatMoney(roadStats.costPerUnit, homeCurr) }]
        : []),
      ...(roadStats.kmPerLiter !== null
        ? [{ label: 'Efficiency', value: `${roadStats.kmPerLiter} km/L` }]
        : []),
    ];

    return {
      answer: ans,
      deterministicReply: reply,
      nextContext: makeNextContext(prevContext, 'transport_telemetry', targetTrip ? [targetTrip.id] : tripIds, headline),
      followUpChips: [`Total spend for ${scopeLabel}`, `Biggest spend in ${scopeLabel}`],
      appliedFilterTags: [`🚗 Road Telemetry`, scopeLabel],
    };
  }

  // Train / Bus / Ferry boarding details
  const legLines = transports.slice(0, 6).map((t) => {
    const details = [
      t.operatorName,
      t.referenceCode ? `PNR/Ref ${t.referenceCode}` : null,
      t.seatOrVehicle,
      t.platformOrGate,
      t.boardingPoint ? `Board: ${t.boardingPoint}` : null,
    ]
      .filter(Boolean)
      .join(' · ');
    return `${t.mode.replace('_', ' ')} ${t.origin} → ${t.destination} (${t.startDate.slice(0, 10)})${details ? ` — ${details}` : ''}`;
  });
  const headline = `${transports.length} ground ${transports.length === 1 ? 'leg' : 'legs'} in ${scopeLabel}`;
  const reply = `Here are your transport details for ${scopeLabel}: ${legLines.join('; ')}.`;
  const ans = emptyAnswerBase('transport_telemetry', headline, scopeLabel, reply, 'text_only');
  return {
    answer: ans,
    deterministicReply: reply,
    nextContext: makeNextContext(prevContext, 'transport_telemetry', targetTrip ? [targetTrip.id] : tripIds, headline),
    followUpChips: [`Total spend for ${scopeLabel}`],
    appliedFilterTags: [`🚆 Transport`, scopeLabel],
  };
}

function computeVaultExpiryBadge(expiryDate?: string): {
  severity: 'expired' | 'soon' | 'ok' | 'none';
  label: string;
} {
  if (!expiryDate || !/^\d{4}-\d{2}-\d{2}/.test(expiryDate)) {
    return { severity: 'none', label: 'No expiry' };
  }
  const expMs = Date.parse(`${expiryDate.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(expMs)) return { severity: 'none', label: 'No expiry' };
  const todayMs = Date.parse(`${getTodayYmd()}T00:00:00Z`);
  const daysLeft = Math.round((expMs - todayMs) / 86400000);
  if (daysLeft < 0) return { severity: 'expired', label: 'Expired' };
  if (daysLeft === 0) return { severity: 'expired', label: 'Expires today' };
  if (daysLeft <= 30) return { severity: 'soon', label: `${daysLeft}d left` };
  if (daysLeft <= 180) return { severity: 'soon', label: `${Math.round(daysLeft / 30)}mo left` };
  return { severity: 'ok', label: `Exp ${expiryDate.slice(0, 10)}` };
}

/**
 * 5. Privacy-Safe Travel Vault Metadata Q&A (never exposes locked image/PDF files!)
 */
export function executeVaultInfoQuery(
  dataset: LedgerQueryDataset,
  tripIds: string[],
  rawQuery: string,
  prevContext: LedgerConversationContext = EMPTY_CONVERSATION_CONTEXT,
  opts?: { docType?: VaultDocCategory }
): LedgerPlanExecutionResult {
  const low = rawQuery.toLowerCase();
  const allDocs = dataset.vaultDocs ?? [];
  const targetTrip = resolveTargetTrip(dataset, tripIds, rawQuery);
  const tripById = new Map(dataset.trips.map((t) => [t.id, t]));

  const wantsExpiring = /\b(expir|renew|valid|soon|expired)\b/.test(low);
  let docTypeFilter: VaultDocCategory | undefined = opts?.docType;
  if (!docTypeFilter) {
    if (/\b(passport|license|id\s+card|aadhaar|driving)\b/.test(low)) docTypeFilter = 'passport_id';
    else if (/\bvisa\b/.test(low)) docTypeFilter = 'visa';
    else if (/\binsurance\b/.test(low)) docTypeFilter = 'insurance';
    else if (/\bboarding|ticket\b/.test(low)) docTypeFilter = 'ticket_qr';
    else if (/\bhotel|voucher\b/.test(low)) docTypeFilter = 'voucher';
    else if (/\brental\b/.test(low)) docTypeFilter = 'rental';
  }

  // Always include personal wallet docs (tripId == null/undefined) alongside trip docs!
  const candidateDocs = allDocs.filter((doc) => {
    if (docTypeFilter && doc.category !== docTypeFilter) return false;
    if (doc.tripId && tripIds.length > 0 && !tripIds.includes(doc.tripId) && !docTypeFilter && !wantsExpiring) {
      return false;
    }
    return true;
  });

  const enriched = candidateDocs.map((doc) => {
    const exp = computeVaultExpiryBadge(doc.expiryDate);
    return {
      doc,
      tripTitle: doc.tripId ? tripById.get(doc.tripId)?.title || 'Trip' : 'Personal Wallet',
      expiryLabel: exp.label,
      severity: exp.severity,
    };
  });

  const finalDocs = wantsExpiring
    ? enriched.filter((e) => e.severity === 'expired' || e.severity === 'soon' || Boolean(e.doc.expiryDate))
    : enriched;

  if (finalDocs.length === 0) {
    const msg = docTypeFilter
      ? `I couldn't find any ${docTypeFilter.replace('_', ' ')} saved in your Travel Vault yet.`
      : wantsExpiring
        ? `No documents with upcoming expiry dates are stored in your Travel Vault right now.`
        : `Your Travel Vault has no documents yet. You can add passports, visas, boarding passes, and insurance inside Passport or any trip's Bookings tab.`;
    const ans = emptyAnswerBase('vault_info', 'No vault documents found', 'Offline Travel Vault', msg, 'text_only');
    return {
      answer: ans,
      deterministicReply: msg,
      nextContext: makeNextContext(prevContext, 'vault_info', targetTrip ? [targetTrip.id] : tripIds, msg),
      followUpChips: [`What's left to pack?`],
      appliedFilterTags: [`🔐 Vault`],
    };
  }

  const lines = finalDocs.slice(0, 6).map((item) => {
    const refPart = item.doc.referenceCode ? `Ref: ${item.doc.referenceCode}` : '';
    const expPart = item.doc.expiryDate ? `Expires ${item.doc.expiryDate} (${item.expiryLabel})` : '';
    const lockNote = item.doc.isProtected ? '🔒 Locked file' : '';
    return `${item.doc.title} (${item.tripTitle})${[refPart, expPart, lockNote].filter(Boolean).length ? ' — ' + [refPart, expPart, lockNote].filter(Boolean).join(' · ') : ''}`;
  });

  const alertCount = finalDocs.filter((f) => f.severity === 'expired' || f.severity === 'soon').length;
  const headline =
    alertCount > 0
      ? `${alertCount} document ${alertCount === 1 ? 'alert' : 'alerts'} in Vault`
      : `${finalDocs.length} Vault ${finalDocs.length === 1 ? 'document' : 'documents'}`;
  const subline = 'Metadata only · locked files stay biometric-protected';
  const reply = `From your Travel Vault: ${lines.join('; ')}.`;

  const ans = emptyAnswerBase('vault_info', headline, subline, reply, 'matched_items');
  ans.matchedVaultDocs = finalDocs.slice(0, 8);

  return {
    answer: ans,
    deterministicReply: reply,
    nextContext: makeNextContext(prevContext, 'vault_info', targetTrip ? [targetTrip.id] : tripIds, headline),
    followUpChips: [`What's left to pack?`, `Show my trips`],
    appliedFilterTags: [`🔐 Travel Vault`],
  };
}

/**
 * 6. Spend-Free Trip Recap / Social Caption Generator
 */
export function executeTripCaptionQuery(
  dataset: LedgerQueryDataset,
  tripIds: string[],
  rawQuery: string,
  prevContext: LedgerConversationContext = EMPTY_CONVERSATION_CONTEXT
): LedgerPlanExecutionResult {
  const targetTrip = resolveTargetTrip(dataset, tripIds, rawQuery);
  if (!targetTrip) {
    const msg = 'Add a trip first and I can draft a shareable caption from your real stops and memories!';
    const ans = emptyAnswerBase('trip_caption', 'No trip found', '', msg, 'text_only');
    return {
      answer: ans,
      deterministicReply: msg,
      nextContext: prevContext,
      followUpChips: [],
      appliedFilterTags: [],
    };
  }

  const flights = dataset.flights.filter((f) => f.tripId === targetTrip.id);
  const transports = dataset.transports.filter((t) => t.tripId === targetTrip.id);
  const stops = dataset.stops.filter((s) => s.tripId === targetTrip.id);
  const places = (dataset.planPlaces ?? []).filter((p) => p.tripId === targetTrip.id);
  const memories = dataset.memories.filter((m) => m.tripId === targetTrip.id);

  const distKm =
    flights.reduce((s, f) => s + milesToKm(f.distanceMiles), 0) +
    transports.reduce((s, t) => s + computeTransportLegDistanceKm(t), 0);
  const distStr = distKm > 0 ? formatDistance(distKm, dataset.distanceUnit) : '';
  const startMs = Date.parse(`${targetTrip.startDate}T00:00:00Z`);
  const endMs = Date.parse(`${targetTrip.endDate}T00:00:00Z`);
  const days =
    Number.isFinite(startMs) && Number.isFinite(endMs)
      ? Math.max(1, Math.round((endMs - startMs) / 86400000) + 1)
      : 1;

  const stopNames = Array.from(
    new Set([
      ...stops.map((s) => s.cityName),
      ...transports.map((t) => t.destination),
      ...places.filter((p) => p.visited).map((p) => p.title),
    ])
  )
    .filter(Boolean)
    .slice(0, 5);

  const memoryQuotes = memories
    .map((m) => m.note?.trim())
    .filter(Boolean)
    .slice(0, 3);

  const isRoad = transports.some((t) => t.mode === 'own_car' || t.mode === 'rental_car');
  const emoji = targetTrip.flagEmoji || (isRoad ? '🚗' : '✈️');
  const reply = `${emoji} ${days} unforgettable ${days === 1 ? 'day' : 'days'} on ${targetTrip.title}${distStr ? ` · ${distStr} on the move` : ''}${stopNames.length ? ` through ${stopNames.join(' → ')}` : ''}.${memoryQuotes[0] ? ` Favorite moment: "${memoryQuotes[0]}".` : ' Already dreaming of the next chapter.'} #WanderersLedger`;

  // Strictly spend-free dossier for Gemini Nano narration
  const factSummary =
    `SPEND-FREE CAPTION DATA (do NOT mention money or prices): ` +
    `Trip "${targetTrip.title}" (${days} days, ${targetTrip.startDate} to ${targetTrip.endDate}). ` +
    (distStr ? `Distance: ${distStr}. ` : '') +
    (stopNames.length ? `Highlights/Stops: ${stopNames.join(', ')}. ` : '') +
    (memoryQuotes.length ? `Memories: ${memoryQuotes.join(' | ')}. ` : '');

  const ans = emptyAnswerBase(
    'trip_caption',
    `${emoji} ${targetTrip.title} Caption`,
    'Spend-free shareable draft',
    factSummary,
    'text_only'
  );
  ans.tripDossier = factSummary;

  return {
    answer: ans,
    deterministicReply: reply,
    nextContext: makeNextContext(prevContext, 'trip_caption', [targetTrip.id], `Caption for ${targetTrip.title}`),
    followUpChips: [`Total spend for ${targetTrip.title}`, `What places did I visit?`],
    appliedFilterTags: [`✨ Spend-Free Caption`, targetTrip.title],
  };
}

const LEADING_POLITE_PREFIX_RX =
  /^(?:(?:hey|hi|please|pls|can\s+you|could\s+you|would\s+you|i\s+want\s+to|i\s+wanna|i'd\s+like\s+to|i\s+would\s+like\s+to|i\s+need\s+to|let's|lets)\s+)+/i;

function cleanExpenseMerchantFallback(rawText: string, amount: number): string {
  const withoutPrefix = rawText
    .replace(LEADING_POLITE_PREFIX_RX, '')
    .replace(/^(?:add|log|record|save|spent|paid|bought|new\s+expense|an?\s+expense|expense)\s+/i, '')
    .replace(/[₹$€£¥]\s*\d[\d,]*(?:\.\d+)?\s*k?/gi, ' ')
    .replace(/\b\d[\d,]*(?:\.\d+)?\s*k?\s*(?:rs\.?|inr|usd|eur|gbp|chf|jpy|aed|sgd|thb|rupees?|dollars?|euros?|francs?|pounds?)?\b/gi, ' ')
    .replace(/\b(?:upi|gpay|phonepe|paytm|cash|card|credit|debit|forex|yesterday|today)\b/gi, ' ')
    .replace(/\b(?:in|to|into|for|on|at|my|the|a|an|new|expense|bill|spend|trip)\b/gi, ' ')
    .replace(/[^\p{L}\p{N}\s&'-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (withoutPrefix.length >= 2) {
    return withoutPrefix
      .split(' ')
      .slice(0, 4)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  }
  return amount > 0 ? 'Trip Expense' : 'Expense';
}

export function extractGroundedExpenseFields(
  rawText: string,
  defaultCurrency: string
): {
  amount: number;
  currency: string;
  merchant: string;
  category: ExpenseCategory;
  paymentMethod?: string;
  date: string;
} | null {
  const core = rawText.trim().replace(LEADING_POLITE_PREFIX_RX, '').replace(/\?+$/, '').trim();
  const stripped = core
    .replace(/^(?:add|log|record|save|spent|paid|bought|expense)\s+/i, '')
    .replace(/^(?:an?\s+|new\s+)?(?:expense\s+(?:of\s+)?)?/i, '')
    .trim();
  const parsed = parseNaturalExpenseDeterministic(stripped, {
    defaultCurrency,
    defaultDate: getTodayYmd(),
  });
  if (!parsed || parsed.amount <= 0) return null;

  const trimmedMerchant = (parsed.merchant || '')
    .replace(/^(?:for|on|at|to|in|my|the|a|an)\s+/i, '')
    .trim();
  const genericMerchant =
    !trimmedMerchant ||
    /^(?:expense|trip expense|quick expense|new expense)$/i.test(trimmedMerchant);
  const merchant = genericMerchant
    ? cleanExpenseMerchantFallback(core, parsed.amount)
    : trimmedMerchant;

  return {
    amount: parsed.amount,
    currency: parsed.currency,
    merchant,
    category: parsed.category,
    paymentMethod: parsed.paymentMethod,
    date: parsed.date || getTodayYmd(),
  };
}

export interface IncompleteWritePromptResult {
  reply: string;
  chips: string[];
  tags: string[];
  tripId: string;
}

/**
 * Catches detail-less write prompts like "Can I add a new expense to Masinagudi Trip?"
 * or "I want to add a place" so Ask asks for details instead of letting an LLM hallucinate values!
 */
export function parseIncompleteWritePrompt(
  rawText: string,
  dataset: LedgerQueryDataset,
  prevContext: LedgerConversationContext,
  scopedTripId?: string
): IncompleteWritePromptResult | null {
  const clean = rawText.trim();
  const low = clean.toLowerCase();
  if (!clean) return null;

  const targetTrip = resolveTargetTrip(dataset, prevContext.activeTripIds, clean, scopedTripId);
  const tripTitle = targetTrip?.title || 'your trip';
  const currSym =
    (targetTrip?.homeCurrency || dataset.homeCurrency || 'INR').toUpperCase() === 'INR'
      ? '₹'
      : `${(targetTrip?.homeCurrency || dataset.homeCurrency || 'USD').toUpperCase()} `;

  const hasNumber = /\d/.test(clean);

  // 1) Asking to add/log an expense without providing an amount
  const wantsExpenseAdd =
    /\b(?:add|log|record|create|enter|put|new)\b/.test(low) &&
    /\b(?:expense|spend|bill|receipt|cost|purchase)\b/.test(low) &&
    !hasNumber &&
    !/\b(?:how\s+much|total|show|list|compare|biggest|highest|cheapest|most|summary|breakdown)\b/.test(low);
  if (wantsExpenseAdd && targetTrip) {
    return {
      reply: `Sure! Tell me the amount and what it was for in ${tripTitle} — for example: "Add ${currSym}1,500 for petrol" or "Add ${currSym}450 coffee at Rasta Cafe on UPI".`,
      chips: [
        `Add ${currSym}1500 for petrol`,
        `Add ${currSym}450 coffee on UPI`,
      ],
      tags: [`⚡ Add Expense`, tripTitle],
      tripId: targetTrip.id,
    };
  }

  // 2) Asking to add a place without naming one
  const wantsPlaceAdd =
    /^(?:can\s+i|could\s+i|i\s+(?:want\s+to|wanna|'d\s+like\s+to)|how\s+do\s+i|please)?\s*(?:add|pin)\s+(?:a\s+)?(?:new\s+)?(?:place|spot|stop|attraction|sight)(?:\s+(?:to|in|for)\s+.+)?\??$/i.test(
      clean
    );
  if (wantsPlaceAdd && targetTrip) {
    return {
      reply: `Sure! Tell me the place name and optional day for ${tripTitle} — for example: "Add Abbey Falls to Day 2 morning".`,
      chips: [`What places are planned in ${tripTitle}?`],
      tags: [`📍 Add Place`, tripTitle],
      tripId: targetTrip.id,
    };
  }

  // 3) Asking to add to packing list without naming items
  const wantsPackingAdd =
    /^(?:can\s+i|could\s+i|i\s+(?:want\s+to|wanna|'d\s+like\s+to)|how\s+do\s+i|please)?\s*(?:add|put)\s+(?:something|an?\s+item|items?|things?)?\s*(?:to|in|into|on)\s+(?:my\s+|the\s+)?packing(?:\s+list)?(?:\s+(?:for|in)\s+.+)?\??$/i.test(
      clean
    );
  if (wantsPackingAdd && targetTrip) {
    return {
      reply: `Sure! Tell me what items to add to ${tripTitle}'s packing list — for example: "Add raincoat, torch and power bank to my packing list".`,
      chips: [`What's left to pack for ${tripTitle}?`],
      tags: [`🎒 Packing`, tripTitle],
      tripId: targetTrip.id,
    };
  }

  return null;
}

/**
 * 7. Deterministic Natural-Language Write Action Detector
 * Cleanly parses write commands so Ask works both with Gemini Nano 4 AND offline fallback!
 */
export function parseDeterministicWriteAction(
  rawText: string,
  dataset: LedgerQueryDataset,
  prevContext: LedgerConversationContext,
  scopedTripId?: string
): ParsedChatWriteIntent | null {
  const clean = rawText.trim();
  if (!clean) return null;

  // Strip polite / conversational openers ("I wanna add...", "Can you log...", "Please pin...")
  const core = clean.replace(LEADING_POLITE_PREFIX_RX, '').replace(/\?+$/, '').trim();
  const coreLow = core.toLowerCase();

  // Only allow trailing '?' if it was a polite command like "Can you add 1500 for petrol?"
  const isQuestionWithoutPoliteVerb =
    clean.endsWith('?') && !/^(?:can\s+you|could\s+you|would\s+you)\b/i.test(clean);
  if (isQuestionWithoutPoliteVerb) return null;

  const targetTrip = resolveTargetTrip(dataset, prevContext.activeTripIds, clean, scopedTripId);
  if (!targetTrip) return null;

  // A) Check / Uncheck packing items: "mark passport and charger as packed" / "uncheck umbrella"
  const checkMatch =
    core.match(
      /^(?:mark|check(?:\s+off)?|set)\s+(.+?)\s+(?:as\s+)?(packed|done|unpacked)\b/i
    ) ||
    core.match(/^(?:i\s+)?packed\s+(?:my\s+|the\s+)?(.+)$/i);
  if (checkMatch) {
    const rawItems = checkMatch[1]
      .replace(/\s+(?:for|in|on)\s+.+$/i, '')
      .trim();
    const isUncheck = /\bunpacked\b/i.test(checkMatch[2] || '');
    const items = splitItemList(rawItems);
    if (items.length > 0) {
      return {
        action: isUncheck ? 'uncheck_packing' : 'check_packing',
        tripId: targetTrip.id,
        tripTitle: targetTrip.title,
        packingItems: items,
      };
    }
  }

  // B) Add packing items: "add raincoat, torch and power bank to my packing list" / "pack sunglasses"
  const addPackMatch =
    core.match(
      /^(?:add|put)\s+(.+?)\s+(?:to|in|into|on)\s+(?:my\s+|the\s+)?packing(?:\s+list)?(?:\s+(?:for|in)\s+.+)?$/i
    ) ||
    core.match(/^pack\s+(.+)$/i);
  if (addPackMatch) {
    const rawItems = addPackMatch[1].replace(/\s+(?:for|in)\s+.+$/i, '').trim();
    const items = splitItemList(rawItems);
    if (items.length > 0) {
      return {
        action: 'add_packing',
        tripId: targetTrip.id,
        tripTitle: targetTrip.title,
        packingItems: items,
        packingCategory: inferPackingCategory(items[0]),
      };
    }
  }

  // C) Pin a place to Plan: "add Deer Park to Day 2 morning" / "pin Rasta Cafe as a food stop"
  const placeMatch =
    core.match(
      /^(?:pin|add|plan|visit)\s+(.+?)\s+(?:to|for|on)\s+day\s*(\d{1,2})(?:\s+(morning|afternoon|evening|night|lunch|dinner|sunset|sunrise|\d{1,2}:\d{2}))?(?:\s+(?:of|in|for)\s+.+)?$/i
    ) ||
    core.match(
      /^(?:pin|add)\s+(.+?)\s+(?:to\s+(?:my\s+|the\s+)?(?:plan|places|itinerary)|as\s+a\s+(?:sight|food|cafe|restaurant|activity|shop|place)(?:\s+stop)?)(?:\s+(?:for|in|on)\s+.+)?$/i
    );
  if (placeMatch && !/[₹$€£¥]\s*\d|\b\d+(?:\.\d+)?\s*(?:rs|inr|usd|eur|gbp|chf|rupees?|dollars?|euros?)\b/i.test(core)) {
    const rawTitle = placeMatch[1]
      .replace(/^(?:a\s+|the\s+)?(?:place\s+)?/i, '')
      .trim();
    const dayNum = placeMatch[2] ? parseInt(placeMatch[2], 10) : undefined;
    const timeHint = placeMatch[3]?.trim();
    if (rawTitle.length >= 2) {
      return {
        action: 'add_place',
        tripId: targetTrip.id,
        tripTitle: targetTrip.title,
        placeTitle: rawTitle,
        dayNumber: dayNum,
        timeHint,
        placeCategory: inferPlaceCategory(core),
      };
    }
  }

  // D) Log / Add an expense: "add ₹450 lunch at Rasta Cafe on UPI", "I wanna add 1500 for petrol", "spent 25 EUR on train tickets"
  const looksLikeExpenseWrite =
    /^(?:add|log|record|spent|paid|bought|expense)\b/i.test(coreLow) &&
    /(?:[₹$€£¥]\s*\d|\b\d+(?:\.\d+)?\s*k?\s*(?:rs\.?|inr|usd|eur|gbp|chf|jpy|aed|sgd|thb|rupees?|dollars?|euros?|francs?|pounds?)\b|\b(?:add|log|record|spent|paid|bought|expense)\s+(?:an?\s+|new\s+)?(?:expense\s+(?:of\s+)?)?\d+)/i.test(
      core
    );
  if (looksLikeExpenseWrite) {
    const extracted = extractGroundedExpenseFields(
      core,
      targetTrip.homeCurrency || dataset.homeCurrency || 'INR'
    );
    if (extracted && extracted.amount > 0) {
      return {
        action: 'add_expense',
        tripId: targetTrip.id,
        tripTitle: targetTrip.title,
        amount: extracted.amount,
        currency: extracted.currency,
        merchant: extracted.merchant,
        expenseCategory: extracted.category,
        paymentMethod: extracted.paymentMethod,
        date: extracted.date,
      };
    }
  }

  return null;
}

export function splitItemList(raw: string): string[] {
  return raw
    .split(/\s*(?:,|&|\band\b)\s*/i)
    .map((s) => s.replace(/^(?:my|the|a|an|some)\s+/i, '').trim())
    .filter((s) => s.length >= 2 && s.length <= 60)
    .slice(0, 10);
}

export function inferPackingCategory(label: string): PackingCategory {
  const low = (label || '').toLowerCase();
  if (/\b(passport|visa|ticket|id|license|insurance|boarding|document|card|forex|cash)\b/.test(low)) {
    return 'documents';
  }
  if (/\b(charger|cable|power\s*bank|adapter|camera|gopro|laptop|earbud|headphone|phone|battery|torch|flashlight)\b/.test(low)) {
    return 'tech';
  }
  if (/\b(jacket|shirt|pant|shoe|sock|raincoat|sweater|hoodie|jeans|dress|shorts|cap|hat|sunglass|umbrella|clothes)\b/.test(low)) {
    return 'clothing';
  }
  if (/\b(toothbrush|paste|shampoo|soap|sunscreen|cream|lotion|medicine|meds|first\s*aid|deodorant|perfume|towel)\b/.test(low)) {
    return 'toiletries';
  }
  if (/\b(fastag|tyre|tire|car|dashcam|aux|neck\s*pillow|snacks|water|thermos|coolbox)\b/.test(low)) {
    return 'road_trip';
  }
  return 'essentials';
}

export function inferPlaceCategory(text: string): PlanPlaceCategory {
  const low = (text || '').toLowerCase();
  if (/\b(cafe|coffee|bakery|tea|roastery)\b/.test(low)) return 'cafe';
  if (/\b(restaurant|dinner|lunch|breakfast|food|eat|hotel|dhaba|bar|pub|pizza|biryani)\b/.test(low)) {
    return 'food';
  }
  if (/\b(safari|trek|hike|rafting|kayak|zip|museum|zoo|activity|boat|tour|ride)\b/.test(low)) {
    return 'activity';
  }
  if (/\b(market|mall|shop|souvenir|store|bazaar)\b/.test(low)) return 'shop';
  return 'sight';
}

export { PACKING_CATEGORY_META, PLAN_PLACE_CATEGORY_META };
