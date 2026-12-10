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

  it('v0.9.1: detects INR on Masinagudi Tamil Nadu bill (even with stray $ glitch) and falls back to trip.homeCurrency when country is unknown', () => {
    const { inferDestinationVibe } = require('../db/airportsData');
    const { resolveTripCurrencies } = require('../services/currencyDirectory');
    const { detectCurrencyWithConfidence, parseDocumentOcrText } = require('../services/ocrParser');

    // 1. Unknown destination never defaults to US
    const unknownDest = inferDestinationVibe('Secret Valley Retreat');
    expect(unknownDest.countryCode).toBe('');

    // 2. Legacy trip saved with old 🌍 / 'US' placeholder falls back to trip.homeCurrency ('INR')!
    const legacyRoadTrip: Trip = {
      ...makeTrip('trip_legacy_masinagudi', 'Masinagudi Getaway', '2026-12-05', '2026-12-07'),
      destinationCity: 'Masinagudi',
      destinationCountry: 'Masinagudi',
      countryCode: 'US',
      flagEmoji: '🌍',
      homeCurrency: 'INR',
    };
    expect(resolveTripCurrencies(legacyRoadTrip, [], [], [])).toEqual(['INR']);

    // 3. Genuine US trip still resolves ['USD']
    const realUsTrip: Trip = {
      ...makeTrip('trip_nyc', 'NYC Trip', '2026-12-05', '2026-12-07'),
      destinationCity: 'New York',
      destinationCountry: 'United States',
      countryCode: 'US',
      flagEmoji: '🇺🇸',
      homeCurrency: 'INR',
    };
    expect(resolveTripCurrencies(realUsTrip, [], [], [])).toEqual(['USD']);

    // 4. Exact Masinagudi Saffron bill (even if SBI overlapping "160" creates a "$160" OCR glitch!)
    const masinagudiBill = `Saffron
Masinagudi ,, TAMIL NADU
Phone: 6381989059
Bill No: INV_2547
Created On:
06/12/26 02:21 PM
Bill To : Room No A7
Item Name Qty Rate Total
Gobi manchurian 1 310 310
Lemon juice 2 80 $160
Paneer Fried Rice 1 440 440
Veg Pulao 1 320 320
Total Items : 4 Total Quantity : 5
Sub Total : 1230
Total : 1230
Received Amount 1230
Mode of Txn cash
SBI Payments
Paid UPI`;

    expect(detectCurrencyWithConfidence(masinagudiBill)).toEqual({
      currency: 'INR',
      confident: true,
    });

    const parsed = parseDocumentOcrText(masinagudiBill, 'USD');
    expect(parsed.kind).toBe('receipt');
    if (parsed.kind === 'receipt') {
      expect(parsed.currency).toBe('INR');
      expect(parsed.amount).toBe(1230);
      expect(parsed.date).toBe('2026-12-06');
      expect(parsed.category).toBe('dining');
    }
  });

  it('v0.9.2: filters stapled thermal-roll SBI ad gibberish to pick Saffron and accurately maps viewfinder cutout to 3:4 camera pixels', () => {
    const { parseDocumentOcrText, pickReceiptMerchantName } = require('../services/ocrParser');
    const {
      computeViewfinderCropRect,
      getDocumentMaskFrame,
    } = require('../services/cameraCropUtils');

    // 1. Exact stapled Saffron bill where flipped-back SBI Home Loans ad was read first!
    const stapledSaffronBill = `Donsedagte SMEyautelakusocaly For detale SMSio B6767 cal 1000 426 90001
SBI Payments
Saffron
Masinagudi ,, TAMIL NADU
Phone: 6381989059
Bill No: INV_2551
Created On:
06/12/26 05:41 PM
Bill To : Room No A7
Item Name Qty Rate Total
Onion Bajji 1 175 175
Tea 2 55 110
Total Items : 2 Total Quantity : 3
Sub Total : 285
Total : 285
Received Amount 285
Mode of Txn cash`;

    const lines = stapledSaffronBill.split('\n').map((l) => l.trim()).filter(Boolean);
    expect(pickReceiptMerchantName(lines)).toBe('Saffron');

    const parsed = parseDocumentOcrText(stapledSaffronBill, 'USD');
    expect(parsed.kind).toBe('receipt');
    if (parsed.kind === 'receipt') {
      expect(parsed.merchant).toBe('Saffron');
      expect(parsed.amount).toBe(285);
      expect(parsed.currency).toBe('INR');
      expect(parsed.date).toBe('2026-12-06');
      expect(parsed.category).toBe('dining');
    }

    // 2. Viewfinder cutout crop math on a 3000x4000 (3:4) Android sensor inside a 360x420 preview
    const mask = getDocumentMaskFrame(360, 420);
    expect(mask.width).toBeGreaterThan(300);
    expect(mask.height).toBe(420 - 44 - 44);

    const crop = computeViewfinderCropRect({
      imageWidth: 3000,
      imageHeight: 4000,
      viewWidth: 360,
      viewHeight: 420,
      frameX: mask.x,
      frameY: mask.y,
      frameWidth: mask.width,
      frameHeight: mask.height,
      paddingRatio: 0.04,
    });
    expect(crop).not.toBeNull();
    // Sensor is taller than preview (4000 vs 3500 visible) + topInset 44 -> top ~13%+ cropped off!
    expect(crop!.originY).toBeGreaterThan(450);
    expect(crop!.originX).toBeGreaterThan(0);
    expect(crop!.originX + crop!.width).toBeLessThanOrEqual(3000);
    expect(crop!.originY + crop!.height).toBeLessThanOrEqual(4000);
  });

  it('v0.9.3: drops 90-degree rotated sideways strips (Avoid Diaso / SBI Payments) at OCR source and prefers merchant directly above address', () => {
    const { reconstructSpatialTextFromBlocks } = require('../services/nativeOcr');
    const { parseDocumentOcrText, pickReceiptMerchantName } = require('../services/ocrParser');

    // 1. Spatial OCR reconstruction with horizontal bill + vertical sideways strips
    const spatial = reconstructSpatialTextFromBlocks([
      {
        lines: [
          { text: 'Avoid Diaso', frame: { top: 20, left: 95, width: 32, height: 145 } },
          { text: 'State Bank of India', frame: { top: 25, left: 40, width: 28, height: 190 } },
          { text: 'SBI Payments', frame: { top: 60, left: 720, width: 36, height: 220 } },
          { text: 'Saffron', frame: { top: 45, left: 260, width: 170, height: 34 } },
          { text: 'Masinagudi ,, TAMIL NADU', frame: { top: 90, left: 210, width: 340, height: 28 } },
          { text: 'Phone: 6381989059', frame: { top: 130, left: 220, width: 300, height: 28 } },
          { text: 'Bill No: INV_2552', frame: { top: 170, left: 150, width: 260, height: 28 } },
          { text: '06/12/26 07:46 PM', frame: { top: 210, left: 150, width: 280, height: 28 } },
          { text: 'Dal Fry', frame: { top: 280, left: 140, width: 130, height: 26 } },
          { text: '1', frame: { top: 280, left: 420, width: 18, height: 26 } },
          { text: '350', frame: { top: 280, left: 500, width: 62, height: 26 } },
          { text: 'Total : 1045', frame: { top: 420, left: 240, width: 210, height: 34 } },
        ],
      },
    ]);

    expect(spatial).not.toContain('Avoid Diaso');
    expect(spatial).not.toContain('State Bank of India');
    expect(spatial).not.toContain('SBI Payments');
    expect(spatial).toContain('Saffron');
    expect(spatial).toContain('1'); // single-digit Qty preserved!
    expect(spatial).toContain('Total : 1045');

    const parsedFromSpatial = parseDocumentOcrText(spatial, 'USD');
    expect(parsedFromSpatial.kind).toBe('receipt');
    if (parsedFromSpatial.kind === 'receipt') {
      expect(parsedFromSpatial.merchant).toBe('Saffron');
      expect(parsedFromSpatial.amount).toBe(1045);
      expect(parsedFromSpatial.currency).toBe('INR');
      expect(parsedFromSpatial.date).toBe('2026-12-06');
      expect(parsedFromSpatial.category).toBe('dining');
    }

    // 2. Even if Avoid Diaso somehow survived as horizontal text, bottom-up address anchor still picks Saffron!
    const rawFallbackLines = [
      'Avoid Diaso',
      'Saffron',
      'Masinagudi ,, TAMIL NADU',
      'Phone: 6381989059',
      'Bill No: INV_2552',
    ];
    expect(pickReceiptMerchantName(rawFallbackLines)).toBe('Saffron');

    // 3. Full sideways photo (majority vertical lines) must NOT drop lines!
    const sidewaysFullReceipt = reconstructSpatialTextFromBlocks([
      {
        lines: [
          { text: 'Saffron', frame: { top: 40, left: 100, width: 32, height: 160 } },
          { text: 'Total : 1045', frame: { top: 40, left: 220, width: 32, height: 200 } },
          { text: 'Phone: 6381989059', frame: { top: 40, left: 160, width: 28, height: 260 } },
        ],
      },
    ]);
    expect(sidewaysFullReceipt).toContain('Saffron');
    expect(sidewaysFullReceipt).toContain('Total : 1045');
  });

  it('v0.9.4: locks Android expo-camera capture rotation to live preview display and provides safe rotateImage90Clockwise helper', async () => {
    const fs = require('fs');
    const path = require('path');
    const { rotateImage90Clockwise } = require('../services/cameraCropUtils');

    // 1. Verify postinstall patch is applied to ExpoCameraView.kt so flat-table scans stay portrait
    const expoCameraPath = path.resolve(
      'node_modules',
      'expo-camera',
      'android',
      'src',
      'main',
      'java',
      'expo',
      'modules',
      'camera',
      'ExpoCameraView.kt'
    );
    const kt = fs.readFileSync(expoCameraPath, 'utf8');
    expect(kt).toContain('[wander-ledger] lock capture targetRotation to live preview display');
    expect(kt).toContain('imageCaptureUseCase?.targetRotation = previewView.display?.rotation ?: Surface.ROTATION_0');
    expect(kt).toContain('.setTargetRotation(previewView.display?.rotation ?: Surface.ROTATION_0)');

    // 2. rotateImage90Clockwise gracefully returns sourceUri in non-native Node/Jest runtime
    const fallback = await rotateImage90Clockwise('file:///tmp/sideways-bill.jpg');
    expect(fallback).toBe('file:///tmp/sideways-bill.jpg');
  });
});
