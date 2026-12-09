/**
 * On-device Google ML Kit Text Recognition wrapper ($0, 100% offline on Android).
 * Safely degrades if invoked in a non-native environment (e.g. Jest or Expo Go).
 */
export interface OcrRecognitionResult {
  text: string | null;
  error?: string;
}

function normalizeImageUri(imageUri: string): string {
  const trimmed = imageUri.trim();
  if (
    trimmed.startsWith('file://') ||
    trimmed.startsWith('content://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://')
  ) {
    return trimmed;
  }
  return `file://${trimmed}`;
}

export interface OcrLineFrame {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface OcrLineBox {
  text: string;
  frame?: OcrLineFrame;
}

export interface OcrBlockBox {
  text?: string;
  lines?: OcrLineBox[];
}

/**
 * Reconstructs true visual reading rows from ML Kit's block/line bounding boxes.
 * Fixes 2-column PDF fare tables, hotel folios, and receipts where ML Kit's raw
 * `result.text` otherwise dumps all left-column labels above all right-column numbers.
 * Also filters 90°-rotated sideways margin/background text (e.g. vertical "SBI Payments",
 * "State Bank of India", or folded-over stapled strips) when the document is horizontal.
 */
export function reconstructSpatialTextFromBlocks(blocks: OcrBlockBox[]): string {
  const rawItems: Array<{
    text: string;
    top: number;
    left: number;
    width: number;
    height: number;
    cy: number;
  }> = [];

  for (const block of blocks) {
    for (const line of block.lines ?? []) {
      const clean = line.text?.trim();
      if (!clean || !line.frame) continue;
      const { top, left, width, height } = line.frame;
      if (!Number.isFinite(top) || !Number.isFinite(left)) continue;
      const w = Number.isFinite(width) && width > 0 ? width : 0;
      const h = Number.isFinite(height) && height > 0 ? height : 20;
      rawItems.push({ text: clean, top, left, width: w, height: h, cy: top + h / 2 });
    }
  }

  if (rawItems.length === 0) return '';

  // Detect whether the captured document is predominantly horizontal (normal upright scan).
  // If so, drop 3+ character lines whose bounding box is rotated vertically (h > w * 1.35),
  // which eliminates sideways thermal-roll watermarks & folded stapled edges without ever
  // touching 1-2 char Qty digits or genuinely sideways full-page photos.
  const multiCharSized = rawItems.filter((it) => it.text.length >= 3 && it.width > 0 && it.height > 0);
  const horizontalCount = multiCharSized.filter((it) => it.width >= it.height).length;
  const isMostlyHorizontal =
    multiCharSized.length >= 3 && horizontalCount / multiCharSized.length >= 0.6;

  const items = isMostlyHorizontal
    ? rawItems.filter(
        (it) => !(it.text.length >= 3 && it.width > 0 && it.height > it.width * 1.35)
      )
    : rawItems;

  if (items.length === 0) return '';

  // Sort top-to-bottom by vertical center, then left-to-right
  items.sort((a, b) => a.cy - b.cy || a.left - b.left);

  // Cluster segments that belong to the same horizontal visual row
  const rows: Array<typeof items> = [];
  for (const item of items) {
    const lastRow = rows[rows.length - 1];
    if (lastRow) {
      const rowCy = lastRow.reduce((sum, x) => sum + x.cy, 0) / lastRow.length;
      const rowMinH = Math.min(...lastRow.map((x) => x.height), item.height);
      const tolerance = Math.max(8, rowMinH * 0.6);
      if (Math.abs(item.cy - rowCy) <= tolerance) {
        lastRow.push(item);
        continue;
      }
    }
    rows.push([item]);
  }

  return rows
    .map((row) => {
      row.sort((a, b) => a.left - b.left);
      return row.map((seg) => seg.text).join('  ');
    })
    .join('\n');
}

export async function recognizeTextWithDiagnostics(
  imageUri: string
): Promise<OcrRecognitionResult> {
  try {
    // Dynamic require avoids crashing Jest/non-native test runners
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require('@react-native-ml-kit/text-recognition');
    const TextRecognition = mod?.default ?? mod;
    if (!TextRecognition?.recognize) {
      return { text: null, error: 'On-device OCR module not available in this build.' };
    }

    const normalizedUri = normalizeImageUri(imageUri);
    const result = await TextRecognition.recognize(normalizedUri);
    if (Array.isArray(result?.blocks) && result.blocks.length > 0) {
      const spatial = reconstructSpatialTextFromBlocks(result.blocks);
      if (spatial.trim().length > 0) {
        return { text: spatial.trim() };
      }
    }
    if (result?.text && typeof result.text === 'string' && result.text.trim().length > 0) {
      return { text: result.text.trim() };
    }
    return { text: null };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { text: null, error: msg };
  }
}

export async function recognizeTextFromImage(imageUri: string): Promise<string | null> {
  const res = await recognizeTextWithDiagnostics(imageUri);
  return res.text;
}
