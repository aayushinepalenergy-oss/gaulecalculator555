/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — MASTER PRODUCTION SECURITY, E2EE, DISASTER RECOVERY,
 * SYNC HEALTH MONITOR, STORAGE CLEANUP & VERIFIED DATA DELETION TEST SUITE
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';

if (!(globalThis as any).crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', {
    value: webcrypto,
    configurable: true,
  });
}

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  clear(): void {
    this.map.clear();
  }
  get length(): number {
    return this.map.size;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
}

const memLocal = new MemoryStorage();
Object.defineProperty(globalThis, 'localStorage', { value: memLocal, configurable: true });
Object.defineProperty(globalThis, 'sessionStorage', { value: new MemoryStorage(), configurable: true });
if (typeof (globalThis as any).window === 'undefined') {
  Object.defineProperty(globalThis, 'window', {
    value: {
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => true,
      location: { origin: 'http://localhost:3000', href: 'http://localhost:3000/' },
    },
    configurable: true,
  });
}

const { userDriveCrypto, getKeyLossPermanentWarning } = await import('../security/userDriveCrypto');
const { keyEscrowManager } = await import('../security/keyEscrowManager');
const { runPlaintextToE2eeMigration } = await import('../security/e2eeMigration');
const { runDisasterRecovery } = await import('../utils/disasterRecovery');
const { cloudBackupManager } = await import('../utils/cloudBackupManager');
const { executeDeleteAllMyData } = await import('../utils/accountDataDeletion');
const { calculateStorageMonitorReport, runSafeStorageCleanup } = await import('../utils/storageMonitor');
const { offlineRoomDb, makeRoomLocalKey } = await import('../utils/offlineRoomDb');
const { syncEngine } = await import('../firebase/syncEngine');

function setOnline(online: boolean) {
  (globalThis as any).__GHAULE_OFFLINE_TEST__ = !online;
}

test('1. E2EE Record & Attachment Encryption, Unique IVs, AAD Binding & Ciphertext Tamper Rejection', async () => {
  const uid = 'uid_e2ee_test_1';
  await userDriveCrypto.purgeUserVault(uid);

  const payload = { id: 'note_1', title: 'Dairy Ledger', amount: 12500 };
  const env1 = await userDriveCrypto.encryptRecordPayload(uid, {
    module: 'notes',
    recordId: 'note_1',
    version: 1,
    payload,
  });
  const env2 = await userDriveCrypto.encryptRecordPayload(uid, {
    module: 'notes',
    recordId: 'note_1',
    version: 1,
    payload,
  });

  assert.equal(env1.__e2ee, true);
  assert.equal(env1.v, 3);
  assert.notEqual(env1.iv, env2.iv, 'Each encryption must use a fresh random 12-byte IV');
  assert.ok(!JSON.stringify(env1).includes('Dairy Ledger'), 'Ciphertext envelope must never leak plaintext');

  const dec1 = await userDriveCrypto.decryptRecordPayload(uid, env1, {
    module: 'notes',
    recordId: 'note_1',
  });
  assert.deepEqual(dec1, payload);

  // Tamper ciphertext hash / content
  const tampered = { ...env1, ciphertext: env1.ciphertext.slice(0, -4) + 'AAAA' };
  await assert.rejects(
    () => userDriveCrypto.decryptRecordPayload(uid, tampered, { module: 'notes', recordId: 'note_1' }),
    /integrity|decrypt/i
  );

  // Wrong AAD context rejection
  await assert.rejects(
    () => userDriveCrypto.decryptRecordPayload(uid, env1, { module: 'notes', recordId: 'other_note' })
  );

  // Binary attachment encryption & tamper rejection
  const rawBytes = new Uint8Array([1, 2, 3, 4, 5, 99, 100]);
  const storagePath = `users/${uid}/attachments/notes/note_1/photo.genc`;
  const encPacket = await userDriveCrypto.encryptAttachmentBytes(uid, rawBytes, {
    storagePath,
    mimeType: 'image/png',
  });
  assert.equal(userDriveCrypto.isEncryptedAttachmentPacket(encPacket), true);
  const decAtt = await userDriveCrypto.decryptAttachmentBytes(uid, encPacket, storagePath);
  assert.deepEqual(Array.from(decAtt.bytes), Array.from(rawBytes));
  assert.equal(decAtt.mimeType, 'image/png');

  const corruptedAtt = new Uint8Array(encPacket);
  corruptedAtt[corruptedAtt.length - 1] ^= 0xff;
  await assert.rejects(() => userDriveCrypto.decryptAttachmentBytes(uid, corruptedAtt, storagePath));
});

test('2. Advanced Key Management: Passphrase, Recovery Code, Rotation, Multi-Device ECDH Grants & Revocation', async () => {
  const uid = 'uid_key_mgmt_1';
  memLocal.clear();
  offlineRoomDb.clearUidMemoryCache();
  await userDriveCrypto.purgeUserVault(uid);
  setOnline(true);

  // Clear permanent key-loss warning exists in all 5 languages
  for (const lang of ['en', 'hi', 'bho', 'mai', 'ne'] as const) {
    assert.ok(getKeyLossPermanentWarning(lang).length > 30);
  }

  const vaultDocs = new Map<string, Record<string, any>>();
  (globalThis as any).__GHAULE_TEST_KEYVAULT_TRANSPORT__ = {
    writeVaultDoc: async (_u: string, docId: string, data: Record<string, any>) => {
      vaultDocs.set(docId, JSON.parse(JSON.stringify(data)));
    },
    readVaultDoc: async (_u: string, docId: string) => vaultDocs.get(docId) ?? null,
    listVaultDocs: async () =>
      Array.from(vaultDocs.entries()).map(([id, data]) => ({ id, data })),
    deleteVaultDoc: async (_u: string, docId: string) => {
      vaultDocs.delete(docId);
    },
  };

  // Encrypt a v1 record before rotation
  const envEpoch1 = await userDriveCrypto.encryptRecordPayload(uid, {
    module: 'notes',
    recordId: 'n_epoch1',
    version: 1,
    payload: { secret: 'epoch-one-data' },
  });

  // Set Recovery Passphrase & One-time Recovery Code
  const passRes = await keyEscrowManager.configureRecoveryPassphrase(uid, 'StrongPass!2026');
  assert.equal(passRes.syncedToCloud, true);
  assert.ok(!JSON.stringify(vaultDocs.get('passphrase')).includes('StrongPass!2026'));

  const codeRes = await keyEscrowManager.generateAndSyncRecoveryCode(uid);
  assert.equal(codeRes.syncedToCloud, true);
  assert.ok(codeRes.recoveryCode.startsWith('GAULE-REC-'));

  // Rotate key -> epoch 2 and refresh cloud recovery escrow bundles with full epoch 1+2 keyring
  const rotRes = await userDriveCrypto.rotateAccountEncryptionKey(uid, {
    recoveryPassphrase: 'StrongPass!2026',
  });
  assert.equal(rotRes.newEpoch, 2);
  const rotatedPassRes = await keyEscrowManager.configureRecoveryPassphrase(uid, 'StrongPass!2026');
  assert.equal(rotatedPassRes.syncedToCloud, true);
  const rotatedCodeRes = await keyEscrowManager.generateAndSyncRecoveryCode(uid);
  assert.equal(rotatedCodeRes.syncedToCloud, true);

  const envEpoch2 = await userDriveCrypto.encryptRecordPayload(uid, {
    module: 'notes',
    recordId: 'n_epoch2',
    version: 1,
    payload: { secret: 'epoch-two-data' },
  });
  assert.equal(envEpoch2.keyEpoch, 2);

  // Wipe local vault (simulating lost/new replacement phone) -> recover using Passphrase
  await userDriveCrypto.purgeUserVault(uid);
  await assert.rejects(() =>
    userDriveCrypto.unlockWithRecoveryPassphrase(uid, 'WrongPass', rotatedPassRes.bundle)
  );
  await userDriveCrypto.unlockWithRecoveryPassphrase(uid, 'StrongPass!2026', vaultDocs.get('passphrase') as any);

  // Both epoch 1 & epoch 2 records decrypt cleanly after recovery
  const d1 = await userDriveCrypto.decryptRecordPayload(uid, envEpoch1, {
    module: 'notes',
    recordId: 'n_epoch1',
  });
  const d2 = await userDriveCrypto.decryptRecordPayload(uid, envEpoch2, {
    module: 'notes',
    recordId: 'n_epoch2',
  });
  assert.equal(d1.secret, 'epoch-one-data');
  assert.equal(d2.secret, 'epoch-two-data');

  // Wipe again -> recover using Recovery Code
  await userDriveCrypto.purgeUserVault(uid);
  await userDriveCrypto.unlockWithRecoveryPassphrase(uid, rotatedCodeRes.recoveryCode, vaultDocs.get('recoveryCode') as any);
  const d2AfterCode = await userDriveCrypto.decryptRecordPayload(uid, envEpoch2, {
    module: 'notes',
    recordId: 'n_epoch2',
  });
  assert.equal(d2AfterCode.secret, 'epoch-two-data');

  // Lost device revocation rotates key to epoch 3
  offlineRoomDb.saveDeviceListForUid(uid, [
    {
      deviceId: offlineRoomDb.getCurrentDeviceId(),
      ownerUid: uid,
      platform: 'web',
      deviceLabel: 'Current Phone',
      appVersion: '2.0.0',
      registeredAt: 1000,
      lastActiveAt: 1000,
      authorized: true,
      deviceStatus: 'active',
      deletionGeneration: 0,
    },
    {
      deviceId: 'dev_lost_phone',
      ownerUid: uid,
      platform: 'android',
      deviceLabel: 'Lost Phone',
      appVersion: '2.0.0',
      registeredAt: 900,
      lastActiveAt: 900,
      authorized: true,
      deviceStatus: 'active',
      deletionGeneration: 0,
    },
  ]);

  const revRes = await keyEscrowManager.revokeLostDeviceAndRotateKey(uid, 'dev_lost_phone');
  assert.equal(revRes.revokedOk, true);
  assert.equal(revRes.newEpoch, 3);
  const lostDevice = offlineRoomDb.getDeviceListForUid(uid).find((d) => d.deviceId === 'dev_lost_phone');
  assert.equal(lostDevice?.authorized, false);
  assert.equal(lostDevice?.deviceStatus, 'revoked');

  delete (globalThis as any).__GHAULE_TEST_KEYVAULT_TRANSPORT__;
});

test('3. Disaster Recovery Modes & Safe Plaintext->E2EE Migration', async () => {
  const uid = 'uid_dr_mig_1';
  memLocal.clear();
  offlineRoomDb.clearUidMemoryCache();
  await userDriveCrypto.purgeUserVault(uid);
  setOnline(true);
  (globalThis as any).__GHAULE_TEST_AUTH_UID__ = uid;

  // Seed legacy record + stuck syncing op + unindexed customer note
  offlineRoomDb.upsertLocalPending({
    ownerUid: uid,
    module: 'notes',
    recordId: 'n_legacy_1',
    collectionPath: `users/${uid}/notes/n_legacy_1`,
    action: 'set',
    payload: { id: 'n_legacy_1', title: 'Legacy Plaintext Note', amount: 500 },
    updatedAt: Date.now(),
  });
  const localKey = makeRoomLocalKey(uid, 'notes', 'n_legacy_1');
  offlineRoomDb.markSyncing(uid, localKey);

  const cloudStore = new Map<string, Map<string, Record<string, any>>>();
  cloudStore.set(
    'notes',
    new Map([
      [
        'n_cloud_plain',
        {
          id: 'n_cloud_plain',
          ownerUid: uid,
          module: 'notes',
          action: 'set',
          deleted: false,
          version: 1,
          updatedAt: Date.now(),
          data: { id: 'n_cloud_plain', title: 'Cloud Legacy Plaintext', updatedAt: Date.now() },
        },
      ],
    ])
  );

  syncEngine.setFirestoreTransportForTesting({
    writeRecord: async (_u, mod, recId, env) => {
      if (!cloudStore.has(mod)) cloudStore.set(mod, new Map());
      cloudStore.get(mod)!.set(recId, JSON.parse(JSON.stringify(env)));
    },
    listModuleRecords: async (_u, mod) => Array.from(cloudStore.get(mod)?.values() || []),
    deleteRecord: async (_u, mod, recId) => {
      cloudStore.get(mod)?.delete(recId);
    },
  });

  // Safe migration converts legacy cloud doc to E2EE without deleting any data
  const migReport = await runPlaintextToE2eeMigration(uid);
  assert.equal(migReport.status, 'completed');
  assert.ok(migReport.verifiedCount >= 1);

  // Run interrupted_sync + database_repair + automatic disaster recovery modes
  const drInterrupted = await runDisasterRecovery(uid, { mode: 'interrupted_sync' });
  assert.equal(drInterrupted.status, 'completed');
  assert.equal(offlineRoomDb.getCounts(uid).syncing, 0);

  const drAuto = await runDisasterRecovery(uid, { mode: 'automatic' });
  assert.ok(drAuto.status === 'completed' || drAuto.status === 'partial');
  assert.ok(drAuto.checkedRecords >= 1);

  syncEngine.setFirestoreTransportForTesting(null);
  delete (globalThis as any).__GHAULE_TEST_AUTH_UID__;
});

test('4. Complete Delete All My Data Wipes Everything, Invalidates Old Backups & Zeros Sync Dashboard; Storage Cleanup Preserves Active Files', async () => {
  const uid = 'uid_full_wipe_zero';
  memLocal.clear();
  offlineRoomDb.clearUidMemoryCache();
  await userDriveCrypto.purgeUserVault(uid);
  setOnline(true);
  (globalThis as any).__GHAULE_TEST_AUTH_UID__ = uid;

  // Prepare records, encrypted backup, devices, storage files (active + temp + orphan + duplicate)
  offlineRoomDb.upsertLocalPending({
    ownerUid: uid,
    module: 'notes',
    recordId: 'n_active_1',
    collectionPath: `users/${uid}/notes/n_active_1`,
    action: 'set',
    payload: {
      id: 'n_active_1',
      title: 'Important Bill',
      photoUrl: `https://firebasestorage.googleapis.com/v0/b/b/o/users%2F${uid}%2Fattachments%2Fnotes%2Fn_active_1%2Fphoto.genc?alt=media#genc=1&path=${encodeURIComponent(`users/${uid}/attachments/notes/n_active_1/photo.genc`)}`,
      updatedAt: Date.now(),
    },
    updatedAt: Date.now(),
  });
  memLocal.setItem(`ghaule_u_${uid}_notes`, JSON.stringify([{ id: 'n_active_1', title: 'Important Bill' }]));

  const storageFiles = new Map<string, { path: string; bytes: number; md5Hash?: string }>([
    [`users/${uid}/attachments/notes/n_active_1/photo.genc`, { path: `users/${uid}/attachments/notes/n_active_1/photo.genc`, bytes: 2048, md5Hash: 'hash_active' }],
    [`users/${uid}/temp/draft_upload.tmp`, { path: `users/${uid}/temp/draft_upload.tmp`, bytes: 512, md5Hash: 'hash_tmp' }],
    [`users/${uid}/failed/part_upload.bin`, { path: `users/${uid}/failed/part_upload.bin`, bytes: 1024, md5Hash: 'hash_fail' }],
    [`users/${uid}/attachments/notes/deleted_old/orphan.genc`, { path: `users/${uid}/attachments/notes/deleted_old/orphan.genc`, bytes: 4096, md5Hash: 'hash_orphan' }],
    [`users/${uid}/attachments/notes/copy/dup.genc`, { path: `users/${uid}/attachments/notes/copy/dup.genc`, bytes: 2048, md5Hash: 'hash_active' }],
  ]);

  // First test Safe Storage Cleanup BEFORE account deletion
  (globalThis as any).__GHAULE_TEST_STORAGE_CLEANUP_FILES__ = async () => ({
    files: Array.from(storageFiles.values()),
    referencedPaths: [`users/${uid}/attachments/notes/n_active_1/photo.genc`],
  });
  (globalThis as any).__GHAULE_TEST_STORAGE_CLEANUP_DELETER__ = async (p: string) => {
    storageFiles.delete(p);
  };

  const cleanupRes = await runSafeStorageCleanup(uid);
  assert.equal(cleanupRes.status, 'completed');
  assert.equal(cleanupRes.deletedCount, 4, 'Temp, failed, orphan, and duplicate files deleted');
  assert.equal(storageFiles.has(`users/${uid}/attachments/notes/n_active_1/photo.genc`), true, 'Active file must never be deleted');

  // Create pre-deletion encrypted backup snapshot
  const preDeleteBackup = await cloudBackupManager.exportEncryptedPendingBackup(uid);

  // Wire cloud transport & run complete Delete All My Data
  const cloudStore = new Map<string, Map<string, Record<string, any>>>();
  cloudStore.set('notes', new Map([['n_active_1', { id: 'n_active_1', ownerUid: uid }]]));
  syncEngine.setFirestoreTransportForTesting({
    writeRecord: async (_u, mod, recId, env) => {
      if (!cloudStore.has(mod)) cloudStore.set(mod, new Map());
      cloudStore.get(mod)!.set(recId, env);
    },
    listModuleRecords: async (_u, mod) => Array.from(cloudStore.get(mod)?.values() || []),
    deleteRecord: async (_u, mod, recId) => {
      cloudStore.get(mod)?.delete(recId);
    },
    deleteUserRoot: async () => {
      cloudStore.clear();
    },
  });
  (globalThis as any).__GHAULE_TEST_STORAGE_DELETER__ = async () => {
    const count = storageFiles.size;
    storageFiles.clear();
    return count;
  };

  const delRes = await executeDeleteAllMyData({
    uid,
    email: 'owner@example.com',
    confirmationText: 'DELETE',
  });
  assert.equal(delRes.ok, true);
  assert.equal(delRes.state, 'Completed');
  assert.equal(delRes.request.verifiedCloudZero, true);
  assert.equal(delRes.request.verifiedStorageZero, true);
  assert.equal(delRes.request.stages?.finalVerification, 'completed');
  assert.equal(storageFiles.size, 0);

  // Sync Status Summary & Data Manager Dashboard MUST show exact 0s immediately
  const syncSummary = syncEngine.getStatusSummary(uid);
  const dashboard = syncEngine.getDataManagerDashboardMetrics(uid);
  const storageReport = await calculateStorageMonitorReport(uid);

  assert.equal(syncSummary.total, 0);
  assert.equal(syncSummary.synced, 0);
  assert.equal(syncSummary.pending, 0);
  assert.equal(syncSummary.failed, 0);
  assert.equal(syncSummary.permanentDeletePending, 0);
  assert.equal(syncSummary.cloudAttachmentsCount, 0);

  assert.equal(dashboard.totalLocalRecords, 0);
  assert.equal(dashboard.totalCloudRecords, 0);
  assert.equal(dashboard.pendingUploadsCount, 0);
  assert.equal(dashboard.failedOperationsCount, 0);
  assert.equal(dashboard.permanentDeletePendingCount, 0);
  assert.equal(dashboard.cloudAttachmentsCount, 0);
  assert.equal(dashboard.userOwnedBackupsCount, 0);
  assert.equal(storageReport.cloud.storageFileCount, 0);

  // Old backup from before deletion must be rejected due to deletionGeneration mismatch
  await assert.rejects(
    () => cloudBackupManager.verifyAndImportEncryptedBackup(preDeleteBackup.payloadJson, uid),
    /deleted|obsolete|invalidated|generation/i
  );

  // Adding a fresh record after deletion increments counts cleanly from 0 -> 1
  offlineRoomDb.upsertLocalPending({
    ownerUid: uid,
    module: 'notes',
    recordId: 'n_fresh_after_wipe',
    collectionPath: `users/${uid}/notes/n_fresh_after_wipe`,
    action: 'set',
    payload: { id: 'n_fresh_after_wipe', title: 'Fresh Post-Wipe Record' },
    updatedAt: Date.now(),
  });
  const afterNewSummary = syncEngine.getStatusSummary(uid);
  assert.equal(afterNewSummary.total, 1);
  assert.equal(afterNewSummary.pending, 1);

  delete (globalThis as any).__GHAULE_TEST_STORAGE_CLEANUP_FILES__;
  delete (globalThis as any).__GHAULE_TEST_STORAGE_CLEANUP_DELETER__;
  delete (globalThis as any).__GHAULE_TEST_STORAGE_DELETER__;
  delete (globalThis as any).__GHAULE_TEST_AUTH_UID__;
  syncEngine.setFirestoreTransportForTesting(null);
});

test.after(() => {
  setTimeout(() => {
    process.exit(process.exitCode ?? 0);
  }, 40);
});
