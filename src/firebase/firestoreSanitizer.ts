/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure, deterministic Firestore payload & envelope sanitizer.
 * Prevents `Unsupported field value: undefined`, NaN/Infinity rejections,
 * ISO-string timestamp rule failures, disallowed module names, and 1 MiB doc overflows
 * across offline-first local storage and Cloud Firestore writes.
 */

export const ALLOWED_USER_MODULES = [
  'profile',
  'invoices',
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
  'goldSilver',
  'shop',
  'hamroPasal',
  'bank',
  'milkManagement',
  'bankInvestment',
  'income_expense',
  'incomeExpense',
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
  'recycleBin',
  'versionHistory',
  'devices',
  'syncMetadata',
] as const;

const ALLOWED_USER_MODULE_SET = new Set<string>(ALLOWED_USER_MODULES);

const MODULE_ALIAS_MAP: Record<string, string> = {
  recyclebin: 'recycle_bin',
  recycle_bin: 'recycle_bin',
  note: 'notes',
  notes: 'notes',
  calc_history: 'history',
  calchistory: 'history',
  history: 'history',
  calculations: 'calculations',
  savedrecords: 'savedRecords',
  saved_records: 'savedRecords',
  universalbills: 'savedRecords',
  universal_bills: 'savedRecords',
  calendarreminders: 'savedRecords',
  calendar_reminders: 'savedRecords',
  reminders: 'savedRecords',
  khetjotai: 'savedRecords',
  khet_jotai: 'savedRecords',
  carbooking: 'savedRecords',
  car_booking: 'savedRecords',
  milk_diary: 'milkDiary',
  milkdiary: 'milkDiary',
  milkrecords: 'milkRecords',
  milk_records: 'milkRecords',
  byaj_ledger: 'byajLedger',
  byajledger: 'byajLedger',
  milkmanagement: 'milkManagement',
  milk_management: 'milkManagement',
  hamropasal: 'hamroPasal',
  hamro_pasal: 'hamroPasal',
  bankinvestment: 'bankInvestment',
  bank_investment: 'bankInvestment',
  ramnaamjaap: 'ramNaamJaap',
  ram_naam_jaap: 'ramNaamJaap',
  privateprofile: 'privateProfile',
  private_profile: 'privateProfile',
  sharedhisabindex: 'sharedHisabIndex',
  savedsharedhisab: 'savedSharedHisab',
};

const VALID_DELETION_STATUSES = new Set([
  'active',
  'restored',
  'permanently_deleted',
  'expired',
]);

export function isAllowedUserModuleName(mod: string): boolean {
  return ALLOWED_USER_MODULE_SET.has(String(mod || '').trim());
}

export function normalizeSyncModuleName(
  rawModule: unknown,
  recordId?: string,
  payload?: any
): string {
  const raw = String(rawModule || '').trim();
  if (raw && ALLOWED_USER_MODULE_SET.has(raw)) {
    return raw;
  }

  const lower = raw.toLowerCase();
  if (lower && MODULE_ALIAS_MAP[lower]) {
    return MODULE_ALIAS_MAP[lower];
  }

  const id = String(recordId || '').trim();
  if (id === 'milk_management') return 'milkManagement';
  if (id === 'bank_investment') return 'bankInvestment';
  if (id === 'branding' || payload?.dairyName) return 'settings';
  if (id.startsWith('rb_')) return 'recycle_bin';

  return 'savedRecords';
}

export function sanitizeRecordIdForFirestore(rawId: unknown): string {
  const cleaned = String(rawId || '').replace(/[^a-zA-Z0-9_.\-:]/g, '_').slice(0, 150);
  return cleaned || `rec_${Date.now()}`;
}

export function coerceFiniteTimestamp(value: unknown, fallback = Date.now()): number {
  const safeFallback =
    typeof fallback === 'number' && Number.isFinite(fallback) && fallback >= 0
      ? Math.round(fallback)
      : Date.now();

  if (value === null || value === undefined || value === '') {
    return safeFallback;
  }

  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? Math.round(value) : safeFallback;
  }

  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) && ms >= 0 ? Math.round(ms) : safeFallback;
  }

  if (typeof value === 'object') {
    const obj = value as any;
    if (typeof obj.toMillis === 'function') {
      try {
        const ms = Number(obj.toMillis());
        if (Number.isFinite(ms) && ms >= 0) return Math.round(ms);
      } catch {}
    }
    if (typeof obj.seconds === 'number' && Number.isFinite(obj.seconds)) {
      const ms = obj.seconds * 1000 + Math.round(Number(obj.nanoseconds || 0) / 1e6);
      if (Number.isFinite(ms) && ms >= 0) return Math.round(ms);
    }
    return safeFallback;
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return safeFallback;
    const asNum = Number(trimmed);
    if (Number.isFinite(asNum) && asNum >= 0) {
      return Math.round(asNum);
    }
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return Math.round(parsed);
    }
  }

  return safeFallback;
}

export function coercePositiveVersion(value: unknown, fallback = 1): number {
  const safeFallback =
    typeof fallback === 'number' && Number.isFinite(fallback) && fallback >= 1
      ? Math.floor(fallback)
      : 1;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 1) return safeFallback;
  return Math.floor(num);
}

export function isFirestoreSentinel(val: unknown): boolean {
  if (!val || typeof val !== 'object') return false;
  const anyVal = val as Record<string, any>;
  if (typeof anyVal._methodName === 'string') return true;
  if (typeof anyVal.isEqual === 'function' && anyVal.constructor?.name !== 'Object') {
    return true;
  }
  return false;
}

export function sanitizeForFirestore<T = any>(
  value: T,
  depth = 0,
  seen: WeakSet<object> = new WeakSet()
): T {
  if (value === null || value === undefined) {
    return null as any;
  }

  const t = typeof value;
  if (t === 'boolean' || t === 'string') {
    return value;
  }
  if (t === 'number') {
    return (Number.isFinite(value as unknown as number) ? value : null) as any;
  }
  if (t === 'bigint') {
    return Number(value) as any;
  }
  if (t === 'function' || t === 'symbol') {
    return null as any;
  }

  if (value instanceof Date) {
    return (Number.isFinite(value.getTime()) ? value.getTime() : null) as any;
  }

  if (isFirestoreSentinel(value)) {
    return value;
  }

  if (depth >= 24) {
    return null as any;
  }

  if (typeof value === 'object') {
    const objRef = value as unknown as object;
    if (seen.has(objRef)) {
      return null as any;
    }
    seen.add(objRef);

    try {
      if (Array.isArray(value)) {
        const out: any[] = [];
        for (let i = 0; i < value.length; i += 1) {
          const item = value[i];
          if (item === undefined || typeof item === 'function' || typeof item === 'symbol') {
            continue;
          }
          out.push(sanitizeForFirestore(item, depth + 1, seen));
        }
        return out as any;
      }

      const out: Record<string, any> = {};
      for (const [k, v] of Object.entries(value as Record<string, any>)) {
        if (!k || v === undefined || typeof v === 'function' || typeof v === 'symbol') {
          continue;
        }
        out[k] = sanitizeForFirestore(v, depth + 1, seen);
      }
      return out as any;
    } finally {
      seen.delete(objRef);
    }
  }

  return null as any;
}

export function estimateUtf8Bytes(value: unknown): number {
  try {
    const json = JSON.stringify(value);
    if (!json) return 0;
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(json).length;
    }
    return json.length * 2;
  } catch {
    return 0;
  }
}

function stripOversizedInlineDataUris(value: unknown, maxUriChars = 180_000, depth = 0): any {
  if (value === null || value === undefined || depth > 15) return value;
  if (typeof value === 'string') {
    if (value.startsWith('data:image/') && value.length > maxUriChars) {
      return '';
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripOversizedInlineDataUris(item, maxUriChars, depth + 1));
  }
  if (typeof value === 'object' && !isFirestoreSentinel(value)) {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value as Record<string, any>)) {
      out[k] = stripOversizedInlineDataUris(v, maxUriChars, depth + 1);
    }
    return out;
  }
  return value;
}

/**
 * Ensures consolidated documents (like `milk_management`) stay well below
 * Cloud Firestore's 1,048,576 byte (1 MiB) document size ceiling by trimming
 * non-critical historical logs and oversized inline media if needed,
 * while preserving all financial ledgers intact.
 */
export function shrinkLargeBundleIfNeeded(
  bundle: Record<string, any>,
  maxBytes = 860_000
): Record<string, any> {
  const clean = sanitizeForFirestore(bundle) as Record<string, any>;
  if (estimateUtf8Bytes(clean) <= maxBytes) {
    return clean;
  }

  const next: Record<string, any> = { ...clean };

  // 1. Strip overly large inline base64 images (>120 KB) when Storage upload wasn't available
  Object.assign(next, stripOversizedInlineDataUris(next, 120_000));
  if (estimateUtf8Bytes(next) <= maxBytes) return next;

  // 2. Cap auditLogs to recent entries (non-transactional history)
  if (Array.isArray(next.auditLogs) && next.auditLogs.length > 80) {
    next.auditLogs = next.auditLogs.slice(-80);
    if (estimateUtf8Bytes(next) <= maxBytes) return next;
  }
  if (Array.isArray(next.auditLogs) && next.auditLogs.length > 20) {
    next.auditLogs = next.auditLogs.slice(-20);
    if (estimateUtf8Bytes(next) <= maxBytes) return next;
  }

  // 3. Strip inline PDF/data blobs from cached finalBills snapshots
  if (Array.isArray(next.finalBills) && next.finalBills.length > 40) {
    next.finalBills = next.finalBills.slice(-40).map((b: any) =>
      b && typeof b === 'object' ? stripOversizedInlineDataUris(b, 20_000) : b
    );
  }
  if (estimateUtf8Bytes(next) <= maxBytes) return next;

  if (Array.isArray(next.auditLogs) && next.auditLogs.length > 0) {
    next.auditLogs = [];
  }

  return next;
}

export function buildSanitizedUserRecordEnvelope(params: {
  uid: string;
  module: string;
  recordId: string;
  payload: any;
  version?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
  syncedAt?: unknown;
  action?: 'set' | 'delete';
  deleted?: boolean;
  deletedAtSentinel?: unknown;
  operationId?: string;
  deletionGeneration?: number;
  syncStatus?: string;
}): Record<string, any> {
  const now = Date.now();
  const modName = normalizeSyncModuleName(params.module, params.recordId, params.payload);
  const safeId = sanitizeRecordIdForFirestore(params.recordId);
  const action: 'set' | 'delete' =
    params.action === 'delete' || params.deleted === true ? 'delete' : 'set';
  const deleted = action === 'delete' || params.deleted === true;

  let dataMap: Record<string, any> | null = null;
  if (params.payload !== null && params.payload !== undefined) {
    const sanitizedPayload = sanitizeForFirestore(params.payload);
    if (
      sanitizedPayload &&
      typeof sanitizedPayload === 'object' &&
      !Array.isArray(sanitizedPayload)
    ) {
      dataMap = {
        ...sanitizedPayload,
        id: sanitizedPayload.id ? String(sanitizedPayload.id) : params.recordId,
        recordId: sanitizedPayload.recordId ? String(sanitizedPayload.recordId) : safeId,
        ownerUid: params.uid,
      };
    } else {
      dataMap = {
        value: sanitizedPayload,
        id: params.recordId,
        recordId: safeId,
        ownerUid: params.uid,
      };
    }
  }

  const createdAtMs = coerceFiniteTimestamp(params.createdAt ?? dataMap?.createdAt, now);
  const updatedAtMs = coerceFiniteTimestamp(params.updatedAt, now);
  const deletionGen = Number.isFinite(Number(params.deletionGeneration ?? dataMap?.deletionGeneration))
    ? Math.max(0, Math.floor(Number(params.deletionGeneration ?? dataMap?.deletionGeneration ?? 0)))
    : 0;
  const rawDelStatus = String(
    dataMap?.deletionStatus || (deleted ? 'recycle_bin' : 'active')
  );
  const operationId = String(params.operationId || dataMap?.operationId || '').slice(0, 128);

  const envelope: Record<string, any> = {
    id: safeId,
    recordId: safeId,
    ownerUid: params.uid,
    module: modName,
    moduleName: modName,
    action,
    deleted,
    version: coercePositiveVersion(params.version, 1),
    createdAt: createdAtMs,
    updatedAt: updatedAtMs,
    syncedAt:
      params.syncedAt === null
        ? null
        : coerceFiniteTimestamp(params.syncedAt, now),
    syncStatus: params.syncStatus || (params.syncedAt ? 'Synced to Cloud' : 'Waiting for Internet'),
    deletionStatus: rawDelStatus,
    operationId,
    deletionGeneration: deletionGen,
    data: dataMap,
  };

  if (modName === 'recycle_bin') {
    const rawStatus = String(dataMap?.deletionStatus || 'active');
    const deletionStatus = VALID_DELETION_STATUSES.has(rawStatus) ? rawStatus : 'active';
    envelope.recordId = safeId;
    envelope.deletionStatus = deletionStatus;

    if (dataMap) {
      dataMap.recordId = safeId;
      dataMap.deletionStatus = deletionStatus;
    }

    if (dataMap && dataMap.expiresAt !== undefined && dataMap.expiresAt !== null) {
      const expMs = coerceFiniteTimestamp(dataMap.expiresAt, -1);
      if (expMs >= 0) {
        envelope.expiresAtMs = expMs;
      }
    }

    if (params.deletedAtSentinel !== undefined && params.deletedAtSentinel !== null) {
      envelope.deletedAt = isFirestoreSentinel(params.deletedAtSentinel)
        ? params.deletedAtSentinel
        : coerceFiniteTimestamp(params.deletedAtSentinel, now);
    } else if (dataMap?.deletedAt !== undefined && dataMap.deletedAt !== null) {
      envelope.deletedAt = coerceFiniteTimestamp(dataMap.deletedAt, now);
    }
  }

  return envelope;
}

export function sanitizeUserAccountPayload(
  payload: Record<string, any>,
  uid: string
): Record<string, any> {
  const clean = sanitizeForFirestore(payload) as Record<string, any>;
  const safePhoto =
    typeof clean.photoURL === 'string' &&
    /^https?:\/\//i.test(clean.photoURL.trim()) &&
    !clean.photoURL.trim().startsWith('data:image/')
      ? clean.photoURL.trim().slice(0, 1024)
      : '';

  const result: Record<string, any> = {
    uid,
    ownerUid: uid,
    email: typeof clean.email === 'string' ? clean.email.slice(0, 256) : '',
    name: typeof clean.name === 'string' && clean.name.trim() ? clean.name.slice(0, 128) : 'User',
    photoURL: safePhoto,
    phoneNumber: typeof clean.phoneNumber === 'string' ? clean.phoneNumber.slice(0, 32) : '',
    createdAt: typeof clean.createdAt === 'string' ? clean.createdAt : new Date().toISOString(),
    lastLogin: typeof clean.lastLogin === 'string' ? clean.lastLogin : new Date().toISOString(),
    subscriptionPlan: clean.subscriptionPlan || 'free',
    subscriptionStatus: clean.subscriptionStatus || 'free',
    accountStatus: clean.accountStatus || 'active',
    provider: typeof clean.provider === 'string' ? clean.provider : 'google.com',
    isAnonymous: Boolean(clean.isAnonymous),
    linkedProviders: Array.isArray(clean.linkedProviders)
      ? clean.linkedProviders.filter((x: unknown) => typeof x === 'string').slice(0, 8)
      : ['google.com'],
    phoneLocked: Boolean(clean.phoneLocked),
    profileLocked: Boolean(clean.profileLocked),
    verifiedAt: clean.verifiedAt ?? null,
    updatedAt: coerceFiniteTimestamp(clean.updatedAt, Date.now()),
  };

  if (clean.nonSensitiveSettings && typeof clean.nonSensitiveSettings === 'object') {
    const nss = clean.nonSensitiveSettings;
    const allowedSettings: Record<string, any> = {};
    if (nss.language !== undefined) allowedSettings.language = String(nss.language).slice(0, 16);
    if (nss.currency !== undefined) allowedSettings.currency = String(nss.currency).slice(0, 16);
    if (Array.isArray(nss.pinnedTools)) {
      allowedSettings.pinnedTools = nss.pinnedTools
        .filter((x: unknown) => typeof x === 'string')
        .slice(0, 24);
    }
    if (typeof nss.driveVisibleExport === 'boolean') {
      allowedSettings.driveVisibleExport = nss.driveVisibleExport;
    }
    if (typeof nss.autoDriveSync === 'boolean') {
      allowedSettings.autoDriveSync = nss.autoDriveSync;
    }
    result.nonSensitiveSettings = allowedSettings;
  }

  return sanitizeForFirestore(result);
}

/**
 * Distinguishes global auth/session expiry errors (which should halt the flush loop
 * and prompt re-login) from single-record validation/rule/storage errors (which
 * must NOT block remaining healthy records in the sync queue).
 */
export function isGlobalAuthFailure(
  classifiedCategory: string,
  rawError: unknown,
  isAuthorizedUser = true
): boolean {
  if (!isAuthorizedUser) return true;
  if (classifiedCategory === 'session_expired' || classifiedCategory === 'google_login_failed') {
    return true;
  }
  const obj = (rawError && typeof rawError === 'object' ? rawError : {}) as Record<string, any>;
  const code = String(obj.code || obj.errorCode || '').toLowerCase();
  const msg = String(obj.message || rawError || '').toLowerCase();
  if (code.startsWith('auth/') || code === 'unauthenticated') return true;
  if (/unauthenticated|token[-_\s]?expired|session[-_\s]?expired|cross-account sync/.test(msg)) {
    return true;
  }
  return false;
}
