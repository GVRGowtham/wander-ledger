import {
  extractPortableSnapshotAndMedia,
  mergeBackupSnapshots,
  remapSnapshotMediaToDevice,
} from '../services/driveBackupHelpers';
import { LocalBackupSnapshot } from '../services/cloudSyncMappers';
import { buildActiveTripTodaySummary } from '../services/todayModeService';
import { parseVaultDocMetadataFromOcr } from '../services/vaultService';
import { Flight, Stay, TransportLeg, Trip, VaultDocument } from '../types/models';

const BASE_TRIP: Trip = {
  id: 'trip_eu',
  ownerId: 'user_1',
  title: 'Swiss Alps & Italy',
  destinationCity: 'Zurich',
  destinationCountry: 'Switzerland, Italy',
  countryCode: 'CH',
  flagEmoji: '🇨🇭',
  startDate: '2026-07-01',
  endDate: '2026-07-08',
  homeCurrency: 'INR',
  budget: 250000,
  vibe: 'alpine',
  isShared: false,
  coTravelers: [],
  lat: 47.3769,
  lng: 8.5417,
  createdAt: '2026-06-01T10:00:00Z',
  updatedAt: '2026-06-01T10:00:00Z',
};

describe('v0.11.0 Travel Vault OCR Metadata Parser', () => {
  test('detects Schengen Visa PDF with ref code, expiry, and default biometric lock', () => {
    const ocr = `
      SCHENGEN VISA - TYPE C
      Visa Number: CHE9876543
      Valid Until: 15 Aug 2026
      Multiple Entry Tourist Visa
    `;
    const meta = parseVaultDocMetadataFromOcr(ocr, 'schengen_visa_2026.pdf');
    expect(meta.isLikelyVaultDoc).toBe(true);
    expect(meta.category).toBe('visa');
    expect(meta.title).toBe('Schengen Visa');
    expect(meta.referenceCode).toBe('CHE9876543');
    expect(meta.expiryDate).toBe('2026-08-15');
    expect(meta.defaultProtected).toBe(true);
  });

  test('detects Travel Insurance Policy with policy number and coverage end date', () => {
    const ocr = `
      TATA AIG TRAVEL INSURANCE
      Certificate of Insurance
      Policy No: TA-99441122
      Coverage Until: 2026-07-12
      Emergency Medical Cover USD 250,000
    `;
    const meta = parseVaultDocMetadataFromOcr(ocr);
    expect(meta.isLikelyVaultDoc).toBe(true);
    expect(meta.category).toBe('insurance');
    expect(meta.referenceCode).toBe('TA-99441122');
    expect(meta.expiryDate).toBe('2026-07-12');
    expect(meta.defaultProtected).toBe(false);
  });

  test('detects Passport MRZ and defaults biometric protection ON', () => {
    const ocr = `
      REPUBLIC OF INDIA PASSPORT
      Passport No: Z4455667
      Date of Expiry: 20/03/2034
      P<INDGOWTHAM<<GVR<<<<<<<<<<<<<<<<<<<<<
    `;
    const meta = parseVaultDocMetadataFromOcr(ocr);
    expect(meta.isLikelyVaultDoc).toBe(true);
    expect(meta.category).toBe('passport_id');
    expect(meta.title).toBe('Passport Copy');
    expect(meta.referenceCode).toBe('Z4455667');
    expect(meta.expiryDate).toBe('2034-03-20');
    expect(meta.defaultProtected).toBe(true);
  });

  test('detects Swiss Travel Pass as ticket_qr', () => {
    const ocr = `
      SBB CFF FFS
      Swiss Travel Pass - 8 Days Consecutive
      Reference Code: STP884422
      Valid Until: 08 Jul 2026
    `;
    const meta = parseVaultDocMetadataFromOcr(ocr);
    expect(meta.isLikelyVaultDoc).toBe(true);
    expect(meta.category).toBe('ticket_qr');
    expect(meta.title).toBe('Swiss Travel Pass');
    expect(meta.referenceCode).toBe('STP884422');
    expect(meta.expiryDate).toBe('2026-07-08');
  });

  test('does NOT misclassify a normal cafe bill as a Vault Doc', () => {
    const ocr = `
      BLUE TOKAI COFFEE ROASTERS
      Cappuccino 250.00
      Croissant 220.00
      Grand Total: Rs 470.00
    `;
    const meta = parseVaultDocMetadataFromOcr(ocr);
    expect(meta.isLikelyVaultDoc).toBe(false);
  });
});

describe('v0.11.0 Active Trip "Today / Up Next" Mode', () => {
  const flights: Flight[] = [
    {
      id: 'flt_1',
      tripId: 'trip_eu',
      airlineCode: 'LX',
      airlineName: 'SWISS',
      flightNumber: 'LX 155',
      pnr: 'ABC123',
      originIata: 'BOM',
      originCity: 'Mumbai',
      destIata: 'ZRH',
      destCity: 'Zurich',
      departureTime: '2026-07-01T02:15:00',
      arrivalTime: '2026-07-01T07:35:00',
      durationMinutes: 530,
      seat: '14A',
      distanceMiles: 4050,
      milesEarned: 4050,
      status: 'scheduled',
      enrichedOnline: false,
      createdAt: '2026-06-01T10:00:00Z',
    },
    {
      id: 'flt_2',
      tripId: 'trip_eu',
      airlineCode: 'LX',
      airlineName: 'SWISS',
      flightNumber: 'LX 1628',
      pnr: 'XYZ789',
      originIata: 'ZRH',
      originCity: 'Zurich',
      destIata: 'MXP',
      destCity: 'Milan',
      departureTime: '2026-07-04T09:10:00',
      arrivalTime: '2026-07-04T10:15:00',
      durationMinutes: 65,
      seat: '8F',
      distanceMiles: 135,
      milesEarned: 135,
      status: 'scheduled',
      enrichedOnline: false,
      createdAt: '2026-06-01T10:00:00Z',
    },
  ];

  const stays: Stay[] = [
    {
      id: 'stay_1',
      tripId: 'trip_eu',
      name: 'Hotel Schweizerhof Luzern',
      stayType: 'hotel',
      confirmationCode: 'LUZ442',
      checkIn: '2026-07-03',
      checkOut: '2026-07-05',
      nights: 2,
      costCash: 640,
      currency: 'CHF',
      homeCost: 62000,
      pointsRedeemed: 0,
      createdAt: '2026-06-01T10:00:00Z',
    },
  ];

  const transports: TransportLeg[] = [
    {
      id: 'trn_1',
      tripId: 'trip_eu',
      mode: 'train',
      title: 'IR Lucerne Express',
      origin: 'Zurich HB',
      destination: 'Lucerne',
      startDate: '2026-07-03',
      referenceCode: 'SBB991',
      createdAt: '2026-06-01T10:00:00Z',
    },
  ];

  const vaultDocs: VaultDocument[] = [
    {
      id: 'vlt_1',
      tripId: 'trip_eu',
      category: 'visa',
      title: 'Schengen Visa',
      referenceCode: 'CHE9876543',
      pageUris: ['file:///app/vault/trip_eu/vlt_1_p0.jpg'],
      isProtected: true,
      isPinned: true,
      createdAt: '2026-06-02T10:00:00Z',
    },
    {
      id: 'vlt_2',
      tripId: 'trip_eu',
      category: 'voucher',
      title: 'Old Receipt Backup',
      pageUris: ['file:///app/vault/trip_eu/vlt_2_p0.jpg'],
      isProtected: false,
      isPinned: false,
      createdAt: '2026-06-02T10:00:00Z',
    },
  ];

  test('active trip shows Today Day X of Y, next 48h flight, today check-in stay, and pinned docs', () => {
    const summary = buildActiveTripTodaySummary({
      trip: BASE_TRIP,
      flights,
      transports,
      stays,
      vaultDocs,
      todayYmd: '2026-07-03',
    });

    expect(summary.shouldShow).toBe(true);
    expect(summary.mode).toBe('active');
    expect(summary.badgeLabel).toBe('TODAY · DAY 3 OF 8');
    expect(summary.nextFlight?.id).toBe('flt_2');
    expect(summary.nextTransport?.id).toBe('trn_1');
    expect(summary.todayStay?.id).toBe('stay_1');
    expect(summary.stayStatusLabel).toBe('Check-in Today');
    expect(summary.pinnedDocs.map((d) => d.id)).toEqual(['vlt_1']);
  });

  test('departing-tomorrow trip surfaces DEPARTS TOMORROW mode with next flight', () => {
    const summary = buildActiveTripTodaySummary({
      trip: BASE_TRIP,
      flights,
      transports,
      stays,
      vaultDocs,
      todayYmd: '2026-06-30',
    });

    expect(summary.shouldShow).toBe(true);
    expect(summary.mode).toBe('departing_soon');
    expect(summary.badgeLabel).toBe('DEPARTS TOMORROW');
    expect(summary.nextFlight?.id).toBe('flt_1');
  });

  test('past trips and far-future trips hide Today mode cleanly', () => {
    const past = buildActiveTripTodaySummary({
      trip: BASE_TRIP,
      flights,
      transports,
      stays,
      vaultDocs,
      todayYmd: '2026-07-15',
    });
    expect(past.shouldShow).toBe(false);
    expect(past.mode).toBe('inactive');

    const farFuture = buildActiveTripTodaySummary({
      trip: BASE_TRIP,
      flights,
      transports,
      stays,
      vaultDocs,
      todayYmd: '2026-06-20',
    });
    expect(farFuture.shouldShow).toBe(false);
  });
});

describe('v0.11.0 Travel Vault Google Drive Backup Portability & Merge', () => {
  const OLD_BASE = 'file:///data/user/0/com.wanderledger.app/files/';
  const NEW_BASE = 'file:///data/user/0/com.wanderledger.app.new/files/';

  test('extracts portable vault media paths, remaps on restore, and merges vault docs + custom cards', () => {
    const personalPassport: VaultDocument = {
      id: 'vlt_passport',
      category: 'passport_id',
      title: 'Passport Copy',
      referenceCode: 'Z4455667',
      pageUris: [
        `${OLD_BASE}vault/personal/vlt_passport_p0_123.jpg`,
        `${OLD_BASE}vault/personal/vlt_passport_p1_124.jpg`,
      ],
      isProtected: true,
      isPinned: false,
      createdAt: '2026-06-01T10:00:00Z',
    };

    const tripVisa: VaultDocument = {
      id: 'vlt_visa',
      tripId: 'trip_eu',
      category: 'visa',
      title: 'Schengen Visa',
      pageUris: [`${OLD_BASE}vault/trip_eu/vlt_visa_p0_125.jpg`],
      isProtected: true,
      isPinned: true,
      createdAt: '2026-06-02T10:00:00Z',
    };

    const snapshot: LocalBackupSnapshot = {
      schemaVersion: 2,
      app: "Wanderer's Ledger",
      exportedAt: '2026-06-05T10:00:00Z',
      trips: [BASE_TRIP],
      flights: [],
      transports: [],
      stops: [],
      stays: [],
      expenses: [],
      memories: [],
      vaultDocuments: [personalPassport, tripVisa],
      loyaltyAccounts: [],
      customPaymentMethods: ['HDFC Infinia', 'Niyo Forex'],
    };

    const { portableSnapshot, localMedia } = extractPortableSnapshotAndMedia(snapshot, OLD_BASE);
    expect(localMedia).toHaveLength(3);
    expect(localMedia.every((m) => m.kind === 'vault')).toBe(true);
    expect(portableSnapshot.vaultDocuments?.[0].pageUris).toEqual([
      'vault/personal/vlt_passport_p0_123.jpg',
      'vault/personal/vlt_passport_p1_124.jpg',
    ]);
    expect(portableSnapshot.vaultDocuments?.[1].pageUris).toEqual([
      'vault/trip_eu/vlt_visa_p0_125.jpg',
    ]);

    const remapped = remapSnapshotMediaToDevice(portableSnapshot, NEW_BASE);
    expect(remapped.vaultDocuments?.[0].pageUris[0]).toBe(
      `${NEW_BASE}vault/personal/vlt_passport_p0_123.jpg`
    );
    expect(remapped.vaultDocuments?.[1].pageUris[0]).toBe(
      `${NEW_BASE}vault/trip_eu/vlt_visa_p0_125.jpg`
    );

    const localSnapshot: LocalBackupSnapshot = {
      schemaVersion: 2,
      app: "Wanderer's Ledger",
      exportedAt: '2026-06-04T10:00:00Z',
      trips: [BASE_TRIP],
      flights: [],
      transports: [],
      stops: [],
      stays: [],
      expenses: [],
      memories: [],
      vaultDocuments: [tripVisa],
      loyaltyAccounts: [],
      customPaymentMethods: ['Amex Platinum'],
    };

    const merged = mergeBackupSnapshots(localSnapshot, remapped);
    expect(merged.vaultDocuments?.map((d) => d.id).sort()).toEqual(['vlt_passport', 'vlt_visa']);
    expect(merged.customPaymentMethods).toEqual(['Amex Platinum', 'HDFC Infinia', 'Niyo Forex']);
  });
});
