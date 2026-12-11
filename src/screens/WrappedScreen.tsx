import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  NativeScrollEvent,
  NativeSyntheticEvent,
  PixelRatio,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import ViewShot, { ViewShotRef } from 'react-native-view-shot';
import {
  WRAPPED_SLIDE_META,
  WrappedImageLoadScope,
  WrappedSlideCanvas,
  WrappedSlideIndex,
} from '../components/wrapped/WrappedSlideCanvas';
import { useApp } from '../context/AppContext';
import { useTheme, useThemedStyles } from '../context/ThemeContext';
import { computeNativeExportCanvasWidth } from '../services/igStudioHelpers';
import {
  shareImageWithCaption,
  shareMultipleImagesWithCaption,
} from '../services/shareMediaService';
import {
  computeTravelWrappedStats,
  generateWrappedShareCaption,
  getAvailableWrappedYears,
  WrappedPeriod,
} from '../services/wrappedService';
import { ThemeColors, ThemeShadows } from '../theme/tokens';
import { DistanceUnit } from '../types/models';

interface Props {
  onBack: () => void;
}

interface WrappedExportJob {
  jobKey: string;
  slideIndex: WrappedSlideIndex;
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const WrappedScreen: React.FC<Props> = ({ onBack }) => {
  const {
    profile,
    trips,
    allFlights,
    allTransports,
    allStops,
    allStays,
    allMemories,
  } = useApp();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const distanceUnit: DistanceUnit = profile?.distanceUnit ?? 'km';
  const availableYears = useMemo(() => getAvailableWrappedYears(trips), [trips]);

  const [selectedPeriod, setSelectedPeriod] = useState<WrappedPeriod>(() =>
    availableYears.length > 0 ? availableYears[0] : 'all'
  );
  const [activeSlide, setActiveSlide] = useState<WrappedSlideIndex>(0);
  const [exporting, setExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState('');
  const [exportJob, setExportJob] = useState<WrappedExportJob | null>(null);

  const pagerRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const viewShotRef = useRef<ViewShotRef>(null);
  const readyResolverRef = useRef<(() => void) | null>(null);

  const effectivePeriod: WrappedPeriod =
    selectedPeriod === 'all' || availableYears.includes(selectedPeriod)
      ? selectedPeriod
      : availableYears[0] ?? 'all';

  const stats = useMemo(
    () =>
      computeTravelWrappedStats({
        trips,
        flights: allFlights,
        transports: allTransports,
        stops: allStops,
        stays: allStays,
        memories: allMemories,
        year: effectivePeriod,
        distanceUnit,
      }),
    [
      trips,
      allFlights,
      allTransports,
      allStops,
      allStays,
      allMemories,
      effectivePeriod,
      distanceUnit,
    ]
  );

  const caption = useMemo(() => generateWrappedShareCaption(stats), [stats]);

  const screenWidth = Dimensions.get('window').width;
  const previewCardWidth = Math.min(286, Math.max(230, Math.round(screenWidth - 76)));
  const cardGap = 14;
  const cardStep = previewCardWidth + cardGap;
  const sidePad = Math.max(16, Math.round((screenWidth - previewCardWidth) / 2));
  const exportCanvasWidth = computeNativeExportCanvasWidth(PixelRatio.get());

  const handleImagesReady = useCallback(() => {
    const resolve = readyResolverRef.current;
    readyResolverRef.current = null;
    resolve?.();
  }, []);

  const jumpToSlide = (idx: WrappedSlideIndex) => {
    Haptics.selectionAsync().catch(() => {});
    setActiveSlide(idx);
    pagerRef.current?.scrollTo({ x: idx * cardStep, animated: true });
  };

  const handleMomentumScrollEnd = (
    e: NativeSyntheticEvent<NativeScrollEvent>
  ) => {
    const x = e.nativeEvent.contentOffset.x;
    const idx = Math.max(0, Math.min(3, Math.round(x / cardStep))) as WrappedSlideIndex;
    setActiveSlide(idx);
  };

  const captureSlideAt1080p = async (
    slideIndex: WrappedSlideIndex
  ): Promise<string> => {
    const readyPromise = new Promise<void>((resolve) => {
      readyResolverRef.current = resolve;
    });
    setExportJob({
      jobKey: `wrapped_${effectivePeriod}_${slideIndex}_${Date.now()}`,
      slideIndex,
    });
    await readyPromise;
    await delay(45);

    if (!viewShotRef.current) {
      throw new Error('Wrapped slide renderer was not ready.');
    }
    const uri = await viewShotRef.current.capture();
    if (!uri) {
      throw new Error('Could not capture Wrapped slide image.');
    }
    return uri;
  };

  const handleShareCurrentSlide = async () => {
    if (exporting) return;
    setExporting(true);
    setExportStatus(`Rendering Slide ${activeSlide + 1} (1080×1920)…`);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    try {
      const uri = await captureSlideAt1080p(activeSlide);
      await shareImageWithCaption({
        imageUri: uri,
        caption,
        title: `Wanderer's Wrapped ${stats.periodLabel} — Slide ${activeSlide + 1}`,
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to share slide.';
      Alert.alert('Share Error', msg);
    } finally {
      setExportJob(null);
      readyResolverRef.current = null;
      setExporting(false);
      setExportStatus('');
    }
  };

  const handleShareAllSlides = async () => {
    if (exporting) return;
    setExporting(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    try {
      const uris: string[] = [];
      for (const slideIdx of [0, 1, 2, 3] as WrappedSlideIndex[]) {
        setExportStatus(`Rendering slide ${slideIdx + 1} of 4…`);
        const uri = await captureSlideAt1080p(slideIdx);
        uris.push(uri);
        await delay(50);
      }

      setExportStatus('Opening share sheet…');
      await shareMultipleImagesWithCaption({
        imageUris: uris,
        caption,
        title: `Wanderer's Wrapped ${stats.periodLabel}`,
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to share all 4 slides.';
      Alert.alert('Share Error', msg);
    } finally {
      setExportJob(null);
      readyResolverRef.current = null;
      setExporting(false);
      setExportStatus('');
    }
  };

  return (
    <View style={styles.root}>
      {/* Offscreen 1080×1920 Story Export Host */}
      {exportJob ? (
        <View
          pointerEvents="none"
          collapsable={false}
          style={styles.offscreenHost}
        >
          <WrappedImageLoadScope
            key={exportJob.jobKey}
            jobKey={exportJob.jobKey}
            onAllLoaded={handleImagesReady}
          >
            <ViewShot
              ref={viewShotRef}
              options={{
                format: 'png',
                quality: 1,
                result: 'tmpfile',
                width: 1080,
                height: 1920,
              }}
            >
              <WrappedSlideCanvas
                stats={stats}
                slideIndex={exportJob.slideIndex}
                canvasWidth={exportCanvasWidth}
                travelerName={profile?.displayName}
              />
            </ViewShot>
          </WrappedImageLoadScope>
        </View>
      ) : null}

      {/* Top Navigation Bar */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={onBack}
          style={styles.backBtn}
          activeOpacity={0.8}
        >
          <Text style={styles.backBtnText}>← Studio</Text>
        </TouchableOpacity>
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            ✨ Wanderer&apos;s Wrapped
          </Text>
          <Text style={styles.headerSub} numberOfLines={1}>
            100% offline · strictly spend-free
          </Text>
        </View>
        <View style={{ width: 64 }} />
      </View>

      {/* Period Selector Chips */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.periodScroll}
        contentContainerStyle={styles.periodRow}
      >
        {availableYears.map((yr) => {
          const active = effectivePeriod === yr;
          return (
            <TouchableOpacity
              key={yr}
              onPress={() => {
                Haptics.selectionAsync().catch(() => {});
                setSelectedPeriod(yr);
              }}
              style={[styles.periodChip, active && styles.periodChipActive]}
              activeOpacity={0.8}
            >
              <Text
                style={[
                  styles.periodChipText,
                  active && styles.periodChipTextActive,
                ]}
              >
                {yr}
              </Text>
            </TouchableOpacity>
          );
        })}
        <TouchableOpacity
          onPress={() => {
            Haptics.selectionAsync().catch(() => {});
            setSelectedPeriod('all');
          }}
          style={[
            styles.periodChip,
            effectivePeriod === 'all' && styles.periodChipActive,
          ]}
          activeOpacity={0.8}
        >
          <Text
            style={[
              styles.periodChipText,
              effectivePeriod === 'all' && styles.periodChipTextActive,
            ]}
          >
            All-Time
          </Text>
        </TouchableOpacity>
        {stats.isSamplePreview ? (
          <View style={styles.samplePill}>
            <Text style={styles.samplePillText}>Sample Preview</Text>
          </View>
        ) : null}
      </ScrollView>

      {/* Slide Picker Pills */}
      <View style={styles.slideTabsRow}>
        {WRAPPED_SLIDE_META.map((meta) => {
          const active = activeSlide === meta.index;
          return (
            <TouchableOpacity
              key={meta.index}
              onPress={() => jumpToSlide(meta.index)}
              style={[styles.slideTab, active && styles.slideTabActive]}
              activeOpacity={0.8}
            >
              <Text
                style={[styles.slideTabText, active && styles.slideTabTextActive]}
                numberOfLines={1}
              >
                {meta.emoji} {meta.shortLabel}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Swipeable 4-Slide 9:16 Story Stage */}
      <View style={styles.stageWrap}>
        <ScrollView
          ref={pagerRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          decelerationRate="fast"
          snapToInterval={cardStep}
          snapToAlignment="start"
          onMomentumScrollEnd={handleMomentumScrollEnd}
          contentContainerStyle={{
            paddingHorizontal: sidePad,
            gap: cardGap,
            alignItems: 'center',
          }}
        >
          {([0, 1, 2, 3] as WrappedSlideIndex[]).map((idx) => (
            <TouchableOpacity
              key={idx}
              activeOpacity={0.96}
              onPress={() =>
                jumpToSlide(((idx + 1) % 4) as WrappedSlideIndex)
              }
              style={styles.slideCardFrame}
            >
              <WrappedSlideCanvas
                stats={stats}
                slideIndex={idx}
                canvasWidth={previewCardWidth}
                travelerName={profile?.displayName}
              />
            </TouchableOpacity>
          ))}
        </ScrollView>

        {/* Indicator Dots */}
        <View style={styles.dotsRow}>
          {([0, 1, 2, 3] as WrappedSlideIndex[]).map((idx) => {
            const active = activeSlide === idx;
            return (
              <TouchableOpacity
                key={idx}
                onPress={() => jumpToSlide(idx)}
                style={[styles.dot, active && styles.dotActive]}
              />
            );
          })}
        </View>
      </View>

      {/* Bottom 1-Tap Share Actions */}
      <View style={styles.footerBar}>
        {exportStatus ? (
          <View style={styles.exportStatusRow}>
            <ActivityIndicator size="small" color={colors.coral} />
            <Text style={styles.exportStatusText}>{exportStatus}</Text>
          </View>
        ) : null}
        <View style={styles.ctaRow}>
          <TouchableOpacity
            onPress={handleShareCurrentSlide}
            disabled={exporting}
            activeOpacity={0.88}
            style={{ flex: 1.15 }}
          >
            <LinearGradient
              colors={['#F97316', '#F43F5E']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={[styles.primaryCta, exporting && { opacity: 0.7 }]}
            >
              <Text
                style={styles.primaryCtaText}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.82}
              >
                📤 Share This Slide
              </Text>
            </LinearGradient>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={handleShareAllSlides}
            disabled={exporting}
            activeOpacity={0.85}
            style={[styles.secondaryCta, exporting && { opacity: 0.7 }]}
          >
            <Text
              style={styles.secondaryCtaText}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.82}
            >
              🎞️ Share All 4 Slides
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );
};

const createStyles = (COLORS: ThemeColors, SHADOWS: ThemeShadows, isDark: boolean) =>
  StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: COLORS.canvas,
    },
    offscreenHost: {
      position: 'absolute',
      left: -12000,
      top: 0,
      opacity: 0.01,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 14,
      paddingTop: 8,
      paddingBottom: 8,
    },
    backBtn: {
      paddingHorizontal: 11,
      paddingVertical: 6,
      borderRadius: 12,
      backgroundColor: COLORS.card,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    backBtnText: {
      color: COLORS.ink,
      fontSize: 12.5,
      fontWeight: '800',
    },
    headerCenter: {
      flex: 1,
      alignItems: 'center',
      paddingHorizontal: 8,
    },
    headerTitle: {
      fontSize: 16,
      fontWeight: '900',
      color: COLORS.ink,
    },
    headerSub: {
      fontSize: 10.5,
      fontWeight: '700',
      color: COLORS.inkMuted,
    },
    periodScroll: {
      flexGrow: 0,
    },
    periodRow: {
      paddingHorizontal: 16,
      paddingVertical: 4,
      gap: 8,
      alignItems: 'center',
    },
    periodChip: {
      backgroundColor: COLORS.card,
      borderWidth: 1,
      borderColor: COLORS.border,
      paddingHorizontal: 14,
      paddingVertical: 6,
      borderRadius: 99,
    },
    periodChipActive: {
      backgroundColor: isDark ? COLORS.coral : COLORS.navy,
      borderColor: isDark ? COLORS.coral : COLORS.navy,
    },
    periodChipText: {
      fontSize: 12,
      fontWeight: '800',
      color: COLORS.inkMuted,
    },
    periodChipTextActive: {
      color: '#FFFFFF',
    },
    samplePill: {
      backgroundColor: COLORS.amberSoft,
      borderColor: COLORS.amberBorder,
      borderWidth: 1,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 99,
    },
    samplePillText: {
      fontSize: 10.5,
      fontWeight: '800',
      color: COLORS.amberText,
    },
    slideTabsRow: {
      flexDirection: 'row',
      paddingHorizontal: 16,
      gap: 6,
      marginTop: 6,
      marginBottom: 8,
    },
    slideTab: {
      flex: 1,
      paddingVertical: 6,
      paddingHorizontal: 6,
      borderRadius: 11,
      backgroundColor: COLORS.card,
      borderWidth: 1,
      borderColor: COLORS.borderSoft,
      alignItems: 'center',
    },
    slideTabActive: {
      backgroundColor: COLORS.coralSoft,
      borderColor: COLORS.coralBorder,
    },
    slideTabText: {
      fontSize: 11,
      fontWeight: '700',
      color: COLORS.inkMuted,
    },
    slideTabTextActive: {
      color: COLORS.coralDark,
      fontWeight: '900',
    },
    stageWrap: {
      flex: 1,
      justifyContent: 'center',
    },
    slideCardFrame: {
      borderRadius: 24,
      overflow: 'hidden',
      borderWidth: 1.5,
      borderColor: COLORS.border,
      ...SHADOWS.card,
    },
    dotsRow: {
      flexDirection: 'row',
      justifyContent: 'center',
      alignItems: 'center',
      gap: 7,
      paddingVertical: 10,
    },
    dot: {
      width: 7,
      height: 7,
      borderRadius: 99,
      backgroundColor: COLORS.border,
    },
    dotActive: {
      width: 22,
      backgroundColor: COLORS.coral,
    },
    footerBar: {
      paddingHorizontal: 16,
      paddingTop: 8,
      paddingBottom: 14,
      backgroundColor: COLORS.navBg,
      borderTopWidth: 1,
      borderTopColor: COLORS.borderSoft,
      gap: 8,
    },
    exportStatusRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
    },
    exportStatusText: {
      fontSize: 12,
      fontWeight: '800',
      color: COLORS.coralDark,
    },
    ctaRow: {
      flexDirection: 'row',
      gap: 10,
    },
    primaryCta: {
      borderRadius: 15,
      paddingVertical: 13,
      paddingHorizontal: 12,
      alignItems: 'center',
      justifyContent: 'center',
      ...SHADOWS.fab,
    },
    primaryCtaText: {
      color: '#FFFFFF',
      fontSize: 13.5,
      fontWeight: '900',
    },
    secondaryCta: {
      flex: 1,
      borderRadius: 15,
      paddingVertical: 13,
      paddingHorizontal: 10,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: COLORS.cardWarm,
      borderWidth: 1.5,
      borderColor: COLORS.coralBorder,
    },
    secondaryCtaText: {
      color: COLORS.coralDark,
      fontSize: 13,
      fontWeight: '900',
    },
  });
