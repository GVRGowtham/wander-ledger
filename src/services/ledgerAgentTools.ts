import type {
  NativeChatContent,
  NativeChatPart,
  NativeFunctionCallResult,
  NativeToolDeclaration,
} from '../../modules/local-genai';
import { ExpenseCategory, Trip } from '../types/models';
import {
  EMPTY_CONVERSATION_CONTEXT,
  LedgerConversationContext,
  LedgerQueryPlan,
} from './ledgerChatTypes';
import {
  executeLedgerQueryPlan,
  LedgerAnswer,
  LedgerPlanExecutionResult,
  LedgerQueryDataset,
  parseDeterministicQueryPlan,
} from './ledgerQueryEngine';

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
 * 8 crisp, camelCase ML Kit GenAI FunctionDeclaration schemas for Gemini Nano 4+.
 * Naming and descriptions intentionally align with Google's ML Kit tool-calling guidelines.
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
      'Fetch hotel stays (names, nights, costs), flights (airlines, distance, miles), or a full trip summary/recap.',
    parameters: {
      type: 'object',
      properties: {
        tripName: {
          type: 'string',
          description: 'Optional trip title or city name.',
        },
        section: {
          type: 'string',
          description: 'Choose "stays", "flights", or "summary".',
          enum: ['stays', 'flights', 'summary'],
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
    name: 'getTripStoryDossier',
    description:
      'Retrieve full chronological trip details (itinerary, stops, flights, stays, memories, and notes) for open-ended storytelling, captions, or general questions.',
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
    `2. Use getTopOrLowestSpend for biggest/most expensive/cheapest questions, NOT getSpendTotal.\n` +
    `3. Answer in 1 to 3 concise, friendly sentences using ONLY exact values returned by the tool(s). Never confuse a trip's grand total with a single bill or stay.`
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
    const exact = dataset.trips.find(
      (t) =>
        t.id === tripName ||
        t.title.toLowerCase() === low ||
        t.destinationCity.toLowerCase() === low
    );
    if (exact) return [exact.id];
    const partial = dataset.trips.filter(
      (t) =>
        t.title.toLowerCase().includes(low) ||
        low.includes(t.title.toLowerCase()) ||
        (t.destinationCity && t.destinationCity.toLowerCase().includes(low)) ||
        (t.destinationCountry && t.destinationCountry.toLowerCase().includes(low))
    );
    if (partial.length > 0) return partial.map((t) => t.id);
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

  let plan: LedgerQueryPlan;
  let effectiveRawQuery = userMessage;

  switch (call.name) {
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
      // Safe fallback for any unrecognized tool name emitted by the model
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
}

/**
 * Executes a full native multi-turn Gemini Nano 4 Function Calling loop (up to 3 tool hops),
 * paired with our deterministic SQLite executors and post-generation numeric grounding guard.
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
  } = params;

  const systemInstruction = buildLedgerAgentSystemInstruction(dataset, scopedTripId);
  const workingContents: NativeChatContent[] = [
    ...compactNativeChatContents(history, 12),
    { role: 'user', parts: [{ type: 'text', text: userMessage.trim().slice(0, 320) }] },
  ];

  let latestExec: LedgerPlanExecutionResult | null = null;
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
        const { toolResponse, execution } = executeLedgerAgentToolCall(
          fc,
          dataset,
          activeCtx,
          scopedTripId,
          userMessage
        );
        latestExec = execution;
        activeCtx = execution.nextContext;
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

    // If model answered without calling ANY tool, verify whether a factual ledger query was asked.
    // Never allow an ungrounded numeric answer without a tool call — fall back to Tier 2 / deterministic!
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

    // We executed real SQLite tool(s)! Verify Nano 4's final reply against our numeric grounding guard.
    const isGrounded = rawReply.length > 0 && verifyGrounded(rawReply, latestExec.answer);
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
    };
  }

  // Max hops reached after executing tools — safely return the last exact tool result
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
    };
  }

  return null;
}

export function getTripShortLabel(trip: Trip): string {
  return trip.title || trip.destinationCity || 'Trip';
}
