/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Firebase Storage Quota Estimator (1 GB Limit)
 *
 * Truthfully measures Firestore document footprint + Firebase Storage attachment sizes
 * separately, tracks cache invalidation after confirmed permanent deletion, and
 * surfaces accurate statuses ('Loading' | 'Measuring' | 'Updated' | 'Failed' | 'Partial Measurement')
 * without ever exposing Admin SDK credentials on the client.
 */

import { collection, getDocs, limit, query } from 'firebase/firestore';
import { getMetadata, listAll, ref } from 'firebase/storage';
import { auth, db, isFirestoreNetworkDisabled, storage } from '../firebase/config';
import { buildFirestoreErrorInfo, OperationType } from '../firebase/errorHandler';
import { adminRoleManager } from './adminRoleManager';
import {
  classifyFirestoreDocPath,
  classifyStorageObject,
  createEmptyFirestoreBreakdown,
  createEmptyStorageBreakdown,
  DetailedFirebaseStorageSummary,
  FIREBASE_DISPLAY_LIMIT_BYTES,
  FIREBASE_PLAN_QUOTAS,
  StorageMeasurementStatus,
  utf8JsonDocBytes,
} from './firebaseStorageMetrics';

export const FIREBASE_STORAGE_LIMIT_BYTES = FIREBASE_DISPLAY_LIMIT_BYTES; // 1 GB (1,073,741,824 bytes)

export interface FirebaseQuotaStats {
  usedBytes: number;
  limitBytes: number;
  remainingBytes: number;
  usedPercent: number;
  usedPercentText: string;
  usedFormatted: string;
  remainingFormatted: string;
  limitFormatted: string;
}

export interface ClientFirebaseUsageResult {
  usedBytes: number;
  firestoreBytes: number;
  storageBytes: number;
  totalDocuments: number;
  collectionsScanned: number;
  measuredAt: number;
}

const ADMIN_READABLE_TOP_COLLECTIONS = [
  'app_config',
  'admins',
  'security_logs',
  'calendar_versions',
  'calendar_audit_logs',
  'calendar_backups',
  'gold_silver_rates',
  'account_governance',
  'account_action_history',
  'verification_history',
  'user_notifications',
  'admin_audit_logs',
  'operational_analytics',
  'direct_ad_requests',
  'direct_ad_campaigns',
  'feedback_tickets',
] as const;

const ADMIN_OWN_USER_SUBCOLLECTIONS = [
  'notes',
  'history',
  'calculations',
  'milkRecords',
  'milkDiary',
  'milkManagement',
  'byajLedger',
  'hamroPasal',
  'bankInvestment',
  'savedRecords',
  'transactions',
  'customers',
  'invoices',
  'incomeExpense',
  'goldSilver',
  'tractor',
  'documents',
  'photos',
  'backups',
  'recycle_bin',
  'recycleBin',
  'versionHistory',
  'devices',
  'syncMetadata',
  'ramNaamJaap',
] as const;

const STORAGE_REPORT_CACHE_PREFIX = 'ghaule_storage_report_v1_';
const STORAGE_TRENDS_CACHE_PREFIX = 'ghaule_storage_trends_v1_';
const STORAGE_CLEANUP_CACHE_PREFIX = 'ghaule_storage_cleanup_v1_';
const ADMIN_STORAGE_CACHE_TTL_MS = 60_000;

let cachedAdminStorageSummary: DetailedFirebaseStorageSummary | null = null;
const storageCacheListeners = new Set<(uid?: string) => void>();

export function subscribeStorageCacheInvalidation(listener: (uid?: string) => void): () => void {
  storageCacheListeners.add(listener);
  return () => {
    storageCacheListeners.delete(listener);
  };
}

export function invalidateAllClientStorageCaches(uid?: string): void {
  cachedAdminStorageSummary = null;
  if (typeof localStorage !== 'undefined' && uid) {
    try {
      localStorage.removeItem(`${STORAGE_REPORT_CACHE_PREFIX}${uid}`);
      localStorage.removeItem(`${STORAGE_TRENDS_CACHE_PREFIX}${uid}`);
      localStorage.removeItem(`${STORAGE_CLEANUP_CACHE_PREFIX}${uid}`);
    } catch {}
  }
  storageCacheListeners.forEach((cb) => {
    try {
      cb(uid);
    } catch {}
  });
}

export async function notifyBackendStorageCacheInvalidation(): Promise<void> {
  if (typeof window === 'undefined' || (globalThis as any).__GHAULE_OFFLINE_TEST__) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const user = auth?.currentUser;
  if (!user || user.isAnonymous) return;
  try {
    const token = await user.getIdToken();
    await fetch('/api/v1/account/storage-invalidate', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
    });
  } catch {
    // Non-blocking best-effort server cache invalidation
  }
}

export function formatFirebaseBytes(bytes: number): string {
  const safe = Math.max(0, Number(bytes) || 0);
  if (safe < 1024) return `${Math.round(safe)} B`;
  if (safe < 1024 * 1024) return `${(safe / 1024).toFixed(1)} KB`;
  if (safe < 1024 * 1024 * 1024) return `${(safe / (1024 * 1024)).toFixed(2)} MB`;
  return `${(safe / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function estimateFirestoreDocBytes(docId: string, data: unknown): number {
  return utf8JsonDocBytes(docId, data);
}

export function computeFirebaseQuotaStats(
  usedBytes: number,
  limitBytes: number = FIREBASE_STORAGE_LIMIT_BYTES
): FirebaseQuotaStats {
  const safeLimit = Math.max(1, Number(limitBytes) || FIREBASE_STORAGE_LIMIT_BYTES);
  const safeUsed = Math.max(0, Number(usedBytes) || 0);
  const remainingBytes = Math.max(0, safeLimit - safeUsed);
  const rawPct = Math.min(100, (safeUsed / safeLimit) * 100);
  const usedPercentText =
    rawPct === 0
      ? '0%'
      : rawPct < 0.01
      ? '<0.01%'
      : rawPct < 1
      ? `${rawPct.toFixed(2)}%`
      : `${rawPct.toFixed(1)}%`;

  return {
    usedBytes: safeUsed,
    limitBytes: safeLimit,
    remainingBytes,
    usedPercent: rawPct,
    usedPercentText,
    usedFormatted: formatFirebaseBytes(safeUsed),
    remainingFormatted: formatFirebaseBytes(remainingBytes),
    limitFormatted: '1 GB',
  };
}

async function measureStoragePrefixDetailed(
  prefixPath: string,
  breakdown: ReturnType<typeof createEmptyStorageBreakdown>,
  seenPaths: Set<string>,
  depth = 0
): Promise<void> {
  if (depth > 8) {
    breakdown.truncated = true;
    return;
  }
  const res = await listAll(ref(storage, prefixPath));
  for (const item of res.items.slice(0, 200)) {
    if (seenPaths.has(item.fullPath)) continue;
    seenPaths.add(item.fullPath);
    try {
      const meta = await getMetadata(item);
      const size = Math.max(0, Number(meta.size || 0));
      const cat = classifyStorageObject({
        name: item.fullPath,
        contentType: meta.contentType || null,
        customMetadata: meta.customMetadata || null,
      });
      breakdown.fileCount += 1;
      breakdown.usedBytes += size;
      breakdown.categories[cat].count += 1;
      breakdown.categories[cat].bytes += size;
    } catch {
      // Unreadable individual object
    }
  }
  if (res.items.length > 200) breakdown.truncated = true;
  for (const folder of res.prefixes.slice(0, 40)) {
    await measureStoragePrefixDetailed(folder.fullPath, breakdown, seenPaths, depth + 1);
  }
}

export async function measureClientFirebaseStorageSummaryDetailed(
  backendReason?: string | null
): Promise<DetailedFirebaseStorageSummary> {
  const now = Date.now();
  const fsBreakdown = createEmptyFirestoreBreakdown();
  const stBreakdown = createEmptyStorageBreakdown(String((storage as any)?.app?.options?.storageBucket || ''));

  if (
    typeof window === 'undefined' ||
    (globalThis as any).__GHAULE_OFFLINE_TEST__ ||
    (typeof navigator !== 'undefined' && navigator.onLine === false) ||
    isFirestoreNetworkDisabled() ||
    !adminRoleManager.isSuperAdmin() ||
    !auth?.currentUser?.uid
  ) {
    return {
      status: 'Failed',
      isCached: false,
      measuredAt: now,
      cacheAgeMs: 0,
      warning:
        backendReason ||
        'Offline or Admin authentication unavailable; Firebase storage could not be verified.',
      source: 'unavailable',
      serverMeasured: false,
      limitBytes: FIREBASE_STORAGE_LIMIT_BYTES,
      usedBytes: null,
      availableBytes: null,
      usedPercent: null,
      totalDocuments: null,
      totalFiles: null,
      firestore: fsBreakdown,
      storage: stBreakdown,
      quotas: FIREBASE_PLAN_QUOTAS,
    };
  }

  let fsAnySuccess = false;
  for (const colName of ADMIN_READABLE_TOP_COLLECTIONS) {
    try {
      const snap = await getDocs(query(collection(db, colName), limit(500)));
      fsAnySuccess = true;
      fsBreakdown.collectionCount += 1;
      if (snap.docs.length >= 500) fsBreakdown.truncated = true;
      snap.forEach((d) => {
        const bytes = estimateFirestoreDocBytes(d.id, d.data());
        const cls = classifyFirestoreDocPath(d.ref.path);
        fsBreakdown.documentCount += 1;
        fsBreakdown.usedBytes += bytes;
        fsBreakdown.categories[cls.category].count += 1;
        fsBreakdown.categories[cls.category].bytes += bytes;
        if (cls.isRecycleBin) {
          fsBreakdown.recycleBinDocsCount += 1;
          fsBreakdown.recycleBinDocsBytes += bytes;
        }
      });
    } catch (err: any) {
      if (String(err?.code || '').includes('permission-denied')) {
        buildFirestoreErrorInfo(err, OperationType.LIST, colName);
      }
    }
  }

  const adminUid = auth.currentUser.uid;
  for (const subCol of ADMIN_OWN_USER_SUBCOLLECTIONS) {
    try {
      const snap = await getDocs(query(collection(db, 'users', adminUid, subCol), limit(300)));
      fsAnySuccess = true;
      fsBreakdown.collectionCount += 1;
      if (snap.docs.length >= 300) fsBreakdown.truncated = true;
      snap.forEach((d) => {
        const bytes = estimateFirestoreDocBytes(d.id, d.data());
        const cls = classifyFirestoreDocPath(d.ref.path);
        fsBreakdown.documentCount += 1;
        fsBreakdown.usedBytes += bytes;
        fsBreakdown.categories[cls.category].count += 1;
        fsBreakdown.categories[cls.category].bytes += bytes;
        if (cls.isRecycleBin) {
          fsBreakdown.recycleBinDocsCount += 1;
          fsBreakdown.recycleBinDocsBytes += bytes;
        }
      });
    } catch {
      // Optional user subcollection
    }
  }
  fsBreakdown.accessible = fsAnySuccess;

  const seenPaths = new Set<string>();
  let stAnySuccess = false;
  for (const prefix of ['feedback_attachments', `users/${adminUid}`, `direct_ads/requests/${adminUid}`]) {
    try {
      await measureStoragePrefixDetailed(prefix, stBreakdown, seenPaths, 0);
      stAnySuccess = true;
    } catch {
      // Prefix may not exist or be blocked by Storage Rules
    }
  }
  stBreakdown.accessible = stAnySuccess;

  const anyOk = fsAnySuccess || stAnySuccess;
  // Client SDK fallback can NEVER read other users' private `users/*` trees due to security rules!
  // Always surface Partial Measurement with an explicit explanation when backend Admin SDK was unavailable.
  const status: StorageMeasurementStatus = anyOk ? 'Partial Measurement' : 'Failed';
  const totalUsed = anyOk
    ? (fsAnySuccess ? fsBreakdown.usedBytes : 0) + (stAnySuccess ? stBreakdown.usedBytes : 0)
    : null;

  return {
    status,
    isCached: false,
    measuredAt: now,
    cacheAgeMs: 0,
    warning:
      backendReason ||
      'Measured via Admin browser session only (cross-user private `users/*` data is protected by Security Rules; configure Firebase Admin SDK credentials on backend for full project aggregate).',
    source: anyOk ? 'client_sdk_fallback' : 'unavailable',
    serverMeasured: false,
    limitBytes: FIREBASE_STORAGE_LIMIT_BYTES,
    usedBytes: totalUsed,
    availableBytes: totalUsed !== null ? Math.max(0, FIREBASE_STORAGE_LIMIT_BYTES - totalUsed) : null,
    usedPercent:
      totalUsed !== null
        ? Math.min(100, Math.round((totalUsed / FIREBASE_STORAGE_LIMIT_BYTES) * 10000) / 100)
        : null,
    totalDocuments: fsAnySuccess ? fsBreakdown.documentCount : null,
    totalFiles: stAnySuccess ? stBreakdown.fileCount : null,
    firestore: fsBreakdown,
    storage: stBreakdown,
    quotas: FIREBASE_PLAN_QUOTAS,
  };
}

export async function fetchAdminFirebaseStorageSummary(options: {
  forceRefresh?: boolean;
  serverSummaryOverride?: DetailedFirebaseStorageSummary | null;
} = {}): Promise<DetailedFirebaseStorageSummary> {
  const now = Date.now();
  if (
    !options.forceRefresh &&
    !options.serverSummaryOverride &&
    cachedAdminStorageSummary &&
    now - cachedAdminStorageSummary.measuredAt < ADMIN_STORAGE_CACHE_TTL_MS
  ) {
    return {
      ...cachedAdminStorageSummary,
      isCached: true,
      cacheAgeMs: Math.max(0, now - cachedAdminStorageSummary.measuredAt),
    };
  }

  let serverSummary = options.serverSummaryOverride || null;
  if (!serverSummary && typeof window !== 'undefined' && auth?.currentUser) {
    try {
      const token = await auth.currentUser.getIdToken();
      const url = options.forceRefresh
        ? '/api/v1/admin/system/firebase-storage/refresh'
        : '/api/v1/admin/system/firebase-storage';
      const resp = await fetch(url, {
        method: options.forceRefresh ? 'POST' : 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
      });
      if (resp.ok) {
        const json = await resp.json();
        if (json?.firebaseStorageSummary) {
          serverSummary = json.firebaseStorageSummary as DetailedFirebaseStorageSummary;
        }
      }
    } catch {
      // Fallback handled cleanly below
    }
  }

  if (serverSummary && serverSummary.serverMeasured) {
    cachedAdminStorageSummary = serverSummary;
    return serverSummary;
  }

  // Backend credentials/IAM unavailable: try client SDK strictly scoped fallback & report Partial/Failed truthfully
  const clientFallback = await measureClientFirebaseStorageSummaryDetailed(
    serverSummary?.warning || null
  );
  if (clientFallback.usedBytes !== null) {
    cachedAdminStorageSummary = clientFallback;
    return clientFallback;
  }
  if (serverSummary) {
    cachedAdminStorageSummary = serverSummary;
    return serverSummary;
  }
  return clientFallback;
}

export async function fetchUserBackendStorageSummary(options: {
  forceRefresh?: boolean;
} = {}): Promise<DetailedFirebaseStorageSummary | null> {
  if (typeof window === 'undefined' || (globalThis as any).__GHAULE_OFFLINE_TEST__) return null;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
  const user = auth?.currentUser;
  if (!user || user.isAnonymous) return null;
  try {
    const token = await user.getIdToken();
    const qs = options.forceRefresh ? '?refresh=1' : '';
    const resp = await fetch(`/api/v1/account/storage-summary${qs}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    if (!resp.ok) return null;
    const json = await resp.json();
    const summary = json?.firebaseStorageSummary as DetailedFirebaseStorageSummary | undefined;
    return summary || null;
  } catch {
    return null;
  }
}

export async function measureClientFirebaseStorageUsage(): Promise<ClientFirebaseUsageResult | null> {
  const detailed = await measureClientFirebaseStorageSummaryDetailed();
  if (detailed.usedBytes === null) return null;
  return {
    usedBytes: detailed.usedBytes,
    firestoreBytes: detailed.firestore.usedBytes,
    storageBytes: detailed.storage.usedBytes,
    totalDocuments: detailed.firestore.documentCount,
    collectionsScanned: detailed.firestore.collectionCount,
    measuredAt: detailed.measuredAt,
  };
}
