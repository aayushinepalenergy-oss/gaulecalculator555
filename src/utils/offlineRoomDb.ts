/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * OFFLINE-FIRST LOCAL ROOM MIRROR, DURABLE SYNC QUEUE & TOMBSTONE STORE
 * (IndexedDB + localStorage + Android Room Bridge)
 *
 * Guarantees:
 * 1. Every local write is immediately persisted locally & enqueued into a persistent Sync Queue (never requires internet).
 * 2. Deterministic primary key `${ownerUid}:${module}:${recordId}` guarantees zero duplicate records.
 * 3. Strict UID-based account isolation: User A's records, queues, tombstones & versions stay strictly under User A's UID.
 * 4. Pending/Failed records & deletion operations are NEVER deleted before confirmed server acknowledgment.
 * 5. Permanent deletion tombstones + deletionGeneration block stale resurrection from sync, queues, backups, or migrations.
 */

import { BackupStatusLabel, OfflineStatusLabel, SyncModuleName, SyncRecordState } from '../types';
import {
  coerceFiniteTimestamp,
  coercePositiveVersion,
  normalizeSyncModuleName,
  sanitizeForFirestore,
} from '../firebase/firestoreSanitizer';
import {
  AccountDeletionRequest,
  CanonicalCloudCollection,
  CanonicalSyncStatus,
  DeviceRegistration,
  generateOperationId,
  mapMdmModuleToCanonicalCollection,
  PermanentDeletionTombstone,
  RecordDeletionStatus,
  SyncOperation,
  SyncOperationStatus,
  SyncOperationType,
  VersionHistoryEntry,
} from './mdmTypes';

export interface OfflineRoomRecord {
  localKey: string; // `${ownerUid}:${module}:${recordId}`
  ownerUid: string;
  module: SyncModuleName | string;
  canonicalCollection?: CanonicalCloudCollection;
  recordId: string;
  collectionPath: string;
  action: 'set' | 'delete';
  payload: any;
  version: number;
  deleted: boolean;
  syncState: SyncRecordState;
  syncStatus?: CanonicalSyncStatus;
  deletionStatus?: RecordDeletionStatus;
  operationId?: string;
  deletionGeneration?: number;
  retryCount: number;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
  syncedAt: number | null;
}

const DB_NAME = 'gaule_offline_room_db_v1';
const DB_VERSION = 3;
const STORE_NAME = 'offline_sync_records';
const STORE_SYNC_QUEUE = 'sync_queue';
const STORE_TOMBSTONES = 'deletion_tombstones';
const STORE_VERSION_HISTORY = 'version_history';
const STORE_DEVICES = 'devices';
const STORE_ACCOUNT_DELETIONS = 'account_deletion_requests';

const LS_MIRROR_PREFIX = 'ghaule_room_records_v1_';
const LS_QUEUE_PREFIX = 'ghaule_sync_queue_v1_';
const LS_TOMBSTONE_PREFIX = 'ghaule_perm_tombstones_v1_';
const LS_VERSION_PREFIX = 'ghaule_version_history_v1_';
const LS_DEVICE_PREFIX = 'ghaule_devices_v1_';
const LS_DEVICES_LIST_PREFIX = 'ghaule_devices_list_v1_';
const LS_DEL_GEN_PREFIX = 'ghaule_del_gen_v1_';
const LS_DEL_BEFORE_PREFIX = 'ghaule_del_before_v1_';
const LS_ACCT_DEL_REQ_PREFIX = 'ghaule_acct_del_req_v1_';
const DEVICE_INSTALL_ID_KEY = 'ghaule_device_install_id_v1';

const memoryMirror = new Map<string, Map<string, OfflineRoomRecord>>();
const queueMemoryMirror = new Map<string, SyncOperation[]>();
const tombstoneMemoryMirror = new Map<string, Map<string, PermanentDeletionTombstone>>();
const versionMemoryMirror = new Map<string, VersionHistoryEntry[]>();

const VOLATILE_DIFF_KEYS = new Set([
  'updatedAt',
  'syncedAt',
  'serverUpdatedAt',
  'createdAt',
  '_version',
  'version',
  'operationId',
  'syncStatus',
  'deletionGeneration',
  'lastEditedAt',
  'lastSyncAt',
]);

function canonicalizeBusinessValue(val: unknown): unknown {
  if (val === null || val === undefined) return null;
  if (typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map(canonicalizeBusinessValue);
  const obj = val as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) {
    if (VOLATILE_DIFF_KEYS.has(key)) continue;
    const v = obj[key];
    if (v === undefined) continue;
    out[key] = canonicalizeBusinessValue(v);
  }
  return out;
}

export function haveMeaningfulBusinessFieldsChanged(prevObj: any, nextObj: any): boolean {
  if (!prevObj && !nextObj) return false;
  if (!prevObj || !nextObj) return true;
  return (
    JSON.stringify(canonicalizeBusinessValue(prevObj)) !==
    JSON.stringify(canonicalizeBusinessValue(nextObj))
  );
}

export function extractRecordDisplayName(
  moduleName: string,
  recordId: string,
  payload?: any,
  fallback?: any
): string {
  const src = (payload && typeof payload === 'object' ? payload : null) ||
    (fallback && typeof fallback === 'object' ? fallback : null) ||
    {};
  const candidate =
    src.title ||
    src.name ||
    src.farmerName ||
    src.borrowerName ||
    src.customerName ||
    src.shopName ||
    src.billNumber ||
    src.invoiceNumber ||
    src.noteTitle ||
    src.accountName ||
    src.partyName ||
    src.label;
  if (typeof candidate === 'string' && candidate.trim()) {
    return candidate.trim().slice(0, 100);
  }
  return `${moduleName} #${String(recordId).slice(0, 12)}`;
}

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

export function makeTombstoneKey(ownerUid: string, moduleName: string, recordId: string): string {
  return `${ownerUid}:${moduleName}:${recordId}`;
}

function getLsKey(uid: string): string {
  return `${LS_MIRROR_PREFIX}${uid}`;
}

function mapStateToCanonicalStatus(state: SyncRecordState | string | undefined): CanonicalSyncStatus {
  switch (state) {
    case 'SYNCED':
      return 'SYNCED_TO_CLOUD';
    case 'SYNCING':
      return 'SYNCING';
    case 'FAILED':
      return 'SYNC_FAILED';
    case 'PENDING_UPLOAD':
      return 'WAITING_FOR_INTERNET';
    case 'LOCAL_SAVED':
    default:
      return 'SAVED_ON_PHONE';
  }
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
  const syncState: SyncRecordState = rec?.syncState || 'PENDING_UPLOAD';
  const isDeleted = typeof rec?.deleted === 'boolean' ? rec.deleted : action === 'delete';

  return {
    localKey: String(rec.localKey),
    ownerUid: String(rec.ownerUid),
    module: safeModule,
    canonicalCollection:
      rec?.canonicalCollection ||
      mapMdmModuleToCanonicalCollection(String(safeModule), String(rec?.recordId || ''), rec?.payload),
    recordId: String(rec.recordId),
    collectionPath: String(rec.collectionPath || ''),
    action,
    payload: rec.payload ?? null,
    version: coercePositiveVersion(rec?.version, 1),
    deleted: isDeleted,
    syncState,
    syncStatus: rec?.syncStatus || mapStateToCanonicalStatus(syncState),
    deletionStatus:
      rec?.deletionStatus ||
      (isDeleted ? (rec?.payload?.permanentlyDeleted ? 'permanently_deleted' : 'soft_deleted') : 'active'),
    operationId: rec?.operationId || undefined,
    deletionGeneration:
      typeof rec?.deletionGeneration === 'number' && Number.isFinite(rec.deletionGeneration)
        ? rec.deletionGeneration
        : 0,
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
  void persistToIndexedDb(STORE_NAME, all);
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

  void persistToIndexedDb(STORE_NAME, all);
}

// ---------------------------------------------------------------------------
// IndexedDB Storage Management (Records, SyncQueue, Tombstones, Versions, Devices, Deletions)
// ---------------------------------------------------------------------------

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
        } else if (req.transaction) {
          const store = req.transaction.objectStore(STORE_NAME);
          if (!store.indexNames.contains('owner_deleted')) {
            store.createIndex('owner_deleted', ['ownerUid', 'deleted'], { unique: false });
          }
        }

        if (!db.objectStoreNames.contains(STORE_SYNC_QUEUE)) {
          const qStore = db.createObjectStore(STORE_SYNC_QUEUE, { keyPath: 'operationId' });
          qStore.createIndex('ownerUid', 'ownerUid', { unique: false });
          qStore.createIndex('owner_status', ['ownerUid', 'status'], { unique: false });
          qStore.createIndex('owner_created', ['ownerUid', 'createdAt'], { unique: false });
        }

        if (!db.objectStoreNames.contains(STORE_TOMBSTONES)) {
          const tStore = db.createObjectStore(STORE_TOMBSTONES, { keyPath: 'tombstoneKey' });
          tStore.createIndex('ownerUid', 'ownerUid', { unique: false });
          tStore.createIndex('owner_record', ['ownerUid', 'recordId'], { unique: false });
        }

        if (!db.objectStoreNames.contains(STORE_VERSION_HISTORY)) {
          const vStore = db.createObjectStore(STORE_VERSION_HISTORY, { keyPath: 'versionId' });
          vStore.createIndex('ownerUid', 'ownerUid', { unique: false });
          vStore.createIndex('owner_record', ['ownerUid', 'moduleName', 'recordId'], {
            unique: false,
          });
        }

        if (!db.objectStoreNames.contains(STORE_DEVICES)) {
          const dStore = db.createObjectStore(STORE_DEVICES, { keyPath: 'deviceId' });
          dStore.createIndex('ownerUid', 'ownerUid', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORE_ACCOUNT_DELETIONS)) {
          const aStore = db.createObjectStore(STORE_ACCOUNT_DELETIONS, { keyPath: 'requestId' });
          aStore.createIndex('uid', 'uid', { unique: false });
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

async function persistToIndexedDb(storeName: string, records: any[]): Promise<void> {
  if (!records || records.length === 0) return;
  const db = await openIdb();
  if (!db || !db.objectStoreNames.contains(storeName)) return;
  try {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    records.forEach((rec) => {
      store.put(rec);
    });
  } catch {
    // ignore IDB failures in restricted webviews
  }
}

async function deleteFromIndexedDbByKey(storeName: string, key: string): Promise<void> {
  const db = await openIdb();
  if (!db || !db.objectStoreNames.contains(storeName)) return;
  try {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
  } catch {}
}

async function purgeStoreByIndex(storeName: string, indexName: string, keyVal: string): Promise<void> {
  const db = await openIdb();
  if (!db || !db.objectStoreNames.contains(storeName)) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const idx = store.index(indexName);
      const cursorReq = idx.openCursor(IDBKeyRange.only(keyVal));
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

// ---------------------------------------------------------------------------
// Sync Queue, Tombstones, Version History, Deletion Generation, Device Registry
// ---------------------------------------------------------------------------

function readSyncQueueForUid(uid: string): SyncOperation[] {
  if (!uid || uid.startsWith('guest_')) return [];
  const cached = queueMemoryMirror.get(uid);
  if (cached) return cached;

  let list: SyncOperation[] = [];
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(`${LS_QUEUE_PREFIX}${uid}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          list = parsed.filter((op: any) => op && op.ownerUid === uid && op.operationId);
        }
      }
    }
  } catch {
    list = [];
  }
  queueMemoryMirror.set(uid, list);
  return list;
}

function persistSyncQueueForUid(uid: string, queue: SyncOperation[]): void {
  if (!uid || uid.startsWith('guest_')) return;
  const sorted = [...queue].sort((a, b) => a.createdAt - b.createdAt);
  // Keep all non-completed ops + up to 100 latest completed ops as audit trail
  const active = sorted.filter((op) => op.status !== 'completed');
  const completed = sorted.filter((op) => op.status === 'completed').slice(-100);
  const trimmed = [...active, ...completed].sort((a, b) => a.createdAt - b.createdAt);

  queueMemoryMirror.set(uid, trimmed);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(`${LS_QUEUE_PREFIX}${uid}`, JSON.stringify(trimmed));
    }
  } catch {}
  void persistToIndexedDb(STORE_SYNC_QUEUE, trimmed);
}

function readTombstonesForUid(uid: string): Map<string, PermanentDeletionTombstone> {
  if (!uid) return new Map();
  const cached = tombstoneMemoryMirror.get(uid);
  if (cached) return cached;

  const map = new Map<string, PermanentDeletionTombstone>();
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(`${LS_TOMBSTONE_PREFIX}${uid}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          parsed.forEach((item: any) => {
            if (item && item.ownerUid === uid && item.recordId) {
              const key = item.tombstoneKey || makeTombstoneKey(uid, item.moduleName || 'savedRecords', item.recordId);
              map.set(key, { ...item, tombstoneKey: key, permanent: true });
            }
          });
        }
      }
    }
  } catch {}
  tombstoneMemoryMirror.set(uid, map);
  return map;
}

function persistTombstonesForUid(uid: string, map: Map<string, PermanentDeletionTombstone>): void {
  if (!uid) return;
  tombstoneMemoryMirror.set(uid, map);
  const all = Array.from(map.values());
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(`${LS_TOMBSTONE_PREFIX}${uid}`, JSON.stringify(all.slice(-1500)));
    }
  } catch {}
  void persistToIndexedDb(STORE_TOMBSTONES, all);
}

function readVersionHistoryForUid(uid: string): VersionHistoryEntry[] {
  if (!uid || uid.startsWith('guest_')) return [];
  const cached = versionMemoryMirror.get(uid);
  if (cached) return cached;

  let list: VersionHistoryEntry[] = [];
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(`${LS_VERSION_PREFIX}${uid}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          list = parsed.filter((v: any) => v && v.ownerUid === uid && v.versionId);
        }
      }
    }
  } catch {
    list = [];
  }
  versionMemoryMirror.set(uid, list);
  return list;
}

function persistVersionHistoryForUid(uid: string, entries: VersionHistoryEntry[]): void {
  if (!uid || uid.startsWith('guest_')) return;
  const trimmed = [...entries].sort((a, b) => b.createdAt - a.createdAt).slice(0, 300);
  versionMemoryMirror.set(uid, trimmed);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(`${LS_VERSION_PREFIX}${uid}`, JSON.stringify(trimmed));
    }
  } catch {}
  void persistToIndexedDb(STORE_VERSION_HISTORY, trimmed);
}

function getOrCreateStableDeviceId(): string {
  try {
    if (typeof localStorage !== 'undefined') {
      const existing = localStorage.getItem(DEVICE_INSTALL_ID_KEY);
      if (existing && existing.length >= 6) return existing;
      const generated = generateOperationId('dev');
      localStorage.setItem(DEVICE_INSTALL_ID_KEY, generated);
      return generated;
    }
  } catch {}
  return generateOperationId('dev');
}

export const offlineRoomDb = {
  // ---- Deletion Generation ----
  getDeletionGeneration(uid: string): number {
    if (!uid) return 0;
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(`${LS_DEL_GEN_PREFIX}${uid}`);
        const n = Number(raw || '0');
        return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
      }
    } catch {}
    return 0;
  },

  setDeletionGeneration(uid: string, gen: number): number {
    if (!uid) return 0;
    const safeGen = Math.max(0, Math.floor(Number(gen) || 0));
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(`${LS_DEL_GEN_PREFIX}${uid}`, String(safeGen));
      }
    } catch {}
    return safeGen;
  },

  incrementDeletionGeneration(uid: string): number {
    const next = this.getDeletionGeneration(uid) + 1;
    return this.setDeletionGeneration(uid, next);
  },

  getDeletedBeforeAt(uid: string): number {
    if (!uid) return 0;
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(`${LS_DEL_BEFORE_PREFIX}${uid}`);
        const n = Number(raw || '0');
        return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
      }
    } catch {}
    return 0;
  },

  setDeletedBeforeAt(uid: string, ts: number): number {
    if (!uid) return 0;
    const prev = this.getDeletedBeforeAt(uid);
    const next = Math.max(prev, Math.max(0, Math.floor(Number(ts) || 0)));
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(`${LS_DEL_BEFORE_PREFIX}${uid}`, String(next));
      }
    } catch {}
    return next;
  },

  // ---- Permanent Deletion Tombstones ----
  upsertTombstone(tombstone: Omit<PermanentDeletionTombstone, 'tombstoneKey' | 'permanent'>): PermanentDeletionTombstone {
    const mod = normalizeSyncModuleName(tombstone.moduleName, tombstone.recordId);
    const tombstoneKey = makeTombstoneKey(tombstone.ownerUid, mod, tombstone.recordId);
    const map = readTombstonesForUid(tombstone.ownerUid);
    const existing = map.get(tombstoneKey);
    const entry: PermanentDeletionTombstone = {
      ...tombstone,
      serverConfirmed:
        typeof tombstone.serverConfirmed === 'boolean'
          ? tombstone.serverConfirmed
          : Boolean(existing?.serverConfirmed),
      moduleName: mod,
      tombstoneKey,
      permanent: true,
    };
    map.set(tombstoneKey, entry);
    persistTombstonesForUid(tombstone.ownerUid, map);
    return entry;
  },

  getTombstones(uid: string): PermanentDeletionTombstone[] {
    if (!uid) return [];
    return Array.from(readTombstonesForUid(uid).values());
  },

  getTombstonesForUid(uid: string): PermanentDeletionTombstone[] {
    return this.getTombstones(uid);
  },

  hasTombstone(uid: string, moduleName: string, recordId: string): boolean {
    if (!uid || !recordId) return false;
    const map = readTombstonesForUid(uid);
    if (map.size === 0) return false;
    const normMod = normalizeSyncModuleName(moduleName, recordId);
    if (map.has(makeTombstoneKey(uid, normMod, recordId))) return true;
    for (const item of map.values()) {
      if (item.recordId === recordId || item.originalDocumentId === recordId) {
        return true;
      }
    }
    return false;
  },

  // ---- Durable Sync Queue ----
  enqueueSyncOperation(params: {
    operationId?: string;
    ownerUid: string;
    recordId: string;
    moduleName: string;
    operationType: SyncOperationType;
    version?: number;
    deletionGeneration?: number;
    payloadSnapshot?: any;
  }): SyncOperation | null {
    const { ownerUid, recordId, operationType } = params;
    if (!ownerUid || ownerUid.startsWith('guest_') || !recordId) return null;

    const moduleName = normalizeSyncModuleName(params.moduleName, recordId, params.payloadSnapshot);
    const canonicalCollection = mapMdmModuleToCanonicalCollection(
      moduleName,
      recordId,
      params.payloadSnapshot
    );
    const now = Date.now();
    const deletionGeneration = params.deletionGeneration ?? this.getDeletionGeneration(ownerUid);
    const queue = readSyncQueueForUid(ownerUid);

    // Block resurrecting a permanently deleted record via stale CREATE/UPDATE/RESTORE ops
    if (
      (operationType === 'CREATE' || operationType === 'UPDATE' || operationType === 'RESTORE' || operationType === 'VERSION_RESTORE') &&
      this.hasTombstone(ownerUid, moduleName, recordId)
    ) {
      return null;
    }

    // Deduplicate pending operations for the same target without ever losing PERMANENT_DELETE
    const existingPendingIdx = queue.findIndex(
      (op) =>
        op.ownerUid === ownerUid &&
        op.recordId === recordId &&
        op.moduleName === moduleName &&
        (op.status === 'pending' || op.status === 'failed')
    );

    if (existingPendingIdx >= 0) {
      const existing = queue[existingPendingIdx];
      // Never downgrade an unconfirmed PERMANENT_DELETE!
      if (existing.operationType === 'PERMANENT_DELETE' && operationType !== 'ACCOUNT_DELETE') {
        return existing;
      }

      const nextOp: SyncOperation = {
        ...existing,
        operationId: params.operationId || existing.operationId,
        operationType:
          operationType === 'PERMANENT_DELETE' || operationType === 'SOFT_DELETE'
            ? operationType
            : existing.operationType === 'CREATE' && operationType === 'UPDATE'
            ? 'CREATE'
            : operationType,
        version: Math.max(existing.version, coercePositiveVersion(params.version, 1)),
        deletionGeneration: Math.max(existing.deletionGeneration, deletionGeneration),
        updatedAt: now,
        nextRetryAt: 0,
        status: 'pending',
        lastError: null,
        payloadSnapshot: params.payloadSnapshot !== undefined ? sanitizeForFirestore(params.payloadSnapshot) : existing.payloadSnapshot,
      };
      const updated = [...queue];
      updated[existingPendingIdx] = nextOp;
      persistSyncQueueForUid(ownerUid, updated);
      return nextOp;
    }

    const op: SyncOperation = {
      operationId: params.operationId || generateOperationId('op'),
      ownerUid,
      recordId,
      moduleName,
      legacyCollection: moduleName,
      canonicalCollection,
      operationType,
      version: coercePositiveVersion(params.version, 1),
      deletionGeneration,
      createdAt: now,
      updatedAt: now,
      retryCount: 0,
      nextRetryAt: 0,
      status: 'pending',
      lastError: null,
      payloadSnapshot:
        params.payloadSnapshot !== undefined ? sanitizeForFirestore(params.payloadSnapshot) : undefined,
    };

    persistSyncQueueForUid(ownerUid, [...queue, op]);
    return op;
  },

  getPendingQueueOperations(uid: string): SyncOperation[] {
    if (!uid || uid.startsWith('guest_')) return [];
    const now = Date.now();
    return readSyncQueueForUid(uid)
      .filter(
        (op) =>
          (op.status === 'pending' || op.status === 'failed') &&
          (!op.nextRetryAt || op.nextRetryAt <= now)
      )
      .sort((a, b) => a.createdAt - b.createdAt);
  },

  getAllQueueOperations(uid: string, includeCompleted = false): SyncOperation[] {
    if (!uid || uid.startsWith('guest_')) return [];
    const list = readSyncQueueForUid(uid);
    return includeCompleted
      ? list
      : list.filter((op) => op.status !== 'completed' && op.status !== 'cancelled');
  },

  getSyncQueue(uid: string, includeCompleted = false): SyncOperation[] {
    return this.getAllQueueOperations(uid, includeCompleted);
  },

  updateQueueOperationStatus(
    uid: string,
    operationId: string,
    status: SyncOperationStatus,
    error?: string | null,
    nextRetryDelayMs = 0
  ): void {
    if (!uid || !operationId || uid.startsWith('guest_')) return;
    const queue = readSyncQueueForUid(uid);
    const idx = queue.findIndex((op) => op.operationId === operationId);
    if (idx < 0) return;
    const cur = queue[idx];
    const now = Date.now();
    const updatedOp: SyncOperation = {
      ...cur,
      status,
      updatedAt: now,
      retryCount: status === 'failed' ? cur.retryCount + 1 : status === 'completed' ? 0 : cur.retryCount,
      lastError: status === 'failed' ? error || 'Sync error' : null,
      nextRetryAt: status === 'failed' && nextRetryDelayMs > 0 ? now + nextRetryDelayMs : 0,
    };
    const next = [...queue];
    next[idx] = updatedOp;
    persistSyncQueueForUid(uid, next);
  },

  // ---- Version History ----
  recordVersionSnapshot(params: {
    ownerUid: string;
    recordId: string;
    moduleName: string;
    version: number;
    operationType: SyncOperationType;
    operationId: string;
    snapshot: any;
    previousValues?: any;
    deletionGeneration?: number;
    restoredFromVersionId?: string;
    createdAt?: number;
  }): VersionHistoryEntry | null {
    if (!params.ownerUid || params.ownerUid.startsWith('guest_') || !params.recordId) return null;
    const normalizedModule = normalizeSyncModuleName(params.moduleName, params.recordId, params.snapshot);
    if (this.hasTombstone(params.ownerUid, normalizedModule, params.recordId)) return null;

    const sanitizedSnapshot = sanitizeForFirestore(params.snapshot);
    const sanitizedPrev =
      params.previousValues !== undefined && params.previousValues !== null
        ? sanitizeForFirestore(params.previousValues)
        : null;

    // Prevent duplicate versions when an UPDATE has zero meaningful business changes
    if (
      params.operationType === 'UPDATE' &&
      sanitizedPrev !== null &&
      !haveMeaningfulBusinessFieldsChanged(sanitizedPrev, sanitizedSnapshot)
    ) {
      return null;
    }

    const list = readVersionHistoryForUid(params.ownerUid);
    const sameOp = list.find(
      (v) => v.operationId === params.operationId && v.recordId === params.recordId
    );
    if (sameOp) return sameOp;

    const latestForRecord = list.find(
      (v) => v.recordId === params.recordId && v.moduleName === normalizedModule
    );
    if (
      params.operationType === 'UPDATE' &&
      latestForRecord &&
      !haveMeaningfulBusinessFieldsChanged(
        latestForRecord.updatedValues ?? latestForRecord.snapshot,
        sanitizedSnapshot
      )
    ) {
      return null;
    }

    let changedFieldsCount = 0;
    if (sanitizedPrev && sanitizedSnapshot && typeof sanitizedSnapshot === 'object') {
      const keys = new Set([
        ...Object.keys(sanitizedPrev || {}),
        ...Object.keys(sanitizedSnapshot || {}),
      ]);
      for (const k of keys) {
        if (VOLATILE_DIFF_KEYS.has(k)) continue;
        if (JSON.stringify((sanitizedPrev as any)?.[k]) !== JSON.stringify((sanitizedSnapshot as any)?.[k])) {
          changedFieldsCount += 1;
        }
      }
    }

    const ts = coerceFiniteTimestamp(params.createdAt, Date.now());
    const entry: VersionHistoryEntry = {
      versionId: `vh_${params.recordId}_v${params.version}_${ts}`,
      ownerUid: params.ownerUid,
      recordId: params.recordId,
      recordName: extractRecordDisplayName(normalizedModule, params.recordId, sanitizedSnapshot, sanitizedPrev),
      moduleName: normalizedModule,
      version: coercePositiveVersion(params.version, 1),
      operationType: params.operationType,
      operationId: params.operationId,
      deletionGeneration:
        typeof params.deletionGeneration === 'number'
          ? params.deletionGeneration
          : this.getDeletionGeneration(params.ownerUid),
      previousValues: sanitizedPrev,
      updatedValues: sanitizedSnapshot,
      snapshot: sanitizedSnapshot,
      createdAt: ts,
      changedFieldsCount,
      ...(params.restoredFromVersionId ? { restoredFromVersionId: params.restoredFromVersionId } : {}),
    };

    const latestSame = list.find(
      (v) => v.recordId === entry.recordId && v.moduleName === entry.moduleName && v.version === entry.version
    );
    if (latestSame) return latestSame;

    persistVersionHistoryForUid(params.ownerUid, [entry, ...list]);
    return entry;
  },

  upsertRemoteVersionHistory(uid: string, entries: VersionHistoryEntry[]): number {
    if (!uid || uid.startsWith('guest_') || !Array.isArray(entries) || entries.length === 0) return 0;
    const existing = readVersionHistoryForUid(uid);
    const byId = new Map<string, VersionHistoryEntry>();
    for (const item of existing) {
      if (item && item.versionId && !this.hasTombstone(uid, item.moduleName, item.recordId)) {
        byId.set(item.versionId, item);
      }
    }
    let addedOrUpdated = 0;
    for (const raw of entries) {
      if (!raw || raw.ownerUid !== uid || !raw.versionId || !raw.recordId) continue;
      const mod = normalizeSyncModuleName(raw.moduleName, raw.recordId, raw.snapshot || raw.updatedValues);
      if (this.hasTombstone(uid, mod, raw.recordId)) continue;
      if (!byId.has(raw.versionId)) {
        addedOrUpdated += 1;
      }
      const nextSnap = raw.updatedValues ?? raw.snapshot;
      byId.set(raw.versionId, {
        ...raw,
        moduleName: mod,
        recordName:
          raw.recordName || extractRecordDisplayName(mod, raw.recordId, nextSnap, raw.previousValues),
        updatedValues: nextSnap,
        snapshot: raw.snapshot ?? nextSnap,
      });
    }
    const merged = Array.from(byId.values()).sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
    persistVersionHistoryForUid(uid, merged);
    return addedOrUpdated;
  },

  replaceVersionHistoryForUid(uid: string, entries: VersionHistoryEntry[]): void {
    if (!uid || uid.startsWith('guest_')) return;
    persistVersionHistoryForUid(
      uid,
      entries.filter((v) => v && v.ownerUid === uid && !this.hasTombstone(uid, v.moduleName, v.recordId))
    );
  },

  getVersionHistory(uid: string, moduleName?: string, recordId?: string): VersionHistoryEntry[] {
    if (!uid || uid.startsWith('guest_')) return [];
    const list = readVersionHistoryForUid(uid);
    return list.filter((v) => {
      if (this.hasTombstone(uid, v.moduleName, v.recordId)) return false;
      if (moduleName && v.moduleName !== normalizeSyncModuleName(moduleName, recordId)) return false;
      if (recordId && v.recordId !== recordId) return false;
      return true;
    });
  },

  purgeVersionHistoryForRecord(uid: string, recordId: string): void {
    if (!uid || !recordId || uid.startsWith('guest_')) return;
    const list = readVersionHistoryForUid(uid);
    const filtered = list.filter((v) => v.recordId !== recordId);
    if (filtered.length !== list.length) {
      persistVersionHistoryForUid(uid, filtered);
    }
  },

  // ---- Device Registration ----
  getCurrentDeviceId(): string {
    return getOrCreateStableDeviceId();
  },

  getOrCreateDeviceRegistration(uid: string, appVersion = '2.0.0'): DeviceRegistration | null {
    if (!uid || uid.startsWith('guest_')) return null;
    const deviceId = getOrCreateStableDeviceId();
    const now = Date.now();
    const deletionGeneration = this.getDeletionGeneration(uid);
    const platform: DeviceRegistration['platform'] =
      typeof window !== 'undefined' && (window as any).AndroidSync
        ? 'android'
        : typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(display-mode: standalone)').matches
        ? 'pwa'
        : 'web';
    const deviceLabel =
      typeof navigator !== 'undefined'
        ? String(navigator.userAgent || platform).slice(0, 80)
        : platform;

    let existing: DeviceRegistration | null = null;
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(`${LS_DEVICE_PREFIX}${uid}`);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.deviceId === deviceId && parsed.ownerUid === uid) {
            existing = parsed;
          }
        }
      }
    } catch {}

    const reg: DeviceRegistration = {
      deviceId,
      ownerUid: uid,
      platform,
      deviceLabel: existing?.deviceLabel || deviceLabel,
      deviceName: existing?.deviceName || existing?.deviceLabel || deviceLabel,
      appVersion,
      registeredAt: existing?.registeredAt || now,
      lastActiveAt: now,
      lastSuccessfulSyncAt: existing?.lastSuccessfulSyncAt ?? null,
      authorized: existing ? existing.authorized !== false : true,
      deviceStatus: existing && existing.authorized === false ? 'revoked' : existing?.deviceStatus || 'active',
      revokedAt: existing?.revokedAt ?? null,
      deletionGeneration,
    };

    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(`${LS_DEVICE_PREFIX}${uid}`, JSON.stringify(reg));
      }
    } catch {}
    void persistToIndexedDb(STORE_DEVICES, [reg]);
    return reg;
  },

  saveCurrentDeviceRegistration(reg: DeviceRegistration): void {
    if (!reg?.ownerUid || !reg.deviceId) return;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(`${LS_DEVICE_PREFIX}${reg.ownerUid}`, JSON.stringify(reg));
      }
    } catch {}
    void persistToIndexedDb(STORE_DEVICES, [reg]);
  },

  touchCurrentDeviceSync(uid: string, syncedAt = Date.now()): void {
    if (!uid || uid.startsWith('guest_')) return;
    const reg = this.getOrCreateDeviceRegistration(uid);
    if (!reg) return;
    const updated: DeviceRegistration = {
      ...reg,
      lastSuccessfulSyncAt: syncedAt,
      lastActiveAt: syncedAt,
    };
    this.saveCurrentDeviceRegistration(updated);
    const list = this.getDeviceListForUid(uid);
    if (list.length > 0) {
      const next = list.map((d) =>
        d.deviceId === updated.deviceId
          ? { ...d, lastSuccessfulSyncAt: syncedAt, lastActiveAt: syncedAt }
          : d
      );
      this.saveDeviceListForUid(uid, next);
    }
  },

  saveDeviceListForUid(uid: string, devices: DeviceRegistration[]): void {
    if (!uid || uid.startsWith('guest_')) return;
    const sanitized = devices.filter((d) => d && d.deviceId && (!d.ownerUid || d.ownerUid === uid));
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(`${LS_DEVICES_LIST_PREFIX}${uid}`, JSON.stringify(sanitized));
      }
    } catch {}
    const currentId = getOrCreateStableDeviceId();
    const mine = sanitized.find((d) => d.deviceId === currentId);
    if (mine) {
      this.saveCurrentDeviceRegistration({ ...mine, ownerUid: uid });
    }
  },

  getDeviceListForUid(uid: string): DeviceRegistration[] {
    if (!uid || uid.startsWith('guest_')) return [];
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(`${LS_DEVICES_LIST_PREFIX}${uid}`);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed;
        }
        const singleRaw = localStorage.getItem(`${LS_DEVICE_PREFIX}${uid}`);
        if (singleRaw) {
          const singleParsed = JSON.parse(singleRaw) as DeviceRegistration;
          if (singleParsed?.deviceId) return [singleParsed];
        }
      }
    } catch {}
    return [];
  },

  // ---- Account Deletion Request State ----
  saveAccountDeletionRequest(req: AccountDeletionRequest): void {
    if (!req?.uid) return;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(`${LS_ACCT_DEL_REQ_PREFIX}${req.uid}`, JSON.stringify(req));
      }
    } catch {}
    void persistToIndexedDb(STORE_ACCOUNT_DELETIONS, [req]);
  },

  getAccountDeletionRequest(uid: string): AccountDeletionRequest | null {
    if (!uid) return null;
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(`${LS_ACCT_DEL_REQ_PREFIX}${uid}`);
        if (raw) return JSON.parse(raw) as AccountDeletionRequest;
      }
    } catch {}
    return null;
  },

  clearAccountDeletionRequest(uid: string): void {
    if (!uid) return;
    const existing = this.getAccountDeletionRequest(uid);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(`${LS_ACCT_DEL_REQ_PREFIX}${uid}`);
      }
    } catch {}
    if (existing?.requestId) {
      void deleteFromIndexedDbByKey(STORE_ACCOUNT_DELETIONS, existing.requestId);
    }
  },

  replaceNormalizedRecordsForUid(ownerUid: string, records: OfflineRoomRecord[]): void {
    if (!ownerUid || ownerUid.startsWith('guest_')) return;
    const map = new Map<string, OfflineRoomRecord>();
    for (const rec of records) {
      if (rec && rec.ownerUid === ownerUid && rec.localKey) {
        map.set(rec.localKey, rec);
      }
    }
    persistUidMapToStorage(ownerUid, map);
  },

  /**
   * Immediately save a local mutation into the Room mirror, durable Sync Queue, & native Android Room DB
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
    operationType?: SyncOperationType;
    operationId?: string;
    restoredFromVersionId?: string;
  }): OfflineRoomRecord | null {
    const { ownerUid, recordId, collectionPath, action, payload } = params;
    if (!ownerUid || ownerUid.startsWith('guest_') || !recordId) return null;

    const module = normalizeSyncModuleName(params.module, recordId, payload);
    const isDelete = action === 'delete';
    const isPermanentDelete = isDelete && Boolean(payload?.permanentlyDeleted);

    // Block resurrecting permanently deleted records from stray updates
    if (!isDelete && this.hasTombstone(ownerUid, module, recordId)) {
      return null;
    }

    const now = coerceFiniteTimestamp(params.updatedAt, Date.now());
    const localKey = makeRoomLocalKey(ownerUid, module, recordId);
    const map = readUidMapFromStorage(ownerUid);
    const existing = map.get(localKey);
    const previousValues = existing && !existing.deleted ? sanitizeForFirestore(existing.payload) : null;
    const existingVersion = coercePositiveVersion(existing?.version, 1);
    const nextVersion =
      typeof params.version === 'number' && Number.isFinite(params.version) && params.version > 0
        ? Math.max(Math.floor(params.version), existingVersion)
        : existing
        ? existingVersion + 1
        : 1;

    const deletionGeneration = this.getDeletionGeneration(ownerUid);
    const opType: SyncOperationType =
      params.operationType ||
      (isPermanentDelete
        ? 'PERMANENT_DELETE'
        : isDelete
        ? 'SOFT_DELETE'
        : existing
        ? 'UPDATE'
        : 'CREATE');
    const operationId = params.operationId || generateOperationId('op');
    const canonicalCollection = mapMdmModuleToCanonicalCollection(module, recordId, payload);

    const rawSanitized = sanitizeForFirestore(payload);
    const sanitizedPayload =
      !isDelete && rawSanitized && typeof rawSanitized === 'object' && !Array.isArray(rawSanitized)
        ? {
            ...rawSanitized,
            recordId,
            ownerUid,
            moduleName: module,
            _version: nextVersion,
            operationId,
            deletionGeneration,
          }
        : isDelete
        ? {
            ...(rawSanitized && typeof rawSanitized === 'object' && !Array.isArray(rawSanitized)
              ? rawSanitized
              : {}),
            id: recordId,
            recordId,
            ownerUid,
            moduleName: module,
            deleted: true,
            _version: nextVersion,
            operationId,
            deletionGeneration,
          }
        : rawSanitized;

    const existingUpdatedAt = existing ? coerceFiniteTimestamp(existing.updatedAt, 0) : 0;
    const createdAt = existing ? coerceFiniteTimestamp(existing.createdAt, now) : now;
    const updatedAt = Math.max(now, existingUpdatedAt);
    const deletionStatus: RecordDeletionStatus = isPermanentDelete
      ? 'permanently_deleted'
      : isDelete
      ? 'soft_deleted'
      : opType === 'RESTORE' || opType === 'VERSION_RESTORE'
      ? 'restored'
      : 'active';

    const record: OfflineRoomRecord = {
      localKey,
      ownerUid,
      module,
      canonicalCollection,
      recordId,
      collectionPath: collectionPath || `users/${ownerUid}/${module}/${recordId}`,
      action,
      payload: sanitizedPayload,
      version: nextVersion,
      deleted: isDelete,
      syncState: 'PENDING_UPLOAD',
      syncStatus: 'WAITING_FOR_INTERNET',
      deletionStatus,
      operationId,
      deletionGeneration,
      retryCount: 0,
      lastError: null,
      createdAt,
      updatedAt,
      syncedAt: existing?.syncedAt ? coerceFiniteTimestamp(existing.syncedAt, now) : null,
    };

    map.set(localKey, record);
    persistUidMapToStorage(ownerUid, map);

    if (isPermanentDelete) {
      this.upsertTombstone({
        recordId,
        ownerUid,
        moduleName: module,
        originalCollection: module,
        originalDocumentId: recordId,
        deletionGeneration,
        deletedAt: updatedAt,
        operationId,
        serverConfirmed: false,
      });
      this.purgeVersionHistoryForRecord(ownerUid, recordId);
    } else if (!isDelete && module !== 'recycle_bin') {
      this.recordVersionSnapshot({
        ownerUid,
        recordId,
        moduleName: module,
        version: nextVersion,
        operationType: opType,
        operationId,
        snapshot: sanitizedPayload,
        previousValues,
        deletionGeneration,
        createdAt: updatedAt,
        restoredFromVersionId: params.restoredFromVersionId,
      });
    }

    this.enqueueSyncOperation({
      operationId,
      ownerUid,
      recordId,
      moduleName: module,
      operationType: opType,
      version: nextVersion,
      deletionGeneration,
      payloadSnapshot: sanitizedPayload,
    });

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
        ? { ...rawSanitized, recordId, ownerUid, moduleName: module, _version: nextVersion }
        : isDelete
        ? { id: recordId, recordId, ownerUid, moduleName: module, deleted: true, _version: nextVersion }
        : rawSanitized;

    const record: OfflineRoomRecord = {
      localKey,
      ownerUid,
      module,
      canonicalCollection: mapMdmModuleToCanonicalCollection(module, recordId, payload),
      recordId,
      collectionPath: resolvedPath,
      action,
      payload: sanitizedPayload,
      version: nextVersion,
      deleted: isDelete,
      syncState: 'LOCAL_SAVED',
      syncStatus: 'SAVED_ON_PHONE',
      deletionStatus: isDelete ? 'soft_deleted' : 'active',
      operationId: generateOperationId('gst'),
      deletionGeneration: 0,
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
    tombstoneMemoryMirror.delete(guestUid);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(getLsKey(guestUid));
        localStorage.removeItem(`${LS_TOMBSTONE_PREFIX}${guestUid}`);
      }
    } catch {}
    await purgeStoreByIndex(STORE_NAME, 'ownerUid', guestUid);
    await purgeStoreByIndex(STORE_TOMBSTONES, 'ownerUid', guestUid);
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
      syncStatus: 'SYNCING',
    });
    persistUidMapToStorage(ownerUid, map);

    if (rec.operationId) {
      this.updateQueueOperationStatus(ownerUid, rec.operationId, 'processing');
    }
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
      syncStatus: 'SYNCED_TO_CLOUD',
      retryCount: 0,
      lastError: null,
      syncedAt,
    });
    persistUidMapToStorage(ownerUid, map);

    if (rec.operationId) {
      this.updateQueueOperationStatus(ownerUid, rec.operationId, 'completed');
    }
    // Also mark any matching pending/processing queue ops for this record completed
    const q = readSyncQueueForUid(ownerUid);
    let qChanged = false;
    const nextQ = q.map((op) => {
      if (
        op.recordId === rec.recordId &&
        op.moduleName === rec.module &&
        op.version <= rec.version &&
        (op.status === 'pending' || op.status === 'processing' || op.status === 'failed')
      ) {
        qChanged = true;
        return { ...op, status: 'completed' as const, updatedAt: syncedAt, lastError: null };
      }
      return op;
    });
    if (qChanged) {
      persistSyncQueueForUid(ownerUid, nextQ);
    }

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
    const nextRetry = (rec.retryCount || 0) + 1;
    map.set(localKey, {
      ...rec,
      syncState: 'FAILED',
      syncStatus: 'SYNC_FAILED',
      retryCount: nextRetry,
      lastError: errorMessage,
    });
    persistUidMapToStorage(ownerUid, map);

    const delayMs = Math.min(2000 * Math.pow(2, Math.min(nextRetry - 1, 5)), 60_000);
    if (rec.operationId) {
      this.updateQueueOperationStatus(ownerUid, rec.operationId, 'failed', errorMessage, delayMs);
    }
  },

  /**
   * Merge a cloud-downloaded record (including delete tombstones) into the local Room mirror safely:
   * - Enforces ownerUid match
   * - Rejects permanently deleted tombstoned records
   * - Compares updatedAt + version deterministically
   * - Never overwrites newer unsynced local mutations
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
    deletionGeneration?: number;
  }): boolean {
    const { ownerUid, recordId, collectionPath, payload } = params;
    if (!ownerUid || ownerUid.startsWith('guest_') || !recordId) return false;
    if (payload?.ownerUid && payload.ownerUid !== ownerUid) {
      return false;
    }

    const module = normalizeSyncModuleName(params.module, recordId, payload);
    const isDelete =
      params.action === 'delete' || params.deleted === true || payload?.deleted === true;

    // Never resurrect records permanently deleted locally or stale from older deletion generations / pre-deletion timestamps
    if (!isDelete && this.hasTombstone(ownerUid, module, recordId)) {
      return false;
    }
    const localGen = this.getDeletionGeneration(ownerUid);
    if (
      !isDelete &&
      typeof params.deletionGeneration === 'number' &&
      params.deletionGeneration < localGen
    ) {
      return false;
    }

    const updatedAt = coerceFiniteTimestamp(params.updatedAt, Date.now());
    const deletedBeforeAt = this.getDeletedBeforeAt(ownerUid);
    if (!isDelete && deletedBeforeAt > 0 && updatedAt <= deletedBeforeAt) {
      return false;
    }
    const remoteVersion = coercePositiveVersion(params.version ?? payload?._version, 1);

    const localKey = makeRoomLocalKey(ownerUid, module, recordId);
    const map = readUidMapFromStorage(ownerUid);
    const existing = map.get(localKey);

    if (existing && isUnsyncedState(existing.syncState)) {
      const existingTs = coerceFiniteTimestamp(existing.updatedAt, 0);
      const existingVer = coercePositiveVersion(existing.version, 1);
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
      canonicalCollection: mapMdmModuleToCanonicalCollection(module, recordId, payload),
      recordId,
      collectionPath: collectionPath || `users/${ownerUid}/${module}/${recordId}`,
      action: isDelete ? 'delete' : 'set',
      payload:
        payload && typeof payload === 'object'
          ? { ...payload, recordId, ownerUid, _version: remoteVersion, ...(isDelete ? { deleted: true } : {}) }
          : payload,
      version: remoteVersion,
      deleted: isDelete,
      syncState: 'SYNCED',
      syncStatus: 'SYNCED_TO_CLOUD',
      deletionStatus: isDelete ? 'soft_deleted' : 'active',
      operationId: payload?.operationId || existing?.operationId,
      deletionGeneration: params.deletionGeneration ?? localGen,
      retryCount: 0,
      lastError: null,
      createdAt: existing ? coerceFiniteTimestamp(existing.createdAt, updatedAt) : updatedAt || now,
      updatedAt: updatedAt || now,
      syncedAt: now,
    });
    persistUidMapToStorage(ownerUid, map);
    return true;
  },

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
          canonicalCollection: mapMdmModuleToCanonicalCollection(normModule, rec.recordId, safePayload),
          collectionPath:
            !rec.collectionPath || moduleChanged
              ? `users/${ownerUid}/${normModule}/${rec.recordId}`
              : rec.collectionPath,
          payload: safePayload,
          version: safeVersion,
          createdAt: safeCreatedAt,
          updatedAt: safeUpdatedAt,
          syncState: rec.syncState === 'SYNCING' ? 'PENDING_UPLOAD' : rec.syncState,
          syncStatus:
            rec.syncState === 'SYNCING'
              ? 'WAITING_FOR_INTERNET'
              : mapStateToCanonicalStatus(rec.syncState),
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

  recoverStuckSyncingRecords(ownerUid: string): number {
    if (!ownerUid || ownerUid.startsWith('guest_')) return 0;
    const map = readUidMapFromStorage(ownerUid);
    let recovered = 0;
    map.forEach((rec, key) => {
      if (rec.syncState === 'SYNCING') {
        map.set(key, { ...rec, syncState: 'PENDING_UPLOAD', syncStatus: 'WAITING_FOR_INTERNET' });
        recovered += 1;
      }
    });
    if (recovered > 0) {
      persistUidMapToStorage(ownerUid, map);
    }

    // Also recover stuck processing operations in the persistent Sync Queue
    const q = readSyncQueueForUid(ownerUid);
    let qRecovered = false;
    const nextQ = q.map((op) => {
      if (op.status === 'processing') {
        qRecovered = true;
        return { ...op, status: 'pending' as const, updatedAt: Date.now() };
      }
      return op;
    });
    if (qRecovered) {
      persistSyncQueueForUid(ownerUid, nextQ);
    }

    return recovered;
  },

  removeRecordByKey(ownerUid: string, localKey: string): boolean {
    if (!ownerUid || ownerUid.startsWith('guest_') || !localKey) return false;
    const map = readUidMapFromStorage(ownerUid);
    if (!map.has(localKey)) return false;
    map.delete(localKey);
    persistUidMapToStorage(ownerUid, map);
    return true;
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
      queueMemoryMirror.delete(uid);
      tombstoneMemoryMirror.delete(uid);
      versionMemoryMirror.delete(uid);
    } else {
      memoryMirror.clear();
      queueMemoryMirror.clear();
      tombstoneMemoryMirror.clear();
      versionMemoryMirror.clear();
    }
  },

  /**
   * Permanently purges local Room mirror records, sync queue, version history,
   * devices, and optionally tombstones belonging strictly to `uid`.
   * Preserves `account_deletion_requests` when `preserveDeletionRequest` is true
   * so offline account data wipe continues when connectivity returns.
   */
  async purgeUidLocalData(
    uid: string,
    options?: { clearTombstones?: boolean; preserveDeletionRequest?: boolean }
  ): Promise<void> {
    if (!uid || uid.startsWith('guest_')) return;
    memoryMirror.delete(uid);
    queueMemoryMirror.delete(uid);
    versionMemoryMirror.delete(uid);
    if (options?.clearTombstones) {
      tombstoneMemoryMirror.delete(uid);
    }

    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(getLsKey(uid));
        localStorage.removeItem(`${LS_QUEUE_PREFIX}${uid}`);
        localStorage.removeItem(`${LS_VERSION_PREFIX}${uid}`);
        localStorage.removeItem(`${LS_DEVICE_PREFIX}${uid}`);
        localStorage.removeItem(`${LS_DEVICES_LIST_PREFIX}${uid}`);
        if (options?.clearTombstones) {
          localStorage.removeItem(`${LS_TOMBSTONE_PREFIX}${uid}`);
        }
        if (!options?.preserveDeletionRequest) {
          localStorage.removeItem(`${LS_ACCT_DEL_REQ_PREFIX}${uid}`);
        }
      }
    } catch {}

    await purgeStoreByIndex(STORE_NAME, 'ownerUid', uid);
    await purgeStoreByIndex(STORE_SYNC_QUEUE, 'ownerUid', uid);
    await purgeStoreByIndex(STORE_VERSION_HISTORY, 'ownerUid', uid);
    await purgeStoreByIndex(STORE_DEVICES, 'ownerUid', uid);
    if (options?.clearTombstones) {
      await purgeStoreByIndex(STORE_TOMBSTONES, 'ownerUid', uid);
    }
    if (!options?.preserveDeletionRequest) {
      await purgeStoreByIndex(STORE_ACCOUNT_DELETIONS, 'uid', uid);
    }

    try {
      if (typeof window !== 'undefined' && window.AndroidSync?.purgeUserLocalData) {
        window.AndroidSync.purgeUserLocalData(uid);
      }
    } catch {}
  },

  /**
   * Hydrates records, tombstones, and sync queue entries from IndexedDB into the
   * in-memory mirror for `ownerUid`. Ensures accounts with >350 synced records
   * (beyond the localStorage quick-cache cap) retain complete local availability
   * across app reloads without waiting for a cloud round-trip.
   */
  async hydrateUidFromIndexedDb(ownerUid: string): Promise<number> {
    if (!ownerUid || ownerUid.startsWith('guest_')) return 0;
    const db = await openIdb();
    if (!db) return 0;

    const readStoreForUid = <T = any>(storeName: string, indexName: string): Promise<T[]> =>
      new Promise((resolve) => {
        if (!db.objectStoreNames.contains(storeName)) {
          resolve([]);
          return;
        }
        try {
          const tx = db.transaction(storeName, 'readonly');
          const req = tx.objectStore(storeName).index(indexName).getAll(IDBKeyRange.only(ownerUid));
          req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
          req.onerror = () => resolve([]);
        } catch {
          resolve([]);
        }
      });

    const [idbTombstones, idbRecords, idbQueue] = await Promise.all([
      readStoreForUid<PermanentDeletionTombstone>(STORE_TOMBSTONES, 'ownerUid'),
      readStoreForUid<OfflineRoomRecord>(STORE_NAME, 'ownerUid'),
      readStoreForUid<SyncOperation>(STORE_SYNC_QUEUE, 'ownerUid'),
    ]);

    if (idbTombstones.length > 0) {
      const tMap = readTombstonesForUid(ownerUid);
      let tAdded = false;
      for (const rawT of idbTombstones) {
        if (!rawT || rawT.ownerUid !== ownerUid || !rawT.recordId) continue;
        const tKey =
          rawT.tombstoneKey ||
          makeTombstoneKey(ownerUid, rawT.moduleName || 'savedRecords', rawT.recordId);
        if (!tMap.has(tKey)) {
          tMap.set(tKey, { ...rawT, tombstoneKey: tKey, permanent: true });
          tAdded = true;
        }
      }
      if (tAdded) {
        tombstoneMemoryMirror.set(ownerUid, tMap);
      }
    }

    if (idbQueue.length > 0) {
      const curQ = readSyncQueueForUid(ownerUid);
      const seenOps = new Set(curQ.map((op) => op.operationId));
      const mergedQ = [...curQ];
      let qChanged = false;
      for (const rawOp of idbQueue) {
        if (!rawOp || rawOp.ownerUid !== ownerUid || !rawOp.operationId) continue;
        if (!seenOps.has(rawOp.operationId)) {
          seenOps.add(rawOp.operationId);
          mergedQ.push(rawOp);
          qChanged = true;
        }
      }
      if (qChanged) {
        mergedQ.sort((a, b) => a.createdAt - b.createdAt);
        queueMemoryMirror.set(ownerUid, mergedQ);
      }
    }

    let hydratedCount = 0;
    if (idbRecords.length > 0) {
      const map = readUidMapFromStorage(ownerUid);
      const deletedBeforeAt = this.getDeletedBeforeAt(ownerUid);
      for (const rawRec of idbRecords) {
        if (!rawRec || rawRec.ownerUid !== ownerUid || !rawRec.localKey) continue;
        const rec = normalizeStoredRecord(rawRec);
        if (deletedBeforeAt > 0 && rec.updatedAt <= deletedBeforeAt && rec.syncState === 'SYNCED') {
          continue;
        }
        if (this.hasTombstone(ownerUid, String(rec.module), rec.recordId) && !rec.deleted) {
          continue;
        }
        const existing = map.get(rec.localKey);
        if (!existing) {
          map.set(rec.localKey, rec);
          hydratedCount += 1;
        } else {
          const recIsUnsynced = isUnsyncedState(rec.syncState);
          const existingIsUnsynced = isUnsyncedState(existing.syncState);
          if (
            (recIsUnsynced && !existingIsUnsynced) ||
            (rec.updatedAt > existing.updatedAt && rec.version >= existing.version)
          ) {
            map.set(rec.localKey, rec);
            hydratedCount += 1;
          }
        }
      }
      if (hydratedCount > 0) {
        memoryMirror.set(ownerUid, map);
      }
    }

    return hydratedCount;
  },
};
