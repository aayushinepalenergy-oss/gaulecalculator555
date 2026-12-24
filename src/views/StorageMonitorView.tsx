/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — STORAGE MONITOR VIEW (PART 2)
 *
 * Strictly separates Local Storage vs Cloud Storage metrics, shows module-wise
 * breakdown & recent trends, explicitly labels estimated Cloud Database size,
 * displays last calculated timestamp, and contains ZERO Clear Cache functionality.
 */

import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Cloud,
  Database,
  FileArchive,
  HardDrive,
  History,
  Paperclip,
  RefreshCw,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { Language, UserProfile } from '../types';
import { StorageMonitorReport } from '../utils/mdmTypes';
import {
  calculateStorageMonitorReport,
  formatBytesCompact,
  getCachedStorageReport,
  runSafeStorageCleanup,
} from '../utils/storageMonitor';
import { pick5 } from '../utils/i18nHelper';
import { localizeNumberString } from '../utils/universalTranslator';
import { playTapSound } from '../utils/audio';

interface StorageMonitorViewProps {
  language: Language;
  user?: UserProfile | null;
  onBack?: () => void;
  showToast?: (msg: string) => void;
}

export const StorageMonitorView: React.FC<StorageMonitorViewProps> = ({
  language,
  user,
  onBack,
  showToast,
}) => {
  const activeUid = user && !user.isGuest ? user.uid : user?.uid || 'guest_local';
  const [report, setReport] = useState<StorageMonitorReport | null>(() =>
    getCachedStorageReport(activeUid)
  );
  const [calculating, setCalculating] = useState(false);
  const [cleaning, setCleaning] = useState(false);

  const p = (en: string, hi: string, bho: string, mai: string, ne: string) =>
    pick5(language, { en, hi, bho, mai, ne }, 'StorageMonitorView');

  const recalculate = async () => {
    setCalculating(true);
    try {
      const next = await calculateStorageMonitorReport(activeUid);
      setReport(next);
    } finally {
      setCalculating(false);
    }
  };

  useEffect(() => {
    void recalculate();
  }, [activeUid]);

  const maxModuleBytes = Math.max(
    1,
    ...(report?.modules.map((m) => m.localBytes + m.estimatedCloudBytes) || [1])
  );

  return (
    <div className="space-y-4 pb-6 select-none" data-testid="storage-monitor-view">
      {/* Header */}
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
            <h2 className="text-base font-extrabold text-[#18243A] dark:text-[#EFF4FB] flex items-center gap-2 truncate">
              <HardDrive className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF] shrink-0" />
              <span>{p('Storage Monitor', 'स्टोरेज मॉनिटर', 'स्टोरेज मॉनिटर', 'स्टोरेज मॉनिटर', 'भण्डारण मनिटर')}</span>
            </h2>
            <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] truncate">
              {p(
                'Last calculated:',
                'अंतिम गणना:',
                'अंतिम जाँच:',
                'अंतिम गणना:',
                'अन्तिम गणना:'
              )}{' '}
              {report ? new Date(report.calculatedAt).toLocaleString() : '—'}
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={calculating}
          onClick={() => {
            playTapSound();
            void recalculate();
          }}
          className="px-3 py-2 rounded-xl neu-btn text-xs font-extrabold text-[#2455C5] dark:text-[#7BA5FF] flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${calculating ? 'animate-spin' : ''}`} />
          <span>{p('Recalculate', 'पुनः जांचें', 'फेर से नापीं', 'पुनः जाँचू', 'पुनः गणना')}</span>
        </button>
      </div>

      {report && (
        <>
          {/* Section 1: Local Storage (Strictly Separated) */}
          <div className="neu-card rounded-2xl p-4 space-y-3" data-testid="storage-local-section">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF]" />
                <h3 className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                  {p('Local Storage (This Phone)', 'लोकल स्टोरेज (यह फोन)', 'फोन स्टोरेज', 'फोन स्टोरेज', 'लोकल भण्डारण (यो फोन)')}
                </h3>
              </div>
              <span className="text-xs font-extrabold text-[#2455C5] dark:text-[#7BA5FF] tabular-nums">
                {formatBytesCompact(report.local.totalBytes)}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              <div className="p-2.5 rounded-xl neu-inset-sm">
                <span className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8] block">
                  {p('Local Database', 'लोकल डेटाबेस', 'लोकल डेटाबेस', 'लोकल डेटाबेस', 'लोकल डेटाबेस')}
                </span>
                <span className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] tabular-nums">
                  {formatBytesCompact(report.local.databaseBytes)}
                </span>
              </div>

              <div className="p-2.5 rounded-xl neu-inset-sm">
                <span className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8] block">
                  {p('Local Records', 'लोकल रिकॉर्ड', 'लोकल रिकॉर्ड', 'लोकल रिकॉर्ड', 'लोकल रेकर्ड')}
                </span>
                <span className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] tabular-nums">
                  {localizeNumberString(report.local.recordCount, language)}
                </span>
              </div>

              <div className="p-2.5 rounded-xl neu-inset-sm">
                <span className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8] flex items-center gap-1">
                  <Paperclip className="w-3 h-3" />
                  <span>{p('Attachments', 'अटैचमेंट', 'अटैचमेंट', 'अटैचमेंट', 'संलग्न फाइल')}</span>
                </span>
                <span className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] tabular-nums">
                  {localizeNumberString(report.local.attachmentCount, language)} ({formatBytesCompact(report.local.attachmentsBytes)})
                </span>
              </div>

              <div className="p-2.5 rounded-xl neu-inset-sm">
                <span className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8] flex items-center gap-1">
                  <Trash2 className="w-3 h-3" />
                  <span>{p('Recycle Bin', 'रीसायकल बिन', 'रीसायकल बिन', 'रीसायकल बिन', 'रिसाइकल बिन')}</span>
                </span>
                <span className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] tabular-nums">
                  {localizeNumberString(report.local.recycleBinCount, language)} ({formatBytesCompact(report.local.recycleBinBytes)})
                </span>
              </div>

              <div className="p-2.5 rounded-xl neu-inset-sm">
                <span className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8] flex items-center gap-1">
                  <History className="w-3 h-3" />
                  <span>{p('Version History', 'संस्करण इतिहास', 'बदलाव इतिहास', 'संस्करण इतिहास', 'संस्करण इतिहास')}</span>
                </span>
                <span className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] tabular-nums">
                  {localizeNumberString(report.local.versionHistoryCount, language)} ({formatBytesCompact(report.local.versionHistoryBytes)})
                </span>
              </div>

              <div className="p-2.5 rounded-xl neu-inset-sm">
                <span className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8] block">
                  {p('Pending Sync / Deletes', 'बाकी सिंक / डिलीट', 'बाकी सिंक', 'बाकी सिंक', 'बाँकी सिङ्क')}
                </span>
                <span className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] tabular-nums">
                  {localizeNumberString(report.local.pendingSyncCount, language)} /{' '}
                  {localizeNumberString(report.local.pendingPermanentDeleteCount, language)}
                </span>
              </div>
            </div>

            {typeof report.local.quotaBytes === 'number' && typeof report.local.usageBytes === 'number' && (
              <div className="p-2.5 rounded-xl neu-inset-sm text-[11px] flex items-center justify-between">
                <span className="font-semibold text-[#68758A] dark:text-[#94A3B8]">
                  {p('Browser App Storage Capacity:', 'ऐप स्टोरेज क्षमता:', 'ऐप क्षमता:', 'ऐप क्षमता:', 'एप भण्डारण क्षमता:')}
                </span>
                <span className="font-extrabold text-[#18243A] dark:text-[#EFF4FB] tabular-nums">
                  {formatBytesCompact(report.local.usageBytes)} / {formatBytesCompact(report.local.quotaBytes)}
                </span>
              </div>
            )}
          </div>

          {/* Section 2: Cloud Storage (Strictly Separated & Estimated Database Size Clearly Marked) */}
          <div className="neu-card rounded-2xl p-4 space-y-3" data-testid="storage-cloud-section">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <Cloud className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF]" />
                <h3 className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                  {p('Cloud Storage (Google Account)', 'क्लाउड स्टोरेज (Google Account)', 'क्लाउड स्टोरेज', 'क्लाउड स्टोरेज', 'क्लाउड भण्डारण')}
                </h3>
              </div>
              <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-lg bg-[#EFF4FF] dark:bg-[#162B52] text-[#2455C5] dark:text-[#93C5FD]">
                {p('Database Size: Estimated', 'डेटाबेस साइज: अनुमानित', 'डेटाबेस साइज: अनुमानित', 'डेटाबेस साइज: अनुमानित', 'डेटाबेस साइज: अनुमानित')}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="p-2.5 rounded-xl neu-inset-sm">
                <span className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8] block">
                  {p('Cloud Database (Est.)', 'क्लाउड डेटाबेस (अनुमानित)', 'क्लाउड डेटाबेस (अनुमानित)', 'क्लाउड डेटाबेस (अनुमानित)', 'क्लाउड डेटाबेस (अनुमानित)')}
                </span>
                <span className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] tabular-nums">
                  {formatBytesCompact(report.cloud.estimatedDatabaseBytes)}
                </span>
              </div>

              <div className="p-2.5 rounded-xl neu-inset-sm">
                <span className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8] block">
                  {p('Cloud Records', 'क्लाउड रिकॉर्ड', 'क्लाउड रिकॉर्ड', 'क्लाउड रिकॉर्ड', 'क्लाउड रेकर्ड')}
                </span>
                <span className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] tabular-nums">
                  {localizeNumberString(report.cloud.recordCount, language)}
                </span>
              </div>

              <div className="p-2.5 rounded-xl neu-inset-sm">
                <span className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8] block">
                  {p('Cloud Files', 'क्लाउड फाइलें', 'क्लाउड फाइल', 'क्लाउड फाइल', 'क्लाउड फाइल')}
                </span>
                <span className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] tabular-nums">
                  {localizeNumberString(report.cloud.storageFileCount, language)} ({formatBytesCompact(report.cloud.storageFilesBytes)})
                </span>
              </div>

              <div className="p-2.5 rounded-xl neu-inset-sm">
                <span className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8] flex items-center gap-1">
                  <FileArchive className="w-3 h-3" />
                  <span>{p('Backups Used', 'बैकअप स्टोरेज', 'बैकअप साइज', 'बैकअप साइज', 'ब्याकअप साइज')}</span>
                </span>
                <span className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] tabular-nums">
                  {localizeNumberString(report.cloud.backupCount, language)} ({formatBytesCompact(report.cloud.backupBytes)})
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px]">
              <div className="p-2 rounded-xl neu-inset-sm">
                <span className="text-[#68758A] dark:text-[#94A3B8] font-bold block">
                  {p('Active Attachments', 'सक्रिय फाइलें', 'सक्रिय फाइल', 'सक्रिय फाइल', 'सक्रिय फाइल')}
                </span>
                <span className="font-extrabold text-[#18243A] dark:text-[#EFF4FB] tabular-nums">
                  {localizeNumberString(report.cloud.attachmentsCount ?? report.cloud.storageFileCount, language)} ({formatBytesCompact(report.cloud.attachmentsBytes ?? report.cloud.storageFilesBytes)})
                </span>
              </div>
              <div className="p-2 rounded-xl neu-inset-sm">
                <span className="text-[#68758A] dark:text-[#94A3B8] font-bold block">
                  {p('Temp / Incomplete', 'अस्थायी / अधूरी', 'टेम्प / अधूरा', 'अस्थायी / अधूर', 'अस्थायी / अपूर्ण')}
                </span>
                <span className="font-extrabold text-amber-700 dark:text-amber-300 tabular-nums">
                  {localizeNumberString((report.cloud.tempFilesCount || 0) + (report.cloud.failedUploadsCount || 0), language)} ({formatBytesCompact(report.cloud.tempFilesBytes || 0)})
                </span>
              </div>
              <div className="p-2 rounded-xl neu-inset-sm">
                <span className="text-[#68758A] dark:text-[#94A3B8] font-bold block">
                  {p('Orphaned Files', 'अनावश्यक फाइलें', 'बेकार फाइल', 'अनावश्यक फाइल', 'बेकार फाइल')}
                </span>
                <span className="font-extrabold text-rose-700 dark:text-rose-300 tabular-nums">
                  {localizeNumberString(report.cloud.orphanedFilesCount || 0, language)} ({formatBytesCompact(report.cloud.orphanedFilesBytes || 0)})
                </span>
              </div>
              <div className="p-2 rounded-xl neu-inset-sm">
                <span className="text-[#68758A] dark:text-[#94A3B8] font-bold block">
                  {p('Duplicate Files', 'डुप्लिकेट फाइलें', 'डुप्लिकेट फाइल', 'डुप्लिकेट फाइल', 'डुप्लिकेट फाइल')}
                </span>
                <span className="font-extrabold text-[#18243A] dark:text-[#EFF4FB] tabular-nums">
                  {localizeNumberString(report.cloud.duplicateFilesCount || 0, language)} ({formatBytesCompact(report.cloud.duplicateFilesBytes || 0)})
                </span>
              </div>
            </div>

            {user && !user.isGuest && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8]">
                  {report.cloud.lastCleanupAt ? (
                    <span>
                      {p('Last cleanup:', 'अंतिम सफाई:', 'अंतिम सफाई:', 'अंतिम सफाई:', 'अन्तिम सफाइ:')}{' '}
                      {new Date(report.cloud.lastCleanupAt).toLocaleString()} •{' '}
                      {p('Freed', 'बचाया गया', 'खाली भइल', 'बचत भेल', 'खाली भएको')}:{' '}
                      {formatBytesCompact(report.cloud.lastCleanupReclaimedBytes || 0)}
                    </span>
                  ) : (
                    <span>
                      {p(
                        'Safe Cleanup removes only verified orphaned, temp, duplicate, and incomplete uploads.',
                        'सुरक्षित सफाई केवल अनावश्यक, अस्थायी और अधूरी फाइलें हटाती है; सक्रिय रिकॉर्ड सुरक्षित रहते हैं।',
                        'सुरक्षित सफाई से केवल बेकार आ अधूरा फाइल हटेला।',
                        'सुरक्षित सफाइ सँ केवल अनावश्यक आ अधूर फाइल हटैत अछि।',
                        'सुरक्षित सफाइले केवल अनावश्यक र अपूर्ण फाइल मात्र हटाउँछ।'
                      )}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  data-testid="run-safe-storage-cleanup-btn"
                  disabled={cleaning || report.isOffline}
                  onClick={async () => {
                    playTapSound();
                    setCleaning(true);
                    try {
                      const res = await runSafeStorageCleanup(activeUid, { pruneObsoleteBackups: false });
                      const next = await calculateStorageMonitorReport(activeUid);
                      setReport(next);
                      showToast?.(
                        `${p('Cleanup complete:', 'सफाई पूर्ण:', 'सफाई पूरा:', 'सफाइ पूरा:', 'सफाइ पूरा:')} ${res.deletedCount} (${formatBytesCompact(res.reclaimedBytes)})`
                      );
                    } finally {
                      setCleaning(false);
                    }
                  }}
                  className="px-3 py-1.5 rounded-xl neu-btn-blue text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
                >
                  {cleaning
                    ? p('Cleaning...', 'साफ हो रहा है...', 'साफ होत बा...', 'साफ भ रहल अछि...', 'सफा हुँदै...')
                    : p('Run Safe Cleanup', 'सुरक्षित सफाई चलाएँ', 'सुरक्षित सफाई करीं', 'सुरक्षित सफाइ करू', 'सुरक्षित सफाइ चलाउनुहोस्')}
                </button>
              </div>
            )}

            <p className="text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8]">
              {report.cloud.usageSourceNote || 'Available Cloud usage info'}
            </p>
          </div>

          {/* Section 3: Module-Wise Breakdown */}
          <div className="neu-card rounded-2xl p-4 space-y-3" data-testid="storage-module-breakdown">
            <h3 className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] uppercase tracking-wide">
              {p('Module-Wise Storage Breakdown', 'मॉड्यूल के अनुसार स्टोरेज', 'मॉड्यूल के हिसाब से स्टोरेज', 'मॉड्यूल अनुसार स्टोरेज', 'मोड्युल अनुसार भण्डारण')}
            </h3>
            {report.modules.length === 0 ? (
              <p className="text-xs text-[#68758A] dark:text-[#94A3B8]">
                {p('No stored module records yet.', 'अभी कोई मॉड्यूल डेटा नहीं है।', 'अभी कौनो मॉड्यूल डेटा नइखे।', 'अखन कोनो मॉड्यूल डेटा नहि अछि।', 'अहिलेसम्म कुनै मोड्युल डेटा छैन।')}
              </p>
            ) : (
              <div className="space-y-2.5">
                {report.modules.map((mod) => {
                  const pct = Math.min(
                    100,
                    Math.max(4, Math.round(((mod.localBytes + mod.estimatedCloudBytes) / maxModuleBytes) * 100))
                  );
                  return (
                    <div key={mod.module} className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] gap-2">
                        <span className="font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate">
                          {mod.label}
                        </span>
                        <span className="text-[#68758A] dark:text-[#94A3B8] font-bold tabular-nums shrink-0">
                          {p('Local', 'फोन', 'फोन', 'फोन', 'फोन')}: {formatBytesCompact(mod.localBytes)} •{' '}
                          {p('Cloud (Est.)', 'क्लाउड (अनुमानित)', 'क्लाउड', 'क्लाउड', 'क्लाउड')}:{' '}
                          {formatBytesCompact(mod.estimatedCloudBytes)}
                        </span>
                      </div>
                      <div className="w-full h-2 rounded-full neu-inset-sm overflow-hidden">
                        <div className="h-full rounded-full bg-[#2455C5]" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Section 4: Recent Trends */}
          {report.trends.length > 0 && (
            <div className="neu-card rounded-2xl p-4 space-y-2.5">
              <div className="flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF]" />
                <h3 className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] uppercase tracking-wide">
                  {p('Recent Storage Trends', 'हालिया स्टोरेज ट्रेंड', 'हाल के स्टोरेज बदलाव', 'हालिया स्टोरेज ट्रेंड', 'हालका भण्डारण ट्रेन्ड')}
                </h3>
              </div>
              <div className="space-y-1.5">
                {report.trends.slice(-5).reverse().map((pt) => (
                  <div
                    key={pt.dateKey}
                    className="flex items-center justify-between text-[11px] p-2 rounded-xl neu-inset-sm"
                  >
                    <span className="font-bold text-[#18243A] dark:text-[#EFF4FB]">{pt.dateKey}</span>
                    <span className="text-[#68758A] dark:text-[#94A3B8] tabular-nums font-semibold">
                      {p('Local', 'फोन', 'फोन', 'फोन', 'फोन')}: {formatBytesCompact(pt.localBytes)} •{' '}
                      {p('Cloud (Est.)', 'क्लाउड', 'क्लाउड', 'क्लाउड', 'क्लाउड')}:{' '}
                      {formatBytesCompact(pt.estimatedCloudBytes + pt.storageFilesBytes)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
