import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useThemedStyles } from '../../context/ThemeContext';
import { formatDuration, lookupAirport } from '../../db/airportsData';
import { formatFlightDistance } from '../../services/distanceUtils';
import {
  computeArrivalDayOffset,
  estimateUtcOffsetLabelFromLng,
  formatDayOffsetBadge,
  formatHumanDateRange,
  formatTerminalBadge,
} from '../../services/flightTimingUtils';
import { ThemeColors, ThemeShadows } from '../../theme/tokens';
import { DistanceUnit, Flight } from '../../types/models';

interface Props {
  flight: Flight;
  distanceUnit?: DistanceUnit;
}

export const BoardingPassCard: React.FC<Props> = ({ flight, distanceUnit = 'km' }) => {
  const styles = useThemedStyles(createStyles);
  const rawDepDate = flight.departureTime.slice(0, 10);
  const depDateLabel = formatHumanDateRange(rawDepDate, rawDepDate, true) || rawDepDate;
  const rawDepTime = flight.departureTime.length >= 16 ? flight.departureTime.slice(11, 16) : '';
  const hasRealDepTime = Boolean(rawDepTime && rawDepTime !== '00:00');
  const rawArrTime = flight.arrivalTime.length >= 16 ? flight.arrivalTime.slice(11, 16) : '';
  const hasRealArrTime = Boolean(rawArrTime && rawArrTime !== '00:00');
  const arrivalDayOffset = computeArrivalDayOffset(flight.departureTime, flight.arrivalTime);
  const dayOffsetBadge = formatDayOffsetBadge(arrivalDayOffset);

  const originAp = lookupAirport(flight.originIata);
  const destAp = lookupAirport(flight.destIata);
  const originTz =
    flight.originTz || estimateUtcOffsetLabelFromLng(originAp?.lng, originAp?.countryCode);
  const destTz =
    flight.destTz || estimateUtcOffsetLabelFromLng(destAp?.lng, destAp?.countryCode);
  const showTzBadges = Boolean(originTz && destTz && originTz !== destTz);

  const badgeLabel = flight.enrichedOnline
    ? 'LIVE STATUS'
    : flight.rawBarcode
    ? 'BOARDING PASS'
    : 'CONFIRMED';

  return (
    <View style={styles.card}>
      {/* Colorful Airline Header */}
      <LinearGradient
        colors={['#0EA5E9', '#4F46E5']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={styles.header}
      >
        <View style={styles.rowBetween}>
          <Text style={styles.airlineTitle} numberOfLines={1}>
            ✈️ {flight.airlineName.split(' ')[0]} • {flight.flightNumber}
          </Text>
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{badgeLabel}</Text>
          </View>
        </View>
      </LinearGradient>

      {/* Main Route Body */}
      <View style={styles.body}>
        <View style={styles.routeRow}>
          <View style={styles.endpoint}>
            <Text style={styles.iata}>{flight.originIata}</Text>
            <Text style={styles.city} numberOfLines={1}>
              {flight.originCity}
            </Text>
            {(hasRealDepTime || showTzBadges) && (
              <Text style={styles.timeTzText} numberOfLines={1}>
                {[hasRealDepTime ? rawDepTime : null, showTzBadges ? originTz : null]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            )}
          </View>

          <View style={styles.midCol}>
            <Text style={styles.durationText}>
              {flight.durationMinutes > 0 ? formatDuration(flight.durationMinutes) : 'Direct / Est.'}
            </Text>
            <View style={styles.dashLineWrap}>
              <View style={styles.dashLine} />
              <Text style={styles.planeMini}>✈️</Text>
            </View>
            <Text style={styles.milesText}>
              {flight.distanceMiles > 0
                ? formatFlightDistance(flight.distanceMiles, distanceUnit)
                : 'Route logged'}
            </Text>
          </View>

          <View style={[styles.endpoint, { alignItems: 'flex-end' }]}>
            <View style={styles.destIataRow}>
              <Text style={styles.iata}>{flight.destIata}</Text>
              {dayOffsetBadge ? (
                <View style={styles.dayOffsetPill}>
                  <Text style={styles.dayOffsetText}>{dayOffsetBadge}</Text>
                </View>
              ) : null}
            </View>
            <Text style={styles.city} numberOfLines={1}>
              {flight.destCity}
            </Text>
            {(hasRealArrTime || showTzBadges) && (
              <Text style={styles.timeTzText} numberOfLines={1}>
                {[hasRealArrTime ? rawArrTime : null, showTzBadges ? destTz : null]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            )}
          </View>
        </View>

        <View style={styles.metaRow}>
          <MetaItem label="DATE" value={hasRealDepTime ? `${depDateLabel} · ${rawDepTime}` : depDateLabel} styles={styles} />
          <MetaItem label="SEAT" value={flight.seat || '—'} styles={styles} />
          <MetaItem label="CABIN" value={flight.cabinClass || '—'} styles={styles} />
          <MetaItem label="REF" value={flight.pnr || '—'} styles={styles} />
        </View>

        {(flight.aircraft || flight.terminal || flight.gate) && (
          <View style={styles.extraStrip}>
            <Text style={styles.extraText}>
              {[
                flight.aircraft,
                formatTerminalBadge(flight.terminal)
                  ? `Terminal ${formatTerminalBadge(flight.terminal)!.replace(/^T/, '')}`
                  : null,
                flight.gate ? `Gate ${flight.gate}` : null,
              ]
                .filter(Boolean)
                .join(' • ')}
            </Text>
          </View>
        )}
      </View>

      {/* Perforated Scalloped Footer */}
      <View style={styles.perforationWrap}>
        <View style={[styles.notch, styles.notchLeft]} />
        <View style={styles.perforatedLine} />
        <View style={[styles.notch, styles.notchRight]} />
      </View>

      <View style={styles.footer}>
        <Text style={styles.loyaltyLabel} numberOfLines={1}>
          🏆 {flight.loyaltyProgram || 'Travel Log'}
        </Text>
        <Text style={styles.loyaltyPoints}>
          {flight.milesEarned > 0 ? `+${flight.milesEarned.toLocaleString()} mi ✨` : 'Logged ✓'}
        </Text>
      </View>
    </View>
  );
};

type BoardingStyles = ReturnType<typeof createStyles>;

const MetaItem = ({ label, value, styles }: { label: string; value: string; styles: BoardingStyles }) => (
  <View>
    <Text style={styles.metaLabel}>{label}</Text>
    <Text style={styles.metaValue}>{value}</Text>
  </View>
);

const createStyles = (COLORS: ThemeColors, SHADOWS: ThemeShadows, isDark: boolean) =>
  StyleSheet.create({
    card: {
      backgroundColor: COLORS.card,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: COLORS.skyBorder,
      overflow: 'hidden',
      ...SHADOWS.card,
    },
    header: {
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    rowBetween: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    airlineTitle: {
      color: '#FFFFFF',
      fontWeight: '800',
      fontSize: 13,
      flex: 1,
      marginRight: 8,
    },
    badge: {
      backgroundColor: 'rgba(255,255,255,0.22)',
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 99,
    },
    badgeText: {
      color: '#FFFFFF',
      fontSize: 10,
      fontWeight: '800',
      letterSpacing: 0.4,
    },
    body: {
      paddingHorizontal: 16,
      paddingTop: 14,
      paddingBottom: 12,
    },
    routeRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    endpoint: {
      minWidth: 78,
      maxWidth: 108,
    },
    destIataRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    dayOffsetPill: {
      backgroundColor: COLORS.amberSoft,
      borderWidth: 1,
      borderColor: COLORS.amberBorder,
      borderRadius: 6,
      paddingHorizontal: 5,
      paddingVertical: 1,
    },
    dayOffsetText: {
      fontSize: 9.5,
      fontWeight: '900',
      color: COLORS.amberText,
    },
    iata: {
      fontSize: 23,
      fontWeight: '900',
      color: COLORS.ink,
      letterSpacing: 0.5,
    },
    city: {
      fontSize: 12,
      color: COLORS.inkMuted,
      marginTop: 1,
    },
    timeTzText: {
      fontSize: 10.5,
      fontWeight: '700',
      color: COLORS.sky,
      marginTop: 2,
    },
    midCol: {
      flex: 1,
      alignItems: 'center',
      paddingHorizontal: 8,
    },
    durationText: {
      fontSize: 11,
      fontWeight: '700',
      color: COLORS.sky,
    },
    dashLineWrap: {
      width: '100%',
      height: 20,
      alignItems: 'center',
      justifyContent: 'center',
      marginVertical: 4,
    },
    dashLine: {
      width: '100%',
      borderTopWidth: 1.5,
      borderStyle: 'dashed',
      borderColor: isDark ? COLORS.skyBorder : '#7DD3FC',
    },
    planeMini: {
      position: 'absolute',
      backgroundColor: COLORS.card,
      paddingHorizontal: 5,
      fontSize: 13,
      lineHeight: 16,
    },
    milesText: {
      fontSize: 11,
      color: COLORS.inkMuted,
      fontWeight: '600',
    },
    metaRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'space-between',
      gap: 12,
      marginTop: 14,
      paddingTop: 10,
      borderTopWidth: 1,
      borderTopColor: COLORS.borderSoft,
    },
    metaLabel: {
      fontSize: 10,
      color: COLORS.inkSoft,
      fontWeight: '700',
    },
    metaValue: {
      fontSize: 12,
      color: COLORS.ink,
      fontWeight: '800',
      marginTop: 2,
    },
    extraStrip: {
      marginTop: 10,
      backgroundColor: COLORS.skySoft,
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    extraText: {
      fontSize: 11,
      color: isDark ? '#7DD3FC' : '#0369A1',
      fontWeight: '600',
    },
    perforationWrap: {
      height: 16,
      justifyContent: 'center',
      position: 'relative',
      backgroundColor: isDark ? COLORS.surfaceMuted : '#F8FAFC',
    },
    perforatedLine: {
      borderTopWidth: 1.5,
      borderStyle: 'dashed',
      borderColor: COLORS.border,
      marginHorizontal: 12,
    },
    notch: {
      position: 'absolute',
      width: 16,
      height: 16,
      borderRadius: 8,
      backgroundColor: COLORS.canvas,
      borderWidth: 1,
      borderColor: COLORS.skyBorder,
    },
    notchLeft: { left: -9 },
    notchRight: { right: -9 },
    footer: {
      backgroundColor: COLORS.skySoft,
      paddingHorizontal: 16,
      paddingVertical: 10,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    loyaltyLabel: {
      fontSize: 12,
      fontWeight: '700',
      color: COLORS.inkMuted,
      flex: 1,
      marginRight: 8,
    },
    loyaltyPoints: {
      fontSize: 12,
      fontWeight: '900',
      color: COLORS.amberText,
    },
  });
