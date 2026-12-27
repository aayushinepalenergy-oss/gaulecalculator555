/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Real Notification Health Diagnostics & OEM Background Guidance
 *
 * Strictly reports genuine Android / browser / Firebase registration states.
 * Never shows synthetic success or attempts Force Stop bypasses.
 */

import { NotificationHealthSnapshot, OemManufacturerKey } from '../types';
import { isAndroidNativeWebView } from './androidBridge';
import { getLocalInstallationState } from './installationManager';

export interface OemBackgroundGuide {
  key: OemManufacturerKey;
  brandLabel: string;
  settingsLabel: string;
  steps: string[];
  caveat: string;
}

export const OEM_BACKGROUND_GUIDES: Record<OemManufacturerKey, OemBackgroundGuide> = {
  xiaomi: {
    key: 'xiaomi',
    brandLabel: 'Xiaomi / Redmi / POCO (MIUI / HyperOS)',
    settingsLabel: 'Open AutoStart / App Battery Settings',
    steps: [
      'Open Security or Settings -> Apps -> Manage apps -> GAULE Calculator.',
      'Enable Autostart so scheduled local reminders can recover after device restarts.',
      'Open Battery saver and choose "No restrictions" if reminders are delayed.',
      'Optional: Lock GAULE Calculator in Recent Apps if MIUI closes background receivers aggressively.',
    ],
    caveat: 'MIUI/HyperOS may still pause delivery when Battery Saver is active or after manual Force Stop.',
  },
  oppo: {
    key: 'oppo',
    brandLabel: 'OPPO (ColorOS)',
    settingsLabel: 'Open App Management / Battery Settings',
    steps: [
      'Open Settings -> Apps -> App management -> GAULE Calculator.',
      'Under Battery usage, enable "Allow background activity" and "Allow auto-launch".',
      'Ensure notifications for GAULE Calculator and its reminder channels remain allowed.',
    ],
    caveat: 'ColorOS power management may defer background jobs when battery is low.',
  },
  vivo: {
    key: 'vivo',
    brandLabel: 'Vivo / iQOO (FuntouchOS)',
    settingsLabel: 'Open Background Power Settings',
    steps: [
      'Open Settings -> Battery -> Background power consumption management.',
      'Select GAULE Calculator and allow High background power usage if needed for timely alerts.',
      'In iManager -> App manager -> Autostart, allow GAULE Calculator.',
    ],
    caveat: 'System battery saver modes may still throttle background wakes until reopened.',
  },
  realme: {
    key: 'realme',
    brandLabel: 'Realme (realme UI)',
    settingsLabel: 'Open App Battery & Auto-launch Settings',
    steps: [
      'Open Settings -> Apps -> App management -> GAULE Calculator -> Battery usage.',
      'Enable "Allow foreground activity", "Allow background activity", and "Allow auto-launch".',
    ],
    caveat: 'Sleep standby optimization may delay notifications overnight.',
  },
  samsung: {
    key: 'samsung',
    brandLabel: 'Samsung (One UI)',
    settingsLabel: 'Open One UI Battery Settings',
    steps: [
      'Open Settings -> Apps -> GAULE Calculator -> Battery and choose "Unrestricted".',
      'Check Settings -> Battery -> Background usage limits -> make sure GAULE Calculator is not in "Sleeping apps" or "Deep sleeping apps".',
    ],
    caveat: 'Samsung Adaptive Battery may re-classify unused apps over long idle periods.',
  },
  oneplus: {
    key: 'oneplus',
    brandLabel: 'OnePlus (OxygenOS)',
    settingsLabel: 'Open OxygenOS Battery Settings',
    steps: [
      'Open Settings -> Apps -> App management -> GAULE Calculator -> Battery usage.',
      'Allow background activity and auto-launch for reliable reminder delivery.',
    ],
    caveat: 'Sleep standby optimization can defer non-urgent alerts.',
  },
  other: {
    key: 'other',
    brandLabel: 'Android Device (Standard AOSP / Pixel / Motorola / Nokia)',
    settingsLabel: 'Open App Info & Battery Settings',
    steps: [
      'Open Android Settings -> Apps -> GAULE Calculator -> App battery usage.',
      'Choose "Unrestricted" if reminders are delayed under Doze mode.',
      'Keep "Alarms & reminders" allowed for exact-time ledger/payment reminders.',
    ],
    caveat: 'Unrestricted battery helps reduce OS deferral but does not guarantee delivery in every system condition.',
  },
};

export const FORCE_STOP_EXPLANATION =
  'If you manually tap "Force Stop" in Android Settings, Android blocks all alarms, background services, and Firebase push messages until you manually open GAULE Calculator again. When you reopen the app, eligible reminders and notices are automatically reconciled without sending duplicate expired alerts.';

export function detectWebOemKey(): OemManufacturerKey {
  if (typeof navigator === 'undefined') return 'other';
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes('redmi') || ua.includes('xiaomi') || ua.includes('poco') || ua.includes('miui')) return 'xiaomi';
  if (ua.includes('realme') || ua.includes('rmx')) return 'realme';
  if (ua.includes('oppo') || ua.includes('cph')) return 'oppo';
  if (ua.includes('vivo') || ua.includes('iqoo')) return 'vivo';
  if (ua.includes('samsung') || ua.includes('sm-')) return 'samsung';
  if (ua.includes('oneplus')) return 'oneplus';
  return 'other';
}

export function getNotificationHealthSnapshot(uid?: string | null): NotificationHealthSnapshot {
  const installState = getLocalInstallationState();
  const checkedAt = Date.now();

  if (typeof window !== 'undefined' && isAndroidNativeWebView()) {
    try {
      const rawJson = (window as any).AndroidNotifications?.getNotificationHealthJson?.();
      if (rawJson && rawJson !== '{}') {
        const native = JSON.parse(rawJson);
        const permStatus = native.notificationPermissionStatus === 'granted' ? 'Granted' : 'Denied';
        const channelsStatus =
          native.channelsEnabledStatus === 'enabled'
            ? 'Enabled'
            : native.channelsEnabledStatus === 'disabled'
            ? 'Disabled'
            : 'Not Applicable';
        const batteryStatus =
          native.batteryOptimizationStatus === 'unrestricted'
            ? 'Unrestricted'
            : native.batteryOptimizationStatus === 'optimized'
            ? 'Optimized'
            : 'Unknown';
        const exactStatus =
          native.exactAlarmStatus === 'allowed'
            ? 'Allowed'
            : native.exactAlarmStatus === 'not_allowed'
            ? 'Not Allowed'
            : 'Not Required';
        const bgStatus =
          native.backgroundRestrictionStatus === 'restricted'
            ? 'Restricted'
            : native.backgroundRestrictionStatus === 'not_restricted'
            ? 'Not Restricted'
            : 'Unknown';

        const serverRegStatus =
          installState.confirmedServerStatus === 'registered' && Boolean(native.fcmTokenPresent)
            ? 'Registered'
            : native.firebaseDeviceRegistrationStatus === 'registered'
            ? 'Registered'
            : !native.fcmTokenPresent || installState.confirmedServerStatus === 'error'
            ? 'Not Registered'
            : 'Unknown';

        const oemKeyRaw = String(native.manufacturerKey || 'other').toLowerCase();
        const manufacturerKey: OemManufacturerKey =
          oemKeyRaw in OEM_BACKGROUND_GUIDES
            ? (oemKeyRaw as OemManufacturerKey)
            : 'other';

        return {
          platform: 'android',
          notificationPermission: permStatus,
          notificationChannels: channelsStatus,
          batteryOptimization: batteryStatus,
          exactAlarm: exactStatus,
          backgroundRestrictions: bgStatus,
          firebaseDeviceRegistration: serverRegStatus,
          channels: Array.isArray(native.channels) ? native.channels : [],
          manufacturerKey,
          manufacturerLabel: OEM_BACKGROUND_GUIDES[manufacturerKey].brandLabel,
          deviceModel: String(native.manufacturerDisplay || 'Android Device'),
          androidSdk: typeof native.sdkInt === 'number' ? native.sdkInt : null,
          fcmTokenPresent: Boolean(native.fcmTokenPresent),
          installationId: installState.installationId || native.installationId || null,
          installationRegisteredAt:
            installState.registeredAtServerMs ??
            (native.registeredAtServerMs > 0 ? Number(native.registeredAtServerMs) : null),
          forceStopNotice: FORCE_STOP_EXPLANATION,
          checkedAt,
        };
      }
    } catch {
      // Fallback safely if bridge threw
    }
  }

  // Web / PWA real runtime diagnostics
  const webPermGranted =
    typeof Notification !== 'undefined' && Notification.permission === 'granted';
  let hasCachedFcmToken = false;
  try {
    if (uid && !uid.startsWith('guest_') && typeof localStorage !== 'undefined') {
      hasCachedFcmToken = Boolean(localStorage.getItem(`ghaule_fcm_token_v1_${uid}`));
    }
  } catch {}

  const firebaseReg: NotificationHealthSnapshot['firebaseDeviceRegistration'] =
    installState.confirmedServerStatus === 'registered'
      ? 'Registered'
      : installState.confirmedServerStatus === 'error'
      ? 'Not Registered'
      : 'Unknown';

  const oemKey = detectWebOemKey();

  return {
    platform: 'web',
    notificationPermission: webPermGranted ? 'Granted' : 'Denied',
    notificationChannels: 'Not Applicable',
    batteryOptimization: 'Unknown',
    exactAlarm: 'Not Required',
    backgroundRestrictions: 'Unknown',
    firebaseDeviceRegistration: firebaseReg,
    channels: [],
    manufacturerKey: oemKey,
    manufacturerLabel: OEM_BACKGROUND_GUIDES[oemKey].brandLabel,
    deviceModel: typeof navigator !== 'undefined' ? 'Web Browser / PWA' : 'Server / Test',
    androidSdk: null,
    fcmTokenPresent: hasCachedFcmToken,
    installationId: installState.installationId,
    installationRegisteredAt: installState.registeredAtServerMs,
    forceStopNotice: FORCE_STOP_EXPLANATION,
    checkedAt,
  };
}

export function openBatteryOptimizationSettings(): boolean {
  if (typeof window === 'undefined' || !isAndroidNativeWebView()) return false;
  try {
    return Boolean((window as any).AndroidNotifications?.openBatteryOptimizationSettings?.());
  } catch {
    return false;
  }
}

export function openAppBatteryUsageSettings(): boolean {
  if (typeof window === 'undefined' || !isAndroidNativeWebView()) return false;
  try {
    return Boolean((window as any).AndroidNotifications?.openAppBatteryUsageSettings?.());
  } catch {
    return false;
  }
}

export function openManufacturerBackgroundSettings(key: OemManufacturerKey): boolean {
  if (typeof window === 'undefined' || !isAndroidNativeWebView()) return false;
  try {
    return Boolean((window as any).AndroidNotifications?.openManufacturerBackgroundSettings?.(key));
  } catch {
    return false;
  }
}

export function reconcileNativeRemindersNow(): boolean {
  if (typeof window === 'undefined' || !isAndroidNativeWebView()) return false;
  try {
    (window as any).AndroidNotifications?.reconcileRemindersNow?.();
    return true;
  } catch {
    return false;
  }
}

export function buildNotificationHealthRows(snapshot: NotificationHealthSnapshot): Array<{
  id: string;
  label: string;
  value: string;
  ok: boolean;
}> {
  return [
    {
      id: 'permission',
      label: 'Notification Permission',
      value: snapshot.notificationPermission,
      ok: snapshot.notificationPermission === 'Granted',
    },
    {
      id: 'channels',
      label: 'Notification Channels',
      value: snapshot.notificationChannels,
      ok: snapshot.notificationChannels !== 'Disabled',
    },
    {
      id: 'battery',
      label: 'Battery Optimization',
      value: snapshot.batteryOptimization,
      ok: snapshot.batteryOptimization === 'Unrestricted',
    },
    {
      id: 'exact_alarm',
      label: 'Exact Alarm',
      value: snapshot.exactAlarm,
      ok: snapshot.exactAlarm !== 'Not Allowed',
    },
    {
      id: 'bg_restriction',
      label: 'Background Restrictions',
      value: snapshot.backgroundRestrictions,
      ok: snapshot.backgroundRestrictions === 'Not Restricted',
    },
    {
      id: 'firebase_reg',
      label: 'Firebase Device Registration',
      value: snapshot.firebaseDeviceRegistration,
      ok: snapshot.firebaseDeviceRegistration === 'Registered',
    },
  ];
}
