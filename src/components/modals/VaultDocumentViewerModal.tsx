import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Animated,
  Dimensions,
  GestureResponderEvent,
  Image,
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { shareLocalFileSafely } from '../../services/shareMediaService';
import { VAULT_CATEGORY_META } from '../../services/vaultService';
import { VaultDocument } from '../../types/models';

interface Props {
  doc: VaultDocument | null;
  onClose: () => void;
  onTogglePin?: (doc: VaultDocument) => void;
  onToggleProtect?: (doc: VaultDocument) => void;
  onEdit?: (doc: VaultDocument) => void;
  onDelete?: (doc: VaultDocument) => void;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function getTouchXY(touch: {
  pageX?: number;
  pageY?: number;
  locationX?: number;
  locationY?: number;
}): { x: number; y: number } {
  const x = Number.isFinite(touch.pageX) ? (touch.pageX as number) : (touch.locationX ?? 0);
  const y = Number.isFinite(touch.pageY) ? (touch.pageY as number) : (touch.locationY ?? 0);
  return { x, y };
}

/**
 * Full-screen dark offline multi-page Travel Vault document viewer.
 * Supports smooth 2-finger pinch-to-zoom, 1-finger pan when zoomed, double-tap zoom,
 * multi-page PDF navigation, 1-tap Copy Ref #, Pin to Today, Biometric Protect toggle, and Share.
 */
export const VaultDocumentViewerModal: React.FC<Props> = ({
  doc,
  onClose,
  onTogglePin,
  onToggleProtect,
  onEdit,
  onDelete,
}) => {
  const insets = useSafeAreaInsets();
  const [pageIdx, setPageIdx] = useState(0);
  const [copied, setCopied] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [zoomDisplay, setZoomDisplay] = useState(1);
  const [stageSize, setStageSize] = useState(() => {
    const win = Dimensions.get('window');
    return { width: win.width, height: Math.max(300, win.height - 220) };
  });

  const scaleAnim = useRef(new Animated.Value(1)).current;
  const txAnim = useRef(new Animated.Value(0)).current;
  const tyAnim = useRef(new Animated.Value(0)).current;
  const scaleRef = useRef(1);
  const txRef = useRef(0);
  const tyRef = useRef(0);
  const stageRef = useRef(stageSize);
  stageRef.current = stageSize;

  const gestureRef = useRef({
    mode: 'none' as 'none' | 'pan' | 'pinch',
    hadMultiTouch: false,
    pinchStartDist: 1,
    pinchStartScale: 1,
    pinchStartMidX: 0,
    pinchStartMidY: 0,
    pinchStartTx: 0,
    pinchStartTy: 0,
    panStartX: 0,
    panStartY: 0,
    panOriginTx: 0,
    panOriginTy: 0,
    moved: false,
    lastTapAt: 0,
  });

  const clampPan = (x: number, y: number, scale: number) => {
    if (scale <= 1.02) return { x: 0, y: 0 };
    const { width, height } = stageRef.current;
    const maxX = ((scale - 1) * width) / 2;
    const maxY = ((scale - 1) * height) / 2;
    return { x: clamp(x, -maxX, maxX), y: clamp(y, -maxY, maxY) };
  };

  const resetZoomInstant = () => {
    scaleRef.current = 1;
    txRef.current = 0;
    tyRef.current = 0;
    scaleAnim.setValue(1);
    txAnim.setValue(0);
    tyAnim.setValue(0);
    setZoomDisplay(1);
  };

  const animateTo = (nextScale: number, nextX: number, nextY: number) => {
    const clampedScale = clamp(nextScale, MIN_ZOOM, MAX_ZOOM);
    const clampedPan = clampPan(nextX, nextY, clampedScale);
    scaleRef.current = clampedScale;
    txRef.current = clampedPan.x;
    tyRef.current = clampedPan.y;
    setZoomDisplay(Math.round(clampedScale * 10) / 10);
    Animated.parallel([
      Animated.spring(scaleAnim, { toValue: clampedScale, useNativeDriver: true, friction: 8 }),
      Animated.spring(txAnim, { toValue: clampedPan.x, useNativeDriver: true, friction: 8 }),
      Animated.spring(tyAnim, { toValue: clampedPan.y, useNativeDriver: true, friction: 8 }),
    ]).start();
  };

  useEffect(() => {
    setPageIdx(0);
    setCopied(false);
    resetZoomInstant();
  }, [doc?.id]);

  useEffect(() => {
    resetZoomInstant();
  }, [pageIdx]);

  if (!doc) return null;

  const pages = doc.pageUris ?? [];
  const safePageIdx = Math.min(pageIdx, Math.max(0, pages.length - 1));
  const currentUri = pages[safePageIdx];
  const meta = VAULT_CATEGORY_META[doc.category] ?? VAULT_CATEGORY_META.other;

  const handleTouchStart = (e: GestureResponderEvent) => {
    const touches = e.nativeEvent.touches;
    const g = gestureRef.current;
    if (touches.length >= 2) {
      const p1 = getTouchXY(touches[0]);
      const p2 = getTouchXY(touches[1]);
      g.mode = 'pinch';
      g.hadMultiTouch = true;
      g.moved = true;
      g.pinchStartDist = Math.max(12, Math.hypot(p2.x - p1.x, p2.y - p1.y));
      g.pinchStartScale = scaleRef.current;
      g.pinchStartMidX = (p1.x + p2.x) / 2;
      g.pinchStartMidY = (p1.y + p2.y) / 2;
      g.pinchStartTx = txRef.current;
      g.pinchStartTy = tyRef.current;
    } else if (touches.length === 1) {
      const p = getTouchXY(touches[0]);
      g.mode = 'pan';
      g.hadMultiTouch = false;
      g.moved = false;
      g.panStartX = p.x;
      g.panStartY = p.y;
      g.panOriginTx = txRef.current;
      g.panOriginTy = tyRef.current;
    }
  };

  const handleTouchMove = (e: GestureResponderEvent) => {
    const touches = e.nativeEvent.touches;
    const g = gestureRef.current;
    if (touches.length >= 2) {
      const p1 = getTouchXY(touches[0]);
      const p2 = getTouchXY(touches[1]);
      const dist = Math.max(12, Math.hypot(p2.x - p1.x, p2.y - p1.y));
      const midX = (p1.x + p2.x) / 2;
      const midY = (p1.y + p2.y) / 2;
      if (g.mode !== 'pinch') {
        g.mode = 'pinch';
        g.hadMultiTouch = true;
        g.pinchStartDist = dist;
        g.pinchStartScale = scaleRef.current;
        g.pinchStartMidX = midX;
        g.pinchStartMidY = midY;
        g.pinchStartTx = txRef.current;
        g.pinchStartTy = tyRef.current;
      }
      const nextScale = clamp(g.pinchStartScale * (dist / g.pinchStartDist), MIN_ZOOM, MAX_ZOOM);
      const nextPan = clampPan(
        g.pinchStartTx + (midX - g.pinchStartMidX),
        g.pinchStartTy + (midY - g.pinchStartMidY),
        nextScale
      );
      scaleRef.current = nextScale;
      txRef.current = nextPan.x;
      tyRef.current = nextPan.y;
      scaleAnim.setValue(nextScale);
      txAnim.setValue(nextPan.x);
      tyAnim.setValue(nextPan.y);
      setZoomDisplay(Math.round(nextScale * 10) / 10);
      return;
    }

    if (touches.length === 1 && g.mode === 'pan') {
      const p = getTouchXY(touches[0]);
      const dx = p.x - g.panStartX;
      const dy = p.y - g.panStartY;
      if (Math.hypot(dx, dy) > 8) g.moved = true;
      if (scaleRef.current > 1.02) {
        const nextPan = clampPan(g.panOriginTx + dx, g.panOriginTy + dy, scaleRef.current);
        txRef.current = nextPan.x;
        tyRef.current = nextPan.y;
        txAnim.setValue(nextPan.x);
        tyAnim.setValue(nextPan.y);
      }
    }
  };

  const handleTouchEnd = (e: GestureResponderEvent) => {
    const remaining = e.nativeEvent.touches.length;
    const g = gestureRef.current;
    if (remaining > 0) return;

    if (!g.moved && !g.hadMultiTouch) {
      const now = Date.now();
      if (now - g.lastTapAt < 280) {
        g.lastTapAt = 0;
        if (scaleRef.current > 1.2) {
          animateTo(1, 0, 0);
        } else {
          animateTo(2.5, 0, 0);
        }
      } else {
        g.lastTapAt = now;
      }
    } else if (scaleRef.current < 1.05) {
      animateTo(1, 0, 0);
    }
    g.mode = 'none';
  };

  const handleCopyRef = async () => {
    if (!doc.referenceCode) return;
    await Clipboard.setStringAsync(doc.referenceCode);
    setCopied(true);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    setTimeout(() => setCopied(false), 1800);
  };

  const handleShare = async () => {
    if (!currentUri || sharing) return;
    setSharing(true);
    try {
      const lower = currentUri.toLowerCase();
      const mimeType = lower.endsWith('.png') ? 'image/png' : 'image/jpeg';
      await shareLocalFileSafely({
        fileUri: currentUri,
        mimeType,
        title: `${doc.title}${pages.length > 1 ? ` (Page ${safePageIdx + 1})` : ''}`,
      });
    } catch {
      Alert.alert('Share failed', 'Could not share this document page right now.');
    } finally {
      setSharing(false);
    }
  };

  const handleDeletePress = () => {
    if (!onDelete) return;
    Alert.alert(
      `Remove "${doc.title}"?`,
      'This deletes the saved copy from your Travel Vault.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            onDelete(doc);
            onClose();
          },
        },
      ]
    );
  };

  return (
    <Modal
      visible={Boolean(doc)}
      animationType="fade"
      transparent={false}
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View
        style={[
          styles.root,
          { paddingTop: Math.max(insets.top, 16), paddingBottom: Math.max(insets.bottom, 14) },
        ]}
      >
        {/* Top Bar */}
        <View style={styles.topBar}>
          <TouchableOpacity onPress={onClose} style={styles.closeBtn} activeOpacity={0.85}>
            <Text style={styles.closeBtnText}>✕</Text>
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={styles.title} numberOfLines={1}>
              {meta.emoji} {doc.title}
            </Text>
            <Text style={styles.sub} numberOfLines={1}>
              {meta.label}
              {doc.expiryDate ? ` · Valid until ${doc.expiryDate}` : ''}
              {pages.length > 1 ? ` · Page ${safePageIdx + 1}/${pages.length}` : ''}
            </Text>
          </View>
          {onEdit && (
            <TouchableOpacity
              onPress={() => {
                onClose();
                onEdit(doc);
              }}
              style={styles.topPill}
            >
              <Text style={styles.topPillText}>Edit</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Reference / Notes Bar */}
        {(doc.referenceCode || doc.notes) && (
          <View style={styles.metaBar}>
            {doc.referenceCode ? (
              <TouchableOpacity onPress={handleCopyRef} style={styles.refPill} activeOpacity={0.82}>
                <Text style={styles.refText}>
                  Ref: {doc.referenceCode} {copied ? '✓ Copied' : '📋'}
                </Text>
              </TouchableOpacity>
            ) : null}
            {doc.notes ? (
              <Text style={styles.notesText} numberOfLines={2}>
                {doc.notes}
              </Text>
            ) : null}
          </View>
        )}

        {/* Pinch-Zoomable Document Stage */}
        <View
          style={styles.stage}
          onLayout={(e) => {
            const { width, height } = e.nativeEvent.layout;
            if (width > 0 && height > 0) setStageSize({ width, height });
          }}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
        >
          {currentUri ? (
            <Animated.View
              style={{
                width: stageSize.width,
                height: stageSize.height,
                alignItems: 'center',
                justifyContent: 'center',
                transform: [
                  { translateX: txAnim },
                  { translateY: tyAnim },
                  { scale: scaleAnim },
                ],
              }}
            >
              <Image
                source={{ uri: currentUri }}
                style={{ width: stageSize.width - 12, height: stageSize.height - 12 }}
                resizeMode="contain"
              />
            </Animated.View>
          ) : (
            <View style={styles.noPageBox}>
              <Text style={{ fontSize: 34 }}>{meta.emoji}</Text>
              <Text style={styles.noPageText}>Reference-only entry (no image attached)</Text>
            </View>
          )}

          {/* Floating Zoom Controls */}
          {currentUri && (
            <View style={styles.zoomOverlay}>
              <TouchableOpacity
                onPress={() => animateTo(scaleRef.current - 0.75, txRef.current, tyRef.current)}
                style={styles.zoomBtn}
              >
                <Text style={styles.zoomBtnText}>−</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => animateTo(1, 0, 0)} style={styles.zoomBtn}>
                <Text style={styles.zoomBtnText}>{zoomDisplay.toFixed(1)}x</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => animateTo(scaleRef.current + 0.75, txRef.current, tyRef.current)}
                style={styles.zoomBtn}
              >
                <Text style={styles.zoomBtnText}>+</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>

        {/* Multi-page Switcher */}
        {pages.length > 1 && (
          <View style={styles.pagerRow}>
            <TouchableOpacity
              onPress={() => setPageIdx((i) => Math.max(0, i - 1))}
              disabled={safePageIdx === 0}
              style={[styles.pagerBtn, safePageIdx === 0 && styles.pagerBtnDisabled]}
            >
              <Text style={styles.pagerBtnText}>◀ Prev</Text>
            </TouchableOpacity>
            <Text style={styles.pagerCount}>
              Page {safePageIdx + 1} of {pages.length}
            </Text>
            <TouchableOpacity
              onPress={() => setPageIdx((i) => Math.min(pages.length - 1, i + 1))}
              disabled={safePageIdx >= pages.length - 1}
              style={[styles.pagerBtn, safePageIdx >= pages.length - 1 && styles.pagerBtnDisabled]}
            >
              <Text style={styles.pagerBtnText}>Next ▶</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Bottom Actions */}
        <View style={styles.bottomBar}>
          {doc.tripId && onTogglePin && (
            <TouchableOpacity
              onPress={() => {
                Haptics.selectionAsync().catch(() => {});
                onTogglePin(doc);
              }}
              style={[styles.actionChip, doc.isPinned && styles.actionChipActive]}
            >
              <Text style={styles.actionChipText}>
                {doc.isPinned ? '📌 Pinned' : '📌 Pin Today'}
              </Text>
            </TouchableOpacity>
          )}
          {onToggleProtect && (
            <TouchableOpacity
              onPress={() => {
                Haptics.selectionAsync().catch(() => {});
                onToggleProtect(doc);
              }}
              style={[styles.actionChip, doc.isProtected && styles.actionChipLock]}
            >
              <Text style={styles.actionChipText}>
                {doc.isProtected ? '🔒 Protected' : '🔓 Lock'}
              </Text>
            </TouchableOpacity>
          )}
          {currentUri && (
            <TouchableOpacity onPress={handleShare} disabled={sharing} style={styles.actionChip}>
              <Text style={styles.actionChipText}>{sharing ? '…' : '📤 Share'}</Text>
            </TouchableOpacity>
          )}
          {onDelete && (
            <TouchableOpacity onPress={handleDeletePress} style={styles.actionChipDanger}>
              <Text style={styles.actionChipDangerText}>🗑️</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#090D16',
    paddingHorizontal: 14,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingBottom: 10,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
  title: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
  sub: { color: '#94A3B8', fontSize: 12, fontWeight: '600', marginTop: 2 },
  topPill: {
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  topPillText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  metaBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    paddingBottom: 8,
  },
  refPill: {
    backgroundColor: 'rgba(99,102,241,0.28)',
    borderWidth: 1,
    borderColor: 'rgba(129,140,248,0.55)',
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  refText: { color: '#E0E7FF', fontSize: 12, fontWeight: '800' },
  notesText: { color: '#CBD5E1', fontSize: 12, flexShrink: 1 },
  stage: {
    flex: 1,
    backgroundColor: '#0F172A',
    borderRadius: 16,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  noPageBox: {
    alignItems: 'center',
    gap: 8,
    padding: 24,
  },
  noPageText: { color: '#94A3B8', fontSize: 13, fontWeight: '600', textAlign: 'center' },
  zoomOverlay: {
    position: 'absolute',
    bottom: 10,
    right: 10,
    flexDirection: 'row',
    gap: 6,
    backgroundColor: 'rgba(9,13,22,0.78)',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  zoomBtn: { paddingHorizontal: 8, paddingVertical: 4 },
  zoomBtnText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  pagerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
  },
  pagerBtn: {
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  pagerBtnDisabled: { opacity: 0.35 },
  pagerBtnText: { color: '#FFFFFF', fontSize: 12.5, fontWeight: '800' },
  pagerCount: { color: '#CBD5E1', fontSize: 12.5, fontWeight: '700' },
  bottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 8,
    paddingTop: 10,
  },
  actionChip: {
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderRadius: 999,
    paddingHorizontal: 13,
    paddingVertical: 9,
  },
  actionChipActive: {
    backgroundColor: '#4F46E5',
  },
  actionChipLock: {
    backgroundColor: '#7C3AED',
  },
  actionChipText: { color: '#FFFFFF', fontSize: 12.5, fontWeight: '800' },
  actionChipDanger: {
    backgroundColor: 'rgba(244,63,94,0.22)',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  actionChipDangerText: { fontSize: 13 },
});
