import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { useApp } from '../../context/AppContext';
import { useTheme, useThemedStyles } from '../../context/ThemeContext';
import { CURRENCY_BY_CODE, CURRENCY_DIRECTORY } from '../../services/currencyDirectory';
import {
  formatCompactQuickChip,
  getDefaultFxAmountForCurrency,
  getQuickAmountsForCurrency,
} from '../../services/flightTimingUtils';
import { convertCurrency, isLiveEcbCurrency } from '../../services/fxService';
import { formatMoney, ThemeColors } from '../../theme/tokens';
import { BottomSheetModal } from '../layout/BottomSheetModal';

interface FxConverterModalProps {
  visible: boolean;
  onClose: () => void;
  initialFromCurrency?: string;
  initialToCurrency?: string;
  tripCurrencies?: string[];
  onLogExpense?: (payload: { amount: number; currency: string }) => void;
}

function formatFxDateLabel(ymd: string | null): string {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd.slice(0, 10))) return '';
  const [y, m, d] = ymd.slice(0, 10).split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  if (Number.isNaN(dt.getTime())) return ymd;
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

/**
 * Offline Pocket Currency Converter powered by the app's cached 44-currency ECB FX rates.
 * Auto-defaults to [local trip currency] -> [home currency] and offers 1-tap handoff
 * into Quick Add Expense.
 */
export const FxConverterModal: React.FC<FxConverterModalProps> = ({
  visible,
  onClose,
  initialFromCurrency = 'EUR',
  initialToCurrency = 'INR',
  tripCurrencies = [],
  onLogExpense,
}) => {
  const { fxRates, fxSource, fxUpdatedAt, refreshFxRates } = useApp();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const [fromCurrency, setFromCurrency] = useState(initialFromCurrency.toUpperCase());
  const [toCurrency, setToCurrency] = useState(initialToCurrency.toUpperCase());
  const [amountText, setAmountText] = useState(() =>
    getDefaultFxAmountForCurrency(initialFromCurrency)
  );
  const [pickingSlot, setPickingSlot] = useState<'from' | 'to' | null>(null);
  const [searchText, setSearchText] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [refreshStatus, setRefreshStatus] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    const from = (initialFromCurrency || 'EUR').toUpperCase();
    const to = (initialToCurrency || 'INR').toUpperCase();
    setFromCurrency(from);
    setToCurrency(to === from ? (from === 'USD' ? 'EUR' : 'USD') : to);
    setAmountText(getDefaultFxAmountForCurrency(from));
    setPickingSlot(null);
    setSearchText('');
    setRefreshStatus(null);
  }, [visible, initialFromCurrency, initialToCurrency]);

  const handleManualRefresh = async () => {
    if (refreshing) return;
    Haptics.selectionAsync().catch(() => {});
    setRefreshing(true);
    setRefreshStatus(null);
    try {
      const res = await refreshFxRates();
      if (res.ok) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        setRefreshStatus(`Updated ✓`);
      } else {
        setRefreshStatus('Offline — using cached rates');
      }
    } catch {
      setRefreshStatus('Offline — using cached rates');
    } finally {
      setRefreshing(false);
    }
  };

  const bothEcbLive = isLiveEcbCurrency(fromCurrency) && isLiveEcbCurrency(toCurrency);
  const formattedUpdated = formatFxDateLabel(fxUpdatedAt);

  const numericAmount = useMemo(() => {
    const cleaned = amountText.replace(/,/g, '.').replace(/[^0-9.]/g, '');
    const parsed = parseFloat(cleaned);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }, [amountText]);

  const conversion = useMemo(
    () => convertCurrency(numericAmount, fromCurrency, toCurrency, fxRates),
    [numericAmount, fromCurrency, toCurrency, fxRates]
  );

  const unitForward = useMemo(
    () => convertCurrency(1, fromCurrency, toCurrency, fxRates).rate,
    [fromCurrency, toCurrency, fxRates]
  );

  const unitReverse = useMemo(
    () => convertCurrency(1, toCurrency, fromCurrency, fxRates).rate,
    [fromCurrency, toCurrency, fxRates]
  );

  const fromMeta = CURRENCY_BY_CODE[fromCurrency];
  const toMeta = CURRENCY_BY_CODE[toCurrency];

  const quickCurrencies = useMemo(() => {
    const set = new Set<string>();
    for (const c of tripCurrencies) {
      const upper = c.toUpperCase();
      if (CURRENCY_BY_CODE[upper]) set.add(upper);
    }
    for (const c of [initialFromCurrency, initialToCurrency, 'USD', 'EUR', 'GBP', 'INR', 'CHF', 'JPY', 'AED', 'SGD', 'THB']) {
      const upper = (c || '').toUpperCase();
      if (CURRENCY_BY_CODE[upper]) set.add(upper);
    }
    return Array.from(set).slice(0, 10);
  }, [tripCurrencies, initialFromCurrency, initialToCurrency]);

  const filteredDirectory = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return CURRENCY_DIRECTORY;
    return CURRENCY_DIRECTORY.filter(
      (c) =>
        c.code.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.keywords.toLowerCase().includes(q)
    );
  }, [searchText]);

  const handleSwap = () => {
    Haptics.selectionAsync().catch(() => {});
    setFromCurrency(toCurrency);
    setToCurrency(fromCurrency);
  };

  const handlePickCurrency = (code: string) => {
    Haptics.selectionAsync().catch(() => {});
    if (pickingSlot === 'from') {
      if (code === toCurrency) setToCurrency(fromCurrency);
      setFromCurrency(code);
    } else if (pickingSlot === 'to') {
      if (code === fromCurrency) setFromCurrency(toCurrency);
      setToCurrency(code);
    }
    setPickingSlot(null);
    setSearchText('');
  };

  return (
    <BottomSheetModal
      visible={visible}
      title="💱 Currency Converter"
      onClose={onClose}
    >
      {/* Rate Freshness Bar + 1-Tap Manual Refresh */}
      <View style={styles.freshnessBar}>
        <View style={{ flex: 1 }}>
          <View style={styles.freshnessTitleRow}>
            <View
              style={[
                styles.statusDot,
                {
                  backgroundColor:
                    fxSource === 'live' && bothEcbLive
                      ? colors.emerald
                      : colors.amber,
                },
              ]}
            />
            <Text style={styles.freshnessText} numberOfLines={1}>
              {!bothEcbLive
                ? `Reference rate (non-ECB) · offline ready`
                : fxSource === 'live' && formattedUpdated
                  ? `ECB Live · Updated ${formattedUpdated}`
                  : fxSource === 'live'
                    ? 'ECB Live rates · cached offline'
                    : 'Offline bundled rates · tap refresh online'}
            </Text>
          </View>
          {refreshStatus && (
            <Text style={styles.refreshFeedbackText}>{refreshStatus}</Text>
          )}
        </View>
        <TouchableOpacity
          style={styles.refreshBtn}
          onPress={handleManualRefresh}
          disabled={refreshing}
          activeOpacity={0.8}
        >
          {refreshing ? (
            <ActivityIndicator size="small" color={colors.coralDark} />
          ) : (
            <Text style={styles.refreshBtnText}>↻ Refresh</Text>
          )}
        </TouchableOpacity>
      </View>

      {pickingSlot ? (
        <View style={styles.pickerWrap}>
          <View style={styles.pickerTopRow}>
            <Text style={styles.pickerTitle}>
              Pick {pickingSlot === 'from' ? 'Source' : 'Target'} Currency
            </Text>
            <TouchableOpacity onPress={() => setPickingSlot(null)}>
              <Text style={styles.cancelPickText}>Back</Text>
            </TouchableOpacity>
          </View>
          <TextInput
            value={searchText}
            onChangeText={setSearchText}
            placeholder="Search currency, country, or code (e.g. CHF, Japan)..."
            placeholderTextColor={colors.inkSoft}
            style={styles.searchInput}
            autoFocus
          />
          <ScrollView style={styles.pickerList} keyboardShouldPersistTaps="handled">
            {filteredDirectory.map((c) => (
              <TouchableOpacity
                key={c.code}
                style={styles.pickerRow}
                onPress={() => handlePickCurrency(c.code)}
                activeOpacity={0.8}
              >
                <Text style={styles.pickerFlag}>{c.flag}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={styles.pickerCode}>{c.code}</Text>
                  <Text style={styles.pickerName}>{c.name}</Text>
                </View>
                <Text style={styles.pickerSymbol}>{c.symbol}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      ) : (
        <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          {/* From Box */}
          <View style={styles.card}>
            <View style={styles.cardRow}>
              <TouchableOpacity
                style={styles.currencyBtn}
                onPress={() => setPickingSlot('from')}
                activeOpacity={0.8}
              >
                <Text style={styles.currFlag}>{fromMeta?.flag || '💱'}</Text>
                <View>
                  <Text style={styles.currCode}>{fromCurrency} ▾</Text>
                  <Text style={styles.currName} numberOfLines={1}>
                    {fromMeta?.name || fromCurrency}
                  </Text>
                </View>
              </TouchableOpacity>

              <TextInput
                value={amountText}
                onChangeText={setAmountText}
                keyboardType="decimal-pad"
                placeholder="0"
                placeholderTextColor={colors.inkSoft}
                style={styles.amountInput}
                selectTextOnFocus
              />
            </View>

            <View style={{ flexDirection: 'row', gap: 5, marginTop: 10 }}>
              {getQuickAmountsForCurrency(fromCurrency).map((amt) => {
                const sym = fromMeta?.symbol || '';
                const chipText =
                  sym.length > 1
                    ? `${sym} ${formatCompactQuickChip(amt)}`
                    : `${sym}${formatCompactQuickChip(amt)}`;
                return (
                  <TouchableOpacity
                    key={amt}
                    onPress={() => {
                      Haptics.selectionAsync().catch(() => {});
                      setAmountText(String(amt));
                    }}
                    style={[
                      styles.quickAmtChip,
                      { flex: 1, paddingHorizontal: 4, alignItems: 'center' },
                      amountText === String(amt) && styles.quickAmtChipActive,
                    ]}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={[
                        styles.quickAmtText,
                        { fontSize: 11.5 },
                        amountText === String(amt) && styles.quickAmtTextActive,
                      ]}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.78}
                    >
                      {chipText}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          {/* Swap Divider */}
          <View style={styles.swapRow}>
            <View style={styles.ratePill}>
              <Text style={styles.ratePillText}>
                1 {fromCurrency} = {unitForward >= 10 ? unitForward.toFixed(2) : unitForward.toFixed(4)} {toCurrency}
              </Text>
            </View>
            <TouchableOpacity style={styles.swapBtn} onPress={handleSwap} activeOpacity={0.82}>
              <Text style={styles.swapBtnText}>⇅ Swap</Text>
            </TouchableOpacity>
          </View>

          {/* To Box */}
          <View style={[styles.card, styles.resultCard]}>
            <View style={styles.cardRow}>
              <TouchableOpacity
                style={styles.currencyBtn}
                onPress={() => setPickingSlot('to')}
                activeOpacity={0.8}
              >
                <Text style={styles.currFlag}>{toMeta?.flag || '💱'}</Text>
                <View>
                  <Text style={styles.currCode}>{toCurrency} ▾</Text>
                  <Text style={styles.currName} numberOfLines={1}>
                    {toMeta?.name || toCurrency}
                  </Text>
                </View>
              </TouchableOpacity>

              <Text style={styles.resultAmount} numberOfLines={1} adjustsFontSizeToFit>
                {formatMoney(conversion.converted, toCurrency)}
              </Text>
            </View>
            <Text style={styles.inverseRateText}>
              1 {toCurrency} = {unitReverse >= 10 ? unitReverse.toFixed(2) : unitReverse.toFixed(4)} {fromCurrency}
            </Text>
          </View>

          {/* Quick Currencies Strip (5 balanced pills on 1 clean row — zero clipping) */}
          <Text style={styles.stripLabel}>Quick switch source currency</Text>
          <View style={{ flexDirection: 'row', gap: 5, marginBottom: 10 }}>
            {quickCurrencies.slice(0, 5).map((code) => {
              const info = CURRENCY_BY_CODE[code];
              const active = code === fromCurrency;
              return (
                <TouchableOpacity
                  key={code}
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    if (code === toCurrency) setToCurrency(fromCurrency);
                    setFromCurrency(code);
                  }}
                  style={[
                    styles.quickCurrPill,
                    { flex: 1, paddingHorizontal: 4, alignItems: 'center' },
                    active && styles.quickCurrPillActive,
                  ]}
                  activeOpacity={0.8}
                >
                  <Text
                    style={[styles.quickCurrText, { fontSize: 11.5 }, active && styles.quickCurrTextActive]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.8}
                  >
                    {info?.flag || ''} {code}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* 1-Tap Log as Expense Handoff */}
          {onLogExpense && numericAmount > 0 && (
            <TouchableOpacity
              style={styles.logBtn}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                onClose();
                onLogExpense({ amount: numericAmount, currency: fromCurrency });
              }}
              activeOpacity={0.88}
            >
              <Text style={styles.logBtnText}>
                ⚡ Log {formatMoney(numericAmount, fromCurrency)} as Expense
              </Text>
            </TouchableOpacity>
          )}
        </ScrollView>
      )}
    </BottomSheetModal>
  );
};

const createStyles = (COLORS: ThemeColors) =>
  StyleSheet.create({
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 14,
      gap: 10,
    },
    title: { fontSize: 18, fontWeight: '900', color: COLORS.ink },
    subtitle: { fontSize: 11.5, color: COLORS.inkMuted, marginBottom: 12 },
    freshnessBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      backgroundColor: COLORS.surfaceMuted,
      borderRadius: 12,
      paddingHorizontal: 11,
      paddingVertical: 8,
      borderWidth: 1,
      borderColor: COLORS.border,
      marginBottom: 12,
    },
    freshnessTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
    },
    statusDot: {
      width: 7,
      height: 7,
      borderRadius: 4,
    },
    freshnessText: {
      flex: 1,
      fontSize: 11.5,
      fontWeight: '700',
      color: COLORS.inkMuted,
    },
    refreshFeedbackText: {
      fontSize: 10.5,
      fontWeight: '800',
      color: COLORS.emeraldText,
      marginTop: 2,
      marginLeft: 14,
    },
    refreshBtn: {
      backgroundColor: COLORS.coralSoft,
      borderWidth: 1,
      borderColor: COLORS.coralBorder,
      borderRadius: 99,
      paddingHorizontal: 10,
      paddingVertical: 5,
      minWidth: 74,
      alignItems: 'center',
      justifyContent: 'center',
    },
    refreshBtnText: {
      fontSize: 11,
      fontWeight: '800',
      color: COLORS.coralDark,
    },
    closeBtn: {
      width: 32,
      height: 32,
      borderRadius: 16,
      backgroundColor: COLORS.surfaceMuted,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    closeText: { fontSize: 14, fontWeight: '800', color: COLORS.inkMuted },
    card: {
      backgroundColor: COLORS.surfaceMuted,
      borderRadius: 18,
      padding: 14,
      borderWidth: 1,
      borderColor: COLORS.border,
      gap: 10,
    },
    resultCard: {
      backgroundColor: COLORS.emeraldSoft,
      borderColor: COLORS.emeraldBorder,
    },
    cardRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    },
    currencyBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: COLORS.card,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: COLORS.border,
      maxWidth: 155,
    },
    currFlag: { fontSize: 20 },
    currCode: { fontSize: 14, fontWeight: '900', color: COLORS.ink },
    currName: { fontSize: 10.5, color: COLORS.inkMuted, maxWidth: 96 },
    amountInput: {
      flex: 1,
      textAlign: 'right',
      fontSize: 24,
      fontWeight: '900',
      color: COLORS.ink,
      backgroundColor: COLORS.canvas,
      borderWidth: 1.5,
      borderColor: COLORS.coralBorder,
      borderRadius: 12,
      paddingVertical: 6,
      paddingHorizontal: 10,
      marginLeft: 8,
    },
    resultAmount: {
      flex: 1,
      textAlign: 'right',
      fontSize: 26,
      fontWeight: '900',
      color: COLORS.emeraldText,
    },
    inverseRateText: {
      fontSize: 11,
      fontWeight: '700',
      color: COLORS.emeraldText,
      textAlign: 'right',
      opacity: 0.85,
    },
    quickAmtRow: { gap: 6, paddingTop: 2, paddingRight: 20 },
    quickAmtChip: {
      backgroundColor: COLORS.card,
      paddingHorizontal: 11,
      paddingVertical: 5,
      borderRadius: 99,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    quickAmtChipActive: {
      backgroundColor: COLORS.coralSoft,
      borderColor: COLORS.coral,
    },
    quickAmtText: { fontSize: 11.5, fontWeight: '800', color: COLORS.inkMuted },
    quickAmtTextActive: { color: COLORS.coralDark },
    swapRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginVertical: 10,
      gap: 8,
    },
    ratePill: {
      flex: 1,
      backgroundColor: COLORS.skySoft,
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 99,
      borderWidth: 1,
      borderColor: COLORS.skyBorder,
    },
    ratePillText: { fontSize: 11.5, fontWeight: '800', color: COLORS.sky },
    swapBtn: {
      backgroundColor: COLORS.ink,
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 99,
    },
    swapBtnText: { fontSize: 12, fontWeight: '900', color: COLORS.card },
    stripLabel: {
      fontSize: 11,
      fontWeight: '800',
      color: COLORS.inkMuted,
      marginTop: 14,
      marginBottom: 6,
      textTransform: 'uppercase',
      letterSpacing: 0.4,
    },
    quickCurrRow: { gap: 6, paddingBottom: 4, paddingRight: 20 },
    quickCurrPill: {
      backgroundColor: COLORS.card,
      paddingHorizontal: 11,
      paddingVertical: 7,
      borderRadius: 99,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    quickCurrPillActive: {
      backgroundColor: COLORS.coral,
      borderColor: COLORS.coral,
    },
    quickCurrText: { fontSize: 12, fontWeight: '800', color: COLORS.ink },
    quickCurrTextActive: { color: '#FFFFFF' },
    logBtn: {
      marginTop: 16,
      backgroundColor: COLORS.coral,
      paddingVertical: 14,
      borderRadius: 16,
      alignItems: 'center',
    },
    logBtnText: { fontSize: 14, fontWeight: '900', color: '#FFFFFF' },
    pickerWrap: { maxHeight: 420 },
    pickerTopRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 10,
    },
    pickerTitle: { fontSize: 14, fontWeight: '800', color: COLORS.ink },
    cancelPickText: { fontSize: 13, fontWeight: '800', color: COLORS.coral },
    searchInput: {
      backgroundColor: COLORS.surfaceMuted,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: COLORS.border,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 13.5,
      color: COLORS.ink,
      marginBottom: 10,
    },
    pickerList: { maxHeight: 320 },
    pickerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: COLORS.border,
    },
    pickerFlag: { fontSize: 20 },
    pickerCode: { fontSize: 13.5, fontWeight: '900', color: COLORS.ink },
    pickerName: { fontSize: 11.5, color: COLORS.inkMuted },
    pickerSymbol: { fontSize: 14, fontWeight: '800', color: COLORS.inkSoft },
  });
