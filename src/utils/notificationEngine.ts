/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Local Notification & Reminder Engine for Ghaule Calculator
 * Provides offline reminders for:
 * 1. Major Nepali Festivals, Ekadashis, Purnima, Amavasya
 * 2. Custom User Reminders (AD or BS date & time, once/daily/weekly/monthly, snooze, edit, repeat)
 * 3. Hisab, Invoice & Customer Payment / Due Date Reminders (with live pending due verification)
 *
 * Features:
 * - 100% Offline with localStorage persistence + Firestore sync when signed in
 * - Dispatches triggered reminders into the unified Notification Center
 * - Duplicate prevention via deterministic date/time keys
 */

import { authManager } from './authManager';
import { syncEngine } from '../firebase/syncEngine';
import { moveToRecycleBin } from './recycleBinEngine';
import { adToBs } from './nepaliCalendar';
import { NotificationTargetModule, UnifiedNotificationType } from '../types';
import {
  emitUnifiedNotification,
  getNotificationSettings,
  verifyModulePendingDueExists,
} from './unifiedNotifications';

export type ReminderCategory =
  | 'festival'
  | 'ekadashi'
  | 'purnima'
  | 'amavasya'
  | 'custom'
  | 'birthday'
  | 'panchang'
  | 'hisab'
  | 'payment';

export type ReminderDateType = 'BS' | 'AD';
export type ReminderRepeatFrequency = 'none' | 'daily' | 'weekly' | 'monthly';
export type ReminderRepeat = ReminderRepeatFrequency;

export interface AppReminder {
  id: string;
  ownerUid?: string;
  category: ReminderCategory;
  titleNe: string;
  titleEn: string;
  notes?: string;
  dateType?: 'BS' | 'AD';
  adDate?: string; // YYYY-MM-DD
  bsYear?: number;
  bsMonth?: number; // 1-12
  bsDay?: number;   // 1-32
  timeStr: string;  // HH:mm
  repeat?: ReminderRepeatFrequency;
  reminderModule?: NotificationTargetModule | 'custom';
  relatedRecordId?: string;
  customerName?: string;
  pendingAmount?: number;
  snoozedUntil?: number | null;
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

function advanceAdDateStr(adDate: string, repeat: ReminderRepeatFrequency): string {
  const base = new Date(`${adDate}T00:00:00`);
  if (Number.isNaN(base.getTime())) return adDate;
  if (repeat === 'daily') base.setDate(base.getDate() + 1);
  else if (repeat === 'weekly') base.setDate(base.getDate() + 7);
  else if (repeat === 'monthly') base.setMonth(base.getMonth() + 1);
  return `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, '0')}-${String(
    base.getDate()
  ).padStart(2, '0')}`;
}

function getLocalYmd(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function parseHhMmToMinutes(timeStr: string): number {
  const match = String(timeStr || '09:00').match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return 9 * 60;
  return Number(match[1]) * 60 + Number(match[2]);
}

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
      repeat: reminder.repeat || 'none',
      dateType: reminder.dateType || (reminder.adDate ? 'AD' : 'BS'),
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

  snoozeReminder(id: string, minutes = 60): boolean {
    const snoozedUntil = Date.now() + Math.max(1, minutes) * 60_000;
    return this.updateReminder(id, { snoozedUntil, enabled: true });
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
    target.snoozedUntil = null;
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
   * Evaluates due scheduled/snoozed/repeating reminders and emits unified notifications
   * without duplicates. Payment reminders verify live pending due > 0 first.
   */
  processDueReminders(uidHint?: string | null, now = new Date()): number {
    const reminders = this.getAllReminders();
    if (reminders.length === 0) return 0;

    const unifiedSettings = getNotificationSettings(uidHint);
    if (!unifiedSettings.masterEnabled) return 0;

    const nowMs = now.getTime();
    const todayAd = getLocalYmd(now);
    const todayBs = adToBs(now);
    const nowMin = now.getHours() * 60 + now.getMinutes();

    let triggeredCount = 0;

    for (const rem of reminders) {
      if (!rem.enabled) continue;
      if (rem.lastNotifiedDate === todayAd && !rem.snoozedUntil) continue;

      let isDue = false;
      if (rem.snoozedUntil && rem.snoozedUntil > 0) {
        if (nowMs >= rem.snoozedUntil) {
          isDue = true;
        } else {
          continue;
        }
      } else {
        const targetMin = parseHhMmToMinutes(rem.timeStr || '09:00');
        if (nowMin < targetMin) continue;

        if (rem.repeat === 'daily') {
          isDue = !rem.adDate || todayAd >= rem.adDate;
        } else if (rem.dateType === 'AD' && rem.adDate) {
          isDue = todayAd >= rem.adDate;
        } else if (rem.bsMonth && rem.bsDay) {
          const yearMatch = !rem.bsYear || rem.bsYear === todayBs.year;
          isDue = yearMatch && rem.bsMonth === todayBs.month && rem.bsDay === todayBs.day;
        }
      }

      if (!isDue) continue;

      // Verify pending payment reminders against live records before notifying
      if (rem.category === 'payment') {
        const check = verifyModulePendingDueExists(
          uidHint,
          rem.reminderModule && rem.reminderModule !== 'custom' ? rem.reminderModule : undefined,
          rem.relatedRecordId
        );
        if (!check.hasPendingDue) {
          // Account already paid/settled — cleanly complete reminder without sending false pending alert
          this.updateReminder(rem.id, {
            lastNotifiedDate: todayAd,
            snoozedUntil: null,
            enabled: rem.repeat && rem.repeat !== 'none' ? true : false,
          });
          continue;
        }
      }

      const notifType: UnifiedNotificationType =
        rem.category === 'payment'
          ? rem.relatedRecordId
            ? 'pending_payment_reminder'
            : 'payment_reminder'
          : 'hisab_reminder';

      const targetModule: NotificationTargetModule =
        rem.reminderModule && rem.reminderModule !== 'custom'
          ? rem.reminderModule
          : rem.category === 'payment' || rem.category === 'hisab'
          ? 'reminders'
          : 'calendar';

      const title = rem.titleEn || rem.titleNe || 'Reminder';
      const msgParts = [rem.notes || 'Scheduled reminder due now.'];
      if (rem.customerName) msgParts.unshift(rem.customerName);
      if (rem.pendingAmount && rem.pendingAmount > 0) {
        msgParts.push(`Pending: Rs. ${rem.pendingAmount.toLocaleString('en-IN')}`);
      }

      const emitted = emitUnifiedNotification({
        notificationId: `rem_due_${rem.id}_${todayAd}`,
        ownerUid: uidHint,
        title,
        message: msgParts.join(' • '),
        type: notifType,
        relatedModule: targetModule,
        relatedRecordId: rem.relatedRecordId || rem.id,
        dedupKey: `rem_due_${rem.id}_${todayAd}`,
        dedupWindowMs: 12 * 60 * 60 * 1000,
        createdAt: nowMs,
      });

      if (emitted) triggeredCount += 1;

      const repeat = rem.repeat || 'none';
      if (repeat !== 'none' && rem.adDate) {
        this.updateReminder(rem.id, {
          lastNotifiedDate: todayAd,
          adDate: advanceAdDateStr(rem.adDate, repeat),
          snoozedUntil: null,
        });
      } else {
        this.updateReminder(rem.id, {
          lastNotifiedDate: todayAd,
          snoozedUntil: null,
          enabled: repeat === 'none' ? false : true,
        });
      }
    }

    return triggeredCount;
  },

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
