import React, { useEffect, useMemo, useRef, useState } from 'react';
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
import { BarcodeScanningResult, CameraView, useCameraPermissions } from 'expo-camera';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { DatePickerField } from '../components/forms/DatePickerField';
import { PaymentMethodPicker } from '../components/forms/PaymentMethodPicker';
import { PlaceAddressHelper } from '../components/forms/PlaceAddressHelper';
import { BottomSheetModal } from '../components/layout/BottomSheetModal';
import { BulkBillReviewView } from '../components/scanner/BulkBillReviewView';
import { useApp } from '../context/AppContext';
import { useTheme, useThemedStyles } from '../context/ThemeContext';
import { useKeyboardHeight } from '../hooks/useKeyboardHeight';
import {
  calculateDistanceMiles,
  estimateFlightDurationMinutes,
  formatDuration,
  inferDestinationVibe,
  lookupAirline,
  lookupAirport,
} from '../db/airportsData';
import { generateId } from '../db/database';
import { extractDocumentWithAi } from '../services/aiDocumentExtractor';
import { parseIataBcbp } from '../services/bcbpParser';
import {
  applyOcrToBulkDraft,
  BulkBillDraft,
  createQueuedBulkDraft,
  isDraftReadyToSave,
  MAX_BULK_BILLS,
  pickBestTripForBatch,
  reconcileBatchDrafts,
} from '../services/bulkReceiptScanner';
import {
  cropPhotoToViewfinderFrame,
  getDocumentMaskFrame,
  rotateImage90Clockwise,
} from '../services/cameraCropUtils';
import {
  copySharedImagesToTempCache,
  PickedImageWithMeta,
  pickMultipleDocumentImagesWithMeta,
  pickPdfOrImageFile,
  renderPdfPagesToJpegs,
  runMultiImageOcrAndSave,
} from '../services/documentImportService';
import { CurrencySuggestionsBar } from '../components/forms/CurrencyField';
import { detectPaymentMethodFromText } from '../services/paymentMethods';
import {
  resolveSmartScanCurrency,
  resolveTripCurrencies,
} from '../services/currencyDirectory';
import { enrichFlightDetails, FlightEnrichmentResult } from '../services/flightEnricher';
import { formatFlightDistance } from '../services/distanceUtils';
import { convertCurrency } from '../services/fxService';
import { compressAndSaveReceiptUri } from '../services/mediaService';
import { isOnDeviceAiReady } from '../services/localAiService';
import { recognizeTextWithDiagnostics } from '../services/nativeOcr';
import {
  detectCurrencyWithConfidence,
  DetectedMoneyCandidate,
  extractMoneyCandidates,
  formatFlightItinerarySummary,
  inferPrimaryDestinationFromLegs,
  mergeOcrTexts,
  parseDocumentOcrText,
} from '../services/ocrParser';
import {
  CATEGORY_META,
  formatMoney,
  ThemeColors,
  ThemeShadows,
  TRANSPORT_MODE_META,
} from '../theme/tokens';
import {
  DistanceUnit,
  Expense,
  ExpenseCategory,
  IncomingSharePayload,
  ParsedBoardingPass,
  ParsedFlightLeg,
  ScanResult,
  Trip,
  VaultDocCategory,
} from '../types/models';
import { FEATURE_FLAGS } from '../config/featureFlags';
import { isCollaborativeTrip } from '../services/sharingHelpers';
import { formatTimeHmInput } from '../services/timeInputUtils';
import { resolveDefaultFxDate } from '../services/spendCurrencyUtils';
import {
  parseVaultDocMetadataFromOcr,
  persistVaultPages,
  VAULT_CATEGORIES_LIST,
  VAULT_CATEGORY_META,
} from '../services/vaultService';

interface Props {
  onClose: () => void;
  onSavedToTrip: (tripId: string) => void;
  incomingShare?: IncomingSharePayload | null;
  onIncomingShareConsumed?: () => void;
  defaultTripId?: string;
}

type CameraMode = 'document' | 'boarding_pass';

export const ScannerScreen: React.FC<Props> = ({
  onClose,
  onSavedToTrip,
  incomingShare,
  onIncomingShareConsumed,
  defaultTripId,
}) => {
  const {
    profile,
    trips,
    fxRates,
    addTrip,
    addFlight,
    addTransport,
    addStay,
    addExpense,
    addExpensesBatch,
    addVaultDoc,
    getFlightsForTrip,
    getTransportsForTrip,
    getStopsForTrip,
    getExpensesForTrip,
    customPaymentMethods,
    addCustomPaymentMethod,
    removeCustomPaymentMethod,
  } = useApp();
  const { colors, isDark } = useTheme();
  const styles = useThemedStyles(createStyles);
  const keyboardHeight = useKeyboardHeight();
  const distanceUnit: DistanceUnit = profile?.distanceUnit ?? 'km';

  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView | null>(null);
  const processingRef = useRef(false);
  const handledShareIdRef = useRef<string | null>(null);

  const [cameraMode, setCameraMode] = useState<CameraMode>('document');
  const [torchOn, setTorchOn] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [barcodeEnabled, setBarcodeEnabled] = useState(true);
  const [cameraViewSize, setCameraViewSize] = useState({ width: 340, height: 420 });
  const cameraViewSizeRef = useRef(cameraViewSize);
  cameraViewSizeRef.current = cameraViewSize;

  const [processing, setProcessing] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  const [sourceSummary, setSourceSummary] = useState('');
  const [lastRawOcrText, setLastRawOcrText] = useState<string | null>(null);
  const [lastImageUri, setLastImageUri] = useState<string | undefined>(undefined);
  const [lastAllPageUris, setLastAllPageUris] = useState<string[]>([]);
  const [scannedPagesCount, setScannedPagesCount] = useState(0);
  const [appendingPage, setAppendingPage] = useState(false);
  const [aiCleaning, setAiCleaning] = useState(false);
  const [aiCleanedBadge, setAiCleanedBadge] = useState(false);
  const [showRawText, setShowRawText] = useState(false);
  const [enrichment, setEnrichment] = useState<FlightEnrichmentResult | null>(null);
  const [ocrCurrencyConfident, setOcrCurrencyConfident] = useState(true);
  const [userEditedCurrency, setUserEditedCurrency] = useState(false);

  // Travel Vault 5th mode + "Also save PDF to Travel Vault" state
  const [vaultModeActive, setVaultModeActive] = useState(false);
  const [vaultTitle, setVaultTitle] = useState('');
  const [vaultCategory, setVaultCategory] = useState<VaultDocCategory>('visa');
  const [vaultRefCode, setVaultRefCode] = useState('');
  const [vaultExpiry, setVaultExpiry] = useState('');
  const [vaultProtected, setVaultProtected] = useState(false);
  const [vaultPinned, setVaultPinned] = useState(true);
  const [alsoSaveToVault, setAlsoSaveToVault] = useState(false);
  const [savingScan, setSavingScan] = useState(false);

  // Paste Email / Confirmation Text Modal
  const [pasteModal, setPasteModal] = useState(false);
  const [pastedText, setPastedText] = useState('');

  const [destinationChoice, setDestinationChoice] = useState<'existing' | 'new' | 'personal'>(
    trips.length > 0 ? 'existing' : 'new'
  );
  const [selectedTripId, setSelectedTripId] = useState<string>(
    defaultTripId || trips[0]?.id || ''
  );
  const [receiptIsShared, setReceiptIsShared] = useState(false);
  const [receiptPaymentMethod, setReceiptPaymentMethod] = useState<string | undefined>(undefined);

  // Auto-detect payment method hint (UPI/Cash/Forex/Card/custom cards) whenever new OCR text arrives
  useEffect(() => {
    if (!lastRawOcrText) {
      setReceiptPaymentMethod(undefined);
      return;
    }
    const detected = detectPaymentMethodFromText(lastRawOcrText, customPaymentMethods);
    setReceiptPaymentMethod(detected);
  }, [lastRawOcrText, customPaymentMethods]);

  // --- BULK BILL SCANNER STATE (up to 20 bills from Camera Batch, Gallery, or Share Sheet) ---
  const [captureBatchMode, setCaptureBatchMode] = useState(false);
  const [batchSnapping, setBatchSnapping] = useState(false);
  const [bulkReviewOpen, setBulkReviewOpen] = useState(false);
  const [bulkDrafts, setBulkDrafts] = useState<BulkBillDraft[]>([]);
  const [bulkTripId, setBulkTripId] = useState<string>(
    defaultTripId || trips[0]?.id || ''
  );
  const [bulkAllShared, setBulkAllShared] = useState(false);
  const [appliedBatchCategory, setAppliedBatchCategory] = useState<ExpenseCategory | 'auto'>('auto');
  const [bulkBatchPaymentMethod, setBulkBatchPaymentMethod] = useState<string | undefined>(undefined);
  const [bulkSaving, setBulkSaving] = useState(false);
  const [bulkSaveProgress, setBulkSaveProgress] = useState('');
  const [rotatingBulkDraftId, setRotatingBulkDraftId] = useState<string | null>(null);
  const [aiCleaningBulkDraftId, setAiCleaningBulkDraftId] = useState<string | null>(null);
  const [onDeviceAiReady, setOnDeviceAiReady] = useState(false);
  const [pendingMultiChoice, setPendingMultiChoice] = useState<{
    images: PickedImageWithMeta[];
    sourceLabel: string;
  } | null>(null);

  const bulkDraftsRef = useRef<BulkBillDraft[]>([]);
  bulkDraftsRef.current = bulkDrafts;
  const bulkTripIdRef = useRef<string>(bulkTripId);
  bulkTripIdRef.current = bulkTripId;
  const bulkTripUserPickedRef = useRef<boolean>(Boolean(defaultTripId));
  const appliedBatchCategoryRef = useRef<ExpenseCategory | 'auto'>(appliedBatchCategory);
  appliedBatchCategoryRef.current = appliedBatchCategory;
  const bulkOcrWorkerRef = useRef(false);
  const unmountedRef = useRef(false);

  useEffect(() => {
    unmountedRef.current = false;
    isOnDeviceAiReady()
      .then((ready) => {
        if (!unmountedRef.current) setOnDeviceAiReady(ready);
      })
      .catch(() => {});
    return () => {
      unmountedRef.current = true;
    };
  }, []);

  const targetTripForShare =
    destinationChoice === 'existing' ? trips.find((t) => t.id === selectedTripId) : undefined;
  const targetTripIsCollab =
    FEATURE_FLAGS.CLOUD_COLLAB_ENABLED && targetTripForShare
      ? isCollaborativeTrip(targetTripForShare, profile)
      : false;

  const homeCurrency = profile?.homeCurrency || 'USD';

  const getTripCurrenciesById = (tripId?: string | null): string[] => {
    if (!tripId) return [];
    const target = trips.find((t) => t.id === tripId);
    if (!target) return [];
    return resolveTripCurrencies(
      target,
      getFlightsForTrip(target.id),
      getTransportsForTrip(target.id),
      getStopsForTrip(target.id)
    );
  };

  const selectedTripCurrencies = useMemo(() => {
    if (destinationChoice !== 'existing' || !selectedTripId) return [];
    return getTripCurrenciesById(selectedTripId);
  }, [destinationChoice, selectedTripId, trips]);

  const applyCurrencyToScanResult = (result: ScanResult, currency: string): ScanResult => {
    if (result.kind === 'boarding_pass') {
      return result.ticketAmount && result.ticketAmount > 0
        ? { ...result, ticketCurrency: currency }
        : result;
    }
    return { ...result, currency };
  };

  const setBusy = (val: boolean, msg = '') => {
    processingRef.current = val;
    setProcessing(val);
    setStatusMessage(msg);
  };

  const findBestMatchingTrip = (isoDate: string): Trip | undefined => {
    const exact = trips.find((t) => isoDate >= t.startDate && isoDate <= t.endDate);
    return exact ?? trips[0];
  };

  const applyDestinationSuggestion = (isoDate: string): Trip | undefined => {
    const best = findBestMatchingTrip(isoDate);
    if (best) {
      setSelectedTripId(best.id);
      setDestinationChoice('existing');
    } else {
      setDestinationChoice('new');
    }
    return best;
  };

  const applyParsedText = async (
    text: string,
    savedUri: string | undefined,
    label: string,
    pageCount: number,
    options?: { isPdf?: boolean; fileName?: string }
  ) => {
    setStatusMessage('Extracting booking & spend details…');
    const { currency: ocrCurr, confident } = detectCurrencyWithConfidence(text);
    const parsed = parseDocumentOcrText(text, homeCurrency, savedUri);
    const vaultMeta = parseVaultDocMetadataFromOcr(text, options?.fileName);

    setLastRawOcrText(text);
    setLastImageUri(savedUri);
    setSourceSummary(label);
    setScannedPagesCount(pageCount);
    setAiCleanedBadge(false);
    setAppendingPage(false);
    setShowRawText(false);
    setOcrCurrencyConfident(confident);
    setUserEditedCurrency(false);

    // Pre-populate Vault Doc fields so switching to 🔐 Vault is always 1-tap ready
    setVaultTitle(vaultMeta.title);
    setVaultCategory(vaultMeta.category);
    setVaultRefCode(vaultMeta.referenceCode || '');
    setVaultExpiry(vaultMeta.expiryDate || '');
    setVaultProtected(vaultMeta.defaultProtected);
    setVaultPinned(true);

    const shouldAutoVault =
      vaultMeta.isLikelyVaultDoc &&
      parsed.kind === 'receipt' &&
      (parsed.amount <= 0 ||
        vaultMeta.category === 'visa' ||
        vaultMeta.category === 'passport_id' ||
        vaultMeta.category === 'insurance' ||
        vaultMeta.category === 'ticket_qr');

    setVaultModeActive(shouldAutoVault);
    if (options?.isPdf !== undefined) {
      setAlsoSaveToVault(options.isPdf);
    }

    if (parsed.kind === 'boarding_pass') {
      const bestTrip = applyDestinationSuggestion(parsed.flightDate);
      const tripCurrencies = bestTrip ? getTripCurrenciesById(bestTrip.id) : [];
      const resolved = resolveSmartScanCurrency({
        ocrCurrency: ocrCurr,
        ocrConfident: confident,
        tripCurrencies,
        homeCurrency,
      });
      const enriched = await enrichFlightDetails(parsed);
      setEnrichment(enriched);
      setScanResult(applyCurrencyToScanResult(parsed, resolved.currency));
    } else {
      const scanDate =
        parsed.kind === 'hotel'
          ? parsed.checkIn
          : parsed.kind === 'transport'
          ? parsed.startDate
          : parsed.date;
      const bestTrip = applyDestinationSuggestion(scanDate);
      const tripCurrencies = bestTrip ? getTripCurrenciesById(bestTrip.id) : [];
      const resolved = resolveSmartScanCurrency({
        ocrCurrency: ocrCurr,
        ocrConfident: confident,
        tripCurrencies,
        homeCurrency,
      });
      setEnrichment(null);
      setScanResult(applyCurrencyToScanResult(parsed, resolved.currency));
      if (
        shouldAutoVault &&
        (vaultMeta.category === 'passport_id' || vaultMeta.category === 'insurance')
      ) {
        setDestinationChoice('personal');
      }
    }

    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  };

  const processImageBatch = async (
    imageUris: string[],
    sourceLabel: string,
    mergeIntoExisting = false,
    isPdfSource = false,
    fileName?: string
  ) => {
    const targetTripId = selectedTripId || 'unassigned';
    const outcome = await runMultiImageOcrAndSave(imageUris, targetTripId, (msg) =>
      setStatusMessage(msg)
    );

    if (!outcome.mergedText) {
      const detail = outcome.error
        ? `\n\nDetails: ${outcome.error}`
        : '\n\nTip: Try turning on the Flashlight in dim lighting, importing the booking PDF, or pasting the confirmation email text.';
      Alert.alert('No Readable Text Found', `Could not read text clearly from this document.${detail}`);
      return;
    }

    if (mergeIntoExisting && lastRawOcrText) {
      const combined = mergeOcrTexts([lastRawOcrText, outcome.mergedText]);
      const totalPages = scannedPagesCount + outcome.pagesScanned;
      setLastAllPageUris((prev) => [...prev, ...imageUris].slice(0, 8));
      await applyParsedText(
        combined,
        lastImageUri ?? outcome.savedReceiptUri,
        `${totalPages} PAGES MERGED`,
        totalPages,
        { isPdf: isPdfSource || alsoSaveToVault, fileName }
      );
      return;
    }

    setLastAllPageUris(imageUris.slice(0, 8));
    await applyParsedText(
      outcome.mergedText,
      outcome.savedReceiptUri,
      sourceLabel,
      outcome.pagesScanned,
      { isPdf: isPdfSource, fileName }
    );
  };

  // --- BULK BILL QUEUE ENGINE (serialized offline ML Kit OCR + live duplicate & trip reconciliation) ---
  const bulkTripCurrencies = useMemo(() => {
    if (!bulkTripId) return [];
    return getTripCurrenciesById(bulkTripId);
  }, [bulkTripId, trips]);

  const bulkTargetTrip = trips.find((t) => t.id === bulkTripId);
  const bulkTargetTripIsCollab =
    FEATURE_FLAGS.CLOUD_COLLAB_ENABLED && bulkTargetTrip
      ? isCollaborativeTrip(bulkTargetTrip, profile)
      : false;

  const drainBulkOcrQueue = async () => {
    if (bulkOcrWorkerRef.current) return;
    bulkOcrWorkerRef.current = true;

    try {
      while (!unmountedRef.current) {
        const nextDraft = bulkDraftsRef.current.find((d) => d.status === 'queued');
        if (!nextDraft) break;

        const scannedUri = nextDraft.sourceUri;
        setBulkDrafts((prev) =>
          prev.map((d) =>
            d.id === nextDraft.id && d.sourceUri === scannedUri
              ? { ...d, status: 'scanning' }
              : d
          )
        );

        const ocr = await recognizeTextWithDiagnostics(scannedUri);
        if (unmountedRef.current) break;

        const currentTripId = bulkTripIdRef.current;
        const tripCurr = getTripCurrenciesById(currentTripId);
        const existingExps = currentTripId ? getExpensesForTrip(currentTripId) : [];

        setBulkDrafts((prev) => {
          const withParsed = prev.map((d) => {
            if (d.id !== nextDraft.id || d.sourceUri !== scannedUri) return d;
            const parsedDraft = applyOcrToBulkDraft(d, ocr.text ?? '', {
              tripCurrencies: tripCurr,
              homeCurrency,
              ocrError: ocr.error,
            });
            const overrideCat = appliedBatchCategoryRef.current;
            return overrideCat !== 'auto'
              ? { ...parsedDraft, category: overrideCat }
              : parsedDraft;
          });

          // Auto-match best trip by bill dates if user hasn't manually picked a trip yet
          let activeTripId = currentTripId;
          if (!bulkTripUserPickedRef.current && trips.length > 0) {
            const best = pickBestTripForBatch(withParsed, trips);
            if (best && best.id !== activeTripId) {
              activeTripId = best.id;
              bulkTripIdRef.current = best.id;
              setBulkTripId(best.id);
            }
          }

          const finalTripCurr = getTripCurrenciesById(activeTripId);
          const finalExisting = activeTripId ? getExpensesForTrip(activeTripId) : existingExps;

          return reconcileBatchDrafts(withParsed, {
            existingTripExpenses: finalExisting,
            tripCurrencies: finalTripCurr,
            homeCurrency,
            resetCurrencyForUnconfident: activeTripId !== currentTripId,
          });
        });
      }
    } finally {
      bulkOcrWorkerRef.current = false;
      // Double-check if another item arrived just as worker exited
      if (!unmountedRef.current && bulkDraftsRef.current.some((d) => d.status === 'queued')) {
        drainBulkOcrQueue();
      }
    }
  };

  const enqueueBulkImages = (items: PickedImageWithMeta[], openReviewImmediately: boolean) => {
    const remainingSlots = MAX_BULK_BILLS - bulkDraftsRef.current.length;
    if (remainingSlots <= 0) {
      Alert.alert(
        'Batch Limit Reached',
        `You can scan up to ${MAX_BULK_BILLS} bills in one batch. Save or remove bills before adding more.`
      );
      if (openReviewImmediately) setBulkReviewOpen(true);
      return;
    }

    const accepted = items.slice(0, remainingSlots);
    if (items.length > remainingSlots) {
      Alert.alert(
        'Added First ' + accepted.length + ' Bills',
        `Each batch supports up to ${MAX_BULK_BILLS} bills to keep scanning fast and smooth.`
      );
    }

    const today = new Date().toISOString().slice(0, 10);
    const activeTripCurr = getTripCurrenciesById(bulkTripIdRef.current);
    const defaultCurr = activeTripCurr.length === 1 ? activeTripCurr[0] : homeCurrency;

    const newDrafts: BulkBillDraft[] = accepted.map((item, idx) =>
      createQueuedBulkDraft({
        id: `bulk_${Date.now()}_${idx}_${Math.floor(Math.random() * 1000)}`,
        sourceUri: item.uri,
        fileName: item.fileName,
        exifDate: item.exifDate,
        defaultCurrency: defaultCurr,
        fallbackDate: today,
      })
    );

    setBulkDrafts((prev) => [...prev, ...newDrafts]);
    if (openReviewImmediately) {
      setBulkReviewOpen(true);
    }
    setTimeout(() => {
      drainBulkOcrQueue();
    }, 30);
  };

  const handleSelectBulkTrip = (nextTripId: string) => {
    bulkTripUserPickedRef.current = true;
    bulkTripIdRef.current = nextTripId;
    setBulkTripId(nextTripId);
    const nextCurrencies = getTripCurrenciesById(nextTripId);
    const nextExisting = nextTripId ? getExpensesForTrip(nextTripId) : [];
    setBulkDrafts((prev) =>
      reconcileBatchDrafts(prev, {
        existingTripExpenses: nextExisting,
        tripCurrencies: nextCurrencies,
        homeCurrency,
        resetCurrencyForUnconfident: true,
      })
    );
  };

  const handleApplyBatchCategory = (cat: ExpenseCategory | 'auto') => {
    setAppliedBatchCategory(cat);
    appliedBatchCategoryRef.current = cat;
    setBulkDrafts((prev) =>
      prev.map((d) => ({
        ...d,
        category: cat === 'auto' ? d.autoCategory : cat,
      }))
    );
  };

  const handleUpdateBulkDraft = (id: string, patch: Partial<BulkBillDraft>) => {
    const activeTripId = bulkTripIdRef.current;
    const tripCurr = getTripCurrenciesById(activeTripId);
    const existingExps = activeTripId ? getExpensesForTrip(activeTripId) : [];
    setBulkDrafts((prev) => {
      const nextList = prev.map((d) => {
        if (d.id !== id) return d;
        const merged = { ...d, ...patch };
        if (merged.status !== 'queued' && merged.status !== 'scanning') {
          merged.status = isDraftReadyToSave(merged) ? 'ready' : 'needs_review';
        }
        return merged;
      });
      return reconcileBatchDrafts(nextList, {
        existingTripExpenses: existingExps,
        tripCurrencies: tripCurr,
        homeCurrency,
      });
    });
  };

  const handleRemoveBulkDraft = (id: string) => {
    const activeTripId = bulkTripIdRef.current;
    const tripCurr = getTripCurrenciesById(activeTripId);
    const existingExps = activeTripId ? getExpensesForTrip(activeTripId) : [];
    setBulkDrafts((prev) => {
      const remaining = prev.filter((d) => d.id !== id);
      if (remaining.length === 0) {
        setBulkReviewOpen(false);
      }
      return reconcileBatchDrafts(remaining, {
        existingTripExpenses: existingExps,
        tripCurrencies: tripCurr,
        homeCurrency,
      });
    });
  };

  const handleRotateBulkDraft = async (id: string) => {
    const target = bulkDraftsRef.current.find((d) => d.id === id);
    if (!target || rotatingBulkDraftId) return;
    setRotatingBulkDraftId(id);
    try {
      const rotatedUri = await rotateImage90Clockwise(target.sourceUri, 90);
      if (unmountedRef.current) return;
      setBulkDrafts((prev) =>
        prev.map((d) =>
          d.id === id
            ? {
                ...d,
                sourceUri: rotatedUri,
                status: 'queued',
                rawOcrText: undefined,
                ocrError: undefined,
              }
            : d
        )
      );
      setTimeout(() => {
        drainBulkOcrQueue();
      }, 30);
    } finally {
      if (!unmountedRef.current) {
        setRotatingBulkDraftId(null);
      }
    }
  };

  const handleRotateSingleScan = async () => {
    if (!scanResult || processing) return;
    const uri = 'imageUri' in scanResult ? scanResult.imageUri : undefined;
    if (!uri) return;
    setBusy(true, 'Rotating receipt 90° & re-scanning…');
    try {
      const rotatedUri = await rotateImage90Clockwise(uri, 90);
      if (unmountedRef.current) return;
      setBusy(false);
      await processImageBatch([rotatedUri], sourceSummary || 'ROTATED SCAN', false);
    } catch {
      setBusy(false);
    }
  };

  const handleAiCleanBulkDraft = async (id: string) => {
    const target = bulkDraftsRef.current.find((d) => d.id === id);
    if (!target || !target.rawOcrText || aiCleaningBulkDraftId) return;
    setAiCleaningBulkDraftId(id);
    try {
      const activeTripId = bulkTripIdRef.current;
      const tripCurr = getTripCurrenciesById(activeTripId);
      const fallbackCurr =
        target.currency ||
        (tripCurr.length === 1 ? tripCurr[0] : homeCurrency);

      const outcome = await extractDocumentWithAi(
        target.rawOcrText,
        fallbackCurr,
        target.sourceUri,
        'receipt'
      );
      if (unmountedRef.current) return;

      if (outcome.result.kind === 'receipt') {
        const cleaned = outcome.result;
        const patch: Partial<BulkBillDraft> = {
          ...(cleaned.merchant ? { merchant: cleaned.merchant } : {}),
          ...(cleaned.amount > 0 ? { amount: String(cleaned.amount) } : {}),
          ...(cleaned.currency ? { currency: cleaned.currency, currencyConfident: true } : {}),
          ...(cleaned.date ? { date: cleaned.date, dateSource: 'ocr' } : {}),
          ...(cleaned.category
            ? {
                autoCategory: cleaned.category,
                category:
                  appliedBatchCategoryRef.current !== 'auto'
                    ? appliedBatchCategoryRef.current
                    : cleaned.category,
              }
            : {}),
        };
        handleUpdateBulkDraft(id, patch);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
    } finally {
      if (!unmountedRef.current) {
        setAiCleaningBulkDraftId(null);
      }
    }
  };

  const handleSaveBulkBills = async () => {
    if (bulkSaving) return;
    const toSave = bulkDrafts.filter((d) => d.selected && isDraftReadyToSave(d));
    if (toSave.length === 0) {
      Alert.alert('No Ready Bills Selected', 'Select at least one bill with a valid amount and currency.');
      return;
    }

    setBulkSaving(true);
    setBulkSaveProgress(`Saving 1 of ${toSave.length} bills…`);

    try {
      let finalTripId = bulkTripId;
      if (!finalTripId || !trips.some((t) => t.id === finalTripId)) {
        const sortedDates = toSave.map((d) => d.date).filter(Boolean).sort();
        const startDate = sortedDates[0] || new Date().toISOString().slice(0, 10);
        const endDate = sortedDates[sortedDates.length - 1] || startDate;
        const newTripId = generateId('trip');
        const createdNow = new Date().toISOString();
        addTrip({
          id: newTripId,
          ownerId: profile?.id ?? 'local_user',
          title: 'Recent Trip Bills',
          destinationCity: 'Trip Ledger',
          destinationCountry: '',
          countryCode: '',
          flagEmoji: '🧾',
          startDate,
          endDate,
          homeCurrency,
          budget: 0,
          vibe: 'city',
          isShared: false,
          coTravelers: [],
          lat: 0,
          lng: 0,
          createdAt: createdNow,
          updatedAt: createdNow,
        });
        finalTripId = newTripId;
      }

      const targetTrip = trips.find((t) => t.id === finalTripId);
      const preferredCurrency = targetTrip?.homeCurrency || homeCurrency;
      const isCollab =
        FEATURE_FLAGS.CLOUD_COLLAB_ENABLED && targetTrip
          ? isCollaborativeTrip(targetTrip, profile)
          : false;

      const expensesToInsert: Expense[] = [];
      const nowIso = new Date().toISOString();

      for (let i = 0; i < toSave.length; i++) {
        const draft = toSave[i];
        setBulkSaveProgress(`Saving ${i + 1} of ${toSave.length} bills…`);

        let savedReceiptUri: string | undefined;
        try {
          savedReceiptUri = await compressAndSaveReceiptUri(draft.sourceUri, finalTripId);
        } catch {
          savedReceiptUri = draft.sourceUri;
        }

        const localAmt = parseFloat(draft.amount);
        const cleanCurr = draft.currency.trim().toUpperCase() || preferredCurrency;
        const { converted, rate } = convertCurrency(
          localAmt,
          cleanCurr,
          preferredCurrency,
          fxRates
        );

        expensesToInsert.push({
          id: generateId('exp'),
          tripId: finalTripId,
          merchant: draft.merchant.trim() || 'Travel Expense',
          category: draft.category,
          localAmount: localAmt,
          localCurrency: cleanCurr,
          homeAmount: converted,
          homeCurrency: preferredCurrency,
          fxRateUsed: rate,
          expenseDate: draft.date,
          fxDate: resolveDefaultFxDate(draft.date),
          paymentMethod:
            bulkBatchPaymentMethod?.trim() ||
            detectPaymentMethodFromText(draft.rawOcrText || '', customPaymentMethods) ||
            undefined,
          receiptUri: savedReceiptUri,
          receiptRawText: draft.rawOcrText,
          isShared: isCollab ? bulkAllShared : false,
          authorId: profile?.id,
          authorName: profile?.displayName,
          createdAt: nowIso,
        });
      }

      addExpensesBatch(expensesToInsert);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setBulkDrafts([]);
      setBulkBatchPaymentMethod(undefined);
      setBulkReviewOpen(false);
      onSavedToTrip(finalTripId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save bills.';
      Alert.alert('Save Error', msg);
    } finally {
      setBulkSaving(false);
      setBulkSaveProgress('');
    }
  };

  // Auto-process files/images/text shared directly from Gmail, WhatsApp, Drive, or Gallery!
  useEffect(() => {
    if (!incomingShare || handledShareIdRef.current === incomingShare.id) return;
    handledShareIdRef.current = incomingShare.id;

    (async () => {
      setBusy(true, 'Reading shared files…');
      try {
        if (incomingShare.pdfUri) {
          setStatusMessage('Rendering shared PDF pages…');
          const pageUris = await renderPdfPagesToJpegs(incomingShare.pdfUri, 5);
          if (pageUris.length === 0) {
            Alert.alert('Empty PDF', 'Could not render any readable pages from this PDF.');
            return;
          }
          await processImageBatch(
            pageUris,
            `SHARED PDF • ${pageUris.length} ${pageUris.length === 1 ? 'PAGE' : 'PAGES'}`,
            false,
            true,
            incomingShare.fileName
          );
          return;
        }

        if (incomingShare.imageUris.length > 0) {
          const count = incomingShare.imageUris.length;
          if (count === 1) {
            await processImageBatch(incomingShare.imageUris, 'SHARED IMAGE');
            return;
          }

          // Copy shared images into our own cache BEFORE clearSharedPayloads deletes them!
          setStatusMessage(`Preparing ${count} shared photos…`);
          const copied = await copySharedImagesToTempCache(
            incomingShare.imageUris,
            incomingShare.imageFileNames
          );

          if (copied.length >= 4) {
            enqueueBulkImages(copied, true);
          } else {
            setPendingMultiChoice({
              images: copied,
              sourceLabel: `${copied.length} SHARED SCREENSHOTS`,
            });
          }
          return;
        }

        if (incomingShare.text && incomingShare.text.trim().length > 4) {
          const bcbp = parseIataBcbp(incomingShare.text.trim());
          if (bcbp) {
            applyDestinationSuggestion(bcbp.flightDate);
            const enriched = await enrichFlightDetails(bcbp);
            setEnrichment(enriched);
            setScanResult({ ...bcbp, source: 'barcode' });
            setSourceSummary('SHARED BOARDING PASS');
            return;
          }
          await applyParsedText(incomingShare.text.trim(), undefined, 'SHARED CONFIRMATION TEXT', 1);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to read shared file.';
        Alert.alert('Shared File Error', msg);
      } finally {
        setBusy(false);
        onIncomingShareConsumed?.();
      }
    })();
  }, [incomingShare]);

  const handleDecodedBcbp = async (rawData: string) => {
    if (processingRef.current || scanResult) return;
    const parsed = parseIataBcbp(rawData);
    if (!parsed) return;

    setBusy(true, 'Decoding boarding pass barcode…');
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});

    applyDestinationSuggestion(parsed.flightDate);

    const enriched = await enrichFlightDetails(parsed);
    setLastRawOcrText(null);
    setLastImageUri(undefined);
    setSourceSummary('LIVE BARCODE');
    setScannedPagesCount(1);
    setAiCleanedBadge(false);
    setShowRawText(false);
    setEnrichment(enriched);
    setScanResult({ ...parsed, source: 'barcode' });
    setBusy(false);
  };

  const handleBarcodeScanned = (event: BarcodeScanningResult) => {
    if (cameraMode !== 'boarding_pass' || processingRef.current || scanResult) return;
    if (event?.data) {
      handleDecodedBcbp(event.data);
    }
  };

  const handleSnapLiveCamera = async () => {
    if (processingRef.current || batchSnapping) return;
    if (!permission?.granted) {
      const perm = await requestPermission();
      if (!perm.granted) return;
    }
    if (!cameraRef.current) {
      Alert.alert('Camera Starting', 'Wait a moment for the live camera preview to load, then tap Snap again.');
      return;
    }

    // BATCH CAMERA SHOOT MODE: snap instantly, keep camera open, run offline OCR in background!
    if (captureBatchMode && cameraMode === 'document' && !appendingPage) {
      if (bulkDraftsRef.current.length >= MAX_BULK_BILLS) {
        Alert.alert(
          'Batch Full (20 Bills)',
          `You've snapped ${MAX_BULK_BILLS} bills. Tap Review to check & save them!`
        );
        return;
      }

      setBatchSnapping(true);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      try {
        let photo = null;
        try {
          photo = await cameraRef.current.takePictureAsync({
            quality: 0.85,
            exif: false,
          });
        } catch (firstErr) {
          if (barcodeEnabled) {
            setBarcodeEnabled(false);
            await new Promise((r) => setTimeout(r, 450));
            if (cameraRef.current) {
              photo = await cameraRef.current.takePictureAsync({
                quality: 0.85,
                exif: false,
              });
            }
          } else {
            throw firstErr;
          }
        }

        if (!photo?.uri) {
          Alert.alert('Capture Failed', 'Could not capture this bill photo. Please try again.');
          return;
        }
        const croppedUri = await cropPhotoToViewfinderFrame(
          photo.uri,
          cameraViewSizeRef.current.width,
          cameraViewSizeRef.current.height
        );
        enqueueBulkImages(
          [{ uri: croppedUri, exifDate: new Date().toISOString().slice(0, 10) }],
          false
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unexpected camera error';
        Alert.alert('Camera Error', msg);
      } finally {
        setBatchSnapping(false);
      }
      return;
    }

    setBusy(true, appendingPage ? 'Capturing next part of document…' : 'Capturing document frame…');
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});

    try {
      let photo = null;
      try {
        photo = await cameraRef.current.takePictureAsync({
          quality: 0.9,
          exif: false,
        });
      } catch (firstErr) {
        if (barcodeEnabled) {
          setStatusMessage('Switching camera to document mode…');
          setBarcodeEnabled(false);
          await new Promise((r) => setTimeout(r, 550));
          if (cameraRef.current) {
            photo = await cameraRef.current.takePictureAsync({
              quality: 0.9,
              exif: false,
            });
          }
        } else {
          throw firstErr;
        }
      }

      if (!photo?.uri) {
        Alert.alert('Capture Failed', 'Could not capture a photo from the live camera. Please try again.');
        return;
      }

      let finalPhotoUri = photo.uri;
      if (cameraMode === 'document') {
        setStatusMessage('Cropping to scan frame…');
        finalPhotoUri = await cropPhotoToViewfinderFrame(
          photo.uri,
          cameraViewSizeRef.current.width,
          cameraViewSizeRef.current.height
        );
      }

      await processImageBatch([finalPhotoUri], 'CAMERA SCAN', appendingPage);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected camera error';
      Alert.alert('Scan Error', `Could not scan from camera: ${msg}`);
    } finally {
      setBusy(false);
    }
  };

  const handlePickScreenshots = async (forceBulk = false) => {
    if (processingRef.current) return;
    const limit = forceBulk
      ? Math.max(1, MAX_BULK_BILLS - bulkDraftsRef.current.length)
      : appendingPage
      ? 3
      : MAX_BULK_BILLS;
    setBusy(true, 'Opening photo library…');
    try {
      const picked = await pickMultipleDocumentImagesWithMeta(limit);
      if (picked.length === 0) return;

      if (appendingPage) {
        await processImageBatch(
          picked.map((p) => p.uri),
          picked.length > 1 ? `${picked.length} SCREENSHOTS MERGED` : 'SCREENSHOT OCR',
          true
        );
        return;
      }

      if (forceBulk || (captureBatchMode && picked.length >= 1) || picked.length >= 4) {
        enqueueBulkImages(picked, true);
        return;
      }

      if (picked.length === 1) {
        await processImageBatch([picked[0].uri], 'SCREENSHOT OCR', false);
        return;
      }

      // 2-3 images selected: let user pick Separate Bills vs Pages of 1 Booking
      setPendingMultiChoice({
        images: picked,
        sourceLabel: `${picked.length} SCREENSHOTS MERGED`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected gallery error';
      Alert.alert('Import Error', `Could not read selected photo(s): ${msg}`);
    } finally {
      setBusy(false);
    }
  };

  const handleImportPdf = async () => {
    if (processingRef.current) return;
    setBusy(true, 'Opening file picker…');
    try {
      const picked = await pickPdfOrImageFile();
      if (!picked) return;
      if (picked.imageUris.length === 0) {
        Alert.alert('Unreadable PDF', 'Could not render pages from this PDF file.');
        return;
      }
      const label = picked.isPdf
        ? `PDF • ${picked.imageUris.length} ${picked.imageUris.length === 1 ? 'PAGE' : 'PAGES'}`
        : 'IMPORTED FILE';
      await processImageBatch(
        picked.imageUris,
        label,
        appendingPage,
        picked.isPdf,
        picked.fileName
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not open PDF file.';
      Alert.alert('PDF Import Error', msg);
    } finally {
      setBusy(false);
    }
  };

  const handleOpenPasteModal = async () => {
    try {
      const clip = await Clipboard.getStringAsync();
      if (clip && clip.trim().length > 8) {
        setPastedText(clip.trim());
      }
    } catch {
      // Ignore clipboard access issues
    }
    setPasteModal(true);
  };

  const handleParsePastedText = async () => {
    const clean = pastedText.trim();
    if (clean.length < 6) {
      Alert.alert('Paste Confirmation Text', 'Paste a flight email, train ticket, car rental, hotel booking, or receipt text first.');
      return;
    }
    setPasteModal(false);
    setBusy(true, 'Extracting details from confirmation text…');
    try {
      const bcbp = parseIataBcbp(clean);
      if (bcbp) {
        applyDestinationSuggestion(bcbp.flightDate);
        const enriched = await enrichFlightDetails(bcbp);
        setEnrichment(enriched);
        setScanResult({ ...bcbp, source: 'barcode' });
        setSourceSummary('PASTED BARCODE');
        return;
      }
      await applyParsedText(clean, undefined, 'EMAIL / SMS TEXT', 1);
      setPastedText('');
    } finally {
      setBusy(false);
    }
  };

  const handleSwitchParsedKind = async (kind: 'flight' | 'transport' | 'hotel' | 'receipt') => {
    if (!lastRawOcrText) return;
    setVaultModeActive(false);
    if (destinationChoice === 'personal') {
      setDestinationChoice(trips.length > 0 ? 'existing' : 'new');
    }
    const { currency: ocrCurr, confident } = detectCurrencyWithConfidence(lastRawOcrText);
    const reparsed = parseDocumentOcrText(lastRawOcrText, homeCurrency, lastImageUri, kind);
    const resolved = resolveSmartScanCurrency({
      ocrCurrency: ocrCurr,
      ocrConfident: confident,
      tripCurrencies: selectedTripCurrencies,
      homeCurrency,
    });
    if (reparsed.kind === 'boarding_pass') {
      const enriched = await enrichFlightDetails(reparsed);
      setEnrichment(enriched);
    } else {
      setEnrichment(null);
    }
    setOcrCurrencyConfident(confident);
    setUserEditedCurrency(false);
    setAiCleanedBadge(false);
    setScanResult(applyCurrencyToScanResult(reparsed, resolved.currency));
    Haptics.selectionAsync().catch(() => {});
  };

  const handleAiClean = async () => {
    if (!lastRawOcrText || aiCleaning) return;
    setAiCleaning(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    try {
      const preferredKind =
        scanResult?.kind === 'boarding_pass'
          ? 'flight'
          : scanResult?.kind === 'transport'
          ? 'transport'
          : scanResult?.kind === 'hotel'
          ? 'hotel'
          : scanResult?.kind === 'receipt'
          ? 'receipt'
          : undefined;
      const outcome = await extractDocumentWithAi(
        lastRawOcrText,
        homeCurrency,
        lastImageUri,
        preferredKind
      );
      if (outcome.result.kind === 'boarding_pass') {
        const enriched = await enrichFlightDetails(outcome.result);
        setEnrichment(enriched);
      } else {
        setEnrichment(null);
      }
      setScanResult(outcome.result);
      if (outcome.source === 'on_device_ai' || outcome.source === 'cloud_ai') {
        setAiCleanedBadge(true);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      } else {
        Alert.alert(
          'Offline Extractor Used',
          'On-device Gemini Nano could not parse extra fields for this bill, so we ran our enhanced offline extractor instead—you can still tap any field to adjust it!'
        );
      }
    } finally {
      setAiCleaning(false);
    }
  };

  const getFlightLegs = (scan: ParsedBoardingPass): ParsedFlightLeg[] => {
    if (scan.legs && scan.legs.length > 0) return scan.legs;
    return [
      {
        airlineCode: scan.airlineCode,
        airlineName: scan.airlineName,
        flightNumber: scan.flightNumber,
        originIata: scan.originIata,
        destIata: scan.destIata,
        flightDate: scan.flightDate,
        departureTimeHm: scan.departureTimeHm,
        seat: scan.seat || undefined,
        cabinClass: scan.cabinClass,
        distanceMiles: scan.distanceMiles,
        estimatedDurationMin: scan.estimatedDurationMin,
        loyaltyProgram: scan.loyaltyProgram,
      },
    ];
  };

  const syncPrimaryFromLegs = (
    prev: ParsedBoardingPass,
    legs: ParsedFlightLeg[]
  ): ParsedBoardingPass => {
    const first = legs[0];
    if (!first) return { ...prev, legs };
    return {
      ...prev,
      airlineCode: first.airlineCode,
      airlineName: first.airlineName,
      flightNumber: first.flightNumber,
      originIata: first.originIata,
      destIata: first.destIata,
      flightDate: first.flightDate,
      departureTimeHm: first.departureTimeHm,
      seat: first.seat ?? prev.seat,
      distanceMiles: first.distanceMiles,
      estimatedDurationMin: first.estimatedDurationMin,
      loyaltyProgram: first.loyaltyProgram,
      legs,
    };
  };

  const updateFlightField = (patch: Partial<ParsedBoardingPass>) => {
    setScanResult((prev) => {
      if (!prev || prev.kind !== 'boarding_pass') return prev;
      const next = { ...prev, ...patch };
      if (
        patch.originIata !== undefined ||
        patch.destIata !== undefined ||
        patch.flightNumber !== undefined ||
        patch.flightDate !== undefined ||
        patch.departureTimeHm !== undefined
      ) {
        const legs = [...getFlightLegs(prev)];
        const leg0 = { ...legs[0] };
        if (patch.originIata !== undefined) leg0.originIata = patch.originIata;
        if (patch.destIata !== undefined) leg0.destIata = patch.destIata;
        if (patch.flightDate !== undefined) leg0.flightDate = patch.flightDate;
        if (patch.departureTimeHm !== undefined) leg0.departureTimeHm = patch.departureTimeHm;
        if (patch.flightNumber !== undefined) {
          leg0.flightNumber = patch.flightNumber;
          const m = patch.flightNumber.trim().toUpperCase().match(/^([A-Z0-9]{2})\s*[-]?\s*(\d{1,4})/);
          if (m) {
            const al = lookupAirline(m[1]);
            leg0.airlineCode = al.code;
            leg0.airlineName = al.name;
            leg0.loyaltyProgram = al.loyaltyProgram;
          }
        }
        const o = lookupAirport(leg0.originIata);
        const d = lookupAirport(leg0.destIata);
        if (o && d) {
          leg0.distanceMiles = calculateDistanceMiles(o.lat, o.lng, d.lat, d.lng);
          leg0.estimatedDurationMin = estimateFlightDurationMinutes(leg0.distanceMiles);
        }
        legs[0] = leg0;
        return syncPrimaryFromLegs(next, legs);
      }
      return next;
    });
  };

  const updateFlightLeg = (index: number, patch: Partial<ParsedFlightLeg>) => {
    setScanResult((prev) => {
      if (!prev || prev.kind !== 'boarding_pass') return prev;
      const legs = [...getFlightLegs(prev)];
      if (!legs[index]) return prev;
      const updated = { ...legs[index], ...patch };
      if (patch.flightNumber !== undefined) {
        const m = patch.flightNumber.trim().toUpperCase().match(/^([A-Z0-9]{2})\s*[-]?\s*(\d{1,4})/);
        if (m) {
          const al = lookupAirline(m[1]);
          updated.airlineCode = al.code;
          updated.airlineName = al.name;
          updated.loyaltyProgram = al.loyaltyProgram;
        }
      }
      if (patch.originIata !== undefined || patch.destIata !== undefined) {
        const o = lookupAirport(updated.originIata);
        const d = lookupAirport(updated.destIata);
        if (o && d) {
          updated.distanceMiles = calculateDistanceMiles(o.lat, o.lng, d.lat, d.lng);
          updated.estimatedDurationMin = estimateFlightDurationMinutes(updated.distanceMiles);
        } else {
          updated.distanceMiles = 0;
        }
      }
      legs[index] = updated;
      return syncPrimaryFromLegs(prev, legs);
    });
  };

  const addFlightLeg = () => {
    setScanResult((prev) => {
      if (!prev || prev.kind !== 'boarding_pass') return prev;
      const legs = [...getFlightLegs(prev)];
      const last = legs[legs.length - 1];
      const nextOrigin = last?.destIata && last.destIata !== 'TBD' ? last.destIata : '';
      const newLeg: ParsedFlightLeg = {
        airlineCode: last?.airlineCode ?? prev.airlineCode,
        airlineName: last?.airlineName ?? prev.airlineName,
        flightNumber: `${last?.airlineCode ?? prev.airlineCode} `,
        originIata: nextOrigin,
        destIata: '',
        flightDate: last?.flightDate ?? prev.flightDate,
        cabinClass: prev.cabinClass,
        distanceMiles: 0,
        estimatedDurationMin: 120,
        loyaltyProgram: last?.loyaltyProgram ?? prev.loyaltyProgram,
      };
      legs.push(newLeg);
      return syncPrimaryFromLegs(prev, legs);
    });
    Haptics.selectionAsync().catch(() => {});
  };

  const removeFlightLeg = (index: number) => {
    setScanResult((prev) => {
      if (!prev || prev.kind !== 'boarding_pass') return prev;
      const legs = [...getFlightLegs(prev)];
      if (legs.length <= 1) return prev;
      legs.splice(index, 1);
      return syncPrimaryFromLegs(prev, legs);
    });
    Haptics.selectionAsync().catch(() => {});
  };

  const updateTransportField = (patch: Partial<Extract<ScanResult, { kind: 'transport' }>>) => {
    setScanResult((prev) => (prev && prev.kind === 'transport' ? { ...prev, ...patch } : prev));
  };

  const updateHotelField = (patch: Partial<Extract<ScanResult, { kind: 'hotel' }>>) => {
    setScanResult((prev) => {
      if (!prev || prev.kind !== 'hotel') return prev;
      const next = { ...prev, ...patch };
      if (patch.checkIn !== undefined || patch.checkOut !== undefined) {
        const s = new Date(`${next.checkIn}T00:00:00Z`).getTime();
        const e = new Date(`${next.checkOut}T00:00:00Z`).getTime();
        if (!Number.isNaN(s) && !Number.isNaN(e) && e > s) {
          next.nights = Math.max(1, Math.round((e - s) / 86400000));
        }
      }
      return next;
    });
  };

  const updateReceiptField = (patch: Partial<Extract<ScanResult, { kind: 'receipt' }>>) => {
    setScanResult((prev) => (prev && prev.kind === 'receipt' ? { ...prev, ...patch } : prev));
  };

  const getAutoTripSuggestion = (): { title: string; city: string; dateStart: string; dateEnd: string } => {
    if (!scanResult) {
      const today = new Date().toISOString().slice(0, 10);
      return { title: 'New Adventure', city: 'Explore', dateStart: today, dateEnd: today };
    }
    if (scanResult.kind === 'boarding_pass') {
      const legs = getFlightLegs(scanResult);
      const primaryDestIata = inferPrimaryDestinationFromLegs(legs);
      const destAp = lookupAirport(primaryDestIata);
      const city =
        destAp?.city ??
        (primaryDestIata !== 'TBD' ? primaryDestIata : scanResult.flightNumber);
      const sortedDates = legs.map((l) => l.flightDate).filter(Boolean).sort();
      const start = sortedDates[0] ?? scanResult.flightDate;
      const lastDate = sortedDates[sortedDates.length - 1] ?? start;
      const end = lastDate > start ? lastDate : addDays(start, 5);
      return {
        title: `${city} Trip ${destAp?.flag ?? '✈️'}`,
        city,
        dateStart: start,
        dateEnd: end,
      };
    }
    if (scanResult.kind === 'transport') {
      const city = scanResult.destination || scanResult.origin || scanResult.operatorName;
      return {
        title: `${city} Trip`,
        city,
        dateStart: scanResult.startDate,
        dateEnd: scanResult.endDate || addDays(scanResult.startDate, 4),
      };
    }
    if (scanResult.kind === 'hotel') {
      const city = scanResult.cityHint || scanResult.hotelName;
      return {
        title: scanResult.cityHint ? `${scanResult.cityHint} Trip` : `${scanResult.hotelName} Stay`,
        city,
        dateStart: scanResult.checkIn,
        dateEnd: scanResult.checkOut,
      };
    }
    return {
      title: `${scanResult.merchant} Trip`,
      city: scanResult.merchant,
      dateStart: scanResult.date,
      dateEnd: addDays(scanResult.date, 3),
    };
  };

  const handleConfirmSave = async () => {
    if (!scanResult || savingScan) return;

    // 1. Direct Travel Vault Save (Visa, Passport Copy, Insurance, Museum QR, etc.)
    if (vaultModeActive) {
      const cleanTitle = vaultTitle.trim() || VAULT_CATEGORY_META[vaultCategory].label;
      const pagesToSave =
        lastAllPageUris.length > 0
          ? lastAllPageUris
          : lastImageUri
          ? [lastImageUri]
          : [];
      setSavingScan(true);
      try {
        const now = new Date().toISOString();
        let targetTripId: string | undefined;

        if (destinationChoice === 'personal') {
          targetTripId = undefined;
        } else if (destinationChoice === 'existing' && selectedTripId) {
          targetTripId = selectedTripId;
        } else {
          const today = new Date().toISOString().slice(0, 10);
          targetTripId = generateId('trip');
          addTrip({
            id: targetTripId,
            ownerId: profile?.id || 'local_user',
            title: cleanTitle,
            destinationCity: cleanTitle,
            destinationCountry: '',
            countryCode: '',
            flagEmoji: VAULT_CATEGORY_META[vaultCategory].emoji,
            startDate: today,
            endDate: addDays(today, 5),
            homeCurrency,
            budget: 0,
            vibe: 'city',
            isShared: false,
            coTravelers: [],
            lat: 0,
            lng: 0,
            createdAt: now,
            updatedAt: now,
          });
        }

        const docId = generateId('vlt');
        const persistedPages =
          pagesToSave.length > 0
            ? await persistVaultPages(pagesToSave, docId, targetTripId)
            : [];

        addVaultDoc({
          id: docId,
          tripId: targetTripId,
          category: vaultCategory,
          title: cleanTitle,
          referenceCode: vaultRefCode.trim().toUpperCase() || undefined,
          expiryDate: vaultExpiry.trim() || undefined,
          pageUris: persistedPages,
          isProtected: vaultProtected,
          isPinned: targetTripId ? vaultPinned : false,
          createdAt: now,
        });

        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        if (targetTripId) {
          onSavedToTrip(targetTripId);
        } else {
          Alert.alert(
            'Saved to Personal Wallet 🪪',
            `"${cleanTitle}" is now saved offline in Passport → Personal Travel Wallet.`
          );
          onClose();
        }
      } finally {
        setSavingScan(false);
      }
      return;
    }

    // Require an explicit 3-letter currency whenever a monetary amount is being saved
    // (especially when left blank on a multi-currency trip due to low OCR confidence).
    const activeAmountForValidation =
      scanResult.kind === 'boarding_pass'
        ? scanResult.ticketAmount ?? 0
        : scanResult.kind === 'receipt'
        ? scanResult.amount
        : scanResult.totalAmount;
    const activeCurrencyForValidation =
      scanResult.kind === 'boarding_pass'
        ? (scanResult.ticketCurrency || '').trim().toUpperCase()
        : (scanResult.currency || '').trim().toUpperCase();
    if (
      activeAmountForValidation > 0 &&
      !/^[A-Z]{3}$/.test(activeCurrencyForValidation)
    ) {
      Alert.alert(
        'Pick a Currency',
        'We could not detect the currency with confidence for this multi-currency trip. Please tap a currency chip or enter a 3-letter code (e.g. INR, EUR, PLN) before saving.'
      );
      return;
    }

    setSavingScan(true);
    try {
      let finalTripId = selectedTripId;
      const now = new Date().toISOString();

      if (destinationChoice === 'new' || !finalTripId) {
        const auto = getAutoTripSuggestion();
        const vibeHint =
          scanResult.kind === 'boarding_pass'
            ? lookupAirport(inferPrimaryDestinationFromLegs(getFlightLegs(scanResult)))?.city ??
              auto.city
            : auto.city;
        const inferredFromHint = inferDestinationVibe(vibeHint);
        const inferred =
          inferredFromHint.countryCode || !auto.title
            ? inferredFromHint
            : inferDestinationVibe(`${auto.title} ${vibeHint}`);
        finalTripId = generateId('trip');
        addTrip({
          id: finalTripId,
          ownerId: profile?.id || 'local_user',
          title: auto.title,
          destinationCity: vibeHint || auto.city,
          destinationCountry: inferred.country,
          countryCode: inferred.countryCode,
          flagEmoji: inferred.flag,
          startDate: auto.dateStart,
          endDate: auto.dateEnd,
          homeCurrency,
          budget: 0,
          vibe: inferred.vibe,
          isShared: false,
          coTravelers: [],
          lat: inferred.lat,
          lng: inferred.lng,
          createdAt: now,
          updatedAt: now,
        });
      }

      if (scanResult.kind === 'boarding_pass') {
        const legs = getFlightLegs(scanResult);
        legs.forEach((leg, idx) => {
          const cleanOrigin = (leg.originIata || 'TBD').trim().toUpperCase();
          const cleanDest = (leg.destIata || 'TBD').trim().toUpperCase();
          const originAp = lookupAirport(cleanOrigin);
          const destAp = lookupAirport(cleanDest);
          const legEnrich = idx === 0 ? enrichment : null;
          const durationMin = legEnrich?.durationMinutes ?? leg.estimatedDurationMin;
          const cleanTime = normalizeHmTime(leg.departureTimeHm);
          const depIso = cleanTime
            ? `${leg.flightDate}T${cleanTime}:00`
            : legEnrich?.departureTime ?? `${leg.flightDate}T00:00:00`;
          const arrIso = computeArrivalIso(depIso, durationMin);
          addFlight({
            id: generateId('flt'),
            tripId: finalTripId,
            airlineCode: leg.airlineCode,
            airlineName: leg.airlineName,
            flightNumber: leg.flightNumber.trim() || `${leg.airlineCode} Flight`,
            pnr: scanResult.pnr || undefined,
            originIata: cleanOrigin,
            originCity: originAp?.city ?? cleanOrigin,
            destIata: cleanDest,
            destCity: destAp?.city ?? cleanDest,
            departureTime: depIso,
            arrivalTime: legEnrich?.arrivalTime && !cleanTime ? legEnrich.arrivalTime : arrIso,
            durationMinutes: durationMin,
            seat: leg.seat || (idx === 0 ? scanResult.seat || undefined : undefined),
            cabinClass: leg.cabinClass || scanResult.cabinClass || undefined,
            terminal: legEnrich?.terminal,
            gate: legEnrich?.gate,
            aircraft: legEnrich?.aircraft,
            status: legEnrich?.status ?? 'scheduled',
            distanceMiles: leg.distanceMiles,
            milesEarned: leg.distanceMiles,
            loyaltyProgram: leg.loyaltyProgram,
            frequentFlyerNumber: scanResult.frequentFlyerNumber,
            enrichedOnline: Boolean(legEnrich?.enrichedOnline),
            rawBarcode: idx === 0 ? scanResult.rawBarcode || undefined : undefined,
            createdAt: now,
          });
        });

        // Log ONE single combined ticket expense for the entire booking (even when 2–4 flights are added!)
        if (scanResult.ticketAmount && scanResult.ticketAmount > 0) {
          const cleanCurr = (scanResult.ticketCurrency || '').trim().toUpperCase();
          const curr = cleanCurr.length === 3 ? cleanCurr : homeCurrency;
          const { converted, rate } = convertCurrency(
            scanResult.ticketAmount,
            curr,
            homeCurrency,
            fxRates
          );
          const routeSummary = formatFlightItinerarySummary(legs);
          const merchantLabel =
            legs.length > 1
              ? `${scanResult.airlineName.split(' ')[0]} (${legs.length} flights • ${routeSummary})`
              : `${scanResult.airlineName} (${legs[0].flightNumber})`;

          const flightExpenseDate = legs[0]?.flightDate ?? scanResult.flightDate;
          addExpense({
            id: generateId('exp'),
            tripId: finalTripId,
            merchant: merchantLabel,
            category: 'flights',
            localAmount: scanResult.ticketAmount,
            localCurrency: curr,
            homeAmount: converted,
            homeCurrency,
            fxRateUsed: rate,
            expenseDate: flightExpenseDate,
            fxDate: resolveDefaultFxDate(flightExpenseDate, undefined, scanResult.bookingDate),
            receiptUri: scanResult.imageUri,
            receiptRawText: scanResult.rawText,
            createdAt: now,
          });
        }
      } else if (scanResult.kind === 'transport') {
        const cleanCurr = (scanResult.currency || '').trim().toUpperCase();
        const curr = cleanCurr.length === 3 ? cleanCurr : homeCurrency;
        const { converted: homeCost } =
          scanResult.totalAmount > 0
            ? convertCurrency(scanResult.totalAmount, curr, homeCurrency, fxRates)
            : { converted: 0 };
        const modeLabel = TRANSPORT_MODE_META[scanResult.mode].label;
        addTransport({
          id: generateId('trn'),
          tripId: finalTripId,
          mode: scanResult.mode,
          title: `${scanResult.operatorName || modeLabel}${
            scanResult.seatOrVehicle && scanResult.mode === 'rental_car'
              ? ` • ${scanResult.seatOrVehicle}`
              : ''
          }`,
          operatorName: scanResult.operatorName || undefined,
          referenceCode: scanResult.referenceCode || undefined,
          origin: scanResult.origin || 'Start',
          destination: scanResult.destination || 'Destination',
          startDate: scanResult.startDate,
          endDate: scanResult.endDate || undefined,
          seatOrVehicle: scanResult.seatOrVehicle || undefined,
          costAmount: scanResult.totalAmount > 0 ? scanResult.totalAmount : undefined,
          currency: scanResult.totalAmount > 0 ? curr : undefined,
          homeCost: scanResult.totalAmount > 0 ? homeCost : undefined,
          fxDate:
            scanResult.totalAmount > 0
              ? resolveDefaultFxDate(scanResult.startDate)
              : undefined,
          createdAt: now,
        });
      } else if (scanResult.kind === 'hotel') {
        const cleanCurr = (scanResult.currency || '').trim().toUpperCase();
        const curr = cleanCurr.length === 3 ? cleanCurr : homeCurrency;
        const { converted } = convertCurrency(
          scanResult.totalAmount,
          curr,
          homeCurrency,
          fxRates
        );
        addStay({
          id: generateId('stay'),
          tripId: finalTripId,
          name: scanResult.hotelName.trim() || 'Scanned Stay',
          stayType: 'hotel',
          address: scanResult.address?.trim() || undefined,
          confirmationCode: scanResult.confirmationCode,
          checkIn: scanResult.checkIn,
          checkOut: scanResult.checkOut,
          nights: scanResult.nights,
          costCash: scanResult.totalAmount,
          currency: curr,
          homeCost: converted,
          fxDate: resolveDefaultFxDate(scanResult.checkIn),
          pointsRedeemed: 0,
          receiptUri: scanResult.imageUri,
          createdAt: now,
        });
      } else {
        const cleanCurr = (scanResult.currency || '').trim().toUpperCase();
        const curr = cleanCurr.length === 3 ? cleanCurr : homeCurrency;
        const { converted, rate } = convertCurrency(
          scanResult.amount,
          curr,
          homeCurrency,
          fxRates
        );
        addExpense({
          id: generateId('exp'),
          tripId: finalTripId,
          merchant: scanResult.merchant,
          category: scanResult.category,
          localAmount: scanResult.amount,
          localCurrency: curr,
          homeAmount: converted,
          homeCurrency,
          fxRateUsed: rate,
          expenseDate: scanResult.date,
          fxDate: resolveDefaultFxDate(scanResult.date),
          paymentMethod: receiptPaymentMethod?.trim() || undefined,
          receiptUri: scanResult.imageUri,
          receiptRawText: scanResult.rawText,
          isShared: targetTripIsCollab ? receiptIsShared : false,
          authorId: profile?.id,
          authorName: profile?.displayName,
          createdAt: now,
        });
        setReceiptIsShared(false);
        setReceiptPaymentMethod(undefined);
      }

      // Optional 1-tap "Also save document pages to Travel Vault" for Flights, Stays & Transports
      if (
        alsoSaveToVault &&
        scanResult.kind !== 'receipt' &&
        lastAllPageUris.length > 0
      ) {
        const vaultDocId = generateId('vlt');
        const persistedPages = await persistVaultPages(lastAllPageUris, vaultDocId, finalTripId);
        const autoVaultCategory: VaultDocCategory =
          scanResult.kind === 'hotel'
            ? 'voucher'
            : scanResult.kind === 'transport' && scanResult.mode === 'rental_car'
            ? 'rental'
            : 'ticket_qr';
        const autoVaultTitle =
          scanResult.kind === 'hotel'
            ? `${scanResult.hotelName.trim() || 'Hotel'} Voucher`
            : scanResult.kind === 'boarding_pass'
            ? `${scanResult.flightNumber} (${scanResult.originIata}→${scanResult.destIata})`
            : `${scanResult.operatorName || TRANSPORT_MODE_META[scanResult.mode].label} Ticket`;
        const autoVaultRef =
          scanResult.kind === 'hotel'
            ? scanResult.confirmationCode
            : scanResult.kind === 'boarding_pass'
            ? scanResult.pnr || undefined
            : scanResult.referenceCode;

        addVaultDoc({
          id: vaultDocId,
          tripId: finalTripId,
          category: autoVaultCategory,
          title: autoVaultTitle,
          referenceCode: autoVaultRef,
          pageUris: persistedPages,
          isProtected: false,
          isPinned: true,
          createdAt: now,
        });
      }

      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      onSavedToTrip(finalTripId);
    } finally {
      setSavingScan(false);
    }
  };

  const autoSuggestion = getAutoTripSuggestion();
  const candidateFallbackCurrency =
    selectedTripCurrencies.length === 1 ? selectedTripCurrencies[0] : homeCurrency;
  const moneyCandidates = useMemo(
    () =>
      lastRawOcrText
        ? extractMoneyCandidates(lastRawOcrText, candidateFallbackCurrency, 4)
        : [],
    [lastRawOcrText, candidateFallbackCurrency]
  );
  const needsCurrencyPick = !ocrCurrencyConfident && selectedTripCurrencies.length > 1;
  const showCameraStage = !scanResult || appendingPage;

  if (bulkReviewOpen && bulkDrafts.length > 0) {
    return (
      <BulkBillReviewView
        drafts={bulkDrafts}
        trips={trips}
        selectedTripId={bulkTripId}
        onSelectTrip={handleSelectBulkTrip}
        tripCurrencies={bulkTripCurrencies}
        homeCurrency={homeCurrency}
        fxRates={fxRates}
        isCollabTrip={bulkTargetTripIsCollab}
        allShared={bulkAllShared}
        onToggleAllShared={setBulkAllShared}
        appliedBatchCategory={appliedBatchCategory}
        onApplyCategoryToAll={handleApplyBatchCategory}
        batchPaymentMethod={bulkBatchPaymentMethod}
        onChangeBatchPaymentMethod={setBulkBatchPaymentMethod}
        customPaymentMethods={customPaymentMethods}
        onAddCustomPaymentMethod={addCustomPaymentMethod}
        onRemoveCustomPaymentMethod={removeCustomPaymentMethod}
        onUpdateDraft={handleUpdateBulkDraft}
        onRemoveDraft={handleRemoveBulkDraft}
        onRotateDraft={handleRotateBulkDraft}
        rotatingDraftId={rotatingBulkDraftId}
        onAiCleanDraft={onDeviceAiReady ? handleAiCleanBulkDraft : undefined}
        aiCleaningDraftId={aiCleaningBulkDraftId}
        onAddMoreCamera={() => {
          setCaptureBatchMode(true);
          setCameraMode('document');
          setBulkReviewOpen(false);
        }}
        onAddMoreGallery={() => handlePickScreenshots(true)}
        onBack={() => {
          setCaptureBatchMode(true);
          setCameraMode('document');
          setBulkReviewOpen(false);
        }}
        onSaveAll={handleSaveBulkBills}
        saving={bulkSaving}
        saveProgress={bulkSaveProgress}
      />
    );
  }

  return (
    <View style={styles.root}>
      {/* Top Bar */}
      <View style={styles.topRow}>
        <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
          <Text style={styles.closeBtnText}>✕ Close</Text>
        </TouchableOpacity>
        <Text
          style={styles.headerTitle}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.82}
        >
          📷 Smart Scan
        </Text>
        <View style={styles.offlineTag}>
          <Text style={styles.offlineTagText}>🔒 100% Offline</Text>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.content,
          keyboardHeight > 0 && { paddingBottom: keyboardHeight + 64 },
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        {showCameraStage ? (
          <>
            {/* Stitching Banner when capturing Part 2 of a long receipt */}
            {appendingPage && (
              <View style={styles.appendBanner}>
                <Text style={styles.appendBannerText}>
                  📄 Scanning Page {scannedPagesCount + 1} — capture the bottom half of your receipt & we'll merge it!
                </Text>
                <TouchableOpacity onPress={() => setAppendingPage(false)}>
                  <Text style={styles.appendCancel}>Back</Text>
                </TouchableOpacity>
              </View>
            )}

            {/* Adaptive Camera Mode Switcher: Tall Receipt/Doc vs Wide Boarding Pass */}
            <View style={styles.modeSwitchBar}>
              <TouchableOpacity
                onPress={() => {
                  setCameraMode('document');
                  Haptics.selectionAsync().catch(() => {});
                }}
                style={[
                  styles.modePill,
                  cameraMode === 'document' && styles.modePillActive,
                ]}
                activeOpacity={0.85}
              >
                <Text
                  style={[
                    styles.modePillText,
                    cameraMode === 'document' && styles.modePillTextActive,
                  ]}
                  numberOfLines={1}
                >
                  🧾 Receipt / Doc
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => {
                  setCameraMode('boarding_pass');
                  setCaptureBatchMode(false);
                  setBarcodeEnabled(true);
                  Haptics.selectionAsync().catch(() => {});
                }}
                style={[
                  styles.modePill,
                  cameraMode === 'boarding_pass' && styles.modePillActive,
                ]}
                activeOpacity={0.85}
              >
                <Text
                  style={[
                    styles.modePillText,
                    cameraMode === 'boarding_pass' && styles.modePillTextActive,
                  ]}
                  numberOfLines={1}
                >
                  ✈️ Boarding Pass
                </Text>
              </TouchableOpacity>
            </View>

            {/* Single vs. Batch Shoot Toggle for Receipt / Doc mode */}
            {cameraMode === 'document' && !appendingPage && (
              <View style={styles.batchToggleRow}>
                <TouchableOpacity
                  onPress={() => {
                    setCaptureBatchMode(false);
                    Haptics.selectionAsync().catch(() => {});
                  }}
                  style={[
                    styles.batchTogglePill,
                    !captureBatchMode && styles.batchTogglePillActive,
                  ]}
                  activeOpacity={0.85}
                >
                  <Text
                    style={[
                      styles.batchToggleText,
                      !captureBatchMode && styles.batchToggleTextActive,
                    ]}
                  >
                    1️⃣ Single Bill
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => {
                    setCaptureBatchMode(true);
                    Haptics.selectionAsync().catch(() => {});
                  }}
                  style={[
                    styles.batchTogglePill,
                    captureBatchMode && styles.batchTogglePillActive,
                  ]}
                  activeOpacity={0.85}
                >
                  <Text
                    style={[
                      styles.batchToggleText,
                      captureBatchMode && styles.batchToggleTextActive,
                    ]}
                  >
                    📚 Batch Shoot (up to {MAX_BULK_BILLS})
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            {/* ADAPTIVE LIVE CAMERA VIEWFINDER */}
            <View
              style={[
                styles.cameraCard,
                cameraMode === 'document'
                  ? styles.cameraCardTall
                  : styles.cameraCardWide,
              ]}
            >
              {permission?.granted ? (
                <View
                  style={styles.camera}
                  onLayout={(e) => {
                    const { width, height } = e.nativeEvent.layout;
                    if (
                      width > 0 &&
                      height > 0 &&
                      (Math.abs(width - cameraViewSize.width) > 1 ||
                        Math.abs(height - cameraViewSize.height) > 1)
                    ) {
                      setCameraViewSize({ width, height });
                    }
                  }}
                >
                  <CameraView
                    ref={cameraRef}
                    style={StyleSheet.absoluteFill}
                    mode="picture"
                    facing="back"
                    enableTorch={torchOn}
                    onCameraReady={() => setCameraReady(true)}
                    barcodeScannerSettings={{
                      barcodeTypes: ['pdf417', 'aztec', 'qr', 'datamatrix'],
                    }}
                    onBarcodeScanned={
                      cameraMode === 'boarding_pass' && barcodeEnabled
                        ? handleBarcodeScanned
                        : undefined
                    }
                  />

                  {/* Torch / Flashlight Toggle for Dim Restaurants */}
                  <TouchableOpacity
                    onPress={() => {
                      setTorchOn((t) => !t);
                      Haptics.selectionAsync().catch(() => {});
                    }}
                    style={[styles.torchBtn, torchOn && styles.torchBtnActive]}
                    activeOpacity={0.85}
                  >
                    <Text style={styles.torchText}>{torchOn ? '🔦 On' : '🔦 Flash'}</Text>
                  </TouchableOpacity>

                  {/* Mode-Specific Guide Overlay */}
                  {cameraMode === 'document' ? (() => {
                    const mask = getDocumentMaskFrame(
                      cameraViewSize.width,
                      cameraViewSize.height
                    );
                    return (
                      <View style={StyleSheet.absoluteFill} pointerEvents="none">
                        {/* Top semi-opaque mask */}
                        <View
                          style={[
                            styles.maskBand,
                            { top: 0, left: 0, right: 0, height: mask.topInset },
                          ]}
                        />
                        {/* Left semi-opaque mask */}
                        <View
                          style={[
                            styles.maskBand,
                            {
                              top: mask.topInset,
                              left: 0,
                              width: mask.sideInset,
                              height: mask.height,
                            },
                          ]}
                        />
                        {/* Right semi-opaque mask */}
                        <View
                          style={[
                            styles.maskBand,
                            {
                              top: mask.topInset,
                              right: 0,
                              width: mask.sideInset,
                              height: mask.height,
                            },
                          ]}
                        />
                        {/* Bottom semi-opaque mask with framing hint */}
                        <View
                          style={[
                            styles.maskBand,
                            styles.maskBottomBand,
                            {
                              left: 0,
                              right: 0,
                              bottom: 0,
                              height: mask.bottomInset,
                            },
                          ]}
                        >
                          <Text style={styles.maskHintText} numberOfLines={1}>
                            {captureBatchMode
                              ? `Batch (${bulkDrafts.length}/${MAX_BULK_BILLS}) · Only inside bright box is scanned 📚`
                              : 'Keep bill inside bright box — outside is ignored 🧾'}
                          </Text>
                        </View>

                        {/* Bright Cutout Frame + Corner Brackets */}
                        <View
                          style={[
                            styles.docCutoutFrame,
                            {
                              top: mask.y,
                              left: mask.x,
                              width: mask.width,
                              height: mask.height,
                            },
                          ]}
                        >
                          <View style={[styles.cornerBracket, styles.cornerTL]} />
                          <View style={[styles.cornerBracket, styles.cornerTR]} />
                          <View style={[styles.cornerBracket, styles.cornerBL]} />
                          <View style={[styles.cornerBracket, styles.cornerBR]} />
                        </View>
                      </View>
                    );
                  })() : (
                    <View style={styles.reticleWrap} pointerEvents="none">
                      <View style={styles.reticle} />
                      <Text style={styles.reticleHint}>
                        Point at boarding pass barcode — auto-scans live ✈️
                      </Text>
                    </View>
                  )}
                </View>
              ) : (
                <View style={styles.permBox}>
                  <Text style={{ fontSize: 34 }}>📷</Text>
                  <Text style={styles.permTitle}>Camera Permission Needed</Text>
                  <Text style={styles.permSub}>
                    Snap tall hotel folios, restaurant bills, or live boarding passes—or import PDFs & bulk gallery photos below without camera!
                  </Text>
                  <TouchableOpacity onPress={requestPermission} style={styles.permBtn}>
                    <Text style={styles.permBtnText}>Enable Camera</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>

            {/* Primary Live Snap CTA */}
            <TouchableOpacity
              onPress={handleSnapLiveCamera}
              disabled={processing || batchSnapping || (Boolean(permission?.granted) && !cameraReady)}
              activeOpacity={0.9}
            >
              <LinearGradient
                colors={['#F97316', '#F43F5E']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={[styles.snapPrimaryBtn, (processing || batchSnapping) && { opacity: 0.7 }]}
              >
                <Text style={styles.snapPrimaryText}>
                  {batchSnapping
                    ? '📸 Capturing bill…'
                    : processing
                    ? '⏳ Scanning…'
                    : appendingPage
                    ? `📸 Snap Page ${scannedPagesCount + 1} & Merge`
                    : captureBatchMode && cameraMode === 'document'
                    ? `📸 Snap Bill #${bulkDrafts.length + 1} (Keep Shooting)`
                    : cameraMode === 'document'
                    ? '📸 Snap Receipt / Document'
                    : '📸 Snap Boarding Pass / Confirmation'}
                </Text>
              </LinearGradient>
            </TouchableOpacity>

            {/* LIVE BATCH QUEUE TRAY (visible as soon as 1+ bill is queued!) */}
            {bulkDrafts.length > 0 && (
              <View style={styles.batchTrayCard}>
                <View style={styles.batchTrayHeader}>
                  <Text style={styles.batchTrayTitle}>
                    📚 {bulkDrafts.length} {bulkDrafts.length === 1 ? 'Bill' : 'Bills'} Queued
                  </Text>
                  <TouchableOpacity
                    onPress={() => {
                      setBulkReviewOpen(true);
                      Haptics.selectionAsync().catch(() => {});
                    }}
                    style={styles.batchReviewBtn}
                    activeOpacity={0.88}
                  >
                    <Text style={styles.batchReviewBtnText}>
                      Review {bulkDrafts.length} →
                    </Text>
                  </TouchableOpacity>
                </View>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.batchThumbStrip}
                >
                  {bulkDrafts.map((d) => {
                    const isReading = d.status === 'queued' || d.status === 'scanning';
                    const ready = isDraftReadyToSave(d);
                    return (
                      <View key={d.id} style={styles.batchThumbWrap}>
                        <Image source={{ uri: d.sourceUri }} style={styles.batchThumbImg} />
                        <TouchableOpacity
                          onPress={() => handleRemoveBulkDraft(d.id)}
                          style={styles.batchThumbDel}
                          hitSlop={6}
                        >
                          <Text style={styles.batchThumbDelText}>✕</Text>
                        </TouchableOpacity>
                        <View
                          style={[
                            styles.batchThumbStatus,
                            isReading
                              ? styles.batchStatusReading
                              : ready
                              ? styles.batchStatusReady
                              : styles.batchStatusWarn,
                          ]}
                        >
                          <Text style={styles.batchThumbStatusText}>
                            {isReading ? '⏳' : ready ? '✓' : '!'}
                          </Text>
                        </View>
                      </View>
                    );
                  })}
                </ScrollView>
              </View>
            )}

            {processing && (
              <View style={styles.loadingBanner}>
                <ActivityIndicator color={colors.coral} />
                <Text style={styles.loadingText}>
                  {statusMessage || 'Reading & extracting travel details…'}
                </Text>
              </View>
            )}

            {/* ZERO-TYPING DIGITAL IMPORT DOCK */}
            <View style={styles.importCard}>
              <Text style={styles.importTitle}>⚡ Or Import Digitally (Zero Typing)</Text>
              <View style={styles.importGrid}>
                <TouchableOpacity
                  onPress={handleImportPdf}
                  disabled={processing}
                  style={styles.importTile}
                  activeOpacity={0.85}
                >
                  <Text style={styles.importEmoji}>📄</Text>
                  <Text style={styles.importLabel}>PDF / File</Text>
                  <Text style={styles.importSub} numberOfLines={1}>
                    Tickets & hotels
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={() => handlePickScreenshots(false)}
                  disabled={processing}
                  style={styles.importTile}
                  activeOpacity={0.85}
                >
                  <Text style={styles.importEmoji}>🖼️</Text>
                  <Text style={styles.importLabel}>Gallery / Bulk</Text>
                  <Text style={styles.importSub} numberOfLines={1}>
                    Pick 1–20 bills
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={handleOpenPasteModal}
                  disabled={processing}
                  style={styles.importTile}
                  activeOpacity={0.85}
                >
                  <Text style={styles.importEmoji}>📋</Text>
                  <Text style={styles.importLabel}>Paste Text</Text>
                  <Text style={styles.importSub} numberOfLines={1}>
                    Email / SMS
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Android Share Sheet Pro Tip */}
            <View style={styles.shareTipBox}>
              <Text style={styles.shareTipText}>
                💡 <Text style={styles.bold}>Fastest trick:</Text> Select up to <Text style={styles.bold}>20 bill photos</Text> in Gallery/Photos (or open any hotel/flight PDF) and tap <Text style={styles.bold}>Share → Wanderer's Ledger</Text> to auto-fill in bulk!
              </Text>
            </View>
          </>
        ) : (
          /* STEP 2: EDITABLE 1-TAP REVIEW SHEET */
          <View style={styles.reviewWrap}>
            <View style={styles.detectedCard}>
              <View style={styles.rowBetween}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.detectedBadge}>
                    {vaultModeActive
                      ? '🔐 TRAVEL VAULT DOCUMENT'
                      : scanResult.kind === 'boarding_pass'
                      ? getFlightLegs(scanResult).length > 1
                        ? `✈️ ${getFlightLegs(scanResult).length} FLIGHTS READ`
                        : scanResult.source === 'ocr'
                        ? '✈️ FLIGHT BOOKING READ'
                        : '✈️ BOARDING PASS DECODED'
                      : scanResult.kind === 'transport'
                      ? `${TRANSPORT_MODE_META[scanResult.mode].emoji} ${TRANSPORT_MODE_META[scanResult.mode].label.toUpperCase()} READ`
                      : scanResult.kind === 'hotel'
                      ? '🏨 HOTEL CONFIRMATION READ'
                      : '🧾 RECEIPT READ'}
                  </Text>
                  {sourceSummary ? (
                    <Text style={styles.sourceChipText}>
                      {sourceSummary}
                      {aiCleanedBadge ? ' • ✨ AI CLEANED' : ''}
                    </Text>
                  ) : null}
                </View>

                <View style={styles.reviewHeaderBtns}>
                  {'imageUri' in scanResult && scanResult.imageUri && (
                    <TouchableOpacity
                      onPress={() => {
                        Haptics.selectionAsync().catch(() => {});
                        handleRotateSingleScan();
                      }}
                      disabled={processing}
                      style={styles.addPageBtn}
                      accessibilityLabel="Rotate image 90 degrees and re-scan"
                    >
                      <Text style={styles.addPageBtnText}>↻ 90°</Text>
                    </TouchableOpacity>
                  )}
                  {lastRawOcrText && (
                    <TouchableOpacity
                      onPress={() => {
                        setCameraMode('document');
                        setAppendingPage(true);
                      }}
                      style={styles.addPageBtn}
                    >
                      <Text style={styles.addPageBtnText}>+ Page</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    onPress={() => {
                      setScanResult(null);
                      setEnrichment(null);
                      setLastRawOcrText(null);
                      setLastAllPageUris([]);
                      setSourceSummary('');
                      setScannedPagesCount(0);
                      setAiCleanedBadge(false);
                      setShowRawText(false);
                      setVaultModeActive(false);
                      setAlsoSaveToVault(false);
                    }}
                  >
                    <Text style={styles.rescanLink}>↺ Re-scan</Text>
                  </TouchableOpacity>
                </View>
              </View>

              {/* 1-tap document type override + 5th Vault Doc pill + Optional Phase-2 AI Clean */}
              {lastRawOcrText && (
                <View style={styles.typeSwitchRow}>
                  {(
                    [
                      { id: 'flight', label: '✈️ Flight', active: !vaultModeActive && scanResult.kind === 'boarding_pass' },
                      { id: 'transport', label: '🚆 Travel', active: !vaultModeActive && scanResult.kind === 'transport' },
                      { id: 'hotel', label: '🏨 Hotel', active: !vaultModeActive && scanResult.kind === 'hotel' },
                      { id: 'receipt', label: '🧾 Spend', active: !vaultModeActive && scanResult.kind === 'receipt' },
                    ] as const
                  ).map((item) => (
                    <TouchableOpacity
                      key={item.id}
                      onPress={() => handleSwitchParsedKind(item.id)}
                      style={[
                        styles.typeSwitchChip,
                        item.active && styles.typeSwitchChipActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.typeSwitchText,
                          item.active && { color: '#FFFFFF' },
                        ]}
                      >
                        {item.label}
                      </Text>
                    </TouchableOpacity>
                  ))}

                  <TouchableOpacity
                    onPress={() => {
                      setVaultModeActive(true);
                      Haptics.selectionAsync().catch(() => {});
                    }}
                    style={[
                      styles.typeSwitchChip,
                      vaultModeActive && styles.typeSwitchChipActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.typeSwitchText,
                        vaultModeActive && { color: '#FFFFFF' },
                      ]}
                    >
                      🔐 Vault Doc
                    </Text>
                  </TouchableOpacity>

                  {!vaultModeActive &&
                    (onDeviceAiReady ||
                      Boolean(
                        process.env.EXPO_PUBLIC_SUPABASE_URL &&
                          process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY
                      )) && (
                      <TouchableOpacity
                        onPress={handleAiClean}
                        disabled={aiCleaning}
                        style={styles.aiCleanChip}
                        activeOpacity={0.85}
                      >
                        {aiCleaning ? (
                          <ActivityIndicator size="small" color={isDark ? '#E9D5FF' : '#6D28D9'} />
                        ) : (
                          <Text style={styles.aiCleanText}>🪄 AI Clean</Text>
                        )}
                      </TouchableOpacity>
                    )}
                </View>
              )}

              {vaultModeActive && (
                <View style={{ gap: 8 }}>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={{ gap: 6, paddingVertical: 2 }}
                  >
                    {VAULT_CATEGORIES_LIST.map((cat) => {
                      const active = vaultCategory === cat.id;
                      return (
                        <TouchableOpacity
                          key={cat.id}
                          onPress={() => {
                            setVaultCategory(cat.id);
                            if (cat.defaultProtected) setVaultProtected(true);
                            Haptics.selectionAsync().catch(() => {});
                          }}
                          style={[
                            styles.typeSwitchChip,
                            active && styles.typeSwitchChipActive,
                          ]}
                        >
                          <Text
                            style={[
                              styles.typeSwitchText,
                              active && { color: '#FFFFFF' },
                            ]}
                          >
                            {cat.emoji} {cat.label}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>

                  <EditableField
                    label="Document Title"
                    value={vaultTitle}
                    placeholder="e.g. Schengen Visa, Travel Insurance"
                    onChangeText={setVaultTitle}
                  />

                  <View style={styles.editRow}>
                    <EditableField
                      label="Ref / Policy #"
                      value={vaultRefCode}
                      placeholder="Optional"
                      autoCapitalize="characters"
                      onChangeText={(v) => setVaultRefCode(v.toUpperCase())}
                    />
                    <DatePickerField
                      label="Valid Until (Opt)"
                      value={vaultExpiry}
                      onChange={setVaultExpiry}
                      compact
                    />
                  </View>

                  <View style={styles.vaultTogglesRow}>
                    <TouchableOpacity
                      onPress={() => {
                        setVaultProtected((v) => !v);
                        Haptics.selectionAsync().catch(() => {});
                      }}
                      style={[
                        styles.vaultToggleChip,
                        vaultProtected && styles.vaultToggleChipActive,
                      ]}
                      activeOpacity={0.85}
                    >
                      <Text
                        style={[
                          styles.vaultToggleChipText,
                          vaultProtected && styles.vaultToggleChipTextActive,
                        ]}
                      >
                        {vaultProtected ? '🔒 Biometric Lock ON' : '🔓 Biometric Lock OFF'}
                      </Text>
                    </TouchableOpacity>

                    {destinationChoice !== 'personal' && (
                      <TouchableOpacity
                        onPress={() => {
                          setVaultPinned((v) => !v);
                          Haptics.selectionAsync().catch(() => {});
                        }}
                        style={[
                          styles.vaultToggleChip,
                          vaultPinned && styles.vaultToggleChipActive,
                        ]}
                        activeOpacity={0.85}
                      >
                        <Text
                          style={[
                            styles.vaultToggleChipText,
                            vaultPinned && styles.vaultToggleChipTextActive,
                          ]}
                        >
                          {vaultPinned ? '📌 Pinned to Today' : '📌 Pin to Today'}
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>

                  <View style={styles.routeNoteBox}>
                    <Text style={styles.routeNoteText}>
                      🔐 Saves {Math.max(1, lastAllPageUris.length || (lastImageUri ? 1 : 0))}{' '}
                      {Math.max(1, lastAllPageUris.length || (lastImageUri ? 1 : 0)) === 1
                        ? 'page'
                        : 'pages'}{' '}
                      offline to your Travel Vault &amp; private Drive backup
                    </Text>
                  </View>
                </View>
              )}

              {!vaultModeActive && scanResult.kind === 'boarding_pass' && (() => {
                const flightLegs = getFlightLegs(scanResult);
                const isMultiLeg = flightLegs.length > 1;
                const totalMiles = flightLegs.reduce((sum, l) => sum + (l.distanceMiles || 0), 0);
                const routeHeadline = isMultiLeg
                  ? formatFlightItinerarySummary(flightLegs)
                  : `${scanResult.airlineName.split(' ')[0]} ${scanResult.flightNumber} (${scanResult.originIata} → ${scanResult.destIata})`;
                const activeFareCurr =
                  (scanResult.ticketCurrency || '').length === 3
                    ? scanResult.ticketCurrency!
                    : homeCurrency;

                return (
                  <View style={{ gap: 8 }}>
                    <Text style={styles.detectedTitle}>{routeHeadline}</Text>

                    {!isMultiLeg ? (
                      <>
                        <View style={styles.editRow}>
                          <EditableField
                            label="Flight #"
                            value={scanResult.flightNumber}
                            autoCapitalize="characters"
                            onChangeText={(v) => updateFlightField({ flightNumber: v.toUpperCase() })}
                          />
                          <EditableField
                            label="PNR / Ref"
                            value={scanResult.pnr}
                            placeholder="Optional"
                            autoCapitalize="characters"
                            onChangeText={(v) => updateFlightField({ pnr: v.toUpperCase() })}
                          />
                        </View>

                        <View style={styles.editRow}>
                          <EditableField
                            label="From (IATA)"
                            value={scanResult.originIata}
                            autoCapitalize="characters"
                            onChangeText={(v) =>
                              updateFlightField({ originIata: v.toUpperCase().slice(0, 3) })
                            }
                          />
                          <EditableField
                            label="To (IATA)"
                            value={scanResult.destIata}
                            autoCapitalize="characters"
                            onChangeText={(v) =>
                              updateFlightField({ destIata: v.toUpperCase().slice(0, 3) })
                            }
                          />
                        </View>

                        <View style={styles.editRow}>
                          <DatePickerField
                            label="Flight Date"
                            value={scanResult.flightDate}
                            onChange={(v) => updateFlightField({ flightDate: v })}
                            compact
                          />
                          <EditableField
                            label="Time (24h)"
                            value={scanResult.departureTimeHm ?? ''}
                            placeholder="HH:MM"
                            keyboardType="number-pad"
                            onChangeText={(v) =>
                              updateFlightField({
                                departureTimeHm: formatTimeHmInput(
                                  v,
                                  scanResult.departureTimeHm ?? ''
                                ),
                              })
                            }
                          />
                        </View>
                      </>
                    ) : (
                      <>
                        <EditableField
                          label="Shared PNR / Booking Ref"
                          value={scanResult.pnr}
                          placeholder="Optional"
                          autoCapitalize="characters"
                          onChangeText={(v) => updateFlightField({ pnr: v.toUpperCase() })}
                        />

                        {flightLegs.map((leg, idx) => (
                          <View key={`leg-${idx}`} style={styles.legCard}>
                            <View style={styles.legHeaderRow}>
                              <Text style={styles.legHeaderTitle}>
                                ✈️ Flight {idx + 1} • {leg.originIata || '???'} → {leg.destIata || '???'}
                                {leg.distanceMiles > 0
                                  ? ` (${formatFlightDistance(leg.distanceMiles, distanceUnit)})`
                                  : ''}
                              </Text>
                              <TouchableOpacity
                                onPress={() => removeFlightLeg(idx)}
                                style={styles.legRemoveBtn}
                              >
                                <Text style={styles.legRemoveText}>✕</Text>
                              </TouchableOpacity>
                            </View>

                            <View style={styles.editRow}>
                              <EditableField
                                label="Flight #"
                                value={leg.flightNumber}
                                autoCapitalize="characters"
                                onChangeText={(v) =>
                                  updateFlightLeg(idx, { flightNumber: v.toUpperCase() })
                                }
                              />
                              <EditableField
                                label="From"
                                value={leg.originIata}
                                autoCapitalize="characters"
                                onChangeText={(v) =>
                                  updateFlightLeg(idx, { originIata: v.toUpperCase().slice(0, 3) })
                                }
                              />
                              <EditableField
                                label="To"
                                value={leg.destIata}
                                autoCapitalize="characters"
                                onChangeText={(v) =>
                                  updateFlightLeg(idx, { destIata: v.toUpperCase().slice(0, 3) })
                                }
                              />
                            </View>

                            <View style={styles.editRow}>
                              <DatePickerField
                                label={`Flight ${idx + 1} Date`}
                                value={leg.flightDate}
                                onChange={(v) => updateFlightLeg(idx, { flightDate: v })}
                                compact
                              />
                              <EditableField
                                label="Time (24h)"
                                value={leg.departureTimeHm ?? ''}
                                placeholder="HH:MM"
                                keyboardType="number-pad"
                                onChangeText={(v) =>
                                  updateFlightLeg(idx, {
                                    departureTimeHm: formatTimeHmInput(
                                      v,
                                      leg.departureTimeHm ?? ''
                                    ),
                                  })
                                }
                              />
                            </View>
                          </View>
                        ))}
                      </>
                    )}

                    <TouchableOpacity
                      onPress={addFlightLeg}
                      style={styles.addLegBtn}
                      activeOpacity={0.85}
                    >
                      <Text style={styles.addLegBtnText}>
                        + Add {isMultiLeg ? 'another flight leg' : 'connecting / return flight'}
                      </Text>
                    </TouchableOpacity>

                    <View style={styles.editRow}>
                      <DecimalAmountField
                        label={isMultiLeg ? 'Total Ticket Fare (1 Spend Entry)' : 'Fare Paid (Optional)'}
                        value={scanResult.ticketAmount}
                        placeholder="Leave blank to skip"
                        onChangeValue={(amt) =>
                          updateFlightField({
                            ticketAmount: amt > 0 ? amt : undefined,
                            ticketCurrency:
                              amt > 0
                                ? scanResult.ticketCurrency ??
                                  (needsCurrencyPick ? '' : candidateFallbackCurrency)
                                : scanResult.ticketCurrency,
                          })
                        }
                      />
                      <EditableField
                        label={needsCurrencyPick && !(scanResult.ticketCurrency || '').trim() ? 'Currency *' : 'Currency'}
                        value={scanResult.ticketCurrency ?? ''}
                        placeholder={needsCurrencyPick ? 'Pick' : candidateFallbackCurrency}
                        autoCapitalize="characters"
                        onChangeText={(v) => {
                          setUserEditedCurrency(true);
                          updateFlightField({
                            ticketCurrency: v.toUpperCase().replace(/[^A-Z ]/g, '').slice(0, 12),
                          });
                        }}
                      />
                    </View>

                    <CurrencySuggestionsBar
                      value={scanResult.ticketCurrency ?? ''}
                      onSelect={(code) => {
                        setUserEditedCurrency(true);
                        updateFlightField({ ticketCurrency: code });
                        Haptics.selectionAsync().catch(() => {});
                      }}
                      tripCurrencies={selectedTripCurrencies}
                      homeCurrency={homeCurrency}
                      needsPick={needsCurrencyPick && Boolean(scanResult.ticketAmount)}
                    />

                    <DetectedAmountsBar
                      candidates={moneyCandidates}
                      activeAmount={scanResult.ticketAmount}
                      activeCurrency={scanResult.ticketCurrency ?? ''}
                      currencyKnown={ocrCurrencyConfident || (scanResult.ticketCurrency ?? '').length === 3}
                      onSelect={(c) => {
                        updateFlightField({
                          ticketAmount: c.amount,
                          ...(ocrCurrencyConfident ? { ticketCurrency: c.currency } : {}),
                        });
                        Haptics.selectionAsync().catch(() => {});
                      }}
                    />

                    <View style={styles.gridTwo}>
                      <InfoPair
                        label={isMultiLeg ? `Total Distance (${flightLegs.length} legs)` : 'Distance & Time'}
                        value={
                          totalMiles > 0
                            ? isMultiLeg
                              ? formatFlightDistance(totalMiles, distanceUnit)
                              : `${formatFlightDistance(totalMiles, distanceUnit)} (${formatDuration(
                                  enrichment?.durationMinutes ?? scanResult.estimatedDurationMin
                                )})`
                            : 'Enter IATA codes for distance'
                        }
                      />
                      <InfoPair
                        label={
                          scanResult.ticketAmount &&
                          scanResult.ticketAmount > 0 &&
                          activeFareCurr !== homeCurrency
                            ? `Fare in ${homeCurrency}`
                            : 'Loyalty Miles'
                        }
                        value={
                          scanResult.ticketAmount &&
                          scanResult.ticketAmount > 0 &&
                          activeFareCurr !== homeCurrency
                            ? formatMoney(
                                convertCurrency(
                                  scanResult.ticketAmount,
                                  activeFareCurr,
                                  homeCurrency,
                                  fxRates
                                ).converted,
                                homeCurrency
                              )
                            : `+${totalMiles.toLocaleString()} mi ✨`
                        }
                      />
                    </View>

                    <View style={styles.routeNoteBox}>
                      <Text style={styles.routeNoteText}>
                        ✓ Adds {isMultiLeg ? `all ${flightLegs.length} flights` : 'to Bookings timeline'}, World Map & {scanResult.loyaltyProgram}
                        {scanResult.ticketAmount && scanResult.ticketAmount > 0
                          ? ` + logs 1 ${formatMoney(scanResult.ticketAmount, activeFareCurr)} expense to Spend`
                          : ''}
                      </Text>
                    </View>
                  </View>
                );
              })()}

              {!vaultModeActive && scanResult.kind === 'transport' && (
                <View style={{ gap: 8 }}>
                  <View style={styles.typeSwitchRow}>
                    {(['train', 'bus', 'ferry', 'rental_car'] as const).map((m) => {
                      const meta = TRANSPORT_MODE_META[m];
                      const active = scanResult.mode === m;
                      return (
                        <TouchableOpacity
                          key={m}
                          onPress={() => updateTransportField({ mode: m })}
                          style={[
                            styles.typeSwitchChip,
                            active && { backgroundColor: meta.color, borderColor: meta.color },
                          ]}
                        >
                          <Text
                            style={[
                              styles.typeSwitchText,
                              active && { color: '#FFFFFF' },
                            ]}
                          >
                            {meta.emoji} {meta.label}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>

                  <EditableField
                    label={scanResult.mode === 'rental_car' ? 'Rental Company' : 'Operator / Train'}
                    value={scanResult.operatorName}
                    onChangeText={(v) => updateTransportField({ operatorName: v })}
                  />

                  <View style={styles.editRow}>
                    <EditableField
                      label={scanResult.mode === 'rental_car' ? 'Pickup' : 'From'}
                      value={scanResult.origin}
                      onChangeText={(v) => updateTransportField({ origin: v })}
                    />
                    <EditableField
                      label={scanResult.mode === 'rental_car' ? 'Drop-off' : 'To'}
                      value={scanResult.destination}
                      onChangeText={(v) => updateTransportField({ destination: v })}
                    />
                  </View>

                  <View style={styles.editRow}>
                    <DatePickerField
                      label="Start Date"
                      value={scanResult.startDate}
                      onChange={(v) => updateTransportField({ startDate: v })}
                      compact
                    />
                    <DatePickerField
                      label="End Date (Opt.)"
                      value={scanResult.endDate || scanResult.startDate}
                      onChange={(v) => updateTransportField({ endDate: v })}
                      compact
                    />
                  </View>

                  <View style={styles.editRow}>
                    <DecimalAmountField
                      label="Total Paid"
                      value={scanResult.totalAmount}
                      onChangeValue={(amt) => updateTransportField({ totalAmount: amt })}
                    />
                    <EditableField
                      label={needsCurrencyPick && !scanResult.currency.trim() ? 'Currency *' : 'Currency'}
                      value={scanResult.currency}
                      placeholder={needsCurrencyPick ? 'Pick' : candidateFallbackCurrency}
                      autoCapitalize="characters"
                      onChangeText={(v) => {
                        setUserEditedCurrency(true);
                        updateTransportField({
                          currency: v.toUpperCase().replace(/[^A-Z ]/g, '').slice(0, 12),
                        });
                      }}
                    />
                    <EditableField
                      label="PNR / Ref"
                      value={scanResult.referenceCode || ''}
                      placeholder="Optional"
                      autoCapitalize="characters"
                      onChangeText={(v) =>
                        updateTransportField({ referenceCode: v.toUpperCase() })
                      }
                    />
                  </View>

                  <CurrencySuggestionsBar
                    value={scanResult.currency}
                    onSelect={(code) => {
                      setUserEditedCurrency(true);
                      updateTransportField({ currency: code });
                      Haptics.selectionAsync().catch(() => {});
                    }}
                    tripCurrencies={selectedTripCurrencies}
                    homeCurrency={homeCurrency}
                    needsPick={needsCurrencyPick && scanResult.totalAmount > 0}
                  />

                  <DetectedAmountsBar
                    candidates={moneyCandidates}
                    activeAmount={scanResult.totalAmount}
                    activeCurrency={scanResult.currency}
                    currencyKnown={ocrCurrencyConfident || scanResult.currency.length === 3}
                    onSelect={(c) => {
                      updateTransportField({
                        totalAmount: c.amount,
                        ...(ocrCurrencyConfident ? { currency: c.currency } : {}),
                      });
                      Haptics.selectionAsync().catch(() => {});
                    }}
                  />

                  <EditableField
                    label={scanResult.mode === 'rental_car' ? 'Vehicle (Opt.)' : 'Coach / Seat (Opt.)'}
                    value={scanResult.seatOrVehicle || ''}
                    placeholder="Optional"
                    onChangeText={(v) => updateTransportField({ seatOrVehicle: v })}
                  />

                  <View style={styles.routeNoteBox}>
                    <Text style={styles.routeNoteText}>
                      ✓ Adds to your Chronological Bookings Timeline & Trip Spend overview
                    </Text>
                  </View>
                </View>
              )}

              {!vaultModeActive && scanResult.kind === 'receipt' && (
                <View style={{ gap: 8 }}>
                  <EditableField
                    label="Merchant"
                    value={scanResult.merchant}
                    onChangeText={(v) => updateReceiptField({ merchant: v })}
                  />
                  <View style={styles.editRow}>
                    <DecimalAmountField
                      label="Amount"
                      value={scanResult.amount}
                      onChangeValue={(amt) => updateReceiptField({ amount: amt })}
                    />
                    <EditableField
                      label={needsCurrencyPick && !scanResult.currency.trim() ? 'Currency *' : 'Currency'}
                      value={scanResult.currency}
                      placeholder={needsCurrencyPick ? 'Pick' : candidateFallbackCurrency}
                      autoCapitalize="characters"
                      onChangeText={(v) => {
                        setUserEditedCurrency(true);
                        updateReceiptField({
                          currency: v.toUpperCase().replace(/[^A-Z ]/g, '').slice(0, 12),
                        });
                      }}
                    />
                  </View>
                  <CurrencySuggestionsBar
                    value={scanResult.currency}
                    onSelect={(code) => {
                      setUserEditedCurrency(true);
                      updateReceiptField({ currency: code });
                      Haptics.selectionAsync().catch(() => {});
                    }}
                    tripCurrencies={selectedTripCurrencies}
                    homeCurrency={homeCurrency}
                    needsPick={needsCurrencyPick}
                  />
                  <DetectedAmountsBar
                    candidates={moneyCandidates}
                    activeAmount={scanResult.amount}
                    activeCurrency={scanResult.currency}
                    currencyKnown={ocrCurrencyConfident || scanResult.currency.length === 3}
                    onSelect={(c) => {
                      updateReceiptField({
                        amount: c.amount,
                        ...(ocrCurrencyConfident ? { currency: c.currency } : {}),
                      });
                      Haptics.selectionAsync().catch(() => {});
                    }}
                  />
                  <DatePickerField
                    label="Receipt Date"
                    value={scanResult.date}
                    onChange={(v) => updateReceiptField({ date: v })}
                    compact
                  />
                  <View style={styles.gridTwo}>
                    <InfoPair
                      label={`In ${homeCurrency}`}
                      value={
                        /^[A-Z]{3}$/.test(scanResult.currency.trim())
                          ? formatMoney(
                              convertCurrency(
                                scanResult.amount,
                                scanResult.currency.trim(),
                                homeCurrency,
                                fxRates
                              ).converted,
                              homeCurrency
                            )
                          : 'Pick currency'
                      }
                    />
                    <InfoPair
                      label="Category"
                      value={`${CATEGORY_META[scanResult.category]?.emoji ?? '✨'} ${CATEGORY_META[scanResult.category]?.label ?? scanResult.category}`}
                    />
                  </View>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={{ gap: 6, paddingVertical: 2 }}
                  >
                    {(Object.keys(CATEGORY_META) as ExpenseCategory[]).map((cat) => {
                      const meta = CATEGORY_META[cat];
                      const active = scanResult.category === cat;
                      return (
                        <TouchableOpacity
                          key={cat}
                          onPress={() => updateReceiptField({ category: cat })}
                          style={[
                            styles.typeSwitchChip,
                            active && styles.typeSwitchChipActive,
                          ]}
                        >
                          <Text
                            style={[
                              styles.typeSwitchText,
                              active && { color: '#FFFFFF' },
                            ]}
                          >
                            {meta.emoji} {meta.label}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                  <PaymentMethodPicker
                    value={receiptPaymentMethod}
                    onChange={setReceiptPaymentMethod}
                    customMethods={customPaymentMethods}
                    onAddCustom={addCustomPaymentMethod}
                    onRemoveCustom={removeCustomPaymentMethod}
                    compact
                  />
                  {targetTripIsCollab && (
                    <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
                      <TouchableOpacity
                        onPress={() => setReceiptIsShared(false)}
                        style={[
                          styles.typeSwitchChip,
                          { flex: 1, alignItems: 'center', paddingVertical: 8 },
                          !receiptIsShared && styles.typeSwitchChipActive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.typeSwitchText,
                            !receiptIsShared && { color: '#FFFFFF' },
                          ]}
                        >
                          🔒 Personal
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => setReceiptIsShared(true)}
                        style={[
                          styles.typeSwitchChip,
                          { flex: 1, alignItems: 'center', paddingVertical: 8 },
                          receiptIsShared && {
                            backgroundColor: '#15803D',
                            borderColor: '#15803D',
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.typeSwitchText,
                            receiptIsShared && { color: '#FFFFFF' },
                          ]}
                        >
                          🤝 Shared
                        </Text>
                      </TouchableOpacity>
                    </View>
                  )}
                  <View style={styles.routeNoteBox}>
                    <Text style={styles.routeNoteText}>
                      {targetTripIsCollab && receiptIsShared
                        ? '🤝 Shared with Editor co-travelers on this trip (including receipt photo)'
                        : '🔒 Tucked safely inside the Spend tab (visible only to you)'}
                    </Text>
                  </View>
                </View>
              )}

              {!vaultModeActive && scanResult.kind === 'hotel' && (
                <View style={{ gap: 8 }}>
                  <EditableField
                    label="Hotel / Stay Name"
                    value={scanResult.hotelName}
                    onChangeText={(v) => updateHotelField({ hotelName: v })}
                  />
                  <PlaceAddressHelper
                    label="Location / Address (Optional)"
                    propertyName={scanResult.hotelName}
                    regionHint={
                      scanResult.cityHint ||
                      trips.find((t) => t.id === selectedTripId)?.destinationCity
                    }
                    value={scanResult.address || ''}
                    onChangeText={(v) => updateHotelField({ address: v })}
                  />
                  <View style={styles.editRow}>
                    <DatePickerField
                      label="Check-in"
                      value={scanResult.checkIn}
                      onChange={(v) => updateHotelField({ checkIn: v })}
                      compact
                    />
                    <DatePickerField
                      label="Check-out"
                      value={scanResult.checkOut}
                      onChange={(v) => updateHotelField({ checkOut: v })}
                      compact
                    />
                  </View>
                  <View style={styles.editRow}>
                    <DecimalAmountField
                      label="Total Paid"
                      value={scanResult.totalAmount}
                      onChangeValue={(amt) => updateHotelField({ totalAmount: amt })}
                    />
                    <EditableField
                      label={needsCurrencyPick && !scanResult.currency.trim() ? 'Currency *' : 'Currency'}
                      value={scanResult.currency}
                      placeholder={needsCurrencyPick ? 'Pick' : candidateFallbackCurrency}
                      autoCapitalize="characters"
                      onChangeText={(v) => {
                        setUserEditedCurrency(true);
                        updateHotelField({
                          currency: v.toUpperCase().replace(/[^A-Z ]/g, '').slice(0, 12),
                        });
                      }}
                    />
                    <EditableField
                      label="Conf #"
                      value={scanResult.confirmationCode || ''}
                      placeholder="Optional"
                      autoCapitalize="characters"
                      onChangeText={(v) => updateHotelField({ confirmationCode: v })}
                    />
                  </View>
                  <CurrencySuggestionsBar
                    value={scanResult.currency}
                    onSelect={(code) => {
                      setUserEditedCurrency(true);
                      updateHotelField({ currency: code });
                      Haptics.selectionAsync().catch(() => {});
                    }}
                    tripCurrencies={selectedTripCurrencies}
                    homeCurrency={homeCurrency}
                    needsPick={needsCurrencyPick && scanResult.totalAmount > 0}
                  />
                  <DetectedAmountsBar
                    candidates={moneyCandidates}
                    activeAmount={scanResult.totalAmount}
                    activeCurrency={scanResult.currency}
                    currencyKnown={ocrCurrencyConfident || scanResult.currency.length === 3}
                    onSelect={(c) => {
                      updateHotelField({
                        totalAmount: c.amount,
                        ...(ocrCurrencyConfident ? { currency: c.currency } : {}),
                      });
                      Haptics.selectionAsync().catch(() => {});
                    }}
                  />
                  <View style={styles.routeNoteBox}>
                    <Text style={styles.routeNoteText}>
                      ✓ Adds to Bookings tab ({scanResult.nights} {scanResult.nights === 1 ? 'night' : 'nights'}) & Spend breakdown
                    </Text>
                  </View>
                </View>
              )}

              {/* Collapsible raw OCR text viewer */}
              {lastRawOcrText && (
                <View>
                  <TouchableOpacity
                    onPress={() => setShowRawText(!showRawText)}
                    style={styles.rawToggle}
                  >
                    <Text style={styles.rawToggleText}>
                      {showRawText ? '▾ Hide recognized text' : '▸ View recognized text'}
                    </Text>
                  </TouchableOpacity>
                  {showRawText && (
                    <View style={styles.rawBox}>
                      <Text style={styles.rawText} selectable>
                        {lastRawOcrText}
                      </Text>
                    </View>
                  )}
                </View>
              )}
            </View>

            {/* 1-TAP "ALSO SAVE TO TRAVEL VAULT" TOGGLE (for Flights, Stays & Transports) */}
            {!vaultModeActive &&
              scanResult.kind !== 'receipt' &&
              lastAllPageUris.length > 0 && (
                <TouchableOpacity
                  onPress={() => {
                    setAlsoSaveToVault((v) => !v);
                    Haptics.selectionAsync().catch(() => {});
                  }}
                  style={styles.alsoVaultCard}
                  activeOpacity={0.85}
                >
                  <View
                    style={[
                      styles.alsoVaultCheck,
                      alsoSaveToVault && styles.alsoVaultCheckActive,
                    ]}
                  >
                    {alsoSaveToVault ? <Text style={styles.alsoVaultCheckMark}>✓</Text> : null}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.alsoVaultTitle}>
                      🔐 Also save document pages to Travel Vault ({lastAllPageUris.length}{' '}
                      {lastAllPageUris.length === 1 ? 'page' : 'pages'})
                    </Text>
                    <Text style={styles.alsoVaultSub}>
                      Pins the offline PDF / ticket pages inside this trip&apos;s Bookings Vault &amp; Today Mode.
                    </Text>
                  </View>
                </TouchableOpacity>
              )}

            {/* USER CHOICE: PERSONAL WALLET (for Vault Docs) / EXISTING TRIP / CREATE NEW TRIP */}
            <View style={styles.destCard}>
              <Text style={styles.destHeader}>Where should this go?</Text>

              {vaultModeActive && (
                <TouchableOpacity
                  onPress={() => setDestinationChoice('personal')}
                  style={[
                    styles.choiceRow,
                    destinationChoice === 'personal' && styles.choiceRowActive,
                  ]}
                  activeOpacity={0.85}
                >
                  <Text style={styles.radio}>
                    {destinationChoice === 'personal' ? '●' : '○'}
                  </Text>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.choiceTitle}>🪪 Personal Travel Wallet (Passport Tab)</Text>
                    <Text style={styles.choiceSub}>
                      Evergreen across all trips — ideal for Passport copy, Insurance &amp; License
                    </Text>
                  </View>
                </TouchableOpacity>
              )}

              {trips.length > 0 && (
                <TouchableOpacity
                  onPress={() => setDestinationChoice('existing')}
                  style={[
                    styles.choiceRow,
                    destinationChoice === 'existing' && styles.choiceRowActive,
                  ]}
                  activeOpacity={0.85}
                >
                  <Text style={styles.radio}>
                    {destinationChoice === 'existing' ? '●' : '○'}
                  </Text>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.choiceTitle}>Add to an existing Trip</Text>
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={{ gap: 8, paddingTop: 8 }}
                    >
                      {trips.map((t) => {
                        const active = selectedTripId === t.id && destinationChoice === 'existing';
                        return (
                          <TouchableOpacity
                            key={t.id}
                            onPress={() => {
                              setSelectedTripId(t.id);
                              setDestinationChoice('existing');
                              if (!ocrCurrencyConfident && !userEditedCurrency && scanResult) {
                                const nextTripCurrs = getTripCurrenciesById(t.id);
                                const resolved = resolveSmartScanCurrency({
                                  ocrCurrency: null,
                                  ocrConfident: false,
                                  tripCurrencies: nextTripCurrs,
                                  homeCurrency,
                                });
                                setScanResult(applyCurrencyToScanResult(scanResult, resolved.currency));
                              }
                            }}
                            style={[styles.tripChip, active && styles.tripChipActive]}
                          >
                            <Text style={[styles.tripChipText, active && { color: '#FFFFFF' }]}>
                              {t.flagEmoji} {t.title}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </ScrollView>
                  </View>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                onPress={() => setDestinationChoice('new')}
                style={[
                  styles.choiceRow,
                  destinationChoice === 'new' && styles.choiceRowActive,
                ]}
                activeOpacity={0.85}
              >
                <Text style={styles.radio}>
                  {destinationChoice === 'new' ? '●' : '○'}
                </Text>
                <View style={{ flex: 1 }}>
                  <Text style={styles.choiceTitle}>✨ Create New Trip Automatically</Text>
                  <Text style={styles.choiceSub}>
                    “{autoSuggestion.title}” ({autoSuggestion.dateStart} → {autoSuggestion.dateEnd})
                  </Text>
                </View>
              </TouchableOpacity>
            </View>

            {/* Confirm CTA */}
            <TouchableOpacity
              onPress={handleConfirmSave}
              disabled={savingScan}
              activeOpacity={0.9}
            >
              <LinearGradient
                colors={['#F97316', '#F43F5E']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={[styles.confirmBtn, savingScan && { opacity: 0.72 }]}
              >
                <Text style={styles.confirmBtnText}>
                  {savingScan
                    ? 'Saving Offline…'
                    : vaultModeActive && destinationChoice === 'personal'
                    ? 'Save to Personal Wallet ✓'
                    : vaultModeActive
                    ? 'Save Offline to Vault ✓'
                    : `Save to ${destinationChoice === 'new' ? 'New Trip' : 'Selected Trip'} ✓`}
                </Text>
              </LinearGradient>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>

      {/* PASTE EMAIL / SMS CONFIRMATION TEXT MODAL */}
      <BottomSheetModal
        visible={pasteModal}
        title="📋 Paste Booking / Receipt Text"
        onClose={() => setPasteModal(false)}
        footer={
          <TouchableOpacity
            onPress={handleParsePastedText}
            style={styles.pastePrimaryBtn}
            activeOpacity={0.9}
          >
            <Text style={styles.pastePrimaryText}>Extract Details Automatically ✨</Text>
          </TouchableOpacity>
        }
      >
        <Text style={styles.pasteHint}>
          Copy a hotel confirmation email, airline ticket SMS, or booking summary from Gmail/WhatsApp and paste it below for 100% accurate zero-typing parsing.
        </Text>
        <TextInput
          value={pastedText}
          onChangeText={setPastedText}
          multiline
          placeholder="Paste confirmation text here..."
          placeholderTextColor={colors.inkSoft}
          style={styles.pasteInput}
        />
        <View style={styles.pasteRowBtns}>
          <TouchableOpacity
            onPress={async () => {
              const clip = await Clipboard.getStringAsync();
              if (clip) setPastedText(clip.trim());
            }}
            style={styles.pasteHelperBtn}
          >
            <Text style={styles.pasteHelperText}>📋 Paste from Clipboard</Text>
          </TouchableOpacity>
          {pastedText.length > 0 && (
            <TouchableOpacity onPress={() => setPastedText('')} style={styles.pasteClearBtn}>
              <Text style={styles.pasteClearText}>Clear</Text>
            </TouchableOpacity>
          )}
        </View>
      </BottomSheetModal>

      {/* 2-3 IMAGE SMART CHOICE MODAL: SEPARATE BILLS VS. 1 MULTI-PAGE BOOKING */}
      <BottomSheetModal
        visible={Boolean(pendingMultiChoice)}
        title={`📸 ${pendingMultiChoice?.images.length ?? 2} Photos Selected`}
        onClose={() => setPendingMultiChoice(null)}
      >
        <Text style={styles.pasteHint}>
          Are these separate bills (e.g. food or parking receipts) or multiple screenshots of one booking confirmation?
        </Text>
        <View style={styles.multiChoiceStack}>
          <TouchableOpacity
            onPress={() => {
              const choice = pendingMultiChoice;
              setPendingMultiChoice(null);
              if (choice) {
                enqueueBulkImages(choice.images, true);
              }
            }}
            style={[styles.multiChoiceBtn, styles.multiChoicePrimary]}
            activeOpacity={0.9}
          >
            <Text style={styles.multiChoiceTitlePrimary}>
              🧾 Separate Bills (Recommended)
            </Text>
            <Text style={styles.multiChoiceSubPrimary}>
              Read each photo as its own expense in the Bulk Review Queue
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={async () => {
              const choice = pendingMultiChoice;
              setPendingMultiChoice(null);
              if (!choice) return;
              setBusy(true, 'Merging screenshots into one booking…');
              try {
                await processImageBatch(
                  choice.images.map((i) => i.uri),
                  choice.sourceLabel,
                  false
                );
              } finally {
                setBusy(false);
              }
            }}
            style={styles.multiChoiceBtn}
            activeOpacity={0.9}
          >
            <Text style={styles.multiChoiceTitle}>
              📄 Pages of 1 Booking Confirmation
            </Text>
            <Text style={styles.multiChoiceSub}>
              Merge all screenshots into one hotel or flight itinerary
            </Text>
          </TouchableOpacity>
        </View>
      </BottomSheetModal>
    </View>
  );
};

const InfoPair = ({ label, value }: { label: string; value: string }) => {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.infoPair}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoVal} numberOfLines={2}>
        {value}
      </Text>
    </View>
  );
};

const EditableField = ({
  label,
  value,
  placeholder,
  keyboardType,
  autoCapitalize,
  onChangeText,
}: {
  label: string;
  value: string;
  placeholder?: string;
  keyboardType?: 'default' | 'decimal-pad' | 'number-pad';
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  onChangeText: (val: string) => void;
}) => {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.editField}>
      <Text style={styles.editLabel}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.inkSoft}
        keyboardType={keyboardType}
        autoCapitalize={autoCapitalize}
        style={styles.editInput}
      />
    </View>
  );
};

const DecimalAmountField = ({
  label,
  value,
  placeholder,
  onChangeValue,
}: {
  label: string;
  value: number | undefined;
  placeholder?: string;
  onChangeValue: (val: number) => void;
}) => {
  const [draft, setDraft] = useState(value && value > 0 ? String(value) : '');

  useEffect(() => {
    const numericDraft = parseFloat(draft.replace(/,/g, ''));
    const propVal = value && value > 0 ? value : 0;
    const currentNum = Number.isFinite(numericDraft) && numericDraft > 0 ? numericDraft : 0;
    if (currentNum !== propVal) {
      setDraft(propVal > 0 ? String(propVal) : '');
    }
  }, [value]);

  return (
    <EditableField
      label={label}
      value={draft}
      placeholder={placeholder ?? '0.00'}
      keyboardType="decimal-pad"
      onChangeText={(raw) => {
        const cleaned = raw.replace(/[^0-9.,]/g, '');
        setDraft(cleaned);
        const parsed = parseFloat(cleaned.replace(/,/g, ''));
        onChangeValue(Number.isFinite(parsed) && parsed > 0 ? parsed : 0);
      }}
    />
  );
};

const DetectedAmountsBar = ({
  candidates,
  activeAmount,
  activeCurrency,
  currencyKnown = true,
  onSelect,
}: {
  candidates: DetectedMoneyCandidate[];
  activeAmount: number | undefined;
  activeCurrency: string;
  currencyKnown?: boolean;
  onSelect: (candidate: DetectedMoneyCandidate) => void;
}) => {
  const styles = useThemedStyles(createStyles);
  if (candidates.length <= 1) return null;
  const currNorm = (activeCurrency || '').trim().toUpperCase();
  const hasValidCurr = /^[A-Z]{3}$/.test(currNorm);
  return (
    <View style={styles.candWrap}>
      <Text style={styles.candLabel}>Tap detected amount:</Text>
      <ScrollView
        horizontal
        keyboardShouldPersistTaps="handled"
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 6 }}
      >
        {candidates.map((c, idx) => {
          const isActive =
            Boolean(activeAmount) &&
            Math.abs((activeAmount ?? 0) - c.amount) < 0.01 &&
            (!hasValidCurr || !currencyKnown || currNorm === c.currency || true);
          const displayCurr = hasValidCurr ? currNorm : c.currency;
          const amountText = currencyKnown
            ? formatMoney(c.amount, displayCurr)
            : c.amount.toLocaleString(undefined, { maximumFractionDigits: 2 });
          const chipLabel = c.label ? `${c.label} · ${amountText}` : amountText;
          return (
            <TouchableOpacity
              key={`${c.currency}-${c.amount}-${idx}`}
              onPress={() => onSelect(c)}
              style={[styles.candChip, isActive && styles.candChipActive]}
              activeOpacity={0.85}
            >
              <Text style={[styles.candChipText, isActive && { color: '#FFFFFF' }]}>
                {chipLabel}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );
};

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function normalizeHmTime(raw?: string): string | null {
  if (!raw) return null;
  const m = raw.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

function computeArrivalIso(departureIso: string, durationMinutes: number): string {
  const clean = departureIso.endsWith('Z') ? departureIso : `${departureIso}Z`;
  const d = new Date(clean);
  if (Number.isNaN(d.getTime())) return departureIso;
  d.setUTCMinutes(d.getUTCMinutes() + Math.max(30, durationMinutes || 120));
  return d.toISOString().slice(0, 19);
}

const createStyles = (COLORS: ThemeColors, SHADOWS: ThemeShadows, isDark: boolean) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: COLORS.canvas },
    topRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      paddingHorizontal: 16,
      paddingVertical: 12,
    },
    closeBtn: {
      backgroundColor: COLORS.card,
      borderWidth: 1,
      borderColor: COLORS.border,
      paddingHorizontal: 13,
      paddingVertical: 8,
      borderRadius: 99,
    },
    closeBtnText: { fontSize: 12, fontWeight: '800', color: COLORS.ink },
    headerTitle: {
      fontSize: 16,
      fontWeight: '900',
      color: COLORS.ink,
      flex: 1,
      textAlign: 'center',
    },
    offlineTag: {
      backgroundColor: COLORS.emeraldSoft,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 99,
    },
    offlineTagText: { fontSize: 10, fontWeight: '900', color: COLORS.emeraldText },

    content: { paddingHorizontal: 16, paddingBottom: 48, gap: 12 },

    appendBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: COLORS.skySoft,
      borderWidth: 1,
      borderColor: COLORS.skyBorder,
      borderRadius: 14,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    appendBannerText: {
      flex: 1,
      fontSize: 12,
      fontWeight: '800',
      color: isDark ? '#93C5FD' : '#1E40AF',
      lineHeight: 16,
    },
    appendCancel: { fontSize: 12, fontWeight: '900', color: COLORS.coralDark },

    modeSwitchBar: {
      flexDirection: 'row',
      backgroundColor: COLORS.card,
      borderRadius: 16,
      padding: 4,
      gap: 4,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    modePill: {
      flex: 1,
      paddingVertical: 9,
      paddingHorizontal: 8,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    modePillActive: { backgroundColor: COLORS.navy },
    modePillText: { fontSize: 12.5, fontWeight: '800', color: COLORS.inkMuted },
    modePillTextActive: { color: '#FFFFFF' },

    cameraCard: {
      borderRadius: 24,
      overflow: 'hidden',
      borderWidth: 2,
      borderColor: COLORS.coralBorder,
      backgroundColor: '#1C1917',
      ...SHADOWS.card,
    },
    cameraCardTall: { height: 420 },
    cameraCardWide: { height: 248 },
    camera: { flex: 1, position: 'relative' },
    torchBtn: {
      position: 'absolute',
      top: 8,
      right: 12,
      zIndex: 4,
      backgroundColor: 'rgba(15,23,42,0.68)',
      borderWidth: 1,
      borderColor: 'rgba(255,255,255,0.28)',
      paddingHorizontal: 11,
      paddingVertical: 6,
      borderRadius: 99,
    },
    torchBtnActive: {
      backgroundColor: '#F59E0B',
      borderColor: '#FDE68A',
    },
    torchText: { fontSize: 11, fontWeight: '800', color: '#FFFFFF' },

    maskBand: {
      position: 'absolute',
      backgroundColor: 'rgba(0, 0, 0, 0.56)',
    },
    maskBottomBand: {
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 14,
    },
    maskHintText: {
      color: '#FFFFFF',
      fontSize: 11,
      fontWeight: '800',
      textAlign: 'center',
      letterSpacing: 0.1,
    },
    docCutoutFrame: {
      position: 'absolute',
      borderWidth: 1.5,
      borderColor: 'rgba(255, 255, 255, 0.78)',
      borderStyle: 'dashed',
      borderRadius: 12,
      backgroundColor: 'transparent',
    },
    cornerBracket: {
      position: 'absolute',
      width: 22,
      height: 22,
      borderColor: '#F97316',
    },
    cornerTL: {
      top: -2,
      left: -2,
      borderTopWidth: 3.5,
      borderLeftWidth: 3.5,
      borderTopLeftRadius: 10,
    },
    cornerTR: {
      top: -2,
      right: -2,
      borderTopWidth: 3.5,
      borderRightWidth: 3.5,
      borderTopRightRadius: 10,
    },
    cornerBL: {
      bottom: -2,
      left: -2,
      borderBottomWidth: 3.5,
      borderLeftWidth: 3.5,
      borderBottomLeftRadius: 10,
    },
    cornerBR: {
      bottom: -2,
      right: -2,
      borderBottomWidth: 3.5,
      borderRightWidth: 3.5,
      borderBottomRightRadius: 10,
    },

    reticleWrap: {
      position: 'absolute',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      alignItems: 'center',
      justifyContent: 'center',
      padding: 16,
      gap: 10,
    },
    docFrame: {
      width: '86%',
      flex: 1,
      maxHeight: 300,
      marginTop: 22,
      borderRadius: 18,
      borderWidth: 2,
      borderColor: 'rgba(255, 255, 255, 0.72)',
      borderStyle: 'dashed',
      backgroundColor: 'rgba(0,0,0,0.04)',
    },
    reticle: {
      width: '88%',
      height: 138,
      borderRadius: 18,
      borderWidth: 2.5,
      borderColor: '#FDE047',
      borderStyle: 'dashed',
      backgroundColor: 'rgba(0,0,0,0.08)',
    },
    reticleHint: {
      backgroundColor: 'rgba(28,25,23,0.78)',
      color: '#FFFFFF',
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 14,
      fontSize: 11,
      fontWeight: '700',
      textAlign: 'center',
    },

    permBox: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      padding: 24,
      gap: 8,
      backgroundColor: COLORS.cardWarm,
    },
    permTitle: { fontSize: 16, fontWeight: '900', color: COLORS.ink, textAlign: 'center' },
    permSub: { fontSize: 12, color: COLORS.inkMuted, textAlign: 'center', lineHeight: 18 },
    permBtn: {
      backgroundColor: COLORS.coral,
      paddingHorizontal: 20,
      paddingVertical: 11,
      borderRadius: 99,
      marginTop: 6,
    },
    permBtnText: { color: '#FFFFFF', fontWeight: '800', fontSize: 13 },

    snapPrimaryBtn: {
      paddingVertical: 15,
      paddingHorizontal: 16,
      borderRadius: 18,
      alignItems: 'center',
      justifyContent: 'center',
      ...SHADOWS.card,
    },
    snapPrimaryText: { color: '#FFFFFF', fontWeight: '900', fontSize: 14.5 },

    loadingBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 10,
      backgroundColor: COLORS.amberSoft,
      paddingVertical: 12,
      paddingHorizontal: 14,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: COLORS.amberBorder,
    },
    loadingText: { fontSize: 12, fontWeight: '800', color: COLORS.amberText, flexShrink: 1 },

    importCard: {
      backgroundColor: COLORS.card,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: COLORS.border,
      padding: 14,
      gap: 10,
      ...SHADOWS.card,
    },
    importTitle: { fontSize: 12.5, fontWeight: '900', color: COLORS.ink },
    importGrid: { flexDirection: 'row', gap: 8 },
    importTile: {
      flex: 1,
      backgroundColor: COLORS.canvas,
      borderWidth: 1.5,
      borderColor: COLORS.border,
      borderRadius: 15,
      paddingVertical: 12,
      paddingHorizontal: 6,
      alignItems: 'center',
      gap: 3,
    },
    importEmoji: { fontSize: 21 },
    importLabel: { fontSize: 12, fontWeight: '900', color: COLORS.ink },
    importSub: { fontSize: 10, fontWeight: '600', color: COLORS.inkSoft },

    shareTipBox: {
      backgroundColor: isDark ? COLORS.coralSoft : '#FFF7ED',
      borderWidth: 1,
      borderColor: COLORS.coralBorder,
      borderRadius: 16,
      paddingHorizontal: 13,
      paddingVertical: 11,
    },
    shareTipText: { fontSize: 11.5, color: COLORS.inkMuted, lineHeight: 17 },
    bold: { fontWeight: '800', color: COLORS.ink },

    reviewWrap: { gap: 14 },
    detectedCard: {
      backgroundColor: COLORS.card,
      borderRadius: 22,
      borderWidth: 1.5,
      borderColor: COLORS.emeraldBorder,
      padding: 16,
      gap: 12,
      ...SHADOWS.card,
    },
    rowBetween: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
      gap: 8,
    },
    detectedBadge: { fontSize: 11, fontWeight: '900', color: COLORS.emeraldText, letterSpacing: 0.7 },
    sourceChipText: { fontSize: 10, fontWeight: '800', color: COLORS.inkSoft },
    reviewHeaderBtns: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    addPageBtn: {
      backgroundColor: COLORS.skySoft,
      borderWidth: 1,
      borderColor: COLORS.skyBorder,
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 99,
    },
    addPageBtnText: {
      fontSize: 11,
      fontWeight: '800',
      color: isDark ? '#93C5FD' : '#1D4ED8',
    },
    rescanLink: { fontSize: 12, fontWeight: '800', color: COLORS.coralDark },

    typeSwitchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 6,
    },
    typeSwitchChip: {
      backgroundColor: COLORS.canvas,
      borderWidth: 1,
      borderColor: COLORS.border,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 99,
    },
    typeSwitchChipActive: {
      backgroundColor: COLORS.navy,
      borderColor: COLORS.navy,
    },
    typeSwitchText: { fontSize: 11, fontWeight: '800', color: COLORS.inkMuted },
    aiCleanChip: {
      marginLeft: 'auto',
      backgroundColor: isDark ? '#2B1B46' : '#F3E8FF',
      borderWidth: 1,
      borderColor: isDark ? '#6D28D9' : '#D8B4FE',
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 99,
      minWidth: 78,
      alignItems: 'center',
    },
    aiCleanText: {
      fontSize: 11,
      fontWeight: '900',
      color: isDark ? '#E9D5FF' : '#6D28D9',
    },

    detectedTitle: { fontSize: 18, fontWeight: '900', color: COLORS.ink },
    editRow: { flexDirection: 'row', gap: 8 },
    editField: { flex: 1, gap: 3 },
    editLabel: {
      fontSize: 10,
      fontWeight: '800',
      color: COLORS.inkSoft,
      textTransform: 'uppercase',
      letterSpacing: 0.4,
    },
    editInput: {
      backgroundColor: COLORS.canvas,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 8,
      fontSize: 13,
      fontWeight: '700',
      color: COLORS.ink,
    },
    gridTwo: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    infoPair: {
      width: '48%',
      backgroundColor: COLORS.canvas,
      borderRadius: 12,
      padding: 10,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    infoLabel: {
      fontSize: 10,
      fontWeight: '700',
      color: COLORS.inkSoft,
      textTransform: 'uppercase',
    },
    infoVal: { fontSize: 13, fontWeight: '800', color: COLORS.ink, marginTop: 2 },
    routeNoteBox: {
      backgroundColor: COLORS.emeraldSoft,
      padding: 10,
      borderRadius: 12,
    },
    routeNoteText: { fontSize: 12, fontWeight: '700', color: COLORS.emeraldText },
    rawToggle: { paddingVertical: 4 },
    rawToggleText: { fontSize: 11, fontWeight: '800', color: COLORS.inkSoft },
    rawBox: {
      backgroundColor: isDark ? COLORS.surfaceMuted : '#F5F5F4',
      borderRadius: 10,
      padding: 10,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    rawText: { fontSize: 11, fontFamily: 'monospace', color: COLORS.inkMuted, lineHeight: 16 },

    destCard: {
      backgroundColor: COLORS.card,
      borderRadius: 22,
      borderWidth: 1,
      borderColor: COLORS.border,
      padding: 16,
      gap: 10,
      ...SHADOWS.card,
    },
    destHeader: { fontSize: 14, fontWeight: '900', color: COLORS.ink },
    choiceRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
      backgroundColor: COLORS.canvas,
      borderRadius: 16,
      padding: 12,
      borderWidth: 1.5,
      borderColor: COLORS.border,
    },
    choiceRowActive: {
      backgroundColor: isDark ? COLORS.coralSoft : '#FFF7ED',
      borderColor: COLORS.coral,
    },
    radio: { fontSize: 16, color: COLORS.coral, fontWeight: '900', marginTop: 1 },
    choiceTitle: { fontSize: 14, fontWeight: '800', color: COLORS.ink },
    choiceSub: { fontSize: 12, color: COLORS.inkMuted, marginTop: 2 },
    tripChip: {
      backgroundColor: COLORS.card,
      borderWidth: 1,
      borderColor: COLORS.border,
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 99,
    },
    tripChipActive: { backgroundColor: COLORS.coral, borderColor: COLORS.coral },
    tripChipText: { fontSize: 12, fontWeight: '800', color: COLORS.ink },

    confirmBtn: {
      borderRadius: 18,
      paddingVertical: 16,
      alignItems: 'center',
      ...SHADOWS.fab,
    },
    confirmBtnText: { color: '#FFFFFF', fontSize: 16, fontWeight: '900' },

    pasteHint: { fontSize: 12, color: COLORS.inkMuted, lineHeight: 17 },
    pasteInput: {
      backgroundColor: COLORS.canvas,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 14,
      padding: 12,
      minHeight: 140,
      textAlignVertical: 'top',
      fontSize: 12.5,
      color: COLORS.ink,
      lineHeight: 18,
    },
    pasteRowBtns: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    pasteHelperBtn: {
      backgroundColor: COLORS.skySoft,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 10,
    },
    pasteHelperText: {
      fontSize: 12,
      fontWeight: '800',
      color: isDark ? '#7DD3FC' : '#0369A1',
    },
    pasteClearBtn: { paddingHorizontal: 10, paddingVertical: 6 },
    pasteClearText: { fontSize: 12, fontWeight: '800', color: COLORS.inkSoft },
    pastePrimaryBtn: {
      backgroundColor: COLORS.coral,
      borderRadius: 14,
      paddingVertical: 14,
      alignItems: 'center',
    },
    pastePrimaryText: { color: '#FFFFFF', fontWeight: '900', fontSize: 14 },
    candWrap: {
      gap: 5,
      paddingTop: 2,
    },
    candLabel: {
      fontSize: 10.5,
      fontWeight: '800',
      color: COLORS.inkSoft,
      textTransform: 'uppercase',
      letterSpacing: 0.4,
    },
    candChip: {
      backgroundColor: COLORS.canvas,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 99,
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    candChipActive: {
      backgroundColor: COLORS.navy,
      borderColor: COLORS.navy,
    },
    candChipText: {
      fontSize: 11.5,
      fontWeight: '800',
      color: COLORS.ink,
    },
    legCard: {
      backgroundColor: COLORS.canvas,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 14,
      padding: 10,
      gap: 6,
    },
    legHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    legHeaderTitle: {
      fontSize: 11.5,
      fontWeight: '900',
      color: COLORS.navyText,
      flex: 1,
    },
    legRemoveBtn: {
      backgroundColor: COLORS.card,
      borderWidth: 1,
      borderColor: COLORS.border,
      width: 24,
      height: 24,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    legRemoveText: {
      fontSize: 11,
      fontWeight: '900',
      color: COLORS.inkSoft,
    },
    addLegBtn: {
      borderWidth: 1,
      borderStyle: 'dashed',
      borderColor: COLORS.coral,
      backgroundColor: COLORS.coralSoft,
      borderRadius: 12,
      paddingVertical: 9,
      alignItems: 'center',
    },
    addLegBtnText: {
      fontSize: 12,
      fontWeight: '800',
      color: COLORS.coralDark,
    },
    batchToggleRow: {
      flexDirection: 'row',
      gap: 8,
    },
    batchTogglePill: {
      flex: 1,
      paddingVertical: 7,
      paddingHorizontal: 10,
      borderRadius: 12,
      backgroundColor: COLORS.card,
      borderWidth: 1,
      borderColor: COLORS.border,
      alignItems: 'center',
    },
    batchTogglePillActive: {
      backgroundColor: COLORS.coralSoft,
      borderColor: COLORS.coral,
    },
    batchToggleText: {
      fontSize: 12,
      fontWeight: '800',
      color: COLORS.inkMuted,
    },
    batchToggleTextActive: {
      color: COLORS.coralDark,
    },
    batchTrayCard: {
      backgroundColor: COLORS.card,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: COLORS.coralBorder,
      padding: 12,
      gap: 10,
      ...SHADOWS.card,
    },
    batchTrayHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    batchTrayTitle: {
      fontSize: 13,
      fontWeight: '900',
      color: COLORS.ink,
    },
    batchReviewBtn: {
      backgroundColor: COLORS.coral,
      paddingHorizontal: 14,
      paddingVertical: 7,
      borderRadius: 99,
    },
    batchReviewBtnText: {
      fontSize: 12,
      fontWeight: '900',
      color: '#FFFFFF',
    },
    batchThumbStrip: {
      gap: 8,
      paddingVertical: 2,
    },
    batchThumbWrap: {
      width: 56,
      height: 70,
      borderRadius: 10,
      overflow: 'hidden',
      borderWidth: 1,
      borderColor: COLORS.border,
      backgroundColor: COLORS.surfaceMuted,
    },
    batchThumbImg: {
      width: '100%',
      height: '100%',
    },
    batchThumbDel: {
      position: 'absolute',
      top: 2,
      right: 2,
      width: 18,
      height: 18,
      borderRadius: 9,
      backgroundColor: 'rgba(0,0,0,0.68)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    batchThumbDelText: {
      color: '#FFFFFF',
      fontSize: 10,
      fontWeight: '900',
    },
    batchThumbStatus: {
      position: 'absolute',
      left: 3,
      bottom: 3,
      paddingHorizontal: 5,
      paddingVertical: 1,
      borderRadius: 6,
    },
    batchStatusReading: {
      backgroundColor: 'rgba(15,23,42,0.75)',
    },
    batchStatusReady: {
      backgroundColor: COLORS.emerald,
    },
    batchStatusWarn: {
      backgroundColor: COLORS.amber,
    },
    batchThumbStatusText: {
      fontSize: 9,
      fontWeight: '900',
      color: '#FFFFFF',
    },
    multiChoiceStack: {
      gap: 10,
      marginTop: 4,
    },
    multiChoiceBtn: {
      borderRadius: 16,
      padding: 14,
      backgroundColor: COLORS.surfaceMuted,
      borderWidth: 1,
      borderColor: COLORS.border,
      gap: 3,
    },
    multiChoicePrimary: {
      backgroundColor: COLORS.coralSoft,
      borderColor: COLORS.coral,
    },
    multiChoiceTitlePrimary: {
      fontSize: 14,
      fontWeight: '900',
      color: COLORS.coralDark,
    },
    multiChoiceSubPrimary: {
      fontSize: 12,
      fontWeight: '600',
      color: COLORS.ink,
    },
    multiChoiceTitle: {
      fontSize: 14,
      fontWeight: '800',
      color: COLORS.ink,
    },
    multiChoiceSub: {
      fontSize: 12,
      fontWeight: '600',
      color: COLORS.inkMuted,
    },
    vaultTogglesRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      marginTop: 2,
    },
    vaultToggleChip: {
      paddingHorizontal: 11,
      paddingVertical: 7,
      borderRadius: 99,
      borderWidth: 1,
      borderColor: COLORS.border,
      backgroundColor: COLORS.surfaceMuted,
    },
    vaultToggleChipActive: {
      backgroundColor: COLORS.indigoSoft,
      borderColor: COLORS.indigo,
    },
    vaultToggleChipText: {
      fontSize: 11.5,
      fontWeight: '800',
      color: COLORS.inkMuted,
    },
    vaultToggleChipTextActive: {
      color: COLORS.indigo,
    },
    alsoVaultCard: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
      backgroundColor: COLORS.card,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: COLORS.indigoBorder,
      padding: 13,
    },
    alsoVaultCheck: {
      width: 22,
      height: 22,
      borderRadius: 6,
      borderWidth: 1.5,
      borderColor: COLORS.border,
      backgroundColor: COLORS.surfaceMuted,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 1,
    },
    alsoVaultCheckActive: {
      backgroundColor: COLORS.indigo,
      borderColor: COLORS.indigo,
    },
    alsoVaultCheckMark: {
      color: '#FFFFFF',
      fontSize: 13,
      fontWeight: '900',
    },
    alsoVaultTitle: {
      fontSize: 13,
      fontWeight: '800',
      color: COLORS.ink,
    },
    alsoVaultSub: {
      fontSize: 11.5,
      color: COLORS.inkMuted,
      marginTop: 2,
      lineHeight: 16,
    },
  });
