"use strict";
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.deleteFeedbackTicketAdmin = exports.onFeedbackTicketWritten = exports.purgeExpiredRecycleBinRecords = exports.permanentlyDeleteRecycleBinItem = exports.restoreRecycleBinItem = exports.onRecycleBinWrite = exports.onAccountGovernanceWrite = exports.purgeUserAccount = exports.requestAccountDataDeletion = exports.deleteMyAccountData = exports.DeleteMyAccountData = exports.sendUserNotification = exports.updateUserVerification = exports.updateAccountGovernance = exports.restoreVersionSnapshot = exports.permanentlyDeleteRecord = exports.validateBackupRecord = exports.revokeUserDevice = exports.registerUserDevice = exports.processSyncOperation = exports.verifyOwnershipAndWriteRecord = void 0;
const app_1 = require("firebase-admin/app");
const auth_1 = require("firebase-admin/auth");
const firestore_1 = require("firebase-admin/firestore");
const storage_1 = require("firebase-admin/storage");
const messaging_1 = require("firebase-admin/messaging");
const https_1 = require("firebase-functions/v2/https");
const firestore_2 = require("firebase-functions/v2/firestore");
const scheduler_1 = require("firebase-functions/v2/scheduler");
const validation_js_1 = require("./validation.js");
const recycleBinLogic_js_1 = require("./recycleBinLogic.js");
const accountWipeEngine_js_1 = require("./accountWipeEngine.js");
(0, app_1.initializeApp)();
const DATABASE_ID = 'ai-studio-gaulecalculator0-e943f2a9-3a59-4442-b278-b97ebe7eb957';
function getProjectFirestore() {
    try {
        return (0, firestore_1.getFirestore)(DATABASE_ID);
    }
    catch {
        return (0, firestore_1.getFirestore)();
    }
}
function makeRegistryKey(moduleName, recordId) {
    const safeMod = String(moduleName || 'record').replace(/[^a-zA-Z0-9_.\-:]/g, '_').slice(0, 60);
    const safeId = String(recordId || 'id').replace(/[^a-zA-Z0-9_.\-:]/g, '_').slice(0, 120);
    return `${safeMod}__${safeId}`;
}
async function assertUserNotWriteLocked(db, uid) {
    const lockSnap = await db.collection('writeLocks').doc(uid).get();
    if (lockSnap.exists && lockSnap.data()?.locked === true) {
        throw new https_1.HttpsError('failed-precondition', 'Account data deletion is currently in progress. Writes are temporarily locked.');
    }
}
async function assertSyncWriteAllowed(db, uid, options = {}) {
    const [lockSnap, tombSnap, metaSnap, devSnap] = await Promise.all([
        db.collection('writeLocks').doc(uid).get().catch(() => null),
        db.collection('deletionTombstones').doc(uid).get().catch(() => null),
        db.collection('users').doc(uid).collection('syncMetadata').doc('status').get().catch(() => null),
        options.deviceId
            ? db.collection('deviceAuthorizations').doc(uid).collection('devices').doc(options.deviceId).get().catch(() => null)
            : Promise.resolve(null),
    ]);
    const devData = devSnap && devSnap.exists ? (devSnap.data() || {}) : null;
    const guard = (0, validation_js_1.evaluateSyncWriteGuard)({
        writeLocked: Boolean(lockSnap?.exists && lockSnap.data()?.locked === true),
        deviceId: options.deviceId,
        clientDeletionGeneration: options.clientDeletionGeneration,
        recordUpdatedAt: options.recordUpdatedAt,
        operationType: options.operationType,
        tombstone: tombSnap?.exists ? tombSnap.data() : null,
        syncMetaGeneration: Number(metaSnap?.data()?.deletionGeneration || 0),
        deviceDoc: options.deviceId
            ? {
                exists: Boolean(devSnap?.exists),
                authorized: devData?.authorized,
                deviceStatus: devData?.deviceStatus,
                registeredAt: Number(devData?.registeredAt || 0),
            }
            : null,
    });
    if (!guard.allowed) {
        throw new https_1.HttpsError(guard.code || 'failed-precondition', guard.error || 'Sync operation rejected.');
    }
    return {
        effectiveDeletionGeneration: guard.effectiveDeletionGeneration,
        deletedBeforeAt: guard.deletedBeforeAt,
    };
}
async function touchDeviceLastSync(db, uid, deviceId, serverNowMs) {
    if (!deviceId || typeof deviceId !== 'string')
        return;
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
function extractRecordNameServer(moduleName, recordId, payload, fallback) {
    const src = payload || fallback || {};
    const candidate = src.title ||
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
async function checkPermanentDeletionRegistry(db, uid, moduleName, recordId) {
    const key = makeRegistryKey(moduleName, recordId);
    const specificSnap = await db
        .collection('permanentDeletionRegistry')
        .doc(uid)
        .collection('records')
        .doc(key)
        .get();
    if (specificSnap.exists && specificSnap.data()?.permanent === true)
        return true;
    const docQuery = await db
        .collection('permanentDeletionRegistry')
        .doc(uid)
        .collection('records')
        .where('recordId', '==', recordId)
        .limit(1)
        .get();
    return !docQuery.empty;
}
async function bumpDeletionGenerationAndRegister(db, uid, moduleName, recordId, serverNowMs, operationId, deletedStoragePaths = []) {
    const syncMetaRef = db.collection('users').doc(uid).collection('syncMetadata').doc('status');
    const gen = await db.runTransaction(async (tx) => {
        const metaSnap = await tx.get(syncMetaRef);
        const currentGen = Number(metaSnap.data()?.deletionGeneration || 0);
        const nextGen = currentGen + 1;
        tx.set(syncMetaRef, {
            ownerUid: uid,
            deletionGeneration: nextGen,
            lastPermanentDeleteAt: serverNowMs,
            updatedAt: serverNowMs,
        }, { merge: true });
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
            serverConfirmedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        return nextGen;
    });
    return gen;
}
async function purgeRecordVersionHistory(db, uid, recordId) {
    const vhSnap = await db
        .collection('users')
        .doc(uid)
        .collection('versionHistory')
        .where('recordId', '==', recordId)
        .get()
        .catch(() => null);
    if (!vhSnap || vhSnap.empty)
        return;
    for (let i = 0; i < vhSnap.docs.length; i += 400) {
        const batch = db.batch();
        vhSnap.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
        await batch.commit();
    }
}
async function recursiveDeleteDoc(db, docRef) {
    try {
        if (typeof db.recursiveDelete === 'function') {
            await db.recursiveDelete(docRef);
            return;
        }
    }
    catch {
        // fallback below
    }
    await docRef.delete().catch(() => { });
}
exports.verifyOwnershipAndWriteRecord = (0, https_1.onCall)({ enforceAppCheck: true, region: 'asia-south1' }, async (request) => {
    if (!request.auth) {
        throw new https_1.HttpsError('unauthenticated', 'Authentication required.');
    }
    const validation = (0, validation_js_1.validateRecordOwnership)(request.auth.uid, request.data);
    if (!validation.ok) {
        throw new https_1.HttpsError('permission-denied', validation.error || 'Ownership check failed.');
    }
    const { uid, module, recordId, action, version, updatedAt, operationId, deviceId, data } = request.data;
    const db = getProjectFirestore();
    const isDelete = action === 'delete';
    const isPermDelete = isDelete && Boolean(data?.permanentlyDeleted === true);
    const guardState = await assertSyncWriteAllowed(db, uid, {
        deviceId,
        clientDeletionGeneration: typeof data?.deletionGeneration === 'number'
            ? Number(data.deletionGeneration)
            : undefined,
        recordUpdatedAt: updatedAt,
        operationType: isPermDelete ? 'PERMANENT_DELETE' : isDelete ? 'SOFT_DELETE' : 'UPDATE',
    });
    const serverNowMs = firestore_1.Timestamp.now().toMillis();
    if (!isDelete && module !== 'recycle_bin' && module !== 'recycleBin') {
        const blocked = await checkPermanentDeletionRegistry(db, uid, module, recordId);
        if (blocked) {
            throw new https_1.HttpsError('failed-precondition', 'Record was permanently deleted and cannot be recreated.');
        }
    }
    const docRef = db.collection('users').doc(uid).collection(module).doc(recordId);
    const existingSnap = await docRef.get();
    const existingData = existingSnap.exists ? (existingSnap.data() || {}) : {};
    const existingVersion = Number(existingData.version || 0);
    const nextVersion = Math.max(1, Number(version || existingVersion + 1 || 1));
    const currentGen = guardState.effectiveDeletionGeneration;
    const resolvedOpId = operationId || `srv_op_${serverNowMs}_${Math.random().toString(36).slice(2, 8)}`;
    if (isPermDelete) {
        await recursiveDeleteDoc(db, docRef);
        await purgeRecordVersionHistory(db, uid, recordId);
        const nextGen = await bumpDeletionGenerationAndRegister(db, uid, module, recordId, serverNowMs, resolvedOpId);
        return {
            ok: true,
            id: recordId,
            ownerUid: uid,
            syncedAt: serverNowMs,
            deletionGeneration: nextGen,
            operationId: resolvedOpId,
        };
    }
    const createdAt = Number(existingData.createdAt || data?.createdAt || updatedAt || serverNowMs);
    const deletionStatus = isDelete ? 'soft_deleted' : String(data?.deletionStatus || 'active');
    await docRef.set({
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
        serverUpdatedAt: firestore_1.FieldValue.serverTimestamp(),
        data: isDelete
            ? { id: recordId, recordId, ownerUid: uid, moduleName: module, deleted: true, deletionStatus }
            : { ...(data || {}), id: recordId, recordId, ownerUid: uid, moduleName: module, _version: nextVersion },
    }, { merge: true });
    if (!isDelete && module !== 'versionHistory' && module !== 'syncMetadata' && module !== 'devices') {
        const prevInner = existingSnap.exists && existingData.data && typeof existingData.data === 'object'
            ? existingData.data
            : null;
        const nextSnapshot = { ...(data || {}), id: recordId, ownerUid: uid };
        const shouldWriteVersion = !existingSnap.exists || (0, validation_js_1.haveMeaningfulBusinessFieldsChanged)(prevInner, nextSnapshot);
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
});
exports.processSyncOperation = (0, https_1.onCall)({ enforceAppCheck: true, region: 'asia-south1' }, async (request) => {
    if (!request.auth) {
        throw new https_1.HttpsError('unauthenticated', 'Authentication required.');
    }
    const validation = (0, validation_js_1.validateSyncOperationPayload)(request.auth.uid, request.data);
    if (!validation.ok) {
        throw new https_1.HttpsError('permission-denied', validation.error || 'Sync operation validation failed.');
    }
    const { uid, module, recordId, operationType, operationId, version, deletionGeneration, deviceId, data, } = request.data;
    const db = getProjectFirestore();
    const guardState = await assertSyncWriteAllowed(db, uid, {
        deviceId,
        clientDeletionGeneration: deletionGeneration,
        recordUpdatedAt: typeof data?.updatedAt === 'number' ? Number(data.updatedAt) : undefined,
        operationType,
    });
    const serverNowMs = firestore_1.Timestamp.now().toMillis();
    const resolvedOpId = operationId || `op_${serverNowMs}`;
    const docRef = db.collection('users').doc(uid).collection(module).doc(recordId);
    if (operationType === 'PERMANENT_DELETE') {
        await recursiveDeleteDoc(db, docRef);
        await purgeRecordVersionHistory(db, uid, recordId);
        const nextGen = await bumpDeletionGenerationAndRegister(db, uid, module, recordId, serverNowMs, resolvedOpId);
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
            throw new https_1.HttpsError('failed-precondition', 'Rejected stale operation for permanently deleted record.');
        }
    }
    const serverGen = guardState.effectiveDeletionGeneration;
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
    await docRef.set({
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
        createdAt: Number(existingData.createdAt || data?.createdAt || serverNowMs),
        updatedAt: serverNowMs,
        syncedAt: serverNowMs,
        serverUpdatedAt: firestore_1.FieldValue.serverTimestamp(),
        data: isSoftDelete
            ? { id: recordId, recordId, ownerUid: uid, moduleName: module, deleted: true }
            : { ...(data || {}), id: recordId, recordId, ownerUid: uid, moduleName: module, _version: nextVersion },
    }, { merge: true });
    if (!isSoftDelete && module !== 'versionHistory' && module !== 'syncMetadata' && module !== 'devices') {
        const prevInner = existingSnap.exists && existingData.data && typeof existingData.data === 'object'
            ? existingData.data
            : null;
        const nextSnapshot = { ...(data || {}), id: recordId, ownerUid: uid };
        const shouldWriteVersion = !existingSnap.exists ||
            operationType === 'VERSION_RESTORE' ||
            operationType === 'RESTORE' ||
            (0, validation_js_1.haveMeaningfulBusinessFieldsChanged)(prevInner, nextSnapshot);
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
    await db.collection('users').doc(uid).collection('syncMetadata').doc('status').set({
        ownerUid: uid,
        lastSyncAt: serverNowMs,
        lastOperationId: resolvedOpId,
        deletionGeneration: serverGen,
        updatedAt: serverNowMs,
    }, { merge: true });
    await touchDeviceLastSync(db, uid, deviceId, serverNowMs);
    return {
        ok: true,
        operationId: resolvedOpId,
        version: nextVersion,
        deletionGeneration: serverGen,
        syncedAt: serverNowMs,
    };
});
exports.registerUserDevice = (0, https_1.onCall)({ enforceAppCheck: true, region: 'asia-south1' }, async (request) => {
    const uid = request.auth?.uid;
    if (!uid || uid.startsWith('guest_')) {
        throw new https_1.HttpsError('unauthenticated', 'Authenticated owner account required.');
    }
    const body = (request.data || {});
    const deviceId = String(body.deviceId || '').trim();
    if (!deviceId || !/^[a-zA-Z0-9_.\-:]{4,120}$/.test(deviceId)) {
        throw new https_1.HttpsError('invalid-argument', 'Valid deviceId is required.');
    }
    const db = getProjectFirestore();
    await assertUserNotWriteLocked(db, uid);
    const serverNowMs = firestore_1.Timestamp.now().toMillis();
    const tombSnap = await db.collection('deletionTombstones').doc(uid).get().catch(() => null);
    const tombstoneData = tombSnap?.exists ? (tombSnap.data() || {}) : {};
    const deletedBeforeAt = Number(tombstoneData.deletedBeforeAt || 0);
    const tombstoneGen = Number(tombstoneData.deletionGeneration || 0);
    const authColRef = db.collection('deviceAuthorizations').doc(uid).collection('devices');
    const allDevicesSnap = await authColRef.get();
    const existingDevices = allDevicesSnap.docs.map((d) => {
        const data = d.data() || {};
        const registeredAt = Number(data.registeredAt || 0);
        const invalidatedByWipe = deletedBeforeAt > 0 && registeredAt <= deletedBeforeAt;
        const isRevoked = data.authorized === false || data.deviceStatus === 'revoked' || invalidatedByWipe;
        return {
            deviceId: String(data.deviceId || d.id),
            deviceName: String(data.deviceName || data.deviceLabel || 'Device'),
            deviceLabel: String(data.deviceLabel || data.deviceName || 'Device'),
            platform: String(data.platform || 'web'),
            registeredAt,
            lastActiveAt: Number(data.lastActiveAt || 0),
            lastSuccessfulSyncAt: data.lastSuccessfulSyncAt ? Number(data.lastSuccessfulSyncAt) : null,
            authorized: !isRevoked,
            deviceStatus: (isRevoked ? 'revoked' : 'active'),
        };
    });
    const evalRes = (0, validation_js_1.evaluateDeviceRegistrationLimit)(existingDevices, {
        deviceId,
        replaceDeviceId: body.replaceDeviceId,
        confirmReplace: body.confirmReplace,
    });
    if (evalRes.revoked) {
        throw new https_1.HttpsError('permission-denied', 'This device was revoked.');
    }
    if (evalRes.limitReached && !evalRes.allowed) {
        return {
            ok: false,
            limitReached: true,
            maxDevices: validation_js_1.MAX_ACTIVE_DEVICES_PER_UID,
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
    const resolvedLabel = String(body.deviceName || body.deviceLabel || existingAuthDoc?.deviceLabel || 'Device').slice(0, 80);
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
        deletionGeneration: tombstoneGen,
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
        maxDevices: validation_js_1.MAX_ACTIVE_DEVICES_PER_UID,
        deviceId,
        authorized: true,
        deletionGeneration: tombstoneGen,
        deletedBeforeAt,
        revokedDeviceId: evalRes.revokeDeviceId || null,
        registeredAt: payload.registeredAt,
        activeDevices: updatedActive,
    };
});
exports.revokeUserDevice = (0, https_1.onCall)({ enforceAppCheck: true, region: 'asia-south1' }, async (request) => {
    const uid = request.auth?.uid;
    if (!uid || uid.startsWith('guest_')) {
        throw new https_1.HttpsError('unauthenticated', 'Authenticated owner account required.');
    }
    const { deviceId } = (request.data || {});
    const targetDeviceId = String(deviceId || '').trim();
    if (!targetDeviceId || !/^[a-zA-Z0-9_.\-:]{4,120}$/.test(targetDeviceId)) {
        throw new https_1.HttpsError('invalid-argument', 'Valid target deviceId is required.');
    }
    const db = getProjectFirestore();
    const serverNowMs = firestore_1.Timestamp.now().toMillis();
    const authRef = db.collection('deviceAuthorizations').doc(uid).collection('devices').doc(targetDeviceId);
    const snap = await authRef.get();
    if (!snap.exists) {
        throw new https_1.HttpsError('not-found', 'Registered device not found.');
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
});
exports.validateBackupRecord = (0, https_1.onCall)({ enforceAppCheck: true, region: 'asia-south1' }, async (request) => {
    const uid = request.auth?.uid;
    const validation = (0, validation_js_1.validateBackupMetadataPayload)(uid, request.data);
    if (!validation.ok || !validation.sanitized) {
        throw new https_1.HttpsError('permission-denied', validation.error || 'Backup validation failed.');
    }
    const db = getProjectFirestore();
    const ownerUid = validation.sanitized.ownerUid;
    await assertUserNotWriteLocked(db, ownerUid);
    const [tombSnap, metaSnap] = await Promise.all([
        db.collection('deletionTombstones').doc(ownerUid).get().catch(() => null),
        db.collection('users').doc(ownerUid).collection('syncMetadata').doc('status').get().catch(() => null),
    ]);
    const bakCheck = (0, validation_js_1.evaluateBackupValidationGuard)({
        backupDeletionGeneration: validation.sanitized.deletionGeneration,
        backupTimestamp: validation.sanitized.createdAtMs,
        tombstone: tombSnap?.exists ? tombSnap.data() : null,
        syncMetaGeneration: Number(metaSnap?.data()?.deletionGeneration || 0),
    });
    if (!bakCheck.allowed) {
        throw new https_1.HttpsError('failed-precondition', bakCheck.error || 'Backup generation invalidated.');
    }
    const serverNowMs = firestore_1.Timestamp.now().toMillis();
    const backupMeta = {
        ...validation.sanitized,
        deletionGeneration: Math.max(bakCheck.effectiveDeletionGeneration, Number(validation.sanitized.deletionGeneration || 0)),
        verified: true,
        serverVerifiedAt: serverNowMs,
        updatedAt: serverNowMs,
    };
    await Promise.all([
        db
            .collection('backupValidation')
            .doc(ownerUid)
            .collection('records')
            .doc(validation.sanitized.backupId)
            .set(backupMeta, { merge: true }),
        db
            .collection('users')
            .doc(ownerUid)
            .collection('backups')
            .doc(validation.sanitized.backupId)
            .set({
            verified: true,
            deletionGeneration: backupMeta.deletionGeneration,
            serverVerifiedAt: serverNowMs,
        }, { merge: true }),
    ]);
    return {
        ok: true,
        backupId: validation.sanitized.backupId,
        deletionGeneration: backupMeta.deletionGeneration,
        verified: true,
        serverVerifiedAt: serverNowMs,
    };
});
exports.permanentlyDeleteRecord = (0, https_1.onCall)({ enforceAppCheck: true, region: 'asia-south1' }, async (request) => {
    const uid = request.auth?.uid;
    if (!uid || uid.startsWith('guest_')) {
        throw new https_1.HttpsError('unauthenticated', 'Authenticated owner account required.');
    }
    const { module, recordId, operationId } = (request.data || {});
    if (!module || !recordId || !validation_js_1.ALLOWED_CLOUD_MODULES.has(module)) {
        throw new https_1.HttpsError('invalid-argument', 'Valid module and recordId are required.');
    }
    const db = getProjectFirestore();
    const serverNowMs = firestore_1.Timestamp.now().toMillis();
    const docRef = db.collection('users').doc(uid).collection(module).doc(recordId);
    const existingSnap = await docRef.get();
    const candidatePaths = existingSnap.exists
        ? (0, recycleBinLogic_js_1.collectStorageReferencesFromValue)(existingSnap.data(), uid)
        : [];
    if (candidatePaths.length > 0) {
        const remainingPayloads = [];
        for (const mod of validation_js_1.ALLOWED_CLOUD_MODULES) {
            const snap = await db.collection('users').doc(uid).collection(mod).get();
            snap.docs.forEach((d) => {
                if (mod === module && d.id === recordId)
                    return;
                const docData = d.data() || {};
                if (docData.deleted === true)
                    return;
                remainingPayloads.push(docData);
            });
        }
        const exclusive = (0, recycleBinLogic_js_1.findExclusivelyOwnedStoragePaths)(candidatePaths, remainingPayloads, uid);
        const bucket = (0, storage_1.getStorage)().bucket();
        for (const p of exclusive) {
            await bucket.file(p).delete({ ignoreNotFound: true }).catch(() => { });
        }
    }
    await recursiveDeleteDoc(db, docRef);
    await purgeRecordVersionHistory(db, uid, recordId);
    const opId = operationId || `perm_${serverNowMs}`;
    const nextGen = await bumpDeletionGenerationAndRegister(db, uid, module, recordId, serverNowMs, opId, candidatePaths);
    return { ok: true, recordId, module, deletionGeneration: nextGen, deletedAt: serverNowMs };
});
exports.restoreVersionSnapshot = (0, https_1.onCall)({ enforceAppCheck: true, region: 'asia-south1' }, async (request) => {
    const uid = request.auth?.uid;
    if (!uid || uid.startsWith('guest_')) {
        throw new https_1.HttpsError('unauthenticated', 'Authenticated owner account required.');
    }
    const { versionId } = (request.data || {});
    if (!versionId || typeof versionId !== 'string') {
        throw new https_1.HttpsError('invalid-argument', 'versionId is required.');
    }
    const db = getProjectFirestore();
    const guardState = await assertSyncWriteAllowed(db, uid, { operationType: 'VERSION_RESTORE' });
    const vhSnap = await db.collection('users').doc(uid).collection('versionHistory').doc(versionId).get();
    if (!vhSnap.exists) {
        throw new https_1.HttpsError('not-found', 'Version snapshot not found.');
    }
    const vh = vhSnap.data();
    const moduleName = String(vh.moduleName || '');
    const recordId = String(vh.recordId || '');
    if (!moduleName || !recordId || !validation_js_1.ALLOWED_CLOUD_MODULES.has(moduleName)) {
        throw new https_1.HttpsError('failed-precondition', 'Invalid version snapshot metadata.');
    }
    if (guardState.deletedBeforeAt > 0 && Number(vh.createdAt || 0) <= guardState.deletedBeforeAt) {
        throw new https_1.HttpsError('failed-precondition', 'Version history from before account data deletion is invalidated.');
    }
    const blocked = await checkPermanentDeletionRegistry(db, uid, moduleName, recordId);
    if (blocked) {
        throw new https_1.HttpsError('failed-precondition', 'This record was permanently deleted and cannot be restored from version history.');
    }
    const serverNowMs = firestore_1.Timestamp.now().toMillis();
    const targetRef = db.collection('users').doc(uid).collection(moduleName).doc(recordId);
    const curSnap = await targetRef.get();
    const curData = curSnap.exists ? (curSnap.data() || {}) : {};
    const prevInner = curData.data && typeof curData.data === 'object' ? curData.data : null;
    const nextVersion = Math.max(Number(curData.version || 0), Number(vh.version || 0), 1) + 1;
    const currentGen = guardState.effectiveDeletionGeneration;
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
    await targetRef.set({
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
        serverUpdatedAt: firestore_1.FieldValue.serverTimestamp(),
        data: restoredSnapshot,
    }, { merge: true });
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
});
// NOTE: Admin custom claim (`role: 'admin'`) assignment is intentionally
// NOT exposed as any Cloud Function or public HTTP endpoint.
// It may only be provisioned one time via trusted server-side Admin SDK CLI.
exports.updateAccountGovernance = (0, https_1.onCall)({ enforceAppCheck: true, region: 'asia-south1' }, async (request) => {
    const authInspection = (0, validation_js_1.inspectSuperAdminAuthCaller)(request.auth);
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
            }).catch(() => { });
        }
        throw new https_1.HttpsError('permission-denied', authInspection.reason || 'Admin authorization required.');
    }
    const check = (0, validation_js_1.validateGovernanceUpdatePayload)(request.data);
    if (!check.ok || !check.sanitized) {
        throw new https_1.HttpsError('invalid-argument', check.error || 'Invalid governance payload.');
    }
    const { targetUid, accountStatus, reason, subscriptionPlan, subscriptionStatus } = check.sanitized;
    const db = getProjectFirestore();
    const now = Date.now();
    const prevSnap = await db.collection('account_governance').doc(targetUid).get();
    const prevStatus = String(prevSnap.data()?.accountStatus || 'active');
    const patch = {
        uid: targetUid,
        updatedAt: now,
    };
    if (accountStatus) {
        patch.accountStatus = accountStatus;
        patch.accountStatusReason = reason || '';
        patch.accountStatusUpdatedAt = now;
        patch.accountStatusUpdatedBy = authInspection.email;
        await (0, auth_1.getAuth)().updateUser(targetUid, {
            disabled: accountStatus === 'suspended' || accountStatus === 'blocked',
        }).catch(() => { });
        if (accountStatus === 'suspended' || accountStatus === 'blocked') {
            await (0, auth_1.getAuth)().revokeRefreshTokens(targetUid).catch(() => { });
        }
    }
    if (subscriptionPlan)
        patch.subscriptionPlan = subscriptionPlan;
    if (subscriptionStatus)
        patch.subscriptionStatus = subscriptionStatus;
    await db.collection('account_governance').doc(targetUid).set(patch, { merge: true });
    if (accountStatus) {
        const actionType = accountStatus === 'suspended'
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
});
exports.updateUserVerification = (0, https_1.onCall)({ enforceAppCheck: true, region: 'asia-south1' }, async (request) => {
    const authInspection = (0, validation_js_1.inspectSuperAdminAuthCaller)(request.auth);
    if (!authInspection.authorized) {
        throw new https_1.HttpsError('permission-denied', authInspection.reason || 'Admin authorization required.');
    }
    const check = (0, validation_js_1.validateVerificationUpdatePayload)(request.data);
    if (!check.ok || !check.sanitized) {
        throw new https_1.HttpsError('invalid-argument', check.error || 'Invalid verification payload.');
    }
    const { targetUid, verificationStatus, blueTick, reason } = check.sanitized;
    const db = getProjectFirestore();
    const now = Date.now();
    const prevSnap = await db.collection('account_governance').doc(targetUid).get();
    const prevData = prevSnap.data() || {};
    const prevStatus = String(prevData.verificationStatus || 'not_verified');
    const prevBlueTick = Boolean(prevData.blueTick === true);
    await db.collection('account_governance').doc(targetUid).set({
        uid: targetUid,
        verificationStatus,
        blueTick,
        verificationReason: reason,
        verifiedAt: blueTick || verificationStatus === 'approved' ? now : null,
        verifiedBy: authInspection.email,
        updatedAt: now,
    }, { merge: true });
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
});
async function sendFcmPushToUids(db, uids, payload) {
    if (!Array.isArray(uids) || uids.length === 0)
        return;
    const tokenRefs = new Map();
    const legacyUserTokens = new Set();
    for (const uid of uids.slice(0, 100)) {
        if (!uid || uid.startsWith('guest_'))
            continue;
        try {
            const subSnap = await db.collection('users').doc(uid).collection('fcmTokens').get();
            subSnap.docs.forEach((d) => {
                const tok = String(d.data()?.token || d.id || '').trim();
                if (tok)
                    tokenRefs.set(tok, d.ref);
            });
            const userSnap = await db.collection('users').doc(uid).get();
            const rawTokens = userSnap.exists ? userSnap.data()?.fcmTokens : null;
            if (Array.isArray(rawTokens)) {
                rawTokens.forEach((t) => {
                    const tok = String(t || '').trim();
                    if (tok)
                        legacyUserTokens.add(tok);
                });
            }
        }
        catch {
            // ignore per-user token lookup failure
        }
    }
    const allTokens = Array.from(new Set([...tokenRefs.keys(), ...legacyUserTokens]));
    if (allTokens.length === 0)
        return;
    for (let i = 0; i < allTokens.length; i += 200) {
        const batchTokens = allTokens.slice(i, i + 200);
        try {
            const resp = await (0, messaging_1.getMessaging)().sendEachForMulticast({
                tokens: batchTokens,
                notification: {
                    title: payload.title,
                    body: payload.body.slice(0, 220),
                },
                data: payload.data,
            });
            resp.responses.forEach((r, idx) => {
                const code = r.error?.code;
                if (!r.success &&
                    (code === 'messaging/registration-token-not-registered' ||
                        code === 'messaging/invalid-registration-token')) {
                    const staleToken = batchTokens[idx];
                    const ref = tokenRefs.get(staleToken);
                    if (ref) {
                        void ref.delete().catch(() => { });
                    }
                }
            });
        }
        catch {
            // Non-fatal if FCM messaging is unavailable
        }
    }
}
exports.sendUserNotification = (0, https_1.onCall)({ enforceAppCheck: true, region: 'asia-south1' }, async (request) => {
    const authInspection = (0, validation_js_1.inspectSuperAdminAuthCaller)(request.auth);
    if (!authInspection.authorized) {
        throw new https_1.HttpsError('permission-denied', authInspection.reason || 'Admin authorization required.');
    }
    const body = (request.data || {});
    const title = String(body.title || '').trim().slice(0, 160);
    const message = String(body.message || '').trim().slice(0, 2000);
    const type = String(body.type || 'official_announcement').trim();
    const allowedNotificationTypes = new Set([
        'official_announcement',
        'new_app_update',
        'new_features',
        'admin_important_message',
        'admin_support_reply',
        'support_chat_message',
        'announcement',
        'maintenance',
        'app_update',
        'service_info',
        'account_notice',
        'new_version',
        'new_feature',
        'new_calculator',
        'important_notice',
    ]);
    if (!allowedNotificationTypes.has(type)) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid notification type.');
    }
    const targetType = body.targetType === 'single'
        ? 'single'
        : body.targetType === 'selected'
            ? 'selected'
            : 'all';
    const rawTargetUids = Array.isArray(body.targetUids)
        ? Array.from(new Set(body.targetUids
            .map((u) => String(u || '').trim())
            .filter((u) => Boolean(u && !u.startsWith('guest_'))))).slice(0, 200)
        : [];
    const targetUid = targetType === 'all'
        ? 'ALL'
        : targetType === 'selected'
            ? 'SELECTED'
            : String(body.targetUid || '').trim();
    const scheduledAt = typeof body.scheduledAt === 'number' && Number.isFinite(body.scheduledAt) && body.scheduledAt > 0
        ? body.scheduledAt
        : null;
    const expiresAt = typeof body.expiresAt === 'number' && Number.isFinite(body.expiresAt) && body.expiresAt > 0
        ? body.expiresAt
        : null;
    if (!title || !message) {
        throw new https_1.HttpsError('invalid-argument', 'Title and message are required.');
    }
    if (targetType === 'single' && !targetUid) {
        throw new https_1.HttpsError('invalid-argument', 'targetUid is required for single-user notification.');
    }
    if (targetType === 'selected' && rawTargetUids.length === 0) {
        throw new https_1.HttpsError('invalid-argument', 'At least one user UID is required for selected notification.');
    }
    const db = getProjectFirestore();
    const now = Date.now();
    const notifId = `ntf_fn_${now}_${Math.random().toString(36).slice(2, 8)}`;
    const deliveryStatus = scheduledAt && scheduledAt > now ? 'pending' : 'delivered';
    await db
        .collection('user_notifications')
        .doc(notifId)
        .set({
        id: notifId,
        title,
        message,
        type,
        targetType,
        targetUid,
        ...(targetType === 'selected'
            ? { targetUids: rawTargetUids }
            : targetType === 'single'
                ? { targetUids: [targetUid] }
                : {}),
        deliveryStatus,
        scheduledAt,
        expiresAt,
        createdByUid: authInspection.uid,
        createdByEmail: authInspection.email,
        createdAt: now,
    });
    if (!scheduledAt || scheduledAt <= now) {
        if (targetType === 'all') {
            await (0, messaging_1.getMessaging)()
                .send({
                topic: 'gaule_announcements',
                notification: {
                    title,
                    body: message.slice(0, 220),
                },
                data: {
                    notificationId: notifId,
                    type,
                    relatedModule: 'home',
                },
            })
                .catch(() => { });
        }
        else {
            const pushUids = targetType === 'single' ? [targetUid] : rawTargetUids;
            if (pushUids.length > 0) {
                await sendFcmPushToUids(db, pushUids, {
                    title,
                    body: message,
                    data: {
                        notificationId: notifId,
                        type,
                        relatedModule: 'home',
                    },
                });
            }
        }
    }
    const audId = `aud_fn_${now}_${Math.random().toString(36).slice(2, 8)}`;
    await db.collection('admin_audit_logs').doc(audId).set({
        id: audId,
        adminUid: authInspection.uid,
        adminEmail: authInspection.email,
        targetUid: targetType === 'selected' ? `SELECTED:${rawTargetUids.length}` : targetUid,
        actionType: targetType === 'all'
            ? 'NOTIFICATION_BROADCAST'
            : targetType === 'selected'
                ? 'NOTIFICATION_SELECTED'
                : 'NOTIFICATION_SINGLE',
        newStatus: `${type}:${deliveryStatus}`,
        reason: title,
        timestamp: now,
    });
    return { ok: true, id: notifId, createdAt: now };
});
function createFirebaseWipeAdapter(db) {
    const bucket = (0, storage_1.getStorage)().bucket();
    const deleteDocBatch = async (refs) => {
        for (let i = 0; i < refs.length; i += 250) {
            const slice = refs.slice(i, i + 250);
            const batch = db.batch();
            let batchedCount = 0;
            for (const ref of slice) {
                const subCols = await ref.listCollections().catch(() => []);
                if (subCols.length > 0) {
                    await recursiveDeleteDoc(db, ref);
                }
                else {
                    batch.delete(ref);
                    batchedCount += 1;
                }
            }
            if (batchedCount > 0) {
                await batch.commit();
            }
        }
    };
    return {
        nowMs: () => firestore_1.Timestamp.now().toMillis(),
        async getRequestState(uid) {
            const snap = await db.collection('accountDeletionRequests').doc(uid).get().catch(() => null);
            return snap && snap.exists ? (snap.data() || {}) : null;
        },
        async saveRequestState(uid, patch) {
            await db.collection('accountDeletionRequests').doc(uid).set(patch, { merge: true });
        },
        async getTombstone(uid) {
            const snap = await db.collection('deletionTombstones').doc(uid).get().catch(() => null);
            return snap && snap.exists ? (snap.data() || {}) : null;
        },
        async saveTombstone(uid, data) {
            await db.collection('deletionTombstones').doc(uid).set(data, { merge: true });
        },
        async getSyncMetadataGen(uid) {
            const snap = await db.collection('users').doc(uid).collection('syncMetadata').doc('status').get().catch(() => null);
            return Number(snap?.data()?.deletionGeneration || 0);
        },
        async setWriteLock(uid, payload) {
            await db.collection('writeLocks').doc(uid).set(payload, { merge: true });
        },
        async listUserSubcollections(uid) {
            const subCols = await db.collection('users').doc(uid).listCollections().catch(() => []);
            return subCols.map((c) => c.id);
        },
        async deleteSubcollectionPage(uid, subcollection, pageSize) {
            const snap = await db.collection('users').doc(uid).collection(subcollection).limit(pageSize).get();
            if (snap.empty)
                return { deletedCount: 0, hasMore: false };
            await deleteDocBatch(snap.docs.map((d) => d.ref));
            return { deletedCount: snap.docs.length, hasMore: snap.docs.length >= pageSize };
        },
        async deleteUserRootDoc(uid) {
            await db.collection('users').doc(uid).delete().catch(() => { });
        },
        async deleteQueryOwnedDocsPage(collectionName, uid, pageSize) {
            const snap = await db.collection(collectionName).where('ownerUid', '==', uid).limit(pageSize).get();
            if (snap.empty)
                return { deletedCount: 0, hasMore: false };
            await deleteDocBatch(snap.docs.map((d) => d.ref));
            return { deletedCount: snap.docs.length, hasMore: snap.docs.length >= pageSize };
        },
        async deleteNotificationsForUid(uid, pageSize) {
            const snap = await db.collection('user_notifications').where('targetUid', '==', uid).limit(pageSize).get();
            if (snap.empty)
                return { deletedCount: 0, hasMore: false };
            await deleteDocBatch(snap.docs.map((d) => d.ref));
            return { deletedCount: snap.docs.length, hasMore: snap.docs.length >= pageSize };
        },
        async deleteDailyActiveUserEntriesForUid(uid, pageSize) {
            const snap = await db.collectionGroup('users').where('uid', '==', uid).limit(pageSize).get();
            if (snap.empty)
                return { deletedCount: 0, hasMore: false };
            await deleteDocBatch(snap.docs.map((d) => d.ref));
            return { deletedCount: snap.docs.length, hasMore: snap.docs.length >= pageSize };
        },
        async deleteUidSubcollectionTreePage(rootCollection, uid, subcollection, pageSize) {
            if (!subcollection)
                return { deletedCount: 0, hasMore: false };
            const snap = await db.collection(rootCollection).doc(uid).collection(subcollection).limit(pageSize).get();
            if (snap.empty)
                return { deletedCount: 0, hasMore: false };
            await deleteDocBatch(snap.docs.map((d) => d.ref));
            return { deletedCount: snap.docs.length, hasMore: snap.docs.length >= pageSize };
        },
        async deleteDocIfExists(collectionName, docId) {
            const ref = db.collection(collectionName).doc(docId);
            const snap = await ref.get().catch(() => null);
            if (!snap || !snap.exists)
                return false;
            await ref.delete().catch(() => { });
            return true;
        },
        async revokeAllPreDeletionDevices(uid, params) {
            const authColRef = db.collection('deviceAuthorizations').doc(uid).collection('devices');
            const snap = await authColRef.get().catch(() => null);
            const userDevSnap = await db.collection('users').doc(uid).collection('devices').get().catch(() => null);
            const deviceIds = new Set();
            snap?.docs.forEach((d) => deviceIds.add(d.id));
            userDevSnap?.docs.forEach((d) => deviceIds.add(d.id));
            let revokedCount = 0;
            const allIds = Array.from(deviceIds);
            for (let i = 0; i < allIds.length; i += 250) {
                const chunk = allIds.slice(i, i + 250);
                const batch = db.batch();
                for (const devId of chunk) {
                    batch.set(authColRef.doc(devId), {
                        deviceId: devId,
                        ownerUid: uid,
                        authorized: false,
                        deviceStatus: 'revoked',
                        revokedAt: params.cutoffMs,
                        revokedByRequestId: params.requestId,
                        deletionGeneration: params.deletionGeneration,
                        updatedAt: params.cutoffMs,
                    }, { merge: true });
                    revokedCount += 1;
                }
                await batch.commit();
            }
            await db.collection('deviceAuthorizations').doc(uid).set({
                uid,
                allDevicesRevokedBeforeAt: params.cutoffMs,
                deletionGeneration: params.deletionGeneration,
                updatedAt: params.cutoffMs,
            }, { merge: true });
            return { revokedCount };
        },
        async deleteStoragePrefixPage(prefix, pageSize, pageToken) {
            const [files, , apiResponse] = await bucket
                .getFiles({
                prefix,
                maxResults: pageSize,
                autoPaginate: false,
                ...(pageToken ? { pageToken } : {}),
            })
                .catch(() => [[], null, {}]);
            const list = Array.isArray(files) ? files : [];
            let deletedCount = 0;
            for (const f of list) {
                await f.delete({ ignoreNotFound: true }).catch(() => { });
                deletedCount += 1;
            }
            const nextToken = apiResponse?.nextPageToken;
            return { deletedCount, nextPageToken: nextToken };
        },
        async verifyUserFirestoreEmpty(uid) {
            const remainingPaths = [];
            const userDocRef = db.collection('users').doc(uid);
            const userRoot = await userDocRef.get().catch(() => null);
            if (userRoot?.exists)
                remainingPaths.push(`users/${uid}`);
            const postSubcols = await userDocRef.listCollections().catch(() => []);
            for (const subCol of postSubcols) {
                const checkSnap = await subCol.limit(1).get().catch(() => null);
                if (checkSnap && !checkSnap.empty) {
                    remainingPaths.push(`users/${uid}/${subCol.id}/${checkSnap.docs[0].id}`);
                }
            }
            for (const mod of ['backups', 'versionHistory', 'recycle_bin', 'recycleBin', 'syncMetadata', 'devices', 'keyVault', 'notifications', 'fcmTokens']) {
                const s = await userDocRef.collection(mod).limit(1).get().catch(() => null);
                if (s && !s.empty) {
                    remainingPaths.push(`users/${uid}/${mod}/${s.docs[0].id}`);
                }
            }
            const sharedSnap = await db.collection('shared_hisab').where('ownerUid', '==', uid).limit(1).get().catch(() => null);
            if (sharedSnap && !sharedSnap.empty)
                remainingPaths.push(`shared_hisab/${sharedSnap.docs[0].id}`);
            const adSnap = await db.collection('direct_ad_requests').where('ownerUid', '==', uid).limit(1).get().catch(() => null);
            if (adSnap && !adSnap.empty)
                remainingPaths.push(`direct_ad_requests/${adSnap.docs[0].id}`);
            const fbSnap = await db.collection('feedback_tickets').where('ownerUid', '==', uid).limit(1).get().catch(() => null);
            if (fbSnap && !fbSnap.empty)
                remainingPaths.push(`feedback_tickets/${fbSnap.docs[0].id}`);
            const bakVal = await db.collection('backupValidation').doc(uid).collection('records').limit(1).get().catch(() => null);
            if (bakVal && !bakVal.empty)
                remainingPaths.push(`backupValidation/${uid}/records/${bakVal.docs[0].id}`);
            const permReg = await db.collection('permanentDeletionRegistry').doc(uid).collection('records').limit(1).get().catch(() => null);
            if (permReg && !permReg.empty)
                remainingPaths.push(`permanentDeletionRegistry/${uid}/records/${permReg.docs[0].id}`);
            const govSnap = await db.collection('account_governance').doc(uid).get().catch(() => null);
            if (govSnap?.exists)
                remainingPaths.push(`account_governance/${uid}`);
            const notifSnap = await db.collection('user_notifications').where('targetUid', '==', uid).limit(1).get().catch(() => null);
            if (notifSnap && !notifSnap.empty)
                remainingPaths.push(`user_notifications/${notifSnap.docs[0].id}`);
            const dauSnap = await db.collectionGroup('users').where('uid', '==', uid).limit(1).get().catch(() => null);
            if (dauSnap && !dauSnap.empty)
                remainingPaths.push(dauSnap.docs[0].ref.path);
            return { empty: remainingPaths.length === 0, remainingPaths };
        },
        async verifyUserStorageEmpty(_uid, prefixes) {
            const remainingFiles = [];
            for (const prefix of prefixes) {
                const [files] = await bucket.getFiles({ prefix, maxResults: 1, autoPaginate: false }).catch(() => [[]]);
                if (Array.isArray(files) && files.length > 0) {
                    remainingFiles.push(files[0].name);
                }
            }
            return { empty: remainingFiles.length === 0, remainingFiles };
        },
        async verifyBackupInvalidation(uid, expectedGen, cutoffMs) {
            const tombSnap = await db.collection('deletionTombstones').doc(uid).get().catch(() => null);
            if (!tombSnap?.exists)
                return false;
            const d = tombSnap.data() || {};
            return (Number(d.deletionGeneration || 0) >= expectedGen &&
                Number(d.backupInvalidatedBeforeAt || d.deletedBeforeAt || 0) >= cutoffMs);
        },
        async verifyPreDeletionDevicesRevoked(uid, cutoffMs) {
            const devAuthSnap = await db.collection('deviceAuthorizations').doc(uid).collection('devices').get().catch(() => null);
            if (devAuthSnap && !devAuthSnap.empty) {
                for (const docSnap of devAuthSnap.docs) {
                    const d = docSnap.data() || {};
                    const regAt = Number(d.registeredAt || 0);
                    if (regAt <= cutoffMs && d.authorized !== false && d.deviceStatus !== 'revoked') {
                        return false;
                    }
                }
            }
            const rootAuth = await db.collection('deviceAuthorizations').doc(uid).get().catch(() => null);
            return Number(rootAuth?.data()?.allDevicesRevokedBeforeAt || 0) >= cutoffMs;
        },
        async deleteTemporaryCloudControlDocs(uid) {
            // Remove all temporary processing markers and registries so ZERO UID records/markers remain in Firebase
            for (const colName of [
                'deviceAuthorizations',
                'deletionTombstones',
                'writeLocks',
                'accountDeletionRequests',
                'backupValidation',
                'permanentDeletionRegistry',
            ]) {
                await recursiveDeleteDoc(db, db.collection(colName).doc(uid)).catch(() => { });
            }
        },
        async verifyZeroCloudMarkers(uid) {
            const remainingMarkers = [];
            for (const colName of [
                'accountDeletionRequests',
                'writeLocks',
                'deletionTombstones',
                'deviceAuthorizations',
                'backupValidation',
                'permanentDeletionRegistry',
                'account_governance',
            ]) {
                const ref = db.collection(colName).doc(uid);
                const snap = await ref.get().catch(() => null);
                if (snap?.exists) {
                    remainingMarkers.push(`${colName}/${uid}`);
                }
                const subCols = await ref.listCollections().catch(() => []);
                for (const sub of subCols) {
                    const s = await sub.limit(1).get().catch(() => null);
                    if (s && !s.empty) {
                        remainingMarkers.push(`${colName}/${uid}/${sub.id}/${s.docs[0].id}`);
                    }
                }
            }
            const notifSnap = await db.collection('user_notifications').where('targetUid', '==', uid).limit(1).get().catch(() => null);
            if (notifSnap && !notifSnap.empty) {
                remainingMarkers.push(`user_notifications/${notifSnap.docs[0].id}`);
            }
            const dauSnap = await db.collectionGroup('users').where('uid', '==', uid).limit(1).get().catch(() => null);
            if (dauSnap && !dauSnap.empty) {
                remainingMarkers.push(dauSnap.docs[0].ref.path);
            }
            return { empty: remainingMarkers.length === 0, remainingMarkers };
        },
    };
}
async function handleDeleteMyAccountDataCall(request) {
    const authUid = request.auth?.uid;
    const body = (request.data || {});
    const db = getProjectFirestore();
    try {
        const res = await (0, accountWipeEngine_js_1.executeServerAccountDataWipe)(createFirebaseWipeAdapter(db), {
            authUid,
            bodyUid: body.uid,
            requestId: body.requestId,
            pageSize: body.pageSize,
        });
        return {
            ...res,
            notification: {
                title: 'GAULE Calculator – Data Deletion Successful',
                message: 'All data stored in your GAULE Calculator account has been permanently deleted from Firebase.',
            },
        };
    }
    catch (err) {
        if (err instanceof accountWipeEngine_js_1.WipePermissionError) {
            throw new https_1.HttpsError(err.code, err.message);
        }
        if (err instanceof https_1.HttpsError)
            throw err;
        throw new https_1.HttpsError('internal', String(err?.message || 'Account data deletion failed.'));
    }
}
exports.DeleteMyAccountData = (0, https_1.onCall)({ enforceAppCheck: true, region: 'asia-south1' }, async (request) => handleDeleteMyAccountDataCall(request));
exports.deleteMyAccountData = (0, https_1.onCall)({ enforceAppCheck: true, region: 'asia-south1' }, async (request) => handleDeleteMyAccountDataCall(request));
exports.requestAccountDataDeletion = (0, https_1.onCall)({ enforceAppCheck: true, region: 'asia-south1' }, async (request) => handleDeleteMyAccountDataCall(request));
exports.purgeUserAccount = (0, https_1.onCall)({ enforceAppCheck: true, region: 'asia-south1' }, async (request) => handleDeleteMyAccountDataCall(request));
exports.onAccountGovernanceWrite = (0, firestore_2.onDocumentWritten)({ document: 'account_governance/{userId}', database: DATABASE_ID, region: 'asia-south1' }, async () => {
    const db = getProjectFirestore();
    const nowMs = Date.now();
    const dauDateKey = (0, validation_js_1.getKathmanduDateKeyServer)(nowMs);
    const snap = await db.collection('account_governance').get();
    let totalAccounts = 0;
    let activeAccounts = 0;
    let suspendedAccounts = 0;
    let blockedAccounts = 0;
    let premiumAccounts = 0;
    const dauUids = new Set();
    snap.forEach((docSnap) => {
        const d = docSnap.data() || {};
        const uid = String(d.uid || docSnap.id);
        if (uid.startsWith('guest_') || d.accountStatus === 'guest')
            return;
        totalAccounts += 1;
        if (d.accountStatus === 'suspended') {
            suspendedAccounts += 1;
        }
        else if (d.accountStatus === 'blocked') {
            blockedAccounts += 1;
        }
        else {
            activeAccounts += 1;
        }
        if (d.lastActiveDateKathmandu === dauDateKey) {
            dauUids.add(uid);
        }
        if (d.subscriptionPlan && d.subscriptionPlan !== 'free') {
            premiumAccounts += 1;
        }
    });
    await db.collection('operational_analytics').doc('summary').set({
        id: 'summary',
        totalAccounts,
        activeAccounts,
        suspendedAccounts,
        blockedAccounts,
        dailyActiveUsers: dauUids.size,
        dauDateKey,
        premiumAccounts,
        updatedAt: nowMs,
    }, { merge: true });
});
/**
 * Stamps server-authoritative 30-day deletion & expiration timestamps whenever a
 * Recycle Bin entry is created or updated to `active`. Never trusts client clock.
 */
exports.onRecycleBinWrite = (0, firestore_2.onDocumentWritten)({ document: 'users/{userId}/recycle_bin/{recordId}', database: DATABASE_ID, region: 'asia-south1' }, async (event) => {
    const afterSnap = event.data?.after;
    if (!afterSnap || !afterSnap.exists)
        return;
    const { userId, recordId } = event.params;
    const raw = (afterSnap.data() || {});
    const innerData = (raw.data && typeof raw.data === 'object' ? raw.data : {});
    const status = String(raw.deletionStatus || innerData.deletionStatus || (raw.deleted ? 'permanently_deleted' : 'active'));
    if (status !== 'active')
        return;
    const createTimeMs = afterSnap.createTime ? afterSnap.createTime.toMillis() : null;
    const existingServerDeletedMs = raw.serverDeletedAt && typeof raw.serverDeletedAt.toMillis === 'function'
        ? raw.serverDeletedAt.toMillis()
        : createTimeMs;
    const serverNowMs = firestore_1.Timestamp.now().toMillis();
    const window = (0, recycleBinLogic_js_1.computeTrustedRetentionWindow)(serverNowMs, existingServerDeletedMs);
    const alreadyStamped = innerData.serverVerified === true &&
        typeof raw.expiresAtMs === 'number' &&
        raw.expiresAtMs === window.expiresAtMs &&
        raw.serverDeletedAt &&
        raw.serverExpiresAt;
    if (alreadyStamped)
        return;
    const db = getProjectFirestore();
    const serverDeletedTs = firestore_1.Timestamp.fromMillis(window.deletedAtMs);
    const serverExpiresTs = firestore_1.Timestamp.fromMillis(window.expiresAtMs);
    await db.collection('users').doc(userId).collection('recycle_bin').doc(recordId).set({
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
    }, { merge: true });
});
/**
 * Restores a UID-owned non-expired Recycle Bin record back into its original
 * Firestore collection with conflict-safe checks and zero duplicates.
 */
exports.restoreRecycleBinItem = (0, https_1.onCall)({ enforceAppCheck: true, region: 'asia-south1' }, async (request) => {
    const uid = request.auth?.uid;
    if (!uid || uid.startsWith('guest_')) {
        throw new https_1.HttpsError('unauthenticated', 'Authenticated owner account required.');
    }
    const { recordId, forceOverwrite } = (request.data || {});
    if (!recordId || typeof recordId !== 'string') {
        throw new https_1.HttpsError('invalid-argument', 'recordId is required.');
    }
    const db = getProjectFirestore();
    const recycleRef = db.collection('users').doc(uid).collection('recycle_bin').doc(recordId);
    const recycleSnap = await recycleRef.get();
    if (!recycleSnap.exists) {
        throw new https_1.HttpsError('not-found', 'Recycle Bin item not found.');
    }
    const raw = (recycleSnap.data() || {});
    const inner = (raw.data && typeof raw.data === 'object' ? raw.data : {});
    if ((raw.ownerUid && raw.ownerUid !== uid) || (inner.ownerUid && inner.ownerUid !== uid)) {
        throw new https_1.HttpsError('permission-denied', 'Ownership mismatch.');
    }
    const status = String(raw.deletionStatus || inner.deletionStatus || 'active');
    if (status !== 'active') {
        throw new https_1.HttpsError('failed-precondition', `Cannot restore record with status "${status}".`);
    }
    const serverNowMs = firestore_1.Timestamp.now().toMillis();
    const expiresAtMs = Number(raw.expiresAtMs ||
        (raw.serverExpiresAt?.toMillis ? raw.serverExpiresAt.toMillis() : 0) ||
        inner.expiresAt ||
        0);
    if (expiresAtMs > 0 && (0, recycleBinLogic_js_1.isRecordExpired)(expiresAtMs, serverNowMs)) {
        throw new https_1.HttpsError('deadline-exceeded', 'Retention period (30 days) has expired.');
    }
    const originalCollection = String(inner.originalCollection || '');
    const originalDocumentId = String(inner.originalDocumentId || '');
    if (!originalCollection || !originalDocumentId || !validation_js_1.ALLOWED_CLOUD_MODULES.has(originalCollection)) {
        throw new https_1.HttpsError('failed-precondition', 'Original module or document ID is invalid.');
    }
    await assertSyncWriteAllowed(db, uid, {
        operationType: 'RESTORE',
        recordUpdatedAt: Number(inner.deletedAt || 0),
    });
    const blocked = await checkPermanentDeletionRegistry(db, uid, originalCollection, originalDocumentId);
    if (blocked) {
        throw new https_1.HttpsError('failed-precondition', 'This record was permanently deleted and can no longer be restored.');
    }
    const targetRef = db.collection('users').doc(uid).collection(originalCollection).doc(originalDocumentId);
    const existingTargetSnap = await targetRef.get();
    const existingTargetData = existingTargetSnap.exists ? existingTargetSnap.data() : null;
    const snapshotPayload = (inner.originalData && typeof inner.originalData === 'object' ? inner.originalData : {});
    const snapshotUpdatedAt = Number(snapshotPayload.updatedAt || inner.deletedAt || 0);
    const conflict = (0, recycleBinLogic_js_1.checkRestoreConflict)(existingTargetData, snapshotUpdatedAt);
    if (conflict.hasConflict && !forceOverwrite) {
        return {
            ok: false,
            conflict: true,
            reason: conflict.reason,
            existingUpdatedAt: conflict.existingUpdatedAt,
            snapshotUpdatedAt: conflict.snapshotUpdatedAt,
        };
    }
    const nextVersion = Math.max(1, Number(existingTargetData?.version || 0), Number(snapshotPayload._version || 0)) + 1;
    await targetRef.set({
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
    }, { merge: true });
    await recycleRef.set({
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
    }, { merge: true });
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
});
/**
 * Permanently deletes a Recycle Bin item: creates an anti-resurrection tombstone in
 * permanentDeletionRegistry, removes exclusively owned Firebase Storage attachments
 * (preserving shared assets), recursively purges target doc/subcollections + versionHistory.
 */
exports.permanentlyDeleteRecycleBinItem = (0, https_1.onCall)({ enforceAppCheck: true, region: 'asia-south1' }, async (request) => {
    const uid = request.auth?.uid;
    if (!uid || uid.startsWith('guest_')) {
        throw new https_1.HttpsError('unauthenticated', 'Authenticated owner account required.');
    }
    const { recordId } = (request.data || {});
    if (!recordId || typeof recordId !== 'string') {
        throw new https_1.HttpsError('invalid-argument', 'recordId is required.');
    }
    const db = getProjectFirestore();
    const recycleRef = db.collection('users').doc(uid).collection('recycle_bin').doc(recordId);
    const recycleSnap = await recycleRef.get();
    if (!recycleSnap.exists) {
        throw new https_1.HttpsError('not-found', 'Recycle Bin item not found.');
    }
    const raw = (recycleSnap.data() || {});
    const inner = (raw.data && typeof raw.data === 'object' ? raw.data : {});
    if ((raw.ownerUid && raw.ownerUid !== uid) || (inner.ownerUid && inner.ownerUid !== uid)) {
        throw new https_1.HttpsError('permission-denied', 'Ownership mismatch.');
    }
    const candidatePaths = Array.from(new Set([
        ...(Array.isArray(inner.attachmentReferences) ? inner.attachmentReferences : []),
        ...(0, recycleBinLogic_js_1.collectStorageReferencesFromValue)(inner.originalData, uid),
        ...(0, recycleBinLogic_js_1.collectStorageReferencesFromValue)(inner.cascadeChildren, uid),
    ]));
    let deletedStorageCount = 0;
    let failedStorageCount = 0;
    const deletedPaths = [];
    if (candidatePaths.length > 0) {
        const remainingPayloads = [];
        for (const mod of validation_js_1.ALLOWED_CLOUD_MODULES) {
            const snap = await db.collection('users').doc(uid).collection(mod).get();
            snap.docs.forEach((d) => {
                if ((mod === 'recycle_bin' || mod === 'recycleBin') && d.id === recordId)
                    return;
                const docData = d.data() || {};
                if (docData.deleted === true)
                    return;
                if ((mod === 'recycle_bin' || mod === 'recycleBin') && docData.deletionStatus && docData.deletionStatus !== 'active')
                    return;
                remainingPayloads.push(docData);
            });
        }
        const exclusivePaths = (0, recycleBinLogic_js_1.findExclusivelyOwnedStoragePaths)(candidatePaths, remainingPayloads, uid);
        const bucket = (0, storage_1.getStorage)().bucket();
        for (const path of exclusivePaths) {
            try {
                await bucket.file(path).delete({ ignoreNotFound: true });
                deletedStorageCount += 1;
                deletedPaths.push(path);
            }
            catch {
                failedStorageCount += 1;
            }
        }
    }
    const originalCollection = String(inner.originalCollection || '');
    const originalDocumentId = String(inner.originalDocumentId || '');
    const serverNowMs = firestore_1.Timestamp.now().toMillis();
    if (originalCollection && originalDocumentId && validation_js_1.ALLOWED_CLOUD_MODULES.has(originalCollection)) {
        if (originalCollection === 'hamroPasal') {
            const subType = String(inner.originalSubType || '');
            const entity = subType.startsWith('pasal_') ? subType.slice('pasal_'.length) : '';
            const shopId = String(inner.originalData?.shopId || inner.originalData?.__pasalShopId || '');
            const idsToDelete = new Set([originalDocumentId]);
            if (entity) {
                idsToDelete.add(`${entity}_${originalDocumentId}`);
                if (shopId && entity !== 'shop') {
                    idsToDelete.add(`${entity}_${shopId}_${originalDocumentId}`);
                }
            }
            for (const docId of idsToDelete) {
                await recursiveDeleteDoc(db, db.collection('users').doc(uid).collection('hamroPasal').doc(docId));
            }
        }
        else if (originalCollection !== 'milkManagement' && originalCollection !== 'bankInvestment') {
            await recursiveDeleteDoc(db, db.collection('users').doc(uid).collection(originalCollection).doc(originalDocumentId));
        }
        await purgeRecordVersionHistory(db, uid, originalDocumentId);
        await bumpDeletionGenerationAndRegister(db, uid, originalCollection, originalDocumentId, serverNowMs, `rb_perm_${serverNowMs}`, deletedPaths);
    }
    if (Array.isArray(inner.cascadeChildren)) {
        for (const child of inner.cascadeChildren) {
            const col = String(child?.collection || '');
            const cId = String(child?.documentId || '');
            if (!col || !cId || !validation_js_1.ALLOWED_CLOUD_MODULES.has(col))
                continue;
            if (col === 'milkManagement' || col === 'bankInvestment' || col === 'recycle_bin' || col === 'recycleBin')
                continue;
            if (col === 'hamroPasal') {
                const cEntity = String(child?.subType || '').replace(/^pasal_/, '');
                const cShopId = String(child?.data?.shopId || inner.originalData?.shopId || '');
                const cIds = new Set([cId]);
                if (cEntity) {
                    cIds.add(`${cEntity}_${cId}`);
                    if (cShopId && cEntity !== 'shop') {
                        cIds.add(`${cEntity}_${cShopId}_${cId}`);
                    }
                }
                for (const cid of cIds) {
                    await recursiveDeleteDoc(db, db.collection('users').doc(uid).collection('hamroPasal').doc(cid));
                }
            }
            else {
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
});
/**
 * Scheduled Cloud Function running every 6 hours to permanently purge Recycle Bin
 * items whose 30-day server-trusted retention deadline has expired.
 * Deletes Firestore docs + nested subcollections + exclusive Storage files + records permanentDeletionRegistry.
 */
exports.purgeExpiredRecycleBinRecords = (0, scheduler_1.onSchedule)({ schedule: 'every 6 hours', region: 'asia-south1' }, async () => {
    const db = getProjectFirestore();
    const bucket = (0, storage_1.getStorage)().bucket();
    const serverNowMs = firestore_1.Timestamp.now().toMillis();
    for (const collectionGroupName of ['recycle_bin', 'recycleBin']) {
        let lastDocSnap = null;
        await (0, recycleBinLogic_js_1.runPaginatedExpiryCleanup)({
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
                if (snap.empty)
                    return [];
                lastDocSnap = snap.docs[snap.docs.length - 1];
                return snap.docs.map((docSnap) => {
                    const raw = (docSnap.data() || {});
                    const inner = (raw.data && typeof raw.data === 'object' ? raw.data : {});
                    const pathParts = docSnap.ref.path.split('/');
                    const pathUid = pathParts.length >= 2 ? pathParts[1] : '';
                    const ownerUid = String(raw.ownerUid || inner.ownerUid || pathUid);
                    return {
                        ownerUid,
                        recordId: String(raw.recordId || docSnap.id),
                        originalCollection: String(inner.originalCollection || ''),
                        originalDocumentId: String(inner.originalDocumentId || ''),
                        expiresAtMs: Number(raw.expiresAtMs ||
                            (raw.serverExpiresAt?.toMillis ? raw.serverExpiresAt.toMillis() : 0) ||
                            inner.expiresAt ||
                            0),
                        deletionStatus: String(raw.deletionStatus || inner.deletionStatus || 'active'),
                        attachmentReferences: Array.isArray(inner.attachmentReferences)
                            ? inner.attachmentReferences.map(String)
                            : [],
                        payload: { originalData: inner.originalData, cascadeChildren: inner.cascadeChildren },
                    };
                });
            },
            getRemainingUserPayloads: async (ownerUid, excludingRecordId) => {
                const remaining = [];
                for (const mod of validation_js_1.ALLOWED_CLOUD_MODULES) {
                    const snap = await db.collection('users').doc(ownerUid).collection(mod).get();
                    snap.docs.forEach((d) => {
                        if ((mod === 'recycle_bin' || mod === 'recycleBin') && d.id === excludingRecordId)
                            return;
                        const docData = d.data() || {};
                        if (docData.deleted === true)
                            return;
                        if ((mod === 'recycle_bin' || mod === 'recycleBin') && docData.deletionStatus && docData.deletionStatus !== 'active')
                            return;
                        remaining.push(docData);
                    });
                }
                return remaining;
            },
            deleteStoragePath: async (_ownerUid, storagePath) => {
                await bucket.file(storagePath).delete({ ignoreNotFound: true });
            },
            deleteTargetRecord: async (ownerUid, colName, docId) => {
                if (!validation_js_1.ALLOWED_CLOUD_MODULES.has(colName))
                    return;
                if (colName === 'milkManagement' || colName === 'bankInvestment' || colName === 'recycle_bin' || colName === 'recycleBin')
                    return;
                await recursiveDeleteDoc(db, db.collection('users').doc(ownerUid).collection(colName).doc(docId));
                await purgeRecordVersionHistory(db, ownerUid, docId);
            },
            markExpiredTombstone: async (doc, opts) => {
                if (doc.originalCollection && doc.originalDocumentId) {
                    await bumpDeletionGenerationAndRegister(db, doc.ownerUid, doc.originalCollection, doc.originalDocumentId, opts.serverNowMs, `sched_exp_${opts.serverNowMs}`);
                }
                await recursiveDeleteDoc(db, db.collection('users').doc(doc.ownerUid).collection('recycle_bin').doc(doc.recordId));
                await recursiveDeleteDoc(db, db.collection('users').doc(doc.ownerUid).collection('recycleBin').doc(doc.recordId));
            },
        });
    }
});
/**
 * Cloud Function trigger on `/feedback_tickets/{ticketId}` writes:
 * Dispatches in-app notification + FCM push notification (if user FCM tokens are registered)
 * whenever the Super Admin replies or marks a ticket resolved.
 */
exports.onFeedbackTicketWritten = (0, firestore_2.onDocumentWritten)({
    document: 'feedback_tickets/{ticketId}',
    database: DATABASE_ID,
    region: 'asia-south1',
}, async (event) => {
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    if (!after || !after.ownerUid)
        return;
    const db = getProjectFirestore();
    const ticketId = String(after.ticketId || event.params.ticketId);
    const ownerUid = String(after.ownerUid);
    const prevHistory = Array.isArray(before?.conversationHistory) ? before.conversationHistory : [];
    const nextHistory = Array.isArray(after.conversationHistory) ? after.conversationHistory : [];
    const latestMsg = nextHistory.length > prevHistory.length ? nextHistory[nextHistory.length - 1] : null;
    const isNewUserTicket = !before;
    const isNewUserChatMessage = isNewUserTicket || (latestMsg && String(latestMsg.senderRole || '') === 'user');
    if (isNewUserChatMessage) {
        const chatText = String(latestMsg?.message || after.description || after.title || 'New support message').trim();
        if (chatText) {
            const chatAt = Number(after.updatedAt || 0) || firestore_1.Timestamp.now().toMillis();
            const chatNotifId = `fb_chat_${ticketId}_${chatAt}`;
            const chatTitle = `Support Chat (${ticketId})`;
            const chatBody = `${String(after.userName || 'User')}: ${chatText.slice(0, 180)}`;
            try {
                const adminsSnap = await db
                    .collection('admins')
                    .where('email', '==', 'gaulecalculator@gmail.com')
                    .limit(5)
                    .get();
                const adminUids = adminsSnap.docs.map((d) => d.id).filter(Boolean);
                await Promise.all(adminUids.map((adminUid) => db
                    .collection('users')
                    .doc(adminUid)
                    .collection('notifications')
                    .doc(chatNotifId)
                    .set({
                    notificationId: chatNotifId,
                    ownerUid: adminUid,
                    title: chatTitle,
                    message: chatBody,
                    type: 'support_chat_message',
                    createdAt: chatAt,
                    readAt: null,
                    isRead: false,
                    relatedModule: 'support_chat',
                    relatedRecordId: ticketId,
                    conversationId: ticketId,
                    deliveryStatus: 'sent',
                    expiryAt: null,
                }, { merge: true })
                    .catch(() => { })));
                if (adminUids.length > 0) {
                    await sendFcmPushToUids(db, adminUids, {
                        title: chatTitle,
                        body: chatBody,
                        data: {
                            type: 'support_chat_message',
                            notificationId: chatNotifId,
                            ticketId,
                            conversationId: ticketId,
                            relatedModule: 'support_chat',
                        },
                    });
                }
            }
            catch {
                // Non-fatal if admins lookup fails
            }
        }
    }
    const prevReplyAt = Number(before?.adminRepliedAt || 0);
    const nextReplyAt = Number(after.adminRepliedAt || 0);
    const statusChangedToReply = after.status === 'admin_replied' && before?.status !== 'admin_replied';
    const statusChangedToResolved = after.status === 'resolved' && before?.status !== 'resolved';
    if (!(nextReplyAt > prevReplyAt || statusChangedToReply || statusChangedToResolved)) {
        return;
    }
    const replyText = String(after.adminReply || '').trim();
    const isResolvedOnly = statusChangedToResolved && !(nextReplyAt > prevReplyAt || statusChangedToReply);
    if (!isResolvedOnly && !replyText)
        return;
    const eventAt = nextReplyAt || Number(after.updatedAt || 0) || firestore_1.Timestamp.now().toMillis();
    const notifId = isResolvedOnly
        ? `fb_res_${ticketId}_${eventAt}`
        : `fb_reply_${ticketId}_${eventAt}`;
    const title = isResolvedOnly ? `Support Resolved (${ticketId})` : `Support Reply (${ticketId})`;
    const bodyText = isResolvedOnly
        ? 'Your support request has been marked as resolved by GAULE Support.'
        : replyText.slice(0, 1800);
    await Promise.all([
        db
            .collection('user_notifications')
            .doc(notifId)
            .set({
            id: notifId,
            title,
            message: bodyText,
            type: 'admin_support_reply',
            targetType: 'single',
            targetUid: ownerUid,
            targetUids: [ownerUid],
            targetEmail: String(after.userEmail || ''),
            targetName: String(after.userName || ''),
            relatedModule: 'support_chat',
            relatedRecordId: ticketId,
            conversationId: ticketId,
            deliveryStatus: 'sent',
            createdByUid: 'cloud_function',
            createdByEmail: 'gaulecalculator@gmail.com',
            createdAt: eventAt,
        }, { merge: true })
            .catch(() => { }),
        db
            .collection('users')
            .doc(ownerUid)
            .collection('notifications')
            .doc(notifId)
            .set({
            notificationId: notifId,
            ownerUid,
            title,
            message: bodyText,
            type: 'admin_support_reply',
            createdAt: eventAt,
            readAt: null,
            isRead: false,
            relatedModule: 'support_chat',
            relatedRecordId: ticketId,
            conversationId: ticketId,
            deliveryStatus: 'sent',
            expiryAt: null,
        }, { merge: true })
            .catch(() => { }),
    ]);
    await sendFcmPushToUids(db, [ownerUid], {
        title,
        body: bodyText,
        data: {
            type: 'admin_support_reply',
            notificationId: notifId,
            ticketId,
            conversationId: ticketId,
            relatedModule: 'support_chat',
            status: String(after.status || 'admin_replied'),
        },
    });
});
/**
 * Verified Super Admin callable to delete a feedback ticket and clean up attached Storage files.
 */
exports.deleteFeedbackTicketAdmin = (0, https_1.onCall)({ enforceAppCheck: true, region: 'asia-south1' }, async (request) => {
    const authCheck = (0, validation_js_1.inspectSuperAdminAuthCaller)(request.auth);
    if (!authCheck.authorized) {
        throw new https_1.HttpsError('permission-denied', authCheck.reason);
    }
    const ticketId = String(request.data?.ticketId || '').trim();
    if (!/^TKT-[0-9]{8}-[A-Z0-9]{6,12}$/.test(ticketId)) {
        throw new https_1.HttpsError('invalid-argument', 'Valid ticketId is required.');
    }
    const db = getProjectFirestore();
    const ref = db.collection('feedback_tickets').doc(ticketId);
    const snap = await ref.get();
    if (!snap.exists) {
        throw new https_1.HttpsError('not-found', 'Feedback ticket not found.');
    }
    const data = snap.data() || {};
    const storagePaths = Array.isArray(data.attachmentStoragePaths)
        ? data.attachmentStoragePaths.map(String)
        : [];
    if (storagePaths.length > 0) {
        const bucket = (0, storage_1.getStorage)().bucket();
        for (const p of storagePaths) {
            if (p.startsWith('feedback_attachments/')) {
                await bucket.file(p).delete({ ignoreNotFound: true }).catch(() => { });
            }
        }
    }
    await ref.delete();
    return { ok: true, deletedTicketId: ticketId };
});
//# sourceMappingURL=index.js.map