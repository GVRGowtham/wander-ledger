import {
  applyOcrToBulkDraft,
  createQueuedBulkDraft,
  findDuplicateForBulkDraft,
  isMerchantSimilar,
  MAX_BULK_BILLS,
  pickBestTripForBatch,
  reconcileBatchDrafts,
  summarizeBatchDrafts,
} from '../services/bulkReceiptScanner';
import { Expense, Trip } from '../types/models';

const makeTrip = (id: string, title: string, startDate: string, endDate: string): Trip => ({
  id,
  ownerId: 'user_1',
  title,
  destinationCity: title,
  destinationCountry: 'India',
  countryCode: 'IN',
  flagEmoji: '🇮🇳',
  startDate,
  endDate,
  homeCurrency: 'INR',
  budget: 0,
  vibe: 'city',
  isShared: false,
  coTravelers: [],
  lat: 12.42,
  lng: 75.74,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
});

const makeExpense = (overrides: Partial<Expense> = {}): Expense => ({
  id: 'exp_existing_1',
  tripId: 'trip_coorg',
  merchant: 'Coorg Cuisine Restaurant',
  category: 'dining',
  localAmount: 630,
  localCurrency: 'INR',
  homeAmount: 630,
  homeCurrency: 'INR',
  fxRateUsed: 1,
  expenseDate: '2026-12-05',
  createdAt: '2026-12-05T13:00:00Z',
  ...overrides,
});

describe('Bulk Receipt Scanner (v0.9.0)', () => {
  it('supports up to 20 bills per batch and falls back to photo EXIF/filename date when OCR date is missing', () => {
    expect(MAX_BULK_BILLS).toBe(20);

    // 1. No date in OCR text -> uses EXIF date from photo metadata
    const queued1 = createQueuedBulkDraft({
      id: 'b1',
      sourceUri: 'file:///cache/PXL_20261205_191500.jpg',
      fileName: 'PXL_20261205_191500.jpg',
      defaultCurrency: 'INR',
      fallbackDate: '2026-12-09',
    });
    expect(queued1.exifDate).toBe('2026-12-05');

    const parsed1 = applyOcrToBulkDraft(
      queued1,
      `CAFE COORG
Filter Coffee 80.00
Masala Dosa 140.00
GRAND TOTAL 220.00`,
      {
        tripCurrencies: ['INR'],
        homeCurrency: 'INR',
        fallbackDate: '2026-12-09',
      }
    );
    expect(parsed1.status).toBe('ready');
    expect(parsed1.selected).toBe(true);
    expect(parsed1.amount).toBe('220');
    expect(parsed1.date).toBe('2026-12-05');
    expect(parsed1.dateSource).toBe('exif');
    expect(parsed1.category).toBe('dining');
    expect(parsed1.autoCategory).toBe('dining');

    // 2. Date present in OCR text -> prefers OCR receipt date over EXIF/today
    const queued2 = createQueuedBulkDraft({
      id: 'b2',
      sourceUri: 'file:///cache/IMG_20261209_100000.jpg',
      exifDate: '2026-12-09',
      defaultCurrency: 'INR',
      fallbackDate: '2026-12-09',
    });
    const parsed2 = applyOcrToBulkDraft(
      queued2,
      `PALJOR DHARGEYLING
UEHICLE TYPE: FOUR WHEELER(CAR)
IN DT: 06/12/26
NET AMT. 42.37
09.00 % 3.81
09.00 % 3.81
50.00`,
      {
        tripCurrencies: ['INR'],
        homeCurrency: 'INR',
        fallbackDate: '2026-12-09',
      }
    );
    expect(parsed2.status).toBe('ready');
    expect(parsed2.date).toBe('2026-12-06');
    expect(parsed2.dateSource).toBe('ocr');
    expect(parsed2.amount).toBe('50');
    expect(parsed2.category).toBe('fuel');
    expect(parsed2.autoCategory).toBe('fuel');
  });

  it('flags exact trip & within-batch duplicates without false-flagging different merchants with same amount', () => {
    expect(isMerchantSimilar('Coorg Cuisine', 'Coorg Cuisine Restaurant')).toBe(true);
    expect(isMerchantSimilar('Starbucks Coffee', 'Dominos Pizza')).toBe(false);

    const existing = [
      makeExpense({
        id: 'exp_1',
        merchant: 'Coorg Cuisine',
        localAmount: 630,
        localCurrency: 'INR',
        expenseDate: '2026-12-05',
      }),
    ];

    const dupDraft = applyOcrToBulkDraft(
      createQueuedBulkDraft({
        id: 'dup1',
        sourceUri: 'file:///dup1.jpg',
        defaultCurrency: 'INR',
        fallbackDate: '2026-12-09',
      }),
      `COORG CUISINE RESTAURANT
Date: 05/12/2026
Total 630.00`,
      { tripCurrencies: ['INR'], homeCurrency: 'INR', fallbackDate: '2026-12-09' }
    );

    const differentRestaurantSameAmt = applyOcrToBulkDraft(
      createQueuedBulkDraft({
        id: 'diff1',
        sourceUri: 'file:///diff1.jpg',
        defaultCurrency: 'INR',
        fallbackDate: '2026-12-09',
      }),
      `DOMINOS PIZZA
Date: 05/12/2026
Total 630.00`,
      { tripCurrencies: ['INR'], homeCurrency: 'INR', fallbackDate: '2026-12-09' }
    );

    // Same photo added twice in one batch
    const batchCopy = { ...differentRestaurantSameAmt, id: 'diff1_copy' };

    const reconciled = reconcileBatchDrafts(
      [dupDraft, differentRestaurantSameAmt, batchCopy],
      {
        existingTripExpenses: existing,
        tripCurrencies: ['INR'],
        homeCurrency: 'INR',
      }
    );

    // Bill 1 matches existing trip expense -> flagged & unchecked by default
    expect(reconciled[0].possibleDuplicate?.source).toBe('trip');
    expect(reconciled[0].selected).toBe(false);

    // Bill 2 is a different merchant on the same day with same amount -> NOT flagged!
    expect(reconciled[1].possibleDuplicate).toBeUndefined();
    expect(reconciled[1].selected).toBe(true);

    // Bill 3 duplicates Bill 2 inside the same batch -> flagged & unchecked!
    expect(reconciled[2].possibleDuplicate?.source).toBe('batch');
    expect(reconciled[2].selected).toBe(false);

    // Direct helper check
    expect(findDuplicateForBulkDraft(reconciled[1], existing)).toBeUndefined();
  });

  it('picks the best matching trip by majority bill dates and re-resolves currency on trip switch', () => {
    const trips = [
      makeTrip('trip_goa', 'Goa Weekend', '2026-11-10', '2026-11-14'),
      makeTrip('trip_coorg', 'Coorg Road Trip', '2026-12-04', '2026-12-08'),
    ];

    const d1 = applyOcrToBulkDraft(
      createQueuedBulkDraft({
        id: 'd1',
        sourceUri: 'file:///1.jpg',
        exifDate: '2026-12-05',
        defaultCurrency: 'INR',
        fallbackDate: '2026-12-09',
      }),
      `CAFE COFFEE\nTotal 350.00`,
      { tripCurrencies: ['INR'], homeCurrency: 'INR', fallbackDate: '2026-12-09' }
    );
    const d2 = applyOcrToBulkDraft(
      createQueuedBulkDraft({
        id: 'd2',
        sourceUri: 'file:///2.jpg',
        exifDate: '2026-12-06',
        defaultCurrency: 'INR',
        fallbackDate: '2026-12-09',
      }),
      `BIRD PARK\n2NO 50.00 100.00`,
      { tripCurrencies: ['INR'], homeCurrency: 'INR', fallbackDate: '2026-12-09' }
    );

    expect(pickBestTripForBatch([d1, d2], trips)?.id).toBe('trip_coorg');

    // Switching to a multi-currency Europe trip flags unconfident bill currency as needsCurrencyPick
    const europeReconciled = reconcileBatchDrafts([d1, d2], {
      existingTripExpenses: [],
      tripCurrencies: ['EUR', 'CHF'],
      homeCurrency: 'INR',
      resetCurrencyForUnconfident: true,
    });
    expect(europeReconciled[0].needsCurrencyPick).toBe(true);
    expect(europeReconciled[0].status).toBe('needs_review');
    expect(europeReconciled[0].selected).toBe(false);

    // Summary math
    const summary = summarizeBatchDrafts([d1, d2], 'INR', { INR: 1, USD: 84 });
    expect(summary.total).toBe(2);
    expect(summary.readyCount).toBe(2);
    expect(summary.selectedCount).toBe(2);
    expect(summary.selectedTotalHome).toBe(450);
  });
});
