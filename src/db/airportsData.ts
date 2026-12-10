import { TripVibe } from '../types/models';
import rawAirports from './airportsCatalog.json';
import rawCountries from './countriesCatalog.json';
import rawAirlines from './airlinesCatalog.json';

export interface AirportInfo {
  iata: string;
  name: string;
  city: string;
  country: string;
  countryCode: string;
  flag: string;
  lat: number;
  lng: number;
  vibe: TripVibe;
  /** 2 = major international hub, 1 = medium commercial, 0 = small scheduled */
  sizeRank: number;
}

export interface CountryInfo {
  code: string;
  name: string;
  flag: string;
  lat: number;
  lng: number;
}

export interface AirlineInfo {
  code: string;
  name: string;
  loyaltyProgram: string;
}

type RawAirportTuple = [
  iata: string,
  name: string,
  city: string,
  countryCode: string,
  lat: number,
  lng: number,
  sizeRank: number,
];

/**
 * Converts a 2-letter ISO 3166-1 alpha-2 country code (e.g. "PL") into its flag emoji ("🇵🇱").
 */
export function isoCodeToFlag(countryCode: string): string {
  const cc = (countryCode || '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(cc)) return '🌍';
  return String.fromCodePoint(
    0x1f1e6 + (cc.charCodeAt(0) - 65),
    0x1f1e6 + (cc.charCodeAt(1) - 65)
  );
}

/**
 * Normalizes diacritics and special Latin letters (e.g. "Kraków" -> "krakow",
 * "Gdańsk" -> "gdansk", "İstanbul" -> "istanbul", "Zürich" -> "zurich") for
 * forgiving offline airport, city, and country search.
 */
export function normalizeSearchText(raw: string): string {
  return (raw || '')
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'L')
    .replace(/ı/g, 'i')
    .replace(/İ/g, 'I')
    .replace(/ø/g, 'o')
    .replace(/Ø/g, 'O')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

const COUNTRY_VIBE_MAP: Record<string, TripVibe> = {
  JP: 'japan',
  CH: 'alpine',
  AT: 'alpine',
  IS: 'alpine',
  NO: 'alpine',
  NP: 'alpine',
  BT: 'alpine',
  NZ: 'alpine',
  PE: 'alpine',
  CL: 'alpine',
  CA: 'alpine',
  IT: 'coastal',
  PT: 'coastal',
  ES: 'coastal',
  GR: 'coastal',
  HR: 'coastal',
  CY: 'coastal',
  MT: 'coastal',
  IE: 'coastal',
  AU: 'coastal',
  ZA: 'coastal',
  AE: 'desert',
  QA: 'desert',
  SA: 'desert',
  OM: 'desert',
  BH: 'desert',
  KW: 'desert',
  JO: 'desert',
  EG: 'desert',
  MA: 'desert',
  TN: 'desert',
  TR: 'desert',
  NA: 'desert',
  TH: 'tropical',
  ID: 'tropical',
  MY: 'tropical',
  SG: 'tropical',
  VN: 'tropical',
  PH: 'tropical',
  MV: 'tropical',
  LK: 'tropical',
  SC: 'tropical',
  MU: 'tropical',
  FJ: 'tropical',
  BR: 'tropical',
  CR: 'tropical',
  MX: 'tropical',
  JM: 'tropical',
  DO: 'tropical',
  BS: 'tropical',
  CU: 'tropical',
  PR: 'tropical',
};

const AIRPORT_VIBE_OVERRIDES: Record<string, TripVibe> = {
  CTS: 'alpine',
  DEL: 'desert',
  HYD: 'desert',
  JAI: 'desert',
  BOM: 'coastal',
  MAA: 'coastal',
  GOI: 'tropical',
  GOX: 'tropical',
  COK: 'tropical',
  EDI: 'alpine',
  NCE: 'coastal',
  MUC: 'alpine',
  MXP: 'alpine',
  LAX: 'coastal',
  SFO: 'coastal',
  SEA: 'alpine',
  DEN: 'alpine',
  MIA: 'tropical',
  DFW: 'desert',
  BOS: 'coastal',
  HNL: 'tropical',
  LAS: 'desert',
  YYZ: 'city',
  MEX: 'desert',
};

function inferAirportVibe(iata: string, countryCode: string): TripVibe {
  return AIRPORT_VIBE_OVERRIDES[iata] ?? COUNTRY_VIBE_MAP[countryCode] ?? 'city';
}

// Hydrate all 249 ISO countries & territories
export const COUNTRIES: Record<string, CountryInfo> = {};
for (const [code, tuple] of Object.entries(
  rawCountries as unknown as Record<string, [string, number, number]>
)) {
  COUNTRIES[code] = {
    code,
    name: tuple[0],
    flag: isoCodeToFlag(code),
    lat: tuple[1],
    lng: tuple[2],
  };
}

// Hydrate all 5,333 scheduled commercial IATA airports worldwide
export const AIRPORTS: Record<string, AirportInfo> = {};
const AIRPORTS_LIST: AirportInfo[] = [];

for (const tuple of rawAirports as unknown as RawAirportTuple[]) {
  const [iata, name, city, countryCode, lat, lng, sizeRank] = tuple;
  const countryInfo = COUNTRIES[countryCode];
  const ap: AirportInfo = {
    iata,
    name,
    city,
    country: countryInfo?.name ?? countryCode,
    countryCode,
    flag: countryInfo?.flag ?? isoCodeToFlag(countryCode),
    lat,
    lng,
    vibe: inferAirportVibe(iata, countryCode),
    sizeRank,
  };
  AIRPORTS[iata] = ap;
  AIRPORTS_LIST.push(ap);
}

// Pre-sorted airports list (major hubs first, then medium, then small) for instant ranked search
export const AIRPORTS_BY_RANK: ReadonlyArray<AirportInfo> = [...AIRPORTS_LIST].sort(
  (a, b) => b.sizeRank - a.sizeRank || a.iata.localeCompare(b.iata)
);

// Fast O(1) normalized city -> flagship hub airport index (large hubs win ties over tiny airfields)
const CITY_INDEX = new Map<string, AirportInfo>();
// Well-known primary hubs for multi-airport metros
const METRO_PRIMARY_AIRPORTS: Record<string, string> = {
  london: 'LHR',
  paris: 'CDG',
  rome: 'FCO',
  milan: 'MXP',
  tokyo: 'HND',
  osaka: 'KIX',
  seoul: 'ICN',
  'new york': 'JFK',
  chicago: 'ORD',
  washington: 'IAD',
  houston: 'IAH',
  dallas: 'DFW',
  bangkok: 'BKK',
  istanbul: 'IST',
  warsaw: 'WAW',
  moscow: 'SVO',
  beijing: 'PEK',
  shanghai: 'PVG',
  buenosaires: 'EZE',
  'buenos aires': 'EZE',
  'sao paulo': 'GRU',
  'rio de janeiro': 'GIG',
  dubai: 'DXB',
  goa: 'GOI',
  brussels: 'BRU',
  stockholm: 'ARN',
  oslo: 'OSL',
  belfast: 'BFS',
  glasgow: 'GLA',
  bucharest: 'OTP',
  taipei: 'TPE',
  jakarta: 'CGK',
};

for (const [cityKey, iata] of Object.entries(METRO_PRIMARY_AIRPORTS)) {
  if (AIRPORTS[iata]) {
    CITY_INDEX.set(cityKey, AIRPORTS[iata]);
  }
}

for (const ap of AIRPORTS_BY_RANK) {
  const parts = ap.city.split('/').map((p) => normalizeSearchText(p));
  for (const part of parts) {
    if (part.length >= 2 && !CITY_INDEX.has(part)) {
      CITY_INDEX.set(part, ap);
    }
  }
}

// Fast O(1) normalized country name & common alias -> CountryInfo index
const COUNTRY_INDEX = new Map<string, CountryInfo>();
for (const c of Object.values(COUNTRIES)) {
  COUNTRY_INDEX.set(normalizeSearchText(c.name), c);
}

const COUNTRY_ALIASES: Record<string, string> = {
  usa: 'US',
  'u.s.a.': 'US',
  'u.s.': 'US',
  'united states of america': 'US',
  america: 'US',
  uk: 'GB',
  'u.k.': 'GB',
  england: 'GB',
  scotland: 'GB',
  wales: 'GB',
  britain: 'GB',
  'great britain': 'GB',
  'united arab emirates': 'AE',
  uae: 'AE',
  emirates: 'AE',
  'czech republic': 'CZ',
  holland: 'NL',
  'the netherlands': 'NL',
  turkiye: 'TR',
  'republic of korea': 'KR',
  korea: 'KR',
  'viet nam': 'VN',
  'russian federation': 'RU',
  burma: 'MM',
  'ivory coast': 'CI',
  swaziland: 'SZ',
  'cabo verde': 'CV',
  'bosnia': 'BA',
  'trinidad': 'TT',
  'antigua': 'AG',
  'st lucia': 'LC',
  'saint lucia': 'LC',
  'st kitts': 'KN',
  'hong kong sar': 'HK',
  macao: 'MO',
  'chinese taipei': 'TW',
};

for (const [alias, cc] of Object.entries(COUNTRY_ALIASES)) {
  if (COUNTRIES[cc]) {
    COUNTRY_INDEX.set(alias, COUNTRIES[cc]);
  }
}

export const WORLD_COUNTRIES_LIST: ReadonlyArray<CountryInfo> = Object.values(COUNTRIES).sort(
  (a, b) => a.name.localeCompare(b.name)
);

const POPULAR_COUNTRY_CODES: ReadonlyArray<string> = [
  'IN', 'US', 'GB', 'CH', 'IT', 'FR', 'JP', 'AE', 'TH', 'SG', 'DE', 'ES',
  'PL', 'AU', 'CA', 'ID', 'GR', 'PT', 'KR', 'VN', 'NL', 'AT', 'NZ', 'MY',
];

/**
 * Strictly validates a 2-letter ISO-3166 country code against all 249 real countries.
 * Returns null for empty strings, regional placeholders ('EU', 'XX'), or garbage codes.
 */
export function lookupCountryByCode(code?: string | null): CountryInfo | null {
  const clean = (code || '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(clean)) return null;
  return COUNTRIES[clean] ?? null;
}

export function getAllWorldCountries(): ReadonlyArray<CountryInfo> {
  return WORLD_COUNTRIES_LIST;
}

/**
 * Fast offline search across all 249 ISO countries by name, code, or common alias
 * (e.g. "UK", "UAE", "Holland", "Switzerland", "IN").
 */
export function searchWorldCountries(query: string, limit = 24): CountryInfo[] {
  const norm = normalizeSearchText(query);
  if (!norm) {
    const out: CountryInfo[] = [];
    const seen = new Set<string>();
    for (const code of POPULAR_COUNTRY_CODES) {
      const c = COUNTRIES[code];
      if (c && !seen.has(c.code)) {
        seen.add(c.code);
        out.push(c);
      }
    }
    if (limit <= 0 || out.length < limit) {
      for (const c of WORLD_COUNTRIES_LIST) {
        if (!seen.has(c.code)) {
          seen.add(c.code);
          out.push(c);
          if (limit > 0 && out.length >= limit) break;
        }
      }
    }
    return limit > 0 ? out.slice(0, limit) : out;
  }

  const scored: Array<{ country: CountryInfo; score: number }> = [];
  const seen = new Set<string>();
  const addScore = (country: CountryInfo, score: number) => {
    if (seen.has(country.code)) return;
    seen.add(country.code);
    scored.push({ country, score });
  };

  // Exact ISO code match (e.g. "IN", "CH", "AE")
  if (norm.length === 2 && COUNTRIES[norm.toUpperCase()]) {
    addScore(COUNTRIES[norm.toUpperCase()], 100);
  }
  // Exact alias match (e.g. "uk", "usa", "uae", "holland")
  const aliasExact = COUNTRY_INDEX.get(norm);
  if (aliasExact) {
    addScore(aliasExact, 95);
  }
  // Alias prefix match
  for (const [alias, cc] of Object.entries(COUNTRY_ALIASES)) {
    if (alias.startsWith(norm) && COUNTRIES[cc]) {
      addScore(COUNTRIES[cc], 85);
    }
  }
  for (const c of WORLD_COUNTRIES_LIST) {
    const cname = normalizeSearchText(c.name);
    if (cname === norm) {
      addScore(c, 98);
    } else if (cname.startsWith(norm)) {
      addScore(c, 80);
    } else if (cname.split(/\s+/).some((w) => w.startsWith(norm))) {
      addScore(c, 65);
    } else if (cname.includes(norm)) {
      addScore(c, 45);
    }
  }

  scored.sort((a, b) => b.score - a.score || a.country.name.localeCompare(b.country.name));
  const results = scored.map((s) => s.country);
  return limit > 0 ? results.slice(0, limit) : results;
}

// Hydrate all 988 active commercial IATA airlines worldwide
export const AIRLINES: Record<string, AirlineInfo> = {};
for (const [code, tuple] of Object.entries(
  rawAirlines as unknown as Record<string, [string, string]>
)) {
  AIRLINES[code] = {
    code,
    name: tuple[0],
    loyaltyProgram: tuple[1] || tuple[0],
  };
}

/**
 * Curated major commercial airline 2-letter codes safe for bare (unlabelled) OCR flight-number
 * scanning without false-matching common 2-letter English prose words (like "IN 20", "TO 10", "AT 30").
 * Explicit "Flight XX 123" labels and manual entry still resolve against ALL 988 airlines in `AIRLINES`.
 */
export const MAJOR_OCR_AIRLINE_CODES: ReadonlyArray<string> = [
  'UA', 'DL', 'AA', 'AS', 'B6', 'WN', 'NK', 'F9', 'HA', 'MX', 'XP', 'AC', 'WS', 'PD', 'TS', 'AM', 'Y4', 'VB',
  'BA', 'VS', 'U2', 'FR', 'RK', 'EI', 'LH', 'EW', '4Y', 'DE', 'AF', 'HV', 'KL', 'LX', 'WK', 'OS', 'SN',
  'LO', 'W6', 'W4', 'W9', 'AZ', 'IB', 'I2', 'VY', 'UX', 'TP', 'SK', 'DY', 'D8', 'AY', 'FI', 'OG', 'N0',
  'A3', 'OA', 'OU', 'JU', 'RO', 'BT', 'LG', 'KM', 'TK', 'PC', 'XQ',
  'EK', 'EY', 'FZ', 'G9', 'QR', 'SV', 'XY', 'WY', 'GF', 'KU', 'J9', 'RJ', 'LY',
  '6E', 'AI', 'IX', 'QP', 'SG', 'UK', '9I', 'UL', 'PK', 'BG', 'RA', 'KB',
  'NH', 'JL', 'MM', 'ZG', 'KE', 'OZ', '7C', 'LJ', 'TW', 'CX', 'HX', 'UO', 'BR', 'CI', 'JX',
  'CA', 'MU', 'CZ', 'HU', 'ZH', 'MF', 'SQ', 'TR', 'TG', 'PG', 'FD', 'AK', 'D7', 'MH', 'OD',
  'VN', 'VJ', 'QH', 'GA', 'JT', 'QG', 'PR', '5J',
  'QF', 'JQ', 'VA', 'NZ', 'FJ',
  'LA', 'JJ', 'G3', 'AD', 'AV', 'CM', 'AR', 'H2', 'BW',
  'ET', 'KQ', 'SA', '4Z', 'MS', 'TU', 'AH', 'WB', 'MK', 'HM',
];

export function lookupAirport(iata: string): AirportInfo | undefined {
  return AIRPORTS[iata.trim().toUpperCase()];
}

export function lookupAirportByCity(cityQuery: string): AirportInfo | undefined {
  const norm = normalizeSearchText(cityQuery);
  if (!norm) return undefined;
  return CITY_INDEX.get(norm);
}

export function lookupCountry(countryQuery: string): CountryInfo | undefined {
  const norm = normalizeSearchText(countryQuery);
  if (!norm) return undefined;
  if (norm.length === 2) {
    const byCode = COUNTRIES[norm.toUpperCase()];
    if (byCode) return byCode;
  }
  return COUNTRY_INDEX.get(norm);
}

/**
 * Fast token-based lookup of a known airport city or country inside free-form text
 * (e.g. "Warsaw Centralna", "Zurich HB", "Hotel in Kraków, Poland") in O(words) time.
 */
export function findCityAirportInText(rawText: string, minCityLen = 3): AirportInfo | null {
  const norm = normalizeSearchText(rawText);
  if (!norm || norm.length < minCityLen) return null;

  const exact = CITY_INDEX.get(norm);
  if (exact) return exact;

  // Tokenize words and test 3-word, 2-word, then 1-word n-grams (handles "New York", "Abu Dhabi", "Ho Chi Minh City", "Warsaw")
  const tokens = norm.split(/[^a-z0-9]+/).filter(Boolean);
  for (let n = Math.min(4, tokens.length); n >= 1; n--) {
    for (let i = 0; i <= tokens.length - n; i++) {
      const phrase = tokens.slice(i, i + n).join(' ');
      if (phrase.length < minCityLen) continue;
      const hit = CITY_INDEX.get(phrase);
      if (hit) return hit;
    }
  }
  return null;
}

/**
 * Finds all matching airport cities in free-form OCR text in order of appearance
 * using fast O(words) n-gram lookups instead of 5,000+ regex passes.
 */
export function findCityAirportsInOrder(
  rawText: string,
  minCityLen = 4
): Array<{ iata: string; index: number }> {
  const norm = normalizeSearchText(rawText);
  if (!norm) return [];

  // Track word start offsets
  const words: Array<{ word: string; index: number }> = [];
  const rx = /[a-z0-9]+/g;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(norm)) !== null) {
    words.push({ word: m[0], index: m.index });
  }

  const hits: Array<{ iata: string; index: number }> = [];
  const seen = new Set<string>();

  for (let i = 0; i < words.length; i++) {
    for (let n = Math.min(3, words.length - i); n >= 1; n--) {
      const phrase = words
        .slice(i, i + n)
        .map((w) => w.word)
        .join(' ');
      if (phrase.length < minCityLen) continue;
      const ap = CITY_INDEX.get(phrase);
      if (ap && !seen.has(ap.iata)) {
        seen.add(ap.iata);
        hits.push({ iata: ap.iata, index: words[i].index });
        break;
      }
    }
  }
  return hits;
}

/**
 * Fast O(words) lookup of any of the 249 ISO countries (or common aliases) inside free-form text.
 */
export function findCountryInText(rawText: string, minLen = 3): CountryInfo | null {
  const norm = normalizeSearchText(rawText);
  if (!norm || norm.length < minLen) return null;

  const exact = COUNTRY_INDEX.get(norm);
  if (exact) return exact;

  const tokens = norm.split(/[^a-z0-9]+/).filter(Boolean);
  for (let n = Math.min(4, tokens.length); n >= 1; n--) {
    for (let i = 0; i <= tokens.length - n; i++) {
      const phrase = tokens.slice(i, i + n).join(' ');
      if (phrase.length < minLen) continue;
      const hit = COUNTRY_INDEX.get(phrase);
      if (hit) return hit;
    }
  }
  return null;
}

export function lookupAirline(code: string): AirlineInfo {
  const clean = code.trim().toUpperCase();
  return (
    AIRLINES[clean] ?? {
      code: clean,
      name: `${clean} Airlines`,
      loyaltyProgram: `${clean} Frequent Flyer`,
    }
  );
}

/**
 * Great-circle distance between two coordinates using the Haversine formula (in statute miles).
 */
export function calculateDistanceMiles(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 3958.7613; // Earth radius in miles
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export function estimateFlightDurationMinutes(distanceMiles: number): number {
  if (distanceMiles <= 0) return 90;
  // Average jet cruise ~500 mph + 35 min taxi/climb/descent overhead
  return Math.max(45, Math.round((distanceMiles / 500) * 60 + 35));
}

export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

const CURATED_PLACE_COUNTRY_MAP: Record<string, string> = {
  // India
  coorg: 'IN', kodagu: 'IN', masinagudi: 'IN', ooty: 'IN', munnar: 'IN', ladakh: 'IN',
  leh: 'IN', manali: 'IN', shimla: 'IN', udaipur: 'IN', mysore: 'IN', mysuru: 'IN',
  varanasi: 'IN', rishikesh: 'IN', hampi: 'IN', wayanad: 'IN', chikmagalur: 'IN',
  kodaikanal: 'IN', darjeeling: 'IN', gangtok: 'IN', shillong: 'IN', goa: 'IN',
  kerala: 'IN', andaman: 'IN', lakshadweep: 'IN', pondicherry: 'IN', puducherry: 'IN',
  jaipur: 'IN', agra: 'IN', mahabaleshwar: 'IN', lonavala: 'IN', alleppey: 'IN',
  alappuzha: 'IN', gokarna: 'IN', spiti: 'IN', kasol: 'IN', kashmir: 'IN',
  srinagar: 'IN', nainital: 'IN', mussoorie: 'IN', kabini: 'IN', bandipur: 'IN',
  nagarhole: 'IN', madikeri: 'IN', yercaud: 'IN', valparai: 'IN', varkala: 'IN',
  kovalam: 'IN', rameswaram: 'IN', madurai: 'IN', pushkar: 'IN', jodhpur: 'IN',
  jaisalmer: 'IN', ranthambore: 'IN', 'jim corbett': 'IN', corbett: 'IN',
  meghalaya: 'IN', sikkim: 'IN', himachal: 'IN', uttarakhand: 'IN', rajasthan: 'IN',
  karnataka: 'IN', 'tamil nadu': 'IN', bengaluru: 'IN', bangalore: 'IN', mumbai: 'IN',
  delhi: 'IN', chennai: 'IN', hyderabad: 'IN', kolkata: 'IN', kochi: 'IN', pune: 'IN',
  // Switzerland
  swiss: 'CH', lucerne: 'CH', luzern: 'CH', interlaken: 'CH', zermatt: 'CH',
  grindelwald: 'CH', lauterbrunnen: 'CH', montreux: 'CH', jungfrau: 'CH',
  jungfraujoch: 'CH', 'st moritz': 'CH', davos: 'CH', bern: 'CH', basel: 'CH',
  geneva: 'CH', zurich: 'CH',
  // Japan
  kyoto: 'JP', tokyo: 'JP', osaka: 'JP', fuji: 'JP', 'mt fuji': 'JP', 'mount fuji': 'JP',
  hakone: 'JP', nara: 'JP', hiroshima: 'JP', sapporo: 'JP', hokkaido: 'JP',
  okinawa: 'JP', kanazawa: 'JP', takayama: 'JP', nikko: 'JP', kamakura: 'JP',
  fukuoka: 'JP', shibuya: 'JP', shinjuku: 'JP',
  // Italy
  amalfi: 'IT', 'amalfi coast': 'IT', 'cinque terre': 'IT', florence: 'IT',
  tuscany: 'IT', como: 'IT', 'lake como': 'IT', dolomites: 'IT', positano: 'IT',
  sorrento: 'IT', capri: 'IT', venice: 'IT', milan: 'IT', rome: 'IT', naples: 'IT',
  sicily: 'IT', sardinia: 'IT', verona: 'IT', pisa: 'IT', bologna: 'IT',
  // France
  paris: 'FR', nice: 'FR', cannes: 'FR', chamonix: 'FR', annecy: 'FR',
  strasbourg: 'FR', colmar: 'FR', lyon: 'FR', provence: 'FR', normandy: 'FR',
  bordeaux: 'FR', marseille: 'FR', 'mont saint michel': 'FR',
  // Germany, Benelux, Austria
  'black forest': 'DE', heidelberg: 'DE', munich: 'DE', berlin: 'DE', frankfurt: 'DE',
  cologne: 'DE', hamburg: 'DE', stuttgart: 'DE', freiburg: 'DE', bavaria: 'DE',
  amsterdam: 'NL', rotterdam: 'NL', utrecht: 'NL', giethoorn: 'NL',
  brussels: 'BE', bruges: 'BE', ghent: 'BE', antwerp: 'BE',
  vienna: 'AT', salzburg: 'AT', innsbruck: 'AT', hallstatt: 'AT', tyrol: 'AT',
  // Spain, Portugal, Greece, UK, Poland
  barcelona: 'ES', madrid: 'ES', seville: 'ES', granada: 'ES', ibiza: 'ES',
  mallorca: 'ES', majorca: 'ES', tenerife: 'ES', valencia: 'ES', malaga: 'ES',
  andalusia: 'ES', lisbon: 'PT', porto: 'PT', algarve: 'PT', sintra: 'PT',
  madeira: 'PT', azores: 'PT', santorini: 'GR', mykonos: 'GR', athens: 'GR',
  crete: 'GR', rhodes: 'GR', corfu: 'GR', zakynthos: 'GR',
  london: 'GB', edinburgh: 'GB', 'scottish highlands': 'GB', cotswolds: 'GB',
  'lake district': 'GB', cornwall: 'GB', bath: 'GB', oxford: 'GB', cambridge: 'GB',
  warsaw: 'PL', krakow: 'PL', gdansk: 'PL', wroclaw: 'PL', zakopane: 'PL',
  // Middle East & Africa
  dubai: 'AE', 'abu dhabi': 'AE', sharjah: 'AE', doha: 'QA',
  istanbul: 'TR', cappadocia: 'TR', antalya: 'TR', bodrum: 'TR', pamukkale: 'TR',
  cairo: 'EG', luxor: 'EG', aswan: 'EG', giza: 'EG', 'sharm el sheikh': 'EG',
  marrakech: 'MA', marrakesh: 'MA', casablanca: 'MA', chefchaouen: 'MA',
  petra: 'JO', 'wadi rum': 'JO', amman: 'JO',
  'cape town': 'ZA', kruger: 'ZA', 'masai mara': 'KE', 'maasai mara': 'KE',
  serengeti: 'TZ', zanzibar: 'TZ', kilimanjaro: 'TZ',
  // Asia-Pacific
  bangkok: 'TH', phuket: 'TH', krabi: 'TH', 'chiang mai': 'TH', 'koh samui': 'TH',
  pattaya: 'TH', 'phi phi': 'TH',
  bali: 'ID', ubud: 'ID', seminyak: 'ID', canggu: 'ID', lombok: 'ID', komodo: 'ID',
  maldives: 'MV', hanoi: 'VN', 'ho chi minh': 'VN', saigon: 'VN', 'da nang': 'VN',
  'hoi an': 'VN', 'ha long': 'VN', halong: 'VN', 'phu quoc': 'VN', sapa: 'VN',
  'kuala lumpur': 'MY', penang: 'MY', langkawi: 'MY', malacca: 'MY', melaka: 'MY',
  singapore: 'SG', sentosa: 'SG',
  colombo: 'LK', kandy: 'LK', ella: 'LK', galle: 'LK', sigiriya: 'LK', mirissa: 'LK',
  kathmandu: 'NP', pokhara: 'NP', everest: 'NP', annapurna: 'NP',
  seoul: 'KR', busan: 'KR', jeju: 'KR', gyeongju: 'KR',
  sydney: 'AU', melbourne: 'AU', brisbane: 'AU', 'gold coast': 'AU', perth: 'AU', tasmania: 'AU',
  queenstown: 'NZ', auckland: 'NZ', rotorua: 'NZ', 'milford sound': 'NZ',
  // Americas & North Atlantic
  reykjavik: 'IS', 'golden circle': 'IS',
  hawaii: 'US', maui: 'US', oahu: 'US', honolulu: 'US', aspen: 'US',
  yosemite: 'US', yellowstone: 'US', 'grand canyon': 'US', 'las vegas': 'US',
  'new york': 'US', nyc: 'US', 'san francisco': 'US', 'los angeles': 'US',
  miami: 'US', chicago: 'US', seattle: 'US', boston: 'US', orlando: 'US', alaska: 'US',
  banff: 'CA', jasper: 'CA', whistler: 'CA', vancouver: 'CA', toronto: 'CA', montreal: 'CA',
  cancun: 'MX', tulum: 'MX', 'playa del carmen': 'MX', cabo: 'MX', 'mexico city': 'MX',
  'machu picchu': 'PE', cusco: 'PE', lima: 'PE',
};

const NON_PLACE_WORDS = new Set([
  'trip', 'trips', 'road', 'cafe', 'rasta', 'park', 'camp', 'lake', 'hill', 'hills',
  'beach', 'island', 'coast', 'north', 'south', 'east', 'west', 'new', 'old',
  'spring', 'summer', 'autumn', 'winter', 'fall', 'holiday', 'holidays', 'tour',
  'drive', 'loop', 'escape', 'getaway', 'weekend', 'family', 'friends', 'work',
  'business', 'honeymoon', 'anniversary', 'vacation', 'adventure', 'journey',
  'diary', 'ledger', 'note', 'notes', 'bill', 'receipt', 'hotel', 'resort',
  'stay', 'flight', 'train', 'bus', 'car', 'ferry', 'walk', 'trek', 'hike',
  'ski', 'snow', 'mountain', 'mountains', 'desert', 'city', 'town', 'village',
  'retreat', 'valley', 'secret', 'europe', 'asia', 'africa', 'world', 'global',
  'international', 'coffee', 'dinner', 'lunch', 'breakfast', 'food', 'run',
  'day', 'days', 'night', 'nights', 'long', 'short', 'first', 'last', 'home',
]);

/**
 * Extracts 1 or more real ISO-249 countries mentioned anywhere in free-form text
 * (e.g. Trip Title + Destination: "Masinagudi Trip" -> [India],
 * "Japan & South Korea" -> [Japan, South Korea], "Rasta Cafe" -> []).
 * Never invents fake countries from arbitrary venue/business names.
 */
export function inferCountriesFromText(rawText: string): CountryInfo[] {
  const norm = normalizeSearchText(rawText);
  if (!norm) return [];

  const tokens = norm.split(/[^a-z0-9]+/).filter(Boolean);
  if (tokens.length === 0) return [];

  const found: Array<{ country: CountryInfo; pos: number }> = [];
  const seen = new Set<string>();
  const record = (country: CountryInfo | undefined, pos: number) => {
    if (!country || seen.has(country.code)) return;
    seen.add(country.code);
    found.push({ country, pos });
  };

  for (let i = 0; i < tokens.length; i++) {
    let matchedLen = 0;
    for (let n = Math.min(4, tokens.length - i); n >= 1; n--) {
      const phrase = tokens.slice(i, i + n).join(' ');
      if (n === 1 && NON_PLACE_WORDS.has(phrase)) continue;

      // 1. Direct ISO country name / alias (allow 2-letter "uk", require >= 3 chars otherwise to avoid "us" pronoun)
      if (phrase === 'uk' || phrase.length >= 3) {
        const cHit = COUNTRY_INDEX.get(phrase);
        if (cHit) {
          record(cHit, i);
          matchedLen = n;
          break;
        }
      }

      // 2. Curated popular travel towns & regions (Masinagudi, Coorg, Kyoto, Lucerne, Bali, etc.)
      const curatedCode = CURATED_PLACE_COUNTRY_MAP[phrase];
      if (curatedCode && COUNTRIES[curatedCode]) {
        record(COUNTRIES[curatedCode], i);
        matchedLen = n;
        break;
      }

      // 3. Known commercial airport cities (major/regional airports only to avoid tiny airstrip false positives)
      if (phrase.length >= 4) {
        const cityAp = CITY_INDEX.get(phrase);
        if (cityAp && cityAp.sizeRank >= 1 && COUNTRIES[cityAp.countryCode]) {
          record(COUNTRIES[cityAp.countryCode], i);
          matchedLen = n;
          break;
        }
      }
    }
    if (matchedLen > 1) {
      i += matchedLen - 1;
    }
  }

  found.sort((a, b) => a.pos - b.pos);
  return found.map((f) => f.country);
}

/**
 * Detects legacy trips created by older builds that stamped unknown destinations
 * with `{ flagEmoji: '🌍', countryCode: 'US' }` (e.g. "Rasta Cafe" or "Europe").
 */
export function isLegacyUnknownCountryPlaceholder(trip: {
  countryCode?: string | null;
  flagEmoji?: string | null;
  destinationCountry?: string | null;
  destinationCity?: string | null;
}): boolean {
  if ((trip.countryCode || '').trim().toUpperCase() !== 'US') return false;
  if (trip.flagEmoji !== '🌍') return false;
  const countryText = `${trip.destinationCountry || ''} ${trip.destinationCity || ''}`.toLowerCase();
  return !/\b(?:usa|u\.s\.a\.?|united states|america)\b/.test(countryText);
}

/**
 * Strictly resolves real ISO-249 countries for a trip that has no flights/stops yet
 * (e.g. road trips like "Masinagudi Trip" or multi-country trips picked in CountryMultiPicker).
 * Guarantees non-countries like "Rasta Cafe", "Europe", or "World Adventure" are NEVER emitted.
 */
export function resolveTripFallbackCountries(trip: {
  title?: string | null;
  destinationCity?: string | null;
  destinationCountry?: string | null;
  countryCode?: string | null;
  flagEmoji?: string | null;
}): CountryInfo[] {
  const out: CountryInfo[] = [];
  const seen = new Set<string>();
  const add = (c: CountryInfo | null | undefined) => {
    if (!c || seen.has(c.code)) return;
    seen.add(c.code);
    out.push(c);
  };

  // 1. Explicit comma/bullet-separated ISO country names stored in destinationCountry
  //    (e.g. "India" or "Switzerland, Italy, France" from CountryMultiPicker)
  const rawDestCountry = (trip.destinationCountry || '').trim();
  if (rawDestCountry) {
    const parts = rawDestCountry
      .split(/[,•/|&]+/)
      .map((p) => p.trim())
      .filter(Boolean);
    for (const part of parts) {
      const exact = lookupCountry(part);
      if (exact) add(exact);
    }
  }
  if (out.length > 0) return out;

  // 2. Validated trip.countryCode (strictly ignoring legacy 🌍 + 'US' unknown placeholder!)
  if (!isLegacyUnknownCountryPlaceholder(trip)) {
    const byCode = lookupCountryByCode(trip.countryCode);
    if (byCode) {
      add(byCode);
      return out;
    }
  }

  // 3. Auto-interpret from Trip Title + Destination City (fixes legacy "Masinagudi Trip" / "Rasta Cafe"!)
  const inferred = inferCountriesFromText(`${trip.title || ''} ${trip.destinationCity || ''}`);
  for (const c of inferred) add(c);

  return out;
}

export function inferDestinationVibe(destinationText: string): {
  vibe: TripVibe;
  flag: string;
  country: string;
  countryCode: string;
  lat: number;
  lng: number;
} {
  const trimmed = (destinationText || '').trim();
  const q = normalizeSearchText(trimmed);

  // 1. Exact uppercase 3-letter IATA code (avoids mixed-case city names like "Goa" colliding with Genoa "GOA")
  if (/^[A-Z]{3}$/.test(trimmed)) {
    const byCode = lookupAirport(trimmed);
    if (byCode) {
      return {
        vibe: byCode.vibe,
        flag: byCode.flag,
        country: byCode.country,
        countryCode: byCode.countryCode,
        lat: byCode.lat,
        lng: byCode.lng,
      };
    }
  }

  // 2. Specific regional vibe overrides before generic country vibes
  if (/(kyoto|tokyo|osaka|japan|fuji|sapporo)/.test(q)) {
    return { vibe: 'japan', flag: '🇯🇵', country: 'Japan', countryCode: 'JP', lat: 35.6762, lng: 139.6503 };
  }
  if (/(goa|kerala|andaman|lakshadweep|pondicherry|puducherry)/.test(q)) {
    return { vibe: 'tropical', flag: '🇮🇳', country: 'India', countryCode: 'IN', lat: 15.2993, lng: 74.124 };
  }
  if (/(swiss|zurich|lucerne|interlaken|zermatt)/.test(q)) {
    return { vibe: 'alpine', flag: '🇨🇭', country: 'Switzerland', countryCode: 'CH', lat: 46.8182, lng: 8.2275 };
  }
  if (/(amalfi|cinque terre|positano|sorrento|capri)/.test(q)) {
    return { vibe: 'coastal', flag: '🇮🇹', country: 'Italy', countryCode: 'IT', lat: 40.6333, lng: 14.6029 };
  }

  // 3. Match any known commercial airport city
  const cityHit = findCityAirportInText(trimmed, 3);
  if (cityHit && cityHit.sizeRank >= 1) {
    return {
      vibe: cityHit.vibe,
      flag: cityHit.flag,
      country: cityHit.country,
      countryCode: cityHit.countryCode,
      lat: cityHit.lat,
      lng: cityHit.lng,
    };
  }

  // 4. Match any of the 249 ISO countries or curated travel places (e.g. Masinagudi, Coorg, Bali, Nepal, Iceland)
  const inferredCountries = inferCountriesFromText(trimmed);
  if (inferredCountries.length > 0) {
    const first = inferredCountries[0];
    let vibe: TripVibe = COUNTRY_VIBE_MAP[first.code] ?? 'city';
    if (/(jaipur|rajasthan|jaisalmer|jodhpur|udaipur)/.test(q)) vibe = 'desert';
    else if (/(hawaii|cancun|tulum|bali|maldives|phuket|krabi|beach|island|tropical)/.test(q)) vibe = 'tropical';
    else if (/(banff|aspen|alps|ladakh|manali|shimla|spiti|everest|annapurna|mountain|snow|ski)/.test(q)) vibe = 'alpine';
    else if (/(coast|santorini|mykonos|algarve|lisbon|barcelona|mallorca|ibiza)/.test(q)) vibe = 'coastal';
    return {
      vibe,
      flag: first.flag,
      country: first.name,
      countryCode: first.code,
      lat: first.lat,
      lng: first.lng,
    };
  }

  // 5. Generic vibe-only fallbacks — NEVER stamp arbitrary venue/text as a country!
  if (/(alps|mountain|snow|ski)/.test(q)) {
    return { vibe: 'alpine', flag: '🏔️', country: '', countryCode: '', lat: 0, lng: 0 };
  }
  if (/(beach|island|tropical)/.test(q)) {
    return { vibe: 'tropical', flag: '🏝️', country: '', countryCode: '', lat: 0, lng: 0 };
  }
  if (/(desert|safari)/.test(q)) {
    return { vibe: 'desert', flag: '🐪', country: '', countryCode: '', lat: 0, lng: 0 };
  }
  if (/(coast|sea|ocean)/.test(q)) {
    return { vibe: 'coastal', flag: '🌊', country: '', countryCode: '', lat: 0, lng: 0 };
  }
  return { vibe: 'city', flag: '🌍', country: '', countryCode: '', lat: 0, lng: 0 };
}
