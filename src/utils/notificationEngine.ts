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
  | 'payment'
  | 'invoice';

export type ReminderDateType = 'BS' | 'AD';
export type ReminderRepeatFrequency = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly';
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
  leadMinutes?: number; // 0 = at time, 15 = 15m before, 60 = 1h before, 1440 = 1d before
  repeat?: ReminderRepeatFrequency;
  reminderModule?: NotificationTargetModule | 'custom';
  relatedRecordId?: string;
  customerName?: string;
  pendingAmount?: number;
  snoozedUntil?: number | null;
  completed?: boolean;
  completedAt?: number | null;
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
  else if (repeat === 'yearly') base.setFullYear(base.getFullYear() + 1);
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

function computeNextTriggerAtMs(rem: AppReminder, now = new Date()): number | null {
  if (!rem.enabled || rem.completed) return null;
  if (rem.snoozedUntil && rem.snoozedUntil > now.getTime()) {
    return rem.snoozedUntil;
  }
  const timeMatch = String(rem.timeStr || '09:00').match(/^(\d{1,2}):(\d{2})$/);
  const hh = timeMatch ? Math.min(23, Math.max(0, Number(timeMatch[1]))) : 9;
  const mm = timeMatch ? Math.min(59, Math.max(0, Number(timeMatch[2]))) : 0;
  const leadMs = Math.max(0, Number(rem.leadMinutes || 0)) * 60_000;

  if (rem.dateType === 'AD' && rem.adDate) {
    const dt = new Date(`${rem.adDate}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00`);
    if (Number.isNaN(dt.getTime())) return null;
    let triggerMs = dt.getTime() - leadMs;
    if (triggerMs <= now.getTime() && rem.repeat && rem.repeat !== 'none') {
      const nextDate = advanceAdDateStr(rem.adDate, rem.repeat);
      const dt2 = new Date(`${nextDate}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00`);
      if (!Number.isNaN(dt2.getTime())) {
        triggerMs = dt2.getTime() - leadMs;
      }
    }
    return triggerMs;
  }

  // BS or repeat daily fallback for native scheduling
  const todayBs = adToBs(now);
  if (rem.repeat === 'daily') {
    const candidate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh, mm, 0, 0);
    let triggerMs = candidate.getTime() - leadMs;
    if (triggerMs <= now.getTime()) triggerMs += 24 * 60 * 60_000;
    return triggerMs;
  }
  if (rem.bsMonth && rem.bsDay && rem.bsMonth === todayBs.month && rem.bsDay === todayBs.day) {
    const candidate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh, mm, 0, 0);
    return candidate.getTime() - leadMs;
  }
  return null;
}

function getReminderChannelNotifType(category: ReminderCategory): UnifiedNotificationType {
  if (category === 'payment') return 'payment_due_reminder';
  if (category === 'invoice') return 'invoice_reminder';
  return 'hisab_reminder';
}

function resolveReminderTargetModule(rem: AppReminder): NotificationTargetModule {
  if (rem.reminderModule && rem.reminderModule !== 'custom') return rem.reminderModule;
  if (rem.category === 'invoice') return 'invoice_maker';
  if (rem.category === 'payment' || rem.category === 'hisab') return 'reminders';
  return 'calendar';
}

function pushRemindersToNativeAndroid(reminders: AppReminder[]): void {
  if (typeof window === 'undefined') return;
  try {
    const bridge = (window as any).AndroidNotifications;
    if (typeof bridge?.syncAllRemindersJson !== 'function') return;
    const now = new Date();
    const payload = reminders
      .map((rem) => {
        const triggerAtMs = computeNextTriggerAtMs(rem, now);
        if (!triggerAtMs || !rem.enabled || rem.completed) return null;
        return {
          id: rem.id,
          title: rem.titleEn || rem.titleNe || 'Reminder',
          message: [
            rem.customerName,
            rem.notes || 'Scheduled reminder due now.',
            rem.pendingAmount && rem.pendingAmount > 0
              ? `Pending: Rs. ${rem.pendingAmount.toLocaleString('en-IN')}`
              : null,
          ]
            .filter(Boolean)
            .join(' • '),
          type: getReminderChannelNotifType(rem.category),
          relatedModule: resolveReminderTargetModule(rem),
          relatedRecordId: rem.relatedRecordId || rem.id,
          repeat: rem.repeat || 'none',
          triggerAtMs,
        };
      })
      .filter(Boolean);
    bridge.syncAllRemindersJson(JSON.stringify(payload));
  } catch {}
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
      pushRemindersToNativeAndroid(reminders);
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
      pushRemindersToNativeAndroid(reminders);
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
    return this.updateReminder(id, { snoozedUntil, enabled: true, completed: false });
  },

  markReminderCompleted(id: string): boolean {
    return this.updateReminder(id, {
      completed: true,
      completedAt: Date.now(),
      enabled: false,
      snoozedUntil: null,
    });
  },

  syncNativeReminders(): void {
    pushRemindersToNativeAndroid(this.getAllReminders());
  },

  consumePendingNativeReminderActions(): number {
    if (typeof window === 'undefined') return 0;
    try {
      const raw = (window as any).AndroidNotifications?.consumePendingActionsJson?.();
      if (!raw) return 0;
      const actions = JSON.parse(String(raw));
      if (!Array.isArray(actions) || actions.length === 0) return 0;
      let applied = 0;
      for (const act of actions) {
        const id = String(act?.reminderId || '').trim();
        if (!id) continue;
        if (act?.action === 'snooze') {
          if (this.snoozeReminder(id, Number(act?.minutes || 60))) applied += 1;
        } else if (act?.action === 'complete') {
          if (this.markReminderCompleted(id)) applied += 1;
        }
      }
      return applied;
    } catch {
      return 0;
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
      pushRemindersToNativeAndroid(filtered);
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
    if (target.enabled) {
      target.completed = false;
      target.completedAt = null;
    }
    target.snoozedUntil = null;
    target.updatedAt = Date.now();
    if (uid) target.ownerUid = uid;
    try {
      setStorageItem(getScopedRemindersKey(), JSON.stringify(reminders));
      pushRemindersToNativeAndroid(reminders);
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
      if (!rem.enabled || rem.completed) continue;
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
        const leadMinutes = Math.max(0, Number(rem.leadMinutes || 0));
        if (rem.repeat === 'daily') {
          const triggerMin = Math.max(0, targetMin - leadMinutes);
          if (nowMin < triggerMin) continue;
          isDue = !rem.adDate || todayAd >= rem.adDate;
        } else if (rem.dateType === 'AD' && rem.adDate) {
          const baseDt = new Date(`${rem.adDate}T00:00:00`);
          if (!Number.isNaN(baseDt.getTime())) {
            const targetDt = new Date(baseDt.getTime() + targetMin * 60_000 - leadMinutes * 60_000);
            isDue = nowMs >= targetDt.getTime();
          } else {
            isDue = todayAd >= rem.adDate && nowMin >= targetMin;
          }
        } else if (rem.bsMonth && rem.bsDay) {
          const triggerMin = Math.max(0, targetMin - leadMinutes);
          const yearMatch = !rem.bsYear || rem.bsYear === todayBs.year;
          isDue = yearMatch && rem.bsMonth === todayBs.month && rem.bsDay === todayBs.day && nowMin >= triggerMin;
        }
      }

      if (!isDue) continue;

      // Verify pending payment / invoice reminders against live records before notifying
      if (rem.category === 'payment' || rem.category === 'invoice') {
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
            completed: rem.repeat && rem.repeat !== 'none' ? false : true,
            completedAt: rem.repeat && rem.repeat !== 'none' ? null : nowMs,
            enabled: rem.repeat && rem.repeat !== 'none' ? true : false,
          });
          continue;
        }
      }

      const notifType: UnifiedNotificationType = getReminderChannelNotifType(rem.category);
      const targetModule: NotificationTargetModule = resolveReminderTargetModule(rem);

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
