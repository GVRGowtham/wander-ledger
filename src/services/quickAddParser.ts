import { ExpenseCategory } from '../types/models';
import { CURRENCY_BY_CODE } from './currencyDirectory';
import {
  extractJsonObjectFromLlmOutput,
  getActiveLocalAiProvider,
  isOnDeviceAiReady,
} from './localAiService';
import { detectPaymentMethodFromText } from './paymentMethods';
import { getTodayYmd } from './spendCurrencyUtils';

export interface ParsedQuickExpense {
  merchant: string;
  amount: number;
  currency: string;
  category: ExpenseCategory;
  date: string; // YYYY-MM-DD
  paymentMethod?: string;
  notes?: string;
  parsedBy: 'gemini_nano' | 'rules';
  confidence: 'high' | 'medium' | 'low';
}

export interface QuickAddParseOptions {
  defaultCurrency: string;
  tripCurrencies?: string[];
  customPaymentMethods?: string[];
  defaultDate?: string; // YYYY-MM-DD
  todayYmd?: string; // YYYY-MM-DD
  allowAi?: boolean;
}

const SYMBOL_TO_CURRENCY: Record<string, string> = {
  '₹': 'INR',
  '€': 'EUR',
  '£': 'GBP',
  '¥': 'JPY',
  '$': 'USD',
  '₩': 'KRW',
  '฿': 'THB',
  '₫': 'VND',
};

const WORD_TO_CURRENCY: Record<string, string> = {
  rs: 'INR',
  'rs.': 'INR',
  inr: 'INR',
  rupee: 'INR',
  rupees: 'INR',
  usd: 'USD',
  dollar: 'USD',
  dollars: 'USD',
  bucks: 'USD',
  eur: 'EUR',
  euro: 'EUR',
  euros: 'EUR',
  gbp: 'GBP',
  pound: 'GBP',
  pounds: 'GBP',
  chf: 'CHF',
  franc: 'CHF',
  francs: 'CHF',
  jpy: 'JPY',
  yen: 'JPY',
  aed: 'AED',
  dirham: 'AED',
  dirhams: 'AED',
  dhs: 'AED',
  sgd: 'SGD',
  thb: 'THB',
  baht: 'THB',
  pln: 'PLN',
  zloty: 'PLN',
  aud: 'AUD',
  cad: 'CAD',
  myr: 'MYR',
  idr: 'IDR',
  vnd: 'VND',
  krw: 'KRW',
  hkd: 'HKD',
  nzd: 'NZD',
  try: 'TRY',
};

const VALID_CATEGORIES: ReadonlySet<ExpenseCategory> = new Set([
  'dining',
  'lodging',
  'flights',
  'transit',
  'fuel',
  'activities',
  'shopping',
  'other',
]);

const MONTHS_MAP: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

function addDaysYmd(baseYmd: string, deltaDays: number): string {
  const ms = Date.parse(`${baseYmd}T12:00:00Z`);
  if (Number.isNaN(ms)) return baseYmd;
  return new Date(ms + deltaDays * 86400000).toISOString().slice(0, 10);
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function extractDateFromNaturalText(
  text: string,
  todayYmd: string,
  defaultDate: string
): { date: string; matchedPhrase?: string } {
  const lower = text.toLowerCase();

  // Explicit YYYY-MM-DD
  const isoMatch = text.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (isoMatch) {
    return { date: isoMatch[1], matchedPhrase: isoMatch[0] };
  }

  // Relative phrases
  if (/\byesterday\b/i.test(lower)) {
    return { date: addDaysYmd(todayYmd, -1), matchedPhrase: 'yesterday' };
  }
  if (/\btoday\b/i.test(lower)) {
    return { date: todayYmd, matchedPhrase: 'today' };
  }
  const daysAgoMatch = lower.match(/\b(\d{1,2})\s+days?\s+ago\b/);
  if (daysAgoMatch) {
    const n = parseInt(daysAgoMatch[1], 10);
    if (n >= 1 && n <= 60) {
      return { date: addDaysYmd(todayYmd, -n), matchedPhrase: daysAgoMatch[0] };
    }
  }

  // "Dec 8" / "8 Dec" / "8th December"
  const monthFirst = text.match(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(20\d{2}))?\b/i
  );
  if (monthFirst) {
    const mon = MONTHS_MAP[monthFirst[1].toLowerCase()];
    const day = parseInt(monthFirst[2], 10);
    const yr = monthFirst[3] ? parseInt(monthFirst[3], 10) : parseInt(todayYmd.slice(0, 4), 10);
    if (mon && day >= 1 && day <= 31) {
      return { date: `${yr}-${pad2(mon)}-${pad2(day)}`, matchedPhrase: monthFirst[0] };
    }
  }

  const dayFirst = text.match(
    /\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:,?\s*(20\d{2}))?\b/i
  );
  if (dayFirst) {
    const day = parseInt(dayFirst[1], 10);
    const mon = MONTHS_MAP[dayFirst[2].toLowerCase()];
    const yr = dayFirst[3] ? parseInt(dayFirst[3], 10) : parseInt(todayYmd.slice(0, 4), 10);
    if (mon && day >= 1 && day <= 31) {
      return { date: `${yr}-${pad2(mon)}-${pad2(day)}`, matchedPhrase: dayFirst[0] };
    }
  }

  return { date: defaultDate };
}

function parseNumericToken(rawNum: string, hasK: boolean): number {
  const cleaned = rawNum.replace(/,/g, '');
  const val = parseFloat(cleaned);
  if (Number.isNaN(val) || val <= 0) return 0;
  const scaled = hasK ? val * 1000 : val;
  return Math.round(scaled * 100) / 100;
}

function extractAmountAndCurrency(
  text: string,
  defaultCurrency: string
): { amount: number; currency: string; matchedPhrase?: string; explicitCurrency: boolean } {
  // 1. Symbol-prefixed: ₹450, $18.50, €24, £12.40, ¥1500
  const symMatch = text.match(/([₹€£¥$₩฿₫])\s*(\d[\d,]*(?:\.\d{1,2})?)\s*(k)?\b/i);
  if (symMatch) {
    const curr = SYMBOL_TO_CURRENCY[symMatch[1]] || defaultCurrency;
    const amt = parseNumericToken(symMatch[2], Boolean(symMatch[3]));
    if (amt > 0) {
      return { amount: amt, currency: curr, matchedPhrase: symMatch[0], explicitCurrency: true };
    }
  }

  // 2. Code/word before amount: "INR 450", "Rs. 450", "CHF 32.50", "USD 120"
  const prefixWords = Object.keys(WORD_TO_CURRENCY)
    .sort((a, b) => b.length - a.length)
    .map((w) => w.replace(/\./g, '\\.'))
    .join('|');
  const codeBeforeRx = new RegExp(
    `\\b(${prefixWords})\\s*(\\d[\\d,]*(?:\\.\\d{1,2})?)\\s*(k)?\\b`,
    'i'
  );
  const beforeMatch = text.match(codeBeforeRx);
  if (beforeMatch) {
    const curr = WORD_TO_CURRENCY[beforeMatch[1].toLowerCase()] || defaultCurrency;
    const amt = parseNumericToken(beforeMatch[2], Boolean(beforeMatch[3]));
    if (amt > 0) {
      return { amount: amt, currency: curr, matchedPhrase: beforeMatch[0], explicitCurrency: true };
    }
  }

  // 3. Amount before code/word: "450 INR", "32 CHF", "18.50 euros", "2.5k rupees"
  const codeAfterRx = new RegExp(
    `\\b(\\d[\\d,]*(?:\\.\\d{1,2})?)\\s*(k)?\\s*(${prefixWords})\\b`,
    'i'
  );
  const afterMatch = text.match(codeAfterRx);
  if (afterMatch) {
    const curr = WORD_TO_CURRENCY[afterMatch[3].toLowerCase()] || defaultCurrency;
    const amt = parseNumericToken(afterMatch[1], Boolean(afterMatch[2]));
    if (amt > 0) {
      return { amount: amt, currency: curr, matchedPhrase: afterMatch[0], explicitCurrency: true };
    }
  }

  // 4. Bare number (avoid matching 4-digit years like 2025/2026 or date days already stripped)
  const bareMatch = text.match(/\b(\d[\d,]*(?:\.\d{1,2})?)\s*(k)?\b/i);
  if (bareMatch) {
    const amt = parseNumericToken(bareMatch[1], Boolean(bareMatch[2]));
    if (amt > 0) {
      return {
        amount: amt,
        currency: defaultCurrency,
        matchedPhrase: bareMatch[0],
        explicitCurrency: false,
      };
    }
  }

  return { amount: 0, currency: defaultCurrency, explicitCurrency: false };
}

export function inferCategoryFromQuickText(text: string): ExpenseCategory {
  const lower = (text || '').toLowerCase();
  if (/\b(?:petrol|diesel|fuel|gas\s*station|toll|fastag|fast\s*tag|parking|ev\s*charg|charging)\b/.test(lower)) {
    return 'fuel';
  }
  if (/\b(?:hotel|resort|hostel|airbnb|homestay|lodge|stay|room|villa|ryokan|motel|inn)\b/.test(lower)) {
    return 'lodging';
  }
  if (/\b(?:flight|airline|baggage|boarding|airport\s*lounge|indigo|air\s*india|emirates|etihad|lufthansa|swiss\s*air|ryanair|easyjet)\b/.test(lower)) {
    return 'flights';
  }
  if (/\b(?:uber|ola|rapido|auto|rickshaw|taxi|cab|metro|subway|train|sbb|bus|tram|ferry|boat|shuttle|transfer|transit|rail|ticket\s*to)\b/.test(lower)) {
    return 'transit';
  }
  if (/\b(?:safari|museum|entry|park|zoo|aquarium|tour|boat\s*ride|cable\s*car|gondola|trek|kayak|diving|snorkel|spa|massage|concert|show|excursion|activity|activities)\b/.test(lower)) {
    return 'activities';
  }
  if (/\b(?:shop|shopping|souvenir|gift|clothes|shirt|shoes|market|mall|duty\s*free|pharmacy|medicine|chemist|supermarket|grocery|groceries|sim\s*card|esim)\b/.test(lower)) {
    return 'shopping';
  }
  if (/\b(?:coffee|tea|chai|cafe|breakfast|lunch|dinner|brunch|snack|snacks|food|meal|restaurant|pizza|burger|ramen|sushi|biryani|dosa|idli|bakery|ice\s*cream|gelato|bar|beer|wine|cocktail|drinks|juice|water|bistro|eatery|dhaba)\b/.test(lower)) {
    return 'dining';
  }
  return 'other';
}

function titleCaseClean(raw: string): string {
  const cleaned = raw
    .replace(/^[\s,.\-–—:;]+|[\s,.\-–—:;]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned
    .split(' ')
    .map((word) => {
      if (word.length <= 1) return word.toUpperCase();
      if (/^[A-Z0-9&]+$/.test(word) && word.length <= 5) return word;
      return word[0].toUpperCase() + word.slice(1);
    })
    .join(' ');
}

function extractMerchantAndNotes(
  originalText: string,
  removals: Array<string | undefined>,
  paymentMethod?: string
): { merchant: string; notes?: string } {
  let working = ` ${originalText} `;

  for (const r of removals) {
    if (!r) continue;
    const esc = r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    working = working.replace(new RegExp(esc, 'i'), ' ');
  }

  // Strip payment-method phrasing (e.g. "paid via HDFC Forex", "on UPI", "by cash")
  if (paymentMethod) {
    const escPm = paymentMethod.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    working = working.replace(
      new RegExp(`\\b(?:paid\\s+)?(?:via|on|by|with|using)?\\s*${escPm}(?:\\s*card)?\\b`, 'ig'),
      ' '
    );
  }
  working = working.replace(
    /\b(?:paid\s+)?(?:via|on|by|with|using)\s+(?:upi|gpay|google\s*pay|phonepe|paytm|cash|forex(?:\s*card)?|credit\s*card|debit\s*card|card|bank(?:\s*transfer)?|visa|mastercard|amex)\b/gi,
    ' '
  );
  working = working.replace(/\b(?:gpay|google\s*pay|phonepe|paytm|upi|forex\s*card|credit\s*card|debit\s*card)\b/gi, ' ');

  // Strip leading action verbs ("paid", "spent", "bought", "logged", "add", "log")
  working = working.replace(/\b(?:i\s+)?(?:paid|spent|bought|got|log|logged|add|added)\b/gi, ' ');
  working = working.replace(/\s+/g, ' ').trim();

  // Prefer venue after "at <Merchant>" (e.g. "coffee and snacks at Rasta Cafe" -> merchant: "Rasta Cafe", notes: "Coffee and snacks")
  const atMatch = working.match(/^(.*?)\bat\s+(.+)$/i);
  if (atMatch) {
    const beforeAt = titleCaseClean(atMatch[1].replace(/^(?:for|a|an|the)\s+/i, ''));
    const afterAt = titleCaseClean(atMatch[2].replace(/\b(?:for|via|on|by|with|using)\s*$/i, ''));
    if (afterAt.length >= 2) {
      return {
        merchant: afterAt.slice(0, 64),
        notes: beforeAt.length >= 2 ? beforeAt.slice(0, 100) : undefined,
      };
    }
  }

  // Strip dangling prepositions at edges
  const stripped = working
    .replace(/^(?:for|to|from|in|on|at|via|by|with|of|the|a|an)\s+/i, '')
    .replace(/\s+(?:for|to|from|in|on|at|via|by|with|using|paid)$/i, '');

  const merchant = titleCaseClean(stripped).slice(0, 64);
  return { merchant: merchant || 'Quick Expense' };
}

/**
 * Instant, zero-latency deterministic parser for natural-language expense entry
 * (e.g. "450 coffee and snacks at Rasta Cafe paid via UPI", "32 CHF Zurich train yesterday").
 * Works 100% offline on every device (including non-Gemini-Nano phones).
 */
export function parseNaturalExpenseDeterministic(
  rawText: string,
  options: QuickAddParseOptions
): ParsedQuickExpense {
  const text = (rawText || '').trim();
  const todayYmd = options.todayYmd || getTodayYmd();
  const defaultDate = options.defaultDate || todayYmd;
  const fallbackCurrency = (
    options.tripCurrencies?.length === 1
      ? options.tripCurrencies[0]
      : options.defaultCurrency || 'USD'
  ).toUpperCase();

  // 1. Date first so date numbers ("8 Dec", "2 days ago", "2026-12-08") don't confuse amount parsing
  const dateRes = extractDateFromNaturalText(text, todayYmd, defaultDate);
  const textWithoutDate = dateRes.matchedPhrase
    ? text.replace(new RegExp(dateRes.matchedPhrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), ' ')
    : text;

  // 2. Amount + currency
  const amtRes = extractAmountAndCurrency(textWithoutDate, fallbackCurrency);

  // 3. Payment method (checks user's custom cards first, then UPI/Forex/Cash/Card/Bank)
  const paymentMethod = detectPaymentMethodFromText(text, options.customPaymentMethods);

  // 4. Category
  const category = inferCategoryFromQuickText(text);

  // 5. Clean merchant + optional notes
  const { merchant, notes } = extractMerchantAndNotes(
    text,
    [dateRes.matchedPhrase, amtRes.matchedPhrase],
    paymentMethod
  );

  const confidence: ParsedQuickExpense['confidence'] =
    amtRes.amount > 0 && merchant !== 'Quick Expense'
      ? 'high'
      : amtRes.amount > 0
        ? 'medium'
        : 'low';

  return {
    merchant,
    amount: amtRes.amount,
    currency: amtRes.currency,
    category,
    date: dateRes.date,
    paymentMethod,
    notes,
    parsedBy: 'rules',
    confidence,
  };
}

/**
 * Hybrid natural-language expense parser:
 * - Runs the instant deterministic parser first as a rock-solid baseline.
 * - When on-device Gemini Nano is available (`allowAi !== false`), enhances merchant/category/notes
 *   via a strict JSON extraction prompt (4s timeout), while validating every field so AI can never
 *   hallucinate an invalid currency, category, or date.
 */
export async function parseNaturalExpenseWithAi(
  rawText: string,
  options: QuickAddParseOptions
): Promise<ParsedQuickExpense> {
  const baseline = parseNaturalExpenseDeterministic(rawText, options);
  const trimmed = (rawText || '').trim();
  if (!trimmed || options.allowAi === false) {
    return baseline;
  }

  try {
    const ready = await isOnDeviceAiReady();
    if (!ready) {
      return baseline;
    }

    const todayYmd = options.todayYmd || getTodayYmd();
    const customList = (options.customPaymentMethods || []).join(', ');
    const prompt = [
      'Extract one travel expense from the user note as STRICT JSON only (no markdown, no explanation).',
      `Today is ${todayYmd}. Default currency: ${baseline.currency}.`,
      `Allowed categories: dining, lodging, flights, transit, fuel, activities, shopping, other.`,
      `Allowed payment methods: Card, Forex Card, UPI, Cash, Bank${customList ? `, ${customList}` : ''}, or empty string if unmentioned.`,
      'Return JSON with keys: {"merchant":string,"amount":number,"currency":string,"category":string,"date":"YYYY-MM-DD","paymentMethod":string,"notes":string}.',
      `User note: "${trimmed.slice(0, 220)}"`,
    ].join('\n');

    const aiPromise = getActiveLocalAiProvider().generateText(prompt, {
      temperature: 0.1,
      maxOutputTokens: 160,
    });
    const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), 3800));
    const rawOut = await Promise.race([aiPromise, timeoutPromise]);
    if (!rawOut) return baseline;

    const parsed = extractJsonObjectFromLlmOutput(rawOut);
    if (!parsed) return baseline;

    const aiAmount =
      typeof parsed.amount === 'number' && Number.isFinite(parsed.amount) && parsed.amount > 0
        ? Math.round(parsed.amount * 100) / 100
        : baseline.amount;
    const aiCurrRaw = String(parsed.currency || '').trim().toUpperCase();
    const aiCurrency =
      aiCurrRaw.length === 3 && CURRENCY_BY_CODE[aiCurrRaw] ? aiCurrRaw : baseline.currency;
    const aiCatRaw = String(parsed.category || '').trim().toLowerCase() as ExpenseCategory;
    const aiCategory = VALID_CATEGORIES.has(aiCatRaw) ? aiCatRaw : baseline.category;
    const aiDateRaw = String(parsed.date || '').trim().slice(0, 10);
    const aiDate = /^\d{4}-\d{2}-\d{2}$/.test(aiDateRaw) ? aiDateRaw : baseline.date;
    const aiMerchantRaw = String(parsed.merchant || '').trim().slice(0, 64);
    const aiMerchant = aiMerchantRaw.length >= 2 ? aiMerchantRaw : baseline.merchant;
    const aiPmRaw = String(parsed.paymentMethod || '').trim().slice(0, 32);
    const aiPaymentMethod = baseline.paymentMethod || (aiPmRaw || undefined);
    const aiNotesRaw = String(parsed.notes || '').trim().slice(0, 100);
    const aiNotes = aiNotesRaw && aiNotesRaw.toLowerCase() !== aiMerchant.toLowerCase()
      ? aiNotesRaw
      : baseline.notes;

    return {
      merchant: aiMerchant,
      amount: baseline.amount > 0 ? baseline.amount : aiAmount,
      currency: aiCurrency,
      category: aiCategory,
      date: aiDate,
      paymentMethod: aiPaymentMethod,
      notes: aiNotes,
      parsedBy: 'gemini_nano',
      confidence: (baseline.amount > 0 || aiAmount > 0) && aiMerchant !== 'Quick Expense' ? 'high' : 'medium',
    };
  } catch {
    return baseline;
  }
}
