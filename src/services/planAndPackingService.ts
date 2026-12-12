import {
  Flight,
  PackingCategory,
  PackingItem,
  PackingTemplate,
  PackingTemplateItem,
  PlanPlaceCategory,
  TransportLeg,
  Trip,
  TripPlanPlace,
} from '../types/models';
import { buildGoogleMapsSearchUrl } from './placeLookupService';
import { getTodayYmd, normalizeYmdDate } from './spendCurrencyUtils';

export const PLAN_PLACE_CATEGORY_META: Record<
  PlanPlaceCategory,
  { emoji: string; label: string }
> = {
  sight: { emoji: '🏛️', label: 'Sight' },
  food: { emoji: '🍜', label: 'Food' },
  cafe: { emoji: '☕', label: 'Cafe' },
  activity: { emoji: '🎢', label: 'Activity' },
  shop: { emoji: '🛍️', label: 'Shop' },
  other: { emoji: '📍', label: 'Spot' },
};

export const PACKING_CATEGORY_META: Record<
  PackingCategory,
  { emoji: string; label: string }
> = {
  documents: { emoji: '🪪', label: 'Documents' },
  essentials: { emoji: '🎒', label: 'Essentials' },
  tech: { emoji: '🔌', label: 'Tech' },
  clothing: { emoji: '👕', label: 'Clothing' },
  toiletries: { emoji: '🧴', label: 'Toiletries' },
  road_trip: { emoji: '🚗', label: 'Road Trip' },
  other: { emoji: '📦', label: 'Other' },
};

export const BUILT_IN_PACKING_TEMPLATES: PackingTemplate[] = [
  {
    id: 'builtin_weekend_road_trip',
    name: 'Weekend Road Trip',
    emoji: '🚗',
    isBuiltIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    items: [
      { label: 'Driving License & Vehicle RC / Insurance', category: 'documents' },
      { label: 'FASTag / Toll Card & Spare Cash', category: 'road_trip' },
      { label: 'Car Phone Mount & Fast Car Charger', category: 'tech' },
      { label: 'Tyre Inflator, Jumper Cables & Torch', category: 'road_trip' },
      { label: 'Offline Maps & Playlist Downloaded', category: 'essentials' },
      { label: 'Reusable Water Bottles & Road Snacks', category: 'essentials' },
      { label: 'Sunglasses & Driving Cap', category: 'clothing' },
      { label: 'Casual Outfits & Comfortable Sneakers', category: 'clothing', quantity: 2 },
      { label: 'First-Aid Kit & Motion Sickness Meds', category: 'toiletries' },
      { label: 'Sunscreen & Lip Balm', category: 'toiletries' },
    ],
  },
  {
    id: 'builtin_domestic_flight',
    name: 'Domestic Flight',
    emoji: '✈️',
    isBuiltIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    items: [
      { label: 'Government Photo ID (DigiLocker / Card)', category: 'documents' },
      { label: 'Boarding Pass & Hotel Confirmation Offline', category: 'documents' },
      { label: 'Phone, Power Bank & Charging Cables', category: 'tech' },
      { label: 'Noise-Cancelling Earbuds & Neck Pillow', category: 'essentials' },
      { label: 'Empty Reusable Bottle (Post-Security)', category: 'essentials' },
      { label: 'Outfits & Light Cabin Layer / Hoodie', category: 'clothing', quantity: 3 },
      { label: 'Underwear & Socks', category: 'clothing', quantity: 4 },
      { label: 'Travel-Size Toiletries (<100ml Pouch)', category: 'toiletries' },
      { label: 'Personal Medications', category: 'toiletries' },
    ],
  },
  {
    id: 'builtin_international_trip',
    name: 'International Trip',
    emoji: '🌍',
    isBuiltIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    items: [
      { label: 'Passport (6+ Months Validity)', category: 'documents' },
      { label: 'Visa, Travel Insurance & Flight Copies', category: 'documents' },
      { label: 'Forex / Zero-Markup Card + Local Cash', category: 'essentials' },
      { label: 'Universal Travel Power Adapter', category: 'tech' },
      { label: 'eSIM / Roaming Pack Ready', category: 'tech' },
      { label: 'Power Bank (Cabin Bag Only)', category: 'tech' },
      { label: 'Comfortable Walking Shoes', category: 'clothing' },
      { label: 'Daypack & Anti-Theft Sling', category: 'essentials' },
      { label: 'Versatile Layers & Evening Outfit', category: 'clothing', quantity: 5 },
      { label: 'Prescription Meds + Basic First Aid', category: 'toiletries' },
      { label: 'Luggage Tags & AirTag / Tracker', category: 'essentials' },
    ],
  },
  {
    id: 'builtin_cold_monsoon',
    name: 'Cold / Monsoon',
    emoji: '🌧️',
    isBuiltIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    items: [
      { label: 'Waterproof Shell Jacket / Rain Poncho', category: 'clothing' },
      { label: 'Thermal Base Layers & Fleece', category: 'clothing', quantity: 2 },
      { label: 'Warm Beanie, Scarf & Gloves', category: 'clothing' },
      { label: 'Waterproof Shoes / Grippy Boots', category: 'clothing' },
      { label: 'Extra Wool / Quick-Dry Socks', category: 'clothing', quantity: 4 },
      { label: 'Compact Windproof Umbrella', category: 'essentials' },
      { label: 'Waterproof Phone Pouch & Bag Rain Cover', category: 'tech' },
      { label: 'Moisturizer, Lip Balm & Hand Warmers', category: 'toiletries' },
      { label: 'Zip-Lock Bags for Damp Clothes', category: 'essentials' },
    ],
  },
];

/**
 * Recommends built-in packing templates and smart mode-specific extra items
 * based on a trip's transport legs, flights, vibe, and domestic/international status.
 */
export function suggestPackingForTrip(input: {
  trip: Trip;
  flights: Flight[];
  transports: TransportLeg[];
  isInternational: boolean;
}): {
  recommendedTemplateIds: string[];
  smartExtras: PackingTemplateItem[];
} {
  const recommended = new Set<string>();
  const smartExtras: PackingTemplateItem[] = [];

  const hasCar = input.transports.some(
    (t) => t.mode === 'own_car' || t.mode === 'rental_car'
  );
  const hasTrainOrBus = input.transports.some(
    (t) => t.mode === 'train' || t.mode === 'bus'
  );
  const hasFlights = input.flights.length > 0;

  if (input.isInternational) {
    recommended.add('builtin_international_trip');
  } else if (hasCar) {
    recommended.add('builtin_weekend_road_trip');
  } else if (hasFlights) {
    recommended.add('builtin_domestic_flight');
  } else {
    recommended.add('builtin_weekend_road_trip');
  }

  if (input.trip.vibe === 'alpine') {
    recommended.add('builtin_cold_monsoon');
  }

  if (hasTrainOrBus) {
    smartExtras.push(
      { label: 'Offline Train / Bus Ticket & PNR Screenshot', category: 'documents' },
      { label: 'Light Blanket / Shawl & Earplugs for Transit', category: 'essentials' }
    );
  }

  if (input.transports.some((t) => t.mode === 'rental_car') && input.isInternational) {
    smartExtras.push({
      label: 'International Driving Permit (IDP)',
      category: 'documents',
    });
  }

  return {
    recommendedTemplateIds: Array.from(recommended),
    smartExtras,
  };
}

/**
 * Merges a template's items into a trip's existing packing checklist without duplicating
 * existing labels (case-insensitive).
 */
export function buildNewPackingItemsFromTemplate(
  tripId: string,
  templateItems: PackingTemplateItem[],
  existingItems: PackingItem[],
  idFactory: (index: number) => string,
  createdAt: string = new Date().toISOString()
): PackingItem[] {
  const existingKeys = new Set(
    existingItems.map((i) => i.label.trim().toLowerCase())
  );
  const maxOrder = existingItems.reduce(
    (max, item) => Math.max(max, item.sortOrder),
    -1
  );

  const additions: PackingItem[] = [];
  for (const tplItem of templateItems) {
    const cleanLabel = tplItem.label.trim();
    if (!cleanLabel) continue;
    const key = cleanLabel.toLowerCase();
    if (existingKeys.has(key)) continue;
    existingKeys.add(key);
    const idx = additions.length;
    additions.push({
      id: idFactory(idx),
      tripId,
      label: cleanLabel,
      category: tplItem.category || 'essentials',
      packed: false,
      quantity: tplItem.quantity && tplItem.quantity > 1 ? tplItem.quantity : 1,
      sortOrder: maxOrder + 1 + idx,
      createdAt,
    });
  }
  return additions;
}

/**
 * Builds a reusable custom PackingTemplate from a trip's current checklist items.
 */
export function buildTemplateFromChecklist(
  id: string,
  name: string,
  emoji: string,
  items: PackingItem[],
  createdAt: string = new Date().toISOString()
): PackingTemplate {
  const seen = new Set<string>();
  const templateItems: PackingTemplateItem[] = [];
  for (const item of items) {
    const clean = item.label.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    templateItems.push({
      label: clean,
      category: item.category,
      quantity: item.quantity && item.quantity > 1 ? item.quantity : 1,
    });
  }
  return {
    id,
    name: name.trim() || 'My Packing List',
    emoji: emoji.trim() || '🎒',
    items: templateItems,
    isBuiltIn: false,
    createdAt,
  };
}

/**
 * Returns the Day Plan places relevant to today for an active trip:
 * - Places explicitly assigned to `dayNumber` (ordered unvisited first, then by sortOrder)
 * - If none are scheduled for `dayNumber`, surfaces up to 3 unvisited "Anytime" spots
 */
export function getPlannedPlacesForToday(
  trip: Pick<Trip, 'startDate' | 'endDate'>,
  places: TripPlanPlace[],
  todayYmd?: string
): { dayNumber: number; places: TripPlanPlace[]; isFallbackAnytime: boolean } {
  const today = normalizeYmdDate(todayYmd) ?? getTodayYmd();
  const start = normalizeYmdDate(trip.startDate) ?? today;
  const end = normalizeYmdDate(trip.endDate) ?? start;

  const startMs = Date.parse(`${start}T12:00:00Z`);
  const endMs = Date.parse(`${end}T12:00:00Z`);
  const todayMs = Date.parse(`${today}T12:00:00Z`);

  if (Number.isNaN(startMs) || Number.isNaN(endMs) || Number.isNaN(todayMs)) {
    return { dayNumber: 0, places: [], isFallbackAnytime: false };
  }

  const totalDays = Math.max(1, Math.round((endMs - startMs) / 86400000) + 1);
  const isActive = today >= start && today <= end;
  const dayNumber = isActive
    ? Math.max(1, Math.min(totalDays, Math.round((todayMs - startMs) / 86400000) + 1))
    : 1;

  const sortPlaces = (arr: TripPlanPlace[]) =>
    [...arr].sort((a, b) => {
      if (a.visited !== b.visited) return a.visited ? 1 : -1;
      return a.sortOrder - b.sortOrder;
    });

  const forToday = places.filter((p) => p.dayNumber === dayNumber);
  if (forToday.length > 0) {
    return {
      dayNumber,
      places: sortPlaces(forToday),
      isFallbackAnytime: false,
    };
  }

  const unvisitedAnytime = places.filter(
    (p) => (p.dayNumber === undefined || p.dayNumber === null) && !p.visited
  );
  if (unvisitedAnytime.length > 0) {
    return {
      dayNumber,
      places: sortPlaces(unvisitedAnytime).slice(0, 3),
      isFallbackAnytime: true,
    };
  }

  return { dayNumber, places: [], isFallbackAnytime: false };
}

const BROAD_REGION_NAMES = new Set([
  'europe',
  'asia',
  'africa',
  'america',
  'americas',
  'north america',
  'south america',
  'oceania',
  'world',
  'international',
  'multi-country',
]);

function addDaysYmd(startYmd: string, offsetDays: number): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec((startYmd || '').trim());
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

/**
 * Resolves the most accurate city & country hint for a pinned place by checking
 * whether a TripStop or Stay overlaps the place's assigned Day, falling back to
 * the trip's destination city & country (skipping broad region names like "Europe").
 */
export function resolvePlanPlaceLocationHint(
  place: Pick<TripPlanPlace, 'dayNumber'>,
  trip: Pick<Trip, 'startDate' | 'destinationCity' | 'destinationCountry'>,
  stays: Array<{ address?: string; checkIn?: string; checkOut?: string }> = [],
  stops: Array<{ cityName?: string; country?: string; startDate?: string; endDate?: string }> = []
): { cityHint?: string; countryHint?: string } {
  const dayDate =
    typeof place.dayNumber === 'number' && place.dayNumber >= 1
      ? addDaysYmd(trip.startDate, place.dayNumber - 1)
      : null;

  if (dayDate) {
    // 1. Prefer an explicit TripStop covering this exact day
    const matchingStop = stops.find((s) => {
      const start = (s.startDate || '').slice(0, 10);
      const end = (s.endDate || s.startDate || '').slice(0, 10);
      return Boolean(s.cityName && start && dayDate >= start && dayDate <= end);
    });
    if (matchingStop?.cityName) {
      return {
        cityHint: matchingStop.cityName.trim(),
        countryHint: (matchingStop.country || trip.destinationCountry || '').trim() || undefined,
      };
    }

    // 2. Otherwise check if a Stay overlaps this day and extract its address/city tail
    const matchingStay = stays.find((st) => {
      const ci = (st.checkIn || '').slice(0, 10);
      const co = (st.checkOut || st.checkIn || '').slice(0, 10);
      return Boolean(st.address && ci && dayDate >= ci && dayDate <= co);
    });
    if (matchingStay?.address) {
      const parts = matchingStay.address
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean);
      const stayCity = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
      if (stayCity && !BROAD_REGION_NAMES.has(stayCity.toLowerCase())) {
        return {
          cityHint: stayCity,
          countryHint: (trip.destinationCountry || '').trim() || undefined,
        };
      }
    }
  }

  const rawCity = (trip.destinationCity || '').trim();
  const rawCountry = (trip.destinationCountry || '').trim();
  const cleanCity =
    rawCity && !BROAD_REGION_NAMES.has(rawCity.toLowerCase()) ? rawCity : undefined;
  const cleanCountry =
    rawCountry && !BROAD_REGION_NAMES.has(rawCountry.toLowerCase()) ? rawCountry : undefined;

  return { cityHint: cleanCity, countryHint: cleanCountry };
}

/**
 * Resolves the best Google Maps URL for a TripPlanPlace.
 * Uses the user-pasted `mapUrl` if it's an http(s) link; otherwise builds a rich
 * search query combining Place Name + Address (optional) + Day/Trip City + Country
 * so ambiguous names like "Deer Park" resolve to the exact trip destination.
 */
export function buildPlanPlaceMapsUrl(
  place: Pick<TripPlanPlace, 'title' | 'address' | 'mapUrl'>,
  cityHint?: string,
  countryHint?: string
): string {
  const raw = (place.mapUrl || '').trim();
  if (/^https?:\/\//i.test(raw)) {
    return raw;
  }

  const parts: string[] = [];
  const pushUnique = (segment?: string) => {
    const clean = (segment || '').trim();
    if (!clean) return;
    if (BROAD_REGION_NAMES.has(clean.toLowerCase())) return;
    const joinedLower = parts.join(', ').toLowerCase();
    if (joinedLower.includes(clean.toLowerCase())) return;
    parts.push(clean);
  };

  pushUnique(place.title);
  pushUnique(place.address);
  pushUnique(cityHint);
  pushUnique(countryHint);

  if (parts.length === 0) {
    return buildGoogleMapsSearchUrl(place.title, place.address, cityHint);
  }
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(parts.join(', '))}`;
}
