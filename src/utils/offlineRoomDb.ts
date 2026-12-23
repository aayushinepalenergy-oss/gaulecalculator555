/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * OFFLINE-FIRST LOCAL ROOM MIRROR & RECORD STATE STORE (IndexedDB + localStorage + Android Room Bridge)
 *
 * Guarantees:
 * 1. Every local write is immediately persisted locally & marked PENDING_UPLOAD (never requires internet).
 * 2. Deterministic primary key `${ownerUid}:${module}:${recordId}` guarantees zero duplicate records.
 * 3. Strict UID-based account isolation: User A's records stay strictly under User A's UID even after logout/switching.
 * 4. Pending/Failed records are never deleted before confirmed cloud synchronization.
 */

import { BackupStatusLabel, OfflineStatusLabel, SyncModuleName, SyncRecordState } from '../types';
import {
  coerceFiniteTimestamp,
  coercePositiveVersion,
  normalizeSyncModuleName,
  sanitizeForFirestore,
} from '../firebase/firestoreSanitizer';

export interface OfflineRoomRecord {
  localKey: string; // `${ownerUid}:${module}:${recordId}`
  ownerUid: string;
  module: SyncModuleName | string;
  recordId: string;
  collectionPath: string;
  action: 'set' | 'delete';
  payload: any;
  version: number;
  deleted: boolean;
  syncState: SyncRecordState;
  retryCount: number;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
  syncedAt: number | null;
}

const DB_NAME = 'gaule_offline_room_db_v1';
const DB_VERSION = 2;
const STORE_NAME = 'offline_sync_records';
const LS_MIRROR_PREFIX = 'ghaule_room_records_v1_';

const memoryMirror = new Map<string, Map<string, OfflineRoomRecord>>();

export function isPendingLikeState(state: SyncRecordState | string | undefined): boolean {
  return state === 'PENDING_UPLOAD' || state === 'PENDING' || state === 'LOCAL_SAVED';
}

export function isUnsyncedState(state: SyncRecordState | string | undefined): boolean {
  return isPendingLikeState(state) || state === 'FAILED' || state === 'SYNCING';
}

export function computeOfflineStatusLabel(
  isOnline: boolean,
  counts: { pending: number; syncing: number; synced: number; failed: number; total: number },
  requiresDriveAuth?: boolean
): OfflineStatusLabel {
  if (!isOnline) {
    return counts.pending + counts.failed > 0 ? 'Waiting for Internet' : 'Saved Offline';
  }
  if (counts.syncing > 0) return 'Syncing';
  if (counts.failed > 0) return 'Sync Failed';
  if (counts.pending > 0 || requiresDriveAuth) return 'Pending Sync';
  return 'Synced Successfully';
}

export function computeBackupStatusLabel(
  counts: { pending: number; failed: number },
  lastBackupAt?: number | null,
  latestUnsyncedAt?: number | null
): BackupStatusLabel {
  const unsyncedCount = (counts?.pending || 0) + (counts?.failed || 0);
  if (unsyncedCount <= 0) {
    return 'Backup Available';
  }
  if (!lastBackupAt || (latestUnsyncedAt && lastBackupAt < latestUnsyncedAt)) {
    return 'Backup Required';
  }
  return 'Backup Available';
}

declare global {
  interface Window {
    AndroidSync?: {
      saveRecordOffline?: (
        uid: string,
        module: string,
        recordId: string,
        collectionPath: string,
        action: string,
        payloadJson: string,
        updatedAt: number
      ) => boolean;
      markRecordSynced?: (uid: string, module: string, recordId: string, syncedAt: number) => void;
      getSyncStatusJson?: (uid: string) => string;
      getPendingRecordsJson?: (uid: string) => string;
      getAllRecordsJson?: (uid: string) => string;
      triggerImmediateSync?: (uid: string) => boolean;
      notifyUserChanged?: (uid: string) => void;
      cancelSyncWork?: () => void;
      purgeUserLocalData?: (uid: string) => boolean;
      setDriveAuthSession?: (uid: string, driveEmail: string, accessToken: string, expiresAtMs: number) => boolean;
      clearDriveAuthSession?: (uid: string) => void;
      hasVaultKey?: (uid: string) => boolean;
      ensureVaultKeyCode?: (uid: string) => string;
      setRecoveryPassphrase?: (uid: string, passphrase: string) => string;
      unlockWithRecoveryPassphrase?: (uid: string, passphrase: string, wrappedBundleJson: string) => boolean;
      getVaultStatusJson?: (uid: string) => string;
      exportRecoveryKeyCode?: (uid: string) => string;
      importRecoveryKeyCode?: (uid: string, code: string) => boolean;
      exportEncryptedPendingBackupJson?: (uid: string) => string;
    };
    onAndroidConnectivityChanged?: (isOnline: boolean) => void;
    onAndroidSyncStateChanged?: (statusJson: any) => void;
  }
}

export function makeRoomLocalKey(ownerUid: string, module: string, recordId: string): string {
  return `${ownerUid}:${module}:${recordId}`;
}

function getLsKey(uid: string): string {
  return `${LS_MIRROR_PREFIX}${uid}`;
}

function normalizeStoredRecord(rec: any): OfflineRoomRecord {
  const action: 'set' | 'delete' = rec?.action === 'delete' ? 'delete' : 'set';
  const now = Date.now();
  const safeUpdatedAt = coerceFiniteTimestamp(rec?.updatedAt, now);
  const safeCreatedAt = coerceFiniteTimestamp(rec?.createdAt, safeUpdatedAt);
  const safeSyncedAt =
    rec?.syncedAt === null || rec?.syncedAt === undefined
      ? null
      : coerceFiniteTimestamp(rec.syncedAt, safeUpdatedAt);
  const safeModule =
    rec?.module === 'profile'
      ? 'profile'
      : normalizeSyncModuleName(rec?.module, String(rec?.recordId || ''), rec?.payload);

  return {
    localKey: String(rec.localKey),
    ownerUid: String(rec.ownerUid),
    module: safeModule,
    recordId: String(rec.recordId),
    collectionPath: String(rec.collectionPath || ''),
    action,
    payload: rec.payload ?? null,
    version: coercePositiveVersion(rec?.version, 1),
    deleted: typeof rec.deleted === 'boolean' ? rec.deleted : action === 'delete',
    syncState: rec.syncState || 'PENDING_UPLOAD',
    retryCount: Number.isFinite(Number(rec?.retryCount)) ? Math.max(0, Number(rec.retryCount)) : 0,
    lastError: rec.lastError || null,
    createdAt: safeCreatedAt,
    updatedAt: safeUpdatedAt,
    syncedAt: safeSyncedAt,
  };
}

function readGuestMapFromStorage(guestUid: string): Map<string, OfflineRoomRecord> {
  if (!guestUid || !guestUid.startsWith('guest_')) return new Map();

  let map = memoryMirror.get(guestUid);
  if (map) return map;

  map = new Map<string, OfflineRoomRecord>();
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(getLsKey(guestUid));
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          parsed.forEach((rawRec: any) => {
            if (rawRec && rawRec.ownerUid === guestUid && rawRec.localKey) {
              const rec = normalizeStoredRecord({ ...rawRec, syncState: 'LOCAL_SAVED' });
              map!.set(rec.localKey, rec);
            }
          });
        }
      }
    }
  } catch {
    // ignore corrupt storage
  }
  memoryMirror.set(guestUid, map);
  return map;
}

function persistGuestMapToStorage(guestUid: string, map: Map<string, OfflineRoomRecord>): void {
  if (!guestUid || !guestUid.startsWith('guest_')) return;
  memoryMirror.set(guestUid, map);
  const all = Array.from(map.values());
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(getLsKey(guestUid), JSON.stringify(all.slice(-350)));
    }
  } catch {
    // ignore localStorage quota overflow
  }
  void persistToIndexedDb(all);
}

function readUidMapFromStorage(uid: string): Map<string, OfflineRoomRecord> {
  if (!uid || uid.startsWith('guest_')) return new Map();

  let map = memoryMirror.get(uid);
  if (map) return map;

  map = new Map<string, OfflineRoomRecord>();
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(getLsKey(uid));
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          parsed.forEach((rawRec: any) => {
            if (rawRec && rawRec.ownerUid === uid && rawRec.localKey) {
              const rec = normalizeStoredRecord(rawRec);
              map!.set(rec.localKey, rec);
            }
          });
        }
      }
    }
  } catch {
    // ignore corrupt storage
  }
  memoryMirror.set(uid, map);
  return map;
}

function persistUidMapToStorage(uid: string, map: Map<string, OfflineRoomRecord>): void {
  if (!uid || uid.startsWith('guest_')) return;
  memoryMirror.set(uid, map);
  const all = Array.from(map.values());
  try {
    if (typeof localStorage !== 'undefined') {
      // Keep synced records trimmed to latest 350 if very large, while ALWAYS preserving 100% of unsynced/failed records
      const unsynced = all.filter((r) => isUnsyncedState(r.syncState));
      const synced = all
        .filter((r) => r.syncState === 'SYNCED')
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
        .slice(0, 350);
      localStorage.setItem(getLsKey(uid), JSON.stringify([...unsynced, ...synced]));
    }
  } catch {
    try {
      if (typeof localStorage !== 'undefined') {
        const unsynced = all.filter((r) => r.syncState !== 'SYNCED');
        localStorage.setItem(getLsKey(uid), JSON.stringify(unsynced));
      }
    } catch {}
  }

  void persistToIndexedDb(all);
}

let idbPromise: Promise<IDBDatabase | null> | null = null;

function openIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (idbPromise) return idbPromise;

  idbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'localKey' });
          store.createIndex('ownerUid', 'ownerUid', { unique: false });
          store.createIndex('owner_state', ['ownerUid', 'syncState'], { unique: false });
          store.createIndex('owner_module', ['ownerUid', 'module'], { unique: false });
          store.createIndex('owner_deleted', ['ownerUid', 'deleted'], { unique: false });
        } else {
          const tx = req.transaction;
          if (tx) {
            const store = tx.objectStore(STORE_NAME);
            if (!store.indexNames.contains('owner_deleted')) {
              store.createIndex('owner_deleted', ['ownerUid', 'deleted'], { unique: false });
            }
          }
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return idbPromise;
}

async function persistToIndexedDb(records: OfflineRoomRecord[]): Promise<void> {
  if (records.length === 0) return;
  const db = await openIdb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    records.forEach((rec) => {
      store.put(rec);
    });
  } catch {
    // ignore IDB transaction failure inside restricted contexts
  }
}

export const offlineRoomDb = {
  /**
   * Immediately save a local mutation into the Room mirror & native Android Room DB
   * with monotonic version increment and mark it PENDING_UPLOAD. Never requires network connectivity.
   */
  upsertLocalPending(params: {
    ownerUid: string;
    module: SyncModuleName | string;
    recordId: string;
    collectionPath: string;
    action: 'set' | 'delete';
    payload: any;
    updatedAt?: number;
    version?: number;
  }): OfflineRoomRecord | null {
    const { ownerUid, recordId, collectionPath, action, payload } = params;
    if (!ownerUid || ownerUid.startsWith('guest_') || !recordId) return null;

    const module = normalizeSyncModuleName(params.module, recordId, payload);
    const now = coerceFiniteTimestamp(params.updatedAt, Date.now());
    const localKey = makeRoomLocalKey(ownerUid, module, recordId);
    const map = readUidMapFromStorage(ownerUid);
    const existing = map.get(localKey);
    const existingVersion = coercePositiveVersion(existing?.version, 1);
    const nextVersion =
      typeof params.version === 'number' && Number.isFinite(params.version) && params.version > 0
        ? Math.max(Math.floor(params.version), existingVersion)
        : (existing ? existingVersion + 1 : 1);
    const isDelete = action === 'delete';

    const rawSanitized = sanitizeForFirestore(payload);
    const sanitizedPayload =
      !isDelete && rawSanitized && typeof rawSanitized === 'object' && !Array.isArray(rawSanitized)
        ? { ...rawSanitized, ownerUid, _version: nextVersion }
        : isDelete
        ? {
            ...(rawSanitized && typeof rawSanitized === 'object' && !Array.isArray(rawSanitized)
              ? rawSanitized
              : {}),
            id: recordId,
            ownerUid,
            deleted: true,
            _version: nextVersion,
          }
        : rawSanitized;

    const existingUpdatedAt = existing ? coerceFiniteTimestamp(existing.updatedAt, 0) : 0;
    const record: OfflineRoomRecord = {
      localKey,
      ownerUid,
      module,
      recordId,
      collectionPath: collectionPath || `users/${ownerUid}/${module}/${recordId}`,
      action,
      payload: sanitizedPayload,
      version: nextVersion,
      deleted: isDelete,
      syncState: 'PENDING_UPLOAD',
      retryCount: 0,
      lastError: null,
      createdAt: existing ? coerceFiniteTimestamp(existing.createdAt, now) : now,
      updatedAt: Math.max(now, existingUpdatedAt),
      syncedAt: existing?.syncedAt ? coerceFiniteTimestamp(existing.syncedAt, now) : null,
    };

    map.set(localKey, record);
    persistUidMapToStorage(ownerUid, map);

    // Mirror synchronously into Android Native Room + WorkManager when running inside APK
    try {
      if (typeof window !== 'undefined' && window.AndroidSync?.saveRecordOffline) {
        window.AndroidSync.saveRecordOffline(
          ownerUid,
          String(module),
          recordId,
          collectionPath,
          action.toUpperCase(),
          JSON.stringify(sanitizedPayload ?? null),
          record.updatedAt
        );
      }
    } catch {
      // non-fatal when running outside Android WebView
    }

    return record;
  },

  /**
   * Immediately save a Guest mutation into IndexedDB + localStorage Room mirror + native Android Room DB
   * with state `LOCAL_SAVED` (never queued for cloud sync unless the Guest signs in & migrates).
   */
  saveGuestLocalRecord(params: {
    ownerUid: string;
    module: SyncModuleName | string;
    recordId: string;
    collectionPath?: string;
    action: 'set' | 'delete';
    payload: any;
    updatedAt?: number;
  }): OfflineRoomRecord | null {
    const { ownerUid, recordId, action, payload } = params;
    if (!ownerUid || !ownerUid.startsWith('guest_') || !recordId) return null;

    const module = normalizeSyncModuleName(params.module, recordId, payload);
    const now = coerceFiniteTimestamp(params.updatedAt, Date.now());
    const localKey = makeRoomLocalKey(ownerUid, module, recordId);
    const map = readGuestMapFromStorage(ownerUid);
    const existing = map.get(localKey);
    const nextVersion = existing ? coercePositiveVersion(existing.version, 1) + 1 : 1;
    const isDelete = action === 'delete';
    const resolvedPath = params.collectionPath || `users/${ownerUid}/${module}/${recordId}`;
    const rawSanitized = sanitizeForFirestore(payload);
    const sanitizedPayload =
      !isDelete && rawSanitized && typeof rawSanitized === 'object' && !Array.isArray(rawSanitized)
        ? { ...rawSanitized, ownerUid, _version: nextVersion }
        : isDelete
        ? { id: recordId, ownerUid, deleted: true, _version: nextVersion }
        : rawSanitized;

    const record: OfflineRoomRecord = {
      localKey,
      ownerUid,
      module,
      recordId,
      collectionPath: resolvedPath,
      action,
      payload: sanitizedPayload,
      version: nextVersion,
      deleted: isDelete,
      syncState: 'LOCAL_SAVED',
      retryCount: 0,
      lastError: null,
      createdAt: existing ? coerceFiniteTimestamp(existing.createdAt, now) : now,
      updatedAt: Math.max(now, existing ? coerceFiniteTimestamp(existing.updatedAt, 0) : 0),
      syncedAt: null,
    };

    map.set(localKey, record);
    persistGuestMapToStorage(ownerUid, map);

    try {
      if (typeof window !== 'undefined' && window.AndroidSync?.saveRecordOffline) {
        window.AndroidSync.saveRecordOffline(
          ownerUid,
          String(module),
          recordId,
          resolvedPath,
          action.toUpperCase(),
          JSON.stringify(sanitizedPayload ?? null),
          record.updatedAt
        );
      }
    } catch {
      // non-fatal outside Android WebView
    }

    return record;
  },

  getGuestLocalRecords(guestUid: string): OfflineRoomRecord[] {
    if (!guestUid || !guestUid.startsWith('guest_')) return [];
    return Array.from(readGuestMapFromStorage(guestUid).values()).filter(
      (r) => r.ownerUid === guestUid && !r.deleted
    );
  },

  async purgeGuestLocalData(guestUid: string): Promise<void> {
    if (!guestUid || !guestUid.startsWith('guest_')) return;
    memoryMirror.delete(guestUid);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(getLsKey(guestUid));
      }
    } catch {}
    try {
      const db = await openIdb();
      if (db) {
        await new Promise<void>((resolve) => {
          try {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            const store = tx.objectStore(STORE_NAME);
            const idx = store.index('ownerUid');
            const cursorReq = idx.openCursor(IDBKeyRange.only(guestUid));
            cursorReq.onsuccess = () => {
              const cursor = cursorReq.result;
              if (cursor) {
                cursor.delete();
                cursor.continue();
              }
            };
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
            tx.onabort = () => resolve();
          } catch {
            resolve();
          }
        });
      }
    } catch {}
    try {
      if (typeof window !== 'undefined' && window.AndroidSync?.purgeUserLocalData) {
        window.AndroidSync.purgeUserLocalData(guestUid);
      }
    } catch {}
  },

  markSyncing(ownerUid: string, localKey: string): void {
    if (!ownerUid || ownerUid.startsWith('guest_')) return;
    const map = readUidMapFromStorage(ownerUid);
    const rec = map.get(localKey);
    if (!rec) return;
    map.set(localKey, {
      ...rec,
      syncState: 'SYNCING',
    });
    persistUidMapToStorage(ownerUid, map);
  },

  markSynced(
    ownerUid: string,
    localKey: string,
    syncedAt = Date.now(),
    updatedPayload?: any,
    skipNativeMirror = false
  ): void {
    if (!ownerUid || ownerUid.startsWith('guest_')) return;
    const map = readUidMapFromStorage(ownerUid);
    const rec = map.get(localKey);
    if (!rec) return;
    map.set(localKey, {
      ...rec,
      payload: updatedPayload !== undefined ? updatedPayload : rec.payload,
      syncState: 'SYNCED',
      retryCount: 0,
      lastError: null,
      syncedAt,
    });
    persistUidMapToStorage(ownerUid, map);

    if (!skipNativeMirror) {
      try {
        if (typeof window !== 'undefined' && window.AndroidSync?.markRecordSynced) {
          window.AndroidSync.markRecordSynced(ownerUid, String(rec.module), rec.recordId, syncedAt);
        }
      } catch {}
    }
  },

  markFailed(ownerUid: string, localKey: string, errorMessage: string): void {
    if (!ownerUid || ownerUid.startsWith('guest_')) return;
    const map = readUidMapFromStorage(ownerUid);
    const rec = map.get(localKey);
    if (!rec) return;
    map.set(localKey, {
      ...rec,
      syncState: 'FAILED',
      retryCount: (rec.retryCount || 0) + 1,
      lastError: errorMessage,
    });
    persistUidMapToStorage(ownerUid, map);
  },

  /**
   * Merge a cloud-downloaded record (including delete tombstones) into the local Room mirror safely:
   * - Enforces ownerUid match
   * - Compares updatedAt + version deterministically
   * - Never overwrites newer unsynced local mutations
   * - Propagates remote delete tombstones cleanly without resurrecting deleted entries
   */
  upsertRemoteSynced(params: {
    ownerUid: string;
    module: SyncModuleName | string;
    recordId: string;
    collectionPath: string;
    payload: any;
    updatedAt: number;
    version?: number;
    action?: 'set' | 'delete';
    deleted?: boolean;
  }): boolean {
    const { ownerUid, recordId, collectionPath, payload } = params;
    if (!ownerUid || ownerUid.startsWith('guest_') || !recordId) return false;
    if (payload?.ownerUid && payload.ownerUid !== ownerUid) {
      // Strict cross-account protection: never ingest another user's record!
      return false;
    }

    const module = normalizeSyncModuleName(params.module, recordId, payload);
    const updatedAt = coerceFiniteTimestamp(params.updatedAt, Date.now());
    const remoteVersion = coercePositiveVersion(params.version ?? payload?._version, 1);
    const isDelete =
      params.action === 'delete' || params.deleted === true || payload?.deleted === true;

    const localKey = makeRoomLocalKey(ownerUid, module, recordId);
    const map = readUidMapFromStorage(ownerUid);
    const existing = map.get(localKey);

    if (existing && isUnsyncedState(existing.syncState)) {
      const existingTs = coerceFiniteTimestamp(existing.updatedAt, 0);
      const existingVer = coercePositiveVersion(existing.version, 1);
      // Preserve unsynced local record if local mutation is newer or equal timestamp & version
      if (
        existingTs > updatedAt ||
        (existingTs === updatedAt && existingVer >= remoteVersion)
      ) {
        return false;
      }
    }

    if (existing && existing.syncState === 'SYNCED') {
      const existingTs = coerceFiniteTimestamp(existing.updatedAt, 0);
      const existingVer = coercePositiveVersion(existing.version, 1);
      if (
        existingTs > updatedAt ||
        (existingTs === updatedAt &&
          existingVer >= remoteVersion &&
          existing.deleted === isDelete)
      ) {
        return false;
      }
    }

    const now = Date.now();
    map.set(localKey, {
      localKey,
      ownerUid,
      module,
      recordId,
      collectionPath: collectionPath || `users/${ownerUid}/${module}/${recordId}`,
      action: isDelete ? 'delete' : 'set',
      payload:
        payload && typeof payload === 'object'
          ? { ...payload, ownerUid, _version: remoteVersion, ...(isDelete ? { deleted: true } : {}) }
          : payload,
      version: remoteVersion,
      deleted: isDelete,
      syncState: 'SYNCED',
      retryCount: 0,
      lastError: null,
      createdAt: existing ? coerceFiniteTimestamp(existing.createdAt, updatedAt) : updatedAt || now,
      updatedAt: updatedAt || now,
      syncedAt: now,
    });
    persistUidMapToStorage(ownerUid, map);
    return true;
  },

  /**
   * Repairs any legacy malformed queued records (invalid module names, NaN/string timestamps,
   * undefined properties, stuck SYNCING state, or orphan 'profile' queue records) so auto-retry
   * can complete cleanly without manual intervention.
   */
  repairQueuedRecordsForUid(ownerUid: string): number {
    if (!ownerUid || ownerUid.startsWith('guest_')) return 0;
    const map = readUidMapFromStorage(ownerUid);
    if (map.size === 0) return 0;

    let repaired = 0;
    const entries = Array.from(map.entries());
    for (const [key, rec] of entries) {
      if (!rec || rec.ownerUid !== ownerUid || String(rec.module) === 'profile') {
        map.delete(key);
        repaired += 1;
        continue;
      }

      const normModule = normalizeSyncModuleName(rec.module, rec.recordId, rec.payload);
      const safeUpdatedAt = coerceFiniteTimestamp(rec.updatedAt, Date.now());
      const safeCreatedAt = coerceFiniteTimestamp(rec.createdAt, safeUpdatedAt);
      const safeVersion = coercePositiveVersion(rec.version, 1);
      const safePayload = sanitizeForFirestore(rec.payload);
      const targetKey = makeRoomLocalKey(ownerUid, normModule, rec.recordId);

      const moduleChanged = normModule !== rec.module || targetKey !== key;
      const metaChanged =
        safeUpdatedAt !== rec.updatedAt ||
        safeCreatedAt !== rec.createdAt ||
        safeVersion !== rec.version ||
        rec.syncState === 'SYNCING';

      const payloadJsonBefore = (() => {
        try {
          return JSON.stringify(rec.payload);
        } catch {
          return '';
        }
      })();
      const payloadJsonAfter = (() => {
        try {
          return JSON.stringify(safePayload);
        } catch {
          return '';
        }
      })();
      const payloadChanged = payloadJsonBefore !== payloadJsonAfter;

      if (moduleChanged || metaChanged || payloadChanged) {
        if (moduleChanged) {
          map.delete(key);
        }
        const nextRec: OfflineRoomRecord = {
          ...rec,
          localKey: targetKey,
          module: normModule,
          collectionPath:
            !rec.collectionPath || moduleChanged
              ? `users/${ownerUid}/${normModule}/${rec.recordId}`
              : rec.collectionPath,
          payload: safePayload,
          version: safeVersion,
          createdAt: safeCreatedAt,
          updatedAt: safeUpdatedAt,
          syncState: rec.syncState === 'SYNCING' ? 'PENDING_UPLOAD' : rec.syncState,
        };
        map.set(targetKey, nextRec);
        repaired += 1;
      }
    }

    if (repaired > 0) {
      persistUidMapToStorage(ownerUid, map);
    }
    return repaired;
  },

  /**
   * Recover any records stuck in SYNCING from an interrupted app kill/restart back to PENDING_UPLOAD.
   */
  recoverStuckSyncingRecords(ownerUid: string): number {
    if (!ownerUid || ownerUid.startsWith('guest_')) return 0;
    const map = readUidMapFromStorage(ownerUid);
    let recovered = 0;
    map.forEach((rec, key) => {
      if (rec.syncState === 'SYNCING') {
        map.set(key, { ...rec, syncState: 'PENDING_UPLOAD' });
        recovered += 1;
      }
    });
    if (recovered > 0) {
      persistUidMapToStorage(ownerUid, map);
    }
    return recovered;
  },

  getRecordsForUid(ownerUid: string): OfflineRoomRecord[] {
    if (!ownerUid || ownerUid.startsWith('guest_')) return [];
    return Array.from(readUidMapFromStorage(ownerUid).values()).filter(
      (r) => r.ownerUid === ownerUid
    );
  },

  getPendingAndFailedForUid(ownerUid: string): OfflineRoomRecord[] {
    if (!ownerUid || ownerUid.startsWith('guest_')) return [];
    return this.getRecordsForUid(ownerUid)
      .filter((r) => isPendingLikeState(r.syncState) || r.syncState === 'FAILED')
      .sort((a, b) => a.updatedAt - b.updatedAt);
  },

  hasUnsyncedLocalRecord(ownerUid: string, module: string, recordId: string): boolean {
    if (!ownerUid || ownerUid.startsWith('guest_')) return false;
    const rec = readUidMapFromStorage(ownerUid).get(makeRoomLocalKey(ownerUid, module, recordId));
    return Boolean(rec && isUnsyncedState(rec.syncState));
  },

  getCounts(ownerUid: string | null): {
    pending: number;
    syncing: number;
    synced: number;
    failed: number;
    total: number;
  } {
    if (!ownerUid || ownerUid.startsWith('guest_')) {
      return { pending: 0, syncing: 0, synced: 0, failed: 0, total: 0 };
    }
    const list = this.getRecordsForUid(ownerUid);
    let pending = 0;
    let syncing = 0;
    let synced = 0;
    let failed = 0;
    list.forEach((r) => {
      if (isPendingLikeState(r.syncState)) pending += 1;
      else if (r.syncState === 'SYNCING') syncing += 1;
      else if (r.syncState === 'SYNCED') synced += 1;
      else if (r.syncState === 'FAILED') failed += 1;
    });
    return { pending, syncing, synced, failed, total: list.length };
  },

  clearUidMemoryCache(uid?: string): void {
    if (uid) {
      memoryMirror.delete(uid);
    } else {
      memoryMirror.clear();
    }
  },

  /**
   * Permanently purges ALL local Room mirror records (memory, localStorage, IndexedDB,
   * and native Android Room DB) belonging strictly to `uid`. Never affects any other UID.
   */
  async purgeUidLocalData(uid: string): Promise<void> {
    if (!uid || uid.startsWith('guest_')) return;
    memoryMirror.delete(uid);

    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(getLsKey(uid));
      }
    } catch {}

    try {
      const db = await openIdb();
      if (db) {
        await new Promise<void>((resolve) => {
          try {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            const store = tx.objectStore(STORE_NAME);
            const idx = store.index('ownerUid');
            const cursorReq = idx.openCursor(IDBKeyRange.only(uid));
            cursorReq.onsuccess = () => {
              const cursor = cursorReq.result;
              if (cursor) {
                cursor.delete();
                cursor.continue();
              }
            };
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
            tx.onabort = () => resolve();
          } catch {
            resolve();
          }
        });
      }
    } catch {}

    try {
      if (typeof window !== 'undefined' && window.AndroidSync?.purgeUserLocalData) {
        window.AndroidSync.purgeUserLocalData(uid);
      }
    } catch {}
  },
};
