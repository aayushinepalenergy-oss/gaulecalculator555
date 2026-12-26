/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular Monitoring, Module Health, Security Scanner, Gemini Usage,
 * Notifications & Audit subpanels for the Admin AI Repair Assistant.
 */

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCheck,
  CheckCircle2,
  Database,
  FileCode2,
  Flame,
  HardDrive,
  History,
  Lock,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import {
  AdminRepairAuditEntry,
  AdminRepairNotification,
  GeminiFreeTierModel,
  GeminiUsageStats,
  ModuleHealthCard,
  SecurityFinding,
} from '../../types/repairAssistant';
import { offlineRoomDb } from '../../utils/offlineRoomDb';
import { syncEngine } from '../../firebase/syncEngine';

export interface RepairMonitorsPayload {
  checkedAt: number;
  apiMonitor: {
    totalRequestsObserved: number;
    total5xxErrors: number;
    avgLatencyMs: number | null;
    uptimeSeconds: number;
    memoryRssMb: number;
    httpStatusCounts: Record<string, number>;
    recentApiErrors: Array<{
      path: string;
      method: string;
      statusCode: number;
      durationMs: number;
      timestamp: number;
    }>;
    http503Diagnostics: {
      observed503Count: number;
      adminIamConfigured: boolean;
      explanation: string;
      guidance: string[];
    };
  };
  firebaseMonitor: {
    projectId: string;
    databaseId: string;
    auth: { status: string; detail: string; latencyMs: number | null };
    firestore: {
      status: string;
      detail: string;
      latencyMs: number | null;
      compositeIndexesCount: number;
      missingIndexCount: number;
    };
    storage: {
      status: string;
      pendingUpgrade: boolean;
      detail: string;
      latencyMs: number | null;
    };
    cloudFunctions: { status: string; detail: string; latencyMs: number | null };
    securityRules: {
      firestoreRulesPresent: boolean;
      storageRulesPresent: boolean;
      lastScan: {
        scannedAt: number;
        passedCount: number;
        failedCount: number;
        findings: SecurityFinding[];
      } | null;
    };
    uidIsolationStatus: string;
    permanentDeletionLockStatus: string;
  };
  syncIntegrityMonitor: {
    serverSyncStatus: string;
    serverSyncDetail: string;
    latestClientPerf: any;
    syncErrorsRecorded: number;
    supportedSyncStates: string[];
  };
  dependencyMonitor: {
    appVersion: string;
    nodeVersion: string;
    totalDependencies: number;
    outdatedCount: number;
    vulnerabilities: Record<string, number> | null;
  };
}

function statusPillClasses(status: string): string {
  const s = status.toUpperCase();
  if (s === 'WORKING' || s === 'CONNECTED' || s === 'HEALTHY' || s === 'CONFIGURED (READY)') {
    return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35';
  }
  if (s === 'ERROR DETECTED' || s === 'ERROR' || s === 'FAILED' || s === 'API ERROR') {
    return 'bg-rose-500/15 text-rose-300 border-rose-500/35';
  }
  if (s === 'DEGRADED' || s === 'WARNING' || s === 'QUOTA EXCEEDED') {
    return 'bg-amber-500/15 text-amber-300 border-amber-500/35';
  }
  return 'bg-slate-700/60 text-slate-300 border-slate-600/60';
}

export const ModuleHealthPanel: React.FC<{
  modules: ModuleHealthCard[];
  onRefresh: () => void;
  onOpenFileInEditor: (filePath: string) => void;
}> = ({ modules, onRefresh, onOpenFileInEditor }) => {
  const [selectedMod, setSelectedMod] = useState<ModuleHealthCard | null>(modules[0] || null);

  return (
    <div className="space-y-4">
      <div className="admin-glass-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-sky-400">
            Module Health Matrix ({modules.length} Tracked Modules)
          </h3>
          <p className="text-[11px] text-slate-400 mt-0.5">
            Truthful status based on open detected errors, dependency state, and executed test suites.
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-200 flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh Matrix</span>
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {modules.map((mod) => {
          const isSelected = selectedMod?.id === mod.id;
          return (
            <button
              key={mod.id}
              type="button"
              onClick={() => setSelectedMod(mod)}
              className={`admin-glass-card rounded-2xl p-3.5 text-left transition cursor-pointer border ${
                isSelected ? 'border-sky-400/60 ring-1 ring-sky-400/40' : 'border-slate-800'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {mod.category}
                  </p>
                  <p className="text-xs font-extrabold text-white truncate mt-0.5">{mod.name}</p>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-lg border text-[10px] font-extrabold shrink-0 ${statusPillClasses(
                    mod.status
                  )}`}
                >
                  {mod.status}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 mt-2 line-clamp-2">{mod.notes}</p>
              <div className="mt-2.5 flex items-center justify-between text-[10px] text-slate-400 tabular-nums">
                <span>Open Errors: {mod.errorCount}</span>
                <span>Critical: {mod.criticalCount}</span>
              </div>
            </button>
          );
        })}
      </div>

      {selectedMod && (
        <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-3 border border-sky-400/30">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-extrabold text-white">{selectedMod.name}</h4>
              <p className="text-[11px] text-slate-400">
                Module ID: <span className="font-mono">{selectedMod.id}</span> ·{' '}
                {selectedMod.apkRebuildNote}
              </p>
            </div>
            <span
              className={`px-2.5 py-1 rounded-xl border text-[11px] font-extrabold ${statusPillClasses(
                selectedMod.status
              )}`}
            >
              {selectedMod.status}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 space-y-1.5">
              <p className="text-[10px] font-extrabold uppercase tracking-wider text-sky-400">
                Primary Source Files (Click to Inspect)
              </p>
              <div className="space-y-1">
                {selectedMod.primaryFiles.map((fp) => (
                  <button
                    key={fp}
                    type="button"
                    onClick={() => onOpenFileInEditor(fp)}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-[11px] font-mono text-sky-300 flex items-center justify-between cursor-pointer"
                  >
                    <span className="truncate">{fp}</span>
                    <FileCode2 className="w-3.5 h-3.5 shrink-0 ml-2" />
                  </button>
                ))}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 space-y-1.5">
              <p className="text-[10px] font-extrabold uppercase tracking-wider text-sky-400">
                Checked Dependencies &amp; Test History
              </p>
              <p className="text-[11px] text-slate-200">
                Dependencies:{' '}
                {selectedMod.dependencies.length > 0
                  ? selectedMod.dependencies.join(', ')
                  : 'Standalone / Zero External Dependencies'}
              </p>
              <p className="text-[11px] text-slate-400">
                Last Verified Test:{' '}
                {selectedMod.lastTestedAt
                  ? `${new Date(selectedMod.lastTestedAt).toLocaleString()} (${
                      selectedMod.lastTestPassed ? 'PASSED' : 'FAILED'
                    })`
                  : 'Not yet executed in Testing Center'}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export const SystemMonitorsAndSecurityPanel: React.FC<{
  monitors: RepairMonitorsPayload | null;
  securityScan: {
    scannedAt: number;
    passedCount: number;
    failedCount: number;
    findings: SecurityFinding[];
  } | null;
  adminUid: string;
  scanningSecurity: boolean;
  onRefreshMonitors: () => void;
  onRunSecurityScan: () => void;
}> = ({ monitors, securityScan, adminUid, scanningSecurity, onRefreshMonitors, onRunSecurityScan }) => {
  const localSyncTelemetry = useMemo(() => {
    try {
      const counts = offlineRoomDb.getCounts(adminUid || null);
      const metrics = syncEngine.getDataManagerDashboardMetrics(adminUid || '');
      const queue = adminUid && !adminUid.startsWith('guest_') ? offlineRoomDb.getSyncQueue(adminUid, true) : [];
      const failedQueueOps = queue.filter((q) => q.status === 'failed');
      const deleteOps = queue.filter((q) => q.operationType === 'PERMANENT_DELETE');
      return {
        available: true,
        isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
        counts,
        metrics,
        failedQueueOpsCount: failedQueueOps.length,
        pendingDeleteOpsCount: deleteOps.filter((d) => d.status !== 'completed').length,
        confirmedDeleteOpsCount: deleteOps.filter((d) => d.status === 'completed').length,
      };
    } catch {
      return { available: false };
    }
  }, [adminUid, monitors?.checkedAt]);

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="admin-glass-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-sky-400">
            API, Firebase, Offline Sync &amp; Security Monitors
          </h3>
          <p className="text-[11px] text-slate-400 mt-0.5">
            Live backend telemetry, HTTP error breakdown, truthful Firebase service state, and local queue health.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onRefreshMonitors}
            className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-200 flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh Monitors</span>
          </button>
          <button
            type="button"
            disabled={scanningSecurity}
            onClick={onRunSecurityScan}
            className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>{scanningSecurity ? 'Scanning...' : 'Run Security Scan'}</span>
          </button>
        </div>
      </div>

      {monitors && (
        <>
          {/* API & HTTP Status Breakdown */}
          <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-sky-400 flex items-center gap-1.5">
                <Server className="w-4 h-4" />
                <span>Express API &amp; HTTP Status Monitor</span>
              </h4>
              <span className="text-[11px] text-slate-400 font-mono tabular-nums">
                Requests: {monitors.apiMonitor.totalRequestsObserved} · Avg:{' '}
                {monitors.apiMonitor.avgLatencyMs ?? '—'} ms · Uptime:{' '}
                {monitors.apiMonitor.uptimeSeconds}s · RSS: {monitors.apiMonitor.memoryRssMb} MB
              </span>
            </div>

            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {['400', '401', '403', '404', '408', '429', '500', '502', '503', '504'].map((code) => {
                const count = monitors.apiMonitor.httpStatusCounts[code] || 0;
                return (
                  <div
                    key={code}
                    className={`p-2.5 rounded-xl border text-center tabular-nums ${
                      count > 0 && Number(code) >= 500
                        ? 'bg-rose-500/15 border-rose-500/40 text-rose-200'
                        : count > 0
                        ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                        : 'bg-slate-900/70 border-slate-800 text-slate-300'
                    }`}
                  >
                    <p className="text-[10px] font-mono font-bold">HTTP {code}</p>
                    <p className="text-sm font-extrabold mt-0.5">{count}</p>
                  </div>
                );
              })}
            </div>

            {/* Detailed HTTP 503 Diagnostics */}
            <div className="p-3.5 rounded-xl bg-slate-900/80 border border-slate-800 space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-extrabold text-amber-300 flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  HTTP 503 Diagnostics &amp; Recovery Guidance
                </span>
                <span className="text-[10px] font-mono text-slate-400">
                  Admin IAM: {monitors.apiMonitor.http503Diagnostics.adminIamConfigured ? 'Configured' : 'Preview Mode (No SA Key)'}
                </span>
              </div>
              <p className="text-[11px] text-slate-300">
                {monitors.apiMonitor.http503Diagnostics.explanation}
              </p>
              <ul className="list-disc pl-4 text-[11px] text-slate-400 space-y-0.5">
                {monitors.apiMonitor.http503Diagnostics.guidance.map((g, idx) => (
                  <li key={idx}>{g}</li>
                ))}
              </ul>
            </div>
          </div>

          {/* Firebase Services Truthful Monitor */}
          <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-sky-400 flex items-center gap-1.5">
                <Flame className="w-4 h-4 text-amber-400" />
                <span>Firebase Infrastructure Monitor</span>
              </h4>
              <span className="text-[11px] font-mono text-slate-400">
                Project: {monitors.firebaseMonitor.projectId} · DB: {monitors.firebaseMonitor.databaseId}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              {[
                { label: 'Firebase Authentication', data: monitors.firebaseMonitor.auth },
                { label: 'Cloud Firestore', data: monitors.firebaseMonitor.firestore },
                {
                  label: 'Firebase Storage',
                  data: monitors.firebaseMonitor.storage,
                  extra: monitors.firebaseMonitor.storage.pendingUpgrade
                    ? 'Pending Upgrade / Bucket Disabled'
                    : 'Active',
                },
                { label: 'Cloud Functions', data: monitors.firebaseMonitor.cloudFunctions },
              ].map((svc) => (
                <div
                  key={svc.label}
                  className="p-3 rounded-xl bg-slate-900/75 border border-slate-800 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <p className="font-extrabold text-white text-[11px]">{svc.label}</p>
                    <span
                      className={`px-2 py-0.5 rounded-lg border text-[10px] font-extrabold ${statusPillClasses(
                        svc.data.status
                      )}`}
                    >
                      {svc.data.status}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400">{svc.data.detail}</p>
                  {svc.extra && (
                    <p className="text-[10px] font-bold text-amber-300">{svc.extra}</p>
                  )}
                  {svc.data.latencyMs !== null && (
                    <p className="text-[10px] font-mono text-slate-500">
                      Latency: {svc.data.latencyMs} ms
                    </p>
                  )}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
              <div className="p-3 rounded-xl bg-slate-900/60 border border-slate-800">
                <p className="font-bold text-emerald-300 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5" />
                  UID Data Isolation Guard
                </p>
                <p className="text-slate-300 mt-1">{monitors.firebaseMonitor.uidIsolationStatus}</p>
              </div>
              <div className="p-3 rounded-xl bg-slate-900/60 border border-slate-800">
                <p className="font-bold text-emerald-300 flex items-center gap-1.5">
                  <Database className="w-3.5 h-3.5" />
                  Permanent Deletion &amp; Index Safeguard
                </p>
                <p className="text-slate-300 mt-1">
                  {monitors.firebaseMonitor.permanentDeletionLockStatus} · Composite Indexes:{' '}
                  {monitors.firebaseMonitor.firestore.compositeIndexesCount}
                </p>
              </div>
            </div>
          </div>

          {/* Sync & Data Integrity Monitor */}
          <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-3 text-xs">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-sky-400 flex items-center gap-1.5">
              <HardDrive className="w-4 h-4" />
              <span>Offline-First Sync &amp; Local Room Integrity Monitor</span>
            </h4>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="p-3 rounded-xl bg-slate-900/75 border border-slate-800">
                <p className="text-[10px] text-slate-400">Server Sync Monitor</p>
                <p className="font-extrabold text-white mt-0.5">
                  {monitors.syncIntegrityMonitor.serverSyncStatus}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-slate-900/75 border border-slate-800">
                <p className="text-[10px] text-slate-400">Client Pending Uploads</p>
                <p className="font-extrabold text-amber-300 mt-0.5 tabular-nums">
                  {localSyncTelemetry.available
                    ? localSyncTelemetry.metrics?.pendingUploadsCount ?? 0
                    : '—'}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-slate-900/75 border border-slate-800">
                <p className="text-[10px] text-slate-400">Client Failed Sync Ops</p>
                <p className="font-extrabold text-rose-300 mt-0.5 tabular-nums">
                  {localSyncTelemetry.available
                    ? localSyncTelemetry.failedQueueOpsCount ?? 0
                    : '—'}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-slate-900/75 border border-slate-800">
                <p className="text-[10px] text-slate-400">Deletions (Pending / Confirmed)</p>
                <p className="font-extrabold text-sky-300 mt-0.5 tabular-nums">
                  {localSyncTelemetry.available
                    ? `${localSyncTelemetry.pendingDeleteOpsCount ?? 0} / ${
                        localSyncTelemetry.confirmedDeleteOpsCount ?? 0
                      }`
                    : '—'}
                </p>
              </div>
            </div>
            <p className="text-[11px] text-slate-400">
              Tracked Sync States: {monitors.syncIntegrityMonitor.supportedSyncStates.join(' · ')}
            </p>
          </div>
        </>
      )}

      {/* Security Scanner Findings */}
      <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-extrabold uppercase tracking-wider text-sky-400 flex items-center gap-1.5">
            <ShieldAlert className="w-4 h-4" />
            <span>Automated Security Scanner</span>
          </h4>
          {securityScan && (
            <span className="text-[11px] text-slate-400 tabular-nums">
              {securityScan.passedCount} passed · {securityScan.failedCount} failed ·{' '}
              {new Date(securityScan.scannedAt).toLocaleString()}
            </span>
          )}
        </div>
        {!securityScan ? (
          <p className="text-xs text-slate-400">
            Click &ldquo;Run Security Scan&rdquo; to inspect Firestore rules, Storage rules, Admin
            route guards, client secret leaks, and tombstone deletion locks.
          </p>
        ) : (
          <div className="space-y-2">
            {securityScan.findings.map((f) => (
              <div
                key={f.id}
                className={`p-3 rounded-xl border text-xs flex items-start justify-between gap-3 ${
                  f.passed
                    ? 'bg-emerald-500/10 border-emerald-500/25'
                    : 'bg-rose-500/15 border-rose-500/40'
                }`}
              >
                <div className="space-y-0.5">
                  <p className="font-extrabold text-white flex items-center gap-1.5">
                    {f.passed ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                    )}
                    <span>{f.title}</span>
                  </p>
                  <p className="text-[11px] text-slate-300">{f.detail}</p>
                  <p className="text-[10px] font-mono text-slate-400">
                    {f.area} · {f.filePath}
                  </p>
                </div>
                <span className="px-2 py-0.5 rounded-lg bg-slate-900/80 text-[10px] font-extrabold text-slate-200 shrink-0">
                  {f.passed ? 'PASS' : f.severity}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export const GeminiNotificationsAuditPanel: React.FC<{
  geminiUsage: GeminiUsageStats | null;
  supportedFreeModels: GeminiFreeTierModel[];
  notifications: AdminRepairNotification[];
  auditLogs: AdminRepairAuditEntry[];
  testingGemini?: boolean;
  onSaveGeminiModel: (model: GeminiFreeTierModel) => void;
  onTestGeminiConnection: () => void;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onOpenError: (errorId: string) => void;
}> = ({
  geminiUsage,
  supportedFreeModels,
  notifications,
  auditLogs,
  testingGemini,
  onSaveGeminiModel,
  onTestGeminiConnection,
  onMarkRead,
  onMarkAllRead,
  onOpenError,
}) => {
  const [draftModel, setDraftModel] = React.useState<GeminiFreeTierModel>(
    geminiUsage?.selectedModel || 'gemini-helium'
  );

  React.useEffect(() => {
    if (geminiUsage?.selectedModel) {
      setDraftModel(geminiUsage.selectedModel);
    }
  }, [geminiUsage?.selectedModel]);

  return (
    <div className="space-y-4">
      {/* Gemini API Usage & Server Model Manager (STRICTLY ZERO API KEY INPUT UI) */}
      <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-sky-400 flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-amber-300" />
            <span>Google Gemini Free-Tier Usage, Model &amp; Server Config</span>
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            {geminiUsage && (
              <span
                className={`px-2.5 py-0.5 rounded-lg border text-[10px] font-extrabold ${statusPillClasses(
                  geminiUsage.connectionStatus
                )}`}
              >
                {geminiUsage.connectionStatus}
              </span>
            )}
            <button
              type="button"
              disabled={testingGemini}
              onClick={onTestGeminiConnection}
              className="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-[11px] font-bold text-white flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${testingGemini ? 'animate-spin' : ''}`} />
              <span>{testingGemini ? 'Testing...' : 'Test Gemini Connection'}</span>
            </button>
          </div>
        </div>

        {geminiUsage ? (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <div className="p-3 rounded-xl bg-slate-900/75 border border-slate-800">
                <p className="text-[10px] text-slate-400">Server Env Key</p>
                <p className="font-extrabold text-white mt-0.5">
                  {geminiUsage.apiConfigured ? 'Configured (Server Only)' : 'Not Configured'}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-slate-900/75 border border-slate-800">
                <p className="text-[10px] text-slate-400">Active Free-Tier Model</p>
                <p className="font-mono font-bold text-sky-300 mt-0.5">
                  {geminiUsage.selectedModel}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-slate-900/75 border border-slate-800">
                <p className="text-[10px] text-slate-400">Requests (OK / Fail / Cache)</p>
                <p className="font-extrabold text-white mt-0.5 tabular-nums">
                  {geminiUsage.totalRequests} ({geminiUsage.successfulRequests} /{' '}
                  {geminiUsage.failedRequests} / {geminiUsage.cachedHits})
                </p>
              </div>
              <div className="p-3 rounded-xl bg-slate-900/75 border border-slate-800">
                <p className="text-[10px] text-slate-400">Est. Tokens (In / Out)</p>
                <p className="font-extrabold text-emerald-300 mt-0.5 tabular-nums">
                  {geminiUsage.estimatedInputTokens} / {geminiUsage.estimatedOutputTokens}
                </p>
              </div>
            </div>

            {/* Active Free-Tier Model Selector */}
            <div className="p-3 rounded-xl bg-slate-900/75 border border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="space-y-0.5">
                <p className="font-bold text-white">Default Server Gemini Model (Free Tier)</p>
                <p className="text-[10px] text-slate-400">
                  Switch which model the backend uses for Admin error diagnostics.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={draftModel}
                  onChange={(e) => setDraftModel(e.target.value as GeminiFreeTierModel)}
                  aria-label="Default Gemini Free-Tier Model"
                  className="neu-inset px-2.5 py-1.5 rounded-xl text-[11px] font-mono font-bold text-sky-300 outline-none"
                >
                  {(supportedFreeModels.length > 0
                    ? supportedFreeModels
                    : geminiUsage.supportedFreeModels
                  ).map((m) => (
                    <option key={m} value={m} className="bg-slate-900">
                      {m}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => onSaveGeminiModel(draftModel)}
                  className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-[11px] font-bold text-white cursor-pointer"
                >
                  Save Model
                </button>
              </div>
            </div>

            {/* Secure Server-Side Key Change Guidance (No Client Secret Exposure) */}
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-1 text-[11px] text-amber-100">
              <p className="font-extrabold flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-amber-300" />
                <span>Security Guard: How to Change / Rotate Gemini API Key</span>
              </p>
              <p className="text-slate-200 leading-relaxed">
                To keep your key safe from APK decompilation and browser leaks, API keys are never typed or stored in frontend UI inputs. To set or change your key, update the server secret{' '}
                <code className="font-mono text-sky-300">GEMINI_API_KEY</code> in{' '}
                <strong>AI Studio Settings → Secrets</strong> (or Cloud Run server environment variables), then click <strong>Test Gemini Connection</strong> above.
              </p>
            </div>

            <p className="text-[11px] text-slate-400">
              {geminiUsage.rateLimitNote} Quota Errors Observed: {geminiUsage.quotaErrors}.
            </p>
            {geminiUsage.lastError && (
              <p className="text-[11px] text-rose-300 font-mono bg-rose-500/10 border border-rose-500/30 rounded-xl p-2.5">
                Last Gemini Error: {geminiUsage.lastError}
              </p>
            )}
          </>
        ) : (
          <p className="text-xs text-slate-400">Loading usage stats...</p>
        )}
      </div>

      {/* Deduplicated Admin Notifications */}
      <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-sky-400 flex items-center gap-1.5">
            <Bell className="w-4 h-4" />
            <span>Error Alerts &amp; Notifications ({notifications.length})</span>
          </h3>
          <button
            type="button"
            onClick={onMarkAllRead}
            className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-bold text-slate-200 flex items-center gap-1 cursor-pointer"
          >
            <CheckCheck className="w-3.5 h-3.5" />
            <span>Mark All Read</span>
          </button>
        </div>

        <div className="space-y-2 max-h-72 overflow-y-auto">
          {notifications.length === 0 ? (
            <p className="text-xs text-slate-400 py-4 text-center">No repair alerts generated yet.</p>
          ) : (
            notifications.map((n) => (
              <div
                key={n.id}
                className={`p-3 rounded-xl border text-xs flex items-start justify-between gap-3 ${
                  n.read
                    ? 'bg-slate-900/50 border-slate-800 opacity-75'
                    : 'bg-rose-500/10 border-rose-500/35'
                }`}
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-extrabold ${
                        n.severity === 'CRITICAL'
                          ? 'bg-rose-600 text-white'
                          : 'bg-amber-500/20 text-amber-300'
                      }`}
                    >
                      {n.severity}
                    </span>
                    <p className="font-extrabold text-white truncate">{n.title}</p>
                    <span className="text-[10px] font-mono text-slate-400">
                      {n.occurrences}× · {new Date(n.lastTriggeredAt).toLocaleString()}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-300">{n.message}</p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {n.errorId && (
                    <button
                      type="button"
                      onClick={() => onOpenError(n.errorId!)}
                      className="px-2.5 py-1 rounded-lg bg-blue-600 text-white text-[10px] font-bold cursor-pointer"
                    >
                      Inspect
                    </button>
                  )}
                  {!n.read && (
                    <button
                      type="button"
                      onClick={() => onMarkRead(n.id)}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-200 text-[10px] font-bold cursor-pointer"
                    >
                      Mark Read
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Immutable Admin Repair Audit Log */}
      <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-3">
        <h3 className="text-xs font-extrabold uppercase tracking-wider text-sky-400 flex items-center gap-1.5">
          <History className="w-4 h-4" />
          <span>Admin Repair Activity Audit Log ({auditLogs.length})</span>
        </h3>
        <div className="divide-y divide-slate-800/80 max-h-80 overflow-y-auto">
          {auditLogs.length === 0 ? (
            <p className="text-xs text-slate-400 py-4 text-center">No repair actions logged yet.</p>
          ) : (
            auditLogs.map((a) => (
              <div key={a.id} className="py-2.5 space-y-0.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 font-mono text-[10px] font-bold">
                    {a.action}
                  </span>
                  <span className="text-[10px] font-mono text-slate-400">
                    {new Date(a.timestamp).toLocaleString()}
                  </span>
                </div>
                <p className="text-[11px] text-slate-200">{a.summary}</p>
                <p className="text-[10px] font-mono text-slate-400">
                  {a.adminEmail}
                  {a.targetPath ? ` · ${a.targetPath}` : ''}
                </p>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
