/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Date Save & Account (Firebase Cloud Backup & Restore Modal)
 * Stores encrypted/authenticated per-UID snapshots in MY Firebase Storage + Firestore.
 */

import React, { useState, useEffect } from 'react';
import {
  X,
  Cloud,
  CloudUpload,
  CloudDownload,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  RefreshCw,
  Clock,
  HardDrive,
  Users,
  Milk,
  Receipt,
  User,
  Download,
  HardDriveDownload,
  Upload,
} from 'lucide-react';
import { Language, SyncStatusSummary } from '../types';
import { playTapSound, playSuccessSound } from '../utils/audio';
import {
  googleDriveBackupEngine,
  BackupMetadata,
} from '../utils/googleDriveBackupEngine';
import { cloudBackupManager } from '../utils/cloudBackupManager';
import { syncEngine } from '../firebase/syncEngine';
import { UninstallProtectionBanner } from './UninstallProtectionBanner';
import { sanitizeUserFacingMessage } from '../utils/errorSystem';
import { getUserSyncPresentation } from '../utils/syncStatusLabels';

interface DateSaveAccountModalProps {
  isOpen: boolean;
  onClose: () => void;
  language: Language;
  showToast: (msg: string) => void;
  onDataRestored?: () => void;
}

export const DateSaveAccountModal: React.FC<DateSaveAccountModalProps> = ({
  isOpen,
  onClose,
  language,
  showToast,
  onDataRestored,
}) => {
  const [connectedUser, setConnectedUser] = useState(
    googleDriveBackupEngine.getConnectedUser()
  );
  const [backups, setBackups] = useState<BackupMetadata[]>([]);
  const [isLoadingList, setIsLoadingList] = useState(false);

  // Backup & Restore State
  const [isBackingUp, setIsBackingUp] = useState(false);
  const [backupProgress, setBackupProgress] = useState(0);
  const [backupStatusMessage, setBackupStatusMessage] = useState('');
  const [lastSavedBackup, setLastSavedBackup] = useState<BackupMetadata | null>(null);

  const [isRestoring, setIsRestoring] = useState(false);
  const [restoreProgress, setRestoreProgress] = useState(0);
  const [restoreStatusMessage, setRestoreStatusMessage] = useState('');
  const [confirmRestoreItem, setConfirmRestoreItem] = useState<BackupMetadata | null>(null);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isExportingLocal, setIsExportingLocal] = useState(false);
  const [isSyncBusy, setIsSyncBusy] = useState(false);
  const [cloudFootprintBytes, setCloudFootprintBytes] = useState(0);
  const [restoreHint, setRestoreHint] = useState<string | null>(null);
  const [syncSummary, setSyncSummary] = useState<SyncStatusSummary>(() =>
    syncEngine.getStatusSummary(googleDriveBackupEngine.getConnectedUser()?.uid || null)
  );
  const encryptedFileInputRef = React.useRef<HTMLInputElement>(null);

  const refreshCloudState = async () => {
    const user = googleDriveBackupEngine.getConnectedUser();
    setConnectedUser(user);
    if (user?.uid) {
      const inspected = await syncEngine.inspectAndPrepareRemoteRestore(user.uid);
      setCloudFootprintBytes(inspected.backupSizeBytes);
      setRestoreHint(inspected.restoreMessage);
    } else {
      setCloudFootprintBytes(0);
      setRestoreHint(null);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    void refreshCloudState();
    const user = googleDriveBackupEngine.getConnectedUser();
    if (user && googleDriveBackupEngine.isConnected()) {
      void loadBackupsList();
    }
    const unsub = cloudBackupManager.subscribe(() => {
      void refreshCloudState();
    });
    const unsubSync = syncEngine.subscribeSummary((next) => setSyncSummary(next));
    return () => {
      unsub();
      unsubSync();
    };
  }, [isOpen]);

  const loadBackupsList = async () => {
    setIsLoadingList(true);
    setErrorMessage(null);
    try {
      const list = await googleDriveBackupEngine.listBackups();
      setBackups(list);
    } catch (err: any) {
      console.warn('Could not load account backup list:', err);
      setErrorMessage(
        sanitizeUserFacingMessage(
          err?.message,
          language === 'hi'
            ? 'आपके Google Account से बैकअप सूची लोड नहीं हो पाई।'
            : language === 'ne'
            ? 'तपाईंको Google खाताबाट ब्याकअप सूची लोड हुन सकेन।'
            : 'Could not load backups from your Google Account.',
          language
        )
      );
    } finally {
      setIsLoadingList(false);
    }
  };

  if (!isOpen) return null;

  const syncPresentation = getUserSyncPresentation(syncSummary, language);
  const lastSyncFormatted = syncSummary.lastSyncedAt
    ? new Date(syncSummary.lastSyncedAt).toLocaleString()
    : null;

  const handleSaveNow = async () => {
    if (isBackingUp || isRestoring) return;
    playTapSound();
    if (!connectedUser) {
      setErrorMessage(
        language === 'hi'
          ? 'ब्याकअप के लिए पहले अपने Google Account से साइन इन करें।'
          : language === 'ne'
          ? 'ब्याकअपको लागि पहिले आफ्नो Google खाताबाट लगइन गर्नुहोस्।'
          : 'Please sign in with your Google Account first to save backups.'
      );
      return;
    }

    setIsBackingUp(true);
    setBackupProgress(5);
    setBackupStatusMessage(
      language === 'hi'
        ? 'Google Account बैकअप तैयार हो रहा है...'
        : language === 'ne'
        ? 'Google खाता ब्याकअप तयार हुँदैछ...'
        : 'Preparing Google Account backup...'
    );
    setErrorMessage(null);

    try {
      const result = await googleDriveBackupEngine.createBackup((percent, message) => {
        setBackupProgress(percent);
        setBackupStatusMessage(message);
      });
      playSuccessSound();
      setLastSavedBackup(result);
      showToast(
        language === 'hi'
          ? 'आपका डेटा Google Account में सुरक्षित रूप से सेव हो गया!'
          : language === 'ne'
          ? 'तपाईंको Google खातामा ब्याकअप सुरक्षित भयो!'
          : 'Backup saved to your Google Account successfully!'
      );
      await loadBackupsList();
      await refreshCloudState();
    } catch (err: any) {
      console.error('Backup error:', err);
      setErrorMessage(
        sanitizeUserFacingMessage(
          err?.message,
          language === 'hi'
            ? 'Google Account में बैकअप सेव नहीं हो पाया। कृपया दोबारा प्रयास करें।'
            : 'Backup could not be saved to your Google Account. Please try again.',
          language
        )
      );
    } finally {
      setIsBackingUp(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!confirmRestoreItem) return;
    playTapSound();
    const itemToRestore = confirmRestoreItem;
    setConfirmRestoreItem(null);
    setIsRestoring(true);
    setRestoreProgress(10);
    setRestoreStatusMessage(
      language === 'hi'
        ? 'आपके Google Account से जुड़ा जा रहा है...'
        : language === 'ne'
        ? 'तपाईंको Google खातामा जोडिँदैछ...'
        : 'Connecting to your Google Account...'
    );
    setErrorMessage(null);

    try {
      await googleDriveBackupEngine.restoreBackup(itemToRestore.id, (percent, message) => {
        setRestoreProgress(percent);
        setRestoreStatusMessage(message);
      });
      playSuccessSound();
      showToast(
        language === 'hi'
          ? 'सभी रिकॉर्ड सफलतापूर्वक वापस आ गए!'
          : language === 'ne'
          ? 'सबै रेकर्डहरू सफलतापूर्वक रिस्टोर गरियो!'
          : 'All records restored successfully!'
      );
      if (onDataRestored) {
        onDataRestored();
      }
    } catch (err: any) {
      console.error('Restore error:', err);
      setErrorMessage(
        sanitizeUserFacingMessage(
          err?.message,
          language === 'hi'
            ? 'बैकअप रीस्टोर नहीं हो पाया। कृपया दोबारा प्रयास करें।'
            : 'Could not restore backup. Please try again.',
          language
        )
      );
    } finally {
      setIsRestoring(false);
    }
  };

  const handleLocalExport = async () => {
    if (!connectedUser || isExportingLocal) return;
    playTapSound();
    setErrorMessage(null);
    setIsExportingLocal(true);
    try {
      const exported = await googleDriveBackupEngine.exportVisibleFolderBackup();
      playSuccessSound();
      showToast(
        language === 'hi'
          ? `बैकअप फ़ाइल "${exported.fileName}" आपके फोन में सेव हो गई!`
          : language === 'ne'
          ? `ब्याकअप फाइल "${exported.fileName}" डिभाइसमा डाउनलोड भयो!`
          : `Backup file "${exported.fileName}" saved to your device!`
      );
    } catch (err: any) {
      setErrorMessage(
        sanitizeUserFacingMessage(err?.message, 'Could not save backup file to device.', language)
      );
    } finally {
      setIsExportingLocal(false);
    }
  };

  const handleEncryptedPendingExport = async () => {
    if (!connectedUser || isExportingLocal) return;
    playTapSound();
    setErrorMessage(null);
    setIsExportingLocal(true);
    try {
      const exported = await googleDriveBackupEngine.exportEncryptedPendingBackup(connectedUser.uid);
      playSuccessSound();
      showToast(
        language === 'hi'
          ? `सुरक्षित बैकअप फ़ाइल सेव हो गई (${exported.pendingRecordCount} नए रिकॉर्ड शामिल)।`
          : `Protected backup file saved (${exported.pendingRecordCount} pending record(s) included).`
      );
    } catch (err: any) {
      setErrorMessage(
        sanitizeUserFacingMessage(err?.message, 'Could not save protected backup file.', language)
      );
    } finally {
      setIsExportingLocal(false);
    }
  };

  const handleEncryptedPendingImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !connectedUser) return;
    setErrorMessage(null);
    setIsRestoring(true);
    setRestoreProgress(40);
    setRestoreStatusMessage(
      language === 'hi'
        ? 'बैकअप फ़ाइल की जाँच और रीस्टोर जारी है...'
        : language === 'ne'
        ? 'ब्याकअप फाइल जाँच र रिस्टोर हुँदैछ...'
        : 'Checking backup file and restoring your records...'
    );
    try {
      const text = await file.text();
      const res = await googleDriveBackupEngine.verifyAndImportEncryptedBackup(text, connectedUser.uid);
      setRestoreProgress(100);
      playSuccessSound();
      showToast(
        language === 'hi'
          ? `${res.roomRecordsRestored} रिकॉर्ड सफलतापूर्वक रीस्टोर हो गए।`
          : `Restored ${res.roomRecordsRestored} record(s) cleanly.`
      );
      onDataRestored?.();
    } catch (err: any) {
      setErrorMessage(
        sanitizeUserFacingMessage(
          err?.message,
          language === 'hi'
            ? 'यह बैकअप फ़ाइल इस Google Account के साथ रीस्टोर नहीं हो सकी।'
            : 'Could not restore this backup file for your Google Account.',
          language
        )
      );
    } finally {
      setIsRestoring(false);
    }
  };

  const handleRetrySyncFromBanner = async () => {
    if (!connectedUser?.uid || isSyncBusy) return;
    setIsSyncBusy(true);
    try {
      await syncEngine.flushPendingQueue(connectedUser.uid);
      await refreshCloudState();
      const latestSummary = syncEngine.getStatusSummary(connectedUser.uid);
      if (latestSummary.failed > 0) {
        showToast(
          language === 'hi'
            ? 'सिंक पूरा नहीं हुआ, दोबारा प्रयास जारी है'
            : 'Sync could not finish yet — retrying automatically'
        );
      } else {
        showToast(
          language === 'hi'
            ? 'आपका डेटा सिंक हो गया है'
            : 'Your data is synced with your Google Account.'
        );
      }
    } finally {
      setIsSyncBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 select-none">
      <div className="relative w-full max-w-lg bg-white dark:bg-[#111B2E] rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh] border border-[#E4EAF2] dark:border-[#22314F]">
        {/* Header */}
        <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white p-5 flex items-start justify-between relative border-b border-[#0E2654] dark:border-[#1E325C]">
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
                    : 'Google Account Backup & Restore'}
                </h3>
                <span className="text-[10px] bg-white/15 text-[#DBEAFE] font-bold px-2 py-0.5 rounded uppercase border border-white/20">
                  {language === 'hi' ? 'ऑटोमैटिक सिंक' : 'Automatic Data Sync'}
                </span>
              </div>
              <p className="text-xs text-[#CBD8F5] font-medium mt-0.5">
                {language === 'hi'
                  ? 'आपका डेटा आपके Google Account के साथ सुरक्षित रूप से सेव और सिंक होता है'
                  : language === 'ne'
                  ? 'तपाईंको डेटा तपाईंको व्यक्तिगत Google खातामा सुरक्षित र सिङ्क हुन्छ'
                  : 'Your data is securely saved and synced with your Google Account'}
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

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 text-xs text-[#172B4D] dark:text-[#EFF4FB]">
          {/* Section 1: Authenticated Account Box */}
          <div className="p-4 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#667085] dark:text-[#94A3B8] flex items-center gap-1.5">
                <User className="w-3.5 h-3.5" />
                <span>
                  {language === 'ne' ? 'प्रमाणित Google खाता' : 'Connected Google Account'}
                </span>
              </span>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                  connectedUser
                    ? 'bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] border-[#C7D7FE] dark:border-[#23417A]'
                    : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/60'
                }`}
              >
                {connectedUser ? 'CONNECTED' : 'SIGN IN REQUIRED'}
              </span>
            </div>

            {connectedUser ? (
              <div className="p-3 bg-white dark:bg-[#111B2E] rounded-xl border border-[#E4EAF2] dark:border-[#22314F] flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-full bg-[#155EEF] dark:bg-[#2563EB] text-white font-bold flex items-center justify-center overflow-hidden flex-shrink-0 border border-[#C7D7FE] dark:border-[#23417A]">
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
                <div className="min-w-0 flex-1">
                  <p className="font-extrabold text-[#172B4D] dark:text-[#EFF4FB] text-xs truncate">
                    {connectedUser.displayName}
                  </p>
                  <p className="text-[11px] text-[#155EEF] dark:text-[#93C5FD] truncate font-semibold">
                    {connectedUser.email || connectedUser.displayName}
                  </p>
                  <p className="text-[10px] text-[#667085] dark:text-[#94A3B8] truncate">
                    {syncPresentation.statusMessage}
                    {lastSyncFormatted ? ` • ${language === 'hi' ? 'अंतिम सफल सिंक' : 'Last Successful Sync'}: ${lastSyncFormatted}` : ''}
                  </p>
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-[#667085] dark:text-[#94A3B8] leading-relaxed font-medium">
                {language === 'ne'
                  ? 'प्रोफाइल र सेटिङबाट आफ्नो Google खाता लगइन गर्नुहोस्। ब्याकअप सिधै तपाईंको निजी खातामा सुरक्षित हुन्छ।'
                  : 'Sign in with Google, Phone, or Email from the Login screen. All backups stay safely synced with your personal account.'}
              </p>
            )}
          </div>

          {connectedUser && (
            <UninstallProtectionBanner
              summary={syncSummary}
              language={language}
              user={{
                uid: connectedUser.uid,
                name: connectedUser.displayName,
                email: connectedUser.email,
                photoURL: connectedUser.photoURL,
                provider: 'google.com',
                isGuest: false,
                createdAt: '',
                lastLogin: '',
                accountStatus: 'active',
              }}
              onRetrySync={handleRetrySyncFromBanner}
              onCreateBackup={handleEncryptedPendingExport}
              isSyncing={isSyncBusy}
              isBackingUp={isExportingLocal}
              compact
            />
          )}

          {/* Section 2: "Save Now" Action Box */}
          <div className="p-4 rounded-xl bg-[#EFF4FF] dark:bg-[#162B52] border border-[#C7D7FE] dark:border-[#23417A] space-y-3">
            <div>
              <h4 className="font-extrabold text-[#172B4D] dark:text-[#EFF4FB] text-xs flex items-center gap-1.5">
                <CloudUpload className="w-4 h-4 text-[#155EEF] dark:text-[#93C5FD]" />
                <span>
                  {language === 'hi'
                    ? 'Google Account बैकअप (अभी सेव करें)'
                    : language === 'ne'
                    ? 'Google खाता ब्याकअप (Save Now)'
                    : 'Google Account Backup (Save Now)'}
                </span>
              </h4>
              <p className="text-[10px] text-[#667085] dark:text-[#CBD8F5] mt-0.5">
                {language === 'hi'
                  ? 'दूध हिसाब, ग्राहक विवरण, भुगतान, रसीद और दुकान के सभी रिकॉर्ड आपके Google Account में सुरक्षित रहते हैं।'
                  : language === 'ne'
                  ? 'दूध हिसाब, ग्राहक विवरण, भुक्तानी, रसिद र पसलका सबै रेकर्ड तपाईंको Google खातामा सुरक्षित हुन्छ।'
                  : 'All milk ledgers, customers, payments, receipts, and shop records stay safely backed up with your Google Account.'}
              </p>
            </div>

            {isBackingUp && (
              <div className="p-3 bg-white dark:bg-[#111B2E] rounded-xl border border-[#C7D7FE] dark:border-[#23417A] space-y-2">
                <div className="flex items-center justify-between text-[11px] font-bold text-[#155EEF] dark:text-[#93C5FD] tabular-nums">
                  <span>{backupStatusMessage}</span>
                  <span>{backupProgress}%</span>
                </div>
                <div className="w-full h-2 rounded-full bg-[#EEF2F7] dark:bg-[#22314F] overflow-hidden">
                  <div
                    className="h-full bg-[#155EEF] dark:bg-[#2563EB] transition-all duration-300 rounded-full"
                    style={{ width: `${backupProgress}%` }}
                  />
                </div>
              </div>
            )}

            {errorMessage && (
              <div className="p-3 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50 rounded-xl text-rose-700 dark:text-rose-300 text-[11px] flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 flex-shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="font-bold">{language === 'hi' ? 'सूचना:' : language === 'ne' ? 'सूचना:' : 'Notice:'}</p>
                  <p>{errorMessage}</p>
                </div>
              </div>
            )}

            {lastSavedBackup && !isBackingUp && (
              <div className="p-3 bg-white dark:bg-[#111B2E] border border-[#C7D7FE] dark:border-[#23417A] rounded-xl text-[#172B4D] dark:text-[#EFF4FB] text-[11px] space-y-1.5">
                <div className="flex items-center gap-1.5 font-extrabold text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {language === 'hi'
                      ? 'आपका बैकअप Google Account में सुरक्षित हो गया'
                      : language === 'ne'
                      ? 'ब्याकअप Google खातामा सुरक्षित भयो'
                      : 'Backup Saved to Your Google Account'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10px] text-[#667085] dark:text-[#94A3B8] font-medium tabular-nums">
                  <p>• {language === 'hi' ? 'तारीख' : 'मिति'}: {lastSavedBackup.bsDate}</p>
                  <p>• {language === 'hi' ? 'आकार' : 'साइज'}: {Math.max(1, Math.round(lastSavedBackup.sizeBytes / 1024))} KB</p>
                  <p>• ग्राहक: {lastSavedBackup.recordCounts.customers}</p>
                  <p>• दूध रेकर्ड: {lastSavedBackup.recordCounts.milkDailyRecords}</p>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={handleSaveNow}
              disabled={isBackingUp || isRestoring || !connectedUser}
              className="w-full py-3 px-4 min-h-[44px] rounded-xl bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] dark:hover:bg-[#1D4ED8] active:scale-98 text-white font-bold text-xs transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <CloudUpload className="w-4 h-4" />
              <span>
                {isBackingUp
                  ? language === 'hi'
                    ? 'बैकअप हो रहा है...'
                    : 'ब्याकअप हुँदैछ...'
                  : language === 'hi'
                  ? 'अभी Google Account में बैकअप करें'
                  : language === 'ne'
                  ? 'अहिले Google खातामा ब्याकअप गर्नुहोस् (Save Now)'
                  : 'Save Now to Google Account'}
              </span>
            </button>

            {connectedUser && (
              <div className="space-y-2">
                <input
                  ref={encryptedFileInputRef}
                  type="file"
                  accept=".json,application/json"
                  onChange={handleEncryptedPendingImport}
                  className="hidden"
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handleEncryptedPendingExport}
                    disabled={isBackingUp || isRestoring || isExportingLocal}
                    className="py-2.5 px-3 min-h-[40px] rounded-xl bg-white dark:bg-[#111B2E] border border-[#C7D7FE] dark:border-[#23417A] hover:bg-[#F7F9FC] dark:hover:bg-[#1E2E4E] text-[#155EEF] dark:text-[#93C5FD] font-bold text-[11px] transition flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <HardDriveDownload className="w-4 h-4 shrink-0" />
                    <span>{language === 'hi' ? 'फ़ोन में सुरक्षित बैकअप सेव करें' : 'Save Protected Backup File'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => encryptedFileInputRef.current?.click()}
                    disabled={isBackingUp || isRestoring || isExportingLocal}
                    className="py-2.5 px-3 min-h-[40px] rounded-xl bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] hover:bg-[#F7F9FC] dark:hover:bg-[#1E2E4E] text-[#172B4D] dark:text-[#EFF4FB] font-bold text-[11px] transition flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Upload className="w-4 h-4 shrink-0 text-[#155EEF]" />
                    <span>{language === 'hi' ? 'बैकअप फ़ाइल से रीस्टोर करें' : 'Restore From Backup File'}</span>
                  </button>
                </div>
                <button
                  type="button"
                  onClick={handleLocalExport}
                  disabled={isBackingUp || isRestoring || isExportingLocal}
                  className="w-full py-2.5 px-4 min-h-[40px] rounded-xl bg-white dark:bg-[#111B2E] border border-[#C7D7FE] dark:border-[#23417A] hover:bg-[#F7F9FC] dark:hover:bg-[#1E2E4E] text-[#155EEF] dark:text-[#93C5FD] font-bold text-[11px] transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>
                    {isExportingLocal
                      ? language === 'hi'
                        ? 'बैकअप फ़ाइल तैयार हो रही है...'
                        : 'Preparing Backup File...'
                      : language === 'hi'
                      ? 'डिवाइस में बैकअप कॉपी डाउनलोड करें'
                      : language === 'ne'
                      ? 'डिभाइसमा ब्याकअप फाइल डाउनलोड गर्नुहोस्'
                      : 'Download Backup Copy to Device'}
                  </span>
                </button>
              </div>
            )}
          </div>

          {/* Section 3: Restore Progress */}
          {isRestoring && (
            <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 space-y-2">
              <div className="flex items-center justify-between text-xs font-extrabold text-amber-900 dark:text-amber-300 tabular-nums">
                <span className="flex items-center gap-1.5">
                  <RefreshCw className="w-4 h-4 animate-spin text-amber-700 dark:text-amber-400" />
                  <span>{restoreStatusMessage}</span>
                </span>
                <span>{restoreProgress}%</span>
              </div>
              <div className="w-full h-2 rounded-full bg-amber-100 dark:bg-amber-900/40 overflow-hidden">
                <div
                  className="h-full bg-amber-600 transition-all duration-300 rounded-full"
                  style={{ width: `${restoreProgress}%` }}
                />
              </div>
            </div>
          )}

          {/* Section 4: Backup History & Restore List */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="font-extrabold text-[#172B4D] dark:text-[#EFF4FB] text-xs flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-[#667085] dark:text-[#94A3B8]" />
                <span>
                  {language === 'ne'
                    ? 'ब्याकअप इतिहास र रिस्टोर (Latest 10 Versions)'
                    : 'Backup History & Restore (Latest 10 Versions)'}
                </span>
              </h4>
              <button
                onClick={loadBackupsList}
                disabled={isLoadingList || !connectedUser}
                className="text-[11px] text-[#155EEF] dark:text-[#93C5FD] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${isLoadingList ? 'animate-spin' : ''}`} />
                <span>रिफ्रेस</span>
              </button>
            </div>

            {isLoadingList ? (
              <div className="p-6 text-center text-[#667085] dark:text-[#94A3B8] space-y-1">
                <RefreshCw className="w-6 h-6 animate-spin mx-auto text-[#155EEF] dark:text-[#93C5FD]" />
                <p className="text-[11px]">Google खाताबाट ब्याकअप खोज्दैछ...</p>
              </div>
            ) : backups.length === 0 ? (
              <div className="p-5 text-center bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] rounded-xl text-[#667085] dark:text-[#94A3B8] space-y-1">
                <HardDrive className="w-6 h-6 mx-auto text-[#667085] dark:text-[#94A3B8]" />
                <p className="font-bold text-xs text-[#172B4D] dark:text-[#EFF4FB]">कुनै ब्याकअप भेटिएन</p>
                <p className="text-[10px]">
                  माथिको <strong>"Save Now"</strong> थिचेर पहिलो Google खाता क्लाउड ब्याकअप बनाउनुहोस्।
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {backups.map((bak, index) => {
                  const dateObj = new Date(bak.createdAt);
                  const formattedTime = dateObj.toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  });
                  const formattedDate = dateObj.toLocaleDateString();

                  return (
                    <div
                      key={bak.id}
                      className="p-3 bg-white dark:bg-[#17243D] rounded-xl border border-[#E4EAF2] dark:border-[#22314F] hover:border-[#155EEF] dark:hover:border-[#3B82F6] transition space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap tabular-nums">
                            <span className="font-bold text-[#172B4D] dark:text-[#EFF4FB] text-xs">
                              {bak.bsDate ? `वि.सं. ${bak.bsDate}` : formattedDate}
                            </span>
                            <span className="text-[10px] text-[#667085] dark:text-[#94A3B8] font-medium">
                              ({formattedTime})
                            </span>
                            {index === 0 && (
                              <span className="text-[9px] bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] border border-[#C7D7FE] dark:border-[#23417A] font-bold px-1.5 py-0.5 rounded">
                                LATEST
                              </span>
                            )}
                          </div>
                          <p className="text-[10px] text-[#667085] dark:text-[#94A3B8] truncate mt-0.5 tabular-nums">
                            {language === 'hi' ? 'Google Account बैकअप' : 'Google Account Backup'} • {Math.max(1, Math.round(bak.sizeBytes / 1024))} KB
                          </p>
                        </div>

                        <button
                          onClick={() => setConfirmRestoreItem(bak)}
                          disabled={isRestoring || isBackingUp}
                          className="py-1.5 px-3 min-h-[34px] rounded-lg bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] dark:hover:bg-[#1D4ED8] active:scale-95 text-white font-bold text-xs transition flex items-center gap-1 cursor-pointer flex-shrink-0 disabled:opacity-50"
                        >
                          <CloudDownload className="w-3.5 h-3.5" />
                          <span>{language === 'hi' ? 'रीस्टोर' : language === 'ne' ? 'रिस्टोर' : 'Restore'}</span>
                        </button>
                      </div>

                      <div className="flex items-center gap-2 pt-1.5 border-t border-[#E4EAF2] dark:border-[#22314F] text-[10px] text-[#667085] dark:text-[#94A3B8] flex-wrap tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <Users className="w-3 h-3 text-[#155EEF] dark:text-[#93C5FD]" />
                          <strong>{bak.recordCounts.customers}</strong> ग्राहक
                        </span>
                        <span>•</span>
                        <span className="inline-flex items-center gap-1">
                          <Milk className="w-3 h-3 text-[#155EEF] dark:text-[#93C5FD]" />
                          <strong>{bak.recordCounts.milkDailyRecords}</strong> दूध रेकर्ड
                        </span>
                        <span>•</span>
                        <span className="inline-flex items-center gap-1">
                          <Receipt className="w-3 h-3 text-[#155EEF] dark:text-[#93C5FD]" />
                          <strong>{bak.recordCounts.bills}</strong> बिल
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Section 5: Account-Based Data Recovery */}
          {connectedUser && restoreHint && (
            <div className="p-3.5 bg-[#F7F9FC] dark:bg-[#17243D] rounded-xl border border-[#E4EAF2] dark:border-[#22314F] space-y-2 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                  {language === 'hi'
                    ? 'अकाउंट-आधारित डेटा रिकवरी'
                    : language === 'ne'
                    ? 'खाता-आधारित डेटा रिकभरी'
                    : 'Account-Based Data Recovery'}
                </span>
                <span className="text-[10px] font-bold text-[#155EEF] dark:text-[#93C5FD] tabular-nums">
                  {cloudFootprintBytes > 0 ? `${Math.max(1, Math.round(cloudFootprintBytes / 1024))} KB` : syncPresentation.badgeLabel}
                </span>
              </div>
              <p className="text-[10px] text-[#667085] dark:text-[#94A3B8]">
                {sanitizeUserFacingMessage(restoreHint, syncPresentation.detailMessage, language)}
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
                      showToast(sanitizeUserFacingMessage(res.message, 'Your Google Account records have been merged.', language));
                      await refreshCloudState();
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
                      showToast(sanitizeUserFacingMessage(res.message, 'Your data has been restored from your Google Account.', language));
                      await refreshCloudState();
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

          {/* Section 6: Security Reassurance Info Banner */}
          <div className="p-3.5 bg-[#F7F9FC] dark:bg-[#17243D] rounded-xl border border-[#E4EAF2] dark:border-[#22314F] text-[11px] text-[#667085] dark:text-[#94A3B8] space-y-1.5">
            <div className="flex items-center gap-1.5 font-bold text-[#172B4D] dark:text-[#EFF4FB]">
              <ShieldCheck className="w-4 h-4 text-[#155EEF] dark:text-[#93C5FD]" />
              <span>गोपनीयता तथा खाता सुरक्षा:</span>
            </div>
            <p className="leading-relaxed">
              • तपाईंको Google खाता सुरक्षित लगइन र व्यक्तिगत क्लाउड ब्याकअपको लागि प्रयोग हुन्छ।
            </p>
            <p className="leading-relaxed">
              • प्रत्येक प्रयोगकर्ताको डेटा निजी र अलग रहन्छ, अरु कसैले देख्न वा सार्न सक्दैन।
            </p>
            <p className="leading-relaxed">
              • सिस्टमले सधैं नवीनतम <strong>१० वटा ब्याकअप</strong> सुरक्षित राख्छ।
            </p>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="p-3.5 bg-[#F7F9FC] dark:bg-[#17243D] border-t border-[#E4EAF2] dark:border-[#22314F] flex items-center justify-end">
          <button
            onClick={() => {
              playTapSound();
              onClose();
            }}
            className="py-2.5 px-6 min-h-[40px] rounded-xl bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] hover:bg-[#EEF2F7] dark:hover:bg-[#1E2E4E] active:scale-95 text-[#172B4D] dark:text-[#EFF4FB] font-bold text-xs transition cursor-pointer"
          >
            बन्द गर्नुहोस् (Close)
          </button>
        </div>

        {/* Confirmation Modal for Restore */}
        {confirmRestoreItem && (
          <div className="absolute inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
            <div className="bg-white dark:bg-[#111B2E] rounded-2xl p-5 max-w-sm w-full space-y-3 shadow-2xl border border-[#E4EAF2] dark:border-[#22314F]">
              <div className="w-11 h-11 rounded-xl bg-amber-100 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 flex items-center justify-center mx-auto">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div className="text-center space-y-1">
                <h4 className="font-extrabold text-sm text-[#172B4D] dark:text-[#EFF4FB]">
                  के तपाईं यो ब्याकअप रिस्टोर गर्न निश्चित हुनुहुन्छ?
                </h4>
                <p className="text-[11px] text-[#667085] dark:text-[#94A3B8] leading-relaxed">
                  यसले तपाईंको हालको स्थानीय दूध रेकर्ड, ग्राहकहरू र पसलको खातालाई ब्याकअप मिति (
                  <strong>{confirmRestoreItem.bsDate || confirmRestoreItem.createdAt}</strong>) को डेटासँग प्रतिस्थापन गर्नेछ।
                </p>
              </div>

              <div className="p-2.5 bg-[#F7F9FC] dark:bg-[#17243D] rounded-xl border border-[#E4EAF2] dark:border-[#22314F] text-[10px] space-y-0.5 text-[#667085] dark:text-[#94A3B8] font-medium tabular-nums">
                <p>• ग्राहक संख्या: {confirmRestoreItem.recordCounts.customers}</p>
                <p>• दूध दैनिक रेकर्ड: {confirmRestoreItem.recordCounts.milkDailyRecords}</p>
                <p>• बिल संख्या: {confirmRestoreItem.recordCounts.bills}</p>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setConfirmRestoreItem(null)}
                  className="flex-1 py-2.5 min-h-[40px] rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] hover:bg-[#EEF2F7] text-[#667085] dark:text-[#94A3B8] font-bold text-xs transition cursor-pointer"
                >
                  रद्द गर्नुहोस् (Cancel)
                </button>
                <button
                  type="button"
                  onClick={handleConfirmRestore}
                  className="flex-1 py-2.5 min-h-[40px] rounded-xl bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] dark:hover:bg-[#1D4ED8] active:scale-95 text-white font-bold text-xs transition cursor-pointer"
                >
                  हो, रिस्टोर गर्नुहोस्
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
