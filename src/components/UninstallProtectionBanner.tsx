import React from 'react';
import { AlertTriangle, RefreshCw, ShieldAlert, ShieldCheck, HardDriveDownload } from 'lucide-react';
import { Language, SyncStatusSummary, UserProfile } from '../types';
import { playTapSound } from '../utils/audio';
import { pick5 } from '../utils/i18nHelper';
import { getUserSyncPresentation } from '../utils/syncStatusLabels';

export const UNINSTALL_WARNING_MESSAGE_HI =
  'आपके कुछ हिसाब अभी Google Account में सिंक नहीं हुए हैं।\n\nइंटरनेट आने पर अपने आप सिंक होगा, या आप अभी सुरक्षित बैकअप बना सकते हैं।\n\nऐप हटाने से पहले सिंक पूरा कर लें ताकि आपका हिसाब सुरक्षित रहे।';

interface UninstallProtectionBannerProps {
  summary: SyncStatusSummary;
  language?: Language;
  user?: UserProfile | null;
  onRetrySync?: () => void;
  onCreateBackup?: () => void;
  isSyncing?: boolean;
  isBackingUp?: boolean;
  compact?: boolean;
  showEvenWhenSynced?: boolean;
}

export const UninstallProtectionBanner: React.FC<UninstallProtectionBannerProps> = ({
  summary,
  language = 'hi',
  user,
  onRetrySync,
  onCreateBackup,
  isSyncing = false,
  isBackingUp = false,
  compact = false,
  showEvenWhenSynced = false,
}) => {
  const presentation = getUserSyncPresentation(summary, language);
  const pendingTotal = presentation.pendingTotal;
  const hasUnsynced = pendingTotal > 0;
  const isGuest = !user || Boolean(user.isGuest);

  const p = (en: string, hi: string, bho: string, mai: string, ne: string) =>
    pick5(language, { en, hi, bho, mai, ne }, 'UninstallProtectionBanner');

  if (!hasUnsynced && !showEvenWhenSynced) {
    return null;
  }

  const lastSyncLabel = summary.lastSyncedAt
    ? new Date(summary.lastSyncedAt).toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : p('Not synced yet', 'अभी सिंक नहीं हुआ', 'अभी सिंक नइखे भइल', 'अखन सिंक नहि भेल', 'अहिले सिङ्क भएको छैन');

  if (!hasUnsynced && showEvenWhenSynced) {
    return (
      <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 space-y-2 text-xs">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-extrabold text-emerald-800 dark:text-emerald-200">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>{presentation.statusMessage}</span>
          </div>
          <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-lg bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-200">
            {presentation.backupStatusLabel}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2 text-[11px] tabular-nums text-emerald-900/85 dark:text-emerald-100/90">
          <div>
            <span className="block text-[10px] opacity-75">
              {p('Pending Records', 'बाकी रिकॉर्ड', 'बाकी रिकॉर्ड', 'बाकी रिकॉर्ड', 'बाँकी रेकर्ड')}
            </span>
            <strong>0</strong>
          </div>
          <div>
            <span className="block text-[10px] opacity-75">
              {p('Last Successful Sync', 'अंतिम सफल सिंक', 'अंतिम सफल सिंक', 'अंतिम सफल सिंक', 'अन्तिम सफल सिङ्क')}
            </span>
            <strong>{lastSyncLabel}</strong>
          </div>
          <div>
            <span className="block text-[10px] opacity-75">
              {p('Automatic Data Sync', 'स्वतः डेटा सिंक', 'अपने आप सिंक', 'अपने आप सिंक', 'स्वतः डेटा सिङ्क')}
            </span>
            <strong>{presentation.statusMessage}</strong>
          </div>
          <div>
            <span className="block text-[10px] opacity-75">
              {p('Google Account Backup', 'Google Account बैकअप', 'Google Account बैकअप', 'Google Account बैकअप', 'Google Account ब्याकअप')}
            </span>
            <strong>{presentation.backupStatusLabel}</strong>
          </div>
        </div>

        {(onRetrySync || onCreateBackup) && (
          <div className="flex gap-2 pt-1">
            {onRetrySync && (
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  onRetrySync();
                }}
                disabled={isSyncing || !summary.isOnline || isGuest}
                className="flex-1 min-h-[36px] px-2.5 rounded-xl bg-white dark:bg-[#111B2E] border border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200 font-bold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                <span>{p('Sync Now', 'अभी सिंक करें', 'अभी सिंक करीं', 'अखन सिंक करू', 'अहिले सिङ्क गर्नुहोस्')}</span>
              </button>
            )}
            {onCreateBackup && (
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  onCreateBackup();
                }}
                disabled={isBackingUp || isGuest}
                className="flex-1 min-h-[36px] px-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <HardDriveDownload className="w-3.5 h-3.5" />
                <span>
                  {isBackingUp
                    ? p('Saving...', 'सेव हो रहा है...', 'सेव हो रहल बा...', 'सेव भऽ रहल अछि...', 'सेभ हुँदैछ...')
                    : p('Google Account Backup', 'बैकअप बनाएं', 'बैकअप बनाईं', 'बैकअप बनाउ', 'ब्याकअप बनाउनुहोस्')}
                </span>
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      data-testid="uninstall-protection-banner"
      className={`${compact ? 'p-3' : 'p-3.5'} rounded-2xl bg-amber-50 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-700/70 space-y-2.5 text-xs text-amber-950 dark:text-amber-100`}
    >
      <div className="flex items-start gap-2.5">
        <div className="w-8 h-8 rounded-xl bg-amber-500/20 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0 mt-0.5">
          {summary.failed > 0 ? (
            <ShieldAlert className="w-4.5 h-4.5" />
          ) : (
            <AlertTriangle className="w-4.5 h-4.5" />
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="font-extrabold text-[11px] uppercase tracking-wide text-amber-900 dark:text-amber-200">
              {p(
                'Google Account Sync Reminder',
                'Google Account सिंक सूचना',
                'Google Account सिंक सूचना',
                'Google Account सिंक सूचना',
                'Google Account सिङ्क सूचना'
              )}
            </span>
            <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-lg bg-amber-200/80 dark:bg-amber-900/60 text-amber-950 dark:text-amber-100 tabular-nums">
              {pendingTotal} {p('Waiting', 'बाकी', 'बाकी', 'बाकी', 'बाँकी')}
            </span>
          </div>
          <p className="text-[11px] font-semibold leading-relaxed whitespace-pre-line text-amber-950 dark:text-amber-100">
            {language === 'en'
              ? 'Some of your records have not synced with your Google Account yet. They will sync automatically when internet is available, or you can save a backup now before removing the app.'
              : UNINSTALL_WARNING_MESSAGE_HI}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 p-2.5 rounded-xl bg-white/80 dark:bg-[#111B2E]/85 border border-amber-200/80 dark:border-amber-800/50 text-[11px] tabular-nums">
        <div>
          <span className="block text-[10px] text-[#667085] dark:text-[#94A3B8]">
            {p('Pending Records', 'बाकी रिकॉर्ड', 'बाकी रिकॉर्ड', 'बाकी रिकॉर्ड', 'बाँकी रेकर्ड')}
          </span>
          <strong className="text-amber-900 dark:text-amber-200">{pendingTotal}</strong>
        </div>
        <div>
          <span className="block text-[10px] text-[#667085] dark:text-[#94A3B8]">
            {p('Last Successful Sync', 'अंतिम सफल सिंक', 'अंतिम सफल सिंक', 'अंतिम सफल सिंक', 'अन्तिम सफल सिङ्क')}
          </span>
          <strong className="text-[#172B4D] dark:text-[#EFF4FB]">{lastSyncLabel}</strong>
        </div>
        <div>
          <span className="block text-[10px] text-[#667085] dark:text-[#94A3B8]">
            {p('Google Account Backup', 'Google Account बैकअप', 'Google Account बैकअप', 'Google Account बैकअप', 'Google Account ब्याकअप')}
          </span>
          <strong className="text-amber-900 dark:text-amber-200">
            {presentation.backupStatusLabel}
          </strong>
        </div>
        <div>
          <span className="block text-[10px] text-[#667085] dark:text-[#94A3B8]">
            {p('Sync Status', 'सिंक स्थिति', 'सिंक स्थिति', 'सिंक स्थिति', 'सिङ्क स्थिति')}
          </span>
          <strong className="text-amber-900 dark:text-amber-200">{presentation.statusMessage}</strong>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        {onRetrySync && (
          <button
            type="button"
            onClick={() => {
              playTapSound();
              onRetrySync();
            }}
            disabled={isSyncing || !summary.isOnline || isGuest}
            className="flex-1 min-h-[38px] px-3 rounded-xl bg-[#155EEF] hover:bg-[#1249C4] text-white font-extrabold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>
              {isSyncing
                ? p('Syncing...', 'सिंक हो रहा है', 'सिंक हो रहल बा', 'सिंक भऽ रहल अछि', 'सिङ्क हुँदैछ')
                : p('Sync Now', 'अभी सिंक करें', 'अभी सिंक करीं', 'अखन सिंक करू', 'अहिले सिङ्क गर्नुहोस्')}
            </span>
          </button>
        )}
        {onCreateBackup && (
          <button
            type="button"
            onClick={() => {
              playTapSound();
              onCreateBackup();
            }}
            disabled={isBackingUp || isGuest}
            className="flex-1 min-h-[38px] px-3 rounded-xl bg-amber-700 hover:bg-amber-800 text-white font-extrabold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <HardDriveDownload className="w-3.5 h-3.5" />
            <span>
              {isBackingUp
                ? p('Saving...', 'सेव हो रहा है...', 'सेव हो रहल बा...', 'सेव भऽ रहल अछि...', 'सेभ हुँदैछ...')
                : p('Save Backup', 'बैकअप सेव करें', 'बैकअप सेव करीं', 'बैकअप सेव करू', 'ब्याकअप सेभ गर्नुहोस्')}
            </span>
          </button>
        )}
      </div>

      <p className="text-[10px] leading-snug text-amber-800/90 dark:text-amber-300/90">
        {p(
          'Before removing the app or changing phones, wait for your Google Account sync to finish or save a backup copy.',
          'ऐप हटाने या फोन बदलने से पहले Google Account सिंक पूरा होने दें या बैकअप सुरक्षित सेव कर लें।',
          'ऐप हटावे या फोन बदले से पहिले Google Account सिंक पूरा होखे दीं या बैकअप सेव कर लीं।',
          'ऐप हटेबा सँ वा फोन बदला सँ पहिने Google Account सिंक पूरा होअय दिअ अथवा बैकअप सेव कऽ लिअ।',
          'एप हटाउनु वा फोन बदल्नु अघि Google Account सिङ्क पूरा हुन दिनुहोस् वा ब्याकअप सेभ गर्नुहोस्।'
        )}
      </p>
    </div>
  );
};
