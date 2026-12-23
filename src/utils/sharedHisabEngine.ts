/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — PURE CRYPTOGRAPHIC SHARE ID & PAYLOAD SANITIZATION ENGINE
 *
 * Guarantees:
 * - Cryptographically secure, unpredictable Share IDs (60 bits entropy via CSPRNG).
 * - Never generates sequential IDs or short 4-character IDs.
 * - Strictly enforces firebase-blueprint.json schema & volumetric boundaries before writes.
 * - Never embeds private owner email, phone, or database paths inside shared snapshots.
 */

import { Language } from '../types';
import {
  SharedHisabDocument,
  SharedHisabEntry,
  SharedHisabModuleType,
  SharedHisabStatus,
  SharedHisabSummary,
  SharedHisabSyncState,
  ShareRecordDraft,
} from '../types/sharedHisab';
import { pick5 } from './i18nHelper';

// Unambiguous Base32 alphabet (32 chars -> 5 bits per char, excludes 0/O/1/I)
export const SHARE_ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

// Matches firebase-blueprint.json & firestore.rules verbatim
export const SHARE_ID_REGEX = /^[A-Z]{2,4}(-[A-HJ-NP-Z2-9]{4}){2,4}$/;
export const SHARE_ID_MIN_LENGTH = 12;
export const SHARE_ID_MAX_LENGTH = 28;
export const MAX_SHARED_ENTRIES = 250;
export const MAX_TITLE_LENGTH = 160;
export const MAX_NAME_LENGTH = 120;
export const MAX_NOTES_LENGTH = 500;
export const MAX_ENTRY_DESC_LENGTH = 200;

export const MODULE_PREFIX_MAP: Record<SharedHisabModuleType, string> = {
  milk_hisab: 'MLK',
  dairy_hisab: 'DRY',
  customer_hisab: 'KHT',
  shop_hisab: 'SHP',
  byaj_hisab: 'BYJ',
  other_hisab: 'HSB',
};

function getCryptoRandomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
    return bytes;
  }
  throw new Error('Cryptographic random generator is unavailable in this environment.');
}

/**
 * Generates an unpredictable, cryptographically secure Share ID with 60 bits of entropy
 * (12 CSPRNG Base32 chars grouped as PREFIX-XXXX-XXXX-XXXX, e.g., MLK-58A5-K9X2-7P4M).
 */
export function generateCryptographicShareId(
  moduleType: SharedHisabModuleType,
  randomBytesProvider: (len: number) => Uint8Array = getCryptoRandomBytes
): string {
  const prefix = MODULE_PREFIX_MAP[moduleType] || 'HSB';
  const bytes = randomBytesProvider(12);
  if (bytes.length < 12) {
    throw new Error('Insufficient entropy for cryptographic Share ID.');
  }

  let chars = '';
  for (let i = 0; i < 12; i++) {
    // 256 is an exact multiple of 32 (256 / 32 = 8), so `byte & 31` has zero modulo bias!
    chars += SHARE_ID_ALPHABET[bytes[i] & 31];
  }

  const id = `${prefix}-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
  if (!isValidShareIdFormat(id)) {
    throw new Error('Generated Share ID failed format invariant.');
  }
  return id;
}

/**
 * Normalizes user-typed Share ID input (trims whitespace, uppercases, fixes accidental spaces).
 */
export function normalizeShareIdInput(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '-')
    .replace(/[^A-Z0-9-]/g, '');
}

/**
 * Validates Share ID format against the exact Firestore Security Rules regex.
 * Rejects short 4-character IDs, sequential numeric IDs, and oversized strings.
 */
export function isValidShareIdFormat(shareId: string): boolean {
  if (typeof shareId !== 'string') return false;
  if (shareId.length < SHARE_ID_MIN_LENGTH || shareId.length > SHARE_ID_MAX_LENGTH) return false;
  return SHARE_ID_REGEX.test(shareId);
}

/**
 * Extracts a valid cryptographic Share ID from direct user input or a pasted share message
 * (e.g. "MLK-58A5-K9X2-7P4M", "HYD-58A5-K9X2", or "Share ID: MLK-58A5-K9X2-7P4M").
 */
export function extractShareIdFromText(raw: string): string | null {
  const str = String(raw || '').trim();
  if (!str) return null;

  const direct = normalizeShareIdInput(str);
  if (isValidShareIdFormat(direct)) {
    return direct;
  }

  const embedded = str.toUpperCase().match(/\b[A-Z]{2,4}(?:-[A-HJ-NP-Z2-9]{4}){2,4}\b/);
  if (embedded && isValidShareIdFormat(embedded[0])) {
    return embedded[0];
  }
  return null;
}

/**
 * Returns true when input looks like the user is typing/pasting a Share ID (e.g. "MLK-58A5").
 */
export function looksLikePartialShareId(raw: string): boolean {
  const s = String(raw || '').trim().toUpperCase();
  if (!s) return false;
  if (extractShareIdFromText(s)) return true;
  return /^[A-Z]{2,4}-[A-Z0-9-]{2,}$/.test(s);
}

function clampString(value: unknown, maxLen: number, fallback = ''): string {
  const s = typeof value === 'string' ? value.trim() : '';
  if (!s) return fallback;
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function safeFiniteNumber(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(n * 100) / 100;
}

export function sanitizeSharedEntries(entries: SharedHisabEntry[]): SharedHisabEntry[] {
  if (!Array.isArray(entries)) return [];
  const allowedTypes = new Set(['debit', 'credit', 'payment', 'delivery', 'interest', 'item']);

  return entries.slice(0, MAX_SHARED_ENTRIES).map((raw, idx) => {
    const entry: SharedHisabEntry = {
      id: clampString(raw.id || `row_${idx + 1}`, 120, `row_${idx + 1}`),
      description: clampString(raw.description || `Entry ${idx + 1}`, MAX_ENTRY_DESC_LENGTH, `Entry ${idx + 1}`),
      amount: safeFiniteNumber(raw.amount, 0),
    };
    if (raw.date) entry.date = clampString(raw.date, 40);
    if (raw.bsDate) entry.bsDate = clampString(raw.bsDate, 64);
    if (raw.quantity !== undefined && raw.quantity !== null && Number.isFinite(Number(raw.quantity))) {
      entry.quantity = safeFiniteNumber(raw.quantity, 0);
    }
    if (raw.unit) entry.unit = clampString(raw.unit, 32);
    if (raw.rate !== undefined && raw.rate !== null && Number.isFinite(Number(raw.rate))) {
      entry.rate = safeFiniteNumber(raw.rate, 0);
    }
    if (raw.paid !== undefined && raw.paid !== null && Number.isFinite(Number(raw.paid))) {
      entry.paid = safeFiniteNumber(raw.paid, 0);
    }
    if (raw.balance !== undefined && raw.balance !== null && Number.isFinite(Number(raw.balance))) {
      entry.balance = safeFiniteNumber(raw.balance, 0);
    }
    if (raw.type && allowedTypes.has(raw.type)) {
      entry.type = raw.type;
    }
    return entry;
  });
}

export function sanitizeSharedSummary(summary: SharedHisabSummary, entryCountFallback: number): SharedHisabSummary {
  const sanitized: SharedHisabSummary = {
    totalAmount: safeFiniteNumber(summary?.totalAmount, 0),
    paidAmount: safeFiniteNumber(summary?.paidAmount, 0),
    balanceAmount: safeFiniteNumber(summary?.balanceAmount, 0),
    entryCount: Math.max(0, Math.min(100000, Math.floor(safeFiniteNumber(summary?.entryCount, entryCountFallback)))),
  };

  if (summary?.totalQuantity !== undefined && summary?.totalQuantity !== null && Number.isFinite(Number(summary.totalQuantity))) {
    sanitized.totalQuantity = safeFiniteNumber(summary.totalQuantity, 0);
  }
  if (summary?.quantityUnit) sanitized.quantityUnit = clampString(summary.quantityUnit, 32);
  if (summary?.rateLabel) sanitized.rateLabel = clampString(summary.rateLabel, 80);
  if (summary?.extraLabel) sanitized.extraLabel = clampString(summary.extraLabel, 64);
  if (summary?.extraValue) sanitized.extraValue = clampString(summary.extraValue, 120);

  return sanitized;
}

/**
 * Builds a strictly schema-compliant, read-only SharedHisabDocument ready for Firestore & Room.
 */
export function buildSanitizedSharedDocument(params: {
  shareId: string;
  ownerUid: string;
  ownerName: string;
  draft: ShareRecordDraft;
  expiresAtMs?: number | null;
  nowMs?: number;
  version?: number;
  status?: SharedHisabStatus;
}): SharedHisabDocument {
  const now = params.nowMs ?? Date.now();
  const shareId = normalizeShareIdInput(params.shareId);
  if (!isValidShareIdFormat(shareId)) {
    throw new Error('Invalid Share ID format.');
  }
  const ownerUid = clampString(params.ownerUid, 160);
  if (!ownerUid) {
    throw new Error('Owner UID is required to share a record.');
  }

  const sanitizedEntries = sanitizeSharedEntries(params.draft.entries || []);
  const sanitizedSummary = sanitizeSharedSummary(params.draft.summary, sanitizedEntries.length);

  const doc: SharedHisabDocument = {
    shareId,
    ownerUid,
    ownerName: clampString(params.ownerName, MAX_NAME_LENGTH, 'GAULE User'),
    originalRecordId: clampString(params.draft.originalRecordId, 160, `rec_${now}`),
    moduleType: params.draft.moduleType,
    status: params.status ?? 'active',
    readOnly: true,
    currency: params.draft.currency === 'INR' ? 'INR' : 'NPR',
    recordTitle: clampString(params.draft.recordTitle, MAX_TITLE_LENGTH, 'Shared Hisab'),
    summary: sanitizedSummary,
    entries: sanitizedEntries,
    version: Math.max(1, Math.floor(params.version ?? 1)),
    createdAtMs: now,
    updatedAtMs: now,
    expiresAtMs:
      typeof params.expiresAtMs === 'number' && Number.isFinite(params.expiresAtMs) && params.expiresAtMs > 0
        ? Math.floor(params.expiresAtMs)
        : null,
    lastSyncedAt: now,
  };

  const shopName = clampString(params.draft.ownerShopName, MAX_NAME_LENGTH);
  if (shopName) doc.ownerShopName = shopName;

  const customerName = clampString(params.draft.customerName, MAX_NAME_LENGTH);
  if (customerName) doc.customerName = customerName;

  const periodLabel = clampString(params.draft.periodLabel, MAX_NAME_LENGTH);
  if (periodLabel) doc.periodLabel = periodLabel;

  const notes = clampString(params.draft.notes, MAX_NOTES_LENGTH);
  if (notes) doc.notes = notes;

  return doc;
}

/**
 * Evaluates effective viewer-facing share status using the supplied reference clock (server/current time).
 */
export function evaluateEffectiveShareStatus(
  share: Pick<SharedHisabDocument, 'status' | 'expiresAtMs' | 'readOnly'>,
  nowMs: number = Date.now()
): 'active' | 'disabled' | 'revoked' | 'expired' {
  if (!share || share.readOnly !== true) return 'revoked';
  if (share.status === 'revoked') return 'revoked';
  if (share.status === 'disabled') return 'disabled';
  if (typeof share.expiresAtMs === 'number' && share.expiresAtMs > 0 && nowMs >= share.expiresAtMs) {
    return 'expired';
  }
  return 'active';
}

export function getDisplaySyncStatus(
  share: Pick<SharedHisabDocument, 'status' | 'expiresAtMs' | 'readOnly'> & {
    syncState?: 'share_pending' | 'shared_successfully';
  },
  nowMs: number = Date.now()
): SharedHisabSyncState {
  if (share.status === 'revoked') return 'revoked';
  if (typeof share.expiresAtMs === 'number' && share.expiresAtMs > 0 && nowMs >= share.expiresAtMs) {
    return 'expired';
  }
  if (share.status === 'disabled') return 'disabled';
  if (share.syncState === 'share_pending') return 'share_pending';
  return 'shared_successfully';
}

export function getModuleDisplayLabel(moduleType: SharedHisabModuleType, language: Language): string {
  switch (moduleType) {
    case 'milk_hisab':
      return pick5(language, {
        en: 'Milk Hisab',
        hi: 'दूध हिसाब',
        bho: 'दूध हिसाब',
        mai: 'दूध हिसाब',
        ne: 'दुध हिसाब',
      });
    case 'dairy_hisab':
      return pick5(language, {
        en: 'Dairy Hisab',
        hi: 'डेयरी हिसाब',
        bho: 'डेयरी हिसाब',
        mai: 'डेयरी हिसाब',
        ne: 'डेरी हिसाब',
      });
    case 'customer_hisab':
      return pick5(language, {
        en: 'Customer Hisab',
        hi: 'ग्राहक खाता',
        bho: 'ग्राहक खाता',
        mai: 'ग्राहक खाता',
        ne: 'ग्राहक खाता',
      });
    case 'shop_hisab':
      return pick5(language, {
        en: 'Shop Hisab',
        hi: 'दुकान हिसाब',
        bho: 'दुकान हिसाब',
        mai: 'दुकान हिसाब',
        ne: 'पसल हिसाब',
      });
    case 'byaj_hisab':
      return pick5(language, {
        en: 'Byaj Hisab',
        hi: 'ब्याज हिसाब',
        bho: 'ब्याज हिसाब',
        mai: 'ब्याज हिसाब',
        ne: 'ब्याज हिसाब',
      });
    default:
      return pick5(language, {
        en: 'Accounting Hisab',
        hi: 'हिसाब रिकॉर्ड',
        bho: 'हिसाब रिकॉर्ड',
        mai: 'हिसाब रिकॉर्ड',
        ne: 'हिसाब रेकर्ड',
      });
  }
}

export function getStatusDisplayLabel(status: SharedHisabSyncState, language: Language): string {
  switch (status) {
    case 'share_pending':
      return pick5(language, {
        en: 'Share Pending',
        hi: 'शेयर लंबित (Pending)',
        bho: 'शेयर बाकी (Pending)',
        mai: 'शेयर लंबित (Pending)',
        ne: 'शेयर बाँकी (Pending)',
      });
    case 'shared_successfully':
      return pick5(language, {
        en: 'Shared Successfully',
        hi: 'सफलतापूर्वक शेयर हुआ',
        bho: 'सफलतापूर्वक शेयर भइल',
        mai: 'सफलतापूर्वक शेयर भेल',
        ne: 'सफलतापूर्वक शेयर भयो',
      });
    case 'disabled':
      return pick5(language, {
        en: 'Sharing Paused',
        hi: 'शेयर बंद है',
        bho: 'शेयर बंद बा',
        mai: 'शेयर बंद अछि',
        ne: 'शेयर निष्क्रिय',
      });
    case 'expired':
      return pick5(language, {
        en: 'Expired',
        hi: 'अवधि समाप्त (Expired)',
        bho: 'समय समाप्त (Expired)',
        mai: 'अवधि समाप्त (Expired)',
        ne: 'म्याद समाप्त (Expired)',
      });
    case 'revoked':
      return pick5(language, {
        en: 'Revoked',
        hi: 'रद्द किया गया (Revoked)',
        bho: 'रद्द कइल गइल (Revoked)',
        mai: 'रद्द कएल गेल (Revoked)',
        ne: 'रद्द गरिएको (Revoked)',
      });
    case 'access_denied':
    default:
      return pick5(language, {
        en: 'Access Denied',
        hi: 'एक्सेस अस्वीकृत (Access Denied)',
        bho: 'एक्सेस अस्वीकृत (Access Denied)',
        mai: 'एक्सेस अस्वीकृत (Access Denied)',
        ne: 'पहुँच अस्वीकृत (Access Denied)',
      });
  }
}

export function buildSharedHisabCopyMessage(
  share: Pick<SharedHisabDocument, 'shareId' | 'ownerName' | 'recordTitle' | 'moduleType' | 'expiresAtMs'>,
  language: Language
): string {
  const modLabel = getModuleDisplayLabel(share.moduleType, language);
  const expiryLine = share.expiresAtMs
    ? `\nValid Until: ${new Date(share.expiresAtMs).toLocaleDateString('en-GB')}`
    : '';

  if (language === 'en') {
    return (
      `GAULE CALCULATOR — Read-Only Shared Hisab\n` +
      `Record: ${share.recordTitle} (${modLabel})\n` +
      `Owner: ${share.ownerName}\n` +
      `Share ID: ${share.shareId}${expiryLine}\n\n` +
      `Open GAULE Calculator -> SHARED HISAB -> Enter Share ID to view (Read Only).`
    );
  }

  return (
    `GAULE CALCULATOR — रीड-ओनली शेयर हिसाब\n` +
    `हिसाब: ${share.recordTitle} (${modLabel})\n` +
    `मालिक: ${share.ownerName}\n` +
    `Share ID: ${share.shareId}${expiryLine}\n\n` +
    `GAULE Calculator खोलें -> SHARED HISAB -> Share ID डालें और सुरक्षित रूप से देखें (Read Only)।`
  );
}
