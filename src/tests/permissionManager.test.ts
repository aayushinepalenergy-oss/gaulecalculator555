/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Permission Manager Test Suite
 *
 * Verifies:
 *  1. Only genuine feature-backed permissions exist; Location is explicitly Not Required and never requested.
 *  2. All 6 official permission statuses are accurately parsed/reported without fake Granted values.
 *  3. Android Native bridge detects SDK-specific states, Restricted by Android, and Permanently Denied -> Settings.
 *  4. Already-granted permissions are never re-requested repeatedly.
 *  5. First-launch setup tracking is once-only and works in Guest/Offline mode without requiring sign-in.
 */

import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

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
}

const localMem = new MemoryStorage();
const eventHandlers = new Map<string, Set<() => void>>();

(globalThis as any).localStorage = localMem;
(globalThis as any).window = {
  addEventListener: (ev: string, fn: () => void) => {
    if (!eventHandlers.has(ev)) eventHandlers.set(ev, new Set());
    eventHandlers.get(ev)!.add(fn);
  },
  removeEventListener: (ev: string, fn: () => void) => {
    eventHandlers.get(ev)?.delete(fn);
  },
};
(globalThis as any).document = {
  visibilityState: 'visible',
  addEventListener: (ev: string, fn: () => void) => {
    if (!eventHandlers.has(`doc:${ev}`)) eventHandlers.set(`doc:${ev}`, new Set());
    eventHandlers.get(`doc:${ev}`)!.add(fn);
  },
  removeEventListener: (ev: string, fn: () => void) => {
    eventHandlers.get(`doc:${ev}`)?.delete(fn);
  },
};
Object.defineProperty(globalThis, 'navigator', {
  value: {
    userAgent: 'Mozilla/5.0',
    mediaDevices: {
      getUserMedia: async () => ({ getTracks: () => [{ stop: () => {} }] }),
    },
  },
  writable: true,
  configurable: true,
});

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const {
  getPermissionSnapshot,
  refreshPermissionSnapshot,
  requestSinglePermission,
  requestAllPendingPermissions,
  runWelcomePermissionFlow,
  openPermissionSystemSettings,
  isFirstLaunchPermissionsCompleted,
  markFirstLaunchPermissionsCompleted,
  subscribePermissionChanges,
  getWelcomePermissionOverview,
  WELCOME_RUNTIME_PERMISSION_IDS,
} = await import('../utils/permissionManager');

beforeEach(() => {
  localMem.clear();
  delete (globalThis as any).window.AndroidPermissions;
  delete (globalThis as any).Notification;
});

test('Web snapshot accurately reports statuses without fake Granted and keeps Location Not Required', () => {
  const mockNotif = {
    permission: 'default',
    requestPermission: async () => 'granted',
  };
  (globalThis as any).Notification = mockNotif;
  (globalThis as any).window.Notification = mockNotif;

  const snap = getPermissionSnapshot();
  assert.equal(snap.isAndroidNative, false);
  const byId = new Map(snap.items.map((i) => [i.id, i]));

  assert.equal(byId.get('notifications')?.status, 'Not Requested');
  assert.equal(byId.get('camera')?.status, 'Not Requested');
  assert.equal(byId.get('photos_videos')?.status, 'Not Required');
  assert.equal(byId.get('files_documents')?.status, 'Not Required');
  assert.equal(byId.get('location')?.status, 'Not Required');
  assert.equal(byId.get('location')?.canRequest, false);
});

test('AndroidPermissions bridge maps all 6 official statuses, respects SDK versions, and routes Settings when permanently denied', async () => {
  const requestedCalls: string[] = [];
  const batchCalls: string[] = [];
  let openedExactSettings = false;
  let openedAppSettings = false;
  let nativeFirstLaunchDone = false;

  const mockNativePayload = {
    sdkInt: 34,
    vibration: { available: true, hasHardware: true },
    permissions: {
      notifications: { status: 'Not Requested', canRequest: true, requiresSettings: false },
      camera: { status: 'Permission Granted', canRequest: false, requiresSettings: false },
      photos_videos: { status: 'Permission Granted', canRequest: false, requiresSettings: false, usesSystemPickerOrSaf: true },
      files_documents: { status: 'Not Required', canRequest: false, requiresSettings: false, usesSystemPickerOrSaf: true },
      bluetooth: { status: 'Permanently Denied / Settings Required', canRequest: false, requiresSettings: true },
      microphone: { status: 'Permission Denied', canRequest: true, requiresSettings: false },
      exact_alarm: { status: 'Restricted by Android', canRequest: true, requiresSettings: true },
    },
  };

  (globalThis as any).window.AndroidPermissions = {
    getAllPermissionsStatusJson: () => JSON.stringify(mockNativePayload),
    requestPermission: (id: string) => {
      requestedCalls.push(id);
      return true;
    },
    requestPermissionsBatchJson: (json: string) => {
      batchCalls.push(json);
      return true;
    },
    openAppSettings: () => {
      openedAppSettings = true;
      return true;
    },
    openExactAlarmSettings: () => {
      openedExactSettings = true;
      return true;
    },
    isFirstLaunchCompleted: () => nativeFirstLaunchDone,
    setFirstLaunchCompleted: (v: boolean) => {
      nativeFirstLaunchDone = v;
    },
  };

  const snap = getPermissionSnapshot();
  assert.equal(snap.isAndroidNative, true);
  assert.equal(snap.androidSdkInt, 34);
  assert.equal(snap.vibrationAvailable, true);
  const byId = new Map(snap.items.map((i) => [i.id, i]));

  assert.equal(byId.get('notifications')?.status, 'Not Requested');
  assert.equal(byId.get('camera')?.status, 'Permission Granted');
  assert.equal(byId.get('bluetooth')?.status, 'Permanently Denied / Settings Required');
  assert.equal(byId.get('microphone')?.status, 'Permission Denied');
  assert.equal(byId.get('files_documents')?.status, 'Not Required');
  assert.equal(byId.get('exact_alarm')?.status, 'Restricted by Android');
  assert.equal(byId.get('location')?.status, 'Not Required');

  // Welcome Overview maps exact Android statuses cleanly
  const overview = getWelcomePermissionOverview(snap);
  assert.deepEqual(overview, {
    camera: 'Granted',
    microphone: 'Not Granted',
    notifications: 'Disabled',
    vibration: 'Available',
    isAndroidNative: true,
  });

  // Already granted / Not Required permissions must NEVER be requested repeatedly
  await requestSinglePermission('camera');
  await requestSinglePermission('location');
  assert.equal(requestedCalls.length, 0);

  // Permanently denied opens App Settings instead of looping runtime dialog
  await requestSinglePermission('bluetooth');
  assert.equal(openedAppSettings, true);
  assert.equal(requestedCalls.length, 0);

  // Direct exact alarm settings intent works
  assert.equal(openPermissionSystemSettings('exact_alarm'), true);
  assert.equal(openedExactSettings, true);

  // Batch Allow Permissions only asks pending requestable permissions (excludes granted, restricted, settings-required, location)
  await requestAllPendingPermissions(WELCOME_RUNTIME_PERMISSION_IDS);
  assert.equal(batchCalls.length, 1);
  assert.deepEqual(JSON.parse(batchCalls[0]), ['notifications', 'microphone']);

  // First launch completion flag works once-only without any sign-in
  assert.equal(isFirstLaunchPermissionsCompleted(), false);
  markFirstLaunchPermissionsCompleted();
  assert.equal(isFirstLaunchPermissionsCompleted(), true);
  assert.equal(nativeFirstLaunchDone, true);
});

test('Live recheck triggers automatically when returning from Settings or receiving native callback', async () => {
  let state = 'Permission Denied';
  (globalThis as any).window.AndroidPermissions = {
    getAllPermissionsStatusJson: () =>
      JSON.stringify({
        sdkInt: 33,
        vibration: { available: false, hasHardware: false },
        permissions: {
          notifications: { status: state, canRequest: state !== 'Permission Granted', requiresSettings: false },
        },
      }),
    requestPermission: () => true,
    requestPermissionsBatchJson: () => true,
    openAppSettings: () => true,
  };

  let latestStatus = '';
  const unsub = subscribePermissionChanges((snap) => {
    latestStatus = snap.items.find((i) => i.id === 'notifications')?.status || '';
  });

  const beforeSnap = await refreshPermissionSnapshot();
  assert.equal(latestStatus, 'Permission Denied');
  assert.equal(getWelcomePermissionOverview(beforeSnap).vibration, 'Not Available');
  assert.equal(getWelcomePermissionOverview(beforeSnap).notifications, 'Disabled');

  // Simulate user returning from Android Settings after toggling ON
  state = 'Permission Granted';
  (globalThis as any).window.onAndroidPermissionsUpdated?.();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(latestStatus, 'Permission Granted');
  assert.equal(getWelcomePermissionOverview().notifications, 'Enabled');

  unsub();
});

test('Web denial updates real Camera/Microphone/Notifications states honestly without simulating approval', async () => {
  const deniedNotif = {
    permission: 'denied',
    requestPermission: async () => 'denied',
  };
  (globalThis as any).Notification = deniedNotif;
  (globalThis as any).window.Notification = deniedNotif;

  const originalMedia = globalThis.navigator.mediaDevices;
  (globalThis.navigator as any).mediaDevices = {
    getUserMedia: async () => {
      const err = new Error('Permission denied by user');
      (err as any).name = 'NotAllowedError';
      throw err;
    },
  };

  try {
    const snap = await requestAllPendingPermissions(WELCOME_RUNTIME_PERMISSION_IDS);
    const overview = getWelcomePermissionOverview(snap);
    assert.equal(overview.camera, 'Not Granted');
    assert.equal(overview.microphone, 'Not Granted');
    assert.equal(overview.notifications, 'Disabled');
  } finally {
    (globalThis.navigator as any).mediaDevices = originalMedia;
  }
});

test('FirstLaunchPermissionsModal renders English-only Allow App Permissions UI with strictly 4 permission cards, status dashboard, and retry/settings controls', () => {
  const modalSource = readFileSync(
    resolve(process.cwd(), 'src/components/FirstLaunchPermissionsModal.tsx'),
    'utf8'
  );

  // Zero Devanagari / Hindi / Nepali characters anywhere in the modal & protected from runtime auto-translation
  assert.equal(/[\u0900-\u097F]/.test(modalSource), false);
  assert.ok(modalSource.includes('data-no-translate="true"'), 'Must opt out of universalTranslator to remain English-only');

  const requiredStrings = [
    'Allow App Permissions',
    'Please allow the following permissions to use all app features.',
    'CAMERA',
    'QR Scanner & Document Scanner',
    'QR Scanner',
    'Document Scanner',
    'MICROPHONE',
    'Ram Naam Jaap Voice Counting',
    'NOTIFICATION',
    'Hisab Reminders & Important Alerts',
    'Hisab Reminder',
    'Payment Due Reminder',
    'Invoice Reminder',
    'Admin Support Reply',
    'Support Chat Message',
    'New App Update',
    'New Features',
    'Official Announcement',
    'Admin Important Message',
    'Daily Hisab Summary',
    'VIBRATION',
    'Alerts & Notification Vibration',
    'Notification Vibration',
    'Reminder Alerts',
    'Allow All Permissions',
    'Continue to GAULE Calculator',
    'Permission Status Dashboard',
    'Retry Permission',
    'Open App Settings',
  ];

  for (const str of requiredStrings) {
    assert.ok(modalSource.includes(str), `Missing required copy in FirstLaunchPermissionsModal: ${str}`);
  }
});

test('runWelcomePermissionFlow waits for native onAndroidPermissionFlowCompleted callback and reflects updated Android permission results', async () => {
  let camGranted = false;
  let micGranted = false;
  let notifGranted = false;
  let batchIds: string[] = [];

  (globalThis as any).window.AndroidPermissions = {
    getAllPermissionsStatusJson: () =>
      JSON.stringify({
        sdkInt: 34,
        vibration: { available: true, hasHardware: true },
        permissions: {
          camera: {
            status: camGranted ? 'Permission Granted' : 'Not Requested',
            canRequest: !camGranted,
            requiresSettings: false,
          },
          microphone: {
            status: micGranted ? 'Permission Granted' : 'Not Requested',
            canRequest: !micGranted,
            requiresSettings: false,
          },
          notifications: {
            status: notifGranted ? 'Permission Granted' : 'Not Requested',
            canRequest: !notifGranted,
            requiresSettings: false,
          },
        },
      }),
    requestPermission: () => true,
    requestPermissionsBatchJson: (json: string) => {
      batchIds = JSON.parse(json);
      setTimeout(() => {
        camGranted = true;
        micGranted = true;
        notifGranted = false; // Simulate user denying notification
        (globalThis as any).window.onAndroidPermissionFlowCompleted?.();
      }, 10);
      return true;
    },
    openAppSettings: () => true,
  };

  const snap = await runWelcomePermissionFlow();
  assert.deepEqual(batchIds, ['camera', 'microphone', 'notifications']);
  const overview = getWelcomePermissionOverview(snap);
  assert.deepEqual(overview, {
    camera: 'Granted',
    microphone: 'Granted',
    notifications: 'Disabled',
    vibration: 'Available',
    isAndroidNative: true,
  });
});

test('Kotlin RuntimePermissionManager, AndroidPermissionBridge, MainActivity, AndroidManifest, App.tsx, and SettingsView satisfy Android runtime permission architecture', () => {
  const root = process.cwd();
  const ktManager = readFileSync(
    resolve(root, 'android/app/src/main/kotlin/com/ghaule/calculator/permissions/RuntimePermissionManager.kt'),
    'utf8'
  );
  const ktBridge = readFileSync(
    resolve(root, 'android/app/src/main/kotlin/com/ghaule/calculator/permissions/AndroidPermissionBridge.kt'),
    'utf8'
  );
  const mainActivity = readFileSync(
    resolve(root, 'android/app/src/main/kotlin/com/ghaule/calculator/MainActivity.kt'),
    'utf8'
  );
  const manifest = readFileSync(
    resolve(root, 'android/app/src/main/AndroidManifest.xml'),
    'utf8'
  );
  const appTsx = readFileSync(resolve(root, 'src/App.tsx'), 'utf8');
  const settingsTsx = readFileSync(resolve(root, 'src/views/SettingsView.tsx'), 'utf8');

  // Manifest declares core 4 permissions
  for (const perm of [
    'android.permission.CAMERA',
    'android.permission.RECORD_AUDIO',
    'android.permission.POST_NOTIFICATIONS',
    'android.permission.VIBRATE',
  ]) {
    assert.ok(manifest.includes(perm), `AndroidManifest.xml missing ${perm}`);
  }

  // Kotlin RuntimePermissionManager uses ActivityResultContracts & handles API 33+ notifications and normal VIBRATE separately
  assert.ok(ktManager.includes('ActivityResultContracts.RequestPermission'));
  assert.ok(ktManager.includes('ActivityResultContracts.RequestMultiplePermissions'));
  assert.ok(ktManager.includes('Build.VERSION_CODES.TIRAMISU'));
  assert.ok(ktManager.includes('shouldShowRequestPermissionRationale'));
  assert.ok(ktManager.includes('ACTION_APPLICATION_DETAILS_SETTINGS'));
  assert.ok(ktManager.includes('isVibrationAvailable'));
  assert.ok(ktBridge.includes('notifyFlowCompletedToWebView'));
  assert.ok(mainActivity.includes('runtimePermissionManager.refreshStatuses()'));

  // First-launch permission screen renders BEFORE main dashboard, and Settings provides App Permissions management
  assert.ok(appTsx.includes('!isFirstLaunchPermissionsCompleted()'));
  assert.ok(appTsx.includes('FirstLaunchPermissionsModal'));
  assert.ok(appTsx.includes('<WelcomeSplash'));
  assert.ok(settingsTsx.includes('settings-app-permissions-btn'));
  assert.ok(settingsTsx.includes('onOpenPermissionSetup'));
});

after(() => {
  setTimeout(() => process.exit(0), 20);
});
