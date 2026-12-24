/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — STORAGE MONITOR ENGINE (PART 2)
 *
 * Accurately measures and separates Local Storage vs Cloud Storage metrics:
 * - Local Storage: exact byte sizes across UID-scoped localStorage keys, Room mirror,
 *   Recycle Bin, Version History, Sync Queue, pending permanent deletes, inline attachments,
 *   and navigator.storage.estimate() capacity where supported.
 * - Cloud Storage: live Cloud record counts, exact Storage file sizes via Firebase Storage
 *   listAll/getMetadata, backups footprint, and explicitly labeled ESTIMATED Cloud Database size.
 * - NO Clear Cache functionality anywhere.
 */

import { collection, getDocs } from 'firebase/firestore';
import { getMetadata, listAll, ref } from 'firebase/storage';
import { auth, db, storage } from '../firebase/config';
import { normalizeSyncModuleName } from '../firebase/firestoreSanitizer';
import {
  ModuleStorageMetric,
  StorageMonitorReport,
  StorageTrendPoint,
} from './mdmTypes';
import { offlineRoomDb, isUnsyncedState } from './offlineRoomDb';
import { getRecycleBinItems } from './recycleBinEngine';

const TRENDS_KEY_PREFIX = 'ghaule_storage_trends_v1_';
const LAST_REPORT_PREFIX = 'ghaule_storage_report_v1_';
const MAX_TREND_POINTS = 14;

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
  recycleBin: 'Recycle Bin',
  versionHistory: 'Version History',
  profile: 'Profile & Settings',
  other: 'Preferences & Metadata',
};

const CLOUD_QUERY_MODULES = [
  'notes',
  'history',
  'savedRecords',
  'ramNaamJaap',
  'hamroPasal',
  'milkManagement',
  'bankInvestment',
  'branding',
  'privateProfile',
  'recycle_bin',
  'versionHistory',
  'backups',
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

async function listStorageFolderRecursive(
  folderRef: ReturnType<typeof ref>,
  depth = 0
): Promise<Array<{ path: string; bytes: number; isBackup: boolean }>> {
  if (depth > 3) return [];
  const res = await listAll(folderRef);
  const out: Array<{ path: string; bytes: number; isBackup: boolean }> = [];
  for (const itemRef of res.items) {
    try {
      const meta = await getMetadata(itemRef);
      out.push({
        path: itemRef.fullPath,
        bytes: Number(meta.size || 0),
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

export async function calculateStorageMonitorReport(
  uid: string
): Promise<StorageMonitorReport> {
  const cleanUid = String(uid || '').trim();
  const isGuest = !cleanUid || cleanUid.startsWith('guest_');
  const now = Date.now();
  const isOffline =
    Boolean((globalThis as any).__GHAULE_OFFLINE_TEST__) ||
    (typeof navigator !== 'undefined' && navigator.onLine === false);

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

  const pendingSyncCount = queue.filter((q) => q.status === 'pending' || q.status === 'processing' || q.status === 'failed').length;
  const pendingPermanentDeleteCount = queue.filter(
    (q) => q.operationType === 'PERMANENT_DELETE' && q.status !== 'completed'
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

  // Cloud stats: query real Cloud Database & Cloud Storage when online & authenticated
  let cloudRecordCount = 0;
  let estimatedCloudDbBytes = 0;
  let storageFileCount = 0;
  let storageFilesBytes = 0;
  let backupCount = 0;
  let backupBytes = 0;
  let usageSourceNote = 'Available Cloud usage info';

  const testProvider = (globalThis as any).__GHAULE_TEST_CLOUD_STORAGE_PROVIDER__;
  if (typeof testProvider === 'function' && !isGuest) {
    const cloudInfo = await testProvider(cleanUid);
    cloudRecordCount = Number(cloudInfo?.recordCount || 0);
    estimatedCloudDbBytes = Number(cloudInfo?.estimatedDatabaseBytes || 0);
    storageFileCount = Number(cloudInfo?.storageFileCount || 0);
    storageFilesBytes = Number(cloudInfo?.storageFilesBytes || 0);
    backupCount = Number(cloudInfo?.backupCount || 0);
    backupBytes = Number(cloudInfo?.backupBytes || 0);
    if (cloudInfo?.usageSourceNote) usageSourceNote = String(cloudInfo.usageSourceNote);
  } else if (!isGuest && !isOffline && auth?.currentUser?.uid === cleanUid) {
    try {
      for (const colName of CLOUD_QUERY_MODULES) {
        try {
          const snap = await getDocs(collection(db, 'users', cleanUid, colName));
          snap.forEach((d) => {
            const raw = d.data() || {};
            if (raw.deleted === true) return;
            const jsonBytes = utf8ByteLength(JSON.stringify(raw)) + 128; // + doc metadata overhead estimate
            estimatedCloudDbBytes += jsonBytes;
            if (colName === 'backups') {
              backupCount += 1;
              backupBytes += Number(raw.data?.sizeBytes || 0);
            } else {
              cloudRecordCount += 1;
              const modKey =
                colName === 'recycle_bin'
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
      const files = await listStorageFolderRecursive(ref(storage, `users/${cleanUid}`));
      storageFileCount = files.filter((f) => !f.isBackup).length;
      storageFilesBytes = files.filter((f) => !f.isBackup).reduce((s, f) => s + f.bytes, 0);
      const storageBackupsBytes = files.filter((f) => f.isBackup).reduce((s, f) => s + f.bytes, 0);
      if (storageBackupsBytes > backupBytes) {
        backupBytes = storageBackupsBytes;
      }
      usageSourceNote = 'Database footprint is estimated from active synced documents; file sizes are measured from Cloud Storage.';
    } catch {
      usageSourceNote = 'Using last known local sync mirror while Cloud connection is unavailable.';
    }
  } else if (!isGuest) {
    const syncedRoom = roomRecords.filter((r) => !isUnsyncedState(r.syncState) && !r.deleted);
    cloudRecordCount = syncedRoom.length;
    estimatedCloudDbBytes = syncedRoom.reduce(
      (sum, r) => sum + utf8ByteLength(JSON.stringify(r.payload || {})) + 192,
      0
    );
    syncedRoom.forEach((r) => {
      const m = touchModule(String(r.module || 'other'));
      m.cloudCount += 1;
      m.estCloudBytes += utf8ByteLength(JSON.stringify(r.payload || {})) + 192;
    });
    usageSourceNote = isOffline
      ? 'Offline mode: showing estimated Cloud footprint based on synced records on this device.'
      : 'Estimated from synced records.';
  }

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

  const report: StorageMonitorReport = {
    ownerUid: cleanUid || 'guest',
    calculatedAt: now,
    isOffline,
    local: {
      totalBytes: localTotalBytes,
      databaseBytes: Math.max(0, localTotalBytes - recycleBinBytes - versionHistoryBytes - pendingQueueBytes),
      attachmentsBytes: localAttachmentsBytes,
      recycleBinBytes,
      versionHistoryBytes,
      pendingQueueBytes,
      recordCount: Math.max(activeLocalRecords.length, modules.reduce((s, m) => s + (m.module !== 'recycleBin' && m.module !== 'versionHistory' ? m.localRecordCount : 0), 0)),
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
      isEstimatedDatabase: true,
      estimatedDatabaseBytes: estimatedCloudDbBytes,
      recordCount: cloudRecordCount,
      storageFileCount,
      storageFilesBytes,
      backupCount,
      backupBytes,
      totalBytes: estimatedCloudDbBytes + storageFilesBytes + backupBytes,
      usageSourceNote,
    },
    modules,
    trends,
  };

  if (typeof localStorage !== 'undefined' && cleanUid) {
    try {
      localStorage.setItem(`${LAST_REPORT_PREFIX}${cleanUid}`, JSON.stringify(report));
    } catch {}
  }

  return report;
}
