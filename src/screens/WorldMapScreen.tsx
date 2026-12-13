import React, { useCallback, useMemo, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { WorldMapSvg } from '../components/map/WorldMapSvg';
import { useApp } from '../context/AppContext';
import { useTheme, useThemedStyles } from '../context/ThemeContext';
import { lookupAirport } from '../db/airportsData';
import { getTripStatus } from '../db/database';
import { formatDistance, formatDistanceValue, milesToKm } from '../services/distanceUtils';
import { formatHumanDateRange } from '../services/flightTimingUtils';
import {
  computeBoundingViewport,
  FULL_WORLD_VIEWPORT,
  MapPoint,
  MapViewport,
  projectLatLng,
} from '../services/mapViewport';
import {
  computeTransportLegDistanceKm,
  resolveGroundRoutesForMap,
} from '../services/multimodalService';
import { deriveGlobalTravelGeography } from '../services/travelGeography';
import { formatMoney, ThemeColors, ThemeShadows } from '../theme/tokens';

interface Props {
  onOpenTrip: (tripId: string) => void;
  onNewTrip?: () => void;
  onOpenScanner?: () => void;
  onOpenSettings?: () => void;
}

type MapModeFilter = 'all' | 'flight' | 'rail_bus' | 'road' | 'ferry';

export const WorldMapScreen: React.FC<Props> = ({
  onOpenTrip,
  onNewTrip,
  onOpenScanner,
  onOpenSettings,
}) => {
  const {
    profile,
    trips,
    allFlights,
    allTransports,
    allStops,
    getSummaryForTrip,
    getMemoriesForTrip,
    loadDemoTrips,
  } = useApp();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const [selectedYear, setSelectedYear] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(trips[0]?.id ?? null);
  const [modeFilter, setModeFilter] = useState<MapModeFilter>('all');
  const [viewport, setViewport] = useState<MapViewport>(FULL_WORLD_VIEWPORT);
  const [mapGestureActive, setMapGestureActive] = useState(false);

  // Extract distinct trip years newest-first (e.g. ['2026', '2025'])
  const availableYears = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of trips) {
      const yr = (t.startDate || '').slice(0, 4);
      if (/^\d{4}$/.test(yr)) {
        counts.set(yr, (counts.get(yr) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([year, count]) => ({ year, count }));
  }, [trips]);

  const activeYear =
    selectedYear && availableYears.some((y) => y.year === selectedYear)
      ? selectedYear
      : null;

  const visibleTrips = useMemo(() => {
    const filtered = activeYear
      ? trips.filter((t) => (t.startDate || '').startsWith(activeYear))
      : trips;
    return [...filtered].sort((a, b) => (b.startDate || '').localeCompare(a.startDate || ''));
  }, [trips, activeYear]);

  const visibleTripIds = useMemo(
    () => new Set(visibleTrips.map((t) => t.id)),
    [visibleTrips]
  );

  const visibleFlights = useMemo(
    () => allFlights.filter((f) => visibleTripIds.has(f.tripId)),
    [allFlights, visibleTripIds]
  );

  const visibleTransports = useMemo(
    () => allTransports.filter((t) => visibleTripIds.has(t.tripId)),
    [allTransports, visibleTripIds]
  );

  const allGroundRoutes = useMemo(
    () => resolveGroundRoutesForMap(visibleTransports),
    [visibleTransports]
  );

  const visibleStops = useMemo(
    () => allStops.filter((s) => visibleTripIds.has(s.tripId)),
    [allStops, visibleTripIds]
  );

  const geography = useMemo(
    () =>
      deriveGlobalTravelGeography(
        visibleTrips,
        visibleFlights,
        visibleTransports,
        visibleStops
      ),
    [visibleTrips, visibleFlights, visibleTransports, visibleStops]
  );

  // Mode counts for interactive filter pills
  const flightCount = visibleFlights.length;
  const railBusCount = useMemo(
    () => allGroundRoutes.filter((r) => r.routeGroup === 'rail_bus').length,
    [allGroundRoutes]
  );
  const roadCount = useMemo(
    () => allGroundRoutes.filter((r) => r.routeGroup === 'road').length,
    [allGroundRoutes]
  );
  const ferryCount = useMemo(
    () => allGroundRoutes.filter((r) => r.routeGroup === 'ferry').length,
    [allGroundRoutes]
  );

  const effectiveModeFilter: MapModeFilter = useMemo(() => {
    if (modeFilter === 'flight' && flightCount === 0) return 'all';
    if (modeFilter === 'rail_bus' && railBusCount === 0) return 'all';
    if (modeFilter === 'road' && roadCount === 0) return 'all';
    if (modeFilter === 'ferry' && ferryCount === 0) return 'all';
    return modeFilter;
  }, [modeFilter, flightCount, railBusCount, roadCount, ferryCount]);

  // Filtered routes passed to WorldMapSvg
  const mapFlights = useMemo(
    () =>
      effectiveModeFilter === 'all' || effectiveModeFilter === 'flight'
        ? visibleFlights
        : [],
    [visibleFlights, effectiveModeFilter]
  );

  const mapGroundRoutes = useMemo(() => {
    if (effectiveModeFilter === 'all') return allGroundRoutes;
    if (effectiveModeFilter === 'flight') return [];
    return allGroundRoutes.filter((r) => r.routeGroup === effectiveModeFilter);
  }, [allGroundRoutes, effectiveModeFilter]);

  const mapVisitedPins = useMemo(() => {
    if (effectiveModeFilter === 'all') return geography.visitedCities;
    const matchingTripIds = new Set<string>();
    for (const f of mapFlights) matchingTripIds.add(f.tripId);
    for (const g of mapGroundRoutes) matchingTripIds.add(g.tripId);
    if (matchingTripIds.size === 0) return geography.visitedCities;
    return geography.visitedCities.filter((p) => matchingTripIds.has(p.tripId));
  }, [geography.visitedCities, effectiveModeFilter, mapFlights, mapGroundRoutes]);

  const selectedTrip = useMemo(
    () => visibleTrips.find((t) => t.id === selectedId) ?? visibleTrips[0] ?? null,
    [visibleTrips, selectedId]
  );

  const visitedCountryCodes = useMemo(
    () => geography.countryStamps.map((s) => s.code),
    [geography.countryStamps]
  );

  const collectPointsForTrip = useCallback(
    (tripId: string): MapPoint[] => {
      const pts: MapPoint[] = [];
      for (const pin of geography.visitedCities) {
        if (pin.tripId === tripId) {
          pts.push(projectLatLng(pin.lat, pin.lng));
        }
      }
      for (const g of allGroundRoutes) {
        if (g.tripId === tripId) {
          pts.push(projectLatLng(g.origin.lat, g.origin.lng));
          pts.push(projectLatLng(g.destination.lat, g.destination.lng));
        }
      }
      for (const f of visibleFlights) {
        if (f.tripId === tripId) {
          const o = lookupAirport(f.originIata);
          const d = lookupAirport(f.destIata);
          if (o) pts.push(projectLatLng(o.lat, o.lng));
          if (d) pts.push(projectLatLng(d.lat, d.lng));
        }
      }
      if (!pts.length) {
        const trip = visibleTrips.find((t) => t.id === tripId);
        if (trip) pts.push(projectLatLng(trip.lat, trip.lng));
      }
      return pts;
    },
    [geography.visitedCities, allGroundRoutes, visibleFlights, visibleTrips]
  );

  const handleFocusSelectedTrip = useCallback(() => {
    if (!selectedTrip) return;
    Haptics.selectionAsync().catch(() => {});
    const pts = collectPointsForTrip(selectedTrip.id);
    if (!pts.length) return;
    setViewport(
      computeBoundingViewport(pts, {
        paddingRatio: 0.35,
        minSpanX: 28,
        maxZoom: 11,
      })
    );
  }, [selectedTrip, collectPointsForTrip]);

  const handleSelectModeFilter = (nextMode: MapModeFilter) => {
    Haptics.selectionAsync().catch(() => {});
    setModeFilter(nextMode);

    if (nextMode === 'all') {
      setViewport(FULL_WORLD_VIEWPORT);
      return;
    }

    if (nextMode === 'flight') {
      const pts: MapPoint[] = [];
      for (const f of visibleFlights) {
        const o = lookupAirport(f.originIata);
        const d = lookupAirport(f.destIata);
        if (o) pts.push(projectLatLng(o.lat, o.lng));
        if (d) pts.push(projectLatLng(d.lat, d.lng));
      }
      setViewport(
        pts.length
          ? computeBoundingViewport(pts, { paddingRatio: 0.22, minSpanX: 45, maxZoom: 6 })
          : FULL_WORLD_VIEWPORT
      );
      return;
    }

    // Ground/Sea mode selected (Road Trips / Rail & Bus / Ferries) -> auto-zoom tightly!
    const matching = allGroundRoutes.filter((r) => r.routeGroup === nextMode);
    if (matching.length > 0) {
      // Also select the first matching trip if the currently selected trip doesn't have this mode
      if (!selectedTrip || !matching.some((r) => r.tripId === selectedTrip.id)) {
        setSelectedId(matching[0].tripId);
      }
      const pts: MapPoint[] = [];
      for (const r of matching) {
        pts.push(projectLatLng(r.origin.lat, r.origin.lng));
        pts.push(projectLatLng(r.destination.lat, r.destination.lng));
      }
      setViewport(
        computeBoundingViewport(pts, {
          paddingRatio: 0.35,
          minSpanX: 26,
          maxZoom: 11,
        })
      );
    }
  };

  const distanceUnit = profile?.distanceUnit ?? 'km';
  const totalDistanceKm =
    visibleFlights.reduce((sum, f) => sum + milesToKm(f.distanceMiles), 0) +
    visibleTransports.reduce((sum, t) => sum + (t.distanceKm ?? 0), 0);
  const totalDistanceDisplay = formatDistanceValue(totalDistanceKm, distanceUnit);
  const earthCircumferenceKm = 40075;
  const earthLaps = (totalDistanceKm / earthCircumferenceKm).toFixed(2);
  const countriesCount = geography.countryStamps.length;
  const citiesCount = new Set(
    geography.visitedCities.map((c) => `${c.countryCode}:${c.city.toLowerCase()}`)
  ).size;

  const selectedSummary = selectedTrip ? getSummaryForTrip(selectedTrip.id) : null;
  const selectedGeo = selectedTrip ? geography.byTripId[selectedTrip.id] : null;
  const selectedHighlight = selectedTrip
    ? getMemoriesForTrip(selectedTrip.id)[0]
    : undefined;
  const selectedPrimaryFlag =
    selectedGeo?.visitedCountries[0]?.flag || selectedTrip?.flagEmoji || '🌍';
  const selectedExtraCountries =
    selectedGeo && selectedGeo.visitedCountries.length > 1
      ? selectedGeo.visitedCountries.length - 1
      : 0;

  // Compact route legs strip for the selected trip postcard (strict chronological order across flights & ground)
  const selectedRouteLegs = useMemo(() => {
    if (!selectedTrip) return [];
    const items: Array<{ id: string; sortKey: string; emoji: string; label: string; distLabel?: string; color: string }> = [];
    const tripTransports = visibleTransports.filter((t) => t.tripId === selectedTrip.id);
    for (const leg of tripTransports) {
      const emoji =
        leg.mode === 'own_car' || leg.mode === 'rental_car'
          ? '🚗'
          : leg.mode === 'train'
            ? '🚆'
            : leg.mode === 'bus'
              ? '🚌'
              : leg.mode === 'ferry'
                ? '⛴️'
                : '🚐';
      const color =
        leg.mode === 'own_car' || leg.mode === 'rental_car'
          ? '#D97706'
          : leg.mode === 'ferry'
            ? '#0284C7'
            : '#0D9488';
      const km = computeTransportLegDistanceKm(leg);
      const orig = (leg.origin || '').split(',')[0].trim();
      const dest = (leg.destination || '').split(',')[0].trim();
      if (!orig && !dest) continue;
      items.push({
        id: `t_${leg.id}`,
        sortKey: (leg.startDate || '9999-99-99').slice(0, 16) + '_1',
        emoji,
        label: orig && dest ? `${orig} → ${dest}` : orig || dest,
        distLabel: km > 0 ? formatDistance(km, distanceUnit) : undefined,
        color,
      });
    }
    const tripFlights = visibleFlights.filter((f) => f.tripId === selectedTrip.id);
    for (const f of tripFlights) {
      items.push({
        id: `f_${f.id}`,
        sortKey: (f.departureTime || '9999-99-99').slice(0, 16) + '_0',
        emoji: '✈️',
        label: `${f.originIata} → ${f.destIata}`,
        distLabel: f.distanceMiles > 0 ? formatDistance(milesToKm(f.distanceMiles), distanceUnit) : undefined,
        color: '#F97316',
      });
    }
    items.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
    return items.slice(0, 8);
  }, [selectedTrip, visibleTransports, visibleFlights, distanceUnit]);

  const hasAnyRoutes = flightCount > 0 || allGroundRoutes.length > 0;

  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
      scrollEnabled={!mapGestureActive}
    >
      <View style={styles.headerRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Your World Map</Text>
          <Text style={styles.subtitle}>
            {activeYear
              ? `${activeYear} scratch-map · pinch to zoom or tap a mode`
              : 'Visited countries glow · pinch to zoom or focus any trip'}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {Number(earthLaps) > 0 && (
            <View style={styles.orbitBadge}>
              <Text style={styles.orbitText}>{earthLaps}× around Earth</Text>
            </View>
          )}
          {onOpenSettings && (
            <TouchableOpacity
              onPress={onOpenSettings}
              activeOpacity={0.82}
              accessibilityLabel="Settings & Backup"
              style={{
                width: 34,
                height: 34,
                borderRadius: 17,
                backgroundColor: colors.card,
                borderWidth: 1,
                borderColor: colors.border,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Ionicons name="settings-outline" size={17} color={colors.ink} />
            </TouchableOpacity>
          )}
        </View>
      </View>

      <WorldMapSvg
        trips={visibleTrips}
        flights={mapFlights}
        groundRoutes={mapGroundRoutes}
        visitedPins={mapVisitedPins}
        visitedCountryCodes={visitedCountryCodes}
        transitHubs={effectiveModeFilter === 'all' || effectiveModeFilter === 'flight' ? geography.transitHubs : []}
        selectedTripId={selectedTrip?.id ?? null}
        onSelectTrip={setSelectedId}
        viewport={viewport}
        onViewportChange={setViewport}
        onFocusSelectedTrip={handleFocusSelectedTrip}
        canFocusSelectedTrip={Boolean(selectedTrip)}
        onGestureActiveChange={setMapGestureActive}
      />

      {/* Interactive Mode Filter Pills (single clean scrollable row with soft right-edge fade) */}
      {hasAnyRoutes && (
        <View style={{ position: 'relative' }}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 6, paddingVertical: 2, paddingRight: 26 }}
          >
            <TouchableOpacity
              onPress={() => handleSelectModeFilter('all')}
              style={[
                styles.modePill,
                { paddingHorizontal: 10 },
                effectiveModeFilter === 'all' && styles.modePillActive,
              ]}
              activeOpacity={0.82}
            >
              <Text
                style={[
                  styles.modePillText,
                  effectiveModeFilter === 'all' && styles.modePillTextActive,
                ]}
              >
                All Routes
              </Text>
            </TouchableOpacity>
            {flightCount > 0 && (
              <TouchableOpacity
                onPress={() => handleSelectModeFilter('flight')}
                style={[
                  styles.modePill,
                  { paddingHorizontal: 10 },
                  effectiveModeFilter === 'flight' && {
                    backgroundColor: '#F97316',
                    borderColor: '#EA580C',
                  },
                ]}
                activeOpacity={0.82}
              >
                <View
                  style={[
                    styles.modeDot,
                    { backgroundColor: effectiveModeFilter === 'flight' ? '#FFFFFF' : '#F97316' },
                  ]}
                />
                <Text
                  style={[
                    styles.modePillText,
                    effectiveModeFilter === 'flight' && styles.modePillTextActive,
                  ]}
                >
                  Flights ({flightCount})
                </Text>
              </TouchableOpacity>
            )}
            {railBusCount > 0 && (
              <TouchableOpacity
                onPress={() => handleSelectModeFilter('rail_bus')}
                style={[
                  styles.modePill,
                  { paddingHorizontal: 10 },
                  effectiveModeFilter === 'rail_bus' && {
                    backgroundColor: '#0D9488',
                    borderColor: '#0F766E',
                  },
                ]}
                activeOpacity={0.82}
              >
                <View
                  style={[
                    styles.modeDot,
                    { backgroundColor: effectiveModeFilter === 'rail_bus' ? '#FFFFFF' : '#0D9488' },
                  ]}
                />
                <Text
                  style={[
                    styles.modePillText,
                    effectiveModeFilter === 'rail_bus' && styles.modePillTextActive,
                  ]}
                >
                  Rail &amp; Bus ({railBusCount})
                </Text>
              </TouchableOpacity>
            )}
            {roadCount > 0 && (
              <TouchableOpacity
                onPress={() => handleSelectModeFilter('road')}
                style={[
                  styles.modePill,
                  { paddingHorizontal: 10 },
                  effectiveModeFilter === 'road' && {
                    backgroundColor: '#7C3AED',
                    borderColor: '#6D28D9',
                  },
                ]}
                activeOpacity={0.82}
              >
                <View
                  style={[
                    styles.modeDot,
                    { backgroundColor: effectiveModeFilter === 'road' ? '#FFFFFF' : '#7C3AED' },
                  ]}
                />
                <Text
                  style={[
                    styles.modePillText,
                    effectiveModeFilter === 'road' && styles.modePillTextActive,
                  ]}
                >
                  Road ({roadCount})
                </Text>
              </TouchableOpacity>
            )}
            {ferryCount > 0 && (
              <TouchableOpacity
                onPress={() => handleSelectModeFilter('ferry')}
                style={[
                  styles.modePill,
                  { paddingHorizontal: 10 },
                  effectiveModeFilter === 'ferry' && {
                    backgroundColor: '#0284C7',
                    borderColor: '#0369A1',
                  },
                ]}
                activeOpacity={0.82}
              >
                <View
                  style={[
                    styles.modeDot,
                    { backgroundColor: effectiveModeFilter === 'ferry' ? '#FFFFFF' : '#0284C7' },
                  ]}
                />
                <Text
                  style={[
                    styles.modePillText,
                    effectiveModeFilter === 'ferry' && styles.modePillTextActive,
                  ]}
                >
                  Ferries ({ferryCount})
                </Text>
              </TouchableOpacity>
            )}
          </ScrollView>
          <LinearGradient
            pointerEvents="none"
            colors={['rgba(255,249,242,0)', colors.canvas]}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: 22 }}
          />
        </View>
      )}

      {geography.transitHubs.length > 0 &&
        (effectiveModeFilter === 'all' || effectiveModeFilter === 'flight') && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 4 }}>
            <Text style={{ fontSize: 11, fontWeight: '700', color: colors.inkSoft }}>
              ◯ Transit hubs (not counted as countries):{' '}
              {geography.transitHubs.map((h) => `${h.flag} ${h.iata}`).join('  •  ')}
            </Text>
          </View>
        )}

      {/* Year Filter Strip (auto-shown once trips span 2+ years) */}
      {availableYears.length > 1 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.yearRow}
        >
          <TouchableOpacity
            onPress={() => {
              setSelectedYear(null);
              setViewport(FULL_WORLD_VIEWPORT);
            }}
            style={[styles.yearPill, activeYear === null && styles.yearPillActive]}
            activeOpacity={0.8}
          >
            <Text style={[styles.yearText, activeYear === null && styles.yearTextActive]}>
              All ({trips.length})
            </Text>
          </TouchableOpacity>
          {availableYears.map(({ year, count }) => {
            const active = activeYear === year;
            return (
              <TouchableOpacity
                key={year}
                onPress={() => {
                  setSelectedYear(year);
                  setViewport(FULL_WORLD_VIEWPORT);
                }}
                style={[styles.yearPill, active && styles.yearPillActive]}
                activeOpacity={0.8}
              >
                <Text style={[styles.yearText, active && styles.yearTextActive]}>
                  {year} ({count})
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      )}

      {/* Single-Row Horizontally Scrollable Trip Selector Chips (scales cleanly from 2 to 50+ trips) */}
      {visibleTrips.length > 0 && (
        <View style={{ position: 'relative' }}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={[styles.chipsRow, { paddingRight: 28 }]}
          >
            {visibleTrips.map((t) => {
              const active = t.id === selectedTrip?.id;
              const tGeo = geography.byTripId[t.id];
              const primaryFlag = tGeo?.visitedCountries[0]?.flag || t.flagEmoji || '🌍';
              const extraCountries =
                tGeo && tGeo.visitedCountries.length > 1
                  ? tGeo.visitedCountries.length - 1
                  : 0;
              const chipLabel = (t.title || t.destinationCity || 'Trip').trim();
              return (
                <TouchableOpacity
                  key={t.id}
                  onPress={() => setSelectedId(t.id)}
                  style={[styles.chip, active && styles.chipActive]}
                  activeOpacity={0.8}
                >
                  <Text style={styles.chipFlag}>{primaryFlag}</Text>
                  {extraCountries > 0 && (
                    <View style={[styles.chipPlusBadge, active && styles.chipPlusBadgeActive]}>
                      <Text style={[styles.chipPlusText, active && styles.chipPlusTextActive]}>
                        +{extraCountries}
                      </Text>
                    </View>
                  )}
                  <Text
                    style={[styles.chipText, active && styles.chipTextActive]}
                    numberOfLines={1}
                  >
                    {chipLabel}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
          <LinearGradient
            pointerEvents="none"
            colors={['rgba(255,249,242,0)', colors.canvas]}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: 22 }}
          />
        </View>
      )}

      {/* Selected Pin Mini Postcard or Empty Map Prompt */}
      {selectedTrip && selectedSummary ? (
        <View style={styles.postcard}>
          <View style={styles.postcardTop}>
            <View style={styles.postcardLeft}>
              <View style={styles.flagWrap}>
                <Text style={styles.flag}>{selectedPrimaryFlag}</Text>
                {selectedExtraCountries > 0 && (
                  <View style={styles.flagPlusPill}>
                    <Text style={styles.flagPlusText}>+{selectedExtraCountries}</Text>
                  </View>
                )}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.cityTitle} numberOfLines={2}>
                  {selectedTrip.title}
                </Text>
                <Text style={styles.dateSub}>
                  {selectedGeo && selectedGeo.visitedCountries.length > 0
                    ? `${selectedGeo.countriesLabel} • `
                    : ''}
                  {formatHumanDateRange(selectedTrip.startDate, selectedTrip.endDate)} •{' '}
                  {getTripStatus(selectedTrip).toUpperCase()}
                </Text>
              </View>
            </View>

            <View style={styles.postcardActions}>
              <TouchableOpacity
                onPress={() => onOpenTrip(selectedTrip.id)}
                style={styles.openBtn}
                activeOpacity={0.82}
              >
                <Text style={styles.openBtnText}>Open →</Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Compact Route Legs Strip (wraps cleanly when <=4 legs, chronological order) */}
          {selectedRouteLegs.length > 0 && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingVertical: 1 }}>
              {selectedRouteLegs.map((leg) => (
                <View
                  key={leg.id}
                  style={[styles.routeLegChip, { borderColor: `${leg.color}55` }]}
                >
                  <Text style={styles.routeLegText}>
                    {leg.emoji} {leg.label}
                    {leg.distLabel ? ` · ${leg.distLabel}` : ''}
                  </Text>
                </View>
              ))}
            </View>
          )}

          {selectedHighlight && (
            <View style={styles.quoteBox}>
              <Text style={styles.quoteText} numberOfLines={2}>
                "{selectedHighlight.note}"
              </Text>
            </View>
          )}

          <View style={styles.postcardFooter}>
            <Text style={styles.footerStat}>
              🧭 {formatDistance(selectedSummary.totalDistanceKm, distanceUnit)} • 📸{' '}
              {selectedSummary.memoriesCount} memories
            </Text>
            <Text style={styles.footerSpend}>
              {formatMoney(
                selectedSummary.totalSpentHome,
                profile?.homeCurrency || selectedTrip.homeCurrency
              )}
            </Text>
          </View>
        </View>
      ) : (
        <View style={styles.postcard}>
          <Text style={styles.cityTitle}>🧭 Your map is waiting for its first pin!</Text>
          <Text style={styles.subtitle}>
            Add a trip or scan a flight, train, or road trip to light up your world map.
          </Text>
          <View style={styles.emptyCtaRow}>
            {onNewTrip && (
              <TouchableOpacity
                onPress={onNewTrip}
                style={styles.emptyPrimaryBtn}
                activeOpacity={0.85}
              >
                <Text style={styles.emptyPrimaryText}>+ Create Trip</Text>
              </TouchableOpacity>
            )}
            {onOpenScanner && (
              <TouchableOpacity
                onPress={onOpenScanner}
                style={styles.emptySecondaryBtn}
                activeOpacity={0.85}
              >
                <Text style={styles.emptySecondaryText}>📷 Smart Scan</Text>
              </TouchableOpacity>
            )}
          </View>
          {trips.length === 0 && (
            <TouchableOpacity
              onPress={() => {
                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
                loadDemoTrips();
              }}
              style={styles.emptyDemoBtn}
              activeOpacity={0.85}
            >
              <Text style={styles.emptyDemoText}>🌍 Try 2 Sample Trips</Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* Lifetime / Year Footprint Stats */}
      <View style={styles.statsRow}>
        <View style={styles.statCard}>
          <Text style={[styles.statNum, { color: colors.coral }]}>{countriesCount}</Text>
          <Text style={styles.statLabel}>
            {activeYear ? `Countries (${activeYear})` : 'Countries'}
          </Text>
        </View>
        <View style={styles.statCard}>
          <Text style={[styles.statNum, { color: colors.sky }]}>{citiesCount}</Text>
          <Text style={styles.statLabel}>
            {activeYear ? `Cities (${activeYear})` : 'Cities'}
          </Text>
        </View>
        <View style={styles.statCard}>
          <Text style={[styles.statNum, { color: colors.emerald }]}>
            {totalDistanceDisplay.toLocaleString()}
          </Text>
          <Text style={styles.statLabel}>
            {distanceUnit === 'mi' ? 'Miles Traveled' : 'Km Traveled'}
          </Text>
        </View>
      </View>
    </ScrollView>
  );
};

const createStyles = (COLORS: ThemeColors, SHADOWS: ThemeShadows, isDark: boolean) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: COLORS.canvas },
    content: { padding: 16, paddingBottom: 96, gap: 12 },
    headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
    title: { fontSize: 20, fontWeight: '900', color: COLORS.ink },
    subtitle: { fontSize: 12, color: COLORS.inkMuted, marginTop: 2 },
    orbitBadge: {
      backgroundColor: COLORS.amberSoft,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 99,
      borderWidth: 1,
      borderColor: COLORS.amberBorder,
    },
    orbitText: { fontSize: 12, fontWeight: '900', color: COLORS.amberText },
    modeFilterRow: { gap: 7, paddingVertical: 2, paddingRight: 20 },
    modePill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: COLORS.card,
      paddingHorizontal: 11,
      paddingVertical: 6,
      borderRadius: 99,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    modePillActive: {
      backgroundColor: isDark ? COLORS.coral : COLORS.ink,
      borderColor: isDark ? COLORS.coral : COLORS.ink,
    },
    modeDot: {
      width: 7,
      height: 7,
      borderRadius: 4,
    },
    modePillText: {
      fontSize: 11.5,
      fontWeight: '800',
      color: COLORS.inkMuted,
      includeFontPadding: false,
    },
    modePillTextActive: {
      color: '#FFFFFF',
    },
    yearRow: { gap: 6, paddingVertical: 2, paddingRight: 20 },
    yearPill: {
      backgroundColor: COLORS.card,
      paddingHorizontal: 12,
      paddingVertical: 5,
      borderRadius: 99,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    yearPillActive: {
      backgroundColor: isDark ? COLORS.coral : COLORS.ink,
      borderColor: isDark ? COLORS.coral : COLORS.ink,
    },
    yearText: {
      fontSize: 11.5,
      fontWeight: '700',
      color: COLORS.inkMuted,
      includeFontPadding: false,
    },
    yearTextActive: { color: '#FFFFFF' },
    chipsRow: { gap: 8, paddingVertical: 2, paddingRight: 20 },
    chip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: COLORS.card,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 99,
      borderWidth: 1,
      borderColor: COLORS.border,
      maxWidth: '100%',
    },
    chipActive: {
      backgroundColor: COLORS.coral,
      borderColor: COLORS.coral,
    },
    chipFlag: {
      fontSize: 13,
      includeFontPadding: false,
    },
    chipPlusBadge: {
      backgroundColor: COLORS.coralSoft,
      paddingHorizontal: 5,
      paddingVertical: 1,
      borderRadius: 99,
    },
    chipPlusBadgeActive: {
      backgroundColor: 'rgba(255,255,255,0.24)',
    },
    chipPlusText: {
      fontSize: 10,
      fontWeight: '700',
      color: COLORS.coralDark,
      includeFontPadding: false,
    },
    chipPlusTextActive: {
      color: '#FFFFFF',
    },
    chipText: {
      fontSize: 12,
      fontWeight: '700',
      color: COLORS.ink,
      flexShrink: 1,
      includeFontPadding: false,
    },
    chipTextActive: { color: '#FFFFFF' },
    postcard: {
      backgroundColor: COLORS.card,
      borderRadius: 22,
      borderWidth: 1.5,
      borderColor: COLORS.coralBorder,
      padding: 16,
      gap: 11,
      ...SHADOWS.card,
    },
    postcardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    postcardLeft: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
    postcardActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    flagWrap: {
      alignItems: 'center',
      justifyContent: 'center',
      minWidth: 38,
      gap: 2,
    },
    flag: { fontSize: 28, includeFontPadding: false },
    flagPlusPill: {
      backgroundColor: COLORS.coralSoft,
      paddingHorizontal: 6,
      paddingVertical: 1,
      borderRadius: 99,
    },
    flagPlusText: {
      fontSize: 10,
      fontWeight: '700',
      color: COLORS.coralDark,
      includeFontPadding: false,
    },
    cityTitle: { fontSize: 15, fontWeight: '900', color: COLORS.ink },
    dateSub: { fontSize: 11, color: COLORS.coralDark, fontWeight: '700', marginTop: 2 },
    focusChipBtn: {
      backgroundColor: COLORS.surfaceMuted,
      paddingHorizontal: 9,
      paddingVertical: 7,
      borderRadius: 99,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    focusChipText: { fontSize: 11.5, fontWeight: '800', color: COLORS.ink },
    openBtn: {
      backgroundColor: COLORS.coralSoft,
      paddingHorizontal: 11,
      paddingVertical: 7,
      borderRadius: 99,
    },
    openBtnText: { fontSize: 11.5, fontWeight: '800', color: COLORS.coralDark },
    routeLegsRow: { gap: 6, paddingVertical: 1, paddingRight: 20 },
    routeLegChip: {
      backgroundColor: COLORS.surfaceMuted,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 99,
      borderWidth: 1,
    },
    routeLegText: {
      fontSize: 11,
      fontWeight: '800',
      color: COLORS.ink,
    },
    quoteBox: {
      backgroundColor: COLORS.canvas,
      borderRadius: 12,
      padding: 10,
      borderWidth: 1,
      borderColor: COLORS.borderSoft,
    },
    quoteText: { fontSize: 12, color: COLORS.inkMuted, fontStyle: 'italic', lineHeight: 18 },
    postcardFooter: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: 10,
      paddingTop: 4,
    },
    footerStat: { fontSize: 12, color: COLORS.inkMuted, fontWeight: '600', flex: 1 },
    footerSpend: { fontSize: 13, fontWeight: '900', color: COLORS.ink },
    statsRow: { flexDirection: 'row', gap: 10 },
    statCard: {
      flex: 1,
      backgroundColor: COLORS.card,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: COLORS.border,
      paddingVertical: 14,
      paddingHorizontal: 8,
      alignItems: 'center',
    },
    statNum: { fontSize: 18, fontWeight: '900' },
    statLabel: { fontSize: 11, color: COLORS.inkMuted, fontWeight: '700', marginTop: 3 },
    emptyCtaRow: {
      flexDirection: 'row',
      gap: 8,
      marginTop: 6,
    },
    emptyPrimaryBtn: {
      flex: 1,
      backgroundColor: COLORS.coral,
      borderRadius: 12,
      paddingVertical: 11,
      alignItems: 'center',
      justifyContent: 'center',
    },
    emptyPrimaryText: {
      color: '#FFFFFF',
      fontSize: 13,
      fontWeight: '800',
    },
    emptySecondaryBtn: {
      flex: 1,
      backgroundColor: COLORS.coralSoft,
      borderWidth: 1,
      borderColor: COLORS.coralBorder,
      borderRadius: 12,
      paddingVertical: 11,
      alignItems: 'center',
      justifyContent: 'center',
    },
    emptySecondaryText: {
      color: COLORS.coralDark,
      fontSize: 13,
      fontWeight: '800',
    },
    emptyDemoBtn: {
      marginTop: 2,
      backgroundColor: COLORS.surfaceMuted,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 12,
      paddingVertical: 10,
      alignItems: 'center',
      justifyContent: 'center',
    },
    emptyDemoText: {
      color: COLORS.inkMuted,
      fontSize: 12.5,
      fontWeight: '800',
    },
  });
