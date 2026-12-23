/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * CAR BOOKING MANAGER — PURE CALCULATION, VALIDATION, FILTERING & COMMUNICATION ENGINE
 *
 * Zero DOM or storage side effects so all business rules can be verified deterministically
 * via `node:test`.
 */

import {
  CarBookingPaymentStatus,
  CarBookingRecord,
  CarBookingStatus,
  Currency,
  Language,
} from '../types';

export const CAR_BOOKING_ID_PREFIX = 'CB-';

export interface CarBookingBalanceSummary {
  totalAmount: number;
  advanceAmount: number;
  remainingBalance: number;
  overpaidAmount: number;
  paymentStatus: CarBookingPaymentStatus;
}

export interface CarBookingFormInput {
  id?: string;
  customerName: string;
  customerMobile: string;
  customerAddress: string;
  customerPhoto?: string;
  fromLocation: string;
  toLocation: string;
  journeyDate: string;
  journeyBsDate?: string;
  journeyTime: string;
  journeyPurpose: string;
  vehicleInfo?: string;
  totalAmount: number | string;
  advanceAmount: number | string;
  currency?: Currency;
  bookingStatus?: CarBookingStatus;
  notes?: string;
}

export interface CarBookingValidationResult {
  valid: boolean;
  errorField?:
    | 'customerName'
    | 'customerMobile'
    | 'fromLocation'
    | 'toLocation'
    | 'journeyDate'
    | 'journeyTime'
    | 'totalAmount'
    | 'advanceAmount';
  errorMessage?: string;
}

export interface CarBookingDashboardStats {
  totalBookings: number;
  upcomingCount: number;
  ongoingCount: number;
  completedCount: number;
  cancelledCount: number;
  totalBookingValue: number;
  totalAdvanceReceived: number;
  totalRemainingBalance: number;
}

export function roundMoney2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function parseNonNegativeNumber(value: number | string | undefined | null): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? roundMoney2(value) : 0;
  }
  if (typeof value === 'string') {
    const cleaned = value.trim().replace(/,/g, '');
    if (!cleaned) return 0;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) && parsed >= 0 ? roundMoney2(parsed) : 0;
  }
  return 0;
}

/**
 * Exact Car Booking Payment Formula:
 *   बाकी पैसा = कुल कार बुकिंग कीमत - Advance Payment
 */
export function calculateCarBookingBalances(
  totalAmountInput: number | string,
  advanceAmountInput: number | string
): CarBookingBalanceSummary {
  const totalAmount = parseNonNegativeNumber(totalAmountInput);
  const advanceAmount = parseNonNegativeNumber(advanceAmountInput);
  const rawDiff = roundMoney2(totalAmount - advanceAmount);
  const remainingBalance = rawDiff > 0 ? rawDiff : 0;
  const overpaidAmount = rawDiff < 0 ? roundMoney2(Math.abs(rawDiff)) : 0;

  let paymentStatus: CarBookingPaymentStatus = 'unpaid';
  if (totalAmount > 0 && remainingBalance === 0) {
    paymentStatus = 'paid';
  } else if (advanceAmount > 0 && remainingBalance > 0) {
    paymentStatus = 'partial';
  } else if (totalAmount === 0 && advanceAmount === 0) {
    paymentStatus = 'unpaid';
  }

  return {
    totalAmount,
    advanceAmount,
    remainingBalance,
    overpaidAmount,
    paymentStatus,
  };
}

/**
 * Generates a unique, human-readable, Firestore-rule-compliant Booking ID
 * e.g. `CB-20261205-7F4K`
 */
export function generateCarBookingId(nowMs = Date.now()): string {
  const d = new Date(nowMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';

  const cryptoObj = (globalThis as any)?.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const bytes = new Uint8Array(4);
    cryptoObj.getRandomValues(bytes);
    for (let i = 0; i < 4; i += 1) {
      suffix += alphabet[bytes[i] % alphabet.length];
    }
  } else {
    for (let i = 0; i < 4; i += 1) {
      suffix += alphabet[Math.floor(Math.random() * alphabet.length)];
    }
  }

  return `${CAR_BOOKING_ID_PREFIX}${y}${m}${day}-${suffix}`;
}

export function getTodayCarBookingDate(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getCurrentCarBookingTime(): string {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function validateCarBookingInput(
  input: CarBookingFormInput,
  language: Language = 'hi'
): CarBookingValidationResult {
  const isHindiLike = language === 'hi' || language === 'ne' || language === 'bho' || language === 'mai';

  if (!String(input.customerName || '').trim()) {
    return {
      valid: false,
      errorField: 'customerName',
      errorMessage: isHindiLike
        ? 'कृपया ग्राहक का नाम दर्ज करें।'
        : 'Please enter the customer name.',
    };
  }

  const rawMobile = String(input.customerMobile || '').trim();
  if (rawMobile) {
    const digits = rawMobile.replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 15) {
      return {
        valid: false,
        errorField: 'customerMobile',
        errorMessage: isHindiLike
          ? 'कृपया सही मोबाइल नंबर दर्ज करें।'
          : 'Please enter a valid mobile number.',
      };
    }
  }

  if (!String(input.fromLocation || '').trim()) {
    return {
      valid: false,
      errorField: 'fromLocation',
      errorMessage: isHindiLike
        ? 'कृपया "कहाँ से जाना है?" स्थान दर्ज करें।'
        : 'Please enter the pickup / From location.',
    };
  }

  if (!String(input.toLocation || '').trim()) {
    return {
      valid: false,
      errorField: 'toLocation',
      errorMessage: isHindiLike
        ? 'कृपया "कहाँ तक जाना है?" गंतव्य दर्ज करें।'
        : 'Please enter the destination / To location.',
    };
  }

  if (!String(input.journeyDate || '').trim()) {
    return {
      valid: false,
      errorField: 'journeyDate',
      errorMessage: isHindiLike
        ? 'कृपया यात्रा की तारीख चुनें।'
        : 'Please select the journey date.',
    };
  }

  if (!String(input.journeyTime || '').trim()) {
    return {
      valid: false,
      errorField: 'journeyTime',
      errorMessage: isHindiLike
        ? 'कृपया जाने का समय चुनें।'
        : 'Please select the departure time.',
    };
  }

  const totalRaw = Number(String(input.totalAmount ?? '').trim().replace(/,/g, ''));
  if (!Number.isFinite(totalRaw) || totalRaw <= 0) {
    return {
      valid: false,
      errorField: 'totalAmount',
      errorMessage: isHindiLike
        ? 'कृपया कुल कार बुकिंग कीमत (0 से अधिक) दर्ज करें।'
        : 'Please enter a total booking price greater than 0.',
    };
  }

  const advStr = String(input.advanceAmount ?? '').trim();
  if (advStr !== '') {
    const advRaw = Number(advStr.replace(/,/g, ''));
    if (!Number.isFinite(advRaw) || advRaw < 0) {
      return {
        valid: false,
        errorField: 'advanceAmount',
        errorMessage: isHindiLike
          ? 'Advance राशि 0 या उससे अधिक होनी चाहिए।'
          : 'Advance payment cannot be negative.',
      };
    }
  }

  return { valid: true };
}

export function buildCarBookingRecord(
  input: CarBookingFormInput,
  ownerUid: string,
  options?: { existingRecord?: CarBookingRecord | null; nowMs?: number }
): CarBookingRecord {
  const now = options?.nowMs ?? Date.now();
  const existing = options?.existingRecord || null;
  const balances = calculateCarBookingBalances(input.totalAmount, input.advanceAmount);

  return {
    id: existing?.id || input.id || generateCarBookingId(now),
    recordType: 'car_booking',
    ownerUid: ownerUid || existing?.ownerUid || 'local_anonymous',
    customerName: String(input.customerName || '').trim(),
    customerMobile: String(input.customerMobile || '').trim(),
    customerAddress: String(input.customerAddress || '').trim(),
    customerPhoto: input.customerPhoto || undefined,
    fromLocation: String(input.fromLocation || '').trim(),
    toLocation: String(input.toLocation || '').trim(),
    journeyDate: String(input.journeyDate || getTodayCarBookingDate()).trim(),
    journeyBsDate: String(input.journeyBsDate || '').trim(),
    journeyTime: String(input.journeyTime || '08:00').trim(),
    journeyPurpose: String(input.journeyPurpose || '').trim(),
    vehicleInfo: String(input.vehicleInfo || '').trim() || undefined,
    totalAmount: balances.totalAmount,
    advanceAmount: balances.advanceAmount,
    remainingBalance: balances.remainingBalance,
    currency: input.currency || existing?.currency || 'NPR',
    bookingStatus: input.bookingStatus || existing?.bookingStatus || 'upcoming',
    paymentStatus: balances.paymentStatus,
    notes: String(input.notes || '').trim() || undefined,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
}

export function formatMoneyAmount(amount: number, currency: Currency = 'NPR'): string {
  const safe = roundMoney2(Number(amount) || 0);
  const symbol = currency === 'INR' ? '₹' : 'NPR';
  const formatted = safe.toLocaleString('en-IN', {
    minimumFractionDigits: safe % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return `${symbol} ${formatted}`;
}

export function formatJourneyTime12h(time24: string): string {
  const match = String(time24 || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return time24 || '-';
  let hour = Number(match[1]);
  const minute = match[2];
  if (!Number.isFinite(hour) || hour < 0 || hour > 23) return time24;
  const period = hour >= 12 ? 'PM' : 'AM';
  hour = hour % 12 || 12;
  return `${String(hour).padStart(2, '0')}:${minute} ${period}`;
}

export function filterCarBookings(
  records: CarBookingRecord[],
  query: string,
  statusFilter: 'all' | CarBookingStatus = 'all',
  dateFilter = ''
): CarBookingRecord[] {
  const q = String(query || '').trim().toLowerCase();
  const dFilter = String(dateFilter || '').trim();

  return records.filter((rec) => {
    if (statusFilter !== 'all' && rec.bookingStatus !== statusFilter) return false;
    if (dFilter && rec.journeyDate !== dFilter && rec.journeyBsDate !== dFilter) return false;
    if (!q) return true;
    const hay = [
      rec.id,
      rec.customerName,
      rec.customerMobile,
      rec.customerAddress,
      rec.fromLocation,
      rec.toLocation,
      rec.journeyPurpose,
      rec.vehicleInfo || '',
      rec.journeyDate,
      rec.journeyBsDate,
    ]
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });
}

export function computeCarBookingStats(records: CarBookingRecord[]): CarBookingDashboardStats {
  let upcomingCount = 0;
  let ongoingCount = 0;
  let completedCount = 0;
  let cancelledCount = 0;
  let totalBookingValue = 0;
  let totalAdvanceReceived = 0;
  let totalRemainingBalance = 0;

  for (const r of records) {
    if (r.bookingStatus === 'upcoming') upcomingCount += 1;
    else if (r.bookingStatus === 'ongoing') ongoingCount += 1;
    else if (r.bookingStatus === 'completed') completedCount += 1;
    else if (r.bookingStatus === 'cancelled') cancelledCount += 1;

    if (r.bookingStatus !== 'cancelled') {
      totalBookingValue += Number(r.totalAmount || 0);
      totalAdvanceReceived += Number(r.advanceAmount || 0);
      totalRemainingBalance += Number(r.remainingBalance || 0);
    }
  }

  return {
    totalBookings: records.length,
    upcomingCount,
    ongoingCount,
    completedCount,
    cancelledCount,
    totalBookingValue: roundMoney2(totalBookingValue),
    totalAdvanceReceived: roundMoney2(totalAdvanceReceived),
    totalRemainingBalance: roundMoney2(totalRemainingBalance),
  };
}

export function formatCarBookingCallUrl(mobile: string): string {
  const raw = String(mobile || '').trim();
  if (!raw) return '';
  const hasPlus = raw.startsWith('+');
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 5) return '';
  return `tel:${hasPlus ? '+' : ''}${digits}`;
}

export function formatCarBookingWhatsAppDigits(mobile: string): string {
  const digits = String(mobile || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10 && digits.startsWith('9')) {
    // 10-digit Nepal mobile defaults to 977 when country code omitted
    return `977${digits}`;
  }
  return digits;
}

export function formatCarBookingWhatsAppMessage(
  record: CarBookingRecord,
  language: Language = 'hi'
): string {
  const isEn = language === 'en';
  const cur = record.currency || 'NPR';
  const lines = isEn
    ? [
        '*GAULE CALCULATOR - Car Booking Confirmation*',
        `Booking ID: ${record.id}`,
        `Customer: ${record.customerName}`,
        record.customerMobile ? `Mobile: ${record.customerMobile}` : '',
        `Route: ${record.fromLocation} -> ${record.toLocation}`,
        `Date: ${record.journeyDate}${record.journeyBsDate ? ` (BS: ${record.journeyBsDate})` : ''}`,
        `Departure Time: ${formatJourneyTime12h(record.journeyTime)}`,
        record.journeyPurpose ? `Purpose: ${record.journeyPurpose}` : '',
        record.vehicleInfo ? `Car/Vehicle: ${record.vehicleInfo}` : '',
        '------------------------------',
        `Total Booking Price: ${formatMoneyAmount(record.totalAmount, cur)}`,
        `Advance Paid: ${formatMoneyAmount(record.advanceAmount, cur)}`,
        `Remaining Balance: ${formatMoneyAmount(record.remainingBalance, cur)}`,
        '------------------------------',
        'Thank you!',
      ]
    : [
        '*GAULE CALCULATOR - कार बुकिंग विवरण*',
        `बुकिंग ID: ${record.id}`,
        `ग्राहक: ${record.customerName}`,
        record.customerMobile ? `मोबाइल: ${record.customerMobile}` : '',
        `यात्रा मार्ग: ${record.fromLocation} → ${record.toLocation}`,
        `तारीख: ${record.journeyDate}${record.journeyBsDate ? ` (वि.सं. ${record.journeyBsDate})` : ''}`,
        `जाने का समय: ${formatJourneyTime12h(record.journeyTime)}`,
        record.journeyPurpose ? `उद्देश्य: ${record.journeyPurpose}` : '',
        record.vehicleInfo ? `कार / वाहन: ${record.vehicleInfo}` : '',
        '------------------------------',
        `कुल बुकिंग कीमत: ${formatMoneyAmount(record.totalAmount, cur)}`,
        `Advance जमा: ${formatMoneyAmount(record.advanceAmount, cur)}`,
        `बाकी पैसा (Due): ${formatMoneyAmount(record.remainingBalance, cur)}`,
        '------------------------------',
        'धन्यवाद!',
      ];

  return lines.filter(Boolean).join('\n');
}

export function formatCarBookingWhatsAppUrl(
  record: CarBookingRecord,
  language: Language = 'hi'
): string {
  const text = encodeURIComponent(formatCarBookingWhatsAppMessage(record, language));
  const digits = formatCarBookingWhatsAppDigits(record.customerMobile);
  return digits ? `https://wa.me/${digits}?text=${text}` : `https://wa.me/?text=${text}`;
}
