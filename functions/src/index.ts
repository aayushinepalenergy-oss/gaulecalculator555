/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — FIREBASE CLOUD FUNCTIONS (v2)
 *
 * Security Guarantees:
 * - App Check enforced on all callable functions (`enforceAppCheck: true`).
 * - Single administrative role only: `admin` via verified Google email.
 * - Admin functions ONLY touch `account_governance`, `app_config`, `admins`,
 *   and aggregate `operational_analytics` — NEVER private `users/{uid}/{module}` hisab.
 * - Explicit UID-verified account deletion (`purgeUserAccount`) removes Firestore + Storage
 *   records ONLY when initiated by the authenticated owner UID.
 */

import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp, FieldValue } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import {
  inspectSuperAdminAuthCaller,
  validateGovernanceUpdatePayload,
  validateVerificationUpdatePayload,
  validateRecordOwnership,
  validateSyncOperationPayload,
  getKathmanduDateKeyServer,
  ALLOWED_CLOUD_MODULES,
  MAX_ACTIVE_DEVICES_PER_UID,
  evaluateDeviceRegistrationLimit,
  haveMeaningfulBusinessFieldsChanged,
  validateBackupMetadataPayload,
} from './validation.js';
import {
  computeTrustedRetentionWindow,
  isRecordExpired,
  checkRestoreConflict,
  collectStorageReferencesFromValue,
  findExclusivelyOwnedStoragePaths,
  runPaginatedExpiryCleanup,
} from './recycleBinLogic.js';

initializeApp();

const DATABASE_ID = 'ai-studio-gaulecalculator0-e943f2a9-3a59-4442-b278-b97ebe7eb957';

function getProjectFirestore() {
  try {
    return getFirestore(DATABASE_ID);
  } catch {
    return getFirestore();
  }
}

function makeRegistryKey(moduleName: string, recordId: string): string {
  const safeMod = String(moduleName || 'record').replace(/[^a-zA-Z0-9_.\-:]/g, '_').slice(0, 60);
  const safeId = String(recordId || 'id').replace(/[^a-zA-Z0-9_.\-:]/g, '_').slice(0, 120);
  return `${safeMod}__${safeId}`;
}

async function assertUserNotWriteLocked(db: FirebaseFirestore.Firestore, uid: string): Promise<void> {
  const lockSnap = await db.collection('writeLocks').doc(uid).get();
  if (lockSnap.exists && lockSnap.data()?.locked === true) {
    throw new HttpsError(
      'failed-precondition',
      'Account data deletion is currently in progress. Writes are temporarily locked.'
    );
  }
}

async function assertDeviceAuthorized(
  db: FirebaseFirestore.Firestore,
  uid: string,
  deviceId?: string
): Promise<void> {
  if (!deviceId || typeof deviceId !== 'string') return;
  const authRef = db.collection('deviceAuthorizations').doc(uid).collection('devices').doc(deviceId);
  const snap = await authRef.get();
  if (snap.exists && (snap.data()?.authorized === false || snap.data()?.deviceStatus === 'revoked')) {
    throw new HttpsError('permission-denied', 'Device authorization has been revoked.');
  }
}

async function touchDeviceLastSync(
  db: FirebaseFirestore.Firestore,
  uid: string,
  deviceId: string | undefined,
  serverNowMs: number
): Promise<void> {
  if (!deviceId || typeof deviceId !== 'string') return;
  const patch = {
    lastSuccessfulSyncAt: serverNowMs,
    lastActiveAt: serverNowMs,
    updatedAt: serverNowMs,
  };
  await Promise.allSettled([
    db.collection('deviceAuthorizations').doc(uid).collection('devices').doc(deviceId).set(patch, { merge: true }),
    db.collection('users').doc(uid).collection('devices').doc(deviceId).set(patch, { merge: true }),
  ]);
}

function extractRecordNameServer(
  moduleName: string,
  recordId: string,
  payload: Record<string, unknown> | null | undefined,
  fallback?: Record<string, unknown> | null | undefined
): string {
  const src = payload || fallback || {};
  const candidate =
    src.title ||
    src.name ||
    src.farmerName ||
    src.borrowerName ||
    src.customerName ||
    src.shopName ||
    src.billNumber ||
    src.invoiceNumber ||
    src.noteTitle ||
    src.accountName ||
    src.label;
  if (typeof candidate === 'string' && candidate.trim()) {
    return candidate.trim().slice(0, 100);
  }
  return `${moduleName} #${recordId.slice(0, 12)}`;
}

async function checkPermanentDeletionRegistry(
  db: FirebaseFirestore.Firestore,
  uid: string,
  moduleName: string,
  recordId: string
): Promise<boolean> {
  const key = makeRegistryKey(moduleName, recordId);
  const specificSnap = await db
    .collection('permanentDeletionRegistry')
    .doc(uid)
    .collection('records')
    .doc(key)
    .get();
  if (specificSnap.exists && specificSnap.data()?.permanent === true) return true;

  const docQuery = await db
    .collection('permanentDeletionRegistry')
    .doc(uid)
    .collection('records')
    .where('recordId', '==', recordId)
    .limit(1)
    .get();
  return !docQuery.empty;
}

async function bumpDeletionGenerationAndRegister(
  db: FirebaseFirestore.Firestore,
  uid: string,
  moduleName: string,
  recordId: string,
  serverNowMs: number,
  operationId: string,
  deletedStoragePaths: string[] = []
): Promise<number> {
  const syncMetaRef = db.collection('users').doc(uid).collection('syncMetadata').doc('status');
  const gen = await db.runTransaction(async (tx) => {
    const metaSnap = await tx.get(syncMetaRef);
    const currentGen = Number(metaSnap.data()?.deletionGeneration || 0);
    const nextGen = currentGen + 1;
    tx.set(
      syncMetaRef,
      {
        ownerUid: uid,
        deletionGeneration: nextGen,
        lastPermanentDeleteAt: serverNowMs,
        updatedAt: serverNowMs,
      },
      { merge: true }
    );
    const regRef = db
      .collection('permanentDeletionRegistry')
      .doc(uid)
      .collection('records')
      .doc(makeRegistryKey(moduleName, recordId));
    tx.set(regRef, {
      ownerUid: uid,
      moduleName,
      recordId,
      permanent: true,
      deletionGeneration: nextGen,
      operationId,
      deletedStoragePaths,
      deletedAt: serverNowMs,
      serverConfirmedAt: FieldValue.serverTimestamp(),
    });
    return nextGen;
  });
  return gen;
}

async function purgeRecordVersionHistory(
  db: FirebaseFirestore.Firestore,
  uid: string,
  recordId: string
): Promise<void> {
  const vhSnap = await db
    .collection('users')
    .doc(uid)
    .collection('versionHistory')
    .where('recordId', '==', recordId)
    .get()
    .catch(() => null);
  if (!vhSnap || vhSnap.empty) return;
  for (let i = 0; i < vhSnap.docs.length; i += 400) {
    const batch = db.batch();
    vhSnap.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
}

async function recursiveDeleteDoc(
  db: FirebaseFirestore.Firestore,
  docRef: FirebaseFirestore.DocumentReference
): Promise<void> {
  try {
    if (typeof (db as any).recursiveDelete === 'function') {
      await (db as any).recursiveDelete(docRef);
      return;
    }
  } catch {
    // fallback below
  }
  await docRef.delete().catch(() => {});
}

export const verifyOwnershipAndWriteRecord = onCall(
  { enforceAppCheck: true, region: 'asia-south1' },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', 'Authentication required.');
    }
    const validation = validateRecordOwnership(request.auth.uid, request.data);
    if (!validation.ok) {
      throw new HttpsError('permission-denied', validation.error || 'Ownership check failed.');
    }

    const { uid, module, recordId, action, version, updatedAt, operationId, deviceId, data } =
      request.data as {
        uid: string;
        module: string;
        recordId: string;
        action?: 'set' | 'delete';
        version?: number;
        updatedAt?: number;
        operationId?: string;
        deviceId?: string;
        data?: Record<string, unknown> | null;
      };

    const db = getProjectFirestore();
    await assertUserNotWriteLocked(db, uid);
    await assertDeviceAuthorized(db, uid, deviceId);

    const serverNowMs = Timestamp.now().toMillis();
    const isDelete = action === 'delete';
    const isPermDelete = isDelete && Boolean((data as any)?.permanentlyDeleted === true);

    if (!isDelete && module !== 'recycle_bin' && module !== 'recycleBin') {
      const blocked = await checkPermanentDeletionRegistry(db, uid, module, recordId);
      if (blocked) {
        throw new HttpsError(
          'failed-precondition',
          'Record was permanently deleted and cannot be recreated.'
        );
      }
    }

    const docRef = db.collection('users').doc(uid).collection(module).doc(recordId);
    const existingSnap = await docRef.get();
    const existingData = existingSnap.exists ? (existingSnap.data() || {}) : {};
    const existingVersion = Number(existingData.version || 0);
    const nextVersion = Math.max(1, Number(version || existingVersion + 1 || 1));
    const metaSnap = await db.collection('users').doc(uid).collection('syncMetadata').doc('status').get();
    const currentGen = Number(metaSnap.data()?.deletionGeneration || 0);
    const resolvedOpId = operationId || `srv_op_${serverNowMs}_${Math.random().toString(36).slice(2, 8)}`;

    if (isPermDelete) {
      await recursiveDeleteDoc(db, docRef);
      await purgeRecordVersionHistory(db, uid, recordId);
      const nextGen = await bumpDeletionGenerationAndRegister(
        db,
        uid,
        module,
        recordId,
        serverNowMs,
        resolvedOpId
      );
      return {
        ok: true,
        id: recordId,
        ownerUid: uid,
        syncedAt: serverNowMs,
        deletionGeneration: nextGen,
        operationId: resolvedOpId,
      };
    }

    const createdAt = Number(existingData.createdAt || (data as any)?.createdAt || updatedAt || serverNowMs);
    const deletionStatus = isDelete ? 'soft_deleted' : String((data as any)?.deletionStatus || 'active');

    await docRef.set(
      {
        id: recordId,
        recordId,
        ownerUid: uid,
        module,
        moduleName: module,
        action: isDelete ? 'delete' : 'set',
        deleted: isDelete,
        version: nextVersion,
        syncStatus: 'SYNCED_TO_CLOUD',
        deletionStatus,
        operationId: resolvedOpId,
        deletionGeneration: currentGen,
        createdAt,
        updatedAt: Number(updatedAt || serverNowMs),
        syncedAt: serverNowMs,
        serverUpdatedAt: FieldValue.serverTimestamp(),
        data: isDelete
          ? { id: recordId, recordId, ownerUid: uid, moduleName: module, deleted: true, deletionStatus }
          : { ...(data || {}), id: recordId, recordId, ownerUid: uid, moduleName: module, _version: nextVersion },
      },
      { merge: true }
    );

    if (!isDelete && module !== 'versionHistory' && module !== 'syncMetadata' && module !== 'devices') {
      const prevInner =
        existingSnap.exists && existingData.data && typeof existingData.data === 'object'
          ? (existingData.data as Record<string, unknown>)
          : null;
      const nextSnapshot = { ...(data || {}), id: recordId, ownerUid: uid };
      const shouldWriteVersion =
        !existingSnap.exists || haveMeaningfulBusinessFieldsChanged(prevInner, nextSnapshot);
      if (shouldWriteVersion) {
        const versionId = `vh_${recordId}_v${nextVersion}_${serverNowMs}`;
        await db.collection('users').doc(uid).collection('versionHistory').doc(versionId).set({
          versionId,
          ownerUid: uid,
          recordId,
          recordName: extractRecordNameServer(module, recordId, nextSnapshot, prevInner),
          moduleName: module,
          version: nextVersion,
          operationType: existingSnap.exists ? 'UPDATE' : 'CREATE',
          operationId: resolvedOpId,
          deletionGeneration: currentGen,
          previousValues: prevInner,
          updatedValues: nextSnapshot,
          snapshot: nextSnapshot,
          createdAt: serverNowMs,
        });
      }
    }

    await touchDeviceLastSync(db, uid, deviceId, serverNowMs);

    return {
      ok: true,
      id: recordId,
      ownerUid: uid,
      version: nextVersion,
      deletionGeneration: currentGen,
      operationId: resolvedOpId,
      syncedAt: serverNowMs,
    };
  }
);

export const processSyncOperation = onCall(
  { enforceAppCheck: true, region: 'asia-south1' },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', 'Authentication required.');
    }
    const validation = validateSyncOperationPayload(request.auth.uid, request.data);
    if (!validation.ok) {
      throw new HttpsError('permission-denied', validation.error || 'Sync operation validation failed.');
    }

    const {
      uid,
      module,
      recordId,
      operationType,
      operationId,
      version,
      deletionGeneration,
      deviceId,
      data,
    } = request.data as {
      uid: string;
      module: string;
      recordId: string;
      operationType: string;
      operationId?: string;
      version?: number;
      deletionGeneration?: number;
      deviceId?: string;
      data?: Record<string, unknown> | null;
    };

    const db = getProjectFirestore();
    await assertUserNotWriteLocked(db, uid);
    await assertDeviceAuthorized(db, uid, deviceId);

    const serverNowMs = Timestamp.now().toMillis();
    const resolvedOpId = operationId || `op_${serverNowMs}`;
    const docRef = db.collection('users').doc(uid).collection(module).doc(recordId);

    if (operationType === 'PERMANENT_DELETE') {
      await recursiveDeleteDoc(db, docRef);
      await purgeRecordVersionHistory(db, uid, recordId);
      const nextGen = await bumpDeletionGenerationAndRegister(
        db,
        uid,
        module,
        recordId,
        serverNowMs,
        resolvedOpId
      );
      return {
        ok: true,
        operationId: resolvedOpId,
        operationType,
        deletionGeneration: nextGen,
        syncedAt: serverNowMs,
      };
    }

    if (module !== 'recycle_bin' && module !== 'recycleBin') {
      const blocked = await checkPermanentDeletionRegistry(db, uid, module, recordId);
      if (blocked) {
        throw new HttpsError(
          'failed-precondition',
          'Rejected stale operation for permanently deleted record.'
        );
      }
    }

    const metaSnap = await db.collection('users').doc(uid).collection('syncMetadata').doc('status').get();
    const serverGen = Number(metaSnap.data()?.deletionGeneration || 0);
    if (
      typeof deletionGeneration === 'number' &&
      deletionGeneration > 0 &&
      deletionGeneration < serverGen &&
      operationType === 'CREATE'
    ) {
      throw new HttpsError('failed-precondition', 'Stale deletion generation rejected.');
    }

    const existingSnap = await docRef.get();
    const existingData = existingSnap.exists ? (existingSnap.data() || {}) : {};
    if (existingData.operationId === resolvedOpId) {
      return {
        ok: true,
        idempotentReplay: true,
        operationId: resolvedOpId,
        version: Number(existingData.version || 1),
        deletionGeneration: serverGen,
        syncedAt: Number(existingData.syncedAt || serverNowMs),
      };
    }

    const isSoftDelete = operationType === 'SOFT_DELETE';
    const nextVersion = Math.max(Number(existingData.version || 0), Number(version || 1));
    const deletionStatus = isSoftDelete
      ? 'soft_deleted'
      : operationType === 'RESTORE' || operationType === 'VERSION_RESTORE'
      ? 'restored'
      : 'active';

    await docRef.set(
      {
        id: recordId,
        recordId,
        ownerUid: uid,
        module,
        moduleName: module,
        action: isSoftDelete ? 'delete' : 'set',
        deleted: isSoftDelete,
        version: nextVersion,
        syncStatus: 'SYNCED_TO_CLOUD',
        deletionStatus,
        operationId: resolvedOpId,
        deletionGeneration: serverGen,
        createdAt: Number(existingData.createdAt || (data as any)?.createdAt || serverNowMs),
        updatedAt: serverNowMs,
        syncedAt: serverNowMs,
        serverUpdatedAt: FieldValue.serverTimestamp(),
        data: isSoftDelete
          ? { id: recordId, recordId, ownerUid: uid, moduleName: module, deleted: true }
          : { ...(data || {}), id: recordId, recordId, ownerUid: uid, moduleName: module, _version: nextVersion },
      },
      { merge: true }
    );

    if (!isSoftDelete && module !== 'versionHistory' && module !== 'syncMetadata' && module !== 'devices') {
      const prevInner =
        existingSnap.exists && existingData.data && typeof existingData.data === 'object'
          ? (existingData.data as Record<string, unknown>)
          : null;
      const nextSnapshot = { ...(data || {}), id: recordId, ownerUid: uid };
      const shouldWriteVersion =
        !existingSnap.exists ||
        operationType === 'VERSION_RESTORE' ||
        operationType === 'RESTORE' ||
        haveMeaningfulBusinessFieldsChanged(prevInner, nextSnapshot);
      if (shouldWriteVersion) {
        const vhId = `vh_${recordId}_v${nextVersion}_${serverNowMs}`;
        await db.collection('users').doc(uid).collection('versionHistory').doc(vhId).set({
          versionId: vhId,
          ownerUid: uid,
          recordId,
          recordName: extractRecordNameServer(module, recordId, nextSnapshot, prevInner),
          moduleName: module,
          version: nextVersion,
          operationType,
          operationId: resolvedOpId,
          deletionGeneration: serverGen,
          previousValues: prevInner,
          updatedValues: nextSnapshot,
          snapshot: nextSnapshot,
          createdAt: serverNowMs,
        });
      }
    }

    await db.collection('users').doc(uid).collection('syncMetadata').doc('status').set(
      {
        ownerUid: uid,
        lastSyncAt: serverNowMs,
        lastOperationId: resolvedOpId,
        deletionGeneration: serverGen,
        updatedAt: serverNowMs,
      },
      { merge: true }
    );

    await touchDeviceLastSync(db, uid, deviceId, serverNowMs);

    return {
      ok: true,
      operationId: resolvedOpId,
      version: nextVersion,
      deletionGeneration: serverGen,
      syncedAt: serverNowMs,
    };
  }
);

export const registerUserDevice = onCall(
  { enforceAppCheck: true, region: 'asia-south1' },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid || uid.startsWith('guest_')) {
      throw new HttpsError('unauthenticated', 'Authenticated owner account required.');
    }
    const body = (request.data || {}) as {
      deviceId?: string;
      platform?: string;
      deviceLabel?: string;
      deviceName?: string;
      appVersion?: string;
      replaceDeviceId?: string;
      confirmReplace?: boolean;
    };
    const deviceId = String(body.deviceId || '').trim();
    if (!deviceId || !/^[a-zA-Z0-9_.\-:]{4,120}$/.test(deviceId)) {
      throw new HttpsError('invalid-argument', 'Valid deviceId is required.');
    }

    const db = getProjectFirestore();
    await assertUserNotWriteLocked(db, uid);
    const serverNowMs = Timestamp.now().toMillis();

    const authColRef = db.collection('deviceAuthorizations').doc(uid).collection('devices');
    const allDevicesSnap = await authColRef.get();
    const existingDevices = allDevicesSnap.docs.map((d) => {
      const data = d.data() || {};
      return {
        deviceId: String(data.deviceId || d.id),
        deviceName: String(data.deviceName || data.deviceLabel || 'Device'),
        deviceLabel: String(data.deviceLabel || data.deviceName || 'Device'),
        platform: String(data.platform || 'web'),
        registeredAt: Number(data.registeredAt || 0),
        lastActiveAt: Number(data.lastActiveAt || 0),
        lastSuccessfulSyncAt: data.lastSuccessfulSyncAt ? Number(data.lastSuccessfulSyncAt) : null,
        authorized: data.authorized !== false,
        deviceStatus: (data.deviceStatus === 'revoked' || data.authorized === false ? 'revoked' : 'active') as
          | 'active'
          | 'revoked',
      };
    });

    const evalRes = evaluateDeviceRegistrationLimit(existingDevices, {
      deviceId,
      replaceDeviceId: body.replaceDeviceId,
      confirmReplace: body.confirmReplace,
    });

    if (evalRes.revoked) {
      throw new HttpsError('permission-denied', 'This device was revoked.');
    }

    if (evalRes.limitReached && !evalRes.allowed) {
      return {
        ok: false,
        limitReached: true,
        maxDevices: MAX_ACTIVE_DEVICES_PER_UID,
        activeDevices: evalRes.activeDevices,
        message: evalRes.error,
      };
    }

    if (evalRes.revokeDeviceId) {
      const revokePatch = {
        authorized: false,
        deviceStatus: 'revoked',
        revokedAt: serverNowMs,
        updatedAt: serverNowMs,
      };
      await Promise.all([
        authColRef.doc(evalRes.revokeDeviceId).set(revokePatch, { merge: true }),
        db.collection('users').doc(uid).collection('devices').doc(evalRes.revokeDeviceId).set(revokePatch, { merge: true }),
        db.collection('users').doc(uid).collection('securityAuditLogs').doc(`dev_rep_${serverNowMs}`).set({
          id: `dev_rep_${serverNowMs}`,
          ownerUid: uid,
          eventType: 'DEVICE_REPLACED_AND_REVOKED',
          severity: 'warning',
          details: `Revoked device ${evalRes.revokeDeviceId} during confirmed 6th-device registration for ${deviceId}.`,
          timestamp: serverNowMs,
          source: 'server',
        }),
      ]);
    }

    const existingAuthDoc = existingDevices.find((d) => d.deviceId === deviceId);
    const resolvedLabel = String(body.deviceName || body.deviceLabel || existingAuthDoc?.deviceLabel || 'Device').slice(
      0,
      80
    );
    const payload = {
      deviceId,
      ownerUid: uid,
      platform: ['web', 'pwa', 'android'].includes(String(body.platform)) ? String(body.platform) : 'web',
      deviceLabel: resolvedLabel,
      deviceName: resolvedLabel,
      appVersion: String(body.appVersion || '2.0.0').slice(0, 32),
      authorized: true,
      deviceStatus: 'active',
      revokedAt: null,
      registeredAt: Number(existingAuthDoc?.registeredAt || serverNowMs),
      lastActiveAt: serverNowMs,
      lastSuccessfulSyncAt: existingAuthDoc?.lastSuccessfulSyncAt ?? null,
      updatedAt: serverNowMs,
    };

    await authColRef.doc(deviceId).set(payload, { merge: true });
    await db.collection('users').doc(uid).collection('devices').doc(deviceId).set(payload, { merge: true });

    const updatedActive = [
      ...evalRes.activeDevices.filter((d) => d.deviceId !== deviceId && d.deviceId !== evalRes.revokeDeviceId),
      payload,
    ];

    return {
      ok: true,
      limitReached: false,
      maxDevices: MAX_ACTIVE_DEVICES_PER_UID,
      deviceId,
      authorized: true,
      revokedDeviceId: evalRes.revokeDeviceId || null,
      registeredAt: payload.registeredAt,
      activeDevices: updatedActive,
    };
  }
);

export const revokeUserDevice = onCall(
  { enforceAppCheck: true, region: 'asia-south1' },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid || uid.startsWith('guest_')) {
      throw new HttpsError('unauthenticated', 'Authenticated owner account required.');
    }
    const { deviceId } = (request.data || {}) as { deviceId?: string };
    const targetDeviceId = String(deviceId || '').trim();
    if (!targetDeviceId || !/^[a-zA-Z0-9_.\-:]{4,120}$/.test(targetDeviceId)) {
      throw new HttpsError('invalid-argument', 'Valid target deviceId is required.');
    }

    const db = getProjectFirestore();
    const serverNowMs = Timestamp.now().toMillis();
    const authRef = db.collection('deviceAuthorizations').doc(uid).collection('devices').doc(targetDeviceId);
    const snap = await authRef.get();
    if (!snap.exists) {
      throw new HttpsError('not-found', 'Registered device not found.');
    }

    const patch = {
      authorized: false,
      deviceStatus: 'revoked',
      revokedAt: serverNowMs,
      updatedAt: serverNowMs,
    };

    await Promise.all([
      authRef.set(patch, { merge: true }),
      db.collection('users').doc(uid).collection('devices').doc(targetDeviceId).set(patch, { merge: true }),
      db.collection('users').doc(uid).collection('securityAuditLogs').doc(`dev_rev_${serverNowMs}`).set({
        id: `dev_rev_${serverNowMs}`,
        ownerUid: uid,
        eventType: 'DEVICE_REVOKED',
        severity: 'warning',
        details: `Revoked authorization for device ${targetDeviceId}. Cloud data preserved.`,
        timestamp: serverNowMs,
        source: 'server',
      }),
    ]);

    return { ok: true, deviceId: targetDeviceId, revokedAt: serverNowMs, cloudDataPreserved: true };
  }
);

export const validateBackupRecord = onCall(
  { enforceAppCheck: true, region: 'asia-south1' },
  async (request) => {
    const uid = request.auth?.uid;
    const validation = validateBackupMetadataPayload(uid, request.data);
    if (!validation.ok || !validation.sanitized) {
      throw new HttpsError('permission-denied', validation.error || 'Backup validation failed.');
    }

    const db = getProjectFirestore();
    await assertUserNotWriteLocked(db, validation.sanitized.ownerUid);

    const serverNowMs = Timestamp.now().toMillis();
    const backupMeta = {
      ...validation.sanitized,
      verified: true,
      serverVerifiedAt: serverNowMs,
      updatedAt: serverNowMs,
    };

    await Promise.all([
      db
        .collection('backupValidation')
        .doc(validation.sanitized.ownerUid)
        .collection('records')
        .doc(validation.sanitized.backupId)
        .set(backupMeta, { merge: true }),
      db
        .collection('users')
        .doc(validation.sanitized.ownerUid)
        .collection('backups')
        .doc(validation.sanitized.backupId)
        .set({ verified: true, serverVerifiedAt: serverNowMs }, { merge: true }),
    ]);

    return { ok: true, backupId: validation.sanitized.backupId, verified: true, serverVerifiedAt: serverNowMs };
  }
);

export const permanentlyDeleteRecord = onCall(
  { enforceAppCheck: true, region: 'asia-south1' },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid || uid.startsWith('guest_')) {
      throw new HttpsError('unauthenticated', 'Authenticated owner account required.');
    }
    const { module, recordId, operationId } = (request.data || {}) as {
      module?: string;
      recordId?: string;
      operationId?: string;
    };
    if (!module || !recordId || !ALLOWED_CLOUD_MODULES.has(module)) {
      throw new HttpsError('invalid-argument', 'Valid module and recordId are required.');
    }

    const db = getProjectFirestore();
    const serverNowMs = Timestamp.now().toMillis();
    const docRef = db.collection('users').doc(uid).collection(module).doc(recordId);
    const existingSnap = await docRef.get();
    const candidatePaths = existingSnap.exists
      ? collectStorageReferencesFromValue(existingSnap.data(), uid)
      : [];

    if (candidatePaths.length > 0) {
      const remainingPayloads: unknown[] = [];
      for (const mod of ALLOWED_CLOUD_MODULES) {
        const snap = await db.collection('users').doc(uid).collection(mod).get();
        snap.docs.forEach((d) => {
          if (mod === module && d.id === recordId) return;
          const docData = d.data() || {};
          if (docData.deleted === true) return;
          remainingPayloads.push(docData);
        });
      }
      const exclusive = findExclusivelyOwnedStoragePaths(candidatePaths, remainingPayloads, uid);
      const bucket = getStorage().bucket();
      for (const p of exclusive) {
        await bucket.file(p).delete({ ignoreNotFound: true }).catch(() => {});
      }
    }

    await recursiveDeleteDoc(db, docRef);
    await purgeRecordVersionHistory(db, uid, recordId);
    const opId = operationId || `perm_${serverNowMs}`;
    const nextGen = await bumpDeletionGenerationAndRegister(
      db,
      uid,
      module,
      recordId,
      serverNowMs,
      opId,
      candidatePaths
    );

    return { ok: true, recordId, module, deletionGeneration: nextGen, deletedAt: serverNowMs };
  }
);

export const restoreVersionSnapshot = onCall(
  { enforceAppCheck: true, region: 'asia-south1' },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid || uid.startsWith('guest_')) {
      throw new HttpsError('unauthenticated', 'Authenticated owner account required.');
    }
    const { versionId } = (request.data || {}) as { versionId?: string };
    if (!versionId || typeof versionId !== 'string') {
      throw new HttpsError('invalid-argument', 'versionId is required.');
    }

    const db = getProjectFirestore();
    await assertUserNotWriteLocked(db, uid);

    const vhSnap = await db.collection('users').doc(uid).collection('versionHistory').doc(versionId).get();
    if (!vhSnap.exists) {
      throw new HttpsError('not-found', 'Version snapshot not found.');
    }
    const vh = vhSnap.data() as Record<string, any>;
    const moduleName = String(vh.moduleName || '');
    const recordId = String(vh.recordId || '');
    if (!moduleName || !recordId || !ALLOWED_CLOUD_MODULES.has(moduleName)) {
      throw new HttpsError('failed-precondition', 'Invalid version snapshot metadata.');
    }

    const blocked = await checkPermanentDeletionRegistry(db, uid, moduleName, recordId);
    if (blocked) {
      throw new HttpsError(
        'failed-precondition',
        'This record was permanently deleted and cannot be restored from version history.'
      );
    }

    const serverNowMs = Timestamp.now().toMillis();
    const targetRef = db.collection('users').doc(uid).collection(moduleName).doc(recordId);
    const curSnap = await targetRef.get();
    const curData = curSnap.exists ? (curSnap.data() || {}) : {};
    const prevInner = curData.data && typeof curData.data === 'object' ? (curData.data as Record<string, unknown>) : null;
    const nextVersion = Math.max(Number(curData.version || 0), Number(vh.version || 0), 1) + 1;
    const metaSnap = await db.collection('users').doc(uid).collection('syncMetadata').doc('status').get();
    const currentGen = Number(metaSnap.data()?.deletionGeneration || 0);
    const opId = `vr_${serverNowMs}_${Math.random().toString(36).slice(2, 7)}`;

    const restoredSnapshot = {
      ...(vh.snapshot || {}),
      id: recordId,
      recordId,
      ownerUid: uid,
      deleted: false,
      _version: nextVersion,
      updatedAt: serverNowMs,
    };

    await targetRef.set(
      {
        id: recordId,
        recordId,
        ownerUid: uid,
        module: moduleName,
        moduleName,
        action: 'set',
        deleted: false,
        version: nextVersion,
        syncStatus: 'SYNCED_TO_CLOUD',
        deletionStatus: 'restored',
        operationId: opId,
        deletionGeneration: currentGen,
        updatedAt: serverNowMs,
        syncedAt: serverNowMs,
        serverUpdatedAt: FieldValue.serverTimestamp(),
        data: restoredSnapshot,
      },
      { merge: true }
    );

    const newVhId = `vh_${recordId}_v${nextVersion}_${serverNowMs}`;
    await db.collection('users').doc(uid).collection('versionHistory').doc(newVhId).set({
      versionId: newVhId,
      ownerUid: uid,
      recordId,
      recordName: extractRecordNameServer(moduleName, recordId, restoredSnapshot, prevInner),
      moduleName,
      version: nextVersion,
      operationType: 'VERSION_RESTORE',
      restoredFromVersionId: versionId,
      operationId: opId,
      deletionGeneration: currentGen,
      previousValues: prevInner,
      updatedValues: restoredSnapshot,
      snapshot: restoredSnapshot,
      createdAt: serverNowMs,
    });

    return {
      ok: true,
      recordId,
      moduleName,
      version: nextVersion,
      restoredFromVersionId: versionId,
      newVersionId: newVhId,
    };
  }
);

// NOTE: Admin custom claim (`role: 'admin'`) assignment is intentionally
// NOT exposed as any Cloud Function or public HTTP endpoint.
// It may only be provisioned one time via trusted server-side Admin SDK CLI.

export const updateAccountGovernance = onCall(
  { enforceAppCheck: true, region: 'asia-south1' },
  async (request) => {
    const authInspection = inspectSuperAdminAuthCaller(request.auth as any);
    if (!authInspection.authorized) {
      if (authInspection.hasSuperAdminClaim) {
        const db = getProjectFirestore();
        const now = Date.now();
        await db.collection('security_logs').add({
          id: `sec_fn_${now}_${Math.random().toString(36).slice(2, 8)}`,
          eventType: 'UNAUTHORIZED_ACCESS',
          email: authInspection.email || 'unknown',
          uid: authInspection.uid || 'unknown',
          details: authInspection.reason,
          timestamp: now,
          source: 'server',
        }).catch(() => {});
      }
      throw new HttpsError('permission-denied', authInspection.reason || 'Admin authorization required.');
    }

    const check = validateGovernanceUpdatePayload(request.data);
    if (!check.ok || !check.sanitized) {
      throw new HttpsError('invalid-argument', check.error || 'Invalid governance payload.');
    }

    const { targetUid, accountStatus, reason, subscriptionPlan, subscriptionStatus } = check.sanitized;
    const db = getProjectFirestore();
    const now = Date.now();
    const prevSnap = await db.collection('account_governance').doc(targetUid).get();
    const prevStatus = String(prevSnap.data()?.accountStatus || 'active');

    const patch: Record<string, unknown> = {
      uid: targetUid,
      updatedAt: now,
    };
    if (accountStatus) {
      patch.accountStatus = accountStatus;
      patch.accountStatusReason = reason || '';
      patch.accountStatusUpdatedAt = now;
      patch.accountStatusUpdatedBy = authInspection.email;
      await getAuth().updateUser(targetUid, {
        disabled: accountStatus === 'suspended' || accountStatus === 'blocked',
      }).catch(() => {});
      if (accountStatus === 'suspended' || accountStatus === 'blocked') {
        await getAuth().revokeRefreshTokens(targetUid).catch(() => {});
      }
    }
    if (subscriptionPlan) patch.subscriptionPlan = subscriptionPlan;
    if (subscriptionStatus) patch.subscriptionStatus = subscriptionStatus;

    await db.collection('account_governance').doc(targetUid).set(patch, { merge: true });

    if (accountStatus) {
      const actionType =
        accountStatus === 'suspended'
          ? 'suspend'
          : accountStatus === 'blocked'
          ? 'block'
          : prevStatus === 'blocked'
          ? 'unblock'
          : 'activate';
      const histId = `act_fn_${now}_${Math.random().toString(36).slice(2, 8)}`;
      await db.collection('account_action_history').doc(histId).set({
        id: histId,
        targetUid,
        actionType,
        previousStatus: prevStatus,
        newStatus: accountStatus,
        reason: reason || '',
        adminUid: authInspection.uid,
        adminEmail: authInspection.email,
        timestamp: now,
      });
      const audId = `aud_fn_${now}_${Math.random().toString(36).slice(2, 8)}`;
      await db.collection('admin_audit_logs').doc(audId).set({
        id: audId,
        adminUid: authInspection.uid,
        adminEmail: authInspection.email,
        targetUid,
        actionType: `ACCOUNT_${actionType.toUpperCase()}`,
        previousStatus: prevStatus,
        newStatus: accountStatus,
        reason: reason || '',
        timestamp: now,
      });
    }
    return { ok: true, uid: targetUid, updatedAt: now };
  }
);

export const updateUserVerification = onCall(
  { enforceAppCheck: true, region: 'asia-south1' },
  async (request) => {
    const authInspection = inspectSuperAdminAuthCaller(request.auth as any);
    if (!authInspection.authorized) {
      throw new HttpsError('permission-denied', authInspection.reason || 'Admin authorization required.');
    }
    const check = validateVerificationUpdatePayload(request.data);
    if (!check.ok || !check.sanitized) {
      throw new HttpsError('invalid-argument', check.error || 'Invalid verification payload.');
    }

    const { targetUid, verificationStatus, blueTick, reason } = check.sanitized;
    const db = getProjectFirestore();
    const now = Date.now();
    const prevSnap = await db.collection('account_governance').doc(targetUid).get();
    const prevData = prevSnap.data() || {};
    const prevStatus = String(prevData.verificationStatus || 'not_verified');
    const prevBlueTick = Boolean(prevData.blueTick === true);

    await db.collection('account_governance').doc(targetUid).set(
      {
        uid: targetUid,
        verificationStatus,
        blueTick,
        verificationReason: reason,
        verifiedAt: blueTick || verificationStatus === 'approved' ? now : null,
        verifiedBy: authInspection.email,
        updatedAt: now,
      },
      { merge: true }
    );

    const histId = `ver_fn_${now}_${Math.random().toString(36).slice(2, 8)}`;
    await db.collection('verification_history').doc(histId).set({
      id: histId,
      targetUid,
      actionType: blueTick ? 'grant_blue_tick' : 'set_verification_status',
      previousStatus: prevStatus,
      newStatus: verificationStatus,
      previousBlueTick: prevBlueTick,
      newBlueTick: blueTick,
      reason,
      adminUid: authInspection.uid,
      adminEmail: authInspection.email,
      timestamp: now,
    });

    const audId = `aud_fn_${now}_${Math.random().toString(36).slice(2, 8)}`;
    await db.collection('admin_audit_logs').doc(audId).set({
      id: audId,
      adminUid: authInspection.uid,
      adminEmail: authInspection.email,
      targetUid,
      actionType: 'VERIFICATION_UPDATED',
      previousStatus: `${prevStatus} (blueTick=${prevBlueTick})`,
      newStatus: `${verificationStatus} (blueTick=${blueTick})`,
      reason,
      timestamp: now,
    });

    return { ok: true, uid: targetUid, verificationStatus, blueTick, updatedAt: now };
  }
);

export const sendUserNotification = onCall(
  { enforceAppCheck: true, region: 'asia-south1' },
  async (request) => {
    const authInspection = inspectSuperAdminAuthCaller(request.auth as any);
    if (!authInspection.authorized) {
      throw new HttpsError('permission-denied', authInspection.reason || 'Admin authorization required.');
    }
    const body = (request.data || {}) as Record<string, unknown>;
    const title = String(body.title || '').trim().slice(0, 160);
    const message = String(body.message || '').trim().slice(0, 2000);
    const type = String(body.type || 'announcement').trim();
    const targetType = body.targetType === 'single' ? 'single' : 'all';
    const targetUid = targetType === 'all' ? 'ALL' : String(body.targetUid || '').trim();
    if (!title || !message || !targetUid) {
      throw new HttpsError('invalid-argument', 'Title, message, and targetUid are required.');
    }

    const db = getProjectFirestore();
    const now = Date.now();
    const notifId = `ntf_fn_${now}_${Math.random().toString(36).slice(2, 8)}`;
    await db.collection('user_notifications').doc(notifId).set({
      id: notifId,
      title,
      message,
      type,
      targetType,
      targetUid,
      deliveryStatus: 'delivered',
      createdByUid: authInspection.uid,
      createdByEmail: authInspection.email,
      createdAt: now,
    });

    const audId = `aud_fn_${now}_${Math.random().toString(36).slice(2, 8)}`;
    await db.collection('admin_audit_logs').doc(audId).set({
      id: audId,
      adminUid: authInspection.uid,
      adminEmail: authInspection.email,
      targetUid,
      actionType: targetType === 'all' ? 'NOTIFICATION_BROADCAST' : 'NOTIFICATION_SINGLE',
      newStatus: `${type}:delivered`,
      reason: title,
      timestamp: now,
    });

    return { ok: true, id: notifId, createdAt: now };
  }
);

async function executeUidAccountDataWipe(
  db: FirebaseFirestore.Firestore,
  uid: string,
  requestId: string
): Promise<{
  deletedUid: string;
  requestId: string;
  cloudDeletedCount: number;
  storageDeletedCount: number;
  deletionGeneration: number;
  verifiedCloudZero: boolean;
  verifiedStorageZero: boolean;
  stages: {
    localDeletion: 'completed';
    firestoreDeletion: 'completed' | 'failed';
    storageDeletion: 'completed' | 'failed';
    backupDeletion: 'completed' | 'failed';
    deviceRevocation: 'completed' | 'failed';
    finalVerification: 'completed' | 'failed';
  };
}> {
  const serverNowMs = Timestamp.now().toMillis();
  const reqRef = db.collection('accountDeletionRequests').doc(uid);
  const lockRef = db.collection('writeLocks').doc(uid);

  const existingReqSnap = await reqRef.get().catch(() => null);
  const prevGen = Number(existingReqSnap?.data()?.deletionGeneration || 0);
  const nextDeletionGeneration = prevGen + 1;

  await reqRef.set(
    {
      requestId,
      uid,
      deletionGeneration: nextDeletionGeneration,
      status: 'Request Submitted',
      requestedAt: serverNowMs,
      updatedAt: serverNowMs,
    },
    { merge: true }
  );

  await lockRef.set(
    {
      uid,
      locked: true,
      requestId,
      reason: 'account_data_deletion',
      deletionGeneration: nextDeletionGeneration,
      lockedAt: serverNowMs,
    },
    { merge: true }
  );

  await reqRef.set({ status: 'Deletion in Progress', updatedAt: Timestamp.now().toMillis() }, { merge: true });

  let cloudDeletedCount = 0;
  let storageDeletedCount = 0;
  let backupsDeletedCount = 0;
  let devicesRevokedCount = 0;

  try {
    const userDocRef = db.collection('users').doc(uid);

    // Count existing backups & devices before recursive purge for stage reporting
    const backupSnap = await userDocRef.collection('backups').get().catch(() => null);
    backupsDeletedCount = backupSnap ? backupSnap.docs.length : 0;
    const devSnap = await userDocRef.collection('devices').get().catch(() => null);
    devicesRevokedCount = devSnap ? devSnap.docs.length : 0;

    // Count & delete all explicitly known modules plus any dynamically created subcollections (e.g., keyVault)
    const visitedCollections = new Set<string>();
    const subcollections = await userDocRef.listCollections().catch(() => []);
    for (const subCol of subcollections) {
      visitedCollections.add(subCol.id);
      const snap = await subCol.get().catch(() => null);
      if (snap && !snap.empty) {
        cloudDeletedCount += snap.docs.length;
      }
    }
    for (const mod of ALLOWED_CLOUD_MODULES) {
      if (visitedCollections.has(mod)) continue;
      const snap = await userDocRef.collection(mod).get().catch(() => null);
      if (snap && !snap.empty) {
        cloudDeletedCount += snap.docs.length;
        for (const d of snap.docs) {
          await recursiveDeleteDoc(db, d.ref);
        }
      }
    }

    // Recursively delete entire users/{uid} document + every subcollection (keyVault, backups, versionHistory, devices, etc.)
    if (typeof (db as any).recursiveDelete === 'function') {
      await (db as any).recursiveDelete(userDocRef);
    } else {
      for (const subCol of subcollections) {
        const snap = await subCol.get().catch(() => null);
        if (snap && !snap.empty) {
          for (const d of snap.docs) {
            await recursiveDeleteDoc(db, d.ref);
          }
        }
      }
      await userDocRef.delete().catch(() => {});
    }

    // Also delete any shared_hisab documents owned exclusively by this uid
    const sharedSnap = await db.collection('shared_hisab').where('ownerUid', '==', uid).get().catch(() => null);
    if (sharedSnap && !sharedSnap.empty) {
      cloudDeletedCount += sharedSnap.docs.length;
      for (const d of sharedSnap.docs) {
        await recursiveDeleteDoc(db, d.ref);
      }
    }

    // Clean permanentDeletionRegistry, deviceAuthorizations, backupValidation & account_governance
    const permSnap = await db.collection('permanentDeletionRegistry').doc(uid).collection('records').get().catch(() => null);
    if (permSnap && !permSnap.empty) {
      for (const d of permSnap.docs) await d.ref.delete().catch(() => {});
    }
    await db.collection('permanentDeletionRegistry').doc(uid).delete().catch(() => {});

    const devAuthSnap = await db.collection('deviceAuthorizations').doc(uid).collection('devices').get().catch(() => null);
    if (devAuthSnap && !devAuthSnap.empty) {
      devicesRevokedCount = Math.max(devicesRevokedCount, devAuthSnap.docs.length);
      for (const d of devAuthSnap.docs) await d.ref.delete().catch(() => {});
    }
    await db.collection('deviceAuthorizations').doc(uid).delete().catch(() => {});
    await recursiveDeleteDoc(db, db.collection('backupValidation').doc(uid)).catch(() => {});
    await db.collection('account_governance').doc(uid).delete().catch(() => {});

    const bucket = getStorage().bucket();
    const [files] = await bucket.getFiles({ prefix: `users/${uid}/` }).catch(() => [[]]);
    storageDeletedCount = Array.isArray(files) ? files.length : 0;
    if (storageDeletedCount > 0) {
      await bucket.deleteFiles({ prefix: `users/${uid}/`, force: true }).catch(async () => {
        for (const f of files) {
          await f.delete({ ignoreNotFound: true }).catch(() => {});
        }
      });
    }

    // Real post-wipe verification before confirming deletion
    let verifiedCloudZero = true;
    const postSubcols = await userDocRef.listCollections().catch(() => []);
    for (const subCol of postSubcols) {
      const checkSnap = await subCol.limit(1).get().catch(() => null);
      if (checkSnap && !checkSnap.empty) {
        verifiedCloudZero = false;
        break;
      }
    }
    const postUserDoc = await userDocRef.get().catch(() => null);
    if (postUserDoc?.exists) {
      verifiedCloudZero = false;
    }

    const [postFiles] = await bucket.getFiles({ prefix: `users/${uid}/`, maxResults: 1 }).catch(() => [[]]);
    const verifiedStorageZero = !Array.isArray(postFiles) || postFiles.length === 0;

    const stages = {
      localDeletion: 'completed' as const,
      firestoreDeletion: verifiedCloudZero ? ('completed' as const) : ('failed' as const),
      storageDeletion: verifiedStorageZero ? ('completed' as const) : ('failed' as const),
      backupDeletion: verifiedCloudZero && verifiedStorageZero ? ('completed' as const) : ('failed' as const),
      deviceRevocation: verifiedCloudZero ? ('completed' as const) : ('failed' as const),
      finalVerification: verifiedCloudZero && verifiedStorageZero ? ('completed' as const) : ('failed' as const),
    };

    if (!verifiedCloudZero || !verifiedStorageZero) {
      const errAt = Timestamp.now().toMillis();
      await reqRef.set(
        {
          requestId,
          uid,
          deletionGeneration: nextDeletionGeneration,
          status: 'Partial Failure',
          verifiedCloudZero,
          verifiedStorageZero,
          stages,
          lastError: 'Residual cloud data detected during post-deletion verification.',
          updatedAt: errAt,
        },
        { merge: true }
      );
      await lockRef.set({ uid, locked: false, unlockedAt: errAt }, { merge: true }).catch(() => {});
      throw new HttpsError('internal', 'Residual cloud data remained after wipe; please retry.');
    }

    const confirmedAt = Timestamp.now().toMillis();
    await reqRef.set(
      {
        requestId,
        uid,
        deletionGeneration: nextDeletionGeneration,
        status: 'Firebase Deletion Confirmed',
        confirmedAt,
        updatedAt: confirmedAt,
        cloudDeletedCount,
        storageDeletedCount,
        backupsDeletedCount,
        devicesRevokedCount,
        verifiedCloudZero: true,
        verifiedStorageZero: true,
        stages,
      },
      { merge: true }
    );

    const notifId = `del_ok_${confirmedAt}`;
    await db.collection('user_notifications').doc(notifId).set({
      id: notifId,
      title: 'GAULE Calculator – Data Deletion Successful',
      message: 'All data stored in your GAULE Calculator account has been permanently deleted from Firebase.',
      type: 'account_data_deletion',
      targetType: 'single',
      targetUid: uid,
      deliveryStatus: 'delivered',
      createdAt: confirmedAt,
    });

    await lockRef.set(
      {
        uid,
        locked: false,
        unlockedAt: confirmedAt,
        completedRequestId: requestId,
        deletionGeneration: nextDeletionGeneration,
      },
      { merge: true }
    );

    // NOTE: Intentionally NEVER calls getAuth().deleteUser(uid). Google Account & Auth remain intact.
    return {
      deletedUid: uid,
      requestId,
      cloudDeletedCount,
      storageDeletedCount,
      deletionGeneration: nextDeletionGeneration,
      verifiedCloudZero: true,
      verifiedStorageZero: true,
      stages,
    };
  } catch (err: any) {
    const errAt = Timestamp.now().toMillis();
    await reqRef.set(
      {
        requestId,
        uid,
        deletionGeneration: nextDeletionGeneration,
        status: 'Partial Failure',
        lastError: String(err?.message || 'Cloud deletion interrupted').slice(0, 300),
        updatedAt: errAt,
      },
      { merge: true }
    );
    await lockRef.set({ uid, locked: false, unlockedAt: errAt }, { merge: true }).catch(() => {});
    throw err;
  }
}

export const requestAccountDataDeletion = onCall(
  { enforceAppCheck: true, region: 'asia-south1' },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid || uid.startsWith('guest_')) {
      throw new HttpsError('unauthenticated', 'Authenticated owner account required.');
    }
    const body = (request.data || {}) as { uid?: string; requestId?: string };
    if (body.uid && body.uid !== uid) {
      throw new HttpsError('permission-denied', 'Cannot delete another user account.');
    }
    const requestId = String(body.requestId || `acct_del_${Date.now()}`);
    const db = getProjectFirestore();
    const res = await executeUidAccountDataWipe(db, uid, requestId);
    return {
      ok: true,
      ...res,
      notification: {
        title: 'GAULE Calculator – Data Deletion Successful',
        message: 'All data stored in your GAULE Calculator account has been permanently deleted from Firebase.',
      },
    };
  }
);

export const purgeUserAccount = onCall(
  { enforceAppCheck: true, region: 'asia-south1' },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid || uid.startsWith('guest_')) {
      throw new HttpsError('unauthenticated', 'Authenticated owner account required.');
    }

    const requestedUid = (request.data as { uid?: string; requestId?: string } | undefined)?.uid;
    if (requestedUid && requestedUid !== uid) {
      throw new HttpsError('permission-denied', 'Cannot delete another user account.');
    }

    const requestId = String((request.data as any)?.requestId || `purge_${Date.now()}`);
    const db = getProjectFirestore();
    const res = await executeUidAccountDataWipe(db, uid, requestId);
    return { ok: true, deletedUid: res.deletedUid, cloudDeletedCount: res.cloudDeletedCount, storageDeletedCount: res.storageDeletedCount };
  }
);

export const onAccountGovernanceWrite = onDocumentWritten(
  { document: 'account_governance/{userId}', database: DATABASE_ID, region: 'asia-south1' },
  async () => {
    const db = getProjectFirestore();
    const nowMs = Date.now();
    const dauDateKey = getKathmanduDateKeyServer(nowMs);
    const snap = await db.collection('account_governance').get();
    let totalAccounts = 0;
    let activeAccounts = 0;
    let suspendedAccounts = 0;
    let blockedAccounts = 0;
    let premiumAccounts = 0;
    const dauUids = new Set<string>();

    snap.forEach((docSnap) => {
      const d = docSnap.data() || {};
      const uid = String(d.uid || docSnap.id);
      if (uid.startsWith('guest_') || d.accountStatus === 'guest') return;
      totalAccounts += 1;
      if (d.accountStatus === 'suspended') {
        suspendedAccounts += 1;
      } else if (d.accountStatus === 'blocked') {
        blockedAccounts += 1;
      } else {
        activeAccounts += 1;
      }
      if (d.lastActiveDateKathmandu === dauDateKey) {
        dauUids.add(uid);
      }
      if (d.subscriptionPlan && d.subscriptionPlan !== 'free') {
        premiumAccounts += 1;
      }
    });

    await db.collection('operational_analytics').doc('summary').set(
      {
        id: 'summary',
        totalAccounts,
        activeAccounts,
        suspendedAccounts,
        blockedAccounts,
        dailyActiveUsers: dauUids.size,
        dauDateKey,
        premiumAccounts,
        updatedAt: nowMs,
      },
      { merge: true }
    );
  }
);

/**
 * Stamps server-authoritative 30-day deletion & expiration timestamps whenever a
 * Recycle Bin entry is created or updated to `active`. Never trusts client clock.
 */
export const onRecycleBinWrite = onDocumentWritten(
  { document: 'users/{userId}/recycle_bin/{recordId}', database: DATABASE_ID, region: 'asia-south1' },
  async (event) => {
    const afterSnap = event.data?.after;
    if (!afterSnap || !afterSnap.exists) return;

    const { userId, recordId } = event.params;
    const raw = (afterSnap.data() || {}) as Record<string, any>;
    const innerData = (raw.data && typeof raw.data === 'object' ? raw.data : {}) as Record<string, any>;
    const status = String(raw.deletionStatus || innerData.deletionStatus || (raw.deleted ? 'permanently_deleted' : 'active'));

    if (status !== 'active') return;

    const createTimeMs = afterSnap.createTime ? afterSnap.createTime.toMillis() : null;
    const existingServerDeletedMs =
      raw.serverDeletedAt && typeof raw.serverDeletedAt.toMillis === 'function'
        ? raw.serverDeletedAt.toMillis()
        : createTimeMs;
    const serverNowMs = Timestamp.now().toMillis();
    const window = computeTrustedRetentionWindow(serverNowMs, existingServerDeletedMs);

    const alreadyStamped =
      innerData.serverVerified === true &&
      typeof raw.expiresAtMs === 'number' &&
      raw.expiresAtMs === window.expiresAtMs &&
      raw.serverDeletedAt &&
      raw.serverExpiresAt;

    if (alreadyStamped) return;

    const db = getProjectFirestore();
    const serverDeletedTs = Timestamp.fromMillis(window.deletedAtMs);
    const serverExpiresTs = Timestamp.fromMillis(window.expiresAtMs);

    await db.collection('users').doc(userId).collection('recycle_bin').doc(recordId).set(
      {
        ownerUid: userId,
        recordId,
        deletionStatus: 'active',
        serverDeletedAt: serverDeletedTs,
        serverExpiresAt: serverExpiresTs,
        expiresAtMs: window.expiresAtMs,
        data: {
          ...innerData,
          recordId,
          ownerUid: userId,
          deletionStatus: 'active',
          deletedAt: window.deletedAtMs,
          expiresAt: window.expiresAtMs,
          retentionSource: 'firebase_server_timestamp',
          serverVerified: true,
        },
      },
      { merge: true }
    );
  }
);

/**
 * Restores a UID-owned non-expired Recycle Bin record back into its original
 * Firestore collection with conflict-safe checks and zero duplicates.
 */
export const restoreRecycleBinItem = onCall(
  { enforceAppCheck: true, region: 'asia-south1' },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid || uid.startsWith('guest_')) {
      throw new HttpsError('unauthenticated', 'Authenticated owner account required.');
    }

    const { recordId, forceOverwrite } = (request.data || {}) as {
      recordId?: string;
      forceOverwrite?: boolean;
    };
    if (!recordId || typeof recordId !== 'string') {
      throw new HttpsError('invalid-argument', 'recordId is required.');
    }

    const db = getProjectFirestore();
    const recycleRef = db.collection('users').doc(uid).collection('recycle_bin').doc(recordId);
    const recycleSnap = await recycleRef.get();
    if (!recycleSnap.exists) {
      throw new HttpsError('not-found', 'Recycle Bin item not found.');
    }

    const raw = (recycleSnap.data() || {}) as Record<string, any>;
    const inner = (raw.data && typeof raw.data === 'object' ? raw.data : {}) as Record<string, any>;
    if ((raw.ownerUid && raw.ownerUid !== uid) || (inner.ownerUid && inner.ownerUid !== uid)) {
      throw new HttpsError('permission-denied', 'Ownership mismatch.');
    }

    const status = String(raw.deletionStatus || inner.deletionStatus || 'active');
    if (status !== 'active') {
      throw new HttpsError('failed-precondition', `Cannot restore record with status "${status}".`);
    }

    const serverNowMs = Timestamp.now().toMillis();
    const expiresAtMs = Number(
      raw.expiresAtMs ||
        (raw.serverExpiresAt?.toMillis ? raw.serverExpiresAt.toMillis() : 0) ||
        inner.expiresAt ||
        0
    );
    if (expiresAtMs > 0 && isRecordExpired(expiresAtMs, serverNowMs)) {
      throw new HttpsError('deadline-exceeded', 'Retention period (30 days) has expired.');
    }

    const originalCollection = String(inner.originalCollection || '');
    const originalDocumentId = String(inner.originalDocumentId || '');
    if (!originalCollection || !originalDocumentId || !ALLOWED_CLOUD_MODULES.has(originalCollection)) {
      throw new HttpsError('failed-precondition', 'Original module or document ID is invalid.');
    }

    await assertUserNotWriteLocked(db, uid);
    const blocked = await checkPermanentDeletionRegistry(db, uid, originalCollection, originalDocumentId);
    if (blocked) {
      throw new HttpsError('failed-precondition', 'This record was permanently deleted and can no longer be restored.');
    }

    const targetRef = db.collection('users').doc(uid).collection(originalCollection).doc(originalDocumentId);
    const existingTargetSnap = await targetRef.get();
    const existingTargetData = existingTargetSnap.exists ? (existingTargetSnap.data() as Record<string, any>) : null;
    const snapshotPayload = (inner.originalData && typeof inner.originalData === 'object' ? inner.originalData : {}) as Record<string, any>;
    const snapshotUpdatedAt = Number(snapshotPayload.updatedAt || inner.deletedAt || 0);

    const conflict = checkRestoreConflict(existingTargetData, snapshotUpdatedAt);
    if (conflict.hasConflict && !forceOverwrite) {
      return {
        ok: false,
        conflict: true,
        reason: conflict.reason,
        existingUpdatedAt: conflict.existingUpdatedAt,
        snapshotUpdatedAt: conflict.snapshotUpdatedAt,
      };
    }

    const nextVersion =
      Math.max(1, Number(existingTargetData?.version || 0), Number(snapshotPayload._version || 0)) + 1;

    await targetRef.set(
      {
        id: originalDocumentId,
        recordId: originalDocumentId,
        ownerUid: uid,
        module: originalCollection,
        moduleName: originalCollection,
        action: 'set',
        deleted: false,
        version: nextVersion,
        syncStatus: 'SYNCED_TO_CLOUD',
        deletionStatus: 'restored',
        updatedAt: serverNowMs,
        syncedAt: serverNowMs,
        data: {
          ...snapshotPayload,
          id: originalDocumentId,
          recordId: originalDocumentId,
          ownerUid: uid,
          deleted: false,
          _version: nextVersion,
          updatedAt: serverNowMs,
        },
      },
      { merge: true }
    );

    await recycleRef.set(
      {
        action: 'delete',
        deleted: true,
        deletionStatus: 'restored',
        updatedAt: serverNowMs,
        syncedAt: serverNowMs,
        data: {
          id: recordId,
          recordId,
          ownerUid: uid,
          originalCollection,
          originalDocumentId,
          deletionStatus: 'restored',
          restoredAt: serverNowMs,
        },
      },
      { merge: true }
    );

    await db.collection('users').doc(uid).collection('securityAuditLogs').doc(`rb_res_${serverNowMs}`).set({
      id: `rb_res_${serverNowMs}`,
      ownerUid: uid,
      eventType: 'RECYCLE_BIN_RESTORED',
      severity: 'info',
      details: `Restored ${originalCollection}/${originalDocumentId} from Recycle Bin.`,
      timestamp: serverNowMs,
      source: 'server',
    });

    return {
      ok: true,
      conflict: false,
      originalCollection,
      originalDocumentId,
      restoredAt: serverNowMs,
    };
  }
);

/**
 * Permanently deletes a Recycle Bin item: creates an anti-resurrection tombstone in
 * permanentDeletionRegistry, removes exclusively owned Firebase Storage attachments
 * (preserving shared assets), recursively purges target doc/subcollections + versionHistory.
 */
export const permanentlyDeleteRecycleBinItem = onCall(
  { enforceAppCheck: true, region: 'asia-south1' },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid || uid.startsWith('guest_')) {
      throw new HttpsError('unauthenticated', 'Authenticated owner account required.');
    }

    const { recordId } = (request.data || {}) as { recordId?: string };
    if (!recordId || typeof recordId !== 'string') {
      throw new HttpsError('invalid-argument', 'recordId is required.');
    }

    const db = getProjectFirestore();
    const recycleRef = db.collection('users').doc(uid).collection('recycle_bin').doc(recordId);
    const recycleSnap = await recycleRef.get();
    if (!recycleSnap.exists) {
      throw new HttpsError('not-found', 'Recycle Bin item not found.');
    }

    const raw = (recycleSnap.data() || {}) as Record<string, any>;
    const inner = (raw.data && typeof raw.data === 'object' ? raw.data : {}) as Record<string, any>;
    if ((raw.ownerUid && raw.ownerUid !== uid) || (inner.ownerUid && inner.ownerUid !== uid)) {
      throw new HttpsError('permission-denied', 'Ownership mismatch.');
    }

    const candidatePaths = Array.from(
      new Set([
        ...(Array.isArray(inner.attachmentReferences) ? inner.attachmentReferences : []),
        ...collectStorageReferencesFromValue(inner.originalData, uid),
        ...collectStorageReferencesFromValue(inner.cascadeChildren, uid),
      ])
    );

    let deletedStorageCount = 0;
    let failedStorageCount = 0;
    const deletedPaths: string[] = [];
    if (candidatePaths.length > 0) {
      const remainingPayloads: unknown[] = [];
      for (const mod of ALLOWED_CLOUD_MODULES) {
        const snap = await db.collection('users').doc(uid).collection(mod).get();
        snap.docs.forEach((d) => {
          if ((mod === 'recycle_bin' || mod === 'recycleBin') && d.id === recordId) return;
          const docData = d.data() || {};
          if (docData.deleted === true) return;
          if ((mod === 'recycle_bin' || mod === 'recycleBin') && docData.deletionStatus && docData.deletionStatus !== 'active') return;
          remainingPayloads.push(docData);
        });
      }

      const exclusivePaths = findExclusivelyOwnedStoragePaths(candidatePaths, remainingPayloads, uid);
      const bucket = getStorage().bucket();
      for (const path of exclusivePaths) {
        try {
          await bucket.file(path).delete({ ignoreNotFound: true });
          deletedStorageCount += 1;
          deletedPaths.push(path);
        } catch {
          failedStorageCount += 1;
        }
      }
    }

    const originalCollection = String(inner.originalCollection || '');
    const originalDocumentId = String(inner.originalDocumentId || '');
    const serverNowMs = Timestamp.now().toMillis();

    if (originalCollection && originalDocumentId && ALLOWED_CLOUD_MODULES.has(originalCollection)) {
      if (originalCollection === 'hamroPasal') {
        const subType = String(inner.originalSubType || '');
        const entity = subType.startsWith('pasal_') ? subType.slice('pasal_'.length) : '';
        const shopId = String(inner.originalData?.shopId || inner.originalData?.__pasalShopId || '');
        const idsToDelete = new Set<string>([originalDocumentId]);
        if (entity) {
          idsToDelete.add(`${entity}_${originalDocumentId}`);
          if (shopId && entity !== 'shop') {
            idsToDelete.add(`${entity}_${shopId}_${originalDocumentId}`);
          }
        }
        for (const docId of idsToDelete) {
          await recursiveDeleteDoc(db, db.collection('users').doc(uid).collection('hamroPasal').doc(docId));
        }
      } else if (originalCollection !== 'milkManagement' && originalCollection !== 'bankInvestment') {
        await recursiveDeleteDoc(db, db.collection('users').doc(uid).collection(originalCollection).doc(originalDocumentId));
      }
      await purgeRecordVersionHistory(db, uid, originalDocumentId);
      await bumpDeletionGenerationAndRegister(
        db,
        uid,
        originalCollection,
        originalDocumentId,
        serverNowMs,
        `rb_perm_${serverNowMs}`,
        deletedPaths
      );
    }

    if (Array.isArray(inner.cascadeChildren)) {
      for (const child of inner.cascadeChildren) {
        const col = String(child?.collection || '');
        const cId = String(child?.documentId || '');
        if (!col || !cId || !ALLOWED_CLOUD_MODULES.has(col)) continue;
        if (col === 'milkManagement' || col === 'bankInvestment' || col === 'recycle_bin' || col === 'recycleBin') continue;
        if (col === 'hamroPasal') {
          const cEntity = String(child?.subType || '').replace(/^pasal_/, '');
          const cShopId = String(child?.data?.shopId || inner.originalData?.shopId || '');
          const cIds = new Set<string>([cId]);
          if (cEntity) {
            cIds.add(`${cEntity}_${cId}`);
            if (cShopId && cEntity !== 'shop') {
              cIds.add(`${cEntity}_${cShopId}_${cId}`);
            }
          }
          for (const cid of cIds) {
            await recursiveDeleteDoc(db, db.collection('users').doc(uid).collection('hamroPasal').doc(cid));
          }
        } else {
          await recursiveDeleteDoc(db, db.collection('users').doc(uid).collection(col).doc(cId));
        }
        await purgeRecordVersionHistory(db, uid, cId);
        await bumpDeletionGenerationAndRegister(db, uid, col, cId, serverNowMs, `rb_perm_child_${serverNowMs}`);
      }
    }

    await recursiveDeleteDoc(db, recycleRef);
    await recursiveDeleteDoc(db, db.collection('users').doc(uid).collection('recycleBin').doc(recordId));

    await db.collection('users').doc(uid).collection('securityAuditLogs').doc(`rb_perm_${serverNowMs}`).set({
      id: `rb_perm_${serverNowMs}`,
      ownerUid: uid,
      eventType: 'RECYCLE_BIN_PERMANENT_DELETE',
      severity: 'warning',
      details: `Permanently purged ${originalCollection || 'record'}/${originalDocumentId || recordId} (${deletedStorageCount} files removed).`,
      timestamp: serverNowMs,
      source: 'server',
    });

    return {
      ok: true,
      recordId,
      deletedStorageCount,
      storageCleanupPending: failedStorageCount > 0,
    };
  }
);

/**
 * Scheduled Cloud Function running every 6 hours to permanently purge Recycle Bin
 * items whose 30-day server-trusted retention deadline has expired.
 * Deletes Firestore docs + nested subcollections + exclusive Storage files + records permanentDeletionRegistry.
 */
export const purgeExpiredRecycleBinRecords = onSchedule(
  { schedule: 'every 6 hours', region: 'asia-south1' },
  async () => {
    const db = getProjectFirestore();
    const bucket = getStorage().bucket();
    const serverNowMs = Timestamp.now().toMillis();

    for (const collectionGroupName of ['recycle_bin', 'recycleBin']) {
      let lastDocSnap: FirebaseFirestore.QueryDocumentSnapshot | null = null;

      await runPaginatedExpiryCleanup({
        pageSize: 100,
        serverNowMs,
        fetchPage: async (_cursorIdx, pageSize) => {
          let q = db
            .collectionGroup(collectionGroupName)
            .where('deletionStatus', '==', 'active')
            .where('expiresAtMs', '<=', serverNowMs)
            .orderBy('expiresAtMs', 'asc')
            .limit(pageSize);

          if (lastDocSnap) {
            q = q.startAfter(lastDocSnap);
          }

          const snap = await q.get();
          if (snap.empty) return [];
          lastDocSnap = snap.docs[snap.docs.length - 1];

          return snap.docs.map((docSnap) => {
            const raw = (docSnap.data() || {}) as Record<string, any>;
            const inner = (raw.data && typeof raw.data === 'object' ? raw.data : {}) as Record<string, any>;
            const pathParts = docSnap.ref.path.split('/');
            const pathUid = pathParts.length >= 2 ? pathParts[1] : '';
            const ownerUid = String(raw.ownerUid || inner.ownerUid || pathUid);

            return {
              ownerUid,
              recordId: String(raw.recordId || docSnap.id),
              originalCollection: String(inner.originalCollection || ''),
              originalDocumentId: String(inner.originalDocumentId || ''),
              expiresAtMs: Number(
                raw.expiresAtMs ||
                  (raw.serverExpiresAt?.toMillis ? raw.serverExpiresAt.toMillis() : 0) ||
                  inner.expiresAt ||
                  0
              ),
              deletionStatus: String(raw.deletionStatus || inner.deletionStatus || 'active'),
              attachmentReferences: Array.isArray(inner.attachmentReferences)
                ? inner.attachmentReferences.map(String)
                : [],
              payload: { originalData: inner.originalData, cascadeChildren: inner.cascadeChildren },
            };
          });
        },
        getRemainingUserPayloads: async (ownerUid, excludingRecordId) => {
          const remaining: unknown[] = [];
          for (const mod of ALLOWED_CLOUD_MODULES) {
            const snap = await db.collection('users').doc(ownerUid).collection(mod).get();
            snap.docs.forEach((d) => {
              if ((mod === 'recycle_bin' || mod === 'recycleBin') && d.id === excludingRecordId) return;
              const docData = d.data() || {};
              if (docData.deleted === true) return;
              if ((mod === 'recycle_bin' || mod === 'recycleBin') && docData.deletionStatus && docData.deletionStatus !== 'active') return;
              remaining.push(docData);
            });
          }
          return remaining;
        },
        deleteStoragePath: async (_ownerUid, storagePath) => {
          await bucket.file(storagePath).delete({ ignoreNotFound: true });
        },
        deleteTargetRecord: async (ownerUid, colName, docId) => {
          if (!ALLOWED_CLOUD_MODULES.has(colName)) return;
          if (colName === 'milkManagement' || colName === 'bankInvestment' || colName === 'recycle_bin' || colName === 'recycleBin') return;
          await recursiveDeleteDoc(db, db.collection('users').doc(ownerUid).collection(colName).doc(docId));
          await purgeRecordVersionHistory(db, ownerUid, docId);
        },
        markExpiredTombstone: async (doc, opts) => {
          if (doc.originalCollection && doc.originalDocumentId) {
            await bumpDeletionGenerationAndRegister(
              db,
              doc.ownerUid,
              doc.originalCollection,
              doc.originalDocumentId,
              opts.serverNowMs,
              `sched_exp_${opts.serverNowMs}`
            );
          }
          await recursiveDeleteDoc(db, db.collection('users').doc(doc.ownerUid).collection('recycle_bin').doc(doc.recordId));
          await recursiveDeleteDoc(db, db.collection('users').doc(doc.ownerUid).collection('recycleBin').doc(doc.recordId));
        },
      });
    }
  }
);
