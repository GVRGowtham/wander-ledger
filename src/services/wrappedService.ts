import {
  DistanceUnit,
  Flight,
  Memory,
  Stay,
  TransportLeg,
  Trip,
  TripStop,
} from '../types/models';
import {
  formatDistance,
  formatDistanceValue,
  getTransportModeEmoji,
  getTransportModeLabel,
  milesToKm,
} from './distanceUtils';
import { computeTransportLegDistanceKm } from './multimodalService';
import { deriveGlobalTravelGeography } from './travelGeography';

export type WrappedPeriod = number | 'all';

export type WrappedModeKey =
  | 'flights'
  | 'trains'
  | 'buses'
  | 'roadTrips'
  | 'ferries';

export interface WrappedModeBreakdownItem {
  key: WrappedModeKey;
  emoji: string;
  label: string;
  count: number;
  km: number;
  displayDistance: number;
  sharePct: number;
}

export interface WrappedLongestLeg {
  label: string;
  modeEmoji: string;
  modeLabel: string;
  distanceKm: number;
  distanceDisplay: number;
  formattedDistance: string;
}

export interface WrappedCountryItem {
  code: string;
  country: string;
  flag: string;
  citiesCount: number;
}

export interface WrappedFavoriteCity {
  name: string;
  flag?: string;
  count: number;
  reason: string;
}

export interface WrappedHighlightPhoto {
  id: string;
  tripId: string;
  tripTitle: string;
  title: string;
  placeName?: string;
  capturedAt: string;
  photoUri: string;
  moodSticker: string;
}

export interface WrappedPersona {
  emoji: string;
  title: string;
  tagline: string;
}

export interface TravelWrappedStats {
  period: WrappedPeriod;
  periodLabel: string;
  isSamplePreview: boolean;
  tripsCount: number;
  daysTraveled: number;
  countriesCount: number;
  citiesCount: number;
  staysCount: number;
  countryFlags: string[];
  countries: WrappedCountryItem[];
  totalDistanceKm: number;
  totalDistanceDisplay: number;
  distanceUnitLabel: 'km' | 'mi';
  earthLaps: number;
  modeBreakdown: Record<WrappedModeKey, WrappedModeBreakdownItem>;
  modeList: WrappedModeBreakdownItem[];
  totalLegsCount: number;
  topMode: {
    key: WrappedModeKey | 'explorer';
    emoji: string;
    label: string;
    subtitle: string;
  };
  longestLeg: WrappedLongestLeg | null;
  favoriteCity: WrappedFavoriteCity | null;
  memoriesCount: number;
  photoMemoriesCount: number;
  highlights: WrappedHighlightPhoto[];
  persona: WrappedPersona;
}

export interface ComputeWrappedInput {
  trips: Trip[];
  flights: Flight[];
  transports: TransportLeg[];
  stops: TripStop[];
  stays: Stay[];
  memories: Memory[];
  year: WrappedPeriod;
  distanceUnit?: DistanceUnit;
}

const EARTH_CIRCUMFERENCE_KM = 40075;
const ALPINE_RAIL_COUNTRY_CODES = new Set(['CH', 'AT', 'IT', 'DE', 'FR', 'JP']);

function extractYearFromIso(raw?: string): number | null {
  if (!raw) return null;
  const match = raw.trim().match(/^(\d{4})/);
  if (!match) return null;
  const yr = Number(match[1]);
  return Number.isFinite(yr) && yr >= 1900 && yr <= 2100 ? yr : null;
}

function inclusiveTripDays(startDate?: string, endDate?: string): number {
  const s = (startDate || '').slice(0, 10);
  const e = (endDate || s).slice(0, 10);
  const msA = Date.parse(`${s}T12:00:00Z`);
  const msB = Date.parse(`${e}T12:00:00Z`);
  if (Number.isNaN(msA) || Number.isNaN(msB)) return 1;
  const diff = Math.round((msB - msA) / 86400000) + 1;
  return Math.max(1, Math.min(366, diff));
}

/**
 * Selects real trips whenever the user has at least one non-sample trip;
 * otherwise falls back to sample trips so first-time users can preview Wrapped.
 */
export function selectEffectiveWrappedTrips(trips: Trip[]): {
  trips: Trip[];
  isSamplePreview: boolean;
} {
  const realTrips = trips.filter((t) => t.isSample !== true);
  if (realTrips.length > 0) {
    return { trips: realTrips, isSamplePreview: false };
  }
  const sampleTrips = trips.filter((t) => t.isSample === true);
  return {
    trips: sampleTrips,
    isSamplePreview: sampleTrips.length > 0,
  };
}

/**
 * Returns descending unique years present across the traveler's trips.
 * Excludes sample trips once any real trip exists.
 */
export function getAvailableWrappedYears(trips: Trip[]): number[] {
  const { trips: effectiveTrips } = selectEffectiveWrappedTrips(trips);
  const years = new Set<number>();
  for (const trip of effectiveTrips) {
    const startYear = extractYearFromIso(trip.startDate);
    if (startYear !== null) {
      years.add(startYear);
    } else {
      const endYear = extractYearFromIso(trip.endDate);
      if (endYear !== null) years.add(endYear);
    }
  }
  return Array.from(years).sort((a, b) => b - a);
}

function pickHighlightPhotos(
  memories: Memory[],
  tripsById: Map<string, Trip>,
  maxCount = 4
): WrappedHighlightPhoto[] {
  const withPhotos = memories.filter(
    (m) => typeof m.photoUri === 'string' && m.photoUri.trim().length > 0
  );
  if (withPhotos.length === 0) return [];

  const sorted = [...withPhotos].sort((a, b) => {
    if (Boolean(a.isHighlight) !== Boolean(b.isHighlight)) {
      return a.isHighlight ? -1 : 1;
    }
    return (b.capturedAt || '').localeCompare(a.capturedAt || '');
  });

  // Pass 1: maximize trip diversity (up to 1 top photo per trip first)
  const picked: Memory[] = [];
  const usedIds = new Set<string>();
  const usedTrips = new Set<string>();

  for (const mem of sorted) {
    if (picked.length >= maxCount) break;
    if (!usedTrips.has(mem.tripId)) {
      picked.push(mem);
      usedIds.add(mem.id);
      usedTrips.add(mem.tripId);
    }
  }

  // Pass 2: fill remaining slots with next highest-priority memories
  for (const mem of sorted) {
    if (picked.length >= maxCount) break;
    if (!usedIds.has(mem.id)) {
      picked.push(mem);
      usedIds.add(mem.id);
    }
  }

  return picked.map((m) => ({
    id: m.id,
    tripId: m.tripId,
    tripTitle: tripsById.get(m.tripId)?.title ?? 'Trip Memory',
    title: m.title || m.placeName || 'Core Memory',
    placeName: m.placeName,
    capturedAt: m.capturedAt,
    photoUri: m.photoUri!,
    moodSticker: m.moodSticker || '✨ Core Memory',
  }));
}

function deriveTravelerPersona(input: {
  tripsCount: number;
  countriesCount: number;
  countryCodes: string[];
  totalDistanceKm: number;
  modeBreakdown: Record<WrappedModeKey, WrappedModeBreakdownItem>;
  memoriesCount: number;
}): WrappedPersona {
  const { flights, trains, buses, roadTrips, ferries } = input.modeBreakdown;

  if (
    input.countriesCount >= 5 ||
    (flights.count >= 4 && input.totalDistanceKm >= 15000)
  ) {
    return {
      emoji: '🌍',
      title: 'Skyward Globetrotter',
      tagline: 'Collecting passport stamps across borders & time zones',
    };
  }

  if (
    trains.count >= 2 &&
    trains.count >= flights.count &&
    trains.count >= roadTrips.count
  ) {
    const hasAlpineOrRailIcon = input.countryCodes.some((c) =>
      ALPINE_RAIL_COUNTRY_CODES.has(c.toUpperCase())
    );
    return {
      emoji: '🚆',
      title: hasAlpineOrRailIcon ? 'Alpine Rail Explorer' : 'Scenic Rail Explorer',
      tagline: 'Window seats, scenic rails & station-to-station adventures',
    };
  }

  if (
    roadTrips.count >= 1 &&
    (roadTrips.km >= flights.km || flights.count === 0) &&
    roadTrips.km >= trains.km
  ) {
    return {
      emoji: '🚗',
      title: 'Highway Nomad',
      tagline: 'Open roads, winding passes & spontaneous roadside stops',
    };
  }

  if (ferries.count >= 2 && ferries.count >= flights.count) {
    return {
      emoji: '⛴️',
      title: 'Island & Sea Hopper',
      tagline: 'Chasing harbors, salt air & horizon crossings',
    };
  }

  if (buses.count >= 2 && buses.count >= flights.count) {
    return {
      emoji: '🚌',
      title: 'Overland Explorer',
      tagline: 'Taking the scenic ground route between every city',
    };
  }

  if (flights.count >= 2 && input.totalDistanceKm >= 3000) {
    return {
      emoji: '✈️',
      title: 'Skyward Globetrotter',
      tagline: 'Boarding passes ready and clouds beneath the wings',
    };
  }

  if (input.tripsCount >= 3) {
    return {
      emoji: '🧭',
      title: 'Weekend Wanderer',
      tagline: 'Always finding an excuse for the next getaway',
    };
  }

  if (input.memoriesCount >= 4) {
    return {
      emoji: '📸',
      title: 'Memory Collector',
      tagline: 'Turning quiet corners and bright skies into lasting keepsakes',
    };
  }

  return {
    emoji: '✨',
    title: 'Weekend Wanderer',
    tagline: 'Every stamp starts with the very first journey',
  };
}

/**
 * Computes strictly SPEND-FREE storytelling stats for Wanderer's Wrapped.
 * Zero prices, budgets, currency totals, or receipts are ever read or returned.
 */
export function computeTravelWrappedStats(
  input: ComputeWrappedInput
): TravelWrappedStats {
  const unit: DistanceUnit = input.distanceUnit ?? 'km';
  const { trips: effectiveTrips, isSamplePreview } = selectEffectiveWrappedTrips(
    input.trips
  );

  const periodTrips =
    input.year === 'all'
      ? effectiveTrips
      : effectiveTrips.filter((t) => {
          const sy = extractYearFromIso(t.startDate);
          const ey = extractYearFromIso(t.endDate);
          return sy === input.year || ey === input.year;
        });

  const periodTripIds = new Set(periodTrips.map((t) => t.id));
  const tripsById = new Map(periodTrips.map((t) => [t.id, t]));

  const periodFlights = input.flights.filter((f) => periodTripIds.has(f.tripId));
  const periodTransports = input.transports.filter((t) =>
    periodTripIds.has(t.tripId)
  );
  const periodStops = input.stops.filter((s) => periodTripIds.has(s.tripId));
  const periodStays = input.stays.filter((s) => periodTripIds.has(s.tripId));
  const periodMemories = input.memories.filter((m) =>
    periodTripIds.has(m.tripId)
  );

  const daysTraveled = periodTrips.reduce(
    (sum, t) => sum + inclusiveTripDays(t.startDate, t.endDate),
    0
  );

  const geo = deriveGlobalTravelGeography(
    periodTrips,
    periodFlights,
    periodTransports,
    periodStops
  );

  const countries: WrappedCountryItem[] = [...geo.countryStamps]
    .sort((a, b) => {
      if (b.cities.length !== a.cities.length) {
        return b.cities.length - a.cities.length;
      }
      return a.country.localeCompare(b.country);
    })
    .map((c) => ({
      code: c.code,
      country: c.country,
      flag: c.flag,
      citiesCount: c.cities.length,
    }));

  const countryFlags = Array.from(
    new Set(
      countries.length > 0
        ? countries.map((c) => c.flag).filter(Boolean)
        : periodTrips.map((t) => t.flagEmoji).filter(Boolean)
    )
  ).slice(0, 12);

  const uniqueCityKeys = new Set<string>();
  for (const place of geo.visitedCities) {
    const cleanCity = (place.city || '').trim().toLowerCase();
    if (cleanCity) {
      uniqueCityKeys.add(`${place.countryCode}:${cleanCity}`);
    }
  }
  const citiesCount = uniqueCityKeys.size;

  // Mode breakdown & longest leg
  const modeAcc: Record<WrappedModeKey, { count: number; km: number }> = {
    flights: { count: 0, km: 0 },
    trains: { count: 0, km: 0 },
    buses: { count: 0, km: 0 },
    roadTrips: { count: 0, km: 0 },
    ferries: { count: 0, km: 0 },
  };

  let longestCandidate: {
    label: string;
    modeEmoji: string;
    modeLabel: string;
    distanceKm: number;
  } | null = null;

  for (const f of periodFlights) {
    const km = milesToKm(f.distanceMiles);
    modeAcc.flights.count += 1;
    modeAcc.flights.km += km;
    if (km > (longestCandidate?.distanceKm ?? 0)) {
      const origin = f.originIata && f.originIata !== 'TBD' ? f.originIata : f.originCity || 'Origin';
      const dest = f.destIata && f.destIata !== 'TBD' ? f.destIata : f.destCity || 'Dest';
      longestCandidate = {
        label: `${origin} → ${dest}`,
        modeEmoji: '✈️',
        modeLabel: 'Flight',
        distanceKm: km,
      };
    }
  }

  for (const t of periodTransports) {
    const km = computeTransportLegDistanceKm(t);
    const bucket: WrappedModeKey =
      t.mode === 'train'
        ? 'trains'
        : t.mode === 'bus'
          ? 'buses'
          : t.mode === 'ferry'
            ? 'ferries'
            : 'roadTrips';
    modeAcc[bucket].count += 1;
    modeAcc[bucket].km += km;

    if (km > (longestCandidate?.distanceKm ?? 0)) {
      const label =
        t.origin && t.destination
          ? `${t.origin} → ${t.destination}`
          : t.title || getTransportModeLabel(t.mode);
      longestCandidate = {
        label,
        modeEmoji: getTransportModeEmoji(t.mode),
        modeLabel: getTransportModeLabel(t.mode),
        distanceKm: km,
      };
    }
  }

  const totalDistanceKm = Math.round(
    modeAcc.flights.km +
      modeAcc.trains.km +
      modeAcc.buses.km +
      modeAcc.roadTrips.km +
      modeAcc.ferries.km
  );
  const totalDistanceDisplay = formatDistanceValue(totalDistanceKm, unit);
  const earthLaps =
    totalDistanceKm > 0
      ? Math.round((totalDistanceKm / EARTH_CIRCUMFERENCE_KM) * 100) / 100
      : 0;

  const totalLegsCount =
    modeAcc.flights.count +
    modeAcc.trains.count +
    modeAcc.buses.count +
    modeAcc.roadTrips.count +
    modeAcc.ferries.count;

  const buildModeItem = (
    key: WrappedModeKey,
    emoji: string,
    label: string
  ): WrappedModeBreakdownItem => {
    const rawKm = Math.round(modeAcc[key].km);
    const count = modeAcc[key].count;
    const sharePct =
      totalLegsCount > 0 ? Math.round((count / totalLegsCount) * 100) : 0;
    return {
      key,
      emoji,
      label,
      count,
      km: rawKm,
      displayDistance: formatDistanceValue(rawKm, unit),
      sharePct,
    };
  };

  const modeBreakdown: Record<WrappedModeKey, WrappedModeBreakdownItem> = {
    flights: buildModeItem('flights', '✈️', 'Flights'),
    trains: buildModeItem('trains', '🚆', 'Trains'),
    buses: buildModeItem('buses', '🚌', 'Buses'),
    roadTrips: buildModeItem('roadTrips', '🚗', 'Road Trips'),
    ferries: buildModeItem('ferries', '⛴️', 'Ferries'),
  };

  const modeList = (Object.values(modeBreakdown) as WrappedModeBreakdownItem[]).sort(
    (a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return b.km - a.km;
    }
  );

  const leadingMode = modeList.find((m) => m.count > 0);
  const topMode = leadingMode
    ? {
        key: leadingMode.key,
        emoji: leadingMode.emoji,
        label: leadingMode.label,
        subtitle:
          leadingMode.km > 0
            ? `${leadingMode.count} ${leadingMode.count === 1 ? 'leg' : 'legs'} · ${formatDistance(leadingMode.km, unit)}`
            : `${leadingMode.count} ${leadingMode.count === 1 ? 'leg' : 'legs'} logged`,
      }
    : {
        key: 'explorer' as const,
        emoji: '🧭',
        label: 'Freeform Explorer',
        subtitle: 'Traveling at your own pace',
      };

  const longestLeg: WrappedLongestLeg | null = longestCandidate
    ? {
        label: longestCandidate.label,
        modeEmoji: longestCandidate.modeEmoji,
        modeLabel: longestCandidate.modeLabel,
        distanceKm: Math.round(longestCandidate.distanceKm),
        distanceDisplay: formatDistanceValue(longestCandidate.distanceKm, unit),
        formattedDistance: formatDistance(longestCandidate.distanceKm, unit),
      }
    : null;

  // Favorite city scoring: combine visited city appearances, stops, and memory placeNames
  const cityScores = new Map<
    string,
    { name: string; flag?: string; score: number; visits: number; memories: number }
  >();

  const bumpCity = (
    rawName: string | undefined,
    flag: string | undefined,
    kind: 'visit' | 'memory' | 'stop'
  ) => {
    const clean = (rawName || '').trim();
    if (!clean || clean.length < 2) return;
    const key = clean.toLowerCase();
    const cur = cityScores.get(key) ?? {
      name: clean,
      flag,
      score: 0,
      visits: 0,
      memories: 0,
    };
    if (!cur.flag && flag) cur.flag = flag;
    if (kind === 'visit') {
      cur.visits += 1;
      cur.score += 2;
    } else if (kind === 'stop') {
      cur.visits += 1;
      cur.score += 1.5;
    } else {
      cur.memories += 1;
      cur.score += 1.25;
    }
    cityScores.set(key, cur);
  };

  for (const place of geo.visitedCities) {
    bumpCity(place.city, place.flag, 'visit');
  }
  for (const stop of periodStops) {
    const tripFlag = tripsById.get(stop.tripId)?.flagEmoji;
    bumpCity(stop.cityName, tripFlag, 'stop');
  }
  for (const mem of periodMemories) {
    if (mem.placeName) {
      const tripFlag = tripsById.get(mem.tripId)?.flagEmoji;
      bumpCity(mem.placeName, tripFlag, 'memory');
    }
  }

  let favoriteCity: WrappedFavoriteCity | null = null;
  if (cityScores.size > 0) {
    const top = Array.from(cityScores.values()).sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.memories !== a.memories) return b.memories - a.memories;
      return a.name.localeCompare(b.name);
    })[0];

    if (top) {
      const reasonParts: string[] = [];
      if (top.memories > 0) {
        reasonParts.push(
          `${top.memories} ${top.memories === 1 ? 'memory' : 'memories'}`
        );
      }
      if (top.visits > 0) {
        reasonParts.push(
          `${top.visits} ${top.visits === 1 ? 'visit' : 'visits'}`
        );
      }
      favoriteCity = {
        name: top.name,
        flag: top.flag,
        count: Math.max(top.memories, top.visits),
        reason: reasonParts.join(' · ') || 'Top destination',
      };
    }
  } else if (periodTrips[0]?.destinationCity) {
    favoriteCity = {
      name: periodTrips[0].destinationCity,
      flag: periodTrips[0].flagEmoji,
      count: 1,
      reason: 'Featured destination',
    };
  }

  const photoMemoriesCount = periodMemories.filter(
    (m) => typeof m.photoUri === 'string' && m.photoUri.trim().length > 0
  ).length;
  const highlights = pickHighlightPhotos(periodMemories, tripsById, 4);

  const persona = deriveTravelerPersona({
    tripsCount: periodTrips.length,
    countriesCount: countries.length,
    countryCodes: countries.map((c) => c.code),
    totalDistanceKm,
    modeBreakdown,
    memoriesCount: periodMemories.length,
  });

  return {
    period: input.year,
    periodLabel: input.year === 'all' ? 'All-Time' : String(input.year),
    isSamplePreview,
    tripsCount: periodTrips.length,
    daysTraveled,
    countriesCount: countries.length,
    citiesCount,
    staysCount: periodStays.length,
    countryFlags,
    countries,
    totalDistanceKm,
    totalDistanceDisplay,
    distanceUnitLabel: unit,
    earthLaps,
    modeBreakdown,
    modeList,
    totalLegsCount,
    topMode,
    longestLeg,
    favoriteCity,
    memoriesCount: periodMemories.length,
    photoMemoriesCount,
    highlights,
    persona,
  };
}

/**
 * Generates a crisp, strictly spend-free caption for sharing Wrapped slides.
 */
export function generateWrappedShareCaption(stats: TravelWrappedStats): string {
  const flagsStr = stats.countryFlags.slice(0, 8).join(' ');
  const lines = [
    `✨ My ${stats.periodLabel} Wanderer's Wrapped ${flagsStr}`.trim(),
    `${stats.persona.emoji} ${stats.persona.title}`,
    `🌍 ${stats.tripsCount} ${stats.tripsCount === 1 ? 'trip' : 'trips'} · ${stats.countriesCount} ${stats.countriesCount === 1 ? 'country' : 'countries'} · ${stats.totalDistanceDisplay.toLocaleString()} ${stats.distanceUnitLabel}`,
  ];
  if (stats.favoriteCity) {
    lines.push(
      `📍 Favorite spot: ${stats.favoriteCity.flag ? `${stats.favoriteCity.flag} ` : ''}${stats.favoriteCity.name}`
    );
  }
  lines.push("Made offline with Wanderer's Ledger ✨");
  return lines.join('\n');
}
