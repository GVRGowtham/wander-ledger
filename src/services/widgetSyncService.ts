import type { TravelWidgetPayload } from '../../modules/travel-widget';
import {
  Flight,
  Stay,
  TransportLeg,
  Trip,
  TripPlanPlace,
  VaultDocument,
} from '../types/models';
import {
  getTransportModeEmoji,
  getTransportModeLabel,
} from './distanceUtils';
import { getTodayYmd, normalizeYmdDate } from './spendCurrencyUtils';
import { buildActiveTripTodaySummary } from './todayModeService';

export type { TravelWidgetPayload };

export interface BuildWidgetPayloadInput {
  trips: Trip[];
  flights: Flight[];
  transports: TransportLeg[];
  stays: Stay[];
  vaultDocs: VaultDocument[];
  planPlaces: TripPlanPlace[];
  todayYmd?: string;
}

export type WidgetDeepLinkAction =
  | { type: 'trip'; tripId: string }
  | { type: 'quick_add'; tripId?: string }
  | { type: 'vault'; tripId?: string }
  | { type: 'home' };

const SHORT_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

function diffDaysYmd(fromYmd: string, toYmd: string): number {
  const a = Date.parse(`${fromYmd}T12:00:00Z`);
  const b = Date.parse(`${toYmd}T12:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86400000);
}

function formatShortMonthDay(ymd: string): string {
  const match = ymd.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return ymd;
  const m = parseInt(match[2], 10) - 1;
  const d = parseInt(match[3], 10);
  if (m < 0 || m > 11) return ymd;
  return `${SHORT_MONTHS[m]} ${d}`;
}

function extractTimeHm(iso?: string): string | null {
  if (!iso) return null;
  const m = iso.match(/T(\d{2}:\d{2})/);
  return m ? m[1] : null;
}

function formatTripHeaderTitle(trip: Trip): string {
  const flag = (trip.flagEmoji || '').trim();
  const title = (trip.title || trip.destinationCity || 'Trip').trim();
  if (!flag || title.includes(flag)) return title;
  return `${flag} ${title}`;
}

function formatFlightHeadline(flight: Flight): string {
  const code = (flight.flightNumber || `${flight.airlineCode}`).trim();
  const route = `${flight.originIata || flight.originCity} → ${flight.destIata || flight.destCity}`;
  const hm = extractTimeHm(flight.departureTime);
  const tail = flight.gate
    ? ` · Gate ${flight.gate}`
    : hm
      ? ` · ${hm}`
      : '';
  return `✈️ ${code} · ${route}${tail}`;
}

function formatTransportHeadline(leg: TransportLeg): string {
  const emoji = getTransportModeEmoji(leg.mode);
  const label = (leg.title || leg.operatorName || getTransportModeLabel(leg.mode)).trim();
  const route =
    leg.origin && leg.destination
      ? ` · ${leg.origin} → ${leg.destination}`
      : '';
  const platform = leg.platformOrGate ? ` · ${leg.platformOrGate}` : '';
  return `${emoji} ${label}${route}${platform}`;
}

function compareIsoStrings(a?: string, b?: string): number {
  const na = (a || '9999-12-31T23:59').trim();
  const nb = (b || '9999-12-31T23:59').trim();
  return na.localeCompare(nb);
}

function selectEffectiveWidgetTrips(trips: Trip[]): Trip[] {
  const realTrips = trips.filter((t) => t.isSample !== true);
  return realTrips.length > 0 ? realTrips : trips;
}

/**
 * Pure builder for the Android 4×2 Home Screen Travel Companion widget.
 * Priority:
 *   1. Active trip (`startDate <= today <= endDate`) -> live Day X of Y + Up Next leg/stay/plan
 *   2. Nearest upcoming trip (`startDate > today`) -> countdown + first booking / departure info
 *   3. Welcoming idle state -> quick access to app home, Quick Add & Travel Vault
 */
export function buildTravelWidgetPayload(
  input: BuildWidgetPayloadInput
): TravelWidgetPayload {
  const today = normalizeYmdDate(input.todayYmd) ?? getTodayYmd();
  const effectiveTrips = selectEffectiveWidgetTrips(input.trips);
  const updatedAt = new Date().toISOString();

  // Priority 1: Active trip
  const activeTrips = effectiveTrips
    .filter((t) => {
      const start = normalizeYmdDate(t.startDate);
      const end = normalizeYmdDate(t.endDate) ?? start;
      return Boolean(start && end && today >= start && today <= end);
    })
    .sort((a, b) => (a.startDate || '').localeCompare(b.startDate || ''));

  if (activeTrips.length > 0) {
    const trip = activeTrips[0];
    const tripFlights = input.flights.filter((f) => f.tripId === trip.id);
    const tripTransports = input.transports.filter((t) => t.tripId === trip.id);
    const tripStays = input.stays.filter((s) => s.tripId === trip.id);
    const tripVaultDocs = input.vaultDocs.filter((d) => d.tripId === trip.id);
    const tripPlaces = input.planPlaces.filter((p) => p.tripId === trip.id);

    const summary = buildActiveTripTodaySummary({
      trip,
      flights: tripFlights,
      transports: tripTransports,
      stays: tripStays,
      vaultDocs: tripVaultDocs,
      planPlaces: tripPlaces,
      todayYmd: today,
    });

    const nextFlight = summary.nextFlight;
    const nextTransport = summary.nextTransport;
    const todayStay = summary.todayStay;
    const nextPlace = summary.todayPlaces[0] ?? null;

    let headline = '';
    let usedStayAsHeadline = false;
    let usedPlaceAsHeadline = false;

    if (nextFlight && nextTransport) {
      headline =
        compareIsoStrings(nextFlight.departureTime, nextTransport.startDate) <= 0
          ? formatFlightHeadline(nextFlight)
          : formatTransportHeadline(nextTransport);
    } else if (nextFlight) {
      headline = formatFlightHeadline(nextFlight);
    } else if (nextTransport) {
      headline = formatTransportHeadline(nextTransport);
    } else if (todayStay) {
      usedStayAsHeadline = true;
      headline = `🏨 ${summary.stayStatusLabel || 'Stay'}: ${todayStay.name}`;
    } else if (nextPlace) {
      usedPlaceAsHeadline = true;
      headline = `📍 Next: ${nextPlace.title}${nextPlace.timeHint ? ` · ${nextPlace.timeHint}` : ''}`;
    } else {
      headline = `✨ Enjoy ${trip.destinationCity || trip.title}`;
    }

    let subtitle = '';
    if (!usedStayAsHeadline && todayStay) {
      subtitle = `🏨 ${summary.stayStatusLabel || 'Stay'}: ${todayStay.name}`;
    } else if (!usedPlaceAsHeadline && nextPlace) {
      subtitle = `📍 Next: ${nextPlace.title}${nextPlace.timeHint ? ` · ${nextPlace.timeHint}` : ''}`;
    } else if (summary.pinnedDocs.length > 0) {
      subtitle = `🔐 ${summary.pinnedDocs.length} Vault ${summary.pinnedDocs.length === 1 ? 'doc' : 'docs'} ready offline`;
    } else {
      subtitle = `Day ${summary.dayNumber} of ${summary.totalDays} · Tap for offline itinerary`;
    }

    const encodedId = encodeURIComponent(trip.id);
    return {
      mode: 'active',
      tripId: trip.id,
      statusBadge: summary.badgeLabel || `TODAY · DAY ${summary.dayNumber} OF ${summary.totalDays}`,
      tripTitle: formatTripHeaderTitle(trip),
      headline,
      subtitle,
      cardUri: `wanderledger://trip/${encodedId}`,
      quickAddUri: `wanderledger://quick-add?tripId=${encodedId}`,
      vaultUri: `wanderledger://vault?tripId=${encodedId}`,
      updatedAt,
    };
  }

  // Priority 2: Nearest upcoming trip
  const upcomingTrips = effectiveTrips
    .filter((t) => {
      const start = normalizeYmdDate(t.startDate);
      return Boolean(start && start > today);
    })
    .sort((a, b) => (a.startDate || '').localeCompare(b.startDate || ''));

  if (upcomingTrips.length > 0) {
    const trip = upcomingTrips[0];
    const startYmd = normalizeYmdDate(trip.startDate) ?? today;
    const daysUntil = Math.max(1, diffDaysYmd(today, startYmd));
    const statusBadge = daysUntil === 1 ? 'TOMORROW' : `IN ${daysUntil} DAYS`;

    const tripFlights = [...input.flights]
      .filter((f) => f.tripId === trip.id)
      .sort((a, b) => compareIsoStrings(a.departureTime, b.departureTime));
    const tripTransports = [...input.transports]
      .filter((t) => t.tripId === trip.id)
      .sort((a, b) => compareIsoStrings(a.startDate, b.startDate));
    const tripStays = input.stays.filter((s) => s.tripId === trip.id);
    const tripVaultDocs = input.vaultDocs.filter((d) => d.tripId === trip.id);

    const firstFlight = tripFlights[0] ?? null;
    const firstTransport = tripTransports[0] ?? null;

    let headline = '';
    if (firstFlight && firstTransport) {
      headline =
        compareIsoStrings(firstFlight.departureTime, firstTransport.startDate) <= 0
          ? formatFlightHeadline(firstFlight)
          : formatTransportHeadline(firstTransport);
    } else if (firstFlight) {
      headline = formatFlightHeadline(firstFlight);
    } else if (firstTransport) {
      headline = formatTransportHeadline(firstTransport);
    } else {
      headline = `🗓️ Starts ${formatShortMonthDay(startYmd)} · ${trip.destinationCity || trip.destinationCountry || trip.title}`;
    }

    const parts: string[] = [];
    if (tripFlights.length > 0) {
      parts.push(`${tripFlights.length} ${tripFlights.length === 1 ? 'flight' : 'flights'}`);
    }
    if (tripTransports.length > 0) {
      parts.push(`${tripTransports.length} ${tripTransports.length === 1 ? 'leg' : 'legs'}`);
    }
    if (tripStays.length > 0) {
      parts.push(`${tripStays.length} ${tripStays.length === 1 ? 'stay' : 'stays'}`);
    }
    if (tripVaultDocs.length > 0) {
      parts.push(`${tripVaultDocs.length} vault`);
    }

    const subtitle =
      parts.length > 0
        ? `${formatShortMonthDay(startYmd)} · ${parts.join(' · ')} ready`
        : `Departing ${formatShortMonthDay(startYmd)} · Tap to prep checklist`;

    const encodedId = encodeURIComponent(trip.id);
    return {
      mode: 'upcoming',
      tripId: trip.id,
      statusBadge,
      tripTitle: formatTripHeaderTitle(trip),
      headline,
      subtitle,
      cardUri: `wanderledger://trip/${encodedId}`,
      quickAddUri: `wanderledger://quick-add?tripId=${encodedId}`,
      vaultUri: `wanderledger://vault?tripId=${encodedId}`,
      updatedAt,
    };
  }

  // Priority 3: Welcoming idle state
  const loggedCount = effectiveTrips.length;
  return {
    mode: 'idle',
    statusBadge: "WANDERER'S LEDGER",
    tripTitle: 'Where to next? 🌍',
    headline:
      loggedCount > 0
        ? `${loggedCount} ${loggedCount === 1 ? 'trip' : 'trips'} saved in your offline passport`
        : 'Start your next offline travelogue',
    subtitle: 'Tap Quick Add to log an expense or open your Vault',
    cardUri: 'wanderledger://home',
    quickAddUri: 'wanderledger://quick-add',
    vaultUri: 'wanderledger://vault',
    updatedAt,
  };
}

/**
 * Parses `wanderledger://` deep links triggered by the Android Home Screen Widget.
 */
export function parseWidgetDeepLink(rawUrl?: string | null): WidgetDeepLinkAction | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed.toLowerCase().startsWith('wanderledger://')) return null;

  const withoutScheme = trimmed.slice('wanderledger://'.length);
  const [pathPart, queryPart = ''] = withoutScheme.split('?');
  const segments = pathPart.split('/').filter(Boolean);
  const host = (segments[0] || '').toLowerCase();

  let queryTripId: string | undefined;
  if (queryPart) {
    for (const pair of queryPart.split('&')) {
      const [rawKey, rawVal] = pair.split('=');
      if (rawKey === 'tripId' && rawVal) {
        try {
          queryTripId = decodeURIComponent(rawVal);
        } catch {
          queryTripId = rawVal;
        }
      }
    }
  }

  if (host === 'trip' && segments[1]) {
    let tripId = segments[1];
    try {
      tripId = decodeURIComponent(segments[1]);
    } catch {
      // keep raw
    }
    return { type: 'trip', tripId };
  }

  if (host === 'quick-add') {
    return { type: 'quick_add', tripId: queryTripId };
  }

  if (host === 'vault') {
    return { type: 'vault', tripId: queryTripId };
  }

  if (host === 'home' || host === '') {
    return { type: 'home' };
  }

  return null;
}

/**
 * Computes the latest Travel Companion widget payload and syncs it to the native
 * Android Home Screen widget safely (fire-and-forget, never throws).
 */
export async function syncTravelWidgetFromState(
  input: BuildWidgetPayloadInput
): Promise<boolean> {
  try {
    const payload = buildTravelWidgetPayload(input);
    const mod = require('../../modules/travel-widget') as {
      updateTravelWidgetAsync?: (p: TravelWidgetPayload) => Promise<boolean>;
    };
    if (typeof mod.updateTravelWidgetAsync !== 'function') {
      return false;
    }
    return await mod.updateTravelWidgetAsync(payload);
  } catch {
    return false;
  }
}
