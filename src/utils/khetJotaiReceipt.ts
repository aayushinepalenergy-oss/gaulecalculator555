/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * KHET JOTAI – TRACTOR RENT RECEIPT ENGINE (PDF, PRINT & SHARE)
 *
 * Generates official receipts formatted as:
 *   GAULE CALCULATOR
 *   Khet Jotai – Tractor Rent Receipt
 * Works 100% offline across Web/PWA and Android APK WebView via androidBridge.
 */

import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { KhetJotaiRecord } from '../types';
import {
  formatNprAmount,
  formatReadableDuration,
  formatTimeClock,
  splitSecondsToDuration,
} from './khetJotaiEngine';
import {
  copyTextSafe,
  printHtmlDocument,
  saveJsPdfDocument,
  shareBlobNative,
  shareTextNative,
} from './androidBridge';

function escapeHtml(raw: string | undefined | null): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildKhetJotaiReceiptText(record: KhetJotaiRecord): string {
  const workParts = splitSecondsToDuration(record.totalWorkingSeconds);
  const pauseParts = splitSecondsToDuration(record.totalPausedSeconds);
  const lines: string[] = [
    '==============================',
    'GAULE CALCULATOR',
    'Khet Jotai – Tractor Rent Receipt',
    '==============================',
    `Receipt ID: ${record.id}`,
    `Farmer Name: ${record.farmerName || '-'}`,
    `Mobile Number: ${record.farmerMobile || '-'}`,
  ];

  if (record.villageAddress) {
    lines.push(`Village / Address: ${record.villageAddress}`);
  }
  if (record.tractorOwnerName) {
    lines.push(`Tractor Owner: ${record.tractorOwnerName}`);
  }

  lines.push(
    `Date: ${record.date}${record.bsDate ? ` (BS: ${record.bsDate})` : ''}`,
    '------------------------------',
    `Start Time: ${formatTimeClock(record.startTime)}`,
    `End Time: ${formatTimeClock(record.endTime)}`,
    `Total Working Time: ${workParts.hhmmss} (${formatReadableDuration(record.totalWorkingSeconds, false)})`,
    `Paused Time: ${pauseParts.hhmmss} (${formatReadableDuration(record.totalPausedSeconds, false)})`,
    `Hourly Rate: NPR ${formatNprAmount(record.hourlyRate, false)} / hr`,
    '------------------------------',
    `Final Amount (NPR): NPR ${formatNprAmount(record.finalAmount, true)}`,
    '==============================',
    'Generated Offline by GAULE CALCULATOR'
  );

  return lines.join('\n');
}

export function buildKhetJotaiReceiptHtml(record: KhetJotaiRecord): string {
  const workParts = splitSecondsToDuration(record.totalWorkingSeconds);
  const pauseParts = splitSecondsToDuration(record.totalPausedSeconds);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>GAULE CALCULATOR - Khet Jotai Tractor Rent Receipt</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      color: #0F172A;
      background: #FFFFFF;
      padding: 24px;
      line-height: 1.5;
    }
    .receipt {
      max-width: 560px;
      margin: 0 auto;
      border: 1px solid #CBD5E1;
      border-radius: 12px;
      overflow: hidden;
    }
    .header {
      background: #14532D;
      color: #FFFFFF;
      padding: 20px 24px;
      text-align: center;
    }
    .brand {
      font-size: 20px;
      font-weight: 800;
      letter-spacing: 0.06em;
    }
    .subtitle {
      font-size: 13px;
      margin-top: 4px;
      color: #DCFCE7;
      font-weight: 600;
    }
    .body {
      padding: 20px 24px;
    }
    .meta {
      display: flex;
      justify-content: space-between;
      font-size: 12px;
      color: #475569;
      padding-bottom: 12px;
      border-bottom: 1px dashed #CBD5E1;
      margin-bottom: 14px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 16px;
    }
    td {
      padding: 8px 4px;
      font-size: 14px;
      border-bottom: 1px solid #F1F5F9;
      vertical-align: top;
    }
    td.label {
      color: #475569;
      font-weight: 600;
      width: 44%;
    }
    td.val {
      color: #0F172A;
      font-weight: 600;
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .total-box {
      background: #F0FDF4;
      border: 1px solid #BBF7D0;
      border-radius: 10px;
      padding: 14px 16px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-top: 8px;
    }
    .total-label {
      font-size: 14px;
      font-weight: 700;
      color: #14532D;
    }
    .total-amount {
      font-size: 22px;
      font-weight: 800;
      color: #14532D;
      font-variant-numeric: tabular-nums;
    }
    .footer {
      border-top: 1px solid #E2E8F0;
      padding: 12px 24px;
      text-align: center;
      font-size: 11px;
      color: #64748B;
      background: #F8FAFC;
    }
    @media print {
      body { padding: 0; }
      .receipt { border: none; max-width: 100%; }
    }
  </style>
</head>
<body>
  <div class="receipt">
    <div class="header">
      <div class="brand">GAULE CALCULATOR</div>
      <div class="subtitle">Khet Jotai – Tractor Rent Receipt</div>
    </div>
    <div class="body">
      <div class="meta">
        <span>Job ID: ${escapeHtml(record.id)}</span>
        <span>Date: ${escapeHtml(record.date)}${record.bsDate ? ` (BS ${escapeHtml(record.bsDate)})` : ''}</span>
      </div>
      <table>
        <tr><td class="label">Farmer Name</td><td class="val">${escapeHtml(record.farmerName || '-')}</td></tr>
        <tr><td class="label">Mobile Number</td><td class="val">${escapeHtml(record.farmerMobile || '-')}</td></tr>
        ${
          record.villageAddress
            ? `<tr><td class="label">Village / Address</td><td class="val">${escapeHtml(record.villageAddress)}</td></tr>`
            : ''
        }
        ${
          record.tractorOwnerName
            ? `<tr><td class="label">Tractor Owner</td><td class="val">${escapeHtml(record.tractorOwnerName)}</td></tr>`
            : ''
        }
        <tr><td class="label">Start Time</td><td class="val">${escapeHtml(formatTimeClock(record.startTime))}</td></tr>
        <tr><td class="label">End Time</td><td class="val">${escapeHtml(formatTimeClock(record.endTime))}</td></tr>
        <tr><td class="label">Total Working Time</td><td class="val">${escapeHtml(workParts.hhmmss)} (${escapeHtml(formatReadableDuration(record.totalWorkingSeconds, false))})</td></tr>
        <tr><td class="label">Paused Time (Not Billed)</td><td class="val">${escapeHtml(pauseParts.hhmmss)} (${escapeHtml(formatReadableDuration(record.totalPausedSeconds, false))})</td></tr>
        <tr><td class="label">Hourly Rate</td><td class="val">NPR ${escapeHtml(formatNprAmount(record.hourlyRate, false))} / hr</td></tr>
      </table>
      <div class="total-box">
        <span class="total-label">Final Amount (NPR)</span>
        <span class="total-amount">NPR ${escapeHtml(formatNprAmount(record.finalAmount, true))}</span>
      </div>
    </div>
    <div class="footer">
      GAULE CALCULATOR &bull; Offline Tractor Rent Billing Receipt
    </div>
  </div>
</body>
</html>`;
}

function createKhetJotaiPdfDoc(record: KhetJotaiRecord): jsPDF {
  const workParts = splitSecondsToDuration(record.totalWorkingSeconds);
  const pauseParts = splitSecondsToDuration(record.totalPausedSeconds);

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  // Top Header Band
  doc.setFillColor(20, 83, 45);
  doc.rect(0, 0, 210, 30, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text('GAULE CALCULATOR', 105, 13, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.text('Khet Jotai - Tractor Rent Receipt', 105, 22, { align: 'center' });

  // Metadata strip
  doc.setTextColor(71, 85, 105);
  doc.setFontSize(9);
  doc.text(`Job ID: ${record.id}`, 16, 38);
  doc.text(
    `Date: ${record.date}${record.bsDate ? ` (BS: ${record.bsDate})` : ''}`,
    194,
    38,
    { align: 'right' }
  );

  doc.setDrawColor(203, 213, 225);
  doc.line(16, 42, 194, 42);

  // Key-value table
  const rows: Array<[string, string]> = [
    ['Farmer Name', record.farmerName || '-'],
    ['Mobile Number', record.farmerMobile || '-'],
  ];
  if (record.villageAddress) rows.push(['Village / Address', record.villageAddress]);
  if (record.tractorOwnerName) rows.push(['Tractor Owner', record.tractorOwnerName]);
  rows.push(
    ['Date', `${record.date}${record.bsDate ? ` (BS ${record.bsDate})` : ''}`],
    ['Start Time', formatTimeClock(record.startTime)],
    ['End Time', formatTimeClock(record.endTime)],
    [
      'Total Working Time',
      `${workParts.hhmmss} (${formatReadableDuration(record.totalWorkingSeconds, false)})`,
    ],
    [
      'Paused Time (Excluded)',
      `${pauseParts.hhmmss} (${formatReadableDuration(record.totalPausedSeconds, false)})`,
    ],
    ['Hourly Rate', `NPR ${formatNprAmount(record.hourlyRate, false)} / hour`],
    ['Final Amount (NPR)', `NPR ${formatNprAmount(record.finalAmount, true)}`]
  );

  autoTable(doc, {
    startY: 48,
    head: [['Field', 'Details']],
    body: rows,
    theme: 'grid',
    headStyles: {
      fillColor: [20, 83, 45],
      textColor: 255,
      fontStyle: 'bold',
    },
    styles: {
      fontSize: 10,
      cellPadding: 4,
      textColor: [15, 23, 42],
    },
    columnStyles: {
      0: { fontStyle: 'bold', cellWidth: 68, fillColor: [248, 250, 252] },
      1: { cellWidth: 110, halign: 'right' },
    },
    didParseCell(data) {
      if (data.section === 'body' && data.row.index === rows.length - 1) {
        data.cell.styles.fillColor = [240, 253, 244];
        data.cell.styles.textColor = [20, 83, 45];
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.fontSize = 12;
      }
    },
  });

  const finalY = (doc as any).lastAutoTable?.finalY || 175;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.text('GAULE CALCULATOR - Offline Tractor Rent Receipt', 105, finalY + 12, {
    align: 'center',
  });

  return doc;
}

function makePdfFilename(record: KhetJotaiRecord): string {
  const safeFarmer = (record.farmerName || 'farmer')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 24) || 'farmer';
  return `Gaule_KhetJotai_${safeFarmer}_${record.date}.pdf`;
}

export function downloadKhetJotaiReceiptPDF(record: KhetJotaiRecord): string {
  const doc = createKhetJotaiPdfDoc(record);
  const filename = makePdfFilename(record);
  saveJsPdfDocument(doc, filename);
  return filename;
}

export function printKhetJotaiReceipt(record: KhetJotaiRecord): void {
  const html = buildKhetJotaiReceiptHtml(record);
  printHtmlDocument(html, `Khet Jotai Receipt - ${record.farmerName || record.date}`);
}

export async function shareKhetJotaiReceipt(
  record: KhetJotaiRecord,
  mode: 'text' | 'pdf' | 'whatsapp' = 'text'
): Promise<{ shared: boolean; method: string }> {
  const text = buildKhetJotaiReceiptText(record);
  const title = `Khet Jotai Receipt - ${record.farmerName || record.date}`;

  if (mode === 'pdf') {
    try {
      const doc = createKhetJotaiPdfDoc(record);
      const buf = doc.output('arraybuffer');
      const blob = new Blob([buf], { type: 'application/pdf' });
      const filename = makePdfFilename(record);
      const ok = await shareBlobNative(blob, filename, title, 'application/pdf');
      return { shared: ok, method: 'pdf' };
    } catch {
      downloadKhetJotaiReceiptPDF(record);
      return { shared: true, method: 'pdf_download' };
    }
  }

  const nativeOk = await shareTextNative(title, text);
  if (nativeOk) return { shared: true, method: 'native_share' };

  const copiedOk = await copyTextSafe(text);
  if (copiedOk) return { shared: true, method: 'clipboard' };

  return { shared: false, method: 'none' };
}
