import { DEFAULT_USD_RATES } from '../services/fxService';
import {
  executeLedgerAgentToolCall,
  LEDGER_AGENT_TOOL_DECLARATIONS,
  runNativeToolCallingAgentTurn,
} from '../services/ledgerAgentTools';
import { EMPTY_CONVERSATION_CONTEXT } from '../services/ledgerChatTypes';
import {
  parseDeterministicWriteAction,
  parseIncompleteWritePrompt,
} from '../services/ledgerExtendedService';
import {
  executeLedgerQueryPlan,
  LedgerQueryDataset,
  parseDeterministicQueryPlan,
} from '../services/ledgerQueryEngine';
import {
  isReplyGroundedInAnswer,
  isReplyGroundedInTurnAnswers,
} from '../services/localAiService';
import { Trip } from '../types/models';

function makeTrip(overrides: Partial<Trip> & { id: string; title: string }): Trip {
  return {
    ownerId: 'u_1',
    destinationCity: overrides.title.replace(/\s+trip$/i, ''),
    destinationCountry: 'India',
    countryCode: 'IN',
    flagEmoji: '🇮🇳',
    startDate: '2026-12-06',
    endDate: '2026-12-09',
    homeCurrency: 'INR',
    budget: 0,
    vibe: 'alpine',
    isShared: false,
    coTravelers: [],
    lat: 11.57,
    lng: 76.64,
    createdAt: '2026-12-06T00:00:00Z',
    updatedAt: '2026-12-06T00:00:00Z',
    ...overrides,
  };
}

function makeDataset(): LedgerQueryDataset {
  const masinagudi = makeTrip({
    id: 'trip_masi',
    title: 'Masinagudi Trip',
    destinationCity: 'Masinagudi',
    startDate: '2026-12-06',
    endDate: '2026-12-09',
  });
  const coorg = makeTrip({
    id: 'trip_coorg',
    title: 'Coorg Trip',
    destinationCity: 'Coorg',
    startDate: '2026-11-10',
    endDate: '2026-11-12',
  });

  return {
    trips: [masinagudi, coorg],
    expenses: [
      {
        id: 'e1',
        tripId: 'trip_masi',
        merchant: 'Wild Resort',
        category: 'lodging',
        localAmount: 12000,
        localCurrency: 'INR',
        homeAmount: 12000,
        homeCurrency: 'INR',
        fxRateUsed: 1,
        expenseDate: '2026-12-06',
        paymentMethod: 'Card',
        createdAt: '2026-12-06T00:00:00Z',
      },
      {
        id: 'e2',
        tripId: 'trip_masi',
        merchant: 'Fuel Station',
        category: 'fuel',
        localAmount: 4125,
        localCurrency: 'INR',
        homeAmount: 4125,
        homeCurrency: 'INR',
        fxRateUsed: 1,
        expenseDate: '2026-12-06',
        paymentMethod: 'UPI',
        createdAt: '2026-12-06T00:00:00Z',
      },
      {
        id: 'e3',
        tripId: 'trip_coorg',
        merchant: 'Coffee Estate Stay',
        category: 'lodging',
        localAmount: 9000,
        localCurrency: 'INR',
        homeAmount: 9000,
        homeCurrency: 'INR',
        fxRateUsed: 1,
        expenseDate: '2026-11-10',
        paymentMethod: 'UPI',
        createdAt: '2026-11-10T00:00:00Z',
      },
    ],
    flights: [],
    transports: [
      {
        id: 'tr1',
        tripId: 'trip_masi',
        mode: 'own_car',
        title: 'Bengaluru to Masinagudi',
        origin: 'Bengaluru',
        destination: 'Masinagudi',
        startDate: '2026-12-06',
        odometerStart: 10000,
        odometerEnd: 10540,
        distanceKm: 540,
        fuelLiters: 36,
        createdAt: '2026-12-06T00:00:00Z',
      },
    ],
    stops: [],
    stays: [],
    memories: [
      {
        id: 'm1',
        tripId: 'trip_masi',
        title: 'Morning Safari',
        note: 'Spotted elephants right by the stream!',
        moodSticker: '🐘',
        isHighlight: true,
        capturedAt: '2026-12-07T07:00:00Z',
        createdAt: '2026-12-07T07:00:00Z',
      },
    ],
    planPlaces: [
      {
        id: 'pl1',
        tripId: 'trip_masi',
        title: 'Deer Park',
        category: 'sight',
        dayNumber: 2,
        timeHint: 'Morning',
        visited: false,
        sortOrder: 0,
        createdAt: '2026-12-06T00:00:00Z',
      },
    ],
    packingItems: [
      {
        id: 'pk1',
        tripId: 'trip_masi',
        label: 'Power Bank',
        category: 'tech',
        packed: false,
        quantity: 1,
        sortOrder: 0,
        createdAt: '2026-12-06T00:00:00Z',
      },
      {
        id: 'pk2',
        tripId: 'trip_masi',
        label: 'Passport',
        category: 'documents',
        packed: true,
        quantity: 1,
        sortOrder: 1,
        createdAt: '2026-12-06T00:00:00Z',
      },
    ],
    vaultDocs: [
      {
        id: 'vd1',
        category: 'passport_id',
        title: 'Indian Passport',
        referenceCode: 'Z1234567',
        expiryDate: '2027-02-15',
        pageUris: [],
        isProtected: true,
        isPinned: true,
        createdAt: '2026-01-01T00:00:00Z',
      },
    ],
    fxRates: DEFAULT_USD_RATES,
    homeCurrency: 'INR',
    distanceUnit: 'km',
  };
}

describe('Ask My Ledger 2.0 — Full-Trip Intelligence & Conversational Actions', () => {
  test('declares 11 focused tools including compareTrips, getTripPlanPackingAndVault, convertCurrency, performTripAction', () => {
    const names = LEDGER_AGENT_TOOL_DECLARATIONS.map((t) => t.name);
    expect(names).toHaveLength(11);
    expect(names).toContain('compareTrips');
    expect(names).toContain('getTripPlanPackingAndVault');
    expect(names).toContain('convertCurrency');
    expect(names).toContain('performTripAction');
  });

  test('pairs scoped Masinagudi Trip with Coorg on "compare against Coorg spends"', () => {
    const dataset = makeDataset();
    const plan = parseDeterministicQueryPlan(
      'compare against coorg spends',
      dataset,
      EMPTY_CONVERSATION_CONTEXT,
      'trip_masi'
    );
    expect(plan.intent).toBe('trip_compare');
    expect(plan.tripIds).toEqual(['trip_masi', 'trip_coorg']);

    const exec = executeLedgerQueryPlan(plan, dataset, 'compare against coorg spends');
    expect(exec.answer.kind).toBe('compare');
    expect(exec.answer.comparison).toHaveLength(2);
    expect(exec.answer.comparison?.[0].totalSpentHome).toBe(16125);
    expect(exec.answer.comparison?.[1].totalSpentHome).toBe(9000);
  });

  test('native compareTrips tool & multi-tool grounding guard accept comparison with computed diff', async () => {
    const dataset = makeDataset();
    const res = executeLedgerAgentToolCall(
      { name: 'compareTrips', args: { secondTripName: 'Coorg' } },
      dataset,
      EMPTY_CONVERSATION_CONTEXT,
      'trip_masi',
      'compare against Coorg'
    );
    expect(res.execution.answer.kind).toBe('compare');
    expect(res.execution.answer.comparison).toHaveLength(2);

    // Verify grounding accepts Masinagudi (₹16,125), Coorg (₹9,000), AND their difference (₹7,125)
    const naturalComparison =
      'You spent ₹16,125 on Masinagudi Trip vs ₹9,000 on Coorg Trip — a difference of ₹7,125.';
    expect(isReplyGroundedInTurnAnswers(naturalComparison, [res.execution.answer])).toBe(true);

    // Also test a 2-hop tool call (getSpendTotal x2) in runNativeToolCallingAgentTurn
    let hop = 0;
    const turn = await runNativeToolCallingAgentTurn({
      userMessage: 'compare masinagudi against coorg',
      history: [],
      sessionId: 'sess_cmp',
      dataset,
      prevContext: EMPTY_CONVERSATION_CONTEXT,
      scopedTripId: 'trip_masi',
      callNativeTurn: async () => {
        hop++;
        if (hop === 1) {
          return {
            text: null,
            functionCalls: [
              { id: 'c1', name: 'getSpendTotal', args: { tripName: 'Masinagudi' } },
              { id: 'c2', name: 'getSpendTotal', args: { tripName: 'Coorg' } },
            ],
          };
        }
        return { text: naturalComparison, functionCalls: [] };
      },
      verifyGrounded: isReplyGroundedInAnswer,
      verifyGroundedTurn: isReplyGroundedInTurnAnswers,
    });
    expect(turn?.groundedFallbackUsed).toBe(false);
    expect(turn?.reply).toBe(naturalComparison);
  });

  test('answers Plan Places, Packing, Road Telemetry, Vault Metadata, Offline FX, and Spend-Free Captions', () => {
    const dataset = makeDataset();

    // 1. Places
    const plPlan = parseDeterministicQueryPlan("What's my plan for Day 2?", dataset, EMPTY_CONVERSATION_CONTEXT, 'trip_masi');
    expect(plPlan.intent).toBe('plan_places');
    const plExec = executeLedgerQueryPlan(plPlan, dataset, "What's my plan for Day 2?");
    expect(plExec.answer.matchedPlaces).toHaveLength(1);
    expect(decodeURIComponent(plExec.answer.matchedPlaces![0].mapsUrl)).toContain('Deer Park, Masinagudi, India');

    // 2. Packing
    const pkPlan = parseDeterministicQueryPlan("What's left to pack?", dataset, EMPTY_CONVERSATION_CONTEXT, 'trip_masi');
    expect(pkPlan.intent).toBe('packing_status');
    const pkExec = executeLedgerQueryPlan(pkPlan, dataset, "What's left to pack?");
    expect(pkExec.answer.matchedPacking?.map((p) => p.item.label)).toEqual(['Power Bank']);

    // 3. Road Trip Telemetry
    const rdPlan = parseDeterministicQueryPlan('Road trip km & cost per km', dataset, EMPTY_CONVERSATION_CONTEXT, 'trip_masi');
    expect(rdPlan.intent).toBe('transport_telemetry');
    const rdExec = executeLedgerQueryPlan(rdPlan, dataset, 'Road trip km & cost per km');
    expect(rdExec.deterministicReply).toContain('540 km');
    expect(rdExec.deterministicReply).toContain('15 km/L');

    // 4. Vault Metadata (never exposes locked file URI)
    const vPlan = parseDeterministicQueryPlan('When does my passport expire?', dataset, EMPTY_CONVERSATION_CONTEXT, 'trip_masi');
    expect(vPlan.intent).toBe('vault_info');
    const vExec = executeLedgerQueryPlan(vPlan, dataset, 'When does my passport expire?');
    expect(vExec.answer.matchedVaultDocs?.[0].doc.referenceCode).toBe('Z1234567');
    expect(vExec.deterministicReply).toContain('2027-02-15');

    // 5. Offline FX
    const fxPlan = parseDeterministicQueryPlan('Convert 45 CHF to INR', dataset, EMPTY_CONVERSATION_CONTEXT);
    expect(fxPlan.intent).toBe('fx_convert');
    const fxExec = executeLedgerQueryPlan(fxPlan, dataset, 'Convert 45 CHF to INR');
    expect(fxExec.answer.fxConversion?.from).toBe('CHF');
    expect(fxExec.answer.fxConversion?.to).toBe('INR');
    expect(fxExec.answer.fxConversion?.converted).toBeGreaterThan(4000);

    // 6. Spend-Free Caption
    const capPlan = parseDeterministicQueryPlan('Write an Instagram caption for Masinagudi', dataset, EMPTY_CONVERSATION_CONTEXT, 'trip_masi');
    expect(capPlan.intent).toBe('trip_caption');
    const capExec = executeLedgerQueryPlan(capPlan, dataset, 'Write an Instagram caption for Masinagudi');
    expect(capExec.deterministicReply).toContain('540 km');
    expect(capExec.deterministicReply).not.toMatch(/₹|16,125|12,000/);
  });

  test('parses conversational write actions cleanly (expense draft, pin place, add & check packing)', () => {
    const dataset = makeDataset();

    const expWrite = parseDeterministicWriteAction(
      'Add ₹650 dinner at Empire on UPI',
      dataset,
      EMPTY_CONVERSATION_CONTEXT,
      'trip_masi'
    );
    expect(expWrite?.action).toBe('add_expense');
    expect(expWrite?.amount).toBe(650);
    expect(expWrite?.currency).toBe('INR');
    expect(expWrite?.expenseCategory).toBe('dining');

    const placeWrite = parseDeterministicWriteAction(
      'Add Deer Park to Day 2 morning',
      dataset,
      EMPTY_CONVERSATION_CONTEXT,
      'trip_masi'
    );
    expect(placeWrite?.action).toBe('add_place');
    expect(placeWrite?.placeTitle).toBe('Deer Park');
    expect(placeWrite?.dayNumber).toBe(2);
    expect(placeWrite?.timeHint).toBe('morning');

    const packAdd = parseDeterministicWriteAction(
      'Add raincoat, torch and power bank to my packing list',
      dataset,
      EMPTY_CONVERSATION_CONTEXT,
      'trip_masi'
    );
    expect(packAdd?.action).toBe('add_packing');
    expect(packAdd?.packingItems).toEqual(['raincoat', 'torch', 'power bank']);

    const packCheck = parseDeterministicWriteAction(
      'Mark passport and charger as packed',
      dataset,
      EMPTY_CONVERSATION_CONTEXT,
      'trip_masi'
    );
    expect(packCheck?.action).toBe('check_packing');
    expect(packCheck?.packingItems).toEqual(['passport', 'charger']);
  });

  test('asks for details on "Can I add a new expense to Masinagudi Trip?" and blocks hallucinated Nano write args', () => {
    const dataset = makeDataset();

    // 1) Fast-path incomplete prompt detector catches detail-less expense question cleanly
    const prompt = parseIncompleteWritePrompt(
      'Can I add a new expense to Masinagudi Trip?',
      dataset,
      EMPTY_CONVERSATION_CONTEXT,
      'trip_masi'
    );
    expect(prompt).not.toBeNull();
    expect(prompt?.reply).toContain('Masinagudi Trip');
    expect(prompt?.reply.toLowerCase()).toContain('amount');

    // 2) Even if Gemini Nano 4 eagerly fabricates ₹500 at Local Cafe, performTripAction rejects it!
    const hallucinatedRes = executeLedgerAgentToolCall(
      {
        name: 'performTripAction',
        args: {
          action: 'add_expense',
          tripName: 'Masinagudi Trip',
          amount: 500,
          merchant: 'Local Cafe',
          category: 'dining',
        },
      },
      dataset,
      EMPTY_CONVERSATION_CONTEXT,
      'trip_masi',
      'Can I add a new expense to Masinagudi Trip?'
    );
    expect(hallucinatedRes.writeIntent).toBeUndefined();
    expect(hallucinatedRes.toolResponse.status).toBe('needs_details');

    // 3) Conversational "I wanna add 1500 for petrol" parses cleanly as Petrol (Fuel & Tolls)
    const petrolWrite = parseDeterministicWriteAction(
      'I wanna add 1500 for petrol',
      dataset,
      EMPTY_CONVERSATION_CONTEXT,
      'trip_masi'
    );
    expect(petrolWrite?.action).toBe('add_expense');
    expect(petrolWrite?.amount).toBe(1500);
    expect(petrolWrite?.merchant).toBe('Petrol');
    expect(petrolWrite?.expenseCategory).toBe('fuel');

    // 4) If Nano passes grounded amount 1500 but hallucinates merchant "Local Cafe", guard replaces it with "Petrol"
    const groundedRes = executeLedgerAgentToolCall(
      {
        name: 'performTripAction',
        args: {
          action: 'add_expense',
          tripName: 'Masinagudi Trip',
          amount: 1500,
          merchant: 'Local Cafe',
          category: 'fuel',
        },
      },
      dataset,
      EMPTY_CONVERSATION_CONTEXT,
      'trip_masi',
      'I wanna add 1500 for petrol'
    );
    expect(groundedRes.writeIntent?.amount).toBe(1500);
    expect(groundedRes.writeIntent?.merchant).toBe('Petrol');
    expect(groundedRes.writeIntent?.expenseCategory).toBe('fuel');
  });
});
