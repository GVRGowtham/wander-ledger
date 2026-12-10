import { extractDocumentWithAi } from '../services/aiDocumentExtractor';
import {
  answerLedgerQuestion,
  buildSuggestedQuestions,
  isLikelyLedgerQuestion,
  LedgerQueryDataset,
} from '../services/ledgerQueryEngine';
import {
  extractJsonObjectFromLlmOutput,
  getOnDeviceAiDownloadState,
  getOnDeviceAiStatus,
  LocalAiProvider,
  setLocalAiProvider,
  startOnDeviceAiDownload,
  summarizeLedgerFactsWithOnDeviceAi,
} from '../services/localAiService';
import { filterTripsBySearchAndYear } from '../services/tripSearchHelpers';
import { Expense, Flight, Memory, Stay, Trip } from '../types/models';

const makeTrip = (
  id: string,
  title: string,
  city: string,
  country: string,
  startDate: string,
  endDate: string
): Trip => ({
  id,
  ownerId: 'u1',
  title,
  destinationCity: city,
  destinationCountry: country,
  countryCode: country === 'India' ? 'IN' : 'JP',
  flagEmoji: country === 'India' ? '🇮🇳' : '🇯🇵',
  startDate,
  endDate,
  homeCurrency: 'INR',
  budget: 50000,
  vibe: 'alpine',
  isShared: false,
  coTravelers: [],
  lat: 11.57,
  lng: 76.64,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
});

const SAMPLE_DATASET: LedgerQueryDataset = {
  trips: [
    makeTrip('t_masi', 'Masinagudi Getaway', 'Masinagudi', 'India', '2026-12-05', '2026-12-07'),
    makeTrip('t_tokyo', 'Tokyo Autumn', 'Tokyo', 'Japan', '2026-10-10', '2026-10-16'),
  ],
  expenses: [
    {
      id: 'e1',
      tripId: 't_masi',
      merchant: 'Saffron',
      category: 'dining',
      localAmount: 1045,
      localCurrency: 'INR',
      homeAmount: 1045,
      homeCurrency: 'INR',
      fxRateUsed: 1,
      expenseDate: '2026-12-06',
      receiptUri: 'file:///receipts/saffron-1045.jpg',
      receiptRawText:
        'Saffron\nMasinagudi ,, TAMIL NADU\nDal Fry  1  350  350\nGhee Phulka  5  65  325\nJeera Rice  1  310  310\nTotal : 1045',
      createdAt: '2026-12-06T19:46:00Z',
    },
    {
      id: 'e2',
      tripId: 't_masi',
      merchant: 'Saffron',
      category: 'dining',
      localAmount: 1230,
      localCurrency: 'INR',
      homeAmount: 1230,
      homeCurrency: 'INR',
      fxRateUsed: 1,
      expenseDate: '2026-12-06',
      receiptRawText: 'Saffron\nGobi manchurian 1 310 310\nTotal : 1230',
      createdAt: '2026-12-06T14:21:00Z',
    },
    {
      id: 'e3',
      tripId: 't_masi',
      merchant: 'IndianOil Petrol Bunk',
      category: 'fuel',
      localAmount: 3200,
      localCurrency: 'INR',
      homeAmount: 3200,
      homeCurrency: 'INR',
      fxRateUsed: 1,
      expenseDate: '2026-12-05',
      createdAt: '2026-12-05T08:00:00Z',
    },
    {
      id: 'e4',
      tripId: 't_tokyo',
      merchant: 'Ichiran Shibuya',
      category: 'dining',
      localAmount: 2400,
      localCurrency: 'JPY',
      homeAmount: 1350,
      homeCurrency: 'INR',
      fxRateUsed: 0.5625,
      expenseDate: '2026-10-12',
      receiptRawText: 'Ichiran Ramen\nTonkotsu Ramen 1200 x 2\nTotal 2400 JPY',
      createdAt: '2026-10-12T13:00:00Z',
    },
  ] as Expense[],
  flights: [
    {
      id: 'f1',
      tripId: 't_tokyo',
      airlineCode: 'NH',
      airlineName: 'ANA',
      flightNumber: 'NH840',
      originIata: 'BLR',
      originCity: 'Bengaluru',
      destIata: 'NRT',
      destCity: 'Tokyo',
      departureTime: '2026-10-10T01:00',
      arrivalTime: '2026-10-10T12:00',
      durationMinutes: 450,
      status: 'completed',
      distanceMiles: 4140,
      milesEarned: 4140,
      enrichedOnline: false,
      createdAt: '2026-10-01T00:00:00Z',
    },
  ] as Flight[],
  transports: [],
  stops: [],
  stays: [
    {
      id: 's1',
      tripId: 't_masi',
      name: 'Jungle Hut Resort',
      stayType: 'resort',
      checkIn: '2026-12-05',
      checkOut: '2026-12-07',
      nights: 2,
      costCash: 16000,
      currency: 'INR',
      homeCost: 16000,
      pointsRedeemed: 0,
      createdAt: '2026-12-01T00:00:00Z',
    },
    {
      id: 's2',
      tripId: 't_tokyo',
      name: 'Shinjuku Granbell Hotel',
      stayType: 'hotel',
      checkIn: '2026-10-10',
      checkOut: '2026-10-16',
      nights: 6,
      costCash: 92000,
      currency: 'JPY',
      homeCost: 51750,
      pointsRedeemed: 0,
      createdAt: '2026-10-01T00:00:00Z',
    },
  ] as Stay[],
  memories: [
    {
      id: 'm1',
      tripId: 't_masi',
      title: 'Spotted elephants near Mudumalai',
      note: 'Morning safari drive through the mist',
      capturedAt: '2026-12-06T07:30:00Z',
      placeName: 'Mudumalai',
      moodSticker: '🐘 Wildlife',
      isHighlight: true,
      createdAt: '2026-12-06T08:00:00Z',
    },
  ] as Memory[],
  fxRates: { USD: 1, INR: 84, JPY: 150 },
  homeCurrency: 'INR',
  distanceUnit: 'km',
};

describe('v0.9.5 Ask My Ledger & On-Device Gemini Nano', () => {
  afterEach(() => {
    setLocalAiProvider(null);
  });

  it('computes exact spend totals by trip and category', () => {
    const ans = answerLedgerQuestion('How much did I spend on food in Masinagudi?', SAMPLE_DATASET);
    expect(ans.kind).toBe('spend_total');
    expect(ans.headline).toContain('2,275');
    expect(ans.matchedExpenses).toHaveLength(2);
    expect(ans.matchedExpenses.every((h) => h.expense.category === 'dining')).toBe(true);
  });

  it('finds dishes printed inside receiptRawText with exact OCR snippet', () => {
    const ans = answerLedgerQuestion('Where did we eat Ghee Phulka?', SAMPLE_DATASET);
    expect(ans.kind).toBe('receipt_search');
    expect(ans.matchedExpenses).toHaveLength(1);
    expect(ans.matchedExpenses[0].expense.merchant).toBe('Saffron');
    expect(ans.matchedExpenses[0].ocrSnippet).toContain('Ghee Phulka');

    // Also indexed by Trips Hub filterTripsBySearchAndYear!
    const tripsHit = filterTripsBySearchAndYear(SAMPLE_DATASET.trips, 'Ghee Phulka', 'all', {
      flights: SAMPLE_DATASET.flights,
      transports: SAMPLE_DATASET.transports,
      stops: SAMPLE_DATASET.stops,
      stays: SAMPLE_DATASET.stays,
      memories: SAMPLE_DATASET.memories,
      expenses: SAMPLE_DATASET.expenses,
    });
    expect(tripsHit.map((t) => t.id)).toEqual(['t_masi']);
  });

  it('includes stays (hotels/resorts) in total trip spend, lodging spend, and category breakdown', () => {
    const total = answerLedgerQuestion('How much did I spend on my Masinagudi trip?', SAMPLE_DATASET);
    expect(total.kind).toBe('spend_total');
    // 1045 + 1230 + 3200 (bills) + 16000 (Jungle Hut Resort) = 21,475
    expect(total.headline).toContain('21,475');
    expect(total.subline).toContain('1 stay');
    expect(total.matchedStays).toHaveLength(1);
    expect(total.matchedStays[0].stay.name).toBe('Jungle Hut Resort');
    expect(total.categoryBreakdown[0]).toEqual({
      category: 'lodging',
      amountHome: 16000,
      count: 1,
    });
    expect(total.factSummaryForAi).toContain('Jungle Hut Resort');

    const hotelOnly = answerLedgerQuestion('How much did I spend on accommodation in Masinagudi?', SAMPLE_DATASET);
    expect(hotelOnly.kind).toBe('spend_total');
    expect(hotelOnly.headline).toContain('16,000');
    expect(hotelOnly.matchedStays).toHaveLength(1);
    expect(hotelOnly.matchedExpenses).toHaveLength(0);
  });

  it('handles superlatives, stays, flight distance, trip comparisons, and summaries', () => {
    const biggest = answerLedgerQuestion('Biggest expense in Masinagudi?', SAMPLE_DATASET);
    expect(biggest.kind).toBe('superlative');
    // Jungle Hut Resort (₹16,000) is the biggest overall expense on the trip
    expect(biggest.headline).toContain('Jungle Hut Resort');
    expect(biggest.headline).toContain('16,000');

    const biggestFuel = answerLedgerQuestion('Biggest fuel expense in Masinagudi?', SAMPLE_DATASET);
    expect(biggestFuel.kind).toBe('superlative');
    expect(biggestFuel.headline).toContain('IndianOil Petrol Bunk');
    expect(biggestFuel.headline).toContain('3,200');

    const stays = answerLedgerQuestion('Which hotel did I stay at in Masinagudi?', SAMPLE_DATASET);
    expect(stays.kind).toBe('stays');
    expect(stays.matchedStays).toHaveLength(1);
    expect(stays.matchedStays[0].stay.name).toBe('Jungle Hut Resort');

    const cmp = answerLedgerQuestion('Compare Masinagudi vs Tokyo', SAMPLE_DATASET);
    expect(cmp.kind).toBe('compare');
    expect(cmp.comparison).toHaveLength(2);
    // Masinagudi: 5475 bills + 16000 stay = 21475; Tokyo: 1350 bill + 51520 stay (92000 JPY @ 84/150) = 52870
    expect(cmp.comparison![0].totalSpentHome).toBe(21475);
    expect(cmp.comparison![1].totalSpentHome).toBe(52870);

    const miles = answerLedgerQuestion('How many miles did I fly in 2026?', SAMPLE_DATASET);
    expect(miles.kind).toBe('flights_distance');
    expect(miles.matchedFlights).toHaveLength(1);
    expect(miles.subline).toContain('4,140');

    const recap = answerLedgerQuestion('Summarize my Masinagudi trip', SAMPLE_DATASET);
    expect(recap.kind).toBe('summary');
    expect(recap.prefersAiSummary).toBe(true);
    expect(recap.subline).toContain('21,475');
    expect(recap.factSummaryForAi).toContain('Masinagudi Getaway');
    expect(recap.factSummaryForAi).toContain('Jungle Hut Resort');
  });

  it('detects natural-language questions vs simple trip filters and generates contextual starter chips', () => {
    expect(isLikelyLedgerQuestion('How much did I spend on food?')).toBe(true);
    expect(isLikelyLedgerQuestion('Compare Coorg vs Kerala')).toBe(true);
    expect(isLikelyLedgerQuestion('Ghee Phulka?')).toBe(true);
    expect(isLikelyLedgerQuestion('Coorg')).toBe(false);

    const chips = buildSuggestedQuestions(SAMPLE_DATASET, 't_masi');
    expect(chips.length).toBeGreaterThanOrEqual(3);
    expect(chips[0]).toContain('Masinagudi');
  });

  it('extracts JSON robustly from fenced LLM output and prioritizes on-device Gemini Nano when available', async () => {
    expect(
      extractJsonObjectFromLlmOutput(
        'Here is the extracted bill:\n```json\n{"kind":"receipt","merchant":"Saffron","amount":1045,"currency":"INR","date":"2026-12-06","category":"dining"}\n```'
      )
    ).toEqual({
      kind: 'receipt',
      merchant: 'Saffron',
      amount: 1045,
      currency: 'INR',
      date: '2026-12-06',
      category: 'dining',
    });

    // Default native bridge degrades safely in Node/Jest
    expect(await getOnDeviceAiStatus(true)).toBe('unavailable');

    // Mock an available on-device Gemini Nano provider
    const mockProvider: LocalAiProvider = {
      id: 'gemini_nano',
      displayName: 'Mock Gemini Nano',
      getStatus: async () => 'available',
      prepare: async () => true,
      generateText: async (prompt) => {
        if (prompt.includes('VERIFIED FACTS')) {
          return 'You spent ₹2,275 on food across 2 bills at Saffron during Masinagudi Getaway.';
        }
        return '{"kind":"receipt","merchant":"Saffron","amount":1045,"currency":"INR","date":"2026-12-06","category":"dining"}';
      },
    };
    setLocalAiProvider(mockProvider);

    const outcome = await extractDocumentWithAi(
      'Garbled header\nSaffron\nTotal 1045',
      'INR',
      'file:///tmp/bill.jpg',
      'receipt'
    );
    expect(outcome.source).toBe('on_device_ai');
    expect(outcome.result.kind).toBe('receipt');
    if (outcome.result.kind === 'receipt') {
      expect(outcome.result.merchant).toBe('Saffron');
      expect(outcome.result.amount).toBe(1045);
      expect(outcome.result.currency).toBe('INR');
    }

    const summary = await summarizeLedgerFactsWithOnDeviceAi(
      'How much did I spend on food?',
      'Exact total: ₹2,275 across 2 bills at Saffron.'
    );
    expect(summary).toContain('₹2,275');
  });

  it('reports live download progress and human-readable AICore errors without blocking', async () => {
    // Safe default in Node/Jest when native AICore module is absent
    const fallback = await getOnDeviceAiDownloadState();
    expect(fallback).toEqual({
      status: 'unavailable',
      bytesDownloaded: 0,
      totalBytes: 0,
      error: null,
    });

    let callCount = 0;
    const mockDownloadingProvider: LocalAiProvider = {
      id: 'gemini_nano',
      displayName: 'Mock Gemini Nano',
      getStatus: async () => (callCount >= 2 ? 'available' : 'downloading'),
      prepare: async () => true,
      startDownload: async () => ({
        status: 'downloading',
        bytesDownloaded: 0,
        totalBytes: 1_500_000_000,
        error: null,
      }),
      getDownloadState: async () => {
        callCount += 1;
        if (callCount === 1) {
          return {
            status: 'downloading',
            bytesDownloaded: 300_000_000,
            totalBytes: 1_500_000_000,
            error: null,
          };
        }
        return {
          status: 'downloadable',
          bytesDownloaded: 0,
          totalBytes: 0,
          error: 'Android paused the download to save battery — plug in or charge up and retry.',
        };
      },
      generateText: async () => null,
    };
    setLocalAiProvider(mockDownloadingProvider);

    const started = await startOnDeviceAiDownload();
    expect(started.status).toBe('downloading');
    expect(started.totalBytes).toBe(1_500_000_000);
    expect(started.error).toBeNull();

    const mid = await getOnDeviceAiDownloadState();
    expect(mid.status).toBe('downloading');
    expect(mid.bytesDownloaded).toBe(300_000_000);

    const errored = await getOnDeviceAiDownloadState();
    expect(errored.status).toBe('downloadable');
    expect(errored.error).toContain('save battery');
  });
});
