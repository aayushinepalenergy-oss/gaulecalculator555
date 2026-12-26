/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Tests for GAULE Calculator AI Repair Assistant & Error Management System
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import {
  applyApprovedPatch,
  computeLineDiff,
  deleteOldRepairErrorReport,
  evaluateSafeAutoFixWorkflow,
  executeSafeAutoFix,
  getRepairStateSnapshot,
  ignoreRepairError,
  ingestRepairError,
  redactSensitiveForRepair,
  resolveSafeWorkspacePath,
  rollbackBackupCheckpoint,
  runRealSecurityAudit,
  savePatchProposal,
  setRepairStateFileForTesting,
  testGeminiServerConnection,
  updateGeminiServerSettings,
  updateRepairErrorStatus,
  validateProposedCode,
} from '../server/repairAssistantEngine';
import { repairAssistantAdminRouter } from '../server/repairAssistantApi';
import { apiTelemetryMiddleware, registerRepairErrorSink } from '../server/systemManagementApi';

function createTempStatePath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gaule-repair-test-'));
  return path.join(dir, 'state.json');
}

test('redactSensitiveForRepair strips keys, JWTs, passwords, emails, phones, UIDs and amounts', () => {
  const raw =
    'GEMINI_API_KEY=AIzaSyDummyGoogleKey123456789012345 Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.signature12 password=superSecret99 email user@example.com phone +977 9841234567 users/uid_secret_123 Rs. 45,000';
  const clean = redactSensitiveForRepair(raw);

  assert.equal(clean.includes('AIzaSy'), false);
  assert.equal(clean.includes('superSecret99'), false);
  assert.equal(clean.includes('user@example.com'), false);
  assert.equal(clean.includes('9841234567'), false);
  assert.equal(clean.includes('uid_secret_123'), false);
  assert.equal(clean.includes('45,000'), false);
  assert.equal(clean.includes('[REDACTED'), true);
});

test('ingestRepairError classifies severity, generates 10-point impact, groups duplicates, and detects recurrence', () => {
  const statePath = createTempStatePath();
  setRepairStateFileForTesting(statePath);

  try {
    const first = ingestRepairError({
      category: 'app',
      severity: 'medium',
      code: 'PDF_EXPORT_FAIL',
      message: 'Invoice PDF Export Failed in autoTable render',
      source: 'invoice_maker:pdf',
      platform: 'android',
      appVersion: '2.5.0',
      moduleHint: 'invoice_maker',
      toolHint: 'Invoice Maker',
    });

    assert.equal(first.severity, 'MODERATE');
    assert.equal(first.frequency, 1);
    assert.ok(first.impactAnalysis.whatHappened.includes('Invoice PDF Export Failed'));
    assert.ok(first.impactAnalysis.consequenceIfUnfixed.length > 10);

    const dup = ingestRepairError({
      category: 'app',
      severity: 'medium',
      code: 'PDF_EXPORT_FAIL',
      message: 'Invoice PDF Export Failed in autoTable render',
      source: 'invoice_maker:pdf',
      platform: 'android',
      appVersion: '2.5.0',
      moduleHint: 'invoice_maker',
      toolHint: 'Invoice Maker',
    });

    assert.equal(dup.id, first.id);
    assert.equal(dup.frequency, 2);

    const resolved = updateRepairErrorStatus(first.id, 'Resolved', {
      uid: 'admin_1',
      email: 'gaulecalculator@gmail.com',
    });
    assert.equal(resolved?.status, 'Resolved');

    const reopened = ingestRepairError({
      category: 'app',
      severity: 'medium',
      code: 'PDF_EXPORT_FAIL',
      message: 'Invoice PDF Export Failed in autoTable render',
      source: 'invoice_maker:pdf',
      platform: 'android',
      appVersion: '2.5.0',
      moduleHint: 'invoice_maker',
      toolHint: 'Invoice Maker',
    });

    assert.equal(reopened.id, first.id);
    assert.equal(reopened.reopenedAfterFix, true);
    assert.equal(reopened.recurrenceCount, 1);
    assert.equal(reopened.status, 'Open');

    const crit = ingestRepairError({
      category: 'auth',
      severity: 'critical',
      code: 'HTTP_503',
      message: 'Service Unavailable 503',
      source: 'express_api:POST:/api/v1/feedback',
      platform: 'server',
      appVersion: '2.5.0',
      httpStatus: 503,
    });
    assert.equal(crit.severity, 'CRITICAL');
  } finally {
    setRepairStateFileForTesting(null);
    fs.rmSync(path.dirname(statePath), { recursive: true, force: true });
  }
});

test('plainLanguageSummary distinguishes safe MINOR errors from MODERATE/CRITICAL issues and emits escalation alerts', () => {
  const statePath = createTempStatePath();
  setRepairStateFileForTesting(statePath);

  try {
    const minorErr = ingestRepairError({
      category: 'app',
      severity: 'low',
      code: 'HINT_TOOLTIP_ALIGN',
      message: 'Minor helper text alignment issue on date picker label',
      source: 'general:ui_label',
      platform: 'web',
      appVersion: '2.5.0',
      moduleHint: 'general',
      toolHint: 'General Calculator',
    });

    assert.equal(minorErr.severity, 'MINOR');
    assert.ok(minorErr.impactAnalysis.plainLanguageSummary);
    assert.equal(minorErr.impactAnalysis.plainLanguageSummary?.isMinorSafe, true);
    assert.equal(minorErr.impactAnalysis.plainLanguageSummary?.canIgnoreTemporarily, true);
    assert.match(minorErr.impactAnalysis.plainLanguageSummary?.headlineHi || '', /chhota/i);

    const modErr = ingestRepairError({
      category: 'app',
      severity: 'medium',
      code: 'KHET_CALC_WARN',
      message: 'Measurement rounding warning in unit helper',
      source: 'khet_jotai:unit',
      platform: 'web',
      appVersion: '2.5.0',
      moduleHint: 'khet-jotai',
      toolHint: 'Khet Jotai Calculator',
    });
    assert.equal(modErr.severity, 'MODERATE');
    assert.equal(modErr.impactAnalysis.plainLanguageSummary?.isMinorSafe, false);
    assert.equal(modErr.impactAnalysis.plainLanguageSummary?.canIgnoreTemporarily, true);

    // Escalate existing MINOR error to CRITICAL with identical fingerprint inputs
    const escalated = ingestRepairError({
      category: 'app',
      severity: 'critical',
      code: 'HINT_TOOLTIP_ALIGN',
      message: 'Minor helper text alignment issue on date picker label',
      source: 'general:ui_label',
      platform: 'web',
      appVersion: '2.5.0',
      moduleHint: 'general',
      toolHint: 'General Calculator',
    });
    assert.equal(escalated.id, minorErr.id);
    assert.equal(escalated.severity, 'CRITICAL');
    assert.equal(escalated.impactAnalysis.plainLanguageSummary?.isMinorSafe, false);
    assert.equal(escalated.impactAnalysis.plainLanguageSummary?.canIgnoreTemporarily, false);

    const snapshot = getRepairStateSnapshot();
    const escAlert = snapshot.notifications.find((n) =>
      n.title.includes('Severity Escalated (MINOR → CRITICAL)')
    );
    assert.ok(escAlert);
  } finally {
    setRepairStateFileForTesting(null);
    fs.rmSync(path.dirname(statePath), { recursive: true, force: true });
  }
});

test('ignoreRepairError requires a written reason and deleteOldRepairErrorReport protects unresolved errors', () => {
  const statePath = createTempStatePath();
  setRepairStateFileForTesting(statePath);
  const admin = { uid: 'admin_1', email: 'gaulecalculator@gmail.com' };

  try {
    const err = ingestRepairError({
      category: 'app',
      severity: 'low',
      code: 'MINOR_UI_SPACING',
      message: 'Minor spacing offset in settings hint',
      source: 'settings:hint',
      platform: 'web',
      appVersion: '2.5.0',
      moduleHint: 'general',
      toolHint: 'Settings Hint',
    });

    const emptyReason = ignoreRepairError(err.id, '  ', admin);
    assert.equal(emptyReason.ok, false);

    const cannotDeleteOpen = deleteOldRepairErrorReport(err.id, admin);
    assert.equal(cannotDeleteOpen.ok, false);

    const ignored = ignoreRepairError(err.id, 'Cosmetic spacing only; schedule for next UI sweep.', admin);
    assert.equal(ignored.ok, true);
    assert.equal(ignored.errorRecord?.status, 'Ignored With Reason');

    const deleted = deleteOldRepairErrorReport(err.id, admin);
    assert.equal(deleted.ok, true);
    assert.equal(getRepairStateSnapshot().errors.some((e) => e.id === err.id), false);
  } finally {
    setRepairStateFileForTesting(null);
    fs.rmSync(path.dirname(statePath), { recursive: true, force: true });
  }
});

test('resolveSafeWorkspacePath blocks traversal, secret files, and native android patches', () => {
  assert.equal(resolveSafeWorkspacePath('../.env').ok, false);
  assert.equal(resolveSafeWorkspacePath('.env').ok, false);
  assert.equal(resolveSafeWorkspacePath('.env.example').ok, false);
  assert.equal(resolveSafeWorkspacePath('firebase-applet-config.json').ok, false);
  assert.equal(resolveSafeWorkspacePath('android/app/build.gradle.kts').ok, false);

  const safeServer = resolveSafeWorkspacePath('server.ts');
  assert.equal(safeServer.ok, true);
  assert.equal(safeServer.securitySensitive, true);

  const safeTool = resolveSafeWorkspacePath('src/utils/receiptMath.ts');
  assert.equal(safeTool.ok, true);
  assert.equal(safeTool.securitySensitive, false);
  assert.equal(safeTool.requiresApkRebuild, true);
});

test('validateProposedCode catches syntax errors and client secret leaks', async () => {
  const broken = await validateProposedCode(
    'src/utils/receiptMath.ts',
    'export function broken( { return 1;',
    false
  );
  assert.equal(broken.syntaxOk, false);
  assert.equal(broken.valid, false);

  const leak = await validateProposedCode(
    'src/utils/receiptMath.ts',
    'export const key = process.env.GEMINI_API_KEY;\n',
    false
  );
  assert.equal(leak.syntaxOk, true);
  assert.equal(leak.valid, false);
  assert.ok(leak.securityIssues.length > 0);

  const diff = computeLineDiff('const a = 1;\nconst b = 2;', 'const a = 1;\nconst b = 3;');
  assert.ok(diff.some((d) => d.type === 'removed' && d.content === 'const b = 2;'));
  assert.ok(diff.some((d) => d.type === 'added' && d.content === 'const b = 3;'));
});

test('patch save, explicit approval, backup checkpoint, and manual rollback work reliably', async () => {
  const statePath = createTempStatePath();
  setRepairStateFileForTesting(statePath);

  const tempTargetRel = 'src/tests/__tmp_repair_sandbox__.ts';
  const tempTargetAbs = path.resolve(process.cwd(), tempTargetRel);
  const originalSource = 'export const sandboxValue = 1;\n';
  const patchedSource = 'export const sandboxValue = 2;\n';

  fs.writeFileSync(tempTargetAbs, originalSource, 'utf8');

  try {
    const err = ingestRepairError({
      category: 'app',
      severity: 'medium',
      code: 'SANDBOX_BUG',
      message: 'Sandbox value calculation mismatch',
      source: 'unit_sandbox',
      platform: 'web',
      appVersion: '2.5.0',
    });

    const saved = await savePatchProposal({
      errorId: err.id,
      filePath: tempTargetRel,
      componentOrFunction: 'sandboxValue',
      explanation: 'Fix sandbox value constant',
      suggestedCode: patchedSource,
      adminActor: { uid: 'admin_1', email: 'gaulecalculator@gmail.com' },
    });
    assert.equal(saved.ok, true);
    assert.ok(saved.patch);

    const workflow = evaluateSafeAutoFixWorkflow(err.id);
    assert.equal(workflow.ok, true);
    assert.equal(workflow.statusLabel, 'Approval Required');

    // Must reject without explicit approval
    const unapproved = await applyApprovedPatch({
      patchId: saved.patch!.id,
      adminApproved: false,
      runTypecheckVerify: false,
      adminActor: { uid: 'admin_1', email: 'gaulecalculator@gmail.com' },
    });
    assert.equal(unapproved.ok, false);
    assert.equal(fs.readFileSync(tempTargetAbs, 'utf8'), originalSource);

    // Apply with explicit approval
    const applied = await applyApprovedPatch({
      patchId: saved.patch!.id,
      adminApproved: true,
      runTypecheckVerify: false,
      adminActor: { uid: 'admin_1', email: 'gaulecalculator@gmail.com' },
    });
    assert.equal(applied.ok, true);
    assert.ok(applied.backup);
    assert.equal(fs.readFileSync(tempTargetAbs, 'utf8'), patchedSource);

    // Rollback to backup checkpoint
    const rolled = await rollbackBackupCheckpoint({
      backupId: applied.backup!.id,
      reason: 'Verify rollback restores exact original bytes',
      adminActor: { uid: 'admin_1', email: 'gaulecalculator@gmail.com' },
    });
    assert.equal(rolled.ok, true);
    assert.equal(fs.readFileSync(tempTargetAbs, 'utf8'), originalSource);
  } finally {
    if (fs.existsSync(tempTargetAbs)) fs.unlinkSync(tempTargetAbs);
    setRepairStateFileForTesting(null);
    fs.rmSync(path.dirname(statePath), { recursive: true, force: true });
  }
});

test('executeSafeAutoFix handles Manual Fix Required boundaries, Admin Approval gate, Fix Successful, and auto-rollback on failed tests', async () => {
  const statePath = createTempStatePath();
  setRepairStateFileForTesting(statePath);
  const admin = { uid: 'admin_1', email: 'gaulecalculator@gmail.com' };

  const tempTargetRel = 'src/tests/__tmp_autofix_sandbox__.ts';
  const tempTargetAbs = path.resolve(process.cwd(), tempTargetRel);
  const originalSource = 'export const autoFixSample = 10;\n';
  const patchedSource = 'export const autoFixSample = 20;\n';

  fs.writeFileSync(tempTargetAbs, originalSource, 'utf8');

  try {
    // 1. External boundary -> Manual Fix Required with detailed guidance
    const err503 = ingestRepairError({
      category: 'api',
      severity: 'critical',
      code: 'HTTP_503',
      message: 'Backend upstream service returned 503 Service Unavailable',
      source: 'express_api:GET:/api/health',
      platform: 'server',
      appVersion: '2.5.0',
      httpStatus: 503,
    });
    const manualRes = await executeSafeAutoFix({
      errorId: err503.id,
      adminApproved: false,
      adminActor: admin,
    });
    assert.equal(manualRes.result?.outcome, 'Manual Fix Required');
    assert.ok(manualRes.result?.manualFixDetails);
    assert.ok(manualRes.result?.manualFixDetails?.filePath);
    assert.ok(manualRes.result?.manualFixDetails?.dependenciesOrConfigRequired.length > 0);

    // 2. Staged valid patch -> requires explicit approval first, then verifies and succeeds
    const errCode = ingestRepairError({
      category: 'app',
      severity: 'medium',
      code: 'AUTOFIX_SAMPLE_BUG',
      message: 'Sample calculation factor is off by 10',
      source: 'unit_sandbox:autofix',
      platform: 'web',
      appVersion: '2.5.0',
    });
    await savePatchProposal({
      errorId: errCode.id,
      filePath: tempTargetRel,
      componentOrFunction: 'autoFixSample',
      explanation: 'Update autoFixSample to 20',
      suggestedCode: patchedSource,
      adminActor: admin,
    });

    const gate = await executeSafeAutoFix({
      errorId: errCode.id,
      adminApproved: false,
      adminActor: admin,
    });
    assert.equal(gate.result?.outcome, 'Approval Required');
    assert.equal(fs.readFileSync(tempTargetAbs, 'utf8'), originalSource);

    // Approved run with failing test callback -> triggers automatic rollback
    const failRun = await executeSafeAutoFix({
      errorId: errCode.id,
      adminApproved: true,
      adminActor: admin,
      runTestVerification: async () => [
        { suiteId: 'unit_receipt_math', status: 'failed', passed: 0, total: 1 },
      ],
    });
    assert.equal(failRun.result?.outcome, 'Fix Failed');
    assert.equal(failRun.result?.rolledBack, true);
    assert.equal(fs.readFileSync(tempTargetAbs, 'utf8'), originalSource);

    // Re-stage & run approved with passing verification -> Fix Successful
    await savePatchProposal({
      errorId: errCode.id,
      filePath: tempTargetRel,
      componentOrFunction: 'autoFixSample',
      explanation: 'Update autoFixSample to 20 with passing verification',
      suggestedCode: patchedSource,
      adminActor: admin,
    });

    const successRun = await executeSafeAutoFix({
      errorId: errCode.id,
      adminApproved: true,
      adminActor: admin,
      runTestVerification: async () => [
        { suiteId: 'unit_receipt_math', status: 'passed', passed: 5, total: 5 },
      ],
    });
    assert.equal(successRun.ok, true);
    assert.equal(successRun.result?.outcome, 'Fix Successful');
    assert.equal(successRun.result?.rolledBack, false);
    assert.equal(fs.readFileSync(tempTargetAbs, 'utf8'), patchedSource);
  } finally {
    if (fs.existsSync(tempTargetAbs)) fs.unlinkSync(tempTargetAbs);
    setRepairStateFileForTesting(null);
    fs.rmSync(path.dirname(statePath), { recursive: true, force: true });
  }
});

test('repairAssistantAdminRouter rejects unauthenticated (401) and forged token (403) requests', async () => {
  const testApp = express();
  testApp.use(express.json());
  testApp.use('/api/v1/admin/repair', repairAssistantAdminRouter);

  const server = http.createServer(testApp);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const r401 = await fetch(`${baseUrl}/api/v1/admin/repair/overview`);
    assert.equal(r401.status, 401);

    const r401Post = await fetch(`${baseUrl}/api/v1/admin/repair/ai/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'analyze_error', errorIds: ['ERR-0001'] }),
    });
    assert.equal(r401Post.status, 401);

    const r401AutoFix = await fetch(`${baseUrl}/api/v1/admin/repair/fix/auto`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ errorId: 'ERR-0001', adminApproved: false }),
    });
    assert.equal(r401AutoFix.status, 401);

    const r401Settings = await fetch(`${baseUrl}/api/v1/admin/repair/ai/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ selectedModel: 'gemini-4-hydrogen' }),
    });
    assert.equal(r401Settings.status, 401);

    const r401ConnTest = await fetch(`${baseUrl}/api/v1/admin/repair/ai/test-connection`, {
      method: 'POST',
    });
    assert.equal(r401ConnTest.status, 401);

    const r403 = await fetch(`${baseUrl}/api/v1/admin/repair/errors`, {
      headers: { Authorization: 'Bearer forged.invalid' },
    });
    assert.equal(r403.status, 403);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('updateGeminiServerSettings validates models and testGeminiServerConnection handles missing GEMINI_API_KEY honestly', async () => {
  const statePath = createTempStatePath();
  setRepairStateFileForTesting(statePath);
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  const admin = { uid: 'admin_1', email: 'gaulecalculator@gmail.com' };

  try {
    const invalid = updateGeminiServerSettings({
      selectedModel: 'unknown-paid-model' as any,
      adminActor: admin,
    });
    assert.equal(invalid.ok, false);

    const saved = updateGeminiServerSettings({
      selectedModel: 'gemini-4-hydrogen',
      adminActor: admin,
    });
    assert.equal(saved.ok, true);
    assert.equal(saved.usage.selectedModel, 'gemini-4-hydrogen');

    const probe = await testGeminiServerConnection(admin);
    assert.equal(probe.ok, false);
    assert.equal(probe.errorCode, 'GEMINI_NOT_CONFIGURED');
    assert.equal(probe.usage.connectionStatus, 'Not Configured');
  } finally {
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
    setRepairStateFileForTesting(null);
    fs.rmSync(path.dirname(statePath), { recursive: true, force: true });
  }
});

test('runRealSecurityAudit passes workspace rules & client secret hygiene checks', async () => {
  const statePath = createTempStatePath();
  setRepairStateFileForTesting(statePath);
  try {
    const scan = await runRealSecurityAudit({
      uid: 'admin_1',
      email: 'gaulecalculator@gmail.com',
    });
    assert.ok(scan.findings.length >= 4);
    assert.equal(scan.failedCount, 0);
  } finally {
    setRepairStateFileForTesting(null);
    fs.rmSync(path.dirname(statePath), { recursive: true, force: true });
  }
});

test('popup-closed-by-user classifies as benign MINOR and executeSafeAutoFix verifies codebase fixes cleanly', async () => {
  const statePath = createTempStatePath();
  setRepairStateFileForTesting(statePath);
  const admin = { uid: 'admin_1', email: 'gaulecalculator@gmail.com' };

  try {
    const popupErr = ingestRepairError({
      category: 'auth',
      severity: 'high',
      code: 'Object',
      message: '[auth/popup-closed-by-user] Google account selection was cancelled by user.',
      source: 'google_login',
      platform: 'web',
      appVersion: '2.5.0',
    });
    assert.equal(popupErr.severity, 'MINOR');
    assert.equal(popupErr.dataLossRisk, 'None');
    assert.equal(popupErr.impactAnalysis.plainLanguageSummary?.isMinorSafe, true);

    const errAi503 = ingestRepairError({
      category: 'api',
      severity: 'critical',
      code: 'HTTP_503',
      message: 'Express API POST /ai/analyze returned HTTP 503',
      source: 'express_api:POST:/ai/analyze',
      platform: 'server',
      appVersion: '2.5.0',
      httpStatus: 503,
      endpointPath: '/ai/analyze',
    });

    const gate503 = await executeSafeAutoFix({
      errorId: errAi503.id,
      adminApproved: false,
      adminActor: admin,
    });
    assert.equal(gate503.result.outcome, 'Approval Required');
    assert.equal(gate503.result.patch?.filePath, 'src/server/repairAssistantApi.ts');

    const fix503 = await executeSafeAutoFix({
      errorId: errAi503.id,
      adminApproved: true,
      confirmSecuritySensitive: true,
      adminActor: admin,
      runTestVerification: async () => [
        { suiteId: 'unit_error_system', status: 'passed', passed: 6, total: 6 },
      ],
    });
    assert.equal(fix503.ok, true);
    assert.equal(fix503.result.outcome, 'Fix Successful');

    const err429 = ingestRepairError({
      category: 'api',
      severity: 'medium',
      code: 'HTTP_429',
      message: 'Express API GET /repair/overview returned HTTP 429',
      source: 'express_api:GET:/repair/overview',
      platform: 'server',
      appVersion: '2.5.0',
      httpStatus: 429,
      endpointPath: '/repair/overview',
    });

    const gate429 = await executeSafeAutoFix({
      errorId: err429.id,
      adminApproved: false,
      adminActor: admin,
    });
    assert.equal(gate429.result.outcome, 'Approval Required');

    const fix429 = await executeSafeAutoFix({
      errorId: err429.id,
      adminApproved: true,
      confirmSecuritySensitive: true,
      adminActor: admin,
      runTestVerification: async () => [
        { suiteId: 'unit_repair_system', status: 'passed', passed: 10, total: 10 },
      ],
    });
    assert.equal(fix429.ok, true);
    assert.equal(fix429.result.outcome, 'Fix Successful');

    const errReact = ingestRepairError({
      category: 'app',
      severity: 'high',
      code: 'Error',
      message: 'Objects are not valid as a React child (found: object with keys {code, message}).',
      source: 'react_error_boundary',
      platform: 'web',
      appVersion: '2.5.0',
    });

    const gateReact = await executeSafeAutoFix({
      errorId: errReact.id,
      adminApproved: false,
      adminActor: admin,
    });
    assert.equal(gateReact.result.outcome, 'Approval Required');

    const fixReact = await executeSafeAutoFix({
      errorId: errReact.id,
      adminApproved: true,
      confirmSecuritySensitive: false,
      adminActor: admin,
      runTestVerification: async () => [
        { suiteId: 'unit_repair_system', status: 'passed', passed: 10, total: 10 },
      ],
    });
    assert.equal(fixReact.ok, true);
    assert.equal(fixReact.result.outcome, 'Fix Successful');
  } finally {
    setRepairStateFileForTesting(null);
    fs.rmSync(path.dirname(statePath), { recursive: true, force: true });
  }
});

test('apiTelemetryMiddleware ignores responses marked skipBackendFaultTelemetry', async () => {
  const statePath = createTempStatePath();
  setRepairStateFileForTesting(statePath);
  registerRepairErrorSink((input) => ingestRepairError(input));

  const testApp = express();
  testApp.use(apiTelemetryMiddleware);
  testApp.post('/api/v1/admin/repair/ai/analyze', (_req, res) => {
    res.locals.skipBackendFaultTelemetry = true;
    res.status(503).json({ success: false, errorCode: 'GEMINI_NOT_CONFIGURED' });
  });
  testApp.get('/api/v1/admin/boom', (_req, res) => {
    res.status(500).json({ success: false, error: 'Real unexpected crash' });
  });

  const server = http.createServer(testApp);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const rSkip = await fetch(`${baseUrl}/api/v1/admin/repair/ai/analyze`, { method: 'POST' });
    assert.equal(rSkip.status, 503);
    assert.equal(
      getRepairStateSnapshot().errors.some((e) => e.exactSource.includes('/ai/analyze')),
      false
    );

    const rReal = await fetch(`${baseUrl}/api/v1/admin/boom`);
    assert.equal(rReal.status, 500);
    assert.equal(
      getRepairStateSnapshot().errors.some((e) => e.exactSource.includes('/boom')),
      true
    );
  } finally {
    registerRepairErrorSink(null);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    setRepairStateFileForTesting(null);
    fs.rmSync(path.dirname(statePath), { recursive: true, force: true });
  }
});

