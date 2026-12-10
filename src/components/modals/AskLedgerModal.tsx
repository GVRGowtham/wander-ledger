import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../../context/AppContext';
import { useTheme, useThemedStyles } from '../../context/ThemeContext';
import { useKeyboardHeight } from '../../hooks/useKeyboardHeight';
import {
  answerLedgerQuestion,
  buildSuggestedQuestions,
  LedgerAnswer,
  LedgerQueryDataset,
} from '../../services/ledgerQueryEngine';
import {
  getOnDeviceAiStatus,
  LocalAiAvailability,
  summarizeLedgerFactsWithOnDeviceAi,
} from '../../services/localAiService';
import {
  formatMoney,
  getCategoryMeta,
  ThemeColors,
  ThemeShadows,
} from '../../theme/tokens';
import { DistanceUnit } from '../../types/models';
import {
  ReceiptLightboxItem,
  ReceiptLightboxModal,
} from './ReceiptLightboxModal';

interface Props {
  visible: boolean;
  onClose: () => void;
  /** Optional initial query passed from the Trips Hub search bar. */
  initialQuery?: string;
  /** When opened inside a Trip, scopes answers to that trip by default (toggleable to All Trips). */
  scopedTripId?: string;
  /** Optional callback to jump straight into a matched trip. */
  onOpenTrip?: (tripId: string) => void;
}

export const AskLedgerModal: React.FC<Props> = ({
  visible,
  onClose,
  initialQuery = '',
  scopedTripId,
  onOpenTrip,
}) => {
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();
  const styles = useThemedStyles(createStyles);
  const keyboardHeight = useKeyboardHeight();
  const catMeta = getCategoryMeta(isDark);

  const {
    profile,
    trips,
    allExpenses,
    allFlights,
    allTransports,
    allStops,
    allStays,
    allMemories,
    fxRates,
    fxSnapshots,
  } = useApp();

  const homeCurrency = (profile?.homeCurrency || 'USD').toUpperCase();
  const distanceUnit: DistanceUnit = profile?.distanceUnit ?? 'km';

  const [queryText, setQueryText] = useState(initialQuery);
  const [submittedQuery, setSubmittedQuery] = useState(initialQuery);
  const [scopeToTrip, setScopeToTrip] = useState(Boolean(scopedTripId));
  const [aiStatus, setAiStatus] = useState<LocalAiAvailability>('unavailable');
  const [aiNarrative, setAiNarrative] = useState<string | null>(null);
  const [aiGenerating, setAiGenerating] = useState(false);
  const [lightboxItem, setLightboxItem] = useState<ReceiptLightboxItem | null>(null);

  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const aiReqIdRef = useRef(0);

  const scopedTrip = useMemo(
    () => (scopedTripId ? trips.find((t) => t.id === scopedTripId) : undefined),
    [scopedTripId, trips]
  );

  // Sync modal open state & probe Gemini Nano status cleanly
  useEffect(() => {
    if (!visible) return;
    setScopeToTrip(Boolean(scopedTripId));
    setQueryText(initialQuery);
    setSubmittedQuery(initialQuery);
    setAiNarrative(null);
    setAiGenerating(false);

    let cancelled = false;
    getOnDeviceAiStatus()
      .then((status) => {
        if (!cancelled) setAiStatus(status);
      })
      .catch(() => {});

    if (!initialQuery) {
      const t = setTimeout(() => inputRef.current?.focus(), 220);
      return () => {
        cancelled = true;
        clearTimeout(t);
      };
    }
    return () => {
      cancelled = true;
    };
  }, [visible, initialQuery, scopedTripId]);

  const dataset: LedgerQueryDataset = useMemo(
    () => ({
      trips,
      expenses: allExpenses,
      flights: allFlights,
      transports: allTransports,
      stops: allStops,
      stays: allStays,
      memories: allMemories,
      fxRates,
      fxSnapshots,
      homeCurrency,
      distanceUnit,
    }),
    [
      trips,
      allExpenses,
      allFlights,
      allTransports,
      allStops,
      allStays,
      allMemories,
      fxRates,
      fxSnapshots,
      homeCurrency,
      distanceUnit,
    ]
  );

  const activeScopeId = scopeToTrip && scopedTrip ? scopedTrip.id : undefined;

  const suggestions = useMemo(
    () => buildSuggestedQuestions(dataset, activeScopeId),
    [dataset, activeScopeId]
  );

  const answer: LedgerAnswer | null = useMemo(() => {
    const clean = submittedQuery.trim();
    if (!clean) return null;
    return answerLedgerQuestion(clean, dataset, activeScopeId);
  }, [submittedQuery, dataset, activeScopeId]);

  const runGeminiNarrative = async (q: string, facts: string) => {
    if (!facts.trim() || aiStatus !== 'available') return;
    const reqId = ++aiReqIdRef.current;
    setAiGenerating(true);
    setAiNarrative(null);
    try {
      const text = await summarizeLedgerFactsWithOnDeviceAi(q, facts);
      if (aiReqIdRef.current === reqId) {
        setAiNarrative(text);
      }
    } finally {
      if (aiReqIdRef.current === reqId) {
        setAiGenerating(false);
      }
    }
  };

  // Auto-generate on-device Gemini Nano recap when user explicitly asks for a summary/comparison
  useEffect(() => {
    setAiNarrative(null);
    setAiGenerating(false);
    if (
      visible &&
      answer &&
      answer.prefersAiSummary &&
      answer.factSummaryForAi &&
      aiStatus === 'available'
    ) {
      runGeminiNarrative(submittedQuery, answer.factSummaryForAi);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, submittedQuery, activeScopeId, aiStatus]);

  const handleSubmit = (next?: string) => {
    const clean = (next ?? queryText).trim();
    setQueryText(clean);
    setSubmittedQuery(clean);
    Haptics.selectionAsync().catch(() => {});
  };

  if (!visible) return null;

  const maxCatAmt =
    answer && answer.categoryBreakdown.length > 0
      ? Math.max(1, answer.categoryBreakdown[0].amountHome)
      : 1;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View
        style={[
          styles.root,
          {
            paddingTop: Math.max(insets.top, 16) + 6,
            paddingBottom: Math.max(insets.bottom, 12),
          },
        ]}
      >
        {/* Top Header */}
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text style={styles.headerTitle}>✨ Ask My Ledger</Text>
            <Text style={styles.headerSub} numberOfLines={1}>
              {aiStatus === 'available'
                ? '⚡ On-device Gemini Nano + exact SQLite math · 100% offline'
                : '⚡ Exact offline Q&A & deep receipt search · 100% private'}
            </Text>
          </View>
          <TouchableOpacity
            onPress={onClose}
            style={styles.closeBtn}
            hitSlop={10}
            activeOpacity={0.8}
          >
            <Text style={styles.closeBtnText}>✕</Text>
          </TouchableOpacity>
        </View>

        {/* Optional Scope Toggle (when opened from inside a specific trip) */}
        {scopedTrip && (
          <View style={styles.scopeRow}>
            <TouchableOpacity
              onPress={() => {
                setScopeToTrip(true);
                Haptics.selectionAsync().catch(() => {});
              }}
              style={[styles.scopeChip, scopeToTrip && styles.scopeChipActive]}
              activeOpacity={0.85}
            >
              <Text
                style={[styles.scopeChipText, scopeToTrip && styles.scopeChipTextActive]}
                numberOfLines={1}
              >
                📍 {scopedTrip.title}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => {
                setScopeToTrip(false);
                Haptics.selectionAsync().catch(() => {});
              }}
              style={[styles.scopeChip, !scopeToTrip && styles.scopeChipActive]}
              activeOpacity={0.85}
            >
              <Text
                style={[styles.scopeChipText, !scopeToTrip && styles.scopeChipTextActive]}
              >
                🌍 All Trips ({trips.length})
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Question Input Bar */}
        <View style={styles.inputRow}>
          <Text style={styles.inputIcon}>🔎</Text>
          <TextInput
            ref={inputRef}
            value={queryText}
            onChangeText={setQueryText}
            placeholder='Ask "food in Coorg?", "Ghee Phulka", "biggest bill"...'
            placeholderTextColor={colors.inkSoft}
            style={styles.input}
            returnKeyType="search"
            onSubmitEditing={() => handleSubmit()}
          />
          {queryText.length > 0 && (
            <TouchableOpacity
              onPress={() => {
                setQueryText('');
                setSubmittedQuery('');
                setAiNarrative(null);
              }}
              hitSlop={8}
              style={styles.clearBtn}
            >
              <Text style={styles.clearBtnText}>✕</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            onPress={() => handleSubmit()}
            disabled={!queryText.trim()}
            activeOpacity={0.85}
          >
            <LinearGradient
              colors={queryText.trim() ? ['#F97316', '#F43F5E'] : ['#94A3B8', '#94A3B8']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={styles.askBtn}
            >
              <Text style={styles.askBtnText}>Ask</Text>
            </LinearGradient>
          </TouchableOpacity>
        </View>

        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: Math.max(keyboardHeight, 24) + 24 },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Starter Suggestions */}
          {suggestions.length > 0 && (
            <View style={styles.suggestionsWrap}>
              <Text style={styles.sectionMicro}>TRY ASKING</Text>
              <View style={styles.chipsWrap}>
                {suggestions.map((q) => (
                  <TouchableOpacity
                    key={q}
                    onPress={() => handleSubmit(q)}
                    style={[
                      styles.suggestionChip,
                      submittedQuery === q && styles.suggestionChipActive,
                    ]}
                    activeOpacity={0.82}
                  >
                    <Text
                      style={[
                        styles.suggestionChipText,
                        submittedQuery === q && styles.suggestionChipTextActive,
                      ]}
                    >
                      {q}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          )}

          {/* Answer Area */}
          {!answer ? (
            <View style={styles.welcomeCard}>
              <Text style={styles.welcomeEmoji}>🧭</Text>
              <Text style={styles.welcomeTitle}>Instant Answers From Your Own Ledger</Text>
              <Text style={styles.welcomeBody}>
                Ask for exact spend totals by trip or category, compare two trips, find a
                specific dish printed inside a scanned receipt, or check flight miles &amp;
                hotels — all 100% offline.
              </Text>
            </View>
          ) : (
            <View style={styles.answerStack}>
              {/* Exact Hero Answer Card */}
              <View style={styles.answerCard}>
                <Text style={styles.answerHeadline}>{answer.headline}</Text>
                <Text style={styles.answerSubline}>{answer.subline}</Text>

                {answer.metrics.length > 0 && (
                  <View style={styles.metricsRow}>
                    {answer.metrics.map((m) => (
                      <View key={m.label} style={styles.metricPill}>
                        <Text style={styles.metricLabel}>{m.label}</Text>
                        <Text style={styles.metricValue}>{m.value}</Text>
                      </View>
                    ))}
                  </View>
                )}

                {/* On-Device Gemini Nano Narrative (ONLY shown when Gemini Nano is ready) */}
                {aiStatus === 'available' && answer.factSummaryForAi ? (
                  <View style={styles.aiBox}>
                    <View style={styles.aiBoxHead}>
                      <Text style={styles.aiBoxTitle}>✨ On-Device Gemini Nano</Text>
                      {!aiNarrative && !aiGenerating && (
                        <TouchableOpacity
                          onPress={() =>
                            runGeminiNarrative(submittedQuery, answer.factSummaryForAi)
                          }
                          style={styles.aiTriggerBtn}
                          activeOpacity={0.82}
                        >
                          <Text style={styles.aiTriggerText}>Summarize</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                    {aiGenerating ? (
                      <View style={styles.aiLoadingRow}>
                        <ActivityIndicator size="small" color={colors.indigo} />
                        <Text style={styles.aiLoadingText}>Writing offline summary…</Text>
                      </View>
                    ) : aiNarrative ? (
                      <Text style={styles.aiNarrativeText}>{aiNarrative}</Text>
                    ) : (
                      <Text style={styles.aiHintText}>
                        Tap Summarize for a 2-sentence offline recap grounded strictly in the
                        exact figures above.
                      </Text>
                    )}
                  </View>
                ) : null}
              </View>

              {/* Side-by-Side Trip Comparison */}
              {answer.comparison && answer.comparison.length >= 2 && (
                <View style={styles.compareRow}>
                  {answer.comparison.map((c) => (
                    <TouchableOpacity
                      key={c.trip.id}
                      onPress={() => {
                        if (onOpenTrip) {
                          onClose();
                          onOpenTrip(c.trip.id);
                        }
                      }}
                      style={styles.compareCard}
                      activeOpacity={0.85}
                    >
                      <Text style={styles.compareFlag}>{c.trip.flagEmoji || '🌍'}</Text>
                      <Text style={styles.compareTitle} numberOfLines={1}>
                        {c.trip.title}
                      </Text>
                      <Text style={styles.compareTotal}>
                        {formatMoney(c.totalSpentHome, homeCurrency)}
                      </Text>
                      <Text style={styles.compareMeta}>
                        {c.days} {c.days === 1 ? 'day' : 'days'} · {c.expenseCount}{' '}
                        {c.expenseCount === 1 ? 'item' : 'items'}
                      </Text>
                      <Text style={styles.compareMeta}>🧭 {c.distanceLabel}</Text>
                      {c.topCategory && (
                        <Text style={styles.compareMeta} numberOfLines={1}>
                          Top: {catMeta[c.topCategory.category].emoji}{' '}
                          {catMeta[c.topCategory.category].label}
                        </Text>
                      )}
                    </TouchableOpacity>
                  ))}
                </View>
              )}

              {/* Category Breakdown Bars */}
              {answer.categoryBreakdown.length > 1 && (
                <View style={styles.blockCard}>
                  <Text style={styles.sectionMicro}>CATEGORY BREAKDOWN</Text>
                  {answer.categoryBreakdown.slice(0, 6).map((b) => {
                    const m = catMeta[b.category];
                    const pct = Math.max(8, Math.round((b.amountHome / maxCatAmt) * 100));
                    return (
                      <View key={b.category} style={styles.catBarRow}>
                        <View style={styles.catBarTop}>
                          <Text style={styles.catBarLabel}>
                            {m.emoji} {m.label}{' '}
                            <Text style={styles.catBarCount}>({b.count})</Text>
                          </Text>
                          <Text style={styles.catBarAmt}>
                            {formatMoney(b.amountHome, homeCurrency)}
                          </Text>
                        </View>
                        <View style={styles.catTrack}>
                          <View
                            style={[
                              styles.catFill,
                              { width: `${pct}%`, backgroundColor: m.color },
                            ]}
                          />
                        </View>
                      </View>
                    );
                  })}
                </View>
              )}

              {/* Matched Receipts / Bills */}
              {answer.matchedExpenses.length > 0 && (
                <View style={styles.blockCard}>
                  <Text style={styles.sectionMicro}>
                    MATCHING BILLS ({answer.matchedExpenses.length})
                  </Text>
                  {answer.matchedExpenses.map((hit) => {
                    const m = catMeta[hit.expense.category];
                    const hasPhoto = Boolean(hit.expense.receiptUri);
                    return (
                      <TouchableOpacity
                        key={hit.expense.id}
                        disabled={!hasPhoto && !onOpenTrip}
                        onPress={() => {
                          if (hasPhoto && hit.expense.receiptUri) {
                            setLightboxItem({
                              title: hit.expense.merchant,
                              date: hit.expense.expenseDate,
                              amountLabel: formatMoney(
                                hit.expense.localAmount,
                                hit.expense.localCurrency
                              ),
                              receiptUri: hit.expense.receiptUri,
                              receiptRawText: hit.expense.receiptRawText,
                            });
                          } else if (onOpenTrip) {
                            onClose();
                            onOpenTrip(hit.expense.tripId);
                          }
                        }}
                        style={styles.hitRow}
                        activeOpacity={0.82}
                      >
                        <View style={[styles.hitIconBox, { backgroundColor: m.bg }]}>
                          <Text style={styles.hitIcon}>{m.emoji}</Text>
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.hitTitle} numberOfLines={1}>
                            {hit.expense.merchant}
                          </Text>
                          <Text style={styles.hitSub} numberOfLines={1}>
                            {hit.expense.expenseDate} · {hit.tripTitle}
                            {hasPhoto ? ' · 🔍 View receipt' : ''}
                          </Text>
                          {hit.ocrSnippet ? (
                            <View style={styles.ocrChip}>
                              <Text style={styles.ocrChipText} numberOfLines={1}>
                                🧾 &ldquo;{hit.ocrSnippet}&rdquo;
                              </Text>
                            </View>
                          ) : null}
                        </View>
                        <Text style={styles.hitAmount}>
                          {formatMoney(
                            hit.expense.localAmount,
                            hit.expense.localCurrency
                          )}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}

              {/* Matched Stays */}
              {answer.matchedStays.length > 0 && (
                <View style={styles.blockCard}>
                  <Text style={styles.sectionMicro}>
                    STAYS ({answer.matchedStays.length})
                  </Text>
                  {answer.matchedStays.map(({ stay, tripTitle, homeCost }) => (
                    <TouchableOpacity
                      key={stay.id}
                      onPress={() => {
                        if (onOpenTrip) {
                          onClose();
                          onOpenTrip(stay.tripId);
                        }
                      }}
                      style={styles.hitRow}
                      activeOpacity={0.82}
                    >
                      <View
                        style={[styles.hitIconBox, { backgroundColor: colors.indigoSoft }]}
                      >
                        <Text style={styles.hitIcon}>🏨</Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.hitTitle} numberOfLines={1}>
                          {stay.name}
                        </Text>
                        <Text style={styles.hitSub} numberOfLines={1}>
                          {stay.checkIn} → {stay.checkOut} ({stay.nights}n) · {tripTitle}
                        </Text>
                      </View>
                      {homeCost > 0 && (
                        <Text style={styles.hitAmount}>
                          {formatMoney(homeCost, homeCurrency)}
                        </Text>
                      )}
                    </TouchableOpacity>
                  ))}
                </View>
              )}

              {/* Matched Flights */}
              {answer.matchedFlights.length > 0 && (
                <View style={styles.blockCard}>
                  <Text style={styles.sectionMicro}>
                    FLIGHTS ({answer.matchedFlights.length})
                  </Text>
                  {answer.matchedFlights.map(({ flight, tripTitle }) => (
                    <TouchableOpacity
                      key={flight.id}
                      onPress={() => {
                        if (onOpenTrip) {
                          onClose();
                          onOpenTrip(flight.tripId);
                        }
                      }}
                      style={styles.hitRow}
                      activeOpacity={0.82}
                    >
                      <View style={[styles.hitIconBox, { backgroundColor: colors.skySoft }]}>
                        <Text style={styles.hitIcon}>✈️</Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.hitTitle} numberOfLines={1}>
                          {flight.airlineName} {flight.flightNumber} ({flight.originIata} →{' '}
                          {flight.destIata})
                        </Text>
                        <Text style={styles.hitSub} numberOfLines={1}>
                          {flight.departureTime.slice(0, 10)} · {tripTitle}
                        </Text>
                      </View>
                    </TouchableOpacity>
                  ))}
                </View>
              )}

              {/* Matched Memories */}
              {answer.matchedMemories.length > 0 && (
                <View style={styles.blockCard}>
                  <Text style={styles.sectionMicro}>
                    MEMORIES ({answer.matchedMemories.length})
                  </Text>
                  {answer.matchedMemories.map(({ memory, tripTitle }) => (
                    <TouchableOpacity
                      key={memory.id}
                      onPress={() => {
                        if (onOpenTrip) {
                          onClose();
                          onOpenTrip(memory.tripId);
                        }
                      }}
                      style={styles.hitRow}
                      activeOpacity={0.82}
                    >
                      <View
                        style={[styles.hitIconBox, { backgroundColor: colors.coralSoft }]}
                      >
                        <Text style={styles.hitIcon}>📸</Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.hitTitle} numberOfLines={1}>
                          {memory.title}
                        </Text>
                        <Text style={styles.hitSub} numberOfLines={2}>
                          {memory.capturedAt.slice(0, 10)} · {tripTitle}
                          {memory.note ? ` — ${memory.note}` : ''}
                        </Text>
                      </View>
                    </TouchableOpacity>
                  ))}
                </View>
              )}

              {/* Matched Trips */}
              {answer.matchedTrips.length > 0 &&
                !answer.comparison &&
                onOpenTrip && (
                  <View style={styles.blockCard}>
                    <Text style={styles.sectionMicro}>RELATED TRIPS</Text>
                    <View style={styles.tripPillsRow}>
                      {answer.matchedTrips.map((t) => (
                        <TouchableOpacity
                          key={t.id}
                          onPress={() => {
                            onClose();
                            onOpenTrip(t.id);
                          }}
                          style={styles.tripJumpPill}
                          activeOpacity={0.82}
                        >
                          <Text style={styles.tripJumpText}>
                            {t.flagEmoji || '🌍'} {t.title} →
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </View>
                )}
            </View>
          )}
        </ScrollView>

        <ReceiptLightboxModal
          item={lightboxItem}
          onClose={() => setLightboxItem(null)}
        />
      </View>
    </Modal>
  );
};

const createStyles = (colors: ThemeColors, shadows: ThemeShadows) =>
  StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: colors.canvas,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 18,
      paddingBottom: 10,
      gap: 10,
    },
    headerTitle: {
      fontSize: 20,
      fontWeight: '900',
      color: colors.ink,
    },
    headerSub: {
      fontSize: 11.5,
      fontWeight: '700',
      color: colors.inkMuted,
      marginTop: 2,
    },
    closeBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    closeBtnText: {
      fontSize: 15,
      fontWeight: '900',
      color: colors.ink,
    },
    scopeRow: {
      flexDirection: 'row',
      paddingHorizontal: 18,
      paddingBottom: 10,
      gap: 8,
    },
    scopeChip: {
      flexShrink: 1,
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 99,
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.border,
    },
    scopeChipActive: {
      backgroundColor: colors.coralSoft,
      borderColor: colors.coral,
    },
    scopeChipText: {
      fontSize: 12,
      fontWeight: '800',
      color: colors.inkMuted,
    },
    scopeChipTextActive: {
      color: colors.coralDark,
    },
    inputRow: {
      flexDirection: 'row',
      alignItems: 'center',
      marginHorizontal: 18,
      marginBottom: 10,
      paddingLeft: 12,
      paddingRight: 6,
      paddingVertical: 5,
      borderRadius: 16,
      backgroundColor: colors.card,
      borderWidth: 1.2,
      borderColor: colors.coralBorder,
      gap: 8,
      ...shadows.card,
    },
    inputIcon: {
      fontSize: 15,
    },
    input: {
      flex: 1,
      fontSize: 14,
      fontWeight: '600',
      color: colors.ink,
      paddingVertical: 6,
    },
    clearBtn: {
      width: 26,
      height: 26,
      borderRadius: 13,
      backgroundColor: colors.surfaceMuted,
      alignItems: 'center',
      justifyContent: 'center',
    },
    clearBtnText: {
      fontSize: 11,
      fontWeight: '900',
      color: colors.inkMuted,
    },
    askBtn: {
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 12,
    },
    askBtnText: {
      fontSize: 13,
      fontWeight: '900',
      color: '#FFFFFF',
    },
    scrollContent: {
      paddingHorizontal: 18,
      paddingTop: 4,
      gap: 14,
    },
    suggestionsWrap: {
      gap: 8,
    },
    sectionMicro: {
      fontSize: 10.5,
      fontWeight: '900',
      letterSpacing: 0.8,
      color: colors.inkSoft,
    },
    chipsWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    suggestionChip: {
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 12,
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.border,
    },
    suggestionChipActive: {
      backgroundColor: colors.coralSoft,
      borderColor: colors.coral,
    },
    suggestionChipText: {
      fontSize: 12.5,
      fontWeight: '700',
      color: colors.ink,
    },
    suggestionChipTextActive: {
      color: colors.coralDark,
      fontWeight: '800',
    },
    welcomeCard: {
      backgroundColor: colors.card,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 20,
      alignItems: 'center',
      gap: 8,
    },
    welcomeEmoji: {
      fontSize: 32,
    },
    welcomeTitle: {
      fontSize: 16,
      fontWeight: '900',
      color: colors.ink,
      textAlign: 'center',
    },
    welcomeBody: {
      fontSize: 13,
      lineHeight: 19,
      color: colors.inkMuted,
      textAlign: 'center',
    },
    answerStack: {
      gap: 12,
    },
    answerCard: {
      backgroundColor: colors.card,
      borderRadius: 20,
      borderWidth: 1.2,
      borderColor: colors.coralBorder,
      padding: 16,
      gap: 8,
      ...shadows.card,
    },
    answerHeadline: {
      fontSize: 22,
      fontWeight: '900',
      color: colors.ink,
    },
    answerSubline: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.inkMuted,
      lineHeight: 18,
    },
    metricsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      marginTop: 4,
    },
    metricPill: {
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 7,
    },
    metricLabel: {
      fontSize: 10,
      fontWeight: '800',
      color: colors.inkSoft,
      textTransform: 'uppercase',
    },
    metricValue: {
      fontSize: 14,
      fontWeight: '900',
      color: colors.ink,
      marginTop: 1,
    },
    aiBox: {
      marginTop: 6,
      backgroundColor: colors.indigoSoft,
      borderWidth: 1,
      borderColor: colors.indigoBorder,
      borderRadius: 14,
      padding: 12,
      gap: 6,
    },
    aiBoxHead: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    aiBoxTitle: {
      fontSize: 11.5,
      fontWeight: '900',
      color: colors.indigo,
    },
    aiTriggerBtn: {
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 99,
      backgroundColor: colors.indigo,
    },
    aiTriggerText: {
      fontSize: 11,
      fontWeight: '800',
      color: '#FFFFFF',
    },
    aiLoadingRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    aiLoadingText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.indigo,
    },
    aiNarrativeText: {
      fontSize: 13,
      lineHeight: 19,
      fontWeight: '600',
      color: colors.ink,
    },
    aiHintText: {
      fontSize: 12,
      color: colors.inkMuted,
    },
    compareRow: {
      flexDirection: 'row',
      gap: 10,
    },
    compareCard: {
      flex: 1,
      backgroundColor: colors.card,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 14,
      gap: 4,
    },
    compareFlag: {
      fontSize: 22,
    },
    compareTitle: {
      fontSize: 14,
      fontWeight: '900',
      color: colors.ink,
    },
    compareTotal: {
      fontSize: 17,
      fontWeight: '900',
      color: colors.coralDark,
      marginVertical: 2,
    },
    compareMeta: {
      fontSize: 11.5,
      fontWeight: '600',
      color: colors.inkMuted,
    },
    blockCard: {
      backgroundColor: colors.card,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 14,
      gap: 10,
    },
    catBarRow: {
      gap: 4,
    },
    catBarTop: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    catBarLabel: {
      fontSize: 12.5,
      fontWeight: '800',
      color: colors.ink,
    },
    catBarCount: {
      fontWeight: '600',
      color: colors.inkMuted,
    },
    catBarAmt: {
      fontSize: 12.5,
      fontWeight: '900',
      color: colors.ink,
    },
    catTrack: {
      height: 7,
      borderRadius: 99,
      backgroundColor: colors.surfaceMuted,
      overflow: 'hidden',
    },
    catFill: {
      height: '100%',
      borderRadius: 99,
    },
    hitRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 6,
      borderTopWidth: 1,
      borderTopColor: colors.borderSoft,
    },
    hitIconBox: {
      width: 36,
      height: 36,
      borderRadius: 11,
      alignItems: 'center',
      justifyContent: 'center',
    },
    hitIcon: {
      fontSize: 16,
    },
    hitTitle: {
      fontSize: 13.5,
      fontWeight: '800',
      color: colors.ink,
    },
    hitSub: {
      fontSize: 11.5,
      fontWeight: '600',
      color: colors.inkMuted,
      marginTop: 1,
    },
    hitAmount: {
      fontSize: 13.5,
      fontWeight: '900',
      color: colors.ink,
    },
    ocrChip: {
      marginTop: 4,
      alignSelf: 'flex-start',
      backgroundColor: colors.amberSoft,
      borderWidth: 1,
      borderColor: colors.amberBorder,
      borderRadius: 8,
      paddingHorizontal: 8,
      paddingVertical: 2,
    },
    ocrChipText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.amberText,
    },
    tripPillsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    tripJumpPill: {
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 12,
      backgroundColor: colors.coralSoft,
      borderWidth: 1,
      borderColor: colors.coralBorder,
    },
    tripJumpText: {
      fontSize: 12.5,
      fontWeight: '800',
      color: colors.coralDark,
    },
  });
