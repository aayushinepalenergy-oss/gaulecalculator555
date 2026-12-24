/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — BACKUP & RESTORE VIEW (PART 2)
 *
 * Manages:
 * - Automatic 24-hour Cloud backup toggle, schedule & unchanged-skip status
 * - Encrypted local file backup export & SHA-256 verified import (including Version History)
 * - Cloud backups list with SHA-256 verified restore & deletion
 * - Automatic New-Phone Restore Wizard trigger/status card
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Cloud,
  CloudDownload,
  Download,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
  Wrench,
} from 'lucide-react';
import { Language, UserProfile } from '../types';
import { AutoBackupSettings, DisasterRecoveryMode, DisasterRecoveryReport, NewPhoneRestoreState } from '../utils/mdmTypes';
import { CloudBackupItem, cloudBackupManager } from '../utils/cloudBackupManager';
import {
  getLatestDisasterRecoveryReport,
  runDisasterRecovery,
} from '../utils/disasterRecovery';
import {
  detectNewPhoneRestoreOpportunity,
  getNewPhoneRestoreState,
  resetNewPhoneRestoreState,
  runNewPhoneRestoreWizard,
} from '../utils/newPhoneRestoreWizard';
import { pick5 } from '../utils/i18nHelper';
import { formatBytesCompact } from '../utils/storageMonitor';
import { localizeNumberString } from '../utils/universalTranslator';
import { playTapSound, playSuccessSound } from '../utils/audio';

interface BackupRestoreViewProps {
  language: Language;
  user?: UserProfile | null;
  onOpenNewPhoneWizard?: (state: NewPhoneRestoreState) => void;
  onBack?: () => void;
  showToast: (msg: string) => void;
}

export const BackupRestoreView: React.FC<BackupRestoreViewProps> = ({
  language,
  user,
  onOpenNewPhoneWizard,
  onBack,
  showToast,
}) => {
  const uid = user && !user.isGuest ? user.uid : '';
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [autoCfg, setAutoCfg] = useState<AutoBackupSettings>(() =>
    cloudBackupManager.getAutoBackupSettings(uid)
  );
  const [backups, setBackups] = useState<CloudBackupItem[]>([]);
  const [loadingBackups, setLoadingBackups] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [progressMsg, setProgressMsg] = useState<string | null>(null);
  const [confirmRestoreItem, setConfirmRestoreItem] = useState<CloudBackupItem | null>(null);
  const [recoveryMode, setRecoveryMode] = useState<DisasterRecoveryMode>('automatic');
  const [selectiveModules, setSelectiveModules] = useState<string[]>(['customers', 'dairy', 'byaj', 'shop']);
  const [recoveryReport, setRecoveryReport] = useState<DisasterRecoveryReport | null>(() =>
    uid ? getLatestDisasterRecoveryReport(uid) : null
  );

  const p = (en: string, hi: string, bho: string, mai: string, ne: string) =>
    pick5(language, { en, hi, bho, mai, ne }, 'BackupRestoreView');

  const loadCloudBackups = async () => {
    if (!uid) {
      setBackups([]);
      return;
    }
    setLoadingBackups(true);
    try {
      const list = await cloudBackupManager.listBackups();
      setBackups(list);
    } catch {
      setBackups([]);
    } finally {
      setLoadingBackups(false);
    }
  };

  useEffect(() => {
    setAutoCfg(cloudBackupManager.getAutoBackupSettings(uid));
    setRecoveryReport(uid ? getLatestDisasterRecoveryReport(uid) : null);
    if (uid) {
      void loadCloudBackups();
    }
    const unsub = cloudBackupManager.subscribe(() => {
      setAutoCfg(cloudBackupManager.getAutoBackupSettings(uid));
    });
    return () => {
      unsub();
    };
  }, [uid]);

  const handleRunDisasterRecovery = async () => {
    if (!uid || busyAction) return;
    playTapSound();
    setBusyAction('disaster_recovery');
    setProgressMsg(
      p(
        'Running integrity check and disaster recovery...',
        'डेटा सुरक्षा जांच और रिकवरी चल रही है...',
        'डेटा सुरक्षा जाँच आ रिकवरी चल रहल बा...',
        'डेटा सुरक्षा जाँच आ रिकवरी चलि रहल अछि...',
        'डेटा जाँच र विपद् पुनर्स्थापना हुँदैछ...'
      )
    );
    try {
      const rep = await runDisasterRecovery(uid, {
        mode: recoveryMode,
        modules: recoveryMode === 'selective_module' ? selectiveModules : undefined,
        verifyAttachmentsOnline: recoveryMode === 'attachment_recovery',
      });
      setRecoveryReport(rep);
      playSuccessSound();
      showToast(
        rep.status === 'completed'
          ? p(
              `Recovery verified cleanly (${rep.recoveredRecords} recovered, ${rep.repairedRelationships} repaired).`,
              `रिकवरी सफलतापूर्वक पूरी हुई (${rep.recoveredRecords} सुधार)।`,
              `रिकवरी पूरा भइल।`,
              `रिकवरी पूरा भेल।`,
              `पुनर्स्थापना सफलतापूर्वक पूरा भयो।`
            )
          : rep.warnings[0] || 'Recovery finished with notes.'
      );
    } catch (err: any) {
      showToast(err?.message || 'Disaster recovery failed.');
    } finally {
      setBusyAction(null);
      setProgressMsg(null);
    }
  };

  const handleToggleAutoBackup = () => {
    if (!uid) return;
    playTapSound();
    const updated = cloudBackupManager.setAutoBackupSettings(uid, {
      enabled: !autoCfg.enabled,
    });
    setAutoCfg(updated);
    showToast(
      updated.enabled
        ? p('Automatic 24h backup enabled.', '२४ घंटे वाला ऑटो बैकअप चालू हुआ।', '२४ घंटा ऑटो बैकअप चालू भइल।', '२४ घंटा ऑटो बैकअप चालू भेल।', '२४ घण्टा अटो ब्याकअप सक्रिय भयो।')
        : p('Automatic 24h backup paused.', '२४ घंटे वाला ऑटो बैकअप रोका गया।', '२४ घंटा ऑटो बैकअप रोकल गइल।', '२४ घंटा ऑटो बैकअप रोकल गेल।', '२४ घण्टा अटो ब्याकअप रोकियो।')
    );
  };

  const handleRunCloudBackupNow = async () => {
    if (!uid || busyAction) return;
    playTapSound();
    setBusyAction('upload');
    setProgressMsg(p('Creating encrypted Cloud backup...', 'क्लाउड बैकअप बनाया जा रहा है...', 'क्लाउड बैकअप बन रहल बा...', 'क्लाउड बैकअप बनि रहल अछि...', 'क्लाउड ब्याकअप बनाउँदैछ...'));
    try {
      const meta = await cloudBackupManager.uploadBackup((step) => setProgressMsg(step));
      cloudBackupManager.setAutoBackupSettings(uid, {
        lastAutoBackupAt: Date.now(),
        lastBackupId: meta.backupId,
        lastBackupStatus: 'completed',
        lastError: null,
      });
      playSuccessSound();
      await loadCloudBackups();
      showToast(p('Cloud backup saved and verified!', 'क्लाउड बैकअप सुरक्षित और सत्यापित हुआ!', 'क्लाउड बैकअप सेव आ सत्यापित भइल!', 'क्लाउड बैकअप सुरक्षित आ सत्यापित भेल!', 'क्लाउड ब्याकअप सुरक्षित र प्रमाणित भयो!'));
    } catch (err: any) {
      showToast(err?.message || 'Backup could not complete.');
    } finally {
      setBusyAction(null);
      setProgressMsg(null);
    }
  };

  const handleExportEncryptedFile = async () => {
    if (!uid || busyAction) return;
    playTapSound();
    setBusyAction('export');
    try {
      const res = await cloudBackupManager.exportEncryptedPendingBackup(uid);
      playSuccessSound();
      showToast(
        p(
          `Encrypted backup exported (${res.keysCount} keys, ${res.roomRecordCount} records).`,
          `एन्क्रिप्टेड बैकअप फाइल सेव हुई (${res.keysCount} आइटम)।`,
          `एन्क्रिप्टेड बैकअप फाइल सेव भइल।`,
          `एन्क्रिप्टेड बैकअप फाइल सुरक्षित भेल।`,
          `इन्क्रिप्टेड ब्याकअप फाइल सुरक्षित भयो।`
        )
      );
    } catch (err: any) {
      showToast(err?.message || 'Export failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleImportFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !uid) return;
    setBusyAction('import');
    try {
      const text = await file.text();
      const res = await cloudBackupManager.verifyAndImportEncryptedBackup(text, uid);
      playSuccessSound();
      showToast(
        p(
          `Verified & restored ${res.keysRestored} local items and ${res.roomRecordsRestored} records.`,
          `${res.keysRestored} आइटम और ${res.roomRecordsRestored} रिकॉर्ड सत्यापित कर वापस लाए गए।`,
          `${res.keysRestored} आइटम आ ${res.roomRecordsRestored} रिकॉर्ड वापस आ गइल।`,
          `${res.keysRestored} आइटम आ ${res.roomRecordsRestored} रिकॉर्ड वापस आबि गेल।`,
          `${res.keysRestored} वस्तु र ${res.roomRecordsRestored} रेकर्ड प्रमाणित गरी पुनर्स्थापित गरियो।`
        )
      );
    } catch (err: any) {
      showToast(err?.message || 'Could not verify backup file.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmCloudRestore = async () => {
    if (!uid || !confirmRestoreItem || busyAction) return;
    playTapSound();
    setBusyAction('restore');
    setProgressMsg(p('Verifying SHA-256 checksum & restoring...', 'बैकअप सत्यापन और रीस्टोर जारी है...', 'बैकअप जाँच आ रीस्टोर चल रहल बा...', 'बैकअप जाँच आ रीस्टोर चलि रहल अछि...', 'ब्याकअप जाँच र पुनर्स्थापना हुँदैछ...'));
    try {
      const res = await cloudBackupManager.restoreBackup(confirmRestoreItem.id, (step) =>
        setProgressMsg(step)
      );
      setConfirmRestoreItem(null);
      playSuccessSound();
      showToast(
        p(
          `Backup restored cleanly (${res.keysRestored} items).`,
          `बैकअप सुरक्षित रूप से वापस लाया गया (${res.keysRestored} आइटम)।`,
          `बैकअप सुरक्षित वापस आ गइल (${res.keysRestored} आइटम)।`,
          `बैकअप सुरक्षित वापस आबि गेल (${res.keysRestored} आइटम)।`,
          `ब्याकअप सुरक्षित रूपमा पुनर्स्थापित भयो (${res.keysRestored} वस्तु)।`
        )
      );
    } catch (err: any) {
      showToast(err?.message || 'Restore failed.');
    } finally {
      setBusyAction(null);
      setProgressMsg(null);
    }
  };

  const handleRunRestoreWizardCheck = async () => {
    if (!uid || busyAction) return;
    playTapSound();
    setBusyAction('wizard');
    try {
      resetNewPhoneRestoreState(uid);
      const detected = await detectNewPhoneRestoreOpportunity(uid);
      if (detected && onOpenNewPhoneWizard) {
        onOpenNewPhoneWizard(detected);
        return;
      }
      const existing = getNewPhoneRestoreState(uid);
      if (existing && onOpenNewPhoneWizard) {
        onOpenNewPhoneWizard(existing);
        return;
      }
      const completed = await runNewPhoneRestoreWizard(uid);
      if (onOpenNewPhoneWizard) {
        onOpenNewPhoneWizard(completed);
      } else {
        showToast(completed.message || p('Device restore complete.', 'डिवाइस रीस्टोर पूरा हुआ।', 'डिवाइस रीस्टोर पूरा भइल।', 'डिवाइस रीस्टोर पूरा भेल।', 'डिभाइस पुनर्स्थापना पूरा भयो।'));
      }
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="space-y-4 pb-6 select-none" data-testid="backup-restore-view">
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
              <ShieldCheck className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF] shrink-0" />
              <span>{p('Backup & Restore', 'बैकअप और रीस्टोर', 'बैकअप आ रीस्टोर', 'बैकअप आ रीस्टोर', 'ब्याकअप र पुनर्स्थापना')}</span>
            </h2>
            <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] truncate">
              {p(
                '24-hour automatic backup, encrypted files, and phone restore',
                '२४ घंटे ऑटो बैकअप, एन्क्रिप्टेड फाइल और नया फोन रीस्टोर',
                '२४ घंटा ऑटो बैकअप आ नया फोन रीस्टोर',
                '२४ घंटा ऑटो बैकअप आ नव फोन रीस्टोर',
                '२४ घण्टा अटो ब्याकअप र नयाँ फोन पुनर्स्थापना'
              )}
            </p>
          </div>
        </div>
      </div>

      {!uid ? (
        <div className="neu-card rounded-2xl p-4 text-xs font-semibold text-[#68758A] dark:text-[#94A3B8]">
          {p(
            'Sign in with your Google Account to enable automatic 24-hour Cloud backups and encrypted exports.',
            '२४ घंटे ऑटो बैकअप और क्लाउड रीस्टोर के लिए अपने Google Account से लॉगिन करें।',
            'ऑटो बैकअप खातिर अपना Google Account से लॉगिन करीं।',
            'ऑटो बैकअप लेल अपन Google Account सँ लॉगिन करू।',
            'अटो ब्याकअप र क्लाउड पुनर्स्थापनाको लागि Google Account बाट लगइन गर्नुहोस्।'
          )}
        </div>
      ) : (
        <>
          {progressMsg && (
            <div className="p-3 rounded-2xl neu-inset-sm flex items-center gap-2 text-xs font-bold text-[#2455C5] dark:text-[#7BA5FF]">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>{progressMsg}</span>
            </div>
          )}

          {/* Automatic 24-Hour Backup Settings */}
          <div className="neu-card rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Clock className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF] shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                    {p('Automatic 24-Hour Backup', 'ऑटोमैटिक २४-घंटे बैकअप', 'ऑटोमैटिक २४-घंटा बैकअप', 'ऑटोमैटिक २४-घंटा बैकअप', 'स्वचालित २४-घण्टा ब्याकअप')}
                  </p>
                  <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8]">
                    {p(
                      'Skips automatically when data has not changed since the last backup',
                      'डेटा न बदलने पर डुप्लिकेट बैकअप अपने आप छोड़ा जाता है',
                      'डेटा ना बदलला पर डुप्लिकेट बैकअप ना बनेला',
                      'डेटा नहि बदलला पर डुप्लिकेट बैकअप स्वतः छोड़ल जाएत अछि',
                      'डेटा परिवर्तन नभएमा नक्कल ब्याकअप स्वतः छोडिन्छ'
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                data-testid="auto-backup-toggle-btn"
                onClick={handleToggleAutoBackup}
                className={`px-3 py-1.5 rounded-xl text-xs font-extrabold cursor-pointer shrink-0 ${
                  autoCfg.enabled
                    ? 'neu-btn-blue text-white'
                    : 'neu-btn text-[#68758A] dark:text-[#94A3B8]'
                }`}
              >
                {autoCfg.enabled ? 'ON' : 'OFF'}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-[11px]">
              <div className="p-2.5 rounded-xl neu-inset-sm">
                <span className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8] block">
                  {p('Last Backup Run', 'अंतिम बैकअप समय', 'अंतिम बैकअप', 'अन्तिम बैकअप', 'अन्तिम ब्याकअप')}
                </span>
                <span className="font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                  {autoCfg.lastAutoBackupAt
                    ? new Date(autoCfg.lastAutoBackupAt).toLocaleString()
                    : p('Not yet', 'अभी नहीं', 'अभी ना', 'अखन नहि', 'अहिले छैन')}
                </span>
              </div>
              <div className="p-2.5 rounded-xl neu-inset-sm">
                <span className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8] block">
                  {p('Last Status', 'स्थिति', 'स्थिति', 'स्थिति', 'स्थिति')}
                </span>
                <span className="font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                  {autoCfg.lastBackupStatus}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => void handleRunCloudBackupNow()}
                className="min-h-[42px] px-3.5 py-2 rounded-xl neu-btn-blue text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Cloud className="w-4 h-4" />
                <span>{p('Backup to Cloud Now', 'अभी क्लाउड बैकअप लें', 'अभी क्लाउड बैकअप लीं', 'एखन क्लाउड बैकअप लिअ', 'अहिले क्लाउड ब्याकअप लिनुहोस्')}</span>
              </button>

              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => void handleRunRestoreWizardCheck()}
                className="min-h-[42px] px-3.5 py-2 rounded-xl neu-btn text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <CloudDownload className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF]" />
                <span>{p('Run Restore Wizard', 'रीस्टोर विज़ार्ड चलाएँ', 'रीस्टोर विज़ार्ड चलाईं', 'रीस्टोर विज़ार्ड चलाउ', 'पुनर्स्थापना विजार्ड चलाउनुहोस्')}</span>
              </button>
            </div>
          </div>

          {/* Encrypted Local Backup File */}
          <div className="neu-card rounded-2xl p-4 space-y-3">
            <h3 className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] uppercase tracking-wide">
              {p('Encrypted Local Backup File (.ghaulebak)', 'सुरक्षित लोकल बैकअप फाइल', 'सुरक्षित लोकल बैकअप फाइल', 'सुरक्षित लोकल बैकअप फाइल', 'सुरक्षित लोकल ब्याकअप फाइल')}
            </h3>
            <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8]">
              {p(
                'Includes all modules, offline pending edits, and Version History locked to your Google Account.',
                'इसमें आपके सभी रिकॉर्ड, ऑफलाइन बदलाव और संस्करण इतिहास सुरक्षित रहता है।',
                'एह में राउर सभे रिकॉर्ड आ बदलाव इतिहास सुरक्षित रहेला।',
                'एहि मे अहाँक सभ रिकॉर्ड आ संस्करण इतिहास सुरक्षित रहैत अछि।',
                'यसमा सबै रेकर्ड र संस्करण इतिहास तपाईंको Google Account मा सुरक्षित रहन्छ।'
              )}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => void handleExportEncryptedFile()}
                className="min-h-[42px] px-3.5 py-2 rounded-xl neu-btn text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Download className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF]" />
                <span>{p('Export Encrypted File', 'बैकअप फाइल सेव करें', 'बैकअप फाइल सेव करीं', 'बैकअप फाइल सेव करू', 'ब्याकअप फाइल सेभ गर्नुहोस्')}</span>
              </button>
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[42px] px-3.5 py-2 rounded-xl neu-btn text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Upload className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF]" />
                <span>{p('Import Encrypted File', 'बैकअप फाइल चुनें', 'बैकअप फाइल लोड करीं', 'बैकअप फाइल चुनू', 'ब्याकअप फाइल छान्नुहोस्')}</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.ghaulebak.json"
                onChange={(e) => void handleImportFileChange(e)}
                className="hidden"
              />
            </div>
          </div>

          {/* Cloud Backup History List */}
          <div className="neu-card rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] uppercase tracking-wide">
                {p('Saved Cloud Backups', 'सुरक्षित क्लाउड बैकअप', 'सेव क्लाउड बैकअप', 'सुरक्षित क्लाउड बैकअप', 'सुरक्षित क्लाउड ब्याकअप')} (
                {localizeNumberString(backups.length, language)})
              </h3>
              <button
                type="button"
                disabled={loadingBackups}
                onClick={() => void loadCloudBackups()}
                className="text-[11px] font-extrabold text-[#2455C5] dark:text-[#7BA5FF] flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className={`w-3 h-3 ${loadingBackups ? 'animate-spin' : ''}`} />
                <span>{p('Refresh', 'रिफ्रेश', 'ताजा करीं', 'रिफ्रेश', 'रिफ्रेस')}</span>
              </button>
            </div>

            {backups.length === 0 ? (
              <p className="text-xs text-[#68758A] dark:text-[#94A3B8]">
                {loadingBackups
                  ? p('Loading backups...', 'बैकअप लोड हो रहे हैं...', 'बैकअप लोड हो रहल बा...', 'बैकअप लोड भऽ रहल अछि...', 'ब्याकअप लोड हुँदैछ...')
                  : p('No Cloud backups found yet.', 'अभी कोई क्लाउड बैकअप नहीं है।', 'अभी कौनो क्लाउड बैकअप नइखे।', 'अखन कोनो क्लाउड बैकअप नहि अछि।', 'अहिलेसम्म कुनै क्लाउड ब्याकअप छैन।')}
              </p>
            ) : (
              <div className="space-y-2">
                {backups.map((item) => (
                  <div
                    key={item.id}
                    className="p-3 rounded-xl neu-inset-sm flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <span className="truncate">{item.metadata?.bsDate || item.id}</span>
                      </p>
                      <p className="text-[10px] text-[#68758A] dark:text-[#94A3B8]">
                        {new Date(item.createdTime).toLocaleString()} • {formatBytesCompact(item.size)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setConfirmRestoreItem(item)}
                        className="px-2.5 py-1.5 rounded-lg neu-btn-blue text-white text-[11px] font-extrabold cursor-pointer"
                      >
                        {p('Restore', 'रीस्टोर', 'रीस्टोर', 'रीस्टोर', 'पुनर्स्थापित')}
                      </button>
                      <button
                        type="button"
                        aria-label="Delete backup"
                        onClick={async () => {
                          await cloudBackupManager.deleteBackup(item.id);
                          await loadCloudBackups();
                        }}
                        className="p-1.5 rounded-lg neu-btn text-rose-600 dark:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 6-Mode Disaster Recovery System */}
          <div className="neu-card rounded-2xl p-4 space-y-3" data-testid="disaster-recovery-card">
            <div className="flex items-center gap-2">
              <Wrench className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF] shrink-0" />
              <div>
                <h3 className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                  {p('Disaster Recovery System', 'आपातकालीन डेटा रिकवरी', 'आपातकालीन डेटा रिकवरी', 'आपातकालीन डेटा रिकवरी', 'विपद् डेटा पुनर्स्थापना')}
                </h3>
                <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8]">
                  {p(
                    'Repair records, resume interrupted syncs, verify attachments, or restore selected modules safely',
                    'अधूरा सिंक, टूटे रिकॉर्ड, फोटो अटैचमेंट या चुने हुए मॉड्यूल सुरक्षित ठीक करें',
                    'अधूरा सिंक आ टूटल रिकॉर्ड सुरक्षित ठीक करीं',
                    'अधूरा सिंक आ टूटल रिकॉर्ड सुरक्षित ठीक करू',
                    'अधुरो सिङ्क, बिग्रिएका रेकर्ड र अट्याचमेन्ट सुरक्षित मर्मत गर्नुहोस्'
                  )}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px]">
              {(
                [
                  ['automatic', p('Automatic Recovery', 'ऑटो रिकवरी', 'ऑटो रिकवरी', 'ऑटो रिकवरी', 'अटो पुनर्स्थापना')],
                  ['full_backup', p('Full Backup Restore', 'पूरा बैकअप रीस्टोर', 'पूरा बैकअप रीस्टोर', 'पूरा बैकअप रीस्टोर', 'पूर्ण ब्याकअप पुनर्स्थापना')],
                  ['selective_module', p('Selective Module', 'चुना हुआ मॉड्यूल', 'चुनल मॉड्यूल', 'चुनल मॉड्यूल', 'छानिएको मोड्युल')],
                  ['database_repair', p('Repair & Verify', 'डेटाबेस मरम्मत', 'डेटाबेस मरम्मत', 'डेटाबेस मरम्मत', 'डेटाबेस मर्मत')],
                  ['attachment_recovery', p('Verify Attachments', 'अटैचमेंट जाँच', 'अटैचमेंट जाँच', 'अटैचमेंट जाँच', 'अट्याचमेन्ट जाँच')],
                  ['interrupted_sync', p('Resume Sync', 'रुका सिंक चलाएँ', 'रुकल सिंक चलाईं', 'रुकल सिंक चलाउ', 'रोकिएको सिङ्क चलाउनुहोस्')],
                ] as Array<[DisasterRecoveryMode, string]>
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setRecoveryMode(m)}
                  className={`min-h-[38px] px-2.5 py-1.5 rounded-xl font-extrabold cursor-pointer text-center ${
                    recoveryMode === m
                      ? 'neu-btn-blue text-white'
                      : 'neu-btn text-[#18243A] dark:text-[#EFF4FB]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {recoveryMode === 'selective_module' && (
              <div className="flex flex-wrap gap-2 p-2.5 rounded-xl neu-inset-sm text-[11px]">
                {['customers', 'dairy', 'byaj', 'shop', 'khata', 'tractor', 'bank', 'notes'].map((mod) => {
                  const checked = selectiveModules.includes(mod);
                  return (
                    <label key={mod} className="flex items-center gap-1 font-bold text-[#18243A] dark:text-[#EFF4FB] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          setSelectiveModules((prev) =>
                            e.target.checked ? [...prev, mod] : prev.filter((x) => x !== mod)
                          );
                        }}
                      />
                      <span className="capitalize">{mod}</span>
                    </label>
                  );
                })}
              </div>
            )}

            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => void handleRunDisasterRecovery()}
              data-testid="run-disaster-recovery-btn"
              className="w-full min-h-[42px] px-3.5 py-2 rounded-xl neu-btn-blue text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Wrench className="w-4 h-4" />
              <span>{p('Run Verified Recovery', 'सुरक्षित रिकवरी शुरू करें', 'रिकवरी शुरू करीं', 'रिकवरी शुरू करू', 'सुरक्षित पुनर्स्थापना सुरु गर्नुहोस्')}</span>
            </button>

            {recoveryReport && (
              <div className="p-3 rounded-xl neu-inset-sm space-y-1.5 text-[11px]" data-testid="disaster-recovery-report">
                <div className="flex items-center justify-between font-extrabold">
                  <span className="text-[#18243A] dark:text-[#EFF4FB]">
                    {p('Latest Recovery Report', 'अंतिम रिकवरी रिपोर्ट', 'अंतिम रिकवरी रिपोर्ट', 'अन्तिम रिकवरी रिपोर्ट', 'अन्तिम पुनर्स्थापना रिपोर्ट')}: {recoveryReport.status}
                  </span>
                  <span className="text-[10px] text-[#68758A] dark:text-[#94A3B8]">
                    {new Date(recoveryReport.completedAt).toLocaleString()}
                  </span>
                </div>
                <p className="text-[#475569] dark:text-[#CBD5E1]">
                  Checked: {recoveryReport.checkedRecords} • Recovered: {recoveryReport.recoveredRecords} • Repaired Links: {recoveryReport.repairedRelationships} • Tombstones Blocked: {recoveryReport.blockedTombstones}
                </p>
                {recoveryReport.warnings.map((w, i) => (
                  <p key={i} className="text-amber-700 dark:text-amber-300 font-bold">
                    • {w}
                  </p>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {/* Restore Confirmation Dialog */}
      {confirmRestoreItem && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[72] bg-[#18243A]/60 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-sm neu-card rounded-3xl p-5 bg-[#EAF0F8] dark:bg-[#151E2E] space-y-4">
            <h3 className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
              {p('Restore This Cloud Backup?', 'यह क्लाउड बैकअप वापस लाएँ?', 'ई क्लाउड बैकअप वापस लाईं?', 'ई क्लाउड बैकअप वापस आनू?', 'यो क्लाउड ब्याकअप पुनर्स्थापना गर्ने?')}
            </h3>
            <p className="text-xs text-[#475569] dark:text-[#CBD5E1] leading-relaxed">
              {p(
                'Integrity will be verified via SHA-256 and permanently deleted records will stay protected.',
                'बैकअप की सुरक्षा जांच की जाएगी और स्थायी रूप से हटाए गए रिकॉर्ड वापस नहीं आएंगे।',
                'बैकअप के जाँच होई आ स्थायी डिलीट रिकॉर्ड सुरक्षित रूप से दूर रही।',
                'बैकअपक जाँच होयत आ स्थायी रूप सँ हटाओल रिकॉर्ड सुरक्षित रूप सँ दूर रहत।',
                'ब्याकअपको जाँच हुनेछ र स्थायी रूपमा मेटाइएका रेकर्ड सुरक्षित रूपमा बाहिर रहनेछन्।'
              )}
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmRestoreItem(null)}
                className="min-h-[42px] rounded-xl neu-btn text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] cursor-pointer"
              >
                {p('Cancel', 'रद्द करें', 'रद्द करीं', 'रद्द करू', 'रद्द गर्नुहोस्')}
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmCloudRestore()}
                className="min-h-[42px] rounded-xl neu-btn-blue text-white text-xs font-extrabold cursor-pointer"
              >
                {p('Confirm Restore', 'रीस्टोर की पुष्टि करें', 'रीस्टोर पक्का करीं', 'रीस्टोर निश्चित करू', 'पुनर्स्थापना निश्चित गर्नुहोस्')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
