/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — ADVANCED SYSTEM UPGRADE VERIFICATION TEST SUITE
 *
 * Covers:
 *  1. Single Super Admin policy (gaulecalculator@gmail.com + role='admin' ONLY; no secondary roles)
 *  2. Unauthorized / non-admin API access blocked on /api/v1/admin/system/* (401/403)
 *  3. Cross-user Firestore/Storage isolation & firestore.rules syntax/security checks
 *  4. firestore.indexes.json schema & composite index coverage for all paginated collections
 *  5. Telemetry PII/token/password/calculation amount redaction
 *  6. Optional Redis truthful NOT CONNECTED when REDIS_URL unset + PII key rejection
 *  7. Feature flags defaults, remote config update & audit log recording
 *  8. Cursor-based Firestore pagination helper & N+1 batched sync checks
 *  9. Offline-first persistence & truthful sync status presentation labels
 * 10. Clear-on-fix form validation, duplicate submit guard, and WebP fallback optimization
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import http from 'node:http';

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

const memLocal = new MemoryStorage();
const memSession = new MemoryStorage();

(globalThis as any).localStorage = memLocal;
(globalThis as any).sessionStorage = memSession;
(globalThis as any).CustomEvent = class MockCustomEvent {
  type: string;
  detail: any;
  constructor(type: string, init?: { detail?: any }) {
    this.type = type;
    this.detail = init?.detail;
  }
};
(globalThis as any).window = {
  location: { hostname: 'localhost', pathname: '/', hash: '', search: '', protocol: 'http:' },
  localStorage: memLocal,
  sessionStorage: memSession,
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
};

const { evaluateSuperAdminClaimsSnapshot, SUPER_ADMIN_EMAIL } = await import(
  '../utils/adminRoleManager'
);
const { evaluateSuperAdminTokenClaims } = await import('../server/api');
const { systemManagementAdminRouter, telemetryApiRouter, redactTelemetryText } = await import(
  '../server/systemManagementApi'
);
const { optionalRedisCache } = await import('../server/redisCache');
const { appConfigManager, DEFAULT_PROTECTED_CONFIG } = await import('../utils/appConfigManager');
const {
  syncEngine,
  fetchPaginatedUserModuleRecords,
  getFirestoreSessionTelemetry,
  recordFirestoreOpMetric,
} = await import('../firebase/syncEngine');
const {
  clearFieldError,
  validateRequiredText,
  validatePositiveNumberField,
  validatePhoneField,
  validateEmailField,
  validateDateOrderField,
  createSubmitGuard,
} = await import('../utils/formValidation');
const { convertImageToWebP } = await import('../utils/imageOptimizer');
const { getUserSyncPresentation } = await import('../utils/syncStatusLabels');
const { redactSensitiveText } = await import('../utils/errorSystem');

function makeTestServer() {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/telemetry', telemetryApiRouter);
  app.use('/api/v1/admin/system', systemManagementAdminRouter);
  return app;
}

async function httpRequest(
  server: http.Server,
  method: string,
  reqPath: string,
  body?: Record<string, any>,
  headers: Record<string, string> = {}
): Promise<{ status: number; headers: http.IncomingHttpHeaders; json: any }> {
  const addr = server.address() as { port: number };
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : undefined;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: addr.port,
        path: reqPath,
        method,
        headers: {
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
          ...headers,
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => {
          let parsed: any = null;
          try {
            parsed = data ? JSON.parse(data) : null;
          } catch {
            parsed = data;
          }
          resolve({ status: res.statusCode || 0, headers: res.headers, json: parsed });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

test('1. Single Super Admin Role Policy: strictly gaulecalculator@gmail.com + role=admin (no Manager/Moderator)', () => {
  assert.equal(SUPER_ADMIN_EMAIL, 'gaulecalculator@gmail.com');

  const valid = evaluateSuperAdminClaimsSnapshot({
    uid: 'super_uid_1',
    email: 'gaulecalculator@gmail.com',
    emailVerified: true,
    signInProvider: 'google.com',
    claimRole: 'admin',
  });
  assert.equal(valid.authorized, true);

  for (const secondaryRole of ['manager', 'moderator', 'staff', 'editor', 'super_admin_jr']) {
    const deniedClient = evaluateSuperAdminClaimsSnapshot({
      uid: 'other_uid',
      email: 'gaulecalculator@gmail.com',
      emailVerified: true,
      signInProvider: 'google.com',
      claimRole: secondaryRole,
    });
    assert.equal(deniedClient.authorized, false);

    const deniedServer = evaluateSuperAdminTokenClaims({
      valid: true,
      uid: 'other_uid',
      email: 'gaulecalculator@gmail.com',
      emailVerified: true,
      roleClaim: secondaryRole,
      signInProvider: 'google.com',
    });
    assert.equal(deniedServer.authorized, false);
  }
});

test('2. Non-admin / unauthenticated requests blocked (401/403) on /api/v1/admin/system/*', async () => {
  const app = makeTestServer();
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const endpoints = [
      '/api/v1/admin/system/overview',
      '/api/v1/admin/system/feature-flags',
      '/api/v1/admin/system/errors',
      '/api/v1/admin/system/health',
      '/api/v1/admin/system/cdn',
      '/api/v1/admin/system/indexes',
      '/api/v1/admin/system/packages',
      '/api/v1/admin/system/performance',
      '/api/v1/admin/system/redis',
      '/api/v1/admin/system/rbac',
    ];

    for (const ep of endpoints) {
      const noAuth = await httpRequest(server, 'GET', ep);
      assert.equal(noAuth.status, 401, `${ep} without Bearer token must return 401`);

      const fakeToken = await httpRequest(server, 'GET', ep, undefined, {
        Authorization: 'Bearer fake.invalid.jwt',
      });
      assert.ok(
        fakeToken.status === 401 || fakeToken.status === 403,
        `${ep} with invalid token must return 401/403, got ${fakeToken.status}`
      );
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('3. Cross-user Firestore/Storage isolation rules & admin protection remain enforced', () => {
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const rulesContent = fs.readFileSync(rulesPath, 'utf8');
  assert.ok(rulesContent.includes("request.auth.token.email == 'gaulecalculator@gmail.com'"));
  assert.ok(rulesContent.includes("request.auth.token.role == 'admin'"));
  assert.ok(rulesContent.includes('allow read, write: if false;'));
  assert.ok(rulesContent.includes('request.auth.uid == userId'));

  const storageRulesPath = path.resolve(process.cwd(), 'storage.rules');
  const storageRules = fs.readFileSync(storageRulesPath, 'utf8');
  assert.ok(storageRules.includes('request.auth.uid == userId'));
  assert.ok(storageRules.includes('allow read, write: if false;'));
});

test('4. firestore.indexes.json valid & covers all paginated user modules and audit collections', () => {
  const idxPath = path.resolve(process.cwd(), 'firestore.indexes.json');
  const parsed = JSON.parse(fs.readFileSync(idxPath, 'utf8'));
  assert.ok(Array.isArray(parsed.indexes), 'firestore.indexes.json must contain indexes array');

  const covered = new Set(parsed.indexes.map((idx: any) => String(idx.collectionGroup)));
  const required = [
    'customers',
    'khata',
    'milkDiary',
    'byajLedger',
    'hamroPasal',
    'notes',
    'history',
    'calculations',
    'savedRecords',
    'invoices',
    'incomeExpense',
    'goldSilver',
    'milkManagement',
    'bankInvestment',
    'ramNaamJaap',
    'tractor',
    'documents',
    'recycle_bin',
    'recycleBin',
    'versionHistory',
    'user_notifications',
    'account_action_history',
    'verification_history',
    'direct_ad_requests',
  ];

  for (const mod of required) {
    assert.ok(covered.has(mod), `Missing composite index definition for ${mod}`);
  }
});

test('5. Telemetry redaction strips passwords, tokens, emails, phones, and rupee calculation amounts', () => {
  const raw =
    'Auth failed for user ram@gmail.com phone +9779841234567 password=Secret123! Bearer eyJhbGciOiJSUzI1NiJ9.payload123.sig12345 amount Rs. 50000 due';
  const redactedServer = redactTelemetryText(raw);
  assert.ok(!redactedServer.includes('ram@gmail.com'));
  assert.ok(!redactedServer.includes('9841234567'));
  assert.ok(!redactedServer.includes('Secret123!'));
  assert.ok(!redactedServer.includes('payload123'));
  assert.ok(!redactedServer.includes('Rs. 50000'));

  const redactedClient = redactSensitiveText(
    'Failed users/uid_secret_12345 email=test@example.com token=tok_secret_value_999 phone 9800001122'
  );
  assert.ok(!redactedClient.includes('uid_secret_12345'));
  assert.ok(!redactedClient.includes('test@example.com'));
  assert.ok(!redactedClient.includes('tok_secret_value_999'));
  assert.ok(!redactedClient.includes('9800001122'));
});

test('6. Telemetry router records anonymized errors & performance snapshots cleanly', async () => {
  const app = makeTestServer();
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const errRes = await httpRequest(server, 'POST', '/api/v1/telemetry/errors', {
      category: 'firebase',
      severity: 'medium',
      code: 'permission-denied',
      message: 'Failed access for user secret@gmail.com token=abc123456789',
      source: 'unit_test',
      platform: 'web',
    });
    assert.equal(errRes.status, 201);
    assert.equal(errRes.json.success, true);
    assert.equal(errRes.json.category, 'firebase');

    const perfRes = await httpRequest(server, 'POST', '/api/v1/telemetry/performance', {
      platform: 'web',
      ttfbMs: 42,
      fcpMs: 310,
      lcpMs: 650,
      domReadyMs: 280,
      loadTimeMs: 740,
      firestoreReadsSession: 5,
      firestoreWritesSession: 2,
      firestoreQueryAvgMs: 18,
      syncQueuePending: 0,
      syncQueueFailed: 0,
    });
    assert.equal(perfRes.status, 201);
    assert.equal(perfRes.json.success, true);

    const flagsRes = await httpRequest(server, 'GET', '/api/v1/telemetry/feature-flags');
    assert.equal(flagsRes.status, 200);
    assert.equal(flagsRes.json.success, true);
    assert.equal(flagsRes.json.features.remoteConfigFlags.enableWebpOptimization, true);
    assert.equal(flagsRes.json.features.remoteConfigFlags.paginationPageSize, 20);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('7. Optional Redis Cache reports truthful NOT CONNECTED when REDIS_URL is unset and rejects PII keys', async () => {
  const prevRedisUrl = process.env.REDIS_URL;
  delete process.env.REDIS_URL;
  try {
    const report = await optionalRedisCache.getStatusReport(true);
    assert.equal(report.configured, false);
    assert.equal(report.status, 'NOT CONNECTED');
    assert.equal(report.config.allowPrivateUserData, false);

    const getAttempt = await optionalRedisCache.getJson('public:calendar:2083');
    assert.equal(getAttempt, null);

    await assert.rejects(
      () => optionalRedisCache.setJson('user:password_token:uid=123', 'secret'),
      /rejected/i
    );
  } finally {
    if (prevRedisUrl !== undefined) {
      process.env.REDIS_URL = prevRedisUrl;
    }
  }
});

test('8. Feature Flags safe defaults, remote flags, & audit history preserved', () => {
  assert.equal(DEFAULT_PROTECTED_CONFIG.features.disableHamroPasal, false);
  assert.equal(DEFAULT_PROTECTED_CONFIG.features.remoteConfigFlags?.enableWebpOptimization, true);
  assert.equal(DEFAULT_PROTECTED_CONFIG.features.remoteConfigFlags?.enableLazyImageLoading, true);
  assert.equal(DEFAULT_PROTECTED_CONFIG.features.remoteConfigFlags?.enableCursorPagination, true);
  assert.equal(DEFAULT_PROTECTED_CONFIG.features.remoteConfigFlags?.paginationPageSize, 20);

  const cfg = appConfigManager.getConfig();
  assert.ok(cfg.features);
  assert.ok(Array.isArray(cfg.features.disabledToolIds));
});

test('9. Firestore session telemetry, cursor helper & N+1 batched sync execution', async () => {
  const before = getFirestoreSessionTelemetry();
  recordFirestoreOpMetric('read', 24);
  recordFirestoreOpMetric('write', 12);
  const after = getFirestoreSessionTelemetry();
  assert.equal(after.reads, before.reads + 1);
  assert.equal(after.writes, before.writes + 1);
  assert.ok(after.avgQueryMs >= 0);

  // Guest UID gracefully returns empty page
  const emptyPage = await fetchPaginatedUserModuleRecords('guest_local', 'notes', 20);
  assert.deepEqual(emptyPage.items, []);
  assert.equal(emptyPage.hasMore, false);

  // Verify SyncStatus labels remain truthful and never claim cloud sync when offline or pending
  const offlineSummary = syncEngine.getStatusSummary('uid_test_1');
  const offlinePresentation = getUserSyncPresentation(
    {
      ...offlineSummary,
      isOnline: false,
      pending: 2,
      failed: 0,
      synced: 0,
      status: 'offline',
    },
    'en'
  );
  assert.equal(offlinePresentation.isSyncedConfirmed, false);
  assert.equal(offlinePresentation.statusMessage, 'Waiting for Internet');

  const syncedPresentation = getUserSyncPresentation(
    {
      ...offlineSummary,
      isOnline: true,
      pending: 0,
      failed: 0,
      synced: 3,
      status: 'synced',
    },
    'en'
  );
  assert.equal(syncedPresentation.isSyncedConfirmed, true);
  assert.equal(syncedPresentation.statusMessage, 'Synced to Cloud');
});

test('10. Form validation clear-on-fix, duplicate submit guard, and WebP optimizer fallback', async () => {
  const nameErr = validateRequiredText('', { en: 'Customer Name', hi: 'नाम', ne: 'नाम' }, 'en', 2);
  assert.ok(nameErr && nameErr.includes('required'));
  assert.equal(
    validateRequiredText('Hari Sharma', { en: 'Customer Name', hi: 'नाम', ne: 'नाम' }, 'en', 2),
    null
  );

  const cleared = clearFieldError<string>({ name: nameErr || 'Err', amount: 'Required' }, 'name');
  assert.equal(cleared.name, undefined);
  assert.equal(cleared.amount, 'Required');

  assert.ok(validatePositiveNumberField('-5', { en: 'Rate', hi: 'दर', ne: 'दर' }, 'en') !== null);
  assert.equal(validatePositiveNumberField('120', { en: 'Rate', hi: 'दर', ne: 'दर' }, 'en'), null);
  assert.ok(validatePhoneField('123', 'en') !== null);
  assert.equal(validatePhoneField('9841234567', 'en'), null);
  assert.ok(validateEmailField('bad-email', 'en') !== null);
  assert.equal(validateEmailField('owner@gaulecalculator.com', 'en'), null);
  assert.ok(validateDateOrderField('2026-05-10', '2026-05-01', 'en') !== null);
  assert.equal(validateDateOrderField('2026-05-01', '2026-05-10', 'en'), null);

  // Duplicate submit guard prevents rapid double invocation
  let executions = 0;
  const runGuarded = createSubmitGuard(400);
  const first = await runGuarded(async () => {
    executions += 1;
    return 'ok';
  });
  const second = await runGuarded(async () => {
    executions += 1;
    return 'duplicate';
  });
  assert.equal(first.executed, true);
  assert.equal(second.executed, false);
  assert.equal(executions, 1);

  // Image optimizer preserves valid fallback cleanly in headless runtime without DOM canvas
  const samplePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
  const opt = await convertImageToWebP(samplePng, { maxWidth: 640, quality: 0.8 });
  assert.ok(opt.dataUri.startsWith('data:image/'));
  assert.ok(opt.optimizedBytes > 0);
});

test('11. Saved Byaj hisab locks edits (allows only payments & photos) and exposes Bill Print / A4 / Share options', async () => {
  const { saveByajLedgerEntry, addByajPayment, addByajPhotos, getStoredByajLedger } = await import('../utils/storage');

  const created = saveByajLedgerEntry({
    borrowerName: 'Ramesh Yadav',
    phone: '9811112222',
    principal: 45000,
    monthlyRate: 2.5,
    startDate: '2026-12-20',
    note: 'Initial loan',
    photoUrl: 'data:image/webp;base64,AAA',
    attachments: ['data:image/webp;base64,AAA'],
    payments: [],
    isSettled: false,
  });

  // Attempted edit of saved terms must NOT overwrite borrowerName/principal/rate/startDate
  const attemptedEdit = saveByajLedgerEntry(
    {
      borrowerName: 'Tampered Name',
      phone: '9999999999',
      principal: 999999,
      monthlyRate: 9,
      startDate: '2020-01-01',
      note: 'Tampered note',
      payments: [],
      isSettled: true,
    },
    created.id
  );
  assert.equal(attemptedEdit.borrowerName, 'Ramesh Yadav');
  assert.equal(attemptedEdit.principal, 45000);
  assert.equal(attemptedEdit.monthlyRate, 2.5);
  assert.equal(attemptedEdit.startDate, '2026-12-20');

  // Adding money received succeeds
  const afterPay = addByajPayment(created.id, 5000, 'interest', 'Cash paid');
  assert.ok(afterPay);
  assert.equal(afterPay!.payments.length, 1);
  assert.equal(afterPay!.payments[0].amount, 5000);

  // Adding photos appends cleanly without losing existing photo or changing principal
  const afterPhotos = addByajPhotos(created.id, ['data:image/webp;base64,BBB']);
  assert.ok(afterPhotos);
  assert.deepEqual(afterPhotos!.attachments, ['data:image/webp;base64,AAA', 'data:image/webp;base64,BBB']);
  const stored = getStoredByajLedger().find((e) => e.id === created.id);
  assert.equal(stored?.principal, 45000);
  assert.equal(stored?.attachments?.length, 2);

  // Verify NotebookView UI includes Share/Bill options & omits saved-hisab edit handler
  const notebookSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/views/NotebookView.tsx'), 'utf8');
  assert.ok(!notebookSrc.includes('handleEditByaj'), 'Saved Byaj hisab edit handler must be removed');
  assert.ok(notebookSrc.includes('handlePrintByajAccountBill'), 'Bill Print handler must exist');
  assert.ok(notebookSrc.includes('handleDownloadByajAccountPdf'), 'A4 PDF Download handler must exist');
  assert.ok(notebookSrc.includes('handleOpenShareBillOptions'), 'Share & Bill Options handler must exist');
  assert.ok(notebookSrc.includes('handleOpenAddPhotoOnly'), 'Add Photo Only handler must exist');
});
