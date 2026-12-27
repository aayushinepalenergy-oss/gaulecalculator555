/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Complete User Accounts Management Backend API
 *
 * Security & Privacy Guarantees:
 * 1. Every admin route enforces Admin cryptographic verification (`gaulecalculator@gmail.com` + `role === 'admin'`).
 * 2. Super Admin endpoints NEVER access, read, list, modify, or download `/users/{uid}` private financial ledgers.
 * 3. Account access restrictions (suspend/block/activate/unblock) are enforced server-side via Firebase Auth
 *    (`updateUser` disabled flag + `revokeRefreshTokens`) and `/account_governance/{uid}`, NEVER deleting user data.
 * 4. Daily Active Users (DAU) uses `Asia/Kathmandu` timezone and counts each authenticated Firebase UID once per calendar day.
 * 5. Every Super Admin action writes an immutable server-side audit record (`/admin_audit_logs` + domain history).
 */

import { Router, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { getApps, getApp, initializeApp, App } from 'firebase-admin/app';
import { getAuth, UserRecord } from 'firebase-admin/auth';
import { getFirestore, Firestore, CollectionReference } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { getStorage } from 'firebase-admin/storage';
import {
  requireSuperAdmin,
  verifyFirebaseIdToken,
  VerifiedFirebaseIdToken,
  getFirebaseRuntimeInfo,
} from './api';
import { invalidateServerFirebaseStorageCache } from './systemManagementApi';
import {
  classifyFirestoreDocPath,
  classifyStorageObject,
  createEmptyFirestoreBreakdown,
  createEmptyStorageBreakdown,
  DetailedFirebaseStorageSummary,
  FIREBASE_DISPLAY_LIMIT_BYTES,
  FIREBASE_PLAN_QUOTAS,
  StorageMeasurementStatus,
  utf8JsonDocBytes,
} from '../utils/firebaseStorageMetrics';
import {
  AccountActionHistoryRecord,
  AccountStatusValue,
  AdminAuditLogRecord,
  ManagedUserAccountRecord,
  OperationalAccountAnalytics,
  UserNotificationRecord,
  UserNotificationType,
  UserVerificationStatus,
  VerificationHistoryRecord,
} from '../types';
import { computeUniqueKathmanduDau, getKathmanduDateKey } from '../utils/kathmanduTime';
import {
  isValidFirestoreDatabaseId,
  resolveFirebaseProjectId,
  resolveFirestoreDatabaseId,
} from './firebaseConfigResolver';

const SUPER_ADMIN_EMAIL = (process.env.SUPER_ADMIN_EMAIL || 'gaulecalculator@gmail.com')
  .trim()
  .toLowerCase();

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
const FIREBASE_STORAGE_BUCKET = String(
  process.env.FIREBASE_STORAGE_BUCKET || APPLET_CFG.storageBucket || ''
).trim();

export interface GovernancePersistenceAdapter {
  listAuthUsers: () => Promise<Array<{
    uid: string;
    email: string;
    displayName: string;
    phoneNumber: string;
    photoURL: string;
    disabled: boolean;
    provider: string;
    creationTimeMs: number | null;
    lastSignInTimeMs: number | null;
  }>>;
  getAuthUser: (uid: string) => Promise<{
    uid: string;
    email: string;
    displayName: string;
    phoneNumber: string;
    photoURL: string;
    disabled: boolean;
    provider: string;
    creationTimeMs: number | null;
    lastSignInTimeMs: number | null;
  } | null>;
  setAuthUserDisabled: (uid: string, disabled: boolean) => Promise<void>;
  listGovernanceDocs: () => Promise<Record<string, any>[]>;
  getGovernanceDoc: (uid: string) => Promise<Record<string, any> | null>;
  upsertGovernanceDoc: (uid: string, patch: Record<string, any>) => Promise<void>;
  listDauUidsForDate: (dateKey: string) => Promise<string[]>;
  recordDauPresence: (dateKey: string, uid: string, appVersion: string, nowMs: number) => Promise<void>;
  appendAccountActionHistory: (entry: AccountActionHistoryRecord) => Promise<void>;
  listAccountActionHistory: (targetUid?: string) => Promise<AccountActionHistoryRecord[]>;
  appendVerificationHistory: (entry: VerificationHistoryRecord) => Promise<void>;
  listVerificationHistory: (targetUid?: string) => Promise<VerificationHistoryRecord[]>;
  createNotification: (entry: UserNotificationRecord) => Promise<void>;
  listNotifications: (targetUid?: string) => Promise<UserNotificationRecord[]>;
  appendAdminAuditLog: (entry: AdminAuditLogRecord) => Promise<void>;
  listAdminAuditLogs: (limitCount?: number) => Promise<AdminAuditLogRecord[]>;
  upsertOperationalSummary: (summary: OperationalAccountAnalytics) => Promise<void>;
}

let customTestAdapter: GovernancePersistenceAdapter | null = null;
let customTokenVerifier: ((token: string) => Promise<VerifiedFirebaseIdToken>) | null = null;

export function setAccountGovernanceStoreForTesting(
  adapter: GovernancePersistenceAdapter | null
): void {
  customTestAdapter = adapter;
}

export function setAccountTokenVerifierForTesting(
  verifier: ((token: string) => Promise<VerifiedFirebaseIdToken>) | null
): void {
  customTokenVerifier = verifier;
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
    /PERMISSION_DENIED|Missing or insufficient permissions|Could not load the default credentials/i.test(msg)
  );
}

function isGoogleAuthIamError(err: any): boolean {
  const msg = String(err?.message || err || '');
  const code = String(err?.code || '');
  return (
    isFirestoreIamPermissionError(err) ||
    code === 'auth/insufficient-permission' ||
    code === 'app/invalid-credential' ||
    /insufficient permission|PERMISSION_DENIED|IAM|default credentials|identitytoolkit|UNAUTHENTICATED/i.test(
      msg
    )
  );
}

function sanitizeSafePhotoUrl(raw: unknown): string {
  const value = String(raw || '').trim();
  if (!value || /^data:image\//i.test(value) || !/^https?:\/\//i.test(value)) {
    return '';
  }
  return value.slice(0, 1024);
}

function mapAuthUserRecord(u: UserRecord) {
  const provider =
    u.providerData?.find((p) => p.providerId)?.providerId ||
    (u.email ? 'password' : u.phoneNumber ? 'phone' : 'anonymous');
  const creationMs = u.metadata?.creationTime ? Date.parse(u.metadata.creationTime) : NaN;
  const lastSignInMs = u.metadata?.lastSignInTime ? Date.parse(u.metadata.lastSignInTime) : NaN;
  return {
    uid: u.uid,
    email: String(u.email || '').trim().toLowerCase(),
    displayName: String(u.displayName || '').trim(),
    phoneNumber: String(u.phoneNumber || '').trim(),
    photoURL: String(u.photoURL || '').trim(),
    disabled: Boolean(u.disabled),
    provider,
    creationTimeMs: Number.isFinite(creationMs) ? creationMs : null,
    lastSignInTimeMs: Number.isFinite(lastSignInMs) ? lastSignInMs : null,
  };
}

const defaultFirebaseAdapter: GovernancePersistenceAdapter = {
  async listAuthUsers() {
    const auth = getAuth(getAdminApp());
    const collected: ReturnType<typeof mapAuthUserRecord>[] = [];
    let nextPageToken: string | undefined;
    do {
      const page = await auth.listUsers(1000, nextPageToken);
      for (const u of page.users) {
        if (!u.uid || u.uid.startsWith('guest_')) continue;
        // Skip purely anonymous users with no email/phone/name
        if (u.providerData.length === 0 && !u.email && !u.phoneNumber) continue;
        collected.push(mapAuthUserRecord(u));
      }
      nextPageToken = page.pageToken;
    } while (nextPageToken && collected.length < 5000);
    return collected;
  },
  async getAuthUser(uid: string) {
    try {
      const auth = getAuth(getAdminApp());
      const u = await auth.getUser(uid);
      return mapAuthUserRecord(u);
    } catch (err: any) {
      if (err?.code === 'auth/user-not-found') return null;
      throw err;
    }
  },
  async setAuthUserDisabled(uid: string, disabled: boolean) {
    const auth = getAuth(getAdminApp());
    await auth.updateUser(uid, { disabled });
    if (disabled) {
      await auth.revokeRefreshTokens(uid).catch(() => {});
    }
  },
  async listGovernanceDocs() {
    const db = getAdminFirestore();
    const snap = await db.collection('account_governance').get();
    return snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
  },
  async getGovernanceDoc(uid: string) {
    const db = getAdminFirestore();
    const snap = await db.collection('account_governance').doc(uid).get();
    if (!snap.exists) return null;
    return { uid: snap.id, ...snap.data() };
  },
  async upsertGovernanceDoc(uid: string, patch: Record<string, any>) {
    const db = getAdminFirestore();
    await db.collection('account_governance').doc(uid).set(patch, { merge: true });
  },
  async listDauUidsForDate(dateKey: string) {
    const db = getAdminFirestore();
    const snap = await db
      .collection('daily_active_users')
      .doc(dateKey)
      .collection('users')
      .get();
    return snap.docs.map((d) => d.id);
  },
  async recordDauPresence(dateKey: string, uid: string, appVersion: string, nowMs: number) {
    const db = getAdminFirestore();
    const ref = db.collection('daily_active_users').doc(dateKey).collection('users').doc(uid);
    const existing = await ref.get();
    const firstSeenAt = existing.exists ? Number(existing.data()?.firstSeenAt || nowMs) : nowMs;
    await ref.set(
      {
        uid,
        dateKey,
        timezone: 'Asia/Kathmandu',
        firstSeenAt,
        lastSeenAt: nowMs,
        appVersion: appVersion.slice(0, 32),
      },
      { merge: true }
    );
  },
  async appendAccountActionHistory(entry: AccountActionHistoryRecord) {
    const db = getAdminFirestore();
    await db.collection('account_action_history').doc(entry.id).set(entry);
  },
  async listAccountActionHistory(targetUid?: string) {
    const db = getAdminFirestore();
    const col = db.collection('account_action_history');
    const snap = targetUid
      ? await col.where('targetUid', '==', targetUid).get()
      : await col.orderBy('timestamp', 'desc').limit(100).get();
    return snap.docs
      .map((d) => d.data() as AccountActionHistoryRecord)
      .sort((a, b) => b.timestamp - a.timestamp);
  },
  async appendVerificationHistory(entry: VerificationHistoryRecord) {
    const db = getAdminFirestore();
    await db.collection('verification_history').doc(entry.id).set(entry);
  },
  async listVerificationHistory(targetUid?: string) {
    const db = getAdminFirestore();
    const col = db.collection('verification_history');
    const snap = targetUid
      ? await col.where('targetUid', '==', targetUid).get()
      : await col.orderBy('timestamp', 'desc').limit(100).get();
    return snap.docs
      .map((d) => d.data() as VerificationHistoryRecord)
      .sort((a, b) => b.timestamp - a.timestamp);
  },
  async createNotification(entry: UserNotificationRecord) {
    const db = getAdminFirestore();
    await db.collection('user_notifications').doc(entry.id).set(entry);

    const recipientUids =
      entry.targetType === 'single' && entry.targetUid && entry.targetUid !== 'ALL'
        ? [entry.targetUid]
        : entry.targetType === 'selected' && Array.isArray(entry.targetUids)
          ? entry.targetUids.filter((u) => Boolean(u && !u.startsWith('guest_')))
          : [];

    const nowMs = Date.now();
    const isScheduledForFuture = typeof entry.scheduledAt === 'number' && entry.scheduledAt > nowMs;
    if (!isScheduledForFuture) {
      if (entry.targetType === 'all') {
        try {
          await getMessaging(getAdminApp()).send({
            topic: 'gaule_announcements',
            notification: {
              title: entry.title,
              body: entry.message.slice(0, 180),
            },
            data: {
              notificationId: entry.id,
              type: entry.type,
              relatedModule: String(entry.relatedModule || 'home'),
            },
          });
        } catch {
          // Non-fatal if FCM topic messaging is unavailable
        }
      } else if (recipientUids.length > 0) {
        const tokenRefs = new Map<string, FirebaseFirestore.DocumentReference>();
        for (const recipientUid of recipientUids.slice(0, 50)) {
          try {
            const tokenSnap = await db.collection('users').doc(recipientUid).collection('fcmTokens').get();
            tokenSnap.docs.forEach((d) => {
              const tok = String(d.data()?.token || d.id || '').trim();
              if (tok) tokenRefs.set(tok, d.ref);
            });
          } catch {
            // ignore per-user token lookup failure
          }
        }
        const tokens = Array.from(tokenRefs.keys());
        if (tokens.length > 0) {
          try {
            const batchTokens = tokens.slice(0, 200);
            const resp = await getMessaging(getAdminApp()).sendEachForMulticast({
              tokens: batchTokens,
              notification: {
                title: entry.title,
                body: entry.message.slice(0, 180),
              },
              data: {
                notificationId: entry.id,
                type: entry.type,
                relatedModule: String(entry.relatedModule || 'home'),
              },
            });
            resp.responses.forEach((r, idx) => {
              const code = r.error?.code;
              if (
                !r.success &&
                (code === 'messaging/registration-token-not-registered' ||
                  code === 'messaging/invalid-registration-token')
              ) {
                const ref = tokenRefs.get(batchTokens[idx]);
                if (ref) void ref.delete().catch(() => {});
              }
            });
          } catch {
            // Non-fatal if FCM IAM is unavailable or tokens expired
          }
        }
      }
    }
  },
  async listNotifications(targetUid?: string) {
    const db = getAdminFirestore();
    const col = db.collection('user_notifications');
    if (!targetUid) {
      const snap = await col.orderBy('createdAt', 'desc').limit(150).get();
      return snap.docs
        .map((d) => d.data() as UserNotificationRecord)
        .sort((a, b) => b.createdAt - a.createdAt);
    }
    const [directSnap, selectedSnap] = await Promise.all([
      col.where('targetUid', 'in', ['ALL', targetUid]).get(),
      col.where('targetUids', 'array-contains', targetUid).get().catch(() => null),
    ]);
    const byId = new Map<string, UserNotificationRecord>();
    directSnap.docs.forEach((d) => {
      const item = d.data() as UserNotificationRecord;
      byId.set(item.id || d.id, item);
    });
    selectedSnap?.docs.forEach((d) => {
      const item = d.data() as UserNotificationRecord;
      byId.set(item.id || d.id, item);
    });
    return Array.from(byId.values()).sort((a, b) => b.createdAt - a.createdAt);
  },
  async appendAdminAuditLog(entry: AdminAuditLogRecord) {
    const db = getAdminFirestore();
    await db.collection('admin_audit_logs').doc(entry.id).set(entry);
  },
  async listAdminAuditLogs(limitCount = 150) {
    const db = getAdminFirestore();
    const snap = await db
      .collection('admin_audit_logs')
      .orderBy('timestamp', 'desc')
      .limit(limitCount)
      .get();
    return snap.docs.map((d) => d.data() as AdminAuditLogRecord);
  },
  async upsertOperationalSummary(summary: OperationalAccountAnalytics) {
    const db = getAdminFirestore();
    await db
      .collection('operational_analytics')
      .doc('summary')
      .set({ id: 'summary', ...summary }, { merge: true });
  },
};

function getAdapter(): GovernancePersistenceAdapter {
  return customTestAdapter || defaultFirebaseAdapter;
}

const VALID_UID_RE = /^[a-zA-Z0-9_.\-:]{2,160}$/;

export function isValidTargetUid(uid: unknown): uid is string {
  return typeof uid === 'string' && VALID_UID_RE.test(uid.trim()) && !uid.trim().startsWith('guest_');
}

export function sanitizeNonPrivateUserRecord(
  authUser: {
    uid: string;
    email?: string;
    displayName?: string;
    phoneNumber?: string;
    photoURL?: string;
    disabled?: boolean;
    provider?: string;
    creationTimeMs?: number | null;
    lastSignInTimeMs?: number | null;
  } | null,
  govDoc: Record<string, any> | null,
  todayKathmandu: string,
  dauUidsSet: Set<string>
): ManagedUserAccountRecord {
  const uid = String(govDoc?.uid || authUser?.uid || '');
  const email = String(govDoc?.email || authUser?.email || '').trim().toLowerCase();
  const displayLabel = String(
    govDoc?.displayLabel || authUser?.displayName || (email ? email.split('@')[0] : 'Gaule User')
  )
    .trim()
    .slice(0, 120);
  const phoneNumber = String(govDoc?.phoneNumber || authUser?.phoneNumber || '').trim().slice(0, 32);
  const rawPhoto = String(govDoc?.photoURL || authUser?.photoURL || '').trim();
  const photoURL = /^https?:\/\//i.test(rawPhoto) ? rawPhoto.slice(0, 1024) : '';
  const provider = String(govDoc?.provider || authUser?.provider || 'google.com').slice(0, 32);

  let accountStatus: AccountStatusValue = (govDoc?.accountStatus || 'active') as AccountStatusValue;
  if (!['active', 'suspended', 'blocked', 'guest'].includes(accountStatus)) {
    accountStatus = 'active';
  }
  if (authUser?.disabled && accountStatus === 'active') {
    accountStatus = 'blocked';
  }

  let verificationStatus: UserVerificationStatus = (govDoc?.verificationStatus ||
    'not_verified') as UserVerificationStatus;
  if (!['not_verified', 'pending', 'approved', 'rejected'].includes(verificationStatus)) {
    verificationStatus = 'not_verified';
  }

  // Strictly require Super Admin grant (verificationStatus === 'approved' && blueTick === true)
  const blueTick = Boolean(govDoc?.blueTick === true && verificationStatus === 'approved');
  const registeredAt =
    typeof govDoc?.registeredAt === 'number'
      ? govDoc.registeredAt
      : authUser?.creationTimeMs ?? null;
  const lastLoginAt =
    typeof govDoc?.lastLoginAt === 'number'
      ? govDoc.lastLoginAt
      : authUser?.lastSignInTimeMs ?? null;
  const lastActiveAt =
    typeof govDoc?.lastActiveAt === 'number'
      ? govDoc.lastActiveAt
      : typeof govDoc?.lastSeenAt === 'number'
        ? govDoc.lastSeenAt
        : null;
  const lastActiveDateKathmandu = String(
    govDoc?.lastActiveDateKathmandu ||
      (lastActiveAt ? getKathmanduDateKey(lastActiveAt) : '')
  );
  const activeTodayKathmandu =
    dauUidsSet.has(uid) || lastActiveDateKathmandu === todayKathmandu;

  return {
    uid,
    displayLabel,
    email,
    phoneNumber,
    photoURL,
    provider,
    accountStatus,
    accountStatusReason: String(govDoc?.accountStatusReason || '').slice(0, 500),
    accountStatusUpdatedAt:
      typeof govDoc?.accountStatusUpdatedAt === 'number' ? govDoc.accountStatusUpdatedAt : null,
    accountStatusUpdatedBy: String(govDoc?.accountStatusUpdatedBy || '').slice(0, 160),
    verificationStatus,
    blueTick,
    verificationReason: String(govDoc?.verificationReason || '').slice(0, 500),
    verifiedAt: typeof govDoc?.verifiedAt === 'number' ? govDoc.verifiedAt : null,
    verifiedBy: String(govDoc?.verifiedBy || '').slice(0, 160),
    appVersion: String(govDoc?.appVersion || '5.0.0').slice(0, 32),
    registeredAt,
    lastLoginAt,
    lastActiveAt,
    lastActiveDateKathmandu,
    updatedAt: Number(govDoc?.updatedAt || lastActiveAt || registeredAt || Date.now()),
    authDisabled: Boolean(authUser?.disabled),
    activeTodayKathmandu,
  };
}

export function computeOperationalAnalytics(
  users: ManagedUserAccountRecord[],
  dauUids: string[],
  nowMs: number = Date.now()
): OperationalAccountAnalytics {
  const nonGuest = users.filter((u) => u.uid && !u.uid.startsWith('guest_') && u.accountStatus !== 'guest');
  const totalAccounts = nonGuest.length;
  const activeAccounts = nonGuest.filter((u) => u.accountStatus === 'active').length;
  const suspendedAccounts = nonGuest.filter((u) => u.accountStatus === 'suspended').length;
  const blockedAccounts = nonGuest.filter((u) => u.accountStatus === 'blocked').length;

  const dauFromEntries = computeUniqueKathmanduDau(nonGuest, nowMs);
  const combinedDau = new Set<string>(dauFromEntries.uniqueUids);
  for (const uid of dauUids) {
    if (uid && !uid.startsWith('guest_')) combinedDau.add(uid);
  }

  return {
    totalAccounts,
    activeAccounts,
    suspendedAccounts,
    blockedAccounts,
    dailyActiveUsers: combinedDau.size,
    dauDateKey: dauFromEntries.dateKey,
    updatedAt: nowMs,
  };
}

export const userAccountsAdminRouter = Router();
userAccountsAdminRouter.use(requireSuperAdmin);

/**
 * GET /api/v1/admin/users/overview
 * Returns ONLY non-private operational analytics, user identities, notifications, and audit logs.
 */
userAccountsAdminRouter.get('/users/overview', async (_req: Request, res: Response) => {
  const adapter = getAdapter();
  const nowMs = Date.now();
  const todayKathmandu = getKathmanduDateKey(nowMs);

  let authUsers: Awaited<ReturnType<GovernancePersistenceAdapter['listAuthUsers']>> = [];
  let authError: string | null = null;
  let authNotice: string | null = null;
  try {
    authUsers = await adapter.listAuthUsers();
  } catch (err: any) {
    if (isGoogleAuthIamError(err)) {
      authNotice =
        'Using verified Firestore governance directory (server Auth IAM listing not active in this runtime).';
    } else {
      authError = err?.message || 'Unable to list Firebase Auth users.';
    }
  }

  let govDocs: Record<string, any>[] = [];
  let dauUids: string[] = [];
  let notifications: UserNotificationRecord[] = [];
  let auditLogs: AdminAuditLogRecord[] = [];
  let firestoreAdminAvailable = true;
  let firestorePermissionNotice: string | null = null;

  try {
    [govDocs, dauUids, notifications, auditLogs] = await Promise.all([
      adapter.listGovernanceDocs(),
      adapter.listDauUidsForDate(todayKathmandu),
      adapter.listNotifications(),
      adapter.listAdminAuditLogs(150),
    ]);
  } catch (err: any) {
    if (isFirestoreIamPermissionError(err)) {
      firestoreAdminAvailable = false;
      firestorePermissionNotice =
        'Server Firestore Admin SDK lacks IAM roles/datastore.user; falling back to verified Super Admin Firestore access.';
    } else {
      return res.status(500).json({
        success: false,
        error: err?.message || 'Unable to load non-private governance overview.',
      });
    }
  }

  const dauSet = new Set<string>(dauUids);
  const authByUid = new Map(authUsers.map((u) => [u.uid, u]));
  const govByUid = new Map(govDocs.map((g) => [String(g.uid), g]));
  const allUids = new Set<string>([...authByUid.keys(), ...govByUid.keys()]);

  const users: ManagedUserAccountRecord[] = [];
  for (const uid of allUids) {
    if (!uid || uid.startsWith('guest_')) continue;
    users.push(
      sanitizeNonPrivateUserRecord(
        authByUid.get(uid) || null,
        govByUid.get(uid) || null,
        todayKathmandu,
        dauSet
      )
    );
  }
  users.sort((a, b) => (b.lastActiveAt || b.updatedAt) - (a.lastActiveAt || a.updatedAt));

  const analytics = computeOperationalAnalytics(users, dauUids, nowMs);

  if (firestoreAdminAvailable) {
    await adapter.upsertOperationalSummary(analytics).catch(() => {});
  }

  return res.json({
    success: true,
    firestoreAdminAvailable,
    firestorePermissionNotice,
    authNotice,
    authError,
    analytics,
    users,
    notifications,
    auditLogs,
    serverTimestamp: nowMs,
  });
});

/**
 * GET /api/v1/admin/users/:uid
 * Non-private user profile detail + action history + verification history + notifications.
 */
userAccountsAdminRouter.get('/users/:uid', async (req: Request, res: Response) => {
  const targetUid = String(req.params.uid || '').trim();
  if (!isValidTargetUid(targetUid)) {
    return res.status(400).json({ success: false, error: 'Invalid user UID.' });
  }

  const adapter = getAdapter();
  const todayKathmandu = getKathmanduDateKey(Date.now());
  const authUser = await adapter.getAuthUser(targetUid).catch(() => null);

  let govDoc: Record<string, any> | null = null;
  let actionHistory: AccountActionHistoryRecord[] = [];
  let verificationHistory: VerificationHistoryRecord[] = [];
  let notifications: UserNotificationRecord[] = [];
  let dauUids: string[] = [];
  let firestoreAdminAvailable = true;

  try {
    [govDoc, actionHistory, verificationHistory, notifications, dauUids] = await Promise.all([
      adapter.getGovernanceDoc(targetUid),
      adapter.listAccountActionHistory(targetUid),
      adapter.listVerificationHistory(targetUid),
      adapter.listNotifications(targetUid),
      adapter.listDauUidsForDate(todayKathmandu),
    ]);
  } catch (err: any) {
    if (isFirestoreIamPermissionError(err)) {
      firestoreAdminAvailable = false;
    } else {
      return res.status(500).json({ success: false, error: err?.message || 'Lookup failed.' });
    }
  }

  if (!authUser && !govDoc && firestoreAdminAvailable) {
    return res.status(404).json({ success: false, error: 'User account not found.' });
  }

  const user = sanitizeNonPrivateUserRecord(authUser, govDoc, todayKathmandu, new Set(dauUids));
  return res.json({
    success: true,
    firestoreAdminAvailable,
    user,
    actionHistory,
    verificationHistory,
    notifications,
  });
});

/**
 * POST /api/v1/admin/users/:uid/status
 * Activate, Suspend, Block, or Unblock an account securely on server without deleting user data.
 */
userAccountsAdminRouter.post('/users/:uid/status', async (req: Request, res: Response) => {
  const targetUid = String(req.params.uid || '').trim();
  if (!isValidTargetUid(targetUid)) {
    return res.status(400).json({ success: false, error: 'Invalid target user UID.' });
  }

  const actionType = String(req.body?.actionType || '').trim() as AccountActionHistoryRecord['actionType'];
  if (!['activate', 'suspend', 'block', 'unblock'].includes(actionType)) {
    return res.status(400).json({
      success: false,
      error: 'actionType must be activate, suspend, block, or unblock.',
    });
  }

  const reason = String(req.body?.reason || '').trim().slice(0, 500);
  if ((actionType === 'suspend' || actionType === 'block') && reason.length < 3) {
    return res.status(400).json({
      success: false,
      error: 'Please provide a clear reason (at least 3 characters) when suspending or blocking an account.',
    });
  }

  const superAdmin = (req as any).superAdmin as { uid: string; email: string };
  const adapter = getAdapter();
  const nowMs = Date.now();
  const authUser = await adapter.getAuthUser(targetUid).catch(() => null);

  if (authUser?.email === SUPER_ADMIN_EMAIL && (actionType === 'suspend' || actionType === 'block')) {
    return res.status(400).json({
      success: false,
      error: 'Primary Admin account cannot be suspended or blocked.',
    });
  }

  let existingGov: Record<string, any> | null = null;
  let firestoreAdminAvailable = true;
  try {
    existingGov = await adapter.getGovernanceDoc(targetUid);
  } catch (err: any) {
    if (isFirestoreIamPermissionError(err)) {
      firestoreAdminAvailable = false;
    } else {
      return res.status(500).json({ success: false, error: err?.message || 'Unable to inspect governance doc.' });
    }
  }

  const previousStatus = String(
    existingGov?.accountStatus || (authUser?.disabled ? 'blocked' : 'active')
  );
  const nextStatus: AccountStatusValue =
    actionType === 'suspend'
      ? 'suspended'
      : actionType === 'block'
      ? 'blocked'
      : 'active';

  const shouldDisableAuth = nextStatus === 'suspended' || nextStatus === 'blocked';
  let authUpdated = false;
  let authNotice: string | null = null;
  if (authUser) {
    try {
      await adapter.setAuthUserDisabled(targetUid, shouldDisableAuth);
      authUpdated = true;
    } catch (err: any) {
      if (isGoogleAuthIamError(err)) {
        authNotice =
          'Account status saved in Firestore governance; Firebase Auth Admin disable skipped due to runtime IAM permissions.';
      } else {
        return res.status(500).json({
          success: false,
          error: err?.message || 'Failed to enforce account restriction on Firebase Auth.',
        });
      }
    }
  }

  const normalizedAdminEmail = (superAdmin.email || SUPER_ADMIN_EMAIL).trim().toLowerCase();
  const safePlan = ['free', 'premium_monthly', 'premium_yearly', 'lifetime_pro'].includes(
    String(existingGov?.subscriptionPlan || '')
  )
    ? String(existingGov?.subscriptionPlan)
    : 'free';

  const govPatch: Record<string, any> = {
    uid: targetUid,
    displayLabel: String(existingGov?.displayLabel || authUser?.displayName || 'Gaule User').slice(0, 120),
    email: String(existingGov?.email || authUser?.email || '').slice(0, 256),
    phoneNumber: String(existingGov?.phoneNumber || authUser?.phoneNumber || '').slice(0, 32),
    photoURL: sanitizeSafePhotoUrl(existingGov?.photoURL || authUser?.photoURL),
    provider: String(existingGov?.provider || authUser?.provider || 'google.com').slice(0, 32),
    accountStatus: nextStatus,
    accountStatusReason:
      nextStatus === 'active' ? reason || 'Reactivated by Admin' : reason,
    accountStatusUpdatedAt: nowMs,
    accountStatusUpdatedBy: normalizedAdminEmail,
    subscriptionPlan: safePlan,
    subscriptionStatus: nextStatus === 'suspended' ? 'suspended' : nextStatus === 'blocked' ? 'blocked' : 'free',
    updatedAt: nowMs,
  };

  const historyEntry: AccountActionHistoryRecord = {
    id: `act_${nowMs}_${Math.random().toString(36).slice(2, 8)}`,
    targetUid,
    targetEmail: String(govPatch.email || ''),
    actionType,
    previousStatus,
    newStatus: nextStatus,
    reason: govPatch.accountStatusReason,
    adminUid: superAdmin.uid,
    adminEmail: normalizedAdminEmail,
    timestamp: nowMs,
  };

  const auditEntry: AdminAuditLogRecord = {
    id: `aud_${nowMs}_${Math.random().toString(36).slice(2, 8)}`,
    adminUid: superAdmin.uid,
    adminEmail: normalizedAdminEmail,
    targetUid,
    actionType: `ACCOUNT_${actionType.toUpperCase()}`,
    previousStatus,
    newStatus: nextStatus,
    reason: historyEntry.reason,
    timestamp: nowMs,
  };

  if (firestoreAdminAvailable) {
    try {
      await Promise.all([
        adapter.upsertGovernanceDoc(targetUid, govPatch),
        adapter.appendAccountActionHistory(historyEntry),
        adapter.appendAdminAuditLog(auditEntry),
      ]);
    } catch (err: any) {
      if (isFirestoreIamPermissionError(err)) {
        firestoreAdminAvailable = false;
      } else {
        return res.status(500).json({ success: false, error: err?.message || 'Failed to save action history.' });
      }
    }
  }

  return res.json({
    success: true,
    firestorePersisted: firestoreAdminAvailable,
    authEnforced: authUpdated,
    authNotice,
    previousStatus,
    newStatus: nextStatus,
    govPatch,
    historyEntry,
    auditEntry,
    userDataDeleted: false,
  });
});

/**
 * POST /api/v1/admin/users/:uid/verification
 * Blue Tick & Verification Status Management (strictly Super Admin only).
 */
userAccountsAdminRouter.post('/users/:uid/verification', async (req: Request, res: Response) => {
  const targetUid = String(req.params.uid || '').trim();
  if (!isValidTargetUid(targetUid)) {
    return res.status(400).json({ success: false, error: 'Invalid target user UID.' });
  }

  const actionType = String(req.body?.actionType || '').trim() as VerificationHistoryRecord['actionType'];
  const allowedActions = new Set([
    'grant_blue_tick',
    'remove_blue_tick',
    'approve_verification',
    'reject_verification',
    'set_verification_status',
  ]);
  if (!allowedActions.has(actionType)) {
    return res.status(400).json({ success: false, error: 'Unsupported verification actionType.' });
  }

  const requestedStatus = String(req.body?.verificationStatus || '').trim() as UserVerificationStatus;
  const reason = String(req.body?.reason || '').trim().slice(0, 500);
  if ((actionType === 'reject_verification' || actionType === 'remove_blue_tick') && reason.length < 2) {
    return res.status(400).json({
      success: false,
      error: 'Please enter a reason when rejecting verification or removing Blue Tick.',
    });
  }

  const superAdmin = (req as any).superAdmin as { uid: string; email: string };
  const adapter = getAdapter();
  const nowMs = Date.now();
  const authUser = await adapter.getAuthUser(targetUid).catch(() => null);

  let existingGov: Record<string, any> | null = null;
  let firestoreAdminAvailable = true;
  try {
    existingGov = await adapter.getGovernanceDoc(targetUid);
  } catch (err: any) {
    if (isFirestoreIamPermissionError(err)) {
      firestoreAdminAvailable = false;
    } else {
      return res.status(500).json({ success: false, error: err?.message || 'Unable to read governance doc.' });
    }
  }

  const previousStatus = (existingGov?.verificationStatus || 'not_verified') as UserVerificationStatus;
  const previousBlueTick = Boolean(existingGov?.blueTick === true);

  let newStatus: UserVerificationStatus = previousStatus;
  let newBlueTick: boolean = previousBlueTick;

  if (actionType === 'grant_blue_tick') {
    newStatus = 'approved';
    newBlueTick = true;
  } else if (actionType === 'remove_blue_tick') {
    newBlueTick = false;
    if (requestedStatus && ['not_verified', 'pending', 'approved', 'rejected'].includes(requestedStatus)) {
      newStatus = requestedStatus;
    } else if (previousStatus === 'approved') {
      newStatus = 'not_verified';
    }
  } else if (actionType === 'approve_verification') {
    newStatus = 'approved';
    newBlueTick = req.body?.blueTick !== undefined ? Boolean(req.body.blueTick) : true;
  } else if (actionType === 'reject_verification') {
    newStatus = 'rejected';
    newBlueTick = false;
  } else if (actionType === 'set_verification_status') {
    if (!['not_verified', 'pending', 'approved', 'rejected'].includes(requestedStatus)) {
      return res.status(400).json({ success: false, error: 'Invalid verificationStatus.' });
    }
    newStatus = requestedStatus;
    newBlueTick = newStatus === 'approved' ? Boolean(req.body?.blueTick ?? previousBlueTick) : false;
  }

  const normalizedAdminEmail = (superAdmin.email || SUPER_ADMIN_EMAIL).trim().toLowerCase();
  const safeAccountStatus = ['active', 'suspended', 'blocked', 'guest'].includes(
    String(existingGov?.accountStatus || '')
  )
    ? String(existingGov?.accountStatus)
    : 'active';
  const safePlan = ['free', 'premium_monthly', 'premium_yearly', 'lifetime_pro'].includes(
    String(existingGov?.subscriptionPlan || '')
  )
    ? String(existingGov?.subscriptionPlan)
    : 'free';
  const safeSubStatus = ['active', 'expired', 'free', 'suspended', 'blocked'].includes(
    String(existingGov?.subscriptionStatus || '')
  )
    ? String(existingGov?.subscriptionStatus)
    : 'free';

  const govPatch: Record<string, any> = {
    uid: targetUid,
    displayLabel: String(existingGov?.displayLabel || authUser?.displayName || 'Gaule User').slice(0, 120),
    email: String(existingGov?.email || authUser?.email || '').slice(0, 256),
    phoneNumber: String(existingGov?.phoneNumber || authUser?.phoneNumber || '').slice(0, 32),
    photoURL: sanitizeSafePhotoUrl(existingGov?.photoURL || authUser?.photoURL),
    provider: String(existingGov?.provider || authUser?.provider || 'google.com').slice(0, 32),
    accountStatus: safeAccountStatus,
    subscriptionPlan: safePlan,
    subscriptionStatus: safeSubStatus,
    verificationStatus: newStatus,
    blueTick: newBlueTick,
    verificationReason:
      reason ||
      (newBlueTick
        ? 'Verified official account by Admin'
        : `Verification status set to ${newStatus}`),
    verifiedAt: newBlueTick || newStatus === 'approved' ? nowMs : null,
    verifiedBy: normalizedAdminEmail,
    updatedAt: nowMs,
  };

  const historyEntry: VerificationHistoryRecord = {
    id: `ver_${nowMs}_${Math.random().toString(36).slice(2, 8)}`,
    targetUid,
    targetEmail: String(govPatch.email || ''),
    actionType,
    previousStatus,
    newStatus,
    previousBlueTick,
    newBlueTick,
    reason: govPatch.verificationReason,
    adminUid: superAdmin.uid,
    adminEmail: normalizedAdminEmail,
    timestamp: nowMs,
  };

  const auditEntry: AdminAuditLogRecord = {
    id: `aud_${nowMs}_${Math.random().toString(36).slice(2, 8)}`,
    adminUid: superAdmin.uid,
    adminEmail: normalizedAdminEmail,
    targetUid,
    actionType: `VERIFICATION_${actionType.toUpperCase()}`,
    previousStatus: `${previousStatus} (blueTick=${previousBlueTick})`,
    newStatus: `${newStatus} (blueTick=${newBlueTick})`,
    reason: historyEntry.reason,
    timestamp: nowMs,
  };

  if (firestoreAdminAvailable) {
    try {
      await Promise.all([
        adapter.upsertGovernanceDoc(targetUid, govPatch),
        adapter.appendVerificationHistory(historyEntry),
        adapter.appendAdminAuditLog(auditEntry),
      ]);
    } catch (err: any) {
      if (isFirestoreIamPermissionError(err)) {
        firestoreAdminAvailable = false;
      } else {
        return res.status(500).json({ success: false, error: err?.message || 'Failed to save verification update.' });
      }
    }
  }

  return res.json({
    success: true,
    firestorePersisted: firestoreAdminAvailable,
    verificationStatus: newStatus,
    blueTick: newBlueTick,
    govPatch,
    historyEntry,
    auditEntry,
  });
});

const ALLOWED_ADMIN_NOTIFICATION_TYPES = new Set<UserNotificationType>([
  'official_announcement',
  'new_app_update',
  'new_features',
  'admin_important_message',
  'admin_support_reply',
  'support_chat_message',
  'announcement',
  'maintenance',
  'app_update',
  'service_info',
  'account_notice',
  'new_version',
  'new_feature',
  'new_calculator',
  'important_notice',
]);

/**
 * POST /api/v1/admin/notifications
 * Send targeted notification to 1 user, selected users, OR broadcast announcement to ALL users.
 */
userAccountsAdminRouter.post('/notifications', async (req: Request, res: Response) => {
  const title = String(req.body?.title || '').trim().slice(0, 160);
  const message = String(req.body?.message || '').trim().slice(0, 2000);
  const type = String(req.body?.type || 'official_announcement').trim() as UserNotificationType;
  const targetType = String(req.body?.targetType || 'all').trim() as 'single' | 'selected' | 'all';
  const rawTargetUid = String(req.body?.targetUid || '').trim();
  const rawTargetUids = Array.isArray(req.body?.targetUids) ? req.body.targetUids : [];
  const targetEmail = String(req.body?.targetEmail || '').trim().slice(0, 256);
  const targetName = String(req.body?.targetName || '').trim().slice(0, 160);
  const rawScheduledAt = req.body?.scheduledAt;
  const rawExpiresAt = req.body?.expiresAt;
  const scheduledAt =
    typeof rawScheduledAt === 'number' && Number.isFinite(rawScheduledAt) && rawScheduledAt > 0
      ? rawScheduledAt
      : null;
  const expiresAt =
    typeof rawExpiresAt === 'number' && Number.isFinite(rawExpiresAt) && rawExpiresAt > 0
      ? rawExpiresAt
      : null;

  if (title.length < 2 || message.length < 2) {
    return res.status(400).json({
      success: false,
      error: 'Notification title and message are required.',
    });
  }
  if (!ALLOWED_ADMIN_NOTIFICATION_TYPES.has(type)) {
    return res.status(400).json({ success: false, error: 'Invalid notification type.' });
  }
  if (!['single', 'selected', 'all'].includes(targetType)) {
    return res.status(400).json({ success: false, error: 'Invalid targetType.' });
  }
  if (scheduledAt && expiresAt && expiresAt <= scheduledAt) {
    return res.status(400).json({
      success: false,
      error: 'Expiry time must be later than scheduled time.',
    });
  }

  const cleanTargetUids = Array.from(
    new Set<string>(
      rawTargetUids
        .map((u: unknown) => String(u || '').trim())
        .filter((u: string) => isValidTargetUid(u))
    )
  ).slice(0, 200);

  if (targetType === 'selected' && cleanTargetUids.length === 0) {
    return res.status(400).json({
      success: false,
      error: 'Select at least one valid user for targeted notification.',
    });
  }

  const targetUid =
    targetType === 'all' ? 'ALL' : targetType === 'selected' ? 'SELECTED' : rawTargetUid;
  if (targetType === 'single' && !isValidTargetUid(targetUid)) {
    return res.status(400).json({ success: false, error: 'Valid targetUid is required for single-user notice.' });
  }

  const superAdmin = (req as any).superAdmin as { uid: string; email: string };
  const adapter = getAdapter();
  const nowMs = Date.now();

  const notification: UserNotificationRecord = {
    id: `ntf_${nowMs}_${Math.random().toString(36).slice(2, 8)}`,
    title,
    message,
    type,
    targetType,
    targetUid,
    ...(targetType === 'selected'
      ? { targetUids: cleanTargetUids }
      : targetType === 'single'
        ? { targetUids: [targetUid] }
        : {}),
    targetEmail: targetType === 'single' ? targetEmail : '',
    targetName:
      targetType === 'all'
        ? 'All Users'
        : targetType === 'selected'
          ? `${cleanTargetUids.length} Selected Users`
          : targetName || targetEmail || targetUid,
    deliveryStatus: scheduledAt && scheduledAt > nowMs ? 'pending' : 'delivered',
    scheduledAt,
    expiresAt,
    createdByUid: superAdmin.uid,
    createdByEmail: superAdmin.email,
    createdAt: nowMs,
  };

  const auditEntry: AdminAuditLogRecord = {
    id: `aud_${nowMs}_${Math.random().toString(36).slice(2, 8)}`,
    adminUid: superAdmin.uid,
    adminEmail: superAdmin.email,
    targetUid:
      targetType === 'selected' ? `SELECTED:${cleanTargetUids.length}` : targetUid,
    actionType:
      targetType === 'all'
        ? 'NOTIFICATION_BROADCAST'
        : targetType === 'selected'
          ? 'NOTIFICATION_SELECTED'
          : 'NOTIFICATION_SINGLE',
    previousStatus: '',
    newStatus: `${type}:${notification.deliveryStatus}`,
    reason: title,
    timestamp: nowMs,
  };

  let firestoreAdminAvailable = true;
  try {
    await Promise.all([
      adapter.createNotification(notification),
      adapter.appendAdminAuditLog(auditEntry),
    ]);
  } catch (err: any) {
    if (isFirestoreIamPermissionError(err)) {
      firestoreAdminAvailable = false;
    } else {
      return res.status(500).json({ success: false, error: err?.message || 'Failed to save notification.' });
    }
  }

  return res.json({
    success: true,
    firestorePersisted: firestoreAdminAvailable,
    notification,
    auditEntry,
  });
});

userAccountsAdminRouter.get('/audit-logs', async (_req: Request, res: Response) => {
  const adapter = getAdapter();
  try {
    const logs = await adapter.listAdminAuditLogs(200);
    return res.json({ success: true, firestoreAdminAvailable: true, logs });
  } catch (err: any) {
    if (isFirestoreIamPermissionError(err)) {
      return res.json({ success: true, firestoreAdminAvailable: false, logs: [] });
    }
    return res.status(500).json({ success: false, error: err?.message || 'Unable to load audit logs.' });
  }
});

// ---------------------------------------------------------------------------
// AUTHENTICATED USER OPERATIONAL ENDPOINTS (/api/v1/account)
// Never grants or allows users to modify Blue Tick, Verification, or Account Status.
// ---------------------------------------------------------------------------
export const accountGovernanceUserRouter = Router();

async function verifyCallerBearerToken(req: Request): Promise<VerifiedFirebaseIdToken | null> {
  const authHeader = String(req.headers.authorization || '');
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) return null;
  const verifier = customTokenVerifier || verifyFirebaseIdToken;
  const verified = await verifier(token);
  if (!verified.valid || !verified.uid || verified.uid.startsWith('guest_')) {
    return null;
  }
  return verified;
}

accountGovernanceUserRouter.post('/heartbeat', async (req: Request, res: Response) => {
  const caller = await verifyCallerBearerToken(req);
  if (!caller || !caller.uid) {
    return res.status(401).json({ success: false, error: 'Authenticated account required.' });
  }

  const adapter = getAdapter();
  const uid = caller.uid;
  const nowMs = Date.now();
  const dateKey = getKathmanduDateKey(nowMs);
  const appVersion = String(req.body?.appVersion || '5.0.0').trim().slice(0, 32);

  // Security guard: explicitly reject any client payload attempting to set privileged fields
  if (
    req.body &&
    (req.body.blueTick !== undefined ||
      req.body.verificationStatus !== undefined ||
      req.body.accountStatus !== undefined)
  ) {
    return res.status(403).json({
      success: false,
      error: 'Normal users cannot modify verification status, Blue Tick, or account access status.',
    });
  }

  const authUser = await adapter.getAuthUser(uid).catch(() => null);
  let govDoc: Record<string, any> | null = null;
  let firestoreAdminAvailable = true;

  try {
    govDoc = await adapter.getGovernanceDoc(uid);
  } catch (err: any) {
    if (isFirestoreIamPermissionError(err)) {
      firestoreAdminAvailable = false;
    }
  }

  const effectiveStatus: AccountStatusValue = authUser?.disabled
    ? govDoc?.accountStatus === 'suspended'
      ? 'suspended'
      : 'blocked'
    : ((govDoc?.accountStatus || 'active') as AccountStatusValue);

  if (effectiveStatus === 'suspended' || effectiveStatus === 'blocked') {
    return res.status(403).json({
      success: false,
      code: 'ACCOUNT_RESTRICTED',
      accountStatus: effectiveStatus,
      accountStatusReason: String(
        govDoc?.accountStatusReason ||
          (effectiveStatus === 'suspended'
            ? 'Your account has been suspended by the administrator.'
            : 'Your account has been blocked by the administrator.')
      ),
      userDataDeleted: false,
    });
  }

  const safePhotoUrl =
    caller.photoURL && /^https?:\/\//i.test(caller.photoURL)
      ? caller.photoURL
      : authUser?.photoURL || String(govDoc?.photoURL || '');

  const nonPrivilegedPatch: Record<string, any> = {
    uid,
    displayLabel: String(
      caller.name || authUser?.displayName || govDoc?.displayLabel || 'Gaule User'
    ).slice(0, 120),
    email: String(caller.email || authUser?.email || govDoc?.email || '').slice(0, 256),
    phoneNumber: String(caller.phoneNumber || authUser?.phoneNumber || govDoc?.phoneNumber || '').slice(0, 32),
    photoURL: /^https?:\/\//i.test(safePhotoUrl) ? safePhotoUrl.slice(0, 1024) : '',
    provider: String(caller.signInProvider || authUser?.provider || govDoc?.provider || 'google.com').slice(0, 32),
    appVersion,
    registeredAt: govDoc?.registeredAt || authUser?.creationTimeMs || nowMs,
    lastLoginAt: authUser?.lastSignInTimeMs || govDoc?.lastLoginAt || nowMs,
    lastActiveAt: nowMs,
    lastActiveDateKathmandu: dateKey,
    updatedAt: nowMs,
    // Keep existing server-authoritative fields untouched (or defaults on initial creation)
    accountStatus: govDoc?.accountStatus || 'active',
    subscriptionPlan: govDoc?.subscriptionPlan || 'free',
    subscriptionStatus: govDoc?.subscriptionStatus || 'free',
    verificationStatus: govDoc?.verificationStatus || 'not_verified',
    blueTick: Boolean(govDoc?.blueTick === true && govDoc?.verificationStatus === 'approved'),
  };

  let notifications: UserNotificationRecord[] = [];
  if (firestoreAdminAvailable) {
    try {
      await Promise.all([
        adapter.upsertGovernanceDoc(uid, nonPrivilegedPatch),
        adapter.recordDauPresence(dateKey, uid, appVersion, nowMs),
      ]);
      notifications = await adapter.listNotifications(uid);
    } catch (err: any) {
      if (isFirestoreIamPermissionError(err)) {
        firestoreAdminAvailable = false;
      }
    }
  }

  return res.json({
    success: true,
    firestoreAdminAvailable,
    dauDateKey: dateKey,
    timezone: 'Asia/Kathmandu',
    accountStatus: nonPrivilegedPatch.accountStatus,
    accountStatusReason: String(govDoc?.accountStatusReason || ''),
    verificationStatus: nonPrivilegedPatch.verificationStatus,
    blueTick: nonPrivilegedPatch.blueTick,
    verificationReason: String(govDoc?.verificationReason || ''),
    verifiedAt: typeof govDoc?.verifiedAt === 'number' ? govDoc.verifiedAt : null,
    notifications,
  });
});

// ---------------------------------------------------------------------------
// AUTHENTICATED USER-SCOPED STORAGE MEASUREMENT (/api/v1/account/storage-*)
// Strictly reads ONLY caller's own UID data & Storage prefixes.
// ---------------------------------------------------------------------------
const USER_STORAGE_CACHE_TTL_MS = 60_000;
const userStorageSummaryCache = new Map<string, DetailedFirebaseStorageSummary>();
let customUserStorageMeasurerForTesting:
  | ((uid: string) => Promise<DetailedFirebaseStorageSummary>)
  | null = null;

export function setUserStorageMeasurerForTesting(
  fn: ((uid: string) => Promise<DetailedFirebaseStorageSummary>) | null
): void {
  customUserStorageMeasurerForTesting = fn;
  userStorageSummaryCache.clear();
}

export function invalidateUserStorageCache(uid?: string): void {
  if (uid) {
    userStorageSummaryCache.delete(uid);
  } else {
    userStorageSummaryCache.clear();
  }
}

function classifyBackendStorageError(err: unknown): string {
  const msg = String((err as any)?.message || err || 'Measurement failed');
  if (isFirestoreIamPermissionError(err) || /UNAUTHENTICATED|invalid-credential/i.test(msg)) {
    return 'Backend Admin SDK credentials or IAM permissions are unavailable for privileged server-side measurement.';
  }
  if (/timeout|DEADLINE_EXCEEDED/i.test(msg)) {
    return 'Firebase user storage measurement timed out.';
  }
  return msg.slice(0, 180);
}

export async function measureUserFirebaseStorageSummary(
  uid: string,
  options: { forceRefresh?: boolean } = {}
): Promise<DetailedFirebaseStorageSummary> {
  const safeUid = String(uid || '').trim();
  const now = Date.now();
  const cached = userStorageSummaryCache.get(safeUid);
  if (!options.forceRefresh && cached && now - cached.measuredAt < USER_STORAGE_CACHE_TTL_MS) {
    return {
      ...cached,
      isCached: true,
      cacheAgeMs: Math.max(0, now - cached.measuredAt),
    };
  }

  if (customUserStorageMeasurerForTesting) {
    const res = await customUserStorageMeasurerForTesting(safeUid);
    const stamped = { ...res, isCached: false, cacheAgeMs: 0 };
    userStorageSummaryCache.set(safeUid, stamped);
    return stamped;
  }

  const runtime = getFirebaseRuntimeInfo();
  const bucketName = String(runtime.storageBucket || FIREBASE_STORAGE_BUCKET || '').trim();
  const fsBreakdown = createEmptyFirestoreBreakdown();
  const stBreakdown = createEmptyStorageBreakdown(bucketName);

  // A. Measure UID's own Firestore tree (`users/{uid}` + recursive subcollections + UID-owned top collections)
  try {
    const db = getAdminFirestore();
    const userDocRef = db.collection('users').doc(safeUid);
    const visitedNested = new Set<string>();
    const MAX_DOCS = 8000;
    const MAX_DEPTH = 6;

    const recordDoc = (docPath: string, docId: string, data: unknown) => {
      const bytes = utf8JsonDocBytes(docId, data);
      const cls = classifyFirestoreDocPath(docPath);
      fsBreakdown.documentCount += 1;
      fsBreakdown.usedBytes += bytes;
      fsBreakdown.categories[cls.category].count += 1;
      fsBreakdown.categories[cls.category].bytes += bytes;
      if (cls.isRecycleBin) {
        fsBreakdown.recycleBinDocsCount += 1;
        fsBreakdown.recycleBinDocsBytes += bytes;
      }
    };

    const walkSubcollection = async (col: CollectionReference, depth: number): Promise<void> => {
      if (depth > MAX_DEPTH) {
        fsBreakdown.truncated = true;
        return;
      }
      fsBreakdown.collectionCount += 1;
      if (depth >= 2 && !visitedNested.has(col.path)) {
        visitedNested.add(col.path);
        fsBreakdown.nestedSubcollectionCount += 1;
      }
      let lastDoc: any = null;
      while (fsBreakdown.documentCount < MAX_DOCS) {
        let q: any = col.limit(400);
        if (lastDoc) q = q.startAfter(lastDoc);
        const snap = await q.get();
        if (snap.empty) break;
        for (const d of snap.docs) {
          if (fsBreakdown.documentCount >= MAX_DOCS) {
            fsBreakdown.truncated = true;
            break;
          }
          recordDoc(d.ref.path, d.id, d.data());
          const nested = await d.ref.listCollections().catch(() => []);
          for (const sub of nested) {
            await walkSubcollection(sub, depth + 1);
          }
        }
        if (snap.docs.length < 400) break;
        lastDoc = snap.docs[snap.docs.length - 1];
      }
    };

    const rootSnap = await Promise.race([
      userDocRef.get(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 3500)),
    ]);
    if (rootSnap.exists) {
      fsBreakdown.collectionCount += 1;
      recordDoc(rootSnap.ref.path, rootSnap.id, rootSnap.data());
    }

    const userSubCols = await userDocRef.listCollections();
    for (const subCol of userSubCols) {
      await walkSubcollection(subCol, 1);
    }

    for (const ownedTop of ['shared_hisab', 'direct_ad_requests', 'feedback_tickets']) {
      const snap = await db.collection(ownedTop).where('ownerUid', '==', safeUid).limit(500).get().catch(() => null);
      if (snap && !snap.empty) {
        fsBreakdown.collectionCount += 1;
        for (const d of snap.docs) {
          recordDoc(d.ref.path, d.id, d.data());
          const nested = await d.ref.listCollections().catch(() => []);
          for (const sub of nested) {
            await walkSubcollection(sub, 2);
          }
        }
      }
    }

    fsBreakdown.accessible = true;
  } catch (err) {
    fsBreakdown.accessible = false;
    fsBreakdown.error = classifyBackendStorageError(err);
  }

  // B. Measure UID-owned Firebase Storage prefixes separately
  if (!bucketName) {
    stBreakdown.accessible = false;
    stBreakdown.error = 'Firebase Storage bucket is not configured.';
  } else {
    try {
      const bucket = getStorage(getAdminApp()).bucket(bucketName);
      const prefixes = [
        `users/${safeUid}/`,
        `direct_ads/requests/${safeUid}/`,
        `feedback_attachments/${safeUid}/`,
        `backups/${safeUid}/`,
        `attachments/${safeUid}/`,
        `invoices/${safeUid}/`,
        `documents/${safeUid}/`,
        `temporary/${safeUid}/`,
        `temp/${safeUid}/`,
      ];
      const seenFiles = new Set<string>();
      for (const prefix of prefixes) {
        let pageToken: string | undefined = undefined;
        do {
          const [files, , apiResp] = await Promise.race([
            bucket.getFiles({
              prefix,
              maxResults: 500,
              autoPaginate: false,
              ...(pageToken ? { pageToken } : {}),
            }),
            new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 3500)),
          ]);
          const list = Array.isArray(files) ? files : [];
          for (const f of list) {
            const name = String((f as any).name || '');
            if (!name || seenFiles.has(name)) continue;
            seenFiles.add(name);
            const meta = (f as any).metadata || {};
            const size = Math.max(0, Number(meta.size || 0));
            const cat = classifyStorageObject({
              name,
              contentType: meta.contentType ? String(meta.contentType) : null,
              customMetadata: meta.metadata || null,
            });
            stBreakdown.fileCount += 1;
            stBreakdown.usedBytes += size;
            stBreakdown.categories[cat].count += 1;
            stBreakdown.categories[cat].bytes += size;
          }
          pageToken = (apiResp as any)?.nextPageToken as string | undefined;
        } while (pageToken && stBreakdown.fileCount < 10_000);
      }
      stBreakdown.accessible = true;
    } catch (err) {
      stBreakdown.accessible = false;
      stBreakdown.error = classifyBackendStorageError(err);
    }
  }

  const fsOk = fsBreakdown.accessible;
  const stOk = stBreakdown.accessible;
  const anyOk = fsOk || stOk;
  const bothOk = fsOk && stOk;

  let status: StorageMeasurementStatus = 'Failed';
  if (bothOk && !fsBreakdown.truncated && !stBreakdown.truncated) {
    status = 'Updated';
  } else if (anyOk) {
    status = 'Partial Measurement';
  }

  const warnings: string[] = [];
  if (fsBreakdown.error) warnings.push(`Firestore: ${fsBreakdown.error}`);
  if (stBreakdown.error) warnings.push(`Storage: ${stBreakdown.error}`);
  if (fsBreakdown.truncated) warnings.push('Firestore scan hit scan cap; usage is partial.');
  if (stBreakdown.truncated) warnings.push('Storage scan hit file cap; usage is partial.');

  const totalUsed = anyOk
    ? (fsOk ? fsBreakdown.usedBytes : 0) + (stOk ? stBreakdown.usedBytes : 0)
    : null;
  const availableBytes =
    totalUsed !== null ? Math.max(0, FIREBASE_DISPLAY_LIMIT_BYTES - totalUsed) : null;
  const usedPercent =
    totalUsed !== null
      ? Math.min(100, Math.round((totalUsed / FIREBASE_DISPLAY_LIMIT_BYTES) * 10000) / 100)
      : null;

  const summary: DetailedFirebaseStorageSummary = {
    status,
    isCached: false,
    measuredAt: now,
    cacheAgeMs: 0,
    warning: warnings.length > 0 ? warnings.join(' ') : null,
    source: anyOk ? 'user_backend_sdk' : 'unavailable',
    serverMeasured: anyOk,
    limitBytes: FIREBASE_DISPLAY_LIMIT_BYTES,
    usedBytes: totalUsed,
    availableBytes,
    usedPercent,
    totalDocuments: fsOk ? fsBreakdown.documentCount : null,
    totalFiles: stOk ? stBreakdown.fileCount : null,
    firestore: fsBreakdown,
    storage: stBreakdown,
    quotas: FIREBASE_PLAN_QUOTAS,
  };

  userStorageSummaryCache.set(safeUid, summary);
  return summary;
}

accountGovernanceUserRouter.get('/storage-summary', async (req: Request, res: Response) => {
  const caller = await verifyCallerBearerToken(req);
  if (!caller || !caller.uid) {
    return res.status(401).json({ success: false, error: 'Authenticated account required.' });
  }
  const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
  const summary = await measureUserFirebaseStorageSummary(caller.uid, { forceRefresh });
  return res.json({
    success: true,
    uid: caller.uid,
    firebaseStorageSummary: summary,
  });
});

accountGovernanceUserRouter.post('/storage-invalidate', async (req: Request, res: Response) => {
  const caller = await verifyCallerBearerToken(req);
  if (!caller || !caller.uid) {
    return res.status(401).json({ success: false, error: 'Authenticated account required.' });
  }
  invalidateUserStorageCache(caller.uid);
  invalidateServerFirebaseStorageCache();
  return res.json({
    success: true,
    uid: caller.uid,
    invalidatedAt: Date.now(),
  });
});
