/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — ADMIN SYSTEM MANAGEMENT (ENTERPRISE COMMAND CENTER)
 * Restricted strictly to verified Admin Owner (gaulecalculator@gmail.com + role='admin').
 * Implements all 9 System Management modules with truthful live statuses & real telemetry:
 * 1. Feature Flags Management (Suite Switches + User-View 2-Column Clickable Tools Grid)
 * 2. Error Tracking Dashboard
 * 3. Health Check Dashboard
 * 4. Cloudflare CDN & SSL Inspection
 * 5. Database Index Monitoring
 * 6. Package Update Management
 * 7. System Performance Monitoring
 * 8. Redis Cache Management
 * 9. RBAC Policy (Admin Owner Only)
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
  Search,
  X,
  Store,
  Users,
  Calculator,
  ArrowLeft,
  Activity,
  ChevronRight,
  Rocket,
  Clock,
  Info,
  XCircle,
  Zap,
  Plug,
  Link2,
  FileCode2,
  Wrench,
  ShieldAlert,
  Copy,
  ChevronDown,
  ChevronUp,
  Terminal,
} from 'lucide-react';
import { Language, ProtectedAppConfig, SecurityLogEntry, ToolCategory } from '../../types';
import { adminRoleManager } from '../../utils/adminRoleManager';
import { appConfigManager, CURRENT_APP_VERSION } from '../../utils/appConfigManager';
import { ALL_CALCULATORS, getToolDesc, getToolName } from '../../data/calculatorList';
import { CalculatorIcon } from '../CalculatorIcon';
import { pick5 } from '../../utils/i18nHelper';
import { localizeNumberString } from '../../utils/universalTranslator';
import {
  filterAdminTools,
  isToolDisabledByConfig,
  summarizeToolAvailability,
  toggleIdInList,
} from '../../utils/toolFeatureFlags';
import {
  buildLatencyPolylinePoints,
  computeSystemHealthPercentage,
  formatRelativeActivityTime,
  mergeRecentAdminActivities,
} from '../../utils/adminDashboardMetrics';
import {
  analyzeSystemError,
  type ErrorDiagnosticReport,
} from '../../utils/errorDiagnosticCatalog';
import {
  computeFirebaseQuotaStats,
  fetchAdminFirebaseStorageSummary,
  FIREBASE_STORAGE_LIMIT_BYTES,
  formatFirebaseBytes,
  subscribeStorageCacheInvalidation,
} from '../../utils/firebaseUsageEstimator';
import {
  DetailedFirebaseStorageSummary,
  FIREBASE_PLAN_QUOTAS,
  StorageMeasurementStatus,
} from '../../utils/firebaseStorageMetrics';
import { ServiceConnectionKey } from '../../utils/serviceConnectionHelpers';
import { ActiveServiceSummary, ServiceConnectionModal } from './ServiceConnectionModal';
import { playTapSound } from '../../utils/audio';

export type SystemModuleId =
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
  activeSubTab?: SystemModuleId;
  onSelectSubTab?: (id: SystemModuleId) => void;
  onNavigateAdminTab?: (
    tab:
      | 'branding'
      | 'accounts'
      | 'feedback'
      | 'admob'
      | 'direct_ads'
      | 'backups'
      | 'security'
      | 'audit'
  ) => void;
  userSummary?: { totalUsers: number | null; activeToday: number | null };
  securityLogs?: SecurityLogEntry[];
  onOverviewSync?: (summary: {
    openErrors: number;
    overallHealth: string;
    firebaseConnected: boolean;
  }) => void;
}

const STATUS_BADGE_CLASSES: Record<TruthfulStatus, string> = {
  CONNECTED: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
  HEALTHY: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
  WARNING: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
  PENDING: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
  'NOT CONNECTED': 'bg-slate-500/20 text-slate-300 border-slate-500/35',
  DISABLED: 'bg-slate-500/20 text-slate-400 border-slate-600/40',
  ERROR: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
};

const StatusBadge: React.FC<{ status?: TruthfulStatus | string }> = ({ status }) => {
  const s = (status || 'PENDING') as TruthfulStatus;
  const cls =
    STATUS_BADGE_CLASSES[s] || 'bg-slate-500/20 text-slate-300 border-slate-500/35';
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-lg text-[10px] font-bold border tracking-wide uppercase shrink-0 ${cls}`}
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
    const rawErr = parsed?.error;
    const errText =
      typeof rawErr === 'string'
        ? rawErr
        : typeof rawErr?.message === 'string'
        ? rawErr.message
        : typeof parsed?.message === 'string'
        ? parsed.message
        : `HTTP ${resp.status}`;
    return {
      ok: false,
      status: resp.status,
      data: parsed,
      error: errText,
    };
  }
  return { ok: true, status: resp.status, data: parsed };
}

export const SystemManagementTab: React.FC<SystemManagementTabProps> = ({
  language,
  showToast,
  activeSubTab,
  onSelectSubTab,
  onNavigateAdminTab,
  userSummary,
  securityLogs = [],
  onOverviewSync,
}) => {
  const [internalSubTab, setInternalSubTab] = useState<SystemModuleId>('overview');
  const subTab = activeSubTab ?? internalSubTab;
  const setSubTab = useCallback(
    (next: SystemModuleId) => {
      if (onSelectSubTab) onSelectSubTab(next);
      else setInternalSubTab(next);
    },
    [onSelectSubTab]
  );

  const [loading, setLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [overview, setOverview] = useState<any>(null);
  const [healthData, setHealthData] = useState<any>(null);
  const [errorsData, setErrorsData] = useState<any>(null);
  const [errorCatFilter, setErrorCatFilter] = useState('all');
  const [errorSeverityFilter, setErrorSeverityFilter] = useState('all');
  const [errorStatusFilter, setErrorStatusFilter] = useState('all');
  const [errorToolFilter, setErrorToolFilter] = useState('all');
  const [errorSearchQuery, setErrorSearchQuery] = useState('');
  const [expandedErrorIds, setExpandedErrorIds] = useState<Record<string, boolean>>({});
  const [cdnData, setCdnData] = useState<any>(null);
  const [indexesData, setIndexesData] = useState<any>(null);
  const [packagesData, setPackagesData] = useState<any>(null);
  const [checkingPackages, setCheckingPackages] = useState(false);
  const [perfData, setPerfData] = useState<any>(null);
  const [redisData, setRedisData] = useState<any>(null);
  const [redisTtlInput, setRedisTtlInput] = useState('300');
  const [rbacData, setRbacData] = useState<any>(null);

  const [chartWindow, setChartWindow] = useState<'live' | 'session' | 'health'>('live');
  const [selectedServiceKey, setSelectedServiceKey] = useState<ServiceConnectionKey | null>(null);

  const [appConfig, setAppConfig] = useState<ProtectedAppConfig>(() => appConfigManager.getConfig());
  const [savingFlags, setSavingFlags] = useState(false);
  const [toolSearchQuery, setToolSearchQuery] = useState('');
  const [toolCategoryFilter, setToolCategoryFilter] = useState<ToolCategory>('all');
  const [firebaseUsage, setFirebaseUsage] = useState<DetailedFirebaseStorageSummary | null>(null);
  const [storageMeasureStatus, setStorageMeasureStatus] = useState<StorageMeasurementStatus>('Loading');
  const [measuringFirebase, setMeasuringFirebase] = useState(false);
  const [showStorageDetails, setShowStorageDetails] = useState(true);

  const refreshFirebaseUsage = useCallback(
    async (opts?: {
      forceRefresh?: boolean;
      serverSummaryOverride?: DetailedFirebaseStorageSummary | null;
    }) => {
      setMeasuringFirebase(true);
      setStorageMeasureStatus('Measuring');
      try {
        const result = await fetchAdminFirebaseStorageSummary({
          forceRefresh: opts?.forceRefresh,
          serverSummaryOverride: opts?.serverSummaryOverride,
        });
        setFirebaseUsage(result);
        setStorageMeasureStatus(result.status);
      } catch (err: any) {
        setStorageMeasureStatus('Failed');
        setFirebaseUsage((prev) =>
          prev
            ? {
                ...prev,
                status: 'Failed',
                warning: String(err?.message || 'Firebase measurement failed.'),
              }
            : null
        );
      } finally {
        setMeasuringFirebase(false);
      }
    },
    []
  );

  const onOverviewSyncRef = React.useRef(onOverviewSync);
  onOverviewSyncRef.current = onOverviewSync;

  useEffect(() => {
    return appConfigManager.subscribe(setAppConfig);
  }, []);

  useEffect(() => {
    return subscribeStorageCacheInvalidation(() => {
      void refreshFirebaseUsage({ forceRefresh: true });
    });
  }, [refreshFirebaseUsage]);

  const loadModuleData = useCallback(
    async (target: SystemModuleId, options?: { forceRefresh?: boolean }) => {
      setLoading(true);
      setAuthError(null);
      try {
        if (target === 'overview') {
          const qs = options?.forceRefresh ? '?refresh=1' : '';
          const res = await fetchAdminSystemJson(`/overview${qs}`);
          if (!res.ok) {
            setAuthError(typeof res.error === 'string' ? res.error : 'Failed to load overview');
            void refreshFirebaseUsage({ forceRefresh: options?.forceRefresh });
          } else {
            setOverview(res.data);
            void refreshFirebaseUsage({
              forceRefresh: options?.forceRefresh,
              serverSummaryOverride: res.data?.firebaseStorageSummary || null,
            });
            const openErrors = Number(res.data?.errorSummary?.open ?? 0);
            const overallHealth = String(
              res.data?.healthSummary?.overallStatus || res.data?.statuses?.health || 'PENDING'
            );
            const services: any[] = res.data?.healthSummary?.services || [];
            const fbConnected = services.some(
              (s) =>
                (s.key === 'firebase_auth' || s.key === 'firestore' || s.key === 'firestore_db') &&
                (s.status === 'HEALTHY' || s.status === 'CONNECTED')
            );
            onOverviewSyncRef.current?.({
              openErrors,
              overallHealth,
              firebaseConnected: fbConnected,
            });
          }
        } else if (target === 'health') {
          const res = await fetchAdminSystemJson('/health');
          if (!res.ok) setAuthError(res.error || 'Failed to run health checks');
          else setHealthData(res.data?.health || null);
        } else if (target === 'errors') {
          const qs = new URLSearchParams({
            category: errorCatFilter,
            severity: errorSeverityFilter,
            status: errorStatusFilter,
            tool: errorToolFilter,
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
    },
    [errorCatFilter, errorSeverityFilter, errorStatusFilter, errorToolFilter, refreshFirebaseUsage]
  );

  useEffect(() => {
    void loadModuleData(subTab);
  }, [subTab, loadModuleData]);

  // Automatic 60-second storage refresh while Admin overview is open
  useEffect(() => {
    if (subTab !== 'overview') return;
    const timer = setInterval(() => {
      void refreshFirebaseUsage({ forceRefresh: true });
    }, 60_000);
    return () => clearInterval(timer);
  }, [subTab, refreshFirebaseUsage]);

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
        showToast('Feature flags updated & saved');
      }
    } finally {
      setSavingFlags(false);
    }
  };

  const handleToggleToolDisabled = (toolId: string) => {
    playTapSound();
    const latestFeatures = appConfigManager.getConfig().features;
    const current = latestFeatures.disabledToolIds || [];
    const next = toggleIdInList(current, toolId);
    void syncFeatureFlagsToServerAndFirestore({ disabledToolIds: next });
  };

  const handleToggleToolTesting = (toolId: string) => {
    playTapSound();
    const latestFeatures = appConfigManager.getConfig().features;
    const current = latestFeatures.testingToolIds || [];
    const next = toggleIdInList(current, toolId);
    void syncFeatureFlagsToServerAndFirestore({ testingToolIds: next });
  };

  const toolSummary = useMemo(
    () =>
      summarizeToolAvailability(
        ALL_CALCULATORS,
        appConfig.features.disabledToolIds || [],
        appConfig.features.disabledCategories || []
      ),
    [appConfig.features.disabledToolIds, appConfig.features.disabledCategories]
  );

  const filteredAdminTools = useMemo(
    () => filterAdminTools(ALL_CALCULATORS, toolCategoryFilter, toolSearchQuery, language),
    [toolCategoryFilter, toolSearchQuery, language]
  );

  const adminToolCategories = useMemo<Array<{ id: ToolCategory; label: string; count: number }>>(
    () => [
      {
        id: 'all',
        label: pick5(language, {
          en: 'All Tools',
          ne: 'सबै टुल',
          hi: 'सभी टूल्स',
          bho: 'सब टूल्स',
          mai: 'सभ टूल्स',
        }),
        count: toolSummary.categoryCounts.all,
      },
      {
        id: 'milk',
        label: pick5(language, {
          en: 'Milk Ledger',
          ne: 'दूध हिसाब',
          hi: 'दूध हिसाब',
          bho: 'दूध के हिसाब',
          mai: 'दूध केर हिसाब',
        }),
        count: toolSummary.categoryCounts.milk,
      },
      {
        id: 'shop',
        label: pick5(language, {
          en: 'Shop & Trade',
          ne: 'दुकान हिसाब',
          hi: 'दुकान हिसाब',
          bho: 'दुकान के हिसाब',
          mai: 'दोकान केर हिसाब',
        }),
        count: toolSummary.categoryCounts.shop,
      },
      {
        id: 'finance',
        label: pick5(language, {
          en: 'Finance',
          ne: 'आर्थिक र गाउँले',
          hi: 'फाइनेंस व ग्रामीण',
          bho: 'फाइनेंस आ गाँव',
          mai: 'फाइनेंस आ गाम',
        }),
        count: toolSummary.categoryCounts.finance,
      },
      {
        id: 'construction',
        label: pick5(language, {
          en: 'Construction & Land',
          ne: 'निर्माण र जग्गा',
          hi: 'निर्माण व जमीन',
          bho: 'निर्माण आ जमीन',
          mai: 'निर्माण आ जमीन',
        }),
        count: toolSummary.categoryCounts.construction,
      },
      {
        id: 'dates',
        label: pick5(language, {
          en: 'Dates & Patro',
          ne: 'मिति र पात्रो',
          hi: 'तारीख व पंचांग',
          bho: 'तारीख आ पंचांग',
          mai: 'तारीख आ पंचांग',
        }),
        count: toolSummary.categoryCounts.dates,
      },
      {
        id: 'utilities',
        label: pick5(language, {
          en: 'Scanner & QR',
          ne: 'स्क्यानर र QR',
          hi: 'स्कैनर व QR',
          bho: 'स्कैनर आ QR',
          mai: 'स्कैनर आ QR',
        }),
        count: toolSummary.categoryCounts.utilities,
      },
    ],
    [language, toolSummary.categoryCounts]
  );

  const handleToggleRemoteFlag = (key: string, currentVal: boolean) => {
    playTapSound();
    const latestRemote = appConfigManager.getConfig().features.remoteConfigFlags || {};
    const nextRemote = {
      ...latestRemote,
      [key]: !currentVal,
    };
    void syncFeatureFlagsToServerAndFirestore({ remoteConfigFlags: nextRemote });
  };

  const handleToggleAllToolsEnabled = () => {
    playTapSound();
    const allEnabledNow = toolSummary.disabled === 0;
    void syncFeatureFlagsToServerAndFirestore({
      disabledToolIds: allEnabledNow ? ALL_CALCULATORS.map((t) => t.id) : [],
      disabledCategories: [],
    });
  };

  const handleResetSafeDefaults = () => {
    playTapSound();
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

  const handleResolveError = async (
    id: string,
    status: 'resolved' | 'open' | 'investigating'
  ) => {
    const res = await fetchAdminSystemJson(`/errors/${encodeURIComponent(id)}/resolve`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    if (res.ok) {
      const label =
        status === 'resolved'
          ? 'Error marked resolved'
          : status === 'investigating'
          ? 'Marked under investigation'
          : 'Error reopened';
      showToast(label);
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

  const getReportDiagnostic = useCallback((rep: any): ErrorDiagnosticReport => {
    if (rep?.diagnostic && typeof rep.diagnostic.affectedTool === 'string') {
      return rep.diagnostic as ErrorDiagnosticReport;
    }
    return analyzeSystemError({
      category: rep?.category,
      appCategory: rep?.appCategory,
      severity: rep?.severity,
      code: rep?.code,
      message: rep?.message,
      source: rep?.source,
      platform: rep?.platform,
      endpointPath: rep?.endpointPath,
      method: rep?.method,
      httpStatus: rep?.httpStatus,
      moduleHint: rep?.moduleHint,
      toolHint: rep?.toolHint,
      stackSnippet: rep?.stackSnippet,
    });
  }, []);

  const filteredErrorReports = useMemo(() => {
    const rawList: any[] = Array.isArray(errorsData?.reports) ? errorsData.reports : [];
    const q = errorSearchQuery.trim().toLowerCase();
    return rawList.filter((rep) => {
      const diag = getReportDiagnostic(rep);
      if (
        errorToolFilter !== 'all' &&
        diag.toolId.toLowerCase() !== errorToolFilter.toLowerCase()
      ) {
        return false;
      }
      if (
        errorSeverityFilter !== 'all' &&
        String(rep.severity || '').toLowerCase() !== errorSeverityFilter
      ) {
        return false;
      }
      if (q) {
        const haystack = [
          rep.code,
          rep.message,
          rep.source,
          rep.endpointPath,
          diag.affectedTool,
          diag.codeLocation,
          diag.plainProblem,
          diag.riskIfUnfixed,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [
    errorsData?.reports,
    errorSearchQuery,
    errorToolFilter,
    errorSeverityFilter,
    getReportDiagnostic,
  ]);

  const toggleExpandedError = (id: string) => {
    setExpandedErrorIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleCopyErrorDiagnostic = async (rep: any) => {
    const diag = getReportDiagnostic(rep);
    const lines = [
      `GAULE CALCULATOR — ERROR DIAGNOSTIC REPORT`,
      `Affected Tool / Module: ${diag.affectedTool}`,
      `Code / File Location: ${diag.codeLocation}`,
      `Error Code: ${rep.code || 'UNKNOWN'} (${String(rep.severity || 'medium').toUpperCase()})`,
      `Endpoint / Source: ${rep.endpointPath || rep.source || 'app'}`,
      ``,
      `1. PROBLEM (Kya Problem Hai):`,
      diag.plainProblem,
      `Raw Message: ${rep.message || 'N/A'}`,
      ``,
      `2. HOW TO FIX IN CODE (Code Me Kaise Thik Karein):`,
      ...diag.howToFixInCode.map((step, idx) => `  ${idx + 1}. ${step}`),
      ``,
      `3. RISK IF LEFT UNFIXED (Nahi Fix Kiya To Kya Problem Aayega):`,
      diag.riskIfUnfixed,
      ``,
      `4. QUICK VERIFICATION CHECKLIST:`,
      ...diag.quickCheckSteps.map((step) => `  - ${step}`),
      rep.stackSnippet ? `\nStack Snippet:\n${rep.stackSnippet}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(lines);
        showToast('Diagnostic fix report copied to clipboard');
      } else {
        showToast('Clipboard unavailable in this browser');
      }
    } catch {
      showToast('Unable to copy diagnostic report');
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

  const healthServices: Array<{
    key: string;
    name: string;
    status: string;
    detail?: string;
    latencyMs?: number | null;
    maskedLink?: string | null;
    customConfigured?: boolean;
  }> = overview?.healthSummary?.services || healthData?.services || [];

  const systemStatusRows: ActiveServiceSummary[] = useMemo(() => {
    const withoutRedis = healthServices.filter((s) => s.key !== 'redis_cache');
    const redisItem = healthServices.find((s) => s.key === 'redis_cache');
    const cdnRow: ActiveServiceSummary = {
      key: 'cdn_cloudflare',
      name: overview?.cdnSummary?.name || 'CDN (Cloudflare)',
      status: overview?.cdnSummary?.status || overview?.statuses?.cdn || 'NOT CONNECTED',
      detail:
        overview?.cdnSummary?.detail ||
        'Click to paste Cloudflare domain/URL and view setup steps',
      latencyMs: overview?.cdnSummary?.latencyMs ?? null,
      maskedLink: overview?.cdnSummary?.maskedLink ?? null,
      customConfigured: overview?.cdnSummary?.customConfigured,
    };
    const redisRow: ActiveServiceSummary = redisItem
      ? {
          key: 'redis_cache',
          name: 'Redis Cache',
          status: redisItem.status,
          detail: redisItem.detail,
          latencyMs: redisItem.latencyMs,
          maskedLink: redisItem.maskedLink,
          customConfigured: redisItem.customConfigured,
        }
      : {
          key: 'redis_cache',
          name: 'Redis Cache',
          status: overview?.statuses?.redis || 'NOT CONNECTED',
          detail: 'Click to paste REDIS_URL (rediss://...) and view setup steps',
          latencyMs: null,
          maskedLink: null,
        };

    return [
      ...withoutRedis.map((s) => ({
        key: s.key as ServiceConnectionKey,
        name: s.name,
        status: s.status,
        detail: s.detail,
        latencyMs: s.latencyMs,
        maskedLink: s.maskedLink,
        customConfigured: s.customConfigured,
      })),
      cdnRow,
      redisRow,
    ];
  }, [healthServices, overview]);

  const activeModalService: ActiveServiceSummary | null = useMemo(() => {
    if (!selectedServiceKey) return null;
    const fromOverview = systemStatusRows.find((r) => r.key === selectedServiceKey);
    if (fromOverview) return fromOverview;
    if (selectedServiceKey === 'cdn_cloudflare' && cdnData) {
      return {
        key: 'cdn_cloudflare',
        name: 'CDN (Cloudflare)',
        status: cdnData.integrationStatus || 'NOT CONNECTED',
        detail: cdnData.detail,
        latencyMs: cdnData.latencyMs ?? null,
        maskedLink: cdnData.maskedLink ?? null,
        customConfigured: cdnData.customConfigured,
      };
    }
    if (selectedServiceKey === 'redis_cache' && redisData) {
      return {
        key: 'redis_cache',
        name: 'Redis Server Cache',
        status: redisData.status || 'NOT CONNECTED',
        detail: redisData.configured
          ? redisData.lastError || `Configured at ${redisData.hostLabel}`
          : 'Not configured — paste REDIS_URL to connect',
        latencyMs: redisData.pingLatencyMs ?? null,
        maskedLink: redisData.maskedUrl ?? null,
      };
    }
    return {
      key: selectedServiceKey,
      name: selectedServiceKey,
      status: 'NOT CONNECTED',
    };
  }, [selectedServiceKey, systemStatusRows, cdnData, redisData]);

  const handleConnectService = async (key: ServiceConnectionKey, linkUrl: string) => {
    const res = await fetchAdminSystemJson(`/services/${encodeURIComponent(key)}/connect`, {
      method: 'POST',
      body: JSON.stringify({ linkUrl }),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: res.error || 'Failed to connect service.',
      };
    }
    const payload = res.data || {};
    if (payload.health) setHealthData(payload.health);
    if (payload.cdn) setCdnData(payload.cdn);
    if (payload.redis) setRedisData(payload.redis);
    await loadModuleData('overview');
    if (payload.connected) {
      showToast(payload.detail || 'Service connected');
    } else if (payload.error) {
      showToast(payload.error);
    }
    return {
      ok: true,
      connected: Boolean(payload.connected),
      status: payload.status,
      detail: payload.detail,
      error: payload.error || null,
    };
  };

  const handleDisconnectService = async (key: ServiceConnectionKey) => {
    const res = await fetchAdminSystemJson(`/services/${encodeURIComponent(key)}/disconnect`, {
      method: 'POST',
    });
    if (!res.ok) {
      return {
        ok: false,
        error: res.error || 'Failed to disconnect service.',
      };
    }
    const payload = res.data || {};
    if (payload.health) setHealthData(payload.health);
    if (payload.cdn) setCdnData(payload.cdn);
    if (payload.redis) setRedisData(payload.redis);
    await loadModuleData('overview');
    showToast('Service disconnected');
    return { ok: true };
  };

  const healthPercent = useMemo(
    () => computeSystemHealthPercentage(healthServices),
    [healthServices]
  );

  const latencySeries = overview?.performanceSummary?.recentLatencySeries || [];
  const latencyChart = useMemo(
    () => buildLatencyPolylinePoints(latencySeries),
    [latencySeries]
  );

  const recentFeed = useMemo(
    () =>
      mergeRecentAdminActivities(
        overview?.recentActivities || [],
        securityLogs,
        appConfig.features.auditHistory || [],
        7
      ),
    [overview?.recentActivities, securityLogs, appConfig.features.auditHistory]
  );

  const activeStorageSummary = useMemo<DetailedFirebaseStorageSummary | null>(() => {
    if (firebaseUsage) return firebaseUsage;
    if (overview?.firebaseStorageSummary && typeof overview.firebaseStorageSummary === 'object') {
      return overview.firebaseStorageSummary as DetailedFirebaseStorageSummary;
    }
    return null;
  }, [firebaseUsage, overview?.firebaseStorageSummary]);

  const measuredFirebaseBytes =
    typeof activeStorageSummary?.usedBytes === 'number'
      ? activeStorageSummary.usedBytes
      : null;

  const firebaseQuotaStats = useMemo(
    () =>
      measuredFirebaseBytes !== null
        ? computeFirebaseQuotaStats(
            measuredFirebaseBytes,
            activeStorageSummary?.limitBytes || FIREBASE_STORAGE_LIMIT_BYTES
          )
        : null,
    [measuredFirebaseBytes, activeStorageSummary?.limitBytes]
  );

  const isControlledFromSidebar = activeSubTab !== undefined;

  const modulesNav: Array<{ id: SystemModuleId; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: 'Dashboard', icon: <Sliders className="w-3.5 h-3.5" /> },
    { id: 'feature_flags', label: 'Feature Flags', icon: <Flag className="w-3.5 h-3.5" /> },
    { id: 'errors', label: 'Error Tracking', icon: <Bug className="w-3.5 h-3.5" /> },
    { id: 'health', label: 'Health Check', icon: <HeartPulse className="w-3.5 h-3.5" /> },
    { id: 'cdn', label: 'CDN & SSL', icon: <Cloud className="w-3.5 h-3.5" /> },
    { id: 'indexes', label: 'DB Indexes', icon: <Database className="w-3.5 h-3.5" /> },
    { id: 'packages', label: 'Packages', icon: <Package className="w-3.5 h-3.5" /> },
    { id: 'performance', label: 'Performance', icon: <Gauge className="w-3.5 h-3.5" /> },
    { id: 'redis', label: 'Redis Cache', icon: <Server className="w-3.5 h-3.5" /> },
    { id: 'rbac', label: 'RBAC Policy', icon: <ShieldCheck className="w-3.5 h-3.5" /> },
  ];

  const allToolsEnabled = toolSummary.disabled === 0;

  return (
    <div className="space-y-4">
      {/* Uncontrolled fallback navigation pill strip (when rendered standalone in tests) */}
      {!isControlledFromSidebar && (
        <div className="admin-glass-card rounded-2xl p-3 flex flex-wrap items-center justify-between gap-2">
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
                  className={`min-h-[34px] px-2.5 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap ${
                    active
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'bg-slate-800/70 text-slate-300 hover:bg-slate-700/70'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => {
              playTapSound();
              void loadModuleData(subTab, { forceRefresh: true });
            }}
            disabled={loading}
            className="px-3 py-1.5 rounded-xl bg-slate-800 border border-slate-700 text-xs font-bold text-slate-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      )}

      {authError && (
        <div className="rounded-2xl p-3.5 border border-rose-500/40 bg-rose-500/15 text-xs font-bold text-rose-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
            <span className="truncate">{authError}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadModuleData(subTab)}
            className="px-2.5 py-1 rounded-lg bg-rose-500/25 text-rose-100 text-[11px] font-bold shrink-0 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* =================================================================== */}
      {/* 0. MAIN DASHBOARD OVERVIEW (Dark Command Center Layout)             */}
      {/* =================================================================== */}
      {subTab === 'overview' && (
        <div className="space-y-4">
          {/* Hero Banner with Himalayan Peaks & Nepal Flag SVG Artwork */}
          <div className="relative overflow-hidden rounded-2xl border border-sky-400/25 bg-gradient-to-r from-[#0B2A6F] via-[#1342A8] to-[#0E317D] p-4 sm:p-5 shadow-lg">
            {/* Subtle Himalayan Mountain Silhouette + Nepal Flag SVG */}
            <svg
              aria-hidden="true"
              viewBox="0 0 600 140"
              className="pointer-events-none absolute right-0 bottom-0 h-full w-auto opacity-35 sm:opacity-55"
              preserveAspectRatio="xMaxYMax slice"
            >
              <defs>
                <linearGradient id="mtnGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#E0F2FE" stopOpacity="0.9" />
                  <stop offset="55%" stopColor="#60A5FA" stopOpacity="0.55" />
                  <stop offset="100%" stopColor="#1E3A8A" stopOpacity="0.1" />
                </linearGradient>
              </defs>
              <path
                d="M150 140 L245 48 L305 92 L385 22 L468 78 L535 34 L600 88 L600 140 Z"
                fill="url(#mtnGrad)"
              />
              <path
                d="M210 140 L315 58 L392 104 L478 38 L560 96 L600 72 L600 140 Z"
                fill="#0F172A"
                fillOpacity="0.35"
              />
            </svg>

            <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-white/15 backdrop-blur-sm border border-white/25 flex items-center justify-center shrink-0 shadow-inner">
                  <Calculator className="w-6 h-6 sm:w-7 sm:h-7 text-amber-300" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-base sm:text-xl font-extrabold tracking-tight text-white truncate">
                    GAULE Calculator
                  </h2>
                  <p className="text-xs sm:text-sm text-sky-100/90 font-medium truncate">
                    Admin Control Center · Smart Nepal Calculator Hub
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <div className="hidden sm:block text-right">
                  <p className="text-xs font-bold tracking-wide text-amber-200">
                    Manage · Monitor · Grow
                  </p>
                  <p className="text-[11px] text-sky-100/80 tabular-nums">
                    v{CURRENT_APP_VERSION} · Single Admin Owner
                  </p>
                </div>
                {/* Nepal Flag SVG */}
                <svg
                  aria-label="Nepal Flag"
                  viewBox="0 0 36 44"
                  className="w-7 h-9 shrink-0 drop-shadow"
                >
                  <polygon
                    points="2,2 32,20 14,20 34,42 2,42"
                    fill="#DC2626"
                    stroke="#1E3A8A"
                    strokeWidth="2.5"
                  />
                  <circle cx="11" cy="31" r="4" fill="#FFFFFF" />
                  <circle cx="11" cy="14" r="3" fill="#FFFFFF" />
                </svg>
                <button
                  type="button"
                  onClick={() => {
                    playTapSound();
                    void loadModuleData('overview', { forceRefresh: true });
                  }}
                  disabled={loading}
                  className="px-3 py-2 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>
            </div>
          </div>

          {/* 4 KPI Summary Cards (100% Real Data) */}
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
            {/* 1. Users Card */}
            <button
              type="button"
              onClick={() => onNavigateAdminTab?.('accounts')}
              className="group relative overflow-hidden rounded-2xl p-3.5 sm:p-4 text-left border border-sky-400/25 bg-gradient-to-br from-blue-600/25 via-blue-900/35 to-slate-900/80 hover:border-sky-400/50 transition cursor-pointer"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="w-10 h-10 rounded-xl bg-blue-500/25 border border-blue-400/30 flex items-center justify-center text-sky-300 shrink-0">
                  <Users className="w-5 h-5" />
                </div>
                <svg viewBox="0 0 64 24" className="w-14 h-6 text-sky-400/80 shrink-0">
                  <polyline
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    points="2,20 14,16 26,18 38,10 50,12 62,4"
                  />
                </svg>
              </div>
              <p className="mt-3 text-xl sm:text-2xl font-extrabold text-white tabular-nums">
                {userSummary?.totalUsers !== null && userSummary?.totalUsers !== undefined
                  ? userSummary.totalUsers.toLocaleString()
                  : '—'}
              </p>
              <p className="text-xs font-bold text-slate-300">Total Users</p>
              <p className="text-[11px] font-semibold text-sky-300 mt-0.5 tabular-nums">
                {userSummary?.activeToday !== null && userSummary?.activeToday !== undefined
                  ? `${userSummary.activeToday} active today`
                  : 'Accounts & Analytics →'}
              </p>
            </button>

            {/* 2. Modules & Calculator Tools Card */}
            <button
              type="button"
              onClick={() => setSubTab('feature_flags')}
              className="group relative overflow-hidden rounded-2xl p-3.5 sm:p-4 text-left border border-emerald-400/25 bg-gradient-to-br from-emerald-600/20 via-emerald-950/40 to-slate-900/80 hover:border-emerald-400/50 transition cursor-pointer"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center text-emerald-300 shrink-0">
                  <Calculator className="w-5 h-5" />
                </div>
                <svg viewBox="0 0 64 24" className="w-14 h-6 text-emerald-400/80 shrink-0">
                  <polyline
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    points="2,18 16,14 28,15 40,8 52,11 62,5"
                  />
                </svg>
              </div>
              <p className="mt-3 text-xl sm:text-2xl font-extrabold text-white tabular-nums">
                {toolSummary.enabled}/{toolSummary.total}
              </p>
              <p className="text-xs font-bold text-slate-300">Active Tools</p>
              <p className="text-[11px] font-semibold text-emerald-300 mt-0.5 tabular-nums">
                {toolSummary.disabled > 0
                  ? `${toolSummary.disabled} disabled · 9 modules`
                  : 'All 9 system modules live'}
              </p>
            </button>

            {/* 3. System Health Card */}
            <button
              type="button"
              onClick={() => setSubTab('health')}
              className="group relative overflow-hidden rounded-2xl p-3.5 sm:p-4 text-left border border-violet-400/25 bg-gradient-to-br from-violet-600/20 via-indigo-950/40 to-slate-900/80 hover:border-violet-400/50 transition cursor-pointer"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="w-10 h-10 rounded-xl bg-violet-500/20 border border-violet-400/30 flex items-center justify-center text-violet-300 shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <svg viewBox="0 0 64 24" className="w-14 h-6 text-violet-400/80 shrink-0">
                  <polyline
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    points="2,19 15,15 27,13 39,14 51,7 62,6"
                  />
                </svg>
              </div>
              <p className="mt-3 text-xl sm:text-2xl font-extrabold text-white tabular-nums">
                {healthPercent !== null ? `${healthPercent}%` : '—'}
              </p>
              <p className="text-xs font-bold text-slate-300">System Health</p>
              <p className="text-[11px] font-semibold text-violet-300 mt-0.5">
                {overview?.statuses?.health || 'Checking services…'}
              </p>
            </button>

            {/* 4. Firebase Data Used (1 GB Limit Only) */}
            <button
              type="button"
              onClick={() => {
                playTapSound();
                setShowStorageDetails(true);
                void refreshFirebaseUsage({ forceRefresh: true });
              }}
              className="group relative overflow-hidden rounded-2xl p-3.5 sm:p-4 text-left border border-amber-400/25 bg-gradient-to-br from-amber-600/20 via-orange-950/35 to-slate-900/80 hover:border-amber-400/50 transition cursor-pointer"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-400/30 flex items-center justify-center text-amber-300 shrink-0">
                  <Database className="w-5 h-5" />
                </div>
                <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-lg border bg-amber-500/15 text-amber-200 border-amber-400/35">
                  Limit: 1 GB
                </span>
              </div>
              <p className="mt-3 text-xl sm:text-2xl font-extrabold text-white tabular-nums">
                {firebaseQuotaStats
                  ? `${firebaseQuotaStats.usedFormatted} / 1 GB`
                  : measuringFirebase
                  ? 'Measuring…'
                  : '— / 1 GB'}
              </p>
              <p className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                <span>Firebase Storage Full</span>
                <span
                  className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded border ${
                    storageMeasureStatus === 'Updated'
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                      : storageMeasureStatus === 'Failed'
                      ? 'bg-rose-500/15 text-rose-300 border-rose-500/35'
                      : storageMeasureStatus === 'Partial Measurement'
                      ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                      : 'bg-sky-500/15 text-sky-300 border-sky-500/35'
                  }`}
                >
                  {storageMeasureStatus}
                </span>
              </p>
              <div className="mt-2 flex items-center gap-2">
                <div className="h-1.5 flex-1 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      (firebaseQuotaStats?.usedPercent ?? 0) >= 85
                        ? 'bg-gradient-to-r from-rose-500 to-red-500'
                        : 'bg-gradient-to-r from-amber-400 to-orange-500'
                    }`}
                    style={{
                      width: `${
                        firebaseQuotaStats
                          ? firebaseQuotaStats.usedBytes > 0
                            ? Math.max(2, firebaseQuotaStats.usedPercent)
                            : 0
                          : 0
                      }%`,
                    }}
                  />
                </div>
                <span className="text-[10px] font-bold text-amber-300 tabular-nums">
                  {firebaseQuotaStats ? firebaseQuotaStats.usedPercentText : '—'}
                </span>
              </div>
              <p className="mt-1 text-[10px] font-semibold text-slate-400 tabular-nums">
                {firebaseQuotaStats
                  ? `${firebaseQuotaStats.remainingFormatted} available · ${
                      activeStorageSummary?.isCached ? 'Cached' : 'Fresh'
                    }`
                  : activeStorageSummary?.warning
                  ? 'Backend permission warning — click to inspect'
                  : 'Click to measure Firebase usage'}
              </p>
            </button>
          </div>

          {/* Advanced Firebase Storage Monitor (Firestore vs Firebase Storage Separated) */}
          <div
            className="admin-glass-card rounded-2xl p-4 space-y-3 border border-amber-500/20"
            data-testid="admin-advanced-firebase-storage"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-400/25 flex items-center justify-center text-amber-300 shrink-0">
                  <Database className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-extrabold text-white">
                      Advanced Firebase Storage Monitor
                    </h3>
                    <span
                      data-testid="admin-storage-status-badge"
                      className={`text-[10px] font-extrabold px-2 py-0.5 rounded border ${
                        storageMeasureStatus === 'Updated'
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                          : storageMeasureStatus === 'Failed'
                          ? 'bg-rose-500/15 text-rose-300 border-rose-500/35'
                          : storageMeasureStatus === 'Partial Measurement'
                          ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                          : 'bg-sky-500/15 text-sky-300 border-sky-500/35'
                      }`}
                    >
                      {storageMeasureStatus}
                    </span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded border bg-slate-800/80 text-slate-300 border-slate-700">
                      {activeStorageSummary?.isCached ? 'Cached (≤60s)' : 'Fresh Measurement'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 tabular-nums">
                    Last Updated:{' '}
                    {activeStorageSummary?.measuredAt
                      ? new Date(activeStorageSummary.measuredAt).toLocaleString()
                      : '—'}{' '}
                    · Auto-refreshes every 60s
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowStorageDetails((v) => !v)}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-800/90 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-200 flex items-center gap-1 cursor-pointer"
                >
                  {showStorageDetails ? (
                    <>
                      <ChevronUp className="w-3.5 h-3.5" />
                      <span>Hide</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown className="w-3.5 h-3.5" />
                      <span>Details</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  data-testid="admin-refresh-storage-btn"
                  disabled={measuringFirebase}
                  onClick={() => {
                    playTapSound();
                    void refreshFirebaseUsage({ forceRefresh: true });
                  }}
                  className="px-3 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/35 text-xs font-bold text-amber-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${measuringFirebase ? 'animate-spin' : ''}`} />
                  <span>{measuringFirebase ? 'Measuring…' : 'Refresh'}</span>
                </button>
              </div>
            </div>

            {/* Dashboard Summary Row */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
                <span className="text-[10px] font-bold text-slate-400 block">Total Storage Limit</span>
                <span className="text-xs sm:text-sm font-extrabold text-white tabular-nums">1 GB</span>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
                <span className="text-[10px] font-bold text-slate-400 block">Used Storage</span>
                <span className="text-xs sm:text-sm font-extrabold text-amber-300 tabular-nums">
                  {firebaseQuotaStats ? firebaseQuotaStats.usedFormatted : 'Unavailable'}
                </span>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
                <span className="text-[10px] font-bold text-slate-400 block">Available Storage</span>
                <span className="text-xs sm:text-sm font-extrabold text-emerald-300 tabular-nums">
                  {firebaseQuotaStats ? firebaseQuotaStats.remainingFormatted : '—'}
                </span>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
                <span className="text-[10px] font-bold text-slate-400 block">Storage Usage %</span>
                <span className="text-xs sm:text-sm font-extrabold text-white tabular-nums">
                  {firebaseQuotaStats ? firebaseQuotaStats.usedPercentText : '—'}
                </span>
              </div>
            </div>

            {activeStorageSummary?.warning && (
              <div
                data-testid="admin-storage-warning"
                className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-400/35 text-[11px] font-semibold text-amber-200 flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-300 mt-0.5" />
                <span>{activeStorageSummary.warning}</span>
              </div>
            )}

            {showStorageDetails && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  {/* A. Firestore Storage */}
                  <div className="p-3 rounded-xl bg-slate-900/75 border border-slate-800 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-extrabold text-sky-300">
                          A. Firestore Database Storage
                        </p>
                        <p className="text-[10px] text-slate-400">
                          Spark Storage Limit: 1 GiB · Separate from Firebase Storage
                        </p>
                      </div>
                      <span className="text-xs font-extrabold text-white tabular-nums">
                        {activeStorageSummary?.firestore.accessible
                          ? formatFirebaseBytes(activeStorageSummary.firestore.usedBytes)
                          : 'Restricted'}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                      <div className="flex justify-between p-1.5 rounded-lg bg-slate-950/60">
                        <span className="text-slate-400">User Documents</span>
                        <span className="font-bold text-slate-200 tabular-nums">
                          {activeStorageSummary?.firestore.categories.userDocuments.count ?? 0} (
                          {formatFirebaseBytes(
                            activeStorageSummary?.firestore.categories.userDocuments.bytes ?? 0
                          )}
                          )
                        </span>
                      </div>
                      <div className="flex justify-between p-1.5 rounded-lg bg-slate-950/60">
                        <span className="text-slate-400">Nested Subcollections</span>
                        <span className="font-bold text-slate-200 tabular-nums">
                          {activeStorageSummary?.firestore.nestedSubcollectionCount ?? 0} cols (
                          {formatFirebaseBytes(
                            activeStorageSummary?.firestore.categories.nestedSubcollections.bytes ?? 0
                          )}
                          )
                        </span>
                      </div>
                      <div className="flex justify-between p-1.5 rounded-lg bg-slate-950/60">
                        <span className="text-slate-400">Hisab & Calculations</span>
                        <span className="font-bold text-slate-200 tabular-nums">
                          {activeStorageSummary?.firestore.categories.hisabAndCalculations.count ?? 0} (
                          {formatFirebaseBytes(
                            activeStorageSummary?.firestore.categories.hisabAndCalculations.bytes ?? 0
                          )}
                          )
                        </span>
                      </div>
                      <div className="flex justify-between p-1.5 rounded-lg bg-slate-950/60">
                        <span className="text-slate-400">Invoices, History & Bin</span>
                        <span className="font-bold text-slate-200 tabular-nums">
                          {activeStorageSummary?.firestore.categories.invoicesAndHistory.count ?? 0} (
                          {formatFirebaseBytes(
                            activeStorageSummary?.firestore.categories.invoicesAndHistory.bytes ?? 0
                          )}
                          )
                        </span>
                      </div>
                      <div className="flex justify-between p-1.5 rounded-lg bg-slate-950/60 col-span-2">
                        <span className="text-slate-400">Other App Collections (Config/Logs/Governance)</span>
                        <span className="font-bold text-slate-200 tabular-nums">
                          {activeStorageSummary?.firestore.categories.otherCollections.count ?? 0} docs ·{' '}
                          {formatFirebaseBytes(
                            activeStorageSummary?.firestore.categories.otherCollections.bytes ?? 0
                          )}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* B. Firebase Storage */}
                  <div className="p-3 rounded-xl bg-slate-900/75 border border-slate-800 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-extrabold text-violet-300">
                          B. Firebase Storage (Files & Media)
                        </p>
                        <p className="text-[10px] text-slate-400">
                          Spark Bucket Quota: 5 GB · 1 GB/day download
                        </p>
                      </div>
                      <span className="text-xs font-extrabold text-white tabular-nums">
                        {activeStorageSummary?.storage.accessible
                          ? formatFirebaseBytes(activeStorageSummary.storage.usedBytes)
                          : 'Restricted'}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                      <div className="flex justify-between p-1.5 rounded-lg bg-slate-950/60">
                        <span className="text-slate-400">Images</span>
                        <span className="font-bold text-slate-200 tabular-nums">
                          {activeStorageSummary?.storage.categories.images.count ?? 0} (
                          {formatFirebaseBytes(
                            activeStorageSummary?.storage.categories.images.bytes ?? 0
                          )}
                          )
                        </span>
                      </div>
                      <div className="flex justify-between p-1.5 rounded-lg bg-slate-950/60">
                        <span className="text-slate-400">PDFs</span>
                        <span className="font-bold text-slate-200 tabular-nums">
                          {activeStorageSummary?.storage.categories.pdfs.count ?? 0} (
                          {formatFirebaseBytes(
                            activeStorageSummary?.storage.categories.pdfs.bytes ?? 0
                          )}
                          )
                        </span>
                      </div>
                      <div className="flex justify-between p-1.5 rounded-lg bg-slate-950/60">
                        <span className="text-slate-400">Documents</span>
                        <span className="font-bold text-slate-200 tabular-nums">
                          {activeStorageSummary?.storage.categories.documents.count ?? 0} (
                          {formatFirebaseBytes(
                            activeStorageSummary?.storage.categories.documents.bytes ?? 0
                          )}
                          )
                        </span>
                      </div>
                      <div className="flex justify-between p-1.5 rounded-lg bg-slate-950/60">
                        <span className="text-slate-400">Uploaded / Backups</span>
                        <span className="font-bold text-slate-200 tabular-nums">
                          {activeStorageSummary?.storage.categories.uploadedFiles.count ?? 0} (
                          {formatFirebaseBytes(
                            activeStorageSummary?.storage.categories.uploadedFiles.bytes ?? 0
                          )}
                          )
                        </span>
                      </div>
                      <div className="flex justify-between p-1.5 rounded-lg bg-slate-950/60 col-span-2">
                        <span className="text-slate-400">Other User-Owned Files</span>
                        <span className="font-bold text-slate-200 tabular-nums">
                          {activeStorageSummary?.storage.categories.otherFiles.count ?? 0} files ·{' '}
                          {formatFirebaseBytes(
                            activeStorageSummary?.storage.categories.otherFiles.bytes ?? 0
                          )}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Firebase Plan & Quota Rules */}
                <div className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 text-[11px] text-slate-300 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <strong className="text-slate-100">Firebase Spark Quotas:</strong> Daily{' '}
                    {FIREBASE_PLAN_QUOTAS.dailyReadsLimit.toLocaleString()} Reads ·{' '}
                    {FIREBASE_PLAN_QUOTAS.dailyWritesLimit.toLocaleString()} Writes ·{' '}
                    {FIREBASE_PLAN_QUOTAS.dailyDeletesLimit.toLocaleString()} Deletes (separate from storage capacity).
                  </span>
                  <span className="text-amber-200/90 font-semibold">
                    Deleting data frees storage only after Firebase confirmation and does NOT restore daily Reads/Writes quota.
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Row 2: Real-Time System Performance (Circular Gauge + Latency Chart) & Server/Service Status */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            {/* App Usage & API Telemetry Overview */}
            <div className="xl:col-span-7 admin-glass-card rounded-2xl p-4 flex flex-col justify-between gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-sky-500/15 border border-sky-400/25 flex items-center justify-center text-sky-400">
                    <Activity className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-extrabold text-white">
                      Real-Time System Performance
                    </h3>
                    <p className="text-[11px] text-slate-400 tabular-nums">
                      {overview?.performanceSummary?.totalRequests ?? 0} API requests observed · Avg{' '}
                      {overview?.performanceSummary?.avgMs ?? '—'} ms · p95{' '}
                      {overview?.performanceSummary?.p95Ms ?? '—'} ms
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-900/90 border border-slate-700/70">
                  {(
                    [
                      { id: 'live', label: 'Latency' },
                      { id: 'session', label: 'Firebase R/W' },
                      { id: 'health', label: 'Requests' },
                    ] as const
                  ).map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => setChartWindow(mode.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition whitespace-nowrap ${
                        chartWindow === mode.id
                          ? 'bg-blue-600 text-white shadow'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
              </div>

              {chartWindow === 'live' && (
                <div className="rounded-xl bg-[#070E1D] border border-slate-800/80 p-3.5 grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
                  {/* Circular Radial Performance / Health Ring */}
                  <div className="sm:col-span-4 flex flex-col items-center justify-center py-1 border-b sm:border-b-0 sm:border-r border-slate-800/80">
                    <div className="relative w-28 h-28 flex items-center justify-center">
                      <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90">
                        <circle
                          cx="50"
                          cy="50"
                          r="40"
                          fill="none"
                          stroke="rgba(148,163,184,0.16)"
                          strokeWidth="8"
                        />
                        <circle
                          cx="50"
                          cy="50"
                          r="40"
                          fill="none"
                          stroke={
                            (healthPercent ?? 0) >= 80
                              ? '#22C55E'
                              : (healthPercent ?? 0) >= 50
                              ? '#F59E0B'
                              : '#F43F5E'
                          }
                          strokeWidth="8"
                          strokeLinecap="round"
                          strokeDasharray={`${2 * Math.PI * 40}`}
                          strokeDashoffset={`${
                            2 * Math.PI * 40 * (1 - Math.max(0, Math.min(100, healthPercent ?? 0)) / 100)
                          }`}
                        />
                      </svg>
                      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                        <span className="text-xl font-extrabold text-white tabular-nums">
                          {healthPercent !== null ? `${healthPercent}%` : '—'}
                        </span>
                        <span className="text-[10px] font-semibold text-slate-400">Performance</span>
                      </div>
                    </div>
                    <span
                      className={`mt-1 text-[11px] font-bold flex items-center gap-1 ${
                        (healthPercent ?? 0) >= 80
                          ? 'text-emerald-400'
                          : (healthPercent ?? 0) >= 50
                          ? 'text-amber-300'
                          : 'text-rose-400'
                      }`}
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      <span>
                        {healthPercent === null
                          ? 'Checking…'
                          : healthPercent >= 80
                          ? 'Excellent'
                          : healthPercent >= 50
                          ? 'Fair'
                          : 'Attention'}
                      </span>
                    </span>
                  </div>

                  {/* Live Latency Line Chart */}
                  <div className="sm:col-span-8">
                    {latencyChart.points.length > 0 ? (
                      <>
                        <div className="flex items-center justify-between text-[11px] text-slate-400 mb-2 tabular-nums">
                          <span>Recent API Latency (ms)</span>
                          <span className="text-sky-300 font-bold">
                            Peak {latencyChart.maxMs} ms · Avg {latencyChart.avgMs ?? '—'} ms
                          </span>
                        </div>
                        <svg
                          viewBox="0 0 560 170"
                          className="w-full h-36 overflow-visible"
                          role="img"
                          aria-label="Real API response latency chart"
                        >
                          <defs>
                            <linearGradient id="latFill" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.35" />
                              <stop offset="100%" stopColor="#38BDF8" stopOpacity="0" />
                            </linearGradient>
                          </defs>
                          {[0.25, 0.5, 0.75, 1].map((frac) => {
                            const y = 18 + frac * (170 - 36);
                            return (
                              <line
                                key={frac}
                                x1="18"
                                y1={y}
                                x2="542"
                                y2={y}
                                stroke="rgba(148,163,184,0.14)"
                                strokeDasharray="3 3"
                              />
                            );
                          })}
                          <path d={latencyChart.areaPath} fill="url(#latFill)" />
                          <polyline
                            fill="none"
                            stroke="#38BDF8"
                            strokeWidth="2.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            points={latencyChart.polyline}
                          />
                          {latencyChart.points.map((pt, idx) => (
                            <g key={idx}>
                              <circle
                                cx={pt.x}
                                cy={pt.y}
                                r="4"
                                fill="#0B1426"
                                stroke={pt.statusCode >= 500 ? '#F43F5E' : '#38BDF8'}
                                strokeWidth="2.2"
                              />
                            </g>
                          ))}
                        </svg>
                      </>
                    ) : (
                      <div className="h-36 flex flex-col items-center justify-center text-center gap-2">
                        <p className="text-xs font-semibold text-slate-400">
                          No API latency samples recorded in this session yet.
                        </p>
                        <button
                          type="button"
                          onClick={() => void loadModuleData('overview')}
                          className="px-3 py-1.5 rounded-xl bg-blue-600/25 border border-blue-400/35 text-sky-200 text-[11px] font-bold cursor-pointer"
                        >
                          Capture Live Probe
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {chartWindow === 'session' && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  <div className="rounded-xl bg-[#070E1D] border border-slate-800/80 p-3">
                    <p className="text-[11px] text-slate-400">Session Firestore Reads</p>
                    <p className="text-lg font-extrabold text-sky-300 tabular-nums mt-1">
                      {overview?.performanceSummary?.firebaseReads ?? 0}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#070E1D] border border-slate-800/80 p-3">
                    <p className="text-[11px] text-slate-400">Session Firestore Writes</p>
                    <p className="text-lg font-extrabold text-emerald-300 tabular-nums mt-1">
                      {overview?.performanceSummary?.firebaseWrites ?? 0}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#070E1D] border border-slate-800/80 p-3 col-span-2 sm:col-span-1">
                    <p className="text-[11px] text-slate-400">Server Uptime</p>
                    <p className="text-lg font-extrabold text-amber-300 tabular-nums mt-1">
                      {overview?.performanceSummary?.uptimeSeconds ?? 0}s
                    </p>
                  </div>
                </div>
              )}

              {chartWindow === 'health' && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  <div className="rounded-xl bg-[#070E1D] border border-slate-800/80 p-3">
                    <p className="text-[11px] text-slate-400">Total Requests</p>
                    <p className="text-lg font-extrabold text-white tabular-nums mt-1">
                      {overview?.performanceSummary?.totalRequests ?? 0}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#070E1D] border border-slate-800/80 p-3">
                    <p className="text-[11px] text-slate-400">5xx Errors</p>
                    <p className="text-lg font-extrabold text-rose-300 tabular-nums mt-1">
                      {overview?.performanceSummary?.total5xx ?? 0}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#070E1D] border border-slate-800/80 p-3 col-span-2 sm:col-span-1">
                    <p className="text-[11px] text-slate-400">Average Latency</p>
                    <p className="text-lg font-extrabold text-sky-300 tabular-nums mt-1">
                      {overview?.performanceSummary?.avgMs ?? '—'} ms
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* Live Server Status & Clickable Service Links Panel */}
            <div className="xl:col-span-5 admin-glass-card rounded-2xl p-4 flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-emerald-500/15 border border-emerald-400/25 flex items-center justify-center text-emerald-400">
                    <Server className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-extrabold text-white">Server Status</h3>
                    <p className="text-[10px] text-slate-400">
                      Live Express API &amp; connected infrastructure probes
                    </p>
                  </div>
                </div>
                <StatusBadge
                  status={
                    (overview?.performanceSummary?.total5xx ?? 0) > 0 ||
                    (overview?.errorSummary?.critical ?? 0) > 0
                      ? 'ERROR'
                      : overview?.statuses?.health || 'PENDING'
                  }
                />
              </div>

              {/* Express Server Runtime Summary Rows (Matches Reference Screenshot Table) */}
              <div className="rounded-xl bg-[#070E1D] border border-slate-800/80 px-3 divide-y divide-slate-800/70 text-[11px]">
                <div className="py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-300 font-semibold">Express API Server</span>
                  <span
                    className={`px-2 py-0.5 rounded-md font-extrabold ${
                      (overview?.performanceSummary?.total5xx ?? 0) > 0
                        ? 'bg-rose-500/20 text-rose-300'
                        : 'bg-emerald-500/20 text-emerald-300'
                    }`}
                  >
                    {(overview?.performanceSummary?.total5xx ?? 0) > 0 ? 'Degraded' : 'Healthy'}
                  </span>
                </div>
                <div className="py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-300 font-semibold">HTTP 503 / 5xx Count</span>
                  <span
                    className={`px-2 py-0.5 rounded-md font-mono font-bold tabular-nums ${
                      (overview?.httpStatusCounts?.['503'] ?? 0) > 0 ||
                      (overview?.performanceSummary?.total5xx ?? 0) > 0
                        ? 'bg-rose-500/20 text-rose-300'
                        : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    503: {overview?.httpStatusCounts?.['503'] ?? 0} · 5xx:{' '}
                    {overview?.performanceSummary?.total5xx ?? 0}
                  </span>
                </div>
                <div className="py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-300 font-semibold">Latest Open Error</span>
                  <span className="font-mono text-sky-300 truncate max-w-[180px]">
                    {overview?.errorSummary?.latestOpenError?.code || 'None'}
                  </span>
                </div>
              </div>

              {/* Real Interactive Connected Services Rows */}
              <div className="divide-y divide-slate-800/80 text-xs max-h-44 overflow-y-auto pr-1">
                {overview ? (
                  systemStatusRows.map((row) => {
                    const stUpper = String(row.status || '').toUpperCase();
                    const needsAttention =
                      stUpper === 'NOT CONNECTED' ||
                      stUpper === 'DISABLED' ||
                      stUpper === 'ERROR' ||
                      stUpper === 'PENDING' ||
                      stUpper === 'WARNING';
                    return (
                      <div key={row.key} className="py-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            playTapSound();
                            setSelectedServiceKey(row.key);
                          }}
                          className="w-full py-1.5 px-2 -mx-1 rounded-xl hover:bg-slate-800/65 flex items-center justify-between gap-2 text-left transition cursor-pointer group"
                        >
                          <div className="min-w-0">
                            <p className="font-bold text-slate-200 group-hover:text-white truncate">
                              {row.name}
                            </p>
                            <p
                              className={`text-[10px] truncate tabular-nums ${
                                needsAttention ? 'text-sky-300/90' : 'text-slate-400'
                              }`}
                            >
                              {needsAttention
                                ? 'Click to connect / paste link →'
                                : row.latencyMs !== null && row.latencyMs !== undefined
                                ? `${row.latencyMs} ms probe · Click to manage`
                                : row.maskedLink
                                ? `${row.maskedLink} · Manage`
                                : 'Connected · Click to manage'}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <StatusBadge status={row.status} />
                            <ChevronRight className="w-3.5 h-3.5 text-slate-500 group-hover:text-sky-300 transition" />
                          </div>
                        </button>
                      </div>
                    );
                  })
                ) : (
                  <p className="py-4 text-center text-slate-400">Probing live services…</p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    playTapSound();
                    setSubTab('errors');
                  }}
                  className="py-2 px-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Bug className="w-3.5 h-3.5" />
                  <span>View Logs</span>
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    playTapSound();
                    void loadModuleData('overview');
                  }}
                  className="py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                  <span>Check Again</span>
                </button>
              </div>
            </div>
          </div>

          {/* Row 2.5: Live API Error Details / Endpoint Alert Box + Quick Actions */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            {/* Live API Error Details Card (Truthfully renders live fault if present, else healthy nominal card) */}
            <div className="xl:col-span-5">
              {overview?.errorSummary?.latestOpenError ||
              (overview?.httpStatusCounts?.['503'] ?? 0) > 0 ||
              (overview?.performanceSummary?.total5xx ?? 0) > 0 ? (
                (() => {
                  const latestErr = overview?.errorSummary?.latestOpenError;
                  const latestDiag = latestErr
                    ? getReportDiagnostic(latestErr)
                    : analyzeSystemError({
                        category: 'api',
                        severity: 'critical',
                        code: 'HTTP_503',
                        message:
                          'HTTP 503 observed on backend route requiring Firebase Admin IAM credentials.',
                        source: 'express_api',
                        httpStatus: 503,
                      });
                  return (
                    <div className="h-full rounded-2xl p-4 sm:p-5 border border-rose-500/50 bg-gradient-to-br from-rose-950/60 via-[#150B16] to-[#080E1E] space-y-3 flex flex-col justify-between">
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                            <AlertTriangle className="w-4 h-4 text-rose-400" />
                            <span>API &amp; Tool Error Diagnosis</span>
                          </h3>
                          <span className="px-2.5 py-0.5 rounded-lg bg-rose-600 text-white text-[10px] font-extrabold uppercase">
                            {latestErr?.severity || 'Critical'}
                          </span>
                        </div>

                        <div className="rounded-xl p-3 bg-black/40 border border-rose-500/30 space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="px-2 py-0.5 rounded-md bg-rose-500/20 border border-rose-400/35 text-[10px] font-extrabold text-rose-200">
                              Tool: {latestDiag.affectedTool}
                            </span>
                            <span className="text-[11px] font-mono font-bold text-slate-300">
                              {latestErr?.code || 'HTTP_503'}
                            </span>
                          </div>
                          <p className="text-[11px] font-mono text-sky-300 break-words">
                            Code: {latestDiag.codeLocation}
                          </p>
                          <p className="text-xs text-rose-100 leading-relaxed">
                            {latestDiag.plainProblem}
                          </p>
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[10px] text-slate-400">
                            <span>Source: {latestErr?.source || 'express_api'}</span>
                            <span className="tabular-nums">
                              {latestErr?.lastSeenAt
                                ? formatRelativeActivityTime(latestErr.lastSeenAt)
                                : 'Just now'}
                            </span>
                          </div>
                        </div>

                        <div className="rounded-xl p-2.5 bg-emerald-950/30 border border-emerald-500/30 text-[11px] text-emerald-100 space-y-1">
                          <p className="font-bold text-emerald-300 flex items-center gap-1.5">
                            <Wrench className="w-3.5 h-3.5" />
                            <span>Fix in Code:</span>
                          </p>
                          <p className="leading-snug">{latestDiag.howToFixInCode[0]}</p>
                        </div>

                        <div className="rounded-xl p-2.5 bg-amber-950/30 border border-amber-500/30 text-[11px] text-amber-100 space-y-1">
                          <p className="font-bold text-amber-300 flex items-center gap-1.5">
                            <ShieldAlert className="w-3.5 h-3.5" />
                            <span>If Not Fixed:</span>
                          </p>
                          <p className="leading-snug">{latestDiag.riskIfUnfixed}</p>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setSubTab('errors')}
                          className="px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold cursor-pointer"
                        >
                          View Full Fix Guide
                        </button>
                        {latestErr && (
                          <button
                            type="button"
                            onClick={() => void handleCopyErrorDiagnostic(latestErr)}
                            className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            <span>Copy Fix</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void loadModuleData('overview')}
                          className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                        >
                          Check Again
                        </button>
                      </div>
                    </div>
                  );
                })()
              ) : (
                <div className="h-full rounded-2xl p-4 sm:p-5 border border-emerald-500/35 bg-gradient-to-br from-emerald-950/35 via-[#091823] to-[#080E1E] space-y-3 flex flex-col justify-between">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                        <span>API Error Monitor</span>
                      </h3>
                      <span className="px-2.5 py-0.5 rounded-lg bg-emerald-600 text-white text-[10px] font-extrabold uppercase">
                        Nominal
                      </span>
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed">
                      Zero unresolved API 5xx or critical tool errors observed in this server session. Express endpoints, calculators, and health checks are operating cleanly.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setSubTab('errors')}
                      className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-bold cursor-pointer"
                    >
                      View Error Logs &amp; Fix Guides
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Quick Actions (3x3 vivid tiles) */}
            <div className="xl:col-span-7 admin-glass-card rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Rocket className="w-4 h-4 text-sky-400" />
                  <h3 className="text-sm font-extrabold text-white">Quick Actions</h3>
                </div>
                <span className="text-[11px] font-semibold text-slate-400">
                  Direct Admin Modules
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {(
                  [
                    {
                      id: 'feature_flags',
                      title: 'Feature Flags',
                      desc: 'Enable / Disable tools',
                      icon: <Flag className="w-4 h-4" />,
                      tone: 'from-blue-600/35 to-blue-900/50 border-blue-400/30 text-sky-300',
                    },
                    {
                      id: 'errors',
                      title: 'View Error Logs',
                      desc: `${overview?.errorSummary?.open ?? 0} open reports`,
                      icon: <Bug className="w-4 h-4" />,
                      tone: 'from-purple-600/35 to-indigo-900/50 border-purple-400/30 text-purple-300',
                    },
                    {
                      id: 'health',
                      title: 'Check API Health',
                      desc: 'Run live diagnostics',
                      icon: <HeartPulse className="w-4 h-4" />,
                      tone: 'from-emerald-600/30 to-emerald-950/50 border-emerald-400/30 text-emerald-300',
                    },
                    {
                      id: 'cdn',
                      title: 'CDN & SSL',
                      desc: 'Edge & TLS check',
                      icon: <Cloud className="w-4 h-4" />,
                      tone: 'from-amber-600/30 to-orange-950/50 border-amber-400/30 text-amber-300',
                    },
                    {
                      id: 'indexes',
                      title: 'DB Indexes',
                      desc: 'Firestore index audit',
                      icon: <Database className="w-4 h-4" />,
                      tone: 'from-cyan-600/30 to-sky-950/50 border-cyan-400/30 text-cyan-300',
                    },
                    {
                      id: 'packages',
                      title: 'Packages',
                      desc: 'Read-only npm audit',
                      icon: <Package className="w-4 h-4" />,
                      tone: 'from-indigo-600/30 to-slate-900/60 border-indigo-400/30 text-indigo-300',
                    },
                    {
                      id: 'performance',
                      title: 'Performance',
                      desc: 'API speed & vitals',
                      icon: <Gauge className="w-4 h-4" />,
                      tone: 'from-teal-600/30 to-emerald-950/50 border-teal-400/30 text-teal-300',
                    },
                    {
                      id: 'redis',
                      title: 'Redis Cache',
                      desc: overview?.statuses?.redis || 'Cache manager',
                      icon: <Server className="w-4 h-4" />,
                      tone: 'from-rose-600/30 to-pink-950/50 border-rose-400/30 text-rose-300',
                    },
                    {
                      id: 'rbac',
                      title: 'RBAC Policy',
                      desc: 'Admin Owner policy',
                      icon: <ShieldCheck className="w-4 h-4" />,
                      tone: 'from-sky-600/25 to-slate-900/60 border-sky-400/25 text-sky-300',
                    },
                  ] as Array<{
                    id: SystemModuleId;
                    title: string;
                    desc: string;
                    icon: React.ReactNode;
                    tone: string;
                  }>
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      playTapSound();
                      setSubTab(item.id);
                    }}
                    className={`rounded-xl p-3 bg-gradient-to-br border text-left transition hover:brightness-110 active:scale-[0.98] cursor-pointer flex items-center gap-2.5 ${item.tone}`}
                  >
                    <div className="w-9 h-9 rounded-xl bg-black/25 border border-white/10 flex items-center justify-center shrink-0">
                      {item.icon}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-white truncate">{item.title}</p>
                      <p className="text-[10px] text-slate-300/85 truncate">{item.desc}</p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Row 3: Recent Activities Feed */}
          <div className="admin-glass-card rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-sky-400" />
                  <h3 className="text-sm font-extrabold text-white">Recent Activities</h3>
                </div>
                {onNavigateAdminTab && (
                  <button
                    type="button"
                    onClick={() => onNavigateAdminTab('security')}
                    className="px-2.5 py-1 rounded-lg bg-slate-800/80 border border-slate-700 text-[11px] font-bold text-slate-200 hover:text-white flex items-center gap-1 cursor-pointer"
                  >
                    <span>View All</span>
                    <ChevronRight className="w-3 h-3" />
                  </button>
                )}
              </div>

              {recentFeed.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-400">
                  No recent admin activities recorded yet.
                </p>
              ) : (
                <div className="divide-y divide-slate-800/80">
                  {recentFeed.map((act) => (
                    <div key={act.id} className="py-2.5 flex items-center justify-between gap-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 ${
                            act.type === 'warning' || act.type === 'error'
                              ? 'bg-amber-500/20 text-amber-300'
                              : act.type === 'info'
                              ? 'bg-sky-500/20 text-sky-300'
                              : 'bg-emerald-500/20 text-emerald-300'
                          }`}
                        >
                          {act.type === 'warning' || act.type === 'error' ? (
                            <AlertTriangle className="w-3.5 h-3.5" />
                          ) : act.type === 'info' ? (
                            <Info className="w-3.5 h-3.5" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          )}
                        </span>
                        <p className="text-xs font-medium text-slate-200 truncate">{act.title}</p>
                      </div>
                      <span className="text-[10px] font-semibold text-slate-400 tabular-nums shrink-0">
                        {formatRelativeActivityTime(act.timestamp)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* 1. FEATURE FLAGS MANAGEMENT (Image 1 Switches + User Tools Grid)    */}
      {/* =================================================================== */}
      {subTab === 'feature_flags' && (
        <div className="space-y-4">
          <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setSubTab('overview')}
                  aria-label="Back to Dashboard"
                  className="w-9 h-9 rounded-xl bg-slate-800/80 border border-slate-700 text-slate-200 hover:text-white flex items-center justify-center cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <div>
                  <h3 className="text-base font-extrabold text-white">Feature Flags</h3>
                  <p className="text-xs text-slate-400">
                    Control and manage all app modules &amp; calculator tools
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <StatusBadge status="HEALTHY" />
                <button
                  type="button"
                  disabled={savingFlags}
                  onClick={handleResetSafeDefaults}
                  className="px-3 py-1.5 rounded-xl bg-slate-800 border border-slate-700 text-xs font-bold text-slate-200 hover:text-white cursor-pointer"
                >
                  Restore Safe Defaults
                </button>
              </div>
            </div>

            {/* Clean Dark Toggle Rows (Matches Image 1 Switch List) */}
            <div className="space-y-2">
              {/* Master Toggle: Enable All Calculator Tools */}
              <div className="rounded-xl p-3.5 bg-[#0D1E3F]/75 border border-blue-500/35 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-blue-600/30 border border-blue-400/35 flex items-center justify-center text-sky-300 shrink-0">
                    <Flag className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs sm:text-sm font-bold text-white truncate">
                      Enable All Calculator Tools
                    </p>
                    <p className="text-[11px] text-slate-300/85 truncate">
                      Turn ON/OFF all {toolSummary.total} calculator modules at once
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={allToolsEnabled}
                  aria-label="Enable All Calculator Tools"
                  onClick={handleToggleAllToolsEnabled}
                  className={`relative w-12 h-7 rounded-full transition-colors cursor-pointer shrink-0 ${
                    allToolsEnabled ? 'bg-blue-600' : 'bg-slate-700'
                  }`}
                >
                  <span
                    className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-white shadow transition-transform ${
                      allToolsEnabled ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {[
                {
                  id: 'hamro_pasal',
                  title: 'Hamro Pasal Suite',
                  desc: 'POS billing, stock inventory & business Khata tools',
                  enabled: !appConfig.features.disableHamroPasal,
                  onToggle: () => {
                    playTapSound();
                    const latest = appConfigManager.getConfig().features.disableHamroPasal;
                    void syncFeatureFlagsToServerAndFirestore({ disableHamroPasal: !latest });
                  },
                  icon: <Store className="w-4 h-4 text-amber-300" />,
                },
                {
                  id: 'bank_investment',
                  title: 'Bank & Investment Calculators',
                  desc: 'EMI, SIP & Fixed Deposit financial calculators',
                  enabled: !appConfig.features.disableBankInvestment,
                  onToggle: () => {
                    playTapSound();
                    const latest = appConfigManager.getConfig().features.disableBankInvestment;
                    void syncFeatureFlagsToServerAndFirestore({ disableBankInvestment: !latest });
                  },
                  icon: <Calculator className="w-4 h-4 text-violet-300" />,
                },
                {
                  id: 'enableWebpOptimization',
                  title: 'Client Image to WebP Optimization',
                  desc: 'Compress uploaded Khata & bill photos client-side',
                  enabled: Boolean(
                    appConfig.features.remoteConfigFlags?.enableWebpOptimization ?? true
                  ),
                  onToggle: () =>
                    handleToggleRemoteFlag(
                      'enableWebpOptimization',
                      Boolean(appConfig.features.remoteConfigFlags?.enableWebpOptimization ?? true)
                    ),
                  icon: <Zap className="w-4 h-4 text-emerald-300" />,
                },
                {
                  id: 'enableLazyImageLoading',
                  title: 'Lazy Image Loading',
                  desc: 'Load off-screen receipt attachments on demand',
                  enabled: Boolean(
                    appConfig.features.remoteConfigFlags?.enableLazyImageLoading ?? true
                  ),
                  onToggle: () =>
                    handleToggleRemoteFlag(
                      'enableLazyImageLoading',
                      Boolean(appConfig.features.remoteConfigFlags?.enableLazyImageLoading ?? true)
                    ),
                  icon: <Cloud className="w-4 h-4 text-sky-300" />,
                },
                {
                  id: 'enableCursorPagination',
                  title: 'Cursor-Based Pagination',
                  desc: 'Efficient Firestore query paging across large ledgers',
                  enabled: Boolean(
                    appConfig.features.remoteConfigFlags?.enableCursorPagination ?? true
                  ),
                  onToggle: () =>
                    handleToggleRemoteFlag(
                      'enableCursorPagination',
                      Boolean(appConfig.features.remoteConfigFlags?.enableCursorPagination ?? true)
                    ),
                  icon: <Database className="w-4 h-4 text-cyan-300" />,
                },
                {
                  id: 'enablePerfTelemetry',
                  title: 'Anonymized Performance Telemetry',
                  desc: 'Track Web Vitals & API health without private data',
                  enabled: Boolean(
                    appConfig.features.remoteConfigFlags?.enablePerfTelemetry ?? true
                  ),
                  onToggle: () =>
                    handleToggleRemoteFlag(
                      'enablePerfTelemetry',
                      Boolean(appConfig.features.remoteConfigFlags?.enablePerfTelemetry ?? true)
                    ),
                  icon: <Gauge className="w-4 h-4 text-rose-300" />,
                },
              ].map((row) => (
                <div
                  key={row.id}
                  className="rounded-xl p-3 bg-[#091326] border border-slate-800/90 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-slate-800/90 border border-slate-700/70 flex items-center justify-center shrink-0">
                      {row.icon}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-100 truncate">{row.title}</p>
                      <p className="text-[11px] text-slate-400 truncate">{row.desc}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={row.enabled}
                    aria-label={row.title}
                    onClick={row.onToggle}
                    className={`relative w-11 h-6 rounded-full transition-colors cursor-pointer shrink-0 ${
                      row.enabled ? 'bg-blue-600' : 'bg-slate-700'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${
                        row.enabled ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              ))}
            </div>

            <div className="rounded-xl px-3 py-2 bg-sky-500/10 border border-sky-400/25 text-[11px] text-sky-200 flex items-center gap-2">
              <Info className="w-3.5 h-3.5 shrink-0 text-sky-400" />
              <span>Changes are saved automatically to Firestore &amp; recorded in audit logs.</span>
            </div>
          </div>

          {/* All Calculator Tools — User-Style 2-Column Clickable Grid */}
          <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs sm:text-sm font-extrabold text-white">
                  All Calculator Tools ({localizeNumberString(toolSummary.enabled, language)} Live ·{' '}
                  {localizeNumberString(toolSummary.disabled, language)} Disabled)
                </h4>
                <p className="text-[11px] text-slate-400">
                  Click any tool card below to enable or disable it directly for users.
                </p>
              </div>
              {savingFlags && (
                <span className="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-blue-500/20 text-sky-200 border border-sky-400/35">
                  Syncing…
                </span>
              )}
            </div>

            {/* Search Input matching User Tools Screen */}
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                inputMode="search"
                value={toolSearchQuery}
                onChange={(e) => setToolSearchQuery(e.target.value)}
                placeholder="Search any tool to enable or disable..."
                aria-label="Search tools to enable or disable"
                className="w-full min-h-[44px] bg-[#060D1D] border border-slate-700/80 rounded-2xl py-2.5 pl-10 pr-10 text-xs font-semibold text-slate-100 placeholder-slate-400 focus:border-sky-500 focus:ring-2 focus:ring-sky-500/25 outline-none transition-all"
              />
              {toolSearchQuery && (
                <button
                  type="button"
                  onClick={() => setToolSearchQuery('')}
                  aria-label="Clear tool search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-xl bg-slate-800 flex items-center justify-center text-slate-300 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Category Filter Tabs */}
            <div className="flex items-center gap-2 overflow-x-auto py-1 px-0.5 scrollbar-none">
              {adminToolCategories.map((cat) => {
                const isSel = toolCategoryFilter === cat.id;
                const isCatDisabled =
                  cat.id !== 'all' &&
                  (appConfig.features.disabledCategories || []).includes(cat.id);
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => {
                      playTapSound();
                      setToolCategoryFilter(cat.id);
                    }}
                    className={`min-h-[36px] flex items-center gap-1.5 py-1.5 px-3 rounded-xl text-xs font-bold whitespace-nowrap cursor-pointer transition ${
                      isSel
                        ? 'bg-blue-600 text-white shadow'
                        : 'bg-[#091326] border border-slate-800 text-slate-300 hover:text-white'
                    } ${isCatDisabled && !isSel ? 'line-through opacity-65' : ''}`}
                  >
                    <span>{cat.label}</span>
                    <span
                      className={`text-[10px] tabular-nums font-extrabold ${
                        isSel ? 'text-white/85' : 'text-slate-400'
                      }`}
                    >
                      {localizeNumberString(cat.count, language)}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Hamro Pasal Quick Suite Card */}
            {toolCategoryFilter === 'all' && !toolSearchQuery.trim() && (
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  const latestPasal = appConfigManager.getConfig().features.disableHamroPasal;
                  void syncFeatureFlagsToServerAndFirestore({
                    disableHamroPasal: !latestPasal,
                  });
                }}
                aria-pressed={!appConfig.features.disableHamroPasal}
                className={`w-full flex items-center justify-between gap-2 p-3.5 rounded-2xl text-left cursor-pointer transition ${
                  appConfig.features.disableHamroPasal
                    ? 'bg-[#080E1E] opacity-75 border border-rose-500/45'
                    : 'bg-[#0D1A34] border border-emerald-400/30 hover:border-emerald-400/60'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-blue-500/15 border border-blue-400/25 text-sky-300 flex items-center justify-center shrink-0">
                    <Store className="w-4.5 h-4.5" />
                  </div>
                  <div className="min-w-0">
                    <p
                      className={`text-xs font-bold truncate ${
                        appConfig.features.disableHamroPasal
                          ? 'line-through text-rose-300'
                          : 'text-white'
                      }`}
                    >
                      {pick5(language, {
                        en: 'Hamro Pasal',
                        hi: 'हमारी दुकान',
                        bho: 'हमर दुकान',
                        mai: 'हमर दोकान',
                        ne: 'हाम्रो पसल',
                      })}
                    </p>
                    <p className="text-[10px] text-slate-400 truncate">
                      {pick5(language, {
                        en: 'POS & Khata',
                        ne: 'पसल र उधारो',
                        hi: 'दुकान खाता',
                        bho: 'दुकान खाता',
                        mai: 'दोकान खाता',
                      })}
                    </p>
                  </div>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-extrabold tracking-wide uppercase shrink-0 ${
                    appConfig.features.disableHamroPasal
                      ? 'bg-rose-600 text-white'
                      : 'bg-emerald-600 text-white'
                  }`}
                >
                  {appConfig.features.disableHamroPasal ? 'DISABLED' : 'ENABLED'}
                </span>
              </button>
            )}

            {/* 2-Column User-Style Interactive Tools Grid (responsive 2 cols mobile, 3 cols desktop) */}
            {filteredAdminTools.length === 0 ? (
              <div className="rounded-2xl bg-[#070E1D] border border-slate-800 p-6 text-center space-y-2.5">
                <p className="text-xs font-semibold text-slate-400">
                  No calculators match your search.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setToolSearchQuery('');
                    setToolCategoryFilter('all');
                  }}
                  className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold cursor-pointer"
                >
                  Show all calculators
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-3">
                {filteredAdminTools.map((tool) => {
                  const isToolIndividuallyDisabled = (
                    appConfig.features.disabledToolIds || []
                  ).includes(tool.id);
                  const isDisabled = isToolDisabledByConfig(
                    tool,
                    appConfig.features.disabledToolIds || [],
                    appConfig.features.disabledCategories || []
                  );
                  const isTesting = (appConfig.features.testingToolIds || []).includes(tool.id);
                  const toolName = getToolName(tool, language);

                  return (
                    <div
                      key={tool.id}
                      className={`relative rounded-2xl transition ${
                        isDisabled
                          ? 'bg-[#070D1B] opacity-75 border border-rose-500/45'
                          : 'bg-[#0C172E] border border-emerald-400/25 hover:border-sky-400/50'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleToggleToolDisabled(tool.id)}
                        aria-pressed={!isToolIndividuallyDisabled}
                        aria-label={`${toolName} — ${isDisabled ? 'Disabled' : 'Enabled'}. Click to toggle`}
                        className="w-full h-full flex flex-col items-start p-3 sm:p-3.5 rounded-2xl text-left cursor-pointer group min-w-0"
                      >
                        <div className="pr-16">
                          <CalculatorIcon
                            iconType={tool.iconType}
                            isPinned={false}
                            size="sm"
                          />
                        </div>
                        <span
                          className={`text-xs font-bold mt-2.5 leading-snug line-clamp-1 w-full ${
                            isDisabled
                              ? 'line-through text-rose-300'
                              : 'text-slate-100 group-hover:text-sky-300'
                          }`}
                        >
                          {toolName}
                        </span>
                        <span className="text-[11px] text-slate-400 leading-snug line-clamp-2 mt-0.5 w-full">
                          {getToolDesc(tool, language)}
                        </span>
                      </button>

                      {/* Status indicator (passes click through) + sibling PROD/TESTING button */}
                      <div className="absolute top-2.5 right-2.5 flex flex-col items-end gap-1">
                        <span
                          className={`pointer-events-none px-2 py-0.5 rounded-lg text-[9px] font-extrabold tracking-wide uppercase ${
                            isDisabled ? 'bg-rose-600 text-white' : 'bg-emerald-600 text-white'
                          }`}
                        >
                          {isDisabled
                            ? isToolIndividuallyDisabled
                              ? 'DISABLED'
                              : 'CAT OFF'
                            : 'LIVE'}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleToggleToolTesting(tool.id)}
                          aria-pressed={isTesting}
                          aria-label={`${toolName} mode: ${isTesting ? 'Testing' : 'Production'}. Click to switch`}
                          className={`px-2 py-0.5 rounded-lg text-[9px] font-extrabold tracking-wide uppercase cursor-pointer z-10 ${
                            isTesting
                              ? 'bg-amber-500 text-white'
                              : 'bg-slate-800 border border-slate-700 text-slate-300'
                          }`}
                        >
                          {isTesting ? 'TESTING' : 'PROD'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Audit History */}
          <div className="admin-glass-card rounded-2xl p-4 space-y-2.5">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-200">
              Feature Flag Change History
            </h4>
            {(appConfig.features.auditHistory || []).length === 0 ? (
              <p className="text-xs text-slate-400">No configuration changes recorded yet.</p>
            ) : (
              <div className="space-y-1.5 max-h-52 overflow-y-auto">
                {(appConfig.features.auditHistory || []).map((entry) => (
                  <div
                    key={entry.id}
                    className="rounded-xl bg-[#070E1D] border border-slate-800 p-2.5 text-[11px] flex flex-wrap justify-between gap-2"
                  >
                    <span className="font-bold text-slate-100">{entry.summary}</span>
                    <span className="text-slate-400 tabular-nums">
                      {entry.changedBy} · {new Date(entry.changedAt).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* 2. ERROR TRACKING DASHBOARD (Matches Image 1 Panel 3)               */}
      {/* =================================================================== */}
      {subTab === 'errors' && (
        <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setSubTab('overview')}
                aria-label="Back to Dashboard"
                className="w-9 h-9 rounded-xl bg-slate-800/80 border border-slate-700 text-slate-200 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <div>
                <h3 className="text-base font-extrabold text-white">Error Tracking</h3>
                <p className="text-xs text-slate-400">
                  View and manage PII-redacted app &amp; server errors
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void loadModuleData('errors')}
              disabled={loading}
              className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>

          {/* 4 Error Summary Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="rounded-xl p-3 bg-gradient-to-br from-rose-600/20 to-slate-900/70 border border-rose-500/30">
              <p className="text-[11px] font-semibold text-rose-200">Total Unique</p>
              <p className="text-xl font-extrabold text-white tabular-nums mt-0.5">
                {errorsData?.totalUnique ?? 0}
              </p>
            </div>
            <div className="rounded-xl p-3 bg-gradient-to-br from-amber-600/20 to-slate-900/70 border border-amber-500/30">
              <p className="text-[11px] font-semibold text-amber-200">Open / Pending</p>
              <p className="text-xl font-extrabold text-white tabular-nums mt-0.5">
                {errorsData?.openCount ?? 0}
              </p>
            </div>
            <div className="rounded-xl p-3 bg-gradient-to-br from-red-600/25 to-slate-900/70 border border-red-500/35">
              <p className="text-[11px] font-semibold text-red-200">Critical Open</p>
              <p className="text-xl font-extrabold text-white tabular-nums mt-0.5">
                {errorsData?.criticalOpenCount ?? 0}
              </p>
            </div>
            <div className="rounded-xl p-3 bg-gradient-to-br from-sky-600/20 to-slate-900/70 border border-sky-500/30">
              <p className="text-[11px] font-semibold text-sky-200">Affected Tools</p>
              <p className="text-xl font-extrabold text-white tabular-nums mt-0.5">
                {(errorsData?.byTool || []).filter((t: any) => t.openCount > 0).length}
              </p>
            </div>
          </div>

          {/* Clickable Affected Tools Breakdown Strip */}
          {Array.isArray(errorsData?.byTool) && errorsData.byTool.length > 0 && (
            <div className="rounded-xl bg-[#070E1D] border border-slate-800 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-300">
                  Errors by Tool / Module (Click to Filter)
                </p>
                {errorToolFilter !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setErrorToolFilter('all')}
                    className="text-[11px] font-bold text-sky-400 hover:text-sky-300 cursor-pointer"
                  >
                    Show All Tools
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {errorsData.byTool.map((toolItem: any) => {
                  const isActive = errorToolFilter === toolItem.toolId;
                  return (
                    <button
                      key={toolItem.toolId}
                      type="button"
                      onClick={() =>
                        setErrorToolFilter(isActive ? 'all' : String(toolItem.toolId))
                      }
                      className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold flex items-center gap-1.5 transition cursor-pointer ${
                        isActive
                          ? 'bg-sky-600 border-sky-400 text-white'
                          : toolItem.criticalCount > 0
                          ? 'bg-rose-950/40 border-rose-500/35 text-rose-200 hover:border-rose-400'
                          : toolItem.openCount > 0
                          ? 'bg-amber-950/40 border-amber-500/35 text-amber-200 hover:border-amber-400'
                          : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      <span>{toolItem.toolName}</span>
                      <span className="px-1.5 py-0.5 rounded bg-black/40 text-[10px] tabular-nums">
                        {toolItem.openCount} open · ×{toolItem.totalHits}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Advanced Search & Filters */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
              <div className="relative flex-1 min-w-[200px] max-w-xs">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={errorSearchQuery}
                  onChange={(e) => setErrorSearchQuery(e.target.value)}
                  placeholder="Search tool, file, error code, fix..."
                  aria-label="Search error diagnostics"
                  className="w-full bg-[#070E1D] border border-slate-700 text-slate-200 rounded-xl pl-8 pr-7 py-2 text-xs font-semibold outline-none focus:border-sky-500"
                />
                {errorSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setErrorSearchQuery('')}
                    aria-label="Clear error search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <select
                value={errorToolFilter}
                onChange={(e) => setErrorToolFilter(e.target.value)}
                aria-label="Filter errors by tool"
                className="bg-[#070E1D] border border-slate-700 text-slate-200 rounded-xl px-3 py-2 text-xs font-bold outline-none"
              >
                <option value="all">All Tools</option>
                {(errorsData?.byTool || []).map((t: any) => (
                  <option key={t.toolId} value={t.toolId}>
                    {t.toolName} ({t.openCount})
                  </option>
                ))}
              </select>

              <select
                value={errorCatFilter}
                onChange={(e) => setErrorCatFilter(e.target.value)}
                aria-label="Filter errors by category"
                className="bg-[#070E1D] border border-slate-700 text-slate-200 rounded-xl px-3 py-2 text-xs font-bold outline-none"
              >
                <option value="all">All Categories</option>
                <option value="app">App UI</option>
                <option value="firebase">Firebase</option>
                <option value="auth">Auth</option>
                <option value="database">Database</option>
                <option value="storage">Storage</option>
                <option value="api">API</option>
                <option value="network">Network</option>
              </select>

              <select
                value={errorSeverityFilter}
                onChange={(e) => setErrorSeverityFilter(e.target.value)}
                aria-label="Filter errors by severity"
                className="bg-[#070E1D] border border-slate-700 text-slate-200 rounded-xl px-3 py-2 text-xs font-bold outline-none"
              >
                <option value="all">All Severities</option>
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>

              <select
                value={errorStatusFilter}
                onChange={(e) => setErrorStatusFilter(e.target.value)}
                aria-label="Filter errors by status"
                className="bg-[#070E1D] border border-slate-700 text-slate-200 rounded-xl px-3 py-2 text-xs font-bold outline-none"
              >
                <option value="all">All Status</option>
                <option value="open">Open</option>
                <option value="investigating">Investigating</option>
                <option value="resolved">Resolved</option>
              </select>
            </div>

            <button
              type="button"
              onClick={handleClearResolvedErrors}
              className="px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs font-bold text-rose-300 hover:bg-rose-500/15 flex items-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear Resolved Logs</span>
            </button>
          </div>

          {!filteredErrorReports.length ? (
            <div className="rounded-xl bg-[#070E1D] border border-slate-800 p-8 text-center">
              <p className="text-xs font-semibold text-slate-400">
                No matching error reports recorded. Whenever any tool or API fails, this panel identifies the exact tool, code file, step-by-step fix, and risk if ignored.
              </p>
            </div>
          ) : (
            <div className="space-y-3 max-h-[42rem] overflow-y-auto pr-1">
              {filteredErrorReports.map((rep: any) => {
                const diag = getReportDiagnostic(rep);
                const isExpanded = Boolean(expandedErrorIds[rep.id]);
                const isResolved = rep.status === 'resolved';
                const isInvestigating = rep.status === 'investigating';
                return (
                  <div
                    key={rep.id}
                    className={`rounded-2xl border p-4 space-y-3 text-xs ${
                      isResolved
                        ? 'bg-[#071117] border-emerald-500/30'
                        : rep.severity === 'critical' || rep.severity === 'high'
                        ? 'bg-[#120A12] border-rose-500/40'
                        : 'bg-[#0B101E] border-amber-500/35'
                    }`}
                  >
                    {/* Header Row: Tool Badge, Error Code, Severity, Status, Actions */}
                    <div className="flex flex-wrap items-start justify-between gap-2.5">
                      <div className="flex items-start gap-2.5 min-w-0 flex-1">
                        <span
                          className={`mt-0.5 w-7 h-7 rounded-xl flex items-center justify-center shrink-0 ${
                            isResolved
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : rep.severity === 'critical' || rep.severity === 'high'
                              ? 'bg-rose-500/20 text-rose-300'
                              : 'bg-amber-500/20 text-amber-300'
                          }`}
                        >
                          {isResolved ? (
                            <CheckCircle2 className="w-4 h-4" />
                          ) : (
                            <XCircle className="w-4 h-4" />
                          )}
                        </span>
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="px-2 py-0.5 rounded-md bg-sky-500/20 border border-sky-400/35 text-sky-200 text-[10px] font-extrabold">
                              {diag.affectedTool}
                            </span>
                            <span className="px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700 text-slate-200 font-mono text-[10px] font-bold">
                              {rep.code}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase border ${
                                rep.severity === 'critical' || rep.severity === 'high'
                                  ? 'bg-rose-500/20 text-rose-200 border-rose-500/40'
                                  : rep.severity === 'medium'
                                  ? 'bg-amber-500/20 text-amber-200 border-amber-500/40'
                                  : 'bg-slate-700/40 text-slate-300 border-slate-600'
                              }`}
                            >
                              {rep.severity}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-300">
                            <span className="inline-flex items-center gap-1 font-mono text-sky-300 break-all">
                              <FileCode2 className="w-3.5 h-3.5 shrink-0" />
                              <span>{diag.codeLocation}</span>
                            </span>
                          </div>
                          <p className="text-[10px] text-slate-400 tabular-nums">
                            Source: {rep.endpointPath || rep.source} · {rep.platform} · ×{rep.frequency} ·{' '}
                            {formatRelativeActivityTime(rep.lastSeenAt)}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <span
                          className={`px-2 py-1 rounded-lg text-[10px] font-extrabold uppercase border ${
                            isResolved
                              ? 'bg-emerald-600/25 text-emerald-300 border-emerald-500/35'
                              : isInvestigating
                              ? 'bg-sky-600/25 text-sky-200 border-sky-500/35'
                              : 'bg-rose-600/25 text-rose-300 border-rose-500/35'
                          }`}
                        >
                          {isResolved ? 'Fixed' : isInvestigating ? 'Investigating' : 'Open'}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyErrorDiagnostic(rep)}
                          title="Copy Diagnostic & Fix Steps"
                          className="px-2.5 py-1 rounded-lg bg-slate-800 border border-slate-700 text-[11px] font-bold text-slate-200 hover:text-white flex items-center gap-1 cursor-pointer"
                        >
                          <Copy className="w-3 h-3" />
                          <span>Copy</span>
                        </button>
                        {!isResolved && !isInvestigating && (
                          <button
                            type="button"
                            onClick={() => void handleResolveError(rep.id, 'investigating')}
                            className="px-2.5 py-1 rounded-lg bg-sky-700/40 border border-sky-500/40 text-[11px] font-bold text-sky-200 hover:text-white cursor-pointer"
                          >
                            Investigate
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            void handleResolveError(rep.id, isResolved ? 'open' : 'resolved')
                          }
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
                            isResolved
                              ? 'bg-slate-800 border-slate-700 text-slate-200 hover:text-white'
                              : 'bg-emerald-600/30 border-emerald-500/45 text-emerald-200 hover:text-white'
                          }`}
                        >
                          {isResolved ? 'Reopen' : 'Resolve'}
                        </button>
                      </div>
                    </div>

                    {/* Clear 3-Box Diagnostic Grid: Problem, Fix in Code, Consequence If Unfixed */}
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-2.5">
                      {/* 1. Problem */}
                      <div className="rounded-xl p-3 bg-slate-950/75 border border-slate-800 space-y-1.5">
                        <p className="text-[11px] font-extrabold text-rose-300 flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          <span>1. Kya Problem Hai (Root Cause)</span>
                        </p>
                        <p className="text-[11px] text-slate-200 leading-relaxed">
                          {diag.plainProblem}
                        </p>
                        <p className="text-[10px] font-mono text-slate-400 break-words pt-1 border-t border-slate-800/80">
                          Raw: {rep.message}
                        </p>
                      </div>

                      {/* 2. Code Fix Steps */}
                      <div className="rounded-xl p-3 bg-emerald-950/25 border border-emerald-500/30 space-y-1.5">
                        <p className="text-[11px] font-extrabold text-emerald-300 flex items-center gap-1.5">
                          <Wrench className="w-3.5 h-3.5" />
                          <span>2. Code Me Kaise Thik Karein</span>
                        </p>
                        <ol className="list-decimal pl-4 space-y-1 text-[11px] text-emerald-100 leading-snug">
                          {diag.howToFixInCode.map((step, i) => (
                            <li key={i}>{step}</li>
                          ))}
                        </ol>
                      </div>

                      {/* 3. Problem If Left Unfixed */}
                      <div className="rounded-xl p-3 bg-amber-950/25 border border-amber-500/35 space-y-1.5">
                        <p className="text-[11px] font-extrabold text-amber-300 flex items-center gap-1.5">
                          <ShieldAlert className="w-3.5 h-3.5" />
                          <span>3. Nahi Fix Kiya To Kya Problem Aayega</span>
                        </p>
                        <p className="text-[11px] text-amber-100 leading-relaxed">
                          {diag.riskIfUnfixed}
                        </p>
                      </div>
                    </div>

                    {/* Expandable Technical Stack & Verification Checklist */}
                    <div className="pt-0.5">
                      <button
                        type="button"
                        onClick={() => toggleExpandedError(rep.id)}
                        className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-400 hover:text-sky-300 cursor-pointer"
                      >
                        <Terminal className="w-3.5 h-3.5" />
                        <span>
                          {isExpanded
                            ? 'Hide Technical Stack & Checklist'
                            : 'Show Technical Stack & Verification Checklist'}
                        </span>
                        {isExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>

                      {isExpanded && (
                        <div className="mt-2 rounded-xl bg-black/50 border border-slate-800 p-3 space-y-2 text-[11px]">
                          <div>
                            <p className="font-bold text-sky-300 mb-1">
                              Verification Checklist Before Marking Fixed:
                            </p>
                            <ul className="list-disc pl-4 space-y-0.5 text-slate-300">
                              {diag.quickCheckSteps.map((chk, idx) => (
                                <li key={idx}>{chk}</li>
                              ))}
                            </ul>
                          </div>
                          {rep.httpStatus && (
                            <p className="text-slate-400 font-mono">
                              HTTP Status: {rep.httpStatus} · Method: {rep.method || 'GET'}
                            </p>
                          )}
                          {rep.stackSnippet && (
                            <div>
                              <p className="font-bold text-slate-400 mb-1">Redacted Stack Trace:</p>
                              <pre className="p-2 rounded-lg bg-[#050811] border border-slate-800 text-[10px] font-mono text-rose-200 overflow-x-auto whitespace-pre-wrap break-all">
                                {rep.stackSnippet}
                              </pre>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* 3. HEALTH CHECK DASHBOARD (Matches Image 1 Panel 4)                 */}
      {/* =================================================================== */}
      {subTab === 'health' && (
        <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setSubTab('overview')}
                aria-label="Back to Dashboard"
                className="w-9 h-9 rounded-xl bg-slate-800/80 border border-slate-700 text-slate-200 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <div>
                <h3 className="text-base font-extrabold text-white">Health Check</h3>
                <p className="text-xs text-slate-400">
                  System health status and real live service diagnostics
                </p>
              </div>
            </div>
            <StatusBadge status={healthData?.overallStatus || 'PENDING'} />
          </div>

          {/* Banner matching Image 1 Panel 4 */}
          <div className="rounded-2xl p-4 bg-[#09162B] border border-emerald-500/25 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div
                className={`w-12 h-12 rounded-2xl flex items-center justify-center border ${
                  healthData?.overallStatus === 'HEALTHY'
                    ? 'bg-emerald-500/20 border-emerald-400/35 text-emerald-300'
                    : 'bg-amber-500/20 border-amber-400/35 text-amber-300'
                }`}
              >
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div>
                <p className="text-sm sm:text-base font-extrabold text-emerald-300">
                  {healthData?.overallStatus === 'HEALTHY'
                    ? 'All Systems Healthy'
                    : `System Status: ${healthData?.overallStatus || 'Checking...'}`}
                </p>
                <p className="text-[11px] text-slate-400 tabular-nums">
                  Last checked:{' '}
                  {healthData?.lastSuccessfulHealthCheckAt
                    ? new Date(healthData.lastSuccessfulHealthCheckAt).toLocaleString()
                    : 'Pending'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void loadModuleData('health')}
              disabled={loading}
              className="px-3.5 py-2 rounded-xl bg-emerald-600/20 border border-emerald-400/40 text-emerald-200 hover:bg-emerald-600/30 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Run Again</span>
            </button>
          </div>

          <div className="divide-y divide-slate-800/80 rounded-2xl bg-[#070E1D] border border-slate-800">
            {(healthData?.services || []).map((svc: any) => (
              <button
                key={svc.key}
                type="button"
                onClick={() => {
                  playTapSound();
                  setSelectedServiceKey(svc.key as ServiceConnectionKey);
                }}
                className="w-full p-3.5 hover:bg-slate-800/55 flex flex-wrap items-center justify-between gap-2 text-left transition cursor-pointer group"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <CheckCircle2
                    className={`w-4 h-4 mt-0.5 shrink-0 ${
                      svc.status === 'HEALTHY' || svc.status === 'CONNECTED'
                        ? 'text-emerald-400'
                        : svc.status === 'WARNING' || svc.status === 'PENDING'
                        ? 'text-amber-400'
                        : 'text-rose-400'
                    }`}
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-100 group-hover:text-white">
                      {svc.name}
                    </p>
                    <p className="text-[11px] text-slate-400 break-words">{svc.detail}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {svc.latencyMs !== null && svc.latencyMs !== undefined && (
                    <span className="text-[11px] font-bold text-sky-300 tabular-nums">
                      {svc.latencyMs} ms
                    </span>
                  )}
                  <StatusBadge status={svc.status} />
                  <ChevronRight className="w-3.5 h-3.5 text-slate-500 group-hover:text-sky-300" />
                </div>
              </button>
            ))}
          </div>

          <div className="rounded-xl bg-[#070E1D] border border-slate-800 p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-slate-200 flex items-center gap-1.5">
                <Zap className="w-4 h-4 text-amber-400" />
                <span>Overall Health Score</span>
              </span>
              <span className="text-sm font-extrabold text-emerald-300 tabular-nums">
                {computeSystemHealthPercentage(healthData?.services || []) ?? '—'}%
              </span>
            </div>
            <div className="h-2.5 rounded-full bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-lime-400 transition-all"
                style={{
                  width: `${computeSystemHealthPercentage(healthData?.services || []) ?? 0}%`,
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* 4. CDN MANAGEMENT                                                   */}
      {/* =================================================================== */}
      {subTab === 'cdn' && (
        <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setSubTab('overview')}
                aria-label="Back to Dashboard"
                className="w-9 h-9 rounded-xl bg-slate-800/80 border border-slate-700 text-slate-200 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <div>
                <h4 className="text-sm font-extrabold text-white">
                  Cloudflare CDN, DNS &amp; SSL Inspection ({cdnData?.domain || 'gaulecalculator.com'})
                </h4>
                <p className="text-[11px] text-slate-400">
                  DNS credentials &amp; API secrets are never stored or exposed in UI.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  setSelectedServiceKey('cdn_cloudflare');
                }}
                className="px-3 py-1.5 rounded-xl bg-blue-600/25 hover:bg-blue-600/40 border border-blue-400/35 text-xs font-bold text-sky-200 flex items-center gap-1.5 cursor-pointer"
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>Connect / Paste CDN URL</span>
              </button>
              <StatusBadge status={cdnData?.integrationStatus || 'NOT CONNECTED'} />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="rounded-xl bg-[#070E1D] border border-slate-800 p-3.5 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-extrabold text-white">DNS Records</span>
                <StatusBadge status={cdnData?.dns?.status || 'PENDING'} />
              </div>
              <p className="text-[11px] text-slate-400 break-all">
                A: {(cdnData?.dns?.aRecords || []).join(', ') || 'None resolved'}
              </p>
              <p className="text-[11px] text-slate-400 break-all">
                NS: {(cdnData?.dns?.nameservers || []).join(', ') || 'None resolved'}
              </p>
            </div>

            <div className="rounded-xl bg-[#070E1D] border border-slate-800 p-3.5 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-extrabold text-white">SSL / TLS Certificate</span>
                <StatusBadge status={cdnData?.ssl?.status || 'PENDING'} />
              </div>
              <p className="text-[11px] text-slate-400">
                Issuer: {cdnData?.ssl?.issuer || 'Unavailable'} ({cdnData?.ssl?.protocol || '—'})
              </p>
              <p className="text-[11px] text-slate-400 tabular-nums">
                Days Remaining: {cdnData?.ssl?.daysRemaining ?? '—'}
              </p>
            </div>
          </div>

          <div className="space-y-1.5">
            <p className="text-xs font-extrabold text-slate-200">
              Active HTTP Cache-Control Policies
            </p>
            {(cdnData?.cacheRules || []).map((rule: any) => (
              <div
                key={rule.path}
                className="rounded-xl bg-[#070E1D] border border-slate-800 px-3 py-2 flex flex-wrap justify-between gap-2 text-[11px]"
              >
                <span className="font-bold text-slate-100">{rule.path}</span>
                <span className="font-mono text-[10px] text-sky-300">{rule.policy}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* 5. DATABASE INDEX MONITORING                                        */}
      {/* =================================================================== */}
      {subTab === 'indexes' && (
        <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setSubTab('overview')}
                aria-label="Back to Dashboard"
                className="w-9 h-9 rounded-xl bg-slate-800/80 border border-slate-700 text-slate-200 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <div>
                <h4 className="text-sm font-extrabold text-white">
                  Firestore Composite Indexes ({indexesData?.totalCompositeIndexes ?? 0})
                </h4>
                <p className="text-[11px] text-slate-400">
                  Missing index runtime errors: {indexesData?.runtimeMissingIndexErrors ?? 0} ·{' '}
                  {indexesData?.deploymentInstruction}
                </p>
              </div>
            </div>
            <StatusBadge status={indexesData?.status || 'PENDING'} />
          </div>

          {indexesData?.missingDefinitions?.length > 0 && (
            <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/35 text-[11px] font-bold text-amber-200">
              Missing index coverage: {indexesData.missingDefinitions.join(', ')}
            </div>
          )}

          <div className="max-h-96 overflow-y-auto space-y-1.5">
            {(indexesData?.indexes || []).map((idx: any, i: number) => (
              <div
                key={`${idx.collectionGroup}_${i}`}
                className="rounded-xl bg-[#070E1D] border border-slate-800 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
              >
                <span className="font-extrabold text-slate-100">
                  {idx.collectionGroup} ({idx.queryScope})
                </span>
                <span className="font-mono text-[10px] text-sky-300">
                  {idx.fields.join(' + ')}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* 6. PACKAGE UPDATE MANAGEMENT                                        */}
      {/* =================================================================== */}
      {subTab === 'packages' && (
        <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setSubTab('overview')}
                aria-label="Back to Dashboard"
                className="w-9 h-9 rounded-xl bg-slate-800/80 border border-slate-700 text-slate-200 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <div>
                <h4 className="text-sm font-extrabold text-white">
                  Dependencies &amp; Security Audit ({packagesData?.totalDependencies ?? 0})
                </h4>
                <p className="text-[11px] text-slate-400">
                  Auto-installation is strictly disabled to prevent breaking production updates.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={checkingPackages}
              onClick={handleCheckOutdatedPackages}
              className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-bold text-white cursor-pointer disabled:opacity-50"
            >
              {checkingPackages ? 'Checking npm...' : 'Run Read-Only Audit'}
            </button>
          </div>

          {packagesData?.vulnerabilities && (
            <div className="rounded-xl bg-[#070E1D] border border-slate-800 p-3 flex flex-wrap gap-4 text-xs font-bold text-slate-200 tabular-nums">
              <span>Critical: {packagesData.vulnerabilities.critical ?? 0}</span>
              <span>High: {packagesData.vulnerabilities.high ?? 0}</span>
              <span>Moderate: {packagesData.vulnerabilities.moderate ?? 0}</span>
              <span>Low: {packagesData.vulnerabilities.low ?? 0}</span>
            </div>
          )}

          <div className="max-h-96 overflow-y-auto space-y-1.5">
            {(packagesData?.packages || []).map((dep: any) => (
              <div
                key={`${dep.section}_${dep.name}`}
                className="rounded-xl bg-[#070E1D] border border-slate-800 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
              >
                <div className="min-w-0">
                  <span className="font-extrabold text-slate-100">{dep.name}</span>
                  <span className="ml-2 text-[10px] text-slate-400">{dep.section}</span>
                </div>
                <div className="flex items-center gap-2 tabular-nums text-[10px]">
                  <span className="font-mono font-bold text-slate-200">v{dep.installedVersion}</span>
                  {dep.updateAvailable && (
                    <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 font-bold border border-amber-500/35">
                      Latest: {dep.latestVersion}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* 7. SYSTEM PERFORMANCE MONITORING                                    */}
      {/* =================================================================== */}
      {subTab === 'performance' && (
        <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setSubTab('overview')}
                aria-label="Back to Dashboard"
                className="w-9 h-9 rounded-xl bg-slate-800/80 border border-slate-700 text-slate-200 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <div>
                <h4 className="text-sm font-extrabold text-white">Performance Telemetry</h4>
                <p className="text-[11px] text-slate-400">
                  Real server latency, memory footprint &amp; client Web Vitals
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void loadModuleData('performance')}
              className="px-3 py-1.5 rounded-xl bg-slate-800 border border-slate-700 text-xs font-bold text-slate-200 cursor-pointer"
            >
              Refresh
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="rounded-xl bg-[#070E1D] border border-slate-800 p-3">
              <p className="text-[10px] font-bold text-slate-400">API Avg / p95</p>
              <p className="text-sm font-extrabold text-white tabular-nums mt-0.5">
                {perfData?.apiLatency?.avgMs ?? '—'} / {perfData?.apiLatency?.p95Ms ?? '—'} ms
              </p>
            </div>
            <div className="rounded-xl bg-[#070E1D] border border-slate-800 p-3">
              <p className="text-[10px] font-bold text-slate-400">Node Heap Used</p>
              <p className="text-sm font-extrabold text-white tabular-nums mt-0.5">
                {perfData?.server?.heapUsedMb ?? '—'} MB
              </p>
            </div>
            <div className="rounded-xl bg-[#070E1D] border border-slate-800 p-3">
              <p className="text-[10px] font-bold text-slate-400">Client LCP / FCP</p>
              <p className="text-sm font-extrabold text-white tabular-nums mt-0.5">
                {perfData?.clientVitals?.lcpMs ?? '—'} / {perfData?.clientVitals?.fcpMs ?? '—'} ms
              </p>
            </div>
            <div className="rounded-xl bg-[#070E1D] border border-slate-800 p-3">
              <p className="text-[10px] font-bold text-slate-400">Firebase R / W</p>
              <p className="text-sm font-extrabold text-white tabular-nums mt-0.5">
                {perfData?.firebaseActivity?.cumulativeSessionReads ?? 0} /{' '}
                {perfData?.firebaseActivity?.cumulativeSessionWrites ?? 0}
              </p>
            </div>
          </div>

          <div className="rounded-xl bg-[#070E1D] border border-slate-800 p-3.5 space-y-2">
            <h5 className="text-xs font-extrabold uppercase tracking-wider text-slate-200">
              Recent API Endpoint Timings
            </h5>
            <div className="max-h-72 overflow-y-auto space-y-1.5">
              {(perfData?.apiLatency?.recentSamples || []).map((s: any, idx: number) => (
                <div
                  key={`${s.timestamp}_${idx}`}
                  className="rounded-xl bg-[#0B1426] border border-slate-800/90 px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] tabular-nums"
                >
                  <span className="font-mono font-bold text-slate-200 truncate">
                    {s.method} {s.path}
                  </span>
                  <span className="shrink-0 font-bold text-sky-300">
                    {s.statusCode} · {s.durationMs} ms
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* 8. REDIS CACHE MANAGEMENT                                           */}
      {/* =================================================================== */}
      {subTab === 'redis' && (
        <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setSubTab('overview')}
                aria-label="Back to Dashboard"
                className="w-9 h-9 rounded-xl bg-slate-800/80 border border-slate-700 text-slate-200 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <div>
                <h4 className="text-sm font-extrabold text-white">
                  Server-Side Redis Cache (Non-PII Only)
                </h4>
                <p className="text-[11px] text-slate-400">
                  Used strictly when REDIS_URL is configured. Never replaces Firestore or stores private user records.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  setSelectedServiceKey('redis_cache');
                }}
                className="px-3 py-1.5 rounded-xl bg-blue-600/25 hover:bg-blue-600/40 border border-blue-400/35 text-xs font-bold text-sky-200 flex items-center gap-1.5 cursor-pointer"
              >
                <Plug className="w-3.5 h-3.5" />
                <span>{redisData?.configured ? 'Manage / Disconnect' : 'Paste REDIS_URL'}</span>
              </button>
              <StatusBadge status={redisData?.status || 'NOT CONNECTED'} />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <div className="rounded-xl bg-[#070E1D] border border-slate-800 p-3">
              <p className="text-[10px] text-slate-400">Endpoint</p>
              <p className="font-bold text-slate-100 truncate mt-0.5">
                {redisData?.hostLabel || 'Not Configured'}
              </p>
            </div>
            <div className="rounded-xl bg-[#070E1D] border border-slate-800 p-3">
              <p className="text-[10px] text-slate-400">Hits / Misses</p>
              <p className="font-bold text-slate-100 tabular-nums mt-0.5">
                {redisData?.stats?.hits ?? 0} / {redisData?.stats?.misses ?? 0}
              </p>
            </div>
            <div className="rounded-xl bg-[#070E1D] border border-slate-800 p-3">
              <p className="text-[10px] text-slate-400">Hit Rate</p>
              <p className="font-bold text-slate-100 tabular-nums mt-0.5">
                {redisData?.stats?.hitRatePercent !== null && redisData?.stats?.hitRatePercent !== undefined
                  ? `${redisData.stats.hitRatePercent}%`
                  : 'N/A'}
              </p>
            </div>
            <div className="rounded-xl bg-[#070E1D] border border-slate-800 p-3">
              <p className="text-[10px] text-slate-400">Ping Latency</p>
              <p className="font-bold text-slate-100 tabular-nums mt-0.5">
                {redisData?.pingLatencyMs !== null && redisData?.pingLatencyMs !== undefined
                  ? `${redisData.pingLatencyMs} ms`
                  : '—'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="text-[11px] font-bold text-slate-300">Default TTL (sec):</label>
            <input
              type="number"
              min={15}
              max={86400}
              value={redisTtlInput}
              onChange={(e) => setRedisTtlInput(e.target.value)}
              className="bg-[#070E1D] border border-slate-700 w-24 px-2.5 py-1.5 rounded-xl text-xs font-bold text-white outline-none"
            />
            <button
              type="button"
              onClick={handleUpdateRedisTtl}
              className="px-3 py-1.5 rounded-xl bg-slate-800 border border-slate-700 text-xs font-bold text-slate-200 cursor-pointer"
            >
              Update TTL
            </button>
            <button
              type="button"
              onClick={handleClearRedisCache}
              disabled={!redisData?.configured}
              className="px-3 py-1.5 rounded-xl bg-rose-500/15 border border-rose-500/35 text-xs font-bold text-rose-300 cursor-pointer disabled:opacity-40"
            >
              Clear Namespace Cache
            </button>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* 9. RBAC MANAGEMENT (ADMIN ONLY)                                     */}
      {/* =================================================================== */}
      {subTab === 'rbac' && (
        <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setSubTab('overview')}
                aria-label="Back to Dashboard"
                className="w-9 h-9 rounded-xl bg-slate-800/80 border border-slate-700 text-slate-200 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <div>
                <h4 className="text-sm font-extrabold text-white">
                  Single Role Access Control Policy
                </h4>
                <p className="text-[11px] text-slate-400">
                  {rbacData?.verifiedVia || 'Firebase Auth + Custom Claims'}
                </p>
              </div>
            </div>
            <StatusBadge status="HEALTHY" />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <div className="rounded-xl bg-[#070E1D] border border-slate-800 p-3">
              <p className="text-[10px] text-slate-400">Allowed Admin Role</p>
              <p className="font-extrabold text-emerald-300 flex items-center gap-1 mt-0.5">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>ADMIN ONLY (OWNER)</span>
              </p>
            </div>
            <div className="rounded-xl bg-[#070E1D] border border-slate-800 p-3">
              <p className="text-[10px] text-slate-400">Authorized Email</p>
              <p className="font-bold text-slate-100 truncate mt-0.5">
                {rbacData?.authorizedEmail || 'gaulecalculator@gmail.com'}
              </p>
            </div>
            <div className="rounded-xl bg-[#070E1D] border border-slate-800 p-3">
              <p className="text-[10px] text-slate-400">Unauthorized Attempts</p>
              <p className="font-extrabold text-white tabular-nums mt-0.5">
                {rbacData?.metrics?.unauthorizedAttempts ?? 0}
              </p>
            </div>
          </div>

          <div className="max-h-64 overflow-y-auto space-y-1.5">
            {(rbacData?.recentAccessLogs || []).map((log: any) => (
              <div
                key={log.id}
                className="rounded-xl bg-[#070E1D] border border-slate-800 px-3 py-2 flex flex-wrap justify-between gap-2 text-[11px]"
              >
                <span className="font-bold text-slate-200">
                  [{log.eventType}] {log.details}
                </span>
                <span className="text-slate-400 tabular-nums">
                  {new Date(log.timestamp).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <ServiceConnectionModal
        service={activeModalService}
        onClose={() => setSelectedServiceKey(null)}
        onConnect={handleConnectService}
        onDisconnect={handleDisconnectService}
      />
    </div>
  );
};
