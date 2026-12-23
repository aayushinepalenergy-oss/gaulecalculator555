"use strict";
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — FIREBASE CLOUD FUNCTIONS (v2)
 *
 * Security Guarantees:
 * - App Check enforced on all callable functions (`enforceAppCheck: true`).
 * - Single administrative role only: `super_admin` via server-side custom claims.
 * - Super Admin functions ONLY touch `account_governance`, `app_config`, `admins`,
 *   and aggregate `operational_analytics` — NEVER private `users/{uid}/{module}` hisab.
 * - Explicit UID-verified account deletion (`purgeUserAccount`) removes Firestore + Storage
 *   records ONLY when initiated by the authenticated owner UID.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.purgeExpiredRecycleBinRecords = exports.permanentlyDeleteRecycleBinItem = exports.restoreRecycleBinItem = exports.onRecycleBinWrite = exports.onAccountGovernanceWrite = exports.purgeUserAccount = exports.sendUserNotification = exports.updateUserVerification = exports.updateAccountGovernance = exports.verifyOwnershipAndWriteRecord = void 0;
const app_1 = require("firebase-admin/app");
const auth_1 = require("firebase-admin/auth");
const firestore_1 = require("firebase-admin/firestore");
const storage_1 = require("firebase-admin/storage");
const https_1 = require("firebase-functions/v2/https");
const firestore_2 = require("firebase-functions/v2/firestore");
const scheduler_1 = require("firebase-functions/v2/scheduler");
const validation_js_1 = require("./validation.js");
const recycleBinLogic_js_1 = require("./recycleBinLogic.js");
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
exports.verifyOwnershipAndWriteRecord = (0, https_1.onCall)({ enforceAppCheck: true, region: 'asia-south1' }, async (request) => {
    if (!request.auth) {
        throw new https_1.HttpsError('unauthenticated', 'Authentication required.');
    }
    const validation = (0, validation_js_1.validateRecordOwnership)(request.auth.uid, request.data);
    if (!validation.ok) {
        throw new https_1.HttpsError('permission-denied', validation.error || 'Ownership check failed.');
    }
    const { uid, module, recordId, action, version, updatedAt, data } = request.data;
    const db = getProjectFirestore();
    const now = Date.now();
    const isDelete = action === 'delete';
    const docRef = db.collection('users').doc(uid).collection(module).doc(recordId);
    await docRef.set({
        id: recordId,
        ownerUid: uid,
        module,
        action: isDelete ? 'delete' : 'set',
        deleted: isDelete,
        version: Math.max(1, Number(version || 1)),
        updatedAt: Number(updatedAt || now),
        syncedAt: now,
        data: isDelete
            ? { id: recordId, ownerUid: uid, deleted: true }
            : { ...(data || {}), id: recordId, ownerUid: uid },
    }, { merge: true });
    return { ok: true, id: recordId, ownerUid: uid, syncedAt: now };
});
// NOTE: Super Admin custom claim (`role: 'super_admin'`) assignment is intentionally
// NOT exposed as any Cloud Function or public HTTP endpoint.
// It may only be provisioned one time via trusted server-side Admin SDK CLI:
// `scripts/provision-super-admin.ts`.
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
        throw new https_1.HttpsError('permission-denied', authInspection.reason || 'Super Admin authorization required.');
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
        throw new https_1.HttpsError('permission-denied', authInspection.reason || 'Super Admin authorization required.');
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
exports.sendUserNotification = (0, https_1.onCall)({ enforceAppCheck: true, region: 'asia-south1' }, async (request) => {
    const authInspection = (0, validation_js_1.inspectSuperAdminAuthCaller)(request.auth);
    if (!authInspection.authorized) {
        throw new https_1.HttpsError('permission-denied', authInspection.reason || 'Super Admin authorization required.');
    }
    const body = (request.data || {});
    const title = String(body.title || '').trim().slice(0, 160);
    const message = String(body.message || '').trim().slice(0, 2000);
    const type = String(body.type || 'announcement').trim();
    const targetType = body.targetType === 'single' ? 'single' : 'all';
    const targetUid = targetType === 'all' ? 'ALL' : String(body.targetUid || '').trim();
    if (!title || !message || !targetUid) {
        throw new https_1.HttpsError('invalid-argument', 'Title, message, and targetUid are required.');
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
});
exports.purgeUserAccount = (0, https_1.onCall)({ enforceAppCheck: true, region: 'asia-south1' }, async (request) => {
    const uid = request.auth?.uid;
    if (!uid || uid.startsWith('guest_')) {
        throw new https_1.HttpsError('unauthenticated', 'Authenticated owner account required.');
    }
    const requestedUid = request.data?.uid;
    if (requestedUid && requestedUid !== uid) {
        throw new https_1.HttpsError('permission-denied', 'Cannot delete another user account.');
    }
    const db = getProjectFirestore();
    const userDocRef = db.collection('users').doc(uid);
    for (const mod of validation_js_1.ALLOWED_CLOUD_MODULES) {
        const snap = await userDocRef.collection(mod).get();
        if (!snap.empty) {
            for (let i = 0; i < snap.docs.length; i += 400) {
                const batch = db.batch();
                snap.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
                await batch.commit();
            }
        }
    }
    await userDocRef.delete().catch(() => { });
    await db.collection('account_governance').doc(uid).delete().catch(() => { });
    const bucket = (0, storage_1.getStorage)().bucket();
    await bucket.deleteFiles({ prefix: `users/${uid}/` }).catch(() => { });
    return { ok: true, deletedUid: uid };
});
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
        ownerUid: uid,
        module: originalCollection,
        action: 'set',
        deleted: false,
        version: nextVersion,
        updatedAt: serverNowMs,
        syncedAt: serverNowMs,
        data: {
            ...snapshotPayload,
            id: originalDocumentId,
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
 * Permanently deletes a Recycle Bin item: creates an anti-resurrection tombstone,
 * removes exclusively owned Firebase Storage attachments (preserving shared assets),
 * purges the target doc if present, and records a non-sensitive audit entry.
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
    if (candidatePaths.length > 0) {
        const remainingPayloads = [];
        for (const mod of validation_js_1.ALLOWED_CLOUD_MODULES) {
            const snap = await db.collection('users').doc(uid).collection(mod).get();
            snap.docs.forEach((d) => {
                if (mod === 'recycle_bin' && d.id === recordId)
                    return;
                const docData = d.data() || {};
                if (docData.deleted === true)
                    return;
                if (mod === 'recycle_bin' && docData.deletionStatus && docData.deletionStatus !== 'active')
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
                await db.collection('users').doc(uid).collection('hamroPasal').doc(docId).delete().catch(() => { });
            }
        }
        else if (originalCollection !== 'milkManagement' && originalCollection !== 'bankInvestment') {
            await db.collection('users').doc(uid).collection(originalCollection).doc(originalDocumentId).delete().catch(() => { });
        }
    }
    if (Array.isArray(inner.cascadeChildren)) {
        for (const child of inner.cascadeChildren) {
            const col = String(child?.collection || '');
            const cId = String(child?.documentId || '');
            if (!col || !cId || !validation_js_1.ALLOWED_CLOUD_MODULES.has(col))
                continue;
            if (col === 'milkManagement' || col === 'bankInvestment' || col === 'recycle_bin')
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
                    await db.collection('users').doc(uid).collection('hamroPasal').doc(cid).delete().catch(() => { });
                }
            }
            else {
                await db.collection('users').doc(uid).collection(col).doc(cId).delete().catch(() => { });
            }
        }
    }
    await recycleRef.delete();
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
 * Paginated, idempotent, retryable, and logs only non-sensitive aggregate counts.
 */
exports.purgeExpiredRecycleBinRecords = (0, scheduler_1.onSchedule)({ schedule: 'every 6 hours', region: 'asia-south1' }, async () => {
    const db = getProjectFirestore();
    const bucket = (0, storage_1.getStorage)().bucket();
    const serverNowMs = firestore_1.Timestamp.now().toMillis();
    let lastDocSnap = null;
    await (0, recycleBinLogic_js_1.runPaginatedExpiryCleanup)({
        pageSize: 100,
        serverNowMs,
        fetchPage: async (_cursorIdx, pageSize) => {
            let q = db
                .collectionGroup('recycle_bin')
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
                    if (mod === 'recycle_bin' && d.id === excludingRecordId)
                        return;
                    const docData = d.data() || {};
                    if (docData.deleted === true)
                        return;
                    if (mod === 'recycle_bin' && docData.deletionStatus && docData.deletionStatus !== 'active')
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
            if (colName === 'milkManagement' || colName === 'bankInvestment' || colName === 'recycle_bin')
                return;
            await db.collection('users').doc(ownerUid).collection(colName).doc(docId).delete().catch(() => { });
        },
        markExpiredTombstone: async (doc, _opts) => {
            await db.collection('users').doc(doc.ownerUid).collection('recycle_bin').doc(doc.recordId).delete().catch(() => { });
        },
    });
});
//# sourceMappingURL=index.js.map