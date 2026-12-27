/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Shared Firebase Storage & Firestore Measurement Classifier
 *
 * Enforces strict separation between:
 * A. Cloud Firestore document/subcollection footprint & Spark daily R/W/D quotas
 * B. Firebase Storage object/file footprint & bandwidth/bucket quotas
 *
 * Zero double-counting: every Firestore document belongs to exactly ONE Firestore category,
 * and every Storage object belongs to exactly ONE Storage category.
 */

export const FIREBASE_DISPLAY_LIMIT_BYTES = 1024 * 1024 * 1024; // 1 GB display limit

export type StorageMeasurementStatus =
  | 'Loading'
  | 'Measuring'
  | 'Updated'
  | 'Failed'
  | 'Partial Measurement';

export type FirestoreCategoryKey =
  | 'userDocuments'
  | 'nestedSubcollections'
  | 'hisabAndCalculations'
  | 'invoicesAndHistory'
  | 'otherCollections';

export type StorageFileCategoryKey =
  | 'images'
  | 'pdfs'
  | 'documents'
  | 'uploadedFiles'
  | 'otherFiles';

export interface CategoryBucketStat {
  count: number;
  bytes: number;
}

export interface FirestoreMeasurementBreakdown {
  accessible: boolean;
  usedBytes: number;
  documentCount: number;
  collectionCount: number;
  nestedSubcollectionCount: number;
  recycleBinDocsCount: number;
  recycleBinDocsBytes: number;
  truncated: boolean;
  error: string | null;
  categories: Record<FirestoreCategoryKey, CategoryBucketStat>;
}

export interface FirebaseStorageMeasurementBreakdown {
  accessible: boolean;
  usedBytes: number;
  fileCount: number;
  truncated: boolean;
  error: string | null;
  bucketName: string;
  categories: Record<StorageFileCategoryKey, CategoryBucketStat>;
}

export interface FirebasePlanQuotaInfo {
  displayLimitBytes: number;
  firestoreLimitBytes: number;
  firebaseStorageLimitBytes: number;
  dailyReadsLimit: number;
  dailyWritesLimit: number;
  dailyDeletesLimit: number;
  storageDailyDownloadBytesLimit: number;
  deletingDataRestoresDailyQuota: false;
  quotaRuleNote: string;
}

export interface DetailedFirebaseStorageSummary {
  status: StorageMeasurementStatus;
  isCached: boolean;
  measuredAt: number;
  cacheAgeMs: number;
  warning: string | null;
  source: 'server_admin_sdk' | 'user_backend_sdk' | 'client_sdk_fallback' | 'unavailable';
  serverMeasured: boolean;
  limitBytes: number;
  usedBytes: number | null;
  availableBytes: number | null;
  usedPercent: number | null;
  totalDocuments: number | null;
  totalFiles: number | null;
  firestore: FirestoreMeasurementBreakdown;
  storage: FirebaseStorageMeasurementBreakdown;
  quotas: FirebasePlanQuotaInfo;
}

export const FIREBASE_PLAN_QUOTAS: FirebasePlanQuotaInfo = {
  displayLimitBytes: FIREBASE_DISPLAY_LIMIT_BYTES,
  firestoreLimitBytes: 1024 * 1024 * 1024, // 1 GiB Spark Firestore Storage
  firebaseStorageLimitBytes: 5 * 1024 * 1024 * 1024, // 5 GB Spark Cloud Storage default
  dailyReadsLimit: 50_000,
  dailyWritesLimit: 20_000,
  dailyDeletesLimit: 20_000,
  storageDailyDownloadBytesLimit: 1024 * 1024 * 1024, // 1 GB/day download quota on Spark
  deletingDataRestoresDailyQuota: false,
  quotaRuleNote:
    'Firestore storage (1 GiB) and Firebase Storage (5 GB bucket quota; 1 GB dashboard cap) are measured separately. Deleting data reduces stored bytes only after Firebase confirms deletion and does NOT restore Spark daily Reads (50k), Writes (20k), or Deletes (20k) quotas.',
};

export function createEmptyFirestoreBreakdown(
  overrides: Partial<FirestoreMeasurementBreakdown> = {}
): FirestoreMeasurementBreakdown {
  return {
    accessible: false,
    usedBytes: 0,
    documentCount: 0,
    collectionCount: 0,
    nestedSubcollectionCount: 0,
    recycleBinDocsCount: 0,
    recycleBinDocsBytes: 0,
    truncated: false,
    error: null,
    categories: {
      userDocuments: { count: 0, bytes: 0 },
      nestedSubcollections: { count: 0, bytes: 0 },
      hisabAndCalculations: { count: 0, bytes: 0 },
      invoicesAndHistory: { count: 0, bytes: 0 },
      otherCollections: { count: 0, bytes: 0 },
    },
    ...overrides,
  };
}

export function createEmptyStorageBreakdown(
  bucketName = '',
  overrides: Partial<FirebaseStorageMeasurementBreakdown> = {}
): FirebaseStorageMeasurementBreakdown {
  return {
    accessible: false,
    usedBytes: 0,
    fileCount: 0,
    truncated: false,
    error: null,
    bucketName,
    categories: {
      images: { count: 0, bytes: 0 },
      pdfs: { count: 0, bytes: 0 },
      documents: { count: 0, bytes: 0 },
      uploadedFiles: { count: 0, bytes: 0 },
      otherFiles: { count: 0, bytes: 0 },
    },
    ...overrides,
  };
}

const USER_IDENTITY_SUBCOLLECTIONS = new Set([
  'profile',
  'privateProfile',
  'settings',
  'branding',
  'devices',
  'syncMetadata',
  'keyVault',
]);

const HISAB_CALC_COLLECTIONS = new Set([
  'savedRecords',
  'customers',
  'khata',
  'dairy',
  'milkDiary',
  'milkRecords',
  'milkManagement',
  'byaj',
  'byajLedger',
  'hamroPasal',
  'shop',
  'bank',
  'bankInvestment',
  'transactions',
  'incomeExpense',
  'income_expense',
  'tractor',
  'goldSilver',
  'gold_silver',
  'ramNaamJaap',
  'calculations',
  'notes',
  'shared_hisab',
  'sharedHisabIndex',
  'savedSharedHisab',
]);

const INVOICES_HISTORY_COLLECTIONS = new Set([
  'invoices',
  'history',
  'universal_bills',
  'versionHistory',
  'recycle_bin',
  'recycleBin',
  'backups',
  'documents',
  'photos',
]);

export function classifyFirestoreDocPath(docPath: string): {
  category: FirestoreCategoryKey;
  isNestedSubcollection: boolean;
  isRecycleBin: boolean;
} {
  const segments = String(docPath || '')
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);

  const rootCol = segments[0] || '';
  const subCol = segments[2] || '';
  const leafCol = segments.length >= 2 ? segments[segments.length - 2] : rootCol;

  const isRecycleBin =
    leafCol === 'recycle_bin' ||
    leafCol === 'recycleBin' ||
    subCol === 'recycle_bin' ||
    subCol === 'recycleBin';

  // Nested subcollection = depth >= 6 inside `users/{uid}/{mod}/{doc}/{nested}/...`
  // OR depth >= 4 inside top-level collections like `shared_hisab/{id}/access_logs/{logId}`,
  // `backupValidation/{uid}/records/{id}`, `deviceAuthorizations/{uid}/devices/{id}`, etc.
  const isNestedSubcollection =
    (rootCol === 'users' && segments.length >= 6) ||
    (rootCol !== 'users' && segments.length >= 4);

  if (isNestedSubcollection) {
    return { category: 'nestedSubcollections', isNestedSubcollection: true, isRecycleBin };
  }

  if (rootCol === 'users') {
    if (segments.length === 2 || USER_IDENTITY_SUBCOLLECTIONS.has(subCol)) {
      return { category: 'userDocuments', isNestedSubcollection: false, isRecycleBin };
    }
    if (HISAB_CALC_COLLECTIONS.has(subCol)) {
      return { category: 'hisabAndCalculations', isNestedSubcollection: false, isRecycleBin };
    }
    if (INVOICES_HISTORY_COLLECTIONS.has(subCol)) {
      return { category: 'invoicesAndHistory', isNestedSubcollection: false, isRecycleBin };
    }
    return { category: 'otherCollections', isNestedSubcollection: false, isRecycleBin };
  }

  if (HISAB_CALC_COLLECTIONS.has(rootCol)) {
    return { category: 'hisabAndCalculations', isNestedSubcollection: false, isRecycleBin };
  }
  if (INVOICES_HISTORY_COLLECTIONS.has(rootCol)) {
    return { category: 'invoicesAndHistory', isNestedSubcollection: false, isRecycleBin };
  }
  return { category: 'otherCollections', isNestedSubcollection: false, isRecycleBin };
}

export function classifyStorageObject(input: {
  name: string;
  contentType?: string | null;
  customMetadata?: Record<string, unknown> | null;
}): StorageFileCategoryKey {
  const fullPath = String(input.name || '').trim();
  const lowerPath = fullPath.toLowerCase();
  const meta = input.customMetadata || {};
  const innerMime = String(
    meta.mimeType || meta.originalMimeType || meta.contentType || ''
  )
    .trim()
    .toLowerCase();
  const outerMime = String(input.contentType || '').trim().toLowerCase();
  const effectiveMime =
    innerMime && innerMime !== 'application/octet-stream'
      ? innerMime
      : outerMime;

  const originalName = String(meta.originalFileName || meta.fileName || '')
    .trim()
    .toLowerCase();
  const normalizedName = (originalName || lowerPath).replace(/\.genc$/i, '');

  // 1. Images
  if (
    effectiveMime.startsWith('image/') ||
    /\.(jpg|jpeg|png|webp|gif|bmp|svg|heic|heif|avif)$/.test(normalizedName) ||
    lowerPath.includes('/photos/') ||
    lowerPath.includes('/profile/')
  ) {
    return 'images';
  }

  // 2. PDFs
  if (
    effectiveMime === 'application/pdf' ||
    normalizedName.endsWith('.pdf')
  ) {
    return 'pdfs';
  }

  // 3. Documents (textual, office, spreadsheets, scanned docs)
  if (
    effectiveMime.startsWith('text/') ||
    effectiveMime.includes('msword') ||
    effectiveMime.includes('wordprocessingml') ||
    effectiveMime.includes('spreadsheetml') ||
    effectiveMime.includes('ms-excel') ||
    effectiveMime.includes('presentationml') ||
    /\.(doc|docx|txt|csv|xlsx|xls|rtf|odt|ods|md)$/.test(normalizedName) ||
    ((lowerPath.includes('/documents/') || lowerPath.startsWith('documents/') || lowerPath.includes('/scanned/')) &&
      !lowerPath.includes('/backups/'))
  ) {
    return 'documents';
  }

  // 4. Uploaded files (encrypted backups, receipts, attachments, invoices, direct ads, feedback files)
  if (
    lowerPath.includes('/backups/') ||
    lowerPath.startsWith('backups/') ||
    lowerPath.includes('/attachments/') ||
    lowerPath.startsWith('attachments/') ||
    lowerPath.includes('/receipts/') ||
    lowerPath.includes('/invoices/') ||
    lowerPath.startsWith('invoices/') ||
    lowerPath.startsWith('direct_ads/') ||
    lowerPath.startsWith('feedback_attachments/') ||
    normalizedName.endsWith('.json') ||
    lowerPath.endsWith('.genc')
  ) {
    return 'uploadedFiles';
  }

  // 5. Other user-owned files (temp/temporary/misc)
  return 'otherFiles';
}

export function utf8JsonDocBytes(docId: string, data: unknown): number {
  let payloadBytes = 0;
  try {
    const serialized = JSON.stringify(data ?? {});
    payloadBytes =
      typeof TextEncoder !== 'undefined'
        ? new TextEncoder().encode(serialized).length
        : serialized.length;
  } catch {
    payloadBytes = 128;
  }
  const idBytes =
    typeof TextEncoder !== 'undefined'
      ? new TextEncoder().encode(String(docId || '')).length
      : String(docId || '').length;
  return payloadBytes + idBytes + 96;
}
