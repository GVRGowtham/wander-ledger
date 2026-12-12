import React from 'react';
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useApp } from '../../context/AppContext';
import { useTheme, useThemedStyles } from '../../context/ThemeContext';
import { formatTimeHmInput } from '../../services/timeInputUtils';
import { ThemeColors, TRANSPORT_MODE_META } from '../../theme/tokens';
import { DistanceUnit, TransportMode } from '../../types/models';
import { CurrencySuggestionsBar } from './CurrencyField';
import { DatePickerField } from './DatePickerField';
import { PaymentMethodPicker } from './PaymentMethodPicker';

export function splitTransportDateTime(iso?: string): { date: string; timeHm: string } {
  const clean = (iso || '').trim();
  if (!clean) return { date: '', timeHm: '' };
  const date = clean.slice(0, 10);
  const rawHm = clean.length >= 16 && clean[10] === 'T' ? clean.slice(11, 16) : '';
  const timeHm = /^\d{2}:\d{2}$/.test(rawHm) && rawHm !== '00:00' ? rawHm : '';
  return { date, timeHm };
}

export function combineTransportDateTime(dateYmd?: string, timeHm?: string): string {
  const d = (dateYmd || '').trim().slice(0, 10);
  if (!d) return '';
  const hm = (timeHm || '').trim();
  if (/^\d{2}:\d{2}$/.test(hm)) {
    return `${d}T${hm}`;
  }
  return d;
}

export interface TransportDraft {
  mode: TransportMode;
  title: string;
  operatorName: string;
  origin: string;
  destination: string;
  startDate: string;
  endDate: string;
  startTimeHm?: string;
  endTimeHm?: string;
  referenceCode: string;
  seatOrVehicle: string;
  platformOrGate?: string;
  boardingPoint?: string;
  dropPoint?: string;
  odometerStart?: string;
  odometerEnd?: string;
  fuelLiters?: string;
  distanceInput: string;
  costAmount: string;
  currency: string;
  payLater?: boolean;
  paymentMethod?: string;
  notes: string;
}

interface Props {
  draft: TransportDraft;
  onChange: (patch: Partial<TransportDraft>) => void;
  distanceUnit: DistanceUnit;
  tripCurrencies?: string[];
  homeCurrency?: string;
}

const MODES: TransportMode[] = ['train', 'bus', 'ferry', 'rental_car', 'own_car'];

export const TransportFormFields: React.FC<Props> = ({
  draft,
  onChange,
  distanceUnit,
  tripCurrencies = [],
  homeCurrency,
}) => {
  const { customPaymentMethods, addCustomPaymentMethod, removeCustomPaymentMethod } = useApp();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const isCar = draft.mode === 'rental_car' || draft.mode === 'own_car';
  const isOwnCar = draft.mode === 'own_car';
  const isPublicTransit = draft.mode === 'train' || draft.mode === 'bus' || draft.mode === 'ferry';

  const handleOdometerChange = (field: 'odometerStart' | 'odometerEnd', val: string) => {
    const nextStart = field === 'odometerStart' ? val : (draft.odometerStart || '');
    const nextEnd = field === 'odometerEnd' ? val : (draft.odometerEnd || '');
    const sNum = parseFloat(nextStart);
    const eNum = parseFloat(nextEnd);
    const patch: Partial<TransportDraft> = { [field]: val };
    if (Number.isFinite(sNum) && Number.isFinite(eNum) && eNum > sNum) {
      patch.distanceInput = String(Math.round((eNum - sNum) * 10) / 10);
    }
    onChange(patch);
  };

  return (
    <View style={styles.wrap}>
      <Text style={styles.label}>TRAVEL MODE</Text>
      <View style={styles.modeWrap}>
        {MODES.map((m) => {
          const meta = TRANSPORT_MODE_META[m];
          const active = draft.mode === m;
          return (
            <TouchableOpacity
              key={m}
              onPress={() => onChange({ mode: m })}
              style={[
                styles.modeChip,
                active && { backgroundColor: meta.color, borderColor: meta.color },
              ]}
              activeOpacity={0.8}
            >
              <Text style={[styles.modeChipText, active && { color: '#FFFFFF' }]}>
                {meta.emoji} {meta.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>{isCar ? 'START / PICKUP CITY' : 'FROM (STATION / CITY)'}</Text>
          <TextInput
            value={draft.origin}
            onChangeText={(v) => onChange({ origin: v })}
            placeholder={isCar ? 'e.g. Bengaluru' : 'e.g. Zurich HB'}
            placeholderTextColor={colors.inkSoft}
            style={styles.input}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>{isCar ? 'DESTINATION CITY' : 'TO (STATION / CITY)'}</Text>
          <TextInput
            value={draft.destination}
            onChangeText={(v) => onChange({ destination: v })}
            placeholder={isCar ? 'e.g. Coorg' : 'e.g. Lucerne'}
            placeholderTextColor={colors.inkSoft}
            style={styles.input}
          />
        </View>
      </View>

      <Text style={styles.label}>
        {isOwnCar
          ? 'ROAD TRIP / CAR NAME'
          : draft.mode === 'rental_car'
          ? 'RENTAL COMPANY & CAR'
          : 'TRAIN / OPERATOR NAME'}
      </Text>
      <TextInput
        value={draft.title}
        onChangeText={(v) => onChange({ title: v })}
        placeholder={
          isOwnCar
            ? 'e.g. Road Trip in Honda City'
            : draft.mode === 'rental_car'
            ? 'e.g. Sixt VW Golf'
            : 'e.g. SBB InterCity 8 / Vande Bharat'
        }
        placeholderTextColor={colors.inkSoft}
        style={styles.input}
      />

      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <DatePickerField
            label="Start Date"
            value={draft.startDate}
            onChange={(v) => onChange({ startDate: v })}
            placeholder="Pick date"
            compact
          />
        </View>
        <View style={{ flex: 1 }}>
          <DatePickerField
            label={isCar ? 'Return / End Date' : 'Arrival Date (Opt.)'}
            value={draft.endDate}
            onChange={(v) => onChange({ endDate: v })}
            placeholder="Pick date"
            compact
          />
        </View>
      </View>

      {isPublicTransit && (
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>DEP TIME (OPT.)</Text>
            <TextInput
              value={draft.startTimeHm || ''}
              onChangeText={(v) =>
                onChange({ startTimeHm: formatTimeHmInput(v, draft.startTimeHm || '') })
              }
              placeholder="08:30"
              placeholderTextColor={colors.inkSoft}
              keyboardType="number-pad"
              maxLength={5}
              style={styles.input}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>ARR TIME (OPT.)</Text>
            <TextInput
              value={draft.endTimeHm || ''}
              onChangeText={(v) =>
                onChange({ endTimeHm: formatTimeHmInput(v, draft.endTimeHm || '') })
              }
              placeholder="11:15"
              placeholderTextColor={colors.inkSoft}
              keyboardType="number-pad"
              maxLength={5}
              style={styles.input}
            />
          </View>
        </View>
      )}

      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>
            EST. DISTANCE ({distanceUnit.toUpperCase()}, OPT.)
          </Text>
          <TextInput
            value={draft.distanceInput}
            onChangeText={(v) => onChange({ distanceInput: v })}
            placeholder={distanceUnit === 'mi' ? 'e.g. 160' : 'e.g. 260'}
            keyboardType="numeric"
            placeholderTextColor={colors.inkSoft}
            style={styles.input}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>{isCar ? 'VEHICLE / PLATE (OPT.)' : 'COACH / SEAT (OPT.)'}</Text>
          <TextInput
            value={draft.seatOrVehicle}
            onChangeText={(v) => onChange({ seatOrVehicle: v })}
            placeholder={isCar ? 'e.g. SUV / Automatic' : 'e.g. B4 • 32'}
            placeholderTextColor={colors.inkSoft}
            style={styles.input}
          />
        </View>
      </View>

      {isPublicTransit && (
        <>
          <View style={styles.row}>
            <View style={{ flex: 0.9 }}>
              <Text style={styles.label}>
                {draft.mode === 'bus' ? 'BAY / STAND (OPT.)' : 'PLATFORM / GATE (OPT.)'}
              </Text>
              <TextInput
                value={draft.platformOrGate || ''}
                onChangeText={(v) => onChange({ platformOrGate: v })}
                placeholder={draft.mode === 'bus' ? 'e.g. Bay 12' : 'e.g. Platform 7'}
                placeholderTextColor={colors.inkSoft}
                style={styles.input}
              />
            </View>
            <View style={{ flex: 1.1 }}>
              <Text style={styles.label}>BOARDING POINT (OPT.)</Text>
              <TextInput
                value={draft.boardingPoint || ''}
                onChangeText={(v) => onChange({ boardingPoint: v })}
                placeholder={draft.mode === 'bus' ? 'e.g. Silk Board Gate 2' : 'e.g. Zurich HB'}
                placeholderTextColor={colors.inkSoft}
                style={styles.input}
              />
            </View>
          </View>
          <View>
            <Text style={styles.label}>DROP / ARRIVAL POINT (OPT.)</Text>
            <TextInput
              value={draft.dropPoint || ''}
              onChangeText={(v) => onChange({ dropPoint: v })}
              placeholder={draft.mode === 'bus' ? 'e.g. Madikeri Private Stand' : 'e.g. Luzern Bahnhof'}
              placeholderTextColor={colors.inkSoft}
              style={styles.input}
            />
          </View>
        </>
      )}

      {isCar && (
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>ODO START ({distanceUnit.toUpperCase()})</Text>
            <TextInput
              value={draft.odometerStart || ''}
              onChangeText={(v) => handleOdometerChange('odometerStart', v)}
              placeholder="e.g. 24180"
              keyboardType="numeric"
              placeholderTextColor={colors.inkSoft}
              style={styles.input}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>ODO END ({distanceUnit.toUpperCase()})</Text>
            <TextInput
              value={draft.odometerEnd || ''}
              onChangeText={(v) => handleOdometerChange('odometerEnd', v)}
              placeholder="e.g. 24664"
              keyboardType="numeric"
              placeholderTextColor={colors.inkSoft}
              style={styles.input}
            />
          </View>
          <View style={{ flex: 0.85 }}>
            <Text style={styles.label}>
              {distanceUnit === 'mi' ? 'FUEL (GAL, OPT.)' : 'FUEL (L, OPT.)'}
            </Text>
            <TextInput
              value={draft.fuelLiters || ''}
              onChangeText={(v) => onChange({ fuelLiters: v })}
              placeholder={distanceUnit === 'mi' ? 'e.g. 7.5' : 'e.g. 28'}
              keyboardType="decimal-pad"
              placeholderTextColor={colors.inkSoft}
              style={styles.input}
            />
          </View>
        </View>
      )}

      {!isOwnCar && (
        <>
          <View style={styles.row}>
            <View style={{ flex: 1.2 }}>
              <Text style={styles.label}>TICKET / RENTAL COST (OPT.)</Text>
              <TextInput
                value={draft.costAmount}
                onChangeText={(v) => onChange({ costAmount: v })}
                placeholder="e.g. 145"
                keyboardType="decimal-pad"
                placeholderTextColor={colors.inkSoft}
                style={styles.input}
              />
            </View>
            <View style={{ flex: 0.8 }}>
              <Text style={styles.label}>CURRENCY</Text>
              <TextInput
                value={draft.currency}
                onChangeText={(v) =>
                  onChange({ currency: v.toUpperCase().replace(/[^A-Z ]/g, '').slice(0, 12) })
                }
                autoCapitalize="characters"
                placeholder={tripCurrencies[0] || homeCurrency || 'CHF'}
                placeholderTextColor={colors.inkSoft}
                style={styles.input}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>PNR / REF</Text>
              <TextInput
                value={draft.referenceCode}
                onChangeText={(v) => onChange({ referenceCode: v })}
                autoCapitalize="characters"
                placeholder="Optional"
                placeholderTextColor={colors.inkSoft}
                style={styles.input}
              />
            </View>
          </View>
          <CurrencySuggestionsBar
            value={draft.currency}
            onSelect={(code) => onChange({ currency: code })}
            tripCurrencies={tripCurrencies}
            homeCurrency={homeCurrency}
          />
        </>
      )}

      {!isOwnCar &&
        parseFloat(draft.costAmount) > 0 &&
        draft.startDate.trim().slice(0, 10) > new Date().toISOString().slice(0, 10) && (
          <View style={{ gap: 4 }}>
            <Text style={styles.label}>PAYMENT TIMING (FOR FX RATE)</Text>
            <View style={styles.modeWrap}>
              <TouchableOpacity
                onPress={() => onChange({ payLater: false })}
                style={[
                  styles.modeChip,
                  !draft.payLater && { backgroundColor: colors.indigo, borderColor: colors.indigo },
                ]}
                activeOpacity={0.8}
              >
                <Text style={[styles.modeChipText, !draft.payLater && { color: '#FFFFFF' }]}>
                  🔒 Paid now (lock today’s rate)
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => onChange({ payLater: true })}
                style={[
                  styles.modeChip,
                  draft.payLater && { backgroundColor: colors.coral, borderColor: colors.coral },
                ]}
                activeOpacity={0.8}
              >
                <Text style={[styles.modeChipText, draft.payLater && { color: '#FFFFFF' }]}>
                  ⏳ Pay at pickup (live rate)
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

      {parseFloat(draft.costAmount) > 0 && (
        <PaymentMethodPicker
          value={draft.paymentMethod}
          onChange={(pm) => onChange({ paymentMethod: pm })}
          customMethods={customPaymentMethods}
          onAddCustom={addCustomPaymentMethod}
          onRemoveCustom={removeCustomPaymentMethod}
          compact
        />
      )}

      {isOwnCar && (
        <View style={styles.tipBox}>
          <Text style={styles.tipText}>
            ⛽ Tip: After saving, tap "+ ⛽ Log Fuel" right on this card (or scan any petrol / toll bill) to track road-trip fuel spend!
          </Text>
        </View>
      )}
    </View>
  );
};

const createStyles = (COLORS: ThemeColors) =>
  StyleSheet.create({
    wrap: { gap: 10 },
    label: {
      fontSize: 10,
      fontWeight: '800',
      color: COLORS.inkMuted,
      letterSpacing: 0.5,
      marginBottom: 4,
    },
    modeWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      marginBottom: 4,
    },
    modeChip: {
      backgroundColor: COLORS.canvas,
      borderWidth: 1,
      borderColor: COLORS.border,
      paddingHorizontal: 11,
      paddingVertical: 7,
      borderRadius: 99,
    },
    modeChipText: {
      fontSize: 12,
      fontWeight: '800',
      color: COLORS.ink,
    },
    row: {
      flexDirection: 'row',
      gap: 10,
    },
    input: {
      backgroundColor: COLORS.canvas,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 13,
      fontWeight: '700',
      color: COLORS.ink,
    },
    tipBox: {
      backgroundColor: COLORS.amberSoft,
      borderWidth: 1,
      borderColor: COLORS.amberBorder,
      borderRadius: 12,
      padding: 10,
    },
    tipText: {
      fontSize: 11,
      fontWeight: '700',
      color: COLORS.amberText,
      lineHeight: 16,
    },
  });
