import {
  Expense,
  Flight,
  LoyaltyAccount,
  Memory,
  PackingItem,
  Stay,
  TransportLeg,
  Trip,
  TripPlanPlace,
  TripStop,
  VaultDocument,
} from '../types/models';
import { convertCurrency, DEFAULT_USD_RATES, FxRatesMap } from './fxService';
import { getTodayYmd, normalizeYmdDate } from './spendCurrencyUtils';

export const SAMPLE_TRIP_IDS = {
  SWISS_ALPS: 'sample_trip_swiss_alps',
  MASINAGUDI_DRIVE: 'sample_trip_masinagudi_drive',
} as const;

export interface DemoTripsBundle {
  trips: Trip[];
  flights: Flight[];
  transports: TransportLeg[];
  stops: TripStop[];
  stays: Stay[];
  expenses: Expense[];
  memories: Memory[];
  vaultDocs: VaultDocument[];
  loyaltyAccounts: LoyaltyAccount[];
  planPlaces: TripPlanPlace[];
  packingItems: PackingItem[];
}

function addDaysYmd(baseYmd: string, delta: number): string {
  const ms = Date.parse(`${baseYmd}T12:00:00Z`);
  if (Number.isNaN(ms)) return baseYmd;
  return new Date(ms + delta * 86400000).toISOString().slice(0, 10);
}

/**
 * Generates 2 realistic, date-anchored built-in sample trips (`isSample: true`)
 * so new users can experience Today Mode, Multimodal Rail/Road Telemetry,
 * Offline FX Converter, Day Plan & Packing, Memories, and Vault immediately.
 * Strictly excluded from Google Drive backups and removable in 1 tap.
 */
export function buildDemoTripsBundle(options: {
  ownerId?: string;
  homeCurrency?: string;
  fxRates?: FxRatesMap;
  todayYmd?: string;
}): DemoTripsBundle {
  const ownerId = options.ownerId || 'local_wanderer';
  const homeCurrency = (options.homeCurrency || 'INR').toUpperCase();
  const rates = options.fxRates ?? DEFAULT_USD_RATES;
  const today = normalizeYmdDate(options.todayYmd) ?? getTodayYmd();
  const nowIso = `${today}T09:00:00.000Z`;

  const toHome = (amount: number, fromCurrency: string) => {
    const res = convertCurrency(amount, fromCurrency, homeCurrency, rates);
    return { homeAmount: res.converted, fxRateUsed: res.rate };
  };

  // =========================================================================
  // Sample Trip 1: Active International Multimodal Trip (Flight + SBB Train + Vault)
  // Anchored to start yesterday -> Day 2 of 6 today so Today Mode is LIVE!
  // =========================================================================
  const swissStart = addDaysYmd(today, -1);
  const swissEnd = addDaysYmd(today, 4);
  const swissBudget = convertCurrency(2800, 'USD', homeCurrency, rates).converted;

  const swissTrip: Trip = {
    id: SAMPLE_TRIP_IDS.SWISS_ALPS,
    ownerId,
    title: 'Swiss Alps & Milan Express',
    destinationCity: 'Lucerne',
    destinationCountry: 'Switzerland',
    countryCode: 'CH',
    flagEmoji: '🇨🇭',
    startDate: swissStart,
    endDate: swissEnd,
    homeCurrency,
    budget: Math.round(swissBudget),
    vibe: 'alpine',
    isShared: false,
    coTravelers: [],
    lat: 47.0502,
    lng: 8.3093,
    isSample: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const swissStops: TripStop[] = [
    {
      id: 'sample_stop_zurich',
      tripId: swissTrip.id,
      cityName: 'Zurich',
      startDate: swissStart,
      endDate: today,
      sortOrder: 0,
      createdAt: nowIso,
    },
    {
      id: 'sample_stop_lucerne',
      tripId: swissTrip.id,
      cityName: 'Lucerne',
      startDate: today,
      endDate: addDaysYmd(today, 2),
      sortOrder: 1,
      createdAt: nowIso,
    },
    {
      id: 'sample_stop_milan',
      tripId: swissTrip.id,
      cityName: 'Milan',
      startDate: addDaysYmd(today, 2),
      endDate: swissEnd,
      sortOrder: 2,
      createdAt: nowIso,
    },
  ];

  const swissFlights: Flight[] = [
    {
      id: 'sample_flt_blr_zrh',
      tripId: swissTrip.id,
      airlineCode: 'LX',
      airlineName: 'SWISS',
      flightNumber: 'LX 1628',
      pnr: 'WL84K2',
      originIata: 'BLR',
      originCity: 'Bengaluru',
      destIata: 'ZRH',
      destCity: 'Zurich',
      departureTime: `${swissStart}T01:45`,
      arrivalTime: `${swissStart}T07:55`,
      durationMinutes: 580,
      seat: '14A',
      cabinClass: 'Economy',
      terminal: 'T2',
      gate: 'G18',
      aircraft: 'A330-300',
      status: 'completed',
      distanceMiles: 4580,
      milesEarned: 4580,
      loyaltyProgram: 'Miles & More',
      enrichedOnline: false,
      createdAt: nowIso,
    },
    {
      id: 'sample_flt_mxp_blr',
      tripId: swissTrip.id,
      airlineCode: 'LX',
      airlineName: 'SWISS',
      flightNumber: 'LX 1613',
      pnr: 'WL84K2',
      originIata: 'MXP',
      originCity: 'Milan',
      destIata: 'ZRH',
      destCity: 'Zurich',
      departureTime: `${swissEnd}T15:20`,
      arrivalTime: `${swissEnd}T16:15`,
      durationMinutes: 55,
      seat: '11F',
      cabinClass: 'Economy',
      terminal: 'T1',
      gate: 'A09',
      status: 'scheduled',
      distanceMiles: 126,
      milesEarned: 500,
      loyaltyProgram: 'Miles & More',
      enrichedOnline: false,
      createdAt: nowIso,
    },
  ];

  const sbbCost = toHome(46, 'CHF');
  const ecCost = toHome(68, 'CHF');
  const swissTransports: TransportLeg[] = [
    {
      id: 'sample_trn_sbb_luzern',
      tripId: swissTrip.id,
      mode: 'train',
      title: 'SBB InterRegio IR70',
      operatorName: 'SBB CFF FFS',
      referenceCode: 'SBB-90412',
      origin: 'Zurich',
      destination: 'Lucerne',
      startDate: `${today}T10:35`,
      endDate: `${today}T11:16`,
      seatOrVehicle: 'Coach 4 • Seat 62',
      platformOrGate: 'Platform 7',
      boardingPoint: 'Zurich HB (Main Hall)',
      dropPoint: 'Luzern Bahnhof',
      distanceKm: 52,
      costAmount: 46,
      currency: 'CHF',
      homeCost: sbbCost.homeAmount,
      fxDate: today,
      paymentMethod: 'Travel Card',
      notes: 'Window side on left for Lake Zug views.',
      createdAt: nowIso,
    },
    {
      id: 'sample_trn_ec_milan',
      tripId: swissTrip.id,
      mode: 'train',
      title: 'EuroCity EC 315',
      operatorName: 'SBB / Trenitalia',
      referenceCode: 'EC-315-882',
      origin: 'Lucerne',
      destination: 'Milan',
      startDate: `${addDaysYmd(today, 2)}T09:18`,
      endDate: `${addDaysYmd(today, 2)}T12:40`,
      seatOrVehicle: 'Coach 2 • Seat 41',
      platformOrGate: 'Platform 4',
      boardingPoint: 'Luzern Bahnhof',
      dropPoint: 'Milano Centrale',
      distanceKm: 245,
      costAmount: 68,
      currency: 'CHF',
      homeCost: ecCost.homeAmount,
      fxDate: today,
      paymentMethod: 'Travel Card',
      createdAt: nowIso,
    },
  ];

  const swissHotelCost = toHome(540, 'CHF');
  const swissStays: Stay[] = [
    {
      id: 'sample_stay_schweizerhof',
      tripId: swissTrip.id,
      name: 'Hotel Schweizerhof Luzern',
      stayType: 'hotel',
      address: 'Schweizerhofquai 3, 6002 Luzern, Switzerland',
      confirmationCode: 'LUZ-7841',
      checkIn: swissStart,
      checkOut: addDaysYmd(today, 2),
      nights: 3,
      costCash: 540,
      currency: 'CHF',
      homeCost: swissHotelCost.homeAmount,
      fxDate: swissStart,
      paymentMethod: 'Credit Card',
      pointsRedeemed: 0,
      notes: 'Lake-view room • Breakfast included',
      createdAt: nowIso,
    },
  ];

  const swissExp1 = toHome(38.5, 'CHF');
  const swissExp2 = toHome(94, 'CHF');
  const swissExp3 = toHome(24, 'EUR');
  const swissExpenses: Expense[] = [
    {
      id: 'sample_exp_swiss_cafe',
      tripId: swissTrip.id,
      merchant: 'Café de Ville Luzern',
      category: 'dining',
      localAmount: 38.5,
      localCurrency: 'CHF',
      homeAmount: swissExp1.homeAmount,
      homeCurrency,
      fxRateUsed: swissExp1.fxRateUsed,
      expenseDate: today,
      fxDate: today,
      paymentMethod: 'Travel Card',
      notes: 'Rösti & alpine hot chocolate by the lake',
      createdAt: nowIso,
    },
    {
      id: 'sample_exp_pilatus',
      tripId: swissTrip.id,
      merchant: 'Mount Pilatus Golden Round Trip',
      category: 'activities',
      localAmount: 94,
      localCurrency: 'CHF',
      homeAmount: swissExp2.homeAmount,
      homeCurrency,
      fxRateUsed: swissExp2.fxRateUsed,
      expenseDate: today,
      fxDate: today,
      paymentMethod: 'Travel Card',
      notes: 'Cogwheel railway + panorama gondola',
      createdAt: nowIso,
    },
    {
      id: 'sample_exp_milan_gelato',
      tripId: swissTrip.id,
      merchant: 'Duomo Espresso & Gelato',
      category: 'dining',
      localAmount: 24,
      localCurrency: 'EUR',
      homeAmount: swissExp3.homeAmount,
      homeCurrency,
      fxRateUsed: swissExp3.fxRateUsed,
      expenseDate: swissStart,
      fxDate: swissStart,
      paymentMethod: 'Cash',
      createdAt: nowIso,
    },
  ];

  const swissMemories: Memory[] = [
    {
      id: 'sample_mem_chapel_bridge',
      tripId: swissTrip.id,
      stopId: 'sample_stop_lucerne',
      title: 'Golden Hour at Chapel Bridge',
      note: 'Crisp mountain air, swans drifting under the wooden trusses, and snow peaks glowing pink behind Lucerne.',
      capturedAt: `${today}T17:30:00.000Z`,
      placeName: 'Kapellbrücke, Lucerne',
      illustrationKey: 'alpine',
      moodSticker: '🏔️ Alpine Magic',
      isHighlight: true,
      createdAt: nowIso,
    },
    {
      id: 'sample_mem_zurich_tram',
      tripId: swissTrip.id,
      stopId: 'sample_stop_zurich',
      title: 'Morning Tram Along the Limmat',
      note: 'First espresso in Old Town Zurich before catching the InterRegio south.',
      capturedAt: `${swissStart}T09:15:00.000Z`,
      placeName: 'Niederdorf, Zurich',
      illustrationKey: 'tram',
      moodSticker: '☕ Morning Ritual',
      isHighlight: false,
      createdAt: nowIso,
    },
  ];

  const swissVaultDocs: VaultDocument[] = [
    {
      id: 'sample_vault_schengen',
      tripId: swissTrip.id,
      category: 'visa',
      title: 'Schengen Tourist Visa (Sample)',
      referenceCode: 'CH-2026-88142',
      expiryDate: addDaysYmd(today, 90),
      notes: 'Multi-entry Schengen visa copy stored offline for border checks.',
      pageUris: [],
      isProtected: false,
      isPinned: true,
      createdAt: nowIso,
    },
    {
      id: 'sample_vault_swiss_pass',
      tripId: swissTrip.id,
      category: 'ticket_qr',
      title: 'Swiss Half Fare Card',
      referenceCode: 'SBB-HFC-4409',
      expiryDate: addDaysYmd(today, 25),
      notes: 'Show alongside passport on SBB trains & lake boats.',
      pageUris: [],
      isProtected: false,
      isPinned: true,
      createdAt: nowIso,
    },
  ];

  const swissPlanPlaces: TripPlanPlace[] = [
    {
      id: 'sample_place_chapel_bridge',
      tripId: swissTrip.id,
      title: 'Chapel Bridge (Kapellbrücke)',
      category: 'sight',
      dayNumber: 2,
      timeHint: '10:30',
      address: 'Kapellbrücke, 6002 Luzern, Switzerland',
      notes: 'Walk across early before tour buses arrive.',
      visited: true,
      sortOrder: 0,
      createdAt: nowIso,
    },
    {
      id: 'sample_place_pilatus',
      tripId: swissTrip.id,
      title: 'Mount Pilatus Cogwheel Railway',
      category: 'activity',
      dayNumber: 2,
      timeHint: '13:30',
      address: 'Alpnachstad, Switzerland',
      notes: 'World’s steepest cogwheel train — bring a windbreaker!',
      visited: false,
      sortOrder: 1,
      createdAt: nowIso,
    },
    {
      id: 'sample_place_mill_cafe',
      tripId: swissTrip.id,
      title: 'Mill’Feuille Riverside Cafe',
      category: 'cafe',
      dayNumber: 2,
      timeHint: '16:30',
      address: 'Mühlenplatz 6, 6004 Luzern',
      visited: false,
      sortOrder: 2,
      createdAt: nowIso,
    },
    {
      id: 'sample_place_duomo',
      tripId: swissTrip.id,
      title: 'Duomo di Milano Rooftop',
      category: 'sight',
      dayNumber: 4,
      timeHint: 'Sunset',
      address: 'Piazza del Duomo, Milano, Italy',
      visited: false,
      sortOrder: 3,
      createdAt: nowIso,
    },
  ];

  const swissPackingItems: PackingItem[] = [
    {
      id: 'sample_pack_passport',
      tripId: swissTrip.id,
      label: 'Passport & Schengen Visa Copy',
      category: 'documents',
      packed: true,
      quantity: 1,
      sortOrder: 0,
      createdAt: nowIso,
    },
    {
      id: 'sample_pack_adapter',
      tripId: swissTrip.id,
      label: 'Type-J Swiss / EU Power Adapter',
      category: 'tech',
      packed: true,
      quantity: 1,
      sortOrder: 1,
      createdAt: nowIso,
    },
    {
      id: 'sample_pack_shell',
      tripId: swissTrip.id,
      label: 'Waterproof Alpine Windbreaker',
      category: 'clothing',
      packed: true,
      quantity: 1,
      sortOrder: 2,
      createdAt: nowIso,
    },
    {
      id: 'sample_pack_powerbank',
      tripId: swissTrip.id,
      label: '20,000 mAh Power Bank (Cabin Bag)',
      category: 'tech',
      packed: false,
      quantity: 1,
      sortOrder: 3,
      createdAt: nowIso,
    },
  ];

  // =========================================================================
  // Sample Trip 2: Domestic Weekend Road Trip (Own Car + Odometer + Fuel/km)
  // =========================================================================
  const roadStart = addDaysYmd(today, -18);
  const roadEnd = addDaysYmd(today, -16);
  const roadBudget = convertCurrency(22000, 'INR', homeCurrency, rates).converted;

  const roadTrip: Trip = {
    id: SAMPLE_TRIP_IDS.MASINAGUDI_DRIVE,
    ownerId,
    title: 'Masinagudi Forest Drive',
    destinationCity: 'Masinagudi',
    destinationCountry: 'India',
    countryCode: 'IN',
    flagEmoji: '🇮🇳',
    startDate: roadStart,
    endDate: roadEnd,
    homeCurrency,
    budget: Math.round(roadBudget),
    vibe: 'forest',
    isShared: false,
    coTravelers: [],
    lat: 11.5736,
    lng: 76.6478,
    isSample: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const roadStops: TripStop[] = [
    {
      id: 'sample_stop_mysuru',
      tripId: roadTrip.id,
      cityName: 'Mysuru',
      startDate: roadStart,
      endDate: roadStart,
      sortOrder: 0,
      createdAt: nowIso,
    },
    {
      id: 'sample_stop_masinagudi',
      tripId: roadTrip.id,
      cityName: 'Masinagudi',
      startDate: roadStart,
      endDate: roadEnd,
      sortOrder: 1,
      createdAt: nowIso,
    },
  ];

  const roadTransports: TransportLeg[] = [
    {
      id: 'sample_trn_blr_masinagudi',
      tripId: roadTrip.id,
      mode: 'own_car',
      title: 'Mysuru Expressway → Bandipur Drive',
      operatorName: 'Self Drive',
      origin: 'Bengaluru',
      destination: 'Masinagudi',
      startDate: `${roadStart}T06:00`,
      endDate: `${roadEnd}T19:30`,
      seatOrVehicle: 'Honda Elevate • KA-01',
      odometerStart: 24180,
      odometerEnd: 24664,
      fuelLiters: 31.5,
      distanceKm: 484,
      notes: 'Round trip via Mysuru Expressway & Bandipur Tiger Reserve.',
      createdAt: nowIso,
    },
  ];

  const roadStayCost = toHome(12400, 'INR');
  const roadStays: Stay[] = [
    {
      id: 'sample_stay_jungle_hut',
      tripId: roadTrip.id,
      name: 'Jungle Hut Resort',
      stayType: 'resort',
      address: 'Bokkapuram, Masinagudi, Nilgiris, Tamil Nadu',
      confirmationCode: 'JH-4420',
      checkIn: roadStart,
      checkOut: roadEnd,
      nights: 2,
      costCash: 12400,
      currency: 'INR',
      homeCost: roadStayCost.homeAmount,
      fxDate: roadStart,
      paymentMethod: 'UPI',
      pointsRedeemed: 0,
      createdAt: nowIso,
    },
  ];

  const fuelExp = toHome(3240, 'INR');
  const tollExp = toHome(680, 'INR');
  const rastaExp = toHome(890, 'INR');
  const roadExpenses: Expense[] = [
    {
      id: 'sample_exp_hpcl_petrol',
      tripId: roadTrip.id,
      merchant: 'HPCL Highway Fuel Station',
      category: 'fuel',
      localAmount: 3240,
      localCurrency: 'INR',
      homeAmount: fuelExp.homeAmount,
      homeCurrency,
      fxRateUsed: fuelExp.fxRateUsed,
      expenseDate: roadStart,
      fxDate: roadStart,
      paymentMethod: 'Credit Card',
      notes: '31.5 L petrol full tank before Bandipur climb',
      createdAt: nowIso,
    },
    {
      id: 'sample_exp_fastag',
      tripId: roadTrip.id,
      merchant: 'NHAI FASTag (Mysuru Expressway)',
      category: 'fuel',
      localAmount: 680,
      localCurrency: 'INR',
      homeAmount: tollExp.homeAmount,
      homeCurrency,
      fxRateUsed: tollExp.fxRateUsed,
      expenseDate: roadStart,
      fxDate: roadStart,
      paymentMethod: 'FASTag / UPI',
      notes: 'Both-way expressway tolls',
      createdAt: nowIso,
    },
    {
      id: 'sample_exp_rasta_cafe',
      tripId: roadTrip.id,
      merchant: 'Rasta Cafe',
      category: 'dining',
      localAmount: 890,
      localCurrency: 'INR',
      homeAmount: rastaExp.homeAmount,
      homeCurrency,
      fxRateUsed: rastaExp.fxRateUsed,
      expenseDate: roadStart,
      fxDate: roadStart,
      paymentMethod: 'UPI',
      notes: 'Sunrise filter coffee & breakfast pitstop',
      createdAt: nowIso,
    },
  ];

  const roadMemories: Memory[] = [
    {
      id: 'sample_mem_bandipur_mist',
      tripId: roadTrip.id,
      stopId: 'sample_stop_masinagudi',
      title: 'Mist Over Bandipur Hairpins',
      note: 'Spotted a herd of spotted deer right by the forest road as the morning fog lifted over the Nilgiris.',
      capturedAt: `${roadStart}T10:20:00.000Z`,
      placeName: 'Bandipur–Mudumalai Road',
      illustrationKey: 'coast',
      moodSticker: '🌿 Road Trip Bliss',
      isHighlight: true,
      createdAt: nowIso,
    },
  ];

  const roadPlanPlaces: TripPlanPlace[] = [
    {
      id: 'sample_place_rasta',
      tripId: roadTrip.id,
      title: 'Rasta Cafe Breakfast Stop',
      category: 'cafe',
      dayNumber: 1,
      timeHint: '07:15',
      address: 'Mysuru Road, Ramanagara, Karnataka',
      visited: true,
      sortOrder: 0,
      createdAt: nowIso,
    },
    {
      id: 'sample_place_theppakadu',
      tripId: roadTrip.id,
      title: 'Theppakadu Elephant Camp',
      category: 'sight',
      dayNumber: 2,
      timeHint: '08:30',
      address: 'Mudumalai Tiger Reserve, Tamil Nadu',
      visited: true,
      sortOrder: 1,
      createdAt: nowIso,
    },
  ];

  const roadPackingItems: PackingItem[] = [
    {
      id: 'sample_pack_dl',
      tripId: roadTrip.id,
      label: 'Driving License & FASTag Balance Checked',
      category: 'road_trip',
      packed: true,
      quantity: 1,
      sortOrder: 0,
      createdAt: nowIso,
    },
    {
      id: 'sample_pack_inflator',
      tripId: roadTrip.id,
      label: 'Tyre Inflator & Car Charger',
      category: 'road_trip',
      packed: true,
      quantity: 1,
      sortOrder: 1,
      createdAt: nowIso,
    },
  ];

  const personalSampleVaultDocs: VaultDocument[] = [
    {
      id: 'sample_personal_vault_insurance',
      tripId: undefined,
      category: 'insurance',
      title: 'Global Travel Insurance (Sample)',
      referenceCode: 'WL-INS-90482',
      expiryDate: addDaysYmd(today, 180),
      notes: 'Emergency medical & trip delay policy stored offline in Personal Vault.',
      pageUris: [],
      isProtected: false,
      isPinned: true,
      createdAt: nowIso,
    },
  ];

  const sampleLoyaltyAccounts: LoyaltyAccount[] = [
    {
      id: 'sample_loyalty_miles_and_more',
      programName: 'Miles & More (Sample)',
      category: 'airline',
      memberNumber: '2220-8491-0042',
      tier: 'Frequent Traveller',
      balance: 5080,
      unitLabel: 'mi',
      updatedAt: nowIso,
    },
  ];

  return {
    trips: [swissTrip, roadTrip],
    flights: swissFlights,
    transports: [...swissTransports, ...roadTransports],
    stops: [...swissStops, ...roadStops],
    stays: [...swissStays, ...roadStays],
    expenses: [...swissExpenses, ...roadExpenses],
    memories: [...swissMemories, ...roadMemories],
    vaultDocs: [...swissVaultDocs, ...personalSampleVaultDocs],
    loyaltyAccounts: sampleLoyaltyAccounts,
    planPlaces: [...swissPlanPlaces, ...roadPlanPlaces],
    packingItems: [...swissPackingItems, ...roadPackingItems],
  };
}
