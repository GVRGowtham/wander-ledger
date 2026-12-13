import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Image,
  Linking,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import * as Notifications from 'expo-notifications';
import { useIncomingShare } from 'expo-sharing';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { QuickAddExpenseModal } from './src/components/modals/QuickAddExpenseModal';
import { FEATURE_FLAGS } from './src/config/featureFlags';
import { AppProvider, useApp } from './src/context/AppContext';
import { ThemeProvider, useTheme, useThemedStyles } from './src/context/ThemeContext';
import { InstagramStudioScreen } from './src/screens/InstagramStudioScreen';
import { NewTripScreen } from './src/screens/NewTripScreen';
import { PassportScreen } from './src/screens/PassportScreen';
import { ScannerScreen } from './src/screens/ScannerScreen';
import { SharedTripsScreen } from './src/screens/SharedTripsScreen';
import { StudioScreen } from './src/screens/StudioScreen';
import { TripDetailScreen } from './src/screens/TripDetailScreen';
import { TripsHubScreen } from './src/screens/TripsHubScreen';
import { WelcomeScreen } from './src/screens/WelcomeScreen';
import { WorldMapScreen } from './src/screens/WorldMapScreen';
import { WrappedScreen } from './src/screens/WrappedScreen';
import { parseWidgetDeepLink } from './src/services/widgetSyncService';
import { ThemeColors, ThemeShadows } from './src/theme/tokens';
import { IncomingSharePayload } from './src/types/models';

type MainTab = 'trips' | 'map' | 'shared' | 'studio' | 'passport';
type TripInnerTab = 'memories' | 'bookings' | 'plan' | 'spend';
type OverlayRoute =
  | { name: 'none' }
  | { name: 'trip'; tripId: string; initialTab?: TripInnerTab; autoOpenModal?: 'add_memory' }
  | { name: 'ig_studio'; tripId: string; returnTo?: 'trip' | 'studio' }
  | { name: 'wrapped' }
  | { name: 'new_trip' }
  | { name: 'scanner'; incomingShare?: IncomingSharePayload | null; defaultTripId?: string }
  | { name: 'welcome' };

const MainShell: React.FC = () => {
  const { ready, profile, trips } = useApp();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [activeTab, setActiveTab] = useState<MainTab>('trips');
  const [passportSection, setPassportSection] = useState<'passport' | 'settings'>('passport');
  const [passportSectionNonce, setPassportSectionNonce] = useState(0);
  const [overlay, setOverlay] = useState<OverlayRoute>({ name: 'none' });
  const [widgetQuickAdd, setWidgetQuickAdd] = useState<{
    open: boolean;
    tripId?: string;
  }>({ open: false });
  const { resolvedSharedPayloads, clearSharedPayloads } = useIncomingShare();
  const lastShareSigRef = useRef<string | null>(null);
  const tripsRef = useRef(trips);
  tripsRef.current = trips;

  const handleDeepLinkUrl = useCallback((rawUrl?: string | null) => {
    const action = parseWidgetDeepLink(rawUrl);
    if (!action) return;

    const currentTrips = tripsRef.current;
    if (action.type === 'trip') {
      const exists = currentTrips.some((t) => t.id === action.tripId);
      if (exists) {
        setOverlay({ name: 'trip', tripId: action.tripId });
      } else {
        setOverlay({ name: 'none' });
        setActiveTab('trips');
      }
      return;
    }

    if (action.type === 'quick_add') {
      const matchedTripId =
        action.tripId && currentTrips.some((t) => t.id === action.tripId)
          ? action.tripId
          : undefined;
      setWidgetQuickAdd({ open: true, tripId: matchedTripId });
      return;
    }

    if (action.type === 'vault') {
      if (action.tripId && currentTrips.some((t) => t.id === action.tripId)) {
        setOverlay({ name: 'trip', tripId: action.tripId, initialTab: 'bookings' });
      } else {
        setOverlay({ name: 'none' });
        setActiveTab('passport');
      }
      return;
    }

    if (action.type === 'home') {
      setOverlay({ name: 'none' });
      setActiveTab('trips');
    }
  }, []);

  // Handle widget & scheme deep links (wanderledger://trip/..., quick-add, vault, home)
  useEffect(() => {
    if (!ready || !profile) return;
    let active = true;

    Linking.getInitialURL()
      .then((initialUrl) => {
        if (!active || !initialUrl) return;
        handleDeepLinkUrl(initialUrl);
      })
      .catch(() => {});

    const sub = Linking.addEventListener('url', ({ url }) => {
      handleDeepLinkUrl(url);
    });

    return () => {
      active = false;
      sub.remove();
    };
  }, [ready, profile, handleDeepLinkUrl]);

  // Open the matching trip directly when the user taps a local Travel Reminder notification
  useEffect(() => {
    if (!ready || !profile) return;
    let active = true;

    Notifications.getLastNotificationResponseAsync()
      .then((res) => {
        if (!active || !res) return;
        const tripId = res.notification.request.content.data?.tripId;
        if (typeof tripId === 'string' && tripId) {
          setOverlay({ name: 'trip', tripId });
        }
      })
      .catch(() => {});

    const sub = Notifications.addNotificationResponseReceivedListener((res) => {
      const tripId = res.notification.request.content.data?.tripId;
      if (typeof tripId === 'string' && tripId) {
        setOverlay({ name: 'trip', tripId });
      }
    });

    return () => {
      active = false;
      sub.remove();
    };
  }, [ready, profile]);

  // Route incoming Android Share -> Wanderer's Ledger payloads (PDF, screenshots, confirmation text)
  // straight into Smart Scan for 1-tap zero-typing extraction!
  // IMPORTANT: Do NOT call clearSharedPayloads() here — expo-sharing deletes the cached file
  // immediately on clearSharedPayloads(). Wait until ScannerScreen finishes reading the file!
  useEffect(() => {
    if (!ready || !profile || !resolvedSharedPayloads || resolvedSharedPayloads.length === 0) {
      lastShareSigRef.current = null;
      return;
    }

    const sig = resolvedSharedPayloads
      .map((p) => `${p.contentUri ?? ''}|${p.originalName ?? ''}|${p.value ?? ''}`)
      .join(';;');
    if (lastShareSigRef.current === sig) {
      return;
    }
    lastShareSigRef.current = sig;

    const imageUris: string[] = [];
    const imageFileNames: (string | undefined)[] = [];
    let pdfUri: string | undefined;
    let fileName: string | undefined;
    const textParts: string[] = [];

    for (const payload of resolvedSharedPayloads) {
      const mime = (payload.contentMimeType || payload.mimeType || '').toLowerCase();
      const origName = payload.originalName || '';
      const uri = 'contentUri' in payload ? payload.contentUri : null;

      if (uri && (mime === 'application/pdf' || origName.toLowerCase().endsWith('.pdf') || uri.toLowerCase().endsWith('.pdf'))) {
        pdfUri = uri;
        fileName = origName || undefined;
      } else if (uri && (payload.contentType === 'image' || mime.startsWith('image/'))) {
        imageUris.push(uri);
        imageFileNames.push(origName || undefined);
      } else if (payload.value && payload.value.trim().length > 0 && (payload.contentType === 'text' || payload.shareType === 'text')) {
        textParts.push(payload.value.trim());
      }
    }

    if (pdfUri || imageUris.length > 0 || textParts.length > 0) {
      setOverlay({
        name: 'scanner',
        incomingShare: {
          id: `share_${Date.now()}`,
          imageUris: imageUris.slice(0, 20),
          imageFileNames: imageFileNames.slice(0, 20),
          pdfUri,
          text: textParts.length > 0 ? textParts.join('\n') : undefined,
          fileName,
        },
      });
    } else {
      clearSharedPayloads();
      lastShareSigRef.current = null;
    }
  }, [ready, profile, resolvedSharedPayloads, clearSharedPayloads]);

  // Handle Android hardware Back button gracefully
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (widgetQuickAdd.open) {
        setWidgetQuickAdd({ open: false });
        return true;
      }
      if (overlay.name === 'ig_studio') {
        if (overlay.returnTo === 'studio') {
          setOverlay({ name: 'none' });
        } else {
          setOverlay({ name: 'trip', tripId: overlay.tripId });
        }
        return true;
      }
      if (overlay.name === 'wrapped') {
        setOverlay({ name: 'none' });
        return true;
      }
      if (overlay.name === 'scanner' && overlay.defaultTripId) {
        setOverlay({ name: 'trip', tripId: overlay.defaultTripId });
        return true;
      }
      if (overlay.name !== 'none') {
        setOverlay({ name: 'none' });
        return true;
      }
      if (activeTab !== 'trips') {
        setActiveTab('trips');
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [overlay, activeTab, widgetQuickAdd.open]);

  if (!ready) {
    return (
      <View style={styles.splash}>
        <Image
          source={require('./assets/splash-icon.png')}
          style={styles.splashLogo}
          resizeMode="contain"
        />
        <ActivityIndicator color={colors.coral} style={{ marginTop: 14 }} />
      </View>
    );
  }

  if (!profile) {
    return <WelcomeScreen />;
  }

  const openTrip = (tripId: string) => setOverlay({ name: 'trip', tripId });
  const openIgStudio = (tripId: string) =>
    setOverlay({ name: 'ig_studio', tripId, returnTo: 'trip' });
  const openIgStudioFromHub = (tripId: string) =>
    setOverlay({ name: 'ig_studio', tripId, returnTo: 'studio' });
  const openWrapped = () => setOverlay({ name: 'wrapped' });
  const openScanner = (defaultTripId?: string) =>
    setOverlay({ name: 'scanner', defaultTripId });
  const openNewTrip = () => setOverlay({ name: 'new_trip' });
  const openWelcome = () => setOverlay({ name: 'welcome' });

  const handleIncomingShareConsumed = () => {
    clearSharedPayloads();
    lastShareSigRef.current = null;
  };

  const renderContent = () => {
    if (overlay.name === 'welcome') {
      return <WelcomeScreen isRevisit onDone={() => setOverlay({ name: 'none' })} />;
    }
    if (overlay.name === 'wrapped') {
      return <WrappedScreen onBack={() => setOverlay({ name: 'none' })} />;
    }
    if (overlay.name === 'scanner') {
      const returnTripId = overlay.defaultTripId;
      return (
        <ScannerScreen
          incomingShare={overlay.incomingShare}
          defaultTripId={returnTripId}
          onIncomingShareConsumed={handleIncomingShareConsumed}
          onClose={() => {
            handleIncomingShareConsumed();
            if (returnTripId) {
              setOverlay({ name: 'trip', tripId: returnTripId });
            } else {
              setOverlay({ name: 'none' });
            }
          }}
          onSavedToTrip={(tripId) => {
            handleIncomingShareConsumed();
            setOverlay({ name: 'trip', tripId });
          }}
        />
      );
    }
    if (overlay.name === 'new_trip') {
      return (
        <NewTripScreen
          onBack={() => setOverlay({ name: 'none' })}
          onCreated={(tripId) => setOverlay({ name: 'trip', tripId })}
          onOpenScanner={() => openScanner()}
        />
      );
    }
    if (overlay.name === 'ig_studio') {
      return (
        <InstagramStudioScreen
          tripId={overlay.tripId}
          onBack={() => {
            if (overlay.returnTo === 'studio') {
              setOverlay({ name: 'none' });
            } else {
              setOverlay({ name: 'trip', tripId: overlay.tripId });
            }
          }}
        />
      );
    }
    if (overlay.name === 'trip') {
      const backLabel =
        activeTab === 'map'
          ? 'Map'
          : activeTab === 'studio'
            ? 'Studio'
            : activeTab === 'shared'
              ? 'Shared'
              : 'Trips';
      return (
        <TripDetailScreen
          tripId={overlay.tripId}
          backLabel={backLabel}
          initialTab={overlay.initialTab}
          autoOpenModal={overlay.autoOpenModal}
          onBack={() => setOverlay({ name: 'none' })}
          onOpenScanner={() => openScanner(overlay.tripId)}
          onOpenIgStudio={openIgStudio}
        />
      );
    }

    const openSettingsFromTab = () => {
      setPassportSection('settings');
      setPassportSectionNonce((n) => n + 1);
      setOverlay({ name: 'none' });
      setActiveTab('passport');
    };

    switch (activeTab) {
      case 'map':
        return (
          <WorldMapScreen
            onOpenTrip={openTrip}
            onNewTrip={openNewTrip}
            onOpenScanner={() => openScanner()}
            onOpenSettings={openSettingsFromTab}
          />
        );
      case 'shared':
        return FEATURE_FLAGS.CLOUD_COLLAB_ENABLED ? (
          <SharedTripsScreen onOpenTrip={openTrip} />
        ) : (
          <StudioScreen
            onOpenTrip={openTrip}
            onOpenIgStudio={openIgStudioFromHub}
            onOpenWrapped={openWrapped}
            onNewTrip={openNewTrip}
            onOpenSettings={openSettingsFromTab}
          />
        );
      case 'studio':
        return (
          <StudioScreen
            onOpenTrip={openTrip}
            onOpenIgStudio={openIgStudioFromHub}
            onOpenWrapped={openWrapped}
            onNewTrip={openNewTrip}
            onOpenSettings={openSettingsFromTab}
          />
        );
      case 'passport':
        return (
          <PassportScreen
            onOpenWelcome={openWelcome}
            initialSection={passportSection}
            sectionNonce={passportSectionNonce}
          />
        );
      case 'trips':
      default:
        return (
          <TripsHubScreen
            onOpenTrip={openTrip}
            onNewTrip={openNewTrip}
            onOpenScanner={(tripId?: string) => openScanner(tripId)}
            onOpenTripAddMemory={(tripId: string) =>
              setOverlay({
                name: 'trip',
                tripId,
                initialTab: 'memories',
                autoOpenModal: 'add_memory',
              })
            }
            onOpenPassport={() => {
              setPassportSection('passport');
              setPassportSectionNonce((n) => n + 1);
              setOverlay({ name: 'none' });
              setActiveTab('passport');
            }}
            onOpenSettings={openSettingsFromTab}
          />
        );
    }
  };

  const showBottomBar =
    overlay.name !== 'scanner' &&
    overlay.name !== 'ig_studio' &&
    overlay.name !== 'wrapped' &&
    overlay.name !== 'welcome' &&
    overlay.name !== 'new_trip' &&
    overlay.name !== 'trip';

  const isTabHighlighted = (tab: MainTab) =>
    activeTab === tab && overlay.name === 'none';

  return (
    <View style={styles.shell}>
      <View style={{ flex: 1 }}>{renderContent()}</View>

      <QuickAddExpenseModal
        visible={widgetQuickAdd.open}
        initialTripId={widgetQuickAdd.tripId}
        onClose={() => setWidgetQuickAdd({ open: false })}
        onSaved={(savedTripId) => {
          setWidgetQuickAdd({ open: false });
          setOverlay({ name: 'trip', tripId: savedTripId });
        }}
      />

      {showBottomBar && (
        <View style={styles.bottomNav}>
          <NavButton
            iconName="briefcase-outline"
            activeIconName="briefcase"
            label="Trips"
            active={isTabHighlighted('trips')}
            colors={colors}
            styles={styles}
            onPress={() => {
              setOverlay({ name: 'none' });
              setActiveTab('trips');
            }}
          />
          <NavButton
            iconName="map-outline"
            activeIconName="map"
            label="Map"
            active={isTabHighlighted('map')}
            colors={colors}
            styles={styles}
            onPress={() => {
              setOverlay({ name: 'none' });
              setActiveTab('map');
            }}
          />

          {/* Center Glowing Smart Camera FAB with explicit Scan label */}
          <View style={styles.fabSlot}>
            <TouchableOpacity
              onPress={() => openScanner()}
              activeOpacity={0.9}
              style={styles.fabTouch}
              accessibilityLabel="Smart Scan ticket or bill"
            >
              <LinearGradient
                colors={['#FBBF24', '#F97316', '#F43F5E']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.fab}
              >
                <Ionicons name="camera" size={21} color="#FFFFFF" />
              </LinearGradient>
              <Text style={styles.fabLabel} numberOfLines={1}>
                Scan
              </Text>
            </TouchableOpacity>
          </View>

          {FEATURE_FLAGS.CLOUD_COLLAB_ENABLED ? (
            <NavButton
              iconName="people-outline"
              activeIconName="people"
              label="Shared"
              active={isTabHighlighted('shared')}
              colors={colors}
              styles={styles}
              onPress={() => {
                setOverlay({ name: 'none' });
                setActiveTab('shared');
              }}
            />
          ) : (
            <NavButton
              iconName="color-palette-outline"
              activeIconName="color-palette"
              label="Studio"
              active={isTabHighlighted('studio')}
              colors={colors}
              styles={styles}
              onPress={() => {
                setOverlay({ name: 'none' });
                setActiveTab('studio');
              }}
            />
          )}
          <NavButton
            iconName="book-outline"
            activeIconName="book"
            label="Passport"
            active={isTabHighlighted('passport')}
            colors={colors}
            styles={styles}
            onPress={() => {
              setPassportSection('passport');
              setPassportSectionNonce((n) => n + 1);
              setOverlay({ name: 'none' });
              setActiveTab('passport');
            }}
          />
        </View>
      )}
    </View>
  );
};

type AppStyles = ReturnType<typeof createStyles>;

const NavButton = ({
  iconName,
  activeIconName,
  label,
  active,
  colors,
  styles,
  onPress,
}: {
  iconName: React.ComponentProps<typeof Ionicons>['name'];
  activeIconName: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  active: boolean;
  colors: ThemeColors;
  styles: AppStyles;
  onPress: () => void;
}) => (
  <TouchableOpacity
    onPress={onPress}
    style={[styles.navBtn, active && styles.navBtnActive]}
    activeOpacity={0.75}
    accessibilityRole="tab"
    accessibilityState={{ selected: active }}
  >
    <Ionicons
      name={active ? activeIconName : iconName}
      size={21}
      color={active ? colors.coralDark : colors.inkSoft}
    />
    <Text
      style={[styles.navLabel, active && styles.navLabelActive]}
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={0.8}
    >
      {label}
    </Text>
    {active && <View style={styles.navActiveDot} />}
  </TouchableOpacity>
);

const ThemedRoot: React.FC = () => {
  const { isDark } = useTheme();
  const styles = useThemedStyles(createStyles);
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <MainShell />
    </SafeAreaView>
  );
};

export default function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <AppProvider>
          <ThemedRoot />
        </AppProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

const createStyles = (COLORS: ThemeColors, SHADOWS: ThemeShadows, isDark: boolean) =>
  StyleSheet.create({
    safe: {
      flex: 1,
      backgroundColor: COLORS.canvas,
    },
    splash: {
      flex: 1,
      backgroundColor: COLORS.canvas,
      alignItems: 'center',
      justifyContent: 'center',
    },
    splashLogo: {
      width: 120,
      height: 120,
    },
    shell: {
      flex: 1,
      backgroundColor: COLORS.canvas,
    },
    bottomNav: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-around',
      backgroundColor: COLORS.navBg,
      borderTopWidth: 1,
      borderTopColor: COLORS.navBorder,
      paddingTop: 6,
      paddingBottom: 8,
      paddingHorizontal: 8,
      shadowColor: isDark ? '#000000' : '#EA580C',
      shadowOffset: { width: 0, height: -4 },
      shadowOpacity: isDark ? 0.35 : 0.08,
      shadowRadius: 12,
      elevation: 10,
    },
    navBtn: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 5,
      paddingHorizontal: 4,
      marginHorizontal: 2,
      borderRadius: 14,
      gap: 2,
    },
    navBtnActive: {
      backgroundColor: COLORS.coralSoft,
    },
    navEmoji: { fontSize: 20, includeFontPadding: false },
    navLabel: { fontSize: 11, fontWeight: '700', color: COLORS.inkSoft, includeFontPadding: false },
    navLabelActive: { color: COLORS.coralDark, fontWeight: '900' },
    navActiveDot: {
      width: 16,
      height: 3,
      borderRadius: 99,
      backgroundColor: COLORS.coral,
      marginTop: 1,
    },
    fabSlot: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 4,
    },
    fabTouch: {
      alignItems: 'center',
      justifyContent: 'center',
      gap: 2,
    },
    fab: {
      width: 40,
      height: 40,
      borderRadius: 13,
      marginTop: -6,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 2,
      borderColor: COLORS.navBg,
      ...SHADOWS.fab,
    },
    fabIcon: { fontSize: 20 },
    fabLabel: {
      fontSize: 11,
      fontWeight: '800',
      color: COLORS.coralDark,
      includeFontPadding: false,
    },
  });
