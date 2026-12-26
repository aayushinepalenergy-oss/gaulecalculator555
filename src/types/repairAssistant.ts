/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Shared Types for AI Repair Assistant & Error Management System
 */

export type RepairSeverity = 'MINOR' | 'MODERATE' | 'CRITICAL';

export type RepairErrorStatus =
  | 'Open'
  | 'New'
  | 'Diagnosing'
  | 'Investigating'
  | 'Diagnosis Required'
  | 'Fix Available'
  | 'Approval Required'
  | 'Fix In Progress'
  | 'Fix Successful'
  | 'Fixed and Verified'
  | 'Fix Failed'
  | 'Partially Fixed'
  | 'Verification Failed'
  | 'Manual Fix Required'
  | 'Manual Intervention Required'
  | 'Ignored With Reason'
  | 'Resolved';

export type FixAvailabilityStatus =
  | 'Fix Available'
  | 'Diagnosis Required'
  | 'Approval Required'
  | 'Fix In Progress'
  | 'Fix Successful'
  | 'Fix Failed'
  | 'Partially Fixed'
  | 'Verification Failed'
  | 'Manual Fix Required';

export type RepairSourceType =
  | 'android_apk_runtime'
  | 'android_webview'
  | 'javascript_ts'
  | 'react_component'
  | 'express_api'
  | 'http_4xx'
  | 'http_5xx'
  | 'firebase_auth'
  | 'firestore'
  | 'firebase_storage'
  | 'cloud_functions'
  | 'local_db_indexeddb'
  | 'local_db_room'
  | 'offline_online_sync'
  | 'pdf_generation'
  | 'invoice_maker'
  | 'printing_bluetooth'
  | 'calculator_module'
  | 'background_task'
  | 'service_worker'
  | 'build_dependency';

export interface ErrorOccurrenceEntry {
  id: string;
  timestamp: number;
  platform: 'web' | 'android' | 'server';
  httpStatus?: number | null;
  context: string;
  message: string;
  stackSnippet?: string;
}

export interface PlainLanguageImpactSummary {
  isMinorSafe: boolean;
  canIgnoreTemporarily: boolean;
  badgeLabel: string;
  headlineEn: string;
  headlineHi: string;
}

export interface TenPointImpactAnalysis {
  whatHappened: string;
  whyItHappened: string;
  whichToolAffected: string;
  otherToolsAffected: string;
  affectsNormalApkOperation: string;
  affectsUserRecords: string;
  affectsFirebaseSync: string;
  canTemporarilyIgnore: string;
  requiresImmediateRepair: string;
  consequenceIfUnfixed: string;
  impactSummary: string;
  plainLanguageSummary?: PlainLanguageImpactSummary;
}

export interface ManualFixDiagnosis {
  reasonUnavailable: string;
  filePath: string | null;
  componentOrFunction: string;
  codeLocation: string;
  currentProblematicCode: string;
  suggestedCorrectedCode: string;
  explanation: string;
  dependenciesOrConfigRequired: string[];
  requiresApkRebuild: boolean;
  apkRebuildGuidance?: string;
}

export interface SafeAutoFixExecutionResult {
  outcome:
    | 'Fix Successful'
    | 'Fix Failed'
    | 'Partially Fixed'
    | 'Manual Fix Required'
    | 'Approval Required';
  summary: string;
  diagnosisSteps: Array<{
    step: number;
    name: string;
    status: 'done' | 'pending' | 'blocked';
    detail: string;
  }>;
  patch?: PatchProposal | null;
  backup?: BackupCheckpoint | null;
  verificationTests?: Array<{
    suiteId: string;
    status: string;
    passed: number;
    total: number;
  }>;
  manualFixDetails?: ManualFixDiagnosis | null;
  rolledBack?: boolean;
}

export interface RepairErrorRecord {
  id: string;
  fingerprint: string;
  name: string;
  code: string;
  message: string;
  severity: RepairSeverity;
  category: string;
  sourceType: RepairSourceType;
  exactSource: string;
  platform: 'web' | 'android' | 'server';
  httpStatus?: number | null;
  firstSeenAt: number;
  lastSeenAt: number;
  frequency: number;
  occurrences: ErrorOccurrenceEntry[];
  recurrenceCount: number;
  reopenedAfterFix: boolean;
  priorityScore: number;
  affectedApkTool: string;
  affectedModule: string;
  relatedModules: string[];
  candidateFiles: string[];
  rootCause: string;
  userImpact: string;
  dataLossRisk: 'None' | 'Low' | 'Moderate' | 'High';
  securityImpact: 'None' | 'Low' | 'Moderate' | 'High';
  recommendedSolution: string;
  fixAvailability: FixAvailabilityStatus;
  status: RepairErrorStatus;
  impactAnalysis: TenPointImpactAnalysis;
  resolvedAt?: number | null;
  resolvedBy?: string | null;
  ignoreReason?: string | null;
  ignoredAt?: number | null;
  ignoredBy?: string | null;
  lastAiAnalysisId?: string | null;
}

export type GeminiRepairAction =
  | 'analyze_error'
  | 'analyze_multiple'
  | 'explain_error'
  | 'find_root_cause'
  | 'explain_impact'
  | 'recommend_solution'
  | 'generate_fix_code'
  | 'review_proposed_fix';

export type GeminiFreeTierModel =
  | 'gemini-helium'
  | 'gemini-4-hydrogen'
  | 'gemini-3.5-flash-lite';

export interface GeminiAnalysisRecord {
  id: string;
  action: GeminiRepairAction;
  model: GeminiFreeTierModel;
  errorIds: string[];
  targetFile?: string | null;
  cacheKey: string;
  cached: boolean;
  createdAt: number;
  requestedBy: string;
  summary: string;
  rootCause?: string;
  userImpact?: string;
  recommendedSolution?: string;
  suggestedFile?: string;
  suggestedCode?: string;
  sideEffects?: string;
  reviewNotes?: string;
  rawMarkdown: string;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
}

export interface GeminiUsageStats {
  apiConfigured: boolean;
  connectionStatus: 'Configured (Ready)' | 'Not Configured' | 'Quota Exceeded' | 'API Error';
  selectedModel: GeminiFreeTierModel;
  supportedFreeModels: GeminiFreeTierModel[];
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  cachedHits: number;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  quotaErrors: number;
  lastRequestAt: number | null;
  lastError: string | null;
  rateLimitNote: string;
}

export interface DiffLine {
  type: 'unchanged' | 'added' | 'removed';
  oldLineNo: number | null;
  newLineNo: number | null;
  content: string;
}

export interface CodeValidationResult {
  valid: boolean;
  syntaxOk: boolean;
  typescriptOk: boolean | null;
  securityIssues: Array<{ severity: RepairSeverity; message: string; line?: number }>;
  syntaxError?: string | null;
  tscOutput?: string | null;
  checkedAt: number;
}

export interface PatchProposal {
  id: string;
  errorId?: string | null;
  filePath: string;
  componentOrFunction: string;
  targetLines: string;
  explanation: string;
  originalCode: string;
  suggestedCode: string;
  dependenciesAffected: string[];
  configChangesNeeded: string;
  sideEffectsWarning: string;
  securitySensitive: boolean;
  requiresApkRebuild: boolean;
  approvalStatus: 'draft' | 'validated' | 'approved' | 'applied' | 'rolled_back' | 'failed';
  fixStatus: FixAvailabilityStatus;
  validation?: CodeValidationResult | null;
  backupId?: string | null;
  createdAt: number;
  createdBy: string;
  approvedAt?: number | null;
  approvedBy?: string | null;
  appliedAt?: number | null;
}

export interface BackupCheckpoint {
  id: string;
  patchId?: string | null;
  errorId?: string | null;
  filePath: string;
  previousContent: string;
  proposedContent: string;
  previousSha256: string;
  proposedSha256: string;
  adminUid: string;
  adminEmail: string;
  reason: string;
  createdAt: number;
  rolledBackAt?: number | null;
  rolledBackBy?: string | null;
}

export interface CodeChangeHistoryEntry {
  id: string;
  filePath: string;
  action: 'patch_saved' | 'patch_applied' | 'auto_fix_applied' | 'rollback_executed';
  adminEmail: string;
  backupId?: string | null;
  patchId?: string | null;
  errorId?: string | null;
  reason: string;
  timestamp: number;
}

export type ModuleHealthState =
  | 'Working'
  | 'Degraded'
  | 'Error Detected'
  | 'Offline'
  | 'Not Tested'
  | 'Monitoring Unavailable';

export interface ModuleHealthCard {
  id: string;
  name: string;
  category: string;
  status: ModuleHealthState;
  errorCount: number;
  criticalCount: number;
  lastTestedAt: number | null;
  lastTestPassed: boolean | null;
  primaryFiles: string[];
  dependencies: string[];
  notes: string;
  apkRebuildNote: string;
}

export interface TestSuiteDefinition {
  id: string;
  name: string;
  category:
    | 'unit'
    | 'integration'
    | 'api'
    | 'firebase'
    | 'database'
    | 'offline_sync'
    | 'pdf_export'
    | 'security_rules'
    | 'build'
    | 'regression';
  description: string;
  relatedModules: string[];
}

export interface TestRunResult {
  id: string;
  suiteId: string;
  suiteName: string;
  category: TestSuiteDefinition['category'];
  status: 'passed' | 'failed' | 'partial';
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  durationMs: number;
  executedAt: number;
  executedBy: string;
  failureDetails: string[];
  outputSummary: string;
}

export interface SecurityFinding {
  id: string;
  severity: RepairSeverity;
  area: string;
  title: string;
  filePath: string;
  detail: string;
  remediation: string;
  passed: boolean;
}

export interface AdminRepairNotification {
  id: string;
  dedupeKey: string;
  severity: RepairSeverity;
  title: string;
  message: string;
  errorId?: string | null;
  createdAt: number;
  lastTriggeredAt: number;
  occurrences: number;
  read: boolean;
}

export interface AdminRepairAuditEntry {
  id: string;
  action:
    | 'ERROR_VIEWED'
    | 'AI_ANALYSIS_REQUESTED'
    | 'CODE_GENERATED'
    | 'CODE_EDITED'
    | 'PATCH_APPROVED'
    | 'BACKUP_CREATED'
    | 'PATCH_APPLIED'
    | 'AUTO_FIX_EXECUTED'
    | 'TEST_EXECUTED'
    | 'FIX_VERIFIED'
    | 'ROLLBACK_EXECUTED'
    | 'ERROR_MARKED_RESOLVED'
    | 'ERROR_IGNORED'
    | 'ERROR_REPORT_DELETED'
    | 'GEMINI_SETTINGS_UPDATED'
    | 'SECURITY_SCAN_EXECUTED';
  adminUid: string;
  adminEmail: string;
  targetId?: string | null;
  targetPath?: string | null;
  summary: string;
  timestamp: number;
}
