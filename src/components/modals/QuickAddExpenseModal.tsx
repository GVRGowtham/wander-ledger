import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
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
import { generateId, getTripStatus } from '../../db/database';
import { resolveTripCurrencies } from '../../services/currencyDirectory';
import {
  computeSplitShare,
  getQuickAddExamplesForCurrency,
  resolveQuickAddDefaultDate,
} from '../../services/flightTimingUtils';
import { convertCurrency } from '../../services/fxService';
import { formatPaymentMethodBadge } from '../../services/paymentMethods';
import {
  ParsedQuickExpense,
  parseNaturalExpenseWithAi,
} from '../../services/quickAddParser';
import { getTodayYmd, resolveDefaultFxDate } from '../../services/spendCurrencyUtils';
import { formatMoney, getCategoryMeta, ThemeColors } from '../../theme/tokens';
import { ExpenseCategory } from '../../types/models';
import { CurrencySuggestionsBar } from '../forms/CurrencyField';
import { DatePickerField } from '../forms/DatePickerField';
import { PaymentMethodPicker } from '../forms/PaymentMethodPicker';
import { BottomSheetModal } from '../layout/BottomSheetModal';

interface QuickAddExpenseModalProps {
  visible: boolean;
  onClose: () => void;
  initialTripId?: string;
  initialAmount?: number;
  initialCurrency?: string;
  onSaved?: (tripId: string) => void;
}

const QUICK_CATEGORIES: ExpenseCategory[] = [
  'dining',
  'transit',
  'fuel',
  'activities',
  'shopping',
  'lodging',
  'flights',
  'other',
];

/**
 * Fast Natural-Language Quick Add modal (launched from Trips Hub ⚡ Spend).
 * Parses free-form typed or voice-dictated sentences via on-device Gemini Nano (with instant
 * offline rules fallback) into a compact 1-tap confirmation card + expandable full editor.
 */
export const QuickAddExpenseModal: React.FC<QuickAddExpenseModalProps> = ({
  visible,
  onClose,
  initialTripId,
  initialAmount,
  initialCurrency,
  onSaved,
}) => {
  const {
    trips,
    profile,
    fxRates,
    customPaymentMethods,
    addCustomPaymentMethod,
    removeCustomPaymentMethod,
    getFlightsForTrip,
    getTransportsForTrip,
    getStopsForTrip,
    addExpense,
  } = useApp();
  const { colors, isDark } = useTheme();
  const styles = useThemedStyles(createStyles);
  const categoryMeta = getCategoryMeta(isDark);

  const sortedTrips = useMemo(() => {
    return [...trips].sort((a, b) => {
      const sa = getTripStatus(a) === 'active' ? 0 : 1;
      const sb = getTripStatus(b) === 'active' ? 0 : 1;
      if (sa !== sb) return sa - sb;
      return b.startDate.localeCompare(a.startDate);
    });
  }, [trips]);

  const [selectedTripId, setSelectedTripId] = useState<string>('');
  const [tripSearch, setTripSearch] = useState('');
  const [naturalText, setNaturalText] = useState('');
  const [parsing, setParsing] = useState(false);
  const [parsedPreview, setParsedPreview] = useState<ParsedQuickExpense | null>(null);
  const [showFullEditor, setShowFullEditor] = useState(false);

  // Editable fields (hydrated from parsedPreview or manual entry)
  const [merchant, setMerchant] = useState('');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState('');
  const [category, setCategory] = useState<ExpenseCategory>('dining');
  const [date, setDate] = useState(getTodayYmd());
  const [paymentMethod, setPaymentMethod] = useState<string | undefined>(undefined);
  const [notes, setNotes] = useState('');
  const [splitWays, setSplitWays] = useState<number>(1);
  const [customSplitMode, setCustomSplitMode] = useState(false);
  const [customSplitText, setCustomSplitText] = useState('');

  const activeTrip = useMemo(
    () => sortedTrips.find((t) => t.id === selectedTripId) ?? sortedTrips[0] ?? null,
    [sortedTrips, selectedTripId]
  );

  const visibleTrips = useMemo(() => {
    const q = tripSearch.trim().toLowerCase();
    if (!q) return sortedTrips;
    const filtered = sortedTrips.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.destinationCity.toLowerCase().includes(q) ||
        t.destinationCountry.toLowerCase().includes(q)
    );
    if (activeTrip && !filtered.some((t) => t.id === activeTrip.id)) {
      return [activeTrip, ...filtered];
    }
    return filtered;
  }, [sortedTrips, tripSearch, activeTrip]);

  const preferredCurrency = (
    profile?.homeCurrency ||
    activeTrip?.homeCurrency ||
    'USD'
  ).toUpperCase();

  const tripCurrencies = useMemo(() => {
    if (!activeTrip) return [];
    return resolveTripCurrencies(
      activeTrip,
      getFlightsForTrip(activeTrip.id),
      getTransportsForTrip(activeTrip.id),
      getStopsForTrip(activeTrip.id)
    );
  }, [activeTrip, getFlightsForTrip, getTransportsForTrip, getStopsForTrip]);

  const defaultCurrency =
    tripCurrencies.length === 1 ? tripCurrencies[0] : preferredCurrency;

  useEffect(() => {
    if (!visible) return;
    const targetTrip =
      (initialTripId && sortedTrips.find((t) => t.id === initialTripId)) ||
      sortedTrips[0] ||
      null;
    const hasPrefill = typeof initialAmount === 'number' && initialAmount > 0;
    const prefillCurr = (initialCurrency || '').trim().toUpperCase();
    setSelectedTripId(targetTrip?.id || '');
    setTripSearch('');
    setNaturalText(
      hasPrefill ? `${initialAmount}${prefillCurr ? ` ${prefillCurr}` : ''} ` : ''
    );
    setParsedPreview(null);
    setShowFullEditor(hasPrefill);
    setMerchant('');
    setAmount(hasPrefill ? String(initialAmount) : '');
    setCurrency(prefillCurr);
    setCategory('dining');
    setDate(resolveQuickAddDefaultDate(targetTrip, getTodayYmd()));
    setPaymentMethod(undefined);
    setNotes('');
    setSplitWays(1);
    setCustomSplitMode(false);
    setCustomSplitText('');
  }, [visible, initialTripId, initialAmount, initialCurrency, sortedTrips]);

  const handleSelectTrip = (tripId: string) => {
    setSelectedTripId(tripId);
    const chosen = sortedTrips.find((t) => t.id === tripId) || null;
    if (chosen && !parsedPreview) {
      setDate(resolveQuickAddDefaultDate(chosen, getTodayYmd()));
    }
  };

  const applyParsedToFields = (p: ParsedQuickExpense) => {
    setParsedPreview(p);
    setMerchant(p.merchant);
    setAmount(p.amount > 0 ? String(p.amount) : '');
    setCurrency(p.currency);
    setCategory(p.category);
    setDate(p.date);
    setPaymentMethod(p.paymentMethod);
    setNotes(p.notes || '');
  };

  const handleParse = async (overrideText?: string) => {
    const query = (overrideText ?? naturalText).trim();
    if (!query) return;
    if (overrideText !== undefined) {
      setNaturalText(overrideText);
    }
    setParsing(true);
    try {
      const today = getTodayYmd();
      const defaultDate = resolveQuickAddDefaultDate(activeTrip, today);
      const result = await parseNaturalExpenseWithAi(query, {
        defaultCurrency,
        tripCurrencies,
        customPaymentMethods,
        defaultDate,
        todayYmd: today,
      });
      applyParsedToFields(result);
      // If amount couldn't be detected, automatically expand editor so user can fill it
      if (result.amount <= 0) {
        setShowFullEditor(true);
      }
      Haptics.selectionAsync().catch(() => {});
    } finally {
      setParsing(false);
    }
  };

  const effectiveSplitWays = useMemo(() => {
    if (customSplitMode) {
      const n = parseInt(customSplitText, 10);
      return Number.isFinite(n) && n >= 2 ? Math.min(50, n) : 1;
    }
    return splitWays;
  }, [customSplitMode, customSplitText, splitWays]);

  const parsedNumAmount = parseFloat(amount);
  const splitPreview = useMemo(() => {
    if (!Number.isFinite(parsedNumAmount) || parsedNumAmount <= 0) return null;
    return computeSplitShare(parsedNumAmount, effectiveSplitWays);
  }, [parsedNumAmount, effectiveSplitWays]);

  const handleSave = () => {
    if (!activeTrip) {
      Alert.alert('No trip yet', 'Create a trip first to log an expense.');
      return;
    }
    const cleanMerchant = merchant.trim();
    const cleanAmount = parseFloat(amount);
    if (!cleanMerchant || Number.isNaN(cleanAmount) || cleanAmount <= 0) {
      setShowFullEditor(true);
      Alert.alert('Missing details', 'Enter a merchant name and a valid amount.');
      return;
    }
    const cleanCurr = (currency.trim() || defaultCurrency || preferredCurrency).toUpperCase();
    const split = computeSplitShare(cleanAmount, effectiveSplitWays);
    const { converted, rate } = convertCurrency(
      split.myShareLocal,
      cleanCurr,
      preferredCurrency,
      fxRates
    );
    const cleanDate = date.trim() || resolveQuickAddDefaultDate(activeTrip, getTodayYmd());
    addExpense({
      id: generateId('exp'),
      tripId: activeTrip.id,
      merchant: cleanMerchant,
      category,
      localAmount: split.myShareLocal,
      localCurrency: cleanCurr,
      homeAmount: converted,
      homeCurrency: preferredCurrency,
      fxRateUsed: rate,
      expenseDate: cleanDate,
      fxDate: resolveDefaultFxDate(cleanDate),
      paymentMethod: paymentMethod?.trim() || undefined,
      notes: notes.trim() || undefined,
      splitWays: split.splitWays,
      billTotalLocal: split.billTotalLocal,
      isShared: false,
      authorId: profile?.id || 'local_user',
      authorName: profile?.displayName || 'You',
      createdAt: new Date().toISOString(),
    });
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    onSaved?.(activeTrip.id);
    onClose();
  };

  const canSave =
    Boolean(activeTrip) &&
    merchant.trim().length > 0 &&
    !Number.isNaN(parsedNumAmount) &&
    parsedNumAmount > 0;

  const meta = categoryMeta[category];
  const displayCurr = (currency || defaultCurrency).toUpperCase();

  return (
    <BottomSheetModal
      visible={visible}
      title="⚡ Quick Add Expense"
      onClose={onClose}
      footer={
        canSave ? (
          <TouchableOpacity
            onPress={handleSave}
            style={styles.primaryBtn}
            activeOpacity={0.9}
          >
            <Text style={styles.primaryBtnText} numberOfLines={2}>
              {splitPreview?.splitWays
                ? `Save your share ${formatMoney(splitPreview.myShareLocal, displayCurr)} (of ${formatMoney(splitPreview.billTotalLocal ?? parsedNumAmount, displayCurr)} ÷ ${splitPreview.splitWays}) ✨`
                : `Save ${formatMoney(parsedNumAmount, displayCurr)} to ${activeTrip?.title} ✨`}
            </Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            onPress={() => handleParse()}
            disabled={parsing || !naturalText.trim()}
            style={[
              styles.primaryBtn,
              (!naturalText.trim() || parsing) && styles.primaryBtnDisabled,
            ]}
            activeOpacity={0.9}
          >
            <Text
              style={[
                styles.primaryBtnText,
                (!naturalText.trim() || parsing) && styles.primaryBtnTextDisabled,
              ]}
            >
              {parsing ? 'Reading expense…' : '✨ Preview & Save'}
            </Text>
          </TouchableOpacity>
        )
      }
    >
      {/* Target Trip Picker (all trips reachable, with search when > 8 trips) */}
      {sortedTrips.length > 0 && (
        <View style={styles.section}>
          <Text style={styles.fieldLabel}>
            Trip {sortedTrips.length > 8 ? `(${sortedTrips.length})` : ''}
          </Text>
          {sortedTrips.length > 8 && (
            <TextInput
              value={tripSearch}
              onChangeText={setTripSearch}
              placeholder="Filter trips by name or destination…"
              placeholderTextColor={colors.inkSoft}
              style={styles.tripSearchInput}
            />
          )}
          {visibleTrips.length <= 4 ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7, paddingVertical: 2 }}>
              {visibleTrips.map((t) => {
                const active = activeTrip?.id === t.id;
                return (
                  <TouchableOpacity
                    key={t.id}
                    onPress={() => handleSelectTrip(t.id)}
                    style={[styles.tripChip, active && styles.tripChipActive]}
                    activeOpacity={0.82}
                  >
                    <Text style={styles.tripFlag}>{t.flagEmoji || '🌍'}</Text>
                    <Text
                      style={[styles.tripChipText, active && styles.tripChipTextActive]}
                      numberOfLines={1}
                    >
                      {t.title}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          ) : (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.tripChipsRow}
            >
              {visibleTrips.map((t) => {
                const active = activeTrip?.id === t.id;
                return (
                  <TouchableOpacity
                    key={t.id}
                    onPress={() => handleSelectTrip(t.id)}
                    style={[styles.tripChip, active && styles.tripChipActive]}
                    activeOpacity={0.82}
                  >
                    <Text style={styles.tripFlag}>{t.flagEmoji || '🌍'}</Text>
                    <Text
                      style={[styles.tripChipText, active && styles.tripChipTextActive]}
                      numberOfLines={1}
                    >
                      {t.title}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          )}
        </View>
      )}

      {/* Natural Language Box */}
      {(() => {
        const localeExamples = getQuickAddExamplesForCurrency(displayCurr || preferredCurrency);
        return (
          <View style={styles.nlCard}>
            <Text style={styles.nlHeading}>Type or tap keyboard mic to speak</Text>
            <View style={styles.nlInputRow}>
              <TextInput
                value={naturalText}
                onChangeText={setNaturalText}
                placeholder={localeExamples.placeholder}
                placeholderTextColor={colors.inkSoft}
                returnKeyType="done"
                onSubmitEditing={() => handleParse()}
                multiline={false}
                style={styles.nlInput}
              />
              <TouchableOpacity
                onPress={() => handleParse()}
                disabled={parsing || !naturalText.trim()}
                style={[
                  styles.parseBtn,
                  (!naturalText.trim() || parsing) && styles.parseBtnDisabled,
                ]}
                activeOpacity={0.85}
              >
                {parsing ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text
                    style={[
                      styles.parseBtnText,
                      !naturalText.trim() && { color: colors.inkMuted },
                    ]}
                  >
                    Auto-fill
                  </Text>
                )}
              </TouchableOpacity>
            </View>

            {!parsedPreview && !showFullEditor && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                {localeExamples.examples.slice(0, 3).map((ex) => (
                  <TouchableOpacity
                    key={ex}
                    onPress={() => handleParse(ex)}
                    style={styles.exampleChip}
                  >
                    <Text style={styles.exampleChipText}>&ldquo;{ex}&rdquo;</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </View>
        );
      })()}

      {/* Compact Parsed Preview Card */}
      {parsedPreview && (
        <View style={styles.previewCard}>
          <View style={styles.previewTop}>
            <View style={[styles.previewIcon, { backgroundColor: meta.bg }]}>
              <Text style={{ fontSize: 18 }}>{meta.emoji}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.previewMerchant} numberOfLines={1}>
                {merchant || 'Quick Expense'}
              </Text>
              <Text style={styles.previewMeta} numberOfLines={1}>
                {meta.label} · {date}
                {paymentMethod ? ` · ${formatPaymentMethodBadge(paymentMethod)}` : ''}
              </Text>
              {notes ? (
                <Text style={styles.previewNotes} numberOfLines={1}>
                  📝 {notes}
                </Text>
              ) : null}
            </View>
            <View style={styles.previewAmtCol}>
              <Text style={styles.previewAmt}>
                {amount && !Number.isNaN(parseFloat(amount))
                  ? formatMoney(parseFloat(amount), (currency || defaultCurrency).toUpperCase())
                  : '—'}
              </Text>
              <Text style={styles.previewEngine}>
                {parsedPreview.parsedBy === 'gemini_nano' ? '✨ Gemini Nano' : '⚡ Instant'}
              </Text>
            </View>
          </View>

          <View style={styles.previewActions}>
            <TouchableOpacity
              onPress={() => setShowFullEditor((v) => !v)}
              style={styles.editToggleBtn}
            >
              <Text style={styles.editToggleText}>
                {showFullEditor ? '▲ Hide Details' : '✏️ Edit Details'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {!parsedPreview && !showFullEditor && (
        <TouchableOpacity
          onPress={() => {
            setCurrency(defaultCurrency);
            setShowFullEditor(true);
          }}
          style={styles.manualLink}
        >
          <Text style={styles.manualLinkText}>Or enter fields manually →</Text>
        </TouchableOpacity>
      )}

      {/* Split Bill (Record My Share Only — keeps personal totals accurate offline) */}
      {(parsedPreview || showFullEditor) && (
        <View style={styles.splitBox}>
          <View style={styles.splitHeadRow}>
            <Text style={styles.splitLabel}>👥 Split Bill (My Share)</Text>
            {splitPreview?.splitWays ? (
              <Text style={styles.splitSummaryText}>
                You pay {formatMoney(splitPreview.myShareLocal, displayCurr)} of{' '}
                {formatMoney(splitPreview.billTotalLocal ?? parsedNumAmount, displayCurr)}
              </Text>
            ) : (
              <Text style={styles.splitHintText}>Solo (full bill)</Text>
            )}
          </View>
          <View style={styles.splitChipsRow}>
            {[1, 2, 3, 4].map((ways) => {
              const active = !customSplitMode && splitWays === ways;
              return (
                <TouchableOpacity
                  key={ways}
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    setCustomSplitMode(false);
                    setSplitWays(ways);
                  }}
                  style={[styles.splitChip, active && styles.splitChipActive]}
                  activeOpacity={0.8}
                >
                  <Text style={[styles.splitChipText, active && styles.splitChipTextActive]}>
                    {ways === 1 ? 'Solo' : `÷ ${ways}`}
                  </Text>
                </TouchableOpacity>
              );
            })}
            <TouchableOpacity
              onPress={() => {
                Haptics.selectionAsync().catch(() => {});
                setCustomSplitMode(true);
                if (!customSplitText) setCustomSplitText('5');
              }}
              style={[styles.splitChip, customSplitMode && styles.splitChipActive]}
              activeOpacity={0.8}
            >
              <Text
                style={[styles.splitChipText, customSplitMode && styles.splitChipTextActive]}
              >
                Custom
              </Text>
            </TouchableOpacity>
            {customSplitMode && (
              <TextInput
                value={customSplitText}
                onChangeText={(v) => setCustomSplitText(v.replace(/[^0-9]/g, '').slice(0, 2))}
                placeholder="N"
                placeholderTextColor={colors.inkSoft}
                keyboardType="number-pad"
                style={styles.splitCustomInput}
              />
            )}
          </View>
        </View>
      )}

      {/* Expandable Full Editor */}
      {showFullEditor && (
        <View style={styles.editorBox}>
          <Text style={styles.fieldLabel}>Merchant</Text>
          <TextInput
            value={merchant}
            onChangeText={setMerchant}
            placeholder={getQuickAddExamplesForCurrency(displayCurr || preferredCurrency).merchantPlaceholder}
            placeholderTextColor={colors.inkSoft}
            style={styles.input}
          />

          <View style={styles.twoCol}>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLabel}>Amount</Text>
              <TextInput
                value={amount}
                onChangeText={setAmount}
                placeholder="0.00"
                placeholderTextColor={colors.inkSoft}
                keyboardType="decimal-pad"
                style={styles.input}
              />
            </View>
            <View style={{ width: 96 }}>
              <Text style={styles.fieldLabel}>Currency</Text>
              <TextInput
                value={currency}
                onChangeText={(v) => setCurrency(v.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3))}
                placeholder={defaultCurrency}
                placeholderTextColor={colors.inkSoft}
                autoCapitalize="characters"
                style={[styles.input, { textAlign: 'center' }]}
              />
            </View>
          </View>

          <CurrencySuggestionsBar
            value={currency}
            onSelect={setCurrency}
            tripCurrencies={tripCurrencies}
            homeCurrency={preferredCurrency}
          />

          <Text style={[styles.fieldLabel, { marginTop: 10 }]}>Category</Text>
          <View style={styles.catGrid}>
            {QUICK_CATEGORIES.map((cat) => {
              const cm = categoryMeta[cat];
              const active = category === cat;
              return (
                <TouchableOpacity
                  key={cat}
                  onPress={() => setCategory(cat)}
                  style={[styles.catChip, active && styles.catChipActive]}
                >
                  <Text style={styles.catEmoji}>{cm.emoji}</Text>
                  <Text style={[styles.catLabel, active && styles.catLabelActive]}>
                    {cm.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <PaymentMethodPicker
            value={paymentMethod}
            onChange={setPaymentMethod}
            customMethods={customPaymentMethods}
            onAddCustom={addCustomPaymentMethod}
            onRemoveCustom={removeCustomPaymentMethod}
          />

          <View style={{ marginTop: 6 }}>
            <DatePickerField
              label="Date"
              value={date}
              onChange={setDate}
              placeholder="Pick date"
            />
          </View>

          <Text style={[styles.fieldLabel, { marginTop: 8 }]}>Notes (Optional)</Text>
          <TextInput
            value={notes}
            onChangeText={setNotes}
            placeholder="e.g. Coffee & snacks"
            placeholderTextColor={colors.inkSoft}
            style={styles.input}
          />
        </View>
      )}
    </BottomSheetModal>
  );
};

const createStyles = (COLORS: ThemeColors) =>
  StyleSheet.create({
    section: {
      marginBottom: 10,
    },
    fieldLabel: {
      fontSize: 12,
      fontWeight: '700',
      color: COLORS.inkMuted,
      marginBottom: 5,
    },
    tripSearchInput: {
      backgroundColor: COLORS.card,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 10,
      paddingHorizontal: 11,
      paddingVertical: 8,
      fontSize: 12.5,
      color: COLORS.ink,
      marginBottom: 7,
    },
    splitBox: {
      marginTop: 10,
      backgroundColor: COLORS.surfaceMuted,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 14,
      padding: 11,
      gap: 8,
    },
    splitHeadRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    splitLabel: {
      fontSize: 12,
      fontWeight: '800',
      color: COLORS.ink,
    },
    splitHintText: {
      fontSize: 11,
      fontWeight: '600',
      color: COLORS.inkSoft,
    },
    splitSummaryText: {
      fontSize: 11.5,
      fontWeight: '800',
      color: COLORS.coralDark,
    },
    splitChipsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 7,
    },
    splitChip: {
      backgroundColor: COLORS.card,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 99,
      paddingHorizontal: 11,
      paddingVertical: 6,
    },
    splitChipActive: {
      backgroundColor: COLORS.coral,
      borderColor: COLORS.coral,
    },
    splitChipText: {
      fontSize: 12,
      fontWeight: '800',
      color: COLORS.inkMuted,
    },
    splitChipTextActive: {
      color: '#FFFFFF',
    },
    splitCustomInput: {
      width: 50,
      backgroundColor: COLORS.card,
      borderWidth: 1,
      borderColor: COLORS.coral,
      borderRadius: 10,
      paddingHorizontal: 8,
      paddingVertical: 5,
      fontSize: 12.5,
      fontWeight: '800',
      color: COLORS.ink,
      textAlign: 'center',
    },
    tripChipsRow: {
      gap: 8,
      paddingVertical: 2,
      paddingRight: 20,
    },
    tripChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: COLORS.cardWarm,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 999,
      paddingHorizontal: 11,
      paddingVertical: 6,
      maxWidth: 185,
    },
    tripChipActive: {
      backgroundColor: COLORS.indigo,
      borderColor: COLORS.indigo,
    },
    tripFlag: {
      fontSize: 14,
      includeFontPadding: false,
    },
    tripChipText: {
      fontSize: 12,
      fontWeight: '700',
      color: COLORS.ink,
      includeFontPadding: false,
      flexShrink: 1,
    },
    tripChipTextActive: {
      color: '#FFFFFF',
    },
    nlCard: {
      backgroundColor: COLORS.surfaceMuted,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 14,
      padding: 12,
      gap: 8,
    },
    nlHeading: {
      fontSize: 11,
      fontWeight: '800',
      color: COLORS.indigo,
      letterSpacing: 0.3,
    },
    nlInputRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    nlInput: {
      flex: 1,
      backgroundColor: COLORS.card,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 11,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 14,
      fontWeight: '600',
      color: COLORS.ink,
    },
    parseBtn: {
      backgroundColor: COLORS.indigo,
      borderRadius: 11,
      paddingHorizontal: 12,
      paddingVertical: 11,
      minWidth: 72,
      alignItems: 'center',
    },
    parseBtnDisabled: {
      backgroundColor: COLORS.border,
    },
    parseBtnText: {
      fontSize: 12.5,
      fontWeight: '800',
      color: '#FFFFFF',
    },
    examplesRow: {
      gap: 7,
      paddingTop: 2,
      paddingRight: 20,
    },
    exampleChip: {
      backgroundColor: COLORS.card,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    exampleChipText: {
      fontSize: 11,
      fontWeight: '600',
      color: COLORS.inkMuted,
    },
    previewCard: {
      marginTop: 12,
      backgroundColor: COLORS.card,
      borderWidth: 1.5,
      borderColor: COLORS.indigo,
      borderRadius: 14,
      padding: 12,
      gap: 10,
    },
    previewTop: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    previewIcon: {
      width: 40,
      height: 40,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    previewMerchant: {
      fontSize: 15,
      fontWeight: '800',
      color: COLORS.ink,
    },
    previewMeta: {
      fontSize: 12,
      fontWeight: '600',
      color: COLORS.inkMuted,
      marginTop: 2,
    },
    previewNotes: {
      fontSize: 11,
      color: COLORS.inkSoft,
      marginTop: 2,
    },
    previewAmtCol: {
      alignItems: 'flex-end',
    },
    previewAmt: {
      fontSize: 16,
      fontWeight: '900',
      color: COLORS.ink,
    },
    previewEngine: {
      fontSize: 10,
      fontWeight: '700',
      color: COLORS.indigo,
      marginTop: 2,
    },
    previewActions: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      borderTopWidth: 1,
      borderTopColor: COLORS.border,
      paddingTop: 8,
    },
    editToggleBtn: {
      paddingHorizontal: 8,
      paddingVertical: 4,
    },
    editToggleText: {
      fontSize: 12,
      fontWeight: '800',
      color: COLORS.indigo,
    },
    manualLink: {
      alignSelf: 'center',
      paddingVertical: 12,
    },
    manualLinkText: {
      fontSize: 12,
      fontWeight: '700',
      color: COLORS.inkMuted,
    },
    editorBox: {
      marginTop: 12,
      gap: 6,
    },
    input: {
      backgroundColor: COLORS.cardWarm,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 14,
      fontWeight: '600',
      color: COLORS.ink,
      marginBottom: 4,
    },
    twoCol: {
      flexDirection: 'row',
      gap: 10,
    },
    catGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 7,
    },
    catChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: COLORS.cardWarm,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    catChipActive: {
      backgroundColor: COLORS.coralSoft,
      borderColor: COLORS.coral,
    },
    catEmoji: {
      fontSize: 13,
      includeFontPadding: false,
    },
    catLabel: {
      fontSize: 12,
      fontWeight: '700',
      color: COLORS.ink,
      includeFontPadding: false,
    },
    catLabelActive: {
      color: COLORS.coralDark,
    },
    primaryBtn: {
      backgroundColor: COLORS.coral,
      borderRadius: 14,
      paddingVertical: 14,
      alignItems: 'center',
    },
    primaryBtnDisabled: {
      backgroundColor: COLORS.surfaceMuted,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    primaryBtnText: {
      fontSize: 15,
      fontWeight: '800',
      color: '#FFFFFF',
    },
    primaryBtnTextDisabled: {
      color: COLORS.inkMuted,
    },
  });
