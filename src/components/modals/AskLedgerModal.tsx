import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Dimensions,
  Keyboard,
  Modal,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Platform,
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
import { useApp } from '../../context/AppContext';
import { useTheme, useThemedStyles } from '../../context/ThemeContext';
import { useKeyboardHeight } from '../../hooks/useKeyboardHeight';
import {
  EMPTY_CONVERSATION_CONTEXT,
  LedgerConversationContext,
  RecentChatTurn,
} from '../../services/ledgerChatTypes';
import {
  buildSuggestedQuestions,
  executeLedgerQueryPlan,
  LedgerAnswer,
  LedgerQueryDataset,
  mergeQueryPlans,
  parseDeterministicQueryPlan,
  shouldUseNanoNlu,
} from '../../services/ledgerQueryEngine';
import {
  DEFAULT_UNAVAILABLE_CAPABILITIES,
  deleteOnDeviceAiSessionCache,
  generateConversationalReplyWithOnDeviceAi,
  getOnDeviceAiCapabilities,
  LocalAiAvailability,
  NativeChatContent,
  NativeGenAiCapabilities,
  planLedgerQueryWithOnDeviceAi,
  runLedgerNativeAgentTurn,
} from '../../services/localAiService';
import {
  formatMoney,
  getCategoryMeta,
  ThemeColors,
  ThemeShadows,
} from '../../theme/tokens';
import { DistanceUnit } from '../../types/models';
import {
  ReceiptLightboxItem,
  ReceiptLightboxModal,
} from './ReceiptLightboxModal';

interface Props {
  visible: boolean;
  onClose: () => void;
  /** Optional initial query passed from the Trips Hub search bar. */
  initialQuery?: string;
  /** When opened inside a Trip, scopes answers to that trip by default (toggleable to All Trips). */
  scopedTripId?: string;
  /** Optional callback to jump straight into a matched trip. */
  onOpenTrip?: (tripId: string) => void;
}

interface ChatMessageItem {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: number;
  answer?: LedgerAnswer;
  deterministicReply?: string;
  aiReply?: string | null;
  aiReplyLoading?: boolean;
  planning?: boolean;
  revealChars?: number;
  revealDone?: boolean;
  resolvedBy?: 'nano_tools' | 'nano_nlu' | 'deterministic';
  toolsUsed?: string[];
  followUpChips?: string[];
  appliedFilterTags?: string[];
}

interface SessionBucket {
  messages: ChatMessageItem[];
  context: LedgerConversationContext;
  nativeContents: NativeChatContent[];
  nativeSessionId: string;
}

const makeNativeSessionId = (key: string) =>
  `wl_chat_${key}_${Date.now().toString(36)}`;

// In-memory session store: keeps chat alive while the app stays open, resets on cold restart.
const sessionChatStore = new Map<string, SessionBucket>();

export const AskLedgerModal: React.FC<Props> = ({
  visible,
  onClose,
  initialQuery = '',
  scopedTripId,
  onOpenTrip,
}) => {
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();
  const styles = useThemedStyles(createStyles);
  const keyboardHeight = useKeyboardHeight();
  const catMeta = getCategoryMeta(isDark);

  const {
    profile,
    trips,
    allExpenses,
    allFlights,
    allTransports,
    allStops,
    allStays,
    allMemories,
    fxRates,
    fxSnapshots,
  } = useApp();

  const homeCurrency = (profile?.homeCurrency || 'USD').toUpperCase();
  const distanceUnit: DistanceUnit = profile?.distanceUnit ?? 'km';

  const [scopeToTrip, setScopeToTrip] = useState(Boolean(scopedTripId));
  const sessionKey = scopeToTrip && scopedTripId ? scopedTripId : 'global';

  const [inputText, setInputText] = useState('');
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [convContext, setConvContext] = useState<LedgerConversationContext>(
    EMPTY_CONVERSATION_CONTEXT
  );
  const [nativeContents, setNativeContents] = useState<NativeChatContent[]>([]);
  const [nativeSessionId, setNativeSessionId] = useState<string>(() =>
    makeNativeSessionId(sessionKey)
  );
  const [aiCaps, setAiCaps] = useState<NativeGenAiCapabilities>(
    DEFAULT_UNAVAILABLE_CAPABILITIES
  );
  const aiStatus: LocalAiAvailability = aiCaps.status;
  const [autoNarrate, setAutoNarrate] = useState(true);
  const [expandedBillsByMsg, setExpandedBillsByMsg] = useState<Record<string, boolean>>({});
  const [lightboxItem, setLightboxItem] = useState<ReceiptLightboxItem | null>(null);
  const [showJumpDown, setShowJumpDown] = useState(false);

  // Android edge-to-edge keyboard clearance measurement (prevents both clipping & double-padding)
  const [rootHeight, setRootHeight] = useState<number>(() => Dimensions.get('window').height);
  const [closedRootHeight, setClosedRootHeight] = useState<number>(0);

  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const activeReqIdRef = useRef(0);
  const consumedInitialRef = useRef<string>('');
  const userScrolledRef = useRef(false);
  const pendingAnchorMsgIdRef = useRef<string | null>(null);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typewriterTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const scopedTrip = useMemo(
    () => (scopedTripId ? trips.find((t) => t.id === scopedTripId) : undefined),
    [scopedTripId, trips]
  );

  const dataset: LedgerQueryDataset = useMemo(
    () => ({
      trips,
      expenses: allExpenses,
      flights: allFlights,
      transports: allTransports,
      stops: allStops,
      stays: allStays,
      memories: allMemories,
      fxRates,
      fxSnapshots,
      homeCurrency,
      distanceUnit,
    }),
    [
      trips,
      allExpenses,
      allFlights,
      allTransports,
      allStops,
      allStays,
      allMemories,
      fxRates,
      fxSnapshots,
      homeCurrency,
      distanceUnit,
    ]
  );

  const suggestions = useMemo(
    () => buildSuggestedQuestions(dataset, scopeToTrip ? scopedTripId : undefined),
    [dataset, scopeToTrip, scopedTripId]
  );

  const stopTypewriter = useCallback(() => {
    if (typewriterTimerRef.current) {
      clearInterval(typewriterTimerRef.current);
      typewriterTimerRef.current = null;
    }
  }, []);

  const startTypewriterReveal = useCallback(
    (msgId: string, fullText: string) => {
      stopTypewriter();
      const totalLen = fullText.length;
      if (totalLen === 0) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === msgId ? { ...m, revealChars: 0, revealDone: true } : m
          )
        );
        return;
      }
      // Advance smoothly by ~2-3 words every 22ms (~300-480ms total feel, like Gemini app)
      const step = Math.max(8, Math.ceil(totalLen / 18));
      let cursor = 0;
      typewriterTimerRef.current = setInterval(() => {
        cursor = Math.min(totalLen, cursor + step);
        // Snap cleanly to next space when close so words don't split awkwardly
        if (cursor < totalLen) {
          const nextSpace = fullText.indexOf(' ', cursor);
          if (nextSpace !== -1 && nextSpace - cursor <= 8) {
            cursor = nextSpace + 1;
          }
        }
        const done = cursor >= totalLen;
        setMessages((prev) =>
          prev.map((m) =>
            m.id === msgId
              ? { ...m, revealChars: cursor, revealDone: done }
              : m
          )
        );
        if (done) {
          stopTypewriter();
        }
      }, 22);
    },
    [stopTypewriter]
  );

  const cancelPendingAutoScroll = useCallback(() => {
    pendingAnchorMsgIdRef.current = null;
    if (scrollTimerRef.current) {
      clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = null;
    }
  }, []);

  const handleScrollBeginDrag = useCallback(() => {
    userScrolledRef.current = true;
    cancelPendingAutoScroll();
  }, [cancelPendingAutoScroll]);

  const handleScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
      const distFromBottom =
        contentSize.height - (contentOffset.y + layoutMeasurement.height);
      const isFarUp = distFromBottom > 220;
      setShowJumpDown((prev) => (prev === isFarUp ? prev : isFarUp));
    },
    []
  );

  const handleJumpToBottom = useCallback(() => {
    cancelPendingAutoScroll();
    userScrolledRef.current = false;
    scrollRef.current?.scrollToEnd({ animated: true });
    setShowJumpDown(false);
  }, [cancelPendingAutoScroll]);

  useEffect(() => {
    return () => {
      cancelPendingAutoScroll();
      stopTypewriter();
    };
  }, [cancelPendingAutoScroll, stopTypewriter]);

  // Load session bucket whenever modal opens or scope switches
  useEffect(() => {
    if (!visible) return;
    stopTypewriter();
    const saved = sessionChatStore.get(sessionKey);
    if (saved) {
      // Ensure any previously saved messages render fully revealed
      setMessages(
        saved.messages.map((m) =>
          m.role === 'assistant' && !m.planning
            ? { ...m, revealDone: true }
            : m
        )
      );
      setConvContext(saved.context);
      setNativeContents(saved.nativeContents);
      setNativeSessionId(saved.nativeSessionId);
    } else {
      setMessages([]);
      setConvContext(EMPTY_CONVERSATION_CONTEXT);
      setNativeContents([]);
      setNativeSessionId(makeNativeSessionId(sessionKey));
    }
    setShowJumpDown(false);
  }, [visible, sessionKey, stopTypewriter]);

  // Persist session bucket in memory on change
  useEffect(() => {
    if (!visible) return;
    sessionChatStore.set(sessionKey, {
      messages,
      context: convContext,
      nativeContents,
      nativeSessionId,
    });
  }, [visible, sessionKey, messages, convContext, nativeContents, nativeSessionId]);

  // Probe Gemini Nano readiness & runtime capabilities (Nano 4 native tool calling, caching)
  useEffect(() => {
    if (!visible) {
      consumedInitialRef.current = '';
      cancelPendingAutoScroll();
      stopTypewriter();
      return;
    }
    setScopeToTrip(Boolean(scopedTripId));
    let cancelled = false;
    getOnDeviceAiCapabilities()
      .then((caps) => {
        if (!cancelled) setAiCaps(caps);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [visible, scopedTripId, cancelPendingAutoScroll, stopTypewriter]);

  const sendMessage = useCallback(
    async (
      rawText: string,
      opts?: { fromChip?: boolean; forceScopeTripId?: string }
    ) => {
      const clean = rawText.trim();
      if (!clean) return;

      Haptics.selectionAsync().catch(() => {});
      Keyboard.dismiss();
      setInputText('');
      cancelPendingAutoScroll();
      stopTypewriter();
      userScrolledRef.current = false;

      const reqId = ++activeReqIdRef.current;
      const effectiveScopedTripId =
        opts?.forceScopeTripId !== undefined
          ? opts.forceScopeTripId || undefined
          : scopeToTrip
          ? scopedTripId
          : undefined;

      const userMsgId = `u_${Date.now()}_${reqId}`;
      const assistantMsgId = `a_${Date.now()}_${reqId}`;
      pendingAnchorMsgIdRef.current = userMsgId;

      const recentTurns: RecentChatTurn[] = messages.slice(-5).map((m) => ({
        role: m.role,
        text:
          m.role === 'user'
            ? m.text
            : m.aiReply || m.deterministicReply || m.answer?.headline || m.text,
      }));

      const deterministicPlan = parseDeterministicQueryPlan(
        clean,
        dataset,
        convContext,
        effectiveScopedTripId
      );

      const willUseAi = aiStatus === 'available' && autoNarrate;
      const useNanoNlu =
        willUseAi &&
        !opts?.fromChip &&
        shouldUseNanoNlu(clean, deterministicPlan, convContext);

      const userBubble: ChatMessageItem = {
        id: userMsgId,
        role: 'user',
        text: clean,
        timestamp: Date.now(),
      };

      // Instant deterministic path when Gemini Nano Auto mode is OFF or unavailable
      if (!willUseAi) {
        const exec = executeLedgerQueryPlan(deterministicPlan, dataset, clean);
        setConvContext(exec.nextContext);

        const assistantBubble: ChatMessageItem = {
          id: assistantMsgId,
          role: 'assistant',
          text: exec.deterministicReply,
          timestamp: Date.now(),
          answer: exec.answer,
          deterministicReply: exec.deterministicReply,
          aiReply: null,
          aiReplyLoading: false,
          planning: false,
          revealChars: exec.deterministicReply.length,
          revealDone: true,
          resolvedBy: 'deterministic',
          followUpChips: exec.followUpChips,
          appliedFilterTags: exec.appliedFilterTags,
        };

        setMessages((prev) => [
          ...prev.map((m) =>
            m.role === 'assistant' ? { ...m, revealDone: true } : m
          ),
          userBubble,
          assistantBubble,
        ]);
        return;
      }

      // Gemini-style AI-Native flow:
      // 1) Show ONLY a clean "Thinking..." bubble (zero premature card spoilers!)
      const thinkingBubble: ChatMessageItem = {
        id: assistantMsgId,
        role: 'assistant',
        text: '',
        timestamp: Date.now(),
        planning: true,
        aiReplyLoading: true,
        revealChars: 0,
        revealDone: false,
      };
      setMessages((prev) => [
        ...prev.map((m) =>
          m.role === 'assistant' ? { ...m, revealDone: true } : m
        ),
        userBubble,
        thinkingBubble,
      ]);

      // 2) Tier 1 — Native Multi-Turn Function Calling (Gemini Nano 4+ with Feature.FUNCTION_CALLING)
      if (aiCaps.supportsFunctionCalling && !opts?.fromChip) {
        let nativeTurn = null;
        try {
          nativeTurn = await runLedgerNativeAgentTurn({
            userMessage: clean,
            history: nativeContents,
            sessionId: nativeSessionId,
            dataset,
            prevContext: convContext,
            scopedTripId: effectiveScopedTripId,
          });
        } catch {
          nativeTurn = null;
        }
        if (activeReqIdRef.current !== reqId) return;

        if (nativeTurn) {
          setConvContext(nativeTurn.nextContext);
          setNativeContents(nativeTurn.nextNativeContents);
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? {
                    ...m,
                    text: nativeTurn.deterministicReply,
                    answer: nativeTurn.answer,
                    deterministicReply: nativeTurn.deterministicReply,
                    aiReply: nativeTurn.reply,
                    planning: false,
                    aiReplyLoading: false,
                    revealChars: 0,
                    revealDone: false,
                    resolvedBy: 'nano_tools',
                    toolsUsed: nativeTurn.toolsUsed,
                    followUpChips: nativeTurn.followUpChips,
                    appliedFilterTags: nativeTurn.appliedFilterTags,
                  }
                : m
            )
          );
          startTypewriterReveal(assistantMsgId, nativeTurn.reply);
          return;
        }
      }

      // 3) Tier 2 — Deterministic Fast-Path / Optional Nano NLU -> Exact Execution -> Grounded Nano Narration
      let nanoPlan = null;
      if (useNanoNlu) {
        try {
          nanoPlan = await planLedgerQueryWithOnDeviceAi(
            clean,
            dataset,
            convContext,
            recentTurns,
            effectiveScopedTripId
          );
        } catch {
          nanoPlan = null;
        }
        if (activeReqIdRef.current !== reqId) return;
      }

      const finalPlan = mergeQueryPlans(deterministicPlan, nanoPlan);

      const exec = executeLedgerQueryPlan(finalPlan, dataset, clean);
      setConvContext(exec.nextContext);

      let reply: string | null = null;
      if (exec.answer.kind !== 'empty') {
        try {
          reply = await generateConversationalReplyWithOnDeviceAi(
            clean,
            exec.answer,
            recentTurns
          );
        } catch {
          reply = null;
        }
        if (activeReqIdRef.current !== reqId) return;
      }

      const displayReplyText = reply || exec.deterministicReply;
      // Keep native multi-turn history roughly synced when chips/Tier-2 run on a Nano 4 device
      if (aiCaps.supportsFunctionCalling) {
        setNativeContents((prev) => [
          ...prev.slice(-10),
          { role: 'user', parts: [{ type: 'text', text: clean }] },
          { role: 'model', parts: [{ type: 'text', text: displayReplyText }] },
        ]);
      }

      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantMsgId
            ? {
                ...m,
                text: exec.deterministicReply,
                answer: exec.answer,
                deterministicReply: exec.deterministicReply,
                aiReply: reply,
                planning: false,
                aiReplyLoading: false,
                revealChars: 0,
                revealDone: false,
                resolvedBy: nanoPlan ? 'nano_nlu' : 'deterministic',
                followUpChips: exec.followUpChips,
                appliedFilterTags: exec.appliedFilterTags,
              }
            : m
        )
      );

      // 5) Smooth Gemini-style typewriter reveal -> attachment & follow-up chips appear seamlessly right after!
      startTypewriterReveal(assistantMsgId, displayReplyText);
    },
    [
      aiCaps.supportsFunctionCalling,
      aiStatus,
      autoNarrate,
      cancelPendingAutoScroll,
      convContext,
      dataset,
      messages,
      nativeContents,
      nativeSessionId,
      scopeToTrip,
      scopedTripId,
      startTypewriterReveal,
      stopTypewriter,
    ]
  );

  // Trigger initialQuery automatically when handed off from Trips Hub search bar
  useEffect(() => {
    if (!visible) return;
    const cleanInit = initialQuery.trim();
    if (cleanInit && consumedInitialRef.current !== cleanInit) {
      consumedInitialRef.current = cleanInit;
      const timer = setTimeout(() => {
        sendMessage(cleanInit, {
          forceScopeTripId: scopedTripId ?? '',
        });
      }, 120);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [visible, initialQuery, scopedTripId, sendMessage]);

  const handleManualNarrate = async (msg: ChatMessageItem) => {
    if (!msg.answer || msg.aiReplyLoading) return;
    Haptics.selectionAsync().catch(() => {});
    setMessages((prev) =>
      prev.map((m) => (m.id === msg.id ? { ...m, aiReplyLoading: true } : m))
    );
    const idx = messages.findIndex((m) => m.id === msg.id);
    const userPrompt =
      idx > 0 && messages[idx - 1]?.role === 'user'
        ? messages[idx - 1].text
        : msg.answer.headline;
    const recent = messages.slice(Math.max(0, idx - 5), idx).map((m) => ({
      role: m.role,
      text:
        m.role === 'user'
          ? m.text
          : m.aiReply || m.deterministicReply || m.answer?.headline || m.text,
    }));
    const reply = await generateConversationalReplyWithOnDeviceAi(
      userPrompt,
      msg.answer,
      recent
    );
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msg.id
          ? {
              ...m,
              aiReply: reply,
              aiReplyLoading: false,
              revealChars: 0,
              revealDone: !reply,
            }
          : m
      )
    );
    if (reply) {
      startTypewriterReveal(msg.id, reply);
    }
  };

  const handleResetChat = () => {
    activeReqIdRef.current += 1;
    stopTypewriter();
    cancelPendingAutoScroll();
    if (nativeSessionId) {
      deleteOnDeviceAiSessionCache(nativeSessionId).catch(() => {});
    }
    setMessages([]);
    setConvContext(EMPTY_CONVERSATION_CONTEXT);
    setNativeContents([]);
    setNativeSessionId(makeNativeSessionId(sessionKey));
    setExpandedBillsByMsg({});
    setShowJumpDown(false);
    sessionChatStore.delete(sessionKey);
    Haptics.selectionAsync().catch(() => {});
  };

  if (!visible) return null;

  // Compute exact keyboard clearance for Android edge-to-edge <Modal> (prevents Gboard overlap & double-padding)
  const navBarSafe = Math.max(insets.bottom, 14);
  const baselineHeight = closedRootHeight > 0 ? closedRootHeight : rootHeight;
  const osKeyboardShrink =
    keyboardHeight > 0 ? Math.max(0, baselineHeight - rootHeight) : 0;
  const androidExtra =
    Platform.OS === 'android' ? Math.max(insets.bottom, 28) + 14 : 10;
  const effectiveBottomPad =
    keyboardHeight > 0
      ? Math.max(0, keyboardHeight - osKeyboardShrink) + androidExtra
      : navBarSafe;

  const latestAssistantId = [...messages]
    .reverse()
    .find((m) => m.role === 'assistant')?.id;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <View
        onLayout={(e) => {
          const h = e.nativeEvent.layout.height;
          if (h > 0) {
            setRootHeight(h);
            if (keyboardHeight === 0) {
              setClosedRootHeight(h);
            }
          }
        }}
        style={[
          styles.root,
          {
            paddingTop: Math.max(insets.top, 14) + 6,
            paddingBottom: effectiveBottomPad,
          },
        ]}
      >
        {/* Top Header */}
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text style={styles.headerTitle}>✨ Ask My Ledger</Text>
            <Text style={styles.headerSub} numberOfLines={1}>
              {aiStatus === 'available'
                ? aiCaps.supportsFunctionCalling
                  ? `⚡ ${aiCaps.modelName || 'Gemini Nano 4'} · Native multi-turn tools`
                  : `⚡ ${aiCaps.modelName || 'Gemini Nano'} + exact trip data · 100% offline`
                : '⚡ Smart offline chat & receipt search · 100% private'}
            </Text>
          </View>

          <View style={styles.headerActions}>
            {aiStatus === 'available' && (
              <TouchableOpacity
                onPress={() => {
                  setAutoNarrate((v) => !v);
                  Haptics.selectionAsync().catch(() => {});
                }}
                style={[
                  styles.headerPill,
                  autoNarrate && styles.headerPillActive,
                ]}
                activeOpacity={0.82}
              >
                <Text
                  style={[
                    styles.headerPillText,
                    autoNarrate && styles.headerPillTextActive,
                  ]}
                >
                  {autoNarrate ? '✨ Auto' : '✨ Manual'}
                </Text>
              </TouchableOpacity>
            )}
            {messages.length > 0 && (
              <TouchableOpacity
                onPress={handleResetChat}
                style={styles.headerPill}
                activeOpacity={0.82}
              >
                <Text style={styles.headerPillText}>🧹 New</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              onPress={onClose}
              style={styles.closeBtn}
              hitSlop={10}
              activeOpacity={0.8}
            >
              <Text style={styles.closeBtnText}>✕</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Optional Scope Toggle (when opened from inside a specific trip) */}
        {scopedTrip && (
          <View style={styles.scopeRow}>
            <TouchableOpacity
              onPress={() => {
                setScopeToTrip(true);
                Haptics.selectionAsync().catch(() => {});
              }}
              style={[styles.scopeChip, scopeToTrip && styles.scopeChipActive]}
              activeOpacity={0.85}
            >
              <Text
                style={[
                  styles.scopeChipText,
                  scopeToTrip && styles.scopeChipTextActive,
                ]}
                numberOfLines={1}
              >
                📍 {scopedTrip.title}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => {
                setScopeToTrip(false);
                Haptics.selectionAsync().catch(() => {});
              }}
              style={[styles.scopeChip, !scopeToTrip && styles.scopeChipActive]}
              activeOpacity={0.85}
            >
              <Text
                style={[
                  styles.scopeChipText,
                  !scopeToTrip && styles.scopeChipTextActive,
                ]}
              >
                🌍 All Trips ({trips.length})
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Chat Thread */}
        <ScrollView
          ref={scrollRef}
          style={{ flex: 1 }}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          nestedScrollEnabled
          onScrollBeginDrag={handleScrollBeginDrag}
          onScroll={handleScroll}
          scrollEventThrottle={32}
          showsVerticalScrollIndicator={false}
        >
          {messages.length === 0 ? (
            <View style={styles.emptyWrap}>
              <View style={styles.welcomeCard}>
                <Text style={styles.welcomeEmoji}>🧭</Text>
                <Text style={styles.welcomeTitle}>
                  Chat With Your Travel Ledger
                </Text>
                <Text style={styles.welcomeBody}>
                  Ask anything naturally — countries visited, trip spends with hotels,
                  budget checks, exclusions (&ldquo;without stay&rdquo;), peak days,
                  flights, dishes on receipts, or follow-up questions — 100% offline.
                </Text>
              </View>

              {suggestions.length > 0 && (
                <View style={styles.suggestionsWrap}>
                  <Text style={styles.sectionMicro}>TRY ASKING</Text>
                  <View style={styles.chipsWrap}>
                    {suggestions.map((q) => (
                      <TouchableOpacity
                        key={q}
                        onPress={() => sendMessage(q, { fromChip: true })}
                        style={styles.suggestionChip}
                        activeOpacity={0.82}
                      >
                        <Text style={styles.suggestionChipText}>{q}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              )}
            </View>
          ) : (
            <View style={styles.threadStack}>
              {messages.map((msg) => {
                if (msg.role === 'user') {
                  return (
                    <View
                      key={msg.id}
                      style={styles.userRow}
                      onLayout={(e) => {
                        if (
                          pendingAnchorMsgIdRef.current === msg.id &&
                          !userScrolledRef.current
                        ) {
                          const targetY = Math.max(0, e.nativeEvent.layout.y - 8);
                          pendingAnchorMsgIdRef.current = null;
                          if (scrollTimerRef.current) {
                            clearTimeout(scrollTimerRef.current);
                          }
                          scrollTimerRef.current = setTimeout(() => {
                            scrollTimerRef.current = null;
                            if (!userScrolledRef.current) {
                              scrollRef.current?.scrollTo({
                                y: targetY,
                                animated: true,
                              });
                            }
                          }, 60);
                        }
                      }}
                    >
                      <LinearGradient
                        colors={['#F97316', '#F43F5E']}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 1 }}
                        style={styles.userBubble}
                      >
                        <Text style={styles.userBubbleText}>{msg.text}</Text>
                      </LinearGradient>
                    </View>
                  );
                }

                const answer = msg.answer;
                const mode = answer?.displayMode ?? 'text_only';
                const maxCatAmt =
                  answer && answer.categoryBreakdown.length > 0
                    ? Math.max(1, answer.categoryBreakdown[0].amountHome)
                    : 1;
                const maxDayAmt =
                  answer?.dayBreakdown && answer.dayBreakdown.length > 0
                    ? Math.max(1, answer.dayBreakdown[0].amountHome)
                    : 1;
                const billsExpanded = Boolean(expandedBillsByMsg[msg.id]);

                const renderBillRow = (hit: LedgerAnswer['matchedExpenses'][number]) => {
                  const m = catMeta[hit.expense.category];
                  const hasPhoto = Boolean(hit.expense.receiptUri);
                  return (
                    <TouchableOpacity
                      key={hit.expense.id}
                      disabled={!hasPhoto && !onOpenTrip}
                      onPress={() => {
                        if (hasPhoto && hit.expense.receiptUri) {
                          setLightboxItem({
                            title: hit.expense.merchant,
                            date: hit.expense.expenseDate,
                            amountLabel: formatMoney(
                              hit.expense.localAmount,
                              hit.expense.localCurrency
                            ),
                            receiptUri: hit.expense.receiptUri,
                            receiptRawText: hit.expense.receiptRawText,
                          });
                        } else if (onOpenTrip) {
                          onClose();
                          onOpenTrip(hit.expense.tripId);
                        }
                      }}
                      style={styles.hitRow}
                      activeOpacity={0.82}
                    >
                      <View style={[styles.hitIconBox, { backgroundColor: m.bg }]}>
                        <Text style={styles.hitIcon}>{m.emoji}</Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.hitTitle} numberOfLines={1}>
                          {hit.expense.merchant}
                        </Text>
                        <Text style={styles.hitSub} numberOfLines={1}>
                          {hit.expense.expenseDate} · {hit.tripTitle}
                          {hasPhoto ? ' · 🔍 Receipt' : ''}
                        </Text>
                        {hit.ocrSnippet ? (
                          <View style={styles.ocrChip}>
                            <Text style={styles.ocrChipText} numberOfLines={1}>
                              🧾 &ldquo;{hit.ocrSnippet}&rdquo;
                            </Text>
                          </View>
                        ) : null}
                      </View>
                      <Text style={styles.hitAmount}>
                        {formatMoney(
                          hit.expense.localAmount,
                          hit.expense.localCurrency
                        )}
                      </Text>
                    </TouchableOpacity>
                  );
                };

                const isThinking = Boolean(msg.planning || msg.aiReplyLoading);
                const isRevealed = !isThinking && msg.revealDone !== false;
                const fullReply = msg.aiReply || msg.deterministicReply || msg.text || '';
                const isTyping = !isThinking && !isRevealed;
                const visibleReply = isTyping
                  ? fullReply.slice(0, msg.revealChars ?? 0)
                  : fullReply;

                return (
                  <View key={msg.id} style={styles.assistantCol}>
                    <View style={styles.assistantBubble}>
                      {/* Transparent Active Filter Tags (revealed once response starts; emoji split for crisp Android width) */}
                      {!isThinking &&
                        msg.appliedFilterTags &&
                        msg.appliedFilterTags.length > 0 && (
                          <View style={styles.filterTagsRow}>
                            {msg.appliedFilterTags.map((tag) => {
                              const sp = tag.indexOf(' ');
                              const icon = sp > 0 ? tag.slice(0, sp) : '';
                              const label = sp > 0 ? tag.slice(sp + 1) : tag;
                              return (
                                <View key={tag} style={styles.filterTag}>
                                  {icon ? (
                                    <Text style={styles.filterTagIcon}>{icon}</Text>
                                  ) : null}
                                  <Text
                                    style={styles.filterTagText}
                                    numberOfLines={1}
                                  >
                                    {label}
                                  </Text>
                                </View>
                              );
                            })}
                          </View>
                        )}

                      {/* Chat-First Conversational Reply (Thinking -> Smooth Typewriter Reveal) */}
                      {isThinking ? (
                        <View style={styles.thinkingRow}>
                          <ActivityIndicator size="small" color={colors.indigo} />
                          <Text style={styles.thinkingText}>✨ Thinking…</Text>
                        </View>
                      ) : (
                        <View style={styles.replyBlock}>
                          {msg.aiReply ? (
                            <View style={{ gap: 5 }}>
                              <Text style={styles.aiReplyText}>
                                {visibleReply}
                                {isTyping ? (
                                  <Text style={styles.typingCursor}> ▍</Text>
                                ) : null}
                              </Text>
                              {isRevealed && (
                                <Text style={styles.aiMicroBadge}>
                                  {msg.resolvedBy === 'nano_tools'
                                    ? `✨ ${aiCaps.modelName || 'Gemini Nano 4'} · Native Tools${msg.toolsUsed && msg.toolsUsed.length > 0 ? ` (${Array.from(new Set(msg.toolsUsed)).join(', ')})` : ''}`
                                    : '✨ Gemini Nano · Offline'}
                                </Text>
                              )}
                            </View>
                          ) : (
                            <View style={styles.fallbackReplyRow}>
                              <Text style={[styles.aiReplyText, { flex: 1 }]}>
                                {visibleReply}
                                {isTyping ? (
                                  <Text style={styles.typingCursor}> ▍</Text>
                                ) : null}
                              </Text>
                              {isRevealed &&
                                aiStatus === 'available' &&
                                answer &&
                                answer.kind !== 'empty' && (
                                  <TouchableOpacity
                                    onPress={() => handleManualNarrate(msg)}
                                    style={styles.askNanoMiniBtn}
                                    activeOpacity={0.82}
                                  >
                                    <Text style={styles.askNanoMiniText}>
                                      ✨ Nano
                                    </Text>
                                  </TouchableOpacity>
                                )}
                            </View>
                          )}
                        </View>
                      )}

                      {/* Relevant-only visual attachment appears smoothly AFTER reply finishes typing */}
                      {isRevealed && answer ? (
                        <>
                          {/* MODE 1: GEOGRAPHY CHIPS ONLY (zero spend/stays clutter!) */}
                      {answer &&
                        mode === 'geo_chips' &&
                        answer.matchedCountries &&
                        answer.matchedCountries.length > 0 && (
                          <View style={styles.geoAttachment}>
                            <View style={styles.geoChipsWrap}>
                              {answer.matchedCountries.map((c) => (
                                <View key={c.code} style={styles.geoChip}>
                                  <Text style={styles.geoChipText}>
                                    {c.flag} {c.country}
                                  </Text>
                                </View>
                              ))}
                            </View>
                            {answer.matchedTransitHubs &&
                              answer.matchedTransitHubs.length > 0 && (
                                <Text style={styles.geoTransitNote}>
                                  ✈️ Transit:{' '}
                                  {answer.matchedTransitHubs
                                    .map((h) => `${h.flag} ${h.country} (${h.iata})`)
                                    .join(' · ')}
                                </Text>
                              )}
                          </View>
                        )}

                      {/* MODE 2: TEXT-ONLY OPTIONAL TRIP JUMP PILLS */}
                      {answer &&
                        mode === 'text_only' &&
                        answer.kind !== 'empty' &&
                        onOpenTrip &&
                        answer.matchedTrips.length > 0 && (
                          <View style={styles.tripLinksRow}>
                            {answer.matchedTrips.slice(0, 3).map((t) => (
                              <TouchableOpacity
                                key={t.id}
                                onPress={() => {
                                  onClose();
                                  onOpenTrip(t.id);
                                }}
                                style={styles.tripLinkPill}
                                activeOpacity={0.82}
                              >
                                <Text style={styles.tripLinkText} numberOfLines={1}>
                                  {t.flagEmoji || '📍'} Open {t.title} ↗
                                </Text>
                              </TouchableOpacity>
                            ))}
                          </View>
                        )}

                      {/* MODE 3: MATCHED ITEMS ONLY (stays / flights / receipts / memories) */}
                      {answer && mode === 'matched_items' && (
                        <View style={styles.evidenceWrap}>
                          {answer.matchedStays.length > 0 && (
                            <View style={styles.subBlockFirst}>
                              <Text style={styles.sectionMicro}>
                                STAYS ({answer.matchedStays.length})
                              </Text>
                              {answer.matchedStays
                                .slice(0, 6)
                                .map(({ stay, tripTitle, homeCost }) => (
                                  <TouchableOpacity
                                    key={stay.id}
                                    onPress={() => {
                                      if (onOpenTrip) {
                                        onClose();
                                        onOpenTrip(stay.tripId);
                                      }
                                    }}
                                    style={styles.hitRow}
                                    activeOpacity={0.82}
                                  >
                                    <View
                                      style={[
                                        styles.hitIconBox,
                                        { backgroundColor: colors.indigoSoft },
                                      ]}
                                    >
                                      <Text style={styles.hitIcon}>🏨</Text>
                                    </View>
                                    <View style={{ flex: 1 }}>
                                      <Text style={styles.hitTitle} numberOfLines={1}>
                                        {stay.name}
                                      </Text>
                                      <Text style={styles.hitSub} numberOfLines={1}>
                                        {stay.checkIn} → {stay.checkOut} ({stay.nights}n) ·{' '}
                                        {tripTitle}
                                      </Text>
                                    </View>
                                    {homeCost > 0 && (
                                      <Text style={styles.hitAmount}>
                                        {formatMoney(homeCost, homeCurrency)}
                                      </Text>
                                    )}
                                  </TouchableOpacity>
                                ))}
                            </View>
                          )}

                          {answer.matchedExpenses.length > 0 && (
                            <View
                              style={
                                answer.matchedStays.length > 0
                                  ? styles.subBlock
                                  : styles.subBlockFirst
                              }
                            >
                              <Text style={styles.sectionMicro}>
                                MATCHING BILLS ({answer.matchedExpenses.length})
                              </Text>
                              {(billsExpanded
                                ? answer.matchedExpenses
                                : answer.matchedExpenses.slice(0, 5)
                              ).map(renderBillRow)}
                              {answer.matchedExpenses.length > 5 && (
                                <TouchableOpacity
                                  onPress={() =>
                                    setExpandedBillsByMsg((prev) => ({
                                      ...prev,
                                      [msg.id]: !prev[msg.id],
                                    }))
                                  }
                                  style={styles.expandBtn}
                                  activeOpacity={0.8}
                                >
                                  <Text style={styles.expandBtnText}>
                                    {billsExpanded
                                      ? 'Show fewer bills'
                                      : `+ Show all ${answer.matchedExpenses.length} bills`}
                                  </Text>
                                </TouchableOpacity>
                              )}
                            </View>
                          )}

                          {answer.matchedFlights.length > 0 && (
                            <View style={styles.subBlockFirst}>
                              <Text style={styles.sectionMicro}>
                                FLIGHTS ({answer.matchedFlights.length})
                              </Text>
                              {answer.matchedFlights
                                .slice(0, 6)
                                .map(({ flight, tripTitle }) => (
                                  <TouchableOpacity
                                    key={flight.id}
                                    onPress={() => {
                                      if (onOpenTrip) {
                                        onClose();
                                        onOpenTrip(flight.tripId);
                                      }
                                    }}
                                    style={styles.hitRow}
                                    activeOpacity={0.82}
                                  >
                                    <View
                                      style={[
                                        styles.hitIconBox,
                                        { backgroundColor: colors.skySoft },
                                      ]}
                                    >
                                      <Text style={styles.hitIcon}>✈️</Text>
                                    </View>
                                    <View style={{ flex: 1 }}>
                                      <Text style={styles.hitTitle} numberOfLines={1}>
                                        {flight.originIata} → {flight.destIata} ·{' '}
                                        {flight.airlineName} {flight.flightNumber}
                                      </Text>
                                      <Text style={styles.hitSub} numberOfLines={1}>
                                        {flight.departureTime.slice(0, 10)} · {tripTitle}
                                      </Text>
                                    </View>
                                  </TouchableOpacity>
                                ))}
                            </View>
                          )}

                          {answer.matchedMemories.length > 0 && (
                            <View style={styles.subBlockFirst}>
                              <Text style={styles.sectionMicro}>
                                MEMORIES ({answer.matchedMemories.length})
                              </Text>
                              {answer.matchedMemories
                                .slice(0, 5)
                                .map(({ memory, tripTitle }) => (
                                  <TouchableOpacity
                                    key={memory.id}
                                    onPress={() => {
                                      if (onOpenTrip) {
                                        onClose();
                                        onOpenTrip(memory.tripId);
                                      }
                                    }}
                                    style={styles.hitRow}
                                    activeOpacity={0.82}
                                  >
                                    <View
                                      style={[
                                        styles.hitIconBox,
                                        { backgroundColor: colors.amberSoft },
                                      ]}
                                    >
                                      <Text style={styles.hitIcon}>📸</Text>
                                    </View>
                                    <View style={{ flex: 1 }}>
                                      <Text style={styles.hitTitle} numberOfLines={1}>
                                        {memory.title}
                                      </Text>
                                      <Text style={styles.hitSub} numberOfLines={2}>
                                        {memory.capturedAt.slice(0, 10)} · {tripTitle}
                                        {memory.note ? ` · ${memory.note}` : ''}
                                      </Text>
                                    </View>
                                  </TouchableOpacity>
                                ))}
                            </View>
                          )}
                        </View>
                      )}

                      {/* MODE 4: COMPACT SPEND / BUDGET / COMPARISON CARD (bills collapsed by default!) */}
                      {answer && mode === 'compact_spend' && (
                        <View style={styles.evidenceWrap}>
                          <View style={styles.evidenceHeader}>
                            <Text style={styles.answerHeadline}>
                              {answer.headline}
                            </Text>
                            <Text style={styles.answerSubline}>
                              {answer.subline}
                            </Text>
                          </View>

                          {answer.metrics.length > 0 && (
                            <View style={styles.metricsRow}>
                              {answer.metrics.map((m) => (
                                <View key={m.label} style={styles.metricPill}>
                                  <Text style={styles.metricLabel}>{m.label}</Text>
                                  <Text style={styles.metricValue}>{m.value}</Text>
                                </View>
                              ))}
                            </View>
                          )}

                          {answer.comparison && answer.comparison.length >= 2 && (
                            <View style={styles.compareRow}>
                              {answer.comparison.map((c) => (
                                <TouchableOpacity
                                  key={c.trip.id}
                                  onPress={() => {
                                    if (onOpenTrip) {
                                      onClose();
                                      onOpenTrip(c.trip.id);
                                    }
                                  }}
                                  style={styles.compareCard}
                                  activeOpacity={0.85}
                                >
                                  <Text style={styles.compareFlag}>
                                    {c.trip.flagEmoji || '🌍'}
                                  </Text>
                                  <Text style={styles.compareTitle} numberOfLines={1}>
                                    {c.trip.title}
                                  </Text>
                                  <Text style={styles.compareTotal}>
                                    {formatMoney(c.totalSpentHome, homeCurrency)}
                                  </Text>
                                  <Text style={styles.compareMeta}>
                                    {c.days} {c.days === 1 ? 'day' : 'days'} ·{' '}
                                    {c.expenseCount}{' '}
                                    {c.expenseCount === 1 ? 'item' : 'items'}
                                  </Text>
                                  {c.topCategory && (
                                    <Text style={styles.compareMeta} numberOfLines={1}>
                                      Top: {catMeta[c.topCategory.category].emoji}{' '}
                                      {catMeta[c.topCategory.category].label}
                                    </Text>
                                  )}
                                </TouchableOpacity>
                              ))}
                            </View>
                          )}

                          {answer.dayBreakdown && answer.dayBreakdown.length > 1 && (
                            <View style={styles.subBlock}>
                              <Text style={styles.sectionMicro}>SPEND BY DAY</Text>
                              {answer.dayBreakdown.slice(0, 5).map((d) => {
                                const pct = Math.max(
                                  8,
                                  Math.round((d.amountHome / maxDayAmt) * 100)
                                );
                                return (
                                  <View key={d.date} style={styles.catBarRow}>
                                    <View style={styles.catBarTop}>
                                      <Text style={styles.catBarLabel}>
                                        📅 {d.date}{' '}
                                        <Text style={styles.catBarCount}>
                                          ({d.count})
                                        </Text>
                                      </Text>
                                      <Text style={styles.catBarAmt}>
                                        {formatMoney(d.amountHome, homeCurrency)}
                                      </Text>
                                    </View>
                                    <View style={styles.catTrack}>
                                      <View
                                        style={[
                                          styles.catFill,
                                          {
                                            width: `${pct}%`,
                                            backgroundColor: colors.coral,
                                          },
                                        ]}
                                      />
                                    </View>
                                  </View>
                                );
                              })}
                            </View>
                          )}

                          {answer.categoryBreakdown.length > 1 && (
                            <View style={styles.subBlock}>
                              <Text style={styles.sectionMicro}>
                                CATEGORY BREAKDOWN
                              </Text>
                              {answer.categoryBreakdown.slice(0, 5).map((b) => {
                                const m = catMeta[b.category];
                                const pct = Math.max(
                                  8,
                                  Math.round((b.amountHome / maxCatAmt) * 100)
                                );
                                return (
                                  <View key={b.category} style={styles.catBarRow}>
                                    <View style={styles.catBarTop}>
                                      <Text style={styles.catBarLabel}>
                                        {m.emoji} {m.label}{' '}
                                        <Text style={styles.catBarCount}>
                                          ({b.count})
                                        </Text>
                                      </Text>
                                      <Text style={styles.catBarAmt}>
                                        {formatMoney(b.amountHome, homeCurrency)}
                                      </Text>
                                    </View>
                                    <View style={styles.catTrack}>
                                      <View
                                        style={[
                                          styles.catFill,
                                          { width: `${pct}%`, backgroundColor: m.color },
                                        ]}
                                      />
                                    </View>
                                  </View>
                                );
                              })}
                            </View>
                          )}

                          {/* Progressive disclosure: keep stays + bills collapsed until tapped so bubbles stay clean */}
                          {(answer.matchedExpenses.length > 0 ||
                            answer.matchedStays.length > 0) && (
                            <View style={styles.subBlock}>
                              <TouchableOpacity
                                onPress={() =>
                                  setExpandedBillsByMsg((prev) => ({
                                    ...prev,
                                    [msg.id]: !prev[msg.id],
                                  }))
                                }
                                style={styles.expandBtn}
                                activeOpacity={0.8}
                              >
                                <Text style={styles.expandBtnText}>
                                  {billsExpanded
                                    ? '▲ Hide itemized entries'
                                    : `🧾 View itemized (${[
                                        answer.matchedStays.length > 0
                                          ? `${answer.matchedStays.length} ${answer.matchedStays.length === 1 ? 'stay' : 'stays'}`
                                          : '',
                                        answer.matchedExpenses.length > 0
                                          ? `${answer.matchedExpenses.length} ${answer.matchedExpenses.length === 1 ? 'bill' : 'bills'}`
                                          : '',
                                      ]
                                        .filter(Boolean)
                                        .join(', ')})`}
                                </Text>
                              </TouchableOpacity>

                              {billsExpanded && (
                                <View style={{ gap: 4, marginTop: 4 }}>
                                  {answer.matchedStays
                                    .slice(0, 5)
                                    .map(({ stay, tripTitle, homeCost }) => (
                                      <TouchableOpacity
                                        key={stay.id}
                                        onPress={() => {
                                          if (onOpenTrip) {
                                            onClose();
                                            onOpenTrip(stay.tripId);
                                          }
                                        }}
                                        style={styles.hitRow}
                                        activeOpacity={0.82}
                                      >
                                        <View
                                          style={[
                                            styles.hitIconBox,
                                            { backgroundColor: colors.indigoSoft },
                                          ]}
                                        >
                                          <Text style={styles.hitIcon}>🏨</Text>
                                        </View>
                                        <View style={{ flex: 1 }}>
                                          <Text
                                            style={styles.hitTitle}
                                            numberOfLines={1}
                                          >
                                            {stay.name}
                                          </Text>
                                          <Text style={styles.hitSub} numberOfLines={1}>
                                            {stay.checkIn} → {stay.checkOut} ({stay.nights}n)
                                            {' · '}
                                            {tripTitle}
                                          </Text>
                                        </View>
                                        {homeCost > 0 && (
                                          <Text style={styles.hitAmount}>
                                            {formatMoney(homeCost, homeCurrency)}
                                          </Text>
                                        )}
                                      </TouchableOpacity>
                                    ))}
                                  {answer.matchedExpenses.map(renderBillRow)}
                                </View>
                              )}
                            </View>
                          )}
                        </View>
                      )}
                        </>
                      ) : null}
                    </View>

                    {/* Dynamic Follow-Up Chips below the latest assistant bubble (revealed once reply finishes typing) */}
                    {msg.id === latestAssistantId &&
                      isRevealed &&
                      msg.followUpChips &&
                      msg.followUpChips.length > 0 && (
                        <View style={styles.followUpRow}>
                          {msg.followUpChips.map((chip) => (
                            <TouchableOpacity
                              key={chip}
                              onPress={() => sendMessage(chip, { fromChip: true })}
                              style={styles.followUpChip}
                              activeOpacity={0.82}
                            >
                              <Text style={styles.followUpChipText}>↪ {chip}</Text>
                            </TouchableOpacity>
                          ))}
                        </View>
                      )}
                  </View>
                );
              })}
            </View>
          )}
        </ScrollView>

        {/* Optional floating Jump-to-Latest pill when scrolled up */}
        {showJumpDown && messages.length > 0 && (
          <View style={styles.jumpDownWrap} pointerEvents="box-none">
            <TouchableOpacity
              onPress={handleJumpToBottom}
              style={styles.jumpDownBtn}
              activeOpacity={0.85}
            >
              <Text style={styles.jumpDownText}>↓ Latest</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Pinned Bottom Chat Composer */}
        <View style={styles.composerBar}>
          <View style={styles.inputRow}>
            <TextInput
              ref={inputRef}
              value={inputText}
              onChangeText={setInputText}
              placeholder={
                messages.length > 0
                  ? 'Ask a follow-up (e.g. "exclude hotel", "per day?")…'
                  : 'Ask anything about your trips or bills…'
              }
              placeholderTextColor={colors.inkSoft}
              style={styles.input}
              returnKeyType="send"
              onSubmitEditing={() => sendMessage(inputText)}
            />
            <TouchableOpacity
              onPress={() => sendMessage(inputText)}
              disabled={!inputText.trim()}
              activeOpacity={0.85}
            >
              <LinearGradient
                colors={
                  inputText.trim()
                    ? ['#F97316', '#F43F5E']
                    : [colors.surfaceMuted, colors.surfaceMuted]
                }
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={styles.sendBtn}
              >
                <Text
                  style={[
                    styles.sendBtnText,
                    !inputText.trim() && { color: colors.inkSoft },
                  ]}
                >
                  ↑
                </Text>
              </LinearGradient>
            </TouchableOpacity>
          </View>
        </View>

        {/* Full-screen Pinch-Zoom Receipt Lightbox */}
        <ReceiptLightboxModal
          item={lightboxItem}
          onClose={() => setLightboxItem(null)}
        />
      </View>
    </Modal>
  );
};

const createStyles = (COLORS: ThemeColors, SHADOWS: ThemeShadows, isDark: boolean) =>
  StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: COLORS.canvas,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: 18,
      paddingBottom: 10,
    },
    headerTitle: {
      fontSize: 20,
      fontWeight: '900',
      color: COLORS.ink,
      letterSpacing: -0.3,
    },
    headerSub: {
      fontSize: 11.5,
      fontWeight: '600',
      color: COLORS.inkMuted,
      marginTop: 2,
    },
    headerActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
    },
    headerPill: {
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 99,
      backgroundColor: COLORS.card,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    headerPillActive: {
      backgroundColor: COLORS.indigoSoft,
      borderColor: COLORS.indigoBorder,
    },
    headerPillText: {
      fontSize: 11.5,
      fontWeight: '800',
      color: COLORS.inkMuted,
    },
    headerPillTextActive: {
      color: COLORS.indigo,
    },
    closeBtn: {
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: COLORS.surfaceMuted,
      borderWidth: 1,
      borderColor: COLORS.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    closeBtnText: {
      fontSize: 14,
      fontWeight: '800',
      color: COLORS.ink,
    },
    scopeRow: {
      flexDirection: 'row',
      gap: 8,
      paddingHorizontal: 18,
      marginBottom: 10,
    },
    scopeChip: {
      flexShrink: 1,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 99,
      backgroundColor: COLORS.card,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    scopeChipActive: {
      backgroundColor: COLORS.coralSoft,
      borderColor: COLORS.coralBorder,
    },
    scopeChipText: {
      fontSize: 12,
      fontWeight: '700',
      color: COLORS.inkMuted,
    },
    scopeChipTextActive: {
      color: COLORS.coralDark,
      fontWeight: '800',
    },
    scrollContent: {
      paddingHorizontal: 16,
      paddingTop: 6,
      paddingBottom: 18,
      flexGrow: 1,
    },
    emptyWrap: {
      gap: 16,
      paddingTop: 6,
    },
    welcomeCard: {
      backgroundColor: COLORS.card,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: COLORS.borderSoft,
      padding: 20,
      alignItems: 'center',
      gap: 8,
      ...SHADOWS.card,
    },
    welcomeEmoji: { fontSize: 34 },
    welcomeTitle: {
      fontSize: 16,
      fontWeight: '900',
      color: COLORS.ink,
      textAlign: 'center',
    },
    welcomeBody: {
      fontSize: 13,
      color: COLORS.inkMuted,
      textAlign: 'center',
      lineHeight: 19,
    },
    suggestionsWrap: {
      gap: 8,
    },
    sectionMicro: {
      fontSize: 10.5,
      fontWeight: '800',
      color: COLORS.inkSoft,
      letterSpacing: 0.7,
    },
    chipsWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    suggestionChip: {
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 14,
      backgroundColor: COLORS.card,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    suggestionChipText: {
      fontSize: 12.5,
      fontWeight: '700',
      color: COLORS.ink,
    },
    threadStack: {
      gap: 14,
    },
    userRow: {
      alignItems: 'flex-end',
    },
    userBubble: {
      maxWidth: '84%',
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 18,
      borderBottomRightRadius: 6,
    },
    userBubbleText: {
      fontSize: 14,
      fontWeight: '700',
      color: '#FFFFFF',
      lineHeight: 19,
    },
    assistantCol: {
      alignItems: 'flex-start',
      gap: 8,
    },
    assistantBubble: {
      width: '100%',
      backgroundColor: COLORS.card,
      borderRadius: 20,
      borderTopLeftRadius: 6,
      borderWidth: 1,
      borderColor: COLORS.borderSoft,
      padding: 14,
      gap: 11,
      ...SHADOWS.card,
    },
    filterTagsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },
    filterTag: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 99,
      backgroundColor: COLORS.surfaceMuted,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    filterTagIcon: {
      fontSize: 10.5,
      includeFontPadding: false,
    },
    filterTagText: {
      fontSize: 11,
      fontWeight: '700',
      color: COLORS.inkMuted,
      includeFontPadding: false,
    },
    thinkingRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingVertical: 4,
    },
    thinkingText: {
      fontSize: 13.5,
      fontWeight: '700',
      color: COLORS.indigo,
    },
    replyBlock: {
      gap: 4,
    },
    aiReplyText: {
      fontSize: 14,
      fontWeight: '600',
      color: COLORS.ink,
      lineHeight: 21,
    },
    typingCursor: {
      color: COLORS.indigo,
      fontWeight: '900',
    },
    aiMicroBadge: {
      fontSize: 10.5,
      fontWeight: '800',
      color: COLORS.indigo,
    },
    fallbackReplyRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 8,
    },
    askNanoMiniBtn: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 99,
      backgroundColor: COLORS.indigoSoft,
      borderWidth: 1,
      borderColor: COLORS.indigoBorder,
    },
    askNanoMiniText: {
      fontSize: 11,
      fontWeight: '800',
      color: COLORS.indigo,
    },
    geoAttachment: {
      gap: 7,
      paddingTop: 2,
    },
    geoChipsWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 7,
    },
    geoChip: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 99,
      backgroundColor: COLORS.canvas,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    geoChipText: {
      fontSize: 12,
      fontWeight: '800',
      color: COLORS.ink,
    },
    geoTransitNote: {
      fontSize: 11.5,
      fontWeight: '600',
      color: COLORS.inkMuted,
    },
    tripLinksRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 7,
      paddingTop: 2,
    },
    tripLinkPill: {
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 10,
      backgroundColor: COLORS.canvas,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    tripLinkText: {
      fontSize: 11.5,
      fontWeight: '800',
      color: COLORS.ink,
    },
    evidenceWrap: {
      backgroundColor: COLORS.canvas,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: COLORS.borderSoft,
      padding: 12,
      gap: 10,
    },
    evidenceHeader: {
      gap: 2,
    },
    answerHeadline: {
      fontSize: 19,
      fontWeight: '900',
      color: COLORS.ink,
      letterSpacing: -0.3,
    },
    answerSubline: {
      fontSize: 12,
      fontWeight: '600',
      color: COLORS.inkMuted,
      lineHeight: 17,
    },
    metricsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 7,
    },
    metricPill: {
      backgroundColor: COLORS.card,
      borderRadius: 11,
      borderWidth: 1,
      borderColor: COLORS.borderSoft,
      paddingHorizontal: 10,
      paddingVertical: 7,
      minWidth: 82,
    },
    metricLabel: {
      fontSize: 9.5,
      fontWeight: '800',
      color: COLORS.inkSoft,
      textTransform: 'uppercase',
      letterSpacing: 0.4,
    },
    metricValue: {
      fontSize: 13.5,
      fontWeight: '900',
      color: COLORS.ink,
      marginTop: 1,
    },
    compareRow: {
      flexDirection: 'row',
      gap: 8,
    },
    compareCard: {
      flex: 1,
      backgroundColor: COLORS.card,
      borderRadius: 13,
      borderWidth: 1,
      borderColor: COLORS.borderSoft,
      padding: 10,
      gap: 3,
    },
    compareFlag: { fontSize: 18 },
    compareTitle: {
      fontSize: 12.5,
      fontWeight: '900',
      color: COLORS.ink,
    },
    compareTotal: {
      fontSize: 16,
      fontWeight: '900',
      color: COLORS.coralDark,
      marginTop: 1,
    },
    compareMeta: {
      fontSize: 11,
      fontWeight: '600',
      color: COLORS.inkMuted,
    },
    subBlockFirst: {
      gap: 6,
    },
    subBlock: {
      gap: 7,
      paddingTop: 8,
      borderTopWidth: 1,
      borderTopColor: COLORS.borderSoft,
    },
    catBarRow: { gap: 4 },
    catBarTop: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    catBarLabel: { fontSize: 12, fontWeight: '800', color: COLORS.ink },
    catBarCount: { fontWeight: '600', color: COLORS.inkSoft },
    catBarAmt: { fontSize: 12, fontWeight: '900', color: COLORS.ink },
    catTrack: {
      height: 6,
      borderRadius: 99,
      backgroundColor: COLORS.surfaceMuted,
      overflow: 'hidden',
    },
    catFill: {
      height: '100%',
      borderRadius: 99,
    },
    hitRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 9,
      paddingVertical: 5,
    },
    hitIconBox: {
      width: 32,
      height: 32,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
    },
    hitIcon: { fontSize: 15 },
    hitTitle: {
      fontSize: 12.5,
      fontWeight: '800',
      color: COLORS.ink,
    },
    hitSub: {
      fontSize: 11,
      color: COLORS.inkMuted,
      marginTop: 1,
    },
    hitAmount: {
      fontSize: 12.5,
      fontWeight: '900',
      color: COLORS.ink,
    },
    ocrChip: {
      marginTop: 3,
      alignSelf: 'flex-start',
      backgroundColor: isDark ? 'rgba(245, 158, 11, 0.14)' : '#FFFBEB',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(245, 158, 11, 0.35)' : '#FDE68A',
      borderRadius: 7,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    ocrChipText: {
      fontSize: 10.5,
      fontWeight: '700',
      color: isDark ? '#FCD34D' : '#92400E',
    },
    expandBtn: {
      alignSelf: 'flex-start',
      paddingHorizontal: 11,
      paddingVertical: 6,
      borderRadius: 99,
      backgroundColor: COLORS.card,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    expandBtnText: {
      fontSize: 11.5,
      fontWeight: '800',
      color: COLORS.indigo,
    },
    followUpRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 7,
      paddingLeft: 4,
    },
    followUpChip: {
      paddingHorizontal: 11,
      paddingVertical: 7,
      borderRadius: 99,
      backgroundColor: COLORS.indigoSoft,
      borderWidth: 1,
      borderColor: COLORS.indigoBorder,
    },
    followUpChipText: {
      fontSize: 12,
      fontWeight: '800',
      color: COLORS.indigo,
    },
    jumpDownWrap: {
      alignItems: 'center',
      paddingBottom: 6,
    },
    jumpDownBtn: {
      paddingHorizontal: 13,
      paddingVertical: 6,
      borderRadius: 99,
      backgroundColor: COLORS.card,
      borderWidth: 1,
      borderColor: COLORS.border,
      ...SHADOWS.card,
    },
    jumpDownText: {
      fontSize: 11.5,
      fontWeight: '800',
      color: COLORS.ink,
    },
    composerBar: {
      paddingHorizontal: 14,
      paddingTop: 8,
      borderTopWidth: 1,
      borderTopColor: COLORS.borderSoft,
      backgroundColor: COLORS.canvas,
    },
    inputRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: COLORS.card,
      borderRadius: 24,
      borderWidth: 1.5,
      borderColor: COLORS.border,
      paddingLeft: 16,
      paddingRight: 6,
      paddingVertical: 6,
      ...SHADOWS.card,
    },
    input: {
      flex: 1,
      fontSize: 14,
      fontWeight: '600',
      color: COLORS.ink,
      paddingVertical: 6,
    },
    sendBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: 'center',
      justifyContent: 'center',
    },
    sendBtnText: {
      fontSize: 18,
      fontWeight: '900',
      color: '#FFFFFF',
      marginTop: -1,
    },
  });
