/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — 3-ACCOUNT SECURITY & COMPLETE USER-WISE DELETION VERIFICATION SUITE
 *
 * Verifies:
 *   1. Strict Firebase Auth UID ownership (never trusts client-supplied UID; rejects cross-UID & unauthenticated calls).
 *   2. Paginated, resumable, and idempotent server deletion via `executeServerAccountDataWipe`.
 *   3. Independent verification of Firestore = 0, Firebase Storage (canonical + legacy) = 0,
 *      Backup Invalidation, Device Revocation, and Final Verification before completion.
 *   4. Zero Dashboard displays real calculated 0s across all 7 counters (no fake counters).
 *   5. Old backups of User A cannot restore deleted data (client & server guards).
 *   6. Old devices & stale sync queues of User A cannot upload stale data (client & server guards).
 *   7. User B and User C Firestore, Storage, Local DB, Backups & Devices remain 100% untouched
 *      and both User B and User C continue using GAULE Calculator normally.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { webcrypto } from 'node:crypto';

if (!(globalThis as any).crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', {
    value: webcrypto,
    configurable: true,
  });
}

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

Object.defineProperty(globalThis, 'localStorage', { value: memLocal, configurable: true });
Object.defineProperty(globalThis, 'sessionStorage', { value: memSession, configurable: true });
Object.defineProperty(globalThis, 'window', {
  value: {
    localStorage: memLocal,
    sessionStorage: memSession,
    atob: (s: string) => Buffer.from(s, 'base64').toString('binary'),
    btoa: (s: string) => Buffer.from(s, 'binary').toString('base64'),
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
    location: { origin: 'http://localhost:3000', hostname: 'localhost', href: 'http://localhost:3000/' },
  },
  configurable: true,
});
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
    value: { onLine: online, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) SecurityTest/3.0' },
    writable: true,
    configurable: true,
  });
}

setOnline(true);

const { offlineRoomDb } = await import('../utils/offlineRoomDb');
const { syncEngine } = await import('../firebase/syncEngine');
const { cloudBackupManager } = await import('../utils/cloudBackupManager');
const { executeDeleteAllMyData } = await import('../utils/accountDataDeletion');
const { calculateStorageMonitorReport } = await import('../utils/storageMonitor');
const { userDriveCrypto } = await import('../security/userDriveCrypto');
const {
  saveScannedDocument,
  listScannedDocuments,
} = await import('../utils/docScannerStorage');
const {
  executeServerAccountDataWipe,
  buildUserStorageVerifySubprefixes,
  WipePermissionError,
} = await import('../../functions/src/accountWipeEngine');
const {
  evaluateSyncWriteGuard,
  evaluateBackupValidationGuard,
} = await import('../../functions/src/validation');

import type { WipeBackendAdapter, MinimalDeletionTombstone } from '../../functions/src/accountWipeEngine';

interface MockCloudWorld {
  now: number;
  userRootExists: Set<string>;
  // uid -> subcollection -> docId -> data
  userSubcols: Map<string, Map<string, Map<string, Record<string, any>>>>;
  // rootCol -> docId -> data (e.g. shared_hisab, direct_ad_requests, account_governance)
  topLevelOwned: Map<string, Map<string, Record<string, any>>>;
  // parentCol -> uid -> subdocId -> data (backupValidation, permanentDeletionRegistry)
  uidSubTrees: Map<string, Map<string, Map<string, Record<string, any>>>>;
  // uid -> deviceId -> data
  deviceAuthorizations: Map<string, Map<string, Record<string, any>>>;
  requestStates: Map<string, Record<string, any>>;
  tombstones: Map<string, MinimalDeletionTombstone>;
  writeLocks: Map<string, Record<string, any>>;
  notifications: Array<{ id: string; targetUid?: string; uid?: string; title: string }>;
  dailyActiveUsers: Map<string, Set<string>>;
  // objectPath -> { ownerUid, bytes }
  storage: Map<string, { ownerUid: string; bytes: number }>;
  failOnceOnStoragePrefix?: string;
}

function createMockWorld(): MockCloudWorld {
  return {
    now: 1_750_000_000_000,
    userRootExists: new Set(),
    userSubcols: new Map(),
    topLevelOwned: new Map([
      ['shared_hisab', new Map()],
      ['direct_ad_requests', new Map()],
      ['account_governance', new Map()],
    ]),
    uidSubTrees: new Map([
      ['backupValidation', new Map()],
      ['permanentDeletionRegistry', new Map()],
    ]),
    deviceAuthorizations: new Map(),
    requestStates: new Map(),
    tombstones: new Map(),
    writeLocks: new Map(),
    notifications: [],
    dailyActiveUsers: new Map(),
    storage: new Map(),
  };
}

function putUserDoc(
  world: MockCloudWorld,
  uid: string,
  subcol: string,
  docId: string,
  data: Record<string, any>
) {
  world.userRootExists.add(uid);
  if (!world.userSubcols.has(uid)) world.userSubcols.set(uid, new Map());
  const subMap = world.userSubcols.get(uid)!;
  if (!subMap.has(subcol)) subMap.set(subcol, new Map());
  subMap.get(subcol)!.set(docId, { ...data, ownerUid: uid });
}

function putUidSubTreeDoc(
  world: MockCloudWorld,
  rootCol: string,
  uid: string,
  docId: string,
  data: Record<string, any>
) {
  const colMap = world.uidSubTrees.get(rootCol)!;
  if (!colMap.has(uid)) colMap.set(uid, new Map());
  colMap.get(uid)!.set(docId, { ...data, ownerUid: uid });
}

function putDeviceAuth(
  world: MockCloudWorld,
  uid: string,
  deviceId: string,
  registeredAt: number,
  delGen = 0
) {
  if (!world.deviceAuthorizations.has(uid)) world.deviceAuthorizations.set(uid, new Map());
  world.deviceAuthorizations.get(uid)!.set(deviceId, {
    deviceId,
    ownerUid: uid,
    registeredAt,
    authorized: true,
    deviceStatus: 'active',
    deletionGeneration: delGen,
  });
}

function countUserFirestoreDocs(world: MockCloudWorld, uid: string): number {
  let count = 0;
  const subMap = world.userSubcols.get(uid);
  if (subMap) {
    for (const docs of subMap.values()) count += docs.size;
  }
  for (const [rootCol, docs] of world.topLevelOwned.entries()) {
    if (rootCol === 'account_governance') {
      if (docs.has(uid)) count += 1;
      continue;
    }
    for (const doc of docs.values()) {
      if (doc.ownerUid === uid || doc.creatorUid === uid) count += 1;
    }
  }
  for (const tree of world.uidSubTrees.values()) {
    count += tree.get(uid)?.size || 0;
  }
  return count;
}

function countUserStorageFiles(world: MockCloudWorld, uid: string): number {
  const prefixes = buildUserStorageVerifySubprefixes(uid);
  let count = 0;
  for (const key of world.storage.keys()) {
    if (prefixes.some((p) => key.startsWith(p))) {
      count += 1;
    }
  }
  return count;
}

function buildAdapter(world: MockCloudWorld): WipeBackendAdapter {
  return {
    nowMs: () => ++world.now,
    getRequestState: async (uid) => world.requestStates.get(uid) ?? null,
    saveRequestState: async (uid, patch) => {
      const prev = world.requestStates.get(uid) ?? {};
      world.requestStates.set(uid, { ...prev, ...patch });
    },
    getTombstone: async (uid) => world.tombstones.get(uid) ?? null,
    saveTombstone: async (uid, data) => {
      world.tombstones.set(uid, { ...data });
    },
    getSyncMetadataGen: async (uid) => {
      const meta = world.userSubcols.get(uid)?.get('syncMetadata')?.get('summary');
      return Number(meta?.deletionGeneration || 0);
    },
    setWriteLock: async (uid, payload) => {
      world.writeLocks.set(uid, { ...payload });
    },
    listUserSubcollections: async (uid) => {
      return Array.from(world.userSubcols.get(uid)?.keys() || []);
    },
    deleteSubcollectionPage: async (uid, subcol, pageSize) => {
      const docs = world.userSubcols.get(uid)?.get(subcol);
      if (!docs || docs.size === 0) return { deletedCount: 0, hasMore: false };
      const keys = Array.from(docs.keys()).slice(0, pageSize);
      for (const k of keys) docs.delete(k);
      return { deletedCount: keys.length, hasMore: docs.size > 0 };
    },
    deleteUserRootDoc: async (uid) => {
      world.userRootExists.delete(uid);
    },
    deleteQueryOwnedDocsPage: async (collectionName, uid, pageSize) => {
      const col = world.topLevelOwned.get(collectionName);
      if (!col) return { deletedCount: 0, hasMore: false };
      const matching = Array.from(col.entries())
        .filter(([, d]) => d.ownerUid === uid || d.creatorUid === uid)
        .map(([k]) => k);
      const batch = matching.slice(0, pageSize);
      for (const k of batch) col.delete(k);
      return { deletedCount: batch.length, hasMore: matching.length > batch.length };
    },
    deleteNotificationsForUid: async (uid, pageSize) => {
      let deleted = 0;
      const kept: typeof world.notifications = [];
      for (const n of world.notifications) {
        if (deleted < pageSize && (n.targetUid === uid || n.uid === uid)) {
          deleted += 1;
        } else {
          kept.push(n);
        }
      }
      world.notifications = kept;
      const hasMore = world.notifications.some((n) => n.targetUid === uid || n.uid === uid);
      return { deletedCount: deleted, hasMore };
    },
    deleteDailyActiveUserEntriesForUid: async (uid, pageSize) => {
      let deleted = 0;
      let hasMore = false;
      for (const daySet of world.dailyActiveUsers.values()) {
        if (daySet.has(uid)) {
          if (deleted < pageSize) {
            daySet.delete(uid);
            deleted += 1;
          } else {
            hasMore = true;
          }
        }
      }
      return { deletedCount: deleted, hasMore };
    },
    deleteUidSubcollectionTreePage: async (rootCol, uid, _subcol, pageSize) => {
      const tree = world.uidSubTrees.get(rootCol)?.get(uid);
      if (!tree || tree.size === 0) return { deletedCount: 0, hasMore: false };
      const keys = Array.from(tree.keys()).slice(0, pageSize);
      for (const k of keys) tree.delete(k);
      return { deletedCount: keys.length, hasMore: tree.size > 0 };
    },
    deleteDocIfExists: async (collectionName, docId) => {
      if (collectionName === 'account_governance') {
        return world.topLevelOwned.get('account_governance')?.delete(docId) ?? false;
      }
      if (world.uidSubTrees.has(collectionName)) {
        return world.uidSubTrees.get(collectionName)!.delete(docId);
      }
      return false;
    },
    revokeAllPreDeletionDevices: async (uid, params) => {
      const devs = world.deviceAuthorizations.get(uid);
      if (!devs) return { revokedCount: 0 };
      let revoked = 0;
      for (const [id, d] of devs.entries()) {
        if (Number(d.registeredAt || 0) <= params.cutoffMs) {
          devs.set(id, {
            ...d,
            authorized: false,
            deviceStatus: 'revoked',
            revokedAt: params.cutoffMs,
            revokedByRequestId: params.requestId,
            deletionGeneration: params.deletionGeneration,
          });
          revoked += 1;
        }
      }
      return { revokedCount: revoked };
    },
    deleteStoragePrefixPage: async (prefix, pageSize, pageToken) => {
      if (world.failOnceOnStoragePrefix && prefix === world.failOnceOnStoragePrefix) {
        world.failOnceOnStoragePrefix = undefined;
        throw new Error(`Simulated transient failure deleting Storage prefix ${prefix}`);
      }
      const allKeys = Array.from(world.storage.keys())
        .filter((k) => k.startsWith(prefix))
        .sort();
      const startIdx = pageToken ? Number(pageToken) : 0;
      const slice = allKeys.slice(startIdx, pageSize);
      for (const k of slice) world.storage.delete(k);
      const remaining = Array.from(world.storage.keys()).filter((k) => k.startsWith(prefix));
      return {
        deletedCount: slice.length,
        nextPageToken: remaining.length > 0 ? '0' : undefined,
      };
    },
    verifyUserFirestoreEmpty: async (uid) => {
      const count = countUserFirestoreDocs(world, uid);
      return { empty: count === 0, remainingPaths: count === 0 ? [] : [`users/${uid}`] };
    },
    verifyUserStorageEmpty: async (uid, prefixes) => {
      const remaining: string[] = [];
      for (const k of world.storage.keys()) {
        if (prefixes.some((p) => k.startsWith(p))) remaining.push(k);
      }
      return { empty: remaining.length === 0, remainingFiles: remaining };
    },
    verifyBackupInvalidation: async (uid, expectedGen, cutoffMs) => {
      const tomb = world.tombstones.get(uid);
      const bakTree = world.uidSubTrees.get('backupValidation')?.get(uid);
      const bakSub = world.userSubcols.get(uid)?.get('backups');
      return Boolean(
        tomb &&
          tomb.deletionGeneration >= expectedGen &&
          tomb.backupInvalidatedBeforeAt >= cutoffMs &&
          (!bakTree || bakTree.size === 0) &&
          (!bakSub || bakSub.size === 0)
      );
    },
    verifyPreDeletionDevicesRevoked: async (uid, cutoffMs) => {
      const devs = world.deviceAuthorizations.get(uid);
      if (!devs) return true;
      for (const d of devs.values()) {
        if (
          Number(d.registeredAt || 0) <= cutoffMs &&
          (d.authorized !== false || d.deviceStatus !== 'revoked')
        ) {
          return false;
        }
      }
      return true;
    },
    deleteTemporaryCloudControlDocs: async (uid) => {
      world.deviceAuthorizations.delete(uid);
      world.tombstones.delete(uid);
      world.writeLocks.delete(uid);
      world.requestStates.delete(uid);
      world.uidSubTrees.get('backupValidation')?.delete(uid);
      world.uidSubTrees.get('permanentDeletionRegistry')?.delete(uid);
    },
    verifyZeroCloudMarkers: async (uid) => {
      const remaining: string[] = [];
      if (world.tombstones.has(uid)) remaining.push(`deletionTombstones/${uid}`);
      if (world.writeLocks.has(uid)) remaining.push(`writeLocks/${uid}`);
      if (world.requestStates.has(uid)) remaining.push(`accountDeletionRequests/${uid}`);
      if ((world.deviceAuthorizations.get(uid)?.size || 0) > 0) {
        remaining.push(`deviceAuthorizations/${uid}`);
      }
      if (world.notifications.some((n) => n.targetUid === uid || n.uid === uid)) {
        remaining.push(`user_notifications/${uid}`);
      }
      for (const [day, uidSet] of world.dailyActiveUsers.entries()) {
        if (uidSet.has(uid)) remaining.push(`daily_active_users/${day}/users/${uid}`);
      }
      return { empty: remaining.length === 0, remainingMarkers: remaining };
    },
  };
}

function seedThreeAccounts(world: MockCloudWorld, uids: readonly [string, string, string]) {
  for (const uid of uids) {
    // 18 notes (> 1 page when pageSize=10) to exercise paginated Firestore purge
    for (let i = 1; i <= 18; i += 1) {
      putUserDoc(world, uid, 'notes', `note_${i}`, {
        id: `note_${i}`,
        title: `${uid} Note ${i}`,
        updatedAt: world.now - 10_000 + i,
      });
    }
    putUserDoc(world, uid, 'khata', 'khata_1', { id: 'khata_1', party: `${uid} Party`, balance: 5000 });
    putUserDoc(world, uid, 'invoices', 'inv_1', { id: 'inv_1', total: 1200 });
    putUserDoc(world, uid, 'versionHistory', 'vh_1', { id: 'vh_1', recordId: 'note_1', version: 1 });
    putUserDoc(world, uid, 'recycleBin', 'rb_1', { id: 'rb_1', name: 'Deleted Bill' });
    putUserDoc(world, uid, 'backups', 'bak_1', { id: 'bak_1', checksum: 'a'.repeat(64) });
    putUserDoc(world, uid, 'syncMetadata', 'summary', { deletionGeneration: 0, schemaVersion: 3 });
    putUserDoc(world, uid, 'devices', `dev_${uid}_old`, {
      deviceId: `dev_${uid}_old`,
      authorized: true,
      registeredAt: world.now - 50_000,
    });

    world.topLevelOwned.get('shared_hisab')!.set(`sh_${uid}`, {
      id: `sh_${uid}`,
      ownerUid: uid,
      creatorUid: uid,
    });
    world.topLevelOwned.get('direct_ad_requests')!.set(`ad_${uid}`, {
      id: `ad_${uid}`,
      ownerUid: uid,
    });
    world.topLevelOwned.get('account_governance')!.set(uid, {
      uid,
      ownerUid: uid,
      accountStatus: 'active',
    });

    putUidSubTreeDoc(world, 'backupValidation', uid, 'bak_1', { backupId: 'bak_1', ownerUid: uid });
    putUidSubTreeDoc(world, 'permanentDeletionRegistry', uid, 'tomb_old', { recordId: 'old_r1', ownerUid: uid });
    putDeviceAuth(world, uid, `dev_${uid}_old`, world.now - 50_000, 0);
    world.notifications.push({ id: `notif_${uid}`, targetUid: uid, uid, title: 'Sync Reminder' });
    if (!world.dailyActiveUsers.has('2026-12-24')) {
      world.dailyActiveUsers.set('2026-12-24', new Set());
    }
    world.dailyActiveUsers.get('2026-12-24')!.add(uid);

    // Canonical + legacy Firebase Storage paths
    const paths = [
      `users/${uid}/attachments/notes/note_1/photo.genc`,
      `users/${uid}/invoices/inv_1/bill.pdf`,
      `users/${uid}/documents/id_card.jpg`,
      `users/${uid}/backups/bak_1.json.enc`,
      `users/${uid}/temporary/draft_scan.tmp`,
      `backups/${uid}/legacy_bak.enc`,
      `attachments/${uid}/legacy_img.jpg`,
      `invoices/${uid}/legacy_inv.pdf`,
      `documents/${uid}/legacy_doc.pdf`,
      `temporary/${uid}/legacy_tmp.bin`,
    ];
    for (const p of paths) {
      world.storage.set(p, { ownerUid: uid, bytes: 1024 });
    }
  }
}

test('Security Test: 3-Account UID Isolation, Server Wipe, Resume/Idempotency, Backup & Device Blocking, Zero Dashboard, and B/C Continuity', async () => {
  memLocal.clear();
  memSession.clear();
  offlineRoomDb.clearUidMemoryCache();
  setOnline(true);

  const uidA = 'uid_sec_test_user_a';
  const uidB = 'uid_sec_test_user_b';
  const uidC = 'uid_sec_test_user_c';
  const world = createMockWorld();
  seedThreeAccounts(world, [uidA, uidB, uidC]);
  const adapter = buildAdapter(world);

  // Local data + encrypted backups + Milk v2 + Document Scanner docs for A, B, C
  const backupPayloads = new Map<string, string>();
  for (const uid of [uidA, uidB, uidC]) {
    await userDriveCrypto.purgeUserVault(uid);
    offlineRoomDb.upsertLocalPending({
      ownerUid: uid,
      module: 'notes',
      recordId: `${uid}_local_note_1`,
      collectionPath: `users/${uid}/notes/${uid}_local_note_1`,
      action: 'set',
      payload: {
        id: `${uid}_local_note_1`,
        title: `Secret Note for ${uid}`,
        updatedAt: world.now - 5_000,
      },
      updatedAt: world.now - 5_000,
    });
    memLocal.setItem(`ghaule_temp_${uid}_preview`, 'cached_temp_preview');
    memLocal.setItem(
      `ghaule_milk_customers_v2_${uid}`,
      JSON.stringify([{ id: `mc_${uid}`, name: `Dairy Customer ${uid}` }])
    );
    await saveScannedDocument({
      name: `Scan Doc ${uid}`,
      category: 'Receipt',
      format: 'png',
      blob: new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }),
      pageCount: 1,
      width: 100,
      height: 100,
      ownerScope: `uid_${uid}`,
    });
    const exp = await cloudBackupManager.exportEncryptedPendingBackup(uid);
    backupPayloads.set(uid, exp.payloadJson);
  }

  // Record exact baseline counts for B & C before any action on A
  const baselineB = {
    firestoreDocs: countUserFirestoreDocs(world, uidB),
    storageFiles: countUserStorageFiles(world, uidB),
    localTotal: offlineRoomDb.getCounts(uidB).total,
  };
  const baselineC = {
    firestoreDocs: countUserFirestoreDocs(world, uidC),
    storageFiles: countUserStorageFiles(world, uidC),
    localTotal: offlineRoomDb.getCounts(uidC).total,
  };
  assert.ok(baselineB.firestoreDocs >= 25 && baselineB.storageFiles === 10);
  assert.ok(baselineC.firestoreDocs >= 25 && baselineC.storageFiles === 10);

  // 1. Auth & Cross-UID rejection on server Cloud Function engine
  await assert.rejects(
    () => executeServerAccountDataWipe(adapter, { authUid: '', bodyUid: uidB, requestId: 'req_unauth' }),
    (err: any) => err instanceof WipePermissionError && err.code === 'unauthenticated'
  );
  await assert.rejects(
    () => executeServerAccountDataWipe(adapter, { authUid: uidA, bodyUid: uidB, requestId: 'req_cross' }),
    (err: any) => err instanceof WipePermissionError && err.code === 'permission-denied'
  );
  // B & C untouched after rejected attempts
  assert.equal(countUserFirestoreDocs(world, uidB), baselineB.firestoreDocs);
  assert.equal(countUserStorageFiles(world, uidB), baselineB.storageFiles);

  // 2. Resumable & Idempotent Deletion: simulate failure mid-storage purge, then resume with same requestId
  world.failOnceOnStoragePrefix = `attachments/${uidA}/`;
  const reqIdA = 'acct_del_user_a_resumable_1';
  await assert.rejects(
    () =>
      executeServerAccountDataWipe(adapter, {
        authUid: uidA,
        bodyUid: uidA,
        requestId: reqIdA,
        pageSize: 10,
      }),
    /Simulated transient failure/i
  );
  assert.equal(world.requestStates.get(uidA)?.status, 'Partial Failure');

  // Wire full client <-> server integration for executeDeleteAllMyData on User A
  (globalThis as any).__GHAULE_TEST_AUTH_UID__ = uidA;
  syncEngine.setFirestoreTransportForTesting({
    writeRecord: async (targetUid, mod, recId, env) => {
      const tomb = world.tombstones.get(targetUid);
      const guard = evaluateSyncWriteGuard({
        writeLocked: Boolean(world.writeLocks.get(targetUid)?.locked),
        clientDeletionGeneration: Number(env?.deletionGeneration ?? 0),
        recordUpdatedAt: Number(env?.updatedAt ?? 0),
        operationType: String(env?.operationType || 'UPDATE'),
        tombstone: tomb,
        syncMetaGeneration: tomb?.deletionGeneration || 0,
      });
      if (!guard.allowed) {
        throw new Error(guard.error || 'Sync rejected');
      }
      putUserDoc(world, targetUid, mod, recId, env);
    },
    listModuleRecords: async (targetUid, mod) => {
      return Array.from(world.userSubcols.get(targetUid)?.get(mod)?.values() || []);
    },
    deleteRecord: async (targetUid, mod, recId) => {
      world.userSubcols.get(targetUid)?.get(mod)?.delete(recId);
    },
    deleteUserRoot: async (targetUid) => {
      world.userSubcols.delete(targetUid);
      world.userRootExists.delete(targetUid);
    },
  });

  (globalThis as any).__GHAULE_TEST_STORAGE_VERIFIER__ = async (targetUid: string) => {
    return countUserStorageFiles(world, targetUid) === 0;
  };

  (globalThis as any).__GHAULE_TEST_ACCOUNT_DELETION_FN__ = async (targetUid: string, _reqId: string) => {
    // Use same reqIdA to prove resumability + completion via client pipeline
    const serverRes = await executeServerAccountDataWipe(adapter, {
      authUid: targetUid,
      bodyUid: targetUid,
      requestId: reqIdA,
      pageSize: 10,
    });
    return {
      ok: serverRes.ok,
      cloudDeletedCount: serverRes.cloudDeletedCount,
      storageDeletedCount: serverRes.storageDeletedCount,
      backupsDeletedCount: serverRes.backupsDeletedCount,
      devicesRevokedCount: serverRes.devicesRevokedCount,
      deletionGeneration: serverRes.deletionGeneration,
      deletedBeforeAt: serverRes.deletedBeforeAt,
      minDeviceRegisteredAfterAt: serverRes.deletedBeforeAt,
      backupInvalidatedBeforeAt: serverRes.deletedBeforeAt,
      verifiedCloudZero: serverRes.verifiedCloudZero,
      verifiedStorageZero: serverRes.verifiedStorageZero,
      stages: serverRes.stages,
    };
  };

  const clientWipeRes = await executeDeleteAllMyData({
    uid: uidA,
    email: 'usera@example.com',
    confirmationText: 'DELETE',
  });

  assert.equal(clientWipeRes.ok, true);
  assert.equal(clientWipeRes.state, 'Completed');
  assert.equal(clientWipeRes.request.stages?.localDeletion, 'completed');
  assert.equal(clientWipeRes.request.stages?.firestoreDeletion, 'completed');
  assert.equal(clientWipeRes.request.stages?.storageDeletion, 'completed');
  assert.equal(clientWipeRes.request.stages?.backupInvalidation, 'completed');
  assert.equal(clientWipeRes.request.stages?.deviceRevocation, 'completed');
  assert.equal(clientWipeRes.request.stages?.finalVerification, 'completed');

  // Verify clean zero-residual re-execution with same requestIdA
  const replayRes = await executeServerAccountDataWipe(adapter, {
    authUid: uidA,
    bodyUid: uidA,
    requestId: reqIdA,
    pageSize: 10,
  });
  assert.equal(replayRes.ok, true);
  assert.equal(replayRes.verifiedCloudZero, true);
  assert.equal(replayRes.verifiedStorageZero, true);
  assert.equal(replayRes.verifiedZeroCloudMarkers, true);
  assert.equal(replayRes.cloudDeletedCount, 0);
  assert.equal(replayRes.storageDeletedCount, 0);

  // 3. Assert User A Firestore & Storage = 0 AND ZERO Cloud Deletion Markers remain in Firebase
  assert.equal(countUserFirestoreDocs(world, uidA), 0, 'User A Firestore records must equal 0');
  assert.equal(countUserStorageFiles(world, uidA), 0, 'User A Storage objects (canonical + legacy) must equal 0');
  assert.equal(memLocal.getItem(`ghaule_temp_${uidA}_preview`), null, 'User A temp files must be deleted');
  assert.equal(memLocal.getItem(`ghaule_milk_customers_v2_${uidA}`), null, 'User A Milk v2 keys must be deleted');
  assert.equal((await listScannedDocuments(`uid_${uidA}`)).length, 0, 'User A Document Scanner docs must be purged');

  assert.equal(world.tombstones.has(uidA), false, 'Step 12 must leave ZERO deletionTombstones for User A');
  assert.equal(world.writeLocks.has(uidA), false, 'Step 12 must leave ZERO writeLocks for User A');
  assert.equal(world.requestStates.has(uidA), false, 'Step 12 must leave ZERO accountDeletionRequests for User A');
  assert.equal(world.deviceAuthorizations.has(uidA), false, 'Step 12 must leave ZERO deviceAuthorizations for User A');
  assert.equal(
    world.notifications.some((n) => n.targetUid === uidA || n.uid === uidA),
    false,
    'Step 12 must leave ZERO UID-targeted notifications for User A'
  );
  assert.equal(
    world.dailyActiveUsers.get('2026-12-24')?.has(uidA) ?? false,
    false,
    'Step 12 must remove User A from daily_active_users'
  );

  // 4. Assert Zero Dashboard displays real calculated 0s across all 7 counters
  const zeroSummary = syncEngine.getStatusSummary(uidA);
  const zeroDashboard = syncEngine.getDataManagerDashboardMetrics(uidA);
  const zeroStorage = await calculateStorageMonitorReport(uidA);
  assert.equal(zeroSummary.total, 0);
  assert.equal(zeroSummary.synced, 0);
  assert.equal(zeroSummary.pending, 0);
  assert.equal(zeroSummary.failed, 0);
  assert.equal(zeroSummary.permanentDeletePending, 0);
  assert.equal(zeroSummary.cloudAttachmentsCount, 0);
  assert.equal(zeroSummary.userOwnedBackupsCount, 0);
  assert.equal(zeroDashboard.totalLocalRecords, 0);
  assert.equal(zeroDashboard.totalCloudRecords, 0);
  assert.equal(zeroDashboard.pendingUploadsCount, 0);
  assert.equal(zeroDashboard.failedOperationsCount, 0);
  assert.equal(zeroDashboard.permanentDeletePendingCount, 0);
  assert.equal(zeroDashboard.cloudAttachmentsCount, 0);
  assert.equal(zeroDashboard.userOwnedBackupsCount, 0);
  assert.equal(zeroStorage.cloud.storageFileCount, 0);

  // 5. Assert User A old backups CANNOT restore old data (client watermark & server validation guards)
  await assert.rejects(
    () => cloudBackupManager.verifyAndImportEncryptedBackup(backupPayloads.get(uidA)!, uidA),
    /deleted|obsolete|invalidated|generation|cutoff/i
  );
  assert.equal(countUserFirestoreDocs(world, uidA), 0, 'User A Firestore remains 0 after rejected backup restore');
  assert.equal(offlineRoomDb.getCounts(uidA).total, 0, 'User A local DB remains 0 after rejected backup restore');

  const localCutoffA = offlineRoomDb.getDeletedBeforeAt(uidA);
  const localGenA = offlineRoomDb.getDeletionGeneration(uidA);
  assert.ok(localCutoffA > 0 && localGenA >= 1, 'Client local watermark protects wiped device against stale backups');

  const activeWipeTombstoneSnapshot = {
    uid: uidA,
    requestId: reqIdA,
    deletionGeneration: localGenA,
    deletedBeforeAt: localCutoffA,
    minDeviceRegisteredAfterAt: localCutoffA,
    backupInvalidatedBeforeAt: localCutoffA,
    status: 'Deletion in Progress',
  };
  const serverBackupGuard = evaluateBackupValidationGuard({
    backupDeletionGeneration: 0,
    backupTimestamp: localCutoffA - 5_000,
    tombstone: activeWipeTombstoneSnapshot,
    syncMetaGeneration: localGenA,
  });
  assert.equal(serverBackupGuard.allowed, false, 'Server backup validation rejects pre-deletion backup');

  // 6. Assert revoked devices & stale pre-deletion queued records cannot resurrect deleted data
  const staleDeviceGuard = evaluateSyncWriteGuard({
    writeLocked: false,
    deviceId: `dev_${uidA}_old`,
    clientDeletionGeneration: 0,
    recordUpdatedAt: localCutoffA - 5_000,
    operationType: 'UPDATE',
    tombstone: activeWipeTombstoneSnapshot,
    syncMetaGeneration: localGenA,
    deviceDoc: {
      exists: true,
      authorized: false,
      deviceStatus: 'revoked',
      registeredAt: localCutoffA - 50_000,
    },
  });
  assert.equal(staleDeviceGuard.allowed, false, 'Server write guard blocks revoked device & stale data');

  // Even if stale pre-deletion record appears in local Room queue on an offline device, client sync discards it without uploading
  offlineRoomDb.upsertLocalPending({
    ownerUid: uidA,
    module: 'notes',
    recordId: 'stale_resurrection_attempt',
    collectionPath: `users/${uidA}/notes/stale_resurrection_attempt`,
    action: 'set',
    payload: {
      id: 'stale_resurrection_attempt',
      title: 'Stale Old Device Record',
      updatedAt: localCutoffA - 10_000,
    },
    updatedAt: localCutoffA - 10_000,
  });
  await syncEngine.syncNow(uidA, { forceRetryFailed: true });
  assert.equal(countUserFirestoreDocs(world, uidA), 0, 'Stale offline record must NEVER resurrect in Firestore');
  assert.equal(offlineRoomDb.getCounts(uidA).total, 0, 'Stale queued record must be purged locally');

  // 7. Assert User B & User C remain 100% untouched (Firestore, Storage, Local DB, Milk v2, Scanner, Devices, DAU, Notifications)
  assert.equal(countUserFirestoreDocs(world, uidB), baselineB.firestoreDocs);
  assert.equal(countUserStorageFiles(world, uidB), baselineB.storageFiles);
  assert.equal(offlineRoomDb.getCounts(uidB).total, baselineB.localTotal);
  assert.equal(memLocal.getItem(`ghaule_temp_${uidB}_preview`), 'cached_temp_preview');
  assert.ok(memLocal.getItem(`ghaule_milk_customers_v2_${uidB}`)?.includes(uidB), 'User B Milk v2 data must survive User A deletion');
  assert.equal((await listScannedDocuments(`uid_${uidB}`)).length, 1, 'User B Document Scanner doc must survive User A deletion');
  assert.equal(world.deviceAuthorizations.get(uidB)?.get(`dev_${uidB}_old`)?.authorized, true);
  assert.equal(world.notifications.some((n) => n.targetUid === uidB), true);
  assert.equal(world.dailyActiveUsers.get('2026-12-24')?.has(uidB) ?? false, true);

  assert.equal(countUserFirestoreDocs(world, uidC), baselineC.firestoreDocs);
  assert.equal(countUserStorageFiles(world, uidC), baselineC.storageFiles);
  assert.equal(offlineRoomDb.getCounts(uidC).total, baselineC.localTotal);
  assert.equal(memLocal.getItem(`ghaule_temp_${uidC}_preview`), 'cached_temp_preview');
  assert.ok(memLocal.getItem(`ghaule_milk_customers_v2_${uidC}`)?.includes(uidC), 'User C Milk v2 data must survive User A deletion');
  assert.equal(world.deviceAuthorizations.get(uidC)?.get(`dev_${uidC}_old`)?.authorized, true);

  // User B creates, syncs, and backs up a brand new record normally
  (globalThis as any).__GHAULE_TEST_AUTH_UID__ = uidB;
  offlineRoomDb.upsertLocalPending({
    ownerUid: uidB,
    module: 'khata',
    recordId: 'khata_post_a_wipe_b',
    collectionPath: `users/${uidB}/khata/khata_post_a_wipe_b`,
    action: 'set',
    payload: { id: 'khata_post_a_wipe_b', party: 'Active Customer B', balance: 9999, updatedAt: world.now + 1000 },
    updatedAt: world.now + 1000,
  });
  await syncEngine.syncNow(uidB);
  assert.ok(world.userSubcols.get(uidB)?.get('khata')?.has('khata_post_a_wipe_b'), 'User B continues syncing normally');
  const backupBAfter = await cloudBackupManager.exportEncryptedPendingBackup(uidB);
  assert.ok(backupBAfter.roomRecordCount >= 2);
  const verifyB = await cloudBackupManager.verifyAndImportEncryptedBackup(backupBAfter.payloadJson, uidB);
  assert.equal(verifyB.success, true);

  // User C creates, syncs, and verifies a brand new record normally
  (globalThis as any).__GHAULE_TEST_AUTH_UID__ = uidC;
  offlineRoomDb.upsertLocalPending({
    ownerUid: uidC,
    module: 'invoices',
    recordId: 'inv_post_a_wipe_c',
    collectionPath: `users/${uidC}/invoices/inv_post_a_wipe_c`,
    action: 'set',
    payload: { id: 'inv_post_a_wipe_c', total: 4500, updatedAt: world.now + 2000 },
    updatedAt: world.now + 2000,
  });
  await syncEngine.syncNow(uidC);
  assert.ok(world.userSubcols.get(uidC)?.get('invoices')?.has('inv_post_a_wipe_c'), 'User C continues syncing normally');
  assert.equal(countUserFirestoreDocs(world, uidA), 0, 'User A remains strictly at 0 while B and C operate normally');

  // 8. UI Verification: Check all 6 Deletion Verification statuses and 7 Zero Dashboard labels exist in UI components
  const root = process.cwd();
  const panelSrc = fs.readFileSync(path.join(root, 'src/components/DeletionVerificationPanel.tsx'), 'utf8');
  for (const stageLabel of [
    'Local Database Deletion',
    'Firestore Deletion',
    'Firebase Storage Deletion',
    'Backup Invalidation',
    'Device Revocation',
    'Final Verification',
  ]) {
    assert.ok(panelSrc.includes(stageLabel), `DeletionVerificationPanel must display "${stageLabel}"`);
  }
  const dashSrc = fs.readFileSync(path.join(root, 'src/views/DataManagerDashboardView.tsx'), 'utf8');
  const syncModalSrc = fs.readFileSync(path.join(root, 'src/components/SyncStatusModal.tsx'), 'utf8');
  for (const zeroLabel of [
    'Total Records',
    'Synced Records',
    'Pending Records',
    'Failed Records',
    'Permanent Delete Pending',
    'Cloud Attachments',
    'User-Owned Backup Files',
  ]) {
    assert.ok(panelSrc.includes(zeroLabel), `Zero Dashboard panel must show "${zeroLabel}"`);
    assert.ok(dashSrc.includes(zeroLabel), `DataManagerDashboardView must show "${zeroLabel}"`);
    assert.ok(syncModalSrc.includes(zeroLabel), `SyncStatusModal must show "${zeroLabel}"`);
  }

  // Cleanup global hooks
  delete (globalThis as any).__GHAULE_TEST_ACCOUNT_DELETION_FN__;
  delete (globalThis as any).__GHAULE_TEST_STORAGE_VERIFIER__;
  delete (globalThis as any).__GHAULE_TEST_AUTH_UID__;
  syncEngine.setFirestoreTransportForTesting(null);
});

test.after(() => {
  setTimeout(() => {
    process.exit(process.exitCode ?? 0);
  }, 40);
});
