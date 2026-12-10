import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import { useTheme, useThemedStyles } from '../../context/ThemeContext';
import { generateId } from '../../db/database';
import {
  pickMultipleDocumentImagesWithMeta,
  pickPdfOrImageFile,
} from '../../services/documentImportService';
import { recognizeTextWithDiagnostics } from '../../services/nativeOcr';
import {
  parseVaultDocMetadataFromOcr,
  persistVaultPages,
  VAULT_CATEGORIES_LIST,
  VAULT_CATEGORY_META,
} from '../../services/vaultService';
import { ThemeColors } from '../../theme/tokens';
import { VaultDocCategory, VaultDocument } from '../../types/models';
import { DatePickerField } from '../forms/DatePickerField';
import { BottomSheetModal } from '../layout/BottomSheetModal';

interface Props {
  visible: boolean;
  tripId?: string; // undefined = Personal Travel Wallet (Passport tab)
  editingDoc?: VaultDocument | null;
  onClose: () => void;
  onSave: (doc: VaultDocument) => void;
}

/**
 * Clean modal for adding or editing an Offline Travel Vault document (PDF, photo, or camera scan).
 * Auto-extracts category, title, reference/policy #, and expiry date offline when a PDF/photo is picked.
 */
export const AddVaultDocModal: React.FC<Props> = ({
  visible,
  tripId,
  editingDoc,
  onClose,
  onSave,
}) => {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const [category, setCategory] = useState<VaultDocCategory>(tripId ? 'visa' : 'passport_id');
  const [title, setTitle] = useState('');
  const [referenceCode, setReferenceCode] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [notes, setNotes] = useState('');
  const [pageUris, setPageUris] = useState<string[]>([]);
  const [isProtected, setIsProtected] = useState(!tripId);
  const [isPinned, setIsPinned] = useState(Boolean(tripId));
  const [importing, setImporting] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible) return;
    if (editingDoc) {
      setCategory(editingDoc.category);
      setTitle(editingDoc.title);
      setReferenceCode(editingDoc.referenceCode || '');
      setExpiryDate(editingDoc.expiryDate || '');
      setNotes(editingDoc.notes || '');
      setPageUris(editingDoc.pageUris ?? []);
      setIsProtected(Boolean(editingDoc.isProtected));
      setIsPinned(Boolean(editingDoc.isPinned));
    } else {
      const defCat: VaultDocCategory = tripId ? 'voucher' : 'passport_id';
      setCategory(defCat);
      setTitle('');
      setReferenceCode('');
      setExpiryDate('');
      setNotes('');
      setPageUris([]);
      setIsProtected(VAULT_CATEGORY_META[defCat].defaultProtected);
      setIsPinned(Boolean(tripId));
    }
  }, [visible, editingDoc, tripId]);

  const tryAutoExtractMeta = async (firstUri: string, fileName?: string) => {
    try {
      const ocr = await recognizeTextWithDiagnostics(firstUri);
      const parsed = parseVaultDocMetadataFromOcr(ocr.text || '', fileName);
      if (!title.trim() && parsed.title) setTitle(parsed.title);
      if (!referenceCode.trim() && parsed.referenceCode) setReferenceCode(parsed.referenceCode);
      if (!expiryDate.trim() && parsed.expiryDate) setExpiryDate(parsed.expiryDate);
      if (parsed.isLikelyVaultDoc || parsed.category !== 'other') {
        setCategory(parsed.category);
        if (parsed.defaultProtected) setIsProtected(true);
      }
    } catch {
      // Ignore OCR errors cleanly
    }
  };

  const handlePickPdf = async () => {
    setImporting(true);
    try {
      const picked = await pickPdfOrImageFile();
      if (!picked || picked.imageUris.length === 0) return;
      setPageUris((prev) => [...prev, ...picked.imageUris].slice(0, 8));
      await tryAutoExtractMeta(picked.imageUris[0], picked.fileName);
      Haptics.selectionAsync().catch(() => {});
    } catch {
      Alert.alert('Import failed', 'Could not read that PDF or file. Try another file or photo.');
    } finally {
      setImporting(false);
    }
  };

  const handlePickPhotos = async () => {
    setImporting(true);
    try {
      const imgs = await pickMultipleDocumentImagesWithMeta(6);
      if (imgs.length === 0) return;
      const uris = imgs.map((i) => i.uri);
      setPageUris((prev) => [...prev, ...uris].slice(0, 8));
      await tryAutoExtractMeta(uris[0], imgs[0].fileName);
      Haptics.selectionAsync().catch(() => {});
    } catch {
      Alert.alert('Photo error', 'Could not open your photo library.');
    } finally {
      setImporting(false);
    }
  };

  const handleSnapCamera = async () => {
    setImporting(true);
    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        Alert.alert('Camera permission needed', 'Allow camera access to scan a travel document.');
        return;
      }
      const res = await ImagePicker.launchCameraAsync({ quality: 0.9 });
      if (res.canceled || !res.assets?.[0]?.uri) return;
      const uri = res.assets[0].uri;
      setPageUris((prev) => [...prev, uri].slice(0, 8));
      await tryAutoExtractMeta(uri);
      Haptics.selectionAsync().catch(() => {});
    } catch {
      Alert.alert('Camera error', 'Could not capture photo.');
    } finally {
      setImporting(false);
    }
  };

  const handleSave = async () => {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      Alert.alert('Document name needed', 'Give this document a short name (e.g. Schengen Visa).');
      return;
    }
    setSaving(true);
    try {
      const docId = editingDoc ? editingDoc.id : generateId('vault');
      const persistedPages =
        pageUris.length > 0 ? await persistVaultPages(pageUris, docId, tripId) : [];
      const payload: VaultDocument = {
        id: docId,
        tripId,
        category,
        title: cleanTitle,
        referenceCode: referenceCode.trim().toUpperCase() || undefined,
        expiryDate: expiryDate.trim() || undefined,
        notes: notes.trim() || undefined,
        pageUris: persistedPages,
        isProtected,
        isPinned: Boolean(tripId) && isPinned,
        createdAt: editingDoc ? editingDoc.createdAt : new Date().toISOString(),
      };
      onSave(payload);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <BottomSheetModal
      visible={visible}
      title={
        editingDoc
          ? '✏️ Edit Vault Document'
          : tripId
            ? '🔐 Add to Trip Vault'
            : '🪪 Add to Personal Wallet'
      }
      onClose={onClose}
      footer={
        <TouchableOpacity
          onPress={handleSave}
          disabled={saving || importing}
          style={[styles.primaryBtn, (saving || importing) && { opacity: 0.55 }]}
          activeOpacity={0.9}
        >
          <Text style={styles.primaryBtnText}>
            {saving ? 'Saving offline…' : editingDoc ? 'Save Changes ✨' : 'Save Offline to Vault 🔐'}
          </Text>
        </TouchableOpacity>
      }
    >
      {/* Import Source Buttons */}
      <Text style={styles.label}>Attach PDF or Photo (Stored 100% Offline)</Text>
      <View style={styles.importRow}>
        <TouchableOpacity
          onPress={handlePickPdf}
          disabled={importing}
          style={styles.importBtn}
          activeOpacity={0.82}
        >
          <Text style={styles.importEmoji}>📄</Text>
          <Text style={styles.importText}>Pick PDF</Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={handlePickPhotos}
          disabled={importing}
          style={styles.importBtn}
          activeOpacity={0.82}
        >
          <Text style={styles.importEmoji}>🖼️</Text>
          <Text style={styles.importText}>Photos</Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={handleSnapCamera}
          disabled={importing}
          style={styles.importBtn}
          activeOpacity={0.82}
        >
          <Text style={styles.importEmoji}>📷</Text>
          <Text style={styles.importText}>Camera</Text>
        </TouchableOpacity>
      </View>

      {importing && (
        <View style={styles.importingRow}>
          <ActivityIndicator size="small" color={colors.indigo} />
          <Text style={styles.importingText}>Rendering pages &amp; reading metadata offline…</Text>
        </View>
      )}

      {pageUris.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.thumbRow}
        >
          {pageUris.map((uri, idx) => (
            <View key={`${uri}_${idx}`} style={styles.thumbWrap}>
              <Image source={{ uri }} style={styles.thumbImg} />
              <TouchableOpacity
                onPress={() => setPageUris((prev) => prev.filter((_, i) => i !== idx))}
                style={styles.thumbRemove}
              >
                <Text style={styles.thumbRemoveText}>✕</Text>
              </TouchableOpacity>
              <View style={styles.thumbPageBadge}>
                <Text style={styles.thumbPageText}>P{idx + 1}</Text>
              </View>
            </View>
          ))}
        </ScrollView>
      )}

      <Text style={[styles.label, { marginTop: 10 }]}>Document Type</Text>
      <View style={styles.catGrid}>
        {VAULT_CATEGORIES_LIST.map((cat) => {
          const active = category === cat.id;
          return (
            <TouchableOpacity
              key={cat.id}
              onPress={() => {
                setCategory(cat.id);
                if (!editingDoc && cat.defaultProtected) {
                  setIsProtected(true);
                }
              }}
              style={[styles.catChip, active && styles.catChipActive]}
              activeOpacity={0.82}
            >
              <Text style={styles.catEmoji}>{cat.emoji}</Text>
              <Text style={[styles.catText, active && styles.catTextActive]}>{cat.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <Text style={[styles.label, { marginTop: 10 }]}>Document Title</Text>
      <TextInput
        value={title}
        onChangeText={setTitle}
        placeholder={tripId ? 'e.g. Schengen Visa, Swiss Travel Pass, Hotel Voucher' : 'e.g. Indian Passport, Annual Travel Insurance'}
        placeholderTextColor={colors.inkSoft}
        style={styles.input}
      />

      <View style={styles.twoCol}>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>Ref / Policy # (Optional)</Text>
          <TextInput
            value={referenceCode}
            onChangeText={setReferenceCode}
            placeholder="e.g. POL-88421"
            placeholderTextColor={colors.inkSoft}
            autoCapitalize="characters"
            style={styles.input}
          />
        </View>
        <View style={{ flex: 1 }}>
          <DatePickerField
            label="Valid Until (Opt)"
            value={expiryDate}
            onChange={setExpiryDate}
            placeholder="Pick date"
            compact
          />
        </View>
      </View>

      <Text style={[styles.label, { marginTop: 6 }]}>Notes (Optional)</Text>
      <TextInput
        value={notes}
        onChangeText={setNotes}
        placeholder="e.g. Emergency helpline, entry gate, seat"
        placeholderTextColor={colors.inkSoft}
        style={styles.input}
      />

      {/* Protect & Pin Toggles */}
      <TouchableOpacity
        onPress={() => {
          Haptics.selectionAsync().catch(() => {});
          setIsProtected((v) => !v);
        }}
        style={[styles.toggleCard, isProtected && styles.toggleCardProtected]}
        activeOpacity={0.85}
      >
        <Text style={styles.toggleEmoji}>{isProtected ? '🔒' : '🔓'}</Text>
        <View style={{ flex: 1 }}>
          <Text style={styles.toggleTitle}>Protect with Fingerprint / Device PIN</Text>
          <Text style={styles.toggleSub}>
            {isProtected
              ? 'Requires biometric or device PIN unlock before viewing.'
              : 'Opens in 1 tap without an unlock prompt.'}
          </Text>
        </View>
      </TouchableOpacity>

      {Boolean(tripId) && (
        <TouchableOpacity
          onPress={() => {
            Haptics.selectionAsync().catch(() => {});
            setIsPinned((v) => !v);
          }}
          style={[styles.toggleCard, isPinned && styles.toggleCardPinned]}
          activeOpacity={0.85}
        >
          <Text style={styles.toggleEmoji}>📌</Text>
          <View style={{ flex: 1 }}>
            <Text style={styles.toggleTitle}>Pin to Active Trip “Today” Card</Text>
            <Text style={styles.toggleSub}>
              {isPinned
                ? 'Shows as a 1-tap quick shortcut on Today / Up Next.'
                : 'Available inside Bookings → Travel Vault.'}
            </Text>
          </View>
        </TouchableOpacity>
      )}
    </BottomSheetModal>
  );
};

const createStyles = (COLORS: ThemeColors) =>
  StyleSheet.create({
    label: {
      fontSize: 12,
      fontWeight: '700',
      color: COLORS.inkMuted,
      marginBottom: 5,
    },
    importRow: {
      flexDirection: 'row',
      gap: 8,
    },
    importBtn: {
      flex: 1,
      backgroundColor: COLORS.surfaceMuted,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 12,
      paddingVertical: 10,
      alignItems: 'center',
      gap: 3,
    },
    importEmoji: { fontSize: 18 },
    importText: { fontSize: 12, fontWeight: '800', color: COLORS.ink },
    importingRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginTop: 8,
    },
    importingText: { fontSize: 12, fontWeight: '600', color: COLORS.indigo },
    thumbRow: {
      gap: 8,
      paddingTop: 10,
      paddingBottom: 2,
    },
    thumbWrap: {
      width: 68,
      height: 88,
      borderRadius: 10,
      overflow: 'hidden',
      borderWidth: 1,
      borderColor: COLORS.border,
      backgroundColor: COLORS.cardWarm,
    },
    thumbImg: { width: '100%', height: '100%' },
    thumbRemove: {
      position: 'absolute',
      top: 3,
      right: 3,
      width: 20,
      height: 20,
      borderRadius: 10,
      backgroundColor: 'rgba(15,23,42,0.78)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    thumbRemoveText: { color: '#FFFFFF', fontSize: 10, fontWeight: '900' },
    thumbPageBadge: {
      position: 'absolute',
      bottom: 3,
      left: 3,
      backgroundColor: 'rgba(15,23,42,0.75)',
      borderRadius: 6,
      paddingHorizontal: 5,
      paddingVertical: 1,
    },
    thumbPageText: { color: '#FFFFFF', fontSize: 9.5, fontWeight: '800' },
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
      backgroundColor: COLORS.indigo,
      borderColor: COLORS.indigo,
    },
    catEmoji: { fontSize: 13, includeFontPadding: false },
    catText: { fontSize: 12, fontWeight: '700', color: COLORS.ink, includeFontPadding: false },
    catTextActive: { color: '#FFFFFF' },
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
      marginBottom: 8,
    },
    twoCol: {
      flexDirection: 'row',
      gap: 10,
      alignItems: 'flex-start',
    },
    toggleCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: COLORS.surfaceMuted,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 12,
      padding: 11,
      marginTop: 6,
    },
    toggleCardProtected: {
      borderColor: COLORS.indigo,
      backgroundColor: COLORS.cardWarm,
    },
    toggleCardPinned: {
      borderColor: COLORS.coralBorder,
      backgroundColor: COLORS.coralSoft,
    },
    toggleEmoji: { fontSize: 18 },
    toggleTitle: { fontSize: 12.5, fontWeight: '800', color: COLORS.ink },
    toggleSub: { fontSize: 11, color: COLORS.inkMuted, marginTop: 1 },
    primaryBtn: {
      backgroundColor: COLORS.indigo,
      borderRadius: 14,
      paddingVertical: 14,
      alignItems: 'center',
    },
    primaryBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
  });
