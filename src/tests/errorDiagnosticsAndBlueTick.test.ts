/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — AI REPAIR & GEMINI REMOVAL, BLUE TICK SYNC & DETERMINISTIC ERROR DIAGNOSTICS SUITE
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

const { analyzeSystemError } = await import('../utils/errorDiagnosticCatalog');
const { systemManagementAdminRouter, telemetryApiRouter, recordSystemErrorInternal } = await import(
  '../server/systemManagementApi'
);
const { issueSuperAdminSessionToken } = await import('../server/api');
const { authManager } = await import('../utils/authManager');
const { hasOfficialBlueTick } = await import('../components/common/BlueTickBadge');

function httpRequest(
  server: http.Server,
  method: string,
  reqPath: string,
  body?: Record<string, any>,
  headers: Record<string, string> = {}
): Promise<{ status: number; json: any }> {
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
          try {
            resolve({ status: res.statusCode || 500, json: data ? JSON.parse(data) : null });
          } catch {
            resolve({ status: res.statusCode || 500, json: data });
          }
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

test('1. AI Repair Assistant and Gemini AI code, packages, env vars, and endpoints are permanently removed', () => {
  const deletedFiles = [
    'src/components/admin/AiRepairAssistantTab.tsx',
    'src/components/admin/AiRepairMonitorsPanel.tsx',
    'src/server/repairAssistantApi.ts',
    'src/server/repairAssistantEngine.ts',
    'src/types/repairAssistant.ts',
    'src/tests/aiRepairAssistant.test.ts',
  ];

  for (const rel of deletedFiles) {
    assert.equal(
      fs.existsSync(path.resolve(process.cwd(), rel)),
      false,
      `${rel} must be permanently deleted`
    );
  }

  if (fs.existsSync(path.resolve(process.cwd(), 'bun.lock'))) {
    const bunLock = fs.readFileSync(path.resolve(process.cwd(), 'bun.lock'), 'utf8');
    assert.equal(/@google\/genai|gemini/i.test(bunLock), false, 'bun.lock must not contain @google/genai or gemini');
  }

  const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8'));
  assert.equal(pkg.dependencies?.['@google/genai'], undefined, '@google/genai must be removed from dependencies');
  assert.equal(pkg.devDependencies?.['@google/genai'], undefined);

  const envExample = fs.readFileSync(path.resolve(process.cwd(), '.env.example'), 'utf8');
  assert.equal(/GEMINI_API_KEY/i.test(envExample), false, '.env.example must not reference GEMINI_API_KEY');

  const serverTs = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  assert.equal(/repairAssistant|\/api\/v1\/admin\/repair|gemini/i.test(serverTs), false);

  const adminViewTsx = fs.readFileSync(path.resolve(process.cwd(), 'src/views/AdminPanelView.tsx'), 'utf8');
  assert.equal(/AiRepairAssistantTab|ai_repair|AI Maintenance|gemini/i.test(adminViewTsx), false);

  const sysMgmtTsx = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/admin/SystemManagementTab.tsx'),
    'utf8'
  );
  assert.equal(/ai_repair|AI Repair|gemini|@google\/genai/i.test(sysMgmtTsx), false);
});

test('2. Deterministic Error Diagnostics identifies exact tool, code file, fix steps, and risk if unfixed', () => {
  const doodhIndexDiag = analyzeSystemError({
    category: 'database',
    code: 'FIRESTORE_FAILED_PRECONDITION',
    message: 'The query requires an index for collection milkDiary.',
    source: 'doodh_calculator',
    moduleHint: 'doodh',
    toolHint: 'Doodh Calculator & Dairy Hisab',
  });
  assert.equal(doodhIndexDiag.toolId, 'doodh');
  assert.match(doodhIndexDiag.affectedTool, /Doodh Calculator/i);
  assert.match(doodhIndexDiag.codeLocation, /DoodhCalculator\.tsx|milkManagement\.ts/);
  assert.ok(doodhIndexDiag.howToFixInCode.length >= 2);
  assert.match(doodhIndexDiag.howToFixInCode.join(' '), /firestore\.indexes\.json/i);
  assert.ok(doodhIndexDiag.riskIfUnfixed.length > 20);

  const byajPermDiag = analyzeSystemError({
    category: 'database',
    code: 'PERMISSION_DENIED',
    message: 'Missing or insufficient permissions saving byajLedger record',
    source: 'byaj_sync',
    moduleHint: 'byaj',
  });
  assert.equal(byajPermDiag.toolId, 'byaj');
  assert.match(byajPermDiag.codeLocation, /ByajCalculator\.tsx|storage\.ts/);
  assert.match(byajPermDiag.howToFixInCode.join(' '), /firestore\.rules/i);
  assert.match(byajPermDiag.riskIfUnfixed, /save nahi|not save|fail|rejected/i);

  const pasalTypeDiag = analyzeSystemError({
    category: 'app',
    code: 'TypeError',
    message: "Cannot read properties of undefined (reading 'totalAmount') in Hamro Pasal POS",
    source: 'pasal_pos',
    moduleHint: 'invoice_maker',
  });
  assert.equal(pasalTypeDiag.toolId, 'invoice_maker');
  assert.match(pasalTypeDiag.affectedTool, /Hamro Pasal|Invoice Maker/i);
  assert.match(pasalTypeDiag.codeLocation, /PasalMainView\.tsx|pasalStorage\.ts/);
  assert.match(pasalTypeDiag.howToFixInCode.join(' '), /optional chaining|\?\./i);

  const server503Diag = analyzeSystemError({
    category: 'api',
    code: 'HTTP_503',
    message: 'ADMIN_IAM_UNAVAILABLE: Admin IAM service unavailable',
    source: 'express_api',
    endpointPath: '/api/v1/admin/users/list',
    httpStatus: 503,
  });
  assert.match(server503Diag.affectedTool, /Admin User Accounts.*Blue Tick API/i);
  assert.match(server503Diag.codeLocation, /userAccountsAdminApi\.ts/);
  assert.match(server503Diag.riskIfUnfixed, /Admin|Health Dashboard|WARNING\/ERROR/i);

  // Confirm zero AI/Gemini strings in any diagnostic text
  const combinedText = JSON.stringify([doodhIndexDiag, byajPermDiag, pasalTypeDiag, server503Diag]);
  assert.equal(/gemini|openai|ai repair/i.test(combinedText), false);
});

test('3. Admin /api/v1/admin/system/errors returns tool diagnostics, byTool counts, and supports tool/severity/search filters', async () => {
  recordSystemErrorInternal({
    category: 'app',
    severity: 'high',
    code: 'DOODH_CALC_NAN',
    message: 'Doodh Calculator fat calculation returned NaN for zero litre input',
    source: 'doodh_calculator',
    moduleHint: 'doodh',
    toolHint: 'Doodh Calculator',
  });

  const adminToken = issueSuperAdminSessionToken(
    'YgImci5nduYdIeipMHrIh6vTEwe2',
    'gaulecalculator@gmail.com'
  );
  assert.ok(adminToken, 'Expected local admin token for test verification');

  const { userAccountsAdminRouter } = await import('../server/userAccountsAdminApi');
  const app = express();
  app.use(express.json());
  app.use('/api/v1/admin', userAccountsAdminRouter);
  app.use('/api/v1/telemetry', telemetryApiRouter);
  app.use('/api/v1/admin/system', systemManagementAdminRouter);

  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const res = await httpRequest(
      server,
      'GET',
      '/api/v1/admin/system/errors?tool=doodh&severity=high&q=Doodh',
      undefined,
      { Authorization: `Bearer ${adminToken}` }
    );
    assert.equal(res.status, 200);
    assert.equal(res.json.success, true);
    assert.ok(Array.isArray(res.json.byTool));
    assert.ok(res.json.byTool.some((t: any) => t.toolId === 'doodh'));
    assert.ok(res.json.reports.length >= 1);

    const first = res.json.reports[0];
    assert.equal(first.diagnostic.toolId, 'doodh');
    assert.ok(first.diagnostic.codeLocation.includes('DoodhCalculator.tsx'));
    assert.ok(Array.isArray(first.diagnostic.howToFixInCode) && first.diagnostic.howToFixInCode.length > 0);
    assert.ok(typeof first.diagnostic.riskIfUnfixed === 'string' && first.diagnostic.riskIfUnfixed.length > 10);

    // Removed /api/v1/admin/repair/* routes must return 404 even with valid Admin authorization
    const removedGet = await httpRequest(server, 'GET', '/api/v1/admin/repair/overview', undefined, {
      Authorization: `Bearer ${adminToken}`,
    });
    assert.equal(removedGet.status, 404);

    const removedPost = await httpRequest(
      server,
      'POST',
      '/api/v1/admin/repair/ai/test-connection',
      {},
      { Authorization: `Bearer ${adminToken}` }
    );
    assert.equal(removedPost.status, 404);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('4. Blue Tick governance snapshot updates active user, persists in local identity cache, and clears on logout', async () => {
  memLocal.clear();
  memSession.clear();

  const baseUser = {
    uid: 'user_blue_tick_test_1',
    name: 'Kiran Dairy',
    email: 'kiran@example.com',
    provider: 'google.com' as const,
    isGuest: false,
    createdAt: new Date().toISOString(),
    lastLogin: new Date().toISOString(),
    verificationStatus: 'not_verified' as const,
    blueTick: false,
  };

  (authManager as any).setActiveAccount(baseUser);

  const changed = authManager.applyGovernanceSnapshotToActiveUser('user_blue_tick_test_1', {
    blueTick: true,
    verificationStatus: 'approved',
    verificationReason: 'Verified dairy distributor',
    accountStatus: 'active',
  });
  assert.equal(changed, true);

  const updated = authManager.getCurrentUser();
  assert.ok(updated);
  assert.equal(updated.blueTick, true);
  assert.equal(updated.verificationStatus, 'approved');
  assert.equal(updated.verificationReason, 'Verified dairy distributor');
  assert.equal(hasOfficialBlueTick(updated), true);

  // Saved identity cache preserves Blue Tick across page reload
  const saved = JSON.parse(memLocal.getItem('ghaule_user_identity_user_blue_tick_test_1') || 'null');
  assert.ok(saved, 'Saved identity record must exist');
  assert.equal(saved.blueTick, true);
  assert.equal(saved.verificationStatus, 'approved');
  assert.equal(saved.verificationReason, 'Verified dairy distributor');

  // Revocation also syncs cleanly
  authManager.applyGovernanceSnapshotToActiveUser('user_blue_tick_test_1', {
    blueTick: false,
    verificationStatus: 'rejected',
    verificationReason: 'Verification revoked by admin',
  });
  const revokedUser = authManager.getCurrentUser();
  assert.equal(revokedUser?.blueTick, false);
  assert.equal(revokedUser?.verificationStatus, 'rejected');
  assert.equal(hasOfficialBlueTick(revokedUser), false);

  await authManager.logout();
  assert.equal(authManager.getCurrentUser(), null);
});

test('5. User account UI surfaces (Header, NavigationDrawer, UserProfileModal) render BlueTickBadge', () => {
  const files = [
    'src/components/Header.tsx',
    'src/components/NavigationDrawer.tsx',
    'src/components/auth/UserProfileModal.tsx',
  ];
  for (const f of files) {
    const src = fs.readFileSync(path.resolve(process.cwd(), f), 'utf8');
    assert.ok(src.includes('BlueTickBadge'), `${f} must render BlueTickBadge`);
    assert.ok(src.includes('hasOfficialBlueTick'), `${f} must check hasOfficialBlueTick`);
  }
});

test('6. Firebase 1 GB quota estimator & Admin 4th KPI card show ONLY Firebase storage filled out of 1 GB', async () => {
  const { computeFirebaseQuotaStats, FIREBASE_STORAGE_LIMIT_BYTES } = await import(
    '../utils/firebaseUsageEstimator'
  );
  assert.equal(FIREBASE_STORAGE_LIMIT_BYTES, 1024 * 1024 * 1024);

  const emptyStats = computeFirebaseQuotaStats(0);
  assert.equal(emptyStats.limitFormatted, '1 GB');
  assert.equal(emptyStats.usedFormatted, '0 B');
  assert.equal(emptyStats.usedPercentText, '0%');
  assert.equal(emptyStats.remainingFormatted, '1.00 GB');

  const quarterGb = computeFirebaseQuotaStats(256 * 1024 * 1024);
  assert.equal(quarterGb.usedFormatted, '256.00 MB');
  assert.equal(quarterGb.usedPercentText, '25.0%');
  assert.equal(quarterGb.remainingFormatted, '768.00 MB');

  const sysTabSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/admin/SystemManagementTab.tsx'),
    'utf8'
  );
  assert.ok(sysTabSrc.includes('Firebase Storage Full'));
  assert.ok(sysTabSrc.includes('Limit: 1 GB'));
  assert.equal(sysTabSrc.includes('Server Heap &amp; Alerts'), false);
  assert.equal(sysTabSrc.includes('Open Errors'), false);
});

