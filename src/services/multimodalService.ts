import {
  DistanceUnit,
  Expense,
  Flight,
  Stay,
  TransportLeg,
  Trip,
  TripStop,
} from '../types/models';
import {
  COUNTRY_TO_CURRENCY,
  CURRENCY_BY_CODE,
  resolveTripCurrencies,
} from './currencyDirectory';
import { kmToMiles } from './distanceUtils';
import { DEFAULT_USD_RATES, FxRatesMap, FxRateSnapshotsMap } from './fxService';
import { convertAmountToPreferred } from './spendCurrencyUtils';
import { GeoPlace, resolvePlaceLocation } from './travelGeography';

export const LITERS_PER_GALLON = 3.785411784;
export const KMPL_TO_MPG = 2.35214583;

export function litersToGallons(liters: number): number {
  return Math.round((liters / LITERS_PER_GALLON) * 100) / 100;
}

export function gallonsToLiters(gallons: number): number {
  return Math.round(gallons * LITERS_PER_GALLON * 100) / 100;
}

export interface RoadTripStats {
  hasRoadTrip: boolean;
  carLegsCount: number;
  totalRoadKm: number;
  totalDistanceDisplay: number;
  distanceUnitLabel: 'km' | 'mi';
  fuelAndTollsHome: number;
  costPerUnit: number | null; // Home currency per km or per mi
  totalFuelLiters: number;
  totalFuelDisplay: number; // Liters (km) or US Gallons (mi)
  fuelUnitLabel: 'L' | 'gal';
  kmPerLiter: number | null;
  mpg: number | null;
  efficiencyDisplay: string | null; // e.g., "15 km/L" or "35.3 MPG"
}

export interface GroundMapRoute {
  id: string;
  tripId: string;
  mode: TransportLeg['mode'];
  routeGroup: 'rail_bus' | 'road' | 'ferry';
  origin: GeoPlace;
  destination: GeoPlace;
}

/**
 * Computes canonical distance in km for a transport leg.
 * When both odometerStart and odometerEnd are logged with a positive delta,
 * that delta takes priority over manual distanceKm.
 */
export function computeTransportLegDistanceKm(leg: TransportLeg): number {
  if (
    typeof leg.odometerStart === 'number' &&
    typeof leg.odometerEnd === 'number' &&
    Number.isFinite(leg.odometerStart) &&
    Number.isFinite(leg.odometerEnd) &&
    leg.odometerEnd > leg.odometerStart
  ) {
    return Math.round((leg.odometerEnd - leg.odometerStart) * 10) / 10;
  }
  return typeof leg.distanceKm === 'number' && leg.distanceKm > 0 ? leg.distanceKm : 0;
}

/**
 * Computes Road Trip telemetry for a trip:
 * - Total road distance from own_car / rental_car legs (odometer delta or distanceKm)
 * - Total Fuel & Tolls spend (all `category === 'fuel'` expenses converted to preferred currency)
 * - Cost per km/mi and fuel efficiency (km/L or MPG) when fuel volume is logged
 */
export function computeRoadTripStats(input: {
  transports: TransportLeg[];
  expenses: Expense[];
  preferredCurrency: string;
  fxRates?: FxRatesMap;
  fxSnapshots?: FxRateSnapshotsMap;
  distanceUnit?: DistanceUnit;
}): RoadTripStats {
  const unit: DistanceUnit = input.distanceUnit ?? 'km';
  const carLegs = input.transports.filter(
    (t) => t.mode === 'own_car' || t.mode === 'rental_car'
  );
  const fuelExpenses = input.expenses.filter((e) => e.category === 'fuel');
  const hasRoadTrip = carLegs.length > 0;

  const totalRoadKm = carLegs.reduce(
    (sum, leg) => sum + computeTransportLegDistanceKm(leg),
    0
  );
  const totalFuelLiters = carLegs.reduce(
    (sum, leg) =>
      sum +
      (typeof leg.fuelLiters === 'number' && leg.fuelLiters > 0 ? leg.fuelLiters : 0),
    0
  );

  const rates = input.fxRates ?? DEFAULT_USD_RATES;
  const fuelAndTollsHome = fuelExpenses.reduce((sum, e) => {
    const rateDate = e.payLater ? null : e.fxDate ?? e.expenseDate;
    const effectiveRates =
      (rateDate && input.fxSnapshots?.[rateDate]) || rates;
    const conv = convertAmountToPreferred(
      e.localAmount,
      e.localCurrency,
      input.preferredCurrency,
      effectiveRates
    );
    return sum + conv.amount;
  }, 0);

  const totalDistanceDisplay =
    unit === 'mi'
      ? Math.round(kmToMiles(totalRoadKm) * 10) / 10
      : Math.round(totalRoadKm * 10) / 10;

  const costPerUnit =
    totalDistanceDisplay > 0 && fuelAndTollsHome > 0
      ? Math.round((fuelAndTollsHome / totalDistanceDisplay) * 100) / 100
      : null;

  const kmPerLiter =
    totalRoadKm > 0 && totalFuelLiters > 0
      ? Math.round((totalRoadKm / totalFuelLiters) * 10) / 10
      : null;

  const mpg =
    kmPerLiter !== null ? Math.round(kmPerLiter * KMPL_TO_MPG * 10) / 10 : null;

  const fuelUnitLabel: 'L' | 'gal' = unit === 'mi' ? 'gal' : 'L';
  const totalFuelDisplay =
    unit === 'mi'
      ? Math.round(litersToGallons(totalFuelLiters) * 10) / 10
      : Math.round(totalFuelLiters * 10) / 10;

  const efficiencyDisplay =
    unit === 'mi'
      ? mpg !== null
        ? `${mpg} MPG`
        : null
      : kmPerLiter !== null
        ? `${kmPerLiter} km/L`
        : null;

  return {
    hasRoadTrip,
    carLegsCount: carLegs.length,
    totalRoadKm: Math.round(totalRoadKm * 10) / 10,
    totalDistanceDisplay,
    distanceUnitLabel: unit,
    fuelAndTollsHome: Math.round(fuelAndTollsHome * 100) / 100,
    costPerUnit,
    totalFuelLiters: Math.round(totalFuelLiters * 10) / 10,
    totalFuelDisplay,
    fuelUnitLabel,
    kmPerLiter,
    mpg,
    efficiencyDisplay,
  };
}

/**
 * Resolves ground & sea transport legs into origin/destination coordinate pairs
 * for rendering color-coded route lines on WorldMapSvg.
 */
export function resolveGroundRoutesForMap(
  transports: TransportLeg[]
): GroundMapRoute[] {
  const routes: GroundMapRoute[] = [];
  for (const leg of transports) {
    const origin = resolvePlaceLocation(leg.origin, leg.startDate);
    const destination = resolvePlaceLocation(leg.destination, leg.endDate || leg.startDate);
    if (!origin || !destination) continue;

    // Skip zero-length self-loops where origin & destination resolve to identical point
    if (
      Math.abs(origin.lat - destination.lat) < 0.01 &&
      Math.abs(origin.lng - destination.lng) < 0.01
    ) {
      continue;
    }

    const routeGroup: GroundMapRoute['routeGroup'] =
      leg.mode === 'own_car' || leg.mode === 'rental_car'
        ? 'road'
        : leg.mode === 'ferry'
          ? 'ferry'
          : 'rail_bus';

    routes.push({
      id: leg.id,
      tripId: leg.tripId,
      mode: leg.mode,
      routeGroup,
      origin,
      destination,
    });
  }
  return routes;
}

/**
 * Detects whether a trip is international relative to the traveler's home currency.
 * Used to auto-surface the Offline Pocket Currency Converter on Today Mode cards.
 */
export function isInternationalTrip(input: {
  trip: Trip;
  flights?: Flight[];
  transports?: TransportLeg[];
  stops?: TripStop[];
  expenses?: Expense[];
  stays?: Stay[];
  homeCurrency: string;
}): boolean {
  const home = (input.homeCurrency || input.trip.homeCurrency || 'USD').toUpperCase();
  const resolved = resolveTripCurrencies(
    input.trip,
    input.flights ?? [],
    input.transports ?? [],
    input.stops ?? []
  );
  if (resolved.some((c) => c.toUpperCase() !== home)) {
    return true;
  }

  // Also check logged foreign-currency expenses or stays
  if ((input.expenses ?? []).some((e) => (e.localCurrency || '').toUpperCase() !== home)) {
    return true;
  }
  if ((input.stays ?? []).some((s) => (s.currency || '').toUpperCase() !== home)) {
    return true;
  }

  // Fallback check against trip.countryCode when valid
  const countryCurr = COUNTRY_TO_CURRENCY[(input.trip.countryCode || '').toUpperCase()];
  if (countryCurr && countryCurr !== home) {
    return true;
  }
  return false;
}

/**
 * Picks the best default foreign currency to pre-select in the Offline Pocket FX Converter.
 */
export function resolveTripForeignCurrency(input: {
  trip?: Trip | null;
  flights?: Flight[];
  transports?: TransportLeg[];
  stops?: TripStop[];
  expenses?: Expense[];
  stays?: Stay[];
  homeCurrency: string;
}): string {
  const home = (input.homeCurrency || input.trip?.homeCurrency || 'USD').toUpperCase();

  if (input.trip) {
    const tripCurrs = resolveTripCurrencies(
      input.trip,
      input.flights ?? [],
      input.transports ?? [],
      input.stops ?? []
    );
    const foreignTripCurr = tripCurrs.find((c) => c.toUpperCase() !== home && CURRENCY_BY_CODE[c]);
    if (foreignTripCurr) return foreignTripCurr;
  }

  // Most frequent non-home expense currency
  const counts = new Map<string, number>();
  for (const e of input.expenses ?? []) {
    const c = (e.localCurrency || '').toUpperCase();
    if (c && c !== home && CURRENCY_BY_CODE[c]) {
      counts.set(c, (counts.get(c) ?? 0) + 1);
    }
  }
  for (const s of input.stays ?? []) {
    const c = (s.currency || '').toUpperCase();
    if (c && c !== home && CURRENCY_BY_CODE[c]) {
      counts.set(c, (counts.get(c) ?? 0) + 1);
    }
  }
  if (counts.size > 0) {
    const top = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0];
    if (top?.[0]) return top[0];
  }

  // Sensible fallback pair different from home currency
  if (home === 'USD') return 'EUR';
  if (home === 'EUR') return 'USD';
  return 'USD';
}
