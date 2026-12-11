import React, {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
} from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Circle, Path } from 'react-native-svg';
import { formatDistance } from '../../services/distanceUtils';
import {
  TravelWrappedStats,
  WrappedHighlightPhoto,
} from '../../services/wrappedService';
import { MemoryIllustration } from '../cards/MemoryIllustration';

export type WrappedSlideIndex = 0 | 1 | 2 | 3;

export const WRAPPED_SLIDE_META: ReadonlyArray<{
  index: WrappedSlideIndex;
  shortLabel: string;
  emoji: string;
}> = [
  { index: 0, shortLabel: 'Headline', emoji: '✨' },
  { index: 1, shortLabel: 'Transit', emoji: '🚆' },
  { index: 2, shortLabel: 'Stamps', emoji: '🛂' },
  { index: 3, shortLabel: 'Memories', emoji: '📸' },
];

interface WrappedImageRegistry {
  register: (id: string) => void;
  markDone: (id: string) => void;
  unregister: (id: string) => void;
}

const WrappedImageLoadContext = createContext<WrappedImageRegistry | null>(null);

/**
 * Waits until every `<WrappedTrackedImage>` mounted inside an offscreen export canvas
 * finishes decoding & painting before `ViewShot.capture()` fires.
 */
export const WrappedImageLoadScope: React.FC<{
  jobKey: string;
  onAllLoaded: () => void;
  children: React.ReactNode;
}> = ({ jobKey, onAllLoaded, children }) => {
  const registeredRef = useRef<Set<string>>(new Set());
  const doneRef = useRef<Set<string>>(new Set());
  const firedRef = useRef(false);
  const onAllLoadedRef = useRef(onAllLoaded);
  onAllLoadedRef.current = onAllLoaded;

  const checkReady = () => {
    if (firedRef.current) return;
    if (doneRef.current.size >= registeredRef.current.size) {
      firedRef.current = true;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          onAllLoadedRef.current();
        });
      });
    }
  };

  useEffect(() => {
    const zeroTimer = setTimeout(() => {
      if (registeredRef.current.size === 0) {
        checkReady();
      }
    }, 70);

    const safetyTimer = setTimeout(() => {
      if (!firedRef.current) {
        firedRef.current = true;
        onAllLoadedRef.current();
      }
    }, 2600);

    return () => {
      clearTimeout(zeroTimer);
      clearTimeout(safetyTimer);
    };
  }, [jobKey]);

  const registry = useRef<WrappedImageRegistry>({
    register: (id: string) => {
      registeredRef.current.add(id);
    },
    markDone: (id: string) => {
      doneRef.current.add(id);
      checkReady();
    },
    unregister: (id: string) => {
      registeredRef.current.delete(id);
      doneRef.current.delete(id);
    },
  }).current;

  return (
    <WrappedImageLoadContext.Provider value={registry}>
      {children}
    </WrappedImageLoadContext.Provider>
  );
};

const WrappedTrackedImage: React.FC<{
  uri: string;
  style: object;
}> = ({ uri, style }) => {
  const tracker = useContext(WrappedImageLoadContext);
  const instanceId = useId();

  useLayoutEffect(() => {
    if (!tracker) return;
    tracker.register(instanceId);
    return () => tracker.unregister(instanceId);
  }, [tracker, instanceId]);

  return (
    <Image
      source={{ uri }}
      style={style}
      resizeMode="cover"
      fadeDuration={0}
      onLoadEnd={() => tracker?.markDone(instanceId)}
      onError={() => tracker?.markDone(instanceId)}
    />
  );
};

interface WrappedSlideCanvasProps {
  stats: TravelWrappedStats;
  slideIndex: WrappedSlideIndex;
  canvasWidth: number;
  travelerName?: string;
}

const MODE_BAR_COLORS: Record<string, string> = {
  flights: '#F97316',
  trains: '#0EA5E9',
  buses: '#10B981',
  roadTrips: '#F59E0B',
  ferries: '#6366F1',
};

export const WrappedSlideCanvas: React.FC<WrappedSlideCanvasProps> = ({
  stats,
  slideIndex,
  canvasWidth,
  travelerName,
}) => {
  const s = canvasWidth / 360;
  const canvasHeight = Math.round(canvasWidth * (16 / 9));

  if (slideIndex === 0) {
    return (
      <SlideOneHeadline
        stats={stats}
        s={s}
        width={canvasWidth}
        height={canvasHeight}
        travelerName={travelerName}
      />
    );
  }
  if (slideIndex === 1) {
    return (
      <SlideTwoMobility
        stats={stats}
        s={s}
        width={canvasWidth}
        height={canvasHeight}
      />
    );
  }
  if (slideIndex === 2) {
    return (
      <SlideThreeFootprint
        stats={stats}
        s={s}
        width={canvasWidth}
        height={canvasHeight}
      />
    );
  }
  return (
    <SlideFourMemories
      stats={stats}
      s={s}
      width={canvasWidth}
      height={canvasHeight}
    />
  );
};

interface SlideProps {
  stats: TravelWrappedStats;
  s: number;
  width: number;
  height: number;
  travelerName?: string;
}

/**
 * SLIDE 1 — THE HEADLINE
 * Year/All-Time badge, Traveler Persona pill, huge Total Distance + Earth Laps,
 * Trips / Countries / Cities counters, flag ribbon, subtle Wanderer's Ledger footer.
 */
const SlideOneHeadline: React.FC<SlideProps> = ({
  stats,
  s,
  width,
  height,
  travelerName,
}) => {
  const earthLapsText =
    stats.earthLaps >= 0.01
      ? `${stats.earthLaps.toFixed(stats.earthLaps >= 1 ? 2 : 2)}× around the Earth`
      : stats.tripsCount > 0
        ? 'New journeys logged & ready'
        : 'Your passport awaits its first stamp';

  return (
    <LinearGradient
      colors={['#1E1B4B', '#312E81', '#7C2D12']}
      start={{ x: 0.1, y: 0 }}
      end={{ x: 0.9, y: 1 }}
      style={[styles.canvas, { width, height, padding: 24 * s }]}
    >
      {/* Decorative subtle flight-arc SVG */}
      <Svg
        width={width}
        height={height}
        viewBox="0 0 360 640"
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      >
        <Circle cx="305" cy="86" r="118" fill="rgba(251, 191, 36, 0.10)" />
        <Circle cx="48" cy="520" r="136" fill="rgba(249, 115, 22, 0.12)" />
        <Path
          d="M 24 238 Q 180 132 336 192"
          stroke="rgba(255,255,255,0.16)"
          strokeWidth="1.5"
          strokeDasharray="5 6"
          fill="none"
        />
      </Svg>

      {/* Top badge */}
      <View style={styles.topRow}>
        <View
          style={{
            backgroundColor: 'rgba(255,255,255,0.14)',
            borderColor: 'rgba(255,255,255,0.28)',
            borderWidth: 1,
            borderRadius: 99 * s,
            paddingHorizontal: 12 * s,
            paddingVertical: 5 * s,
          }}
        >
          <Text
            style={{
              color: '#FDE68A',
              fontSize: 10.5 * s,
              fontWeight: '900',
              letterSpacing: 1.2 * s,
            }}
          >
            ✨ WANDERER&apos;S WRAPPED · {stats.periodLabel.toUpperCase()}
          </Text>
        </View>
      </View>

      {/* Persona Pill & Greeting */}
      <View style={{ marginTop: 22 * s }}>
        {travelerName ? (
          <Text
            style={{
              color: 'rgba(255,255,255,0.76)',
              fontSize: 13 * s,
              fontWeight: '700',
              marginBottom: 8 * s,
            }}
            numberOfLines={1}
          >
            {travelerName}&apos;s Travel Year
          </Text>
        ) : null}
        <View
          style={{
            alignSelf: 'flex-start',
            backgroundColor: 'rgba(249, 115, 22, 0.24)',
            borderColor: 'rgba(253, 186, 116, 0.65)',
            borderWidth: 1.2,
            borderRadius: 16 * s,
            paddingHorizontal: 13 * s,
            paddingVertical: 8 * s,
          }}
        >
          <Text
            style={{
              color: '#FFF7ED',
              fontSize: 14.5 * s,
              fontWeight: '900',
            }}
            numberOfLines={1}
          >
            {stats.persona.emoji} {stats.persona.title}
          </Text>
        </View>
        <Text
          style={{
            color: 'rgba(255,255,255,0.82)',
            fontSize: 12 * s,
            fontWeight: '600',
            marginTop: 8 * s,
            lineHeight: 17 * s,
          }}
          numberOfLines={2}
        >
          {stats.persona.tagline}
        </Text>
      </View>

      {/* Huge Distance Hero */}
      <View
        style={{
          marginTop: 28 * s,
          backgroundColor: 'rgba(15, 23, 42, 0.36)',
          borderColor: 'rgba(255, 255, 255, 0.18)',
          borderWidth: 1,
          borderRadius: 24 * s,
          paddingHorizontal: 20 * s,
          paddingVertical: 22 * s,
          alignItems: 'center',
        }}
      >
        <Text
          style={{
            color: '#FDBA74',
            fontSize: 10.5 * s,
            fontWeight: '900',
            letterSpacing: 1.5 * s,
          }}
        >
          TOTAL DISTANCE TRAVELED
        </Text>
        <Text
          style={{
            color: '#FFFFFF',
            fontSize: 44 * s,
            fontWeight: '900',
            letterSpacing: -1.2 * s,
            marginTop: 4 * s,
          }}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.65}
        >
          {stats.totalDistanceDisplay.toLocaleString()}{' '}
          <Text style={{ fontSize: 22 * s, color: '#FDE68A' }}>
            {stats.distanceUnitLabel.toUpperCase()}
          </Text>
        </Text>
        <View
          style={{
            marginTop: 8 * s,
            backgroundColor: 'rgba(253, 224, 71, 0.16)',
            borderRadius: 99 * s,
            paddingHorizontal: 12 * s,
            paddingVertical: 4 * s,
          }}
        >
          <Text
            style={{
              color: '#FEF08A',
              fontSize: 11.5 * s,
              fontWeight: '800',
            }}
          >
            🌍 {earthLapsText}
          </Text>
        </View>
      </View>

      {/* 3 Counter Tiles */}
      <View
        style={{
          flexDirection: 'row',
          gap: 10 * s,
          marginTop: 16 * s,
        }}
      >
        {[
          { label: 'TRIPS', value: stats.tripsCount, emoji: '🧳' },
          { label: 'COUNTRIES', value: stats.countriesCount, emoji: '🌍' },
          { label: 'CITIES', value: stats.citiesCount, emoji: '📍' },
        ].map((tile) => (
          <View
            key={tile.label}
            style={{
              flex: 1,
              backgroundColor: 'rgba(255,255,255,0.12)',
              borderColor: 'rgba(255,255,255,0.2)',
              borderWidth: 1,
              borderRadius: 18 * s,
              paddingVertical: 14 * s,
              paddingHorizontal: 8 * s,
              alignItems: 'center',
            }}
          >
            <Text style={{ fontSize: 16 * s }}>{tile.emoji}</Text>
            <Text
              style={{
                color: '#FFFFFF',
                fontSize: 24 * s,
                fontWeight: '900',
                marginTop: 2 * s,
              }}
            >
              {tile.value}
            </Text>
            <Text
              style={{
                color: 'rgba(255,255,255,0.75)',
                fontSize: 9 * s,
                fontWeight: '800',
                letterSpacing: 0.8 * s,
                marginTop: 2 * s,
              }}
            >
              {tile.label}
            </Text>
          </View>
        ))}
      </View>

      {/* Flag Ribbon */}
      {stats.countryFlags.length > 0 ? (
        <View
          style={{
            marginTop: 16 * s,
            backgroundColor: 'rgba(255,255,255,0.10)',
            borderRadius: 16 * s,
            paddingVertical: 10 * s,
            paddingHorizontal: 14 * s,
            alignItems: 'center',
          }}
        >
          <Text
            style={{
              fontSize: 22 * s,
              letterSpacing: 4 * s,
              textAlign: 'center',
            }}
            numberOfLines={1}
          >
            {stats.countryFlags.slice(0, 9).join(' ')}
          </Text>
        </View>
      ) : null}

      {/* Footer */}
      <View style={styles.footerWrap}>
        <Text
          style={{
            color: 'rgba(255,255,255,0.68)',
            fontSize: 10.5 * s,
            fontWeight: '800',
            letterSpacing: 0.6 * s,
          }}
        >
          WANDERER&apos;S LEDGER · SPEND-FREE RECAP
        </Text>
      </View>
    </LinearGradient>
  );
};

/**
 * SLIDE 2 — HOW YOU MOVED
 * Multimodal breakdown bars & pills (Flights, Trains, Buses, Road Trips, Ferries),
 * Top Mode spotlight, Longest Leg callout.
 */
const SlideTwoMobility: React.FC<SlideProps> = ({ stats, s, width, height }) => {
  const orderedModes = [
    stats.modeBreakdown.flights,
    stats.modeBreakdown.trains,
    stats.modeBreakdown.roadTrips,
    stats.modeBreakdown.buses,
    stats.modeBreakdown.ferries,
  ];
  const maxCount = Math.max(1, ...orderedModes.map((m) => m.count));

  return (
    <LinearGradient
      colors={['#FFF9F2', '#FFEDD5', '#FFE4E6']}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[styles.canvas, { width, height, padding: 24 * s }]}
    >
      {/* Top Pill */}
      <View style={styles.topRow}>
        <View
          style={{
            backgroundColor: '#FFF7ED',
            borderColor: '#FED7AA',
            borderWidth: 1.2,
            borderRadius: 99 * s,
            paddingHorizontal: 12 * s,
            paddingVertical: 5 * s,
          }}
        >
          <Text
            style={{
              color: '#EA580C',
              fontSize: 10.5 * s,
              fontWeight: '900',
              letterSpacing: 1.1 * s,
            }}
          >
            🚆 HOW YOU MOVED · {stats.periodLabel.toUpperCase()}
          </Text>
        </View>
      </View>

      {/* Top Mode Spotlight */}
      <View
        style={{
          marginTop: 18 * s,
          backgroundColor: '#1E1B4B',
          borderRadius: 22 * s,
          padding: 18 * s,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 14 * s,
        }}
      >
        <View
          style={{
            width: 56 * s,
            height: 56 * s,
            borderRadius: 18 * s,
            backgroundColor: 'rgba(249,115,22,0.22)',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text style={{ fontSize: 30 * s }}>{stats.topMode.emoji}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text
            style={{
              color: '#FDBA74',
              fontSize: 9.5 * s,
              fontWeight: '900',
              letterSpacing: 1.2 * s,
            }}
          >
            TOP WAY TO TRAVEL
          </Text>
          <Text
            style={{
              color: '#FFFFFF',
              fontSize: 21 * s,
              fontWeight: '900',
              marginTop: 2 * s,
            }}
            numberOfLines={1}
          >
            {stats.topMode.label}
          </Text>
          <Text
            style={{
              color: 'rgba(255,255,255,0.8)',
              fontSize: 11.5 * s,
              fontWeight: '700',
              marginTop: 2 * s,
            }}
            numberOfLines={1}
          >
            {stats.topMode.subtitle}
          </Text>
        </View>
      </View>

      {/* Multimodal Breakdown Bars */}
      <View
        style={{
          marginTop: 16 * s,
          backgroundColor: '#FFFFFF',
          borderRadius: 22 * s,
          borderWidth: 1.5,
          borderColor: '#FED7AA',
          padding: 16 * s,
          gap: 12 * s,
        }}
      >
        <Text
          style={{
            color: '#78716C',
            fontSize: 10 * s,
            fontWeight: '900',
            letterSpacing: 1.1 * s,
          }}
        >
          MULTIMODAL BREAKDOWN ({stats.totalLegsCount}{' '}
          {stats.totalLegsCount === 1 ? 'LEG' : 'LEGS'})
        </Text>

        {orderedModes.map((item) => {
          const pct =
            item.count > 0
              ? Math.max(12, Math.round((item.count / maxCount) * 100))
              : 0;
          const barColor = MODE_BAR_COLORS[item.key] ?? '#F97316';
          return (
            <View key={item.key} style={{ gap: 4 * s }}>
              <View
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <Text
                  style={{
                    color: '#292524',
                    fontSize: 12.5 * s,
                    fontWeight: '800',
                  }}
                >
                  {item.emoji} {item.label}
                </Text>
                <Text
                  style={{
                    color: item.count > 0 ? '#1C1917' : '#A8A29E',
                    fontSize: 11.5 * s,
                    fontWeight: '800',
                  }}
                >
                  {item.count > 0
                    ? item.km > 0
                      ? `${item.count} · ${formatDistance(item.km, stats.distanceUnitLabel)}`
                      : `${item.count} ${item.count === 1 ? 'leg' : 'legs'}`
                    : '—'}
                </Text>
              </View>
              <View
                style={{
                  height: 8 * s,
                  backgroundColor: '#F5EFE6',
                  borderRadius: 99 * s,
                  overflow: 'hidden',
                }}
              >
                {pct > 0 ? (
                  <View
                    style={{
                      width: `${pct}%`,
                      height: '100%',
                      backgroundColor: barColor,
                      borderRadius: 99 * s,
                    }}
                  />
                ) : null}
              </View>
            </View>
          );
        })}
      </View>

      {/* Longest Leg Callout */}
      <View
        style={{
          marginTop: 14 * s,
          backgroundColor: '#FFF7ED',
          borderColor: '#FDBA74',
          borderWidth: 1.5,
          borderRadius: 20 * s,
          padding: 15 * s,
        }}
      >
        <Text
          style={{
            color: '#C2410C',
            fontSize: 9.5 * s,
            fontWeight: '900',
            letterSpacing: 1.1 * s,
          }}
        >
          🏆 LONGEST SINGLE LEG
        </Text>
        {stats.longestLeg ? (
          <>
            <Text
              style={{
                color: '#1C1917',
                fontSize: 16.5 * s,
                fontWeight: '900',
                marginTop: 4 * s,
              }}
              numberOfLines={1}
            >
              {stats.longestLeg.modeEmoji} {stats.longestLeg.label}
            </Text>
            <Text
              style={{
                color: '#EA580C',
                fontSize: 13 * s,
                fontWeight: '900',
                marginTop: 2 * s,
              }}
            >
              {stats.longestLeg.formattedDistance} ({stats.longestLeg.modeLabel})
            </Text>
          </>
        ) : (
          <Text
            style={{
              color: '#78716C',
              fontSize: 12.5 * s,
              fontWeight: '700',
              marginTop: 4 * s,
            }}
          >
            Log flights, trains, or road trips to track your longest leg!
          </Text>
        )}
      </View>

      <View style={styles.footerWrap}>
        <Text
          style={{
            color: '#9A3412',
            fontSize: 10.5 * s,
            fontWeight: '800',
            letterSpacing: 0.6 * s,
            opacity: 0.72,
          }}
        >
          WANDERER&apos;S LEDGER
        </Text>
      </View>
    </LinearGradient>
  );
};

/**
 * SLIDE 3 — PASSPORT STAMPS & FOOTPRINT
 * Flag wall of visited countries, Days on the Road, Stays logged, Favorite Destination spotlight.
 */
const SlideThreeFootprint: React.FC<SlideProps> = ({
  stats,
  s,
  width,
  height,
}) => {
  const visibleCountries = stats.countries.slice(0, 6);
  const overflowCountries = Math.max(0, stats.countries.length - visibleCountries.length);

  return (
    <LinearGradient
      colors={['#0F172A', '#134E4A', '#064E3B']}
      start={{ x: 0, y: 0 }}
      end={{ x: 0.9, y: 1 }}
      style={[styles.canvas, { width, height, padding: 24 * s }]}
    >
      <Svg
        width={width}
        height={height}
        viewBox="0 0 360 640"
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      >
        <Circle cx="310" cy="540" r="145" fill="rgba(16, 185, 129, 0.14)" />
        <Circle cx="35" cy="110" r="95" fill="rgba(56, 189, 248, 0.10)" />
      </Svg>

      {/* Top Pill */}
      <View style={styles.topRow}>
        <View
          style={{
            backgroundColor: 'rgba(255,255,255,0.12)',
            borderColor: 'rgba(167, 243, 208, 0.4)',
            borderWidth: 1,
            borderRadius: 99 * s,
            paddingHorizontal: 12 * s,
            paddingVertical: 5 * s,
          }}
        >
          <Text
            style={{
              color: '#A7F3D0',
              fontSize: 10.5 * s,
              fontWeight: '900',
              letterSpacing: 1.1 * s,
            }}
          >
            🛂 PASSPORT FOOTPRINT · {stats.periodLabel.toUpperCase()}
          </Text>
        </View>
      </View>

      {/* Flag Wall */}
      <View style={{ marginTop: 20 * s }}>
        <Text
          style={{
            color: '#FFFFFF',
            fontSize: 24 * s,
            fontWeight: '900',
            letterSpacing: -0.4 * s,
          }}
        >
          {stats.countriesCount}{' '}
          {stats.countriesCount === 1 ? 'Country' : 'Countries'} Stamped
        </Text>
        <Text
          style={{
            color: 'rgba(255,255,255,0.75)',
            fontSize: 12 * s,
            fontWeight: '600',
            marginTop: 3 * s,
          }}
        >
          Across {stats.citiesCount} {stats.citiesCount === 1 ? 'city' : 'cities'} &amp;{' '}
          {stats.tripsCount} {stats.tripsCount === 1 ? 'journey' : 'journeys'}
        </Text>

        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            gap: 8 * s,
            marginTop: 14 * s,
          }}
        >
          {visibleCountries.length > 0 ? (
            <>
              {visibleCountries.map((c) => (
                <View
                  key={c.code}
                  style={{
                    width: '47.5%',
                    backgroundColor: 'rgba(255,255,255,0.12)',
                    borderColor: 'rgba(255,255,255,0.22)',
                    borderWidth: 1,
                    borderStyle: 'dashed',
                    borderRadius: 16 * s,
                    paddingHorizontal: 11 * s,
                    paddingVertical: 10 * s,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8 * s,
                  }}
                >
                  <Text style={{ fontSize: 22 * s }}>{c.flag}</Text>
                  <View style={{ flex: 1 }}>
                    <Text
                      style={{
                        color: '#FFFFFF',
                        fontSize: 12 * s,
                        fontWeight: '900',
                      }}
                      numberOfLines={1}
                    >
                      {c.country}
                    </Text>
                    <Text
                      style={{
                        color: '#A7F3D0',
                        fontSize: 9.5 * s,
                        fontWeight: '700',
                      }}
                      numberOfLines={1}
                    >
                      {c.citiesCount > 0
                        ? `${c.citiesCount} ${c.citiesCount === 1 ? 'stop' : 'stops'}`
                        : 'Visited'}
                    </Text>
                  </View>
                </View>
              ))}
              {overflowCountries > 0 ? (
                <View
                  style={{
                    backgroundColor: 'rgba(167, 243, 208, 0.18)',
                    borderRadius: 99 * s,
                    paddingHorizontal: 12 * s,
                    paddingVertical: 5 * s,
                  }}
                >
                  <Text
                    style={{
                      color: '#ECFDF5',
                      fontSize: 11 * s,
                      fontWeight: '800',
                    }}
                  >
                    +{overflowCountries} more{' '}
                    {overflowCountries === 1 ? 'country' : 'countries'}
                  </Text>
                </View>
              ) : null}
            </>
          ) : (
            <View
              style={{
                width: '100%',
                backgroundColor: 'rgba(255,255,255,0.10)',
                borderRadius: 18 * s,
                padding: 18 * s,
                alignItems: 'center',
              }}
            >
              <Text style={{ fontSize: 32 * s }}>🧭</Text>
              <Text
                style={{
                  color: '#FFFFFF',
                  fontSize: 13 * s,
                  fontWeight: '800',
                  marginTop: 6 * s,
                }}
              >
                Fresh Passport Ready for Stamps
              </Text>
            </View>
          )}
        </View>
      </View>

      {/* Days on the Road / Stays / Memories Row */}
      <View
        style={{
          flexDirection: 'row',
          gap: 10 * s,
          marginTop: 18 * s,
        }}
      >
        {[
          { label: 'DAYS ON ROAD', value: stats.daysTraveled, emoji: '🗓️' },
          { label: 'STAYS LOGGED', value: stats.staysCount, emoji: '🏨' },
          { label: 'MEMORIES', value: stats.memoriesCount, emoji: '📸' },
        ].map((item) => (
          <View
            key={item.label}
            style={{
              flex: 1,
              backgroundColor: 'rgba(15, 23, 42, 0.42)',
              borderColor: 'rgba(167, 243, 208, 0.25)',
              borderWidth: 1,
              borderRadius: 16 * s,
              paddingVertical: 12 * s,
              paddingHorizontal: 6 * s,
              alignItems: 'center',
            }}
          >
            <Text style={{ fontSize: 15 * s }}>{item.emoji}</Text>
            <Text
              style={{
                color: '#FFFFFF',
                fontSize: 21 * s,
                fontWeight: '900',
                marginTop: 2 * s,
              }}
            >
              {item.value}
            </Text>
            <Text
              style={{
                color: '#A7F3D0',
                fontSize: 8.5 * s,
                fontWeight: '800',
                letterSpacing: 0.6 * s,
                marginTop: 2 * s,
                textAlign: 'center',
              }}
            >
              {item.label}
            </Text>
          </View>
        ))}
      </View>

      {/* Favorite Destination Spotlight */}
      <View
        style={{
          marginTop: 16 * s,
          backgroundColor: 'rgba(255,255,255,0.13)',
          borderColor: 'rgba(253, 224, 71, 0.45)',
          borderWidth: 1.2,
          borderRadius: 20 * s,
          padding: 16 * s,
        }}
      >
        <Text
          style={{
            color: '#FDE68A',
            fontSize: 9.5 * s,
            fontWeight: '900',
            letterSpacing: 1.1 * s,
          }}
        >
          📍 FAVORITE DESTINATION
        </Text>
        <Text
          style={{
            color: '#FFFFFF',
            fontSize: 20 * s,
            fontWeight: '900',
            marginTop: 4 * s,
          }}
          numberOfLines={1}
        >
          {stats.favoriteCity
            ? `${stats.favoriteCity.flag ? `${stats.favoriteCity.flag} ` : ''}${stats.favoriteCity.name}`
            : 'Next Great Escape'}
        </Text>
        <Text
          style={{
            color: 'rgba(255,255,255,0.8)',
            fontSize: 11.5 * s,
            fontWeight: '700',
            marginTop: 2 * s,
          }}
          numberOfLines={1}
        >
          {stats.favoriteCity?.reason ?? 'Add stops & memories to crown your top spot'}
        </Text>
      </View>

      <View style={styles.footerWrap}>
        <Text
          style={{
            color: 'rgba(255,255,255,0.68)',
            fontSize: 10.5 * s,
            fontWeight: '800',
            letterSpacing: 0.6 * s,
          }}
        >
          WANDERER&apos;S LEDGER
        </Text>
      </View>
    </LinearGradient>
  );
};

/**
 * SLIDE 4 — CORE MEMORIES COLLAGE
 * 2×2 (or 1–4 adaptive) Polaroid collage from top photo memories
 * (graceful illustrated fallback if no photos yet) + "Here's to the next stamp ✨".
 */
const PolaroidTile: React.FC<{
  item: WrappedHighlightPhoto;
  s: number;
  tiltDeg: number;
  photoHeight: number;
  fullWidth?: boolean;
}> = ({ item, s, tiltDeg, photoHeight, fullWidth }) => (
  <View
    style={{
      width: fullWidth ? '100%' : '47.5%',
      backgroundColor: '#FFFFFF',
      borderRadius: 12 * s,
      borderWidth: 1,
      borderColor: '#FED7AA',
      padding: 7 * s,
      paddingBottom: 10 * s,
      transform: [{ rotate: `${tiltDeg}deg` }],
      shadowColor: '#7C2D12',
      shadowOffset: { width: 0, height: 4 * s },
      shadowOpacity: 0.14,
      shadowRadius: 8 * s,
      elevation: 4,
    }}
  >
    {/* Washi Tape Accent */}
    <View
      style={{
        position: 'absolute',
        top: -5 * s,
        alignSelf: 'center',
        width: 34 * s,
        height: 10 * s,
        backgroundColor: 'rgba(253, 224, 71, 0.78)',
        borderRadius: 2 * s,
        zIndex: 2,
      }}
    />
    <View
      style={{
        width: '100%',
        height: photoHeight,
        borderRadius: 8 * s,
        overflow: 'hidden',
        backgroundColor: '#F5EFE6',
      }}
    >
      <WrappedTrackedImage
        uri={item.photoUri}
        style={{ width: '100%', height: '100%' }}
      />
    </View>
    <Text
      style={{
        color: '#1C1917',
        fontSize: 10.5 * s,
        fontWeight: '900',
        marginTop: 6 * s,
      }}
      numberOfLines={1}
    >
      {item.title}
    </Text>
    <Text
      style={{
        color: '#78716C',
        fontSize: 9 * s,
        fontWeight: '700',
        marginTop: 1 * s,
      }}
      numberOfLines={1}
    >
      {item.placeName || item.tripTitle}
    </Text>
  </View>
);

const SlideFourMemories: React.FC<SlideProps> = ({ stats, s, width, height }) => {
  const photos = stats.highlights.slice(0, 4);
  const count = photos.length;

  return (
    <LinearGradient
      colors={['#FFFDF9', '#FEF3C7', '#FED7AA']}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[styles.canvas, { width, height, padding: 24 * s }]}
    >
      {/* Top Pill */}
      <View style={styles.topRow}>
        <View
          style={{
            backgroundColor: '#FFFFFF',
            borderColor: '#FDBA74',
            borderWidth: 1.2,
            borderRadius: 99 * s,
            paddingHorizontal: 12 * s,
            paddingVertical: 5 * s,
          }}
        >
          <Text
            style={{
              color: '#EA580C',
              fontSize: 10.5 * s,
              fontWeight: '900',
              letterSpacing: 1.1 * s,
            }}
          >
            📸 CORE MEMORIES · {stats.periodLabel.toUpperCase()}
          </Text>
        </View>
      </View>

      {/* Collage Stage */}
      <View
        style={{
          flex: 1,
          justifyContent: 'center',
          marginTop: 14 * s,
          marginBottom: 14 * s,
        }}
      >
        {count === 0 ? (
          <View
            style={{
              backgroundColor: '#FFFFFF',
              borderRadius: 20 * s,
              borderWidth: 1.5,
              borderColor: '#FED7AA',
              padding: 14 * s,
              alignItems: 'center',
              gap: 12 * s,
            }}
          >
            <View
              style={{
                width: '100%',
                height: 220 * s,
                borderRadius: 14 * s,
                overflow: 'hidden',
              }}
            >
              <MemoryIllustration
                illustrationKey="alpine"
                height={Math.round(220 * s)}
              />
            </View>
            <Text
              style={{
                color: '#1C1917',
                fontSize: 16 * s,
                fontWeight: '900',
                textAlign: 'center',
              }}
            >
              {stats.memoriesCount > 0
                ? `${stats.memoriesCount} Travel Notes & Moments Saved`
                : 'Your Polaroid Wall Awaits'}
            </Text>
            <Text
              style={{
                color: '#78716C',
                fontSize: 11.5 * s,
                fontWeight: '600',
                textAlign: 'center',
                lineHeight: 16 * s,
              }}
            >
              Add photos to any trip memory to fill this slide with your favorite Polaroids.
            </Text>
          </View>
        ) : count === 1 ? (
          <PolaroidTile
            item={photos[0]}
            s={s}
            tiltDeg={-1.2}
            photoHeight={270 * s}
            fullWidth
          />
        ) : count === 2 ? (
          <View style={{ gap: 14 * s }}>
            <PolaroidTile
              item={photos[0]}
              s={s}
              tiltDeg={-1.4}
              photoHeight={148 * s}
              fullWidth
            />
            <PolaroidTile
              item={photos[1]}
              s={s}
              tiltDeg={1.4}
              photoHeight={148 * s}
              fullWidth
            />
          </View>
        ) : count === 3 ? (
          <View style={{ gap: 12 * s }}>
            <PolaroidTile
              item={photos[0]}
              s={s}
              tiltDeg={-0.8}
              photoHeight={155 * s}
              fullWidth
            />
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                gap: 10 * s,
              }}
            >
              <PolaroidTile
                item={photos[1]}
                s={s}
                tiltDeg={-1.8}
                photoHeight={124 * s}
              />
              <PolaroidTile
                item={photos[2]}
                s={s}
                tiltDeg={1.8}
                photoHeight={124 * s}
              />
            </View>
          </View>
        ) : (
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              rowGap: 14 * s,
            }}
          >
            <PolaroidTile
              item={photos[0]}
              s={s}
              tiltDeg={-1.6}
              photoHeight={132 * s}
            />
            <PolaroidTile
              item={photos[1]}
              s={s}
              tiltDeg={1.5}
              photoHeight={132 * s}
            />
            <PolaroidTile
              item={photos[2]}
              s={s}
              tiltDeg={1.3}
              photoHeight={132 * s}
            />
            <PolaroidTile
              item={photos[3]}
              s={s}
              tiltDeg={-1.4}
              photoHeight={132 * s}
            />
          </View>
        )}
      </View>

      {/* Closing Banner */}
      <View
        style={{
          backgroundColor: '#1E1B4B',
          borderRadius: 18 * s,
          paddingVertical: 13 * s,
          paddingHorizontal: 16 * s,
          alignItems: 'center',
        }}
      >
        <Text
          style={{
            color: '#FFFFFF',
            fontSize: 15.5 * s,
            fontWeight: '900',
          }}
        >
          Here&apos;s to the next stamp ✨
        </Text>
        <Text
          style={{
            color: '#FDE68A',
            fontSize: 10 * s,
            fontWeight: '800',
            letterSpacing: 0.8 * s,
            marginTop: 2 * s,
          }}
        >
          WANDERER&apos;S LEDGER · {stats.periodLabel.toUpperCase()}
        </Text>
      </View>
    </LinearGradient>
  );
};

const styles = StyleSheet.create({
  canvas: {
    overflow: 'hidden',
    justifyContent: 'space-between',
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  footerWrap: {
    alignItems: 'center',
    paddingTop: 10,
  },
});
