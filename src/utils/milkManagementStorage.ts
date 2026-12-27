/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  MilkCustomer,
  DailyMilkRecord,
  MonthlyMilkBill,
  MilkPayment,
  MilkNotificationItem,
  MilkPaymentMethod,
  NoMilkDayRecord,
  MilkAuditLog,
  MilkRateHistoryItem,
  MilkFinalBill,
  PaymentAllocation,
} from '../types/milkManagement';
import {
  bsToAd,
  adToBs,
  getBSDaysInMonth,
  toDevanagari,
  NEPALI_MONTHS,
  formatDateToBS,
} from './nepaliCalendar';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { authManager } from './authManager';
import { auth, db } from '../firebase/config';
import { syncEngine } from '../firebase/syncEngine';
import { resolveRecordAttachmentsForCloud } from '../firebase/storageUploader';
import { offlineRoomDb, makeRoomLocalKey } from './offlineRoomDb';
import {
  buildGauleDoodhBillSummary,
  generateGauleDoodhWhatsAppText,
} from './gauleDoodhBillEngine';
import { downloadTextFile, shareTextNative, copyTextSafe } from './androidBridge';
import {
  moveToRecycleBin,
  isPermanentlyDeletedTombstone,
  isRecordActiveInRecycleBin,
} from './recycleBinEngine';
import type { RecycleBinCascadeChild } from '../types';
import { emitUnifiedNotification } from './unifiedNotifications';

const KEYS = {
  CUSTOMERS: 'ghaule_milk_customers_v2',
  DAILY_RECORDS: 'ghaule_milk_daily_records_v2',
  PAYMENTS: 'ghaule_milk_payments_v2',
  PAYMENT_ALLOCATIONS: 'ghaule_milk_payment_allocations_v2',
  NOTIFICATIONS: 'ghaule_milk_notifications_v2',
  DISMISSED_NOTIFS: 'ghaule_milk_dismissed_notifs_v2',
  SENT_LOCAL_NOTIFS: 'ghaule_milk_sent_local_notifs_v2',
  NO_MILK_DAYS: 'ghaule_milk_no_milk_days_v2',
  AUDIT_LOGS: 'ghaule_milk_audit_logs_v2',
  RATE_HISTORY: 'ghaule_milk_rate_history_v2',
  FINAL_BILLS: 'ghaule_milk_final_bills_v2',
  SYNC_TIMESTAMP: 'ghaule_milk_last_sync_v2',
  SKIPPED_AUTO_DATES: 'ghaule_milk_skipped_auto_dates_v1',
};

export const DEFAULT_MILK_AUTO_ADD_TIME = '00:00';

function getStorageKey(base: string): string {
  const user = authManager.getCurrentUser();
  const uid = user ? user.uid : 'guest_local';
  return `${base}_${uid}`;
}

export function getTodayISOLocal(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getEffectiveRatesForDate(
  customer: MilkCustomer,
  dateISO: string
): { morningRate: number; eveningRate: number } {
  const history = getStoredRateHistory(customer.id)
    .filter((h) => h.effectiveDateISO <= dateISO)
    .sort((a, b) => b.effectiveDateISO.localeCompare(a.effectiveDateISO) || b.createdAt - a.createdAt);

  if (history.length > 0) {
    const latest = history[0];
    const mRate = latest.morningRate ?? latest.rate;
    const eRate = latest.eveningRate ?? latest.rate;
    return { morningRate: mRate, eveningRate: eRate };
  }

  if (customer.futureRate && dateISO >= customer.futureRate.effectiveDateISO) {
    return {
      morningRate: customer.futureRate.rate,
      eveningRate: customer.futureRate.eveningRate ?? customer.futureRate.rate,
    };
  }

  return {
    morningRate: customer.milkRate,
    eveningRate: customer.eveningMilkRate ?? customer.milkRate,
  };
}

// -------------------------------------------------------------
// 1. CUSTOMER MANAGEMENT
// -------------------------------------------------------------

const DEMO_CUSTOMER_IDS = new Set(['mcust_1', 'mcust_2', 'mcust_3']);
const DEMO_PAYMENT_IDS = new Set(['mpay_demo_1']);
const DEMO_PURGED_KEY = 'ghaule_milk_demo_purged_v1';

function isDemoRecordId(id: string): boolean {
  return (
    id.startsWith('mrec_mcust_1_') ||
    id.startsWith('mrec_mcust_2_') ||
    id.startsWith('mrec_mcust_3_')
  );
}

function purgeLegacyDemoMilkDataIfNeeded(force: boolean = false): void {
  if (typeof window === 'undefined') return;
  try {
    const flagKey = getStorageKey(DEMO_PURGED_KEY);
    if (!force && localStorage.getItem(flagKey) === '1') return;

    let removedAny = false;

    const custKey = getStorageKey(KEYS.CUSTOMERS);
    const custRaw = localStorage.getItem(custKey);
    if (custRaw) {
      const parsed = JSON.parse(custRaw);
      if (Array.isArray(parsed)) {
        const filtered = parsed.filter((c: any) => !DEMO_CUSTOMER_IDS.has(c?.id));
        if (filtered.length !== parsed.length) {
          localStorage.setItem(custKey, JSON.stringify(filtered));
          removedAny = true;
        }
      }
    }

    const dailyKey = getStorageKey(KEYS.DAILY_RECORDS);
    const dailyRaw = localStorage.getItem(dailyKey);
    if (dailyRaw) {
      const parsed = JSON.parse(dailyRaw);
      if (Array.isArray(parsed)) {
        const filtered = parsed.filter(
          (r: any) => !DEMO_CUSTOMER_IDS.has(r?.customerId) && !isDemoRecordId(String(r?.id || ''))
        );
        if (filtered.length !== parsed.length) {
          localStorage.setItem(dailyKey, JSON.stringify(filtered));
          removedAny = true;
        }
      }
    }

    const payKey = getStorageKey(KEYS.PAYMENTS);
    const payRaw = localStorage.getItem(payKey);
    if (payRaw) {
      const parsed = JSON.parse(payRaw);
      if (Array.isArray(parsed)) {
        const filtered = parsed.filter(
          (p: any) => !DEMO_PAYMENT_IDS.has(p?.id) && !DEMO_CUSTOMER_IDS.has(p?.customerId)
        );
        if (filtered.length !== parsed.length) {
          localStorage.setItem(payKey, JSON.stringify(filtered));
          removedAny = true;
        }
      }
    }

    const customerScopedKeys = [
      KEYS.PAYMENT_ALLOCATIONS,
      KEYS.NO_MILK_DAYS,
      KEYS.RATE_HISTORY,
      KEYS.FINAL_BILLS,
      KEYS.AUDIT_LOGS,
    ];
    customerScopedKeys.forEach((baseKey) => {
      const k = getStorageKey(baseKey);
      const rawVal = localStorage.getItem(k);
      if (!rawVal) return;
      const parsed = JSON.parse(rawVal);
      if (Array.isArray(parsed)) {
        const filtered = parsed.filter((item: any) => !DEMO_CUSTOMER_IDS.has(item?.customerId));
        if (filtered.length !== parsed.length) {
          localStorage.setItem(k, JSON.stringify(filtered));
          removedAny = true;
        }
      }
    });

    localStorage.setItem(flagKey, '1');
    if (removedAny) {
      triggerBackgroundCloudSync();
    }
  } catch (err) {
    console.warn('Error purging legacy demo milk data:', err);
  }
}

export function getStoredMilkCustomers(): MilkCustomer[] {
  if (typeof window === 'undefined') return [];
  purgeLegacyDemoMilkDataIfNeeded();
  try {
    const raw = localStorage.getItem(getStorageKey(KEYS.CUSTOMERS));
    if (raw === null) {
      return [];
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.warn('Error reading milk customers:', err);
    return [];
  }
}

export function saveMilkCustomer(
  data: Omit<MilkCustomer, 'id' | 'createdAt' | 'updatedAt'>,
  editId?: string
): MilkCustomer {
  const customers = getStoredMilkCustomers();
  const now = Date.now();
  const user = authManager.getCurrentUser();
  const ownerUid = user?.uid || 'guest_local';
  let target: MilkCustomer;
  let isEdit = false;
  let prevCustomer: MilkCustomer | undefined;

  if (editId) {
    const index = customers.findIndex((c) => c.id === editId);
    if (index >= 0) {
      isEdit = true;
      prevCustomer = customers[index];
      target = {
        ...customers[index],
        ...data,
        autoAddDaily: true,
        autoAddTime: DEFAULT_MILK_AUTO_ADD_TIME,
        ownerUid,
        updatedAt: now,
      };
      customers[index] = target;
    } else {
      target = {
        ...data,
        autoAddDaily: true,
        autoAddTime: DEFAULT_MILK_AUTO_ADD_TIME,
        ownerUid,
        id: editId,
        createdAt: now,
        updatedAt: now,
      };
      customers.unshift(target);
    }
  } else {
    target = {
      ...data,
      autoAddDaily: true,
      autoAddTime: DEFAULT_MILK_AUTO_ADD_TIME,
      ownerUid,
      id: `mcust_${now}_${Math.random().toString(36).substring(2, 7)}`,
      createdAt: now,
      updatedAt: now,
    };
    customers.unshift(target);
  }

  localStorage.setItem(getStorageKey(KEYS.CUSTOMERS), JSON.stringify(customers));

  saveAuditLog({
    customerId: target.id,
    customerName: target.name,
    action: isEdit ? 'update_customer' : 'create_customer',
    targetDateBS: target.startBsDate,
    description: isEdit
      ? `ग्राहक विवरण अपडेट गरियो (${target.name} • दर: रु ${target.milkRate}/L)`
      : `नयाँ ग्राहक दर्ता गरियो: ${target.name} (सुरु मिति: ${target.startBsDate})`,
    prevData: prevCustomer ? { name: prevCustomer.name, rate: prevCustomer.milkRate, status: prevCustomer.status } : undefined,
    newData: { name: target.name, rate: target.milkRate, status: target.status },
  });

  triggerBackgroundCloudSync();
  return target;
}

export function deleteMilkCustomer(id: string): void {
  const allCustomers = getStoredMilkCustomers();
  const targetCustomer = allCustomers.find((c) => c.id === id);
  const allDaily = getStoredDailyMilkRecords();
  const childDaily = allDaily.filter((r) => r.customerId === id);
  const allPayments = getStoredMilkPayments();
  const childPayments = allPayments.filter((p) => p.customerId === id);
  const allAllocs = getStoredPaymentAllocations();
  const childAllocs = allAllocs.filter((a) => a.customerId === id);
  const allNoMilk = getStoredNoMilkDays();
  const childNoMilk = allNoMilk.filter((n) => n.customerId === id);
  const allRates = getStoredRateHistory();
  const childRates = allRates.filter((r) => r.customerId === id);

  if (targetCustomer) {
    const cascadeChildren: RecycleBinCascadeChild[] = [
      ...childDaily.map((r) => ({ collection: 'milkManagement', documentId: r.id, subType: 'milk_daily', data: r })),
      ...childPayments.map((p) => ({ collection: 'milkManagement', documentId: p.id, subType: 'milk_payment', data: p })),
      ...childAllocs.map((a) => ({ collection: 'milkManagement', documentId: a.id, subType: 'milk_allocation', data: a })),
      ...childNoMilk.map((n) => ({ collection: 'milkManagement', documentId: n.id, subType: 'milk_no_milk', data: n })),
      ...childRates.map((r) => ({ collection: 'milkManagement', documentId: r.id, subType: 'milk_rate_history', data: r })),
    ];
    moveToRecycleBin({
      originalCollection: 'milkManagement',
      originalDocumentId: targetCustomer.id,
      originalSubType: 'milk_customer',
      recordName: targetCustomer.name || 'Milk Customer',
      recordType: 'Milk Customer',
      originalModule: 'milkManagement',
      originalData: targetCustomer,
      cascadeChildren,
    });
  }

  const customers = allCustomers.filter((c) => c.id !== id);
  localStorage.setItem(getStorageKey(KEYS.CUSTOMERS), JSON.stringify(customers));

  const daily = allDaily.filter((r) => r.customerId !== id);
  localStorage.setItem(getStorageKey(KEYS.DAILY_RECORDS), JSON.stringify(daily));

  const payments = allPayments.filter((p) => p.customerId !== id);
  localStorage.setItem(getStorageKey(KEYS.PAYMENTS), JSON.stringify(payments));

  const allocs = allAllocs.filter((a) => a.customerId !== id);
  localStorage.setItem(getStorageKey(KEYS.PAYMENT_ALLOCATIONS), JSON.stringify(allocs));

  const noMilk = allNoMilk.filter((n) => n.customerId !== id);
  localStorage.setItem(getStorageKey(KEYS.NO_MILK_DAYS), JSON.stringify(noMilk));

  const rates = allRates.filter((r) => r.customerId !== id);
  localStorage.setItem(getStorageKey(KEYS.RATE_HISTORY), JSON.stringify(rates));

  triggerBackgroundCloudSync();
}

export function toggleMilkCustomerStatus(
  id: string,
  newStatus: 'active' | 'stopped' | 'inactive',
  reason?: string
): MilkCustomer | null {
  const customers = getStoredMilkCustomers();
  const index = customers.findIndex((c) => c.id === id);
  if (index < 0) return null;

  const prev = customers[index];
  const todayBS = adToBs(new Date());
  const todayBSStr = `${todayBS.year}-${String(todayBS.month).padStart(2, '0')}-${String(
    todayBS.day
  ).padStart(2, '0')}`;

  const updated: MilkCustomer = {
    ...prev,
    status: newStatus,
    stoppedDate: newStatus !== 'active' ? getTodayISOLocal() : undefined,
    stoppedBsDate: newStatus !== 'active' ? todayBSStr : undefined,
    stoppedReason: newStatus !== 'active' ? reason || 'ग्राहकको अनुरोधमा दूध बन्द' : undefined,
    updatedAt: Date.now(),
  };

  customers[index] = updated;
  localStorage.setItem(getStorageKey(KEYS.CUSTOMERS), JSON.stringify(customers));

  saveAuditLog({
    customerId: updated.id,
    customerName: updated.name,
    action: 'status_change',
    targetDateBS: todayBSStr,
    description: `ग्राहक स्थिति परिवर्तन: ${prev.status} → ${newStatus}${reason ? ` (${reason})` : ''}`,
    prevData: { status: prev.status },
    newData: { status: newStatus, reason },
  });

  triggerBackgroundCloudSync();
  return updated;
}

// -------------------------------------------------------------
// 2. DAILY MILK RECORD MANAGEMENT
// -------------------------------------------------------------

export function getStoredDailyMilkRecords(customerId?: string): DailyMilkRecord[] {
  if (typeof window === 'undefined') return [];
  purgeLegacyDemoMilkDataIfNeeded();
  try {
    const raw = localStorage.getItem(getStorageKey(KEYS.DAILY_RECORDS));
    if (raw === null) {
      return [];
    }
    const records: DailyMilkRecord[] = JSON.parse(raw);
    if (!Array.isArray(records)) return [];
    if (customerId) {
      return records.filter((r) => r.customerId === customerId);
    }
    return records;
  } catch (err) {
    console.warn('Error reading daily milk records:', err);
    return [];
  }
}

export function saveDailyMilkRecord(
  data: Omit<DailyMilkRecord, 'id' | 'createdAt' | 'updatedAt'>,
  editId?: string
): DailyMilkRecord {
  const records = getStoredDailyMilkRecords();
  const now = Date.now();
  const user = authManager.getCurrentUser();
  const ownerUid = user?.uid || 'guest_local';
  let target: DailyMilkRecord;
  let wasEdit = false;
  let prevRecord: DailyMilkRecord | undefined;

  const existingSameDateIndex = records.findIndex(
    (r) => r.customerId === data.customerId && r.date === data.date && r.id !== editId
  );

  if (editId) {
    const idx = records.findIndex((r) => r.id === editId);
    if (idx >= 0) {
      wasEdit = true;
      prevRecord = records[idx];
      target = { ...records[idx], ...data, ownerUid, updatedAt: now };
      records[idx] = target;
    } else {
      target = { ...data, ownerUid, id: editId, createdAt: now, updatedAt: now };
      records.unshift(target);
    }
  } else if (existingSameDateIndex >= 0) {
    wasEdit = true;
    prevRecord = records[existingSameDateIndex];
    target = {
      ...records[existingSameDateIndex],
      ...data,
      ownerUid,
      updatedAt: now,
    };
    records[existingSameDateIndex] = target;
  } else {
    target = {
      ...data,
      ownerUid,
      id: `mrec_${now}_${Math.random().toString(36).substring(2, 7)}`,
      createdAt: now,
      updatedAt: now,
    };
    records.unshift(target);
  }

  // If this date was previously marked as No Milk Day and now milk > 0 is recorded, remove from no_milk_days
  if (!data.isNoMilk && data.totalMilk > 0) {
    const noMilkList = getStoredNoMilkDays();
    const filteredNoMilk = noMilkList.filter(
      (n) => !(n.customerId === data.customerId && (n.bsDate === data.bsDate || n.isoDate === data.date))
    );
    if (filteredNoMilk.length !== noMilkList.length) {
      localStorage.setItem(getStorageKey(KEYS.NO_MILK_DAYS), JSON.stringify(filteredNoMilk));
    }
  }

  records.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  localStorage.setItem(getStorageKey(KEYS.DAILY_RECORDS), JSON.stringify(records));
  clearAutoDateSkipped(data.customerId, data.date);

  // Record Audit Log for edits or new daily entries
  if (wasEdit && prevRecord && !data.isNoMilk) {
    saveAuditLog({
      customerId: data.customerId,
      customerName: data.customerName,
      action: 'edit_daily_entry',
      targetDateBS: data.bsDate,
      description: `${data.bsDate} को दूध रेकर्ड सम्पादन: ${prevRecord.totalMilk}L (रु ${prevRecord.totalAmount}) → ${data.totalMilk}L (रु ${data.totalAmount})`,
      prevData: { morning: prevRecord.morningMilk, evening: prevRecord.eveningMilk, total: prevRecord.totalMilk, amount: prevRecord.totalAmount },
      newData: { morning: data.morningMilk, evening: data.eveningMilk, total: data.totalMilk, amount: data.totalAmount },
    });
  } else if (!wasEdit && !data.isNoMilk) {
    saveAuditLog({
      customerId: data.customerId,
      customerName: data.customerName,
      action: 'daily_entry',
      targetDateBS: data.bsDate,
      description: `${data.bsDate}: बिहान ${data.morningMilk}L + बेलुका ${data.eveningMilk}L = ${data.totalMilk}L (रु ${data.totalAmount})`,
      newData: { morning: data.morningMilk, evening: data.eveningMilk, total: data.totalMilk, amount: data.totalAmount },
    });
  }

  triggerBackgroundCloudSync();
  if (!data.isNoMilk) {
    emitUnifiedNotification({
      ownerUid,
      title: wasEdit ? 'Hisab Updated' : 'New Hisab Saved',
      message: `${data.customerName}: ${data.totalMilk}L (रु ${data.totalAmount}) on ${data.bsDate}.`,
      type: wasEdit ? 'hisab_updated' : 'hisab_saved',
      relatedModule: 'milk_management',
      relatedRecordId: data.customerId,
      dedupKey: `milk_day_${data.customerId}_${data.date}`,
      dedupWindowMs: 15_000,
      triggerOsPush: false,
      triggerAlertCue: false,
    });
  }
  return target;
}

export function getMissingRegularMilkDaysSummary(customer: MilkCustomer): {
  missingDaysCount: number;
  estimatedAmount: number;
  fromIso: string;
  toIso: string;
} {
  const dailyLtr = (customer.morningMilk || 0) + (customer.eveningMilk || 0);
  const todayIso = getTodayISOLocal();
  if (customer.status !== 'active' || dailyLtr <= 0 || !customer.startDate || customer.startDate > todayIso) {
    return { missingDaysCount: 0, estimatedAmount: 0, fromIso: customer.startDate || todayIso, toIso: todayIso };
  }

  const existingDates = new Set(getStoredDailyMilkRecords(customer.id).map((r) => r.date));
  const noMilkDates = new Set(getStoredNoMilkDays(customer.id).map((n) => n.isoDate));

  let missingDaysCount = 0;
  let estimatedAmount = 0;
  let cur = new Date(customer.startDate + 'T00:00:00Z');
  const end = new Date(todayIso + 'T00:00:00Z');
  const maxLoop = 400; // safeguard for ~13 months
  let steps = 0;

  while (cur <= end && steps < maxLoop) {
    const iso = cur.toISOString().split('T')[0];
    if (!existingDates.has(iso) && !noMilkDates.has(iso)) {
      const rates = getEffectiveRatesForDate(customer, iso);
      missingDaysCount++;
      estimatedAmount += Math.round(
        (customer.morningMilk || 0) * rates.morningRate + (customer.eveningMilk || 0) * rates.eveningRate
      );
    }
    cur = new Date(cur.getTime() + 24 * 60 * 60 * 1000);
    steps++;
  }

  return {
    missingDaysCount,
    estimatedAmount,
    fromIso: customer.startDate,
    toIso: todayIso,
  };
}

export function autoFillMissingDailyEntriesForCycle(
  customer: MilkCustomer,
  fromIso: string,
  toIso: string
): number {
  const allRecords = getStoredDailyMilkRecords();
  const existing = allRecords.filter((r) => r.customerId === customer.id);
  const noMilk = getStoredNoMilkDays(customer.id);
  const todayIso = getTodayISOLocal();
  const capEndIso = toIso < todayIso ? toIso : todayIso;
  if (!fromIso || fromIso > capEndIso) return 0;

  const user = authManager.getCurrentUser();
  const ownerUid = user?.uid || 'guest_local';
  const existingDates = new Set(existing.map((r) => r.date));
  const noMilkDates = new Set(noMilk.map((n) => n.isoDate));

  let added = 0;
  const now = Date.now();
  let cur = new Date(fromIso + 'T00:00:00Z');
  const end = new Date(capEndIso + 'T00:00:00Z');
  let steps = 0;

  while (cur <= end && steps < 400) {
    const iso = cur.toISOString().split('T')[0];
    if (!existingDates.has(iso) && !noMilkDates.has(iso)) {
      const bs = adToBs(cur);
      const bsStr = `${bs.year}-${String(bs.month).padStart(2, '0')}-${String(bs.day).padStart(2, '0')}`;
      const rates = getEffectiveRatesForDate(customer, iso);
      const m = customer.morningMilk || 0;
      const e = customer.eveningMilk || 0;
      const totalMilk = Math.round((m + e) * 100) / 100;
      const totalAmount = Math.round(m * rates.morningRate + e * rates.eveningRate);

      allRecords.unshift({
        id: `mrec_${now}_${steps}_${Math.random().toString(36).substring(2, 6)}`,
        ownerUid,
        customerId: customer.id,
        customerName: customer.name,
        date: iso,
        bsDate: bsStr,
        bsYear: bs.year,
        bsMonth: bs.month,
        bsDay: bs.day,
        morningMilk: m,
        eveningMilk: e,
        totalMilk,
        ratePerLtr: rates.morningRate,
        eveningRatePerLtr: rates.eveningRate,
        totalAmount,
        isNoMilk: false,
        note: 'नियमित दैनिक स्वचालित प्रविष्टि (Auto-fill)',
        createdAt: now,
        updatedAt: now,
      });
      added++;
      clearAutoDateSkipped(customer.id, iso);
    }
    cur = new Date(cur.getTime() + 24 * 60 * 60 * 1000);
    steps++;
  }

  if (added > 0) {
    allRecords.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    localStorage.setItem(getStorageKey(KEYS.DAILY_RECORDS), JSON.stringify(allRecords));
    saveAuditLog({
      customerId: customer.id,
      customerName: customer.name,
      action: 'daily_entry',
      targetDateBS: customer.startBsDate,
      description: `स्वतः प्रविष्टि: ${added} दिनको नियमित दूध रेकर्ड गरियो (${fromIso} → ${capEndIso})`,
      newData: { added, fromIso, toIso: capEndIso },
    });
    triggerBackgroundCloudSync();
  }

  return added;
}

function getSkippedAutoDatesMap(): Record<string, string[]> {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(getStorageKey(KEYS.SKIPPED_AUTO_DATES));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveSkippedAutoDatesMap(map: Record<string, string[]>): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(getStorageKey(KEYS.SKIPPED_AUTO_DATES), JSON.stringify(map));
  } catch {}
}

export function markAutoDateSkipped(customerId: string, dateIso: string): void {
  if (!customerId || !dateIso) return;
  const map = getSkippedAutoDatesMap();
  const list = Array.isArray(map[customerId]) ? map[customerId] : [];
  if (!list.includes(dateIso)) {
    map[customerId] = [...list, dateIso].slice(-400);
    saveSkippedAutoDatesMap(map);
  }
}

export function clearAutoDateSkipped(customerId: string, dateIso: string): void {
  if (!customerId || !dateIso) return;
  const map = getSkippedAutoDatesMap();
  const list = map[customerId];
  if (!Array.isArray(list) || !list.includes(dateIso)) return;
  const next = list.filter((d) => d !== dateIso);
  if (next.length === 0) {
    delete map[customerId];
  } else {
    map[customerId] = next;
  }
  saveSkippedAutoDatesMap(map);
}

export function normalizeAutoAddTime(raw?: string): string {
  const clean = String(raw || '').trim();
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(clean);
  if (!match) return DEFAULT_MILK_AUTO_ADD_TIME;
  return `${match[1].padStart(2, '0')}:${match[2]}`;
}

export function getCustomerAutoAddTime(customer: MilkCustomer): string {
  return normalizeAutoAddTime(customer.autoAddTime);
}

export function isCustomerAutoAddEnabled(customer: MilkCustomer): boolean {
  const dailyLtr = (customer.morningMilk || 0) + (customer.eveningMilk || 0);
  return customer.status === 'active' && dailyLtr > 0;
}

export function formatAutoAddTimeDisplay(hhmm?: string, language = 'hi'): string {
  const norm = normalizeAutoAddTime(hhmm);
  const [hStr, mStr] = norm.split(':');
  const h = Number(hStr);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const isPm = h >= 12;
  if (language === 'en') {
    return `${h12}:${mStr} ${isPm ? 'PM' : 'AM'}`;
  }
  const period =
    language === 'ne'
      ? isPm
        ? h >= 16
          ? 'बेलुका'
          : 'दिउँसो'
        : 'बिहान'
      : isPm
        ? h >= 16
          ? 'शाम'
          : 'दोपहर'
        : 'सुबह';
  return `${period} ${h12}:${mStr}`;
}

export function shiftIsoDate(iso: string, deltaDays: number): string {
  const base = new Date(`${iso}T00:00:00Z`);
  if (isNaN(base.getTime())) return iso;
  base.setUTCDate(base.getUTCDate() + deltaDays);
  return base.toISOString().split('T')[0];
}

export function computeAutoAddCutoffIso(
  now = new Date(),
  _scheduledHHMM = DEFAULT_MILK_AUTO_ADD_TIME,
  todayIsoOverride?: string
): {
  todayIso: string;
  yesterdayIso: string;
  currentHHMM: string;
  scheduledHHMM: string;
  todayDue: boolean;
  targetMaxIso: string;
} {
  const todayIso = todayIsoOverride || getTodayISOLocal(now);
  const yesterdayIso = shiftIsoDate(todayIso, -1);
  const currentHHMM = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  return {
    todayIso,
    yesterdayIso,
    currentHHMM,
    scheduledHHMM: DEFAULT_MILK_AUTO_ADD_TIME,
    todayDue: true,
    targetMaxIso: todayIso,
  };
}

let isRunningScheduledAutoAdd = false;

export interface AutoDailyMilkRunResult {
  totalAddedDays: number;
  customersUpdated: number;
  addedDetails: Array<{
    customerId: string;
    customerName: string;
    addedDays: number;
    addedAmount: number;
  }>;
}

/**
 * Automatically adds missing regular daily milk entries & exact daily rupees
 * for every active customer with daily auto-add enabled once their daily schedule
 * time (default 06:00 / 6:00 AM) has been reached.
 * - Never overwrites existing daily entries or No-Milk days.
 * - Never resurrects single days explicitly deleted by the user.
 */
export function runScheduledDailyMilkAutoAdd(options?: {
  now?: Date;
  todayIso?: string;
  customerId?: string;
}): AutoDailyMilkRunResult {
  const emptyResult: AutoDailyMilkRunResult = {
    totalAddedDays: 0,
    customersUpdated: 0,
    addedDetails: [],
  };
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return emptyResult;
  if (isRunningScheduledAutoAdd) return emptyResult;

  isRunningScheduledAutoAdd = true;
  try {
    const customers = getStoredMilkCustomers();
    if (customers.length === 0) return emptyResult;

    const allRecords = getStoredDailyMilkRecords();
    const allNoMilk = getStoredNoMilkDays();
    const skippedMap = getSkippedAutoDatesMap();
    const user = authManager.getCurrentUser();
    const ownerUid = user?.uid || 'guest_local';
    const nowDate = options?.now || new Date();
    const nowMs = nowDate.getTime();

    const addedDetails: AutoDailyMilkRunResult['addedDetails'] = [];
    let totalAddedDays = 0;

    for (const customer of customers) {
      if (options?.customerId && customer.id !== options.customerId) continue;
      if (!isCustomerAutoAddEnabled(customer)) continue;

      const scheduledHHMM = getCustomerAutoAddTime(customer);
      const cutoff = computeAutoAddCutoffIso(nowDate, scheduledHHMM, options?.todayIso);
      const fromIso =
        customer.autoAddFromDate && customer.autoAddFromDate > customer.startDate
          ? customer.autoAddFromDate
          : customer.startDate;

      if (!fromIso || fromIso > cutoff.targetMaxIso) continue;

      const existingDates = new Set(
        allRecords.filter((r) => r.customerId === customer.id).map((r) => r.date)
      );
      const noMilkDates = new Set(
        allNoMilk.filter((n) => n.customerId === customer.id).map((n) => n.isoDate)
      );
      const skippedDates = new Set(skippedMap[customer.id] || []);

      let custAdded = 0;
      let custAddedAmount = 0;
      let cur = new Date(`${fromIso}T00:00:00Z`);
      const end = new Date(`${cutoff.targetMaxIso}T00:00:00Z`);
      let steps = 0;

      while (cur <= end && steps < 400) {
        const iso = cur.toISOString().split('T')[0];
        if (!existingDates.has(iso) && !noMilkDates.has(iso) && !skippedDates.has(iso)) {
          const bs = adToBs(cur);
          const bsStr = `${bs.year}-${String(bs.month).padStart(2, '0')}-${String(bs.day).padStart(2, '0')}`;
          const rates = getEffectiveRatesForDate(customer, iso);
          const m = customer.morningMilk || 0;
          const e = customer.eveningMilk || 0;
          const totalMilk = Math.round((m + e) * 100) / 100;
          const totalAmount = Math.round(m * rates.morningRate + e * rates.eveningRate);

          allRecords.unshift({
            id: `mrec_${nowMs}_auto_${steps}_${Math.random().toString(36).substring(2, 6)}`,
            ownerUid,
            customerId: customer.id,
            customerName: customer.name,
            date: iso,
            bsDate: bsStr,
            bsYear: bs.year,
            bsMonth: bs.month,
            bsDay: bs.day,
            morningMilk: m,
            eveningMilk: e,
            totalMilk,
            ratePerLtr: rates.morningRate,
            eveningRatePerLtr: rates.eveningRate,
            totalAmount,
            isNoMilk: false,
            note: `रोज़ाना स्वचालित हिसाब (Auto @ ${scheduledHHMM})`,
            createdAt: nowMs,
            updatedAt: nowMs,
          });
          existingDates.add(iso);
          custAdded += 1;
          custAddedAmount += totalAmount;
        }
        cur = new Date(cur.getTime() + 24 * 60 * 60 * 1000);
        steps += 1;
      }

      if (custAdded > 0) {
        totalAddedDays += custAdded;
        addedDetails.push({
          customerId: customer.id,
          customerName: customer.name,
          addedDays: custAdded,
          addedAmount: custAddedAmount,
        });
      }
    }

    if (totalAddedDays > 0) {
      allRecords.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
      localStorage.setItem(getStorageKey(KEYS.DAILY_RECORDS), JSON.stringify(allRecords));
      for (const item of addedDetails) {
        saveAuditLog({
          customerId: item.customerId,
          customerName: item.customerName,
          action: 'daily_entry',
          description: `स्वचालित दैनिक दूध प्रविष्टि: ${item.addedDays} दिन (रु ${item.addedAmount.toLocaleString()}) स्वतः हिसाबमा जोडियो`,
          newData: item,
        });
      }
      triggerBackgroundCloudSync();
      syncEngine.notifyDataUpdate('milkManagement');
    }

    return {
      totalAddedDays,
      customersUpdated: addedDetails.length,
      addedDetails,
    };
  } finally {
    isRunningScheduledAutoAdd = false;
  }
}

export function saveBatchDailyMilkRecords(
  entries: Array<{
    customerId: string;
    customerName: string;
    morningMilk: number;
    eveningMilk: number;
    ratePerLtr: number;
    eveningRatePerLtr?: number;
    isNoMilk: boolean;
    note?: string;
  }>,
  dateISO: string,
  bsDate: string
): void {
  const bsParts = bsDate.split('-').map((p) => parseInt(p, 10));
  const bsYear = bsParts[0] || 2083;
  const bsMonth = bsParts[1] || 1;
  const bsDay = bsParts[2] || 1;

  entries.forEach((item) => {
    const totalMilk = item.isNoMilk
      ? 0
      : Math.round((item.morningMilk + item.eveningMilk) * 100) / 100;
    const eRate = item.eveningRatePerLtr ?? item.ratePerLtr;
    const totalAmount = item.isNoMilk
      ? 0
      : Math.round(item.morningMilk * item.ratePerLtr + item.eveningMilk * eRate);

    saveDailyMilkRecord({
      customerId: item.customerId,
      customerName: item.customerName,
      date: dateISO,
      bsDate,
      bsYear,
      bsMonth,
      bsDay,
      morningMilk: item.isNoMilk ? 0 : item.morningMilk,
      eveningMilk: item.isNoMilk ? 0 : item.eveningMilk,
      totalMilk,
      ratePerLtr: item.ratePerLtr,
      eveningRatePerLtr: eRate,
      totalAmount,
      isNoMilk: item.isNoMilk,
      note: item.note,
    });
  });
}

export function deleteDailyMilkRecord(id: string): void {
  const all = getStoredDailyMilkRecords();
  const target = all.find((r) => r.id === id);
  if (target) {
    moveToRecycleBin({
      originalCollection: 'milkManagement',
      originalDocumentId: target.id,
      originalSubType: 'milk_daily',
      recordName: `${target.customerName || 'Milk'} (${target.bsDate || target.date} • ${target.totalMilk}L)`,
      recordType: 'Daily Milk Entry',
      originalModule: 'milkManagement',
      originalData: target,
    });
  }
  const records = all.filter((r) => r.id !== id);
  localStorage.setItem(getStorageKey(KEYS.DAILY_RECORDS), JSON.stringify(records));
  if (target) {
    markAutoDateSkipped(target.customerId, target.date);
    saveAuditLog({
      customerId: target.customerId,
      customerName: target.customerName,
      action: 'delete_daily_entry',
      targetDateBS: target.bsDate,
      description: `${target.bsDate} को दैनिक दूध रेकर्ड हटाइयो (${target.totalMilk}L, रु ${target.totalAmount})`,
      prevData: target,
    });
  }
  triggerBackgroundCloudSync();
}

// -------------------------------------------------------------
// 3. AUTOMATIC MONTHLY BILLING CYCLES + FIFO PAYMENT ALLOCATION
// -------------------------------------------------------------

export function getStoredPaymentAllocations(customerId?: string): PaymentAllocation[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(getStorageKey(KEYS.PAYMENT_ALLOCATIONS));
    if (!raw) return [];
    const list: PaymentAllocation[] = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return customerId ? list.filter((a) => a.customerId === customerId) : list;
  } catch {
    return [];
  }
}

function countExactDaysInclusive(startIso: string, endIso: string): number {
  const s = new Date(`${startIso}T00:00:00Z`).getTime();
  const e = new Date(`${endIso}T00:00:00Z`).getTime();
  if (isNaN(s) || isNaN(e) || e < s) return 0;
  return Math.round((e - s) / 86400000) + 1;
}

function countExactElapsedDays(startIso: string, endIso: string): number {
  const s = new Date(`${startIso}T00:00:00Z`).getTime();
  const e = new Date(`${endIso}T00:00:00Z`).getTime();
  if (isNaN(s) || isNaN(e) || e < s) return 0;
  return Math.round((e - s) / 86400000);
}

function addDaysISO(baseIso: string, deltaDays: number): string {
  const ms = new Date(`${baseIso}T00:00:00Z`).getTime();
  const d = new Date((isNaN(ms) ? Date.now() : ms) + deltaDays * 86400000);
  return d.toISOString().split('T')[0];
}

function isoToBsFormatted(iso: string): {
  year: number;
  month: number;
  day: number;
  bsDate: string;
  monthNameNe: string;
} {
  const d = new Date(`${iso}T00:00:00Z`);
  const bs = adToBs(isNaN(d.getTime()) ? new Date() : d);
  const bsDate = `${bs.year}-${String(bs.month).padStart(2, '0')}-${String(bs.day).padStart(2, '0')}`;
  const monthNameNe = NEPALI_MONTHS[bs.month - 1]?.nameNe || `महिना ${bs.month}`;
  return { ...bs, bsDate, monthNameNe };
}

/**
 * Calculates billing periods for a customer based on the exact number of days
 * between their Milk Start Date and today's date (30 exact-day intervals anchored to startDate,
 * never shifting or drifting across variable 29/30/31/32-day calendar months).
 * Guarantees:
 * 1. Exact start-date-to-today day-count billing periods with zero overlapping or skipped days.
 * 2. Active current period ends cleanly on today's date (or latest record date if future records exist),
 *    reporting exact elapsed days in the period.
 * 3. Clear FIFO Payment Allocation across periods so no payment is ever deducted twice.
 */
export function calculateCustomerBillingCycles(customer: MilkCustomer): MonthlyMilkBill[] {
  const dailyRecords = getStoredDailyMilkRecords(customer.id);
  const payments = getStoredMilkPayments(customer.id);

  const todayIso = getTodayISOLocal();
  let startIso = customer.startDate;
  if (!startIso) {
    const sy = customer.startBsYear || 2083;
    const sm = customer.startBsMonth || 1;
    const sd = Math.min(customer.startBsDay || 1, getBSDaysInMonth(sy, sm));
    try {
      startIso = bsToAd(sy, sm, sd).toISOString().split('T')[0];
    } catch {
      startIso = todayIso;
    }
  }

  let maxRecordIso = todayIso;
  dailyRecords.forEach((r) => {
    if (r.date && r.date > maxRecordIso) {
      maxRecordIso = r.date;
    }
  });

  const spanEndIso = maxRecordIso > todayIso ? maxRecordIso : todayIso;
  const totalSpanDays = startIso <= spanEndIso ? countExactDaysInclusive(startIso, spanEndIso) : 1;
  const CYCLE_DAYS = 30;
  const cycleCount = Math.max(1, Math.ceil(totalSpanDays / CYCLE_DAYS));

  interface RawCycle {
    cycleNum: number;
    cycleId: string;
    cycleName: string;
    fromBsDate: string;
    toBsDate: string;
    fromIso: string;
    toIso: string;
    dueDateBS: string;
    dueDateISO: string;
    totalDays: number;
    suppliedDays: number;
    noMilkDays: number;
    totalMilkLtr: number;
    currentBillAmount: number;
    fromAdMs: number;
  }

  const rawCycles: RawCycle[] = [];

  for (let i = 0; i < cycleCount; i++) {
    const cycleNum = i + 1;
    const fromIso = addDaysISO(startIso, i * CYCLE_DAYS);
    const fullCycleEndIso = addDaysISO(startIso, (i + 1) * CYCLE_DAYS - 1);
    // Current ongoing cycle ends on spanEndIso (today, or maxRecordIso if future entries exist);
    // completed cycles span the exact 30 days. If startIso is in the future, clamp to startIso.
    const toIso =
      startIso > spanEndIso
        ? fromIso
        : fullCycleEndIso <= spanEndIso
        ? fullCycleEndIso
        : spanEndIso;
    const dueDateISO = addDaysISO(startIso, (i + 1) * CYCLE_DAYS);

    const fromBsInfo = isoToBsFormatted(fromIso);
    const toBsInfo = isoToBsFormatted(toIso);
    const dueBsInfo = isoToBsFormatted(dueDateISO);

    const cycleRecords = dailyRecords.filter((r) => r.date >= fromIso && r.date <= toIso);
    const totalDays = Math.max(1, countExactDaysInclusive(fromIso, toIso));

    const cycleName = `${toDevanagari(fromBsInfo.day)} ${fromBsInfo.monthNameNe} - ${toDevanagari(toBsInfo.day)} ${toBsInfo.monthNameNe}`;

    const suppliedDays = cycleRecords.filter((r) => !r.isNoMilk && r.totalMilk > 0).length;
    const noMilkDays = cycleRecords.filter((r) => r.isNoMilk).length;
    const totalMilkLtr =
      Math.round(cycleRecords.reduce((sum, r) => sum + (r.totalMilk || 0), 0) * 100) / 100;
    const currentBillAmount = Math.round(
      cycleRecords.reduce((sum, r) => sum + (r.totalAmount || 0), 0)
    );

    rawCycles.push({
      cycleNum,
      cycleId: `mbill_${customer.id}_cycle_${cycleNum}`,
      cycleName,
      fromBsDate: fromBsInfo.bsDate,
      toBsDate: toBsInfo.bsDate,
      fromIso,
      toIso,
      dueDateBS: dueBsInfo.bsDate,
      dueDateISO,
      totalDays,
      suppliedDays,
      noMilkDays,
      totalMilkLtr,
      currentBillAmount,
      fromAdMs: new Date(`${fromIso}T00:00:00Z`).getTime(),
    });
  }

  // Include any pre-start daily records (dated before Cycle #1) into prior pending so no bill is ever lost
  const earliestCycleIso = rawCycles[0]?.fromIso || customer.startDate || '';
  const preStartAmount = earliestCycleIso
    ? Math.round(
        dailyRecords
          .filter((r) => !r.isNoMilk && r.date < earliestCycleIso)
          .reduce((sum, r) => sum + (r.totalAmount || 0), 0)
      )
    : 0;

  // FIFO Payment Allocation (opening/prior balance first, then oldest unpaid cycle first!)
  const allocatedPerCycle = new Array<number>(rawCycles.length).fill(0);
  const chronologicalPayments = [...payments].sort(
    (a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt
  );

  let remainingOpening = Math.max(0, Math.round((customer.openingBalance || 0) + preStartAmount));
  let unallocatedAdvance = 0;

  chronologicalPayments.forEach((pay) => {
    let remainingPay = Math.round(pay.amount || 0);
    if (remainingPay <= 0) return;

    // 1. Settle opening/pre-start prior pending balance first if present
    if (remainingOpening > 0) {
      const appliedOpening = Math.min(remainingOpening, remainingPay);
      remainingOpening -= appliedOpening;
      remainingPay -= appliedOpening;
    }

    // 2. Allocate remaining payment to oldest unpaid cycles first (FIFO)
    for (let i = 0; i < rawCycles.length && remainingPay > 0; i++) {
      const cycleUnpaid = Math.max(0, rawCycles[i].currentBillAmount - allocatedPerCycle[i]);
      if (cycleUnpaid > 0) {
        const applied = Math.min(cycleUnpaid, remainingPay);
        allocatedPerCycle[i] += applied;
        remainingPay -= applied;
      }
    }

    if (remainingPay > 0) {
      unallocatedAdvance += remainingPay;
    }
  });

  // Build final MonthlyMilkBill objects with cumulative carry-forward pending
  const cycles: MonthlyMilkBill[] = [];
  let runningPending = remainingOpening;

  for (let i = 0; i < rawCycles.length; i++) {
    const rc = rawCycles[i];
    const allocatedPaid = Math.round(allocatedPerCycle[i]);
    const previousPendingAmount = Math.round(runningPending);
    const totalPayable = rc.currentBillAmount + previousPendingAmount;

    const isLast = i === rawCycles.length - 1;
    const advanceCredit = isLast ? Math.round(unallocatedAdvance) : 0;

    // Own unpaid balance for this cycle
    const ownRemaining = Math.max(0, rc.currentBillAmount - allocatedPaid);
    const remainingBalance = Math.max(0, previousPendingAmount + ownRemaining);

    runningPending = remainingBalance;

    let status: 'due' | 'paid' | 'partial' | 'overdue' = 'due';
    if (remainingBalance <= 0) {
      status = 'paid';
    } else if (todayIso > rc.dueDateISO) {
      status = 'overdue';
    } else if (allocatedPaid > 0) {
      status = 'partial';
    } else {
      status = 'due';
    }

    cycles.push({
      id: rc.cycleId,
      ownerUid: customer.ownerUid,
      customerId: customer.id,
      customerName: customer.name,
      customerMobile: customer.mobile,
      cycleNumber: rc.cycleNum,
      cycleName: rc.cycleName,
      fromBsDate: rc.fromBsDate,
      toBsDate: rc.toBsDate,
      fromIso: rc.fromIso,
      toIso: rc.toIso,
      dueDateBS: rc.dueDateBS,
      dueDateISO: rc.dueDateISO,
      totalDays: rc.totalDays,
      suppliedDays: rc.suppliedDays,
      noMilkDays: rc.noMilkDays,
      totalMilkLtr: rc.totalMilkLtr,
      currentBillAmount: rc.currentBillAmount,
      previousPendingAmount,
      totalPayable,
      totalPaid: allocatedPaid + advanceCredit,
      allocatedPaid,
      advanceCredit,
      remainingBalance,
      status,
      createdAt: rc.fromAdMs,
      updatedAt: Date.now(),
    });
  }

  // Return sorted so the latest active cycle is first
  return cycles.reverse();
}

export interface UnpaidMonthBreakdownItem {
  billId: string;
  cycleNumber: number;
  cycleName: string;
  fromBsDate: string;
  toBsDate: string;
  dueDateBS: string;
  dueDateISO: string;
  totalDays: number;
  totalMilkLtr: number;
  suppliedDays: number;
  billAmount: number;
  partialPaidApplied: number;
  unpaidAmount: number;
  isOverdue: boolean;
  overdueDays: number;
  status: 'due' | 'partial' | 'overdue';
}

export interface PendingBalanceBreakdown {
  customerId: string;
  totalBilledAll: number;
  totalPaymentsRecorded: number;
  totalPriorBalance: number;
  priorPaymentApplied: number;
  unpaidPriorBalance: number;
  unpaidMonths: UnpaidMonthBreakdownItem[];
  unpaidCyclesTotalAmount: number;
  unpaidCyclesPaidApplied: number;
  remainingBalance: number;
  advanceCredit: number;
  totalBillingDays: number; // exact days from startDate to today (inclusive)
  pendingDays: number; // actual unpaid milk days count via FIFO daily records
  pendingSinceDays: number; // exact days from earliest unpaid date/startDate to today
  overdueDays: number; // exact overdue days past earliest unpaid dueDateISO
  earliestUnpaidDateISO?: string;
  earliestUnpaidDueISO?: string;
  earliestUnpaidDueBS?: string;
  status: 'paid' | 'due' | 'partial' | 'overdue';
}

/**
 * Iterates through all unpaid billing periods for a customer,
 * sums their bill amounts, subtracts all recorded partial or full payments,
 * and computes exact billing days (startDate -> today) and exact pending/overdue days
 * for display inside Customer Cards & Customer Profile.
 */
export function calculatePendingBalance(
  customer: MilkCustomer,
  precomputedCycles?: MonthlyMilkBill[],
  precomputedPayments?: MilkPayment[],
  precomputedDailyRecords?: DailyMilkRecord[]
): PendingBalanceBreakdown {
  const cycles = precomputedCycles ?? calculateCustomerBillingCycles(customer);
  const payments = precomputedPayments ?? getStoredMilkPayments(customer.id);
  const dailyRecords = precomputedDailyRecords ?? getStoredDailyMilkRecords(customer.id);

  const todayIso = getTodayISOLocal();
  const totalBillingDays =
    customer.startDate && customer.startDate <= todayIso
      ? countExactDaysInclusive(customer.startDate, todayIso)
      : 0;

  const totalPaymentsRecorded = Math.round(
    payments.reduce((sum, p) => sum + (p.amount || 0), 0)
  );

  // Chronological order (Cycle #1 -> Latest)
  const chronological = [...cycles].reverse();
  const oldest = chronological[0];
  const earliestIso = oldest?.fromIso || customer.startDate || '';
  const preStartAmount = earliestIso
    ? Math.round(
        dailyRecords
          .filter((r) => !r.isNoMilk && r.date < earliestIso)
          .reduce((sum, r) => sum + (r.totalAmount || 0), 0)
      )
    : 0;
  const totalPriorBalance = Math.max(0, Math.round((customer.openingBalance || 0) + preStartAmount));

  let totalBilledCycles = 0;
  const unpaidMonths: UnpaidMonthBreakdownItem[] = [];
  let unpaidCyclesTotalAmount = 0;
  let unpaidCyclesPaidApplied = 0;

  // Iterate through every billing cycle and collect all unpaid periods
  for (const bill of chronological) {
    const billAmt = Math.round(bill.currentBillAmount || 0);
    const allocatedPaid = Math.round(bill.allocatedPaid || 0);
    totalBilledCycles += billAmt;

    const unpaidAmt = Math.max(0, billAmt - allocatedPaid);
    if (unpaidAmt > 0) {
      const isOverdue = todayIso > bill.dueDateISO;
      const itemOverdueDays = isOverdue ? countExactElapsedDays(bill.dueDateISO, todayIso) : 0;
      const itemStatus: 'due' | 'partial' | 'overdue' = isOverdue
        ? 'overdue'
        : allocatedPaid > 0
        ? 'partial'
        : 'due';

      unpaidMonths.push({
        billId: bill.id,
        cycleNumber: bill.cycleNumber,
        cycleName: bill.cycleName,
        fromBsDate: bill.fromBsDate,
        toBsDate: bill.toBsDate,
        dueDateBS: bill.dueDateBS,
        dueDateISO: bill.dueDateISO,
        totalDays: bill.totalDays,
        totalMilkLtr: bill.totalMilkLtr,
        suppliedDays: bill.suppliedDays,
        billAmount: billAmt,
        partialPaidApplied: allocatedPaid,
        unpaidAmount: unpaidAmt,
        isOverdue,
        overdueDays: itemOverdueDays,
        status: itemStatus,
      });

      unpaidCyclesTotalAmount += billAmt;
      unpaidCyclesPaidApplied += allocatedPaid;
    }
  }

  const unpaidPriorBalance = oldest
    ? Math.max(0, Math.round(oldest.previousPendingAmount || 0))
    : Math.max(0, totalPriorBalance - totalPaymentsRecorded);
  const priorPaymentApplied = Math.max(0, totalPriorBalance - unpaidPriorBalance);

  const totalBilledAll = totalPriorBalance + totalBilledCycles;
  const remainingFromTotals = Math.max(0, totalBilledAll - totalPaymentsRecorded);
  const remainingFromUnpaidSum = Math.max(
    0,
    unpaidPriorBalance + (unpaidCyclesTotalAmount - unpaidCyclesPaidApplied)
  );
  const remainingBalance = chronological.length > 0 ? remainingFromUnpaidSum : remainingFromTotals;
  const advanceCredit = Math.max(0, totalPaymentsRecorded - totalBilledAll);

  // Exact FIFO day-by-day pending days count over daily records
  const sortedSuppliedRecords = [...dailyRecords]
    .filter((r) => !r.isNoMilk && r.totalAmount > 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  let payLeftAfterOpening = Math.max(0, totalPaymentsRecorded - Math.round(customer.openingBalance || 0));
  let unpaidRecordsDays = 0;
  let earliestUnpaidDateISO: string | undefined;

  if (unpaidPriorBalance > 0) {
    earliestUnpaidDateISO = customer.startDate || sortedSuppliedRecords[0]?.date;
  }

  for (const rec of sortedSuppliedRecords) {
    const recAmt = Math.round((rec.totalAmount || 0) * 100) / 100;
    if (recAmt <= 0) continue;
    if (payLeftAfterOpening >= recAmt - 1e-6) {
      payLeftAfterOpening = Math.max(0, payLeftAfterOpening - recAmt);
    } else {
      const unpaidPortion = recAmt - payLeftAfterOpening;
      payLeftAfterOpening = 0;
      if (!earliestUnpaidDateISO) {
        earliestUnpaidDateISO = rec.date;
      }
      unpaidRecordsDays += unpaidPortion / recAmt;
    }
  }

  const pendingDays =
    remainingBalance <= 0
      ? 0
      : unpaidRecordsDays > 0
      ? Math.max(1, Math.ceil(unpaidRecordsDays - 1e-9))
      : 0;

  const pendingSinceDays =
    remainingBalance <= 0
      ? 0
      : earliestUnpaidDateISO && earliestUnpaidDateISO <= todayIso
      ? countExactDaysInclusive(earliestUnpaidDateISO, todayIso)
      : totalBillingDays;

  const oldestOverdueCycle = unpaidMonths.find((m) => m.isOverdue);
  const earliestUnpaidCycle = unpaidMonths[0];
  const earliestUnpaidDueISO = oldestOverdueCycle?.dueDateISO ?? earliestUnpaidCycle?.dueDateISO ?? oldest?.dueDateISO;
  const earliestUnpaidDueBS = oldestOverdueCycle?.dueDateBS ?? earliestUnpaidCycle?.dueDateBS ?? oldest?.dueDateBS;

  let overdueDays = 0;
  if (remainingBalance > 0) {
    if (oldestOverdueCycle) {
      overdueDays = oldestOverdueCycle.overdueDays;
    } else if (unpaidPriorBalance > 0 && oldest && todayIso > oldest.dueDateISO) {
      overdueDays = countExactElapsedDays(oldest.dueDateISO, todayIso);
    }
  }

  const hasOverdue =
    unpaidMonths.some((m) => m.isOverdue) ||
    (unpaidPriorBalance > 0 && oldest ? todayIso > oldest.dueDateISO : false);
  const hasPartial =
    unpaidMonths.some((m) => m.partialPaidApplied > 0) ||
    (unpaidPriorBalance > 0 && totalPaymentsRecorded > 0);

  let status: 'paid' | 'due' | 'partial' | 'overdue' = 'due';
  if (remainingBalance <= 0) {
    status = 'paid';
  } else if (hasOverdue) {
    status = 'overdue';
  } else if (hasPartial) {
    status = 'partial';
  } else {
    status = 'due';
  }

  return {
    customerId: customer.id,
    totalBilledAll,
    totalPaymentsRecorded,
    totalPriorBalance,
    priorPaymentApplied,
    unpaidPriorBalance,
    unpaidMonths,
    unpaidCyclesTotalAmount,
    unpaidCyclesPaidApplied,
    remainingBalance,
    advanceCredit,
    totalBillingDays,
    pendingDays,
    pendingSinceDays,
    overdueDays,
    earliestUnpaidDateISO,
    earliestUnpaidDueISO,
    earliestUnpaidDueBS,
    status,
  };
}

export function getUnpaidMonthsDetail(customer: MilkCustomer): {
  unpaidMonths: number;
  unpaidBillsCount: number;
  unpaidCycleBillsSum: number;
  unpaidPriorBalance: number;
  totalRemaining: number;
  advanceCredit: number;
  totalBillingDays: number;
  pendingDays: number;
  pendingSinceDays: number;
  overdueDays: number;
  status: 'paid' | 'due' | 'partial' | 'overdue';
} {
  const breakdown = calculatePendingBalance(customer);
  const unpaidMonths = breakdown.unpaidMonths.length;
  const unpaidCycleBillsSum = Math.max(
    0,
    breakdown.unpaidCyclesTotalAmount - breakdown.unpaidCyclesPaidApplied
  );
  return {
    unpaidMonths,
    unpaidBillsCount: unpaidMonths + (breakdown.unpaidPriorBalance > 0 ? 1 : 0),
    unpaidCycleBillsSum,
    unpaidPriorBalance: breakdown.unpaidPriorBalance,
    totalRemaining: breakdown.remainingBalance,
    advanceCredit: breakdown.advanceCredit,
    totalBillingDays: breakdown.totalBillingDays,
    pendingDays: breakdown.pendingDays,
    pendingSinceDays: breakdown.pendingSinceDays,
    overdueDays: breakdown.overdueDays,
    status: breakdown.status,
  };
}

// -------------------------------------------------------------
// 4. PAYMENT COLLECTION & AUDIT
// -------------------------------------------------------------

export function getStoredMilkPayments(customerId?: string): MilkPayment[] {
  if (typeof window === 'undefined') return [];
  purgeLegacyDemoMilkDataIfNeeded();
  try {
    const raw = localStorage.getItem(getStorageKey(KEYS.PAYMENTS));
    if (raw === null) {
      return [];
    }
    const parsed: MilkPayment[] = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    if (customerId) {
      return parsed.filter((p) => p.customerId === customerId);
    }
    return parsed;
  } catch (err) {
    console.warn('Error reading milk payments:', err);
    return [];
  }
}

export function saveMilkPayment(
  data: Omit<MilkPayment, 'id' | 'receiptNumber' | 'createdAt' | 'updatedAt' | 'auditHistory'>
): { payment: MilkPayment; duplicateDetected: boolean } {
  const payments = getStoredMilkPayments();
  const now = Date.now();
  const user = authManager.getCurrentUser();
  const ownerUid = user?.uid || 'guest_local';

  // Duplicate Payment Protection:
  // If payment with exact same customer and exact amount was saved in the last 20 seconds, flag as duplicate
  const recentDuplicate = payments.find(
    (p) =>
      p.customerId === data.customerId &&
      p.amount === data.amount &&
      now - p.createdAt < 20000
  );

  if (recentDuplicate) {
    return { payment: recentDuplicate, duplicateDetected: true };
  }

  const receiptNum = `MILK-REC-${toDevanagari(payments.length + 101)}`;

  const newPayment: MilkPayment = {
    ...data,
    ownerUid,
    id: `mpay_${now}_${Math.random().toString(36).substring(2, 7)}`,
    receiptNumber: receiptNum,
    auditHistory: [
      {
        action: 'created',
        timestamp: now,
        newAmount: data.amount,
        note: `भुक्तानी संकलन: रु ${data.amount.toLocaleString()} (${data.paymentMethod})${data.transactionRef ? ` • Ref: ${data.transactionRef}` : ''}`,
      },
    ],
    createdAt: now,
    updatedAt: now,
  };

  payments.unshift(newPayment);
  localStorage.setItem(getStorageKey(KEYS.PAYMENTS), JSON.stringify(payments));

  // Save FIFO Payment Allocation records
  const customers = getStoredMilkCustomers();
  const cust = customers.find((c) => c.id === data.customerId);
  if (cust) {
    const cycles = calculateCustomerBillingCycles(cust).reverse(); // chronological
    const existingAllocs = getStoredPaymentAllocations();
    let rem = data.amount;
    for (const cyc of cycles) {
      if (rem <= 0) break;
      const alreadyAllocForBill = existingAllocs
        .filter((a) => a.billId === cyc.id && a.paymentId !== newPayment.id)
        .reduce((s, a) => s + a.allocatedAmount, 0);
      const dueInCycle = Math.max(0, cyc.currentBillAmount - alreadyAllocForBill);
      if (dueInCycle > 0) {
        const applied = Math.min(dueInCycle, rem);
        existingAllocs.push({
          id: `alloc_${now}_${cyc.cycleNumber}_${Math.random().toString(36).substring(2, 5)}`,
          ownerUid,
          paymentId: newPayment.id,
          customerId: data.customerId,
          billId: cyc.id,
          cycleNumber: cyc.cycleNumber,
          allocatedAmount: applied,
          createdAt: now,
        });
        rem -= applied;
      }
    }
    localStorage.setItem(getStorageKey(KEYS.PAYMENT_ALLOCATIONS), JSON.stringify(existingAllocs));
  }

  saveAuditLog({
    customerId: data.customerId,
    customerName: data.customerName,
    action: 'payment_received',
    targetDateBS: data.bsDate,
    description: `भुक्तानी प्राप्त: रु ${data.amount.toLocaleString()} (${data.paymentMethod.toUpperCase()}) • रसिद: ${receiptNum}`,
    newData: { amount: data.amount, method: data.paymentMethod, txRef: data.transactionRef },
  });

  triggerBackgroundCloudSync();
  emitUnifiedNotification({
    ownerUid,
    title: 'Hisab Updated',
    message: `Milk payment रु ${data.amount.toLocaleString()} received from ${data.customerName}.`,
    type: 'hisab_updated',
    relatedModule: 'milk_management',
    relatedRecordId: data.customerId,
    dedupKey: `milk_pay_${newPayment.id}`,
    triggerOsPush: false,
    triggerAlertCue: false,
  });
  return { payment: newPayment, duplicateDetected: false };
}

export function updateMilkPayment(
  id: string,
  newAmount: number,
  newMethod: MilkPaymentMethod,
  note?: string
): MilkPayment | null {
  const payments = getStoredMilkPayments();
  const index = payments.findIndex((p) => p.id === id);
  if (index < 0) return null;

  const current = payments[index];
  const now = Date.now();
  const updated: MilkPayment = {
    ...current,
    amount: newAmount,
    paymentMethod: newMethod,
    note: note !== undefined ? note : current.note,
    updatedAt: now,
    auditHistory: [
      ...(current.auditHistory || []),
      {
        action: 'updated',
        timestamp: now,
        prevAmount: current.amount,
        newAmount,
        note: note || `रकम परिवर्तन: रु ${current.amount} बाट रु ${newAmount}`,
      },
    ],
  };

  payments[index] = updated;
  localStorage.setItem(getStorageKey(KEYS.PAYMENTS), JSON.stringify(payments));

  saveAuditLog({
    customerId: current.customerId,
    customerName: current.customerName,
    action: 'edit_payment',
    targetDateBS: current.bsDate,
    description: `भुक्तानी सम्पादन (${current.receiptNumber}): रु ${current.amount} → रु ${newAmount}`,
    prevData: { amount: current.amount, method: current.paymentMethod },
    newData: { amount: newAmount, method: newMethod },
  });

  triggerBackgroundCloudSync();
  return updated;
}

export function deleteMilkPayment(id: string): void {
  const all = getStoredMilkPayments();
  const target = all.find((p) => p.id === id);
  const allAllocs = getStoredPaymentAllocations();
  const childAllocs = allAllocs.filter((a) => a.paymentId === id);

  if (target) {
    moveToRecycleBin({
      originalCollection: 'milkManagement',
      originalDocumentId: target.id,
      originalSubType: 'milk_payment',
      recordName: `${target.customerName || 'Payment'} (${target.receiptNumber || target.bsDate} • रु ${target.amount})`,
      recordType: 'Milk Payment',
      originalModule: 'milkManagement',
      originalData: target,
      cascadeChildren: childAllocs.map((a) => ({
        collection: 'milkManagement',
        documentId: a.id,
        subType: 'milk_allocation',
        data: a,
      })),
    });
  }

  const payments = all.filter((p) => p.id !== id);
  localStorage.setItem(getStorageKey(KEYS.PAYMENTS), JSON.stringify(payments));

  const allocs = allAllocs.filter((a) => a.paymentId !== id);
  localStorage.setItem(getStorageKey(KEYS.PAYMENT_ALLOCATIONS), JSON.stringify(allocs));

  if (target) {
    saveAuditLog({
      customerId: target.customerId,
      customerName: target.customerName,
      action: 'delete_payment',
      targetDateBS: target.bsDate,
      description: `भुक्तानी रेकर्ड हटाइयो (${target.receiptNumber}): रु ${target.amount.toLocaleString()}`,
      prevData: target,
    });
  }
  triggerBackgroundCloudSync();
}

// -------------------------------------------------------------
// 5. AUTOMATIC NOTIFICATIONS ENGINE
// -------------------------------------------------------------

export function getDismissedNotificationIds(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(getStorageKey(KEYS.DISMISSED_NOTIFS));
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function dismissMilkNotification(notifId: string): void {
  const list = getDismissedNotificationIds();
  if (!list.includes(notifId)) {
    list.push(notifId);
    localStorage.setItem(getStorageKey(KEYS.DISMISSED_NOTIFS), JSON.stringify(list));
  }
}

export function generateMilkNotifications(): MilkNotificationItem[] {
  const customers = getStoredMilkCustomers().filter((c) => c.status !== 'inactive');
  const notifications: MilkNotificationItem[] = [];
  const dismissed = getDismissedNotificationIds();
  const todayIso = getTodayISOLocal();

  customers.forEach((customer) => {
    const cycles = calculateCustomerBillingCycles(customer);
    const activeCycle = cycles[0]; // latest cycle
    if (!activeCycle || activeCycle.remainingBalance <= 0) return;

    // Check earliest unpaid cycle due date so overdue reminders fire accurately
    const oldestUnpaidCycle = [...cycles].reverse().find((c) => c.remainingBalance > 0) || activeCycle;
    const dueTime = new Date(oldestUnpaidCycle.dueDateISO + 'T00:00:00Z').getTime();
    const todayTime = new Date(todayIso + 'T00:00:00Z').getTime();
    const diffDays = Math.round((dueTime - todayTime) / (1000 * 60 * 60 * 24));

    const notifIdBase = `${customer.id}_${oldestUnpaidCycle.id}`;
    const totalDueAmount = activeCycle.remainingBalance;

    if (diffDays === 3) {
      const id = `notif_due3_${notifIdBase}`;
      notifications.push({
        id,
        customerId: customer.id,
        customerName: customer.name,
        customerMobile: customer.mobile,
        type: 'upcoming_due_3days',
        title: `⚠️ MILK PAYMENT REMINDER (३ दिन बाँकी / 3 Days Left)`,
        message: `${customer.name} को दूधको पैसा लिन ३ दिन बाँकी छ (Due: ${oldestUnpaidCycle.dueDateBS} • ${oldestUnpaidCycle.totalDays} दिन)। बाँकी रकम: रु ${totalDueAmount.toLocaleString()}।`,
        dueDateBS: oldestUnpaidCycle.dueDateBS,
        daysRemainingOrOverdue: 3,
        amountDue: totalDueAmount,
        billId: oldestUnpaidCycle.id,
        createdAt: Date.now(),
        isDismissed: dismissed.includes(id),
      });
    } else if (diffDays === 2) {
      const id = `notif_due2_${notifIdBase}`;
      notifications.push({
        id,
        customerId: customer.id,
        customerName: customer.name,
        customerMobile: customer.mobile,
        type: 'upcoming_due_2days',
        title: `🟠 MILK PAYMENT REMINDER (२ दिन बाँकी / 2 Days Left)`,
        message: `${customer.name} को दूधको पैसा लिन २ दिन बाँकी छ (Due: ${oldestUnpaidCycle.dueDateBS} • ${oldestUnpaidCycle.totalDays} दिन)। बाँकी रकम: रु ${totalDueAmount.toLocaleString()}।`,
        dueDateBS: oldestUnpaidCycle.dueDateBS,
        daysRemainingOrOverdue: 2,
        amountDue: totalDueAmount,
        billId: oldestUnpaidCycle.id,
        createdAt: Date.now(),
        isDismissed: dismissed.includes(id),
      });
    } else if (diffDays === 1) {
      const id = `notif_due1_${notifIdBase}`;
      notifications.push({
        id,
        customerId: customer.id,
        customerName: customer.name,
        customerMobile: customer.mobile,
        type: 'upcoming_due_1day',
        title: `🔴 MILK PAYMENT REMINDER (भोलि भुक्तानी मिति / 1 Day Left)`,
        message: `${customer.name} को दूधको पैसा लिन भोलि (${oldestUnpaidCycle.dueDateBS} • ${oldestUnpaidCycle.totalDays} दिन) Due मिति हो। बाँकी रकम: रु ${totalDueAmount.toLocaleString()}।`,
        dueDateBS: oldestUnpaidCycle.dueDateBS,
        daysRemainingOrOverdue: 1,
        amountDue: totalDueAmount,
        billId: oldestUnpaidCycle.id,
        createdAt: Date.now(),
        isDismissed: dismissed.includes(id),
      });
    } else if (diffDays === 0) {
      const id = `notif_today_${notifIdBase}`;
      notifications.push({
        id,
        customerId: customer.id,
        customerName: customer.name,
        customerMobile: customer.mobile,
        type: 'due_today',
        title: `🚨 MILK PAYMENT REMINDER (आज Due मिति / Due Today!)`,
        message: `${customer.name} को ${oldestUnpaidCycle.totalDays} दिनको दूधको पैसा लिन बाँकी छ (Due: ${oldestUnpaidCycle.dueDateBS})। कृपया भुक्तानी लिनुहोस्। रकम: रु ${totalDueAmount.toLocaleString()}`,
        dueDateBS: oldestUnpaidCycle.dueDateBS,
        daysRemainingOrOverdue: 0,
        amountDue: totalDueAmount,
        billId: oldestUnpaidCycle.id,
        createdAt: Date.now(),
        isDismissed: dismissed.includes(id),
      });
    } else if (diffDays < 0) {
      const id = `notif_overdue_${notifIdBase}`;
      notifications.push({
        id,
        customerId: customer.id,
        customerName: customer.name,
        customerMobile: customer.mobile,
        type: 'overdue',
        title: `🔴 MILK PAYMENT OVERDUE (${Math.abs(diffDays)} दिन म्याद नाघेको)`,
        message: `${customer.name} को दूधको बिलको म्याद ${Math.abs(diffDays)} दिन अगाडि (${oldestUnpaidCycle.dueDateBS}) सकिएको छ। बाँकी रकम: रु ${totalDueAmount.toLocaleString()}`,
        dueDateBS: oldestUnpaidCycle.dueDateBS,
        daysRemainingOrOverdue: diffDays,
        amountDue: totalDueAmount,
        billId: oldestUnpaidCycle.id,
        createdAt: Date.now(),
        isDismissed: dismissed.includes(id),
      });
    }
  });

  // Sort most urgent first (overdue -> due today -> 1d -> 2d -> 3d)
  notifications.sort((a, b) => a.daysRemainingOrOverdue - b.daysRemainingOrOverdue);
  return notifications;
}

export function dispatchDailyMilkLocalNotifications(notifications: MilkNotificationItem[]): void {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  const todayKey = getTodayISOLocal();
  let sentMap: Record<string, string> = {};
  try {
    sentMap = JSON.parse(localStorage.getItem(getStorageKey(KEYS.SENT_LOCAL_NOTIFS)) || '{}');
  } catch {}

  let changed = false;
  notifications.forEach((n) => {
    if (n.isDismissed) return;
    if (sentMap[n.id] === todayKey) return;
    dispatchOfflineLocalNotification(n.title, n.message);
    sentMap[n.id] = todayKey;
    changed = true;
  });

  if (changed) {
    localStorage.setItem(getStorageKey(KEYS.SENT_LOCAL_NOTIFS), JSON.stringify(sentMap));
  }
}

export function requestLocalNotificationPermission(): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return Promise.resolve(false);
  }
  return Notification.requestPermission().then((permission) => permission === 'granted');
}

export function dispatchOfflineLocalNotification(title: string, body: string): void {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission === 'granted') {
    try {
      new Notification(title, {
        body,
        icon: '/pwa-192x192.png',
      });
    } catch {
      // Ignore if background notification fails
    }
  }
}

// -------------------------------------------------------------
// 6. WHATSAPP BILL SHARING
// -------------------------------------------------------------

export function generateWhatsAppBillText(
  customer: MilkCustomer,
  bill: MonthlyMilkBill,
  shopName: string = 'GAULE DOODH',
  shopPhone?: string
): string {
  const summary = buildGauleDoodhBillSummary(customer, bill.fromIso, bill.toIso, {
    billNumber: `GD-C${bill.cycleNumber}`,
    billTitle: `मासिक दुध बिल — चक्र #${bill.cycleNumber} (${bill.cycleName})`,
  });
  return generateGauleDoodhWhatsAppText(
    summary,
    {
      dairyName: shopName,
      proprietorName: '',
      mobile: shopPhone || '',
      address: '',
    },
    { isFinalEndBill: false }
  );
}

export function openWhatsAppShare(_phone: string, text: string): void {
  void shareTextNative('GAULE DOODH', text).then((ok) => {
    if (!ok) {
      void copyTextSafe(text);
    }
  });
}

// -------------------------------------------------------------
// 7. EXCEL / CSV EXPORT
// -------------------------------------------------------------

export function exportMilkDataToCSV(customer?: MilkCustomer): void {
  const records = getStoredDailyMilkRecords(customer?.id);
  const rows: string[] = [];

  // CSV Headers with UTF-8 BOM
  rows.push(
    [
      'ग्राहकको नाम',
      'मोबाइल नम्बर',
      'नेपाली मिति (BS)',
      'अंग्रेजी मिति (AD)',
      'बिहान (Ltr)',
      'बेलुका (Ltr)',
      'जम्मा दुध (Ltr)',
      'दर (रु/Ltr)',
      'दैनिक रकम (रु)',
      'स्थिति (Status)',
      'कैफियत',
    ].join(',')
  );

  records.forEach((r) => {
    rows.push(
      [
        `"${r.customerName.replace(/"/g, '""')}"`,
        `"${customer?.mobile || ''}"`,
        `"${r.bsDate}"`,
        `"${r.date}"`,
        r.morningMilk,
        r.eveningMilk,
        r.totalMilk,
        r.ratePerLtr,
        r.totalAmount,
        r.isNoMilk ? '"दूध बन्द (No Milk)"' : '"आपूर्ति (Supplied)"',
        `"${(r.note || '').replace(/"/g, '""')}"`,
      ].join(',')
    );
  });

  const csvContent = '\uFEFF' + rows.join('\n');
  const filename = customer
    ? `Doodh_Record_${customer.name.replace(/\s+/g, '_')}_${Date.now()}.csv`
    : `Doodh_All_Customers_Record_${Date.now()}.csv`;
  void downloadTextFile(csvContent, filename, 'text/csv;charset=utf-8;');
}

// -------------------------------------------------------------
// 8. BACKUP & RESTORE
// -------------------------------------------------------------

// -------------------------------------------------------------
// 7.1. NO MILK DAY RECORDS
// -------------------------------------------------------------

export function getStoredNoMilkDays(customerId?: string): NoMilkDayRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(getStorageKey(KEYS.NO_MILK_DAYS));
    if (!raw) return [];
    const list: NoMilkDayRecord[] = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return customerId ? list.filter((r) => r.customerId === customerId) : list;
  } catch {
    return [];
  }
}

export function saveNoMilkDay(entry: Omit<NoMilkDayRecord, 'id' | 'createdAt'>): NoMilkDayRecord {
  const all = getStoredNoMilkDays();
  const existingIndex = all.findIndex((r) => r.customerId === entry.customerId && r.bsDate === entry.bsDate);
  const now = Date.now();
  let item: NoMilkDayRecord;
  if (existingIndex >= 0) {
    item = { ...all[existingIndex], ...entry };
    all[existingIndex] = item;
  } else {
    item = {
      ...entry,
      id: `nomilk_${now}_${Math.random().toString(36).substring(2, 6)}`,
      createdAt: now,
    };
    all.unshift(item);
  }
  localStorage.setItem(getStorageKey(KEYS.NO_MILK_DAYS), JSON.stringify(all));

  // Also update or create daily record with 0 milk and isNoMilk = true
  const daily = getStoredDailyMilkRecords();
  const existingDaily = daily.find((r) => r.customerId === entry.customerId && r.bsDate === entry.bsDate);
  const bsParts = entry.bsDate.split('-').map((p) => parseInt(p, 10));

  saveDailyMilkRecord(
    {
      customerId: entry.customerId,
      customerName: entry.customerName,
      date: entry.isoDate,
      bsDate: entry.bsDate,
      bsYear: bsParts[0] || 2083,
      bsMonth: bsParts[1] || 1,
      bsDay: bsParts[2] || 1,
      morningMilk: 0,
      eveningMilk: 0,
      totalMilk: 0,
      ratePerLtr: 0,
      totalAmount: 0,
      isNoMilk: true,
      note: entry.reason || 'दूध गएन (No Milk Day)',
    },
    existingDaily?.id
  );

  saveAuditLog({
    customerId: entry.customerId,
    customerName: entry.customerName,
    action: 'no_milk_day',
    targetDateBS: entry.bsDate,
    description: `${entry.bsDate} मा दूध गएन (No Milk Day) दर्ता गरियो।`,
    newData: entry,
  });

  triggerBackgroundCloudSync();
  return item;
}

export function deleteNoMilkDay(id: string): void {
  const existingAll = getStoredNoMilkDays();
  const target = existingAll.find((r) => r.id === id);
  const allDaily = getStoredDailyMilkRecords();
  const syncedNoMilkDaily = target
    ? allDaily.filter(
        (r) =>
          r.customerId === target.customerId &&
          r.isNoMilk &&
          (r.bsDate === target.bsDate || r.date === target.isoDate)
      )
    : [];

  if (target) {
    moveToRecycleBin({
      originalCollection: 'milkManagement',
      originalDocumentId: target.id,
      originalSubType: 'milk_no_milk',
      recordName: `${target.customerName || 'No Milk Day'} (${target.bsDate})`,
      recordType: 'No Milk Day',
      originalModule: 'milkManagement',
      originalData: target,
      cascadeChildren: syncedNoMilkDaily.map((d) => ({
        collection: 'milkManagement',
        documentId: d.id,
        subType: 'milk_daily',
        data: d,
      })),
    });
  }

  const remaining = existingAll.filter((r) => r.id !== id);
  localStorage.setItem(getStorageKey(KEYS.NO_MILK_DAYS), JSON.stringify(remaining));

  if (target) {
    // Also remove synced isNoMilk daily record so Smart Calendar, Monthly Cycles, and Daily History stay consistent
    const cleanedDaily = allDaily.filter(
      (r) =>
        !(
          r.customerId === target.customerId &&
          r.isNoMilk &&
          (r.bsDate === target.bsDate || r.date === target.isoDate)
        )
    );
    if (cleanedDaily.length !== allDaily.length) {
      localStorage.setItem(getStorageKey(KEYS.DAILY_RECORDS), JSON.stringify(cleanedDaily));
    }

    saveAuditLog({
      customerId: target.customerId,
      customerName: target.customerName,
      action: 'delete_daily_entry',
      targetDateBS: target.bsDate,
      description: `${target.bsDate} को 'दूध गएन (No Milk Day)' रेकर्ड हटाइयो।`,
      prevData: target,
    });
  }

  triggerBackgroundCloudSync();
}

export function saveNoMilkDaysBatch(
  customer: MilkCustomer,
  dates: Array<{ bsDate: string; isoDate: string }>,
  reason?: string
): number {
  const uniqueDatesMap = new Map<string, { bsDate: string; isoDate: string }>();
  dates.forEach((d) => {
    if (d.bsDate && d.isoDate) uniqueDatesMap.set(d.bsDate, d);
  });
  const uniqueDates = Array.from(uniqueDatesMap.values()).sort((a, b) =>
    a.bsDate.localeCompare(b.bsDate)
  );
  if (uniqueDates.length === 0) return 0;

  const finalReason = (reason || '').trim() || 'दूध गएन (No Milk Day)';
  const now = Date.now();
  const user = authManager.getCurrentUser();
  const ownerUid = user?.uid || 'guest_local';

  const noMilkAll = getStoredNoMilkDays();
  const dailyAll = getStoredDailyMilkRecords();

  uniqueDates.forEach((entry, idx) => {
    const existingNmIdx = noMilkAll.findIndex(
      (r) => r.customerId === customer.id && r.bsDate === entry.bsDate
    );
    if (existingNmIdx >= 0) {
      noMilkAll[existingNmIdx] = {
        ...noMilkAll[existingNmIdx],
        customerName: customer.name,
        isoDate: entry.isoDate,
        reason: finalReason,
      };
    } else {
      noMilkAll.unshift({
        id: `nomilk_${now}_${idx}_${Math.random().toString(36).substring(2, 6)}`,
        customerId: customer.id,
        customerName: customer.name,
        bsDate: entry.bsDate,
        isoDate: entry.isoDate,
        reason: finalReason,
        createdAt: now,
      });
    }

    const bsParts = entry.bsDate.split('-').map((p) => parseInt(p, 10));
    const existingDailyIdx = dailyAll.findIndex(
      (r) =>
        r.customerId === customer.id &&
        (r.bsDate === entry.bsDate || r.date === entry.isoDate)
    );
    if (existingDailyIdx >= 0) {
      dailyAll[existingDailyIdx] = {
        ...dailyAll[existingDailyIdx],
        customerName: customer.name,
        date: entry.isoDate,
        bsDate: entry.bsDate,
        bsYear: bsParts[0] || 2083,
        bsMonth: bsParts[1] || 1,
        bsDay: bsParts[2] || 1,
        morningMilk: 0,
        eveningMilk: 0,
        totalMilk: 0,
        ratePerLtr: 0,
        totalAmount: 0,
        isNoMilk: true,
        note: finalReason,
        ownerUid,
        updatedAt: now,
      };
    } else {
      dailyAll.unshift({
        id: `mrec_${now}_${idx}_${Math.random().toString(36).substring(2, 6)}`,
        ownerUid,
        customerId: customer.id,
        customerName: customer.name,
        date: entry.isoDate,
        bsDate: entry.bsDate,
        bsYear: bsParts[0] || 2083,
        bsMonth: bsParts[1] || 1,
        bsDay: bsParts[2] || 1,
        morningMilk: 0,
        eveningMilk: 0,
        totalMilk: 0,
        ratePerLtr: 0,
        totalAmount: 0,
        isNoMilk: true,
        note: finalReason,
        createdAt: now,
        updatedAt: now,
      });
    }
  });

  localStorage.setItem(getStorageKey(KEYS.NO_MILK_DAYS), JSON.stringify(noMilkAll));
  localStorage.setItem(getStorageKey(KEYS.DAILY_RECORDS), JSON.stringify(dailyAll));

  saveAuditLog({
    customerId: customer.id,
    customerName: customer.name,
    action: 'no_milk_day',
    targetDateBS: uniqueDates[0].bsDate,
    description: `${uniqueDates.length} दिन (${uniqueDates[0].bsDate} → ${
      uniqueDates[uniqueDates.length - 1].bsDate
    }) एकैसाथ दूध गएन दर्ता गरियो (${finalReason})।`,
    newData: { count: uniqueDates.length, dates: uniqueDates.map((d) => d.bsDate), reason: finalReason },
  });

  triggerBackgroundCloudSync();
  return uniqueDates.length;
}

export function saveDailyMilkDatesBatch(
  customer: MilkCustomer,
  dates: Array<{ bsDate: string; isoDate: string }>
): number {
  const uniqueDatesMap = new Map<string, { bsDate: string; isoDate: string }>();
  dates.forEach((d) => {
    if (d.bsDate && d.isoDate) uniqueDatesMap.set(d.bsDate, d);
  });
  const uniqueDates = Array.from(uniqueDatesMap.values()).sort((a, b) =>
    a.bsDate.localeCompare(b.bsDate)
  );
  if (uniqueDates.length === 0) return 0;

  const morningMilk = customer.morningMilk || 0;
  const eveningMilk = customer.eveningMilk || 0;
  const totalMilk = Math.round((morningMilk + eveningMilk) * 100) / 100;
  const now = Date.now();
  const user = authManager.getCurrentUser();
  const ownerUid = user?.uid || 'guest_local';

  const bsSet = new Set(uniqueDates.map((d) => d.bsDate));
  const isoSet = new Set(uniqueDates.map((d) => d.isoDate));

  const noMilkAll = getStoredNoMilkDays();
  const filteredNoMilk =
    totalMilk > 0
      ? noMilkAll.filter(
          (n) => !(n.customerId === customer.id && (bsSet.has(n.bsDate) || isoSet.has(n.isoDate)))
        )
      : noMilkAll;

  const dailyAll = getStoredDailyMilkRecords();

  uniqueDates.forEach((entry, idx) => {
    const rates = getEffectiveRatesForDate(customer, entry.isoDate);
    const totalAmount = Math.round(morningMilk * rates.morningRate + eveningMilk * rates.eveningRate);
    const bsParts = entry.bsDate.split('-').map((p) => parseInt(p, 10));
    const existingDailyIdx = dailyAll.findIndex(
      (r) =>
        r.customerId === customer.id &&
        (r.bsDate === entry.bsDate || r.date === entry.isoDate)
    );
    if (existingDailyIdx >= 0) {
      dailyAll[existingDailyIdx] = {
        ...dailyAll[existingDailyIdx],
        customerName: customer.name,
        date: entry.isoDate,
        bsDate: entry.bsDate,
        bsYear: bsParts[0] || 2083,
        bsMonth: bsParts[1] || 1,
        bsDay: bsParts[2] || 1,
        morningMilk,
        eveningMilk,
        totalMilk,
        ratePerLtr: rates.morningRate,
        eveningRatePerLtr: rates.eveningRate,
        totalAmount,
        isNoMilk: totalMilk <= 0,
        note: 'एकैसाथ नियमित दूध प्रविष्टि',
        ownerUid,
        updatedAt: now,
      };
    } else {
      dailyAll.unshift({
        id: `mrec_${now}_${idx}_${Math.random().toString(36).substring(2, 6)}`,
        ownerUid,
        customerId: customer.id,
        customerName: customer.name,
        date: entry.isoDate,
        bsDate: entry.bsDate,
        bsYear: bsParts[0] || 2083,
        bsMonth: bsParts[1] || 1,
        bsDay: bsParts[2] || 1,
        morningMilk,
        eveningMilk,
        totalMilk,
        ratePerLtr: rates.morningRate,
        eveningRatePerLtr: rates.eveningRate,
        totalAmount,
        isNoMilk: totalMilk <= 0,
        note: 'एकैसाथ नियमित दूध प्रविष्टि',
        createdAt: now,
        updatedAt: now,
      });
    }
  });

  if (filteredNoMilk.length !== noMilkAll.length) {
    localStorage.setItem(getStorageKey(KEYS.NO_MILK_DAYS), JSON.stringify(filteredNoMilk));
  }
  localStorage.setItem(getStorageKey(KEYS.DAILY_RECORDS), JSON.stringify(dailyAll));

  saveAuditLog({
    customerId: customer.id,
    customerName: customer.name,
    action: 'daily_entry',
    targetDateBS: uniqueDates[0].bsDate,
    description: `${uniqueDates.length} दिन (${uniqueDates[0].bsDate} → ${
      uniqueDates[uniqueDates.length - 1].bsDate
    }) एकैसाथ नियमित दूध (${totalMilk}L/दिन) रेकर्ड गरियो।`,
    newData: { count: uniqueDates.length, dates: uniqueDates.map((d) => d.bsDate), totalMilk },
  });

  triggerBackgroundCloudSync();
  return uniqueDates.length;
}


// -------------------------------------------------------------
// 7.2. AUDIT LOGS (Immutable History)
// -------------------------------------------------------------

export function getStoredAuditLogs(customerId?: string): MilkAuditLog[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(getStorageKey(KEYS.AUDIT_LOGS));
    if (!raw) return [];
    const list: MilkAuditLog[] = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return customerId ? list.filter((a) => a.customerId === customerId) : list;
  } catch {
    return [];
  }
}

export function saveAuditLog(entry: Omit<MilkAuditLog, 'id' | 'timestamp'>): MilkAuditLog {
  const all = getStoredAuditLogs();
  const now = Date.now();
  const log: MilkAuditLog = {
    ...entry,
    id: `audit_${now}_${Math.random().toString(36).substring(2, 6)}`,
    timestamp: now,
  };
  all.unshift(log);
  if (all.length > 500) all.length = 500;
  localStorage.setItem(getStorageKey(KEYS.AUDIT_LOGS), JSON.stringify(all));
  triggerBackgroundCloudSync();
  return log;
}

// -------------------------------------------------------------
// 7.3. RATE HISTORY
// -------------------------------------------------------------

export function getStoredRateHistory(customerId?: string): MilkRateHistoryItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(getStorageKey(KEYS.RATE_HISTORY));
    if (!raw) return [];
    const list: MilkRateHistoryItem[] = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return customerId ? list.filter((r) => r.customerId === customerId) : list;
  } catch {
    return [];
  }
}

export function saveRateHistory(entry: Omit<MilkRateHistoryItem, 'id' | 'createdAt'>): MilkRateHistoryItem {
  const all = getStoredRateHistory();
  const now = Date.now();
  const item: MilkRateHistoryItem = {
    ...entry,
    id: `rate_${now}_${Math.random().toString(36).substring(2, 6)}`,
    createdAt: now,
  };
  all.unshift(item);
  localStorage.setItem(getStorageKey(KEYS.RATE_HISTORY), JSON.stringify(all));

  const customerName = getStoredMilkCustomers().find((c) => c.id === entry.customerId)?.name || '';

  saveAuditLog({
    customerId: entry.customerId,
    customerName,
    action: 'rate_change',
    targetDateBS: entry.effectiveDateBS,
    description: `नयाँ दर रु ${entry.rate}/L (${entry.effectiveDateBS} देखि लागू) सेट गरियो।`,
    newData: entry,
  });

  triggerBackgroundCloudSync();
  return item;
}

// -------------------------------------------------------------
// 7.4. FINAL BILL (END BILL) GENERATION & STORAGE
// -------------------------------------------------------------

export function getStoredFinalBills(customerId?: string): MilkFinalBill[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(getStorageKey(KEYS.FINAL_BILLS));
    if (!raw) return [];
    const list: MilkFinalBill[] = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return customerId ? list.filter((b) => b.customerId === customerId) : list;
  } catch {
    return [];
  }
}

export function saveFinalBill(bill: MilkFinalBill): void {
  const all = getStoredFinalBills();
  const existingIdx = all.findIndex((b) => b.id === bill.id);
  if (existingIdx >= 0) {
    all[existingIdx] = bill;
  } else {
    all.unshift(bill);
  }
  localStorage.setItem(getStorageKey(KEYS.FINAL_BILLS), JSON.stringify(all));
  triggerBackgroundCloudSync();
  const activeOwnerUid = authManager.getCurrentUser()?.uid || 'guest_local';
  emitUnifiedNotification({
    ownerUid: activeOwnerUid,
    title: existingIdx >= 0 ? 'Invoice Updated' : 'Invoice Created',
    message: `${bill.customerName} — Final Milk Bill (रु ${Number(bill.finalRemainingBalance || bill.totalMilkAmount || 0).toLocaleString()}).`,
    type: existingIdx >= 0 ? 'invoice_updated' : 'invoice_created',
    relatedModule: 'milk_management',
    relatedRecordId: bill.customerId,
    dedupKey: `milk_bill_${bill.id}`,
    dedupWindowMs: 10_000,
    triggerOsPush: false,
    triggerAlertCue: false,
  });
}

export function generateFinalEndBill(
  customer: MilkCustomer,
  stopDateISO: string,
  stopDateBS: string,
  reason?: string,
  customStartDateISO?: string,
  customStartDateBS?: string
): MilkFinalBill {
  const effectiveStartISO = customStartDateISO || customer.startDate;
  const effectiveStartBS = customStartDateBS || customer.startBsDate;
  const dailyRecords = getStoredDailyMilkRecords(customer.id);
  const payments = getStoredMilkPayments(customer.id);

  const recordsInPeriod = dailyRecords.filter(
    (r) => r.date >= effectiveStartISO && r.date <= stopDateISO
  );
  const paymentsFromStart = payments.filter((p) => p.date >= effectiveStartISO);

  const summary = buildGauleDoodhBillSummary(customer, effectiveStartISO, stopDateISO, {
    billTitle: 'अन्तिम दुध हिसाब तथा अन्तिम बिल (FINAL END BILL)',
    includePostEndPayments: true,
    dailyRecordsOverride: dailyRecords,
    paymentsOverride: payments,
  });

  const startAd = new Date(`${effectiveStartISO}T00:00:00Z`);
  const stopAd = new Date(`${stopDateISO}T00:00:00Z`);
  const totalCalendarDays = Math.max(
    1,
    Math.round((stopAd.getTime() - startAd.getTime()) / (1000 * 60 * 60 * 24)) + 1
  );

  const actualDeliveryDays = summary.totalMilkSupplyDays;
  const morningMilkDays = summary.morningSupplyDays;
  const eveningMilkDays = summary.eveningSupplyDays;
  const noMilkDays = summary.totalLossDays;
  const noMilkDatesBS = recordsInPeriod
    .filter((r) => r.isNoMilk || r.totalMilk === 0)
    .map((r) => r.bsDate);

  const morningTotalMilk = summary.morningMilk.totalLiters;
  const eveningTotalMilk = summary.eveningMilk.totalLiters;
  const totalMilkLtr = summary.totalMilk.totalLiters;

  const totalMilkAmount = summary.totalMilkAmount;
  const previousPending = summary.previousOutstandingBalance;
  const totalAmountReceived = summary.totalAmountPaid;
  const finalRemainingBalance = summary.finalRemainingDue;

  const status: 'paid' | 'partial' | 'due' | 'overdue' =
    finalRemainingBalance <= 0 ? 'paid' : totalAmountReceived > 0 ? 'partial' : 'due';

  const bill: MilkFinalBill = {
    id: `mfinal_${customer.id}_${Date.now()}`,
    ownerUid: customer.ownerUid,
    customerId: customer.id,
    customerName: customer.name,
    customerAddress: customer.address,
    customerMobile: customer.mobile,
    customerPhoto: customer.photoUrl,
    startDateBS: effectiveStartBS,
    endDateBS: stopDateBS,
    startDateISO: effectiveStartISO,
    endDateISO: stopDateISO,
    totalCalendarDays,
    actualDeliveryDays,
    morningMilkDays,
    eveningMilkDays,
    noMilkDays,
    noMilkDatesBS,
    morningTotalMilk,
    eveningTotalMilk,
    totalMilkLtr,
    dailyRecords: recordsInPeriod,
    totalMilkAmount,
    previousPending,
    previousPayments: paymentsFromStart,
    totalAmountReceived,
    finalRemainingBalance,
    status,
    generatedAt: Date.now(),
  };

  saveFinalBill(bill);

  // Mark customer inactive/stopped (Data remains 100% intact!)
  toggleMilkCustomerStatus(
    customer.id,
    'inactive',
    reason || `अन्तिम बिल जारी: ${stopDateBS} मा दूध बन्द`
  );

  saveAuditLog({
    customerId: customer.id,
    customerName: customer.name,
    action: 'end_bill',
    targetDateBS: stopDateBS,
    description: `अन्तिम बिल (End Bill) जारी गरियो। बाँकी रकम: रु ${finalRemainingBalance.toLocaleString()}`,
    newData: { billId: bill.id, totalMilkLtr, finalRemainingBalance },
  });

  return bill;
}

export function generateWhatsAppFinalBillText(
  customer: MilkCustomer,
  bill: MilkFinalBill,
  shopName: string = 'GAULE DOODH',
  shopPhone?: string
): string {
  const summary = buildGauleDoodhBillSummary(customer, bill.startDateISO, bill.endDateISO, {
    billNumber: `GD-FINAL-${bill.id.slice(-5).toUpperCase()}`,
    billTitle: 'अन्तिम दुध हिसाब तथा अन्तिम बिल (FINAL END BILL)',
    includePostEndPayments: true,
    dailyRecordsOverride: bill.dailyRecords,
    paymentsOverride: bill.previousPayments,
  });
  return generateGauleDoodhWhatsAppText(
    summary,
    {
      dairyName: shopName,
      proprietorName: '',
      mobile: shopPhone || '',
      address: '',
    },
    { isFinalEndBill: true }
  );
}

export function getUnpaidMonthsCount(customer: MilkCustomer): number {
  const cycles = calculateCustomerBillingCycles(customer);
  return cycles.filter((c) => c.currentBillAmount > (c.allocatedPaid || 0)).length;
}

// -------------------------------------------------------------
// 8. BACKUP & RESTORE
// -------------------------------------------------------------

export function exportMilkBackupJSON(): string {
  const data = {
    exportDate: new Date().toISOString(),
    version: '3.1',
    customers: getStoredMilkCustomers(),
    dailyRecords: getStoredDailyMilkRecords(),
    payments: getStoredMilkPayments(),
    paymentAllocations: getStoredPaymentAllocations(),
    noMilkDays: getStoredNoMilkDays(),
    auditLogs: getStoredAuditLogs(),
    rateHistory: getStoredRateHistory(),
    finalBills: getStoredFinalBills(),
  };
  return JSON.stringify(data, null, 2);
}

export function importMilkBackupJSON(jsonString: string): { success: boolean; message: string } {
  try {
    const parsed = JSON.parse(jsonString);
    if (!parsed.customers || !Array.isArray(parsed.customers)) {
      return { success: false, message: 'अमान्य ब्याकअप फाइल ढाँचा!' };
    }

    const activeUser = authManager.getCurrentUser();
    const uid = activeUser?.uid || '';
    const enforceTombstone = Boolean(uid && !uid.startsWith('guest_'));

    const filterMilkList = (list: any[], subType: string) =>
      list.filter((item: any) => {
        if (!item || typeof item !== 'object' || !item.id) return true;
        const id = String(item.id);
        const ts = Number(item.updatedAt || item.createdAt || item.generatedAt || 0);
        if (enforceTombstone) {
          if (item.ownerUid && item.ownerUid !== uid) return false;
          if (
            offlineRoomDb.hasTombstone(uid, 'milkManagement', id) ||
            isPermanentlyDeletedTombstone(uid, 'milkManagement', id) ||
            isPermanentlyDeletedTombstone(uid, subType, id)
          ) {
            return false;
          }
          if (
            isRecordActiveInRecycleBin(uid, 'milkManagement', id, ts) ||
            isRecordActiveInRecycleBin(uid, subType, id, ts)
          ) {
            return false;
          }
        }
        return true;
      });

    localStorage.setItem(
      getStorageKey(KEYS.CUSTOMERS),
      JSON.stringify(filterMilkList(parsed.customers, 'milk_customer'))
    );

    if (Array.isArray(parsed.dailyRecords)) {
      localStorage.setItem(
        getStorageKey(KEYS.DAILY_RECORDS),
        JSON.stringify(filterMilkList(parsed.dailyRecords, 'milk_daily'))
      );
    }

    if (Array.isArray(parsed.payments)) {
      localStorage.setItem(
        getStorageKey(KEYS.PAYMENTS),
        JSON.stringify(filterMilkList(parsed.payments, 'milk_payment'))
      );
    }

    if (Array.isArray(parsed.paymentAllocations)) {
      localStorage.setItem(
        getStorageKey(KEYS.PAYMENT_ALLOCATIONS),
        JSON.stringify(filterMilkList(parsed.paymentAllocations, 'milk_allocation'))
      );
    }

    if (Array.isArray(parsed.noMilkDays)) {
      localStorage.setItem(
        getStorageKey(KEYS.NO_MILK_DAYS),
        JSON.stringify(filterMilkList(parsed.noMilkDays, 'milk_no_milk'))
      );
    }

    if (Array.isArray(parsed.auditLogs)) {
      localStorage.setItem(getStorageKey(KEYS.AUDIT_LOGS), JSON.stringify(parsed.auditLogs));
    }

    if (Array.isArray(parsed.rateHistory)) {
      localStorage.setItem(
        getStorageKey(KEYS.RATE_HISTORY),
        JSON.stringify(filterMilkList(parsed.rateHistory, 'milk_rate_history'))
      );
    }

    if (Array.isArray(parsed.finalBills)) {
      localStorage.setItem(
        getStorageKey(KEYS.FINAL_BILLS),
        JSON.stringify(filterMilkList(parsed.finalBills, 'milk_final_bill'))
      );
    }

    triggerBackgroundCloudSync();
    return { success: true, message: 'ब्याकअप सफलतापूर्वक रिस्टोर भयो!' };
  } catch (err: any) {
    return { success: false, message: `रिस्टोर त्रुटि: ${err.message || 'फाइल पढ्न सकिएन'}` };
  }
}

// -------------------------------------------------------------
// 9. CENTRAL FIREBASE CLOUD SYNC ENGINE (users/{uid}/milkManagement)
// -------------------------------------------------------------

export const MILK_SHARD_PAGE_SIZE = 400;
export const FIRESTORE_SAFE_BATCH_OPS = 400;

export function splitIntoBatches<T>(items: T[], batchSize: number): T[][] {
  if (!Array.isArray(items) || items.length === 0) return [];
  const size = Math.max(1, batchSize);
  const pages: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    pages.push(items.slice(i, i + size));
  }
  return pages;
}

function mergeListByIdWithLww<T extends { id?: string }>(localArr: T[], remoteArr: T[]): T[] {
  const map = new Map<string, T>();
  localArr.forEach((item, idx) => {
    const key = item?.id ? String(item.id) : `__l_${idx}`;
    map.set(key, item);
  });
  remoteArr.forEach((rItem, idx) => {
    const key = rItem?.id ? String(rItem.id) : `__r_${idx}`;
    const existing: any = map.get(key);
    const rTs = Number(
      (rItem as any)?.updatedAt ||
        (rItem as any)?.timestamp ||
        (rItem as any)?.createdAt ||
        (rItem as any)?.generatedAt ||
        0
    );
    const lTs = Number(
      existing?.updatedAt ||
        existing?.timestamp ||
        existing?.createdAt ||
        existing?.generatedAt ||
        0
    );
    if (!existing || rTs > lTs) {
      map.set(key, rItem);
    }
  });
  return Array.from(map.values());
}

function applyRemoteMilkBundle(uid: string, remote: Record<string, any>): boolean {
  if (!remote || (remote.ownerUid && remote.ownerUid !== uid)) return false;

  const localSyncTs = Number(localStorage.getItem(getStorageKey(KEYS.SYNC_TIMESTAMP)) || '0');
  const remoteSyncTs = Number(remote.lastSyncedAt || remote.updatedAt || '0');
  const hasLocalCustomers = localStorage.getItem(getStorageKey(KEYS.CUSTOMERS)) !== null;
  const hasUnsyncedLocal = offlineRoomDb.hasUnsyncedLocalRecord(
    uid,
    'milkManagement',
    'milk_management'
  );

  if (hasLocalCustomers && remoteSyncTs <= localSyncTs && hasUnsyncedLocal) {
    return false;
  }

  const readLocalArr = <T,>(key: string): T[] => {
    try {
      const raw = localStorage.getItem(getStorageKey(key));
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };

  const filterAllowedRemote = <T extends { id?: string; updatedAt?: number; createdAt?: number }>(
    arr: T[],
    subType: string
  ): T[] =>
    arr.filter((item) => {
      if (!item?.id) return false;
      const docId = String(item.id);
      const rTs = Number(item.updatedAt || item.createdAt || remoteSyncTs || 0);
      if (isPermanentlyDeletedTombstone(uid, 'milkManagement', docId) || isPermanentlyDeletedTombstone(uid, subType, docId)) {
        return false;
      }
      if (isRecordActiveInRecycleBin(uid, 'milkManagement', docId, rTs) || isRecordActiveInRecycleBin(uid, subType, docId, rTs)) {
        return false;
      }
      return true;
    });

  if (Array.isArray(remote.customers)) {
    const mergedCustomers = mergeListByIdWithLww(
      readLocalArr<MilkCustomer>(KEYS.CUSTOMERS),
      filterAllowedRemote(remote.customers, 'milk_customer')
    );
    localStorage.setItem(getStorageKey(KEYS.CUSTOMERS), JSON.stringify(mergedCustomers));
  }

  if (Array.isArray(remote.dailyRecords)) {
    const mergedDaily = mergeListByIdWithLww(
      readLocalArr<DailyMilkRecord>(KEYS.DAILY_RECORDS),
      filterAllowedRemote(remote.dailyRecords, 'milk_daily')
    ).sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    localStorage.setItem(getStorageKey(KEYS.DAILY_RECORDS), JSON.stringify(mergedDaily));
  }

  if (Array.isArray(remote.payments)) {
    const mergedPayments = mergeListByIdWithLww(
      readLocalArr<MilkPayment>(KEYS.PAYMENTS),
      filterAllowedRemote(remote.payments, 'milk_payment')
    );
    localStorage.setItem(getStorageKey(KEYS.PAYMENTS), JSON.stringify(mergedPayments));
  }
  if (Array.isArray(remote.paymentAllocations)) {
    const mergedAllocs = mergeListByIdWithLww(
      readLocalArr<PaymentAllocation>(KEYS.PAYMENT_ALLOCATIONS),
      filterAllowedRemote(remote.paymentAllocations, 'milk_allocation')
    );
    localStorage.setItem(getStorageKey(KEYS.PAYMENT_ALLOCATIONS), JSON.stringify(mergedAllocs));
  }
  if (Array.isArray(remote.noMilkDays)) {
    const mergedNoMilk = mergeListByIdWithLww(
      readLocalArr<NoMilkDayRecord>(KEYS.NO_MILK_DAYS),
      filterAllowedRemote(remote.noMilkDays, 'milk_no_milk')
    );
    localStorage.setItem(getStorageKey(KEYS.NO_MILK_DAYS), JSON.stringify(mergedNoMilk));
  }
  if (Array.isArray(remote.auditLogs)) {
    const mergedAudit = mergeListByIdWithLww(
      readLocalArr<MilkAuditLog>(KEYS.AUDIT_LOGS),
      remote.auditLogs
    );
    localStorage.setItem(getStorageKey(KEYS.AUDIT_LOGS), JSON.stringify(mergedAudit));
  }
  if (Array.isArray(remote.rateHistory)) {
    const mergedRates = mergeListByIdWithLww(
      readLocalArr<MilkRateHistoryItem>(KEYS.RATE_HISTORY),
      filterAllowedRemote(remote.rateHistory, 'milk_rate_history')
    );
    localStorage.setItem(getStorageKey(KEYS.RATE_HISTORY), JSON.stringify(mergedRates));
  }
  if (Array.isArray(remote.finalBills)) {
    const mergedBills = mergeListByIdWithLww(
      readLocalArr<MilkFinalBill>(KEYS.FINAL_BILLS),
      remote.finalBills
    );
    localStorage.setItem(getStorageKey(KEYS.FINAL_BILLS), JSON.stringify(mergedBills));
  }

  localStorage.setItem(getStorageKey(KEYS.SYNC_TIMESTAMP), String(Math.max(remoteSyncTs, localSyncTs)));
  offlineRoomDb.upsertRemoteSynced({
    ownerUid: uid,
    module: 'milkManagement',
    recordId: 'milk_management',
    collectionPath: `users/${uid}/milkManagement/milk_management`,
    payload: { updatedAt: Math.max(remoteSyncTs, localSyncTs), ownerUid: uid },
    updatedAt: Math.max(remoteSyncTs, localSyncTs),
  });
  purgeLegacyDemoMilkDataIfNeeded(true);
  return true;
}

export async function pullMilkDataFromCloud(prePulledPayload?: Record<string, any> | null): Promise<boolean> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
  if ((globalThis as any).__GHAULE_OFFLINE_TEST__) return false;
  const user = authManager.getCurrentUser();
  if (!user || user.isGuest) return false;
  const liveUid = (globalThis as any).__GHAULE_TEST_AUTH_UID__ || auth.currentUser?.uid;
  if (!liveUid || liveUid !== user.uid) return false;

  try {
    if (prePulledPayload) {
      return applyRemoteMilkBundle(user.uid, prePulledPayload);
    }

    const testTransport = (globalThis as any).__GHAULE_TEST_FIRESTORE_TRANSPORT__;
    let remotePayload: Record<string, any> | null = null;
    if (testTransport?.listModuleRecords) {
      const recs = await testTransport.listModuleRecords(user.uid, 'milkManagement', 0);
      const match = recs.find((r: any) => r.id === 'milk_management');
      remotePayload = (match?.data && typeof match.data === 'object' ? match.data : match) || null;
    } else {
      const docSnap = await getDoc(doc(db, 'users', user.uid, 'milkManagement', 'milk_management'));
      if (docSnap.exists()) {
        const raw = docSnap.data() as any;
        remotePayload = raw?.data && typeof raw.data === 'object' ? raw.data : raw;
      }
    }

    const { userDriveCrypto } = await import('../security/userDriveCrypto');
    let finalPayload: Record<string, any> | null = remotePayload;
    if (finalPayload && userDriveCrypto.isE2eeEnvelope(finalPayload)) {
      finalPayload = await userDriveCrypto.decryptRecordPayload(user.uid, finalPayload, {
        module: 'milkManagement',
        recordId: 'milk_management',
      });
    }

    if (!finalPayload) return false;
    return applyRemoteMilkBundle(user.uid, finalPayload);
  } catch (err) {
    console.warn('Pull milk Firebase data notice:', err);
    return false;
  }
}

export async function syncMilkDataWithCloud(options?: {
  skipRoomMarkFailed?: boolean;
}): Promise<'synced' | 'offline' | 'error'> {
  if ((globalThis as any).__GHAULE_OFFLINE_TEST__ || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return 'offline';
  }

  const user = authManager.getCurrentUser();
  if (!user || user.isGuest) {
    return 'synced';
  }
  const liveUid = (globalThis as any).__GHAULE_TEST_AUTH_UID__ || auth.currentUser?.uid;
  if (!liveUid || liveUid !== user.uid) {
    return 'error';
  }

  const localKey = makeRoomLocalKey(user.uid, 'milkManagement', 'milk_management');

  try {
    const testTransport = (globalThis as any).__GHAULE_TEST_FIRESTORE_TRANSPORT__;
    if (!testTransport?.writeRecord) {
      const { checkFirestoreDatabaseAvailability } = await import('../firebase/config');
      const availability = await checkFirestoreDatabaseAvailability();
      if (!availability.firestoreAvailable) {
        return 'offline';
      }
    }

    const {
      buildSanitizedUserRecordEnvelope,
      shrinkLargeBundleIfNeeded,
    } = await import('../firebase/firestoreSanitizer');

    const customers = getStoredMilkCustomers();
    const dailyRecords = getStoredDailyMilkRecords();
    const payments = getStoredMilkPayments();
    const paymentAllocations = getStoredPaymentAllocations();
    const noMilkDays = getStoredNoMilkDays();
    const auditLogs = getStoredAuditLogs();
    const rateHistory = getStoredRateHistory();
    const finalBills = getStoredFinalBills();
    const notifications = generateMilkNotifications();
    const now = Date.now();

    const rawBundlePayload = {
      ownerUid: user.uid,
      customers,
      customerCount: customers.length,
      dailyRecords,
      dailyRecordsCount: dailyRecords.length,
      payments,
      paymentAllocations,
      noMilkDays,
      auditLogs,
      rateHistory,
      finalBills,
      notificationsCount: notifications.length,
      lastSyncedAt: now,
      updatedAt: now,
    };

    const resolvedBundle = await resolveRecordAttachmentsForCloud(
      user.uid,
      'milkManagement',
      'milk_management',
      rawBundlePayload
    );

    const safeBundle = shrinkLargeBundleIfNeeded(resolvedBundle);
    const existingRec = offlineRoomDb.getRecordsForUid(user.uid).find((r) => r.localKey === localKey);
    const { userDriveCrypto } = await import('../security/userDriveCrypto');
    const recVersion = existingRec?.version || 1;
    const encryptedBundle = await userDriveCrypto.encryptRecordPayload(user.uid, {
      module: 'milkManagement',
      recordId: 'milk_management',
      version: recVersion,
      payload: safeBundle,
    });
    const envelope = buildSanitizedUserRecordEnvelope({
      uid: user.uid,
      module: 'milkManagement',
      recordId: 'milk_management',
      payload: encryptedBundle,
      version: recVersion,
      updatedAt: now,
      syncedAt: now,
      action: 'set',
      deleted: false,
    });

    if (testTransport?.writeRecord) {
      await testTransport.writeRecord(user.uid, 'milkManagement', 'milk_management', envelope);
    } else {
      await setDoc(doc(db, 'users', user.uid, 'milkManagement', 'milk_management'), envelope);
    }

    localStorage.setItem(getStorageKey(KEYS.SYNC_TIMESTAMP), String(now));
    offlineRoomDb.markSynced(user.uid, localKey, now, { ownerUid: user.uid, updatedAt: now });
    return 'synced';
  } catch (err: any) {
    if (!options?.skipRoomMarkFailed) {
      offlineRoomDb.markFailed(user.uid, localKey, err?.message || 'Milk Firebase sync failed');
    }
    console.warn('Firebase milk sync background notice (local-first storage protected):', err);
    return 'error';
  }
}

let syncTimeout: any = null;
function triggerBackgroundCloudSync() {
  const user = authManager.getCurrentUser();
  const now = Date.now();
  if (user && !user.isGuest) {
    // Immediately persist PENDING_UPLOAD into Room mirror BEFORE async upload so offline edits survive restarts
    syncEngine.enqueuePendingSync(user.uid, {
      id: 'milk_management',
      action: 'set',
      collection: 'milkManagement',
      data: { ownerUid: user.uid, updatedAt: now },
      updatedAt: now,
    });
  } else if (user && user.isGuest) {
    offlineRoomDb.saveGuestLocalRecord({
      ownerUid: user.uid,
      module: 'milkManagement',
      recordId: 'milk_management',
      action: 'set',
      payload: { ownerUid: user.uid, updatedAt: now },
      updatedAt: now,
    });
  }

  if (syncTimeout) clearTimeout(syncTimeout);
  syncTimeout = setTimeout(() => {
    const active = authManager.getCurrentUser();
    if (active && !active.isGuest) {
      void syncEngine.flushPendingQueue(active.uid);
    }
  }, 1200);
}

/**
 * Restores a Milk Management record (and its cascade children) from the Recycle Bin
 * with safe conflict checking and original ID preservation.
 */
export function restoreMilkFromRecycleSnapshot(
  subType: string,
  originalData: any,
  cascadeChildren: RecycleBinCascadeChild[] = [],
  conflictStrategy: 'check' | 'overwrite' | 'keep_both' = 'check'
): {
  ok: boolean;
  conflict?: boolean;
  reason?: string;
  existingUpdatedAt?: number;
  restoredId?: string;
} {
  if (!originalData || !originalData.id) {
    return { ok: false, reason: 'Invalid milk management backup payload.' };
  }

  const now = Date.now();
  const keyMap: Record<string, string> = {
    milk_customer: KEYS.CUSTOMERS,
    milk_daily: KEYS.DAILY_RECORDS,
    milk_payment: KEYS.PAYMENTS,
    milk_allocation: KEYS.PAYMENT_ALLOCATIONS,
    milk_no_milk: KEYS.NO_MILK_DAYS,
    milk_rate_history: KEYS.RATE_HISTORY,
  };
  const primaryKey = keyMap[subType];
  if (!primaryKey) {
    return { ok: false, reason: `Unsupported milk record subtype: ${subType}` };
  }

  const readArr = (k: string): any[] => {
    try {
      const raw = localStorage.getItem(getStorageKey(k));
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };
  const writeArr = (k: string, arr: any[]) => {
    localStorage.setItem(getStorageKey(k), JSON.stringify(arr));
  };

  const primaryList = readArr(primaryKey);
  const existing = primaryList.find((x) => x?.id === originalData.id);
  if (existing && conflictStrategy === 'check') {
    return {
      ok: false,
      conflict: true,
      reason: 'An active milk record with this ID already exists.',
      existingUpdatedAt: Number(existing.updatedAt || existing.createdAt || 0),
    };
  }

  const restoredId =
    existing && conflictStrategy === 'keep_both'
      ? `${originalData.id}_rest_${now.toString(36)}`
      : originalData.id;

  const restoredPrimary = {
    ...originalData,
    id: restoredId,
    updatedAt: now,
  };

  const nextPrimary =
    existing && conflictStrategy === 'overwrite'
      ? primaryList.map((x) => (x?.id === restoredId ? restoredPrimary : x))
      : [restoredPrimary, ...primaryList.filter((x) => x?.id !== restoredId)];
  writeArr(primaryKey, nextPrimary);

  const idChanged = restoredId !== originalData.id;
  for (const child of cascadeChildren) {
    const childKey = keyMap[child.subType];
    if (!childKey || !child.data) continue;
    const list = readArr(childKey);
    const childData = { ...child.data };
    if (idChanged && subType === 'milk_customer' && childData.customerId === originalData.id) {
      childData.customerId = restoredId;
      childData.id = `${childData.id}_rest_${now.toString(36)}`;
    } else if (idChanged && subType === 'milk_payment' && childData.paymentId === originalData.id) {
      childData.paymentId = restoredId;
      childData.id = `${childData.id}_rest_${now.toString(36)}`;
    }
    const filtered = list.filter((x) => x?.id !== childData.id);
    writeArr(childKey, [childData, ...filtered]);
  }

  triggerBackgroundCloudSync();
  return { ok: true, restoredId };
}
