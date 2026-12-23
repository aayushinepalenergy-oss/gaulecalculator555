/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * CAR BOOKING MANAGER — OFFICIAL RECEIPT, PDF, PRINT & SHARE ENGINE
 *
 * Works 100% offline across Web/PWA and Android APK WebView via androidBridge.
 */

import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { CarBookingRecord, Language } from '../types';
import {
  formatCarBookingWhatsAppMessage,
  formatJourneyTime12h,
  formatMoneyAmount,
} from './carBookingEngine';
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

function getStatusLabelEn(status: CarBookingRecord['bookingStatus']): string {
  switch (status) {
    case 'ongoing':
      return 'Ongoing';
    case 'completed':
      return 'Completed';
    case 'cancelled':
      return 'Cancelled';
    case 'upcoming':
    default:
      return 'Upcoming';
  }
}

export function buildCarBookingReceiptText(
  record: CarBookingRecord,
  language: Language = 'hi'
): string {
  const cur = record.currency || 'NPR';
  const isEn = language === 'en';
  const lines: string[] = isEn
    ? [
        '==============================',
        'GAULE CALCULATOR',
        'Car Booking Receipt',
        '==============================',
        `Booking ID: ${record.id}`,
        `Status: ${getStatusLabelEn(record.bookingStatus)}`,
        `Customer Name: ${record.customerName || '-'}`,
        `Mobile Number: ${record.customerMobile || '-'}`,
        record.customerAddress ? `Address: ${record.customerAddress}` : '',
        '------------------------------',
        `From: ${record.fromLocation || '-'}`,
        `To: ${record.toLocation || '-'}`,
        `Journey Date: ${record.journeyDate}${record.journeyBsDate ? ` (BS: ${record.journeyBsDate})` : ''}`,
        `Departure Time: ${formatJourneyTime12h(record.journeyTime)}`,
        record.journeyPurpose ? `Purpose: ${record.journeyPurpose}` : '',
        record.vehicleInfo ? `Car / Vehicle: ${record.vehicleInfo}` : '',
        '------------------------------',
        `Total Booking Price: ${formatMoneyAmount(record.totalAmount, cur)}`,
        `Advance Payment: ${formatMoneyAmount(record.advanceAmount, cur)}`,
        `Remaining Balance: ${formatMoneyAmount(record.remainingBalance, cur)}`,
        record.notes ? `Notes: ${record.notes}` : '',
        '==============================',
        'Generated Offline by GAULE CALCULATOR',
      ]
    : [
        '==============================',
        'GAULE CALCULATOR',
        'कार बुकिंग रसीद (Car Booking Receipt)',
        '==============================',
        `बुकिंग ID: ${record.id}`,
        `स्थिति: ${getStatusLabelEn(record.bookingStatus)}`,
        `ग्राहक का नाम: ${record.customerName || '-'}`,
        `मोबाइल नंबर: ${record.customerMobile || '-'}`,
        record.customerAddress ? `पूरा पता: ${record.customerAddress}` : '',
        '------------------------------',
        `कहाँ से: ${record.fromLocation || '-'}`,
        `कहाँ तक: ${record.toLocation || '-'}`,
        `यात्रा तारीख: ${record.journeyDate}${record.journeyBsDate ? ` (वि.सं. ${record.journeyBsDate})` : ''}`,
        `जाने का समय: ${formatJourneyTime12h(record.journeyTime)}`,
        record.journeyPurpose ? `यात्रा का उद्देश्य: ${record.journeyPurpose}` : '',
        record.vehicleInfo ? `कार / वाहन: ${record.vehicleInfo}` : '',
        '------------------------------',
        `कुल बुकिंग कीमत: ${formatMoneyAmount(record.totalAmount, cur)}`,
        `Advance जमा: ${formatMoneyAmount(record.advanceAmount, cur)}`,
        `बाकी पैसा (Due): ${formatMoneyAmount(record.remainingBalance, cur)}`,
        record.notes ? `नोट्स: ${record.notes}` : '',
        '==============================',
        'GAULE CALCULATOR द्वारा ऑफ़लाइन निर्मित',
      ];

  return lines.filter(Boolean).join('\n');
}

export function buildCarBookingReceiptHtml(record: CarBookingRecord): string {
  const cur = record.currency || 'NPR';
  const safePhoto =
    record.customerPhoto &&
    (record.customerPhoto.startsWith('data:image/') ||
      record.customerPhoto.startsWith('https://'))
      ? record.customerPhoto
      : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>GAULE CALCULATOR - Car Booking Receipt (${escapeHtml(record.id)})</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      color: #0F172A;
      background: #FFFFFF;
      padding: 20px;
      line-height: 1.5;
    }
    .receipt {
      max-width: 580px;
      margin: 0 auto;
      border: 1px solid #CBD5E1;
      border-radius: 14px;
      overflow: hidden;
    }
    .header {
      background: #1E3A8A;
      color: #FFFFFF;
      padding: 18px 22px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
    }
    .brand {
      font-size: 19px;
      font-weight: 800;
      letter-spacing: 0.04em;
    }
    .subtitle {
      font-size: 12px;
      margin-top: 3px;
      color: #DBEAFE;
      font-weight: 600;
    }
    .badge {
      background: rgba(255,255,255,0.16);
      padding: 5px 11px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      white-space: nowrap;
    }
    .body {
      padding: 18px 22px;
    }
    .customer-row {
      display: flex;
      align-items: center;
      gap: 14px;
      padding-bottom: 14px;
      border-bottom: 1px dashed #CBD5E1;
      margin-bottom: 14px;
    }
    .avatar {
      width: 58px;
      height: 58px;
      border-radius: 12px;
      object-fit: cover;
      border: 1px solid #CBD5E1;
      flex-shrink: 0;
    }
    .meta {
      display: flex;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px;
      font-size: 12px;
      color: #475569;
      margin-bottom: 12px;
    }
    .route-card {
      background: #F8FAFC;
      border: 1px solid #E2E8F0;
      border-radius: 10px;
      padding: 12px 14px;
      margin-bottom: 14px;
      font-size: 14px;
      font-weight: 700;
      color: #0F172A;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 14px;
    }
    td {
      padding: 8px 4px;
      font-size: 13.5px;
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
    .due-box {
      background: #EFF6FF;
      border: 1px solid #BFDBFE;
      border-radius: 10px;
      padding: 13px 16px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-top: 6px;
    }
    .due-label {
      font-size: 14px;
      font-weight: 700;
      color: #1E3A8A;
    }
    .due-amount {
      font-size: 20px;
      font-weight: 800;
      color: #1E3A8A;
      font-variant-numeric: tabular-nums;
    }
    .footer {
      border-top: 1px solid #E2E8F0;
      padding: 11px 22px;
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
      <div>
        <div class="brand">GAULE CALCULATOR</div>
        <div class="subtitle">Car Booking Manager &bull; Booking Slip</div>
      </div>
      <div class="badge">${escapeHtml(getStatusLabelEn(record.bookingStatus))}</div>
    </div>
    <div class="body">
      <div class="meta">
        <span><strong>Booking ID:</strong> ${escapeHtml(record.id)}</span>
        <span><strong>Date:</strong> ${escapeHtml(record.journeyDate)}${record.journeyBsDate ? ` (BS ${escapeHtml(record.journeyBsDate)})` : ''}</span>
      </div>
      <div class="customer-row">
        ${safePhoto ? `<img class="avatar" src="${escapeHtml(safePhoto)}" alt="Customer" />` : ''}
        <div>
          <div style="font-size:16px;font-weight:800;">${escapeHtml(record.customerName || '-')}</div>
          <div style="font-size:13px;color:#475569;">${escapeHtml(record.customerMobile || '-')}</div>
          ${record.customerAddress ? `<div style="font-size:12px;color:#64748B;">${escapeHtml(record.customerAddress)}</div>` : ''}
        </div>
      </div>
      <div class="route-card">
        Route: ${escapeHtml(record.fromLocation)} &rarr; ${escapeHtml(record.toLocation)}
      </div>
      <table>
        <tr><td class="label">Departure Time</td><td class="val">${escapeHtml(formatJourneyTime12h(record.journeyTime))}</td></tr>
        ${record.journeyPurpose ? `<tr><td class="label">Journey Purpose</td><td class="val">${escapeHtml(record.journeyPurpose)}</td></tr>` : ''}
        ${record.vehicleInfo ? `<tr><td class="label">Car / Vehicle</td><td class="val">${escapeHtml(record.vehicleInfo)}</td></tr>` : ''}
        <tr><td class="label">Total Booking Price</td><td class="val">${escapeHtml(formatMoneyAmount(record.totalAmount, cur))}</td></tr>
        <tr><td class="label">Advance Payment</td><td class="val">${escapeHtml(formatMoneyAmount(record.advanceAmount, cur))}</td></tr>
        ${record.notes ? `<tr><td class="label">Notes</td><td class="val">${escapeHtml(record.notes)}</td></tr>` : ''}
      </table>
      <div class="due-box">
        <span class="due-label">Remaining Balance (Due)</span>
        <span class="due-amount">${escapeHtml(formatMoneyAmount(record.remainingBalance, cur))}</span>
      </div>
    </div>
    <div class="footer">
      GAULE CALCULATOR &bull; Offline Car Booking Confirmation Receipt
    </div>
  </div>
</body>
</html>`;
}

function createCarBookingPdfDoc(record: CarBookingRecord): jsPDF {
  const cur = record.currency || 'NPR';
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  doc.setFillColor(30, 58, 138);
  doc.rect(0, 0, 210, 30, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text('GAULE CALCULATOR', 105, 13, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.text('Car Booking Manager - Official Booking Receipt', 105, 22, { align: 'center' });

  doc.setTextColor(71, 85, 105);
  doc.setFontSize(9.5);
  doc.text(`Booking ID: ${record.id}`, 16, 39);
  doc.text(
    `Status: ${getStatusLabelEn(record.bookingStatus)}   |   Date: ${record.journeyDate}${
      record.journeyBsDate ? ` (BS ${record.journeyBsDate})` : ''
    }`,
    194,
    39,
    { align: 'right' }
  );

  doc.setDrawColor(203, 213, 225);
  doc.line(16, 43, 194, 43);

  const rows: Array<[string, string]> = [
    ['Customer Name', record.customerName || '-'],
    ['Mobile Number', record.customerMobile || '-'],
  ];
  if (record.customerAddress) rows.push(['Full Address', record.customerAddress]);
  rows.push(
    ['From Location', record.fromLocation || '-'],
    ['To Location', record.toLocation || '-'],
    ['Journey Date', `${record.journeyDate}${record.journeyBsDate ? ` (BS ${record.journeyBsDate})` : ''}`],
    ['Departure Time', formatJourneyTime12h(record.journeyTime)]
  );
  if (record.journeyPurpose) rows.push(['Purpose of Journey', record.journeyPurpose]);
  if (record.vehicleInfo) rows.push(['Car / Vehicle', record.vehicleInfo]);
  if (record.notes) rows.push(['Notes', record.notes]);
  rows.push(
    ['Total Booking Price', formatMoneyAmount(record.totalAmount, cur)],
    ['Advance Payment', formatMoneyAmount(record.advanceAmount, cur)],
    ['Remaining Balance (Due)', formatMoneyAmount(record.remainingBalance, cur)]
  );

  autoTable(doc, {
    startY: 48,
    head: [['Booking Field', 'Details']],
    body: rows,
    theme: 'grid',
    headStyles: {
      fillColor: [30, 58, 138],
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
        data.cell.styles.fillColor = [239, 246, 255];
        data.cell.styles.textColor = [30, 58, 138];
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.fontSize = 11.5;
      }
    },
  });

  const finalY = (doc as any).lastAutoTable?.finalY || 185;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.text('GAULE CALCULATOR - Offline Car Booking Receipt', 105, finalY + 12, {
    align: 'center',
  });

  return doc;
}

function makePdfFilename(record: CarBookingRecord): string {
  const safeCustomer =
    (record.customerName || 'customer')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 24) || 'customer';
  return `Gaule_CarBooking_${record.id}_${safeCustomer}.pdf`;
}

export function downloadCarBookingReceiptPDF(record: CarBookingRecord): string {
  const doc = createCarBookingPdfDoc(record);
  const filename = makePdfFilename(record);
  saveJsPdfDocument(doc, filename);
  return filename;
}

export function printCarBookingReceipt(record: CarBookingRecord): void {
  const html = buildCarBookingReceiptHtml(record);
  printHtmlDocument(html, `Car Booking Receipt - ${record.id}`);
}

export async function shareCarBookingReceipt(
  record: CarBookingRecord,
  mode: 'text' | 'pdf' | 'whatsapp' = 'text',
  language: Language = 'hi'
): Promise<{ shared: boolean; method: string }> {
  const text =
    mode === 'whatsapp'
      ? formatCarBookingWhatsAppMessage(record, language)
      : buildCarBookingReceiptText(record, language);
  const title = `Car Booking ${record.id} - ${record.customerName}`;

  if (mode === 'pdf') {
    try {
      const doc = createCarBookingPdfDoc(record);
      const buf = doc.output('arraybuffer');
      const blob = new Blob([buf], { type: 'application/pdf' });
      const filename = makePdfFilename(record);
      const ok = await shareBlobNative(blob, filename, title, 'application/pdf');
      return { shared: ok, method: 'pdf' };
    } catch {
      downloadCarBookingReceiptPDF(record);
      return { shared: true, method: 'pdf_download' };
    }
  }

  const nativeOk = await shareTextNative(title, text);
  if (nativeOk) return { shared: true, method: 'native_share' };

  const copiedOk = await copyTextSafe(text);
  if (copiedOk) return { shared: true, method: 'clipboard' };

  return { shared: false, method: 'none' };
}
