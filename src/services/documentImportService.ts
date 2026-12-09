import * as FileSystem from 'expo-file-system/legacy';
import * as ImagePicker from 'expo-image-picker';
import {
  pickDocumentNative,
  renderPdfPagesNative,
} from '../../modules/local-pdf-renderer';
import { compressAndSaveReceiptUri } from './mediaService';
import { recognizeTextWithDiagnostics } from './nativeOcr';
import { mergeOcrTexts } from './ocrParser';
import { extractPhotoCapturedAt } from './photoMetadata';

export interface PickedImageWithMeta {
  uri: string;
  fileName?: string;
  exifDate?: string; // YYYY-MM-DD
}

export interface PickedDocumentResult {
  imageUris: string[];
  isPdf: boolean;
  fileName?: string;
}

export interface MultiOcrOutcome {
  mergedText: string;
  savedReceiptUri?: string;
  pagesScanned: number;
  error?: string;
}

/**
 * Lets the user select 1 to 20 receipt/document photos from their library at full
 * resolution, preserving EXIF capture dates & filenames for offline OCR + date fallback.
 */
export async function pickMultipleDocumentImagesWithMeta(
  maxCount = 20
): Promise<PickedImageWithMeta[]> {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) return [];

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: true,
    selectionLimit: maxCount,
    quality: 1,
    exif: true,
  });

  if (result.canceled || !result.assets?.length) {
    return [];
  }

  return result.assets
    .filter((a) => Boolean(a.uri))
    .slice(0, maxCount)
    .map((a) => {
      const capturedAt = extractPhotoCapturedAt({
        exif: (a.exif ?? undefined) as Record<string, unknown> | undefined,
        fileName: a.fileName,
        uri: a.uri,
      });
      return {
        uri: a.uri,
        fileName: a.fileName ?? undefined,
        exifDate: capturedAt ? capturedAt.slice(0, 10) : undefined,
      };
    });
}

/**
 * Copies incoming Android/iOS shared image URIs into our own temp cache folder so
 * thumbnails & receipt compression stay valid even after expo-sharing clears its share cache.
 */
export async function copySharedImagesToTempCache(
  imageUris: string[],
  imageFileNames?: (string | undefined)[]
): Promise<PickedImageWithMeta[]> {
  const cacheBase = FileSystem.cacheDirectory ?? '';
  const dir = cacheBase ? `${cacheBase}bulk_share/` : '';
  if (dir) {
    try {
      const info = await FileSystem.getInfoAsync(dir);
      if (!info.exists) {
        await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
      }
    } catch {
      // Ignore directory prep failures and fall back to original URI
    }
  }

  const out: PickedImageWithMeta[] = [];
  for (let i = 0; i < imageUris.length; i++) {
    const src = imageUris[i];
    const fileName = imageFileNames?.[i];
    const capturedAt = extractPhotoCapturedAt({ fileName, uri: src });
    const exifDate = capturedAt ? capturedAt.slice(0, 10) : undefined;

    if (dir && src) {
      const extMatch = (fileName || src).match(/\.(jpe?g|png|webp|heic)$/i);
      const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
      const dest = `${dir}share_${Date.now()}_${i}.${ext}`;
      try {
        await FileSystem.copyAsync({ from: src, to: dest });
        out.push({ uri: dest, fileName, exifDate });
        continue;
      } catch {
        // Fall back to original URI if copyAsync fails
      }
    }
    out.push({ uri: src, fileName, exifDate });
  }
  return out;
}

/**
 * Lets the user select 1 to N screenshots (e.g. top + bottom of a long hotel/flight
 * confirmation email) from their photo library at full resolution for crisp offline OCR.
 */
export async function pickMultipleDocumentImages(maxCount = 3): Promise<string[]> {
  const picked = await pickMultipleDocumentImagesWithMeta(maxCount);
  return picked.map((p) => p.uri);
}

/**
 * Renders up to `maxPages` pages of a local PDF (file:// or content://) into crisp
 * 2000px white-backed JPEGs using Android's built-in PdfRenderer so offline ML Kit OCR
 * reads BOTH digital confirmation PDFs (including crisp decimal points) and scanned paper folios.
 */
export async function renderPdfPagesToJpegs(
  pdfUri: string,
  maxPages = 5
): Promise<string[]> {
  return renderPdfPagesNative(pdfUri, maxPages, 2000);
}

/**
 * Opens the system file picker for PDFs or images (airline e-tickets, Booking.com /
 * Agoda / MakeMyTrip / Airbnb / Marriott confirmations in Downloads or Google Drive).
 */
export async function pickPdfOrImageFile(): Promise<PickedDocumentResult | null> {
  const asset = await pickDocumentNative();
  if (!asset?.uri) {
    return null;
  }

  const isPdf =
    asset.mimeType === 'application/pdf' ||
    asset.name?.toLowerCase().endsWith('.pdf') ||
    asset.uri.toLowerCase().endsWith('.pdf');

  if (isPdf) {
    const pageUris = await renderPdfPagesToJpegs(asset.uri, 5);
    return {
      imageUris: pageUris,
      isPdf: true,
      fileName: asset.name,
    };
  }

  return {
    imageUris: [asset.uri],
    isPdf: false,
    fileName: asset.name,
  };
}

/**
 * Runs offline ML Kit OCR across 1 or more images/PDF pages, merges the extracted text
 * in reading order (deduplicating overlap lines), and saves page 1 as a compact private WebP.
 */
export async function runMultiImageOcrAndSave(
  imageUris: string[],
  tripId: string,
  onProgress?: (msg: string) => void
): Promise<MultiOcrOutcome> {
  if (imageUris.length === 0) {
    return { mergedText: '', pagesScanned: 0, error: 'No document pages to scan.' };
  }

  const pageTexts: string[] = [];
  let lastError: string | undefined;

  for (let i = 0; i < imageUris.length; i++) {
    onProgress?.(
      imageUris.length > 1
        ? `Reading page ${i + 1} of ${imageUris.length} (offline OCR)…`
        : 'Reading document text (offline OCR)…'
    );
    const ocr = await recognizeTextWithDiagnostics(imageUris[i]);
    if (ocr.text) {
      pageTexts.push(ocr.text);
    } else if (ocr.error) {
      lastError = ocr.error;
    }
  }

  let savedReceiptUri: string | undefined;
  try {
    savedReceiptUri = await compressAndSaveReceiptUri(imageUris[0], tripId || 'unassigned');
  } catch {
    savedReceiptUri = imageUris[0];
  }

  return {
    mergedText: mergeOcrTexts(pageTexts),
    savedReceiptUri,
    pagesScanned: imageUris.length,
    error: pageTexts.length === 0 ? lastError : undefined,
  };
}
