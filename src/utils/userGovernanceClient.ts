/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Client Gateway for Complete User Accounts Management & Non-Private Operational Sync.
 * - Normal users sync ONLY non-private operational metadata & Asia/Kathmandu DAU heartbeat.
 * - Normal users NEVER elevate privileges, Blue Tick, verification status, or account status.
 * - Super Admin calls cryptographically verified backend APIs (`/api/v1/admin/...`) and seamlessly
 *   uses rule-enforced direct cloud sync when server Firestore Admin IAM is pending.
 */

import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  auth,
  checkFirestoreDatabaseAvailability,
  db,
  functions,
  handleFirestoreError,
  OperationType,
} from '../firebase/config';
import { httpsCallable } from 'firebase/functions';
import { CURRENT_APP_VERSION } from './appConfigManager';
import { adminRoleManager } from './adminRoleManager';
import { getKathmanduDateKey } from './kathmanduTime';
import {
  AccountActionHistoryRecord,
  AccountStatusValue,
  AdminAuditLogRecord,
  AnnouncementAudienceType,
  AppInstallationRecord,
  ManagedUserAccountRecord,
  OperationalAccountAnalytics,
  SmartAnnouncementRecord,
  UserNotificationRecord,
  UserNotificationType,
  UserProfile,
  UserVerificationStatus,
  VerificationHistoryRecord,
} from '../types';

export interface HeartbeatSyncResult {
  synced: boolean;
  restricted?: boolean;
  accountStatus: AccountStatusValue;
  accountStatusReason: string;
  verificationStatus: UserVerificationStatus;
  blueTick: boolean;
  verificationReason: string;
  verifiedAt?: number | null;
  dauDateKey: string;
  notifications: UserNotificationRecord[];
}

export interface AdminUsersOverviewPayload {
  analytics: OperationalAccountAnalytics;
  users: ManagedUserAccountRecord[];
  notifications: UserNotificationRecord[];
  auditLogs: AdminAuditLogRecord[];
  authNotice?: string | null;
  authError?: string | null;
  firestoreMode: 'admin_sdk' | 'super_admin_rules';
}

export interface AdminUserDetailPayload {
  user: ManagedUserAccountRecord;
  actionHistory: AccountActionHistoryRecord[];
  verificationHistory: VerificationHistoryRecord[];
  notifications: UserNotificationRecord[];
}

const NOTIFICATION_READ_KEY_PREFIX = 'ghaule_read_notifications_';

export function getReadNotificationIds(uid: string): Set<string> {
  if (typeof window === 'undefined' || !uid) return new Set();
  try {
    const raw = localStorage.getItem(`${NOTIFICATION_READ_KEY_PREFIX}${uid}`);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

export function markNotificationAsRead(uid: string, notificationId: string): Set<string> {
  const next = getReadNotificationIds(uid);
  next.add(notificationId);
  if (typeof window !== 'undefined' && uid) {
    try {
      localStorage.setItem(
        `${NOTIFICATION_READ_KEY_PREFIX}${uid}`,
        JSON.stringify(Array.from(next).slice(-300))
      );
    } catch {
      // ignore storage quota errors
    }
  }
  return next;
}

export function markAllNotificationsAsRead(uid: string, ids: string[]): Set<string> {
  const next = getReadNotificationIds(uid);
  for (const id of ids) next.add(id);
  if (typeof window !== 'undefined' && uid) {
    try {
      localStorage.setItem(
        `${NOTIFICATION_READ_KEY_PREFIX}${uid}`,
        JSON.stringify(Array.from(next).slice(-300))
      );
    } catch {
      // ignore storage quota errors
    }
  }
  return next;
}

function isOnlineAndNotOfflineTest(): boolean {
  if ((globalThis as any).__GHAULE_OFFLINE_TEST__) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  return true;
}

async function getAuthenticatedCallerIdToken(expectedUid?: string): Promise<string | null> {
  const fbUser = auth?.currentUser;
  if (!fbUser) return null;
  if (expectedUid && fbUser.uid !== expectedUid) return null;
  try {
    return await fbUser.getIdToken();
  } catch {
    return null;
  }
}

async function getSuperAdminAuthToken(): Promise<string | null> {
  const idToken = await getAuthenticatedCallerIdToken();
  if (idToken) return idToken;
  return adminRoleManager.getSessionToken() || null;
}

function computeClientOperationalAnalytics(
  users: ManagedUserAccountRecord[],
  dauUids: Set<string>,
  nowMs = Date.now()
): OperationalAccountAnalytics {
  const dateKey = getKathmanduDateKey(nowMs);
  const nonGuest = users.filter((u) => u.uid && !u.uid.startsWith('guest_') && u.accountStatus !== 'guest');
  const uniqueDau = new Set<string>(dauUids);
  for (const u of nonGuest) {
    if (u.lastActiveDateKathmandu === dateKey) {
      uniqueDau.add(u.uid);
    }
  }
  return {
    totalAccounts: nonGuest.length,
    activeAccounts: nonGuest.filter((u) => u.accountStatus === 'active').length,
    suspendedAccounts: nonGuest.filter((u) => u.accountStatus === 'suspended').length,
    blockedAccounts: nonGuest.filter((u) => u.accountStatus === 'blocked').length,
    dailyActiveUsers: uniqueDau.size,
    dauDateKey: dateKey,
    updatedAt: nowMs,
  };
}

function mergeServerAndFirestoreUser(
  serverUser: ManagedUserAccountRecord | null,
  govDoc: Record<string, any> | null,
  todayKathmandu: string,
  dauUids: Set<string>
): ManagedUserAccountRecord {
  const uid = String(govDoc?.uid || serverUser?.uid || '');
  const verificationStatus = (govDoc?.verificationStatus ||
    serverUser?.verificationStatus ||
    'not_verified') as UserVerificationStatus;
  const blueTick = Boolean(
    (govDoc ? govDoc.blueTick === true : serverUser?.blueTick === true) &&
      verificationStatus === 'approved'
  );
  const accountStatus = (govDoc?.accountStatus ||
    serverUser?.accountStatus ||
    'active') as AccountStatusValue;
  const lastActiveAt =
    typeof govDoc?.lastActiveAt === 'number'
      ? govDoc.lastActiveAt
      : serverUser?.lastActiveAt ?? null;
  const lastActiveDateKathmandu = String(
    govDoc?.lastActiveDateKathmandu ||
      serverUser?.lastActiveDateKathmandu ||
      (lastActiveAt ? getKathmanduDateKey(lastActiveAt) : '')
  );

  return {
    uid,
    displayLabel: String(govDoc?.displayLabel || serverUser?.displayLabel || 'Gaule User'),
    email: String(govDoc?.email || serverUser?.email || ''),
    phoneNumber: String(govDoc?.phoneNumber || serverUser?.phoneNumber || ''),
    photoURL: String(govDoc?.photoURL || serverUser?.photoURL || ''),
    provider: String(govDoc?.provider || serverUser?.provider || 'google.com'),
    accountStatus,
    accountStatusReason: String(
      govDoc?.accountStatusReason ?? serverUser?.accountStatusReason ?? ''
    ),
    accountStatusUpdatedAt:
      typeof govDoc?.accountStatusUpdatedAt === 'number'
        ? govDoc.accountStatusUpdatedAt
        : serverUser?.accountStatusUpdatedAt ?? null,
    accountStatusUpdatedBy: String(
      govDoc?.accountStatusUpdatedBy || serverUser?.accountStatusUpdatedBy || ''
    ),
    verificationStatus,
    blueTick,
    verificationReason: String(
      govDoc?.verificationReason ?? serverUser?.verificationReason ?? ''
    ),
    verifiedAt:
      typeof govDoc?.verifiedAt === 'number'
        ? govDoc.verifiedAt
        : serverUser?.verifiedAt ?? null,
    verifiedBy: String(govDoc?.verifiedBy || serverUser?.verifiedBy || ''),
    appVersion: String(govDoc?.appVersion || serverUser?.appVersion || CURRENT_APP_VERSION),
    registeredAt:
      typeof govDoc?.registeredAt === 'number'
        ? govDoc.registeredAt
        : serverUser?.registeredAt ?? null,
    lastLoginAt:
      typeof govDoc?.lastLoginAt === 'number'
        ? govDoc.lastLoginAt
        : serverUser?.lastLoginAt ?? null,
    lastActiveAt,
    lastActiveDateKathmandu,
    updatedAt: Number(govDoc?.updatedAt || serverUser?.updatedAt || Date.now()),
    authDisabled: Boolean(serverUser?.authDisabled),
    activeTodayKathmandu: dauUids.has(uid) || lastActiveDateKathmandu === todayKathmandu,
  };
}

/**
 * Syncs the signed-in user's non-private operational presence (DAU in Asia/Kathmandu +
 * basic directory identity) and returns authoritative accountStatus, Blue Tick,
 * verification status, and notifications.
 */
export async function syncUserOperationalHeartbeat(
  user: UserProfile | null
): Promise<HeartbeatSyncResult | null> {
  if (!user || user.isGuest || user.isAnonymous || !user.uid || user.uid.startsWith('guest_')) {
    return null;
  }
  if (!isOnlineAndNotOfflineTest()) {
    return null;
  }

  const idToken = await getAuthenticatedCallerIdToken(user.uid);
  if (!idToken) return null;

  const dateKey = getKathmanduDateKey(Date.now());
  let serverPayload: any = null;

  if (typeof fetch === 'function') {
    try {
      const resp = await fetch('/api/v1/account/heartbeat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ appVersion: CURRENT_APP_VERSION }),
      });

      const contentType = resp.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        serverPayload = await resp.json().catch(() => null);
      }

      if (resp.status === 403 && serverPayload?.code === 'ACCOUNT_RESTRICTED') {
        return {
          synced: true,
          restricted: true,
          accountStatus: (serverPayload.accountStatus || 'suspended') as AccountStatusValue,
          accountStatusReason: String(serverPayload.accountStatusReason || ''),
          verificationStatus: 'not_verified',
          blueTick: false,
          verificationReason: '',
          dauDateKey: dateKey,
          notifications: [],
        };
      }
    } catch {
      // Static hosting or local server unreachable; continue with Firestore rules check below
    }
  }

  // If server persisted directly via Firestore Admin SDK, return immediately
  if (serverPayload?.success && serverPayload?.firestoreAdminAvailable === true) {
    return {
      synced: true,
      restricted:
        serverPayload.accountStatus === 'suspended' ||
        serverPayload.accountStatus === 'blocked',
      accountStatus: (serverPayload.accountStatus || 'active') as AccountStatusValue,
      accountStatusReason: String(serverPayload.accountStatusReason || ''),
      verificationStatus: (serverPayload.verificationStatus || 'not_verified') as UserVerificationStatus,
      blueTick: Boolean(serverPayload.blueTick === true && serverPayload.verificationStatus === 'approved'),
      verificationReason: String(serverPayload.verificationReason || ''),
      verifiedAt: typeof serverPayload.verifiedAt === 'number' ? serverPayload.verifiedAt : null,
      dauDateKey: String(serverPayload.dauDateKey || dateKey),
      notifications: Array.isArray(serverPayload.notifications) ? serverPayload.notifications : [],
    };
  }

  // Fallback to Rule-Enforced Firestore Client SDK when server Admin Firestore IAM isn't granted
  const availability = await checkFirestoreDatabaseAvailability();
  if (!availability.firestoreAvailable) {
    return null;
  }

  const nowMs = Date.now();
  const govRef = doc(db, 'account_governance', user.uid);
  let existingGov: Record<string, any> | null = null;
  try {
    let snap;
    try {
      snap = await getDocFromServer(govRef);
    } catch {
      snap = await getDoc(govRef);
    }
    if (snap.exists()) {
      existingGov = snap.data();
    }
  } catch {
    existingGov = null;
  }

  const safePhoto =
    user.photoURL && /^https?:\/\//i.test(user.photoURL) ? user.photoURL.slice(0, 1024) : '';

  try {
    if (!existingGov) {
      await setDoc(
        govRef,
        {
          uid: user.uid,
          displayLabel: (user.name || 'Gaule User').slice(0, 120),
          email: (user.email || '').trim().toLowerCase().slice(0, 256),
          phoneNumber: (user.phoneNumber || '').trim().slice(0, 32),
          photoURL: safePhoto,
          provider: (user.provider || 'google.com').slice(0, 32),
          accountStatus: 'active',
          subscriptionPlan: 'free',
          subscriptionStatus: 'free',
          verificationStatus: 'not_verified',
          blueTick: false,
          appVersion: CURRENT_APP_VERSION,
          registeredAt:
            typeof user.createdAt === 'number'
              ? user.createdAt
              : Date.parse(String(user.createdAt || '')) || nowMs,
          lastLoginAt:
            typeof user.lastLogin === 'number'
              ? user.lastLogin
              : Date.parse(String(user.lastLogin || '')) || nowMs,
          lastActiveAt: nowMs,
          lastActiveDateKathmandu: dateKey,
          updatedAt: nowMs,
        },
        { merge: true }
      );
    } else {
      // Strictly avoid touching privileged fields on update (enforced by firestore.rules)
      await setDoc(
        govRef,
        {
          uid: user.uid,
          displayLabel: (user.name || existingGov.displayLabel || 'Gaule User').slice(0, 120),
          email: (user.email || existingGov.email || '').trim().toLowerCase().slice(0, 256),
          phoneNumber: (user.phoneNumber || existingGov.phoneNumber || '').trim().slice(0, 32),
          photoURL: safePhoto || existingGov.photoURL || '',
          provider: (user.provider || existingGov.provider || 'google.com').slice(0, 32),
          appVersion: CURRENT_APP_VERSION,
          lastLoginAt:
            typeof user.lastLogin === 'number'
              ? user.lastLogin
              : Date.parse(String(user.lastLogin || '')) || existingGov.lastLoginAt || nowMs,
          lastActiveAt: nowMs,
          lastActiveDateKathmandu: dateKey,
          updatedAt: nowMs,
        },
        { merge: true }
      );
    }
  } catch {
    // Non-fatal in background heartbeat; preserve offline-first UX
  }

  try {
    const dauRef = doc(db, 'daily_active_users', dateKey, 'users', user.uid);
    const dauSnap = await getDoc(dauRef);
    const firstSeenAt = dauSnap.exists() ? Number(dauSnap.data()?.firstSeenAt || nowMs) : nowMs;
    await setDoc(
      dauRef,
      {
        uid: user.uid,
        dateKey,
        timezone: 'Asia/Kathmandu',
        firstSeenAt,
        lastSeenAt: nowMs,
        appVersion: CURRENT_APP_VERSION,
      },
      { merge: true }
    );
  } catch {
    // ignore DAU write failure in offline/restricted contexts
  }

  let notifications: UserNotificationRecord[] = [];
  try {
    const notifQuery = query(
      collection(db, 'user_notifications'),
      where('targetUid', 'in', ['ALL', user.uid])
    );
    const notifSnap = await getDocs(notifQuery);
    notifications = notifSnap.docs
      .map((d) => d.data() as UserNotificationRecord)
      .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
  } catch {
    notifications = [];
  }

  const authoritativeStatus = (existingGov?.accountStatus || 'active') as AccountStatusValue;
  const authoritativeVerification = (existingGov?.verificationStatus ||
    'not_verified') as UserVerificationStatus;
  const authoritativeBlueTick = Boolean(
    existingGov?.blueTick === true && authoritativeVerification === 'approved'
  );

  return {
    synced: true,
    restricted: authoritativeStatus === 'suspended' || authoritativeStatus === 'blocked',
    accountStatus: authoritativeStatus,
    accountStatusReason: String(existingGov?.accountStatusReason || ''),
    verificationStatus: authoritativeVerification,
    blueTick: authoritativeBlueTick,
    verificationReason: String(existingGov?.verificationReason || ''),
    verifiedAt: typeof existingGov?.verifiedAt === 'number' ? existingGov.verifiedAt : null,
    dauDateKey: dateKey,
    notifications,
  };
}

export interface LiveGovernanceUpdate {
  accountStatus: AccountStatusValue;
  accountStatusReason: string;
  verificationStatus: UserVerificationStatus;
  blueTick: boolean;
  verificationReason: string;
  verifiedAt: number | null;
}

/**
 * Real-time listener on `account_governance/{uid}` so Admin-granted Blue Tick
 * or status changes appear immediately on the signed-in user's account.
 */
export function subscribeMyAccountGovernance(
  uid: string,
  onUpdate: (update: LiveGovernanceUpdate) => void
): () => void {
  if (
    typeof window === 'undefined' ||
    !uid ||
    uid.startsWith('guest_') ||
    !isOnlineAndNotOfflineTest()
  ) {
    return () => {};
  }
  const fbUser = auth?.currentUser;
  if (!fbUser || fbUser.uid !== uid) {
    return () => {};
  }
  try {
    const govRef = doc(db, 'account_governance', uid);
    return onSnapshot(
      govRef,
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data() || {};
        const accountStatus = (data.accountStatus || 'active') as AccountStatusValue;
        const verificationStatus = (data.verificationStatus ||
          'not_verified') as UserVerificationStatus;
        const blueTick = Boolean(data.blueTick === true && verificationStatus === 'approved');
        onUpdate({
          accountStatus,
          accountStatusReason: String(data.accountStatusReason || ''),
          verificationStatus,
          blueTick,
          verificationReason: String(data.verificationReason || ''),
          verifiedAt: typeof data.verifiedAt === 'number' ? data.verifiedAt : null,
        });
      },
      () => {
        // Ignore transient permission/offline listener errors safely
      }
    );
  } catch {
    return () => {};
  }
}

/**
 * Real-time listener for official Admin broadcasts (`ALL`, single UID, or `selected` targetUids).
 */
export function subscribeBroadcastNotificationsForUser(
  uid: string,
  onUpdate: (items: UserNotificationRecord[]) => void
): () => void {
  if (
    typeof window === 'undefined' ||
    !uid ||
    uid.startsWith('guest_') ||
    !isOnlineAndNotOfflineTest()
  ) {
    onUpdate([]);
    return () => {};
  }
  const fbUser = auth?.currentUser;
  if (!fbUser || fbUser.uid !== uid) {
    onUpdate([]);
    return () => {};
  }

  const directMap = new Map<string, UserNotificationRecord>();
  const selectedMap = new Map<string, UserNotificationRecord>();
  const emit = () => {
    const merged = new Map<string, UserNotificationRecord>();
    directMap.forEach((v, k) => merged.set(k, v));
    selectedMap.forEach((v, k) => merged.set(k, v));
    const sorted = Array.from(merged.values()).sort(
      (a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0)
    );
    onUpdate(sorted);
  };

  let unsubDirect: (() => void) | null = null;
  let unsubSelected: (() => void) | null = null;

  try {
    const qDirect = query(
      collection(db, 'user_notifications'),
      where('targetUid', 'in', ['ALL', uid]),
      limit(100)
    );
    unsubDirect = onSnapshot(
      qDirect,
      (snap) => {
        directMap.clear();
        snap.docs.forEach((d) => {
          const data = d.data() as UserNotificationRecord;
          if (data?.id || d.id) {
            directMap.set(data.id || d.id, { ...data, id: data.id || d.id });
          }
        });
        emit();
      },
      () => {}
    );

    const qSelected = query(
      collection(db, 'user_notifications'),
      where('targetUids', 'array-contains', uid),
      limit(50)
    );
    unsubSelected = onSnapshot(
      qSelected,
      (snap) => {
        selectedMap.clear();
        snap.docs.forEach((d) => {
          const data = d.data() as UserNotificationRecord;
          if (data?.id || d.id) {
            selectedMap.set(data.id || d.id, { ...data, id: data.id || d.id });
          }
        });
        emit();
      },
      () => {}
    );
  } catch {
    return () => {};
  }

  return () => {
    if (unsubDirect) unsubDirect();
    if (unsubSelected) unsubSelected();
  };
}

/**
 * Super Admin: Fetch real-time / freshly queried non-private operational analytics,
 * registered user directory, notifications, and audit logs. Never returns fake numbers.
 */
export async function fetchAdminUsersOverview(): Promise<AdminUsersOverviewPayload> {
  const token = await getSuperAdminAuthToken();
  if (!token) {
    throw new Error('Verified Admin sign-in session required.');
  }

  const resp = await fetch('/api/v1/admin/users/overview', {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
    },
    cache: 'no-store',
  });

  const payload = await resp.json().catch(() => null);
  if (!resp.ok || !payload?.success) {
    throw new Error(payload?.error || `Unable to load accounts overview (${resp.status}).`);
  }

  if (payload.firestoreAdminAvailable) {
    return {
      analytics: payload.analytics,
      users: payload.users || [],
      notifications: payload.notifications || [],
      auditLogs: payload.auditLogs || [],
      authNotice: payload.authNotice || null,
      authError: payload.authError || null,
      firestoreMode: 'admin_sdk',
    };
  }

  // Merge server Auth directory with rule-enforced Super Admin Firestore reads
  const nowMs = Date.now();
  const todayKathmandu = getKathmanduDateKey(nowMs);
  const serverUsers: ManagedUserAccountRecord[] = Array.isArray(payload.users) ? payload.users : [];
  const serverByUid = new Map(serverUsers.map((u) => [u.uid, u]));

  let govDocs: Record<string, any>[] = [];
  try {
    const govSnap = await getDocs(collection(db, 'account_governance'));
    govDocs = govSnap.docs.map((d) => ({ uid: d.id, ...d.data() }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'account_governance');
  }

  let dauUids = new Set<string>();
  try {
    const dauSnap = await getDocs(collection(db, 'daily_active_users', todayKathmandu, 'users'));
    dauUids = new Set(dauSnap.docs.map((d) => d.id));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `daily_active_users/${todayKathmandu}/users`);
  }

  let notifications: UserNotificationRecord[] = [];
  try {
    const nSnap = await getDocs(
      query(collection(db, 'user_notifications'), orderBy('createdAt', 'desc'), limit(150))
    );
    notifications = nSnap.docs.map((d) => d.data() as UserNotificationRecord);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'user_notifications');
  }

  let auditLogs: AdminAuditLogRecord[] = [];
  try {
    const aSnap = await getDocs(
      query(collection(db, 'admin_audit_logs'), orderBy('timestamp', 'desc'), limit(150))
    );
    auditLogs = aSnap.docs.map((d) => d.data() as AdminAuditLogRecord);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'admin_audit_logs');
  }

  const govByUid = new Map(govDocs.map((g) => [String(g.uid), g]));
  const allUids = new Set<string>([...serverByUid.keys(), ...govByUid.keys()]);
  const mergedUsers: ManagedUserAccountRecord[] = [];

  for (const uid of allUids) {
    if (!uid || uid.startsWith('guest_')) continue;
    mergedUsers.push(
      mergeServerAndFirestoreUser(
        serverByUid.get(uid) || null,
        govByUid.get(uid) || null,
        todayKathmandu,
        dauUids
      )
    );
  }
  mergedUsers.sort((a, b) => (b.lastActiveAt || b.updatedAt) - (a.lastActiveAt || a.updatedAt));

  const analytics = computeClientOperationalAnalytics(mergedUsers, dauUids, nowMs);

  // Sync operational_analytics/summary snapshot non-blockingly
  void setDoc(
    doc(db, 'operational_analytics', 'summary'),
    {
      id: 'summary',
      ...analytics,
    },
    { merge: true }
  ).catch(() => {});

  return {
    analytics,
    users: mergedUsers,
    notifications,
    auditLogs,
    authNotice: payload.authNotice || null,
    authError: payload.authError || null,
    firestoreMode: 'super_admin_rules',
  };
}

/**
 * Super Admin: Fetch detailed non-private profile + Action History + Verification History + Notifications.
 */
export async function fetchAdminUserDetail(targetUid: string): Promise<AdminUserDetailPayload> {
  const token = await getSuperAdminAuthToken();
  if (!token) {
    throw new Error('Verified Admin sign-in session required.');
  }

  const resp = await fetch(`/api/v1/admin/users/${encodeURIComponent(targetUid)}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
    },
    cache: 'no-store',
  });
  const payload = await resp.json().catch(() => null);
  if (!resp.ok || !payload?.success) {
    throw new Error(payload?.error || `Failed to load user profile (${resp.status}).`);
  }

  if (payload.firestoreAdminAvailable) {
    return {
      user: payload.user,
      actionHistory: payload.actionHistory || [],
      verificationHistory: payload.verificationHistory || [],
      notifications: payload.notifications || [],
    };
  }

  const todayKathmandu = getKathmanduDateKey(Date.now());
  let govDoc: Record<string, any> | null = null;
  try {
    const snap = await getDoc(doc(db, 'account_governance', targetUid));
    govDoc = snap.exists() ? { uid: snap.id, ...snap.data() } : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `account_governance/${targetUid}`);
  }

  let actionHistory: AccountActionHistoryRecord[] = [];
  try {
    const actSnap = await getDocs(
      query(collection(db, 'account_action_history'), where('targetUid', '==', targetUid))
    );
    actionHistory = actSnap.docs
      .map((d) => d.data() as AccountActionHistoryRecord)
      .sort((a, b) => b.timestamp - a.timestamp);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'account_action_history');
  }

  let verificationHistory: VerificationHistoryRecord[] = [];
  try {
    const verSnap = await getDocs(
      query(collection(db, 'verification_history'), where('targetUid', '==', targetUid))
    );
    verificationHistory = verSnap.docs
      .map((d) => d.data() as VerificationHistoryRecord)
      .sort((a, b) => b.timestamp - a.timestamp);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'verification_history');
  }

  let notifications: UserNotificationRecord[] = [];
  try {
    const nSnap = await getDocs(
      query(collection(db, 'user_notifications'), where('targetUid', 'in', ['ALL', targetUid]))
    );
    notifications = nSnap.docs
      .map((d) => d.data() as UserNotificationRecord)
      .sort((a, b) => b.createdAt - a.createdAt);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'user_notifications');
  }

  return {
    user: mergeServerAndFirestoreUser(payload.user || null, govDoc, todayKathmandu, new Set()),
    actionHistory,
    verificationHistory,
    notifications,
  };
}

/**
 * Super Admin: Activate, Suspend, Block, or Unblock user account.
 * Enforces Firebase Auth `disabled` + `revokeRefreshTokens` on server and records immutable audit trail.
 */
export async function applyAdminAccountStatusAction(input: {
  targetUid: string;
  actionType: 'activate' | 'suspend' | 'block' | 'unblock';
  reason: string;
}): Promise<{
  newStatus: AccountStatusValue;
  authEnforced: boolean;
  historyEntry: AccountActionHistoryRecord;
  auditEntry: AdminAuditLogRecord;
}> {
  const token = await getSuperAdminAuthToken();
  if (!token) {
    throw new Error('Verified Admin sign-in session required.');
  }

  const resp = await fetch(`/api/v1/admin/users/${encodeURIComponent(input.targetUid)}/status`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      actionType: input.actionType,
      reason: input.reason,
    }),
  });
  const payload = await resp.json().catch(() => null);
  if (!resp.ok || !payload?.success) {
    throw new Error(payload?.error || `Unable to update account status (${resp.status}).`);
  }

  if (!payload.firestorePersisted) {
    try {
      const govRef = doc(db, 'account_governance', input.targetUid);
      const existingSnap = await getDoc(govRef).catch(() => null);
      const existing = existingSnap?.exists() ? existingSnap.data() : {};
      const mergedGovPatch = {
        ...payload.govPatch,
        displayLabel:
          existing?.displayLabel && existing.displayLabel !== 'Gaule User'
            ? existing.displayLabel
            : payload.govPatch.displayLabel,
        email: existing?.email || payload.govPatch.email,
        phoneNumber: existing?.phoneNumber || payload.govPatch.phoneNumber,
        photoURL: existing?.photoURL || payload.govPatch.photoURL,
        provider: existing?.provider || payload.govPatch.provider,
      };
      await setDoc(govRef, mergedGovPatch, { merge: true });
      await setDoc(doc(db, 'account_action_history', payload.historyEntry.id), payload.historyEntry);
      await setDoc(doc(db, 'admin_audit_logs', payload.auditEntry.id), payload.auditEntry);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `account_governance/${input.targetUid}`);
    }
  }

  return {
    newStatus: payload.newStatus,
    authEnforced: Boolean(payload.authEnforced),
    historyEntry: payload.historyEntry,
    auditEntry: payload.auditEntry,
  };
}

/**
 * Super Admin: Grant/Remove Blue Tick or Approve/Reject/Change Verification Status.
 */
export async function applyAdminVerificationAction(input: {
  targetUid: string;
  actionType: VerificationHistoryRecord['actionType'];
  verificationStatus?: UserVerificationStatus;
  blueTick?: boolean;
  reason: string;
}): Promise<{
  verificationStatus: UserVerificationStatus;
  blueTick: boolean;
  historyEntry: VerificationHistoryRecord;
  auditEntry: AdminAuditLogRecord;
}> {
  const token = await getSuperAdminAuthToken();
  if (!token) {
    throw new Error('Verified Admin sign-in session required.');
  }

  const resp = await fetch(
    `/api/v1/admin/users/${encodeURIComponent(input.targetUid)}/verification`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        actionType: input.actionType,
        verificationStatus: input.verificationStatus,
        blueTick: input.blueTick,
        reason: input.reason,
      }),
    }
  );
  const payload = await resp.json().catch(() => null);
  if (!resp.ok || !payload?.success) {
    throw new Error(payload?.error || `Unable to update verification status (${resp.status}).`);
  }

  if (!payload.firestorePersisted) {
    try {
      const govRef = doc(db, 'account_governance', input.targetUid);
      const existingSnap = await getDoc(govRef).catch(() => null);
      const existing = existingSnap?.exists() ? existingSnap.data() : {};
      const mergedGovPatch = {
        ...payload.govPatch,
        displayLabel:
          existing?.displayLabel && existing.displayLabel !== 'Gaule User'
            ? existing.displayLabel
            : payload.govPatch.displayLabel,
        email: existing?.email || payload.govPatch.email,
        phoneNumber: existing?.phoneNumber || payload.govPatch.phoneNumber,
        photoURL: existing?.photoURL || payload.govPatch.photoURL,
        provider: existing?.provider || payload.govPatch.provider,
      };
      await setDoc(govRef, mergedGovPatch, { merge: true });
      await setDoc(doc(db, 'verification_history', payload.historyEntry.id), payload.historyEntry);
      await setDoc(doc(db, 'admin_audit_logs', payload.auditEntry.id), payload.auditEntry);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `account_governance/${input.targetUid}`);
    }
  }

  return {
    verificationStatus: payload.verificationStatus,
    blueTick: Boolean(payload.blueTick),
    historyEntry: payload.historyEntry,
    auditEntry: payload.auditEntry,
  };
}

/**
 * Super Admin: Send notification to 1 user, selected users, or broadcast to ALL users.
 */
export async function sendAdminUserNotification(input: {
  title: string;
  message: string;
  type: UserNotificationType;
  targetType: 'single' | 'selected' | 'all';
  targetUid?: string;
  targetUids?: string[];
  targetEmail?: string;
  targetName?: string;
  scheduledAt?: number | null;
  expiresAt?: number | null;
}): Promise<{
  notification: UserNotificationRecord;
  auditEntry: AdminAuditLogRecord;
}> {
  const token = await getSuperAdminAuthToken();
  if (!token) {
    throw new Error('Verified Admin sign-in session required.');
  }

  const resp = await fetch('/api/v1/admin/notifications', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(input),
  });
  const payload = await resp.json().catch(() => null);
  if (!resp.ok || !payload?.success) {
    throw new Error(payload?.error || `Unable to send notification (${resp.status}).`);
  }

  if (!payload.firestorePersisted) {
    try {
      await setDoc(doc(db, 'user_notifications', payload.notification.id), payload.notification);
      await setDoc(doc(db, 'admin_audit_logs', payload.auditEntry.id), payload.auditEntry);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'user_notifications');
    }
  }

  return {
    notification: payload.notification,
    auditEntry: payload.auditEntry,
  };
}

export interface AdminInstallationsPayload {
  installations: AppInstallationRecord[];
  summary: {
    total: number;
    active: number;
    guest: number;
    google: number;
    fcmReady: number;
  };
}

export async function fetchAdminInstallations(): Promise<AdminInstallationsPayload> {
  const token = await getSuperAdminAuthToken();
  if (!token) {
    throw new Error('Verified Admin sign-in session required.');
  }

  try {
    const resp = await fetch('/api/v1/admin/installations', {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    const payload = await resp.json().catch(() => null);
    if (resp.ok && payload?.success && Array.isArray(payload.installations)) {
      return {
        installations: payload.installations,
        summary: payload.summary,
      };
    }
  } catch {}

  try {
    const fn = httpsCallable(functions, 'listInstallationsAdmin');
    const res = await fn({});
    const data = res.data as any;
    if (data?.ok && Array.isArray(data.installations)) {
      const list = data.installations as AppInstallationRecord[];
      return {
        installations: list,
        summary: {
          total: list.length,
          active: list.filter((i) => i.status === 'active').length,
          guest: list.filter((i) => i.userType === 'guest').length,
          google: list.filter((i) => i.userType === 'google').length,
          fcmReady: list.filter((i) => Boolean(i.hasFcmToken)).length,
        },
      };
    }
  } catch {}

  // Super Admin Firestore fallback (never exposes private user ledgers)
  const snap = await getDocs(
    query(collection(db, 'app_installations'), orderBy('registeredAt', 'desc'), limit(500))
  );
  const list: AppInstallationRecord[] = snap.docs.map((d) => {
    const raw = d.data() as AppInstallationRecord;
    return {
      installationId: raw.installationId || d.id,
      registeredAt: raw.registeredAt ?? null,
      lastSeenAt: raw.lastSeenAt ?? null,
      userType: raw.userType === 'google' ? 'google' : 'guest',
      uid: raw.uid ?? null,
      appVersion: raw.appVersion || 'unknown',
      platform: raw.platform === 'android' ? 'android' : 'web',
      status: raw.status || 'active',
      hasFcmToken: Boolean(raw.hasFcmToken || raw.fcmToken),
      notificationPermissionStatus: raw.notificationPermissionStatus || 'unknown',
      updatedAt: Number(raw.updatedAt || 0),
    };
  });
  return {
    installations: list,
    summary: {
      total: list.length,
      active: list.filter((i) => i.status === 'active').length,
      guest: list.filter((i) => i.userType === 'guest').length,
      google: list.filter((i) => i.userType === 'google').length,
      fcmReady: list.filter((i) => Boolean(i.hasFcmToken)).length,
    },
  };
}

export async function fetchAdminAnnouncements(): Promise<SmartAnnouncementRecord[]> {
  const token = await getSuperAdminAuthToken();
  if (!token) {
    throw new Error('Verified Admin sign-in session required.');
  }

  try {
    const resp = await fetch('/api/v1/admin/announcements', {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    const payload = await resp.json().catch(() => null);
    if (resp.ok && payload?.success && Array.isArray(payload.announcements)) {
      return payload.announcements;
    }
  } catch {}

  try {
    const fn = httpsCallable(functions, 'listAnnouncementsAdmin');
    const res = await fn({});
    const data = res.data as any;
    if (data?.ok && Array.isArray(data.announcements)) {
      return data.announcements;
    }
  } catch {}

  const snap = await getDocs(
    query(collection(db, 'announcements'), orderBy('createdAt', 'desc'), limit(100))
  );
  return snap.docs.map((d) => d.data() as SmartAnnouncementRecord);
}

export interface SaveOrPublishAnnouncementInput {
  announcementId?: string;
  title: string;
  message: string;
  type:
    | 'official_announcement'
    | 'admin_important_message'
    | 'new_app_update'
    | 'new_features';
  priority: 'normal' | 'high' | 'urgent';
  language: 'en' | 'hi' | 'ne';
  audienceType: AnnouncementAudienceType;
  targetUids?: string[];
  scheduledFor?: number | null;
  expiresAt?: number | null;
  relatedModule?: string;
  publishNow?: boolean;
}

export async function saveAdminAnnouncementDraft(
  input: SaveOrPublishAnnouncementInput
): Promise<SmartAnnouncementRecord> {
  const token = await getSuperAdminAuthToken();
  if (!token) {
    throw new Error('Verified Admin sign-in session required.');
  }

  try {
    const isEdit = Boolean(input.announcementId);
    const url = isEdit
      ? `/api/v1/admin/announcements/${encodeURIComponent(input.announcementId!)}`
      : '/api/v1/admin/announcements';
    const resp = await fetch(url, {
      method: isEdit ? 'PATCH' : 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(input),
    });
    const payload = await resp.json().catch(() => null);
    if (resp.ok && payload?.success && payload?.announcement) {
      return payload.announcement;
    }
    if (resp.status >= 400 && resp.status < 500 && payload?.error) {
      throw new Error(payload.error);
    }
  } catch (err: any) {
    if (err?.message && !String(err.message).includes('Failed to fetch')) {
      // Try callable fallback if server IAM was unavailable (503)
    }
  }

  const fn = httpsCallable(functions, 'saveAnnouncementDraft');
  const res = await fn(input);
  const data = res.data as any;
  if (data?.ok && data?.announcement) {
    return data.announcement;
  }
  throw new Error('Unable to save announcement draft.');
}

export async function publishAdminAnnouncement(
  input: SaveOrPublishAnnouncementInput | { announcementId: string }
): Promise<SmartAnnouncementRecord> {
  const token = await getSuperAdminAuthToken();
  if (!token) {
    throw new Error('Verified Admin sign-in session required.');
  }

  try {
    const isExistingOnly =
      'announcementId' in input &&
      input.announcementId &&
      !('title' in input && input.title);
    const url = isExistingOnly
      ? `/api/v1/admin/announcements/${encodeURIComponent(input.announcementId!)}/publish`
      : '/api/v1/admin/announcements';
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ ...input, publishNow: true }),
    });
    const payload = await resp.json().catch(() => null);
    if (resp.ok && payload?.success && payload?.announcement) {
      return payload.announcement;
    }
    if (resp.status >= 400 && resp.status < 500 && payload?.error) {
      throw new Error(payload.error);
    }
  } catch {}

  const fn = httpsCallable(functions, 'publishSmartAnnouncement');
  const res = await fn(input);
  const data = res.data as any;
  if (data?.ok && data?.announcement) {
    return data.announcement;
  }
  throw new Error('Unable to publish announcement.');
}

