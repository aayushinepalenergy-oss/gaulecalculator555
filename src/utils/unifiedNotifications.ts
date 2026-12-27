/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — COMPLETE UNIFIED NOTIFICATION ENGINE
 *
 * Single chronological notification inbox combining:
 * - Support Chat replies & status updates
 * - Hisab, Invoices & verified Payment Reminders
 * - Cloud Sync, Backup, Restore & Storage alerts
 * - Security & Account Governance alerts
 * - Official App & Super Admin Announcements
 * - Optional real-data Daily Summary
 *
 * Security & Safety Guarantees:
 * - Strict per-UID and Guest (`guest_*`) namespace isolation.
 * - `clearAllNotifications` strictly clears ONLY notification records/dismissals and
 *   NEVER modifies or deletes business ledgers, backups, or account data.
 * - Offline queue & retry with deterministic deduplication.
 * - Quiet hours, sound, vibration, and preview privacy respected.
 */

import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, isFirestoreNetworkDisabled } from '../firebase/config';
import {
  ApprovedNotificationType,
  NotificationDeliveryStatus,
  NotificationTargetModule,
  UnifiedNotificationItem,
  UnifiedNotificationSettings,
  UnifiedNotificationType,
  UserNotificationRecord,
  UserNotificationType,
} from '../types';
import { offlineRoomDb } from './offlineRoomDb';
import { isAndroidNativeWebView } from './androidBridge';

const STORAGE_NOTIFS_PREFIX = 'ghaule_unified_notifs_v1_';
const STORAGE_SETTINGS_PREFIX = 'ghaule_unified_notif_settings_v1_';
const STORAGE_DISMISSED_PREFIX = 'ghaule_unified_notif_dismissed_v1_';
const STORAGE_PENDING_OPS_PREFIX = 'ghaule_unified_notif_pending_ops_v1_';
const STORAGE_DAILY_SUMMARY_PREFIX = 'ghaule_unified_notif_daily_sum_v1_';
const LEGACY_READ_IDS_PREFIX = 'ghaule_read_notif_ids_v1_';
const MAX_LOCAL_NOTIFICATIONS = 200;

export const UNIFIED_NOTIFICATIONS_UPDATED_EVENT = 'ghaule-unified-notifications-updated';

export const APPROVED_NOTIFICATION_TYPES: readonly ApprovedNotificationType[] = [
  'admin_support_reply',
  'support_chat_message',
  'hisab_reminder',
  'payment_due_reminder',
  'invoice_reminder',
  'new_app_update',
  'new_features',
  'official_announcement',
  'admin_important_message',
  'daily_summary',
] as const;

export const DEFAULT_UNIFIED_NOTIFICATION_SETTINGS: UnifiedNotificationSettings = {
  masterEnabled: true,
  adminSupportReplyEnabled: true,
  supportChatMessageEnabled: true,
  hisabRemindersEnabled: true,
  paymentDueRemindersEnabled: true,
  invoiceRemindersEnabled: true,
  newAppUpdateEnabled: true,
  newFeaturesEnabled: true,
  officialAnnouncementEnabled: true,
  adminImportantMessageEnabled: true,
  dailySummaryEnabled: false,
  // Legacy mirrors
  supportReplyEnabled: true,
  paymentRemindersEnabled: true,
  adminAnnouncementsEnabled: true,
  dailySummaryTime: '20:00',
  soundEnabled: true,
  vibrationEnabled: true,
  quietHoursEnabled: false,
  quietHoursStart: '22:00',
  quietHoursEnd: '07:00',
  previewEnabled: true,
};

interface PendingNotifCloudOp {
  id: string;
  op: 'upsert' | 'mark_read' | 'delete';
  payload?: UnifiedNotificationItem;
  readAt?: number;
  createdAt: number;
}

const memoryStore = new Map<string, string>();
const listeners = new Set<() => void>();

function readStorage(key: string): string | null {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(key);
    }
  } catch {}
  return memoryStore.get(key) ?? null;
}

function writeStorage(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value);
      return;
    }
  } catch {}
  memoryStore.set(key, value);
}

function removeStorage(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key);
    }
  } catch {}
  memoryStore.delete(key);
}

export function resolveNotificationOwnerUid(explicitUid?: string | null): string {
  if (explicitUid && String(explicitUid).trim()) {
    return String(explicitUid).trim();
  }
  const testUid = (globalThis as any).__GHAULE_TEST_AUTH_UID__;
  if (typeof testUid === 'string' && testUid.trim()) {
    return testUid.trim();
  }
  const fbUid = auth?.currentUser?.uid;
  if (fbUid && !auth.currentUser?.isAnonymous) {
    return fbUid;
  }
  try {
    const raw = readStorage('ghaule_active_account');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.uid) return String(parsed.uid);
    }
  } catch {}
  if (fbUid) return fbUid;
  return 'guest_local';
}

function isOnline(): boolean {
  if ((globalThis as any).__GHAULE_OFFLINE_TEST__) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  try {
    if (typeof window !== 'undefined' && (window as any).AndroidSharedHisab?.isNetworkConnected?.() === false) {
      return false;
    }
  } catch {}
  return true;
}

function canSyncUserCloud(uid: string): boolean {
  return (
    Boolean(uid) &&
    !uid.startsWith('guest_') &&
    isOnline() &&
    !isFirestoreNetworkDisabled() &&
    auth?.currentUser?.uid === uid &&
    !auth.currentUser?.isAnonymous
  );
}

function emitNotificationsChanged(): void {
  listeners.forEach((cb) => {
    try {
      cb();
    } catch {}
  });
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(UNIFIED_NOTIFICATIONS_UPDATED_EVENT));
  }
}

export function subscribeNotificationStore(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

// ---------------------------------------------------------------------------
// SETTINGS & QUIET HOURS
// ---------------------------------------------------------------------------

export function canonicalizeApprovedNotificationType(
  type: UnifiedNotificationType | string | null | undefined
): ApprovedNotificationType | null {
  switch (type) {
    case 'admin_support_reply':
    case 'support_reply':
    case 'support_resolved':
    case 'support_status':
      return 'admin_support_reply';
    case 'support_chat_message':
    case 'support_message_received':
    case 'support_conversation_updated':
      return 'support_chat_message';
    case 'hisab_reminder':
      return 'hisab_reminder';
    case 'payment_due_reminder':
    case 'payment_reminder':
    case 'due_date_reminder':
    case 'pending_payment_reminder':
      return 'payment_due_reminder';
    case 'invoice_reminder':
      return 'invoice_reminder';
    case 'new_app_update':
    case 'new_version':
    case 'app_update':
      return 'new_app_update';
    case 'new_features':
    case 'new_feature':
    case 'new_calculator':
      return 'new_features';
    case 'official_announcement':
    case 'announcement':
    case 'maintenance':
      return 'official_announcement';
    case 'admin_important_message':
    case 'important_notice':
    case 'service_info':
    case 'account_notice':
      return 'admin_important_message';
    case 'daily_summary':
      return 'daily_summary';
    default:
      return null;
  }
}

export function isApprovedUserNotificationType(
  type: UnifiedNotificationType | string | null | undefined
): boolean {
  return canonicalizeApprovedNotificationType(type) !== null;
}

export function syncNativeNotificationPreferences(uidHint?: string | null): void {
  if (typeof window === 'undefined' || !isAndroidNativeWebView()) return;
  try {
    const uid = resolveNotificationOwnerUid(uidHint);
    const settings = getNotificationSettings(uid);
    const nativeBridge = (window as any).AndroidNotifications;
    if (typeof nativeBridge?.syncSettingsJson === 'function') {
      nativeBridge.syncSettingsJson(JSON.stringify({ uid, ...settings }));
    }
    if (typeof nativeBridge?.syncDailySummarySchedule === 'function') {
      nativeBridge.syncDailySummarySchedule(
        Boolean(settings.masterEnabled && settings.dailySummaryEnabled),
        String(settings.dailySummaryTime || '20:00')
      );
    }
  } catch {}
}

export function getNotificationSettings(uidHint?: string | null): UnifiedNotificationSettings {
  const uid = resolveNotificationOwnerUid(uidHint);
  try {
    const raw = readStorage(`${STORAGE_SETTINGS_PREFIX}${uid}`);
    if (!raw) return { ...DEFAULT_UNIFIED_NOTIFICATION_SETTINGS };
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_UNIFIED_NOTIFICATION_SETTINGS,
      ...parsed,
      adminSupportReplyEnabled:
        parsed.adminSupportReplyEnabled ?? parsed.supportReplyEnabled ?? true,
      supportChatMessageEnabled:
        parsed.supportChatMessageEnabled ?? parsed.supportReplyEnabled ?? true,
      hisabRemindersEnabled: parsed.hisabRemindersEnabled ?? true,
      paymentDueRemindersEnabled:
        parsed.paymentDueRemindersEnabled ?? parsed.paymentRemindersEnabled ?? true,
      invoiceRemindersEnabled:
        parsed.invoiceRemindersEnabled ?? parsed.hisabRemindersEnabled ?? true,
      newAppUpdateEnabled:
        parsed.newAppUpdateEnabled ?? parsed.adminAnnouncementsEnabled ?? true,
      newFeaturesEnabled:
        parsed.newFeaturesEnabled ?? parsed.adminAnnouncementsEnabled ?? true,
      officialAnnouncementEnabled:
        parsed.officialAnnouncementEnabled ?? parsed.adminAnnouncementsEnabled ?? true,
      adminImportantMessageEnabled:
        parsed.adminImportantMessageEnabled ?? parsed.adminAnnouncementsEnabled ?? true,
    };
  } catch {
    return { ...DEFAULT_UNIFIED_NOTIFICATION_SETTINGS };
  }
}

export function saveNotificationSettings(
  patch: Partial<UnifiedNotificationSettings>,
  uidHint?: string | null
): UnifiedNotificationSettings {
  const uid = resolveNotificationOwnerUid(uidHint);
  const current = getNotificationSettings(uid);
  const mergedPatch: Partial<UnifiedNotificationSettings> = { ...patch };

  if (typeof patch.supportReplyEnabled === 'boolean') {
    if (patch.adminSupportReplyEnabled === undefined) {
      mergedPatch.adminSupportReplyEnabled = patch.supportReplyEnabled;
    }
    if (patch.supportChatMessageEnabled === undefined) {
      mergedPatch.supportChatMessageEnabled = patch.supportReplyEnabled;
    }
  }
  if (typeof patch.paymentRemindersEnabled === 'boolean' && patch.paymentDueRemindersEnabled === undefined) {
    mergedPatch.paymentDueRemindersEnabled = patch.paymentRemindersEnabled;
  }
  if (typeof patch.adminAnnouncementsEnabled === 'boolean') {
    if (patch.officialAnnouncementEnabled === undefined) {
      mergedPatch.officialAnnouncementEnabled = patch.adminAnnouncementsEnabled;
    }
    if (patch.adminImportantMessageEnabled === undefined) {
      mergedPatch.adminImportantMessageEnabled = patch.adminAnnouncementsEnabled;
    }
    if (patch.newAppUpdateEnabled === undefined) {
      mergedPatch.newAppUpdateEnabled = patch.adminAnnouncementsEnabled;
    }
    if (patch.newFeaturesEnabled === undefined) {
      mergedPatch.newFeaturesEnabled = patch.adminAnnouncementsEnabled;
    }
  }

  const next: UnifiedNotificationSettings = {
    ...current,
    ...mergedPatch,
  };
  next.supportReplyEnabled = next.adminSupportReplyEnabled || next.supportChatMessageEnabled;
  next.paymentRemindersEnabled = next.paymentDueRemindersEnabled;
  next.adminAnnouncementsEnabled =
    next.officialAnnouncementEnabled ||
    next.adminImportantMessageEnabled ||
    next.newAppUpdateEnabled ||
    next.newFeaturesEnabled;

  writeStorage(`${STORAGE_SETTINGS_PREFIX}${uid}`, JSON.stringify(next));
  syncNativeNotificationPreferences(uid);
  emitNotificationsChanged();

  if (canSyncUserCloud(uid)) {
    void import('../firebase/syncEngine')
      .then(({ syncEngine }) =>
        syncEngine.pushItemChange(
          uid,
          'settings',
          'unified_notification_settings',
          {
            ...next,
            ownerUid: uid,
            updatedAt: Date.now(),
          },
          'set'
        )
      )
      .catch(() => {});
  }
  return next;
}

export function isCategoryEnabledForType(
  type: UnifiedNotificationType | string,
  settings: UnifiedNotificationSettings
): boolean {
  const canonical = canonicalizeApprovedNotificationType(type);
  if (!canonical) return false;
  if (!settings.masterEnabled) return false;

  switch (canonical) {
    case 'admin_support_reply':
      return settings.adminSupportReplyEnabled !== false;
    case 'support_chat_message':
      return settings.supportChatMessageEnabled !== false;
    case 'hisab_reminder':
      return settings.hisabRemindersEnabled !== false;
    case 'payment_due_reminder':
      return settings.paymentDueRemindersEnabled !== false;
    case 'invoice_reminder':
      return settings.invoiceRemindersEnabled !== false;
    case 'new_app_update':
      return settings.newAppUpdateEnabled !== false;
    case 'new_features':
      return settings.newFeaturesEnabled !== false;
    case 'official_announcement':
      return settings.officialAnnouncementEnabled !== false;
    case 'admin_important_message':
      return settings.adminImportantMessageEnabled !== false;
    case 'daily_summary':
      return Boolean(settings.dailySummaryEnabled);
    default:
      return false;
  }
}

function parseMinutesOfDay(hhmm: string): number {
  const match = String(hhmm || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return 0;
  const h = Math.min(23, Math.max(0, Number(match[1])));
  const m = Math.min(59, Math.max(0, Number(match[2])));
  return h * 60 + m;
}

export function isWithinQuietHours(
  settings: UnifiedNotificationSettings,
  nowDate = new Date()
): boolean {
  if (!settings.quietHoursEnabled) return false;
  const nowMin = nowDate.getHours() * 60 + nowDate.getMinutes();
  const startMin = parseMinutesOfDay(settings.quietHoursStart);
  const endMin = parseMinutesOfDay(settings.quietHoursEnd);
  if (startMin === endMin) return false;
  if (startMin < endMin) {
    return nowMin >= startMin && nowMin < endMin;
  }
  return nowMin >= startMin || nowMin < endMin;
}

function playNotificationAlertCue(settings: UnifiedNotificationSettings): void {
  if (typeof window === 'undefined') return;
  if (isWithinQuietHours(settings)) return;

  if (settings.vibrationEnabled && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate([45, 30, 45]);
    } catch {}
  }

  if (settings.soundEnabled) {
    try {
      const AudioCtxClass =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtxClass) {
        const ctx = new AudioCtxClass();
        if (ctx.state === 'suspended') {
          void ctx.resume().catch(() => {});
        }
        if (ctx.state === 'running') {
          const t = ctx.currentTime;
          [660, 880].forEach((freq, idx) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(freq, t + idx * 0.07);
            gain.gain.setValueAtTime(0.06, t + idx * 0.07);
            gain.gain.exponentialRampToValueAtTime(0.001, t + idx * 0.07 + 0.14);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(t + idx * 0.07);
            osc.stop(t + idx * 0.07 + 0.16);
          });
        }
      }
    } catch {}
  }
}

export function triggerOsNotificationIfPermitted(
  item: UnifiedNotificationItem,
  settings: UnifiedNotificationSettings
): boolean {
  if (typeof window === 'undefined') return false;
  if (isWithinQuietHours(settings)) return false;

  const title = item.title;
  const body = settings.previewEnabled
    ? item.message.slice(0, 140)
    : 'You have a new notification in GAULE Calculator.';

  if (isAndroidNativeWebView()) {
    try {
      const nativeBridge = (window as any).AndroidNotifications || (window as any).AndroidApp;
      if (typeof nativeBridge?.showRichNotification === 'function') {
        nativeBridge.showRichNotification(
          JSON.stringify({
            title,
            body,
            notificationId: item.notificationId,
            relatedModule: item.relatedModule || 'home',
            type: item.type,
            relatedRecordId: item.relatedRecordId || '',
            conversationId: item.conversationId || '',
          })
        );
        return true;
      }
      if (typeof nativeBridge?.showNotification === 'function') {
        nativeBridge.showNotification(title, body, item.notificationId, item.relatedModule || 'home');
        return true;
      }
    } catch {}
  }

  if ('Notification' in window && Notification.permission === 'granted') {
    try {
      const n = new Notification(title, {
        body,
        icon: '/gaule-logo-192.png',
        tag: item.notificationId,
      });
      n.onclick = () => {
        try {
          window.focus();
          window.dispatchEvent(
            new CustomEvent('ghaule-open-notification-item', { detail: { notificationId: item.notificationId } })
          );
          n.close();
        } catch {}
      };
      return true;
    } catch {}
  }
  return false;
}

// ---------------------------------------------------------------------------
// LOCAL SCOPED STORAGE & DISMISSALS
// ---------------------------------------------------------------------------

function getStoredLocalNotifications(uid: string): UnifiedNotificationItem[] {
  try {
    const raw = readStorage(`${STORAGE_NOTIFS_PREFIX}${uid}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && item.ownerUid === uid && !item.deleted);
  } catch {
    return [];
  }
}

function saveStoredLocalNotifications(uid: string, list: UnifiedNotificationItem[]): void {
  const now = Date.now();
  const pruned = list
    .filter((n) => n && n.ownerUid === uid && !n.deleted && (!n.expiryAt || n.expiryAt > now))
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, MAX_LOCAL_NOTIFICATIONS);
  writeStorage(`${STORAGE_NOTIFS_PREFIX}${uid}`, JSON.stringify(pruned));
}

function getDismissedNotificationIds(uid: string): Set<string> {
  try {
    const raw = readStorage(`${STORAGE_DISMISSED_PREFIX}${uid}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function addDismissedNotificationIds(uid: string, ids: string[]): void {
  if (ids.length === 0) return;
  const set = getDismissedNotificationIds(uid);
  ids.forEach((id) => {
    if (id) set.add(id);
  });
  const arr = Array.from(set).slice(-500);
  writeStorage(`${STORAGE_DISMISSED_PREFIX}${uid}`, JSON.stringify(arr));
}

function getPendingCloudOps(uid: string): PendingNotifCloudOp[] {
  try {
    const raw = readStorage(`${STORAGE_PENDING_OPS_PREFIX}${uid}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function savePendingCloudOps(uid: string, ops: PendingNotifCloudOp[]): void {
  writeStorage(`${STORAGE_PENDING_OPS_PREFIX}${uid}`, JSON.stringify(ops.slice(-150)));
}

function enqueueCloudOp(uid: string, op: PendingNotifCloudOp): void {
  if (!uid || uid.startsWith('guest_')) return;
  const existing = getPendingCloudOps(uid).filter((o) => !(o.id === op.id && o.op === op.op));
  existing.push(op);
  savePendingCloudOps(uid, existing);
}

export function getLegacyReadNotificationSet(uid: string): Set<string> {
  try {
    const raw = readStorage(`${LEGACY_READ_IDS_PREFIX}${uid}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function markLegacyReadIds(uid: string, ids: string[]): void {
  if (!uid || ids.length === 0) return;
  const existing = getLegacyReadNotificationSet(uid);
  ids.forEach((id) => {
    if (id) existing.add(id);
  });
  writeStorage(`${LEGACY_READ_IDS_PREFIX}${uid}`, JSON.stringify(Array.from(existing).slice(-500)));
}

// ---------------------------------------------------------------------------
// EMIT / CREATE UNIFIED NOTIFICATION
// ---------------------------------------------------------------------------

export interface EmitUnifiedNotificationInput {
  notificationId?: string;
  ownerUid?: string | null;
  title: string;
  message: string;
  type: UnifiedNotificationType;
  relatedModule?: NotificationTargetModule | string | null;
  relatedRecordId?: string | null;
  conversationId?: string | null;
  deliveryStatus?: NotificationDeliveryStatus;
  expiryAt?: number | null;
  scheduledAt?: number | null;
  dedupKey?: string;
  dedupWindowMs?: number;
  createdAt?: number;
  triggerAlertCue?: boolean;
  triggerOsPush?: boolean;
  suppressNativeBanner?: boolean;
  source?: 'local' | 'user_cloud' | 'admin_broadcast' | 'fcm';
  skipCloudWrite?: boolean;
}

export function toCloudUserNotificationDoc(item: UnifiedNotificationItem): Record<string, unknown> {
  return {
    notificationId: item.notificationId,
    ownerUid: item.ownerUid,
    title: item.title.slice(0, 160),
    message: item.message.slice(0, 2000),
    type: item.type,
    createdAt: item.createdAt,
    readAt: item.readAt ?? null,
    isRead: Boolean(item.isRead),
    relatedModule: item.relatedModule ?? null,
    relatedRecordId: item.relatedRecordId ?? null,
    conversationId: item.conversationId ?? null,
    deliveryStatus: item.deliveryStatus || 'sent',
    expiryAt: item.expiryAt ?? null,
  };
}

export function emitUnifiedNotification(input: EmitUnifiedNotificationInput): UnifiedNotificationItem | null {
  const canonicalType = canonicalizeApprovedNotificationType(input.type);
  if (!canonicalType) {
    return null;
  }
  const uid = resolveNotificationOwnerUid(input.ownerUid);
  const settings = getNotificationSettings(uid);
  if (!isCategoryEnabledForType(canonicalType, settings)) {
    return null;
  }

  const now = typeof input.createdAt === 'number' && input.createdAt > 0 ? input.createdAt : Date.now();
  if (input.expiryAt && input.expiryAt <= now) {
    return null;
  }

  const existing = getStoredLocalNotifications(uid);
  const dismissed = getDismissedNotificationIds(uid);

  if (input.notificationId && (dismissed.has(input.notificationId) || existing.some((n) => n.notificationId === input.notificationId))) {
    return null;
  }

  const dedupWindowMs = input.dedupWindowMs ?? 60_000;
  if (input.dedupKey) {
    const dup = existing.find(
      (n) => n.dedupKey === input.dedupKey && Math.abs(now - n.createdAt) <= dedupWindowMs
    );
    if (dup) {
      return dup;
    }
  }

  const notificationId =
    input.notificationId ||
    `unif_${now}_${Math.random().toString(36).slice(2, 8)}`;

  const item: UnifiedNotificationItem = {
    notificationId,
    ownerUid: uid,
    title: String(input.title || 'Notification').trim().slice(0, 160),
    message: String(input.message || '').trim().slice(0, 2000),
    type: canonicalType,
    createdAt: now,
    readAt: null,
    isRead: false,
    relatedModule: input.relatedModule ?? null,
    relatedRecordId: input.relatedRecordId ?? null,
    conversationId: input.conversationId ?? null,
    deliveryStatus: input.deliveryStatus || (isOnline() ? 'delivered' : 'pending'),
    expiryAt: input.expiryAt ?? null,
    scheduledAt: input.scheduledAt ?? null,
    dedupKey: input.dedupKey,
    source: input.source || (input.skipCloudWrite ? 'user_cloud' : 'local'),
  };

  saveStoredLocalNotifications(uid, [item, ...existing]);
  emitNotificationsChanged();

  if (input.triggerAlertCue !== false) {
    playNotificationAlertCue(settings);
  }
  if (input.triggerOsPush !== false && !input.suppressNativeBanner) {
    triggerOsNotificationIfPermitted(item, settings);
  }

  if (!input.skipCloudWrite && !uid.startsWith('guest_')) {
    const cloudPayload = toCloudUserNotificationDoc(item);
    if (canSyncUserCloud(uid)) {
      void setDoc(doc(db, 'users', uid, 'notifications', notificationId), cloudPayload, { merge: true }).catch(
        () => {
          enqueueCloudOp(uid, {
            id: notificationId,
            op: 'upsert',
            payload: item,
            createdAt: now,
          });
        }
      );
    } else {
      enqueueCloudOp(uid, {
        id: notificationId,
        op: 'upsert',
        payload: item,
        createdAt: now,
      });
    }
  }

  return item;
}

/**
 * Helper for Admin or Server-authorized writers to create a user-scoped Support Notification
 * directly under `users/{targetUid}/notifications/{notifId}`.
 */
export async function createCloudUserNotificationForTarget(params: {
  targetUid: string;
  notificationId?: string;
  title: string;
  message: string;
  type: UnifiedNotificationType;
  relatedModule?: NotificationTargetModule | string | null;
  relatedRecordId?: string | null;
  conversationId?: string | null;
  expiryAt?: number | null;
  createdAt?: number;
}): Promise<boolean> {
  if (!params.targetUid || params.targetUid.startsWith('guest_') || isFirestoreNetworkDisabled()) {
    return false;
  }
  const now = params.createdAt || Date.now();
  const notificationId =
    params.notificationId || `unif_${now}_${Math.random().toString(36).slice(2, 8)}`;
  const payload = toCloudUserNotificationDoc({
    notificationId,
    ownerUid: params.targetUid,
    title: params.title,
    message: params.message,
    type: params.type,
    createdAt: now,
    readAt: null,
    isRead: false,
    relatedModule: params.relatedModule ?? null,
    relatedRecordId: params.relatedRecordId ?? null,
    conversationId: params.conversationId ?? null,
    deliveryStatus: 'sent',
    expiryAt: params.expiryAt ?? null,
  });

  try {
    await setDoc(doc(db, 'users', params.targetUid, 'notifications', notificationId), payload, {
      merge: true,
    });
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// MERGE & SUBSCRIPTION (ONE SINGLE CHRONOLOGICAL LIST)
// ---------------------------------------------------------------------------

export function mapAdminTypeToUnified(type: UserNotificationType): ApprovedNotificationType {
  return canonicalizeApprovedNotificationType(type) || 'official_announcement';
}

export function isBroadcastTargetedToUid(
  n: UserNotificationRecord,
  uid: string,
  nowMs = Date.now()
): boolean {
  if (!n || !n.id) return false;
  if (n.scheduledAt && n.scheduledAt > nowMs) return false;
  if (n.expiresAt && n.expiresAt <= nowMs) return false;
  if (n.targetType === 'all' || n.targetUid === 'ALL') return true;
  if (!uid || uid.startsWith('guest_')) return false;
  if (n.targetUid === uid) return true;
  if (n.targetType === 'selected' && Array.isArray(n.targetUids) && n.targetUids.includes(uid)) {
    return true;
  }
  return false;
}

export function convertAdminBroadcastToUnified(
  n: UserNotificationRecord,
  uid: string,
  readIds: Set<string>
): UnifiedNotificationItem {
  const isSupportReply = /^fb_reply_/.test(n.id) || /^Support Reply/i.test(n.title);
  const ticketMatch = n.title.match(/TKT-\d{8}-[A-Z0-9]+/);
  const ticketId = ticketMatch ? ticketMatch[0] : null;
  const isRead = readIds.has(n.id) || n.deliveryStatus === 'read';

  return {
    notificationId: n.id,
    ownerUid: uid,
    title: n.title,
    message: n.message,
    type: isSupportReply ? 'admin_support_reply' : mapAdminTypeToUnified(n.type),
    createdAt: n.createdAt,
    readAt: isRead ? n.createdAt : null,
    isRead,
    relatedModule: isSupportReply ? 'support_chat' : 'home',
    relatedRecordId: ticketId,
    conversationId: ticketId,
    deliveryStatus: isRead ? 'read' : n.deliveryStatus || 'delivered',
    expiryAt: n.expiresAt ?? null,
    scheduledAt: n.scheduledAt ?? null,
    source: 'admin_broadcast',
  };
}

export function getMergedUnifiedNotifications(
  uidHint?: string | null,
  cloudUserNotifs: UnifiedNotificationItem[] = [],
  adminBroadcasts: UserNotificationRecord[] = []
): UnifiedNotificationItem[] {
  const uid = resolveNotificationOwnerUid(uidHint);
  const now = Date.now();
  const settings = getNotificationSettings(uid);
  const dismissed = getDismissedNotificationIds(uid);
  const legacyRead = getLegacyReadNotificationSet(uid);
  const pendingOps = getPendingCloudOps(uid);
  const pendingDeletedIds = new Set(pendingOps.filter((o) => o.op === 'delete').map((o) => o.id));
  const pendingReadMap = new Map(
    pendingOps.filter((o) => o.op === 'mark_read').map((o) => [o.id, o.readAt || now])
  );

  const merged = new Map<string, UnifiedNotificationItem>();

  // 1. Local scoped items (strictly filtered to canonical approved types)
  for (const item of getStoredLocalNotifications(uid)) {
    const canonical = canonicalizeApprovedNotificationType(item.type);
    if (!canonical) continue;
    if (dismissed.has(item.notificationId) || pendingDeletedIds.has(item.notificationId)) continue;
    if (item.expiryAt && item.expiryAt <= now) continue;
    if (item.scheduledAt && item.scheduledAt > now) continue;
    const isRead = item.isRead || legacyRead.has(item.notificationId) || pendingReadMap.has(item.notificationId);
    merged.set(item.notificationId, {
      ...item,
      type: canonical,
      isRead,
      readAt: item.readAt || pendingReadMap.get(item.notificationId) || (isRead ? item.createdAt : null),
    });
  }

  // 2. Cloud per-user items (`users/{uid}/notifications`)
  for (const item of cloudUserNotifs) {
    if (!item || !item.notificationId) continue;
    const canonical = canonicalizeApprovedNotificationType(item.type);
    if (!canonical) continue;
    if (item.ownerUid && item.ownerUid !== uid) continue;
    if (item.deleted || dismissed.has(item.notificationId) || pendingDeletedIds.has(item.notificationId)) continue;
    if (item.expiryAt && item.expiryAt <= now) continue;
    if (item.scheduledAt && item.scheduledAt > now) continue;

    const existing = merged.get(item.notificationId);
    const isRead =
      Boolean(item.isRead) ||
      Boolean(existing?.isRead) ||
      legacyRead.has(item.notificationId) ||
      pendingReadMap.has(item.notificationId);
    const readAt =
      item.readAt ??
      existing?.readAt ??
      pendingReadMap.get(item.notificationId) ??
      (isRead ? item.createdAt : null);

    merged.set(item.notificationId, {
      ...item,
      type: canonical,
      ownerUid: uid,
      isRead,
      readAt,
      deliveryStatus: isRead ? 'read' : item.deliveryStatus || 'delivered',
      source: 'user_cloud',
    });
  }

  // 3. Admin announcements & broadcasts (`user_notifications`)
  for (const b of adminBroadcasts) {
    if (!isBroadcastTargetedToUid(b, uid, now)) continue;
    if (dismissed.has(b.id) || pendingDeletedIds.has(b.id)) continue;
    const converted = convertAdminBroadcastToUnified(b, uid, legacyRead);
    if (!isCategoryEnabledForType(converted.type, settings)) continue;
    const existing = merged.get(b.id);
    if (existing) {
      const isRead = existing.isRead || converted.isRead || pendingReadMap.has(b.id);
      merged.set(b.id, {
        ...existing,
        isRead,
        readAt: existing.readAt ?? converted.readAt ?? pendingReadMap.get(b.id) ?? null,
      });
    } else {
      merged.set(b.id, converted);
    }
  }

  return Array.from(merged.values()).sort((a, b) => b.createdAt - a.createdAt);
}

export async function flushPendingNotificationCloudOps(uidHint?: string | null): Promise<number> {
  const uid = resolveNotificationOwnerUid(uidHint);
  if (!canSyncUserCloud(uid)) return 0;
  const ops = getPendingCloudOps(uid);
  if (ops.length === 0) return 0;

  const remaining: PendingNotifCloudOp[] = [];
  let flushed = 0;
  for (const op of ops) {
    try {
      const ref = doc(db, 'users', uid, 'notifications', op.id);
      if (op.op === 'upsert' && op.payload) {
        await setDoc(ref, toCloudUserNotificationDoc(op.payload), { merge: true });
      } else if (op.op === 'mark_read') {
        await setDoc(
          ref,
          {
            isRead: true,
            readAt: op.readAt || Date.now(),
            deliveryStatus: 'read',
          },
          { merge: true }
        );
      } else if (op.op === 'delete') {
        await deleteDoc(ref);
      }
      flushed += 1;
    } catch {
      remaining.push(op);
    }
  }
  savePendingCloudOps(uid, remaining);
  return flushed;
}

export function subscribeUserCloudNotifications(
  uid: string,
  onData: (items: UnifiedNotificationItem[]) => void
): () => void {
  if (!uid || uid.startsWith('guest_') || !isOnline() || isFirestoreNetworkDisabled() || auth?.currentUser?.uid !== uid) {
    onData([]);
    return () => {};
  }

  const q = query(
    collection(db, 'users', uid, 'notifications'),
    orderBy('createdAt', 'desc'),
    limit(150)
  );

  let fallbackUnsub: (() => void) | null = null;
  const unsub = onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => {
        const raw = d.data() || {};
        return {
          notificationId: String(raw.notificationId || d.id),
          ownerUid: String(raw.ownerUid || uid),
          title: String(raw.title || ''),
          message: String(raw.message || ''),
          type: (raw.type || 'announcement') as UnifiedNotificationType,
          createdAt: Number(raw.createdAt || Date.now()),
          readAt: typeof raw.readAt === 'number' ? raw.readAt : null,
          isRead: Boolean(raw.isRead),
          relatedModule: raw.relatedModule ?? null,
          relatedRecordId: raw.relatedRecordId ?? null,
          conversationId: raw.conversationId ?? null,
          deliveryStatus: (raw.deliveryStatus || 'delivered') as NotificationDeliveryStatus,
          expiryAt: typeof raw.expiryAt === 'number' ? raw.expiryAt : null,
          source: 'user_cloud' as const,
        } as UnifiedNotificationItem;
      });
      onData(list);
    },
    (err) => {
      if (/index/i.test(String(err?.message || ''))) {
        const q2 = query(collection(db, 'users', uid, 'notifications'), limit(150));
        fallbackUnsub = onSnapshot(
          q2,
          (snap2) => {
            const list = snap2.docs
              .map((d) => d.data() as UnifiedNotificationItem)
              .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
            onData(list);
          },
          () => onData([])
        );
      } else {
        onData([]);
      }
    }
  );

  return () => {
    unsub();
    if (fallbackUnsub) fallbackUnsub();
  };
}

// ---------------------------------------------------------------------------
// BASIC USER ACTIONS: MARK READ, MARK ALL READ, DELETE, CLEAR ALL
// ---------------------------------------------------------------------------

export async function markUnifiedNotificationRead(
  notificationId: string,
  uidHint?: string | null
): Promise<void> {
  const uid = resolveNotificationOwnerUid(uidHint);
  if (!notificationId) return;
  const now = Date.now();

  const localList = getStoredLocalNotifications(uid);
  let changedLocal = false;
  const nextLocal = localList.map((item) => {
    if (item.notificationId === notificationId && !item.isRead) {
      changedLocal = true;
      return {
        ...item,
        isRead: true,
        readAt: now,
        deliveryStatus: 'read' as const,
      };
    }
    return item;
  });
  if (changedLocal) {
    saveStoredLocalNotifications(uid, nextLocal);
  }
  markLegacyReadIds(uid, [notificationId]);
  emitNotificationsChanged();

  if (!uid.startsWith('guest_')) {
    if (canSyncUserCloud(uid)) {
      const localMatch = nextLocal.find((n) => n.notificationId === notificationId);
      try {
        await setDoc(
          doc(db, 'users', uid, 'notifications', notificationId),
          localMatch
            ? toCloudUserNotificationDoc(localMatch)
            : { isRead: true, readAt: now, deliveryStatus: 'read' },
          { merge: true }
        );
      } catch {
        enqueueCloudOp(uid, { id: notificationId, op: 'mark_read', readAt: now, createdAt: now });
      }
    } else {
      enqueueCloudOp(uid, { id: notificationId, op: 'mark_read', readAt: now, createdAt: now });
    }
  }
}

export async function markAllUnifiedNotificationsRead(
  visibleIds: string[],
  uidHint?: string | null
): Promise<void> {
  const uid = resolveNotificationOwnerUid(uidHint);
  const now = Date.now();
  const idSet = new Set(visibleIds);
  const localList = getStoredLocalNotifications(uid);
  const unreadCloudIds: string[] = [];

  const nextLocal = localList.map((item) => {
    if (!item.isRead || idSet.has(item.notificationId)) {
      if (!item.isRead) unreadCloudIds.push(item.notificationId);
      return {
        ...item,
        isRead: true,
        readAt: item.readAt || now,
        deliveryStatus: 'read' as const,
      };
    }
    return item;
  });
  saveStoredLocalNotifications(uid, nextLocal);
  markLegacyReadIds(uid, [...visibleIds, ...localList.map((n) => n.notificationId)]);
  emitNotificationsChanged();

  const allToMark = Array.from(new Set([...visibleIds, ...unreadCloudIds]));
  if (!uid.startsWith('guest_') && allToMark.length > 0) {
    if (canSyncUserCloud(uid)) {
      try {
        const snap = await getDocs(collection(db, 'users', uid, 'notifications'));
        const batch = writeBatch(db);
        let ops = 0;
        snap.docs.forEach((d) => {
          const data = d.data() || {};
          if (!data.isRead) {
            batch.set(
              d.ref,
              { isRead: true, readAt: now, deliveryStatus: 'read' },
              { merge: true }
            );
            ops += 1;
          }
        });
        if (ops > 0) await batch.commit();
      } catch {
        allToMark.forEach((id) => {
          enqueueCloudOp(uid, { id, op: 'mark_read', readAt: now, createdAt: now });
        });
      }
    } else {
      allToMark.forEach((id) => {
        enqueueCloudOp(uid, { id, op: 'mark_read', readAt: now, createdAt: now });
      });
    }
  }
}

export async function deleteSingleUnifiedNotification(
  notificationId: string,
  uidHint?: string | null
): Promise<void> {
  const uid = resolveNotificationOwnerUid(uidHint);
  if (!notificationId) return;

  const localList = getStoredLocalNotifications(uid);
  saveStoredLocalNotifications(
    uid,
    localList.filter((n) => n.notificationId !== notificationId)
  );
  addDismissedNotificationIds(uid, [notificationId]);
  emitNotificationsChanged();

  if (!uid.startsWith('guest_')) {
    if (canSyncUserCloud(uid)) {
      try {
        await deleteDoc(doc(db, 'users', uid, 'notifications', notificationId));
      } catch {
        enqueueCloudOp(uid, { id: notificationId, op: 'delete', createdAt: Date.now() });
      }
    } else {
      enqueueCloudOp(uid, { id: notificationId, op: 'delete', createdAt: Date.now() });
    }
  }
}

/**
 * Clears ONLY the user's notification list & broadcast dismissals.
 * NEVER touches Hisab, Khata, Milk, Pasal, Reminders, Backups, Sync queues, or Account Data Deletion.
 */
export async function clearAllUnifiedNotifications(
  visibleIds: string[],
  uidHint?: string | null
): Promise<void> {
  const uid = resolveNotificationOwnerUid(uidHint);
  const localIds = getStoredLocalNotifications(uid).map((n) => n.notificationId);
  const allIds = Array.from(new Set([...localIds, ...visibleIds])).filter(Boolean);

  writeStorage(`${STORAGE_NOTIFS_PREFIX}${uid}`, '[]');
  addDismissedNotificationIds(uid, allIds);
  emitNotificationsChanged();

  if (!uid.startsWith('guest_')) {
    if (canSyncUserCloud(uid)) {
      try {
        const snap = await getDocs(collection(db, 'users', uid, 'notifications'));
        if (!snap.empty) {
          for (let i = 0; i < snap.docs.length; i += 250) {
            const batch = writeBatch(db);
            snap.docs.slice(i, i + 250).forEach((d) => batch.delete(d.ref));
            await batch.commit();
          }
        }
      } catch {
        allIds.forEach((id) => {
          enqueueCloudOp(uid, { id, op: 'delete', createdAt: Date.now() });
        });
      }
    } else {
      allIds.forEach((id) => {
        enqueueCloudOp(uid, { id, op: 'delete', createdAt: Date.now() });
      });
    }
  }
}

export function clearNotificationMemoryCachesForUid(uid: string): void {
  if (!uid) return;
  removeStorage(`${STORAGE_NOTIFS_PREFIX}${uid}`);
  removeStorage(`${STORAGE_DISMISSED_PREFIX}${uid}`);
  removeStorage(`${STORAGE_PENDING_OPS_PREFIX}${uid}`);
  removeStorage(`${STORAGE_DAILY_SUMMARY_PREFIX}${uid}`);
  removeStorage(`${LEGACY_READ_IDS_PREFIX}${uid}`);
  emitNotificationsChanged();
}

// ---------------------------------------------------------------------------
// VERIFIED PENDING PAYMENT & DAILY SUMMARY HELPERS (REAL RECORDS ONLY)
// ---------------------------------------------------------------------------

function readJsonArraySafe(key: string): any[] {
  try {
    const raw = readStorage(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function resolvePrefixForUid(uid: string): string {
  if (!uid || uid.startsWith('guest_')) {
    return uid && uid !== 'guest_local' ? `ghaule_gst_${uid}_` : 'ghaule_guest_';
  }
  return `ghaule_u_${uid}_`;
}

function readDeduplicatedArraysByKey(keys: string[]): any[] {
  const seenIds = new Set<string>();
  const out: any[] = [];
  for (const key of keys) {
    const arr = readJsonArraySafe(key);
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const id = item.id ? String(item.id) : '';
      if (id) {
        if (seenIds.has(id)) continue;
        seenIds.add(id);
      }
      out.push(item);
    }
  }
  return out;
}

function getPasalCollectionsForPrefix(prefix: string): { customers: any[]; orders: any[] } {
  const shops = readJsonArraySafe(`${prefix}hamro_pasal_shops`);
  const customerKeys = shops.map((s) => `${prefix}hamro_pasal_customers_${s?.id}`).filter(Boolean);
  const orderKeys = shops.map((s) => `${prefix}hamro_pasal_orders_${s?.id}`).filter(Boolean);
  customerKeys.push(`${prefix}pasal_customers`);
  orderKeys.push(`${prefix}pasal_orders`);
  return {
    customers: readDeduplicatedArraysByKey(customerKeys),
    orders: readDeduplicatedArraysByKey(orderKeys),
  };
}

export function computeRealBusinessSnapshotForUid(uidHint?: string | null): {
  todayTransactionsCount: number;
  verifiedPendingDueAmount: number;
  pendingCustomersCount: number;
  activeRemindersCount: number;
  pendingSyncCount: number;
} {
  const uid = resolveNotificationOwnerUid(uidHint);
  const prefix = resolvePrefixForUid(uid);
  const todayIso = new Date().toISOString().slice(0, 10);

  let todayTransactionsCount = 0;
  let verifiedPendingDueAmount = 0;
  let pendingCustomersCount = 0;

  // 1. Milk Management ledgers & payments (real app keys + fallback keys)
  const milkCustomers = readDeduplicatedArraysByKey([
    `ghaule_milk_customers_v2_${uid}`,
    `${prefix}milk_customers`,
  ]);
  const milkDaily = readDeduplicatedArraysByKey([
    `ghaule_milk_daily_records_v2_${uid}`,
    `${prefix}milk_daily_records`,
  ]);
  const milkPayments = readDeduplicatedArraysByKey([
    `ghaule_milk_payments_v2_${uid}`,
    `${prefix}milk_payments`,
  ]);

  const todayMilk = milkDaily.filter(
    (r) => String(r?.date || r?.adDate || '').slice(0, 10) === todayIso || (r?.createdAt && new Date(r.createdAt).toISOString().slice(0, 10) === todayIso)
  );
  todayTransactionsCount += todayMilk.length;

  const milkLedgerByCustomer = new Map<string, number>();
  for (const r of milkDaily) {
    const cid = String(r?.customerId || '');
    if (!cid) continue;
    const amt = Number(r?.totalAmount ?? r?.amount ?? 0);
    if (Number.isFinite(amt) && amt > 0) {
      milkLedgerByCustomer.set(cid, (milkLedgerByCustomer.get(cid) || 0) + amt);
    }
  }
  for (const pay of milkPayments) {
    const cid = String(pay?.customerId || '');
    if (!cid) continue;
    const paid = Number(pay?.amount || 0);
    if (Number.isFinite(paid) && paid > 0) {
      milkLedgerByCustomer.set(cid, (milkLedgerByCustomer.get(cid) || 0) - paid);
    }
    if (String(pay?.date || '').slice(0, 10) === todayIso) {
      todayTransactionsCount += 1;
    }
  }
  for (const c of milkCustomers) {
    const net = (milkLedgerByCustomer.get(String(c?.id || '')) || 0) + Number(c?.openingBalance || 0);
    if (net > 0.01) {
      verifiedPendingDueAmount += net;
      pendingCustomersCount += 1;
    }
  }

  // 2. Hamro Pasal customers / orders
  const { customers: pasalCustomers, orders: pasalOrders } = getPasalCollectionsForPrefix(prefix);
  const pasalCustomerIds = new Set<string>();
  for (const c of pasalCustomers) {
    if (c?.id) pasalCustomerIds.add(String(c.id));
    const due = Number(c?.outstandingBalance ?? c?.dueAmount ?? c?.pendingAmount ?? c?.balance ?? 0);
    if (Number.isFinite(due) && due > 0.01) {
      verifiedPendingDueAmount += due;
      pendingCustomersCount += 1;
    }
  }
  for (const o of pasalOrders) {
    if (new Date(Number(o?.createdAt || 0)).toISOString().slice(0, 10) === todayIso) {
      todayTransactionsCount += 1;
    }
    if (o?.customerId && pasalCustomerIds.has(String(o.customerId))) continue;
    const remaining = Number(
      o?.remainingDue ??
        o?.remainingAmount ??
        o?.dueAmount ??
        Math.max(0, Number(o?.totalBill || 0) - Number(o?.amountReceived || 0))
    );
    if (Number.isFinite(remaining) && remaining > 0.01) {
      verifiedPendingDueAmount += remaining;
    }
  }

  // 3. Khata Customers & Byaj Ledger
  const khataCustomers = readJsonArraySafe(`${prefix}customers`);
  for (const c of khataCustomers) {
    const bal = Number(c?.balance ?? c?.dueAmount ?? 0);
    if (Number.isFinite(bal) && bal > 0.01) {
      verifiedPendingDueAmount += bal;
      pendingCustomersCount += 1;
    }
  }
  const byajEntries = readJsonArraySafe(`${prefix}byaj_ledger`);
  for (const b of byajEntries) {
    const ts = Number(b?.createdAt || 0);
    if (ts > 0 && new Date(ts).toISOString().slice(0, 10) === todayIso) {
      todayTransactionsCount += 1;
    }
  }

  // 4. Car Bookings
  const carBookings = readDeduplicatedArraysByKey([
    `${prefix}car_booking_records`,
    `${prefix}car_bookings`,
  ]);
  for (const cb of carBookings) {
    if (cb?.bookingStatus === 'cancelled') continue;
    const rem = Number(cb?.remainingBalance ?? 0);
    if (Number.isFinite(rem) && rem > 0.01) {
      verifiedPendingDueAmount += rem;
      pendingCustomersCount += 1;
    }
    if (new Date(Number(cb?.createdAt || 0)).toISOString().slice(0, 10) === todayIso) {
      todayTransactionsCount += 1;
    }
  }

  // 5. Calculation history today
  const calcHistory = readJsonArraySafe(`${prefix}calc_history`);
  for (const h of calcHistory) {
    const ts = Number(h?.timestamp || h?.createdAt || 0);
    if (ts > 0 && new Date(ts).toISOString().slice(0, 10) === todayIso) {
      todayTransactionsCount += 1;
    }
  }

  // 6. Active Reminders & Pending Cloud Sync
  const reminders = readJsonArraySafe(`${prefix}app_reminders`);
  const activeRemindersCount = reminders.filter((r) => r && r.enabled !== false).length;

  const roomCounts = uid && !uid.startsWith('guest_') ? offlineRoomDb.getCounts(uid) : { pending: 0, failed: 0 };
  const pendingSyncCount = (roomCounts.pending || 0) + (roomCounts.failed || 0);

  return {
    todayTransactionsCount,
    verifiedPendingDueAmount: Math.round(verifiedPendingDueAmount * 100) / 100,
    pendingCustomersCount,
    activeRemindersCount,
    pendingSyncCount,
  };
}

/**
 * Verifies against live stored records that a pending due actually exists (> 0)
 * before emitting a Customer Payment / Pending Payment Reminder.
 */
export function verifyModulePendingDueExists(
  uidHint: string | null | undefined,
  module: NotificationTargetModule | string | undefined,
  recordId?: string
): { hasPendingDue: boolean; amount: number } {
  const uid = resolveNotificationOwnerUid(uidHint);
  const prefix = resolvePrefixForUid(uid);

  if (module === 'car_booking') {
    const bookings = readDeduplicatedArraysByKey([
      `${prefix}car_booking_records`,
      `${prefix}car_bookings`,
    ]);
    if (recordId) {
      const target = bookings.find((b) => b?.id === recordId);
      if (!target || target.bookingStatus === 'cancelled') return { hasPendingDue: false, amount: 0 };
      const rem = Number(target.remainingBalance || 0);
      return { hasPendingDue: rem > 0.01, amount: rem };
    }
    const total = bookings.reduce((s, b) => (b?.bookingStatus !== 'cancelled' ? s + Math.max(0, Number(b?.remainingBalance || 0)) : s), 0);
    return { hasPendingDue: total > 0.01, amount: total };
  }

  if (module === 'milk_management') {
    const customers = readDeduplicatedArraysByKey([
      `ghaule_milk_customers_v2_${uid}`,
      `${prefix}milk_customers`,
    ]);
    const daily = readDeduplicatedArraysByKey([
      `ghaule_milk_daily_records_v2_${uid}`,
      `${prefix}milk_daily_records`,
    ]);
    const payments = readDeduplicatedArraysByKey([
      `ghaule_milk_payments_v2_${uid}`,
      `${prefix}milk_payments`,
    ]);
    if (recordId) {
      const cust = customers.find((c) => c?.id === recordId);
      if (!cust) return { hasPendingDue: false, amount: 0 };
      const billed = daily
        .filter((d) => d?.customerId === recordId)
        .reduce((s, d) => s + Number(d?.totalAmount ?? d?.amount ?? 0), 0);
      const paid = payments
        .filter((p) => p?.customerId === recordId)
        .reduce((s, p) => s + Number(p?.amount ?? 0), 0);
      const net = billed + Number(cust?.openingBalance || 0) - paid;
      return { hasPendingDue: net > 0.01, amount: Math.max(0, net) };
    }
  }

  if (module === 'hamro_pasal') {
    const { customers } = getPasalCollectionsForPrefix(prefix);
    if (recordId) {
      const cust = customers.find((c) => c?.id === recordId);
      const due = Number(cust?.outstandingBalance ?? cust?.dueAmount ?? cust?.pendingAmount ?? cust?.balance ?? 0);
      return { hasPendingDue: due > 0.01, amount: due };
    }
  }

  if (module === 'khata') {
    const customers = readJsonArraySafe(`${prefix}customers`);
    if (recordId) {
      const cust = customers.find((c) => c?.id === recordId);
      const bal = Number(cust?.balance ?? cust?.dueAmount ?? 0);
      return { hasPendingDue: bal > 0.01, amount: bal };
    }
  }

  const snap = computeRealBusinessSnapshotForUid(uid);
  return {
    hasPendingDue: snap.verifiedPendingDueAmount > 0.01,
    amount: snap.verifiedPendingDueAmount,
  };
}

/**
 * Generates an optional Daily Summary notification strictly from real stored records.
 * Never fabricates activity when no records exist, and respects user's preferred time.
 */
export function maybeGenerateDailySummaryNotification(
  uidHint?: string | null,
  now = new Date()
): UnifiedNotificationItem | null {
  const uid = resolveNotificationOwnerUid(uidHint);
  const settings = getNotificationSettings(uid);
  if (!settings.masterEnabled || !settings.dailySummaryEnabled) return null;

  const targetMinutes = parseMinutesOfDay(settings.dailySummaryTime || '20:00');
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  if (currentMinutes < targetMinutes) return null;

  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
  if (readStorage(`${STORAGE_DAILY_SUMMARY_PREFIX}${uid}`) === todayKey) {
    return null;
  }

  const snap = computeRealBusinessSnapshotForUid(uid);
  if (
    snap.todayTransactionsCount === 0 &&
    snap.verifiedPendingDueAmount <= 0 &&
    snap.activeRemindersCount === 0
  ) {
    // Do not generate empty or fabricated daily summaries
    return null;
  }

  const parts: string[] = [];
  if (snap.todayTransactionsCount > 0) {
    parts.push(`${snap.todayTransactionsCount} today's transaction(s)`);
  }
  if (snap.verifiedPendingDueAmount > 0) {
    parts.push(
      `Rs. ${snap.verifiedPendingDueAmount.toLocaleString('en-IN')} verified pending across ${snap.pendingCustomersCount} account(s)`
    );
  }
  if (snap.activeRemindersCount > 0) {
    parts.push(`${snap.activeRemindersCount} active reminder(s)`);
  }

  writeStorage(`${STORAGE_DAILY_SUMMARY_PREFIX}${uid}`, todayKey);

  return emitUnifiedNotification({
    notificationId: `daily_sum_${uid}_${todayKey}`,
    ownerUid: uid,
    title: 'Daily Hisab Summary',
    message: parts.join(' • '),
    type: 'daily_summary',
    relatedModule: 'notebook',
    dedupKey: `daily_sum_${uid}_${todayKey}`,
    dedupWindowMs: 20 * 60 * 60 * 1000,
    createdAt: now.getTime(),
  });
}
