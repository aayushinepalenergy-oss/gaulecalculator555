/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * COMPREHENSIVE TEST SUITE:
 * AUTH-ONLY GOOGLE SIGN-IN + MY FIREBASE CENTRAL STORAGE (`users/{uid}/...`) + STRICT UID ISOLATION
 */

import fs from 'node:fs';
import path from 'node:path';
import { webcrypto } from 'node:crypto';

if (!(globalThis as any).crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', {
    value: webcrypto,
    configurable: true,
  });
}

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
    return Array.from(this.store.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('\n');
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
    value: { onLine: online, userAgent: 'Mozilla/5.0 Android Test' },
    writable: true,
    configurable: true,
  });
}

let passed = 0;
let failed = 0;

function assert(desc: string, cond: boolean, detail?: string) {
  if (cond) {
    passed += 1;
    console.log(`[PASS] ${desc}`);
  } else {
    failed += 1;
    console.error(`[FAIL] ${desc}${detail ? ` -> ${detail}` : ''}`);
  }
}

async function runTests() {
  console.log('========================================================================');
  console.log('🔐 MY FIREBASE CENTRAL STORAGE + AUTH-ONLY GOOGLE SIGN-IN + UID ISOLATION');
  console.log('========================================================================\n');

  setNetworkOnline(false);

  const {
    googleAuthProvider,
    createGoogleLoginWithDriveProvider,
    DRIVE_MINIMUM_SCOPE,
    DRIVE_VISIBLE_EXPORT_SCOPE,
  } = await import('../firebase/config');
  const { offlineRoomDb, makeRoomLocalKey } = await import('../utils/offlineRoomDb');
  const { syncEngine } = await import('../firebase/syncEngine');
  const { authManager } = await import('../utils/authManager');
  const { saveNote } = await import('../utils/storage');
  const { userDriveCrypto } = await import('../security/userDriveCrypto');

  const UID_A = 'uid_central_owner_A';
  const EMAIL_A = 'owner.a@gmail.com';
  const UID_B = 'uid_central_owner_B';
  const EMAIL_B = 'owner.b@gmail.com';

  const firestoreByUid = new Map<string, Map<string, Map<string, Record<string, any>>>>();
  const storageByPath = new Map<string, string>();
  let forcedTransientFailure = false;

  (globalThis as any).__GHAULE_TEST_STORAGE_UPLOADER__ = async (
    uid: string,
    mod: string,
    recordId: string,
    fieldName: string,
    dataUri: string
  ) => {
    const p = `users/${uid}/attachments/${mod}/${recordId}/${fieldName}`;
    storageByPath.set(p, dataUri);
    return `https://firebasestorage.googleapis.com/v0/b/gen-lang-client-0255150793.firebasestorage.app/o/${encodeURIComponent(p)}`;
  };

  syncEngine.setFirestoreTransportForTesting({
    writeRecord: async (uid, mod, recordId, envelope) => {
      if (forcedTransientFailure) {
        throw new Error('503 Firestore temporary outage');
      }
      if (!firestoreByUid.has(uid)) firestoreByUid.set(uid, new Map());
      if (!firestoreByUid.get(uid)!.has(mod)) firestoreByUid.get(uid)!.set(mod, new Map());
      firestoreByUid.get(uid)!.get(mod)!.set(recordId, envelope);
    },
    listModuleRecords: async (uid, mod, modifiedAfterMs = 0) => {
      const m = firestoreByUid.get(uid)?.get(mod);
      if (!m) return [];
      return Array.from(m.values()).filter((e) => Number(e.updatedAt || 0) > modifiedAfterMs);
    },
  });

  // -------------------------------------------------------------------------
  // 1. Allowlisted Firebase Account Payload Only
  // -------------------------------------------------------------------------
  console.log('--- TEST 1: Allowlisted Firebase Account Payload Only ---');
  const accountPayload = syncEngine.buildFirebaseAccountPayload({
    uid: UID_A,
    email: EMAIL_A,
    name: 'Ram Gaule',
    photoURL: 'data:image/png;base64,INLINE_PRIVATE_PHOTO_SHOULD_NOT_UPLOAD',
    phoneNumber: '+9779800000001',
    address: 'Secret Private Street 12',
    provider: 'google.com',
    subscriptionPlan: 'pro',
    subscriptionStatus: 'active',
    accountStatus: 'active',
    createdAt: '2026-01-01T00:00:00.000Z',
    lastLogin: '2026-01-02T00:00:00.000Z',
  } as any);

  const allowedKeys = new Set([
    'uid',
    'ownerUid',
    'email',
    'name',
    'photoURL',
    'phoneNumber',
    'createdAt',
    'lastLogin',
    'subscriptionPlan',
    'subscriptionStatus',
    'accountStatus',
    'nonSensitiveSettings',
    'provider',
    'isAnonymous',
    'linkedProviders',
    'phoneLocked',
    'profileLocked',
    'verifiedAt',
    'updatedAt',
  ]);
  const disallowedKeys = Object.keys(accountPayload).filter((k) => !allowedKeys.has(k));

  assert('1.1 Firebase payload contains ONLY allowlisted account fields', disallowedKeys.length === 0, disallowedKeys.join(','));
  assert('1.2 Firebase payload strips base64 data:image/ photoURL', accountPayload.photoURL === '');
  assert('1.3 Firebase payload excludes private address, financial data, and keys', !('address' in accountPayload) && !('notes' in accountPayload));

  // -------------------------------------------------------------------------
  // 2. Auth-Only Google Sign-In Scopes (Zero Google Drive OAuth)
  // -------------------------------------------------------------------------
  console.log('\n--- TEST 2: Auth-Only Google Sign-In Scopes ---');
  const baseScopes: string[] = (googleAuthProvider as any).getScopes ? (googleAuthProvider as any).getScopes() : [];
  const compatScopes: string[] = (createGoogleLoginWithDriveProvider({ includeAppData: true }) as any).getScopes
    ? (createGoogleLoginWithDriveProvider({ includeAppData: true }) as any).getScopes()
    : [];

  assert(
    '2.1 Google Sign-In requests ONLY profile + email (zero drive.* or documents scopes)',
    baseScopes.includes('profile') &&
      baseScopes.includes('email') &&
      DRIVE_MINIMUM_SCOPE === 'profile' &&
      DRIVE_VISIBLE_EXPORT_SCOPE === 'profile' &&
      !baseScopes.some((s) => s.includes('drive') || s.includes('documents')) &&
      !compatScopes.some((s) => s.includes('drive') || s.includes('documents'))
  );

  // -------------------------------------------------------------------------
  // 3. Offline Entry -> MY Firebase Firestore & Storage Flush -> Confirmed SYNCED
  // -------------------------------------------------------------------------
  console.log('\n--- TEST 3: Offline Save -> MY Firebase Firestore + Storage Sync ---');
  (globalThis as any).__GHAULE_TEST_AUTH_UID__ = UID_A;
  (authManager as any).setActiveAccount({
    uid: UID_A,
    name: 'Ram Gaule',
    email: EMAIL_A,
    provider: 'google.com',
    isGuest: false,
    createdAt: '2026-01-01',
    lastLogin: '2026-01-02',
    accountStatus: 'active',
  });

  setNetworkOnline(false);
  const noteA = saveNote({
    title: 'Offline Khata Note',
    content: 'Secret Khata Balance 99999 NPR',
    category: 'Shop',
  });
  offlineRoomDb.upsertLocalPending({
    ownerUid: UID_A,
    module: 'byajLedger',
    recordId: 'byaj_fb_test_1',
    collectionPath: `users/${UID_A}/byajLedger/byaj_fb_test_1`,
    action: 'set',
    payload: {
      id: 'byaj_fb_test_1',
      borrowerName: 'Hari Confidential',
      principal: 75000,
      billPhoto: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      updatedAt: Date.now(),
    },
    updatedAt: Date.now(),
  });

  const beforeOnlineCounts = offlineRoomDb.getCounts(UID_A);
  assert('3.1 Offline records marked PENDING_UPLOAD while internet is OFF', beforeOnlineCounts.pending >= 2);

  setNetworkOnline(true);
  await syncEngine.flushPendingQueue(UID_A);

  const afterOnlineCounts = offlineRoomDb.getCounts(UID_A);
  const uploadedNote = firestoreByUid.get(UID_A)?.get('notes')?.get(noteA.id);
  const uploadedByaj = firestoreByUid.get(UID_A)?.get('byajLedger')?.get('byaj_fb_test_1');
  const decryptedNote = uploadedNote?.data && (await userDriveCrypto.decryptRecordPayload(UID_A, uploadedNote.data));
  const decryptedByaj = uploadedByaj?.data && (await userDriveCrypto.decryptRecordPayload(UID_A, uploadedByaj.data));

  assert('3.2 After reconnection, all pending records transition to SYNCED', afterOnlineCounts.pending === 0 && afterOnlineCounts.failed === 0 && afterOnlineCounts.synced >= 2);
  assert(
    '3.3 Note written E2EE-encrypted under Firestore users/{UID_A}/notes/{id} with matching ownerUid (no plaintext title in cloud)',
    uploadedNote?.ownerUid === UID_A &&
      uploadedNote?.data?.__e2ee === true &&
      uploadedNote?.data?.title === undefined &&
      decryptedNote?.title === 'Offline Khata Note'
  );
  assert(
    '3.4 Bill photo uploaded to MY Firebase Storage users/{UID_A}/attachments/... and stored E2EE-encrypted as HTTPS URL',
    storageByPath.has(`users/${UID_A}/attachments/byajLedger/byaj_fb_test_1/billPhoto`) &&
      uploadedByaj?.data?.__e2ee === true &&
      String(decryptedByaj?.billPhoto || '').startsWith('https://firebasestorage.googleapis.com/')
  );

  // -------------------------------------------------------------------------
  // 4. Transient Cloud Failure Retention & Auto-Retry Recovery
  // -------------------------------------------------------------------------
  console.log('\n--- TEST 4: Failure Retention & Retry Recovery ---');
  setNetworkOnline(false);
  const noteTransient = saveNote({
    title: 'Note During 503',
    content: 'Retry test',
    category: 'Milk Ledger',
  });
  const noteTransientKey = makeRoomLocalKey(UID_A, 'notes', noteTransient.id);
  forcedTransientFailure = true;
  setNetworkOnline(true);
  await syncEngine.flushPendingQueue(UID_A);

  const failedRec = offlineRoomDb.getRecordsForUid(UID_A).find((r) => r.localKey === noteTransientKey);
  assert(
    '4.1 Cloud failure retains record locally as FAILED with retryCount=1 (zero data loss)',
    failedRec?.syncState === 'FAILED' && failedRec.retryCount === 1
  );

  forcedTransientFailure = false;
  await syncEngine.flushPendingQueue(UID_A);
  const recoveredTransient = offlineRoomDb.getRecordsForUid(UID_A).find((r) => r.localKey === noteTransientKey);
  assert('4.2 Subsequent retry uploads FAILED record cleanly to SYNCED', recoveredTransient?.syncState === 'SYNCED');

  // -------------------------------------------------------------------------
  // 5. Strict Account A vs Account B Firebase Namespace Isolation
  // -------------------------------------------------------------------------
  console.log('\n--- TEST 5: Strict Account A vs Account B Isolation ---');
  setNetworkOnline(false);
  (globalThis as any).__GHAULE_TEST_AUTH_UID__ = UID_B;
  (authManager as any).setActiveAccount({
    uid: UID_B,
    name: 'Owner B',
    email: EMAIL_B,
    provider: 'google.com',
    isGuest: false,
    createdAt: '2026-01-01',
    lastLogin: '2026-01-02',
    accountStatus: 'active',
  });
  saveNote({
    title: 'Account B Exclusive Note',
    content: 'Strictly inside users/UID_B',
    category: 'Shop',
  });
  setNetworkOnline(true);
  await syncEngine.flushPendingQueue(UID_B);

  const cloudANotes = Array.from(firestoreByUid.get(UID_A)?.get('notes')?.values() || []);
  const cloudBNotes = Array.from(firestoreByUid.get(UID_B)?.get('notes')?.values() || []);
  assert('5.1 User A Firestore space contains ONLY User A records', cloudANotes.length > 0 && cloudANotes.every((r) => r.ownerUid === UID_A));
  assert('5.2 User B Firestore space contains ONLY User B records', cloudBNotes.length === 1 && cloudBNotes.every((r) => r.ownerUid === UID_B));

  // -------------------------------------------------------------------------
  // 6. Cross-Device Restore & Merge Without Duplicates
  // -------------------------------------------------------------------------
  console.log('\n--- TEST 6: Cross-Device Restore on New Device ---');
  (globalThis as any).__GHAULE_TEST_AUTH_UID__ = UID_A;
  (authManager as any).setActiveAccount({
    uid: UID_A,
    name: 'Ram Gaule',
    email: EMAIL_A,
    provider: 'google.com',
    isGuest: false,
    createdAt: '2026-01-01',
    lastLogin: '2026-01-02',
    accountStatus: 'active',
  });
  mockLocalStorage.removeItem(`ghaule_u_${UID_A}_notes`);
  const restored = await syncEngine.restoreOrMergeFromCloud(UID_A, 'restore');
  const notesRestored = JSON.parse(mockLocalStorage.getItem(`ghaule_u_${UID_A}_notes`) || '[]');
  assert(
    '6.1 Second device restores Account A records cleanly from MY Firebase',
    restored.success && notesRestored.some((n: any) => n.id === noteA.id) && !notesRestored.some((n: any) => n.title === 'Account B Exclusive Note')
  );

  // -------------------------------------------------------------------------
  // 7. Static Privacy, Security Rules & Kotlin Repo Audit
  // -------------------------------------------------------------------------
  console.log('\n--- TEST 7: Static Security Rules & Kotlin Firebase Audit ---');
  const rootDir = process.cwd();
  const rulesText = fs.readFileSync(path.join(rootDir, 'firestore.rules'), 'utf8');
  const usersMatchBlock = rulesText.match(/match \/users\/\{userId\} \{[\s\S]*?\n    \}/)?.[0] || '';
  const storageText = fs.readFileSync(path.join(rootDir, 'storage.rules'), 'utf8');
  const kotlinRepoText = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/kotlin/com/ghaule/calculator/sync/OfflineSyncRepository.kt'),
    'utf8'
  );
  const blueprintText = fs.readFileSync(path.join(rootDir, 'firebase-blueprint.json'), 'utf8');

  assert(
    '7.1 Super Admin has ZERO read/write access to /users/{userId} in firestore.rules',
    Boolean(usersMatchBlock) && !usersMatchBlock.includes('isSuperAdmin') && usersMatchBlock.includes('allow list: if false;')
  );
  assert(
    '7.2 All /users/{userId}/{module}/{recordId} rules require request.auth.uid == userId & allowlisted modules',
    rulesText.includes('match /{module}/{recordId}') &&
      rulesText.includes('isAllowedUserModule(module)') &&
      rulesText.includes('request.auth.uid == userId')
  );
  assert(
    '7.3 Firebase Storage restricts access strictly to users/{userId}/{allPaths=**} for owner only',
    storageText.includes('match /users/{userId}/{allPaths=**}') &&
      storageText.includes('isOwner(userId)') &&
      storageText.includes('allow read, write: if false;')
  );
  assert(
    '7.4 Kotlin OfflineSyncRepository uses FirebaseFirestore (via GauleFirebaseProvider) + FirebaseStorage under users/$uid (zero Google Drive sync)',
    (kotlinRepoText.includes('FirebaseFirestore') || kotlinRepoText.includes('GauleFirebaseProvider')) &&
      kotlinRepoText.includes('FirebaseStorage') &&
      kotlinRepoText.includes('users/$uid') &&
      !kotlinRepoText.includes('GoogleDriveSyncClient')
  );
  assert('7.5 firebase-blueprint.json defines UserDataRecord & UserProfile', blueprintText.includes('"UserDataRecord"') && blueprintText.includes('"UserProfile"'));

  syncEngine.setFirestoreTransportForTesting(null);
  delete (globalThis as any).__GHAULE_TEST_STORAGE_UPLOADER__;
  delete (globalThis as any).__GHAULE_TEST_AUTH_UID__;

  console.log('\n========================================================================');
  console.log(`🎯 MY FIREBASE CENTRAL SYNC RESULTS: ${passed} Passed | ${failed} Failed`);
  console.log('========================================================================');
  process.exit(failed > 0 ? 1 : 0);
}

runTests().catch((err) => {
  console.error('Fatal test suite error:', err);
  process.exit(1);
});
