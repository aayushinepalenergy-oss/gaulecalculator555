/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Deterministic unit tests for GAULE CALCULATOR Recycle Bin & 30-Day Retention Engine.
 */

import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// Minimal deterministic browser-like localStorage + window shim for Node execution
const store = new Map<string, string>();
const localStorageShim = {
  get length() {
    return store.size;
  },
  key(index: number) {
    return Array.from(store.keys())[index] ?? null;
  },
  getItem(k: string) {
    return store.has(k) ? store.get(k)! : null;
  },
  setItem(k: string, v: string) {
    store.set(k, String(v));
  },
  removeItem(k: string) {
    store.delete(k);
  },
  clear() {
    store.clear();
  },
};

(globalThis as any).localStorage = localStorageShim;
(globalThis as any).window = {
  localStorage: localStorageShim,
  dispatchEvent: () => true,
  addEventListener: () => {},
  removeEventListener: () => {},
};
(globalThis as any).__GHAULE_OFFLINE_TEST__ = true;

import {
  moveToRecycleBin,
  getRecycleBinItems,
  getRemainingRetentionInfo,
  restoreFromRecycleBin,
  deleteForeverFromRecycleBin,
  autoPurgeExpiredRecycleBin,
  applyRemoteRecycleBinEnvelope,
  isPermanentlyDeletedTombstone,
  isRecordActiveInRecycleBin,
  filterBackupAgainstTombstonesAndExpiry,
  retryPendingStorageCleanup,
  getPendingStorageCleanupPaths,
  RECYCLE_BIN_RETENTION_MS,
} from './recycleBinEngine';
import { offlineRoomDb } from './offlineRoomDb';
import { syncEngine } from '../firebase/syncEngine';
import { saveNote, deleteNote, getStoredNotes } from './storage';
import {
  saveMilkCustomer,
  getStoredMilkCustomers,
  deleteMilkCustomer,
  saveDailyMilkRecord,
  getStoredDailyMilkRecords,
} from './milkManagementStorage';
import { pasalStorage } from '../hamroPasal/storage/pasalStorage';
import { bankDb, mergeRemoteBankDbForUid } from '../bankInvestment/db';
import { authManager } from './authManager';

function setActiveUser(uid: string) {
  const profile = {
    uid,
    email: `${uid}@example.com`,
    name: uid,
    isGuest: false,
    provider: 'google' as const,
  };
  localStorageShim.setItem('ghaule_active_account', JSON.stringify(profile));
  (authManager as any).activeUser = profile;
  (authManager as any).isGuest = false;
  (globalThis as any).__GHAULE_TEST_AUTH_UID__ = uid;
}

beforeEach(() => {
  store.clear();
  delete (globalThis as any).__GHAULE_TEST_STORAGE_OBJECT_DELETER__;
  setActiveUser('user_a');
});

test('30-day retention calculation: 30 Nov 2026 -> 30 Dec 2026', () => {
  const deletedAt = Date.UTC(2026, 10, 30, 12, 0, 0); // 30 Nov 2026 12:00 UTC
  const expectedExpires = Date.UTC(2026, 11, 30, 12, 0, 0); // 30 Dec 2026 12:00 UTC

  const item = moveToRecycleBin({
    originalCollection: 'notes',
    originalDocumentId: 'note_1',
    originalSubType: 'note',
    recordName: 'Test Note',
    recordType: 'Note',
    originalModule: 'Notebook',
    originalData: { id: 'note_1', title: 'Test Note', content: 'Hello', updatedAt: deletedAt },
    deletedAtOverride: deletedAt,
    explicitUid: 'user_a',
  });

  assert.equal(item.expiresAt, expectedExpires);
  assert.equal(item.expiresAt - item.deletedAt, RECYCLE_BIN_RETENTION_MS);

  const midRetention = getRemainingRetentionInfo(item, deletedAt + 10 * 24 * 60 * 60 * 1000);
  assert.equal(midRetention.remainingDays, 20);
  assert.equal(midRetention.isExpired, false);

  const serverVerifiedExpired = getRemainingRetentionInfo(
    { ...item, serverVerified: true, retentionSource: 'firebase_server_timestamp' },
    expectedExpires + 1000
  );
  assert.equal(serverVerifiedExpired.remainingDays, 0);
  assert.equal(serverVerifiedExpired.isExpired, true);
});

test('Offline soft-delete queues durable PENDING_UPLOAD and restores original ID without duplication', async () => {
  const note = { id: 'note_abc', title: 'Dairy Bill', content: 'Rs 1200', updatedAt: 1700000000000 };
  localStorageShim.setItem('ghaule_u_user_a_notes', JSON.stringify([]));

  const rec = moveToRecycleBin({
    originalCollection: 'notes',
    originalDocumentId: note.id,
    originalSubType: 'note',
    recordName: note.title,
    recordType: 'Note',
    originalModule: 'Notebook',
    originalData: note,
    explicitUid: 'user_a',
  });

  // Durable Room pending sync record created for recycle_bin
  const roomRecords = offlineRoomDb.getRecordsForUid('user_a');
  const pendingRecycle = roomRecords.find(
    (r) => r.module === 'recycle_bin' && r.recordId === rec.recordId
  );
  assert.ok(pendingRecycle, 'Pending sync record should exist in offlineRoomDb');
  assert.equal(pendingRecycle!.syncState, 'PENDING_UPLOAD');

  // Restore recovers exact original ID and removes item from active Recycle Bin
  const restored = await restoreFromRecycleBin(rec.recordId, { uid: 'user_a' });
  assert.equal(restored.ok, true);
  assert.equal(restored.restoredId, 'note_abc');

  const activeNotes = JSON.parse(localStorageShim.getItem('ghaule_u_user_a_notes') || '[]');
  assert.equal(activeNotes.length, 1);
  assert.equal(activeNotes[0].id, 'note_abc');
  assert.equal(getRecycleBinItems({ uid: 'user_a' }).length, 0);
});

test('Restore detects ID conflict safely and supports keep_both and overwrite strategies', async () => {
  const original = { id: 'note_dup', title: 'Old Version', content: 'V1', updatedAt: 1000 };
  const newerActive = { id: 'note_dup', title: 'Newer Active', content: 'V2', updatedAt: 5000 };
  localStorageShim.setItem('ghaule_u_user_a_notes', JSON.stringify([newerActive]));

  const rec = moveToRecycleBin({
    originalCollection: 'notes',
    originalDocumentId: 'note_dup',
    originalSubType: 'note',
    recordName: 'Old Version',
    recordType: 'Note',
    originalModule: 'Notebook',
    originalData: original,
    explicitUid: 'user_a',
  });

  // Default check does not silently overwrite
  const checkRes = await restoreFromRecycleBin(rec.recordId, {
    uid: 'user_a',
    conflictStrategy: 'check',
  });
  assert.equal(checkRes.ok, false);
  assert.equal(checkRes.conflict, true);

  // keep_both creates a new copy and preserves newerActive untouched
  const keepBothRes = await restoreFromRecycleBin(rec.recordId, {
    uid: 'user_a',
    conflictStrategy: 'keep_both',
  });
  assert.equal(keepBothRes.ok, true);
  assert.notEqual(keepBothRes.restoredId, 'note_dup');

  const notes = JSON.parse(localStorageShim.getItem('ghaule_u_user_a_notes') || '[]');
  assert.equal(notes.length, 2);
  assert.ok(notes.some((n: any) => n.id === 'note_dup' && n.title === 'Newer Active'));
  assert.ok(notes.some((n: any) => n.id === keepBothRes.restoredId && n.title === 'Old Version'));
});

test('Expired server-verified Recycle Bin record cannot be restored', async () => {
  const deletedAt = Date.UTC(2026, 0, 1);
  const rec = moveToRecycleBin({
    originalCollection: 'notes',
    originalDocumentId: 'note_exp',
    originalSubType: 'note',
    recordName: 'Expired Note',
    recordType: 'Note',
    originalModule: 'Notebook',
    originalData: { id: 'note_exp', title: 'Expired Note' },
    deletedAtOverride: deletedAt,
    explicitUid: 'user_a',
  });

  applyRemoteRecycleBinEnvelope(
    'user_a',
    rec.recordId,
    {
      ...rec,
      serverDeletedAt: deletedAt,
      serverExpiresAt: deletedAt + RECYCLE_BIN_RETENTION_MS,
      serverVerified: true,
      retentionSource: 'firebase_server_timestamp',
    },
    false
  );

  const attempt = await restoreFromRecycleBin(rec.recordId, {
    uid: 'user_a',
    nowMs: deletedAt + RECYCLE_BIN_RETENTION_MS + 60_000,
  });
  assert.equal(attempt.ok, false);
  assert.match(attempt.reason || '', /expired/i);
});

test('Delete Forever creates anti-resurrection tombstone, deletes exclusive Storage paths, preserves shared paths, and retries failed Storage deletes', async () => {
  const exclusivePath = 'users/user_a/attachments/exclusive_bill.jpg';
  const sharedPath = 'users/user_a/attachments/shared_logo.jpg';
  const failingPath = 'users/user_a/attachments/transient_fail.jpg';

  // Keep sharedPath referenced by another active note
  localStorageShim.setItem(
    'ghaule_u_user_a_notes',
    JSON.stringify([{ id: 'other_note', imageUrl: sharedPath }])
  );

  const deletedCalls: string[] = [];
  let shouldFailTransient = true;
  (globalThis as any).__GHAULE_TEST_STORAGE_OBJECT_DELETER__ = async (path: string) => {
    if (path === failingPath && shouldFailTransient) {
      throw new Error('Transient network failure');
    }
    deletedCalls.push(path);
  };

  const rec = moveToRecycleBin({
    originalCollection: 'notes',
    originalDocumentId: 'note_perm',
    originalSubType: 'note',
    recordName: 'Bill with Photos',
    recordType: 'Note',
    originalModule: 'Notebook',
    originalData: { id: 'note_perm', photos: [exclusivePath, sharedPath, failingPath] },
    attachmentReferences: [exclusivePath, sharedPath, failingPath],
    explicitUid: 'user_a',
  });

  const permRes = await deleteForeverFromRecycleBin(rec.recordId, { uid: 'user_a' });
  assert.equal(permRes.ok, true);
  assert.deepEqual(permRes.deletedStoragePaths, [exclusivePath]);
  assert.deepEqual(permRes.preservedSharedPaths, [sharedPath]);
  assert.deepEqual(permRes.failedStoragePaths, [failingPath]);
  assert.equal(permRes.storageCleanupPending, true);

  // Tombstone blocks resurrection
  assert.equal(isPermanentlyDeletedTombstone('user_a', 'notes', 'note_perm'), true);
  assert.equal(getRecycleBinItems({ uid: 'user_a' }).length, 0);

  // Retry succeeds once transient error clears
  assert.deepEqual(getPendingStorageCleanupPaths('user_a'), [failingPath]);
  shouldFailTransient = false;
  const retryRes = await retryPendingStorageCleanup('user_a');
  assert.deepEqual(retryRes.deleted, [failingPath]);
  assert.deepEqual(retryRes.remaining, []);
  assert.deepEqual(deletedCalls, [exclusivePath, failingPath]);
});

test('Multi-device convergence & strict UID isolation', () => {
  localStorageShim.setItem(
    'ghaule_u_user_a_notes',
    JSON.stringify([{ id: 'note_sync', title: 'Synced Note', updatedAt: 1000 }])
  );

  // Device 2 receives remote recycle_bin envelope from Device 1
  applyRemoteRecycleBinEnvelope(
    'user_a',
    'rb_remote_1',
    {
      recordId: 'rb_remote_1',
      ownerUid: 'user_a',
      originalCollection: 'notes',
      originalDocumentId: 'note_sync',
      originalSubType: 'note',
      recordName: 'Synced Note',
      recordType: 'Note',
      originalModule: 'Notebook',
      deletedAt: 2000,
      expiresAt: 2000 + RECYCLE_BIN_RETENTION_MS,
      deletionStatus: 'active',
      originalData: { id: 'note_sync', title: 'Synced Note', updatedAt: 1000 },
      updatedAt: 2000,
    },
    false
  );

  // Active note is immediately hidden from Device 2 active array
  const activeNotes = JSON.parse(localStorageShim.getItem('ghaule_u_user_a_notes') || '[]');
  assert.equal(activeNotes.length, 0);
  assert.equal(isRecordActiveInRecycleBin('user_a', 'notes', 'note_sync', 1500), true);

  // Strict UID isolation: User B cannot see User A's Recycle Bin
  assert.equal(getRecycleBinItems({ uid: 'user_a' }).length, 1);
  assert.equal(getRecycleBinItems({ uid: 'user_b' }).length, 0);
});

test('Milk Management, Hamro Pasal, and Bank & Investment delete -> Recycle Bin -> cascade restore & anti-resurrection', async () => {
  // 1. Milk Customer + Daily Milk Record cascade delete & restore
  const milkCust = saveMilkCustomer({
    name: 'Hari Prasad',
    mobile: '9800000000',
    address: 'Pokhara',
    milkRate: 120,
    rateEffectiveDate: '2026-11-01',
    startDate: '2026-11-01',
    startBsDate: '2083-07-15',
    defaultMorning: 2,
    defaultEvening: 1,
    status: 'active',
  } as any);
  saveDailyMilkRecord({
    customerId: milkCust.id,
    customerName: milkCust.name,
    date: '2026-11-30',
    bsDate: '2083-08-14',
    morningMilk: 2,
    eveningMilk: 1,
    ratePerLiter: 120,
    note: 'Fresh',
  } as any);
  assert.equal(getStoredMilkCustomers().length, 1);
  assert.equal(getStoredDailyMilkRecords().length, 1);

  deleteMilkCustomer(milkCust.id);
  assert.equal(getStoredMilkCustomers().length, 0);
  assert.equal(getStoredDailyMilkRecords().length, 0);

  const milkBinItem = getRecycleBinItems({ uid: 'user_a' }).find(
    (it) => it.originalDocumentId === milkCust.id
  );
  assert.ok(milkBinItem);
  assert.equal(milkBinItem!.cascadeChildren?.length, 1);

  const milkRestore = await restoreFromRecycleBin(milkBinItem!.recordId, { uid: 'user_a' });
  assert.equal(milkRestore.ok, true);
  assert.equal(getStoredMilkCustomers().length, 1);
  assert.equal(getStoredDailyMilkRecords().length, 1);

  // 2. Hamro Pasal customer delete & restore
  const shop = pasalStorage.saveShop({
    id: 'shop_1',
    shopName: 'Gaule Pasal',
    ownerName: 'Ram',
    businessType: 'kirana',
    currency: 'NPR',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  } as any, true);
  const pCust = pasalStorage.findOrCreateCustomer('Sita Devi', '9811111111', shop.id);
  assert.equal(pasalStorage.getCustomers(shop.id).length, 1);

  pasalStorage.deleteCustomer(shop.id, pCust.id);
  assert.equal(pasalStorage.getCustomers(shop.id).length, 0);

  const pasalBin = getRecycleBinItems({ uid: 'user_a' }).find(
    (it) => it.originalDocumentId === pCust.id
  );
  assert.ok(pasalBin);
  const pasalRestore = await restoreFromRecycleBin(pasalBin!.recordId, { uid: 'user_a' });
  assert.equal(pasalRestore.ok, true);
  assert.equal(pasalStorage.getCustomers(shop.id).length, 1);

  // 3. Bank & Investment loan delete -> stale remote merge blocked while in Recycle Bin -> restore works
  const loan = bankDb.upsertLoan({
    category: 'home',
    nickname: 'Home Loan',
    bankName: 'Nabil Bank',
    principalAmount: 500000,
    interestRate: 10.5,
    interestType: 'fixed',
    paymentFrequency: 'monthly',
    durationMonths: 60,
    emiPaymentDay: 5,
    processingFee: 0,
    plannedExtraPayment: 0,
    startDateAD: '2026-01-01',
    startDateBS: '2082-09-17',
    status: 'active',
    payments: [],
    rateChanges: [],
  } as any);
  assert.equal(bankDb.getAll().loans.length, 1);

  bankDb.deleteLoan(loan.id);
  assert.equal(bankDb.getAll().loans.length, 0);

  // Stale cloud merge must NOT resurrect the loan while it sits in Recycle Bin
  mergeRemoteBankDbForUid('user_a', {
    ownerUid: 'user_a',
    loans: [{ ...loan, updatedAt: loan.updatedAt }],
  });
  assert.equal(bankDb.getAll().loans.length, 0);

  const bankBin = getRecycleBinItems({ uid: 'user_a' }).find(
    (it) => it.originalDocumentId === loan.id
  );
  assert.ok(bankBin);
  const bankRestore = await restoreFromRecycleBin(bankBin!.recordId, { uid: 'user_a' });
  assert.equal(bankRestore.ok, true);
  assert.equal(bankDb.getAll().loans.length, 1);
});

test('Backup restore filtering blocks permanently deleted tombstones and 30-day expired Recycle Bin entries', async () => {
  const now = Date.UTC(2026, 11, 31);
  const oldDeletedAt = Date.UTC(2026, 10, 1); // > 30 days ago

  const rec = moveToRecycleBin({
    originalCollection: 'notes',
    originalDocumentId: 'note_gone',
    originalSubType: 'note',
    recordName: 'Gone Forever',
    recordType: 'Note',
    originalModule: 'Notebook',
    originalData: { id: 'note_gone', title: 'Gone Forever' },
    explicitUid: 'user_a',
  });
  await deleteForeverFromRecycleBin(rec.recordId, { uid: 'user_a' });

  const oldBackupDump: Record<string, string> = {
    ghaule_u_user_a_notes: JSON.stringify([
      { id: 'note_gone', title: 'Should Stay Dead' },
      { id: 'note_alive', title: 'Should Restore' },
    ]),
    ghaule_u_user_a_recycle_bin_v1: JSON.stringify([
      {
        recordId: 'rb_old_expired',
        ownerUid: 'user_a',
        originalCollection: 'notes',
        originalDocumentId: 'note_expired_in_backup',
        originalSubType: 'note',
        recordName: 'Expired In Backup',
        recordType: 'Note',
        originalModule: 'Notebook',
        deletedAt: oldDeletedAt,
        expiresAt: oldDeletedAt + RECYCLE_BIN_RETENTION_MS,
        deletionStatus: 'active',
        originalData: { id: 'note_expired_in_backup' },
        attachmentReferences: [],
        updatedAt: oldDeletedAt,
      },
    ]),
  };

  const { sanitizedStorageDump } = filterBackupAgainstTombstonesAndExpiry(
    'user_a',
    oldBackupDump,
    [],
    now
  );

  const restoredNotes = JSON.parse(sanitizedStorageDump.ghaule_u_user_a_notes);
  assert.equal(restoredNotes.length, 1);
  assert.equal(restoredNotes[0].id, 'note_alive');

  const restoredBin = JSON.parse(sanitizedStorageDump.ghaule_u_user_a_recycle_bin_v1);
  assert.equal(restoredBin.length, 0);
});

test('Manual Delete Forever and 30-day automatic expiry permanently delete both app & Firebase documents (including Hamro Pasal cascade)', async () => {
  const cloudBuckets = new Map<string, Map<string, Record<string, any>>>();
  const bucketFor = (uid: string, mod: string) => {
    const k = `${uid}::${mod}`;
    if (!cloudBuckets.has(k)) cloudBuckets.set(k, new Map());
    return cloudBuckets.get(k)!;
  };

  (globalThis as any).__GHAULE_OFFLINE_TEST__ = false;
  Object.defineProperty(globalThis, 'navigator', {
    value: { onLine: true },
    writable: true,
    configurable: true,
  });
  syncEngine.setFirestoreTransportForTesting({
    writeRecord: async (uid, mod, recId, env) => {
      bucketFor(uid, mod).set(recId, structuredClone(env));
    },
    listModuleRecords: async (uid, mod) => {
      return Array.from(bucketFor(uid, mod).values()).map((v) => structuredClone(v));
    },
    deleteRecord: async (uid, mod, recId) => {
      bucketFor(uid, mod).delete(recId);
    },
  });

  try {
    // 1. Save two notes -> both exist in Firebase notes bucket
    const noteManual = saveNote({ title: 'Manual Delete Note', content: 'A', category: 'Personal' });
    const noteExpired = saveNote({ title: 'Expired Auto Note', content: 'B', category: 'Personal' });
    await syncEngine.flushPendingQueue('user_a');

    assert.equal(bucketFor('user_a', 'notes').has(noteManual.id), true);
    assert.equal(bucketFor('user_a', 'notes').has(noteExpired.id), true);

    // 2. Soft-delete noteManual -> removed from Firebase notes, moved to Firebase recycle_bin
    deleteNote(noteManual.id);
    await syncEngine.flushPendingQueue('user_a');
    assert.equal(bucketFor('user_a', 'notes').has(noteManual.id), false);
    const manualBin = getRecycleBinItems({ uid: 'user_a' }).find(
      (r) => r.originalDocumentId === noteManual.id
    );
    assert.ok(manualBin);
    assert.equal(bucketFor('user_a', 'recycle_bin').has(manualBin!.recordId), true);

    // 3. Manual Delete Forever -> removes from BOTH local Recycle Bin AND Firebase recycle_bin + notes
    const manualDelRes = await deleteForeverFromRecycleBin(manualBin!.recordId, { uid: 'user_a' });
    assert.equal(manualDelRes.ok, true);
    assert.equal(getRecycleBinItems({ uid: 'user_a' }).some((r) => r.recordId === manualBin!.recordId), false);
    assert.equal(bucketFor('user_a', 'recycle_bin').has(manualBin!.recordId), false);
    assert.equal(bucketFor('user_a', 'notes').has(noteManual.id), false);

    // 4. Soft-delete noteExpired and age it 31 days -> stays until auto-purge, then auto-purges from BOTH app & Firebase
    const thirtyOneDaysAgo = Date.now() - 31 * 24 * 60 * 60 * 1000;
    deleteNote(noteExpired.id);
    const oldBin = getRecycleBinItems({ uid: 'user_a' }).find(
      (r) => r.originalDocumentId === noteExpired.id
    )!;
    assert.ok(oldBin);
    const rawBinList = JSON.parse(localStorageShim.getItem('ghaule_u_user_a_recycle_bin_v1') || '[]');
    const agedBinList = rawBinList.map((r: any) =>
      r.recordId === oldBin.recordId
        ? {
            ...r,
            deletedAt: thirtyOneDaysAgo,
            expiresAt: thirtyOneDaysAgo + RECYCLE_BIN_RETENTION_MS,
          }
        : r
    );
    localStorageShim.setItem('ghaule_u_user_a_recycle_bin_v1', JSON.stringify(agedBinList));

    // Also create a fresh (< 30 days) Recycle Bin item that must NOT be auto-purged
    const freshNote = saveNote({ title: 'Fresh Note', content: 'Keep', category: 'Personal' });
    deleteNote(freshNote.id);
    await syncEngine.flushPendingQueue('user_a');

    assert.equal(bucketFor('user_a', 'recycle_bin').has(oldBin.recordId), true);
    const purgedCount = await autoPurgeExpiredRecycleBin('user_a');
    assert.equal(purgedCount, 1);

    assert.equal(bucketFor('user_a', 'recycle_bin').has(oldBin.recordId), false);
    assert.equal(bucketFor('user_a', 'notes').has(noteExpired.id), false);
    assert.equal(getStoredNotes().some((n) => n.id === noteExpired.id), false);

    const remainingActive = getRecycleBinItems({ uid: 'user_a' });
    assert.equal(remainingActive.length, 1);
    assert.equal(remainingActive[0].originalDocumentId, freshNote.id);
    assert.equal(bucketFor('user_a', 'recycle_bin').has(remainingActive[0].recordId), true);

    // 5. Hamro Pasal customer + cascade child delete permanently clears Firebase hamroPasal docs too
    const shop = pasalStorage.saveShop({
      id: 'shop_cloud',
      shopName: 'Cloud Pasal',
      ownerName: 'Gita',
      businessType: 'kirana',
      currency: 'NPR',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    } as any, true);
    const cust = pasalStorage.findOrCreateCustomer('Kamala', '9801234567', shop.id);
    await new Promise((r) => setTimeout(r, 30));
    await syncEngine.flushPendingQueue('user_a');
    assert.equal(bucketFor('user_a', 'hamroPasal').has(`customer_${cust.id}`), true);

    pasalStorage.deleteCustomer(shop.id, cust.id);
    await new Promise((r) => setTimeout(r, 30));
    await syncEngine.flushPendingQueue('user_a');
    assert.equal(bucketFor('user_a', 'hamroPasal').has(`customer_${cust.id}`), false);

    const pasalBinItem = getRecycleBinItems({ uid: 'user_a' }).find(
      (r) => r.originalDocumentId === cust.id
    );
    assert.ok(pasalBinItem);
    await deleteForeverFromRecycleBin(pasalBinItem!.recordId, { uid: 'user_a' });
    assert.equal(bucketFor('user_a', 'recycle_bin').has(pasalBinItem!.recordId), false);
    assert.equal(bucketFor('user_a', 'hamroPasal').has(`customer_${cust.id}`), false);

    // 6. Remote Firestore document removal (`isDelete = true`) removes item from local Recycle Bin without false 'restored'
    const remoteBin = moveToRecycleBin({
      originalCollection: 'notes',
      originalDocumentId: 'note_remote_del',
      originalSubType: 'note',
      recordName: 'Remote Deleted',
      recordType: 'Note',
      originalModule: 'Notebook',
      originalData: { id: 'note_remote_del', title: 'Remote Deleted' },
      explicitUid: 'user_a',
    });
    applyRemoteRecycleBinEnvelope('user_a', remoteBin.recordId, { ...remoteBin }, true);
    assert.equal(
      getRecycleBinItems({ uid: 'user_a', includeAllStatuses: true }).some(
        (r) => r.recordId === remoteBin.recordId
      ),
      false
    );
  } finally {
    syncEngine.setFirestoreTransportForTesting(null);
    syncEngine.stopLiveMultiDeviceSync();
    (globalThis as any).__GHAULE_OFFLINE_TEST__ = true;
  }
});

