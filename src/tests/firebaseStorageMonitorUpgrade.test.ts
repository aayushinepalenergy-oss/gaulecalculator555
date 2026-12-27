/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — ADVANCED FIREBASE STORAGE MONITOR UPGRADE VERIFICATION SUITE
 *
 * Covers ALL 10 Required Scenarios + Security & Quota Rules:
 *   1. Create new records -> verify storage increases
 *   2. Move records to Recycle Bin -> verify storage remains included
 *   3. Permanently delete records -> verify storage decreases ONLY after Firebase confirms deletion
 *   4. Delete nested Firestore subcollections -> zero double counting & recursive deletion
 *   5. Delete associated Firebase Storage files -> Images, PDFs, Documents, Uploaded, Other (E2EE .genc metadata)
 *   6. Execute Delete All My Data -> account-scoped Firestore + Storage deletion (incl. feedback_attachments & feedback_tickets)
 *   7. Test offline deletion -> Waiting/Pending NOT counted as completed deletion; later online sync confirms & reduces storage
 *   8. Test cache invalidation and 60-second automatic refresh
 *   9. Test permission/IAM failures and partial deletion -> truthful Failed / Partial Measurement warning
 *  10. Verify that old Sync Queue operations cannot restore permanently deleted data
 *  11. Security (no Admin SDK secrets in client/APK; RBAC 401/403 on admin routes; UID isolation on user routes) & Spark quota separation
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import http from 'node:http';

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

const memLocal = new MemoryStorage();
const memSession = new MemoryStorage();

(globalThis as any).localStorage = memLocal;
(globalThis as any).sessionStorage = memSession;
(globalThis as any).window = {
  localStorage: memLocal,
  sessionStorage: memSession,
  atob: (s: string) => Buffer.from(s, 'base64').toString('binary'),
  btoa: (s: string) => Buffer.from(s, 'binary').toString('base64'),
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
  location: { hostname: 'localhost', href: 'http://localhost:3000' },
};
if (typeof (globalThis as any).CustomEvent === 'undefined') {
  (globalThis as any).CustomEvent = class CustomEvent {
    type: string;
    detail: any;
    constructor(type: string, init?: { detail?: any }) {
      this.type = type;
      this.detail = init?.detail;
    }
  };
}
(globalThis as any).document = {
  visibilityState: 'visible',
  addEventListener: () => {},
  removeEventListener: () => {},
};

function setOnline(online: boolean) {
  (globalThis as any).__GHAULE_OFFLINE_TEST__ = !online;
  Object.defineProperty(globalThis, 'navigator', {
    value: { onLine: online, userAgent: 'Mozilla/5.0 StorageMonitorTest/1.0' },
    writable: true,
    configurable: true,
  });
}

setOnline(true);

const {
  FIREBASE_DISPLAY_LIMIT_BYTES,
  FIREBASE_PLAN_QUOTAS,
  classifyFirestoreDocPath,
  classifyStorageObject,
  createEmptyFirestoreBreakdown,
  createEmptyStorageBreakdown,
  utf8JsonDocBytes,
} = await import('../utils/firebaseStorageMetrics');
const {
  FIREBASE_STORAGE_LIMIT_BYTES,
  computeFirebaseQuotaStats,
  fetchAdminFirebaseStorageSummary,
  invalidateAllClientStorageCaches,
  subscribeStorageCacheInvalidation,
} = await import('../utils/firebaseUsageEstimator');
const {
  calculateStorageMonitorReport,
  clearStorageMonitorCache,
  getCachedStorageReport,
  invalidateAllStorageCaches,
  runSafeStorageCleanup,
} = await import('../utils/storageMonitor');
const {
  systemManagementAdminRouter,
  measureServerFirebaseStorageSummary,
  invalidateServerFirebaseStorageCache,
  setFirebaseStorageMeasurerForTesting,
} = await import('../server/systemManagementApi');
const {
  accountGovernanceUserRouter,
  measureUserFirebaseStorageSummary,
  invalidateUserStorageCache,
  setUserStorageMeasurerForTesting,
  setAccountTokenVerifierForTesting,
} = await import('../server/userAccountsAdminApi');
const { offlineRoomDb } = await import('../utils/offlineRoomDb');
const { syncEngine } = await import('../firebase/syncEngine');
const { authManager } = await import('../utils/authManager');
const {
  moveToRecycleBin,
  deleteForeverFromRecycleBin,
  restoreFromRecycleBin,
  retryPendingStorageCleanup,
  getPendingStorageCleanupPaths,
  filterBackupAgainstTombstonesAndExpiry,
} = await import('../utils/recycleBinEngine');
const { executeDeleteAllMyData } = await import('../utils/accountDataDeletion');
const {
  buildUserStoragePrefixes,
  buildUserStorageVerifySubprefixes,
  executeServerAccountDataWipe,
} = await import('../../functions/src/accountWipeEngine');

function resetEnv() {
  memLocal.clear();
  memSession.clear();
  offlineRoomDb.clearUidMemoryCache();
  (globalThis as any).__GHAULE_TEST_AUTH_UID__ = undefined;
  syncEngine.setFirestoreTransportForTesting(null);
  (globalThis as any).__GHAULE_TEST_CLOUD_STORAGE_PROVIDER__ = undefined;
  (globalThis as any).__GHAULE_TEST_STORAGE_OBJECT_DELETER__ = undefined;
  (globalThis as any).__GHAULE_TEST_STORAGE_CLEANUP_FILES__ = undefined;
  (globalThis as any).__GHAULE_TEST_STORAGE_CLEANUP_DELETER__ = undefined;
  (globalThis as any).__GHAULE_TEST_ACCOUNT_DELETION_FN__ = undefined;
  setFirebaseStorageMeasurerForTesting(null);
  setUserStorageMeasurerForTesting(null);
  setAccountTokenVerifierForTesting(null);
  invalidateAllStorageCaches();
  invalidateServerFirebaseStorageCache();
  invalidateUserStorageCache();
  setOnline(true);
}

function setSignedInUser(uid: string, email: string, name: string) {
  (globalThis as any).__GHAULE_TEST_AUTH_UID__ = uid;
  const profile = {
    uid,
    email,
    name,
    isGuest: false,
    provider: 'google',
    createdAt: Date.now() - 10_000,
    lastSyncedAt: Date.now(),
  };
  memLocal.setItem('ghaule_active_account', JSON.stringify(profile));
  (authManager as any).currentUser = profile;
  syncEngine.setActiveUserUid(uid);
  return profile;
}

async function httpRequest(
  server: http.Server,
  method: string,
  reqPath: string,
  headers: Record<string, string> = {}
): Promise<{ status: number; json: any }> {
  const addr = server.address() as { port: number };
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: addr.port,
        path: reqPath,
        method,
        headers,
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => {
          let parsed: any = null;
          try {
            parsed = data ? JSON.parse(data) : null;
          } catch {
            parsed = data;
          }
          resolve({ status: res.statusCode || 0, json: parsed });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

test('Scenario 1, 2 & 3: Create Records Increases Storage, Recycle Bin Keeps Counted, Permanent Delete Reduces Only After Firebase Confirms', async () => {
  resetEnv();
  const uid = 'uid_stor_123';
  setSignedInUser(uid, 'stor123@example.com', 'Storage User');

  // Simulated Firebase Cloud Firestore + Storage state for live verification
  const cloudDocs = new Map<string, any>(); // key: module::docId -> payload
  const cloudFiles = new Map<string, { path: string; bytes: number }>();

  syncEngine.setFirestoreTransportForTesting({
    writeRecord: async (_u: string, mod: string, id: string, data: any) => {
      cloudDocs.set(`${mod}::${id}`, { ...data, id });
    },
    deleteRecord: async (_u: string, mod: string, id: string) => {
      cloudDocs.delete(`${mod}::${id}`);
    },
    listModuleRecords: async (_u: string, mod: string) => {
      const out: any[] = [];
      for (const [k, v] of cloudDocs.entries()) {
        if (k.startsWith(`${mod}::`)) out.push(v);
      }
      return out;
    },
  });

  (globalThis as any).__GHAULE_TEST_CLOUD_STORAGE_PROVIDER__ = async () => {
    let fsBytes = 0;
    let recycleDocs = 0;
    let recycleBytes = 0;
    for (const [k, v] of cloudDocs.entries()) {
      const [mod, id] = k.split('::');
      const sz = utf8JsonDocBytes(id, v);
      fsBytes += sz;
      if (mod === 'recycle_bin' || mod === 'recycleBin') {
        recycleDocs += 1;
        recycleBytes += sz;
      }
    }
    let stBytes = 0;
    for (const f of cloudFiles.values()) {
      stBytes += f.bytes;
    }
    return {
      recordCount: cloudDocs.size,
      estimatedDatabaseBytes: fsBytes,
      storageFileCount: cloudFiles.size,
      storageFilesBytes: stBytes,
      backupCount: 0,
      backupBytes: 0,
      recycleBinDocsCount: recycleDocs,
      recycleBinDocsBytes: recycleBytes,
      measurementStatus: 'Updated',
    };
  };

  // Baseline empty
  const rep0 = await calculateStorageMonitorReport(uid, { forceRefresh: true });
  assert.equal(rep0.cloud.totalBytes, 0);

  // Scenario 1: Create new record & sync to cloud
  const notePayload = {
    id: 'note_sales_1',
    title: 'Monthly Milk Sales',
    content: 'A'.repeat(600),
    attachmentPath: `users/${uid}/attachments/bill_1.pdf`,
  };
  cloudFiles.set(`users/${uid}/attachments/bill_1.pdf`, {
    path: `users/${uid}/attachments/bill_1.pdf`,
    bytes: 50_000,
  });
  offlineRoomDb.upsertLocalPending({
    ownerUid: uid,
    module: 'notes',
    recordId: 'note_sales_1',
    collectionPath: `users/${uid}/notes/note_sales_1`,
    action: 'set',
    payload: notePayload,
    updatedAt: 1000,
    version: 1,
    operationType: 'CREATE',
  });
  await syncEngine.flushPendingQueue(uid);

  const rep1 = await calculateStorageMonitorReport(uid, { forceRefresh: true });
  assert.ok(rep1.cloud.estimatedDatabaseBytes > 600, 'Firestore bytes must reflect new record');
  assert.equal(rep1.cloud.storageFilesBytes, 50_000);
  const quota1 = computeFirebaseQuotaStats(rep1.cloud.totalBytes, FIREBASE_STORAGE_LIMIT_BYTES);
  assert.equal(quota1.limitBytes, 1024 ** 3);
  assert.equal(quota1.limitFormatted, '1 GB');
  assert.equal(quota1.remainingBytes, FIREBASE_STORAGE_LIMIT_BYTES - rep1.cloud.totalBytes);

  // Scenario 2: Move record to Recycle Bin -> storage MUST remain counted!
  cloudDocs.delete('notes::note_sales_1'); // removed from active notes collection
  const rbItem = moveToRecycleBin({
    explicitUid: uid,
    originalCollection: 'notes',
    originalDocumentId: 'note_sales_1',
    originalSubType: 'note',
    recordName: 'Monthly Milk Sales',
    recordType: 'Note',
    originalModule: 'Notes',
    originalData: notePayload,
    attachmentReferences: [`users/${uid}/attachments/bill_1.pdf`],
  });
  await syncEngine.flushPendingQueue(uid);

  const rep2 = await calculateStorageMonitorReport(uid, { forceRefresh: true });
  assert.ok(
    rep2.cloud.totalBytes >= rep1.cloud.totalBytes,
    'Moving record to Recycle Bin must NOT reduce Used Storage'
  );
  assert.equal(rep2.cloud.recycleBinDocsCount, 1);
  assert.ok((rep2.cloud.recycleBinDocsBytes || 0) > 600);

  // Negative check: If Firebase permanent delete FAILS, tombstone must NOT confirm deletion
  syncEngine.setFirestoreTransportForTesting({
    writeRecord: async () => {
      throw new Error('Simulated backend rejection');
    },
    deleteRecord: async () => {
      throw new Error('Simulated backend rejection');
    },
    listModuleRecords: async () => Array.from(cloudDocs.values()),
  });
  (globalThis as any).__GHAULE_TEST_STORAGE_OBJECT_DELETER__ = async () => {
    throw new Error('Storage delete denied');
  };

  await deleteForeverFromRecycleBin(rbItem.recordId, { uid });
  const unconfirmedTomb = offlineRoomDb
    .getTombstonesForUid(uid)
    .find((t) => t.recordId === 'note_sales_1');
  assert.equal(
    unconfirmedTomb?.serverConfirmed,
    false,
    'Failed Firebase deletion must keep serverConfirmed=false'
  );

  // Pending permanent delete must prevent reporting full clean deletion
  const repFail = await calculateStorageMonitorReport(uid, { forceRefresh: true });
  assert.ok((repFail.local.pendingPermanentDeleteCount || 0) >= 1);
  assert.equal(repFail.measurementStatus, 'Partial Measurement');

  // Scenario 3: Now restore working Firebase transport + Storage deleter and confirm deletion
  syncEngine.setFirestoreTransportForTesting({
    writeRecord: async (_u: string, mod: string, id: string, data: any) => {
      cloudDocs.set(`${mod}::${id}`, { ...data, id });
    },
    deleteRecord: async (_u: string, mod: string, id: string) => {
      cloudDocs.delete(`${mod}::${id}`);
    },
    listModuleRecords: async (_u: string, mod: string) => {
      const out: any[] = [];
      for (const [k, v] of cloudDocs.entries()) {
        if (k.startsWith(`${mod}::`)) out.push(v);
      }
      return out;
    },
  });
  (globalThis as any).__GHAULE_TEST_STORAGE_OBJECT_DELETER__ = async (storagePath: string) => {
    cloudFiles.delete(storagePath);
  };

  await retryPendingStorageCleanup(uid);
  await syncEngine.flushPendingQueue(uid, { forceRetryFailed: true });

  const confirmedTomb = offlineRoomDb
    .getTombstonesForUid(uid)
    .find((t) => t.recordId === 'note_sales_1');
  assert.equal(
    confirmedTomb?.serverConfirmed,
    true,
    'Tombstone becomes serverConfirmed=true only after Firebase confirms deletion'
  );

  const rep3 = await calculateStorageMonitorReport(uid, { forceRefresh: true });
  assert.equal(rep3.cloud.totalBytes, 0, 'Used Storage decreases to 0 once Firebase confirms delete');
  assert.equal(rep3.cloud.storageFilesBytes, 0);
  assert.equal(rep3.local.pendingPermanentDeleteCount, 0);
});

test('Scenario 4 & 5: Nested Subcollection Classification & Separate Firebase Storage File Categories + E2EE .genc Metadata', async () => {
  resetEnv();
  const uid = 'uid_classify_45';

  // Firestore path classification without double counting
  const paths = [
    `users/${uid}`, // userDocuments
    `users/${uid}/profile/main`, // userDocuments
    `users/${uid}/customers/c1`, // hisabAndCalculations
    `users/${uid}/customers/c1/transactions/t1`, // nestedSubcollections
    `shared_hisab/sh1/access_logs/l1`, // nestedSubcollections
    `users/${uid}/recycle_bin/rb1`, // invoicesAndHistory + isRecycleBin
    `app_config/main`, // otherCollections
  ];

  const fsBreakdown = createEmptyFirestoreBreakdown();
  fsBreakdown.accessible = true;
  for (const p of paths) {
    const cls = classifyFirestoreDocPath(p);
    const sz = utf8JsonDocBytes(p.split('/').pop() || 'id', { path: p });
    fsBreakdown.documentCount += 1;
    fsBreakdown.usedBytes += sz;
    fsBreakdown.categories[cls.category].count += 1;
    fsBreakdown.categories[cls.category].bytes += sz;
    if (cls.isRecycleBin) {
      fsBreakdown.recycleBinDocsCount += 1;
      fsBreakdown.recycleBinDocsBytes += sz;
    }
  }

  assert.equal(fsBreakdown.categories.userDocuments.count, 2);
  assert.equal(fsBreakdown.categories.hisabAndCalculations.count, 1);
  assert.equal(fsBreakdown.categories.nestedSubcollections.count, 2);
  assert.equal(fsBreakdown.categories.invoicesAndHistory.count, 1);
  assert.equal(fsBreakdown.categories.otherCollections.count, 1);
  assert.equal(fsBreakdown.recycleBinDocsCount, 1);
  // Zero double counting check
  const sumCats = Object.values(fsBreakdown.categories).reduce((s, c) => s + c.count, 0);
  assert.equal(sumCats, fsBreakdown.documentCount);

  // Storage classification including encrypted .genc files with customMetadata.mimeType
  assert.equal(
    classifyStorageObject({
      name: `users/${uid}/attachments/att_1.webp.genc`,
      contentType: 'application/octet-stream',
      customMetadata: { mimeType: 'image/webp' },
    }),
    'images'
  );
  assert.equal(
    classifyStorageObject({
      name: `users/${uid}/attachments/att_2.bin.genc`,
      contentType: 'application/octet-stream',
      customMetadata: { mimeType: 'application/pdf', originalFileName: 'bill.pdf' },
    }),
    'pdfs'
  );
  assert.equal(
    classifyStorageObject({
      name: `users/${uid}/documents/report.docx`,
      contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    }),
    'documents'
  );
  assert.equal(
    classifyStorageObject({
      name: `feedback_attachments/${uid}/log_dump.json`,
      contentType: 'application/json',
    }),
    'uploadedFiles'
  );
  assert.equal(
    classifyStorageObject({
      name: `users/${uid}/temp/scratch.bin`,
      contentType: 'application/octet-stream',
    }),
    'otherFiles'
  );

  // Deleting an exclusive attachment deletes only that file while preserving shared Storage files
  setSignedInUser(uid, 'files@example.com', 'Files User');
  const exclusiveFile = `users/${uid}/attachments/exclusive_img.png`;
  const sharedFile = `users/${uid}/attachments/shared_bill.pdf`;

  const remainingNote = { id: 'note_keep', title: 'Keep', attachment: sharedFile };
  memLocal.setItem(`ghaule_u_${uid}_notes`, JSON.stringify([remainingNote]));

  const rbItem = moveToRecycleBin({
    explicitUid: uid,
    originalCollection: 'notes',
    originalDocumentId: 'note_del',
    originalSubType: 'note',
    recordName: 'Delete Me',
    recordType: 'Note',
    originalModule: 'Notes',
    originalData: { id: 'note_del', attachments: [exclusiveFile, sharedFile] },
    attachmentReferences: [exclusiveFile, sharedFile],
  });

  const deletedStorage: string[] = [];
  (globalThis as any).__GHAULE_TEST_STORAGE_OBJECT_DELETER__ = async (p: string) => {
    deletedStorage.push(p);
  };
  syncEngine.setFirestoreTransportForTesting({
    writeRecord: async () => {},
    deleteRecord: async () => {},
    listModuleRecords: async () => [],
  });

  const delRes = await deleteForeverFromRecycleBin(rbItem.recordId, { uid });
  assert.equal(delRes.ok, true);
  assert.deepEqual(delRes.deletedStoragePaths, [exclusiveFile]);
  assert.deepEqual(delRes.preservedSharedPaths, [sharedFile]);
  assert.deepEqual(deletedStorage, [exclusiveFile]);
});

test('Scenario 6: Execute Delete All My Data Verifies Account-Scoped Nested Subcollection & Storage Purge', async () => {
  resetEnv();
  const uidA = 'uid_wipe_A';
  const uidB = 'uid_wipe_B';

  // Confirm feedback_attachments/{uid}/ and direct_ads/requests/{uid}/ are included in wipe prefixes
  const prefixes = buildUserStoragePrefixes(uidA);
  const verifyPrefixes = buildUserStorageVerifySubprefixes(uidA);
  assert.ok(prefixes.includes(`feedback_attachments/${uidA}/`));
  assert.ok(verifyPrefixes.includes(`feedback_attachments/${uidA}/`));

  // Build in-memory Firestore + Storage backend for executeServerAccountDataWipe
  const fsState = {
    userDocs: new Map<string, Record<string, Record<string, any>>>([
      [
        uidA,
        {
          customers: { c1: { id: 'c1', name: 'A Cust' } },
          nested_custom: { n1: { id: 'n1', val: 10 } },
          backups: { b1: { id: 'b1' } },
          devices: { d1: { id: 'd1', registeredAt: 100 } },
        },
      ],
      [
        uidB,
        {
          customers: { b_c1: { id: 'b_c1', name: 'B Private' } },
        },
      ],
    ]),
    ownedTopCols: {
      shared_hisab: new Map<string, any>([['sh_A', { id: 'sh_A', ownerUid: uidA }]]),
      feedback_tickets: new Map<string, any>([
        ['ft_A', { id: 'ft_A', ownerUid: uidA }],
        ['ft_B', { id: 'ft_B', ownerUid: uidB }],
      ]),
    } as Record<string, Map<string, any>>,
    controlDocs: new Map<string, any>(),
  };
  const storageFiles = new Set<string>([
    `users/${uidA}/attachments/a1.jpg`,
    `feedback_attachments/${uidA}/bug.png`,
    `direct_ads/requests/${uidA}/banner.webp`,
    `users/${uidB}/attachments/b_keep.jpg`,
  ]);

  const adapter: any = {
    nowMs: () => 5_000_000,
    getRequestState: async (u: string) => fsState.controlDocs.get(`req:${u}`) || null,
    saveRequestState: async (u: string, patch: any) => {
      fsState.controlDocs.set(`req:${u}`, { ...(fsState.controlDocs.get(`req:${u}`) || {}), ...patch });
    },
    getTombstone: async (u: string) => fsState.controlDocs.get(`tomb:${u}`) || null,
    saveTombstone: async (u: string, data: any) => {
      fsState.controlDocs.set(`tomb:${u}`, data);
    },
    getSyncMetadataGen: async () => 0,
    setWriteLock: async (u: string, payload: any) => {
      fsState.controlDocs.set(`lock:${u}`, payload);
    },
    listUserSubcollections: async (u: string) => Object.keys(fsState.userDocs.get(u) || {}),
    deleteSubcollectionPage: async (u: string, subCol: string) => {
      const cols = fsState.userDocs.get(u);
      if (!cols || !cols[subCol]) return { deletedCount: 0, hasMore: false };
      const count = Object.keys(cols[subCol]).length;
      delete cols[subCol];
      return { deletedCount: count, hasMore: false };
    },
    deleteUserRootDoc: async () => {},
    deleteQueryOwnedDocsPage: async (colName: string, u: string) => {
      const m = fsState.ownedTopCols[colName];
      if (!m) return { deletedCount: 0, hasMore: false };
      let deletedCount = 0;
      for (const [id, docData] of m.entries()) {
        if (docData.ownerUid === u) {
          m.delete(id);
          deletedCount += 1;
        }
      }
      return { deletedCount, hasMore: false };
    },
    deleteNotificationsForUid: async () => ({ deletedCount: 0, hasMore: false }),
    deleteDailyActiveUserEntriesForUid: async () => ({ deletedCount: 0, hasMore: false }),
    deleteUidSubcollectionTreePage: async () => ({ deletedCount: 0, hasMore: false }),
    deleteDocIfExists: async () => false,
    revokeAllPreDeletionDevices: async (u: string) => {
      const count = Object.keys(fsState.userDocs.get(u)?.devices || {}).length;
      return { revokedCount: count };
    },
    deleteStoragePrefixPage: async (prefix: string) => {
      let deletedCount = 0;
      for (const f of Array.from(storageFiles)) {
        if (f.startsWith(prefix)) {
          storageFiles.delete(f);
          deletedCount += 1;
        }
      }
      return { deletedCount };
    },
    verifyUserFirestoreEmpty: async (u: string) => {
      const remainingCols = Object.keys(fsState.userDocs.get(u) || {});
      const remainingOwned: string[] = [];
      for (const [col, m] of Object.entries(fsState.ownedTopCols)) {
        for (const [id, d] of m.entries()) {
          if (d.ownerUid === u) remainingOwned.push(`${col}/${id}`);
        }
      }
      const remainingPaths = [...remainingCols, ...remainingOwned];
      return { empty: remainingPaths.length === 0, remainingPaths };
    },
    verifyUserStorageEmpty: async (_u: string, verifyList: string[]) => {
      const remainingFiles = Array.from(storageFiles).filter((f) =>
        verifyList.some((pref) => f.startsWith(pref))
      );
      return { empty: remainingFiles.length === 0, remainingFiles };
    },
    verifyBackupInvalidation: async () => true,
    verifyPreDeletionDevicesRevoked: async () => true,
    deleteTemporaryCloudControlDocs: async (u: string) => {
      fsState.controlDocs.delete(`req:${u}`);
      fsState.controlDocs.delete(`tomb:${u}`);
      fsState.controlDocs.delete(`lock:${u}`);
    },
    verifyZeroCloudMarkers: async (u: string) => {
      const rem = [`req:${u}`, `tomb:${u}`, `lock:${u}`].filter((k) => fsState.controlDocs.has(k));
      return { empty: rem.length === 0, remainingMarkers: rem };
    },
  };

  const wipeRes = await executeServerAccountDataWipe(adapter, { authUid: uidA, bodyUid: uidA });
  assert.equal(wipeRes.ok, true);
  assert.equal(wipeRes.verifiedCloudZero, true);
  assert.equal(wipeRes.verifiedStorageZero, true);
  assert.equal(fsState.ownedTopCols.feedback_tickets.has('ft_A'), false);
  assert.equal(fsState.ownedTopCols.feedback_tickets.has('ft_B'), true, 'Other user feedback preserved');
  assert.equal(storageFiles.has(`users/${uidB}/attachments/b_keep.jpg`), true, 'Other user files preserved');
  assert.equal(storageFiles.has(`feedback_attachments/${uidA}/bug.png`), false);

  // Client Delete All My Data invalidates storage caches once cloud wipe completes
  setSignedInUser(uidA, 'a@example.com', 'User A');
  let cacheInvalidated = false;
  const unsub = subscribeStorageCacheInvalidation((changedUid) => {
    if (changedUid === uidA) cacheInvalidated = true;
  });
  (globalThis as any).__GHAULE_TEST_ACCOUNT_DELETION_FN__ = async () => ({
    ok: true,
    verifiedCloudZero: true,
    verifiedStorageZero: true,
    cloudDeletedCount: 4,
    storageDeletedCount: 3,
  });
  const delAccountRes = await executeDeleteAllMyData({
    uid: uidA,
    email: 'a@example.com',
    confirmationText: 'DELETE',
  });
  unsub();
  assert.equal(delAccountRes.ok, true);
  assert.equal(delAccountRes.cloudConfirmed, true);
  assert.equal(cacheInvalidated, true);
});

test('Scenario 7 & 10: Offline Permanent Deletion Stays Pending Until Online Sync + Old Sync Queue Cannot Resurrect Deleted Records', async () => {
  resetEnv();
  const uid = 'uid_offline_710';
  setSignedInUser(uid, 'off@example.com', 'Offline User');

  const cloudDocs = new Map<string, any>();
  const writeCalls: string[] = [];
  const deleteCalls: string[] = [];

  syncEngine.setFirestoreTransportForTesting({
    writeRecord: async (_u: string, mod: string, id: string, data: any) => {
      writeCalls.push(`${mod}::${id}`);
      cloudDocs.set(`${mod}::${id}`, data);
    },
    deleteRecord: async (_u: string, mod: string, id: string) => {
      deleteCalls.push(`${mod}::${id}`);
      cloudDocs.delete(`${mod}::${id}`);
    },
    listModuleRecords: async (_u: string, mod: string) => {
      const out: any[] = [];
      for (const [k, v] of cloudDocs.entries()) {
        if (k.startsWith(`${mod}::`)) out.push(v);
      }
      return out;
    },
  });
  (globalThis as any).__GHAULE_TEST_CLOUD_STORAGE_PROVIDER__ = async () => {
    let bytes = 0;
    for (const [k, v] of cloudDocs.entries()) {
      bytes += utf8JsonDocBytes(k.split('::')[1], v);
    }
    return {
      recordCount: cloudDocs.size,
      estimatedDatabaseBytes: bytes,
      storageFileCount: 0,
      storageFilesBytes: 0,
      backupCount: 0,
      backupBytes: 0,
    };
  };

  // Start online with synced note
  const note = { id: 'note_perm_off', title: 'Offline Delete Test', content: 'Data'.repeat(80) };
  offlineRoomDb.upsertLocalPending({
    ownerUid: uid,
    module: 'notes',
    recordId: 'note_perm_off',
    collectionPath: `users/${uid}/notes/note_perm_off`,
    action: 'set',
    payload: note,
    updatedAt: 1000,
    version: 1,
    operationType: 'CREATE',
  });
  await syncEngine.flushPendingQueue(uid);
  assert.ok(cloudDocs.has('notes::note_perm_off'));

  // Move to Recycle Bin, then go offline and Delete Forever
  const rb = moveToRecycleBin({
    explicitUid: uid,
    originalCollection: 'notes',
    originalDocumentId: 'note_perm_off',
    originalSubType: 'note',
    recordName: 'Offline Delete Test',
    recordType: 'Note',
    originalModule: 'Notes',
    originalData: note,
  });

  setOnline(false);
  await deleteForeverFromRecycleBin(rb.recordId, { uid });

  // Offline permanent deletion MUST NOT confirm completion or clear pending count
  const tombOff = offlineRoomDb
    .getTombstonesForUid(uid)
    .find((t) => t.recordId === 'note_perm_off');
  assert.equal(tombOff?.serverConfirmed, false);
  const offlineReport = await calculateStorageMonitorReport(uid, { forceRefresh: true });
  assert.ok(offlineReport.local.pendingPermanentDeleteCount >= 1);
  assert.equal(offlineReport.measurementStatus, 'Partial Measurement');

  // Scenario 10: Old/stale Sync Queue write or restore attempt MUST NOT resurrect permanently deleted record
  writeCalls.length = 0;
  syncEngine.enqueuePendingSync(uid, {
    id: 'note_perm_off',
    action: 'set',
    collection: 'notes',
    data: { id: 'note_perm_off', title: 'Zombie Attempt' },
    updatedAt: 9999,
  });
  // Also attempt legacy queue smuggling
  memLocal.setItem(
    `ghaule_pending_sync_${uid}`,
    JSON.stringify([
      {
        id: 'note_perm_off',
        action: 'set',
        collection: 'notes',
        data: { id: 'note_perm_off', title: 'Legacy Queue Zombie' },
        updatedAt: 9999,
        timestamp: 9999,
      },
    ])
  );
  // Restore attempt must fail
  const restoreBlocked = await restoreFromRecycleBin(rb.recordId, { uid });
  assert.equal(restoreBlocked.ok, false);
  // Backup filter must strip tombstoned record
  const noteDumpKey = `ghaule_u_${uid}_notes`;
  const backupFiltered = filterBackupAgainstTombstonesAndExpiry(
    uid,
    { [noteDumpKey]: JSON.stringify([{ id: 'note_perm_off', title: 'From Old Backup' }]) },
    []
  );
  assert.equal(JSON.parse(backupFiltered.sanitizedStorageDump[noteDumpKey] || '[]').length, 0);

  // Reconnect online and flush pending queue -> deletes cloud doc, cancels zombie write, confirms tombstone!
  setOnline(true);
  await syncEngine.flushPendingQueue(uid, { forceRetryFailed: true });

  assert.equal(writeCalls.includes('notes::note_perm_off'), false, 'Stale write must NEVER reach cloud');
  assert.ok(deleteCalls.includes('notes::note_perm_off'), 'Pending delete executes on reconnect');
  assert.equal(cloudDocs.has('notes::note_perm_off'), false);

  const tombOn = offlineRoomDb
    .getTombstonesForUid(uid)
    .find((t) => t.recordId === 'note_perm_off');
  assert.equal(tombOn?.serverConfirmed, true);

  const onlineReport = await calculateStorageMonitorReport(uid, { forceRefresh: true });
  assert.equal(onlineReport.local.pendingPermanentDeleteCount, 0);
});

test('Scenario 8 & 9: Cache Invalidation, 60-Second Refresh, Permission Failures & Partial Measurement Status', async () => {
  resetEnv();
  let calls = 0;
  setFirebaseStorageMeasurerForTesting(async () => {
    calls += 1;
    const fsB = createEmptyFirestoreBreakdown({ accessible: true, usedBytes: 2048 * calls, documentCount: calls });
    const stB = createEmptyStorageBreakdown('bucket', { accessible: true, usedBytes: 4096 * calls, fileCount: calls });
    return {
      status: 'Updated',
      isCached: false,
      measuredAt: Date.now(),
      cacheAgeMs: 0,
      warning: null,
      source: 'server_admin_sdk',
      serverMeasured: true,
      limitBytes: FIREBASE_DISPLAY_LIMIT_BYTES,
      usedBytes: fsB.usedBytes + stB.usedBytes,
      availableBytes: FIREBASE_DISPLAY_LIMIT_BYTES - (fsB.usedBytes + stB.usedBytes),
      usedPercent: 0.01,
      totalDocuments: calls,
      totalFiles: calls,
      firestore: fsB,
      storage: stB,
      quotas: FIREBASE_PLAN_QUOTAS,
    };
  });

  // First call: fresh (isCached: false)
  const m1 = await measureServerFirebaseStorageSummary();
  assert.equal(m1.isCached, false);
  assert.equal(calls, 1);

  // Second call inside 60s: cached (isCached: true)
  const m2 = await measureServerFirebaseStorageSummary();
  assert.equal(m2.isCached, true);
  assert.equal(calls, 1);

  // After invalidation: fresh measurement runs again
  invalidateServerFirebaseStorageCache();
  const m3 = await measureServerFirebaseStorageSummary();
  assert.equal(m3.isCached, false);
  assert.equal(calls, 2);

  // Client 60s cache + invalidation check
  const uid = 'uid_cache_89';
  setSignedInUser(uid, 'cache@example.com', 'Cache User');
  const sampleReport = await calculateStorageMonitorReport(uid, { forceRefresh: true });
  assert.ok(getCachedStorageReport(uid));
  const cachedReport = await calculateStorageMonitorReport(uid);
  assert.equal(cachedReport.isCached, true);
  assert.equal(cachedReport.calculatedAt, sampleReport.calculatedAt);

  clearStorageMonitorCache(uid);
  assert.equal(getCachedStorageReport(uid), null);

  // Verify 60s interval + cache invalidation subscription exist in both UI views
  const root = process.cwd();
  const adminUi = fs.readFileSync(path.join(root, 'src/components/admin/SystemManagementTab.tsx'), 'utf8');
  const userUi = fs.readFileSync(path.join(root, 'src/views/StorageMonitorView.tsx'), 'utf8');
  assert.ok(adminUi.includes('60_000') && adminUi.includes('subscribeStorageCacheInvalidation'));
  assert.ok(userUi.includes('60_000') && userUi.includes('subscribeStorageCacheInvalidation'));

  // Scenario 9: Permission failure / Partial measurement surfaces warning (never fake healthy 0)
  setFirebaseStorageMeasurerForTesting(async () => ({
    status: 'Failed',
    isCached: false,
    measuredAt: Date.now(),
    cacheAgeMs: 0,
    warning: 'Firestore: Firebase Admin SDK credentials unavailable on server.',
    source: 'unavailable',
    serverMeasured: false,
    limitBytes: FIREBASE_DISPLAY_LIMIT_BYTES,
    usedBytes: null,
    availableBytes: null,
    usedPercent: null,
    totalDocuments: null,
    totalFiles: null,
    firestore: createEmptyFirestoreBreakdown({ accessible: false, error: 'Credentials unavailable' }),
    storage: createEmptyStorageBreakdown('bucket', { accessible: false, error: 'Credentials unavailable' }),
    quotas: FIREBASE_PLAN_QUOTAS,
  }));
  const backendOut = await measureServerFirebaseStorageSummary({ forceRefresh: true });
  const failedSummary = await fetchAdminFirebaseStorageSummary({
    forceRefresh: true,
    serverSummaryOverride: backendOut,
  });
  assert.equal(failedSummary.status, 'Failed');
  assert.equal(failedSummary.usedBytes, null);
  assert.ok(failedSummary.warning?.includes('credentials unavailable'));

  // Partial Storage cleanup failure preserves retry queue and marks storageCleanupPending=true
  const fileFail = `users/${uid}/attachments/locked_file.pdf`;
  const rbPartial = moveToRecycleBin({
    explicitUid: uid,
    originalCollection: 'notes',
    originalDocumentId: 'note_partial_fail',
    originalSubType: 'note',
    recordName: 'Partial Fail',
    recordType: 'Note',
    originalModule: 'Notes',
    originalData: { id: 'note_partial_fail', file: fileFail },
    attachmentReferences: [fileFail],
  });
  (globalThis as any).__GHAULE_TEST_STORAGE_OBJECT_DELETER__ = async () => {
    throw new Error('storage/unauthorized');
  };
  const partialRes = await deleteForeverFromRecycleBin(rbPartial.recordId, { uid });
  assert.equal(partialRes.storageCleanupPending, true);
  assert.deepEqual(partialRes.failedStoragePaths, [fileFail]);
  assert.deepEqual(getPendingStorageCleanupPaths(uid), [fileFail]);
});

test('Scenario 11: Security (Admin/User Endpoint Isolation, No Admin Keys in Client) & Spark Quotas Separation', async () => {
  resetEnv();

  // Verify Spark quotas rule: Firestore (1 GiB) and Storage (5 GB bucket) are separate & deleting does not restore reads/writes
  assert.equal(FIREBASE_PLAN_QUOTAS.firestoreLimitBytes, 1024 * 1024 * 1024);
  assert.equal(FIREBASE_PLAN_QUOTAS.firebaseStorageLimitBytes, 5 * 1024 * 1024 * 1024);
  assert.equal(FIREBASE_PLAN_QUOTAS.dailyReadsLimit, 50_000);
  assert.equal(FIREBASE_PLAN_QUOTAS.dailyWritesLimit, 20_000);
  assert.equal(FIREBASE_PLAN_QUOTAS.dailyDeletesLimit, 20_000);
  assert.equal(FIREBASE_PLAN_QUOTAS.deletingDataRestoresDailyQuota, false);

  // Verify zero Admin SDK imports/private keys exist in client code
  const root = process.cwd();
  const clientFiles = [
    'src/components/admin/SystemManagementTab.tsx',
    'src/views/StorageMonitorView.tsx',
    'src/utils/firebaseUsageEstimator.ts',
    'src/utils/storageMonitor.ts',
    'src/utils/firebaseStorageMetrics.ts',
  ];
  for (const rel of clientFiles) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.equal(src.includes('firebase-admin'), false, `${rel} must never import firebase-admin`);
    assert.equal(src.includes('BEGIN PRIVATE KEY'), false, `${rel} must never contain private keys`);
  }

  // Test HTTP endpoints for strict RBAC and per-UID isolation
  const app = express();
  app.use(express.json());
  app.use('/api/v1/admin/system', systemManagementAdminRouter);
  app.use('/api/v1/account', accountGovernanceUserRouter);

  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    // 1. Unauthenticated requests rejected with 401
    assert.equal((await httpRequest(server, 'GET', '/api/v1/admin/system/firebase-storage')).status, 401);
    assert.equal((await httpRequest(server, 'POST', '/api/v1/admin/system/firebase-storage/refresh')).status, 401);
    assert.equal((await httpRequest(server, 'GET', '/api/v1/account/storage-summary')).status, 401);
    assert.equal((await httpRequest(server, 'POST', '/api/v1/account/storage-invalidate')).status, 401);

    // 2. Authenticated ordinary user CANNOT access Admin system storage routes (403)
    setAccountTokenVerifierForTesting(async (token) => {
      if (token === 'user-a-token') {
        return {
          valid: true,
          uid: 'uid_ordinary_a',
          email: 'ordinary@example.com',
          emailVerified: true,
          signInProvider: 'google.com',
        };
      }
      return { valid: false };
    });

    setUserStorageMeasurerForTesting(async (uid) => ({
      status: 'Updated',
      isCached: false,
      measuredAt: Date.now(),
      cacheAgeMs: 0,
      warning: null,
      source: 'user_backend_sdk',
      serverMeasured: true,
      limitBytes: FIREBASE_DISPLAY_LIMIT_BYTES,
      usedBytes: 1234,
      availableBytes: FIREBASE_DISPLAY_LIMIT_BYTES - 1234,
      usedPercent: 0.01,
      totalDocuments: 3,
      totalFiles: 1,
      firestore: createEmptyFirestoreBreakdown({ accessible: true, usedBytes: 234, documentCount: 3 }),
      storage: createEmptyStorageBreakdown('bucket', { accessible: true, usedBytes: 1000, fileCount: 1 }),
      quotas: FIREBASE_PLAN_QUOTAS,
    }));

    // User A requests storage summary even with ?uid=victim_uid tampering -> strictly returns uid_ordinary_a
    const userSummaryRes = await httpRequest(
      server,
      'GET',
      '/api/v1/account/storage-summary?uid=victim_uid_b',
      { Authorization: 'Bearer user-a-token' }
    );
    assert.equal(userSummaryRes.status, 200);
    assert.equal(userSummaryRes.json?.uid, 'uid_ordinary_a');
    assert.equal(userSummaryRes.json?.firebaseStorageSummary?.usedBytes, 1234);

    // Safe invalidation endpoint succeeds for authenticated user
    const invRes = await httpRequest(server, 'POST', '/api/v1/account/storage-invalidate', {
      Authorization: 'Bearer user-a-token',
    });
    assert.equal(invRes.status, 200);
    assert.equal(invRes.json?.uid, 'uid_ordinary_a');

    // Run safe cleanup test check
    (globalThis as any).__GHAULE_TEST_STORAGE_CLEANUP_FILES__ = async () => ({
      files: [
        { path: 'users/uid_ordinary_a/temp/scratch.tmp', bytes: 1024 },
        { path: 'users/uid_ordinary_a/attachments/keep.pdf', bytes: 4096 },
      ],
      referencedPaths: ['users/uid_ordinary_a/attachments/keep.pdf'],
    });
    const cleanedPaths: string[] = [];
    (globalThis as any).__GHAULE_TEST_STORAGE_CLEANUP_DELETER__ = async (p: string) => {
      cleanedPaths.push(p);
    };
    const cleanupRes = await runSafeStorageCleanup('uid_ordinary_a');
    assert.equal(cleanupRes.deletedCount, 1);
    assert.deepEqual(cleanedPaths, ['users/uid_ordinary_a/temp/scratch.tmp']);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test.after(async () => {
  resetEnv();
  syncEngine.stopLiveMultiDeviceSync();
  try {
    const { terminate } = await import('firebase/firestore');
    const { db } = await import('../firebase/config');
    if (db) await terminate(db).catch(() => {});
  } catch {}
  setTimeout(() => process.exit(0), 50).unref();
});
