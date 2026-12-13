import React, { useState } from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { DestinationBanner } from '../components/banners/DestinationBanner';
import { CountryMultiPicker } from '../components/forms/CountryMultiPicker';
import { DatePickerField } from '../components/forms/DatePickerField';
import { CurrencySuggestionsBar } from '../components/forms/CurrencyField';
import {
  createEmptyFlightDraft,
  hasAnyFlightDraftData,
  ManualFlightDraft,
  ManualFlightFields,
} from '../components/forms/ManualFlightFields';
import {
  combineTransportDateTime,
  TransportDraft,
  TransportFormFields,
} from '../components/forms/TransportFormFields';
import { FEATURE_FLAGS } from '../config/featureFlags';
import { useApp } from '../context/AppContext';
import { useTheme, useThemedStyles } from '../context/ThemeContext';
import { useKeyboardHeight } from '../hooks/useKeyboardHeight';
import {
  AirportInfo,
  CountryInfo,
  inferCountriesFromText,
  inferDestinationVibe,
  lookupCountryByCode,
} from '../db/airportsData';
import { generateId } from '../db/database';
import { convertToKm } from '../services/distanceUtils';
import { convertCurrency } from '../services/fxService';
import { gallonsToLiters } from '../services/multimodalService';
import { resolveDefaultFxDate } from '../services/spendCurrencyUtils';
import {
  buildManualFlight,
  buildReturnFlight,
  resolveAirportOrCity,
} from '../services/manualFlightBuilder';
import { ThemeColors, ThemeShadows, TRANSPORT_MODE_META } from '../theme/tokens';
import { DistanceUnit, Stay, TripVibe } from '../types/models';

interface Props {
  onBack: () => void;
  onCreated: (tripId: string) => void;
  onOpenScanner: () => void;
}

const VIBES: Array<{ id: TripVibe; label: string; emoji: string }> = [
  { id: 'japan', label: 'Japan', emoji: '🌸' },
  { id: 'coastal', label: 'Coastal', emoji: '🌊' },
  { id: 'alpine', label: 'Alpine', emoji: '🏔️' },
  { id: 'tropical', label: 'Tropical', emoji: '🏝️' },
  { id: 'desert', label: 'Desert', emoji: '🐪' },
  { id: 'city', label: 'City', emoji: '🌆' },
];

const STAY_TYPES: Array<{ id: Stay['stayType']; label: string }> = [
  { id: 'hotel', label: 'Hotel' },
  { id: 'airbnb', label: 'Airbnb' },
  { id: 'resort', label: 'Resort' },
  { id: 'ryokan', label: 'Ryokan' },
  { id: 'hostel', label: 'Hostel' },
];

export const NewTripScreen: React.FC<Props> = ({
  onBack,
  onCreated,
  onOpenScanner,
}) => {
  const {
    profile,
    fxRates,
    addTrip,
    addFlight,
    addTransport,
    addTripStop,
    addStay,
    addExpense,
    addMemory,
  } = useApp();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const keyboardHeight = useKeyboardHeight();

  const homeCurrency = profile?.homeCurrency || 'USD';
  const distanceUnit: DistanceUnit = profile?.distanceUnit ?? 'km';
  const today = new Date();
  const fmt = (offset: number) =>
    new Date(today.getTime() + offset * 86400000).toISOString().slice(0, 10);

  const [destination, setDestination] = useState('');
  const [title, setTitle] = useState('');
  const [stopsInput, setStopsInput] = useState('');
  const [selectedCountryCodes, setSelectedCountryCodes] = useState<string[]>([]);
  const [manualCountries, setManualCountries] = useState(false);
  const [startDate, setStartDate] = useState(fmt(14));
  const [endDate, setEndDate] = useState(fmt(21));
  const [budget, setBudget] = useState('');
  const [vibe, setVibe] = useState<TripVibe>('coastal');
  const [coTraveler, setCoTraveler] = useState('');
  const [tripNote, setTripNote] = useState('');

  // Expandable Travel Details (collapsed by default for fast 20-second trip creation!)
  const [showFlightSection, setShowFlightSection] = useState(false);
  const [travelTab, setTravelTab] = useState<'flight' | 'transport'>('flight');
  const [flightDraft, setFlightDraft] = useState<ManualFlightDraft>(() =>
    createEmptyFlightDraft(fmt(14), fmt(21), homeCurrency)
  );
  const [transportDraft, setTransportDraft] = useState<TransportDraft>({
    mode: 'train',
    title: '',
    operatorName: '',
    origin: '',
    destination: '',
    startDate: fmt(14),
    endDate: fmt(21),
    referenceCode: '',
    seatOrVehicle: '',
    distanceInput: '',
    costAmount: '',
    currency: homeCurrency,
    notes: '',
  });

  // Expandable Optional Stay Details
  const [showStaySection, setShowStaySection] = useState(false);
  const [stayName, setStayName] = useState('');
  const [stayType, setStayType] = useState<Stay['stayType']>('hotel');
  const [stayConf, setStayConf] = useState('');
  const [stayAddress, setStayAddress] = useState('');
  const [stayCost, setStayCost] = useState('');
  const [stayCurrency, setStayCurrency] = useState(homeCurrency);
  const [stayPoints, setStayPoints] = useState('');

  const applyDatePreset = (startOffset: number, endOffset: number) => {
    const s = fmt(startOffset);
    const e = fmt(endOffset);
    setStartDate(s);
    setEndDate(e);
    setFlightDraft((prev) => ({
      ...prev,
      flightDate: s,
      returnDate: e,
    }));
    setTransportDraft((prev) => ({
      ...prev,
      startDate: s,
      endDate: e,
    }));
  };

  const syncAutoCountries = (nextTitle: string, nextDest: string, nextStops: string) => {
    const combined = `${nextTitle} ${nextDest} ${nextStops}`.trim();
    if (!manualCountries) {
      const detected = inferCountriesFromText(combined);
      setSelectedCountryCodes(detected.map((c) => c.code));
    }
    if (combined.length >= 3) {
      const inferred = inferDestinationVibe(nextDest.trim() || nextTitle.trim());
      if (inferred.countryCode || nextDest.trim().length >= 3) {
        setVibe(inferred.vibe);
      }
    }
  };

  const handleDestinationChange = (text: string) => {
    setDestination(text);
    syncAutoCountries(title, text, stopsInput);
  };

  const handleTitleChange = (text: string) => {
    setTitle(text);
    syncAutoCountries(text, destination, stopsInput);
  };

  const handleStopsChange = (text: string) => {
    setStopsInput(text);
    syncAutoCountries(title, destination, text);
  };

  const handleManualCountriesChange = (codes: string[]) => {
    setSelectedCountryCodes(codes);
    setManualCountries(true);
    if (codes.length > 0 && !destination.trim()) {
      const first = lookupCountryByCode(codes[0]);
      if (first) {
        const inferred = inferDestinationVibe(first.name);
        setVibe(inferred.vibe);
      }
    }
  };

  const handleDestinationAirportPicked = (ap: AirportInfo) => {
    if (!destination.trim()) {
      setDestination(ap.city);
      setVibe(ap.vibe);
    }
    if (!manualCountries && ap.countryCode) {
      setSelectedCountryCodes((prev) =>
        prev.includes(ap.countryCode) ? prev : [...prev, ap.countryCode]
      );
    }
  };

  const handleStartDateChange = (val: string) => {
    const prevStart = startDate;
    setStartDate(val);
    if (flightDraft.flightDate === prevStart) {
      setFlightDraft((prev) => ({ ...prev, flightDate: val }));
    }
    if (transportDraft.startDate === prevStart) {
      setTransportDraft((prev) => ({ ...prev, startDate: val }));
    }
  };

  const handleEndDateChange = (val: string) => {
    const prevEnd = endDate;
    setEndDate(val);
    if (flightDraft.returnDate === prevEnd) {
      setFlightDraft((prev) => ({ ...prev, returnDate: val }));
    }
    if (transportDraft.endDate === prevEnd) {
      setTransportDraft((prev) => ({ ...prev, endDate: val }));
    }
  };

  const handleCreate = () => {
    const resolvedDestFromFlight = resolveAirportOrCity(flightDraft.destInput);
    const dest =
      destination.trim() ||
      resolvedDestFromFlight?.city ||
      transportDraft.destination.trim() ||
      title.trim() ||
      flightDraft.flightNumber.trim();

    if (!dest) {
      Alert.alert(
        'Add a destination or travel leg',
        'Enter a destination, trip name, or a flight/train/road-trip route!'
      );
      return;
    }

    const inferred = resolvedDestFromFlight?.airport
      ? {
          vibe: resolvedDestFromFlight.airport.vibe,
          flag: resolvedDestFromFlight.airport.flag,
          country: resolvedDestFromFlight.airport.country,
          countryCode: resolvedDestFromFlight.airport.countryCode,
          lat: resolvedDestFromFlight.airport.lat,
          lng: resolvedDestFromFlight.airport.lng,
        }
      : inferDestinationVibe(`${title.trim()} ${dest}`);

    const pickedCountries: CountryInfo[] = selectedCountryCodes
      .map((code) => lookupCountryByCode(code))
      .filter((c): c is CountryInfo => Boolean(c));
    const fallbackCountries: CountryInfo[] =
      pickedCountries.length > 0
        ? pickedCountries
        : manualCountries
          ? []
          : resolvedDestFromFlight?.airport
            ? [lookupCountryByCode(resolvedDestFromFlight.airport.countryCode)].filter(
                (c): c is CountryInfo => Boolean(c)
              )
            : inferCountriesFromText(`${title.trim()} ${dest} ${stopsInput}`);

    const primaryCountry = fallbackCountries[0] ?? null;
    const finalDestCountry = fallbackCountries.map((c) => c.name).join(', ');
    const finalCountryCode = primaryCountry?.code ?? '';
    const finalFlag = primaryCountry?.flag ?? inferred.flag ?? '🌍';
    const finalLat = inferred.lat || primaryCountry?.lat || 0;
    const finalLng = inferred.lng || primaryCountry?.lng || 0;

    const id = generateId('trip');
    const now = new Date().toISOString();
    const companions = coTraveler.trim()
      ? coTraveler
          .split(',')
          .map((c) => c.trim())
          .filter(Boolean)
      : [];
    const companionRoles = companions.reduce<Record<string, 'editor' | 'viewer'>>((acc, c) => {
      acc[c.trim().toLowerCase()] = 'editor';
      return acc;
    }, {});

    const cleanStart = startDate.trim() || fmt(0);
    const cleanEnd = endDate.trim() || cleanStart;

    addTrip({
      id,
      ownerId: profile?.id || 'local_user',
      title: title.trim() || `${dest} Trip`,
      destinationCity: dest,
      destinationCountry: finalDestCountry,
      countryCode: finalCountryCode,
      flagEmoji: finalFlag,
      startDate: cleanStart,
      endDate: cleanEnd,
      homeCurrency,
      budget: parseFloat(budget) || 0,
      vibe,
      isShared: companions.length > 0,
      shareToken: companions.length > 0 ? `wl_${id.slice(-8)}` : undefined,
      coTravelers: companions,
      coTravelerRoles: companionRoles,
      lat: finalLat,
      lng: finalLng,
      createdAt: now,
      updatedAt: now,
    });

    // Save optional multi-hop stops if entered
    const savedStopNames: string[] = [];
    if (stopsInput.trim()) {
      const stopCities = stopsInput
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean);
      stopCities.forEach((cityName, idx) => {
        savedStopNames.push(cityName);
        addTripStop({
          id: generateId('stop'),
          tripId: id,
          cityName,
          sortOrder: idx,
          createdAt: now,
        });
      });
    }

    // If user also logged a flight/transport/stops AND selected multiple countries, ensure every
    // selected country not already represented by stops/flight is synced so Passport & Map match.
    const hasFlightOrTransportOrStops =
      savedStopNames.length > 0 ||
      (travelTab === 'flight' && hasAnyFlightDraftData(flightDraft)) ||
      (travelTab === 'transport' &&
        Boolean(
          transportDraft.origin.trim() ||
            transportDraft.destination.trim() ||
            transportDraft.title.trim()
        ));
    if (hasFlightOrTransportOrStops && fallbackCountries.length > 0) {
      const coveredCodes = new Set<string>();
      if (resolvedDestFromFlight?.airport?.countryCode) {
        coveredCodes.add(resolvedDestFromFlight.airport.countryCode);
      }
      for (const sName of savedStopNames) {
        for (const c of inferCountriesFromText(sName)) {
          coveredCodes.add(c.code);
        }
      }
      let extraOrder = savedStopNames.length;
      for (const c of fallbackCountries) {
        if (!coveredCodes.has(c.code)) {
          addTripStop({
            id: generateId('stop'),
            tripId: id,
            cityName: c.name,
            startDate: cleanStart,
            endDate: cleanEnd,
            sortOrder: extraOrder++,
            createdAt: now,
          });
        }
      }
    }

    // Save optional travel leg (Flight OR Train/Bus/Ferry/Car)
    if (travelTab === 'flight' && hasAnyFlightDraftData(flightDraft)) {
      const outbound = buildManualFlight({
        tripId: id,
        flightNumber: flightDraft.flightNumber,
        airlineName: flightDraft.airlineName,
        originInput: flightDraft.originInput,
        destInput: flightDraft.destInput,
        flightDate: flightDraft.flightDate || cleanStart,
        departureTimeHm: flightDraft.departureTimeHm,
        arrivalTimeHm: flightDraft.arrivalTimeHm,
        arrivalDayOffset: flightDraft.arrivalDayOffset,
        cabinClass: flightDraft.cabinClass,
        seat: flightDraft.seat,
        pnr: flightDraft.pnr,
        terminal: flightDraft.terminal,
        gate: flightDraft.gate,
        aircraft: flightDraft.aircraft,
        milesEarned: flightDraft.milesEarned,
        frequentFlyerNumber: flightDraft.frequentFlyerNumber,
        fallbackDestCity: destination.trim() || undefined,
      });
      addFlight(outbound);

      if (flightDraft.addReturnFlight) {
        const ret = buildReturnFlight(
          outbound,
          flightDraft.returnDate || cleanEnd,
          flightDraft.returnFlightNumber
        );
        addFlight(ret);
      }

      const priceNum = parseFloat(flightDraft.ticketPrice);
      if (!Number.isNaN(priceNum) && priceNum > 0) {
        const curr = (flightDraft.ticketCurrency || homeCurrency).toUpperCase();
        const { converted, rate } = convertCurrency(priceNum, curr, homeCurrency, fxRates);
        const flightExpDate = outbound.departureTime.slice(0, 10);
        addExpense({
          id: generateId('exp'),
          tripId: id,
          merchant: `${outbound.airlineName} (${outbound.flightNumber})`,
          category: 'flights',
          localAmount: priceNum,
          localCurrency: curr,
          homeAmount: converted,
          homeCurrency,
          fxRateUsed: rate,
          expenseDate: flightExpDate,
          fxDate: resolveDefaultFxDate(flightExpDate),
          createdAt: now,
        });
      }
    } else if (
      travelTab === 'transport' &&
      (transportDraft.origin.trim() ||
        transportDraft.destination.trim() ||
        transportDraft.title.trim())
    ) {
      const modeMeta = TRANSPORT_MODE_META[transportDraft.mode];
      const costNum = parseFloat(transportDraft.costAmount) || 0;
      const tCurr = (transportDraft.currency || homeCurrency).toUpperCase();
      const { converted: homeCost } =
        costNum > 0
          ? convertCurrency(costNum, tCurr, homeCurrency, fxRates)
          : { converted: 0 };
      const odoStartNum = parseFloat(transportDraft.odometerStart || '');
      const odoEndNum = parseFloat(transportDraft.odometerEnd || '');
      const rawFuelNum = parseFloat(transportDraft.fuelLiters || '');
      const fuelLiters =
        Number.isFinite(rawFuelNum) && rawFuelNum > 0
          ? distanceUnit === 'mi'
            ? gallonsToLiters(rawFuelNum)
            : rawFuelNum
          : undefined;
      const distVal = parseFloat(transportDraft.distanceInput);
      const distanceKm =
        !Number.isNaN(distVal) && distVal > 0
          ? convertToKm(distVal, distanceUnit)
          : undefined;
      const trnStartBase = transportDraft.startDate.trim().slice(0, 10) || cleanStart;
      const trnStartDate = combineTransportDateTime(trnStartBase, transportDraft.startTimeHm);
      const trnEndBase = transportDraft.endDate.trim().slice(0, 10);
      const trnEndDate = trnEndBase
        ? combineTransportDateTime(trnEndBase, transportDraft.endTimeHm)
        : transportDraft.endTimeHm?.trim()
          ? combineTransportDateTime(trnStartBase, transportDraft.endTimeHm)
          : undefined;
      addTransport({
        id: generateId('trn'),
        tripId: id,
        mode: transportDraft.mode,
        title:
          transportDraft.title.trim() ||
          `${modeMeta.label} to ${transportDraft.destination.trim() || dest}`,
        operatorName: transportDraft.operatorName.trim() || undefined,
        referenceCode: transportDraft.referenceCode.trim().toUpperCase() || undefined,
        origin: transportDraft.origin.trim() || 'Start',
        destination: transportDraft.destination.trim() || dest,
        startDate: trnStartDate,
        endDate: trnEndDate,
        seatOrVehicle: transportDraft.seatOrVehicle.trim() || undefined,
        platformOrGate: transportDraft.platformOrGate?.trim() || undefined,
        boardingPoint: transportDraft.boardingPoint?.trim() || undefined,
        dropPoint: transportDraft.dropPoint?.trim() || undefined,
        odometerStart: Number.isFinite(odoStartNum) ? odoStartNum : undefined,
        odometerEnd: Number.isFinite(odoEndNum) ? odoEndNum : undefined,
        fuelLiters,
        distanceKm,
        costAmount: costNum > 0 ? costNum : undefined,
        currency: costNum > 0 ? tCurr : undefined,
        homeCost: costNum > 0 ? homeCost : undefined,
        fxDate:
          costNum > 0 && !transportDraft.payLater
            ? resolveDefaultFxDate(trnStartBase)
            : undefined,
        payLater: costNum > 0 ? Boolean(transportDraft.payLater) : false,
        paymentMethod: costNum > 0 ? transportDraft.paymentMethod?.trim() || undefined : undefined,
        notes: transportDraft.notes.trim() || undefined,
        createdAt: now,
      });
    }

    // Save optional hotel/stay
    if (stayName.trim()) {
      const sCost = parseFloat(stayCost) || 0;
      const sCurr = (stayCurrency || homeCurrency).toUpperCase();
      const { converted } = convertCurrency(sCost, sCurr, homeCurrency, fxRates);
      const sPts = parseInt(stayPoints.replace(/[^0-9]/g, ''), 10) || 0;
      const d1 = new Date(`${cleanStart}T00:00:00Z`).getTime();
      const d2 = new Date(`${cleanEnd}T00:00:00Z`).getTime();
      const nights =
        !Number.isNaN(d1) && !Number.isNaN(d2)
          ? Math.max(1, Math.round((d2 - d1) / 86400000))
          : 1;

      addStay({
        id: generateId('stay'),
        tripId: id,
        name: stayName.trim(),
        stayType,
        address: stayAddress.trim() || undefined,
        confirmationCode: stayConf.trim().toUpperCase() || undefined,
        checkIn: cleanStart,
        checkOut: cleanEnd,
        nights,
        costCash: sCost,
        currency: sCurr,
        homeCost: converted,
        fxDate: sCost > 0 ? resolveDefaultFxDate(cleanStart) : undefined,
        pointsRedeemed: sPts,
        createdAt: now,
      });
    }

    // Save optional opening trip note / memory
    if (tripNote.trim()) {
      addMemory({
        id: generateId('mem'),
        tripId: id,
        title: `${dest} Notes`,
        note: tripNote.trim(),
        capturedAt: `${cleanStart}T12:00:00`,
        placeName: [dest, finalDestCountry].filter(Boolean).join(', '),
        moodSticker: '✨ Trip Note',
        isHighlight: true,
        authorName: profile?.displayName.split(' ')[0] || 'You',
        createdAt: now,
      });
    }

    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    onCreated(id);
  };

  return (
    <View style={styles.root}>
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={[
        styles.content,
        keyboardHeight > 0 && { paddingBottom: keyboardHeight + 64 },
      ]}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      <View style={styles.topRow}>
        <TouchableOpacity onPress={onBack} style={styles.backBtn}>
          <Text style={styles.backBtnText}>← Back</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Add a Trip</Text>
        <View style={{ width: 56 }} />
      </View>

      {/* Live Preview of Dynamic Destination Postcard */}
      <View style={styles.previewCard}>
        <DestinationBanner vibe={vibe} height={74} />
        <LinearGradient
          colors={['rgba(15,23,42,0.08)', 'rgba(15,23,42,0.58)', 'rgba(15,23,42,0.92)']}
          style={[styles.previewScrim, { paddingTop: 14, paddingBottom: 8 }]}
        >
          <Text style={styles.previewLabel}>POSTCARD PREVIEW</Text>
          <Text style={styles.previewTitle} numberOfLines={1}>
            {title.trim() || destination.trim() || flightDraft.destInput.trim() || 'Your Adventure'}
          </Text>
        </LinearGradient>
      </View>

      {/* Scan-to-Create Magic Shortcut */}
      <TouchableOpacity onPress={onOpenScanner} activeOpacity={0.9}>
        <LinearGradient
          colors={['#F97316', '#F43F5E']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={[styles.scanShortcut, { paddingVertical: 10 }]}
        >
          <View
            style={{
              width: 34,
              height: 34,
              borderRadius: 11,
              backgroundColor: 'rgba(255,255,255,0.2)',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Ionicons name="camera-outline" size={20} color="#FFFFFF" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.scanTitle}>Have a Boarding Pass or Hotel PDF?</Text>
            <Text style={styles.scanSub}>
              Scan to auto-fill everything, or fill manually below.
            </Text>
          </View>
          <Ionicons name="arrow-forward" size={18} color="#FFFFFF" />
        </LinearGradient>
      </TouchableOpacity>

      {/* Core Trip Details */}
      <View style={styles.formCard}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
          <Ionicons name="map-outline" size={17} color={colors.coralDark} />
          <Text style={styles.sectionHead}>Trip Basics</Text>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={styles.label}>
            Destination (City or Region) <Text style={{ color: colors.coral }}>*</Text>
          </Text>
          <Text style={{ fontSize: 11, fontWeight: '700', color: colors.coral }}>Required</Text>
        </View>
        <TextInput
          value={destination}
          onChangeText={handleDestinationChange}
          placeholder="e.g. Europe, Swiss Alps, Japan, Goa"
          placeholderTextColor={colors.inkSoft}
          style={styles.input}
        />

        <Text style={styles.label}>Trip Name (Optional — defaults to destination)</Text>
        <TextInput
          value={title}
          onChangeText={handleTitleChange}
          placeholder="e.g. Swiss Alps Loop, Summer Road Trip"
          placeholderTextColor={colors.inkSoft}
          style={styles.input}
        />

        <CountryMultiPicker
          selectedCodes={selectedCountryCodes}
          onChange={handleManualCountriesChange}
          autoDetected={!manualCountries && selectedCountryCodes.length > 0}
        />
        <Text style={{ fontSize: 11, color: colors.inkSoft, marginTop: -4 }}>
          Auto-detected from destination — lights up your World Map &amp; Passport stamps.
        </Text>

        <Text style={styles.label}>Multi-City Stops (Optional, comma-separated)</Text>
        <TextInput
          value={stopsInput}
          onChangeText={handleStopsChange}
          placeholder="e.g. Zurich, Lucerne, Interlaken"
          placeholderTextColor={colors.inkSoft}
          style={styles.input}
        />

        <Text style={styles.label}>Quick Date Presets</Text>
        {(() => {
          const todayIso = new Date().toISOString().slice(0, 10);
          const s = startDate.slice(0, 10);
          const e = endDate.slice(0, 10);
          const timingState: 'active' | 'upcoming' | 'past' =
            s && e && s <= todayIso && e >= todayIso
              ? 'active'
              : e && e < todayIso
                ? 'past'
                : 'upcoming';
          return (
            <View style={styles.presetRow}>
              <TouchableOpacity
                onPress={() => applyDatePreset(0, 5)}
                style={[styles.presetChip, timingState === 'active' && styles.presetChipActive]}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                  <Ionicons
                    name="sunny-outline"
                    size={13}
                    color={timingState === 'active' ? '#FFFFFF' : colors.coralDark}
                  />
                  <Text style={[styles.presetText, timingState === 'active' && styles.presetTextActive]}>
                    Active Now
                  </Text>
                </View>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => applyDatePreset(14, 21)}
                style={[styles.presetChip, timingState === 'upcoming' && styles.presetChipActive]}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                  <Ionicons
                    name="calendar-outline"
                    size={13}
                    color={timingState === 'upcoming' ? '#FFFFFF' : colors.inkMuted}
                  />
                  <Text style={[styles.presetText, timingState === 'upcoming' && styles.presetTextActive]}>
                    Upcoming
                  </Text>
                </View>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => applyDatePreset(-35, -30)}
                style={[styles.presetChip, timingState === 'past' && styles.presetChipActive]}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                  <Ionicons
                    name="time-outline"
                    size={13}
                    color={timingState === 'past' ? '#FFFFFF' : colors.inkMuted}
                  />
                  <Text style={[styles.presetText, timingState === 'past' && styles.presetTextActive]}>
                    Past Trip
                  </Text>
                </View>
              </TouchableOpacity>
            </View>
          );
        })()}

        <View style={styles.twoCol}>
          <DatePickerField
            label="Start Date"
            value={startDate}
            onChange={handleStartDateChange}
            placeholder="Pick start"
          />
          <DatePickerField
            label="End Date"
            value={endDate}
            onChange={handleEndDateChange}
            placeholder="Pick end"
          />
        </View>

        <Text style={styles.label}>Postcard Vibe (Auto-matched)</Text>
        <View style={styles.vibeGrid}>
          {VIBES.map((v) => {
            const active = vibe === v.id;
            return (
              <TouchableOpacity
                key={v.id}
                onPress={() => setVibe(v.id)}
                style={[styles.vibeChip, active && styles.vibeChipActive]}
              >
                <Text style={styles.vibeEmoji}>{v.emoji}</Text>
                <Text style={[styles.vibeText, active && styles.vibeTextActive]}>
                  {v.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={styles.twoCol}>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>Budget ({homeCurrency}, Optional)</Text>
            <TextInput
              value={budget}
              onChangeText={setBudget}
              keyboardType="numeric"
              placeholder="Optional"
              placeholderTextColor={colors.inkSoft}
              style={styles.input}
            />
          </View>
          {FEATURE_FLAGS.CLOUD_COLLAB_ENABLED && (
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>Co-Travelers (Optional)</Text>
              <TextInput
                value={coTraveler}
                onChangeText={setCoTraveler}
                placeholder="Names or emails"
                placeholderTextColor={colors.inkSoft}
                autoCapitalize="none"
                style={styles.input}
              />
            </View>
          )}
        </View>
      </View>

      {/* Travel Details Section: Flight OR Train / Bus / Ferry / Car / Road Trip */}
      <View style={styles.formCard}>
        <TouchableOpacity
          onPress={() => setShowFlightSection(!showFlightSection)}
          style={styles.accordionHead}
          activeOpacity={0.8}
        >
          <View style={{ flex: 1 }}>
            <Text style={styles.sectionHead}>🧭 How are you getting there? (Optional)</Text>
            <Text style={styles.sectionSub}>
              Log a flight, train/bus/ferry, rental car, or own-car road trip — add whatever you know
            </Text>
          </View>
          <Text style={styles.chevron}>{showFlightSection ? '▲' : '▼'}</Text>
        </TouchableOpacity>

        {showFlightSection && (
          <View style={{ gap: 12 }}>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity
                onPress={() => setTravelTab('flight')}
                style={[
                  styles.presetChip,
                  { flex: 1, alignItems: 'center' },
                  travelTab === 'flight' && styles.presetChipActive,
                ]}
                activeOpacity={0.85}
              >
                <Text
                  style={[
                    styles.presetText,
                    travelTab === 'flight' && { color: '#FFFFFF' },
                  ]}
                >
                  ✈️ Flight
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setTravelTab('transport')}
                style={[
                  styles.presetChip,
                  { flex: 1, alignItems: 'center' },
                  travelTab === 'transport' && styles.presetChipActive,
                ]}
                activeOpacity={0.85}
              >
                <Text
                  style={[
                    styles.presetText,
                    travelTab === 'transport' && { color: '#FFFFFF' },
                  ]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.8}
                >
                  🚆 Rail / Bus / Car / Ferry
                </Text>
              </TouchableOpacity>
            </View>

            {travelTab === 'flight' ? (
              <ManualFlightFields
                draft={flightDraft}
                onChange={setFlightDraft}
                onDestinationAirportPicked={handleDestinationAirportPicked}
                distanceUnit={distanceUnit}
                homeCurrency={homeCurrency}
              />
            ) : (
              <TransportFormFields
                draft={transportDraft}
                onChange={(patch) =>
                  setTransportDraft((prev) => ({ ...prev, ...patch }))
                }
                distanceUnit={distanceUnit}
                homeCurrency={homeCurrency}
              />
            )}
          </View>
        )}
      </View>

      {/* Optional Hotel / Stay Section */}
      <View style={styles.formCard}>
        <TouchableOpacity
          onPress={() => setShowStaySection(!showStaySection)}
          style={styles.accordionHead}
          activeOpacity={0.8}
        >
          <View style={{ flex: 1 }}>
            <Text style={styles.sectionHead}>🏨 Hotel / Stay (Optional)</Text>
            <Text style={styles.sectionSub}>
              Add where you stayed, confirmation #, or points used
            </Text>
          </View>
          <Text style={styles.chevron}>{showStaySection ? '▲' : '▼'}</Text>
        </TouchableOpacity>

        {showStaySection && (
          <View style={{ gap: 8 }}>
            <TextInput
              value={stayName}
              onChangeText={setStayName}
              placeholder="Hotel, Airbnb, or Resort name"
              placeholderTextColor={colors.inkSoft}
              style={styles.input}
            />
            <View style={styles.presetRow}>
              {STAY_TYPES.map((st) => {
                const active = stayType === st.id;
                return (
                  <TouchableOpacity
                    key={st.id}
                    onPress={() => setStayType(st.id)}
                    style={[styles.presetChip, active && styles.presetChipActive]}
                  >
                    <Text style={[styles.presetText, active && { color: '#FFFFFF' }]}>
                      {st.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <View style={styles.twoCol}>
              <TextInput
                value={stayConf}
                onChangeText={setStayConf}
                placeholder="Confirmation # (opt)"
                placeholderTextColor={colors.inkSoft}
                autoCapitalize="characters"
                style={[styles.input, { flex: 1 }]}
              />
              <TextInput
                value={stayAddress}
                onChangeText={setStayAddress}
                placeholder="Neighborhood / address"
                placeholderTextColor={colors.inkSoft}
                style={[styles.input, { flex: 1.3 }]}
              />
            </View>
            <View style={styles.twoCol}>
              <TextInput
                value={stayCost}
                onChangeText={setStayCost}
                placeholder="Cash cost (opt)"
                placeholderTextColor={colors.inkSoft}
                keyboardType="decimal-pad"
                style={[styles.input, { flex: 1 }]}
              />
              <TextInput
                value={stayCurrency}
                onChangeText={(v) =>
                  setStayCurrency(v.toUpperCase().replace(/[^A-Z ]/g, '').slice(0, 12))
                }
                placeholder={homeCurrency || 'USD'}
                placeholderTextColor={colors.inkSoft}
                autoCapitalize="characters"
                style={[styles.input, { width: 78, textAlign: 'center' }]}
              />
              <TextInput
                value={stayPoints}
                onChangeText={setStayPoints}
                placeholder="Points (opt)"
                placeholderTextColor={colors.inkSoft}
                keyboardType="numeric"
                style={[styles.input, { flex: 1 }]}
              />
            </View>
            <CurrencySuggestionsBar
              value={stayCurrency}
              onSelect={setStayCurrency}
              homeCurrency={homeCurrency}
            />
          </View>
        )}
      </View>

      {/* Optional Trip Notes / Memory */}
      <View style={styles.formCard}>
        <Text style={styles.sectionHead}>📝 Notes or Favorite Memory (Optional)</Text>
        <TextInput
          value={tripNote}
          onChangeText={setTripNote}
          placeholder="Anything else you remember — restaurants, people, highlights..."
          placeholderTextColor={colors.inkSoft}
          multiline
          numberOfLines={3}
          style={[styles.input, { height: 74, textAlignVertical: 'top' }]}
        />
      </View>

      </ScrollView>
      {(() => {
        const canSave = Boolean(
          destination.trim() ||
            title.trim() ||
            flightDraft.destInput.trim() ||
            transportDraft.destination.trim() ||
            flightDraft.flightNumber.trim()
        );
        return (
          <View style={styles.stickyFooter}>
            <TouchableOpacity
              onPress={handleCreate}
              style={[styles.createBtn, !canSave && { opacity: 0.48 }]}
              activeOpacity={0.9}
            >
              <Text style={styles.createBtnText}>Save Trip</Text>
            </TouchableOpacity>
          </View>
        );
      })()}
    </View>
  );
};

const createStyles = (COLORS: ThemeColors, SHADOWS: ThemeShadows) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: COLORS.canvas },
    content: { padding: 14, paddingBottom: 22, gap: 10 },
    stickyFooter: {
      paddingHorizontal: 16,
      paddingTop: 9,
      paddingBottom: 12,
      backgroundColor: COLORS.canvas,
      borderTopWidth: 1,
      borderTopColor: COLORS.borderSoft,
    },
    topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    backBtn: {
      backgroundColor: COLORS.card,
      borderWidth: 1,
      borderColor: COLORS.border,
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 99,
    },
    backBtnText: { fontSize: 12, fontWeight: '800', color: COLORS.ink },
    headerTitle: { fontSize: 16, fontWeight: '900', color: COLORS.ink, flex: 1, textAlign: 'center' },

    previewCard: {
      borderRadius: 22,
      overflow: 'hidden',
      borderWidth: 1.5,
      borderColor: COLORS.coralBorder,
      position: 'relative',
      ...SHADOWS.card,
    },
    previewScrim: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      paddingHorizontal: 14,
      paddingTop: 18,
      paddingBottom: 10,
    },
    previewLabel: { fontSize: 9, fontWeight: '900', color: '#FDE68A', letterSpacing: 0.8 },
    previewTitle: { fontSize: 15, fontWeight: '900', color: '#FFFFFF' },

    scanShortcut: {
      borderRadius: 20,
      padding: 15,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      ...SHADOWS.card,
    },
    scanTitle: { fontSize: 13, fontWeight: '900', color: '#FFFFFF' },
    scanSub: { fontSize: 11, color: '#FFEDD5', marginTop: 2, lineHeight: 15 },
    scanArrow: { fontSize: 18, fontWeight: '900', color: '#FFFFFF' },

    formCard: {
      backgroundColor: COLORS.card,
      borderRadius: 22,
      borderWidth: 1,
      borderColor: COLORS.border,
      padding: 18,
      gap: 10,
    },
    accordionHead: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    },
    sectionHead: { fontSize: 14, fontWeight: '900', color: COLORS.ink },
    sectionSub: { fontSize: 11, color: COLORS.inkMuted, marginTop: 2, lineHeight: 16 },
    chevron: { fontSize: 12, fontWeight: '900', color: COLORS.inkMuted },
    label: { fontSize: 11, fontWeight: '800', color: COLORS.inkMuted, marginTop: 2 },
    input: {
      backgroundColor: COLORS.canvas,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: COLORS.border,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 13,
      color: COLORS.ink,
      fontWeight: '600',
    },
    presetRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    presetChip: {
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 99,
      backgroundColor: COLORS.canvas,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    presetChipActive: { backgroundColor: COLORS.coral, borderColor: COLORS.coral },
    presetText: { fontSize: 12, fontWeight: '800', color: COLORS.inkMuted },
    presetTextActive: { color: '#FFFFFF' },
    vibeGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    vibeChip: {
      width: '30.5%',
      backgroundColor: COLORS.canvas,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 14,
      paddingVertical: 10,
      paddingHorizontal: 6,
      alignItems: 'center',
      gap: 3,
    },
    vibeChipActive: { backgroundColor: COLORS.coralSoft, borderColor: COLORS.coral, borderWidth: 2 },
    vibeEmoji: { fontSize: 18 },
    vibeText: { fontSize: 11, fontWeight: '700', color: COLORS.inkMuted },
    vibeTextActive: { color: COLORS.coralDark, fontWeight: '900' },
    twoCol: { flexDirection: 'row', gap: 10 },
    createBtn: {
      backgroundColor: COLORS.navy,
      paddingVertical: 16,
      paddingHorizontal: 20,
      borderRadius: 18,
      alignItems: 'center',
      justifyContent: 'center',
      ...SHADOWS.card,
    },
    createBtnText: { color: '#FFFFFF', fontWeight: '900', fontSize: 15 },
  });
