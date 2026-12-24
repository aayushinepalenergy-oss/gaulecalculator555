/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — FINAL MULTI-USER FIREBASE CLOUD SYNC VERIFICATION SUITE (TESTS A–J)
 *
 * Executes and verifies all 10 architecture acceptance tests against the real application
 * modules (`syncEngine`, `offlineRoomDb`, `authManager`, `storage.ts`, `khetJotaiStorage.ts`,
 * `ramNaamJaapStorage.ts`, `universalReceiptEngine.ts`, `notificationEngine.ts`) and the
 * real `firestore.rules` + `storage.rules` files on disk.
 *
 * Run via:
 *   npx tsx --test src/firebase/multiUserCloudSync.test.ts
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// ---------------------------------------------------------------------------
// 1. Minimal Browser Storage & Window Shim (MUST run before importing app singletons)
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
  snapshot(): Record<string, string> {
    const out: Record<string, string> = {};
    this.map.forEach((v, k) => {
      out[k] = v;
    });
    return out;
  }
  restore(snap: Record<string, string>): void {
    this.map.clear();
    Object.entries(snap).forEach(([k, v]) => this.map.set(k, v));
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

// Dynamic imports after globals are installed so singletons initialize cleanly
const { syncEngine } = await import('./syncEngine');
const { offlineRoomDb } = await import('../utils/offlineRoomDb');
const { authManager } = await import('../utils/authManager');
const {
  getStoredNotes,
  saveNote,
  deleteNote,
  getStoredHistory,
  saveCalculationToHistory,
  getStoredCustomers,
  saveCustomer,
  getStoredMilkDiary,
  saveMilkDiaryEntry,
  getStoredByajLedger,
  saveByajLedgerEntry,
} = await import('../utils/storage');
const {
  getStoredKhetJotaiRecords,
  saveKhetJotaiRecord,
  deleteKhetJotaiRecord,
} = await import('../utils/khetJotaiStorage');
const {
  getStoredJaapSessions,
  saveJaapSessionRecord,
  resetTodayJaapProgress,
} = await import('../utils/ramNaamJaapStorage');
const { getLocalDateKey, TARGET_MANTRA, RADHE_TARGET_MANTRA } = await import('../utils/ramNaamJaapEngine');
const {
  getAllUniversalBills,
  saveUniversalBill,
  deleteUniversalBill,
} = await import('../utils/universalReceiptEngine');
const { notificationEngine } = await import('../utils/notificationEngine');
const { dairyBranding } = await import('../utils/dairyBranding');
const { firebaseConfig } = await import('./config');

// ---------------------------------------------------------------------------
// 2. Central Firebase Project Simulator + Real Firestore Rules Enforcement
// ---------------------------------------------------------------------------
interface AuthContext {
  uid: string;
  email: string;
  emailVerified: boolean;
  isSuperAdmin?: boolean;
}

const ALLOWED_USER_MODULES = new Set([
  'profile',
  'invoices',
  'notes',
  'history',
  'calculations',
  'savedRecords',
  'customers',
  'transactions',
  'khata',
  'dairy',
  'milkDiary',
  'milkRecords',
  'byaj',
  'byajLedger',
  'gold_silver',
  'goldSilver',
  'shop',
  'hamroPasal',
  'bank',
  'milkManagement',
  'bankInvestment',
  'income_expense',
  'incomeExpense',
  'tractor',
  'settings',
  'branding',
  'privateProfile',
  'ramNaamJaap',
  'sharedHisabIndex',
  'savedSharedHisab',
  'documents',
  'photos',
  'backups',
  'recycle_bin',
  'recycleBin',
  'versionHistory',
  'devices',
  'syncMetadata',
  'auditLogs',
  'notifications',
]);

class CentralFirebaseSimulator {
  public readonly projectId = 'gen-lang-client-0255150793';
  // users/{uid}/{module}/{recordId} -> envelope
  public readonly firestoreUserDocs = new Map<string, Map<string, Map<string, Record<string, any>>>>();
  public readonly userRoots = new Map<string, Record<string, any>>();
  public readonly accountGovernance = new Map<string, Record<string, any>>();
  public readonly operationalAnalytics = new Map<string, Record<string, any>>();
  // Storage: path -> content
  public readonly storageFiles = new Map<string, string>();

  public activeAuth: AuthContext | null = null;
  public remainingTransientFailures = 0;
  public writeCallCount = 0;

  public resetAll() {
    this.firestoreUserDocs.clear();
    this.userRoots.clear();
    this.accountGovernance.clear();
    this.operationalAnalytics.clear();
    this.storageFiles.clear();
    this.remainingTransientFailures = 0;
    this.writeCallCount = 0;
  }

  /**
   * Evaluates Firestore Security Rules matching `/firestore.rules` exactly.
   * Note: Super Admin has ZERO read/list/create/update/delete access to `/users/{userId}`
   * or `/users/{userId}/{module}/{recordId}`!
   */
  public evaluateFirestoreRule(params: {
    auth: AuthContext | null;
    op: 'get' | 'list' | 'create' | 'update' | 'delete';
    path: string;
    incoming?: Record<string, any>;
    existing?: Record<string, any>;
  }): { allowed: boolean; reason: string } {
    const { auth, op, path: docPath, incoming, existing } = params;
    const parts = docPath.replace(/^\/+/, '').split('/');
    const isSignedIn = Boolean(auth && auth.uid);
    const isSuperAdmin = Boolean(
      auth &&
        auth.emailVerified &&
        auth.isSuperAdmin &&
        auth.email === 'gaulecalculator@gmail.com'
    );

    // /users/{userId}
    if (parts[0] === 'users' && parts.length === 2) {
      const userId = parts[1];
      if (op === 'list') return { allowed: false, reason: 'PERMISSION_DENIED: /users listing forbidden' };
      if (!isSignedIn || auth!.uid !== userId) {
        return { allowed: false, reason: 'PERMISSION_DENIED: strict request.auth.uid == userId required' };
      }
      return { allowed: true, reason: 'owner allowed' };
    }

    // /users/{userId}/{module}/{recordId} (or collection list /users/{userId}/{module})
    if (parts[0] === 'users' && (parts.length === 3 || parts.length === 4)) {
      const userId = parts[1];
      const mod = parts[2];
      const recordId = parts[3] || '';

      if (!ALLOWED_USER_MODULES.has(mod) && mod !== 'securityAuditLogs') {
        return { allowed: false, reason: `PERMISSION_DENIED: module '${mod}' not in allowlist` };
      }
      if (!isSignedIn || auth!.uid !== userId) {
        return {
          allowed: false,
          reason: `PERMISSION_DENIED: caller '${auth?.uid || 'anon'}' cannot ${op} /users/${userId}/${mod}`,
        };
      }
      if (op === 'get' && existing && existing.ownerUid !== auth!.uid) {
        return { allowed: false, reason: 'PERMISSION_DENIED: resource.data.ownerUid mismatch' };
      }
      if (op === 'create' || op === 'update') {
        if (!incoming || incoming.ownerUid !== userId || incoming.module !== mod || incoming.id !== recordId) {
          return { allowed: false, reason: 'PERMISSION_DENIED: invalid user data record ownership fields' };
        }
        if (op === 'update' && existing && existing.ownerUid !== auth!.uid) {
          return { allowed: false, reason: 'PERMISSION_DENIED: existing.ownerUid mismatch' };
        }
      }
      if (op === 'delete' && existing && existing.ownerUid !== auth!.uid) {
        return { allowed: false, reason: 'PERMISSION_DENIED: cannot delete foreign ownerUid' };
      }
      return { allowed: true, reason: 'owner allowed' };
    }

    // /operational_analytics/{metricId}
    if (parts[0] === 'operational_analytics') {
      if (op === 'delete') return { allowed: false, reason: 'PERMISSION_DENIED: analytics immutable delete' };
      return isSuperAdmin
        ? { allowed: true, reason: 'super admin allowed on operational_analytics' }
        : { allowed: false, reason: 'PERMISSION_DENIED: admin only' };
    }

    // /account_governance/{userId}
    if (parts[0] === 'account_governance' && parts.length >= 2) {
      const targetUid = parts[1];
      if (op === 'list') {
        return isSuperAdmin
          ? { allowed: true, reason: 'super admin list governance' }
          : { allowed: false, reason: 'PERMISSION_DENIED' };
      }
      if (op === 'delete') {
        return isSignedIn && auth!.uid === targetUid
          ? { allowed: true, reason: 'owner self-delete governance' }
          : { allowed: false, reason: 'PERMISSION_DENIED' };
      }
      return isSuperAdmin || (isSignedIn && auth!.uid === targetUid)
        ? { allowed: true, reason: 'governance allowed' }
        : { allowed: false, reason: 'PERMISSION_DENIED' };
    }

    // /app_config/{configId}
    if (parts[0] === 'app_config') {
      if (op === 'get' || op === 'list') return { allowed: true, reason: 'public config read' };
      if (op === 'create' || op === 'update') {
        return isSuperAdmin
          ? { allowed: true, reason: 'super admin config write' }
          : { allowed: false, reason: 'PERMISSION_DENIED' };
      }
      return { allowed: false, reason: 'PERMISSION_DENIED' };
    }

    return { allowed: false, reason: 'PERMISSION_DENIED: default deny catch-all' };
  }

  public installIntoRuntime() {
    syncEngine.setFirestoreTransportForTesting({
      writeRecord: async (uid, mod, recordId, envelope) => {
        if (this.remainingTransientFailures > 0) {
          this.remainingTransientFailures -= 1;
          throw new Error('Simulated transient network drop during upload');
        }
        const existing = this.firestoreUserDocs.get(uid)?.get(mod)?.get(recordId);
        const check = this.evaluateFirestoreRule({
          auth: this.activeAuth,
          op: existing ? 'update' : 'create',
          path: `/users/${uid}/${mod}/${recordId}`,
          incoming: envelope,
          existing,
        });
        if (!check.allowed) {
          throw new Error(check.reason);
        }
        if (!this.firestoreUserDocs.has(uid)) this.firestoreUserDocs.set(uid, new Map());
        const userMap = this.firestoreUserDocs.get(uid)!;
        if (!userMap.has(mod)) userMap.set(mod, new Map());
        userMap.get(mod)!.set(recordId, JSON.parse(JSON.stringify(envelope)));
        this.userRoots.set(uid, { uid, ownerUid: uid, updatedAt: Date.now() });
        this.writeCallCount += 1;
      },

      listModuleRecords: async (uid, mod, modifiedAfterMs = 0) => {
        const check = this.evaluateFirestoreRule({
          auth: this.activeAuth,
          op: 'list',
          path: `/users/${uid}/${mod}`,
        });
        if (!check.allowed) {
          throw new Error(check.reason);
        }
        const modMap = this.firestoreUserDocs.get(uid)?.get(mod);
        if (!modMap) return [];
        const items = Array.from(modMap.values()).filter(
          (doc) => !modifiedAfterMs || Number(doc.updatedAt || 0) > modifiedAfterMs
        );
        return JSON.parse(JSON.stringify(items));
      },

      deleteRecord: async (uid, mod, recordId) => {
        const existing = this.firestoreUserDocs.get(uid)?.get(mod)?.get(recordId);
        const check = this.evaluateFirestoreRule({
          auth: this.activeAuth,
          op: 'delete',
          path: `/users/${uid}/${mod}/${recordId}`,
          existing,
        });
        if (!check.allowed) {
          throw new Error(check.reason);
        }
        this.firestoreUserDocs.get(uid)?.get(mod)?.delete(recordId);
      },

      deleteUserRoot: async (uid) => {
        const check = this.evaluateFirestoreRule({
          auth: this.activeAuth,
          op: 'delete',
          path: `/users/${uid}`,
        });
        if (!check.allowed) {
          throw new Error(check.reason);
        }
        this.userRoots.delete(uid);
        this.accountGovernance.delete(uid);
      },
    });

    (globalThis as any).__GHAULE_TEST_STORAGE_UPLOADER__ = async (
      uid: string,
      mod: string,
      recordId: string,
      fieldName: string,
      dataUri: string
    ) => {
      if (!this.activeAuth || this.activeAuth.uid !== uid) {
        throw new Error('PERMISSION_DENIED: Storage upload requires request.auth.uid == userId');
      }
      const key = `users/${uid}/attachments/${mod}/${recordId}/${fieldName}`;
      this.storageFiles.set(key, dataUri);
      return `https://firebasestorage.googleapis.com/v0/b/${this.projectId}.firebasestorage.app/o/${encodeURIComponent(key)}`;
    };

    (globalThis as any).__GHAULE_TEST_STORAGE_DELETER__ = async (uid: string) => {
      if (!this.activeAuth || this.activeAuth.uid !== uid) {
        throw new Error('PERMISSION_DENIED: Storage delete requires request.auth.uid == userId');
      }
      const prefix = `users/${uid}/`;
      let removed = 0;
      for (const k of Array.from(this.storageFiles.keys())) {
        if (k.startsWith(prefix)) {
          this.storageFiles.delete(k);
          removed += 1;
        }
      }
      return removed;
    };
  }

  public countAllDocsForUid(uid: string): number {
    const userMap = this.firestoreUserDocs.get(uid);
    if (!userMap) return 0;
    let total = 0;
    userMap.forEach((modMap) => {
      total += modMap.size;
    });
    return total;
  }

  public countActiveNonDeletedDocsForUid(uid: string): number {
    const userMap = this.firestoreUserDocs.get(uid);
    if (!userMap) return 0;
    let total = 0;
    userMap.forEach((modMap) => {
      modMap.forEach((env) => {
        if (!env.deleted && env.action !== 'delete') total += 1;
      });
    });
    return total;
  }
}

const cloud = new CentralFirebaseSimulator();
cloud.installIntoRuntime();

const USER_A: AuthContext = {
  uid: 'uid_user_a_001',
  email: 'farmer.ram@example.com',
  emailVerified: true,
};

const USER_B: AuthContext = {
  uid: 'uid_user_b_002',
  email: 'dairy.sita@example.com',
  emailVerified: true,
};

const SUPER_ADMIN: AuthContext = {
  uid: 'uid_super_admin_999',
  email: 'gaulecalculator@gmail.com',
  emailVerified: true,
  isSuperAdmin: true,
};

function signInSimulatedUser(ctx: AuthContext) {
  cloud.activeAuth = ctx;
  (globalThis as any).__GHAULE_TEST_AUTH_UID__ = ctx.uid;
  (authManager as any).setActiveAccount({
    uid: ctx.uid,
    name: ctx.email.split('@')[0],
    email: ctx.email,
    provider: 'google.com',
    emailVerified: true,
    isAnonymous: false,
    createdAt: Date.now(),
    lastLogin: Date.now(),
    accountStatus: 'active',
    isGuest: false,
  });
}

function setOfflineMode(offline: boolean) {
  (globalThis as any).__GHAULE_OFFLINE_TEST__ = offline;
}

/**
 * Helper: Creates exactly 100 distinct records across 10 different tool domains
 * for the currently signed-in user:
 *  - 20 Notes
 *  - 15 Calculator History entries
 *  - 15 Udhar Khata Customers
 *  - 10 Milk Diary entries
 *  - 10 Byaj Ledger entries
 *  - 10 Khet Jotai (Tractor) jobs
 *  -  5 Ram Naam (सीताराम) Jaap sessions
 *  -  5 Radhe (राधे) Jaap sessions
 *  -  5 Universal Bills
 *  -  5 BS Calendar Reminders
 * Total = 100 records.
 */
async function create100RecordsAcrossTools(tag: string, ownerUid: string) {
  const baseTs = Date.now() - 100_000;
  const todayKey = getLocalDateKey(Date.now());

  // 1. 20 Notes
  for (let i = 1; i <= 20; i++) {
    saveNote({
      title: `${tag} Note ${i}`,
      content: `Private note content ${i} for ${tag}`,
      category: 'General',
    } as any);
  }

  // 2. 15 History
  for (let i = 1; i <= 15; i++) {
    saveCalculationToHistory({
      type: 'calculator',
      title: `${tag} Calc ${i}`,
      summary: `${i * 100} + 50 = ${i * 100 + 50}`,
      details: { tag, idx: i },
    } as any);
  }

  // 3. 15 Customers (Khata)
  for (let i = 1; i <= 15; i++) {
    saveCustomer({
      name: `${tag} Customer ${i}`,
      phone: `9800000${String(i).padStart(3, '0')}`,
      balance: i * 500,
      transactions: [],
    } as any);
  }

  // 4. 10 Milk Diary
  for (let i = 1; i <= 10; i++) {
    saveMilkDiaryEntry({
      date: todayKey,
      morningLtr: 4 + i * 0.5,
      eveningLtr: 3,
      ratePerLtr: 95,
      totalAmount: (7 + i * 0.5) * 95,
    } as any);
  }

  // 5. 10 Byaj Ledger
  for (let i = 1; i <= 10; i++) {
    saveByajLedgerEntry({
      borrowerName: `${tag} Borrower ${i}`,
      phone: `9811111${String(i).padStart(3, '0')}`,
      principal: 10000 * i,
      monthlyRate: 2,
      interestType: 'simple',
      startDateBS: '2083-01-01',
      startDateAD: '2026-04-14',
      payments: [],
      isSettled: false,
    } as any);
  }

  // 6. 10 Khet Jotai (Tractor) records
  for (let i = 1; i <= 10; i++) {
    saveKhetJotaiRecord({
      id: `kj_${tag}_${i}`,
      recordType: 'khet_jotai',
      ownerUid,
      farmerName: `${tag} Farmer ${i}`,
      farmerMobile: `9841000${String(i).padStart(3, '0')}`,
      villageAddress: `Ward ${i}, Chitwan`,
      date: '2026-11-27',
      bsDate: '2083-08-11',
      hourlyRate: 1000 + i * 50,
      currency: 'NPR',
      startTime: baseTs + 500 + i * 10,
      endTime: baseTs + 500 + i * 10 + 3600_000,
      totalPausedSeconds: 0,
      totalWorkingSeconds: 3600,
      workingHours: 1,
      workingMinutes: 0,
      workingSeconds: 0,
      finalAmount: 1000 + i * 50,
      jobStatus: 'completed',
      pauseCount: 0,
      createdAt: baseTs + 500 + i,
      updatedAt: baseTs + 500 + i,
    });
  }

  // 7. 5 Ram Naam (Sitaram) Jaap sessions
  for (let i = 1; i <= 5; i++) {
    saveJaapSessionRecord(
      {
        id: `jaap_ram_${tag}_${i}`,
        ownerUid,
        mantra: TARGET_MANTRA,
        date: todayKey,
        startTime: baseTs + 600 + i * 100,
        endTime: baseTs + 600 + i * 100 + 60_000,
        recognizedCount: 108,
        durationSeconds: 60,
        updatedAt: baseTs + 600 + i * 100,
      },
      'sitaram'
    );
  }

  // 8. 5 Radhe Jaap sessions
  for (let i = 1; i <= 5; i++) {
    saveJaapSessionRecord(
      {
        id: `jaap_radhe_${tag}_${i}`,
        ownerUid,
        mantra: RADHE_TARGET_MANTRA,
        date: todayKey,
        startTime: baseTs + 700 + i * 100,
        endTime: baseTs + 700 + i * 100 + 60_000,
        recognizedCount: 108,
        durationSeconds: 60,
        updatedAt: baseTs + 700 + i * 100,
      },
      'radhe_radhe'
    );
  }

  // 9. 5 Universal Bills
  for (let i = 1; i <= 5; i++) {
    saveUniversalBill({
      id: `bill_${tag}_${i}`,
      billNumber: `GH-83-${1000 + i}`,
      moduleType: 'shop',
      moduleTitle: 'Shop Bill',
      customerName: `${tag} Bill Customer ${i}`,
      dateAD: '2026-11-27',
      dateBS: '2083-08-11',
      createdAt: baseTs + 800 + i,
      updatedAt: baseTs + 800 + i,
      items: [{ description: 'Rice 25kg', subtotal: 2500 }],
      subtotal: 2500,
      discount: 0,
      totalAmount: 2500,
      paidAmount: 2500,
      remainingDue: 0,
      paymentStatus: 'PAID',
      branding: dairyBranding.getProfile(),
    });
  }

  // 10. 5 BS Calendar Reminders
  for (let i = 1; i <= 5; i++) {
    notificationEngine.saveReminder({
      category: 'custom',
      titleNe: `${tag} रिमाइन्डर ${i}`,
      titleEn: `${tag} Reminder ${i}`,
      bsYear: 2083,
      bsMonth: 8,
      bsDay: 10 + i,
      timeStr: '07:00',
      enabled: true,
    });
  }

  await syncEngine.flushPendingQueue(ownerUid);
}

// ---------------------------------------------------------------------------
// 3. EXECUTABLE TESTS A THROUGH J
// ---------------------------------------------------------------------------

test('Central Firebase project ownership points strictly to gen-lang-client-0255150793', () => {
  assert.equal(firebaseConfig.projectId, 'gen-lang-client-0255150793');
});

test('Test A: User A creates 100 records across all tools and syncs cleanly under User A UID', async () => {
  cloud.resetAll();
  memLocalStorage.clear();
  offlineRoomDb.clearUidMemoryCache();
  setOfflineMode(false);

  signInSimulatedUser(USER_A);
  await create100RecordsAcrossTools('userA', USER_A.uid);

  assert.equal(getStoredNotes().length, 20);
  assert.equal(getStoredHistory().length, 15);
  assert.equal(getStoredCustomers().length, 15);
  assert.equal(getStoredMilkDiary().length, 10);
  assert.equal(getStoredByajLedger().length, 10);
  assert.equal(getStoredKhetJotaiRecords().length, 10);
  assert.equal(getStoredJaapSessions(USER_A.uid, 'sitaram').length, 5);
  assert.equal(getStoredJaapSessions(USER_A.uid, 'radhe_radhe').length, 5);
  assert.equal(getAllUniversalBills().length, 5);
  assert.equal(notificationEngine.getAllReminders().length, 5);

  const cloudDocsA = cloud.countActiveNonDeletedDocsForUid(USER_A.uid);
  assert.equal(cloudDocsA, 100, `Expected 100 synced cloud docs for User A, got ${cloudDocsA}`);
  const countsA = offlineRoomDb.getCounts(USER_A.uid);
  assert.equal(countsA.pending, 0);
  assert.equal(countsA.failed, 0);
  assert.equal(countsA.synced, 100);
});

test('Test B: User B creates 100 records across all tools and syncs cleanly under User B UID', async () => {
  setOfflineMode(false);
  signInSimulatedUser(USER_B);
  await create100RecordsAcrossTools('userB', USER_B.uid);

  assert.equal(getStoredNotes().length, 20);
  assert.equal(getStoredHistory().length, 15);
  assert.equal(getStoredCustomers().length, 15);
  assert.equal(getStoredMilkDiary().length, 10);
  assert.equal(getStoredByajLedger().length, 10);
  assert.equal(getStoredKhetJotaiRecords().length, 10);
  assert.equal(getStoredJaapSessions(USER_B.uid, 'sitaram').length, 5);
  assert.equal(getStoredJaapSessions(USER_B.uid, 'radhe_radhe').length, 5);
  assert.equal(getAllUniversalBills().length, 5);
  assert.equal(notificationEngine.getAllReminders().length, 5);

  const cloudDocsB = cloud.countActiveNonDeletedDocsForUid(USER_B.uid);
  assert.equal(cloudDocsB, 100, `Expected 100 synced cloud docs for User B, got ${cloudDocsB}`);
  // User A's 100 cloud docs remain completely untouched
  assert.equal(cloud.countActiveNonDeletedDocsForUid(USER_A.uid), 100);
});

test('Test C: User A cannot read, list, create, update, or delete User B records', async () => {
  signInSimulatedUser(USER_A);

  // 1. Firestore Rules enforce strict denial for every operation on User B's path
  for (const op of ['get', 'list', 'create', 'update', 'delete'] as const) {
    const res = cloud.evaluateFirestoreRule({
      auth: USER_A,
      op,
      path: `/users/${USER_B.uid}/notes/userB_note_1`,
      incoming: { id: 'userB_note_1', ownerUid: USER_B.uid, module: 'notes' },
      existing: { id: 'userB_note_1', ownerUid: USER_B.uid, module: 'notes' },
    });
    assert.equal(res.allowed, false, `User A must be DENIED ${op} on User B record`);
  }

  // 2. syncEngine blocks cross-UID pull & delete attempts
  const crossPull = await syncEngine.pullAllUserDataFromCloud(USER_B.uid, { fullResync: true });
  assert.equal(crossPull.pulledCount, 0);
  assert.equal(crossPull.notes.length, 0);

  await assert.rejects(
    async () => syncEngine.deleteAllUserCloudData(USER_B.uid),
    /Unauthorized|Please sign in with the matching Google Account/
  );

  // 3. Client tool stores for User A contain zero User B data
  assert.ok(getStoredNotes().every((n) => n.title.startsWith('userA')));
  assert.ok(getStoredKhetJotaiRecords().every((k) => k.ownerUid === USER_A.uid));
  assert.ok(getAllUniversalBills().every((b) => b.id.startsWith('bill_userA_')));
  assert.ok(notificationEngine.getAllReminders().every((r) => r.titleEn.startsWith('userA')));
});

test('Test D: User B cannot read, list, create, update, or delete User A records', async () => {
  signInSimulatedUser(USER_B);

  for (const op of ['get', 'list', 'create', 'update', 'delete'] as const) {
    const res = cloud.evaluateFirestoreRule({
      auth: USER_B,
      op,
      path: `/users/${USER_A.uid}/ramNaamJaap/jaap_ram_userA_1`,
      incoming: { id: 'jaap_ram_userA_1', ownerUid: USER_A.uid, module: 'ramNaamJaap' },
      existing: { id: 'jaap_ram_userA_1', ownerUid: USER_A.uid, module: 'ramNaamJaap' },
    });
    assert.equal(res.allowed, false, `User B must be DENIED ${op} on User A record`);
  }

  const crossPull = await syncEngine.pullAllUserDataFromCloud(USER_A.uid, { fullResync: true });
  assert.equal(crossPull.pulledCount, 0);
  assert.equal(crossPull.notes.length, 0);

  await assert.rejects(
    async () => syncEngine.deleteAllUserCloudData(USER_A.uid),
    /Unauthorized|Please sign in with the matching Google Account/
  );

  assert.ok(getStoredNotes().every((n) => n.title.startsWith('userB')));
  assert.ok(getStoredKhetJotaiRecords().every((k) => k.ownerUid === USER_B.uid));
  assert.ok(getAllUniversalBills().every((b) => b.id.startsWith('bill_userB_')));
  assert.ok(notificationEngine.getAllReminders().every((r) => r.titleEn.startsWith('userB')));
});

test('Test E: Both User A and User B work 100% offline with durable Room pending queue', async () => {
  setOfflineMode(true);
  const writesBefore = cloud.writeCallCount;

  // User A works offline
  signInSimulatedUser(USER_A);
  saveNote({
    title: 'userA Offline Note 1',
    content: 'Created without internet',
    category: 'Offline',
  } as any);
  saveKhetJotaiRecord({
    id: 'kj_userA_offline_1',
    recordType: 'khet_jotai',
    ownerUid: USER_A.uid,
    farmerName: 'Offline Farmer A',
    farmerMobile: '9841222333',
    villageAddress: 'Pokhara',
    date: '2026-11-27',
    bsDate: '2083-08-11',
    hourlyRate: 1200,
    currency: 'NPR',
    startTime: Date.now() - 1800_000,
    endTime: Date.now(),
    totalPausedSeconds: 0,
    totalWorkingSeconds: 1800,
    workingHours: 0,
    workingMinutes: 30,
    workingSeconds: 0,
    finalAmount: 600,
    jobStatus: 'completed',
    pauseCount: 0,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  saveJaapSessionRecord(
    {
      id: 'jaap_ram_userA_offline_1',
      ownerUid: USER_A.uid,
      mantra: TARGET_MANTRA,
      date: getLocalDateKey(Date.now()),
      startTime: Date.now() - 30_000,
      endTime: Date.now(),
      recognizedCount: 108,
      durationSeconds: 30,
      updatedAt: Date.now(),
    },
    'sitaram'
  );
  assert.equal(offlineRoomDb.getCounts(USER_A.uid).pending, 3);

  // User B also works offline
  signInSimulatedUser(USER_B);
  saveNote({
    title: 'userB Offline Note 1',
    content: 'Created without internet by B',
    category: 'Offline',
  } as any);
  notificationEngine.saveReminder({
    category: 'custom',
    titleNe: 'अफलाइन रिमाइन्डर B',
    titleEn: 'userB Offline Reminder',
    bsYear: 2083,
    bsMonth: 8,
    bsDay: 20,
    timeStr: '08:00',
    enabled: true,
  });
  assert.equal(offlineRoomDb.getCounts(USER_B.uid).pending, 2);

  // Zero cloud writes occurred while offline
  assert.equal(cloud.writeCallCount, writesBefore);
  assert.equal(syncEngine.getStatus(), 'offline');
});

test('Test F: Both users auto-sync when internet returns with retry safety and zero duplicates', async () => {
  setOfflineMode(false);

  // Simulate 1 transient failure for User A, verify retry marks FAILED then recovers cleanly to SYNCED
  signInSimulatedUser(USER_A);
  cloud.remainingTransientFailures = 1;
  await syncEngine.flushPendingQueue(USER_A.uid);
  assert.equal(offlineRoomDb.getCounts(USER_A.uid).failed, 1, 'Transient failure should retain record as FAILED');

  // Automatic retry succeeds without losing or duplicating records
  await syncEngine.flushPendingQueue(USER_A.uid);
  assert.equal(offlineRoomDb.getCounts(USER_A.uid).pending, 0);
  assert.equal(offlineRoomDb.getCounts(USER_A.uid).failed, 0);
  assert.equal(cloud.countActiveNonDeletedDocsForUid(USER_A.uid), 103);

  // Idempotent second flush creates zero duplicates
  await syncEngine.flushPendingQueue(USER_A.uid);
  assert.equal(cloud.countActiveNonDeletedDocsForUid(USER_A.uid), 103);

  // User B reconnects and auto-syncs their 2 offline records
  signInSimulatedUser(USER_B);
  await syncEngine.flushPendingQueue(USER_B.uid);
  assert.equal(offlineRoomDb.getCounts(USER_B.uid).pending, 0);
  assert.equal(offlineRoomDb.getCounts(USER_B.uid).failed, 0);
  assert.equal(cloud.countActiveNonDeletedDocsForUid(USER_B.uid), 102);
});

test('Test G: Same account (User A) restores all records on a clean Device 2 with zero User B data', async () => {
  setOfflineMode(false);
  // Save Device 1 state, then simulate completely fresh Device 2 (empty localStorage + empty Room memory)
  const device1Snapshot = memLocalStorage.snapshot();
  memLocalStorage.clear();
  offlineRoomDb.clearUidMemoryCache();

  signInSimulatedUser(USER_A);
  await authManager.syncUserDataFromCloud(USER_A.uid);

  assert.equal(getStoredNotes().length, 21);
  assert.equal(getStoredHistory().length, 15);
  assert.equal(getStoredCustomers().length, 15);
  assert.equal(getStoredMilkDiary().length, 10);
  assert.equal(getStoredByajLedger().length, 10);
  assert.equal(getStoredKhetJotaiRecords().length, 11);
  assert.equal(getStoredJaapSessions(USER_A.uid, 'sitaram').length, 6);
  assert.equal(getStoredJaapSessions(USER_A.uid, 'radhe_radhe').length, 5);
  assert.equal(getAllUniversalBills().length, 5);
  assert.equal(notificationEngine.getAllReminders().length, 5);

  // Verify zero User B contamination on Device 2
  assert.ok(getStoredNotes().every((n) => !n.title.includes('userB')));
  assert.ok(getAllUniversalBills().every((b) => !b.id.includes('userB')));

  // Restore Device 1 storage for subsequent multi-account tests
  memLocalStorage.restore(device1Snapshot);
  offlineRoomDb.clearUidMemoryCache();
});

test('Test H: Account switching (User A -> User B -> User A) never leaks cached records', async () => {
  setOfflineMode(false);

  signInSimulatedUser(USER_A);
  const aNotes = getStoredNotes();
  const aBills = getAllUniversalBills();
  const aRems = notificationEngine.getAllReminders();
  const aJaap = getStoredJaapSessions(USER_A.uid, 'sitaram');
  assert.ok(aNotes.length >= 20 && aNotes.every((n) => n.title.startsWith('userA')));
  assert.ok(aBills.length === 5 && aBills.every((b) => b.id.startsWith('bill_userA_')));
  assert.ok(aRems.length === 5 && aRems.every((r) => r.titleEn.startsWith('userA')));
  assert.ok(aJaap.length >= 5 && aJaap.every((s) => s.ownerUid === USER_A.uid));

  // Switch to User B
  signInSimulatedUser(USER_B);
  const bNotes = getStoredNotes();
  const bBills = getAllUniversalBills();
  const bRems = notificationEngine.getAllReminders();
  const bJaap = getStoredJaapSessions(USER_B.uid, 'sitaram');
  assert.ok(bNotes.length >= 20 && bNotes.every((n) => n.title.startsWith('userB')));
  assert.ok(bBills.length === 5 && bBills.every((b) => b.id.startsWith('bill_userB_')));
  assert.ok(bRems.length >= 5 && bRems.every((r) => r.titleEn.startsWith('userB')));
  assert.ok(bJaap.length === 5 && bJaap.every((s) => s.ownerUid === USER_B.uid));

  // Switch back to User A — zero User B leakage
  signInSimulatedUser(USER_A);
  assert.ok(getStoredNotes().every((n) => n.title.startsWith('userA')));
  assert.ok(getAllUniversalBills().every((b) => b.id.startsWith('bill_userA_')));
  assert.ok(notificationEngine.getAllReminders().every((r) => r.titleEn.startsWith('userA')));
  assert.ok(getStoredJaapSessions(USER_A.uid, 'radhe_radhe').every((s) => s.ownerUid === USER_A.uid));
});

test('Test I: Offline deletion syncs to Firebase without resurrecting records, and full account deletion purges only that UID', async () => {
  // Part 1: Offline Deletion & Anti-Resurrection Check
  signInSimulatedUser(USER_A);

  // Add an attachment in Firebase Storage for User A and User B to verify Storage deletion isolation
  await (globalThis as any).__GHAULE_TEST_STORAGE_UPLOADER__(
    USER_A.uid,
    'notes',
    'userA_note_photo',
    'photo',
    'data:image/png;base64,AAAA'
  );
  signInSimulatedUser(USER_B);
  await (globalThis as any).__GHAULE_TEST_STORAGE_UPLOADER__(
    USER_B.uid,
    'notes',
    'userB_note_photo',
    'photo',
    'data:image/png;base64,BBBB'
  );

  // Switch to User A and go OFFLINE
  signInSimulatedUser(USER_A);
  setOfflineMode(true);

  const noteToDelete = getStoredNotes()[0];
  const remToDelete = notificationEngine.getAllReminders()[0];
  assert.ok(noteToDelete, 'Expected at least one User A note');
  assert.ok(remToDelete, 'Expected at least one User A reminder');

  deleteNote(noteToDelete.id);
  deleteKhetJotaiRecord('kj_userA_1');
  deleteUniversalBill('bill_userA_1');
  notificationEngine.deleteReminder(remToDelete.id);
  resetTodayJaapProgress(USER_A.uid, 'sitaram');

  // Verify queued offline as delete tombstones
  const pendingDeletes = offlineRoomDb
    .getPendingAndFailedForUid(USER_A.uid)
    .filter((r) => r.action === 'delete');
  assert.ok(pendingDeletes.length >= 4, `Expected >=4 queued offline deletes, got ${pendingDeletes.length}`);

  // Return ONLINE -> flush deletions to Firebase
  setOfflineMode(false);
  await syncEngine.flushPendingQueue(USER_A.uid);
  assert.equal(offlineRoomDb.getCounts(USER_A.uid).pending, 0);

  // Verify on a fresh Device 2 restore that NONE of the deleted records silently reappear
  const snapBeforeDevice2 = memLocalStorage.snapshot();
  memLocalStorage.clear();
  offlineRoomDb.clearUidMemoryCache();

  signInSimulatedUser(USER_A);
  await authManager.syncUserDataFromCloud(USER_A.uid);

  assert.equal(getStoredNotes().some((n) => n.id === noteToDelete.id), false, 'Deleted note must NOT resurrect');
  assert.equal(getStoredKhetJotaiRecords().some((k) => k.id === 'kj_userA_1'), false, 'Deleted Khet Jotai must NOT resurrect');
  assert.equal(getAllUniversalBills().some((b) => b.id === 'bill_userA_1'), false, 'Deleted bill must NOT resurrect');
  assert.equal(notificationEngine.getAllReminders().some((r) => r.id === remToDelete.id), false, 'Deleted reminder must NOT resurrect');
  assert.equal(getStoredJaapSessions(USER_A.uid, 'sitaram').length, 0, 'Reset today Jaap sessions must NOT resurrect');

  // Restore snapshot containing both User A and User B local caches
  memLocalStorage.restore(snapBeforeDevice2);
  offlineRoomDb.clearUidMemoryCache();

  // Part 2: Complete Account Data Deletion for User A — must NOT affect User B!
  signInSimulatedUser(USER_A);
  const purgeResult = await syncEngine.deleteAllUserCloudData(USER_A.uid);
  assert.ok(purgeResult.deletedDocs >= 100, `Expected >=100 deleted cloud docs for User A, got ${purgeResult.deletedDocs}`);
  assert.equal(purgeResult.deletedFiles, 1, 'Expected User A Storage attachment deleted');

  // User A has 0 cloud docs, 0 Room records, 0 Storage files, and 0 localStorage keys
  assert.equal(cloud.countAllDocsForUid(USER_A.uid), 0);
  assert.equal(cloud.userRoots.has(USER_A.uid), false);
  assert.equal(offlineRoomDb.getCounts(USER_A.uid).total, 0);
  assert.equal(
    Array.from(cloud.storageFiles.keys()).filter((k) => k.startsWith(`users/${USER_A.uid}/`)).length,
    0
  );

  // User B's cloud docs (102), Storage file (1), and local data remain 100% untouched!
  assert.equal(cloud.countActiveNonDeletedDocsForUid(USER_B.uid), 102);
  assert.equal(
    Array.from(cloud.storageFiles.keys()).filter((k) => k.startsWith(`users/${USER_B.uid}/`)).length,
    1
  );
  signInSimulatedUser(USER_B);
  assert.equal(getStoredNotes().length, 21);
  assert.equal(getStoredKhetJotaiRecords().length, 10);
  assert.equal(getAllUniversalBills().length, 5);
});

test('Test J: Super Admin cannot read/list/write/delete private user hisab data (verified in simulator + real firestore.rules & storage.rules)', () => {
  const privateModules = [
    'notes',
    'history',
    'customers',
    'khata',
    'milkDiary',
    'byajLedger',
    'savedRecords',
    'ramNaamJaap',
    'hamroPasal',
    'bankInvestment',
    'milkManagement',
    'privateProfile',
  ];

  // 1. Simulator enforcement: Super Admin is DENIED on /users/{uidB} and every private subcollection
  for (const op of ['get', 'list', 'create', 'update', 'delete'] as const) {
    const rootRes = cloud.evaluateFirestoreRule({
      auth: SUPER_ADMIN,
      op,
      path: `/users/${USER_B.uid}`,
    });
    assert.equal(rootRes.allowed, false, `Super Admin must be DENIED ${op} on /users/${USER_B.uid}`);

    for (const mod of privateModules) {
      const modRes = cloud.evaluateFirestoreRule({
        auth: SUPER_ADMIN,
        op,
        path: `/users/${USER_B.uid}/${mod}/rec_1`,
        incoming: { id: 'rec_1', ownerUid: USER_B.uid, module: mod },
        existing: { id: 'rec_1', ownerUid: USER_B.uid, module: mod },
      });
      assert.equal(modRes.allowed, false, `Super Admin must be DENIED ${op} on /users/${USER_B.uid}/${mod}/rec_1`);
    }
  }

  // 2. Super Admin IS allowed on separate non-private governance & operational analytics collections
  assert.equal(
    cloud.evaluateFirestoreRule({ auth: SUPER_ADMIN, op: 'get', path: '/operational_analytics/summary' }).allowed,
    true
  );
  assert.equal(
    cloud.evaluateFirestoreRule({ auth: SUPER_ADMIN, op: 'list', path: `/account_governance/${USER_B.uid}` }).allowed,
    true
  );

  // 3. Verify the REAL firestore.rules and storage.rules files on disk contain ZERO admin bypasses in /users/{userId}
  const firestoreRulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const usersBlockStart = firestoreRulesText.indexOf('match /users/{userId} {');
  const adminsBlockStart = firestoreRulesText.indexOf('match /admins/{adminId} {');
  assert.ok(usersBlockStart > 0 && adminsBlockStart > usersBlockStart, 'Expected /users/{userId} block before /admins');

  const usersBlock = firestoreRulesText.slice(usersBlockStart, adminsBlockStart);
  assert.equal(usersBlock.includes('isSuperAdmin'), false, 'firestore.rules /users/{userId} MUST NOT reference isSuperAdmin');
  assert.equal(usersBlock.includes('isAdmin'), false, 'firestore.rules /users/{userId} MUST NOT reference isAdmin');
  assert.ok(usersBlock.includes('allow list: if false;'), 'firestore.rules must block listing /users root');
  assert.ok(usersBlock.includes('request.auth.uid == userId'), 'firestore.rules must enforce UID ownership');
  assert.ok(usersBlock.includes('existing().ownerUid == request.auth.uid'), 'firestore.rules must verify ownerUid on update');
  assert.ok(firestoreRulesText.includes("'ramNaamJaap'"), 'firestore.rules must allow ramNaamJaap module under user UID');

  const storageRulesText = fs.readFileSync(path.resolve(process.cwd(), 'storage.rules'), 'utf8');
  assert.ok(storageRulesText.includes('request.auth.uid == userId'), 'storage.rules must enforce strict UID ownership');
  assert.equal(storageRulesText.includes('isSuperAdmin'), false, 'storage.rules MUST NOT grant Super Admin access to user files');
  assert.ok(storageRulesText.includes('allow read, write: if false;'), 'storage.rules must have default deny catch-all');
});

test.after(() => {
  syncEngine.stopLiveMultiDeviceSync();
  setTimeout(() => process.exit(0), 20);
});
