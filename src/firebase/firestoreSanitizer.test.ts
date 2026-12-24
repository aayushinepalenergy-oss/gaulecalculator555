import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOWED_USER_MODULES,
  buildSanitizedUserRecordEnvelope,
  coerceFiniteTimestamp,
  coercePositiveVersion,
  estimateUtf8Bytes,
  isGlobalAuthFailure,
  normalizeSyncModuleName,
  sanitizeForFirestore,
  sanitizeUserAccountPayload,
  shrinkLargeBundleIfNeeded,
} from './firestoreSanitizer';

class MockLocalStorage {
  private map = new Map<string, string>();
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, String(v));
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
  clear(): void {
    this.map.clear();
  }
  get length(): number {
    return this.map.size;
  }
  key(i: number): string | null {
    return Array.from(this.map.keys())[i] ?? null;
  }
}

const memLs = new MockLocalStorage();
(globalThis as any).localStorage = memLs;
(globalThis as any).sessionStorage = new MockLocalStorage();
(globalThis as any).CustomEvent = class {
  type: string;
  detail: any;
  constructor(type: string, init?: { detail?: any }) {
    this.type = type;
    this.detail = init?.detail;
  }
};
(globalThis as any).window = {
  location: { hostname: 'localhost', origin: 'http://localhost:3000' },
  localStorage: memLs,
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
};
(globalThis as any).document = {
  visibilityState: 'visible',
  addEventListener: () => {},
  removeEventListener: () => {},
};
Object.defineProperty(globalThis, 'navigator', {
  value: { onLine: true, userAgent: 'node-test' },
  writable: true,
  configurable: true,
});

const { offlineRoomDb, makeRoomLocalKey } = await import('../utils/offlineRoomDb');
const { syncEngine } = await import('./syncEngine');
const { authManager } = await import('../utils/authManager');
const { resolveRecordAttachmentsForCloud } = await import('./storageUploader');

test('sanitizeForFirestore recursively removes undefined, NaN, Infinity, and preserves serverTimestamp sentinels', () => {
  const sentinel = { _methodName: 'serverTimestamp', isEqual: () => false };
  const input = {
    title: 'Milk Entry',
    undefinedField: undefined,
    badNum: Number.NaN,
    infNum: Infinity,
    nested: {
      cascadeChildren: undefined,
      amount: 450,
      arr: [1, undefined, Number.NaN, { x: undefined, ok: true }],
    },
    deletedAt: sentinel,
    fn: () => {},
  };

  const out = sanitizeForFirestore(input);
  assert.equal('undefinedField' in out, false);
  assert.equal('fn' in out, false);
  assert.equal(out.badNum, null);
  assert.equal(out.infNum, null);
  assert.equal('cascadeChildren' in out.nested, false);
  assert.deepEqual(out.nested.arr, [1, null, { ok: true }]);
  assert.equal(out.deletedAt, sentinel);
});

test('coerceFiniteTimestamp parses numbers, numeric strings, ISO dates, Firestore timestamps, and avoids NaN', () => {
  assert.equal(coerceFiniteTimestamp(1700000000123, 5), 1700000000123);
  assert.equal(coerceFiniteTimestamp('1700000000456', 5), 1700000000456);
  const isoMs = Date.parse('2026-11-27T10:15:30.000Z');
  assert.equal(coerceFiniteTimestamp('2026-11-27T10:15:30.000Z', 5), isoMs);
  assert.equal(coerceFiniteTimestamp({ seconds: 1700, nanoseconds: 500_000_000 }, 5), 1700500);
  assert.equal(coerceFiniteTimestamp({ toMillis: () => 999888 }, 5), 999888);
  assert.equal(coerceFiniteTimestamp(Number.NaN, 1234), 1234);
  assert.equal(coerceFiniteTimestamp(-100, 1234), 1234);
  assert.equal(coerceFiniteTimestamp('not-a-date', 1234), 1234);
});

test('normalizeSyncModuleName maps legacy aliases strictly into firestore.rules allowlist', () => {
  const allowSet = new Set<string>(ALLOWED_USER_MODULES);
  assert.equal(normalizeSyncModuleName('universalBills', 'bill_1'), 'savedRecords');
  assert.equal(normalizeSyncModuleName('calendarReminders', 'rem_1'), 'savedRecords');
  assert.equal(normalizeSyncModuleName('milk_diary', 'md_1'), 'milkDiary');
  assert.equal(normalizeSyncModuleName('recycleBin', 'rb_1'), 'recycleBin');
  assert.equal(normalizeSyncModuleName('recycle_bin', 'rb_1'), 'recycle_bin');
  assert.equal(normalizeSyncModuleName('unknown_custom_mod', 'milk_management'), 'milkManagement');
  assert.ok(allowSet.has(normalizeSyncModuleName('anything_else', 'x_1')));
});

test('buildSanitizedUserRecordEnvelope produces 100% firestore.rules compliant envelopes', () => {
  const env = buildSanitizedUserRecordEnvelope({
    uid: 'uid_abc',
    module: 'recycle_bin',
    recordId: 'rb_note_1',
    payload: {
      recordId: 'rb_note_1',
      originalCollection: 'notes',
      originalDocumentId: 'note_1',
      deletionStatus: 'active',
      cascadeChildren: undefined,
      expiresAt: '2026-12-30T00:00:00.000Z',
      originalData: {
        title: 'Test',
        note: undefined,
      },
    },
    version: 0,
    updatedAt: '2026-11-27T00:00:00.000Z',
    syncedAt: Number.NaN,
  });

  assert.equal(env.id, 'rb_note_1');
  assert.equal(env.recordId, 'rb_note_1');
  assert.equal(env.ownerUid, 'uid_abc');
  assert.equal(env.module, 'recycle_bin');
  assert.equal(env.version, 1);
  assert.equal(Number.isFinite(env.updatedAt) && env.updatedAt > 0, true);
  assert.equal(Number.isFinite(env.syncedAt) && env.syncedAt > 0, true);
  assert.equal(Number.isFinite(env.expiresAtMs) && env.expiresAtMs > 0, true);
  assert.equal('cascadeChildren' in env.data, false);
  assert.equal('note' in env.data.originalData, false);

  // Non-object primitive payload gets safely wrapped into a map so firestore.rules `data is map` passes
  const primEnv = buildSanitizedUserRecordEnvelope({
    uid: 'uid_abc',
    module: 'notes',
    recordId: 'n_prim',
    payload: 'hello world',
  });
  assert.equal(typeof primEnv.data, 'object');
  assert.equal(primEnv.data.value, 'hello world');
});

test('shrinkLargeBundleIfNeeded keeps consolidated docs safely under 1 MiB limit', () => {
  const bigStr = 'x'.repeat(30_000);
  const bigBundle = {
    ownerUid: 'uid_milk',
    customers: [{ id: 'c1', name: 'Ram' }],
    auditLogs: Array.from({ length: 60 }, (_, i) => ({ id: `log_${i}`, detail: bigStr })),
  };
  assert.ok(estimateUtf8Bytes(bigBundle) > 1_000_000);
  const shrunk = shrinkLargeBundleIfNeeded(bigBundle, 860_000);
  assert.ok(estimateUtf8Bytes(shrunk) <= 860_000);
  assert.equal(shrunk.customers.length, 1);
});

test('sanitizeUserAccountPayload strips data:image/ URLs and clamps field lengths', () => {
  const safe = sanitizeUserAccountPayload(
    {
      uid: 'uid_1',
      email: 'user@example.com',
      name: 'R'.repeat(300),
      photoURL: 'data:image/png;base64,AAAA',
      extraGarbage: 'should_not_exist',
      nonSensitiveSettings: {
        language: 'ne',
        unknownSetting: true,
      },
    },
    'uid_1'
  );
  assert.equal(safe.photoURL, '');
  assert.equal(safe.name.length, 128);
  assert.equal('extraGarbage' in safe, false);
  assert.equal('unknownSetting' in safe.nonSensitiveSettings, false);
});

test('resolveRecordAttachmentsForCloud traverses nested objects and omits dataUri: undefined', async () => {
  const uploadedFields: string[] = [];
  (globalThis as any).__GHAULE_TEST_STORAGE_UPLOADER__ = async (
    uid: string,
    mod: string,
    recordId: string,
    fieldName: string
  ) => {
    uploadedFields.push(fieldName);
    return `https://firebasestorage.googleapis.com/v0/b/test/o/users%2F${uid}%2F${mod}%2F${recordId}%2F${fieldName}`;
  };

  const resolved = await resolveRecordAttachmentsForCloud('uid_1', 'savedRecords', 'bill_1', {
    id: 'bill_1',
    branding: {
      dairyName: 'Dairy',
      logoUrl: 'data:image/png;base64,LOGO',
      qrCodeDataUrl: 'data:image/png;base64,QR',
    },
    attachments: [{ name: 'pic.png', dataUri: 'data:image/png;base64,ATT' }],
    optionalField: undefined,
  });

  assert.ok(uploadedFields.includes('logoUrl'));
  assert.ok(uploadedFields.includes('qrCodeDataUrl'));
  assert.ok(uploadedFields.includes('attachment_0'));
  assert.ok(resolved.branding.logoUrl.startsWith('https://'));
  assert.ok(resolved.branding.qrCodeDataUrl.startsWith('https://'));
  assert.ok(resolved.attachments[0].url.startsWith('https://'));
  assert.equal('dataUri' in resolved.attachments[0], false);
  assert.equal('optionalField' in resolved, false);

  delete (globalThis as any).__GHAULE_TEST_STORAGE_UPLOADER__;
});

test('offlineRoomDb self-heals legacy malformed records & flushPendingQueue isolates per-record failures without stalling queue', async () => {
  const UID = 'uid_heal_1';
  memLs.clear();
  offlineRoomDb.clearUidMemoryCache();

  // Seed legacy malformed localStorage records directly
  const legacyKeyBad = makeRoomLocalKey(UID, 'notes', 'bad_rec');
  const legacyKeyProfile = makeRoomLocalKey(UID, 'profile', 'profile_1');
  const legacyKeyGood = makeRoomLocalKey(UID, 'notes', 'good_rec');

  memLs.setItem(
    `ghaule_room_records_v1_${UID}`,
    JSON.stringify([
      {
        localKey: legacyKeyProfile,
        ownerUid: UID,
        module: 'profile',
        recordId: 'profile_1',
        action: 'set',
        payload: { name: 'Should Be Dropped' },
        syncState: 'FAILED',
        updatedAt: Date.now(),
      },
      {
        localKey: legacyKeyBad,
        ownerUid: UID,
        module: 'universalBills',
        recordId: 'bad_rec',
        action: 'set',
        payload: { id: 'bad_rec', title: 'Bad ISO Ts', cascadeChildren: undefined },
        syncState: 'FAILED',
        version: 0,
        updatedAt: '2026-11-27T01:02:03.000Z',
        lastError: 'Old failure',
      },
      {
        localKey: legacyKeyGood,
        ownerUid: UID,
        module: 'notes',
        recordId: 'good_rec',
        action: 'set',
        payload: { id: 'good_rec', title: 'Healthy Note', optional: undefined },
        syncState: 'SYNCING',
        version: 1,
        updatedAt: Date.now(),
      },
    ])
  );

  (globalThis as any).__GHAULE_TEST_AUTH_UID__ = UID;
  (authManager as any).setActiveAccount({
    uid: UID,
    name: 'Test User',
    email: 'test@example.com',
    provider: 'google.com',
    isGuest: false,
    createdAt: new Date().toISOString(),
    lastLogin: new Date().toISOString(),
    accountStatus: 'active',
  });

  const written: Array<{ module: string; id: string; envelope: any }> = [];
  syncEngine.setFirestoreTransportForTesting({
    writeRecord: async (_uid, moduleName, recordId, envelope) => {
      // Simulate permission-denied on ONLY bad_rec to verify queue isolation (good_rec must still sync!)
      if (recordId === 'bad_rec') {
        throw Object.assign(new Error('Simulated rule rejection on bad_rec'), {
          code: 'permission-denied',
        });
      }
      written.push({ module: moduleName, id: recordId, envelope });
    },
    listModuleRecords: async () => [],
  });

  assert.equal(isGlobalAuthFailure('permission_denied', { code: 'permission-denied' }, true), false);
  assert.equal(isGlobalAuthFailure('session_expired', { code: 'auth/user-token-expired' }, true), true);

  await syncEngine.flushPendingQueue(UID);

  // 'profile' entry was cleaned up, 'good_rec' synced cleanly despite 'bad_rec' throwing permission-denied!
  const remaining = offlineRoomDb.getRecordsForUid(UID);
  assert.equal(remaining.some((r) => r.module === 'profile'), false);

  const repairedBad = remaining.find((r) => r.recordId === 'bad_rec');
  assert.ok(repairedBad);
  assert.equal(repairedBad?.module, 'savedRecords');
  assert.equal(Number.isFinite(repairedBad?.updatedAt), true);
  assert.equal('cascadeChildren' in (repairedBad?.payload || {}), false);

  const syncedGood = remaining.find((r) => r.recordId === 'good_rec');
  assert.equal(syncedGood?.syncState, 'SYNCED');
  assert.equal(written.length, 1);
  assert.equal(written[0].id, 'good_rec');

  syncEngine.setFirestoreTransportForTesting(null);
  syncEngine.stopLiveMultiDeviceSync();
  delete (globalThis as any).__GHAULE_TEST_AUTH_UID__;
});

test('coercePositiveVersion enforces integer >= 1', () => {
  assert.equal(coercePositiveVersion(undefined, 1), 1);
  assert.equal(coercePositiveVersion(0, 1), 1);
  assert.equal(coercePositiveVersion(-3, 1), 1);
  assert.equal(coercePositiveVersion(Number.NaN, 1), 1);
  assert.equal(coercePositiveVersion(4.8, 1), 4);
});

test.after(() => {
  syncEngine.stopLiveMultiDeviceSync();
  setTimeout(() => process.exit(0), 20);
});
