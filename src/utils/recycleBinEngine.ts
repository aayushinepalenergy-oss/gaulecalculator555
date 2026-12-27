/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — OFFLINE-FIRST RECYCLE BIN & 30-DAY RETENTION ENGINE
 *
 * Architecture Guarantees:
 * 1. Offline-First: Every delete immediately moves the record into the local UID-scoped
 *    Recycle Bin and queues a cloud write via the single centralized syncEngine.
 * 2. Strict Per-UID Isolation: User A's deleted records never mix with User B or Guest.
 * 3. Trusted 30-Day Server Retention: Shows optimistic local preview offline, and adopts
 *    Firebase serverTimestamp-derived deletedAt/expiresAt once synced/stamped by Cloud Functions.
 * 4. Conflict-Safe Restore & Exclusive Storage Deletion: Restores original ID without
 *    duplication, and Delete Forever creates anti-resurrection tombstones and deletes ONLY
 *    unreferenced Firebase Storage files.
 */

import { authManager } from './authManager';
import { offlineRoomDb, makeRoomLocalKey } from './offlineRoomDb';
import { generateOperationId } from './mdmTypes';
import { syncEngine, DataUpdateCategory } from '../firebase/syncEngine';
import { securityAuditLogger } from './securityAuditLogger';
import {
  invalidateAllClientStorageCaches,
  notifyBackendStorageCacheInvalidation,
} from './firebaseUsageEstimator';
import {
  RecycleBinCascadeChild,
  RecycleBinDeletionStatus,
  RecycleBinItem,
} from '../types';

export const RECYCLE_BIN_RETENTION_DAYS = 30;
export const RECYCLE_BIN_RETENTION_MS = RECYCLE_BIN_RETENTION_DAYS * 24 * 60 * 60 * 1000;

const RECYCLE_BIN_SUFFIX = 'recycle_bin_v1';
const RECYCLE_TOMBSTONE_SUFFIX = 'recycle_tombstones_v1';
const RECYCLE_STORAGE_RETRY_SUFFIX = 'recycle_storage_retry_v1';
const RECYCLE_BIN_UPDATED_EVENT = 'ghaule_recycle_bin_updated';

export interface RecycleBinTombstoneEntry {
  key: string;
  originalCollection: string;
  originalDocumentId: string;
  originalSubType?: string;
  deletionStatus: 'permanently_deleted' | 'expired';
  updatedAt: number;
  recycleRecordId?: string;
}

export interface MoveToRecycleBinInput {
  originalCollection: string;
  originalDocumentId: string;
  originalSubType: string;
  recordName: string;
  recordType: string;
  originalModule: string;
  originalData: any;
  cascadeChildren?: RecycleBinCascadeChild[];
  attachmentReferences?: string[];
  deletedBy?: string;
  explicitUid?: string;
  deletedAtOverride?: number;
}

export interface RestoreRecycleBinResult {
  ok: boolean;
  conflict?: boolean;
  reason?: string;
  existingUpdatedAt?: number;
  restoredItem?: RecycleBinItem;
  restoredId?: string;
}

export interface PermanentDeleteResult {
  ok: boolean;
  recordId: string;
  deletedStoragePaths: string[];
  preservedSharedPaths: string[];
  failedStoragePaths: string[];
  storageCleanupPending: boolean;
}

function getStoragePrefixForUid(explicitUid?: string): string {
  if (explicitUid) {
    const currentUser = authManager.getCurrentUser();
    if (
      currentUser &&
      (currentUser.uid === explicitUid || currentUser.guestSessionId === explicitUid)
    ) {
      return authManager.getActiveStoragePrefix();
    }
    if (explicitUid.startsWith('guest_')) return 'ghaule_guest_';
    return `ghaule_u_${explicitUid}_`;
  }
  return authManager.getActiveStoragePrefix();
}

export function getActiveRecycleOwnerUid(explicitUid?: string): string {
  if (explicitUid) return explicitUid;
  const user = authManager.getCurrentUser();
  if (user && !user.isGuest && user.uid) return user.uid;
  return user?.uid || 'guest_local';
}

function sanitizeSeg(v: string): string {
  return String(v || 'item').replace(/[^a-zA-Z0-9_.\-:]/g, '_').slice(0, 80);
}

export function normalizeUserStoragePath(rawValue: unknown, ownerUid: string): string | null {
  if (typeof rawValue !== 'string' || !ownerUid || ownerUid.startsWith('guest_')) return null;
  const trimmed = rawValue.trim();
  if (!trimmed) return null;
  const expectedPrefix = `users/${ownerUid}/`;
  if (trimmed.startsWith(expectedPrefix)) return trimmed;
  if (trimmed.startsWith('gs://')) {
    const idx = trimmed.indexOf(expectedPrefix);
    return idx >= 0 ? trimmed.slice(idx) : null;
  }
  if (trimmed.includes('firebasestorage.googleapis.com') && trimmed.includes('/o/')) {
    const afterO = trimmed.split('/o/')[1] || '';
    const encoded = afterO.split('?')[0] || '';
    try {
      const decoded = decodeURIComponent(encoded);
      return decoded.startsWith(expectedPrefix) ? decoded : null;
    } catch {
      return null;
    }
  }
  return null;
}

export function collectStoragePathsFromPayload(
  value: unknown,
  ownerUid: string,
  seen = new Set<string>(),
  depth = 0
): string[] {
  if (!ownerUid || ownerUid.startsWith('guest_') || depth > 8 || value == null) {
    return Array.from(seen);
  }
  if (typeof value === 'string') {
    const norm = normalizeUserStoragePath(value, ownerUid);
    if (norm) seen.add(norm);
    return Array.from(seen);
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectStoragePathsFromPayload(item, ownerUid, seen, depth + 1);
    }
    return Array.from(seen);
  }
  if (typeof value === 'object') {
    for (const val of Object.values(value as Record<string, unknown>)) {
      collectStoragePathsFromPayload(val, ownerUid, seen, depth + 1);
    }
  }
  return Array.from(seen);
}

function readRecycleBinArray(explicitUid?: string): RecycleBinItem[] {
  if (typeof localStorage === 'undefined') return [];
  const prefix = getStoragePrefixForUid(explicitUid);
  try {
    const raw = localStorage.getItem(`${prefix}${RECYCLE_BIN_SUFFIX}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeRecycleBinArray(items: RecycleBinItem[], explicitUid?: string): void {
  if (typeof localStorage === 'undefined') return;
  const prefix = getStoragePrefixForUid(explicitUid);
  try {
    localStorage.setItem(`${prefix}${RECYCLE_BIN_SUFFIX}`, JSON.stringify(items));
  } catch {}
}

export function readRecycleTombstones(explicitUid?: string): Record<string, RecycleBinTombstoneEntry> {
  if (typeof localStorage === 'undefined') return {};
  const prefix = getStoragePrefixForUid(explicitUid);
  try {
    const raw = localStorage.getItem(`${prefix}${RECYCLE_TOMBSTONE_SUFFIX}`);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeRecycleTombstones(
  map: Record<string, RecycleBinTombstoneEntry>,
  explicitUid?: string
): void {
  if (typeof localStorage === 'undefined') return;
  const prefix = getStoragePrefixForUid(explicitUid);
  try {
    localStorage.setItem(`${prefix}${RECYCLE_TOMBSTONE_SUFFIX}`, JSON.stringify(map));
  } catch {}
}

export function makeTombstoneKey(collection: string, docId: string): string {
  return `${collection}::${docId}`;
}

export function recordPermanentTombstone(
  entry: Omit<RecycleBinTombstoneEntry, 'key'>,
  explicitUid?: string
): void {
  const uid = getActiveRecycleOwnerUid(explicitUid);
  const map = readRecycleTombstones(uid);
  const key = makeTombstoneKey(entry.originalCollection, entry.originalDocumentId);
  map[key] = { ...entry, key };
  writeRecycleTombstones(map, uid);
}

export function clearPermanentTombstone(
  originalCollection: string,
  originalDocumentId: string,
  explicitUid?: string
): void {
  const uid = getActiveRecycleOwnerUid(explicitUid);
  const map = readRecycleTombstones(uid);
  const key = makeTombstoneKey(originalCollection, originalDocumentId);
  if (key in map) {
    delete map[key];
    writeRecycleTombstones(map, uid);
  }
}

/**
 * Checks whether a document ID is blocked from resurrection by an explicit Delete Forever
 * or 30-day Expired tombstone.
 */
export function isPermanentlyDeletedTombstone(
  uid: string | null | undefined,
  collectionOrDocId: string,
  docId?: string
): boolean {
  if (!uid || uid.startsWith('guest_')) return false;
  const map = readRecycleTombstones(uid);
  if (docId) {
    if (map[makeTombstoneKey(collectionOrDocId, docId)]) return true;
  }
  const inRecycleMap = Object.values(map).some((t) => {
    if (docId) {
      return (
        t.originalDocumentId === docId &&
        (t.originalCollection === collectionOrDocId || t.originalSubType === collectionOrDocId)
      );
    }
    return t.originalDocumentId === collectionOrDocId;
  });
  if (inRecycleMap) return true;

  const roomTombstones = offlineRoomDb.getTombstonesForUid(uid);
  return roomTombstones.some((t) => {
    if (docId) {
      const idMatch = t.originalDocumentId === docId || t.recordId === docId;
      const colMatch =
        t.moduleName === collectionOrDocId ||
        t.originalCollection === collectionOrDocId;
      return idMatch && colMatch;
    }
    return t.originalDocumentId === collectionOrDocId || t.recordId === collectionOrDocId;
  });
}

/**
 * Checks whether a document is currently sitting in the active Recycle Bin (soft-deleted)
 * with a deletion timestamp newer than or equal to an incoming stale snapshot.
 */
export function isRecordActiveInRecycleBin(
  uid: string | null | undefined,
  collectionOrDocId: string,
  docId?: string,
  incomingUpdatedAtMs?: number
): boolean {
  if (!uid || uid.startsWith('guest_')) return false;
  const items = readRecycleBinArray(uid);
  const match = items.find((it) => {
    if (!it || it.deletionStatus !== 'active') return false;
    if (it.ownerUid && it.ownerUid !== uid) return false;
    if (docId) {
      return (
        it.originalDocumentId === docId &&
        (it.originalCollection === collectionOrDocId || it.originalSubType === collectionOrDocId)
      );
    }
    return it.originalDocumentId === collectionOrDocId;
  });
  if (!match) return false;
  if (typeof incomingUpdatedAtMs === 'number' && incomingUpdatedAtMs > Number(match.deletedAt || 0)) {
    return false;
  }
  return true;
}

export function getPendingStorageCleanupPaths(explicitUid?: string): string[] {
  if (typeof localStorage === 'undefined') return [];
  const uid = getActiveRecycleOwnerUid(explicitUid);
  if (!uid || uid.startsWith('guest_')) return [];
  const prefix = getStoragePrefixForUid(uid);
  try {
    const raw = localStorage.getItem(`${prefix}${RECYCLE_STORAGE_RETRY_SUFFIX}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((p) => typeof p === 'string' && p.startsWith(`users/${uid}/`)) : [];
  } catch {
    return [];
  }
}

function writePendingStorageCleanupPaths(paths: string[], explicitUid?: string): void {
  if (typeof localStorage === 'undefined') return;
  const uid = getActiveRecycleOwnerUid(explicitUid);
  if (!uid || uid.startsWith('guest_')) return;
  const prefix = getStoragePrefixForUid(uid);
  try {
    const unique = Array.from(new Set(paths.filter((p) => typeof p === 'string' && p.startsWith(`users/${uid}/`))));
    localStorage.setItem(`${prefix}${RECYCLE_STORAGE_RETRY_SUFFIX}`, JSON.stringify(unique));
  } catch {}
}

export async function retryPendingStorageCleanup(explicitUid?: string): Promise<{
  deleted: string[];
  preserved: string[];
  remaining: string[];
}> {
  const uid = getActiveRecycleOwnerUid(explicitUid);
  if (!uid || uid.startsWith('guest_')) {
    return { deleted: [], preserved: [], remaining: [] };
  }
  const pending = getPendingStorageCleanupPaths(uid);
  if (pending.length === 0) {
    return { deleted: [], preserved: [], remaining: [] };
  }
  const stillReferenced = collectAllRemainingReferencedPaths(uid, '');
  const deleted: string[] = [];
  const preserved: string[] = [];
  const remaining: string[] = [];

  for (const path of pending) {
    const norm = normalizeUserStoragePath(path, uid);
    if (!norm) continue;
    if (stillReferenced.has(norm)) {
      preserved.push(norm);
      continue;
    }
    try {
      await deleteFirebaseStoragePath(norm);
      deleted.push(norm);
    } catch {
      remaining.push(norm);
    }
  }

  writePendingStorageCleanupPaths(remaining, uid);
  if (deleted.length > 0) {
    invalidateAllClientStorageCaches(uid);
    void notifyBackendStorageCacheInvalidation();
  }
  return { deleted, preserved, remaining };
}

export function emitRecycleBinUpdated(detail?: any): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(RECYCLE_BIN_UPDATED_EVENT, { detail }));
  }
}

export function subscribeRecycleBin(cb: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = () => cb();
  window.addEventListener(RECYCLE_BIN_UPDATED_EVENT, handler);
  return () => window.removeEventListener(RECYCLE_BIN_UPDATED_EVENT, handler);
}

/**
 * Computes remaining retention days & expiration status for UI display.
 */
export function getRemainingRetentionInfo(
  item: Pick<RecycleBinItem, 'deletedAt' | 'expiresAt' | 'serverVerified' | 'retentionSource' | 'deletionStatus'>,
  nowMs = Date.now()
): {
  remainingMs: number;
  remainingDays: number;
  isExpired: boolean;
  isServerVerified: boolean;
} {
  const expiresAt = Number(item.expiresAt || Number(item.deletedAt || nowMs) + RECYCLE_BIN_RETENTION_MS);
  const remainingMs = Math.max(0, expiresAt - nowMs);
  const remainingDays = remainingMs <= 0 ? 0 : Math.ceil(remainingMs / (24 * 60 * 60 * 1000));
  const isExpired =
    item.deletionStatus === 'expired' ||
    (Boolean(item.serverVerified) && nowMs >= expiresAt);
  return {
    remainingMs,
    remainingDays,
    isExpired,
    isServerVerified: Boolean(item.serverVerified || item.retentionSource === 'firebase_server_timestamp'),
  };
}

function attachSyncState(uid: string, item: RecycleBinItem): RecycleBinItem {
  if (!uid || uid.startsWith('guest_')) {
    return { ...item, syncState: item.syncState || 'LOCAL_SAVED' };
  }
  const roomRec = offlineRoomDb
    .getRecordsForUid(uid)
    .find((r) => r.localKey === makeRoomLocalKey(uid, 'recycle_bin', item.recordId));
  return {
    ...item,
    syncState: roomRec?.syncState || item.syncState || 'PENDING_UPLOAD',
  };
}

/**
 * Returns active Recycle Bin records for the active (or specified) account UID,
 * automatically enforcing UID isolation and hiding restored/permanently-deleted items.
 */
export function getRecycleBinItems(options?: {
  uid?: string;
  includeAllStatuses?: boolean;
  nowMs?: number;
}): RecycleBinItem[] {
  const uid = getActiveRecycleOwnerUid(options?.uid);
  const items = readRecycleBinArray(uid).filter((it) => {
    if (!it || !it.recordId) return false;
    if (uid && !uid.startsWith('guest_') && it.ownerUid && it.ownerUid !== uid) return false;
    if (options?.includeAllStatuses) return true;
    return it.deletionStatus === 'active';
  });

  return items
    .map((it) => attachSyncState(uid, it))
    .sort((a, b) => Number(b.deletedAt || 0) - Number(a.deletedAt || 0));
}

/**
 * Moves a soft-deleted record into the user's offline-first Recycle Bin, stores its
 * full recoverable snapshot + attachments locally, and queues a cloud sync write.
 */
export function moveToRecycleBin(input: MoveToRecycleBinInput): RecycleBinItem {
  const uid = getActiveRecycleOwnerUid(input.explicitUid);
  const now = Number(input.deletedAtOverride || Date.now());
  const expiresAt = now + RECYCLE_BIN_RETENTION_MS;
  const existingList = readRecycleBinArray(uid);
  const existingActiveSame = existingList.find(
    (r) =>
      r.deletionStatus === 'active' &&
      r.originalCollection === input.originalCollection &&
      r.originalDocumentId === input.originalDocumentId &&
      (!r.ownerUid || r.ownerUid === uid)
  );
  const rand = Math.random().toString(36).slice(2, 7);
  const recordId =
    existingActiveSame?.recordId ||
    `rb_${sanitizeSeg(input.originalSubType)}_${sanitizeSeg(input.originalDocumentId)}_${now}_${rand}`;

  const collectedAttachments = Array.from(
    new Set([
      ...(existingActiveSame?.attachmentReferences || []),
      ...(input.attachmentReferences || []),
      ...collectStoragePathsFromPayload(input.originalData, uid),
      ...collectStoragePathsFromPayload(input.cascadeChildren, uid),
    ])
  );

  const item: RecycleBinItem = {
    recordId,
    ownerUid: uid,
    originalCollection: input.originalCollection,
    originalDocumentId: input.originalDocumentId,
    originalSubType: input.originalSubType,
    recordName: input.recordName || input.originalDocumentId,
    recordType: input.recordType || input.originalSubType,
    originalModule: input.originalModule || input.originalCollection,
    deletedAt: existingActiveSame?.deletedAt || now,
    expiresAt: existingActiveSame?.expiresAt || expiresAt,
    retentionSource: existingActiveSame?.retentionSource || 'local_pending',
    serverVerified: existingActiveSame?.serverVerified || false,
    deletedBy: input.deletedBy || uid,
    deletionStatus: 'active',
    syncState: uid && !uid.startsWith('guest_') ? 'PENDING_UPLOAD' : 'LOCAL_SAVED',
    originalData: input.originalData,
    ...(input.cascadeChildren !== undefined ? { cascadeChildren: input.cascadeChildren } : {}),
    attachmentReferences: collectedAttachments,
    updatedAt: now,
  };

  const existing = existingList.filter((r) => r.recordId !== recordId);
  writeRecycleBinArray([item, ...existing], uid);

  if (uid && !uid.startsWith('guest_')) {
    clearPermanentTombstone(input.originalCollection, input.originalDocumentId, uid);
    syncEngine.enqueuePendingSync(uid, {
      id: recordId,
      action: 'set',
      collection: 'recycle_bin',
      data: {
        ...item,
        id: recordId,
        ownerUid: uid,
        deletionStatus: 'active',
      },
      updatedAt: now,
    });
    void securityAuditLogger.record(
      uid,
      'RECORD_MOVED_TO_RECYCLE_BIN',
      `Moved ${input.originalSubType}/${input.originalDocumentId} to Recycle Bin (30-day retention).`,
      'info'
    );
    if (
      !(globalThis as any).__GHAULE_OFFLINE_TEST__ &&
      (typeof navigator === 'undefined' || navigator.onLine !== false)
    ) {
      void syncEngine.flushPendingQueue(uid);
    }
  }

  emitRecycleBinUpdated({ type: 'moved', recordId });
  return item;
}

function getArrayStorageKeyForSubType(subType: string): {
  lsSuffix: string;
  cloudModule: string;
  updateCat: DataUpdateCategory;
  extraFields?: Record<string, any>;
} | null {
  switch (subType) {
    case 'note':
      return { lsSuffix: 'notes', cloudModule: 'notes', updateCat: 'notes' };
    case 'calc_history':
      return { lsSuffix: 'calc_history', cloudModule: 'history', updateCat: 'history' };
    case 'customer':
      return { lsSuffix: 'customers', cloudModule: 'savedRecords', updateCat: 'customers' };
    case 'milk_diary':
      return { lsSuffix: 'milk_diary', cloudModule: 'savedRecords', updateCat: 'milkDiary' };
    case 'byaj_ledger':
      return { lsSuffix: 'byaj_ledger', cloudModule: 'savedRecords', updateCat: 'byaj' };
    case 'byaj_payment':
      return { lsSuffix: 'byaj_ledger', cloudModule: 'savedRecords', updateCat: 'byaj' };
    case 'universal_bill':
      return {
        lsSuffix: 'universal_bills_v2',
        cloudModule: 'savedRecords',
        updateCat: 'universalBills',
        extraFields: { recordType: 'universal_bill' },
      };
    case 'khet_jotai':
      return {
        lsSuffix: 'khet_jotai_records',
        cloudModule: 'savedRecords',
        updateCat: 'khetJotai',
        extraFields: { recordType: 'khet_jotai' },
      };
    case 'car_booking':
      return {
        lsSuffix: 'car_booking_records',
        cloudModule: 'savedRecords',
        updateCat: 'carBooking',
        extraFields: { recordType: 'car_booking' },
      };
    case 'calendar_reminder':
      return {
        lsSuffix: 'app_reminders',
        cloudModule: 'savedRecords',
        updateCat: 'calendarReminders',
        extraFields: { recordType: 'calendar_reminder' },
      };
    case 'jaap_session':
      return {
        lsSuffix: 'ram_naam_jaap_sessions_v1',
        cloudModule: 'ramNaamJaap',
        updateCat: 'ramNaamJaap',
        extraFields: { recordType: 'jaap_session' },
      };
    default:
      return null;
  }
}

/**
 * Collects every Firebase Storage path currently referenced by active records
 * AND remaining active Recycle Bin items for `uid`, excluding `excludingRecordId`.
 */
function collectAllRemainingReferencedPaths(uid: string, excludingRecordId: string): Set<string> {
  const referenced = new Set<string>();
  if (!uid || uid.startsWith('guest_') || typeof localStorage === 'undefined') return referenced;

  const prefix = getStoragePrefixForUid(uid);
  const candidateKeys = [
    `${prefix}notes`,
    `${prefix}calc_history`,
    `${prefix}customers`,
    `${prefix}milk_diary`,
    `${prefix}byaj_ledger`,
    `${prefix}universal_bills_v2`,
    `${prefix}khet_jotai_records`,
    `${prefix}car_booking_records`,
    `${prefix}app_reminders`,
    `${prefix}milk_management_customers_v2`,
    `${prefix}milk_management_payments_v2`,
    `${prefix}dairy_branding_profile_v1`,
    `${prefix}private_profile_v1`,
    `${prefix}bank_investment_v2`,
  ];

  for (let i = 0; i < localStorage.length; i += 1) {
    const k = localStorage.key(i);
    if (k && k.startsWith(prefix) && (k.includes('hamro_pasal_') || candidateKeys.includes(k))) {
      try {
        const raw = localStorage.getItem(k);
        if (raw) {
          collectStoragePathsFromPayload(JSON.parse(raw), uid, referenced);
        }
      } catch {}
    }
  }

  const remainingRecycle = readRecycleBinArray(uid).filter(
    (r) => r.recordId !== excludingRecordId && r.deletionStatus === 'active'
  );
  for (const r of remainingRecycle) {
    r.attachmentReferences.forEach((p) => {
      const norm = normalizeUserStoragePath(p, uid);
      if (norm) referenced.add(norm);
    });
    collectStoragePathsFromPayload(r.originalData, uid, referenced);
    collectStoragePathsFromPayload(r.cascadeChildren, uid, referenced);
  }

  return referenced;
}

async function deleteFirebaseStoragePath(path: string): Promise<void> {
  const testDeleter = (globalThis as any).__GHAULE_TEST_STORAGE_OBJECT_DELETER__;
  if (typeof testDeleter === 'function') {
    await testDeleter(path);
    return;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Offline');
  }
  const { ref, deleteObject } = await import('firebase/storage');
  const { storage } = await import('../firebase/config');
  await deleteObject(ref(storage, path));
}

/**
 * Restores an active, non-expired Recycle Bin item back to its original module
 * without losing its ID, hierarchy, cascade children, or attachments.
 */
export async function restoreFromRecycleBin(
  recordId: string,
  options?: {
    uid?: string;
    conflictStrategy?: 'check' | 'overwrite' | 'keep_both';
    nowMs?: number;
  }
): Promise<RestoreRecycleBinResult> {
  const uid = getActiveRecycleOwnerUid(options?.uid);
  const now = options?.nowMs ?? Date.now();
  const strategy = options?.conflictStrategy || 'check';

  const items = readRecycleBinArray(uid);
  const target = items.find((r) => r.recordId === recordId);
  if (!target) {
    return { ok: false, reason: 'Recycle Bin record not found.' };
  }

  if (uid && !uid.startsWith('guest_') && target.ownerUid && target.ownerUid !== uid) {
    throw new Error('Permission denied: cannot restore another user’s Recycle Bin record.');
  }

  if (target.deletionStatus !== 'active') {
    return { ok: false, reason: `Cannot restore record with status "${target.deletionStatus}".` };
  }

  if (
    isPermanentlyDeletedTombstone(uid, target.originalCollection, target.originalDocumentId) ||
    offlineRoomDb.hasTombstone(uid, target.originalCollection, target.originalDocumentId)
  ) {
    return {
      ok: false,
      reason: 'This record was permanently deleted and can no longer be restored.',
    };
  }

  const retention = getRemainingRetentionInfo(target, now);
  if (retention.isExpired) {
    return {
      ok: false,
      reason: '30-day retention period has expired. This record can no longer be restored.',
    };
  }

  const prefix = getStoragePrefixForUid(uid);
  const isAuthUid = Boolean(uid && !uid.startsWith('guest_'));
  let restoredId = target.originalDocumentId;
  let updateCategory: DataUpdateCategory = 'notes';

  const subType = target.originalSubType;
  const arrayMeta = getArrayStorageKeyForSubType(subType);

  if (subType === 'byaj_payment' && target.originalData?.parentEntryId && target.originalData?.payment) {
    const parentId = String(target.originalData.parentEntryId);
    const payment = target.originalData.payment;
    const raw = localStorage.getItem(`${prefix}byaj_ledger`);
    const list: any[] = raw ? JSON.parse(raw) : [];
    const parentIdx = list.findIndex((e) => e?.id === parentId);
    if (parentIdx >= 0) {
      const parent = list[parentIdx];
      const existingPayments: any[] = Array.isArray(parent.payments) ? parent.payments : [];
      const dup = existingPayments.find((p) => p.id === payment.id);
      if (dup && strategy === 'check') {
        return {
          ok: false,
          conflict: true,
          reason: 'A payment with this ID already exists in the loan entry.',
          existingUpdatedAt: parent.updatedAt,
          restoredItem: target,
        };
      }
      const nextPayId =
        dup && strategy === 'keep_both' ? `${payment.id}_rest_${now.toString(36)}` : payment.id;
      restoredId = nextPayId;
      const nextPayments = dup && strategy === 'overwrite'
        ? existingPayments.map((p) => (p.id === payment.id ? payment : p))
        : [...existingPayments, { ...payment, id: nextPayId }];
      const updatedParent = { ...parent, payments: nextPayments, updatedAt: now };
      list[parentIdx] = updatedParent;
      localStorage.setItem(`${prefix}byaj_ledger`, JSON.stringify(list));
      if (isAuthUid) {
        syncEngine.pushItemChange(uid, 'savedRecords', parentId, updatedParent, 'set');
      }
    } else if (target.originalData?.parentSnapshot) {
      const restoredParent = {
        ...target.originalData.parentSnapshot,
        payments: [payment],
        updatedAt: now,
      };
      list.unshift(restoredParent);
      localStorage.setItem(`${prefix}byaj_ledger`, JSON.stringify(list));
      if (isAuthUid) {
        syncEngine.pushItemChange(uid, 'savedRecords', restoredParent.id, restoredParent, 'set');
      }
    }
    updateCategory = 'byaj';
  } else if (arrayMeta) {
    let lsSuffix = arrayMeta.lsSuffix;
    if (subType === 'jaap_session' && target.originalData?.mode === 'radhe_radhe') {
      lsSuffix = 'radhe_radhe_jaap_sessions_v1';
    }
    const raw = localStorage.getItem(`${prefix}${lsSuffix}`);
    const list: any[] = raw ? JSON.parse(raw) : [];
    const existing = list.find((it) => it && it.id === target.originalDocumentId);
    if (existing && strategy === 'check') {
      return {
        ok: false,
        conflict: true,
        reason: 'An active record with this ID already exists.',
        existingUpdatedAt: Number(existing.updatedAt || existing.timestamp || 0),
        restoredItem: target,
      };
    }

    restoredId =
      existing && strategy === 'keep_both'
        ? `${target.originalDocumentId}_rest_${now.toString(36)}`
        : target.originalDocumentId;

    const restoredRecord = {
      ...target.originalData,
      id: restoredId,
      ...(isAuthUid ? { ownerUid: uid } : {}),
      deleted: false,
      updatedAt: now,
    };

    const nextList = existing && strategy === 'overwrite'
      ? list.map((it) => (it?.id === restoredId ? restoredRecord : it))
      : [restoredRecord, ...list.filter((it) => it?.id !== restoredId)];
    localStorage.setItem(`${prefix}${lsSuffix}`, JSON.stringify(nextList));

    if (isAuthUid) {
      syncEngine.pushItemChange(
        uid,
        arrayMeta.cloudModule as any,
        restoredId,
        {
          ...restoredRecord,
          ...(arrayMeta.extraFields || {}),
          ownerUid: uid,
        },
        'set'
      );
    }
    updateCategory = arrayMeta.updateCat;
  } else if (subType.startsWith('pasal_')) {
    const { pasalStorage } = await import('../hamroPasal/storage/pasalStorage');
    const res = pasalStorage.restoreFromRecycleSnapshot(
      subType,
      target.originalData,
      target.cascadeChildren || [],
      strategy
    );
    if (!res.ok) {
      return { ...res, restoredItem: target };
    }
    restoredId = res.restoredId || restoredId;
    updateCategory = 'hamroPasal';
  } else if (subType.startsWith('milk_')) {
    const milkMod = await import('./milkManagementStorage');
    const res = milkMod.restoreMilkFromRecycleSnapshot(
      subType,
      target.originalData,
      target.cascadeChildren || [],
      strategy
    );
    if (!res.ok) {
      return { ...res, restoredItem: target };
    }
    restoredId = res.restoredId || restoredId;
    updateCategory = 'milkManagement';
  } else if (subType.startsWith('bank_')) {
    const { bankDb } = await import('../bankInvestment/db');
    const res = bankDb.restoreFromRecycleSnapshot(
      subType,
      target.originalData,
      target.cascadeChildren || [],
      strategy
    );
    if (!res.ok) {
      return { ...res, restoredItem: target };
    }
    restoredId = res.restoredId || restoredId;
    updateCategory = 'bankInvestment';
  }

  // Clear tombstone & mark Recycle Bin entry as restored
  clearPermanentTombstone(target.originalCollection, restoredId, uid);
  if (target.cascadeChildren) {
    target.cascadeChildren.forEach((c) => {
      clearPermanentTombstone(c.collection, c.documentId, uid);
    });
  }

  const nextItems = items.map((r) =>
    r.recordId === recordId
      ? {
          ...r,
          deletionStatus: 'restored' as RecycleBinDeletionStatus,
          restoredAt: now,
          updatedAt: now,
        }
      : r
  );
  writeRecycleBinArray(nextItems, uid);

  if (isAuthUid) {
    const restoreOpId = generateOperationId('restore');
    offlineRoomDb.enqueueSyncOperation({
      operationId: restoreOpId,
      ownerUid: uid,
      recordId: restoredId,
      moduleName: target.originalCollection,
      operationType: 'RESTORE',
      version: Math.max(2, Number(target.originalData?._version || 1) + 1),
      deletionGeneration: offlineRoomDb.getDeletionGeneration(uid),
      payloadSnapshot: {
        ...target.originalData,
        id: restoredId,
        recordId: restoredId,
        ownerUid: uid,
        deleted: false,
        deletionStatus: 'restored',
        restoredAt: now,
      },
    });
    syncEngine.enqueuePendingSync(uid, {
      id: recordId,
      action: 'delete',
      collection: 'recycle_bin',
      data: {
        id: recordId,
        recordId,
        ownerUid: uid,
        originalCollection: target.originalCollection,
        originalDocumentId: target.originalDocumentId,
        deletionStatus: 'restored',
        restoredAt: now,
        operationId: restoreOpId,
        deleted: true,
        updatedAt: now,
      },
      updatedAt: now,
    });
    void securityAuditLogger.record(
      uid,
      'RECYCLE_BIN_RESTORED',
      `Restored ${target.originalSubType}/${restoredId} from Recycle Bin.`,
      'info'
    );
    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
      void syncEngine.flushPendingQueue(uid);
    }
  }

  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('ghaule_bills_updated'));
  }
  syncEngine.notifyDataUpdate(updateCategory);
  emitRecycleBinUpdated({ type: 'restored', recordId, originalSubType: subType });

  return {
    ok: true,
    restoredId,
    restoredItem: {
      ...target,
      deletionStatus: 'restored',
      restoredAt: now,
      updatedAt: now,
    },
  };
}

/**
 * Permanently deletes a Recycle Bin record:
 * - Creates local + cloud anti-resurrection tombstone
 * - Deletes ONLY exclusively owned Firebase Storage attachments (preserving shared files)
 * - Records non-sensitive security audit entry
 */
export async function deleteForeverFromRecycleBin(
  recordId: string,
  options?: { uid?: string; expired?: boolean }
): Promise<PermanentDeleteResult> {
  const uid = getActiveRecycleOwnerUid(options?.uid);
  const now = Date.now();
  const items = readRecycleBinArray(uid);
  const target = items.find((r) => r.recordId === recordId);

  if (!target) {
    return {
      ok: false,
      recordId,
      deletedStoragePaths: [],
      preservedSharedPaths: [],
      failedStoragePaths: [],
      storageCleanupPending: false,
    };
  }

  if (uid && !uid.startsWith('guest_') && target.ownerUid && target.ownerUid !== uid) {
    throw new Error('Permission denied: cannot permanently delete another user’s record.');
  }

  const isAuthUid = Boolean(uid && !uid.startsWith('guest_'));
  const candidatePaths = isAuthUid
    ? Array.from(
        new Set([
          ...(target.attachmentReferences || []),
          ...collectStoragePathsFromPayload(target.originalData, uid),
          ...collectStoragePathsFromPayload(target.cascadeChildren, uid),
        ])
      )
    : [];

  const deletedStoragePaths: string[] = [];
  const preservedSharedPaths: string[] = [];
  const failedStoragePaths: string[] = [];

  if (isAuthUid && candidatePaths.length > 0) {
    const stillReferenced = collectAllRemainingReferencedPaths(uid, recordId);
    for (const path of candidatePaths) {
      const norm = normalizeUserStoragePath(path, uid);
      if (!norm) continue;
      if (stillReferenced.has(norm)) {
        preservedSharedPaths.push(norm);
        continue;
      }
      try {
        await deleteFirebaseStoragePath(norm);
        deletedStoragePaths.push(norm);
      } catch {
        failedStoragePaths.push(norm);
      }
    }
  }

  const finalStatus: 'permanently_deleted' | 'expired' = options?.expired
    ? 'expired'
    : 'permanently_deleted';
  const permDeleteOpId = generateOperationId('perm_del');
  const nextDeletionGen = isAuthUid ? offlineRoomDb.incrementDeletionGeneration(uid) : 0;

  // Record anti-resurrection tombstones for primary record and cascade children
  recordPermanentTombstone(
    {
      originalCollection: target.originalCollection,
      originalDocumentId: target.originalDocumentId,
      originalSubType: target.originalSubType,
      deletionStatus: finalStatus,
      updatedAt: now,
      recycleRecordId: recordId,
    },
    uid
  );
  if (isAuthUid) {
    offlineRoomDb.upsertTombstone({
      recordId: target.originalDocumentId,
      ownerUid: uid,
      moduleName: target.originalCollection,
      originalCollection: target.originalCollection,
      originalDocumentId: target.originalDocumentId,
      deletionGeneration: nextDeletionGen,
      deletedAt: now,
      operationId: permDeleteOpId,
      storagePathsDeleted: deletedStoragePaths,
      serverConfirmed: false,
    });
    offlineRoomDb.purgeVersionHistoryForRecord(uid, target.originalDocumentId);
    offlineRoomDb.enqueueSyncOperation({
      operationId: permDeleteOpId,
      ownerUid: uid,
      recordId: target.originalDocumentId,
      moduleName: target.originalCollection,
      operationType: 'PERMANENT_DELETE',
      version: Math.max(1, Number(target.originalData?._version || 1) + 1),
      deletionGeneration: nextDeletionGen,
      payloadSnapshot: {
        id: target.originalDocumentId,
        recordId: target.originalDocumentId,
        recycleRecordId: recordId,
        ownerUid: uid,
        originalCollection: target.originalCollection,
        originalSubType: target.originalSubType,
        deleted: true,
        permanentlyDeleted: true,
        expired: Boolean(options?.expired),
        deletionStatus: finalStatus,
        deletionGeneration: nextDeletionGen,
        operationId: permDeleteOpId,
        deletedStoragePaths,
        failedStoragePaths,
        updatedAt: now,
      },
    });
  }
  if (target.cascadeChildren) {
    target.cascadeChildren.forEach((c) => {
      recordPermanentTombstone(
        {
          originalCollection: c.collection,
          originalDocumentId: c.documentId,
          originalSubType: c.subType,
          deletionStatus: finalStatus,
          updatedAt: now,
          recycleRecordId: recordId,
        },
        uid
      );
      if (isAuthUid && c.documentId) {
        const childOpId = generateOperationId('perm_del');
        offlineRoomDb.upsertTombstone({
          recordId: c.documentId,
          ownerUid: uid,
          moduleName: c.collection,
          originalCollection: c.collection,
          originalDocumentId: c.documentId,
          deletionGeneration: nextDeletionGen,
          deletedAt: now,
          operationId: childOpId,
          serverConfirmed: false,
        });
        offlineRoomDb.purgeVersionHistoryForRecord(uid, c.documentId);
        offlineRoomDb.enqueueSyncOperation({
          operationId: childOpId,
          ownerUid: uid,
          recordId: c.documentId,
          moduleName: c.collection,
          operationType: 'PERMANENT_DELETE',
          deletionGeneration: nextDeletionGen,
          payloadSnapshot: {
            id: c.documentId,
            recordId: c.documentId,
            recycleRecordId: recordId,
            ownerUid: uid,
            deleted: true,
            permanentlyDeleted: true,
            deletionStatus: finalStatus,
            deletionGeneration: nextDeletionGen,
            operationId: childOpId,
            updatedAt: now,
          },
        });
      }
    });
  }

  // Strip private originalData from local Recycle Bin and store minimal tombstone marker
  const nextItems = items.filter((r) => r.recordId !== recordId);
  writeRecycleBinArray(nextItems, uid);

  // Defensive cleanup: guarantee the permanently deleted ID does not linger in active local arrays
  if (typeof localStorage !== 'undefined') {
    const arrayMeta = getArrayStorageKeyForSubType(target.originalSubType);
    if (arrayMeta && target.originalSubType !== 'byaj_payment') {
      const prefix = getStoragePrefixForUid(uid);
      const lsSuffix =
        target.originalSubType === 'jaap_session' && target.originalData?.mode === 'radhe_radhe'
          ? 'radhe_radhe_jaap_sessions_v1'
          : arrayMeta.lsSuffix;
      try {
        const raw = localStorage.getItem(`${prefix}${lsSuffix}`);
        if (raw) {
          const arr = JSON.parse(raw);
          if (Array.isArray(arr) && arr.some((it: any) => it?.id === target.originalDocumentId)) {
            localStorage.setItem(
              `${prefix}${lsSuffix}`,
              JSON.stringify(arr.filter((it: any) => it?.id !== target.originalDocumentId))
            );
            syncEngine.notifyDataUpdate(arrayMeta.updateCat);
          }
        }
      } catch {}
    }
  }

  const storageCleanupPending = failedStoragePaths.length > 0;
  if (isAuthUid && failedStoragePaths.length > 0) {
    const existingRetry = getPendingStorageCleanupPaths(uid);
    writePendingStorageCleanupPaths([...existingRetry, ...failedStoragePaths], uid);
  }
  if (isAuthUid) {
    syncEngine.enqueuePendingSync(uid, {
      id: recordId,
      action: 'delete',
      collection: 'recycle_bin',
      data: {
        id: recordId,
        recordId,
        ownerUid: uid,
        originalCollection: target.originalCollection,
        originalDocumentId: target.originalDocumentId,
        deletionStatus: finalStatus,
        permanentlyDeletedAt: now,
        storageCleanupPending,
        failedStoragePaths,
        deleted: true,
        updatedAt: now,
      },
      updatedAt: now,
    });

    // Ensure underlying cloud document(s) are also permanently deleted from Firebase
    const subType = target.originalSubType || '';
    if (subType === 'byaj_payment') {
      // Parent byaj_ledger document was already updated on soft delete; never delete the whole loan document
    } else if (subType.startsWith('pasal_') || target.originalCollection === 'hamroPasal') {
      const entityType = subType.startsWith('pasal_') ? subType.slice('pasal_'.length) : '';
      const shopId = String(
        target.originalData?.shopId || target.originalData?.__pasalShopId || ''
      );
      const pasalIds = new Set<string>([target.originalDocumentId]);
      if (entityType) {
        pasalIds.add(`${entityType}_${target.originalDocumentId}`);
        if (shopId && entityType !== 'shop') {
          pasalIds.add(`${entityType}_${shopId}_${target.originalDocumentId}`);
        }
      }
      for (const child of target.cascadeChildren || []) {
        if (child.collection === 'hamroPasal' || (child.subType || '').startsWith('pasal_')) {
          const cEntity = (child.subType || '').replace(/^pasal_/, '');
          const cShopId = String(child.data?.shopId || shopId || '');
          pasalIds.add(child.documentId);
          if (cEntity) {
            pasalIds.add(`${cEntity}_${child.documentId}`);
            if (cShopId && cEntity !== 'shop') {
              pasalIds.add(`${cEntity}_${cShopId}_${child.documentId}`);
            }
          }
        }
      }
      for (const pid of pasalIds) {
        syncEngine.enqueuePendingSync(uid, {
          id: pid,
          action: 'delete',
          collection: 'hamroPasal',
          data: {
            id: pid,
            ownerUid: uid,
            deleted: true,
            permanentlyDeleted: true,
            updatedAt: now,
          },
          updatedAt: now,
        });
      }
    } else if (
      subType.startsWith('milk_') ||
      subType.startsWith('bank_') ||
      target.originalCollection === 'milkManagement' ||
      target.originalCollection === 'bankInvestment'
    ) {
      // Milk Management and Bank & Investment store consolidated account bundles;
      // soft delete already removed the item and updated the cloud bundle.
    } else {
      const arrayMeta = getArrayStorageKeyForSubType(subType);
      const cloudModules = new Set<string>();
      if (arrayMeta?.cloudModule) cloudModules.add(arrayMeta.cloudModule);
      if (
        target.originalCollection &&
        target.originalCollection !== 'recycle_bin' &&
        target.originalCollection !== 'milkManagement' &&
        target.originalCollection !== 'bankInvestment'
      ) {
        cloudModules.add(target.originalCollection);
      }
      for (const mod of cloudModules) {
        syncEngine.enqueuePendingSync(uid, {
          id: target.originalDocumentId,
          action: 'delete',
          collection: mod as any,
          data: {
            id: target.originalDocumentId,
            ownerUid: uid,
            deleted: true,
            permanentlyDeleted: true,
            updatedAt: now,
          },
          updatedAt: now,
        });
      }
      for (const child of target.cascadeChildren || []) {
        if (
          child.collection &&
          child.collection !== 'recycle_bin' &&
          child.collection !== 'milkManagement' &&
          child.collection !== 'bankInvestment' &&
          child.documentId
        ) {
          syncEngine.enqueuePendingSync(uid, {
            id: child.documentId,
            action: 'delete',
            collection: child.collection as any,
            data: {
              id: child.documentId,
              ownerUid: uid,
              deleted: true,
              permanentlyDeleted: true,
              updatedAt: now,
            },
            updatedAt: now,
          });
        }
      }
    }

    void securityAuditLogger.record(
      uid,
      options?.expired ? 'RECYCLE_BIN_EXPIRED_PURGE' : 'RECYCLE_BIN_PERMANENT_DELETE',
      `${options?.expired ? 'Expired' : 'Permanently deleted'} ${target.originalSubType}/${target.originalDocumentId} (${deletedStoragePaths.length} files deleted, ${preservedSharedPaths.length} shared kept).`,
      'warning'
    );

    if (
      !(globalThis as any).__GHAULE_OFFLINE_TEST__ &&
      (typeof navigator === 'undefined' || navigator.onLine !== false)
    ) {
      try {
        await syncEngine.flushPendingQueue(uid);
        const stillPendingDelete = offlineRoomDb
          .getSyncQueue(uid)
          .some(
            (op) =>
              op.operationType === 'PERMANENT_DELETE' &&
              (op.recordId === target.originalDocumentId || op.recordId === recordId) &&
              op.status !== 'completed' &&
              op.status !== 'cancelled'
          );
        if (!stillPendingDelete && failedStoragePaths.length === 0) {
          offlineRoomDb.upsertTombstone({
            recordId: target.originalDocumentId,
            ownerUid: uid,
            moduleName: target.originalCollection,
            originalCollection: target.originalCollection,
            originalDocumentId: target.originalDocumentId,
            deletionGeneration: nextDeletionGen,
            deletedAt: now,
            operationId: permDeleteOpId,
            storagePathsDeleted: deletedStoragePaths,
            serverConfirmed: true,
          });
          invalidateAllClientStorageCaches(uid);
          void notifyBackendStorageCacheInvalidation();
        }
      } catch {
        // Offline / transient network errors stay durably queued in offlineRoomDb for retry
      }
    }
  }

  emitRecycleBinUpdated({ type: 'permanent_delete', recordId });
  return {
    ok: true,
    recordId,
    deletedStoragePaths,
    preservedSharedPaths,
    failedStoragePaths,
    storageCleanupPending,
  };
}

/**
 * Empties all active items currently in the user's Recycle Bin permanently.
 */
export async function emptyRecycleBinForever(uid?: string): Promise<number> {
  const active = getRecycleBinItems({ uid });
  let count = 0;
  for (const item of active) {
    const res = await deleteForeverFromRecycleBin(item.recordId, { uid });
    if (res.ok) count += 1;
  }
  return count;
}

/**
 * Applies incoming cloud Recycle Bin snapshots / server-verified retention deadlines
 * or remote permanent delete / restore transitions during multi-device sync.
 */
export function applyRemoteRecycleBinEnvelope(
  uid: string,
  recordId: string,
  d: any,
  isDelete: boolean
): void {
  if (!uid || uid.startsWith('guest_')) return;
  if (d?.ownerUid && d.ownerUid !== uid) return;

  const items = readRecycleBinArray(uid);
  const status: RecycleBinDeletionStatus =
    d?.deletionStatus || (isDelete ? 'permanently_deleted' : 'active');
  const existingIdx = items.findIndex((r) => r.recordId === recordId);
  const existing = existingIdx >= 0 ? items[existingIdx] : null;

  if (status === 'permanently_deleted' || status === 'expired') {
    const targetCol = d?.originalCollection ? String(d.originalCollection) : existing?.originalCollection;
    const targetDocId = d?.originalDocumentId ? String(d.originalDocumentId) : existing?.originalDocumentId;
    const targetSubType = d?.originalSubType || existing?.originalSubType;
    const updatedAt = Number(d?.updatedAt || Date.now());
    const remoteGen = Number(d?.deletionGeneration || offlineRoomDb.getDeletionGeneration(uid) || 0);
    if (remoteGen > offlineRoomDb.getDeletionGeneration(uid)) {
      offlineRoomDb.setDeletionGeneration(uid, remoteGen);
    }
    if (targetCol && targetDocId) {
      recordPermanentTombstone(
        {
          originalCollection: targetCol,
          originalDocumentId: targetDocId,
          originalSubType: targetSubType,
          deletionStatus: status,
          updatedAt,
          recycleRecordId: recordId,
        },
        uid
      );
      offlineRoomDb.upsertTombstone({
        recordId: targetDocId,
        ownerUid: uid,
        moduleName: targetCol,
        originalCollection: targetCol,
        originalDocumentId: targetDocId,
        deletionGeneration: remoteGen,
        deletedAt: updatedAt,
        operationId: String(d?.operationId || `remote_${recordId}`),
        serverConfirmed: true,
      });
      offlineRoomDb.purgeVersionHistoryForRecord(uid, targetDocId);
    }
    if (existingIdx >= 0) {
      writeRecycleBinArray(items.filter((r) => r.recordId !== recordId), uid);
      emitRecycleBinUpdated({ type: 'remote_purge', recordId });
    }
    return;
  }

  if (status === 'restored') {
    if (d?.originalCollection && d?.originalDocumentId) {
      clearPermanentTombstone(String(d.originalCollection), String(d.originalDocumentId), uid);
    }
    if (existingIdx >= 0) {
      const next = [...items];
      next[existingIdx] = {
        ...next[existingIdx],
        deletionStatus: 'restored',
        restoredAt: Number(d?.restoredAt || Date.now()),
        updatedAt: Number(d?.updatedAt || Date.now()),
      };
      writeRecycleBinArray(next, uid);
      emitRecycleBinUpdated({ type: 'remote_restore', recordId });
    }
    return;
  }

  if (isDelete) {
    // Firestore document deletion (`change.type === 'removed'`):
    // Remove from local Recycle Bin immediately without creating a false restore or blocking a concurrent restore.
    if (existingIdx >= 0) {
      writeRecycleBinArray(items.filter((r) => r.recordId !== recordId), uid);
      emitRecycleBinUpdated({ type: 'remote_purge', recordId });
    }
    return;
  }

  if (!d || typeof d !== 'object' || !d.originalCollection || !d.originalDocumentId) return;

  const parseTimestampMs = (val: any): number => {
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) return val;
    if (val && typeof val.toMillis === 'function') return Number(val.toMillis()) || 0;
    if (val && typeof val.seconds === 'number') return val.seconds * 1000;
    return 0;
  };

  const serverDelMs = parseTimestampMs(d.serverDeletedAt);
  const serverExpMs = parseTimestampMs(d.serverExpiresAt) || Number(d.expiresAtMs || 0);
  const isServerVerified = Boolean(
    d.serverVerified ||
      d.retentionSource === 'firebase_server_timestamp' ||
      (serverDelMs > 0 && serverExpMs > 0)
  );
  const resolvedDeletedAt = serverDelMs || parseTimestampMs(d.deletedAt) || Date.now();
  const resolvedExpiresAt = serverExpMs || parseTimestampMs(d.expiresAt) || resolvedDeletedAt + RECYCLE_BIN_RETENTION_MS;

  const incoming: RecycleBinItem = {
    recordId,
    ownerUid: uid,
    originalCollection: String(d.originalCollection),
    originalDocumentId: String(d.originalDocumentId),
    originalSubType: String(d.originalSubType || d.originalCollection),
    recordName: String(d.recordName || d.originalDocumentId),
    recordType: String(d.recordType || d.originalSubType || 'Record'),
    originalModule: String(d.originalModule || d.originalCollection),
    deletedAt: resolvedDeletedAt,
    expiresAt: resolvedExpiresAt,
    retentionSource: isServerVerified ? 'firebase_server_timestamp' : 'local_pending',
    serverVerified: isServerVerified,
    deletedBy: String(d.deletedBy || uid),
    deletionStatus: 'active',
    syncState: 'SYNCED',
    originalData: d.originalData ?? {},
    ...(Array.isArray(d.cascadeChildren) ? { cascadeChildren: d.cascadeChildren } : {}),
    attachmentReferences: Array.isArray(d.attachmentReferences) ? d.attachmentReferences : [],
    updatedAt: Number(d.updatedAt || resolvedDeletedAt || Date.now()),
  };

  if (existingIdx >= 0) {
    const prev = items[existingIdx];
    const next = [...items];
    next[existingIdx] =
      incoming.serverVerified || incoming.updatedAt >= prev.updatedAt
        ? { ...prev, ...incoming, serverVerified: incoming.serverVerified || prev.serverVerified }
        : prev;
    writeRecycleBinArray(next, uid);
  } else {
    writeRecycleBinArray([incoming, ...items], uid);
  }

  // Multi-device delete convergence: ensure the soft-deleted item is hidden from local active arrays
  // unless locally modified/restored more recently.
  if (typeof localStorage !== 'undefined') {
    const arrayMeta = getArrayStorageKeyForSubType(incoming.originalSubType);
    if (arrayMeta && incoming.originalSubType !== 'byaj_payment') {
      const prefix = getStoragePrefixForUid(uid);
      const suffixes =
        incoming.originalSubType === 'jaap_session'
          ? ['ram_naam_jaap_sessions_v1', 'radhe_radhe_jaap_sessions_v1']
          : [arrayMeta.lsSuffix];
      for (const sfx of suffixes) {
        try {
          const raw = localStorage.getItem(`${prefix}${sfx}`);
          if (!raw) continue;
          const list = JSON.parse(raw);
          if (!Array.isArray(list)) continue;
          const found = list.find((it: any) => it?.id === incoming.originalDocumentId);
          if (found) {
            const localTs = Number(found.updatedAt || found.timestamp || 0);
            if (localTs <= incoming.deletedAt && !offlineRoomDb.hasUnsyncedLocalRecord(uid, arrayMeta.cloudModule, incoming.originalDocumentId)) {
              const filtered = list.filter((it: any) => it?.id !== incoming.originalDocumentId);
              localStorage.setItem(`${prefix}${sfx}`, JSON.stringify(filtered));
              syncEngine.notifyDataUpdate(arrayMeta.updateCat);
            }
          }
        } catch {}
      }
    }
  }

  emitRecycleBinUpdated({ type: 'remote_sync', recordId });
}

/**
 * Purges expired records when evaluated against a trusted server timestamp (`serverNowMs`).
 */
export async function purgeExpiredRecycleBinWithServerTime(
  serverNowMs: number,
  uid?: string
): Promise<number> {
  const active = getRecycleBinItems({ uid });
  let purged = 0;
  for (const item of active) {
    if (serverNowMs >= Number(item.expiresAt || 0)) {
      const res = await deleteForeverFromRecycleBin(item.recordId, { uid, expired: true });
      if (res.ok) purged += 1;
    }
  }
  return purged;
}

const autoPurgeInFlight = new Map<string, Promise<number>>();

/**
 * Concurrency-safe automatic 30-day Recycle Bin expiry purge.
 * Invoked automatically on app launch, account activation, foreground resume,
 * sync heartbeat, and Recycle Bin view mount.
 */
export async function autoPurgeExpiredRecycleBin(
  uid?: string,
  nowMs = Date.now()
): Promise<number> {
  const targetUid = getActiveRecycleOwnerUid(uid);
  const existing = autoPurgeInFlight.get(targetUid);
  if (existing) return existing;

  const task = (async () => {
    try {
      return await purgeExpiredRecycleBinWithServerTime(nowMs, targetUid);
    } catch {
      return 0;
    } finally {
      autoPurgeInFlight.delete(targetUid);
    }
  })();

  autoPurgeInFlight.set(targetUid, task);
  return task;
}

/**
 * Sanitizes a restored backup dump against:
 * 1. Existing + backup permanent-delete / expired tombstones (never resurrect permanently deleted items)
 * 2. Expired Recycle Bin items (any active item with `expiresAt <= nowMs` is converted into an expired tombstone)
 * 3. Cross-UID records (any record with a foreign `ownerUid` is dropped)
 */
export function filterBackupAgainstTombstonesAndExpiry(
  uid: string,
  storageDump: Record<string, string>,
  roomRecords: any[] = [],
  nowMs = Date.now()
): {
  sanitizedStorageDump: Record<string, string>;
  sanitizedRoomRecords: any[];
  mergedTombstones: Record<string, RecycleBinTombstoneEntry>;
  expiredFilteredCount: number;
  tombstoneBlockedCount: number;
} {
  const prefix = getStoragePrefixForUid(uid);
  const existingTombstones = readRecycleTombstones(uid);
  const mergedTombstones: Record<string, RecycleBinTombstoneEntry> = { ...existingTombstones };

  // 1. Merge tombstones from backup (permanent deletion is monotonic — once permanently deleted/expired, stays deleted)
  const backupTombstoneKey = `${prefix}${RECYCLE_TOMBSTONE_SUFFIX}`;
  if (storageDump[backupTombstoneKey]) {
    try {
      const parsed = JSON.parse(storageDump[backupTombstoneKey]);
      if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed)) {
          const entry = v as RecycleBinTombstoneEntry;
          if (entry && entry.originalCollection && entry.originalDocumentId) {
            const prev = mergedTombstones[k];
            if (!prev || Number(entry.updatedAt || 0) >= Number(prev.updatedAt || 0)) {
              mergedTombstones[k] = entry;
            }
          }
        }
      }
    } catch {}
  }

  let expiredFilteredCount = 0;
  let tombstoneBlockedCount = 0;

  const isTombstonedId = (id: string, collectionHint?: string): boolean => {
    if (!id) return false;
    if (collectionHint && mergedTombstones[makeTombstoneKey(collectionHint, id)]) return true;
    return Object.values(mergedTombstones).some(
      (t) =>
        t.originalDocumentId === id &&
        (!collectionHint || t.originalCollection === collectionHint || t.originalSubType === collectionHint)
    );
  };

  // 2. Sanitize Recycle Bin entries in backup: enforce UID, drop expired (recording tombstones), drop already-tombstoned
  const sanitizedStorageDump: Record<string, string> = {};
  const backupRecycleKey = `${prefix}${RECYCLE_BIN_SUFFIX}`;
  const activeRecycleDocIds = new Set<string>();

  if (storageDump[backupRecycleKey]) {
    try {
      const parsed = JSON.parse(storageDump[backupRecycleKey]);
      if (Array.isArray(parsed)) {
        const kept: RecycleBinItem[] = [];
        for (const it of parsed) {
          if (!it || !it.recordId) continue;
          if (it.ownerUid && it.ownerUid !== uid) continue;
          if (isTombstonedId(it.originalDocumentId, it.originalCollection)) {
            tombstoneBlockedCount += 1;
            continue;
          }
          const expMs = Number(it.expiresAt || Number(it.deletedAt || nowMs) + RECYCLE_BIN_RETENTION_MS);
          if (it.deletionStatus === 'expired' || it.deletionStatus === 'permanently_deleted' || nowMs >= expMs) {
            expiredFilteredCount += 1;
            const tKey = makeTombstoneKey(it.originalCollection, it.originalDocumentId);
            mergedTombstones[tKey] = {
              key: tKey,
              originalCollection: it.originalCollection,
              originalDocumentId: it.originalDocumentId,
              originalSubType: it.originalSubType,
              deletionStatus: it.deletionStatus === 'permanently_deleted' ? 'permanently_deleted' : 'expired',
              updatedAt: nowMs,
              recycleRecordId: it.recordId,
            };
            continue;
          }
          if (it.deletionStatus === 'active') {
            activeRecycleDocIds.add(String(it.originalDocumentId));
            kept.push({ ...it, ownerUid: uid });
          }
        }
        sanitizedStorageDump[backupRecycleKey] = JSON.stringify(kept);
      }
    } catch {}
  }

  // Always preserve merged tombstones so backup restore never wipes permanent delete history
  sanitizedStorageDump[backupTombstoneKey] = JSON.stringify(mergedTombstones);

  const arraySuffixCollectionHints: Record<string, string> = {
    notes: 'notes',
    calc_history: 'history',
    customers: 'savedRecords',
    milk_diary: 'savedRecords',
    byaj_ledger: 'savedRecords',
    khet_jotai_records: 'savedRecords',
    car_booking_records: 'savedRecords',
    universal_bills_v2: 'savedRecords',
    app_reminders: 'savedRecords',
    ram_naam_jaap_sessions_v1: 'ramNaamJaap',
    radhe_radhe_jaap_sessions_v1: 'ramNaamJaap',
  };

  // 3. Filter active module arrays & bank/milk/pasal collections against tombstones & active Recycle Bin
  for (const [key, rawVal] of Object.entries(storageDump)) {
    if (key === backupRecycleKey || key === backupTombstoneKey) continue;
    if (typeof rawVal !== 'string') continue;

    const suffix = key.startsWith(prefix) ? key.slice(prefix.length) : '';
    const hint = arraySuffixCollectionHints[suffix];

    if (hint) {
      try {
        const arr = JSON.parse(rawVal);
        if (Array.isArray(arr)) {
          const filtered = arr.filter((item: any) => {
            if (!item || !item.id) return false;
            if (item.ownerUid && item.ownerUid !== uid) return false;
            if (isTombstonedId(String(item.id), hint) || activeRecycleDocIds.has(String(item.id))) {
              tombstoneBlockedCount += 1;
              return false;
            }
            return true;
          });
          sanitizedStorageDump[key] = JSON.stringify(filtered);
          continue;
        }
      } catch {}
    } else if (suffix === 'bank_investment_db_v2' || suffix === 'bank_investment_db_v1') {
      try {
        const dbObj = JSON.parse(rawVal);
        if (dbObj && typeof dbObj === 'object') {
          const listFields = [
            'savedCalculations',
            'loans',
            'sips',
            'mutualFunds',
            'calendarEvents',
            'creditCards',
            'creditCardBills',
            'insurancePolicies',
            'bankAccounts',
            'bankTransactions',
            'budgetCategories',
            'incomeExpenses',
            'savingsGoals',
            'recurringPayments',
          ];
          for (const field of listFields) {
            if (Array.isArray(dbObj[field])) {
              dbObj[field] = dbObj[field].filter((item: any) => {
                if (!item?.id) return true;
                if (isTombstonedId(String(item.id), 'bankInvestment') || activeRecycleDocIds.has(String(item.id))) {
                  tombstoneBlockedCount += 1;
                  return false;
                }
                return true;
              });
            }
          }
          sanitizedStorageDump[key] = JSON.stringify(dbObj);
          continue;
        }
      } catch {}
    } else if (key.includes('hamro_pasal_') || key.includes('ghaule_milk_')) {
      try {
        const parsed = JSON.parse(rawVal);
        if (Array.isArray(parsed)) {
          const colHint = key.includes('hamro_pasal_') ? 'hamroPasal' : 'milkManagement';
          const filtered = parsed.filter((item: any) => {
            if (!item || typeof item !== 'object' || !item.id) return true;
            if (item.ownerUid && item.ownerUid !== uid) return false;
            if (isTombstonedId(String(item.id), colHint) || activeRecycleDocIds.has(String(item.id))) {
              tombstoneBlockedCount += 1;
              return false;
            }
            return true;
          });
          sanitizedStorageDump[key] = JSON.stringify(filtered);
          continue;
        }
      } catch {}
    }

    sanitizedStorageDump[key] = rawVal;
  }

  // 4. Filter Room records against tombstones & expired Recycle Bin items
  const sanitizedRoomRecords = (Array.isArray(roomRecords) ? roomRecords : []).filter((rec) => {
    if (!rec || rec.ownerUid !== uid || !rec.recordId || !rec.module) return false;
    if (rec.module === 'recycle_bin') {
      const p = rec.payload || {};
      const expMs = Number(p.expiresAt || Number(p.deletedAt || nowMs) + RECYCLE_BIN_RETENTION_MS);
      if (p.deletionStatus === 'active' && nowMs >= expMs) {
        return false;
      }
      if (p.originalDocumentId && isTombstonedId(String(p.originalDocumentId), String(p.originalCollection || ''))) {
        return false;
      }
      return true;
    }
    if (rec.action !== 'delete' && (isTombstonedId(String(rec.recordId), String(rec.module)) || activeRecycleDocIds.has(String(rec.recordId)))) {
      tombstoneBlockedCount += 1;
      return false;
    }
    return true;
  });

  return {
    sanitizedStorageDump,
    sanitizedRoomRecords,
    mergedTombstones,
    expiredFilteredCount,
    tombstoneBlockedCount,
  };
}

export const recycleBinEngine = {
  RETENTION_DAYS: RECYCLE_BIN_RETENTION_DAYS,
  RETENTION_MS: RECYCLE_BIN_RETENTION_MS,
  getItems: getRecycleBinItems,
  moveToRecycleBin,
  restore: restoreFromRecycleBin,
  deleteForever: deleteForeverFromRecycleBin,
  emptyAll: emptyRecycleBinForever,
  getRemainingRetentionInfo,
  isPermanentlyDeletedTombstone,
  isRecordActiveInRecycleBin,
  applyRemoteEnvelope: applyRemoteRecycleBinEnvelope,
  purgeExpiredWithServerTime: purgeExpiredRecycleBinWithServerTime,
  autoPurgeExpired: autoPurgeExpiredRecycleBin,
  getPendingStorageCleanupPaths,
  retryPendingStorageCleanup,
  filterBackupAgainstTombstonesAndExpiry,
  subscribe: subscribeRecycleBin,
  readTombstones: readRecycleTombstones,
};
