import { CATEGORY_META, formatMoney } from '../theme/tokens';
import { Trip } from '../types/models';
import { formatPaymentMethodBadge } from './paymentMethods';
import {
  SpendLedgerItem,
  TripBurnRateSummary,
  TripSpendLedger,
} from './spendCurrencyUtils';

function escapeCsvCell(value: unknown): string {
  const s = String(value ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function slugifyFileName(raw: string): string {
  return (
    raw
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'Trip'
  );
}

/**
 * Generates an Excel/Google-Sheets-compatible UTF-8 CSV (with BOM so ₹/€/£ render cleanly)
 * covering every spend item (Expenses + priced Stays + priced Ground Transports).
 */
export function buildTripSpendCsv(trip: Trip, ledger: TripSpendLedger): string {
  const headers = [
    'Date',
    'Trip',
    'Source',
    'Merchant / Item',
    'Category',
    'Payment Method',
    'Original Amount',
    'Original Currency',
    'Converted Amount',
    'Home Currency',
    'FX Rate',
    'Notes',
  ];

  const sorted = [...ledger.items].sort((a, b) => a.date.localeCompare(b.date));
  const rows: string[] = [headers.map(escapeCsvCell).join(',')];

  for (const item of sorted) {
    const catLabel = CATEGORY_META[item.category]?.label || item.category;
    const sourceLabel =
      item.source === 'stay'
        ? 'Stay'
        : item.source === 'transport'
          ? 'Transport'
          : 'Expense';
    const noteText = [item.notes, item.receiptUri ? 'Receipt attached' : '']
      .filter(Boolean)
      .join(' | ');

    rows.push(
      [
        item.date,
        trip.title,
        sourceLabel,
        item.title,
        catLabel,
        item.paymentMethod || '',
        item.originalAmount.toFixed(2),
        item.originalCurrency,
        item.convertedAmount.toFixed(2),
        item.preferredCurrency,
        item.fxRateUsed ? Number(item.fxRateUsed).toFixed(4) : '1.0000',
        noteText,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  // UTF-8 BOM for Microsoft Excel & Google Sheets currency symbol compatibility
  return `\uFEFF${rows.join('\r\n')}\r\n`;
}

export async function exportTripSpendCsv(
  trip: Trip,
  ledger: TripSpendLedger
): Promise<boolean> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const FileSystem = require('expo-file-system/legacy') as typeof import('expo-file-system/legacy');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { shareLocalFileSafely } = require('./shareMediaService') as typeof import('./shareMediaService');

  const csv = buildTripSpendCsv(trip, ledger);
  const fileName = `${slugifyFileName(trip.title)}_Spend_${trip.startDate}.csv`;
  const dir = FileSystem.cacheDirectory ?? '';
  const targetUri = `${dir}${fileName}`;
  await FileSystem.writeAsStringAsync(targetUri, csv, {
    encoding: FileSystem.EncodingType.UTF8,
  });
  return shareLocalFileSafely({
    fileUri: targetUri,
    mimeType: 'text/csv',
    title: `${trip.title} — Spend CSV`,
    uti: 'public.comma-separated-values-text',
  });
}

export interface SpendReportHtmlOptions {
  includeReceipts?: boolean;
  receiptDataUris?: Record<string, string>;
}

/**
 * Generates a crisp, business-ready itemized Expense Report HTML (for expo-print PDF export)
 * with summary KPIs, Category & Payment Method breakdown tables, full itemized ledger,
 * and an optional Receipt Photos appendix.
 */
export function buildTripSpendReportHtml(
  trip: Trip,
  ledger: TripSpendLedger,
  burnRate: TripBurnRateSummary,
  options: SpendReportHtmlOptions = {}
): string {
  const curr = ledger.preferredCurrency;
  const sorted = [...ledger.items].sort((a, b) => a.date.localeCompare(b.date));
  const total = Math.max(0.01, ledger.totalSpentPreferred);

  const catEntries = Object.entries(ledger.categoryTotals)
    .filter(([, amt]) => amt > 0)
    .sort((a, b) => b[1] - a[1]);

  const pmEntries = Object.entries(ledger.paymentMethodTotals)
    .filter(([, amt]) => amt > 0)
    .sort((a, b) => b[1] - a[1]);

  const receiptItems: Array<{ item: SpendLedgerItem; dataUri: string }> = [];
  if (options.includeReceipts && options.receiptDataUris) {
    for (const item of sorted) {
      const dataUri = options.receiptDataUris[item.id];
      if (dataUri) {
        receiptItems.push({ item, dataUri });
      }
    }
  }

  const catRowsHtml = catEntries
    .map(([cat, amt]) => {
      const meta = CATEGORY_META[cat as keyof typeof CATEGORY_META];
      const pct = Math.round((amt / total) * 100);
      return `<tr>
        <td>${escapeHtml(meta ? `${meta.emoji} ${meta.label}` : cat)}</td>
        <td class="num">${pct}%</td>
        <td class="num strong">${escapeHtml(formatMoney(amt, curr))}</td>
      </tr>`;
    })
    .join('');

  const pmRowsHtml = pmEntries
    .map(([pm, amt]) => {
      const pct = Math.round((amt / total) * 100);
      const label = pm === 'Unspecified' ? 'Unspecified' : formatPaymentMethodBadge(pm);
      return `<tr>
        <td>${escapeHtml(label)}</td>
        <td class="num">${pct}%</td>
        <td class="num strong">${escapeHtml(formatMoney(amt, curr))}</td>
      </tr>`;
    })
    .join('');

  const itemizedRowsHtml = sorted
    .map((item) => {
      const meta = CATEGORY_META[item.category];
      const origDiff = item.originalCurrency !== item.preferredCurrency;
      const pmLabel = item.paymentMethod ? formatPaymentMethodBadge(item.paymentMethod) : '—';
      return `<tr>
        <td class="nowrap">${escapeHtml(item.date)}</td>
        <td>
          <div class="merchant">${escapeHtml(item.title)}</div>
          ${item.notes ? `<div class="note">${escapeHtml(item.notes)}</div>` : ''}
        </td>
        <td>${escapeHtml(meta ? `${meta.emoji} ${meta.label}` : item.category)}</td>
        <td>${escapeHtml(pmLabel)}</td>
        <td class="num nowrap">${
          origDiff
            ? escapeHtml(formatMoney(item.originalAmount, item.originalCurrency))
            : '—'
        }</td>
        <td class="num strong nowrap">${escapeHtml(formatMoney(item.convertedAmount, curr))}</td>
      </tr>`;
    })
    .join('');

  const receiptsHtml =
    receiptItems.length > 0
      ? `<div class="page-break"></div>
         <h2>Receipt Appendix (${receiptItems.length})</h2>
         <div class="receipt-grid">
           ${receiptItems
             .map(
               ({ item, dataUri }) => `<div class="receipt-card">
                 <div class="receipt-head">
                   <span>${escapeHtml(item.title)}</span>
                   <span>${escapeHtml(formatMoney(item.convertedAmount, curr))}</span>
                 </div>
                 <div class="receipt-sub">${escapeHtml(item.date)}${
                   item.paymentMethod ? ` · ${escapeHtml(item.paymentMethod)}` : ''
                 }</div>
                 <img src="${dataUri}" class="receipt-img" />
               </div>`
             )
             .join('')}
         </div>`
      : '';

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<style>
  @page { margin: 28px 30px; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #1E293B; font-size: 11px; line-height: 1.45; margin: 0; }
  .header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #0F172A; padding-bottom: 12px; margin-bottom: 16px; }
  .brand { font-size: 10px; font-weight: 700; letter-spacing: 1.2px; text-transform: uppercase; color: #EA580C; margin-bottom: 4px; }
  h1 { font-size: 20px; margin: 0 0 4px 0; color: #0F172A; }
  .meta { font-size: 11px; color: #64748B; }
  .kpi-row { display: flex; gap: 10px; margin-bottom: 18px; }
  .kpi { flex: 1; background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 8px; padding: 10px 12px; }
  .kpi-label { font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.6px; color: #64748B; margin-bottom: 3px; }
  .kpi-val { font-size: 15px; font-weight: 800; color: #0F172A; }
  .two-col { display: flex; gap: 14px; margin-bottom: 18px; }
  .col { flex: 1; }
  h2 { font-size: 12px; text-transform: uppercase; letter-spacing: 0.7px; color: #334155; margin: 0 0 8px 0; border-bottom: 1px solid #E2E8F0; padding-bottom: 4px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 12px; }
  th { text-align: left; font-size: 9.5px; text-transform: uppercase; letter-spacing: 0.5px; color: #64748B; border-bottom: 1.5px solid #CBD5E1; padding: 6px 6px; }
  td { border-bottom: 1px solid #F1F5F9; padding: 6px 6px; vertical-align: top; }
  .num { text-align: right; }
  .nowrap { white-space: nowrap; }
  .strong { font-weight: 700; color: #0F172A; }
  .merchant { font-weight: 600; color: #0F172A; }
  .note { font-size: 9.5px; color: #64748B; margin-top: 2px; }
  .total-row td { border-top: 2px solid #0F172A; border-bottom: none; font-weight: 800; font-size: 12px; padding-top: 8px; }
  .footer { margin-top: 18px; font-size: 9.5px; color: #94A3B8; text-align: center; }
  .page-break { page-break-before: always; }
  .receipt-grid { display: flex; flex-wrap: wrap; gap: 12px; }
  .receipt-card { width: 47%; border: 1px solid #E2E8F0; border-radius: 8px; padding: 8px; box-sizing: border-box; page-break-inside: avoid; }
  .receipt-head { display: flex; justify-content: space-between; font-weight: 700; font-size: 10.5px; margin-bottom: 2px; }
  .receipt-sub { font-size: 9.5px; color: #64748B; margin-bottom: 6px; }
  .receipt-img { width: 100%; max-height: 260px; object-fit: contain; border-radius: 4px; background: #F8FAFC; }
</style>
</head>
<body>
  <div class="header">
    <div>
      <div class="brand">Wanderer's Ledger · Expense Report</div>
      <h1>${escapeHtml(trip.title)}</h1>
      <div class="meta">${escapeHtml(trip.startDate)} to ${escapeHtml(trip.endDate)} (${burnRate.totalDays} ${burnRate.totalDays === 1 ? 'day' : 'days'})${
        trip.destinationCountry ? ` · ${escapeHtml(trip.destinationCountry)}` : ''
      }</div>
    </div>
    <div class="meta">Currency: <strong>${escapeHtml(curr)}</strong></div>
  </div>

  <div class="kpi-row">
    <div class="kpi">
      <div class="kpi-label">Total Spent</div>
      <div class="kpi-val">${escapeHtml(formatMoney(ledger.totalSpentPreferred, curr))}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Daily Average</div>
      <div class="kpi-val">${escapeHtml(formatMoney(burnRate.avgPerDay, curr))}/day</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Line Items</div>
      <div class="kpi-val">${sorted.length}</div>
    </div>
    ${
      burnRate.budgetPreferred > 0
        ? `<div class="kpi">
             <div class="kpi-label">Budget (${burnRate.percentUsed}%)</div>
             <div class="kpi-val">${escapeHtml(formatMoney(burnRate.budgetPreferred, curr))}</div>
           </div>`
        : ''
    }
  </div>

  <div class="two-col">
    <div class="col">
      <h2>By Category</h2>
      <table>
        <thead><tr><th>Category</th><th class="num">Share</th><th class="num">Amount</th></tr></thead>
        <tbody>${catRowsHtml || '<tr><td colspan="3">No items</td></tr>'}</tbody>
      </table>
    </div>
    <div class="col">
      <h2>By Payment Method</h2>
      <table>
        <thead><tr><th>Method</th><th class="num">Share</th><th class="num">Amount</th></tr></thead>
        <tbody>${pmRowsHtml || '<tr><td colspan="3">No items</td></tr>'}</tbody>
      </table>
    </div>
  </div>

  <h2>Itemized Spend Ledger</h2>
  <table>
    <thead>
      <tr>
        <th>Date</th>
        <th>Merchant / Item</th>
        <th>Category</th>
        <th>Payment</th>
        <th class="num">Original</th>
        <th class="num">Amount (${escapeHtml(curr)})</th>
      </tr>
    </thead>
    <tbody>
      ${itemizedRowsHtml || '<tr><td colspan="6">No expenses logged yet.</td></tr>'}
      <tr class="total-row">
        <td colspan="5">Total (${sorted.length} ${sorted.length === 1 ? 'item' : 'items'})</td>
        <td class="num nowrap">${escapeHtml(formatMoney(ledger.totalSpentPreferred, curr))}</td>
      </tr>
    </tbody>
  </table>

  ${receiptsHtml}

  <div class="footer">Generated offline by Wanderer's Ledger · Date-locked historical FX rates applied where recorded.</div>
</body>
</html>`;
}

export async function exportTripSpendReportPdf(
  trip: Trip,
  ledger: TripSpendLedger,
  burnRate: TripBurnRateSummary,
  includeReceipts: boolean
): Promise<boolean> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const FileSystem = require('expo-file-system/legacy') as typeof import('expo-file-system/legacy');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Print = require('expo-print') as typeof import('expo-print');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { shareLocalFileSafely } = require('./shareMediaService') as typeof import('./shareMediaService');

  const receiptDataUris: Record<string, string> = {};
  if (includeReceipts) {
    for (const item of ledger.items) {
      if (!item.receiptUri) continue;
      try {
        const info = await FileSystem.getInfoAsync(item.receiptUri);
        if (!info.exists) continue;
        const b64 = await FileSystem.readAsStringAsync(item.receiptUri, {
          encoding: FileSystem.EncodingType.Base64,
        });
        const ext = item.receiptUri.toLowerCase().endsWith('.png') ? 'png' : 'jpeg';
        receiptDataUris[item.id] = `data:image/${ext};base64,${b64}`;
      } catch {
        // Skip unreadable receipt file gracefully
      }
    }
  }

  const html = buildTripSpendReportHtml(trip, ledger, burnRate, {
    includeReceipts,
    receiptDataUris,
  });
  const printed = await Print.printToFileAsync({ html });
  const fileName = `${slugifyFileName(trip.title)}_Expense_Report_${trip.startDate}.pdf`;
  const dir = FileSystem.cacheDirectory ?? '';
  let finalUri = printed.uri;
  if (dir) {
    const renamed = `${dir}${fileName}`;
    try {
      await FileSystem.copyAsync({ from: printed.uri, to: renamed });
      finalUri = renamed;
    } catch {
      finalUri = printed.uri;
    }
  }

  return shareLocalFileSafely({
    fileUri: finalUri,
    mimeType: 'application/pdf',
    title: `${trip.title} — Expense Report PDF`,
    uti: 'com.adobe.pdf',
  });
}
