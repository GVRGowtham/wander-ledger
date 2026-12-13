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
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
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
  resolvePlanPlaceLocationHint,
  suggestPackingForTrip,
} from '../../services/planAndPackingService';
import { ThemeColors } from '../../theme/tokens';
import {
  Flight,
  PackingCategory,
  PackingItem,
  PackingTemplate,
  PackingTemplateItem,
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

type PackingFilter = 'all' | 'todo' | 'packed' | PackingCategory;

const PLACE_CATEGORIES: PlanPlaceCategory[] = [
  'sight',
  'food',
  'cafe',
  'activity',
  'shop',
  'other',
];

const PACKING_CATEGORIES: PackingCategory[] = [
  'documents',
  'essentials',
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
    allStays,
    allStops,
    allPlanPlaces,
    addPlanPlace,
    editPlanPlace,
    removePlanPlace,
    allPackingItems,
    addPackingItem,
    addPackingItemsBatch,
    editPackingItem,
    removePackingItem,
    removePackingItemsBatch,
    clearPackingItemsForTrip,
    setAllPackingPacked,
    packingTemplates,
    savePackingTemplate,
    removePackingTemplate,
  } = useApp();
  const { colors, isDark } = useTheme();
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

  // Packing filters, Add Item sheet, Template Browser/Preview sheet, Undo & Save Template state
  const [packingFilter, setPackingFilter] = useState<PackingFilter>('all');
  const [addItemModalOpen, setAddItemModalOpen] = useState(false);
  const [newItemLabel, setNewItemLabel] = useState('');
  const [newItemCat, setNewItemCat] = useState<PackingCategory>('essentials');
  const [newItemQty, setNewItemQty] = useState(1);

  const [templatesModalOpen, setTemplatesModalOpen] = useState(false);
  const [previewTemplate, setPreviewTemplate] = useState<PackingTemplate | null>(null);
  const [previewItems, setPreviewItems] = useState<PackingTemplateItem[]>([]);
  const [previewSelectedIdx, setPreviewSelectedIdx] = useState<Set<number>>(new Set());

  const [lastBatchUndo, setLastBatchUndo] = useState<{
    templateName: string;
    addedIds: string[];
  } | null>(null);

  const [saveTplModalOpen, setSaveTplModalOpen] = useState(false);
  const [tplName, setTplName] = useState('');
  const [tplEmoji, setTplEmoji] = useState('🎒');

  const { totalDays } = getTripDayProgress(trip);
  const dayNumbers = useMemo(
    () => Array.from({ length: Math.min(180, Math.max(1, totalDays)) }, (_, i) => i + 1),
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

  const existingPackingKeys = useMemo(
    () => new Set(packingItems.map((i) => i.label.trim().toLowerCase())),
    [packingItems]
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
  const todoCount = packingItems.length - packedCount;
  const packedPct =
    packingItems.length > 0 ? Math.round((packedCount / packingItems.length) * 100) : 0;

  const activePackingCategories = useMemo(
    () =>
      PACKING_CATEGORIES.filter((cat) => packingItems.some((item) => item.category === cat)),
    [packingItems]
  );

  const effectivePackingFilter: PackingFilter = useMemo(() => {
    if (
      packingFilter !== 'all' &&
      packingFilter !== 'todo' &&
      packingFilter !== 'packed' &&
      !activePackingCategories.includes(packingFilter)
    ) {
      return 'all';
    }
    return packingFilter;
  }, [packingFilter, activePackingCategories]);

  const filteredPackingGroups = useMemo(() => {
    const filtered = packingItems.filter((item) => {
      if (effectivePackingFilter === 'all') return true;
      if (effectivePackingFilter === 'todo') return !item.packed;
      if (effectivePackingFilter === 'packed') return item.packed;
      return item.category === effectivePackingFilter;
    });

    const groups: Array<{ category: PackingCategory; items: PackingItem[] }> = [];
    for (const cat of PACKING_CATEGORIES) {
      const catItems = filtered
        .filter((i) => i.category === cat)
        .sort((a, b) => {
          if (a.packed !== b.packed) return a.packed ? 1 : -1;
          return a.sortOrder - b.sortOrder;
        });
      if (catItems.length > 0) {
        groups.push({ category: cat, items: catItems });
      }
    }
    return groups;
  }, [packingItems, effectivePackingFilter]);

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
    const tripStays = allStays.filter((s) => s.tripId === trip.id);
    const tripStops = allStops.filter((s) => s.tripId === trip.id);
    const { cityHint, countryHint } = resolvePlanPlaceLocationHint(
      p,
      trip,
      tripStays,
      tripStops
    );
    const url = buildPlanPlaceMapsUrl(p, cityHint, countryHint);
    Linking.openURL(url).catch(() => {
      Alert.alert('Unable to open Maps', 'Please check if Google Maps or a browser is installed.');
    });
  };

  // --- Packing handlers ---
  const openAddItemModal = () => {
    setNewItemLabel('');
    setNewItemQty(1);
    const defaultCat =
      effectivePackingFilter !== 'all' &&
      effectivePackingFilter !== 'todo' &&
      effectivePackingFilter !== 'packed'
        ? effectivePackingFilter
        : 'essentials';
    setNewItemCat(defaultCat);
    setAddItemModalOpen(true);
  };

  const handleSaveNewPackingItem = () => {
    const clean = newItemLabel.trim();
    if (!clean) {
      Alert.alert('Item name needed', 'Enter an item to add to your packing list.');
      return;
    }
    const item: PackingItem = {
      id: generateId('pck'),
      tripId: trip.id,
      label: clean,
      category: newItemCat,
      packed: false,
      quantity: Math.max(1, newItemQty),
      sortOrder: packingItems.length,
      createdAt: new Date().toISOString(),
    };
    addPackingItem(item);
    Haptics.selectionAsync().catch(() => {});
    setAddItemModalOpen(false);
    setNewItemLabel('');
    setNewItemQty(1);
  };

  const openTemplatesSheet = () => {
    setPreviewTemplate(null);
    setPreviewItems([]);
    setPreviewSelectedIdx(new Set());
    setTemplatesModalOpen(true);
  };

  const handleOpenTemplatePreview = (tpl: PackingTemplate) => {
    const includeSmartExtras =
      tpl.isBuiltIn && packingSuggestion.recommendedTemplateIds.includes(tpl.id);
    const combined = includeSmartExtras
      ? [...tpl.items, ...packingSuggestion.smartExtras]
      : [...tpl.items];

    // Deduplicate combined list and pre-select only items NOT already in the trip checklist
    const seen = new Set<string>();
    const deduped: PackingTemplateItem[] = [];
    const initialSelected = new Set<number>();
    for (const item of combined) {
      const key = item.label.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const idx = deduped.length;
      deduped.push(item);
      if (!existingPackingKeys.has(key)) {
        initialSelected.add(idx);
      }
    }

    Haptics.selectionAsync().catch(() => {});
    setPreviewTemplate(tpl);
    setPreviewItems(deduped);
    setPreviewSelectedIdx(initialSelected);
  };

  const handleTogglePreviewItem = (idx: number) => {
    setPreviewSelectedIdx((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) {
        next.delete(idx);
      } else {
        next.add(idx);
      }
      return next;
    });
  };

  const handleConfirmTemplateSelection = () => {
    if (!previewTemplate) return;
    const chosen = previewItems.filter((_, idx) => previewSelectedIdx.has(idx));
    if (chosen.length === 0) {
      Alert.alert('Nothing selected', 'Select at least one item to add to your packing list.');
      return;
    }
    const additions = buildNewPackingItemsFromTemplate(
      trip.id,
      chosen,
      packingItems,
      (idx) => generateId(`pck_${idx}`)
    );
    if (additions.length === 0) {
      Alert.alert('Already in list', 'All selected items are already in your checklist.');
      setTemplatesModalOpen(false);
      return;
    }
    addPackingItemsBatch(additions);
    setLastBatchUndo({
      templateName: previewTemplate.name,
      addedIds: additions.map((a) => a.id),
    });
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    setTemplatesModalOpen(false);
    setPreviewTemplate(null);
  };

  const handleUndoLastTemplate = () => {
    if (!lastBatchUndo) return;
    removePackingItemsBatch(lastBatchUndo.addedIds);
    Haptics.selectionAsync().catch(() => {});
    setLastBatchUndo(null);
  };

  const handleClearAllPacking = () => {
    if (packingItems.length === 0) return;
    Alert.alert(
      'Clear entire packing list?',
      `This removes all ${packingItems.length} packing items from "${trip.title}". Saved templates are not affected.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear All',
          style: 'destructive',
          onPress: () => {
            clearPackingItemsForTrip(trip.id);
            setLastBatchUndo(null);
            setPackingFilter('all');
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
          },
        },
      ]
    );
  };

  const handleUncheckAllPacking = () => {
    if (packedCount === 0) return;
    Alert.alert(
      'Uncheck all packed items?',
      `Reset all ${packedCount} checked items back to "To Pack"?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Uncheck All',
          onPress: () => {
            setAllPackingPacked(trip.id, false);
            Haptics.selectionAsync().catch(() => {});
          },
        },
      ]
    );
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
                  ? `${visitedCount} of ${places.length} visited · Today’s stops appear in your Today card`
                  : 'Group spots by Day # or Anytime — tap Maps to navigate offline.'}
              </Text>
            </View>
            {canEdit && (
              <TouchableOpacity style={styles.addBtn} onPress={openAddPlace} activeOpacity={0.85}>
                <Text style={styles.addBtnText}>+ Place</Text>
              </TouchableOpacity>
            )}
          </View>

          {/* Day Filter Chips with subtle right-edge scroll fade */}
          <View style={{ position: 'relative' }}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={[styles.dayChipRow, { paddingRight: 28 }]}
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
            <LinearGradient
              pointerEvents="none"
              colors={['rgba(255,249,242,0)', colors.canvas]}
              start={{ x: 0, y: 0.5 }}
              end={{ x: 1, y: 0.5 }}
              style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: 22 }}
            />
          </View>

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
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                            <Ionicons name="location-outline" size={13} color={colors.emeraldText} />
                            <Text style={styles.mapsChipText}>Maps</Text>
                          </View>
                        </TouchableOpacity>
                        {canEdit && (
                          <>
                            <TouchableOpacity
                              style={[
                                styles.actionGhost,
                                {
                                  flexDirection: 'row',
                                  alignItems: 'center',
                                  gap: 4,
                                  backgroundColor: colors.surfaceMuted,
                                  borderWidth: 1,
                                  borderColor: colors.border,
                                  borderRadius: 99,
                                  paddingHorizontal: 10,
                                  paddingVertical: 5,
                                },
                              ]}
                              onPress={() => openEditPlace(p)}
                              activeOpacity={0.8}
                            >
                              <Ionicons name="create-outline" size={13} color={colors.ink} />
                              <Text style={[styles.actionGhostText, { color: colors.ink }]}>Edit</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={{
                                marginLeft: 'auto',
                                width: 30,
                                height: 30,
                                borderRadius: 15,
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}
                              onPress={() =>
                                Alert.alert(p.title, 'Manage this planned stop', [
                                  { text: 'Edit', onPress: () => openEditPlace(p) },
                                  {
                                    text: 'Delete',
                                    style: 'destructive',
                                    onPress: () => removePlanPlace(p.id),
                                  },
                                  { text: 'Cancel', style: 'cancel' },
                                ])
                              }
                              activeOpacity={0.75}
                              accessibilityLabel={`More actions for ${p.title}`}
                            >
                              <Ionicons name="ellipsis-horizontal" size={17} color={colors.inkSoft} />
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
          {/* Header & Actions (mirrors Places tab's clean mental model) */}
          <View style={styles.headerBar}>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>Smart Packing List</Text>
              <Text style={styles.sectionSub}>
                {packingItems.length === 0
                  ? 'Preview a template or add items one by one'
                  : `${packedCount} of ${packingItems.length} packed (${packedPct}%)`}
              </Text>
            </View>
            {canEdit && (
              <View style={styles.packHeaderBtns}>
                <TouchableOpacity
                  style={styles.tplToggleBtn}
                  onPress={openTemplatesSheet}
                  activeOpacity={0.85}
                >
                  <Text style={styles.tplToggleText}>✨ Templates</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.addBtn}
                  onPress={openAddItemModal}
                  activeOpacity={0.85}
                >
                  <Text style={styles.addBtnText}>+ Item</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>

          {/* Progress Bar + Bulk Management Tools (only when items exist) */}
          {packingItems.length > 0 && (
            <View style={styles.packProgressCard}>
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: `${packedPct}%` }]} />
              </View>
              {canEdit && (
                <View style={styles.packToolsRow}>
                  <TouchableOpacity
                    style={styles.saveTplPill}
                    onPress={() => {
                      setTplName(`${trip.destinationCity || trip.title} List`);
                      setSaveTplModalOpen(true);
                    }}
                    activeOpacity={0.82}
                  >
                    <Text style={styles.saveTplPillText}>💾 Save Template</Text>
                  </TouchableOpacity>
                  {packedCount > 0 && (
                    <TouchableOpacity
                      style={styles.toolGhostPill}
                      onPress={handleUncheckAllPacking}
                      activeOpacity={0.82}
                    >
                      <Text style={styles.toolGhostText}>↺ Uncheck All</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    style={styles.toolDangerPill}
                    onPress={handleClearAllPacking}
                    activeOpacity={0.82}
                  >
                    <Text style={styles.toolDangerText}>🗑️ Clear List</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          )}

          {/* Instant Undo Banner after applying a template */}
          {lastBatchUndo && canEdit && (
            <View style={styles.undoBanner}>
              <Text style={styles.undoBannerText} numberOfLines={1}>
                Added {lastBatchUndo.addedIds.length} items from “{lastBatchUndo.templateName}”
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <TouchableOpacity onPress={handleUndoLastTemplate} activeOpacity={0.8}>
                  <Text style={styles.undoActionText}>Undo</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setLastBatchUndo(null)}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Text style={styles.undoDismissText}>✕</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* Real Filter Chips (matches Places' Day Filter mental model!) */}
          {packingItems.length > 0 && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.dayChipRow}
            >
              <TouchableOpacity
                onPress={() => setPackingFilter('all')}
                style={[styles.dayChip, effectivePackingFilter === 'all' && styles.dayChipActive]}
              >
                <Text
                  style={[
                    styles.dayChipText,
                    effectivePackingFilter === 'all' && styles.dayChipTextActive,
                  ]}
                >
                  All ({packingItems.length})
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setPackingFilter('todo')}
                style={[styles.dayChip, effectivePackingFilter === 'todo' && styles.dayChipActive]}
              >
                <Text
                  style={[
                    styles.dayChipText,
                    effectivePackingFilter === 'todo' && styles.dayChipTextActive,
                  ]}
                >
                  To Pack ({todoCount})
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setPackingFilter('packed')}
                style={[
                  styles.dayChip,
                  effectivePackingFilter === 'packed' && styles.dayChipActive,
                ]}
              >
                <Text
                  style={[
                    styles.dayChipText,
                    effectivePackingFilter === 'packed' && styles.dayChipTextActive,
                  ]}
                >
                  Packed ({packedCount})
                </Text>
              </TouchableOpacity>
              {activePackingCategories.map((cat) => {
                const meta = PACKING_CATEGORY_META[cat];
                const count = packingItems.filter((i) => i.category === cat).length;
                const active = effectivePackingFilter === cat;
                return (
                  <TouchableOpacity
                    key={cat}
                    onPress={() => setPackingFilter(cat)}
                    style={[styles.dayChip, active && styles.dayChipActive]}
                  >
                    <Text style={[styles.dayChipText, active && styles.dayChipTextActive]}>
                      {meta.emoji} {meta.label} ({count})
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          )}

          {/* Empty State OR Category-Grouped Checklist */}
          {packingItems.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text style={{ fontSize: 30 }}>🎒</Text>
              <Text style={styles.emptyTitle}>Nothing on your packing list yet</Text>
              <Text style={styles.emptySub}>
                Browse ready-made templates and preview/pick only the items you need, or add custom items.
              </Text>
              {canEdit && (
                <View style={styles.emptyBtnRow}>
                  <TouchableOpacity
                    style={styles.emptyCta}
                    onPress={openTemplatesSheet}
                    activeOpacity={0.85}
                  >
                    <Text style={styles.emptyCtaText}>✨ Browse Templates</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.emptySecondaryCta}
                    onPress={openAddItemModal}
                    activeOpacity={0.85}
                  >
                    <Text style={styles.emptySecondaryCtaText}>+ Add Item</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          ) : filteredPackingGroups.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text style={{ fontSize: 26 }}>
                {effectivePackingFilter === 'todo' ? '🎉' : '🎒'}
              </Text>
              <Text style={styles.emptyTitle}>
                {effectivePackingFilter === 'todo'
                  ? 'All packed and ready to go!'
                  : 'No items in this filter'}
              </Text>
              <TouchableOpacity
                style={styles.emptySecondaryCta}
                onPress={() => setPackingFilter('all')}
              >
                <Text style={styles.emptySecondaryCtaText}>Show All Items</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.packGroupsWrap}>
              {filteredPackingGroups.map(({ category, items }) => {
                const meta = PACKING_CATEGORY_META[category] ?? PACKING_CATEGORY_META.essentials;
                const grpPacked = items.filter((i) => i.packed).length;
                return (
                  <View key={category} style={styles.packGroupBlock}>
                    <View style={styles.packGroupHeader}>
                      <Text style={styles.packGroupTitle}>
                        {meta.emoji} {meta.label}
                      </Text>
                      <Text style={styles.packGroupCount}>
                        {grpPacked}/{items.length}
                      </Text>
                    </View>
                    <View style={styles.listGap}>
                      {items.map((item) => (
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
                          <Text
                            style={[styles.packLabel, { flex: 1 }, item.packed && styles.packLabelDone]}
                            numberOfLines={2}
                          >
                            {item.label}
                          </Text>
                          {item.quantity && item.quantity > 1 ? (
                            <View style={styles.qtyBadge}>
                              <Text style={styles.qtyBadgeText}>×{item.quantity}</Text>
                            </View>
                          ) : null}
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
                      ))}
                    </View>
                  </View>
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

      {/* TEMPLATE BROWSER & ITEM PREVIEW SHEET (Zero accidental blind dumps!) */}
      <BottomSheetModal
        visible={templatesModalOpen}
        title={
          previewTemplate
            ? `${previewTemplate.emoji} ${previewTemplate.name}`
            : '✨ Packing Templates'
        }
        onClose={() => {
          setTemplatesModalOpen(false);
          setPreviewTemplate(null);
        }}
        footer={
          previewTemplate ? (
            <TouchableOpacity
              style={[
                styles.saveModalBtn,
                { marginTop: 0 },
                previewSelectedIdx.size === 0 && { opacity: 0.45 },
              ]}
              onPress={handleConfirmTemplateSelection}
              disabled={previewSelectedIdx.size === 0}
              activeOpacity={0.88}
            >
              <Text style={styles.saveModalBtnText}>
                Add {previewSelectedIdx.size}{' '}
                {previewSelectedIdx.size === 1 ? 'Selected Item' : 'Selected Items'} ✓
              </Text>
            </TouchableOpacity>
          ) : undefined
        }
      >
        {!previewTemplate ? (
          <View style={{ gap: 10 }}>
            <Text style={styles.sectionSub}>
              Tap any template to preview its items and pick only what you want before adding.
            </Text>
            <View style={styles.templatesGrid}>
              {allTemplates.map((tpl) => {
                const isRec =
                  tpl.isBuiltIn && packingSuggestion.recommendedTemplateIds.includes(tpl.id);
                return (
                  <TouchableOpacity
                    key={tpl.id}
                    style={[styles.tplCard, isRec && styles.tplCardRecommended]}
                    onPress={() => handleOpenTemplatePreview(tpl)}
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
                      Preview {tpl.items.length} items →
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        ) : (
          <View style={{ gap: 10 }}>
            <View style={styles.previewToolbar}>
              <TouchableOpacity
                onPress={() => setPreviewTemplate(null)}
                style={styles.previewBackBtn}
                activeOpacity={0.8}
              >
                <Text style={styles.previewBackText}>← All Templates</Text>
              </TouchableOpacity>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <TouchableOpacity
                  onPress={() => {
                    const allNew = new Set<number>();
                    previewItems.forEach((it, idx) => {
                      if (!existingPackingKeys.has(it.label.trim().toLowerCase())) {
                        allNew.add(idx);
                      }
                    });
                    setPreviewSelectedIdx(allNew);
                  }}
                >
                  <Text style={styles.previewSelectLink}>Select All</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setPreviewSelectedIdx(new Set())}>
                  <Text style={styles.previewSelectLinkMuted}>None</Text>
                </TouchableOpacity>
              </View>
            </View>

            <View style={{ gap: 6 }}>
              {previewItems.map((it, idx) => {
                const alreadyExists = existingPackingKeys.has(it.label.trim().toLowerCase());
                const selected = previewSelectedIdx.has(idx);
                const meta =
                  PACKING_CATEGORY_META[it.category] ?? PACKING_CATEGORY_META.essentials;
                return (
                  <TouchableOpacity
                    key={`${it.label}_${idx}`}
                    style={[
                      styles.previewItemRow,
                      alreadyExists && styles.previewItemAlready,
                    ]}
                    onPress={() => {
                      if (alreadyExists) return;
                      Haptics.selectionAsync().catch(() => {});
                      handleTogglePreviewItem(idx);
                    }}
                    disabled={alreadyExists}
                    activeOpacity={0.82}
                  >
                    <View
                      style={[
                        styles.checkBox,
                        selected && styles.checkBoxDone,
                        alreadyExists && { borderColor: colors.inkSoft, opacity: 0.5 },
                      ]}
                    >
                      <Text style={styles.checkMark}>
                        {alreadyExists || selected ? '✓' : ''}
                      </Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text
                        style={[
                          styles.packLabel,
                          alreadyExists && { color: colors.inkMuted },
                        ]}
                      >
                        {it.label}
                        {it.quantity && it.quantity > 1 ? ` ×${it.quantity}` : ''}
                      </Text>
                      <Text style={styles.packCatText}>
                        {meta.emoji} {meta.label}
                        {alreadyExists ? ' · Already in your list' : ''}
                      </Text>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        )}
      </BottomSheetModal>

      {/* ADD CUSTOM PACKING ITEM SHEET */}
      <BottomSheetModal
        visible={addItemModalOpen}
        title="🎒 Add Packing Item"
        onClose={() => setAddItemModalOpen(false)}
        footer={
          <TouchableOpacity
            style={[styles.saveModalBtn, { marginTop: 0 }]}
            onPress={handleSaveNewPackingItem}
            activeOpacity={0.88}
          >
            <Text style={styles.saveModalBtnText}>Add to Packing List ✓</Text>
          </TouchableOpacity>
        }
      >
        <Text style={styles.fieldLabel}>Item Name *</Text>
        <TextInput
          value={newItemLabel}
          onChangeText={setNewItemLabel}
          placeholder="e.g. GoPro battery, Rain jacket, Sunglasses"
          placeholderTextColor={colors.inkSoft}
          style={styles.input}
          autoFocus
          returnKeyType="done"
          onSubmitEditing={handleSaveNewPackingItem}
        />

        <Text style={styles.fieldLabel}>Category</Text>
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

        <Text style={styles.fieldLabel}>Quantity</Text>
        <View style={styles.qtyStepperRow}>
          <TouchableOpacity
            onPress={() => setNewItemQty((q) => Math.max(1, q - 1))}
            style={styles.qtyStepBtn}
            activeOpacity={0.8}
          >
            <Text style={styles.qtyStepText}>−</Text>
          </TouchableOpacity>
          <Text style={styles.qtyStepVal}>{newItemQty}</Text>
          <TouchableOpacity
            onPress={() => setNewItemQty((q) => Math.min(20, q + 1))}
            style={styles.qtyStepBtn}
            activeOpacity={0.8}
          >
            <Text style={styles.qtyStepText}>+</Text>
          </TouchableOpacity>
        </View>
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
    packHeaderBtns: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    packProgressCard: {
      backgroundColor: COLORS.card,
      borderRadius: 16,
      padding: 13,
      borderWidth: 1,
      borderColor: COLORS.border,
      gap: 10,
    },
    packToolsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 8,
    },
    saveTplPill: {
      backgroundColor: COLORS.amberSoft,
      paddingHorizontal: 11,
      paddingVertical: 5,
      borderRadius: 99,
      borderWidth: 1,
      borderColor: COLORS.amberBorder,
    },
    saveTplPillText: { fontSize: 11, fontWeight: '800', color: COLORS.amberText },
    toolGhostPill: {
      backgroundColor: COLORS.surfaceMuted,
      paddingHorizontal: 11,
      paddingVertical: 5,
      borderRadius: 99,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    toolGhostText: { fontSize: 11, fontWeight: '800', color: COLORS.inkMuted },
    toolDangerPill: {
      backgroundColor: COLORS.roseSoft,
      paddingHorizontal: 11,
      paddingVertical: 5,
      borderRadius: 99,
      borderWidth: 1,
      borderColor: COLORS.roseBorder,
    },
    toolDangerText: { fontSize: 11, fontWeight: '800', color: COLORS.rose },
    undoBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      backgroundColor: COLORS.indigoSoft,
      borderRadius: 13,
      paddingHorizontal: 13,
      paddingVertical: 10,
      borderWidth: 1,
      borderColor: COLORS.indigoBorder,
    },
    undoBannerText: {
      flex: 1,
      fontSize: 12,
      fontWeight: '700',
      color: COLORS.ink,
    },
    undoActionText: {
      fontSize: 12.5,
      fontWeight: '900',
      color: COLORS.indigo,
    },
    undoDismissText: {
      fontSize: 13,
      fontWeight: '800',
      color: COLORS.inkMuted,
    },
    emptyBtnRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'center',
      gap: 8,
      marginTop: 4,
    },
    emptySecondaryCta: {
      marginTop: 8,
      backgroundColor: COLORS.surfaceMuted,
      paddingHorizontal: 15,
      paddingVertical: 9,
      borderRadius: 99,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    emptySecondaryCtaText: {
      fontSize: 12.5,
      fontWeight: '800',
      color: COLORS.ink,
    },
    packGroupsWrap: { gap: 14 },
    packGroupBlock: { gap: 8 },
    packGroupHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 2,
    },
    packGroupTitle: {
      fontSize: 12,
      fontWeight: '900',
      color: COLORS.inkMuted,
      letterSpacing: 0.3,
    },
    packGroupCount: {
      fontSize: 11.5,
      fontWeight: '800',
      color: COLORS.inkSoft,
    },
    qtyBadge: {
      backgroundColor: COLORS.surfaceMuted,
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 99,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    qtyBadgeText: {
      fontSize: 10.5,
      fontWeight: '800',
      color: COLORS.inkMuted,
    },
    previewToolbar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      paddingBottom: 6,
      borderBottomWidth: 1,
      borderBottomColor: COLORS.borderSoft,
    },
    previewBackBtn: {
      paddingVertical: 4,
      paddingRight: 8,
    },
    previewBackText: {
      fontSize: 12.5,
      fontWeight: '800',
      color: COLORS.coralDark,
    },
    previewSelectLink: {
      fontSize: 12,
      fontWeight: '800',
      color: COLORS.indigo,
    },
    previewSelectLinkMuted: {
      fontSize: 12,
      fontWeight: '700',
      color: COLORS.inkMuted,
    },
    previewItemRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: COLORS.card,
      borderRadius: 13,
      paddingHorizontal: 11,
      paddingVertical: 10,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    previewItemAlready: {
      backgroundColor: COLORS.surfaceMuted,
      opacity: 0.65,
    },
    qtyStepperRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      marginTop: 2,
    },
    qtyStepBtn: {
      width: 38,
      height: 38,
      borderRadius: 12,
      backgroundColor: COLORS.surfaceMuted,
      borderWidth: 1,
      borderColor: COLORS.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    qtyStepText: {
      fontSize: 18,
      fontWeight: '900',
      color: COLORS.ink,
    },
    qtyStepVal: {
      minWidth: 28,
      textAlign: 'center',
      fontSize: 16,
      fontWeight: '900',
      color: COLORS.ink,
    },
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
