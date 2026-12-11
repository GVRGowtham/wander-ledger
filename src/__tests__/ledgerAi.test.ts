import { extractDocumentWithAi } from '../services/aiDocumentExtractor';
import { EMPTY_CONVERSATION_CONTEXT } from '../services/ledgerChatTypes';
import {
  answerLedgerQuestion,
  buildSuggestedQuestions,
  buildTripDataDossier,
  executeLedgerQueryPlan,
  isLikelyLedgerQuestion,
  LedgerQueryDataset,
  mergeQueryPlans,
  parseDeterministicQueryPlan,
  shouldUseNanoNlu,
} from '../services/ledgerQueryEngine';
import {
  deleteOnDeviceAiSessionCache,
  extractJsonObjectFromLlmOutput,
  generateConversationalReplyWithOnDeviceAi,
  getOnDeviceAiCapabilities,
  getOnDeviceAiDownloadState,
  getOnDeviceAiStatus,
  isReplyGroundedInAnswer,
  LocalAiProvider,
  planLedgerQueryWithOnDeviceAi,
  runLedgerNativeAgentTurn,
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

  it('supports rich natural-language queries: exclusions, budget checks, daily avg, day spikes, amount thresholds, category compare, and month filters', () => {
    const excl = answerLedgerQuestion(
      'How much did I spend in Masinagudi excluding hotel?',
      SAMPLE_DATASET
    );
    expect(excl.kind).toBe('spend_total');
    expect(excl.headline).toContain('5,475');
    expect(excl.matchedStays).toHaveLength(0);

    const budget = answerLedgerQuestion('Did I go over budget in Masinagudi?', SAMPLE_DATASET);
    expect(budget.kind).toBe('budget_check');
    expect(budget.headline).toContain('Under budget');
    expect(budget.headline).toContain('28,525');

    const daily = answerLedgerQuestion(
      'How much did I spend per day in Masinagudi?',
      SAMPLE_DATASET
    );
    expect(daily.kind).toBe('daily_average');
    // 21,475 across 3 days (Dec 5-7) = 7,158.33/day
    expect(daily.headline).toContain('7,158.33');

    const spike = answerLedgerQuestion(
      'Which day did I spend the most in Masinagudi?',
      SAMPLE_DATASET
    );
    expect(spike.kind).toBe('day_breakdown');
    // Dec 5: 3200 fuel + 16000 stay = 19,200; Dec 6: 1045 + 1230 = 2,275
    expect(spike.headline).toContain('2026-12-05');
    expect(spike.headline).toContain('19,200');
    expect(spike.dayBreakdown).toHaveLength(2);

    const threshold = answerLedgerQuestion(
      'Show bills over ₹2,000 in Masinagudi',
      SAMPLE_DATASET
    );
    expect(threshold.kind).toBe('threshold_filter');
    // Jungle Hut Resort (16,000) + IndianOil Petrol Bunk (3,200) = 2 items
    expect(threshold.headline).toContain('2 items');
    expect(threshold.matchedExpenses).toHaveLength(1);
    expect(threshold.matchedStays).toHaveLength(1);

    const catCmp = answerLedgerQuestion(
      'Did I spend more on food or fuel in Masinagudi?',
      SAMPLE_DATASET
    );
    expect(catCmp.kind).toBe('category_compare');
    expect(catCmp.headline).toContain('Fuel & Tolls');
    expect(catCmp.headline).toContain('925');

    const oct = answerLedgerQuestion('Total spend in October', SAMPLE_DATASET);
    expect(oct.kind).toBe('spend_total');
    expect(oct.headline).toContain('52,870');
  });

  it('carries conversation context smoothly across multi-turn follow-ups and exposes full trip dossier for open-ended Q&A', () => {
    // Turn 1: Masinagudi total
    const p1 = parseDeterministicQueryPlan(
      'How much did I spend on my Masinagudi trip?',
      SAMPLE_DATASET,
      EMPTY_CONVERSATION_CONTEXT
    );
    const r1 = executeLedgerQueryPlan(p1, SAMPLE_DATASET, 'How much did I spend on my Masinagudi trip?');
    expect(r1.answer.headline).toContain('21,475');
    expect(r1.nextContext.activeTripIds).toEqual(['t_masi']);
    expect(r1.followUpChips).toContain('Exclude stays');

    // Turn 2: Follow-up exclusion retains Masinagudi
    const p2 = parseDeterministicQueryPlan('Exclude the hotel', SAMPLE_DATASET, r1.nextContext);
    const r2 = executeLedgerQueryPlan(p2, SAMPLE_DATASET, 'Exclude the hotel');
    expect(r2.answer.headline).toContain('5,475');
    expect(r2.appliedFilterTags).toContain('📍 Masinagudi Getaway');
    expect(r2.appliedFilterTags).toContain('🚫 Excl. Stays');

    // Turn 3: Follow-up category filter retains Masinagudi
    const p3 = parseDeterministicQueryPlan('And just food?', SAMPLE_DATASET, r2.nextContext);
    const r3 = executeLedgerQueryPlan(p3, SAMPLE_DATASET, 'And just food?');
    expect(r3.answer.headline).toContain('2,275');
    expect(r3.nextContext.activeTripIds).toEqual(['t_masi']);
    expect(r3.nextContext.includeCategories).toEqual(['dining']);

    // Turn 4: Switching trips carries forward the active food category
    const p4 = parseDeterministicQueryPlan('What about Tokyo?', SAMPLE_DATASET, r3.nextContext);
    const r4 = executeLedgerQueryPlan(p4, SAMPLE_DATASET, 'What about Tokyo?');
    expect(r4.answer.headline).toContain('1,350');
    expect(r4.nextContext.activeTripIds).toEqual(['t_tokyo']);

    // Full Trip Dossier contains header, budget, stays, bills, receipt line items, and memories
    const dossier = buildTripDataDossier([SAMPLE_DATASET.trips[0]], SAMPLE_DATASET);
    expect(dossier).toContain('Masinagudi Getaway');
    expect(dossier).toContain('Jungle Hut Resort');
    expect(dossier).toContain('Saffron');
    expect(dossier).toContain('Dal Fry');
    expect(dossier).toContain('Spotted elephants near Mudumalai');

    // Open-ended question routes to open_qa with full dossier attached
    const openPlan = parseDeterministicQueryPlan(
      'What was the vibe and itinerary of Masinagudi?',
      SAMPLE_DATASET,
      EMPTY_CONVERSATION_CONTEXT
    );
    const openRes = executeLedgerQueryPlan(
      openPlan,
      SAMPLE_DATASET,
      'What was the vibe and itinerary of Masinagudi?'
    );
    expect(openRes.answer.kind).toBe('open_qa');
    expect(openRes.answer.tripDossier).toContain('Spotted elephants near Mudumalai');
  });

  it('validates Gemini Nano NLU query plans safely and generates grounded conversational replies', async () => {
    const mockChatProvider: LocalAiProvider = {
      id: 'gemini_nano',
      displayName: 'Mock Gemini Nano Chat',
      getStatus: async () => 'available',
      prepare: async () => true,
      generateText: async (prompt) => {
        if (prompt.includes('Return ONLY minified JSON')) {
          // Includes a bogus trip ID alongside a real one to verify strict sanitization
          return '{"intent":"spend_total","tripIds":["t_masi","hallucinated_id"],"excludeCategories":["lodging","bogus_cat"],"isFollowUp":true}';
        }
        return 'Excluding Jungle Hut Resort, your Masinagudi bills came to ₹5,475 across 3 receipts.';
      },
    };
    setLocalAiProvider(mockChatProvider);

    const plan = await planLedgerQueryWithOnDeviceAi(
      'What did Masinagudi cost without the resort?',
      SAMPLE_DATASET,
      EMPTY_CONVERSATION_CONTEXT,
      []
    );
    expect(plan).not.toBeNull();
    expect(plan!.intent).toBe('spend_total');
    expect(plan!.tripIds).toEqual(['t_masi']);
    expect(plan!.excludeCategories).toEqual(['lodging']);

    const exec = executeLedgerQueryPlan(plan!, SAMPLE_DATASET, 'What did Masinagudi cost without the resort?');
    expect(exec.answer.headline).toContain('5,475');

    const reply = await generateConversationalReplyWithOnDeviceAi(
      'What did Masinagudi cost without the resort?',
      exec.answer,
      []
    );
    expect(reply).toContain('₹5,475');
  });

  it('answers geography & trips overview cleanly with zero spend clutter and supports 2-speed Nano routing', () => {
    const geoAns = answerLedgerQuestion('How many countries across my trips?', SAMPLE_DATASET);
    expect(geoAns.kind).toBe('geography');
    expect(geoAns.displayMode).toBe('geo_chips');
    expect(geoAns.matchedCountries?.map((c) => c.country)).toEqual(
      expect.arrayContaining(['India', 'Japan'])
    );
    // Zero spend clutter in visual attachment or prompt facts
    expect(geoAns.categoryBreakdown).toHaveLength(0);
    expect(geoAns.matchedExpenses).toHaveLength(0);
    expect(geoAns.matchedStays).toHaveLength(0);
    expect(geoAns.factSummaryForAi).not.toContain('Total spent');

    const longest = answerLedgerQuestion('What was my longest trip?', SAMPLE_DATASET);
    expect(longest.kind).toBe('trips_overview');
    expect(longest.displayMode).toBe('text_only');
    expect(longest.headline).toContain('Tokyo Autumn');
    expect(longest.categoryBreakdown).toHaveLength(0);

    // Open-ended Q&A uses clean text_only mode with zero noisy dashboard cards
    const openAns = answerLedgerQuestion('What was the vibe and itinerary of Masinagudi?', SAMPLE_DATASET);
    expect(openAns.kind).toBe('open_qa');
    expect(openAns.displayMode).toBe('text_only');
    expect(openAns.categoryBreakdown).toHaveLength(0);
    expect(openAns.matchedExpenses).toHaveLength(0);
    expect(openAns.matchedStays).toHaveLength(0);

    // 2-Speed Nano NLU gating: direct geography skips NLU; pronoun follow-ups engage NLU
    const geoPlan = parseDeterministicQueryPlan(
      'How many countries across my trips?',
      SAMPLE_DATASET,
      EMPTY_CONVERSATION_CONTEXT
    );
    expect(shouldUseNanoNlu('How many countries across my trips?', geoPlan, EMPTY_CONVERSATION_CONTEXT)).toBe(false);

    const pronounPlan = parseDeterministicQueryPlan(
      'Which of those was the most expensive?',
      SAMPLE_DATASET,
      EMPTY_CONVERSATION_CONTEXT
    );
    expect(shouldUseNanoNlu('Which of those was the most expensive?', pronounPlan, EMPTY_CONVERSATION_CONTEXT)).toBe(true);
  });

  it('prefers trip titles in suggestions and never lets words inside a trip name (like Cafe in Rasta Cafe) falsely trigger a category filter', () => {
    const rastaDataset: LedgerQueryDataset = {
      ...SAMPLE_DATASET,
      trips: [
        {
          ...SAMPLE_DATASET.trips[0],
          title: 'Masinagudi Trip',
          destinationCity: 'Rasta Cafe',
        },
        SAMPLE_DATASET.trips[1],
      ],
    };

    // Starter chips should prefer the real title ("Masinagudi"), NOT destinationCity ("Rasta Cafe")
    const chips = buildSuggestedQuestions(rastaDataset);
    expect(chips[0]).toBe('How much did I spend on my Masinagudi trip?');
    expect(chips.some((c) => c.includes('Rasta Cafe'))).toBe(false);

    // Even if a user explicitly types "How much did I spend on my Rasta Cafe trip?",
    // the word "Cafe" is part of the matched trip and MUST NOT trigger a dining-only filter!
    const ans = answerLedgerQuestion('How much did I spend on my Rasta Cafe trip?', rastaDataset);
    expect(ans.kind).toBe('spend_total');
    // Full Masinagudi spend (bills + fuel + Jungle Hut Resort stay = 21,475), NOT food-only (2,275)
    expect(ans.headline).toContain('21,475');
    expect(ans.matchedStays).toHaveLength(1);
  });

  it('v0.9.11: never treats "Rasta Cafe" as a country, infers India from "Masinagudi Trip", and supports multi-country selection', () => {
    const {
      inferCountriesFromText,
      inferDestinationVibe,
      lookupCountryByCode,
      resolveTripFallbackCountries,
      searchWorldCountries,
    } = require('../db/airportsData');

    // 1. Strict ISO-249 lookup & search
    expect(lookupCountryByCode('RA')).toBeNull();
    expect(lookupCountryByCode('EU')).toBeNull();
    expect(lookupCountryByCode('IN')?.name).toBe('India');
    expect(searchWorldCountries('switz').some((c: { code: string }) => c.code === 'CH')).toBe(true);
    expect(searchWorldCountries('uae').some((c: { code: string }) => c.code === 'AE')).toBe(true);

    // 2. inferCountriesFromText handles titles, multi-country names, and rejects arbitrary venues
    expect(inferCountriesFromText('Masinagudi Trip').map((c: { code: string }) => c.code)).toEqual(['IN']);
    expect(inferCountriesFromText('Japan & South Korea').map((c: { code: string }) => c.code)).toEqual(['JP', 'KR']);
    expect(inferCountriesFromText('Rasta Cafe')).toEqual([]);

    // 3. inferDestinationVibe never copies unknown venue text into country
    const rastaVibe = inferDestinationVibe('Rasta Cafe');
    expect(rastaVibe.country).toBe('');
    expect(rastaVibe.countryCode).toBe('');

    // 4. Legacy Masinagudi trip with 🌍 / 'US' / 'Rasta Cafe' resolves cleanly to India in Ask My Ledger
    const legacyRastaDataset: LedgerQueryDataset = {
      ...SAMPLE_DATASET,
      trips: [
        {
          ...SAMPLE_DATASET.trips[0],
          title: 'Masinagudi Trip',
          destinationCity: 'Rasta Cafe',
          destinationCountry: 'Rasta Cafe',
          countryCode: 'US',
          flagEmoji: '🌍',
        },
        {
          ...SAMPLE_DATASET.trips[0],
          id: 'trip_coffee_unknown',
          title: 'Coffee Run',
          destinationCity: 'Rasta Cafe',
          destinationCountry: 'Rasta Cafe',
          countryCode: 'US',
          flagEmoji: '🌍',
        },
        SAMPLE_DATASET.trips[1],
      ],
    };

    const geoAns = answerLedgerQuestion('How many countries have I visited?', legacyRastaDataset);
    expect(geoAns.kind).toBe('geography');
    const matched = geoAns.matchedCountries ?? [];
    const codes = matched.map((c) => c.code);
    const names = matched.map((c) => c.country);
    expect(codes).toContain('IN');
    expect(codes).not.toContain('US');
    expect(names.some((n) => n.toLowerCase().includes('rasta'))).toBe(false);

    // 5. Multi-country manual selection stored in destinationCountry resolves all picked ISO countries
    const multiCountries = resolveTripFallbackCountries({
      title: 'Summer Euro Drive',
      destinationCity: 'Alps',
      destinationCountry: 'Switzerland, Italy, France',
      countryCode: 'CH',
      flagEmoji: '🇨🇭',
    });
    expect(multiCountries.map((c: { code: string }) => c.code)).toEqual(['CH', 'IT', 'FR']);
  });

  it('fast-paths "What is my biggest spend?" follow-up after total spend, never downgrades intent, and ranks runner-ups cleanly', () => {
    // Turn 1: Total spend in Masinagudi (₹21,475 total = ₹16,000 Jungle Hut + ₹3,200 IndianOil + ₹1,230 Saffron + ₹1,045 Saffron)
    const p1 = parseDeterministicQueryPlan(
      'How much did I spend on my Masinagudi trip?',
      SAMPLE_DATASET,
      EMPTY_CONVERSATION_CONTEXT
    );
    const r1 = executeLedgerQueryPlan(p1, SAMPLE_DATASET, 'How much did I spend on my Masinagudi trip?');
    expect(r1.answer.kind).toBe('spend_total');
    expect(r1.answer.headline).toContain('21,475');
    // Largest bills in spend_total fact summary must be sorted highest-first (IndianOil ₹3,200 before Saffron ₹1,230)
    const indianOilIdx = r1.answer.factSummaryForAi.indexOf('IndianOil Petrol Bunk');
    const saffronIdx = r1.answer.factSummaryForAi.indexOf('Saffron');
    expect(indianOilIdx).toBeGreaterThan(-1);
    expect(saffronIdx).toBeGreaterThan(indianOilIdx);

    // Turn 2: Follow-up "What is my biggest spend?" MUST hit superlative AND fast-path (no Stage-1 Nano overwrite!)
    const p2 = parseDeterministicQueryPlan(
      'What is my biggest spend?',
      SAMPLE_DATASET,
      r1.nextContext
    );
    expect(p2.intent).toBe('superlative');
    expect(p2.tripIds).toEqual(['t_masi']);
    expect(shouldUseNanoNlu('What is my biggest spend?', p2, r1.nextContext)).toBe(false);

    const r2 = executeLedgerQueryPlan(p2, SAMPLE_DATASET, 'What is my biggest spend?');
    expect(r2.answer.kind).toBe('superlative');
    expect(r2.answer.headline).toContain('Jungle Hut Resort');
    expect(r2.answer.headline).toContain('16,000');
    // Must NEVER leak the ₹21,475 trip total into the superlative fact block
    expect(r2.answer.factSummaryForAi).not.toContain('21,475');
    expect(r2.answer.factSummaryForAi).toContain('#1 Jungle Hut Resort');
    expect(r2.answer.factSummaryForAi).toContain('#2 IndianOil Petrol Bunk');

    // Even if Nano NLU were invoked (e.g. via pronoun) and returned spend_total, mergeQueryPlans blocks the downgrade
    const downgradedNanoPlan = {
      ...p2,
      intent: 'spend_total' as const,
      paymentMethod: null,
    };
    const merged = mergeQueryPlans(
      { ...p2, paymentMethod: 'HDFC Infinia' },
      downgradedNanoPlan
    );
    expect(merged.intent).toBe('superlative');
    expect(merged.paymentMethod).toBe('HDFC Infinia');
  });

  it('catches hallucinated Stage-3 totals via grounding guard and omits stale turn numbers on structured queries', async () => {
    const p1 = parseDeterministicQueryPlan(
      'How much did I spend on my Masinagudi trip?',
      SAMPLE_DATASET,
      EMPTY_CONVERSATION_CONTEXT
    );
    const r1 = executeLedgerQueryPlan(p1, SAMPLE_DATASET, 'How much did I spend on my Masinagudi trip?');
    const p2 = parseDeterministicQueryPlan('What is my biggest spend?', SAMPLE_DATASET, r1.nextContext);
    const r2 = executeLedgerQueryPlan(p2, SAMPLE_DATASET, 'What is my biggest spend?');

    // Direct grounding guard checks
    expect(
      isReplyGroundedInAnswer(
        'Your biggest spend was ₹21,475.00, which includes one stay of ₹21,475.00.',
        r2.answer
      )
    ).toBe(false);
    expect(
      isReplyGroundedInAnswer(
        'Your biggest single spend on Masinagudi Getaway was Jungle Hut Resort at ₹16,000.00, followed by IndianOil Petrol Bunk at ₹3,200.00.',
        r2.answer
      )
    ).toBe(true);

    // Stage 3 must NOT leak prior turn's ₹21,475 total into the prompt, AND must return null if model still hallucinates
    let capturedPrompt = '';
    const hallucinatingProvider: LocalAiProvider = {
      id: 'gemini_nano',
      displayName: 'Mock Hallucinating Nano',
      getStatus: async () => 'available',
      prepare: async () => true,
      generateText: async (prompt) => {
        capturedPrompt = prompt;
        return 'Your biggest spend was ₹21,475.00.';
      },
    };
    setLocalAiProvider(hallucinatingProvider);

    const hallucinatedResult = await generateConversationalReplyWithOnDeviceAi(
      'What is my biggest spend?',
      r2.answer,
      [
        { role: 'user', text: 'How much did I spend on my Masinagudi trip?' },
        { role: 'assistant', text: 'You spent ₹21,475.00 total on Masinagudi Getaway.' },
      ]
    );
    expect(capturedPrompt).not.toContain('21,475');
    expect(hallucinatedResult).toBeNull();

    // When the model stays grounded, Stage 3 returns the natural conversational reply
    const groundedProvider: LocalAiProvider = {
      ...hallucinatingProvider,
      generateText: async () =>
        'Your biggest single spend was Jungle Hut Resort at ₹16,000.00 on 2026-12-05, followed by IndianOil Petrol Bunk at ₹3,200.00.',
    };
    setLocalAiProvider(groundedProvider);
    const goodResult = await generateConversationalReplyWithOnDeviceAi(
      'What is my biggest spend?',
      r2.answer,
      []
    );
    expect(goodResult).toContain('Jungle Hut Resort');
    expect(goodResult).toContain('16,000');
  });

  it('Tier 1 (Gemini Nano 4): executes native multi-turn Function Calling across 2 turns, preserves List<Content>, and cleans session cache', async () => {
    const deletedSessions: string[] = [];
    const seenSessionIds: Array<string | undefined> = [];

    const mockNano4: LocalAiProvider = {
      id: 'gemini_nano',
      displayName: 'Mock Gemini Nano 4',
      getStatus: async () => 'available',
      getCapabilities: async () => ({
        status: 'available',
        modelName: 'gemini-nano-4',
        supportsFunctionCalling: true,
        supportsSystemPrompt: true,
        supportsPrefixCaching: true,
        supportsStructuredOutput: true,
      }),
      prepare: async () => true,
      generateText: async () => null,
      deleteSessionCache: async (sid) => {
        deletedSessions.push(sid);
        return true;
      },
      generateChatTurn: async (req) => {
        seenSessionIds.push(req.sessionId);
        const last = req.contents[req.contents.length - 1];
        const lastPart = last.parts[last.parts.length - 1];

        // If last message is a functionResponse, synthesize final natural reply using the exact tool output!
        if (lastPart.type === 'functionResponse') {
          if (lastPart.name === 'getSpendTotal') {
            return {
              text: 'You spent ₹21,475.00 in total on your Masinagudi Getaway across 3 bills and 1 stay.',
              functionCalls: [],
            };
          }
          if (lastPart.name === 'getTopOrLowestSpend') {
            return {
              text: 'Your biggest single spend on Masinagudi Getaway was Jungle Hut Resort at ₹16,000.00, followed by IndianOil Petrol Bunk at ₹3,200.00.',
              functionCalls: [],
            };
          }
        }

        // Otherwise inspect user prompt and emit typed FunctionCall!
        const userText = lastPart.type === 'text' ? lastPart.text.toLowerCase() : '';
        if (userText.includes('biggest')) {
          return {
            text: null,
            functionCalls: [
              {
                id: 'call_2',
                name: 'getTopOrLowestSpend',
                args: { direction: 'highest' },
              },
            ],
          };
        }
        return {
          text: null,
          functionCalls: [
            {
              id: 'call_1',
              name: 'getSpendTotal',
              args: { tripName: 'Masinagudi' },
            },
          ],
        };
      },
    };
    setLocalAiProvider(mockNano4);

    const caps = await getOnDeviceAiCapabilities(true);
    expect(caps.supportsFunctionCalling).toBe(true);
    expect(caps.modelName).toBe('gemini-nano-4');

    // Turn 1: Total spend
    const turn1 = await runLedgerNativeAgentTurn({
      userMessage: 'How much did I spend on my Masinagudi trip?',
      history: [],
      sessionId: 'sess_test_1',
      dataset: SAMPLE_DATASET,
      prevContext: EMPTY_CONVERSATION_CONTEXT,
    });
    expect(turn1).not.toBeNull();
    expect(turn1!.toolsUsed).toEqual(['getSpendTotal']);
    expect(turn1!.answer.kind).toBe('spend_total');
    expect(turn1!.reply).toContain('21,475');
    expect(turn1!.groundedFallbackUsed).toBe(false);
    // Native history contains user -> model(functionCall) -> user(functionResponse) -> model(text)
    expect(turn1!.nextNativeContents).toHaveLength(4);
    expect(turn1!.nextNativeContents[1].parts[0].type).toBe('functionCall');
    expect(turn1!.nextNativeContents[2].parts[0].type).toBe('functionResponse');

    // Turn 2: Follow-up "What is my biggest spend?" using full multi-turn native history!
    const turn2 = await runLedgerNativeAgentTurn({
      userMessage: 'What is my biggest spend?',
      history: turn1!.nextNativeContents,
      sessionId: 'sess_test_1',
      dataset: SAMPLE_DATASET,
      prevContext: turn1!.nextContext,
    });
    expect(turn2).not.toBeNull();
    expect(turn2!.toolsUsed).toEqual(['getTopOrLowestSpend']);
    expect(turn2!.answer.kind).toBe('superlative');
    expect(turn2!.answer.headline).toContain('Jungle Hut Resort');
    expect(turn2!.answer.headline).toContain('16,000');
    expect(turn2!.reply).toContain('16,000');
    expect(turn2!.groundedFallbackUsed).toBe(false);
    expect(seenSessionIds.every((s) => s === 'sess_test_1')).toBe(true);

    // Clearing chat frees on-device AICore KV session cache
    expect(await deleteOnDeviceAiSessionCache('sess_test_1')).toBe(true);
    expect(deletedSessions).toEqual(['sess_test_1']);
  });

  it('Tier 1 safety net: catches hallucinated tool synthesis, blocks tool-less spend guesses, and degrades cleanly on Nano v2/v3', async () => {
    // Case A: Nano 4 calls tool correctly, then hallucinates wrong number on synthesis -> grounding guard swaps deterministicReply
    setLocalAiProvider({
      id: 'gemini_nano',
      displayName: 'Hallucinating Nano 4',
      getStatus: async () => 'available',
      getCapabilities: async () => ({
        status: 'available',
        modelName: 'gemini-nano-4',
        supportsFunctionCalling: true,
        supportsSystemPrompt: true,
        supportsPrefixCaching: false,
        supportsStructuredOutput: false,
      }),
      prepare: async () => true,
      generateText: async () => null,
      generateChatTurn: async (req) => {
        const lastPart = req.contents[req.contents.length - 1].parts[0];
        if (lastPart.type === 'functionResponse') {
          return {
            text: 'Your biggest spend was ₹99,999.00.',
            functionCalls: [],
          };
        }
        return {
          text: null,
          functionCalls: [
            { id: 'c1', name: 'getTopOrLowestSpend', args: { tripName: 'Masinagudi', direction: 'highest' } },
          ],
        };
      },
    });

    const guarded = await runLedgerNativeAgentTurn({
      userMessage: 'Biggest spend in Masinagudi?',
      history: [],
      sessionId: 's_guard',
      dataset: SAMPLE_DATASET,
      prevContext: EMPTY_CONVERSATION_CONTEXT,
    });
    expect(guarded).not.toBeNull();
    expect(guarded!.groundedFallbackUsed).toBe(true);
    expect(guarded!.reply).toContain('Jungle Hut Resort');
    expect(guarded!.reply).toContain('16,000');
    expect(guarded!.reply).not.toContain('99,999');

    // Case B: Nano 4 skips tool calls on a numeric spend query -> returns null so Tier 2 takes over cleanly
    setLocalAiProvider({
      id: 'gemini_nano',
      displayName: 'Lazy Nano 4',
      getStatus: async () => 'available',
      getCapabilities: async () => ({
        status: 'available',
        modelName: 'gemini-nano-4',
        supportsFunctionCalling: true,
        supportsSystemPrompt: true,
        supportsPrefixCaching: false,
        supportsStructuredOutput: false,
      }),
      prepare: async () => true,
      generateText: async () => null,
      generateChatTurn: async () => ({
        text: 'I think you spent around ₹50,000.',
        functionCalls: [],
      }),
    });

    const skippedTools = await runLedgerNativeAgentTurn({
      userMessage: 'How much did I spend in Masinagudi?',
      history: [],
      sessionId: 's_lazy',
      dataset: SAMPLE_DATASET,
      prevContext: EMPTY_CONVERSATION_CONTEXT,
    });
    expect(skippedTools).toBeNull();

    // Case C: Older Gemini Nano v2/v3 (supportsFunctionCalling=false) -> immediately returns null for Tier 2
    setLocalAiProvider({
      id: 'gemini_nano',
      displayName: 'Nano v3',
      getStatus: async () => 'available',
      getCapabilities: async () => ({
        status: 'available',
        modelName: 'gemini-nano-v3',
        supportsFunctionCalling: false,
        supportsSystemPrompt: false,
        supportsPrefixCaching: false,
        supportsStructuredOutput: false,
      }),
      prepare: async () => true,
      generateText: async () => null,
    });

    const v3Turn = await runLedgerNativeAgentTurn({
      userMessage: 'How much did I spend in Masinagudi?',
      history: [],
      sessionId: 's_v3',
      dataset: SAMPLE_DATASET,
      prevContext: EMPTY_CONVERSATION_CONTEXT,
    });
    expect(v3Turn).toBeNull();
  });
});
