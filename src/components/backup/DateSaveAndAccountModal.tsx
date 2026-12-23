/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Date Save & Account Modal (Firebase Cloud Backup & Restore)
 * Stores backups strictly under MY Firebase (`users/{uid}/backups/...`) with SHA-256 verification.
 */

import React, { useState, useEffect } from 'react';
import {
  X,
  Cloud,
  CloudUpload,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  Lock,
  Database,
  Calendar,
  Trash2,
  Users,
  Droplets,
  Wallet,
  User,
  Download,
} from 'lucide-react';
import {
  cloudBackupManager,
  ConnectedDriveUser,
  CloudBackupItem,
  BackupMetadata,
} from '../../utils/cloudBackupManager';
import { syncEngine } from '../../firebase/syncEngine';
import { Language } from '../../types';
import { playTapSound, playSuccessSound } from '../../utils/audio';
import { sanitizeUserFacingMessage } from '../../utils/errorSystem';

interface DateSaveAndAccountModalProps {
  isOpen: boolean;
  onClose: () => void;
  language: Language;
  showToast: (msg: string) => void;
  onDataRestored?: () => void;
}

export const DateSaveAndAccountModal: React.FC<DateSaveAndAccountModalProps> = ({
  isOpen,
  onClose,
  language,
  showToast,
  onDataRestored,
}) => {
  const [connectedUser, setConnectedUser] = useState<ConnectedDriveUser | null>(
    cloudBackupManager.getConnectedUser()
  );
  const [isBackingUp, setIsBackingUp] = useState(false);
  const [backupStep, setBackupStep] = useState<string>('');
  const [backupProgress, setBackupProgress] = useState<number>(0);
  const [lastBackupResult, setLastBackupResult] = useState<BackupMetadata | null>(null);

  const [backups, setBackups] = useState<CloudBackupItem[]>([]);
  const [isLoadingBackups, setIsLoadingBackups] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<CloudBackupItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CloudBackupItem | null>(null);
  const [isRestoring, setIsRestoring] = useState(false);
  const [restoreStep, setRestoreStep] = useState<string>('');
  const [restoreProgress, setRestoreProgress] = useState<number>(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isExportingLocal, setIsExportingLocal] = useState(false);
  const [isSyncBusy, setIsSyncBusy] = useState(false);
  const [cloudFootprintBytes, setCloudFootprintBytes] = useState(0);
  const [restoreHint, setRestoreHint] = useState<string | null>(null);

  const syncUiCloudState = async (u: ConnectedDriveUser | null) => {
    if (u?.uid) {
      const inspected = await syncEngine.inspectAndPrepareRemoteRestore(u.uid);
      setCloudFootprintBytes(inspected.backupSizeBytes);
      setRestoreHint(inspected.restoreMessage);
    } else {
      setCloudFootprintBytes(0);
      setRestoreHint(null);
    }
  };

  useEffect(() => {
    const unsub = cloudBackupManager.subscribe(() => {
      const next = cloudBackupManager.getConnectedUser();
      setConnectedUser(next);
      void syncUiCloudState(next);
    });
    return () => {
      unsub();
    };
  }, []);

  useEffect(() => {
    if (isOpen) {
      const u = cloudBackupManager.getConnectedUser();
      setConnectedUser(u);
      void syncUiCloudState(u);
      if (cloudBackupManager.isConnected()) {
        void fetchBackupList();
      }
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const fetchBackupList = async () => {
    setIsLoadingBackups(true);
    setErrorMessage(null);
    try {
      const list = await cloudBackupManager.listBackups();
      setBackups(list);
    } catch (err: any) {
      console.warn('[AccountBackup] List error:', err);
      setErrorMessage(
        sanitizeUserFacingMessage(
          err?.message,
          language === 'hi'
            ? 'आपके Google Account से बैकअप लोड नहीं हो पाए।'
            : 'Could not load backups from your Google Account.',
          language
        )
      );
    } finally {
      setIsLoadingBackups(false);
    }
  };

  const handleSaveNow = async () => {
    playTapSound();
    if (!cloudBackupManager.isConnected()) {
      setErrorMessage(
        language === 'hi'
          ? 'बैकअप के लिए पहले अपने Google Account से साइन इन करें।'
          : language === 'ne'
          ? 'पहिले आफ्नो Google खाताबाट लगइन गर्नुहोस्।'
          : 'Please sign in with your Google Account first to save a backup.'
      );
      return;
    }

    setIsBackingUp(true);
    setErrorMessage(null);
    setBackupProgress(10);
    setBackupStep(language === 'hi' ? 'डेटा तैयार किया जा रहा है...' : 'Preparing data...');

    try {
      const meta = await cloudBackupManager.uploadBackup((step, pct) => {
        setBackupStep(step);
        setBackupProgress(pct);
      });

      playSuccessSound();
      setLastBackupResult(meta);
      showToast(
        language === 'hi'
          ? 'आपका डेटा Google Account में सुरक्षित रूप से सेव हो गया!'
          : language === 'ne'
          ? 'तपाईंको Google खातामा सुरक्षित भयो!'
          : 'Backup saved to your Google Account!'
      );
      await fetchBackupList();
      await syncUiCloudState(connectedUser);
    } catch (err: any) {
      console.error('[AccountBackup] Save error:', err);
      setErrorMessage(
        sanitizeUserFacingMessage(
          err?.message,
          language === 'hi'
            ? 'सिंक पूरा नहीं हुआ, कृपया इंटरनेट जांचकर दोबारा प्रयास करें।'
            : 'Backup could not be saved. Please check your internet connection and try again.',
          language
        )
      );
    } finally {
      setIsBackingUp(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!restoreTarget) return;
    playTapSound();
    setIsRestoring(true);
    setRestoreProgress(15);
    setRestoreStep(
      language === 'hi'
        ? 'आपके Google Account से जुड़ा जा रहा है...'
        : 'Connecting to your Google Account...'
    );

    try {
      await cloudBackupManager.restoreBackup(restoreTarget.id, (step, pct) => {
        setRestoreStep(step);
        setRestoreProgress(pct);
      });

      playSuccessSound();
      showToast(
        language === 'hi'
          ? 'सभी रिकॉर्ड सफलतापूर्वक रीस्टोर हो गए!'
          : language === 'ne'
          ? 'सबै रेकर्डहरू सफलतापुर्वक रिस्टोर गरियो!'
          : 'All records restored successfully!'
      );
      setRestoreTarget(null);

      if (onDataRestored) {
        onDataRestored();
      }
    } catch (err: any) {
      console.error('[AccountBackup] Restore error:', err);
      setErrorMessage(
        sanitizeUserFacingMessage(
          err?.message,
          language === 'hi'
            ? 'बैकअप रीस्टोर नहीं हो पाया। कृपया दोबारा प्रयास करें।'
            : 'Restore could not be completed. Please try again.',
          language
        )
      );
    } finally {
      setIsRestoring(false);
    }
  };

  const handleConfirmDeleteBackup = async () => {
    if (!deleteTarget) return;
    playTapSound();
    const targetId = deleteTarget.id;
    setDeleteTarget(null);

    const success = await cloudBackupManager.deleteBackup(targetId);
    if (success) {
      showToast(language === 'ne' ? 'ब्याकअप मेटाइयो।' : language === 'hi' ? 'बैकअप हटाया गया।' : 'Backup deleted.');
      await fetchBackupList();
    } else {
      showToast(language === 'hi' ? 'बैकअप नहीं हट सका।' : 'Could not delete backup.');
    }
  };

  const handleLocalExport = async () => {
    if (!connectedUser || isExportingLocal) return;
    playTapSound();
    setErrorMessage(null);
    setIsExportingLocal(true);
    try {
      const res = await cloudBackupManager.exportVisibleFolderBackup();
      playSuccessSound();
      showToast(
        language === 'hi'
          ? `बैकअप फ़ाइल "${res.fileName}" आपके फोन में सेव हो गई!`
          : language === 'ne'
          ? `ब्याकअप फाइल "${res.fileName}" डिभाइसमा डाउनलोड भयो!`
          : `Saved "${res.fileName}" to your device!`
      );
    } catch (err: any) {
      setErrorMessage(
        sanitizeUserFacingMessage(err?.message, 'Could not save backup copy to your device.', language)
      );
    } finally {
      setIsExportingLocal(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60">
      <div className="relative w-full max-w-lg bg-white dark:bg-[#111B2E] rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh] border border-[#E4EAF2] dark:border-[#22314F]">
        {/* Header */}
        <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white p-5 flex items-start justify-between relative select-none border-b border-[#0E2654] dark:border-[#1E325C]">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center flex-shrink-0">
              <Cloud className="w-6 h-6 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-extrabold text-base sm:text-lg leading-tight tracking-tight">
                  {language === 'hi'
                    ? 'Google Account बैकअप और रीस्टोर'
                    : language === 'ne'
                    ? 'Google खाता ब्याकअप र रिस्टोर'
                    : 'Google Account Backup'}
                </h3>
                <span className="text-[10px] bg-white/15 text-[#DBEAFE] font-bold px-2 py-0.5 rounded uppercase border border-white/20">
                  Automatic Data Sync
                </span>
              </div>
              <p className="text-xs text-[#CBD8F5] font-medium mt-0.5">
                {language === 'hi'
                  ? 'आपका डेटा आपके Google Account के साथ सुरक्षित रूप से सेव होता है'
                  : language === 'ne'
                  ? 'तपाईंको Google खातामा सुरक्षित ब्याकअप र रिस्टोर'
                  : 'Your data is securely saved with your Google Account'}
              </p>
            </div>
          </div>

          <button
            onClick={() => {
              playTapSound();
              onClose();
            }}
            className="p-2 rounded-lg bg-white/10 hover:bg-white/20 active:scale-95 text-white transition cursor-pointer"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Content Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 text-[#172B4D] dark:text-[#EFF4FB] text-xs">
          {errorMessage && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50 text-rose-800 dark:text-rose-300 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 flex-shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                <p className="font-bold text-xs">{errorMessage}</p>
              </div>
            </div>
          )}

          {/* Connected Firebase Account Section */}
          <div className="p-4 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase text-[#667085] dark:text-[#94A3B8] tracking-wider flex items-center gap-1.5">
                <User className="w-3.5 h-3.5" />
                <span>{language === 'ne' ? 'प्रमाणित खाता' : 'Authenticated Account'}</span>
              </span>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                  connectedUser
                    ? 'bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] border-[#C7D7FE] dark:border-[#23417A]'
                    : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/60'
                }`}
              >
                {connectedUser ? 'CONNECTED' : 'NOT SIGNED IN'}
              </span>
            </div>

            {connectedUser ? (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between p-3 rounded-xl bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F]">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-10 h-10 rounded-full bg-[#155EEF] dark:bg-[#2563EB] text-white font-bold flex items-center justify-center overflow-hidden flex-shrink-0">
                      {connectedUser.photoURL ? (
                        <img
                          src={connectedUser.photoURL}
                          alt={connectedUser.displayName}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        connectedUser.displayName.charAt(0).toUpperCase()
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-[#172B4D] dark:text-[#EFF4FB] truncate">
                        {connectedUser.displayName}
                      </p>
                      <p className="text-[11px] font-bold text-[#155EEF] dark:text-[#93C5FD] truncate">
                        {connectedUser.email || connectedUser.displayName}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 text-[10px] text-[#155EEF] dark:text-[#93C5FD] font-bold bg-[#EFF4FF] dark:bg-[#162B52] p-2.5 rounded-lg border border-[#C7D7FE] dark:border-[#23417A]">
                  <ShieldCheck className="w-4 h-4 flex-shrink-0" />
                  <span>
                    {language === 'ne'
                      ? 'तपाईंको डेटा तपाईंको निजी Google खातामा पूर्ण रूपमा सुरक्षित र अलग छ। अन्य कसैले हेर्न सक्दैनन्।'
                      : 'Your data is privately saved under your Google Account. Other users cannot read or access your records.'}
                  </span>
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-[#667085] dark:text-[#94A3B8] leading-relaxed font-medium">
                {language === 'ne'
                  ? 'ब्याकअप सुरक्षित गर्न पहिले Google, Phone वा Email बाट लगइन गर्नुहोस्।'
                  : 'Sign in with Google, Phone, or Email to enable automatic Google Account backup and multi-device restore.'}
              </p>
            )}
          </div>

          {/* Primary Action: SAVE NOW */}
          <div className="p-4 rounded-xl bg-[#EFF4FF] dark:bg-[#162B52] border border-[#C7D7FE] dark:border-[#23417A] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h4 className="font-extrabold text-[#172B4D] dark:text-[#EFF4FB] text-sm flex items-center gap-1.5">
                  <CloudUpload className="w-4 h-4 text-[#155EEF] dark:text-[#93C5FD]" />
                  <span>{language === 'ne' ? 'अहिले ब्याकअप गर्नुहोस् (Save Now)' : 'Save Now to Account'}</span>
                </h4>
                <p className="text-[11px] text-[#667085] dark:text-[#CBD8F5] mt-0.5">
                  {language === 'hi'
                    ? 'आपके दूध रिकॉर्ड, ग्राहक खाता, रसीद और सभी हिसाब आपके Google Account में सुरक्षित रहते हैं।'
                    : language === 'ne'
                    ? 'सबै दूध रेकर्ड, ग्राहक खाता, रसिद र सेटिङहरू सुरक्षित हुन्छन्।'
                    : 'Saves a protected backup of your records directly with your Google Account.'}
                </p>
              </div>
              <span className="w-9 h-9 rounded-lg bg-[#155EEF] dark:bg-[#2563EB] text-white flex items-center justify-center flex-shrink-0">
                <Lock className="w-4 h-4" />
              </span>
            </div>

            {isBackingUp ? (
              <div className="p-3 rounded-xl bg-white dark:bg-[#111B2E] border border-[#C7D7FE] dark:border-[#23417A] space-y-2">
                <div className="flex items-center justify-between text-xs font-bold text-[#155EEF] dark:text-[#93C5FD] tabular-nums">
                  <span>{backupStep}</span>
                  <span>{backupProgress}%</span>
                </div>
                <div className="w-full h-2 rounded-full bg-[#EEF2F7] dark:bg-[#22314F] overflow-hidden">
                  <div
                    className="h-full bg-[#155EEF] dark:bg-[#2563EB] transition-all duration-300"
                    style={{ width: `${backupProgress}%` }}
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <button
                  onClick={handleSaveNow}
                  disabled={!connectedUser}
                  className="w-full py-3 px-4 min-h-[44px] rounded-xl bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] dark:hover:bg-[#1D4ED8] active:scale-95 text-white font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50"
                >
                  <CloudUpload className="w-4 h-4" />
                  <span>
                    {language === 'hi'
                      ? 'अभी Google Account में बैकअप करें'
                      : language === 'ne'
                      ? 'अहिले खातामा सुरक्षित गर्नुहोस् (Save Now)'
                      : 'Save Now to Google Account'}
                  </span>
                </button>
                {connectedUser && (
                  <button
                    type="button"
                    onClick={handleLocalExport}
                    disabled={isExportingLocal}
                    className="w-full py-2.5 px-4 min-h-[40px] rounded-xl bg-white dark:bg-[#111B2E] border border-[#C7D7FE] dark:border-[#23417A] hover:bg-[#F7F9FC] dark:hover:bg-[#1E2E4E] text-[#155EEF] dark:text-[#93C5FD] font-bold text-[11px] flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50"
                  >
                    <Download className="w-4 h-4" />
                    <span>
                      {isExportingLocal
                        ? language === 'hi'
                          ? 'बैकअप कॉपी तैयार हो रही है...'
                          : 'Preparing Backup Copy...'
                        : language === 'hi'
                        ? 'डिवाइस में बैकअप कॉपी डाउनलोड करें'
                        : 'Download Backup Copy to Device'}
                    </span>
                  </button>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 text-[10px] text-[#667085] dark:text-[#CBD8F5] font-bold pt-1">
              <span className="flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#155EEF] dark:text-[#93C5FD]" /> Private Google Account
              </span>
              <span className="flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#155EEF] dark:text-[#93C5FD]" /> Automatic Data Sync
              </span>
              <span className="flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#155EEF] dark:text-[#93C5FD]" /> Latest 10 Backups Kept
              </span>
              <span className="flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#155EEF] dark:text-[#93C5FD]" /> Photos &amp; Ledgers Included
              </span>
            </div>
          </div>

          {lastBackupResult && (
            <div className="p-3.5 rounded-xl bg-[#EFF4FF] dark:bg-[#162B52] border border-[#C7D7FE] dark:border-[#23417A] text-xs space-y-1.5">
              <div className="flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400 font-extrabold">
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  {language === 'hi'
                    ? `बैकअप सुरक्षित रूप से सेव हो गया: ${lastBackupResult.bsDate}`
                    : `ब्याकअप सुरक्षित भयो: ${lastBackupResult.bsDate}`}
                </span>
              </div>
              <p className="text-[11px] text-[#667085] dark:text-[#CBD8F5] tabular-nums">
                ग्राहक संख्या: <strong>{lastBackupResult.summary.customerCount}</strong> • दूध रेकर्ड: <strong>{lastBackupResult.summary.dailyRecordCount}</strong> • भुक्तानी: <strong>{lastBackupResult.summary.paymentCount}</strong>
              </p>
            </div>
          )}

          {/* Version History List */}
          <div className="space-y-3 pt-1">
            <div className="flex items-center justify-between">
              <h4 className="font-extrabold text-[#172B4D] dark:text-[#EFF4FB] text-xs flex items-center gap-1.5">
                <Database className="w-3.5 h-3.5 text-[#155EEF] dark:text-[#93C5FD]" />
                <span>
                  {language === 'ne'
                    ? 'पछिल्ला सुरक्षित ब्याकअपहरू (Version History)'
                    : 'Verified Backup History'}
                </span>
                <span className="text-[10px] font-bold bg-[#F7F9FC] dark:bg-[#17243D] text-[#667085] dark:text-[#94A3B8] px-2 py-0.5 rounded border border-[#E4EAF2] dark:border-[#22314F] tabular-nums">
                  {backups.length}/10
                </span>
              </h4>

              {connectedUser && (
                <button
                  onClick={fetchBackupList}
                  disabled={isLoadingBackups}
                  className="p-1.5 rounded-lg text-[#667085] dark:text-[#94A3B8] hover:bg-[#F7F9FC] dark:hover:bg-[#17243D] transition cursor-pointer"
                  title="Refresh list"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoadingBackups ? 'animate-spin' : ''}`} />
                </button>
              )}
            </div>

            {!connectedUser ? (
              <p className="text-[11px] text-[#667085] dark:text-[#94A3B8] text-center py-4 bg-[#F7F9FC] dark:bg-[#17243D] rounded-xl border border-dashed border-[#E4EAF2] dark:border-[#22314F]">
                {language === 'ne'
                  ? 'ब्याकअप सूची हेर्न पहिले लगइन गर्नुहोस्।'
                  : 'Sign in first to view backups saved in your Google Account.'}
              </p>
            ) : isLoadingBackups ? (
              <div className="p-6 text-center text-[#667085] dark:text-[#94A3B8] space-y-2">
                <RefreshCw className="w-5 h-5 animate-spin mx-auto text-[#155EEF] dark:text-[#93C5FD]" />
                <p className="text-[11px] font-bold">Google खाताबाट लोड हुँदैछ...</p>
              </div>
            ) : backups.length === 0 ? (
              <div className="p-6 text-center text-[#667085] dark:text-[#94A3B8] bg-[#F7F9FC] dark:bg-[#17243D] rounded-xl border border-dashed border-[#E4EAF2] dark:border-[#22314F] space-y-1">
                <Cloud className="w-6 h-6 mx-auto text-[#667085] dark:text-[#94A3B8]" />
                <p className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB]">कुनै ब्याकअप भेटिएन।</p>
                <p className="text-[10px]">माथिको "Save Now" बटन थिचेर पहिलो ब्याकअप लिनुहोस्।</p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {backups.map((bak, idx) => {
                  const meta = bak.metadata;
                  const dateStr = meta?.bsDate || new Date(bak.createdTime).toLocaleDateString();
                  const timeStr = new Date(bak.createdTime).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  });

                  return (
                    <div
                      key={bak.id}
                      className="p-3 rounded-xl bg-white dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] hover:border-[#155EEF] dark:hover:border-[#3B82F6] transition space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="w-6 h-6 rounded-md bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] font-bold text-[10px] flex items-center justify-center tabular-nums">
                            #{idx + 1}
                          </span>
                          <div>
                            <p className="text-xs font-extrabold text-[#172B4D] dark:text-[#EFF4FB] flex items-center gap-1.5 tabular-nums">
                              <Calendar className="w-3.5 h-3.5 text-[#155EEF] dark:text-[#93C5FD]" />
                              <span>{dateStr}</span>
                              <span className="text-[10px] text-[#667085] dark:text-[#94A3B8] font-normal">({timeStr})</span>
                            </p>
                            <p className="text-[10px] text-[#667085] dark:text-[#94A3B8] font-mono mt-0.5 tabular-nums">
                              Size: {(bak.size / 1024).toFixed(1)} KB • v{meta?.appVersion || '2.0'}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => setRestoreTarget(bak)}
                            className="py-1.5 px-3 min-h-[34px] rounded-lg bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] dark:hover:bg-[#1D4ED8] active:scale-95 text-white font-bold text-[11px] transition cursor-pointer flex items-center gap-1"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>{language === 'ne' ? 'रिस्टोर' : 'Restore'}</span>
                          </button>
                          <button
                            onClick={() => setDeleteTarget(bak)}
                            className="p-2 rounded-lg bg-[#F7F9FC] dark:bg-[#111B2E] hover:bg-rose-50 dark:hover:bg-rose-950/30 text-[#667085] hover:text-rose-600 transition cursor-pointer border border-[#E4EAF2] dark:border-[#22314F]"
                            title="Delete"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {meta?.summary && (
                        <div className="flex items-center gap-2 text-[10px] text-[#667085] dark:text-[#94A3B8] bg-[#F7F9FC] dark:bg-[#111B2E] p-2 rounded-lg border border-[#E4EAF2] dark:border-[#22314F] tabular-nums flex-wrap">
                          <span className="inline-flex items-center gap-1">
                            <Users className="w-3 h-3 text-[#155EEF] dark:text-[#93C5FD]" />
                            {meta.summary.customerCount} ग्राहक
                          </span>
                          <span>•</span>
                          <span className="inline-flex items-center gap-1">
                            <Droplets className="w-3 h-3 text-[#155EEF] dark:text-[#93C5FD]" />
                            {meta.summary.dailyRecordCount} रेकर्ड
                          </span>
                          <span>•</span>
                          <span className="inline-flex items-center gap-1">
                            <Wallet className="w-3 h-3 text-[#155EEF] dark:text-[#93C5FD]" />
                            {meta.summary.paymentCount} भुक्तानी
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {connectedUser && restoreHint && (
            <div className="p-3 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] space-y-2 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                  {language === 'hi'
                    ? 'अकाउंट-आधारित डेटा रिकवरी'
                    : language === 'ne'
                    ? 'खाता-आधारित डेटा रिकभरी'
                    : 'Account-Based Data Recovery'}
                </span>
                <span className="text-[10px] font-bold text-[#155EEF] dark:text-[#93C5FD] tabular-nums">
                  {cloudFootprintBytes > 0 ? `${Math.max(1, Math.round(cloudFootprintBytes / 1024))} KB` : '0 KB'}
                </span>
              </div>
              <p className="text-[10px] text-[#667085] dark:text-[#94A3B8]">
                {sanitizeUserFacingMessage(restoreHint, 'Sign in with the same Google Account to recover your saved records.', language)}
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={isSyncBusy || isRestoring}
                  onClick={async () => {
                    if (!connectedUser?.uid) return;
                    setIsSyncBusy(true);
                    try {
                      const res = await syncEngine.restoreOrMergeFromCloud(connectedUser.uid, 'merge');
                      showToast(sanitizeUserFacingMessage(res.message, 'Your records have been merged.', language));
                      await syncUiCloudState(connectedUser);
                      onDataRestored?.();
                    } finally {
                      setIsSyncBusy(false);
                    }
                  }}
                  className="flex-1 min-h-[34px] px-2.5 rounded-lg bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] font-bold text-[11px] cursor-pointer disabled:opacity-50"
                >
                  {language === 'hi' ? 'अकाउंट डेटा मिलाएँ' : 'Merge Account Records'}
                </button>
                <button
                  type="button"
                  disabled={isSyncBusy || isRestoring}
                  onClick={async () => {
                    if (!connectedUser?.uid) return;
                    setIsSyncBusy(true);
                    try {
                      const res = await syncEngine.restoreOrMergeFromCloud(connectedUser.uid, 'restore');
                      showToast(sanitizeUserFacingMessage(res.message, 'Your data has been restored.', language));
                      await syncUiCloudState(connectedUser);
                      onDataRestored?.();
                    } finally {
                      setIsSyncBusy(false);
                    }
                  }}
                  className="flex-1 min-h-[34px] px-2.5 rounded-lg bg-[#155EEF] text-white font-bold text-[11px] cursor-pointer disabled:opacity-50"
                >
                  {language === 'hi' ? 'अपना डेटा रीस्टोर करें' : 'Restore Your Data'}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Restore Confirmation Modal Dialog */}
        {restoreTarget && (
          <div className="absolute inset-0 z-20 bg-black/70 flex items-center justify-center p-4">
            <div className="w-full max-w-sm bg-white dark:bg-[#111B2E] rounded-2xl p-5 shadow-2xl space-y-4 border border-[#E4EAF2] dark:border-[#22314F]">
              <div className="w-11 h-11 rounded-xl bg-amber-100 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 flex items-center justify-center mx-auto">
                <AlertTriangle className="w-6 h-6" />
              </div>

              <div className="text-center space-y-1">
                <h4 className="font-extrabold text-sm text-[#172B4D] dark:text-[#EFF4FB]">
                  {language === 'ne' ? 'के तपाईं यो ब्याकअप रिस्टोर गर्न चाहनुहुन्छ?' : 'Confirm Data Restore?'}
                </h4>
                <p className="text-xs text-[#667085] dark:text-[#94A3B8]">
                  {language === 'ne'
                    ? 'यसले हालका रेकर्डहरूलाई यस ब्याकअपको तथ्यांकसँग सिंक गर्नेछ।'
                    : 'This will restore all records, customers, and milk ledgers from this backup.'}
                </p>
                <div className="p-2.5 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] mt-2 tabular-nums">
                  मिति: {restoreTarget.metadata?.bsDate || restoreTarget.name}
                </div>
              </div>

              {isRestoring ? (
                <div className="space-y-2 py-2">
                  <div className="flex items-center justify-between text-xs font-bold text-[#155EEF] dark:text-[#93C5FD] tabular-nums">
                    <span>{restoreStep}</span>
                    <span>{restoreProgress}%</span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-[#EEF2F7] dark:bg-[#22314F] overflow-hidden">
                    <div
                      className="h-full bg-[#155EEF] dark:bg-[#2563EB] transition-all duration-300"
                      style={{ width: `${restoreProgress}%` }}
                    />
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2 pt-2">
                  <button
                    onClick={() => setRestoreTarget(null)}
                    className="flex-1 py-2.5 min-h-[40px] rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] hover:bg-[#EEF2F7] text-[#667085] dark:text-[#94A3B8] font-bold text-xs transition cursor-pointer"
                  >
                    {language === 'ne' ? 'रद्द गर्नुहोस्' : 'Cancel'}
                  </button>
                  <button
                    onClick={handleConfirmRestore}
                    className="flex-1 py-2.5 min-h-[40px] rounded-xl bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] dark:hover:bg-[#1D4ED8] active:scale-95 text-white font-bold text-xs transition cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <span>{language === 'ne' ? 'हो, रिस्टोर गर्नुहोस्' : 'Yes, Restore Now'}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Delete Backup Confirmation Dialog */}
        {deleteTarget && (
          <div className="absolute inset-0 z-20 bg-black/70 flex items-center justify-center p-4">
            <div className="w-full max-w-sm bg-white dark:bg-[#111B2E] rounded-2xl p-5 shadow-2xl space-y-4 border border-[#E4EAF2] dark:border-[#22314F]">
              <div className="w-11 h-11 rounded-xl bg-rose-100 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 flex items-center justify-center mx-auto">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="text-center space-y-1">
                <h4 className="font-extrabold text-sm text-[#172B4D] dark:text-[#EFF4FB]">
                  {language === 'ne' ? 'ब्याकअप फाइल मेटाउनुहुन्छ?' : 'Delete Cloud Backup?'}
                </h4>
                <p className="text-xs text-[#667085] dark:text-[#94A3B8]">
                  {language === 'ne'
                    ? 'के तपाईं यो ब्याकअप फाइल आफ्नो खाताबाट मेटाउन चाहनुहुन्छ?'
                    : 'Remove this backup snapshot from your account cloud storage?'}
                </p>
              </div>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setDeleteTarget(null)}
                  className="flex-1 py-2.5 min-h-[40px] rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] text-[#667085] dark:text-[#94A3B8] font-bold text-xs cursor-pointer"
                >
                  {language === 'ne' ? 'रद्द गर्नुहोस्' : 'Cancel'}
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDeleteBackup}
                  className="flex-1 py-2.5 min-h-[40px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs cursor-pointer"
                >
                  {language === 'ne' ? 'हो, मेटाउनुहोस्' : 'Delete Backup'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="p-4 bg-[#F7F9FC] dark:bg-[#17243D] border-t border-[#E4EAF2] dark:border-[#22314F] flex items-center justify-between select-none">
          <div className="flex items-center gap-1.5 text-[11px] text-[#667085] dark:text-[#94A3B8] font-medium">
            <Lock className="w-3.5 h-3.5 text-[#155EEF] dark:text-[#93C5FD]" />
            <span>Private Google Account Backup</span>
          </div>

          <button
            onClick={() => {
              playTapSound();
              onClose();
            }}
            className="py-2 px-5 min-h-[38px] rounded-xl bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] hover:bg-[#EEF2F7] dark:hover:bg-[#1E2E4E] active:scale-95 text-[#172B4D] dark:text-[#EFF4FB] font-bold text-xs transition cursor-pointer"
          >
            {language === 'ne' ? 'बन्द गर्नुहोस्' : 'Close'}
          </button>
        </div>
      </div>
    </div>
  );
};
