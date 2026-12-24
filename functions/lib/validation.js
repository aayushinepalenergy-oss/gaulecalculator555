"use strict";
/**
 * Pure server-side validation helpers shared by Firebase Cloud Functions
 * and Node unit tests (no Firebase Admin runtime side effects).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.MAX_ACTIVE_DEVICES_PER_UID = exports.ALLOWED_SYNC_OPERATION_TYPES = exports.ALLOWED_CLOUD_MODULES = exports.SUPER_ADMIN_ROLE_CLAIM = exports.PRIMARY_SUPER_ADMIN_EMAIL = void 0;
exports.inspectSuperAdminAuthCaller = inspectSuperAdminAuthCaller;
exports.isAuthorizedSuperAdminCaller = isAuthorizedSuperAdminCaller;
exports.validateGovernanceUpdatePayload = validateGovernanceUpdatePayload;
exports.validateVerificationUpdatePayload = validateVerificationUpdatePayload;
exports.getKathmanduDateKeyServer = getKathmanduDateKeyServer;
exports.validateRecordOwnership = validateRecordOwnership;
exports.validateSyncOperationPayload = validateSyncOperationPayload;
exports.evaluateDeviceRegistrationLimit = evaluateDeviceRegistrationLimit;
exports.haveMeaningfulBusinessFieldsChanged = haveMeaningfulBusinessFieldsChanged;
exports.validateBackupMetadataPayload = validateBackupMetadataPayload;
exports.PRIMARY_SUPER_ADMIN_EMAIL = 'gaulecalculator@gmail.com';
exports.SUPER_ADMIN_ROLE_CLAIM = 'admin';
exports.ALLOWED_CLOUD_MODULES = new Set([
    'profile',
    'invoices',
    'incomeExpense',
    'goldSilver',
    'recycleBin',
    'versionHistory',
    'devices',
    'syncMetadata',
    'auditLogs',
    'notifications',
    'notes',
    'history',
    'calculations',
    'savedRecords',
    'customers',
    'transactions',
    'khata',
    'dairy',
    'milkDiary',
    'milkRecords',
    'byaj',
    'byajLedger',
    'gold_silver',
    'shop',
    'hamroPasal',
    'bank',
    'milkManagement',
    'bankInvestment',
    'income_expense',
    'tractor',
    'settings',
    'branding',
    'privateProfile',
    'ramNaamJaap',
    'sharedHisabIndex',
    'savedSharedHisab',
    'documents',
    'photos',
    'backups',
    'recycle_bin',
]);
function inspectSuperAdminAuthCaller(auth) {
    const uid = String(auth?.uid || '').trim();
    const email = String(auth?.token?.email || '').trim().toLowerCase();
    const emailVerified = auth?.token?.email_verified === true;
    const hasAdminClaim = auth?.token?.role === exports.SUPER_ADMIN_ROLE_CLAIM;
    if (!auth || !uid || uid.startsWith('guest_')) {
        return {
            authorized: false,
            status: 'unauthenticated',
            uid,
            email,
            hasSuperAdminClaim: hasAdminClaim,
            reason: 'Authenticated non-guest Admin session required.',
        };
    }
    if (hasAdminClaim && email !== exports.PRIMARY_SUPER_ADMIN_EMAIL) {
        return {
            authorized: false,
            status: 'email_mismatch',
            uid,
            email,
            hasSuperAdminClaim: true,
            reason: `Security alert: role=admin claim detected on unauthorized email (${email || 'missing'}).`,
        };
    }
    if (!emailVerified) {
        return {
            authorized: false,
            status: hasAdminClaim ? 'email_mismatch' : 'unverified_email',
            uid,
            email,
            hasSuperAdminClaim: hasAdminClaim,
            reason: 'Verified Google email required for Admin authorization.',
        };
    }
    if (email !== exports.PRIMARY_SUPER_ADMIN_EMAIL) {
        return {
            authorized: false,
            status: 'missing_claim',
            uid,
            email,
            hasSuperAdminClaim: false,
            reason: 'Caller is not the authorized Admin account.',
        };
    }
    return {
        authorized: true,
        status: 'authorized',
        uid,
        email,
        hasSuperAdminClaim: true,
        reason: 'Verified Admin caller.',
    };
}
function isAuthorizedSuperAdminCaller(auth) {
    return inspectSuperAdminAuthCaller(auth).authorized;
}
function validateGovernanceUpdatePayload(input) {
    if (!input || typeof input !== 'object') {
        return { ok: false, error: 'Missing request payload.' };
    }
    const body = input;
    const targetUid = typeof body.targetUid === 'string' ? body.targetUid.trim() : '';
    if (!targetUid || !/^[a-zA-Z0-9_.\-:]{2,160}$/.test(targetUid) || targetUid.startsWith('guest_')) {
        return { ok: false, error: 'Invalid targetUid.' };
    }
    const allowedStatuses = new Set(['active', 'suspended', 'blocked']);
    const allowedPlans = new Set(['free', 'premium_monthly', 'premium_yearly', 'lifetime_pro']);
    const allowedSubStatuses = new Set(['active', 'expired', 'free', 'suspended', 'blocked']);
    const sanitized = {
        targetUid,
    };
    if (body.accountStatus !== undefined) {
        if (typeof body.accountStatus !== 'string' || !allowedStatuses.has(body.accountStatus)) {
            return { ok: false, error: 'Invalid accountStatus.' };
        }
        sanitized.accountStatus = body.accountStatus;
    }
    if (typeof body.reason === 'string') {
        sanitized.reason = body.reason.trim().slice(0, 500);
    }
    if (body.subscriptionPlan !== undefined) {
        if (typeof body.subscriptionPlan !== 'string' || !allowedPlans.has(body.subscriptionPlan)) {
            return { ok: false, error: 'Invalid subscriptionPlan.' };
        }
        sanitized.subscriptionPlan = body.subscriptionPlan;
    }
    if (body.subscriptionStatus !== undefined) {
        if (typeof body.subscriptionStatus !== 'string' || !allowedSubStatuses.has(body.subscriptionStatus)) {
            return { ok: false, error: 'Invalid subscriptionStatus.' };
        }
        sanitized.subscriptionStatus = body.subscriptionStatus;
    }
    if (body.paymentApproved !== undefined) {
        sanitized.paymentApproved = Boolean(body.paymentApproved);
    }
    return { ok: true, sanitized };
}
function validateVerificationUpdatePayload(input) {
    if (!input || typeof input !== 'object') {
        return { ok: false, error: 'Missing verification payload.' };
    }
    const body = input;
    const targetUid = typeof body.targetUid === 'string' ? body.targetUid.trim() : '';
    if (!targetUid || !/^[a-zA-Z0-9_.\-:]{2,160}$/.test(targetUid) || targetUid.startsWith('guest_')) {
        return { ok: false, error: 'Invalid targetUid.' };
    }
    const status = String(body.verificationStatus || '').trim();
    if (!['not_verified', 'pending', 'approved', 'rejected'].includes(status)) {
        return { ok: false, error: 'Invalid verificationStatus.' };
    }
    const blueTick = status === 'approved' ? Boolean(body.blueTick) : false;
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : '';
    return {
        ok: true,
        sanitized: {
            targetUid,
            verificationStatus: status,
            blueTick,
            reason,
        },
    };
}
function getKathmanduDateKeyServer(epochMs = Date.now()) {
    try {
        const parts = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Asia/Kathmandu',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
        }).formatToParts(new Date(epochMs));
        const y = parts.find((p) => p.type === 'year')?.value;
        const m = parts.find((p) => p.type === 'month')?.value;
        const d = parts.find((p) => p.type === 'day')?.value;
        if (y && m && d)
            return `${y}-${m}-${d}`;
    }
    catch {
        // fallback below
    }
    const NPT_OFFSET_MS = (5 * 60 + 45) * 60 * 1000;
    return new Date(epochMs + NPT_OFFSET_MS).toISOString().slice(0, 10);
}
function validateRecordOwnership(callerUid, input) {
    if (!callerUid || callerUid.startsWith('guest_')) {
        return { ok: false, error: 'Authenticated non-guest UID required.' };
    }
    if (!input || typeof input !== 'object') {
        return { ok: false, error: 'Invalid record payload.' };
    }
    const body = input;
    const targetUid = typeof body.uid === 'string' ? body.uid.trim() : '';
    const moduleName = typeof body.module === 'string' ? body.module.trim() : '';
    const recordId = typeof body.recordId === 'string' ? body.recordId.trim() : '';
    const data = body.data;
    if (!targetUid || targetUid !== callerUid) {
        return { ok: false, error: 'UID ownership check failed: cannot write to another user namespace.' };
    }
    if (!exports.ALLOWED_CLOUD_MODULES.has(moduleName)) {
        return { ok: false, error: 'Unsupported module collection.' };
    }
    if (!recordId || !/^[a-zA-Z0-9_.\-:]{1,160}$/.test(recordId)) {
        return { ok: false, error: 'Invalid recordId.' };
    }
    if (data && typeof data === 'object' && data.ownerUid && data.ownerUid !== callerUid) {
        return { ok: false, error: 'Payload ownerUid spoofing rejected.' };
    }
    return { ok: true };
}
exports.ALLOWED_SYNC_OPERATION_TYPES = new Set([
    'CREATE',
    'UPDATE',
    'SOFT_DELETE',
    'RESTORE',
    'PERMANENT_DELETE',
    'VERSION_RESTORE',
    'ACCOUNT_DELETE',
]);
function validateSyncOperationPayload(callerUid, input) {
    const base = validateRecordOwnership(callerUid, input);
    if (!base.ok)
        return base;
    const body = input;
    const operationType = typeof body.operationType === 'string' ? body.operationType.trim() : 'UPDATE';
    if (!exports.ALLOWED_SYNC_OPERATION_TYPES.has(operationType)) {
        return { ok: false, error: `Unsupported operationType: ${operationType}` };
    }
    const operationId = typeof body.operationId === 'string' ? body.operationId.trim() : '';
    if (operationId && !/^[a-zA-Z0-9_.\-:]{4,160}$/.test(operationId)) {
        return { ok: false, error: 'Invalid operationId.' };
    }
    if (body.deletionGeneration !== undefined && Number(body.deletionGeneration) < 0) {
        return { ok: false, error: 'Invalid deletionGeneration.' };
    }
    return { ok: true };
}
exports.MAX_ACTIVE_DEVICES_PER_UID = 5;
function evaluateDeviceRegistrationLimit(existingDevices, incoming) {
    const deviceId = String(incoming.deviceId || '').trim();
    const activeDevices = existingDevices.filter((d) => d && d.deviceId && d.authorized !== false && d.deviceStatus !== 'revoked');
    const existingTarget = existingDevices.find((d) => d && d.deviceId === deviceId);
    if (existingTarget) {
        if (existingTarget.authorized === false || existingTarget.deviceStatus === 'revoked') {
            return {
                allowed: false,
                limitReached: false,
                alreadyRegistered: true,
                revoked: true,
                maxDevices: exports.MAX_ACTIVE_DEVICES_PER_UID,
                activeDevices,
                error: 'This device was revoked.',
            };
        }
        return {
            allowed: true,
            limitReached: false,
            alreadyRegistered: true,
            revoked: false,
            maxDevices: exports.MAX_ACTIVE_DEVICES_PER_UID,
            activeDevices,
        };
    }
    if (activeDevices.length < exports.MAX_ACTIVE_DEVICES_PER_UID) {
        return {
            allowed: true,
            limitReached: false,
            alreadyRegistered: false,
            revoked: false,
            maxDevices: exports.MAX_ACTIVE_DEVICES_PER_UID,
            activeDevices,
        };
    }
    const replaceId = String(incoming.replaceDeviceId || '').trim();
    const confirmReplace = Boolean(incoming.confirmReplace);
    if (replaceId && confirmReplace) {
        const candidate = activeDevices.find((d) => d.deviceId === replaceId);
        if (candidate) {
            return {
                allowed: true,
                limitReached: false,
                alreadyRegistered: false,
                revoked: false,
                maxDevices: exports.MAX_ACTIVE_DEVICES_PER_UID,
                revokeDeviceId: candidate.deviceId,
                activeDevices,
            };
        }
    }
    return {
        allowed: false,
        limitReached: true,
        alreadyRegistered: false,
        revoked: false,
        maxDevices: exports.MAX_ACTIVE_DEVICES_PER_UID,
        activeDevices,
        error: `Maximum ${exports.MAX_ACTIVE_DEVICES_PER_UID} active phones reached. Please choose an existing device to revoke.`,
    };
}
const VOLATILE_DIFF_KEYS = new Set([
    'updatedAt',
    'syncedAt',
    'serverUpdatedAt',
    'createdAt',
    '_version',
    'version',
    'operationId',
    'syncStatus',
    'deletionGeneration',
    'lastEditedAt',
    'lastSyncAt',
]);
function canonicalizeBusinessValue(val) {
    if (val === null || val === undefined)
        return null;
    if (typeof val !== 'object')
        return val;
    if (Array.isArray(val))
        return val.map(canonicalizeBusinessValue);
    const obj = val;
    const out = {};
    for (const key of Object.keys(obj).sort()) {
        if (VOLATILE_DIFF_KEYS.has(key))
            continue;
        const v = obj[key];
        if (v === undefined)
            continue;
        out[key] = canonicalizeBusinessValue(v);
    }
    return out;
}
function haveMeaningfulBusinessFieldsChanged(prevObj, nextObj) {
    if (!prevObj && !nextObj)
        return false;
    if (!prevObj || !nextObj)
        return true;
    return (JSON.stringify(canonicalizeBusinessValue(prevObj)) !==
        JSON.stringify(canonicalizeBusinessValue(nextObj)));
}
function validateBackupMetadataPayload(callerUid, input) {
    if (!callerUid || callerUid.startsWith('guest_')) {
        return { ok: false, error: 'Authenticated non-guest owner account required.' };
    }
    if (!input || typeof input !== 'object') {
        return { ok: false, error: 'Backup metadata payload is required.' };
    }
    const body = input;
    const ownerUid = typeof body.ownerUid === 'string' && body.ownerUid.trim() ? body.ownerUid.trim() : callerUid;
    if (ownerUid !== callerUid) {
        return { ok: false, error: 'Backup ownership mismatch rejected.' };
    }
    const backupId = typeof body.backupId === 'string' ? body.backupId.trim() : '';
    if (!backupId || !/^[a-zA-Z0-9_.\-:]{3,160}$/.test(backupId)) {
        return { ok: false, error: 'Invalid backupId.' };
    }
    const checksum = typeof body.checksum === 'string' ? body.checksum.trim() : '';
    if (!checksum || !/^[a-zA-Z0-9_\-:]{8,128}$/.test(checksum)) {
        return { ok: false, error: 'Valid backup checksum is required.' };
    }
    const storagePath = typeof body.storagePath === 'string' ? body.storagePath.trim() : '';
    if (!storagePath.startsWith(`users/${callerUid}/backups/`)) {
        return { ok: false, error: 'Invalid backup storagePath namespace.' };
    }
    const sizeBytes = Math.max(0, Number(body.sizeBytes || 0));
    const recordCount = Math.max(0, Number(body.recordCount || 0));
    const rawTrigger = String(body.triggerType || 'manual');
    const triggerType = (['manual', 'auto_24h', 'pre_migration', 'major_change'].includes(rawTrigger)
        ? rawTrigger
        : 'manual');
    return {
        ok: true,
        sanitized: {
            backupId,
            ownerUid,
            checksum,
            sizeBytes,
            recordCount,
            storagePath,
            triggerType,
        },
    };
}
//# sourceMappingURL=validation.js.map