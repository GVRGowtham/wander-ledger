import type {
  NativeChatContent,
  NativeChatPart,
  NativeFunctionCallResult,
  NativeToolDeclaration,
} from '../../modules/local-genai';
import {
  ExpenseCategory,
  PackingCategory,
  PlanPlaceCategory,
  Trip,
  VaultDocCategory,
} from '../types/models';
import {
  EMPTY_CONVERSATION_CONTEXT,
  LedgerConversationContext,
  LedgerQueryPlan,
} from './ledgerChatTypes';
import {
  executeOfflineFxQuery,
  executePackingQuery,
  executePlanPlacesQuery,
  executeTransportTelemetryQuery,
  executeTripCaptionQuery,
  executeVaultInfoQuery,
  extractGroundedExpenseFields,
  inferPackingCategory,
  inferPlaceCategory,
  ParsedChatWriteIntent,
  splitItemList,
} from './ledgerExtendedService';
import {
  executeLedgerQueryPlan,
  LedgerAnswer,
  LedgerPlanExecutionResult,
  LedgerQueryDataset,
  parseDeterministicQueryPlan,
} from './ledgerQueryEngine';
import { getTodayYmd } from './spendCurrencyUtils';

const VALID_CATEGORIES = new Set<string>([
  'dining',
  'fuel',
  'lodging',
  'flights',
  'transit',
  'activities',
  'shopping',
  'other',
]);

/**
 * 11 crisp, camelCase ML Kit GenAI FunctionDeclaration schemas for Gemini Nano 4+.
 * Covers full-trip reads (spend, comparisons, daily budget, payments, receipts, bookings,
 * road telemetry, places, packing, vault metadata, geography, offline FX) + conversational
 * write actions (log expense, pin place, add/check packing items).
 */
export const LEDGER_AGENT_TOOL_DECLARATIONS: NativeToolDeclaration[] = [
  {
    name: 'getSpendTotal',
    description:
      'Get exact total spending across bills, stays, and transports for a trip, category, payment method, or year. Use for "how much did I spend", "total spend", or filtered spend totals.',
    parameters: {
      type: 'object',
      properties: {
        tripName: {
          type: 'string',
          description: 'Optional trip title or city name (omit to use active trip or all trips).',
        },
        category: {
          type: 'string',
          description: 'Optional single expense category to include.',
          enum: ['dining', 'fuel', 'lodging', 'flights', 'transit', 'activities', 'shopping', 'other'],
        },
        excludeCategory: {
          type: 'string',
          description: 'Optional expense category to exclude (e.g. lodging to exclude stays/hotels).',
          enum: ['dining', 'fuel', 'lodging', 'flights', 'transit', 'activities', 'shopping', 'other'],
        },
        paymentMethod: {
          type: 'string',
          description: 'Optional payment method or card name (e.g. UPI, Cash, HDFC Infinia).',
        },
        year: {
          type: 'string',
          description: 'Optional 4-digit year filter (e.g. 2026).',
        },
        allTrips: {
          type: 'boolean',
          description: 'Set true if the user asks across all trips overall.',
        },
      },
    },
  },
  {
    name: 'getTopOrLowestSpend',
    description:
      'Find the biggest, largest, highest, most expensive, or smallest/cheapest single spend, stay, or spending category (plus top runner-ups). Use for "biggest spend", "most expensive bill", "top category", or "cheapest expense".',
    parameters: {
      type: 'object',
      properties: {
        tripName: {
          type: 'string',
          description: 'Optional trip title or city name.',
        },
        direction: {
          type: 'string',
          description: 'Use "highest" for biggest/most expensive, or "lowest" for cheapest/smallest.',
          enum: ['highest', 'lowest'],
        },
        category: {
          type: 'string',
          description: 'Optional category filter (e.g. dining, lodging, fuel).',
          enum: ['dining', 'fuel', 'lodging', 'flights', 'transit', 'activities', 'shopping', 'other'],
        },
        byCategory: {
          type: 'boolean',
          description: 'Set true when asking for the top or smallest spending category rather than an individual spend.',
        },
        paymentMethod: {
          type: 'string',
          description: 'Optional payment method or card filter.',
        },
      },
    },
  },
  {
    name: 'compareTrips',
    description:
      'Compare spending, daily averages, distance, and top categories side by side between two trips (e.g. "compare Masinagudi vs Coorg", "compare against Coorg", or "compare food spend in two trips").',
    parameters: {
      type: 'object',
      properties: {
        firstTripName: {
          type: 'string',
          description: 'First trip title or city (omit to use the current active or previous trip).',
        },
        secondTripName: {
          type: 'string',
          description: 'Second trip title or city to compare against.',
        },
        category: {
          type: 'string',
          description: 'Optional category to compare (e.g. dining, lodging, fuel).',
          enum: ['dining', 'fuel', 'lodging', 'flights', 'transit', 'activities', 'shopping', 'other'],
        },
      },
      required: ['secondTripName'],
    },
  },
  {
    name: 'getDailySpendAndBudget',
    description:
      'Check trip budget status (over/under/remaining), daily average burn rate per day, or day-by-day spending spikes (e.g. which day cost the most).',
    parameters: {
      type: 'object',
      properties: {
        tripName: {
          type: 'string',
          description: 'Optional trip title or city name.',
        },
        mode: {
          type: 'string',
          description: 'Choose "budget_check", "daily_average", or "day_breakdown".',
          enum: ['budget_check', 'daily_average', 'day_breakdown'],
        },
        excludeCategory: {
          type: 'string',
          description: 'Optional category to exclude (e.g. lodging).',
          enum: ['dining', 'fuel', 'lodging', 'flights', 'transit', 'activities', 'shopping', 'other'],
        },
      },
      required: ['mode'],
    },
  },
  {
    name: 'getPaymentMethodBreakdown',
    description:
      'Show how much was paid by each payment method (UPI, Cash, Forex, credit/debit cards) with percentages.',
    parameters: {
      type: 'object',
      properties: {
        tripName: {
          type: 'string',
          description: 'Optional trip title or city name.',
        },
      },
    },
  },
  {
    name: 'searchReceiptsAndBills',
    description:
      'Search bills by merchant name, item/dish inside receipt OCR text (e.g. Ghee Phulka, coffee, Saffron), or filter bills above/below a home-currency amount.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Merchant name, dish, or keyword to search inside bills and OCR text.',
        },
        tripName: {
          type: 'string',
          description: 'Optional trip title or city name.',
        },
        minAmount: {
          type: 'number',
          description: 'Optional minimum spend amount in home currency.',
        },
        maxAmount: {
          type: 'number',
          description: 'Optional maximum spend amount in home currency.',
        },
      },
    },
  },
  {
    name: 'getTripBookingsAndStays',
    description:
      'Fetch hotel stays, flights, ground transport / road trip telemetry (km driven, fuel & tolls, cost/km, train PNR/coach/platform), trip summary, or a spend-free social caption.',
    parameters: {
      type: 'object',
      properties: {
        tripName: {
          type: 'string',
          description: 'Optional trip title or city name.',
        },
        section: {
          type: 'string',
          description:
            'Choose "stays", "flights", "transport_telemetry" (road km/cost per km/train PNR), "summary", or "story_caption" (spend-free caption/story).',
          enum: ['stays', 'flights', 'transport_telemetry', 'summary', 'story_caption'],
        },
        year: {
          type: 'string',
          description: 'Optional 4-digit year filter.',
        },
      },
      required: ['section'],
    },
  },
  {
    name: 'getTripPlanPackingAndVault',
    description:
      'Query pinned itinerary places ("Day 2 plan", "unvisited places"), smart packing checklist ("what is left to pack", "did I pack charger"), or privacy-safe Travel Vault metadata (passport/visa expiry dates & ref numbers).',
    parameters: {
      type: 'object',
      properties: {
        section: {
          type: 'string',
          description: 'Choose "places", "packing", or "vault".',
          enum: ['places', 'packing', 'vault'],
        },
        tripName: {
          type: 'string',
          description: 'Optional trip title or city name.',
        },
        dayNumber: {
          type: 'number',
          description: 'Optional Day number for places (e.g. 2 for Day 2).',
        },
        filter: {
          type: 'string',
          description: 'Optional filter: "all", "todo" (unpacked/unvisited), or "done" (packed/visited).',
          enum: ['all', 'todo', 'done'],
        },
        itemSearch: {
          type: 'string',
          description: 'Optional specific packing item name to check (e.g. charger, passport).',
        },
        docType: {
          type: 'string',
          description: 'Optional vault document category filter.',
          enum: ['passport_id', 'visa', 'insurance', 'voucher', 'ticket_qr', 'rental', 'other'],
        },
      },
      required: ['section'],
    },
  },
  {
    name: 'getTravelGeographyAndTrips',
    description:
      'List visited countries, cities, passport ink stamps, transit hubs, or list/count all recorded trips.',
    parameters: {
      type: 'object',
      properties: {
        section: {
          type: 'string',
          description: 'Choose "geography" for countries/cities/stamps, or "trips_overview" to list/count trips.',
          enum: ['geography', 'trips_overview'],
        },
        year: {
          type: 'string',
          description: 'Optional 4-digit year filter.',
        },
      },
      required: ['section'],
    },
  },
  {
    name: 'convertCurrency',
    description:
      'Convert an amount between any two currencies offline using cached ECB exchange rates (e.g. "45 CHF in INR", "convert 120 EUR to rupees").',
    parameters: {
      type: 'object',
      properties: {
        amount: {
          type: 'number',
          description: 'Amount to convert.',
        },
        fromCurrency: {
          type: 'string',
          description: '3-letter source currency ISO code (e.g. EUR, CHF, USD).',
        },
        toCurrency: {
          type: 'string',
          description: 'Optional 3-letter target currency ISO code (defaults to user home currency).',
        },
      },
      required: ['amount', 'fromCurrency'],
    },
  },
  {
    name: 'performTripAction',
    description:
      'Perform a trip write action when the user explicitly asks to add/log an expense, pin a place to their Day Plan, or add/check items on their packing list.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          description: 'Action type to perform.',
          enum: ['add_expense', 'add_place', 'add_packing', 'check_packing', 'uncheck_packing'],
        },
        tripName: {
          type: 'string',
          description: 'Optional target trip name.',
        },
        amount: {
          type: 'number',
          description: 'Expense amount (for add_expense).',
        },
        currency: {
          type: 'string',
          description: '3-letter currency code (for add_expense).',
        },
        merchant: {
          type: 'string',
          description: 'Merchant or expense title (for add_expense).',
        },
        category: {
          type: 'string',
          description: 'Expense category (for add_expense).',
          enum: ['dining', 'fuel', 'lodging', 'flights', 'transit', 'activities', 'shopping', 'other'],
        },
        paymentMethod: {
          type: 'string',
          description: 'Payment method like UPI, Cash, Card (for add_expense).',
        },
        placeTitle: {
          type: 'string',
          description: 'Place name to pin (for add_place).',
        },
        dayNumber: {
          type: 'number',
          description: 'Optional Day number (for add_place).',
        },
        timeHint: {
          type: 'string',
          description: 'Optional time hint like morning, lunch, sunset (for add_place).',
        },
        itemsCsv: {
          type: 'string',
          description: 'Comma-separated packing item names (for add_packing / check_packing / uncheck_packing).',
        },
      },
      required: ['action'],
    },
  },
];

export function buildLedgerAgentSystemInstruction(
  dataset: LedgerQueryDataset,
  scopedTripId?: string
): string {
  const homeCurr = (dataset.homeCurrency || 'USD').toUpperCase();
  const sortedTrips = [...dataset.trips]
    .sort((a, b) => b.startDate.localeCompare(a.startDate))
    .slice(0, 12);
  const tripList =
    sortedTrips.length > 0
      ? sortedTrips
          .map((t) => `"${t.title}" (${t.startDate.slice(0, 4)})`)
          .join(', ')
      : 'none';
  const scopedTrip = scopedTripId
    ? dataset.trips.find((t) => t.id === scopedTripId)
    : undefined;

  return (
    `You are Wanderer's Ledger, a sharp, warm, 100% offline travelogue assistant.\n` +
    `Home currency: ${homeCurr}. Recorded trips: ${tripList}.\n` +
    (scopedTrip ? `Current active trip scope: "${scopedTrip.title}".\n` : '') +
    `Rules:\n` +
    `1. ALWAYS call the most specific tool to look up real ledger data before answering. NEVER invent, estimate, or guess any spend, date, hotel, flight, or country.\n` +
    `2. Use compareTrips to compare two trips (omit firstTripName to use the active/previous trip), getTopOrLowestSpend for biggest/cheapest, getTripPlanPackingAndVault for places/packing/vault, convertCurrency for FX math, and performTripAction ONLY when the user explicitly provides the real amount/place/item to add.\n` +
    `3. NEVER call performTripAction with guessed or placeholder values (e.g. never invent ₹500 or "Local Cafe"). If the user asks to add an expense, place, or packing item without giving the amount or item name, ask them for those details first.\n` +
    `4. Answer in 1 to 3 concise, friendly sentences using ONLY exact values returned by the tool(s). For story_caption, NEVER mention money or prices.`
  );
}

function asString(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t.length > 0 ? t : null;
}

function asNumber(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? parseFloat(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

function asCategory(v: unknown): ExpenseCategory | null {
  const s = asString(v)?.toLowerCase();
  if (!s) return null;
  if (VALID_CATEGORIES.has(s)) return s as ExpenseCategory;
  if (s === 'food' || s === 'meals' || s === 'restaurant') return 'dining';
  if (s === 'hotel' || s === 'hotels' || s === 'stay' || s === 'stays' || s === 'accommodation') {
    return 'lodging';
  }
  if (s === 'petrol' || s === 'gas' || s === 'tolls') return 'fuel';
  if (s === 'flight' || s === 'airfare') return 'flights';
  if (s === 'transport' || s === 'train' || s === 'taxi') return 'transit';
  return null;
}

function findSingleTripIdByName(
  tripName: string | null,
  dataset: LedgerQueryDataset
): string | null {
  if (!tripName) return null;
  const low = tripName.toLowerCase();
  if (low === 'all' || low === 'all trips' || low === 'overall') return null;
  const exact = dataset.trips.find(
    (t) =>
      t.id === tripName ||
      t.title.toLowerCase() === low ||
      t.title.toLowerCase().replace(/\s+trip$/i, '').trim() === low ||
      t.destinationCity.toLowerCase() === low
  );
  if (exact) return exact.id;
  const partial = dataset.trips.find(
    (t) =>
      t.title.toLowerCase().includes(low) ||
      low.includes(t.title.toLowerCase().replace(/\s+trip$/i, '').trim()) ||
      (t.destinationCity && t.destinationCity.toLowerCase().includes(low)) ||
      (t.destinationCountry && t.destinationCountry.toLowerCase().includes(low))
  );
  return partial ? partial.id : null;
}

function resolveTripIdsFromArg(
  tripName: string | null,
  allTripsFlag: boolean,
  dataset: LedgerQueryDataset,
  prevContext: LedgerConversationContext,
  scopedTripId?: string
): string[] {
  if (allTripsFlag) return [];
  if (scopedTripId && !tripName) {
    const exists = dataset.trips.some((t) => t.id === scopedTripId);
    if (exists) return [scopedTripId];
  }
  if (tripName) {
    const low = tripName.toLowerCase();
    if (low === 'all' || low === 'all trips' || low === 'overall') return [];
    const exactId = findSingleTripIdByName(tripName, dataset);
    if (exactId) return [exactId];
  }
  if (scopedTripId && dataset.trips.some((t) => t.id === scopedTripId)) {
    return [scopedTripId];
  }
  if (prevContext.activeTripIds.length > 0) {
    const valid = new Set(dataset.trips.map((t) => t.id));
    return prevContext.activeTripIds.filter((id) => valid.has(id));
  }
  return [];
}

function makeBasePlan(
  intent: LedgerQueryPlan['intent'],
  tripIds: string[],
  overrides: Partial<LedgerQueryPlan> = {}
): LedgerQueryPlan {
  return {
    intent,
    tripIds,
    year: null,
    month: null,
    includeCategories: [],
    excludeCategories: [],
    paymentMethod: null,
    minAmountHome: null,
    maxAmountHome: null,
    direction: 'highest',
    perDay: intent === 'daily_average',
    searchText: null,
    isFollowUp: false,
    ...overrides,
  };
}

export interface ExecutedAgentToolResult {
  toolResponse: Record<string, unknown>;
  execution: LedgerPlanExecutionResult;
  writeIntent?: ParsedChatWriteIntent;
}

/**
 * Executes a single Gemini Nano 4 `FunctionCall` deterministically against the
 * in-memory SQLite ledger dataset and returns structured JSON for `FunctionResponsePart`
 * alongside the full `LedgerPlanExecutionResult` for UI card rendering.
 */
export function executeLedgerAgentToolCall(
  call: NativeFunctionCallResult,
  dataset: LedgerQueryDataset,
  prevContext: LedgerConversationContext = EMPTY_CONVERSATION_CONTEXT,
  scopedTripId?: string,
  userMessage = ''
): ExecutedAgentToolResult {
  const args = call.args || {};
  const tripName = asString(args.tripName);
  const allTripsFlag = Boolean(args.allTrips);
  const rawYear = asString(args.year);
  const year = rawYear && /^20\d{2}$/.test(rawYear) ? rawYear : null;
  const cat = asCategory(args.category);
  const exclCat = asCategory(args.excludeCategory);
  const paymentMethod = asString(args.paymentMethod);

  const tripIds = resolveTripIdsFromArg(
    tripName,
    allTripsFlag,
    dataset,
    prevContext,
    scopedTripId
  );

  // Direct Ask 2.0 handlers that bypass generic plan construction
  if (call.name === 'convertCurrency') {
    const amount = asNumber(args.amount) ?? 1;
    const from = (asString(args.fromCurrency) || 'USD').toUpperCase();
    const to = (asString(args.toCurrency) || dataset.homeCurrency || 'INR').toUpperCase();
    const execution = executeOfflineFxQuery({ amount, from, to }, dataset, prevContext);
    return {
      toolResponse: {
        status: 'ok',
        headline: execution.answer.headline,
        details: execution.answer.factSummaryForAi,
      },
      execution,
    };
  }

  if (call.name === 'getTripPlanPackingAndVault') {
    const sec = (asString(args.section) || 'places').toLowerCase();
    const dayNumber = asNumber(args.dayNumber) ?? undefined;
    const rawFilter = asString(args.filter)?.toLowerCase();
    const filter =
      rawFilter === 'todo' || rawFilter === 'done' || rawFilter === 'all'
        ? rawFilter
        : undefined;
    const itemSearch = asString(args.itemSearch) ?? undefined;
    const docType = (asString(args.docType)?.toLowerCase() as VaultDocCategory | undefined) ?? undefined;

    const execution =
      sec === 'packing'
        ? executePackingQuery(dataset, tripIds, userMessage, prevContext, { filter, itemSearch })
        : sec === 'vault'
          ? executeVaultInfoQuery(dataset, tripIds, userMessage, prevContext, { docType })
          : executePlanPlacesQuery(dataset, tripIds, userMessage, prevContext, { dayNumber, filter });

    return {
      toolResponse: {
        status: 'ok',
        headline: execution.answer.headline,
        details: execution.answer.factSummaryForAi || execution.deterministicReply,
      },
      execution,
    };
  }

  if (call.name === 'performTripAction') {
    const act = (asString(args.action) || '').toLowerCase() as ParsedChatWriteIntent['action'];
    const targetTrip =
      dataset.trips.find((t) => t.id === tripIds[0]) ??
      [...dataset.trips].sort((a, b) => b.startDate.localeCompare(a.startDate))[0];

    const extractUserNumbers = (txt: string): number[] => {
      const nums: number[] = [];
      const rx = /(\d[\d,]*(?:\.\d+)?)\s*(k)?\b/gi;
      let m: RegExpExecArray | null;
      while ((m = rx.exec(txt)) !== null) {
        const raw = parseFloat(m[1].replace(/,/g, ''));
        if (Number.isFinite(raw) && raw > 0) {
          nums.push(m[2] ? raw * 1000 : raw);
        }
      }
      return nums;
    };

    const sharesMeaningfulWord = (candidate: string, source: string): boolean => {
      const srcLow = source.toLowerCase();
      const words = candidate
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 3);
      if (words.length === 0) return false;
      return words.some((w) => srcLow.includes(w));
    };

    const makeNeedsDetailsResult = (promptText: string, chips: string[], tag: string): ExecutedAgentToolResult => {
      const execution: LedgerPlanExecutionResult = {
        answer: {
          kind: 'open_qa',
          displayMode: 'text_only',
          headline: promptText,
          subline: targetTrip?.title || '',
          metrics: [],
          categoryBreakdown: [],
          matchedExpenses: [],
          matchedTrips: targetTrip ? [targetTrip] : [],
          matchedStays: [],
          matchedFlights: [],
          matchedMemories: [],
          factSummaryForAi: promptText,
          prefersAiSummary: false,
        },
        deterministicReply: promptText,
        nextContext: {
          ...prevContext,
          activeTripIds: targetTrip ? [targetTrip.id] : prevContext.activeTripIds,
          lastToolSummary: promptText,
        },
        followUpChips: chips,
        appliedFilterTags: targetTrip ? [tag, targetTrip.title] : [tag],
      };
      return {
        toolResponse: { status: 'needs_details', details: promptText },
        execution,
      };
    };

    if (targetTrip) {
      let writeIntent: ParsedChatWriteIntent | undefined;
      const hasUserMsg = userMessage.trim().length > 0;
      const defaultCurr = (targetTrip.homeCurrency || dataset.homeCurrency || 'INR').toUpperCase();
      const currSym = defaultCurr === 'INR' ? '₹' : `${defaultCurr} `;

      if (act === 'add_expense') {
        const amt = asNumber(args.amount);
        const userNums = hasUserMsg ? extractUserNumbers(userMessage) : [];
        const amountIsGrounded =
          amt !== null &&
          (!hasUserMsg ||
            userNums.some((u) => Math.abs(u - amt) <= Math.max(0.5, amt * 0.01)));

        if (!amountIsGrounded || !amt) {
          return makeNeedsDetailsResult(
            `Sure! Tell me the amount and what it was for in ${targetTrip.title} — for example: "Add ${currSym}1,500 for petrol" or "Add ${currSym}450 coffee at Rasta Cafe on UPI".`,
            [`Add ${currSym}1500 for petrol`, `Add ${currSym}450 coffee on UPI`],
            '⚡ Add Expense'
          );
        }

        const rawArgMerchant = asString(args.merchant);
        const merchantIsGrounded =
          Boolean(rawArgMerchant) &&
          (!hasUserMsg || sharesMeaningfulWord(rawArgMerchant!, userMessage));

        let finalMerchant = merchantIsGrounded ? rawArgMerchant! : '';
        let parsedFallbackCat: ExpenseCategory | undefined;
        let parsedFallbackPay: string | undefined;
        if (hasUserMsg) {
          const extracted = extractGroundedExpenseFields(userMessage, defaultCurr);
          if (extracted) {
            parsedFallbackCat = extracted.category;
            parsedFallbackPay = extracted.paymentMethod;
            if (!finalMerchant) {
              finalMerchant = extracted.merchant;
            }
          }
        }

        writeIntent = {
          action: 'add_expense',
          tripId: targetTrip.id,
          tripTitle: targetTrip.title,
          amount: amt,
          currency: (asString(args.currency) || defaultCurr).toUpperCase(),
          merchant: finalMerchant || 'Trip Expense',
          expenseCategory: cat || parsedFallbackCat || 'other',
          paymentMethod: paymentMethod || parsedFallbackPay || undefined,
          date: getTodayYmd(),
        };
      } else if (act === 'add_place') {
        const placeTitle = asString(args.placeTitle);
        const placeGrounded =
          Boolean(placeTitle) &&
          (!hasUserMsg || sharesMeaningfulWord(placeTitle!, userMessage));
        if (!placeGrounded || !placeTitle) {
          return makeNeedsDetailsResult(
            `Sure! Tell me the place name and optional day for ${targetTrip.title} — for example: "Add Abbey Falls to Day 2 morning".`,
            [`What places are planned in ${targetTrip.title}?`],
            '📍 Add Place'
          );
        }
        writeIntent = {
          action: 'add_place',
          tripId: targetTrip.id,
          tripTitle: targetTrip.title,
          placeTitle,
          dayNumber: asNumber(args.dayNumber) ?? undefined,
          timeHint: asString(args.timeHint) ?? undefined,
          placeCategory: inferPlaceCategory(`${placeTitle} ${userMessage}`) as PlanPlaceCategory,
        };
      } else if (act === 'add_packing' || act === 'check_packing' || act === 'uncheck_packing') {
        const rawItems = splitItemList(asString(args.itemsCsv) || '');
        const items = hasUserMsg
          ? rawItems.filter((it) => sharesMeaningfulWord(it, userMessage))
          : rawItems;
        if (items.length === 0) {
          return makeNeedsDetailsResult(
            `Sure! Tell me which items to update on ${targetTrip.title}'s packing list — for example: "Add raincoat and power bank to my packing list".`,
            [`What's left to pack for ${targetTrip.title}?`],
            '🎒 Packing'
          );
        }
        writeIntent = {
          action: act,
          tripId: targetTrip.id,
          tripTitle: targetTrip.title,
          packingItems: items,
          packingCategory: inferPackingCategory(items[0]) as PackingCategory,
        };
      }

      if (writeIntent) {
        const summary =
          writeIntent.action === 'add_expense'
            ? `Prepared expense draft (${writeIntent.currency} ${writeIntent.amount} for ${writeIntent.merchant}) for ${targetTrip.title} — tap Save to confirm.`
            : writeIntent.action === 'add_place'
              ? `Pinned "${writeIntent.placeTitle}" to ${targetTrip.title}.`
              : `Updated packing list for ${targetTrip.title}: ${writeIntent.packingItems?.join(', ')}.`;
        const execution: LedgerPlanExecutionResult = {
          answer: {
            kind: 'open_qa',
            displayMode: 'text_only',
            headline: summary,
            subline: targetTrip.title,
            metrics: [],
            categoryBreakdown: [],
            matchedExpenses: [],
            matchedTrips: [targetTrip],
            matchedStays: [],
            matchedFlights: [],
            matchedMemories: [],
            factSummaryForAi: summary,
            prefersAiSummary: false,
          },
          deterministicReply: summary,
          nextContext: {
            ...prevContext,
            activeTripIds: [targetTrip.id],
            lastToolSummary: summary,
          },
          followUpChips: [],
          appliedFilterTags: [`✨ ${targetTrip.title}`],
        };
        return {
          toolResponse: { status: 'ok', details: summary },
          execution,
          writeIntent,
        };
      }
    }
  }

  let plan: LedgerQueryPlan;
  let effectiveRawQuery = userMessage;

  switch (call.name) {
    case 'compareTrips': {
      const firstId =
        findSingleTripIdByName(asString(args.firstTripName), dataset) ||
        (scopedTripId && dataset.trips.some((t) => t.id === scopedTripId) ? scopedTripId : null) ||
        prevContext.activeTripIds[0] ||
        null;
      const secondId = findSingleTripIdByName(asString(args.secondTripName), dataset);
      const pairIds = Array.from(
        new Set([firstId, secondId].filter((id): id is string => Boolean(id)))
      );
      // Fallback: if one trip wasn't matched cleanly, try deterministic parser on raw message
      if (pairIds.length < 2) {
        const det = parseDeterministicQueryPlan(userMessage, dataset, prevContext, scopedTripId);
        plan = {
          ...det,
          intent: det.tripIds.length >= 2 ? 'trip_compare' : 'spend_total',
          includeCategories: cat ? [cat] : det.includeCategories,
        };
      } else {
        plan = makeBasePlan('trip_compare', pairIds, {
          includeCategories: cat ? [cat] : [],
        });
      }
      break;
    }

    case 'getSpendTotal': {
      plan = makeBasePlan('spend_total', tripIds, {
        year,
        includeCategories: cat ? [cat] : [],
        excludeCategories: exclCat && exclCat !== cat ? [exclCat] : [],
        paymentMethod,
      });
      break;
    }

    case 'getTopOrLowestSpend': {
      const dir =
        asString(args.direction)?.toLowerCase() === 'lowest' ? 'lowest' : 'highest';
      const byCategory = Boolean(args.byCategory);
      plan = makeBasePlan('superlative', tripIds, {
        direction: dir,
        includeCategories: cat ? [cat] : [],
        paymentMethod,
      });
      if (byCategory && !/\bcategory\b/i.test(effectiveRawQuery)) {
        effectiveRawQuery = `${effectiveRawQuery} category`.trim();
      }
      break;
    }

    case 'getDailySpendAndBudget': {
      const modeRaw = asString(args.mode)?.toLowerCase();
      const intent: LedgerQueryPlan['intent'] =
        modeRaw === 'budget_check'
          ? 'budget_check'
          : modeRaw === 'day_breakdown'
          ? 'day_breakdown'
          : 'daily_average';
      plan = makeBasePlan(intent, tripIds, {
        excludeCategories: exclCat ? [exclCat] : [],
      });
      break;
    }

    case 'getPaymentMethodBreakdown': {
      plan = makeBasePlan('payment_breakdown', tripIds);
      break;
    }

    case 'searchReceiptsAndBills': {
      const queryStr = asString(args.query);
      const minAmount = asNumber(args.minAmount);
      const maxAmount = asNumber(args.maxAmount);
      if (minAmount !== null || maxAmount !== null) {
        plan = makeBasePlan('threshold_filter', tripIds, {
          minAmountHome: minAmount,
          maxAmountHome: maxAmount,
          searchText: queryStr,
        });
      } else {
        plan = makeBasePlan('receipt_search', tripIds, {
          searchText: queryStr || userMessage,
        });
      }
      break;
    }

    case 'getTripBookingsAndStays': {
      const sec = asString(args.section)?.toLowerCase();
      if (sec === 'transport_telemetry') {
        const execution = executeTransportTelemetryQuery(dataset, tripIds, userMessage, prevContext);
        return {
          toolResponse: {
            status: 'ok',
            headline: execution.answer.headline,
            details: execution.answer.factSummaryForAi || execution.deterministicReply,
          },
          execution,
        };
      }
      if (sec === 'story_caption') {
        const execution = executeTripCaptionQuery(dataset, tripIds, userMessage, prevContext);
        return {
          toolResponse: {
            status: 'ok',
            headline: execution.answer.headline,
            details: execution.answer.factSummaryForAi || execution.deterministicReply,
          },
          execution,
        };
      }
      const intent: LedgerQueryPlan['intent'] =
        sec === 'flights'
          ? 'flights_distance'
          : sec === 'summary'
          ? 'summary'
          : 'stays';
      plan = makeBasePlan(intent, tripIds, { year });
      break;
    }

    case 'getTravelGeographyAndTrips': {
      const sec = asString(args.section)?.toLowerCase();
      const intent: LedgerQueryPlan['intent'] =
        sec === 'trips_overview' ? 'trips_overview' : 'geography';
      plan = makeBasePlan(intent, allTripsFlag ? [] : tripIds, { year });
      break;
    }

    case 'getTripStoryDossier': {
      plan = makeBasePlan('open_qa', tripIds);
      break;
    }

    default: {
      plan = parseDeterministicQueryPlan(
        userMessage,
        dataset,
        prevContext,
        scopedTripId
      );
      break;
    }
  }

  const execution = executeLedgerQueryPlan(plan, dataset, effectiveRawQuery);
  const ans = execution.answer;

  const toolResponse: Record<string, unknown> = {
    status: ans.kind === 'empty' ? 'not_found' : 'ok',
    headline: ans.headline,
    details: ans.factSummaryForAi || execution.deterministicReply,
  };
  if (ans.subline) {
    toolResponse.scope = ans.subline;
  }

  return { toolResponse, execution };
}

/**
 * Compacts native multi-turn `List<Content>` history to stay safely within
 * Gemini Nano's on-device context budget while always starting on a `user` text turn.
 */
export function compactNativeChatContents(
  contents: NativeChatContent[],
  maxEntries = 14
): NativeChatContent[] {
  if (contents.length <= maxEntries) return contents;
  const sliced = contents.slice(contents.length - maxEntries);
  const firstCleanUserIdx = sliced.findIndex(
    (c) => c.role === 'user' && c.parts.some((p) => p.type === 'text')
  );
  return firstCleanUserIdx >= 0 ? sliced.slice(firstCleanUserIdx) : sliced;
}

export interface NativeAgentTurnOutcome {
  reply: string;
  answer: LedgerAnswer;
  nextContext: LedgerConversationContext;
  followUpChips: string[];
  appliedFilterTags: string[];
  deterministicReply: string;
  nextNativeContents: NativeChatContent[];
  toolsUsed: string[];
  groundedFallbackUsed: boolean;
  writeIntent?: ParsedChatWriteIntent;
}

/**
 * Executes a full native multi-turn Gemini Nano 4 Function Calling loop (up to 3 tool hops),
 * paired with our deterministic SQLite executors and multi-tool numeric grounding guard.
 * Returns `null` if the native turn fails so caller falls back cleanly to Tier 2.
 */
export async function runNativeToolCallingAgentTurn(params: {
  userMessage: string;
  history: NativeChatContent[];
  sessionId: string;
  dataset: LedgerQueryDataset;
  prevContext: LedgerConversationContext;
  scopedTripId?: string;
  callNativeTurn: (
    contents: NativeChatContent[],
    systemInstruction: string,
    tools: NativeToolDeclaration[],
    sessionId: string
  ) => Promise<{ text: string | null; functionCalls: NativeFunctionCallResult[]; error?: string } | null>;
  verifyGrounded: (reply: string, answer: LedgerAnswer) => boolean;
  verifyGroundedTurn?: (reply: string, answers: LedgerAnswer[]) => boolean;
}): Promise<NativeAgentTurnOutcome | null> {
  const {
    userMessage,
    history,
    sessionId,
    dataset,
    prevContext,
    scopedTripId,
    callNativeTurn,
    verifyGrounded,
    verifyGroundedTurn,
  } = params;

  const systemInstruction = buildLedgerAgentSystemInstruction(dataset, scopedTripId);
  const workingContents: NativeChatContent[] = [
    ...compactNativeChatContents(history, 12),
    { role: 'user', parts: [{ type: 'text', text: userMessage.trim().slice(0, 320) }] },
  ];

  let latestExec: LedgerPlanExecutionResult | null = null;
  let capturedWriteIntent: ParsedChatWriteIntent | undefined;
  const executedAnswers: LedgerAnswer[] = [];
  let activeCtx: LedgerConversationContext = prevContext;
  const toolsUsed: string[] = [];
  const MAX_TOOL_HOPS = 3;

  for (let hop = 0; hop <= MAX_TOOL_HOPS; hop++) {
    const res = await callNativeTurn(
      workingContents,
      systemInstruction,
      LEDGER_AGENT_TOOL_DECLARATIONS,
      sessionId
    );
    if (!res || res.error) {
      return null;
    }

    // Model requested one or more tool calls -> execute locally & feed FunctionResponsePart back!
    if (res.functionCalls.length > 0 && hop < MAX_TOOL_HOPS) {
      const modelParts: NativeChatPart[] = [];
      if (res.text) {
        modelParts.push({ type: 'text', text: res.text });
      }
      for (const fc of res.functionCalls) {
        modelParts.push({
          type: 'functionCall',
          id: fc.id,
          name: fc.name,
          args: fc.args,
        });
      }
      workingContents.push({ role: 'model', parts: modelParts });

      const responseParts: NativeChatPart[] = [];
      for (const fc of res.functionCalls) {
        toolsUsed.push(fc.name);
        const { toolResponse, execution, writeIntent } = executeLedgerAgentToolCall(
          fc,
          dataset,
          activeCtx,
          scopedTripId,
          userMessage
        );
        latestExec = execution;
        executedAnswers.push(execution.answer);
        activeCtx = execution.nextContext;
        if (writeIntent) {
          capturedWriteIntent = writeIntent;
        }
        responseParts.push({
          type: 'functionResponse',
          id: fc.id,
          name: fc.name,
          response: toolResponse,
        });
      }
      workingContents.push({ role: 'user', parts: responseParts });
      continue;
    }

    // Final natural-language synthesis!
    const rawReply = res.text?.trim() || '';

    if (!latestExec) {
      const detPlan = parseDeterministicQueryPlan(
        userMessage,
        dataset,
        prevContext,
        scopedTripId
      );
      if (detPlan.intent !== 'open_qa') {
        return null;
      }
      const openExec = executeLedgerQueryPlan(detPlan, dataset, userMessage);
      if (!rawReply) return null;
      workingContents.push({ role: 'model', parts: [{ type: 'text', text: rawReply }] });
      return {
        reply: rawReply,
        answer: openExec.answer,
        nextContext: openExec.nextContext,
        followUpChips: openExec.followUpChips,
        appliedFilterTags: openExec.appliedFilterTags,
        deterministicReply: openExec.deterministicReply,
        nextNativeContents: compactNativeChatContents(workingContents),
        toolsUsed,
        groundedFallbackUsed: false,
      };
    }

    // Verify Nano 4's final reply against ALL tool answers collected across this turn!
    const isGrounded =
      rawReply.length > 0 &&
      (verifyGroundedTurn
        ? verifyGroundedTurn(rawReply, executedAnswers)
        : verifyGrounded(rawReply, latestExec.answer));
    const finalReply = isGrounded ? rawReply : latestExec.deterministicReply;
    workingContents.push({ role: 'model', parts: [{ type: 'text', text: finalReply }] });

    return {
      reply: finalReply,
      answer: latestExec.answer,
      nextContext: latestExec.nextContext,
      followUpChips: latestExec.followUpChips,
      appliedFilterTags: latestExec.appliedFilterTags,
      deterministicReply: latestExec.deterministicReply,
      nextNativeContents: compactNativeChatContents(workingContents),
      toolsUsed,
      groundedFallbackUsed: !isGrounded,
      writeIntent: capturedWriteIntent,
    };
  }

  if (latestExec) {
    workingContents.push({
      role: 'model',
      parts: [{ type: 'text', text: latestExec.deterministicReply }],
    });
    return {
      reply: latestExec.deterministicReply,
      answer: latestExec.answer,
      nextContext: latestExec.nextContext,
      followUpChips: latestExec.followUpChips,
      appliedFilterTags: latestExec.appliedFilterTags,
      deterministicReply: latestExec.deterministicReply,
      nextNativeContents: compactNativeChatContents(workingContents),
      toolsUsed,
      groundedFallbackUsed: true,
      writeIntent: capturedWriteIntent,
    };
  }

  return null;
}

export function getTripShortLabel(trip: Trip): string {
  return trip.title || trip.destinationCity || 'Trip';
}
