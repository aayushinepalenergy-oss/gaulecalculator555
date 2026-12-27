/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Firebase Cloud Messaging (FCM) Web & Native Android Manager
 *
 * Registers browser or Android APK FCM push tokens under `users/{uid}/fcmTokens/{tokenId}`
 * when supported & permitted, subscribes Android devices to `gaule_announcements`,
 * and routes foreground push payloads into the single Unified Notification list.
 */

import { doc, deleteDoc, setDoc } from 'firebase/firestore';
import { getMessaging, getToken, isSupported, onMessage } from 'firebase/messaging';
import { app, auth, db, firebaseConfig, isFirestoreNetworkDisabled } from './config';
import { isAndroidNativeWebView } from '../utils/androidBridge';
import {
  canonicalizeApprovedNotificationType,
  emitUnifiedNotification,
  getNotificationSettings,
} from '../utils/unifiedNotifications';
import {
  acknowledgeNoticeDelivery,
  getLocalInstallationState,
  registerOrSyncInstallation,
} from '../utils/installationManager';
import { NotificationTargetModule, UnifiedNotificationType } from '../types';

const FCM_TOKEN_CACHE_PREFIX = 'ghaule_fcm_token_v1_';

function hashTokenId(token: string, prefix: 'web' | 'android' = 'web'): string {
  let h = 2166136261;
  for (let i = 0; i < token.length; i += 1) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${prefix}_${(h >>> 0).toString(36)}_${token.slice(0, 12).replace(/[^a-zA-Z0-9_-]/g, '')}`;
}

export async function isWebFcmAvailable(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  if (isAndroidNativeWebView()) return false;
  if (!('Notification' in window) || !('serviceWorker' in navigator)) return false;
  try {
    return await isSupported();
  } catch {
    return false;
  }
}

export async function registerFcmTokenForUser(
  uid: string,
  options?: { requestPermission?: boolean }
): Promise<string | null> {
  if (!uid || uid.startsWith('guest_')) return null;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
  if (isFirestoreNetworkDisabled() || auth?.currentUser?.uid !== uid || auth.currentUser?.isAnonymous) {
    return null;
  }

  const settings = getNotificationSettings(uid);
  if (!settings.masterEnabled) return null;

  // Native Android APK path via AndroidNotificationsBridge
  if (isAndroidNativeWebView()) {
    try {
      const nativeBridge = (window as any).AndroidNotifications;
      nativeBridge?.subscribeToAnnouncementTopic?.();
      const nativeToken = String(nativeBridge?.getFcmToken?.() || '').trim();
      if (!nativeToken) return null;
      const tokenId = hashTokenId(nativeToken, 'android');
      await setDoc(
        doc(db, 'users', uid, 'fcmTokens', tokenId),
        {
          tokenId,
          token: nativeToken,
          ownerUid: uid,
          platform: 'android',
          updatedAt: Date.now(),
        },
        { merge: true }
      );
      try {
        localStorage.setItem(`${FCM_TOKEN_CACHE_PREFIX}${uid}`, JSON.stringify({ tokenId, token: nativeToken }));
      } catch {}
      void registerOrSyncInstallation({
        uid,
        isGuest: false,
        fcmToken: nativeToken,
        force: false,
      }).catch(() => {});
      return nativeToken;
    } catch {
      return null;
    }
  }

  const supported = await isWebFcmAvailable();
  if (!supported) return null;

  try {
    if (Notification.permission === 'default' && options?.requestPermission) {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') return null;
    }
    if (Notification.permission !== 'granted') {
      return null;
    }

    const vapidKey =
      (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_FIREBASE_VAPID_KEY) ||
      undefined;

    const swParams = new URLSearchParams({
      apiKey: String((firebaseConfig as any).apiKey || ''),
      authDomain: String((firebaseConfig as any).authDomain || ''),
      projectId: String((firebaseConfig as any).projectId || ''),
      storageBucket: String((firebaseConfig as any).storageBucket || ''),
      messagingSenderId: String((firebaseConfig as any).messagingSenderId || ''),
      appId: String((firebaseConfig as any).appId || ''),
    });

    const swReg = await navigator.serviceWorker
      .register(`/firebase-messaging-sw.js?${swParams.toString()}`, {
        scope: '/firebase-cloud-messaging-push-scope',
      })
      .catch(() => undefined);

    const messaging = getMessaging(app);
    const token = await getToken(messaging, {
      ...(vapidKey ? { vapidKey } : {}),
      ...(swReg ? { serviceWorkerRegistration: swReg } : {}),
    }).catch(() => '');

    if (!token) return null;

    const tokenId = hashTokenId(token, 'web');
    await setDoc(
      doc(db, 'users', uid, 'fcmTokens', tokenId),
      {
        tokenId,
        token,
        ownerUid: uid,
        platform: 'web',
        updatedAt: Date.now(),
      },
      { merge: true }
    );

    try {
      localStorage.setItem(`${FCM_TOKEN_CACHE_PREFIX}${uid}`, JSON.stringify({ tokenId, token }));
    } catch {}

    void registerOrSyncInstallation({
      uid,
      isGuest: false,
      fcmToken: token,
      force: false,
    }).catch(() => {});

    return token;
  } catch {
    return null;
  }
}

export async function unregisterFcmTokenForUser(uid: string): Promise<void> {
  if (!uid || uid.startsWith('guest_')) return;
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(`${FCM_TOKEN_CACHE_PREFIX}${uid}`) : null;
    if (!raw) return;
    const parsed = JSON.parse(raw);
    const tokenId = String(parsed?.tokenId || '');
    localStorage.removeItem(`${FCM_TOKEN_CACHE_PREFIX}${uid}`);
    if (tokenId && auth?.currentUser?.uid === uid && !isFirestoreNetworkDisabled()) {
      await deleteDoc(doc(db, 'users', uid, 'fcmTokens', tokenId)).catch(() => {});
    }
  } catch {}
}

export function subscribeForegroundFcmMessages(uid: string): () => void {
  if (!uid || uid.startsWith('guest_') || typeof window === 'undefined' || isAndroidNativeWebView()) {
    return () => {};
  }

  let unsub: (() => void) | null = null;
  let cancelled = false;

  void isWebFcmAvailable().then((supported) => {
    if (!supported || cancelled) return;
    try {
      const messaging = getMessaging(app);
      unsub = onMessage(messaging, (payload) => {
        const data = payload?.data || {};
        const title = payload?.notification?.title || data.title || 'GAULE Calculator';
        const message = payload?.notification?.body || data.message || '';
        if (!message) return;

        // Enforce server cutoff & account/expiry rules before rendering foreground announcement
        if (data.eligibleInstallationCutoff) {
          const cutoff = Number(data.eligibleInstallationCutoff || 0);
          const localState = getLocalInstallationState();
          if (
            cutoff > 0 &&
            (!localState.registeredAtServerMs || localState.registeredAtServerMs >= cutoff)
          ) {
            return;
          }
        }
        if (data.expiresAt && Number(data.expiresAt) > 0 && Date.now() >= Number(data.expiresAt)) {
          return;
        }
        if (data.boundUid && String(data.boundUid) !== uid) {
          return;
        }

        const canonical = canonicalizeApprovedNotificationType(data.type || 'official_announcement');
        if (!canonical) return;

        const announcementId = String(
          data.announcementId ||
            (typeof data.notificationId === 'string' && data.notificationId.startsWith('ann_')
              ? data.notificationId.slice(4)
              : '')
        ).trim();
        const resolvedNotificationId =
          data.notificationId || (announcementId ? `ann_${announcementId}` : undefined);

        emitUnifiedNotification({
          notificationId: resolvedNotificationId,
          ownerUid: uid,
          title,
          message,
          type: canonical as UnifiedNotificationType,
          relatedModule: (data.relatedModule as NotificationTargetModule) || 'home',
          relatedRecordId: data.relatedRecordId || (announcementId || null),
          conversationId: data.conversationId || null,
          source: 'fcm',
          dedupKey: resolvedNotificationId || `${title}_${message.slice(0, 40)}`,
          dedupWindowMs: 60_000,
          suppressNativeBanner: true,
        });

        if (announcementId) {
          void acknowledgeNoticeDelivery(announcementId, 'delivered');
        }
      });
    } catch {}
  });

  return () => {
    cancelled = true;
    if (unsub) unsub();
  };
}

export function attachAndroidFcmTokenRefreshHandler(
  getActiveUser: () => { uid: string; isGuest?: boolean } | null
): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (rawToken: string) => {
    const token = String(rawToken || '').trim();
    if (token.length < 16) return;
    const active = getActiveUser();
    const isGoogle = Boolean(active && !active.isGuest && active.uid && !active.uid.startsWith('guest_'));
    const uid = isGoogle ? active!.uid : null;

    void registerOrSyncInstallation({
      uid,
      isGuest: !isGoogle,
      fcmToken: token,
      force: true,
    }).catch(() => {});

    if (
      isGoogle &&
      uid &&
      !isFirestoreNetworkDisabled() &&
      auth?.currentUser?.uid === uid &&
      !auth.currentUser?.isAnonymous &&
      (typeof navigator === 'undefined' || navigator.onLine !== false)
    ) {
      const tokenId = hashTokenId(token, 'android');
      void setDoc(
        doc(db, 'users', uid, 'fcmTokens', tokenId),
        {
          tokenId,
          token,
          ownerUid: uid,
          platform: 'android',
          updatedAt: Date.now(),
        },
        { merge: true }
      ).catch(() => {});
      try {
        localStorage.setItem(`${FCM_TOKEN_CACHE_PREFIX}${uid}`, JSON.stringify({ tokenId, token }));
      } catch {}
    }
  };

  (window as any).onAndroidFcmTokenRefreshed = handler;
  return () => {
    if ((window as any).onAndroidFcmTokenRefreshed === handler) {
      delete (window as any).onAndroidFcmTokenRefreshed;
    }
  };
}
