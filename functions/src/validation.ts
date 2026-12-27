/**
 * Pure server-side validation helpers shared by Firebase Cloud Functions
 * and Node unit tests (no Firebase Admin runtime side effects).
 */

export const PRIMARY_SUPER_ADMIN_EMAIL = 'gaulecalculator@gmail.com';
export const SUPER_ADMIN_ROLE_CLAIM = 'admin';

export const ALLOWED_CLOUD_MODULES = new Set([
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
  'keyVault',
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
  const signInProvider = String(auth?.token?.firebase?.sign_in_provider || '').trim();
  const hasSuperAdminClaim = auth?.token?.role === SUPER_ADMIN_ROLE_CLAIM;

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

  if (hasSuperAdminClaim && email !== PRIMARY_SUPER_ADMIN_EMAIL) {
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
      status: hasSuperAdminClaim ? 'email_mismatch' : 'unverified_email',
      uid,
      email,
      hasSuperAdminClaim,
      reason: 'Verified Google email required for Super Admin authorization.',
    };
  }

  if (signInProvider && signInProvider !== 'google.com') {
    return {
      authorized: false,
      status: hasSuperAdminClaim ? 'email_mismatch' : 'missing_claim',
      uid,
      email,
      hasSuperAdminClaim,
      reason: 'Google Sign-In authentication is required for Super Admin authorization.',
    };
  }

  if (email !== PRIMARY_SUPER_ADMIN_EMAIL) {
    return {
      authorized: false,
      status: 'missing_claim',
      uid,
      email,
      hasSuperAdminClaim: false,
      reason: 'Caller is not the authorized Super Admin account.',
    };
  }

  if (!hasSuperAdminClaim) {
    return {
      authorized: false,
      status: 'missing_claim',
      uid,
      email,
      hasSuperAdminClaim: false,
      reason: "Missing required Firebase Custom Claim role='admin'.",
    };
  }

  return {
    authorized: true,
    status: 'authorized',
    uid,
    email,
    hasSuperAdminClaim: true,
    reason: 'Verified Admin caller with admin custom claim.',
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

export const ALLOWED_SYNC_OPERATION_TYPES = new Set([
  'CREATE',
  'UPDATE',
  'SOFT_DELETE',
  'RESTORE',
  'PERMANENT_DELETE',
  'VERSION_RESTORE',
  'ACCOUNT_DELETE',
]);

export function validateSyncOperationPayload(
  callerUid: string | undefined,
  input: unknown
): { ok: boolean; error?: string } {
  const base = validateRecordOwnership(callerUid, input);
  if (!base.ok) return base;
  const body = input as Record<string, unknown>;
  const operationType = typeof body.operationType === 'string' ? body.operationType.trim() : 'UPDATE';
  if (!ALLOWED_SYNC_OPERATION_TYPES.has(operationType)) {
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

export const MAX_ACTIVE_DEVICES_PER_UID = 5;

export interface DeviceRecordSummary {
  deviceId: string;
  deviceName?: string;
  deviceLabel?: string;
  platform?: string;
  registeredAt?: number;
  lastActiveAt?: number;
  lastSuccessfulSyncAt?: number | null;
  authorized?: boolean;
  deviceStatus?: 'active' | 'revoked';
}

export interface DeviceRegistrationEvaluation {
  allowed: boolean;
  limitReached: boolean;
  alreadyRegistered: boolean;
  revoked: boolean;
  maxDevices: number;
  revokeDeviceId?: string;
  activeDevices: DeviceRecordSummary[];
  error?: string;
}

export function evaluateDeviceRegistrationLimit(
  existingDevices: DeviceRecordSummary[],
  incoming: {
    deviceId: string;
    replaceDeviceId?: string;
    confirmReplace?: boolean;
  }
): DeviceRegistrationEvaluation {
  const deviceId = String(incoming.deviceId || '').trim();
  const activeDevices = existingDevices.filter(
    (d) => d && d.deviceId && d.authorized !== false && d.deviceStatus !== 'revoked'
  );
  const existingTarget = existingDevices.find((d) => d && d.deviceId === deviceId);

  if (existingTarget) {
    if (existingTarget.authorized === false || existingTarget.deviceStatus === 'revoked') {
      return {
        allowed: false,
        limitReached: false,
        alreadyRegistered: true,
        revoked: true,
        maxDevices: MAX_ACTIVE_DEVICES_PER_UID,
        activeDevices,
        error: 'This device was revoked.',
      };
    }
    return {
      allowed: true,
      limitReached: false,
      alreadyRegistered: true,
      revoked: false,
      maxDevices: MAX_ACTIVE_DEVICES_PER_UID,
      activeDevices,
    };
  }

  if (activeDevices.length < MAX_ACTIVE_DEVICES_PER_UID) {
    return {
      allowed: true,
      limitReached: false,
      alreadyRegistered: false,
      revoked: false,
      maxDevices: MAX_ACTIVE_DEVICES_PER_UID,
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
        maxDevices: MAX_ACTIVE_DEVICES_PER_UID,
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
    maxDevices: MAX_ACTIVE_DEVICES_PER_UID,
    activeDevices,
    error: `Maximum ${MAX_ACTIVE_DEVICES_PER_UID} active phones reached. Please choose an existing device to revoke.`,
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

function canonicalizeBusinessValue(val: unknown): unknown {
  if (val === null || val === undefined) return null;
  if (typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map(canonicalizeBusinessValue);
  const obj = val as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) {
    if (VOLATILE_DIFF_KEYS.has(key)) continue;
    const v = obj[key];
    if (v === undefined) continue;
    out[key] = canonicalizeBusinessValue(v);
  }
  return out;
}

export function haveMeaningfulBusinessFieldsChanged(
  prevObj: Record<string, unknown> | null | undefined,
  nextObj: Record<string, unknown> | null | undefined
): boolean {
  if (!prevObj && !nextObj) return false;
  if (!prevObj || !nextObj) return true;
  return (
    JSON.stringify(canonicalizeBusinessValue(prevObj)) !==
    JSON.stringify(canonicalizeBusinessValue(nextObj))
  );
}

export function validateBackupMetadataPayload(
  callerUid: string | undefined,
  input: unknown
): {
  ok: boolean;
  error?: string;
  sanitized?: {
    backupId: string;
    ownerUid: string;
    checksum: string;
    sizeBytes: number;
    recordCount: number;
    storagePath: string;
    triggerType: 'manual' | 'auto_24h' | 'pre_migration' | 'major_change';
    deletionGeneration?: number;
    createdAtMs?: number;
  };
} {
  if (!callerUid || callerUid.startsWith('guest_')) {
    return { ok: false, error: 'Authenticated non-guest owner account required.' };
  }
  if (!input || typeof input !== 'object') {
    return { ok: false, error: 'Backup metadata payload is required.' };
  }
  const body = input as Record<string, unknown>;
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
  const triggerType = (
    ['manual', 'auto_24h', 'pre_migration', 'major_change'].includes(rawTrigger)
      ? rawTrigger
      : 'manual'
  ) as 'manual' | 'auto_24h' | 'pre_migration' | 'major_change';
  const deletionGeneration =
    body.deletionGeneration !== undefined && Number.isFinite(Number(body.deletionGeneration))
      ? Math.max(0, Math.floor(Number(body.deletionGeneration)))
      : undefined;
  const createdAtMs =
    body.createdAtMs !== undefined && Number.isFinite(Number(body.createdAtMs))
      ? Math.max(0, Number(body.createdAtMs))
      : body.timestamp !== undefined && Number.isFinite(Number(body.timestamp))
      ? Math.max(0, Number(body.timestamp))
      : undefined;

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
      ...(deletionGeneration !== undefined ? { deletionGeneration } : {}),
      ...(createdAtMs !== undefined ? { createdAtMs } : {}),
    },
  };
}

export interface SyncWriteGuardResult {
  allowed: boolean;
  code?: 'failed-precondition' | 'permission-denied';
  error?: string;
  effectiveDeletionGeneration: number;
  deletedBeforeAt: number;
}

export function evaluateSyncWriteGuard(params: {
  writeLocked: boolean;
  deviceId?: string;
  clientDeletionGeneration?: number;
  recordUpdatedAt?: number;
  operationType?: string;
  tombstone?: {
    deletionGeneration?: number;
    deletedBeforeAt?: number;
    minDeviceRegisteredAfterAt?: number;
  } | null;
  syncMetaGeneration?: number;
  deviceDoc?: {
    exists: boolean;
    authorized?: boolean;
    deviceStatus?: string;
    registeredAt?: number;
  } | null;
}): SyncWriteGuardResult {
  const effectiveDeletionGeneration = Math.max(
    Number(params.syncMetaGeneration || 0),
    Number(params.tombstone?.deletionGeneration || 0)
  );
  const deletedBeforeAt = Number(params.tombstone?.deletedBeforeAt || 0);

  if (params.writeLocked) {
    return {
      allowed: false,
      code: 'failed-precondition',
      error: 'Account data deletion is currently in progress. Writes are temporarily locked.',
      effectiveDeletionGeneration,
      deletedBeforeAt,
    };
  }

  if (params.deviceId) {
    if (
      params.deviceDoc?.exists &&
      (params.deviceDoc.authorized === false || params.deviceDoc.deviceStatus === 'revoked')
    ) {
      return {
        allowed: false,
        code: 'permission-denied',
        error: 'Device authorization has been revoked.',
        effectiveDeletionGeneration,
        deletedBeforeAt,
      };
    }
    const cutoff = Math.max(deletedBeforeAt, Number(params.tombstone?.minDeviceRegisteredAfterAt || 0));
    if (cutoff > 0) {
      if (!params.deviceDoc?.exists || Number(params.deviceDoc.registeredAt || 0) <= cutoff) {
        return {
          allowed: false,
          code: 'permission-denied',
          error: 'Device authorization was revoked by account data deletion.',
          effectiveDeletionGeneration,
          deletedBeforeAt,
        };
      }
    }
  }

  const isBypassGenCheck =
    params.operationType === 'PERMANENT_DELETE' || params.operationType === 'ACCOUNT_DELETE';

  if (!isBypassGenCheck && effectiveDeletionGeneration > 0) {
    if (
      typeof params.clientDeletionGeneration === 'number' &&
      params.clientDeletionGeneration < effectiveDeletionGeneration
    ) {
      return {
        allowed: false,
        code: 'failed-precondition',
        error: 'Stale deletion generation rejected.',
        effectiveDeletionGeneration,
        deletedBeforeAt,
      };
    }
    if (
      deletedBeforeAt > 0 &&
      typeof params.recordUpdatedAt === 'number' &&
      params.recordUpdatedAt > 0 &&
      params.recordUpdatedAt <= deletedBeforeAt
    ) {
      return {
        allowed: false,
        code: 'failed-precondition',
        error: 'Stale pre-deletion sync operation rejected.',
        effectiveDeletionGeneration,
        deletedBeforeAt,
      };
    }
  }

  return {
    allowed: true,
    effectiveDeletionGeneration,
    deletedBeforeAt,
  };
}

export function evaluateBackupValidationGuard(params: {
  backupDeletionGeneration?: number;
  backupTimestamp?: number;
  tombstone?: {
    deletionGeneration?: number;
    deletedBeforeAt?: number;
    backupInvalidatedBeforeAt?: number;
  } | null;
  syncMetaGeneration?: number;
}): { allowed: boolean; error?: string; effectiveDeletionGeneration: number } {
  const effectiveDeletionGeneration = Math.max(
    Number(params.syncMetaGeneration || 0),
    Number(params.tombstone?.deletionGeneration || 0)
  );
  const cutoff = Math.max(
    Number(params.tombstone?.backupInvalidatedBeforeAt || 0),
    Number(params.tombstone?.deletedBeforeAt || 0)
  );

  if (effectiveDeletionGeneration > 0) {
    if (
      params.backupDeletionGeneration !== undefined &&
      Number(params.backupDeletionGeneration) < effectiveDeletionGeneration
    ) {
      return {
        allowed: false,
        error: 'Backup generation was permanently invalidated by account data deletion.',
        effectiveDeletionGeneration,
      };
    }
    if (cutoff > 0 && (!params.backupTimestamp || Number(params.backupTimestamp) <= cutoff)) {
      return {
        allowed: false,
        error: 'Pre-deletion backup is permanently invalidated and cannot be validated or restored.',
        effectiveDeletionGeneration,
      };
    }
  }

  return { allowed: true, effectiveDeletionGeneration };
}

export type ServerInstallationStatus = 'active' | 'inactive' | 'revoked';
export type ServerInstallationUserType = 'guest' | 'google';
export type ServerNotificationPermissionStatus = 'granted' | 'denied' | 'unknown';
export type ServerAnnouncementAudienceType = 'all_eligible' | 'google_only' | 'guest_only' | 'selected_users';
export type ServerAnnouncementStatus = 'draft' | 'scheduled' | 'published' | 'expired';

export interface ServerAppInstallationRecord {
  installationId: string;
  registeredAt: number;
  lastSeenAt: number;
  userType: ServerInstallationUserType;
  uid: string | null;
  appVersion: string;
  platform: 'android' | 'web';
  status: ServerInstallationStatus;
  fcmToken: string | null;
  hasFcmToken: boolean;
  notificationPermissionStatus: ServerNotificationPermissionStatus;
  updatedAt: number;
}

export interface ServerSmartAnnouncementRecord {
  announcementId: string;
  title: string;
  message: string;
  type:
    | 'official_announcement'
    | 'admin_important_message'
    | 'new_app_update'
    | 'new_features';
  priority: 'normal' | 'high' | 'urgent';
  language: 'en' | 'hi' | 'ne';
  audienceType: ServerAnnouncementAudienceType;
  targetUids: string[];
  status: ServerAnnouncementStatus;
  createdAt: number;
  updatedAt: number;
  scheduledFor?: number | null;
  publishedAt?: number | null;
  eligibleInstallationCutoff?: number | null;
  expiresAt?: number | null;
  relatedModule?: string;
  createdByUid: string;
  createdByEmail: string;
  eligibleUsersCount: number;
  eligibleGuestInstallationsCount: number;
  excludedNewInstallationsCount: number;
  acceptedByFcmCount: number;
  deliveredCount: number;
  readCount: number;
  pendingCount: number;
  failedCount: number;
}

export function isValidInstallationIdServer(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return /^[a-zA-Z0-9_\-:]{16,128}$/.test(trimmed);
}

export function validateInstallationRegistrationPayload(
  input: unknown,
  verifiedCallerUid?: string | null
): {
  ok: boolean;
  error?: string;
  sanitized?: {
    installationId: string;
    userType: ServerInstallationUserType;
    uid: string | null;
    appVersion: string;
    platform: 'android' | 'web';
    status: ServerInstallationStatus;
    fcmToken: string | null;
    hasFcmToken: boolean;
    notificationPermissionStatus: ServerNotificationPermissionStatus;
  };
} {
  if (!input || typeof input !== 'object') {
    return { ok: false, error: 'Missing installation registration payload.' };
  }
  const body = input as Record<string, unknown>;
  const installationId = typeof body.installationId === 'string' ? body.installationId.trim() : '';
  if (!isValidInstallationIdServer(installationId)) {
    return { ok: false, error: 'Invalid installationId (must be 16-128 safe characters).' };
  }

  const rawUid = typeof body.uid === 'string' ? body.uid.trim() : '';
  // When caller has verified non-guest Firebase UID, prefer verifiedCallerUid; never allow guest UID spoofing
  const cleanCallerUid = verifiedCallerUid && !verifiedCallerUid.startsWith('guest_') ? verifiedCallerUid.trim() : null;
  let resolvedUid: string | null = null;
  if (cleanCallerUid) {
    if (rawUid && rawUid !== cleanCallerUid) {
      return { ok: false, error: 'Authenticated UID does not match requested installation uid.' };
    }
    resolvedUid = cleanCallerUid;
  } else if (body.userType === 'google') {
    return { ok: false, error: 'Authenticated Firebase ID token is required to bind a Google account to an installation.' };
  }

  const userType: ServerInstallationUserType = resolvedUid ? 'google' : 'guest';
  const appVersion = typeof body.appVersion === 'string' && body.appVersion.trim()
    ? body.appVersion.trim().slice(0, 64)
    : 'unknown';
  const platform = body.platform === 'android' ? 'android' : 'web';
  const rawPerm = String(body.notificationPermissionStatus || 'unknown').trim().toLowerCase();
  const notificationPermissionStatus: ServerNotificationPermissionStatus =
    rawPerm === 'granted' || rawPerm === 'denied' ? rawPerm : 'unknown';

  const rawToken = typeof body.fcmToken === 'string' ? body.fcmToken.trim() : '';
  const fcmToken = rawToken && rawToken.length >= 16 && rawToken.length <= 4096 ? rawToken : null;

  const rawStatus = String(body.status || 'active').trim().toLowerCase();
  const status: ServerInstallationStatus =
    rawStatus === 'inactive' ? 'inactive' : 'active';

  return {
    ok: true,
    sanitized: {
      installationId,
      userType,
      uid: resolvedUid,
      appVersion,
      platform,
      status,
      fcmToken,
      hasFcmToken: Boolean(fcmToken),
      notificationPermissionStatus,
    },
  };
}

export function validateSmartAnnouncementPayload(input: unknown): {
  ok: boolean;
  error?: string;
  sanitized?: {
    announcementId?: string;
    title: string;
    message: string;
    type: 'official_announcement' | 'admin_important_message' | 'new_app_update' | 'new_features';
    priority: 'normal' | 'high' | 'urgent';
    language: 'en' | 'hi' | 'ne';
    audienceType: ServerAnnouncementAudienceType;
    targetUids: string[];
    scheduledFor: number | null;
    expiresAt: number | null;
    relatedModule: string;
  };
} {
  if (!input || typeof input !== 'object') {
    return { ok: false, error: 'Missing announcement payload.' };
  }
  const body = input as Record<string, unknown>;
  const title = typeof body.title === 'string' ? body.title.trim().slice(0, 160) : '';
  const message = typeof body.message === 'string' ? body.message.trim().slice(0, 4000) : '';
  if (title.length < 2) {
    return { ok: false, error: 'Announcement title must be at least 2 characters.' };
  }
  if (message.length < 4) {
    return { ok: false, error: 'Announcement message must be at least 4 characters.' };
  }

  const allowedTypes = new Set([
    'official_announcement',
    'admin_important_message',
    'new_app_update',
    'new_features',
  ]);
  const rawType = String(body.type || 'official_announcement').trim();
  const type = (allowedTypes.has(rawType) ? rawType : 'official_announcement') as
    | 'official_announcement'
    | 'admin_important_message'
    | 'new_app_update'
    | 'new_features';

  const rawPriority = String(body.priority || 'normal').trim().toLowerCase();
  const priority = (rawPriority === 'high' || rawPriority === 'urgent' ? rawPriority : 'normal') as
    | 'normal'
    | 'high'
    | 'urgent';

  const rawLang = String(body.language || 'en').trim().toLowerCase();
  const language = (rawLang === 'hi' || rawLang === 'ne' ? rawLang : 'en') as 'en' | 'hi' | 'ne';

  const allowedAudiences = new Set(['all_eligible', 'google_only', 'guest_only', 'selected_users']);
  const rawAudience = String(body.audienceType || 'all_eligible').trim();
  if (!allowedAudiences.has(rawAudience)) {
    return { ok: false, error: 'Invalid audienceType.' };
  }
  const audienceType = rawAudience as ServerAnnouncementAudienceType;

  const targetUids = Array.isArray(body.targetUids)
    ? Array.from(
        new Set(
          body.targetUids
            .map((v) => String(v || '').trim())
            .filter((v) => /^[a-zA-Z0-9_.\-:]{2,160}$/.test(v) && !v.startsWith('guest_'))
        )
      )
    : [];

  if (audienceType === 'selected_users' && targetUids.length === 0) {
    return { ok: false, error: 'Select at least one Google user for selected_users audience.' };
  }

  const scheduledFor =
    body.scheduledFor !== undefined && body.scheduledFor !== null && Number.isFinite(Number(body.scheduledFor))
      ? Math.max(0, Math.floor(Number(body.scheduledFor)))
      : null;

  const expiresAt =
    body.expiresAt !== undefined && body.expiresAt !== null && Number.isFinite(Number(body.expiresAt))
      ? Math.max(0, Math.floor(Number(body.expiresAt)))
      : null;

  if (scheduledFor && expiresAt && expiresAt <= scheduledFor) {
    return { ok: false, error: 'Expiry time must be strictly after scheduled publish time.' };
  }

  const announcementId =
    typeof body.announcementId === 'string' && /^[a-zA-Z0-9_\-:]{4,120}$/.test(body.announcementId.trim())
      ? body.announcementId.trim()
      : undefined;

  const relatedModule =
    typeof body.relatedModule === 'string' && body.relatedModule.trim()
      ? body.relatedModule.trim().slice(0, 60)
      : 'notifications';

  return {
    ok: true,
    sanitized: {
      ...(announcementId ? { announcementId } : {}),
      title,
      message,
      type,
      priority,
      language,
      audienceType,
      targetUids,
      scheduledFor,
      expiresAt,
      relatedModule,
    },
  };
}

export function isInstallationEligibleForAnnouncement(
  installation: Pick<ServerAppInstallationRecord, 'installationId' | 'registeredAt' | 'status' | 'userType' | 'uid'>,
  announcement: Pick<
    ServerSmartAnnouncementRecord,
    'status' | 'publishedAt' | 'eligibleInstallationCutoff' | 'expiresAt' | 'audienceType' | 'targetUids'
  >,
  nowMs: number = Date.now()
): boolean {
  if (!installation || !installation.installationId) return false;
  if (installation.status !== 'active') return false;
  if (typeof installation.registeredAt !== 'number' || !Number.isFinite(installation.registeredAt) || installation.registeredAt <= 0) {
    return false;
  }

  if (announcement.status !== 'published') return false;

  const cutoff = Number(announcement.eligibleInstallationCutoff || announcement.publishedAt || 0);
  if (!Number.isFinite(cutoff) || cutoff <= 0) return false;

  // Strict server cutoff: ONLY installations registered BEFORE announcement publication are eligible.
  // Post-cutoff new installs and reinstalls NEVER receive historical announcements.
  if (!(installation.registeredAt < cutoff)) {
    return false;
  }

  if (announcement.expiresAt && announcement.expiresAt > 0 && nowMs >= announcement.expiresAt) {
    return false;
  }

  switch (announcement.audienceType) {
    case 'all_eligible':
      return true;
    case 'google_only':
      return installation.userType === 'google' && Boolean(installation.uid);
    case 'guest_only':
      return installation.userType === 'guest';
    case 'selected_users': {
      const targetSet = new Set(Array.isArray(announcement.targetUids) ? announcement.targetUids : []);
      return (
        installation.userType === 'google' &&
        Boolean(installation.uid) &&
        targetSet.has(String(installation.uid))
      );
    }
    default:
      return false;
  }
}

export function evaluateAnnouncementAudience(
  installations: ServerAppInstallationRecord[],
  announcement: Pick<
    ServerSmartAnnouncementRecord,
    'status' | 'publishedAt' | 'eligibleInstallationCutoff' | 'expiresAt' | 'audienceType' | 'targetUids'
  >,
  nowMs: number = Date.now()
): {
  eligibleInstallations: ServerAppInstallationRecord[];
  excludedNewInstallations: ServerAppInstallationRecord[];
  eligibleUsersCount: number;
  eligibleGuestInstallationsCount: number;
  excludedNewInstallationsCount: number;
} {
  const cutoff = Number(announcement.eligibleInstallationCutoff || announcement.publishedAt || nowMs);
  const eligibleInstallations: ServerAppInstallationRecord[] = [];
  const excludedNewInstallations: ServerAppInstallationRecord[] = [];
  const uniqueGoogleUids = new Set<string>();
  let eligibleGuestInstallationsCount = 0;

  for (const inst of installations) {
    if (!inst || !inst.installationId) continue;
    if (inst.status === 'active' && cutoff > 0 && Number(inst.registeredAt || 0) >= cutoff) {
      excludedNewInstallations.push(inst);
      continue;
    }
    if (isInstallationEligibleForAnnouncement(inst, { ...announcement, eligibleInstallationCutoff: cutoff, publishedAt: cutoff, status: 'published' }, nowMs)) {
      eligibleInstallations.push(inst);
      if (inst.userType === 'google' && inst.uid) {
        uniqueGoogleUids.add(inst.uid);
      } else {
        eligibleGuestInstallationsCount++;
      }
    }
  }

  return {
    eligibleInstallations,
    excludedNewInstallations,
    eligibleUsersCount: uniqueGoogleUids.size,
    eligibleGuestInstallationsCount,
    excludedNewInstallationsCount: excludedNewInstallations.length,
  };
}



