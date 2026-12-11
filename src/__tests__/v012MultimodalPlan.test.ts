import {
  buildNewPackingItemsFromTemplate,
  buildPlanPlaceMapsUrl,
  buildTemplateFromChecklist,
  BUILT_IN_PACKING_TEMPLATES,
  getPlannedPlacesForToday,
  suggestPackingForTrip,
} from '../services/planAndPackingService';
import {
  computeRoadTripStats,
  computeTransportLegDistanceKm,
  isInternationalTrip,
  resolveGroundRoutesForMap,
  resolveTripForeignCurrency,
} from '../services/multimodalService';
import { buildDemoTripsBundle, SAMPLE_TRIP_IDS } from '../services/demoTripService';
import {
  extractPortableSnapshotAndMedia,
  filterOutSampleTripsFromSnapshot,
  mergeBackupSnapshots,
} from '../services/driveBackupHelpers';
import { LocalBackupSnapshot } from '../services/cloudSyncMappers';
import { buildTravelReminders } from '../services/reminderPlanner';
import { buildActiveTripTodaySummary } from '../services/todayModeService';
import {
  PackingItem,
  TransportLeg,
  Trip,
  TripPlanPlace,
  VaultDocument,
} from '../types/models';

const TODAY = '2026-12-11';

describe('Wave 1 (v0.12.0) — Daily Multimodal Companion', () => {
  describe('Places & Day Plan + Smart Packing Checklist', () => {
    it('ships 4 built-in packing templates covering road trips, flights, international & weather', () => {
      const names = BUILT_IN_PACKING_TEMPLATES.map((t) => t.name);
      expect(names).toEqual([
        'Weekend Road Trip',
        'Domestic Flight',
        'International Trip',
        'Cold / Monsoon',
      ]);
      for (const tpl of BUILT_IN_PACKING_TEMPLATES) {
        expect(tpl.isBuiltIn).toBe(true);
        expect(tpl.items.length).toBeGreaterThanOrEqual(8);
      }
    });

    it('recommends trip-aware templates and smart rail/bus & international rental extras', () => {
      const bundle = buildDemoTripsBundle({ homeCurrency: 'INR', todayYmd: TODAY });
      const swissTrip = bundle.trips.find((t) => t.id === SAMPLE_TRIP_IDS.SWISS_ALPS)!;
      const swissFlights = bundle.flights.filter((f) => f.tripId === swissTrip.id);
      const swissTransports = bundle.transports.filter((tr) => tr.tripId === swissTrip.id);

      const sug = suggestPackingForTrip({
        trip: swissTrip,
        flights: swissFlights,
        transports: swissTransports,
        isInternational: true,
      });

      expect(sug.recommendedTemplateIds).toContain('builtin_international_trip');
      expect(sug.recommendedTemplateIds).toContain('builtin_cold_monsoon');
      expect(sug.smartExtras.some((e) => /PNR/i.test(e.label))).toBe(true);

      const roadTrip = bundle.trips.find((t) => t.id === SAMPLE_TRIP_IDS.MASINAGUDI_DRIVE)!;
      const roadTransports = bundle.transports.filter((tr) => tr.tripId === roadTrip.id);
      const roadSug = suggestPackingForTrip({
        trip: roadTrip,
        flights: [],
        transports: roadTransports,
        isInternational: false,
      });
      expect(roadSug.recommendedTemplateIds).toContain('builtin_weekend_road_trip');
    });

    it('deduplicates template items case-insensitively and saves custom templates cleanly', () => {
      const existing: PackingItem[] = [
        {
          id: 'p1',
          tripId: 't1',
          label: 'Passport (6+ Months Validity)',
          category: 'documents',
          packed: true,
          quantity: 1,
          sortOrder: 0,
          createdAt: '2026-12-10T00:00:00Z',
        },
      ];
      const intlTpl = BUILT_IN_PACKING_TEMPLATES.find((t) => t.id === 'builtin_international_trip')!;
      const added = buildNewPackingItemsFromTemplate(
        't1',
        intlTpl.items,
        existing,
        (idx) => `new_${idx}`
      );
      expect(added.length).toBe(intlTpl.items.length - 1);
      expect(added.some((i) => i.label.toLowerCase().includes('passport'))).toBe(false);

      const customTpl = buildTemplateFromChecklist(
        'tpl_custom_1',
        'My Europe Kit',
        '🏔️',
        [...existing, ...added]
      );
      expect(customTpl.isBuiltIn).toBe(false);
      expect(customTpl.items.length).toBe(intlTpl.items.length);
    });

    it('surfaces today’s scheduled places first and falls back to Anytime unvisited spots', () => {
      const trip = { startDate: '2026-12-10', endDate: '2026-12-14' };
      const places: TripPlanPlace[] = [
        {
          id: 'pl1',
          tripId: 't1',
          title: 'Visited Morning Spot',
          category: 'sight',
          dayNumber: 2,
          visited: true,
          sortOrder: 0,
          createdAt: '2026-12-10T00:00:00Z',
        },
        {
          id: 'pl2',
          tripId: 't1',
          title: 'Unvisited Afternoon Spot',
          category: 'activity',
          dayNumber: 2,
          visited: false,
          sortOrder: 1,
          createdAt: '2026-12-10T00:00:00Z',
        },
        {
          id: 'pl3',
          tripId: 't1',
          title: 'Anytime Cafe',
          category: 'cafe',
          visited: false,
          sortOrder: 2,
          createdAt: '2026-12-10T00:00:00Z',
        },
      ];

      const day2Res = getPlannedPlacesForToday(trip, places, '2026-12-11');
      expect(day2Res.dayNumber).toBe(2);
      expect(day2Res.isFallbackAnytime).toBe(false);
      expect(day2Res.places[0].id).toBe('pl2'); // unvisited sorted ahead of visited

      const day3Res = getPlannedPlacesForToday(trip, places, '2026-12-12');
      expect(day3Res.dayNumber).toBe(3);
      expect(day3Res.isFallbackAnytime).toBe(true);
      expect(day3Res.places.map((p) => p.id)).toEqual(['pl3']);
    });

    it('uses explicit mapUrl when provided or builds a Google Maps search URL', () => {
      expect(
        buildPlanPlaceMapsUrl({
          title: 'Chapel Bridge',
          mapUrl: 'https://maps.app.goo.gl/example123',
        })
      ).toBe('https://maps.app.goo.gl/example123');

      const searchUrl = buildPlanPlaceMapsUrl(
        { title: 'Rasta Cafe', address: 'Mysuru Road' },
        'Bengaluru'
      );
      expect(searchUrl).toContain('google.com/maps/search');
      expect(searchUrl).toContain('Rasta');
    });
  });

  describe('Multimodal Road Telemetry, Ground Map Routes & International FX', () => {
    it('computes odometer distance, fuel/tolls cost per km, and km/L efficiency', () => {
      const bundle = buildDemoTripsBundle({ homeCurrency: 'INR', todayYmd: TODAY });
      const roadTransports = bundle.transports.filter(
        (tr) => tr.tripId === SAMPLE_TRIP_IDS.MASINAGUDI_DRIVE
      );
      const roadExpenses = bundle.expenses.filter(
        (e) => e.tripId === SAMPLE_TRIP_IDS.MASINAGUDI_DRIVE
      );

      expect(computeTransportLegDistanceKm(roadTransports[0])).toBe(484);

      const stats = computeRoadTripStats({
        transports: roadTransports,
        expenses: roadExpenses,
        preferredCurrency: 'INR',
        distanceUnit: 'km',
      });

      expect(stats.hasRoadTrip).toBe(true);
      expect(stats.totalRoadKm).toBe(484);
      expect(stats.fuelAndTollsHome).toBe(3920); // 3240 petrol + 680 FASTag
      expect(stats.costPerUnit).toBeCloseTo(8.1, 1);
      expect(stats.kmPerLiter).toBeCloseTo(15.4, 1); // 484 / 31.5
    });

    it('resolves offline ground coordinates for Rail/Bus (rail_bus) and Car (road) legs', () => {
      const bundle = buildDemoTripsBundle({ homeCurrency: 'INR', todayYmd: TODAY });
      const routes = resolveGroundRoutesForMap(bundle.transports);

      const railRoutes = routes.filter((r) => r.routeGroup === 'rail_bus');
      const roadRoutes = routes.filter((r) => r.routeGroup === 'road');
      expect(railRoutes.length).toBeGreaterThanOrEqual(2); // Zurich->Lucerne, Lucerne->Milan
      expect(roadRoutes.length).toBe(1); // Bengaluru->Masinagudi
      expect(roadRoutes[0].destination.city).toBe('Masinagudi');
    });

    it('distinguishes international vs domestic trips and resolves trip foreign currency', () => {
      const bundle = buildDemoTripsBundle({ homeCurrency: 'INR', todayYmd: TODAY });
      const swiss = bundle.trips.find((t) => t.id === SAMPLE_TRIP_IDS.SWISS_ALPS)!;
      const road = bundle.trips.find((t) => t.id === SAMPLE_TRIP_IDS.MASINAGUDI_DRIVE)!;

      expect(
        isInternationalTrip({
          trip: swiss,
          flights: bundle.flights.filter((f) => f.tripId === swiss.id),
          transports: bundle.transports.filter((tr) => tr.tripId === swiss.id),
          stops: bundle.stops.filter((s) => s.tripId === swiss.id),
          homeCurrency: 'INR',
        })
      ).toBe(true);

      expect(
        resolveTripForeignCurrency({
          trip: swiss,
          flights: bundle.flights.filter((f) => f.tripId === swiss.id),
          transports: bundle.transports.filter((tr) => tr.tripId === swiss.id),
          stops: bundle.stops.filter((s) => s.tripId === swiss.id),
          homeCurrency: 'INR',
        })
      ).toBe('CHF');

      expect(
        isInternationalTrip({
          trip: road,
          transports: bundle.transports.filter((tr) => tr.tripId === road.id),
          stops: bundle.stops.filter((s) => s.tripId === road.id),
          expenses: bundle.expenses.filter((e) => e.tripId === road.id),
          homeCurrency: 'INR',
        })
      ).toBe(false);
    });
  });

  describe('Demo Trips & Strict Google Drive Backup Exclusion', () => {
    it('excludes all isSample trips and child records from Drive backup snapshots while keeping real trips & personal vault', () => {
      const demo = buildDemoTripsBundle({ homeCurrency: 'INR', todayYmd: TODAY });
      const realTrip: Trip = {
        id: 'real_trip_goa',
        ownerId: 'u1',
        title: 'Goa Beach Week',
        destinationCity: 'Goa',
        destinationCountry: 'India',
        countryCode: 'IN',
        flagEmoji: '🇮🇳',
        startDate: '2026-11-01',
        endDate: '2026-11-05',
        homeCurrency: 'INR',
        budget: 45000,
        vibe: 'coastal',
        isShared: false,
        coTravelers: [],
        lat: 15.2993,
        lng: 74.124,
        isSample: false,
        createdAt: '2026-11-01T00:00:00Z',
        updatedAt: '2026-11-01T00:00:00Z',
      };
      const personalPassport: VaultDocument = {
        id: 'personal_passport_1',
        category: 'passport_id',
        title: 'Indian Passport',
        expiryDate: '2030-05-01',
        pageUris: ['file:///doc/vault/personal/p1.webp'],
        isProtected: true,
        isPinned: false,
        createdAt: '2026-01-01T00:00:00Z',
      };
      const realPlace: TripPlanPlace = {
        id: 'real_place_1',
        tripId: realTrip.id,
        title: 'Chapora Fort Sunset',
        category: 'sight',
        visited: false,
        sortOrder: 0,
        createdAt: '2026-11-01T00:00:00Z',
      };

      const mixedSnapshot: LocalBackupSnapshot = {
        schemaVersion: 2,
        app: "Wanderer's Ledger",
        exportedAt: '2026-12-11T10:00:00Z',
        trips: [realTrip, ...demo.trips],
        flights: [...demo.flights],
        transports: [...demo.transports],
        stops: [...demo.stops],
        stays: [...demo.stays],
        expenses: [...demo.expenses],
        memories: [...demo.memories],
        loyaltyAccounts: [],
        vaultDocuments: [personalPassport, ...demo.vaultDocs],
        planPlaces: [realPlace, ...demo.planPlaces],
        packingItems: [...demo.packingItems],
      };

      const filtered = filterOutSampleTripsFromSnapshot(mixedSnapshot);
      expect(filtered.trips.map((t) => t.id)).toEqual(['real_trip_goa']);
      expect(filtered.flights).toHaveLength(0);
      expect(filtered.transports).toHaveLength(0);
      expect(filtered.expenses).toHaveLength(0);
      expect(filtered.memories).toHaveLength(0);
      expect(filtered.vaultDocuments?.map((d) => d.id)).toEqual(['personal_passport_1']);
      expect(filtered.planPlaces?.map((p) => p.id)).toEqual(['real_place_1']);
      expect(filtered.packingItems).toHaveLength(0);

      const { portableSnapshot, localMedia } = extractPortableSnapshotAndMedia(
        mixedSnapshot,
        'file:///doc/'
      );
      expect(portableSnapshot.trips.map((t) => t.id)).toEqual(['real_trip_goa']);
      expect(localMedia.map((m) => m.relPath)).toEqual(['vault/personal/p1.webp']);

      // Merge retains planPlaces, packingItems & packingTemplates
      const merged = mergeBackupSnapshots(filtered, {
        ...filtered,
        packingTemplates: [
          {
            id: 'tpl_remote_1',
            name: 'Beach Pack',
            emoji: '🏖️',
            items: [{ label: 'Sunscreen', category: 'toiletries' }],
            createdAt: '2026-12-10T00:00:00Z',
          },
        ],
      });
      expect(merged.planPlaces?.map((p) => p.id)).toEqual(['real_place_1']);
      expect(merged.packingTemplates?.map((t) => t.id)).toEqual(['tpl_remote_1']);
    });
  });

  describe('Proactive Vault Expiry Reminders & Today Mode Integration', () => {
    it('schedules 180d & 30d alerts for passports, 30d & 7d for visas, includes boarding details, and skips sample trips', () => {
      const now = new Date('2026-12-11T08:00:00');
      const demo = buildDemoTripsBundle({ homeCurrency: 'INR', todayYmd: TODAY });
      const realTrip: Trip = {
        id: 'real_trip_uk',
        ownerId: 'u1',
        title: 'London Rail Escape',
        destinationCity: 'London',
        destinationCountry: 'United Kingdom',
        countryCode: 'GB',
        flagEmoji: '🇬🇧',
        startDate: '2026-12-20',
        endDate: '2026-12-25',
        homeCurrency: 'INR',
        budget: 120000,
        vibe: 'city',
        isShared: false,
        coTravelers: [],
        lat: 51.5072,
        lng: -0.1276,
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
      };
      const realTrain: TransportLeg = {
        id: 'trn_eurostar',
        tripId: realTrip.id,
        mode: 'train',
        title: 'Eurostar ES 9014',
        origin: 'London',
        destination: 'Paris',
        startDate: '2026-12-22T09:30',
        platformOrGate: 'Platform 9',
        boardingPoint: 'St Pancras International',
        seatOrVehicle: 'Coach 7 • Seat 21',
        createdAt: '2026-12-01T00:00:00Z',
      };
      const passportDoc: VaultDocument = {
        id: 'doc_passport',
        category: 'passport_id',
        title: 'My Indian Passport',
        expiryDate: '2027-08-15', // > 180 days from Dec 11, 2026 -> both 180d & 30d fire!
        pageUris: [],
        isProtected: true,
        isPinned: false,
        createdAt: '2026-01-01T00:00:00Z',
      };
      const visaDoc: VaultDocument = {
        id: 'doc_uk_visa',
        tripId: realTrip.id,
        category: 'visa',
        title: 'UK Standard Visitor Visa',
        expiryDate: '2027-02-15', // > 30 days -> both 30d & 7d fire!
        pageUris: [],
        isProtected: false,
        isPinned: true,
        createdAt: '2026-12-01T00:00:00Z',
      };

      const reminders = buildTravelReminders({
        trips: [realTrip, ...demo.trips],
        flights: [...demo.flights],
        stays: [...demo.stays],
        transports: [realTrain, ...demo.transports],
        vaultDocs: [passportDoc, visaDoc, ...demo.vaultDocs],
        now,
      });

      // Sample trip items must never generate reminders
      expect(reminders.some((r) => r.tripId === SAMPLE_TRIP_IDS.SWISS_ALPS)).toBe(false);

      // Transport reminder carries platform & boarding point
      const trainRem = reminders.find((r) => r.key === 'trn_dep_trn_eurostar');
      expect(trainRem).toBeDefined();
      expect(trainRem!.body).toContain('Platform 9');
      expect(trainRem!.body).toContain('St Pancras International');

      // Passport gets 180d (6 months) and 30d alerts
      const pass180 = reminders.find((r) => r.key === 'vault_exp_doc_passport_180d');
      const pass30 = reminders.find((r) => r.key === 'vault_exp_doc_passport_30d');
      expect(pass180?.title).toContain('6 months');
      expect(pass30?.title).toContain('30 days');

      // Visa gets 30d and 7d alerts
      const visa30 = reminders.find((r) => r.key === 'vault_exp_doc_uk_visa_30d');
      const visa7 = reminders.find((r) => r.key === 'vault_exp_doc_uk_visa_7d');
      expect(visa30?.title).toContain('30 days');
      expect(visa7?.title).toContain('7 days');
    });

    it('surfaces Today Mode Day 2 planned places, boarding leg, and international CHF currency for active demo trip', () => {
      const demo = buildDemoTripsBundle({ homeCurrency: 'INR', todayYmd: TODAY });
      const swiss = demo.trips.find((t) => t.id === SAMPLE_TRIP_IDS.SWISS_ALPS)!;
      const summary = buildActiveTripTodaySummary({
        trip: swiss,
        flights: demo.flights.filter((f) => f.tripId === swiss.id),
        transports: demo.transports.filter((tr) => tr.tripId === swiss.id),
        stays: demo.stays.filter((s) => s.tripId === swiss.id),
        vaultDocs: demo.vaultDocs.filter((d) => d.tripId === swiss.id),
        planPlaces: demo.planPlaces.filter((p) => p.tripId === swiss.id),
        stops: demo.stops.filter((s) => s.tripId === swiss.id),
        expenses: demo.expenses.filter((e) => e.tripId === swiss.id),
        homeCurrency: 'INR',
        todayYmd: TODAY,
      });

      expect(summary.shouldShow).toBe(true);
      expect(summary.dayNumber).toBe(2);
      expect(summary.nextTransport?.platformOrGate).toBe('Platform 7');
      expect(summary.nextTransport?.boardingPoint).toBe('Zurich HB (Main Hall)');
      expect(summary.todayPlaces.length).toBe(3); // 3 places scheduled for Day 2
      expect(summary.isInternational).toBe(true);
      expect(summary.suggestedForeignCurrency).toBe('CHF');
    });
  });
});
