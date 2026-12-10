import {
  answerLedgerQuestion,
  parseDeterministicQueryPlan,
  executeLedgerQueryPlan,
  LedgerQueryDataset,
} from '../services/ledgerQueryEngine';
import { EMPTY_CONVERSATION_CONTEXT } from '../services/ledgerChatTypes';
import {
  detectPaymentMethodFromText,
  matchesPaymentMethodFilter,
} from '../services/paymentMethods';
import { parseNaturalExpenseDeterministic } from '../services/quickAddParser';
import {
  buildTripSpendLedger,
  computeTripBurnRate,
} from '../services/spendCurrencyUtils';
import {
  buildTripSpendCsv,
  buildTripSpendReportHtml,
} from '../services/spendExportService';
import { Expense, Stay, TransportLeg, Trip } from '../types/models';

const SAMPLE_TRIP: Trip = {
  id: 'trip_masinagudi',
  ownerId: 'u1',
  title: 'Masinagudi Trip',
  destinationCity: 'Masinagudi',
  destinationCountry: 'India',
  countryCode: 'IN',
  flagEmoji: '🇮🇳',
  startDate: '2026-12-05',
  endDate: '2026-12-09',
  homeCurrency: 'INR',
  budget: 25000,
  vibe: 'tropical',
  isShared: false,
  coTravelers: [],
  lat: 11.5736,
  lng: 76.6478,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
};

const SAMPLE_EXPENSES: Expense[] = [
  {
    id: 'e1',
    tripId: 'trip_masinagudi',
    merchant: 'Rasta Cafe',
    category: 'dining',
    localAmount: 450,
    localCurrency: 'INR',
    homeAmount: 450,
    homeCurrency: 'INR',
    fxRateUsed: 1,
    expenseDate: '2026-12-05',
    paymentMethod: 'UPI',
    notes: 'Coffee & snacks',
    receiptUri: 'file:///receipts/rasta.jpg',
    createdAt: '2026-12-05T10:00:00Z',
  },
  {
    id: 'e2',
    tripId: 'trip_masinagudi',
    merchant: 'IndianOil, Highway',
    category: 'fuel',
    localAmount: 2800,
    localCurrency: 'INR',
    homeAmount: 2800,
    homeCurrency: 'INR',
    fxRateUsed: 1,
    expenseDate: '2026-12-06',
    paymentMethod: 'HDFC Forex',
    createdAt: '2026-12-06T09:00:00Z',
  },
  {
    id: 'e3',
    tripId: 'trip_masinagudi',
    merchant: 'Mudumalai Safari Ticket',
    category: 'activities',
    localAmount: 1200,
    localCurrency: 'INR',
    homeAmount: 1200,
    homeCurrency: 'INR',
    fxRateUsed: 1,
    expenseDate: '2026-12-06',
    paymentMethod: 'Cash',
    createdAt: '2026-12-06T06:00:00Z',
  },
];

const SAMPLE_STAYS: Stay[] = [
  {
    id: 'st1',
    tripId: 'trip_masinagudi',
    name: 'Jungle Hut Resort',
    stayType: 'resort',
    checkIn: '2026-12-05',
    checkOut: '2026-12-07',
    nights: 2,
    costCash: 12000,
    currency: 'INR',
    homeCost: 12000,
    paymentMethod: 'HDFC Forex',
    pointsRedeemed: 0,
    createdAt: '2026-12-01T12:00:00Z',
  },
];

const SAMPLE_TRANSPORTS: TransportLeg[] = [
  {
    id: 'tr1',
    tripId: 'trip_masinagudi',
    mode: 'rental_car',
    title: 'Zoomcar Swift',
    origin: 'Bengaluru',
    destination: 'Masinagudi',
    startDate: '2026-12-05',
    costAmount: 3500,
    currency: 'INR',
    homeCost: 3500,
    paymentMethod: 'UPI',
    createdAt: '2026-12-04T12:00:00Z',
  },
];

describe('v0.10.0 Quick Add, Payment Methods, Burn Rate & Spend Export', () => {
  it('parses natural-language expenses with amount, currency, merchant, category, date, and custom payment methods', () => {
    const r1 = parseNaturalExpenseDeterministic(
      '450 coffee and snacks at Rasta Cafe paid via UPI',
      {
        defaultCurrency: 'INR',
        todayYmd: '2026-12-10',
      }
    );
    expect(r1.amount).toBe(450);
    expect(r1.currency).toBe('INR');
    expect(r1.merchant).toBe('Rasta Cafe');
    expect(r1.category).toBe('dining');
    expect(r1.paymentMethod).toBe('UPI');
    expect(r1.date).toBe('2026-12-10');
    expect(r1.notes?.toLowerCase()).toContain('coffee');

    const r2 = parseNaturalExpenseDeterministic(
      '32 CHF Zurich train ticket yesterday on HDFC Forex',
      {
        defaultCurrency: 'INR',
        customPaymentMethods: ['HDFC Forex', 'Amex'],
        todayYmd: '2026-12-10',
      }
    );
    expect(r2.amount).toBe(32);
    expect(r2.currency).toBe('CHF');
    expect(r2.category).toBe('transit');
    expect(r2.paymentMethod).toBe('HDFC Forex');
    expect(r2.date).toBe('2026-12-09');

    const r3 = parseNaturalExpenseDeterministic(
      'Filled 2.5k petrol on 8 Dec by cash',
      {
        defaultCurrency: 'INR',
        todayYmd: '2026-12-10',
      }
    );
    expect(r3.amount).toBe(2500);
    expect(r3.category).toBe('fuel');
    expect(r3.paymentMethod).toBe('Cash');
    expect(r3.date).toBe('2026-12-08');
  });

  it('detects payment methods from OCR text and supports flexible payment filters', () => {
    expect(detectPaymentMethodFromText('TOTAL RS 450 PAID VIA GPAY UPI')).toBe('UPI');
    expect(detectPaymentMethodFromText('VISA CONTACTLESS SALE 24.50 EUR')).toBe('Card');
    expect(detectPaymentMethodFromText('CASH TENDERED 1000 CHANGE 200')).toBe('Cash');
    expect(
      detectPaymentMethodFromText('Paid on HDFC Forex card', ['HDFC Forex'])
    ).toBe('HDFC Forex');

    expect(matchesPaymentMethodFilter('HDFC Forex', 'Card')).toBe(true);
    expect(matchesPaymentMethodFilter('HDFC Forex', 'Forex')).toBe(true);
    expect(matchesPaymentMethodFilter('Cash', 'Card')).toBe(false);
    expect(matchesPaymentMethodFilter('UPI', 'Card')).toBe(false);
  });

  it('computes daily burn rate and budget pacing accurately across active, over-budget, and past trips', () => {
    // Active 5-day trip on day 2 (2026-12-06): 8,000 spent of 25,000 budget -> 4,000/day avg, 3 days left, 5,666.67/day left
    const active = computeTripBurnRate({
      startDate: '2026-12-05',
      endDate: '2026-12-09',
      totalSpentPreferred: 8000,
      budgetPreferred: 25000,
      todayYmd: '2026-12-06',
    });
    expect(active.isActiveTrip).toBe(true);
    expect(active.totalDays).toBe(5);
    expect(active.elapsedDays).toBe(2);
    expect(active.remainingDays).toBe(3);
    expect(active.avgPerDay).toBe(4000);
    expect(active.remainingPerDay).toBeCloseTo(5666.67, 1);
    expect(active.isOverBudget).toBe(false);

    // Over-budget active trip
    const over = computeTripBurnRate({
      startDate: '2026-12-05',
      endDate: '2026-12-09',
      totalSpentPreferred: 28000,
      budgetPreferred: 25000,
      todayYmd: '2026-12-07',
    });
    expect(over.isOverBudget).toBe(true);
    expect(over.remainingPerDay).toBeNull();
    expect(over.remainingBudget).toBe(-3000);

    // Completed trip without budget divides across full 5-day duration
    const past = computeTripBurnRate({
      startDate: '2026-12-05',
      endDate: '2026-12-09',
      totalSpentPreferred: 15000,
      budgetPreferred: 0,
      todayYmd: '2026-12-20',
    });
    expect(past.isActiveTrip).toBe(false);
    expect(past.avgPerDay).toBe(3000);
  });

  it('generates UTF-8 BOM CSV and itemized Expense Report HTML with category, payment method, and optional receipts', () => {
    const ledger = buildTripSpendLedger({
      expenses: SAMPLE_EXPENSES,
      transports: SAMPLE_TRANSPORTS,
      stays: SAMPLE_STAYS,
      preferredCurrency: 'INR',
      fxRates: { USD: 1, INR: 84 },
    });

    expect(ledger.totalSpentPreferred).toBe(19950);
    expect(ledger.paymentMethodTotals['HDFC Forex']).toBe(14800);
    expect(ledger.paymentMethodTotals['UPI']).toBe(3950);
    expect(ledger.paymentMethodTotals['Cash']).toBe(1200);

    const csv = buildTripSpendCsv(SAMPLE_TRIP, ledger);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('Payment Method');
    // Comma inside merchant name "IndianOil, Highway" must be RFC-4180 quoted
    expect(csv).toContain('"IndianOil, Highway"');
    expect(csv).toContain('HDFC Forex');
    expect(csv).toContain('Jungle Hut Resort');
    expect(csv).toContain('Zoomcar Swift');

    const burn = computeTripBurnRate({
      startDate: SAMPLE_TRIP.startDate,
      endDate: SAMPLE_TRIP.endDate,
      totalSpentPreferred: ledger.totalSpentPreferred,
      budgetPreferred: SAMPLE_TRIP.budget,
      todayYmd: '2026-12-10',
    });

    const htmlNoReceipts = buildTripSpendReportHtml(SAMPLE_TRIP, ledger, burn, {
      includeReceipts: false,
    });
    expect(htmlNoReceipts).toContain('By Payment Method');
    expect(htmlNoReceipts).toContain('HDFC Forex');
    expect(htmlNoReceipts).not.toContain('Receipt Appendix');

    const htmlWithReceipts = buildTripSpendReportHtml(SAMPLE_TRIP, ledger, burn, {
      includeReceipts: true,
      receiptDataUris: { e1: 'data:image/jpeg;base64,AAAA' },
    });
    expect(htmlWithReceipts).toContain('Receipt Appendix (1)');
    expect(htmlWithReceipts).toContain('data:image/jpeg;base64,AAAA');
  });

  it('answers Ask My Ledger payment-method filter and payment-breakdown queries accurately across expenses, stays, and transports', () => {
    const dataset: LedgerQueryDataset = {
      trips: [SAMPLE_TRIP],
      expenses: SAMPLE_EXPENSES,
      flights: [],
      transports: SAMPLE_TRANSPORTS,
      stops: [],
      stays: SAMPLE_STAYS,
      memories: [],
      homeCurrency: 'INR',
      fxRates: { USD: 1, INR: 84 },
      distanceUnit: 'km',
    };

    // 1. Specific payment method query ("How much did I spend on UPI?") -> 450 + 3500 = 3,950
    const upiPlan = parseDeterministicQueryPlan(
      'How much did I spend on UPI?',
      dataset,
      EMPTY_CONVERSATION_CONTEXT
    );
    expect(upiPlan.paymentMethod).toBe('UPI');
    expect(upiPlan.intent).toBe('spend_total');
    const upiRes = executeLedgerQueryPlan(upiPlan, dataset, 'How much did I spend on UPI?');
    expect(upiRes.answer.headline).toContain('3,950');
    expect(upiRes.appliedFilterTags.some((t) => t.includes('UPI'))).toBe(true);

    // 2. Custom card query ("How much on HDFC Forex?") -> 2800 (fuel) + 12000 (stay) = 14,800
    const forexAns = answerLedgerQuestion('How much did I spend on HDFC Forex?', dataset);
    expect(forexAns.headline).toContain('14,800');

    // 3. Payment breakdown query ("UPI vs Cash")
    const breakdownPlan = parseDeterministicQueryPlan(
      'Show my payment method breakdown',
      dataset,
      EMPTY_CONVERSATION_CONTEXT
    );
    expect(breakdownPlan.intent).toBe('payment_breakdown');
    const breakdownRes = executeLedgerQueryPlan(
      breakdownPlan,
      dataset,
      'Show my payment method breakdown'
    );
    expect(breakdownRes.deterministicReply).toContain('HDFC Forex');
    expect(breakdownRes.deterministicReply).toContain('UPI');
    expect(breakdownRes.deterministicReply).toContain('Cash');
  });
});
