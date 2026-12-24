/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — 6TH DEVICE LIMIT & EXPLICIT REVOCATION MODAL
 *
 * Never auto-revokes any phone. Lists all 5 registered phones, lets the user
 * pick one to revoke with explicit confirmation, and registers the new phone
 * only after server confirmation. Revoking never deletes cloud user records.
 */

import React, { useState } from 'react';
import { Smartphone, AlertTriangle, ShieldCheck, X, Check, Loader2 } from 'lucide-react';
import { Language } from '../types';
import { DeviceLimitConflictState } from '../utils/mdmTypes';
import { registerCurrentDeviceWithServer } from '../utils/deviceManager';
import { pick5 } from '../utils/i18nHelper';
import { localizeNumberString } from '../utils/universalTranslator';
import { playTapSound, playSuccessSound } from '../utils/audio';

interface DeviceLimitModalProps {
  conflict: DeviceLimitConflictState | null;
  language: Language;
  onClose: () => void;
  onResolved: (activeDevicesCount: number) => void;
  showToast: (msg: string) => void;
}

export const DeviceLimitModal: React.FC<DeviceLimitModalProps> = ({
  conflict,
  language,
  onClose,
  onResolved,
  showToast,
}) => {
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [confirmed, setConfirmed] = useState<boolean>(false);
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');

  if (!conflict || !conflict.limitReached) return null;

  const p = (en: string, hi: string, bho: string, mai: string, ne: string) =>
    pick5(language, { en, hi, bho, mai, ne }, 'DeviceLimitModal');

  const handleConfirmReplace = async () => {
    if (!selectedDeviceId || !confirmed || isBusy) return;
    playTapSound();
    setIsBusy(true);
    setErrorMsg('');
    try {
      const res = await registerCurrentDeviceWithServer(conflict.ownerUid, {
        replaceDeviceId: selectedDeviceId,
        confirmReplace: true,
      });
      if (!res.ok) {
        setErrorMsg(
          res.error ||
            p(
              'Could not replace the selected device. Please try again.',
              'चुने गए फोन को हटाया नहीं जा सका। कृपया पुनः प्रयास करें।',
              'चुनल फोन हटावल ना जा सकल। फेर से कोशिश करीं।',
              'चुनल फोन हटाओल नहि जा सकल। पुनः प्रयास करू।',
              'छानिएको फोन हटाउन सकिएन। कृपया पुनः प्रयास गर्नुहोस्।'
            )
        );
        return;
      }
      playSuccessSound();
      showToast(
        p(
          'Old device revoked and this phone registered safely.',
          'पुराना फोन हटाया गया और यह फोन सुरक्षित जुड़ गया।',
          'पुरान फोन हट गइल आ ई फोन सुरक्षित जुड़ गइल।',
          'पुरान फोन हटि गेल आ ई फोन सुरक्षित जुड़ि गेल।',
          'पुरानो फोन हटाइयो र यो फोन सुरक्षित रूपमा जोडियो।'
        )
      );
      onResolved(res.activeDevices?.length || conflict.maxDevices);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Device replacement failed.');
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      data-testid="device-limit-modal"
      className="fixed inset-0 z-[70] bg-[#18243A]/65 flex items-end sm:items-center justify-center p-0 sm:p-4 select-none"
    >
      <div className="w-full max-w-md bg-[#EAF0F8] dark:bg-[#151E2E] rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl max-h-[90dvh] flex flex-col gap-3.5 overflow-hidden">
        <div className="flex items-start justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                {p(
                  `${localizeNumberString(conflict.maxDevices, language)}-Device Limit Reached`,
                  `${localizeNumberString(conflict.maxDevices, language)} फोन की सीमा पूरी हो गई`,
                  `${localizeNumberString(conflict.maxDevices, language)} फोन के सीमा पूरा हो गइल`,
                  `${localizeNumberString(conflict.maxDevices, language)} फोनक सीमा पूरा भऽ गेल`,
                  `${localizeNumberString(conflict.maxDevices, language)} फोनको सीमा पूरा भयो`
                )}
              </h3>
              <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8]">
                {p(
                  'Select one existing device to revoke before connecting this phone.',
                  'इस फोन को जोड़ने के लिए पहले एक पुराना फोन चुनकर हटाएँ।',
                  'ई फोन जोड़े खातिर पहिले एगो पुरान फोन चुन के हटाईं।',
                  'ई फोन जोड़बाक लेल पहिने एकटा पुरान फोन चुनिकए हटाबू।',
                  'यो फोन जोड्न पहिले एउटा पुरानो फोन छनोट गरी हटाउनुहोस्।'
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close device limit dialog"
            className="w-8 h-8 rounded-xl neu-btn flex items-center justify-center text-[#68758A] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 flex items-start gap-2 text-[11px] font-semibold text-emerald-800 dark:text-emerald-200 shrink-0">
          <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            {p(
              'Revoking an old device stops its sync access only — your Cloud records and backups stay 100% safe.',
              'पुराना फोन हटाने से केवल उसका सिंक बंद होगा — आपका क्लाउड डेटा और बैकअप १००% सुरक्षित रहेगा।',
              'पुरान फोन हटवला से सिर्फ ओकर सिंक बंद होई — राउर क्लाउड डेटा आ बैकअप १००% सुरक्षित रही।',
              'पुरान फोन हटेला सँ केवल ओकर सिंक बंद होयत — अहाँक क्लाउड डेटा आ बैकअप १००% सुरक्षित रहत।',
              'पुरानो फोन हटाउँदा त्यसको सिङ्क मात्र बन्द हुन्छ — तपाईंको क्लाउड डेटा र ब्याकअप १००% सुरक्षित रहन्छ।'
            )}
          </span>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-0.5">
          {conflict.activeDevices.map((dev) => {
            const isSelected = selectedDeviceId === dev.deviceId;
            return (
              <button
                key={dev.deviceId}
                type="button"
                data-testid={`limit-device-option-${dev.deviceId}`}
                onClick={() => {
                  playTapSound();
                  setSelectedDeviceId(dev.deviceId);
                  setErrorMsg('');
                }}
                className={`w-full p-3 rounded-2xl text-left flex items-center justify-between gap-2.5 cursor-pointer transition-all ${
                  isSelected
                    ? 'neu-btn-blue text-white'
                    : 'neu-card text-[#18243A] dark:text-[#EFF4FB]'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Smartphone className="w-4 h-4 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-extrabold truncate">
                      {dev.deviceName || dev.deviceLabel || 'Registered Phone'}
                    </p>
                    <p
                      className={`text-[10px] truncate ${
                        isSelected ? 'text-white/85' : 'text-[#68758A] dark:text-[#94A3B8]'
                      }`}
                    >
                      {dev.platform.toUpperCase()} •{' '}
                      {dev.lastActiveAt
                        ? new Date(dev.lastActiveAt).toLocaleDateString()
                        : 'Active'}
                    </p>
                  </div>
                </div>
                <div
                  className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 border ${
                    isSelected
                      ? 'bg-white text-[#2455C5] border-white'
                      : 'border-[#94A3B8]/50'
                  }`}
                >
                  {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                </div>
              </button>
            );
          })}
        </div>

        <label className="flex items-start gap-2 text-[11px] font-semibold text-[#18243A] dark:text-[#EFF4FB] cursor-pointer shrink-0">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
            className="mt-0.5 w-4 h-4 accent-[#2455C5]"
          />
          <span>
            {p(
              'I confirm revoking the selected old device so this phone can register.',
              'मैं चुने हुए पुराने फोन को हटाकर इस नए फोन को जोड़ने की पुष्टि करता हूँ।',
              'हम चुनल पुरान फोन के हटाके ई नया फोन जोड़े के पुष्टि करतनी।',
              'हम चुनल पुरान फोन केँ हटाकए ई नव फोन जोड़बाक पुष्टि करैत छी।',
              'म छानिएको पुरानो फोन हटाएर यो नयाँ फोन जोड्न पुष्टि गर्छु।'
            )}
          </span>
        </label>

        {errorMsg && (
          <p className="text-[11px] font-bold text-rose-600 dark:text-rose-400 shrink-0">
            {errorMsg}
          </p>
        )}

        <div className="grid grid-cols-2 gap-2.5 shrink-0">
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            className="min-h-[42px] rounded-xl neu-btn text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] cursor-pointer"
          >
            {p('Cancel', 'रद्द करें', 'रद्द करीं', 'रद्द करू', 'रद्द गर्नुहोस्')}
          </button>
          <button
            type="button"
            data-testid="device-limit-confirm-btn"
            disabled={!selectedDeviceId || !confirmed || isBusy}
            onClick={() => void handleConfirmReplace()}
            className="min-h-[42px] px-3 rounded-xl neu-btn-blue text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45"
          >
            {isBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>
              {p(
                'Revoke & Register',
                'हटाएँ और जोड़ें',
                'हटाईं आ जोड़ीं',
                'हटाबू आ जोड़ू',
                'हटाएर जोड्नुहोस्'
              )}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
