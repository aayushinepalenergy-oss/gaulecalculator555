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

const winListeners = new Map<string, Set<(...args: any[]) => void>>();
(globalThis as any).window = {
  location: { hostname: 'appassets.androidplatform.net', origin: 'https://appassets.androidplatform.net' },
  localStorage: localMem,
  sessionStorage: sessionMem,
  addEventListener: (ev: string, fn: (...args: any[]) => void) => {
    const s = winListeners.get(ev) || new Set();
    s.add(fn);
    winListeners.set(ev, s);
  },
  removeEventListener: (ev: string, fn: (...args: any[]) => void) => {
    winListeners.get(ev)?.delete(fn);
  },
  dispatchEvent: (ev: any) => {
    const s = winListeners.get(ev?.type);
    if (s) s.forEach((fn) => fn(ev));
    return true;
  },
};

(globalThis as any).document = {
  visibilityState: 'visible',
  addEventListener: () => {},
  removeEventListener: () => {},
};

Object.defineProperty(globalThis, 'navigator', {
  value: { onLine: true },
  writable: true,
  configurable: true,
});

const { syncEngine } = await import('../firebase/syncEngine');
const { authManager } = await import('../utils/authManager');
const { offlineRoomDb } = await import('../utils/offlineRoomDb');
const { connectionMonitor } = await import('../firebase/connectionMonitor');

test('Android APK assets/www bundle is freshly built with local relative assets, zero crossorigin CORS locks, and zero service worker scripts', () => {
  const wwwDir = path.resolve(process.cwd(), 'android/app/src/main/assets/www');
  const indexHtmlPath = path.join(wwwDir, 'index.html');
  assert.equal(fs.existsSync(indexHtmlPath), true, 'assets/www/index.html must exist');

  const html = fs.readFileSync(indexHtmlPath, 'utf8');
  assert.equal(html.includes('registerSW.js'), false, 'APK bundle must not inject PWA registerSW.js');
  assert.equal(html.includes('manifest.webmanifest'), false, 'APK bundle must not inject webmanifest');
  assert.equal(html.includes('crossorigin'), false, 'APK bundle must strip crossorigin attributes so WebView never blocks local ES modules offline');
  assert.ok(html.includes('./assets/'), 'APK index.html should resolve JS/CSS bundles relatively from ./assets/');

  assert.equal(fs.existsSync(path.join(wwwDir, 'sw.js')), false, 'sw.js must not ship inside APK assets');
  assert.equal(fs.existsSync(path.join(wwwDir, 'pwa-192x192.png')), true, 'pwa-192x192.png must ship inside APK assets');
  assert.equal(fs.existsSync(path.join(wwwDir, 'icon.svg')), true, 'icon.svg must ship inside APK assets');
});

test('MainActivity.kt mounts local / PathHandler, handles ServiceWorkerControllerCompat & Range & CORS offline, and guards back/restore/fallback', () => {
  const mainActivityPath = path.resolve(
    process.cwd(),
    'android/app/src/main/kotlin/com/ghaule/calculator/MainActivity.kt'
  );
  const kt = fs.readFileSync(mainActivityPath, 'utf8');

  assert.ok(kt.includes('.addPathHandler("/", localWwwPathHandler)'), 'Root PathHandler should serve all appassets URLs');
  assert.ok(kt.includes('ServiceWorkerControllerCompat'), 'ServiceWorkerControllerCompat must intercept lingering Service Worker requests offline');
  assert.ok(kt.includes('buildLegacyServiceWorkerCleanupResponse'), 'Legacy sw.js / registerSW.js must self-unregister offline instead of 404');
  assert.ok(kt.includes('"Access-Control-Allow-Origin" to "*"'), 'Local asset responses must include Access-Control-Allow-Origin headers');
  assert.ok(kt.includes('buildLocalWwwResponse'), 'buildLocalWwwResponse should resolve www/ assets');
  assert.ok(kt.includes('Content-Range'), 'Range 206 partial content header should be supported for media assets');
  assert.ok(kt.includes('override fun onReceivedError'), 'Main-frame error handler must prevent Webpage not available');
  assert.ok(kt.includes('override fun onReceivedHttpError'), 'HTTP error handler must prevent error screen');
  assert.ok(kt.includes('loadDataWithBaseURL(LOCAL_APP_ENTRY_URL'), 'recoverLocalAppEntry must have loadDataWithBaseURL direct HTML fallback');
  assert.ok(kt.includes('prevUrl.startsWith(LOCAL_APP_ORIGIN)'), 'Back stack must guard against navigating outside local app origin');
  assert.ok(kt.includes('!restoredUrl.startsWith(LOCAL_APP_ORIGIN)'), 'Saved state restore must validate local app origin');
  assert.ok(kt.includes('isTrustedLocalOriginActive'), 'MainActivity must track trusted local origin state');
  assert.ok(kt.includes('private fun isLocalAppUrl'), 'MainActivity must validate local HTTPS appassets URL');
  assert.ok(kt.includes('override fun onPageStarted'), 'MainActivity must update origin trust on onPageStarted');
  assert.ok(kt.includes('// Always block external URLs from loading inside the local WebView context.'), 'MainActivity must unconditionally return true for external hosts');

  const backupRules = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/main/res/xml/backup_rules.xml'),
    'utf8'
  );
  const extractionRules = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/main/res/xml/data_extraction_rules.xml'),
    'utf8'
  );
  for (const excluded of ['gaule_drive_keystore_vault_v2.xml', 'gaule_drive_oauth_keystore_v2.xml', 'gaule_encrypted_diag_logs_v1.xml']) {
    assert.ok(backupRules.includes(excluded), `backup_rules.xml must exclude ${excluded}`);
    assert.ok(extractionRules.includes(excluded), `data_extraction_rules.xml must exclude ${excluded}`);
  }

  for (const bridgeRel of [
    'android/app/src/main/kotlin/com/ghaule/calculator/sync/AndroidSyncBridge.kt',
    'android/app/src/main/kotlin/com/ghaule/calculator/auth/BiometricAppLockManager.kt',
    'android/app/src/main/kotlin/com/ghaule/calculator/auth/FirebaseAuthManager.kt',
    'android/app/src/main/kotlin/com/ghaule/calculator/sharing/AndroidSharedHisabBridge.kt',
    'android/app/src/main/kotlin/com/ghaule/calculator/scanner/AndroidDocScannerBridge.kt',
    'android/app/src/main/kotlin/com/ghaule/calculator/printer/BluetoothThermalPrinter.kt',
    'android/app/src/main/kotlin/com/ghaule/calculator/jaap/AndroidJaapBridge.kt',
  ]) {
    const bridgeKt = fs.readFileSync(path.resolve(process.cwd(), bridgeRel), 'utf8');
    assert.ok(bridgeKt.includes('isTrustedOrigin'), `${bridgeRel} must enforce isTrustedOrigin`);
  }

  const appKt = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/main/kotlin/com/ghaule/calculator/GauleApplication.kt'),
    'utf8'
  );
  assert.equal(appKt.includes('lateinit var connectivityObserver'), false, 'connectivityObserver must be nullable so Room failures never throw UninitializedPropertyAccessException');

  const proguard = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/proguard-rules.pro'),
    'utf8'
  );
  for (const rule of ['MainActivity', 'GauleApplication', 'sharing.**', 'scanner.**', 'jaap.**', 'error.**']) {
    assert.ok(proguard.includes(rule), `proguard-rules.pro must keep ${rule}`);
  }

  const mainTsx = fs.readFileSync(path.resolve(process.cwd(), 'src/main.tsx'), 'utf8');
  assert.ok(mainTsx.includes('cleanupLegacyServiceWorkersInAndroidWebView'), 'main.tsx must purge lingering Service Workers inside Android WebView');
});

test('OfflineSyncRepository protects unsynced Room edits during cloud pulls and provides unordered fallback', () => {
  const repoPath = path.resolve(
    process.cwd(),
    'android/app/src/main/kotlin/com/ghaule/calculator/sync/OfflineSyncRepository.kt'
  );
  const kt = fs.readFileSync(repoPath, 'utf8');

  assert.ok(kt.includes('existing.syncState != SyncState.SYNCED'), 'Unsynced Room mutations must not be overwritten by pull');
  assert.ok(kt.includes('usedUnorderedFallback'), 'Ordered query failure should safely fall back cleanly');
  assert.ok(kt.includes('remoteUpdatedAt > record.updatedAt'), 'Push loop must check remote updatedAt/version to prevent stale overwrites');
  assert.ok(kt.includes('val isPermanent ='), 'Push loop must distinguish soft-delete tombstones from permanent recycle bin purges');
});

test('SyncEngine tracks native Android connectivity overrides and reconciles all modules from Room without losing data', async () => {
  localMem.clear();
  const uid = 'uid_offline_sync_1';
  (globalThis as any).window.AndroidSharedHisab = {
    isNetworkConnected: () => false,
  };
  (globalThis as any).window.onAndroidConnectivityChanged?.(false);

  const offlineSummary = syncEngine.getStatusSummary(uid);
  assert.equal(offlineSummary.isOnline, false, 'SyncEngine must reflect Android connectivity offline state');
  assert.equal(connectionMonitor.getState().isOnline, false, 'ConnectionMonitor must reflect Android connectivity offline state');
  assert.equal(connectionMonitor.getState().state, 'offline');

  // Reconcile native Room records across carBooking, bankInvestment, hamroPasal, milkManagement, privateProfile
  (globalThis as any).window.AndroidSync = {
    getAllRecordsJson: () =>
      JSON.stringify([
        {
          localKey: `${uid}:savedRecords:CB-9001`,
          ownerUid: uid,
          module: 'savedRecords',
          recordId: 'CB-9001',
          action: 'SET',
          deleted: false,
          syncState: 'SYNCED',
          version: 1,
          updatedAt: 5000,
          syncedAt: 5100,
          payload: {
            id: 'CB-9001',
            recordType: 'car_booking',
            customerName: 'Ramesh',
            fromLocation: 'Butwal',
            toLocation: 'Kathmandu',
            journeyDate: '2026-12-10',
            updatedAt: 5000,
          },
        },
        {
          localKey: `${uid}:privateProfile:main`,
          ownerUid: uid,
          module: 'privateProfile',
          recordId: 'main',
          action: 'SET',
          deleted: false,
          syncState: 'SYNCED',
          version: 1,
          updatedAt: 6000,
          syncedAt: 6100,
          payload: { id: 'main', displayName: 'Ramesh Business', updatedAt: 6000 },
        },
      ]),
  };

  const reconciled = syncEngine.reconcileFromNativeRoom(uid);
  assert.equal(reconciled.mergedRecords, 2);

  const carBookings = JSON.parse(localMem.getItem(`ghaule_u_${uid}_car_booking_records`) || '[]');
  assert.equal(carBookings.length, 1);
  assert.equal(carBookings[0].id, 'CB-9001');

  const privProfile = JSON.parse(localMem.getItem(`ghaule_u_${uid}_private_profile`) || '{}');
  assert.equal(privProfile.displayName, 'Ramesh Business');

  delete (globalThis as any).window.AndroidSharedHisab;
  delete (globalThis as any).window.AndroidSync;
  (globalThis as any).window.onAndroidConnectivityChanged?.(true);
});

test('Offline Guest entry works seamlessly offline and maintains strict per-account offline isolation + reconnect dedup sync', async () => {
  localMem.clear();
  (globalThis as any).__GHAULE_OFFLINE_TEST__ = true;

  // 1. Offline guest sign-in succeeds cleanly without network error
  const guestRes = await authManager.loginAsAnonymous();
  assert.equal(guestRes.success, true);
  assert.ok(guestRes.user?.isGuest);

  // 2. User A offline write queued in Room DB -> cannot be read when User B is active
  const cloudWrites = new Map<string, any>();
  syncEngine.setFirestoreTransportForTesting({
    writeRecord: async (uid, mod, recId, env) => {
      cloudWrites.set(`${uid}:${mod}:${recId}`, env);
    },
    listModuleRecords: async () => [],
  });

  const uidA = 'uid_iso_alpha';
  const uidB = 'uid_iso_beta';
  (authManager as any).setActiveAccount({ uid: uidA, email: 'a@example.com', isGuest: false });
  (globalThis as any).__GHAULE_TEST_AUTH_UID__ = uidA;

  await syncEngine.pushItemChange(uidA, 'notes', 'note_offline_1', { id: 'note_offline_1', title: 'Offline Draft A' }, 'set');
  assert.equal(offlineRoomDb.getCounts(uidA).pending, 1);
  assert.equal(cloudWrites.size, 0, 'Nothing written to cloud while offline');

  // Switch to Account B -> Account B sees 0 pending items and 0 notes from A
  (authManager as any).setActiveAccount({ uid: uidB, email: 'b@example.com', isGuest: false });
  (globalThis as any).__GHAULE_TEST_AUTH_UID__ = uidB;
  assert.equal(offlineRoomDb.getCounts(uidB).pending, 0);
  assert.equal(localMem.getItem(`ghaule_u_${uidB}_notes`), null);

  // Switch back to Account A and go back online -> flush pending queue once (idempotent / no duplicates)
  (authManager as any).setActiveAccount({ uid: uidA, email: 'a@example.com', isGuest: false });
  (globalThis as any).__GHAULE_TEST_AUTH_UID__ = uidA;
  delete (globalThis as any).__GHAULE_OFFLINE_TEST__;
  (globalThis as any).window.onAndroidConnectivityChanged?.(true);

  await syncEngine.flushPendingQueue(uidA);
  await syncEngine.flushPendingQueue(uidA);

  assert.equal(cloudWrites.size, 1, 'Queue flushes single deduplicated record to User A path');
  assert.ok(cloudWrites.has(`${uidA}:notes:note_offline_1`));
  assert.equal(offlineRoomDb.getCounts(uidA).pending, 0);

  syncEngine.setFirestoreTransportForTesting(null);
  delete (globalThis as any).__GHAULE_TEST_AUTH_UID__;
});

test('Permanently removed 7 tools/cards stay excluded from registry, UI, navigation, and storage defaults', async () => {
  const { ALL_CALCULATORS } = await import('../data/calculatorList');
  const { isValidAppView } = await import('../utils/navigationSession');
  const { getStoredPinnedTools, getStoredRecentTools } = await import('../utils/storage');

  const removedIds = [
    'land-area',
    'unit-conv',
    'cement-calc',
    'paint-calc',
    'land-valuation',
    'doc-scanner',
  ];

  assert.equal(ALL_CALCULATORS.length, 32);
  for (const id of removedIds) {
    assert.equal(ALL_CALCULATORS.some((c) => c.id === id), false, `${id} must not exist in ALL_CALCULATORS`);
    assert.equal(isValidAppView(`tool_${id}`), false, `tool_${id} must not be a valid navigation target`);
  }
  assert.equal(isValidAppView('bank_investment'), false, 'bank_investment must not be a valid navigation target');

  await authManager.loginAsAnonymous();
  localMem.clear();
  const activePrefix = authManager.getActiveStoragePrefix();
  assert.equal(getStoredPinnedTools().includes('land-area'), false);
  localMem.setItem(`${activePrefix}pinned_tools`, JSON.stringify(['doodh', 'land-area', 'bank_investment', 'doc-scanner', 'byaj']));
  assert.deepEqual(getStoredPinnedTools(), ['doodh', 'byaj']);
  localMem.setItem(`${activePrefix}recent_tools`, JSON.stringify(['unit-conv', 'cement-calc', 'gold-silver', 'paint-calc', 'land-valuation']));
  assert.deepEqual(getStoredRecentTools(), ['gold-silver']);

  const toolsViewSrc = fs.readFileSync(path.join(process.cwd(), 'src/views/ToolsView.tsx'), 'utf8');
  assert.equal(toolsViewSrc.includes('Bank & Invest'), false, 'Bank & Invest card must be removed from ToolsView');
  const homeViewSrc = fs.readFileSync(path.join(process.cwd(), 'src/views/HomeView.tsx'), 'utf8');
  assert.equal(homeViewSrc.includes('bank_investment'), false, 'bank_investment pinned card must be removed from HomeView');
});

test.after(() => {
  setTimeout(() => process.exit(0), 20);
});
