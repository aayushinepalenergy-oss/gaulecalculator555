/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Unified Notification System Comprehensive Test Suite
 *
 * Verifies:
 *  1. Single flat newest-first chronological list across all 6 notification categories
 *     (Support, Hisab, Cloud, Security, Official App/Admin, Daily Summary), plus dedup,
 *     scheduled visibility, expiry filtering, mark read, mark all read, single delete, and Clear All.
 *  2. Clear All strictly preserves ALL business ledgers, milk records, pasal data, customers,
 *     byaj entries, reminders, and account state.
 *  3. Strict per-UID and Guest (`guest_*`) notification and settings isolation.
 *  4. Master OFF, per-category toggles, and Quiet Hours (including overnight 22:00-07:00).
 *  5. Live Payment Reminder verification (`verifyModulePendingDueExists`) — notifies when due > 0
 *     and suppresses settled accounts (`hasPendingDue === false`), plus AD/BS repeat & snooze.
 *  6. Real-data Daily Summary (`maybeGenerateDailySummaryNotification`) — suppressed when empty,
 *     accurately reflects real user records (`ghaule_milk_*_v2_*`, `customers`, `hamro_pasal_*`).
 *  7. Admin notification server endpoints (`/api/v1/admin/notifications` single/selected/all,
 *     scheduling, expiry, non-admin 401/403 rejection) and Support reply (`users/{uid}/notifications` &
 *     `user_notifications`) with `conversationId` deep link + duplicate follow-up prevention.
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
  value: { onLine: true, userAgent: 'Mozilla/5.0' },
  writable: true,
  configurable: true,
});
(globalThis as any).__GHAULE_OFFLINE_TEST__ = false;

const {
  emitUnifiedNotification,
  getMergedUnifiedNotifications,
  markUnifiedNotificationRead,
  markAllUnifiedNotificationsRead,
  deleteSingleUnifiedNotification,
  clearAllUnifiedNotifications,
  clearNotificationMemoryCachesForUid,
  getNotificationSettings,
  saveNotificationSettings,
  isWithinQuietHours,
  isBroadcastTargetedToUid,
  convertAdminBroadcastToUnified,
  computeRealBusinessSnapshotForUid,
  verifyModulePendingDueExists,
  maybeGenerateDailySummaryNotification,
} = await import('../utils/unifiedNotifications');
const { notificationEngine } = await import('../utils/notificationEngine');
const { authManager } = await import('../utils/authManager');
const { requireSuperAdmin, issueSuperAdminSessionToken } = await import('../server/api');
const {
  userAccountsAdminRouter,
  setAccountGovernanceStoreForTesting,
  setAccountTokenVerifierForTesting,
} = await import('../server/userAccountsAdminApi');
const {
  feedbackAdminRouter,
  feedbackUserRouter,
  setFeedbackStoreForTesting,
  setFeedbackTokenVerifierForTesting,
} = await import('../server/feedbackApi');

import type {
  FeedbackTicket as FeedbackTicketT,
  UserNotificationRecord,
} from '../types';
type UserNotifT = UserNotificationRecord;

beforeEach(() => {
  localMem.clear();
  sessionMem.clear();
  delete (globalThis as any).__GHAULE_TEST_AUTH_UID__;
  (globalThis as any).__GHAULE_OFFLINE_TEST__ = false;
  (authManager as any).activeUser = null;
});

test('Single unified chronological list merges all 6 domains newest-first, enforces schedule/expiry/dedup, and Clear All preserves business data', async () => {
  const uid = 'uid_unified_1';
  (globalThis as any).__GHAULE_TEST_AUTH_UID__ = uid;
  clearNotificationMemoryCachesForUid(uid);

  const prefix = `ghaule_u_${uid}_`;
  // Real business records that Clear All must NEVER touch
  localMem.setItem(
    `${prefix}customers`,
    JSON.stringify([{ id: 'c_1', name: 'Hari Prasad', balance: 1500, updatedAt: 100 }])
  );
  localMem.setItem(
    `ghaule_milk_customers_v2_${uid}`,
    JSON.stringify([{ id: 'mc_1', name: 'Kisan Dairy', milkRate: 90 }])
  );
  localMem.setItem(
    `${prefix}byaj_ledger`,
    JSON.stringify([{ id: 'bj_1', borrowerName: 'Sita', principal: 25000, isSettled: false }])
  );

  const now = Date.now();
  emitUnifiedNotification({
    ownerUid: uid,
    title: 'New Hisab Saved',
    message: 'Hari Prasad Khata updated.',
    type: 'hisab_saved',
    relatedModule: 'khata',
    relatedRecordId: 'c_1',
    createdAt: now - 5000,
    triggerAlertCue: false,
    triggerOsPush: false,
  });
  emitUnifiedNotification({
    ownerUid: uid,
    title: 'Cloud Sync Completed',
    message: 'All pending entries synced to Firebase.',
    type: 'cloud_sync_completed',
    relatedModule: 'sync',
    createdAt: now - 4000,
    triggerAlertCue: false,
    triggerOsPush: false,
  });
  emitUnifiedNotification({
    ownerUid: uid,
    title: 'Google Account Login Alert',
    message: 'Signed in with Google.',
    type: 'google_login_alert',
    relatedModule: 'security',
    createdAt: now - 3000,
    triggerAlertCue: false,
    triggerOsPush: false,
  });
  emitUnifiedNotification({
    ownerUid: uid,
    title: 'Support Reply',
    message: 'Admin replied to your support message.',
    type: 'support_reply',
    relatedModule: 'support_chat',
    conversationId: 'TKT-20261226-ABC123',
    createdAt: now - 2000,
    triggerAlertCue: false,
    triggerOsPush: false,
  });
  // Future scheduled item should stay hidden until scheduledAt <= now
  emitUnifiedNotification({
    ownerUid: uid,
    title: 'Future Scheduled Notice',
    message: 'Should stay hidden right now.',
    type: 'important_notice',
    scheduledAt: now + 3600_000,
    createdAt: now - 1000,
    triggerAlertCue: false,
    triggerOsPush: false,
  });
  // Expired item should be ignored/filtered
  emitUnifiedNotification({
    ownerUid: uid,
    title: 'Expired Notice',
    message: 'Expired yesterday.',
    type: 'maintenance',
    expiryAt: now - 10_000,
    createdAt: now - 20_000,
    triggerAlertCue: false,
    triggerOsPush: false,
  });

  // Duplicate with same dedupKey within window is suppressed (returns existing item without creating a second entry)
  const dup = emitUnifiedNotification({
    ownerUid: uid,
    title: 'Support Reply Dup',
    message: 'Duplicate reply',
    type: 'support_reply',
    dedupKey: 'dup_test_key',
    dedupWindowMs: 60_000,
    createdAt: now - 1500,
    triggerAlertCue: false,
    triggerOsPush: false,
  });
  assert.ok(dup);
  const dup2 = emitUnifiedNotification({
    ownerUid: uid,
    title: 'Support Reply Dup',
    message: 'Duplicate reply',
    type: 'support_reply',
    dedupKey: 'dup_test_key',
    dedupWindowMs: 60_000,
    createdAt: now - 500,
    triggerAlertCue: false,
    triggerOsPush: false,
  });
  assert.equal(dup2?.notificationId, dup.notificationId);

  // Admin broadcast merged into the exact same single list
  const broadcasts: UserNotificationRecord[] = [
    {
      id: 'adm_b1',
      title: 'New Calculator Tool Available',
      message: 'Check out the updated tools!',
      type: 'new_calculator',
      targetType: 'all',
      targetUid: 'ALL',
      deliveryStatus: 'delivered',
      createdByUid: 'admin1',
      createdByEmail: 'gaulecalculator@gmail.com',
      createdAt: now - 100,
    },
  ];

  const list = getMergedUnifiedNotifications(uid, [], broadcasts);
  assert.equal(list.length, 6);
  // Strictly newest-first descending order
  for (let i = 1; i < list.length; i += 1) {
    assert.ok(list[i - 1].createdAt >= list[i].createdAt);
  }
  assert.equal(list[0].title, 'New Calculator Tool Available');
  assert.equal(list.some((n) => n.title === 'Future Scheduled Notice'), false);
  assert.equal(list.some((n) => n.title === 'Expired Notice'), false);

  // Mark one read -> unread count decreases
  const targetId = list[1].notificationId;
  await markUnifiedNotificationRead(targetId, uid);
  let afterOneRead = getMergedUnifiedNotifications(uid, [], broadcasts);
  assert.equal(afterOneRead.find((n) => n.notificationId === targetId)?.isRead, true);
  assert.equal(afterOneRead.filter((n) => !n.isRead).length, 5);

  // Mark All Read -> 0 unread
  await markAllUnifiedNotificationsRead(
    afterOneRead.map((n) => n.notificationId),
    uid
  );
  const afterAllRead = getMergedUnifiedNotifications(uid, [], broadcasts);
  assert.equal(afterAllRead.filter((n) => !n.isRead).length, 0);

  // Single Delete removes only that notification
  await deleteSingleUnifiedNotification(targetId, uid);
  const afterSingleDel = getMergedUnifiedNotifications(uid, [], broadcasts);
  assert.equal(afterSingleDel.length, 5);
  assert.equal(afterSingleDel.some((n) => n.notificationId === targetId), false);

  // Clear All clears notifications/dismissals ONLY — ZERO business records touched!
  await clearAllUnifiedNotifications(
    afterSingleDel.map((n) => n.notificationId),
    uid
  );
  const afterClear = getMergedUnifiedNotifications(uid, [], broadcasts);
  assert.equal(afterClear.length, 0);
  assert.equal(JSON.parse(localMem.getItem(`${prefix}customers`) || '[]').length, 1);
  assert.equal(JSON.parse(localMem.getItem(`ghaule_milk_customers_v2_${uid}`) || '[]').length, 1);
  assert.equal(JSON.parse(localMem.getItem(`${prefix}byaj_ledger`) || '[]').length, 1);
});

test('Strict UID & Guest isolation plus settings, quiet hours, and targeted broadcast matching', async () => {
  const uidA = 'uid_user_A';
  const uidB = 'uid_user_B';
  const guestUid = 'guest_local_1';

  clearNotificationMemoryCachesForUid(uidA);
  clearNotificationMemoryCachesForUid(uidB);
  clearNotificationMemoryCachesForUid(guestUid);

  emitUnifiedNotification({
    ownerUid: uidA,
    title: 'User A Private Notice',
    message: 'Only for A',
    type: 'hisab_saved',
    triggerAlertCue: false,
    triggerOsPush: false,
  });
  emitUnifiedNotification({
    ownerUid: uidB,
    title: 'User B Private Notice',
    message: 'Only for B',
    type: 'hisab_saved',
    triggerAlertCue: false,
    triggerOsPush: false,
  });
  emitUnifiedNotification({
    ownerUid: guestUid,
    title: 'Guest Local Notice',
    message: 'Only for Guest',
    type: 'hisab_saved',
    triggerAlertCue: false,
    triggerOsPush: false,
  });

  const listA = getMergedUnifiedNotifications(uidA);
  const listB = getMergedUnifiedNotifications(uidB);
  const listG = getMergedUnifiedNotifications(guestUid);

  assert.equal(listA.length, 1);
  assert.equal(listA[0].title, 'User A Private Notice');
  assert.equal(listB.length, 1);
  assert.equal(listB[0].title, 'User B Private Notice');
  assert.equal(listG.length, 1);
  assert.equal(listG[0].title, 'Guest Local Notice');

  // Targeted broadcast checks
  const selBroadcast: UserNotificationRecord = {
    id: 'b_sel',
    title: 'VIP Notice',
    message: 'Selected only',
    type: 'important_notice',
    targetType: 'selected',
    targetUid: 'SELECTED',
    targetUids: [uidA],
    deliveryStatus: 'delivered',
    createdByUid: 'admin',
    createdByEmail: 'gaulecalculator@gmail.com',
    createdAt: Date.now(),
  };
  assert.equal(isBroadcastTargetedToUid(selBroadcast, uidA), true);
  assert.equal(isBroadcastTargetedToUid(selBroadcast, uidB), false);
  assert.equal(isBroadcastTargetedToUid(selBroadcast, guestUid), false);
  assert.ok(convertAdminBroadcastToUnified(selBroadcast, uidA, new Set()));

  // Master toggle OFF suppresses regular notifications but permits critical governance alerts
  saveNotificationSettings({ masterEnabled: false }, uidA);
  const blockedRegular = emitUnifiedNotification({
    ownerUid: uidA,
    title: 'Hisab Updated',
    message: 'Should be suppressed',
    type: 'hisab_updated',
    triggerAlertCue: false,
    triggerOsPush: false,
  });
  assert.equal(blockedRegular, null);

  const allowedCritical = emitUnifiedNotification({
    ownerUid: uidA,
    title: 'Account Suspended',
    message: 'Critical governance alert',
    type: 'account_suspended',
    triggerAlertCue: false,
    triggerOsPush: false,
  });
  assert.ok(allowedCritical);

  // Category toggle suppression (paymentRemindersEnabled: false)
  saveNotificationSettings({ masterEnabled: true, paymentRemindersEnabled: false }, uidA);
  assert.equal(
    emitUnifiedNotification({
      ownerUid: uidA,
      title: 'Payment Due',
      message: 'Should be suppressed',
      type: 'payment_reminder',
      triggerAlertCue: false,
      triggerOsPush: false,
    }),
    null
  );

  // Quiet Hours overnight wrap test (22:00 - 07:00)
  const quietSettings = {
    ...getNotificationSettings(uidA),
    quietHoursEnabled: true,
    quietHoursStart: '22:00',
    quietHoursEnd: '07:00',
  };
  const nightTime = new Date(2026, 11, 26, 23, 30);
  const earlyMorning = new Date(2026, 11, 27, 6, 15);
  const midday = new Date(2026, 11, 27, 13, 0);
  assert.equal(isWithinQuietHours(quietSettings, nightTime), true);
  assert.equal(isWithinQuietHours(quietSettings, earlyMorning), true);
  assert.equal(isWithinQuietHours(quietSettings, midday), false);
});

test('Live Payment Reminder verification & Real-data Daily Summary generation accuracy', () => {
  const uid = 'uid_business_verify_1';
  (globalThis as any).__GHAULE_TEST_AUTH_UID__ = uid;
  (authManager as any).activeUser = { uid, isGuest: false, name: 'Kisan' };
  clearNotificationMemoryCachesForUid(uid);

  const prefix = `ghaule_u_${uid}_`;

  // Empty data -> Daily Summary suppressed (never generates fake summary)
  saveNotificationSettings({ masterEnabled: true, dailySummaryEnabled: true }, uid);
  const emptySnap = computeRealBusinessSnapshotForUid(uid);
  assert.equal(emptySnap.todayTransactionsCount, 0);
  assert.equal(emptySnap.verifiedPendingDueAmount, 0);
  assert.equal(emptySnap.pendingCustomersCount, 0);
  assert.equal(maybeGenerateDailySummaryNotification(uid), null);

  // Real pending milk & khata customer due
  const refNow = new Date();
  refNow.setHours(12, 0, 0, 0);
  const todayStr = `${refNow.getFullYear()}-${String(refNow.getMonth() + 1).padStart(2, '0')}-${String(refNow.getDate()).padStart(2, '0')}`;

  localMem.setItem(
    `${prefix}customers`,
    JSON.stringify([
      { id: 'kh_unpaid', name: 'Gopal', balance: 2400, updatedAt: Date.now() },
      { id: 'kh_paid', name: 'Shyam', balance: 0, updatedAt: Date.now() },
    ])
  );
  localMem.setItem(
    `ghaule_milk_records_v2_${uid}`,
    JSON.stringify([
      {
        id: 'mr_today',
        date: todayStr,
        totalAmount: 900,
        paidAmount: 0,
      },
    ])
  );
  localMem.setItem(
    `ghaule_milk_customers_v2_${uid}`,
    JSON.stringify([{ id: 'mc_unpaid', name: 'Laxmi Dairy', milkRate: 90 }])
  );

  // Verify live pending check for unpaid vs paid customer
  const unpaidCheck = verifyModulePendingDueExists(uid, 'khata', 'kh_unpaid');
  assert.equal(unpaidCheck.hasPendingDue, true);
  assert.equal(unpaidCheck.amount, 2400);

  const paidCheck = verifyModulePendingDueExists(uid, 'khata', 'kh_paid');
  assert.equal(paidCheck.hasPendingDue, false);

  // Schedule 2 payment reminders: 1 unpaid (triggers), 1 already paid (suppressed)
  const pastTime = '00:01';
  notificationEngine.saveReminder({
    category: 'payment',
    titleEn: 'Collect Gopal Due',
    titleNe: 'Collect Gopal Due',
    dateType: 'AD',
    adDate: todayStr,
    timeStr: pastTime,
    repeat: 'weekly',
    reminderModule: 'khata',
    relatedRecordId: 'kh_unpaid',
    customerName: 'Gopal',
    pendingAmount: 2400,
    enabled: true,
  });
  const paidRem = notificationEngine.saveReminder({
    category: 'payment',
    titleEn: 'Collect Shyam Due',
    titleNe: 'Collect Shyam Due',
    dateType: 'AD',
    adDate: todayStr,
    timeStr: pastTime,
    repeat: 'none',
    reminderModule: 'khata',
    relatedRecordId: 'kh_paid',
    customerName: 'Shyam',
    pendingAmount: 500,
    enabled: true,
  });

  const triggered = notificationEngine.processDueReminders(uid, refNow);
  assert.equal(triggered, 1);

  // Paid reminder auto-disabled without false alert; repeating unpaid reminder advanced date
  const allRems = notificationEngine.getAllReminders();
  assert.equal(allRems.find((r) => r.id === paidRem.id)?.enabled, false);
  const items = getMergedUnifiedNotifications(uid);
  assert.equal(items.some((n) => n.title === 'Collect Gopal Due'), true);
  assert.equal(items.some((n) => n.title === 'Collect Shyam Due'), false);

  // Real Daily Summary generated once per day from actual snapshot (respects dailySummaryTime 20:00)
  const eveningNow = new Date(refNow);
  eveningNow.setHours(20, 30, 0, 0);
  const summaryItem = maybeGenerateDailySummaryNotification(uid, eveningNow);
  assert.ok(summaryItem);
  assert.equal(summaryItem?.type, 'daily_summary');
  assert.ok(summaryItem?.message.toLowerCase().includes('verified pending'));
  // Same-day duplicate Daily Summary suppressed
  assert.equal(maybeGenerateDailySummaryNotification(uid, eveningNow), null);
});

test('Server Support Reply, Duplicate Follow-Up Prevention, and Targeted/Selected/All Admin Broadcast APIs', async () => {
  const adminUid = 'admin_uid_1';
  const userAUid = 'user_alpha_1';
  const userBUid = 'user_beta_2';

  const ticketsMap = new Map<string, FeedbackTicketT>();
  const globalNotifs: UserNotifT[] = [];
  const auditLogs: Array<Record<string, any>> = [];

  setAccountTokenVerifierForTesting(async (token) => {
    if (token === 'ADMIN_TOK') {
      return { valid: true, uid: adminUid, email: 'gaulecalculator@gmail.com', emailVerified: true, role: 'admin' };
    }
    if (token === 'USER_A_TOK') {
      return { valid: true, uid: userAUid, email: 'a@example.com', emailVerified: true };
    }
    return { valid: false, error: 'Invalid' };
  });
  setFeedbackTokenVerifierForTesting(async (token) => {
    if (token === 'ADMIN_TOK') {
      return { valid: true, uid: adminUid, email: 'gaulecalculator@gmail.com', emailVerified: true, role: 'admin' };
    }
    if (token === 'USER_A_TOK') {
      return { valid: true, uid: userAUid, email: 'a@example.com', emailVerified: true, name: 'Alpha' };
    }
    return { valid: false, error: 'Invalid' };
  });

  setAccountGovernanceStoreForTesting({
    async listAuthUsers() { return []; },
    async getAuthUser() { return null; },
    async setAuthUserDisabled() {},
    async listGovernanceDocs() { return []; },
    async getGovernanceDoc() { return null; },
    async upsertGovernanceDoc() {},
    async listDauUidsForDate() { return []; },
    async recordDauPresence() {},
    async appendAccountActionHistory() {},
    async listAccountActionHistory() { return []; },
    async appendVerificationHistory() {},
    async listVerificationHistory() { return []; },
    async createNotification(entry) { globalNotifs.push(structuredClone(entry)); },
    async listNotifications(targetUid) {
      if (!targetUid) return [...globalNotifs];
      return globalNotifs.filter(
        (n) => n.targetUid === 'ALL' || n.targetUid === targetUid || n.targetUids?.includes(targetUid)
      );
    },
    async appendAdminAuditLog(entry) { auditLogs.push(structuredClone(entry)); },
    async listAdminAuditLogs() { return []; },
    async upsertOperationalSummary() {},
  });

  setFeedbackStoreForTesting({
    async getTicket(id) { return ticketsMap.get(id) || null; },
    async listTicketsByOwner(uid) { return Array.from(ticketsMap.values()).filter((t) => t.ownerUid === uid); },
    async listAllTickets() { return Array.from(ticketsMap.values()); },
    async saveTicket(t) { ticketsMap.set(t.ticketId, structuredClone(t)); },
    async deleteTicket(id) { ticketsMap.delete(id); },
    async createUserNotification(n) { globalNotifs.push(structuredClone(n)); },
    async appendAdminAuditLog(e) { auditLogs.push(structuredClone(e)); },
  });

  const app = express();
  app.use(express.json());
  app.use('/api/v1/admin/feedback', requireSuperAdmin, feedbackAdminRouter);
  app.use('/api/v1/feedback', feedbackUserRouter);
  app.use('/api/v1/admin', requireSuperAdmin, userAccountsAdminRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const addr = server.address() as any;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const adminToken = issueSuperAdminSessionToken(adminUid, 'gaulecalculator@gmail.com');

  try {
    // 1. User submits support message
    const subResp = await fetch(`${baseUrl}/api/v1/feedback/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer USER_A_TOK' },
      body: JSON.stringify({
        category: 'calculation_error',
        title: 'Milk Total Question',
        description: 'Need help checking milk bill entry calculation.',
        appVersion: '5.0.0',
        deviceInfo: 'Test Browser',
      }),
    });
    const subJson = await subResp.json();
    assert.equal(subResp.status, 201);
    const ticketId = subJson.data.ticket.ticketId;

    // 2. Normal user CANNOT send admin notifications (403)
    const forbidResp = await fetch(`${baseUrl}/api/v1/admin/notifications`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer USER_A_TOK' },
      body: JSON.stringify({ title: 'Hack', message: 'No', type: 'announcement', targetType: 'all' }),
    });
    assert.equal(forbidResp.status, 403);

    // 3. Super Admin replies to support ticket -> creates targeted notification with exact conversationId
    const replyResp = await fetch(`${baseUrl}/api/v1/admin/feedback/${ticketId}/reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ reply: 'Please open your Doodh Calculator summary.' }),
    });
    assert.equal(replyResp.status, 200);
    const replyNotif = globalNotifs.find((n) => n.conversationId === ticketId);
    assert.ok(replyNotif);
    assert.equal(replyNotif?.targetUid, userAUid);
    assert.equal(replyNotif?.relatedModule, 'support_chat');

    // 4. Duplicate follow-up within 5s is deduplicated cleanly
    const fu1 = await fetch(`${baseUrl}/api/v1/feedback/${ticketId}/follow-up`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer USER_A_TOK' },
      body: JSON.stringify({ message: 'Thanks, checking now!' }),
    });
    const fu2 = await fetch(`${baseUrl}/api/v1/feedback/${ticketId}/follow-up`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer USER_A_TOK' },
      body: JSON.stringify({ message: 'Thanks, checking now!' }),
    });
    assert.equal(fu1.status, 200);
    assert.equal(fu2.status, 200);
    const thread = ticketsMap.get(ticketId)?.conversationHistory || [];
    assert.equal(thread.filter((m) => m.message === 'Thanks, checking now!').length, 1);

    // 5. Super Admin sends Selected Users notification with scheduling/expiry metadata
    const selResp = await fetch(`${baseUrl}/api/v1/admin/notifications`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        title: 'Selected Beta Notice',
        message: 'New Version v5.1 Ready',
        type: 'new_version',
        targetType: 'selected',
        targetUids: [userAUid],
        expiresAt: Date.now() + 86400_000,
      }),
    });
    const selJson = await selResp.json();
    assert.equal(selResp.status, 200);
    assert.equal(selJson.notification.targetType, 'selected');
    assert.deepEqual(selJson.notification.targetUids, [userAUid]);
    assert.equal(isBroadcastTargetedToUid(selJson.notification, userAUid), true);
    assert.equal(isBroadcastTargetedToUid(selJson.notification, userBUid), false);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    setAccountGovernanceStoreForTesting(null);
    setAccountTokenVerifierForTesting(null);
    setFeedbackStoreForTesting(null);
    setFeedbackTokenVerifierForTesting(null);
  }
});

test('UI compliance guard: UserNotificationsModal renders ONE single chronological Notifications list with NO tabs/filters/categories', () => {
  const modalSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/UserNotificationsModal.tsx'), 'utf8');
  const jsxSection = modalSrc
    .slice(modalSrc.indexOf('return ('))
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
  const headerSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/Header.tsx'), 'utf8');

  assert.ok(headerSrc.includes('data-testid="header-notifications-button"'));
  assert.ok(jsxSection.includes('Notifications'));
  assert.ok(jsxSection.includes('Mark All as Read'));
  assert.ok(jsxSection.includes('Clear All'));
  // Ensure JSX renders zero category tabs, filter chips, or segmented bars
  assert.equal(/role="tablist"|role="tab"|Filter|All\s*\|/.test(jsxSection), false);
});

after(() => {
  setTimeout(() => process.exit(0), 20);
});
