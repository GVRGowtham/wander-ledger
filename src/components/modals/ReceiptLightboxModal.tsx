import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Dimensions,
  GestureResponderEvent,
  Image,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { shareLocalFileSafely } from '../../services/shareMediaService';

export interface ReceiptLightboxItem {
  title: string;
  date?: string;
  amountLabel?: string;
  receiptUri: string;
  receiptRawText?: string;
}

interface Props {
  item: ReceiptLightboxItem | null;
  onClose: () => void;
  /** Optional 1-tap rotate 90° CW & re-OCR handler (used in receipt scan previews). */
  onRotate90?: () => void | Promise<void>;
  /** True while image rotation or re-OCR is running for this receipt. */
  rotating?: boolean;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function guessImageMime(uri: string): { mimeType: string; uti: string } {
  const lower = uri.toLowerCase();
  if (lower.endsWith('.png')) return { mimeType: 'image/png', uti: 'public.png' };
  if (lower.endsWith('.webp')) return { mimeType: 'image/webp', uti: 'org.webmproject.webp' };
  return { mimeType: 'image/jpeg', uti: 'public.jpeg' };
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
 * Full-screen dark lightbox for inspecting uploaded receipts & bills in full resolution.
 * Uses direct multi-touch tracking (onTouchStart/Move/End) for reliable Android Fabric
 * 2-finger pinch-to-zoom, simultaneous 2-finger pan, double-tap zoom, 1-finger pan when zoomed,
 * one-handed +/- zoom controls, optional OCR text sheet, optional 90° rotate & re-scan, and 1-tap share.
 */
export const ReceiptLightboxModal: React.FC<Props> = ({
  item,
  onClose,
  onRotate90,
  rotating = false,
}) => {
  const insets = useSafeAreaInsets();
  const [stageSize, setStageSize] = useState(() => {
    const win = Dimensions.get('window');
    return { width: win.width, height: Math.max(320, win.height - 180) };
  });
  const [zoomDisplay, setZoomDisplay] = useState(1);
  const [showOcrText, setShowOcrText] = useState(false);
  const [sharing, setSharing] = useState(false);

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
    return {
      x: clamp(x, -maxX, maxX),
      y: clamp(y, -maxY, maxY),
    };
  };

  const animateTo = (nextScale: number, nextX: number, nextY: number) => {
    const clampedScale = clamp(nextScale, MIN_ZOOM, MAX_ZOOM);
    const clampedPos = clampPan(nextX, nextY, clampedScale);
    scaleRef.current = clampedScale;
    txRef.current = clampedPos.x;
    tyRef.current = clampedPos.y;
    setZoomDisplay(Math.round(clampedScale * 10) / 10);

    Animated.parallel([
      Animated.spring(scaleAnim, {
        toValue: clampedScale,
        useNativeDriver: true,
        friction: 8,
        tension: 90,
      }),
      Animated.spring(txAnim, {
        toValue: clampedPos.x,
        useNativeDriver: true,
        friction: 8,
        tension: 90,
      }),
      Animated.spring(tyAnim, {
        toValue: clampedPos.y,
        useNativeDriver: true,
        friction: 8,
        tension: 90,
      }),
    ]).start();
  };

  // Reset zoom/pan and OCR drawer whenever a new receipt opens or modal closes
  useEffect(() => {
    scaleRef.current = 1;
    txRef.current = 0;
    tyRef.current = 0;
    scaleAnim.setValue(1);
    txAnim.setValue(0);
    tyAnim.setValue(0);
    gestureRef.current.mode = 'none';
    gestureRef.current.hadMultiTouch = false;
    gestureRef.current.moved = false;
    setZoomDisplay(1);
    setShowOcrText(false);
    setSharing(false);
  }, [item?.receiptUri, Boolean(item), scaleAnim, txAnim, tyAnim]);

  const beginPinch = (
    t0: { pageX?: number; pageY?: number; locationX?: number; locationY?: number },
    t1: { pageX?: number; pageY?: number; locationX?: number; locationY?: number }
  ) => {
    const p0 = getTouchXY(t0);
    const p1 = getTouchXY(t1);
    const dist = Math.max(12, Math.hypot(p0.x - p1.x, p0.y - p1.y));
    gestureRef.current.mode = 'pinch';
    gestureRef.current.hadMultiTouch = true;
    gestureRef.current.moved = true;
    gestureRef.current.pinchStartDist = dist;
    gestureRef.current.pinchStartScale = scaleRef.current;
    gestureRef.current.pinchStartMidX = (p0.x + p1.x) / 2;
    gestureRef.current.pinchStartMidY = (p0.y + p1.y) / 2;
    gestureRef.current.pinchStartTx = txRef.current;
    gestureRef.current.pinchStartTy = tyRef.current;
  };

  const beginPan = (
    t0: { pageX?: number; pageY?: number; locationX?: number; locationY?: number },
    resetFlags: boolean
  ) => {
    const p0 = getTouchXY(t0);
    gestureRef.current.mode = 'pan';
    if (resetFlags) {
      gestureRef.current.hadMultiTouch = false;
      gestureRef.current.moved = false;
    }
    gestureRef.current.panStartX = p0.x;
    gestureRef.current.panStartY = p0.y;
    gestureRef.current.panOriginTx = txRef.current;
    gestureRef.current.panOriginTy = tyRef.current;
  };

  const handleTouchStart = (evt: GestureResponderEvent) => {
    const touches = evt.nativeEvent.touches;
    if (touches.length >= 2) {
      beginPinch(touches[0], touches[1]);
    } else if (touches.length === 1) {
      beginPan(touches[0], true);
    }
  };

  const handleTouchMove = (evt: GestureResponderEvent) => {
    const touches = evt.nativeEvent.touches;
    if (touches.length >= 2) {
      if (gestureRef.current.mode !== 'pinch') {
        beginPinch(touches[0], touches[1]);
        return;
      }
      const p0 = getTouchXY(touches[0]);
      const p1 = getTouchXY(touches[1]);
      const dist = Math.max(12, Math.hypot(p0.x - p1.x, p0.y - p1.y));
      const midX = (p0.x + p1.x) / 2;
      const midY = (p0.y + p1.y) / 2;

      const rawScale =
        gestureRef.current.pinchStartScale * (dist / gestureRef.current.pinchStartDist);
      const nextScale = clamp(rawScale, 0.9, MAX_ZOOM);
      scaleRef.current = nextScale;
      scaleAnim.setValue(nextScale);

      const dxMid = midX - gestureRef.current.pinchStartMidX;
      const dyMid = midY - gestureRef.current.pinchStartMidY;
      const clampedPos = clampPan(
        gestureRef.current.pinchStartTx + dxMid,
        gestureRef.current.pinchStartTy + dyMid,
        Math.max(1, nextScale)
      );
      txRef.current = clampedPos.x;
      tyRef.current = clampedPos.y;
      txAnim.setValue(clampedPos.x);
      tyAnim.setValue(clampedPos.y);
      return;
    }

    if (touches.length === 1) {
      if (gestureRef.current.mode !== 'pan') {
        // Transitioned from 2 fingers -> 1 finger: re-anchor cleanly without jumping
        beginPan(touches[0], false);
        return;
      }
      const p0 = getTouchXY(touches[0]);
      const dx = p0.x - gestureRef.current.panStartX;
      const dy = p0.y - gestureRef.current.panStartY;
      if (Math.hypot(dx, dy) > 5) {
        gestureRef.current.moved = true;
      }
      if (scaleRef.current > 1.02) {
        const next = clampPan(
          gestureRef.current.panOriginTx + dx,
          gestureRef.current.panOriginTy + dy,
          scaleRef.current
        );
        txRef.current = next.x;
        tyRef.current = next.y;
        txAnim.setValue(next.x);
        tyAnim.setValue(next.y);
      }
    }
  };

  const handleTouchEnd = (evt: GestureResponderEvent) => {
    const remaining = evt.nativeEvent.touches;
    if (remaining.length >= 2) {
      beginPinch(remaining[0], remaining[1]);
      return;
    }
    if (remaining.length === 1) {
      beginPan(remaining[0], false);
      setZoomDisplay(Math.round(clamp(scaleRef.current, MIN_ZOOM, MAX_ZOOM) * 10) / 10);
      return;
    }

    // All fingers lifted
    const hadMulti = gestureRef.current.hadMultiTouch;
    const moved = gestureRef.current.moved;
    gestureRef.current.mode = 'none';
    gestureRef.current.hadMultiTouch = false;

    if (hadMulti) {
      if (scaleRef.current < 1.08) {
        animateTo(1, 0, 0);
      } else {
        const clamped = clampPan(txRef.current, tyRef.current, scaleRef.current);
        animateTo(scaleRef.current, clamped.x, clamped.y);
      }
      return;
    }

    // Single tap / double-tap toggle (1x <-> 2.4x)
    if (!moved) {
      const now = Date.now();
      if (now - gestureRef.current.lastTapAt < 280) {
        gestureRef.current.lastTapAt = 0;
        if (scaleRef.current > 1.15) {
          animateTo(1, 0, 0);
        } else {
          animateTo(2.4, 0, 0);
        }
      } else {
        gestureRef.current.lastTapAt = now;
      }
    } else {
      setZoomDisplay(Math.round(clamp(scaleRef.current, MIN_ZOOM, MAX_ZOOM) * 10) / 10);
    }
  };

  const handleShareReceipt = async () => {
    if (!item?.receiptUri || sharing) return;
    setSharing(true);
    try {
      const { mimeType, uti } = guessImageMime(item.receiptUri);
      const ok = await shareLocalFileSafely({
        fileUri: item.receiptUri,
        mimeType,
        uti,
        title: `${item.title} — Receipt`,
      });
      if (!ok) {
        Alert.alert('Unable to Share', 'Could not open the share sheet for this receipt.');
      }
    } finally {
      setSharing(false);
    }
  };

  const stepZoom = (delta: number) => {
    const next = clamp(Math.round((scaleRef.current + delta) * 10) / 10, MIN_ZOOM, MAX_ZOOM);
    if (next <= 1.05) {
      animateTo(1, 0, 0);
    } else {
      animateTo(next, txRef.current, tyRef.current);
    }
  };

  if (!item) return null;

  const isZoomed = zoomDisplay > 1.05;
  const subParts = [item.date, item.amountLabel].filter(Boolean).join(' • ');

  return (
    <Modal
      visible={Boolean(item)}
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        {/* Safe-area Top Bar */}
        <View style={[styles.topBar, { paddingTop: Math.max(insets.top, 20) + 8 }]}>
          <View style={{ flex: 1 }}>
            <Text style={styles.title} numberOfLines={1}>
              🧾 {item.title}
            </Text>
            {subParts ? (
              <Text style={styles.subtitle} numberOfLines={1}>
                {subParts}
              </Text>
            ) : null}
          </View>
          <TouchableOpacity
            onPress={onClose}
            style={styles.closeBtn}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            activeOpacity={0.8}
            accessibilityLabel="Close full bill view"
          >
            <Text style={styles.closeX}>✕</Text>
          </TouchableOpacity>
        </View>

        {/* Full-screen Zoomable & Pannable Stage */}
        <View
          collapsable={false}
          style={styles.stage}
          onLayout={(e) => {
            const { width, height } = e.nativeEvent.layout;
            if (width > 0 && height > 0) {
              setStageSize({ width, height });
            }
          }}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
        >
          <Animated.View
            pointerEvents="none"
            style={[
              styles.imageWrap,
              {
                width: stageSize.width,
                height: stageSize.height,
                transform: [
                  { translateX: txAnim },
                  { translateY: tyAnim },
                  { scale: scaleAnim },
                ],
              },
            ]}
          >
            <Image
              key={item.receiptUri}
              source={{ uri: item.receiptUri }}
              style={styles.fullImage}
              resizeMode="contain"
            />
          </Animated.View>

          {!isZoomed && !showOcrText && !onRotate90 && (
            <View pointerEvents="none" style={styles.hintPill}>
              <Text style={styles.hintText}>Pinch or double-tap to zoom</Text>
            </View>
          )}
        </View>

        {/* Optional 1-tap Rotate 90° & Re-scan bar for sideways gallery/shared receipts */}
        {onRotate90 && !showOcrText ? (
          <View style={styles.rotateBar}>
            <TouchableOpacity
              onPress={() => {
                if (!rotating) onRotate90();
              }}
              disabled={rotating}
              style={[styles.rotateBtn, rotating && styles.rotateBtnBusy]}
              activeOpacity={0.85}
              accessibilityLabel="Rotate receipt 90 degrees and re-scan"
            >
              {rotating ? (
                <>
                  <ActivityIndicator size="small" color="#FDBA74" />
                  <Text style={styles.rotateBtnText}>Rotating &amp; re-scanning…</Text>
                </>
              ) : (
                <Text style={styles.rotateBtnText}>↻ Rotate 90° &amp; Re-scan</Text>
              )}
            </TouchableOpacity>
          </View>
        ) : null}

        {/* Optional Collapsible OCR Text Overlay */}
        {showOcrText && item.receiptRawText ? (
          <View style={styles.ocrPanel}>
            <View style={styles.ocrPanelHead}>
              <Text style={styles.ocrPanelTitle}>📝 Scanned Bill Text</Text>
              <TouchableOpacity onPress={() => setShowOcrText(false)} hitSlop={8}>
                <Text style={styles.ocrPanelClose}>Hide</Text>
              </TouchableOpacity>
            </View>
            <ScrollView style={styles.ocrScroll} showsVerticalScrollIndicator>
              <Text style={styles.ocrText} selectable>
                {item.receiptRawText}
              </Text>
            </ScrollView>
          </View>
        ) : null}

        {/* Safe-area Bottom Controls */}
        <View style={[styles.bottomBar, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
          <View style={styles.zoomGroup}>
            <TouchableOpacity
              onPress={() => stepZoom(-0.75)}
              disabled={zoomDisplay <= MIN_ZOOM}
              style={[styles.ctrlBtn, zoomDisplay <= MIN_ZOOM && styles.ctrlBtnDisabled]}
              activeOpacity={0.8}
              accessibilityLabel="Zoom out"
            >
              <Text style={styles.ctrlBtnText}>−</Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => (isZoomed ? animateTo(1, 0, 0) : animateTo(2.4, 0, 0))}
              style={styles.zoomReadout}
              activeOpacity={0.8}
              accessibilityLabel="Toggle zoom"
            >
              <Text style={styles.zoomReadoutText}>
                {isZoomed ? `${zoomDisplay.toFixed(1)}× · Reset` : '1.0×'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => stepZoom(0.75)}
              disabled={zoomDisplay >= MAX_ZOOM}
              style={[styles.ctrlBtn, zoomDisplay >= MAX_ZOOM && styles.ctrlBtnDisabled]}
              activeOpacity={0.8}
              accessibilityLabel="Zoom in"
            >
              <Text style={styles.ctrlBtnText}>+</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.actionGroup}>
            {item.receiptRawText ? (
              <TouchableOpacity
                onPress={() => setShowOcrText((prev) => !prev)}
                style={[styles.pillBtn, showOcrText && styles.pillBtnActive]}
                activeOpacity={0.8}
              >
                <Text style={styles.pillBtnText}>📝 Text</Text>
              </TouchableOpacity>
            ) : null}

            <TouchableOpacity
              onPress={handleShareReceipt}
              disabled={sharing}
              style={styles.shareBtn}
              activeOpacity={0.85}
            >
              {sharing ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.shareBtnText}>📤 Share</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(8, 11, 20, 0.97)',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255, 255, 255, 0.12)',
  },
  title: {
    fontSize: 16,
    fontWeight: '900',
    color: '#F8FAFC',
  },
  subtitle: {
    fontSize: 12,
    fontWeight: '600',
    color: '#94A3B8',
    marginTop: 2,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
  },
  closeX: {
    fontSize: 16,
    fontWeight: '900',
    color: '#F8FAFC',
  },
  stage: {
    flex: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  imageWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 10,
  },
  fullImage: {
    width: '100%',
    height: '100%',
  },
  hintPill: {
    position: 'absolute',
    bottom: 12,
    backgroundColor: 'rgba(15, 23, 42, 0.78)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 99,
  },
  hintText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#CBD5E1',
  },
  rotateBar: {
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 16,
  },
  rotateBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(249, 115, 22, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(251, 146, 60, 0.45)',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 99,
  },
  rotateBtnBusy: {
    opacity: 0.8,
  },
  rotateBtnText: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#FED7AA',
  },
  ocrPanel: {
    maxHeight: 200,
    marginHorizontal: 14,
    marginBottom: 8,
    backgroundColor: 'rgba(15, 23, 42, 0.94)',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.25)',
    padding: 12,
    gap: 8,
  },
  ocrPanelHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  ocrPanelTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: '#E2E8F0',
  },
  ocrPanelClose: {
    fontSize: 12,
    fontWeight: '800',
    color: '#818CF8',
  },
  ocrScroll: {
    maxHeight: 145,
  },
  ocrText: {
    fontFamily: 'monospace',
    fontSize: 11,
    lineHeight: 16,
    color: '#CBD5E1',
  },
  bottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255, 255, 255, 0.12)',
  },
  zoomGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  ctrlBtn: {
    width: 34,
    height: 34,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctrlBtnDisabled: {
    opacity: 0.35,
  },
  ctrlBtnText: {
    fontSize: 18,
    fontWeight: '900',
    color: '#F8FAFC',
    lineHeight: 20,
  },
  zoomReadout: {
    paddingHorizontal: 10,
    height: 34,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoomReadoutText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#E2E8F0',
  },
  actionGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  pillBtn: {
    paddingHorizontal: 12,
    height: 36,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillBtnActive: {
    backgroundColor: '#312E81',
    borderColor: '#818CF8',
  },
  pillBtnText: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#F8FAFC',
  },
  shareBtn: {
    paddingHorizontal: 14,
    height: 36,
    borderRadius: 12,
    backgroundColor: '#F97316',
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 82,
  },
  shareBtnText: {
    fontSize: 12.5,
    fontWeight: '900',
    color: '#FFFFFF',
  },
});
