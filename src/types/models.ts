export type TripVibe =
  | 'japan'
  | 'coastal'
  | 'alpine'
  | 'forest'
  | 'tropical'
  | 'desert'
  | 'city';

export type TripStatus = 'active' | 'upcoming' | 'past';

export type DistanceUnit = 'mi' | 'km';

export type ExpenseCategory =
  | 'lodging'
  | 'dining'
  | 'transit'
  | 'flights'
  | 'fuel'
  | 'activities'
  | 'shopping'
  | 'other';

export type TransportMode = 'train' | 'bus' | 'ferry' | 'rental_car' | 'own_car';

export interface UserProfile {
  id: string;
  email: string;
  displayName: string;
  avatarInitials: string;
  avatarUrl?: string;
  homeCurrency: string;
  distanceUnit: DistanceUnit;
  wifiOnlyPhotoSync: boolean;
  authMode: 'google' | 'local_test';
  lastSyncedAt?: string;
}

export type CoTravelerRole = 'editor' | 'viewer';

export type TripAccessRole = 'owner' | 'editor' | 'viewer';

export interface Trip {
  id: string;
  ownerId: string;
  title: string;
  destinationCity: string;
  destinationCountry: string;
  countryCode: string;
  flagEmoji: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  homeCurrency: string;
  budget: number;
  vibe: TripVibe;
  coverPhotoUri?: string;
  isShared: boolean;
  shareToken?: string;
  coTravelers: string[]; // display names or emails
  coTravelerRoles?: Record<string, CoTravelerRole>; // lowercase email/name -> 'editor' | 'viewer'
  lat: number;
  lng: number;
  isSample?: boolean; // true = built-in demo trip, strictly excluded from Drive backups
  createdAt: string;
  updatedAt: string;
}

export interface Flight {
  id: string;
  tripId: string;
  airlineCode: string;
  airlineName: string;
  flightNumber: string;
  pnr?: string;
  originIata: string;
  originCity: string;
  destIata: string;
  destCity: string;
  departureTime: string; // ISO string or YYYY-MM-DDTHH:mm
  arrivalTime: string;
  originTz?: string; // Optional local timezone label e.g. IST (+5:30), CET (+1)
  destTz?: string;
  durationMinutes: number;
  seat?: string;
  cabinClass?: string;
  terminal?: string;
  gate?: string;
  aircraft?: string;
  status: 'scheduled' | 'completed' | 'delayed';
  distanceMiles: number;
  milesEarned: number;
  loyaltyProgram?: string;
  frequentFlyerNumber?: string;
  enrichedOnline: boolean;
  rawBarcode?: string;
  createdAt: string;
}

export interface TransportLeg {
  id: string;
  tripId: string;
  mode: TransportMode;
  title: string; // e.g., "SBB InterCity 8" / "Sixt VW Golf" / "Road Trip in Swift"
  operatorName?: string; // e.g., "IRCTC", "SBB", "Sixt", "Hertz"
  referenceCode?: string; // PNR / Train No / Booking Ref
  origin: string; // e.g., "Zurich HB" / "Bengaluru"
  destination: string; // e.g., "Lucerne" / "Coorg"
  startDate: string; // YYYY-MM-DD or YYYY-MM-DDTHH:mm
  endDate?: string; // YYYY-MM-DD or YYYY-MM-DDTHH:mm
  seatOrVehicle?: string; // e.g., "Coach B4 • 32" or "VW Golf" or "KA-01-XX"
  platformOrGate?: string; // e.g., "Platform 7" / "Bay 12"
  boardingPoint?: string; // e.g., "Majestic Bus Stand, Gate 3" / "Zurich HB"
  dropPoint?: string; // e.g., "Madikeri Private Stand" / "Luzern Bahnhof"
  odometerStart?: number; // Car/road-trip start reading (km or mi per trip distance)
  odometerEnd?: number; // Car/road-trip end reading
  fuelLiters?: number; // Optional fuel consumed in liters for km/L efficiency
  distanceKm?: number; // Stored canonically in km, displayed in user's km/mi preference
  costAmount?: number; // Ticket / rental cost in local currency
  currency?: string;
  homeCost?: number; // Converted cost in trip home currency
  fxDate?: string; // YYYY-MM-DD payment/booking date whose FX rate is locked
  payLater?: boolean; // true = unpaid / pay-at-pickup booking (uses live rate until startDate)
  paymentMethod?: string;
  notes?: string;
  createdAt: string;
}

export type PlanPlaceCategory =
  | 'sight'
  | 'food'
  | 'cafe'
  | 'shop'
  | 'activity'
  | 'other';

export interface TripPlanPlace {
  id: string;
  tripId: string;
  title: string;
  category: PlanPlaceCategory;
  dayNumber?: number; // 1..N for scheduled Day #, undefined = Anytime
  timeHint?: string; // e.g., "09:30" or "Sunset"
  address?: string;
  mapUrl?: string;
  notes?: string;
  visited: boolean;
  sortOrder: number;
  createdAt: string;
}

export type PackingCategory =
  | 'essentials'
  | 'documents'
  | 'clothing'
  | 'tech'
  | 'toiletries'
  | 'road_trip'
  | 'other';

export interface PackingItem {
  id: string;
  tripId: string;
  label: string;
  category: PackingCategory;
  packed: boolean;
  quantity?: number;
  sortOrder: number;
  createdAt: string;
}

export interface PackingTemplateItem {
  label: string;
  category: PackingCategory;
  quantity?: number;
}

export interface PackingTemplate {
  id: string;
  name: string;
  emoji: string;
  items: PackingTemplateItem[];
  isBuiltIn?: boolean;
  createdAt: string;
}

export interface TripStop {
  id: string;
  tripId: string;
  cityName: string;
  startDate?: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD
  sortOrder: number;
  createdAt: string;
}

export interface Stay {
  id: string;
  tripId: string;
  name: string;
  stayType: 'hotel' | 'airbnb' | 'ryokan' | 'hostel' | 'resort';
  address?: string;
  confirmationCode?: string;
  checkIn: string; // YYYY-MM-DD
  checkOut: string; // YYYY-MM-DD
  nights: number;
  costCash: number;
  currency: string;
  homeCost: number;
  fxDate?: string; // YYYY-MM-DD payment/booking date whose FX rate is locked
  payLater?: boolean; // true = pay-at-property future stay (uses live rate until checkIn)
  paymentMethod?: string;
  pointsRedeemed: number;
  pointsProgram?: string;
  cashValueEstimate?: number;
  receiptUri?: string;
  notes?: string;
  createdAt: string;
}

export interface Expense {
  id: string;
  tripId: string;
  merchant: string;
  category: ExpenseCategory;
  localAmount: number;
  localCurrency: string;
  homeAmount: number;
  homeCurrency: string;
  fxRateUsed: number;
  expenseDate: string; // YYYY-MM-DD
  fxDate?: string; // YYYY-MM-DD payment/booking date whose FX rate is locked
  payLater?: boolean; // true = unpaid future booking (uses live rate until expenseDate)
  paymentMethod?: string;
  pointsEarned?: number;
  splitWays?: number; // Optional solo split divisor (e.g. 2, 3, 4); localAmount stores YOUR share
  billTotalLocal?: number; // Original full bill amount in localCurrency when splitWays > 1
  receiptUri?: string; // Private by default; visible to Editor co-travelers when isShared is true
  receiptRawText?: string;
  notes?: string;
  isShared?: boolean; // false/undefined = Personal (only creator), true = Shared with Editor co-travelers
  authorId?: string;
  authorName?: string;
  createdAt: string;
}

export interface Memory {
  id: string;
  tripId: string;
  stopId?: string; // Optional TripStop / hop tag
  title: string;
  note: string;
  capturedAt: string; // ISO date or YYYY-MM-DDTHH:mm
  placeName?: string;
  lat?: number;
  lng?: number;
  photoUri?: string;
  thumbUri?: string;
  illustrationKey?: 'torii' | 'matcha' | 'coast' | 'alpine' | 'tram' | 'beach';
  moodSticker: string; // e.g. '🌅 Core Memory'
  isHighlight: boolean;
  authorName?: string;
  createdAt: string;
}

export type VaultDocCategory =
  | 'passport_id'
  | 'visa'
  | 'insurance'
  | 'voucher'
  | 'ticket_qr'
  | 'rental'
  | 'other';

export interface VaultDocument {
  id: string;
  tripId?: string; // undefined = evergreen Personal Travel Vault (Passport tab)
  category: VaultDocCategory;
  title: string;
  referenceCode?: string;
  expiryDate?: string; // YYYY-MM-DD
  notes?: string;
  pageUris: string[]; // offline persisted local JPEG/PNG pages (1+ pages)
  isProtected: boolean; // true = prompt fingerprint / face / device PIN before viewing
  isPinned: boolean; // true = surfaced on Active Trip "Today / Up Next" card
  createdAt: string;
}

export interface LoyaltyAccount {
  id: string;
  programName: string;
  category: 'airline' | 'hotel' | 'rail' | 'card';
  memberNumber?: string;
  tier?: string; // e.g., Gold, Platinum, Senator
  balance: number;
  unitLabel: 'mi' | 'pts';
  updatedAt: string;
}

export interface ParsedFlightLeg {
  airlineCode: string;
  airlineName: string;
  flightNumber: string;
  originIata: string;
  destIata: string;
  flightDate: string; // YYYY-MM-DD
  departureTimeHm?: string; // HH:MM (24h, optional)
  seat?: string;
  cabinClass?: string;
  distanceMiles: number;
  estimatedDurationMin: number;
  loyaltyProgram: string;
}

export interface ParsedBoardingPass {
  kind: 'boarding_pass';
  source?: 'barcode' | 'ocr';
  passengerName: string;
  pnr: string;
  originIata: string;
  destIata: string;
  airlineCode: string;
  airlineName: string;
  flightNumber: string;
  flightDate: string; // YYYY-MM-DD
  departureTimeHm?: string; // HH:MM (24h, optional)
  cabinClass: string;
  seat: string;
  frequentFlyerAirline?: string;
  frequentFlyerNumber?: string;
  distanceMiles: number;
  estimatedDurationMin: number;
  loyaltyProgram: string;
  rawBarcode: string;
  ticketAmount?: number;
  ticketCurrency?: string;
  /** Document issue / booking date (YYYY-MM-DD) when present on e-tickets, used as default FX lock date. */
  bookingDate?: string;
  /** All flight legs when a booking confirmation PDF contains multi-leg / round-trip flights. */
  legs?: ParsedFlightLeg[];
  rawText?: string;
  imageUri?: string;
}

export interface ParsedReceipt {
  kind: 'receipt';
  merchant: string;
  amount: number;
  currency: string;
  date: string; // YYYY-MM-DD
  category: ExpenseCategory;
  rawText: string;
  imageUri?: string;
}

export interface ParsedHotelConfirmation {
  kind: 'hotel';
  hotelName: string;
  confirmationCode?: string;
  checkIn: string; // YYYY-MM-DD
  checkOut: string; // YYYY-MM-DD
  nights: number;
  totalAmount: number;
  currency: string;
  address?: string;
  cityHint?: string;
  rawText: string;
  imageUri?: string;
}

export interface ParsedTransport {
  kind: 'transport';
  mode: 'train' | 'bus' | 'ferry' | 'rental_car';
  operatorName: string;
  origin: string;
  destination: string;
  startDate: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD
  referenceCode?: string;
  seatOrVehicle?: string;
  totalAmount: number;
  currency: string;
  rawText: string;
  imageUri?: string;
}

export type ScanResult =
  | ParsedBoardingPass
  | ParsedReceipt
  | ParsedHotelConfirmation
  | ParsedTransport;

export interface IncomingSharePayload {
  id: string;
  imageUris: string[];
  imageFileNames?: (string | undefined)[];
  pdfUri?: string;
  text?: string;
  fileName?: string;
}

export interface TripSummaryStats {
  totalSpentHome: number;
  totalMilesFlown: number;
  totalDistanceKm: number;
  totalPointsEarned: number;
  memoriesCount: number;
  flightsCount: number;
  transportsCount: number;
  staysCount: number;
  receiptsCount: number;
}
