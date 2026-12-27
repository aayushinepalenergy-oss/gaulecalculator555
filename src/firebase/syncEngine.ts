/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GHAULE CALCULATOR — OFFLINE-FIRST TO MY FIREBASE CENTRAL CLOUD SYNC ENGINE
 *
 * Architecture Guarantees:
 * 1. Google Login is strictly for authentication & user UID identification (`profile` + `email`).
 * 2. MY Firebase (Cloud Firestore + Firebase Storage) is the central cloud storage for all
 *    authenticated users' data, strictly isolated per UID under `users/{uid}/{module}/{recordId}`.
 * 3. Every local mutation saves FIRST to Android Room / IndexedDB mirror as `PENDING_UPLOAD`
 *    (100% offline capable, survives logout & phone/app restarts, never deleted before confirmed sync).
 * 4. When online, records sync automatically to MY Firebase Firestore + Storage with retry,
 *    incremental pulls, real-time multi-device `onSnapshot` listeners, and conflict protection.
 * 5. Zero private user data or backups are stored in users' personal Google Drive.
 */

import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  where,
  writeBatch,
  QueryDocumentSnapshot,
  Unsubscribe,
} from 'firebase/firestore';
import { db, auth, checkFirestoreDatabaseAvailability } from './config';
import { connectionMonitor } from './connectionMonitor';
import { resolveRecordAttachmentsForCloud, deleteAllUserStorageFiles } from './storageUploader';
import {
  buildSanitizedUserRecordEnvelope,
  coerceFiniteTimestamp,
  coercePositiveVersion,
  isGlobalAuthFailure,
  normalizeSyncModuleName,
  sanitizeForFirestore,
  sanitizeRecordIdForFirestore,
  sanitizeUserAccountPayload,
} from './firestoreSanitizer';
import { CURRENT_APP_VERSION } from '../utils/appConfigManager';
import {
  offlineRoomDb,
  makeRoomLocalKey,
  OfflineRoomRecord,
  computeOfflineStatusLabel,
  computeBackupStatusLabel,
} from '../utils/offlineRoomDb';
import { userDriveCrypto } from '../security/userDriveCrypto';
import { securityAuditLogger } from '../utils/securityAuditLogger';
import { reportAppError } from '../utils/errorSystem';
import { emitUnifiedNotification } from '../utils/unifiedNotifications';
import {
  NoteItem,
  CalculationHistoryItem,
  CustomerItem,
  MilkDiaryEntry,
  ByajLedgerEntry,
  KhetJotaiRecord,
  CarBookingRecord,
  UserProfile,
  SyncStatus,
  SyncModuleName,
  SyncStatusSummary,
  PendingSyncItem,
  RestoreStatusState,
} from '../types';
import {
  applyRemoteRecycleBinEnvelope,
  autoPurgeExpiredRecycleBin,
  getRecycleBinItems,
  isPermanentlyDeletedTombstone,
  isRecordActiveInRecycleBin,
  retryPendingStorageCleanup,
} from '../utils/recycleBinEngine';
import { DataManagerDashboardMetrics, VersionHistoryEntry } from '../utils/mdmTypes';
import { isCurrentDeviceRevoked, MAX_ACTIVE_DEVICES_PER_ACCOUNT } from '../utils/deviceManager';
import { cloudBackupManager } from '../utils/cloudBackupManager';
import { getCurrentMdmSchemaVersion, getLatestMigrationReport } from '../utils/schemaMigration';
import { clearStorageMonitorCache, getCachedStorageReport, invalidateAllStorageCaches } from '../utils/storageMonitor';
import { notifyBackendStorageCacheInvalidation } from '../utils/firebaseUsageEstimator';
import { keyEscrowManager } from '../security/keyEscrowManager';

export type DataUpdateCategory =
  | 'notes'
  | 'history'
  | 'customers'
  | 'milkDiary'
  | 'byaj'
  | 'branding'
  | 'settings'
  | 'milkManagement'
  | 'hamroPasal'
  | 'bankInvestment'
  | 'privateProfile'
  | 'ramNaamJaap'
  | 'khetJotai'
  | 'carBooking'
  | 'universalBills'
  | 'calendarReminders'
  | 'recycleBin';

export interface CloudPullResult {
  notes: NoteItem[];
  history: CalculationHistoryItem[];
  customers: CustomerItem[];
  milkDiary: MilkDiaryEntry[];
  byajLedger: ByajLedgerEntry[];
  khetJotai: KhetJotaiRecord[];
  carBookings?: CarBookingRecord[];
  universalBills?: any[];
  calendarReminders?: any[];
  recycleBin?: Array<{ recordId: string; data: any; isDelete: boolean }>;
  ramNaamJaapSessions?: {
    sitaram: any[];
    radhe_radhe: any[];
  };
  ramNaamJaapSettings?: {
    sitaram?: any;
    radhe_radhe?: any;
  };
  branding?: Record<string, any>;
  settings?: Record<string, any>;
  bankInvestment?: Record<string, any>;
  milkManagement?: Record<string, any>;
  privateProfile?: Record<string, any>;
  pasalRecords?: Array<{ id: string; data: any }>;
  deletedIds?: Array<{ module: string; id: string }>;
  pulledCount: number;
  undecryptableCount: number;
}

export interface TestFirestoreTransport {
  writeRecord: (
    uid: string,
    module: string,
    recordId: string,
    envelope: Record<string, any>
  ) => Promise<void>;
  listModuleRecords: (
    uid: string,
    module: string,
    modifiedAfterMs?: number
  ) => Promise<Array<Record<string, any>>>;
  deleteRecord?: (
    uid: string,
    module: string,
    recordId: string
  ) => Promise<void>;
  deleteUserRoot?: (uid: string) => Promise<void>;
}

type SyncListener = (status: SyncStatus, lastSyncedTime?: number, pendingCount?: number) => void;
type SyncSummaryListener = (summary: SyncStatusSummary) => void;
type DataUpdateCallback = (type: DataUpdateCategory) => void;

const RETRY_DELAYS_MS = [5000, 15000, 30000, 60000];
const SYNC_HEARTBEAT_INTERVAL_MS = 25000;
const UPLOAD_CONCURRENCY = 4;
const QUERY_BATCH_CONCURRENCY = 5;
const FIRESTORE_PAGE_SIZE = 400;
const LAST_PULL_PREFIX = 'ghaule_firebase_last_pull_v1_';
const LAST_BACKUP_PREFIX = 'ghaule_firebase_last_backup_v1_';

let firestoreReadOps = 0;
let firestoreWriteOps = 0;
let firestoreLatencyTotalMs = 0;
let firestoreLatencySamples = 0;

export function recordFirestoreOpMetric(kind: 'read' | 'write', durationMs: number): void {
  if (kind === 'read') firestoreReadOps += 1;
  else firestoreWriteOps += 1;
  if (Number.isFinite(durationMs) && durationMs >= 0) {
    firestoreLatencyTotalMs += durationMs;
    firestoreLatencySamples += 1;
  }
}

export function getFirestoreSessionTelemetry(): {
  reads: number;
  writes: number;
  avgQueryMs: number;
  samples: number;
} {
  return {
    reads: firestoreReadOps,
    writes: firestoreWriteOps,
    avgQueryMs:
      firestoreLatencySamples > 0 ? Math.round(firestoreLatencyTotalMs / firestoreLatencySamples) : 0,
    samples: firestoreLatencySamples,
  };
}

async function processInChunks<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = [];
  const step = Math.max(1, concurrency);
  for (let i = 0; i < items.length; i += step) {
    const chunk = items.slice(i, i + step);
    const settled = await Promise.all(chunk.map((item) => worker(item)));
    results.push(...settled);
  }
  return results;
}

const USER_SYNC_MODULES = [
  'recycle_bin',
  'recycleBin',
  'invoices',
  'notes',
  'history',
  'calculations',
  'savedRecords',
  'customers',
  'transactions',
  'khata',
  'dairy',
  'milkRecords',
  'milkDiary',
  'byaj',
  'byajLedger',
  'gold_silver',
  'goldSilver',
  'shop',
  'bank',
  'income_expense',
  'incomeExpense',
  'tractor',
  'documents',
  'hamroPasal',
  'milkManagement',
  'bankInvestment',
  'ramNaamJaap',
  'settings',
  'branding',
  'privateProfile',
] as const;

function sanitizeRecordId(rawId: string): string {
  return sanitizeRecordIdForFirestore(rawId);
}

function getTestTransport(): TestFirestoreTransport | null {
  const t = (globalThis as any).__GHAULE_TEST_FIRESTORE_TRANSPORT__;
  return t && typeof t.writeRecord === 'function' && typeof t.listModuleRecords === 'function' ? t : null;
}

export async function fetchPaginatedUserModuleRecords(
  uid: string,
  moduleName: string,
  pageSize = 20,
  cursorDoc: QueryDocumentSnapshot | null = null
): Promise<{
  items: Array<Record<string, any>>;
  lastDoc: QueryDocumentSnapshot | null;
  hasMore: boolean;
}> {
  if (!uid || uid.startsWith('guest_')) {
    return { items: [], lastDoc: null, hasMore: false };
  }
  const safeLimit = Math.min(Math.max(1, pageSize), FIRESTORE_PAGE_SIZE);
  const colRef = collection(db, 'users', uid, moduleName);
  const startedAt = Date.now();
  const constraints: any[] = [orderBy('updatedAt', 'desc')];
  if (cursorDoc) constraints.push(startAfter(cursorDoc));
  constraints.push(limit(safeLimit));
  let snap;
  try {
    snap = await getDocs(query(colRef, ...constraints));
  } catch {
    const fallbackConstraints: any[] = [];
    if (cursorDoc) fallbackConstraints.push(startAfter(cursorDoc));
    fallbackConstraints.push(limit(safeLimit));
    snap = await getDocs(query(colRef, ...fallbackConstraints));
  }
  recordFirestoreOpMetric('read', Date.now() - startedAt);
  const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const lastDoc = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
  return {
    items,
    lastDoc,
    hasMore: snap.docs.length >= safeLimit,
  };
}

class SyncEngine {
  private listeners: Set<SyncListener> = new Set();
  private summaryListeners: Set<SyncSummaryListener> = new Set();
  private dataUpdateCallbacks: Set<DataUpdateCallback> = new Set();
  private currentStatus: SyncStatus =
    typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'synced';
  private lastSyncedTime: number = 0;
  private lastSyncedTimeByUid = new Map<string, number>();
  private lastFailedSyncAtByUid = new Map<string, number>();
  private undecryptableCountByUid = new Map<string, number>();
  private lastErrorMessage: string | null = null;
  private restoreStatusByUid = new Map<string, RestoreStatusState>();
  private restoreMessageByUid = new Map<string, string | null>();
  private activeSyncUid: string | null = null;
  private syncEpoch: number = 0;
  private nativeOnlineOverride: boolean | null = null;
  private syncHeartbeatTimer: any = null;
  private retryTimer: any = null;
  private flushInFlight: Promise<void> | null = null;
  private pendingFollowupFlushUid: string | null = null;
  private liveSnapshotUnsubs: Unsubscribe[] = [];
  private backfilledUids = new Set<string>();
  private syncedProfileUids = new Set<string>();

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        this.nativeOnlineOverride = true;
        this.handleConnectivityRestored();
      });

      window.addEventListener('offline', () => {
        this.nativeOnlineOverride = false;
        this.currentStatus = 'offline';
        this.notifyListeners();
      });

      window.onAndroidConnectivityChanged = (isOnline: boolean) => {
        const online = Boolean(isOnline);
        this.nativeOnlineOverride = online;
        connectionMonitor.setNativeOnlineState(online);
        if (online) {
          this.handleConnectivityRestored();
        } else {
          this.currentStatus = 'offline';
          this.notifyListeners();
        }
      };

      window.onAndroidSyncStateChanged = (rawStatus: any) => {
        try {
          const parsed = typeof rawStatus === 'string' ? JSON.parse(rawStatus) : rawStatus;
          const uid = parsed?.uid || this.activeSyncUid || this.getAuthenticatedUid();
          if (uid && !uid.startsWith('guest_')) {
            this.reconcileFromNativeRoom(uid);
          } else {
            this.notifyListeners();
          }
        } catch {
          this.notifyListeners();
        }
      };

      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            const uid = this.activeSyncUid || this.getAuthenticatedUid();
            if (uid && !uid.startsWith('guest_')) {
              this.reconcileFromNativeRoom(uid);
              if (this.isOnline()) {
                void this.flushPendingQueue(uid);
              }
            }
          }
        });
      }

      connectionMonitor.subscribe((health) => {
        const uid = this.activeSyncUid;
        const counts = offlineRoomDb.getCounts(uid);
        if (health.state === 'connected' && this.currentStatus !== 'syncing') {
          if (
            uid &&
            counts.pending + counts.failed > 0 &&
            this.isAuthorizedFirebaseUser(uid)
          ) {
            void this.flushPendingQueue(uid);
          } else {
            this.currentStatus = counts.failed > 0 ? 'error' : counts.pending > 0 ? 'pending' : 'synced';
            this.notifyListeners();
          }
        } else if (health.state === 'offline') {
          this.currentStatus = 'offline';
          this.notifyListeners();
        } else if (health.state === 'error' && this.currentStatus !== 'syncing') {
          this.currentStatus = counts.pending > 0 ? 'pending' : 'error';
          this.notifyListeners();
        }
      });

      window.addEventListener('storage', (e) => {
        if (!e.key) return;
        if (e.key.includes('notes')) this.notifyDataUpdate('notes');
        else if (e.key.includes('calc_history')) this.notifyDataUpdate('history');
        else if (e.key.includes('customers')) this.notifyDataUpdate('customers');
        else if (e.key.includes('bank_investment')) this.notifyDataUpdate('bankInvestment');
        else if (e.key.includes('pasal_')) this.notifyDataUpdate('hamroPasal');
        else if (e.key.includes('milk_')) this.notifyDataUpdate('milkManagement');
        else if (e.key.includes('khet_jotai')) this.notifyDataUpdate('khetJotai');
        else if (e.key.includes('car_booking')) this.notifyDataUpdate('carBooking');
      });
    }
  }

  public setFirestoreTransportForTesting(transport: TestFirestoreTransport | null) {
    (globalThis as any).__GHAULE_TEST_FIRESTORE_TRANSPORT__ = transport;
  }

  private getAuthenticatedUid(): string | null {
    const testUid = (globalThis as any).__GHAULE_TEST_AUTH_UID__;
    if (typeof testUid === 'string' && testUid) return testUid;
    if (auth.currentUser?.uid) return auth.currentUser.uid;
    if (typeof window !== 'undefined') {
      try {
        const nativeUid = (window as any).AndroidAuth?.getActiveUid?.();
        if (typeof nativeUid === 'string' && nativeUid.trim()) {
          return nativeUid.trim();
        }
      } catch {}
    }
    return null;
  }

  private isAuthorizedFirebaseUser(uid: string): boolean {
    if (!uid || uid.startsWith('guest_')) return false;
    const testUid = (globalThis as any).__GHAULE_TEST_AUTH_UID__;
    if (!testUid && auth.currentUser?.uid === uid && auth.currentUser?.isAnonymous) {
      return false;
    }
    const liveUid = this.getAuthenticatedUid();
    return Boolean(liveUid && liveUid === uid);
  }

  private hasTestSyncHook(): boolean {
    return Boolean(
      (globalThis as any).__GHAULE_TEST_FIRESTORE_TRANSPORT__ ||
        (globalThis as any).__GHAULE_TEST_AUTH_UID__
    );
  }

  public isUsingTestTransport(): boolean {
    return Boolean(getTestTransport());
  }

  public getTestTransportForVerification() {
    return getTestTransport();
  }

  private canUseWebFirestoreSdk(uid: string): boolean {
    if (!uid || uid.startsWith('guest_')) return false;
    if (getTestTransport()) return true;
    const testUid = (globalThis as any).__GHAULE_TEST_AUTH_UID__;
    if (typeof testUid === 'string' && testUid === uid) return true;
    return Boolean(auth.currentUser?.uid === uid && !auth.currentUser?.isAnonymous);
  }

  public isOnline(): boolean {
    if ((globalThis as any).__GHAULE_OFFLINE_TEST__) return false;
    if (this.nativeOnlineOverride !== null) return this.nativeOnlineOverride;
    if (typeof window !== 'undefined') {
      try {
        const nativeOnline = (window as any).AndroidSharedHisab?.isNetworkConnected?.();
        if (typeof nativeOnline === 'boolean') return nativeOnline;
      } catch {}
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
    return true;
  }

  private getLastPullTimestamp(uid: string): number {
    if (typeof localStorage === 'undefined' || !uid) return 0;
    try {
      return Number(localStorage.getItem(`${LAST_PULL_PREFIX}${uid}`) || '0') || 0;
    } catch {
      return 0;
    }
  }

  private setLastPullTimestamp(uid: string, ts: number) {
    if (typeof localStorage === 'undefined' || !uid) return;
    try {
      localStorage.setItem(`${LAST_PULL_PREFIX}${uid}`, String(ts));
    } catch {}
  }

  public getLastBackupTimestamp(uid: string): number {
    if (typeof localStorage === 'undefined' || !uid) return 0;
    try {
      return Number(localStorage.getItem(`${LAST_BACKUP_PREFIX}${uid}`) || '0') || 0;
    } catch {
      return 0;
    }
  }

  public recordBackupCreated(uid: string, ts = Date.now()): void {
    if (!uid || uid.startsWith('guest_')) return;
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(`${LAST_BACKUP_PREFIX}${uid}`, String(ts));
      } catch {}
    }
    this.notifyListeners();
  }

  private handleConnectivityRestored() {
    const uid = this.activeSyncUid || this.getAuthenticatedUid();
    if (uid && !uid.startsWith('guest_')) {
      this.reconcileFromNativeRoom(uid);
      const counts = offlineRoomDb.getCounts(uid);
      this.currentStatus = counts.pending + counts.failed > 0 ? 'pending' : 'synced';
    } else {
      this.currentStatus = 'synced';
    }
    this.notifyListeners();
    connectionMonitor.scheduleReconnect(0);
    if (uid && !uid.startsWith('guest_')) {
      const pendingDel = offlineRoomDb.getAccountDeletionRequest(uid);
      if (
        pendingDel &&
        (pendingDel.state === 'Waiting for Internet' ||
          pendingDel.state === 'Request Submitted' ||
          pendingDel.state === 'Deletion in Progress' ||
          pendingDel.state === 'Partial Failure')
      ) {
        void import('../utils/accountDataDeletion')
          .then((m) => m.resumePendingAccountDeletion(uid))
          .catch(() => {});
        return;
      }
      void this.flushPendingQueue(uid);
      this.startLiveMultiDeviceSync(uid);
    }
  }

  public subscribe(listener: SyncListener): () => void {
    this.listeners.add(listener);
    const pendingCount = this.getPendingCount();
    listener(this.currentStatus, this.lastSyncedTime, pendingCount);
    return () => this.listeners.delete(listener);
  }

  public subscribeSummary(listener: SyncSummaryListener): () => void {
    this.summaryListeners.add(listener);
    listener(this.getStatusSummary());
    return () => this.summaryListeners.delete(listener);
  }

  public onDataUpdate(callback: DataUpdateCallback): () => void {
    this.dataUpdateCallbacks.add(callback);
    return () => this.dataUpdateCallbacks.delete(callback);
  }

  public notifyDataUpdate(type: DataUpdateCategory) {
    this.dataUpdateCallbacks.forEach((cb) => {
      try {
        cb(type);
      } catch {}
    });
  }

  public getStatus(): SyncStatus {
    if (!this.isOnline()) return 'offline';
    return this.currentStatus;
  }

  public getLastSyncedTime(): number {
    return this.lastSyncedTime;
  }

  public setActiveUserUid(uid: string | null) {
    const nextUid = uid && !uid.startsWith('guest_') ? uid : null;
    if (this.activeSyncUid && this.activeSyncUid !== nextUid) {
      this.cancelAndIsolateForAccountSwitch(this.activeSyncUid);
    }
    this.activeSyncUid = nextUid;
    if (this.activeSyncUid) {
      const uidForHydration = this.activeSyncUid;
      offlineRoomDb.recoverStuckSyncingRecords(uidForHydration);
      offlineRoomDb.repairQueuedRecordsForUid(uidForHydration);
      this.reconcileFromNativeRoom(uidForHydration);
      void offlineRoomDb.hydrateUidFromIndexedDb(uidForHydration).then((hydratedCount) => {
        if (hydratedCount > 0 && this.activeSyncUid === uidForHydration) {
          this.notifyListeners();
          const hydratedCats = new Set<DataUpdateCategory>();
          for (const rec of offlineRoomDb.getRecordsForUid(uidForHydration)) {
            const mod = String(rec.module || '');
            if (
              mod === 'notes' ||
              mod === 'history' ||
              mod === 'customers' ||
              mod === 'milkDiary' ||
              mod === 'byaj' ||
              mod === 'khetJotai' ||
              mod === 'carBooking' ||
              mod === 'universalBills' ||
              mod === 'recycleBin' ||
              mod === 'hamroPasal' ||
              mod === 'bankInvestment' ||
              mod === 'milkManagement'
            ) {
              hydratedCats.add(mod as DataUpdateCategory);
            }
          }
          hydratedCats.forEach((cat) => this.notifyDataUpdate(cat));
        }
      });
    }
    this.notifyListeners();
  }

  /**
   * Immediately aborts any in-flight cloud sync or background WorkManager job belonging
   * to `previousUid`, clears in-memory caches, and increments `syncEpoch` so stale loops
   * cannot read/write across an account boundary. Does NOT delete cloud or encrypted Room data.
   */
  public cancelAndIsolateForAccountSwitch(previousUid?: string | null): void {
    this.syncEpoch += 1;
    this.stopLiveMultiDeviceSync();
    this.flushInFlight = null;
    if (previousUid && !previousUid.startsWith('guest_')) {
      this.backfilledUids.delete(previousUid);
      this.syncedProfileUids.delete(previousUid);
      offlineRoomDb.clearUidMemoryCache(previousUid);
      userDriveCrypto.clearMemoryCache(previousUid);
    } else {
      this.backfilledUids.clear();
      this.syncedProfileUids.clear();
      offlineRoomDb.clearUidMemoryCache();
      userDriveCrypto.clearMemoryCache();
    }
    try {
      if (typeof window !== 'undefined') {
        window.AndroidSync?.cancelSyncWork?.();
      }
    } catch {}
  }

  /**
   * Reconciles background WorkManager Room DB updates & pulled Firebase records back into
   * the JS Room mirror and module localStorage keys inside the Android APK WebView.
   */
  public reconcileFromNativeRoom(uid: string): { updatedStates: number; mergedRecords: number } {
    const summary = { updatedStates: 0, mergedRecords: 0 };
    if (!uid || uid.startsWith('guest_') || typeof window === 'undefined') return summary;
    const rawJson = window.AndroidSync?.getAllRecordsJson?.(uid);
    if (!rawJson) return summary;

    let nativeRecords: any[] = [];
    try {
      const parsed = JSON.parse(rawJson);
      if (!Array.isArray(parsed)) return summary;
      nativeRecords = parsed;
    } catch {
      return summary;
    }

    const existingMap = new Map(offlineRoomDb.getRecordsForUid(uid).map((r) => [r.localKey, r]));
    const changedCategories = new Set<DataUpdateCategory>();
    const lsUpdates = new Map<string, Array<{ id: string; data: any; deleted: boolean; module: string }>>();
    const deferredBankInvestments: any[] = [];
    const deferredMilkManagements: any[] = [];
    const deferredPasalChanges: Array<{ type: 'modified' | 'removed'; id: string; data: any }> = [];

    const queueLsMerge = (suffix: string, id: string, data: any, deleted: boolean, mod: string) => {
      const arr = lsUpdates.get(suffix) || [];
      arr.push({ id, data, deleted, module: mod });
      lsUpdates.set(suffix, arr);
    };

    for (const nRec of nativeRecords) {
      if (!nRec || nRec.ownerUid !== uid || !nRec.recordId) continue;
      const mod = String(nRec.module || 'notes');
      const recId = String(nRec.recordId);
      const localKey = String(nRec.localKey || makeRoomLocalKey(uid, mod, recId));
      const action: 'set' | 'delete' =
        String(nRec.action || '').toUpperCase() === 'DELETE' || nRec.deleted ? 'delete' : 'set';
      const syncState = String(nRec.syncState || '');
      const updatedAt = Number(nRec.updatedAt || Date.now());
      const syncedAt = nRec.syncedAt ? Number(nRec.syncedAt) : Date.now();
      const version = Number(nRec.version || 1);

      let payload: any = null;
      if (nRec.payload !== undefined && nRec.payload !== null) {
        payload = nRec.payload;
      } else if (typeof nRec.payloadJson === 'string' && nRec.payloadJson.trim()) {
        try {
          payload = JSON.parse(nRec.payloadJson);
        } catch {
          payload = null;
        }
      }

      const localRec = existingMap.get(localKey);
      if (syncState === 'SYNCED') {
        if (localRec && localRec.syncState !== 'SYNCED' && updatedAt >= (localRec.updatedAt || 0)) {
          offlineRoomDb.markSynced(uid, localKey, syncedAt, payload ?? localRec.payload, true);
          this.removeFromLegacyQueue(uid, mod, recId);
          summary.updatedStates += 1;
        }

        const merged = offlineRoomDb.upsertRemoteSynced({
          ownerUid: uid,
          module: mod,
          recordId: recId,
          collectionPath: this.resolveCloudPath(uid, mod, recId),
          payload: payload ?? { id: recId },
          updatedAt,
          version,
          action,
          deleted: action === 'delete',
        });

        if (merged && payload && typeof payload === 'object') {
          summary.mergedRecords += 1;
          const isDel = action === 'delete';
          if (mod === 'recycle_bin') {
            applyRemoteRecycleBinEnvelope(uid, recId, payload, isDel);
            changedCategories.add('recycleBin');
          } else if (mod === 'notes') {
            queueLsMerge('notes', recId, { ...payload, id: recId }, isDel, mod);
            changedCategories.add('notes');
          } else if (mod === 'history' || mod === 'calculations') {
            queueLsMerge('calc_history', recId, { ...payload, id: recId }, isDel, mod);
            changedCategories.add('history');
          } else if (
            mod === 'savedRecords' ||
            mod === 'customers' ||
            mod === 'dairy' ||
            mod === 'milkDiary' ||
            mod === 'milkRecords' ||
            mod === 'byaj' ||
            mod === 'byajLedger' ||
            mod === 'gold_silver' ||
            mod === 'shop' ||
            mod === 'bank' ||
            mod === 'transactions' ||
            mod === 'income_expense' ||
            mod === 'tractor' ||
            mod === 'documents' ||
            mod === 'khata'
          ) {
            if (
              mod === 'tractor' ||
              recId.startsWith('kj_') ||
              payload.recordType === 'khet_jotai' ||
              ('farmerName' in payload && 'totalWorkingSeconds' in payload && 'hourlyRate' in payload)
            ) {
              queueLsMerge('khet_jotai_records', recId, { ...payload, id: recId }, isDel, mod);
              changedCategories.add('khetJotai');
            } else if (
              recId.startsWith('CB-') ||
              payload.recordType === 'car_booking' ||
              ('fromLocation' in payload && 'toLocation' in payload && 'journeyDate' in payload)
            ) {
              queueLsMerge('car_booking_records', recId, { ...payload, id: recId }, isDel, mod);
              changedCategories.add('carBooking');
            } else if (
              mod === 'documents' ||
              payload.recordType === 'universal_bill' ||
              'billNumber' in payload
            ) {
              queueLsMerge('universal_bills_v2', recId, { ...payload, id: recId }, isDel, mod);
              changedCategories.add('universalBills');
            } else if (
              payload.recordType === 'calendar_reminder' ||
              recId.startsWith('rem_')
            ) {
              queueLsMerge('app_reminders', recId, { ...payload, id: recId }, isDel, mod);
              changedCategories.add('calendarReminders');
            } else if (
              mod === 'byaj' ||
              mod === 'byajLedger' ||
              recId.startsWith('byaj_') ||
              ('principal' in payload && 'monthlyRate' in payload && 'borrowerName' in payload)
            ) {
              queueLsMerge('byaj_ledger', recId, { ...payload, id: recId }, isDel, mod);
              changedCategories.add('byaj');
            } else if (
              mod === 'customers' ||
              mod === 'khata' ||
              mod === 'transactions' ||
              mod === 'income_expense' ||
              payload.transactions ||
              ('balance' in payload && 'phone' in payload)
            ) {
              queueLsMerge('customers', recId, { ...payload, id: recId }, isDel, mod);
              changedCategories.add('customers');
            } else if (mod === 'dairy' || mod === 'milkDiary' || mod === 'milkRecords' || 'morningLtr' in payload || 'ratePerLtr' in payload) {
              queueLsMerge('milk_diary', recId, { ...payload, id: recId }, isDel, mod);
              changedCategories.add('milkDiary');
            } else if (mod === 'gold_silver' || mod === 'shop' || mod === 'bank') {
              queueLsMerge('calc_history', recId, { ...payload, id: recId }, isDel, mod);
              changedCategories.add('history');
            }
          } else if (mod === 'ramNaamJaap') {
            const isRadhe = payload.mode === 'radhe_radhe' || payload.mantra === 'राधे' || recId === 'settings_radhe_radhe';
            if (payload.recordType === 'jaap_settings' || recId.startsWith('settings_')) {
              if (!isDel && typeof localStorage !== 'undefined') {
                const key = `ghaule_u_${uid}_${isRadhe ? 'radhe_radhe_jaap_settings_v1' : 'ram_naam_jaap_settings_v1'}`;
                try {
                  localStorage.setItem(key, JSON.stringify({ dailyTarget: payload.dailyTarget, updatedAt: payload.updatedAt || updatedAt }));
                  changedCategories.add('ramNaamJaap');
                } catch {}
              }
            } else {
              if (isDel) {
                queueLsMerge('ram_naam_jaap_sessions_v1', recId, { ...payload, id: recId }, true, mod);
                queueLsMerge('radhe_radhe_jaap_sessions_v1', recId, { ...payload, id: recId }, true, mod);
              } else {
                queueLsMerge(
                  isRadhe ? 'radhe_radhe_jaap_sessions_v1' : 'ram_naam_jaap_sessions_v1',
                  recId,
                  { ...payload, id: recId, ownerUid: uid },
                  false,
                  mod
                );
              }
              changedCategories.add('ramNaamJaap');
            }
          } else if ((mod === 'settings' && (recId === 'branding' || payload.dairyName)) || mod === 'branding') {
            if (!isDel && typeof localStorage !== 'undefined') {
              const brandingKey = `ghaule_u_${uid}_dairy_branding_profile_v1`;
              try {
                const cur = JSON.parse(localStorage.getItem(brandingKey) || '{}');
                if (!cur?.updatedAt || Number(payload.updatedAt || updatedAt) > Number(cur.updatedAt)) {
                  localStorage.setItem(brandingKey, JSON.stringify({ ...payload, updatedAt: payload.updatedAt || updatedAt }));
                  changedCategories.add('branding');
                }
              } catch {}
            }
          } else if (mod === 'bankInvestment') {
            if (!isDel) {
              deferredBankInvestments.push({ ...payload, id: recId, updatedAt: payload.updatedAt || updatedAt });
              changedCategories.add('bankInvestment');
            }
          } else if (mod === 'milkManagement') {
            if (!isDel) {
              deferredMilkManagements.push({ ...payload, id: recId, updatedAt: payload.updatedAt || updatedAt });
              changedCategories.add('milkManagement');
            }
          } else if (mod === 'hamroPasal') {
            deferredPasalChanges.push({
              type: isDel ? 'removed' : 'modified',
              id: recId,
              data: payload,
            });
            changedCategories.add('hamroPasal');
          } else if (mod === 'privateProfile') {
            if (!isDel && typeof localStorage !== 'undefined') {
              const profileKey = `ghaule_u_${uid}_private_profile`;
              try {
                const cur = JSON.parse(localStorage.getItem(profileKey) || '{}');
                if (!cur?.updatedAt || Number(payload.updatedAt || updatedAt) >= Number(cur.updatedAt)) {
                  localStorage.setItem(profileKey, JSON.stringify({ ...payload, id: recId, ownerUid: uid, updatedAt: payload.updatedAt || updatedAt }));
                  changedCategories.add('privateProfile');
                }
              } catch {}
            }
          }
        }
      }
    }

    if (typeof localStorage !== 'undefined' && lsUpdates.size > 0) {
      const prefix = `ghaule_u_${uid}_`;
      lsUpdates.forEach((items, suffix) => {
        let existing: any[] = [];
        try {
          existing = JSON.parse(localStorage.getItem(`${prefix}${suffix}`) || '[]');
          if (!Array.isArray(existing)) existing = [];
        } catch {
          existing = [];
        }
        const map = new Map<string, any>();
        existing.forEach((entry) => {
          if (entry?.id) map.set(String(entry.id), entry);
        });
        items.forEach(({ id, data, deleted, module: mod }) => {
          if (deleted) {
            if (!offlineRoomDb.hasUnsyncedLocalRecord(uid, mod, id)) {
              map.delete(id);
            }
          } else {
            const nextTs = Number(data?.updatedAt || data?.timestamp || 0);
            if (
              isPermanentlyDeletedTombstone(uid, mod, id) ||
              isRecordActiveInRecycleBin(uid, mod, id, nextTs)
            ) {
              return;
            }
            const prev = map.get(id);
            const prevTs = Number(prev?.updatedAt || prev?.timestamp || 0);
            if (!prev || nextTs >= prevTs) {
              map.set(id, data);
            }
          }
        });
        localStorage.setItem(`${prefix}${suffix}`, JSON.stringify(Array.from(map.values())));
      });
    }

    if (deferredBankInvestments.length > 0) {
      void import('../bankInvestment/db')
        .then(({ mergeRemoteBankDbForUid }) => {
          deferredBankInvestments.forEach((docPayload) => mergeRemoteBankDbForUid(uid, docPayload));
          this.notifyDataUpdate('bankInvestment');
        })
        .catch(() => {});
    }
    if (deferredMilkManagements.length > 0) {
      void import('../utils/milkManagementStorage')
        .then(async (milkMod) => {
          for (const docPayload of deferredMilkManagements) {
            await milkMod.pullMilkDataFromCloud(docPayload);
          }
          this.notifyDataUpdate('milkManagement');
        })
        .catch(() => {});
    }
    if (deferredPasalChanges.length > 0) {
      void import('../hamroPasal/storage/pasalStorage')
        .then(({ pasalStorage }) => {
          pasalStorage.applyRemotePasalChangesForUid(uid, deferredPasalChanges);
          this.notifyDataUpdate('hamroPasal');
        })
        .catch(() => {});
    }

    if (summary.updatedStates > 0 || summary.mergedRecords > 0) {
      const counts = offlineRoomDb.getCounts(uid);
      if (counts.pending === 0 && counts.failed === 0 && this.isOnline()) {
        this.currentStatus = 'synced';
        this.lastSyncedTime = Date.now();
      }
      changedCategories.forEach((cat) => this.notifyDataUpdate(cat));
      this.notifyListeners();
    }

    return summary;
  }

  public getPendingCount(): number {
    const uid = this.activeSyncUid || this.getAuthenticatedUid();
    if (!uid || uid.startsWith('guest_')) return 0;
    const roomCounts = offlineRoomDb.getCounts(uid);
    const legacyQueue = this.getLegacyPendingQueue(uid);
    return Math.max(roomCounts.pending + roomCounts.failed, legacyQueue.length);
  }

  private getPersistedSyncTimestamp(uid: string | null | undefined, kind: 'synced' | 'failed'): number | null {
    if (!uid || uid.startsWith('guest_')) return null;
    const map = kind === 'synced' ? this.lastSyncedTimeByUid : this.lastFailedSyncAtByUid;
    const mem = map.get(uid);
    if (typeof mem === 'number' && mem > 0) return mem;
    if (typeof localStorage !== 'undefined') {
      try {
        const key = kind === 'synced' ? `ghaule_last_synced_v1_${uid}` : `ghaule_last_failed_v1_${uid}`;
        const raw = localStorage.getItem(key);
        const val = raw ? Number(raw) : 0;
        if (Number.isFinite(val) && val > 0) {
          map.set(uid, val);
          return val;
        }
      } catch {}
    }
    return null;
  }

  private recordUidSyncTimestamp(uid: string, kind: 'synced' | 'failed', ts = Date.now()): void {
    if (!uid || uid.startsWith('guest_')) return;
    if (kind === 'synced') {
      this.lastSyncedTime = ts;
      this.lastSyncedTimeByUid.set(uid, ts);
    } else {
      this.lastFailedSyncAtByUid.set(uid, ts);
    }
    if (typeof localStorage !== 'undefined') {
      try {
        const key = kind === 'synced' ? `ghaule_last_synced_v1_${uid}` : `ghaule_last_failed_v1_${uid}`;
        localStorage.setItem(key, String(ts));
      } catch {}
    }
  }

  public resetUidSyncMetrics(uid: string): void {
    if (!uid) return;
    this.lastSyncedTimeByUid.delete(uid);
    this.lastFailedSyncAtByUid.delete(uid);
    this.undecryptableCountByUid.delete(uid);
    this.restoreStatusByUid.delete(uid);
    this.restoreMessageByUid.delete(uid);
    this.backfilledUids.delete(uid);
    this.syncedProfileUids.delete(uid);
    if (this.activeSyncUid === uid || this.getAuthenticatedUid() === uid) {
      this.lastSyncedTime = 0;
      this.lastErrorMessage = null;
      this.currentStatus = this.isOnline() ? 'synced' : 'offline';
    }
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(`ghaule_last_synced_v1_${uid}`);
        localStorage.removeItem(`ghaule_last_failed_v1_${uid}`);
        localStorage.removeItem(`${LAST_PULL_PREFIX}${uid}`);
        localStorage.removeItem(`${LAST_BACKUP_PREFIX}${uid}`);
        localStorage.removeItem(this.getPendingQueueKey(uid));
      } catch {}
    }
    clearStorageMonitorCache(uid);
    this.notifyListeners();
  }

  public getStatusSummary(targetUid?: string | null): SyncStatusSummary {
    const uid = targetUid !== undefined ? targetUid : this.activeSyncUid || this.getAuthenticatedUid();
    const isOnline = this.isOnline();
    const allRecords = offlineRoomDb.getRecordsForUid(uid || '');
    const counts = offlineRoomDb.getCounts(uid);
    const syncQueue = uid && !uid.startsWith('guest_') ? offlineRoomDb.getSyncQueue(uid) : [];
    const queueByRecord = new Map(syncQueue.map((q) => [`${q.moduleName}:${q.recordId}`, q]));

    const records = [...allRecords]
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, 40)
      .map((r) => ({
        localKey: r.localKey,
        module: String(r.module),
        recordId: r.recordId,
        action: r.action,
        version: r.version,
        deleted: r.deleted,
        syncState: r.syncState,
        retryCount: r.retryCount,
        lastError: r.lastError,
        updatedAt: r.updatedAt,
        syncedAt: r.syncedAt,
      }));

    // Privacy-safe record diagnostics (no financial amounts, names, or encryption keys)
    const recordDiagnostics = [...allRecords]
      .filter((r) => r.syncState !== 'SYNCED')
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, 50)
      .map((r) => {
        const qOp = queueByRecord.get(`${r.module}:${r.recordId}`);
        return {
          recordId: r.recordId,
          module: String(r.module),
          syncState: r.syncState,
          action: r.action,
          retryCount: r.retryCount,
          nextRetryAt: qOp?.nextRetryAt ?? null,
          lastError: r.lastError || null,
          updatedAt: r.updatedAt,
          syncedAt: r.syncedAt,
        };
      });

    // Module-wise Sync Health breakdown
    const moduleMap = new Map<
      string,
      { module: string; label: string; total: number; synced: number; pending: number; failed: number; lastUpdatedAt: number }
    >();
    allRecords.forEach((r) => {
      const mod = String(r.module || 'savedRecords');
      const cur = moduleMap.get(mod) || {
        module: mod,
        label: mod,
        total: 0,
        synced: 0,
        pending: 0,
        failed: 0,
        lastUpdatedAt: 0,
      };
      cur.total += 1;
      if (r.syncState === 'SYNCED') cur.synced += 1;
      else if (r.syncState === 'FAILED') cur.failed += 1;
      else cur.pending += 1;
      cur.lastUpdatedAt = Math.max(cur.lastUpdatedAt, Number(r.updatedAt || 0));
      moduleMap.set(mod, cur);
    });

    const permanentDeletePending = syncQueue.filter(
      (op) => op.operationType === 'PERMANENT_DELETE' && op.status !== 'completed' && op.status !== 'cancelled'
    ).length;

    const cachedStorage = uid && !uid.startsWith('guest_') ? getCachedStorageReport(uid) : null;
    let cloudAttachmentsCount =
      cachedStorage?.cloud.attachmentsCount ?? cachedStorage?.cloud.storageFileCount ?? 0;
    if (!cachedStorage && allRecords.length > 0) {
      let countedAtt = 0;
      for (const r of allRecords) {
        if (r.deleted || r.syncState !== 'SYNCED') continue;
        try {
          const s = JSON.stringify(r.payload || {});
          const matches = s.match(/firebasestorage\.googleapis\.com|genc=1|users%2F/g);
          if (matches) countedAtt += matches.length;
        } catch {}
      }
      cloudAttachmentsCount = countedAtt;
    }
    const userOwnedBackupsCount =
      cachedStorage?.cloud.backupCount ??
      allRecords.filter((r) => !r.deleted && r.module === 'backups').length;

    let computedStatus: SyncStatus = this.currentStatus;
    if (!isOnline) {
      computedStatus = 'offline';
    } else if (counts.syncing > 0 || this.currentStatus === 'syncing') {
      computedStatus = 'syncing';
    } else if (counts.failed > 0) {
      computedStatus = 'error';
    } else if (counts.pending > 0) {
      computedStatus = 'pending';
    } else {
      computedStatus = 'synced';
    }

    const offlineStatusLabel = computeOfflineStatusLabel(isOnline, counts, false);
    const lastBackupAt = uid && !uid.startsWith('guest_') ? this.getLastBackupTimestamp(uid) || null : null;
    const unsyncedRecords = uid && !uid.startsWith('guest_') ? offlineRoomDb.getPendingAndFailedForUid(uid) : [];
    const latestUnsyncedAt =
      unsyncedRecords.length > 0
        ? unsyncedRecords.reduce((max, r) => Math.max(max, r.updatedAt || 0), 0)
        : null;
    const backupStatus = computeBackupStatusLabel(counts, lastBackupAt, latestUnsyncedAt);
    const restoreStatus: RestoreStatusState =
      (uid ? this.restoreStatusByUid.get(uid) : undefined) || 'idle';
    const restoreMessage = (uid ? this.restoreMessageByUid.get(uid) : undefined) ?? null;

    const currentFbUser = auth.currentUser;
    const userEmail =
      uid && currentFbUser?.uid === uid ? currentFbUser.email || null : null;
    const vaultStatus = userDriveCrypto.getCachedVaultStatus(uid);
    const undecryptableCount = uid ? this.undecryptableCountByUid.get(uid) || 0 : 0;
    const lastSyncedAt = this.getPersistedSyncTimestamp(uid, 'synced') ?? (this.lastSyncedTime || null);
    const lastFailedSyncAt = this.getPersistedSyncTimestamp(uid, 'failed');

    return {
      uid,
      isOnline,
      status: computedStatus,
      offlineStatusLabel,
      backupStatus,
      lastBackupAt,
      pending: counts.pending,
      syncing: counts.syncing,
      synced: counts.synced,
      failed: counts.failed,
      total: counts.total,
      permanentDeletePending,
      cloudAttachmentsCount,
      userOwnedBackupsCount,
      lastSyncedAt,
      lastFailedSyncAt,
      lastPullAt: uid ? this.getLastPullTimestamp(uid) || null : null,
      lastError: this.lastErrorMessage,
      recentRecords: records,
      recordDiagnostics,
      moduleHealth: Array.from(moduleMap.values()),
      driveConnected: Boolean(uid && !uid.startsWith('guest_')),
      driveEmail: userEmail,
      drivePermissionState: 'authorized',
      requiresDriveAuth: false,
      encryptionReady: vaultStatus.ready,
      hasRecoveryPassphrase: vaultStatus.hasRecoveryPassphrase,
      hasRecoveryCode: vaultStatus.hasRecoveryCode,
      keyEpoch: vaultStatus.keyEpoch,
      keyFingerprint: vaultStatus.fingerprint,
      recoveryRequired: undecryptableCount > 0,
      undecryptableCount,
      visibleExportEnabled: false,
      docsAuthorized: false,
      activityAuthorized: false,
      backupSizeBytes: 0,
      restoreStatus,
      restoreMessage,
    };
  }

  private notifyListeners() {
    const summary = this.getStatusSummary();
    const pendingCount = summary.pending + summary.failed;
    this.listeners.forEach((l) => {
      try {
        l(summary.status, this.lastSyncedTime, pendingCount);
      } catch {}
    });
    this.summaryListeners.forEach((l) => {
      try {
        l(summary);
      } catch {}
    });
  }

  private getPendingQueueKey(uid: string): string {
    return `ghaule_pending_sync_${uid}`;
  }

  private getLegacyPendingQueue(uid: string): PendingSyncItem[] {
    if (typeof window === 'undefined' || !uid) return [];
    try {
      const stored = localStorage.getItem(this.getPendingQueueKey(uid));
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  }

  public getPendingQueue(uid: string): PendingSyncItem[] {
    const roomPending = offlineRoomDb.getPendingAndFailedForUid(uid).map((rec) => ({
      id: rec.recordId,
      localKey: rec.localKey,
      ownerUid: rec.ownerUid,
      action: rec.action,
      collection: rec.module,
      data: rec.payload,
      version: rec.version,
      deleted: rec.deleted,
      syncState: rec.syncState,
      retryCount: rec.retryCount,
      lastError: rec.lastError,
      timestamp: rec.createdAt,
      updatedAt: rec.updatedAt,
      syncedAt: rec.syncedAt,
    }));

    if (roomPending.length > 0) return roomPending;
    return this.getLegacyPendingQueue(uid);
  }

  private setLegacyPendingQueue(uid: string, queue: PendingSyncItem[]) {
    if (typeof window === 'undefined' || !uid) return;
    try {
      localStorage.setItem(this.getPendingQueueKey(uid), JSON.stringify(queue));
    } catch {}
  }

  public resolveCloudPath(uid: string, collectionName: string, itemId: string): string {
    return `users/${uid}/${String(collectionName)}/${sanitizeRecordId(itemId)}`;
  }

  /**
   * Immediately persists a record locally in the Room mirror as `PENDING_UPLOAD`.
   * Safe 100% offline; preserved across logout & account switching.
   */
  public enqueuePendingSync(uid: string, item: Omit<PendingSyncItem, 'timestamp'>) {
    if (!uid || uid.startsWith('guest_')) return;

    const now = item.updatedAt || Date.now();
    const collectionPath = this.resolveCloudPath(uid, String(item.collection), item.id);
    const isDelete = item.action === 'delete';

    // Never allow a stale Sync Queue write/create/update to resurrect a permanently deleted record
    if (!isDelete && offlineRoomDb.hasTombstone(uid, String(item.collection), item.id)) {
      this.removeFromLegacyQueue(uid, String(item.collection), item.id);
      return;
    }

    const savedRec = offlineRoomDb.upsertLocalPending({
      ownerUid: uid,
      module: item.collection,
      recordId: item.id,
      collectionPath,
      action: item.action,
      payload: item.data,
      updatedAt: now,
      version: item.version,
    });

    if (!isDelete && !savedRec) {
      this.removeFromLegacyQueue(uid, String(item.collection), item.id);
      return;
    }

    const queue = this.getLegacyPendingQueue(uid);
    const filtered = queue.filter((q) => !(q.collection === item.collection && q.id === item.id));
    filtered.push({
      ...item,
      ownerUid: uid,
      version: savedRec?.version || 1,
      deleted: item.action === 'delete',
      syncState: 'PENDING_UPLOAD',
      timestamp: now,
    });
    this.setLegacyPendingQueue(uid, filtered);

    if (item.action === 'delete' && typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(`ghaule_synced_v_${uid}_${item.collection}_${item.id}`);
      } catch {}
    }

    this.currentStatus = this.isOnline() ? 'pending' : 'offline';
    this.notifyListeners();
  }

  /**
   * Real-time bidirectional multi-device sync with MY Firebase Cloud Firestore (`users/{uid}/{module}`).
   */
  public startLiveMultiDeviceSync(uid: string) {
    if (!uid || uid.startsWith('guest_') || typeof window === 'undefined') return;
    this.reconcileFromNativeRoom(uid);

    try {
      window.AndroidSync?.notifyUserChanged?.(uid);
    } catch {}

    offlineRoomDb.recoverStuckSyncingRecords(uid);
    offlineRoomDb.repairQueuedRecordsForUid(uid);

    if (this.activeSyncUid === uid && this.syncHeartbeatTimer) {
      if (this.isOnline()) {
        void this.flushPendingQueue(uid);
      }
      return;
    }

    this.stopLiveMultiDeviceSync();
    this.activeSyncUid = uid;
    const capturedEpoch = this.syncEpoch;

    // Firebase Cloud Firestore is the PRIMARY cloud database (per-UID isolated).
    if (
      !getTestTransport() &&
      !(globalThis as any).__GHAULE_OFFLINE_TEST__ &&
      auth.currentUser?.uid === uid &&
      !auth.currentUser?.isAnonymous
    ) {
      void (async () => {
        const availability = await checkFirestoreDatabaseAvailability();
        if (
          !availability.firestoreAvailable ||
          this.activeSyncUid !== uid ||
          capturedEpoch !== this.syncEpoch
        ) {
          return;
        }
        for (const mod of USER_SYNC_MODULES) {
          if (this.activeSyncUid !== uid || capturedEpoch !== this.syncEpoch) break;
          try {
            const unsub = onSnapshot(
              collection(db, 'users', uid, mod),
              (snap) => {
                if (this.activeSyncUid !== uid || snap.metadata.hasPendingWrites) return;
                const changes = snap.docChanges();
                void (async () => {
                  let anyApplied = false;
                  for (const change of changes) {
                    if (this.activeSyncUid !== uid) break;
                    const raw =
                      (change.doc.data() as Record<string, any> | undefined) ||
                      (change.type === 'removed' ? {} : undefined);
                    if (!raw || (raw.ownerUid && raw.ownerUid !== uid)) continue;
                    const recId = String(raw.id || change.doc.id);
                    const isDel =
                      change.type === 'removed' || raw.action === 'delete' || raw.deleted === true;
                    const version = Number(raw.version || 1);
                    const rawInner = raw.data && typeof raw.data === 'object' ? raw.data : raw;

                    let baseD = rawInner;
                    if (!isDel && userDriveCrypto.isE2eeEnvelope(rawInner)) {
                      try {
                        baseD = await userDriveCrypto.decryptRecordPayload(uid, rawInner, {
                          module: mod,
                          recordId: sanitizeRecordId(recId),
                          version,
                        });
                      } catch {
                        this.undecryptableCountByUid.set(
                          uid,
                          (this.undecryptableCountByUid.get(uid) || 0) + 1
                        );
                        continue;
                      }
                    }

                    const d =
                      mod === 'recycle_bin'
                        ? {
                            ...baseD,
                            recordId: raw.recordId || baseD?.recordId || recId,
                            deletionStatus: raw.deletionStatus || baseD?.deletionStatus,
                            expiresAtMs: raw.expiresAtMs ?? baseD?.expiresAtMs,
                            serverDeletedAt: raw.serverDeletedAt ?? baseD?.serverDeletedAt,
                            serverExpiresAt: raw.serverExpiresAt ?? baseD?.serverExpiresAt,
                          }
                        : baseD;
                    if (d?.ownerUid && d.ownerUid !== uid) continue;
                    if (
                      !isDel &&
                      (raw.deletionStatus === 'permanently_deleted' ||
                        offlineRoomDb.hasTombstone(uid, mod, recId))
                    ) {
                      continue;
                    }
                    if (offlineRoomDb.hasUnsyncedLocalRecord(uid, mod, recId)) continue;
                    const updatedAt = Number(raw.updatedAt || d?.updatedAt || Date.now());
                    const merged = offlineRoomDb.upsertRemoteSynced({
                      ownerUid: uid,
                      module: mod,
                      recordId: recId,
                      collectionPath: this.resolveCloudPath(uid, mod, recId),
                      payload: d,
                      updatedAt,
                      version: Number(raw.version || d?._version || 1),
                      action: isDel ? 'delete' : 'set',
                      deleted: isDel,
                    });
                    if (!merged && mod !== 'recycle_bin' && mod !== 'recycleBin') continue;
                    anyApplied = true;
                    void this.applyRemoteModuleEnvelopeToStores(uid, mod, recId, d, isDel);
                  }
                  if (anyApplied) {
                    this.notifyListeners();
                  }
                })();
              },
              () => {}
            );
            this.liveSnapshotUnsubs.push(unsub);
          } catch {}
        }
      })();
    }

    this.syncHeartbeatTimer = setInterval(() => {
      if (this.isOnline() && this.activeSyncUid === uid) {
        void (async () => {
          await autoPurgeExpiredRecycleBin(uid).catch(() => 0);
          await this.flushPendingQueue(uid);
          if (!getTestTransport() && auth.currentUser?.uid === uid && !auth.currentUser?.isAnonymous) {
            const availability = await checkFirestoreDatabaseAvailability();
            if (!availability.firestoreAvailable) return;
            if (!this.backfilledUids.has(uid)) {
              await this.backfillLocalRecordsToCloud(uid, false);
            }
            const pulled = await this.pullAllUserDataFromCloud(uid);
            if (pulled.pulledCount > 0) {
              await this.applyPulledSummaryToStores(uid, pulled);
            }
          }
        })();
      }
    }, SYNC_HEARTBEAT_INTERVAL_MS);
    this.syncHeartbeatTimer?.unref?.();

    if (this.isOnline()) {
      void (async () => {
        await autoPurgeExpiredRecycleBin(uid).catch(() => 0);
        await this.flushPendingQueue(uid);
        if (
          !getTestTransport() &&
          !(globalThis as any).__GHAULE_OFFLINE_TEST__ &&
          !this.backfilledUids.has(uid)
        ) {
          await this.backfillLocalRecordsToCloud(uid, false);
        }
      })();
    } else {
      this.currentStatus = 'offline';
      this.notifyListeners();
    }
  }

  public stopLiveMultiDeviceSync() {
    this.liveSnapshotUnsubs.forEach((unsub) => {
      try {
        unsub();
      } catch {}
    });
    this.liveSnapshotUnsubs = [];

    if (this.syncHeartbeatTimer) {
      clearInterval(this.syncHeartbeatTimer);
      this.syncHeartbeatTimer = null;
    }
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.activeSyncUid = null;
  }

  private mapModuleToUpdateCategory(mod: string, recId: string, d: any): DataUpdateCategory {
    if (mod === 'recycle_bin') return 'recycleBin';
    if (mod === 'notes') return 'notes';
    if (mod === 'history' || mod === 'calculations' || mod === 'gold_silver' || mod === 'shop' || mod === 'bank') return 'history';
    if (mod === 'customers' || mod === 'khata' || mod === 'transactions' || mod === 'income_expense') return 'customers';
    if (mod === 'dairy' || mod === 'milkDiary' || mod === 'milkRecords') return 'milkDiary';
    if (mod === 'byaj' || mod === 'byajLedger') return 'byaj';
    if (mod === 'tractor') return 'khetJotai';
    if (mod === 'documents') return 'universalBills';
    if (mod === 'hamroPasal') return 'hamroPasal';
    if (mod === 'milkManagement') return 'milkManagement';
    if (mod === 'bankInvestment') return 'bankInvestment';
    if (mod === 'ramNaamJaap') return 'ramNaamJaap';
    if (mod === 'branding') return 'branding';
    if (mod === 'privateProfile') return 'privateProfile';
    if (mod === 'settings') {
      return recId === 'branding' || d?.dairyName ? 'branding' : 'settings';
    }
    if (String(recId).startsWith('kj_') || d?.recordType === 'khet_jotai') return 'khetJotai';
    if (String(recId).startsWith('CB-') || d?.recordType === 'car_booking') return 'carBooking';
    if (d?.recordType === 'universal_bill' || (d && 'billNumber' in d)) return 'universalBills';
    if (String(recId).startsWith('rem_') || d?.recordType === 'calendar_reminder') return 'calendarReminders';
    if (String(recId).startsWith('byaj_') || (d && 'principal' in d && 'monthlyRate' in d)) return 'byaj';
    if (d && ('morningLtr' in d || 'ratePerLtr' in d)) return 'milkDiary';
    return 'customers';
  }

  private async applyRemoteModuleEnvelopeToStores(
    uid: string,
    mod: string,
    recId: string,
    d: any,
    isDelete: boolean
  ): Promise<void> {
    try {
      if (mod === 'recycle_bin') {
        applyRemoteRecycleBinEnvelope(uid, recId, d, isDelete);
      } else if (mod === 'milkManagement' && !isDelete && d) {
        const milkMod = await import('../utils/milkManagementStorage');
        await milkMod.pullMilkDataFromCloud(d);
      } else if (mod === 'bankInvestment' && !isDelete && d) {
        const { mergeRemoteBankDbForUid } = await import('../bankInvestment/db');
        mergeRemoteBankDbForUid(uid, d);
      } else if (mod === 'hamroPasal') {
        const { pasalStorage } = await import('../hamroPasal/storage/pasalStorage');
        pasalStorage.applyRemotePasalChangesForUid(uid, [
          {
            type: isDelete ? 'removed' : 'modified',
            id: recId,
            data: d,
          },
        ]);
      } else {
        this.applySingleRemoteRecordToLocalStorage(uid, mod, recId, d, isDelete);
      }
      this.notifyDataUpdate(this.mapModuleToUpdateCategory(mod, recId, d));
    } catch (err) {
      console.warn('[SyncEngine] Realtime store apply notice:', err);
    }
  }

  private async applyPulledSummaryToStores(uid: string, pulled: CloudPullResult): Promise<void> {
    try {
      for (const rb of pulled.recycleBin || []) {
        applyRemoteRecycleBinEnvelope(uid, rb.recordId, rb.data, rb.isDelete);
      }
      for (const n of pulled.notes) {
        this.applySingleRemoteRecordToLocalStorage(uid, 'notes', n.id, n, false);
      }
      for (const h of pulled.history) {
        this.applySingleRemoteRecordToLocalStorage(uid, 'history', h.id, h, false);
      }
      for (const c of pulled.customers) {
        this.applySingleRemoteRecordToLocalStorage(uid, 'savedRecords', c.id, c, false);
      }
      for (const m of pulled.milkDiary) {
        this.applySingleRemoteRecordToLocalStorage(uid, 'savedRecords', m.id, m, false);
      }
      for (const b of pulled.byajLedger) {
        this.applySingleRemoteRecordToLocalStorage(uid, 'savedRecords', b.id, b, false);
      }
      for (const k of pulled.khetJotai) {
        this.applySingleRemoteRecordToLocalStorage(uid, 'savedRecords', k.id, k, false);
      }
      for (const cb of pulled.carBookings || []) {
        this.applySingleRemoteRecordToLocalStorage(uid, 'savedRecords', cb.id, cb, false);
      }
      for (const ub of pulled.universalBills || []) {
        this.applySingleRemoteRecordToLocalStorage(uid, 'savedRecords', ub.id, ub, false);
      }
      for (const rem of pulled.calendarReminders || []) {
        this.applySingleRemoteRecordToLocalStorage(uid, 'savedRecords', rem.id, rem, false);
      }
      if (pulled.branding) {
        this.applySingleRemoteRecordToLocalStorage(uid, 'settings', 'branding', pulled.branding, false);
      }
      if (pulled.milkManagement) {
        const milkMod = await import('../utils/milkManagementStorage');
        await milkMod.pullMilkDataFromCloud(pulled.milkManagement);
      }
      if (pulled.bankInvestment) {
        const { mergeRemoteBankDbForUid } = await import('../bankInvestment/db');
        mergeRemoteBankDbForUid(uid, pulled.bankInvestment);
      }
      if ((pulled.pasalRecords && pulled.pasalRecords.length > 0) || (pulled.deletedIds || []).some((d) => d.module === 'hamroPasal')) {
        const { pasalStorage } = await import('../hamroPasal/storage/pasalStorage');
        const changes = [
          ...(pulled.pasalRecords || []).map((r) => ({ type: 'modified' as const, id: r.id, data: r.data })),
          ...(pulled.deletedIds || [])
            .filter((d) => d.module === 'hamroPasal')
            .map((d) => ({ type: 'removed' as const, id: d.id, data: null })),
        ];
        if (changes.length > 0) {
          pasalStorage.applyRemotePasalChangesForUid(uid, changes);
        }
      }
      for (const del of pulled.deletedIds || []) {
        if (del.module !== 'hamroPasal') {
          this.applySingleRemoteRecordToLocalStorage(uid, del.module, del.id, null, true);
        }
      }

      if (pulled.notes.length) this.notifyDataUpdate('notes');
      if (pulled.history.length) this.notifyDataUpdate('history');
      if (pulled.customers.length) this.notifyDataUpdate('customers');
      if (pulled.milkDiary.length) this.notifyDataUpdate('milkDiary');
      if (pulled.byajLedger.length) this.notifyDataUpdate('byaj');
      if (pulled.khetJotai.length) this.notifyDataUpdate('khetJotai');
      if (pulled.carBookings?.length) this.notifyDataUpdate('carBooking');
      if (pulled.universalBills?.length) this.notifyDataUpdate('universalBills');
      if (pulled.calendarReminders?.length) this.notifyDataUpdate('calendarReminders');
      if (pulled.milkManagement) this.notifyDataUpdate('milkManagement');
      if (pulled.bankInvestment) this.notifyDataUpdate('bankInvestment');
      if (pulled.pasalRecords?.length) this.notifyDataUpdate('hamroPasal');
      if (pulled.branding) this.notifyDataUpdate('branding');
      if (pulled.recycleBin?.length) this.notifyDataUpdate('recycleBin');
    } catch (err) {
      console.warn('[SyncEngine] Heartbeat apply notice:', err);
    }
  }

  public async backfillLocalRecordsToCloud(uid: string, force = false): Promise<number> {
    if (
      !uid ||
      uid.startsWith('guest_') ||
      !this.isOnline() ||
      !this.isAuthorizedFirebaseUser(uid) ||
      !this.canUseWebFirestoreSdk(uid)
    ) {
      return 0;
    }
    try {
      if (!getTestTransport()) {
        const availability = await checkFirestoreDatabaseAvailability();
        if (!availability.firestoreAvailable) {
          return 0;
        }
      }

      if (!force && !getTestTransport()) {
        for (let i = 0; i < USER_SYNC_MODULES.length; i += QUERY_BATCH_CONCURRENCY) {
          const chunk = USER_SYNC_MODULES.slice(i, i + QUERY_BATCH_CONCURRENCY);
          const snaps = await Promise.all(
            chunk.map(async (mod) => {
              const startedAt = Date.now();
              const snap = await getDocs(query(collection(db, 'users', uid, mod), limit(1)));
              recordFirestoreOpMetric('read', Date.now() - startedAt);
              return snap;
            })
          );
          if (snaps.some((s) => !s.empty)) {
            this.backfilledUids.add(uid);
            return 0;
          }
        }
      }

      // Clear stale client sync-version cache when Firestore has 0 rows or force backfill is requested
      if (typeof localStorage !== 'undefined') {
        const syncedPrefix = `ghaule_synced_v_${uid}_`;
        const staleKeys: string[] = [];
        for (let i = 0; i < localStorage.length; i += 1) {
          const k = localStorage.key(i);
          if (k && k.startsWith(syncedPrefix)) staleKeys.push(k);
        }
        staleKeys.forEach((k) => localStorage.removeItem(k));
      }

      let queuedCount = 0;

      // 1. Re-queue existing Room records that aren't already pending
      const existingRoom = offlineRoomDb.getRecordsForUid(uid);
      for (const rec of existingRoom) {
        if (rec.syncState !== 'PENDING_UPLOAD') {
          offlineRoomDb.upsertLocalPending({
            ownerUid: uid,
            module: rec.module,
            recordId: rec.recordId,
            collectionPath: rec.collectionPath || this.resolveCloudPath(uid, String(rec.module), rec.recordId),
            action: rec.action,
            payload: rec.payload,
            updatedAt: rec.updatedAt || Date.now(),
            version: rec.version,
          });
          queuedCount += 1;
        }
      }

      // 2. Scan UID-scoped localStorage stores for any records not yet queued
      if (typeof localStorage !== 'undefined') {
        const prefix = `ghaule_u_${uid}_`;
        const arrayStores: Array<{ suffix: string; module: SyncModuleName }> = [
          { suffix: 'notes', module: 'notes' },
          { suffix: 'calc_history', module: 'history' },
          { suffix: 'customers', module: 'savedRecords' },
          { suffix: 'milk_diary', module: 'savedRecords' },
          { suffix: 'byaj_ledger', module: 'savedRecords' },
          { suffix: 'khet_jotai_records', module: 'savedRecords' },
          { suffix: 'car_booking_records', module: 'savedRecords' },
          { suffix: 'universal_bills_v2', module: 'savedRecords' },
          { suffix: 'app_reminders', module: 'savedRecords' },
          { suffix: 'ram_naam_jaap_sessions_v1', module: 'ramNaamJaap' },
          { suffix: 'radhe_radhe_jaap_sessions_v1', module: 'ramNaamJaap' },
        ];

        for (const store of arrayStores) {
          try {
            const raw = localStorage.getItem(`${prefix}${store.suffix}`);
            if (!raw) continue;
            const list = JSON.parse(raw);
            if (!Array.isArray(list)) continue;
            for (const item of list) {
              if (!item?.id) continue;
              const recId = String(item.id);
              const existingKey = makeRoomLocalKey(uid, store.module, recId);
              if (!existingRoom.some((r) => r.localKey === existingKey)) {
                this.enqueuePendingSync(uid, {
                  id: recId,
                  action: 'set',
                  collection: store.module,
                  data: { ...item, ownerUid: uid },
                  updatedAt: Number(item.updatedAt || item.timestamp || Date.now()),
                });
                queuedCount += 1;
              }
            }
          } catch {}
        }

        const brandingRaw = localStorage.getItem(`${prefix}dairy_branding_profile_v1`);
        if (brandingRaw) {
          try {
            const branding = JSON.parse(brandingRaw);
            const bKey = makeRoomLocalKey(uid, 'settings', 'branding');
            if (!existingRoom.some((r) => r.localKey === bKey)) {
              this.enqueuePendingSync(uid, {
                id: 'branding',
                action: 'set',
                collection: 'settings',
                data: { ...branding, ownerUid: uid },
                updatedAt: Number(branding.updatedAt || Date.now()),
              });
              queuedCount += 1;
            }
          } catch {}
        }

        const bankRaw =
          localStorage.getItem(`${prefix}bank_investment_db_v2`) ||
          localStorage.getItem(`${prefix}bank_investment_db_v1`) ||
          localStorage.getItem(`${prefix}bank_investment_v2`) ||
          localStorage.getItem(`${prefix}bank_investment_v1`);
        if (bankRaw) {
          try {
            const bankObj = JSON.parse(bankRaw);
            const bankKey = makeRoomLocalKey(uid, 'bankInvestment', 'bank_investment');
            if (!existingRoom.some((r) => r.localKey === bankKey)) {
              this.enqueuePendingSync(uid, {
                id: 'bank_investment',
                action: 'set',
                collection: 'bankInvestment',
                data: { ...bankObj, ownerUid: uid },
                updatedAt: Number(bankObj.updatedAt || Date.now()),
              });
              queuedCount += 1;
            }
          } catch {}
        }

        const shopsRaw = localStorage.getItem(`${prefix}hamro_pasal_shops`);
        if (shopsRaw) {
          try {
            const shops = JSON.parse(shopsRaw);
            if (Array.isArray(shops)) {
              const subPrefixes = [
                { entityType: 'product', sub: 'hamro_pasal_products_' },
                { entityType: 'order', sub: 'hamro_pasal_orders_' },
                { entityType: 'customer', sub: 'hamro_pasal_customers_' },
                { entityType: 'payment', sub: 'hamro_pasal_payments_' },
                { entityType: 'expense', sub: 'hamro_pasal_expenses_' },
              ];
              for (const shop of shops) {
                if (!shop?.id) continue;
                const sRecId = `shop_${shop.id}`;
                const sKey = makeRoomLocalKey(uid, 'hamroPasal', sRecId);
                if (!existingRoom.some((r) => r.localKey === sKey)) {
                  this.enqueuePendingSync(uid, {
                    id: sRecId,
                    action: 'set',
                    collection: 'hamroPasal',
                    data: { ...shop, ownerUid: uid, __pasalEntityType: 'shop', __pasalShopId: shop.id },
                    updatedAt: Number(shop.updatedAt || Date.now()),
                  });
                  queuedCount += 1;
                }
                for (const subInfo of subPrefixes) {
                  const subRaw = localStorage.getItem(`${prefix}${subInfo.sub}${shop.id}`);
                  if (!subRaw) continue;
                  const subArr = JSON.parse(subRaw);
                  if (!Array.isArray(subArr)) continue;
                  for (const item of subArr) {
                    if (!item?.id) continue;
                    const recId = `${subInfo.entityType}_${item.id}`;
                    const itemKey = makeRoomLocalKey(uid, 'hamroPasal', recId);
                    if (!existingRoom.some((r) => r.localKey === itemKey)) {
                      this.enqueuePendingSync(uid, {
                        id: recId,
                        action: 'set',
                        collection: 'hamroPasal',
                        data: {
                          ...item,
                          shopId: item.shopId || shop.id,
                          ownerUid: uid,
                          __pasalEntityType: subInfo.entityType,
                          __pasalShopId: shop.id,
                        },
                        updatedAt: Number(item.updatedAt || item.timestamp || Date.now()),
                      });
                      queuedCount += 1;
                    }
                  }
                }
              }
            }
          } catch {}
        }

        const recycleRaw = localStorage.getItem(`${prefix}recycle_bin_v1`);
        if (recycleRaw) {
          try {
            const list = JSON.parse(recycleRaw);
            if (Array.isArray(list)) {
              for (const item of list) {
                if (!item?.recordId || item.deletionStatus !== 'active') continue;
                const rKey = makeRoomLocalKey(uid, 'recycle_bin', item.recordId);
                if (!existingRoom.some((r) => r.localKey === rKey)) {
                  this.enqueuePendingSync(uid, {
                    id: item.recordId,
                    action: 'set',
                    collection: 'recycle_bin',
                    data: { ...item, id: item.recordId, ownerUid: uid },
                    updatedAt: Number(item.updatedAt || item.deletedAt || Date.now()),
                  });
                  queuedCount += 1;
                }
              }
            }
          } catch {}
        }

        const milkCustRaw = localStorage.getItem(`${prefix}milk_management_customers_v2`);
        if (milkCustRaw) {
          const mKey = makeRoomLocalKey(uid, 'milkManagement', 'milk_management');
          if (!existingRoom.some((r) => r.localKey === mKey)) {
            const now = Date.now();
            this.enqueuePendingSync(uid, {
              id: 'milk_management',
              action: 'set',
              collection: 'milkManagement',
              data: { ownerUid: uid, updatedAt: now },
              updatedAt: now,
            });
            queuedCount += 1;
          }
        }
      }

      if (queuedCount > 0 || offlineRoomDb.getCounts(uid).pending > 0) {
        await this.flushPendingQueue(uid);
      }

      const postCounts = offlineRoomDb.getCounts(uid);
      if (postCounts.failed === 0 && postCounts.pending === 0) {
        this.backfilledUids.add(uid);
      }
      return queuedCount;
    } catch (err) {
      console.warn('[SyncEngine] Backfill notice:', err);
      return 0;
    }
  }

  private applySingleRemoteRecordToLocalStorage(
    uid: string,
    mod: string,
    recId: string,
    d: any,
    isDelete: boolean
  ) {
    if (typeof localStorage === 'undefined' || !uid) return;
    if (d?.ownerUid && String(d.ownerUid) !== uid) {
      void securityAuditLogger.record(
        uid,
        'CROSS_UID_BLOCKED',
        `Rejected foreign remote record (${recId}) owned by ${String(d.ownerUid).slice(0, 6)}... during sync apply.`,
        'critical'
      );
      return;
    }
    const prefix = `ghaule_u_${uid}_`;

    let lsSuffix: string | null = null;
    if (mod === 'notes') lsSuffix = 'notes';
    else if (mod === 'history' || mod === 'calculations' || mod === 'gold_silver' || mod === 'shop' || mod === 'bank') lsSuffix = 'calc_history';
    else if (mod === 'customers' || mod === 'khata' || mod === 'transactions' || mod === 'income_expense') lsSuffix = 'customers';
    else if (mod === 'dairy' || mod === 'milkDiary' || mod === 'milkRecords') lsSuffix = 'milk_diary';
    else if (mod === 'byaj' || mod === 'byajLedger') lsSuffix = 'byaj_ledger';
    else if (mod === 'tractor') lsSuffix = 'khet_jotai_records';
    else if (mod === 'documents') lsSuffix = 'universal_bills_v2';
    else if (mod === 'savedRecords') {
      if (recId.startsWith('kj_') || (d && (d.recordType === 'khet_jotai' || ('farmerName' in d && 'totalWorkingSeconds' in d)))) {
        lsSuffix = 'khet_jotai_records';
      } else if (
        recId.startsWith('CB-') ||
        (d && (d.recordType === 'car_booking' || ('fromLocation' in d && 'toLocation' in d && 'journeyDate' in d)))
      ) {
        lsSuffix = 'car_booking_records';
      } else if (d && (d.recordType === 'universal_bill' || 'billNumber' in d)) {
        lsSuffix = 'universal_bills_v2';
      } else if (recId.startsWith('rem_') || (d && d.recordType === 'calendar_reminder')) {
        lsSuffix = 'app_reminders';
      } else if (recId.startsWith('byaj_') || (d && 'principal' in d && 'monthlyRate' in d)) lsSuffix = 'byaj_ledger';
      else if (d && (d.transactions || ('balance' in d && 'phone' in d))) lsSuffix = 'customers';
      else if (d && ('morningLtr' in d || 'ratePerLtr' in d)) lsSuffix = 'milk_diary';
    } else if (mod === 'ramNaamJaap') {
      const isRadhe = d?.mode === 'radhe_radhe' || d?.mantra === 'राधे' || recId === 'settings_radhe_radhe';
      if (d?.recordType === 'jaap_settings' || recId.startsWith('settings_')) {
        if (!isDelete && d) {
          try {
            const key = `${prefix}${isRadhe ? 'radhe_radhe_jaap_settings_v1' : 'ram_naam_jaap_settings_v1'}`;
            localStorage.setItem(key, JSON.stringify({ dailyTarget: d.dailyTarget, updatedAt: d.updatedAt || Date.now() }));
          } catch {}
        }
        return;
      }
      if (isDelete) {
        ['ram_naam_jaap_sessions_v1', 'radhe_radhe_jaap_sessions_v1'].forEach((sfx) => {
          try {
            const raw = localStorage.getItem(`${prefix}${sfx}`);
            const list: any[] = raw ? JSON.parse(raw) : [];
            if (Array.isArray(list) && !offlineRoomDb.hasUnsyncedLocalRecord(uid, mod, recId)) {
              localStorage.setItem(`${prefix}${sfx}`, JSON.stringify(list.filter((it) => it?.id !== recId)));
            }
          } catch {}
        });
        return;
      }
      lsSuffix = isRadhe ? 'radhe_radhe_jaap_sessions_v1' : 'ram_naam_jaap_sessions_v1';
    }

    if (lsSuffix) {
      try {
        const existingRaw = localStorage.getItem(`${prefix}${lsSuffix}`);
        const existing: any[] = existingRaw ? JSON.parse(existingRaw) : [];
        const map = new Map<string, any>();
        if (Array.isArray(existing)) {
          existing.forEach((item) => {
            if (item?.id) map.set(String(item.id), item);
          });
        }
        if (isDelete) {
          if (!offlineRoomDb.hasUnsyncedLocalRecord(uid, mod, recId)) {
            map.delete(recId);
          }
        } else if (d && typeof d === 'object') {
          const nextTs = Number(d.updatedAt || d.timestamp || 0);
          if (
            isPermanentlyDeletedTombstone(uid, mod, recId) ||
            isRecordActiveInRecycleBin(uid, mod, recId, nextTs)
          ) {
            return;
          }
          const prev = map.get(recId);
          const prevTs = Number(prev?.updatedAt || prev?.timestamp || 0);
          if (!prev || nextTs >= prevTs) {
            map.set(recId, { ...d, id: recId, ownerUid: uid });
          }
        }
        localStorage.setItem(`${prefix}${lsSuffix}`, JSON.stringify(Array.from(map.values())));
      } catch {}
    } else if (((mod === 'settings' && recId === 'branding') || mod === 'branding') && !isDelete && d) {
      try {
        const brandingKey = `${prefix}dairy_branding_profile_v1`;
        const cur = JSON.parse(localStorage.getItem(brandingKey) || '{}');
        if (!cur?.updatedAt || Number(d.updatedAt || 0) >= Number(cur.updatedAt || 0)) {
          localStorage.setItem(brandingKey, JSON.stringify(d));
        }
      } catch {}
    } else if (mod === 'settings' && recId === 'notification_settings' && !isDelete && d) {
      try {
        localStorage.setItem(`${prefix}notification_settings`, JSON.stringify(d));
      } catch {}
    } else if (mod === 'settings' && recId === 'patro_prefs' && !isDelete && d?.patroCity) {
      try {
        localStorage.setItem(`${prefix}patro_city`, String(d.patroCity));
      } catch {}
    }
  }

  /**
   * Builds allowlisted Firebase Account document payload stored at `users/{uid}`.
   */
  public buildFirebaseAccountPayload(user: UserProfile): Record<string, any> {
    const prefix = `ghaule_u_${user.uid}_`;
    let language = 'en';
    let currency = 'NPR';
    let pinnedTools: string[] = [];

    if (typeof localStorage !== 'undefined') {
      try {
        language = localStorage.getItem(`${prefix}lang`) || localStorage.getItem('ghaule_lang') || 'en';
        currency = localStorage.getItem(`${prefix}currency`) || localStorage.getItem('ghaule_currency') || 'NPR';
        const pinnedRaw = localStorage.getItem(`${prefix}pinned_tools`);
        if (pinnedRaw) {
          const parsed = JSON.parse(pinnedRaw);
          if (Array.isArray(parsed)) {
            pinnedTools = parsed.filter((x) => typeof x === 'string').slice(0, 24);
          }
        }
      } catch {}
    }

    const subscriptionPlan = user.subscriptionPlan || 'free';
    const subscriptionStatus: UserProfile['subscriptionStatus'] =
      user.subscriptionStatus || 'free';

    const safeRemotePhotoUrl =
      user.photoURL && /^https?:\/\//i.test(user.photoURL.trim()) ? user.photoURL.trim().slice(0, 1024) : '';

    return {
      uid: user.uid,
      ownerUid: user.uid,
      email: (user.email || '').slice(0, 256),
      name: (user.name || (user.isAnonymous ? 'Guest User' : 'User')).slice(0, 128),
      photoURL: safeRemotePhotoUrl,
      phoneNumber: (user.phoneNumber || '').slice(0, 32),
      createdAt: user.createdAt || new Date().toISOString(),
      lastLogin: new Date().toISOString(),
      subscriptionPlan,
      subscriptionStatus,
      accountStatus: user.accountStatus || (user.isGuest ? 'guest' : 'active'),
      nonSensitiveSettings: {
        language: String(language).slice(0, 16),
        currency: String(currency).slice(0, 16),
        pinnedTools,
      },
      provider: user.provider || 'google.com',
      isAnonymous: !!user.isAnonymous,
      linkedProviders: Array.isArray(user.linkedProviders) ? user.linkedProviders.slice(0, 8) : [user.provider || 'google.com'],
      phoneLocked: !!user.phoneLocked,
      profileLocked: !!user.profileLocked,
      verifiedAt: user.verifiedAt || null,
      updatedAt: Date.now(),
    };
  }

  public buildAccountGovernancePayload(
    user: UserProfile,
    existingPlan?: string,
    existingAccountStatus?: string
  ): Record<string, any> {
    const subscriptionPlan = existingPlan || user.subscriptionPlan || 'free';
    const subscriptionStatus =
      user.subscriptionStatus || (subscriptionPlan !== 'free' ? 'active' : 'free');
    const accountStatus =
      existingAccountStatus || (user.isGuest ? 'guest' : user.accountStatus || 'active');
    const now = Date.now();

    return {
      uid: user.uid,
      displayLabel: (user.name || 'Gaule User').slice(0, 64),
      provider: (user.provider || 'google.com').slice(0, 32),
      accountStatus,
      subscriptionPlan,
      subscriptionStatus,
      appVersion: CURRENT_APP_VERSION,
      lastActiveAt: now,
      updatedAt: now,
    };
  }

  public async syncUserProfile(user: UserProfile): Promise<void> {
    if (!user.uid || user.uid.startsWith('guest_')) return;
    if (user.isGuest || user.isAnonymous) return;
    if (!this.isOnline() || !this.isAuthorizedFirebaseUser(user.uid) || !this.canUseWebFirestoreSdk(user.uid)) return;

    try {
      const availability = await checkFirestoreDatabaseAvailability();
      if (!availability.firestoreAvailable) return;
      const accountPayload = sanitizeUserAccountPayload(
        this.buildFirebaseAccountPayload(user),
        user.uid
      );
      const userDocRef = doc(db, 'users', user.uid);
      try {
        await setDoc(userDocRef, accountPayload, { merge: true });
      } catch (mergeErr: any) {
        if (mergeErr?.code === 'permission-denied') {
          // Heal legacy /users/{uid} docs that may have stale extra fields failing hasOnly()
          const snap = await getDoc(userDocRef).catch(() => null);
          const existingRole = snap?.exists() ? snap.data()?.role : undefined;
          const cleanReplace =
            existingRole !== undefined ? { ...accountPayload, role: existingRole } : accountPayload;
          await setDoc(userDocRef, cleanReplace);
        } else {
          throw mergeErr;
        }
      }
      this.syncedProfileUids.add(user.uid);
    } catch (err: any) {
      this.lastErrorMessage = 'Account sync is temporarily delayed. Retrying automatically.';
      this.syncedProfileUids.delete(user.uid);
      console.warn('Account profile sync notice:', err?.message || 'deferred');
      this.notifyListeners();
    }
  }

  /**
   * Offline-First Write Entry Point for ALL app modules:
   * 1. Immediately saves locally in Room mirror as `PENDING_UPLOAD`.
   * 2. If online & authenticated, uploads attachments to Firebase Storage and record to Firestore `users/{uid}/{module}/{recordId}`.
   * 3. Marks `SYNCED` only after cloud confirmation.
   */
  public async pushItemChange(
    uid: string,
    collectionName: SyncModuleName | string,
    itemId: string,
    data: any,
    action: 'set' | 'delete' = 'set'
  ): Promise<void> {
    if (!uid || uid.startsWith('guest_')) return;
    if (collectionName === 'profile') return;

    const normalizedCollection = normalizeSyncModuleName(collectionName, itemId, data);
    const itemEpoch = coerceFiniteTimestamp(
      data?._updatedAt ?? data?.updatedAt ?? data?.timestamp,
      Date.now()
    );
    const cacheKey = `ghaule_synced_v_${uid}_${normalizedCollection}_${itemId}`;
    if (
      typeof window !== 'undefined' &&
      action === 'set' &&
      itemEpoch > 0 &&
      collectionName !== 'milkManagement' &&
      collectionName !== 'bankInvestment'
    ) {
      const lastSynced = localStorage.getItem(cacheKey);
      if (lastSynced && Number(lastSynced) === itemEpoch) {
        return;
      }
    }

    // Step 1: Persist locally FIRST as PENDING_UPLOAD
    this.enqueuePendingSync(uid, {
      id: itemId,
      action,
      collection: normalizedCollection as SyncModuleName,
      data,
      updatedAt: itemEpoch,
    });

    // Step 2: Check connectivity and matching Firebase UID
    if (!this.isOnline() || !this.isAuthorizedFirebaseUser(uid)) {
      this.scheduleAutoRetry(uid, 0);
      return;
    }

    // Inside Android APK when only native FirebaseAuth is authenticated (WebView auth.currentUser === null),
    // native OfflineCloudSyncWorker handles encrypted upload with the native auth token.
    if (!this.canUseWebFirestoreSdk(uid)) {
      try {
        window.AndroidSync?.triggerImmediateSync?.(uid);
      } catch {}
      this.reconcileFromNativeRoom(uid);
      this.notifyListeners();
      return;
    }

    // Step 3: Upload immediately to MY Firebase (Storage + Firestore)
    const localKey = makeRoomLocalKey(uid, normalizedCollection, itemId);
    const collectionPath = this.resolveCloudPath(uid, normalizedCollection, itemId);
    const currentRoomRec = offlineRoomDb.getRecordsForUid(uid).find((r) => r.localKey === localKey);
    const recVersion = currentRoomRec?.version || 1;

    try {
      this.currentStatus = 'syncing';
      offlineRoomDb.markSyncing(uid, localKey);
      this.notifyListeners();

      await this.uploadSingleRoomRecord(uid, {
        localKey,
        ownerUid: uid,
        module: normalizedCollection,
        recordId: itemId,
        collectionPath,
        action,
        payload: data,
        version: recVersion,
        deleted: action === 'delete',
        syncState: 'SYNCING',
        retryCount: 0,
        lastError: null,
        createdAt: currentRoomRec?.createdAt || itemEpoch,
        updatedAt: itemEpoch,
        syncedAt: null,
      });

      offlineRoomDb.markSynced(uid, localKey, Date.now());
      this.removeFromLegacyQueue(uid, normalizedCollection, itemId);
      if (typeof window !== 'undefined' && action === 'set' && itemEpoch > 0) {
        localStorage.setItem(cacheKey, String(itemEpoch));
      }

      const remainingCounts = offlineRoomDb.getCounts(uid);
      this.currentStatus =
        remainingCounts.failed > 0 ? 'error' : remainingCounts.pending > 0 ? 'pending' : 'synced';
      this.lastSyncedTime = Date.now();
      if (remainingCounts.failed === 0) {
        this.lastErrorMessage = null;
      }
      connectionMonitor.recordSuccess();
      this.notifyListeners();
    } catch (err: any) {
      const classified = reportAppError(err, {
        context: 'cloud_sync',
        silent: true,
      });
      this.lastErrorMessage = classified.userMessage;
      offlineRoomDb.markFailed(uid, localKey, classified.userMessage);
      connectionMonitor.recordFailure(classified.category);
      this.currentStatus = 'error';
      this.notifyListeners();
      if (classified.category === 'session_expired') {
        reportAppError(err, { context: 'session_expired' });
      } else if (!isGlobalAuthFailure(classified.category, err, this.isAuthorizedFirebaseUser(uid))) {
        this.scheduleAutoRetry(uid, 1);
      }
    }
  }

  private removeFromLegacyQueue(uid: string, moduleName: string, itemId: string) {
    const legacy = this.getLegacyPendingQueue(uid);
    if (legacy.length === 0) return;
    const filtered = legacy.filter((q) => !(q.collection === moduleName && q.id === itemId));
    this.setLegacyPendingQueue(uid, filtered);
  }

  private async writeEnvelopeToFirestore(
    uid: string,
    moduleName: string,
    recordId: string,
    envelope: Record<string, any>
  ): Promise<void> {
    const testTransport = getTestTransport();
    if (testTransport) {
      await testTransport.writeRecord(uid, moduleName, recordId, envelope);
      return;
    }
    const availability = await checkFirestoreDatabaseAvailability();
    if (!availability.firestoreAvailable) {
      throw new Error(
        availability.message ||
          'Cloud sync is temporarily unavailable. Your data remains safely saved offline on this device.'
      );
    }
    const safeId = sanitizeRecordId(recordId);
    const cleanEnvelope = sanitizeForFirestore(envelope);
    const startedAt = Date.now();
    await setDoc(doc(db, 'users', uid, moduleName, safeId), cleanEnvelope);
    recordFirestoreOpMetric('write', Date.now() - startedAt);
  }

  private async deleteEnvelopeFromFirestore(
    uid: string,
    moduleName: string,
    recordId: string,
    options?: {
      permanentlyDeleted?: boolean;
      updatedAt?: number;
      version?: number;
    }
  ): Promise<void> {
    const safeId = sanitizeRecordId(recordId);
    const isPermanent =
      moduleName === 'recycle_bin' || options?.permanentlyDeleted === true;
    const updatedAt = coerceFiniteTimestamp(options?.updatedAt, Date.now());
    const version = coercePositiveVersion(options?.version, 1);

    const testTransport = getTestTransport();
    if (testTransport) {
      if (typeof testTransport.deleteRecord === 'function') {
        await testTransport.deleteRecord(uid, moduleName, safeId);
        if (safeId !== recordId) {
          await testTransport.deleteRecord(uid, moduleName, recordId);
        }
      } else {
        await testTransport.writeRecord(uid, moduleName, safeId, {
          id: safeId,
          ownerUid: uid,
          module: moduleName,
          action: 'delete',
          deleted: true,
          version,
          updatedAt,
        });
      }
      return;
    }

    const availability = await checkFirestoreDatabaseAvailability();
    if (!availability.firestoreAvailable) {
      throw new Error(
        availability.message ||
          'Cloud sync is temporarily unavailable. Your data remains safely saved offline on this device.'
      );
    }

    const docRef = doc(db, 'users', uid, moduleName, safeId);
    try {
      const startedAt = Date.now();
      if (isPermanent) {
        const snap = await getDoc(docRef);
        recordFirestoreOpMetric('read', Date.now() - startedAt);
        if (snap.exists()) {
          const delStart = Date.now();
          await deleteDoc(docRef);
          recordFirestoreOpMetric('write', Date.now() - delStart);
        }
      } else {
        const tombstoneEnvelope = buildSanitizedUserRecordEnvelope({
          uid,
          module: moduleName,
          recordId: safeId,
          payload: { id: recordId, ownerUid: uid, deleted: true },
          version,
          updatedAt,
          syncedAt: Date.now(),
          action: 'delete',
          deleted: true,
        });
        await setDoc(docRef, tombstoneEnvelope);
        recordFirestoreOpMetric('write', Date.now() - startedAt);
      }
    } catch (err: any) {
      if (err?.code === 'not-found') return;
      throw err;
    }
  }

  public async syncServerDeletionTombstone(uid: string): Promise<{
    locked: boolean;
    deletionGeneration: number;
    deletedBeforeAt: number;
    minDeviceRegisteredAfterAt: number;
    deviceRevoked: boolean;
  }> {
    let deletionGeneration = uid ? offlineRoomDb.getDeletionGeneration(uid) : 0;
    let deletedBeforeAt = uid ? offlineRoomDb.getDeletedBeforeAt(uid) : 0;
    let minDeviceRegisteredAfterAt = deletedBeforeAt;
    let locked = false;
    let deviceRevoked = uid ? isCurrentDeviceRevoked(uid) : false;

    if (!uid || uid.startsWith('guest_') || !this.isOnline() || !this.canUseWebFirestoreSdk(uid)) {
      return {
        locked,
        deletionGeneration,
        deletedBeforeAt,
        minDeviceRegisteredAfterAt,
        deviceRevoked,
      };
    }

    if (getTestTransport()) {
      return {
        locked,
        deletionGeneration,
        deletedBeforeAt,
        minDeviceRegisteredAfterAt,
        deviceRevoked,
      };
    }

    const reg = offlineRoomDb.getOrCreateDeviceRegistration(uid);
    const deviceId = reg?.deviceId || '';
    const [lockSnap, tombSnap, reqSnap, devAuthSnap] = await Promise.all([
      getDoc(doc(db, 'writeLocks', uid)).catch(() => null),
      getDoc(doc(db, 'deletionTombstones', uid)).catch(() => null),
      getDoc(doc(db, 'accountDeletionRequests', uid)).catch(() => null),
      deviceId ? getDoc(doc(db, 'deviceAuthorizations', uid, 'devices', deviceId)).catch(() => null) : Promise.resolve(null),
    ]);

    if (lockSnap?.exists() && lockSnap.data()?.locked === true) {
      locked = true;
    }

    if (tombSnap?.exists()) {
      const td = tombSnap.data() || {};
      deletionGeneration = Math.max(deletionGeneration, Number(td.deletionGeneration || 0));
      deletedBeforeAt = Math.max(deletedBeforeAt, Number(td.deletedBeforeAt || 0));
      minDeviceRegisteredAfterAt = Math.max(
        minDeviceRegisteredAfterAt,
        Number(td.minDeviceRegisteredAfterAt || td.deletedBeforeAt || 0)
      );
    }
    if (reqSnap?.exists()) {
      const rd = reqSnap.data() || {};
      deletionGeneration = Math.max(deletionGeneration, Number(rd.deletionGeneration || 0));
      deletedBeforeAt = Math.max(
        deletedBeforeAt,
        Number(rd.deletedBeforeAt || rd.confirmedAt || 0)
      );
      minDeviceRegisteredAfterAt = Math.max(
        minDeviceRegisteredAfterAt,
        Number(rd.minDeviceRegisteredAfterAt || rd.deletedBeforeAt || 0)
      );
    }

    if (deletionGeneration > offlineRoomDb.getDeletionGeneration(uid)) {
      offlineRoomDb.setDeletionGeneration(uid, deletionGeneration);
    }
    if (deletedBeforeAt > offlineRoomDb.getDeletedBeforeAt(uid)) {
      offlineRoomDb.setDeletedBeforeAt(uid, deletedBeforeAt);
    }

    const devAuth = devAuthSnap?.exists() ? devAuthSnap.data() || {} : null;
    const isServerRevoked =
      Boolean(devAuth && (devAuth.authorized === false || devAuth.deviceStatus === 'revoked')) ||
      Boolean(
        reg &&
          minDeviceRegisteredAfterAt > 0 &&
          Number(reg.registeredAt || 0) <= minDeviceRegisteredAfterAt
      );

    if (isServerRevoked) {
      deviceRevoked = true;
      if (reg && (reg.authorized !== false || reg.deviceStatus !== 'revoked')) {
        offlineRoomDb.saveCurrentDeviceRegistration({
          ...reg,
          authorized: false,
          deviceStatus: 'revoked',
          revokedAt: Number(devAuth?.revokedAt || minDeviceRegisteredAfterAt || Date.now()),
        });
      }
    }

    return {
      locked,
      deletionGeneration,
      deletedBeforeAt,
      minDeviceRegisteredAfterAt,
      deviceRevoked,
    };
  }

  public async checkWriteLock(uid: string): Promise<boolean> {
    if (!uid || uid.startsWith('guest_') || !this.isOnline() || !this.canUseWebFirestoreSdk(uid)) {
      return false;
    }
    if (getTestTransport()) return false;
    try {
      const lockSnap = await getDoc(doc(db, 'writeLocks', uid));
      return Boolean(lockSnap.exists() && lockSnap.data()?.locked === true);
    } catch {
      return false;
    }
  }

  public async registerActiveDevice(uid: string, reg: any): Promise<void> {
    if (!uid || uid.startsWith('guest_') || !reg?.deviceId) return;
    if (!this.isOnline() || !this.canUseWebFirestoreSdk(uid)) return;
    if (getTestTransport()) return;
    try {
      const availability = await checkFirestoreDatabaseAvailability();
      if (!availability.firestoreAvailable) return;
      await setDoc(
        doc(db, 'users', uid, 'devices', sanitizeRecordId(reg.deviceId)),
        sanitizeForFirestore({
          deviceId: reg.deviceId,
          ownerUid: uid,
          platform: reg.platform || 'web',
          deviceLabel: reg.deviceLabel || 'Web Device',
          appVersion: reg.appVersion || CURRENT_APP_VERSION,
          registeredAt: reg.registeredAt || Date.now(),
          lastActiveAt: Date.now(),
          authorized: reg.authorized !== false,
          deletionGeneration: offlineRoomDb.getDeletionGeneration(uid),
        }),
        { merge: true }
      );
    } catch {
      // ignore non-blocking device metadata sync errors
    }
  }

  public async updateCloudSyncMetadata(uid: string): Promise<void> {
    if (!uid || uid.startsWith('guest_') || !this.isOnline() || !this.canUseWebFirestoreSdk(uid)) return;
    if (getTestTransport()) return;
    try {
      const counts = offlineRoomDb.getCounts(uid);
      const reg = offlineRoomDb.getOrCreateDeviceRegistration(uid);
      await setDoc(
        doc(db, 'users', uid, 'syncMetadata', 'status'),
        sanitizeForFirestore({
          ownerUid: uid,
          lastSyncedAt: Date.now(),
          deletionGeneration: offlineRoomDb.getDeletionGeneration(uid),
          pendingCount: counts.pending,
          failedCount: counts.failed,
          syncedCount: counts.synced,
          lastDeviceId: reg?.deviceId || '',
          updatedAt: Date.now(),
        }),
        { merge: true }
      );
    } catch {
      // ignore non-blocking syncMetadata write errors
    }
  }

  private async uploadSingleRoomRecord(uid: string, rec: OfflineRoomRecord): Promise<void> {
    if (!this.isAuthorizedFirebaseUser(uid) || rec.ownerUid !== uid) {
      void securityAuditLogger.record(
        this.getAuthenticatedUid() || uid,
        'CROSS_UID_BLOCKED',
        `Blocked upload attempt for record belonging to ${rec.ownerUid} while authenticated as ${this.getAuthenticatedUid() || 'none'}.`,
        'critical'
      );
      throw new Error('Account verification prevented cross-account sync.');
    }

    if (rec.module === 'milkManagement') {
      const milkMod = await import('../utils/milkManagementStorage');
      const res = await milkMod.syncMilkDataWithCloud({ skipRoomMarkFailed: true });
      if (res !== 'synced') {
        throw new Error(`Milk module cloud sync returned '${res}'`);
      }
      return;
    }

    if (rec.module === 'hamroPasal') {
      const { pasalFirestoreSync } = await import('../hamroPasal/storage/pasalFirestoreSync');
      const ok = await pasalFirestoreSync.uploadRoomRecordToCloud(uid, rec);
      if (!ok) {
        throw new Error('Hamro Pasal cloud upload failed');
      }
      return;
    }

    const safeId = sanitizeRecordId(rec.recordId);
    const modName = normalizeSyncModuleName(rec.module, rec.recordId, rec.payload);
    const isDelete = rec.action === 'delete' || rec.deleted === true;

    if (isDelete) {
      const isPermanentDelete = Boolean(
        rec.payload && typeof rec.payload === 'object' && rec.payload.permanentlyDeleted === true
      );
      if (!isPermanentDelete && offlineRoomDb.hasTombstone(uid, modName, rec.recordId)) {
        return;
      }
      await this.deleteEnvelopeFromFirestore(uid, modName, safeId, {
        permanentlyDeleted: isPermanentDelete,
        updatedAt: rec.updatedAt,
        version: rec.version,
      });
      if (isPermanentDelete) {
        if (rec.operationId) {
          offlineRoomDb.updateQueueOperationStatus(uid, rec.operationId, 'completed');
        }
        offlineRoomDb
          .getSyncQueue(uid)
          .filter(
            (op) =>
              op.operationType === 'PERMANENT_DELETE' &&
              op.recordId === rec.recordId &&
              op.status !== 'completed' &&
              op.status !== 'cancelled'
          )
          .forEach((op) => {
            offlineRoomDb.updateQueueOperationStatus(uid, op.operationId, 'completed');
          });
        offlineRoomDb.upsertTombstone({
          recordId: rec.recordId,
          ownerUid: uid,
          moduleName: modName,
          originalCollection: modName,
          originalDocumentId: rec.recordId,
          deletionGeneration: rec.deletionGeneration ?? offlineRoomDb.getDeletionGeneration(uid),
          deletedAt: coerceFiniteTimestamp(rec.updatedAt, Date.now()),
          operationId: rec.operationId || `perm_sync_${Date.now()}`,
          serverConfirmed: true,
        });
      }
      if (typeof window !== 'undefined') {
        localStorage.removeItem(`ghaule_synced_v_${uid}_${rec.module}_${rec.recordId}`);
      }
      return;
    }

    // Never upload a stale CREATE/UPDATE over a permanent deletion tombstone
    if (offlineRoomDb.hasTombstone(uid, modName, rec.recordId)) {
      if (rec.operationId) {
        offlineRoomDb.updateQueueOperationStatus(uid, rec.operationId, 'cancelled', 'Permanently deleted');
      }
      return;
    }

    const now = Date.now();
    const isRecycleBin = modName === 'recycle_bin' || modName === 'recycleBin';

    const rawPayload = isRecycleBin
      ? rec.payload && typeof rec.payload === 'object'
        ? await resolveRecordAttachmentsForCloud(uid, modName, safeId, {
            ...rec.payload,
            id: rec.recordId,
            recordId: rec.recordId,
            ownerUid: uid,
          })
        : { id: rec.recordId, recordId: rec.recordId, ownerUid: uid }
      : rec.payload && typeof rec.payload === 'object'
      ? await resolveRecordAttachmentsForCloud(uid, modName, safeId, {
          ...rec.payload,
          id: rec.recordId,
          ownerUid: uid,
        })
      : { value: rec.payload, id: rec.recordId, ownerUid: uid };

    const encryptedData = await userDriveCrypto.encryptRecordPayload(uid, {
      module: modName,
      recordId: safeId,
      version: rec.version || 1,
      payload: rawPayload,
    });

    const envelope = buildSanitizedUserRecordEnvelope({
      uid,
      module: modName,
      recordId: rec.recordId,
      payload: encryptedData,
      version: rec.version,
      createdAt: rec.createdAt,
      updatedAt: rec.updatedAt,
      syncedAt: now,
      action: 'set',
      deleted: false,
      operationId: rec.operationId,
      deletionGeneration: rec.deletionGeneration ?? offlineRoomDb.getDeletionGeneration(uid),
      syncStatus: 'Synced to Cloud',
      deletedAtSentinel: isRecycleBin
        ? getTestTransport()
          ? coerceFiniteTimestamp(rawPayload?.deletedAt, now)
          : serverTimestamp()
        : undefined,
    });

    if (isRecycleBin && rawPayload && typeof rawPayload === 'object') {
      const validStatuses = new Set(['active', 'restored', 'permanently_deleted', 'expired']);
      const rawSt = String(rawPayload.deletionStatus || 'active');
      envelope.deletionStatus = validStatuses.has(rawSt) ? rawSt : 'active';
      if (rawPayload.expiresAt !== undefined && rawPayload.expiresAt !== null) {
        const expMs = coerceFiniteTimestamp(rawPayload.expiresAt, -1);
        if (expMs >= 0) envelope.expiresAtMs = expMs;
      }
    }

    await this.writeEnvelopeToFirestore(uid, modName, safeId, envelope);
    if (rec.operationId) {
      offlineRoomDb.updateQueueOperationStatus(uid, rec.operationId, 'completed');
    }
    if (!isRecycleBin && modName !== 'settings' && modName !== 'syncMetadata' && !getTestTransport()) {
      const matchedVh = offlineRoomDb
        .getVersionHistory(uid, modName, rec.recordId)
        .find((v) => v.operationId === rec.operationId || v.version === (rec.version || 1));
      const versionId = matchedVh?.versionId || `vh_${safeId}_v${rec.version || 1}_${now}`;
      const encryptedSnapshot = await userDriveCrypto
        .encryptRecordPayload(uid, {
          module: 'versionHistory',
          recordId: versionId,
          version: rec.version || 1,
          payload: {
            recordName: matchedVh?.recordName || '',
            previousValues: matchedVh?.previousValues ?? null,
            updatedValues: matchedVh?.updatedValues ?? rawPayload,
            snapshot: matchedVh?.snapshot ?? rawPayload,
          },
        })
        .catch(() => null);
      void setDoc(
        doc(db, 'users', uid, 'versionHistory', versionId),
        sanitizeForFirestore({
          versionId,
          ownerUid: uid,
          moduleName: modName,
          recordId: rec.recordId,
          recordName: `${modName} #${rec.recordId.slice(0, 12)}`,
          version: rec.version || 1,
          operationType: matchedVh?.operationType || 'UPDATE',
          operationId: rec.operationId || '',
          deletionGeneration: rec.deletionGeneration ?? offlineRoomDb.getDeletionGeneration(uid),
          createdAt: matchedVh?.createdAt || now,
          ...(encryptedSnapshot
            ? { encryptedSnapshot }
            : {
                previousValues: matchedVh?.previousValues ?? null,
                updatedValues: matchedVh?.updatedValues ?? rawPayload,
                snapshot: rawPayload,
              }),
          ...(matchedVh?.restoredFromVersionId
            ? { restoredFromVersionId: matchedVh.restoredFromVersionId }
            : {}),
        })
      ).catch(() => {});
    }
  }

  private scheduleAutoRetry(uid: string, attempt: number) {
    if (typeof window === 'undefined') return;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (!this.isOnline()) return;
    if (attempt > RETRY_DELAYS_MS.length) return;

    const delay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)];
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.isOnline() && this.isAuthorizedFirebaseUser(uid)) {
        void this.flushPendingQueue(uid);
      }
    }, delay);
    this.retryTimer?.unref?.();
  }

  /**
   * Automatically flushes all PENDING_UPLOAD and FAILED records for `targetUid`
   * directly to MY Firebase Firestore + Storage (`users/{uid}/{module}/{recordId}`).
   * Never drops pending items on failure or offline disconnect.
   */
  public async retryFailedOperations(targetUid?: string): Promise<void> {
    const uid = targetUid || this.activeSyncUid || this.getAuthenticatedUid();
    if (!uid || uid.startsWith('guest_')) return;
    await this.flushPendingQueue(uid, { forceRetryFailed: true });
  }

  public async syncNow(targetUid?: string, options?: { forceRetryFailed?: boolean }): Promise<SyncStatusSummary> {
    const uid = targetUid || this.activeSyncUid || this.getAuthenticatedUid();
    if (uid && !uid.startsWith('guest_')) {
      await this.flushPendingQueue(uid, { forceRetryFailed: options?.forceRetryFailed ?? true });
    }
    return this.getStatusSummary(uid);
  }

  public async flushPendingQueue(
    targetUid?: string,
    options?: { forceRetryFailed?: boolean }
  ): Promise<void> {
    if (this.flushInFlight) {
      const requestedUid = targetUid || this.activeSyncUid || this.getAuthenticatedUid();
      if (requestedUid && !requestedUid.startsWith('guest_')) {
        this.pendingFollowupFlushUid = requestedUid;
      }
      await this.flushInFlight;
      const followupUid = this.pendingFollowupFlushUid;
      this.pendingFollowupFlushUid = null;
      if (
        followupUid &&
        this.isOnline() &&
        this.isAuthorizedFirebaseUser(followupUid) &&
        offlineRoomDb.getRecordsForUid(followupUid).some((r) => r.syncState === 'PENDING_UPLOAD')
      ) {
        return this.flushPendingQueue(followupUid, options);
      }
      return;
    }

    const capturedEpoch = this.syncEpoch;
    const currentUid = targetUid || this.activeSyncUid || this.getAuthenticatedUid();
    if (!currentUid || currentUid.startsWith('guest_')) return;

    if (!this.isAuthorizedFirebaseUser(currentUid) || capturedEpoch !== this.syncEpoch) {
      return;
    }

    if (!this.canUseWebFirestoreSdk(currentUid)) {
      try {
        window.AndroidSync?.triggerImmediateSync?.(currentUid);
      } catch {}
      this.reconcileFromNativeRoom(currentUid);
      const counts = offlineRoomDb.getCounts(currentUid);
      this.currentStatus = counts.failed > 0 ? 'error' : counts.pending > 0 ? 'pending' : 'synced';
      this.notifyListeners();
      return;
    }

    // Self-heal any legacy malformed Room records (invalid modules, NaN timestamps, undefined fields, stuck SYNCING)
    offlineRoomDb.repairQueuedRecordsForUid(currentUid);

    if (!this.isOnline()) {
      this.currentStatus = 'offline';
      this.notifyListeners();
      return;
    }

    const run = async () => {
      const serverTombstone = await this.syncServerDeletionTombstone(currentUid);

      if (serverTombstone.deviceRevoked || isCurrentDeviceRevoked(currentUid)) {
        this.lastErrorMessage = 'This device authorization was revoked. Cloud sync is paused.';
        this.currentStatus = 'error';
        this.notifyListeners();
        return;
      }

      if (serverTombstone.locked || (await this.checkWriteLock(currentUid))) {
        this.lastErrorMessage = 'Sync paused while account deletion is in progress.';
        this.currentStatus = 'pending';
        this.notifyListeners();
        return;
      }

      // Migrate legacy-only queue items into Room mirror
      const legacyQueue = this.getLegacyPendingQueue(currentUid);
      legacyQueue.forEach((lq) => {
        if (!lq || String(lq.collection) === 'profile') return;
        const ts = coerceFiniteTimestamp(lq.updatedAt ?? lq.timestamp, Date.now());
        if (serverTombstone.deletedBeforeAt > 0 && ts <= serverTombstone.deletedBeforeAt) {
          return;
        }
        const normMod = normalizeSyncModuleName(lq.collection, lq.id, lq.data);
        const key = makeRoomLocalKey(currentUid, normMod, lq.id);
        const existing = offlineRoomDb.getRecordsForUid(currentUid).find((r) => r.localKey === key);
        if (!existing) {
          offlineRoomDb.upsertLocalPending({
            ownerUid: currentUid,
            module: normMod,
            recordId: lq.id,
            collectionPath: this.resolveCloudPath(currentUid, normMod, lq.id),
            action: lq.action,
            payload: lq.data,
            updatedAt: ts,
            version: lq.version,
          });
        }
      });

      const queueOps = offlineRoomDb.getSyncQueue(currentUid);
      const nextRetryMap = new Map(queueOps.map((op) => [`${op.moduleName}:${op.recordId}`, op]));
      const nowMs = Date.now();
      const forceRetryFailed = Boolean(options?.forceRetryFailed);

      // Purge any stale pre-deletion queued records so wiped data can never be re-uploaded from an old offline queue
      const rawPendingOrFailed = offlineRoomDb
        .getPendingAndFailedForUid(currentUid)
        .filter((r) => String(r.module) !== 'profile');
      const allPendingOrFailed = rawPendingOrFailed.filter((rec) => {
        const isPermanentDeleteOp =
          rec.action === 'delete' && Boolean(rec.payload?.permanentlyDeleted);
        const isTombstonedWrite =
          !isPermanentDeleteOp &&
          offlineRoomDb.hasTombstone(currentUid, String(rec.module), rec.recordId);
        const isStaleByTs =
          serverTombstone.deletedBeforeAt > 0 &&
          coerceFiniteTimestamp(rec.updatedAt, 0) <= serverTombstone.deletedBeforeAt;
        const isStaleByGen =
          serverTombstone.deletionGeneration > 0 &&
          Number(rec.deletionGeneration ?? 0) < serverTombstone.deletionGeneration;
        if (isTombstonedWrite || isStaleByTs || isStaleByGen) {
          offlineRoomDb.removeRecordByKey(currentUid, rec.localKey);
          if (rec.operationId) {
            offlineRoomDb.updateQueueOperationStatus(
              currentUid,
              rec.operationId,
              'cancelled',
              isTombstonedWrite
                ? 'Blocked stale sync for permanently deleted record'
                : 'Stale pre-deletion record discarded'
            );
          }
          this.removeFromLegacyQueue(currentUid, String(rec.module), rec.recordId);
          return false;
        }
        return true;
      });

      const pendingList = allPendingOrFailed.filter((rec) => {
        if (forceRetryFailed || rec.syncState !== 'FAILED') return true;
        const op = nextRetryMap.get(`${rec.module}:${rec.recordId}`);
        // Respect per-record exponential backoff window when retrying automatically;
        // if no queue op entry or test environment calls flush directly right after a failure
        // where nextRetryAt isn't pushed far out unless retryCount > 0, check explicitly:
        if (op && op.status === 'failed' && Number(op.nextRetryAt || 0) > nowMs && !getTestTransport()) {
          return false;
        }
        return true;
      });

      if (allPendingOrFailed.length === 0) {
        this.setLegacyPendingQueue(currentUid, []);
        this.lastErrorMessage = null;
        if (this.isOnline() && capturedEpoch === this.syncEpoch) {
          this.currentStatus = 'synced';
          this.notifyListeners();
        }
        return;
      }

      if (pendingList.length === 0) {
        // All remaining failed operations are waiting for their exponential backoff timer
        this.currentStatus = 'error';
        this.scheduleAutoRetry(currentUid, 1);
        this.notifyListeners();
        return;
      }

      if (!this.isOnline()) {
        this.currentStatus = 'offline';
        this.notifyListeners();
        return;
      }

      this.currentStatus = 'syncing';
      this.notifyListeners();

      let maxRetry = 0;
      let anyFailed = false;
      let permanentAuthFailure = false;
      let confirmedPermanentDeletesCount = 0;
      let cursor = 0;

      const worker = async () => {
        while (cursor < pendingList.length) {
          if (
            capturedEpoch !== this.syncEpoch ||
            !this.isOnline() ||
            !this.isAuthorizedFirebaseUser(currentUid) ||
            permanentAuthFailure
          ) {
            break;
          }
          const rec = pendingList[cursor++];
          if (!rec) break;

          try {
            offlineRoomDb.markSyncing(currentUid, rec.localKey);
            this.notifyListeners();

            await this.uploadSingleRoomRecord(currentUid, rec);
            const wasPermanentDelete =
              rec.action === 'delete' && Boolean(rec.payload?.permanentlyDeleted);
            if (wasPermanentDelete) {
              confirmedPermanentDeletesCount += 1;
            }
            if (capturedEpoch !== this.syncEpoch) {
              offlineRoomDb.markSynced(currentUid, rec.localKey, Date.now());
              this.removeFromLegacyQueue(currentUid, String(rec.module), rec.recordId);
              break;
            }
            offlineRoomDb.markSynced(currentUid, rec.localKey, Date.now());
            this.removeFromLegacyQueue(currentUid, String(rec.module), rec.recordId);

            const itemEpoch = coerceFiniteTimestamp(
              rec.payload?._updatedAt ?? rec.payload?.updatedAt ?? rec.payload?.timestamp ?? rec.updatedAt,
              0
            );
            if (typeof window !== 'undefined' && rec.action === 'set' && itemEpoch > 0) {
              localStorage.setItem(
                `ghaule_synced_v_${currentUid}_${rec.module}_${rec.recordId}`,
                String(itemEpoch)
              );
            }
            connectionMonitor.recordSuccess();
          } catch (err: any) {
            const classified = reportAppError(err, {
              context: 'cloud_sync_flush',
              silent: true,
            });
            this.lastErrorMessage = classified.userMessage;
            this.recordUidSyncTimestamp(currentUid, 'failed', Date.now());
            anyFailed = true;
            offlineRoomDb.markFailed(currentUid, rec.localKey, classified.userMessage);
            if (isGlobalAuthFailure(classified.category, err, this.isAuthorizedFirebaseUser(currentUid))) {
              permanentAuthFailure = true;
              if (classified.category === 'session_expired') {
                reportAppError(err, { context: 'session_expired' });
              }
              break;
            }
            maxRetry = Math.max(maxRetry, rec.retryCount + 1);
          }
        }
      };

      const workerCount = Math.min(UPLOAD_CONCURRENCY, pendingList.length);
      await Promise.all(Array.from({ length: workerCount }, () => worker()));

      if (capturedEpoch !== this.syncEpoch) {
        return;
      }

      const afterCounts = offlineRoomDb.getCounts(currentUid);
      if (afterCounts.pending === 0 && afterCounts.failed === 0) {
        this.setLegacyPendingQueue(currentUid, []);
        this.currentStatus = 'synced';
        this.recordUidSyncTimestamp(currentUid, 'synced', Date.now());
        this.lastErrorMessage = null;
        if (pendingList.length > 0 && this.isOnline() && this.isAuthorizedFirebaseUser(currentUid)) {
          emitUnifiedNotification({
            ownerUid: currentUid,
            title: 'Cloud Sync Completed',
            message: `${pendingList.length} pending record${pendingList.length === 1 ? '' : 's'} synced securely to Firebase.`,
            type: 'cloud_sync_completed',
            relatedModule: 'sync_status',
            dedupKey: `sync_ok_${currentUid}`,
            dedupWindowMs: 300_000,
            triggerOsPush: false,
            triggerAlertCue: false,
          });
        }
      } else if (!this.isOnline()) {
        this.currentStatus = 'offline';
      } else if (permanentAuthFailure) {
        this.currentStatus = 'error';
        emitUnifiedNotification({
          ownerUid: currentUid,
          title: 'Cloud Sync Failed',
          message: this.lastErrorMessage || 'Cloud authentication expired. Sign in again to resume syncing.',
          type: 'cloud_sync_failed',
          relatedModule: 'sync_status',
          dedupKey: `sync_err_${currentUid}`,
          dedupWindowMs: 300_000,
          triggerOsPush: false,
        });
      } else if (anyFailed || afterCounts.failed > 0) {
        this.currentStatus = 'error';
        this.scheduleAutoRetry(currentUid, maxRetry);
        emitUnifiedNotification({
          ownerUid: currentUid,
          title: 'Cloud Sync Failed',
          message: this.lastErrorMessage || `${afterCounts.failed || 1} record(s) failed to sync and will retry automatically.`,
          type: 'cloud_sync_failed',
          relatedModule: 'sync_status',
          dedupKey: `sync_err_${currentUid}`,
          dedupWindowMs: 300_000,
          triggerOsPush: false,
        });
      } else {
        this.currentStatus = 'pending';
        this.scheduleAutoRetry(currentUid, 0);
      }

      if (this.isOnline() && this.isAuthorizedFirebaseUser(currentUid)) {
        offlineRoomDb.touchCurrentDeviceSync(currentUid, Date.now());
        void retryPendingStorageCleanup(currentUid).catch(() => {});
        void this.updateCloudSyncMetadata(currentUid);
      }

      if (confirmedPermanentDeletesCount > 0) {
        invalidateAllStorageCaches(currentUid);
        void notifyBackendStorageCacheInvalidation();
      }

      this.notifyListeners();
    };

    this.flushInFlight = run().finally(() => {
      this.flushInFlight = null;
    });
    return this.flushInFlight;
  }

  public async inspectAndPrepareRemoteRestore(uid: string): Promise<{
    backupSizeBytes: number;
    recordFileCount: number;
    snapshotBackupCount: number;
    hasWrappedRecoveryKey: boolean;
    vaultReady: boolean;
    restoreStatus: RestoreStatusState;
    restoreMessage: string;
  }> {
    const empty = {
      backupSizeBytes: 0,
      recordFileCount: 0,
      snapshotBackupCount: 0,
      hasWrappedRecoveryKey: false,
      vaultReady: true,
      restoreStatus: 'idle' as RestoreStatusState,
      restoreMessage: 'Sign in with your Google Account to automatically back up and sync your data.',
    };
    if (
      !uid ||
      uid.startsWith('guest_') ||
      !this.isAuthorizedFirebaseUser(uid) ||
      !this.canUseWebFirestoreSdk(uid)
    ) {
      return empty;
    }

    try {
      let totalRemoteRecords = 0;
      const testTransport = getTestTransport();
      let snapshotBackupCount = 0;

      if (testTransport) {
        const counts = await processInChunks(USER_SYNC_MODULES, QUERY_BATCH_CONCURRENCY, async (mod) => {
          const items = await testTransport.listModuleRecords(uid, mod, 0);
          return items.length;
        });
        totalRemoteRecords = counts.reduce((sum, c) => sum + c, 0);
        snapshotBackupCount = (await testTransport.listModuleRecords(uid, 'backups', 0)).length;
      } else {
        const availability = await checkFirestoreDatabaseAvailability();
        if (!availability.firestoreAvailable) {
          throw new Error(
            availability.message ||
              'Cloud sync service is temporarily unavailable. Your records remain safely saved on this device.'
          );
        }
        const [moduleCounts, backupsSnap] = await Promise.all([
          processInChunks(USER_SYNC_MODULES, QUERY_BATCH_CONCURRENCY, async (mod) => {
            const startedAt = Date.now();
            const snap = await getDocs(query(collection(db, 'users', uid, mod), limit(FIRESTORE_PAGE_SIZE)));
            recordFirestoreOpMetric('read', Date.now() - startedAt);
            return snap.size;
          }),
          (async () => {
            const startedAt = Date.now();
            const snap = await getDocs(query(collection(db, 'users', uid, 'backups'), limit(FIRESTORE_PAGE_SIZE)));
            recordFirestoreOpMetric('read', Date.now() - startedAt);
            return snap;
          })(),
        ]);
        totalRemoteRecords = moduleCounts.reduce((sum, c) => sum + c, 0);
        snapshotBackupCount = backupsSnap.size;
      }

      const localCount = offlineRoomDb.getCounts(uid).total;
      let restoreStatus: RestoreStatusState = 'idle';
      let restoreMessage = 'Up to date with your Google Account cloud.';

      if (totalRemoteRecords > 0 && localCount > 0) {
        restoreStatus = 'merge_required';
        restoreMessage = `Found ${totalRemoteRecords} cloud record(s) in your Google Account. You can Merge with local records or Replace local data.`;
      } else if (totalRemoteRecords > 0) {
        restoreStatus = 'available';
        restoreMessage = `Ready to restore ${totalRemoteRecords} cloud record(s) from your Google Account.`;
      }

      this.restoreStatusByUid.set(uid, restoreStatus);
      this.restoreMessageByUid.set(uid, restoreMessage);
      this.notifyListeners();

      return {
        backupSizeBytes: totalRemoteRecords * 512,
        recordFileCount: totalRemoteRecords,
        snapshotBackupCount,
        hasWrappedRecoveryKey: false,
        vaultReady: true,
        restoreStatus,
        restoreMessage,
      };
    } catch (err: any) {
      const msg = err?.message || 'Unable to inspect your account cloud records right now.';
      this.restoreStatusByUid.set(uid, 'error');
      this.restoreMessageByUid.set(uid, msg);
      this.notifyListeners();
      return {
        ...empty,
        restoreStatus: 'error',
        restoreMessage: msg,
      };
    }
  }

  /**
   * Downloads cloud records belonging ONLY to the authenticated UID from MY Firebase Firestore
   * (`users/{uid}/{module}`). Supports incremental sync via `updatedAt` and full resync.
   */
  public async pullAllUserDataFromCloud(
    uid: string,
    options?: { fullResync?: boolean }
  ): Promise<CloudPullResult> {
    const result: CloudPullResult = {
      notes: [],
      history: [],
      customers: [],
      milkDiary: [],
      byajLedger: [],
      khetJotai: [],
      carBookings: [],
      universalBills: [],
      calendarReminders: [],
      recycleBin: [],
      ramNaamJaapSessions: { sitaram: [], radhe_radhe: [] },
      ramNaamJaapSettings: {},
      branding: undefined,
      settings: {},
      bankInvestment: undefined,
      milkManagement: undefined,
      privateProfile: undefined,
      pasalRecords: [],
      deletedIds: [],
      pulledCount: 0,
      undecryptableCount: 0,
    };

    if (!uid || uid.startsWith('guest_')) return result;
    if (!this.isAuthorizedFirebaseUser(uid) || !this.isOnline() || !this.canUseWebFirestoreSdk(uid)) {
      return result;
    }

    const capturedEpoch = this.syncEpoch;
    try {
      this.currentStatus = 'syncing';
      this.restoreStatusByUid.set(uid, 'restoring');
      this.notifyListeners();

      const serverTombstone = await this.syncServerDeletionTombstone(uid);
      if (serverTombstone.deviceRevoked || serverTombstone.locked) {
        return result;
      }

      const modifiedAfterMs = options?.fullResync ? 0 : this.getLastPullTimestamp(uid);
      const testTransport = getTestTransport();
      const pulledEnvelopes: Array<{ module: string; docId: string; raw: Record<string, any> }> = [];

      if (testTransport) {
        await processInChunks(USER_SYNC_MODULES, QUERY_BATCH_CONCURRENCY, async (mod) => {
          if (capturedEpoch !== this.syncEpoch || !this.isAuthorizedFirebaseUser(uid)) {
            return;
          }
          const items = await testTransport.listModuleRecords(uid, mod, modifiedAfterMs);
          items.forEach((raw) => {
            pulledEnvelopes.push({
              module: mod,
              docId: String(raw.id || ''),
              raw,
            });
          });
        });
      } else {
        const availability = await checkFirestoreDatabaseAvailability();
        if (!availability.firestoreAvailable) {
          return result;
        }
        await processInChunks(USER_SYNC_MODULES, QUERY_BATCH_CONCURRENCY, async (mod) => {
          if (capturedEpoch !== this.syncEpoch || !this.isAuthorizedFirebaseUser(uid)) {
            return;
          }
          const colRef = collection(db, 'users', uid, mod);
          let cursorDoc: QueryDocumentSnapshot | null = null;
          let hasMore = true;

          while (hasMore) {
            if (capturedEpoch !== this.syncEpoch || !this.isAuthorizedFirebaseUser(uid)) {
              return;
            }
            const constraints: any[] = [];
            if (modifiedAfterMs > 0) {
              constraints.push(where('updatedAt', '>', modifiedAfterMs));
            }
            constraints.push(orderBy('updatedAt', 'asc'));
            if (cursorDoc) {
              constraints.push(startAfter(cursorDoc));
            }
            constraints.push(limit(FIRESTORE_PAGE_SIZE));

            const startedAt = Date.now();
            let snap;
            try {
              snap = await getDocs(query(colRef, ...constraints));
            } catch {
              // Bounded fallback if a legacy subcollection contains docs without indexed updatedAt
              snap = await getDocs(query(colRef, limit(FIRESTORE_PAGE_SIZE)));
              hasMore = false;
            }
            recordFirestoreOpMetric('read', Date.now() - startedAt);

            snap.forEach((docSnap) => {
              const raw = docSnap.data() as Record<string, any>;
              pulledEnvelopes.push({
                module: mod,
                docId: docSnap.id,
                raw,
              });
            });

            if (snap.docs.length < FIRESTORE_PAGE_SIZE) {
              hasMore = false;
            } else {
              cursorDoc = snap.docs[snap.docs.length - 1];
            }
          }
        });
      }

      if (capturedEpoch !== this.syncEpoch || !this.isAuthorizedFirebaseUser(uid)) {
        return result;
      }

      let maxRemoteTs = modifiedAfterMs;
      const legacyPlaintextKeys: Array<{ module: string; recordId: string }> = [];

      for (const item of pulledEnvelopes) {
        if (capturedEpoch !== this.syncEpoch) break;
        const raw = item.raw;
        if (!raw || (raw.ownerUid && raw.ownerUid !== uid)) continue;
        const mod = String(raw.module || item.module);
        const rawRecId = String(raw.id || raw.recordId || item.docId);
        const isDelete = raw.action === 'delete' || raw.deleted === true;
        const version = Number(raw.version || 1);
        const rawInner = raw.data && typeof raw.data === 'object' ? raw.data : raw;

        let baseD = rawInner;
        if (!isDelete && userDriveCrypto.isE2eeEnvelope(rawInner)) {
          try {
            baseD = await userDriveCrypto.decryptRecordPayload(uid, rawInner, {
              module: mod,
              recordId: sanitizeRecordId(rawRecId),
              version,
            });
          } catch {
            result.undecryptableCount += 1;
            continue;
          }
        } else if (!isDelete && rawInner && typeof rawInner === 'object' && mod !== 'settings') {
          legacyPlaintextKeys.push({ module: mod, recordId: rawRecId });
        }

        const d =
          mod === 'recycle_bin'
            ? {
                ...baseD,
                recordId: raw.recordId || baseD?.recordId || rawRecId,
                deletionStatus: raw.deletionStatus || baseD?.deletionStatus,
                expiresAtMs: raw.expiresAtMs ?? baseD?.expiresAtMs,
                serverDeletedAt: raw.serverDeletedAt ?? baseD?.serverDeletedAt,
                serverExpiresAt: raw.serverExpiresAt ?? baseD?.serverExpiresAt,
              }
            : baseD;
        if (d?.ownerUid && d.ownerUid !== uid) continue;

        const recId = String(raw.id || d?.id || item.docId);
        const isRecordDeleted = isDelete || d?.deleted === true;
        const updatedAt = Number(raw.updatedAt || d?.updatedAt || d?.timestamp || Date.now());
        const remoteDeletionGen =
          typeof raw.deletionGeneration === 'number' ? raw.deletionGeneration : undefined;
        maxRemoteTs = Math.max(maxRemoteTs, updatedAt);

        const isStaleDeletedRecord =
          !isRecordDeleted &&
          ((serverTombstone.deletedBeforeAt > 0 && updatedAt <= serverTombstone.deletedBeforeAt) ||
            (typeof remoteDeletionGen === 'number' &&
              serverTombstone.deletionGeneration > 0 &&
              remoteDeletionGen < serverTombstone.deletionGeneration));

        if (
          isStaleDeletedRecord ||
          (!isRecordDeleted &&
            (raw.deletionStatus === 'permanently_deleted' ||
              offlineRoomDb.hasTombstone(uid, mod, recId)))
        ) {
          continue;
        }

        offlineRoomDb.upsertRemoteSynced({
          ownerUid: uid,
          module: mod,
          recordId: recId,
          collectionPath: this.resolveCloudPath(uid, mod, recId),
          payload: d,
          updatedAt,
          version: Number(raw.version || d?._version || 1),
          action: isRecordDeleted ? 'delete' : 'set',
          deleted: isRecordDeleted,
          deletionGeneration: remoteDeletionGen,
        });

        result.pulledCount += 1;

        if (mod === 'recycle_bin' || mod === 'recycleBin') {
          result.recycleBin!.push({ recordId: recId, data: d, isDelete });
          applyRemoteRecycleBinEnvelope(uid, recId, d, isDelete);
          continue;
        }

        if (isDelete) {
          result.deletedIds!.push({ module: mod, id: recId });
          continue;
        }

        if (
          isPermanentlyDeletedTombstone(uid, mod, recId) ||
          isRecordActiveInRecycleBin(uid, mod, recId, updatedAt) ||
          offlineRoomDb.hasTombstone(uid, mod, recId)
        ) {
          continue;
        }

        if (mod === 'notes') {
          result.notes.push({ ...d, id: recId } as NoteItem);
        } else if (mod === 'history' || mod === 'calculations' || mod === 'gold_silver' || mod === 'shop' || mod === 'bank') {
          result.history.push({ ...d, id: recId } as CalculationHistoryItem);
        } else if (mod === 'tractor') {
          result.khetJotai.push({ ...d, id: recId } as KhetJotaiRecord);
        } else if (mod === 'documents') {
          result.universalBills!.push({ ...d, id: recId, ownerUid: uid });
        } else if (
          mod === 'savedRecords' ||
          mod === 'customers' ||
          mod === 'dairy' ||
          mod === 'milkDiary' ||
          mod === 'milkRecords' ||
          mod === 'byaj' ||
          mod === 'byajLedger' ||
          mod === 'transactions' ||
          mod === 'income_expense' ||
          mod === 'khata'
        ) {
          if (
            String(recId).startsWith('kj_') ||
            d.recordType === 'khet_jotai' ||
            ('farmerName' in d && 'totalWorkingSeconds' in d && 'hourlyRate' in d)
          ) {
            result.khetJotai.push({ ...d, id: recId } as KhetJotaiRecord);
          } else if (
            String(recId).startsWith('CB-') ||
            d.recordType === 'car_booking' ||
            ('fromLocation' in d && 'toLocation' in d && 'journeyDate' in d)
          ) {
            result.carBookings!.push({ ...d, id: recId } as CarBookingRecord);
          } else if (d.recordType === 'universal_bill' || 'billNumber' in d) {
            result.universalBills!.push({ ...d, id: recId, ownerUid: uid });
          } else if (d.recordType === 'calendar_reminder' || String(recId).startsWith('rem_')) {
            result.calendarReminders!.push({ ...d, id: recId, ownerUid: uid });
          } else if (
            mod === 'byaj' ||
            mod === 'byajLedger' ||
            String(recId).startsWith('byaj_') ||
            ('principal' in d && 'monthlyRate' in d && 'borrowerName' in d)
          ) {
            result.byajLedger.push({ ...d, id: recId } as ByajLedgerEntry);
          } else if (
            mod === 'customers' ||
            mod === 'khata' ||
            mod === 'transactions' ||
            mod === 'income_expense' ||
            d.transactions ||
            ('balance' in d && 'phone' in d)
          ) {
            result.customers.push({ ...d, id: recId } as CustomerItem);
          } else if (mod === 'dairy' || mod === 'milkDiary' || mod === 'milkRecords' || 'morningLtr' in d || 'ratePerLtr' in d) {
            result.milkDiary.push({ ...d, id: recId } as MilkDiaryEntry);
          }
        } else if (mod === 'ramNaamJaap') {
          const isRadhe = d.mode === 'radhe_radhe' || d.mantra === 'राधे' || recId === 'settings_radhe_radhe';
          if (d.recordType === 'jaap_settings' || String(recId).startsWith('settings_')) {
            if (isRadhe) result.ramNaamJaapSettings!.radhe_radhe = d;
            else result.ramNaamJaapSettings!.sitaram = d;
          } else if (isRadhe) {
            result.ramNaamJaapSessions!.radhe_radhe.push({ ...d, id: recId, ownerUid: uid });
          } else {
            result.ramNaamJaapSessions!.sitaram.push({ ...d, id: recId, ownerUid: uid });
          }
        } else if (mod === 'settings') {
          if (recId === 'branding' || d.dairyName) {
            result.branding = d;
          } else if (recId === 'notification_settings') {
            result.settings = { ...result.settings, notificationSettings: d };
          } else if (recId === 'patro_prefs') {
            result.settings = { ...result.settings, patroCity: d.patroCity };
          } else {
            result.settings = { ...result.settings, ...d };
          }
        } else if (mod === 'branding') {
          result.branding = d;
        } else if (mod === 'bankInvestment') {
          result.bankInvestment = d;
        } else if (mod === 'milkManagement') {
          result.milkManagement = d;
        } else if (mod === 'privateProfile') {
          result.privateProfile = d;
        } else if (mod === 'hamroPasal') {
          result.pasalRecords!.push({ id: recId, data: d });
        }
      }

      if (maxRemoteTs > modifiedAfterMs) {
        this.setLastPullTimestamp(uid, maxRemoteTs);
      }

      // Sync Version History snapshots across devices when using live Cloud Firestore
      if (!testTransport && !this.isOfflineModeSafe() && auth.currentUser?.uid === uid) {
        await this.pullVersionHistoryFromCloud(uid).catch(() => 0);
      }

      this.undecryptableCountByUid.set(uid, result.undecryptableCount);

      if (legacyPlaintextKeys.length > 0 && !testTransport && !this.isOfflineModeSafe()) {
        void import('../security/e2eeMigration')
          .then((m) => m.runPlaintextToE2eeMigration(uid, { legacyPlaintextKeys }))
          .catch(() => {});
      }

      const counts = offlineRoomDb.getCounts(uid);
      this.currentStatus = counts.failed > 0 ? 'error' : counts.pending > 0 ? 'pending' : 'synced';
      this.recordUidSyncTimestamp(uid, 'synced', Date.now());
      this.lastErrorMessage =
        result.undecryptableCount > 0
          ? `${result.undecryptableCount} encrypted record(s) need your Recovery Key or Recovery Passphrase.`
          : null;
      this.restoreStatusByUid.set(uid, result.undecryptableCount > 0 ? 'error' : 'restored');
      this.restoreMessageByUid.set(
        uid,
        result.undecryptableCount > 0
          ? `${result.undecryptableCount} encrypted cloud record(s) require Recovery Key unlock.`
          : pulledEnvelopes.length > 0
          ? `Synced ${pulledEnvelopes.length} record(s) from your Google Account.`
          : 'Synced with your Google Account.'
      );
      connectionMonitor.recordSuccess();
      this.notifyListeners();
    } catch (err: any) {
      const classified = reportAppError(err, { context: 'cloud_sync', silent: true });
      const errText = classified.userMessage;
      this.lastErrorMessage = errText;
      this.recordUidSyncTimestamp(uid, 'failed', Date.now());
      this.restoreStatusByUid.set(uid, 'error');
      this.restoreMessageByUid.set(uid, errText);
      connectionMonitor.recordFailure(classified.category);
      this.currentStatus = !this.isOnline() ? 'offline' : 'error';
      this.notifyListeners();
    }

    return result;
  }

  /**
   * Executes explicit Merge or Replace Restore from MY Firebase Cloud Firestore (`users/{uid}/...`).
   */
  public async restoreOrMergeFromCloud(
    uid: string,
    mode: 'restore' | 'merge'
  ): Promise<{ success: boolean; pulledCount: number; message: string }> {
    if (!uid || uid.startsWith('guest_')) {
      return { success: false, pulledCount: 0, message: 'Sign in with a Google account first.' };
    }
    if (!this.isOnline()) {
      return { success: false, pulledCount: 0, message: 'Internet connection required to restore from your Google Account.' };
    }

    this.restoreStatusByUid.set(uid, 'restoring');
    this.notifyListeners();

    const cloudData = await this.pullAllUserDataFromCloud(uid, { fullResync: true });
    if (typeof localStorage !== 'undefined') {
      const prefix = `ghaule_u_${uid}_`;
      const applyCollection = (keySuffix: string, remoteItems: any[], modHint: string, idKey = 'id') => {
        const safeRemote = remoteItems.filter((item) => {
          if (!item || !item[idKey]) return false;
          const ts = Number(item.updatedAt || item.timestamp || 0);
          return (
            !isPermanentlyDeletedTombstone(uid, modHint, String(item[idKey])) &&
            !isRecordActiveInRecycleBin(uid, modHint, String(item[idKey]), ts)
          );
        });
        if (mode === 'restore') {
          localStorage.setItem(`${prefix}${keySuffix}`, JSON.stringify(safeRemote));
          return;
        }
        let existing: any[] = [];
        try {
          existing = JSON.parse(localStorage.getItem(`${prefix}${keySuffix}`) || '[]');
          if (!Array.isArray(existing)) existing = [];
        } catch {
          existing = [];
        }
        const map = new Map<string, any>();
        existing.forEach((item) => {
          if (item && item[idKey]) map.set(item[idKey], item);
        });
        safeRemote.forEach((item) => {
          if (!item || !item[idKey]) return;
          const prev = map.get(item[idKey]);
          const prevTs = Number(prev?.updatedAt || prev?.timestamp || 0);
          const nextTs = Number(item?.updatedAt || item?.timestamp || 0);
          if (!prev || nextTs >= prevTs) {
            map.set(item[idKey], item);
          }
        });
        cloudData.deletedIds?.forEach((del) => {
          if (!offlineRoomDb.hasUnsyncedLocalRecord(uid, del.module, del.id)) {
            map.delete(del.id);
          }
        });
        localStorage.setItem(`${prefix}${keySuffix}`, JSON.stringify(Array.from(map.values())));
      };

      applyCollection('notes', cloudData.notes, 'notes');
      applyCollection('calc_history', cloudData.history, 'history');
      applyCollection('customers', cloudData.customers, 'savedRecords');
      applyCollection('milk_diary', cloudData.milkDiary, 'savedRecords');
      applyCollection('byaj_ledger', cloudData.byajLedger, 'savedRecords');
      applyCollection('khet_jotai_records', cloudData.khetJotai, 'savedRecords');
      applyCollection('car_booking_records', cloudData.carBookings || [], 'savedRecords');
      applyCollection('universal_bills_v2', cloudData.universalBills || [], 'savedRecords');
      applyCollection('app_reminders', cloudData.calendarReminders || [], 'savedRecords');
      applyCollection('ram_naam_jaap_sessions_v1', cloudData.ramNaamJaapSessions?.sitaram || [], 'ramNaamJaap');
      applyCollection('radhe_radhe_jaap_sessions_v1', cloudData.ramNaamJaapSessions?.radhe_radhe || [], 'ramNaamJaap');
      if (cloudData.ramNaamJaapSettings?.sitaram) {
        localStorage.setItem(
          `${prefix}ram_naam_jaap_settings_v1`,
          JSON.stringify({
            dailyTarget: cloudData.ramNaamJaapSettings.sitaram.dailyTarget,
            updatedAt: cloudData.ramNaamJaapSettings.sitaram.updatedAt || Date.now(),
          })
        );
      }
      if (cloudData.ramNaamJaapSettings?.radhe_radhe) {
        localStorage.setItem(
          `${prefix}radhe_radhe_jaap_settings_v1`,
          JSON.stringify({
            dailyTarget: cloudData.ramNaamJaapSettings.radhe_radhe.dailyTarget,
            updatedAt: cloudData.ramNaamJaapSettings.radhe_radhe.updatedAt || Date.now(),
          })
        );
      }
    }

    const msg =
      mode === 'restore'
        ? `Restored ${cloudData.pulledCount} record(s) from your Google Account.`
        : `Merged ${cloudData.pulledCount} record(s) from your Google Account with this device.`;

    this.restoreStatusByUid.set(uid, 'restored');
    this.restoreMessageByUid.set(uid, msg);
    this.notifyDataUpdate('notes');
    this.notifyDataUpdate('history');
    this.notifyDataUpdate('customers');
    this.notifyDataUpdate('milkDiary');
    this.notifyDataUpdate('byaj');
    this.notifyDataUpdate('khetJotai');
    this.notifyDataUpdate('carBooking');
    this.notifyDataUpdate('universalBills');
    this.notifyDataUpdate('calendarReminders');
    this.notifyDataUpdate('ramNaamJaap');
    this.notifyDataUpdate('recycleBin');
    this.notifyListeners();

    return { success: true, pulledCount: cloudData.pulledCount, message: msg };
  }

  /**
   * Permanently deletes ALL cloud Firestore documents, Firebase Storage files,
   * local Room DB / IndexedDB records, and localStorage entries belonging strictly to `uid`.
   * Enforces strict UID ownership check and NEVER affects any other user's UID.
   */
  public async deleteAllUserCloudData(
    uid: string
  ): Promise<{ deletedDocs: number; deletedFiles: number }> {
    if (!uid || uid.startsWith('guest_')) {
      return { deletedDocs: 0, deletedFiles: 0 };
    }
    if (!this.isAuthorizedFirebaseUser(uid)) {
      throw new Error('Please sign in with the matching Google Account to delete these records.');
    }

    this.cancelAndIsolateForAccountSwitch(uid);

    let deletedDocs = 0;
    const allModulesToPurge = Array.from(
      new Set([
        ...USER_SYNC_MODULES,
        'sharedHisabIndex',
        'savedSharedHisab',
        'photos',
        'backups',
        'keyVault',
        'notifications',
        'documents',
        'tractor',
        'byaj',
        'byajLedger',
        'dairy',
        'milkDiary',
        'milkRecords',
        'khata',
        'customers',
        'transactions',
        'shop',
        'bank',
        'calculations',
        'settings',
        'recycle_bin',
        'securityAuditLogs',
        'auditLogs',
        'versionHistory',
        'devices',
        'syncMetadata',
        'recycleBin',
        'invoices',
        'incomeExpense',
        'goldSilver',
        'profile',
      ])
    );
    const testTransport = getTestTransport();

    if (this.isOnline()) {
      await keyEscrowManager.purgeCloudKeyVault(uid).catch(() => 0);

      await processInChunks(allModulesToPurge, QUERY_BATCH_CONCURRENCY, async (mod) => {
        try {
          if (testTransport) {
            const recs = await testTransport.listModuleRecords(uid, mod, 0);
            for (const rec of recs) {
              const recId = String(rec.id || '');
              if (recId && testTransport.deleteRecord) {
                await testTransport.deleteRecord(uid, mod, recId);
                deletedDocs += 1;
              }
            }
          } else {
            const colRef = collection(db, 'users', uid, mod);
            let more = true;
            while (more) {
              const readStart = Date.now();
              const snap = await getDocs(query(colRef, limit(FIRESTORE_PAGE_SIZE)));
              recordFirestoreOpMetric('read', Date.now() - readStart);
              if (snap.empty) {
                more = false;
                break;
              }
              const batch = writeBatch(db);
              snap.docs.forEach((docSnap) => {
                batch.delete(docSnap.ref);
                deletedDocs += 1;
              });
              const writeStart = Date.now();
              await batch.commit();
              recordFirestoreOpMetric('write', Date.now() - writeStart);
              if (snap.docs.length < FIRESTORE_PAGE_SIZE) {
                more = false;
              }
            }
          }
        } catch {
          // Continue purging remaining modules cleanly
        }
      });

      try {
        if (testTransport?.deleteUserRoot) {
          await testTransport.deleteUserRoot(uid);
          deletedDocs += 1;
        } else if (!testTransport) {
          const permSnap = await getDocs(collection(db, 'permanentDeletionRegistry', uid, 'records')).catch(() => null);
          if (permSnap && !permSnap.empty) {
            const b = writeBatch(db);
            permSnap.docs.forEach((d) => b.delete(d.ref));
            await b.commit().catch(() => {});
          }
          const devAuthSnap = await getDocs(collection(db, 'deviceAuthorizations', uid, 'devices')).catch(() => null);
          if (devAuthSnap && !devAuthSnap.empty) {
            const b = writeBatch(db);
            devAuthSnap.docs.forEach((d) => b.delete(d.ref));
            await b.commit().catch(() => {});
          }
          await deleteDoc(doc(db, 'backupValidation', uid)).catch(() => {});
          await deleteDoc(doc(db, 'users', uid)).catch(() => {});
          await deleteDoc(doc(db, 'account_governance', uid)).catch(() => {});
          deletedDocs += 1;
        }
      } catch {}
    }

    const deletedFiles = await deleteAllUserStorageFiles(uid);

    // Purge E2EE vault, local Room mirror, IndexedDB, native Android Room DB, and UID-scoped localStorage ONLY
    await userDriveCrypto.purgeUserVault(uid).catch(() => {});
    await offlineRoomDb.purgeUidLocalData(uid, {
      clearTombstones: true,
      preserveDeletionRequest: true,
    });
    if (typeof localStorage !== 'undefined') {
      const uidPrefixes = [
        `ghaule_u_${uid}_`,
        `ghaule_uid_${uid}_`,
        `ghaule_synced_v_${uid}_`,
        `ghaule_draft_${uid}_`,
      ];
      const exactKeys = new Set([
        this.getPendingQueueKey(uid),
        `${LAST_PULL_PREFIX}${uid}`,
        `${LAST_BACKUP_PREFIX}${uid}`,
        `ghaule_user_identity_${uid}`,
        `ghaule_room_records_v1_${uid}`,
        `ghaule_vault_dek_v2_${uid}`,
        `ghaule_vault_wrapped_v3_${uid}`,
        `ghaule_devices_v1_${uid}`,
        `ghaule_devices_list_v1_${uid}`,
        `ghaule_auto_backup_cfg_v1_${uid}`,
        `ghaule_new_phone_restore_v1_${uid}`,
        `ghaule_migration_report_${uid}`,
        `ghaule_pre_migration_snapshot_${uid}`,
        `ghaule_mdm_schema_ver_${uid}`,
        `ghaule_sec_audit_v1_${uid}`,
        `ghaule_e2ee_mig_v1_${uid}`,
        `ghaule_recovery_report_v1_${uid}`,
      ]);
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (!key) continue;
        if (exactKeys.has(key) || uidPrefixes.some((p) => key.startsWith(p))) {
          keysToRemove.push(key);
        }
      }
      keysToRemove.forEach((k) => localStorage.removeItem(k));
    }

    clearStorageMonitorCache(uid);
    invalidateAllStorageCaches(uid);
    void notifyBackendStorageCacheInvalidation();
    this.resetUidSyncMetrics(uid);

    return { deletedDocs, deletedFiles };
  }

  /**
   * Pulls Version History entries from `users/{uid}/versionHistory` safely,
   * transparently decrypting E2EE `encryptedSnapshot` envelopes and respecting tombstones.
   */
  public async pullVersionHistoryFromCloud(uid: string): Promise<number> {
    if (!uid || uid.startsWith('guest_') || !this.isOnline() || !this.isAuthorizedFirebaseUser(uid)) {
      return 0;
    }
    try {
      const snap = await getDocs(
        query(collection(db, 'users', uid, 'versionHistory'), orderBy('createdAt', 'desc'), limit(200))
      );
      if (snap.empty) return 0;
      const remoteEntries: VersionHistoryEntry[] = [];
      for (const d of snap.docs) {
        const v = d.data() || {};
        if (!v.recordId || !v.moduleName) continue;
        if (v.ownerUid && v.ownerUid !== uid) continue;
        let previousValues = v.previousValues ?? null;
        let updatedValues = v.updatedValues ?? v.snapshot;
        let snapshot = v.snapshot ?? v.updatedValues;
        let recordName = typeof v.recordName === 'string' ? v.recordName : undefined;
        if (v.encryptedSnapshot && userDriveCrypto.isE2eeEnvelope(v.encryptedSnapshot)) {
          try {
            const dec = await userDriveCrypto.decryptRecordPayload(uid, v.encryptedSnapshot, {
              module: 'versionHistory',
              recordId: String(v.versionId || d.id),
            });
            previousValues = dec.previousValues ?? null;
            updatedValues = dec.updatedValues ?? dec.snapshot;
            snapshot = dec.snapshot ?? dec.updatedValues;
            if (dec.recordName) recordName = String(dec.recordName);
          } catch {
            continue;
          }
        }
        remoteEntries.push({
          versionId: String(v.versionId || d.id),
          ownerUid: uid,
          recordId: String(v.recordId),
          recordName,
          moduleName: String(v.moduleName),
          version: Number(v.version || 1),
          operationType: (v.operationType || 'UPDATE') as VersionHistoryEntry['operationType'],
          operationId: String(v.operationId || d.id),
          deletionGeneration: typeof v.deletionGeneration === 'number' ? v.deletionGeneration : undefined,
          previousValues,
          updatedValues,
          snapshot,
          createdAt: Number(v.createdAt || Date.now()),
          ...(v.restoredFromVersionId ? { restoredFromVersionId: String(v.restoredFromVersionId) } : {}),
        });
      }
      return offlineRoomDb.upsertRemoteVersionHistory(uid, remoteEntries);
    } catch {
      return 0;
    }
  }

  private isOfflineModeSafe(): boolean {
    return (
      Boolean((globalThis as any).__GHAULE_OFFLINE_TEST__) ||
      (typeof navigator !== 'undefined' && navigator.onLine === false)
    );
  }

  /**
   * Computes live 13-KPI metrics for the Data Manager Dashboard without fabricated numbers.
   */
  public getDataManagerDashboardMetrics(uid: string): DataManagerDashboardMetrics {
    const cleanUid = String(uid || '').trim();
    const isGuest = !cleanUid || cleanUid.startsWith('guest_');
    const isOnline = this.isOnline();
    const roomRecords = isGuest
      ? offlineRoomDb.getGuestLocalRecords(cleanUid)
      : offlineRoomDb.getRecordsForUid(cleanUid);
    const activeLocal = roomRecords.filter((r) => !r.deleted && r.module !== 'recycle_bin');
    const queue = isGuest ? [] : offlineRoomDb.getSyncQueue(cleanUid);
    const counts = offlineRoomDb.getCounts(isGuest ? null : cleanUid);
    const pendingUploadsCount = Math.max(
      counts.pending,
      queue.filter((q) => q.status === 'pending' || q.status === 'processing').length
    );
    const failedOperationsCount = Math.max(
      counts.failed,
      queue.filter((q) => q.status === 'failed').length
    );
    const recycleBinItemsCount = getRecycleBinItems({ uid: cleanUid || 'guest_local' }).length;
    const versionHistoryCount = isGuest ? 0 : offlineRoomDb.getVersionHistory(cleanUid).length;
    const devices = isGuest ? [] : offlineRoomDb.getDeviceListForUid(cleanUid);
    const activeDevices = devices.filter(
      (d) => d.authorized !== false && d.deviceStatus !== 'revoked'
    );
    const cachedStorage = cleanUid ? getCachedStorageReport(cleanUid) : null;
    const migrationReport = cleanUid ? getLatestMigrationReport(cleanUid) : null;
    const schemaVersion = cleanUid ? getCurrentMdmSchemaVersion(cleanUid) : 3;

    let localDatabaseSizeBytes = cachedStorage?.local.totalBytes || 0;
    if (!cachedStorage && typeof localStorage !== 'undefined' && cleanUid) {
      for (let i = 0; i < localStorage.length; i += 1) {
        const k = localStorage.key(i);
        if (!k) continue;
        if (
          k.startsWith('ghaule_acct_del_req_v1_') ||
          k.startsWith('ghaule_del_gen_v1_') ||
          k.startsWith('ghaule_del_before_v1_') ||
          k.startsWith('ghaule_data_deletion_notif_v1_')
        ) {
          continue;
        }
        const belongs = isGuest
          ? k.startsWith('ghaule_gst_') || k.startsWith('ghaule_guest_')
          : k.startsWith(`ghaule_u_${cleanUid}_`) || k.includes(`_${cleanUid}`);
        if (belongs) {
          localDatabaseSizeBytes += (k.length + (localStorage.getItem(k)?.length || 0)) * 2;
        }
      }
    }

    const totalCloudRecords =
      cachedStorage?.cloud.recordCount ??
      roomRecords.filter((r) => !r.deleted && r.syncState === 'SYNCED').length;
    const cloudStorageUsedBytes = cachedStorage?.cloud.totalBytes || 0;
    const lastBackupTimestamp = isGuest ? null : this.getLastBackupTimestamp(cleanUid);

    let accountMigrationStatus: DataManagerDashboardMetrics['accountMigrationStatus'] = 'Up to Date';
    if (migrationReport?.status === 'needs_attention' || migrationReport?.status === 'failed') {
      accountMigrationStatus = 'Needs Attention';
    } else if (migrationReport?.status === 'completed' && migrationReport.migratedCount > 0) {
      accountMigrationStatus = 'Migrated';
    } else if (!migrationReport && !isGuest) {
      accountMigrationStatus = 'Pending';
    }

    const permanentDeletePendingCount = isGuest
      ? 0
      : queue.filter(
          (q) => q.operationType === 'PERMANENT_DELETE' && q.status !== 'completed' && q.status !== 'cancelled'
        ).length;
    const cloudAttachmentsCount =
      cachedStorage?.cloud.attachmentsCount ?? cachedStorage?.cloud.storageFileCount ?? 0;
    const userOwnedBackupsCount =
      cachedStorage?.cloud.backupCount ??
      roomRecords.filter((r) => !r.deleted && r.module === 'backups').length;
    const lastSuccessfulSyncAt = isGuest
      ? null
      : this.getPersistedSyncTimestamp(cleanUid, 'synced') ?? (this.lastSyncedTime || null);
    const lastFailedSyncAt = isGuest ? null : this.getPersistedSyncTimestamp(cleanUid, 'failed');

    return {
      ownerUid: cleanUid || 'guest',
      isOnline,
      totalLocalRecords: activeLocal.length,
      totalCloudRecords,
      pendingUploadsCount,
      failedOperationsCount,
      permanentDeletePendingCount,
      cloudAttachmentsCount,
      userOwnedBackupsCount,
      recycleBinItemsCount,
      versionHistoryCount,
      registeredDevicesCount: activeDevices.length,
      maxDevicesAllowed: MAX_ACTIVE_DEVICES_PER_ACCOUNT,
      lastSuccessfulSyncAt,
      lastFailedSyncAt,
      lastBackupTimestamp,
      localDatabaseSizeBytes,
      cloudStorageUsedBytes,
      cloudStorageIsEstimated: true,
      accountMigrationStatus,
      schemaVersion,
    };
  }

  /** Backward-compatible alias */
  public async restoreOrMergeFromDrive(
    uid: string,
    mode: 'restore' | 'merge'
  ): Promise<{ success: boolean; pulledCount: number; message: string }> {
    return this.restoreOrMergeFromCloud(uid, mode);
  }
}

export const syncEngine = new SyncEngine();
