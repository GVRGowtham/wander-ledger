import React, { useState } from 'react';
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
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import { DestinationBanner } from '../components/banners/DestinationBanner';
import { GoogleLogoSvg } from '../components/icons/GoogleLogoSvg';
import {
  detectLocaleDefaultPreferences,
  HomeCurrencyPickerModal,
} from '../components/modals/HomeCurrencyPickerModal';
import { useApp } from '../context/AppContext';
import { useTheme, useThemedStyles } from '../context/ThemeContext';
import { useKeyboardHeight } from '../hooks/useKeyboardHeight';
import { CURRENCY_BY_CODE } from '../services/currencyDirectory';
import { DriveBackupMetadata, formatBytes } from '../services/driveBackupHelpers';
import { ThemeColors, ThemeShadows } from '../theme/tokens';
import { DistanceUnit, UserProfile } from '../types/models';

const QUICK_CURRENCIES = ['USD', 'INR', 'EUR', 'GBP', 'JPY'];

const HOW_IT_WORKS = [
  {
    emoji: '📷',
    title: 'Smart Magic Scan',
    desc: 'Scan boarding passes, train tickets, car rentals, hotel PDFs & fuel/food receipts offline.',
    bg: '#FFF7ED',
    border: '#FED7AA',
    darkBg: '#2B1B14',
    darkBorder: '#6B361F',
  },
  {
    emoji: '📸',
    title: 'Polaroid Memories & Instagram Studio',
    desc: 'Tag memories to trip stops and turn them into Instagram collages, carousels & draft captions.',
    bg: '#FFF1F2',
    border: '#FECDD3',
    darkBg: '#2D1620',
    darkBorder: '#6E233E',
  },
  {
    emoji: '🧾',
    title: 'Private Spend, Fuel & Miles',
    desc: 'Multi-currency bills & fuel logs stay tucked privately in Spend while miles track automatically.',
    bg: '#ECFDF5',
    border: '#A7F3D0',
    darkBg: '#102B24',
    darkBorder: '#1D5746',
  },
  {
    emoji: '☁️',
    title: 'Personal Google Drive Backup',
    desc: 'Offline-first by default, with optional private backup & restore straight to your own Google Drive.',
    bg: '#F0F9FF',
    border: '#BAE6FD',
    darkBg: '#11273A',
    darkBorder: '#1D4D70',
  },
];

interface Props {
  isRevisit?: boolean;
  onDone?: () => void;
}

interface PendingGoogleRestore {
  profile: UserProfile;
  remoteBackup: DriveBackupMetadata;
  accessToken: string;
}

function formatBackupDate(iso?: string): string {
  if (!iso) return 'Recently';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
    return d.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return iso.slice(0, 10);
  }
}

export const WelcomeScreen: React.FC<Props> = ({ isRevisit = false, onDone }) => {
  const {
    profile,
    driveBusyMode,
    driveProgress,
    startLocalTravelogue,
    updateProfileSettings,
    signInWithGoogleAccount,
    commitGoogleProfile,
    restoreFromGoogleDrive,
    loadDemoTrips,
  } = useApp();
  const { colors, isDark } = useTheme();
  const styles = useThemedStyles(createStyles);
  const keyboardHeight = useKeyboardHeight();
  const localeDefaults = React.useMemo(() => detectLocaleDefaultPreferences(), []);
  const [homeCurrency, setHomeCurrency] = useState(
    profile?.homeCurrency || localeDefaults.homeCurrency
  );
  const [distanceUnit, setDistanceUnit] = useState<DistanceUnit>(
    profile?.distanceUnit || localeDefaults.distanceUnit
  );
  const [firstName, setFirstName] = useState(
    profile && profile.displayName !== 'Wanderer' ? profile.displayName : ''
  );
  const [currencyPickerOpen, setCurrencyPickerOpen] = useState(false);
  const [howItWorksOpen, setHowItWorksOpen] = useState(isRevisit);
  const [loadingOffline, setLoadingOffline] = useState(false);
  const [loadingDemo, setLoadingDemo] = useState(false);
  const [pendingRestore, setPendingRestore] = useState<PendingGoogleRestore | null>(null);

  const isGoogleBusy =
    driveBusyMode === 'signing_in' ||
    driveBusyMode === 'checking' ||
    driveBusyMode === 'restoring';

  const handleStartOffline = async () => {
    setLoadingOffline(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    try {
      if (isRevisit && profile) {
        const cleanName = firstName.trim() || 'Wanderer';
        const initials = cleanName.slice(0, 2).toUpperCase() || 'WL';
        await updateProfileSettings({
          displayName: cleanName,
          avatarInitials: initials,
          homeCurrency,
          distanceUnit,
        });
        onDone?.();
      } else {
        await startLocalTravelogue(homeCurrency, firstName, distanceUnit);
      }
    } finally {
      setLoadingOffline(false);
    }
  };

  const handleExploreWithDemo = async () => {
    setLoadingDemo(true);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    try {
      await startLocalTravelogue(homeCurrency, firstName, distanceUnit);
      loadDemoTrips();
    } finally {
      setLoadingDemo(false);
    }
  };

  const handleContinueWithGoogle = async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    const outcome = await signInWithGoogleAccount({
      homeCurrency,
      distanceUnit,
      deferCommitIfBackupFound: true,
    });

    if (outcome.status === 'cancelled') {
      return;
    }
    if (outcome.status === 'error') {
      Alert.alert(
        'Google Sign-In Unavailable',
        `${outcome.message}\n\nNo worries — you can tap "Continue Offline" right now and connect Google Drive anytime from Passport.`
      );
      return;
    }

    // Respect manually typed first name if user entered one before tapping Google
    const customName = firstName.trim();
    const finalProfile: UserProfile = customName
      ? {
          ...outcome.profile,
          displayName: customName,
          avatarInitials: customName.slice(0, 2).toUpperCase() || 'WL',
        }
      : outcome.profile;

    if (outcome.deferred && outcome.remoteBackup.exists) {
      setFirstName(finalProfile.displayName);
      setPendingRestore({
        profile: finalProfile,
        remoteBackup: outcome.remoteBackup,
        accessToken: outcome.accessToken,
      });
    } else if (customName) {
      await commitGoogleProfile(finalProfile);
    }
  };

  const handleRestoreFromPending = async () => {
    if (!pendingRestore) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    const res = await restoreFromGoogleDrive('replace', pendingRestore.accessToken);
    if (res.status === 'success') {
      await commitGoogleProfile(pendingRestore.profile);
    } else {
      Alert.alert(
        'Restore Paused',
        res.error || 'Could not finish downloading your backup right now. You can retry anytime from Passport.'
      );
    }
  };

  const handleStartFreshFromPending = async () => {
    if (!pendingRestore) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    await commitGoogleProfile(pendingRestore.profile);
  };

  // Celebratory Restore View when a returning traveler signs in with Google on a fresh device
  if (pendingRestore) {
    const rb = pendingRestore.remoteBackup;
    const restoring = driveBusyMode === 'restoring';
    return (
      <ScrollView
        style={styles.root}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.heroCard}>
          <DestinationBanner vibe="coastal" height={158} />
          <View style={styles.heroBody}>
            <View style={styles.logoBadge}>
              <Image
                source={require('../../assets/icon.png')}
                style={styles.logoImage}
                resizeMode="cover"
              />
            </View>
            <Text style={styles.brandTitle}>
              Welcome back, {pendingRestore.profile.displayName}! 🎉
            </Text>
            <Text style={styles.tagline}>
              We found your private Wanderer&apos;s Ledger backup in Google Drive ({pendingRestore.profile.email}).
            </Text>
          </View>
        </View>

        <View style={styles.restoreFoundCard}>
          <View style={styles.restoreBadge}>
            <Text style={styles.restoreBadgeText}>☁️ BACKUP FOUND IN GOOGLE DRIVE</Text>
          </View>
          <Text style={styles.restoreHeadline}>
            {rb.tripsCount} {rb.tripsCount === 1 ? 'Trip' : 'Trips'} • {rb.memoriesCount}{' '}
            {rb.memoriesCount === 1 ? 'Memory' : 'Memories'}
          </Text>
          <Text style={styles.restoreMeta}>
            {rb.mediaCount} compressed {rb.mediaCount === 1 ? 'photo/receipt' : 'photos & receipts'}
            {rb.totalMediaBytes > 0 ? ` (${formatBytes(rb.totalMediaBytes)})` : ''} • Last backed up{' '}
            {formatBackupDate(rb.updatedAt)}
          </Text>

          {restoring && driveProgress ? (
            <View style={styles.progressBox}>
              <ActivityIndicator color={colors.coral} size="small" />
              <Text style={styles.progressText}>{driveProgress.label}</Text>
            </View>
          ) : null}

          <TouchableOpacity
            onPress={handleRestoreFromPending}
            disabled={restoring}
            activeOpacity={0.9}
            style={styles.fullWidthBtn}
          >
            <LinearGradient
              colors={['#F97316', '#F43F5E', '#EC4899']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={styles.ctaBtn}
            >
              {restoring ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text
                  style={styles.ctaBtnText}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.82}
                >
                  📥 Restore My Travelogue
                </Text>
              )}
            </LinearGradient>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={handleStartFreshFromPending}
            disabled={restoring}
            style={styles.secondaryGhostBtn}
            activeOpacity={0.85}
          >
            <Text style={styles.secondaryGhostBtnText} numberOfLines={2}>
              ✨ Start Fresh (Keep Cloud Backup)
            </Text>
          </TouchableOpacity>
        </View>

        <Text style={styles.footnote}>
          Auto-backup stays off until you enable it in Passport — your existing Drive backup will never be overwritten without your consent.
        </Text>
      </ScrollView>
    );
  }

  const quickCurrencyList = QUICK_CURRENCIES.includes(homeCurrency)
    ? QUICK_CURRENCIES
    : [homeCurrency, ...QUICK_CURRENCIES];
  const selectedCurrencyMeta = CURRENCY_BY_CODE[homeCurrency];

  return (
    <>
    <ScrollView
      style={styles.root}
      contentContainerStyle={[
        styles.content,
        keyboardHeight > 0 && { paddingBottom: keyboardHeight + 56 },
      ]}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
      showsVerticalScrollIndicator={false}
    >
      {/* Joyful Illustrated Welcome Postcard */}
      <View style={styles.heroCard}>
        <DestinationBanner vibe="japan" height={102} />
        <View style={styles.heroBody}>
          <View style={styles.logoBadge}>
            <Image
              source={require('../../assets/icon.png')}
              style={styles.logoImage}
              resizeMode="cover"
            />
          </View>
          <Text style={styles.brandTitle}>Welcome to Wanderer&apos;s Ledger</Text>
          <Text style={styles.tagline}>
            Your sunlit pocket travelogue — every flight, train, road trip, hotel bill &amp; Polaroid memory in one happy place.
          </Text>
          <Text style={styles.heroPillars} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>
            Scan Docs Offline  ·  World Scratch-Map  ·  100% Private
          </Text>
        </View>
      </View>

      {/* Step 1: Quick Setup (placed ABOVE sign-in / offline CTAs so preferences are set before entering!) */}
      <View style={styles.setupCard}>
        <Text style={styles.setupTitle}>Quick Setup (Optional)</Text>

        <Text style={styles.fieldLabel}>Your First Name (Optional)</Text>
        <TextInput
          value={firstName}
          onChangeText={setFirstName}
          placeholder="Skip to go by Wanderer ✨"
          placeholderTextColor={colors.inkSoft}
          autoCapitalize="words"
          style={styles.input}
        />

        <View style={styles.fieldLabelRow}>
          <Text style={styles.fieldLabel}>
            Home Currency ({selectedCurrencyMeta?.flag ?? '🌐'} {homeCurrency})
          </Text>
          <TouchableOpacity
            onPress={() => setCurrencyPickerOpen(true)}
            activeOpacity={0.8}
          >
            <Text style={styles.allCurrenciesLink}>All 44 currencies ▾</Text>
          </TouchableOpacity>
        </View>
        <View style={styles.currencyWrap}>
          {quickCurrencyList.map((c) => {
            const active = c === homeCurrency;
            return (
              <TouchableOpacity
                key={c}
                onPress={() => setHomeCurrency(c)}
                style={[styles.currChip, active && styles.currChipActive]}
                activeOpacity={0.8}
              >
                <Text style={[styles.currText, active && styles.currTextActive]}>{c}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <Text style={styles.fieldLabel}>Distance Unit</Text>
        <View style={styles.currencyWrap}>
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
                onPress={() => setDistanceUnit(u.id)}
                style={[styles.currChip, active && styles.currChipActive]}
                activeOpacity={0.8}
              >
                <Text style={[styles.currText, active && styles.currTextActive]}>{u.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      {/* Step 2: Primary Onboarding Choice (Google Drive Backup OR 100% Offline OR Sample Trips) */}
      {!isRevisit && (
        <View style={styles.authChoiceCard}>
          <TouchableOpacity
            onPress={handleContinueWithGoogle}
            disabled={isGoogleBusy || loadingOffline || loadingDemo}
            style={styles.googleBtn}
            activeOpacity={0.88}
          >
            {isGoogleBusy ? (
              <View style={styles.googleBtnRow}>
                <ActivityIndicator color={colors.navyText} size="small" />
                <Text style={[styles.googleBtnTitle, { flex: 1 }]}>
                  {driveProgress?.label || 'Signing in with Google…'}
                </Text>
              </View>
            ) : (
              <View style={styles.googleBtnRow}>
                <View style={styles.googleG}>
                  <GoogleLogoSvg size={20} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.googleBtnTitle}>Continue with Google</Text>
                  <Text style={styles.googleBtnSub}>
                    Restore an existing backup or enable private Google Drive backup
                  </Text>
                </View>
              </View>
            )}
          </TouchableOpacity>

          <View style={styles.orRow}>
            <View style={styles.orLine} />
            <Text style={styles.orText}>OR STAY 100% OFFLINE</Text>
            <View style={styles.orLine} />
          </View>

          <TouchableOpacity
            onPress={handleStartOffline}
            disabled={loadingOffline || isGoogleBusy || loadingDemo}
            activeOpacity={0.9}
            style={styles.fullWidthBtn}
          >
            <LinearGradient
              colors={['#F97316', '#F43F5E', '#EC4899']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={styles.ctaBtn}
            >
              {loadingOffline ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text
                  style={styles.ctaBtnText}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.82}
                >
                  ✈️ Continue Offline (No Account)
                </Text>
              )}
            </LinearGradient>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={handleExploreWithDemo}
            disabled={loadingDemo || loadingOffline || isGoogleBusy}
            style={styles.secondaryGhostBtn}
            activeOpacity={0.85}
          >
            {loadingDemo ? (
              <ActivityIndicator color={colors.coral} size="small" />
            ) : (
              <Text style={styles.secondaryGhostBtnText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82}>
                🌍 Try 2 Sample Trips (Removable Anytime)
              </Text>
            )}
          </TouchableOpacity>
        </View>
      )}

      {/* Quick Visual Overview: Clean Collapsible Disclosure with comfortable gesture-bar clearance */}
      <View style={[styles.guideSection, { marginTop: 2, marginBottom: 14 }]}>
        <TouchableOpacity
          onPress={() => setHowItWorksOpen((v) => !v)}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            paddingVertical: 10,
          }}
          activeOpacity={0.78}
        >
          <Text style={styles.sectionLabel}>
            {howItWorksOpen ? '✨ HOW IT WORKS ▴' : '✨ See how it works ▾'}
          </Text>
        </TouchableOpacity>
        {howItWorksOpen &&
          HOW_IT_WORKS.map((item) => (
            <View
              key={item.title}
              style={[
                styles.guideCard,
                {
                  backgroundColor: isDark ? item.darkBg : item.bg,
                  borderColor: isDark ? item.darkBorder : item.border,
                },
              ]}
            >
              <View style={styles.guideIconWrap}>
                <Text style={styles.guideEmoji}>{item.emoji}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.guideTitle}>{item.title}</Text>
                <Text style={styles.guideDesc}>{item.desc}</Text>
              </View>
            </View>
          ))}
      </View>

      {isRevisit && (
        <TouchableOpacity
          onPress={handleStartOffline}
          disabled={loadingOffline}
          activeOpacity={0.9}
          style={styles.fullWidthBtn}
        >
          <LinearGradient
            colors={['#F97316', '#F43F5E', '#EC4899']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={styles.ctaBtn}
          >
            {loadingOffline ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text
                style={styles.ctaBtnText}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.82}
              >
                ✈️ Back to My Travelogue
              </Text>
            )}
          </LinearGradient>
        </TouchableOpacity>
      )}

      {howItWorksOpen && (
        <Text style={styles.footnote}>
          Works 100% offline in airplane mode • Optional backups go strictly to your own hidden Google Drive app folder ✨
        </Text>
      )}
    </ScrollView>
    <HomeCurrencyPickerModal
      visible={currencyPickerOpen}
      selectedCurrency={homeCurrency}
      onSelect={setHomeCurrency}
      onClose={() => setCurrencyPickerOpen(false)}
    />
    </>
  );
};

const createStyles = (COLORS: ThemeColors, SHADOWS: ThemeShadows, isDark: boolean) =>
  StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: COLORS.canvas,
    },
    content: {
      padding: 16,
      paddingTop: 8,
      paddingBottom: 40,
      gap: 9,
    },
    heroCard: {
      backgroundColor: COLORS.card,
      borderRadius: 24,
      overflow: 'hidden',
      borderWidth: 1.5,
      borderColor: COLORS.coralBorder,
      ...SHADOWS.card,
    },
    heroBody: {
      paddingHorizontal: 16,
      paddingBottom: 14,
      alignItems: 'center',
    },
    logoBadge: {
      width: 58,
      height: 58,
      borderRadius: 18,
      overflow: 'hidden',
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: -29,
      borderWidth: 3.5,
      borderColor: COLORS.card,
      backgroundColor: '#0EA5E9',
      ...SHADOWS.fab,
    },
    logoImage: {
      width: '100%',
      height: '100%',
    },
    brandTitle: {
      fontSize: 20,
      fontWeight: '900',
      color: COLORS.ink,
      marginTop: 7,
      letterSpacing: -0.3,
      textAlign: 'center',
    },
    tagline: {
      fontSize: 12.5,
      color: COLORS.inkMuted,
      textAlign: 'center',
      lineHeight: 17.5,
      marginTop: 4,
    },
    heroPillars: {
      fontSize: 11,
      fontWeight: '800',
      color: COLORS.coralDark,
      textAlign: 'center',
      marginTop: 6,
      letterSpacing: 0.2,
    },

    authChoiceCard: {
      backgroundColor: COLORS.card,
      borderRadius: 22,
      padding: 14,
      borderWidth: 1.5,
      borderColor: COLORS.coralBorder,
      gap: 10,
      ...SHADOWS.card,
    },
    googleBtn: {
      backgroundColor: isDark ? COLORS.surfaceMuted : '#FFFFFF',
      borderRadius: 18,
      borderWidth: 1.5,
      borderColor: isDark ? COLORS.border : '#CBD5E1',
      paddingHorizontal: 14,
      paddingVertical: 13,
      ...SHADOWS.card,
    },
    googleBtnRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },
    googleG: {
      width: 34,
      height: 34,
      borderRadius: 12,
      backgroundColor: isDark ? '#172554' : '#EFF6FF',
      borderWidth: 1.5,
      borderColor: isDark ? '#3B82F6' : '#93C5FD',
      alignItems: 'center',
      justifyContent: 'center',
    },
    googleGText: {
      fontSize: 18,
      fontWeight: '900',
      color: isDark ? '#93C5FD' : '#2563EB',
    },
    googleBtnTitle: {
      fontSize: 15,
      fontWeight: '900',
      color: COLORS.ink,
    },
    googleBtnSub: {
      fontSize: 11.5,
      color: COLORS.inkMuted,
      marginTop: 1,
      lineHeight: 15,
    },
    orRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: 4,
    },
    orLine: {
      flex: 1,
      height: 1,
      backgroundColor: COLORS.border,
    },
    orText: {
      fontSize: 10,
      fontWeight: '800',
      color: COLORS.inkSoft,
      letterSpacing: 0.7,
    },

    restoreFoundCard: {
      backgroundColor: COLORS.card,
      borderRadius: 24,
      padding: 20,
      borderWidth: 1.5,
      borderColor: COLORS.emeraldBorder,
      gap: 12,
      ...SHADOWS.card,
    },
    restoreBadge: {
      alignSelf: 'flex-start',
      maxWidth: '100%',
      backgroundColor: isDark ? COLORS.emeraldSoft : '#ECFDF5',
      borderWidth: 1,
      borderColor: COLORS.emeraldBorder,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 99,
    },
    restoreBadgeText: {
      fontSize: 10.5,
      fontWeight: '900',
      color: COLORS.emeraldText,
      letterSpacing: 0.5,
      flexShrink: 1,
    },
    restoreHeadline: {
      fontSize: 20,
      fontWeight: '900',
      color: COLORS.ink,
    },
    restoreMeta: {
      fontSize: 13,
      color: COLORS.inkMuted,
      lineHeight: 19,
    },
    progressBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: isDark ? COLORS.coralSoft : '#FFF7ED',
      borderWidth: 1,
      borderColor: COLORS.coralBorder,
      borderRadius: 14,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    progressText: {
      fontSize: 12.5,
      fontWeight: '700',
      color: COLORS.coralDark,
      flex: 1,
    },
    fullWidthBtn: {
      width: '100%',
    },
    secondaryGhostBtn: {
      width: '100%',
      backgroundColor: COLORS.canvas,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: COLORS.border,
      paddingVertical: 13,
      paddingHorizontal: 14,
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
    },
    secondaryGhostBtnText: {
      fontSize: 13,
      fontWeight: '800',
      color: COLORS.inkMuted,
      textAlign: 'center',
      lineHeight: 18,
      width: '100%',
      includeFontPadding: false,
    },

    guideSection: {
      gap: 10,
    },
    sectionLabel: {
      fontSize: 11,
      fontWeight: '900',
      color: COLORS.coralDark,
      letterSpacing: 1,
      paddingLeft: 4,
    },
    guideCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      borderRadius: 18,
      borderWidth: 1,
      padding: 13,
    },
    guideIconWrap: {
      width: 40,
      height: 40,
      borderRadius: 14,
      backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.85)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    guideEmoji: {
      fontSize: 20,
    },
    guideTitle: {
      fontSize: 13,
      fontWeight: '900',
      color: COLORS.ink,
    },
    guideDesc: {
      fontSize: 12,
      color: COLORS.inkMuted,
      lineHeight: 17,
      marginTop: 2,
    },

    setupCard: {
      backgroundColor: COLORS.card,
      borderRadius: 22,
      padding: 18,
      borderWidth: 1,
      borderColor: COLORS.border,
      gap: 10,
      ...SHADOWS.card,
    },
    setupTitle: {
      fontSize: 14,
      fontWeight: '900',
      color: COLORS.ink,
    },
    fieldLabel: {
      fontSize: 11,
      fontWeight: '800',
      color: COLORS.inkMuted,
      marginTop: 2,
    },
    fieldLabelRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: 2,
    },
    allCurrenciesLink: {
      fontSize: 11.5,
      fontWeight: '800',
      color: COLORS.coralDark,
    },
    currChipMore: {
      paddingHorizontal: 13,
      paddingVertical: 8,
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
    input: {
      backgroundColor: COLORS.canvas,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: COLORS.border,
      paddingHorizontal: 14,
      paddingVertical: 11,
      fontSize: 13,
      color: COLORS.ink,
      fontWeight: '600',
    },
    currencyWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    currChip: {
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 99,
      backgroundColor: COLORS.canvas,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    currChipActive: {
      backgroundColor: COLORS.coral,
      borderColor: COLORS.coral,
    },
    currText: {
      fontSize: 12,
      fontWeight: '800',
      color: COLORS.inkMuted,
    },
    currTextActive: {
      color: '#FFFFFF',
    },

    ctaBtn: {
      width: '100%',
      minHeight: 52,
      borderRadius: 18,
      paddingVertical: 14,
      paddingHorizontal: 16,
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
      ...SHADOWS.fab,
    },
    ctaBtnText: {
      color: '#FFFFFF',
      fontWeight: '900',
      fontSize: 15,
      letterSpacing: 0.2,
      textAlign: 'center',
      width: '100%',
      includeFontPadding: false,
    },
    footnote: {
      fontSize: 12,
      color: COLORS.inkSoft,
      textAlign: 'center',
      lineHeight: 17,
      paddingHorizontal: 8,
    },
  });
