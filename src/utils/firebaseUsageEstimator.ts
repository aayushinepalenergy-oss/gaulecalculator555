/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Firebase Storage Quota Estimator (1 GB Limit)
 *
 * Truthfully measures Firestore document footprint + Firebase Storage attachment sizes
 * accessible to the verified Admin and computes usage against the 1 GB (1024 MB) Firebase limit.
 */

import { collection, getDocs, limit, query } from 'firebase/firestore';
import { getMetadata, listAll, ref } from 'firebase/storage';
import { auth, db, isFirestoreNetworkDisabled, storage } from '../firebase/config';
import { buildFirestoreErrorInfo, OperationType } from '../firebase/errorHandler';
import { adminRoleManager } from './adminRoleManager';

export const FIREBASE_STORAGE_LIMIT_BYTES = 1024 * 1024 * 1024; // 1 GB (1,073,741,824 bytes)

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
  'byajLedger',
  'shop',
  'transactions',
  'customers',
  'backups',
  'recycle_bin',
  'devices',
  'documents',
] as const;

function utf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  if (typeof Buffer !== 'undefined') {
    return Buffer.byteLength(text, 'utf8');
  }
  return text.length;
}

export function formatFirebaseBytes(bytes: number): string {
  const safe = Math.max(0, Number(bytes) || 0);
  if (safe < 1024) return `${Math.round(safe)} B`;
  if (safe < 1024 * 1024) return `${(safe / 1024).toFixed(1)} KB`;
  if (safe < 1024 * 1024 * 1024) return `${(safe / (1024 * 1024)).toFixed(2)} MB`;
  return `${(safe / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function estimateFirestoreDocBytes(docId: string, data: unknown): number {
  let payloadBytes = 0;
  try {
    payloadBytes = utf8ByteLength(JSON.stringify(data ?? {}));
  } catch {
    payloadBytes = 128;
  }
  // Firestore document storage overhead (~32B doc header + ID length + field/index metadata)
  return payloadBytes + utf8ByteLength(docId) + 96;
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

async function measureStoragePrefixBytes(prefixPath: string, depth = 0): Promise<number> {
  if (depth > 3) return 0;
  try {
    const res = await listAll(ref(storage, prefixPath));
    let total = 0;
    for (const item of res.items.slice(0, 100)) {
      try {
        const meta = await getMetadata(item);
        total += Math.max(0, Number(meta.size || 0));
      } catch {
        // Ignore individual unreadable object
      }
    }
    for (const folder of res.prefixes.slice(0, 30)) {
      total += await measureStoragePrefixBytes(folder.fullPath, depth + 1);
    }
    return total;
  } catch {
    return 0;
  }
}

export async function measureClientFirebaseStorageUsage(): Promise<ClientFirebaseUsageResult | null> {
  if (typeof window === 'undefined' || (globalThis as any).__GHAULE_OFFLINE_TEST__) {
    return null;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return null;
  }
  if (isFirestoreNetworkDisabled()) {
    return null;
  }
  if (!adminRoleManager.isSuperAdmin() || !auth?.currentUser?.uid) {
    return null;
  }

  let firestoreBytes = 0;
  let totalDocuments = 0;
  let collectionsScanned = 0;

  for (const colName of ADMIN_READABLE_TOP_COLLECTIONS) {
    try {
      const snap = await getDocs(query(collection(db, colName), limit(500)));
      collectionsScanned += 1;
      snap.forEach((d) => {
        totalDocuments += 1;
        firestoreBytes += estimateFirestoreDocBytes(d.id, d.data());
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
      const snap = await getDocs(
        query(collection(db, 'users', adminUid, subCol), limit(300))
      );
      collectionsScanned += 1;
      snap.forEach((d) => {
        totalDocuments += 1;
        firestoreBytes += estimateFirestoreDocBytes(d.id, d.data());
      });
    } catch {
      // Optional user subcollection may be empty or restricted
    }
  }

  const [feedbackFilesBytes, adminFilesBytes] = await Promise.all([
    measureStoragePrefixBytes('feedback_attachments'),
    measureStoragePrefixBytes(`users/${adminUid}`),
  ]);
  const storageBytes = feedbackFilesBytes + adminFilesBytes;

  return {
    usedBytes: firestoreBytes + storageBytes,
    firestoreBytes,
    storageBytes,
    totalDocuments,
    collectionsScanned,
    measuredAt: Date.now(),
  };
}
