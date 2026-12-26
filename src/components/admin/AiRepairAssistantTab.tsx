/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — AI REPAIR ASSISTANT & INTELLIGENT ERROR MANAGEMENT SYSTEM
 *
 * Access strictly verified on backend via `requireSuperAdmin`.
 * Zero Gemini API auto-execution on mount; Gemini executes ONLY when Admin clicks
 * an explicit diagnostic button. API keys are never handled in frontend UI.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  Bell,
  Bot,
  CheckCircle2,
  Code2,
  Eye,
  FileCode2,
  FileDiff,
  FlaskConical,
  LayoutDashboard,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Ban,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { Language } from '../../types';
import { adminRoleManager } from '../../utils/adminRoleManager';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { playSuccessSound, playTapSound } from '../../utils/audio';
import {
  AdminRepairAuditEntry,
  AdminRepairNotification,
  BackupCheckpoint,
  CodeChangeHistoryEntry,
  CodeValidationResult,
  DiffLine,
  GeminiAnalysisRecord,
  GeminiFreeTierModel,
  GeminiRepairAction,
  GeminiUsageStats,
  ModuleHealthCard,
  PatchProposal,
  RepairErrorRecord,
  RepairErrorStatus,
  SafeAutoFixExecutionResult,
  SecurityFinding,
  TestRunResult,
  TestSuiteDefinition,
} from '../../types/repairAssistant';
import {
  GeminiNotificationsAuditPanel,
  ModuleHealthPanel,
  RepairMonitorsPayload,
  SystemMonitorsAndSecurityPanel,
} from './AiRepairMonitorsPanel';

type RepairSubTab =
  | 'overview'
  | 'errors'
  | 'diagnosis'
  | 'editor'
  | 'backups'
  | 'tests'
  | 'modules'
  | 'monitors'
  | 'gemini_audit';

interface OverviewResponse {
  summary: {
    totalDetected: number;
    unresolvedCount: number;
    minorCount: number;
    moderateCount: number;
    criticalCount: number;
    fixedVerifiedCount: number;
    failedFixesCount: number;
    modulesWithProblems: number;
    totalModulesTracked: number;
    notificationsUnreadCount: number;
    apiHealth: string;
    firebaseHealth: string;
    syncHealth: string;
  };
  httpStatusCounts: Record<string, number>;
  geminiUsage: GeminiUsageStats;
  supportedFreeModels: GeminiFreeTierModel[];
  lastSecurityScan: {
    scannedAt: number;
    passedCount: number;
    failedCount: number;
    findings: SecurityFinding[];
  } | null;
  recentNotifications: AdminRepairNotification[];
  recentTestRuns: TestRunResult[];
}

function severityBadge(sev: string): string {
  if (sev === 'CRITICAL') return 'bg-rose-600/25 text-rose-200 border-rose-500/50';
  if (sev === 'MODERATE') return 'bg-amber-500/20 text-amber-200 border-amber-500/45';
  return 'bg-sky-500/15 text-sky-200 border-sky-500/40';
}

function fixStatusBadge(status: string): string {
  if (status === 'Fix Successful' || status === 'Fixed and Verified' || status === 'Resolved') {
    return 'bg-emerald-500/20 text-emerald-200 border-emerald-500/40';
  }
  if (status === 'Fix Failed' || status === 'Verification Failed') {
    return 'bg-rose-500/20 text-rose-200 border-rose-500/45';
  }
  if (status === 'Partially Fixed' || status === 'Manual Intervention Required') {
    return 'bg-amber-600/25 text-amber-200 border-amber-500/45';
  }
  if (status === 'Ignored With Reason') {
    return 'bg-slate-700/70 text-slate-300 border-slate-500/45';
  }
  if (status === 'Fix Available' || status === 'Approval Required') {
    return 'bg-amber-500/20 text-amber-200 border-amber-500/45';
  }
  return 'bg-slate-800 text-slate-300 border-slate-700';
}

export const AiRepairAssistantTab: React.FC<{
  language: Language;
  adminUid: string;
  showToast: (msg: string) => void;
  onUnreadCountSync?: (count: number) => void;
}> = ({ language, adminUid, showToast, onUnreadCountSync }) => {
  const [subTab, setSubTab] = useState<RepairSubTab>('overview');
  const [loading, setLoading] = useState<boolean>(false);

  // Core state
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [errors, setErrors] = useState<RepairErrorRecord[]>([]);
  const [selectedErrorId, setSelectedErrorId] = useState<string | null>(null);
  const [selectedMultiIds, setSelectedMultiIds] = useState<string[]>([]);
  const [errorSearch, setErrorSearch] = useState<string>('');
  const [severityFilter, setSeverityFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  // Diagnosis, AI & Auto-Fix
  const [analyses, setAnalyses] = useState<GeminiAnalysisRecord[]>([]);
  const [patches, setPatches] = useState<PatchProposal[]>([]);
  const [selectedModel, setSelectedModel] = useState<GeminiFreeTierModel>('gemini-helium');
  const [forceFreshAi, setForceFreshAi] = useState<boolean>(false);
  const [aiBusyAction, setAiBusyAction] = useState<string | null>(null);
  const [testingGemini, setTestingGemini] = useState<boolean>(false);
  const [lastAiError, setLastAiError] = useState<string | null>(null);
  const [autoFixEval, setAutoFixEval] = useState<{
    eligible: boolean;
    statusLabel: string;
    steps: Array<{ step: number; name: string; status: 'done' | 'pending' | 'blocked'; detail: string }>;
  } | null>(null);
  const [autoFixBusy, setAutoFixBusy] = useState<boolean>(false);
  const [autoFixResult, setAutoFixResult] = useState<SafeAutoFixExecutionResult | null>(null);
  const [ignoreModalError, setIgnoreModalError] = useState<RepairErrorRecord | null>(null);
  const [ignoreReasonInput, setIgnoreReasonInput] = useState<string>('');
  const [deleteConfirmError, setDeleteConfirmError] = useState<RepairErrorRecord | null>(null);

  // Code Editor & Diff Viewer
  const [workspaceFiles, setWorkspaceFiles] = useState<
    Array<{ path: string; sizeBytes: number; securitySensitive: boolean }>
  >([]);
  const [fileFilter, setFileFilter] = useState<string>('');
  const [codeSearchQuery, setCodeSearchQuery] = useState<string>('');
  const [codeSearchHits, setCodeSearchHits] = useState<
    Array<{ filePath: string; line: number; preview: string }>
  >([]);
  const [activeFilePath, setActiveFilePath] = useState<string>('');
  const [originalCode, setOriginalCode] = useState<string>('');
  const [editedCode, setEditedCode] = useState<string>('');
  const [suggestedCodeCache, setSuggestedCodeCache] = useState<string | null>(null);
  const [fileSecuritySensitive, setFileSecuritySensitive] = useState<boolean>(false);
  const [fileRequiresApkRebuild, setFileRequiresApkRebuild] = useState<boolean>(false);
  const [fileHistory, setFileHistory] = useState<CodeChangeHistoryEntry[]>([]);
  const [diffLines, setDiffLines] = useState<DiffLine[] | null>(null);
  const [diffViewMode, setDiffViewMode] = useState<'side_by_side' | 'unified'>('side_by_side');
  const [validationResult, setValidationResult] = useState<CodeValidationResult | null>(null);
  const [patchExplanation, setPatchExplanation] = useState<string>('');
  const [patchComponent, setPatchComponent] = useState<string>('');
  const [activePatchId, setActivePatchId] = useState<string | null>(null);
  const [securityConfirmChecked, setSecurityConfirmChecked] = useState<boolean>(false);
  const [applyConfirmModal, setApplyConfirmModal] = useState<PatchProposal | null>(null);
  const [autoFixApproveModal, setAutoFixApproveModal] = useState<PatchProposal | null>(null);
  const [rollbackConfirmModal, setRollbackConfirmModal] = useState<BackupCheckpoint | null>(null);
  const codeTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Backups, Tests, Modules, Monitors, Notifications, Audit
  const [backups, setBackups] = useState<BackupCheckpoint[]>([]);
  const [testSuites, setTestSuites] = useState<TestSuiteDefinition[]>([]);
  const [testRuns, setTestRuns] = useState<TestRunResult[]>([]);
  const [runningSuiteId, setRunningSuiteId] = useState<string | null>(null);
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);
  const [modules, setModules] = useState<ModuleHealthCard[]>([]);
  const [monitors, setMonitors] = useState<RepairMonitorsPayload | null>(null);
  const [securityScan, setSecurityScan] = useState<OverviewResponse['lastSecurityScan']>(null);
  const [scanningSecurity, setScanningSecurity] = useState<boolean>(false);
  const [notifications, setNotifications] = useState<AdminRepairNotification[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminRepairAuditEntry[]>([]);

  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;
  const onUnreadCountSyncRef = useRef(onUnreadCountSync);
  onUnreadCountSyncRef.current = onUnreadCountSync;

  const authorizedFetch = useCallback(
    async (url: string, init?: RequestInit) => {
      const token = await adminRoleManager.getFreshAdminAuthToken();
      if (!token) {
        throw new Error('Admin verification token unavailable. Sign in again.');
      }
      const headers = new Headers(init?.headers || {});
      headers.set('Authorization', `Bearer ${token}`);
      if (init?.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      const resp = await fetch(url, { ...init, cache: 'no-store', headers });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        const rawErr = json?.error;
        const errMsg =
          typeof rawErr === 'string'
            ? rawErr
            : typeof rawErr?.message === 'string'
            ? rawErr.message
            : typeof json?.message === 'string'
            ? json.message
            : `HTTP ${resp.status}`;
        const err = new Error(errMsg);
        (err as any).status = resp.status;
        (err as any).payload = json;
        throw err;
      }
      return json;
    },
    []
  );

  const loadAllRepairData = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, errRes, fileRes, testRes, modRes, monRes, bkpRes, ntfRes, audRes] =
        await Promise.all([
          authorizedFetch('/api/v1/admin/repair/overview'),
          authorizedFetch('/api/v1/admin/repair/errors'),
          authorizedFetch('/api/v1/admin/repair/code/files'),
          authorizedFetch('/api/v1/admin/repair/tests/suites'),
          authorizedFetch('/api/v1/admin/repair/modules'),
          authorizedFetch('/api/v1/admin/repair/monitors'),
          authorizedFetch('/api/v1/admin/repair/backups'),
          authorizedFetch('/api/v1/admin/repair/notifications'),
          authorizedFetch('/api/v1/admin/repair/audit-logs'),
        ]);

      setOverview(ov);
      setSecurityScan(ov.lastSecurityScan || null);
      if (ov.geminiUsage?.selectedModel) {
        setSelectedModel(ov.geminiUsage.selectedModel);
      }
      onUnreadCountSyncRef.current?.(ov.summary?.notificationsUnreadCount || 0);

      const errList: RepairErrorRecord[] = errRes.errors || [];
      setErrors(errList);
      setPatches(errRes.patches || []);
      setAnalyses(errRes.analyses || []);
      setSelectedErrorId((prev) =>
        prev && errList.some((e) => e.id === prev) ? prev : errList[0]?.id || null
      );

      setWorkspaceFiles(fileRes.files || []);
      setTestSuites(testRes.suites || []);
      setTestRuns(testRes.recentRuns || []);
      setModules(modRes.modules || []);
      setMonitors(monRes);
      setBackups(bkpRes.backups || []);
      setNotifications(ntfRes.notifications || []);
      setAuditLogs(audRes.auditLogs || []);
    } catch (e: any) {
      showToastRef.current(e?.message || 'Unable to load AI Repair Assistant telemetry');
    } finally {
      setLoading(false);
    }
  }, [authorizedFetch]);

  useEffect(() => {
    void loadAllRepairData();
  }, [loadAllRepairData]);

  const selectedError = useMemo(
    () => errors.find((e) => e.id === selectedErrorId) || null,
    [errors, selectedErrorId]
  );

  const selectedErrorAnalyses = useMemo(
    () =>
      selectedError
        ? analyses.filter((a) => a.errorIds.includes(selectedError.id))
        : [],
    [analyses, selectedError]
  );

  const selectedErrorPatches = useMemo(
    () =>
      selectedError ? patches.filter((p) => p.errorId === selectedError.id) : [],
    [patches, selectedError]
  );

  const filteredErrors = useMemo(() => {
    const q = errorSearch.trim().toLowerCase();
    return errors.filter((e) => {
      if (severityFilter !== 'ALL' && e.severity !== severityFilter) return false;
      if (
        statusFilter === 'UNRESOLVED' &&
        (e.status === 'Resolved' ||
          e.status === 'Fix Successful' ||
          e.status === 'Fixed and Verified' ||
          e.status === 'Ignored With Reason')
      ) {
        return false;
      }
      if (statusFilter !== 'ALL' && statusFilter !== 'UNRESOLVED' && e.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        e.id.toLowerCase().includes(q) ||
        e.name.toLowerCase().includes(q) ||
        e.message.toLowerCase().includes(q) ||
        e.affectedApkTool.toLowerCase().includes(q) ||
        e.exactSource.toLowerCase().includes(q)
      );
    });
  }, [errors, severityFilter, statusFilter, errorSearch]);

  const openFileInEditor = useCallback(
    async (filePath: string, prefillSuggested?: string) => {
      try {
        const res = await authorizedFetch(
          `/api/v1/admin/repair/code/file?path=${encodeURIComponent(filePath)}`
        );
        setActiveFilePath(res.filePath);
        setOriginalCode(res.content || '');
        setEditedCode(prefillSuggested !== undefined ? prefillSuggested : res.content || '');
        setSuggestedCodeCache(prefillSuggested !== undefined ? prefillSuggested : null);
        setFileSecuritySensitive(Boolean(res.securitySensitive));
        setFileRequiresApkRebuild(Boolean(res.requiresApkRebuild));
        setFileHistory(res.history || []);
        setDiffLines(null);
        setValidationResult(null);
        setActivePatchId(null);
        setSecurityConfirmChecked(false);
        setSubTab('editor');

        if (prefillSuggested !== undefined) {
          const diffRes = await authorizedFetch('/api/v1/admin/repair/code/diff', {
            method: 'POST',
            body: JSON.stringify({ filePath: res.filePath, proposedCode: prefillSuggested }),
          });
          setDiffLines(diffRes.diff || []);
        }
      } catch (e: any) {
        showToast(e?.message || 'Cannot open file');
      }
    },
    [authorizedFetch, showToast]
  );

  const handleInspectError = async (errorId: string) => {
    playTapSound();
    setSelectedErrorId(errorId);
    setAutoFixEval(null);
    setAutoFixResult(null);
    setSubTab('diagnosis');
    try {
      await authorizedFetch(`/api/v1/admin/repair/errors/${encodeURIComponent(errorId)}`);
      const evalRes = await authorizedFetch('/api/v1/admin/repair/fix/evaluate', {
        method: 'POST',
        body: JSON.stringify({ errorId }),
      });
      setAutoFixEval(evalRes);
    } catch {
      // Non-blocking
    }
  };

  const handleScanErrorSources = async () => {
    playTapSound();
    try {
      const res = await authorizedFetch('/api/v1/admin/repair/errors/scan', { method: 'POST' });
      playSuccessSound();
      showToast(`Diagnostic scan complete (${res.totalErrors} total tracked records)`);
      await loadAllRepairData();
    } catch (e: any) {
      showToast(e?.message || 'Error scan failed');
    }
  };

  const handleUpdateErrorStatus = async (errorId: string, status: RepairErrorStatus) => {
    try {
      await authorizedFetch(`/api/v1/admin/repair/errors/${encodeURIComponent(errorId)}/status`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      });
      playSuccessSound();
      showToast(`${errorId} marked as ${status}`);
      await loadAllRepairData();
    } catch (e: any) {
      showToast(e?.message || 'Status update failed');
    }
  };

  const handleGeminiRequest = async (action: GeminiRepairAction) => {
    playTapSound();
    setLastAiError(null);
    const ids =
      action === 'analyze_multiple'
        ? selectedMultiIds.length > 0
          ? selectedMultiIds
          : selectedError
          ? [selectedError.id]
          : []
        : selectedError
        ? [selectedError.id]
        : [];

    if (ids.length === 0 && action !== 'review_proposed_fix') {
      showToast('Select an error record first.');
      return;
    }

    setAiBusyAction(action);
    try {
      const targetFile = activeFilePath || selectedError?.candidateFiles?.[0] || null;
      const res = await authorizedFetch('/api/v1/admin/repair/ai/analyze', {
        method: 'POST',
        body: JSON.stringify({
          action,
          model: selectedModel,
          errorIds: ids,
          targetFile,
          proposedCode: action === 'review_proposed_fix' ? editedCode || null : null,
          forceFresh: forceFreshAi,
        }),
      });
      if (res.analysis) {
        setAnalyses((prev) => [res.analysis, ...prev.filter((a) => a.id !== res.analysis.id)]);
      }
      if (res.usage && overview) {
        setOverview({ ...overview, geminiUsage: res.usage });
      }
      playSuccessSound();
      showToast(
        res.analysis?.cached
          ? 'Loaded cached Gemini Free-Tier diagnosis'
          : `Gemini (${selectedModel}) analysis complete`
      );
    } catch (e: any) {
      const msg = e?.message || 'Gemini request failed';
      setLastAiError(msg);
      if (e?.payload?.usage && overview) {
        setOverview({ ...overview, geminiUsage: e.payload.usage });
      }
      showToast(msg);
    } finally {
      setAiBusyAction(null);
    }
  };

  const handleTriggerFixError = async () => {
    if (!selectedError) return;
    playTapSound();
    setAutoFixBusy(true);
    try {
      const res = await authorizedFetch('/api/v1/admin/repair/fix/auto', {
        method: 'POST',
        body: JSON.stringify({ errorId: selectedError.id, adminApproved: false }),
      });
      const out: SafeAutoFixExecutionResult | undefined = res.result;
      if (out) {
        setAutoFixResult(out);
        if (out.outcome === 'Approval Required' && out.patch) {
          setSecurityConfirmChecked(!out.patch.securitySensitive);
          setAutoFixApproveModal(out.patch);
        } else {
          showToast(`${out.outcome}: ${out.summary}`);
        }
      }
      await loadAllRepairData();
    } catch (e: any) {
      if (e?.payload?.result) setAutoFixResult(e.payload.result);
      showToast(e?.message || 'Fix Error diagnosis failed');
    } finally {
      setAutoFixBusy(false);
    }
  };

  const handleExecuteApprovedAutoFix = async (patch: PatchProposal) => {
    if (!selectedError) return;
    setAutoFixApproveModal(null);
    setAutoFixBusy(true);
    playTapSound();
    try {
      const res = await authorizedFetch('/api/v1/admin/repair/fix/auto', {
        method: 'POST',
        body: JSON.stringify({
          errorId: selectedError.id,
          adminApproved: true,
          confirmSecuritySensitive: patch.securitySensitive ? securityConfirmChecked : true,
        }),
      });
      const out: SafeAutoFixExecutionResult | undefined = res.result;
      if (out) {
        setAutoFixResult(out);
        if (out.outcome === 'Fix Successful') playSuccessSound();
        showToast(`${out.outcome}: ${out.summary}`);
      }
      await loadAllRepairData();
    } catch (e: any) {
      if (e?.payload?.result) setAutoFixResult(e.payload.result);
      showToast(e?.message || 'Auto-fix verification failed');
      await loadAllRepairData();
    } finally {
      setAutoFixBusy(false);
    }
  };

  const handleIgnoreErrorSubmit = async () => {
    if (!ignoreModalError) return;
    try {
      await authorizedFetch(
        `/api/v1/admin/repair/errors/${encodeURIComponent(ignoreModalError.id)}/ignore`,
        {
          method: 'POST',
          body: JSON.stringify({ reason: ignoreReasonInput }),
        }
      );
      playSuccessSound();
      showToast(`${ignoreModalError.id} marked as Ignored With Reason`);
      setIgnoreModalError(null);
      setIgnoreReasonInput('');
      await loadAllRepairData();
    } catch (e: any) {
      showToast(e?.message || 'Failed to ignore error');
    }
  };

  const handleDeleteOldErrorReport = async (err: RepairErrorRecord) => {
    setDeleteConfirmError(null);
    try {
      await authorizedFetch(`/api/v1/admin/repair/errors/${encodeURIComponent(err.id)}`, {
        method: 'DELETE',
      });
      playSuccessSound();
      showToast(`Deleted historical error report ${err.id}`);
      if (selectedErrorId === err.id) setSelectedErrorId(null);
      await loadAllRepairData();
    } catch (e: any) {
      showToast(e?.message || 'Cannot delete error report');
    }
  };

  const handleSaveGeminiModel = async (model: GeminiFreeTierModel) => {
    try {
      await authorizedFetch('/api/v1/admin/repair/ai/settings', {
        method: 'POST',
        body: JSON.stringify({ selectedModel: model }),
      });
      setSelectedModel(model);
      playSuccessSound();
      showToast(`Active server Gemini model updated to ${model}`);
      await loadAllRepairData();
    } catch (e: any) {
      showToast(e?.message || 'Unable to update Gemini model setting');
    }
  };

  const handleTestGeminiConnection = async () => {
    setTestingGemini(true);
    try {
      const res = await authorizedFetch('/api/v1/admin/repair/ai/test-connection', {
        method: 'POST',
      });
      playSuccessSound();
      showToast(res.message || 'Gemini connection verified');
      await loadAllRepairData();
    } catch (e: any) {
      showToast(e?.payload?.message || e?.message || 'Gemini connection check failed');
      await loadAllRepairData();
    } finally {
      setTestingGemini(false);
    }
  };

  const handleSearchCode = async () => {
    if (codeSearchQuery.trim().length < 2) {
      showToast('Enter at least 2 characters to search codebase.');
      return;
    }
    try {
      const res = await authorizedFetch('/api/v1/admin/repair/code/search', {
        method: 'POST',
        body: JSON.stringify({ query: codeSearchQuery }),
      });
      setCodeSearchHits(res.hits || []);
    } catch (e: any) {
      showToast(e?.message || 'Code search failed');
    }
  };

  const handleCompareDiff = async () => {
    if (!activeFilePath) return;
    try {
      const res = await authorizedFetch('/api/v1/admin/repair/code/diff', {
        method: 'POST',
        body: JSON.stringify({ filePath: activeFilePath, proposedCode: editedCode }),
      });
      setDiffLines(res.diff || []);
      showToast(`Diff computed (+${res.addedCount} / -${res.removedCount})`);
    } catch (e: any) {
      showToast(e?.message || 'Diff computation failed');
    }
  };

  const handleValidateCode = async (withTypecheck: boolean) => {
    if (!activeFilePath) return;
    playTapSound();
    try {
      const res = await authorizedFetch('/api/v1/admin/repair/code/validate', {
        method: 'POST',
        body: JSON.stringify({
          filePath: activeFilePath,
          proposedCode: editedCode,
          runProjectTypecheck: withTypecheck,
        }),
      });
      setValidationResult(res.validation);
      if (res.validation?.valid) {
        playSuccessSound();
        showToast('Validation passed!');
      } else {
        showToast('Validation reported syntax, TypeScript, or security errors.');
      }
    } catch (e: any) {
      showToast(e?.message || 'Validation failed');
    }
  };

  const handleSaveProposedPatch = async (): Promise<PatchProposal | null> => {
    if (!activeFilePath) {
      showToast('Open a target file first.');
      return null;
    }
    try {
      const res = await authorizedFetch('/api/v1/admin/repair/fix/save-patch', {
        method: 'POST',
        body: JSON.stringify({
          patchId: activePatchId || undefined,
          errorId: selectedError?.id || null,
          filePath: activeFilePath,
          componentOrFunction: patchComponent || selectedError?.affectedApkTool || 'Target Module',
          explanation: patchExplanation || `Admin code repair for ${activeFilePath}`,
          suggestedCode: editedCode,
          dependenciesAffected: selectedError?.relatedModules || [],
        }),
      });
      if (res.patch) {
        setActivePatchId(res.patch.id);
        setValidationResult(res.patch.validation || null);
        playSuccessSound();
        showToast(`Saved patch ${res.patch.id} (${res.patch.fixStatus})`);
        await loadAllRepairData();
        return res.patch;
      }
      return null;
    } catch (e: any) {
      showToast(e?.message || 'Failed to save patch proposal');
      return null;
    }
  };

  const handlePrepareApplyPatch = async (existingPatch?: PatchProposal) => {
    let targetPatch = existingPatch || null;
    if (!targetPatch) {
      targetPatch = await handleSaveProposedPatch();
    }
    if (!targetPatch) return;
    setSecurityConfirmChecked(!targetPatch.securitySensitive);
    setApplyConfirmModal(targetPatch);
  };

  const executeApplyPatch = async (patch: PatchProposal) => {
    setApplyConfirmModal(null);
    playTapSound();
    try {
      const res = await authorizedFetch('/api/v1/admin/repair/fix/apply', {
        method: 'POST',
        body: JSON.stringify({
          patchId: patch.id,
          adminApproved: true,
          confirmSecuritySensitive: patch.securitySensitive ? securityConfirmChecked : true,
          runTypecheckVerify: true,
          reason: patch.explanation,
        }),
      });
      if (res.backup) {
        playSuccessSound();
        showToast(`Patch applied & TypeScript verified! Backup ${res.backup.id} saved.`);
        await loadAllRepairData();
        await openFileInEditor(patch.filePath);
      }
    } catch (e: any) {
      const msg = e?.message || 'Patch apply failed';
      showToast(e?.payload?.rolledBack ? `Auto-Rollback Triggered: ${msg}` : msg);
      await loadAllRepairData();
    }
  };

  const executeRollback = async (backup: BackupCheckpoint) => {
    setRollbackConfirmModal(null);
    try {
      await authorizedFetch('/api/v1/admin/repair/fix/rollback', {
        method: 'POST',
        body: JSON.stringify({
          backupId: backup.id,
          reason: 'Admin manual rollback from AI Repair Assistant',
        }),
      });
      playSuccessSound();
      showToast(`Rolled back ${backup.filePath} safely.`);
      await loadAllRepairData();
    } catch (e: any) {
      showToast(e?.message || 'Rollback failed');
    }
  };

  const handleRunTestSuite = async (suiteId: string) => {
    playTapSound();
    setRunningSuiteId(suiteId);
    try {
      const res = await authorizedFetch('/api/v1/admin/repair/tests/run', {
        method: 'POST',
        body: JSON.stringify({ suiteId }),
      });
      if (res.result) {
        setTestRuns((prev) => [res.result, ...prev]);
        setExpandedRunId(res.result.id);
        if (res.result.status === 'passed') playSuccessSound();
        showToast(
          `${res.result.suiteName}: ${res.result.passed}/${res.result.total} passed`
        );
      }
      await loadAllRepairData();
    } catch (e: any) {
      showToast(e?.message || 'Test suite execution failed');
    } finally {
      setRunningSuiteId(null);
    }
  };

  const handleRunSecurityScan = async () => {
    setScanningSecurity(true);
    try {
      const res = await authorizedFetch('/api/v1/admin/repair/security/scan', { method: 'POST' });
      setSecurityScan(res.scan);
      playSuccessSound();
      showToast(
        `Security scan complete: ${res.scan.passedCount} passed, ${res.scan.failedCount} failed`
      );
      await loadAllRepairData();
    } catch (e: any) {
      showToast(e?.message || 'Security scan failed');
    } finally {
      setScanningSecurity(false);
    }
  };

  const handleMarkNotificationRead = async (id: string) => {
    try {
      await authorizedFetch(`/api/v1/admin/repair/notifications/${encodeURIComponent(id)}/read`, {
        method: 'POST',
      });
      await loadAllRepairData();
    } catch {
      // ignore
    }
  };

  const handleMarkAllNotificationsRead = async () => {
    try {
      await authorizedFetch('/api/v1/admin/repair/notifications/read-all', { method: 'POST' });
      await loadAllRepairData();
    } catch {
      // ignore
    }
  };

  const subNavItems: Array<{
    id: RepairSubTab;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }> = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="w-3.5 h-3.5" /> },
    {
      id: 'errors',
      label: 'Errors & Grouping',
      icon: <AlertTriangle className="w-3.5 h-3.5" />,
      badge: overview?.summary?.unresolvedCount || undefined,
    },
    { id: 'diagnosis', label: 'Diagnosis, AI & Auto Fix', icon: <Bot className="w-3.5 h-3.5" /> },
    { id: 'editor', label: 'Code Editor & Diff', icon: <Code2 className="w-3.5 h-3.5" /> },
    { id: 'backups', label: 'Backups & Rollback', icon: <Archive className="w-3.5 h-3.5" /> },
    { id: 'tests', label: 'Testing Center', icon: <FlaskConical className="w-3.5 h-3.5" /> },
    { id: 'modules', label: 'Module Health', icon: <Activity className="w-3.5 h-3.5" /> },
    { id: 'monitors', label: 'Monitors & Security', icon: <ShieldCheck className="w-3.5 h-3.5" /> },
    {
      id: 'gemini_audit',
      label: 'Gemini, Alerts & Audit',
      icon: <Sparkles className="w-3.5 h-3.5" />,
      badge: overview?.summary?.notificationsUnreadCount || undefined,
    },
  ];

  const geminiActions: Array<{
    action: GeminiRepairAction;
    label: string;
    primary?: boolean;
  }> = [
    { action: 'analyze_error', label: 'Analyze Error', primary: true },
    { action: 'analyze_multiple', label: 'Analyze Multiple Errors' },
    { action: 'explain_error', label: 'Explain Error' },
    { action: 'find_root_cause', label: 'Find Root Cause' },
    { action: 'explain_impact', label: 'Explain User Impact' },
    { action: 'recommend_solution', label: 'Recommend Solution' },
    { action: 'generate_fix_code', label: 'Generate Fix Code', primary: true },
    { action: 'review_proposed_fix', label: 'Review Proposed Fix' },
  ];

  return (
    <div className="space-y-4">
      {/* Command Header */}
      <div className="admin-glass-card rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3 border border-sky-400/25">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 flex items-center justify-center text-white">
              <Bot className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-sm sm:text-base font-extrabold text-white tracking-tight">
                AI REPAIR ASSISTANT &amp; ERROR MANAGEMENT
              </h2>
              <p className="text-[11px] text-slate-400">
                Admin-verified error detection, 10-point impact diagnosis, on-demand Gemini Free Tier, safe rollback &amp; real testing.
              </p>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={handleScanErrorSources}
            className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-200 flex items-center gap-1.5 cursor-pointer"
          >
            <Search className="w-3.5 h-3.5 text-sky-400" />
            <span>Scan Error Sources</span>
          </button>
          <button
            type="button"
            onClick={() => void loadAllRepairData()}
            disabled={loading}
            className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Sub-navigation bar */}
      <div className="flex flex-wrap gap-1.5 p-1.5 rounded-2xl bg-[#070E1D] border border-sky-400/15">
        {subNavItems.map((item) => {
          const active = subTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                playTapSound();
                setSubTab(item.id);
              }}
              className={`px-3 py-2 rounded-xl text-[11px] font-bold flex items-center gap-1.5 transition cursor-pointer ${
                active
                  ? 'bg-gradient-to-r from-blue-600 to-blue-500 text-white shadow'
                  : 'text-slate-300 hover:bg-slate-800/70'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
              {item.badge !== undefined && item.badge > 0 && (
                <span className="px-1.5 py-0.2 rounded-md bg-rose-600 text-white text-[10px] font-extrabold tabular-nums">
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* TAB 1: OVERVIEW DASHBOARD */}
      {subTab === 'overview' && (
        <div className="space-y-4">
          {overview && overview.summary.notificationsUnreadCount > 0 && (
            <div className="p-3.5 rounded-2xl bg-rose-500/15 border border-rose-500/40 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-rose-200 font-bold">
                <Bell className="w-4 h-4 text-rose-400 shrink-0" />
                <span>
                  {overview.summary.notificationsUnreadCount} unread system repair alert(s) require Admin attention.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSubTab('gemini_audit')}
                className="px-3 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-extrabold cursor-pointer"
              >
                View Alerts
              </button>
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 text-xs">
            {[
              { label: 'Total Detected Errors', val: overview?.summary.totalDetected ?? 0, tone: 'text-white' },
              { label: 'Critical Unresolved', val: overview?.summary.criticalCount ?? 0, tone: 'text-rose-400' },
              { label: 'Moderate Unresolved', val: overview?.summary.moderateCount ?? 0, tone: 'text-amber-300' },
              { label: 'Minor Unresolved', val: overview?.summary.minorCount ?? 0, tone: 'text-sky-300' },
              { label: 'Fixed & Verified', val: overview?.summary.fixedVerifiedCount ?? 0, tone: 'text-emerald-300' },
              { label: 'Failed / Rolled Back', val: overview?.summary.failedFixesCount ?? 0, tone: 'text-rose-300' },
              {
                label: 'Modules with Problems',
                val: `${overview?.summary.modulesWithProblems ?? 0} / ${overview?.summary.totalModulesTracked ?? 0}`,
                tone: 'text-amber-200',
              },
              { label: 'Express API Health', val: overview?.summary.apiHealth ?? '—', tone: 'text-emerald-300' },
              { label: 'Cloud Firestore', val: overview?.summary.firebaseHealth ?? '—', tone: 'text-sky-300' },
              { label: 'Sync Engine Monitor', val: overview?.summary.syncHealth ?? '—', tone: 'text-slate-200' },
              {
                label: 'Gemini Free Tier',
                val: overview?.geminiUsage.connectionStatus ?? 'Checking',
                tone: overview?.geminiUsage.apiConfigured ? 'text-emerald-300' : 'text-amber-300',
              },
              {
                label: 'Security Audit',
                val: securityScan
                  ? `${securityScan.passedCount}/${securityScan.passedCount + securityScan.failedCount} Passed`
                  : 'Run Scan',
                tone: 'text-sky-300',
              },
            ].map((k) => (
              <div key={k.label} className="admin-glass-card rounded-2xl p-3.5 border border-slate-800">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{k.label}</p>
                <p className={`text-base sm:text-lg font-extrabold mt-1 tabular-nums ${k.tone}`}>
                  {k.val}
                </p>
              </div>
            ))}
          </div>

          <div className="admin-glass-card rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-sky-400">
                Quick Verification &amp; Maintenance Controls
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Web code fixes update immediately; native Android APK updates require rebuilding via <code className="font-mono text-sky-300">npm run build:android</code>.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={runningSuiteId !== null}
                onClick={() => void handleRunTestSuite('all_core_suites')}
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                <span>
                  {runningSuiteId === 'all_core_suites' ? 'Running Core Tests...' : 'Run All Core Tests'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => void handleRunSecurityScan()}
                disabled={scanningSecurity}
                className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-200 flex items-center gap-1.5 cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-sky-400" />
                <span>Run Security Scan</span>
              </button>
              <button
                type="button"
                onClick={() => setSubTab('editor')}
                className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-200 flex items-center gap-1.5 cursor-pointer"
              >
                <Code2 className="w-3.5 h-3.5 text-sky-400" />
                <span>Open Code Editor</span>
              </button>
            </div>
          </div>

          {/* Recent Test Runs Snapshot */}
          <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-2.5">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-sky-400">
              Latest Verification Runs
            </h3>
            {testRuns.length === 0 ? (
              <p className="text-xs text-slate-400">
                No test suites executed yet in this workspace. Open Testing Center or click &ldquo;Run All Core Tests&rdquo;.
              </p>
            ) : (
              <div className="space-y-2">
                {testRuns.slice(0, 5).map((r) => (
                  <div
                    key={r.id}
                    className="p-2.5 rounded-xl bg-slate-900/75 border border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-white truncate">{r.suiteName}</p>
                      <p className="text-[10px] font-mono text-slate-400">
                        {new Date(r.executedAt).toLocaleString()} · {r.durationMs}ms
                      </p>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-lg border text-[10px] font-extrabold tabular-nums ${
                        r.status === 'passed'
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                          : 'bg-rose-500/15 text-rose-300 border-rose-500/35'
                      }`}
                    >
                      {r.passed}/{r.total} PASSED ({r.failed} FAILED)
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: ERRORS & SMART GROUPING */}
      {subTab === 'errors' && (
        <div className="space-y-4">
          <div className="admin-glass-card rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex-1 min-w-[200px] relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={errorSearch}
                  onChange={(e) => setErrorSearch(e.target.value)}
                  placeholder="Search ID, tool, module, source, or error message..."
                  className="neu-inset w-full pl-8 pr-3 py-2 rounded-xl text-xs text-slate-100 outline-none"
                />
              </div>
              <select
                value={severityFilter}
                onChange={(e) => setSeverityFilter(e.target.value)}
                aria-label="Filter by severity"
                className="neu-inset px-3 py-2 rounded-xl text-xs font-bold text-slate-100 outline-none"
              >
                <option value="ALL">All Severities</option>
                <option value="CRITICAL">CRITICAL</option>
                <option value="MODERATE">MODERATE</option>
                <option value="MINOR">MINOR</option>
              </select>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                aria-label="Filter by status"
                className="neu-inset px-3 py-2 rounded-xl text-xs font-bold text-slate-100 outline-none"
              >
                <option value="ALL">All Statuses</option>
                <option value="UNRESOLVED">Unresolved Only</option>
                <option value="Open">New Errors (Open)</option>
                <option value="Diagnosing">Diagnosing</option>
                <option value="Fix Available">Fix Available</option>
                <option value="Approval Required">Approval Required</option>
                <option value="Fix In Progress">Fix In Progress</option>
                <option value="Fixed and Verified">Fixed and Verified</option>
                <option value="Fix Successful">Fix Successful</option>
                <option value="Fix Failed">Fix Failed</option>
                <option value="Partially Fixed">Partially Fixed</option>
                <option value="Manual Intervention Required">Manual Intervention Required</option>
                <option value="Ignored With Reason">Ignored With Reason</option>
                <option value="Resolved">Resolved</option>
              </select>
              {selectedMultiIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSubTab('diagnosis');
                    void handleGeminiRequest('analyze_multiple');
                  }}
                  className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Analyze {selectedMultiIds.length} Selected with Gemini</span>
                </button>
              )}
            </div>
          </div>

          {filteredErrors.length === 0 ? (
            <div className="admin-glass-card rounded-2xl p-8 text-center space-y-2">
              <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto" />
              <p className="text-sm font-bold text-white">No Matching Errors Recorded</p>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Real runtime, Express HTTP (4xx/5xx), React ErrorBoundary, Sync, Database, and Firebase errors appear automatically as they occur or when you run &ldquo;Scan Error Sources&rdquo;.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredErrors.map((err) => {
                const checked = selectedMultiIds.includes(err.id);
                return (
                  <div
                    key={err.id}
                    className={`admin-glass-card rounded-2xl p-4 border transition ${
                      selectedErrorId === err.id ? 'border-sky-400/60' : 'border-slate-800'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedMultiIds((p) => [...p, err.id]);
                            } else {
                              setSelectedMultiIds((p) => p.filter((x) => x !== err.id));
                            }
                          }}
                          aria-label={`Select ${err.id}`}
                          className="mt-1 w-4 h-4 accent-blue-600 cursor-pointer"
                        />
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-[11px] font-mono font-extrabold text-sky-300">
                              {err.id}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-lg border text-[10px] font-extrabold ${severityBadge(
                                err.severity
                              )}`}
                            >
                              {err.severity}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-lg border text-[10px] font-bold ${fixStatusBadge(
                                err.status
                              )}`}
                            >
                              {err.status}
                            </span>
                            <span className="px-2 py-0.5 rounded-lg bg-slate-800 text-slate-200 text-[10px] font-bold tabular-nums">
                              {err.frequency}× · Priority {err.priorityScore}/100
                            </span>
                            {err.reopenedAfterFix && (
                              <span className="px-2 py-0.5 rounded-lg bg-rose-600 text-white text-[10px] font-extrabold">
                                Reopened ({err.recurrenceCount}×)
                              </span>
                            )}
                          </div>
                          <p className="text-xs sm:text-sm font-extrabold text-white">{err.name}</p>
                          <p className="text-[11px] text-slate-300 break-words">{err.message}</p>
                          <p className="text-[10px] font-mono text-slate-400">
                            Tool: {err.affectedApkTool} · Source: {err.exactSource} · Platform:{' '}
                            {err.platform.toUpperCase()} · First:{' '}
                            {new Date(err.firstSeenAt).toLocaleString()} · Last:{' '}
                            {new Date(err.lastSeenAt).toLocaleString()}
                          </p>
                          {err.status === 'Ignored With Reason' && err.ignoreReason && (
                            <p className="text-[11px] text-amber-300 font-semibold">
                              Ignored Reason: {err.ignoreReason}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleInspectError(err.id)}
                          className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold cursor-pointer"
                        >
                          Diagnose &amp; Fix
                        </button>
                        {(err.status === 'Resolved' ||
                          err.status === 'Fix Successful' ||
                          err.status === 'Fixed and Verified' ||
                          err.status === 'Ignored With Reason') && (
                          <button
                            type="button"
                            onClick={() => setDeleteConfirmError(err)}
                            aria-label={`Delete historical report ${err.id}`}
                            className="px-2.5 py-1.5 rounded-xl bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/35 text-rose-200 text-xs font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: DIAGNOSIS, 10-POINT IMPACT, ON-DEMAND GEMINI AI & SAFE AUTO-FIX */}
      {subTab === 'diagnosis' && (
        <div className="space-y-4">
          {!selectedError ? (
            <div className="admin-glass-card rounded-2xl p-8 text-center text-xs text-slate-400">
              Select an error from &ldquo;Errors &amp; Grouping&rdquo; to inspect its 10-point impact analysis, request on-demand Gemini diagnosis, or run Safe Auto-Fix.
            </div>
          ) : (
            <>
              {/* Error Metadata & Status Actions */}
              <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-mono font-extrabold text-sky-300">
                        {selectedError.id}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-lg border text-[10px] font-extrabold ${severityBadge(
                          selectedError.severity
                        )}`}
                      >
                        {selectedError.severity}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-lg border text-[10px] font-bold ${fixStatusBadge(
                          selectedError.status
                        )}`}
                      >
                        {selectedError.status}
                      </span>
                      <span className="text-[11px] font-mono text-slate-400">
                        Fix State: {selectedError.fixAvailability}
                      </span>
                    </div>
                    <h3 className="text-base font-extrabold text-white">{selectedError.name}</h3>
                    <p className="text-xs text-slate-300">{selectedError.message}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={autoFixBusy}
                      onClick={() => void handleTriggerFixError()}
                      className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Wrench className="w-3.5 h-3.5" />
                      <span>{autoFixBusy ? 'Running Fix Pipeline...' : 'Fix Error'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIgnoreModalError(selectedError);
                        setIgnoreReasonInput(selectedError.ignoreReason || '');
                      }}
                      className="px-3 py-1.5 rounded-xl bg-amber-600/20 hover:bg-amber-600/35 border border-amber-500/40 text-xs font-bold text-amber-200 flex items-center gap-1.5 cursor-pointer"
                    >
                      <Ban className="w-3.5 h-3.5" />
                      <span>Ignore With Reason</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleUpdateErrorStatus(selectedError.id, 'Fixed and Verified')}
                      className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-200 cursor-pointer"
                    >
                      Mark Fixed &amp; Verified
                    </button>
                    {(selectedError.status === 'Resolved' ||
                      selectedError.status === 'Fix Successful' ||
                      selectedError.status === 'Fixed and Verified' ||
                      selectedError.status === 'Ignored With Reason') && (
                      <button
                        type="button"
                        onClick={() => setDeleteConfirmError(selectedError)}
                        className="px-3 py-1.5 rounded-xl bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/40 text-xs font-bold text-rose-200 flex items-center gap-1.5 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete Old Report</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Plain-Language Minor vs Critical Impact Clarity Card (English + Hinglish) */}
                {selectedError.impactAnalysis.plainLanguageSummary && (
                  <div
                    className={`rounded-xl p-3.5 border space-y-1.5 text-xs ${
                      selectedError.impactAnalysis.plainLanguageSummary.isMinorSafe
                        ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-100'
                        : selectedError.severity === 'MODERATE'
                        ? 'bg-amber-500/10 border-amber-500/35 text-amber-100'
                        : 'bg-rose-500/15 border-rose-500/45 text-rose-100'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-extrabold uppercase tracking-wider text-[11px]">
                        {selectedError.impactAnalysis.plainLanguageSummary.badgeLabel}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-black/30 font-bold text-[10px]">
                        {selectedError.impactAnalysis.plainLanguageSummary.canIgnoreTemporarily
                          ? 'Can be temporarily ignored safely'
                          : 'Requires immediate attention'}
                      </span>
                    </div>
                    <p className="font-semibold leading-relaxed">
                      {selectedError.impactAnalysis.plainLanguageSummary.headlineEn}
                    </p>
                    <p className="text-[11px] opacity-95 leading-relaxed">
                      {selectedError.impactAnalysis.plainLanguageSummary.headlineHi}
                    </p>
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-[11px] pt-2 border-t border-slate-800">
                  <div>
                    <span className="text-slate-400">Affected APK Tool:</span>
                    <p className="font-bold text-white">{selectedError.affectedApkTool}</p>
                  </div>
                  <div>
                    <span className="text-slate-400">Exact Source:</span>
                    <p className="font-mono text-sky-300 break-all">{selectedError.exactSource}</p>
                  </div>
                  <div>
                    <span className="text-slate-400">Data Loss / Security Risk:</span>
                    <p className="font-bold text-amber-200">
                      {selectedError.dataLossRisk} / {selectedError.securityImpact}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-400">Frequency / Priority:</span>
                    <p className="font-bold text-white tabular-nums">
                      {selectedError.frequency}× · {selectedError.priorityScore}/100
                    </p>
                  </div>
                </div>

                {selectedError.candidateFiles.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px]">
                    <span className="text-slate-400 font-bold">Candidate Files:</span>
                    {selectedError.candidateFiles.map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => void openFileInEditor(f)}
                        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 font-mono text-sky-300 cursor-pointer"
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* AUTO-FIX EXECUTION RESULT / MANUAL FIX REQUIRED STRUCTURED GUIDANCE */}
              {autoFixResult && (
                <div
                  className={`admin-glass-card rounded-2xl p-4 sm:p-5 space-y-3 border ${
                    autoFixResult.outcome === 'Fix Successful'
                      ? 'border-emerald-500/45'
                      : autoFixResult.outcome === 'Fix Failed'
                      ? 'border-rose-500/50'
                      : 'border-amber-500/45'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-extrabold uppercase tracking-wider text-white flex items-center gap-2">
                      <Wrench className="w-4 h-4 text-sky-400" />
                      <span>Fix Error Outcome: {autoFixResult.outcome}</span>
                    </h4>
                    <span
                      className={`px-2.5 py-0.5 rounded-lg border text-[10px] font-extrabold ${fixStatusBadge(
                        autoFixResult.outcome
                      )}`}
                    >
                      {autoFixResult.outcome}
                    </span>
                  </div>
                  <p className="text-xs text-slate-200">{autoFixResult.summary}</p>

                  {autoFixResult.verificationTests && autoFixResult.verificationTests.length > 0 && (
                    <div className="flex flex-wrap gap-2 text-[11px]">
                      {autoFixResult.verificationTests.map((t) => (
                        <span
                          key={t.suiteId}
                          className={`px-2.5 py-1 rounded-lg border font-mono ${
                            t.status === 'passed'
                              ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-200'
                              : 'bg-rose-500/15 border-rose-500/40 text-rose-200'
                          }`}
                        >
                          {t.suiteId}: {t.passed}/{t.total} ({t.status.toUpperCase()})
                        </span>
                      ))}
                    </div>
                  )}

                  {autoFixResult.manualFixDetails && (
                    <div className="rounded-xl bg-[#070E1D] border border-amber-500/35 p-4 space-y-3 text-xs">
                      <div className="space-y-1">
                        <p className="text-[11px] font-extrabold uppercase text-amber-300">
                          Why Automatic Fix Is Unavailable
                        </p>
                        <p className="text-slate-200">{autoFixResult.manualFixDetails.reasonUnavailable}</p>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                        <div>
                          <span className="text-slate-400">Affected File Path:</span>
                          <p className="font-mono font-bold text-sky-300 break-all">
                            {autoFixResult.manualFixDetails.filePath || 'Unknown'}
                          </p>
                        </div>
                        <div>
                          <span className="text-slate-400">Component / Function:</span>
                          <p className="font-mono font-bold text-white">
                            {autoFixResult.manualFixDetails.componentOrFunction}
                          </p>
                        </div>
                        <div>
                          <span className="text-slate-400">Code Location:</span>
                          <p className="font-mono text-slate-200">
                            {autoFixResult.manualFixDetails.codeLocation}
                          </p>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <p className="text-[10px] font-bold uppercase text-rose-300">
                            Current Problematic Code
                          </p>
                          <pre className="p-2.5 rounded-lg bg-black/50 border border-rose-500/30 font-mono text-[10px] text-rose-100 overflow-x-auto max-h-48">
                            {autoFixResult.manualFixDetails.currentProblematicCode}
                          </pre>
                        </div>
                        <div className="space-y-1">
                          <p className="text-[10px] font-bold uppercase text-emerald-300">
                            Proposed Corrected Code / Guidance
                          </p>
                          <pre className="p-2.5 rounded-lg bg-black/50 border border-emerald-500/30 font-mono text-[10px] text-emerald-100 overflow-x-auto max-h-48">
                            {autoFixResult.manualFixDetails.suggestedCorrectedCode}
                          </pre>
                        </div>
                      </div>

                      <div className="space-y-1 text-[11px]">
                        <p className="font-bold text-sky-300">Explanation &amp; Dependencies:</p>
                        <p className="text-slate-200">{autoFixResult.manualFixDetails.explanation}</p>
                        <ul className="list-disc pl-4 text-slate-300">
                          {autoFixResult.manualFixDetails.dependenciesOrConfigRequired.map((dep, idx) => (
                            <li key={idx}>{dep}</li>
                          ))}
                        </ul>
                      </div>

                      {autoFixResult.manualFixDetails.filePath && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => void openFileInEditor(autoFixResult.manualFixDetails!.filePath!)}
                            className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold cursor-pointer"
                          >
                            View Original Code
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void openFileInEditor(
                                autoFixResult.manualFixDetails!.filePath!,
                                autoFixResult.manualFixDetails!.suggestedCorrectedCode
                              )
                            }
                            className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold cursor-pointer"
                          >
                            Compare Code Changes &amp; Edit Code
                          </button>
                          <button
                            type="button"
                            onClick={() => setSubTab('backups')}
                            className="px-3 py-1.5 rounded-xl bg-amber-600/25 hover:bg-amber-600/40 text-amber-200 text-xs font-bold cursor-pointer"
                          >
                            Restore Previous Version
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* 10-Point Error Impact Analysis */}
              <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-3">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-sky-400">
                  10-Point Error Impact Analysis
                </h4>
                <div className="p-3 rounded-xl bg-blue-500/10 border border-blue-500/30 text-xs text-blue-100 font-medium">
                  {selectedError.impactAnalysis.impactSummary}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                  {[
                    ['1. What exactly happened?', selectedError.impactAnalysis.whatHappened],
                    ['2. Why did it happen?', selectedError.impactAnalysis.whyItHappened],
                    ['3. Which tool is affected?', selectedError.impactAnalysis.whichToolAffected],
                    ['4. Can other tools be affected?', selectedError.impactAnalysis.otherToolsAffected],
                    ['5. Affects normal APK operation?', selectedError.impactAnalysis.affectsNormalApkOperation],
                    ['6. Affects user records?', selectedError.impactAnalysis.affectsUserRecords],
                    ['7. Affects Firebase synchronization?', selectedError.impactAnalysis.affectsFirebaseSync],
                    ['8. Can it be temporarily ignored?', selectedError.impactAnalysis.canTemporarilyIgnore],
                    ['9. Requires immediate repair?', selectedError.impactAnalysis.requiresImmediateRepair],
                    ['10. If Admin does not fix it?', selectedError.impactAnalysis.consequenceIfUnfixed],
                  ].map(([q, ans]) => (
                    <div key={q} className="p-3 rounded-xl bg-slate-900/75 border border-slate-800">
                      <p className="text-[11px] font-extrabold text-sky-300">{q}</p>
                      <p className="text-[11px] text-slate-200 mt-1">{ans}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Safe Auto Fix 9-Step Stepper */}
              {autoFixEval && (
                <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-extrabold uppercase tracking-wider text-sky-400">
                      Safe Auto-Fix Verification Pipeline
                    </h4>
                    <span
                      className={`px-2.5 py-0.5 rounded-lg border text-[10px] font-extrabold ${fixStatusBadge(
                        autoFixEval.statusLabel
                      )}`}
                    >
                      {autoFixEval.statusLabel}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                    {autoFixEval.steps.map((s) => (
                      <div
                        key={s.step}
                        className="p-2.5 rounded-xl bg-slate-900/75 border border-slate-800 space-y-1"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-mono text-slate-400">STEP {s.step}</span>
                          <span
                            className={`text-[10px] font-extrabold uppercase ${
                              s.status === 'done'
                                ? 'text-emerald-300'
                                : s.status === 'blocked'
                                ? 'text-rose-300'
                                : 'text-amber-300'
                            }`}
                          >
                            {s.status}
                          </span>
                        </div>
                        <p className="font-bold text-white text-[11px]">{s.name}</p>
                        <p className="text-[10px] text-slate-400">{s.detail}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* On-Demand Gemini AI Section */}
              <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-3 border border-indigo-500/30">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-extrabold uppercase tracking-wider text-indigo-300 flex items-center gap-1.5">
                      <Sparkles className="w-4 h-4 text-amber-300" />
                      <span>On-Demand Gemini AI Error Analysis (Redacted Context Only)</span>
                    </h4>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Executes only when clicked. Passwords, API keys, tokens, emails, phones, UIDs &amp; amounts are stripped automatically.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <select
                      value={selectedModel}
                      onChange={(e) => setSelectedModel(e.target.value as GeminiFreeTierModel)}
                      aria-label="Free-tier Gemini model"
                      className="neu-inset px-2.5 py-1.5 rounded-xl text-[11px] font-mono font-bold text-sky-300 outline-none"
                    >
                      {(overview?.supportedFreeModels || ['gemini-helium', 'gemini-4-hydrogen', 'gemini-3.5-flash-lite']).map((m) => (
                        <option key={m} value={m} className="bg-slate-900">
                          {m} (Free Tier)
                        </option>
                      ))}
                    </select>
                    <label className="flex items-center gap-1 text-[11px] text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={forceFreshAi}
                        onChange={(e) => setForceFreshAi(e.target.checked)}
                        className="accent-blue-600"
                      />
                      <span>Bypass Cache</span>
                    </label>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  {geminiActions.map((btn) => (
                    <button
                      key={btn.action}
                      type="button"
                      disabled={aiBusyAction !== null}
                      onClick={() => void handleGeminiRequest(btn.action)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60 ${
                        btn.primary
                          ? 'bg-indigo-600 hover:bg-indigo-500 text-white'
                          : 'bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200'
                      }`}
                    >
                      <Sparkles className="w-3 h-3" />
                      <span>
                        {aiBusyAction === btn.action ? 'Running...' : btn.label}
                      </span>
                    </button>
                  ))}
                </div>

                {lastAiError && (
                  <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200">
                    {lastAiError}
                  </div>
                )}

                {selectedErrorAnalyses.length > 0 && (
                  <div className="space-y-2.5 pt-2">
                    {selectedErrorAnalyses.map((a) => (
                      <div
                        key={a.id}
                        className="p-3.5 rounded-xl bg-slate-950/80 border border-indigo-500/30 space-y-2 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono font-bold text-indigo-300 text-[11px]">
                            {a.action.toUpperCase()} · {a.model} ·{' '}
                            {a.cached ? 'CACHE HIT' : `~${a.estimatedInputTokens + a.estimatedOutputTokens} tokens`}
                          </span>
                          <span className="text-[10px] text-slate-400">
                            {new Date(a.createdAt).toLocaleString()}
                          </span>
                        </div>
                        <pre className="whitespace-pre-wrap font-sans text-xs text-slate-200 leading-relaxed">
                          {a.rawMarkdown}
                        </pre>
                        {a.suggestedCode && (a.suggestedFile || selectedError.candidateFiles[0]) && (
                          <button
                            type="button"
                            onClick={() =>
                              void openFileInEditor(
                                a.suggestedFile || selectedError.candidateFiles[0],
                                a.suggestedCode
                              )
                            }
                            className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                          >
                            <Code2 className="w-3.5 h-3.5" />
                            <span>Load Suggested Code into Editor &amp; Compare Diff</span>
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Occurrence Timeline */}
              <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-2.5">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-sky-400">
                  Grouped Occurrence Timeline ({selectedError.occurrences.length} recent /{' '}
                  {selectedError.frequency} total)
                </h4>
                <div className="space-y-1.5 max-h-56 overflow-y-auto text-xs">
                  {selectedError.occurrences.map((o) => (
                    <div
                      key={o.id}
                      className="p-2.5 rounded-xl bg-slate-900/75 border border-slate-800 space-y-1"
                    >
                      <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                        <span>
                          {o.platform.toUpperCase()} · {o.context}
                          {o.httpStatus ? ` · HTTP ${o.httpStatus}` : ''}
                        </span>
                        <span>{new Date(o.timestamp).toLocaleString()}</span>
                      </div>
                      <p className="text-[11px] text-slate-200">{o.message}</p>
                      {o.stackSnippet && (
                        <pre className="text-[10px] font-mono text-slate-400 overflow-x-auto">
                          {o.stackSnippet}
                        </pre>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Staged Patch Proposals for this Error */}
              {selectedErrorPatches.length > 0 && (
                <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-2.5">
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-sky-400">
                    Manual Repair &amp; Staged Patch Proposals
                  </h4>
                  {selectedErrorPatches.map((p) => (
                    <div
                      key={p.id}
                      className="p-3 rounded-xl bg-slate-900/75 border border-slate-800 space-y-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-bold text-sky-300">
                          {p.id} · {p.filePath} ({p.componentOrFunction})
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded border text-[10px] font-extrabold ${fixStatusBadge(
                            p.fixStatus
                          )}`}
                        >
                          {p.fixStatus}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-300">{p.explanation}</p>
                      <p className="text-[10px] text-amber-300">{p.sideEffectsWarning}</p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void openFileInEditor(p.filePath, p.suggestedCode)}
                          className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-[11px] cursor-pointer"
                        >
                          Edit / Compare Changes
                        </button>
                        {p.approvalStatus !== 'applied' && (
                          <button
                            type="button"
                            onClick={() => void handlePrepareApplyPatch(p)}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] cursor-pointer"
                          >
                            Apply Approved Patch
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 4: SECURE CODE EDITOR & DIFF VIEWER */}
      {subTab === 'editor' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* File Explorer & Search */}
          <div className="lg:col-span-4 space-y-3">
            <div className="admin-glass-card rounded-2xl p-3.5 space-y-2.5">
              <p className="text-[10px] font-extrabold uppercase tracking-wider text-sky-400">
                Codebase Search
              </p>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={codeSearchQuery}
                  onChange={(e) => setCodeSearchQuery(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void handleSearchCode()}
                  placeholder="Search symbol or error..."
                  className="neu-inset flex-1 px-2.5 py-1.5 rounded-xl text-xs text-slate-100 outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleSearchCode()}
                  className="px-3 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-bold cursor-pointer"
                >
                  Find
                </button>
              </div>
              {codeSearchHits.length > 0 && (
                <div className="max-h-40 overflow-y-auto space-y-1 pt-1">
                  {codeSearchHits.map((h, i) => (
                    <button
                      key={`${h.filePath}_${h.line}_${i}`}
                      type="button"
                      onClick={() => void openFileInEditor(h.filePath)}
                      className="w-full text-left p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-[10px] font-mono text-slate-300 cursor-pointer"
                    >
                      <span className="text-sky-300 font-bold">
                        {h.filePath}:{h.line}
                      </span>
                      <p className="truncate text-slate-400">{h.preview}</p>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="admin-glass-card rounded-2xl p-3.5 space-y-2">
              <p className="text-[10px] font-extrabold uppercase tracking-wider text-sky-400">
                Project Files ({workspaceFiles.length})
              </p>
              <input
                type="text"
                value={fileFilter}
                onChange={(e) => setFileFilter(e.target.value)}
                placeholder="Filter file path..."
                className="neu-inset w-full px-2.5 py-1.5 rounded-xl text-xs text-slate-100 outline-none"
              />
              <div className="max-h-[420px] overflow-y-auto space-y-1">
                {workspaceFiles
                  .filter((f) =>
                    fileFilter.trim()
                      ? f.path.toLowerCase().includes(fileFilter.trim().toLowerCase())
                      : true
                  )
                  .slice(0, 120)
                  .map((f) => (
                    <button
                      key={f.path}
                      type="button"
                      onClick={() => void openFileInEditor(f.path)}
                      className={`w-full text-left px-2.5 py-1.5 rounded-lg text-[11px] font-mono flex items-center justify-between gap-2 cursor-pointer ${
                        activeFilePath === f.path
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-300 hover:bg-slate-800/80'
                      }`}
                    >
                      <span className="truncate">{f.path}</span>
                      {f.securitySensitive && (
                        <ShieldAlert className="w-3 h-3 text-amber-300 shrink-0" />
                      )}
                    </button>
                  ))}
              </div>
            </div>
          </div>

          {/* Code Editor, Actions & Line Diff */}
          <div className="lg:col-span-8 space-y-3">
            <div className="admin-glass-card rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-mono font-extrabold text-white">
                    {activeFilePath || 'Select a file from explorer'}
                  </p>
                  {activeFilePath && (
                    <p className="text-[10px] text-slate-400">
                      {fileSecuritySensitive
                        ? 'Security-sensitive file (requires explicit extra confirmation before apply). '
                        : ''}
                      {fileRequiresApkRebuild
                        ? 'Client bundle: updates web live; native APK requires rebuild.'
                        : 'Server/config file.'}
                    </p>
                  )}
                </div>

                {/* All Manual Repair Action Buttons */}
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    disabled={!activeFilePath}
                    onClick={() => {
                      setEditedCode(originalCode);
                      setDiffLines(null);
                      showToast('Viewing Original Code');
                    }}
                    className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-[11px] font-bold text-slate-200 flex items-center gap-1 cursor-pointer"
                  >
                    <Eye className="w-3 h-3" />
                    <span>View Original Code</span>
                  </button>
                  {suggestedCodeCache && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditedCode(suggestedCodeCache);
                        showToast('Loaded Suggested Code into Editor');
                      }}
                      className="px-2.5 py-1.5 rounded-xl bg-indigo-600/30 hover:bg-indigo-600/45 border border-indigo-400/35 text-[11px] font-bold text-indigo-200 cursor-pointer"
                    >
                      View Suggested Code
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!activeFilePath}
                    onClick={() => void handleCompareDiff()}
                    className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-[11px] font-bold text-slate-200 flex items-center gap-1 cursor-pointer"
                  >
                    <FileDiff className="w-3 h-3" />
                    <span>Compare Code Changes</span>
                  </button>
                  <button
                    type="button"
                    disabled={!activeFilePath}
                    onClick={() => {
                      codeTextareaRef.current?.focus();
                      showToast('Editor ready — modify proposed code safely below');
                    }}
                    className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-[11px] font-bold text-sky-200 flex items-center gap-1 cursor-pointer"
                  >
                    <Code2 className="w-3 h-3" />
                    <span>Edit Code</span>
                  </button>
                  <button
                    type="button"
                    disabled={!activeFilePath}
                    onClick={() => void handleValidateCode(true)}
                    className="px-2.5 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-[11px] font-bold text-white cursor-pointer"
                  >
                    Validate Syntax + TS
                  </button>
                  <button
                    type="button"
                    disabled={!activeFilePath}
                    onClick={() => void handleSaveProposedPatch()}
                    className="px-2.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-[11px] font-bold text-white flex items-center gap-1 cursor-pointer"
                  >
                    <Save className="w-3 h-3" />
                    <span>Save Patch</span>
                  </button>
                  <button
                    type="button"
                    disabled={!activeFilePath || editedCode === originalCode}
                    onClick={() => void handlePrepareApplyPatch()}
                    className="px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-[11px] font-bold text-white cursor-pointer"
                  >
                    Apply Changes
                  </button>
                  <button
                    type="button"
                    disabled={!activeFilePath}
                    onClick={() => {
                      setEditedCode(originalCode);
                      setDiffLines(null);
                      setValidationResult(null);
                      setActivePatchId(null);
                    }}
                    className="px-2.5 py-1.5 rounded-xl bg-rose-600/20 hover:bg-rose-600/35 text-[11px] font-bold text-rose-200 cursor-pointer"
                  >
                    Cancel Changes
                  </button>
                  <button
                    type="button"
                    disabled={!activeFilePath}
                    onClick={() => {
                      const latestBkp = backups.find((b) => b.filePath === activeFilePath);
                      if (latestBkp) setRollbackConfirmModal(latestBkp);
                      else setSubTab('backups');
                    }}
                    className="px-2.5 py-1.5 rounded-xl bg-amber-600/20 hover:bg-amber-600/35 text-[11px] font-bold text-amber-200 flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Restore Previous Version</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <input
                  type="text"
                  value={patchComponent}
                  onChange={(e) => setPatchComponent(e.target.value)}
                  placeholder="Affected component / function name"
                  className="neu-inset px-2.5 py-1.5 rounded-xl text-slate-100 outline-none"
                />
                <input
                  type="text"
                  value={patchExplanation}
                  onChange={(e) => setPatchExplanation(e.target.value)}
                  placeholder="Reason / explanation for this repair patch"
                  className="neu-inset px-2.5 py-1.5 rounded-xl text-slate-100 outline-none"
                />
              </div>

              <textarea
                ref={codeTextareaRef}
                value={editedCode}
                onChange={(e) => setEditedCode(e.target.value)}
                spellCheck={false}
                rows={18}
                placeholder="Open a file from the explorer to inspect or edit code..."
                className="w-full p-3 rounded-xl bg-[#050A14] border border-slate-800 font-mono text-[11px] text-slate-100 leading-relaxed outline-none focus:border-sky-500"
              />

              {validationResult && (
                <div
                  className={`p-3 rounded-xl border text-xs space-y-1 ${
                    validationResult.valid
                      ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-200'
                      : 'bg-rose-500/15 border-rose-500/40 text-rose-200'
                  }`}
                >
                  <p className="font-extrabold">
                    Validation: {validationResult.valid ? 'PASSED' : 'FAILED'} · Syntax:{' '}
                    {validationResult.syntaxOk ? 'OK' : 'ERROR'} · TypeScript:{' '}
                    {validationResult.typescriptOk === null
                      ? 'Not Checked'
                      : validationResult.typescriptOk
                      ? 'OK'
                      : 'FAILED'}
                  </p>
                  {validationResult.syntaxError && (
                    <p className="font-mono text-[11px]">{validationResult.syntaxError}</p>
                  )}
                  {validationResult.tscOutput && (
                    <pre className="font-mono text-[10px] whitespace-pre-wrap">
                      {validationResult.tscOutput}
                    </pre>
                  )}
                  {validationResult.securityIssues.map((si, idx) => (
                    <p key={idx} className="text-[11px] font-bold">
                      [{si.severity}] {si.line ? `Line ${si.line}: ` : ''}
                      {si.message}
                    </p>
                  ))}
                </div>
              )}
            </div>

            {diffLines && (
              <div className="admin-glass-card rounded-2xl p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h4 className="text-xs font-extrabold uppercase tracking-wider text-sky-400">
                      Code Comparison Viewer ({activeFilePath})
                    </h4>
                    <span className="text-[10px] font-mono text-emerald-300">
                      +{diffLines.filter((d) => d.type === 'added').length}
                    </span>
                    <span className="text-[10px] font-mono text-rose-300">
                      -{diffLines.filter((d) => d.type === 'removed').length}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setDiffViewMode('side_by_side')}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-bold cursor-pointer ${
                        diffViewMode === 'side_by_side'
                          ? 'bg-blue-600 text-white'
                          : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      Side-by-Side
                    </button>
                    <button
                      type="button"
                      onClick={() => setDiffViewMode('unified')}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-bold cursor-pointer ${
                        diffViewMode === 'unified'
                          ? 'bg-blue-600 text-white'
                          : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      Unified
                    </button>
                    <button
                      type="button"
                      onClick={() => setDiffLines(null)}
                      className="text-slate-400 hover:text-white cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {diffViewMode === 'side_by_side' ? (
                  <div className="max-h-80 overflow-y-auto rounded-xl bg-[#040812] border border-slate-800 font-mono text-[11px] grid grid-cols-2 divide-x divide-slate-800">
                    <div>
                      <div className="px-2.5 py-1 bg-slate-900/90 border-b border-slate-800 text-[10px] font-bold text-slate-400 uppercase">
                        Original Code
                      </div>
                      {diffLines
                        .filter((d) => d.type !== 'added')
                        .map((line, i) => (
                          <div
                            key={i}
                            className={`px-2 py-0.5 flex gap-2 ${
                              line.type === 'removed'
                                ? 'bg-rose-500/15 text-rose-200'
                                : 'text-slate-400'
                            }`}
                          >
                            <span className="w-7 shrink-0 text-right opacity-55">
                              {line.oldLineNo ?? ''}
                            </span>
                            <span className="whitespace-pre-wrap break-all">{line.content}</span>
                          </div>
                        ))}
                    </div>
                    <div>
                      <div className="px-2.5 py-1 bg-slate-900/90 border-b border-slate-800 text-[10px] font-bold text-slate-400 uppercase">
                        Proposed Code
                      </div>
                      {diffLines
                        .filter((d) => d.type !== 'removed')
                        .map((line, i) => (
                          <div
                            key={i}
                            className={`px-2 py-0.5 flex gap-2 ${
                              line.type === 'added'
                                ? 'bg-emerald-500/15 text-emerald-200'
                                : 'text-slate-400'
                            }`}
                          >
                            <span className="w-7 shrink-0 text-right opacity-55">
                              {line.newLineNo ?? ''}
                            </span>
                            <span className="whitespace-pre-wrap break-all">{line.content}</span>
                          </div>
                        ))}
                    </div>
                  </div>
                ) : (
                  <div className="max-h-72 overflow-y-auto rounded-xl bg-[#040812] border border-slate-800 font-mono text-[11px]">
                    {diffLines.map((line, i) => (
                      <div
                        key={i}
                        className={`px-3 py-0.5 flex gap-2 ${
                          line.type === 'added'
                            ? 'bg-emerald-500/15 text-emerald-200'
                            : line.type === 'removed'
                            ? 'bg-rose-500/15 text-rose-200'
                            : 'text-slate-400'
                        }`}
                      >
                        <span className="w-8 shrink-0 text-right opacity-60">
                          {line.oldLineNo ?? ''}
                        </span>
                        <span className="w-8 shrink-0 text-right opacity-60">
                          {line.newLineNo ?? ''}
                        </span>
                        <span className="w-3 shrink-0 font-bold">
                          {line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' '}
                        </span>
                        <span className="whitespace-pre-wrap break-all">{line.content}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {fileHistory.length > 0 && (
              <div className="admin-glass-card rounded-2xl p-4 space-y-2 text-xs">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-sky-400">
                  File Code Change History
                </h4>
                <div className="space-y-1.5">
                  {fileHistory.map((h) => (
                    <div
                      key={h.id}
                      className="p-2 rounded-xl bg-slate-900/75 border border-slate-800 flex items-center justify-between gap-2"
                    >
                      <span className="text-[11px] text-slate-200">
                        <strong className="text-sky-300 font-mono">{h.action}</strong> — {h.reason}
                      </span>
                      <span className="text-[10px] font-mono text-slate-400 shrink-0">
                        {new Date(h.timestamp).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: BACKUPS & ROLLBACK */}
      {subTab === 'backups' && (
        <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-sky-400">
                Pre-Patch Backup Checkpoints &amp; Rollback ({backups.length})
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Every applied fix creates a SHA-256 verified checkpoint beforehand. Rollback restores code while preserving all user data and audit logs.
              </p>
            </div>
          </div>

          {backups.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">
              No code patch backups created yet. Backups are generated automatically whenever an approved patch is applied.
            </p>
          ) : (
            <div className="space-y-2.5">
              {backups.map((b) => (
                <div
                  key={b.id}
                  className="p-3.5 rounded-xl bg-slate-900/75 border border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono font-extrabold text-sky-300">{b.id}</span>
                      <span className="font-mono text-white font-bold">{b.filePath}</span>
                      {b.rolledBackAt && (
                        <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-extrabold">
                          ROLLED BACK ({b.rolledBackBy})
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-300">{b.reason}</p>
                    <p className="text-[10px] font-mono text-slate-400">
                      Before SHA256: {b.previousSha256.slice(0, 12)}… · By {b.adminEmail} ·{' '}
                      {new Date(b.createdAt).toLocaleString()}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setRollbackConfirmModal(b)}
                    className="px-3 py-1.5 rounded-xl bg-amber-600/25 hover:bg-amber-600/40 border border-amber-500/40 text-amber-200 font-bold text-xs flex items-center gap-1.5 cursor-pointer shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Rollback File</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 6: INTEGRATED TESTING CENTER */}
      {subTab === 'tests' && (
        <div className="space-y-4">
          <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-sky-400">
                  Integrated Testing Center (Real Execution — Zero Simulated Results)
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Executes real unit tests, offline DB/tombstone checks, live Express endpoint probes, ESLint rules check, TypeScript, and Vite production build.
                </p>
              </div>
              <button
                type="button"
                disabled={runningSuiteId !== null}
                onClick={() => void handleRunTestSuite('all_core_suites')}
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                <span>
                  {runningSuiteId === 'all_core_suites' ? 'Executing...' : 'Run All Core Suites'}
                </span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
              {testSuites.map((s) => (
                <div
                  key={s.id}
                  className="p-3 rounded-xl bg-slate-900/75 border border-slate-800 flex items-start justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <span className="px-2 py-0.5 rounded bg-slate-800 text-sky-300 font-mono text-[10px] uppercase">
                      {s.category}
                    </span>
                    <p className="font-extrabold text-white">{s.name}</p>
                    <p className="text-[11px] text-slate-400">{s.description}</p>
                  </div>
                  <button
                    type="button"
                    disabled={runningSuiteId !== null}
                    onClick={() => void handleRunTestSuite(s.id)}
                    className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <Play className="w-3 h-3" />
                    <span>{runningSuiteId === s.id ? 'Running...' : 'Run'}</span>
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-2.5">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-sky-400">
              Test Execution Results ({testRuns.length})
            </h4>
            {testRuns.length === 0 ? (
              <p className="text-xs text-slate-400 py-4 text-center">No test suites run yet.</p>
            ) : (
              <div className="space-y-2">
                {testRuns.map((r) => {
                  const isExp = expandedRunId === r.id;
                  return (
                    <div
                      key={r.id}
                      className="p-3 rounded-xl bg-slate-900/80 border border-slate-800 space-y-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="font-extrabold text-white">{r.suiteName}</p>
                          <p className="text-[10px] font-mono text-slate-400">
                            Total: {r.total} · Passed: {r.passed} · Failed: {r.failed} · Skipped:{' '}
                            {r.skipped} · Duration: {r.durationMs}ms ·{' '}
                            {new Date(r.executedAt).toLocaleString()}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded-lg border text-[10px] font-extrabold uppercase ${
                              r.status === 'passed'
                                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                                : 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                            }`}
                          >
                            {r.status}
                          </span>
                          <button
                            type="button"
                            onClick={() => setExpandedRunId(isExp ? null : r.id)}
                            className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-200 text-[10px] font-bold cursor-pointer"
                          >
                            {isExp ? 'Hide Log' : 'Details'}
                          </button>
                        </div>
                      </div>
                      {isExp && (
                        <div className="space-y-1.5 pt-2 border-t border-slate-800">
                          {r.failureDetails.length > 0 && (
                            <div className="p-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-[11px] font-mono text-rose-200">
                              {r.failureDetails.map((f, idx) => (
                                <p key={idx}>{f}</p>
                              ))}
                            </div>
                          )}
                          <pre className="p-2.5 rounded-lg bg-[#040812] text-[10px] font-mono text-slate-300 overflow-x-auto whitespace-pre-wrap">
                            {r.outputSummary}
                          </pre>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 7: MODULE HEALTH */}
      {subTab === 'modules' && (
        <ModuleHealthPanel
          modules={modules}
          onRefresh={() => void loadAllRepairData()}
          onOpenFileInEditor={(fp) => void openFileInEditor(fp)}
        />
      )}

      {/* TAB 8: MONITORS & SECURITY */}
      {subTab === 'monitors' && (
        <SystemMonitorsAndSecurityPanel
          monitors={monitors}
          securityScan={securityScan}
          adminUid={adminUid}
          scanningSecurity={scanningSecurity}
          onRefreshMonitors={() => void loadAllRepairData()}
          onRunSecurityScan={() => void handleRunSecurityScan()}
        />
      )}

      {/* TAB 9: GEMINI USAGE, ALERTS & AUDIT */}
      {subTab === 'gemini_audit' && (
        <GeminiNotificationsAuditPanel
          geminiUsage={overview?.geminiUsage || null}
          supportedFreeModels={
            overview?.supportedFreeModels || [
              'gemini-helium',
              'gemini-4-hydrogen',
              'gemini-3.5-flash-lite',
            ]
          }
          notifications={notifications}
          auditLogs={auditLogs}
          testingGemini={testingGemini}
          onSaveGeminiModel={(m) => void handleSaveGeminiModel(m)}
          onTestGeminiConnection={() => void handleTestGeminiConnection()}
          onMarkRead={(id) => void handleMarkNotificationRead(id)}
          onMarkAllRead={() => void handleMarkAllNotificationsRead()}
          onOpenError={(eid) => void handleInspectError(eid)}
        />
      )}

      {/* APPLY PATCH CONFIRMATION MODAL */}
      {applyConfirmModal && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-md admin-glass-card rounded-3xl p-5 space-y-4 border border-sky-400/30">
            <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-400" />
              <span>Approve &amp; Apply Code Patch</span>
            </h3>
            <div className="text-xs space-y-1.5 text-slate-300">
              <p>
                Target File:{' '}
                <strong className="font-mono text-sky-300">{applyConfirmModal.filePath}</strong>
              </p>
              <p>
                Component: <strong>{applyConfirmModal.componentOrFunction}</strong>
              </p>
              <p>{applyConfirmModal.sideEffectsWarning}</p>
              <p className="text-emerald-300 font-semibold">
                A SHA-256 recoverable backup checkpoint is created automatically before writing, and post-apply TypeScript verification triggers auto-rollback if anything fails.
              </p>
            </div>
            {applyConfirmModal.securitySensitive && (
              <label className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 flex items-start gap-2 text-xs text-rose-100 cursor-pointer">
                <input
                  type="checkbox"
                  checked={securityConfirmChecked}
                  onChange={(e) => setSecurityConfirmChecked(e.target.checked)}
                  className="mt-0.5 accent-rose-500"
                />
                <span>
                  I confirm modifying this security-sensitive file ({applyConfirmModal.filePath}) and accept Admin audit logging.
                </span>
              </label>
            )}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setApplyConfirmModal(null)}
                className="flex-1 py-2 rounded-xl bg-slate-800 text-slate-200 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={applyConfirmModal.securitySensitive && !securityConfirmChecked}
                onClick={() => void executeApplyPatch(applyConfirmModal)}
                className="flex-1 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                Approve &amp; Apply
              </button>
            </div>
          </div>
        </div>
      )}

      {/* AUTO-FIX APPROVAL MODAL */}
      {autoFixApproveModal && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-md admin-glass-card rounded-3xl p-5 space-y-4 border border-emerald-400/35">
            <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
              <Wrench className="w-4 h-4 text-emerald-400" />
              <span>Approve Safe Auto-Fix Execution</span>
            </h3>
            <div className="text-xs space-y-1.5 text-slate-300">
              <p>
                Target File:{' '}
                <strong className="font-mono text-sky-300">{autoFixApproveModal.filePath}</strong>
              </p>
              <p>
                Explanation: <span>{autoFixApproveModal.explanation}</span>
              </p>
              <p className="text-emerald-300 font-semibold">
                Creates SHA-256 backup checkpoint, applies minimal patch, runs tsc --noEmit + linked module tests, and auto-rolls back on any failure.
              </p>
            </div>
            {autoFixApproveModal.securitySensitive && (
              <label className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 flex items-start gap-2 text-xs text-rose-100 cursor-pointer">
                <input
                  type="checkbox"
                  checked={securityConfirmChecked}
                  onChange={(e) => setSecurityConfirmChecked(e.target.checked)}
                  className="mt-0.5 accent-rose-500"
                />
                <span>
                  I confirm auto-fixing this security-sensitive file ({autoFixApproveModal.filePath}).
                </span>
              </label>
            )}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setAutoFixApproveModal(null)}
                className="flex-1 py-2 rounded-xl bg-slate-800 text-slate-200 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={autoFixApproveModal.securitySensitive && !securityConfirmChecked}
                onClick={() => void handleExecuteApprovedAutoFix(autoFixApproveModal)}
                className="flex-1 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                Approve &amp; Run Fix + Verify
              </button>
            </div>
          </div>
        </div>
      )}

      {/* IGNORE WITH REASON MODAL */}
      {ignoreModalError && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-md admin-glass-card rounded-3xl p-5 space-y-4 border border-amber-400/35">
            <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
              <Ban className="w-4 h-4 text-amber-400" />
              <span>Ignore Error With Reason ({ignoreModalError.id})</span>
            </h3>
            <p className="text-xs text-slate-300">
              Severity: <strong>{ignoreModalError.severity}</strong>. Document why this report is safely ignored temporarily (logged in Admin audit trail).
            </p>
            <textarea
              rows={3}
              value={ignoreReasonInput}
              onChange={(e) => setIgnoreReasonInput(e.target.value)}
              placeholder="e.g., Minor UI label cosmetic notice; does not affect calculations or user records."
              className="neu-inset w-full p-3 rounded-xl text-xs text-slate-100 outline-none"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setIgnoreModalError(null)}
                className="flex-1 py-2 rounded-xl bg-slate-800 text-slate-200 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={ignoreReasonInput.trim().length < 3}
                onClick={() => void handleIgnoreErrorSubmit()}
                className="flex-1 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                Confirm Ignore
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DELETE HISTORICAL ERROR REPORT DIALOG */}
      <ConfirmDialog
        isOpen={deleteConfirmError !== null}
        onCancel={() => setDeleteConfirmError(null)}
        language={language}
        title="Delete Historical Error Report?"
        message={
          deleteConfirmError
            ? `Deletes ${deleteConfirmError.id} (${deleteConfirmError.status}) from the error history list. Zero application records or user data are deleted.`
            : ''
        }
        confirmLabel="Delete Old Report"
        cancelLabel="Cancel"
        destructive={true}
        onConfirm={async () => {
          if (deleteConfirmError) {
            await handleDeleteOldErrorReport(deleteConfirmError);
          }
        }}
      />

      {/* ROLLBACK CONFIRMATION DIALOG */}
      <ConfirmDialog
        isOpen={rollbackConfirmModal !== null}
        onCancel={() => setRollbackConfirmModal(null)}
        language={language}
        title="Rollback File to Backup Checkpoint?"
        message={
          rollbackConfirmModal
            ? `This restores ${rollbackConfirmModal.filePath} to checkpoint ${rollbackConfirmModal.id}. All user data and audit logs remain preserved.`
            : ''
        }
        confirmLabel="Rollback File"
        cancelLabel="Cancel"
        destructive={true}
        onConfirm={async () => {
          if (rollbackConfirmModal) {
            await executeRollback(rollbackConfirmModal);
          }
        }}
      />
    </div>
  );
};
