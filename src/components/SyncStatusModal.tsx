import React, { useEffect, useState } from 'react';
import {
  X,
  Cloud,
  CloudOff,
  RefreshCw,
  Clock,
  CheckCircle2,
  AlertCircle,
  Wifi,
  WifiOff,
  LogIn,
} from 'lucide-react';
import { Language, SyncStatusSummary, UserProfile } from '../types';
import { syncEngine } from '../firebase/syncEngine';
import { connectionMonitor } from '../firebase/connectionMonitor';
import { cloudBackupManager } from '../utils/cloudBackupManager';
import { playTapSound } from '../utils/audio';
import { pick5 } from '../utils/i18nHelper';
import { sanitizeUserFacingMessage } from '../utils/errorSystem';
import { getUserSyncPresentation } from '../utils/syncStatusLabels';
import { UninstallProtectionBanner } from './UninstallProtectionBanner';

interface SyncStatusModalProps {
  isOpen: boolean;
  onClose: () => void;
  language: Language;
  user?: UserProfile | null;
  onOpenLoginModal?: () => void;
}

function formatBytesLabel(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const SyncStatusModal: React.FC<SyncStatusModalProps> = ({
  isOpen,
  onClose,
  language,
  user,
  onOpenLoginModal,
}) => {
  const uid = user && !user.isGuest ? user.uid : '';
  const [summary, setSummary] = useState<SyncStatusSummary>(() =>
    syncEngine.getStatusSummary(uid || null)
  );
  const [monitorOnline, setMonitorOnline] = useState<boolean>(() =>
    connectionMonitor.getState().isOnline
  );
  const [isRetrying, setIsRetrying] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [isBackupBusy, setIsBackupBusy] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setSyncError(null);
    setActionNotice(null);
    if (uid) {
      void syncEngine.inspectAndPrepareRemoteRestore(uid);
    }
    const unsubSync = syncEngine.subscribeSummary((next) => setSummary(next));
    const unsubConn = connectionMonitor.subscribe((health) => setMonitorOnline(health.isOnline));
    return () => {
      unsubSync();
      unsubConn();
    };
  }, [isOpen, uid]);

  if (!isOpen) return null;

  const p = (en: string, hi: string, bho: string, mai: string, ne: string) =>
    pick5(language, { en, hi, bho, mai, ne }, 'SyncStatusModal');

  const isOnlineNow = uid ? summary.isOnline : monitorOnline;
  const presentation = getUserSyncPresentation(summary, language);

  const handleManualSync = async () => {
    if (!uid || !summary.isOnline || isRetrying) return;
    playTapSound();
    setIsRetrying(true);
    setSyncError(null);
    setActionNotice(null);
    try {
      if (user) {
        await syncEngine.syncUserProfile(user);
      }
      await syncEngine.backfillLocalRecordsToCloud(uid, false);
      await syncEngine.flushPendingQueue(uid);
      await syncEngine.pullAllUserDataFromCloud(uid, { fullResync: false });
      await syncEngine.inspectAndPrepareRemoteRestore(uid);
      const latest = syncEngine.getStatusSummary(uid);
      if (latest.failed > 0) {
        setSyncError(
          p(
            'Sync did not complete, retrying automatically.',
            'सिंक पूरा नहीं हुआ, दोबारा प्रयास जारी है',
            'सिंक पूरा नइखे भइल, दोबारा कोशिश जारी बा',
            'सिंक पूरा नहि भेल, दोबारा प्रयास जारी अछि',
            'सिङ्क पूरा भएन, पुनः प्रयास जारी छ'
          )
        );
      } else {
        setActionNotice(
          p(
            'Your data is synced with your Google Account.',
            'आपका डेटा सिंक हो गया है',
            'राउर डेटा सिंक हो गइल बा',
            'अहाँक डेटा सिंक भऽ गेल अछि',
            'तपाईंको डेटा सिङ्क भएको छ'
          )
        );
      }
    } catch (err: any) {
      setSyncError(sanitizeUserFacingMessage(err, 'cloud_sync', language));
    } finally {
      setIsRetrying(false);
    }
  };

  const handleCreateBackup = async () => {
    if (!uid || isBackupBusy) return;
    playTapSound();
    setIsBackupBusy(true);
    setSyncError(null);
    setActionNotice(null);
    try {
      const exported = await cloudBackupManager.exportEncryptedPendingBackup(uid);
      if (summary.isOnline) {
        await cloudBackupManager.uploadBackup().catch(() => {});
      }
      setActionNotice(
        p(
          `Google Account Backup saved safely (${exported.roomRecordCount} records).`,
          `सुरक्षित रूप से सेव हो गया (${exported.roomRecordCount} रिकॉर्ड बैकअप में सुरक्षित हैं)।`,
          `सुरक्षित रूप से सेव हो गइल (${exported.roomRecordCount} रिकॉर्ड बैकअप में सुरक्षित बा)।`,
          `सुरक्षित रूप सँ सेव भऽ गेल (${exported.roomRecordCount} रिकॉर्ड बैकअप मे सुरक्षित अछि)।`,
          `सुरक्षित रूपमा सेभ भयो (${exported.roomRecordCount} रेकर्ड ब्याकअपमा सुरक्षित छन्)।`
        )
      );
    } catch (err: any) {
      setSyncError(sanitizeUserFacingMessage(err, 'backup_create', language));
    } finally {
      setIsBackupBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4 select-none"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-md bg-[#F7F9FC] dark:bg-[#0B1220] text-[#172B4D] dark:text-[#EFF4FB] rounded-t-3xl sm:rounded-3xl border border-[#E4EAF2] dark:border-[#22314F] shadow-2xl max-h-[88vh] flex flex-col overflow-hidden"
      >
        {/* Modal Header */}
        <div className="px-4 py-3.5 bg-[#12316B] dark:bg-[#0F1B33] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
              {isOnlineNow ? (
                <Cloud className="w-4.5 h-4.5 text-white" />
              ) : (
                <CloudOff className="w-4.5 h-4.5 text-amber-300" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-extrabold truncate">
                  {p(
                    'Offline & Online Status',
                    'ऑफलाइन और ऑनलाइन स्थिति',
                    'ऑफलाइन आ ऑनलाइन स्थिति',
                    'ऑफलाइन आ ऑनलाइन स्थिति',
                    'अफलाइन र अनलाइन स्थिति'
                  )}
                </h3>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-extrabold shrink-0 ${
                    isOnlineNow
                      ? 'bg-emerald-500/25 text-emerald-100 border border-emerald-300/40'
                      : 'bg-amber-500/30 text-amber-100 border border-amber-300/50'
                  }`}
                >
                  {isOnlineNow ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
                  <span>
                    {isOnlineNow
                      ? p('Online', 'ऑनलाइन', 'ऑनलाइन', 'ऑनलाइन', 'अनलाइन')
                      : p('Offline', 'ऑफलाइन', 'ऑफलाइन', 'ऑफलाइन', 'अफलाइन')}
                  </span>
                </span>
              </div>
              <p className="text-[11px] text-[#DCE7FF] truncate">
                {uid
                  ? presentation.statusMessage
                  : isOnlineNow
                  ? p(
                      'All calculators work offline & online',
                      'सभी कैलकुलेटर ऑफलाइन और ऑनलाइन दोनों में काम करते हैं',
                      'सभे कैलकुलेटर ऑफलाइन आ ऑनलाइन दुनो में चलेला',
                      'सभ कैलकुलेटर ऑफलाइन आ ऑनलाइन दुनू मे काज करैत अछि',
                      'सबै क्याल्कुलेटर अफलाइन र अनलाइन दुवैमा चल्छन्'
                    )
                  : p(
                      'Offline Mode — Saved safely on this device',
                      'ऑफलाइन मोड — डेटा इस फोन में सुरक्षित सेव हो रहा है',
                      'ऑफलाइन मोड — डेटा एही फोन में सुरक्षित सेव हो रहल बा',
                      'ऑफलाइन मोड — डेटा एहि फोन मे सुरक्षित सेव भऽ रहल अछि',
                      'अफलाइन मोड — डेटा यसै फोनमा सुरक्षित सेभ हुँदैछ'
                    )}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              playTapSound();
              onClose();
            }}
            className="w-8 h-8 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center text-white cursor-pointer shrink-0"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-4 overflow-y-auto flex-1">
          {!uid ? (
            <div className="space-y-3">
              <div className="p-3.5 rounded-2xl bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] space-y-1.5">
                <p className="text-xs font-extrabold text-[#172B4D] dark:text-[#EFF4FB]">
                  {user?.isGuest
                    ? p(
                        'Guest Mode (100% Offline Ready)',
                        'अतिथि मोड (100% ऑफलाइन तैयार)',
                        'गेस्ट मोड (100% ऑफलाइन तैयार)',
                        'अतिथि मोड (100% ऑफलाइन तैयार)',
                        'अतिथि मोड (१००% अफलाइन तयार)'
                      )
                    : p(
                        'Offline Ready Mode',
                        'ऑफलाइन तैयार मोड',
                        'ऑफलाइन तैयार मोड',
                        'ऑफलाइन तैयार मोड',
                        'अफलाइन तयार मोड'
                      )}
                </p>
                <p className="text-[11px] text-[#667085] dark:text-[#94A3B8] leading-relaxed">
                  {p(
                    'All calculators, Dairy, Byaj, Shop, and BS Calendar save your records safely on this device even without internet. Sign in with Google anytime to transfer your Guest records to your Google Account.',
                    'सभी कैलकुलेटर, दूध, ब्याज, दुकान और कैलेंडर बिना इंटरनेट के भी आपके फोन में सुरक्षित सेव होते हैं। कभी भी Google से साइन इन करके अपना सारा हिसाब अपने Google Account में सुरक्षित कर सकते हैं।',
                    'सभे कैलकुलेटर, दूध, ब्याज, दुकान आ कैलेंडर बिना इंटरनेट के भी राउर फोन में सुरक्षित सेव होला। कभी भी Google से लॉगिन करके सारा हिसाब सुरक्षित कर सकीला।',
                    'सभ कैलकुलेटर, दूध, ब्याज, दोकान आ कैलेंडर बिना इंटरनेट केँ सेहो अहाँक फोन मे सुरक्षित सेव होइत अछि। कहियो Google सँ साइन इन कऽ कए अपन हिसाब सुरक्षित कऽ सकैत छी।',
                    'सबै क्याल्कुलेटर, दूध, ब्याज, पसल र पात्रो इन्टरनेट बिना नै तपाईंको फोनमा सुरक्षित सेभ हुन्छन्। जुनसुकै बेला Google बाट साइन इन गरेर आफ्नो हिसाब Google Account मा सुरक्षित गर्न सक्नुहुन्छ।'
                  )}
                </p>
              </div>

              {onOpenLoginModal && (
                <button
                  type="button"
                  onClick={() => {
                    playTapSound();
                    onOpenLoginModal();
                  }}
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#155EEF] hover:bg-[#1249C4] text-white text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <LogIn className="w-4 h-4" />
                  <span>
                    {p(
                      'Sign in with Google to Sync & Backup',
                      'बैकअप और सिंक के लिए Google से साइन इन करें',
                      'बैकअप आ सिंक खातिर Google से साइन इन करीं',
                      'बैकअप आ सिंक लेल Google सँ साइन इन करू',
                      'ब्याकअप र सिङ्कको लागि Google बाट साइन इन गर्नुहोस्'
                    )}
                  </span>
                </button>
              )}
            </div>
          ) : (
            <>
              {/* Calm Status Banner */}
              <div className="p-3 rounded-2xl bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] space-y-1">
                <p className="text-xs font-extrabold text-[#172B4D] dark:text-[#EFF4FB]">
                  {presentation.statusMessage}
                </p>
                <p className="text-[11px] text-[#667085] dark:text-[#94A3B8] leading-relaxed">
                  {presentation.detailMessage}
                </p>
              </div>

              {syncError && (
                <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-700 dark:text-rose-300 font-semibold">
                  {syncError}
                </div>
              )}
              {actionNotice && (
                <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 text-xs text-emerald-700 dark:text-emerald-300 font-semibold">
                  {actionNotice}
                </div>
              )}

              <UninstallProtectionBanner
                summary={summary}
                language={language}
                user={user}
                onRetrySync={handleManualSync}
                onCreateBackup={handleCreateBackup}
                isSyncing={isRetrying}
                isBackingUp={isBackupBusy}
                showEvenWhenSynced={false}
              />

              {/* 4-State Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60">
                  <div className="flex items-center gap-1.5 text-amber-700 dark:text-amber-300 text-[11px] font-bold">
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                    <span>{p('Waiting', 'बाकी', 'बाकी', 'बाकी', 'बाँकी')}</span>
                  </div>
                  <p className="text-lg font-extrabold tabular-nums mt-1 text-amber-900 dark:text-amber-200">
                    {summary.pending}
                  </p>
                </div>

                <div className="p-3 rounded-2xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/60">
                  <div className="flex items-center gap-1.5 text-sky-700 dark:text-sky-300 text-[11px] font-bold">
                    <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${summary.syncing > 0 ? 'animate-spin' : ''}`} />
                    <span>{p('Syncing', 'सिंक हो रहा', 'सिंक हो रहल', 'सिंक होइत', 'सिङ्क हुँदै')}</span>
                  </div>
                  <p className="text-lg font-extrabold tabular-nums mt-1 text-sky-900 dark:text-sky-200">
                    {summary.syncing}
                  </p>
                </div>

                <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60">
                  <div className="flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{p('Synced', 'सिंक हुए', 'सिंक भइल', 'सिंक भेल', 'सिङ्क भएका')}</span>
                  </div>
                  <p className="text-lg font-extrabold tabular-nums mt-1 text-emerald-900 dark:text-emerald-200">
                    {summary.synced}
                  </p>
                </div>

                <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60">
                  <div className="flex items-center gap-1.5 text-rose-700 dark:text-rose-300 text-[11px] font-bold">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>{p('Retrying', 'पुनः प्रयास', 'फेर कोशिश', 'पुनः प्रयास', 'पुनः प्रयास')}</span>
                  </div>
                  <p className="text-lg font-extrabold tabular-nums mt-1 text-rose-900 dark:text-rose-200">
                    {summary.failed}
                  </p>
                </div>
              </div>

              {/* Google Account Backup & Sync Card */}
              <div className="p-3 rounded-2xl bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] space-y-2.5 text-xs">
                <div className="grid grid-cols-2 gap-2 text-[11px] tabular-nums">
                  <div>
                    <span className="text-[#667085] dark:text-[#94A3B8] block text-[10px]">
                      {p('Last Successful Sync', 'अंतिम सफल सिंक', 'अंतिम सफल सिंक', 'अंतिम सफल सिंक', 'अन्तिम सफल सिङ्क')}
                    </span>
                    <strong className="text-[#172B4D] dark:text-[#EFF4FB]">
                      {summary.lastSyncedAt
                        ? new Date(summary.lastSyncedAt).toLocaleTimeString()
                        : p('Not synced yet', 'अभी सिंक नहीं हुआ', 'अभी सिंक नइखे भइल', 'अखन सिंक नहि भेल', 'अहिले सिङ्क भएको छैन')}
                    </strong>
                  </div>
                  <div>
                    <span className="text-[#667085] dark:text-[#94A3B8] block text-[10px]">
                      {p('Saved Data Size', 'सेव डेटा आकार', 'सेव डेटा आकार', 'सेव डेटा आकार', 'सेभ डेटा आकार')}
                    </span>
                    <strong className="text-[#172B4D] dark:text-[#EFF4FB]">
                      {formatBytesLabel(summary.backupSizeBytes || 0)}
                    </strong>
                  </div>
                </div>

                {summary.isOnline && (
                  <div className="space-y-2 pt-1">
                    <button
                      type="button"
                      onClick={handleManualSync}
                      disabled={isRetrying}
                      className="w-full min-h-[38px] px-3 rounded-xl bg-[#155EEF] hover:bg-[#1249C4] text-white text-[11px] font-extrabold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isRetrying ? 'animate-spin' : ''}`} />
                      <span>
                        {isRetrying
                          ? p(
                              'Syncing with your Google Account...',
                              'Google Account में सिंक हो रहा है',
                              'Google Account में सिंक हो रहल बा',
                              'Google Account मे सिंक भऽ रहल अछि',
                              'Google Account मा सिङ्क हुँदैछ'
                            )
                          : p(
                              'Sync with Google Account Now',
                              'अभी Google Account से सिंक करें',
                              'अभी Google Account से सिंक करीं',
                              'अखन Google Account सँ सिंक करू',
                              'अहिले Google Account सँग सिङ्क गर्नुहोस्'
                            )}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
