/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * MASTER RELEASE VERIFICATION SUITE (TEST A THROUGH TEST J)
 * Validates Offline Room + Online MY Firebase Central Storage (`users/{uid}/...`)
 * + Auth-Only Google Sign-In (`profile` + `email` only) + Firebase Storage Attachments
 * + Privacy/Security Rules Governance + Android Room v1->v2 Migration Integrity.
 */

import fs from 'node:fs';
import path from 'node:path';

class MockStorage {
  private store = new Map<string, string>();
  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.store.set(key, String(value));
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
  clear(): void {
    this.store.clear();
  }
  get length(): number {
    return this.store.size;
  }
  key(index: number): string | null {
    return Array.from(this.store.keys())[index] ?? null;
  }
  dumpValues(): string {
    return Array.from(this.store.values()).join('\n');
  }
}

const mockLocalStorage = new MockStorage();
const mockSessionStorage = new MockStorage();
const windowListeners = new Map<string, Set<Function>>();

(globalThis as any).localStorage = mockLocalStorage;
(globalThis as any).sessionStorage = mockSessionStorage;
(globalThis as any).CustomEvent = class MockCustomEvent {
  type: string;
  detail: any;
  constructor(type: string, init?: { detail?: any }) {
    this.type = type;
    this.detail = init?.detail;
  }
};
(globalThis as any).window = {
  location: { hostname: 'localhost', href: 'https://appassets.androidplatform.net/' },
  localStorage: mockLocalStorage,
  sessionStorage: mockSessionStorage,
  addEventListener: (type: string, fn: Function) => {
    if (!windowListeners.has(type)) windowListeners.set(type, new Set());
    windowListeners.get(type)!.add(fn);
  },
  removeEventListener: (type: string, fn: Function) => {
    windowListeners.get(type)?.delete(fn);
  },
  dispatchEvent: (ev: any) => {
    windowListeners.get(ev?.type)?.forEach((fn) => {
      try {
        fn(ev);
      } catch {}
    });
    return true;
  },
};
(globalThis as any).document = {
  visibilityState: 'visible',
  addEventListener: () => {},
  removeEventListener: () => {},
};

function setNetworkOnline(online: boolean) {
  Object.defineProperty(globalThis, 'navigator', {
    value: { onLine: online, userAgent: 'Mozilla/5.0 Master Test Runner' },
    writable: true,
    configurable: true,
  });
}

setNetworkOnline(false);

let passed = 0;
let failed = 0;

function assert(label: string, cond: boolean, detail?: string) {
  if (cond) {
    passed += 1;
    console.log(`[PASS] ${label}`);
  } else {
    failed += 1;
    console.error(`[FAIL] ${label}${detail ? ` -> ${detail}` : ''}`);
  }
}

async function runMasterTests() {
  const { syncEngine } = await import('../firebase/syncEngine');
  const { offlineRoomDb, makeRoomLocalKey } = await import('../utils/offlineRoomDb');
  const { authManager } = await import('../utils/authManager');
  const { userDriveCrypto } = await import('../security/userDriveCrypto');
  const { saveNote, deleteNote, getStoredNotes } = await import('../utils/storage');
  const { googleAuthProvider, createGoogleLoginWithDriveProvider } = await import('../firebase/config');

  const UID_A = 'uid_master_a';
  const EMAIL_A = 'usera.master@gmail.com';
  const UID_B = 'uid_master_b';
  const EMAIL_B = 'userb.master@gmail.com';

  // Simulated MY Firebase Cloud Firestore & Firebase Storage per UID
  const firestoreUsers = new Map<string, Map<string, Map<string, Record<string, any>>>>();
  const firebaseStorageObjects = new Map<string, string>();

  let forcedWriteFailure: 'none' | '503_transient' = 'none';
  let lastIncrementalQueryAfter = -1;
  let lastListedUid = '';

  const getUserModMap = (uid: string, mod: string) => {
    if (!firestoreUsers.has(uid)) firestoreUsers.set(uid, new Map());
    if (!firestoreUsers.get(uid)!.has(mod)) firestoreUsers.get(uid)!.set(mod, new Map());
    return firestoreUsers.get(uid)!.get(mod)!;
  };

  (globalThis as any).__GHAULE_TEST_STORAGE_UPLOADER__ = async (
    uid: string,
    module: string,
    recordId: string,
    fieldName: string,
    dataUri: string
  ) => {
    const pathKey = `users/${uid}/attachments/${module}/${recordId}/${fieldName}`;
    firebaseStorageObjects.set(pathKey, dataUri);
    return `https://firebasestorage.googleapis.com/v0/b/gen-lang-client-0255150793.firebasestorage.app/o/${encodeURIComponent(pathKey)}`;
  };

  syncEngine.setFirestoreTransportForTesting({
    writeRecord: async (uid, mod, recordId, envelope) => {
      if (forcedWriteFailure === '503_transient') {
        throw new Error('503 Firestore temporarily unavailable');
      }
      if (envelope.ownerUid !== uid) {
        throw new Error('Security violation: cross-UID write rejected');
      }
      getUserModMap(uid, mod).set(recordId, envelope);
    },
    listModuleRecords: async (uid, mod, modifiedAfterMs = 0) => {
      lastListedUid = uid;
      lastIncrementalQueryAfter = modifiedAfterMs;
      const records = Array.from(getUserModMap(uid, mod).values());
      return records.filter((r) => Number(r.updatedAt || 0) > modifiedAfterMs);
    },
  });

  // Activate Account A (Google Auth identity only)
  (globalThis as any).__GHAULE_TEST_AUTH_UID__ = UID_A;
  (authManager as any).setActiveAccount({
    uid: UID_A,
    name: 'Master User A',
    email: EMAIL_A,
    provider: 'google.com',
    isGuest: false,
    createdAt: '2026-01-01',
    lastLogin: '2026-01-01',
    accountStatus: 'active',
  });

  // -------------------------------------------------------------------------
  // TEST A: Auth-Only Google Sign-In + Offline Operation & Restart Recovery
  // -------------------------------------------------------------------------
  console.log('\n--- TEST A: Auth-Only Google Login, Offline Operation & Restart Recovery ---');
  const defaultScopes: string[] = (googleAuthProvider as any).getScopes ? (googleAuthProvider as any).getScopes() : [];
  const compatScopes: string[] = (createGoogleLoginWithDriveProvider() as any).getScopes
    ? (createGoogleLoginWithDriveProvider() as any).getScopes()
    : [];
  assert(
    'A.0 Google Auth Provider requests ONLY profile + email (zero Google Drive/Docs/Activity scopes)',
    defaultScopes.includes('profile') &&
      defaultScopes.includes('email') &&
      !defaultScopes.some((s) => s.includes('drive') || s.includes('documents')) &&
      !compatScopes.some((s) => s.includes('drive') || s.includes('documents'))
  );

  setNetworkOnline(false);
  const offlineNotes = [1, 2, 3, 4].map((i) =>
    saveNote({
      title: `Offline Khata Note #${i}`,
      content: `Offline Entry ${i} - Balance Rs.${i * 1500}`,
      category: 'Shop',
    })
  );
  offlineRoomDb.upsertLocalPending({
    ownerUid: UID_A,
    module: 'byajLedger',
    recordId: 'byaj_master_1',
    collectionPath: `users/${UID_A}/byajLedger/byaj_master_1`,
    action: 'set',
    payload: {
      id: 'byaj_master_1',
      borrowerName: 'Sita Sharma',
      principal: 45000,
      monthlyRate: 2,
      billPhoto: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      updatedAt: Date.now(),
    },
    updatedAt: Date.now(),
  });

  const offlineSummary = syncEngine.getStatusSummary(UID_A);
  assert(
    'A.1 Offline writes mark PENDING_UPLOAD & surface Waiting for Internet / Pending Sync',
    offlineSummary.pending >= 5 &&
      (offlineSummary.offlineStatusLabel === 'Waiting for Internet' ||
        offlineSummary.offlineStatusLabel === 'Pending Sync'),
    `pending=${offlineSummary.pending}, label=${offlineSummary.offlineStatusLabel}`
  );

  const firstNoteKey = makeRoomLocalKey(UID_A, 'notes', offlineNotes[0].id);
  offlineRoomDb.markSyncing(UID_A, firstNoteKey);
  const recoveredCount = offlineRoomDb.recoverStuckSyncingRecords(UID_A);
  assert(
    'A.2 Restart recovery restores stuck SYNCING records safely back to PENDING_UPLOAD',
    recoveredCount >= 1 && offlineRoomDb.getCounts(UID_A).syncing === 0
  );

  // -------------------------------------------------------------------------
  // TEST B: Automatic Sync on Reconnection to MY Firebase Firestore & Storage
  // -------------------------------------------------------------------------
  console.log('\n--- TEST B: Automatic Sync to MY Firebase (Firestore + Storage) ---');
  setNetworkOnline(true);
  await syncEngine.flushPendingQueue(UID_A);
  const postSyncSummary = syncEngine.getStatusSummary(UID_A);
  const byajRemote = getUserModMap(UID_A, 'byajLedger').get('byaj_master_1');
  const byajRemoteDecrypted =
    byajRemote?.data && (await userDriveCrypto.decryptRecordPayload(UID_A, byajRemote.data));

  assert(
    'B.1 Reconnection flushes all queued records to SYNCED with zero leftover pending/failed',
    postSyncSummary.pending === 0 && postSyncSummary.failed === 0 && postSyncSummary.synced >= 5,
    `pending=${postSyncSummary.pending}, failed=${postSyncSummary.failed}, synced=${postSyncSummary.synced}`
  );
  assert(
    'B.2 Records stored E2EE encrypted in Firestore under users/{UID_A}/{module}/{recordId} and attachment in Firebase Storage',
    getUserModMap(UID_A, 'notes').size >= 4 &&
      byajRemote?.ownerUid === UID_A &&
      byajRemote?.data?.__e2ee === true &&
      byajRemote?.data?.billPhoto === undefined &&
      String(byajRemoteDecrypted?.billPhoto || '').startsWith('https://firebasestorage.googleapis.com/') &&
      firebaseStorageObjects.has(`users/${UID_A}/attachments/byajLedger/byaj_master_1/billPhoto`)
  );

  // -------------------------------------------------------------------------
  // TEST C: Strict Multi-Account Isolation (User A vs User B)
  // -------------------------------------------------------------------------
  console.log('\n--- TEST C: Strict Per-UID Multi-Account Isolation ---');
  setNetworkOnline(false);
  const accountAQueuedNote = saveNote({
    title: 'Queued By User A Before Switch',
    content: 'Private Account A Only',
    category: 'Shop',
  });

  (globalThis as any).__GHAULE_TEST_AUTH_UID__ = UID_B;
  (authManager as any).setActiveAccount({
    uid: UID_B,
    name: 'Master User B',
    email: EMAIL_B,
    provider: 'google.com',
    isGuest: false,
    createdAt: '2026-01-01',
    lastLogin: '2026-01-01',
    accountStatus: 'active',
  });
  saveNote({
    title: 'Account B Exclusive',
    content: 'Private Account B Only',
    category: 'Shop',
  });
  setNetworkOnline(true);
  await syncEngine.flushPendingQueue(UID_B);

  const userBNotesCloud = Array.from(getUserModMap(UID_B, 'notes').values());
  const pendingInA = offlineRoomDb.getPendingAndFailedForUid(UID_A);
  assert(
    'C.1 Account A pending records remain preserved locally across account switch',
    pendingInA.some((r) => r.recordId === accountAQueuedNote.id)
  );
  assert(
    'C.2 Account B Firestore namespace never receives Account A records',
    userBNotesCloud.length === 1 &&
      userBNotesCloud.every((r) => r.ownerUid === UID_B) &&
      !userBNotesCloud.some((r) => r.id === accountAQueuedNote.id)
  );

  // Switch back to Account A and flush cleanly
  (globalThis as any).__GHAULE_TEST_AUTH_UID__ = UID_A;
  (authManager as any).setActiveAccount({
    uid: UID_A,
    name: 'Master User A',
    email: EMAIL_A,
    provider: 'google.com',
    isGuest: false,
    createdAt: '2026-01-01',
    lastLogin: '2026-01-01',
    accountStatus: 'active',
  });
  await syncEngine.flushPendingQueue(UID_A);

  // -------------------------------------------------------------------------
  // TEST D: Multi-Device Restore, Merge, Tombstone Propagation & Conflict LWW
  // -------------------------------------------------------------------------
  console.log('\n--- TEST D: Multi-Device Restore, Merge, Tombstones & Conflict Resolution ---');
  setNetworkOnline(false);
  deleteNote(offlineNotes[1].id);
  setNetworkOnline(true);
  await syncEngine.flushPendingQueue(UID_A);

  // Wipe local notes mirror to simulate logging in on a second device
  mockLocalStorage.removeItem(`ghaule_u_${UID_A}_notes`);

  const inspectRes = await syncEngine.inspectAndPrepareRemoteRestore(UID_A);
  const restoredRes = await syncEngine.restoreOrMergeFromCloud(UID_A, 'restore');
  const notesAfterRestore = getStoredNotes();
  assert(
    'D.1 New device inspect + restore pulls active notes from MY Firebase & honors delete tombstone',
    inspectRes.recordFileCount >= 5 &&
      restoredRes.success &&
      notesAfterRestore.some((n) => n.id === offlineNotes[0].id) &&
      !notesAfterRestore.some((n) => n.id === offlineNotes[1].id),
    `count=${inspectRes.recordFileCount}, pulled=${restoredRes.pulledCount}, activeNotes=${notesAfterRestore.length}`
  );

  // Deterministic conflict resolution: same updatedAt -> higher version wins
  const sameTs = Date.now();
  offlineRoomDb.upsertRemoteSynced({
    ownerUid: UID_A,
    module: 'notes',
    recordId: 'conflict_test_id',
    collectionPath: `users/${UID_A}/notes/conflict_test_id`,
    payload: { id: 'conflict_test_id', title: 'Old v1', updatedAt: sameTs },
    updatedAt: sameTs,
    version: 1,
  });
  offlineRoomDb.upsertRemoteSynced({
    ownerUid: UID_A,
    module: 'notes',
    recordId: 'conflict_test_id',
    collectionPath: `users/${UID_A}/notes/conflict_test_id`,
    payload: { id: 'conflict_test_id', title: 'Newer v2', updatedAt: sameTs },
    updatedAt: sameTs,
    version: 2,
  });
  const conflictRec = offlineRoomDb
    .getRecordsForUid(UID_A)
    .find((r) => r.recordId === 'conflict_test_id');
  assert(
    'D.2 Conflict resolution picks higher version deterministically when timestamps tie',
    conflictRec?.version === 2 && conflictRec?.payload?.title === 'Newer v2'
  );

  // -------------------------------------------------------------------------
  // TEST E: Incremental Sync (updatedAt > lastPullAt) & Full Resync
  // -------------------------------------------------------------------------
  console.log('\n--- TEST E: Incremental Pull & Full Resync ---');
  const fullPull = await syncEngine.pullAllUserDataFromCloud(UID_A, { fullResync: true });
  assert(
    'E.1 Full resync pulls all records strictly for authenticated UID',
    fullPull.pulledCount >= 5 && lastListedUid === UID_A && lastIncrementalQueryAfter === 0,
    `pulled=${fullPull.pulledCount}`
  );

  const incPull = await syncEngine.pullAllUserDataFromCloud(UID_A, { fullResync: false });
  assert(
    'E.2 Subsequent incremental pull uses updatedAt > checkpoint & skips unchanged records',
    lastIncrementalQueryAfter > 0 && incPull.pulledCount === 0,
    `after=${lastIncrementalQueryAfter}, pulled=${incPull.pulledCount}`
  );

  // -------------------------------------------------------------------------
  // TEST F: Transient Error Recovery (FAILED -> Auto Retry -> SYNCED)
  // -------------------------------------------------------------------------
  console.log('\n--- TEST F: Transient Failure Recovery ---');
  setNetworkOnline(false);
  const noteTransient = saveNote({ title: 'Safe During 503', content: 'Keep safe', category: 'Shop' });
  const transientKey = makeRoomLocalKey(UID_A, 'notes', noteTransient.id);
  setNetworkOnline(true);

  forcedWriteFailure = '503_transient';
  await syncEngine.flushPendingQueue(UID_A);
  const after503 = offlineRoomDb.getRecordsForUid(UID_A).find((r) => r.localKey === transientKey);
  assert(
    'F.1 Transient Firestore failure marks FAILED with retryCount=1 without deleting local data',
    after503?.syncState === 'FAILED' && after503.retryCount === 1
  );

  forcedWriteFailure = 'none';
  await syncEngine.flushPendingQueue(UID_A);
  const recovered503 = offlineRoomDb.getRecordsForUid(UID_A).find((r) => r.localKey === transientKey);
  assert('F.2 Subsequent retry transitions FAILED -> SYNCED', recovered503?.syncState === 'SYNCED');

  // -------------------------------------------------------------------------
  // TEST G: Cross-User Cloud Isolation Check
  // -------------------------------------------------------------------------
  console.log('\n--- TEST G: Cross-User Cloud Pull Isolation ---');
  const crossAttempt = await syncEngine.pullAllUserDataFromCloud(UID_B);
  assert(
    'G.1 pullAllUserDataFromCloud blocks pulling UID_B when signed in as UID_A',
    crossAttempt.pulledCount === 0
  );

  // -------------------------------------------------------------------------
  // TEST H: Central Firebase Backup Check (Zero Google Drive Usage)
  // -------------------------------------------------------------------------
  console.log('\n--- TEST H: Zero Google Drive Backup Dependency Check ---');
  const { cloudBackupManager } = await import('../utils/cloudBackupManager');
  const collected = cloudBackupManager.collectAllAppData(UID_A);
  assert(
    'H.1 cloudBackupManager collects ONLY UID_A keys without needing Google Drive tokens',
    Object.keys(collected.data).length > 0 &&
      Object.keys(collected.data).every((k) => !k.startsWith(`ghaule_u_${UID_B}_`))
  );

  // -------------------------------------------------------------------------
  // TEST I: Privacy, Security Rules & Zero Admin Private Data Access Audit
  // -------------------------------------------------------------------------
  console.log('\n--- TEST I: Privacy & Security Audit ---');
  const rootDir = process.cwd();
  const rulesText = fs.readFileSync(path.join(rootDir, 'firestore.rules'), 'utf8');
  const storageText = fs.readFileSync(path.join(rootDir, 'storage.rules'), 'utf8');
  const adminViewText = fs.readFileSync(path.join(rootDir, 'src/views/AdminPanelView.tsx'), 'utf8');
  const blueprintText = fs.readFileSync(path.join(rootDir, 'firebase-blueprint.json'), 'utf8');
  const usersMatchBlock = rulesText.match(/match \/users\/\{userId\} \{[\s\S]*?\n    \}/)?.[0] || '';

  const sampleAccountPayload = syncEngine.buildFirebaseAccountPayload({
    uid: UID_A,
    name: 'Master User A',
    email: EMAIL_A,
    provider: 'google.com',
    isGuest: false,
    createdAt: '2026-01-01',
    lastLogin: '2026-01-01',
    accountStatus: 'active',
  });
  const sampleGovPayload = syncEngine.buildAccountGovernancePayload({
    uid: UID_A,
    name: 'Master User A',
    email: EMAIL_A,
    provider: 'google.com',
    isGuest: false,
    createdAt: '2026-01-01',
    lastLogin: '2026-01-01',
    accountStatus: 'active',
  });
  const govKeys = Object.keys(sampleGovPayload);

  assert(
    'I.1 Governance payload contains ZERO private financial data, email, phone, or keys',
    !Object.keys(sampleAccountPayload).includes('customers') &&
      !govKeys.includes('email') &&
      !govKeys.includes('phoneNumber') &&
      !govKeys.includes('encryptionKey')
  );
  assert(
    'I.2 firestore.rules & storage.rules isolate /users/{userId}/{module}/{recordId} strictly to request.auth.uid == userId without Super Admin bypass',
    rulesText.includes('match /{module}/{recordId}') &&
      rulesText.includes('isAllowedUserModule(module)') &&
      rulesText.includes('allow list: if false;') &&
      !usersMatchBlock.includes('isSuperAdmin') &&
      storageText.includes('match /users/{userId}/{allPaths=**}') &&
      storageText.includes('isOwner(userId)')
  );
  assert(
    'I.3 AdminPanelView queries ONLY account_governance & blueprint defines UserDataRecord',
    adminViewText.includes("collection(db, 'account_governance')") &&
      !adminViewText.includes('milk_customers') &&
      blueprintText.includes('"UserDataRecord"') &&
      blueprintText.includes('"AccountGovernance"')
  );

  // -------------------------------------------------------------------------
  // TEST J: Native Android Room v1 -> v2 Migration & Central Firebase Repo Audit
  // -------------------------------------------------------------------------
  console.log('\n--- TEST J: Android Room Migration v1 -> v2 & Firebase Repo Audit ---');
  const syncDir = path.join(rootDir, 'android/app/src/main/kotlin/com/ghaule/calculator/sync');
  const dbKt = fs.readFileSync(path.join(syncDir, 'GauleOfflineDatabase.kt'), 'utf8');
  const entityKt = fs.readFileSync(path.join(syncDir, 'SyncRecordEntity.kt'), 'utf8');
  const repoKt = fs.readFileSync(path.join(syncDir, 'OfflineSyncRepository.kt'), 'utf8');
  const gradleKt = fs.readFileSync(path.join(rootDir, 'android/app/build.gradle.kts'), 'utf8');

  assert(
    'J.1 GauleOfflineDatabase defines non-destructive migrations (MIGRATION_1_2..4_5) & zero destructive fallback',
    /version\s*=\s*[2345]/.test(dbKt) &&
      dbKt.includes('MIGRATION_1_2') &&
      dbKt.includes('MIGRATION_4_5') &&
      dbKt.includes('ADD COLUMN version') &&
      dbKt.includes('ADD COLUMN deleted_tombstone') &&
      !dbKt.includes('fallbackToDestructiveMigration')
  );
  assert(
    'J.2 OfflineSyncRepository uses FirebaseFirestore (via GauleFirebaseProvider) + FirebaseStorage under users/$uid (never GoogleDriveSyncClient)',
    entityKt.includes('deletedTombstone') &&
      (repoKt.includes('FirebaseFirestore') || repoKt.includes('GauleFirebaseProvider')) &&
      repoKt.includes('FirebaseStorage') &&
      repoKt.includes('users/$uid') &&
      !repoKt.includes('GoogleDriveSyncClient') &&
      gradleKt.includes('firebase-storage-ktx')
  );

  // Cleanup
  syncEngine.setFirestoreTransportForTesting(null);
  delete (globalThis as any).__GHAULE_TEST_STORAGE_UPLOADER__;
  delete (globalThis as any).__GHAULE_TEST_AUTH_UID__;

  console.log('\n========================================================================');
  console.log(`🎯 MASTER RELEASE TEST SUITE (A-J): ${passed} Passed | ${failed} Failed`);
  console.log('========================================================================');
  process.exit(failed > 0 ? 1 : 0);
}

runMasterTests().catch((err) => {
  console.error('Fatal master test error:', err);
  process.exit(1);
});
