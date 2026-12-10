import { VaultDocCategory, VaultDocument } from '../types/models';

export interface VaultCategoryMeta {
  id: VaultDocCategory;
  label: string;
  emoji: string;
  color: string;
  defaultProtected: boolean;
}

export const VAULT_CATEGORY_META: Record<VaultDocCategory, VaultCategoryMeta> = {
  passport_id: {
    id: 'passport_id',
    label: 'Passport / ID',
    emoji: '🪪',
    color: '#6366F1',
    defaultProtected: true,
  },
  visa: {
    id: 'visa',
    label: 'Visa',
    emoji: '🛂',
    color: '#8B5CF6',
    defaultProtected: true,
  },
  insurance: {
    id: 'insurance',
    label: 'Insurance',
    emoji: '🏥',
    color: '#10B981',
    defaultProtected: false,
  },
  voucher: {
    id: 'voucher',
    label: 'Voucher',
    emoji: '🏨',
    color: '#F59E0B',
    defaultProtected: false,
  },
  ticket_qr: {
    id: 'ticket_qr',
    label: 'Ticket / QR',
    emoji: '🎫',
    color: '#EC4899',
    defaultProtected: false,
  },
  rental: {
    id: 'rental',
    label: 'Car Rental',
    emoji: '🚗',
    color: '#0EA5E9',
    defaultProtected: false,
  },
  other: {
    id: 'other',
    label: 'Travel Doc',
    emoji: '📄',
    color: '#64748B',
    defaultProtected: false,
  },
};

export const VAULT_CATEGORIES_LIST: ReadonlyArray<VaultCategoryMeta> = [
  VAULT_CATEGORY_META.passport_id,
  VAULT_CATEGORY_META.visa,
  VAULT_CATEGORY_META.insurance,
  VAULT_CATEGORY_META.voucher,
  VAULT_CATEGORY_META.ticket_qr,
  VAULT_CATEGORY_META.rental,
  VAULT_CATEGORY_META.other,
];

export interface ParsedVaultDocMeta {
  isLikelyVaultDoc: boolean;
  category: VaultDocCategory;
  title: string;
  referenceCode?: string;
  expiryDate?: string; // YYYY-MM-DD
  defaultProtected: boolean;
}

const MONTHS_MAP: Record<string, string> = {
  jan: '01', january: '01',
  feb: '02', february: '02',
  mar: '03', march: '03',
  apr: '04', april: '04',
  may: '05',
  jun: '06', june: '06',
  jul: '07', july: '07',
  aug: '08', august: '08',
  sep: '09', sept: '09', september: '09',
  oct: '10', october: '10',
  nov: '11', november: '11',
  dec: '12', december: '12',
};

function parseFlexibleYmd(raw: string): string | undefined {
  const s = raw.trim();
  const iso = s.match(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  }
  const dmy = s.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2})\b/);
  if (dmy) {
    const d = parseInt(dmy[1], 10);
    const m = parseInt(dmy[2], 10);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${dmy[3]}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  const dayMonYr = s.match(
    /\b(\d{1,2})\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(20\d{2})\b/i
  );
  if (dayMonYr) {
    const m = MONTHS_MAP[dayMonYr[2].toLowerCase()];
    if (m) return `${dayMonYr[3]}-${m}-${dayMonYr[1].padStart(2, '0')}`;
  }
  const monDayYr = s.match(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2}),?\s+(20\d{2})\b/i
  );
  if (monDayYr) {
    const m = MONTHS_MAP[monDayYr[1].toLowerCase()];
    if (m) return `${monDayYr[3]}-${m}-${monDayYr[2].padStart(2, '0')}`;
  }
  return undefined;
}

/**
 * Offline OCR analyzer for Travel Vault documents (Visas, Travel Insurance, Passports,
 * Museum/Attraction/Rail QR tickets, Hotel Vouchers, and Car Rental agreements).
 */
export function parseVaultDocMetadataFromOcr(
  rawText: string,
  fileName?: string
): ParsedVaultDocMeta {
  const text = `${rawText || ''}\n${fileName || ''}`.trim();
  const lower = text.toLowerCase();

  let category: VaultDocCategory = 'other';
  let isLikelyVaultDoc = false;
  let title = '';

  // 1. Passport / National ID / International Driving Permit
  if (
    /p<[a-z]{3}/i.test(text) ||
    /\b(?:passport\s*(?:no|number|copy)|republic\s+of\s+india\s+passport|international\s+driving\s+permit|driver'?s?\s+licen[cs]e)\b/i.test(
      lower
    )
  ) {
    category = 'passport_id';
    isLikelyVaultDoc = true;
    title = /driving|licen[cs]e/i.test(lower) ? "Driver's License / IDP" : 'Passport Copy';
  }
  // 2. Visa / e-Visa / ESTA / ETA / Schengen
  else if (
    /\b(?:schengen\s+visa|e-?visa|tourist\s+visa|entry\s+visa|visa\s+(?:grant|number|no|valid|sticker|approval)|electronic\s+travel\s+authori[sz]ation|\besta\b|\be-?ta\b)\b/i.test(
      lower
    )
  ) {
    category = 'visa';
    isLikelyVaultDoc = true;
    if (/schengen/i.test(lower)) title = 'Schengen Visa';
    else if (/e-?visa/i.test(lower)) title = 'e-Visa Approval';
    else title = 'Travel Visa';
  }
  // 3. Travel Insurance Policy
  else if (
    /\b(?:travel\s+insurance|policy\s+(?:no|number|schedule|certificate)|certificate\s+of\s+insurance|emergency\s+assistance|medical\s+cover|overseas\s+mediclaim|allianz\s+travel|tata\s+aig|acko\s+travel|bajaj\s+allianz|icici\s+lombard)\b/i.test(
      lower
    )
  ) {
    category = 'insurance';
    isLikelyVaultDoc = true;
    title = 'Travel Insurance Policy';
  }
  // 4. Museum / Attraction / Safari / Event / Timed-Entry QR Ticket
  else if (
    /\b(?:timed\s+entry|admission\s+ticket|entry\s+pass|museum\s+pass|swiss\s+travel\s+pass|eurail\s+pass|jr\s+pass|colosseum|louvre|vatican|eiffel|jungfraujoch|safari\s+permit|park\s+permit|e-?ticket\s+qr)\b/i.test(
      lower
    )
  ) {
    category = 'ticket_qr';
    isLikelyVaultDoc = true;
    if (/swiss\s+travel\s+pass/i.test(lower)) title = 'Swiss Travel Pass';
    else if (/eurail/i.test(lower)) title = 'Eurail Pass';
    else if (/jr\s+pass/i.test(lower)) title = 'JR Pass';
    else if (/safari\s+permit/i.test(lower)) title = 'Safari Entry Permit';
    else title = 'Entry Ticket / Pass';
  }
  // 5. Car Rental Agreement / Voucher
  else if (
    /\b(?:rental\s+agreement|car\s+rental\s+voucher|pick-?up\s+voucher|sixt|hertz|avis|europcar|enterprise\s+rent|zoomcar)\b/i.test(
      lower
    ) &&
    /\b(?:voucher|agreement|policy|confirmation|reservation)\b/i.test(lower)
  ) {
    category = 'rental';
    isLikelyVaultDoc = false; // Let normal transport parser handle priced rentals, still categorize cleanly if user picks Vault Doc
    title = 'Car Rental Voucher';
  }
  // 6. Hotel / Accommodation Voucher
  else if (/\b(?:hotel\s+voucher|accommodation\s+voucher|booking\s+voucher)\b/i.test(lower)) {
    category = 'voucher';
    isLikelyVaultDoc = false;
    title = 'Hotel Voucher';
  }

  // Fallback title from clean filename
  if (!title && fileName) {
    const cleanFile = fileName
      .replace(/\.[a-z0-9]{2,5}$/i, '')
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleanFile.length >= 3 && !/^(img|pxl|screenshot|scan|doc)\s*\d+/i.test(cleanFile)) {
      title = cleanFile.slice(0, 48);
    }
  }
  if (!title) {
    title = VAULT_CATEGORY_META[category].label;
  }

  // Reference / Policy / Visa / Passport number extraction
  let referenceCode: string | undefined;
  const refMatch = text.match(
    /(?:policy\s*(?:no\.?|number|#)|visa\s*(?:no\.?|number|#)|passport\s*(?:no\.?|number|#)|reference\s*(?:no\.?|code|#)|confirmation\s*(?:no\.?|code|#)|permit\s*(?:no\.?|#)|booking\s*(?:id|ref|no\.?))\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{4,22})/i
  );
  if (refMatch?.[1]) {
    referenceCode = refMatch[1].trim().toUpperCase();
  }

  // Expiry / Valid-Until date extraction
  let expiryDate: string | undefined;
  const expMatch = text.match(
    /(?:valid\s+(?:until|till|thru|through|to)|date\s+of\s+expiry|expir(?:y|es|ation)\s*(?:date)?|coverage\s+(?:end|until|to))\s*[:#-]?\s*([^\n]{6,24})/i
  );
  if (expMatch?.[1]) {
    expiryDate = parseFlexibleYmd(expMatch[1]);
  }

  return {
    isLikelyVaultDoc,
    category,
    title,
    referenceCode,
    expiryDate,
    defaultProtected: VAULT_CATEGORY_META[category].defaultProtected,
  };
}

/**
 * Prompts the user's native Android/iOS biometric or device PIN screen when opening
 * a 🔒 Protected Vault document. If the device has no lock screen enrolled at all,
 * opens gracefully so the traveller is never locked out of their own document.
 */
export async function authenticateForVaultDocument(
  doc: Pick<VaultDocument, 'title' | 'isProtected'>
): Promise<{ ok: boolean; error?: string }> {
  if (!doc.isProtected) {
    return { ok: true };
  }
  try {
    // Lazy require so Node Jest tests never choke on Expo native modules
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const LocalAuth = require('expo-local-authentication') as typeof import('expo-local-authentication');
    const hasHardware = await LocalAuth.hasHardwareAsync();
    const enrolled = await LocalAuth.isEnrolledAsync();
    if (!hasHardware && !enrolled) {
      return { ok: true };
    }
    const res = await LocalAuth.authenticateAsync({
      promptMessage: `Unlock ${doc.title}`,
      cancelLabel: 'Cancel',
      fallbackLabel: 'Use Device PIN',
      disableDeviceFallback: false,
    });
    if (res.success) {
      return { ok: true };
    }
    return { ok: false, error: res.error || 'cancelled' };
  } catch {
    return { ok: true };
  }
}

/**
 * Persists Vault document page images permanently under
 * `${documentDirectory}vault/${scopeFolder}/${docId}_p${i}.jpg` so they survive OS cache
 * sweeps and automatically participate in private Google Drive incremental backups.
 */
export async function persistVaultPages(
  sourceUris: string[],
  docId: string,
  tripId?: string
): Promise<string[]> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const FileSystem = require('expo-file-system/legacy') as typeof import('expo-file-system/legacy');
  const baseDir = FileSystem.documentDirectory ?? '';
  if (!baseDir) return sourceUris;

  const scopeFolder = tripId ? tripId.replace(/[^a-zA-Z0-9_-]/g, '_') : 'personal';
  const targetDir = `${baseDir}vault/${scopeFolder}/`;
  try {
    const info = await FileSystem.getInfoAsync(targetDir);
    if (!info.exists) {
      await FileSystem.makeDirectoryAsync(targetDir, { intermediates: true });
    }
  } catch {
    // Ignore directory prep failures
  }

  const persisted: string[] = [];
  for (let i = 0; i < sourceUris.length; i++) {
    const src = sourceUris[i];
    if (!src) continue;
    // Already persisted inside our vault folder
    if (src.includes('/vault/')) {
      persisted.push(src);
      continue;
    }
    const extMatch = src.match(/\.(png|webp|jpe?g)$/i);
    const ext = extMatch ? extMatch[1].toLowerCase().replace('jpeg', 'jpg') : 'jpg';
    const dest = `${targetDir}${docId}_p${i}_${Date.now()}.${ext}`;
    try {
      await FileSystem.copyAsync({ from: src, to: dest });
      persisted.push(dest);
    } catch {
      persisted.push(src);
    }
  }
  return persisted;
}
