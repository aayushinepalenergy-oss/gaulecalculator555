/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — AUTOMATIC NEW-PHONE RESTORE WIZARD MODAL
 *
 * Automatically appears on a new/empty device after Google sign-in if existing
 * Cloud records or verified backups are detected, or if an interrupted restore
 * can be resumed safely without overwriting newer records.
 */

import React, { useState } from 'react';
import { CloudDownload, ShieldCheck, CheckCircle2, AlertTriangle, RefreshCw, X } from 'lucide-react';
import { Language } from '../types';
import { NewPhoneRestoreState } from '../utils/mdmTypes';
import {
  dismissNewPhoneRestoreWizard,
  runNewPhoneRestoreWizard,
} from '../utils/newPhoneRestoreWizard';
import { pick5 } from '../utils/i18nHelper';
import { localizeNumberString } from '../utils/universalTranslator';
import { playTapSound, playSuccessSound } from '../utils/audio';

interface NewPhoneRestoreModalProps {
  restoreState: NewPhoneRestoreState | null;
  language: Language;
  onStateChange: (next: NewPhoneRestoreState | null) => void;
  showToast: (msg: string) => void;
}

export const NewPhoneRestoreModal: React.FC<NewPhoneRestoreModalProps> = ({
  restoreState,
  language,
  onStateChange,
  showToast,
}) => {
  const [isRunning, setIsRunning] = useState(false);

  if (!restoreState || restoreState.dismissed) return null;

  const p = (en: string, hi: string, bho: string, mai: string, ne: string) =>
    pick5(language, { en, hi, bho, mai, ne }, 'NewPhoneRestoreModal');

  const isCompleted = restoreState.step === 'completed';
  const isPaused = restoreState.step === 'paused_offline';
  const isError = restoreState.step === 'error';

  const handleStartOrResume = async () => {
    if (isRunning) return;
    playTapSound();
    setIsRunning(true);
    try {
      const next = await runNewPhoneRestoreWizard(restoreState.ownerUid, {
        backupId: restoreState.detectedBackupId,
        onProgress: (s) => onStateChange(s),
      });
      onStateChange(next);
      if (next.step === 'completed') {
        playSuccessSound();
        showToast(
          p(
            `Restored ${next.restoredRecordCount} record(s) to this phone.`,
            `इस फोन पर ${next.restoredRecordCount} रिकॉर्ड सुरक्षित आ गए।`,
            `एह फोन पर ${next.restoredRecordCount} रिकॉर्ड सुरक्षित आ गइल।`,
            `एहि फोन पर ${next.restoredRecordCount} रिकॉर्ड सुरक्षित आबि गेल।`,
            `यस फोनमा ${next.restoredRecordCount} रेकर्ड सुरक्षित आए।`
          )
        );
      }
    } finally {
      setIsRunning(false);
    }
  };

  const handleDismiss = () => {
    playTapSound();
    dismissNewPhoneRestoreWizard(restoreState.ownerUid);
    onStateChange(null);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      data-testid="new-phone-restore-modal"
      className="fixed inset-0 z-[68] bg-[#18243A]/60 flex items-end sm:items-center justify-center p-0 sm:p-4 select-none"
    >
      <div className="w-full max-w-md bg-[#EAF0F8] dark:bg-[#151E2E] rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-xl neu-blue-panel text-white flex items-center justify-center shrink-0">
              {isCompleted ? (
                <CheckCircle2 className="w-5 h-5" />
              ) : (
                <CloudDownload className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                {isCompleted
                  ? p(
                      'Phone Restore Complete',
                      'नया फोन रीस्टोर पूरा हुआ',
                      'नया फोन रीस्टोर पूरा भइल',
                      'नव फोन रीस्टोर पूरा भेल',
                      'नयाँ फोन पुनर्स्थापना पूरा भयो'
                    )
                  : p(
                      'Restore Your Account Data',
                      'अपना पुराना हिसाब वापस लाएँ',
                      'आपन पुरान हिसाब वापस लाईं',
                      'अपन पुरान हिसाब वापस आनू',
                      'आफ्नो पुरानो हिसाब पुनर्स्थापित गर्नुहोस्'
                    )}
              </h3>
              <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8]">
                {p(
                  'Verified Google Account backup & cloud records found',
                  'आपके Google Account में सुरक्षित डेटा व बैकअप मिला है',
                  'राउर Google Account में सुरक्षित डेटा आ बैकअप मिलल बा',
                  'अहाँक Google Account मे सुरक्षित डेटा आ बैकअप भेटल अछि',
                  'तपाईंको Google Account मा सुरक्षित डेटा र ब्याकअप भेटियो'
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Dismiss restore wizard"
            className="w-8 h-8 rounded-xl neu-btn flex items-center justify-center text-[#68758A] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3.5 rounded-2xl neu-inset space-y-2.5 text-xs">
          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <div>
              <span className="text-[#68758A] dark:text-[#94A3B8] block">
                {p('Cloud Records Found', 'मिले क्लाउड रिकॉर्ड', 'मिलल क्लाउड रिकॉर्ड', 'भेटल क्लाउड रिकॉर्ड', 'भेटिएका क्लाउड रेकर्ड')}
              </span>
              <strong className="text-sm text-[#18243A] dark:text-[#EFF4FB] tabular-nums">
                {localizeNumberString(
                  Math.max(restoreState.detectedCloudRecordCount, restoreState.restoredRecordCount),
                  language
                )}
              </strong>
            </div>
            <div>
              <span className="text-[#68758A] dark:text-[#94A3B8] block">
                {p('Progress', 'प्रगति', 'प्रगति', 'प्रगति', 'प्रगति')}
              </span>
              <strong className="text-sm text-[#2455C5] dark:text-[#7BA5FF] tabular-nums">
                {localizeNumberString(restoreState.progressPct, language)}%
              </strong>
            </div>
          </div>

          <div className="w-full h-2 rounded-full bg-slate-300/60 dark:bg-slate-700/60 overflow-hidden">
            <div
              className="h-full bg-[#2455C5] transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(5, restoreState.progressPct))}%` }}
            />
          </div>

          {restoreState.message && (
            <p className="text-[11px] font-semibold text-[#18243A] dark:text-[#CBD5E1]">
              {restoreState.message}
            </p>
          )}
        </div>

        <div className="flex items-start gap-2 text-[11px] text-[#027A48] dark:text-[#4ADE80] font-semibold">
          <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            {p(
              'Checks backup integrity, skips permanently deleted items, and keeps original IDs & Version History.',
              'बैकअप की सुरक्षा जाँचता है, स्थायी रूप से हटाए गए रिकॉर्ड छोड़ता है, और मूल ID व इतिहास सुरक्षित रखता है।',
              'बैकअप के जाँच करेला, हमेशा खातिर हटाइल डेटा छोड़ेला, आ मूल ID व इतिहास बचा के राखेला।',
              'बैकअपक जाँच करैत अछि, स्थायी रूप सँ हटाओल डेटा छोड़ैत अछि, आ मूल ID सुरक्षित रखैत अछि।',
              'ब्याकअपको सुरक्षा जाँच गर्छ, स्थायी मेटिएका रेकर्ड छोड्छ र मूल ID तथा इतिहास सुरक्षित राख्छ।'
            )}
          </span>
        </div>

        {(isPaused || isError) && (
          <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 flex items-center gap-2 text-[11px] font-semibold text-amber-800 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              {isPaused
                ? p(
                    'You can safely resume restore when internet returns.',
                    'इंटरनेट आने पर आप यहीं से रीस्टोर आगे बढ़ा सकते हैं।',
                    'इंटरनेट अइला पर रउआ यहीं से आगे बढ़ा सकीला।',
                    'इंटरनेट अयला पर अहाँ एहि ठाम सँ आगे बढ़ा सकैत छी।',
                    'इन्टरनेट आएपछि यहींबाट पुनः सुरु गर्न सक्नुहुन्छ।'
                  )
                : restoreState.message}
            </span>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={isRunning}
            onClick={handleDismiss}
            className="min-h-[42px] rounded-xl neu-btn text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] cursor-pointer"
          >
            {isCompleted
              ? p('Done', 'ठीक है', 'ठीक बा', 'ठीक अछि', 'ठीक छ')
              : p('Later', 'बाद में', 'बाद में', 'बाद मे', 'पछि')}
          </button>
          {!isCompleted && (
            <button
              type="button"
              data-testid="new-phone-restore-start-btn"
              disabled={isRunning}
              onClick={() => void handleStartOrResume()}
              className="min-h-[42px] px-3 rounded-xl neu-btn-blue text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRunning ? 'animate-spin' : ''}`} />
              <span>
                {isPaused || isError
                  ? p('Resume Restore', 'रीस्टोर जारी रखें', 'फेर से शुरू करीं', 'पुनः शुरू करू', 'पुनः सुरु गर्नुहोस्')
                  : p('Restore Data', 'डेटा वापस लाएँ', 'डेटा वापस लाईं', 'डेटा वापस आनू', 'डेटा पुनर्स्थापित गर्नुहोस्')}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
