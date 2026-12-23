/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Local Notification & Reminder Engine for Ghaule Calculator
 * Provides offline reminders for:
 * 1. Major Nepali Festivals (Dashain, Tihar, Chhath, etc.)
 * 2. Holy Ekadashis (All 24 Ekadashis per year)
 * 3. Sacred Lunar Days (Purnima & Amavasya/Aunsi)
 * 4. Custom User Reminders & Birthdays (in BS or AD)
 * 5. Daily Morning Panchang Alert
 * 
 * Features:
 * - 100% Offline with localStorage persistence
 * - Web Notifications API integration with permission check
 * - In-app visual notification fallback when permission denied
 * - Duplicate prevention via deterministic unique ID keys
 */

import { authManager } from './authManager';
import { syncEngine } from '../firebase/syncEngine';
import { moveToRecycleBin } from './recycleBinEngine';

export type ReminderCategory = 'festival' | 'ekadashi' | 'purnima' | 'amavasya' | 'custom' | 'birthday' | 'panchang';

export interface AppReminder {
  id: string;
  ownerUid?: string;
  category: ReminderCategory;
  titleNe: string;
  titleEn: string;
  notes?: string;
  bsYear?: number;
  bsMonth?: number; // 1-12
  bsDay?: number;   // 1-32
  timeStr: string;  // HH:mm
  enabled: boolean;
  createdAt: string;
  updatedAt?: number;
  lastNotifiedDate?: string; // YYYY-MM-DD to prevent same-day duplicates
}

function getScopedRemindersKey(): string {
  return `${authManager.getActiveStoragePrefix()}app_reminders`;
}

function getScopedSettingsKey(): string {
  return `${authManager.getActiveStoragePrefix()}notification_settings`;
}

function getActiveAuthenticatedUid(): string | null {
  const user = authManager.getCurrentUser();
  return user && !user.isGuest && user.uid ? user.uid : null;
}

const memoryStore = new Map<string, string>();

function getStorageItem(key: string): string | null {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(key);
    }
  } catch {}
  return memoryStore.get(key) || null;
}

function setStorageItem(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value);
      return;
    }
  } catch {}
  memoryStore.set(key, value);
}

export interface NotificationSettings {
  notificationsEnabled: boolean;
  ekadashiAlerts: boolean;
  purnimaAlerts: boolean;
  amavasyaAlerts: boolean;
  festivalAlerts: boolean;
  dailyPanchangAlert: boolean;
  dailyPanchangTime: string; // "06:30"
}

const DEFAULT_SETTINGS: NotificationSettings = {
  notificationsEnabled: true,
  ekadashiAlerts: true,
  purnimaAlerts: true,
  amavasyaAlerts: true,
  festivalAlerts: true,
  dailyPanchangAlert: false,
  dailyPanchangTime: '06:30',
};

export const notificationEngine = {
  getSettings(): NotificationSettings {
    try {
      const data = getStorageItem(getScopedSettingsKey());
      return data ? { ...DEFAULT_SETTINGS, ...JSON.parse(data) } : DEFAULT_SETTINGS;
    } catch {
      return DEFAULT_SETTINGS;
    }
  },

  saveSettings(settings: NotificationSettings) {
    try {
      setStorageItem(getScopedSettingsKey(), JSON.stringify(settings));
      const uid = getActiveAuthenticatedUid();
      if (uid) {
        void syncEngine.pushItemChange(
          uid,
          'settings',
          'notification_settings',
          {
            ...settings,
            ownerUid: uid,
            updatedAt: Date.now(),
          },
          'set'
        );
      }
    } catch (e) {
      console.error('Error saving notification settings', e);
    }
  },

  getAllReminders(): AppReminder[] {
    try {
      const data = getStorageItem(getScopedRemindersKey());
      const parsed: AppReminder[] = data ? JSON.parse(data) : [];
      if (!Array.isArray(parsed)) return [];
      const uid = getActiveAuthenticatedUid();
      return uid ? parsed.filter((r) => !r.ownerUid || r.ownerUid === uid) : parsed;
    } catch {
      return [];
    }
  },

  saveReminder(reminder: Omit<AppReminder, 'id' | 'createdAt'>): AppReminder {
    const uid = getActiveAuthenticatedUid();
    const reminders = this.getAllReminders();
    const now = Date.now();
    const id = `rem_${now}_${Math.random().toString(36).slice(2, 7)}`;
    const newRem: AppReminder = {
      ...reminder,
      id,
      ownerUid: uid || undefined,
      createdAt: new Date(now).toISOString(),
      updatedAt: now,
    };

    reminders.push(newRem);
    try {
      setStorageItem(getScopedRemindersKey(), JSON.stringify(reminders));
      if (uid) {
        void syncEngine.pushItemChange(
          uid,
          'savedRecords',
          newRem.id,
          {
            ...newRem,
            ownerUid: uid,
            recordType: 'calendar_reminder',
          },
          'set'
        );
      }
    } catch (e) {
      console.error('Error saving reminder', e);
    }
    return newRem;
  },

  updateReminder(id: string, updates: Partial<AppReminder>): boolean {
    const uid = getActiveAuthenticatedUid();
    const reminders = this.getAllReminders();
    const index = reminders.findIndex((r) => r.id === id);
    if (index === -1) return false;

    const updated: AppReminder = {
      ...reminders[index],
      ...updates,
      ownerUid: uid || reminders[index].ownerUid,
      updatedAt: Date.now(),
    };
    reminders[index] = updated;
    try {
      setStorageItem(getScopedRemindersKey(), JSON.stringify(reminders));
      if (uid) {
        void syncEngine.pushItemChange(
          uid,
          'savedRecords',
          updated.id,
          {
            ...updated,
            ownerUid: uid,
            recordType: 'calendar_reminder',
          },
          'set'
        );
      }
      return true;
    } catch {
      return false;
    }
  },

  deleteReminder(id: string): boolean {
    const uid = getActiveAuthenticatedUid();
    const reminders = this.getAllReminders();
    const target = reminders.find((r) => r.id === id);
    if (target) {
      moveToRecycleBin({
        originalCollection: 'savedRecords',
        originalDocumentId: target.id,
        originalSubType: 'calendar_reminder',
        recordName: target.titleNe || target.titleEn || 'Reminder',
        recordType: 'Calendar Reminder',
        originalModule: 'Patro Reminders',
        originalData: target,
      });
    }
    const filtered = reminders.filter((r) => r.id !== id);
    try {
      setStorageItem(getScopedRemindersKey(), JSON.stringify(filtered));
      if (uid) {
        void syncEngine.pushItemChange(
          uid,
          'savedRecords',
          id,
          {
            id,
            ownerUid: uid,
            recordType: 'calendar_reminder',
            deleted: true,
            updatedAt: Date.now(),
          },
          'delete'
        );
      }
      return true;
    } catch {
      return false;
    }
  },

  toggleReminder(id: string): boolean {
    const uid = getActiveAuthenticatedUid();
    const reminders = this.getAllReminders();
    const target = reminders.find((r) => r.id === id);
    if (!target) return false;
    target.enabled = !target.enabled;
    target.updatedAt = Date.now();
    if (uid) target.ownerUid = uid;
    try {
      setStorageItem(getScopedRemindersKey(), JSON.stringify(reminders));
      if (uid) {
        void syncEngine.pushItemChange(
          uid,
          'savedRecords',
          target.id,
          {
            ...target,
            ownerUid: uid,
            recordType: 'calendar_reminder',
          },
          'set'
        );
      }
      return true;
    } catch {
      return false;
    }
  },

  /**
   * Requests browser/device notification permission.
   */
  async requestPermission(): Promise<'granted' | 'denied' | 'default' | 'unsupported'> {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return 'unsupported';
    }
    try {
      return await Notification.requestPermission();
    } catch {
      return 'denied';
    }
  },

  /**
   * Fires a native browser notification if granted, or fallback console/toast.
   */
  triggerNotification(title: string, body: string, icon = '/pwa-192x192.png'): boolean {
    if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification(title, {
          body,
          icon,
          badge: icon,
        });
        return true;
      } catch (e) {
        console.warn('Notification trigger failed', e);
      }
    }
    return false;
  },
};
