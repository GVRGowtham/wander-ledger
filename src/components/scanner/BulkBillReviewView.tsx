import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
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
import { CurrencySuggestionsBar } from '../forms/CurrencyField';
import { DatePickerField } from '../forms/DatePickerField';
import { PaymentMethodPicker } from '../forms/PaymentMethodPicker';
import {
  ReceiptLightboxItem,
  ReceiptLightboxModal,
} from '../modals/ReceiptLightboxModal';
import { useTheme, useThemedStyles } from '../../context/ThemeContext';
import { useKeyboardHeight } from '../../hooks/useKeyboardHeight';
import {
  BulkBillDraft,
  isDraftAmountValid,
  isDraftReadyToSave,
  MAX_BULK_BILLS,
  summarizeBatchDrafts,
} from '../../services/bulkReceiptScanner';
import {
  formatMoney,
  getCategoryMeta,
  ThemeColors,
  ThemeShadows,
} from '../../theme/tokens';
import { ExpenseCategory, Trip } from '../../types/models';

const QUICK_CATEGORIES: ExpenseCategory[] = [
  'dining',
  'fuel',
  'activities',
  'transit',
  'shopping',
  'lodging',
  'other',
];

interface Props {
  drafts: BulkBillDraft[];
  trips: Trip[];
  selectedTripId: string;
  onSelectTrip: (tripId: string) => void;
  tripCurrencies: string[];
  homeCurrency: string;
  fxRates: Record<string, number>;
  isCollabTrip: boolean;
  allShared: boolean;
  onToggleAllShared: (val: boolean) => void;
  appliedBatchCategory: ExpenseCategory | 'auto';
  onApplyCategoryToAll: (cat: ExpenseCategory | 'auto') => void;
  batchPaymentMethod?: string;
  onChangeBatchPaymentMethod?: (pm: string | undefined) => void;
  customPaymentMethods?: string[];
  onAddCustomPaymentMethod?: (label: string) => void;
  onRemoveCustomPaymentMethod?: (label: string) => void;
  onUpdateDraft: (id: string, patch: Partial<BulkBillDraft>) => void;
  onRemoveDraft: (id: string) => void;
  onRotateDraft?: (id: string) => void | Promise<void>;
  rotatingDraftId?: string | null;
  onAiCleanDraft?: (id: string) => void | Promise<void>;
  aiCleaningDraftId?: string | null;
  onAddMoreCamera: () => void;
  onAddMoreGallery: () => void;
  onBack: () => void;
  onSaveAll: () => void;
  saving: boolean;
  saveProgress: string;
}

export const BulkBillReviewView: React.FC<Props> = ({
  drafts,
  trips,
  selectedTripId,
  onSelectTrip,
  tripCurrencies,
  homeCurrency,
  fxRates,
  isCollabTrip,
  allShared,
  onToggleAllShared,
  appliedBatchCategory,
  onApplyCategoryToAll,
  batchPaymentMethod,
  onChangeBatchPaymentMethod,
  customPaymentMethods = [],
  onAddCustomPaymentMethod,
  onRemoveCustomPaymentMethod,
  onUpdateDraft,
  onRemoveDraft,
  onRotateDraft,
  rotatingDraftId = null,
  onAiCleanDraft,
  aiCleaningDraftId = null,
  onAddMoreCamera,
  onAddMoreGallery,
  onBack,
  onSaveAll,
  saving,
  saveProgress,
}) => {
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();
  const styles = useThemedStyles(createStyles);
  const keyboardHeight = useKeyboardHeight();
  const catMeta = getCategoryMeta(isDark);

  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [filterMode, setFilterMode] = useState<'all' | 'attention'>('all');
  const [lightboxDraftId, setLightboxDraftId] = useState<string | null>(null);

  const lightboxDraft = useMemo(
    () => (lightboxDraftId ? drafts.find((d) => d.id === lightboxDraftId) ?? null : null),
    [drafts, lightboxDraftId]
  );

  const lightboxItem: ReceiptLightboxItem | null = useMemo(() => {
    if (!lightboxDraft) return null;
    const idx = drafts.findIndex((d) => d.id === lightboxDraft.id);
    const hasAmt = isDraftAmountValid(lightboxDraft.amount);
    const amtNum = parseFloat(lightboxDraft.amount);
    const isReading =
      lightboxDraft.status === 'queued' || lightboxDraft.status === 'scanning';
    return {
      title: isReading
        ? `Scanning Bill #${idx + 1}…`
        : lightboxDraft.merchant || `Bill #${idx + 1}`,
      date: lightboxDraft.date,
      amountLabel:
        !isReading && hasAmt && lightboxDraft.currency
          ? formatMoney(amtNum, lightboxDraft.currency)
          : undefined,
      receiptUri: lightboxDraft.sourceUri,
      receiptRawText: lightboxDraft.rawOcrText,
    };
  }, [drafts, lightboxDraft]);

  const summary = useMemo(
    () => summarizeBatchDrafts(drafts, homeCurrency, fxRates),
    [drafts, homeCurrency, fxRates]
  );

  const attentionCount = summary.needsReviewCount + summary.duplicateCount;
  const canAddMore = drafts.length < MAX_BULK_BILLS && !saving;

  const visibleDrafts = useMemo(() => {
    if (filterMode === 'attention') {
      return drafts.filter(
        (d) =>
          (d.status !== 'queued' && d.status !== 'scanning' && !isDraftReadyToSave(d)) ||
          Boolean(d.possibleDuplicate)
      );
    }
    return drafts;
  }, [drafts, filterMode]);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
    Haptics.selectionAsync().catch(() => {});
  };

  const canSave =
    !saving &&
    summary.selectedCount > 0 &&
    summary.selectedInvalidCount === 0 &&
    summary.scanningCount === 0;

  return (
    <View style={styles.root}>
      {/* TOP BAR */}
      <View style={[styles.topBar, { paddingTop: Math.max(insets.top + 8, 48) }]}>
        <TouchableOpacity
          onPress={onBack}
          disabled={saving}
          style={styles.backBtn}
          activeOpacity={0.85}
        >
          <Text style={styles.backBtnText}>← Back</Text>
        </TouchableOpacity>
        <View style={styles.topCenter}>
          <Text style={styles.topTitle} numberOfLines={1}>
            📚 Bulk Bills ({drafts.length}/{MAX_BULK_BILLS})
          </Text>
          {summary.scanningCount > 0 ? (
            <Text style={styles.topSub}>
              ⏳ Reading {summary.scanningCount} left…
            </Text>
          ) : (
            <Text style={styles.topSub}>
              Tap any bill to tweak · check to save
            </Text>
          )}
        </View>
        <View style={{ width: 64 }} />
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: Math.max(150, keyboardHeight + 130) },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* BATCH CONTROLS CARD: TRIP + OPTIONAL APPLY-CATEGORY-TO-ALL + SHARED */}
        <View style={styles.batchCard}>
          <View style={styles.batchHeaderRow}>
            <Text style={styles.sectionLabel}>Save all bills to trip</Text>
            {canAddMore && (
              <View style={styles.addMoreRow}>
                <TouchableOpacity
                  onPress={onAddMoreCamera}
                  style={styles.miniAddBtn}
                  activeOpacity={0.85}
                >
                  <Text style={styles.miniAddText}>📷 +Snap</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={onAddMoreGallery}
                  style={styles.miniAddBtn}
                  activeOpacity={0.85}
                >
                  <Text style={styles.miniAddText}>🖼️ +Gallery</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>

          {trips.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.tripChipRow}
            >
              {trips.map((t) => {
                const active = t.id === selectedTripId;
                return (
                  <TouchableOpacity
                    key={t.id}
                    onPress={() => {
                      onSelectTrip(t.id);
                      Haptics.selectionAsync().catch(() => {});
                    }}
                    style={[styles.tripChip, active && styles.tripChipActive]}
                    activeOpacity={0.85}
                  >
                    <Text
                      style={[
                        styles.tripChipTitle,
                        active && styles.tripChipTitleActive,
                      ]}
                      numberOfLines={1}
                    >
                      {t.title}
                    </Text>
                    <Text
                      style={[
                        styles.tripChipDates,
                        active && styles.tripChipDatesActive,
                      ]}
                    >
                      {t.startDate} → {t.endDate}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          ) : (
            <Text style={styles.noTripsHint}>
              No trips yet — saving will automatically create a new trip from your bill dates.
            </Text>
          )}

          {/* Optional Apply Category to All */}
          <Text style={[styles.sectionLabel, { marginTop: 12 }]}>
            Category (auto-detected per bill · optional apply to all)
          </Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.catChipRow}
          >
            <TouchableOpacity
              onPress={() => {
                onApplyCategoryToAll('auto');
                Haptics.selectionAsync().catch(() => {});
              }}
              style={[
                styles.catChip,
                appliedBatchCategory === 'auto' && styles.catChipActive,
              ]}
              activeOpacity={0.85}
            >
              <Text
                style={[
                  styles.catChipText,
                  appliedBatchCategory === 'auto' && styles.catChipTextActive,
                ]}
              >
                ✨ Auto (per bill)
              </Text>
            </TouchableOpacity>
            {QUICK_CATEGORIES.map((cat) => {
              const meta = catMeta[cat];
              const active = appliedBatchCategory === cat;
              return (
                <TouchableOpacity
                  key={cat}
                  onPress={() => {
                    onApplyCategoryToAll(cat);
                    Haptics.selectionAsync().catch(() => {});
                  }}
                  style={[styles.catChip, active && styles.catChipActive]}
                  activeOpacity={0.85}
                >
                  <Text
                    style={[
                      styles.catChipText,
                      active && styles.catChipTextActive,
                    ]}
                  >
                    {meta.emoji} All {meta.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          {/* Optional Shared Toggle for Collaborative Trips */}
          {onChangeBatchPaymentMethod && (
            <PaymentMethodPicker
              label="Apply Payment Method to Batch (Optional)"
              value={batchPaymentMethod}
              onChange={onChangeBatchPaymentMethod}
              customMethods={customPaymentMethods}
              onAddCustom={onAddCustomPaymentMethod}
              onRemoveCustom={onRemoveCustomPaymentMethod}
              compact
            />
          )}

          {isCollabTrip && (
            <TouchableOpacity
              onPress={() => {
                onToggleAllShared(!allShared);
                Haptics.selectionAsync().catch(() => {});
              }}
              style={[styles.sharedBar, allShared && styles.sharedBarActive]}
              activeOpacity={0.85}
            >
              <Text style={styles.sharedBarText}>
                {allShared
                  ? '🤝 Marking all saved bills as Shared with co-travelers'
                  : '🔒 Saving all bills as Personal (tap to share with trip)'}
              </Text>
            </TouchableOpacity>
          )}
        </View>

        {/* STATUS FILTER PILLS */}
        <View style={styles.filterStrip}>
          <TouchableOpacity
            onPress={() => setFilterMode('all')}
            style={[styles.filterPill, filterMode === 'all' && styles.filterPillActive]}
            activeOpacity={0.85}
          >
            <Text
              style={[
                styles.filterPillText,
                filterMode === 'all' && styles.filterPillTextActive,
              ]}
            >
              All ({summary.total}) · ✅ {summary.readyCount} Ready
            </Text>
          </TouchableOpacity>

          {attentionCount > 0 && (
            <TouchableOpacity
              onPress={() =>
                setFilterMode((prev) => (prev === 'attention' ? 'all' : 'attention'))
              }
              style={[
                styles.filterPill,
                styles.filterPillWarn,
                filterMode === 'attention' && styles.filterPillWarnActive,
              ]}
              activeOpacity={0.85}
            >
              <Text
                style={[
                  styles.filterPillText,
                  styles.filterPillWarnText,
                  filterMode === 'attention' && { color: '#FFFFFF' },
                ]}
              >
                ⚠️ Check ({attentionCount})
              </Text>
            </TouchableOpacity>
          )}
        </View>

        {/* BILL QUEUE CARDS */}
        {visibleDrafts.map((draft, idx) => {
          const isScanning = draft.status === 'queued' || draft.status === 'scanning';
          const isReady = isDraftReadyToSave(draft);
          const isExpanded =
            Boolean(expandedIds[draft.id]) ||
            (!isScanning && !isReady && expandedIds[draft.id] !== false);
          const meta = catMeta[draft.category];
          const amtNum = parseFloat(draft.amount);
          const hasValidAmt = isDraftAmountValid(draft.amount);

          return (
            <View
              key={draft.id}
              style={[
                styles.billCard,
                !isScanning && !isReady && styles.billCardWarn,
                draft.possibleDuplicate && !draft.selected && styles.billCardDup,
                !draft.selected && !isScanning && isReady && !draft.possibleDuplicate && styles.billCardMuted,
              ]}
            >
              <View style={styles.billTopRow}>
                {/* Checkbox */}
                <TouchableOpacity
                  onPress={() => {
                    if (isScanning) return;
                    if (!isReady && !draft.selected) {
                      setExpandedIds((prev) => ({ ...prev, [draft.id]: true }));
                      return;
                    }
                    onUpdateDraft(draft.id, { selected: !draft.selected });
                    Haptics.selectionAsync().catch(() => {});
                  }}
                  style={[
                    styles.checkbox,
                    draft.selected && styles.checkboxChecked,
                    isScanning && { opacity: 0.4 },
                  ]}
                  hitSlop={8}
                  activeOpacity={0.8}
                >
                  {draft.selected && <Text style={styles.checkmark}>✓</Text>}
                </TouchableOpacity>

                {/* Thumbnail (tap to zoom in full-screen lightbox) */}
                <TouchableOpacity
                  onPress={() => setLightboxDraftId(draft.id)}
                  style={styles.thumbWrap}
                  activeOpacity={0.85}
                >
                  <Image
                    key={draft.sourceUri}
                    source={{ uri: draft.sourceUri }}
                    style={styles.thumbImg}
                  />
                  <View style={styles.thumbZoomTag}>
                    <Text style={styles.thumbZoomText}>🔍</Text>
                  </View>
                </TouchableOpacity>

                {/* Main Summary */}
                <TouchableOpacity
                  onPress={() => !isScanning && toggleExpand(draft.id)}
                  style={styles.billInfo}
                  activeOpacity={0.85}
                >
                  <View style={styles.statusRow}>
                    {isScanning ? (
                      <View style={[styles.statusBadge, styles.badgeScanning]}>
                        <ActivityIndicator size="small" color={colors.coral} />
                        <Text style={styles.badgeScanningText}>Reading bill…</Text>
                      </View>
                    ) : draft.possibleDuplicate ? (
                      <View style={[styles.statusBadge, styles.badgeDup]}>
                        <Text style={styles.badgeDupText}>🔁 Possible duplicate</Text>
                      </View>
                    ) : isReady ? (
                      <View style={[styles.statusBadge, styles.badgeReady]}>
                        <Text style={styles.badgeReadyText}>✅ Ready</Text>
                      </View>
                    ) : (
                      <View style={[styles.statusBadge, styles.badgeWarn]}>
                        <Text style={styles.badgeWarnText}>
                          {!hasValidAmt
                            ? '⚠️ Needs amount'
                            : '⚠️ Pick currency'}
                        </Text>
                      </View>
                    )}

                    <TouchableOpacity
                      onPress={() => {
                        onRemoveDraft(draft.id);
                        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                      }}
                      hitSlop={10}
                      style={styles.removeBtn}
                    >
                      <Text style={styles.removeBtnText}>✕</Text>
                    </TouchableOpacity>
                  </View>

                  <View style={styles.merchantAmtRow}>
                    <Text style={styles.merchantText} numberOfLines={1}>
                      {isScanning ? `Bill #${idx + 1}` : draft.merchant || 'Travel Expense'}
                    </Text>
                    <Text
                      style={[
                        styles.amountText,
                        !hasValidAmt && styles.amountMissingText,
                      ]}
                    >
                      {hasValidAmt
                        ? formatMoney(amtNum, draft.currency || homeCurrency)
                        : '—'}
                    </Text>
                  </View>

                  {!isScanning && (
                    <View style={styles.metaRow}>
                      <View style={[styles.catBadge, { backgroundColor: meta.bg }]}>
                        <Text style={[styles.catBadgeText, { color: meta.color }]}>
                          {meta.emoji} {meta.label}
                        </Text>
                      </View>
                      <Text style={styles.dateText}>{draft.date}</Text>
                      {draft.dateSource === 'exif' && (
                        <View style={styles.exifTag}>
                          <Text style={styles.exifTagText}>📷 Photo date</Text>
                        </View>
                      )}
                      <Text style={styles.expandHint}>
                        {isExpanded ? 'Hide ▲' : 'Edit ▾'}
                      </Text>
                    </View>
                  )}
                </TouchableOpacity>
              </View>

              {/* Duplicate Warning Banner */}
              {!isScanning && draft.possibleDuplicate && (
                <View style={styles.dupBanner}>
                  <Text style={styles.dupBannerText}>
                    Matches{' '}
                    <Text style={{ fontWeight: '800' }}>
                      {draft.possibleDuplicate.merchant}
                    </Text>{' '}
                    ({formatMoney(
                      draft.possibleDuplicate.localAmount,
                      draft.possibleDuplicate.localCurrency
                    )}{' '}
                    on {draft.possibleDuplicate.expenseDate})
                    {draft.possibleDuplicate.source === 'batch'
                      ? ' earlier in this batch'
                      : ' already in this trip'}
                    . {draft.selected ? 'Included anyway.' : 'Unchecked — tap box to include.'}
                  </Text>
                </View>
              )}

              {/* OCR Error Hint */}
              {!isScanning && draft.errorMessage && (
                <Text style={styles.errorHint}>{draft.errorMessage}</Text>
              )}

              {/* 1-Tap Money Candidates right on the card */}
              {!isScanning && draft.candidates.length > 1 && (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.candRow}
                >
                  <Text style={styles.candLabel}>Amounts:</Text>
                  {draft.candidates.map((cand, cIdx) => {
                    const isPicked =
                      hasValidAmt && Math.abs(amtNum - cand.amount) < 0.005;
                    return (
                      <TouchableOpacity
                        key={`${draft.id}_cand_${cIdx}`}
                        onPress={() => {
                          onUpdateDraft(draft.id, {
                            amount: String(cand.amount),
                            selected:
                              !draft.possibleDuplicate &&
                              draft.currency.trim().length === 3 &&
                              !draft.needsCurrencyPick,
                          });
                          Haptics.selectionAsync().catch(() => {});
                        }}
                        style={[
                          styles.candChip,
                          isPicked && styles.candChipActive,
                        ]}
                        activeOpacity={0.85}
                      >
                        <Text
                          style={[
                            styles.candChipText,
                            isPicked && styles.candChipTextActive,
                          ]}
                        >
                          {cand.label ? `${cand.label} · ` : ''}
                          {formatMoney(cand.amount, draft.currency || cand.currency || homeCurrency)}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              )}

              {/* EXPANDABLE INLINE EDITOR */}
              {!isScanning && isExpanded && (
                <View style={styles.editorBox}>
                  <Text style={styles.fieldLabel}>Merchant / Place</Text>
                  <TextInput
                    value={draft.merchant}
                    onChangeText={(v) => onUpdateDraft(draft.id, { merchant: v })}
                    placeholder="e.g. Coorg Coffee Estate"
                    placeholderTextColor={colors.inkSoft}
                    style={styles.input}
                  />

                  <View style={styles.twoCol}>
                    <View style={{ flex: 1.3 }}>
                      <Text style={styles.fieldLabel}>Amount</Text>
                      <TextInput
                        value={draft.amount}
                        onChangeText={(v) => {
                          const valid = isDraftAmountValid(v);
                          onUpdateDraft(draft.id, {
                            amount: v,
                            selected:
                              valid &&
                              draft.currency.trim().length === 3 &&
                              !draft.needsCurrencyPick &&
                              !draft.possibleDuplicate,
                          });
                        }}
                        keyboardType="decimal-pad"
                        placeholder="0.00"
                        placeholderTextColor={colors.inkSoft}
                        style={[
                          styles.input,
                          !hasValidAmt && styles.inputWarn,
                        ]}
                      />
                    </View>
                    <View style={{ flex: 0.9 }}>
                      <Text style={styles.fieldLabel}>Currency</Text>
                      <TextInput
                        value={draft.currency}
                        onChangeText={(v) => {
                          const clean = v.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
                          onUpdateDraft(draft.id, {
                            currency: clean,
                            needsCurrencyPick: clean.length !== 3,
                            userEditedCurrency: true,
                            selected:
                              clean.length === 3 &&
                              isDraftAmountValid(draft.amount) &&
                              !draft.possibleDuplicate,
                          });
                        }}
                        autoCapitalize="characters"
                        maxLength={3}
                        placeholder="INR"
                        placeholderTextColor={colors.inkSoft}
                        style={[
                          styles.input,
                          draft.needsCurrencyPick && styles.inputWarn,
                        ]}
                      />
                    </View>
                  </View>

                  <CurrencySuggestionsBar
                    value={draft.currency}
                    onSelect={(code) => {
                      onUpdateDraft(draft.id, {
                        currency: code,
                        needsCurrencyPick: false,
                        userEditedCurrency: true,
                        selected:
                          isDraftAmountValid(draft.amount) &&
                          !draft.possibleDuplicate,
                      });
                    }}
                    tripCurrencies={tripCurrencies}
                    homeCurrency={homeCurrency}
                    needsPick={draft.needsCurrencyPick}
                  />

                  <Text style={[styles.fieldLabel, { marginTop: 10 }]}>Category</Text>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.inlineCatRow}
                  >
                    {QUICK_CATEGORIES.map((cat) => {
                      const m = catMeta[cat];
                      const active = draft.category === cat;
                      return (
                        <TouchableOpacity
                          key={cat}
                          onPress={() => {
                            onUpdateDraft(draft.id, { category: cat });
                            Haptics.selectionAsync().catch(() => {});
                          }}
                          style={[
                            styles.inlineCatPill,
                            active && {
                              backgroundColor: m.bg,
                              borderColor: m.color,
                            },
                          ]}
                          activeOpacity={0.85}
                        >
                          <Text
                            style={[
                              styles.inlineCatText,
                              active && { color: m.color, fontWeight: '800' },
                            ]}
                          >
                            {m.emoji} {m.label}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>

                  <View style={{ marginTop: 10 }}>
                    <DatePickerField
                      label="Bill Date"
                      value={draft.date}
                      onChange={(iso) =>
                        onUpdateDraft(draft.id, { date: iso, dateSource: 'ocr' })
                      }
                      compact
                    />
                  </View>

                  {(onRotateDraft || (onAiCleanDraft && draft.rawOcrText)) && (
                    <View style={styles.inlineToolsRow}>
                      {onRotateDraft && (
                        <TouchableOpacity
                          onPress={() => {
                            if (rotatingDraftId !== draft.id) {
                              Haptics.selectionAsync().catch(() => {});
                              onRotateDraft(draft.id);
                            }
                          }}
                          disabled={rotatingDraftId === draft.id || isScanning}
                          style={[
                            styles.rotateInlineBtn,
                            { flex: 1 },
                            (rotatingDraftId === draft.id || isScanning) && { opacity: 0.6 },
                          ]}
                          activeOpacity={0.85}
                        >
                          {rotatingDraftId === draft.id ? (
                            <ActivityIndicator size="small" color={colors.coral} />
                          ) : null}
                          <Text style={styles.rotateInlineBtnText} numberOfLines={1}>
                            {rotatingDraftId === draft.id
                              ? 'Rotating…'
                              : '↻ Rotate 90° & Re-scan'}
                          </Text>
                        </TouchableOpacity>
                      )}

                      {onAiCleanDraft && draft.rawOcrText ? (
                        <TouchableOpacity
                          onPress={() => {
                            if (aiCleaningDraftId !== draft.id) {
                              Haptics.selectionAsync().catch(() => {});
                              onAiCleanDraft(draft.id);
                            }
                          }}
                          disabled={aiCleaningDraftId === draft.id || isScanning}
                          style={[
                            styles.aiCleanInlineBtn,
                            (aiCleaningDraftId === draft.id || isScanning) && { opacity: 0.6 },
                          ]}
                          activeOpacity={0.85}
                        >
                          {aiCleaningDraftId === draft.id ? (
                            <ActivityIndicator
                              size="small"
                              color={isDark ? '#E9D5FF' : '#6D28D9'}
                            />
                          ) : null}
                          <Text style={styles.aiCleanInlineBtnText} numberOfLines={1}>
                            {aiCleaningDraftId === draft.id ? 'Cleaning…' : '🪄 AI Clean'}
                          </Text>
                        </TouchableOpacity>
                      ) : null}
                    </View>
                  )}
                </View>
              )}
            </View>
          );
        })}

        {visibleDrafts.length === 0 && (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>
              {filterMode === 'attention'
                ? '🎉 All bills look great!'
                : 'No bills in batch'}
            </Text>
            {filterMode === 'attention' && (
              <TouchableOpacity
                onPress={() => setFilterMode('all')}
                style={styles.showAllBtn}
              >
                <Text style={styles.showAllBtnText}>Show all {summary.total} bills</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </ScrollView>

      {/* STICKY BOTTOM SAVE BAR */}
      <View
        style={[
          styles.footerBar,
          { paddingBottom: Math.max(insets.bottom + 12, 20) },
        ]}
      >
        <View style={styles.footerSummaryRow}>
          <Text style={styles.footerCount}>
            {summary.selectedCount} of {summary.total} selected
            {summary.total - summary.selectedCount > 0
              ? ` · ${summary.total - summary.selectedCount} skipped`
              : ''}
          </Text>
          {summary.selectedCount > 0 && summary.selectedTotalHome > 0 && (
            <Text style={styles.footerTotal}>
              ≈ {formatMoney(summary.selectedTotalHome, homeCurrency)}
            </Text>
          )}
        </View>

        <TouchableOpacity
          onPress={onSaveAll}
          disabled={!canSave}
          activeOpacity={0.9}
        >
          <LinearGradient
            colors={canSave ? ['#F97316', '#F43F5E'] : ['#94A3B8', '#94A3B8']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={styles.saveBtn}
          >
            <Text style={styles.saveBtnText}>
              {saving
                ? saveProgress || '⏳ Saving bills…'
                : summary.scanningCount > 0
                ? `⏳ Waiting for ${summary.scanningCount} bill${summary.scanningCount === 1 ? '' : 's'}…`
                : summary.selectedCount === 0
                ? 'Check at least 1 ready bill to save'
                : `Save ${summary.selectedCount} ${summary.selectedCount === 1 ? 'Bill' : 'Bills'} to Spend Ledger`}
            </Text>
          </LinearGradient>
        </TouchableOpacity>
      </View>

      {/* FULL-SCREEN PINCH-ZOOM LIGHTBOX FOR INSPECTING ANY BILL */}
      <ReceiptLightboxModal
        item={lightboxItem}
        onClose={() => setLightboxDraftId(null)}
        onRotate90={
          onRotateDraft && lightboxDraft
            ? () => {
                Haptics.selectionAsync().catch(() => {});
                return onRotateDraft(lightboxDraft.id);
              }
            : undefined
        }
        rotating={Boolean(
          lightboxDraft &&
            (rotatingDraftId === lightboxDraft.id ||
              lightboxDraft.status === 'queued' ||
              lightboxDraft.status === 'scanning')
        )}
      />
    </View>
  );
};

const createStyles = (colors: ThemeColors, shadows: ThemeShadows) =>
  StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: colors.canvas,
    },
    topBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingBottom: 12,
      backgroundColor: colors.card,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    backBtn: {
      paddingVertical: 6,
      paddingHorizontal: 10,
      borderRadius: 12,
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1,
      borderColor: colors.border,
    },
    backBtnText: {
      fontSize: 13,
      fontWeight: '800',
      color: colors.ink,
    },
    topCenter: {
      flex: 1,
      alignItems: 'center',
      paddingHorizontal: 8,
    },
    topTitle: {
      fontSize: 16,
      fontWeight: '900',
      color: colors.ink,
    },
    topSub: {
      fontSize: 11,
      fontWeight: '600',
      color: colors.inkMuted,
      marginTop: 2,
    },
    scroll: {
      flex: 1,
    },
    content: {
      padding: 14,
      gap: 12,
    },
    batchCard: {
      backgroundColor: colors.card,
      borderRadius: 18,
      padding: 14,
      borderWidth: 1,
      borderColor: colors.border,
      ...shadows.card,
    },
    batchHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 8,
    },
    sectionLabel: {
      fontSize: 11,
      fontWeight: '800',
      color: colors.inkMuted,
      textTransform: 'uppercase',
      letterSpacing: 0.4,
    },
    addMoreRow: {
      flexDirection: 'row',
      gap: 6,
    },
    miniAddBtn: {
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 10,
      backgroundColor: colors.coralSoft,
    },
    miniAddText: {
      fontSize: 11,
      fontWeight: '800',
      color: colors.coral,
    },
    tripChipRow: {
      gap: 8,
      paddingVertical: 2,
    },
    tripChip: {
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 12,
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1,
      borderColor: colors.border,
      maxWidth: 200,
    },
    tripChipActive: {
      backgroundColor: colors.coralSoft,
      borderColor: colors.coral,
    },
    tripChipTitle: {
      fontSize: 13,
      fontWeight: '800',
      color: colors.ink,
    },
    tripChipTitleActive: {
      color: colors.coral,
    },
    tripChipDates: {
      fontSize: 10,
      fontWeight: '600',
      color: colors.inkMuted,
      marginTop: 2,
    },
    tripChipDatesActive: {
      color: colors.coral,
    },
    noTripsHint: {
      fontSize: 12,
      color: colors.inkMuted,
      lineHeight: 17,
    },
    catChipRow: {
      gap: 6,
      marginTop: 6,
      paddingVertical: 2,
    },
    catChip: {
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1,
      borderColor: colors.border,
    },
    catChipActive: {
      backgroundColor: colors.coral,
      borderColor: colors.coral,
    },
    catChipText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.ink,
    },
    catChipTextActive: {
      color: '#FFFFFF',
    },
    sharedBar: {
      marginTop: 12,
      paddingHorizontal: 12,
      paddingVertical: 9,
      borderRadius: 12,
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1,
      borderColor: colors.border,
    },
    sharedBarActive: {
      backgroundColor: colors.emeraldSoft,
      borderColor: colors.emerald,
    },
    sharedBarText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.ink,
    },
    filterStrip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    filterPill: {
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 999,
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.border,
    },
    filterPillActive: {
      backgroundColor: colors.ink,
      borderColor: colors.ink,
    },
    filterPillText: {
      fontSize: 12,
      fontWeight: '800',
      color: colors.inkMuted,
    },
    filterPillTextActive: {
      color: colors.card,
    },
    filterPillWarn: {
      backgroundColor: colors.amberSoft,
      borderColor: colors.amber,
    },
    filterPillWarnActive: {
      backgroundColor: colors.amber,
      borderColor: colors.amber,
    },
    filterPillWarnText: {
      color: colors.amberText,
    },
    billCard: {
      backgroundColor: colors.card,
      borderRadius: 16,
      padding: 12,
      borderWidth: 1,
      borderColor: colors.border,
      ...shadows.card,
    },
    billCardWarn: {
      borderColor: colors.amber,
    },
    billCardDup: {
      borderColor: colors.amber,
      opacity: 0.92,
    },
    billCardMuted: {
      opacity: 0.65,
    },
    billTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    checkbox: {
      width: 24,
      height: 24,
      borderRadius: 8,
      borderWidth: 2,
      borderColor: colors.border,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.surfaceMuted,
    },
    checkboxChecked: {
      backgroundColor: colors.coral,
      borderColor: colors.coral,
    },
    checkmark: {
      color: '#FFFFFF',
      fontSize: 13,
      fontWeight: '900',
    },
    thumbWrap: {
      width: 52,
      height: 66,
      borderRadius: 10,
      overflow: 'hidden',
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1,
      borderColor: colors.border,
    },
    thumbImg: {
      width: '100%',
      height: '100%',
    },
    thumbZoomTag: {
      position: 'absolute',
      right: 3,
      bottom: 3,
      backgroundColor: 'rgba(0,0,0,0.58)',
      borderRadius: 6,
      paddingHorizontal: 3,
      paddingVertical: 1,
    },
    thumbZoomText: {
      fontSize: 9,
    },
    billInfo: {
      flex: 1,
      gap: 4,
    },
    statusRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    statusBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 999,
    },
    badgeScanning: {
      backgroundColor: colors.coralSoft,
    },
    badgeScanningText: {
      fontSize: 10,
      fontWeight: '800',
      color: colors.coral,
    },
    badgeReady: {
      backgroundColor: colors.emeraldSoft,
    },
    badgeReadyText: {
      fontSize: 10,
      fontWeight: '800',
      color: colors.emeraldText,
    },
    badgeWarn: {
      backgroundColor: colors.amberSoft,
    },
    badgeWarnText: {
      fontSize: 10,
      fontWeight: '800',
      color: colors.amberText,
    },
    badgeDup: {
      backgroundColor: colors.amberSoft,
    },
    badgeDupText: {
      fontSize: 10,
      fontWeight: '800',
      color: colors.amberText,
    },
    removeBtn: {
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    removeBtnText: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.inkSoft,
    },
    merchantAmtRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    merchantText: {
      flex: 1,
      fontSize: 14,
      fontWeight: '800',
      color: colors.ink,
    },
    amountText: {
      fontSize: 15,
      fontWeight: '900',
      color: colors.ink,
    },
    amountMissingText: {
      color: colors.amberText,
    },
    metaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 6,
    },
    catBadge: {
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 8,
    },
    catBadgeText: {
      fontSize: 10,
      fontWeight: '800',
    },
    dateText: {
      fontSize: 11,
      fontWeight: '600',
      color: colors.inkMuted,
    },
    exifTag: {
      paddingHorizontal: 6,
      paddingVertical: 1,
      borderRadius: 6,
      backgroundColor: colors.skySoft,
    },
    exifTagText: {
      fontSize: 9,
      fontWeight: '800',
      color: colors.sky,
    },
    expandHint: {
      marginLeft: 'auto',
      fontSize: 11,
      fontWeight: '800',
      color: colors.coral,
    },
    dupBanner: {
      marginTop: 8,
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: 10,
      backgroundColor: colors.amberSoft,
    },
    dupBannerText: {
      fontSize: 11,
      color: colors.ink,
      lineHeight: 16,
    },
    errorHint: {
      marginTop: 6,
      fontSize: 11,
      color: colors.amberText,
      fontWeight: '600',
    },
    candRow: {
      marginTop: 8,
      gap: 6,
      alignItems: 'center',
    },
    candLabel: {
      fontSize: 10,
      fontWeight: '800',
      color: colors.inkMuted,
    },
    candChip: {
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1,
      borderColor: colors.border,
    },
    candChipActive: {
      backgroundColor: colors.coralSoft,
      borderColor: colors.coral,
    },
    candChipText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.ink,
    },
    candChipTextActive: {
      color: colors.coral,
      fontWeight: '800',
    },
    editorBox: {
      marginTop: 10,
      paddingTop: 10,
      borderTopWidth: 1,
      borderTopColor: colors.border,
      gap: 6,
    },
    fieldLabel: {
      fontSize: 11,
      fontWeight: '800',
      color: colors.inkMuted,
      marginBottom: 2,
    },
    input: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 9,
      fontSize: 14,
      fontWeight: '700',
      color: colors.ink,
      borderWidth: 1,
      borderColor: colors.border,
    },
    inputWarn: {
      borderColor: colors.amber,
    },
    twoCol: {
      flexDirection: 'row',
      gap: 8,
      marginTop: 4,
    },
    inlineCatRow: {
      gap: 6,
      paddingVertical: 2,
    },
    inlineCatPill: {
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1,
      borderColor: colors.border,
    },
    inlineCatText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.ink,
    },
    emptyBox: {
      paddingVertical: 32,
      alignItems: 'center',
      gap: 10,
    },
    emptyTitle: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.inkMuted,
    },
    showAllBtn: {
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 12,
      backgroundColor: colors.coralSoft,
    },
    showAllBtnText: {
      fontSize: 12,
      fontWeight: '800',
      color: colors.coral,
    },
    footerBar: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: colors.card,
      borderTopWidth: 1,
      borderTopColor: colors.border,
      paddingHorizontal: 16,
      paddingTop: 10,
      gap: 8,
    },
    footerSummaryRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    footerCount: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.inkMuted,
    },
    footerTotal: {
      fontSize: 14,
      fontWeight: '900',
      color: colors.ink,
    },
    saveBtn: {
      borderRadius: 16,
      paddingVertical: 14,
      alignItems: 'center',
      justifyContent: 'center',
    },
    saveBtnText: {
      fontSize: 15,
      fontWeight: '900',
      color: '#FFFFFF',
    },
    inlineToolsRow: {
      marginTop: 12,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    rotateInlineBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingVertical: 9,
      paddingHorizontal: 10,
      borderRadius: 12,
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1,
      borderColor: colors.border,
    },
    rotateInlineBtnText: {
      fontSize: 12,
      fontWeight: '800',
      color: colors.coral,
    },
    aiCleanInlineBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingVertical: 9,
      paddingHorizontal: 12,
      borderRadius: 12,
      backgroundColor: colors.indigoSoft,
      borderWidth: 1,
      borderColor: colors.indigoBorder,
    },
    aiCleanInlineBtnText: {
      fontSize: 12,
      fontWeight: '800',
      color: colors.indigo,
    },
  });
