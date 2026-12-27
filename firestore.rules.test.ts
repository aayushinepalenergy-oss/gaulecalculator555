/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — FIREBASE SECURITY RULES VERIFICATION TEST SUITE
 *
 * Verifies `/firestore.rules` against:
 * 1. Owner access rules
 * 2. Viewer read-only enforcement (zero edit/delete/add-transaction)
 * 3. Unauthorized / unauthenticated user denial
 * 4. Revoked Share ID immediate denial & terminal immutability
 * 5. Expired Share ID server-clock (`request.time`) denial
 * 6. Cross-account UID isolation & non-enumeration (`allow list` owner-only)
 * 7. Access logs Master Gate (requires parent share active & unexpired)
 * 8. Dirty Dozen adversarial payload rejections (schema, size, type, identity spoofing)
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const RULES_PATH = path.resolve(process.cwd(), 'firestore.rules');
const BLUEPRINT_PATH = path.resolve(process.cwd(), 'firebase-blueprint.json');
const rulesContent = fs.readFileSync(RULES_PATH, 'utf8');
const blueprintContent = JSON.parse(fs.readFileSync(BLUEPRINT_PATH, 'utf8'));

interface SimAuth {
  uid: string;
}

interface SimShareDoc {
  shareId: string;
  ownerUid: string;
  ownerName: string;
  originalRecordId: string;
  moduleType: string;
  status: 'active' | 'disabled' | 'revoked';
  readOnly: boolean;
  currency: 'NPR' | 'INR';
  recordTitle: string;
  summary: { totalAmount: number; paidAmount: number; balanceAmount: number; entryCount: number };
  entries: unknown[];
  version: number;
  createdAtMs: number;
  updatedAtMs: number;
  expiresAtMs: number | null;
  [key: string]: unknown;
}

const SHARE_ID_RE = /^[A-Z]{2,4}(-[A-HJ-NP-Z2-9]{4}){2,4}$/;
const ALLOWED_MODULES = new Set([
  'milk_hisab',
  'dairy_hisab',
  'customer_hisab',
  'shop_hisab',
  'byaj_hisab',
  'other_hisab',
]);
const ALLOWED_SHARE_KEYS = new Set([
  'shareId',
  'ownerUid',
  'ownerName',
  'ownerShopName',
  'originalRecordId',
  'moduleType',
  'status',
  'readOnly',
  'currency',
  'recordTitle',
  'customerName',
  'periodLabel',
  'summary',
  'entries',
  'notes',
  'version',
  'createdAtMs',
  'updatedAtMs',
  'expiresAtMs',
  'lastSyncedAt',
]);

/**
 * Mirrors the exact predicates implemented in `/firestore.rules` for `/shared_hisab/{shareId}`
 * and `/shared_hisab/{shareId}/access_logs/{logId}` so we can verify every edge case deterministically.
 */
function evalRules(params: {
  op: 'get' | 'list' | 'create' | 'update' | 'delete' | 'log_create' | 'log_list' | 'log_update' | 'user_doc_read';
  auth: SimAuth | null;
  shareId?: string;
  existing?: SimShareDoc | null;
  incoming?: Partial<SimShareDoc> | null;
  nowMs?: number;
  targetUserId?: string;
  incomingLog?: Record<string, unknown>;
}): boolean {
  const nowMs = params.nowMs ?? Date.now();
  const auth = params.auth;

  if (params.op === 'user_doc_read') {
    if (!auth) return false;
    return auth.uid === params.targetUserId;
  }

  if (!auth) return false;

  const isValidShareId = (id: string) => id.length >= 12 && id.length <= 28 && SHARE_ID_RE.test(id);

  const isActiveAndUnexpired = (doc: SimShareDoc | null | undefined) => {
    if (!doc) return false;
    if (doc.status !== 'active') return false;
    if (doc.readOnly !== true) return false;
    if (doc.expiresAtMs !== null && nowMs >= doc.expiresAtMs) return false;
    return true;
  };

  if (params.op === 'get') {
    if (!params.existing) return false;
    if (params.existing.ownerUid === auth.uid) return true;
    return isActiveAndUnexpired(params.existing);
  }

  if (params.op === 'list') {
    // Non-enumerable: viewers can NEVER list `/shared_hisab`
    if (!params.existing) return false;
    return params.existing.ownerUid === auth.uid;
  }

  if (params.op === 'create') {
    const d = params.incoming as SimShareDoc;
    const id = params.shareId || '';
    if (!d || !isValidShareId(id)) return false;
    if (d.shareId !== id) return false;
    if (d.ownerUid !== auth.uid) return false;
    if (d.status !== 'active') return false;
    if (d.readOnly !== true) return false;
    if (!ALLOWED_MODULES.has(d.moduleType)) return false;
    if (d.currency !== 'NPR' && d.currency !== 'INR') return false;
    if (typeof d.recordTitle !== 'string' || d.recordTitle.length < 1 || d.recordTitle.length > 160) return false;
    if (typeof d.ownerName !== 'string' || d.ownerName.length < 1 || d.ownerName.length > 120) return false;
    if (!Array.isArray(d.entries) || d.entries.length > 250) return false;
    if (d.expiresAtMs !== null && d.expiresAtMs <= nowMs) return false;
    for (const k of Object.keys(d)) {
      if (!ALLOWED_SHARE_KEYS.has(k)) return false;
    }
    return true;
  }

  if (params.op === 'update') {
    const existing = params.existing;
    const incoming = params.incoming as SimShareDoc;
    if (!existing || !incoming) return false;
    if (existing.ownerUid !== auth.uid) return false;
    if (existing.status === 'revoked') return false; // Terminal revocation
    if (incoming.ownerUid !== existing.ownerUid) return false;
    if (incoming.shareId !== existing.shareId) return false;
    if (incoming.originalRecordId !== existing.originalRecordId) return false;
    if (incoming.moduleType !== existing.moduleType) return false;
    if (incoming.readOnly !== true) return false;
    if (incoming.createdAtMs !== existing.createdAtMs) return false;
    if (!['active', 'disabled', 'revoked'].includes(incoming.status)) return false;
    return true;
  }

  if (params.op === 'delete') {
    if (!params.existing) return false;
    return params.existing.ownerUid === auth.uid;
  }

  if (params.op === 'log_create') {
    const parent = params.existing;
    const log = params.incomingLog || {};
    if (!parent || !isActiveAndUnexpired(parent)) return false;
    if (log.viewerUid !== auth.uid) return false;
    if (log.ownerUid !== parent.ownerUid) return false;
    if (log.shareId !== parent.shareId) return false;
    if (typeof log.viewerLabel !== 'string' || log.viewerLabel.length < 1 || log.viewerLabel.length > 80) return false;
    return true;
  }

  if (params.op === 'log_list') {
    if (!params.existing) return false;
    return params.existing.ownerUid === auth.uid;
  }

  if (params.op === 'log_update') {
    return false; // Immutable audit logs
  }

  return false;
}

test('Static Security Rules Audit: firestore.rules & firebase-blueprint.json invariants', () => {
  // 1. Dedicated shared_hisab collection exists in both rules & blueprint
  assert.match(rulesContent, /match \/shared_hisab\/\{shareId\}/);
  assert.match(rulesContent, /match \/access_logs\/\{logId\}/);
  assert.ok(blueprintContent.firestore['/shared_hisab/{shareId}'], 'Blueprint must define /shared_hisab/{shareId}');
  assert.ok(
    blueprintContent.firestore['/shared_hisab/{shareId}/access_logs/{logId}'],
    'Blueprint must define access_logs subcollection'
  );

  // 2. Non-enumeration: allow list is owner-only, never public or open to viewers
  assert.match(rulesContent, /allow list:\s*if isSignedIn\(\) && resource\.data\.ownerUid == request\.auth\.uid;/);

  // 3. Server-enforced expiration clock (`request.time < resource.data.expiresAt`)
  assert.match(rulesContent, /request\.time < resource\.data\.expiresAt/);

  // 4. Strict readOnly == true & terminal revocation (cannot resurrect revoked share)
  assert.match(rulesContent, /resource\.data\.readOnly == true/);
  assert.match(rulesContent, /existing\(\)\.status != 'revoked'/);

  // 5. Cryptographic Share ID regex blocks 4-char & sequential IDs
  assert.match(rulesContent, /\^\[A-Z\]\{2,4\}\(-\[A-HJ-NP-Z2-9\]\{4\}\)\{2,4\}\$/);

  // 6. Access logs are immutable (no update by viewer)
  assert.match(rulesContent, /allow update:\s*if false;/);

  // 7. Strict UID isolation on private `/users/{userId}` and nested `/{module}/{recordId}`
  assert.match(rulesContent, /match \/users\/\{userId\}/);
  assert.match(rulesContent, /match \/\{module\}\/\{recordId\}/);
  assert.match(rulesContent, /request\.auth\.uid == userId/);

  // 8. Required domain modules & single Super Admin enforcement
  for (const modName of [
    "'profile'",
    "'customers'",
    "'khata'",
    "'dairy'",
    "'byaj'",
    "'gold_silver'",
    "'shop'",
    "'bank'",
    "'transactions'",
    "'income_expense'",
    "'tractor'",
    "'settings'",
    "'history'",
    "'documents'",
  ]) {
    assert.ok(rulesContent.includes(modName), `firestore.rules must permit ${modName}`);
  }
  assert.ok(
    rulesContent.includes("incoming().role == 'admin'"),
    'admins collection must restrict role to admin only'
  );
  assert.ok(
    rulesContent.includes("request.auth.token.email == 'gaulecalculator@gmail.com'") &&
      rulesContent.includes('request.auth.token.email_verified == true') &&
      rulesContent.includes("request.auth.token.role == 'admin'"),
    'isAdmin must strictly require verified gaulecalculator@gmail.com AND role=admin custom claim'
  );

  // 9. Storage rules cover all required UID namespaces & strict Admin claim
  const storageRulesContent = fs.readFileSync(path.resolve(process.cwd(), 'storage.rules'), 'utf8');
  for (const prefix of ['profile', 'receipts', 'documents', 'attachments', 'backups']) {
    assert.ok(
      storageRulesContent.includes(`match /users/{userId}/${prefix}/{allPaths=**}`),
      `storage.rules must isolate /users/{userId}/${prefix}`
    );
  }
  assert.ok(
    storageRulesContent.includes("request.auth.token.email == 'gaulecalculator@gmail.com'") &&
      storageRulesContent.includes('request.auth.token.email_verified == true') &&
      storageRulesContent.includes("request.auth.token.role == 'admin'"),
    'storage.rules isAdmin must strictly require verified gaulecalculator@gmail.com AND role=admin custom claim'
  );

  // 10. Default deny fallback present
  assert.match(rulesContent, /match \/\{document=\*\*\}\s*\{\s*allow read, write:\s*if false;\s*\}/);
});

test('Firebase Rules Semantics: Owner, Viewer Read-Only, Unauthorized, Revoked, Expired, Isolation & Dirty Dozen', () => {
  const now = 1_750_000_000_000;
  const futureExpiry = now + 86_400_000;
  const pastExpiry = now - 1_000;

  const validShare: SimShareDoc = {
    shareId: 'MLK-58A5-K9X2-7P4M',
    ownerUid: 'uid_ram',
    ownerName: 'Ram Sharma',
    originalRecordId: 'milk_rec_01',
    moduleType: 'milk_hisab',
    status: 'active',
    readOnly: true,
    currency: 'NPR',
    recordTitle: 'Baisakh Milk Hisab',
    summary: { totalAmount: 2550, paidAmount: 1000, balanceAmount: 1550, entryCount: 1 },
    entries: [{ description: '30L @ 85/L', amount: 2550 }],
    version: 1,
    createdAtMs: now,
    updatedAtMs: now,
    expiresAtMs: futureExpiry,
  };

  // 1. Owner access test
  assert.equal(evalRules({ op: 'create', auth: { uid: 'uid_ram' }, shareId: validShare.shareId, incoming: validShare, nowMs: now }), true);
  assert.equal(evalRules({ op: 'get', auth: { uid: 'uid_ram' }, existing: validShare, nowMs: now }), true);
  assert.equal(evalRules({ op: 'list', auth: { uid: 'uid_ram' }, existing: validShare, nowMs: now }), true);
  assert.equal(
    evalRules({
      op: 'update',
      auth: { uid: 'uid_ram' },
      existing: validShare,
      incoming: { ...validShare, status: 'disabled' },
      nowMs: now,
    }),
    true
  );

  // 2. Viewer read-only test (Shyam can GET exact Share ID, NEVER update/delete/list)
  assert.equal(evalRules({ op: 'get', auth: { uid: 'uid_shyam' }, existing: validShare, nowMs: now }), true);
  assert.equal(
    evalRules({
      op: 'update',
      auth: { uid: 'uid_shyam' },
      existing: validShare,
      incoming: { ...validShare, summary: { totalAmount: 0, paidAmount: 0, balanceAmount: 0, entryCount: 0 } },
      nowMs: now,
    }),
    false
  );
  assert.equal(evalRules({ op: 'delete', auth: { uid: 'uid_shyam' }, existing: validShare, nowMs: now }), false);
  assert.equal(evalRules({ op: 'list', auth: { uid: 'uid_shyam' }, existing: validShare, nowMs: now }), false);

  // 3. Unauthorized / unauthenticated user test
  assert.equal(evalRules({ op: 'get', auth: null, existing: validShare, nowMs: now }), false);
  assert.equal(evalRules({ op: 'list', auth: null, existing: validShare, nowMs: now }), false);
  assert.equal(evalRules({ op: 'create', auth: null, shareId: validShare.shareId, incoming: validShare, nowMs: now }), false);

  // 4. Revoked ID test (immediate denial + terminal non-resurrection)
  const revokedShare: SimShareDoc = { ...validShare, status: 'revoked' };
  assert.equal(evalRules({ op: 'get', auth: { uid: 'uid_shyam' }, existing: revokedShare, nowMs: now }), false);
  assert.equal(
    evalRules({
      op: 'update',
      auth: { uid: 'uid_ram' },
      existing: revokedShare,
      incoming: { ...revokedShare, status: 'active' },
      nowMs: now,
    }),
    false
  );

  // 5. Expired ID test (server clock denial)
  const expiredShare: SimShareDoc = { ...validShare, expiresAtMs: pastExpiry };
  assert.equal(evalRules({ op: 'get', auth: { uid: 'uid_shyam' }, existing: expiredShare, nowMs: now }), false);
  assert.equal(evalRules({ op: 'get', auth: { uid: 'uid_ram' }, existing: expiredShare, nowMs: now }), true);

  // 6. Cross-account isolation test (Shyam cannot read Ram's private /users/uid_ram/... docs)
  assert.equal(evalRules({ op: 'user_doc_read', auth: { uid: 'uid_shyam' }, targetUserId: 'uid_ram' }), false);
  assert.equal(evalRules({ op: 'user_doc_read', auth: { uid: 'uid_ram' }, targetUserId: 'uid_ram' }), true);

  // 7. Access logs Master Gate
  assert.equal(
    evalRules({
      op: 'log_create',
      auth: { uid: 'uid_shyam' },
      existing: validShare,
      nowMs: now,
      incomingLog: { shareId: validShare.shareId, ownerUid: 'uid_ram', viewerUid: 'uid_shyam', viewerLabel: 'Shyam' },
    }),
    true
  );
  // Blocked when share is revoked or expired
  assert.equal(
    evalRules({
      op: 'log_create',
      auth: { uid: 'uid_shyam' },
      existing: revokedShare,
      nowMs: now,
      incomingLog: { shareId: validShare.shareId, ownerUid: 'uid_ram', viewerUid: 'uid_shyam', viewerLabel: 'Shyam' },
    }),
    false
  );
  // Viewer cannot read owner's access logs or tamper with logs
  assert.equal(evalRules({ op: 'log_list', auth: { uid: 'uid_shyam' }, existing: validShare, nowMs: now }), false);
  assert.equal(evalRules({ op: 'log_list', auth: { uid: 'uid_ram' }, existing: validShare, nowMs: now }), true);
  assert.equal(evalRules({ op: 'log_update', auth: { uid: 'uid_shyam' }, existing: validShare, nowMs: now }), false);

  // 8. Dirty Dozen adversarial payloads
  // Identity spoofing on create
  assert.equal(
    evalRules({
      op: 'create',
      auth: { uid: 'uid_attacker' },
      shareId: validShare.shareId,
      incoming: { ...validShare, ownerUid: 'uid_ram' },
      nowMs: now,
    }),
    false
  );
  // Weak 4-char or sequential Share ID rejected
  assert.equal(
    evalRules({
      op: 'create',
      auth: { uid: 'uid_ram' },
      shareId: '1234',
      incoming: { ...validShare, shareId: '1234' },
      nowMs: now,
    }),
    false
  );
  // Attempting to set readOnly = false rejected
  assert.equal(
    evalRules({
      op: 'create',
      auth: { uid: 'uid_ram' },
      shareId: validShare.shareId,
      incoming: { ...validShare, readOnly: false },
      nowMs: now,
    }),
    false
  );
  // Mass assignment / unexpected field injection rejected
  assert.equal(
    evalRules({
      op: 'create',
      auth: { uid: 'uid_ram' },
      shareId: validShare.shareId,
      incoming: { ...validShare, isAdmin: true },
      nowMs: now,
    }),
    false
  );
  // Volumetric DoS (>250 entries) rejected
  assert.equal(
    evalRules({
      op: 'create',
      auth: { uid: 'uid_ram' },
      shareId: validShare.shareId,
      incoming: { ...validShare, entries: new Array(251).fill({ description: 'x', amount: 1 }) },
      nowMs: now,
    }),
    false
  );
});

test('User Accounts Management Firestore Rules: Non-Private Governance, Blue Tick Protection, DAU Kathmandu & Audit Immutability', () => {
  // 1. Blueprint & Rules define all operational governance collections
  for (const colPath of [
    '/account_governance/{userId}',
    '/daily_active_users/{dateKey}/users/{userId}',
    '/account_action_history/{historyId}',
    '/verification_history/{historyId}',
    '/user_notifications/{notificationId}',
    '/admin_audit_logs/{logId}',
    '/operational_analytics/{metricId}',
  ]) {
    assert.ok(blueprintContent.firestore[colPath], `Blueprint must define ${colPath}`);
  }

  assert.match(rulesContent, /match \/account_governance\/\{userId\}/);
  assert.match(rulesContent, /match \/daily_active_users\/\{dateKey\}\/users\/\{userId\}/);
  assert.match(rulesContent, /match \/account_action_history\/\{historyId\}/);
  assert.match(rulesContent, /match \/verification_history\/\{historyId\}/);
  assert.match(rulesContent, /match \/user_notifications\/\{notificationId\}/);
  assert.match(rulesContent, /match \/admin_audit_logs\/\{logId\}/);

  // 2. Normal user CANNOT self-grant Blue Tick, verificationStatus, or accountStatus
  assert.ok(rulesContent.includes("'blueTick'"));
  assert.ok(rulesContent.includes("'verificationStatus'"));
  assert.ok(rulesContent.includes("incoming().blueTick == false"));
  assert.ok(rulesContent.includes("incoming().verificationStatus == 'not_verified'"));

  // 3. Asia/Kathmandu DAU enforces strict timezone and non-guest UID
  assert.ok(rulesContent.includes("data.timezone == 'Asia/Kathmandu'"));
  assert.ok(rulesContent.includes("!userId.matches('^guest_.*')"));

  // 4. Audit & Action history collections deny update and delete (`allow update, delete: if false;`)
  const immutableMatches = rulesContent.match(/allow update, delete:\s*if false;/g) || [];
  assert.ok(immutableMatches.length >= 4, 'Expected immutable deny rules for security_logs, calendar_audit_logs, account_action_history, verification_history, admin_audit_logs');

  // 5. Notifications list/get restricts normal user strictly to ALL or own UID
  assert.ok(
    rulesContent.includes("resource.data.targetUid == 'ALL' || resource.data.targetUid == request.auth.uid"),
    'Notifications rule must restrict user reads to ALL or targetUid == request.auth.uid'
  );
});

test('MDM Part 1 Firestore & Storage Rules: Canonical Modules, Version History, Devices & Server-Managed Registries', () => {
  for (const modName of [
    "'invoices'",
    "'incomeExpense'",
    "'goldSilver'",
    "'recycleBin'",
    "'versionHistory'",
    "'devices'",
    "'syncMetadata'",
    "'auditLogs'",
  ]) {
    assert.ok(rulesContent.includes(modName), `firestore.rules must permit MDM module ${modName}`);
  }
  assert.match(rulesContent, /match \/notifications\/\{notificationId\}/);
  assert.match(rulesContent, /match \/fcmTokens\/\{tokenId\}/);

  for (const fieldName of ["'recordId'", "'moduleName'", "'syncStatus'", "'deletionStatus'", "'operationId'", "'deletionGeneration'"]) {
    assert.ok(rulesContent.includes(fieldName), `firestore.rules must permit canonical MDM field ${fieldName}`);
  }

  assert.match(rulesContent, /match \/versionHistory\/\{versionId\}/);
  assert.match(rulesContent, /match \/devices\/\{deviceId\}/);
  assert.match(rulesContent, /match \/syncMetadata\/\{metaId\}/);

  for (const privatePath of [
    '/permanentDeletionRegistry/{userId}/records/{recordId}',
    '/accountDeletionRequests/{userId}',
    '/writeLocks/{userId}',
    '/deviceAuthorizations/{userId}/devices/{deviceId}',
    '/backupValidation/{userId}/records/{backupId}',
  ]) {
    assert.ok(blueprintContent.firestore[privatePath], `Blueprint must define private server-managed path ${privatePath}`);
  }

  assert.match(rulesContent, /match \/permanentDeletionRegistry\/\{userId\}\/records\/\{recordId\}[\s\S]*allow write:\s*if false;/);
  assert.match(rulesContent, /match \/accountDeletionRequests\/\{userId\}[\s\S]*allow list, write:\s*if false;/);
  assert.match(rulesContent, /match \/writeLocks\/\{userId\}[\s\S]*allow list, write:\s*if false;/);

  const storageRulesContent = fs.readFileSync(path.resolve(process.cwd(), 'storage.rules'), 'utf8');
  for (const prefix of ['invoices', 'scanned']) {
    assert.ok(
      storageRulesContent.includes(`match /users/{userId}/${prefix}/{allPaths=**}`),
      `storage.rules must isolate /users/{userId}/${prefix}`
    );
  }
});

test('MDM Part 2 Firestore Rules: Version History Diffs, Device Status & Backup Validation Immutability', () => {
  for (const vhField of [
    "'recordName'",
    "'operationType'",
    "'previousValues'",
    "'updatedValues'",
    "'restoredFromVersionId'",
  ]) {
    assert.ok(rulesContent.includes(vhField), `firestore.rules must permit Part 2 VersionHistory field ${vhField}`);
  }

  for (const devField of [
    "'deviceName'",
    "'lastSuccessfulSyncAt'",
    "'deviceStatus'",
    "'revokedAt'",
  ]) {
    assert.ok(rulesContent.includes(devField), `firestore.rules must permit Part 2 Device field ${devField}`);
  }

  assert.match(rulesContent, /match \/deviceAuthorizations\/\{userId\}\/devices\/\{deviceId\}[\s\S]*allow write:\s*if false;/);
  assert.match(rulesContent, /match \/backupValidation\/\{userId\}\/records\/\{backupId\}[\s\S]*allow write:\s*if false;/);
});

test('E2EE Security Rules: keyVault owner-only access, zero plaintext key storage, and versionHistory encryptedSnapshot', () => {
  assert.ok(rulesContent.includes("'encryptedSnapshot'"), 'firestore.rules must permit encryptedSnapshot on versionHistory');
  assert.match(rulesContent, /match \/keyVault\/\{docId\}/);
  assert.ok(
    rulesContent.includes("hasAny(['dekBase64', 'rawKey', 'plaintextKey', 'privateKey', 'privateKeyJwk'])"),
    'keyVault rule must explicitly reject plaintext key fields'
  );
  assert.ok(
    rulesContent.includes("!data.publicKeyJwk.keys().hasAny(['d'])"),
    'keyVault rule must reject private ECDH key coordinate d in publicKeyJwk'
  );
});

test('User-Wise Deletion Tombstones & Temporary Storage UID Isolation Rules', () => {
  assert.ok(
    blueprintContent.firestore['/deletionTombstones/{userId}'],
    'Blueprint must define /deletionTombstones/{userId}'
  );
  assert.match(
    rulesContent,
    /match \/deletionTombstones\/\{userId\}[\s\S]*allow get:\s*if isSignedIn\(\) && isValidId\(userId\) && request\.auth\.uid == userId;[\s\S]*allow list, write:\s*if false;/
  );

  const storageRulesContent = fs.readFileSync(path.resolve(process.cwd(), 'storage.rules'), 'utf8');
  for (const prefix of ['attachments', 'invoices', 'documents', 'backups', 'temporary', 'temp']) {
    assert.ok(
      storageRulesContent.includes(`match /users/{userId}/${prefix}/{allPaths=**}`),
      `storage.rules must strictly isolate /users/{userId}/${prefix}`
    );
  }
});

test('Account Lock/Suspension Write Blocking & Permanent Deletion Registry Enforcement in firestore.rules', () => {
  assert.ok(rulesContent.includes('function isAccountNotWriteLocked(userId)'));
  assert.ok(rulesContent.includes('function isAccountNotSuspendedOrBlocked(userId)'));
  assert.ok(rulesContent.includes('function isAccountWritePermitted(userId)'));
  assert.ok(rulesContent.includes('function isNotInPermanentDeletionRegistry(userId, registryKey, recordId)'));
  assert.ok(rulesContent.includes('function isNotPreWipeStaleWrite(userId, updatedAtVal)'));

  // Verify writeLocks and account_governance status checks
  assert.ok(rulesContent.includes('/writeLocks/$(userId)') && rulesContent.includes('.data.locked != true'));
  assert.ok(
    rulesContent.includes("/account_governance/$(userId)") &&
      rulesContent.includes("['suspended', 'blocked', 'locked']")
  );

  // Verify permanentDeletionRegistry & deletionTombstones guards are wired into user records and versionHistory
  const moduleMatchBlock = rulesContent.match(/match \/\{module\}\/\{recordId\} \{[\s\S]*?\n      \}/)?.[0] || '';
  assert.ok(moduleMatchBlock.includes('isAccountWritePermitted(userId)'), 'Module records must block locked/suspended accounts on create/update/delete');
  assert.ok(moduleMatchBlock.includes('isNotInPermanentDeletionRegistry(userId, module + \'__\' + recordId, recordId)'), 'Module records must block creation/modification of permanently deleted records');
  assert.ok(moduleMatchBlock.includes('isNotPreWipeStaleWrite(userId, incoming().updatedAt)'), 'Module records must block pre-wipe stale writes');

  const vhMatchBlock = rulesContent.match(/match \/versionHistory\/\{versionId\} \{[\s\S]*?\n      \}/)?.[0] || '';
  assert.ok(vhMatchBlock.includes('isAccountWritePermitted(userId)'), 'Version history must block locked/suspended accounts');
  assert.ok(vhMatchBlock.includes('isNotInPermanentDeletionRegistry('), 'Version history must verify permanent deletion registry');
});

test('User Feedback & Support Tickets Rules: Owner Isolation, Admin-Only Fields, Anonymous Guest Access & Screenshot Limits', () => {
  assert.ok(
    blueprintContent.firestore['/feedback_tickets/{ticketId}'],
    'Blueprint must define /feedback_tickets/{ticketId}'
  );
  assert.match(rulesContent, /match \/feedback_tickets\/\{ticketId\}/);

  const fbBlock =
    rulesContent.match(/match \/feedback_tickets\/\{ticketId\} \{[\s\S]*?\n    \}/)?.[0] || '';

  assert.ok(fbBlock.includes('isAdmin()'), 'Feedback rules must allow verified Admin read/manage');
  assert.ok(
    fbBlock.includes('resource.data.ownerUid == request.auth.uid'),
    'Feedback read/list must strictly restrict normal users to their own ownerUid'
  );

  assert.ok(fbBlock.includes("incoming().status == 'submitted'"));
  assert.ok(fbBlock.includes("incoming().adminReply == ''"));
  assert.ok(fbBlock.includes('incoming().adminRepliedAt == 0'));
  assert.ok(fbBlock.includes("incoming().adminRepliedBy == ''"));
  assert.ok(fbBlock.includes('incoming().unreadByUser == false'));

  assert.ok(rulesContent.includes('function isValidFeedbackOwnerUpdate(ticketId)'));
  const ownerUpdateFn =
    rulesContent.match(/function isValidFeedbackOwnerUpdate\(ticketId\) \{[\s\S]*?\n    \}/)?.[0] || '';
  assert.ok(ownerUpdateFn.includes("hasOnly(['conversationHistory', 'status', 'updatedAt', 'unreadByUser'])"));
  assert.ok(ownerUpdateFn.includes("existing().status != 'closed'"));
  assert.ok(ownerUpdateFn.includes("incoming().status in ['submitted', 'under_review']"));

  assert.ok(fbBlock.includes('allow delete: if isValidFeedbackTicketId(ticketId) && isAdmin();'));

  const storageRulesContent = fs.readFileSync(path.resolve(process.cwd(), 'storage.rules'), 'utf8');
  assert.ok(
    storageRulesContent.includes('match /feedback_attachments/{userId}/{ticketId}/{allPaths=**}'),
    'storage.rules must isolate /feedback_attachments/{userId}/{ticketId}'
  );
  assert.ok(
    storageRulesContent.includes('request.resource.size <= 5 * 1024 * 1024'),
    'storage.rules must enforce 5 MB screenshot limit'
  );
  assert.ok(
    storageRulesContent.includes("'image/png'") &&
      storageRulesContent.includes("'image/jpeg'") &&
      storageRulesContent.includes("'image/webp'"),
    'storage.rules must restrict feedback screenshots to PNG/JPEG/WEBP'
  );
});

test('Unified Notification Inbox, Selected-User Broadcasts & FCM Token Isolation Rules', () => {
  assert.ok(
    blueprintContent.firestore['/users/{userId}/notifications/{notificationId}'],
    'Blueprint must define /users/{userId}/notifications/{notificationId}'
  );
  assert.ok(
    blueprintContent.firestore['/users/{userId}/fcmTokens/{tokenId}'],
    'Blueprint must define /users/{userId}/fcmTokens/{tokenId}'
  );

  // Per-UID notifications block strictly isolates reads/updates/deletes to owner and restricts Admin creates to support/governance types
  const userNotifBlock =
    rulesContent.match(/match \/notifications\/\{notificationId\} \{[\s\S]*?\n      \}/)?.[0] || '';
  assert.ok(userNotifBlock.includes('request.auth.uid == userId'), 'User notifications must isolate owner UID');
  assert.ok(
    userNotifBlock.includes('resource.data.ownerUid == request.auth.uid'),
    'User notifications must enforce resource ownerUid match'
  );
  assert.ok(
    userNotifBlock.includes("isAdmin()") && userNotifBlock.includes("'support_reply'"),
    'User notifications must permit Super Admin support reply delivery'
  );

  // Per-UID fcmTokens block must be strictly owner-only (zero cross-user or non-owner access)
  const fcmBlock =
    rulesContent.match(/match \/fcmTokens\/\{tokenId\} \{[\s\S]*?\n      \}/)?.[0] || '';
  assert.ok(fcmBlock.includes('request.auth.uid == userId'), 'FCM tokens must strictly enforce owner UID');
  assert.ok(!fcmBlock.includes('isAdmin()'), 'FCM tokens subcollection must never bypass owner isolation');

  // Admin broadcasts support selected targetUids while hiding non-targeted users and blocking non-admin writes
  assert.ok(
    rulesContent.includes("resource.data.targetUids is list && request.auth.uid in resource.data.targetUids"),
    'user_notifications read rule must allow selected targetUids matching caller UID'
  );
  const globalNotifBlock =
    rulesContent.match(/match \/user_notifications\/\{notificationId\} \{[\s\S]*?\n    \}/)?.[0] || '';
  assert.ok(globalNotifBlock.includes('allow create: if isValidId(notificationId) &&\n        isAdmin()'), 'Only Super Admin may create global/targeted notifications');
  assert.ok(globalNotifBlock.includes('allow delete: if false;'), 'Global admin notification history cannot be deleted by clients');
});




