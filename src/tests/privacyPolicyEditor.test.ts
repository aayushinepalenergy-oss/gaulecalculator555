/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Full Editable Privacy Policy Test Suite
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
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
}

const memLocal = new MemoryStorage();
const memSession = new MemoryStorage();

(globalThis as any).__GHAULE_OFFLINE_TEST__ = true;
(globalThis as any).localStorage = memLocal;
(globalThis as any).sessionStorage = memSession;
(globalThis as any).CustomEvent = class MockCustomEvent {
  type: string;
  detail: any;
  constructor(type: string, init?: { detail?: any }) {
    this.type = type;
    this.detail = init?.detail;
  }
};
(globalThis as any).window = {
  location: { hostname: 'localhost', pathname: '/', hash: '', search: '' },
  localStorage: memLocal,
  sessionStorage: memSession,
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
};

const { DEFAULT_PRIVACY_POLICY, DEFAULT_PRIVACY_SECTIONS, normalizePrivacyPolicyConfig } =
  await import('../data/defaultPrivacyPolicy');
const { appConfigManager } = await import('../utils/appConfigManager');
const { adminRoleManager } = await import('../utils/adminRoleManager');

test('1. Default Privacy Policy includes 15 bilingual sections and developer attribution', () => {
  assert.equal(DEFAULT_PRIVACY_SECTIONS.length, 15);
  assert.equal(DEFAULT_PRIVACY_POLICY.sections.length, 15);
  assert.equal(DEFAULT_PRIVACY_POLICY.appName, 'GAULE Calculator');
  assert.equal(DEFAULT_PRIVACY_POLICY.developerName, 'RAJAN KUMAR THAKUR');
  assert.equal(DEFAULT_PRIVACY_POLICY.contactEmail, 'gaulecalculator@gmail.com');

  for (const sec of DEFAULT_PRIVACY_POLICY.sections) {
    assert.ok(sec.id.length > 0);
    assert.ok(sec.titleEn.length > 0);
    assert.ok(sec.titleHi.length > 0);
  }
});

test('2. normalizePrivacyPolicyConfig sanitizes custom sections and preserves safe fallbacks', () => {
  const normalizedEmpty = normalizePrivacyPolicyConfig(undefined);
  assert.equal(normalizedEmpty.sections.length, DEFAULT_PRIVACY_SECTIONS.length);
  assert.equal(normalizedEmpty.appName, DEFAULT_PRIVACY_POLICY.appName);

  const custom = normalizePrivacyPolicyConfig({
    appName: '  GAULE Pro  ',
    developerName: 'RAJAN KUMAR THAKUR',
    sections: [
      {
        id: 'custom_1',
        titleEn: '1. Custom Section',
        titleHi: '1. कस्टम अनुभाग',
        introEn: 'Intro text',
        paragraphsEn: ['First line', '', '   '],
        bulletsEn: ['Bullet A'],
        subsections: [
          {
            id: 'sub_1',
            headingEn: '1.1 Sub',
            headingHi: '1.1 उप',
            bulletsEn: ['Sub bullet'],
            bulletsHi: ['उप बुलेट'],
          },
        ],
      },
    ],
  });

  assert.equal(custom.appName, 'GAULE Pro');
  assert.equal(custom.sections.length, 1);
  assert.deepEqual(custom.sections[0].paragraphsEn, ['First line']);
  assert.deepEqual(custom.sections[0].bulletsEn, ['Bullet A']);
  assert.equal(custom.sections[0].subsections?.length, 1);
  assert.equal(custom.sections[0].subsections?.[0].headingEn, '1.1 Sub');
  assert.deepEqual(custom.sections[0].subsections?.[0].bulletsEn, ['Sub bullet']);
});

test('3. Non-admin users are blocked from modifying or resetting Privacy Policy', async () => {
  memLocal.clear();
  adminRoleManager.clearRole();

  const res = await appConfigManager.updatePrivacyPolicy({
    appName: 'Unauthorized Edit',
  });
  assert.equal(res.success, false);
  assert.ok(res.error && res.error.length > 0);

  const resetRes = await appConfigManager.resetPrivacyPolicy();
  assert.equal(resetRes.success, false);
  assert.equal(appConfigManager.getPrivacyPolicy().appName, 'GAULE Calculator');
});

test('4. Verified Admin can edit, publish, subscribe, persist, and reset Privacy Policy', async () => {
  memLocal.clear();
  adminRoleManager.clearRole();

  const now = Date.now();
  const saUser = {
    uid: 'uid_admin_privacy',
    name: 'GAULE Admin',
    email: 'gaulecalculator@gmail.com',
    provider: 'google.com',
    emailVerified: true,
    isAnonymous: false,
    isGuest: false,
    role: 'admin',
    accountStatus: 'active',
    createdAt: now,
    lastLogin: now,
  } as any;

  const granted = adminRoleManager.grantVerifiedSuperAdminSession(
    {
      uid: saUser.uid,
      email: saUser.email,
      authMethod: 'firebase_online',
      unlockedAt: now,
      expiresAt: now + 30 * 60_000,
      lastActivityAt: now,
    },
    saUser
  );
  assert.equal(granted, true);
  assert.equal(adminRoleManager.isSuperAdmin(), true);

  let observedTitle = '';
  const unsub = appConfigManager.subscribe((cfg) => {
    observedTitle = cfg.privacyPolicy?.titleEn || '';
  });

  const updateRes = await appConfigManager.updatePrivacyPolicy({
    titleEn: 'Updated Privacy Policy 2026',
    titleHi: 'अपडेटेड गोपनीयता नीति 2026',
    lastUpdatedEn: 'December 26, 2026',
    lastUpdatedHi: '26 दिसंबर 2026',
    sections: [
      ...DEFAULT_PRIVACY_SECTIONS,
      {
        id: 'sec_custom_test',
        titleEn: '16. Additional Transparency Clause',
        titleHi: '16. अतिरिक्त पारदर्शिता नियम',
        introEn: 'Added by verified admin.',
        introHi: 'सत्यापित एडमिन द्वारा जोड़ा गया।',
      },
    ],
  });

  assert.equal(updateRes.success, true);
  assert.equal(observedTitle, 'Updated Privacy Policy 2026');
  assert.equal(appConfigManager.getPrivacyPolicy().sections.length, 16);
  assert.equal(appConfigManager.getPrivacyPolicy().lastUpdatedEn, 'December 26, 2026');

  const rawSaved = memLocal.getItem('ghaule_protected_app_config_v1');
  assert.ok(rawSaved);
  const parsed = JSON.parse(rawSaved);
  assert.equal(parsed.privacyPolicy.titleEn, 'Updated Privacy Policy 2026');
  assert.equal(parsed.privacyPolicy.sections.length, 16);

  const resetRes = await appConfigManager.resetPrivacyPolicy();
  assert.equal(resetRes.success, true);
  assert.equal(appConfigManager.getPrivacyPolicy().sections.length, 15);
  assert.equal(appConfigManager.getPrivacyPolicy().titleEn, DEFAULT_PRIVACY_POLICY.titleEn);

  unsub();
  adminRoleManager.clearRole();
});

test('5. UI wiring ensures inline modal edit and Admin Panel tab are connected securely', () => {
  const modalSrc = fs.readFileSync(
    path.resolve('src/components/privacy/PrivacyPolicyModal.tsx'),
    'utf8'
  );
  const viewSrc = fs.readFileSync(
    path.resolve('src/views/PrivacyPolicyView.tsx'),
    'utf8'
  );
  const adminSrc = fs.readFileSync(
    path.resolve('src/views/AdminPanelView.tsx'),
    'utf8'
  );
  const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');

  assert.ok(modalSrc.includes('adminRoleManager.isSuperAdmin()'));
  assert.ok(modalSrc.includes('PrivacyPolicyEditor'));
  assert.ok(modalSrc.includes('RAJAN KUMAR THAKUR'));
  assert.ok(viewSrc.includes('appConfigManager.subscribe'));
  assert.ok(viewSrc.includes('policy.sections.map'));
  assert.ok(adminSrc.includes("id: 'privacy_policy'"));
  assert.ok(adminSrc.includes('<PrivacyPolicyEditor'));
  assert.ok(appSrc.includes('showToast={showToast}'));
});
