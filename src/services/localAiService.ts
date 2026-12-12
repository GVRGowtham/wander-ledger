import type {
  NativeChatContent,
  NativeChatTurnRequest,
  NativeChatTurnResponse,
  NativeGenAiCapabilities,
} from '../../modules/local-genai';
import { resolveTripFallbackCountries } from '../db/airportsData';
import { ExpenseCategory } from '../types/models';
import {
  NativeAgentTurnOutcome,
  runNativeToolCallingAgentTurn,
} from './ledgerAgentTools';
import {
  EMPTY_CONVERSATION_CONTEXT,
  LedgerConversationContext,
  LedgerQueryPlan,
  RecentChatTurn,
  RichQueryIntent,
} from './ledgerChatTypes';
import type { LedgerAnswer, LedgerQueryDataset } from './ledgerQueryEngine';
import { deriveGlobalTravelGeography } from './travelGeography';

export type { NativeChatContent, NativeGenAiCapabilities, NativeAgentTurnOutcome };

export type LocalAiAvailability =
  | 'available'
  | 'downloadable'
  | 'downloading'
  | 'unavailable';

export interface LocalAiGenerateOptions {
  temperature?: number;
  maxOutputTokens?: number;
}

export interface LocalAiDownloadState {
  status: LocalAiAvailability;
  bytesDownloaded: number;
  totalBytes: number;
  error: string | null;
}

export const DEFAULT_UNAVAILABLE_CAPABILITIES: NativeGenAiCapabilities = {
  status: 'unavailable',
  modelName: null,
  supportsFunctionCalling: false,
  supportsSystemPrompt: false,
  supportsPrefixCaching: false,
  supportsStructuredOutput: false,
};

/**
 * Pluggable on-device AI provider contract.
 * - Tier 1 (Gemini Nano 4+): Native multi-turn `List<Content>` + typed `FunctionDeclaration` tool calling.
 * - Tier 2 (Gemini Nano v2/v3): Single-turn `generateText` via Android ML Kit GenAI (AICore, 0 MB bundled).
 * - Future: drop-in downloadable GGUF provider (`llama.rn`) with zero UI changes.
 */
export interface LocalAiProvider {
  id: 'gemini_nano' | 'local_gguf';
  displayName: string;
  getStatus(): Promise<LocalAiAvailability>;
  getCapabilities?(): Promise<NativeGenAiCapabilities>;
  prepare(): Promise<boolean>;
  startDownload?(): Promise<LocalAiDownloadState>;
  getDownloadState?(): Promise<LocalAiDownloadState>;
  generateText(prompt: string, opts?: LocalAiGenerateOptions): Promise<string | null>;
  generateChatTurn?(request: NativeChatTurnRequest): Promise<NativeChatTurnResponse | null>;
  deleteSessionCache?(sessionId: string): Promise<boolean>;
}

const geminiNanoProvider: LocalAiProvider = {
  id: 'gemini_nano',
  displayName: 'Gemini Nano (On-Device)',
  async getStatus(): Promise<LocalAiAvailability> {
    try {
      // Lazy require keeps Jest Node tests clean of native Expo module imports
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const mod = require('../../modules/local-genai') as {
        getGeminiNanoStatusNative: () => Promise<LocalAiAvailability>;
      };
      return await mod.getGeminiNanoStatusNative();
    } catch {
      return 'unavailable';
    }
  },
  async getCapabilities(): Promise<NativeGenAiCapabilities> {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const mod = require('../../modules/local-genai') as {
        getGeminiNanoCapabilitiesNative: () => Promise<NativeGenAiCapabilities>;
      };
      return await mod.getGeminiNanoCapabilitiesNative();
    } catch {
      return DEFAULT_UNAVAILABLE_CAPABILITIES;
    }
  },
  async prepare(): Promise<boolean> {
    const res = await this.startDownload!();
    return res.status === 'available';
  },
  async startDownload(): Promise<LocalAiDownloadState> {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const mod = require('../../modules/local-genai') as {
        startGeminiNanoDownloadNative: () => Promise<LocalAiDownloadState>;
      };
      return await mod.startGeminiNanoDownloadNative();
    } catch {
      return {
        status: 'unavailable',
        bytesDownloaded: 0,
        totalBytes: 0,
        error: 'On-device AI module is unavailable on this runtime.',
      };
    }
  },
  async getDownloadState(): Promise<LocalAiDownloadState> {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const mod = require('../../modules/local-genai') as {
        getGeminiNanoDownloadStateNative: () => Promise<LocalAiDownloadState>;
      };
      return await mod.getGeminiNanoDownloadStateNative();
    } catch {
      return { status: 'unavailable', bytesDownloaded: 0, totalBytes: 0, error: null };
    }
  },
  async generateText(
    prompt: string,
    opts?: LocalAiGenerateOptions
  ): Promise<string | null> {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const mod = require('../../modules/local-genai') as {
        generateGeminiNanoTextNative: (
          p: string,
          temp?: number,
          maxTokens?: number
        ) => Promise<string | null>;
      };
      return await mod.generateGeminiNanoTextNative(
        prompt,
        opts?.temperature ?? 0.2,
        opts?.maxOutputTokens ?? 256
      );
    } catch {
      return null;
    }
  },
  async generateChatTurn(
    request: NativeChatTurnRequest
  ): Promise<NativeChatTurnResponse | null> {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const mod = require('../../modules/local-genai') as {
        generateGeminiNanoChatTurnNative: (
          req: NativeChatTurnRequest
        ) => Promise<NativeChatTurnResponse | null>;
      };
      return await mod.generateGeminiNanoChatTurnNative(request);
    } catch {
      return null;
    }
  },
  async deleteSessionCache(sessionId: string): Promise<boolean> {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const mod = require('../../modules/local-genai') as {
        deleteGeminiNanoSessionCacheNative: (sid: string) => Promise<boolean>;
      };
      return await mod.deleteGeminiNanoSessionCacheNative(sessionId);
    } catch {
      return false;
    }
  },
};

let activeProvider: LocalAiProvider = geminiNanoProvider;
let cachedStatus: { value: LocalAiAvailability; at: number } | null = null;
let cachedCaps: { value: NativeGenAiCapabilities; at: number } | null = null;
const STATUS_CACHE_MS = 15_000;

export function getActiveLocalAiProvider(): LocalAiProvider {
  return activeProvider;
}

/** For Jest tests and future Phase-2 provider switching (e.g. llama.rn). */
export function setLocalAiProvider(provider: LocalAiProvider | null): void {
  activeProvider = provider ?? geminiNanoProvider;
  cachedStatus = null;
  cachedCaps = null;
}

export async function getOnDeviceAiStatus(
  forceRefresh = false
): Promise<LocalAiAvailability> {
  const now = Date.now();
  if (!forceRefresh && cachedStatus && now - cachedStatus.at < STATUS_CACHE_MS) {
    return cachedStatus.value;
  }
  const status = await activeProvider.getStatus();
  cachedStatus = { value: status, at: now };
  return status;
}

export async function getOnDeviceAiCapabilities(
  forceRefresh = false
): Promise<NativeGenAiCapabilities> {
  const now = Date.now();
  if (!forceRefresh && cachedCaps && now - cachedCaps.at < STATUS_CACHE_MS) {
    return cachedCaps.value;
  }
  let caps: NativeGenAiCapabilities;
  if (activeProvider.getCapabilities) {
    caps = await activeProvider.getCapabilities();
  } else {
    const status = await activeProvider.getStatus();
    caps = { ...DEFAULT_UNAVAILABLE_CAPABILITIES, status };
  }
  cachedCaps = { value: caps, at: now };
  cachedStatus = { value: caps.status, at: now };
  return caps;
}

export async function isOnDeviceAiReady(forceRefresh = false): Promise<boolean> {
  return (await getOnDeviceAiStatus(forceRefresh)) === 'available';
}

export async function prepareOnDeviceAiModel(): Promise<boolean> {
  cachedStatus = null;
  cachedCaps = null;
  const ok = await activeProvider.prepare();
  if (ok) {
    cachedStatus = { value: 'available', at: Date.now() };
  }
  return ok;
}

export async function startOnDeviceAiDownload(): Promise<LocalAiDownloadState> {
  cachedStatus = null;
  cachedCaps = null;
  if (activeProvider.startDownload) {
    const state = await activeProvider.startDownload();
    cachedStatus = { value: state.status, at: Date.now() };
    return state;
  }
  const ok = await activeProvider.prepare();
  const status: LocalAiAvailability = ok ? 'available' : await activeProvider.getStatus();
  cachedStatus = { value: status, at: Date.now() };
  return { status, bytesDownloaded: 0, totalBytes: 0, error: null };
}

export async function getOnDeviceAiDownloadState(): Promise<LocalAiDownloadState> {
  if (activeProvider.getDownloadState) {
    const state = await activeProvider.getDownloadState();
    cachedStatus = { value: state.status, at: Date.now() };
    return state;
  }
  const status = await activeProvider.getStatus();
  cachedStatus = { value: status, at: Date.now() };
  return { status, bytesDownloaded: 0, totalBytes: 0, error: null };
}

export async function deleteOnDeviceAiSessionCache(sessionId: string): Promise<boolean> {
  if (!sessionId.trim() || !activeProvider.deleteSessionCache) return false;
  try {
    return await activeProvider.deleteSessionCache(sessionId);
  } catch {
    return false;
  }
}

/**
 * Tier-1 Native Multi-Turn Tool Calling entry point (Gemini Nano 4+).
 * Automatically checks runtime `supportsFunctionCalling`, executes typed SQLite
 * tools locally inside a multi-turn `List<Content>` loop, and verifies numeric
 * grounding before returning. Returns `null` if unavailable so caller falls back
 * seamlessly to Tier 2.
 */
export async function runLedgerNativeAgentTurn(params: {
  userMessage: string;
  history: NativeChatContent[];
  sessionId: string;
  dataset: LedgerQueryDataset;
  prevContext: LedgerConversationContext;
  scopedTripId?: string;
}): Promise<NativeAgentTurnOutcome | null> {
  const caps = await getOnDeviceAiCapabilities();
  if (
    caps.status !== 'available' ||
    !caps.supportsFunctionCalling ||
    !activeProvider.generateChatTurn
  ) {
    return null;
  }

  return runNativeToolCallingAgentTurn({
    ...params,
    callNativeTurn: async (contents, systemInstruction, tools, sessionId) => {
      return activeProvider.generateChatTurn!({
        contents,
        systemInstruction: caps.supportsSystemPrompt ? systemInstruction : undefined,
        tools,
        sessionId: caps.supportsPrefixCaching ? sessionId : undefined,
        temperature: 0.1,
        maxOutputTokens: 220,
      });
    },
    verifyGrounded: isReplyGroundedInAnswer,
    verifyGroundedTurn: isReplyGroundedInTurnAnswers,
  });
}

/**
 * Extracts a JSON object from small on-device LLM text that may include
 * markdown code fences (```json ... ```) or brief wrapper prose.
 */
export function extractJsonObjectFromLlmOutput(
  text: string | null | undefined
): Record<string, unknown> | null {
  if (!text) return null;
  const cleaned = text
    .replace(/```(?:json)?/gi, '')
    .replace(/```/g, '')
    .trim();

  // Direct parse first
  try {
    const direct = JSON.parse(cleaned);
    if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
      return direct as Record<string, unknown>;
    }
  } catch {
    // Fall through to balanced brace scan
  }

  const start = cleaned.indexOf('{');
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        const candidate = cleaned.slice(start, i + 1);
        try {
          const parsed = JSON.parse(candidate);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return parsed as Record<string, unknown>;
          }
        } catch {
          return null;
        }
      }
    }
  }

  return null;
}

const VALID_RECEIPT_CATEGORIES: ExpenseCategory[] = [
  'dining',
  'fuel',
  'lodging',
  'transit',
  'flights',
  'activities',
  'shopping',
  'other',
];

/**
 * Runs on-device Gemini Nano (when available) to extract structured JSON from
 * noisy thermal receipt / hotel / flight / transport OCR text completely offline.
 */
export async function cleanDocumentWithOnDeviceAi(
  rawText: string,
  defaultCurrency = 'USD',
  preferredKind?: 'flight' | 'transport' | 'hotel' | 'receipt'
): Promise<Record<string, unknown> | null> {
  if (!rawText || rawText.trim().length < 6) return null;
  const ready = await isOnDeviceAiReady();
  if (!ready) return null;

  const clipped = rawText.trim().slice(0, 2800);
  const kindHint = preferredKind || 'receipt';

  const schemaDesc =
    kindHint === 'hotel'
      ? '{"kind":"hotel","hotelName":"string","confirmationCode":"string or empty","checkIn":"YYYY-MM-DD","checkOut":"YYYY-MM-DD","nights":1,"totalAmount":0,"currency":"3-letter ISO","address":"string or empty"}'
      : kindHint === 'flight'
      ? '{"kind":"flight","airlineCode":"2-letter","flightNumber":"string","pnr":"string","originIata":"3-letter","destIata":"3-letter","flightDate":"YYYY-MM-DD","passengerName":"string","seat":"string","ticketAmount":0,"ticketCurrency":"3-letter ISO"}'
      : kindHint === 'transport'
      ? '{"kind":"transport","mode":"train|bus|ferry|rental_car","operatorName":"string","origin":"string","destination":"string","startDate":"YYYY-MM-DD","referenceCode":"string","totalAmount":0,"currency":"3-letter ISO"}'
      : `{"kind":"receipt","merchant":"business name only, no ads or bank promos","amount":0,"currency":"3-letter ISO e.g. ${defaultCurrency}","date":"YYYY-MM-DD","category":"one of ${VALID_RECEIPT_CATEGORIES.join('|')}"}`;

  const prompt =
    `Extract structured travel receipt fields from the OCR text below.\n` +
    `Return ONLY valid minified JSON matching this schema (no explanation, no markdown):\n` +
    `${schemaDesc}\n` +
    `Rules: Use final grand total paid (not subtotal or item quantity). Default currency is ${defaultCurrency} if unclear. Ignore bank roll promos like SBI Payments.\n\n` +
    `OCR TEXT:\n${clipped}`;

  const output = await activeProvider.generateText(prompt, {
    temperature: 0.1,
    maxOutputTokens: 220,
  });

  return extractJsonObjectFromLlmOutput(output);
}

/**
 * Turns pre-computed exact SQLite ledger facts into a concise, warm 2-3 sentence
 * summary on-device. Strictly grounded in verified numbers so the LLM never invents totals.
 */
export async function summarizeLedgerFactsWithOnDeviceAi(
  question: string,
  factSummary: string
): Promise<string | null> {
  if (!factSummary.trim()) return null;
  const ready = await isOnDeviceAiReady();
  if (!ready) return null;

  const prompt =
    `You are Wanderer's Ledger, a friendly offline travel assistant.\n` +
    `Answer the traveler's question in 2 to 3 concise sentences using ONLY the exact facts below.\n` +
    `Never invent or alter any number, date, currency, or place name.\n\n` +
    `QUESTION: ${question.trim().slice(0, 240)}\n\n` +
    `VERIFIED FACTS:\n${factSummary.trim().slice(0, 2400)}\n\n` +
    `ANSWER:`;

  const out = await activeProvider.generateText(prompt, {
    temperature: 0.25,
    maxOutputTokens: 180,
  });
  return out ? out.trim() : null;
}

const VALID_RICH_INTENTS: RichQueryIntent[] = [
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
  'receipt_search',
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
  'open_qa',
];

function sanitizeCategories(raw: unknown): ExpenseCategory[] {
  if (!Array.isArray(raw)) return [];
  const valid = new Set<string>(VALID_RECEIPT_CATEGORIES);
  const out: ExpenseCategory[] = [];
  for (const item of raw) {
    const clean = String(item || '').trim().toLowerCase();
    if (valid.has(clean) && !out.includes(clean as ExpenseCategory)) {
      out.push(clean as ExpenseCategory);
    }
  }
  return out;
}

/**
 * Stage 1 (NLU Tool Router): Uses on-device Gemini Nano with dual memory
 * (verbatim recent turns + structured working memory) to select the exact
 * ledger tool & parameters. Strictly validates all IDs/categories and falls
 * back safely to the deterministic parser on any invalid output.
 */
export async function planLedgerQueryWithOnDeviceAi(
  message: string,
  dataset: LedgerQueryDataset,
  prevContext: LedgerConversationContext = EMPTY_CONVERSATION_CONTEXT,
  recentTurns: RecentChatTurn[] = [],
  scopedTripId?: string
): Promise<LedgerQueryPlan | null> {
  const cleanMsg = message.trim();
  if (!cleanMsg) return null;
  const ready = await isOnDeviceAiReady();
  if (!ready) return null;

  const geo = deriveGlobalTravelGeography(
    dataset.trips,
    dataset.flights,
    dataset.transports,
    dataset.stops
  );

  const sortedTrips = [...dataset.trips]
    .sort((a, b) => b.startDate.localeCompare(a.startDate))
    .slice(0, 15);
  const tripCatalog = sortedTrips
    .map((t) => {
      const tGeo = geo.byTripId[t.id];
      const countries =
        tGeo?.visitedCountries.length
          ? tGeo.visitedCountries.map((c) => c.country).join('/')
          : resolveTripFallbackCountries(t).map((c) => c.name).join('/') || 'Unspecified';
      return `${t.id}="${t.title}" (${countries}, ${t.startDate.slice(0, 4)})`;
    })
    .join('; ');

  const activeTripSummary =
    prevContext.activeTripIds.length > 0
      ? prevContext.activeTripIds.join(',')
      : scopedTripId || 'none';
  const contextLine =
    `activeTripIds=[${activeTripSummary}], activeCountries=[${prevContext.activeCountries.slice(0, 6).join(',')}], ` +
    `year=${prevContext.activeYear || 'none'}, month=${prevContext.activeMonth || 'none'}, ` +
    `includeCats=[${prevContext.includeCategories.join(',')}], excludeCats=[${prevContext.excludeCategories.join(',')}], ` +
    `lastIntent=${prevContext.lastIntent || 'none'}${prevContext.lastToolSummary ? `, lastAnswer="${prevContext.lastToolSummary.slice(0, 60)}"` : ''}`;

  const historyBlock =
    recentTurns.length > 0
      ? recentTurns
          .slice(-5)
          .map((t) => `${t.role === 'user' ? 'User' : 'Assistant'}: ${t.text.slice(0, 140)}`)
          .join('\n')
      : 'none';

  const prompt =
    `Choose the exact tool & filters for the traveler's message. Return ONLY minified JSON.\n` +
    `Tools (intent): ${VALID_RICH_INTENTS.join('|')}.\n` +
    `Tool guide: "geography"=countries/cities/stamps/transit hubs; "trips_overview"=list/count/longest trips; "superlative"=biggest/largest/highest/most expensive/cheapest spend or category; "payment_breakdown"=how did I pay / UPI vs cash / card split; "spend_total"/"budget_check"/"daily_average"/"day_breakdown"/"threshold_filter"/"trip_compare"/"category_compare"=spending math; "stays"/"flights_distance"/"memories"/"receipt_search"=specific items; "open_qa"=itinerary/vibe/captions/co-travelers/PNRs/general trip story.\n` +
    `Valid categories: ${VALID_RECEIPT_CATEGORIES.join('|')}.\n` +
    `Schema: {"intent":"<tool>","tripIds":[],"year":null,"month":null,"includeCategories":[],"excludeCategories":[],"minAmountHome":null,"maxAmountHome":null,"direction":"highest","perDay":false,"searchText":null,"isFollowUp":false}\n` +
    `TRIPS: ${tripCatalog || 'none'}\n` +
    `WORKING_MEMORY: ${contextLine}\n` +
    `RECENT_CHAT:\n${historyBlock}\n` +
    `MESSAGE: ${cleanMsg.slice(0, 260)}\n` +
    `Rules: Match tripIds strictly from TRIPS (carry WORKING_MEMORY activeTripIds on follow-ups unless a global reset or new trip is named). Use "superlative" for biggest/highest/most expensive/cheapest questions, NOT "spend_total". Never invent IDs.\n` +
    `JSON:`;

  const output = await activeProvider.generateText(prompt, {
    temperature: 0.0,
    maxOutputTokens: 180,
  });

  const parsed = extractJsonObjectFromLlmOutput(output);
  if (!parsed) return null;

  const rawIntent = String(parsed.intent || '').trim().toLowerCase();
  if (!VALID_RICH_INTENTS.includes(rawIntent as RichQueryIntent)) {
    return null;
  }
  const intent = rawIntent as RichQueryIntent;

  // Resolve tripIds strictly against actual trips (supports ID, title, city, or visited country)
  const validTripIds = new Set(dataset.trips.map((t) => t.id));
  const resolvedTripIds: string[] = [];
  if (scopedTripId && validTripIds.has(scopedTripId)) {
    resolvedTripIds.push(scopedTripId);
  } else if (Array.isArray(parsed.tripIds)) {
    for (const rawId of parsed.tripIds) {
      const s = String(rawId || '').trim();
      if (!s) continue;
      if (validTripIds.has(s)) {
        if (!resolvedTripIds.includes(s)) resolvedTripIds.push(s);
      } else {
        const low = s.toLowerCase();
        const byName = dataset.trips.find((t) => {
          const tGeo = geo.byTripId[t.id];
          return (
            t.title.toLowerCase() === low ||
            t.destinationCity.toLowerCase() === low ||
            t.title.toLowerCase().includes(low) ||
            tGeo?.visitedCountries.some((c) => c.country.toLowerCase() === low)
          );
        });
        if (byName && !resolvedTripIds.includes(byName.id)) {
          resolvedTripIds.push(byName.id);
        }
      }
    }
  }

  const isFollowUp = Boolean(parsed.isFollowUp);
  if (
    resolvedTripIds.length === 0 &&
    isFollowUp &&
    prevContext.activeTripIds.length > 0 &&
    !scopedTripId
  ) {
    for (const id of prevContext.activeTripIds) {
      if (validTripIds.has(id)) resolvedTripIds.push(id);
    }
  }

  const rawYear = parsed.year != null ? String(parsed.year).trim() : '';
  const year = /^20\d{2}$/.test(rawYear)
    ? rawYear
    : isFollowUp && resolvedTripIds.length === 0
    ? prevContext.activeYear
    : null;

  const rawMonth = Number(parsed.month);
  const month =
    Number.isInteger(rawMonth) && rawMonth >= 1 && rawMonth <= 12
      ? rawMonth
      : isFollowUp && resolvedTripIds.length === 0
      ? prevContext.activeMonth
      : null;

  const includeCategories = sanitizeCategories(parsed.includeCategories);
  const excludeCategories = sanitizeCategories(parsed.excludeCategories).filter(
    (c) => !includeCategories.includes(c)
  );

  const rawMin = Number(parsed.minAmountHome);
  const minAmountHome = Number.isFinite(rawMin) && rawMin > 0 ? rawMin : null;
  const rawMax = Number(parsed.maxAmountHome);
  const maxAmountHome = Number.isFinite(rawMax) && rawMax > 0 ? rawMax : null;

  const direction =
    String(parsed.direction || '').toLowerCase() === 'lowest' ? 'lowest' : 'highest';
  const perDay = Boolean(parsed.perDay) || intent === 'daily_average';
  const searchText =
    typeof parsed.searchText === 'string' && parsed.searchText.trim().length > 0
      ? parsed.searchText.trim().slice(0, 80)
      : null;

  return {
    intent,
    tripIds: resolvedTripIds,
    year,
    month,
    includeCategories,
    excludeCategories,
    minAmountHome,
    maxAmountHome,
    direction,
    perDay,
    searchText,
    isFollowUp,
  };
}

const NUMERIC_GROUNDED_KINDS = new Set<LedgerAnswer['kind']>([
  'superlative',
  'spend_total',
  'budget_check',
  'daily_average',
  'day_breakdown',
  'category_compare',
  'threshold_filter',
  'compare',
  'fx_convert',
  'transport_telemetry',
]);

function extractNumbersFromText(text: string): number[] {
  // Strip ISO dates (YYYY-MM-DD) so date components aren't mistaken for spend figures
  const withoutDates = text.replace(/\b20\d{2}-\d{2}-\d{2}\b/g, ' ');
  const matches = withoutDates.match(/\d[\d,]*(?:\.\d+)?/g) ?? [];
  const nums: number[] = [];
  for (const m of matches) {
    const val = parseFloat(m.replace(/,/g, ''));
    if (Number.isFinite(val)) nums.push(val);
  }
  return nums;
}

function extractCurrencyNumbersFromText(text: string): number[] {
  const rx =
    /(?:₹|\$|€|£|¥|CHF|INR|USD|EUR|GBP|JPY|AED|SGD|THB|MYR|AUD|CAD|Rs\.?)\s*(\d[\d,]*(?:\.\d+)?)/gi;
  const nums: number[] = [];
  let m: RegExpExecArray | null;
  while ((m = rx.exec(text)) !== null) {
    const val = parseFloat(m[1].replace(/,/g, ''));
    if (Number.isFinite(val)) nums.push(val);
  }
  return nums;
}

function approxMatchesAny(target: number, pool: number[]): boolean {
  const tol = Math.max(1, Math.abs(target) * 0.006);
  return pool.some((v) => Math.abs(v - target) <= tol);
}

/**
 * Multi-tool grounding guard: validates an LLM reply against ALL tool answers
 * returned during a multi-hop turn (plus pairwise sums/differences so cross-trip
 * comparisons like "Masinagudi cost ₹X more than Coorg" pass cleanly!).
 */
export function isReplyGroundedInTurnAnswers(
  reply: string,
  answers: LedgerAnswer[]
): boolean {
  const clean = reply.trim();
  if (!clean) return false;
  if (!answers.length) return true;

  const latest = answers[answers.length - 1];
  const anyNumeric = answers.some((a) => NUMERIC_GROUNDED_KINDS.has(a.kind));
  if (!anyNumeric) return true;

  const baseNums: number[] = [];
  for (const ans of answers) {
    baseNums.push(
      ...extractNumbersFromText(
        `${ans.headline} ${ans.subline} ${ans.factSummaryForAi || ''}`
      )
    );
    if (ans.comparison && ans.comparison.length >= 2) {
      for (const c of ans.comparison) {
        baseNums.push(c.totalSpentHome, c.totalSpentHome / Math.max(1, c.days));
      }
      baseNums.push(
        Math.abs(ans.comparison[0].totalSpentHome - ans.comparison[1].totalSpentHome)
      );
    }
  }
  if (baseNums.length === 0) return true;

  // Include pairwise differences & sums across tool results so natural comparisons pass
  const factPool = [...baseNums];
  const distinctBig = Array.from(new Set(baseNums.filter((n) => n >= 1))).slice(0, 14);
  for (let i = 0; i < distinctBig.length; i++) {
    for (let j = i + 1; j < distinctBig.length; j++) {
      factPool.push(Math.abs(distinctBig[i] - distinctBig[j]));
      factPool.push(distinctBig[i] + distinctBig[j]);
    }
  }

  const replyNums = extractNumbersFromText(clean);
  // Single-tool primary figure check (relaxed for multi-tool synthesis where both figures appear)
  if (answers.length === 1 && latest.kind !== 'compare') {
    const headlineCurrencyNums = extractCurrencyNumbersFromText(latest.headline);
    if (headlineCurrencyNums.length > 0) {
      const primary = headlineCurrencyNums[0];
      if (primary > 0 && !approxMatchesAny(primary, replyNums)) {
        return false;
      }
    }
  }

  // Every explicit currency figure mentioned in the reply must be grounded in verified facts
  const replyCurrencyNums = extractCurrencyNumbersFromText(clean);
  for (const amt of replyCurrencyNums) {
    if (!approxMatchesAny(amt, factPool)) {
      return false;
    }
  }

  return true;
}

/**
 * Post-generation grounding guard for single-answer narration.
 */
export function isReplyGroundedInAnswer(
  reply: string,
  answer: LedgerAnswer
): boolean {
  return isReplyGroundedInTurnAnswers(reply, [answer]);
}

/**
 * Stage 3 (Precision Grounded Narration): Generates a sharp, natural, chat-first
 * offline reply using Gemini Nano. Feeds ONLY the exact scoped tool output (never
 * unrelated spend dumps or stale prior-turn totals for structured numeric answers)
 * and verifies numeric grounding before returning.
 */
export async function generateConversationalReplyWithOnDeviceAi(
  userMessage: string,
  answer: LedgerAnswer,
  recentTurns: RecentChatTurn[] = []
): Promise<string | null> {
  const facts = answer.factSummaryForAi?.trim();
  const dossier = answer.tripDossier?.trim();
  if (!facts && !dossier) return null;

  const ready = await isOnDeviceAiReady();
  if (!ready) return null;

  const isOpen = answer.kind === 'open_qa';
  const isSummary = answer.kind === 'summary';

  // Only include verbatim prior turns for open-ended / recap dialogue; for structured
  // numeric queries, Stage 1 already resolved context and omitting old turn numbers
  // prevents Gemini Nano from confusing a previous turn's total with the new answer.
  const historyBlock =
    (isOpen || isSummary) && recentTurns.length > 0
      ? `CONVERSATION HISTORY:\n${recentTurns
          .slice(-5)
          .map((t) => `${t.role === 'user' ? 'User' : 'Assistant'}: ${t.text.slice(0, 150)}`)
          .join('\n')}\n\n`
      : '';

  // Precision context slicing: NEVER dilute focused tool results with unrelated dossier spend data!
  const dataBlock = isOpen
    ? `TRIP DATA:\n${(dossier || facts || '').slice(0, 2400)}`
    : isSummary && dossier
    ? `VERIFIED RECAP:\n${(facts || '').slice(0, 1200)}\n\nTRIP HIGHLIGHTS:\n${dossier.slice(0, 1100)}`
    : `EXACT DATA:\n${(facts || '').slice(0, 1800)}`;

  const styleGuide = isOpen
    ? `Answer ONLY what the traveler asked in a natural, conversational tone (2–4 concise sentences, or brief bullets if asked for an itinerary/list) using ONLY the TRIP DATA below. Do NOT mention spending totals or bills unless asked. If a detail isn't logged, say so honestly.`
    : `Answer ONLY what the traveler asked directly and naturally in 1–3 crisp sentences using ONLY the EXACT DATA below. Do NOT volunteer unrelated stats (like spend totals, bills, or stays) unless they are part of what was asked. Never alter or invent any number, currency, date, country, or name.`;

  const prompt =
    `You are Wanderer's Ledger, a sharp, warm offline travel assistant.\n` +
    `${styleGuide}\n\n` +
    `${historyBlock}` +
    `TRAVELER: ${userMessage.trim().slice(0, 260)}\n\n` +
    `${dataBlock}\n\n` +
    `REPLY:`;

  const out = await activeProvider.generateText(prompt, {
    temperature: isOpen ? 0.35 : 0.15,
    maxOutputTokens: isOpen ? 240 : 160,
  });

  const trimmed = out ? out.trim() : null;
  if (!trimmed) return null;

  if (!isReplyGroundedInAnswer(trimmed, answer)) {
    return null;
  }
  return trimmed;
}

