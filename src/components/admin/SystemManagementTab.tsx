/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — SUPER ADMIN SYSTEM MANAGEMENT TAB
 * Restricted strictly to verified SUPER_ADMIN (gaulecalculator@gmail.com + role='admin').
 * Implements all 9 System Management modules with truthful live statuses:
 * 1. Feature Flags Management
 * 2. Error Tracking Dashboard
 * 3. Health Check Dashboard
 * 4. CDN Management
 * 5. Database Index Monitoring
 * 6. Package Update Management
 * 7. System Performance Monitoring
 * 8. Redis Cache Management
 * 9. RBAC Management (SUPER_ADMIN ONLY)
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  Flag,
  Bug,
  HeartPulse,
  Cloud,
  Database,
  Package,
  Gauge,
  Server,
  ShieldCheck,
  RefreshCw,
  CheckCircle2,
  Trash2,
  AlertTriangle,
  Sliders,
} from 'lucide-react';
import { Language, ProtectedAppConfig, ToolCategory } from '../../types';
import { adminRoleManager } from '../../utils/adminRoleManager';
import { appConfigManager } from '../../utils/appConfigManager';
import { ALL_CALCULATORS, getToolName } from '../../data/calculatorList';
import { playTapSound } from '../../utils/audio';

type SystemModuleId =
  | 'overview'
  | 'feature_flags'
  | 'errors'
  | 'health'
  | 'cdn'
  | 'indexes'
  | 'packages'
  | 'performance'
  | 'redis'
  | 'rbac';

type TruthfulStatus =
  | 'CONNECTED'
  | 'NOT CONNECTED'
  | 'HEALTHY'
  | 'WARNING'
  | 'ERROR'
  | 'PENDING'
  | 'DISABLED';

interface SystemManagementTabProps {
  language: Language;
  showToast: (msg: string) => void;
}

const STATUS_BADGE_CLASSES: Record<TruthfulStatus, string> = {
  CONNECTED:
    'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  HEALTHY:
    'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  WARNING:
    'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30',
  PENDING:
    'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30',
  'NOT CONNECTED':
    'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30',
  DISABLED:
    'bg-slate-500/15 text-slate-600 dark:text-slate-400 border-slate-500/30',
  ERROR:
    'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
};

const StatusBadge: React.FC<{ status?: TruthfulStatus | string }> = ({ status }) => {
  const s = (status || 'PENDING') as TruthfulStatus;
  const cls =
    STATUS_BADGE_CLASSES[s] ||
    'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30';
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-lg text-[10px] font-extrabold border tracking-wide uppercase shrink-0 ${cls}`}
    >
      {s}
    </span>
  );
};

async function fetchAdminSystemJson<T = any>(
  endpoint: string,
  options?: RequestInit
): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> {
  const token = await adminRoleManager.getFreshAdminAuthToken();
  if (!token) {
    return {
      ok: false,
      status: 401,
      data: null,
      error: 'Admin session verification token unavailable. Please re-verify Google Sign-In.',
    };
  }
  const resp = await fetch(`/api/v1/admin/system${endpoint}`, {
    ...options,
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(options?.headers || {}),
    },
  });
  let parsed: any = null;
  try {
    parsed = await resp.json();
  } catch {
    parsed = null;
  }
  if (!resp.ok) {
    return {
      ok: false,
      status: resp.status,
      data: parsed,
      error: parsed?.error || `HTTP ${resp.status}`,
    };
  }
  return { ok: true, status: resp.status, data: parsed };
}

export const SystemManagementTab: React.FC<SystemManagementTabProps> = ({
  language,
  showToast,
}) => {
  const [subTab, setSubTab] = useState<SystemModuleId>('overview');
  const [loading, setLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [overview, setOverview] = useState<any>(null);
  const [healthData, setHealthData] = useState<any>(null);
  const [errorsData, setErrorsData] = useState<any>(null);
  const [errorCatFilter, setErrorCatFilter] = useState('all');
  const [errorStatusFilter, setErrorStatusFilter] = useState('all');
  const [cdnData, setCdnData] = useState<any>(null);
  const [indexesData, setIndexesData] = useState<any>(null);
  const [packagesData, setPackagesData] = useState<any>(null);
  const [checkingPackages, setCheckingPackages] = useState(false);
  const [perfData, setPerfData] = useState<any>(null);
  const [redisData, setRedisData] = useState<any>(null);
  const [redisTtlInput, setRedisTtlInput] = useState('300');
  const [rbacData, setRbacData] = useState<any>(null);

  const [appConfig, setAppConfig] = useState<ProtectedAppConfig>(() => appConfigManager.getConfig());
  const [savingFlags, setSavingFlags] = useState(false);

  useEffect(() => {
    return appConfigManager.subscribe(setAppConfig);
  }, []);

  const loadModuleData = useCallback(async (target: SystemModuleId) => {
    setLoading(true);
    setAuthError(null);
    try {
      if (target === 'overview') {
        const res = await fetchAdminSystemJson('/overview');
        if (!res.ok) setAuthError(res.error || 'Failed to load overview');
        else setOverview(res.data);
      } else if (target === 'health') {
        const res = await fetchAdminSystemJson('/health');
        if (!res.ok) setAuthError(res.error || 'Failed to run health checks');
        else setHealthData(res.data?.health || null);
      } else if (target === 'errors') {
        const qs = new URLSearchParams({
          category: errorCatFilter,
          status: errorStatusFilter,
        }).toString();
        const res = await fetchAdminSystemJson(`/errors?${qs}`);
        if (!res.ok) setAuthError(res.error || 'Failed to load error reports');
        else setErrorsData(res.data);
      } else if (target === 'cdn') {
        const res = await fetchAdminSystemJson('/cdn');
        if (!res.ok) setAuthError(res.error || 'Failed to inspect CDN');
        else setCdnData(res.data?.cdn || null);
      } else if (target === 'indexes') {
        const res = await fetchAdminSystemJson('/indexes');
        if (!res.ok) setAuthError(res.error || 'Failed to inspect Firestore indexes');
        else setIndexesData(res.data?.indexes || null);
      } else if (target === 'packages') {
        const res = await fetchAdminSystemJson('/packages');
        if (!res.ok) setAuthError(res.error || 'Failed to inspect packages');
        else setPackagesData(res.data?.packagesReport || null);
      } else if (target === 'performance') {
        const res = await fetchAdminSystemJson('/performance');
        if (!res.ok) setAuthError(res.error || 'Failed to load performance telemetry');
        else setPerfData(res.data?.performance || null);
      } else if (target === 'redis') {
        const res = await fetchAdminSystemJson('/redis');
        if (!res.ok) setAuthError(res.error || 'Failed to inspect Redis status');
        else {
          setRedisData(res.data?.redis || null);
          if (res.data?.redis?.config?.defaultTtlSeconds) {
            setRedisTtlInput(String(res.data.redis.config.defaultTtlSeconds));
          }
        }
      } else if (target === 'rbac') {
        const res = await fetchAdminSystemJson('/rbac');
        if (!res.ok) setAuthError(res.error || 'Failed to inspect RBAC state');
        else setRbacData(res.data?.rbac || null);
      } else if (target === 'feature_flags') {
        const res = await fetchAdminSystemJson('/feature-flags');
        if (!res.ok) setAuthError(res.error || 'Failed to load server feature flags');
      }
    } finally {
      setLoading(false);
    }
  }, [errorCatFilter, errorStatusFilter]);

  useEffect(() => {
    void loadModuleData(subTab);
  }, [subTab, loadModuleData]);

  const syncFeatureFlagsToServerAndFirestore = async (
    updates: Partial<ProtectedAppConfig['features']>
  ) => {
    setSavingFlags(true);
    try {
      const firestoreRes = await appConfigManager.updateFeatureAvailability(updates);
      const latest = appConfigManager.getConfig().features;
      const srvRes = await fetchAdminSystemJson('/feature-flags', {
        method: 'PUT',
        body: JSON.stringify(latest),
      });
      if (!firestoreRes.success && !srvRes.ok) {
        showToast(firestoreRes.error || srvRes.error || 'Failed to update feature flags');
      } else {
        showToast('Feature flags updated & audit logged');
      }
    } finally {
      setSavingFlags(false);
    }
  };

  const handleToggleToolDisabled = (toolId: string) => {
    const current = appConfig.features.disabledToolIds || [];
    const next = current.includes(toolId)
      ? current.filter((x) => x !== toolId)
      : [...current, toolId];
    void syncFeatureFlagsToServerAndFirestore({ disabledToolIds: next });
  };

  const handleToggleToolTesting = (toolId: string) => {
    const current = appConfig.features.testingToolIds || [];
    const next = current.includes(toolId)
      ? current.filter((x) => x !== toolId)
      : [...current, toolId];
    void syncFeatureFlagsToServerAndFirestore({ testingToolIds: next });
  };

  const handleToggleRemoteFlag = (key: string, currentVal: boolean) => {
    const nextRemote = {
      ...(appConfig.features.remoteConfigFlags || {}),
      [key]: !currentVal,
    };
    void syncFeatureFlagsToServerAndFirestore({ remoteConfigFlags: nextRemote });
  };

  const handleResetSafeDefaults = () => {
    void syncFeatureFlagsToServerAndFirestore({
      disabledToolIds: [],
      disabledCategories: [] as ToolCategory[],
      testingToolIds: [],
      disableHamroPasal: false,
      disableBankInvestment: false,
      remoteConfigFlags: {
        enableWebpOptimization: true,
        enableLazyImageLoading: true,
        enableCursorPagination: true,
        paginationPageSize: 20,
        enablePerfTelemetry: true,
      },
    });
  };

  const handleResolveError = async (id: string, status: 'resolved' | 'open') => {
    const res = await fetchAdminSystemJson(`/errors/${encodeURIComponent(id)}/resolve`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    if (res.ok) {
      showToast(status === 'resolved' ? 'Error marked resolved' : 'Error reopened');
      void loadModuleData('errors');
    } else {
      showToast(res.error || 'Unable to update error status');
    }
  };

  const handleClearResolvedErrors = async () => {
    const res = await fetchAdminSystemJson('/errors/resolved', { method: 'DELETE' });
    if (res.ok) {
      showToast(`Cleared ${res.data?.removed ?? 0} resolved report(s)`);
      void loadModuleData('errors');
    }
  };

  const handleCheckOutdatedPackages = async () => {
    setCheckingPackages(true);
    try {
      const res = await fetchAdminSystemJson('/packages/check', { method: 'POST' });
      if (res.ok) {
        setPackagesData(res.data?.packagesReport || null);
        showToast('Package registry & vulnerability check completed (read-only)');
      } else {
        showToast(res.error || 'Package check failed');
      }
    } finally {
      setCheckingPackages(false);
    }
  };

  const handleUpdateRedisTtl = async () => {
    const ttl = Math.max(15, parseInt(redisTtlInput, 10) || 300);
    const res = await fetchAdminSystemJson('/redis/config', {
      method: 'PUT',
      body: JSON.stringify({ defaultTtlSeconds: ttl }),
    });
    if (res.ok) {
      setRedisData(res.data?.redis || null);
      showToast(`Redis default TTL set to ${ttl}s`);
    } else {
      showToast(res.error || 'Failed to update Redis TTL');
    }
  };

  const handleClearRedisCache = async () => {
    const res = await fetchAdminSystemJson('/redis/clear', { method: 'POST' });
    if (res.data?.redis) setRedisData(res.data.redis);
    if (res.ok) {
      showToast(`Cleared ${res.data?.clearResult?.cleared ?? 0} Redis cache key(s)`);
    } else {
      showToast(res.data?.clearResult?.error || res.error || 'Redis cache not connected');
    }
  };

  const modulesNav: Array<{ id: SystemModuleId; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: 'Overview', icon: <Sliders className="w-3.5 h-3.5" /> },
    { id: 'feature_flags', label: 'Feature Flags', icon: <Flag className="w-3.5 h-3.5" /> },
    { id: 'errors', label: 'Errors', icon: <Bug className="w-3.5 h-3.5" /> },
    { id: 'health', label: 'Health Check', icon: <HeartPulse className="w-3.5 h-3.5" /> },
    { id: 'cdn', label: 'CDN & SSL', icon: <Cloud className="w-3.5 h-3.5" /> },
    { id: 'indexes', label: 'DB Indexes', icon: <Database className="w-3.5 h-3.5" /> },
    { id: 'packages', label: 'Packages', icon: <Package className="w-3.5 h-3.5" /> },
    { id: 'performance', label: 'Performance', icon: <Gauge className="w-3.5 h-3.5" /> },
    { id: 'redis', label: 'Redis Cache', icon: <Server className="w-3.5 h-3.5" /> },
    { id: 'rbac', label: 'RBAC Policy', icon: <ShieldCheck className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="space-y-4">
      {/* Header Card */}
      <div className="neu-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#2455C5] dark:text-[#7BA5FF]">
            SUPER_ADMIN ONLY • ZERO FAKE METRICS
          </p>
          <h3 className="text-sm sm:text-base font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate">
            SYSTEM MANAGEMENT
          </h3>
        </div>
        <button
          type="button"
          onClick={() => {
            playTapSound();
            void loadModuleData(subTab);
          }}
          disabled={loading}
          className="neu-btn px-3 py-2 rounded-xl text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Sub-module Pill Navigation */}
      <div className="flex flex-wrap gap-1.5">
        {modulesNav.map((item) => {
          const active = subTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                playTapSound();
                setSubTab(item.id);
              }}
              className={`min-h-[34px] px-2.5 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-1.5 cursor-pointer transition ${
                active
                  ? 'neu-btn-blue text-white'
                  : 'neu-btn text-[#18243A] dark:text-[#EFF4FB]'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {authError && (
        <div className="neu-card rounded-2xl p-3.5 border border-rose-500/30 bg-rose-500/10 text-xs font-bold text-rose-700 dark:text-rose-300 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{authError}</span>
        </div>
      )}

      {/* 0. OVERVIEW GRID */}
      {subTab === 'overview' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {[
            { id: 'feature_flags', title: '1. Feature Flags', status: overview?.statuses?.featureFlags || 'HEALTHY', desc: `${(appConfig.features.disabledToolIds || []).length} disabled • ${(appConfig.features.testingToolIds || []).length} testing` },
            { id: 'errors', title: '2. Error Tracking', status: overview?.statuses?.errors || 'PENDING', desc: 'Categorized & PII-redacted' },
            { id: 'health', title: '3. Health Check', status: overview?.statuses?.health || 'PENDING', desc: 'Auth, Firestore, Storage, Sync' },
            { id: 'cdn', title: '4. Cloudflare CDN & SSL', status: overview?.statuses?.cdn || 'NOT CONNECTED', desc: 'Edge headers, DNS & TLS check' },
            { id: 'indexes', title: '5. Database Indexes', status: overview?.statuses?.indexes || 'PENDING', desc: 'Firestore composite index audit' },
            { id: 'packages', title: '6. Package Updates', status: overview?.statuses?.packages || 'PENDING', desc: 'Safe read-only audit & versions' },
            { id: 'performance', title: '7. Performance Telemetry', status: overview?.statuses?.performance || 'PENDING', desc: 'API p50/p95, Web Vitals, Queue' },
            { id: 'redis', title: '8. Redis Cache', status: overview?.statuses?.redis || 'NOT CONNECTED', desc: 'Optional server non-PII cache' },
            { id: 'rbac', title: '9. RBAC (SUPER_ADMIN)', status: overview?.statuses?.rbac || 'HEALTHY', desc: 'Single-role policy enforced' },
          ].map((card) => (
            <button
              key={card.id}
              type="button"
              onClick={() => setSubTab(card.id as SystemModuleId)}
              className="neu-pressable rounded-2xl p-3.5 text-left space-y-2 cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate">
                  {card.title}
                </span>
                <StatusBadge status={card.status} />
              </div>
              <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] truncate">{card.desc}</p>
            </button>
          ))}
        </div>
      )}

      {/* 1. FEATURE FLAGS MANAGEMENT */}
      {subTab === 'feature_flags' && (
        <div className="space-y-4">
          <div className="neu-card rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#2455C5] dark:text-[#7BA5FF]">
                  Remote Runtime Flags & Optimization Controls
                </h4>
                <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8]">
                  Changes apply remotely and record an audit trail with safe defaults.
                </p>
              </div>
              <button
                type="button"
                disabled={savingFlags}
                onClick={handleResetSafeDefaults}
                className="neu-btn px-3 py-1.5 rounded-xl text-[11px] font-bold text-[#18243A] dark:text-[#EFF4FB] cursor-pointer"
              >
                Restore Safe Defaults
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {[
                { key: 'enableWebpOptimization', label: 'Client Image to WebP Optimization' },
                { key: 'enableLazyImageLoading', label: 'Lazy Image Loading' },
                { key: 'enableCursorPagination', label: 'Cursor-Based Pagination' },
                { key: 'enablePerfTelemetry', label: 'Anonymized Performance Telemetry' },
              ].map((flag) => {
                const enabled = Boolean(
                  appConfig.features.remoteConfigFlags?.[flag.key] ?? true
                );
                return (
                  <div
                    key={flag.key}
                    className="neu-inset-sm rounded-xl p-3 flex items-center justify-between gap-2"
                  >
                    <span className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB]">
                      {flag.label}
                    </span>
                    <button
                      type="button"
                      disabled={savingFlags}
                      onClick={() => handleToggleRemoteFlag(flag.key, enabled)}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-extrabold cursor-pointer ${
                        enabled
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-400/30 text-[#18243A] dark:text-[#EFF4FB]'
                      }`}
                    >
                      {enabled ? 'ENABLED' : 'DISABLED'}
                    </button>
                  </div>
                );
              })}

              <div className="neu-inset-sm rounded-xl p-3 flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB]">
                  Hamro Pasal Suite
                </span>
                <button
                  type="button"
                  disabled={savingFlags}
                  onClick={() =>
                    void syncFeatureFlagsToServerAndFirestore({
                      disableHamroPasal: !appConfig.features.disableHamroPasal,
                    })
                  }
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-extrabold cursor-pointer ${
                    !appConfig.features.disableHamroPasal
                      ? 'bg-emerald-600 text-white'
                      : 'bg-rose-600 text-white'
                  }`}
                >
                  {appConfig.features.disableHamroPasal ? 'DISABLED' : 'ENABLED'}
                </button>
              </div>
            </div>
          </div>

          {/* Per-tool Enable/Disable & Testing Flags */}
          <div className="neu-card rounded-2xl p-4 space-y-2.5">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#18243A] dark:text-[#EFF4FB]">
              Calculator Tool Availability & Testing Flags
            </h4>
            <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
              {ALL_CALCULATORS.map((tool) => {
                const isDisabled = appConfig.features.disabledToolIds.includes(tool.id);
                const isTesting = (appConfig.features.testingToolIds || []).includes(tool.id);
                return (
                  <div
                    key={tool.id}
                    className="neu-inset-sm rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] truncate">
                        {getToolName(tool, language)}
                      </p>
                      <p className="text-[10px] text-[#68758A] dark:text-[#94A3B8]">
                        {tool.id} • {tool.category}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={savingFlags}
                        onClick={() => handleToggleToolTesting(tool.id)}
                        className={`px-2 py-1 rounded-lg text-[10px] font-extrabold cursor-pointer ${
                          isTesting
                            ? 'bg-amber-500 text-white'
                            : 'neu-btn text-[#68758A] dark:text-[#94A3B8]'
                        }`}
                      >
                        {isTesting ? 'TESTING' : 'PROD'}
                      </button>
                      <button
                        type="button"
                        disabled={savingFlags}
                        onClick={() => handleToggleToolDisabled(tool.id)}
                        className={`px-2 py-1 rounded-lg text-[10px] font-extrabold cursor-pointer ${
                          isDisabled
                            ? 'bg-rose-600 text-white'
                            : 'bg-emerald-600 text-white'
                        }`}
                      >
                        {isDisabled ? 'DISABLED' : 'LIVE'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Audit History */}
          <div className="neu-card rounded-2xl p-4 space-y-2">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#18243A] dark:text-[#EFF4FB]">
              Feature Flag Change History
            </h4>
            {(appConfig.features.auditHistory || []).length === 0 ? (
              <p className="text-xs text-[#68758A] dark:text-[#94A3B8]">No configuration changes recorded yet.</p>
            ) : (
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {(appConfig.features.auditHistory || []).map((entry) => (
                  <div key={entry.id} className="neu-inset-sm rounded-xl p-2.5 text-[11px] flex flex-wrap justify-between gap-2">
                    <span className="font-bold text-[#18243A] dark:text-[#EFF4FB]">{entry.summary}</span>
                    <span className="text-[#68758A] dark:text-[#94A3B8] tabular-nums">
                      {entry.changedBy} • {new Date(entry.changedAt).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 2. ERROR TRACKING DASHBOARD */}
      {subTab === 'errors' && (
        <div className="space-y-3">
          <div className="neu-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                Open: {errorsData?.openCount ?? 0}
              </span>
              <span className="font-extrabold text-rose-600 dark:text-rose-400">
                Critical: {errorsData?.criticalOpenCount ?? 0}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={errorCatFilter}
                onChange={(e) => setErrorCatFilter(e.target.value)}
                aria-label="Filter errors by category"
                className="neu-inset-sm rounded-xl px-2.5 py-1.5 text-[11px] font-bold outline-none"
              >
                <option value="all">All Categories</option>
                <option value="app">App</option>
                <option value="firebase">Firebase</option>
                <option value="auth">Auth</option>
                <option value="database">Database</option>
                <option value="storage">Storage</option>
                <option value="api">API</option>
                <option value="network">Network</option>
              </select>
              <select
                value={errorStatusFilter}
                onChange={(e) => setErrorStatusFilter(e.target.value)}
                aria-label="Filter errors by status"
                className="neu-inset-sm rounded-xl px-2.5 py-1.5 text-[11px] font-bold outline-none"
              >
                <option value="all">All Status</option>
                <option value="open">Open</option>
                <option value="resolved">Resolved</option>
              </select>
              <button
                type="button"
                onClick={handleClearResolvedErrors}
                className="neu-btn px-2.5 py-1.5 rounded-xl text-[11px] font-bold text-rose-700 dark:text-rose-300 flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                <span>Clear Resolved</span>
              </button>
            </div>
          </div>

          <div className="neu-card rounded-2xl p-4 space-y-2">
            {!errorsData?.reports?.length ? (
              <p className="text-xs text-[#68758A] dark:text-[#94A3B8]">
                No matching redacted error reports recorded. Passwords, tokens, and private calculations are strictly stripped.
              </p>
            ) : (
              <div className="space-y-2 max-h-96 overflow-y-auto">
                {errorsData.reports.map((rep: any) => (
                  <div
                    key={rep.id}
                    className="neu-inset-sm rounded-xl p-3 space-y-1.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <StatusBadge
                          status={
                            rep.status === 'resolved'
                              ? 'HEALTHY'
                              : rep.severity === 'critical' || rep.severity === 'high'
                              ? 'ERROR'
                              : 'WARNING'
                          }
                        />
                        <span className="font-extrabold uppercase text-[10px] text-[#2455C5] dark:text-[#7BA5FF]">
                          {rep.category} • {rep.code}
                        </span>
                        <span className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8]">
                          ×{rep.frequency} ({rep.platform})
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void handleResolveError(
                            rep.id,
                            rep.status === 'resolved' ? 'open' : 'resolved'
                          )
                        }
                        className="neu-btn px-2 py-1 rounded-lg text-[10px] font-bold cursor-pointer"
                      >
                        {rep.status === 'resolved' ? 'Reopen' : 'Mark Resolved'}
                      </button>
                    </div>
                    <p className="text-[11px] font-semibold text-[#18243A] dark:text-[#EFF4FB] break-words">
                      {rep.message}
                    </p>
                    <p className="text-[10px] text-[#68758A] dark:text-[#94A3B8] tabular-nums">
                      Source: {rep.source} • Last seen: {new Date(rep.lastSeenAt).toLocaleString()}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 3. HEALTH CHECK DASHBOARD */}
      {subTab === 'health' && (
        <div className="neu-card rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#18243A] dark:text-[#EFF4FB]">
                Live Service Availability
              </h4>
              <p className="text-[10px] text-[#68758A] dark:text-[#94A3B8] tabular-nums">
                Last Successful Check:{' '}
                {healthData?.lastSuccessfulHealthCheckAt
                  ? new Date(healthData.lastSuccessfulHealthCheckAt).toLocaleString()
                  : 'Pending'}
              </p>
            </div>
            <StatusBadge status={healthData?.overallStatus || 'PENDING'} />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {(healthData?.services || []).map((svc: any) => (
              <div key={svc.key} className="neu-inset-sm rounded-xl p-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                    {svc.name}
                  </span>
                  <StatusBadge status={svc.status} />
                </div>
                <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] break-words">
                  {svc.detail}
                </p>
                {svc.latencyMs !== null && svc.latencyMs !== undefined && (
                  <p className="text-[10px] font-bold text-[#2455C5] dark:text-[#7BA5FF] tabular-nums">
                    Probe Latency: {svc.latencyMs} ms
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 4. CDN MANAGEMENT */}
      {subTab === 'cdn' && (
        <div className="neu-card rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#18243A] dark:text-[#EFF4FB]">
                Cloudflare CDN, DNS & SSL Inspection ({cdnData?.domain || 'gaulecalculator.com'})
              </h4>
              <p className="text-[10px] text-[#68758A] dark:text-[#94A3B8]">
                DNS credentials & API secrets are never stored or exposed in UI.
              </p>
            </div>
            <StatusBadge status={cdnData?.integrationStatus || 'NOT CONNECTED'} />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <div className="neu-inset-sm rounded-xl p-3 space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-extrabold">DNS Records</span>
                <StatusBadge status={cdnData?.dns?.status || 'PENDING'} />
              </div>
              <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] break-all">
                A: {(cdnData?.dns?.aRecords || []).join(', ') || 'None resolved'}
              </p>
              <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] break-all">
                NS: {(cdnData?.dns?.nameservers || []).join(', ') || 'None resolved'}
              </p>
            </div>

            <div className="neu-inset-sm rounded-xl p-3 space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-extrabold">SSL / TLS Certificate</span>
                <StatusBadge status={cdnData?.ssl?.status || 'PENDING'} />
              </div>
              <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8]">
                Issuer: {cdnData?.ssl?.issuer || 'Unavailable'} ({cdnData?.ssl?.protocol || '—'})
              </p>
              <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] tabular-nums">
                Days Remaining: {cdnData?.ssl?.daysRemaining ?? '—'}
              </p>
            </div>
          </div>

          <div className="space-y-1.5">
            <p className="text-[11px] font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
              Active HTTP Cache-Control Policies
            </p>
            {(cdnData?.cacheRules || []).map((rule: any) => (
              <div
                key={rule.path}
                className="neu-inset-sm rounded-xl px-3 py-2 flex flex-wrap justify-between gap-2 text-[11px]"
              >
                <span className="font-bold text-[#18243A] dark:text-[#EFF4FB]">{rule.path}</span>
                <span className="font-mono text-[10px] text-[#2455C5] dark:text-[#7BA5FF]">
                  {rule.policy}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 5. DATABASE INDEX MONITORING */}
      {subTab === 'indexes' && (
        <div className="neu-card rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#18243A] dark:text-[#EFF4FB]">
                Firestore Composite Indexes ({indexesData?.totalCompositeIndexes ?? 0})
              </h4>
              <p className="text-[10px] text-[#68758A] dark:text-[#94A3B8]">
                Missing index runtime errors: {indexesData?.runtimeMissingIndexErrors ?? 0} •{' '}
                {indexesData?.deploymentInstruction}
              </p>
            </div>
            <StatusBadge status={indexesData?.status || 'PENDING'} />
          </div>

          {indexesData?.missingDefinitions?.length > 0 && (
            <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] font-bold text-amber-800 dark:text-amber-300">
              Missing index coverage: {indexesData.missingDefinitions.join(', ')}
            </div>
          )}

          <div className="max-h-72 overflow-y-auto space-y-1.5">
            {(indexesData?.indexes || []).map((idx: any, i: number) => (
              <div
                key={`${idx.collectionGroup}_${i}`}
                className="neu-inset-sm rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
              >
                <span className="font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                  {idx.collectionGroup} ({idx.queryScope})
                </span>
                <span className="font-mono text-[10px] text-[#2455C5] dark:text-[#7BA5FF]">
                  {idx.fields.join(' + ')}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 6. PACKAGE UPDATE MANAGEMENT */}
      {subTab === 'packages' && (
        <div className="neu-card rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#18243A] dark:text-[#EFF4FB]">
                Dependencies & Security Audit ({packagesData?.totalDependencies ?? 0})
              </h4>
              <p className="text-[10px] text-[#68758A] dark:text-[#94A3B8]">
                Auto-installation is strictly disabled to prevent breaking production updates.
              </p>
            </div>
            <button
              type="button"
              disabled={checkingPackages}
              onClick={handleCheckOutdatedPackages}
              className="neu-btn-blue px-3 py-1.5 rounded-xl text-[11px] font-bold text-white cursor-pointer disabled:opacity-50"
            >
              {checkingPackages ? 'Checking npm...' : 'Run Read-Only Audit'}
            </button>
          </div>

          {packagesData?.vulnerabilities && (
            <div className="neu-inset-sm rounded-xl p-2.5 flex flex-wrap gap-3 text-[11px] font-bold">
              <span>Critical: {packagesData.vulnerabilities.critical ?? 0}</span>
              <span>High: {packagesData.vulnerabilities.high ?? 0}</span>
              <span>Moderate: {packagesData.vulnerabilities.moderate ?? 0}</span>
              <span>Low: {packagesData.vulnerabilities.low ?? 0}</span>
            </div>
          )}

          <div className="max-h-72 overflow-y-auto space-y-1.5">
            {(packagesData?.packages || []).map((dep: any) => (
              <div
                key={`${dep.section}_${dep.name}`}
                className="neu-inset-sm rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
              >
                <div className="min-w-0">
                  <span className="font-extrabold text-[#18243A] dark:text-[#EFF4FB]">{dep.name}</span>
                  <span className="ml-2 text-[10px] text-[#68758A] dark:text-[#94A3B8]">{dep.section}</span>
                </div>
                <div className="flex items-center gap-2 tabular-nums text-[10px]">
                  <span className="font-mono font-bold">v{dep.installedVersion}</span>
                  {dep.updateAvailable && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-bold">
                      Latest: {dep.latestVersion}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 7. SYSTEM PERFORMANCE MONITORING */}
      {subTab === 'performance' && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="neu-card rounded-2xl p-3">
              <p className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8]">API Avg / p95</p>
              <p className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB] tabular-nums">
                {perfData?.apiLatency?.avgMs ?? '—'} / {perfData?.apiLatency?.p95Ms ?? '—'} ms
              </p>
            </div>
            <div className="neu-card rounded-2xl p-3">
              <p className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8]">Node Heap Used</p>
              <p className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB] tabular-nums">
                {perfData?.server?.heapUsedMb ?? '—'} MB
              </p>
            </div>
            <div className="neu-card rounded-2xl p-3">
              <p className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8]">Client LCP / FCP</p>
              <p className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB] tabular-nums">
                {perfData?.clientVitals?.lcpMs ?? '—'} / {perfData?.clientVitals?.fcpMs ?? '—'} ms
              </p>
            </div>
            <div className="neu-card rounded-2xl p-3">
              <p className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8]">Firebase R / W</p>
              <p className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB] tabular-nums">
                {perfData?.firebaseActivity?.cumulativeSessionReads ?? 0} /{' '}
                {perfData?.firebaseActivity?.cumulativeSessionWrites ?? 0}
              </p>
            </div>
          </div>

          <div className="neu-card rounded-2xl p-4 space-y-2">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#18243A] dark:text-[#EFF4FB]">
              Recent API Endpoint Timings
            </h4>
            <div className="max-h-60 overflow-y-auto space-y-1.5">
              {(perfData?.apiLatency?.recentSamples || []).map((s: any, idx: number) => (
                <div
                  key={`${s.timestamp}_${idx}`}
                  className="neu-inset-sm rounded-xl px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] tabular-nums"
                >
                  <span className="font-mono font-bold truncate">
                    {s.method} {s.path}
                  </span>
                  <span className="shrink-0 font-bold text-[#2455C5] dark:text-[#7BA5FF]">
                    {s.statusCode} • {s.durationMs} ms
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 8. REDIS CACHE MANAGEMENT */}
      {subTab === 'redis' && (
        <div className="neu-card rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#18243A] dark:text-[#EFF4FB]">
                Server-Side Redis Cache (Non-PII Only)
              </h4>
              <p className="text-[10px] text-[#68758A] dark:text-[#94A3B8]">
                Used strictly when REDIS_URL is configured. Never replaces Firestore or stores private user records.
              </p>
            </div>
            <StatusBadge status={redisData?.status || 'NOT CONNECTED'} />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <div className="neu-inset-sm rounded-xl p-2.5">
              <p className="text-[10px] text-[#68758A] dark:text-[#94A3B8]">Endpoint</p>
              <p className="font-bold truncate">{redisData?.hostLabel || 'Not Configured'}</p>
            </div>
            <div className="neu-inset-sm rounded-xl p-2.5">
              <p className="text-[10px] text-[#68758A] dark:text-[#94A3B8]">Hits / Misses</p>
              <p className="font-bold tabular-nums">
                {redisData?.stats?.hits ?? 0} / {redisData?.stats?.misses ?? 0}
              </p>
            </div>
            <div className="neu-inset-sm rounded-xl p-2.5">
              <p className="text-[10px] text-[#68758A] dark:text-[#94A3B8]">Hit Rate</p>
              <p className="font-bold tabular-nums">
                {redisData?.stats?.hitRatePercent !== null && redisData?.stats?.hitRatePercent !== undefined
                  ? `${redisData.stats.hitRatePercent}%`
                  : 'N/A'}
              </p>
            </div>
            <div className="neu-inset-sm rounded-xl p-2.5">
              <p className="text-[10px] text-[#68758A] dark:text-[#94A3B8]">Ping Latency</p>
              <p className="font-bold tabular-nums">
                {redisData?.pingLatencyMs !== null && redisData?.pingLatencyMs !== undefined
                  ? `${redisData.pingLatencyMs} ms`
                  : '—'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="text-[11px] font-bold">Default TTL (sec):</label>
            <input
              type="number"
              min={15}
              max={86400}
              value={redisTtlInput}
              onChange={(e) => setRedisTtlInput(e.target.value)}
              className="neu-inset-sm w-24 px-2.5 py-1.5 rounded-xl text-xs font-bold outline-none"
            />
            <button
              type="button"
              onClick={handleUpdateRedisTtl}
              className="neu-btn px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer"
            >
              Update TTL
            </button>
            <button
              type="button"
              onClick={handleClearRedisCache}
              disabled={!redisData?.configured}
              className="neu-btn px-3 py-1.5 rounded-xl text-xs font-bold text-rose-700 dark:text-rose-300 cursor-pointer disabled:opacity-40"
            >
              Clear Namespace Cache
            </button>
          </div>
        </div>
      )}

      {/* 9. RBAC MANAGEMENT */}
      {subTab === 'rbac' && (
        <div className="neu-card rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#18243A] dark:text-[#EFF4FB]">
                Single Role Access Control Policy
              </h4>
              <p className="text-[10px] text-[#68758A] dark:text-[#94A3B8]">
                {rbacData?.verifiedVia || 'Firebase Auth + Custom Claims'}
              </p>
            </div>
            <StatusBadge status="HEALTHY" />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
            <div className="neu-inset-sm rounded-xl p-3">
              <p className="text-[10px] text-[#68758A] dark:text-[#94A3B8]">Allowed Admin Role</p>
              <p className="font-extrabold text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>SUPER_ADMIN ONLY</span>
              </p>
            </div>
            <div className="neu-inset-sm rounded-xl p-3">
              <p className="text-[10px] text-[#68758A] dark:text-[#94A3B8]">Authorized Email</p>
              <p className="font-bold truncate">{rbacData?.authorizedEmail || 'gaulecalculator@gmail.com'}</p>
            </div>
            <div className="neu-inset-sm rounded-xl p-3">
              <p className="text-[10px] text-[#68758A] dark:text-[#94A3B8]">Unauthorized Attempts</p>
              <p className="font-extrabold tabular-nums">
                {rbacData?.metrics?.unauthorizedAttempts ?? 0}
              </p>
            </div>
          </div>

          <div className="max-h-56 overflow-y-auto space-y-1.5">
            {(rbacData?.recentAccessLogs || []).map((log: any) => (
              <div
                key={log.id}
                className="neu-inset-sm rounded-xl px-3 py-2 flex flex-wrap justify-between gap-2 text-[11px]"
              >
                <span className="font-bold">
                  [{log.eventType}] {log.details}
                </span>
                <span className="text-[#68758A] dark:text-[#94A3B8] tabular-nums">
                  {new Date(log.timestamp).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
