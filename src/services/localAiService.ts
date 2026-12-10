import { ExpenseCategory } from '../types/models';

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

/**
 * Pluggable on-device AI provider contract.
 * - Phase 1 (v0.9.5+): `geminiNanoProvider` via Android ML Kit GenAI (AICore, 0 MB bundled).
 * - Phase 2 (future): drop-in downloadable GGUF provider (`llama.rn`) with zero UI changes.
 */
export interface LocalAiProvider {
  id: 'gemini_nano' | 'local_gguf';
  displayName: string;
  getStatus(): Promise<LocalAiAvailability>;
  prepare(): Promise<boolean>;
  startDownload?(): Promise<LocalAiDownloadState>;
  getDownloadState?(): Promise<LocalAiDownloadState>;
  generateText(prompt: string, opts?: LocalAiGenerateOptions): Promise<string | null>;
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
};

let activeProvider: LocalAiProvider = geminiNanoProvider;
let cachedStatus: { value: LocalAiAvailability; at: number } | null = null;
const STATUS_CACHE_MS = 15_000;

export function getActiveLocalAiProvider(): LocalAiProvider {
  return activeProvider;
}

/** For Jest tests and future Phase-2 provider switching (e.g. llama.rn). */
export function setLocalAiProvider(provider: LocalAiProvider | null): void {
  activeProvider = provider ?? geminiNanoProvider;
  cachedStatus = null;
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

export async function isOnDeviceAiReady(forceRefresh = false): Promise<boolean> {
  return (await getOnDeviceAiStatus(forceRefresh)) === 'available';
}

export async function prepareOnDeviceAiModel(): Promise<boolean> {
  cachedStatus = null;
  const ok = await activeProvider.prepare();
  if (ok) {
    cachedStatus = { value: 'available', at: Date.now() };
  }
  return ok;
}

export async function startOnDeviceAiDownload(): Promise<LocalAiDownloadState> {
  cachedStatus = null;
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
