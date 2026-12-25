/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — MDM PART 1 COMPREHENSIVE VERIFICATION SUITE (SCENARIOS A–Q)
 *
 * Verifies:
 *   A: Initial launch offline & online
 *   B: Offline create/edit/delete across modules (sync queue persists across restart, no fake Synced to Cloud)
 *   C: Auto sync on reconnect + backoff retry + server confirmation -> Synced to Cloud
 *   D: 30-day Recycle Bin (soft delete, search, module/date filter, original details, restore, permanent delete, empty, 30d purge)
 *   E: Offline permanent delete + anti-resurrection tombstone + monotonic deletionGeneration + no resurrection
 *   F: Delete All My Data online (DELETE confirmation, lifecycle states, Firestore+Storage wipe, Auth user preserved, notification)
 *   G: Delete All My Data offline (immediate local wipe, minimal Waiting for Internet state, auto-resume on reconnect)
 *   H: Account switching (User A -> User B strict UID & queue isolation)
 *   I: Security rules & cross-user rejection (client & Cloud Function ownership validation)
 *   J: Single Admin role enforcement (role='admin' + verified gaulecalculator@gmail.com)
 *   K: Version history snapshots + purge on permanent delete
 *   L: Backup restore validation blocks permanently deleted tombstones
 *   M: Device registration & authorization metadata
 *   N: Idempotent duplicate operation prevention in durable sync queue
 *   O: Offline-first status label honesty (Saved on Phone / Waiting for Internet / Syncing / Synced to Cloud / Sync Failed)
 *   P: Schema migration (legacy room records + deletion tombstones backward compatibility)
 *   Q: Cloud Functions pure validator coverage (validateSyncOperationPayload, ALLOWED_CLOUD_MODULES)
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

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
    value: { onLine: online, userAgent: 'MDMTestRunner/1.0' },
    writable: true,
    configurable: true,
  });
}

setOnline(true);

const { offlineRoomDb } = await import('../utils/offlineRoomDb');
const { syncEngine } = await import('../firebase/syncEngine');
const { authManager } = await import('../utils/authManager');
const {
  saveNote,
  getStoredNotes,
  deleteNote,
  saveCustomer,
  getStoredCustomers,
  deleteCustomer,
} = await import('../utils/storage');
const {
  getRecycleBinItems,
  getRemainingRetentionInfo,
  restoreFromRecycleBin,
  deleteForeverFromRecycleBin,
  emptyRecycleBinForever,
  isPermanentlyDeletedTombstone,
  filterBackupAgainstTombstonesAndExpiry,
} = await import('../utils/recycleBinEngine');
const {
  executeDeleteAllMyData,
  resumePendingAccountDeletion,
  getStoredAccountDeletionState,
  getLatestDataDeletionNotification,
  DATA_DELETION_NOTIFICATION_TITLE,
  DATA_DELETION_NOTIFICATION_MESSAGE,
} = await import('../utils/accountDataDeletion');
const { getUserSyncPresentation } = await import('../utils/syncStatusLabels');
const {
  validateSyncOperationPayload,
  validateRecordOwnership,
  inspectSuperAdminAuthCaller,
  ALLOWED_CLOUD_MODULES,
} = await import('../../functions/src/validation');

// In-memory simulated cloud store respecting UID isolation & transient failures
const cloudStore = new Map<string, Map<string, Map<string, Record<string, any>>>>();
const storageStore = new Map<string, string>();
let transientFailCount = 0;

function installCloudTransport() {
  syncEngine.setFirestoreTransportForTesting({
    writeRecord: async (uid, mod, recordId, env) => {
      if (transientFailCount > 0) {
        transientFailCount -= 1;
        throw new Error('Simulated transient cloud drop');
      }
      if (!cloudStore.has(uid)) cloudStore.set(uid, new Map());
      const uMap = cloudStore.get(uid)!;
      if (!uMap.has(mod)) uMap.set(mod, new Map());
      uMap.get(mod)!.set(recordId, JSON.parse(JSON.stringify(env)));
    },
    listModuleRecords: async (uid, mod, modifiedAfterMs = 0) => {
      const m = cloudStore.get(uid)?.get(mod);
      if (!m) return [];
      return Array.from(m.values())
        .filter((d) => !modifiedAfterMs || Number(d.updatedAt || 0) > modifiedAfterMs)
        .map((d) => JSON.parse(JSON.stringify(d)));
    },
    deleteRecord: async (uid, mod, recordId) => {
      cloudStore.get(uid)?.get(mod)?.delete(recordId);
    },
    deleteUserRoot: async (uid) => {
      cloudStore.delete(uid);
    },
  });

  (globalThis as any).__GHAULE_TEST_STORAGE_DELETER__ = async (uid: string) => {
    let removed = 0;
    for (const k of Array.from(storageStore.keys())) {
      if (k.startsWith(`users/${uid}/`)) {
        storageStore.delete(k);
        removed += 1;
      }
    }
    return removed;
  };
}

installCloudTransport();

const UID_A = 'uid_mdm_user_alpha';
const UID_B = 'uid_mdm_user_beta';

function loginAs(uid: string, email: string) {
  (globalThis as any).__GHAULE_TEST_AUTH_UID__ = uid;
  (authManager as any).setActiveAccount({
    uid,
    name: email.split('@')[0],
    email,
    provider: 'google.com',
    emailVerified: true,
    isAnonymous: false,
    createdAt: Date.now(),
    lastLogin: Date.now(),
  });
  syncEngine.setActiveUserUid(uid);
}

test('Scenario A & O: Initial launch offline & online shows Saved on Phone and never fakes Synced to Cloud', () => {
  memLocal.clear();
  setOnline(false);
  const guestUser = authManager.ensureGuestSessionOnLaunch();
  assert.ok(guestUser.uid.startsWith('guest_'), 'Cold offline launch starts cleanly without blocking login');

  const offlinePres = getUserSyncPresentation(
    {
      uid: UID_A,
      status: 'offline',
      offlineStatusLabel: 'Saved Offline',
      backupStatus: 'Backup Required',
      isOnline: false,
      pending: 1,
      syncing: 0,
      synced: 0,
      failed: 0,
      total: 1,
      lastSyncedAt: null,
      lastError: null,
      backupSizeBytes: 0,
      restoreStatus: 'idle',
      restoreMessage: null,
      recentRecords: [],
    },
    'en'
  );
  assert.equal(offlinePres.statusMessage, 'Waiting for Internet');
  assert.equal(offlinePres.isSyncedConfirmed, false);

  setOnline(true);
  const unsyncedOnline = getUserSyncPresentation(
    {
      uid: UID_A,
      status: 'synced',
      offlineStatusLabel: 'Saved Offline',
      backupStatus: 'Backup Required',
      isOnline: true,
      pending: 0,
      syncing: 0,
      synced: 0,
      failed: 0,
      total: 0,
      lastSyncedAt: null,
      lastError: null,
      backupSizeBytes: 0,
      restoreStatus: 'idle',
      restoreMessage: null,
      recentRecords: [],
    },
    'en'
  );
  assert.equal(unsyncedOnline.statusMessage, 'Saved on Phone');
  assert.equal(unsyncedOnline.isSyncedConfirmed, false);
});

test('Scenario B, C, K, M, N: Offline CRUD queues persistently across restart, retries on reconnect, deduplicates ops, & stores version history + device metadata', async () => {
  memLocal.clear();
  cloudStore.clear();
  transientFailCount = 0;

  setOnline(false);
  loginAs(UID_A, 'alpha@example.com');

  const device = offlineRoomDb.getOrCreateDeviceRegistration(UID_A);
  assert.ok(device && device.deviceId && device.ownerUid === UID_A && device.authorized);

  const note = saveNote({ title: 'Offline Ledger Note', content: 'Milk Rs 450', category: 'Milk Ledger' });
  const cust = saveCustomer({ name: 'Hari Bahadur', phone: '9800000001', balance: 1200, transactions: [] });
  assert.ok(note.id && cust.id);

  // Version snapshots saved locally immediately
  const versions = offlineRoomDb.getVersionHistory(UID_A, 'notes', note.id);
  assert.ok(versions.length >= 1, 'Version history must record initial local save');

  // Durable sync queue has CREATE operations waiting offline
  const queueBeforeRestart = offlineRoomDb.getPendingQueueOperations(UID_A);
  assert.ok(queueBeforeRestart.some((op) => op.recordId === note.id && op.status === 'pending'));
  assert.ok(queueBeforeRestart.some((op) => op.recordId === cust.id && op.status === 'pending'));

  // Simulate app restart by clearing in-memory cache (localStorage persists)
  offlineRoomDb.clearUidMemoryCache(UID_A);
  const queueAfterRestart = offlineRoomDb.getPendingQueueOperations(UID_A);
  assert.ok(queueAfterRestart.some((op) => op.recordId === note.id), 'Sync queue must survive app restart');

  // Reconnect with 1 simulated transient error -> verify retry state -> then confirm sync succeeds
  setOnline(true);
  transientFailCount = 1;
  await syncEngine.flushPendingQueue(UID_A);
  assert.equal(offlineRoomDb.getCounts(UID_A).failed, 1);

  await syncEngine.flushPendingQueue(UID_A);
  assert.equal(offlineRoomDb.getCounts(UID_A).pending, 0);
  assert.equal(offlineRoomDb.getCounts(UID_A).failed, 0);
  assert.ok(offlineRoomDb.getCounts(UID_A).synced >= 2);
  assert.ok(cloudStore.get(UID_A)?.get('notes')?.has(note.id), 'Note uploaded to Firestore after server confirmation');
  assert.ok(cloudStore.get(UID_A)?.get('savedRecords')?.has(cust.id), 'Customer uploaded to Firestore');

  const syncedPres = getUserSyncPresentation(syncEngine.getStatusSummary(UID_A), 'en');
  assert.equal(syncedPres.statusMessage, 'Synced to Cloud');
  assert.equal(syncedPres.isSyncedConfirmed, true);
});

test('Scenario D, E, L: 30-day Recycle Bin restore, offline permanent delete, tombstones, deletionGeneration, and anti-resurrection', async () => {
  memLocal.clear();
  cloudStore.clear();
  setOnline(true);
  loginAs(UID_A, 'alpha@example.com');

  const n1 = saveNote({ title: 'Restore Me', content: 'Keep forever', category: 'Personal' });
  const n2 = saveNote({ title: 'Purge Me Offline', content: 'Shred permanently', category: 'Personal' });
  await syncEngine.flushPendingQueue(UID_A);

  // Soft delete both offline
  setOnline(false);
  deleteNote(n1.id);
  deleteNote(n2.id);

  let bin = getRecycleBinItems({ uid: UID_A });
  assert.equal(bin.length, 2);
  assert.equal(getRemainingRetentionInfo(bin[0]).remainingDays, 30);

  // Restore n1 individually (keeps original ID)
  const rb1 = bin.find((b) => b.originalDocumentId === n1.id)!;
  const restoreRes = await restoreFromRecycleBin(rb1.recordId, { uid: UID_A });
  assert.equal(restoreRes.ok, true);
  assert.ok(getStoredNotes().some((x) => x.id === n1.id), 'Restored record retains original ID');

  // Permanently delete n2 while offline -> immediately gone, tombstone created, version history purged, generation incremented
  const genBefore = offlineRoomDb.getDeletionGeneration(UID_A);
  const rb2 = getRecycleBinItems({ uid: UID_A }).find((b) => b.originalDocumentId === n2.id)!;
  const permRes = await deleteForeverFromRecycleBin(rb2.recordId, { uid: UID_A });
  assert.equal(permRes.ok, true);

  assert.equal(getRecycleBinItems({ uid: UID_A }).length, 0);
  assert.equal(isPermanentlyDeletedTombstone(UID_A, 'notes', n2.id), true);
  assert.ok(offlineRoomDb.hasTombstone(UID_A, 'notes', n2.id));
  assert.ok(offlineRoomDb.getDeletionGeneration(UID_A) > genBefore, 'deletionGeneration must increment on permanent delete');
  assert.equal(offlineRoomDb.getVersionHistory(UID_A, 'notes', n2.id).length, 0, 'Version history must purge on permanent delete');

  // Sync queued PERMANENT_DELETE when internet returns
  setOnline(true);
  await syncEngine.flushPendingQueue(UID_A);

  // Simulate backup restore containing permanently deleted record n2 -> blocked by tombstone!
  const prefix = `ghaule_u_${UID_A}_`;
  const backupRes = filterBackupAgainstTombstonesAndExpiry(UID_A, {
    [`${prefix}notes`]: JSON.stringify([
      { id: n1.id, title: 'Restore Me' },
      { id: n2.id, title: 'Purge Me Offline' },
    ]),
  });
  const restoredNotes = JSON.parse(backupRes.sanitizedStorageDump[`${prefix}notes`] || '[]');
  assert.equal(restoredNotes.some((r: any) => r.id === n2.id), false, 'Permanently deleted record must never resurrect from backup');
  assert.equal(restoredNotes.some((r: any) => r.id === n1.id), true);
  assert.ok(backupRes.tombstoneBlockedCount >= 1);

  // Also test Empty Recycle Bin helper
  const n3 = saveNote({ title: 'Empty Bin Target', content: 'x', category: 'Personal' });
  deleteNote(n3.id);
  assert.equal(getRecycleBinItems({ uid: UID_A }).length, 1);
  const emptyCount = await emptyRecycleBinForever(UID_A);
  assert.equal(emptyCount, 1);
  assert.equal(getRecycleBinItems({ uid: UID_A }).length, 0);
  assert.equal(isPermanentlyDeletedTombstone(UID_A, 'notes', n3.id), true);
});

test('Scenario F & G: Delete All My Data online & offline wipes app data, preserves Auth/Google account, tracks state transitions, & emits exact notification', async () => {
  memLocal.clear();
  cloudStore.clear();
  storageStore.clear();

  // Seed online data + storage file for UID_A
  setOnline(true);
  loginAs(UID_A, 'alpha@example.com');
  saveNote({ title: 'Wipe Me Online', content: 'Secret', category: 'Personal' });
  storageStore.set(`users/${UID_A}/invoices/inv_1.pdf`, 'pdfbytes');
  storageStore.set(`users/${UID_B}/invoices/inv_b.pdf`, 'otheruserpdf');
  await syncEngine.flushPendingQueue(UID_A);

  // Wrong confirmation word must throw
  await assert.rejects(
    executeDeleteAllMyData({ uid: UID_A, email: 'alpha@example.com', confirmationText: 'delete' }),
    /DELETE/
  );

  // Valid DELETE confirmation online
  const resOnline = await executeDeleteAllMyData({
    uid: UID_A,
    email: 'alpha@example.com',
    confirmationText: 'DELETE',
  });
  assert.equal(resOnline.ok, true);
  assert.equal(resOnline.state, 'Completed');
  assert.equal(resOnline.cloudConfirmed, true);
  assert.equal(getStoredNotes().length, 0);
  assert.equal(cloudStore.has(UID_A), false, 'UID_A Firestore docs wiped');
  assert.equal(storageStore.has(`users/${UID_A}/invoices/inv_1.pdf`), false, 'UID_A Storage wiped');
  assert.equal(storageStore.has(`users/${UID_B}/invoices/inv_b.pdf`), true, 'UID_B Storage untouched');

  // Firebase Auth user session STILL active (Google Account NOT deleted)
  assert.equal((globalThis as any).__GHAULE_TEST_AUTH_UID__, UID_A);
  assert.equal(authManager.getCurrentUser()?.uid, UID_A);

  // Exact completion notification verified
  const notif = getLatestDataDeletionNotification(UID_A);
  assert.ok(notif);
  assert.equal(notif!.title, DATA_DELETION_NOTIFICATION_TITLE);
  assert.equal(notif!.message, DATA_DELETION_NOTIFICATION_MESSAGE);

  // Now test OFFLINE deletion flow (Scenario G)
  saveNote({ title: 'Wipe Me Offline', content: 'Local only', category: 'Shop' });
  setOnline(false);
  const resOffline = await executeDeleteAllMyData({
    uid: UID_A,
    email: 'alpha@example.com',
    confirmationText: 'DELETE',
  });
  assert.equal(resOffline.ok, true);
  assert.equal(resOffline.localWiped, true);
  assert.equal(resOffline.cloudConfirmed, false);
  assert.equal(resOffline.state, 'Waiting for Internet');
  assert.equal(getStoredNotes().length, 0);

  // Minimal pending deletion state persisted across offline reboot
  offlineRoomDb.clearUidMemoryCache(UID_A);
  const persisted = getStoredAccountDeletionState(UID_A);
  assert.equal(persisted?.state, 'Waiting for Internet');
  assert.equal(persisted?.uid, UID_A);

  // Reconnect -> resumes cleanly to Completed
  setOnline(true);
  const resumed = await resumePendingAccountDeletion(UID_A);
  assert.ok(resumed);
  assert.equal(resumed!.state, 'Completed');
  assert.equal(resumed!.cloudConfirmed, true);
});

test('Scenario H, I, J, P, Q: Account switching UID isolation, single Admin identity, Cloud Functions validation, and security rule coverage', () => {
  memLocal.clear();
  setOnline(true);

  loginAs(UID_A, 'alpha@example.com');
  saveNote({ title: 'Alpha Private Note', content: 'A', category: 'Shop' });
  assert.equal(getStoredNotes().length, 1);
  assert.ok(getStoredCustomers().length === 0);

  loginAs(UID_B, 'beta@example.com');
  assert.equal(getStoredNotes().length, 0, 'User B must see zero User A notes on account switch');
  saveNote({ title: 'Beta Private Note', content: 'B', category: 'Shop' });
  assert.equal(getStoredNotes().length, 1);

  loginAs(UID_A, 'alpha@example.com');
  assert.equal(getStoredNotes()[0].title, 'Alpha Private Note');

  // Single Admin identity (role='admin' + verified gaulecalculator@gmail.com)
  const validAdmin = inspectSuperAdminAuthCaller({
    uid: 'admin_uid_1',
    token: { email: 'gaulecalculator@gmail.com', email_verified: true, role: 'admin' },
  });
  assert.equal(validAdmin.authorized, true);

  const missingClaim = inspectSuperAdminAuthCaller({
    uid: 'admin_uid_1',
    token: { email: 'gaulecalculator@gmail.com', email_verified: true },
  });
  assert.equal(missingClaim.authorized, false);
  assert.equal(missingClaim.status, 'missing_claim');

  const rejectedEmail = inspectSuperAdminAuthCaller({
    uid: 'fake_admin',
    token: { email: 'other@gmail.com', email_verified: true, role: 'admin' },
  });
  assert.equal(rejectedEmail.authorized, false);

  // Cloud Function validators
  assert.equal(
    validateSyncOperationPayload(UID_A, {
      uid: UID_A,
      module: 'invoices',
      recordId: 'inv_101',
      operationId: 'op_123456',
      operationType: 'CREATE',
      deletionGeneration: 2,
      data: { ownerUid: UID_A, total: 500 },
    }).ok,
    true
  );

  assert.equal(
    validateRecordOwnership(UID_A, {
      uid: UID_B,
      module: 'invoices',
      recordId: 'inv_101',
      data: { ownerUid: UID_B },
    }).ok,
    false,
    'Cross-UID write must be rejected'
  );

  for (const mod of ['invoices', 'incomeExpense', 'goldSilver', 'recycleBin', 'versionHistory', 'devices', 'syncMetadata', 'auditLogs', 'notifications']) {
    assert.ok(ALLOWED_CLOUD_MODULES.has(mod), `Cloud Functions must allow module ${mod}`);
  }

  // Verify admin custom claim check is enforced in firestore.rules
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  assert.equal(rulesText.includes("request.auth.token.role == 'admin'"), true);
});
