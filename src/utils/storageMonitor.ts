/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — STORAGE MONITOR ENGINE (PART 2 + ADVANCED FIREBASE UPGRADE)
 *
 * Accurately measures and separates Local Storage vs Cloud Firestore vs Firebase Storage metrics:
 * - Firestore Storage: user documents, nested subcollections, hisab & calculation records,
 *   invoices & history, Recycle Bin snapshots, and other app collections.
 * - Firebase Storage: Images, PDFs, Documents, Uploaded files (backups/receipts/feedback/ads),
 *   and Other user-owned files via Storage metadata & E2EE customMetadata.mimeType.
 * - Recycle Bin rule: soft-deleted/Recycle Bin records stay counted in Used Storage until
 *   Firebase confirms permanent deletion.
 * - Offline/pending rule: pending permanent deletions are NOT counted as completed deletion.
 */

import { collection, doc, getDoc, getDocs } from 'firebase/firestore';
import { deleteObject, getMetadata, listAll, ref } from 'firebase/storage';
import { auth, db, storage } from '../firebase/config';
import { normalizeSyncModuleName } from '../firebase/firestoreSanitizer';
import {
  ModuleStorageMetric,
  StorageMonitorReport,
  StorageTrendPoint,
} from './mdmTypes';
import {
  classifyFirestoreDocPath,
  classifyStorageObject,
  createEmptyFirestoreBreakdown,
  createEmptyStorageBreakdown,
  FIREBASE_PLAN_QUOTAS,
  StorageMeasurementStatus,
  utf8JsonDocBytes,
} from './firebaseStorageMetrics';
import {
  fetchUserBackendStorageSummary,
  invalidateAllClientStorageCaches,
  notifyBackendStorageCacheInvalidation,
} from './firebaseUsageEstimator';
import { offlineRoomDb, isUnsyncedState } from './offlineRoomDb';
import { getRecycleBinItems } from './recycleBinEngine';
import { emitUnifiedNotification } from './unifiedNotifications';

const TRENDS_KEY_PREFIX = 'ghaule_storage_trends_v1_';
const LAST_REPORT_PREFIX = 'ghaule_storage_report_v1_';
const CLEANUP_HISTORY_PREFIX = 'ghaule_storage_cleanup_v1_';
const REPORT_CACHE_TTL_MS = 60_000;
const MAX_TREND_POINTS = 14;

export interface ClassifiedStorageFile {
  path: string;
  bytes: number;
  category: 'attachment' | 'backup' | 'temp' | 'failed_upload' | 'orphan' | 'duplicate';
  contentType?: string | null;
  customMetadata?: Record<string, unknown> | null;
  md5Hash?: string;
  updatedAt?: number;
}

export interface SafeStorageCleanupResult {
  uid: string;
  status: 'completed' | 'partial' | 'failed';
  deletedCount: number;
  reclaimedBytes: number;
  skippedActiveCount: number;
  errors: string[];
  completedAt: number;
}

interface StoredCleanupMeta {
  lastCleanupAt: number | null;
  lastCleanupStatus: 'idle' | 'completed' | 'partial' | 'failed';
  lastCleanupReclaimedBytes: number;
}

const MODULE_LABELS: Record<string, string> = {
  customers: 'Customers / Khata',
  milkDiary: 'Milk Diary',
  byajLedger: 'Interest (Byaj)',
  notes: 'Notes',
  history: 'Calculation History',
  savedRecords: 'Saved Bills & Records',
  hamroPasal: 'Hamro Pasal Shop',
  bankInvestment: 'Bank & Investment',
  milkManagement: 'Dairy Management',
  ramNaamJaap: 'Ram Naam Jaap',
  invoices: 'Invoices & Receipts',
  incomeExpense: 'Income & Expense',
  goldSilver: 'Gold & Silver',
  tractor: 'Tractor / Khet Jotai',
  documents: 'Documents',
  photos: 'Photos',
  recycleBin: 'Recycle Bin',
  versionHistory: 'Version History',
  profile: 'Profile & Settings',
  other: 'Preferences & Metadata',
};

const CLOUD_QUERY_MODULES = [
  'notes',
  'history',
  'calculations',
  'savedRecords',
  'customers',
  'milkRecords',
  'milkDiary',
  'ramNaamJaap',
  'hamroPasal',
  'milkManagement',
  'bankInvestment',
  'byajLedger',
  'invoices',
  'incomeExpense',
  'goldSilver',
  'tractor',
  'documents',
  'photos',
  'branding',
  'privateProfile',
  'devices',
  'syncMetadata',
  'recycle_bin',
  'recycleBin',
  'versionHistory',
  'backups',
  'sharedHisabIndex',
  'savedSharedHisab',
];

function utf8ByteLength(str: string | null | undefined): number {
  if (!str) return 0;
  try {
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(str).byteLength;
    }
  } catch {}
  return str.length * 2;
}

function countInlineAttachmentStats(val: unknown): { count: number; bytes: number } {
  let count = 0;
  let bytes = 0;
  const walk = (node: unknown, depth: number) => {
    if (depth > 6 || node === null || node === undefined) return;
    if (typeof node === 'string') {
      if (node.startsWith('data:image/') || node.startsWith('data:application/pdf')) {
        count += 1;
        bytes += utf8ByteLength(node);
      }
      return;
    }
    if (Array.isArray(node)) {
      node.forEach((n) => walk(n, depth + 1));
      return;
    }
    if (typeof node === 'object') {
      Object.values(node as Record<string, unknown>).forEach((v) => walk(v, depth + 1));
    }
  };
  walk(val, 0);
  return { count, bytes };
}

function extractStorageRefsFromValue(val: unknown, uid: string, out = new Set<string>(), depth = 0): Set<string> {
  if (depth > 10 || val === null || val === undefined) return out;
  if (typeof val === 'string') {
    const marker = `users/${uid}/`;
    if (val.includes(marker)) {
      const idx = val.indexOf(marker);
      out.add(val.slice(idx).split('#')[0].split('?')[0]);
    }
    if (val.includes(`users%2F${uid}%2F`)) {
      try {
        const decoded = decodeURIComponent(val);
        const idx = decoded.indexOf(marker);
        if (idx !== -1) {
          out.add(decoded.slice(idx).split('#')[0].split('?')[0]);
        }
      } catch {}
    }
    return out;
  }
  if (Array.isArray(val)) {
    val.forEach((item) => extractStorageRefsFromValue(item, uid, out, depth + 1));
    return out;
  }
  if (typeof val === 'object') {
    Object.values(val as Record<string, unknown>).forEach((v) =>
      extractStorageRefsFromValue(v, uid, out, depth + 1)
    );
  }
  return out;
}

function classifyLocalStorageKey(key: string, uid: string): string {
  const userPrefix = `ghaule_u_${uid}_`;
  const suffix = key.startsWith(userPrefix) ? key.slice(userPrefix.length) : key;

  if (suffix.includes('customers')) return 'customers';
  if (suffix.includes('milk_diary')) return 'milkDiary';
  if (suffix.includes('byaj_ledger')) return 'byajLedger';
  if (suffix === 'notes') return 'notes';
  if (suffix === 'calc_history') return 'history';
  if (
    suffix.includes('universal_bills') ||
    suffix.includes('khet_jotai') ||
    suffix.includes('car_booking') ||
    suffix.includes('app_reminders')
  ) {
    return 'savedRecords';
  }
  if (suffix.includes('hamro_pasal') || suffix.includes('pasal_')) return 'hamroPasal';
  if (suffix.includes('bank_investment')) return 'bankInvestment';
  if (suffix.includes('milk_management')) return 'milkManagement';
  if (suffix.includes('ram_naam_jaap')) return 'ramNaamJaap';
  if (suffix.includes('recycle_bin')) return 'recycleBin';
  if (key.includes('version_history')) return 'versionHistory';
  if (suffix.includes('profile') || suffix.includes('branding')) return 'profile';
  return 'other';
}

function estimateArrayCountFromJson(raw: string): number {
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.length;
    if (parsed && typeof parsed === 'object') return 1;
  } catch {}
  return 0;
}

export function formatBytesCompact(bytes: number): string {
  const safe = Math.max(0, Number(bytes || 0));
  if (safe < 1024) return `${safe} B`;
  if (safe < 1024 * 1024) return `${(safe / 1024).toFixed(1)} KB`;
  if (safe < 1024 * 1024 * 1024) return `${(safe / (1024 * 1024)).toFixed(2)} MB`;
  return `${(safe / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function getCachedStorageReport(uid: string): StorageMonitorReport | null {
  if (!uid || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${LAST_REPORT_PREFIX}${uid}`);
    return raw ? (JSON.parse(raw) as StorageMonitorReport) : null;
  } catch {
    return null;
  }
}

export function clearStorageMonitorCache(uid: string): void {
  if (!uid || typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(`${LAST_REPORT_PREFIX}${uid}`);
    localStorage.removeItem(`${TRENDS_KEY_PREFIX}${uid}`);
    localStorage.removeItem(`${CLEANUP_HISTORY_PREFIX}${uid}`);
  } catch {}
}

export function invalidateAllStorageCaches(uid?: string): void {
  if (uid) {
    clearStorageMonitorCache(uid);
  }
  invalidateAllClientStorageCaches(uid);
}

function readCleanupMeta(uid: string): StoredCleanupMeta {
  if (!uid || typeof localStorage === 'undefined') {
    return { lastCleanupAt: null, lastCleanupStatus: 'idle', lastCleanupReclaimedBytes: 0 };
  }
  try {
    const raw = localStorage.getItem(`${CLEANUP_HISTORY_PREFIX}${uid}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        lastCleanupAt: parsed.lastCleanupAt ?? null,
        lastCleanupStatus: parsed.lastCleanupStatus || 'idle',
        lastCleanupReclaimedBytes: Number(parsed.lastCleanupReclaimedBytes || 0),
      };
    }
  } catch {}
  return { lastCleanupAt: null, lastCleanupStatus: 'idle', lastCleanupReclaimedBytes: 0 };
}

function saveCleanupMeta(uid: string, meta: StoredCleanupMeta): void {
  if (!uid || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(`${CLEANUP_HISTORY_PREFIX}${uid}`, JSON.stringify(meta));
  } catch {}
}

function readStorageTrends(uid: string): StorageTrendPoint[] {
  if (!uid || typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(`${TRENDS_KEY_PREFIX}${uid}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveStorageTrendPoint(uid: string, point: StorageTrendPoint): StorageTrendPoint[] {
  if (!uid || typeof localStorage === 'undefined') return [point];
  const existing = readStorageTrends(uid);
  const filtered = existing.filter((p) => p.dateKey !== point.dateKey);
  const updated = [...filtered, point].slice(-MAX_TREND_POINTS);
  try {
    localStorage.setItem(`${TRENDS_KEY_PREFIX}${uid}`, JSON.stringify(updated));
  } catch {}
  return updated;
}

interface RawStorageFileEntry {
  path: string;
  bytes: number;
  contentType?: string | null;
  customMetadata?: Record<string, unknown> | null;
  md5Hash?: string;
  updatedAt?: number;
  isBackup: boolean;
}

async function listStorageFolderRecursive(
  folderRef: ReturnType<typeof ref>,
  depth = 0
): Promise<RawStorageFileEntry[]> {
  if (depth > 16) return [];
  const res = await listAll(folderRef);
  const out: RawStorageFileEntry[] = [];
  for (const itemRef of res.items) {
    try {
      const meta = await getMetadata(itemRef);
      out.push({
        path: itemRef.fullPath,
        bytes: Number(meta.size || 0),
        contentType: meta.contentType || null,
        customMetadata: meta.customMetadata || null,
        md5Hash: meta.md5Hash,
        updatedAt: meta.updated ? Date.parse(meta.updated) : undefined,
        isBackup: itemRef.fullPath.includes('/backups/'),
      });
    } catch {
      out.push({
        path: itemRef.fullPath,
        bytes: 0,
        isBackup: itemRef.fullPath.includes('/backups/'),
      });
    }
  }
  for (const prefixRef of res.prefixes) {
    const nested = await listStorageFolderRecursive(prefixRef, depth + 1);
    out.push(...nested);
  }
  return out;
}

function collectActiveReferencedStoragePaths(
  uid: string,
  cloudRawDocs: unknown[] = []
): Set<string> {
  const refs = new Set<string>();
  const roomRecords = offlineRoomDb.getRecordsForUid(uid);
  for (const rec of roomRecords) {
    if (rec.deleted) continue;
    extractStorageRefsFromValue(rec.payload, uid, refs);
  }
  const recycleItems = getRecycleBinItems({ uid });
  for (const item of recycleItems) {
    if (Array.isArray(item.attachmentReferences)) {
      item.attachmentReferences.forEach((p) => {
        if (typeof p === 'string' && p.includes(`users/${uid}/`)) {
          refs.add(p.split('#')[0].split('?')[0]);
        }
      });
    }
    extractStorageRefsFromValue(item.originalData, uid, refs);
    extractStorageRefsFromValue(item.cascadeChildren, uid, refs);
  }
  for (const docData of cloudRawDocs) {
    extractStorageRefsFromValue(docData, uid, refs);
  }
  return refs;
}

function classifyUserStorageFiles(
  uid: string,
  rawFiles: Array<{
    path: string;
    bytes: number;
    contentType?: string | null;
    customMetadata?: Record<string, unknown> | null;
    md5Hash?: string;
    updatedAt?: number;
    isBackup?: boolean;
  }>,
  referencedPaths: Set<string>
): ClassifiedStorageFile[] {
  const out: ClassifiedStorageFile[] = [];
  const seenSignatures = new Set<string>();
  const allowedPrefixes = [
    `users/${uid}/`,
    `direct_ads/requests/${uid}/`,
    `feedback_attachments/${uid}/`,
  ];

  for (const f of rawFiles) {
    const p = String(f.path || '');
    if (!allowedPrefixes.some((pref) => p.startsWith(pref))) continue;
    const cleanPath = p.split('#')[0].split('?')[0];
    const bytes = Math.max(0, Number(f.bytes || 0));

    if (f.isBackup || cleanPath.includes('/backups/')) {
      out.push({
        path: cleanPath,
        bytes,
        category: 'backup',
        contentType: f.contentType,
        customMetadata: f.customMetadata,
        md5Hash: f.md5Hash,
        updatedAt: f.updatedAt,
      });
      continue;
    }
    if (cleanPath.includes('/temp/') || cleanPath.includes('/tmp/') || cleanPath.includes('/temporary/')) {
      out.push({
        path: cleanPath,
        bytes,
        category: 'temp',
        contentType: f.contentType,
        customMetadata: f.customMetadata,
        md5Hash: f.md5Hash,
        updatedAt: f.updatedAt,
      });
      continue;
    }
    if (cleanPath.includes('/failed/') || cleanPath.includes('/incomplete/') || bytes === 0) {
      out.push({
        path: cleanPath,
        bytes,
        category: 'failed_upload',
        contentType: f.contentType,
        customMetadata: f.customMetadata,
        md5Hash: f.md5Hash,
        updatedAt: f.updatedAt,
      });
      continue;
    }

    const isReferenced = referencedPaths.has(cleanPath);
    const sig = f.md5Hash ? `md5:${f.md5Hash}` : `name:${cleanPath.split('/').pop()}:${bytes}`;
    if (!isReferenced && seenSignatures.has(sig)) {
      out.push({
        path: cleanPath,
        bytes,
        category: 'duplicate',
        contentType: f.contentType,
        customMetadata: f.customMetadata,
        md5Hash: f.md5Hash,
        updatedAt: f.updatedAt,
      });
      continue;
    }
    seenSignatures.add(sig);

    if (referencedPaths.size > 0 && !isReferenced) {
      out.push({
        path: cleanPath,
        bytes,
        category: 'orphan',
        contentType: f.contentType,
        customMetadata: f.customMetadata,
        md5Hash: f.md5Hash,
        updatedAt: f.updatedAt,
      });
    } else {
      out.push({
        path: cleanPath,
        bytes,
        category: 'attachment',
        contentType: f.contentType,
        customMetadata: f.customMetadata,
        md5Hash: f.md5Hash,
        updatedAt: f.updatedAt,
      });
    }
  }
  return out;
}

export async function calculateStorageMonitorReport(
  uid: string,
  options?: { forceRefresh?: boolean }
): Promise<StorageMonitorReport> {
  const cleanUid = String(uid || '').trim();
  const isGuest = !cleanUid || cleanUid.startsWith('guest_');
  const now = Date.now();
  const testProvider = (globalThis as any).__GHAULE_TEST_CLOUD_STORAGE_PROVIDER__;
  const isOffline =
    Boolean((globalThis as any).__GHAULE_OFFLINE_TEST__) ||
    (typeof navigator !== 'undefined' && navigator.onLine === false);

  if (!options?.forceRefresh && !testProvider && !isGuest) {
    const cached = getCachedStorageReport(cleanUid);
    if (
      cached &&
      now - cached.calculatedAt < REPORT_CACHE_TTL_MS &&
      Boolean(cached.isOffline) === isOffline
    ) {
      return {
        ...cached,
        isCached: true,
      };
    }
  }

  const moduleStats = new Map<
    string,
    { localCount: number; localBytes: number; cloudCount: number; estCloudBytes: number }
  >();
  const touchModule = (mod: string) => {
    if (!moduleStats.has(mod)) {
      moduleStats.set(mod, { localCount: 0, localBytes: 0, cloudCount: 0, estCloudBytes: 0 });
    }
    return moduleStats.get(mod)!;
  };

  let localTotalBytes = 0;
  let localAttachmentsCount = 0;
  let localAttachmentsBytes = 0;
  let recycleBinBytes = 0;
  let versionHistoryBytes = 0;
  let pendingQueueBytes = 0;

  if (typeof localStorage !== 'undefined') {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key) continue;
      if (
        key.startsWith('ghaule_acct_del_req_v1_') ||
        key.startsWith('ghaule_del_gen_v1_') ||
        key.startsWith('ghaule_data_deletion_notif_v1_')
      ) {
        continue;
      }

      const belongsToUser = isGuest
        ? key.startsWith('ghaule_gst_') || key.startsWith('ghaule_guest_')
        : key.startsWith(`ghaule_u_${cleanUid}_`) ||
          key.endsWith(`_${cleanUid}`) ||
          key.includes(`_${cleanUid}_`);
      if (!belongsToUser) continue;

      const val = localStorage.getItem(key) || '';
      const bytes = utf8ByteLength(key) + utf8ByteLength(val);
      localTotalBytes += bytes;

      if (key.includes('sync_queue_')) {
        pendingQueueBytes += bytes;
        continue;
      }
      if (key.includes('version_history_')) {
        versionHistoryBytes += bytes;
        const m = touchModule('versionHistory');
        m.localBytes += bytes;
        m.localCount += estimateArrayCountFromJson(val);
        continue;
      }
      if (key.includes('recycle_bin_')) {
        recycleBinBytes += bytes;
      }

      if (!key.includes('room_records_')) {
        const mod = classifyLocalStorageKey(key, cleanUid);
        const entry = touchModule(mod);
        entry.localBytes += bytes;
        entry.localCount += estimateArrayCountFromJson(val);

        try {
          if (val.includes('data:image/') || val.includes('data:application/pdf')) {
            const parsed = JSON.parse(val);
            const att = countInlineAttachmentStats(parsed);
            localAttachmentsCount += att.count;
            localAttachmentsBytes += att.bytes;
          }
        } catch {}
      }
    }
  }

  const roomRecords = isGuest
    ? offlineRoomDb.getGuestLocalRecords(cleanUid)
    : offlineRoomDb.getRecordsForUid(cleanUid);
  const queue = isGuest ? [] : offlineRoomDb.getSyncQueue(cleanUid);
  const recycleItems = getRecycleBinItems({ uid: cleanUid });
  const versionEntries = isGuest ? [] : offlineRoomDb.getVersionHistory(cleanUid);
  const tombstones = isGuest ? [] : offlineRoomDb.getTombstonesForUid(cleanUid);

  const pendingSyncCount = queue.filter(
    (q) => q.status === 'pending' || q.status === 'processing' || q.status === 'failed'
  ).length;
  const pendingPermanentDeleteCount = queue.filter(
    (q) => q.operationType === 'PERMANENT_DELETE' && q.status !== 'completed' && q.status !== 'cancelled'
  ).length;
  const activeLocalRecords = roomRecords.filter((r) => !r.deleted && r.module !== 'recycle_bin');

  let quotaBytes: number | null = null;
  let usageBytes: number | null = null;
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      quotaBytes = typeof est.quota === 'number' ? est.quota : null;
      usageBytes = typeof est.usage === 'number' ? est.usage : null;
    }
  } catch {}

  let cloudRecordCount = 0;
  let estimatedCloudDbBytes = 0;
  let storageFileCount = 0;
  let storageFilesBytes = 0;
  let backupCount = 0;
  let backupBytes = 0;
  let attachmentsCount = 0;
  let attachmentsBytes = 0;
  let tempFilesCount = 0;
  let tempFilesBytes = 0;
  let orphanedFilesCount = 0;
  let orphanedFilesBytes = 0;
  let failedUploadsCount = 0;
  let duplicateFilesCount = 0;
  let duplicateFilesBytes = 0;
  let usageSourceNote = 'Available Cloud usage info';
  let measurementStatus: StorageMeasurementStatus = 'Updated';
  let warning: string | null = null;
  let source: StorageMonitorReport['source'] = 'local_sync_mirror';

  const fsBreakdown = createEmptyFirestoreBreakdown();
  const stBreakdown = createEmptyStorageBreakdown(
    String((storage as any)?.app?.options?.storageBucket || '')
  );

  if (typeof testProvider === 'function' && !isGuest) {
    source = 'test_provider';
    const cloudInfo = await testProvider(cleanUid);
    cloudRecordCount = Number(cloudInfo?.recordCount || 0);
    estimatedCloudDbBytes = Number(cloudInfo?.estimatedDatabaseBytes || 0);
    storageFileCount = Number(cloudInfo?.storageFileCount || 0);
    storageFilesBytes = Number(cloudInfo?.storageFilesBytes || 0);
    backupCount = Number(cloudInfo?.backupCount || 0);
    backupBytes = Number(cloudInfo?.backupBytes || 0);
    attachmentsCount = Number(cloudInfo?.attachmentsCount ?? storageFileCount);
    attachmentsBytes = Number(cloudInfo?.attachmentsBytes ?? storageFilesBytes);
    tempFilesCount = Number(cloudInfo?.tempFilesCount || 0);
    tempFilesBytes = Number(cloudInfo?.tempFilesBytes || 0);
    orphanedFilesCount = Number(cloudInfo?.orphanedFilesCount || 0);
    orphanedFilesBytes = Number(cloudInfo?.orphanedFilesBytes || 0);
    failedUploadsCount = Number(cloudInfo?.failedUploadsCount || 0);
    duplicateFilesCount = Number(cloudInfo?.duplicateFilesCount || 0);
    duplicateFilesBytes = Number(cloudInfo?.duplicateFilesBytes || 0);
    if (cloudInfo?.usageSourceNote) usageSourceNote = String(cloudInfo.usageSourceNote);
    if (cloudInfo?.measurementStatus) measurementStatus = cloudInfo.measurementStatus;
    if (cloudInfo?.warning) warning = String(cloudInfo.warning);

    if (cloudInfo?.firestoreBreakdown) {
      Object.assign(fsBreakdown, cloudInfo.firestoreBreakdown);
    } else {
      fsBreakdown.accessible = true;
      fsBreakdown.usedBytes = estimatedCloudDbBytes;
      fsBreakdown.documentCount = cloudRecordCount;
      fsBreakdown.nestedSubcollectionCount = Number(cloudInfo?.nestedSubcollectionCount || 0);
      fsBreakdown.recycleBinDocsCount = Number(cloudInfo?.recycleBinDocsCount || 0);
      fsBreakdown.recycleBinDocsBytes = Number(cloudInfo?.recycleBinDocsBytes || 0);
    }
    if (cloudInfo?.storageBreakdown) {
      Object.assign(stBreakdown, cloudInfo.storageBreakdown);
    } else {
      stBreakdown.accessible = true;
      stBreakdown.usedBytes = storageFilesBytes + backupBytes;
      stBreakdown.fileCount = storageFileCount + backupCount;
      stBreakdown.categories.uploadedFiles.count = backupCount + attachmentsCount;
      stBreakdown.categories.uploadedFiles.bytes = backupBytes + attachmentsBytes;
    }
  } else if (!isGuest && !isOffline && auth?.currentUser?.uid === cleanUid) {
    source = 'client_sdk';
    try {
      // Try trusted backend measurement scoped to caller's UID first (provides full recursive subcollection scan)
      const backendSummary = await fetchUserBackendStorageSummary({
        forceRefresh: options?.forceRefresh,
      });

      const cloudRawPayloads: unknown[] = [];
      let clientFsReadOk = false;

      // Include root `users/{uid}` document
      try {
        const rootSnap = await getDoc(doc(db, 'users', cleanUid));
        clientFsReadOk = true;
        if (rootSnap.exists()) {
          const raw = rootSnap.data() || {};
          const bytes = utf8JsonDocBytes(rootSnap.id, raw);
          fsBreakdown.documentCount += 1;
          fsBreakdown.collectionCount += 1;
          fsBreakdown.usedBytes += bytes;
          fsBreakdown.categories.userDocuments.count += 1;
          fsBreakdown.categories.userDocuments.bytes += bytes;
        }
      } catch {}

      for (const colName of CLOUD_QUERY_MODULES) {
        try {
          const snap = await getDocs(collection(db, 'users', cleanUid, colName));
          clientFsReadOk = true;
          fsBreakdown.collectionCount += 1;
          snap.forEach((d) => {
            const raw = d.data() || {};
            cloudRawPayloads.push(raw);
            // Physical Firestore document size ALWAYS counts (including Recycle Bin & unpurged deleted envelopes!)
            const jsonBytes = utf8JsonDocBytes(d.id, raw);
            const cls = classifyFirestoreDocPath(d.ref.path);
            fsBreakdown.documentCount += 1;
            fsBreakdown.usedBytes += jsonBytes;
            fsBreakdown.categories[cls.category].count += 1;
            fsBreakdown.categories[cls.category].bytes += jsonBytes;
            if (cls.isRecycleBin) {
              fsBreakdown.recycleBinDocsCount += 1;
              fsBreakdown.recycleBinDocsBytes += jsonBytes;
            }

            if (colName === 'backups') {
              backupCount += 1;
              backupBytes += Number(raw.data?.sizeBytes || 0);
            } else {
              cloudRecordCount += 1;
              const modKey =
                colName === 'recycle_bin' || colName === 'recycleBin'
                  ? 'recycleBin'
                  : colName === 'versionHistory'
                  ? 'versionHistory'
                  : normalizeSyncModuleName(colName, d.id, raw.data);
              const m = touchModule(modKey);
              m.cloudCount += 1;
              m.estCloudBytes += jsonBytes;
            }
          });
        } catch {}
      }
      fsBreakdown.accessible = clientFsReadOk;
      estimatedCloudDbBytes = fsBreakdown.usedBytes;

      const rawFiles: RawStorageFileEntry[] = [];
      let clientStReadOk = false;
      for (const storagePrefix of [
        `users/${cleanUid}`,
        `direct_ads/requests/${cleanUid}`,
        `feedback_attachments/${cleanUid}`,
      ]) {
        try {
          const listed = await listStorageFolderRecursive(ref(storage, storagePrefix));
          rawFiles.push(...listed);
          clientStReadOk = true;
        } catch {
          // Prefix may be empty or restricted by Storage Rules
        }
      }

      const referenced = collectActiveReferencedStoragePaths(cleanUid, cloudRawPayloads);
      const classified = classifyUserStorageFiles(cleanUid, rawFiles, referenced);

      for (const cf of classified) {
        const storageCat = classifyStorageObject({
          name: cf.path,
          contentType: cf.contentType,
          customMetadata: cf.customMetadata,
        });
        stBreakdown.fileCount += 1;
        stBreakdown.usedBytes += cf.bytes;
        stBreakdown.categories[storageCat].count += 1;
        stBreakdown.categories[storageCat].bytes += cf.bytes;

        if (cf.category === 'backup') {
          continue;
        }
        storageFileCount += 1;
        storageFilesBytes += cf.bytes;
        if (cf.category === 'attachment') {
          attachmentsCount += 1;
          attachmentsBytes += cf.bytes;
        } else if (cf.category === 'temp') {
          tempFilesCount += 1;
          tempFilesBytes += cf.bytes;
        } else if (cf.category === 'failed_upload') {
          failedUploadsCount += 1;
        } else if (cf.category === 'orphan') {
          orphanedFilesCount += 1;
          orphanedFilesBytes += cf.bytes;
        } else if (cf.category === 'duplicate') {
          duplicateFilesCount += 1;
          duplicateFilesBytes += cf.bytes;
        }
      }
      stBreakdown.accessible = clientStReadOk;

      const storageBackupsBytes = classified
        .filter((f) => f.category === 'backup')
        .reduce((s, f) => s + f.bytes, 0);
      if (storageBackupsBytes > backupBytes) {
        backupBytes = storageBackupsBytes;
      }

      // If privileged user-scoped backend summary succeeded, use its authoritative recursive Firestore & Storage figures
      if (backendSummary && backendSummary.serverMeasured) {
        source = 'user_backend_sdk';
        if (backendSummary.firestore.accessible) {
          Object.assign(fsBreakdown, backendSummary.firestore);
          estimatedCloudDbBytes = backendSummary.firestore.usedBytes;
          cloudRecordCount = Math.max(cloudRecordCount, backendSummary.firestore.documentCount);
        }
        if (backendSummary.storage.accessible) {
          Object.assign(stBreakdown, backendSummary.storage);
          storageFilesBytes = backendSummary.storage.usedBytes;
          storageFileCount = backendSummary.storage.fileCount;
        }
        measurementStatus = backendSummary.status;
        warning = backendSummary.warning;
        usageSourceNote =
          'Verified recursively via Firebase backend across your documents, nested subcollections, Recycle Bin, and Storage files.';
      } else {
        measurementStatus =
          clientFsReadOk && clientStReadOk
            ? 'Updated'
            : clientFsReadOk || clientStReadOk
            ? 'Partial Measurement'
            : 'Failed';
        if (backendSummary?.warning) {
          warning = `${backendSummary.warning} Showing client-SDK measurement for readable paths.`;
        }
        usageSourceNote =
          'Firestore footprint is calculated across your cloud documents (including Recycle Bin); Firebase Storage file sizes are measured live from Cloud Storage.';
      }
    } catch (err: any) {
      measurementStatus = 'Failed';
      warning = String(err?.message || 'Unable to measure Firebase storage.');
      usageSourceNote = 'Using last known local sync mirror while Cloud connection is unavailable.';
    }
  } else if (!isGuest) {
    source = 'local_sync_mirror';
    // Offline or not signed in: include active synced records AND active Recycle Bin / pending permanent deletions
    const syncedOrPendingCloud = roomRecords.filter(
      (r) => (!isUnsyncedState(r.syncState) && !r.deleted) || r.syncState === 'PENDING_UPLOAD'
    );
    cloudRecordCount = syncedOrPendingCloud.length + recycleItems.length;
    estimatedCloudDbBytes = syncedOrPendingCloud.reduce(
      (sum, r) => sum + utf8ByteLength(JSON.stringify(r.payload || {})) + 192,
      0
    );
    const recycleEstimatedBytes = recycleItems.reduce(
      (sum, r) => sum + utf8ByteLength(JSON.stringify(r)) + 192,
      0
    );
    estimatedCloudDbBytes += recycleEstimatedBytes;
    syncedOrPendingCloud.forEach((r) => {
      const m = touchModule(String(r.module || 'other'));
      m.cloudCount += 1;
      m.estCloudBytes += utf8ByteLength(JSON.stringify(r.payload || {})) + 192;
    });
    fsBreakdown.accessible = false;
    fsBreakdown.usedBytes = estimatedCloudDbBytes;
    fsBreakdown.documentCount = cloudRecordCount;
    fsBreakdown.recycleBinDocsCount = recycleItems.length;
    fsBreakdown.recycleBinDocsBytes = recycleEstimatedBytes;
    measurementStatus = isOffline ? 'Partial Measurement' : 'Failed';
    warning = isOffline
      ? 'Offline mode: live Firebase measurement unavailable; showing last synced mirror estimate.'
      : 'Sign in with Google to verify live Firebase storage.';
    usageSourceNote = isOffline
      ? 'Offline mode: showing estimated Cloud footprint based on synced records on this device.'
      : 'Estimated from synced records.';
  }

  if (pendingPermanentDeleteCount > 0 && !isGuest) {
    const pendingMsg = `${pendingPermanentDeleteCount} permanent deletion(s) pending Firebase confirmation; Used Storage remains counted until confirmed.`;
    warning = warning ? `${warning} ${pendingMsg}` : pendingMsg;
    if (measurementStatus === 'Updated') {
      measurementStatus = 'Partial Measurement';
    }
  }

  const cleanupMeta = isGuest
    ? { lastCleanupAt: null, lastCleanupStatus: 'idle' as const, lastCleanupReclaimedBytes: 0 }
    : readCleanupMeta(cleanUid);

  const modules: ModuleStorageMetric[] = Array.from(moduleStats.entries())
    .map(([module, s]) => ({
      module,
      label: MODULE_LABELS[module] || module,
      localRecordCount: s.localCount,
      localBytes: s.localBytes,
      cloudRecordCount: s.cloudCount,
      estimatedCloudBytes: s.estCloudBytes,
    }))
    .sort((a, b) => b.localBytes + b.estimatedCloudBytes - (a.localBytes + a.estimatedCloudBytes));

  const dateKey = new Date(now).toISOString().slice(0, 10);
  const trends = saveStorageTrendPoint(cleanUid || 'guest', {
    timestamp: now,
    dateKey,
    localBytes: localTotalBytes,
    estimatedCloudBytes: estimatedCloudDbBytes,
    storageFilesBytes: storageFilesBytes + backupBytes,
  });

  // When using client/test provider where backupBytes may not have been added to storageFilesBytes, preserve legacy addition
  const cloudTotalBytes =
    source === 'user_backend_sdk'
      ? fsBreakdown.usedBytes + stBreakdown.usedBytes
      : estimatedCloudDbBytes + storageFilesBytes + backupBytes;

  const report: StorageMonitorReport = {
    ownerUid: cleanUid || 'guest',
    calculatedAt: now,
    isOffline,
    measurementStatus,
    isCached: false,
    warning,
    source,
    local: {
      totalBytes: localTotalBytes,
      databaseBytes: Math.max(0, localTotalBytes - recycleBinBytes - versionHistoryBytes - pendingQueueBytes),
      attachmentsBytes: localAttachmentsBytes,
      recycleBinBytes,
      versionHistoryBytes,
      pendingQueueBytes,
      recordCount: Math.max(
        activeLocalRecords.length,
        modules.reduce(
          (s, m) => s + (m.module !== 'recycleBin' && m.module !== 'versionHistory' ? m.localRecordCount : 0),
          0
        )
      ),
      attachmentCount: localAttachmentsCount,
      pendingSyncCount,
      pendingPermanentDeleteCount,
      recycleBinCount: recycleItems.length,
      versionHistoryCount: versionEntries.length,
      tombstoneCount: tombstones.length,
      quotaBytes,
      usageBytes,
    },
    cloud: {
      isEstimatedDatabase: source !== 'user_backend_sdk',
      estimatedDatabaseBytes: estimatedCloudDbBytes,
      recordCount: cloudRecordCount,
      storageFileCount,
      storageFilesBytes,
      backupCount,
      backupBytes,
      nestedSubcollectionCount: fsBreakdown.nestedSubcollectionCount,
      recycleBinDocsCount: fsBreakdown.recycleBinDocsCount,
      recycleBinDocsBytes: fsBreakdown.recycleBinDocsBytes,
      pendingPermanentDeleteCount,
      attachmentsBytes,
      attachmentsCount,
      tempFilesBytes,
      tempFilesCount,
      orphanedFilesBytes,
      orphanedFilesCount,
      failedUploadsCount,
      duplicateFilesCount,
      duplicateFilesBytes,
      lastCleanupAt: cleanupMeta.lastCleanupAt,
      lastCleanupStatus: cleanupMeta.lastCleanupStatus,
      lastCleanupReclaimedBytes: cleanupMeta.lastCleanupReclaimedBytes,
      totalBytes: cloudTotalBytes,
      usageSourceNote,
    },
    firestoreBreakdown: fsBreakdown,
    storageBreakdown: stBreakdown,
    quotas: FIREBASE_PLAN_QUOTAS,
    modules,
    trends,
  };

  if (typeof localStorage !== 'undefined' && cleanUid) {
    try {
      localStorage.setItem(`${LAST_REPORT_PREFIX}${cleanUid}`, JSON.stringify(report));
    } catch {}
  }

  if (!isGuest && cleanUid) {
    const fsLimit = Number(FIREBASE_PLAN_QUOTAS.firestoreLimitBytes || 0);
    const stLimit = Number(FIREBASE_PLAN_QUOTAS.firebaseStorageLimitBytes || 0);
    const fsPct = fsLimit > 0 ? Math.round((fsBreakdown.usedBytes / fsLimit) * 100) : 0;
    const stPct = stLimit > 0 ? Math.round((stBreakdown.usedBytes / stLimit) * 100) : 0;
    if (fsPct >= 80 || stPct >= 80) {
      const peakPct = Math.max(fsPct, stPct);
      emitUnifiedNotification({
        ownerUid: cleanUid,
        title: 'Cloud Storage Warning',
        message: `Cloud storage usage is at ${peakPct}%. Review Storage Monitor or Recycle Bin to free space.`,
        type: 'cloud_storage_warning',
        relatedModule: 'storage_monitor',
        dedupKey: `storage_warn_${cleanUid}`,
        dedupWindowMs: 86_400_000,
        triggerOsPush: false,
      });
    }
  }

  return report;
}

/**
 * Safely deletes ONLY unreferenced/safe-to-clean files under `users/{uid}/`:
 * temp files, incomplete/failed uploads, verified orphaned attachments (not referenced by
 * active docs, Recycle Bin, or verified backups), duplicates, and optional excess old backups
 * (always keeping latest 2 verified backups).
 */
export async function runSafeStorageCleanup(
  uid: string,
  options?: { pruneObsoleteBackups?: boolean }
): Promise<SafeStorageCleanupResult> {
  const cleanUid = String(uid || '').trim();
  const completedAt = Date.now();
  if (!cleanUid || cleanUid.startsWith('guest_')) {
    return {
      uid: cleanUid,
      status: 'completed',
      deletedCount: 0,
      reclaimedBytes: 0,
      skippedActiveCount: 0,
      errors: [],
      completedAt,
    };
  }

  const testCleanupFilesProvider = (globalThis as any).__GHAULE_TEST_STORAGE_CLEANUP_FILES__;
  const testDeleteFn = (globalThis as any).__GHAULE_TEST_STORAGE_CLEANUP_DELETER__;

  let deletedCount = 0;
  let reclaimedBytes = 0;
  let skippedActiveCount = 0;
  const errors: string[] = [];

  if (typeof testCleanupFilesProvider === 'function') {
    const mockData = await testCleanupFilesProvider(cleanUid);
    const rawFiles: Array<{ path: string; bytes: number; md5Hash?: string; updatedAt?: number }> =
      Array.isArray(mockData?.files) ? mockData.files : [];
    const activeRefs = new Set<string>([
      ...collectActiveReferencedStoragePaths(cleanUid, mockData?.cloudDocs || []),
      ...((Array.isArray(mockData?.referencedPaths) ? mockData.referencedPaths : []) as string[]),
    ]);
    const classified = classifyUserStorageFiles(cleanUid, rawFiles, activeRefs);
    const backups = classified
      .filter((f) => f.category === 'backup')
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const obsoleteBackupPaths = options?.pruneObsoleteBackups
      ? new Set(backups.slice(2).map((b) => b.path))
      : new Set<string>();

    for (const f of classified) {
      if (!f.path.startsWith(`users/${cleanUid}/`)) continue;
      if (activeRefs.has(f.path)) {
        skippedActiveCount += 1;
        continue;
      }
      const shouldDelete =
        f.category === 'temp' ||
        f.category === 'failed_upload' ||
        f.category === 'orphan' ||
        f.category === 'duplicate' ||
        (f.category === 'backup' && obsoleteBackupPaths.has(f.path));

      if (!shouldDelete) {
        skippedActiveCount += 1;
        continue;
      }
      try {
        if (typeof testDeleteFn === 'function') {
          await testDeleteFn(f.path);
        }
        deletedCount += 1;
        reclaimedBytes += f.bytes;
      } catch (err: any) {
        errors.push(String(err?.message || `Failed deleting ${f.path}`));
      }
    }
  } else {
    if (auth?.currentUser?.uid !== cleanUid) {
      return {
        uid: cleanUid,
        status: 'failed',
        deletedCount: 0,
        reclaimedBytes: 0,
        skippedActiveCount: 0,
        errors: ['Signed-in matching Google Account required for Cloud Storage cleanup.'],
        completedAt,
      };
    }

    try {
      const cloudRawPayloads: unknown[] = [];
      for (const colName of CLOUD_QUERY_MODULES) {
        try {
          const snap = await getDocs(collection(db, 'users', cleanUid, colName));
          snap.forEach((d) => {
            const raw = d.data() || {};
            if (raw.deleted !== true) cloudRawPayloads.push(raw);
          });
        } catch {}
      }

      const activeRefs = collectActiveReferencedStoragePaths(cleanUid, cloudRawPayloads);
      const rawFiles = await listStorageFolderRecursive(ref(storage, `users/${cleanUid}`));
      const classified = classifyUserStorageFiles(cleanUid, rawFiles, activeRefs);
      const backups = classified
        .filter((f) => f.category === 'backup')
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      const obsoleteBackupPaths = options?.pruneObsoleteBackups
        ? new Set(backups.slice(2).map((b) => b.path))
        : new Set<string>();

      for (const f of classified) {
        if (!f.path.startsWith(`users/${cleanUid}/`)) continue;
        if (activeRefs.has(f.path)) {
          skippedActiveCount += 1;
          continue;
        }
        const shouldDelete =
          f.category === 'temp' ||
          f.category === 'failed_upload' ||
          f.category === 'orphan' ||
          f.category === 'duplicate' ||
          (f.category === 'backup' && obsoleteBackupPaths.has(f.path));

        if (!shouldDelete) {
          skippedActiveCount += 1;
          continue;
        }

        try {
          await deleteObject(ref(storage, f.path));
          deletedCount += 1;
          reclaimedBytes += f.bytes;
        } catch (err: any) {
          errors.push(String(err?.message || `Failed to delete ${f.path}`));
        }
      }
    } catch (err: any) {
      errors.push(String(err?.message || 'Storage cleanup error'));
    }
  }

  const status: SafeStorageCleanupResult['status'] =
    errors.length === 0 ? 'completed' : deletedCount > 0 ? 'partial' : 'failed';

  saveCleanupMeta(cleanUid, {
    lastCleanupAt: completedAt,
    lastCleanupStatus: status,
    lastCleanupReclaimedBytes: reclaimedBytes,
  });

  if (deletedCount > 0) {
    invalidateAllStorageCaches(cleanUid);
    void notifyBackendStorageCacheInvalidation();
  }
  await calculateStorageMonitorReport(cleanUid, { forceRefresh: true }).catch(() => {});

  return {
    uid: cleanUid,
    status,
    deletedCount,
    reclaimedBytes,
    skippedActiveCount,
    errors,
    completedAt,
  };
}
