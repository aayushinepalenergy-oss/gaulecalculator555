/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — User Feedback & Admin Support Backend API
 *
 * Security Guarantees:
 * 1. User routes (`/api/v1/feedback/*`) verify the Firebase RS256 ID Token and derive
 *    `ownerUid` strictly from the verified JWT `sub` claim (never from request body).
 * 2. Users can read, create, mark read, and follow up ONLY on their own tickets.
 *    Users cannot read other users' tickets or modify admin-only fields.
 * 3. Admin routes (`/api/v1/admin/feedback/*`) enforce `requireSuperAdmin`
 *    (`gaulecalculator@gmail.com` + `email_verified == true` + `role == 'admin'`).
 * 4. If server Admin SDK IAM is unavailable in a preview environment, endpoints return
 *    503 `ADMIN_IAM_UNAVAILABLE` cleanly so the client uses rule-enforced Firebase SDK.
 */

import { Router, Request, Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getApps, getApp, initializeApp, App } from 'firebase-admin/app';
import { getFirestore, Firestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { getMessaging } from 'firebase-admin/messaging';
import {
  requireSuperAdmin,
  verifyFirebaseIdToken,
  VerifiedFirebaseIdToken,
} from './api';
import {
  FeedbackAdminSummaryCounts,
  FeedbackConversationMessage,
  FeedbackProblemCategory,
  FeedbackTicket,
  FeedbackTicketStatus,
  UserNotificationRecord,
} from '../types';
import {
  isValidFirestoreDatabaseId,
  resolveFirebaseProjectId,
  resolveFirestoreDatabaseId,
} from './firebaseConfigResolver';

const ALLOWED_CATEGORIES = new Set<FeedbackProblemCategory>([
  'app_not_working',
  'calculation_error',
  'login_problem',
  'google_account_problem',
  'data_sync_problem',
  'data_missing',
  'pdf_printing_problem',
  'feature_request',
  'other_problem',
]);

const ALLOWED_STATUSES = new Set<FeedbackTicketStatus>([
  'submitted',
  'under_review',
  'in_progress',
  'admin_replied',
  'resolved',
  'closed',
]);

const TICKET_ID_RE = /^TKT-[0-9]{8}-[A-Z0-9]{6,12}$/;

function loadFirebaseAppletConfig(): { projectId?: string; firestoreDatabaseId?: string; storageBucket?: string } {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      return JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    }
  } catch {
    // ignore missing config
  }
  return {};
}

const APPLET_CFG = loadFirebaseAppletConfig();
const FIREBASE_PROJECT_ID = resolveFirebaseProjectId(
  process.env.FIREBASE_PROJECT_ID,
  APPLET_CFG.projectId
);
const FIRESTORE_DATABASE_ID = resolveFirestoreDatabaseId(
  process.env.FIREBASE_DATABASE_ID,
  APPLET_CFG.firestoreDatabaseId
);
const SUPER_ADMIN_EMAIL = (process.env.SUPER_ADMIN_EMAIL || 'gaulecalculator@gmail.com')
  .trim()
  .toLowerCase();

export interface FeedbackPersistenceAdapter {
  getTicket: (ticketId: string) => Promise<FeedbackTicket | null>;
  listTicketsByOwner: (ownerUid: string, limitCount?: number) => Promise<FeedbackTicket[]>;
  listAllTickets: (limitCount?: number) => Promise<FeedbackTicket[]>;
  saveTicket: (ticket: FeedbackTicket) => Promise<void>;
  deleteTicket: (ticketId: string, storagePaths?: string[]) => Promise<void>;
  createUserNotification: (notif: UserNotificationRecord) => Promise<void>;
  appendAdminAuditLog: (entry: {
    id: string;
    adminUid: string;
    adminEmail: string;
    targetUid: string;
    actionType: string;
    previousStatus?: string;
    newStatus?: string;
    reason?: string;
    timestamp: number;
  }) => Promise<void>;
  notifyAdminOfSupportMessage?: (
    ticket: FeedbackTicket,
    messagePreview: string,
    nowMs: number
  ) => Promise<void>;
}

let customFeedbackAdapter: FeedbackPersistenceAdapter | null = null;
let customFeedbackTokenVerifier: ((token: string) => Promise<VerifiedFirebaseIdToken>) | null = null;

export function setFeedbackStoreForTesting(adapter: FeedbackPersistenceAdapter | null): void {
  customFeedbackAdapter = adapter;
}

export function setFeedbackTokenVerifierForTesting(
  verifier: ((token: string) => Promise<VerifiedFirebaseIdToken>) | null
): void {
  customFeedbackTokenVerifier = verifier;
}

function getAdminApp(): App {
  if (!process.env.GOOGLE_APPLICATION_CREDENTIALS && FIREBASE_PROJECT_ID) {
    process.env.GOOGLE_CLOUD_QUOTA_PROJECT = FIREBASE_PROJECT_ID;
  }
  return getApps().length > 0 ? getApp() : initializeApp({ projectId: FIREBASE_PROJECT_ID });
}

function getAdminFirestore(): Firestore {
  const app = getAdminApp();
  if (isValidFirestoreDatabaseId(FIRESTORE_DATABASE_ID) && FIRESTORE_DATABASE_ID !== '(default)') {
    return getFirestore(app, FIRESTORE_DATABASE_ID);
  }
  return getFirestore(app);
}

function isFirestoreIamPermissionError(err: any): boolean {
  const msg = String(err?.message || err || '');
  return (
    err?.code === 7 ||
    err?.code === 'permission-denied' ||
    /PERMISSION_DENIED|Missing or insufficient permissions/i.test(msg)
  );
}

const defaultFeedbackAdapter: FeedbackPersistenceAdapter = {
  async getTicket(ticketId) {
    const snap = await getAdminFirestore().collection('feedback_tickets').doc(ticketId).get();
    return snap.exists ? (snap.data() as FeedbackTicket) : null;
  },
  async listTicketsByOwner(ownerUid, limitCount = 50) {
    const snap = await getAdminFirestore()
      .collection('feedback_tickets')
      .where('ownerUid', '==', ownerUid)
      .orderBy('updatedAt', 'desc')
      .limit(limitCount)
      .get();
    return snap.docs.map((d) => d.data() as FeedbackTicket);
  },
  async listAllTickets(limitCount = 200) {
    const snap = await getAdminFirestore()
      .collection('feedback_tickets')
      .orderBy('updatedAt', 'desc')
      .limit(limitCount)
      .get();
    return snap.docs.map((d) => d.data() as FeedbackTicket);
  },
  async saveTicket(ticket) {
    await getAdminFirestore().collection('feedback_tickets').doc(ticket.ticketId).set(ticket);
  },
  async deleteTicket(ticketId, storagePaths = []) {
    if (Array.isArray(storagePaths) && storagePaths.length > 0) {
      const bucketName = APPLET_CFG.storageBucket;
      const bucket = bucketName ? getStorage(getAdminApp()).bucket(bucketName) : getStorage(getAdminApp()).bucket();
      for (const p of storagePaths) {
        if (typeof p === 'string' && p.startsWith('feedback_attachments/')) {
          await bucket.file(p).delete({ ignoreNotFound: true }).catch(() => {});
        }
      }
    }
    await getAdminFirestore().collection('feedback_tickets').doc(ticketId).delete();
  },
  async createUserNotification(notif) {
    const db = getAdminFirestore();
    await db.collection('user_notifications').doc(notif.id).set(notif);
    if (notif.targetUid && notif.targetUid !== 'ALL') {
      await db
        .collection('users')
        .doc(notif.targetUid)
        .collection('notifications')
        .doc(notif.id)
        .set({
          notificationId: notif.id,
          ownerUid: notif.targetUid,
          title: notif.title,
          message: notif.message,
          type: notif.relatedModule === 'support_chat' ? (notif.title.includes('Resolved') ? 'support_resolved' : 'support_reply') : notif.type,
          createdAt: notif.createdAt,
          readAt: null,
          isRead: false,
          relatedModule: notif.relatedModule ?? null,
          relatedRecordId: notif.relatedRecordId ?? null,
          conversationId: notif.conversationId ?? null,
          deliveryStatus: 'sent',
          expiryAt: null,
        })
        .catch(() => {});

      try {
        const tokenSnap = await db.collection('users').doc(notif.targetUid).collection('fcmTokens').get();
        const tokenRefs = new Map<string, FirebaseFirestore.DocumentReference>();
        tokenSnap.docs.forEach((d) => {
          const tok = String(d.data()?.token || d.id || '').trim();
          if (tok) tokenRefs.set(tok, d.ref);
        });
        const tokens = Array.from(tokenRefs.keys());
        if (tokens.length > 0) {
          const resp = await getMessaging(getAdminApp()).sendEachForMulticast({
            tokens,
            notification: {
              title: notif.title,
              body: notif.message.slice(0, 180),
            },
            data: {
              type: String(notif.type || 'admin_support_reply'),
              notificationId: notif.id,
              relatedModule: String(notif.relatedModule || 'support_chat'),
              conversationId: String(notif.conversationId || ''),
            },
          });
          resp.responses.forEach((r, idx) => {
            const code = r.error?.code;
            if (
              !r.success &&
              (code === 'messaging/registration-token-not-registered' ||
                code === 'messaging/invalid-registration-token')
            ) {
              const ref = tokenRefs.get(tokens[idx]);
              if (ref) void ref.delete().catch(() => {});
            }
          });
        }
      } catch {
        // Non-fatal if FCM IAM is unavailable or tokens expired
      }
    }
  },
  async notifyAdminOfSupportMessage(ticket, messagePreview, nowMs) {
    try {
      const db = getAdminFirestore();
      const adminsSnap = await db.collection('admins').where('email', '==', SUPER_ADMIN_EMAIL).limit(5).get();
      if (adminsSnap.empty) return;
      const notifId = `fb_chat_${ticket.ticketId}_${nowMs}`;
      const title = `Support Chat (${ticket.ticketId})`;
      const body = `${ticket.userName || 'User'}: ${messagePreview.slice(0, 180)}`;
      for (const adminDoc of adminsSnap.docs) {
        const adminUid = adminDoc.id;
        await db
          .collection('users')
          .doc(adminUid)
          .collection('notifications')
          .doc(notifId)
          .set(
            {
              notificationId: notifId,
              ownerUid: adminUid,
              title,
              message: body,
              type: 'support_chat_message',
              createdAt: nowMs,
              readAt: null,
              isRead: false,
              relatedModule: 'support_chat',
              relatedRecordId: ticket.ticketId,
              conversationId: ticket.ticketId,
              deliveryStatus: 'sent',
              expiryAt: null,
            },
            { merge: true }
          )
          .catch(() => {});

        const tokenSnap = await db.collection('users').doc(adminUid).collection('fcmTokens').get();
        const tokenRefs = new Map<string, FirebaseFirestore.DocumentReference>();
        tokenSnap.docs.forEach((d) => {
          const tok = String(d.data()?.token || d.id || '').trim();
          if (tok) tokenRefs.set(tok, d.ref);
        });
        const tokens = Array.from(tokenRefs.keys());
        if (tokens.length > 0) {
          const resp = await getMessaging(getAdminApp()).sendEachForMulticast({
            tokens,
            notification: { title, body },
            data: {
              type: 'support_chat_message',
              notificationId: notifId,
              relatedModule: 'support_chat',
              conversationId: ticket.ticketId,
            },
          });
          resp.responses.forEach((r, idx) => {
            const code = r.error?.code;
            if (
              !r.success &&
              (code === 'messaging/registration-token-not-registered' ||
                code === 'messaging/invalid-registration-token')
            ) {
              const ref = tokenRefs.get(tokens[idx]);
              if (ref) void ref.delete().catch(() => {});
            }
          });
        }
      }
    } catch {
      // Non-fatal
    }
  },
  async appendAdminAuditLog(entry) {
    await getAdminFirestore().collection('admin_audit_logs').doc(entry.id).set(entry);
  },
};

function getAdapter(): FeedbackPersistenceAdapter {
  return customFeedbackAdapter || defaultFeedbackAdapter;
}

async function authenticateFeedbackCaller(req: Request): Promise<VerifiedFirebaseIdToken | null> {
  const authHeader = String(req.headers.authorization || '');
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!bearer) return null;
  const verifier = customFeedbackTokenVerifier || verifyFirebaseIdToken;
  const decoded = await verifier(bearer);
  if (!decoded?.valid || !decoded.uid) return null;
  return decoded;
}

function generateServerTicketId(nowMs = Date.now()): string {
  const d = new Date(nowMs);
  const ymd = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(
    d.getUTCDate()
  ).padStart(2, '0')}`;
  const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `TKT-${ymd}-${rand}`;
}

function sanitizeAttachmentInputs(
  rawUrls: unknown,
  rawPaths: unknown,
  ownerUid: string,
  ticketId: string
): { urls: string[]; paths: string[]; error?: string } {
  const urls = Array.isArray(rawUrls) ? rawUrls.map((v) => String(v || '').trim()).filter(Boolean) : [];
  const paths = Array.isArray(rawPaths) ? rawPaths.map((v) => String(v || '').trim()).filter(Boolean) : [];
  if (urls.length > 3 || paths.length > 3) {
    return { urls: [], paths: [], error: 'Maximum 3 screenshot attachments are allowed.' };
  }
  if (urls.length !== paths.length) {
    return { urls: [], paths: [], error: 'Attachment URL and storage path count mismatch.' };
  }
  for (let i = 0; i < urls.length; i += 1) {
    if (!/^https:\/\/(firebasestorage\.googleapis\.com|storage\.googleapis\.com)\//.test(urls[i])) {
      return { urls: [], paths: [], error: 'Invalid screenshot storage URL.' };
    }
    const expectedPrefix = `feedback_attachments/${ownerUid}/${ticketId}/`;
    if (!paths[i].startsWith(expectedPrefix) || paths[i].slice(expectedPrefix.length).includes('/')) {
      return { urls: [], paths: [], error: 'Invalid screenshot storage path.' };
    }
  }
  return { urls, paths };
}

export function computeFeedbackAdminSummary(tickets: FeedbackTicket[]): FeedbackAdminSummaryCounts {
  let newProblems = 0;
  let inProgress = 0;
  let replied = 0;
  let resolved = 0;
  let closed = 0;

  for (const t of tickets) {
    if (t.status === 'submitted' || t.status === 'under_review') newProblems += 1;
    else if (t.status === 'in_progress') inProgress += 1;
    else if (t.status === 'admin_replied') replied += 1;
    else if (t.status === 'resolved') resolved += 1;
    else if (t.status === 'closed') closed += 1;
  }

  return {
    total: tickets.length,
    newProblems,
    inProgress,
    replied,
    resolved,
    closed,
  };
}

export const feedbackUserRouter = Router();
export const feedbackAdminRouter = Router();

// ---------------------------------------------------------------------------
// USER ROUTES (/api/v1/feedback)
// ---------------------------------------------------------------------------

feedbackUserRouter.get('/mine', async (req: Request, res: Response) => {
  try {
    const actor = await authenticateFeedbackCaller(req);
    if (!actor?.uid) {
      res.status(401).json({ success: false, error: { code: 'UNAUTHORIZED', message: 'Valid Firebase session required.' } });
      return;
    }
    const tickets = await getAdapter().listTicketsByOwner(actor.uid, 50);
    res.json({ success: true, data: { tickets } });
  } catch (err: any) {
    if (isFirestoreIamPermissionError(err)) {
      res.status(503).json({
        success: false,
        error: { code: 'ADMIN_IAM_UNAVAILABLE', message: 'Use client Firestore SDK.' },
      });
      return;
    }
    res.status(500).json({ success: false, error: { code: 'FEEDBACK_LIST_ERROR', message: err?.message || 'Failed to load tickets.' } });
  }
});

feedbackUserRouter.post('/submit', async (req: Request, res: Response) => {
  try {
    const actor = await authenticateFeedbackCaller(req);
    if (!actor?.uid) {
      res.status(401).json({ success: false, error: { code: 'UNAUTHORIZED', message: 'Valid Firebase session required.' } });
      return;
    }

    const body = req.body || {};
    const category = String(body.category || '').trim() as FeedbackProblemCategory;
    if (!ALLOWED_CATEGORIES.has(category)) {
      res.status(400).json({ success: false, error: { code: 'INVALID_CATEGORY', message: 'Please choose a valid problem category.' } });
      return;
    }

    const title = String(body.title || '').trim();
    const description = String(body.description || '').trim();
    if (title.length < 3 || title.length > 160) {
      res.status(400).json({ success: false, error: { code: 'INVALID_TITLE', message: 'Problem title must be between 3 and 160 characters.' } });
      return;
    }
    if (description.length < 10 || description.length > 4000) {
      res.status(400).json({ success: false, error: { code: 'INVALID_DESCRIPTION', message: 'Problem description must be between 10 and 4000 characters.' } });
      return;
    }

    const requestedTicketId = String(body.ticketId || '').trim();
    const ticketId = TICKET_ID_RE.test(requestedTicketId) ? requestedTicketId : generateServerTicketId();
    const attachRes = sanitizeAttachmentInputs(
      body.attachmentUrls,
      body.attachmentStoragePaths,
      actor.uid,
      ticketId
    );
    if (attachRes.error) {
      res.status(400).json({ success: false, error: { code: 'INVALID_ATTACHMENT', message: attachRes.error } });
      return;
    }

    const nowMs = Date.now();
    const isGuest = actor.signInProvider === 'anonymous' || Boolean(body.isGuest && !actor.email);
    const senderName = String(body.userName || actor.name || (isGuest ? 'Guest User' : 'User'))
      .trim()
      .slice(0, 120) || 'User';

    const ticket: FeedbackTicket = {
      id: ticketId,
      ticketId,
      ownerUid: actor.uid,
      guestSessionId: isGuest ? String(body.guestSessionId || actor.uid).slice(0, 160) : '',
      isGuest,
      userEmail: actor.email ? actor.email.slice(0, 256) : '',
      userName: senderName,
      category,
      title,
      description,
      attachmentUrls: attachRes.urls,
      attachmentStoragePaths: attachRes.paths,
      status: 'submitted',
      adminReply: '',
      adminRepliedAt: 0,
      adminRepliedBy: '',
      appVersion: String(body.appVersion || '5.0.0').trim().slice(0, 40) || '5.0.0',
      deviceInfo: String(body.deviceInfo || 'Web').trim().slice(0, 240) || 'Web',
      createdAt: nowMs,
      updatedAt: nowMs,
      unreadByUser: false,
      conversationHistory: [
        {
          id: `msg_${nowMs}_${crypto.randomBytes(3).toString('hex')}`,
          senderRole: 'user',
          senderName,
          message: description.slice(0, 2000),
          createdAt: nowMs,
        },
      ],
    };

    await getAdapter().saveTicket(ticket);
    await (getAdapter() as FeedbackPersistenceAdapter & {
      notifyAdminOfSupportMessage?: (t: FeedbackTicket, msg: string, ts: number) => Promise<void>;
    })
      .notifyAdminOfSupportMessage?.(ticket, `${title} — ${description}`, nowMs)
      .catch(() => {});
    res.status(201).json({ success: true, data: { ticket } });
  } catch (err: any) {
    if (isFirestoreIamPermissionError(err)) {
      res.status(503).json({
        success: false,
        error: { code: 'ADMIN_IAM_UNAVAILABLE', message: 'Use client Firestore SDK.' },
      });
      return;
    }
    res.status(500).json({ success: false, error: { code: 'FEEDBACK_SUBMIT_ERROR', message: err?.message || 'Unable to submit feedback.' } });
  }
});

feedbackUserRouter.post('/:ticketId/follow-up', async (req: Request, res: Response) => {
  try {
    const actor = await authenticateFeedbackCaller(req);
    if (!actor?.uid) {
      res.status(401).json({ success: false, error: { code: 'UNAUTHORIZED', message: 'Valid Firebase session required.' } });
      return;
    }

    const ticketId = String(req.params.ticketId || '').trim();
    if (!TICKET_ID_RE.test(ticketId)) {
      res.status(400).json({ success: false, error: { code: 'INVALID_TICKET_ID', message: 'Invalid Ticket ID.' } });
      return;
    }

    const message = String(req.body?.message || '').trim();
    if (message.length < 1 || message.length > 2000) {
      res.status(400).json({ success: false, error: { code: 'INVALID_MESSAGE', message: 'Follow-up message must be 1 to 2000 characters.' } });
      return;
    }

    const existing = await getAdapter().getTicket(ticketId);
    if (!existing) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Ticket not found.' } });
      return;
    }
    if (existing.ownerUid !== actor.uid) {
      res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Access denied to this ticket.' } });
      return;
    }
    if (existing.status === 'closed') {
      res.status(400).json({ success: false, error: { code: 'TICKET_CLOSED', message: 'This ticket is closed and cannot accept follow-ups.' } });
      return;
    }
    if ((existing.conversationHistory || []).length >= 30) {
      res.status(400).json({ success: false, error: { code: 'THREAD_LIMIT_REACHED', message: 'Maximum replies reached for this ticket. Please open a new ticket.' } });
      return;
    }

    const nowMs = Date.now();
    const isDupFollowUp = (existing.conversationHistory || []).some(
      (m) => m.senderRole === 'user' && m.message === message && nowMs - m.createdAt < 5000
    );
    if (isDupFollowUp) {
      res.json({ success: true, data: { ticket: existing } });
      return;
    }

    const msgEntry: FeedbackConversationMessage = {
      id: `msg_${nowMs}_${crypto.randomBytes(3).toString('hex')}`,
      senderRole: 'user',
      senderName: existing.userName || actor.name || 'User',
      message,
      createdAt: nowMs,
    };

    const nextStatus: FeedbackTicketStatus =
      existing.status === 'admin_replied' || existing.status === 'resolved'
        ? 'under_review'
        : existing.status === 'submitted' || existing.status === 'under_review'
        ? existing.status
        : 'under_review';

    const updated: FeedbackTicket = {
      ...existing,
      status: nextStatus,
      unreadByUser: false,
      updatedAt: nowMs,
      conversationHistory: [...(existing.conversationHistory || []), msgEntry],
    };

    await getAdapter().saveTicket(updated);
    await (getAdapter() as FeedbackPersistenceAdapter & {
      notifyAdminOfSupportMessage?: (t: FeedbackTicket, msg: string, ts: number) => Promise<void>;
    })
      .notifyAdminOfSupportMessage?.(updated, message, nowMs)
      .catch(() => {});
    res.json({ success: true, data: { ticket: updated } });
  } catch (err: any) {
    if (isFirestoreIamPermissionError(err)) {
      res.status(503).json({
        success: false,
        error: { code: 'ADMIN_IAM_UNAVAILABLE', message: 'Use client Firestore SDK.' },
      });
      return;
    }
    res.status(500).json({ success: false, error: { code: 'FOLLOWUP_ERROR', message: err?.message || 'Unable to send follow-up.' } });
  }
});

feedbackUserRouter.post('/:ticketId/mark-read', async (req: Request, res: Response) => {
  try {
    const actor = await authenticateFeedbackCaller(req);
    if (!actor?.uid) {
      res.status(401).json({ success: false, error: { code: 'UNAUTHORIZED', message: 'Valid Firebase session required.' } });
      return;
    }
    const ticketId = String(req.params.ticketId || '').trim();
    if (!TICKET_ID_RE.test(ticketId)) {
      res.status(400).json({ success: false, error: { code: 'INVALID_TICKET_ID', message: 'Invalid Ticket ID.' } });
      return;
    }
    const existing = await getAdapter().getTicket(ticketId);
    if (!existing) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Ticket not found.' } });
      return;
    }
    if (existing.ownerUid !== actor.uid) {
      res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Access denied.' } });
      return;
    }
    const updated: FeedbackTicket = {
      ...existing,
      unreadByUser: false,
      updatedAt: Math.max(existing.updatedAt, Date.now()),
    };
    await getAdapter().saveTicket(updated);
    res.json({ success: true, data: { ticket: updated } });
  } catch (err: any) {
    if (isFirestoreIamPermissionError(err)) {
      res.status(503).json({
        success: false,
        error: { code: 'ADMIN_IAM_UNAVAILABLE', message: 'Use client Firestore SDK.' },
      });
      return;
    }
    res.status(500).json({ success: false, error: { code: 'MARK_READ_ERROR', message: err?.message || 'Unable to mark read.' } });
  }
});

// ---------------------------------------------------------------------------
// SUPER ADMIN ROUTES (/api/v1/admin/feedback) — PROTECTED BY requireSuperAdmin
// ---------------------------------------------------------------------------
feedbackAdminRouter.use(requireSuperAdmin);

feedbackAdminRouter.get('/', async (req: Request, res: Response) => {
  try {
    const all = await getAdapter().listAllTickets(250);
    const summary = computeFeedbackAdminSummary(all);

    const statusFilter = String(req.query.status || '').trim();
    const categoryFilter = String(req.query.category || '').trim();
    const search = String(req.query.search || '').trim().toLowerCase();
    const dateFrom = Number(req.query.dateFrom || 0);
    const dateTo = Number(req.query.dateTo || 0);

    const filtered = all.filter((t) => {
      if (statusFilter && statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (categoryFilter && categoryFilter !== 'all' && t.category !== categoryFilter) return false;
      if (dateFrom > 0 && t.createdAt < dateFrom) return false;
      if (dateTo > 0 && t.createdAt > dateTo) return false;
      if (search) {
        const hay = `${t.ticketId} ${t.title} ${t.description} ${t.userEmail} ${t.userName}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    res.json({ success: true, data: { tickets: filtered, summary } });
  } catch (err: any) {
    if (isFirestoreIamPermissionError(err)) {
      res.status(503).json({
        success: false,
        error: { code: 'ADMIN_IAM_UNAVAILABLE', message: 'Use client Admin Firestore SDK.' },
      });
      return;
    }
    res.status(500).json({ success: false, error: { code: 'ADMIN_FEEDBACK_LIST_ERROR', message: err?.message || 'Failed to load feedback.' } });
  }
});

feedbackAdminRouter.post('/:ticketId/reply', async (req: Request, res: Response) => {
  try {
    const ticketId = String(req.params.ticketId || '').trim();
    if (!TICKET_ID_RE.test(ticketId)) {
      res.status(400).json({ success: false, error: { code: 'INVALID_TICKET_ID', message: 'Invalid Ticket ID.' } });
      return;
    }

    const replyMessage = String(req.body?.reply || '').trim();
    if (replyMessage.length < 1 || replyMessage.length > 4000) {
      res.status(400).json({ success: false, error: { code: 'INVALID_REPLY', message: 'Reply message must be 1 to 4000 characters.' } });
      return;
    }

    const nextStatusInput = String(req.body?.status || 'admin_replied').trim() as FeedbackTicketStatus;
    const nextStatus: FeedbackTicketStatus = ALLOWED_STATUSES.has(nextStatusInput)
      ? nextStatusInput
      : 'admin_replied';

    const existing = await getAdapter().getTicket(ticketId);
    if (!existing) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Ticket not found.' } });
      return;
    }

    const nowMs = Date.now();
    const adminActor = (req as any).superAdmin || { uid: 'admin', email: SUPER_ADMIN_EMAIL };
    const adminEntry: FeedbackConversationMessage = {
      id: `msg_${nowMs}_${crypto.randomBytes(3).toString('hex')}`,
      senderRole: 'admin',
      senderName: 'GAULE Support',
      message: replyMessage.slice(0, 2000),
      createdAt: nowMs,
    };

    const nextHistory = [...(existing.conversationHistory || []), adminEntry].slice(-30);
    const updated: FeedbackTicket = {
      ...existing,
      status: nextStatus,
      adminReply: replyMessage,
      adminRepliedAt: nowMs,
      adminRepliedBy: SUPER_ADMIN_EMAIL,
      unreadByUser: true,
      updatedAt: nowMs,
      conversationHistory: nextHistory,
    };

    await getAdapter().saveTicket(updated);

    const notifId = `fb_reply_${ticketId}_${nowMs}`;
    await getAdapter()
      .createUserNotification({
        id: notifId,
        title:
          nextStatus === 'resolved'
            ? `Support Resolved (${ticketId})`
            : `Support Reply (${ticketId})`,
        message: replyMessage.slice(0, 1800),
        type: 'admin_support_reply',
        targetType: 'single',
        targetUid: existing.ownerUid,
        targetEmail: existing.userEmail || undefined,
        targetName: existing.userName || undefined,
        relatedModule: 'support_chat',
        relatedRecordId: ticketId,
        conversationId: ticketId,
        deliveryStatus: 'sent',
        createdByUid: String(adminActor.uid || 'admin'),
        createdByEmail: SUPER_ADMIN_EMAIL,
        createdAt: nowMs,
      })
      .catch(() => {});

    await getAdapter()
      .appendAdminAuditLog({
        id: `adm_fb_reply_${nowMs}_${crypto.randomBytes(3).toString('hex')}`,
        adminUid: String(adminActor.uid || 'admin'),
        adminEmail: SUPER_ADMIN_EMAIL,
        targetUid: existing.ownerUid,
        actionType: 'FEEDBACK_ADMIN_REPLY',
        previousStatus: existing.status,
        newStatus: nextStatus,
        reason: `Replied to ticket ${ticketId}`,
        timestamp: nowMs,
      })
      .catch(() => {});

    res.json({ success: true, data: { ticket: updated } });
  } catch (err: any) {
    if (isFirestoreIamPermissionError(err)) {
      res.status(503).json({
        success: false,
        error: { code: 'ADMIN_IAM_UNAVAILABLE', message: 'Use client Admin Firestore SDK.' },
      });
      return;
    }
    res.status(500).json({ success: false, error: { code: 'ADMIN_REPLY_ERROR', message: err?.message || 'Failed to save reply.' } });
  }
});

feedbackAdminRouter.patch('/:ticketId/status', async (req: Request, res: Response) => {
  try {
    const ticketId = String(req.params.ticketId || '').trim();
    if (!TICKET_ID_RE.test(ticketId)) {
      res.status(400).json({ success: false, error: { code: 'INVALID_TICKET_ID', message: 'Invalid Ticket ID.' } });
      return;
    }
    const nextStatus = String(req.body?.status || '').trim() as FeedbackTicketStatus;
    if (!ALLOWED_STATUSES.has(nextStatus)) {
      res.status(400).json({ success: false, error: { code: 'INVALID_STATUS', message: 'Invalid ticket status.' } });
      return;
    }
    const existing = await getAdapter().getTicket(ticketId);
    if (!existing) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Ticket not found.' } });
      return;
    }
    const nowMs = Date.now();
    const adminActor = (req as any).superAdmin || { uid: 'admin', email: SUPER_ADMIN_EMAIL };
    const updated: FeedbackTicket = {
      ...existing,
      status: nextStatus,
      updatedAt: nowMs,
    };
    await getAdapter().saveTicket(updated);
    if (nextStatus === 'resolved') {
      await getAdapter()
        .createUserNotification({
          id: `fb_res_${ticketId}_${nowMs}`,
          title: `Support Resolved (${ticketId})`,
          message: 'Your support request has been marked as resolved by GAULE Support.',
          type: 'admin_support_reply',
          targetType: 'single',
          targetUid: existing.ownerUid,
          targetEmail: existing.userEmail || undefined,
          targetName: existing.userName || undefined,
          relatedModule: 'support_chat',
          relatedRecordId: ticketId,
          conversationId: ticketId,
          deliveryStatus: 'sent',
          createdByUid: String(adminActor.uid || 'admin'),
          createdByEmail: SUPER_ADMIN_EMAIL,
          createdAt: nowMs,
        })
        .catch(() => {});
    }
    await getAdapter()
      .appendAdminAuditLog({
        id: `adm_fb_stat_${nowMs}_${crypto.randomBytes(3).toString('hex')}`,
        adminUid: String(adminActor.uid || 'admin'),
        adminEmail: SUPER_ADMIN_EMAIL,
        targetUid: existing.ownerUid,
        actionType: 'FEEDBACK_STATUS_UPDATE',
        previousStatus: existing.status,
        newStatus: nextStatus,
        reason: `Updated ticket ${ticketId} status to ${nextStatus}`,
        timestamp: nowMs,
      })
      .catch(() => {});

    res.json({ success: true, data: { ticket: updated } });
  } catch (err: any) {
    if (isFirestoreIamPermissionError(err)) {
      res.status(503).json({
        success: false,
        error: { code: 'ADMIN_IAM_UNAVAILABLE', message: 'Use client Admin Firestore SDK.' },
      });
      return;
    }
    res.status(500).json({ success: false, error: { code: 'ADMIN_STATUS_ERROR', message: err?.message || 'Failed to update status.' } });
  }
});

feedbackAdminRouter.delete('/:ticketId', async (req: Request, res: Response) => {
  try {
    const ticketId = String(req.params.ticketId || '').trim();
    if (!TICKET_ID_RE.test(ticketId)) {
      res.status(400).json({ success: false, error: { code: 'INVALID_TICKET_ID', message: 'Invalid Ticket ID.' } });
      return;
    }
    const existing = await getAdapter().getTicket(ticketId);
    if (!existing) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Ticket not found.' } });
      return;
    }
    const nowMs = Date.now();
    const adminActor = (req as any).superAdmin || { uid: 'admin', email: SUPER_ADMIN_EMAIL };

    await getAdapter().deleteTicket(ticketId, existing.attachmentStoragePaths || []);
    await getAdapter()
      .appendAdminAuditLog({
        id: `adm_fb_del_${nowMs}_${crypto.randomBytes(3).toString('hex')}`,
        adminUid: String(adminActor.uid || 'admin'),
        adminEmail: SUPER_ADMIN_EMAIL,
        targetUid: existing.ownerUid,
        actionType: 'FEEDBACK_DELETE',
        previousStatus: existing.status,
        newStatus: 'deleted',
        reason: `Deleted ticket ${ticketId}`,
        timestamp: nowMs,
      })
      .catch(() => {});

    res.json({ success: true, data: { deletedTicketId: ticketId } });
  } catch (err: any) {
    if (isFirestoreIamPermissionError(err)) {
      res.status(503).json({
        success: false,
        error: { code: 'ADMIN_IAM_UNAVAILABLE', message: 'Use client Admin Firestore SDK.' },
      });
      return;
    }
    res.status(500).json({ success: false, error: { code: 'ADMIN_DELETE_ERROR', message: err?.message || 'Failed to delete ticket.' } });
  }
});
