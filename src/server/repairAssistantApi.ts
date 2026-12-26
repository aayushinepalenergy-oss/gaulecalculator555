/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — AI REPAIR ASSISTANT, INTEGRATED TESTING CENTER & MONITORS API
 *
 * Mounted at: /api/v1/admin/repair
 * All endpoints strictly protected by `requireSuperAdmin`.
 */

import { Router, Request, Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  requireSuperAdmin,
  getFirebaseRuntimeInfo,
  getServerSecurityLogs,
} from './api';
import {
  getSystemTelemetrySnapshot,
  inspectDatabaseIndexes,
  inspectPackages,
  runRealHealthCheck,
} from './systemManagementApi';
import {
  analyzeWithGeminiOnDemand,
  appendRepairAuditLog,
  applyApprovedPatch,
  buildModuleHealthMatrix,
  computeLineDiff,
  deleteOldRepairErrorReport,
  evaluateSafeAutoFixWorkflow,
  executeSafeAutoFix,
  FREE_TIER_GEMINI_MODELS,
  getRepairStateSnapshot,
  ignoreRepairError,
  ingestRepairError,
  listSafeWorkspaceFiles,
  markAllRepairNotificationsRead,
  markRepairNotificationRead,
  readSafeWorkspaceFile,
  recordTestRunResult,
  redactSensitiveForRepair,
  rollbackBackupCheckpoint,
  runRealSecurityAudit,
  savePatchProposal,
  searchSafeWorkspaceCode,
  testGeminiServerConnection,
  updateGeminiServerSettings,
  updateRepairErrorStatus,
  validateProposedCode,
} from './repairAssistantEngine';
import {
  GeminiFreeTierModel,
  GeminiRepairAction,
  RepairErrorStatus,
  TestRunResult,
  TestSuiteDefinition,
} from '../types/repairAssistant';

const execFileAsync = promisify(execFile);
const WORKSPACE_ROOT = process.cwd();

function getAdminActor(req: Request): { uid: string; email: string } {
  const sa = (req as any).superAdmin || {};
  return {
    uid: String(sa.uid || 'admin_uid'),
    email: String(sa.email || 'gaulecalculator@gmail.com'),
  };
}

// ---------------------------------------------------------------------------
// INTEGRATED TESTING CENTER SUITES (REAL EXECUTION — ZERO FABRICATED RESULTS)
// ---------------------------------------------------------------------------
export const TEST_SUITES: TestSuiteDefinition[] = [
  {
    id: 'unit_repair_system',
    name: 'AI Repair System Security, Redaction & Rollback Tests',
    category: 'unit',
    description:
      'Verifies PII/secret redaction, error severity classification, 10-point impact analysis, fingerprint grouping, path traversal blocking, and auto-rollback checkpoints.',
    relatedModules: ['express_api'],
  },
  {
    id: 'unit_receipt_math',
    name: 'Receipt Math & PDF Export Integrity Tests',
    category: 'pdf_export',
    description:
      'Tests receipt totals, invoice calculations, VAT/discount math, and PDF receipt helper edge cases.',
    relatedModules: ['pdf_generation', 'invoice_maker'],
  },
  {
    id: 'unit_error_system',
    name: 'Global Error Capture & Redaction Tests',
    category: 'unit',
    description:
      'Verifies client error categorization, message normalization, and credential/phone/email stripping before telemetry transport.',
    relatedModules: ['express_api', 'offline_sync'],
  },
  {
    id: 'unit_khet_car',
    name: 'Khet Jotai & Car Booking Calculator Engine Tests',
    category: 'unit',
    description:
      'Runs regression unit tests for tractor area/rate and car booking tariff calculation engines.',
    relatedModules: ['khet-jotai', 'car-booking'],
  },
  {
    id: 'database_offline_sync',
    name: 'Offline Database, Tombstones, Sync Labels & Firestore Sanitizer Tests',
    category: 'offline_sync',
    description:
      'Verifies deletion tombstone anti-resurrection locks, queue downgrade prevention, sync state labeling, and Firestore payload sanitization.',
    relatedModules: ['offline_sync', 'invoice_maker', 'smart-khata', 'doodh'],
  },
  {
    id: 'api_endpoints',
    name: 'Live Express API & Admin Auth Guard Probe',
    category: 'api',
    description:
      'Probes /api/health, /api/firebase/status, /api/v1/calendar/today, /api/v1/calendar/convert, and confirms unauthenticated /api/v1/admin/repair/overview returns HTTP 401.',
    relatedModules: ['express_api', 'nepali-patro'],
  },
  {
    id: 'firebase_connection',
    name: 'Firebase Auth JWKS, Firestore & Storage Connectivity Check',
    category: 'firebase',
    description:
      'Verifies Auth signing certs, Firestore REST availability, Storage truthful readiness, and composite index config.',
    relatedModules: ['offline_sync', 'express_api'],
  },
  {
    id: 'security_rules_lint',
    name: 'Firestore Security Rules ESLint Verification',
    category: 'security_rules',
    description: 'Runs `npx eslint firestore.rules` to verify security rule syntax and safety.',
    relatedModules: ['offline_sync', 'invoice_maker', 'smart-khata'],
  },
  {
    id: 'typecheck_build',
    name: 'Project TypeScript Compiler Check (`tsc --noEmit`)',
    category: 'build',
    description: 'Runs full project TypeScript typecheck without emitting files.',
    relatedModules: ['express_api', 'invoice_maker', 'doodh', 'byaj'],
  },
  {
    id: 'production_vite_build',
    name: 'Production Vite Web Bundle Build (`npm run build`)',
    category: 'build',
    description: 'Compiles the production frontend dist bundle to verify bundling and imports.',
    relatedModules: ['invoice_maker', 'pdf_generation', 'nepali-patro'],
  },
  {
    id: 'all_core_suites',
    name: 'Run All Core Verification Suites (Unit + Sync + API + Rules + TypeScript)',
    category: 'regression',
    description:
      'Sequentially runs all unit, database/sync, live API probe, rules lint, and TypeScript checks.',
    relatedModules: ['express_api', 'offline_sync', 'pdf_generation', 'invoice_maker', 'khet-jotai', 'car-booking'],
  },
];

function parseNodeTapMetrics(rawOutput: string, exitOk: boolean): {
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  failureDetails: string[];
} {
  const clean = rawOutput.replace(/\x1b\[[0-9;]*m/g, '');
  const testsMatch = clean.match(/^#\s*tests\s+(\d+)/m);
  const passMatch = clean.match(/^#\s*pass\s+(\d+)/m);
  const failMatch = clean.match(/^#\s*fail\s+(\d+)/m);
  const skipMatch = clean.match(/^#\s*skipped\s+(\d+)/m);

  const failureDetails = clean
    .split('\n')
    .filter((line) => /^\s*not ok\b/i.test(line) || /AssertionError|ERR_ASSERTION/i.test(line))
    .map((line) => redactSensitiveForRepair(line.trim(), 220))
    .slice(0, 15);

  if (testsMatch) {
    const total = Number(testsMatch[1]) || 0;
    const passed = passMatch ? Number(passMatch[1]) : 0;
    const failed = failMatch ? Number(failMatch[1]) : 0;
    const skipped = skipMatch ? Number(skipMatch[1]) : 0;
    return { total, passed, failed, skipped, failureDetails };
  }

  // Fallback count for TAP `ok` / `not ok`
  const okCount = (clean.match(/^ok\s+\d+/gm) || []).length;
  const notOkCount = (clean.match(/^not ok\s+\d+/gm) || []).length;
  if (okCount + notOkCount > 0) {
    return {
      total: okCount + notOkCount,
      passed: okCount,
      failed: notOkCount,
      skipped: 0,
      failureDetails,
    };
  }

  return {
    total: 1,
    passed: exitOk ? 1 : 0,
    failed: exitOk ? 0 : 1,
    skipped: 0,
    failureDetails: exitOk ? [] : failureDetails.length ? failureDetails : ['Process exited with non-zero status.'],
  };
}

async function runNodeTestCommand(
  suite: TestSuiteDefinition,
  testFiles: string[],
  executedBy: string
): Promise<TestRunResult> {
  const start = performance.now();
  const existingFiles = testFiles.filter((f) => fs.existsSync(path.resolve(WORKSPACE_ROOT, f)));
  if (existingFiles.length === 0) {
    return {
      id: `tst_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      suiteId: suite.id,
      suiteName: suite.name,
      category: suite.category,
      status: 'failed',
      total: 1,
      passed: 0,
      failed: 1,
      skipped: 0,
      durationMs: Math.round(performance.now() - start),
      executedAt: Date.now(),
      executedBy,
      failureDetails: [`Test file(s) missing: ${testFiles.join(', ')}`],
      outputSummary: 'Test file(s) not found on disk.',
    };
  }

  try {
    const { stdout, stderr } = await execFileAsync(
      'npx',
      ['tsx', '--test', ...existingFiles],
      { cwd: WORKSPACE_ROOT, timeout: 45_000, maxBuffer: 2 * 1024 * 1024 }
    );
    const combined = `${stdout}\n${stderr}`.trim();
    const metrics = parseNodeTapMetrics(combined, true);
    return {
      id: `tst_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      suiteId: suite.id,
      suiteName: suite.name,
      category: suite.category,
      status: metrics.failed > 0 ? 'failed' : 'passed',
      total: metrics.total,
      passed: metrics.passed,
      failed: metrics.failed,
      skipped: metrics.skipped,
      durationMs: Math.round(performance.now() - start),
      executedAt: Date.now(),
      executedBy,
      failureDetails: metrics.failureDetails,
      outputSummary: redactSensitiveForRepair(combined.split('\n').slice(-18).join('\n'), 1800),
    };
  } catch (err: any) {
    const combined = `${err?.stdout || ''}\n${err?.stderr || ''}\n${err?.message || ''}`.trim();
    const metrics = parseNodeTapMetrics(combined, false);
    return {
      id: `tst_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      suiteId: suite.id,
      suiteName: suite.name,
      category: suite.category,
      status: 'failed',
      total: Math.max(1, metrics.total),
      passed: metrics.passed,
      failed: Math.max(1, metrics.failed),
      skipped: metrics.skipped,
      durationMs: Math.round(performance.now() - start),
      executedAt: Date.now(),
      executedBy,
      failureDetails:
        metrics.failureDetails.length > 0
          ? metrics.failureDetails
          : [redactSensitiveForRepair(err?.message || 'Test command failed', 260)],
      outputSummary: redactSensitiveForRepair(combined.split('\n').slice(-20).join('\n'), 1800),
    };
  }
}

async function runApiEndpointTests(suite: TestSuiteDefinition, executedBy: string): Promise<TestRunResult> {
  const start = performance.now();
  const baseUrl = `http://127.0.0.1:${process.env.PORT || 3000}`;
  const checks: Array<{ name: string; path: string; expectStatus: number }> = [
    { name: 'GET /api/health returns 200', path: '/api/health', expectStatus: 200 },
    { name: 'GET /api/firebase/status returns 200', path: '/api/firebase/status', expectStatus: 200 },
    { name: 'GET /api/v1/calendar/today returns 200', path: '/api/v1/calendar/today', expectStatus: 200 },
    {
      name: 'GET /api/v1/calendar/convert BS->AD returns 200',
      path: '/api/v1/calendar/convert?from=bs&year=2084&month=7&day=1',
      expectStatus: 200,
    },
    {
      name: 'Unauthenticated /api/v1/admin/repair/overview strictly blocked (401)',
      path: '/api/v1/admin/repair/overview',
      expectStatus: 401,
    },
  ];

  let passed = 0;
  let failed = 0;
  const failureDetails: string[] = [];
  const summaryLines: string[] = [];

  for (const c of checks) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const resp = await fetch(`${baseUrl}${c.path}`, { signal: controller.signal });
      if (resp.status === c.expectStatus) {
        passed += 1;
        summaryLines.push(`PASS ${c.name} -> HTTP ${resp.status}`);
      } else {
        failed += 1;
        const msg = `FAIL ${c.name} -> expected ${c.expectStatus}, got HTTP ${resp.status}`;
        failureDetails.push(msg);
        summaryLines.push(msg);
      }
    } catch (err: any) {
      failed += 1;
      const msg = `FAIL ${c.name} -> ${err?.message || 'Request error'}`;
      failureDetails.push(msg);
      summaryLines.push(msg);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    id: `tst_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    suiteId: suite.id,
    suiteName: suite.name,
    category: suite.category,
    status: failed === 0 ? 'passed' : passed > 0 ? 'partial' : 'failed',
    total: checks.length,
    passed,
    failed,
    skipped: 0,
    durationMs: Math.round(performance.now() - start),
    executedAt: Date.now(),
    executedBy,
    failureDetails,
    outputSummary: summaryLines.join('\n'),
  };
}

async function runFirebaseHealthSuite(suite: TestSuiteDefinition, executedBy: string): Promise<TestRunResult> {
  const start = performance.now();
  const [health, indexes] = await Promise.all([
    runRealHealthCheck(),
    Promise.resolve(inspectDatabaseIndexes()),
  ]);
  const authSvc = health.services.find((s) => s.key === 'firebase_auth');
  const fsSvc = health.services.find((s) => s.key === 'firestore');
  const stSvc = health.services.find((s) => s.key === 'firebase_storage');

  const checks = [
    {
      name: 'Firebase Auth JWKS Certificates Ready',
      ok: authSvc?.status === 'HEALTHY' || authSvc?.status === 'CONNECTED',
      skipped: false,
      detail: authSvc?.detail || 'No detail',
    },
    {
      name: 'Cloud Firestore Endpoint Reachability',
      ok: fsSvc?.status === 'CONNECTED',
      skipped: false,
      detail: fsSvc?.detail || 'No detail',
    },
    {
      name: 'Firestore Composite Indexes Valid JSON',
      ok: indexes.configValid,
      skipped: false,
      detail: `${indexes.totalCompositeIndexes} composite indexes parsed`,
    },
    {
      name: 'Firebase Storage Bucket Provisioned (Optional Spark Tier Note)',
      ok: stSvc?.status === 'CONNECTED',
      skipped: stSvc?.status === 'NOT CONNECTED' || stSvc?.status === 'DISABLED',
      detail: stSvc?.detail || 'Pending Upgrade / Bucket not provisioned',
    },
  ];

  const passed = checks.filter((c) => !c.skipped && c.ok).length;
  const skipped = checks.filter((c) => c.skipped).length;
  const failed = checks.filter((c) => !c.skipped && !c.ok).length;
  const failureDetails = checks
    .filter((c) => !c.skipped && !c.ok)
    .map((c) => `${c.name}: ${c.detail}`);

  return {
    id: `tst_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    suiteId: suite.id,
    suiteName: suite.name,
    category: suite.category,
    status: failed === 0 ? 'passed' : passed > 0 ? 'partial' : 'failed',
    total: checks.length,
    passed,
    failed,
    skipped,
    durationMs: Math.round(performance.now() - start),
    executedAt: Date.now(),
    executedBy,
    failureDetails,
    outputSummary: checks
      .map((c) => `${c.skipped ? 'SKIP' : c.ok ? 'PASS' : 'FAIL'} ${c.name}: ${c.detail}`)
      .join('\n'),
  };
}

async function runSingleSuite(suiteId: string, executedBy: string): Promise<TestRunResult | null> {
  const suite = TEST_SUITES.find((s) => s.id === suiteId);
  if (!suite) return null;

  switch (suiteId) {
    case 'unit_repair_system':
      return runNodeTestCommand(suite, ['src/tests/aiRepairAssistant.test.ts'], executedBy);
    case 'unit_receipt_math':
      return runNodeTestCommand(suite, ['src/tests/receiptMath.test.ts'], executedBy);
    case 'unit_error_system':
      return runNodeTestCommand(suite, ['src/utils/errorSystem.test.ts'], executedBy);
    case 'unit_khet_car':
      return runNodeTestCommand(
        suite,
        ['src/utils/khetJotaiEngine.test.ts', 'src/utils/carBookingEngine.test.ts'],
        executedBy
      );
    case 'database_offline_sync':
      return runNodeTestCommand(
        suite,
        [
          'src/utils/recycleBinEngine.test.ts',
          'src/utils/syncStatusLabels.test.ts',
          'src/firebase/firestoreSanitizer.test.ts',
        ],
        executedBy
      );
    case 'api_endpoints':
      return runApiEndpointTests(suite, executedBy);
    case 'firebase_connection':
      return runFirebaseHealthSuite(suite, executedBy);
    case 'security_rules_lint': {
      const start = performance.now();
      try {
        const { stdout, stderr } = await execFileAsync('npx', ['eslint', 'firestore.rules'], {
          cwd: WORKSPACE_ROOT,
          timeout: 30_000,
        });
        return {
          id: `tst_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
          suiteId: suite.id,
          suiteName: suite.name,
          category: suite.category,
          status: 'passed',
          total: 1,
          passed: 1,
          failed: 0,
          skipped: 0,
          durationMs: Math.round(performance.now() - start),
          executedAt: Date.now(),
          executedBy,
          failureDetails: [],
          outputSummary: redactSensitiveForRepair(stdout || stderr || 'firestore.rules passed ESLint.', 1000),
        };
      } catch (err: any) {
        return {
          id: `tst_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
          suiteId: suite.id,
          suiteName: suite.name,
          category: suite.category,
          status: 'failed',
          total: 1,
          passed: 0,
          failed: 1,
          skipped: 0,
          durationMs: Math.round(performance.now() - start),
          executedAt: Date.now(),
          executedBy,
          failureDetails: [redactSensitiveForRepair(err?.stdout || err?.stderr || err?.message || 'ESLint failed', 400)],
          outputSummary: redactSensitiveForRepair(err?.stdout || err?.stderr || err?.message || 'ESLint failed', 1200),
        };
      }
    }
    case 'typecheck_build': {
      const start = performance.now();
      try {
        await execFileAsync('npx', ['tsc', '--noEmit'], {
          cwd: WORKSPACE_ROOT,
          timeout: 60_000,
        });
        return {
          id: `tst_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
          suiteId: suite.id,
          suiteName: suite.name,
          category: suite.category,
          status: 'passed',
          total: 1,
          passed: 1,
          failed: 0,
          skipped: 0,
          durationMs: Math.round(performance.now() - start),
          executedAt: Date.now(),
          executedBy,
          failureDetails: [],
          outputSummary: 'tsc --noEmit completed with zero errors.',
        };
      } catch (err: any) {
        const msg = redactSensitiveForRepair(err?.stdout || err?.stderr || err?.message || 'tsc failed', 1500);
        return {
          id: `tst_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
          suiteId: suite.id,
          suiteName: suite.name,
          category: suite.category,
          status: 'failed',
          total: 1,
          passed: 0,
          failed: 1,
          skipped: 0,
          durationMs: Math.round(performance.now() - start),
          executedAt: Date.now(),
          executedBy,
          failureDetails: msg.split('\n').slice(0, 10),
          outputSummary: msg,
        };
      }
    }
    case 'production_vite_build': {
      const start = performance.now();
      try {
        const { stdout, stderr } = await execFileAsync('npm', ['run', 'build'], {
          cwd: WORKSPACE_ROOT,
          timeout: 120_000,
          maxBuffer: 4 * 1024 * 1024,
        });
        return {
          id: `tst_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
          suiteId: suite.id,
          suiteName: suite.name,
          category: suite.category,
          status: 'passed',
          total: 1,
          passed: 1,
          failed: 0,
          skipped: 0,
          durationMs: Math.round(performance.now() - start),
          executedAt: Date.now(),
          executedBy,
          failureDetails: [],
          outputSummary: redactSensitiveForRepair((stdout || stderr).split('\n').slice(-15).join('\n'), 1600),
        };
      } catch (err: any) {
        const msg = redactSensitiveForRepair(err?.stdout || err?.stderr || err?.message || 'Build failed', 1600);
        return {
          id: `tst_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
          suiteId: suite.id,
          suiteName: suite.name,
          category: suite.category,
          status: 'failed',
          total: 1,
          passed: 0,
          failed: 1,
          skipped: 0,
          durationMs: Math.round(performance.now() - start),
          executedAt: Date.now(),
          executedBy,
          failureDetails: msg.split('\n').slice(-10),
          outputSummary: msg,
        };
      }
    }
    case 'all_core_suites': {
      const start = performance.now();
      const subIds = [
        'unit_repair_system',
        'unit_receipt_math',
        'unit_error_system',
        'unit_khet_car',
        'database_offline_sync',
        'api_endpoints',
        'security_rules_lint',
        'typecheck_build',
      ];
      let total = 0;
      let passed = 0;
      let failed = 0;
      let skipped = 0;
      const failureDetails: string[] = [];
      const summaryLines: string[] = [];

      for (const sid of subIds) {
        const res = await runSingleSuite(sid, executedBy);
        if (!res) continue;
        total += res.total;
        passed += res.passed;
        failed += res.failed;
        skipped += res.skipped;
        summaryLines.push(`[${res.status.toUpperCase()}] ${res.suiteName} (${res.passed}/${res.total})`);
        if (res.failureDetails.length > 0) {
          failureDetails.push(...res.failureDetails.map((d) => `${res.suiteId}: ${d}`));
        }
      }

      return {
        id: `tst_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        suiteId: suite.id,
        suiteName: suite.name,
        category: suite.category,
        status: failed === 0 ? 'passed' : passed > 0 ? 'partial' : 'failed',
        total,
        passed,
        failed,
        skipped,
        durationMs: Math.round(performance.now() - start),
        executedAt: Date.now(),
        executedBy,
        failureDetails: failureDetails.slice(0, 20),
        outputSummary: summaryLines.join('\n'),
      };
    }
    default:
      return null;
  }
}

/**
 * Syncs any buffered pre-boot errorReports from `systemManagementApi` into the Repair Engine.
 */
function syncExistingTelemetryBuffer(): void {
  const snapshot = getSystemTelemetrySnapshot();
  const state = getRepairStateSnapshot();
  for (const r of snapshot.errorReports) {
    const alreadyPresent = state.errors.some(
      (e) => e.code === r.code && e.exactSource === r.source && e.message === r.message
    );
    if (!alreadyPresent) {
      ingestRepairError({
        category: r.category,
        severity: r.severity,
        code: r.code,
        message: r.message,
        source: r.source,
        platform: r.platform,
        appVersion: r.appVersion,
      });
    }
  }
}

// ---------------------------------------------------------------------------
// ROUTER DEFINITION (/api/v1/admin/repair)
// ---------------------------------------------------------------------------
export const repairAssistantAdminRouter = Router();
repairAssistantAdminRouter.use(requireSuperAdmin);

repairAssistantAdminRouter.get('/overview', async (_req: Request, res: Response) => {
  syncExistingTelemetryBuffer();
  const st = getRepairStateSnapshot();
  const telemetry = getSystemTelemetrySnapshot();
  const health = await runRealHealthCheck();
  const firestoreSvc = health.services.find((s) => s.key === 'firestore');
  const firebaseConnected = firestoreSvc?.status === 'CONNECTED';
  const modules = buildModuleHealthMatrix({ firebaseConnected, isOnline: true });

  const CLOSED_STATUSES = new Set<RepairErrorStatus>([
    'Resolved',
    'Fix Successful',
    'Fixed and Verified',
    'Ignored With Reason',
  ]);
  const unresolved = st.errors.filter((e) => !CLOSED_STATUSES.has(e.status));
  const minorCount = unresolved.filter((e) => e.severity === 'MINOR').length;
  const moderateCount = unresolved.filter((e) => e.severity === 'MODERATE').length;
  const criticalCount = unresolved.filter((e) => e.severity === 'CRITICAL').length;
  const fixedVerifiedCount = st.errors.filter(
    (e) =>
      e.status === 'Resolved' ||
      e.status === 'Fix Successful' ||
      e.status === 'Fixed and Verified'
  ).length;
  const failedFixesCount = st.patches.filter(
    (p) => p.approvalStatus === 'failed' || p.approvalStatus === 'rolled_back'
  ).length;
  const modulesWithProblems = modules.filter(
    (m) => m.status === 'Error Detected' || m.status === 'Degraded'
  ).length;

  res.json({
    success: true,
    checkedAt: Date.now(),
    summary: {
      totalDetected: st.errors.length,
      unresolvedCount: unresolved.length,
      minorCount,
      moderateCount,
      criticalCount,
      fixedVerifiedCount,
      failedFixesCount,
      modulesWithProblems,
      totalModulesTracked: modules.length,
      notificationsUnreadCount: st.notifications.filter((n) => !n.read).length,
      apiHealth: health.services.find((s) => s.key === 'website_api')?.status || 'HEALTHY',
      firebaseHealth: firestoreSvc?.status || 'NOT CONNECTED',
      syncHealth: health.services.find((s) => s.key === 'background_sync')?.status || 'PENDING',
    },
    httpStatusCounts: telemetry.httpStatusCounts,
    geminiUsage: st.geminiUsage,
    supportedFreeModels: FREE_TIER_GEMINI_MODELS,
    lastSecurityScan: st.lastSecurityScan,
    recentNotifications: st.notifications.slice(0, 10),
    recentTestRuns: st.testRuns.slice(0, 8),
  });
});

repairAssistantAdminRouter.get('/errors', (req: Request, res: Response) => {
  syncExistingTelemetryBuffer();
  const st = getRepairStateSnapshot();
  const severity = String(req.query.severity || 'ALL').toUpperCase();
  const status = String(req.query.status || 'ALL');
  const sourceType = String(req.query.sourceType || 'ALL');
  const q = String(req.query.q || '').trim().toLowerCase();

  let filtered = [...st.errors];
  if (severity !== 'ALL') {
    filtered = filtered.filter((e) => e.severity === severity);
  }
  if (status === 'UNRESOLVED') {
    filtered = filtered.filter(
      (e) =>
        e.status !== 'Resolved' &&
        e.status !== 'Fix Successful' &&
        e.status !== 'Fixed and Verified' &&
        e.status !== 'Ignored With Reason'
    );
  } else if (status !== 'ALL') {
    filtered = filtered.filter((e) => e.status === status);
  }
  if (sourceType !== 'ALL') {
    filtered = filtered.filter((e) => e.sourceType === sourceType);
  }
  if (q) {
    filtered = filtered.filter(
      (e) =>
        e.id.toLowerCase().includes(q) ||
        e.name.toLowerCase().includes(q) ||
        e.message.toLowerCase().includes(q) ||
        e.affectedApkTool.toLowerCase().includes(q) ||
        e.affectedModule.toLowerCase().includes(q) ||
        e.exactSource.toLowerCase().includes(q)
    );
  }

  filtered.sort((a, b) => b.priorityScore - a.priorityScore || b.lastSeenAt - a.lastSeenAt);

  res.json({
    success: true,
    totalCount: st.errors.length,
    errors: filtered,
    patches: st.patches,
    analyses: st.analyses.slice(0, 40),
  });
});

repairAssistantAdminRouter.get('/errors/:id', (req: Request, res: Response) => {
  const actor = getAdminActor(req);
  const st = getRepairStateSnapshot();
  const err = st.errors.find((e) => e.id === req.params.id);
  if (!err) {
    return res.status(404).json({ success: false, error: 'Error record not found.' });
  }

  appendRepairAuditLog({
    action: 'ERROR_VIEWED',
    adminUid: actor.uid,
    adminEmail: actor.email,
    targetId: err.id,
    summary: `Viewed diagnostics and 10-point impact for ${err.id} (${err.name})`,
  });

  const relatedAnalyses = st.analyses.filter((a) => a.errorIds.includes(err.id));
  const relatedPatches = st.patches.filter((p) => p.errorId === err.id);

  res.json({
    success: true,
    errorRecord: err,
    analyses: relatedAnalyses,
    patches: relatedPatches,
  });
});

repairAssistantAdminRouter.post('/errors/:id/status', (req: Request, res: Response) => {
  const actor = getAdminActor(req);
  const status = String(req.body?.status || '') as RepairErrorStatus;
  const allowed: RepairErrorStatus[] = [
    'Open',
    'New',
    'Diagnosing',
    'Investigating',
    'Diagnosis Required',
    'Fix Available',
    'Approval Required',
    'Fix In Progress',
    'Fix Successful',
    'Fixed and Verified',
    'Fix Failed',
    'Partially Fixed',
    'Verification Failed',
    'Manual Fix Required',
    'Manual Intervention Required',
    'Ignored With Reason',
    'Resolved',
  ];
  if (!allowed.includes(status)) {
    return res.status(400).json({ success: false, error: 'Invalid status value.' });
  }
  const updated = updateRepairErrorStatus(req.params.id, status, actor);
  if (!updated) {
    return res.status(404).json({ success: false, error: 'Error record not found.' });
  }
  res.json({ success: true, errorRecord: updated });
});

repairAssistantAdminRouter.post('/errors/:id/ignore', (req: Request, res: Response) => {
  const actor = getAdminActor(req);
  const reason = String(req.body?.reason || '').trim();
  const result = ignoreRepairError(req.params.id, reason, actor);
  if (!result.ok) {
    return res.status(result.error?.includes('not found') ? 404 : 400).json({
      success: false,
      error: result.error,
    });
  }
  res.json({ success: true, errorRecord: result.errorRecord });
});

repairAssistantAdminRouter.delete('/errors/:id', (req: Request, res: Response) => {
  const actor = getAdminActor(req);
  const result = deleteOldRepairErrorReport(req.params.id, actor);
  if (!result.ok) {
    return res.status(result.error?.includes('not found') ? 404 : 400).json({
      success: false,
      error: result.error,
    });
  }
  res.json({ success: true });
});

/**
 * Real diagnostic sweep of server telemetry, health probes, database indexes, and security rules.
 * Never fabricates errors — only records genuine detected failures.
 */
repairAssistantAdminRouter.post('/errors/scan', async (_req: Request, res: Response) => {
  syncExistingTelemetryBuffer();
  const [health, indexes, pkgAudit] = await Promise.all([
    runRealHealthCheck(),
    Promise.resolve(inspectDatabaseIndexes()),
    inspectPackages(false),
  ]);

  const newlyDetected: string[] = [];
  for (const svc of health.services) {
    if (svc.status === 'ERROR') {
      const rec = ingestRepairError({
        category:
          svc.key === 'firebase_auth'
            ? 'auth'
            : svc.key === 'firestore'
            ? 'firebase'
            : svc.key === 'firebase_storage'
            ? 'storage'
            : 'api',
        severity: svc.key === 'firebase_auth' || svc.key === 'firestore' ? 'critical' : 'high',
        code: `SERVICE_${svc.key.toUpperCase()}_ERROR`,
        message: svc.detail,
        source: `health_probe:${svc.key}`,
        platform: 'server',
        appVersion: pkgAudit.appVersion || '2.5.0',
        moduleHint: svc.key,
        toolHint: svc.name,
      });
      newlyDetected.push(rec.id);
    }
  }

  if (!indexes.configValid) {
    const rec = ingestRepairError({
      category: 'database',
      severity: 'critical',
      code: 'FIRESTORE_INDEX_JSON_INVALID',
      message: 'firestore.indexes.json could not be parsed cleanly.',
      source: 'database_index_inspector',
      platform: 'server',
      appVersion: pkgAudit.appVersion || '2.5.0',
      moduleHint: 'firestore',
      toolHint: 'Firestore Database Indexes',
    });
    newlyDetected.push(rec.id);
  }

  const st = getRepairStateSnapshot();
  res.json({
    success: true,
    scannedAt: Date.now(),
    detectedInSweep: newlyDetected.length,
    totalErrors: st.errors.length,
    errors: st.errors,
  });
});

// ---------------------------------------------------------------------------
// GEMINI AI ON-DEMAND ANALYSIS ENDPOINT
// ---------------------------------------------------------------------------
repairAssistantAdminRouter.post('/ai/analyze', async (req: Request, res: Response) => {
  const actor = getAdminActor(req);
  const action = String(req.body?.action || 'analyze_error') as GeminiRepairAction;
  const validActions: GeminiRepairAction[] = [
    'analyze_error',
    'analyze_multiple',
    'explain_error',
    'find_root_cause',
    'explain_impact',
    'recommend_solution',
    'generate_fix_code',
    'review_proposed_fix',
  ];
  if (!validActions.includes(action)) {
    return res.status(400).json({ success: false, error: 'Unsupported AI repair action.' });
  }

  const errorIds = Array.isArray(req.body?.errorIds)
    ? req.body.errorIds.map((x: any) => String(x)).slice(0, 12)
    : [];
  const model = req.body?.model as GeminiFreeTierModel | undefined;
  const targetFile = req.body?.targetFile ? String(req.body.targetFile) : null;
  const proposedCode = typeof req.body?.proposedCode === 'string' ? req.body.proposedCode : null;
  const forceFresh = Boolean(req.body?.forceFresh);

  const result = await analyzeWithGeminiOnDemand({
    action,
    model,
    errorIds,
    targetFile,
    proposedCode,
    forceFresh,
    adminActor: actor,
  });

  if (!result.ok) {
    const httpStatus =
      result.errorCode === 'GEMINI_QUOTA_EXCEEDED'
        ? 429
        : result.errorCode === 'NO_ERRORS_SELECTED'
        ? 400
        : result.errorCode === 'GEMINI_NOT_CONFIGURED'
        ? 503
        : 502;
    res.locals.skipBackendFaultTelemetry = true;
    return res.status(httpStatus).json({
      success: false,
      errorCode: result.errorCode,
      error: result.error,
      usage: result.usage,
    });
  }

  res.json({
    success: true,
    analysis: result.analysis,
    usage: result.usage,
  });
});

repairAssistantAdminRouter.post('/ai/settings', (req: Request, res: Response) => {
  const actor = getAdminActor(req);
  const selectedModel = String(req.body?.selectedModel || '') as GeminiFreeTierModel;
  const out = updateGeminiServerSettings({ selectedModel, adminActor: actor });
  if (!out.ok) {
    return res.status(400).json({ success: false, error: out.error, usage: out.usage });
  }
  res.json({ success: true, usage: out.usage });
});

repairAssistantAdminRouter.post('/ai/test-connection', async (req: Request, res: Response) => {
  const actor = getAdminActor(req);
  const out = await testGeminiServerConnection(actor);
  const status = out.ok
    ? 200
    : out.errorCode === 'GEMINI_NOT_CONFIGURED'
    ? 503
    : out.errorCode === 'GEMINI_QUOTA_EXCEEDED'
    ? 429
    : 502;
  if (!out.ok) {
    res.locals.skipBackendFaultTelemetry = true;
  }
  res.status(status).json({
    success: out.ok,
    message: out.message,
    errorCode: out.errorCode,
    usage: out.usage,
  });
});

// ---------------------------------------------------------------------------
// SAFE AUTO-FIX WORKFLOW & MANUAL CODE REPAIR / PATCHING
// ---------------------------------------------------------------------------
repairAssistantAdminRouter.post('/fix/evaluate', (req: Request, res: Response) => {
  const errorId = String(req.body?.errorId || '').trim();
  if (!errorId) {
    return res.status(400).json({ success: false, error: 'errorId is required.' });
  }
  const evalRes = evaluateSafeAutoFixWorkflow(errorId);
  if (!evalRes.ok) {
    return res.status(404).json({ success: false, error: 'Error record not found.' });
  }
  res.json({ success: true, ...evalRes });
});

function getVerificationSuitesForError(affectedModule: string, sourceType: string): string[] {
  const suites = new Set<string>(['unit_repair_system']);
  if (affectedModule === 'pdf_generation' || affectedModule === 'invoice_maker') {
    suites.add('unit_receipt_math');
  }
  if (affectedModule === 'khet-jotai' || affectedModule === 'car-booking') {
    suites.add('unit_khet_car');
  }
  if (
    affectedModule === 'offline_sync' ||
    affectedModule === 'firestore' ||
    sourceType === 'offline_online_sync'
  ) {
    suites.add('database_offline_sync');
    suites.add('security_rules_lint');
  }
  if (affectedModule === 'express_api' || sourceType === 'http_5xx') {
    suites.add('unit_error_system');
  }
  return Array.from(suites);
}

repairAssistantAdminRouter.post('/fix/auto', async (req: Request, res: Response) => {
  const actor = getAdminActor(req);
  const errorId = String(req.body?.errorId || '').trim();
  const adminApproved = Boolean(req.body?.adminApproved);
  const confirmSecuritySensitive = Boolean(req.body?.confirmSecuritySensitive);

  if (!errorId) {
    return res.status(400).json({ success: false, error: 'errorId is required.' });
  }

  const out = await executeSafeAutoFix({
    errorId,
    adminApproved,
    confirmSecuritySensitive,
    adminActor: actor,
    runTestVerification: async (affectedModule, sourceType, adminEmail) => {
      const suiteIds = getVerificationSuitesForError(affectedModule, sourceType);
      const summary: Array<{ suiteId: string; status: string; passed: number; total: number }> = [];
      for (const sid of suiteIds) {
        const runRes = await runSingleSuite(sid, adminEmail);
        if (runRes) {
          recordTestRunResult(runRes, actor);
          summary.push({
            suiteId: runRes.suiteId,
            status: runRes.status,
            passed: runRes.passed,
            total: runRes.total,
          });
        }
      }
      return summary;
    },
  });

  if (!out.ok) {
    return res.status(out.result.rolledBack ? 422 : 400).json({
      success: false,
      error: out.error || out.result.summary,
      result: out.result,
    });
  }

  res.json({ success: true, result: out.result });
});

repairAssistantAdminRouter.post('/fix/save-patch', async (req: Request, res: Response) => {
  const actor = getAdminActor(req);
  const filePath = String(req.body?.filePath || '').trim();
  const suggestedCode = typeof req.body?.suggestedCode === 'string' ? req.body.suggestedCode : '';
  if (!filePath || !suggestedCode) {
    return res.status(400).json({ success: false, error: 'filePath and suggestedCode are required.' });
  }

  const saved = await savePatchProposal({
    patchId: req.body?.patchId ? String(req.body.patchId) : undefined,
    errorId: req.body?.errorId ? String(req.body.errorId) : null,
    filePath,
    componentOrFunction: req.body?.componentOrFunction ? String(req.body.componentOrFunction) : undefined,
    targetLines: req.body?.targetLines ? String(req.body.targetLines) : undefined,
    explanation: req.body?.explanation ? String(req.body.explanation) : undefined,
    suggestedCode,
    dependenciesAffected: Array.isArray(req.body?.dependenciesAffected)
      ? req.body.dependenciesAffected.map(String)
      : undefined,
    configChangesNeeded: req.body?.configChangesNeeded ? String(req.body.configChangesNeeded) : undefined,
    sideEffectsWarning: req.body?.sideEffectsWarning ? String(req.body.sideEffectsWarning) : undefined,
    adminActor: actor,
  });

  if (!saved.ok) {
    return res.status(400).json({ success: false, error: saved.error });
  }
  res.json({ success: true, patch: saved.patch });
});

repairAssistantAdminRouter.post('/fix/apply', async (req: Request, res: Response) => {
  const actor = getAdminActor(req);
  const patchId = String(req.body?.patchId || '').trim();
  const adminApproved = Boolean(req.body?.adminApproved);
  const confirmSecuritySensitive = Boolean(req.body?.confirmSecuritySensitive);
  const runTypecheckVerify = req.body?.runTypecheckVerify !== false;
  const reason = req.body?.reason ? String(req.body.reason) : undefined;

  if (!patchId) {
    return res.status(400).json({ success: false, error: 'patchId is required.' });
  }

  const result = await applyApprovedPatch({
    patchId,
    adminApproved,
    confirmSecuritySensitive,
    runTypecheckVerify,
    reason,
    adminActor: actor,
  });

  if (!result.ok) {
    return res.status(result.rolledBack ? 422 : 400).json({
      success: false,
      error: result.error,
      patch: result.patch,
      backup: result.backup,
      rolledBack: result.rolledBack || false,
    });
  }

  res.json({
    success: true,
    patch: result.patch,
    backup: result.backup,
    rolledBack: false,
  });
});

repairAssistantAdminRouter.post('/fix/rollback', async (req: Request, res: Response) => {
  const actor = getAdminActor(req);
  const backupId = String(req.body?.backupId || '').trim();
  if (!backupId) {
    return res.status(400).json({ success: false, error: 'backupId is required.' });
  }
  const result = await rollbackBackupCheckpoint({
    backupId,
    reason: req.body?.reason ? String(req.body.reason) : undefined,
    adminActor: actor,
  });
  if (!result.ok) {
    return res.status(400).json({ success: false, error: result.error });
  }
  res.json({ success: true, backup: result.backup });
});

// ---------------------------------------------------------------------------
// SECURE CODE EXPLORER, DIFF VIEWER & VALIDATOR
// ---------------------------------------------------------------------------
repairAssistantAdminRouter.get('/code/files', (_req: Request, res: Response) => {
  const files = listSafeWorkspaceFiles();
  res.json({ success: true, files });
});

repairAssistantAdminRouter.get('/code/file', (req: Request, res: Response) => {
  const relPath = String(req.query.path || '').trim();
  const read = readSafeWorkspaceFile(relPath);
  if (!read.ok) {
    return res.status(400).json({ success: false, error: read.error });
  }
  const st = getRepairStateSnapshot();
  const fileHistory = st.codeHistory.filter((h) => h.filePath === read.filePath).slice(0, 25);
  res.json({
    success: true,
    ...read,
    history: fileHistory,
  });
});

repairAssistantAdminRouter.post('/code/search', (req: Request, res: Response) => {
  const query = String(req.body?.query || '').trim();
  const hits = searchSafeWorkspaceCode(query, 80);
  res.json({ success: true, hits });
});

repairAssistantAdminRouter.post('/code/diff', (req: Request, res: Response) => {
  const filePath = String(req.body?.filePath || '').trim();
  const proposedCode = typeof req.body?.proposedCode === 'string' ? req.body.proposedCode : '';
  const read = readSafeWorkspaceFile(filePath);
  if (!read.ok || read.content === undefined) {
    return res.status(400).json({ success: false, error: read.error || 'File unavailable.' });
  }
  const diff = computeLineDiff(read.content, proposedCode);
  const addedCount = diff.filter((d) => d.type === 'added').length;
  const removedCount = diff.filter((d) => d.type === 'removed').length;
  res.json({
    success: true,
    filePath: read.filePath,
    addedCount,
    removedCount,
    diff,
  });
});

repairAssistantAdminRouter.post('/code/validate', async (req: Request, res: Response) => {
  const filePath = String(req.body?.filePath || '').trim();
  const proposedCode = typeof req.body?.proposedCode === 'string' ? req.body.proposedCode : '';
  const runProjectTypecheck = Boolean(req.body?.runProjectTypecheck);

  const check = readSafeWorkspaceFile(filePath);
  if (!check.ok) {
    return res.status(400).json({ success: false, error: check.error });
  }

  const validation = await validateProposedCode(check.filePath, proposedCode, runProjectTypecheck);
  res.json({ success: true, validation });
});

// ---------------------------------------------------------------------------
// INTEGRATED TESTING CENTER
// ---------------------------------------------------------------------------
repairAssistantAdminRouter.get('/tests/suites', (_req: Request, res: Response) => {
  const st = getRepairStateSnapshot();
  res.json({
    success: true,
    suites: TEST_SUITES,
    recentRuns: st.testRuns.slice(0, 30),
  });
});

repairAssistantAdminRouter.post('/tests/run', async (req: Request, res: Response) => {
  const actor = getAdminActor(req);
  const suiteId = String(req.body?.suiteId || '').trim();
  const result = await runSingleSuite(suiteId, actor.email);
  if (!result) {
    return res.status(404).json({ success: false, error: 'Unknown test suite.' });
  }
  recordTestRunResult(result, actor);
  res.json({ success: true, result });
});

// ---------------------------------------------------------------------------
// MODULE HEALTH, API / FIREBASE / SYNC MONITORS & SECURITY SCANNER
// ---------------------------------------------------------------------------
repairAssistantAdminRouter.get('/modules', async (_req: Request, res: Response) => {
  syncExistingTelemetryBuffer();
  const health = await runRealHealthCheck();
  const firestoreSvc = health.services.find((s) => s.key === 'firestore');
  const modules = buildModuleHealthMatrix({
    firebaseConnected: firestoreSvc?.status === 'CONNECTED',
    isOnline: true,
  });
  res.json({ success: true, modules });
});

repairAssistantAdminRouter.get('/monitors', async (_req: Request, res: Response) => {
  const [health, pkgAudit] = await Promise.all([
    runRealHealthCheck(),
    inspectPackages(false),
  ]);
  const telemetry = getSystemTelemetrySnapshot();
  const indexes = inspectDatabaseIndexes();
  const fbInfo = getFirebaseRuntimeInfo();
  const secLogs = getServerSecurityLogs();
  const st = getRepairStateSnapshot();

  const authSvc = health.services.find((s) => s.key === 'firebase_auth');
  const fsSvc = health.services.find((s) => s.key === 'firestore');
  const stSvc = health.services.find((s) => s.key === 'firebase_storage');
  const fnSvc = health.services.find((s) => s.key === 'cloud_functions');
  const syncSvc = health.services.find((s) => s.key === 'background_sync');

  const durations = telemetry.apiLatencySamples.map((s) => s.durationMs).sort((a, b) => a - b);
  const avgLatencyMs =
    durations.length > 0
      ? Math.round((durations.reduce((a, b) => a + b, 0) / durations.length) * 100) / 100
      : null;

  const total503 = telemetry.httpStatusCounts['503'] || 0;
  const adminIamConfigured = Boolean(
    process.env.GOOGLE_APPLICATION_CREDENTIALS || process.env.FIREBASE_SERVICE_ACCOUNT_JSON
  );

  res.json({
    success: true,
    checkedAt: Date.now(),
    apiMonitor: {
      totalRequestsObserved: telemetry.totalApiRequestsObserved,
      total5xxErrors: telemetry.totalApiErrorsObserved,
      avgLatencyMs,
      uptimeSeconds: health.uptimeSeconds,
      memoryRssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
      httpStatusCounts: telemetry.httpStatusCounts,
      recentApiErrors: telemetry.apiLatencySamples
        .filter((s) => s.statusCode >= 400)
        .slice(-20)
        .reverse(),
      http503Diagnostics: {
        observed503Count: total503,
        adminIamConfigured,
        explanation: adminIamConfigured
          ? 'Firebase Admin IAM credentials detected in runtime.'
          : 'No service-account JSON detected in preview runtime: routes requiring Firebase Admin IAM (`ADMIN_IAM_UNAVAILABLE`, e.g. Admin Auth user listing or feedback Admin SDK writes) return HTTP 503 truthfully unless Cloud credentials/IAM are attached.',
        guidance: [
          'Core Express calendar, health, telemetry, and AI Repair endpoints verify tokens using Google RS256 public certs without needing Admin IAM.',
          'For full Cloud IAM Admin user-lookup, configure GCP Application Default Credentials or service account permissions.',
        ],
      },
    },
    firebaseMonitor: {
      projectId: fbInfo.projectId,
      databaseId: fbInfo.databaseId,
      auth: {
        status: authSvc?.status || 'UNKNOWN',
        detail: authSvc?.detail || '',
        latencyMs: authSvc?.latencyMs ?? null,
      },
      firestore: {
        status: fsSvc?.status || 'NOT CONNECTED',
        detail: fsSvc?.detail || '',
        latencyMs: fsSvc?.latencyMs ?? null,
        compositeIndexesCount: indexes.totalCompositeIndexes,
        missingIndexCount: indexes.runtimeMissingIndexErrors,
      },
      storage: {
        status: stSvc?.status || 'NOT CONNECTED',
        pendingUpgrade: stSvc?.status !== 'CONNECTED',
        detail:
          stSvc?.status === 'CONNECTED'
            ? stSvc.detail
            : `Pending Upgrade / Not Provisioned: ${stSvc?.detail || 'Firebase Storage requires bucket activation / Blaze plan.'}`,
        latencyMs: stSvc?.latencyMs ?? null,
      },
      cloudFunctions: {
        status: fnSvc?.status || 'DISABLED',
        detail: fnSvc?.detail || 'Not deployed / disabled',
        latencyMs: fnSvc?.latencyMs ?? null,
      },
      securityRules: {
        firestoreRulesPresent: fs.existsSync(path.resolve(WORKSPACE_ROOT, 'firestore.rules')),
        storageRulesPresent: fs.existsSync(path.resolve(WORKSPACE_ROOT, 'storage.rules')),
        lastScan: st.lastSecurityScan,
      },
      uidIsolationStatus: 'Enforced in firestore.rules (isOwner(userId)) & storage.rules',
      permanentDeletionLockStatus:
        'Tombstone anti-resurrection + PERMANENT_DELETE queue priority enforced in offlineRoomDb & recycleBinEngine',
    },
    syncIntegrityMonitor: {
      serverSyncStatus: syncSvc?.status || 'PENDING',
      serverSyncDetail: syncSvc?.detail || '',
      latestClientPerf: telemetry.clientPerfSnapshots[0] || null,
      syncErrorsRecorded: st.errors.filter(
        (e) => e.sourceType === 'offline_online_sync' || e.sourceType === 'local_db_room'
      ).length,
      supportedSyncStates: [
        'Pending',
        'Waiting for Internet',
        'Syncing',
        'Sync Failed',
        'Synced',
        'Deletion Pending',
        'Deletion Confirmed',
      ],
    },
    dependencyMonitor: {
      appVersion: pkgAudit.appVersion,
      nodeVersion: pkgAudit.nodeVersion,
      totalDependencies: pkgAudit.totalDependencies,
      outdatedCount: pkgAudit.outdatedCount,
      vulnerabilities: pkgAudit.vulnerabilities,
    },
    recentSecurityLogsCount: secLogs.length,
  });
});

repairAssistantAdminRouter.post('/security/scan', async (req: Request, res: Response) => {
  const actor = getAdminActor(req);
  const result = await runRealSecurityAudit(actor);
  res.json({ success: true, scan: result });
});

// ---------------------------------------------------------------------------
// BACKUPS, NOTIFICATIONS, GEMINI USAGE & AUDIT LOGS
// ---------------------------------------------------------------------------
repairAssistantAdminRouter.get('/backups', (_req: Request, res: Response) => {
  const st = getRepairStateSnapshot();
  res.json({
    success: true,
    backups: st.backups,
    codeHistory: st.codeHistory.slice(0, 60),
    patches: st.patches,
  });
});

repairAssistantAdminRouter.get('/notifications', (_req: Request, res: Response) => {
  const st = getRepairStateSnapshot();
  res.json({
    success: true,
    unreadCount: st.notifications.filter((n) => !n.read).length,
    notifications: st.notifications,
  });
});

repairAssistantAdminRouter.post('/notifications/:id/read', (req: Request, res: Response) => {
  const updated = markRepairNotificationRead(req.params.id);
  if (!updated) {
    return res.status(404).json({ success: false, error: 'Notification not found.' });
  }
  res.json({ success: true, notification: updated });
});

repairAssistantAdminRouter.post('/notifications/read-all', (_req: Request, res: Response) => {
  const cleared = markAllRepairNotificationsRead();
  res.json({ success: true, cleared });
});

repairAssistantAdminRouter.get('/audit-logs', (_req: Request, res: Response) => {
  const st = getRepairStateSnapshot();
  res.json({
    success: true,
    auditLogs: st.auditLogs,
    geminiUsage: st.geminiUsage,
  });
});
