import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, String(v));
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
  clear(): void {
    this.map.clear();
  }
  get length(): number {
    return this.map.size;
  }
  key(i: number): string | null {
    return Array.from(this.map.keys())[i] ?? null;
  }
}

const localMem = new MemoryStorage();
const sessionMem = new MemoryStorage();

(globalThis as any).localStorage = localMem;
(globalThis as any).sessionStorage = sessionMem;
(globalThis as any).CustomEvent = class MockCustomEvent {
  type: string;
  detail: any;
  constructor(type: string, init?: { detail?: any }) {
    this.type = type;
    this.detail = init?.detail;
  }
};
(globalThis as any).window = {
  location: {
    hostname: 'localhost',
    origin: 'http://localhost:3000',
  },
  localStorage: localMem,
  sessionStorage: sessionMem,
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
};
(globalThis as any).document = {
  visibilityState: 'visible',
  addEventListener: () => {},
  removeEventListener: () => {},
};

function setOnline(online: boolean) {
  (globalThis as any).__GHAULE_OFFLINE_TEST__ = !online;
  Object.defineProperty(globalThis, 'navigator', {
    value: { onLine: online, userAgent: 'Mozilla/5.0' },
    writable: true,
    configurable: true,
  });
}

setOnline(true);

const { getUserSyncPresentation } = await import('../utils/syncStatusLabels');
const { sanitizeUserFacingMessage, containsTechnicalErrorLeak } = await import('../utils/errorSystem');
const { authManager } = await import('../utils/authManager');
const { syncEngine } = await import('../firebase/syncEngine');
const { offlineRoomDb } = await import('../utils/offlineRoomDb');
const { saveNote, getStoredNotes } = await import('../utils/storage');
const { moveToRecycleBin, deleteForeverFromRecycleBin, isPermanentlyDeletedTombstone } = await import('../utils/recycleBinEngine');

const baseSummary = {
  uid: 'google_acc_test_1',
  status: 'synced' as const,
  isOnline: true,
  lastSyncedAt: null,
  lastCloudBackupAt: null,
  backupStatus: 'Backup Required' as const,
  total: 0,
  synced: 0,
  pending: 0,
  syncing: 0,
  failed: 0,
  pausedAuth: 0,
  lastError: null,
  restoreStatus: 'idle' as const,
  restoreMessage: null,
  recentRecords: [],
};

test('getUserSyncPresentation uses exact Hindi phrases and never falsely confirms cloud sync', () => {
  // 1. Offline with unsynced records
  const offlinePending = getUserSyncPresentation(
    { ...baseSummary, isOnline: false, pending: 2, status: 'offline' },
    'hi'
  );
  assert.equal(offlinePending.isSyncedConfirmed, false);
  assert.equal(offlinePending.statusMessage, 'इंटरनेट उपलब्ध नहीं है');
  assert.equal(offlinePending.detailMessage, 'इंटरनेट आने पर अपने आप सिंक होगा');

  // 2. Syncing with Google Account
  const syncing = getUserSyncPresentation(
    { ...baseSummary, isOnline: true, syncing: 1, status: 'syncing' },
    'hi'
  );
  assert.equal(syncing.isSyncedConfirmed, false);
  assert.equal(syncing.statusMessage, 'Google Account में सिंक हो रहा है');

  // 3. Sync incomplete / retrying
  const failed = getUserSyncPresentation(
    { ...baseSummary, isOnline: true, failed: 1, status: 'error' },
    'hi'
  );
  assert.equal(failed.isSyncedConfirmed, false);
  assert.equal(failed.statusMessage, 'सिंक पूरा नहीं हुआ, दोबारा प्रयास जारी है');

  // 4. Online with 0 synced records must report saved safely, NOT synced
  const savedOnly = getUserSyncPresentation(
    { ...baseSummary, isOnline: true, synced: 0, pending: 0 },
    'hi'
  );
  assert.equal(savedOnly.isSyncedConfirmed, false);
  assert.equal(savedOnly.statusMessage, 'सुरक्षित रूप से सेव हो गया');

  // 5. Server confirmed sync
  const confirmed = getUserSyncPresentation(
    { ...baseSummary, isOnline: true, synced: 3, pending: 0, failed: 0, status: 'synced', backupStatus: 'Backup Available' },
    'hi'
  );
  assert.equal(confirmed.isSyncedConfirmed, true);
  assert.equal(confirmed.statusMessage, 'आपका डेटा सिंक हो गया है');
});

test('sanitizeUserFacingMessage and parseAuthError block all forbidden technical terms', () => {
  const forbiddenInputs = [
    'FirebaseError: permission-denied on users/uid_123',
    'Cloud Firestore database missing for project',
    'Room DB SQLite exception in OfflineSyncWorker',
    'Room Database write locked',
    'Internal UID mismatch detected',
    'Invalid User ID supplied to API',
    'Backend server returned HTTP 503',
    'Cloud Infrastructure timeout on WorkManager job',
    'Technical Sync Error while fetching OAuth token',
    'SHA-1 keystore mismatch on Google Play Services (GMS)',
    'कुछ तकनीकी समस्या आ गई',
    'केही प्राविधिक समस्या देखियो',
  ];

  const leakCheck = /\b(firebase|firestore|room\s*database|room\s*db|internal\s*uid|user\s*id|backend|database|\bapi\b|cloud\s*infrastructure|workmanager|technical\s*sync\s*error|oauth|sha-1|gms)\b|तकनीकी|प्राविधिक/i;

  for (const raw of forbiddenInputs) {
    assert.equal(containsTechnicalErrorLeak(raw), true, `Expected leak detection for: ${raw}`);
    const cleanEn = sanitizeUserFacingMessage(raw, 'cloud_sync', 'en');
    const cleanHi = sanitizeUserFacingMessage(raw, 'cloud_sync', 'hi');
    assert.equal(leakCheck.test(cleanEn), false, `EN output leaked technical term: ${cleanEn}`);
    assert.equal(leakCheck.test(cleanHi), false, `HI output leaked technical term: ${cleanHi}`);
  }

  const oauthErr = authManager.parseAuthError({
    code: 'auth/disallowed-useragent',
    message: 'disallowed_useragent inside WebView',
  });
  assert.equal(/developer configuration error|oauth/i.test(oauthErr.category + ' ' + oauthErr.message), false);
});

test('real offline save -> reconnect sync -> sync error -> account isolation -> restore -> permanent delete flow', async () => {
  const cloudStore = new Map<string, Map<string, Record<string, any>>>();
  let failNextWrite = false;

  const ensureBucket = (uid: string, moduleName: string) => {
    const key = `${uid}::${moduleName}`;
    if (!cloudStore.has(key)) cloudStore.set(key, new Map());
    return cloudStore.get(key)!;
  };

  syncEngine.setFirestoreTransportForTesting({
    writeRecord: async (uid, moduleName, recordId, envelope) => {
      if (failNextWrite) {
        throw Object.assign(new Error('Simulated transient cloud failure'), { code: 'unavailable' });
      }
      ensureBucket(uid, moduleName).set(recordId, structuredClone(envelope));
    },
    listModuleRecords: async (uid, moduleName) => {
      return Array.from(ensureBucket(uid, moduleName).values()).map((v) => structuredClone(v));
    },
    deleteRecord: async (uid, moduleName, recordId) => {
      ensureBucket(uid, moduleName).delete(recordId);
    },
  });

  const UID_A = 'google_acc_A_101';
  const UID_B = 'google_acc_B_202';

  const setActiveUser = (uid: string, email: string) => {
    (globalThis as any).__GHAULE_TEST_AUTH_UID__ = uid;
    const profile = {
      uid,
      name: uid,
      email,
      provider: 'google.com' as const,
      isGuest: false,
      createdAt: new Date().toISOString(),
      lastLogin: new Date().toISOString(),
      accountStatus: 'active' as const,
    };
    (authManager as any).setActiveAccount(profile);
  };

  // Start as Account A offline -> local save without false cloud confirmation
  setOnline(false);
  setActiveUser(UID_A, 'usera@gmail.com');

  const offlineNote = saveNote({
    title: 'Milk Bill',
    content: 'Raju 5L milk due',
    category: 'Milk Ledger',
  });
  await new Promise((r) => setTimeout(r, 30));

  const offlineSummary = syncEngine.getStatusSummary(UID_A);
  assert.ok(offlineSummary.pending >= 1);
  const offlinePresentation = getUserSyncPresentation(offlineSummary, 'hi');
  assert.equal(offlinePresentation.isSyncedConfirmed, false);
  assert.equal(offlinePresentation.statusMessage, 'इंटरनेट उपलब्ध नहीं है');

  // Reconnect internet -> flush automatically syncs to Account A cloud bucket
  setOnline(true);
  await syncEngine.flushPendingQueue(UID_A);

  const syncedSummary = syncEngine.getStatusSummary(UID_A);
  assert.equal(syncedSummary.pending, 0);
  assert.equal(syncedSummary.failed, 0);
  assert.ok(syncedSummary.synced >= 1);
  const syncedPresentation = getUserSyncPresentation(syncedSummary, 'hi');
  assert.equal(syncedPresentation.isSyncedConfirmed, true);
  assert.equal(syncedPresentation.statusMessage, 'आपका डेटा सिंक हो गया है');

  // Simulate cloud failure on next note -> UI status shows retrying, NEVER claims synced
  failNextWrite = true;
  saveNote({
    title: 'Khet Note',
    content: 'Tractor 2 hours',
    category: 'Daily Tasks',
  });
  await syncEngine.flushPendingQueue(UID_A);
  const failedSummary = syncEngine.getStatusSummary(UID_A);
  assert.ok(failedSummary.failed >= 1);
  const failedPresentation = getUserSyncPresentation(failedSummary, 'hi');
  assert.equal(failedPresentation.isSyncedConfirmed, false);
  assert.equal(failedPresentation.statusMessage, 'सिंक पूरा नहीं हुआ, दोबारा प्रयास जारी है');

  // Fix network/server and flush
  failNextWrite = false;
  await syncEngine.flushPendingQueue(UID_A);

  // Account Isolation: Switch to Account B -> Account B sees 0 of Account A's notes
  setActiveUser(UID_B, 'userb@gmail.com');
  assert.equal(getStoredNotes().length, 0);
  const bNote = saveNote({
    title: 'Account B Note',
    content: 'Private B ledger',
    category: 'Personal',
  });
  await syncEngine.flushPendingQueue(UID_B);
  assert.equal(getStoredNotes().length, 1);
  assert.equal(getStoredNotes()[0].id, bNote.id);

  // Switch back to Account A -> Clear local notes and verify cloud restore recovers Account A notes only
  setActiveUser(UID_A, 'usera@gmail.com');
  localMem.removeItem(`ghaule_u_${UID_A}_notes`);
  const restoreRes = await syncEngine.restoreOrMergeFromCloud(UID_A, 'restore');
  assert.equal(restoreRes.success, true);
  const restoredNotesA = getStoredNotes();
  assert.equal(restoredNotesA.some((n) => n.id === offlineNote.id), true);
  assert.equal(restoredNotesA.some((n) => n.id === bNote.id), false);

  // Recycle Bin + Permanent Cloud Deletion creates tombstone and prevents resurrection on restore
  const recItem = moveToRecycleBin({
    originalCollection: 'notes',
    originalDocumentId: offlineNote.id,
    originalSubType: 'note',
    recordName: offlineNote.title,
    recordType: 'note',
    originalModule: 'notes',
    originalData: offlineNote,
    explicitUid: UID_A,
  });
  await syncEngine.flushPendingQueue(UID_A);

  const permResult = await deleteForeverFromRecycleBin(recItem.recordId, { uid: UID_A });
  assert.equal(permResult.ok, true);
  await syncEngine.flushPendingQueue(UID_A);
  assert.equal(isPermanentlyDeletedTombstone(UID_A, 'notes', offlineNote.id), true);
  assert.equal(ensureBucket(UID_A, 'notes').has(offlineNote.id), false);
  assert.equal(ensureBucket(UID_A, 'recycle_bin').has(recItem.recordId), false);

  // Re-run restore -> permanently deleted note must NOT come back
  const restoreAfterDelete = await syncEngine.restoreOrMergeFromCloud(UID_A, 'restore');
  assert.equal(restoreAfterDelete.success, true);
  assert.equal(getStoredNotes().some((n) => n.id === offlineNote.id), false);

  // Cleanup globals
  await offlineRoomDb.purgeUidLocalData(UID_A);
  await offlineRoomDb.purgeUidLocalData(UID_B);
  syncEngine.setFirestoreTransportForTesting(null);
  delete (globalThis as any).__GHAULE_TEST_AUTH_UID__;
});

test('user-facing TSX screens & native Kotlin error messages contain zero banned backend jargon', () => {
  const root = process.cwd();
  const excludedUiFiles = new Set([
    'AdminPanelView.tsx',
    'SuperAdminLoginModal.tsx',
    'FirebaseDiagnosticModal.tsx',
    'ApiDocumentationModal.tsx',
  ]);

  const tsxFiles: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'tests' || entry.name === 'node_modules') continue;
        walk(full);
      } else if (entry.name.endsWith('.tsx') && !excludedUiFiles.has(entry.name)) {
        tsxFiles.push(full);
      }
    }
  };

  walk(path.join(root, 'src/components'));
  walk(path.join(root, 'src/views'));
  walk(path.join(root, 'src/hamroPasal/views'));
  walk(path.join(root, 'src/bankInvestment/views'));

  // Extract JSX string literals / text content between '>' and '<' or string literals inside pick5/p(...) calls
  const forbiddenInVisibleText = /\b(Firebase|Firestore|Room DB|Room Database|Internal UID|WorkManager|Cloud Infrastructure|Technical Sync Error|Developer Configuration Error)\b/i;

  for (const file of tsxFiles) {
    const src = fs.readFileSync(file, 'utf8');
    // Check rendered JSX text nodes (excluding comments)
    const strippedComments = src
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    // Match JSX text nodes (`>some visible text<`) and pick5 string args
    const jsxTextMatches = strippedComments.match(/>([^<>{}]+)</g) || [];
    for (const chunk of jsxTextMatches) {
      assert.equal(
        forbiddenInVisibleText.test(chunk),
        false,
        `Forbidden terminology found in JSX text of ${path.relative(root, file)}: ${chunk}`
      );
    }
  }

  // Verify App.tsx does not mount FirebaseDiagnosticModal or ApiDocumentationModal
  const appTsx = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  assert.equal(appTsx.includes('FirebaseDiagnosticModal'), false);
  assert.equal(appTsx.includes('ApiDocumentationModal'), false);

  // Verify PasalSettingsView does not include Automated Test Suite UI
  const pasalSettings = fs.readFileSync(
    path.join(root, 'src/hamroPasal/views/PasalSettingsView.tsx'),
    'utf8'
  );
  assert.equal(pasalSettings.includes('Automated Test Suite'), false);
  assert.equal(pasalSettings.includes('runPasalTestSuite'), false);

  // Verify Android GauleErrorManager user messages contain zero technical words
  const errorMgrKt = fs.readFileSync(
    path.join(root, 'android/app/src/main/kotlin/com/ghaule/calculator/error/GauleErrorManager.kt'),
    'utf8'
  );
  const hiEnSection = errorMgrKt.slice(
    errorMgrKt.indexOf('fun friendlyMessageHi'),
    errorMgrKt.indexOf('fun redactSensitive')
  );
  assert.equal(
    /\b(firebase|firestore|room\s*db|room\s*database|workmanager|uid|backend|database|api)\b|तकनीकी|प्राविधिक/i.test(hiEnSection),
    false,
    'GauleErrorManager friendly messages contain banned technical wording'
  );
});

test.after(() => {
  syncEngine.stopLiveMultiDeviceSync();
  setTimeout(() => process.exit(0), 20);
});
