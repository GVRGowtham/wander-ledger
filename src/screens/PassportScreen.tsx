import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import * as FileSystem from 'expo-file-system/legacy';
import { GoogleLogoSvg } from '../components/icons/GoogleLogoSvg';
import { BottomSheetModal } from '../components/layout/BottomSheetModal';
import { AddVaultDocModal } from '../components/modals/AddVaultDocModal';
import { HomeCurrencyPickerModal } from '../components/modals/HomeCurrencyPickerModal';
import { VaultDocumentViewerModal } from '../components/modals/VaultDocumentViewerModal';
import { APP_BUILD, APP_VERSION } from '../config/appVersion';
import { useApp } from '../context/AppContext';
import { ThemePreference, useTheme, useThemedStyles } from '../context/ThemeContext';
import { generateId } from '../db/database';
import { CURRENCY_BY_CODE } from '../services/currencyDirectory';
import { DriveBackupMetadata, formatBytes } from '../services/driveBackupHelpers';
import { formatDistanceValue, milesToKm } from '../services/distanceUtils';
import { formatHumanDateRange } from '../services/flightTimingUtils';
import {
  DEFAULT_UNAVAILABLE_CAPABILITIES,
  getOnDeviceAiCapabilities,
  getOnDeviceAiDownloadState,
  LocalAiDownloadState,
  NativeGenAiCapabilities,
  startOnDeviceAiDownload,
} from '../services/localAiService';
import { shareLocalFileSafely } from '../services/shareMediaService';
import { buildTripSpendLedger } from '../services/spendCurrencyUtils';
import {
  deriveGlobalTravelGeography,
  formatPassportStampMonthYear,
} from '../services/travelGeography';
import {
  authenticateForVaultDocument,
  VAULT_CATEGORY_META,
} from '../services/vaultService';
import { ThemeColors, ThemeShadows } from '../theme/tokens';
import { DistanceUnit, LoyaltyAccount, VaultDocument } from '../types/models';

const LIGHT_STAMP_STYLES = [
  { border: '#E11D48', bg: '#FFF1F2', text: '#BE123C', tilt: '-5deg' },
  { border: '#0284C7', bg: '#F0F9FF', text: '#0369A1', tilt: '4deg' },
  { border: '#059669', bg: '#ECFDF5', text: '#047857', tilt: '-3deg' },
  { border: '#7C3AED', bg: '#F5F3FF', text: '#6D28D9', tilt: '5deg' },
];

const DARK_STAMP_STYLES = [
  { border: '#FB7185', bg: '#311521', text: '#FDA4AF', tilt: '-5deg' },
  { border: '#38BDF8', bg: '#102638', text: '#7DD3FC', tilt: '4deg' },
  { border: '#34D399', bg: '#0F2A23', text: '#6EE7B7', tilt: '-3deg' },
  { border: '#A78BFA', bg: '#221B3E', text: '#C4B5FD', tilt: '5deg' },
];

const APPEARANCE_OPTIONS: ReadonlyArray<{ id: ThemePreference; icon: string; label: string }> = [
  { id: 'system', icon: '📱', label: 'System' },
  { id: 'light', icon: '☀️', label: 'Light' },
  { id: 'dark', icon: '🌙', label: 'Dark' },
];

const QUICK_CURRENCIES = ['USD', 'INR', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'SGD'];

const LOYALTY_CATEGORIES: ReadonlyArray<{
  id: LoyaltyAccount['category'];
  emoji: string;
  label: string;
  defaultUnit: 'mi' | 'pts';
}> = [
  { id: 'airline', emoji: '✈️', label: 'Airline', defaultUnit: 'mi' },
  { id: 'hotel', emoji: '🏨', label: 'Hotel', defaultUnit: 'pts' },
  { id: 'rail', emoji: '🚆', label: 'Rail', defaultUnit: 'pts' },
  { id: 'card', emoji: '💳', label: 'Card', defaultUnit: 'pts' },
];

function getLoyaltyCategoryEmoji(cat: LoyaltyAccount['category']): string {
  if (cat === 'airline') return '✈️';
  if (cat === 'hotel') return '🏨';
  if (cat === 'rail') return '🚆';
  return '💳';
}

interface Props {
  onOpenWelcome: () => void;
  initialSection?: 'passport' | 'settings';
  sectionNonce?: number;
}

export const PassportScreen: React.FC<Props> = ({
  onOpenWelcome,
  initialSection = 'passport',
  sectionNonce = 0,
}) => {
  const {
    profile,
    driveBusyMode,
    driveProgress,
    driveError,
    lastDriveBackupAt,
    lastDriveBackupSummary,
    driveRemoteBackup,
    driveAutoBackupEnabled,
    drivePendingWifiBackup,
    signInWithGoogleAccount,
    signOutGoogleAccount,
    backUpToGoogleDrive,
    queueDriveBackupForWifi,
    restoreFromGoogleDrive,
    deleteGoogleDriveCloudBackup,
    toggleDailyDriveBackup,
    refreshDriveBackupMetadata,
    trips,
    allFlights,
    allTransports,
    allStops,
    allStays,
    allExpenses,
    allMemories,
    allVaultDocs,
    loyaltyAccounts,
    saveLoyaltyAccount,
    removeLoyaltyAccount,
    fxRates,
    fxSnapshots,
    fxSource,
    remindersEnabled,
    scheduledRemindersCount,
    toggleTravelReminders,
    updateProfileSettings,
    clearAllData,
    getPersonalVaultDocs,
    addVaultDoc,
    editVaultDoc,
    removeVaultDoc,
  } = useApp();

  const {
    preference: themePref,
    setThemePreference,
    isDark,
    colors,
  } = useTheme();
  const styles = useThemedStyles(createStyles);
  const stampStyles = isDark ? DARK_STAMP_STYLES : LIGHT_STAMP_STYLES;

  const [activeSection, setActiveSection] = useState<'passport' | 'settings'>(initialSection);
  const [currencyPickerOpen, setCurrencyPickerOpen] = useState(false);
  const [renameModal, setRenameModal] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [togglingReminders, setTogglingReminders] = useState(false);
  const [togglingAutoBackup, setTogglingAutoBackup] = useState(false);
  const [vaultModalOpen, setVaultModalOpen] = useState(false);
  const [editingVaultDoc, setEditingVaultDoc] = useState<VaultDocument | null>(null);
  const [viewingVaultDoc, setViewingVaultDoc] = useState<VaultDocument | null>(null);

  // Manual Loyalty Program CRUD modal state
  const [loyaltyModalOpen, setLoyaltyModalOpen] = useState(false);
  const [editingLoyalty, setEditingLoyalty] = useState<LoyaltyAccount | null>(null);
  const [loyName, setLoyName] = useState('');
  const [loyCat, setLoyCat] = useState<LoyaltyAccount['category']>('airline');
  const [loyNumber, setLoyNumber] = useState('');
  const [loyTier, setLoyTier] = useState('');
  const [loyBalance, setLoyBalance] = useState('');
  const [loyUnit, setLoyUnit] = useState<'mi' | 'pts'>('mi');
  const [copiedLoyaltyId, setCopiedLoyaltyId] = useState<string | null>(null);

  useEffect(() => {
    setActiveSection(initialSection);
  }, [initialSection, sectionNonce]);

  const personalVaultDocs = getPersonalVaultDocs();
  const tripVaultDocs = allVaultDocs.filter((d) => Boolean(d.tripId));

  const openAddLoyaltyModal = () => {
    setEditingLoyalty(null);
    setLoyName('');
    setLoyCat('airline');
    setLoyNumber('');
    setLoyTier('');
    setLoyBalance('');
    setLoyUnit('mi');
    setLoyaltyModalOpen(true);
  };

  const openEditLoyaltyModal = (acc: LoyaltyAccount) => {
    setEditingLoyalty(acc);
    setLoyName(acc.programName);
    setLoyCat(acc.category);
    setLoyNumber(acc.memberNumber || '');
    setLoyTier(acc.tier || '');
    setLoyBalance(acc.balance > 0 ? String(acc.balance) : '');
    setLoyUnit(acc.unitLabel);
    setLoyaltyModalOpen(true);
  };

  const handleSaveLoyalty = () => {
    const cleanName = loyName.trim();
    if (!cleanName) {
      Alert.alert('Program Name Required', 'Enter a loyalty program name (e.g. Marriott Bonvoy, KrisFlyer, Eurostar Club).');
      return;
    }
    const cleanBal = parseInt(loyBalance.replace(/[^0-9]/g, ''), 10);
    const payload: LoyaltyAccount = {
      id: editingLoyalty ? editingLoyalty.id : generateId('loy'),
      programName: cleanName,
      category: loyCat,
      memberNumber: loyNumber.trim() || undefined,
      tier: loyTier.trim() || undefined,
      balance: Number.isFinite(cleanBal) && cleanBal >= 0 ? cleanBal : 0,
      unitLabel: loyUnit,
      updatedAt: new Date().toISOString(),
    };
    saveLoyaltyAccount(payload);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    setLoyaltyModalOpen(false);
    setEditingLoyalty(null);
  };

  const handleDeleteLoyalty = (acc: LoyaltyAccount) => {
    Alert.alert(
      `Remove "${acc.programName}"?`,
      'Deletes this loyalty program from your Passport.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: () => {
            removeLoyaltyAccount(acc.id);
            setLoyaltyModalOpen(false);
            setEditingLoyalty(null);
          },
        },
      ]
    );
  };

  const handleCopyMemberNumber = async (acc: LoyaltyAccount) => {
    if (!acc.memberNumber) return;
    try {
      await Clipboard.setStringAsync(acc.memberNumber);
      Haptics.selectionAsync().catch(() => {});
      setCopiedLoyaltyId(acc.id);
      setTimeout(() => {
        setCopiedLoyaltyId((curr) => (curr === acc.id ? null : curr));
      }, 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleOpenPersonalDoc = async (doc: VaultDocument) => {
    const auth = await authenticateForVaultDocument(doc);
    if (!auth.ok) return;
    Haptics.selectionAsync().catch(() => {});
    setViewingVaultDoc(doc);
  };

  const handleSavePersonalDoc = (doc: VaultDocument) => {
    if (editingVaultDoc) {
      editVaultDoc(doc);
    } else {
      addVaultDoc(doc);
    }
    if (viewingVaultDoc && viewingVaultDoc.id === doc.id) {
      setViewingVaultDoc(doc);
    }
    setEditingVaultDoc(null);
    setVaultModalOpen(false);
  };

  const handleToggleProtectPersonalDoc = (doc: VaultDocument) => {
    const updated: VaultDocument = { ...doc, isProtected: !doc.isProtected };
    editVaultDoc(updated);
    setViewingVaultDoc(updated);
  };

  const handleDeletePersonalDoc = async (doc: VaultDocument) => {
    await removeVaultDoc(doc.id);
    setViewingVaultDoc(null);
  };
  const [aiDownloadState, setAiDownloadState] = useState<LocalAiDownloadState>({
    status: 'unavailable',
    bytesDownloaded: 0,
    totalBytes: 0,
    error: null,
  });
  const [aiCaps, setAiCaps] = useState<NativeGenAiCapabilities>(
    DEFAULT_UNAVAILABLE_CAPABILITIES
  );
  const [startingAiDownload, setStartingAiDownload] = useState(false);
  const prevAiStatusRef = useRef<LocalAiDownloadState['status']>('unavailable');

  useEffect(() => {
    let active = true;
    getOnDeviceAiDownloadState()
      .then((st) => {
        if (active) {
          prevAiStatusRef.current = st.status;
          setAiDownloadState(st);
        }
      })
      .catch(() => {});
    getOnDeviceAiCapabilities()
      .then((caps) => {
        if (active) setAiCaps(caps);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (aiDownloadState.status !== 'downloading') return;
    let active = true;
    const poll = () => {
      getOnDeviceAiDownloadState()
        .then((next) => {
          if (!active) return;
          const prevStatus = prevAiStatusRef.current;
          prevAiStatusRef.current = next.status;
          setAiDownloadState(next);
          if (prevStatus === 'downloading' && next.status === 'available') {
            getOnDeviceAiCapabilities(true)
              .then((caps) => {
                if (active) setAiCaps(caps);
              })
              .catch(() => {});
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
            Alert.alert(
              'Gemini Nano Ready ✨',
              'On-device Gemini Nano is ready via Android AICore! Offline AI Clean and trip summaries are now active.'
            );
          }
        })
        .catch(() => {});
    };
    const timer = setInterval(poll, 1000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [aiDownloadState.status]);

  const handlePrepareOnDeviceAi = async () => {
    if (startingAiDownload) return;
    setStartingAiDownload(true);
    try {
      const next = await startOnDeviceAiDownload();
      prevAiStatusRef.current = next.status;
      setAiDownloadState(next);
      if (next.status === 'available') {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        Alert.alert(
          'Gemini Nano Ready ✨',
          'On-device Gemini Nano is ready via Android AICore! Offline AI Clean and trip summaries are now active.'
        );
      }
    } finally {
      setStartingAiDownload(false);
    }
  };

  const isDriveBusy = driveBusyMode !== 'idle';
  const isGoogleConnected = profile?.authMode === 'google' && Boolean(profile?.email);

  // Multi-country geography: counts visited countries across trips, stops & open-jaw legs,
  // while keeping <24h airside airport layovers separate as Transit Hubs.
  const geography = deriveGlobalTravelGeography(trips, allFlights, allTransports, allStops);
  const countryStamps = geography.countryStamps;
  const transitHubs = geography.transitHubs;

  const distanceUnit: DistanceUnit = profile?.distanceUnit ?? 'km';
  const totalDistanceKm =
    allFlights.reduce((acc, f) => acc + milesToKm(f.distanceMiles), 0) +
    allTransports.reduce((acc, t) => acc + (t.distanceKm ?? 0), 0);
  const totalDistanceDisplay = formatDistanceValue(totalDistanceKm, distanceUnit);
  const loyaltyBalanceTotal = loyaltyAccounts.reduce((acc, l) => acc + l.balance, 0);
  const tripEarnedPoints = allFlights.reduce((acc, f) => acc + (f.milesEarned || 0), 0);
  const totalPoints = loyaltyBalanceTotal > 0 ? loyaltyBalanceTotal : tripEarnedPoints;

  const openRename = () => {
    setDraftName(profile?.displayName === 'Wanderer' ? '' : profile?.displayName || '');
    setRenameModal(true);
  };

  const handleSaveName = async () => {
    const clean = draftName.trim() || 'Wanderer';
    const parts = clean.split(/\s+/);
    const initials =
      parts.length >= 2
        ? `${parts[0][0]}${parts[1][0]}`.toUpperCase()
        : clean.slice(0, 2).toUpperCase() || 'WL';
    await updateProfileSettings({ displayName: clean, avatarInitials: initials });
    setRenameModal(false);
  };

  const executeDriveRestore = async (mode: 'merge' | 'replace', accessToken?: string) => {
    const res = await restoreFromGoogleDrive(mode, accessToken);
    if (res.status === 'success') {
      Alert.alert(
        'Backup Restored ✨',
        `Restored ${res.tripsRestored ?? 0} ${(res.tripsRestored ?? 0) === 1 ? 'trip' : 'trips'}, ${res.itemsRestored ?? 0} entries, and ${res.mediaDownloaded ?? 0} ${(res.mediaDownloaded ?? 0) === 1 ? 'photo/receipt' : 'photos & receipts'} from Google Drive.`
      );
    } else if (res.status === 'no_backup') {
      Alert.alert(
        'No Backup Found',
        'There is no Wanderer’s Ledger backup in your Google Drive yet. Tap "Back Up Now" to create your first backup!'
      );
    } else {
      Alert.alert(
        'Restore Paused',
        res.error || 'Could not reach Google Drive right now. Your local data is safe.'
      );
    }
  };

  const promptRestoreChoices = (meta: DriveBackupMetadata, accessToken?: string) => {
    const sizeText = meta.totalMediaBytes > 0 ? ` (${formatBytes(meta.totalMediaBytes)})` : '';
    const backupSummary = `${meta.tripsCount} ${meta.tripsCount === 1 ? 'trip' : 'trips'} • ${meta.memoriesCount} ${meta.memoriesCount === 1 ? 'memory' : 'memories'} • ${meta.mediaCount} ${meta.mediaCount === 1 ? 'photo' : 'photos'}${sizeText}`;

    if (trips.length > 0) {
      Alert.alert(
        'Google Drive Backup Found ☁️',
        `Drive backup has ${backupSummary}.\n\nYou also have ${trips.length} ${trips.length === 1 ? 'trip' : 'trips'} on this device. How would you like to restore?`,
        [
          {
            text: 'Merge Both (Recommended)',
            onPress: () => {
              executeDriveRestore('merge', accessToken).catch(() => {});
            },
          },
          {
            text: 'Replace This Device',
            style: 'destructive',
            onPress: () => {
              executeDriveRestore('replace', accessToken).catch(() => {});
            },
          },
          { text: 'Not Now', style: 'cancel' },
        ]
      );
    } else {
      Alert.alert(
        'Restore Google Drive Backup? 📥',
        `Found ${backupSummary} in your private Google Drive app folder.`,
        [
          { text: 'Not Now', style: 'cancel' },
          {
            text: 'Restore Now',
            onPress: () => {
              executeDriveRestore('replace', accessToken).catch(() => {});
            },
          },
        ]
      );
    }
  };

  const handleConnectGoogleDrive = async () => {
    const outcome = await signInWithGoogleAccount({ deferCommitIfBackupFound: false });
    if (outcome.status === 'cancelled') return;
    if (outcome.status === 'error') {
      Alert.alert(
        'Google Sign-In Error',
        `${outcome.message}\n\nYour local travelogue remains 100% safe on this device.`
      );
      return;
    }

    if (outcome.remoteBackup.exists) {
      promptRestoreChoices(outcome.remoteBackup, outcome.accessToken);
    } else {
      Alert.alert(
        'Google Account Connected ✓',
        'Auto-backup is off by default. Tap "Back Up Now" or turn on Daily Auto-Backup whenever you are ready!'
      );
    }
  };

  const handleBackUpNow = async (allowCellularOverride = false) => {
    const res = await backUpToGoogleDrive({ allowCellularOverride });
    if (res.status === 'success') {
      const sizeStr = res.totalBytes ? ` (${formatBytes(res.totalBytes)})` : '';
      const photoNote =
        (res.mediaUploaded ?? 0) > 0
          ? `${res.mediaUploaded} new ${(res.mediaUploaded ?? 0) === 1 ? 'photo/receipt' : 'photos & receipts'} uploaded`
          : 'all photos already up to date';
      Alert.alert(
        'Backed Up to Google Drive ☁️',
        `Saved ${res.tripsCount ?? trips.length} ${(res.tripsCount ?? trips.length) === 1 ? 'trip' : 'trips'} and ${photoNote}${sizeStr}.`
      );
    } else if (res.status === 'wifi_required') {
      Alert.alert(
        'Wi-Fi Only Backup is On 📶',
        'You are currently on mobile data. Would you like to back up to Google Drive over mobile data anyway, or wait for Wi-Fi?',
        [
          {
            text: 'Wait for Wi-Fi',
            style: 'cancel',
            onPress: () => {
              queueDriveBackupForWifi();
            },
          },
          {
            text: 'Use Mobile Data',
            onPress: () => {
              handleBackUpNow(true).catch(() => {});
            },
          },
        ]
      );
    } else if (res.status === 'offline') {
      Alert.alert(
        'You’re Offline ✈️',
        'Connect to Wi-Fi or mobile data to back up to Google Drive. Your local travelogue is completely safe on this device.'
      );
    } else if (res.status === 'signed_out') {
      Alert.alert('Sign-In Needed', res.error || 'Please sign in with Google again to back up.');
    } else if (res.status === 'error') {
      Alert.alert(
        'Backup Paused',
        res.error || 'Could not reach Google Drive right now. Your local data is safe.'
      );
    }
  };

  const handleRestoreFromDrivePress = async () => {
    const meta = await refreshDriveBackupMetadata();
    if (!meta.exists) {
      Alert.alert(
        'No Backup Found Yet',
        'There is no Wanderer’s Ledger backup in your Google Drive yet. Tap "Back Up Now" to create your first backup!'
      );
      return;
    }
    promptRestoreChoices(meta);
  };

  const handleToggleAutoBackup = async (val: boolean) => {
    if (togglingAutoBackup) return;
    setTogglingAutoBackup(true);
    try {
      const res = await toggleDailyDriveBackup(val);
      if (val && res.reason) {
        Alert.alert('Daily Auto-Backup Enabled ☁️', res.reason);
      }
    } finally {
      setTogglingAutoBackup(false);
    }
  };

  const handleDeleteCloudBackup = () => {
    Alert.alert(
      'Delete Google Drive Backup?',
      'This removes your Wanderer’s Ledger backup from Google Drive ONLY. All trips, bookings, expenses, and photos on this phone stay 100% untouched.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete Cloud Backup',
          style: 'destructive',
          onPress: async () => {
            const res = await deleteGoogleDriveCloudBackup();
            if (res.status === 'success') {
              Alert.alert(
                'Cloud Backup Deleted ✓',
                'Removed your backup from Google Drive. Your local travelogue on this phone is untouched.'
              );
            } else {
              Alert.alert(
                'Could Not Delete',
                res.error || 'Unable to reach Google Drive right now.'
              );
            }
          },
        },
      ]
    );
  };

  const handleSignOutGoogle = () => {
    Alert.alert(
      'Sign Out of Google?',
      'Your phone will keep all your trips, flights, memories & receipts locally, and simply pause Google Drive backup until you sign back in.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Sign Out',
          style: 'destructive',
          onPress: () => {
            signOutGoogleAccount().catch(() => {});
          },
        },
      ]
    );
  };

  const handleToggleReminders = async (val: boolean) => {
    if (togglingReminders) return;
    setTogglingReminders(true);
    try {
      const enabled = await toggleTravelReminders(val);
      if (val && !enabled) {
        Alert.alert(
          'Notifications Disabled',
          'Allow notifications for Wanderer’s Ledger in your phone Settings to receive offline flight check-in and hotel reminders.'
        );
      }
    } finally {
      setTogglingReminders(false);
    }
  };

  const formatSyncTime = (iso: string | null): string => {
    if (!iso) return 'Not synced yet';
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
      return `${d.toISOString().slice(0, 10)} ${d.toTimeString().slice(0, 5)}`;
    } catch {
      return iso.slice(0, 16);
    }
  };

  const handleExportCsv = async () => {
    try {
      const preferredCurrency = (profile?.homeCurrency || 'USD').toUpperCase();
      const ledger = buildTripSpendLedger({
        expenses: allExpenses,
        transports: allTransports,
        stays: allStays,
        preferredCurrency,
        fxRates,
        fxSnapshots,
      });
      const header = 'Date,Merchant,Category,Source,LocalAmount,LocalCurrency,ConvertedAmount,PreferredCurrency,FxDate\n';
      const rows = ledger.items
        .map(
          (i) =>
            `${i.date},"${i.title.replace(/"/g, '""')}",${i.category},${i.source},${i.originalAmount},${i.originalCurrency},${i.convertedAmount},${i.preferredCurrency},${i.fxDate ?? 'live'}`
        )
        .join('\n');
      const baseDir = (FileSystem as unknown as { cacheDirectory?: string }).cacheDirectory ?? '';
      const uri = `${baseDir}wanderers_ledger_expenses.csv`;
      await FileSystem.writeAsStringAsync(uri, header + rows);
      const shared = await shareLocalFileSafely({
        fileUri: uri,
        mimeType: 'text/csv',
        uti: 'public.comma-separated-values-text',
        title: 'Export Travel Spend CSV',
      });
      if (!shared) {
        Alert.alert('Export Ready', `Saved ${ledger.items.length} spend items to CSV.`);
      }
    } catch {
      Alert.alert('Export Error', 'Unable to export CSV on this device.');
    }
  };

  const handleResetLocalData = () => {
    Alert.alert(
      'Reset Local Travelogue?',
      'This removes all locally stored trips, flights, transports, stays, expenses, memories, and loyalty balances on this device.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear All',
          style: 'destructive',
          onPress: () => {
            clearAllData();
            Alert.alert('Clean Slate ✨', 'All local travelogue data has been cleared.');
          },
        },
      ]
    );
  };

  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      {/* Navy & Gold Tactile Passport Cover */}
      <TouchableOpacity onPress={openRename} activeOpacity={0.9}>
        <LinearGradient
          colors={['#1E1B4B', '#312E81', '#1E293B']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.passportCover}
        >
          <LinearGradient colors={['#FDE047', '#F97316']} style={styles.avatar}>
            <Text style={styles.avatarText}>{profile?.avatarInitials || 'WL'}</Text>
          </LinearGradient>
          <View style={{ flex: 1 }}>
            <Text style={styles.passportLabel}>PASSPORT • WANDERER'S LEDGER</Text>
            <Text style={styles.userName}>{profile?.displayName || 'Wanderer'}</Text>
            <Text style={styles.userEmail} numberOfLines={1}>
              {isGoogleConnected && profile?.email
                ? `${profile.email} • Google Drive ✓`
                : 'Saved privately on this device ✓ • Tap to rename'}
            </Text>
          </View>
        </LinearGradient>
      </TouchableOpacity>

      {/* 2-Tab Segmented Switch: Passport & Vault vs Settings & Backup */}
      <View style={styles.sectionTabsWrap}>
        <TouchableOpacity
          onPress={() => {
            Haptics.selectionAsync().catch(() => {});
            setActiveSection('passport');
          }}
          style={[
            styles.sectionTabPill,
            activeSection === 'passport' && styles.sectionTabPillActive,
          ]}
          activeOpacity={0.85}
        >
          <Text
            style={[
              styles.sectionTabText,
              activeSection === 'passport' && styles.sectionTabTextActive,
            ]}
            numberOfLines={1}
          >
            🛂 Passport &amp; Vault
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => {
            Haptics.selectionAsync().catch(() => {});
            setActiveSection('settings');
          }}
          style={[
            styles.sectionTabPill,
            activeSection === 'settings' && styles.sectionTabPillActive,
          ]}
          activeOpacity={0.85}
        >
          <Text
            style={[
              styles.sectionTabText,
              activeSection === 'settings' && styles.sectionTabTextActive,
            ]}
            numberOfLines={1}
          >
            ⚙️ Settings &amp; Backup
          </Text>
        </TouchableOpacity>
      </View>

      {activeSection === 'passport' && (
        <>
          {/* Cumulative Lifetime Strip */}
          <View style={styles.statsRow}>
            <View style={styles.statBox}>
              <Text style={[styles.statVal, { color: colors.coral }]} numberOfLines={1} adjustsFontSizeToFit>
                {countryStamps.length}
              </Text>
              <Text style={styles.statLbl} numberOfLines={1}>Countries</Text>
            </View>
            <View style={styles.statBox}>
              <Text style={[styles.statVal, { color: colors.sky }]} numberOfLines={1} adjustsFontSizeToFit>
                {totalDistanceDisplay.toLocaleString()}
              </Text>
              <Text style={styles.statLbl} numberOfLines={1}>
                {distanceUnit === 'mi' ? 'Miles Traveled' : 'Km Traveled'}
              </Text>
            </View>
            <View style={styles.statBox}>
              <Text style={[styles.statVal, { color: colors.amberText }]} numberOfLines={1} adjustsFontSizeToFit>
                {totalPoints >= 1000
                  ? `${(totalPoints / 1000).toFixed(1)}k`
                  : totalPoints.toLocaleString()}
              </Text>
              <Text style={styles.statLbl} numberOfLines={1}>Loyalty Pts</Text>
            </View>
          </View>

          {/* Ink-Stamped Passport Pages */}
          <View style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={styles.cardTitle}>🛂 Passport Ink Stamps</Text>
              <Text style={styles.cardMeta}>{countryStamps.length} collected</Text>
            </View>

            {countryStamps.length === 0 ? (
              <Text style={styles.prefSub}>
                No ink stamps yet — log a flight, train/road leg, or Trip Stop to stamp your visited countries!
              </Text>
            ) : (
              <View style={styles.stampsGrid}>
                {countryStamps.map((s, idx) => {
                  const st = stampStyles[idx % stampStyles.length];
                  return (
                    <View
                      key={s.code}
                      style={[
                        styles.stamp,
                        {
                          borderColor: st.border,
                          backgroundColor: st.bg,
                          transform: [{ rotate: st.tilt }],
                        },
                      ]}
                    >
                      <Text
                        style={[styles.stampCountry, { color: st.text }]}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.78}
                      >
                        {s.flag} {s.country.toUpperCase()}
                      </Text>
                      <Text
                        style={[styles.stampDate, { color: st.text }]}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.82}
                      >
                        {(() => {
                          const monthYear = formatPassportStampMonthYear(s.lastVisitedDate || s.date);
                          const cityLabel =
                            s.cities.length > 0
                              ? `${s.cities.length} ${s.cities.length === 1 ? 'city' : 'cities'}`
                              : '';
                          return cityLabel && monthYear
                            ? `${cityLabel} • ${monthYear}`
                            : cityLabel || monthYear;
                        })()}
                      </Text>
                    </View>
                  );
                })}
              </View>
            )}

            {transitHubs.length > 0 && (
              <View style={styles.transitBox}>
                <Text style={styles.transitTitle}>✈️ Airport Transit Hubs (Not Counted)</Text>
                <View style={styles.transitChipsRow}>
                  {transitHubs.map((hub) => (
                    <View key={hub.iata} style={styles.transitChip}>
                      <Text style={styles.transitChipText}>
                        {hub.flag} {hub.city} ({hub.iata})
                      </Text>
                    </View>
                  ))}
                </View>
                <Text style={styles.transitHint}>
                  Airside layovers under 24h stay separate from visited countries — add a Trip Stop if you explored the city!
                </Text>
              </View>
            )}
          </View>

          {/* Personal Travel Vault (Evergreen Offline Docs: Passport, Insurance, License) */}
          <View style={styles.card}>
            <View style={styles.rowBetween}>
              <View style={{ flex: 1 }}>
                <Text style={styles.cardTitle}>🔐 Personal Travel Vault</Text>
                <Text style={styles.walletSub}>
                  Offline Passport, Insurance &amp; ID — biometric lock supported
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => {
                  setEditingVaultDoc(null);
                  setVaultModalOpen(true);
                }}
                style={styles.walletAddBtn}
                activeOpacity={0.85}
              >
                <Text style={styles.walletAddBtnText}>+ Add Doc</Text>
              </TouchableOpacity>
            </View>

            {personalVaultDocs.length === 0 ? (
              <TouchableOpacity
                onPress={() => {
                  setEditingVaultDoc(null);
                  setVaultModalOpen(true);
                }}
                style={styles.walletEmptyBox}
                activeOpacity={0.85}
              >
                <Text style={{ fontSize: 24 }}>🪪🏥🚗</Text>
                <View style={{ flex: 1 }}>
                  <Text style={styles.walletEmptyTitle}>Keep essential travel documents on hand</Text>
                  <Text style={styles.walletEmptySub}>
                    Store a copy of your Passport, Global Travel Insurance, or Driver&apos;s License offline with optional fingerprint / PIN lock.
                  </Text>
                </View>
              </TouchableOpacity>
            ) : (
              <View style={{ gap: 8 }}>
                {personalVaultDocs.map((doc) => {
                  const meta = VAULT_CATEGORY_META[doc.category] ?? VAULT_CATEGORY_META.other;
                  const pageCount = doc.pageUris?.length ?? 0;
                  return (
                    <TouchableOpacity
                      key={doc.id}
                      onPress={() => handleOpenPersonalDoc(doc)}
                      style={styles.walletDocRow}
                      activeOpacity={0.84}
                    >
                      <View
                        style={[
                          styles.walletDocIcon,
                          { backgroundColor: `${meta.color}18`, borderColor: `${meta.color}40` },
                        ]}
                      >
                        <Text style={{ fontSize: 19 }}>{meta.emoji}</Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                          <Text style={styles.walletDocTitle} numberOfLines={1}>
                            {doc.title}
                          </Text>
                          {doc.isProtected && <Text style={{ fontSize: 12 }}>🔒</Text>}
                        </View>
                        <Text style={styles.walletDocMeta} numberOfLines={1}>
                          {[
                            meta.label,
                            doc.referenceCode ? `#${doc.referenceCode}` : null,
                            doc.expiryDate
                              ? `Exp ${formatHumanDateRange(doc.expiryDate, doc.expiryDate, true) || doc.expiryDate}`
                              : null,
                            pageCount > 0 ? `${pageCount}p` : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </Text>
                      </View>
                      <Text style={styles.walletDocArrow}>→</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}

            {tripVaultDocs.length > 0 && (
              <View style={{ gap: 8, marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.borderSoft }}>
                <Text style={[styles.walletSub, { fontWeight: '800', color: colors.inkMuted }]}>
                  TRIP VAULT DOCS ({tripVaultDocs.length})
                </Text>
                {tripVaultDocs.map((doc) => {
                  const meta = VAULT_CATEGORY_META[doc.category] ?? VAULT_CATEGORY_META.other;
                  const parentTrip = trips.find((t) => t.id === doc.tripId);
                  return (
                    <TouchableOpacity
                      key={doc.id}
                      onPress={() => handleOpenPersonalDoc(doc)}
                      style={styles.walletDocRow}
                      activeOpacity={0.84}
                    >
                      <View
                        style={[
                          styles.walletDocIcon,
                          { backgroundColor: `${meta.color}18`, borderColor: `${meta.color}40` },
                        ]}
                      >
                        <Text style={{ fontSize: 19 }}>{meta.emoji}</Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                          <Text style={styles.walletDocTitle} numberOfLines={1}>
                            {doc.title}
                          </Text>
                          {doc.isProtected && <Text style={{ fontSize: 12 }}>🔒</Text>}
                        </View>
                        <Text style={styles.walletDocMeta} numberOfLines={1}>
                          {[
                            parentTrip ? parentTrip.title : meta.label,
                            doc.referenceCode ? `#${doc.referenceCode}` : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </Text>
                      </View>
                      <Text style={styles.walletDocArrow}>→</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}
          </View>

          {/* Loyalty Programs (Airlines, Hotels, Rail & Cards — manual CRUD + 1-tap Copy #) */}
          <View style={styles.card}>
            <View style={styles.rowBetween}>
              <View style={{ flex: 1 }}>
                <Text style={styles.cardTitle}>🏆 Loyalty Programs</Text>
                <Text style={styles.walletSub}>
                  Airlines, hotels, rail &amp; cards — tap any row to edit or copy your Member #
                </Text>
              </View>
              <TouchableOpacity
                onPress={openAddLoyaltyModal}
                style={styles.walletAddBtn}
                activeOpacity={0.85}
              >
                <Text style={styles.walletAddBtnText}>+ Add</Text>
              </TouchableOpacity>
            </View>
            {loyaltyAccounts.length === 0 ? (
              <TouchableOpacity
                onPress={openAddLoyaltyModal}
                style={styles.walletEmptyBox}
                activeOpacity={0.85}
              >
                <Text style={{ fontSize: 22 }}>✈️🏨🚆</Text>
                <View style={{ flex: 1 }}>
                  <Text style={styles.walletEmptyTitle}>Keep frequent-flyer &amp; hotel IDs handy</Text>
                  <Text style={styles.walletEmptySub}>
                    Miles appear automatically from logged flights, or tap + Add for hotel chains, rail passes, and credit cards.
                  </Text>
                </View>
              </TouchableOpacity>
            ) : (
              loyaltyAccounts.map((acc) => (
                <TouchableOpacity
                  key={acc.id}
                  onPress={() => openEditLoyaltyModal(acc)}
                  style={styles.loyaltyRow}
                  activeOpacity={0.8}
                >
                  <View style={{ flex: 1, marginRight: 10 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <Text style={styles.loyaltyName} numberOfLines={1}>
                        {getLoyaltyCategoryEmoji(acc.category)} {acc.programName}
                      </Text>
                      {acc.tier ? (
                        <View style={styles.loyaltyTierPill}>
                          <Text style={styles.loyaltyTierText}>{acc.tier}</Text>
                        </View>
                      ) : null}
                    </View>
                    {acc.memberNumber ? (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 3 }}>
                        <Text style={styles.loyaltyNum}>#{acc.memberNumber}</Text>
                        <TouchableOpacity
                          onPress={() => handleCopyMemberNumber(acc)}
                          style={styles.copyMiniBtn}
                          activeOpacity={0.8}
                          hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                        >
                          <Text style={styles.copyMiniText}>
                            {copiedLoyaltyId === acc.id ? '✓ Copied' : '📋 Copy #'}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    ) : null}
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={styles.loyaltyBal}>
                      {acc.balance.toLocaleString()} {acc.unitLabel}
                    </Text>
                    <Text style={styles.loyaltyEditHint}>Edit ✎</Text>
                  </View>
                </TouchableOpacity>
              ))
            )}
          </View>
        </>
      )}

      {activeSection === 'settings' && (
        <>
          {/* Personal Google Drive Backup & Restore Card (WhatsApp-style private appDataFolder) */}
      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <Text style={styles.cardTitle}>☁️ Google Drive Backup</Text>
          {isDriveBusy ? (
            <View style={styles.syncPillSyncing}>
              <Text style={styles.syncPillSyncingText}>
                {driveBusyMode === 'restoring'
                  ? 'Restoring…'
                  : driveBusyMode === 'backing_up'
                    ? 'Backing up…'
                    : driveBusyMode === 'deleting'
                      ? 'Deleting…'
                      : 'Checking…'}
              </Text>
            </View>
          ) : !isGoogleConnected ? (
            <View style={styles.syncPillOffline}>
              <Text style={styles.syncPillOfflineText}>📱 Local Only</Text>
            </View>
          ) : driveError ? (
            <View style={styles.syncPillError}>
              <Text style={styles.syncPillErrorText}>⚠️ Retry</Text>
            </View>
          ) : lastDriveBackupAt ? (
            <View style={styles.syncPillSynced}>
              <Text style={styles.syncPillSyncedText}>✓ Backed Up</Text>
            </View>
          ) : (
            <View style={styles.syncPillPending}>
              <Text style={styles.syncPillPendingText}>Not Backed Up</Text>
            </View>
          )}
        </View>

        {!isGoogleConnected ? (
          <>
            <Text style={styles.prefSub}>
              Running 100% offline on this device ({trips.length}{' '}
              {trips.length === 1 ? 'trip' : 'trips'} •{' '}
              {allFlights.length + allTransports.length} travel legs • {allMemories.length}{' '}
              memories). Sign in with Google to back up your trips, compressed photos &amp; receipts
              to your own hidden Google Drive app folder.
            </Text>

            <TouchableOpacity
              onPress={handleConnectGoogleDrive}
              disabled={isDriveBusy}
              activeOpacity={0.9}
              style={styles.googleConnectBtn}
            >
              {isDriveBusy ? (
                <ActivityIndicator color={colors.navyText} size="small" />
              ) : (
                <View style={styles.googleConnectRow}>
                  <View style={styles.googleGBadge}>
                    <GoogleLogoSvg size={18} />
                  </View>
                  <Text style={styles.googleConnectBtnText}>Sign in with Google</Text>
                </View>
              )}
            </TouchableOpacity>
          </>
        ) : (
          <>
            <View style={styles.syncMetaBox}>
              <Text style={styles.syncAccountText} numberOfLines={1}>
                Google Drive: {profile?.email}
              </Text>
              <Text style={styles.syncTimeText}>
                Last backup:{' '}
                {lastDriveBackupAt
                  ? formatSyncTime(lastDriveBackupAt)
                  : driveRemoteBackup?.exists && driveRemoteBackup.updatedAt
                    ? formatSyncTime(driveRemoteBackup.updatedAt)
                    : 'Not backed up yet'}
              </Text>
              {lastDriveBackupSummary ? (
                <Text style={styles.syncSummaryText}>
                  {lastDriveBackupSummary.tripsCount}{' '}
                  {lastDriveBackupSummary.tripsCount === 1 ? 'trip' : 'trips'} •{' '}
                  {lastDriveBackupSummary.memoriesCount}{' '}
                  {lastDriveBackupSummary.memoriesCount === 1 ? 'memory' : 'memories'} •{' '}
                  {lastDriveBackupSummary.mediaCount}{' '}
                  {lastDriveBackupSummary.mediaCount === 1 ? 'photo/receipt' : 'photos & receipts'}
                  {lastDriveBackupSummary.totalBytes > 0
                    ? ` (${formatBytes(lastDriveBackupSummary.totalBytes)})`
                    : ''}
                </Text>
              ) : (
                <Text style={styles.syncHintText}>
                  Stored privately in your hidden Drive app folder — Wanderer&apos;s Ledger cannot see any other Drive files.
                </Text>
              )}
              {drivePendingWifiBackup && !isDriveBusy ? (
                <Text style={styles.syncPendingWifiText}>
                  ⏳ Waiting for Wi-Fi — backup will resume automatically once connected
                </Text>
              ) : null}
              {driveProgress ? (
                <View style={styles.driveProgressRow}>
                  <ActivityIndicator color={colors.coral} size="small" />
                  <Text style={styles.driveProgressText}>{driveProgress.label}</Text>
                </View>
              ) : null}
              {driveError ? <Text style={styles.syncErrorText}>{driveError}</Text> : null}
            </View>

            {/* Optional Daily Background Auto-Backup (OFF by default on first sign-in) */}
            <View style={styles.switchRow}>
              <View style={{ flex: 1, marginRight: 8 }}>
                <Text style={styles.switchTitle}>🔄 Daily Auto-Backup</Text>
                <Text style={styles.switchSub}>
                  {driveAutoBackupEnabled
                    ? 'Automatically backs up changes once a day when online'
                    : 'Off — back up manually anytime, or enable daily auto-backup'}
                </Text>
              </View>
              <Switch
                value={driveAutoBackupEnabled}
                disabled={togglingAutoBackup || isDriveBusy}
                onValueChange={handleToggleAutoBackup}
                trackColor={{
                  false: isDark ? '#3B4463' : '#D6D3D1',
                  true: isDark ? '#9A3412' : '#FDBA74',
                }}
                thumbColor={driveAutoBackupEnabled ? colors.coral : isDark ? '#CBD5E1' : '#FFFFFF'}
              />
            </View>

            {/* Wi-Fi Only Backup Guard */}
            <View style={styles.switchRow}>
              <View style={{ flex: 1, marginRight: 8 }}>
                <Text style={styles.switchTitle}>📶 Back Up Over Wi-Fi Only</Text>
                <Text style={styles.switchSub}>
                  Saves mobile &amp; roaming data — skipped daily backups resume automatically on Wi-Fi
                </Text>
              </View>
              <Switch
                value={Boolean(profile?.wifiOnlyPhotoSync ?? true)}
                disabled={isDriveBusy}
                onValueChange={(val) => updateProfileSettings({ wifiOnlyPhotoSync: val })}
                trackColor={{
                  false: isDark ? '#3B4463' : '#D6D3D1',
                  true: isDark ? '#9A3412' : '#FDBA74',
                }}
                thumbColor={profile?.wifiOnlyPhotoSync ? colors.coral : isDark ? '#CBD5E1' : '#FFFFFF'}
              />
            </View>

            {/* Primary Manual Actions: Back Up Now + Restore */}
            <View style={styles.footerSubRow}>
              <TouchableOpacity
                onPress={() => handleBackUpNow(false)}
                disabled={isDriveBusy}
                style={[styles.cloudPrimaryBtn, { flex: 1.25 }]}
                activeOpacity={0.9}
              >
                {driveBusyMode === 'backing_up' ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Text style={styles.cloudPrimaryBtnText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.84}>
                    ☁️ Back Up Now
                  </Text>
                )}
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleRestoreFromDrivePress}
                disabled={isDriveBusy}
                style={[styles.restoreDriveBtn, { flex: 0.95 }]}
                activeOpacity={0.85}
              >
                {driveBusyMode === 'restoring' ? (
                  <ActivityIndicator color={colors.navyText} size="small" />
                ) : (
                  <Text style={styles.restoreDriveBtnText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.84}>
                    📥 Restore
                  </Text>
                )}
              </TouchableOpacity>
            </View>

            {/* Subtle Account & Cloud Backup Controls */}
            <View style={styles.driveSubActionsRow}>
              <TouchableOpacity
                onPress={handleDeleteCloudBackup}
                disabled={isDriveBusy}
                style={styles.driveSubActionBtn}
                activeOpacity={0.75}
              >
                <Text style={styles.driveSubActionDanger}>🗑️ Delete Cloud Backup</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleSignOutGoogle}
                disabled={isDriveBusy}
                style={styles.driveSubActionBtn}
                activeOpacity={0.75}
              >
                <Text style={styles.driveSubActionMuted}>Sign Out</Text>
              </TouchableOpacity>
            </View>
          </>
        )}
      </View>

      {/* Preferences & Controls */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>⚙️ Travel Preferences</Text>

        {/* Appearance: System / Light / Dark */}
        <Text style={styles.prefSub}>
          Appearance 🌗 (switch between Sunlit Postcard &amp; Midnight Passport)
        </Text>
        <View style={styles.themeRow}>
          {APPEARANCE_OPTIONS.map((opt) => {
            const active = themePref === opt.id;
            return (
              <TouchableOpacity
                key={opt.id}
                onPress={() => setThemePreference(opt.id)}
                style={[styles.themePill, active && styles.themePillActive]}
                activeOpacity={0.85}
              >
                <Text style={styles.themePillIcon}>{opt.icon}</Text>
                <Text
                  style={[styles.themePillText, active && styles.themePillTextActive]}
                  numberOfLines={1}
                >
                  {opt.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <Text style={styles.prefSub}>
          Home Currency ({CURRENCY_BY_CODE[profile?.homeCurrency || 'USD']?.flag ?? '🌐'}{' '}
          {profile?.homeCurrency || 'USD'} · Rates: {fxSource === 'live' ? 'Live ECB ✓' : 'Offline'})
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 2 }}>
          {(QUICK_CURRENCIES.includes(profile?.homeCurrency || 'USD')
            ? QUICK_CURRENCIES
            : [profile?.homeCurrency || 'USD', ...QUICK_CURRENCIES]
          ).map((c) => {
            const active = profile?.homeCurrency === c;
            return (
              <TouchableOpacity
                key={c}
                onPress={() => updateProfileSettings({ homeCurrency: c })}
                style={[styles.currChip, active && styles.currChipActive]}
              >
                <Text style={[styles.currText, active && { color: '#FFFFFF' }]}>{c}</Text>
              </TouchableOpacity>
            );
          })}
          <TouchableOpacity
            onPress={() => setCurrencyPickerOpen(true)}
            style={styles.currChipMore}
            activeOpacity={0.8}
          >
            <Text style={styles.currTextMore}>+ All 44 ▾</Text>
          </TouchableOpacity>
        </View>

        <Text style={styles.prefSub}>Distance Unit 📏 (applies to trips, map, transport & IG Studio)</Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {(
            [
              { id: 'km', label: 'Kilometers (km)' },
              { id: 'mi', label: 'Miles (mi)' },
            ] as const
          ).map((u) => {
            const active = distanceUnit === u.id;
            return (
              <TouchableOpacity
                key={u.id}
                onPress={() => updateProfileSettings({ distanceUnit: u.id })}
                style={[styles.currChip, active && styles.currChipActive]}
              >
                <Text style={[styles.currText, active && { color: '#FFFFFF' }]}>{u.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={styles.switchRow}>
          <View style={{ flex: 1, marginRight: 8 }}>
            <Text style={styles.switchTitle}>🔔 Offline Travel Reminders</Text>
            <Text style={styles.switchSub}>
              {remindersEnabled
                ? `${scheduledRemindersCount} upcoming ${scheduledRemindersCount === 1 ? 'alert' : 'alerts'} scheduled (24h check-in, 3h flight & hotel morning)`
                : 'Local alerts for flight check-in, departures & hotel check-in (100% offline)'}
            </Text>
          </View>
          <Switch
            value={remindersEnabled}
            disabled={togglingReminders}
            onValueChange={handleToggleReminders}
            trackColor={{
              false: isDark ? '#3B4463' : '#D6D3D1',
              true: isDark ? '#9A3412' : '#FDBA74',
            }}
            thumbColor={remindersEnabled ? colors.coral : isDark ? '#CBD5E1' : '#FFFFFF'}
          />
        </View>

        {(() => {
          const { status: aiStatus, bytesDownloaded, totalBytes, error: aiError } = aiDownloadState;
          const aiPct =
            totalBytes > 0
              ? Math.min(100, Math.round((bytesDownloaded / totalBytes) * 100))
              : null;
          return (
            <View style={{ gap: 8 }}>
              <View style={styles.switchRow}>
                <View style={{ flex: 1, marginRight: 10 }}>
                  <Text style={styles.switchTitle}>✨ On-Device AI &amp; Smart Search</Text>
                  <Text style={styles.switchSub}>
                    {aiStatus === 'available'
                      ? aiCaps.supportsFunctionCalling
                        ? `${aiCaps.modelName || 'Gemini Nano 4'} (Android AICore) with native multi-turn tool calling & Offline AI Clean is ready 100% offline.`
                        : `${aiCaps.modelName || 'Gemini Nano'} (Android AICore) is ready 100% offline. Ask My Ledger & Offline AI Clean are enabled.`
                      : aiStatus === 'downloading'
                      ? aiPct !== null
                        ? `Downloading Gemini Nano · ${formatBytes(bytesDownloaded)} / ${formatBytes(totalBytes)} (${aiPct}%)`
                        : 'Waiting for Android AICore… (needs Wi-Fi & sufficient battery)'
                      : aiStatus === 'downloadable'
                      ? 'Smart offline Q&A & receipt search are active. Tap Prepare to enable Gemini Nano via Android AICore (0 MB app bloat).'
                      : 'Smart offline Q&A & receipt search are active. Gemini Nano is not supported on this device (optional offline AI packs planned).'}
                  </Text>
                </View>
                {aiStatus === 'downloadable' ? (
                  <TouchableOpacity
                    onPress={handlePrepareOnDeviceAi}
                    disabled={startingAiDownload}
                    style={{
                      paddingHorizontal: 12,
                      paddingVertical: 7,
                      borderRadius: 10,
                      backgroundColor: colors.indigoSoft,
                      borderWidth: 1,
                      borderColor: colors.indigoBorder,
                    }}
                    activeOpacity={0.85}
                  >
                    {startingAiDownload ? (
                      <ActivityIndicator size="small" color={colors.indigo} />
                    ) : (
                      <Text style={{ fontSize: 12, fontWeight: '800', color: colors.indigo }}>
                        {aiError ? 'Retry' : 'Prepare'}
                      </Text>
                    )}
                  </TouchableOpacity>
                ) : aiStatus === 'downloading' ? (
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 6,
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderRadius: 99,
                      backgroundColor: colors.indigoSoft,
                      borderWidth: 1,
                      borderColor: colors.indigoBorder,
                    }}
                  >
                    <ActivityIndicator size="small" color={colors.indigo} />
                    <Text style={{ fontSize: 11, fontWeight: '800', color: colors.indigo }}>
                      {aiPct !== null ? `${aiPct}%` : 'Starting…'}
                    </Text>
                  </View>
                ) : (
                  <View
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderRadius: 99,
                      backgroundColor:
                        aiStatus === 'available' ? colors.emeraldSoft : colors.surfaceMuted,
                      borderWidth: 1,
                      borderColor:
                        aiStatus === 'available' ? colors.emeraldBorder : colors.border,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: '800',
                        color: aiStatus === 'available' ? colors.emeraldText : colors.inkMuted,
                      }}
                    >
                      {aiStatus === 'available'
                        ? aiCaps.supportsFunctionCalling
                          ? 'Nano 4 · Tools'
                          : 'Nano Ready'
                        : 'Smart Search'}
                    </Text>
                  </View>
                )}
              </View>

              {aiStatus === 'downloading' ? (
                <View style={{ gap: 5 }}>
                  <View
                    style={{
                      height: 6,
                      borderRadius: 99,
                      backgroundColor: colors.surfaceMuted,
                      overflow: 'hidden',
                    }}
                  >
                    <View
                      style={{
                        height: '100%',
                        borderRadius: 99,
                        backgroundColor: colors.indigo,
                        width: `${Math.max(6, aiPct ?? 12)}%`,
                      }}
                    />
                  </View>
                  <Text style={{ fontSize: 11, color: colors.inkMuted, lineHeight: 15 }}>
                    Android AICore downloads Gemini Nano in the background — you can keep using the app.
                  </Text>
                </View>
              ) : null}

              {aiError && aiStatus !== 'downloading' && aiStatus !== 'available' ? (
                <View
                  style={{
                    backgroundColor: colors.amberSoft,
                    borderWidth: 1,
                    borderColor: colors.amberBorder,
                    borderRadius: 10,
                    paddingHorizontal: 10,
                    paddingVertical: 8,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 11.5,
                      fontWeight: '700',
                      color: colors.amberText,
                      lineHeight: 16,
                    }}
                  >
                    ⚠️ {aiError}
                  </Text>
                </View>
              ) : null}
            </View>
          );
        })()}

        <View style={styles.footerActions}>
          <TouchableOpacity onPress={handleExportCsv} style={styles.exportBtn} activeOpacity={0.85}>
            <Text style={styles.exportBtnText}>📊 Export Spend CSV</Text>
          </TouchableOpacity>
          <View style={styles.footerSubRow}>
            <TouchableOpacity onPress={onOpenWelcome} style={styles.guideBtn} activeOpacity={0.85}>
              <Text style={styles.guideBtnText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82}>
                👋 Welcome Guide
              </Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={handleResetLocalData} style={styles.resetBtn} activeOpacity={0.85}>
              <Text style={styles.resetBtnText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82}>
                🧹 Reset Data
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        <Text style={styles.versionFooter}>
          Wanderer&apos;s Ledger · v{APP_VERSION} (Build {APP_BUILD})
        </Text>
      </View>
        </>
      )}

      {/* Personalize Passport Name Modal */}
      <BottomSheetModal
        visible={renameModal}
        title="✏️ Personalize Your Passport"
        onClose={() => setRenameModal(false)}
        footer={
          <TouchableOpacity onPress={handleSaveName} style={styles.saveNameBtn} activeOpacity={0.9}>
            <Text style={styles.saveNameBtnText}>Save Name ✨</Text>
          </TouchableOpacity>
        }
      >
        <Text style={styles.prefSub}>
          Leave blank to go by Wanderer ✨
        </Text>
        <TextInput
          value={draftName}
          onChangeText={setDraftName}
          placeholder="Your first name (optional)"
          placeholderTextColor={colors.inkSoft}
          autoCapitalize="words"
          style={styles.nameInput}
        />
      </BottomSheetModal>

      {/* Add / Edit Loyalty Program Modal */}
      <BottomSheetModal
        visible={loyaltyModalOpen}
        title={editingLoyalty ? '✏️ Edit Loyalty Program' : '🏆 Add Loyalty Program'}
        onClose={() => {
          setLoyaltyModalOpen(false);
          setEditingLoyalty(null);
        }}
        footer={
          <View style={{ gap: 8 }}>
            <TouchableOpacity onPress={handleSaveLoyalty} style={styles.saveNameBtn} activeOpacity={0.9}>
              <Text style={styles.saveNameBtnText}>
                {editingLoyalty ? 'Save Program Changes ✓' : 'Save Loyalty Program ✨'}
              </Text>
            </TouchableOpacity>
            {editingLoyalty && (
              <TouchableOpacity
                onPress={() => handleDeleteLoyalty(editingLoyalty)}
                style={styles.loyDeleteBtn}
                activeOpacity={0.85}
              >
                <Text style={styles.loyDeleteText}>🗑️ Remove Program</Text>
              </TouchableOpacity>
            )}
          </View>
        }
      >
        <Text style={styles.loyLabel}>Category</Text>
        <View style={styles.loyCatRow}>
          {LOYALTY_CATEGORIES.map((cat) => {
            const active = loyCat === cat.id;
            return (
              <TouchableOpacity
                key={cat.id}
                onPress={() => {
                  setLoyCat(cat.id);
                  if (!editingLoyalty) setLoyUnit(cat.defaultUnit);
                }}
                style={[styles.currChip, active && styles.currChipActive]}
                activeOpacity={0.8}
              >
                <Text style={[styles.currText, active && { color: '#FFFFFF' }]}>
                  {cat.emoji} {cat.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <Text style={styles.loyLabel}>Program Name *</Text>
        <TextInput
          value={loyName}
          onChangeText={setLoyName}
          placeholder="e.g. KrisFlyer, Marriott Bonvoy, Eurostar Club"
          placeholderTextColor={colors.inkSoft}
          style={styles.nameInput}
        />

        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1.2 }}>
            <Text style={styles.loyLabel}>Member Number (Optional)</Text>
            <TextInput
              value={loyNumber}
              onChangeText={setLoyNumber}
              placeholder="e.g. 8821 4490 12"
              placeholderTextColor={colors.inkSoft}
              autoCapitalize="characters"
              style={styles.nameInput}
            />
          </View>
          <View style={{ flex: 0.8 }}>
            <Text style={styles.loyLabel}>Tier / Status</Text>
            <TextInput
              value={loyTier}
              onChangeText={setLoyTier}
              placeholder="e.g. Gold"
              placeholderTextColor={colors.inkSoft}
              style={styles.nameInput}
            />
          </View>
        </View>

        <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-end' }}>
          <View style={{ flex: 1 }}>
            <Text style={styles.loyLabel}>Points / Miles Balance</Text>
            <TextInput
              value={loyBalance}
              onChangeText={(v) => setLoyBalance(v.replace(/[^0-9]/g, ''))}
              placeholder="e.g. 24500"
              placeholderTextColor={colors.inkSoft}
              keyboardType="number-pad"
              style={styles.nameInput}
            />
          </View>
          <View style={{ gap: 6 }}>
            <Text style={styles.loyLabel}>Unit</Text>
            <View style={{ flexDirection: 'row', gap: 6 }}>
              {(['mi', 'pts'] as const).map((u) => {
                const active = loyUnit === u;
                return (
                  <TouchableOpacity
                    key={u}
                    onPress={() => setLoyUnit(u)}
                    style={[styles.currChip, active && styles.currChipActive]}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.currText, active && { color: '#FFFFFF' }]}>{u}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        </View>
      </BottomSheetModal>

      {/* Searchable 44-Currency Home Currency Picker */}
      <HomeCurrencyPickerModal
        visible={currencyPickerOpen}
        selectedCurrency={profile?.homeCurrency || 'USD'}
        onSelect={(code) => updateProfileSettings({ homeCurrency: code })}
        onClose={() => setCurrencyPickerOpen(false)}
      />

      {/* Add / Edit Personal Travel Vault Doc Modal */}
      <AddVaultDocModal
        visible={vaultModalOpen}
        editingDoc={editingVaultDoc}
        onClose={() => {
          setVaultModalOpen(false);
          setEditingVaultDoc(null);
        }}
        onSave={handleSavePersonalDoc}
      />

      {/* Full-Screen Offline Personal Vault Viewer */}
      <VaultDocumentViewerModal
        doc={viewingVaultDoc}
        onClose={() => setViewingVaultDoc(null)}
        onToggleProtect={handleToggleProtectPersonalDoc}
        onEdit={(doc) => {
          setViewingVaultDoc(null);
          setEditingVaultDoc(doc);
          setVaultModalOpen(true);
        }}
        onDelete={handleDeletePersonalDoc}
      />
    </ScrollView>
  );
};

const createStyles = (COLORS: ThemeColors, SHADOWS: ThemeShadows, isDark: boolean) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: COLORS.canvas },
    content: { padding: 16, paddingBottom: 48, gap: 14 },
    passportCover: {
      borderRadius: 24,
      padding: 18,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      borderWidth: 2,
      borderColor: 'rgba(251, 191, 36, 0.45)',
      ...SHADOWS.card,
    },
    avatar: {
      width: 52,
      height: 52,
      borderRadius: 18,
      alignItems: 'center',
      justifyContent: 'center',
    },
    avatarText: { fontSize: 18, fontWeight: '900', color: '#1C1917' },
    passportLabel: { fontSize: 10, fontWeight: '900', color: '#FDE047', letterSpacing: 1.2 },
    userName: { fontSize: 18, fontWeight: '900', color: '#FFFFFF', marginTop: 2 },
    userEmail: { fontSize: 11, color: '#C7D2FE', marginTop: 2 },

    statsRow: { flexDirection: 'row', gap: 10 },
    statBox: {
      flex: 1,
      backgroundColor: COLORS.card,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: COLORS.border,
      paddingVertical: 14,
      paddingHorizontal: 8,
      alignItems: 'center',
    },
    statVal: { fontSize: 18, fontWeight: '900' },
    statLbl: { fontSize: 11, color: COLORS.inkMuted, fontWeight: '700', marginTop: 3 },

    card: {
      backgroundColor: COLORS.card,
      borderRadius: 22,
      borderWidth: 1,
      borderColor: COLORS.border,
      padding: 18,
      gap: 12,
      ...SHADOWS.card,
    },
    rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
    cardTitle: { fontSize: 15, fontWeight: '900', color: COLORS.ink, flexShrink: 1 },
    cardMeta: { fontSize: 12, fontWeight: '800', color: COLORS.coralDark },

    stampsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, paddingVertical: 6 },
    stamp: {
      width: '47%',
      borderWidth: 2,
      borderRadius: 14,
      paddingVertical: 12,
      paddingHorizontal: 10,
      alignItems: 'center',
    },
    stampCountry: { fontSize: 11, fontWeight: '900', letterSpacing: 0.7 },
    stampDate: { fontSize: 10, fontFamily: 'monospace', fontWeight: '700', marginTop: 3 },

    loyaltyRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 8,
      borderBottomWidth: 1,
      borderBottomColor: COLORS.borderSoft,
    },
    loyaltyName: { fontSize: 13, fontWeight: '800', color: COLORS.ink },
    loyaltyNum: { fontSize: 11, color: COLORS.inkSoft, marginTop: 2 },
    loyaltyBal: { fontSize: 13, fontWeight: '900', color: COLORS.amberText },

    prefSub: { fontSize: 12, color: COLORS.inkMuted, fontWeight: '600', lineHeight: 17 },
    themeRow: {
      flexDirection: 'row',
      gap: 8,
    },
    themePill: {
      flex: 1,
      flexDirection: 'row',
      gap: 5,
      backgroundColor: COLORS.canvas,
      borderWidth: 1,
      borderColor: COLORS.border,
      paddingHorizontal: 8,
      paddingVertical: 9,
      borderRadius: 99,
      alignItems: 'center',
      justifyContent: 'center',
    },
    themePillActive: {
      backgroundColor: COLORS.coral,
      borderColor: COLORS.coral,
    },
    themePillIcon: {
      fontSize: 13,
      lineHeight: 16,
    },
    themePillText: {
      fontSize: 12,
      fontWeight: '800',
      color: COLORS.ink,
    },
    themePillTextActive: {
      color: '#FFFFFF',
    },
    currChip: {
      backgroundColor: COLORS.canvas,
      borderWidth: 1,
      borderColor: COLORS.border,
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 99,
    },
    currChipActive: { backgroundColor: COLORS.coral, borderColor: COLORS.coral },
    currText: { fontSize: 12, fontWeight: '800', color: COLORS.ink },
    switchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingTop: 4,
    },
    switchTitle: { fontSize: 13, fontWeight: '800', color: COLORS.ink },
    switchSub: { fontSize: 11, color: COLORS.inkMuted, marginTop: 2 },
    footerActions: { gap: 10, marginTop: 6 },
    footerSubRow: { flexDirection: 'row', gap: 10 },
    exportBtn: {
      backgroundColor: COLORS.skySoft,
      paddingHorizontal: 18,
      paddingVertical: 13,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: COLORS.skyBorder,
    },
    exportBtnText: { color: isDark ? '#7DD3FC' : '#0369A1', fontWeight: '800', fontSize: 13 },
    guideBtn: {
      flex: 1,
      backgroundColor: COLORS.indigoSoft,
      paddingHorizontal: 12,
      paddingVertical: 12,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: COLORS.indigoBorder,
    },
    guideBtnText: { color: COLORS.indigo, fontWeight: '800', fontSize: 13 },
    resetBtn: {
      flex: 1,
      backgroundColor: COLORS.roseSoft,
      paddingHorizontal: 12,
      paddingVertical: 12,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: COLORS.roseBorder,
    },
    resetBtnText: { color: COLORS.rose, fontWeight: '800', fontSize: 13 },
    nameInput: {
      backgroundColor: COLORS.canvas,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: COLORS.border,
      paddingHorizontal: 14,
      paddingVertical: 11,
      fontSize: 14,
      color: COLORS.ink,
      fontWeight: '600',
    },
    saveNameBtn: {
      backgroundColor: COLORS.coral,
      paddingHorizontal: 18,
      paddingVertical: 14,
      borderRadius: 16,
      alignItems: 'center',
    },
    saveNameBtnText: { color: '#FFFFFF', fontWeight: '900', fontSize: 14 },
    transitBox: {
      marginTop: 4,
      paddingTop: 10,
      borderTopWidth: 1,
      borderTopColor: COLORS.borderSoft,
      gap: 6,
    },
    transitTitle: {
      fontSize: 11,
      fontWeight: '800',
      color: COLORS.inkMuted,
      textTransform: 'uppercase',
      letterSpacing: 0.4,
    },
    transitChipsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },
    transitChip: {
      backgroundColor: COLORS.canvas,
      borderWidth: 1,
      borderStyle: 'dashed',
      borderColor: isDark ? '#3B4463' : '#CBD5E1',
      borderRadius: 99,
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    transitChipText: {
      fontSize: 11.5,
      fontWeight: '700',
      color: COLORS.inkMuted,
    },
    transitHint: {
      fontSize: 11,
      color: COLORS.inkSoft,
      lineHeight: 15,
    },
    syncPillOffline: {
      backgroundColor: COLORS.emeraldSoft,
      borderWidth: 1,
      borderColor: COLORS.emeraldBorder,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 99,
    },
    syncPillOfflineText: { fontSize: 11, fontWeight: '800', color: COLORS.emeraldText },
    syncPillSynced: {
      backgroundColor: COLORS.emeraldSoft,
      borderWidth: 1,
      borderColor: COLORS.emeraldBorder,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 99,
    },
    syncPillSyncedText: { fontSize: 11, fontWeight: '800', color: COLORS.emeraldText },
    syncPillSyncing: {
      backgroundColor: COLORS.skySoft,
      borderWidth: 1,
      borderColor: COLORS.skyBorder,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 99,
    },
    syncPillSyncingText: {
      fontSize: 11,
      fontWeight: '800',
      color: isDark ? '#7DD3FC' : '#0369A1',
    },
    syncPillPending: {
      backgroundColor: COLORS.amberSoft,
      borderWidth: 1,
      borderColor: COLORS.amberBorder,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 99,
    },
    syncPillPendingText: { fontSize: 11, fontWeight: '800', color: COLORS.amberText },
    syncPillError: {
      backgroundColor: COLORS.roseSoft,
      borderWidth: 1,
      borderColor: COLORS.roseBorder,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 99,
    },
    syncPillErrorText: { fontSize: 11, fontWeight: '800', color: COLORS.rose },
    syncMetaBox: {
      backgroundColor: COLORS.canvas,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: COLORS.borderSoft,
      padding: 11,
      gap: 3,
    },
    syncAccountText: { fontSize: 12, fontWeight: '800', color: COLORS.ink },
    syncTimeText: { fontSize: 11, color: COLORS.inkMuted },
    syncSummaryText: { fontSize: 11, fontWeight: '700', color: COLORS.emeraldText, marginTop: 2 },
    syncPendingWifiText: { fontSize: 11, fontWeight: '700', color: COLORS.amberText, marginTop: 3 },
    syncHintText: { fontSize: 11, color: COLORS.inkSoft, lineHeight: 15, marginTop: 2 },
    syncErrorText: { fontSize: 11, fontWeight: '700', color: COLORS.rose, marginTop: 2 },
    driveProgressRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginTop: 6,
      paddingTop: 6,
      borderTopWidth: 1,
      borderTopColor: COLORS.borderSoft,
    },
    driveProgressText: { fontSize: 11.5, fontWeight: '700', color: COLORS.coralDark, flex: 1 },
    googleConnectBtn: {
      backgroundColor: isDark ? COLORS.surfaceMuted : '#FFFFFF',
      borderWidth: 1.5,
      borderColor: isDark ? COLORS.border : '#CBD5E1',
      paddingHorizontal: 14,
      paddingVertical: 11,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
    },
    googleConnectRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 10,
    },
    googleGBadge: {
      width: 24,
      height: 24,
      borderRadius: 8,
      backgroundColor: isDark ? '#172554' : '#EFF6FF',
      borderWidth: 1,
      borderColor: isDark ? '#3B82F6' : '#93C5FD',
      alignItems: 'center',
      justifyContent: 'center',
    },
    googleGBadgeText: {
      fontSize: 13,
      fontWeight: '900',
      color: isDark ? '#93C5FD' : '#2563EB',
    },
    googleConnectBtnText: { color: COLORS.ink, fontWeight: '900', fontSize: 13.5 },
    cloudPrimaryBtn: {
      backgroundColor: COLORS.navy,
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
    },
    cloudPrimaryBtnText: { color: '#FFFFFF', fontWeight: '800', fontSize: 13 },
    restoreDriveBtn: {
      backgroundColor: COLORS.indigoSoft,
      borderWidth: 1,
      borderColor: COLORS.indigoBorder,
      paddingHorizontal: 12,
      paddingVertical: 12,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
    },
    restoreDriveBtnText: { color: COLORS.navyText, fontWeight: '800', fontSize: 13 },
    disconnectBtn: {
      backgroundColor: COLORS.canvas,
      borderWidth: 1,
      borderColor: COLORS.border,
      paddingHorizontal: 10,
      paddingVertical: 12,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
    },
    disconnectBtnText: { color: COLORS.inkMuted, fontWeight: '800', fontSize: 12 },
    driveSubActionsRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingTop: 4,
      borderTopWidth: 1,
      borderTopColor: COLORS.borderSoft,
    },
    driveSubActionBtn: {
      paddingVertical: 6,
      paddingHorizontal: 4,
    },
    driveSubActionDanger: {
      fontSize: 11.5,
      fontWeight: '700',
      color: COLORS.rose,
    },
    driveSubActionMuted: {
      fontSize: 12,
      fontWeight: '800',
      color: COLORS.inkMuted,
    },
    versionFooter: {
      textAlign: 'center',
      fontSize: 11,
      fontWeight: '700',
      color: COLORS.inkSoft,
      marginTop: 6,
      letterSpacing: 0.3,
    },
    walletSub: {
      fontSize: 11.5,
      color: COLORS.inkMuted,
      marginTop: 2,
    },
    walletAddBtn: {
      backgroundColor: COLORS.indigoSoft,
      borderWidth: 1,
      borderColor: COLORS.indigoBorder,
      paddingHorizontal: 11,
      paddingVertical: 6,
      borderRadius: 99,
    },
    walletAddBtnText: {
      fontSize: 12,
      fontWeight: '800',
      color: COLORS.indigo,
    },
    walletEmptyBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 11,
      backgroundColor: COLORS.canvas,
      borderRadius: 14,
      borderWidth: 1,
      borderStyle: 'dashed',
      borderColor: COLORS.border,
      padding: 13,
    },
    walletEmptyTitle: {
      fontSize: 13,
      fontWeight: '800',
      color: COLORS.ink,
    },
    walletEmptySub: {
      fontSize: 11.5,
      color: COLORS.inkMuted,
      marginTop: 2,
      lineHeight: 16,
    },
    walletDocRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: COLORS.canvas,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: COLORS.border,
      paddingHorizontal: 11,
      paddingVertical: 10,
    },
    walletDocIcon: {
      width: 38,
      height: 38,
      borderRadius: 11,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },
    walletDocTitle: {
      fontSize: 13,
      fontWeight: '800',
      color: COLORS.ink,
      flexShrink: 1,
    },
    walletDocMeta: {
      fontSize: 11,
      color: COLORS.inkMuted,
      marginTop: 2,
    },
    walletDocArrow: {
      fontSize: 15,
      fontWeight: '800',
      color: COLORS.indigo,
    },
    sectionTabsWrap: {
      flexDirection: 'row',
      backgroundColor: COLORS.card,
      borderRadius: 15,
      padding: 4,
      gap: 4,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    sectionTabPill: {
      flex: 1,
      paddingVertical: 10,
      paddingHorizontal: 8,
      borderRadius: 11,
      alignItems: 'center',
      justifyContent: 'center',
    },
    sectionTabPillActive: {
      backgroundColor: COLORS.coral,
    },
    sectionTabText: {
      fontSize: 12.5,
      fontWeight: '800',
      color: COLORS.inkMuted,
    },
    sectionTabTextActive: {
      color: '#FFFFFF',
    },
    allCurrLink: {
      fontSize: 12,
      fontWeight: '800',
      color: COLORS.coralDark,
    },
    currChipMore: {
      paddingHorizontal: 13,
      paddingVertical: 7,
      borderRadius: 99,
      backgroundColor: COLORS.coralSoft,
      borderWidth: 1,
      borderColor: COLORS.coralBorder,
    },
    currTextMore: {
      fontSize: 12,
      fontWeight: '800',
      color: COLORS.coralDark,
    },
    loyaltyTierPill: {
      backgroundColor: COLORS.amberSoft,
      borderWidth: 1,
      borderColor: COLORS.amberBorder,
      borderRadius: 99,
      paddingHorizontal: 7,
      paddingVertical: 2,
    },
    loyaltyTierText: {
      fontSize: 10,
      fontWeight: '800',
      color: COLORS.amberText,
    },
    copyMiniBtn: {
      backgroundColor: COLORS.surfaceMuted,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 99,
      paddingHorizontal: 8,
      paddingVertical: 2,
    },
    copyMiniText: {
      fontSize: 10.5,
      fontWeight: '800',
      color: COLORS.indigo,
    },
    loyaltyEditHint: {
      fontSize: 10.5,
      fontWeight: '700',
      color: COLORS.inkSoft,
      marginTop: 2,
    },
    loyLabel: {
      fontSize: 11.5,
      fontWeight: '800',
      color: COLORS.inkMuted,
      marginTop: 4,
    },
    loyCatRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 7,
    },
    loyDeleteBtn: {
      backgroundColor: isDark ? 'rgba(225,29,72,0.14)' : '#FFF1F2',
      borderWidth: 1,
      borderColor: isDark ? '#9F1239' : '#FECDD3',
      borderRadius: 14,
      paddingVertical: 11,
      alignItems: 'center',
      justifyContent: 'center',
    },
    loyDeleteText: {
      fontSize: 13,
      fontWeight: '800',
      color: COLORS.rose,
    },
  });
