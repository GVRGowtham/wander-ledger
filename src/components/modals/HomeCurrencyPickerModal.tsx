import React, { useMemo, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { useTheme, useThemedStyles } from '../../context/ThemeContext';
import {
  CURRENCY_BY_CODE,
  CURRENCY_DIRECTORY,
} from '../../services/currencyDirectory';
import { ThemeColors } from '../../theme/tokens';
import { DistanceUnit } from '../../types/models';
import { BottomSheetModal } from '../layout/BottomSheetModal';

export const POPULAR_HOME_CURRENCIES = ['USD', 'INR', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'SGD'];

const REGION_TO_CURRENCY: Record<string, string> = {
  IN: 'INR',
  US: 'USD',
  GB: 'GBP',
  UK: 'GBP',
  JP: 'JPY',
  AU: 'AUD',
  CA: 'CAD',
  SG: 'SGD',
  CH: 'CHF',
  AE: 'AED',
  TH: 'THB',
  MY: 'MYR',
  NZ: 'NZD',
  KR: 'KRW',
  HK: 'HKD',
  CN: 'CNY',
  ID: 'IDR',
  VN: 'VND',
  PH: 'PHP',
  DE: 'EUR',
  FR: 'EUR',
  IT: 'EUR',
  ES: 'EUR',
  NL: 'EUR',
  AT: 'EUR',
  BE: 'EUR',
  IE: 'EUR',
  PT: 'EUR',
  GR: 'EUR',
  FI: 'EUR',
  SE: 'SEK',
  NO: 'NOK',
  DK: 'DKK',
  PL: 'PLN',
  CZ: 'CZK',
  BR: 'BRL',
  MX: 'MXN',
  ZA: 'ZAR',
  TR: 'TRY',
  SA: 'SAR',
  QA: 'QAR',
};

const TZ_PREFIX_TO_REGION: Array<[string, string]> = [
  ['Asia/Kolkata', 'IN'],
  ['Asia/Calcutta', 'IN'],
  ['Asia/Tokyo', 'JP'],
  ['Asia/Singapore', 'SG'],
  ['Asia/Dubai', 'AE'],
  ['Europe/London', 'GB'],
  ['Europe/Zurich', 'CH'],
  ['Europe/Paris', 'FR'],
  ['Europe/Berlin', 'DE'],
  ['Europe/Rome', 'IT'],
  ['Australia/', 'AU'],
  ['America/Toronto', 'CA'],
  ['America/Vancouver', 'CA'],
  ['America/', 'US'],
];

/**
 * Best-effort offline device locale/timezone detection for sensible first-launch defaults
 * (user can always tap any of the 44 currencies or km/mi before continuing).
 */
export function detectLocaleDefaultPreferences(): {
  homeCurrency: string;
  distanceUnit: DistanceUnit;
} {
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions();
    const locale = resolved.locale || '';
    const tz = resolved.timeZone || '';

    let region = '';
    const regionMatch = locale.match(/[-_]([A-Z]{2})\b/i);
    if (regionMatch) {
      region = regionMatch[1].toUpperCase();
    }
    if (!region && tz) {
      for (const [prefix, reg] of TZ_PREFIX_TO_REGION) {
        if (tz.startsWith(prefix)) {
          region = reg;
          break;
        }
      }
    }
    const homeCurrency =
      (region && REGION_TO_CURRENCY[region] && CURRENCY_BY_CODE[REGION_TO_CURRENCY[region]]
        ? REGION_TO_CURRENCY[region]
        : 'USD');
    const distanceUnit: DistanceUnit =
      region === 'US' || region === 'GB' || region === 'UK' ? 'mi' : 'km';

    return { homeCurrency, distanceUnit };
  } catch {
    return { homeCurrency: 'USD', distanceUnit: 'km' };
  }
}

interface Props {
  visible: boolean;
  selectedCurrency: string;
  onSelect: (code: string) => void;
  onClose: () => void;
}

export const HomeCurrencyPickerModal: React.FC<Props> = ({
  visible,
  selectedCurrency,
  onSelect,
  onClose,
}) => {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return CURRENCY_DIRECTORY;
    return CURRENCY_DIRECTORY.filter(
      (c) =>
        c.code.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.keywords.toLowerCase().includes(q)
    );
  }, [query]);

  const handlePick = (code: string) => {
    Haptics.selectionAsync().catch(() => {});
    onSelect(code);
    setQuery('');
    onClose();
  };

  return (
    <BottomSheetModal
      visible={visible}
      title="💱 Choose Home Currency (44)"
      onClose={() => {
        setQuery('');
        onClose();
      }}
    >
      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder="Search by code, name, or country (e.g. INR, Swiss, Yen)..."
        placeholderTextColor={colors.inkSoft}
        style={styles.searchInput}
        autoCorrect={false}
      />

      {!query.trim() && (
        <View style={styles.popularWrap}>
          {POPULAR_HOME_CURRENCIES.map((code) => {
            const info = CURRENCY_BY_CODE[code];
            const active = selectedCurrency.toUpperCase() === code;
            return (
              <TouchableOpacity
                key={code}
                onPress={() => handlePick(code)}
                style={[styles.popularChip, active && styles.popularChipActive]}
                activeOpacity={0.82}
              >
                <Text style={[styles.popularText, active && styles.popularTextActive]}>
                  {info?.flag || '💱'} {code}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      )}

      <ScrollView
        style={styles.list}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {filtered.map((c) => {
          const active = selectedCurrency.toUpperCase() === c.code;
          return (
            <TouchableOpacity
              key={c.code}
              onPress={() => handlePick(c.code)}
              style={[styles.row, active && styles.rowActive]}
              activeOpacity={0.82}
            >
              <Text style={styles.flag}>{c.flag}</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.code}>
                  {c.code} {active ? '✓' : ''}
                </Text>
                <Text style={styles.name} numberOfLines={1}>
                  {c.name}
                </Text>
              </View>
              <Text style={styles.symbol}>{c.symbol}</Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </BottomSheetModal>
  );
};

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    searchInput: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 13.5,
      fontWeight: '600',
      color: colors.ink,
      marginBottom: 10,
    },
    popularWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
      marginBottom: 10,
    },
    popularChip: {
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 10,
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1,
      borderColor: colors.border,
    },
    popularChipActive: {
      backgroundColor: colors.coral,
      borderColor: colors.coral,
    },
    popularText: {
      fontSize: 12,
      fontWeight: '800',
      color: colors.ink,
    },
    popularTextActive: {
      color: '#FFFFFF',
    },
    list: {
      maxHeight: 340,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 10,
      paddingHorizontal: 10,
      borderRadius: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    rowActive: {
      backgroundColor: colors.coralSoft,
    },
    flag: {
      fontSize: 20,
    },
    code: {
      fontSize: 13.5,
      fontWeight: '900',
      color: colors.ink,
    },
    name: {
      fontSize: 11.5,
      fontWeight: '600',
      color: colors.inkMuted,
    },
    symbol: {
      fontSize: 14,
      fontWeight: '900',
      color: colors.coralDark,
    },
  });
