/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — MULTI-DEVICE & 5-DEVICE LIMIT MANAGER (PART 2)
 *
 * Guarantees:
 * - One Google Account allows a maximum of 5 active registered phones/devices.
 * - Server-controlled registration via `registerUserDevice` Cloud Function.
 * - Never auto-revokes an existing device when a 6th phone connects; exposes conflict
 *   state so user explicitly selects & confirms an old device to revoke.
 * - Revoking a device never deletes cloud user data; revoked devices are blocked from sync.
 */

import { collection, getDocs } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions } from '../firebase/config';
import { DeviceLimitConflictState, DeviceRegistration } from './mdmTypes';
import { offlineRoomDb } from './offlineRoomDb';
import { securityAuditLogger } from './securityAuditLogger';
import { emitUnifiedNotification } from './unifiedNotifications';

export const MAX_ACTIVE_DEVICES_PER_ACCOUNT = 5;

const pendingConflictByUid = new Map<string, DeviceLimitConflictState | null>();
const conflictListeners = new Set<() => void>();

function notifyDeviceListeners() {
  conflictListeners.forEach((cb) => {
    try {
      cb();
    } catch {}
  });
}

export function subscribeDeviceChanges(cb: () => void): () => void {
  conflictListeners.add(cb);
  return () => conflictListeners.delete(cb);
}

export function getPendingDeviceLimitConflict(uid: string): DeviceLimitConflictState | null {
  return pendingConflictByUid.get(uid) || null;
}

export function clearPendingDeviceLimitConflict(uid: string): void {
  pendingConflictByUid.delete(uid);
  notifyDeviceListeners();
}

export interface DeviceRegisterTransport {
  registerUserDevice: (payload: {
    deviceId: string;
    platform: string;
    deviceLabel: string;
    deviceName: string;
    appVersion: string;
    replaceDeviceId?: string;
    confirmReplace?: boolean;
  }) => Promise<{
    ok: boolean;
    limitReached?: boolean;
    maxDevices?: number;
    deviceId?: string;
    authorized?: boolean;
    revokedDeviceId?: string | null;
    registeredAt?: number;
    activeDevices?: DeviceRegistration[];
    message?: string;
  }>;
  revokeUserDevice?: (payload: { deviceId: string }) => Promise<{
    ok: boolean;
    deviceId: string;
    revokedAt?: number;
    cloudDataPreserved?: boolean;
  }>;
  listUserDevices?: (uid: string) => Promise<DeviceRegistration[]>;
}

function getActiveTransport(): DeviceRegisterTransport | null {
  const testTransport = (globalThis as any).__GHAULE_TEST_DEVICE_TRANSPORT__ as
    | DeviceRegisterTransport
    | undefined;
  if (testTransport) return testTransport;

  if (!functions || !auth?.currentUser) return null;
  return {
    registerUserDevice: async (payload) => {
      const callable = httpsCallable<typeof payload, any>(functions, 'registerUserDevice');
      const res = await callable(payload);
      return res.data;
    },
    revokeUserDevice: async (payload) => {
      const callable = httpsCallable<typeof payload, any>(functions, 'revokeUserDevice');
      const res = await callable(payload);
      return res.data;
    },
    listUserDevices: async (uid: string) => {
      const snap = await getDocs(collection(db, 'users', uid, 'devices'));
      return snap.docs.map((d) => {
        const data = d.data() || {};
        return {
          deviceId: String(data.deviceId || d.id),
          ownerUid: String(data.ownerUid || uid),
          platform: (['web', 'pwa', 'android'].includes(String(data.platform)) ? data.platform : 'web') as
            | 'web'
            | 'pwa'
            | 'android',
          deviceLabel: String(data.deviceLabel || data.deviceName || 'Device'),
          deviceName: String(data.deviceName || data.deviceLabel || 'Device'),
          appVersion: String(data.appVersion || '2.0.0'),
          registeredAt: Number(data.registeredAt || Date.now()),
          lastActiveAt: Number(data.lastActiveAt || Date.now()),
          lastSuccessfulSyncAt: data.lastSuccessfulSyncAt ? Number(data.lastSuccessfulSyncAt) : null,
          authorized: data.authorized !== false,
          deviceStatus: (data.authorized === false || data.deviceStatus === 'revoked'
            ? 'revoked'
            : 'active') as 'active' | 'revoked',
          revokedAt: data.revokedAt ?? null,
          deletionGeneration: Number(data.deletionGeneration || 0),
        };
      });
    },
  };
}

export function deriveFriendlyDeviceName(fallbackLabel?: string): string {
  if (typeof navigator === 'undefined') return fallbackLabel || 'Registered Device';
  const ua = navigator.userAgent || '';
  if (/Android/i.test(ua)) {
    const modelMatch = ua.match(/Android\s[\d.]+;\s*([^;)]+)/i);
    if (modelMatch && modelMatch[1]) {
      return `Android (${modelMatch[1].trim().slice(0, 32)})`;
    }
    return 'Android Phone';
  }
  if (/iPhone|iPad/i.test(ua)) return 'iOS Device';
  if (/Windows/i.test(ua)) return 'Windows Browser';
  if (/Mac/i.test(ua)) return 'Mac Browser';
  if (/Linux/i.test(ua)) return 'Linux Browser';
  return fallbackLabel || 'Web Browser';
}

export function isCurrentDeviceRevoked(uid: string): boolean {
  if (!uid || uid.startsWith('guest_')) return false;
  const reg = offlineRoomDb.getOrCreateDeviceRegistration(uid);
  if (!reg) return false;
  return reg.authorized === false || reg.deviceStatus === 'revoked';
}

export async function refreshRegisteredDevices(uid: string): Promise<DeviceRegistration[]> {
  if (!uid || uid.startsWith('guest_')) return [];
  const localDevices = offlineRoomDb.getDeviceListForUid(uid);

  const isOffline =
    Boolean((globalThis as any).__GHAULE_OFFLINE_TEST__) ||
    (typeof navigator !== 'undefined' && navigator.onLine === false);
  if (isOffline) return localDevices;

  const transport = getActiveTransport();
  if (!transport?.listUserDevices) return localDevices;

  try {
    const remote = await transport.listUserDevices(uid);
    if (Array.isArray(remote) && remote.length > 0) {
      offlineRoomDb.saveDeviceListForUid(uid, remote);
      return remote;
    }
  } catch {
    // fallback to local list when network fails
  }
  return localDevices;
}

export async function registerCurrentDeviceWithServer(
  uid: string,
  options?: {
    deviceName?: string;
    replaceDeviceId?: string;
    confirmReplace?: boolean;
  }
): Promise<{
  ok: boolean;
  limitReached?: boolean;
  revoked?: boolean;
  conflict?: DeviceLimitConflictState | null;
  device?: DeviceRegistration | null;
  activeDevices?: DeviceRegistration[];
  error?: string;
}> {
  if (!uid || uid.startsWith('guest_')) {
    return { ok: false, error: 'Authenticated owner account required.' };
  }

  const localReg = offlineRoomDb.getOrCreateDeviceRegistration(uid);
  if (!localReg) {
    return { ok: false, error: 'Could not determine device registration.' };
  }

  const friendlyName =
    options?.deviceName || localReg.deviceName || deriveFriendlyDeviceName(localReg.deviceLabel);
  const currentDevice: DeviceRegistration = {
    ...localReg,
    deviceName: friendlyName,
    deviceLabel: friendlyName,
  };
  offlineRoomDb.saveCurrentDeviceRegistration(currentDevice);

  const isOffline =
    Boolean((globalThis as any).__GHAULE_OFFLINE_TEST__) ||
    (typeof navigator !== 'undefined' && navigator.onLine === false);
  if (isOffline) {
    const list = offlineRoomDb.getDeviceListForUid(uid);
    return {
      ok: !isCurrentDeviceRevoked(uid),
      revoked: isCurrentDeviceRevoked(uid),
      device: currentDevice,
      activeDevices: list.length > 0 ? list : [currentDevice],
    };
  }

  const transport = getActiveTransport();
  if (!transport) {
    const list = offlineRoomDb.getDeviceListForUid(uid);
    return {
      ok: true,
      device: currentDevice,
      activeDevices: list.length > 0 ? list : [currentDevice],
    };
  }

  try {
    const previousDeviceIds = new Set(
      offlineRoomDb.getDeviceListForUid(uid).map((d) => d.deviceId)
    );
    const res = await transport.registerUserDevice({
      deviceId: currentDevice.deviceId,
      platform: currentDevice.platform,
      deviceLabel: currentDevice.deviceLabel,
      deviceName: friendlyName,
      appVersion: currentDevice.appVersion,
      ...(options?.replaceDeviceId && options?.confirmReplace
        ? { replaceDeviceId: options.replaceDeviceId, confirmReplace: true }
        : {}),
    });

    if (res.limitReached && !res.ok) {
      const conflict: DeviceLimitConflictState = {
        ownerUid: uid,
        limitReached: true,
        maxDevices: res.maxDevices || MAX_ACTIVE_DEVICES_PER_ACCOUNT,
        activeDevices: Array.isArray(res.activeDevices) ? res.activeDevices : [],
        pendingDevice: currentDevice,
        message:
          res.message ||
          `Maximum ${MAX_ACTIVE_DEVICES_PER_ACCOUNT} active phones reached. Please choose one old device to revoke.`,
      };
      pendingConflictByUid.set(uid, conflict);
      if (conflict.activeDevices.length > 0) {
        offlineRoomDb.saveDeviceListForUid(uid, conflict.activeDevices);
      }
      emitUnifiedNotification({
        ownerUid: uid,
        title: 'Account Access Alert',
        message: conflict.message || 'Maximum active devices reached for this account.',
        type: 'account_access_alert',
        relatedModule: 'devices',
        dedupKey: `device_limit_${uid}`,
        dedupWindowMs: 300_000,
      });
      notifyDeviceListeners();
      return {
        ok: false,
        limitReached: true,
        conflict,
        activeDevices: conflict.activeDevices,
        error: conflict.message,
      };
    }

    pendingConflictByUid.delete(uid);
    const syncedAt = Date.now();
    const activeList = Array.isArray(res.activeDevices)
      ? res.activeDevices.map((d) => ({
          ...d,
          ownerUid: uid,
          authorized: d.authorized !== false,
          deviceStatus: (d.authorized === false ? 'revoked' : 'active') as 'active' | 'revoked',
        }))
      : [
          ...offlineRoomDb
            .getDeviceListForUid(uid)
            .filter((d) => d.deviceId !== currentDevice.deviceId && d.deviceId !== res.revokedDeviceId),
          {
            ...currentDevice,
            authorized: true,
            deviceStatus: 'active' as const,
            registeredAt: Number(res.registeredAt || currentDevice.registeredAt),
            lastActiveAt: syncedAt,
          },
        ];

    offlineRoomDb.saveDeviceListForUid(uid, activeList);
    if (!previousDeviceIds.has(currentDevice.deviceId)) {
      emitUnifiedNotification({
        ownerUid: uid,
        title: 'New Device Login',
        message: `${friendlyName || currentDevice.deviceLabel} registered with your account.`,
        type: 'new_device_login',
        relatedModule: 'devices',
        dedupKey: `new_device_${uid}_${currentDevice.deviceId}`,
        dedupWindowMs: 3_600_000,
        triggerOsPush: false,
      });
    }
    notifyDeviceListeners();

    return {
      ok: true,
      limitReached: false,
      device: activeList.find((d) => d.deviceId === currentDevice.deviceId) || currentDevice,
      activeDevices: activeList,
    };
  } catch (err: any) {
    const msg = String(err?.message || '').toLowerCase();
    if (msg.includes('revoked')) {
      const revokedReg: DeviceRegistration = {
        ...currentDevice,
        authorized: false,
        deviceStatus: 'revoked',
        revokedAt: Date.now(),
      };
      offlineRoomDb.saveCurrentDeviceRegistration(revokedReg);
      const list = offlineRoomDb.getDeviceListForUid(uid);
      offlineRoomDb.saveDeviceListForUid(
        uid,
        list.map((d) => (d.deviceId === revokedReg.deviceId ? revokedReg : d))
      );
      emitUnifiedNotification({
        ownerUid: uid,
        title: 'Account Access Alert',
        message: 'This device was revoked from your Google Account.',
        type: 'account_access_alert',
        relatedModule: 'devices',
        dedupKey: `device_revoked_${uid}_${currentDevice.deviceId}`,
        dedupWindowMs: 300_000,
      });
      notifyDeviceListeners();
      return {
        ok: false,
        revoked: true,
        device: revokedReg,
        error: 'This device was revoked from your Google Account.',
      };
    }
    return {
      ok: false,
      error: err?.message || 'Could not register device right now.',
    };
  }
}

export async function revokeRegisteredDevice(
  uid: string,
  targetDeviceId: string
): Promise<{ ok: boolean; cloudDataPreserved: boolean; error?: string }> {
  if (!uid || uid.startsWith('guest_') || !targetDeviceId) {
    return { ok: false, cloudDataPreserved: true, error: 'Valid device ID required.' };
  }

  const transport = getActiveTransport();
  if (transport?.revokeUserDevice) {
    await transport.revokeUserDevice({ deviceId: targetDeviceId });
  }

  const now = Date.now();
  const list = offlineRoomDb.getDeviceListForUid(uid);
  const updated = list.map((d) =>
    d.deviceId === targetDeviceId
      ? { ...d, authorized: false, deviceStatus: 'revoked' as const, revokedAt: now }
      : d
  );
  offlineRoomDb.saveDeviceListForUid(uid, updated);

  if (offlineRoomDb.getCurrentDeviceId() === targetDeviceId) {
    const cur = offlineRoomDb.getOrCreateDeviceRegistration(uid);
    if (cur) {
      offlineRoomDb.saveCurrentDeviceRegistration({
        ...cur,
        authorized: false,
        deviceStatus: 'revoked',
        revokedAt: now,
      });
    }
  }

  void securityAuditLogger.record(
    uid,
    'DEVICE_REVOKED',
    `Revoked device ${targetDeviceId}. All cloud records remain safe.`,
    'warning'
  );
  notifyDeviceListeners();

  return { ok: true, cloudDataPreserved: true };
}
