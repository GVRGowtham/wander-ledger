export interface PaymentMethodPreset {
  id: string;
  label: string;
  emoji: string;
}

export const BUILTIN_PAYMENT_METHODS: ReadonlyArray<PaymentMethodPreset> = [
  { id: 'Card', label: 'Card', emoji: '💳' },
  { id: 'Forex Card', label: 'Forex Card', emoji: '🌐' },
  { id: 'UPI', label: 'UPI', emoji: '📱' },
  { id: 'Cash', label: 'Cash', emoji: '💵' },
  { id: 'Bank', label: 'Bank', emoji: '🏦' },
];

export function getPaymentMethodEmoji(method?: string | null): string {
  const clean = (method || '').trim();
  if (!clean) return '💳';
  const lower = clean.toLowerCase();
  if (/\b(?:upi|gpay|google pay|phonepe|paytm|bhim)\b/.test(lower)) return '📱';
  if (/\b(?:cash|notes|coins)\b/.test(lower)) return '💵';
  if (/\b(?:forex|travel\s+card|niyo|scapia|revolut|wise|multi-?currency)\b/.test(lower)) return '🌐';
  if (/\b(?:bank|neft|imps|rtgs|wire|transfer|netbanking)\b/.test(lower)) return '🏦';
  return '💳';
}

export function formatPaymentMethodBadge(method?: string | null): string {
  const clean = (method || '').trim();
  if (!clean) return '';
  return `${getPaymentMethodEmoji(clean)} ${clean}`;
}

export function isBuiltinPaymentMethod(label: string): boolean {
  const key = label.trim().toLowerCase();
  return BUILTIN_PAYMENT_METHODS.some((p) => p.label.toLowerCase() === key);
}

/**
 * Detects a payment method from either OCR receipt text or natural-language Quick Add text.
 * Checks the user's saved custom card labels first (e.g. "HDFC Forex", "Amex"), then
 * built-in payment types (UPI, Forex Card, Cash, Card, Bank).
 */
export function detectPaymentMethodFromText(
  rawText: string,
  customMethods: ReadonlyArray<string> = []
): string | undefined {
  const text = (rawText || '').trim();
  if (!text) return undefined;
  const lower = text.toLowerCase();

  // 1. Check user's saved custom card labels first (longest match wins, e.g. "HDFC Forex" before "HDFC")
  const sortedCustom = [...customMethods]
    .map((m) => m.trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  for (const label of sortedCustom) {
    const escaped = label.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${escaped}\\b`, 'i').test(lower)) {
      return label;
    }
  }

  // 2. Built-in payment methods
  if (/\b(?:upi|gpay|google\s*pay|phonepe|phone\s*pe|paytm|bhim|cred\s*upi|qr\s*pay)\b/i.test(lower)) {
    return 'UPI';
  }
  if (/\b(?:forex(?:\s*card)?|niyo|scapia|revolut|wise\s*card|travel\s*card)\b/i.test(lower)) {
    return 'Forex Card';
  }
  if (/\b(?:cash|paid\s+cash|cash\s+tendered|cash\s+paid|by\s+cash|in\s+cash)\b/i.test(lower)) {
    return 'Cash';
  }
  if (/\b(?:bank\s*transfer|neft|imps|rtgs|wire\s*transfer|net\s*banking|direct\s*debit|iban)\b/i.test(lower)) {
    return 'Bank';
  }
  if (
    /\b(?:credit\s*card|debit\s*card|visa|mastercard|master\s*card|amex|american\s*express|rupay|diners|apple\s*pay|tap\s*to\s*pay|contactless|card\s*ending|card\s*sale|pos\s*sale)\b/i.test(
      lower
    ) ||
    /\b(?:on|by|via|with|using)\s+card\b/i.test(lower)
  ) {
    return 'Card';
  }

  return undefined;
}

/**
 * Flexible matcher for Spend tab filter chips and Ask My Ledger payment-method queries.
 * Handles exact custom card names (e.g. "HDFC Forex") as well as category synonyms
 * (e.g. querying "forex" matches "Forex Card" AND "HDFC Forex"; querying "card" matches
 * "Card", "Forex Card", "Amex", "HDFC Credit", etc.).
 */
export function matchesPaymentMethodFilter(
  itemMethod: string | undefined | null,
  filterQuery: string
): boolean {
  const item = (itemMethod || '').trim().toLowerCase();
  const q = (filterQuery || '').trim().toLowerCase();
  if (!q) return true;
  if (!item) return false;
  if (item === q || item.includes(q) || q.includes(item)) return true;

  // Generic "card" matches Card, Forex Card, and custom credit/debit cards (not Cash/UPI/Bank)
  if (q === 'card' || q === 'credit card') {
    return !/\b(?:cash|upi|bank)\b/.test(item);
  }
  if (q === 'upi' || q === 'gpay' || q === 'phonepe') {
    return /\b(?:upi|gpay|google pay|phonepe|paytm)\b/.test(item);
  }
  if (q === 'forex' || q === 'forex card') {
    return /\b(?:forex|niyo|scapia|revolut|wise)\b/.test(item);
  }
  return false;
}
