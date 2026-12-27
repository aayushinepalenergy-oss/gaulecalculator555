/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Real OS & Browser Permission Manager
 *
 * Strictly checks real Android / Web permission state without fake "Granted" values,
 * honors Android version differences (API 24-35+), uses Photo Picker & SAF where available,
 * omits unnecessary location/contacts/SMS/call-log permissions, and rechecks live state
 * whenever the user returns from System Settings.
 */

import { Language } from '../types';
import { pick5 } from './i18nHelper';

export type AppPermissionId =
  | 'notifications'
  | 'camera'
  | 'photos_videos'
  | 'files_documents'
  | 'bluetooth'
  | 'microphone'
  | 'exact_alarm'
  | 'location';

export type AppPermissionStatus =
  | 'Not Requested'
  | 'Permission Granted'
  | 'Permission Denied'
  | 'Permanently Denied / Settings Required'
  | 'Not Required'
  | 'Restricted by Android';

export type PermissionStatus = AppPermissionStatus;

export interface PermissionDescriptorItem {
  id: AppPermissionId;
  category: 'recommended' | 'optional' | 'not_required';
  status: AppPermissionStatus;
  canRequest: boolean;
  requiresSettings: boolean;
  usesSystemPickerOrSaf?: boolean;
  fallbackNote?: string;
  androidSdkNote?: string;
}

export interface PermissionStateEntry {
  id: AppPermissionId;
  name: string;
  explanation: string;
  settingsGuide: string;
  status: AppPermissionStatus;
  requiresSettingsForGrant: boolean;
  canRequest: boolean;
  fallbackNote?: string;
}

export interface PermissionSnapshot {
  isAndroidNative: boolean;
  androidSdkInt: number;
  vibrationAvailable: boolean;
  updatedAt: number;
  items: PermissionDescriptorItem[];
}

export interface WelcomePermissionOverview {
  camera: 'Granted' | 'Not Granted';
  microphone: 'Granted' | 'Not Granted';
  notifications: 'Enabled' | 'Disabled';
  vibration: 'Available' | 'Not Available';
  isAndroidNative: boolean;
}

export const WELCOME_RUNTIME_PERMISSION_IDS: AppPermissionId[] = [
  'camera',
  'microphone',
  'notifications',
];

export interface AndroidPermissionsBridge {
  getAllPermissionsStatusJson: () => string;
  requestPermission: (permissionId: string) => boolean;
  requestPermissionsBatchJson: (permissionIdsJson: string) => boolean;
  openAppSettings: () => boolean;
  openNotificationSettings?: () => boolean;
  openExactAlarmSettings?: () => boolean;
  isFirstLaunchCompleted?: () => boolean;
  setFirstLaunchCompleted?: (completed: boolean) => void;
}

const FIRST_LAUNCH_DONE_KEY = 'ghaule_first_launch_permissions_v1';
const WEB_PERM_REQUESTED_KEY = 'ghaule_web_perm_requested_v1';

const ALL_PERMISSION_IDS: AppPermissionId[] = [
  'notifications',
  'camera',
  'photos_videos',
  'files_documents',
  'bluetooth',
  'microphone',
  'exact_alarm',
  'location',
];

const listeners = new Set<(snap: PermissionSnapshot) => void>();
const flowCompletedListeners = new Set<(snap: PermissionSnapshot) => void>();
const webQueryCache: Partial<Record<AppPermissionId, AppPermissionStatus>> = {};
let initializedListeners = false;

function getAndroidBridge(): AndroidPermissionsBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as unknown as { AndroidPermissions?: AndroidPermissionsBridge }).AndroidPermissions;
  if (bridge && typeof bridge.getAllPermissionsStatusJson === 'function') {
    return bridge;
  }
  return null;
}

function getRequestedWebFlags(): Record<string, boolean> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(WEB_PERM_REQUESTED_KEY);
    return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

function markWebPermissionRequested(id: AppPermissionId): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const cur = getRequestedWebFlags();
    cur[id] = true;
    localStorage.setItem(WEB_PERM_REQUESTED_KEY, JSON.stringify(cur));
  } catch {
    // ignore storage errors
  }
}

function normalizeStatus(raw: unknown): AppPermissionStatus {
  const str = String(raw || '').trim();
  switch (str) {
    case 'Permission Granted':
    case 'GRANTED':
      return 'Permission Granted';
    case 'Permission Denied':
    case 'DENIED':
      return 'Permission Denied';
    case 'Permanently Denied / Settings Required':
    case 'PERMANENTLY_DENIED':
      return 'Permanently Denied / Settings Required';
    case 'Not Required':
    case 'NOT_REQUIRED':
      return 'Not Required';
    case 'Restricted by Android':
    case 'RESTRICTED':
      return 'Restricted by Android';
    case 'Not Requested':
    case 'NOT_REQUESTED':
    default:
      return 'Not Requested';
  }
}

function buildWebPermissionSnapshot(): PermissionSnapshot {
  const now = Date.now();
  const hasNotifApi = typeof window !== 'undefined' && 'Notification' in window;
  const hasMediaDevices =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function');
  const requestedFlags = getRequestedWebFlags();

  const notifStatus: AppPermissionStatus = !hasNotifApi
    ? 'Not Required'
    : Notification.permission === 'granted'
      ? 'Permission Granted'
      : Notification.permission === 'denied'
        ? 'Permanently Denied / Settings Required'
        : requestedFlags.notifications
          ? 'Permission Denied'
          : 'Not Requested';

  const camStatus: AppPermissionStatus = !hasMediaDevices
    ? 'Not Required'
    : webQueryCache.camera || (requestedFlags.camera ? 'Permission Denied' : 'Not Requested');

  const micStatus: AppPermissionStatus = !hasMediaDevices
    ? 'Not Required'
    : webQueryCache.microphone || (requestedFlags.microphone ? 'Permission Denied' : 'Not Requested');

  const hasWebBluetooth = typeof navigator !== 'undefined' && 'bluetooth' in navigator;

  const items: PermissionDescriptorItem[] = [
    {
      id: 'notifications',
      category: 'recommended',
      status: notifStatus,
      canRequest: notifStatus === 'Not Requested' || notifStatus === 'Permission Denied',
      requiresSettings: notifStatus === 'Permanently Denied / Settings Required',
    },
    {
      id: 'camera',
      category: 'optional',
      status: camStatus,
      canRequest: camStatus === 'Not Requested' || camStatus === 'Permission Denied',
      requiresSettings: camStatus === 'Permanently Denied / Settings Required',
    },
    {
      id: 'photos_videos',
      category: 'optional',
      status: 'Not Required',
      canRequest: false,
      requiresSettings: false,
      usesSystemPickerOrSaf: true,
    },
    {
      id: 'files_documents',
      category: 'optional',
      status: 'Not Required',
      canRequest: false,
      requiresSettings: false,
      usesSystemPickerOrSaf: true,
    },
    {
      id: 'bluetooth',
      category: 'optional',
      status: hasWebBluetooth ? (webQueryCache.bluetooth || 'Not Requested') : 'Not Required',
      canRequest: false,
      requiresSettings: false,
      fallbackNote: 'Uses browser Bluetooth pairing dialog when connecting a thermal printer.',
    },
    {
      id: 'microphone',
      category: 'optional',
      status: micStatus,
      canRequest: micStatus === 'Not Requested' || micStatus === 'Permission Denied',
      requiresSettings: micStatus === 'Permanently Denied / Settings Required',
    },
    {
      id: 'exact_alarm',
      category: 'optional',
      status: 'Not Required',
      canRequest: false,
      requiresSettings: false,
      fallbackNote: 'Web reminders check schedule automatically while active or via Service Worker.',
    },
    {
      id: 'location',
      category: 'not_required',
      status: 'Not Required',
      canRequest: false,
      requiresSettings: false,
    },
  ];

  const vibrationAvailable =
    typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';

  return {
    isAndroidNative: false,
    androidSdkInt: 0,
    vibrationAvailable,
    updatedAt: now,
    items,
  };
}

function parseAndroidBridgeSnapshot(rawJson: string): PermissionSnapshot | null {
  try {
    const parsed = JSON.parse(rawJson) as {
      sdkInt?: number;
      vibration?: {
        available?: boolean;
        hasHardware?: boolean;
      };
      permissions?: Record<
        string,
        {
          status?: string;
          canRequest?: boolean;
          requiresSettings?: boolean;
          usesSystemPickerOrSaf?: boolean;
          fallbackNote?: string;
          sdkNote?: string;
        }
      >;
    };
    if (!parsed || typeof parsed !== 'object' || !parsed.permissions) return null;
    const sdkInt = Number(parsed.sdkInt || 0);
    const items: PermissionDescriptorItem[] = ALL_PERMISSION_IDS.map((id) => {
      if (id === 'location') {
        return {
          id: 'location',
          category: 'not_required',
          status: 'Not Required',
          canRequest: false,
          requiresSettings: false,
        };
      }
      const entry = parsed.permissions?.[id];
      const status = normalizeStatus(entry?.status);
      return {
        id,
        category: id === 'notifications' ? 'recommended' : 'optional',
        status,
        canRequest:
          typeof entry?.canRequest === 'boolean'
            ? entry.canRequest
            : status === 'Not Requested' || status === 'Permission Denied',
        requiresSettings:
          typeof entry?.requiresSettings === 'boolean'
            ? entry.requiresSettings
            : status === 'Permanently Denied / Settings Required',
        usesSystemPickerOrSaf: Boolean(entry?.usesSystemPickerOrSaf),
        fallbackNote: entry?.fallbackNote,
        androidSdkNote: entry?.sdkNote,
      };
    });
    const vibrationAvailable =
      parsed.vibration && typeof parsed.vibration.available === 'boolean'
        ? parsed.vibration.available
        : typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
    return {
      isAndroidNative: true,
      androidSdkInt: sdkInt,
      vibrationAvailable,
      updatedAt: Date.now(),
      items,
    };
  } catch {
    return null;
  }
}

export function getPermissionSnapshot(): PermissionSnapshot {
  const bridge = getAndroidBridge();
  if (bridge) {
    try {
      const json = bridge.getAllPermissionsStatusJson();
      const parsed = parseAndroidBridgeSnapshot(json);
      if (parsed) return parsed;
    } catch {
      // Fallback below if bridge call fails
    }
  }
  return buildWebPermissionSnapshot();
}

export async function refreshPermissionSnapshot(): Promise<PermissionSnapshot> {
  const bridge = getAndroidBridge();
  if (!bridge && typeof navigator !== 'undefined' && navigator.permissions?.query) {
    const queryOne = async (name: 'camera' | 'microphone', permId: AppPermissionId) => {
      try {
        const statusObj = await navigator.permissions.query({ name: name as PermissionName });
        const requestedFlags = getRequestedWebFlags();
        if (statusObj.state === 'granted') {
          webQueryCache[permId] = 'Permission Granted';
        } else if (statusObj.state === 'denied') {
          webQueryCache[permId] = 'Permanently Denied / Settings Required';
        } else {
          webQueryCache[permId] = requestedFlags[permId] ? 'Permission Denied' : 'Not Requested';
        }
      } catch {
        // Browsers like Safari/older WebView don't expose camera/microphone in permissions.query
      }
    };
    await Promise.all([queryOne('camera', 'camera'), queryOne('microphone', 'microphone')]);
  }
  const snap = getPermissionSnapshot();
  notifyListeners(snap);
  return snap;
}

function notifyListeners(snap: PermissionSnapshot): void {
  listeners.forEach((cb) => {
    try {
      cb(snap);
    } catch {
      // ignore subscriber failure
    }
  });
}

export function ensurePermissionLifecycleListeners(): void {
  if (initializedListeners || typeof window === 'undefined') return;
  initializedListeners = true;

  const w = window as unknown as {
    onAndroidPermissionsUpdated?: (payload?: unknown) => void;
    onAndroidPermissionFlowCompleted?: (payload?: unknown) => void;
    onAndroidCameraPermissionChanged?: () => void;
  };

  w.onAndroidPermissionsUpdated = () => {
    void refreshPermissionSnapshot();
  };

  w.onAndroidPermissionFlowCompleted = () => {
    void refreshPermissionSnapshot().then((snap) => {
      flowCompletedListeners.forEach((cb) => {
        try {
          cb(snap);
        } catch {
          // ignore flow subscriber failure
        }
      });
    });
  };

  const prevCam = w.onAndroidCameraPermissionChanged;
  w.onAndroidCameraPermissionChanged = () => {
    if (typeof prevCam === 'function') prevCam();
    void refreshPermissionSnapshot();
  };

  window.addEventListener('focus', () => {
    void refreshPermissionSnapshot();
  });

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        void refreshPermissionSnapshot();
      }
    });
  }
}

export function subscribePermissionChanges(cb: (snap: PermissionSnapshot) => void): () => void {
  ensurePermissionLifecycleListeners();
  listeners.add(cb);
  void refreshPermissionSnapshot();
  return () => {
    listeners.delete(cb);
  };
}

export function isFirstLaunchPermissionsCompleted(): boolean {
  try {
    const bridge = getAndroidBridge();
    if (bridge && typeof bridge.isFirstLaunchCompleted === 'function') {
      if (bridge.isFirstLaunchCompleted()) return true;
    }
  } catch {
    // ignore native bridge read error
  }
  if (typeof localStorage === 'undefined') return true;
  try {
    return localStorage.getItem(FIRST_LAUNCH_DONE_KEY) === '1';
  } catch {
    return false;
  }
}

export function markFirstLaunchPermissionsCompleted(): void {
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(FIRST_LAUNCH_DONE_KEY, '1');
    } catch {
      // ignore storage errors
    }
  }
  try {
    const bridge = getAndroidBridge();
    if (bridge && typeof bridge.setFirstLaunchCompleted === 'function') {
      bridge.setFirstLaunchCompleted(true);
    }
  } catch {
    // ignore native bridge write error
  }
}

export async function requestSinglePermission(id: AppPermissionId): Promise<PermissionSnapshot> {
  if (id === 'location') {
    return getPermissionSnapshot();
  }

  const current = getPermissionSnapshot().items.find((item) => item.id === id);
  if (current?.status === 'Permission Granted' || current?.status === 'Not Required') {
    // Do not repeatedly request already granted or unnecessary permissions
    return getPermissionSnapshot();
  }

  const bridge = getAndroidBridge();
  if (bridge) {
    if (current?.requiresSettings) {
      if (id === 'exact_alarm' && typeof bridge.openExactAlarmSettings === 'function') {
        bridge.openExactAlarmSettings();
      } else if (id === 'notifications' && typeof bridge.openNotificationSettings === 'function') {
        bridge.openNotificationSettings();
      } else {
        bridge.openAppSettings();
      }
      return getPermissionSnapshot();
    }
    try {
      bridge.requestPermission(id);
    } catch {
      // fallback recheck
    }
    return refreshPermissionSnapshot();
  }

  // Web / PWA real API prompts
  if (id === 'notifications' && typeof window !== 'undefined' && 'Notification' in window) {
    markWebPermissionRequested('notifications');
    try {
      await Notification.requestPermission();
    } catch {
      // ignore
    }
    return refreshPermissionSnapshot();
  }

  if ((id === 'camera' || id === 'microphone') && typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
    markWebPermissionRequested(id);
    try {
      const constraints = id === 'camera' ? { video: true } : { audio: true };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      stream.getTracks().forEach((track) => track.stop());
      webQueryCache[id] = 'Permission Granted';
    } catch (err: any) {
      const errName = String(err?.name || '');
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        webQueryCache[id] = 'Permanently Denied / Settings Required';
      } else {
        webQueryCache[id] = 'Permission Denied';
      }
    }
    return refreshPermissionSnapshot();
  }

  return refreshPermissionSnapshot();
}

export async function requestAllPendingPermissions(ids?: AppPermissionId[]): Promise<PermissionSnapshot> {
  const snap = getPermissionSnapshot();
  const allowedFilter = ids && ids.length > 0 ? new Set(ids) : null;
  const targetIds = snap.items
    .filter(
      (item) =>
        (!allowedFilter || allowedFilter.has(item.id)) &&
        item.id !== 'location' &&
        item.canRequest &&
        item.status !== 'Permission Granted' &&
        item.status !== 'Not Required' &&
        item.status !== 'Permanently Denied / Settings Required' &&
        item.status !== 'Restricted by Android'
    )
    .map((item) => item.id);

  if (targetIds.length === 0) {
    return snap;
  }

  const bridge = getAndroidBridge();
  if (bridge) {
    try {
      // Exact alarm uses special system settings screen on Android 12+; handle runtime permissions in batch first
      const runtimeIds = targetIds.filter((id) => id !== 'exact_alarm');
      if (runtimeIds.length > 0) {
        bridge.requestPermissionsBatchJson(JSON.stringify(runtimeIds));
      } else if (targetIds.includes('exact_alarm')) {
        bridge.requestPermission('exact_alarm');
      }
    } catch {
      // ignore
    }
    return refreshPermissionSnapshot();
  }

  for (const id of targetIds) {
    await requestSinglePermission(id);
  }
  return refreshPermissionSnapshot();
}

export function subscribePermissionFlowCompleted(
  cb: (snap: PermissionSnapshot) => void
): () => void {
  ensurePermissionLifecycleListeners();
  flowCompletedListeners.add(cb);
  return () => {
    flowCompletedListeners.delete(cb);
  };
}

export async function runWelcomePermissionFlow(): Promise<PermissionSnapshot> {
  const initialSnap = await refreshPermissionSnapshot();
  const pendingIds = WELCOME_RUNTIME_PERMISSION_IDS.filter((id) => {
    const item = initialSnap.items.find((entry) => entry.id === id);
    return (
      item &&
      item.status !== 'Permission Granted' &&
      item.status !== 'Not Required' &&
      item.status !== 'Permanently Denied / Settings Required' &&
      item.status !== 'Restricted by Android' &&
      item.canRequest
    );
  });

  if (pendingIds.length === 0) {
    return initialSnap;
  }

  const bridge = getAndroidBridge();
  if (bridge) {
    return await new Promise<PermissionSnapshot>((resolve) => {
      let settled = false;
      let timerId: ReturnType<typeof setTimeout> | null = null;
      const finish = (snap: PermissionSnapshot) => {
        if (settled) return;
        settled = true;
        if (timerId !== null) clearTimeout(timerId);
        unsub();
        resolve(snap);
      };

      const unsub = subscribePermissionFlowCompleted((snap) => {
        finish(snap);
      });

      let launched = false;
      try {
        launched = bridge.requestPermissionsBatchJson(JSON.stringify(pendingIds));
      } catch {
        launched = false;
      }

      if (!launched) {
        void refreshPermissionSnapshot().then(finish);
        return;
      }

      // Safety timeout if OS dialog event was interrupted or mocked in non-interactive tests
      timerId = setTimeout(() => {
        void refreshPermissionSnapshot().then(finish);
      }, 15000);
    });
  }

  return requestAllPendingPermissions(pendingIds);
}

export function openPermissionSystemSettings(id?: AppPermissionId): boolean {
  const bridge = getAndroidBridge();
  if (bridge) {
    try {
      if (id === 'exact_alarm' && typeof bridge.openExactAlarmSettings === 'function') {
        return bridge.openExactAlarmSettings();
      }
      if (id === 'notifications' && typeof bridge.openNotificationSettings === 'function') {
        return bridge.openNotificationSettings();
      }
      return bridge.openAppSettings();
    } catch {
      return false;
    }
  }
  return false;
}

export function getPermissionCopy(id: AppPermissionId, language: Language): {
  title: string;
  description: string;
  settingsGuide: string;
} {
  const p = (en: string, hi: string, bho: string, mai: string, ne: string) =>
    pick5(language, { en, hi, bho, mai, ne }, 'permissionManager');

  switch (id) {
    case 'notifications':
      return {
        title: p('Notifications', 'सूचनाएं', 'सूचना', 'सूचना', 'सूचनाहरू'),
        description: p(
          'Receive hisab, payment & invoice reminders, support replies, daily summary, and important updates.',
          'हिसाब, भुगतान और बिल रिमाइंडर, सपोर्ट उत्तर, दैनिक सारांश और महत्वपूर्ण अपडेट प्राप्त करें।',
          'हिसाब, भुगतान आ बिल रिमाइंडर, सपोर्ट जवाब आ जरूरी अपडेट पावे खातिर।',
          'हिसाब, भुगतान आ बिल रिमाइंडर, सपोर्ट उत्तर आ जरूरी अपडेट पाबय लेल।',
          'हिसाब, भुक्तानी र बिल रिमाइन्डर, सपोर्ट जवाफ, दैनिक सारांश र महत्वपूर्ण अपडेट पाउन।'
        ),
        settingsGuide: p(
          'Open Android Settings > Apps > GAULE Calculator > Notifications and turn Allow notifications ON.',
          'Android Settings > Apps > GAULE Calculator > Notifications में जाकर सूचनाएं चालू करें।',
          'Android Settings > Apps > GAULE Calculator > Notifications में जाके सूचना चालू करीं।',
          'Android Settings > Apps > GAULE Calculator > Notifications मे जा कए सूचना चालू करू।',
          'Android Settings > Apps > GAULE Calculator > Notifications मा गएर सूचनाहरू अन गर्नुहोस्।'
        ),
      };
    case 'camera':
      return {
        title: p('Camera', 'कैमरा', 'कैमरा', 'कैमरा', 'क्यामेरा'),
        description: p(
          'Scan QR codes and capture clear documents or receipts using the built-in scanner.',
          'क्यूआर कोड स्कैन करने और बिल या दस्तावेज़ की साफ फ़ोटो स्कैन करने के लिए।',
          'QR कोड स्कैन करे आ रसीद भा कागजात के साफ फ़ोटो खींचे खातिर।',
          'QR कोड स्कैन करय आ रसीद वा कागजात के साफ फोटो खिंचय लेल।',
          'QR कोड स्क्यान गर्न र बिल वा कागजातको स्पष्ट फोटो स्क्यान गर्न।'
        ),
        settingsGuide: p(
          'Open Android Settings > Apps > GAULE Calculator > Permissions > Camera and choose Allow.',
          'Android Settings > Apps > GAULE Calculator > Permissions > Camera में जाकर अनुमति दें।',
          'Android Settings > Apps > GAULE Calculator > Permissions > Camera में जाके अनुमति दीं।',
          'Android Settings > Apps > GAULE Calculator > Permissions > Camera मे जा कए अनुमति दिअ।',
          'Android Settings > Apps > GAULE Calculator > Permissions > Camera मा गएर अनुमति दिनुहोस्।'
        ),
      };
    case 'photos_videos':
      return {
        title: p('Photos and Videos', 'फ़ोटो और वीडियो', 'फ़ोटो आ वीडियो', 'फोटो आ वीडियो', 'फोटो र भिडियो'),
        description: p(
          'Select profile pictures and attach images to invoices or support messages via Android Photo Picker.',
          'प्रोफ़ाइल फ़ोटो चुनने और बिल या सहायता संदेश में चित्र जोड़ने के लिए (Android Photo Picker द्वारा)।',
          'प्रोफ़ाइल फ़ोटो चुने आ बिल भा सहायता में चित्र जोड़े खातिर।',
          'प्रोफाइल फोटो चुनय आ बिल वा सहायता मे चित्र जोड़य लेल।',
          'प्रोफाइल फोटो छान्न र बिल वा सहयोग सन्देशमा तस्वीर जोड्न (Android Photo Picker मार्फत)।'
        ),
        settingsGuide: p(
          'Open Android Settings > Apps > GAULE Calculator > Permissions > Photos and videos and allow access.',
          'Android Settings > Apps > GAULE Calculator > Permissions > Photos में जाकर अनुमति दें।',
          'Android Settings > Apps > GAULE Calculator > Permissions > Photos में जाके अनुमति दीं।',
          'Android Settings > Apps > GAULE Calculator > Permissions > Photos मे जा कए अनुमति दिअ।',
          'Android Settings > Apps > GAULE Calculator > Permissions > Photos मा गएर अनुमति दिनुहोस्।'
        ),
      };
    case 'files_documents':
      return {
        title: p('Files and Documents', 'फ़ाइलें और दस्तावेज़', 'फ़ाइल आ दस्तावेज़', 'फाइल आ दस्तावेज', 'फाइल र कागजात'),
        description: p(
          'Import and export PDF bills, Excel/CSV spreadsheets, and backups safely via Android File Picker.',
          'Android फ़ाइल पिकर से PDF बिल, Excel/CSV और बैकअप सुरक्षित रूप से आयात और निर्यात करने के लिए।',
          'PDF बिल, Excel/CSV आ बैकअप सुरक्षित आयात आ निर्यात करे खातिर।',
          'PDF बिल, Excel/CSV आ बैकअप सुरक्षित आयात आ निर्यात करय लेल।',
          'Android फाइल पिकर मार्फत PDF बिल, Excel/CSV र ब्याकअप सुरक्षित रूपमा आयात/निर्यात गर्न।'
        ),
        settingsGuide: p(
          'Open Android Settings > Apps > GAULE Calculator > Permissions > Files and allow access if needed on older Android.',
          'पुराने Android पर Settings > Apps > GAULE Calculator > Permissions > Storage में अनुमति दें।',
          'पुरान Android पर Settings > Apps > GAULE Calculator > Permissions > Storage में अनुमति दीं।',
          'पुरान Android पर Settings > Apps > GAULE Calculator > Permissions > Storage मे अनुमति दिअ।',
          'पुरानो Android मा Settings > Apps > GAULE Calculator > Permissions > Storage मा अनुमति दिनुहोस्।'
        ),
      };
    case 'bluetooth':
      return {
        title: p('Bluetooth / Nearby Devices', 'ब्लूटूथ / आस-पास के डिवाइस', 'ब्लूटूथ / नजदीकी डिवाइस', 'ब्लूटूथ / नजदीकी डिवाइस', 'ब्लुटुथ / नजिकका यन्त्र'),
        description: p(
          'Discover and connect 58mm / 80mm Bluetooth thermal receipt printers.',
          '58mm / 80mm ब्लूटूथ थर्मल रसीद प्रिंटर खोजने और जोड़ने के लिए।',
          '58mm / 80mm ब्लूटूथ थर्मल प्रिंटर खोजे आ जोड़े खातिर।',
          '58mm / 80mm ब्लूटूथ थर्मल प्रिंटर खोजय आ जोड़य लेल।',
          '58mm / 80mm ब्लुटुथ थर्मल रसिद प्रिन्टर पत्ता लगाउन र जडान गर्न।'
        ),
        settingsGuide: p(
          'Open Android Settings > Apps > GAULE Calculator > Permissions > Nearby devices and choose Allow.',
          'Android Settings > Apps > GAULE Calculator > Permissions > Nearby devices में जाकर अनुमति दें।',
          'Android Settings > Apps > GAULE Calculator > Permissions > Nearby devices में जाके अनुमति दीं।',
          'Android Settings > Apps > GAULE Calculator > Permissions > Nearby devices मे जा कए अनुमति दिअ।',
          'Android Settings > Apps > GAULE Calculator > Permissions > Nearby devices मा गएर अनुमति दिनुहोस्।'
        ),
      };
    case 'microphone':
      return {
        title: p('Microphone', 'माइक्रोफ़ोन', 'माइक्रोफ़ोन', 'माइक्रोफोन', 'माइक्रोफोन'),
        description: p(
          'Optional voice counting inside the Ram Naam Jaap Counter.',
          'राम नाम जाप काउंटर में वैकल्पिक आवाज़ से गिनती करने के लिए।',
          'राम नाम जाप काउंटर में आवाज से गिनती करे खातिर (वैकल्पिक)।',
          'राम नाम जाप काउंटर मे आवाज सँ गिनती करय लेल (वैकल्पिक)।',
          'राम नाम जप काउन्टरमा आवाजबाट गणना गर्न (ऐच्छिक)।'
        ),
        settingsGuide: p(
          'Open Android Settings > Apps > GAULE Calculator > Permissions > Microphone and choose Allow.',
          'Android Settings > Apps > GAULE Calculator > Permissions > Microphone में जाकर अनुमति दें।',
          'Android Settings > Apps > GAULE Calculator > Permissions > Microphone में जाके अनुमति दीं।',
          'Android Settings > Apps > GAULE Calculator > Permissions > Microphone मे जा कए अनुमति दिअ।',
          'Android Settings > Apps > GAULE Calculator > Permissions > Microphone मा गएर अनुमति दिनुहोस्।'
        ),
      };
    case 'exact_alarm':
      return {
        title: p('Exact Alarm', 'सटीक अलार्म', 'सटीक अलार्म', 'सटीक अलार्म', 'सटीक अलार्म'),
        description: p(
          'Deliver scheduled payment, hisab, and invoice reminders at the exact minute (uses standard fallback if unavailable).',
          'निर्धारित भुगतान, हिसाब और बिल रिमाइंडर ठीक समय पर दिखाने के लिए (उपलब्ध न होने पर सामान्य अलार्म चलेगा)।',
          'भुगतान, हिसाब आ बिल रिमाइंडर ठीक समय पर देखावे खातिर।',
          'भुगतान, हिसाब आ बिल रिमाइंडर ठीक समय पर देखेबाक लेल।',
          'निर्धारित भुक्तानी, हिसाब र बिल रिमाइन्डर ठीक समयमा पठाउन (उपलब्ध नभएमा सामान्य विकल्प चल्छ)।'
        ),
        settingsGuide: p(
          'Open Android Settings > Apps > GAULE Calculator > Alarms & reminders and turn Allow setting alarms ON.',
          'Android Settings > Apps > GAULE Calculator > Alarms & reminders को चालू करें।',
          'Android Settings > Apps > GAULE Calculator > Alarms & reminders के चालू करीं।',
          'Android Settings > Apps > GAULE Calculator > Alarms & reminders केँ चालू करू।',
          'Android Settings > Apps > GAULE Calculator > Alarms & reminders अन गर्नुहोस्।'
        ),
      };
    case 'location':
      return {
        title: p('Location', 'लोकेशन', 'लोकेशन', 'लोकेशन', 'स्थान (Location)'),
        description: p(
          'No feature in GAULE Calculator requires device location. Location permission is never requested.',
          'GAULE Calculator की किसी भी सुविधा को लोकेशन की आवश्यकता नहीं है। यह अनुमति कभी नहीं माँगी जाती।',
          'GAULE Calculator के कवनो सुविधा खातिर लोकेशन जरूरी नइखे।',
          'GAULE Calculator के कोनो सुविधा लेल लोकेशन जरूरी नहि अछि।',
          'GAULE Calculator को कुनै पनि सुविधालाई स्थान अनुमति चाहिँदैन। यो अनुमति कहिल्यै मागिँदैन।'
        ),
        settingsGuide: p('Not required by GAULE Calculator.', 'आवश्यक नहीं है।', 'जरूरी नइखे।', 'जरूरी नहि।', 'आवश्यक छैन।'),
      };
  }
}

export function getPermissionStatusLabel(status: AppPermissionStatus, language: Language): string {
  const p = (en: string, hi: string, bho: string, mai: string, ne: string) =>
    pick5(language, { en, hi, bho, mai, ne }, 'permissionManagerStatus');

  switch (status) {
    case 'Permission Granted':
      return p('Permission Granted', 'अनुमति स्वीकृत', 'अनुमति मिलल', 'अनुमति भेटल', 'अनुमति प्राप्त');
    case 'Permission Denied':
      return p('Permission Denied', 'अनुमति अस्वीकृत', 'अनुमति मना भइल', 'अनुमति अस्वीकृत', 'अनुमति अस्वीकृत');
    case 'Permanently Denied / Settings Required':
      return p(
        'Permanently Denied / Settings Required',
        'स्थायी अस्वीकृत / सेटिंग्स आवश्यक',
        'स्थायी बंद / सेटिंग्स जरूरी',
        'स्थायी अस्वीकृत / सेटिंग्स जरूरी',
        'स्थायी अस्वीकृत / सेटिङ आवश्यक'
      );
    case 'Not Required':
      return p('Not Required', 'आवश्यक नहीं', 'जरूरी नइखे', 'जरूरी नहि', 'आवश्यक छैन');
    case 'Restricted by Android':
      return p(
        'Restricted by Android',
        'Android द्वारा प्रतिबंधित',
        'Android द्वारा रोकल गइल',
        'Android द्वारा प्रतिबंधित',
        'Android द्वारा प्रतिबन्धित'
      );
    case 'Not Requested':
    default:
      return p('Not Requested', 'अनुरोध नहीं किया गया', 'मांगल नइखे', 'अनुरोध नहि कएल गेल', 'अनुरोध गरिएको छैन');
  }
}

export function getAllPermissionStates(language: Language = 'en'): PermissionStateEntry[] {
  const snap = getPermissionSnapshot();
  return snap.items.map((item) => {
    const copy = getPermissionCopy(item.id, language);
    return {
      id: item.id,
      name: copy.title,
      explanation: copy.description,
      settingsGuide: copy.settingsGuide,
      status: item.status,
      requiresSettingsForGrant: item.requiresSettings,
      canRequest: item.canRequest,
      fallbackNote: item.fallbackNote,
    };
  });
}

export function getWelcomePermissionOverview(
  snapshotArg?: PermissionSnapshot
): WelcomePermissionOverview {
  const snap = snapshotArg || getPermissionSnapshot();
  const findStatus = (id: AppPermissionId) =>
    snap.items.find((item) => item.id === id)?.status;

  return {
    camera: findStatus('camera') === 'Permission Granted' ? 'Granted' : 'Not Granted',
    microphone: findStatus('microphone') === 'Permission Granted' ? 'Granted' : 'Not Granted',
    notifications: findStatus('notifications') === 'Permission Granted' ? 'Enabled' : 'Disabled',
    vibration: snap.vibrationAvailable ? 'Available' : 'Not Available',
    isAndroidNative: snap.isAndroidNative,
  };
}

export function syncAllPermissions(): void {
  void refreshPermissionSnapshot();
}

