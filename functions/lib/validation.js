"use strict";
/**
 * Pure server-side validation helpers shared by Firebase Cloud Functions
 * and Node unit tests (no Firebase Admin runtime side effects).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.ALLOWED_CLOUD_MODULES = exports.SUPER_ADMIN_ROLE_CLAIM = exports.PRIMARY_SUPER_ADMIN_EMAIL = void 0;
exports.inspectSuperAdminAuthCaller = inspectSuperAdminAuthCaller;
exports.isAuthorizedSuperAdminCaller = isAuthorizedSuperAdminCaller;
exports.validateGovernanceUpdatePayload = validateGovernanceUpdatePayload;
exports.validateVerificationUpdatePayload = validateVerificationUpdatePayload;
exports.getKathmanduDateKeyServer = getKathmanduDateKeyServer;
exports.validateRecordOwnership = validateRecordOwnership;
exports.PRIMARY_SUPER_ADMIN_EMAIL = 'gaulecalculator@gmail.com';
exports.SUPER_ADMIN_ROLE_CLAIM = 'super_admin';
exports.ALLOWED_CLOUD_MODULES = new Set([
    'profile',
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
    const hasSuperAdminClaim = auth?.token?.role === exports.SUPER_ADMIN_ROLE_CLAIM;
    if (!auth || !uid || uid.startsWith('guest_')) {
        return {
            authorized: false,
            status: 'unauthenticated',
            uid,
            email,
            hasSuperAdminClaim,
            reason: 'Authenticated non-guest Super Admin session required.',
        };
    }
    if (hasSuperAdminClaim && email !== exports.PRIMARY_SUPER_ADMIN_EMAIL) {
        return {
            authorized: false,
            status: 'email_mismatch',
            uid,
            email,
            hasSuperAdminClaim: true,
            reason: `Security alert: role=super_admin claim detected on unauthorized email (${email || 'missing'}).`,
        };
    }
    if (!emailVerified) {
        return {
            authorized: false,
            status: hasSuperAdminClaim ? 'email_mismatch' : 'unverified_email',
            uid,
            email,
            hasSuperAdminClaim,
            reason: 'Verified Google email required for Super Admin authorization.',
        };
    }
    if (email !== exports.PRIMARY_SUPER_ADMIN_EMAIL || !hasSuperAdminClaim) {
        return {
            authorized: false,
            status: 'missing_claim',
            uid,
            email,
            hasSuperAdminClaim,
            reason: email === exports.PRIMARY_SUPER_ADMIN_EMAIL
                ? 'Super Admin custom claim (role=super_admin) is missing from ID token.'
                : 'Caller is not the authorized Super Admin account.',
        };
    }
    return {
        authorized: true,
        status: 'authorized',
        uid,
        email,
        hasSuperAdminClaim: true,
        reason: 'Verified Super Admin caller.',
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
//# sourceMappingURL=validation.js.map