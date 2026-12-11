import React, { useMemo, useState } from 'react';
import {
  Alert,
  Linking,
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
import { generateId, getTripDayProgress } from '../../db/database';
import {
  buildNewPackingItemsFromTemplate,
  buildPlanPlaceMapsUrl,
  buildTemplateFromChecklist,
  BUILT_IN_PACKING_TEMPLATES,
  PACKING_CATEGORY_META,
  PLAN_PLACE_CATEGORY_META,
  suggestPackingForTrip,
} from '../../services/planAndPackingService';
import { ThemeColors } from '../../theme/tokens';
import {
  Flight,
  PackingCategory,
  PackingItem,
  PackingTemplate,
  PlanPlaceCategory,
  TransportLeg,
  Trip,
  TripPlanPlace,
} from '../../types/models';
import { BottomSheetModal } from '../layout/BottomSheetModal';

interface TripPlanTabProps {
  trip: Trip;
  flights: Flight[];
  transports: TransportLeg[];
  isInternational: boolean;
  canEdit: boolean;
}

const PLACE_CATEGORIES: PlanPlaceCategory[] = [
  'sight',
  'food',
  'cafe',
  'activity',
  'shop',
  'other',
];

const PACKING_CATEGORIES: PackingCategory[] = [
  'essentials',
  'documents',
  'clothing',
  'tech',
  'toiletries',
  'road_trip',
  'other',
];

const TEMPLATE_EMOJIS = ['🎒', '🚗', '✈️', '🏔️', '🏖️', '🚆', '💼', '🌧️'];

export const TripPlanTab: React.FC<TripPlanTabProps> = ({
  trip,
  flights,
  transports,
  isInternational,
  canEdit,
}) => {
  const {
    allPlanPlaces,
    addPlanPlace,
    editPlanPlace,
    removePlanPlace,
    allPackingItems,
    addPackingItem,
    addPackingItemsBatch,
    editPackingItem,
    removePackingItem,
    packingTemplates,
    savePackingTemplate,
    removePackingTemplate,
  } = useApp();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const [subMode, setSubMode] = useState<'places' | 'packing'>('places');
  const [selectedDayFilter, setSelectedDayFilter] = useState<'all' | 'anytime' | number>('all');

  // Add/Edit Place modal state
  const [placeModalOpen, setPlaceModalOpen] = useState(false);
  const [editingPlace, setEditingPlace] = useState<TripPlanPlace | null>(null);
  const [placeTitle, setPlaceTitle] = useState('');
  const [placeCat, setPlaceCat] = useState<PlanPlaceCategory>('sight');
  const [placeDay, setPlaceDay] = useState<number | undefined>(undefined);
  const [placeTimeHint, setPlaceTimeHint] = useState('');
  const [placeAddress, setPlaceAddress] = useState('');
  const [placeMapUrl, setPlaceMapUrl] = useState('');
  const [placeNotes, setPlaceNotes] = useState('');

  // Packing quick-add & Save Template modal state
  const [newItemLabel, setNewItemLabel] = useState('');
  const [newItemCat, setNewItemCat] = useState<PackingCategory>('essentials');
  const [showTemplatesDrawer, setShowTemplatesDrawer] = useState(false);
  const [saveTplModalOpen, setSaveTplModalOpen] = useState(false);
  const [tplName, setTplName] = useState('');
  const [tplEmoji, setTplEmoji] = useState('🎒');

  const { totalDays } = getTripDayProgress(trip);
  const dayNumbers = useMemo(
    () => Array.from({ length: Math.min(30, Math.max(1, totalDays)) }, (_, i) => i + 1),
    [totalDays]
  );

  const places = useMemo(
    () => allPlanPlaces.filter((p) => p.tripId === trip.id),
    [allPlanPlaces, trip.id]
  );
  const packingItems = useMemo(
    () => allPackingItems.filter((i) => i.tripId === trip.id),
    [allPackingItems, trip.id]
  );

  const filteredPlaces = useMemo(() => {
    const base =
      selectedDayFilter === 'all'
        ? places
        : selectedDayFilter === 'anytime'
          ? places.filter((p) => p.dayNumber === undefined || p.dayNumber === null)
          : places.filter((p) => p.dayNumber === selectedDayFilter);
    return [...base].sort((a, b) => {
      if (a.visited !== b.visited) return a.visited ? 1 : -1;
      const da = a.dayNumber ?? 9999;
      const db = b.dayNumber ?? 9999;
      if (da !== db) return da - db;
      return a.sortOrder - b.sortOrder;
    });
  }, [places, selectedDayFilter]);

  const packingSuggestion = useMemo(
    () => suggestPackingForTrip({ trip, flights, transports, isInternational }),
    [trip, flights, transports, isInternational]
  );

  const allTemplates = useMemo(
    () => [...BUILT_IN_PACKING_TEMPLATES, ...packingTemplates],
    [packingTemplates]
  );

  const visitedCount = places.filter((p) => p.visited).length;
  const packedCount = packingItems.filter((i) => i.packed).length;
  const packedPct =
    packingItems.length > 0 ? Math.round((packedCount / packingItems.length) * 100) : 0;

  // --- Place handlers ---
  const openAddPlace = () => {
    setEditingPlace(null);
    setPlaceTitle('');
    setPlaceCat('sight');
    setPlaceDay(typeof selectedDayFilter === 'number' ? selectedDayFilter : undefined);
    setPlaceTimeHint('');
    setPlaceAddress('');
    setPlaceMapUrl('');
    setPlaceNotes('');
    setPlaceModalOpen(true);
  };

  const openEditPlace = (p: TripPlanPlace) => {
    setEditingPlace(p);
    setPlaceTitle(p.title);
    setPlaceCat(p.category);
    setPlaceDay(p.dayNumber);
    setPlaceTimeHint(p.timeHint || '');
    setPlaceAddress(p.address || '');
    setPlaceMapUrl(p.mapUrl || '');
    setPlaceNotes(p.notes || '');
    setPlaceModalOpen(true);
  };

  const handleSavePlace = () => {
    const cleanTitle = placeTitle.trim();
    if (!cleanTitle) {
      Alert.alert('Place name needed', 'Enter a spot, restaurant, cafe, or attraction name.');
      return;
    }
    const payload: TripPlanPlace = {
      id: editingPlace?.id ?? generateId('plc'),
      tripId: trip.id,
      title: cleanTitle,
      category: placeCat,
      dayNumber: placeDay,
      timeHint: placeTimeHint.trim() || undefined,
      address: placeAddress.trim() || undefined,
      mapUrl: placeMapUrl.trim() || undefined,
      notes: placeNotes.trim() || undefined,
      visited: editingPlace?.visited ?? false,
      sortOrder: editingPlace?.sortOrder ?? places.length,
      createdAt: editingPlace?.createdAt ?? new Date().toISOString(),
    };
    if (editingPlace) {
      editPlanPlace(payload);
    } else {
      addPlanPlace(payload);
    }
    Haptics.selectionAsync().catch(() => {});
    setPlaceModalOpen(false);
  };

  const handleToggleVisited = (p: TripPlanPlace) => {
    if (!canEdit) return;
    Haptics.selectionAsync().catch(() => {});
    editPlanPlace({ ...p, visited: !p.visited });
  };

  const handleOpenMaps = (p: TripPlanPlace) => {
    const url = buildPlanPlaceMapsUrl(p, trip.destinationCity);
    Linking.openURL(url).catch(() => {
      Alert.alert('Unable to open Maps', 'Please check if Google Maps or a browser is installed.');
    });
  };

  // --- Packing handlers ---
  const handleQuickAddItem = () => {
    const clean = newItemLabel.trim();
    if (!clean) return;
    const item: PackingItem = {
      id: generateId('pck'),
      tripId: trip.id,
      label: clean,
      category: newItemCat,
      packed: false,
      quantity: 1,
      sortOrder: packingItems.length,
      createdAt: new Date().toISOString(),
    };
    addPackingItem(item);
    Haptics.selectionAsync().catch(() => {});
    setNewItemLabel('');
  };

  const handleApplyTemplate = (tpl: PackingTemplate) => {
    const includeSmartExtras =
      tpl.isBuiltIn && packingSuggestion.recommendedTemplateIds.includes(tpl.id);
    const sourceItems = includeSmartExtras
      ? [...tpl.items, ...packingSuggestion.smartExtras]
      : tpl.items;

    const additions = buildNewPackingItemsFromTemplate(
      trip.id,
      sourceItems,
      packingItems,
      (idx) => generateId(`pck_${idx}`)
    );
    if (additions.length === 0) {
      Alert.alert('Already added', `All items from "${tpl.name}" are already in your checklist.`);
      return;
    }
    addPackingItemsBatch(additions);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    setShowTemplatesDrawer(false);
  };

  const handleSaveCustomTemplate = () => {
    const clean = tplName.trim();
    if (!clean) {
      Alert.alert('Template name needed', 'Give your reusable packing template a name.');
      return;
    }
    const tpl = buildTemplateFromChecklist(
      generateId('ptpl'),
      clean,
      tplEmoji,
      packingItems
    );
    savePackingTemplate(tpl);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    setSaveTplModalOpen(false);
    setTplName('');
    Alert.alert('Template saved ✓', `"${tpl.name}" (${tpl.items.length} items) is now reusable on any future trip!`);
  };

  return (
    <View style={styles.root}>
      {/* Sub-mode switcher: Places & Day Plan | Smart Packing */}
      <View style={styles.subToggleRow}>
        <TouchableOpacity
          onPress={() => setSubMode('places')}
          style={[styles.subPill, subMode === 'places' && styles.subPillActive]}
          activeOpacity={0.85}
        >
          <Text style={[styles.subPillText, subMode === 'places' && styles.subPillTextActive]}>
            📍 Places & Day Plan ({places.length})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => setSubMode('packing')}
          style={[styles.subPill, subMode === 'packing' && styles.subPillActive]}
          activeOpacity={0.85}
        >
          <Text style={[styles.subPillText, subMode === 'packing' && styles.subPillTextActive]}>
            🎒 Packing ({packedCount}/{packingItems.length})
          </Text>
        </TouchableOpacity>
      </View>

      {subMode === 'places' ? (
        <View style={styles.sectionWrap}>
          {/* Header & Add CTA */}
          <View style={styles.headerBar}>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>Pin spots, cafes & sights</Text>
              <Text style={styles.sectionSub}>
                {places.length > 0
                  ? `${visitedCount} of ${places.length} visited · Today’s stops appear in Today Mode`
                  : 'Group spots by Day # or Anytime — tap Maps to navigate offline.'}
              </Text>
            </View>
            {canEdit && (
              <TouchableOpacity style={styles.addBtn} onPress={openAddPlace} activeOpacity={0.85}>
                <Text style={styles.addBtnText}>+ Place</Text>
              </TouchableOpacity>
            )}
          </View>

          {/* Day Filter Chips */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.dayChipRow}
          >
            <TouchableOpacity
              onPress={() => setSelectedDayFilter('all')}
              style={[styles.dayChip, selectedDayFilter === 'all' && styles.dayChipActive]}
            >
              <Text
                style={[styles.dayChipText, selectedDayFilter === 'all' && styles.dayChipTextActive]}
              >
                All ({places.length})
              </Text>
            </TouchableOpacity>
            {dayNumbers.map((d) => {
              const count = places.filter((p) => p.dayNumber === d).length;
              const active = selectedDayFilter === d;
              return (
                <TouchableOpacity
                  key={d}
                  onPress={() => setSelectedDayFilter(d)}
                  style={[styles.dayChip, active && styles.dayChipActive]}
                >
                  <Text style={[styles.dayChipText, active && styles.dayChipTextActive]}>
                    Day {d}
                    {count > 0 ? ` (${count})` : ''}
                  </Text>
                </TouchableOpacity>
              );
            })}
            <TouchableOpacity
              onPress={() => setSelectedDayFilter('anytime')}
              style={[styles.dayChip, selectedDayFilter === 'anytime' && styles.dayChipActive]}
            >
              <Text
                style={[
                  styles.dayChipText,
                  selectedDayFilter === 'anytime' && styles.dayChipTextActive,
                ]}
              >
                Anytime ({places.filter((p) => !p.dayNumber).length})
              </Text>
            </TouchableOpacity>
          </ScrollView>

          {/* Places List */}
          {filteredPlaces.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text style={{ fontSize: 28 }}>📍</Text>
              <Text style={styles.emptyTitle}>
                {places.length === 0 ? 'No places pinned yet' : 'Nothing scheduled for this filter'}
              </Text>
              <Text style={styles.emptySub}>
                Save must-visit viewpoints, cafes, restaurants, or paste Google Maps links so everything stays handy offline.
              </Text>
              {canEdit && (
                <TouchableOpacity style={styles.emptyCta} onPress={openAddPlace} activeOpacity={0.85}>
                  <Text style={styles.emptyCtaText}>+ Pin First Place</Text>
                </TouchableOpacity>
              )}
            </View>
          ) : (
            <View style={styles.listGap}>
              {filteredPlaces.map((p) => {
                const meta = PLAN_PLACE_CATEGORY_META[p.category] ?? PLAN_PLACE_CATEGORY_META.other;
                return (
                  <View
                    key={p.id}
                    style={[styles.placeCard, p.visited && styles.placeCardVisited]}
                  >
                    <TouchableOpacity
                      onPress={() => handleToggleVisited(p)}
                      style={[styles.checkCircle, p.visited && styles.checkCircleDone]}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Text style={styles.checkMark}>{p.visited ? '✓' : ''}</Text>
                    </TouchableOpacity>

                    <View style={{ flex: 1 }}>
                      <View style={styles.placeTitleRow}>
                        <Text
                          style={[styles.placeTitle, p.visited && styles.placeTitleDone]}
                          numberOfLines={2}
                        >
                          {meta.emoji} {p.title}
                        </Text>
                      </View>
                      <View style={styles.placeBadgesRow}>
                        <View style={styles.miniTag}>
                          <Text style={styles.miniTagText}>
                            {p.dayNumber ? `Day ${p.dayNumber}` : 'Anytime'}
                            {p.timeHint ? ` · ${p.timeHint}` : ''}
                          </Text>
                        </View>
                        <View style={styles.miniTagMuted}>
                          <Text style={styles.miniTagMutedText}>{meta.label}</Text>
                        </View>
                      </View>
                      {p.address ? (
                        <Text style={styles.placeAddress} numberOfLines={1}>
                          {p.address}
                        </Text>
                      ) : null}
                      {p.notes ? (
                        <Text style={styles.placeNotes} numberOfLines={2}>
                          {p.notes}
                        </Text>
                      ) : null}

                      <View style={styles.placeActionsRow}>
                        <TouchableOpacity
                          style={styles.mapsChip}
                          onPress={() => handleOpenMaps(p)}
                          activeOpacity={0.82}
                        >
                          <Text style={styles.mapsChipText}>🗺️ Maps</Text>
                        </TouchableOpacity>
                        {canEdit && (
                          <>
                            <TouchableOpacity
                              style={styles.actionGhost}
                              onPress={() => openEditPlace(p)}
                            >
                              <Text style={styles.actionGhostText}>Edit</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={styles.actionGhost}
                              onPress={() =>
                                Alert.alert('Remove place?', `Remove "${p.title}" from your plan?`, [
                                  { text: 'Cancel', style: 'cancel' },
                                  {
                                    text: 'Remove',
                                    style: 'destructive',
                                    onPress: () => removePlanPlace(p.id),
                                  },
                                ])
                              }
                            >
                              <Text style={styles.actionDeleteText}>Delete</Text>
                            </TouchableOpacity>
                          </>
                        )}
                      </View>
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </View>
      ) : (
        <View style={styles.sectionWrap}>
          {/* Packing Progress Card */}
          <View style={styles.packHeaderCard}>
            <View style={styles.packProgressTop}>
              <View style={{ flex: 1 }}>
                <Text style={styles.sectionTitle}>Smart Packing Checklist</Text>
                <Text style={styles.sectionSub}>
                  {packingItems.length === 0
                    ? 'Load a 1-tap template or add items below'
                    : `${packedCount} of ${packingItems.length} packed (${packedPct}%)`}
                </Text>
              </View>
              {canEdit && (
                <TouchableOpacity
                  style={styles.tplToggleBtn}
                  onPress={() => setShowTemplatesDrawer((v) => !v)}
                  activeOpacity={0.85}
                >
                  <Text style={styles.tplToggleText}>
                    {showTemplatesDrawer ? 'Hide Templates' : '✨ Templates'}
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            {packingItems.length > 0 && (
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: `${packedPct}%` }]} />
              </View>
            )}

            {canEdit && packingItems.length > 0 && (
              <View style={styles.packToolsRow}>
                <TouchableOpacity
                  style={styles.saveTplPill}
                  onPress={() => {
                    setTplName(`${trip.destinationCity || trip.title} List`);
                    setSaveTplModalOpen(true);
                  }}
                >
                  <Text style={styles.saveTplPillText}>💾 Save as Reusable Template</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>

          {/* Templates Strip (always shown when checklist is empty OR when toggled open) */}
          {canEdit && (packingItems.length === 0 || showTemplatesDrawer) && (
            <View style={styles.templatesBox}>
              <Text style={styles.templatesLabel}>
                1-TAP PACKING TEMPLATES {packingTemplates.length > 0 ? '& YOUR SAVED LISTS' : ''}
              </Text>
              <View style={styles.templatesGrid}>
                {allTemplates.map((tpl) => {
                  const isRec =
                    tpl.isBuiltIn && packingSuggestion.recommendedTemplateIds.includes(tpl.id);
                  return (
                    <TouchableOpacity
                      key={tpl.id}
                      style={[styles.tplCard, isRec && styles.tplCardRecommended]}
                      onPress={() => handleApplyTemplate(tpl)}
                      activeOpacity={0.84}
                    >
                      <View style={styles.tplCardTop}>
                        <Text style={{ fontSize: 18 }}>{tpl.emoji}</Text>
                        {isRec ? (
                          <View style={styles.recBadge}>
                            <Text style={styles.recBadgeText}>Suggested</Text>
                          </View>
                        ) : !tpl.isBuiltIn ? (
                          <TouchableOpacity
                            onPress={() =>
                              Alert.alert('Delete template?', `Delete "${tpl.name}"?`, [
                                { text: 'Cancel', style: 'cancel' },
                                {
                                  text: 'Delete',
                                  style: 'destructive',
                                  onPress: () => removePackingTemplate(tpl.id),
                                },
                              ])
                            }
                            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                          >
                            <Text style={styles.tplDelText}>✕</Text>
                          </TouchableOpacity>
                        ) : null}
                      </View>
                      <Text style={styles.tplName} numberOfLines={1}>
                        {tpl.name}
                      </Text>
                      <Text style={styles.tplCount}>
                        +{tpl.items.length} items
                        {isRec && packingSuggestion.smartExtras.length > 0
                          ? ` + ${packingSuggestion.smartExtras.length} trip extras`
                          : ''}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          )}

          {/* Quick Inline Add Packing Item */}
          {canEdit && (
            <View style={styles.quickAddWrap}>
              <View style={styles.quickAddBar}>
                <TextInput
                  value={newItemLabel}
                  onChangeText={setNewItemLabel}
                  placeholder="Add packing item (e.g. GoPro battery)..."
                  placeholderTextColor={colors.inkSoft}
                  style={styles.quickAddInput}
                  returnKeyType="done"
                  onSubmitEditing={handleQuickAddItem}
                />
                <TouchableOpacity
                  style={styles.quickAddBtn}
                  onPress={handleQuickAddItem}
                  activeOpacity={0.85}
                >
                  <Text style={styles.quickAddBtnText}>+ Add</Text>
                </TouchableOpacity>
              </View>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.catChipRow}
              >
                {PACKING_CATEGORIES.map((cat) => {
                  const meta = PACKING_CATEGORY_META[cat];
                  const active = newItemCat === cat;
                  return (
                    <TouchableOpacity
                      key={cat}
                      onPress={() => setNewItemCat(cat)}
                      style={[styles.catChip, active && styles.catChipActive]}
                    >
                      <Text style={[styles.catChipText, active && styles.catChipTextActive]}>
                        {meta.emoji} {meta.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>
          )}

          {/* Packing Checklist Rows */}
          {packingItems.length > 0 && (
            <View style={styles.listGap}>
              {packingItems.map((item) => {
                const meta =
                  PACKING_CATEGORY_META[item.category] ?? PACKING_CATEGORY_META.essentials;
                return (
                  <TouchableOpacity
                    key={item.id}
                    style={[styles.packRow, item.packed && styles.packRowDone]}
                    onPress={() => {
                      if (!canEdit) return;
                      Haptics.selectionAsync().catch(() => {});
                      editPackingItem({ ...item, packed: !item.packed });
                    }}
                    activeOpacity={0.82}
                  >
                    <View style={[styles.checkBox, item.packed && styles.checkBoxDone]}>
                      <Text style={styles.checkMark}>{item.packed ? '✓' : ''}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text
                        style={[styles.packLabel, item.packed && styles.packLabelDone]}
                        numberOfLines={2}
                      >
                        {item.label}
                        {item.quantity && item.quantity > 1 ? ` ×${item.quantity}` : ''}
                      </Text>
                      <Text style={styles.packCatText}>
                        {meta.emoji} {meta.label}
                      </Text>
                    </View>
                    {canEdit && (
                      <TouchableOpacity
                        onPress={() => removePackingItem(item.id)}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        style={styles.packDelBtn}
                      >
                        <Text style={styles.packDelText}>✕</Text>
                      </TouchableOpacity>
                    )}
                  </TouchableOpacity>
                );
              })}
            </View>
          )}
        </View>
      )}

      {/* ADD / EDIT PLACE MODAL */}
      <BottomSheetModal
        visible={placeModalOpen}
        title={editingPlace ? 'Edit Pinned Place' : '📍 Pin a Place to Your Plan'}
        onClose={() => setPlaceModalOpen(false)}
      >
        <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          <Text style={styles.fieldLabel}>Place Name *</Text>
          <TextInput
            value={placeTitle}
            onChangeText={setPlaceTitle}
            placeholder="e.g. Chapel Bridge, Rasta Cafe, Mt. Pilatus"
            placeholderTextColor={colors.inkSoft}
            style={styles.input}
          />

          <Text style={styles.fieldLabel}>Category</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.catChipRow}
          >
            {PLACE_CATEGORIES.map((cat) => {
              const meta = PLAN_PLACE_CATEGORY_META[cat];
              const active = placeCat === cat;
              return (
                <TouchableOpacity
                  key={cat}
                  onPress={() => setPlaceCat(cat)}
                  style={[styles.catChip, active && styles.catChipActive]}
                >
                  <Text style={[styles.catChipText, active && styles.catChipTextActive]}>
                    {meta.emoji} {meta.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          <Text style={styles.fieldLabel}>Which Day?</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.catChipRow}
          >
            <TouchableOpacity
              onPress={() => setPlaceDay(undefined)}
              style={[styles.catChip, placeDay === undefined && styles.catChipActive]}
            >
              <Text style={[styles.catChipText, placeDay === undefined && styles.catChipTextActive]}>
                Anytime
              </Text>
            </TouchableOpacity>
            {dayNumbers.map((d) => (
              <TouchableOpacity
                key={d}
                onPress={() => setPlaceDay(d)}
                style={[styles.catChip, placeDay === d && styles.catChipActive]}
              >
                <Text style={[styles.catChipText, placeDay === d && styles.catChipTextActive]}>
                  Day {d}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          <Text style={styles.fieldLabel}>Time Hint (optional)</Text>
          <TextInput
            value={placeTimeHint}
            onChangeText={setPlaceTimeHint}
            placeholder="e.g. 09:30, Lunch, Sunset"
            placeholderTextColor={colors.inkSoft}
            style={styles.input}
          />

          <Text style={styles.fieldLabel}>Address / Neighborhood (optional)</Text>
          <TextInput
            value={placeAddress}
            onChangeText={setPlaceAddress}
            placeholder="e.g. Old Town Lucerne or highway landmark"
            placeholderTextColor={colors.inkSoft}
            style={styles.input}
          />

          <Text style={styles.fieldLabel}>Google Maps Link (optional)</Text>
          <TextInput
            value={placeMapUrl}
            onChangeText={setPlaceMapUrl}
            placeholder="Paste maps.app.goo.gl link (or leave blank for auto-search)"
            placeholderTextColor={colors.inkSoft}
            style={styles.input}
            autoCapitalize="none"
          />

          <Text style={styles.fieldLabel}>Notes (optional)</Text>
          <TextInput
            value={placeNotes}
            onChangeText={setPlaceNotes}
            placeholder="Ticket timing, parking tip, must-try dish..."
            placeholderTextColor={colors.inkSoft}
            style={[styles.input, { minHeight: 64, textAlignVertical: 'top' }]}
            multiline
          />

          <TouchableOpacity style={styles.saveModalBtn} onPress={handleSavePlace} activeOpacity={0.88}>
            <Text style={styles.saveModalBtnText}>
              {editingPlace ? 'Save Changes' : 'Pin Place ✓'}
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </BottomSheetModal>

      {/* SAVE CUSTOM PACKING TEMPLATE MODAL */}
      <BottomSheetModal
        visible={saveTplModalOpen}
        title="💾 Save as Reusable Template"
        onClose={() => setSaveTplModalOpen(false)}
      >
        <Text style={styles.sectionSub}>
          Saves all {packingItems.length} current items so you can load them in 1 tap on future trips.
        </Text>
        <Text style={styles.fieldLabel}>Template Name *</Text>
        <TextInput
          value={tplName}
          onChangeText={setTplName}
          placeholder="e.g. My Family Road Trip"
          placeholderTextColor={colors.inkSoft}
          style={styles.input}
        />
        <Text style={styles.fieldLabel}>Icon</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.catChipRow}>
          {TEMPLATE_EMOJIS.map((em) => (
            <TouchableOpacity
              key={em}
              onPress={() => setTplEmoji(em)}
              style={[styles.emojiChip, tplEmoji === em && styles.emojiChipActive]}
            >
              <Text style={{ fontSize: 18 }}>{em}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
        <TouchableOpacity
          style={styles.saveModalBtn}
          onPress={handleSaveCustomTemplate}
          activeOpacity={0.88}
        >
          <Text style={styles.saveModalBtnText}>Save Template ✓</Text>
        </TouchableOpacity>
      </BottomSheetModal>
    </View>
  );
};

const createStyles = (COLORS: ThemeColors) =>
  StyleSheet.create({
    root: { gap: 14 },
    subToggleRow: {
      flexDirection: 'row',
      backgroundColor: COLORS.surfaceMuted,
      borderRadius: 14,
      padding: 4,
      borderWidth: 1,
      borderColor: COLORS.border,
      gap: 4,
    },
    subPill: {
      flex: 1,
      paddingVertical: 9,
      paddingHorizontal: 8,
      borderRadius: 11,
      alignItems: 'center',
    },
    subPillActive: {
      backgroundColor: COLORS.card,
      borderWidth: 1,
      borderColor: COLORS.coralBorder,
    },
    subPillText: { fontSize: 12, fontWeight: '800', color: COLORS.inkMuted },
    subPillTextActive: { color: COLORS.coralDark },
    sectionWrap: { gap: 12 },
    headerBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    },
    sectionTitle: { fontSize: 15, fontWeight: '900', color: COLORS.ink },
    sectionSub: { fontSize: 11.5, color: COLORS.inkMuted, marginTop: 2 },
    addBtn: {
      backgroundColor: COLORS.coral,
      paddingHorizontal: 13,
      paddingVertical: 8,
      borderRadius: 99,
    },
    addBtnText: { fontSize: 12, fontWeight: '900', color: '#FFFFFF' },
    dayChipRow: { gap: 6, paddingVertical: 2 },
    dayChip: {
      backgroundColor: COLORS.card,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 99,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    dayChipActive: {
      backgroundColor: COLORS.ink,
      borderColor: COLORS.ink,
    },
    dayChipText: { fontSize: 11.5, fontWeight: '800', color: COLORS.inkMuted },
    dayChipTextActive: { color: COLORS.card },
    emptyBox: {
      backgroundColor: COLORS.card,
      borderRadius: 18,
      padding: 22,
      alignItems: 'center',
      borderWidth: 1,
      borderColor: COLORS.border,
      gap: 6,
    },
    emptyTitle: { fontSize: 15, fontWeight: '900', color: COLORS.ink },
    emptySub: { fontSize: 12, color: COLORS.inkMuted, textAlign: 'center', lineHeight: 17 },
    emptyCta: {
      marginTop: 8,
      backgroundColor: COLORS.coral,
      paddingHorizontal: 16,
      paddingVertical: 9,
      borderRadius: 99,
    },
    emptyCtaText: { fontSize: 12.5, fontWeight: '900', color: '#FFFFFF' },
    listGap: { gap: 10 },
    placeCard: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 11,
      backgroundColor: COLORS.card,
      borderRadius: 16,
      padding: 13,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    placeCardVisited: {
      opacity: 0.72,
      backgroundColor: COLORS.surfaceMuted,
    },
    checkCircle: {
      width: 24,
      height: 24,
      borderRadius: 12,
      borderWidth: 2,
      borderColor: COLORS.coral,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 2,
    },
    checkCircleDone: {
      backgroundColor: COLORS.emerald,
      borderColor: COLORS.emerald,
    },
    checkMark: { color: '#FFFFFF', fontSize: 13, fontWeight: '900' },
    placeTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    placeTitle: { fontSize: 14, fontWeight: '900', color: COLORS.ink, flex: 1 },
    placeTitleDone: { textDecorationLine: 'line-through', color: COLORS.inkMuted },
    placeBadgesRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 5, flexWrap: 'wrap' },
    miniTag: {
      backgroundColor: COLORS.skySoft,
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 99,
      borderWidth: 1,
      borderColor: COLORS.skyBorder,
    },
    miniTagText: { fontSize: 10.5, fontWeight: '800', color: COLORS.sky },
    miniTagMuted: {
      backgroundColor: COLORS.surfaceMuted,
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 99,
    },
    miniTagMutedText: { fontSize: 10.5, fontWeight: '700', color: COLORS.inkMuted },
    placeAddress: { fontSize: 11.5, color: COLORS.inkMuted, marginTop: 5 },
    placeNotes: { fontSize: 11.5, color: COLORS.inkSoft, marginTop: 3, fontStyle: 'italic' },
    placeActionsRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
    mapsChip: {
      backgroundColor: COLORS.emeraldSoft,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 99,
      borderWidth: 1,
      borderColor: COLORS.emeraldBorder,
    },
    mapsChipText: { fontSize: 11, fontWeight: '800', color: COLORS.emeraldText },
    actionGhost: { paddingHorizontal: 6, paddingVertical: 4 },
    actionGhostText: { fontSize: 11.5, fontWeight: '700', color: COLORS.inkMuted },
    actionDeleteText: { fontSize: 11.5, fontWeight: '700', color: COLORS.coral },
    packHeaderCard: {
      backgroundColor: COLORS.card,
      borderRadius: 16,
      padding: 14,
      borderWidth: 1,
      borderColor: COLORS.border,
      gap: 10,
    },
    packProgressTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    tplToggleBtn: {
      backgroundColor: COLORS.indigoSoft,
      paddingHorizontal: 11,
      paddingVertical: 7,
      borderRadius: 99,
      borderWidth: 1,
      borderColor: COLORS.indigoBorder,
    },
    tplToggleText: { fontSize: 11.5, fontWeight: '800', color: COLORS.indigo },
    progressTrack: {
      height: 8,
      borderRadius: 99,
      backgroundColor: COLORS.surfaceMuted,
      overflow: 'hidden',
    },
    progressFill: {
      height: '100%',
      backgroundColor: COLORS.emerald,
      borderRadius: 99,
    },
    packToolsRow: { flexDirection: 'row', justifyContent: 'flex-end' },
    saveTplPill: {
      backgroundColor: COLORS.amberSoft,
      paddingHorizontal: 11,
      paddingVertical: 5,
      borderRadius: 99,
      borderWidth: 1,
      borderColor: COLORS.amberBorder,
    },
    saveTplPillText: { fontSize: 11, fontWeight: '800', color: COLORS.amberText },
    templatesBox: {
      backgroundColor: COLORS.surfaceMuted,
      borderRadius: 16,
      padding: 12,
      borderWidth: 1,
      borderColor: COLORS.border,
      gap: 10,
    },
    templatesLabel: {
      fontSize: 10.5,
      fontWeight: '900',
      color: COLORS.inkMuted,
      letterSpacing: 0.5,
    },
    templatesGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    tplCard: {
      width: '48.5%',
      backgroundColor: COLORS.card,
      borderRadius: 14,
      padding: 11,
      borderWidth: 1,
      borderColor: COLORS.border,
      gap: 4,
    },
    tplCardRecommended: {
      borderColor: COLORS.coral,
      backgroundColor: COLORS.coralSoft,
    },
    tplCardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    recBadge: {
      backgroundColor: COLORS.coral,
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 99,
    },
    recBadgeText: { fontSize: 9.5, fontWeight: '900', color: '#FFFFFF' },
    tplDelText: { fontSize: 12, fontWeight: '800', color: COLORS.inkSoft },
    tplName: { fontSize: 13, fontWeight: '900', color: COLORS.ink },
    tplCount: { fontSize: 11, fontWeight: '700', color: COLORS.inkMuted },
    quickAddWrap: { gap: 8 },
    quickAddBar: { flexDirection: 'row', gap: 8 },
    quickAddInput: {
      flex: 1,
      backgroundColor: COLORS.card,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: COLORS.border,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 13,
      color: COLORS.ink,
    },
    quickAddBtn: {
      backgroundColor: COLORS.coral,
      paddingHorizontal: 14,
      borderRadius: 12,
      justifyContent: 'center',
    },
    quickAddBtnText: { fontSize: 12.5, fontWeight: '900', color: '#FFFFFF' },
    catChipRow: { gap: 6, paddingVertical: 2 },
    catChip: {
      backgroundColor: COLORS.card,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 99,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    catChipActive: {
      backgroundColor: COLORS.coralSoft,
      borderColor: COLORS.coral,
    },
    catChipText: { fontSize: 11.5, fontWeight: '700', color: COLORS.inkMuted },
    catChipTextActive: { color: COLORS.coralDark, fontWeight: '900' },
    packRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: COLORS.card,
      borderRadius: 14,
      padding: 12,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    packRowDone: {
      opacity: 0.65,
      backgroundColor: COLORS.surfaceMuted,
    },
    checkBox: {
      width: 22,
      height: 22,
      borderRadius: 7,
      borderWidth: 2,
      borderColor: COLORS.coral,
      alignItems: 'center',
      justifyContent: 'center',
    },
    checkBoxDone: {
      backgroundColor: COLORS.emerald,
      borderColor: COLORS.emerald,
    },
    packLabel: { fontSize: 13.5, fontWeight: '800', color: COLORS.ink },
    packLabelDone: { textDecorationLine: 'line-through', color: COLORS.inkMuted },
    packCatText: { fontSize: 10.5, color: COLORS.inkSoft, marginTop: 2 },
    packDelBtn: { padding: 4 },
    packDelText: { fontSize: 13, fontWeight: '800', color: COLORS.inkSoft },
    modalTitle: { fontSize: 17, fontWeight: '900', color: COLORS.ink, marginBottom: 10 },
    fieldLabel: {
      fontSize: 11.5,
      fontWeight: '800',
      color: COLORS.inkMuted,
      marginTop: 12,
      marginBottom: 5,
    },
    input: {
      backgroundColor: COLORS.surfaceMuted,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: COLORS.border,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 13.5,
      color: COLORS.ink,
    },
    emojiChip: {
      width: 40,
      height: 40,
      borderRadius: 12,
      backgroundColor: COLORS.surfaceMuted,
      borderWidth: 1,
      borderColor: COLORS.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    emojiChipActive: {
      borderColor: COLORS.coral,
      backgroundColor: COLORS.coralSoft,
    },
    saveModalBtn: {
      marginTop: 18,
      backgroundColor: COLORS.coral,
      paddingVertical: 14,
      borderRadius: 14,
      alignItems: 'center',
    },
    saveModalBtnText: { fontSize: 14, fontWeight: '900', color: '#FFFFFF' },
  });
