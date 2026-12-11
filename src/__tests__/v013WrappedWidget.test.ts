import {
  computeTravelWrappedStats,
  generateWrappedShareCaption,
  getAvailableWrappedYears,
} from '../services/wrappedService';
import {
  buildTravelWidgetPayload,
  parseWidgetDeepLink,
  syncTravelWidgetFromState,
} from '../services/widgetSyncService';
import {
  Flight,
  Memory,
  Stay,
  TransportLeg,
  Trip,
  TripPlanPlace,
  TripStop,
  VaultDocument,
} from '../types/models';

const makeTrip = (overrides: Partial<Trip>): Trip => ({
  id: 'trip_1',
  ownerId: 'u1',
  title: 'Swiss Alps Rail',
  destinationCity: 'Zurich',
  destinationCountry: 'Switzerland',
  countryCode: 'CH',
  flagEmoji: '🇨🇭',
  startDate: '2026-06-10',
  endDate: '2026-06-15',
  homeCurrency: 'INR',
  budget: 456789, // Sentinel spend value — must NEVER leak into Wrapped
  vibe: 'alpine',
  isShared: false,
  coTravelers: [],
  lat: 47.3769,
  lng: 8.5417,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...overrides,
});

const makeFlight = (overrides: Partial<Flight>): Flight => ({
  id: 'fl_1',
  tripId: 'trip_1',
  airlineCode: 'LX',
  airlineName: 'SWISS',
  flightNumber: 'LX 1628',
  originIata: 'BLR',
  originCity: 'Bengaluru',
  destIata: 'ZRH',
  destCity: 'Zurich',
  departureTime: '2026-06-10T02:15',
  arrivalTime: '2026-06-10T08:45',
  durationMinutes: 600,
  status: 'scheduled',
  distanceMiles: 4820,
  milesEarned: 4820,
  enrichedOnline: false,
  createdAt: '2026-01-01T00:00:00Z',
  ...overrides,
});

const makeTransport = (overrides: Partial<TransportLeg>): TransportLeg => ({
  id: 'tr_1',
  tripId: 'trip_1',
  mode: 'train',
  title: 'SBB IR70',
  operatorName: 'SBB',
  origin: 'Zurich HB',
  destination: 'Lucerne',
  startDate: '2026-06-11T09:10',
  platformOrGate: 'Platform 7',
  distanceKm: 55,
  costAmount: 88776, // Sentinel spend value — must NEVER leak into Wrapped
  homeCost: 88776,
  createdAt: '2026-01-01T00:00:00Z',
  ...overrides,
});

const makeStay = (overrides: Partial<Stay>): Stay => ({
  id: 'st_1',
  tripId: 'trip_1',
  name: 'Hotel des Balances',
  stayType: 'hotel',
  checkIn: '2026-06-10',
  checkOut: '2026-06-13',
  nights: 3,
  costCash: 99887, // Sentinel spend value — must NEVER leak into Wrapped
  currency: 'CHF',
  homeCost: 99887,
  pointsRedeemed: 0,
  createdAt: '2026-01-01T00:00:00Z',
  ...overrides,
});

const makeMemory = (overrides: Partial<Memory>): Memory => ({
  id: 'mem_1',
  tripId: 'trip_1',
  title: 'Chapel Bridge Sunset',
  note: 'Golden hour over Lake Lucerne',
  capturedAt: '2026-06-11T19:00:00Z',
  placeName: 'Lucerne',
  photoUri: 'file:///photos/lucerne.jpg',
  moodSticker: '🌅 Core Memory',
  isHighlight: true,
  createdAt: '2026-06-11T19:00:00Z',
  ...overrides,
});

const makeStop = (overrides: Partial<TripStop>): TripStop => ({
  id: 'stop_1',
  tripId: 'trip_1',
  cityName: 'Lucerne',
  startDate: '2026-06-11',
  endDate: '2026-06-13',
  sortOrder: 0,
  createdAt: '2026-01-01T00:00:00Z',
  ...overrides,
});

const makePlanPlace = (overrides: Partial<TripPlanPlace>): TripPlanPlace => ({
  id: 'pl_1',
  tripId: 'trip_1',
  title: 'Mt. Pilatus Golden Round Trip',
  category: 'sight',
  dayNumber: 2,
  timeHint: '09:30',
  visited: false,
  sortOrder: 0,
  createdAt: '2026-01-01T00:00:00Z',
  ...overrides,
});

const makeVaultDoc = (overrides: Partial<VaultDocument>): VaultDocument => ({
  id: 'vd_1',
  tripId: 'trip_1',
  category: 'ticket_qr',
  title: 'Swiss Travel Pass QR',
  pageUris: ['file:///vault/swiss-pass.jpg'],
  isProtected: false,
  isPinned: true,
  createdAt: '2026-01-01T00:00:00Z',
  ...overrides,
});

describe("v0.13.0 — Wanderer's Wrapped (wrappedService)", () => {
  test('getAvailableWrappedYears excludes sample trips when real trips exist, and falls back to sample trips otherwise', () => {
    const sampleOnly = [
      makeTrip({ id: 's1', startDate: '2025-11-01', isSample: true }),
      makeTrip({ id: 's2', startDate: '2026-04-01', isSample: true }),
    ];
    expect(getAvailableWrappedYears(sampleOnly)).toEqual([2026, 2025]);

    const mixed = [
      ...sampleOnly,
      makeTrip({ id: 'r1', startDate: '2024-08-12', isSample: false }),
      makeTrip({ id: 'r2', startDate: '2026-02-05' }),
    ];
    expect(getAvailableWrappedYears(mixed)).toEqual([2026, 2024]);
  });

  test('computes year-filtered & All-Time spend-free stats, mode breakdown, longest leg, and highlights', () => {
    const trip2026 = makeTrip({
      id: 't26',
      title: 'Swiss Alps Rail',
      startDate: '2026-06-10',
      endDate: '2026-06-15', // 6 days
      countryCode: 'CH',
      flagEmoji: '🇨🇭',
    });
    const trip2025 = makeTrip({
      id: 't25',
      title: 'Coorg Coffee Drive',
      destinationCity: 'Coorg',
      destinationCountry: 'India',
      countryCode: 'IN',
      flagEmoji: '🇮🇳',
      startDate: '2025-11-20',
      endDate: '2025-11-22', // 3 days
    });
    const sampleTrip = makeTrip({
      id: 'tsample',
      title: 'Sample Tokyo',
      startDate: '2026-01-05',
      endDate: '2026-01-09',
      isSample: true,
    });

    const flights = [
      makeFlight({ id: 'f1', tripId: 't26', distanceMiles: 4820 }), // 7757 km
      makeFlight({ id: 'f_sample', tripId: 'tsample', distanceMiles: 6000 }),
    ];
    const transports = [
      makeTransport({ id: 'tr1', tripId: 't26', mode: 'train', origin: 'Zurich HB', destination: 'Lucerne', distanceKm: 55 }),
      makeTransport({ id: 'tr2', tripId: 't26', mode: 'train', origin: 'Lucerne', destination: 'Interlaken', distanceKm: 70 }),
      makeTransport({ id: 'tr3', tripId: 't26', mode: 'ferry', title: 'Lake Lucerne Steamer', origin: 'Lucerne', destination: 'Vitznau', distanceKm: 18 }),
      makeTransport({
        id: 'tr4',
        tripId: 't25',
        mode: 'own_car',
        title: 'Bengaluru to Coorg',
        origin: 'Bengaluru',
        destination: 'Coorg',
        odometerStart: 12000,
        odometerEnd: 12540, // 540 km via odometer delta
      }),
    ];
    const stops = [
      makeStop({ id: 'sp1', tripId: 't26', cityName: 'Lucerne' }),
      makeStop({ id: 'sp2', tripId: 't26', cityName: 'Interlaken' }),
      makeStop({ id: 'sp3', tripId: 't25', cityName: 'Coorg' }),
    ];
    const stays = [
      makeStay({ id: 'st1', tripId: 't26' }),
      makeStay({ id: 'st2', tripId: 't25', name: 'Evolve Back Coorg' }),
    ];
    const memories = [
      makeMemory({ id: 'm1', tripId: 't26', title: 'Lucerne Bridge', placeName: 'Lucerne', photoUri: 'file:///1.jpg', isHighlight: true }),
      makeMemory({ id: 'm2', tripId: 't26', title: 'Mt Pilatus', placeName: 'Lucerne', photoUri: 'file:///2.jpg', isHighlight: false }),
      makeMemory({ id: 'm3', tripId: 't25', title: 'Abbey Falls', placeName: 'Coorg', photoUri: 'file:///3.jpg', isHighlight: true }),
      makeMemory({ id: 'm4', tripId: 't26', title: 'Text Only Note', placeName: 'Interlaken', photoUri: undefined, isHighlight: false }),
    ];

    const stats2026 = computeTravelWrappedStats({
      trips: [trip2026, trip2025, sampleTrip],
      flights,
      transports,
      stops,
      stays,
      memories,
      year: 2026,
      distanceUnit: 'km',
    });

    expect(stats2026.periodLabel).toBe('2026');
    expect(stats2026.isSamplePreview).toBe(false);
    expect(stats2026.tripsCount).toBe(1);
    expect(stats2026.daysTraveled).toBe(6);
    expect(stats2026.staysCount).toBe(1);
    expect(stats2026.countriesCount).toBeGreaterThanOrEqual(1);
    expect(stats2026.countryFlags).toContain('🇨🇭');
    expect(stats2026.modeBreakdown.flights.count).toBe(1);
    expect(stats2026.modeBreakdown.trains.count).toBe(2);
    expect(stats2026.modeBreakdown.trains.km).toBe(125);
    expect(stats2026.modeBreakdown.ferries.count).toBe(1);
    expect(stats2026.modeBreakdown.roadTrips.count).toBe(0);
    expect(stats2026.topMode.key).toBe('trains');
    expect(stats2026.persona.title).toBe('Alpine Rail Explorer');
    expect(stats2026.longestLeg?.label).toBe('BLR → ZRH');
    expect(stats2026.favoriteCity?.name).toBe('Lucerne');
    expect(stats2026.highlights.map((h) => h.id)).toEqual(['m1', 'm2']);

    // Strictly spend-free guarantee: none of the sentinel prices/budgets appear anywhere
    const serialized = JSON.stringify(stats2026) + generateWrappedShareCaption(stats2026);
    expect(serialized).not.toContain('456789');
    expect(serialized).not.toContain('88776');
    expect(serialized).not.toContain('99887');
    expect(serialized).not.toContain('budget');
    expect(serialized).not.toContain('costCash');

    // All-Time aggregates both real trips (still excluding sampleTrip)
    const statsAll = computeTravelWrappedStats({
      trips: [trip2026, trip2025, sampleTrip],
      flights,
      transports,
      stops,
      stays,
      memories,
      year: 'all',
      distanceUnit: 'mi',
    });
    expect(statsAll.periodLabel).toBe('All-Time');
    expect(statsAll.tripsCount).toBe(2);
    expect(statsAll.daysTraveled).toBe(9);
    expect(statsAll.staysCount).toBe(2);
    expect(statsAll.modeBreakdown.roadTrips.count).toBe(1);
    expect(statsAll.modeBreakdown.roadTrips.km).toBe(540);
    expect(statsAll.distanceUnitLabel).toBe('mi');
    expect(statsAll.totalDistanceDisplay).toBeLessThan(statsAll.totalDistanceKm);
    expect(statsAll.earthLaps).toBeGreaterThan(0.15);
    // Trip diversity in highlights picks both t26 and t25 photos first
    expect(statsAll.highlights.map((h) => h.tripId)).toEqual(['t26', 't25', 't26']);
  });

  test('assigns Highway Nomad and Skyward Globetrotter personas accurately and supports sample fallback', () => {
    const roadTrip = makeTrip({
      id: 'road1',
      title: 'Western Ghats Drive',
      destinationCity: 'Coorg',
      destinationCountry: 'India',
      countryCode: 'IN',
      flagEmoji: '🇮🇳',
      isSample: true,
    });
    const roadStats = computeTravelWrappedStats({
      trips: [roadTrip],
      flights: [],
      transports: [
        makeTransport({
          id: 'car1',
          tripId: 'road1',
          mode: 'own_car',
          origin: 'Bengaluru',
          destination: 'Coorg',
          distanceKm: 620,
        }),
      ],
      stops: [],
      stays: [],
      memories: [],
      year: 'all',
    });
    expect(roadStats.isSamplePreview).toBe(true);
    expect(roadStats.persona.title).toBe('Highway Nomad');

    const globeTrips = [
      makeTrip({ id: 'g1', countryCode: 'CH', flagEmoji: '🇨🇭', destinationCountry: 'Switzerland', destinationCity: 'Zurich' }),
      makeTrip({ id: 'g2', countryCode: 'JP', flagEmoji: '🇯🇵', destinationCountry: 'Japan', destinationCity: 'Tokyo' }),
      makeTrip({ id: 'g3', countryCode: 'FR', flagEmoji: '🇫🇷', destinationCountry: 'France', destinationCity: 'Paris' }),
      makeTrip({ id: 'g4', countryCode: 'IT', flagEmoji: '🇮🇹', destinationCountry: 'Italy', destinationCity: 'Rome' }),
      makeTrip({ id: 'g5', countryCode: 'DE', flagEmoji: '🇩🇪', destinationCountry: 'Germany', destinationCity: 'Munich' }),
    ];
    const globeStats = computeTravelWrappedStats({
      trips: globeTrips,
      flights: [],
      transports: [],
      stops: [],
      stays: [],
      memories: [],
      year: 'all',
    });
    expect(globeStats.countriesCount).toBe(5);
    expect(globeStats.persona.title).toBe('Skyward Globetrotter');
  });
});

describe('v0.13.0 — Native Android 4×2 Home Screen Widget (widgetSyncService)', () => {
  test('builds Active Trip Today Mode payload prioritizing earliest imminent flight/train + stay subtitle + deep links', () => {
    const activeTrip = makeTrip({
      id: 'trip_swiss',
      title: 'Swiss Alps Rail',
      flagEmoji: '🇨🇭',
      startDate: '2026-06-10',
      endDate: '2026-06-15',
    });

    const payload = buildTravelWidgetPayload({
      trips: [activeTrip],
      flights: [
        makeFlight({
          id: 'fl_later',
          tripId: 'trip_swiss',
          flightNumber: 'LX 1629',
          originIata: 'ZRH',
          destIata: 'BLR',
          departureTime: '2026-06-11T22:45',
        }),
      ],
      transports: [
        makeTransport({
          id: 'tr_earlier',
          tripId: 'trip_swiss',
          mode: 'train',
          title: 'SBB IR70',
          origin: 'Zurich HB',
          destination: 'Lucerne',
          startDate: '2026-06-11T09:10',
          platformOrGate: 'Platform 7',
        }),
      ],
      stays: [
        makeStay({
          id: 'st_tonight',
          tripId: 'trip_swiss',
          name: 'Hotel des Balances',
          checkIn: '2026-06-10',
          checkOut: '2026-06-13',
        }),
      ],
      vaultDocs: [makeVaultDoc({ tripId: 'trip_swiss' })],
      planPlaces: [makePlanPlace({ tripId: 'trip_swiss', dayNumber: 2 })],
      todayYmd: '2026-06-11',
    });

    expect(payload.mode).toBe('active');
    expect(payload.statusBadge).toBe('TODAY · DAY 2 OF 6');
    expect(payload.tripTitle).toBe('🇨🇭 Swiss Alps Rail');
    expect(payload.headline).toBe('🚆 SBB IR70 · Zurich HB → Lucerne · Platform 7');
    expect(payload.subtitle).toContain('Staying Tonight: Hotel des Balances');
    expect(payload.cardUri).toBe('wanderledger://trip/trip_swiss');
    expect(payload.quickAddUri).toBe('wanderledger://quick-add?tripId=trip_swiss');
    expect(payload.vaultUri).toBe('wanderledger://vault?tripId=trip_swiss');
  });

  test('falls back cleanly to Stay and Planned Place on Active Trip when no transit is departing soon', () => {
    const activeTrip = makeTrip({
      id: 'trip_day2',
      title: 'Kyoto Autumn',
      flagEmoji: '🇯🇵',
      startDate: '2026-11-10',
      endDate: '2026-11-14',
    });

    const withPlanOnly = buildTravelWidgetPayload({
      trips: [activeTrip],
      flights: [],
      transports: [],
      stays: [],
      vaultDocs: [makeVaultDoc({ tripId: 'trip_day2' })],
      planPlaces: [
        makePlanPlace({
          tripId: 'trip_day2',
          title: 'Fushimi Inari Shrine',
          dayNumber: 2,
          timeHint: '07:30',
        }),
      ],
      todayYmd: '2026-11-11',
    });

    expect(withPlanOnly.mode).toBe('active');
    expect(withPlanOnly.statusBadge).toBe('TODAY · DAY 2 OF 5');
    expect(withPlanOnly.headline).toBe('📍 Next: Fushimi Inari Shrine · 07:30');
    expect(withPlanOnly.subtitle).toContain('1 Vault doc ready offline');
  });

  test('builds Upcoming countdown payload for nearest future trip', () => {
    const farTrip = makeTrip({
      id: 'trip_far',
      title: 'Winter Japan',
      flagEmoji: '🇯🇵',
      startDate: '2026-12-20',
      endDate: '2026-12-28',
    });
    const nearTrip = makeTrip({
      id: 'trip_near',
      title: 'Swiss Alps Rail',
      flagEmoji: '🇨🇭',
      startDate: '2026-06-15',
      endDate: '2026-06-20',
    });

    const payload = buildTravelWidgetPayload({
      trips: [farTrip, nearTrip],
      flights: [
        makeFlight({
          id: 'fl_near',
          tripId: 'trip_near',
          flightNumber: 'LX 1628',
          originIata: 'BLR',
          destIata: 'ZRH',
          departureTime: '2026-06-15T02:15',
        }),
      ],
      transports: [],
      stays: [makeStay({ tripId: 'trip_near', checkIn: '2026-06-15', checkOut: '2026-06-20' })],
      vaultDocs: [],
      planPlaces: [],
      todayYmd: '2026-06-10',
    });

    expect(payload.mode).toBe('upcoming');
    expect(payload.tripId).toBe('trip_near');
    expect(payload.statusBadge).toBe('IN 5 DAYS');
    expect(payload.headline).toBe('✈️ LX 1628 · BLR → ZRH · 02:15');
    expect(payload.subtitle).toContain('Jun 15');
    expect(payload.subtitle).toContain('1 flight');
    expect(payload.cardUri).toBe('wanderledger://trip/trip_near');
  });

  test('builds welcoming Idle state payload when no active or upcoming trips exist', () => {
    const emptyPayload = buildTravelWidgetPayload({
      trips: [],
      flights: [],
      transports: [],
      stays: [],
      vaultDocs: [],
      planPlaces: [],
      todayYmd: '2026-06-10',
    });

    expect(emptyPayload.mode).toBe('idle');
    expect(emptyPayload.statusBadge).toBe("WANDERER'S LEDGER");
    expect(emptyPayload.cardUri).toBe('wanderledger://home');
    expect(emptyPayload.quickAddUri).toBe('wanderledger://quick-add');
    expect(emptyPayload.vaultUri).toBe('wanderledger://vault');
  });

  test('parseWidgetDeepLink handles all widget URIs safely and syncTravelWidgetFromState never throws in Node', async () => {
    expect(parseWidgetDeepLink('wanderledger://trip/trip_123')).toEqual({
      type: 'trip',
      tripId: 'trip_123',
    });
    expect(parseWidgetDeepLink('wanderledger://quick-add?tripId=trip_123')).toEqual({
      type: 'quick_add',
      tripId: 'trip_123',
    });
    expect(parseWidgetDeepLink('wanderledger://quick-add')).toEqual({
      type: 'quick_add',
      tripId: undefined,
    });
    expect(parseWidgetDeepLink('wanderledger://vault?tripId=trip%201')).toEqual({
      type: 'vault',
      tripId: 'trip 1',
    });
    expect(parseWidgetDeepLink('wanderledger://vault')).toEqual({
      type: 'vault',
      tripId: undefined,
    });
    expect(parseWidgetDeepLink('wanderledger://home')).toEqual({
      type: 'home',
    });
    expect(parseWidgetDeepLink('https://example.com')).toBeNull();

    const synced = await syncTravelWidgetFromState({
      trips: [],
      flights: [],
      transports: [],
      stays: [],
      vaultDocs: [],
      planPlaces: [],
      todayYmd: '2026-06-10',
    });
    expect(synced).toBe(false);
  });
});
