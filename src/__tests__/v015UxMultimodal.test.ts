import {
  computeArrivalDayOffset,
  computeLayoverInfo,
  computeSmartDefaultTripTab,
  computeSplitShare,
  estimateUtcOffsetLabelFromLng,
  formatCompactQuickChip,
  formatDayOffsetBadge,
  getDefaultFxAmountForCurrency,
  getQuickAmountsForCurrency,
  resolveQuickAddDefaultDate,
} from '../services/flightTimingUtils';
import { buildManualFlight } from '../services/manualFlightBuilder';
import {
  computeRoadTripStats,
  gallonsToLiters,
  litersToGallons,
} from '../services/multimodalService';
import { Flight, TransportLeg } from '../types/models';

function makeFlight(overrides: Partial<Flight> = {}): Flight {
  return {
    id: 'flt_1',
    tripId: 'trip_1',
    airlineCode: 'EK',
    airlineName: 'Emirates',
    flightNumber: 'EK 569',
    originIata: 'BLR',
    originCity: 'Bengaluru',
    destIata: 'DXB',
    destCity: 'Dubai',
    departureTime: '2026-12-10T04:30:00',
    arrivalTime: '2026-12-10T07:15:00',
    durationMinutes: 255,
    status: 'scheduled',
    distanceMiles: 1680,
    milesEarned: 1680,
    enrichedOnline: false,
    createdAt: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

describe('v0.15.0 UX & Multi-Modal Utilities', () => {
  describe('Flight Timezones, Overnight Offsets & Layovers (Change 12a)', () => {
    it('estimates UTC offset labels cleanly from longitude', () => {
      expect(estimateUtcOffsetLabelFromLng(77.7)).toBe('UTC+5');
      expect(estimateUtcOffsetLabelFromLng(-73.78)).toBe('UTC-5');
      expect(estimateUtcOffsetLabelFromLng(0.0)).toBe('UTC+0');
      expect(estimateUtcOffsetLabelFromLng(undefined)).toBeUndefined();
    });

    it('detects overnight +1d and +2d arrival day offsets', () => {
      expect(computeArrivalDayOffset('2026-12-10T08:00:00', '2026-12-10T11:30:00')).toBe(0);
      expect(computeArrivalDayOffset('2026-12-10T23:30:00', '2026-12-11T06:45:00')).toBe(1);
      expect(computeArrivalDayOffset('2026-12-10T22:00:00', '2026-12-12T05:10:00')).toBe(2);
      expect(formatDayOffsetBadge(0)).toBeNull();
      expect(formatDayOffsetBadge(1)).toBe('+1d');
      expect(formatDayOffsetBadge(2)).toBe('+2d');
    });

    it('computes connecting layover duration and flags tight connections (<75m)', () => {
      const leg1 = makeFlight({
        originIata: 'BLR',
        destIata: 'DXB',
        departureTime: '2026-12-10T04:30:00',
        arrivalTime: '2026-12-10T07:15:00',
      });
      const leg2Comfortable = makeFlight({
        id: 'flt_2',
        originIata: 'DXB',
        destIata: 'ZRH',
        departureTime: '2026-12-10T09:30:00',
        arrivalTime: '2026-12-10T13:20:00',
      });
      const comfortable = computeLayoverInfo(leg1, leg2Comfortable);
      expect(comfortable).not.toBeNull();
      expect(comfortable?.hubIata).toBe('DXB');
      expect(comfortable?.minutes).toBe(135);
      expect(comfortable?.label).toContain('2h 15m');
      expect(comfortable?.severity).toBe('ok');

      const leg2Tight = makeFlight({
        id: 'flt_3',
        originIata: 'DXB',
        destIata: 'ZRH',
        departureTime: '2026-12-10T08:00:00',
        arrivalTime: '2026-12-10T11:50:00',
      });
      const tight = computeLayoverInfo(leg1, leg2Tight);
      expect(tight?.minutes).toBe(45);
      expect(tight?.label).toContain('45m');
      expect(tight?.severity).toBe('tight');

      // Mismatched airports -> no layover
      const mismatched = makeFlight({
        id: 'flt_4',
        originIata: 'AUH',
        destIata: 'ZRH',
        departureTime: '2026-12-10T09:30:00',
      });
      expect(computeLayoverInfo(leg1, mismatched)).toBeNull();
    });

    it('applies arrivalDayOffset and populates originTz/destTz in buildManualFlight', () => {
      const f = buildManualFlight({
        tripId: 'trip_1',
        flightNumber: 'SQ 503',
        originInput: 'BLR',
        destInput: 'SIN',
        flightDate: '2026-12-15',
        departureTimeHm: '23:10',
        arrivalTimeHm: '06:05',
        arrivalDayOffset: 1,
      });
      expect(f.departureTime).toBe('2026-12-15T23:10:00');
      expect(f.arrivalTime).toBe('2026-12-16T06:05:00');
      expect(f.originTz).toBeTruthy();
      expect(f.destTz).toBeTruthy();
      expect(computeArrivalDayOffset(f.departureTime, f.arrivalTime)).toBe(1);
    });
  });

  describe('Currency-Scaled Pocket FX Chips (Change 11)', () => {
    it('scales quick amount chips by currency denomination', () => {
      expect(getQuickAmountsForCurrency('VND')).toEqual([50000, 100000, 250000, 500000, 1000000]);
      expect(getQuickAmountsForCurrency('JPY')).toEqual([100, 500, 1000, 5000, 10000]);
      expect(getQuickAmountsForCurrency('INR')).toEqual([100, 500, 1000, 5000, 10000]);
      expect(getQuickAmountsForCurrency('USD')).toEqual([10, 25, 50, 100, 500]);
      expect(getDefaultFxAmountForCurrency('JPY')).toBe('1000');
      expect(getDefaultFxAmountForCurrency('VND')).toBe('100000');
      expect(getDefaultFxAmountForCurrency('EUR')).toBe('50');
    });

    it('formats compact quick chips cleanly', () => {
      expect(formatCompactQuickChip(50000)).toBe('50k');
      expect(formatCompactQuickChip(1000000)).toBe('1M');
      expect(formatCompactQuickChip(500)).toBe('500');
    });
  });

  describe('Smart Default Trip Tab & QuickAdd Default Date (Changes 4 & 7)', () => {
    it('picks smart default tab by trip lifecycle status', () => {
      expect(computeSmartDefaultTripTab('upcoming')).toBe('plan');
      expect(computeSmartDefaultTripTab('active')).toBe('bookings');
      expect(computeSmartDefaultTripTab('past')).toBe('memories');
    });

    it('resolves QuickAdd defaultDate for active, past, and upcoming trips', () => {
      const today = '2026-12-12';
      expect(
        resolveQuickAddDefaultDate({ startDate: '2026-12-10', endDate: '2026-12-15' }, today)
      ).toBe('2026-12-12');
      expect(
        resolveQuickAddDefaultDate({ startDate: '2026-10-01', endDate: '2026-10-05' }, today)
      ).toBe('2026-10-05');
      expect(
        resolveQuickAddDefaultDate({ startDate: '2027-01-10', endDate: '2027-01-18' }, today)
      ).toBe('2027-01-10');
      expect(resolveQuickAddDefaultDate(null, today)).toBe('2026-12-12');
    });
  });

  describe('Offline Solo Split Bill / My Share (Change 12b)', () => {
    it('computes personal share and stores total metadata when split > 1', () => {
      const solo = computeSplitShare(1200, 1);
      expect(solo.myShareLocal).toBe(1200);
      expect(solo.splitWays).toBeUndefined();
      expect(solo.billTotalLocal).toBeUndefined();

      const split2 = computeSplitShare(2000, 2);
      expect(split2.myShareLocal).toBe(1000);
      expect(split2.splitWays).toBe(2);
      expect(split2.billTotalLocal).toBe(2000);

      const split3 = computeSplitShare(1000, 3);
      expect(split3.myShareLocal).toBe(333.33);
      expect(split3.splitWays).toBe(3);
      expect(split3.billTotalLocal).toBe(1000);
    });
  });

  describe('Road Trip Unit Consistency — km/L vs MPG & gal (Change 8)', () => {
    it('converts liters <-> gallons and reports MPG & gal when distanceUnit is mi', () => {
      expect(litersToGallons(37.8541)).toBeCloseTo(10, 1);
      expect(gallonsToLiters(10)).toBeCloseTo(37.85, 1);

      const carLeg: TransportLeg = {
        id: 'trn_car',
        tripId: 'trip_1',
        mode: 'own_car',
        title: 'Pacific Coast Drive',
        origin: 'SF',
        destination: 'LA',
        startDate: '2026-12-01',
        distanceKm: 600,
        fuelLiters: 40,
        createdAt: '2026-12-01T00:00:00Z',
      };

      const kmStats = computeRoadTripStats({
        transports: [carLeg],
        expenses: [],
        preferredCurrency: 'INR',
        distanceUnit: 'km',
      });
      expect(kmStats.kmPerLiter).toBe(15);
      expect(kmStats.efficiencyDisplay).toBe('15 km/L');
      expect(kmStats.fuelUnitLabel).toBe('L');
      expect(kmStats.totalFuelDisplay).toBe(40);

      const miStats = computeRoadTripStats({
        transports: [carLeg],
        expenses: [],
        preferredCurrency: 'USD',
        distanceUnit: 'mi',
      });
      expect(miStats.mpg).toBeCloseTo(35.3, 1);
      expect(miStats.efficiencyDisplay).toBe('35.3 MPG');
      expect(miStats.fuelUnitLabel).toBe('gal');
      expect(miStats.totalFuelDisplay).toBeCloseTo(10.6, 1);
    });
  });
});
