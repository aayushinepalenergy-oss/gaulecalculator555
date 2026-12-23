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
  location: { hostname: 'localhost', origin: 'http://localhost:3000' },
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
Object.defineProperty(globalThis, 'navigator', {
  value: { onLine: true, userAgent: 'Mozilla/5.0' },
  writable: true,
  configurable: true,
});

const { authManager } = await import('../utils/authManager');
const { syncEngine } = await import('../firebase/syncEngine');
const { offlineRoomDb } = await import('../utils/offlineRoomDb');

test('PWA config, SW registration guards, install UI, and Online/Offline badge wiring are properly configured', () => {
  const root = process.cwd();
  const viteCfg = fs.readFileSync(path.join(root, 'vite.config.ts'), 'utf8');
  const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const mainTsx = fs.readFileSync(path.join(root, 'src/main.tsx'), 'utf8');
  const headerTsx = fs.readFileSync(path.join(root, 'src/components/Header.tsx'), 'utf8');
  const badgeTsx = fs.readFileSync(path.join(root, 'src/components/SyncStatusBadge.tsx'), 'utf8');
  const drawerTsx = fs.readFileSync(path.join(root, 'src/components/NavigationDrawer.tsx'), 'utf8');
  const settingsTsx = fs.readFileSync(path.join(root, 'src/views/SettingsView.tsx'), 'utf8');

  assert.match(viteCfg, /theme_color:\s*'#2455C5'/);
  assert.match(viteCfg, /background_color:\s*'#EAF0F8'/);
  assert.match(viteCfg, /registerType:\s*'prompt'/);
  assert.match(viteCfg, /clientsClaim:\s*false/);
  assert.match(viteCfg, /skipWaiting:\s*false/);
  assert.match(viteCfg, /devOptions:\s*\{\s*enabled:\s*true/);
  assert.ok(viteCfg.includes('stubPwaRegisterForApkPlugin'));
  assert.ok(viteCfg.includes('StaleWhileRevalidate'));

  assert.ok(indexHtml.includes('rel="apple-touch-icon"'));
  assert.ok(mainTsx.includes('registerWebPwaServiceWorker'));
  assert.ok(mainTsx.includes('isAndroidNativeWebView'));
  assert.ok(mainTsx.includes('cleanupLegacyServiceWorkersInAndroidWebView'));

  // Header must render SyncStatusBadge unconditionally (not gated behind !user.isGuest)
  assert.equal(headerTsx.includes('user && !user.isGuest && (\n            <SyncStatusBadge'), false);
  assert.ok(headerTsx.includes('<SyncStatusBadge'));
  assert.ok(badgeTsx.includes('data-testid="network-status-badge"'));
  assert.ok(badgeTsx.includes('data-network-state='));

  assert.ok(drawerTsx.includes('PWAInstallButton'));
  assert.ok(settingsTsx.includes('PWAInstallButton'));
});

test('Guest offline data across all modules migrates to Google UID while offline and syncs deduplicated upon reconnect', async () => {
  localMem.clear();
  sessionMem.clear();

  // Start offline in Guest mode
  (globalThis as any).__GHAULE_OFFLINE_TEST__ = true;
  Object.defineProperty(globalThis, 'navigator', {
    value: { onLine: false, userAgent: 'Mozilla/5.0' },
    writable: true,
    configurable: true,
  });

  const guestRes = await authManager.loginAsAnonymous();
  assert.equal(guestRes.success, true);
  assert.ok(guestRes.user?.isGuest);

  const guestPrefix = authManager.getActiveStoragePrefix();
  const guestSessionId = guestRes.user!.guestSessionId!;
  const guestUid = guestRes.user!.uid;

  // Populate offline Guest data across key modules including universal_bills_v2, app_reminders, car_booking, khet_jotai, bank_investment, hamro_pasal
  localMem.setItem(
    `${guestPrefix}notes`,
    JSON.stringify([{ id: 'note_g1', title: 'Guest Note', content: 'Offline dairy note', updatedAt: 1001 }])
  );
  localMem.setItem(
    `${guestPrefix}universal_bills_v2`,
    JSON.stringify([{ id: 'bill_g1', invoiceNumber: 'INV-01', grandTotal: 550, updatedAt: 1002 }])
  );
  localMem.setItem(
    `${guestPrefix}app_reminders`,
    JSON.stringify([{ id: 'rem_g1', title: 'Milk payment follow up', date: '2026-12-12', updatedAt: 1003 }])
  );
  localMem.setItem(
    `${guestPrefix}car_booking_records`,
    JSON.stringify([{ id: 'CB-G1', recordType: 'car_booking', customerName: 'Sita', totalAmount: 3500, updatedAt: 1004 }])
  );
  localMem.setItem(
    `${guestPrefix}khet_jotai_records`,
    JSON.stringify([{ id: 'KJ-G1', customerName: 'Hari', totalAmount: 1800, updatedAt: 1005 }])
  );
  localMem.setItem(
    `${guestPrefix}bank_investment_db_v2`,
    JSON.stringify({ schemaVersion: 2, updatedAt: 1006, loans: [{ id: 'loan_g1', amount: 100000 }] })
  );
  localMem.setItem(
    `${guestPrefix}hamro_pasal_shops`,
    JSON.stringify([{ id: 'shop_g1', name: 'Gaule Kirana', updatedAt: 1007 }])
  );
  localMem.setItem(
    `${guestPrefix}hamro_pasal_orders_shop_g1`,
    JSON.stringify([{ id: 'ord_g1', shopId: 'shop_g1', total: 420, updatedAt: 1008 }])
  );

  // Migrate to Google Account WHILE STILL OFFLINE
  const targetUid = 'google_migrated_uid_777';
  const res = authManager.migrateGuestDataToUser(guestSessionId, guestUid, targetUid);
  assert.ok(res.migratedKeys >= 8);
  assert.ok(res.migratedRecords >= 8);

  const dstPrefix = `ghaule_u_${targetUid}_`;
  assert.equal(JSON.parse(localMem.getItem(`${dstPrefix}universal_bills_v2`) || '[]').length, 1);
  assert.equal(JSON.parse(localMem.getItem(`${dstPrefix}app_reminders`) || '[]').length, 1);
  assert.equal(JSON.parse(localMem.getItem(`${dstPrefix}car_booking_records`) || '[]').length, 1);
  assert.equal(JSON.parse(localMem.getItem(`${dstPrefix}khet_jotai_records`) || '[]').length, 1);
  assert.equal(JSON.parse(localMem.getItem(`${dstPrefix}bank_investment_db_v2`) || '{}').loans.length, 1);
  assert.equal(JSON.parse(localMem.getItem(`${dstPrefix}hamro_pasal_orders_shop_g1`) || '[]').length, 1);

  // Verify records are safely queued in offlineRoomDb while offline
  const roomCountsBeforeOnline = offlineRoomDb.getCounts(targetUid);
  assert.ok(roomCountsBeforeOnline.pending >= 8, `Expected >=8 pending Room records while offline, got ${roomCountsBeforeOnline.pending}`);

  // Simulate device coming online & Google user active -> flushPendingQueue twice -> deduped upload
  const cloudWrites = new Map<string, any>();
  syncEngine.setFirestoreTransportForTesting({
    writeRecord: async (uid, mod, recId, env) => {
      cloudWrites.set(`${uid}:${mod}:${recId}`, env);
    },
    listModuleRecords: async () => [],
  });
  (globalThis as any).__GHAULE_TEST_AUTH_UID__ = targetUid;
  delete (globalThis as any).__GHAULE_OFFLINE_TEST__;
  Object.defineProperty(globalThis, 'navigator', {
    value: { onLine: true, userAgent: 'Mozilla/5.0' },
    writable: true,
    configurable: true,
  });

  await syncEngine.flushPendingQueue(targetUid);
  await syncEngine.flushPendingQueue(targetUid);

  assert.ok(cloudWrites.has(`${targetUid}:notes:note_g1`));
  assert.ok(cloudWrites.has(`${targetUid}:savedRecords:bill_g1`));
  assert.ok(cloudWrites.has(`${targetUid}:savedRecords:rem_g1`));
  assert.ok(cloudWrites.has(`${targetUid}:savedRecords:CB-G1`));
  assert.ok(cloudWrites.has(`${targetUid}:savedRecords:KJ-G1`));
  assert.ok(cloudWrites.has(`${targetUid}:bankInvestment:bank_investment`));
  assert.ok(cloudWrites.has(`${targetUid}:hamroPasal:shop_shop_g1`));
  assert.ok(cloudWrites.has(`${targetUid}:hamroPasal:order_ord_g1`));
  assert.equal(offlineRoomDb.getCounts(targetUid).pending, 0);

  await offlineRoomDb.purgeUidLocalData(targetUid);
  syncEngine.setFirestoreTransportForTesting(null);
  delete (globalThis as any).__GHAULE_TEST_AUTH_UID__;
});

test.after(() => {
  setTimeout(() => process.exit(0), 20);
});
