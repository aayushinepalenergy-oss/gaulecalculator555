/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * MANDATORY ACCOUNT ISOLATION & ENTERPRISE SECURITY TEST SUITE
 *
 * Verifies all 9 Google Account-Based Data Isolation scenarios:
 *  1. Login Account A and save 10 records
 *  2. Logout Account A (active UI/cache cleared; cloud/UID-scoped records safe)
 *  3. Login Account B and verify Account A's 10 records are invisible
 *  4. Save 5 records under Account B
 *  5. Logout Account B
 *  6. Login Account A again and verify its original 10 records return
 *  7. Login Account B again and verify its original 5 records return
 *  8. Offline mode & WorkManager Room reconciliation
 *  9. Account switching during active/pending synchronization
 *
 * Plus Enterprise Security Controls:
 *  - AES-256-GCM encryption + SHA-256 integrity verification + cross-UID rejection
 *  - Security audit logging (LOGIN, LOGOUT, ACCOUNT_SWITCH, CROSS_UID_BLOCKED, UNVERIFIED_MIGRATION)
 *  - Legacy unverified data preservation without owner guessing
 *  - Salted SHA-256 PIN verification + rate-limit lockout
 *  - XSS/scheme injection filtering & prototype-pollution JSON parsing guard
 *  - Android APK & Firebase rules static security posture verification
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
}

const mockLocalStorage = new MockStorage();
const mockSessionStorage = new MockStorage();
const windowListeners = new Map<string, Set<Function>>();
let cancelSyncWorkCalls = 0;
let nativeUserChangedCalls: string[] = [];
const nativeRoomStore = new Map<string, any>();

(globalThis as any).localStorage = mockLocalStorage;
(globalThis as any).sessionStorage = mockSessionStorage;
(globalThis as any).__GHAULE_OFFLINE_TEST__ = true;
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
  AndroidSync: {
    saveRecordOffline: (
      uid: string,
      module: string,
      recordId: string,
      collectionPath: string,
      action: string,
      payloadJson: string,
      updatedAt: number
    ) => {
      nativeRoomStore.set(`${uid}:${module}:${recordId}`, {
        localKey: `${uid}:${module}:${recordId}`,
        ownerUid: uid,
        module,
        recordId,
        collectionPath,
        action: action.toLowerCase(),
        deleted: action.toUpperCase() === 'DELETE',
        version: 1,
        syncState: 'PENDING_UPLOAD',
        retryCount: 0,
        createdAt: updatedAt,
        updatedAt,
        payload: JSON.parse(payloadJson),
      });
      return true;
    },
    getAllRecordsJson: (uid: string) => {
      const list = Array.from(nativeRoomStore.values()).filter((r) => r.ownerUid === uid);
      return JSON.stringify(list);
    },
    markRecordSynced: () => {},
    notifyUserChanged: (uid: string) => {
      nativeUserChangedCalls.push(uid);
    },
    cancelSyncWork: () => {
      cancelSyncWorkCalls += 1;
    },
  },
};
(globalThis as any).document = {
  visibilityState: 'visible',
  addEventListener: () => {},
  removeEventListener: () => {},
};
Object.defineProperty(globalThis, 'navigator', {
  value: { onLine: true, userAgent: 'Mozilla/5.0 Android SecurityTest' },
  writable: true,
  configurable: true,
});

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
  const { authManager } = await import('../utils/authManager');
  const { syncEngine } = await import('../firebase/syncEngine');
  const { offlineRoomDb } = await import('../utils/offlineRoomDb');
  const {
    getStoredNotes,
    saveNote,
    getStoredCustomers,
    saveCustomer,
    getStoredHistory,
    saveCalculationToHistory,
    getStoredMilkDiary,
    saveMilkDiaryEntry,
  } = await import('../utils/storage');
  const { pasalStorage } = await import('../hamroPasal/storage/pasalStorage');
  const { userDriveCrypto } = await import('../security/userDriveCrypto');
  const { securityAuditLogger } = await import('../utils/securityAuditLogger');
  const { uidMigrationAuditor } = await import('../utils/uidMigrationAuditor');
  const { ownerSecurity } = await import('../utils/ownerSecurity');
  const { sanitizeExternalUrl, safeJsonParse, sha256Hex } = await import('../utils/securityHardening');

  const UID_A = 'uid_google_account_alpha_001';
  const UID_B = 'uid_google_account_beta_002';

  const activateAccount = (uid: string, email: string, name: string) => {
    (authManager as any).setActiveAccount({
      uid,
      email,
      name,
      provider: 'google.com',
      isGuest: false,
      emailVerified: true,
      createdAt: new Date().toISOString(),
      lastLogin: new Date().toISOString(),
      accountStatus: 'active',
    });
  };

  // Seed legacy ambiguous records to verify audit preserves them without guessing owners
  mockLocalStorage.setItem(
    'ghaule_default_notes',
    JSON.stringify([{ id: 'leg_note_1', title: 'Unowned Legacy Note', content: 'Old offline note' }])
  );
  mockLocalStorage.setItem(
    'ghaule_notes',
    JSON.stringify([{ id: 'global_note_1', title: 'Global Note', content: 'Pre-UID data' }])
  );
  mockLocalStorage.setItem(
    'ghaule_u_g_alpha_test_com_notes',
    JSON.stringify([{ id: 'verified_email_note', ownerEmail: 'alpha@test.com', title: 'Verified Legacy', content: 'Belongs to Alpha', updatedAt: 1000 }])
  );

  // TEST 1: Login Account A and save 10 records
  (globalThis as any).__GHAULE_TEST_AUTH_UID__ = UID_A;
  activateAccount(UID_A, 'alpha@test.com', 'Alpha Trader');

  for (let i = 1; i <= 4; i += 1) {
    saveNote({ title: `Alpha Note ${i}`, content: `Body ${i}`, category: 'Personal' });
  }
  for (let i = 1; i <= 3; i += 1) {
    saveCustomer({ name: `Alpha Cust ${i}`, phone: `980000000${i}`, balance: i * 500, transactions: [] });
  }
  for (let i = 1; i <= 2; i += 1) {
    saveCalculationToHistory({
      toolId: 'byaj',
      toolName: 'Byaj',
      date: '2026-01-10',
      title: `Calc ${i}`,
      summary: `${i * 100}`,
      amount: i * 100,
      currency: 'NPR',
      details: { p: 1000 },
    });
  }
  saveMilkDiaryEntry({
    date: '2026-01-10',
    bsDate: '2082-09-26',
    morningLtr: 6,
    eveningLtr: 4,
    totalLtr: 10,
    ratePerLtr: 90,
    totalPrice: 900,
  });
  pasalStorage.saveShop(
    { id: 'shop_a_1', name: 'Alpha Kirana', phone: '9800000099', createdAt: 3001 } as any,
    true
  );

  const countA =
    getStoredNotes().filter((n) => n.title.startsWith('Alpha Note')).length +
    getStoredCustomers().length +
    getStoredHistory().length +
    getStoredMilkDiary().length;
  assert(
    'Test 1: Account A logged in and saved 10 core records (+1 verified migrated + shop)',
    countA === 10 && pasalStorage.getShops().length === 1
  );

  // Verify legacy unverified records were preserved untouched and audited cleanly
  const auditReport = uidMigrationAuditor.getLatestAuditReport();
  assert(
    'Migration Audit: preserves unverified legacy keys untouched without deletion and reports them',
    Boolean(mockLocalStorage.getItem('ghaule_default_notes')) &&
      Boolean(mockLocalStorage.getItem('ghaule_notes')) &&
      (auditReport?.unverifiedItems.length || 0) >= 2 &&
      getStoredNotes().some((n) => n.id === 'verified_email_note')
  );

  // TEST 2: Logout Account A
  (globalThis as any).__GHAULE_TEST_AUTH_UID__ = null;
  await authManager.logout();
  assert(
    'Test 2: After Logout A, active user is null, UI storage falls back empty, and WorkManager sync canceled',
    authManager.getCurrentUser() === null &&
      getStoredCustomers().length === 0 &&
      getStoredNotes().length === 0 &&
      cancelSyncWorkCalls >= 1
  );

  // TEST 3: Login Account B and verify Account A's records are completely invisible
  (globalThis as any).__GHAULE_TEST_AUTH_UID__ = UID_B;
  activateAccount(UID_B, 'beta@test.com', 'Beta Shop');

  assert(
    'Test 3: Account B sees ZERO of Account A records across Notes, Customers, History, MilkDiary, Pasal, Room',
    getStoredNotes().length === 0 &&
      getStoredCustomers().length === 0 &&
      getStoredHistory().length === 0 &&
      getStoredMilkDiary().length === 0 &&
      pasalStorage.getShops().length === 0 &&
      offlineRoomDb.getRecordsForUid(UID_B).length === 0
  );

  // TEST 4: Save 5 records under Account B
  for (let i = 1; i <= 3; i += 1) {
    saveNote({ title: `Beta Note ${i}`, content: `Beta ${i}`, category: 'Personal' });
  }
  for (let i = 1; i <= 2; i += 1) {
    saveCustomer({ name: `Beta Cust ${i}`, phone: `981111111${i}`, balance: i * 250, transactions: [] });
  }
  assert(
    'Test 4: Account B saves 5 isolated records',
    getStoredNotes().length === 3 && getStoredCustomers().length === 2
  );

  // TEST 5: Logout Account B
  (globalThis as any).__GHAULE_TEST_AUTH_UID__ = null;
  await authManager.logout();
  assert(
    'Test 5: After Logout B, active user cleared and zero records visible',
    authManager.getCurrentUser() === null && getStoredNotes().length === 0 && getStoredCustomers().length === 0
  );

  // TEST 6: Login Account A again and verify original 10 records return
  (globalThis as any).__GHAULE_TEST_AUTH_UID__ = UID_A;
  activateAccount(UID_A, 'alpha@test.com', 'Alpha Trader');
  const notesA = getStoredNotes();
  const custsA = getStoredCustomers();
  assert(
    'Test 6: Re-login Account A restores original 10 records with zero Account B leakage',
    notesA.filter((n) => n.title.startsWith('Alpha Note')).length === 4 &&
      custsA.length === 3 &&
      getStoredHistory().length === 2 &&
      getStoredMilkDiary().length === 1 &&
      !notesA.some((n) => n.title.startsWith('Beta Note')) &&
      !custsA.some((c) => c.name.startsWith('Beta Cust'))
  );

  // TEST 7: Login Account B again and verify original 5 records return
  (globalThis as any).__GHAULE_TEST_AUTH_UID__ = UID_B;
  activateAccount(UID_B, 'beta@test.com', 'Beta Shop');
  assert(
    'Test 7: Re-login Account B restores original 5 records with zero Account A leakage',
    getStoredNotes().length === 3 &&
      getStoredCustomers().length === 2 &&
      !getStoredNotes().some((n) => n.title.startsWith('Alpha Note')) &&
      !getStoredCustomers().some((c) => c.name.startsWith('Alpha Cust'))
  );

  // TEST 8: Offline mode + Room reconciliation
  (globalThis as any).navigator.onLine = false;
  saveNote({ title: 'Offline Note B', content: 'Queued offline', category: 'Personal' });
  const offlineRoomB = offlineRoomDb.getRecordsForUid(UID_B);
  const offlineRoomA = offlineRoomDb.getRecordsForUid(UID_A);
  // Seed another record directly in native Android Room mock for UID_B and reconcile into JS
  nativeRoomStore.set(`${UID_B}:notes:native_room_b_1`, {
    localKey: `${UID_B}:notes:native_room_b_1`,
    ownerUid: UID_B,
    module: 'notes',
    recordId: 'native_room_b_1',
    collectionPath: `users/${UID_B}/notes/native_room_b_1`,
    action: 'set',
    deleted: false,
    version: 1,
    syncState: 'SYNCED',
    retryCount: 0,
    createdAt: 9500,
    updatedAt: 9500,
    payload: { id: 'native_room_b_1', ownerUid: UID_B, title: 'Reconciled Room Note', content: 'From Room', updatedAt: 9500 },
  });
  const reconciled = syncEngine.reconcileFromNativeRoom(UID_B);
  assert(
    'Test 8: Offline Room queues UID_B separately from UID_A and reconciles native Room updates into WebView',
    offlineRoomB.some((r: any) => r.payload?.title === 'Offline Note B') &&
      !offlineRoomA.some((r: any) => r.payload?.title === 'Offline Note B') &&
      reconciled.mergedRecords >= 1 &&
      getStoredNotes().some((n) => n.id === 'native_room_b_1')
  );
  (globalThis as any).navigator.onLine = true;

  // TEST 9: Switching accounts during pending/active synchronization isolates safely
  const cancelBefore = cancelSyncWorkCalls;
  syncEngine.cancelAndIsolateForAccountSwitch(UID_B);
  // Attempt to apply a remote record belonging to UID_A while UID_B is active
  (syncEngine as any).applySingleRemoteRecordToLocalStorage(
    UID_B,
    'notes',
    'foreign_a_note',
    { id: 'foreign_a_note', ownerUid: UID_A, title: 'Spoofed Foreign Note' },
    true
  );
  const auditLogsB = securityAuditLogger.getLocalEvents(UID_B);
  assert(
    'Test 9: Sync cancellation during switch invokes Android cancelSyncWork & blocks cross-UID remote apply',
    cancelSyncWorkCalls > cancelBefore &&
      !getStoredNotes().some((n) => n.id === 'foreign_a_note') &&
      auditLogsB.some((e) => e.eventType === 'CROSS_UID_BLOCKED')
  );

  // ENTERPRISE SECURITY TESTS
  // A. AES-256-GCM encryption + integrity tamper check + wrong-UID rejection
  const sensitiveRecord = { id: 'sec_1', ownerUid: UID_A, secretBalance: 98500 };
  const envelope = await userDriveCrypto.encryptJson(UID_A, sensitiveRecord);
  const decryptedA = await userDriveCrypto.decryptJson<typeof sensitiveRecord>(UID_A, envelope);
  let wrongUidRejected = false;
  try {
    await userDriveCrypto.decryptJson(UID_B, envelope);
  } catch {
    wrongUidRejected = true;
  }
  let tamperRejected = false;
  try {
    await userDriveCrypto.decryptJson(UID_A, { ...envelope, checksum: '00000000deadbeef' });
  } catch {
    tamperRejected = true;
  }
  assert(
    'Security A: AES-256-GCM encrypt/decrypt works for owner UID and rejects cross-UID or tampered checksum',
    decryptedA.secretBalance === 98500 && wrongUidRejected && tamperRejected
  );

  // B. URL Scheme Injection & Prototype Pollution guards
  assert(
    'Security B: URL sanitizer blocks javascript:, file:, data:, content: and allows https:/tel:/whatsapp:',
    sanitizeExternalUrl('javascript:alert(1)') === null &&
      sanitizeExternalUrl('file:///etc/passwd') === null &&
      sanitizeExternalUrl('data:text/html,<script>alert(1)</script>') === null &&
      sanitizeExternalUrl('content://settings') === null &&
      sanitizeExternalUrl('https://wa.me/9779800000000') === 'https://wa.me/9779800000000' &&
      sanitizeExternalUrl('tel:+9779800000000') === 'tel:+9779800000000'
  );
  const protoParsed = safeJsonParse<Record<string, any>>(
    '{"name":"ok","__proto__":{"polluted":true},"constructor":{"bad":1}}',
    {}
  );
  assert(
    'Security C: safeJsonParse strips __proto__ and constructor prototype-pollution keys',
    protoParsed.name === 'ok' && ({} as any).polluted !== true && !Object.prototype.hasOwnProperty.call(protoParsed, 'constructor')
  );

  // C. Owner PIN salted hashing + rate limit lockout
  ownerSecurity.setPin('4829');
  const validPinRes = await ownerSecurity.verifyPinAsync('4829');
  for (let i = 0; i < 5; i += 1) {
    await ownerSecurity.verifyPinAsync('0000');
  }
  const lockedRes = await ownerSecurity.verifyPinAsync('4829');
  assert(
    'Security D: Salted PIN accepts valid PIN, never stores plaintext key, and locks out after 5 bad attempts',
    validPinRes.ok === true &&
      !mockLocalStorage.getItem('ghaule_owner_security_pin_v1') &&
      lockedRes.ok === false &&
      lockedRes.locked === true
  );

  // D. SHA-256 deterministic helper
  const h1 = await sha256Hex('gaule-integrity-test');
  const h2 = await sha256Hex('gaule-integrity-test');
  assert('Security E: SHA-256 helper produces consistent 64-hex digests', h1.length === 64 && h1 === h2);

  // E. Static Android & Firebase Rules security posture inspection
  const root = process.cwd();
  const manifest = fs.readFileSync(path.join(root, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
  const netCfg = fs.readFileSync(path.join(root, 'android/app/src/main/res/xml/network_security_config.xml'), 'utf8');
  const mainAct = fs.readFileSync(path.join(root, 'android/app/src/main/kotlin/com/ghaule/calculator/MainActivity.kt'), 'utf8');
  const gauleApp = fs.readFileSync(path.join(root, 'android/app/src/main/kotlin/com/ghaule/calculator/GauleApplication.kt'), 'utf8');
  const repoKt = fs.readFileSync(path.join(root, 'android/app/src/main/kotlin/com/ghaule/calculator/sync/OfflineSyncRepository.kt'), 'utf8');
  const fsRules = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
  const stRules = fs.readFileSync(path.join(root, 'storage.rules'), 'utf8');

  assert(
    'Security F: Android enforces HTTPS-only network_security_config, FLAG_SECURE, restricted WebView file access & Play Integrity App Check',
    manifest.includes('networkSecurityConfig') &&
      manifest.includes('usesCleartextTraffic="false"') &&
      netCfg.includes('cleartextTrafficPermitted="false"') &&
      mainAct.includes('allowFileAccessFromFileURLs = false') &&
      mainAct.includes('FLAG_SECURE') &&
      mainAct.includes('isSafeExternalScheme') &&
      gauleApp.includes('PlayIntegrityAppCheckProviderFactory') &&
      repoKt.includes('encryptRoomPayloadIfPossible') &&
      fsRules.includes('securityAuditLogs') &&
      stRules.includes('backups/{allPaths=**}')
  );

  const srcText = fs.readFileSync(path.join(root, 'src/firebase/config.ts'), 'utf8');
  assert(
    'Security G: No Firebase Admin private key or service-account secret embedded in frontend/APK config',
    !srcText.includes('PRIVATE KEY') && !srcText.includes('firebase-admin') && !manifest.includes('PRIVATE KEY')
  );

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

runTests().catch((err) => {
  console.error('Test runner crashed:', err);
  process.exit(1);
});
