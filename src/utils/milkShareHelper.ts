/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Milk Customer Unique Share Code Registry & Full Read-Only Snapshot Builder
 *
 * Guarantees:
 * - Every MilkCustomer receives a unique, persistent cryptographic Share ID (`MLK-XXXX-XXXX-XXXX`)
 *   matching firestore.rules `isValidShareId(shareId)` verbatim.
 * - No two customers ever share the same code on the same owner account.
 * - Compiles full read-only snapshot including start date, rate, total milk, total bill,
 *   total paid, balance due, monthly bills, payments, no-milk / off days, and daily records.
 */

import {
  DailyMilkRecord,
  MilkCustomer,
  MilkPayment,
  MonthlyMilkBill,
  NoMilkDayRecord,
} from '../types/milkManagement';
import {
  SharedHisabDocument,
  SharedHisabEntry,
  ShareRecordDraft,
} from '../types/sharedHisab';
import {
  buildSanitizedSharedDocument,
  generateCryptographicShareId,
  isValidShareIdFormat,
  MAX_SHARED_ENTRIES,
  normalizeShareIdInput,
} from './sharedHisabEngine';
import { authManager } from './authManager';
import { getTodayBS } from './nepaliCalendar';
import { getActiveUserSlipIdentity } from './userIdentityHelper';

const MILK_SHARE_CODE_MAP_KEY = 'ghaule_milk_customer_share_codes_v1';

export const MILK_ENTRY_TAG = {
  START: '[START]',
  NO_MILK: '[NO_MILK]',
  BILL: '[BILL]',
  PAYMENT: '[PAYMENT]',
  DAILY: '[DAILY]',
} as const;

export type MilkSharedEntryCategory = 'start' | 'no_milk' | 'bill' | 'payment' | 'daily';

function getCodeMapStorageKey(explicitUid?: string): string {
  const uid = explicitUid || authManager.getCurrentUser()?.uid || 'guest_local';
  return `${MILK_SHARE_CODE_MAP_KEY}_${uid}`;
}

export function loadMilkShareCodeMap(explicitUid?: string): Record<string, string> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(getCodeMapStorageKey(explicitUid));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const clean: Record<string, string> = {};
    for (const [custId, code] of Object.entries(parsed)) {
      if (typeof code === 'string' && isValidShareIdFormat(code)) {
        clean[custId] = code;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function saveMilkShareCodeMap(map: Record<string, string>, explicitUid?: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(getCodeMapStorageKey(explicitUid), JSON.stringify(map));
  } catch {
    // Storage quota full — ignore silently
  }
}

/**
 * Ensures every milk customer in `customerIds` has its own unique `MLK-XXXX-XXXX-XXXX` code.
 * Reuses `existingShareByCustomerId` if a cloud share already exists for that customer.
 */
export function ensureMilkCustomerShareCodes(
  customerIds: string[],
  existingShareByCustomerId?: Record<string, string>,
  explicitUid?: string
): Record<string, string> {
  const current = loadMilkShareCodeMap(explicitUid);
  const usedCodes = new Set<string>(Object.values(current));
  let changed = false;

  for (const custId of customerIds) {
    if (!custId) continue;

    // Prefer already-published cloud Share ID so UI and cloud never diverge
    const cloudCode = existingShareByCustomerId?.[custId];
    if (cloudCode && isValidShareIdFormat(cloudCode) && current[custId] !== cloudCode) {
      if (current[custId]) usedCodes.delete(current[custId]);
      current[custId] = cloudCode;
      usedCodes.add(cloudCode);
      changed = true;
      continue;
    }

    if (current[custId] && isValidShareIdFormat(current[custId])) {
      continue;
    }

    // Generate guaranteed-unique code for this customer
    let candidate = generateCryptographicShareId('milk_hisab');
    let guard = 0;
    while (usedCodes.has(candidate) && guard < 20) {
      candidate = generateCryptographicShareId('milk_hisab');
      guard += 1;
    }
    current[custId] = candidate;
    usedCodes.add(candidate);
    changed = true;
  }

  if (changed) {
    saveMilkShareCodeMap(current, explicitUid);
  }
  return current;
}

export function getOrAssignMilkCustomerShareCode(
  customerId: string,
  cloudCode?: string,
  explicitUid?: string
): string {
  const map = ensureMilkCustomerShareCodes(
    [customerId],
    cloudCode ? { [customerId]: cloudCode } : undefined,
    explicitUid
  );
  return map[customerId];
}

export function findCustomerIdByMilkShareCode(
  rawCode: string,
  explicitUid?: string
): string | null {
  const normalized = normalizeShareIdInput(rawCode);
  if (!isValidShareIdFormat(normalized)) return null;
  const map = loadMilkShareCodeMap(explicitUid);
  for (const [custId, code] of Object.entries(map)) {
    if (code === normalized) return custId;
  }
  return null;
}

function fmtQty(q: number): string {
  const rounded = Math.round((q || 0) * 100) / 100;
  return `${rounded}`;
}

export interface BuildMilkShareDraftInput {
  customer: MilkCustomer;
  dailyRecords: DailyMilkRecord[];
  payments: MilkPayment[];
  noMilkDays: NoMilkDayRecord[];
  billingCycles: MonthlyMilkBill[];
  totalBilled: number;
  totalPaid: number;
  totalDue: number;
  totalMilkLtr?: number;
  currency?: 'NPR' | 'INR';
  ownerShopName?: string;
}

/**
 * Compiles a complete, strictly schema-compliant Read-Only SharedHisab draft for a MilkCustomer.
 * Includes start date, rate, status, no-milk / off days, payments, bills, and daily records
 * while staying strictly inside MAX_SHARED_ENTRIES (250) and firestore.rules constraints.
 */
export function buildMilkCustomerShareDraft(input: BuildMilkShareDraftInput): ShareRecordDraft {
  const {
    customer,
    dailyRecords,
    payments,
    noMilkDays,
    billingCycles,
    totalBilled,
    totalPaid,
    totalDue,
    currency = 'NPR',
    ownerShopName,
  } = input;

  const bsNow = getTodayBS();
  const todayBS = `${bsNow.year}-${String(bsNow.month).padStart(2, '0')}-${String(bsNow.day).padStart(2, '0')}`;
  const endPeriodLabel =
    customer.status === 'stopped' && customer.stoppedBsDate
      ? customer.stoppedBsDate
      : todayBS || 'आज';
  const periodLabel = `${customer.startBsDate || customer.startDate} देखि ${endPeriodLabel}`.slice(
    0,
    120
  );

  // Merge no-milk dates from both explicit NoMilkDayRecord list AND daily records marked isNoMilk
  const noMilkByDate = new Map<string, { iso: string; bs: string; reason: string }>();
  for (const nm of noMilkDays) {
    if (!nm) continue;
    const key = nm.isoDate || nm.bsDate;
    if (!key) continue;
    noMilkByDate.set(key, {
      iso: nm.isoDate || '',
      bs: nm.bsDate || nm.isoDate || '',
      reason: nm.reason?.trim() || 'दूध नहीं गया / छुट्टी',
    });
  }
  for (const rec of dailyRecords) {
    if (!rec.isNoMilk) continue;
    const key = rec.date || rec.bsDate;
    if (!key || noMilkByDate.has(key)) continue;
    noMilkByDate.set(key, {
      iso: rec.date || '',
      bs: rec.bsDate || rec.date || '',
      reason: rec.note?.trim() || 'दूध नहीं गया / छुट्टी',
    });
  }
  const mergedNoMilk = Array.from(noMilkByDate.values()).sort((a, b) =>
    (b.iso || b.bs).localeCompare(a.iso || a.bs)
  );

  const computedTotalMilk =
    typeof input.totalMilkLtr === 'number' && Number.isFinite(input.totalMilkLtr)
      ? Math.round(input.totalMilkLtr * 100) / 100
      : Math.round(
          dailyRecords
            .filter((r) => !r.isNoMilk)
            .reduce((sum, r) => sum + (Number(r.totalMilk) || 0), 0) * 100
        ) / 100;

  const rateLabel =
    customer.eveningMilkRate && customer.eveningMilkRate !== customer.milkRate
      ? `रु ${customer.milkRate}/${customer.eveningMilkRate} प्रति L`
      : `रु ${customer.milkRate} प्रति L`;

  const statusText =
    customer.status === 'active'
      ? 'सक्रिय'
      : customer.status === 'stopped'
      ? 'बन्द'
      : 'निष्क्रिय';

  const entries: SharedHisabEntry[] = [];

  // 1. Start Date & Account Info (always pinned first so User B sees start date immediately)
  const startDetails = [
    `${MILK_ENTRY_TAG.START} दूध सुरु: ${customer.startBsDate}`,
    `बिहान ${fmtQty(customer.morningMilk)}L / बेलुका ${fmtQty(customer.eveningMilk)}L`,
    `दर रु ${customer.milkRate}/L`,
    `स्थिति: ${statusText}`,
    customer.stoppedBsDate ? `बन्द: ${customer.stoppedBsDate}` : '',
    customer.openingBalance && customer.openingBalance > 0
      ? `पुरानो बाँकी: रु ${customer.openingBalance}`
      : '',
  ]
    .filter(Boolean)
    .join(' • ');

  entries.push({
    id: `start_${customer.id}`,
    date: customer.startDate,
    bsDate: customer.startBsDate,
    description: startDetails,
    quantity: Math.round(((customer.morningMilk || 0) + (customer.eveningMilk || 0)) * 100) / 100,
    unit: 'L/दिन',
    rate: customer.milkRate,
    amount: Math.round(customer.openingBalance || 0),
    balance: Math.round(totalDue),
    type: 'item',
  });

  // 2. Payments (high priority — always show ALL recent payments, up to 60)
  const sortedPayments = [...payments].sort((a, b) =>
    (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0)
  );
  for (const pay of sortedPayments.slice(0, 60)) {
    const methodLabel = (pay.paymentMethod || 'cash').toUpperCase();
    const parts = [
      `${MILK_ENTRY_TAG.PAYMENT} भुक्तानी (${methodLabel})`,
      pay.receiptNumber ? `रसिद ${pay.receiptNumber}` : '',
      pay.note?.trim() || '',
    ].filter(Boolean);
    entries.push({
      id: `pay_${pay.id}`,
      date: pay.date,
      bsDate: pay.bsDate,
      description: parts.join(' • '),
      amount: Math.round(pay.amount || 0),
      paid: Math.round(pay.amount || 0),
      balance: Math.round(pay.remainingBalanceAfter ?? 0),
      type: 'payment',
    });
  }

  // 3. No-Milk / Off Days (high priority — show exact dates milk did not go, up to 60)
  for (let i = 0; i < Math.min(mergedNoMilk.length, 60); i++) {
    const nm = mergedNoMilk[i];
    entries.push({
      id: `off_${i}_${nm.iso || nm.bs}`,
      date: nm.iso,
      bsDate: nm.bs,
      description: `${MILK_ENTRY_TAG.NO_MILK} छुट्टी / दूध गएन • ${nm.reason}`,
      quantity: 0,
      unit: 'L',
      amount: 0,
      type: 'item',
    });
  }

  // 4. Billing Cycles / Monthly Bills (up to 36)
  const sortedBills = [...billingCycles].sort((a, b) => b.cycleNumber - a.cycleNumber);
  for (const bill of sortedBills.slice(0, 36)) {
    const billStatus =
      bill.status === 'paid'
        ? 'क्लियर'
        : bill.status === 'overdue'
        ? 'म्याद नाघ्यो'
        : bill.status === 'partial'
        ? 'आंशिक'
        : 'बाँकी';
    entries.push({
      id: `bill_${bill.id}`,
      date: bill.fromIso,
      bsDate: `${bill.fromBsDate} - ${bill.toBsDate}`,
      description: `${MILK_ENTRY_TAG.BILL} बिल #${bill.cycleNumber} (${bill.cycleName}) • ${billStatus} • ${bill.suppliedDays} दिन दूध / ${bill.noMilkDays} दिन छुट्टी`,
      quantity: Math.round((bill.totalMilkLtr || 0) * 100) / 100,
      unit: 'L',
      amount: Math.round(bill.currentBillAmount || 0),
      paid: Math.round(bill.totalPaid || 0),
      balance: Math.round(bill.remainingBalance || 0),
      type: 'debit',
    });
  }

  // 5. Daily Milk Delivery Records (fill remaining budget up to MAX_SHARED_ENTRIES = 250)
  const remainingSlots = Math.max(0, MAX_SHARED_ENTRIES - entries.length);
  const deliveryRecords = dailyRecords
    .filter((r) => !r.isNoMilk)
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  for (const rec of deliveryRecords.slice(0, remainingSlots)) {
    const breakdown: string[] = [];
    if (rec.morningMilk > 0) breakdown.push(`बिहान ${fmtQty(rec.morningMilk)}L`);
    if (rec.eveningMilk > 0) breakdown.push(`बेलुका ${fmtQty(rec.eveningMilk)}L`);
    const descParts = [
      `${MILK_ENTRY_TAG.DAILY} दूध वितरण`,
      breakdown.join(', ') || `${fmtQty(rec.totalMilk)}L`,
      rec.note?.trim() || '',
    ].filter(Boolean);

    entries.push({
      id: `day_${rec.id}`,
      date: rec.date,
      bsDate: rec.bsDate,
      description: descParts.join(' • '),
      quantity: Math.round((rec.totalMilk || 0) * 100) / 100,
      unit: 'L',
      rate: rec.ratePerLtr,
      amount: Math.round(rec.totalAmount || 0),
      type: 'delivery',
    });
  }

  const slip = getActiveUserSlipIdentity();
  const noteParts = [
    `सुरु मिति: ${customer.startBsDate}`,
    `स्थिति: ${statusText}`,
    `छुट्टी दिन: ${mergedNoMilk.length}`,
    `भुक्तानी: ${payments.length} पटक`,
    customer.notes?.trim() || '',
  ].filter(Boolean);

  return {
    originalRecordId: customer.id,
    moduleType: 'milk_hisab',
    currency,
    recordTitle: `${customer.name} — दूध हिसाब`,
    customerName: customer.name,
    periodLabel,
    summary: {
      totalAmount: Math.round(totalBilled),
      paidAmount: Math.round(totalPaid),
      balanceAmount: Math.round(totalDue),
      entryCount: entries.length,
      totalQuantity: computedTotalMilk,
      quantityUnit: 'L',
      rateLabel,
      extraLabel: 'सुरु मिति',
      extraValue: customer.startBsDate || customer.startDate,
    },
    entries,
    notes: noteParts.join(' | ').slice(0, 500),
    ownerShopName: ownerShopName || slip.name || undefined,
  };
}

/**
 * Classifies a SharedHisabEntry into its milk viewer category (start / no_milk / payment / bill / daily).
 */
export function classifyMilkSharedEntry(entry: SharedHisabEntry): MilkSharedEntryCategory {
  const desc = entry.description || '';
  const id = entry.id || '';
  if (desc.startsWith(MILK_ENTRY_TAG.START) || id.startsWith('start_')) return 'start';
  if (desc.startsWith(MILK_ENTRY_TAG.BILL) || id.startsWith('bill_') || entry.type === 'debit') {
    return 'bill';
  }
  if (
    desc.startsWith(MILK_ENTRY_TAG.PAYMENT) ||
    id.startsWith('pay_') ||
    entry.type === 'payment'
  ) {
    return 'payment';
  }
  if (desc.startsWith(MILK_ENTRY_TAG.NO_MILK) || id.startsWith('off_')) {
    return 'no_milk';
  }
  if (desc.startsWith(MILK_ENTRY_TAG.DAILY) || id.startsWith('day_') || entry.type === 'delivery') {
    return 'daily';
  }
  if (/छुट्टी|दूध गएन|दूध नहीं गया|no milk/i.test(desc)) {
    return 'no_milk';
  }
  return 'daily';
}

/**
 * Strips the internal machine tag prefix (e.g. `[NO_MILK] `) for clean user-facing display.
 */
export function cleanMilkSharedDescription(description: string): string {
  return String(description || '')
    .replace(/^\[(START|NO_MILK|BILL|PAYMENT|DAILY)\]\s*/i, '')
    .trim();
}

/**
 * Builds a local read-only SharedHisabDocument snapshot for same-device preview
 * (useful when User A hasn't signed in with Google yet or is offline).
 */
export function buildLocalPreviewSharedDoc(
  shareId: string,
  draft: ShareRecordDraft
): SharedHisabDocument {
  const user = authManager.getCurrentUser();
  const slip = getActiveUserSlipIdentity();
  return Object.freeze(
    buildSanitizedSharedDocument({
      shareId,
      ownerUid: user?.uid || 'guest_local',
      ownerName: slip.name || user?.name || 'GAULE User',
      draft,
      nowMs: Date.now(),
      version: 1,
      status: 'active',
    })
  );
}
