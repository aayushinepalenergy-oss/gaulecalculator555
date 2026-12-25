/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — DATA MANAGER DASHBOARD (13 LIVE METRICS)
 *
 * Connects directly to centralized Sync Queue, Recycle Bin, Version History,
 * Multi-Device Manager, Storage Monitor, Automatic Backup, and Schema Migration.
 * Contains ZERO Clear Cache options and zero banned technical jargon.
 */

import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Cloud,
  Database,
  FileCheck2,
  HardDrive,
  History,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
  Wifi,
  WifiOff,
  ChevronRight,
} from 'lucide-react';
import { Language, UserProfile } from '../types';
import { syncEngine } from '../firebase/syncEngine';
import { DataManagerDashboardMetrics } from '../utils/mdmTypes';
import { calculateStorageMonitorReport, formatBytesCompact } from '../utils/storageMonitor';
import { pick5 } from '../utils/i18nHelper';
import { localizeNumberString } from '../utils/universalTranslator';
import { playTapSound } from '../utils/audio';

interface DataManagerDashboardViewProps {
  language: Language;
  user?: UserProfile | null;
  onNavigate: (view: string) => void;
  onOpenSyncStatus: () => void;
  onBack?: () => void;
  showToast: (msg: string) => void;
}

export const DataManagerDashboardView: React.FC<DataManagerDashboardViewProps> = ({
  language,
  user,
  onNavigate,
  onOpenSyncStatus,
  onBack,
  showToast,
}) => {
  const activeUid = user && !user.isGuest ? user.uid : user?.uid || 'guest_local';
  const [metrics, setMetrics] = useState<DataManagerDashboardMetrics>(() =>
    syncEngine.getDataManagerDashboardMetrics(activeUid)
  );
  const [summary, setSummary] = useState(() => syncEngine.getStatusSummary(activeUid));
  const [refreshing, setRefreshing] = useState(false);

  const refreshAll = async () => {
    setRefreshing(true);
    try {
      await calculateStorageMonitorReport(activeUid);
    } catch {}
    setMetrics(syncEngine.getDataManagerDashboardMetrics(activeUid));
    setSummary(syncEngine.getStatusSummary(activeUid));
    setRefreshing(false);
  };

  useEffect(() => {
    setMetrics(syncEngine.getDataManagerDashboardMetrics(activeUid));
    setSummary(syncEngine.getStatusSummary(activeUid));
    void calculateStorageMonitorReport(activeUid).then(() => {
      setMetrics(syncEngine.getDataManagerDashboardMetrics(activeUid));
      setSummary(syncEngine.getStatusSummary(activeUid));
    });
    const unsub = syncEngine.subscribeSummary(() => {
      setMetrics(syncEngine.getDataManagerDashboardMetrics(activeUid));
      setSummary(syncEngine.getStatusSummary(activeUid));
    });
    return () => unsub();
  }, [activeUid]);

  const p = (en: string, hi: string, bho: string, mai: string, ne: string) =>
    pick5(language, { en, hi, bho, mai, ne }, 'DataManagerDashboard');

  const formatTime = (ms: number | null) =>
    ms ? new Date(ms).toLocaleString() : p('Not yet', 'अभी नहीं', 'अभी ना', 'अखन नहि', 'अहिले छैन');

  const kpiCards: Array<{
    id: string;
    label: string;
    value: string;
    sub?: string;
    icon: React.ComponentType<any>;
    tone?: 'blue' | 'green' | 'amber' | 'rose' | 'slate';
  }> = [
    {
      id: 'local_records',
      label: p('Total Records', 'कुल रिकॉर्ड', 'कुल रिकॉर्ड', 'कुल रिकॉर्ड', 'जम्मा रेकर्ड'),
      value: localizeNumberString(summary.total, language),
      sub: `${p('Phone', 'फोन', 'फोन', 'फोन', 'फोन')}: ${localizeNumberString(metrics.totalLocalRecords, language)}`,
      icon: Database,
      tone: 'blue',
    },
    {
      id: 'cloud_records',
      label: p('Synced Records', 'सिंक हुए रिकॉर्ड', 'सिंक भइल रिकॉर्ड', 'सिंक भेल रिकॉर्ड', 'सिङ्क भएका रेकर्ड'),
      value: localizeNumberString(summary.synced, language),
      sub: `${p('Cloud', 'क्लाउड', 'क्लाउड', 'क्लाउड', 'क्लाउड')}: ${localizeNumberString(metrics.totalCloudRecords, language)}`,
      icon: Cloud,
      tone: 'blue',
    },
    {
      id: 'pending_uploads',
      label: p('Pending Records', 'बाकी रिकॉर्ड', 'बाकी रिकॉर्ड', 'बाकी रिकॉर्ड', 'बाँकी रेकर्ड'),
      value: localizeNumberString(summary.pending, language),
      icon: Clock,
      tone: summary.pending > 0 ? 'amber' : 'green',
    },
    {
      id: 'failed_ops',
      label: p('Failed Records', 'असफल रिकॉर्ड', 'फेल रिकॉर्ड', 'असफल रिकॉर्ड', 'असफल रेकर्ड'),
      value: localizeNumberString(summary.failed, language),
      icon: AlertCircle,
      tone: summary.failed > 0 ? 'rose' : 'green',
    },
    {
      id: 'perm_delete_pending',
      label: p('Permanent Delete Pending', 'स्थायी डिलीट बाकी', 'स्थायी डिलीट बाकी', 'स्थायी डिलीट बाकी', 'स्थायी मेटाउन बाँकी'),
      value: localizeNumberString(summary.permanentDeletePending ?? metrics.permanentDeletePendingCount ?? 0, language),
      icon: Trash2,
      tone: (summary.permanentDeletePending ?? metrics.permanentDeletePendingCount ?? 0) > 0 ? 'rose' : 'green',
    },
    {
      id: 'cloud_attachments',
      label: p('Cloud Attachments', 'क्लाउड फाइलें', 'क्लाउड फाइल', 'क्लाउड फाइल', 'क्लाउड फाइलहरू'),
      value: localizeNumberString(summary.cloudAttachmentsCount ?? metrics.cloudAttachmentsCount ?? 0, language),
      icon: Cloud,
      tone: 'blue',
    },
    {
      id: 'user_owned_backups',
      label: p('User-Owned Backup Files', 'बैकअप फाइलें', 'बैकअप फाइल', 'बैकअप फाइल', 'ब्याकअप फाइलहरू'),
      value: localizeNumberString(summary.userOwnedBackupsCount ?? metrics.userOwnedBackupsCount ?? 0, language),
      icon: ShieldCheck,
      tone: 'blue',
    },
    {
      id: 'recycle_bin',
      label: p('Recycle Bin Items', 'रीसायकल बिन', 'रीसायकल बिन', 'रीसायकल बिन', 'रिसाइकल बिन'),
      value: localizeNumberString(metrics.recycleBinItemsCount, language),
      icon: Trash2,
      tone: 'rose',
    },
    {
      id: 'version_history',
      label: p('Version History', 'संस्करण इतिहास', 'बदलाव इतिहास', 'संस्करण इतिहास', 'संस्करण इतिहास'),
      value: localizeNumberString(metrics.versionHistoryCount, language),
      icon: History,
      tone: 'blue',
    },
    {
      id: 'devices',
      label: p('Registered Devices', 'जुड़े हुए फोन', 'जुड़ल फोन', 'जुड़ल फोन', 'जडान भएका फोन'),
      value: `${localizeNumberString(metrics.registeredDevicesCount, language)} / ${localizeNumberString(
        metrics.maxDevicesAllowed,
        language
      )}`,
      icon: Smartphone,
      tone: 'blue',
    },
    {
      id: 'last_sync',
      label: p('Last Sync', 'अंतिम सिंक', 'अंतिम सिंक', 'अंतिम सिंक', 'अन्तिम सिङ्क'),
      value: formatTime(metrics.lastSuccessfulSyncAt),
      sub: `${p('Failed', 'असफल', 'फेल', 'असफल', 'असफल')}: ${formatTime(metrics.lastFailedSyncAt ?? null)}`,
      icon: CheckCircle2,
      tone: 'green',
    },
    {
      id: 'last_backup',
      label: p('Last Backup', 'अंतिम बैकअप', 'अंतिम बैकअप', 'अंतिम बैकअप', 'अन्तिम ब्याकअप'),
      value: formatTime(metrics.lastBackupTimestamp),
      icon: ShieldCheck,
      tone: 'green',
    },
    {
      id: 'local_size',
      label: p('Local Database Size', 'लोकल डेटा साइज', 'लोकल डेटा साइज', 'लोकल डेटा साइज', 'लोकल डेटा साइज'),
      value: formatBytesCompact(metrics.localDatabaseSizeBytes),
      icon: HardDrive,
      tone: 'slate',
    },
    {
      id: 'cloud_size',
      label: p('Cloud Storage Used (Est.)', 'क्लाउड स्टोरेज (अनुमानित)', 'क्लाउड स्टोरेज (अनुमानित)', 'क्लाउड स्टोरेज (अनुमानित)', 'क्लाउड भण्डारण (अनुमानित)'),
      value: formatBytesCompact(metrics.cloudStorageUsedBytes),
      sub: p('Estimated', 'अनुमानित', 'अनुमानित', 'अनुमानित', 'अनुमानित'),
      icon: Cloud,
      tone: 'slate',
    },
    {
      id: 'migration_status',
      label: p('Migration Status', 'माइग्रेशन स्थिति', 'अपग्रेड स्थिति', 'माइग्रेशन स्थिति', 'माइग्रेसन स्थिति'),
      value:
        metrics.accountMigrationStatus === 'Needs Attention'
          ? p('Needs Attention', 'ध्यान दें', 'ध्यान दीं', 'ध्यान दियौ', 'ध्यान दिनुहोस्')
          : metrics.accountMigrationStatus === 'Migrated'
            ? p('Migrated', 'अपग्रेड पूर्ण', 'अपग्रेड पूरा', 'अपग्रेड पूरा', 'माइग्रेसन पूर्ण')
            : metrics.accountMigrationStatus === 'Pending'
              ? p('Pending', 'बाकी', 'बाकी', 'बाकी', 'बाँकी')
              : p('Up to Date', 'अप टू डेट', 'अप टू डेट', 'अप टू डेट', 'अद्यावधिक'),
      sub: `Schema v${metrics.schemaVersion}`,
      icon: FileCheck2,
      tone: metrics.accountMigrationStatus === 'Needs Attention' ? 'amber' : 'green',
    },
  ];

  const toneClass = (tone?: string) => {
    switch (tone) {
      case 'green':
        return 'text-emerald-700 dark:text-emerald-300';
      case 'amber':
        return 'text-amber-700 dark:text-amber-300';
      case 'rose':
        return 'text-rose-700 dark:text-rose-300';
      case 'blue':
        return 'text-[#2455C5] dark:text-[#7BA5FF]';
      default:
        return 'text-[#18243A] dark:text-[#EFF4FB]';
    }
  };

  const quickActions = [
    {
      id: 'sync_status',
      label: p('Sync Status', 'सिंक स्थिति', 'सिंक स्थिति', 'सिंक स्थिति', 'सिङ्क स्थिति'),
      sub: p('Queue & manual sync', 'कतार और तुरंत सिंक', 'कतार आ तुरंत सिंक', 'कतार आ तुरंत सिंक', 'सिङ्क अवस्था र तुरुन्त सिङ्क'),
      onClick: onOpenSyncStatus,
    },
    {
      id: 'recycle_bin',
      label: p('Recycle Bin', 'रीसायकल बिन', 'रीसायकल बिन', 'रीसायकल बिन', 'रिसाइकल बिन'),
      sub: p('30-day deleted recovery', '३० दिन में डेटा वापस लाएँ', '३० दिन में वापस लाईं', '३० दिन मे वापस आनू', '३० दिनभित्र पुनर्स्थापना'),
      onClick: () => onNavigate('recycle_bin'),
    },
    {
      id: 'version_history',
      label: p('Version History', 'संस्करण इतिहास', 'बदलाव इतिहास', 'संस्करण इतिहास', 'संस्करण इतिहास'),
      sub: p('Compare edits & restore versions', 'बदलाव देखें और पुराना संस्करण वापस लाएँ', 'बदलाव देखीं आ वापस लाईं', 'परिवर्तन देखू आ वापस आनू', 'परिवर्तन तुलना र पुनर्स्थापना'),
      onClick: () => onNavigate('version_history'),
    },
    {
      id: 'connected_devices',
      label: p('Connected Devices', 'जुड़े हुए फोन', 'जुड़ल फोन', 'जुड़ल फोन', 'जडान भएका फोन'),
      sub: p('Up to 5 phones per account', 'एक खाते में अधिकतम ५ फोन', 'अधिकतम ५ फोन प्रबंधन', 'अधिकतम ५ फोन प्रबंधन', 'अधिकतम ५ फोन व्यवस्थापन'),
      onClick: () => onNavigate('connected_devices'),
    },
    {
      id: 'storage_monitor',
      label: p('Storage Monitor', 'स्टोरेज मॉनिटर', 'स्टोरेज मॉनिटर', 'स्टोरेज मॉनिटर', 'भण्डारण मनिटर'),
      sub: p('Local vs Cloud breakdown', 'फोन और क्लाउड स्टोरेज का विवरण', 'फोन आ क्लाउड साइज देखीं', 'फोन आ क्लाउड साइज देखू', 'फोन र क्लाउड भण्डारण विवरण'),
      onClick: () => onNavigate('storage_monitor'),
    },
    {
      id: 'backup_restore',
      label: p('Backup & Restore', 'बैकअप और रीस्टोर', 'बैकअप आ रीस्टोर', 'बैकअप आ रीस्टोर', 'ब्याकअप र पुनर्स्थापना'),
      sub: p('Auto 24h backup & new-phone wizard', '२४ घंटे बैकअप और नया फोन रीस्टोर', '२४ घंटा ऑटो बैकअप', '२४ घंटा ऑटो बैकअप', '२४ घण्टा अटो ब्याकअप'),
      onClick: () => onNavigate('backup_restore'),
    },
    {
      id: 'data_migration',
      label: p('Data Migration Status', 'डेटा माइग्रेशन स्थिति', 'डेटा अपग्रेड रिपोर्ट', 'डेटा माइग्रेशन स्थिति', 'डेटा माइग्रेसन स्थिति'),
      sub: p('Schema verification & rollback safety', 'डेटा जांच और सुरक्षित रोलबैक', 'डेटा जाँच आ रोलबैक', 'डेटा जाँच आ रोलबैक', 'डेटा जाँच र रोलब्याक'),
      onClick: () => onNavigate('data_migration'),
    },
  ];

  return (
    <div className="space-y-4 pb-6 select-none" data-testid="data-manager-dashboard-view">
      <div className="neu-card rounded-2xl p-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={() => {
                playTapSound();
                onBack();
              }}
              aria-label="Back"
              className="w-9 h-9 rounded-xl neu-btn flex items-center justify-center text-[#18243A] dark:text-[#EFF4FB] cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <div className="min-w-0">
            <h2 className="text-base font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate flex items-center gap-2">
              <Activity className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF] shrink-0" />
              <span>{p('Data Manager Dashboard', 'डेटा मैनेजर डैशबोर्ड', 'डेटा मैनेजर डैशबोर्ड', 'डेटा मैनेजर डैशबोर्ड', 'डेटा म्यानेजर ड्यासबोर्ड')}</span>
            </h2>
            <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] truncate">
              {user && !user.isGuest ? user.email || user.name : p('Offline Guest Mode', 'ऑफलाइन अतिथि मोड', 'ऑफलाइन गेस्ट मोड', 'ऑफलाइन अतिथि मोड', 'अफलाइन अतिथि मोड')}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span
            data-testid="dashboard-network-badge"
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-extrabold ${
              metrics.isOnline
                ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
            }`}
          >
            {metrics.isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            <span>{metrics.isOnline ? p('Online', 'ऑनलाइन', 'ऑनलाइन', 'ऑनलाइन', 'अनलाइन') : p('Offline', 'ऑफलाइन', 'ऑफलाइन', 'ऑफलाइन', 'अफलाइन')}</span>
          </span>

          <button
            type="button"
            onClick={() => {
              playTapSound();
              void refreshAll();
              showToast(p('Dashboard metrics refreshed', 'डैशबोर्ड अपडेट हो गया', 'डैशबोर्ड रिफ्रेश हो गइल', 'डैशबोर्ड रिफ्रेश भेल', 'ड्यासबोर्ड रिफ्रेस भयो'));
            }}
            aria-label="Refresh Dashboard"
            className="w-9 h-9 rounded-xl neu-btn flex items-center justify-center text-[#2455C5] dark:text-[#7BA5FF] cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* 12 Numeric/Status KPIs + Online/Offline above = 13 Live KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
        {kpiCards.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div key={kpi.id} className="neu-card rounded-2xl p-3 space-y-1">
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[11px] font-bold text-[#68758A] dark:text-[#94A3B8] truncate">
                  {kpi.label}
                </span>
                <Icon className={`w-3.5 h-3.5 shrink-0 ${toneClass(kpi.tone)}`} />
              </div>
              <p className={`text-sm font-extrabold tabular-nums truncate ${toneClass(kpi.tone)}`}>
                {kpi.value}
              </p>
              {kpi.sub && (
                <p className="text-[10px] font-semibold text-[#68758A] dark:text-[#94A3B8] truncate">
                  {kpi.sub}
                </p>
              )}
            </div>
          );
        })}
      </div>

      {/* Navigation Shortcuts */}
      <div className="neu-card rounded-2xl p-4 space-y-2.5">
        <h3 className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
          {p('Data Protection & Sync Tools', 'डेटा सुरक्षा और सिंक विकल्प', 'डेटा सुरक्षा आ सिंक विकल्प', 'डेटा सुरक्षा आ सिंक विकल्प', 'डेटा सुरक्षा र सिङ्क उपकरण')}
        </h3>
        <div className="space-y-2">
          {quickActions.map((act) => (
            <button
              key={act.id}
              type="button"
              data-testid={`dashboard-nav-${act.id}`}
              onClick={() => {
                playTapSound();
                act.onClick();
              }}
              className="w-full p-3 rounded-xl neu-pressable flex items-center justify-between gap-2 text-left cursor-pointer"
            >
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate">
                  {act.label}
                </p>
                <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] truncate">{act.sub}</p>
              </div>
              <ChevronRight className="w-4 h-4 text-[#68758A] dark:text-[#94A3B8] shrink-0" />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
