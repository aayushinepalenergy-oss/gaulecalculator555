/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Single Admin Owner Control Center (Enterprise Command Center)
 * Strictly ONE Admin role exists in the entire system (gaulecalculator@gmail.com + role='admin').
 * Zero secondary Super Admin, Manager, or Moderator role creation.
 */

import React, { useState, useEffect, useCallback } from 'react';
import {
  ShieldCheck,
  History,
  Database,
  Download,
  AlertTriangle,
  RotateCcw,
  Save,
  Plus,
  FileText,
  Lock,
  RefreshCw,
  LogOut,
  Crown,
  Palette,
  Wrench,
  Clock,
  ShieldAlert,
  Users,
  ArrowRightLeft,
  Megaphone,
  Briefcase,
  Activity,
  MessageSquare,
  LayoutDashboard,
  Flag,
  Bug,
  HeartPulse,
  Cloud,
  Package,
  Gauge,
  Server,
  Bell,
  Globe,
  Menu,
  X,
  ArrowLeft,
  Calendar,
  Bot,
} from 'lucide-react';
import { collection } from 'firebase/firestore';
import { db } from '../firebase/config';
import {
  Language,
  UserProfile,
  CalendarYearDataset,
  CalendarAuditLog,
  CalendarBackupSnapshot,
  ProtectedAppConfig,
  SecurityLogEntry,
} from '../types';
import { adminRoleManager, SUPER_ADMIN_EMAIL } from '../utils/adminRoleManager';
import { superAdminAuth } from '../utils/superAdminAuth';
import {
  appConfigManager,
  DEFAULT_APP_LOGO,
  CURRENT_APP_VERSION,
} from '../utils/appConfigManager';
import { securityLogManager } from '../utils/securityLogManager';
import { calendarVersionManager } from '../utils/calendarVersionManager';
import { playSuccessSound, playTapSound } from '../utils/audio';
import { downloadTextFile } from '../utils/androidBridge';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { UserAccountsManagementTab } from '../components/admin/UserAccountsManagementTab';
import { AdMobAdsManagerTab } from '../components/admin/AdMobAdsManagerTab';
import { DirectAdsManagerTab } from '../components/admin/DirectAdsManagerTab';
import { SystemManagementTab, SystemModuleId } from '../components/admin/SystemManagementTab';
import { FeedbackManagementTab } from '../components/admin/FeedbackManagementTab';
import { AiRepairAssistantTab } from '../components/admin/AiRepairAssistantTab';

// Preserved non-private governance collection accessor
export const getAccountGovernanceCollection = () => collection(db, 'account_governance');

interface AdminPanelViewProps {
  language: Language;
  onLanguageChange?: (lang: Language) => void;
  user: UserProfile | null;
  onLogout: () => void | Promise<void>;
  onSwitchAccount: () => void | Promise<void>;
  onBackToApp?: () => void;
  showToast: (msg: string) => void;
}

type AdminTab =
  | 'system'
  | 'ai_repair'
  | 'feedback'
  | 'branding'
  | 'admob'
  | 'direct_ads'
  | 'security'
  | 'backups'
  | 'accounts'
  | 'audit';

export const AdminPanelView: React.FC<AdminPanelViewProps> = ({
  language,
  onLanguageChange,
  user,
  onLogout,
  onSwitchAccount,
  onBackToApp,
  showToast,
}) => {
  const [activeTab, setActiveTab] = useState<AdminTab>('system');
  const [systemSubTab, setSystemSubTab] = useState<SystemModuleId>('overview');
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  const [isAuthorized, setIsAuthorized] = useState<boolean>(() =>
    superAdminAuth.isSessionValid()
  );
  const [inactivitySec, setInactivitySec] = useState<number>(() =>
    superAdminAuth.getRemainingInactivitySeconds()
  );
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [nowClock, setNowClock] = useState<Date>(() => new Date());

  // Live Overview Metadata from System & Users API
  const [userSummary, setUserSummary] = useState<{
    totalUsers: number | null;
    activeToday: number | null;
  }>({ totalUsers: null, activeToday: null });
  const [openErrorBadge, setOpenErrorBadge] = useState<number>(0);
  const [repairUnreadBadge, setRepairUnreadBadge] = useState<number>(0);
  const [firebaseConnected, setFirebaseConnected] = useState<boolean>(true);

  // Calendar Backup & Audit State
  const [activeYear] = useState<number>(calendarVersionManager.getActiveYear());
  const [dataset, setDataset] = useState<CalendarYearDataset | null>(null);
  const [isBackupModalOpen, setIsBackupModalOpen] = useState<boolean>(false);
  const [backupLabel, setBackupLabel] = useState<string>('');
  const [auditLogs, setAuditLogs] = useState<CalendarAuditLog[]>([]);
  const [backups, setBackups] = useState<CalendarBackupSnapshot[]>([]);
  const [confirmAction, setConfirmAction] = useState<{ type: 'restore'; backupId: string } | null>(
    null
  );

  // Protected App Config State
  const [config, setConfig] = useState<ProtectedAppConfig>(() => appConfigManager.getConfig());
  const [appTitleInput, setAppTitleInput] = useState(config.branding.appTitle);
  const [appSubtitleInput, setAppSubtitleInput] = useState(config.branding.appSubtitle);
  const [logoUrlInput, setLogoUrlInput] = useState(config.branding.logoUrl);

  // Security Policy State
  const [timeoutInput, setTimeoutInput] = useState(config.securityPolicy.inactivityTimeoutMinutes);
  const [maxAttemptsInput, setMaxAttemptsInput] = useState(config.securityPolicy.maxFailedAttempts);
  const [lockoutSecInput, setLockoutSecInput] = useState(config.securityPolicy.lockoutDurationSeconds);
  const [securityLogs, setSecurityLogs] = useState<SecurityLogEntry[]>(() =>
    securityLogManager.getLogs()
  );
  const [logFilter, setLogFilter] = useState<string>('ALL');

  // Maintenance & Updates State
  const [maintModeInput, setMaintModeInput] = useState(config.maintenance.maintenanceMode);
  const [maintMsgInput, setMaintMsgInput] = useState(config.maintenance.maintenanceMessage);
  const [minVerInput, setMinVerInput] = useState(config.maintenance.minAppVersion);
  const [latestVerInput, setLatestVerInput] = useState(config.maintenance.latestAppVersion);
  const [updateNotesInput, setUpdateNotesInput] = useState(config.maintenance.updateNotes);
  const [forceUpdateInput, setForceUpdateInput] = useState(config.maintenance.forceUpdate);

  // Backup Policy State
  const [autoBackupInput, setAutoBackupInput] = useState(config.backupPolicy.autoBackupEnabled);
  const [backupIntervalInput, setBackupIntervalInput] = useState(
    config.backupPolicy.backupIntervalHours
  );
  const [allowUserExportInput, setAllowUserExportInput] = useState(
    config.backupPolicy.allowUserExport
  );
  const [allowCloudSyncInput, setAllowCloudSyncInput] = useState(
    config.backupPolicy.allowCloudSync
  );

  useEffect(() => {
    const onNet = () => setIsOnline(navigator.onLine);
    window.addEventListener('online', onNet);
    window.addEventListener('offline', onNet);
    return () => {
      window.removeEventListener('online', onNet);
      window.removeEventListener('offline', onNet);
    };
  }, []);

  useEffect(() => {
    const unsubRole = adminRoleManager.subscribe(() => {
      setIsAuthorized(superAdminAuth.isSessionValid());
    });
    const unsubCfg = appConfigManager.subscribe((next) => {
      setConfig(next);
      setAppTitleInput(next.branding.appTitle);
      setAppSubtitleInput(next.branding.appSubtitle);
      setLogoUrlInput(next.branding.logoUrl);
      setTimeoutInput(next.securityPolicy.inactivityTimeoutMinutes);
      setMaxAttemptsInput(next.securityPolicy.maxFailedAttempts);
      setLockoutSecInput(next.securityPolicy.lockoutDurationSeconds);
      setMaintModeInput(next.maintenance.maintenanceMode);
      setMaintMsgInput(next.maintenance.maintenanceMessage);
      setMinVerInput(next.maintenance.minAppVersion);
      setLatestVerInput(next.maintenance.latestAppVersion);
      setUpdateNotesInput(next.maintenance.updateNotes);
      setForceUpdateInput(next.maintenance.forceUpdate);
      setAutoBackupInput(next.backupPolicy.autoBackupEnabled);
      setBackupIntervalInput(next.backupPolicy.backupIntervalHours);
      setAllowUserExportInput(next.backupPolicy.allowUserExport);
      setAllowCloudSyncInput(next.backupPolicy.allowCloudSync);
    });
    const unsubLogs = securityLogManager.subscribe((logs) => {
      setSecurityLogs(logs);
    });
    void securityLogManager.refreshFromCloud();

    const timer = setInterval(() => {
      const valid = superAdminAuth.isSessionValid();
      setIsAuthorized(valid);
      setInactivitySec(superAdminAuth.getRemainingInactivitySeconds());
      setNowClock(new Date());
    }, 1000);

    return () => {
      unsubRole();
      unsubCfg();
      unsubLogs();
      clearInterval(timer);
    };
  }, []);

  const loadCalendarData = useCallback(async () => {
    try {
      const ds = await calendarVersionManager.getYearDataset(activeYear);
      setDataset(ds);
      setAuditLogs(calendarVersionManager.getAuditLogs());
      setBackups(calendarVersionManager.getBackups(activeYear));
    } catch (e: any) {
      showToast(e?.message || 'Error loading calendar dataset');
    }
  }, [activeYear, showToast]);

  useEffect(() => {
    if (!isAuthorized) return;
    void loadCalendarData();
  }, [isAuthorized, loadCalendarData]);

  // Fetch non-private registered user summary cleanly for Dashboard KPI
  useEffect(() => {
    if (!isAuthorized) return;
    let cancelled = false;
    void (async () => {
      try {
        const token = await adminRoleManager.getFreshAdminAuthToken();
        if (!token || cancelled) return;
        const resp = await fetch('/api/v1/admin/users/overview', {
          cache: 'no-store',
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!resp.ok || cancelled) return;
        const data = await resp.json();
        if (!cancelled && data?.stats) {
          setUserSummary({
            totalUsers:
              typeof data.stats.totalRegisteredUsers === 'number'
                ? data.stats.totalRegisteredUsers
                : Array.isArray(data.users)
                ? data.users.length
                : null,
            activeToday:
              typeof data.stats.activeUsersToday === 'number'
                ? data.stats.activeUsersToday
                : null,
          });
        }
      } catch {
        // Offline/deferred fallback leaves KPI at truthful '—'
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAuthorized]);

  const handleOverviewSync = useCallback(
    (summary: { openErrors: number; overallHealth: string; firebaseConnected: boolean }) => {
      setOpenErrorBadge(summary.openErrors);
      setFirebaseConnected(summary.firebaseConnected);
    },
    []
  );

  // Strict Security Gate
  if (!isAuthorized) {
    return (
      <div className="admin-command-theme min-h-[100dvh] flex flex-col items-center justify-center p-6 text-center">
        <div className="admin-glass-card rounded-3xl p-7 max-w-xs w-full flex flex-col items-center">
          <div className="w-14 h-14 rounded-2xl bg-rose-500/15 border border-rose-500/35 flex items-center justify-center text-rose-400 mb-4">
            <Lock className="w-7 h-7" />
          </div>
          <h2 className="text-lg font-bold text-white">Admin Session Locked</h2>
          <p className="text-xs text-slate-400 mt-2 leading-relaxed">
            Access is restricted to the verified Admin account ({SUPER_ADMIN_EMAIL}).
          </p>
          <div className="flex items-center gap-2 mt-6">
            {onBackToApp && (
              <button
                type="button"
                onClick={onBackToApp}
                className="px-4 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-slate-200 font-semibold text-xs cursor-pointer"
              >
                Back to Home
              </button>
            )}
            <button
              type="button"
              onClick={() => void onLogout()}
              className="px-5 py-2.5 rounded-xl bg-blue-600 text-white font-semibold text-xs cursor-pointer"
            >
              Return to Login
            </button>
          </div>
        </div>
      </div>
    );
  }

  const formatCountdown = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const activeSession = adminRoleManager.getActiveSession();
  const activeAdminEmail = activeSession?.email || user?.email || SUPER_ADMIN_EMAIL;
  const adminActor =
    user ||
    ({
      uid: activeSession?.uid || 'admin_uid',
      email: activeAdminEmail,
      name: 'Admin',
      role: 'admin',
    } as UserProfile);

  // Handlers
  const handleSaveBranding = async () => {
    playTapSound();
    const res = await appConfigManager.updateBranding({
      appTitle: appTitleInput,
      appSubtitle: appSubtitleInput,
      logoUrl: logoUrlInput || DEFAULT_APP_LOGO,
    });
    if (res.success) {
      playSuccessSound();
      showToast('App branding updated!');
    } else {
      showToast(res.error || 'Failed to update branding');
    }
  };

  const handleLogoFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 350 * 1024) {
      showToast('Logo image must be under 350 KB');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setLogoUrlInput(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveSecurityPolicy = async () => {
    playTapSound();
    const res = await appConfigManager.updateSecurityPolicy({
      inactivityTimeoutMinutes: timeoutInput,
      maxFailedAttempts: maxAttemptsInput,
      lockoutDurationSeconds: lockoutSecInput,
      allowOfflineUnlock: false,
      requireBiometric: false,
    });
    if (res.success) {
      superAdminAuth.touchActivity();
      playSuccessSound();
      showToast('Security policy saved!');
    } else {
      showToast(res.error || 'Failed to save policy');
    }
  };

  const handleSaveMaintenanceAndUpdates = async () => {
    playTapSound();
    const res = await appConfigManager.updateMaintenanceAndUpdates({
      maintenanceMode: maintModeInput,
      maintenanceMessage: maintMsgInput,
      minAppVersion: minVerInput,
      latestAppVersion: latestVerInput,
      updateNotes: updateNotesInput,
      forceUpdate: forceUpdateInput,
    });
    if (res.success) {
      playSuccessSound();
      showToast('Maintenance & update settings saved!');
    } else {
      showToast(res.error || 'Update failed');
    }
  };

  const handleSaveBackupPolicy = async () => {
    playTapSound();
    const res = await appConfigManager.updateBackupPolicy({
      autoBackupEnabled: autoBackupInput,
      backupIntervalHours: backupIntervalInput,
      allowUserExport: allowUserExportInput,
      allowCloudSync: allowCloudSyncInput,
    });
    if (res.success) {
      playSuccessSound();
      showToast('Backup & restore policy updated!');
    } else {
      showToast(res.error || 'Backup policy update failed');
    }
  };

  const handleCreateBackup = async () => {
    playTapSound();
    try {
      await calendarVersionManager.createBackup(
        activeYear,
        backupLabel || `Manual Snapshot ${activeYear}`,
        adminActor
      );
      setIsBackupModalOpen(false);
      setBackupLabel('');
      setBackups(calendarVersionManager.getBackups(activeYear));
      setAuditLogs(calendarVersionManager.getAuditLogs());
      playSuccessSound();
      showToast('Calendar snapshot saved');
    } catch (e: any) {
      showToast(e.message);
    }
  };

  const executeRestoreBackup = async (backupId: string) => {
    try {
      const res = await calendarVersionManager.restoreBackup(backupId, adminActor);
      if (res.success && res.restoredDataset) {
        setDataset(res.restoredDataset);
        setAuditLogs(calendarVersionManager.getAuditLogs());
        playSuccessSound();
        showToast('Backup restored successfully!');
      } else {
        showToast(res.error || 'Restore failed');
      }
    } catch (e: any) {
      showToast(e.message);
    }
  };

  const handleExportJson = () => {
    if (!dataset) return;
    playTapSound();
    void downloadTextFile(
      calendarVersionManager.exportJson(dataset),
      `BS_${activeYear}_Ghaule_Calendar.json`,
      'application/json'
    );
    showToast(`BS_${activeYear}.json Exported`);
  };

  const handleExportCsv = () => {
    if (!dataset) return;
    playTapSound();
    void downloadTextFile(
      calendarVersionManager.exportCsv(dataset),
      `BS_${activeYear}_Holidays_Festivals.csv`,
      'text/csv;charset=utf-8;'
    );
    showToast(`BS_${activeYear}.csv Exported`);
  };

  const filteredSecurityLogs =
    logFilter === 'ALL'
      ? securityLogs
      : securityLogs.filter((l) => l.eventType.includes(logFilter));

  const systemNavItems: Array<{
    id: SystemModuleId;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }> = [
    { id: 'overview', label: 'Dashboard', icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'feature_flags', label: 'Feature Flags', icon: <Flag className="w-4 h-4" /> },
    {
      id: 'errors',
      label: 'Error Tracking',
      icon: <Bug className="w-4 h-4" />,
      badge: openErrorBadge > 0 ? openErrorBadge : undefined,
    },
    { id: 'health', label: 'Health Check', icon: <HeartPulse className="w-4 h-4" /> },
    { id: 'cdn', label: 'CDN & SSL', icon: <Cloud className="w-4 h-4" /> },
    { id: 'indexes', label: 'Database Indexes', icon: <Database className="w-4 h-4" /> },
    { id: 'packages', label: 'Package Updates', icon: <Package className="w-4 h-4" /> },
    { id: 'performance', label: 'Performance', icon: <Gauge className="w-4 h-4" /> },
    { id: 'redis', label: 'Redis Cache', icon: <Server className="w-4 h-4" /> },
    { id: 'rbac', label: 'RBAC (Admin Only)', icon: <ShieldCheck className="w-4 h-4" /> },
  ];

  const managementNavItems: Array<{
    id: AdminTab;
    label: string;
    icon: React.ReactNode;
  }> = [
    { id: 'branding', label: 'Branding & App', icon: <Palette className="w-4 h-4" /> },
    { id: 'accounts', label: 'User Management', icon: <Users className="w-4 h-4" /> },
    { id: 'feedback', label: 'User Feedback', icon: <MessageSquare className="w-4 h-4" /> },
    { id: 'admob', label: 'AdMob Ads', icon: <Megaphone className="w-4 h-4" /> },
    { id: 'direct_ads', label: 'Direct Ads', icon: <Briefcase className="w-4 h-4" /> },
    { id: 'backups', label: 'Backup & Restore', icon: <Wrench className="w-4 h-4" /> },
    { id: 'security', label: 'Security & Logs', icon: <ShieldAlert className="w-4 h-4" /> },
    { id: 'audit', label: 'Audit Trail', icon: <History className="w-4 h-4" /> },
  ];

  const handleSelectSystemModule = (subId: SystemModuleId) => {
    playTapSound();
    setActiveTab('system');
    setSystemSubTab(subId);
    setMobileSidebarOpen(false);
  };

  const handleSelectAdminTab = (tabId: AdminTab) => {
    playTapSound();
    setActiveTab(tabId);
    setMobileSidebarOpen(false);
  };

  const renderSidebarBody = () => (
    <div className="flex flex-col h-full bg-[#060E1F] text-slate-100">
      {/* Brand Lockup */}
      <div className="p-4 border-b border-sky-400/15 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src={DEFAULT_APP_LOGO}
            alt="GAULE Calculator"
            className="w-9 h-9 rounded-xl object-cover border border-sky-400/30 bg-white/10 shrink-0"
          />
          <div className="min-w-0">
            <p className="text-sm font-extrabold tracking-tight text-white truncate">
              GAULE <span className="text-amber-300">Calculator</span>
            </p>
            <p className="text-[10px] font-semibold text-slate-400 truncate">
              Admin Panel v{CURRENT_APP_VERSION}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileSidebarOpen(false)}
          aria-label="Close sidebar"
          className="lg:hidden w-8 h-8 rounded-lg bg-slate-800 text-slate-300 flex items-center justify-center cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Admin Owner Profile Card */}
      <div className="p-3.5 border-b border-sky-400/15">
        <div className="rounded-2xl p-3 bg-[#0A162D] border border-sky-400/20 space-y-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-full bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center text-white font-extrabold text-xs shrink-0">
              <Crown className="w-4 h-4 text-amber-300" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <p className="text-xs font-extrabold text-white truncate">
                  {adminActor.name || 'Admin'}
                </p>
                <span className="px-1.5 py-0.5 rounded bg-blue-600 text-[9px] font-extrabold text-white uppercase shrink-0">
                  Admin
                </span>
              </div>
              <p className="text-[10px] font-mono text-slate-400 truncate">{activeAdminEmail}</p>
            </div>
          </div>
          <div className="flex items-center justify-between text-[10px] pt-1 border-t border-slate-800/90 tabular-nums">
            <span className="text-emerald-300 font-bold">
              {isOnline ? '● Online' : '● Offline'}
            </span>
            <span className="text-slate-400 flex items-center gap-1">
              <Clock className="w-3 h-3" />
              {formatCountdown(inactivitySec)}
            </span>
          </div>
        </div>
      </div>

      {/* Navigation Links */}
      <nav className="flex-1 overflow-y-auto p-2.5 space-y-4">
        <div className="space-y-1">
          {systemNavItems.map((item) => {
            const isActive = activeTab === 'system' && systemSubTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectSystemModule(item.id)}
                className={`w-full px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-between gap-2 transition cursor-pointer ${
                  isActive
                    ? 'bg-gradient-to-r from-blue-600 to-blue-500 text-white shadow-md shadow-blue-950/50'
                    : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <span className="shrink-0">{item.icon}</span>
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge !== undefined && (
                  <span className="px-1.5 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-extrabold tabular-nums shrink-0">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="space-y-1 pt-2 border-t border-slate-800/80">
          <p className="px-3 pb-1 text-[10px] font-extrabold uppercase tracking-wider text-indigo-400">
            AI Maintenance
          </p>
          <button
            type="button"
            onClick={() => handleSelectAdminTab('ai_repair')}
            className={`w-full px-3 py-2.5 rounded-xl text-xs font-extrabold flex items-center justify-between gap-2 transition cursor-pointer ${
              activeTab === 'ai_repair'
                ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-md shadow-indigo-950/50'
                : 'bg-indigo-500/10 border border-indigo-500/25 text-indigo-200 hover:bg-indigo-500/20 hover:text-white'
            }`}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Bot className="w-4 h-4 shrink-0 text-amber-300" />
              <span className="truncate">AI REPAIR ASSISTANT</span>
            </span>
            {repairUnreadBadge > 0 && (
              <span className="px-1.5 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-extrabold tabular-nums shrink-0">
                {repairUnreadBadge}
              </span>
            )}
          </button>
        </div>

        <div className="space-y-1 pt-2 border-t border-slate-800/80">
          <p className="px-3 pb-1 text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
            App &amp; Users
          </p>
          {managementNavItems.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectAdminTab(item.id)}
                className={`w-full px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-2.5 transition cursor-pointer ${
                  isActive
                    ? 'bg-gradient-to-r from-blue-600 to-blue-500 text-white shadow-md shadow-blue-950/50'
                    : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                }`}
              >
                <span className="shrink-0">{item.icon}</span>
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Bottom Version & Calculator Return */}
      <div className="p-3 border-t border-sky-400/15 space-y-2">
        {onBackToApp && (
          <button
            type="button"
            onClick={() => {
              playTapSound();
              onBackToApp();
            }}
            className="w-full py-2 px-3 rounded-xl bg-slate-800/90 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-200 flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Calculator</span>
          </button>
        )}
        <div className="rounded-xl p-2.5 bg-[#0A162D] border border-sky-400/15 text-center">
          <p className="text-[11px] font-extrabold text-white">App Version v{CURRENT_APP_VERSION}</p>
          <p className="text-[10px] text-slate-400 tabular-nums">Admin Owner Console</p>
        </div>
      </div>
    </div>
  );

  return (
    <div className="admin-command-theme dark min-h-[100dvh] w-full flex flex-col lg:flex-row">
      {/* Desktop Fixed-Width Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col shrink-0 border-r border-sky-400/15 sticky top-0 h-[100dvh]">
        {renderSidebarBody()}
      </aside>

      {/* Mobile Slide-over Sidebar Drawer */}
      {mobileSidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            onClick={() => setMobileSidebarOpen(false)}
          />
          <aside className="relative z-10 w-72 max-w-[85vw] h-full border-r border-sky-400/20 shadow-2xl">
            {renderSidebarBody()}
          </aside>
        </div>
      )}

      {/* Right Workspace Column */}
      <div className="flex-1 min-w-0 flex flex-col min-h-[100dvh]">
        {/* Top Command Status Bar */}
        <header className="sticky top-0 z-30 h-14 px-3 sm:px-5 bg-[#060E1F]/90 backdrop-blur-md border-b border-sky-400/15 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 sm:gap-4 min-w-0 text-xs">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="Open Admin Menu"
              className="lg:hidden w-9 h-9 rounded-xl bg-slate-800/90 border border-slate-700 text-slate-200 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <Menu className="w-4 h-4" />
            </button>

            <span className="inline-flex items-center gap-1.5 font-bold text-emerald-300 whitespace-nowrap">
              <span
                className={`w-2 h-2 rounded-full ${
                  isOnline ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              <span>{isOnline ? 'System Online' : 'Offline Mode'}</span>
            </span>

            <span className="hidden md:inline-flex items-center gap-1.5 text-slate-300 font-medium tabular-nums whitespace-nowrap">
              <Calendar className="w-3.5 h-3.5 text-sky-400" />
              <span>
                {nowClock.toLocaleDateString()} ·{' '}
                {nowClock.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>
            </span>

            <span className="hidden xl:inline-flex items-center gap-1.5 text-slate-300 font-medium whitespace-nowrap">
              <Cloud className="w-3.5 h-3.5 text-sky-400" />
              <span>{firebaseConnected ? 'Firebase Connected' : 'Firebase Checking'}</span>
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Alerts / Errors Shortcut */}
            <button
              type="button"
              onClick={() => handleSelectSystemModule('errors')}
              aria-label="View Error Reports"
              className="relative w-9 h-9 rounded-xl bg-slate-800/90 border border-slate-700 text-slate-200 hover:text-white flex items-center justify-center cursor-pointer"
            >
              <Bell className="w-4 h-4" />
              {openErrorBadge > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-rose-600 text-white text-[9px] font-extrabold flex items-center justify-center tabular-nums">
                  {openErrorBadge}
                </span>
              )}
            </button>

            {/* Language Selector */}
            {onLanguageChange && (
              <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-800/90 border border-slate-700 text-xs font-bold text-slate-200">
                <Globe className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <select
                  value={language}
                  onChange={(e) => onLanguageChange(e.target.value as Language)}
                  aria-label="Select Language"
                  className="bg-transparent text-xs font-bold text-slate-200 outline-none cursor-pointer"
                >
                  <option value="en" className="bg-slate-900">English</option>
                  <option value="ne" className="bg-slate-900">नेपाली</option>
                  <option value="hi" className="bg-slate-900">हिन्दी</option>
                  <option value="bho" className="bg-slate-900">भोजपुरी</option>
                  <option value="mai" className="bg-slate-900">मैथिली</option>
                </select>
              </div>
            )}

            <button
              type="button"
              onClick={async () => {
                playTapSound();
                await onSwitchAccount();
              }}
              className="hidden sm:inline-flex px-3 py-1.5 rounded-xl bg-slate-800/90 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-bold items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <ArrowRightLeft className="w-3.5 h-3.5" />
              <span>Switch</span>
            </button>

            <button
              type="button"
              onClick={async () => {
                playTapSound();
                await onLogout();
              }}
              className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Logout</span>
            </button>
          </div>
        </header>

        {/* Active Module Content Area */}
        <div className="flex-1 p-3 sm:p-5 max-w-[1400px] w-full mx-auto space-y-4">
          {activeTab === 'system' && (
            <SystemManagementTab
              language={language}
              showToast={showToast}
              activeSubTab={systemSubTab}
              onSelectSubTab={setSystemSubTab}
              onNavigateAdminTab={(tab) => handleSelectAdminTab(tab)}
              userSummary={userSummary}
              securityLogs={securityLogs}
              onOverviewSync={handleOverviewSync}
            />
          )}

          {/* BRANDING & QUICK FEATURES TAB */}
          {activeTab === 'branding' && (
            <div className="space-y-4">
              <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-sky-400 flex items-center gap-1.5">
                    <Palette className="w-4 h-4" />
                    <span>App Branding &amp; Logo</span>
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      setAppTitleInput('');
                      setAppSubtitleInput('');
                      setLogoUrlInput(DEFAULT_APP_LOGO);
                    }}
                    className="text-[11px] font-bold text-slate-400 hover:text-sky-400 cursor-pointer"
                  >
                    Reset Defaults
                  </button>
                </div>

                <div className="flex items-center gap-3 p-3 neu-inset-sm rounded-2xl">
                  <img
                    src={logoUrlInput || DEFAULT_APP_LOGO}
                    alt="Logo Preview"
                    className="w-12 h-12 rounded-xl object-cover border border-sky-400/25 bg-white/10 shrink-0"
                  />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <label className="block text-[10px] font-bold text-slate-400">
                      Upload Custom Logo (PNG/JPG &lt; 350KB) or Paste URL
                    </label>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleLogoFileUpload}
                      className="text-[11px] text-slate-200 w-full cursor-pointer"
                    />
                  </div>
                </div>

                <div className="space-y-2.5 text-xs">
                  <div>
                    <label className="font-bold text-slate-400 block mb-1">
                      Application Name (Leave blank for localized default)
                    </label>
                    <input
                      type="text"
                      value={appTitleInput}
                      onChange={(e) => setAppTitleInput(e.target.value)}
                      placeholder="GAULE CALCULATOR"
                      className="neu-inset w-full min-h-[42px] px-3 py-2 rounded-xl text-slate-100 outline-none"
                    />
                  </div>

                  <div>
                    <label className="font-bold text-slate-400 block mb-1">
                      Header Tagline / Subtitle
                    </label>
                    <input
                      type="text"
                      value={appSubtitleInput}
                      onChange={(e) => setAppSubtitleInput(e.target.value)}
                      placeholder="Village Daily Finance & Utility Hub"
                      className="neu-inset w-full min-h-[42px] px-3 py-2 rounded-xl text-slate-100 outline-none"
                    />
                  </div>

                  <div>
                    <label className="font-bold text-slate-400 block mb-1">
                      Logo Asset Path / Data URL
                    </label>
                    <input
                      type="text"
                      value={logoUrlInput}
                      onChange={(e) => setLogoUrlInput(e.target.value)}
                      className="neu-inset w-full min-h-[42px] px-3 py-2 rounded-xl text-[11px] font-mono text-slate-100 outline-none"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={handleSaveBranding}
                    className="neu-btn-blue w-full min-h-[44px] rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Save className="w-4 h-4" />
                    <span>Save Protected Branding</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* SECURITY SETTINGS & LOGS */}
          {activeTab === 'security' && (
            <div className="space-y-4">
              <div className="admin-glass-card rounded-2xl p-4 text-xs flex items-start gap-2.5">
                <Crown className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold text-white">Single Admin Architecture Enforced</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Signed in as <strong>{activeAdminEmail}</strong>. Client-side role modification is disabled and verified against Admin controls.
                  </p>
                </div>
              </div>

              <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-3 text-xs">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-sky-400 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4" />
                  <span>Session &amp; Lockout Policy</span>
                </h3>

                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-400 mb-1">
                      Auto-Lock (Min)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={60}
                      value={timeoutInput}
                      onChange={(e) => setTimeoutInput(Number(e.target.value) || 5)}
                      className="neu-inset w-full min-h-[40px] px-2.5 rounded-xl font-bold tabular-nums outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-400 mb-1">
                      Max Attempts
                    </label>
                    <input
                      type="number"
                      min={3}
                      max={10}
                      value={maxAttemptsInput}
                      onChange={(e) => setMaxAttemptsInput(Number(e.target.value) || 5)}
                      className="neu-inset w-full min-h-[40px] px-2.5 rounded-xl font-bold tabular-nums outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-400 mb-1">
                      Lockout (Sec)
                    </label>
                    <input
                      type="number"
                      min={30}
                      max={3600}
                      value={lockoutSecInput}
                      onChange={(e) => setLockoutSecInput(Number(e.target.value) || 300)}
                      className="neu-inset w-full min-h-[40px] px-2.5 rounded-xl font-bold tabular-nums outline-none"
                    />
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleSaveSecurityPolicy}
                  className="neu-btn-blue w-full min-h-[42px] rounded-xl font-bold cursor-pointer"
                >
                  Save Security Policy
                </button>
              </div>

              <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-sky-400 flex items-center gap-1.5">
                    <ShieldAlert className="w-4 h-4" />
                    <span>Security Logs ({filteredSecurityLogs.length})</span>
                  </h3>
                  <select
                    value={logFilter}
                    onChange={(e) => setLogFilter(e.target.value)}
                    className="neu-inset px-2.5 py-1.5 rounded-xl text-[11px] font-bold outline-none"
                  >
                    <option value="ALL">All Events</option>
                    <option value="LOGIN">Logins</option>
                    <option value="LOCKOUT">Lockouts</option>
                    <option value="AUTO_LOCK">Auto-Locks</option>
                    <option value="UNAUTHORIZED">Blocked</option>
                    <option value="CONFIG">Config Edits</option>
                  </select>
                </div>

                <div className="divide-y divide-slate-800/80 max-h-80 overflow-y-auto">
                  {filteredSecurityLogs.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-400">
                      No security events match filter.
                    </p>
                  ) : (
                    filteredSecurityLogs.map((log) => (
                      <div key={log.id} className="py-2.5 space-y-1 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-[10px] font-extrabold font-mono px-2 py-0.5 rounded-lg ${
                              log.eventType.includes('FAILED') ||
                              log.eventType.includes('LOCKOUT') ||
                              log.eventType.includes('UNAUTHORIZED')
                                ? 'bg-rose-500/20 text-rose-300'
                                : 'bg-sky-500/15 text-sky-300'
                            }`}
                          >
                            {log.eventType}
                          </span>
                          <span className="text-[10px] text-slate-400 font-mono tabular-nums">
                            {new Date(log.timestamp).toLocaleString()}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-100">{log.details}</p>
                        <p className="text-[10px] text-slate-400 font-mono">
                          {log.email} · {log.source}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {/* MAINTENANCE & BACKUP TAB */}
          {activeTab === 'backups' && (
            <div className="space-y-4">
              <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-3 text-xs">
                <h3 className="font-extrabold uppercase tracking-wider text-sky-400 flex items-center gap-1.5">
                  <Wrench className="w-4 h-4" />
                  <span>Maintenance Mode &amp; App Updates (v{CURRENT_APP_VERSION})</span>
                </h3>

                <label className="neu-card-sm p-3 rounded-xl flex items-center justify-between cursor-pointer">
                  <div>
                    <p className="font-bold">Enable Maintenance Mode</p>
                    <p className="text-[10px] text-slate-400">
                      Shows maintenance screen to normal users; verified Admin accesses this dashboard directly.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={maintModeInput}
                    onChange={(e) => setMaintModeInput(e.target.checked)}
                    className="w-5 h-5 accent-blue-600"
                  />
                </label>

                <textarea
                  rows={2}
                  value={maintMsgInput}
                  onChange={(e) => setMaintMsgInput(e.target.value)}
                  placeholder="Maintenance notice displayed to users"
                  className="neu-inset w-full p-3 rounded-xl outline-none"
                />

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-400 mb-1">
                      Minimum Supported Version
                    </label>
                    <input
                      type="text"
                      value={minVerInput}
                      onChange={(e) => setMinVerInput(e.target.value)}
                      className="neu-inset w-full min-h-[40px] px-3 rounded-xl font-mono outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-400 mb-1">
                      Latest Available Version
                    </label>
                    <input
                      type="text"
                      value={latestVerInput}
                      onChange={(e) => setLatestVerInput(e.target.value)}
                      className="neu-inset w-full min-h-[40px] px-3 rounded-xl font-mono outline-none"
                    />
                  </div>
                </div>

                <input
                  type="text"
                  value={updateNotesInput}
                  onChange={(e) => setUpdateNotesInput(e.target.value)}
                  placeholder="Release notes / changelog message"
                  className="neu-inset w-full min-h-[40px] px-3 rounded-xl outline-none"
                />

                <label className="neu-card-sm p-3 rounded-xl flex items-center justify-between cursor-pointer">
                  <span className="font-bold">Require Force Update Below Minimum Version</span>
                  <input
                    type="checkbox"
                    checked={forceUpdateInput}
                    onChange={(e) => setForceUpdateInput(e.target.checked)}
                    className="w-5 h-5 accent-blue-600"
                  />
                </label>

                <button
                  type="button"
                  onClick={handleSaveMaintenanceAndUpdates}
                  className="neu-btn-blue w-full min-h-[42px] rounded-xl font-bold cursor-pointer"
                >
                  Save Maintenance &amp; Update Policy
                </button>
              </div>

              <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-3 text-xs">
                <h3 className="font-extrabold uppercase tracking-wider text-sky-400 flex items-center gap-1.5">
                  <Database className="w-4 h-4" />
                  <span>Backup &amp; Restore Policies</span>
                </h3>

                <label className="neu-card-sm p-3 rounded-xl flex items-center justify-between cursor-pointer">
                  <span className="font-bold">Automatic Scheduled Snapshots</span>
                  <input
                    type="checkbox"
                    checked={autoBackupInput}
                    onChange={(e) => setAutoBackupInput(e.target.checked)}
                    className="w-5 h-5 accent-blue-600"
                  />
                </label>

                <div className="flex items-center justify-between p-3 neu-card-sm rounded-xl">
                  <span className="font-bold">Backup Interval (Hours)</span>
                  <input
                    type="number"
                    min={1}
                    max={168}
                    value={backupIntervalInput}
                    onChange={(e) => setBackupIntervalInput(Number(e.target.value) || 24)}
                    className="neu-inset w-20 min-h-[36px] px-2.5 rounded-lg text-center font-bold tabular-nums outline-none"
                  />
                </div>

                <label className="neu-card-sm p-3 rounded-xl flex items-center justify-between cursor-pointer">
                  <span className="font-bold">Allow User Local Export (PDF/CSV/JSON)</span>
                  <input
                    type="checkbox"
                    checked={allowUserExportInput}
                    onChange={(e) => setAllowUserExportInput(e.target.checked)}
                    className="w-5 h-5 accent-blue-600"
                  />
                </label>

                <label className="neu-card-sm p-3 rounded-xl flex items-center justify-between cursor-pointer">
                  <span className="font-bold">Allow Firebase Cloud Sync &amp; Backup</span>
                  <input
                    type="checkbox"
                    checked={allowCloudSyncInput}
                    onChange={(e) => setAllowCloudSyncInput(e.target.checked)}
                    className="w-5 h-5 accent-blue-600"
                  />
                </label>

                <button
                  type="button"
                  onClick={handleSaveBackupPolicy}
                  className="neu-btn-blue w-full min-h-[42px] rounded-xl font-bold cursor-pointer"
                >
                  Save Backup &amp; Restore Policy
                </button>
              </div>

              <div className="admin-glass-card rounded-2xl p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-bold text-white">
                    {activeYear} BS Calendar Snapshots ({backups.length})
                  </h4>
                  <button
                    type="button"
                    onClick={() => setIsBackupModalOpen(true)}
                    className="neu-btn-blue min-h-[36px] px-3 rounded-xl text-xs font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Snapshot</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    className="neu-pressable p-3 rounded-xl text-left text-xs font-bold cursor-pointer"
                  >
                    <FileText className="w-4 h-4 text-sky-400 mb-1" />
                    <span>Export CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportJson}
                    className="neu-pressable p-3 rounded-xl text-left text-xs font-bold cursor-pointer"
                  >
                    <Download className="w-4 h-4 text-sky-400 mb-1" />
                    <span>Export JSON</span>
                  </button>
                </div>

                {backups.length > 0 && (
                  <div className="divide-y divide-slate-800/80">
                    {backups.map((bkp) => (
                      <div key={bkp.id} className="py-2.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-bold truncate">{bkp.label}</p>
                          <p className="text-[10px] text-slate-400 font-mono">
                            {new Date(bkp.timestamp).toLocaleString()}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setConfirmAction({ type: 'restore', backupId: bkp.id })}
                          className="neu-btn px-3 py-1.5 rounded-xl text-xs font-bold text-amber-300 flex items-center gap-1 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Restore</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* AUDIT TRAIL TAB */}
          {activeTab === 'audit' && (
            <div className="space-y-3">
              <div className="admin-glass-card rounded-2xl p-4 flex items-center justify-between">
                <div>
                  <h3 className="text-xs font-bold text-white">Immutable Calendar Audit Log</h3>
                  <p className="text-[10px] text-slate-400 tabular-nums">
                    {auditLogs.length} verified entries
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setAuditLogs(calendarVersionManager.getAuditLogs())}
                  className="neu-btn w-9 h-9 rounded-xl flex items-center justify-center cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
              </div>

              <div className="admin-glass-card rounded-2xl divide-y divide-slate-800/80 max-h-[65vh] overflow-y-auto">
                {auditLogs.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-400">No activity logs yet.</div>
                ) : (
                  auditLogs.map((log) => (
                    <div key={log.id} className="p-3.5 space-y-1 text-xs">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="bg-sky-500/15 font-bold text-sky-300 font-mono px-2 py-0.5 rounded-lg">
                          {log.action}
                        </span>
                        <span className="text-slate-400 font-mono text-[10px]">
                          {new Date(log.timestamp).toLocaleTimeString()}
                        </span>
                      </div>
                      <p className="text-slate-200">{log.details}</p>
                      <p className="text-[10px] text-slate-400 font-mono">
                        {log.authorEmail} ({log.authorRole}) · {log.targetYear} BS
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {activeTab === 'accounts' && (
            <UserAccountsManagementTab language={language} showToast={showToast} />
          )}

          {activeTab === 'admob' && (
            <AdMobAdsManagerTab language={language} user={adminActor} showToast={showToast} />
          )}

          {activeTab === 'direct_ads' && (
            <DirectAdsManagerTab language={language} user={adminActor} showToast={showToast} />
          )}

          {activeTab === 'feedback' && (
            <FeedbackManagementTab language={language} showToast={showToast} />
          )}

          {activeTab === 'ai_repair' && (
            <AiRepairAssistantTab
              language={language}
              adminUid={adminActor.uid}
              showToast={showToast}
              onUnreadCountSync={setRepairUnreadBadge}
            />
          )}
        </div>

        {/* Clean Command Center Footer */}
        <footer className="px-4 sm:px-6 py-3 border-t border-sky-400/15 bg-[#050A17]/80 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
          <span>
            GAULE Calculator © {new Date().getFullYear()} · Admin Owner Control Center
          </span>
          <span className="flex items-center gap-3">
            <span className="text-emerald-300 font-semibold">Secure &amp; Private</span>
            <span>·</span>
            <span>Zero Private User Data Access</span>
          </span>
        </footer>
      </div>

      {/* MODALS */}
      {isBackupModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-sm admin-glass-card rounded-3xl p-5 space-y-4">
            <h3 className="text-sm font-bold text-white">Create Snapshot ({activeYear} BS)</h3>
            <input
              type="text"
              value={backupLabel}
              onChange={(e) => setBackupLabel(e.target.value)}
              placeholder="Snapshot description"
              className="neu-inset w-full min-h-[42px] px-3 rounded-xl text-xs text-white outline-none"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setIsBackupModalOpen(false)}
                className="neu-btn flex-1 min-h-[42px] rounded-xl font-bold text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleCreateBackup}
                className="neu-btn-blue flex-1 min-h-[42px] rounded-xl font-bold text-xs cursor-pointer"
              >
                Create
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        isOpen={confirmAction !== null}
        onCancel={() => setConfirmAction(null)}
        language={language}
        title={language === 'ne' ? 'ब्याकअप रिस्टोर गर्ने?' : 'Restore Snapshot Backup?'}
        message={
          language === 'ne'
            ? 'यसले हालको मितिहरू स्न्यापसटको डाटासँग प्रतिस्थापन गर्नेछ।'
            : 'This will replace current calendar edits with the selected snapshot.'
        }
        confirmLabel={language === 'ne' ? 'रिस्टोर गर्नुहोस्' : 'Restore'}
        cancelLabel={language === 'ne' ? 'रद्द गर्नुहोस्' : 'Cancel'}
        destructive={true}
        onConfirm={async () => {
          const action = confirmAction;
          setConfirmAction(null);
          if (action?.type === 'restore') {
            await executeRestoreBackup(action.backupId);
          }
        }}
      />
    </div>
  );
};
