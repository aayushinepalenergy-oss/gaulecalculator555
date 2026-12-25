/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Single Super Admin Control Center
 * Strictly ONE Super Admin role exists in the entire system.
 * Zero secondary Admin, Manager, or Moderator role creation.
 *
 * Modules:
 * 1. Calendar & Rates: BS 2083/2084/2085 Editor + Gold/Silver Market Rates
 * 2. Branding & Features: App Name, Subtitle, Logo + Calculator/Category Toggles
 * 3. Security & Logs: Auto-Lock Timeout, Brute-Force Lockout, Keystore & Biometrics, Live Security Logs
 * 4. Backups & Maintenance: Maintenance Mode, App Update Notice, Backup Policy, Calendar Snapshots
 */

import React, { useState, useEffect } from 'react';
import {
  ShieldCheck,
  Calendar,
  History,
  Database,
  Download,
  Upload,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Save,
  Trash2,
  Edit3,
  X,
  Plus,
  FileText,
  Lock,
  RefreshCw,
  LogOut,
  Crown,
  Palette,
  Sliders,
  Wrench,
  Clock,
  Coins,
  ShieldAlert,
  Users,
  ArrowRightLeft,
  Megaphone,
  Briefcase,
  Activity,
  MessageSquare,
} from 'lucide-react';
import { collection } from 'firebase/firestore';
import { db } from '../firebase/config';
import {
  Language,
  UserProfile,
  CalendarYearDataset,
  CalendarDayEntry,
  CalendarAuditLog,
  CalendarBackupSnapshot,
  ProtectedAppConfig,
  SecurityLogEntry,
  ToolCategory,
} from '../types';
import { adminRoleManager, SUPER_ADMIN_EMAIL } from '../utils/adminRoleManager';
import { superAdminAuth } from '../utils/superAdminAuth';
import {
  appConfigManager,
  DEFAULT_APP_LOGO,
  CURRENT_APP_VERSION,
} from '../utils/appConfigManager';
import { securityLogManager } from '../utils/securityLogManager';
import { calendarVersionManager, SUPPORTED_CALENDAR_YEARS } from '../utils/calendarVersionManager';
import { goldSilverRateManager } from '../utils/goldSilverRateManager';
import { ALL_CALCULATORS, getToolName } from '../data/calculatorList';
import { playSuccessSound, playTapSound } from '../utils/audio';
import { downloadTextFile } from '../utils/androidBridge';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { UserAccountsManagementTab } from '../components/admin/UserAccountsManagementTab';
import { AdMobAdsManagerTab } from '../components/admin/AdMobAdsManagerTab';
import { DirectAdsManagerTab } from '../components/admin/DirectAdsManagerTab';
import { SystemManagementTab } from '../components/admin/SystemManagementTab';
import { FeedbackManagementTab } from '../components/admin/FeedbackManagementTab';

// Preserved non-private governance collection accessor
export const getAccountGovernanceCollection = () => collection(db, 'account_governance');

interface AdminPanelViewProps {
  language: Language;
  user: UserProfile | null;
  onLogout: () => void | Promise<void>;
  onSwitchAccount: () => void | Promise<void>;
  onBackToApp?: () => void;
  showToast: (msg: string) => void;
}

type AdminTab = 'system' | 'feedback' | 'calendar' | 'branding' | 'admob' | 'direct_ads' | 'security' | 'backups' | 'accounts' | 'audit';

export const AdminPanelView: React.FC<AdminPanelViewProps> = ({
  language,
  user,
  onLogout,
  onSwitchAccount,
  onBackToApp,
  showToast,
}) => {
  const [activeTab, setActiveTab] = useState<AdminTab>('branding');
  const [isAuthorized, setIsAuthorized] = useState<boolean>(() =>
    superAdminAuth.isSessionValid()
  );
  const [inactivitySec, setInactivitySec] = useState<number>(() =>
    superAdminAuth.getRemainingInactivitySeconds()
  );

  // Calendar State
  const [activeYear, setActiveYear] = useState<number>(calendarVersionManager.getActiveYear());
  const [activeMonth, setActiveMonth] = useState<number>(1);
  const [dataset, setDataset] = useState<CalendarYearDataset | null>(null);
  const [loadingCal, setLoadingCal] = useState<boolean>(true);
  const [editingDay, setEditingDay] = useState<CalendarDayEntry | null>(null);
  const [isPublishModalOpen, setIsPublishModalOpen] = useState<boolean>(false);
  const [isSwitchYearModalOpen, setIsSwitchYearModalOpen] = useState<boolean>(false);
  const [targetSwitchYear, setTargetSwitchYear] = useState<number>(2084);
  const [isBackupModalOpen, setIsBackupModalOpen] = useState<boolean>(false);
  const [backupLabel, setBackupLabel] = useState<string>('');
  const [isImportModalOpen, setIsImportModalOpen] = useState<boolean>(false);
  const [importJsonText, setImportJsonText] = useState<string>('');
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

  // Gold & Silver Market Rate Inputs
  const currentRates = goldSilverRateManager.getRates();
  const [goldRateInput, setGoldRateInput] = useState(String(currentRates.gold_rate_per_tola));
  const [silverRateInput, setSilverRateInput] = useState(String(currentRates.silver_rate_per_tola));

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
    const unsubRates = goldSilverRateManager.subscribe((rates) => {
      setGoldRateInput(String(rates.gold_rate_per_tola));
      setSilverRateInput(String(rates.silver_rate_per_tola));
    });
    const unsubLogs = securityLogManager.subscribe((logs) => {
      setSecurityLogs(logs);
    });
    void securityLogManager.refreshFromCloud();

    const timer = setInterval(() => {
      const valid = superAdminAuth.isSessionValid();
      setIsAuthorized(valid);
      setInactivitySec(superAdminAuth.getRemainingInactivitySeconds());
    }, 1000);

    return () => {
      unsubRole();
      unsubCfg();
      unsubRates();
      unsubLogs();
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!isAuthorized) return;
    loadCalendarData();
  }, [activeYear, isAuthorized]);

  const loadCalendarData = async () => {
    setLoadingCal(true);
    try {
      const ds = await calendarVersionManager.getYearDataset(activeYear);
      setDataset(ds);
      setAuditLogs(calendarVersionManager.getAuditLogs());
      setBackups(calendarVersionManager.getBackups(activeYear));
    } catch (e: any) {
      showToast(e?.message || 'Error loading calendar dataset');
    } finally {
      setLoadingCal(false);
    }
  };

  // Strict Security Gate: If session expired, locked, or unauthorized, block immediately
  if (!isAuthorized) {
    return (
      <div className="min-h-[70vh] flex flex-col items-center justify-center p-6 text-center">
        <div className="neu-card rounded-3xl p-7 max-w-xs w-full flex flex-col items-center">
          <div className="w-14 h-14 rounded-2xl neu-inset-sm flex items-center justify-center text-[#B91C1C] dark:text-[#F87171] mb-4">
            <Lock className="w-7 h-7" />
          </div>
          <h2 className="text-lg font-bold text-[#18243A] dark:text-[#EFF4FB]">
            Admin Session Locked
          </h2>
          <p className="text-xs text-[#68758A] dark:text-[#94A3B8] mt-2 leading-relaxed">
            Access is restricted to the verified Admin account ({SUPER_ADMIN_EMAIL}).
          </p>
          <div className="flex items-center gap-2 mt-6">
            {onBackToApp && (
              <button
                type="button"
                onClick={onBackToApp}
                className="neu-btn min-h-[44px] px-4 rounded-xl font-semibold text-xs cursor-pointer"
              >
                Back to Home
              </button>
            )}
            <button
              type="button"
              onClick={() => void onLogout()}
              className="neu-btn-blue min-h-[44px] px-5 rounded-xl font-semibold text-xs cursor-pointer"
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

  const handleToggleCategoryFlag = async (cat: ToolCategory) => {
    if (cat === 'all') return;
    playTapSound();
    const curr = config.features.disabledCategories;
    const next = curr.includes(cat) ? curr.filter((c) => c !== cat) : [...curr, cat];
    const res = await appConfigManager.updateFeatureAvailability({ disabledCategories: next });
    if (res.success) {
      showToast(
        next.includes(cat)
          ? `Disabled "${cat}" category`
          : `Enabled "${cat}" category`
      );
    } else {
      showToast(res.error || 'Failed to sync category change');
    }
  };

  const handleToggleToolFlag = async (toolId: string) => {
    playTapSound();
    const curr = config.features.disabledToolIds;
    const next = curr.includes(toolId) ? curr.filter((id) => id !== toolId) : [...curr, toolId];
    const res = await appConfigManager.updateFeatureAvailability({ disabledToolIds: next });
    if (res.success) {
      showToast(next.includes(toolId) ? `Disabled ${toolId}` : `Enabled ${toolId}`);
    } else {
      showToast(res.error || 'Failed to sync tool toggle');
    }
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

  const handleSaveMarketRates = async () => {
    playTapSound();
    const res = await goldSilverRateManager.updateRates(
      {
        gold_rate_per_tola: Number(goldRateInput),
        silver_rate_per_tola: Number(silverRateInput),
        rate_type: 'official',
      },
      adminActor
    );
    if (res.success) {
      playSuccessSound();
      await securityLogManager.recordEvent(
        'CONFIG_UPDATED',
        `Updated Gold/Silver rates: Gold=${goldRateInput}, Silver=${silverRateInput}`,
        activeAdminEmail
      );
      showToast('Market rates updated!');
    } else {
      showToast(res.error || 'Rate update failed');
    }
  };

  const handleConfirmYearSwitch = async () => {
    playTapSound();
    try {
      await calendarVersionManager.switchYear(targetSwitchYear, adminActor);
      setActiveYear(targetSwitchYear);
      setIsSwitchYearModalOpen(false);
      playSuccessSound();
      showToast(`Switched to ${targetSwitchYear} BS (Previous years preserved)`);
    } catch (e: any) {
      showToast(e.message);
    }
  };

  const handleSaveDayEdit = async () => {
    if (!editingDay || !dataset) return;
    playTapSound();
    try {
      const updatedDs = await calendarVersionManager.updateDayEntry(
        editingDay.year,
        editingDay.month,
        editingDay.gate,
        {
          festivals: editingDay.festivals,
          isHoliday: editingDay.isHoliday,
          holidayReason: editingDay.holidayReason,
          tithi: editingDay.tithi,
        },
        adminActor
      );
      setDataset(updatedDs);
      setEditingDay(null);
      setAuditLogs(calendarVersionManager.getAuditLogs());
      await securityLogManager.recordEvent(
        'CALENDAR_UPDATED',
        `Updated ${editingDay.year}/${editingDay.month}/${editingDay.gate}`,
        activeAdminEmail
      );
      playSuccessSound();
      showToast('Calendar day updated');
    } catch (e: any) {
      showToast(e.message);
    }
  };

  const handleRemoveData = async (gate: number, clearType: 'festivals' | 'holiday' | 'all_extras') => {
    if (!dataset) return;
    playTapSound();
    try {
      const updatedDs = await calendarVersionManager.removeDayData(
        activeYear,
        activeMonth,
        gate,
        clearType,
        adminActor
      );
      setDataset(updatedDs);
      setAuditLogs(calendarVersionManager.getAuditLogs());
      showToast('Calendar entry cleared');
    } catch (e: any) {
      showToast(e.message);
    }
  };

  const handlePublishCalendar = async () => {
    if (!dataset) return;
    playTapSound();
    try {
      const res = await calendarVersionManager.publishDataset(dataset, adminActor);
      if (res.success) {
        setIsPublishModalOpen(false);
        playSuccessSound();
        showToast(`${activeYear} BS Calendar validated & published!`);
        loadCalendarData();
      } else {
        showToast(res.error || 'Validation failed');
      }
    } catch (e: any) {
      showToast(e.message);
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

  const handleImportJson = () => {
    if (!importJsonText.trim()) return;
    playTapSound();
    const res = calendarVersionManager.importJson(importJsonText, adminActor);
    if (res.success && res.dataset) {
      setDataset(res.dataset);
      setActiveYear(res.dataset.year_bs);
      setIsImportModalOpen(false);
      setImportJsonText('');
      playSuccessSound();
      showToast('Calendar JSON imported!');
    } else {
      showToast(res.error || 'Import failed');
    }
  };

  const currentMonthData = dataset?.months.find((m) => m.month === activeMonth);
  const keyTools = ALL_CALCULATORS.filter((c) =>
    [
      'doodh',
      'byaj',
      'gold-silver',
      'price-weight',
      'emi',
      'vat',
      'discount',
      'profit-loss',
      'nepali-patro',
      'calculator',
    ].includes(c.id)
  );
  const categoriesList: ToolCategory[] = ['milk', 'shop', 'finance', 'construction', 'dates', 'utilities'];
  const filteredSecurityLogs =
    logFilter === 'ALL'
      ? securityLogs
      : securityLogs.filter((l) => l.eventType.includes(logFilter));

  return (
    <div className="space-y-4 pb-24">
      {/* Top Admin Identity & Security Ribbon */}
      <div className="neu-blue-panel p-4 rounded-2xl space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
              <Crown className="w-5 h-5 text-amber-300" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-lg bg-white/20 text-white">
                  ADMIN DASHBOARD
                </span>
                <span className="text-[10px] text-[#86EFAC] font-bold flex items-center gap-1 tabular-nums">
                  <Clock className="w-3 h-3" />
                  Auto-lock {formatCountdown(inactivitySec)}
                </span>
              </div>
              <h1 className="text-sm font-extrabold text-white mt-0.5 truncate">
                Gaule Admin Panel
              </h1>
              <p className="text-[11px] text-[#DCE6FA] font-mono truncate">{activeAdminEmail}</p>
            </div>
          </div>
        </div>

        <div className="pt-2.5 border-t border-white/15 flex items-center justify-between gap-2 flex-wrap">
          <span className="text-[10px] text-white/85 font-mono truncate">
            Role: admin • Verified Google Custom Claim
          </span>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {onBackToApp && (
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  onBackToApp();
                }}
                className="px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
              >
                <span>← Calculator</span>
              </button>
            )}

            <button
              type="button"
              onClick={async () => {
                playTapSound();
                await onSwitchAccount();
              }}
              className="px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
            >
              <ArrowRightLeft className="w-3.5 h-3.5" />
              <span>Switch Account</span>
            </button>

            <button
              type="button"
              onClick={async () => {
                playTapSound();
                await onLogout();
              }}
              className="px-3 py-1.5 rounded-xl bg-red-500/85 hover:bg-red-600 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Logout</span>
            </button>
          </div>
        </div>
      </div>

      {/* Control Center Navigation Tabs */}
      <div className="neu-inset flex rounded-2xl p-1.5 gap-1 overflow-x-auto scrollbar-none">
        {(
          [
            { id: 'system', icon: Activity, label: 'SYSTEM MANAGEMENT' },
            { id: 'feedback', icon: MessageSquare, label: 'User Feedback & Complaints' },
            { id: 'branding', icon: Palette, label: 'Branding & Features' },
            { id: 'admob', icon: Megaphone, label: 'AdMob Ads Manager' },
            { id: 'direct_ads', icon: Briefcase, label: 'Direct Ads Manager' },
            { id: 'security', icon: ShieldCheck, label: 'Security & Logs' },
            { id: 'backups', icon: Wrench, label: 'Maintenance & Backup' },
            { id: 'calendar', icon: Calendar, label: 'Calendar & Rates' },
            { id: 'accounts', icon: Users, label: 'Accounts & Analytics' },
            { id: 'audit', icon: History, label: 'Audit Trail' },
          ] as Array<{ id: AdminTab; icon: any; label: string }>
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                playTapSound();
                setActiveTab(tab.id);
              }}
              className={`min-h-[40px] py-1.5 px-3 rounded-xl font-bold text-xs flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                active
                  ? 'neu-btn-blue text-white'
                  : 'text-[#68758A] dark:text-[#94A3B8] hover:text-[#18243A] dark:hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: APP BRANDING & FEATURE AVAILABILITY */}
      {activeTab === 'branding' && (
        <div className="space-y-4">
          {/* App Branding Card */}
          <div className="neu-card rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#2455C5] dark:text-[#7BA5FF] flex items-center gap-1.5">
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
                className="text-[11px] font-bold text-[#68758A] hover:text-[#2455C5] cursor-pointer"
              >
                Reset Defaults
              </button>
            </div>

            <div className="flex items-center gap-3 p-3 neu-inset-sm rounded-2xl">
              <img
                src={logoUrlInput || DEFAULT_APP_LOGO}
                alt="Logo Preview"
                className="w-12 h-12 rounded-xl object-cover border border-white/40 bg-white/50 shrink-0"
              />
              <div className="min-w-0 flex-1 space-y-1.5">
                <label className="block text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8]">
                  Upload Custom Logo (PNG/JPG &lt; 350KB) or Paste URL
                </label>
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleLogoFileUpload}
                  className="text-[11px] text-[#18243A] dark:text-[#EFF4FB] w-full cursor-pointer"
                />
              </div>
            </div>

            <div className="space-y-2.5 text-xs">
              <div>
                <label className="font-bold text-[#68758A] dark:text-[#94A3B8] block mb-1">
                  Application Name (Leave blank for localized default)
                </label>
                <input
                  type="text"
                  value={appTitleInput}
                  onChange={(e) => setAppTitleInput(e.target.value)}
                  placeholder="GAULE CALCULATOR"
                  className="neu-inset w-full min-h-[42px] px-3 py-2 rounded-xl text-[#18243A] dark:text-[#EFF4FB] outline-none"
                />
              </div>

              <div>
                <label className="font-bold text-[#68758A] dark:text-[#94A3B8] block mb-1">
                  Header Tagline / Subtitle
                </label>
                <input
                  type="text"
                  value={appSubtitleInput}
                  onChange={(e) => setAppSubtitleInput(e.target.value)}
                  placeholder="Village Daily Finance & Utility Hub"
                  className="neu-inset w-full min-h-[42px] px-3 py-2 rounded-xl text-[#18243A] dark:text-[#EFF4FB] outline-none"
                />
              </div>

              <div>
                <label className="font-bold text-[#68758A] dark:text-[#94A3B8] block mb-1">
                  Logo Asset Path / Data URL
                </label>
                <input
                  type="text"
                  value={logoUrlInput}
                  onChange={(e) => setLogoUrlInput(e.target.value)}
                  className="neu-inset w-full min-h-[42px] px-3 py-2 rounded-xl text-[11px] font-mono text-[#18243A] dark:text-[#EFF4FB] outline-none"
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

          {/* Feature Availability Toggles */}
          <div className="neu-card rounded-2xl p-4 space-y-3">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#2455C5] dark:text-[#7BA5FF] flex items-center gap-1.5">
              <Sliders className="w-4 h-4" />
              <span>Feature &amp; Module Availability</span>
            </h3>
            <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8]">
              Disabling a module hides it from user navigation without deleting any existing saved records.
            </p>

            {/* Suites */}
            <div className="grid grid-cols-1 gap-2.5 text-xs">
              <button
                type="button"
                onClick={async () => {
                  playTapSound();
                  await appConfigManager.updateFeatureAvailability({
                    disableHamroPasal: !config.features.disableHamroPasal,
                  });
                }}
                className={`p-3 rounded-xl font-bold text-left cursor-pointer ${
                  config.features.disableHamroPasal
                    ? 'neu-inset text-red-700 dark:text-red-400'
                    : 'neu-btn text-[#18243A] dark:text-[#EFF4FB]'
                }`}
              >
                <p>Hamro Pasal</p>
                <p className="text-[10px] opacity-80">
                  {config.features.disableHamroPasal ? 'Disabled' : 'Enabled'}
                </p>
              </button>
            </div>

            {/* Categories */}
            <div className="space-y-1.5">
              <p className="text-[11px] font-bold text-[#68758A] dark:text-[#94A3B8]">
                Calculator Categories
              </p>
              <div className="flex flex-wrap gap-2">
                {categoriesList.map((cat) => {
                  const disabled = config.features.disabledCategories.includes(cat);
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => handleToggleCategoryFlag(cat)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold capitalize cursor-pointer ${
                        disabled
                          ? 'neu-inset text-red-700 dark:text-red-400 line-through'
                          : 'neu-btn text-[#2455C5] dark:text-[#7BA5FF]'
                      }`}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Key Individual Calculators */}
            <div className="space-y-1.5">
              <p className="text-[11px] font-bold text-[#68758A] dark:text-[#94A3B8]">
                Individual Calculators
              </p>
              <div className="grid grid-cols-2 gap-2">
                {keyTools.map((tool) => {
                  const disabled = config.features.disabledToolIds.includes(tool.id);
                  return (
                    <button
                      key={tool.id}
                      type="button"
                      onClick={() => handleToggleToolFlag(tool.id)}
                      className={`p-2.5 rounded-xl text-left text-xs font-bold flex items-center justify-between gap-2 cursor-pointer ${
                        disabled
                          ? 'neu-inset text-red-700 dark:text-red-400'
                          : 'neu-btn text-[#18243A] dark:text-[#EFF4FB]'
                      }`}
                    >
                      <span className="truncate">{getToolName(tool, language)}</span>
                      <span className="text-[10px] shrink-0">{disabled ? 'OFF' : 'ON'}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: SECURITY SETTINGS, KEYSTORE, BIOMETRICS & LOGS */}
      {activeTab === 'security' && (
        <div className="space-y-4">
          {/* Single Role Enforcement Notice */}
          <div className="neu-inset rounded-2xl p-3.5 text-xs flex items-start gap-2.5">
            <Crown className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold text-[#18243A] dark:text-[#EFF4FB]">
                Single Admin Architecture Enforced
              </p>
              <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] mt-0.5">
                Signed in as <strong>{activeAdminEmail}</strong>. Client-side role modification is disabled and verified against Admin controls.
              </p>
            </div>
          </div>

          {/* Security Policy Settings */}
          <div className="neu-card rounded-2xl p-4 space-y-3 text-xs">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#2455C5] dark:text-[#7BA5FF] flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4" />
              <span>Session &amp; Lockout Policy</span>
            </h3>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[10px] font-bold text-[#68758A] mb-1">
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
                <label className="block text-[10px] font-bold text-[#68758A] mb-1">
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
                <label className="block text-[10px] font-bold text-[#68758A] mb-1">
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

          {/* Verified Google & Custom Claims Security Summary */}
          <div className="neu-card rounded-2xl p-4 space-y-2.5 text-xs">
            <h3 className="font-extrabold uppercase tracking-wider text-[#2455C5] dark:text-[#7BA5FF] flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4" />
              <span>Google Verified Admin &amp; Privacy Isolation</span>
            </h3>
            <div className="neu-inset rounded-xl p-3 space-y-1.5 text-[11px]">
              <p>
                <strong>Authorized Account:</strong>{' '}
                <span className="font-mono">{SUPER_ADMIN_EMAIL}</span>
              </p>
              <p>
                <strong>Role:</strong>{' '}
                <span className="font-mono">admin</span> (Single verified Google account + Firebase custom claim)
              </p>
              <p>
                <strong>Private User Data Isolation:</strong> Enforced — zero access to user Khata, Dairy, Byaj, transactions, photos, notes, or personal backups.
              </p>
            </div>
          </div>

          {/* Security Logs Viewer */}
          <div className="neu-card rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#2455C5] dark:text-[#7BA5FF] flex items-center gap-1.5">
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

            <div className="divide-y divide-[#C5CFDD]/40 dark:divide-white/10 max-h-72 overflow-y-auto">
              {filteredSecurityLogs.length === 0 ? (
                <p className="py-6 text-center text-xs text-[#68758A]">No security events match filter.</p>
              ) : (
                filteredSecurityLogs.map((log) => (
                  <div key={log.id} className="py-2.5 space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-[10px] font-extrabold font-mono px-2 py-0.5 rounded-lg ${
                          log.eventType.includes('FAILED') ||
                          log.eventType.includes('LOCKOUT') ||
                          log.eventType.includes('UNAUTHORIZED')
                            ? 'bg-red-500/15 text-red-700 dark:text-red-300'
                            : 'neu-inset-sm text-[#2455C5] dark:text-[#7BA5FF]'
                        }`}
                      >
                        {log.eventType}
                      </span>
                      <span className="text-[10px] text-[#68758A] font-mono tabular-nums">
                        {new Date(log.timestamp).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#18243A] dark:text-[#EFF4FB]">{log.details}</p>
                    <p className="text-[10px] text-[#68758A] font-mono">
                      {log.email} • {log.source}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: MAINTENANCE MODE, APP UPDATES & BACKUP POLICY */}
      {activeTab === 'backups' && (
        <div className="space-y-4">
          {/* Maintenance Mode & App Updates */}
          <div className="neu-card rounded-2xl p-4 space-y-3 text-xs">
            <h3 className="font-extrabold uppercase tracking-wider text-[#2455C5] dark:text-[#7BA5FF] flex items-center gap-1.5">
              <Wrench className="w-4 h-4" />
              <span>Maintenance Mode &amp; App Updates (v{CURRENT_APP_VERSION})</span>
            </h3>

            <label className="neu-card-sm p-3 rounded-xl flex items-center justify-between cursor-pointer">
              <div>
                <p className="font-bold">Enable Maintenance Mode</p>
                <p className="text-[10px] text-[#68758A]">
                  Shows maintenance screen to normal users; verified Admin accesses this dashboard directly.
                </p>
              </div>
              <input
                type="checkbox"
                checked={maintModeInput}
                onChange={(e) => setMaintModeInput(e.target.checked)}
                className="w-5 h-5 accent-[#2455C5]"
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
                <label className="block text-[10px] font-bold text-[#68758A] mb-1">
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
                <label className="block text-[10px] font-bold text-[#68758A] mb-1">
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
                className="w-5 h-5 accent-[#2455C5]"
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

          {/* Global Backup & Restore Policy */}
          <div className="neu-card rounded-2xl p-4 space-y-3 text-xs">
            <h3 className="font-extrabold uppercase tracking-wider text-[#2455C5] dark:text-[#7BA5FF] flex items-center gap-1.5">
              <Database className="w-4 h-4" />
              <span>Backup &amp; Restore Policies</span>
            </h3>

            <label className="neu-card-sm p-3 rounded-xl flex items-center justify-between cursor-pointer">
              <span className="font-bold">Automatic Scheduled Snapshots</span>
              <input
                type="checkbox"
                checked={autoBackupInput}
                onChange={(e) => setAutoBackupInput(e.target.checked)}
                className="w-5 h-5 accent-[#2455C5]"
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
                className="w-5 h-5 accent-[#2455C5]"
              />
            </label>

            <label className="neu-card-sm p-3 rounded-xl flex items-center justify-between cursor-pointer">
              <span className="font-bold">Allow Firebase Cloud Sync &amp; Backup</span>
              <input
                type="checkbox"
                checked={allowCloudSyncInput}
                onChange={(e) => setAllowCloudSyncInput(e.target.checked)}
                className="w-5 h-5 accent-[#2455C5]"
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

          {/* Calendar Snapshots & Export */}
          <div className="neu-card rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB]">
                  {activeYear} BS Calendar Snapshots ({backups.length})
                </h4>
              </div>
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
                <FileText className="w-4 h-4 text-[#2455C5] mb-1" />
                <span>Export CSV</span>
              </button>
              <button
                type="button"
                onClick={handleExportJson}
                className="neu-pressable p-3 rounded-xl text-left text-xs font-bold cursor-pointer"
              >
                <Download className="w-4 h-4 text-[#2455C5] mb-1" />
                <span>Export JSON</span>
              </button>
            </div>

            {backups.length > 0 && (
              <div className="divide-y divide-[#C5CFDD]/40 dark:divide-white/10">
                {backups.map((bkp) => (
                  <div key={bkp.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-bold truncate">{bkp.label}</p>
                      <p className="text-[10px] text-[#68758A] font-mono">
                        {new Date(bkp.timestamp).toLocaleString()}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setConfirmAction({ type: 'restore', backupId: bkp.id })}
                      className="neu-btn px-3 py-1.5 rounded-xl text-xs font-bold text-amber-700 dark:text-amber-300 flex items-center gap-1 cursor-pointer"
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

      {/* TAB 4: BS CALENDAR & GOLD/SILVER RATES */}
      {activeTab === 'calendar' && (
        <div className="space-y-3.5">
          {/* Official Gold & Silver Rates Card */}
          <div className="neu-card rounded-2xl p-4 space-y-3 text-xs">
            <h3 className="font-extrabold uppercase tracking-wider text-[#2455C5] dark:text-[#7BA5FF] flex items-center gap-1.5">
              <Coins className="w-4 h-4" />
              <span>Gold &amp; Silver Market Rates (NPR / Tola)</span>
            </h3>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[10px] font-bold text-[#68758A] mb-1">
                  24K Gold (per Tola)
                </label>
                <input
                  type="number"
                  value={goldRateInput}
                  onChange={(e) => setGoldRateInput(e.target.value)}
                  className="neu-inset w-full min-h-[40px] px-3 rounded-xl font-bold tabular-nums outline-none"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-[#68758A] mb-1">
                  Fine Silver (per Tola)
                </label>
                <input
                  type="number"
                  value={silverRateInput}
                  onChange={(e) => setSilverRateInput(e.target.value)}
                  className="neu-inset w-full min-h-[40px] px-3 rounded-xl font-bold tabular-nums outline-none"
                />
              </div>
            </div>
            <button
              type="button"
              onClick={handleSaveMarketRates}
              className="neu-btn-blue w-full min-h-[40px] rounded-xl font-bold cursor-pointer"
            >
              Publish Official Rates
            </button>
          </div>

          {/* Year Switch & Toolbar */}
          <div className="neu-card p-3 rounded-2xl flex items-center justify-between gap-2 flex-wrap">
            <div className="flex neu-inset p-1 rounded-xl gap-1">
              {SUPPORTED_CALENDAR_YEARS.map((y) => (
                <button
                  key={y}
                  type="button"
                  onClick={() => {
                    if (y !== activeYear) {
                      setTargetSwitchYear(y);
                      setIsSwitchYearModalOpen(true);
                    }
                  }}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold tabular-nums cursor-pointer ${
                    y === activeYear ? 'neu-btn-blue text-white' : 'text-[#68758A]'
                  }`}
                >
                  {y} BS
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setIsPublishModalOpen(true)}
                className="neu-btn-blue min-h-[38px] px-3 rounded-xl text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Publish</span>
              </button>
              <button
                type="button"
                onClick={() => setIsImportModalOpen(true)}
                className="neu-btn w-9 h-9 rounded-xl flex items-center justify-center cursor-pointer"
                title="Import JSON"
              >
                <Upload className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Month Tabs */}
          <div className="neu-inset flex p-1.5 rounded-2xl gap-1 overflow-x-auto text-xs scrollbar-none">
            {dataset?.months.map((m) => (
              <button
                key={m.month}
                type="button"
                onClick={() => {
                  playTapSound();
                  setActiveMonth(m.month);
                }}
                className={`px-3 py-1.5 rounded-xl font-semibold whitespace-nowrap cursor-pointer ${
                  activeMonth === m.month ? 'neu-btn-blue text-white' : 'text-[#68758A]'
                }`}
              >
                {m.month}. {m.month_name_ne}
              </button>
            ))}
          </div>

          {/* Day Entries */}
          <div className="neu-card rounded-2xl divide-y divide-[#C5CFDD]/40 dark:divide-white/10 overflow-hidden">
            {loadingCal ? (
              <div className="p-8 text-center text-xs text-[#68758A]">Loading calendar...</div>
            ) : (
              currentMonthData?.data.map((day) => (
                <div
                  key={day.gate}
                  className={`p-3 flex items-start justify-between gap-2.5 ${
                    day.isHoliday ? 'bg-red-500/5' : ''
                  }`}
                >
                  <div className="flex items-center gap-2.5 shrink-0">
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center font-bold text-sm tabular-nums ${
                        day.isHoliday
                          ? 'bg-[#B91C1C] text-white'
                          : 'neu-inset-sm text-[#18243A] dark:text-[#EFF4FB]'
                      }`}
                    >
                      {day.gate}
                    </div>
                    <div>
                      <p className="text-xs font-bold">{day.baar}</p>
                      <p className="text-[10px] text-[#68758A] font-mono">{day.englishDate}</p>
                    </div>
                  </div>

                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-semibold truncate">
                      {day.festivals || <span className="italic text-[#68758A]">No festival</span>}
                    </p>
                    <p className="text-[10px] text-[#68758A] font-mono">
                      {day.tithi || 'Tithi'}
                      {day.isHoliday ? ` · ${day.holidayReason || 'Holiday'}` : ''}
                    </p>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => setEditingDay({ ...day })}
                      className="neu-btn w-8 h-8 rounded-xl flex items-center justify-center text-[#2455C5] cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    {(day.festivals || day.isHoliday) && (
                      <button
                        type="button"
                        onClick={() => handleRemoveData(day.gate, 'all_extras')}
                        className="neu-btn w-8 h-8 rounded-xl flex items-center justify-center text-red-700 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 5: CALENDAR AUDIT TRAIL */}
      {activeTab === 'audit' && (
        <div className="space-y-3">
          <div className="neu-card rounded-2xl p-3.5 flex items-center justify-between">
            <div>
              <h3 className="text-xs font-bold">Immutable Calendar Audit Log</h3>
              <p className="text-[10px] text-[#68758A] tabular-nums">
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

          <div className="neu-card rounded-2xl divide-y divide-[#C5CFDD]/40 max-h-[60vh] overflow-y-auto">
            {auditLogs.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#68758A]">No activity logs yet.</div>
            ) : (
              auditLogs.map((log) => (
                <div key={log.id} className="p-3 space-y-1 text-xs">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="neu-inset-sm font-bold text-[#2455C5] font-mono px-2 py-0.5 rounded-lg">
                      {log.action}
                    </span>
                    <span className="text-[#68758A] font-mono text-[10px]">
                      {new Date(log.timestamp).toLocaleTimeString()}
                    </span>
                  </div>
                  <p>{log.details}</p>
                  <p className="text-[10px] text-[#68758A] font-mono">
                    {log.authorEmail} ({log.authorRole}) • {log.targetYear} BS
                  </p>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 5: COMPLETE USER ACCOUNTS MANAGEMENT */}
      {activeTab === 'accounts' && (
        <UserAccountsManagementTab language={language} showToast={showToast} />
      )}

      {/* TAB 6: DYNAMIC ADMOB ADS MANAGEMENT SYSTEM */}
      {activeTab === 'admob' && (
        <AdMobAdsManagerTab language={language} user={adminActor} showToast={showToast} />
      )}

      {/* TAB 7: DIRECT ADVERTISEMENT MANAGEMENT SYSTEM (SEPARATE FROM ADMOB) */}
      {activeTab === 'direct_ads' && (
        <DirectAdsManagerTab language={language} user={adminActor} showToast={showToast} />
      )}

      {/* TAB 8: SUPER ADMIN SYSTEM MANAGEMENT (9 ENTERPRISE MODULES) */}
      {activeTab === 'system' && (
        <SystemManagementTab language={language} showToast={showToast} />
      )}

      {/* TAB 9: USER FEEDBACK & COMPLAINTS MANAGEMENT */}
      {activeTab === 'feedback' && (
        <FeedbackManagementTab language={language} showToast={showToast} />
      )}

      {/* MODALS */}
      {editingDay && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/60 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#EAF0F8] dark:bg-[#151E2E] neu-card rounded-3xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">
                Edit {editingDay.year}/{editingDay.month}/{editingDay.gate}
              </h3>
              <button
                type="button"
                onClick={() => setEditingDay(null)}
                className="neu-btn w-8 h-8 rounded-xl flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <input
                type="text"
                value={editingDay.festivals || ''}
                onChange={(e) => setEditingDay({ ...editingDay, festivals: e.target.value })}
                placeholder="Festivals & Events"
                className="neu-inset w-full min-h-[42px] px-3 rounded-xl outline-none"
              />
              <input
                type="text"
                value={editingDay.tithi || ''}
                onChange={(e) => setEditingDay({ ...editingDay, tithi: e.target.value })}
                placeholder="Tithi"
                className="neu-inset w-full min-h-[42px] px-3 rounded-xl outline-none"
              />
              <label className="neu-card-sm p-3 rounded-xl flex items-center justify-between cursor-pointer">
                <span className="font-bold">Public Holiday</span>
                <input
                  type="checkbox"
                  checked={!!editingDay.isHoliday}
                  onChange={(e) => setEditingDay({ ...editingDay, isHoliday: e.target.checked })}
                  className="w-5 h-5 accent-[#2455C5]"
                />
              </label>
              {editingDay.isHoliday && (
                <input
                  type="text"
                  value={editingDay.holidayReason || ''}
                  onChange={(e) => setEditingDay({ ...editingDay, holidayReason: e.target.value })}
                  placeholder="Holiday Reason"
                  className="neu-inset w-full min-h-[42px] px-3 rounded-xl outline-none"
                />
              )}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setEditingDay(null)}
                className="neu-btn flex-1 min-h-[42px] rounded-xl font-bold text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveDayEdit}
                className="neu-btn-blue flex-1 min-h-[42px] rounded-xl font-bold text-xs cursor-pointer"
              >
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}

      {isSwitchYearModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/60 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#EAF0F8] dark:bg-[#151E2E] neu-card rounded-3xl p-5 space-y-4 text-center">
            <AlertTriangle className="w-8 h-8 text-amber-600 mx-auto" />
            <h3 className="text-sm font-bold">Switch to {targetSwitchYear} BS?</h3>
            <p className="text-xs text-[#68758A]">
              Previous year datasets stay preserved safely.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setIsSwitchYearModalOpen(false)}
                className="neu-btn flex-1 min-h-[42px] rounded-xl font-bold text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmYearSwitch}
                className="neu-btn-blue flex-1 min-h-[42px] rounded-xl font-bold text-xs cursor-pointer"
              >
                Switch Year
              </button>
            </div>
          </div>
        </div>
      )}

      {isPublishModalOpen && dataset && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/60 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#EAF0F8] dark:bg-[#151E2E] neu-card rounded-3xl p-5 space-y-4 text-center">
            <CheckCircle2 className="w-8 h-8 text-[#2455C5] mx-auto" />
            <h3 className="text-sm font-bold">Publish {activeYear} BS Calendar?</h3>
            <p className="text-xs text-[#68758A]">
              Publishes 12 months ({dataset.total_days_count} days) with an automatic backup snapshot.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setIsPublishModalOpen(false)}
                className="neu-btn flex-1 min-h-[42px] rounded-xl font-bold text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handlePublishCalendar}
                className="neu-btn-blue flex-1 min-h-[42px] rounded-xl font-bold text-xs cursor-pointer"
              >
                Publish
              </button>
            </div>
          </div>
        </div>
      )}

      {isBackupModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/60 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#EAF0F8] dark:bg-[#151E2E] neu-card rounded-3xl p-5 space-y-4">
            <h3 className="text-sm font-bold">Create Snapshot ({activeYear} BS)</h3>
            <input
              type="text"
              value={backupLabel}
              onChange={(e) => setBackupLabel(e.target.value)}
              placeholder="Snapshot description"
              className="neu-inset w-full min-h-[42px] px-3 rounded-xl text-xs outline-none"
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

      {isImportModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/60 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#EAF0F8] dark:bg-[#151E2E] neu-card rounded-3xl p-5 space-y-4">
            <h3 className="text-sm font-bold">Import Calendar JSON</h3>
            <textarea
              rows={5}
              value={importJsonText}
              onChange={(e) => setImportJsonText(e.target.value)}
              placeholder='{"year_bs": 2084, "months": [...]}'
              className="neu-inset w-full p-3 rounded-xl text-xs font-mono outline-none"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setIsImportModalOpen(false)}
                className="neu-btn flex-1 min-h-[42px] rounded-xl font-bold text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleImportJson}
                className="neu-btn-blue flex-1 min-h-[42px] rounded-xl font-bold text-xs cursor-pointer"
              >
                Import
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
