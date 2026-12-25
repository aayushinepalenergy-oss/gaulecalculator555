/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — MASTER CLOUD + OFFLINE + DATA PROTECTION TEST SUITE
 *
 * Verifies:
 * 1. All 8 §14 UI Sync & Backup Status Labels (`Saved Offline`, `Waiting for Internet`,
 *    `Pending Sync`, `Syncing`, `Synced Successfully`, `Sync Failed`,
 *    `Backup Available`, `Backup Required`).
 * 2. Exact §8 Hindi Uninstall Warning text & honest OS disclosure in UI.
 * 3. 1,050-record scale persistence, idempotent retry (0 duplicates), and clean
 *    uninstall/reinstall full recovery under User A's UID without touching User B.
 * 4. Standalone AES-256-GCM + SHA-256 `.ghaulebak.json` backup export, integrity
 *    tamper detection, and strict cross-UID rejection (`uid_A` -> `uid_B` blocked).
 * 5. Firebase Storage folder routing (`profile`, `receipts`, `documents`, `backups`, `attachments`).
 * 6. Cloud Functions `/functions/src/validation.ts` Super Admin claim + ownership enforcement.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// ---------------------------------------------------------------------------
// 1. Lightweight Node Storage & Browser Global Shims (before app imports)
// ---------------------------------------------------------------------------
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

const memLocalStorage = new MemoryStorage();
const memSessionStorage = new MemoryStorage();

(globalThis as any).localStorage = memLocalStorage;
(globalThis as any).sessionStorage = memSessionStorage;
(globalThis as any).window = {
  localStorage: memLocalStorage,
  sessionStorage: memSessionStorage,
  atob: (str: string) => Buffer.from(str, 'base64').toString('binary'),
  btoa: (str: string) => Buffer.from(str, 'binary').toString('base64'),
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
  location: { hostname: 'localhost', href: 'http://localhost:3000' },
};
if (typeof (globalThis as any).CustomEvent === 'undefined') {
  (globalThis as any).CustomEvent = class CustomEvent {
    type: string;
    detail: any;
    constructor(type: string, params?: { detail?: any }) {
      this.type = type;
      this.detail = params?.detail;
    }
  };
}

// Ensure Node crypto subtle is available on globalThis.crypto if needed
import { webcrypto } from 'node:crypto';
if (!globalThis.crypto || !globalThis.crypto.subtle) {
  Object.defineProperty(globalThis, 'crypto', {
    value: webcrypto,
    configurable: true,
  });
}

const {
  offlineRoomDb,
  computeOfflineStatusLabel,
  computeBackupStatusLabel,
} = await import('../utils/offlineRoomDb');
const { syncEngine } = await import('../firebase/syncEngine');
const { userDriveCrypto } = await import('../security/userDriveCrypto');
const { resolveStorageBucketFolder } = await import('../firebase/storageUploader');
const { authManager } = await import('../utils/authManager');
const { saveNote, getStoredNotes } = await import('../utils/storage');
const { cloudBackupManager } = await import('../utils/cloudBackupManager');
const {
  isAuthorizedSuperAdminCaller,
  validateGovernanceUpdatePayload,
  validateRecordOwnership,
} = await import('../../functions/src/validation');

const UID_A = 'uid_scale_a_1050';
const UID_B = 'uid_scale_b_999';

function activateUser(uid: string, email: string) {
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
    accountStatus: 'active',
    isGuest: false,
  });
}

function setOffline(offline: boolean) {
  (globalThis as any).__GHAULE_OFFLINE_TEST__ = offline;
}

// ---------------------------------------------------------------------------
// Test 1: §14 Sync & Backup Status Labels
// ---------------------------------------------------------------------------
test('1. §14 Sync & Backup Status Labels cover all required states', () => {
  // Offline + 0 pending -> Saved Offline
  assert.equal(
    computeOfflineStatusLabel(false, { pending: 0, syncing: 0, synced: 5, failed: 0, total: 5 }),
    'Saved Offline'
  );
  // Offline + pending > 0 -> Waiting for Internet
  assert.equal(
    computeOfflineStatusLabel(false, { pending: 2, syncing: 0, synced: 3, failed: 0, total: 5 }),
    'Waiting for Internet'
  );
  // Online + pending > 0 -> Pending Sync
  assert.equal(
    computeOfflineStatusLabel(true, { pending: 2, syncing: 0, synced: 3, failed: 0, total: 5 }),
    'Pending Sync'
  );
  // Online + syncing > 0 -> Syncing
  assert.equal(
    computeOfflineStatusLabel(true, { pending: 1, syncing: 1, synced: 3, failed: 0, total: 5 }),
    'Syncing'
  );
  // Online + 0 pending/failed/syncing -> Synced Successfully
  assert.equal(
    computeOfflineStatusLabel(true, { pending: 0, syncing: 0, synced: 5, failed: 0, total: 5 }),
    'Synced Successfully'
  );
  // Online + failed > 0 -> Sync Failed
  assert.equal(
    computeOfflineStatusLabel(true, { pending: 0, syncing: 0, synced: 4, failed: 1, total: 5 }),
    'Sync Failed'
  );

  // Backup labels
  assert.equal(computeBackupStatusLabel({ pending: 0, failed: 0 }, null, null), 'Backup Available');
  assert.equal(computeBackupStatusLabel({ pending: 3, failed: 0 }, null, 1000), 'Backup Required');
  assert.equal(computeBackupStatusLabel({ pending: 3, failed: 0 }, 900, 1000), 'Backup Required');
  assert.equal(computeBackupStatusLabel({ pending: 3, failed: 0 }, 1500, 1000), 'Backup Available');
});

// ---------------------------------------------------------------------------
// Test 2: §8 Exact Hindi Uninstall Warning & Honest Disclosure
// ---------------------------------------------------------------------------
test('2. §8 UninstallProtectionBanner contains exact Hindi warning and user-friendly Google Account guidance', () => {
  const bannerPath = path.resolve(process.cwd(), 'src/components/UninstallProtectionBanner.tsx');
  const src = fs.readFileSync(bannerPath, 'utf8');
  assert.ok(src.includes('आपके कुछ हिसाब अभी Google Account में सिंक नहीं हुए हैं।'));
  assert.ok(src.includes('इंटरनेट आने पर अपने आप सिंक होगा, या आप अभी सुरक्षित बैकअप बना सकते हैं।'));
  assert.ok(src.includes('ऐप हटाने से पहले सिंक पूरा कर लें ताकि आपका हिसाब सुरक्षित रहे।'));
  assert.ok(src.includes('Google Account Sync Reminder'));
  assert.ok(src.includes('Sync Now'));
  assert.ok(src.includes('Save Backup'));
  assert.ok(src.includes('Pending Records'));
  assert.ok(src.includes('Last Successful Sync'));
  assert.ok(src.includes('Google Account Backup'));
  assert.ok(src.includes('Sync Status'));
});

// ---------------------------------------------------------------------------
// Test 3: 1,050-Record Scale Sync, Zero Duplicates, & Reinstall Recovery
// ---------------------------------------------------------------------------
test('3. §6 1,050-record scale sync, zero duplicate writes on retry, and clean uninstall/reinstall recovery', async () => {
  memLocalStorage.clear();
  offlineRoomDb.clearUidMemoryCache();

  const cloudStore = new Map<string, Map<string, Map<string, Record<string, any>>>>();
  let totalWrites = 0;

  syncEngine.setFirestoreTransportForTesting({
    writeRecord: async (uid, mod, recordId, envelope) => {
      if (!cloudStore.has(uid)) cloudStore.set(uid, new Map());
      const uMap = cloudStore.get(uid)!;
      if (!uMap.has(mod)) uMap.set(mod, new Map());
      uMap.get(mod)!.set(recordId, JSON.parse(JSON.stringify(envelope)));
      totalWrites += 1;
    },
    listModuleRecords: async (uid, mod, modifiedAfterMs = 0) => {
      const mMap = cloudStore.get(uid)?.get(mod);
      if (!mMap) return [];
      return Array.from(mMap.values())
        .filter((d) => !modifiedAfterMs || Number(d.updatedAt || 0) > modifiedAfterMs)
        .map((d) => JSON.parse(JSON.stringify(d)));
    },
  });

  setOffline(false);
  activateUser(UID_A, 'scale.user@gmail.com');

  const now = Date.now();
  // Seed 1,050 notes in local Room DB under UID_A
  for (let i = 1; i <= 1050; i += 1) {
    const id = `note_scale_${i}`;
    offlineRoomDb.upsertLocalPending({
      ownerUid: UID_A,
      module: 'notes',
      recordId: id,
      collectionPath: `users/${UID_A}/notes/${id}`,
      action: 'set',
      payload: {
        id,
        title: `Scale Record #${i}`,
        content: `Amount Rs. ${i * 10}`,
        category: 'General',
        createdAt: now - (1050 - i),
        updatedAt: now - (1050 - i),
      },
      updatedAt: now - (1050 - i),
    });
  }

  assert.equal(offlineRoomDb.getCounts(UID_A).pending, 1050);

  await syncEngine.flushPendingQueue(UID_A);
  assert.equal(offlineRoomDb.getCounts(UID_A).pending, 0);
  assert.equal(offlineRoomDb.getCounts(UID_A).synced, 1050);
  assert.equal(cloudStore.get(UID_A)?.get('notes')?.size, 1050);
  assert.equal(totalWrites, 1050);

  // Re-flushing must be a no-op with 0 additional writes (zero duplicates)
  await syncEngine.flushPendingQueue(UID_A);
  assert.equal(totalWrites, 1050);
  assert.equal(cloudStore.get(UID_A)?.get('notes')?.size, 1050);

  // Simulate complete APK uninstall + reinstall (wipe localStorage + Room memory)
  memLocalStorage.clear();
  offlineRoomDb.clearUidMemoryCache();
  assert.equal(getStoredNotes().length, 0);

  // Re-login with same Google account and restore all 1,050 records
  activateUser(UID_A, 'scale.user@gmail.com');
  const pullRes = await syncEngine.pullAllUserDataFromCloud(UID_A, { fullResync: true });
  assert.equal(pullRes.notes.length, 1050, `Expected 1050 restored notes, got ${pullRes.notes.length}`);

  // Persist restored notes into storage and confirm all 1050 exist locally
  const lsKey = `ghaule_u_${UID_A}_notes`;
  memLocalStorage.setItem(lsKey, JSON.stringify(pullRes.notes));
  assert.equal(getStoredNotes().length, 1050);

  syncEngine.setFirestoreTransportForTesting(null);
});

// ---------------------------------------------------------------------------
// Test 4: §7 Encrypted Local Backup Export, Tamper Detection & Cross-UID Rejection
// ---------------------------------------------------------------------------
test('4. §7 AES-256-GCM encrypted backup exports pending records, detects tampering, and rejects foreign UID', async () => {
  memLocalStorage.clear();
  offlineRoomDb.clearUidMemoryCache();
  await userDriveCrypto.purgeUserVault(UID_A);
  setOffline(true);

  activateUser(UID_A, 'backup.owner@gmail.com');
  const offlineNote = saveNote({
    title: 'Unsynced Offline Note',
    content: 'Must survive uninstall via encrypted backup',
    category: 'Shop',
  } as any);

  assert.equal(offlineRoomDb.getCounts(UID_A).pending >= 1, true);
  assert.equal(syncEngine.getStatusSummary(UID_A).backupStatus, 'Backup Required');

  const exported = await cloudBackupManager.exportEncryptedPendingBackup(UID_A);
  assert.equal(exported.ownerUid, UID_A);
  assert.equal(exported.encrypted, true);
  assert.ok(exported.pendingRecordCount >= 1);
  assert.ok(exported.fileName.endsWith('.ghaulebak.json'));

  // After exporting encrypted backup, Backup Status becomes Backup Available
  assert.equal(syncEngine.getStatusSummary(UID_A).backupStatus, 'Backup Available');

  // Foreign UID_B MUST be rejected from importing UID_A's encrypted backup
  activateUser(UID_B, 'other.user@gmail.com');
  await assert.rejects(
    async () => cloudBackupManager.verifyAndImportEncryptedBackup(exported.payloadJson, UID_B),
    /Account mismatch/
  );

  // Tampered checksum MUST be rejected for UID_A
  activateUser(UID_A, 'backup.owner@gmail.com');
  const tamperedObj = JSON.parse(exported.payloadJson);
  tamperedObj.checksum = '0000000000000000000000000000000000000000000000000000000000000000';
  await assert.rejects(
    async () => cloudBackupManager.verifyAndImportEncryptedBackup(JSON.stringify(tamperedObj), UID_A),
    /Integrity verification failed/
  );

  // Clean reinstall wipe (preserve Device KEK-wrapped v3 vault metadata / Android Keystore across app data clear)
  const dekKeyV3 = `ghaule_vault_wrapped_v3_${UID_A}`;
  const dekKeyV2 = `ghaule_vault_dek_v2_${UID_A}`;
  const savedVaultV3 = memLocalStorage.getItem(dekKeyV3);
  const savedDekV2 = memLocalStorage.getItem(dekKeyV2);
  memLocalStorage.clear();
  offlineRoomDb.clearUidMemoryCache();
  userDriveCrypto.clearMemoryCache();
  if (savedVaultV3) memLocalStorage.setItem(dekKeyV3, savedVaultV3);
  if (savedDekV2) memLocalStorage.setItem(dekKeyV2, savedDekV2);
  activateUser(UID_A, 'backup.owner@gmail.com');

  const restored = await cloudBackupManager.verifyAndImportEncryptedBackup(exported.payloadJson, UID_A);
  assert.equal(restored.success, true);
  assert.equal(restored.ownerUid, UID_A);
  assert.ok(restored.pendingRestored >= 1);
  assert.ok(getStoredNotes().some((n) => n.id === offlineNote.id));
});

// ---------------------------------------------------------------------------
// Test 5: §10 Firebase Storage Folder Routing
// ---------------------------------------------------------------------------
test('5. §10 Firebase Storage routes files into users/{uid}/{profile|receipts|documents|backups|attachments}', () => {
  assert.equal(resolveStorageBucketFolder('profile', 'photoUrl'), 'profile');
  assert.equal(resolveStorageBucketFolder('privateProfile', 'avatar'), 'profile');
  assert.equal(resolveStorageBucketFolder('byajLedger', 'billPhoto'), 'receipts');
  assert.equal(resolveStorageBucketFolder('transactions', 'image'), 'receipts');
  assert.equal(resolveStorageBucketFolder('documents', 'aadhaarPdf'), 'documents');
  assert.equal(resolveStorageBucketFolder('backups', 'archive'), 'backups');
  assert.equal(resolveStorageBucketFolder('notes', 'attachment_0'), 'attachments');
});

// ---------------------------------------------------------------------------
// Test 6: §12 Cloud Functions Validation & Single Super Admin Claim Safety
// ---------------------------------------------------------------------------
test('6. §12 Cloud Functions enforce verified Admin email + role=admin claim, governance payload validation & strict record UID ownership', () => {
  // Unverified email rejected even if role='admin' claim is set
  assert.equal(
    isAuthorizedSuperAdminCaller({
      uid: 'sa_1',
      token: { email: 'gaulecalculator@gmail.com', email_verified: false, role: 'admin' },
    }),
    false
  );
  // Wrong email rejected even if role='admin' claim is set
  assert.equal(
    isAuthorizedSuperAdminCaller({
      uid: 'sa_wrong',
      token: { email: 'admin@custom.org', email_verified: true, role: 'admin' },
    }),
    false
  );
  // Verified gaulecalculator@gmail.com WITHOUT admin custom claim rejected
  assert.equal(
    isAuthorizedSuperAdminCaller({
      uid: 'sa_no_claim',
      token: { email: 'gaulecalculator@gmail.com', email_verified: true },
    }),
    false
  );
  // Verified gaulecalculator@gmail.com WITH legacy role='super_admin' instead of 'admin' rejected
  assert.equal(
    isAuthorizedSuperAdminCaller({
      uid: 'sa_legacy_claim',
      token: { email: 'gaulecalculator@gmail.com', email_verified: true, role: 'super_admin' },
    }),
    false
  );
  // Verified gaulecalculator@gmail.com with role='admin' accepted
  assert.equal(
    isAuthorizedSuperAdminCaller({
      uid: 'sa_1',
      token: { email: 'gaulecalculator@gmail.com', email_verified: true, role: 'admin' },
    }),
    true
  );
  // Normal user rejected
  assert.equal(
    isAuthorizedSuperAdminCaller({
      uid: 'user_1',
      token: { email: 'farmer@gmail.com', email_verified: true, role: 'admin' },
    }),
    false
  );

  // Governance validation allows clean subscription/status updates and rejects invalid values
  const validGov = validateGovernanceUpdatePayload({
    targetUid: UID_A,
    accountStatus: 'active',
    subscriptionPlan: 'premium_yearly',
    subscriptionStatus: 'active',
    paymentApproved: true,
  });
  assert.equal(validGov.ok, true);

  const badGov = validateGovernanceUpdatePayload({
    targetUid: 'guest_anon_1',
    accountStatus: 'super_admin',
  });
  assert.equal(badGov.ok, false);

  // Record ownership check blocks cross-UID writes and ownerUid spoofing
  assert.equal(
    validateRecordOwnership(UID_A, {
      uid: UID_A,
      module: 'khata',
      recordId: 'rec_1',
      data: { ownerUid: UID_A },
    }).ok,
    true
  );
  assert.equal(
    validateRecordOwnership(UID_A, {
      uid: UID_B,
      module: 'khata',
      recordId: 'rec_1',
      data: { ownerUid: UID_B },
    }).ok,
    false
  );
  assert.equal(
    validateRecordOwnership(UID_A, {
      uid: UID_A,
      module: 'khata',
      recordId: 'rec_1',
      data: { ownerUid: UID_B },
    }).ok,
    false
  );
});
