import React, { useMemo, useRef, useState } from 'react';
import {
  LayoutChangeEvent,
  PanResponder,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Svg, {
  Circle,
  Defs,
  G,
  Line,
  LinearGradient,
  Path,
  Rect,
  Stop,
  Text as SvgText,
} from 'react-native-svg';
import { useTheme } from '../../context/ThemeContext';
import { lookupAirport } from '../../db/airportsData';
import { WORLD_COUNTRIES_SVG } from '../../db/worldCountriesSvg';
import {
  applyZoomAtAnchor,
  FULL_WORLD_VIEWPORT,
  MAP_H,
  MAP_W,
  MapViewport,
  MAX_MAP_ZOOM,
  MIN_MAP_ZOOM,
  panViewport,
  projectLatLng,
} from '../../services/mapViewport';
import { filterCollidingMapLabels } from '../../services/flightTimingUtils';
import { GroundMapRoute } from '../../services/multimodalService';
import { GeoPlace, TransitHubSummary } from '../../services/travelGeography';
import { Flight, Trip } from '../../types/models';

export interface MapVisitedPin extends GeoPlace {
  tripId: string;
}

interface Props {
  trips: Trip[];
  flights: Flight[];
  groundRoutes?: GroundMapRoute[];
  visitedPins?: MapVisitedPin[];
  visitedCountryCodes?: string[];
  transitHubs?: TransitHubSummary[];
  selectedTripId: string | null;
  onSelectTrip: (tripId: string) => void;
  viewport: MapViewport;
  onViewportChange: (next: MapViewport) => void;
  onFocusSelectedTrip?: () => void;
  canFocusSelectedTrip?: boolean;
  onGestureActiveChange?: (active: boolean) => void;
}

const PIN_COLORS = ['#F97316', '#0EA5E9', '#8B5CF6', '#10B981', '#EC4899'];

function touchDistance(
  t1: { pageX: number; pageY: number },
  t2: { pageX: number; pageY: number }
): number {
  return Math.hypot(t2.pageX - t1.pageX, t2.pageY - t1.pageY);
}

export const WorldMapSvg: React.FC<Props> = ({
  trips,
  flights,
  groundRoutes = [],
  visitedPins,
  visitedCountryCodes = [],
  transitHubs = [],
  selectedTripId,
  onSelectTrip,
  viewport,
  onViewportChange,
  onFocusSelectedTrip,
  canFocusSelectedTrip = false,
  onGestureActiveChange,
}) => {
  const { isDark } = useTheme();
  const [boxSize, setBoxSize] = useState({ width: MAP_W, height: 220 });

  // Refs so PanResponder always reads latest viewport & dimensions without re-creating
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;
  const boxSizeRef = useRef(boxSize);
  boxSizeRef.current = boxSize;
  const onViewportChangeRef = useRef(onViewportChange);
  onViewportChangeRef.current = onViewportChange;
  const onGestureActiveRef = useRef(onGestureActiveChange);
  onGestureActiveRef.current = onGestureActiveChange;

  const gestureStateRef = useRef<{
    mode: 'none' | 'pan' | 'pinch';
    startViewport: MapViewport;
    startPinchDist: number;
    startAnchorX: number;
    startAnchorY: number;
    lastDx: number;
    lastDy: number;
  }>({
    mode: 'none',
    startViewport: FULL_WORLD_VIEWPORT,
    startPinchDist: 0,
    startAnchorX: 0.5,
    startAnchorY: 0.5,
    lastDx: 0,
    lastDy: 0,
  });

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: (evt) => evt.nativeEvent.touches.length >= 2,
        onMoveShouldSetPanResponder: (evt, gs) => {
          if (evt.nativeEvent.touches.length >= 2) return true;
          // Only hijack single-finger pan when already zoomed in, so vertical page scroll works cleanly at 1x
          if (viewportRef.current.zoom > 1.05 && (Math.abs(gs.dx) > 5 || Math.abs(gs.dy) > 5)) {
            return true;
          }
          return false;
        },
        onPanResponderGrant: (evt) => {
          const touches = evt.nativeEvent.touches;
          const vp = viewportRef.current;
          onGestureActiveRef.current?.(true);
          if (touches.length >= 2) {
            const dist = Math.max(12, touchDistance(touches[0], touches[1]));
            const { width, height } = boxSizeRef.current;
            const midX = (touches[0].locationX + touches[1].locationX) / 2;
            const midY = (touches[0].locationY + touches[1].locationY) / 2;
            gestureStateRef.current = {
              mode: 'pinch',
              startViewport: vp,
              startPinchDist: dist,
              startAnchorX: Math.max(0.05, Math.min(0.95, midX / Math.max(1, width))),
              startAnchorY: Math.max(0.05, Math.min(0.95, midY / Math.max(1, height))),
              lastDx: 0,
              lastDy: 0,
            };
          } else {
            gestureStateRef.current = {
              mode: 'pan',
              startViewport: vp,
              startPinchDist: 0,
              startAnchorX: 0.5,
              startAnchorY: 0.5,
              lastDx: 0,
              lastDy: 0,
            };
          }
        },
        onPanResponderMove: (evt, gs) => {
          const touches = evt.nativeEvent.touches;
          const st = gestureStateRef.current;
          const { width, height } = boxSizeRef.current;

          if (touches.length >= 2) {
            const dist = Math.max(12, touchDistance(touches[0], touches[1]));
            if (st.mode !== 'pinch' || st.startPinchDist <= 0) {
              const midX = (touches[0].locationX + touches[1].locationX) / 2;
              const midY = (touches[0].locationY + touches[1].locationY) / 2;
              gestureStateRef.current = {
                mode: 'pinch',
                startViewport: viewportRef.current,
                startPinchDist: dist,
                startAnchorX: Math.max(0.05, Math.min(0.95, midX / Math.max(1, width))),
                startAnchorY: Math.max(0.05, Math.min(0.95, midY / Math.max(1, height))),
                lastDx: 0,
                lastDy: 0,
              };
              return;
            }
            const ratio = dist / st.startPinchDist;
            const next = applyZoomAtAnchor(
              st.startViewport,
              ratio,
              st.startAnchorX,
              st.startAnchorY
            );
            onViewportChangeRef.current(next);
            return;
          }

          if (st.mode === 'pan' && viewportRef.current.zoom > 1.02) {
            const stepDx = gs.dx - st.lastDx;
            const stepDy = gs.dy - st.lastDy;
            st.lastDx = gs.dx;
            st.lastDy = gs.dy;
            const vp = viewportRef.current;
            const svgDx = (-stepDx / Math.max(1, width)) * vp.w;
            const svgDy = (-stepDy / Math.max(1, height)) * vp.h;
            onViewportChangeRef.current(panViewport(vp, svgDx, svgDy));
          }
        },
        onPanResponderRelease: () => {
          gestureStateRef.current.mode = 'none';
          onGestureActiveRef.current?.(false);
        },
        onPanResponderTerminate: () => {
          gestureStateRef.current.mode = 'none';
          onGestureActiveRef.current?.(false);
        },
      }),
    []
  );

  const handleLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width > 0 && height > 0) {
      setBoxSize({ width, height });
    }
  };

  const visitedSet = useMemo(() => {
    const set = new Set<string>();
    for (const c of visitedCountryCodes) {
      if (c) set.add(c.trim().toUpperCase());
    }
    return set;
  }, [visitedCountryCodes]);

  const tripColorById = useMemo(() => {
    const map = new Map<string, string>();
    trips.forEach((t, idx) => {
      map.set(t.id, PIN_COLORS[idx % PIN_COLORS.length]);
    });
    return map;
  }, [trips]);

  const effectivePins: MapVisitedPin[] = useMemo(
    () =>
      visitedPins !== undefined
        ? visitedPins
        : trips.map((t) => ({
            tripId: t.id,
            city: t.destinationCity,
            country: t.destinationCountry,
            countryCode: t.countryCode,
            flag: t.flagEmoji,
            lat: t.lat,
            lng: t.lng,
          })),
    [visitedPins, trips]
  );

  const hasMultipleTrips = trips.length > 1;
  // Inverse scale keeps lines, pins, and labels crisp from 1x up to 14x zoom
  const inv = 1 / Math.pow(Math.max(1, viewport.zoom), 0.78);
  const strokeInv = 1 / Math.pow(Math.max(1, viewport.zoom), 0.84);
  const isZoomed = viewport.zoom > 1.08;

  const arcs = useMemo(
    () =>
      flights
        .map((f, idx) => {
          const o = lookupAirport(f.originIata);
          const d = lookupAirport(f.destIata);
          if (!o || !d) return null;
          const p1 = projectLatLng(o.lat, o.lng);
          const p2 = projectLatLng(d.lat, d.lng);
          const midX = (p1.x + p2.x) / 2;
          const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
          const midY = Math.max(4, Math.min(p1.y, p2.y) - Math.min(44, dist * 0.25));
          return {
            id: f.id,
            tripId: f.tripId,
            path: `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} Q ${midX.toFixed(2)} ${midY.toFixed(2)} ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`,
            color: tripColorById.get(f.tripId) ?? PIN_COLORS[idx % PIN_COLORS.length],
            originPt: p1,
            destPt: p2,
          };
        })
        .filter(Boolean) as Array<{
        id: string;
        tripId: string;
        path: string;
        color: string;
        originPt: { x: number; y: number };
        destPt: { x: number; y: number };
      }>,
    [flights, tripColorById]
  );

  const groundPaths = useMemo(
    () =>
      groundRoutes.map((route) => {
        const p1 = projectLatLng(route.origin.lat, route.origin.lng);
        const p2 = projectLatLng(route.destination.lat, route.destination.lng);
        const midX = (p1.x + p2.x) / 2;
        const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        const curveLift = Math.min(14, Math.max(1.2, dist * 0.2));
        const midY = Math.max(4, Math.min(p1.y, p2.y) - curveLift);
        const color =
          route.routeGroup === 'road'
            ? '#D97706'
            : route.routeGroup === 'ferry'
              ? '#0284C7'
              : '#0D9488';
        return {
          id: route.id,
          tripId: route.tripId,
          routeGroup: route.routeGroup,
          originCity: route.origin.city,
          destCity: route.destination.city,
          path: `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} Q ${midX.toFixed(2)} ${midY.toFixed(2)} ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`,
          color,
          originPt: p1,
          destPt: p2,
        };
      }),
    [groundRoutes]
  );

  // Palette for Warm Postcard Scratch-Map (Light & Dark)
  const palette = isDark
    ? {
        oceanTop: '#0F172A',
        oceanBottom: '#162447',
        graticule: 'rgba(56,189,248,0.10)',
        landUnvisited: '#23304A',
        landUnvisitedStroke: '#384A6E',
        landVisited: '#D97706',
        landVisitedOpacity: 0.78,
        landVisitedStroke: '#FDBA74',
        labelFill: '#F8FAFC',
        labelHalo: '#0F172A',
        wrapBorder: '#2C3E60',
        wrapBg: '#0F172A',
      }
    : {
        oceanTop: '#C7EAFF',
        oceanBottom: '#E6F5FF',
        graticule: 'rgba(255,255,255,0.42)',
        landUnvisited: '#F6ECDC',
        landUnvisitedStroke: '#DFC9A8',
        landVisited: '#FDBA74',
        landVisitedOpacity: 0.92,
        landVisitedStroke: '#EA580C',
        labelFill: '#1E293B',
        labelHalo: '#FFFFFF',
        wrapBorder: '#BAE6FD',
        wrapBg: '#D8F1FF',
      };

  const handleZoomIn = () => {
    onViewportChange(applyZoomAtAnchor(viewport, 1.7, 0.5, 0.5));
  };

  const handleZoomOut = () => {
    onViewportChange(applyZoomAtAnchor(viewport, 1 / 1.7, 0.5, 0.5));
  };

  const handleReset = () => {
    onViewportChange(FULL_WORLD_VIEWPORT);
  };

  return (
    <View
      style={[
        styles.wrap,
        { borderColor: palette.wrapBorder, backgroundColor: palette.wrapBg },
      ]}
      onLayout={handleLayout}
      {...panResponder.panHandlers}
    >
      <Svg
        viewBox={`${viewport.x.toFixed(2)} ${viewport.y.toFixed(2)} ${viewport.w.toFixed(2)} ${viewport.h.toFixed(2)}`}
        width="100%"
        height={232}
      >
        <Defs>
          <LinearGradient id="worldOceanGrad" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor={palette.oceanTop} />
            <Stop offset="100%" stopColor={palette.oceanBottom} />
          </LinearGradient>
        </Defs>

        {/* Ocean Background */}
        <Rect x={0} y={0} width={MAP_W} height={MAP_H} fill="url(#worldOceanGrad)" />

        {/* Subtle Latitude / Longitude Graticule */}
        {[35, 70, 105, 140, 175].map((gy) => (
          <Line
            key={`lat_${gy}`}
            x1={0}
            y1={gy}
            x2={MAP_W}
            y2={gy}
            stroke={palette.graticule}
            strokeWidth={0.5 * strokeInv}
          />
        ))}
        {[60, 120, 180, 240, 300].map((gx) => (
          <Line
            key={`lng_${gx}`}
            x1={gx}
            y1={0}
            x2={gx}
            y2={MAP_H}
            stroke={palette.graticule}
            strokeWidth={0.5 * strokeInv}
          />
        ))}

        {/* Offline Natural Earth 110m Country Polygons (Scratch-Map Highlighting) */}
        <G>
          {WORLD_COUNTRIES_SVG.map((country) => {
            const visited = visitedSet.has(country.code);
            return (
              <Path
                key={country.code}
                d={country.d}
                fill={visited ? palette.landVisited : palette.landUnvisited}
                fillOpacity={visited ? palette.landVisitedOpacity : 1}
                stroke={visited ? palette.landVisitedStroke : palette.landUnvisitedStroke}
                strokeWidth={(visited ? 0.65 : 0.4) * strokeInv}
                strokeLinejoin="round"
              />
            );
          })}
        </G>

        {/* Flight Geodesic Arcs */}
        {arcs.map((a) => {
          const isSelected = !selectedTripId || !hasMultipleTrips || a.tripId === selectedTripId;
          const opacity = isSelected ? 0.92 : 0.22;
          return (
            <G key={a.id} opacity={opacity}>
              {isSelected && hasMultipleTrips && (
                <Path
                  d={a.path}
                  fill="none"
                  stroke={a.color}
                  strokeWidth={4.2 * strokeInv}
                  opacity={0.2}
                />
              )}
              <Path
                d={a.path}
                fill="none"
                stroke={a.color}
                strokeWidth={(isSelected ? 2.0 : 1.35) * strokeInv}
                strokeDasharray={`${(4.5 * strokeInv).toFixed(2)},${(3.2 * strokeInv).toFixed(2)}`}
              />
              <Circle
                cx={a.originPt.x}
                cy={a.originPt.y}
                r={2.2 * inv}
                fill="#FFFFFF"
                stroke={a.color}
                strokeWidth={1.1 * strokeInv}
              />
            </G>
          );
        })}

        {/* Ground & Sea Multimodal Routes (Rail/Bus = Teal, Road Trips = Amber, Ferry = Sky) */}
        {groundPaths.map((g) => {
          const isSelected = !selectedTripId || !hasMultipleTrips || g.tripId === selectedTripId;
          const opacity = isSelected ? 1 : 0.25;
          const dashStr =
            g.routeGroup === 'road'
              ? undefined // Solid bold amber line makes domestic road trips super clear!
              : g.routeGroup === 'ferry'
                ? `${(2 * strokeInv).toFixed(2)},${(2.2 * strokeInv).toFixed(2)}`
                : `${(3.6 * strokeInv).toFixed(2)},${(2.2 * strokeInv).toFixed(2)}`;
          const showEndpoints = isZoomed || isSelected;
          return (
            <G
              key={`ground_${g.id}`}
              opacity={opacity}
              onPress={() => onSelectTrip(g.tripId)}
            >
              {/* Crisp Halo so ground legs stand out cleanly over sunlit land */}
              <Path
                d={g.path}
                fill="none"
                stroke={palette.labelHalo}
                strokeWidth={(isSelected ? 4.4 : 3.0) * strokeInv}
                strokeLinecap="round"
                opacity={0.72}
              />
              <Path
                d={g.path}
                fill="none"
                stroke={g.color}
                strokeWidth={(isSelected ? 2.5 : 1.7) * strokeInv}
                strokeDasharray={dashStr}
                strokeLinecap="round"
              />
              {showEndpoints && (
                <>
                  <Circle
                    cx={g.originPt.x}
                    cy={g.originPt.y}
                    r={2.6 * inv}
                    fill="#FFFFFF"
                    stroke={g.color}
                    strokeWidth={1.3 * strokeInv}
                  />
                  <Circle
                    cx={g.destPt.x}
                    cy={g.destPt.y}
                    r={2.6 * inv}
                    fill={g.color}
                    stroke="#FFFFFF"
                    strokeWidth={1.1 * strokeInv}
                  />
                </>
              )}
              {viewport.zoom >= 2.2 && isSelected && (
                <>
                  <SvgText
                    x={g.originPt.x}
                    y={g.originPt.y + 8.5 * inv}
                    fontSize={7.2 * inv}
                    fontWeight="bold"
                    fill="none"
                    stroke={palette.labelHalo}
                    strokeWidth={2.0 * strokeInv}
                    textAnchor="middle"
                  >
                    {g.originCity}
                  </SvgText>
                  <SvgText
                    x={g.originPt.x}
                    y={g.originPt.y + 8.5 * inv}
                    fontSize={7.2 * inv}
                    fontWeight="bold"
                    fill={palette.labelFill}
                    textAnchor="middle"
                  >
                    {g.originCity}
                  </SvgText>
                  <SvgText
                    x={g.destPt.x}
                    y={g.destPt.y - 6.5 * inv}
                    fontSize={7.2 * inv}
                    fontWeight="bold"
                    fill="none"
                    stroke={palette.labelHalo}
                    strokeWidth={2.0 * strokeInv}
                    textAnchor="middle"
                  >
                    {g.destCity}
                  </SvgText>
                  <SvgText
                    x={g.destPt.x}
                    y={g.destPt.y - 6.5 * inv}
                    fontSize={7.2 * inv}
                    fontWeight="bold"
                    fill={palette.labelFill}
                    textAnchor="middle"
                  >
                    {g.destCity}
                  </SvgText>
                </>
              )}
            </G>
          );
        })}

        {/* Airside Transit Hubs (<24h layovers): subtle hollow rings */}
        {transitHubs.map((hub) => {
          const pt = projectLatLng(hub.lat, hub.lng);
          return (
            <G key={`transit_${hub.iata}`} opacity={0.85}>
              <Circle
                cx={pt.x}
                cy={pt.y}
                r={3.2 * inv}
                fill="#FFFFFF"
                stroke="#64748B"
                strokeWidth={1.3 * strokeInv}
                strokeDasharray={`${(1.8 * strokeInv).toFixed(2)},${(1.4 * strokeInv).toFixed(2)}`}
              />
              <SvgText
                x={pt.x}
                y={pt.y + 9.5 * inv}
                fontSize={6.8 * inv}
                fontWeight="bold"
                fill={isDark ? '#CBD5E1' : '#475569'}
                textAnchor="middle"
              >
                {hub.iata}
              </SvgText>
            </G>
          );
        })}

        {/* Tappable Visited Destination Pins (with 2D label collision avoidance) */}
        {(() => {
          const pinItems = effectivePins.map((pin, idx) => ({
            pin,
            idx,
            key: `${pin.tripId}_${pin.countryCode}_${pin.city}_${idx}`,
            pt: projectLatLng(pin.lat, pin.lng),
            isSelected: pin.tripId === selectedTripId,
          }));
          const labelCandidates = pinItems
            .filter((item) => item.isSelected || viewport.zoom >= 3.2)
            .map((item) => ({
              id: item.key,
              x: item.pt.x,
              y: item.pt.y - 8.2 * inv,
              text: item.pin.city,
              priority: item.isSelected ? 100 - item.idx : 10 - item.idx,
            }));
          const visibleLabelIds = new Set(
            filterCollidingMapLabels(labelCandidates, inv, 8.2).map((c) => c.id)
          );
          return pinItems.map(({ pin, idx, key, pt, isSelected }) => {
            const color = tripColorById.get(pin.tripId) ?? PIN_COLORS[idx % PIN_COLORS.length];
            const pinOpacity = !selectedTripId || !hasMultipleTrips || isSelected ? 1 : 0.45;
            const showLabel = visibleLabelIds.has(key);
            return (
              <G
                key={key}
                opacity={pinOpacity}
                onPress={() => onSelectTrip(pin.tripId)}
              >
                {isSelected && (
                  <Circle
                    cx={pt.x}
                    cy={pt.y}
                    r={10.5 * inv}
                    fill={color}
                    opacity={0.24}
                  />
                )}
                <Circle
                  cx={pt.x}
                  cy={pt.y}
                  r={(isSelected ? 5.2 : 3.8) * inv}
                  fill={color}
                  stroke="#FFFFFF"
                  strokeWidth={1.4 * strokeInv}
                />
                {showLabel && (
                  <>
                    <SvgText
                      x={pt.x}
                      y={pt.y - 8.2 * inv}
                      fontSize={(isSelected ? 8.2 : 7) * inv}
                      fontWeight="bold"
                      fill="none"
                      stroke={palette.labelHalo}
                      strokeWidth={2.2 * strokeInv}
                      textAnchor="middle"
                    >
                      {pin.city}
                    </SvgText>
                    <SvgText
                      x={pt.x}
                      y={pt.y - 8.2 * inv}
                      fontSize={(isSelected ? 8.2 : 7) * inv}
                      fontWeight="bold"
                      fill={palette.labelFill}
                      textAnchor="middle"
                    >
                      {pin.city}
                    </SvgText>
                  </>
                )}
              </G>
            );
          });
        })()}
      </Svg>

      {/* Top-Left Zoom Indicator Pill (when zoomed in) */}
      {isZoomed && (
        <View style={[styles.zoomBadge, isDark && styles.zoomBadgeDark]}>
          <Text style={[styles.zoomBadgeText, isDark && styles.zoomBadgeTextDark]}>
            {viewport.zoom.toFixed(1)}× · drag to pan
          </Text>
        </View>
      )}

      {/* Floating Bottom-Right Map Controls */}
      <View style={styles.controlsCol}>
        {isZoomed && (
          <TouchableOpacity
            style={[styles.ctrlPill, isDark && styles.ctrlPillDark]}
            onPress={handleReset}
            activeOpacity={0.82}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Ionicons name="globe-outline" size={13} color={isDark ? '#E2E8F0' : '#334155'} />
              <Text style={[styles.ctrlPillText, isDark && styles.ctrlPillTextDark]}>Fit All</Text>
            </View>
          </TouchableOpacity>
        )}
        {canFocusSelectedTrip && onFocusSelectedTrip && (
          <TouchableOpacity
            style={[styles.ctrlPill, styles.ctrlFocusPill]}
            onPress={onFocusSelectedTrip}
            activeOpacity={0.82}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Ionicons name="scan-outline" size={13} color="#FFFFFF" />
              <Text style={styles.ctrlFocusText}>Fit Trip</Text>
            </View>
          </TouchableOpacity>
        )}
        <View style={styles.zoomBtnPair}>
          <TouchableOpacity
            style={[
              styles.zoomBtn,
              isDark && styles.ctrlPillDark,
              viewport.zoom <= MIN_MAP_ZOOM + 0.01 && styles.zoomBtnDisabled,
            ]}
            onPress={handleZoomOut}
            disabled={viewport.zoom <= MIN_MAP_ZOOM + 0.01}
            activeOpacity={0.8}
          >
            <Text style={[styles.zoomBtnText, isDark && styles.ctrlPillTextDark]}>−</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              styles.zoomBtn,
              isDark && styles.ctrlPillDark,
              viewport.zoom >= MAX_MAP_ZOOM - 0.05 && styles.zoomBtnDisabled,
            ]}
            onPress={handleZoomIn}
            disabled={viewport.zoom >= MAX_MAP_ZOOM - 0.05}
            activeOpacity={0.8}
          >
            <Text style={[styles.zoomBtnText, isDark && styles.ctrlPillTextDark]}>+</Text>
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    borderRadius: 20,
    overflow: 'hidden',
    borderWidth: 1.5,
    position: 'relative',
  },
  zoomBadge: {
    position: 'absolute',
    top: 10,
    left: 10,
    backgroundColor: 'rgba(255,255,255,0.88)',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: 'rgba(148,163,184,0.35)',
  },
  zoomBadgeDark: {
    backgroundColor: 'rgba(15,23,42,0.86)',
    borderColor: 'rgba(148,163,184,0.3)',
  },
  zoomBadgeText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#334155',
  },
  zoomBadgeTextDark: {
    color: '#E2E8F0',
  },
  controlsCol: {
    position: 'absolute',
    right: 10,
    bottom: 10,
    alignItems: 'flex-end',
    gap: 6,
  },
  ctrlPill: {
    backgroundColor: 'rgba(255,255,255,0.92)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: 'rgba(148,163,184,0.38)',
  },
  ctrlPillDark: {
    backgroundColor: 'rgba(23,28,44,0.92)',
    borderColor: 'rgba(148,163,184,0.32)',
  },
  ctrlPillText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#1E293B',
  },
  ctrlPillTextDark: {
    color: '#F1F5F9',
  },
  ctrlFocusPill: {
    backgroundColor: '#F97316',
    borderColor: '#EA580C',
  },
  ctrlFocusText: {
    fontSize: 11,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  zoomBtnPair: {
    flexDirection: 'row',
    gap: 6,
  },
  zoomBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(255,255,255,0.92)',
    borderWidth: 1,
    borderColor: 'rgba(148,163,184,0.38)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoomBtnDisabled: {
    opacity: 0.42,
  },
  zoomBtnText: {
    fontSize: 16,
    fontWeight: '900',
    color: '#1E293B',
    lineHeight: 19,
  },
});
