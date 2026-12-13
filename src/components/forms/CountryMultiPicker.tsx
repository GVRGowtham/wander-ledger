import React, { useMemo, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useTheme, useThemedStyles } from '../../context/ThemeContext';
import {
  CountryInfo,
  lookupCountryByCode,
  searchWorldCountries,
} from '../../db/airportsData';
import { ThemeColors } from '../../theme/tokens';

interface CountryMultiPickerProps {
  selectedCodes: string[];
  onChange: (codes: string[]) => void;
  autoDetected?: boolean;
  label?: string;
}

/**
 * Inline searchable multi-country selector over all 249 ISO-3166 countries.
 * Works cleanly inside both ScrollViews (New Trip) and BottomSheetModals (Edit Trip)
 * without nested-Modal issues on Android/iOS.
 */
export const CountryMultiPicker: React.FC<CountryMultiPickerProps> = ({
  selectedCodes,
  onChange,
  autoDetected = false,
  label = 'Countries',
}) => {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  const selectedCountries = useMemo<CountryInfo[]>(() => {
    const out: CountryInfo[] = [];
    const seen = new Set<string>();
    for (const code of selectedCodes) {
      const info = lookupCountryByCode(code);
      if (info && !seen.has(info.code)) {
        seen.add(info.code);
        out.push(info);
      }
    }
    return out;
  }, [selectedCodes]);

  const selectedSet = useMemo(
    () => new Set(selectedCountries.map((c) => c.code)),
    [selectedCountries]
  );

  const searchResults = useMemo(
    () => searchWorldCountries(query, query.trim() ? 30 : 18),
    [query]
  );

  const toggleCountry = (code: string) => {
    if (selectedSet.has(code)) {
      onChange(selectedCountries.filter((c) => c.code !== code).map((c) => c.code));
    } else {
      onChange([...selectedCountries.map((c) => c.code), code]);
    }
  };

  const removeCountry = (code: string) => {
    onChange(selectedCountries.filter((c) => c.code !== code).map((c) => c.code));
  };

  const isEmpty = selectedCountries.length === 0;

  return (
    <View style={styles.wrap}>
      <View style={styles.headerRow}>
        <Text style={styles.label}>{label}</Text>
        {isEmpty ? (
          <Text style={styles.statusHintPlain}>Optional · pick 1 or more</Text>
        ) : autoDetected ? (
          <View style={styles.statusPillAuto}>
            <Text style={styles.statusTextAuto}>Auto-detected</Text>
          </View>
        ) : (
          <View style={styles.statusPillManual}>
            <Text style={styles.statusTextManual}>
              {selectedCountries.length}{' '}
              {selectedCountries.length === 1 ? 'country' : 'countries'}
            </Text>
          </View>
        )}
      </View>

      <View style={styles.chipsWrap}>
        {selectedCountries.map((c) => (
          <TouchableOpacity
            key={c.code}
            onPress={() => removeCountry(c.code)}
            style={styles.selectedChip}
            activeOpacity={0.8}
          >
            <Text style={styles.chipFlag}>{c.flag}</Text>
            <Text style={styles.selectedChipText} numberOfLines={1}>
              {c.name}
            </Text>
            <Text style={styles.removeMark}>×</Text>
          </TouchableOpacity>
        ))}

        <TouchableOpacity
          onPress={() => setOpen((prev) => !prev)}
          style={[
            styles.addBtn,
            isEmpty && !open && styles.addBtnWarn,
            open && styles.addBtnOpen,
          ]}
          activeOpacity={0.85}
        >
          <Text
            style={[
              styles.addBtnText,
              isEmpty && !open && styles.addBtnTextWarn,
              open && styles.addBtnTextOpen,
            ]}
          >
            {open
              ? '✓ Done'
              : isEmpty
                ? '🌍 Select Country'
                : '+ Add Country'}
          </Text>
        </TouchableOpacity>
      </View>

      {open && (
        <View style={styles.drawer}>
          <View style={styles.searchRow}>
            <Text style={styles.searchIcon}>🔍</Text>
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Search 249 countries (India, Japan, UK...)"
              placeholderTextColor={colors.inkSoft}
              autoCorrect={false}
              style={styles.searchInput}
            />
            {query.length > 0 && (
              <TouchableOpacity
                onPress={() => setQuery('')}
                style={styles.clearBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Text style={styles.clearBtnText}>✕</Text>
              </TouchableOpacity>
            )}
          </View>

          <View style={styles.drawerMetaRow}>
            <Text style={styles.drawerHint}>
              {query.trim()
                ? `${searchResults.length} matching`
                : 'Popular destinations · tap to toggle multiple'}
            </Text>
            {selectedCountries.length > 1 && (
              <TouchableOpacity onPress={() => onChange([])}>
                <Text style={styles.clearAllText}>Clear all</Text>
              </TouchableOpacity>
            )}
          </View>

          <ScrollView
            style={styles.listScroll}
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator
          >
            {searchResults.length === 0 ? (
              <Text style={styles.emptySearch}>
                No country matched "{query.trim()}". Try another spelling or ISO code.
              </Text>
            ) : (
              searchResults.map((c) => {
                const active = selectedSet.has(c.code);
                return (
                  <TouchableOpacity
                    key={c.code}
                    onPress={() => toggleCountry(c.code)}
                    style={[styles.countryRow, active && styles.countryRowActive]}
                    activeOpacity={0.78}
                  >
                    <Text style={styles.rowFlag}>{c.flag}</Text>
                    <Text
                      style={[styles.rowName, active && styles.rowNameActive]}
                      numberOfLines={1}
                    >
                      {c.name}
                    </Text>
                    <Text style={styles.rowCode}>{c.code}</Text>
                    <View style={[styles.checkBox, active && styles.checkBoxActive]}>
                      {active ? <Text style={styles.checkMark}>✓</Text> : null}
                    </View>
                  </TouchableOpacity>
                );
              })
            )}
          </ScrollView>
        </View>
      )}
    </View>
  );
};

const createStyles = (COLORS: ThemeColors) =>
  StyleSheet.create({
    wrap: {
      marginTop: 10,
      marginBottom: 4,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 6,
      gap: 8,
    },
    label: {
      fontSize: 12,
      fontWeight: '700',
      color: COLORS.inkMuted,
    },
    statusPillAuto: {
      backgroundColor: COLORS.surfaceMuted,
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    statusTextAuto: {
      fontSize: 10,
      fontWeight: '700',
      color: COLORS.indigo,
    },
    statusPillManual: {
      backgroundColor: COLORS.surfaceMuted,
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    statusTextManual: {
      fontSize: 10,
      fontWeight: '700',
      color: COLORS.inkMuted,
    },
    statusHintPlain: {
      fontSize: 11,
      fontWeight: '600',
      color: COLORS.inkSoft,
    },
    statusPillWarn: {
      backgroundColor: COLORS.coralSoft,
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderWidth: 1,
      borderColor: COLORS.coralBorder,
    },
    statusTextWarn: {
      fontSize: 10,
      fontWeight: '800',
      color: COLORS.coralDark,
    },
    chipsWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      alignItems: 'center',
    },
    selectedChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: COLORS.cardWarm,
      borderWidth: 1,
      borderColor: COLORS.indigo,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 6,
      maxWidth: '100%',
    },
    chipFlag: {
      fontSize: 14,
      includeFontPadding: false,
    },
    selectedChipText: {
      fontSize: 12,
      fontWeight: '700',
      color: COLORS.ink,
      includeFontPadding: false,
      flexShrink: 1,
    },
    removeMark: {
      fontSize: 14,
      fontWeight: '800',
      color: COLORS.inkMuted,
      marginLeft: 2,
      includeFontPadding: false,
    },
    addBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: COLORS.surfaceMuted,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 999,
      paddingHorizontal: 11,
      paddingVertical: 6,
    },
    addBtnWarn: {
      backgroundColor: COLORS.coralSoft,
      borderColor: COLORS.coralBorder,
    },
    addBtnOpen: {
      backgroundColor: COLORS.indigo,
      borderColor: COLORS.indigo,
    },
    addBtnText: {
      fontSize: 12,
      fontWeight: '800',
      color: COLORS.ink,
      includeFontPadding: false,
    },
    addBtnTextWarn: {
      color: COLORS.coralDark,
    },
    addBtnTextOpen: {
      color: '#FFFFFF',
    },
    drawer: {
      marginTop: 8,
      backgroundColor: COLORS.card,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 14,
      padding: 10,
      gap: 8,
    },
    searchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: COLORS.cardWarm,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 10,
      paddingHorizontal: 10,
      gap: 6,
    },
    searchIcon: {
      fontSize: 13,
      includeFontPadding: false,
    },
    searchInput: {
      flex: 1,
      paddingVertical: 8,
      fontSize: 13,
      fontWeight: '600',
      color: COLORS.ink,
    },
    clearBtn: {
      padding: 4,
    },
    clearBtnText: {
      fontSize: 12,
      fontWeight: '800',
      color: COLORS.inkSoft,
    },
    drawerMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 2,
    },
    drawerHint: {
      fontSize: 11,
      fontWeight: '600',
      color: COLORS.inkSoft,
    },
    clearAllText: {
      fontSize: 11,
      fontWeight: '800',
      color: COLORS.coral,
    },
    listScroll: {
      maxHeight: 210,
    },
    emptySearch: {
      fontSize: 12,
      color: COLORS.inkMuted,
      textAlign: 'center',
      paddingVertical: 14,
    },
    countryRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 8,
      paddingVertical: 8,
      borderRadius: 10,
    },
    countryRowActive: {
      backgroundColor: COLORS.surfaceMuted,
    },
    rowFlag: {
      fontSize: 17,
      includeFontPadding: false,
    },
    rowName: {
      flex: 1,
      fontSize: 13,
      fontWeight: '600',
      color: COLORS.ink,
    },
    rowNameActive: {
      fontWeight: '800',
      color: COLORS.indigo,
    },
    rowCode: {
      fontSize: 11,
      fontWeight: '700',
      color: COLORS.inkSoft,
    },
    checkBox: {
      width: 20,
      height: 20,
      borderRadius: 6,
      borderWidth: 1.5,
      borderColor: COLORS.border,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: COLORS.card,
    },
    checkBoxActive: {
      borderColor: COLORS.indigo,
      backgroundColor: COLORS.indigo,
    },
    checkMark: {
      fontSize: 12,
      fontWeight: '900',
      color: '#FFFFFF',
      includeFontPadding: false,
    },
  });
