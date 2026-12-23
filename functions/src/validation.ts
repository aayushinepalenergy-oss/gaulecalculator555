/**
 * Pure server-side validation helpers shared by Firebase Cloud Functions
 * and Node unit tests (no Firebase Admin runtime side effects).
 */

export const PRIMARY_SUPER_ADMIN_EMAIL = 'gaulecalculator@gmail.com';
export const SUPER_ADMIN_ROLE_CLAIM = 'admin';

export const ALLOWED_CLOUD_MODULES = new Set([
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

export interface CallerAuthContext {
  uid: string;
  token: {
    email?: string;
    email_verified?: boolean;
    role?: string;
    super_admin?: boolean;
    firebase?: {
      sign_in_provider?: string;
    };
    [key: string]: unknown;
  };
}

export type SuperAdminCallerStatus =
  | 'authorized'
  | 'unauthenticated'
  | 'unverified_email'
  | 'missing_claim'
  | 'email_mismatch';

export interface SuperAdminCallerInspection {
  authorized: boolean;
  status: SuperAdminCallerStatus;
  uid: string;
  email: string;
  hasSuperAdminClaim: boolean;
  reason: string;
}

export function inspectSuperAdminAuthCaller(
  auth?: CallerAuthContext | null
): SuperAdminCallerInspection {
  const uid = String(auth?.uid || '').trim();
  const email = String(auth?.token?.email || '').trim().toLowerCase();
  const emailVerified = auth?.token?.email_verified === true;
  const hasAdminClaim = auth?.token?.role === SUPER_ADMIN_ROLE_CLAIM;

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

  if (hasAdminClaim && email !== PRIMARY_SUPER_ADMIN_EMAIL) {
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

  if (email !== PRIMARY_SUPER_ADMIN_EMAIL) {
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

export function isAuthorizedSuperAdminCaller(auth?: CallerAuthContext | null): boolean {
  return inspectSuperAdminAuthCaller(auth).authorized;
}

export function validateGovernanceUpdatePayload(input: unknown): {
  ok: boolean;
  error?: string;
  sanitized?: {
    targetUid: string;
    accountStatus?: 'active' | 'suspended' | 'blocked';
    reason?: string;
    subscriptionPlan?: 'free' | 'premium_monthly' | 'premium_yearly' | 'lifetime_pro';
    subscriptionStatus?: 'active' | 'expired' | 'free' | 'suspended' | 'blocked';
    paymentApproved?: boolean;
  };
} {
  if (!input || typeof input !== 'object') {
    return { ok: false, error: 'Missing request payload.' };
  }
  const body = input as Record<string, unknown>;
  const targetUid = typeof body.targetUid === 'string' ? body.targetUid.trim() : '';
  if (!targetUid || !/^[a-zA-Z0-9_.\-:]{2,160}$/.test(targetUid) || targetUid.startsWith('guest_')) {
    return { ok: false, error: 'Invalid targetUid.' };
  }

  const allowedStatuses = new Set(['active', 'suspended', 'blocked']);
  const allowedPlans = new Set(['free', 'premium_monthly', 'premium_yearly', 'lifetime_pro']);
  const allowedSubStatuses = new Set(['active', 'expired', 'free', 'suspended', 'blocked']);

  const sanitized: NonNullable<ReturnType<typeof validateGovernanceUpdatePayload>['sanitized']> = {
    targetUid,
  };

  if (body.accountStatus !== undefined) {
    if (typeof body.accountStatus !== 'string' || !allowedStatuses.has(body.accountStatus)) {
      return { ok: false, error: 'Invalid accountStatus.' };
    }
    sanitized.accountStatus = body.accountStatus as 'active' | 'suspended' | 'blocked';
  }

  if (typeof body.reason === 'string') {
    sanitized.reason = body.reason.trim().slice(0, 500);
  }

  if (body.subscriptionPlan !== undefined) {
    if (typeof body.subscriptionPlan !== 'string' || !allowedPlans.has(body.subscriptionPlan)) {
      return { ok: false, error: 'Invalid subscriptionPlan.' };
    }
    sanitized.subscriptionPlan = body.subscriptionPlan as
      | 'free'
      | 'premium_monthly'
      | 'premium_yearly'
      | 'lifetime_pro';
  }

  if (body.subscriptionStatus !== undefined) {
    if (typeof body.subscriptionStatus !== 'string' || !allowedSubStatuses.has(body.subscriptionStatus)) {
      return { ok: false, error: 'Invalid subscriptionStatus.' };
    }
    sanitized.subscriptionStatus = body.subscriptionStatus as
      | 'active'
      | 'expired'
      | 'free'
      | 'suspended'
      | 'blocked';
  }

  if (body.paymentApproved !== undefined) {
    sanitized.paymentApproved = Boolean(body.paymentApproved);
  }

  return { ok: true, sanitized };
}

export function validateVerificationUpdatePayload(input: unknown): {
  ok: boolean;
  error?: string;
  sanitized?: {
    targetUid: string;
    verificationStatus: 'not_verified' | 'pending' | 'approved' | 'rejected';
    blueTick: boolean;
    reason: string;
  };
} {
  if (!input || typeof input !== 'object') {
    return { ok: false, error: 'Missing verification payload.' };
  }
  const body = input as Record<string, unknown>;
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
      verificationStatus: status as 'not_verified' | 'pending' | 'approved' | 'rejected',
      blueTick,
      reason,
    },
  };
}

export function getKathmanduDateKeyServer(epochMs: number = Date.now()): string {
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
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // fallback below
  }
  const NPT_OFFSET_MS = (5 * 60 + 45) * 60 * 1000;
  return new Date(epochMs + NPT_OFFSET_MS).toISOString().slice(0, 10);
}

export function validateRecordOwnership(
  callerUid: string | undefined,
  input: unknown
): { ok: boolean; error?: string } {
  if (!callerUid || callerUid.startsWith('guest_')) {
    return { ok: false, error: 'Authenticated non-guest UID required.' };
  }
  if (!input || typeof input !== 'object') {
    return { ok: false, error: 'Invalid record payload.' };
  }
  const body = input as Record<string, unknown>;
  const targetUid = typeof body.uid === 'string' ? body.uid.trim() : '';
  const moduleName = typeof body.module === 'string' ? body.module.trim() : '';
  const recordId = typeof body.recordId === 'string' ? body.recordId.trim() : '';
  const data = body.data as Record<string, unknown> | undefined;

  if (!targetUid || targetUid !== callerUid) {
    return { ok: false, error: 'UID ownership check failed: cannot write to another user namespace.' };
  }
  if (!ALLOWED_CLOUD_MODULES.has(moduleName)) {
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
