/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * KHET JOTAI – OFFLINE-FIRST PER-UID STORAGE & FIREBASE SYNC LAYER
 *
 * Guarantees:
 * 1. 100% offline capable — persists both active timer state & saved job records locally.
 * 2. Strict per-UID account isolation using `authManager.getActiveStoragePrefix()`.
 *    User A and User B records are strictly separated and filtered by `ownerUid`.
 * 3. Deterministic record ID (`kj_...`) prevents duplicate job saves.
 * 4. For signed-in non-guest users, pushes mutations through existing `syncEngine`
 *    under `users/{uid}/savedRecords/{id}` (preserving existing Firestore per-UID
 *    security rules — strictly inaccessible to other users and Super Admin).
 * 5. Zero demo/seed records.
 */

import { KhetJotaiActiveJob, KhetJotaiRecord } from '../types';
import { authManager } from './authManager';
import { syncEngine } from '../firebase/syncEngine';
import { moveToRecycleBin } from './recycleBinEngine';
import {
  KHET_JOTAI_RECORD_PREFIX,
  validateRecoveredActiveJob,
} from './khetJotaiEngine';

export const KHET_JOTAI_RECORDS_SUFFIX = 'khet_jotai_records';
export const KHET_JOTAI_ACTIVE_JOB_SUFFIX = 'khet_jotai_active_job';
export const KHET_JOTAI_LAST_RATE_SUFFIX = 'khet_jotai_last_rate';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function getDefaultStorage(): StorageLike | null {
  if (typeof localStorage === 'undefined') return null;
  return localStorage;
}

export function getKhetJotaiPrefixForUid(uid: string): string {
  if (!uid) return 'ghaule_default_';
  if (uid.startsWith('guest_')) return `ghaule_gst_${uid}_`;
  return `ghaule_u_${uid}_`;
}

export function getActiveKhetJotaiOwnerUid(): string {
  const user = authManager.getCurrentUser();
  if (!user) return 'local_anonymous';
  if (user.isGuest) return `guest_${user.guestSessionId || 'session'}`;
  return user.uid;
}

function getActivePrefix(): string {
  return authManager.getActiveStoragePrefix();
}

// ---------------------------------------------------------------------------
// PURE STORAGE HELPERS (Testable with in-memory StorageLike for User A vs User B)
// ---------------------------------------------------------------------------

export function readKhetJotaiRecordsForPrefix(
  prefix: string,
  expectedOwnerUid: string,
  storage: StorageLike | null = getDefaultStorage()
): KhetJotaiRecord[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(`${prefix}${KHET_JOTAI_RECORDS_SUFFIX}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is KhetJotaiRecord => {
        if (!item || typeof item !== 'object') return false;
        if (typeof item.id !== 'string' || !item.id) return false;
        // Strict cross-UID rejection
        if (item.ownerUid && expectedOwnerUid && item.ownerUid !== expectedOwnerUid) {
          return false;
        }
        return true;
      })
      .sort((a, b) => (b.startTime || b.createdAt || 0) - (a.startTime || a.createdAt || 0));
  } catch {
    return [];
  }
}

/**
 * Idempotent upsert by deterministic `record.id` — guarantees duplicate save prevention.
 */
export function upsertKhetJotaiRecordForPrefix(
  prefix: string,
  ownerUid: string,
  record: KhetJotaiRecord,
  storage: StorageLike | null = getDefaultStorage()
): { saved: KhetJotaiRecord; isDuplicateUpdate: boolean; allRecords: KhetJotaiRecord[] } {
  const normalizedId = record.id.startsWith(KHET_JOTAI_RECORD_PREFIX)
    ? record.id
    : `${KHET_JOTAI_RECORD_PREFIX}${record.id}`;

  const stamped: KhetJotaiRecord = {
    ...record,
    id: normalizedId,
    recordType: 'khet_jotai',
    ownerUid,
    updatedAt: record.updatedAt || Date.now(),
  };

  const existing = readKhetJotaiRecordsForPrefix(prefix, ownerUid, storage);
  const idx = existing.findIndex((r) => r.id === stamped.id);
  let nextList: KhetJotaiRecord[];
  const isDuplicateUpdate = idx >= 0;

  if (isDuplicateUpdate) {
    nextList = [...existing];
    nextList[idx] = stamped;
  } else {
    nextList = [stamped, ...existing];
  }

  nextList.sort((a, b) => (b.startTime || b.createdAt || 0) - (a.startTime || a.createdAt || 0));

  if (storage) {
    try {
      storage.setItem(`${prefix}${KHET_JOTAI_RECORDS_SUFFIX}`, JSON.stringify(nextList));
    } catch {
      // Ignore storage quota failure gracefully
    }
  }

  return { saved: stamped, isDuplicateUpdate, allRecords: nextList };
}

export function deleteKhetJotaiRecordForPrefix(
  prefix: string,
  ownerUid: string,
  recordId: string,
  storage: StorageLike | null = getDefaultStorage()
): KhetJotaiRecord[] {
  const existing = readKhetJotaiRecordsForPrefix(prefix, ownerUid, storage);
  const nextList = existing.filter((r) => r.id !== recordId);
  if (storage) {
    try {
      storage.setItem(`${prefix}${KHET_JOTAI_RECORDS_SUFFIX}`, JSON.stringify(nextList));
    } catch {}
  }
  return nextList;
}

export function saveActiveKhetJotaiJobForPrefix(
  prefix: string,
  job: KhetJotaiActiveJob | null,
  storage: StorageLike | null = getDefaultStorage()
): void {
  if (!storage) return;
  try {
    if (!job) {
      storage.removeItem(`${prefix}${KHET_JOTAI_ACTIVE_JOB_SUFFIX}`);
    } else {
      storage.setItem(`${prefix}${KHET_JOTAI_ACTIVE_JOB_SUFFIX}`, JSON.stringify(job));
    }
  } catch {}
}

export function loadActiveKhetJotaiJobForPrefix(
  prefix: string,
  expectedOwnerUid: string,
  storage: StorageLike | null = getDefaultStorage()
): KhetJotaiActiveJob | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(`${prefix}${KHET_JOTAI_ACTIVE_JOB_SUFFIX}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return validateRecoveredActiveJob(parsed, expectedOwnerUid);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// APP-INTEGRATED API (Uses Active Account Prefix + Existing Firebase SyncEngine)
// ---------------------------------------------------------------------------

export function getStoredKhetJotaiRecords(): KhetJotaiRecord[] {
  return readKhetJotaiRecordsForPrefix(getActivePrefix(), getActiveKhetJotaiOwnerUid());
}

export function saveKhetJotaiRecord(
  record: KhetJotaiRecord
): { saved: KhetJotaiRecord; isDuplicateUpdate: boolean; allRecords: KhetJotaiRecord[] } {
  const ownerUid = getActiveKhetJotaiOwnerUid();
  const prefix = getActivePrefix();
  const result = upsertKhetJotaiRecordForPrefix(prefix, ownerUid, record);

  // Sync strictly to the signed-in user's private Firebase space via existing syncEngine
  // under `users/{uid}/savedRecords/{kj_...}` (never for guest accounts; never readable by Super Admin).
  const user = authManager.getCurrentUser();
  if (user && !user.isGuest && user.uid === ownerUid) {
    syncEngine.pushItemChange(user.uid, 'savedRecords', result.saved.id, result.saved, 'set');
  }

  return result;
}

export function deleteKhetJotaiRecord(recordId: string): KhetJotaiRecord[] {
  const ownerUid = getActiveKhetJotaiOwnerUid();
  const prefix = getActivePrefix();
  const existingList = readKhetJotaiRecordsForPrefix(prefix, ownerUid);
  const target = existingList.find((r) => r.id === recordId);
  if (target) {
    moveToRecycleBin({
      originalCollection: 'savedRecords',
      originalDocumentId: target.id,
      originalSubType: 'khet_jotai',
      recordName: target.farmerName || `Field Work (${target.bsDate || target.date})`,
      recordType: 'Tractor / Field Ploughing',
      originalModule: 'Khet Jotai',
      originalData: target,
    });
  }
  const nextList = deleteKhetJotaiRecordForPrefix(prefix, ownerUid, recordId);

  const user = authManager.getCurrentUser();
  if (user && !user.isGuest && user.uid === ownerUid) {
    syncEngine.pushItemChange(user.uid, 'savedRecords', recordId, null, 'delete');
  }

  return nextList;
}

export function getStoredActiveKhetJotaiJob(): KhetJotaiActiveJob | null {
  return loadActiveKhetJotaiJobForPrefix(getActivePrefix(), getActiveKhetJotaiOwnerUid());
}

export function persistActiveKhetJotaiJob(job: KhetJotaiActiveJob | null): void {
  saveActiveKhetJotaiJobForPrefix(getActivePrefix(), job);
}

export function getLastKhetJotaiHourlyRate(): number {
  const storage = getDefaultStorage();
  if (!storage) return 1000;
  try {
    const raw = storage.getItem(`${getActivePrefix()}${KHET_JOTAI_LAST_RATE_SUFFIX}`);
    if (!raw) return 1000;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : 1000;
  } catch {
    return 1000;
  }
}

export function setLastKhetJotaiHourlyRate(rate: number): void {
  const storage = getDefaultStorage();
  if (!storage || !Number.isFinite(rate) || rate <= 0) return;
  try {
    storage.setItem(`${getActivePrefix()}${KHET_JOTAI_LAST_RATE_SUFFIX}`, String(rate));
  } catch {}
}
