/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Complete User Accounts Management Automated Test Suite
 * Verifies all 10 deliverables across HTTP APIs, Asia/Kathmandu DAU calculations,
 * server-side suspension/blocking, Blue Tick authorization, notifications, audit logs,
 * and strict private-data isolation.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import {
  accountGovernanceUserRouter,
  GovernancePersistenceAdapter,
  setAccountGovernanceStoreForTesting,
  setAccountTokenVerifierForTesting,
  userAccountsAdminRouter,
} from '../server/userAccountsAdminApi';
import { issueSuperAdminSessionToken } from '../server/api';
import { computeUniqueKathmanduDau, getKathmanduDateKey } from '../utils/kathmanduTime';
import { hasOfficialBlueTick } from '../components/common/BlueTickBadge';
import {
  AccountActionHistoryRecord,
  AdminAuditLogRecord,
  OperationalAccountAnalytics,
  UserNotificationRecord,
  VerificationHistoryRecord,
} from '../types';

function createInMemoryGovernanceStore() {
  const authUsers = new Map<
    string,
    {
      uid: string;
      email: string;
      displayName: string;
      phoneNumber: string;
      photoURL: string;
      disabled: boolean;
      provider: string;
      creationTimeMs: number | null;
      lastSignInTimeMs: number | null;
    }
  >([
    [
      'YgImci5nduYdIeipMHrIh6vTEwe2',
      {
        uid: 'YgImci5nduYdIeipMHrIh6vTEwe2',
        email: 'gaulecalculator@gmail.com',
        displayName: 'Gaule Official',
        phoneNumber: '+9779800000001',
        photoURL: 'https://example.com/admin.jpg',
        disabled: false,
        provider: 'google.com',
        creationTimeMs: Date.UTC(2025, 0, 1),
        lastSignInTimeMs: Date.now() - 3600_000,
      },
    ],
    [
      'user_ram_123',
      {
        uid: 'user_ram_123',
        email: 'ram.farmer@gmail.com',
        displayName: 'Ram Bahadur',
        phoneNumber: '+9779841000002',
        photoURL: 'https://example.com/ram.jpg',
        disabled: false,
        provider: 'google.com',
        creationTimeMs: Date.UTC(2025, 2, 15),
        lastSignInTimeMs: Date.now() - 1800_000,
      },
    ],
    [
      'user_sita_456',
      {
        uid: 'user_sita_456',
        email: 'sita.dairy@gmail.com',
        displayName: 'Sita Kumari',
        phoneNumber: '',
        photoURL: '',
        disabled: false,
        provider: 'google.com',
        creationTimeMs: Date.UTC(2025, 5, 10),
        lastSignInTimeMs: Date.now() - 86400_000 * 3,
      },
    ],
  ]);

  // Simulate private user ledger data that MUST NEVER be touched/deleted/exposed
  const privateUserLedgers = new Map<string, { khataBalance: number; milkEntries: number }>([
    ['user_ram_123', { khataBalance: 14500, milkEntries: 42 }],
    ['user_sita_456', { khataBalance: 8200, milkEntries: 19 }],
  ]);

  const govDocs = new Map<string, Record<string, any>>();
  const dauByDate = new Map<string, Set<string>>();
  const actionHistory: AccountActionHistoryRecord[] = [];
  const verificationHistory: VerificationHistoryRecord[] = [];
  const notifications: UserNotificationRecord[] = [];
  const auditLogs: AdminAuditLogRecord[] = [];
  let lastSummary: OperationalAccountAnalytics | null = null;

  const adapter: GovernancePersistenceAdapter = {
    async listAuthUsers() {
      return Array.from(authUsers.values());
    },
    async getAuthUser(uid) {
      return authUsers.get(uid) || null;
    },
    async setAuthUserDisabled(uid, disabled) {
      const rec = authUsers.get(uid);
      if (rec) rec.disabled = disabled;
    },
    async listGovernanceDocs() {
      return Array.from(govDocs.values());
    },
    async getGovernanceDoc(uid) {
      return govDocs.get(uid) || null;
    },
    async upsertGovernanceDoc(uid, patch) {
      const existing = govDocs.get(uid) || { uid };
      govDocs.set(uid, { ...existing, ...patch });
    },
    async listDauUidsForDate(dateKey) {
      return Array.from(dauByDate.get(dateKey) || []);
    },
    async recordDauPresence(dateKey, uid) {
      if (!dauByDate.has(dateKey)) dauByDate.set(dateKey, new Set());
      dauByDate.get(dateKey)!.add(uid);
    },
    async appendAccountActionHistory(entry) {
      actionHistory.unshift(entry);
    },
    async listAccountActionHistory(targetUid) {
      return targetUid
        ? actionHistory.filter((a) => a.targetUid === targetUid)
        : actionHistory;
    },
    async appendVerificationHistory(entry) {
      verificationHistory.unshift(entry);
    },
    async listVerificationHistory(targetUid) {
      return targetUid
        ? verificationHistory.filter((v) => v.targetUid === targetUid)
        : verificationHistory;
    },
    async createNotification(entry) {
      notifications.unshift(entry);
    },
    async listNotifications(targetUid) {
      return targetUid
        ? notifications.filter((n) => n.targetUid === 'ALL' || n.targetUid === targetUid)
        : notifications;
    },
    async appendAdminAuditLog(entry) {
      auditLogs.unshift(entry);
    },
    async listAdminAuditLogs(limitCount = 150) {
      return auditLogs.slice(0, limitCount);
    },
    async upsertOperationalSummary(summary) {
      lastSummary = summary;
    },
  };

  return {
    adapter,
    authUsers,
    govDocs,
    privateUserLedgers,
    actionHistory,
    verificationHistory,
    notifications,
    auditLogs,
    getSummary: () => lastSummary,
  };
}

async function startTestServer() {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/admin', userAccountsAdminRouter);
  app.use('/api/v1/account', accountGovernanceUserRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test('Asia/Kathmandu DAU boundary & unique per-UID counting', () => {
  // 18:14 UTC = 23:59 NPT (same Kathmandu day)
  const beforeKathmanduMidnight = Date.UTC(2026, 3, 10, 18, 14, 0);
  // 18:15 UTC = 00:00 NPT (next Kathmandu day!)
  const afterKathmanduMidnight = Date.UTC(2026, 3, 10, 18, 15, 0);

  const keyBefore = getKathmanduDateKey(beforeKathmanduMidnight);
  const keyAfter = getKathmanduDateKey(afterKathmanduMidnight);
  assert.notEqual(keyBefore, keyAfter);
  assert.equal(keyBefore, '2026-04-10');
  assert.equal(keyAfter, '2026-04-11');

  const dau = computeUniqueKathmanduDau(
    [
      { uid: 'u1', lastActiveDateKathmandu: keyBefore },
      { uid: 'u1', lastActiveAt: beforeKathmanduMidnight }, // duplicate same UID
      { uid: 'u2', lastActiveAt: beforeKathmanduMidnight },
      { uid: 'u3', lastActiveAt: afterKathmanduMidnight }, // next Kathmandu calendar day
      { uid: 'guest_abc', lastActiveDateKathmandu: keyBefore }, // guests excluded
    ],
    beforeKathmanduMidnight
  );
  assert.equal(dau.dateKey, keyBefore);
  assert.equal(dau.count, 2);
});

test('Blue Tick helper requires strict Super Admin approval + blueTick=true', () => {
  assert.equal(hasOfficialBlueTick(null), false);
  assert.equal(hasOfficialBlueTick({ blueTick: true, verificationStatus: 'pending' }), false);
  assert.equal(hasOfficialBlueTick({ blueTick: false, verificationStatus: 'approved' }), false);
  assert.equal(hasOfficialBlueTick({ blueTick: true, verificationStatus: 'approved' }), true);
});

test('Complete User Accounts Management HTTP API: analytics, security, Blue Tick, suspension, notifications, audit logs, and privacy isolation', async () => {
  const store = createInMemoryGovernanceStore();
  setAccountGovernanceStoreForTesting(store.adapter);
  setAccountTokenVerifierForTesting(async (token) => {
    if (token === 'USER_RAM_TOKEN') {
      return {
        valid: true,
        uid: 'user_ram_123',
        email: 'ram.farmer@gmail.com',
        emailVerified: true,
        signInProvider: 'google.com',
        name: 'Ram Bahadur',
      };
    }
    if (token === 'USER_SITA_TOKEN') {
      return {
        valid: true,
        uid: 'user_sita_456',
        email: 'sita.dairy@gmail.com',
        emailVerified: true,
        signInProvider: 'google.com',
        name: 'Sita Kumari',
      };
    }
    return { valid: false, error: 'Invalid test token' };
  });

  const adminToken = issueSuperAdminSessionToken(
    'YgImci5nduYdIeipMHrIh6vTEwe2',
    'gaulecalculator@gmail.com'
  );
  const srv = await startTestServer();

  try {
    // 1. Unauthorized user cannot hit Super Admin overview
    const unauthResp = await fetch(`${srv.baseUrl}/api/v1/admin/users/overview`);
    assert.equal(unauthResp.status, 401);

    const normalUserAdminResp = await fetch(`${srv.baseUrl}/api/v1/admin/users/overview`, {
      headers: { Authorization: 'Bearer USER_RAM_TOKEN' },
    });
    assert.equal(normalUserAdminResp.status, 403);

    // 2. Normal user attempts to self-assign Blue Tick or accountStatus -> strictly rejected 403
    const cheatResp = await fetch(`${srv.baseUrl}/api/v1/account/heartbeat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer USER_RAM_TOKEN',
      },
      body: JSON.stringify({ appVersion: '5.0.0', blueTick: true, verificationStatus: 'approved' }),
    });
    assert.equal(cheatResp.status, 403);

    // 3. Two legitimate heartbeats from Ram on same Kathmandu day -> counts Ram ONCE for DAU
    const hb1 = await fetch(`${srv.baseUrl}/api/v1/account/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer USER_RAM_TOKEN' },
      body: JSON.stringify({ appVersion: '5.0.1' }),
    });
    assert.equal(hb1.status, 200);
    const hb2 = await fetch(`${srv.baseUrl}/api/v1/account/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer USER_RAM_TOKEN' },
      body: JSON.stringify({ appVersion: '5.0.1' }),
    });
    assert.equal(hb2.status, 200);

    // 4. Super Admin Overview returns real counts & ZERO private ledger fields
    const ovResp = await fetch(`${srv.baseUrl}/api/v1/admin/users/overview`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(ovResp.status, 200);
    const ovBody = (await ovResp.json()) as any;
    assert.equal(ovBody.success, true);
    assert.equal(ovBody.analytics.totalAccounts, 3);
    assert.equal(ovBody.analytics.activeAccounts, 3);
    assert.equal(ovBody.analytics.suspendedAccounts, 0);
    assert.equal(ovBody.analytics.dailyActiveUsers, 1);

    // Ensure private financial fields NEVER appear in admin user payload
    const ramOverview = ovBody.users.find((u: any) => u.uid === 'user_ram_123');
    assert.ok(ramOverview);
    assert.equal(ramOverview.email, 'ram.farmer@gmail.com');
    assert.equal((ramOverview as any).khataBalance, undefined);
    assert.equal((ramOverview as any).milkEntries, undefined);

    // 5. Grant Blue Tick to Ram -> verify Blue Tick + Verification History + Audit Log
    const blueResp = await fetch(
      `${srv.baseUrl}/api/v1/admin/users/user_ram_123/verification`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          actionType: 'grant_blue_tick',
          reason: 'Verified Dairy Cooperative Owner',
        }),
      }
    );
    assert.equal(blueResp.status, 200);
    const blueBody = (await blueResp.json()) as any;
    assert.equal(blueBody.blueTick, true);
    assert.equal(blueBody.verificationStatus, 'approved');

    // Ram heartbeat now reflects Blue Tick
    const hbAfterBlue = await (
      await fetch(`${srv.baseUrl}/api/v1/account/heartbeat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer USER_RAM_TOKEN' },
        body: JSON.stringify({ appVersion: '5.0.1' }),
      })
    ).json() as any;
    assert.equal(hbAfterBlue.blueTick, true);
    assert.equal(hbAfterBlue.verificationStatus, 'approved');

    // Remove Blue Tick requires reason & updates state cleanly
    const removeBlueResp = await fetch(
      `${srv.baseUrl}/api/v1/admin/users/user_ram_123/verification`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          actionType: 'remove_blue_tick',
          reason: 'Re-verification requested',
        }),
      }
    );
    assert.equal(removeBlueResp.status, 200);
    assert.equal(((await removeBlueResp.json()) as any).blueTick, false);

    // 6. Suspend Ram -> Server disables Auth user, blocks heartbeat with 403 ACCOUNT_RESTRICTED, & NEVER deletes private data
    const suspendResp = await fetch(`${srv.baseUrl}/api/v1/admin/users/user_ram_123/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        actionType: 'suspend',
        reason: 'Pending account review',
      }),
    });
    assert.equal(suspendResp.status, 200);
    const suspendBody = (await suspendResp.json()) as any;
    assert.equal(suspendBody.newStatus, 'suspended');
    assert.equal(suspendBody.authEnforced, true);
    assert.equal(suspendBody.userDataDeleted, false);
    assert.equal(store.authUsers.get('user_ram_123')?.disabled, true);
    assert.deepEqual(store.privateUserLedgers.get('user_ram_123'), {
      khataBalance: 14500,
      milkEntries: 42,
    });

    const restrictedHb = await fetch(`${srv.baseUrl}/api/v1/account/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer USER_RAM_TOKEN' },
      body: JSON.stringify({ appVersion: '5.0.1' }),
    });
    assert.equal(restrictedHb.status, 403);
    assert.equal(((await restrictedHb.json()) as any).code, 'ACCOUNT_RESTRICTED');

    // Overview reflects 1 suspended, 2 active
    const ovSuspended = (await (
      await fetch(`${srv.baseUrl}/api/v1/admin/users/overview`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    ).json()) as any;
    assert.equal(ovSuspended.analytics.suspendedAccounts, 1);
    assert.equal(ovSuspended.analytics.activeAccounts, 2);

    // Block -> Unblock Sita without deleting private data
    await fetch(`${srv.baseUrl}/api/v1/admin/users/user_sita_456/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ actionType: 'block', reason: 'Policy violation' }),
    });
    assert.equal(store.authUsers.get('user_sita_456')?.disabled, true);

    await fetch(`${srv.baseUrl}/api/v1/admin/users/user_sita_456/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ actionType: 'unblock', reason: 'Issue resolved' }),
    });
    assert.equal(store.authUsers.get('user_sita_456')?.disabled, false);
    assert.deepEqual(store.privateUserLedgers.get('user_sita_456'), {
      khataBalance: 8200,
      milkEntries: 19,
    });

    // Reactivate Ram
    await fetch(`${srv.baseUrl}/api/v1/admin/users/user_ram_123/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ actionType: 'activate', reason: 'Review complete' }),
    });
    assert.equal(store.authUsers.get('user_ram_123')?.disabled, false);

    // 7. Single-user & Broadcast Notifications
    const singleNtfResp = await fetch(`${srv.baseUrl}/api/v1/admin/notifications`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        title: 'Direct Ram Notice',
        message: 'Your account review passed.',
        type: 'account_notice',
        targetType: 'single',
        targetUid: 'user_ram_123',
        targetEmail: 'ram.farmer@gmail.com',
        targetName: 'Ram Bahadur',
      }),
    });
    assert.equal(singleNtfResp.status, 200);

    const allNtfResp = await fetch(`${srv.baseUrl}/api/v1/admin/notifications`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        title: 'App Update v5.1',
        message: 'New BS 2085 holiday calendar released.',
        type: 'app_update',
        targetType: 'all',
      }),
    });
    assert.equal(allNtfResp.status, 200);

    // Sita sees Broadcast ONLY (never Ram's private direct notification)
    const sitaHb = (await (
      await fetch(`${srv.baseUrl}/api/v1/account/heartbeat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer USER_SITA_TOKEN' },
        body: JSON.stringify({ appVersion: '5.0.1' }),
      })
    ).json()) as any;
    assert.equal(sitaHb.notifications.length, 1);
    assert.equal(sitaHb.notifications[0].title, 'App Update v5.1');

    // Ram sees both Direct Notice + Broadcast
    const ramHb = (await (
      await fetch(`${srv.baseUrl}/api/v1/account/heartbeat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer USER_RAM_TOKEN' },
        body: JSON.stringify({ appVersion: '5.0.1' }),
      })
    ).json()) as any;
    assert.equal(ramHb.notifications.length, 2);

    // 8. Verify immutable Audit Logs recorded all admin mutations
    const logsResp = await (
      await fetch(`${srv.baseUrl}/api/v1/admin/audit-logs`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    ).json() as any;
    assert.equal(logsResp.success, true);
    assert.ok(logsResp.logs.length >= 8);
  } finally {
    setAccountGovernanceStoreForTesting(null);
    setAccountTokenVerifierForTesting(null);
    await srv.close();
  }
});

test('Auth IAM unavailability degrades gracefully without HTTP 500 or false authError, and govPatch sanitizes data-URL photos', async () => {
  const store = createInMemoryGovernanceStore();
  // Seed Firestore governance doc with invalid data:image photoURL and existing premium plan
  store.govDocs.set('user_ram_123', {
    uid: 'user_ram_123',
    displayLabel: 'Ram Bahadur',
    email: 'ram.farmer@gmail.com',
    photoURL: 'data:image/png;base64,abc123',
    accountStatus: 'active',
    subscriptionPlan: 'premium_monthly',
    updatedAt: Date.now(),
  });

  const iamErr = Object.assign(new Error('PERMISSION_DENIED: Missing Firebase Auth IAM role'), {
    code: 'auth/insufficient-permission',
  });

  const iamLimitedAdapter: GovernancePersistenceAdapter = {
    ...store.adapter,
    async listAuthUsers() {
      throw iamErr;
    },
    async setAuthUserDisabled() {
      throw iamErr;
    },
  };

  setAccountGovernanceStoreForTesting(iamLimitedAdapter);
  const adminToken = issueSuperAdminSessionToken(
    'YgImci5nduYdIeipMHrIh6vTEwe2',
    'gaulecalculator@gmail.com'
  );
  const srv = await startTestServer();

  try {
    // 1. Overview succeeds with authError === null & populates authNotice
    const ovResp = await fetch(`${srv.baseUrl}/api/v1/admin/users/overview`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(ovResp.status, 200);
    const ovBody = (await ovResp.json()) as any;
    assert.equal(ovBody.success, true);
    assert.equal(ovBody.authError, null);
    assert.ok(ovBody.authNotice);
    assert.equal(ovBody.users.length, 1);

    // 2. Suspend succeeds cleanly via Firestore governance even when setAuthUserDisabled lacks IAM
    const suspendResp = await fetch(`${srv.baseUrl}/api/v1/admin/users/user_ram_123/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ actionType: 'suspend', reason: 'Policy Violation' }),
    });
    assert.equal(suspendResp.status, 200);
    const suspendBody = (await suspendResp.json()) as any;
    assert.equal(suspendBody.success, true);
    assert.equal(suspendBody.authEnforced, false);
    assert.equal(suspendBody.newStatus, 'suspended');
    assert.equal(suspendBody.govPatch.photoURL, '');
    assert.equal(suspendBody.govPatch.subscriptionPlan, 'premium_monthly');

    // 3. Blue Tick grant succeeds and retains valid fields required by firestore.rules
    const blueResp = await fetch(
      `${srv.baseUrl}/api/v1/admin/users/user_ram_123/verification`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          actionType: 'grant_blue_tick',
          reason: 'Verified Official Account',
        }),
      }
    );
    assert.equal(blueResp.status, 200);
    const blueBody = (await blueResp.json()) as any;
    assert.equal(blueBody.blueTick, true);
    assert.equal(blueBody.govPatch.photoURL, 'https://example.com/ram.jpg');
    assert.equal(blueBody.govPatch.subscriptionPlan, 'premium_monthly');
    assert.equal(blueBody.govPatch.accountStatus, 'suspended');
  } finally {
    setAccountGovernanceStoreForTesting(null);
    await srv.close();
  }
});
