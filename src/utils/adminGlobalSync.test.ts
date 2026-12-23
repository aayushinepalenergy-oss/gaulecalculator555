/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Unit tests verifying:
 * 1. Global Admin Config, Gold/Silver Rate, and Calendar sync managers update
 *    subscribers and enforce Admin-only writes.
 * 2. Published vs draft calendar overrides work correctly in getPublishedDayOverride.
 * 3. Maintenance mode, force update, and AdMob/Direct Ads sync helpers run cleanly offline.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const storageMap = new Map<string, string>();
const mockLocalStorage = {
  getItem: (key: string) => (storageMap.has(key) ? storageMap.get(key)! : null),
  setItem: (key: string, val: string) => {
    storageMap.set(key, String(val));
  },
  removeItem: (key: string) => {
    storageMap.delete(key);
  },
  clear: () => {
    storageMap.clear();
  },
  key: (i: number) => Array.from(storageMap.keys())[i] ?? null,
  get length() {
    return storageMap.size;
  },
};

(globalThis as any).__GHAULE_OFFLINE_TEST__ = true;
(globalThis as any).localStorage = mockLocalStorage;
(globalThis as any).window = {
  location: { hostname: 'localhost' },
  localStorage: mockLocalStorage,
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
};

import { adminRoleManager, SUPER_ADMIN_EMAIL } from './adminRoleManager';
import { appConfigManager } from './appConfigManager';
import { goldSilverRateManager } from './goldSilverRateManager';
import { calendarVersionManager } from './calendarVersionManager';
import { admobConfigManager } from './admobConfigManager';
import { directAdsService } from './directAdsService';
import type { UserProfile } from '../types';

const ADMIN_USER: UserProfile = {
  uid: 'uid_admin_sync',
  email: SUPER_ADMIN_EMAIL,
  name: 'Gaule Admin',
  provider: 'google.com',
  accountStatus: 'active',
  isGuest: false,
  role: 'admin',
  createdAt: Date.now(),
  lastLogin: Date.now(),
};

const NORMAL_USER: UserProfile = {
  uid: 'uid_regular_user',
  email: 'someone@example.com',
  name: 'Normal User',
  provider: 'google.com',
  accountStatus: 'active',
  isGuest: false,
  role: 'user',
  createdAt: Date.now(),
  lastLogin: Date.now(),
};

function grantAdminSession() {
  const now = Date.now();
  const ok = adminRoleManager.grantVerifiedSuperAdminSession({
    uid: ADMIN_USER.uid,
    email: SUPER_ADMIN_EMAIL,
    authMethod: 'firebase_online',
    unlockedAt: now,
    expiresAt: now + 30 * 60_000,
    lastActivityAt: now,
  });
  assert.equal(ok, true);
}

test('appConfigManager blocks non-admin writes and notifies subscribers on verified Admin updates', async () => {
  adminRoleManager.clearRole();

  const blocked = await appConfigManager.updateBranding({ appTitle: 'Hacked Title' });
  assert.equal(blocked.success, false);

  grantAdminSession();

  let observedTitle = '';
  let observedMaintenance = false;
  const unsub = appConfigManager.subscribe((cfg) => {
    observedTitle = cfg.branding.appTitle;
    observedMaintenance = cfg.maintenance.maintenanceMode;
  });

  const brandRes = await appConfigManager.updateBranding({
    appTitle: 'GAULE PRO SYNC',
    appSubtitle: 'Live Mobile Sync',
  });
  assert.equal(brandRes.success, true);
  assert.equal(observedTitle, 'GAULE PRO SYNC');

  const maintRes = await appConfigManager.updateMaintenanceAndUpdates({
    maintenanceMode: true,
    latestAppVersion: '9.9.9',
    minAppVersion: '9.0.0',
    forceUpdate: true,
  });
  assert.equal(maintRes.success, true);
  assert.equal(observedMaintenance, true);
  assert.equal(appConfigManager.isMaintenanceActive(), true);
  assert.equal(appConfigManager.isUpdateAvailable(), true);
  assert.equal(appConfigManager.isForceUpdateRequired(), true);

  // Restore clean defaults
  await appConfigManager.updateMaintenanceAndUpdates({
    maintenanceMode: false,
    latestAppVersion: '2.5.0',
    minAppVersion: '2.0.0',
    forceUpdate: false,
  });
  unsub();
  adminRoleManager.clearRole();
});

test('goldSilverRateManager blocks non-admin users and pushes rate updates to subscribers', async () => {
  adminRoleManager.clearRole();
  const denied = await goldSilverRateManager.updateRates(
    { gold_rate_per_tola: 175000, silver_rate_per_tola: 2300 },
    NORMAL_USER
  );
  assert.equal(denied.success, false);

  grantAdminSession();
  let lastGold = 0;
  let lastSilver = 0;
  const unsub = goldSilverRateManager.subscribe((r) => {
    lastGold = r.gold_rate_per_tola;
    lastSilver = r.silver_rate_per_tola;
  });

  const ok = await goldSilverRateManager.updateRates(
    { gold_rate_per_tola: 181250, silver_rate_per_tola: 2450 },
    ADMIN_USER
  );
  assert.equal(ok.success, true);
  assert.equal(lastGold, 181250);
  assert.equal(lastSilver, 2450);

  unsub();
  adminRoleManager.clearRole();
});

test('calendarVersionManager applies overrides ONLY from published datasets and exposes safe cloud sync', async () => {
  grantAdminSession();

  const ds = await calendarVersionManager.getYearDataset(2083);
  ds.status = 'draft';
  await calendarVersionManager.updateDayEntry(
    2083,
    1,
    1,
    { festivals: 'Draft New Year Festival', isHoliday: true },
    ADMIN_USER
  );

  // Ensure draft status does not expose published override
  const draftOverride = calendarVersionManager.getPublishedDayOverride(2083, 1, 1);
  if (draftOverride) {
    assert.notEqual(draftOverride.festivals, 'Draft New Year Festival');
  }

  const draftCopy = await calendarVersionManager.getYearDataset(2083);
  draftCopy.months[0].data[0].festivals = 'Published New Year 2083';
  draftCopy.months[0].data[0].isHoliday = true;

  const pubRes = await calendarVersionManager.publishDataset(draftCopy, ADMIN_USER);
  assert.equal(pubRes.success, true);

  const publishedOverride = calendarVersionManager.getPublishedDayOverride(2083, 1, 1);
  assert.ok(publishedOverride);
  assert.equal(publishedOverride?.festivals, 'Published New Year 2083');
  assert.equal(publishedOverride?.isHoliday, true);

  // Non-throwing sync startup calls offline
  appConfigManager.startCloudSync();
  goldSilverRateManager.startCloudSync();
  calendarVersionManager.startCloudSync();
  admobConfigManager.startCloudSync();
  directAdsService.startCloudSync();

  adminRoleManager.clearRole();
});

test('AdvancedMilkManager removes permanent per-customer Share Key bar, code viewer button, and auto-key generation', () => {
  const milkManagerSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/milk/AdvancedMilkManager.tsx'),
    'utf8'
  );
  assert.equal(milkManagerSrc.includes('customer-share-code-bar'), false);
  assert.equal(milkManagerSrc.includes('customer-share-code-'), false);
  assert.equal(milkManagerSrc.includes('milk-open-code-viewer-button'), false);
  assert.equal(milkManagerSrc.includes('SharedHisabViewerModal'), false);
  assert.equal(milkManagerSrc.includes('ensureMilkCustomerShareCodes'), false);
  assert.equal(milkManagerSrc.includes('shareCodeMap'), false);
});

