/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Secure Installation Registration & Smart Notice Sync Client
 *
 * - Maintains a persistent once-per-install cryptographic UUID (`installationId`).
 *   Never uses IMEI, MAC address, or Advertising IDs.
 * - Preserves server-authoritative `registeredAt` across login, logout, account switching,
 *   and Guest-to-Google upgrade.
 * - Queues pending registrations and notice delivery/read ACKs when offline, flushing on
 *   connectivity recovery without ever showing a fake "Registered" status offline.
 */

import { httpsCallable } from 'firebase/functions';
import { auth, functions } from '../firebase/config';
import { isAndroidNativeWebView } from './androidBridge';
import { getPermissionSnapshot } from './permissionManager';
import { emitUnifiedNotification, resolveNotificationOwnerUid } from './unifiedNotifications';
import { InstallationNoticeSnapshot, NotificationTargetModule, UnifiedNotificationType } from '../types';

const INSTALL_ID_KEY = 'gaule_installation_id_v1';
const INSTALL_STATE_KEY = 'gaule_installation_state_v1';
const PENDING_ACKS_KEY = 'gaule_pending_notice_acks_v1';
const INSTALLATION_STATE_EVENT = 'gaule-installation-state-changed';

export type ConfirmedServerRegistrationStatus = 'pending' | 'registered' | 'error';

export interface LocalInstallationState {
  installationId: string;
  registeredAtServerMs: number | null;
  lastConfirmedSyncAtMs: number | null;
  confirmedServerStatus: ConfirmedServerRegistrationStatus;
  uid: string | null;
  userType: 'guest' | 'google';
  lastSyncError: string | null;
  pendingRegistration: PendingInstallationRegistration | null;
}

export interface PendingInstallationRegistration {
  installationId: string;
  uid: string | null;
  userType: 'guest' | 'google';
  appVersion: string;
  platform: 'android' | 'web';
  fcmToken: string | null;
  notificationPermissionStatus: 'granted' | 'denied' | 'unknown';
  queuedAt: number;
}

interface PendingNoticeAck {
  installationId: string;
  announcementId: string;
  action: 'delivered' | 'read';
  queuedAt: number;
}

const memStorage = new Map<string, string>();
let inFlightSync: Promise<LocalInstallationState> | null = null;
let lastSyncTimestamp = 0;

function readKey(key: string): string | null {
  try {
    if (typeof localStorage !== 'undefined') return localStorage.getItem(key);
  } catch {}
  return memStorage.get(key) ?? null;
}

function writeKey(key: string, val: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, val);
  } catch {}
  memStorage.set(key, val);
}

function generateCryptoUuidV4(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }
  } catch {}
  // Should never reach here on modern WebView/Node/browsers, kept only as deterministic fallback
  const s = () => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  return `${s()}${s()}-${s()}-4${s().slice(1)}-8${s().slice(1)}-${s()}${s()}${s()}`;
}

export function getOrCreateInstallationId(): string {
  if (typeof window !== 'undefined' && isAndroidNativeWebView()) {
    try {
      const nativeBridge = (window as any).AndroidInstallations;
      const nativeId = String(nativeBridge?.getOrCreateInstallationId?.() || '').trim();
      if (nativeId.length >= 16) {
        writeKey(INSTALL_ID_KEY, nativeId);
        return nativeId;
      }
    } catch {}
  }

  const existing = String(readKey(INSTALL_ID_KEY) || '').trim();
  if (existing.length >= 16) return existing;

  const created = generateCryptoUuidV4();
  writeKey(INSTALL_ID_KEY, created);
  return created;
}

export function getLocalInstallationState(): LocalInstallationState {
  const id = getOrCreateInstallationId();
  let parsed: Partial<LocalInstallationState> = {};
  try {
    const raw = readKey(INSTALL_STATE_KEY);
    if (raw) parsed = JSON.parse(raw);
  } catch {}

  let nativeState: Record<string, any> | null = null;
  if (typeof window !== 'undefined' && isAndroidNativeWebView()) {
    try {
      const rawNative = (window as any).AndroidInstallations?.getInstallationStateJson?.();
      if (rawNative) nativeState = JSON.parse(rawNative);
    } catch {}
  }

  const registeredAtServerMs =
    (nativeState?.registeredAtServerMs && nativeState.registeredAtServerMs > 0
      ? Number(nativeState.registeredAtServerMs)
      : null) ??
    (typeof parsed.registeredAtServerMs === 'number' && parsed.registeredAtServerMs > 0
      ? parsed.registeredAtServerMs
      : null);

  const confirmedStatusRaw = String(
    nativeState?.confirmedServerStatus || parsed.confirmedServerStatus || 'pending'
  );
  const confirmedServerStatus: ConfirmedServerRegistrationStatus =
    confirmedStatusRaw === 'registered' && registeredAtServerMs
      ? 'registered'
      : confirmedStatusRaw === 'error'
      ? 'error'
      : 'pending';

  return {
    installationId: id,
    registeredAtServerMs,
    lastConfirmedSyncAtMs:
      (nativeState?.lastConfirmedSyncAtMs && nativeState.lastConfirmedSyncAtMs > 0
        ? Number(nativeState.lastConfirmedSyncAtMs)
        : null) ??
      (typeof parsed.lastConfirmedSyncAtMs === 'number' ? parsed.lastConfirmedSyncAtMs : null),
    confirmedServerStatus,
    uid: parsed.uid ?? (nativeState?.uid ? String(nativeState.uid) : null),
    userType: parsed.userType === 'google' || nativeState?.userType === 'google' ? 'google' : 'guest',
    lastSyncError: parsed.lastSyncError ?? (nativeState?.lastSyncError || null),
    pendingRegistration: parsed.pendingRegistration ?? null,
  };
}

function saveLocalInstallationState(next: LocalInstallationState): void {
  writeKey(INSTALL_STATE_KEY, JSON.stringify(next));
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(INSTALLATION_STATE_EVENT, { detail: next }));
  }
}

export function subscribeInstallationState(cb: (state: LocalInstallationState) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = () => cb(getLocalInstallationState());
  window.addEventListener(INSTALLATION_STATE_EVENT, handler);
  return () => window.removeEventListener(INSTALLATION_STATE_EVENT, handler);
}

function resolveNotificationPermissionStatus(): 'granted' | 'denied' | 'unknown' {
  try {
    if (isAndroidNativeWebView()) {
      const snap = getPermissionSnapshot();
      const notif = snap.items.find((i) => i.id === 'notifications')?.status;
      if (notif === 'Permission Granted') return 'granted';
      if (notif === 'Permission Denied' || notif === 'Permanently Denied / Settings Required') {
        return 'denied';
      }
      return 'unknown';
    }
    if (typeof Notification !== 'undefined') {
      if (Notification.permission === 'granted') return 'granted';
      if (Notification.permission === 'denied') return 'denied';
    }
  } catch {}
  return 'unknown';
}

function resolveAppVersion(): string {
  try {
    if (typeof window !== 'undefined' && isAndroidNativeWebView()) {
      const ver = String((window as any).AndroidApp?.getAppVersion?.() || '').trim();
      if (ver) return ver;
    }
  } catch {}
  return '2.4.0';
}

function resolveCurrentFcmToken(explicitToken?: string | null): string | null {
  if (explicitToken && explicitToken.trim().length >= 16) return explicitToken.trim();
  try {
    if (typeof window !== 'undefined' && isAndroidNativeWebView()) {
      const tok = String((window as any).AndroidNotifications?.getFcmToken?.() || '').trim();
      if (tok.length >= 16) return tok;
    }
  } catch {}
  return null;
}

async function getOptionalAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    const user = auth?.currentUser;
    if (user && !user.isAnonymous) {
      const idToken = await user.getIdToken();
      if (idToken) {
        headers.Authorization = `Bearer ${idToken}`;
      }
    }
  } catch {}
  return headers;
}

async function sendRegistrationToBackend(payload: PendingInstallationRegistration): Promise<{
  registeredAt: number;
  uid: string | null;
  userType: 'guest' | 'google';
} | null> {
  // Primary path: Express REST API
  let shouldFallbackToFunctions = true;
  let expressErrorMsg = '';
  try {
    const headers = await getOptionalAuthHeaders();
    const res = await fetch('/api/v1/installations/register', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const isJson = (res.headers.get('content-type') || '').includes('application/json');
    if (res.ok && isJson) {
      const data = await res.json();
      if (data?.success && data?.installation?.registeredAt) {
        return {
          registeredAt: Number(data.installation.registeredAt),
          uid: data.installation.uid ?? null,
          userType: data.installation.userType === 'google' ? 'google' : 'guest',
        };
      }
    } else if (isJson && res.status !== 404) {
      const errBody = await res.json().catch(() => null);
      expressErrorMsg = String(errBody?.error || `Backend status ${res.status}`);
      shouldFallbackToFunctions = false;
    }
  } catch {
    // Express host unavailable (e.g. Android asset WebView); fall back to Cloud Functions
  }

  if (!shouldFallbackToFunctions) {
    throw new Error(expressErrorMsg || 'Registration backend unavailable');
  }

  // Secondary path: Firebase Cloud Function v2
  try {
    const fn = httpsCallable(functions, 'registerInstallation');
    const result = await fn(payload);
    const data = result.data as any;
    if (data?.ok && data?.installation?.registeredAt) {
      return {
        registeredAt: Number(data.installation.registeredAt),
        uid: data.installation.uid ?? null,
        userType: data.installation.userType === 'google' ? 'google' : 'guest',
      };
    }
  } catch (err: any) {
    throw new Error(err?.message || 'Cloud registration failed');
  }

  return null;
}

export async function registerOrSyncInstallation(options?: {
  uid?: string | null;
  isGuest?: boolean;
  fcmToken?: string | null;
  appVersion?: string;
  force?: boolean;
}): Promise<LocalInstallationState> {
  const installationId = getOrCreateInstallationId();
  const prev = getLocalInstallationState();
  const activeFirebaseUser =
    auth?.currentUser && !auth.currentUser.isAnonymous ? auth.currentUser : null;

  const resolvedUid =
    options?.uid && !options.uid.startsWith('guest_') && activeFirebaseUser?.uid === options.uid
      ? options.uid
      : activeFirebaseUser?.uid ?? null;

  const userType: 'guest' | 'google' = resolvedUid ? 'google' : 'guest';
  const payload: PendingInstallationRegistration = {
    installationId,
    uid: resolvedUid,
    userType,
    appVersion: options?.appVersion || resolveAppVersion(),
    platform: isAndroidNativeWebView() ? 'android' : 'web',
    fcmToken: resolveCurrentFcmToken(options?.fcmToken),
    notificationPermissionStatus: resolveNotificationPermissionStatus(),
    queuedAt: Date.now(),
  };

  // Throttle repeated identical heartbeats within 15s unless forced or auth/token changed
  const authOrTokenChanged =
    prev.uid !== payload.uid ||
    prev.userType !== payload.userType ||
    Boolean(payload.fcmToken && !prev.lastConfirmedSyncAtMs);
  if (
    !options?.force &&
    !authOrTokenChanged &&
    prev.confirmedServerStatus === 'registered' &&
    Date.now() - lastSyncTimestamp < 15_000
  ) {
    return prev;
  }

  if (inFlightSync && !options?.force) {
    return inFlightSync;
  }

  const run = (async (): Promise<LocalInstallationState> => {
    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (isOffline) {
      const queuedState: LocalInstallationState = {
        ...prev,
        installationId,
        uid: payload.uid,
        userType: payload.userType,
        confirmedServerStatus: prev.registeredAtServerMs ? 'registered' : 'pending',
        lastSyncError: null,
        pendingRegistration: payload,
      };
      if (typeof window !== 'undefined' && isAndroidNativeWebView()) {
        try {
          (window as any).AndroidInstallations?.savePendingRegistrationJson?.(JSON.stringify(payload));
        } catch {}
      }
      saveLocalInstallationState(queuedState);
      return queuedState;
    }

    try {
      const serverConfirm = await sendRegistrationToBackend(payload);
      if (serverConfirm && serverConfirm.registeredAt > 0) {
        lastSyncTimestamp = Date.now();
        // Preserve original server registration timestamp if already recorded locally
        const authoritativeRegisteredAt =
          prev.registeredAtServerMs && prev.registeredAtServerMs > 0
            ? Math.min(prev.registeredAtServerMs, serverConfirm.registeredAt)
            : serverConfirm.registeredAt;

        const nextState: LocalInstallationState = {
          installationId,
          registeredAtServerMs: authoritativeRegisteredAt,
          lastConfirmedSyncAtMs: lastSyncTimestamp,
          confirmedServerStatus: 'registered',
          uid: serverConfirm.uid,
          userType: serverConfirm.userType,
          lastSyncError: null,
          pendingRegistration: null,
        };
        if (typeof window !== 'undefined' && isAndroidNativeWebView()) {
          try {
            (window as any).AndroidInstallations?.markServerRegistered?.(
              authoritativeRegisteredAt,
              lastSyncTimestamp,
              serverConfirm.uid || '',
              serverConfirm.userType
            );
          } catch {}
        }
        saveLocalInstallationState(nextState);
        return nextState;
      }
    } catch (err: any) {
      const errMsg = String(err?.message || 'Registration sync failed');
      const erroredState: LocalInstallationState = {
        ...prev,
        installationId,
        uid: payload.uid,
        userType: payload.userType,
        confirmedServerStatus: prev.registeredAtServerMs ? 'registered' : 'error',
        lastSyncError: errMsg,
        pendingRegistration: payload,
      };
      if (typeof window !== 'undefined' && isAndroidNativeWebView()) {
        try {
          (window as any).AndroidInstallations?.savePendingRegistrationJson?.(JSON.stringify(payload));
          (window as any).AndroidInstallations?.markRegistrationError?.(errMsg);
        } catch {}
      }
      saveLocalInstallationState(erroredState);
      return erroredState;
    }

    return prev;
  })();

  inFlightSync = run;
  try {
    return await run;
  } finally {
    if (inFlightSync === run) inFlightSync = null;
  }
}

export async function flushPendingInstallationRegistration(): Promise<void> {
  const state = getLocalInstallationState();
  if (state.pendingRegistration) {
    await registerOrSyncInstallation({
      uid: state.pendingRegistration.uid,
      isGuest: state.pendingRegistration.userType === 'guest',
      fcmToken: state.pendingRegistration.fcmToken,
      force: true,
    });
  }
  await flushPendingNoticeAcks();
}

function readPendingAcks(): PendingNoticeAck[] {
  try {
    const raw = readKey(PENDING_ACKS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writePendingAcks(list: PendingNoticeAck[]): void {
  writeKey(PENDING_ACKS_KEY, JSON.stringify(list.slice(-100)));
}

async function sendAckToBackend(
  installationId: string,
  announcementId: string,
  action: 'delivered' | 'read'
): Promise<boolean> {
  let shouldFallbackToFunctions = true;
  try {
    const res = await fetch(
      `/api/v1/installations/${encodeURIComponent(installationId)}/notices/${encodeURIComponent(announcementId)}/ack`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      }
    );
    const isJson = (res.headers.get('content-type') || '').includes('application/json');
    if (res.ok) return true;
    if (isJson && res.status !== 404) shouldFallbackToFunctions = false;
  } catch {}

  if (!shouldFallbackToFunctions) return false;

  try {
    const fn = httpsCallable(functions, 'ackNoticeDelivery');
    const resp = await fn({ installationId, announcementId, action });
    return Boolean((resp.data as any)?.ok);
  } catch {
    return false;
  }
}

export async function acknowledgeNoticeDelivery(
  announcementId: string,
  action: 'delivered' | 'read'
): Promise<void> {
  if (!announcementId) return;
  const installationId = getOrCreateInstallationId();
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

  if (!isOffline) {
    const ok = await sendAckToBackend(installationId, announcementId, action);
    if (ok) return;
  }

  const queue = readPendingAcks();
  const dup = queue.some(
    (q) =>
      q.installationId === installationId &&
      q.announcementId === announcementId &&
      q.action === action
  );
  if (!dup) {
    queue.push({ installationId, announcementId, action, queuedAt: Date.now() });
    writePendingAcks(queue);
  }
}

export async function flushPendingNoticeAcks(): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const queue = readPendingAcks();
  if (queue.length === 0) return;

  const remaining: PendingNoticeAck[] = [];
  for (const item of queue) {
    const ok = await sendAckToBackend(item.installationId, item.announcementId, item.action);
    if (!ok) remaining.push(item);
  }
  writePendingAcks(remaining);
}

export async function syncEligibleInstallationNotices(
  uidHint?: string | null
): Promise<InstallationNoticeSnapshot[]> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return [];
  }

  const state = getLocalInstallationState();
  if (!state.registeredAtServerMs || state.registeredAtServerMs <= 0) {
    return [];
  }

  const installationId = state.installationId;
  let notices: InstallationNoticeSnapshot[] = [];

  let shouldFallbackToFunctions = true;
  try {
    const headers = await getOptionalAuthHeaders();
    const res = await fetch(`/api/v1/installations/${encodeURIComponent(installationId)}/notices`, {
      method: 'GET',
      headers,
    });
    const isJson = (res.headers.get('content-type') || '').includes('application/json');
    if (res.ok && isJson) {
      shouldFallbackToFunctions = false;
      const data = await res.json();
      if (data?.success && Array.isArray(data.notices)) {
        notices = data.notices;
      }
    } else if (isJson && res.status !== 404) {
      shouldFallbackToFunctions = false;
    }
  } catch {}

  if (shouldFallbackToFunctions && notices.length === 0) {
    try {
      const fn = httpsCallable(functions, 'getEligibleInstallationNotices');
      const res = await fn({ installationId });
      const data = res.data as any;
      if (data?.ok && Array.isArray(data.notices)) {
        notices = data.notices;
      }
    } catch {}
  }

  if (notices.length === 0) return [];

  const nowMs = Date.now();
  const activeFirebaseUid =
    auth?.currentUser && !auth.currentUser.isAnonymous ? auth.currentUser.uid : null;
  const testUid =
    typeof globalThis !== 'undefined' && typeof (globalThis as any).__GHAULE_TEST_AUTH_UID__ === 'string'
      ? String((globalThis as any).__GHAULE_TEST_AUTH_UID__)
      : null;
  const effectiveGoogleUid =
    activeFirebaseUid ||
    (testUid && !testUid.startsWith('guest_') ? testUid : null) ||
    (!auth?.currentUser && uidHint && !uidHint.startsWith('guest_') ? uidHint : null);
  const targetOwnerUid = resolveNotificationOwnerUid(effectiveGoogleUid || uidHint);

  const eligibleOnly = notices.filter((n) => {
    const cutoff = Number(n.eligibleInstallationCutoff || n.publishedAt || 0);
    if (!(state.registeredAtServerMs! > 0 && cutoff > 0 && state.registeredAtServerMs! < cutoff)) {
      return false;
    }
    if (n.expiresAt && n.expiresAt > 0 && nowMs >= n.expiresAt) {
      return false;
    }
    if (n.userType === 'google' || n.boundUid) {
      return Boolean(effectiveGoogleUid && n.boundUid === effectiveGoogleUid);
    }
    return true;
  });

  for (const notice of eligibleOnly) {
    emitUnifiedNotification({
      notificationId: `ann_${notice.announcementId}`,
      ownerUid: targetOwnerUid,
      title: notice.title,
      message: notice.message,
      type: notice.type as UnifiedNotificationType,
      relatedModule: (notice.relatedModule as NotificationTargetModule) || 'notifications',
      relatedRecordId: notice.announcementId,
      createdAt: notice.publishedAt,
      expiryAt: notice.expiresAt ?? null,
      source: 'admin_broadcast',
      dedupKey: `ann_${notice.announcementId}`,
      skipCloudWrite: true,
    });

    if (notice.deliveryStatus === 'pending' || notice.deliveryStatus === 'fcm_accepted') {
      void acknowledgeNoticeDelivery(notice.announcementId, 'delivered');
    }
  }

  return eligibleOnly;
}
