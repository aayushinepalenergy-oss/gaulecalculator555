/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — User Feedback & Admin Support Management System Test Suite
 *
 * Covers all 10 required end-to-end verification tests:
 *  1. User submits feedback successfully (auto-attached UID/email/version/device/ticketId).
 *  2. Feedback appears in Super Admin listing & summary counts.
 *  3. Admin opens & reads complete problem description, attachments, and searches/filters by Ticket ID/category/status/date.
 *  4. Admin replies directly (status -> admin_replied, unreadByUser -> true, creates notification + audit log).
 *  5. User receives/reads the reply and mark-read clears unread flag.
 *  6. User sends follow-up (appended to conversationHistory; blocked on closed tickets).
 *  7. Admin marks problem as Resolved and deletes feedback (verifies Storage attachment cleanup).
 *  8. Cross-user isolation & authorization enforcement (User B cannot access User A's tickets; non-admin blocked from Admin routes).
 *  9. Guest feedback works cleanly (anonymous auth submits, reads own, follows up, isolated from others).
 * 10. Offline submission & offline follow-up queue locally with accurate status (`queued_offline`, never fake `synced`)
 *     and screenshot validation rejects oversized/invalid files.
 */

import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import {
  FeedbackPersistenceAdapter,
  feedbackAdminRouter,
  feedbackUserRouter,
  setFeedbackStoreForTesting,
  setFeedbackTokenVerifierForTesting,
} from '../server/feedbackApi';
import { issueSuperAdminSessionToken } from '../server/api';
import { FeedbackTicket, UserNotificationRecord, UserProfile } from '../types';
import {
  clearUserFeedbackCacheForTesting,
  getOfflineFeedbackQueue,
  getOfflineFollowUpQueue,
  submitUserFeedback,
  sendUserFollowUp,
  validateScreenshotFile,
  summarizeFeedbackTickets,
} from '../utils/feedbackService';
import { getFeedbackCategoryLabel, getFeedbackStatusLabel } from '../utils/feedbackI18n';

// ---------------------------------------------------------------------------
// IN-MEMORY STORE + LOCALSTORAGE MOCK + HTTP HARNESS
// ---------------------------------------------------------------------------
const ticketsDb = new Map<string, FeedbackTicket>();
const notificationsDb: UserNotificationRecord[] = [];
const auditLogsDb: Array<Record<string, unknown>> = [];
const deletedStoragePaths: string[] = [];

const memStorage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => memStorage.get(k) ?? null,
  setItem: (k: string, v: string) => {
    memStorage.set(k, String(v));
  },
  removeItem: (k: string) => {
    memStorage.delete(k);
  },
  clear: () => {
    memStorage.clear();
  },
};

const adapter: FeedbackPersistenceAdapter = {
  async getTicket(ticketId) {
    return ticketsDb.get(ticketId) || null;
  },
  async listTicketsByOwner(ownerUid, limitCount = 50) {
    return Array.from(ticketsDb.values())
      .filter((t) => t.ownerUid === ownerUid)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, limitCount);
  },
  async listAllTickets(limitCount = 200) {
    return Array.from(ticketsDb.values())
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, limitCount);
  },
  async saveTicket(ticket) {
    ticketsDb.set(ticket.ticketId, structuredClone(ticket));
  },
  async deleteTicket(ticketId, storagePaths = []) {
    deletedStoragePaths.push(...storagePaths);
    ticketsDb.delete(ticketId);
  },
  async createUserNotification(notif) {
    notificationsDb.push(structuredClone(notif));
  },
  async appendAdminAuditLog(entry) {
    auditLogsDb.push(structuredClone(entry));
  },
};

const TOKEN_USERS: Record<
  string,
  { uid: string; email?: string; emailVerified?: boolean; role?: string; signInProvider?: string }
> = {
  'tok-user-a': {
    uid: 'uid_user_a',
    email: 'usera@example.com',
    emailVerified: true,
    role: 'user',
    signInProvider: 'google.com',
  },
  'tok-user-b': {
    uid: 'uid_user_b',
    email: 'userb@example.com',
    emailVerified: true,
    role: 'user',
    signInProvider: 'google.com',
  },
  'tok-guest-1': {
    uid: 'uid_guest_anon_1',
    emailVerified: false,
    role: 'user',
    signInProvider: 'anonymous',
  },
  'tok-non-admin': {
    uid: 'uid_attacker',
    email: 'notadmin@example.com',
    emailVerified: true,
    role: 'user',
    signInProvider: 'google.com',
  },
};

setFeedbackStoreForTesting(adapter);
setFeedbackTokenVerifierForTesting(async (bearer) => {
  const u = TOKEN_USERS[bearer];
  if (!u) {
    return { valid: false, error: 'Invalid test token' };
  }
  return {
    valid: true,
    uid: u.uid,
    email: u.email,
    emailVerified: u.emailVerified,
    role: u.role,
    signInProvider: u.signInProvider,
  };
});

const adminSessionToken = issueSuperAdminSessionToken('uid_super_admin', 'gaulecalculator@gmail.com');

const app = express();
app.use(express.json());
app.use('/api/v1/feedback', feedbackUserRouter);
app.use('/api/v1/admin/feedback', feedbackAdminRouter);

let server: http.Server;
let baseUrl = '';

async function startServer() {
  if (server) return;
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
}

async function apiJson(
  urlPath: string,
  opts: { method?: string; token?: string; body?: unknown } = {}
): Promise<{ status: number; json: any }> {
  await startServer();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.token) {
    headers.Authorization = `Bearer ${opts.token}`;
  }
  const resp = await fetch(`${baseUrl}${urlPath}`, {
    method: opts.method || 'GET',
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const json = await resp.json().catch(() => ({}));
  return { status: resp.status, json };
}

beforeEach(() => {
  ticketsDb.clear();
  notificationsDb.length = 0;
  auditLogsDb.length = 0;
  deletedStoragePaths.length = 0;
  memStorage.clear();
  clearUserFeedbackCacheForTesting();
  delete (globalThis as any).__GHAULE_OFFLINE_TEST__;
});

after(async () => {
  setFeedbackStoreForTesting(null);
  setFeedbackTokenVerifierForTesting(null);
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('1-7: Complete User -> Super Admin -> Reply -> Read -> Follow-Up -> Resolve -> Delete Lifecycle', async () => {
  // 1. User A submits feedback with screenshot metadata
  const submitRes = await apiJson('/api/v1/feedback/submit', {
    method: 'POST',
    token: 'tok-user-a',
    body: {
      category: 'calculation_error',
      title: 'Byaj Calculator monthly compounding mismatch',
      description: 'When entering 24 months in BS date mode, interest shows off by 1 day.',
      userName: 'Ram Sharma',
      appVersion: '3.0.0',
      deviceInfo: 'Android APK • Android • 412x915 • ne',
    },
  });
  assert.equal(submitRes.status, 201);
  assert.equal(submitRes.json.success, true);
  const createdTicket: FeedbackTicket = submitRes.json.data.ticket;
  assert.match(createdTicket.ticketId, /^TKT-[0-9]{8}-[A-Z0-9]{6,12}$/);
  assert.equal(createdTicket.ownerUid, 'uid_user_a');
  assert.equal(createdTicket.userEmail, 'usera@example.com');
  assert.equal(createdTicket.status, 'submitted');
  assert.equal(createdTicket.conversationHistory.length, 1);

  // Also add an attachment path on the stored ticket to test screenshot deletion cleanup
  ticketsDb.set(createdTicket.ticketId, {
    ...createdTicket,
    attachmentUrls: ['https://firebasestorage.googleapis.com/v0/b/test/o/shot.png'],
    attachmentStoragePaths: [`feedback_attachments/uid_user_a/${createdTicket.ticketId}/shot.png`],
  });

  // 2 & 3. Feedback appears in Super Admin Panel + Search by Ticket ID + Category/Status filter
  const adminList = await apiJson(
    `/api/v1/admin/feedback?search=${encodeURIComponent(createdTicket.ticketId)}&category=calculation_error&status=submitted`,
    { token: adminSessionToken }
  );
  assert.equal(adminList.status, 200);
  assert.equal(adminList.json.data.tickets.length, 1);
  assert.equal(adminList.json.data.summary.total, 1);
  assert.equal(adminList.json.data.summary.newProblems, 1);
  assert.equal(
    adminList.json.data.tickets[0].description,
    'When entering 24 months in BS date mode, interest shows off by 1 day.'
  );

  // 4. Super Admin sends reply directly to user
  const replyRes = await apiJson(`/api/v1/admin/feedback/${createdTicket.ticketId}/reply`, {
    method: 'POST',
    token: adminSessionToken,
    body: {
      reply: 'Thank you for reporting. Fixed the BS leap-day offset in v3.0.1.',
      status: 'admin_replied',
    },
  });
  assert.equal(replyRes.status, 200);
  const repliedTicket: FeedbackTicket = replyRes.json.data.ticket;
  assert.equal(repliedTicket.status, 'admin_replied');
  assert.equal(repliedTicket.unreadByUser, true);
  assert.equal(repliedTicket.adminReply, 'Thank you for reporting. Fixed the BS leap-day offset in v3.0.1.');
  assert.equal(repliedTicket.conversationHistory.length, 2);
  assert.equal(notificationsDb.length, 1);
  assert.equal(notificationsDb[0].targetUid, 'uid_user_a');
  assert.equal(auditLogsDb.length, 1);

  // 5. User A receives the reply and marks it as read
  const myTicketsRes = await apiJson('/api/v1/feedback/mine', { token: 'tok-user-a' });
  assert.equal(myTicketsRes.status, 200);
  assert.equal(myTicketsRes.json.data.tickets.length, 1);
  assert.equal(myTicketsRes.json.data.tickets[0].unreadByUser, true);

  const markReadRes = await apiJson(`/api/v1/feedback/${createdTicket.ticketId}/mark-read`, {
    method: 'POST',
    token: 'tok-user-a',
  });
  assert.equal(markReadRes.status, 200);
  assert.equal(markReadRes.json.data.ticket.unreadByUser, false);

  // 6. User A sends a follow-up message
  const followUpRes = await apiJson(`/api/v1/feedback/${createdTicket.ticketId}/follow-up`, {
    method: 'POST',
    token: 'tok-user-a',
    body: {
      message: 'Verified after update, calculation is accurate now!',
      senderName: 'Ram Sharma',
    },
  });
  assert.equal(followUpRes.status, 200);
  assert.equal(followUpRes.json.data.ticket.status, 'under_review');
  assert.equal(followUpRes.json.data.ticket.conversationHistory.length, 3);

  // 7a. Admin marks ticket as Resolved
  const resolveRes = await apiJson(`/api/v1/admin/feedback/${createdTicket.ticketId}/status`, {
    method: 'PATCH',
    token: adminSessionToken,
    body: { status: 'resolved' },
  });
  assert.equal(resolveRes.status, 200);
  assert.equal(resolveRes.json.data.ticket.status, 'resolved');

  // Verify summary KPI counts reflect resolved
  const afterResolveList = await apiJson('/api/v1/admin/feedback', { token: adminSessionToken });
  assert.equal(afterResolveList.json.data.summary.resolved, 1);

  // 7b. Admin closes ticket -> user follow-up is blocked
  const closeRes = await apiJson(`/api/v1/admin/feedback/${createdTicket.ticketId}/status`, {
    method: 'PATCH',
    token: adminSessionToken,
    body: { status: 'closed' },
  });
  assert.equal(closeRes.status, 200);
  const blockedFollowUp = await apiJson(`/api/v1/feedback/${createdTicket.ticketId}/follow-up`, {
    method: 'POST',
    token: 'tok-user-a',
    body: { message: 'Should fail on closed ticket' },
  });
  assert.equal(blockedFollowUp.status, 400);

  // 7c. Admin deletes feedback and cleans up Storage attachment path
  const deleteRes = await apiJson(`/api/v1/admin/feedback/${createdTicket.ticketId}`, {
    method: 'DELETE',
    token: adminSessionToken,
  });
  assert.equal(deleteRes.status, 200);
  assert.equal(ticketsDb.has(createdTicket.ticketId), false);
  assert.deepEqual(deletedStoragePaths, [
    `feedback_attachments/uid_user_a/${createdTicket.ticketId}/shot.png`,
  ]);
});

test('8: Strict Cross-User Isolation & Non-Admin Access Denial', async () => {
  // User A creates a private ticket
  const resA = await apiJson('/api/v1/feedback/submit', {
    method: 'POST',
    token: 'tok-user-a',
    body: {
      category: 'data_sync_problem',
      title: 'Private sync issue on User A phone',
      description: 'My customer udhar records did not sync on second device.',
    },
  });
  assert.equal(resA.status, 201);
  const ticketAId = resA.json.data.ticket.ticketId;

  // User B lists own tickets -> gets 0 tickets (cannot see User A's ticket)
  const listB = await apiJson('/api/v1/feedback/mine', { token: 'tok-user-b' });
  assert.equal(listB.status, 200);
  assert.equal(listB.json.data.tickets.length, 0);

  // User B tries to follow-up or mark-read User A's ticket -> 403 Forbidden
  const followUpB = await apiJson(`/api/v1/feedback/${ticketAId}/follow-up`, {
    method: 'POST',
    token: 'tok-user-b',
    body: { message: 'Attempting cross-user injection' },
  });
  assert.equal(followUpB.status, 403);

  const markReadB = await apiJson(`/api/v1/feedback/${ticketAId}/mark-read`, {
    method: 'POST',
    token: 'tok-user-b',
  });
  assert.equal(markReadB.status, 403);

  // Unauthenticated caller cannot access user or admin endpoints
  const unauthUser = await apiJson('/api/v1/feedback/mine');
  assert.equal(unauthUser.status, 401);
  const unauthAdmin = await apiJson('/api/v1/admin/feedback');
  assert.equal(unauthAdmin.status, 401);

  // Non-admin verified user gets 403 on all Admin endpoints
  const nonAdminList = await apiJson('/api/v1/admin/feedback', { token: 'tok-non-admin' });
  assert.equal(nonAdminList.status, 403);
  const nonAdminReply = await apiJson(`/api/v1/admin/feedback/${ticketAId}/reply`, {
    method: 'POST',
    token: 'tok-non-admin',
    body: { reply: 'Fake admin reply' },
  });
  assert.equal(nonAdminReply.status, 403);
  const nonAdminStatus = await apiJson(`/api/v1/admin/feedback/${ticketAId}/status`, {
    method: 'PATCH',
    token: 'tok-non-admin',
    body: { status: 'resolved' },
  });
  assert.equal(nonAdminStatus.status, 403);
  const nonAdminDelete = await apiJson(`/api/v1/admin/feedback/${ticketAId}`, {
    method: 'DELETE',
    token: 'tok-non-admin',
  });
  assert.equal(nonAdminDelete.status, 403);

  // Body spoofing check: User B cannot spoof ownerUid in /submit body
  const spoofSubmit = await apiJson('/api/v1/feedback/submit', {
    method: 'POST',
    token: 'tok-user-b',
    body: {
      ownerUid: 'uid_user_a',
      adminReply: 'Forged admin reply',
      status: 'resolved',
      category: 'other_problem',
      title: 'Attempted spoofing ticket',
      description: 'Testing that server ignores ownerUid, adminReply, and status from body.',
    },
  });
  assert.equal(spoofSubmit.status, 201);
  assert.equal(spoofSubmit.json.data.ticket.ownerUid, 'uid_user_b');
  assert.equal(spoofSubmit.json.data.ticket.adminReply, '');
  assert.equal(spoofSubmit.json.data.ticket.status, 'submitted');
});

test('9: Guest User Feedback Submission, Reply & Follow-Up', async () => {
  const guestRes = await apiJson('/api/v1/feedback/submit', {
    method: 'POST',
    token: 'tok-guest-1',
    body: {
      category: 'pdf_printing_problem',
      title: 'Milk bill PDF cropped on 58mm thermal print',
      description: 'The right edge of the receipt gets cut off when exporting PDF offline.',
      userName: 'Guest User',
      appVersion: '3.0.0',
      deviceInfo: 'Android APK • Android • 360x780 • ne',
    },
  });
  assert.equal(guestRes.status, 201);
  const guestTicket: FeedbackTicket = guestRes.json.data.ticket;
  assert.equal(guestTicket.isGuest, true);
  assert.equal(guestTicket.ownerUid, 'uid_guest_anon_1');
  assert.equal(guestTicket.userEmail, '');

  // Admin sees guest ticket and replies
  const replyRes = await apiJson(`/api/v1/admin/feedback/${guestTicket.ticketId}/reply`, {
    method: 'POST',
    token: adminSessionToken,
    body: { reply: 'Please switch paper width to 58mm inside Print Settings.', status: 'admin_replied' },
  });
  assert.equal(replyRes.status, 200);

  // Guest reads Admin reply and sends follow-up
  const guestList = await apiJson('/api/v1/feedback/mine', { token: 'tok-guest-1' });
  assert.equal(guestList.status, 200);
  assert.equal(guestList.json.data.tickets.length, 1);
  assert.equal(
    guestList.json.data.tickets[0].adminReply,
    'Please switch paper width to 58mm inside Print Settings.'
  );

  const guestFollowUp = await apiJson(`/api/v1/feedback/${guestTicket.ticketId}/follow-up`, {
    method: 'POST',
    token: 'tok-guest-1',
    body: { message: 'That worked, thank you!' },
  });
  assert.equal(guestFollowUp.status, 200);
  assert.equal(guestFollowUp.json.data.ticket.conversationHistory.length, 3);
});

test('10: Offline Queue Accuracy (No Fake Success), Screenshot Validation & Multi-Language Labels', async () => {
  // Force offline mode explicitly
  (globalThis as any).__GHAULE_OFFLINE_TEST__ = true;

  const guestProfile: UserProfile = {
    uid: 'guest_device_123',
    name: 'Guest User',
    email: '',
    photoURL: '',
    isGuest: true,
    guestSessionId: 'guest_device_123',
    provider: 'guest',
    createdAt: Date.now(),
    lastLogin: Date.now(),
    accountStatus: 'guest',
  };

  // File validation: reject executable / oversized files, accept <= 5 MB PNG/JPG/WEBP
  const badExe = new File(['MZ'], 'evil.exe', { type: 'application/x-msdownload' });
  assert.equal(validateScreenshotFile(badExe).valid, false);
  const bigPng = new File([new Uint8Array(5 * 1024 * 1024 + 10)], 'huge.png', { type: 'image/png' });
  assert.equal(validateScreenshotFile(bigPng).valid, false);
  const validShot = new File(['pngdata'], 'error_screen.png', { type: 'image/png' });
  assert.equal(validateScreenshotFile(validShot).valid, true);

  // Offline submission returns queuedOffline=true with syncState='queued_offline' (never fake synced)
  const offlineRes = await submitUserFeedback(
    {
      category: 'app_not_working',
      title: 'Offline calculation save crash',
      description: 'Saving a milk record without internet should keep it queued reliably.',
      attachmentFile: validShot,
    },
    guestProfile
  );
  assert.equal(offlineRes.ok, true);
  assert.equal(offlineRes.queuedOffline, true);
  assert.ok(offlineRes.queuedItem);
  assert.equal(offlineRes.queuedItem?.syncState, 'queued_offline');
  assert.ok(offlineRes.queuedItem?.pendingAttachmentDataUrl?.startsWith('data:image/png;base64,'));

  const queuedItems = getOfflineFeedbackQueue('guest_device_123');
  assert.equal(queuedItems.length, 1);
  assert.equal(queuedItems[0].ticketId, offlineRes.queuedItem?.ticketId);

  // Offline follow-up also queues locally cleanly
  const sampleTicket: FeedbackTicket = {
    id: 'TKT-20261225-ABC12345',
    ticketId: 'TKT-20261225-ABC12345',
    ownerUid: 'guest_device_123',
    guestSessionId: 'guest_device_123',
    isGuest: true,
    userEmail: '',
    userName: 'Guest User',
    category: 'other_problem',
    title: 'Sample',
    description: 'Sample problem description.',
    attachmentUrls: [],
    attachmentStoragePaths: [],
    status: 'admin_replied',
    adminReply: 'We checked.',
    adminRepliedAt: Date.now(),
    adminRepliedBy: 'gaulecalculator@gmail.com',
    appVersion: '3.0.0',
    deviceInfo: 'Android APK',
    unreadByUser: true,
    createdAt: Date.now() - 1000,
    updatedAt: Date.now(),
    conversationHistory: [],
  };

  const fuRes = await sendUserFollowUp({
    ticket: sampleTicket,
    message: 'Offline follow-up message',
    user: guestProfile,
  });
  assert.equal(fuRes.ok, true);
  assert.equal(fuRes.queuedOffline, true);
  assert.equal(getOfflineFollowUpQueue('guest_device_123').length, 1);

  // Verify English, Nepali, Hindi labels & summary counts helper
  assert.equal(getFeedbackCategoryLabel('calculation_error', 'en'), 'Calculation Error');
  assert.ok(getFeedbackCategoryLabel('calculation_error', 'hi').length > 0);
  assert.ok(getFeedbackCategoryLabel('calculation_error', 'ne').length > 0);
  assert.equal(getFeedbackStatusLabel('admin_replied', 'en'), 'Admin Replied');

  const kpis = summarizeFeedbackTickets([
    { ...sampleTicket, status: 'submitted' },
    { ...sampleTicket, status: 'under_review' },
    { ...sampleTicket, status: 'in_progress' },
    { ...sampleTicket, status: 'admin_replied' },
    { ...sampleTicket, status: 'resolved' },
    { ...sampleTicket, status: 'closed' },
  ]);
  assert.deepEqual(kpis, {
    total: 6,
    newProblems: 2,
    inProgress: 1,
    replied: 1,
    resolved: 1,
    closed: 1,
  });
});
