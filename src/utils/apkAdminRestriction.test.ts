/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Unit tests verifying that Android APK runtime strictly disables all Admin
 * options, sessions, role elevation, and login paths while keeping Web intact.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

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

import {
  isAndroidNativeApp,
  isAdminAccessEnabledInCurrentPlatform,
} from './androidBridge';
import { adminRoleManager, SUPER_ADMIN_EMAIL } from './adminRoleManager';
import { superAdminAuth } from './superAdminAuth';

function resetWindowToWeb() {
  (globalThis as any).window = {
    location: { hostname: 'localhost' },
    localStorage: mockLocalStorage,
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
  };
  adminRoleManager.clearRole();
}

test('Standard Web runtime allows Admin access and session validation', () => {
  resetWindowToWeb();
  assert.equal(isAndroidNativeApp(), false);
  assert.equal(isAdminAccessEnabledInCurrentPlatform(), true);

  const now = Date.now();
  const granted = adminRoleManager.grantVerifiedSuperAdminSession({
    uid: 'uid_owner_web',
    email: SUPER_ADMIN_EMAIL,
    authMethod: 'firebase_online',
    unlockedAt: now,
    expiresAt: now + 30 * 60_000,
    lastActivityAt: now,
  });

  assert.equal(granted, true);
  assert.equal(adminRoleManager.isSuperAdmin(), true);
  assert.equal(superAdminAuth.isSessionValid(), true);

  adminRoleManager.clearRole();
});

test('Android APK WebView bridges completely block Admin access, role sync, and login', async () => {
  resetWindowToWeb();
  (globalThis as any).window.AndroidApp = { getAppVersion: () => '1.0.0' };
  (globalThis as any).window.AndroidAuth = {};

  assert.equal(isAndroidNativeApp(), true);
  assert.equal(isAdminAccessEnabledInCurrentPlatform(), false);

  const now = Date.now();
  const granted = adminRoleManager.grantVerifiedSuperAdminSession({
    uid: 'uid_owner_apk',
    email: SUPER_ADMIN_EMAIL,
    authMethod: 'firebase_online',
    unlockedAt: now,
    expiresAt: now + 30 * 60_000,
    lastActivityAt: now,
  });

  assert.equal(granted, false);
  assert.equal(adminRoleManager.isSuperAdmin(), false);
  assert.equal(adminRoleManager.getCurrentRole(), 'user');
  assert.equal(superAdminAuth.isSessionValid(), false);

  const syncedRole = await adminRoleManager.verifyAndSyncRole({
    uid: 'uid_owner_apk',
    email: SUPER_ADMIN_EMAIL,
    name: 'Owner',
    provider: 'google.com',
    accountStatus: 'active',
    isGuest: false,
    role: 'admin',
    createdAt: now,
    lastLogin: now,
  });
  assert.equal(syncedRole, 'user');

  const credRes = await superAdminAuth.authenticateWithCredentials(SUPER_ADMIN_EMAIL, 'test-pass');
  assert.equal(credRes.success, false);

  const syncedSession = superAdminAuth.syncSessionFromRoleManager();
  assert.equal(syncedSession, false);
});

test('Android WebViewAssetLoader hostname (appassets.androidplatform.net) also disables Admin', () => {
  resetWindowToWeb();
  (globalThis as any).window.location = { hostname: 'appassets.androidplatform.net' };

  assert.equal(isAndroidNativeApp(), true);
  assert.equal(isAdminAccessEnabledInCurrentPlatform(), false);
  assert.equal(adminRoleManager.isSuperAdmin(), false);
});
