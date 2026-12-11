import {
  Expense,
  Flight,
  Stay,
  TransportLeg,
  Trip,
  TripPlanPlace,
  TripStop,
  VaultDocument,
} from '../types/models';
import {
  isInternationalTrip,
  resolveTripForeignCurrency,
} from './multimodalService';
import { getPlannedPlacesForToday } from './planAndPackingService';
import { getTodayYmd, normalizeYmdDate } from './spendCurrencyUtils';

export type TodayStayStatus = 'Check-in Today' | 'Staying Tonight' | 'Check-out Today' | 'Upcoming Stay';

export interface ActiveTripTodaySummary {
  shouldShow: boolean;
  mode: 'active' | 'departing_soon' | 'inactive';
  badgeLabel: string;
  daysUntilDeparture: number;
  dayNumber: number;
  totalDays: number;
  nextFlight: Flight | null;
  nextTransport: TransportLeg | null;
  todayStay: Stay | null;
  stayStatusLabel: TodayStayStatus | null;
  pinnedDocs: VaultDocument[];
  todayPlaces: TripPlanPlace[];
  isFallbackAnytimePlaces: boolean;
  isInternational: boolean;
  suggestedForeignCurrency: string;
}

function diffDaysYmd(fromYmd: string, toYmd: string): number {
  const a = Date.parse(`${fromYmd}T12:00:00Z`);
  const b = Date.parse(`${toYmd}T12:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86400000);
}

function addDaysYmd(baseYmd: string, delta: number): string {
  const ms = Date.parse(`${baseYmd}T12:00:00Z`);
  if (Number.isNaN(ms)) return baseYmd;
  return new Date(ms + delta * 86400000).toISOString().slice(0, 10);
}

/**
 * Computes the pinned "Today / Up Next" travel-day briefing for a trip.
 * Surfaces automatically when the trip is Active (`startDate <= today <= endDate`)
 * OR departing within 48 hours (`1 <= daysUntilDeparture <= 2`).
 */
export function buildActiveTripTodaySummary(input: {
  trip: Trip;
  flights: Flight[];
  transports: TransportLeg[];
  stays: Stay[];
  vaultDocs: VaultDocument[];
  planPlaces?: TripPlanPlace[];
  stops?: TripStop[];
  expenses?: Expense[];
  homeCurrency?: string;
  todayYmd?: string;
}): ActiveTripTodaySummary {
  const today = normalizeYmdDate(input.todayYmd) ?? getTodayYmd();
  const start = normalizeYmdDate(input.trip.startDate) ?? today;
  const end = normalizeYmdDate(input.trip.endDate) ?? start;
  const homeCurrency = (input.homeCurrency || input.trip.homeCurrency || 'USD').toUpperCase();

  const totalDays = Math.max(1, diffDaysYmd(start, end) + 1);
  const daysUntilDeparture = diffDaysYmd(today, start);
  const isActive = today >= start && today <= end;
  const isDepartingSoon = !isActive && daysUntilDeparture >= 1 && daysUntilDeparture <= 2;
  const shouldShow = isActive || isDepartingSoon;

  const isInternational = isInternationalTrip({
    trip: input.trip,
    flights: input.flights,
    transports: input.transports,
    stops: input.stops,
    expenses: input.expenses,
    stays: input.stays,
    homeCurrency,
  });
  const suggestedForeignCurrency = resolveTripForeignCurrency({
    trip: input.trip,
    flights: input.flights,
    transports: input.transports,
    stops: input.stops,
    expenses: input.expenses,
    stays: input.stays,
    homeCurrency,
  });

  if (!shouldShow) {
    return {
      shouldShow: false,
      mode: 'inactive',
      badgeLabel: '',
      daysUntilDeparture,
      dayNumber: 0,
      totalDays,
      nextFlight: null,
      nextTransport: null,
      todayStay: null,
      stayStatusLabel: null,
      pinnedDocs: [],
      todayPlaces: [],
      isFallbackAnytimePlaces: false,
      isInternational,
      suggestedForeignCurrency,
    };
  }

  const dayNumber = isActive ? Math.max(1, Math.min(totalDays, diffDaysYmd(start, today) + 1)) : 0;
  const badgeLabel = isActive
    ? `TODAY · DAY ${dayNumber} OF ${totalDays}`
    : daysUntilDeparture === 1
      ? 'DEPARTS TOMORROW'
      : `DEPARTS IN ${daysUntilDeparture} DAYS`;

  const horizonYmd = addDaysYmd(today, 2);

  // Next flight departing today or within the next 48 hours (chronologically)
  const upcomingFlights = [...input.flights]
    .filter((f) => {
      const fDate = (f.departureTime || '').slice(0, 10);
      return fDate >= today && fDate <= horizonYmd;
    })
    .sort((a, b) => (a.departureTime || '').localeCompare(b.departureTime || ''));
  const nextFlight = upcomingFlights[0] ?? null;

  // Next ground/sea transport departing today or within 48 hours
  const upcomingTransports = [...input.transports]
    .filter((t) => {
      const tDate = (t.startDate || '').slice(0, 10);
      return tDate >= today && tDate <= horizonYmd;
    })
    .sort((a, b) => (a.startDate || '').localeCompare(b.startDate || ''));
  const nextTransport = upcomingTransports[0] ?? null;

  // Today's stay (check-in today > staying tonight > check-out today > check-in within 48h)
  let todayStay: Stay | null = null;
  let stayStatusLabel: TodayStayStatus | null = null;

  const sortedStays = [...input.stays].sort((a, b) => a.checkIn.localeCompare(b.checkIn));
  for (const s of sortedStays) {
    const ci = (s.checkIn || '').slice(0, 10);
    const co = (s.checkOut || '').slice(0, 10);
    if (ci === today) {
      todayStay = s;
      stayStatusLabel = 'Check-in Today';
      break;
    }
    if (ci < today && co > today) {
      todayStay = s;
      stayStatusLabel = 'Staying Tonight';
      break;
    }
    if (co === today) {
      todayStay = s;
      stayStatusLabel = 'Check-out Today';
    }
  }
  if (!todayStay && isDepartingSoon) {
    const soonStay = sortedStays.find((s) => {
      const ci = (s.checkIn || '').slice(0, 10);
      return ci >= today && ci <= horizonYmd;
    });
    if (soonStay) {
      todayStay = soonStay;
      stayStatusLabel = 'Upcoming Stay';
    }
  }

  // Pinned Vault docs first; if none pinned yet, surface up to 2 most recent trip docs
  const explicitlyPinned = input.vaultDocs.filter((d) => d.isPinned);
  const pinnedDocs =
    explicitlyPinned.length > 0 ? explicitlyPinned.slice(0, 6) : input.vaultDocs.slice(0, 2);

  // Today's planned places (active trip -> today's dayNumber; departing soon -> Day 1)
  const planResult = getPlannedPlacesForToday(input.trip, input.planPlaces ?? [], today);

  return {
    shouldShow: true,
    mode: isActive ? 'active' : 'departing_soon',
    badgeLabel,
    daysUntilDeparture,
    dayNumber,
    totalDays,
    nextFlight,
    nextTransport,
    todayStay,
    stayStatusLabel,
    pinnedDocs,
    todayPlaces: planResult.places,
    isFallbackAnytimePlaces: planResult.isFallbackAnytime,
    isInternational,
    suggestedForeignCurrency,
  };
}
