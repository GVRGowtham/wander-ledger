import { convertCurrency } from './fxService';
import {
  resolveSmartScanCurrency,
} from './currencyDirectory';
import {
  detectCurrencyWithConfidence,
  DetectedMoneyCandidate,
  extractMoneyCandidates,
  parseDateFromString,
  parseDocumentOcrText,
} from './ocrParser';
import { parseDateFromFilename } from './photoMetadata';
import { Expense, ExpenseCategory, Trip } from '../types/models';

export const MAX_BULK_BILLS = 20;

export type BulkBillStatus = 'queued' | 'scanning' | 'ready' | 'needs_review' | 'error';

export type BulkBillDateSource = 'ocr' | 'exif' | 'fallback';

export interface BulkDuplicateMatch {
  id: string;
  merchant: string;
  localAmount: number;
  localCurrency: string;
  expenseDate: string;
  source: 'trip' | 'batch';
}

export interface BulkBillDraft {
  id: string;
  sourceUri: string;
  fileName?: string;
  exifDate?: string; // YYYY-MM-DD from EXIF or filename
  status: BulkBillStatus;
  errorMessage?: string;
  rawOcrText?: string;
  merchant: string;
  amount: string; // Editable text string
  currency: string;
  currencyConfident: boolean;
  needsCurrencyPick: boolean;
  userEditedCurrency?: boolean;
  date: string; // YYYY-MM-DD
  dateSource: BulkBillDateSource;
  category: ExpenseCategory;
  autoCategory: ExpenseCategory; // Preserved so "Auto" can restore OCR-detected category
  candidates: DetectedMoneyCandidate[];
  selected: boolean;
  possibleDuplicate?: BulkDuplicateMatch;
}

export interface BulkBatchSummary {
  total: number;
  scanningCount: number;
  readyCount: number;
  needsReviewCount: number;
  duplicateCount: number;
  selectedCount: number;
  selectedInvalidCount: number;
  selectedTotalHome: number;
}

const GENERIC_MERCHANT_SET = new Set([
  '',
  'travel expense',
  'receipt',
  'expense',
  'bill',
  'invoice',
  'unknown',
]);

function normalizeMerchantTokens(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);
}

/**
 * Checks whether two merchant labels likely refer to the same vendor (handling minor
 * thermal-receipt OCR differences like "MTR Coorg" vs "MTR Coorg · Dining" or generic fallbacks).
 */
export function isMerchantSimilar(a: string, b: string): boolean {
  const normA = a.trim().toLowerCase();
  const normB = b.trim().toLowerCase();
  if (GENERIC_MERCHANT_SET.has(normA) || GENERIC_MERCHANT_SET.has(normB)) {
    return true;
  }
  const cleanA = normA.replace(/[^a-z0-9]/g, '');
  const cleanB = normB.replace(/[^a-z0-9]/g, '');
  if (!cleanA || !cleanB) return true;
  if (cleanA === cleanB) return true;
  if (cleanA.length >= 4 && cleanB.length >= 4 && (cleanA.includes(cleanB) || cleanB.includes(cleanA))) {
    return true;
  }
  const tokensA = normalizeMerchantTokens(normA);
  const tokensB = new Set(normalizeMerchantTokens(normB));
  return tokensA.some((t) => tokensB.has(t));
}

export function isDraftAmountValid(amountStr: string): boolean {
  const n = parseFloat(amountStr);
  return Number.isFinite(n) && n > 0;
}

export function isDraftReadyToSave(draft: BulkBillDraft): boolean {
  if (draft.status === 'queued' || draft.status === 'scanning') return false;
  return isDraftAmountValid(draft.amount) && draft.currency.trim().length === 3 && !draft.needsCurrencyPick;
}

export function resolveExifDateYmd(input: {
  exifDate?: string;
  fileName?: string;
  uri?: string;
}): string | undefined {
  if (input.exifDate && /^\d{4}-\d{2}-\d{2}/.test(input.exifDate)) {
    return input.exifDate.slice(0, 10);
  }
  const fromName = parseDateFromFilename(input.fileName) ?? parseDateFromFilename(input.uri);
  return fromName ? fromName.slice(0, 10) : undefined;
}

/**
 * Creates an initial placeholder draft right when a photo is snapped or selected,
 * before background ML Kit OCR completes.
 */
export function createQueuedBulkDraft(input: {
  id: string;
  sourceUri: string;
  fileName?: string;
  exifDate?: string;
  defaultCurrency: string;
  fallbackDate: string;
}): BulkBillDraft {
  const resolvedExif = resolveExifDateYmd({
    exifDate: input.exifDate,
    fileName: input.fileName,
    uri: input.sourceUri,
  });
  return {
    id: input.id,
    sourceUri: input.sourceUri,
    fileName: input.fileName,
    exifDate: resolvedExif,
    status: 'queued',
    merchant: 'Reading bill…',
    amount: '',
    currency: input.defaultCurrency,
    currencyConfident: false,
    needsCurrencyPick: false,
    date: resolvedExif ?? input.fallbackDate,
    dateSource: resolvedExif ? 'exif' : 'fallback',
    category: 'dining',
    autoCategory: 'dining',
    candidates: [],
    selected: false,
  };
}

/**
 * Parses offline OCR text for a single bill in a bulk queue, applying:
 *  - Receipt-mode parsing (thermal totals, merchant cleanup, category auto-detection)
 *  - Photo EXIF / filename date fallback when the receipt date is unreadable
 *  - Smart currency resolution for single- vs. multi-currency trips
 *  - 1-tap money candidate chips
 */
export function applyOcrToBulkDraft(
  draft: BulkBillDraft,
  rawText: string,
  options: {
    tripCurrencies: string[];
    homeCurrency: string;
    fallbackDate?: string;
    ocrError?: string;
  }
): BulkBillDraft {
  const today = options.fallbackDate ?? new Date().toISOString().slice(0, 10);
  const trimmed = rawText.trim();

  if (!trimmed) {
    const resolvedCurr = resolveSmartScanCurrency({
      ocrCurrency: null,
      ocrConfident: false,
      tripCurrencies: options.tripCurrencies,
      homeCurrency: options.homeCurrency,
    });
    return {
      ...draft,
      status: 'needs_review',
      errorMessage: options.ocrError || 'Could not read text clearly — enter amount manually or tap photo to inspect.',
      rawOcrText: undefined,
      merchant: 'Travel Expense',
      amount: '',
      currency: resolvedCurr.currency,
      currencyConfident: false,
      needsCurrencyPick: resolvedCurr.needsManualPick,
      date: draft.exifDate ?? today,
      dateSource: draft.exifDate ? 'exif' : 'fallback',
      category: 'dining',
      autoCategory: 'dining',
      candidates: [],
      selected: false,
    };
  }

  const { currency: ocrCurr, confident } = detectCurrencyWithConfidence(trimmed);
  const resolvedCurr = resolveSmartScanCurrency({
    ocrCurrency: ocrCurr,
    ocrConfident: confident,
    tripCurrencies: options.tripCurrencies,
    homeCurrency: options.homeCurrency,
  });

  const parsed = parseDocumentOcrText(
    trimmed,
    resolvedCurr.currency || options.homeCurrency,
    draft.sourceUri,
    'receipt'
  );

  // Determine exact date source: OCR > EXIF/filename > fallback
  const ocrDate = parseDateFromString(trimmed);
  const date = ocrDate ?? draft.exifDate ?? today;
  const dateSource: BulkBillDateSource = ocrDate
    ? 'ocr'
    : draft.exifDate
      ? 'exif'
      : 'fallback';

  const receipt = parsed.kind === 'receipt' ? parsed : null;
  const amountNum = receipt?.amount ?? 0;
  const amountStr = amountNum > 0 ? String(amountNum) : '';
  const merchant = receipt?.merchant?.trim() || 'Travel Expense';
  const autoCategory: ExpenseCategory = receipt?.category ?? 'other';
  const currency = resolvedCurr.currency;
  const candidates = extractMoneyCandidates(
    trimmed,
    currency || options.homeCurrency,
    4
  );

  const valid = amountNum > 0 && currency.length === 3 && !resolvedCurr.needsManualPick;

  return {
    ...draft,
    status: valid ? 'ready' : 'needs_review',
    errorMessage: undefined,
    rawOcrText: trimmed,
    merchant,
    amount: amountStr,
    currency,
    currencyConfident: confident,
    needsCurrencyPick: resolvedCurr.needsManualPick,
    userEditedCurrency: false,
    date,
    dateSource,
    category: autoCategory,
    autoCategory,
    candidates,
    selected: valid,
  };
}

/**
 * Checks if a draft matches an existing expense on the target trip OR an earlier draft
 * in the same batch (same date + same amount ±0.01 + same currency + similar merchant).
 */
export function findDuplicateForBulkDraft(
  draft: BulkBillDraft,
  existingTripExpenses: Expense[],
  earlierBatchDrafts: BulkBillDraft[] = []
): BulkDuplicateMatch | undefined {
  const amt = parseFloat(draft.amount);
  const curr = draft.currency.trim().toUpperCase();
  if (!Number.isFinite(amt) || amt <= 0 || !draft.date || curr.length !== 3) {
    return undefined;
  }

  for (const exp of existingTripExpenses) {
    if (
      exp.expenseDate === draft.date &&
      (exp.localCurrency || '').toUpperCase() === curr &&
      Math.abs(exp.localAmount - amt) <= 0.01 &&
      isMerchantSimilar(draft.merchant, exp.merchant)
    ) {
      return {
        id: exp.id,
        merchant: exp.merchant,
        localAmount: exp.localAmount,
        localCurrency: exp.localCurrency,
        expenseDate: exp.expenseDate,
        source: 'trip',
      };
    }
  }

  for (const other of earlierBatchDrafts) {
    if (other.id === draft.id) continue;
    const otherAmt = parseFloat(other.amount);
    const otherCurr = other.currency.trim().toUpperCase();
    if (
      other.date === draft.date &&
      otherCurr === curr &&
      Number.isFinite(otherAmt) &&
      Math.abs(otherAmt - amt) <= 0.01 &&
      isMerchantSimilar(draft.merchant, other.merchant)
    ) {
      return {
        id: other.id,
        merchant: other.merchant,
        localAmount: otherAmt,
        localCurrency: otherCurr,
        expenseDate: other.date,
        source: 'batch',
      };
    }
  }

  return undefined;
}

/**
 * Re-evaluates smart currency (for non-confident, non-user-edited drafts) and duplicate flags
 * across the entire batch — e.g. when a new bill finishes OCR or when the user changes Target Trip.
 * Newly detected duplicates are automatically unchecked (preserving user overrides if already flagged).
 */
export function reconcileBatchDrafts(
  drafts: BulkBillDraft[],
  options: {
    existingTripExpenses: Expense[];
    tripCurrencies: string[];
    homeCurrency: string;
    resetCurrencyForUnconfident?: boolean;
  }
): BulkBillDraft[] {
  const updated: BulkBillDraft[] = [];

  for (const d of drafts) {
    let next = d;

    if (
      options.resetCurrencyForUnconfident &&
      !d.currencyConfident &&
      !d.userEditedCurrency &&
      d.status !== 'queued' &&
      d.status !== 'scanning'
    ) {
      const resolved = resolveSmartScanCurrency({
        ocrCurrency: null,
        ocrConfident: false,
        tripCurrencies: options.tripCurrencies,
        homeCurrency: options.homeCurrency,
      });
      const valid = isDraftAmountValid(d.amount) && resolved.currency.length === 3 && !resolved.needsManualPick;
      next = {
        ...d,
        currency: resolved.currency,
        needsCurrencyPick: resolved.needsManualPick,
        status: valid ? 'ready' : 'needs_review',
        selected: valid ? d.selected : false,
      };
    }

    const dup = findDuplicateForBulkDraft(next, options.existingTripExpenses, updated);
    const newlyFlaggedDuplicate = Boolean(dup) && !next.possibleDuplicate;

    next = {
      ...next,
      possibleDuplicate: dup,
      selected: newlyFlaggedDuplicate ? false : next.selected,
    };

    updated.push(next);
  }

  return updated;
}

/**
 * Picks the best matching trip for a batch of bills by majority vote of parsed/EXIF dates
 * falling inside each trip's [startDate, endDate] range.
 */
export function pickBestTripForBatch(
  drafts: BulkBillDraft[],
  trips: Trip[],
  preferredTripId?: string
): Trip | undefined {
  if (trips.length === 0) return undefined;
  if (preferredTripId) {
    const preferred = trips.find((t) => t.id === preferredTripId);
    if (preferred) return preferred;
  }

  const datedDrafts = drafts.filter((d) => d.dateSource !== 'fallback' && Boolean(d.date));
  if (datedDrafts.length === 0) return trips[0];

  let bestTrip: Trip | undefined;
  let bestScore = 0;

  for (const trip of trips) {
    let score = 0;
    for (const d of datedDrafts) {
      if (d.date >= trip.startDate && d.date <= trip.endDate) {
        score += 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestTrip = trip;
    }
  }

  return bestTrip ?? trips[0];
}

export function summarizeBatchDrafts(
  drafts: BulkBillDraft[],
  homeCurrency: string,
  fxRates: Record<string, number>
): BulkBatchSummary {
  let scanningCount = 0;
  let readyCount = 0;
  let needsReviewCount = 0;
  let duplicateCount = 0;
  let selectedCount = 0;
  let selectedInvalidCount = 0;
  let selectedTotalHome = 0;

  for (const d of drafts) {
    if (d.status === 'queued' || d.status === 'scanning') {
      scanningCount += 1;
      continue;
    }
    const ready = isDraftReadyToSave(d);
    if (ready) {
      readyCount += 1;
    } else {
      needsReviewCount += 1;
    }
    if (d.possibleDuplicate) {
      duplicateCount += 1;
    }
    if (d.selected) {
      selectedCount += 1;
      if (!ready) {
        selectedInvalidCount += 1;
      } else {
        const amt = parseFloat(d.amount);
        const { converted } = convertCurrency(amt, d.currency, homeCurrency, fxRates);
        selectedTotalHome += converted;
      }
    }
  }

  return {
    total: drafts.length,
    scanningCount,
    readyCount,
    needsReviewCount,
    duplicateCount,
    selectedCount,
    selectedInvalidCount,
    selectedTotalHome,
  };
}
