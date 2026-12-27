/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * CAR BOOKING MANAGER — OFFLINE-FIRST PER-UID STORAGE, RECYCLE BIN & CLOUD SYNC LAYER
 *
 * Guarantees:
 * 1. 100% offline capable — persists all car bookings in per-UID isolated storage.
 * 2. Strict User A vs User B vs Guest separation via `authManager.getActiveStoragePrefix()`.
 * 3. Every delete moves the booking safely into the 30-day Recycle Bin (`moveToRecycleBin`)
 *    and supports Restore and Permanent Delete without duplicate records or data leaks.
 * 4. Syncs automatically via existing `syncEngine` under `users/{uid}/savedRecords/{CB-...}`.
 */

import { CarBookingRecord } from '../types';
import { authManager } from './authManager';
import { syncEngine } from '../firebase/syncEngine';
import { deleteForeverFromRecycleBin, moveToRecycleBin } from './recycleBinEngine';
import { emitUnifiedNotification } from './unifiedNotifications';

export const CAR_BOOKING_RECORDS_SUFFIX = 'car_booking_records';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function getDefaultStorage(): StorageLike | null {
  if (typeof localStorage === 'undefined') return null;
  return localStorage;
}

export function getCarBookingPrefixForUid(uid: string): string {
  if (!uid) return 'ghaule_default_';
  if (uid.startsWith('guest_')) return `ghaule_gst_${uid}_`;
  return `ghaule_u_${uid}_`;
}

export function getActiveCarBookingOwnerUid(): string {
  const user = authManager.getCurrentUser();
  if (!user) return 'local_anonymous';
  if (user.isGuest) return user.uid || user.guestSessionId || 'guest_local';
  return user.uid;
}

function getActivePrefix(): string {
  return authManager.getActiveStoragePrefix();
}

export function readCarBookingsForPrefix(
  prefix: string,
  expectedOwnerUid: string,
  storage: StorageLike | null = getDefaultStorage()
): CarBookingRecord[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(`${prefix}${CAR_BOOKING_RECORDS_SUFFIX}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is CarBookingRecord => {
        if (!item || typeof item !== 'object') return false;
        if (typeof item.id !== 'string' || !item.id) return false;
        if (item.ownerUid && expectedOwnerUid && item.ownerUid !== expectedOwnerUid) {
          return false;
        }
        return true;
      })
      .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
  } catch {
    return [];
  }
}

export function upsertCarBookingForPrefix(
  prefix: string,
  ownerUid: string,
  record: CarBookingRecord,
  storage: StorageLike | null = getDefaultStorage()
): { saved: CarBookingRecord; isUpdate: boolean; allRecords: CarBookingRecord[] } {
  const stamped: CarBookingRecord = {
    ...record,
    recordType: 'car_booking',
    ownerUid,
    updatedAt: record.updatedAt || Date.now(),
  };

  const existing = readCarBookingsForPrefix(prefix, ownerUid, storage);
  const idx = existing.findIndex((r) => r.id === stamped.id);
  const isUpdate = idx >= 0;

  let nextList: CarBookingRecord[];
  if (isUpdate) {
    nextList = [...existing];
    nextList[idx] = stamped;
  } else {
    nextList = [stamped, ...existing];
  }

  nextList.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));

  if (storage) {
    try {
      storage.setItem(`${prefix}${CAR_BOOKING_RECORDS_SUFFIX}`, JSON.stringify(nextList));
    } catch {
      // Gracefully ignore storage quota errors
    }
  }

  return { saved: stamped, isUpdate, allRecords: nextList };
}

export function deleteCarBookingForPrefix(
  prefix: string,
  ownerUid: string,
  recordId: string,
  storage: StorageLike | null = getDefaultStorage()
): CarBookingRecord[] {
  const existing = readCarBookingsForPrefix(prefix, ownerUid, storage);
  const nextList = existing.filter((r) => r.id !== recordId);
  if (storage) {
    try {
      storage.setItem(`${prefix}${CAR_BOOKING_RECORDS_SUFFIX}`, JSON.stringify(nextList));
    } catch {}
  }
  return nextList;
}

// ---------------------------------------------------------------------------
// APP-INTEGRATED API (Uses Active Account Prefix, Recycle Bin & SyncEngine)
// ---------------------------------------------------------------------------

export function getStoredCarBookings(): CarBookingRecord[] {
  return readCarBookingsForPrefix(getActivePrefix(), getActiveCarBookingOwnerUid());
}

export function saveCarBookingRecord(
  record: CarBookingRecord
): { saved: CarBookingRecord; isUpdate: boolean; allRecords: CarBookingRecord[] } {
  const ownerUid = getActiveCarBookingOwnerUid();
  const prefix = getActivePrefix();
  const result = upsertCarBookingForPrefix(prefix, ownerUid, record);

  const user = authManager.getCurrentUser();
  if (user && !user.isGuest && user.uid === ownerUid) {
    syncEngine.pushItemChange(user.uid, 'savedRecords', result.saved.id, result.saved, 'set');
  }

  emitUnifiedNotification({
    ownerUid,
    title: result.isUpdate ? 'Hisab Updated' : 'New Hisab Saved',
    message: `${result.saved.customerName}: ${result.saved.fromLocation || ''} -> ${result.saved.toLocation || ''} (${result.saved.remainingBalance > 0 ? `Due रु ${result.saved.remainingBalance}` : 'Settled'})`,
    type: result.isUpdate ? 'hisab_updated' : 'hisab_saved',
    relatedModule: 'car_booking',
    relatedRecordId: result.saved.id,
    dedupKey: `cb_${result.saved.id}_${result.isUpdate ? 'upd' : 'new'}`,
    dedupWindowMs: 10_000,
    triggerOsPush: false,
    triggerAlertCue: false,
  });

  return result;
}

/**
 * Soft-deletes a Car Booking and moves it into the 30-day Recycle Bin so users
 * can Restore accidentally deleted bookings or Permanently Delete them.
 */
export function deleteCarBookingRecord(recordId: string): CarBookingRecord[] {
  const ownerUid = getActiveCarBookingOwnerUid();
  const prefix = getActivePrefix();
  const existingList = readCarBookingsForPrefix(prefix, ownerUid);
  const target = existingList.find((r) => r.id === recordId);

  if (target) {
    moveToRecycleBin({
      originalCollection: 'savedRecords',
      originalDocumentId: target.id,
      originalSubType: 'car_booking',
      recordName: `${target.customerName} (${target.fromLocation} -> ${target.toLocation})`,
      recordType: 'Car Booking',
      originalModule: 'Car Booking Manager',
      originalData: target,
      attachmentReferences: target.customerPhoto ? [target.customerPhoto] : [],
    });
  }

  const nextList = deleteCarBookingForPrefix(prefix, ownerUid, recordId);

  const user = authManager.getCurrentUser();
  if (user && !user.isGuest && user.uid === ownerUid) {
    syncEngine.pushItemChange(user.uid, 'savedRecords', recordId, null, 'delete');
  }

  return nextList;
}

/**
 * Permanently deletes a Car Booking immediately (moves through Recycle Bin tombstone
 * and executes Delete Forever so it never resurrects on sync/restore).
 */
export async function permanentlyDeleteCarBookingRecord(recordId: string): Promise<CarBookingRecord[]> {
  const ownerUid = getActiveCarBookingOwnerUid();
  const prefix = getActivePrefix();
  const existingList = readCarBookingsForPrefix(prefix, ownerUid);
  const target = existingList.find((r) => r.id === recordId);

  let recycleItemId: string | null = null;
  if (target) {
    const moved = moveToRecycleBin({
      originalCollection: 'savedRecords',
      originalDocumentId: target.id,
      originalSubType: 'car_booking',
      recordName: `${target.customerName} (${target.fromLocation} -> ${target.toLocation})`,
      recordType: 'Car Booking',
      originalModule: 'Car Booking Manager',
      originalData: target,
      attachmentReferences: target.customerPhoto ? [target.customerPhoto] : [],
    });
    recycleItemId = moved.recordId;
  }

  const nextList = deleteCarBookingForPrefix(prefix, ownerUid, recordId);

  const user = authManager.getCurrentUser();
  if (user && !user.isGuest && user.uid === ownerUid) {
    syncEngine.pushItemChange(user.uid, 'savedRecords', recordId, null, 'delete');
  }

  if (recycleItemId) {
    await deleteForeverFromRecycleBin(recycleItemId, { uid: ownerUid });
  }

  return nextList;
}
