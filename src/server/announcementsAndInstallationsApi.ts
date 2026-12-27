/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Secure Installation Registration & Smart Notice Eligibility API
 *
 * Core Guarantees:
 * 1. `registeredAt` is strictly server-authoritative and immutable once created.
 *    Login, logout, account switching, or Guest-to-Google upgrade NEVER alters `registeredAt`.
 * 2. Announcements carry a strict server `publishedAt === eligibleInstallationCutoff`.
 *    Installations with `registeredAt >= eligibleInstallationCutoff` (new installs & reinstalls)
 *    are NEVER eligible for historical announcements.
 * 3. `acceptedByFcmCount` tracks FCM transport acceptance separately from confirmed
 *    `deliveredCount` and `readCount` (recorded only on client acknowledgment).
 * 4. Admin endpoints expose non-private installation & delivery metadata only.
 */

import { Router, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { getApps, getApp, initializeApp, App } from 'firebase-admin/app';
import { getFirestore, Firestore, FieldValue } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import {
  requireSuperAdmin,
  verifyFirebaseIdToken,
  VerifiedFirebaseIdToken,
} from './api';
import {
  isValidFirestoreDatabaseId,
  resolveFirebaseProjectId,
  resolveFirestoreDatabaseId,
} from './firebaseConfigResolver';
import {
  evaluateAnnouncementAudience,
  isValidInstallationIdServer,
  validateInstallationRegistrationPayload,
  validateSmartAnnouncementPayload,
  ServerAppInstallationRecord,
  ServerSmartAnnouncementRecord,
} from '../../functions/src/validation';
import {
  AnnouncementDeliveryRecord,
  AppInstallationRecord,
  InstallationNoticeSnapshot,
  SmartAnnouncementRecord,
} from '../types';

function loadFirebaseAppletConfig(): { projectId?: string; firestoreDatabaseId?: string } {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      return JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    }
  } catch {
    // ignore missing config
  }
  return {};
}

const APPLET_CFG = loadFirebaseAppletConfig();
const FIREBASE_PROJECT_ID = resolveFirebaseProjectId(
  process.env.FIREBASE_PROJECT_ID,
  APPLET_CFG.projectId
);
const FIRESTORE_DATABASE_ID = resolveFirestoreDatabaseId(
  process.env.FIREBASE_DATABASE_ID,
  APPLET_CFG.firestoreDatabaseId
);

function getAdminApp(): App {
  if (!process.env.GOOGLE_APPLICATION_CREDENTIALS && FIREBASE_PROJECT_ID) {
    process.env.GOOGLE_CLOUD_QUOTA_PROJECT = FIREBASE_PROJECT_ID;
  }
  return getApps().length > 0 ? getApp() : initializeApp({ projectId: FIREBASE_PROJECT_ID });
}

function getAdminFirestore(): Firestore {
  const app = getAdminApp();
  if (isValidFirestoreDatabaseId(FIRESTORE_DATABASE_ID)) {
    return getFirestore(app, FIRESTORE_DATABASE_ID);
  }
  return getFirestore(app);
}

export interface FcmSendBatchResult {
  token: string;
  success: boolean;
  errorCode?: string;
  errorMessage?: string;
}

export interface InstallationsAndAnnouncementsStore {
  upsertInstallation: (
    payload: ReturnType<typeof validateInstallationRegistrationPayload>['sanitized'] & {
      nowMs: number;
    }
  ) => Promise<AppInstallationRecord>;
  getInstallation: (installationId: string) => Promise<AppInstallationRecord | null>;
  listInstallations: () => Promise<AppInstallationRecord[]>;
  clearInstallationFcmToken: (installationId: string, nowMs: number) => Promise<void>;

  saveAnnouncement: (record: SmartAnnouncementRecord) => Promise<SmartAnnouncementRecord>;
  getAnnouncement: (announcementId: string) => Promise<SmartAnnouncementRecord | null>;
  listAnnouncements: () => Promise<SmartAnnouncementRecord[]>;

  writeNoticeAndDeliveryBatch: (params: {
    announcement: SmartAnnouncementRecord;
    eligibleInstallations: AppInstallationRecord[];
    nowMs: number;
  }) => Promise<void>;

  updateDeliveryAndMetrics: (params: {
    announcementId: string;
    deliveriesPatch: Array<{
      installationId: string;
      deliveryStatus: 'fcm_accepted' | 'failed';
      atMs: number;
      failureReason?: string;
    }>;
    acceptedByFcmDelta: number;
    failedDelta: number;
    pendingCount: number;
    nowMs: number;
  }) => Promise<SmartAnnouncementRecord | null>;

  listEligibleNoticesForInstallation: (
    installationId: string,
    callerUid: string | null,
    nowMs: number
  ) => Promise<InstallationNoticeSnapshot[]>;

  acknowledgeNotice: (params: {
    installationId: string;
    announcementId: string;
    action: 'delivered' | 'read';
    nowMs: number;
  }) => Promise<{ ok: boolean; updated: boolean; deliveryStatus?: string }>;

  listDeliveriesForAnnouncement: (
    announcementId: string
  ) => Promise<AnnouncementDeliveryRecord[]>;

  sendFcmMulticast?: (params: {
    tokens: string[];
    title: string;
    body: string;
    data: Record<string, string>;
  }) => Promise<FcmSendBatchResult[]>;
}

export function createInMemoryInstallationsAndAnnouncementsStore(
  customFcmSender?: InstallationsAndAnnouncementsStore['sendFcmMulticast']
): InstallationsAndAnnouncementsStore {
  const installations = new Map<string, AppInstallationRecord>();
  const announcements = new Map<string, SmartAnnouncementRecord>();
  const installationNotices = new Map<string, Map<string, InstallationNoticeSnapshot>>();
  const deliveries = new Map<string, AnnouncementDeliveryRecord>();

  return {
    async upsertInstallation(p) {
      if (!p) throw new Error('Missing installation payload');
      const existing = installations.get(p.installationId);
      // RegisteredAt MUST remain immutable across login/logout/account-switch/offline retries
      const existingRegisteredAt = Number(existing?.registeredAt || 0);
      const registeredAt = existingRegisteredAt > 0 ? existingRegisteredAt : p.nowMs;

      const record: AppInstallationRecord = {
        installationId: p.installationId,
        registeredAt,
        lastSeenAt: p.nowMs,
        userType: p.userType,
        uid: p.uid,
        appVersion: p.appVersion,
        platform: p.platform,
        status: existing?.status === 'revoked' ? 'revoked' : p.status,
        fcmToken: p.fcmToken ?? existing?.fcmToken ?? null,
        hasFcmToken: Boolean(p.fcmToken ?? existing?.fcmToken),
        notificationPermissionStatus: p.notificationPermissionStatus,
        updatedAt: p.nowMs,
      };
      installations.set(p.installationId, record);
      return { ...record };
    },

    async getInstallation(installationId) {
      const rec = installations.get(installationId);
      return rec ? { ...rec } : null;
    },

    async listInstallations() {
      return Array.from(installations.values())
        .map((r) => ({ ...r }))
        .sort((a, b) => Number(b.registeredAt || 0) - Number(a.registeredAt || 0));
    },

    async clearInstallationFcmToken(installationId, nowMs) {
      const rec = installations.get(installationId);
      if (rec) {
        installations.set(installationId, {
          ...rec,
          fcmToken: null,
          hasFcmToken: false,
          updatedAt: nowMs,
        });
      }
    },

    async saveAnnouncement(record) {
      announcements.set(record.announcementId, { ...record });
      return { ...record };
    },

    async getAnnouncement(announcementId) {
      const ann = announcements.get(announcementId);
      return ann ? { ...ann } : null;
    },

    async listAnnouncements() {
      return Array.from(announcements.values())
        .map((a) => ({ ...a }))
        .sort((a, b) => b.createdAt - a.createdAt);
    },

    async writeNoticeAndDeliveryBatch({ announcement, eligibleInstallations, nowMs }) {
      const publishedAt = Number(announcement.publishedAt || nowMs);
      const cutoff = Number(announcement.eligibleInstallationCutoff || publishedAt);

      for (const inst of eligibleInstallations) {
        let noticesMap = installationNotices.get(inst.installationId);
        if (!noticesMap) {
          noticesMap = new Map();
          installationNotices.set(inst.installationId, noticesMap);
        }
        const snap: InstallationNoticeSnapshot = {
          announcementId: announcement.announcementId,
          installationId: inst.installationId,
          title: announcement.title,
          message: announcement.message,
          type: announcement.type,
          priority: announcement.priority,
          language: announcement.language,
          audienceType: announcement.audienceType,
          boundUid: inst.userType === 'google' ? inst.uid || null : null,
          userType: inst.userType,
          publishedAt,
          eligibleInstallationCutoff: cutoff,
          expiresAt: announcement.expiresAt ?? null,
          relatedModule: announcement.relatedModule || 'notifications',
          deliveryStatus: 'pending',
          deliveredAt: null,
          readAt: null,
          createdAt: nowMs,
        };
        noticesMap.set(announcement.announcementId, snap);

        const deliveryId = `${announcement.announcementId}__${inst.installationId}`;
        deliveries.set(deliveryId, {
          deliveryId,
          announcementId: announcement.announcementId,
          installationId: inst.installationId,
          uid: inst.userType === 'google' ? inst.uid || null : null,
          userType: inst.userType,
          deliveryStatus: 'pending',
          fcmAcceptedAt: null,
          deliveredAt: null,
          readAt: null,
          failedAt: null,
          failureReason: null,
          updatedAt: nowMs,
        });
      }
    },

    async updateDeliveryAndMetrics({
      announcementId,
      deliveriesPatch,
      acceptedByFcmDelta,
      failedDelta,
      pendingCount,
      nowMs,
    }) {
      for (const item of deliveriesPatch) {
        const deliveryId = `${announcementId}__${item.installationId}`;
        const existing = deliveries.get(deliveryId);
        if (existing) {
          deliveries.set(deliveryId, {
            ...existing,
            deliveryStatus: item.deliveryStatus,
            fcmAcceptedAt: item.deliveryStatus === 'fcm_accepted' ? item.atMs : existing.fcmAcceptedAt,
            failedAt: item.deliveryStatus === 'failed' ? item.atMs : existing.failedAt,
            failureReason: item.failureReason ?? existing.failureReason ?? null,
            updatedAt: nowMs,
          });
        }
      }
      const ann = announcements.get(announcementId);
      if (!ann) return null;
      const updated: SmartAnnouncementRecord = {
        ...ann,
        acceptedByFcmCount: ann.acceptedByFcmCount + acceptedByFcmDelta,
        failedCount: ann.failedCount + failedDelta,
        pendingCount,
        updatedAt: nowMs,
      };
      announcements.set(announcementId, updated);
      return { ...updated };
    },

    async listEligibleNoticesForInstallation(installationId, callerUid, nowMs) {
      const inst = installations.get(installationId);
      const instRegisteredAt = Number(inst?.registeredAt || 0);
      if (!inst || inst.status !== 'active' || !(instRegisteredAt > 0)) return [];
      const noticesMap = installationNotices.get(installationId);
      if (!noticesMap) return [];

      return Array.from(noticesMap.values())
        .filter((n) => {
          const cutoff = Number(n.eligibleInstallationCutoff || n.publishedAt || 0);
          if (!(instRegisteredAt < cutoff)) return false;
          if (n.expiresAt && n.expiresAt > 0 && nowMs >= n.expiresAt) return false;
          if (n.userType === 'google' || n.boundUid) {
            return Boolean(callerUid && n.boundUid === callerUid);
          }
          return true;
        })
        .sort((a, b) => b.publishedAt - a.publishedAt);
    },

    async acknowledgeNotice({ installationId, announcementId, action, nowMs }) {
      const noticesMap = installationNotices.get(installationId);
      const notice = noticesMap?.get(announcementId);
      const deliveryId = `${announcementId}__${installationId}`;
      const del = deliveries.get(deliveryId);

      if (!notice && !del) {
        return { ok: false, updated: false };
      }

      const prevStatus = String(del?.deliveryStatus || notice?.deliveryStatus || 'pending');
      const alreadyDelivered = Boolean(del?.deliveredAt || notice?.deliveredAt) || prevStatus === 'delivered' || prevStatus === 'read';
      const alreadyRead = Boolean(del?.readAt || notice?.readAt) || prevStatus === 'read';

      const markDeliveredNow = !alreadyDelivered;
      const markReadNow = action === 'read' && !alreadyRead;
      if (!markDeliveredNow && !markReadNow) {
        return { ok: true, updated: false, deliveryStatus: prevStatus };
      }

      const nextStatus: 'delivered' | 'read' = action === 'read' || alreadyRead ? 'read' : 'delivered';
      const deliveredAt = del?.deliveredAt || notice?.deliveredAt || nowMs;
      const readAt = action === 'read' ? del?.readAt || notice?.readAt || nowMs : del?.readAt || null;

      if (notice && noticesMap) {
        noticesMap.set(announcementId, {
          ...notice,
          deliveryStatus: nextStatus,
          deliveredAt,
          readAt,
        });
      }
      if (del) {
        deliveries.set(deliveryId, {
          ...del,
          deliveryStatus: nextStatus,
          deliveredAt,
          readAt,
          updatedAt: nowMs,
        });
      }

      const ann = announcements.get(announcementId);
      if (ann) {
        announcements.set(announcementId, {
          ...ann,
          deliveredCount: ann.deliveredCount + (markDeliveredNow ? 1 : 0),
          readCount: ann.readCount + (markReadNow ? 1 : 0),
          pendingCount:
            markDeliveredNow && (prevStatus === 'pending' || prevStatus === 'fcm_accepted')
              ? Math.max(0, ann.pendingCount - 1)
              : ann.pendingCount,
          updatedAt: nowMs,
        });
      }

      return { ok: true, updated: true, deliveryStatus: nextStatus };
    },

    async listDeliveriesForAnnouncement(announcementId) {
      return Array.from(deliveries.values())
        .filter((d) => d.announcementId === announcementId)
        .map((d) => ({ ...d }));
    },

    sendFcmMulticast: customFcmSender,
  };
}

const firestoreStore: InstallationsAndAnnouncementsStore = {
  async upsertInstallation(p) {
    if (!p) throw new Error('Missing payload');
    const db = getAdminFirestore();
    const ref = db.collection('app_installations').doc(p.installationId);

    const record = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const existing = snap.exists ? (snap.data() as Partial<AppInstallationRecord>) : null;
      const registeredAt =
        existing && typeof existing.registeredAt === 'number' && existing.registeredAt > 0
          ? existing.registeredAt
          : p.nowMs;

      const next: AppInstallationRecord = {
        installationId: p.installationId,
        registeredAt,
        lastSeenAt: p.nowMs,
        userType: p.userType,
        uid: p.uid,
        appVersion: p.appVersion,
        platform: p.platform,
        status: existing?.status === 'revoked' ? 'revoked' : p.status,
        fcmToken: p.fcmToken ?? existing?.fcmToken ?? null,
        hasFcmToken: Boolean(p.fcmToken ?? existing?.fcmToken),
        notificationPermissionStatus: p.notificationPermissionStatus,
        updatedAt: p.nowMs,
      };
      tx.set(ref, next, { merge: true });
      return next;
    });

    if (record.uid && record.fcmToken) {
      await db
        .collection('users')
        .doc(record.uid)
        .collection('fcmTokens')
        .doc(record.installationId)
        .set(
          {
            token: record.fcmToken,
            installationId: record.installationId,
            platform: record.platform,
            updatedAt: p.nowMs,
          },
          { merge: true }
        )
        .catch(() => {});
    }

    return record;
  },

  async getInstallation(installationId) {
    const db = getAdminFirestore();
    const snap = await db.collection('app_installations').doc(installationId).get();
    return snap.exists ? (snap.data() as AppInstallationRecord) : null;
  },

  async listInstallations() {
    const db = getAdminFirestore();
    const snap = await db
      .collection('app_installations')
      .orderBy('registeredAt', 'desc')
      .limit(500)
      .get();
    return snap.docs.map((d) => ({
      ...(d.data() as AppInstallationRecord),
      installationId: d.id,
    }));
  },

  async clearInstallationFcmToken(installationId, nowMs) {
    const db = getAdminFirestore();
    await db
      .collection('app_installations')
      .doc(installationId)
      .set({ fcmToken: null, hasFcmToken: false, updatedAt: nowMs }, { merge: true });
  },

  async saveAnnouncement(record) {
    const db = getAdminFirestore();
    await db.collection('announcements').doc(record.announcementId).set(record, { merge: true });
    return record;
  },

  async getAnnouncement(announcementId) {
    const db = getAdminFirestore();
    const snap = await db.collection('announcements').doc(announcementId).get();
    return snap.exists ? (snap.data() as SmartAnnouncementRecord) : null;
  },

  async listAnnouncements() {
    const db = getAdminFirestore();
    const snap = await db
      .collection('announcements')
      .orderBy('createdAt', 'desc')
      .limit(100)
      .get();
    return snap.docs.map((d) => d.data() as SmartAnnouncementRecord);
  },

  async writeNoticeAndDeliveryBatch({ announcement, eligibleInstallations, nowMs }) {
    const db = getAdminFirestore();
    const publishedAt = Number(announcement.publishedAt || nowMs);
    const cutoff = Number(announcement.eligibleInstallationCutoff || publishedAt);

    for (let i = 0; i < eligibleInstallations.length; i += 150) {
      const chunk = eligibleInstallations.slice(i, i + 150);
      const batch = db.batch();
      for (const inst of chunk) {
        const noticeRef = db
          .collection('app_installations')
          .doc(inst.installationId)
          .collection('notices')
          .doc(announcement.announcementId);
        batch.set(
          noticeRef,
          {
            announcementId: announcement.announcementId,
            installationId: inst.installationId,
            title: announcement.title,
            message: announcement.message,
            type: announcement.type,
            priority: announcement.priority,
            language: announcement.language,
            audienceType: announcement.audienceType,
            boundUid: inst.userType === 'google' ? inst.uid || null : null,
            userType: inst.userType,
            publishedAt,
            eligibleInstallationCutoff: cutoff,
            expiresAt: announcement.expiresAt ?? null,
            relatedModule: announcement.relatedModule || 'notifications',
            deliveryStatus: 'pending',
            deliveredAt: null,
            readAt: null,
            createdAt: nowMs,
          },
          { merge: true }
        );

        const deliveryId = `${announcement.announcementId}__${inst.installationId}`;
        batch.set(
          db.collection('announcement_deliveries').doc(deliveryId),
          {
            deliveryId,
            announcementId: announcement.announcementId,
            installationId: inst.installationId,
            uid: inst.userType === 'google' ? inst.uid || null : null,
            userType: inst.userType,
            deliveryStatus: 'pending',
            fcmAcceptedAt: null,
            deliveredAt: null,
            readAt: null,
            failedAt: null,
            failureReason: null,
            updatedAt: nowMs,
          },
          { merge: true }
        );
      }
      await batch.commit();
    }

    const eligibleUids = Array.from(
      new Set(
        eligibleInstallations
          .filter((e) => e.userType === 'google' && e.uid)
          .map((e) => String(e.uid))
      )
    );
    for (let i = 0; i < eligibleUids.length; i += 200) {
      const uidChunk = eligibleUids.slice(i, i + 200);
      const batch = db.batch();
      for (const uid of uidChunk) {
        batch.set(
          db
            .collection('users')
            .doc(uid)
            .collection('notifications')
            .doc(`ann_${announcement.announcementId}`),
          {
            notificationId: `ann_${announcement.announcementId}`,
            announcementId: announcement.announcementId,
            ownerUid: uid,
            title: announcement.title,
            message: announcement.message,
            type: announcement.type,
            priority: announcement.priority,
            language: announcement.language,
            createdAt: publishedAt,
            eligibleInstallationCutoff: cutoff,
            readAt: null,
            isRead: false,
            relatedModule: announcement.relatedModule || 'notifications',
            deliveryStatus: 'pending',
            expiryAt: announcement.expiresAt ?? null,
          },
          { merge: true }
        );
      }
      await batch.commit();
    }
  },

  async updateDeliveryAndMetrics({
    announcementId,
    deliveriesPatch,
    acceptedByFcmDelta,
    failedDelta,
    pendingCount,
    nowMs,
  }) {
    const db = getAdminFirestore();
    for (let i = 0; i < deliveriesPatch.length; i += 200) {
      const chunk = deliveriesPatch.slice(i, i + 200);
      const batch = db.batch();
      for (const item of chunk) {
        const deliveryId = `${announcementId}__${item.installationId}`;
        batch.set(
          db.collection('announcement_deliveries').doc(deliveryId),
          {
            deliveryStatus: item.deliveryStatus,
            ...(item.deliveryStatus === 'fcm_accepted' ? { fcmAcceptedAt: item.atMs } : {}),
            ...(item.deliveryStatus === 'failed'
              ? { failedAt: item.atMs, failureReason: item.failureReason || 'fcm_error' }
              : {}),
            updatedAt: nowMs,
          },
          { merge: true }
        );
      }
      await batch.commit();
    }

    const annRef = db.collection('announcements').doc(announcementId);
    await annRef.set(
      {
        acceptedByFcmCount: FieldValue.increment(acceptedByFcmDelta),
        failedCount: FieldValue.increment(failedDelta),
        pendingCount,
        updatedAt: nowMs,
      },
      { merge: true }
    );
    const updatedSnap = await annRef.get();
    return updatedSnap.exists ? (updatedSnap.data() as SmartAnnouncementRecord) : null;
  },

  async listEligibleNoticesForInstallation(installationId, callerUid, nowMs) {
    const db = getAdminFirestore();
    const instSnap = await db.collection('app_installations').doc(installationId).get();
    if (!instSnap.exists) return [];
    const inst = instSnap.data() as AppInstallationRecord;
    const instRegisteredAt = Number(inst.registeredAt || 0);
    if (inst.status !== 'active' || !(instRegisteredAt > 0)) return [];

    const noticesSnap = await db
      .collection('app_installations')
      .doc(installationId)
      .collection('notices')
      .orderBy('publishedAt', 'desc')
      .limit(100)
      .get();

    return noticesSnap.docs
      .map((d) => d.data() as InstallationNoticeSnapshot)
      .filter((n) => {
        const cutoff = Number(n.eligibleInstallationCutoff || n.publishedAt || 0);
        if (!(instRegisteredAt < cutoff)) return false;
        if (n.expiresAt && n.expiresAt > 0 && nowMs >= n.expiresAt) return false;
        if (n.userType === 'google' || n.boundUid) {
          return Boolean(callerUid && n.boundUid === callerUid);
        }
        return true;
      });
  },

  async acknowledgeNotice({ installationId, announcementId, action, nowMs }) {
    const db = getAdminFirestore();
    const noticeRef = db
      .collection('app_installations')
      .doc(installationId)
      .collection('notices')
      .doc(announcementId);
    const delRef = db.collection('announcement_deliveries').doc(`${announcementId}__${installationId}`);
    const annRef = db.collection('announcements').doc(announcementId);

    return db.runTransaction(async (tx) => {
      const [noticeSnap, delSnap, annSnap] = await Promise.all([
        tx.get(noticeRef),
        tx.get(delRef),
        tx.get(annRef),
      ]);
      if (!noticeSnap.exists && !delSnap.exists) {
        return { ok: false, updated: false };
      }

      const prevDel = (delSnap.data() || noticeSnap.data() || {}) as Record<string, unknown>;
      const prevStatus = String(prevDel.deliveryStatus || 'pending');
      const alreadyDelivered = Boolean(prevDel.deliveredAt) || prevStatus === 'delivered' || prevStatus === 'read';
      const alreadyRead = Boolean(prevDel.readAt) || prevStatus === 'read';

      const markDeliveredNow = !alreadyDelivered;
      const markReadNow = action === 'read' && !alreadyRead;
      if (!markDeliveredNow && !markReadNow) {
        return { ok: true, updated: false, deliveryStatus: prevStatus };
      }

      const nextStatus = action === 'read' || alreadyRead ? 'read' : 'delivered';
      const deliveredAt = prevDel.deliveredAt || nowMs;
      const readAt = action === 'read' ? prevDel.readAt || nowMs : prevDel.readAt || null;

      if (noticeSnap.exists) {
        tx.set(noticeRef, { deliveryStatus: nextStatus, deliveredAt, readAt, updatedAt: nowMs }, { merge: true });
      }
      if (delSnap.exists) {
        tx.set(delRef, { deliveryStatus: nextStatus, deliveredAt, readAt, updatedAt: nowMs }, { merge: true });
      }
      if (annSnap.exists) {
        const annUpdate: Record<string, unknown> = { updatedAt: nowMs };
        if (markDeliveredNow) {
          annUpdate.deliveredCount = FieldValue.increment(1);
          if (prevStatus === 'pending' || prevStatus === 'fcm_accepted') {
            annUpdate.pendingCount = FieldValue.increment(-1);
          }
        }
        if (markReadNow) {
          annUpdate.readCount = FieldValue.increment(1);
        }
        tx.set(annRef, annUpdate, { merge: true });
      }

      return { ok: true, updated: true, deliveryStatus: nextStatus };
    });
  },

  async listDeliveriesForAnnouncement(announcementId) {
    const db = getAdminFirestore();
    const snap = await db
      .collection('announcement_deliveries')
      .where('announcementId', '==', announcementId)
      .limit(500)
      .get();
    return snap.docs.map((d) => d.data() as AnnouncementDeliveryRecord);
  },

  async sendFcmMulticast({ tokens, title, body, data }) {
    if (tokens.length === 0) return [];
    const resp = await getMessaging(getAdminApp()).sendEachForMulticast({
      tokens,
      notification: { title, body: body.slice(0, 220) },
      data,
    });
    return resp.responses.map((r, idx) => ({
      token: tokens[idx],
      success: r.success,
      errorCode: r.error?.code,
      errorMessage: r.error?.message,
    }));
  },
};

let customStore: InstallationsAndAnnouncementsStore | null = null;
let customTokenVerifier: ((token: string) => Promise<VerifiedFirebaseIdToken>) | null = null;

export function setInstallationsAndAnnouncementsStoreForTesting(
  store: InstallationsAndAnnouncementsStore | null
): void {
  customStore = store;
}

export function setInstallationsTokenVerifierForTesting(
  verifier: ((token: string) => Promise<VerifiedFirebaseIdToken>) | null
): void {
  customTokenVerifier = verifier;
}

function getStore(): InstallationsAndAnnouncementsStore {
  return customStore ?? firestoreStore;
}

async function resolveOptionalVerifiedCallerUid(req: Request): Promise<{
  uid: string | null;
  authError?: string;
}> {
  const authHeader = String(req.headers.authorization || '').trim();
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    return { uid: null };
  }
  const verifier = customTokenVerifier ?? verifyFirebaseIdToken;
  const result = await verifier(token);
  if (!result.valid || !result.uid) {
    return { uid: null, authError: result.error || 'Invalid Firebase ID token.' };
  }
  return { uid: result.uid };
}

export async function publishSmartAnnouncementWithStore(
  store: InstallationsAndAnnouncementsStore,
  announcementId: string,
  nowMs: number = Date.now()
): Promise<SmartAnnouncementRecord> {
  const existing = await store.getAnnouncement(announcementId);
  if (!existing) {
    throw new Error('Announcement not found.');
  }
  if (existing.status === 'published' && existing.publishedAt && existing.eligibleInstallationCutoff) {
    return existing;
  }

  const publishedAt = nowMs;
  const eligibleInstallationCutoff = nowMs;

  const allInstallations = await store.listInstallations();
  const evalResult = evaluateAnnouncementAudience(
    allInstallations as unknown as ServerAppInstallationRecord[],
    {
      ...(existing as unknown as ServerSmartAnnouncementRecord),
      status: 'published',
      publishedAt,
      eligibleInstallationCutoff,
    },
    nowMs
  );

  const eligible = evalResult.eligibleInstallations as unknown as AppInstallationRecord[];

  const initialPublished: SmartAnnouncementRecord = {
    ...existing,
    status: 'published',
    publishedAt,
    eligibleInstallationCutoff,
    updatedAt: nowMs,
    eligibleUsersCount: evalResult.eligibleUsersCount,
    eligibleGuestInstallationsCount: evalResult.eligibleGuestInstallationsCount,
    excludedNewInstallationsCount: evalResult.excludedNewInstallationsCount,
    acceptedByFcmCount: 0,
    deliveredCount: 0,
    readCount: 0,
    pendingCount: eligible.length,
    failedCount: 0,
  };

  await store.saveAnnouncement(initialPublished);
  await store.writeNoticeAndDeliveryBatch({
    announcement: initialPublished,
    eligibleInstallations: eligible,
    nowMs,
  });

  // Send targeted FCM multicast ONLY for eligible installations with valid FCM tokens
  const tokenToInstallations = new Map<string, string[]>();
  for (const inst of eligible) {
    if (inst.fcmToken && inst.fcmToken.trim()) {
      const tok = inst.fcmToken.trim();
      const arr = tokenToInstallations.get(tok) || [];
      arr.push(inst.installationId);
      tokenToInstallations.set(tok, arr);
    }
  }

  let acceptedByFcmDelta = 0;
  let failedDelta = 0;
  const deliveriesPatch: Array<{
    installationId: string;
    deliveryStatus: 'fcm_accepted' | 'failed';
    atMs: number;
    failureReason?: string;
  }> = [];

  const allTokens = Array.from(tokenToInstallations.keys());
  if (allTokens.length > 0 && store.sendFcmMulticast) {
    for (let i = 0; i < allTokens.length; i += 200) {
      const batchTokens = allTokens.slice(i, i + 200);
      try {
        const responses = await store.sendFcmMulticast({
          tokens: batchTokens,
          title: initialPublished.title,
          body: initialPublished.message.slice(0, 220),
          data: {
            type: initialPublished.type,
            notificationId: `ann_${initialPublished.announcementId}`,
            announcementId: initialPublished.announcementId,
            eligibleInstallationCutoff: String(eligibleInstallationCutoff),
            relatedModule: initialPublished.relatedModule || 'notifications',
          },
        });

        for (const r of responses) {
          const instIds = tokenToInstallations.get(r.token) || [];
          if (r.success) {
            acceptedByFcmDelta += instIds.length;
            for (const instId of instIds) {
              deliveriesPatch.push({
                installationId: instId,
                deliveryStatus: 'fcm_accepted',
                atMs: nowMs,
              });
            }
          } else {
            const code = r.errorCode || 'fcm_error';
            const isStale =
              code === 'messaging/registration-token-not-registered' ||
              code === 'messaging/invalid-registration-token';
            failedDelta += instIds.length;
            for (const instId of instIds) {
              deliveriesPatch.push({
                installationId: instId,
                deliveryStatus: 'failed',
                atMs: nowMs,
                failureReason: r.errorMessage || code,
              });
              if (isStale) {
                await store.clearInstallationFcmToken(instId, nowMs).catch(() => {});
              }
            }
          }
        }
      } catch {
        // Leave pending so clients still pull when opening the app
      }
    }
  }

  const pendingCount = Math.max(0, eligible.length - failedDelta);
  const updated =
    (await store.updateDeliveryAndMetrics({
      announcementId,
      deliveriesPatch,
      acceptedByFcmDelta,
      failedDelta,
      pendingCount,
      nowMs,
    })) || {
      ...initialPublished,
      acceptedByFcmCount: acceptedByFcmDelta,
      failedCount: failedDelta,
      pendingCount,
    };

  return updated;
}

async function processDueScheduledAnnouncements(store: InstallationsAndAnnouncementsStore) {
  const nowMs = Date.now();
  const list = await store.listAnnouncements();
  for (const item of list) {
    if (
      item.status === 'scheduled' &&
      typeof item.scheduledFor === 'number' &&
      item.scheduledFor > 0 &&
      item.scheduledFor <= nowMs
    ) {
      await publishSmartAnnouncementWithStore(store, item.announcementId, nowMs).catch(() => {});
    } else if (
      item.status === 'published' &&
      typeof item.expiresAt === 'number' &&
      item.expiresAt > 0 &&
      item.expiresAt <= nowMs
    ) {
      await store.saveAnnouncement({ ...item, status: 'expired', updatedAt: nowMs }).catch(() => {});
    }
  }
}

export const installationsUserRouter = Router();

installationsUserRouter.post('/register', async (req: Request, res: Response) => {
  try {
    const authInfo = await resolveOptionalVerifiedCallerUid(req);
    if (req.headers.authorization && authInfo.authError) {
      return res.status(401).json({ success: false, error: authInfo.authError });
    }

    const validation = validateInstallationRegistrationPayload(req.body, authInfo.uid);
    if (!validation.ok || !validation.sanitized) {
      return res.status(400).json({ success: false, error: validation.error || 'Invalid payload.' });
    }

    const nowMs = Date.now();
    const record = await getStore().upsertInstallation({
      ...validation.sanitized,
      nowMs,
    });

    return res.json({
      success: true,
      confirmedAt: nowMs,
      installation: {
        installationId: record.installationId,
        registeredAt: record.registeredAt,
        lastSeenAt: record.lastSeenAt,
        userType: record.userType,
        uid: record.uid,
        appVersion: record.appVersion,
        platform: record.platform,
        status: record.status,
        hasFcmToken: record.hasFcmToken,
        notificationPermissionStatus: record.notificationPermissionStatus,
      },
    });
  } catch (err: any) {
    return res.status(503).json({
      success: false,
      error: err?.message || 'Unable to register installation.',
    });
  }
});

installationsUserRouter.get('/:installationId/notices', async (req: Request, res: Response) => {
  try {
    const installationId = String(req.params.installationId || '').trim();
    if (!isValidInstallationIdServer(installationId)) {
      return res.status(400).json({ success: false, error: 'Invalid installationId.' });
    }

    const authInfo = await resolveOptionalVerifiedCallerUid(req);
    if (req.headers.authorization && authInfo.authError) {
      return res.status(401).json({ success: false, error: authInfo.authError });
    }

    const store = getStore();
    await processDueScheduledAnnouncements(store).catch(() => {});
    const notices = await store.listEligibleNoticesForInstallation(
      installationId,
      authInfo.uid,
      Date.now()
    );

    return res.json({ success: true, notices });
  } catch (err: any) {
    return res.status(503).json({
      success: false,
      error: err?.message || 'Failed to fetch eligible installation notices.',
    });
  }
});

installationsUserRouter.post(
  '/:installationId/notices/:announcementId/ack',
  async (req: Request, res: Response) => {
    try {
      const installationId = String(req.params.installationId || '').trim();
      const announcementId = String(req.params.announcementId || '').trim();
      const action = req.body?.action === 'read' ? 'read' : 'delivered';

      if (!isValidInstallationIdServer(installationId) || !announcementId) {
        return res
          .status(400)
          .json({ success: false, error: 'Valid installationId and announcementId required.' });
      }

      const result = await getStore().acknowledgeNotice({
        installationId,
        announcementId,
        action,
        nowMs: Date.now(),
      });

      return res.json({ success: true, ...result });
    } catch (err: any) {
      return res.status(503).json({
        success: false,
        error: err?.message || 'Failed to acknowledge notice delivery.',
      });
    }
  }
);

export const announcementsAdminRouter = Router();
announcementsAdminRouter.use(requireSuperAdmin);

announcementsAdminRouter.get('/installations', async (_req: Request, res: Response) => {
  try {
    const items = await getStore().listInstallations();
    const sanitized = items.map((inst) => ({
      installationId: inst.installationId,
      registeredAt: inst.registeredAt,
      lastSeenAt: inst.lastSeenAt,
      userType: inst.userType,
      uid: inst.uid || null,
      appVersion: inst.appVersion,
      platform: inst.platform,
      status: inst.status,
      hasFcmToken: Boolean(inst.hasFcmToken || inst.fcmToken),
      notificationPermissionStatus: inst.notificationPermissionStatus,
      updatedAt: inst.updatedAt,
    }));

    const summary = {
      total: sanitized.length,
      active: sanitized.filter((i) => i.status === 'active').length,
      guest: sanitized.filter((i) => i.userType === 'guest').length,
      google: sanitized.filter((i) => i.userType === 'google').length,
      fcmReady: sanitized.filter((i) => i.hasFcmToken).length,
    };

    return res.json({ success: true, summary, installations: sanitized });
  } catch (err: any) {
    return res.status(503).json({
      success: false,
      error: err?.message || 'Failed to load installations.',
    });
  }
});

announcementsAdminRouter.get('/announcements', async (_req: Request, res: Response) => {
  try {
    const store = getStore();
    await processDueScheduledAnnouncements(store).catch(() => {});
    const announcements = await store.listAnnouncements();
    return res.json({ success: true, announcements });
  } catch (err: any) {
    return res.status(503).json({
      success: false,
      error: err?.message || 'Failed to load announcements.',
    });
  }
});

announcementsAdminRouter.post('/announcements', async (req: Request, res: Response) => {
  try {
    const validation = validateSmartAnnouncementPayload(req.body);
    if (!validation.ok || !validation.sanitized) {
      return res.status(400).json({ success: false, error: validation.error || 'Invalid payload.' });
    }
    const admin = (req as any).superAdmin || { uid: 'admin', email: 'gaulecalculator@gmail.com' };
    const s = validation.sanitized;
    const nowMs = Date.now();
    const announcementId =
      s.announcementId || `ann_${nowMs}_${Math.random().toString(36).slice(2, 8)}`;

    const publishNow = Boolean(req.body?.publishNow);
    const status: SmartAnnouncementRecord['status'] = publishNow
      ? 'draft'
      : s.scheduledFor && s.scheduledFor > nowMs
      ? 'scheduled'
      : 'draft';

    const draft: SmartAnnouncementRecord = {
      announcementId,
      title: s.title,
      message: s.message,
      type: s.type,
      priority: s.priority,
      language: s.language,
      audienceType: s.audienceType,
      targetUids: s.targetUids,
      status,
      createdAt: nowMs,
      updatedAt: nowMs,
      scheduledFor: publishNow ? null : s.scheduledFor,
      publishedAt: null,
      eligibleInstallationCutoff: null,
      expiresAt: s.expiresAt,
      relatedModule: s.relatedModule,
      createdByUid: admin.uid || 'admin',
      createdByEmail: admin.email || 'gaulecalculator@gmail.com',
      eligibleUsersCount: 0,
      eligibleGuestInstallationsCount: 0,
      excludedNewInstallationsCount: 0,
      acceptedByFcmCount: 0,
      deliveredCount: 0,
      readCount: 0,
      pendingCount: 0,
      failedCount: 0,
    };

    const store = getStore();
    await store.saveAnnouncement(draft);

    if (publishNow) {
      const published = await publishSmartAnnouncementWithStore(store, announcementId, nowMs);
      return res.json({ success: true, announcement: published });
    }

    return res.json({ success: true, announcement: draft });
  } catch (err: any) {
    return res.status(503).json({
      success: false,
      error: err?.message || 'Failed to save announcement.',
    });
  }
});

announcementsAdminRouter.patch(
  '/announcements/:announcementId',
  async (req: Request, res: Response) => {
    try {
      const announcementId = String(req.params.announcementId || '').trim();
      const store = getStore();
      const existing = await store.getAnnouncement(announcementId);
      if (!existing) {
        return res.status(404).json({ success: false, error: 'Announcement not found.' });
      }
      if (existing.status === 'published') {
        return res
          .status(400)
          .json({ success: false, error: 'Published announcements cannot be edited.' });
      }

      const validation = validateSmartAnnouncementPayload({ ...req.body, announcementId });
      if (!validation.ok || !validation.sanitized) {
        return res
          .status(400)
          .json({ success: false, error: validation.error || 'Invalid update payload.' });
      }
      const s = validation.sanitized;
      const nowMs = Date.now();
      const updated: SmartAnnouncementRecord = {
        ...existing,
        title: s.title,
        message: s.message,
        type: s.type,
        priority: s.priority,
        language: s.language,
        audienceType: s.audienceType,
        targetUids: s.targetUids,
        scheduledFor: s.scheduledFor,
        expiresAt: s.expiresAt,
        relatedModule: s.relatedModule,
        status: s.scheduledFor && s.scheduledFor > nowMs ? 'scheduled' : 'draft',
        updatedAt: nowMs,
      };
      await store.saveAnnouncement(updated);
      return res.json({ success: true, announcement: updated });
    } catch (err: any) {
      return res.status(503).json({
        success: false,
        error: err?.message || 'Failed to update announcement.',
      });
    }
  }
);

announcementsAdminRouter.post(
  '/announcements/:announcementId/publish',
  async (req: Request, res: Response) => {
    try {
      const announcementId = String(req.params.announcementId || '').trim();
      const store = getStore();
      const existing = await store.getAnnouncement(announcementId);
      if (!existing) {
        return res.status(404).json({ success: false, error: 'Announcement not found.' });
      }
      const published = await publishSmartAnnouncementWithStore(store, announcementId, Date.now());
      return res.json({ success: true, announcement: published });
    } catch (err: any) {
      return res.status(503).json({
        success: false,
        error: err?.message || 'Failed to publish announcement.',
      });
    }
  }
);

announcementsAdminRouter.get(
  '/announcements/:announcementId/deliveries',
  async (req: Request, res: Response) => {
    try {
      const announcementId = String(req.params.announcementId || '').trim();
      const deliveries = await getStore().listDeliveriesForAnnouncement(announcementId);
      return res.json({ success: true, deliveries });
    } catch (err: any) {
      return res.status(503).json({
        success: false,
        error: err?.message || 'Failed to load delivery records.',
      });
    }
  }
);
