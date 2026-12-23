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

const nativeRoomBridgeWrites: Array<{
  uid: string;
  module: string;
  recordId: string;
  action: string;
}> = [];
const nativeSyncTriggeredUids: string[] = [];

(globalThis as any).window = {
  location: { hostname: 'appassets.androidplatform.net', origin: 'https://appassets.androidplatform.net' },
  localStorage: localMem,
  sessionStorage: sessionMem,
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
  AndroidSync: {
    saveRecordOffline: (
      uid: string,
      module: string,
      recordId: string,
      _collectionPath: string,
      action: string
    ) => {
      nativeRoomBridgeWrites.push({ uid, module, recordId, action });
      return true;
    },
    triggerImmediateSync: (uid: string) => {
      nativeSyncTriggeredUids.push(uid);
      return true;
    },
    purgeUserLocalData: () => true,
  },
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

setOnline(false);

const { authManager } = await import('../utils/authManager');
const { offlineRoomDb } = await import('../utils/offlineRoomDb');
const { saveNote, saveCalculationToHistory, saveCustomer, saveMilkDiaryEntry, saveByajLedgerEntry, getStoredNotes } =
  await import('../utils/storage');
const { syncEngine } = await import('../firebase/syncEngine');

test('Cold offline launch opens directly into Guest mode without requiring network or login, and preserves existing UID', () => {
  localMem.clear();
  sessionMem.clear();
  setOnline(false);
  (authManager as any).activeUser = null;
  (authManager as any).isGuest = false;

  const guest1 = authManager.ensureGuestSessionOnLaunch();
  assert.equal(guest1.isGuest, true);
  assert.ok(guest1.uid.startsWith('guest_'));

  // Re-calling ensureGuestSessionOnLaunch returns the exact same guest session without creating a new UID
  const guest2 = authManager.ensureGuestSessionOnLaunch();
  assert.equal(guest2.uid, guest1.uid);
});

test('Guest offline writes persist to offlineRoomDb and native AndroidSync bridge with 0 cloud upload triggers', () => {
  localMem.clear();
  sessionMem.clear();
  nativeRoomBridgeWrites.length = 0;
  nativeSyncTriggeredUids.length = 0;
  setOnline(false);
  (authManager as any).activeUser = null;

  const guest = authManager.ensureGuestSessionOnLaunch();
  const note = saveNote({ title: 'Offline Guest Note', content: '2L Milk @ 90', category: 'Daily Tasks' });
  const hist = saveCalculationToHistory({
    toolId: 'doodh',
    toolName: 'Milk Rate',
    date: '2026-12-16',
    title: '2L x 90',
    summary: 'Rs 180',
    amount: 180,
    currency: 'NPR',
    details: {},
  });
  const cust = saveCustomer({ name: 'Ramesh', phone: '9800000000', address: 'Butwal', balance: 450, transactions: [] });
  const dairy = saveMilkDiaryEntry({
    date: '2026-12-16',
    bsDate: '2083-09-01',
    morningLtr: 2,
    eveningLtr: 1,
    totalLtr: 3,
    ratePerLtr: 90,
    totalPrice: 270,
  });
  const byaj = saveByajLedgerEntry({
    borrowerName: 'Sita',
    principal: 10000,
    monthlyRate: 2,
    startDate: '2026-01-01',
    payments: [],
    isSettled: false,
  });

  const guestRecords = offlineRoomDb.getGuestLocalRecords(guest.uid);
  const savedIds = new Set(guestRecords.map((r) => r.recordId));
  assert.equal(savedIds.has(note.id), true);
  assert.equal(savedIds.has(hist.id), true);
  assert.equal(savedIds.has(cust.id), true);
  assert.equal(savedIds.has(dairy.id), true);
  assert.equal(savedIds.has(byaj.id), true);
  assert.equal(guestRecords.every((r) => r.syncState === 'LOCAL_SAVED'), true);

  // Native bridge received every Guest write for Room storage, with zero cloud triggers
  assert.equal(nativeRoomBridgeWrites.filter((w) => w.uid === guest.uid).length >= 5, true);
  assert.equal(nativeSyncTriggeredUids.length, 0);
  assert.deepEqual(offlineRoomDb.getCounts(guest.uid), {
    pending: 0,
    syncing: 0,
    synced: 0,
    failed: 0,
    total: 0,
  });
});

test('Guest-to-Account migration preserves Milk Management + existing account records cleanly and sets lastGuestMigrationResult', () => {
  localMem.clear();
  sessionMem.clear();
  setOnline(false);
  (authManager as any).activeUser = null;

  const guest = authManager.ensureGuestSessionOnLaunch();
  const guestPrefix = authManager.getActiveStoragePrefix();

  // Guest created a note + Milk Management customer offline
  localMem.setItem(
    `${guestPrefix}notes`,
    JSON.stringify([{ id: 'note_guest_keep', title: 'Guest Hisab', content: '300 due', updatedAt: 1000 }])
  );
  localMem.setItem(
    `ghaule_milk_customers_v2_${guest.uid}`,
    JSON.stringify([{ id: 'mcust_guest_1', name: 'Hari Dairy', milkRate: 95, updatedAt: 1001 }])
  );

  // Target registered user already has an existing cloud/local note with its own ID AND a colliding note ID
  const targetUid = 'uid_registered_safe_99';
  const targetPrefix = `ghaule_u_${targetUid}_`;
  localMem.setItem(
    `${targetPrefix}notes`,
    JSON.stringify([
      { id: 'note_existing_cloud', title: 'Account Cloud Note', content: 'Existing', updatedAt: 2000 },
      { id: 'note_guest_keep', title: 'Already In Cloud Same ID', content: 'Preserve existing', updatedAt: 2500 },
    ])
  );

  const mig = authManager.migrateGuestDataToUser(guest.guestSessionId, guest.uid, targetUid);
  assert.ok(mig.migratedKeys >= 2);
  assert.ok(mig.migratedRecords >= 1);

  // Existing colliding record on target account was NOT overwritten
  const mergedNotes = JSON.parse(localMem.getItem(`${targetPrefix}notes`) || '[]');
  const existingNote = mergedNotes.find((n: any) => n.id === 'note_existing_cloud');
  const collidingNote = mergedNotes.find((n: any) => n.id === 'note_guest_keep');
  assert.ok(existingNote);
  assert.equal(collidingNote.content, 'Preserve existing');

  // Original Guest records remain intact (non-destructive migration)
  const originalGuestNotes = JSON.parse(localMem.getItem(`${guestPrefix}notes`) || '[]');
  assert.equal(originalGuestNotes.length, 1);

  // Milk Management queued into target UID offlineRoomDb even while offline
  const roomRecs = offlineRoomDb.getRecordsForUid(targetUid);
  assert.equal(roomRecs.some((r) => r.module === 'milkManagement' && r.recordId === 'milk_management'), true);

  // lastGuestMigrationResult recorded & consumable once
  const consumed = authManager.consumeLastGuestMigrationResult();
  assert.equal(consumed?.ok, true);
  assert.equal(consumed?.toUid, targetUid);
  assert.equal(authManager.consumeLastGuestMigrationResult(), null);
});

test('Logout preserves registered user local Room records and UI static/lazy guards hold', async () => {
  localMem.clear();
  setOnline(false);

  const uidA = 'uid_registered_logout_preserve';
  (globalThis as any).__GHAULE_TEST_AUTH_UID__ = uidA;
  (authManager as any).setActiveAccount({
    uid: uidA,
    name: 'Tester',
    email: 'tester@example.com',
    provider: 'google.com',
    isGuest: false,
    createdAt: new Date().toISOString(),
    lastLogin: new Date().toISOString(),
  });

  saveNote({ title: 'Keep After Logout', content: 'Must not vanish', category: 'Shop' });
  assert.equal(getStoredNotes().length, 1);
  assert.ok(offlineRoomDb.getCounts(uidA).pending >= 1);

  setOnline(true);
  await authManager.logout();

  // Registered user's notes & offlineRoomDb pending queue remain untouched on device
  assert.ok(localMem.getItem(`ghaule_u_${uidA}_notes`) !== null);
  assert.ok(offlineRoomDb.getCounts(uidA).pending >= 1);

  // Source guards for App shell, WelcomeSplash -> Direct Dashboard flow, pure-offline login-free UI, and Kotlin Room Guest isolation
  const root = process.cwd();
  const appTsx = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  const headerTsx = fs.readFileSync(path.join(root, 'src/components/Header.tsx'), 'utf8');
  const drawerTsx = fs.readFileSync(path.join(root, 'src/components/NavigationDrawer.tsx'), 'utf8');
  const welcomeSplashTsx = fs.readFileSync(path.join(root, 'src/components/WelcomeSplash.tsx'), 'utf8');
  const settingsTsx = fs.readFileSync(path.join(root, 'src/views/SettingsView.tsx'), 'utf8');
  const userProfileTsx = fs.readFileSync(path.join(root, 'src/components/auth/UserProfileModal.tsx'), 'utf8');
  const sharedHisabTsx = fs.readFileSync(path.join(root, 'src/views/SharedHisabView.tsx'), 'utf8');
  const lazyRetryTsx = fs.readFileSync(path.join(root, 'src/utils/lazyWithRetry.tsx'), 'utf8');
  const syncEntityKt = fs.readFileSync(
    path.join(root, 'android/app/src/main/kotlin/com/ghaule/calculator/sync/SyncRecordEntity.kt'),
    'utf8'
  );
  const bridgeKt = fs.readFileSync(
    path.join(root, 'android/app/src/main/kotlin/com/ghaule/calculator/sync/AndroidSyncBridge.kt'),
    'utf8'
  );
  const repoKt = fs.readFileSync(
    path.join(root, 'android/app/src/main/kotlin/com/ghaule/calculator/sync/OfflineSyncRepository.kt'),
    'utf8'
  );

  const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

  // Cold launch Welcome Splash -> Direct Dashboard (100% pure offline, zero login modals/prompts)
  assert.ok(indexHtml.includes('id="gaule-boot-splash"'));
  assert.ok(appTsx.includes('<WelcomeSplash'));
  assert.equal(appTsx.includes("sessionStorage.getItem(WELCOME_SHOWN_SESSION_KEY) !== '1'"), false);
  assert.equal(appTsx.includes('LoginModal'), false);
  assert.equal(appTsx.includes('SyncStatusModal'), false);
  assert.equal(appTsx.includes('SessionManagementModal'), false);
  assert.equal(appTsx.includes('UserNotificationsModal'), false);
  assert.equal(appTsx.includes('onOpenLoginModal'), false);
  assert.equal(appTsx.includes('testConnection'), false);
  assert.ok(welcomeSplashTsx.includes('durationMs = 750'));
  assert.equal(/\b(Login|Sign Up|Continue as Guest)\b/.test(welcomeSplashTsx), false);

  // Zero login / sign-up / Google-sync UI inside Header, NavigationDrawer, Settings, UserProfile, or SharedHisab
  assert.equal(headerTsx.includes('onOpenLoginModal'), false);
  assert.equal(/\b(Login|Sign In|Sign Up)\b/.test(headerTsx), false);
  assert.equal(drawerTsx.includes('onOpenLoginModal'), false);
  assert.equal(drawerTsx.includes('Login / Sign Up'), false);
  assert.equal(settingsTsx.includes('settings-optional-auth'), false);
  assert.equal(settingsTsx.includes('onOpenLoginModal'), false);
  assert.ok(settingsTsx.includes('data-testid="offline-storage-card"'));
  assert.equal(userProfileTsx.includes('profile-optional-auth'), false);
  assert.equal(userProfileTsx.includes('onOpenLoginModal'), false);
  assert.equal(userProfileTsx.includes('upgradeGuestWithGoogle'), false);
  assert.equal(sharedHisabTsx.includes('onOpenLoginModal'), false);

  assert.ok(appTsx.includes('lazyWithRetry'));
  assert.ok(appTsx.includes('ensureGuestSessionOnLaunch()'));
  assert.equal(appTsx.includes('if (!authManager.isLoggedIn())'), false);
  assert.equal(
    /\b(Firebase|Firestore|Room DB|Room Database|Internal UID|WorkManager|Backend|Database)\b/i.test(lazyRetryTsx),
    false,
    'lazyWithRetry fallback UI must not leak technical jargon'
  );
  assert.equal(
    /\b(Firebase|Firestore|Room DB|Room Database|Internal UID|WorkManager|Backend|Database)\b/i.test(welcomeSplashTsx),
    false,
    'WelcomeSplash must not leak technical jargon'
  );

  assert.ok(syncEntityKt.includes('LOCAL_SAVED'));
  assert.ok(bridgeKt.includes('if (!uid.startsWith("guest_"))'));
  assert.ok(repoKt.includes('SyncState.LOCAL_SAVED'));

  await offlineRoomDb.purgeUidLocalData(uidA);
  syncEngine.stopLiveMultiDeviceSync();
  delete (globalThis as any).__GHAULE_TEST_AUTH_UID__;
});

test.after(() => {
  syncEngine.stopLiveMultiDeviceSync();
  setTimeout(() => process.exit(0), 20);
});
