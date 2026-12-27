/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Installation Registration, Smart Notice Cutoff & Notification Health Test Suite
 */

import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';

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
  location: { hostname: 'localhost', origin: 'http://localhost:3000', search: '' },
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
  value: { onLine: true, userAgent: 'Mozilla/5.0 (Linux; Android 14; Redmi Note 13)' },
  writable: true,
  configurable: true,
});

const {
  evaluateAnnouncementAudience,
  isInstallationEligibleForAnnouncement,
  validateInstallationRegistrationPayload,
  validateSmartAnnouncementPayload,
} = await import('../../functions/src/validation');

const {
  createInMemoryInstallationsAndAnnouncementsStore,
  installationsUserRouter,
  announcementsAdminRouter,
  publishSmartAnnouncementWithStore,
  setInstallationsAndAnnouncementsStoreForTesting,
  setInstallationsTokenVerifierForTesting,
} = await import('../server/announcementsAndInstallationsApi');

const { issueSuperAdminSessionToken } = await import('../server/api');
const {
  getOrCreateInstallationId,
  getLocalInstallationState,
  registerOrSyncInstallation,
  flushPendingInstallationRegistration,
  syncEligibleInstallationNotices,
  acknowledgeNoticeDelivery,
} = await import('../utils/installationManager');
const {
  getMergedUnifiedNotifications,
  clearNotificationMemoryCachesForUid,
} = await import('../utils/unifiedNotifications');
const {
  OEM_BACKGROUND_GUIDES,
  FORCE_STOP_EXPLANATION,
  getNotificationHealthSnapshot,
} = await import('../utils/notificationHealth');

const realFetch = globalThis.fetch;

beforeEach(() => {
  localMem.clear();
  sessionMem.clear();
  (globalThis as any).__GHAULE_TEST_AUTH_UID__ = undefined;
  (globalThis as any).__GHAULE_OFFLINE_TEST__ = false;
  (globalThis.navigator as any).onLine = true;
  globalThis.fetch = realFetch;
});

after(() => {
  globalThis.fetch = realFetch;
  setInstallationsAndAnnouncementsStoreForTesting(null);
  setInstallationsTokenVerifierForTesting(null);
});

async function startTestServer(
  customFcmSender?: Parameters<typeof createInMemoryInstallationsAndAnnouncementsStore>[0]
) {
  const store = createInMemoryInstallationsAndAnnouncementsStore(customFcmSender);
  setInstallationsAndAnnouncementsStoreForTesting(store);
  setInstallationsTokenVerifierForTesting(async (token: string) => {
    if (token === 'TOK_USER_A') {
      return { valid: true, uid: 'user_a', email: 'usera@example.com' };
    }
    if (token === 'TOK_USER_B') {
      return { valid: true, uid: 'user_b', email: 'userb@example.com' };
    }
    if (token === 'TOK_ADMIN') {
      return { valid: true, uid: 'admin_rajan', email: 'gaulecalculator@gmail.com' };
    }
    return { valid: false, error: 'Invalid test token' };
  });

  const app = express();
  app.use(express.json());
  app.use('/api/v1/installations', installationsUserRouter);
  app.use('/api/v1/admin', announcementsAdminRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const addr = server.address() as any;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const adminToken = issueSuperAdminSessionToken('admin_rajan', 'gaulecalculator@gmail.com');

  return {
    store,
    baseUrl,
    adminToken,
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

test('1. Validation rejects client-spoofed timestamps and invalid installation IDs', () => {
  const badId = validateInstallationRegistrationPayload({ installationId: 'abc' }, null);
  assert.equal(badId.ok, false);

  const spoofedGoogle = validateInstallationRegistrationPayload(
    {
      installationId: 'inst-valid-1234-5678-90abcdef',
      uid: 'spoofed_uid',
      userType: 'google',
      registeredAt: 1000,
      appVersion: '2.4.0',
      platform: 'android',
      notificationPermissionStatus: 'granted',
    },
    null // unauthenticated -> cannot claim Google account
  );
  assert.equal(spoofedGoogle.ok, false);

  const valid = validateInstallationRegistrationPayload(
    {
      installationId: 'inst-valid-1234-5678-90abcdef',
      uid: 'spoofed_uid',
      userType: 'guest',
      registeredAt: 1000, // client-spoofed timestamp must be ignored by backend
      appVersion: '2.4.0',
      platform: 'android',
      notificationPermissionStatus: 'granted',
    },
    null // unauthenticated -> forced to guest / null uid
  );
  assert.equal(valid.ok, true);
  assert.equal(valid.sanitized?.uid, null);
  assert.equal(valid.sanitized?.userType, 'guest');

  const badAnn = validateSmartAnnouncementPayload({
    title: '',
    message: 'Hello',
    type: 'official_announcement',
    audienceType: 'all_eligible',
  });
  assert.equal(badAnn.ok, false);

  const badSelected = validateSmartAnnouncementPayload({
    title: 'Targeted Notice',
    message: 'Please review',
    type: 'admin_important_message',
    audienceType: 'selected_users',
    targetUids: [],
  });
  assert.equal(badSelected.ok, false);
});

test('2. Persistent installationId, offline registration queue & online recovery without fake Registered status', async () => {
  const srv = await startTestServer();
  const originalFetch = realFetch;

  globalThis.fetch = ((input: any, init?: any) => {
    const url = typeof input === 'string' ? input : input.url;
    const resolved = url.startsWith('/api/') ? `${srv.baseUrl}${url}` : url;
    return originalFetch(resolved, init);
  }) as typeof fetch;

  try {
    const id1 = getOrCreateInstallationId();
    const id2 = getOrCreateInstallationId();
    assert.equal(id1, id2);
    assert.ok(id1.length >= 16);

    // Offline attempt MUST stay pending and NEVER show fake "registered"
    (globalThis.navigator as any).onLine = false;
    const offlineState = await registerOrSyncInstallation({
      uid: null,
      isGuest: true,
      force: true,
    });
    assert.equal(offlineState.confirmedServerStatus, 'pending');
    assert.equal(offlineState.registeredAtServerMs, null);
    assert.ok(offlineState.pendingRegistration);

    const offlineHealth = getNotificationHealthSnapshot();
    assert.notEqual(offlineHealth.firebaseDeviceRegistration, 'Registered');
    assert.equal(offlineHealth.notificationPermission, 'Denied');

    // Back online -> automatic flush registers with authoritative server timestamp
    (globalThis.navigator as any).onLine = true;
    await flushPendingInstallationRegistration();
    const onlineState = getLocalInstallationState();
    assert.equal(onlineState.confirmedServerStatus, 'registered');
    assert.ok(onlineState.registeredAtServerMs && onlineState.registeredAtServerMs > 0);
    assert.equal(onlineState.pendingRegistration, null);

    const serverInst = await srv.store.getInstallation(id1);
    assert.ok(serverInst);
    assert.equal(serverInst?.registeredAt, onlineState.registeredAtServerMs);
  } finally {
    globalThis.fetch = originalFetch;
    await srv.close();
  }
});

test('3. Immutable registeredAt across Guest -> Google -> Logout -> Account Switch & strict UID isolation', async () => {
  const srv = await startTestServer();

  try {
    const instId = 'inst-lifecycle-uuid-0001';

    // Step A: Launch as Guest
    const r1 = await fetch(`${srv.baseUrl}/api/v1/installations/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        installationId: instId,
        userType: 'guest',
        appVersion: '2.4.0',
        platform: 'android',
        fcmToken: 'fcm_token_lifecycle_123456',
        notificationPermissionStatus: 'granted',
      }),
    });
    const j1 = await r1.json();
    assert.equal(j1.success, true);
    const originalRegisteredAt = j1.installation.registeredAt;
    assert.ok(originalRegisteredAt > 0);

    // Wait 5ms then Guest upgrades to User A
    await new Promise((res) => setTimeout(res, 5));
    const r2 = await fetch(`${srv.baseUrl}/api/v1/installations/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer TOK_USER_A',
      },
      body: JSON.stringify({
        installationId: instId,
        userType: 'google',
        uid: 'user_a',
        appVersion: '2.4.0',
        platform: 'android',
        notificationPermissionStatus: 'granted',
      }),
    });
    const j2 = await r2.json();
    assert.equal(j2.installation.uid, 'user_a');
    assert.equal(j2.installation.userType, 'google');
    assert.equal(j2.installation.registeredAt, originalRegisteredAt);

    // Publish targeted notice for User A ONLY
    const createTargeted = await fetch(`${srv.baseUrl}/api/v1/admin/announcements`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${srv.adminToken}`,
      },
      body: JSON.stringify({
        announcementId: 'ann_only_user_a',
        title: 'User A Private Notice',
        message: 'Account A verification approved.',
        type: 'admin_important_message',
        priority: 'high',
        language: 'en',
        audienceType: 'selected_users',
        targetUids: ['user_a'],
        publishNow: true,
      }),
    });
    assert.equal((await createTargeted.json()).success, true);

    // User A sees it
    const noticesAsUserA = await (
      await fetch(`${srv.baseUrl}/api/v1/installations/${instId}/notices`, {
        headers: { Authorization: 'Bearer TOK_USER_A' },
      })
    ).json();
    assert.equal(noticesAsUserA.notices.length, 1);
    assert.equal(noticesAsUserA.notices[0].announcementId, 'ann_only_user_a');

    // User logs out back to Guest -> registeredAt preserved, User A notice hidden
    await fetch(`${srv.baseUrl}/api/v1/installations/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        installationId: instId,
        userType: 'guest',
        appVersion: '2.4.0',
        platform: 'android',
        notificationPermissionStatus: 'granted',
      }),
    });
    const noticesAsGuest = await (
      await fetch(`${srv.baseUrl}/api/v1/installations/${instId}/notices`)
    ).json();
    assert.equal(noticesAsGuest.notices.length, 0);

    // Switch to User B -> registeredAt STILL preserved, User A notice strictly hidden
    const r3 = await fetch(`${srv.baseUrl}/api/v1/installations/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer TOK_USER_B',
      },
      body: JSON.stringify({
        installationId: instId,
        userType: 'google',
        uid: 'user_b',
        appVersion: '2.4.0',
        platform: 'android',
        notificationPermissionStatus: 'granted',
      }),
    });
    const j3 = await r3.json();
    assert.equal(j3.installation.registeredAt, originalRegisteredAt);

    const noticesAsUserB = await (
      await fetch(`${srv.baseUrl}/api/v1/installations/${instId}/notices`, {
        headers: { Authorization: 'Bearer TOK_USER_B' },
      })
    ).json();
    assert.equal(noticesAsUserB.notices.length, 0);
  } finally {
    await srv.close();
  }
});

test('4. Smart notice cutoff excludes post-cutoff new installs & reinstalls while delivering to pre-cutoff Google (multi-device), Guest & offline devices', async () => {
  const srv = await startTestServer(async ({ tokens }) =>
    tokens.map((token) => ({ token, success: true }))
  );

  try {
    const t0 = 1_700_000_000_000;
    const cutoff = t0 + 10_000;
    const tAfter = t0 + 20_000;

    // Pre-cutoff installations:
    // - user_a has 2 registered devices
    // - guest_1 has 1 registered device
    // - user_offline has 1 registered device (no FCM token, offline at publish time)
    await srv.store.upsertInstallation({
      installationId: 'inst_user_a_phone1',
      uid: 'user_a',
      userType: 'google',
      appVersion: '2.4.0',
      platform: 'android',
      status: 'active',
      fcmToken: 'tok_a_1_1234567890',
      hasFcmToken: true,
      notificationPermissionStatus: 'granted',
      nowMs: t0 + 1000,
    });
    await srv.store.upsertInstallation({
      installationId: 'inst_user_a_phone2',
      uid: 'user_a',
      userType: 'google',
      appVersion: '2.4.0',
      platform: 'web',
      status: 'active',
      fcmToken: 'tok_a_2_1234567890',
      hasFcmToken: true,
      notificationPermissionStatus: 'granted',
      nowMs: t0 + 2000,
    });
    await srv.store.upsertInstallation({
      installationId: 'inst_guest_1',
      uid: null,
      userType: 'guest',
      appVersion: '2.4.0',
      platform: 'android',
      status: 'active',
      fcmToken: null,
      hasFcmToken: false,
      notificationPermissionStatus: 'granted',
      nowMs: t0 + 3000,
    });
    await srv.store.upsertInstallation({
      installationId: 'inst_offline_pre',
      uid: null,
      userType: 'guest',
      appVersion: '2.4.0',
      platform: 'android',
      status: 'active',
      fcmToken: null,
      hasFcmToken: false,
      notificationPermissionStatus: 'denied',
      nowMs: t0 + 4000,
    });

    // Save draft, then publish at `cutoff` while a new install already exists at `cutoff + 5000` (simulate post-cutoff check)
    await srv.store.upsertInstallation({
      installationId: 'inst_new_post_cutoff',
      uid: 'user_new',
      userType: 'google',
      appVersion: '2.4.0',
      platform: 'android',
      status: 'active',
      fcmToken: 'tok_new_1234567890',
      hasFcmToken: true,
      notificationPermissionStatus: 'granted',
      nowMs: tAfter,
    });
    // Also a reinstalled device after cutoff
    await srv.store.upsertInstallation({
      installationId: 'inst_reinstall_post_cutoff',
      uid: 'user_a',
      userType: 'google',
      appVersion: '2.4.0',
      platform: 'android',
      status: 'active',
      fcmToken: 'tok_reinstall_123456',
      hasFcmToken: true,
      notificationPermissionStatus: 'granted',
      nowMs: tAfter + 1000,
    });

    await srv.store.saveAnnouncement({
      announcementId: 'ann_v24_release',
      title: 'GAULE v2.4 Update',
      message: 'New background reminder reliability upgrade is live.',
      type: 'new_app_update',
      priority: 'normal',
      language: 'en',
      audienceType: 'all_eligible',
      targetUids: [],
      status: 'draft',
      createdAt: t0 + 5000,
      updatedAt: t0 + 5000,
      scheduledFor: null,
      publishedAt: null,
      eligibleInstallationCutoff: null,
      expiresAt: cutoff + 86_400_000,
      relatedModule: 'notifications',
      createdByUid: 'admin_rajan',
      createdByEmail: 'gaulecalculator@gmail.com',
      eligibleUsersCount: 0,
      eligibleGuestInstallationsCount: 0,
      excludedNewInstallationsCount: 0,
      acceptedByFcmCount: 0,
      deliveredCount: 0,
      readCount: 0,
      pendingCount: 0,
      failedCount: 0,
    });

    const published = await publishSmartAnnouncementWithStore(srv.store, 'ann_v24_release', cutoff);
    assert.equal(published.publishedAt, cutoff);
    assert.equal(published.eligibleInstallationCutoff, cutoff);
    assert.equal(published.eligibleUsersCount, 1); // 1 unique Google user (user_a) across 2 devices
    assert.equal(published.eligibleGuestInstallationsCount, 2); // inst_guest_1 & inst_offline_pre
    assert.equal(published.pendingCount, 4); // 2 Google installations + 2 Guest installations
    assert.equal(published.excludedNewInstallationsCount, 2); // new + reinstall
    assert.equal(published.acceptedByFcmCount, 2); // only tokens sent for pre-cutoff installs
    assert.equal(published.deliveredCount, 0); // NOT assumed delivered just because FCM accepted!

    // Multi-device user_a receives on phone1 & phone2
    const p1Notices = await srv.store.listEligibleNoticesForInstallation('inst_user_a_phone1', 'user_a', cutoff + 500);
    const p2Notices = await srv.store.listEligibleNoticesForInstallation('inst_user_a_phone2', 'user_a', cutoff + 500);
    assert.equal(p1Notices.length, 1);
    assert.equal(p2Notices.length, 1);

    // Pre-cutoff guest & offline devices receive it
    const g1Notices = await srv.store.listEligibleNoticesForInstallation('inst_guest_1', null, cutoff + 500);
    const offlineNotices = await srv.store.listEligibleNoticesForInstallation('inst_offline_pre', null, cutoff + 500);
    assert.equal(g1Notices.length, 1);
    assert.equal(offlineNotices.length, 1);

    // Post-cutoff brand new install AND reinstall MUST receive ZERO notices even with same UID
    const newNotices = await srv.store.listEligibleNoticesForInstallation('inst_new_post_cutoff', 'user_new', tAfter + 5000);
    const reinstallNotices = await srv.store.listEligibleNoticesForInstallation('inst_reinstall_post_cutoff', 'user_a', tAfter + 5000);
    assert.equal(newNotices.length, 0);
    assert.equal(reinstallNotices.length, 0);

    // Pure rule helper sanity check across audience types
    const allInsts = await srv.store.listInstallations();
    const guestOnlyEval = evaluateAnnouncementAudience(
      allInsts as any,
      { ...published, audienceType: 'guest_only' } as any,
      cutoff + 100
    );
    assert.equal(guestOnlyEval.eligibleGuestInstallationsCount, 2);
    assert.equal(guestOnlyEval.eligibleUsersCount, 0);

    const googleOnlyEval = evaluateAnnouncementAudience(
      allInsts as any,
      { ...published, audienceType: 'google_only' } as any,
      cutoff + 100
    );
    assert.equal(googleOnlyEval.eligibleUsersCount, 1);
    assert.equal(googleOnlyEval.eligibleInstallations.length, 2);
    assert.equal(googleOnlyEval.eligibleGuestInstallationsCount, 0);

    // Expiry blocks future visibility
    assert.equal(
      isInstallationEligibleForAnnouncement(
        { installationId: 'inst_guest_1', registeredAt: t0 + 3000, status: 'active', userType: 'guest' } as any,
        published as any,
        (published.expiresAt || cutoff) + 1
      ),
      false
    );
  } finally {
    await srv.close();
  }
});

test('5. Delivery ACK idempotency, stale FCM token cleanup, client notice sync & Admin auth enforcement', async () => {
  const srv = await startTestServer(async ({ tokens }) =>
    tokens.map((token) =>
      token === 'stale_token_dead_12345'
        ? {
            token,
            success: false,
            errorCode: 'messaging/registration-token-not-registered',
            errorMessage: 'Requested entity was not found.',
          }
        : { token, success: true }
    )
  );

  const originalFetch = realFetch;
  globalThis.fetch = ((input: any, init?: any) => {
    const url = typeof input === 'string' ? input : input.url;
    const resolved = url.startsWith('/api/') ? `${srv.baseUrl}${url}` : url;
    return originalFetch(resolved, init);
  }) as typeof fetch;

  try {
    // Unauthorized requests to admin routes fail closed
    const unauthInst = await fetch(`${srv.baseUrl}/api/v1/admin/installations`);
    assert.equal(unauthInst.status, 401);
    const userForbid = await fetch(`${srv.baseUrl}/api/v1/admin/announcements`, {
      headers: { Authorization: 'Bearer TOK_USER_A' },
    });
    assert.equal(userForbid.status, 403);

    // Register local client installation + one stale-token installation
    const clientInstId = getOrCreateInstallationId();
    (globalThis as any).__GHAULE_TEST_AUTH_UID__ = undefined;
    const localReg = await registerOrSyncInstallation({ uid: null, isGuest: true, force: true });
    assert.equal(localReg.confirmedServerStatus, 'registered');

    await srv.store.upsertInstallation({
      installationId: 'inst_stale_token_001',
      uid: null,
      userType: 'guest',
      appVersion: '2.4.0',
      platform: 'android',
      status: 'active',
      fcmToken: 'stale_token_dead_12345',
      hasFcmToken: true,
      notificationPermissionStatus: 'granted',
      nowMs: Date.now() - 5000,
    });

    await new Promise((r) => setTimeout(r, 5));

    // Publish as admin
    const pubRes = await fetch(`${srv.baseUrl}/api/v1/admin/announcements`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${srv.adminToken}`,
      },
      body: JSON.stringify({
        announcementId: 'ann_guest_sync_test',
        title: 'Festive Backup Reminder',
        message: 'Back up your Khata and Milk records before travel.',
        type: 'official_announcement',
        priority: 'normal',
        language: 'en',
        audienceType: 'all_eligible',
        publishNow: true,
      }),
    });
    const pubJson = await pubRes.json();
    assert.equal(pubJson.success, true);
    assert.equal(pubJson.announcement.failedCount, 1);

    // Stale token was removed cleanly
    const staleAfter = await srv.store.getInstallation('inst_stale_token_001');
    assert.equal(staleAfter?.fcmToken, null);
    assert.equal(staleAfter?.hasFcmToken, false);

    // Guest client sync pulls notice into Unified Notifications and ACKs delivered once
    clearNotificationMemoryCachesForUid('guest_local');
    const synced = await syncEligibleInstallationNotices('guest_local');
    assert.equal(synced.length, 1);

    // Wait briefly for delivered ACK promise, then send duplicate delivered + read ACKs
    await new Promise((r) => setTimeout(r, 40));
    await acknowledgeNoticeDelivery('ann_guest_sync_test', 'delivered');
    await acknowledgeNoticeDelivery('ann_guest_sync_test', 'read');
    await acknowledgeNoticeDelivery('ann_guest_sync_test', 'read');

    const annAfterAck = await srv.store.getAnnouncement('ann_guest_sync_test');
    assert.equal(annAfterAck?.deliveredCount, 1);
    assert.equal(annAfterAck?.readCount, 1);

    const unifiedList = getMergedUnifiedNotifications('guest_local');
    assert.equal(unifiedList.some((n) => n.notificationId === 'ann_ann_guest_sync_test'), true);

    // Verify Admin installations list strips any raw fcmToken secret while exposing hasFcmToken
    const adminInstList = await (
      await fetch(`${srv.baseUrl}/api/v1/admin/installations`, {
        headers: { Authorization: `Bearer ${srv.adminToken}` },
      })
    ).json();
    assert.equal(adminInstList.success, true);
    assert.ok(adminInstList.summary.total >= 2);
    assert.equal(
      adminInstList.installations.every((i: any) => i.fcmToken === undefined),
      true
    );
    assert.equal(
      adminInstList.installations.some((i: any) => i.installationId === clientInstId),
      true
    );
  } finally {
    globalThis.fetch = originalFetch;
    await srv.close();
  }
});

test('6. OEM background guides, Force Stop explanation & single-list Notifications UI invariant', () => {
  const expectedOems = ['xiaomi', 'oppo', 'vivo', 'realme', 'samsung', 'oneplus', 'other'] as const;
  for (const key of expectedOems) {
    const guide = OEM_BACKGROUND_GUIDES[key];
    assert.ok(guide);
    assert.ok(guide.steps.length >= 2);
    assert.ok(guide.caveat.length > 10);
  }
  assert.match(FORCE_STOP_EXPLANATION, /Force Stop/i);
  assert.match(FORCE_STOP_EXPLANATION, /manually open GAULE Calculator again/i);

  const modalSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/UserNotificationsModal.tsx'),
    'utf8'
  );
  assert.ok(modalSrc.includes('notifications-single-list'));
  assert.equal(/role="tablist"/i.test(modalSrc), false);
});
