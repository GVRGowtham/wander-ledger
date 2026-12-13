import {
  filterCollidingMapLabels,
  formatHumanDateRange,
  formatHumanMonthYear,
  formatStudioLegBadge,
  formatTerminalBadge,
  getQuickAddExamplesForCurrency,
} from '../services/flightTimingUtils';
import { suggestStopsFromBookings } from '../services/distanceUtils';
import { buildDemoTripsBundle } from '../services/demoTripService';
import { filterOutSampleTripsFromSnapshot } from '../services/driveBackupHelpers';
import { LocalBackupSnapshot } from '../services/cloudSyncMappers';
import { Stay, TransportLeg } from '../types/models';

describe('v0.15.1 Zero-Context UX Polish', () => {
  describe('formatTerminalBadge', () => {
    it('prevents double-T prefix bugs like TT1 and TT2', () => {
      expect(formatTerminalBadge('T1')).toBe('T1');
      expect(formatTerminalBadge('t2A')).toBe('T2A');
      expect(formatTerminalBadge('1')).toBe('T1');
      expect(formatTerminalBadge('Terminal 3')).toBe('T3');
      expect(formatTerminalBadge('  ')).toBeNull();
      expect(formatTerminalBadge(undefined)).toBeNull();
    });
  });

  describe('formatHumanDateRange & formatHumanMonthYear', () => {
    it('formats same-month, cross-month, and cross-year ISO date ranges cleanly', () => {
      expect(formatHumanDateRange('2026-12-12', '2026-12-17')).toBe('Dec 12 – 17');
      expect(formatHumanDateRange('2026-12-12', '2026-12-17', true)).toBe('Dec 12 – 17, 2026');
      expect(formatHumanDateRange('2026-11-28', '2026-12-03')).toBe('Nov 28 – Dec 3');
      expect(formatHumanDateRange('2026-12-29', '2027-01-04')).toBe('Dec 29, 2026 – Jan 4, 2027');
      expect(formatHumanDateRange('2026-12-13', '2026-12-13')).toBe('Dec 13');
    });

    it('formats YYYY-MM-DD into Mon YYYY for Past cards', () => {
      expect(formatHumanMonthYear('2026-11-25')).toBe('Nov 2026');
      expect(formatHumanMonthYear('2026-01-02')).toBe('Jan 2026');
    });
  });

  describe('getQuickAddExamplesForCurrency', () => {
    it('returns USD-native examples without Indian UPI/petrol wording for USD users', () => {
      const usd = getQuickAddExamplesForCurrency('USD');
      expect(usd.placeholder).toContain('$');
      expect(usd.examples.join(' ').toLowerCase()).not.toContain('upi');
      expect(usd.examples.join(' ').toLowerCase()).not.toContain('petrol');
      expect(usd.merchantPlaceholder).not.toContain('Rasta');
    });

    it('returns INR-native examples for INR users and EUR/CHF/GBP/JPY for respective locales', () => {
      expect(getQuickAddExamplesForCurrency('INR').placeholder).toContain('UPI');
      expect(getQuickAddExamplesForCurrency('EUR').placeholder).toContain('EUR');
      expect(getQuickAddExamplesForCurrency('CHF').placeholder).toContain('CHF');
      expect(getQuickAddExamplesForCurrency('GBP').placeholder).toContain('GBP');
      expect(getQuickAddExamplesForCurrency('JPY').placeholder).toContain('JPY');
    });
  });

  describe('formatStudioLegBadge', () => {
    const makeLeg = (mode: TransportLeg['mode']): TransportLeg => ({
      id: `leg_${mode}`,
      tripId: 't1',
      mode,
      title: 'Test Leg',
      origin: 'A',
      destination: 'B',
      startDate: '2026-12-12T08:00',
      createdAt: '2026-12-12T08:00:00Z',
    });

    it('shows 🚗 for pure road trips instead of ✈️', () => {
      expect(formatStudioLegBadge(0, [makeLeg('own_car')])).toBe('🚗 1');
      expect(formatStudioLegBadge(0, [makeLeg('own_car'), makeLeg('rental_car')])).toBe('🚗 2');
    });

    it('shows combined mode badges for multimodal trips', () => {
      expect(formatStudioLegBadge(2, [makeLeg('train'), makeLeg('train')])).toBe('✈️ 2 · 🚆 2');
      expect(formatStudioLegBadge(0, [])).toBe('');
    });
  });

  describe('filterCollidingMapLabels', () => {
    it('suppresses overlapping city labels at world zoom and reveals them when zoomed in', () => {
      const labels = [
        { id: 'zurich', x: 520, y: 145, text: 'Zurich', priority: 2 },
        { id: 'lucerne', x: 522, y: 147, text: 'Lucerne', priority: 3 },
        { id: 'milan', x: 524, y: 151, text: 'Milan', priority: 1 },
        { id: 'blr', x: 715, y: 230, text: 'Bengaluru', priority: 2 },
      ];
      const worldZoomVisible = new Set(
        filterCollidingMapLabels(labels, 1).map((item) => item.id)
      );
      expect(worldZoomVisible.has('lucerne')).toBe(true);
      expect(worldZoomVisible.has('blr')).toBe(true);
      // Zurich & Milan collide with Lucerne at 1x zoom so they are hidden cleanly
      expect(worldZoomVisible.has('zurich')).toBe(false);
      expect(worldZoomVisible.has('milan')).toBe(false);

      // At high zoom (inv = 1/12), coordinates separate enough for all nearby cities to show
      const highZoomVisible = filterCollidingMapLabels(labels, 1 / 12);
      expect(highZoomVisible.length).toBeGreaterThan(worldZoomVisible.size);
    });
  });

  describe('suggestStopsFromBookings street address filtering', () => {
    it('extracts city name without street numbers or postal codes from hotel addresses', () => {
      const stay: Stay = {
        id: 'stay_1',
        tripId: 't1',
        name: 'Hotel Schweizerhof Luzern',
        stayType: 'hotel',
        address: 'Schweizerhofquai 3, 6002 Luzern, Switzerland',
        checkIn: '2026-12-12',
        checkOut: '2026-12-15',
        nights: 3,
        costCash: 540,
        currency: 'CHF',
        homeCost: 540,
        pointsRedeemed: 0,
        createdAt: '2026-12-12T00:00:00Z',
      };
      const stops = suggestStopsFromBookings([], [], [stay], []);
      const cityNames = stops.map((s) => s.cityName);
      expect(cityNames).toEqual(['Luzern']);
      expect(cityNames.some((s) => s.includes('Schweizerhofquai'))).toBe(false);
      expect(cityNames.some((s) => /\d/.test(s))).toBe(false);

      // Should NOT duplicate Luzern when English alias Lucerne is already a Trip Stop
      const deduped = suggestStopsFromBookings([], [], [stay], [
        {
          id: 'stop_lucerne',
          tripId: 't1',
          cityName: 'Lucerne',
          startDate: '2026-12-13',
          endDate: '2026-12-15',
          sortOrder: 0,
          createdAt: '2026-12-12T00:00:00Z',
        },
      ]);
      expect(deduped).toHaveLength(0);
    });
  });

  describe('demoTripService chronology & sample Passport data exclusion from Drive backups', () => {
    it('places Swiss return flight chronologically AFTER the Lucerne -> Milan train', () => {
      const bundle = buildDemoTripsBundle({
        homeCurrency: 'USD',
        todayYmd: '2026-12-13',
      });
      const returnFlight = bundle.flights.find((f) => f.id === 'sample_flt_mxp_blr');
      const milanTrain = bundle.transports.find((t) => t.id === 'sample_trn_ec_milan');
      expect(returnFlight).toBeDefined();
      expect(milanTrain).toBeDefined();
      expect(returnFlight!.departureTime > milanTrain!.startDate).toBe(true);
    });

    it('includes 1 sample Personal Vault doc and 1 sample Loyalty Program and strips both from backups', () => {
      const bundle = buildDemoTripsBundle({
        homeCurrency: 'USD',
        todayYmd: '2026-12-13',
      });
      const personalVault = bundle.vaultDocs.filter((d) => !d.tripId);
      expect(personalVault.length).toBe(1);
      expect(personalVault[0].id.startsWith('sample_')).toBe(true);
      expect(bundle.loyaltyAccounts.length).toBe(1);
      expect(bundle.loyaltyAccounts[0].id.startsWith('sample_')).toBe(true);

      const snapshot: LocalBackupSnapshot = {
        schemaVersion: 2,
        app: "Wanderer's Ledger",
        exportedAt: '2026-12-13T00:00:00Z',
        trips: bundle.trips,
        flights: bundle.flights,
        transports: bundle.transports,
        stops: bundle.stops,
        stays: bundle.stays,
        expenses: bundle.expenses,
        memories: bundle.memories,
        vaultDocuments: [
          ...bundle.vaultDocs,
          {
            id: 'real_vault_passport',
            category: 'passport_id',
            title: 'Real Passport',
            pageUris: [],
            isProtected: true,
            isPinned: true,
            createdAt: '2026-12-13T00:00:00Z',
          },
        ],
        loyaltyAccounts: [
          ...bundle.loyaltyAccounts,
          {
            id: 'real_loyalty_1',
            programName: 'KrisFlyer',
            category: 'airline',
            balance: 12000,
            unitLabel: 'mi',
            updatedAt: '2026-12-13T00:00:00Z',
          },
        ],
        planPlaces: bundle.planPlaces,
        packingItems: bundle.packingItems,
        fxSnapshots: {},
      };

      const cleaned = filterOutSampleTripsFromSnapshot(snapshot);
      expect(cleaned.trips).toHaveLength(0);
      expect(cleaned.vaultDocuments?.map((d) => d.id)).toEqual(['real_vault_passport']);
      expect(cleaned.loyaltyAccounts.map((l) => l.id)).toEqual(['real_loyalty_1']);

      // Also verify stripping works even if sample trips were already deleted
      const orphanSampleSnapshot: LocalBackupSnapshot = {
        ...snapshot,
        trips: [],
      };
      const cleanedOrphan = filterOutSampleTripsFromSnapshot(orphanSampleSnapshot);
      expect(cleanedOrphan.vaultDocuments?.some((d) => d.id.startsWith('sample_'))).toBe(false);
      expect(cleanedOrphan.loyaltyAccounts.some((l) => l.id.startsWith('sample_'))).toBe(false);
    });
  });
});
