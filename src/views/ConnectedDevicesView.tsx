/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — CONNECTED DEVICES VIEW (MAX 5 PHONES)
 *
 * Shows up to 5 active devices registered under the user's Google Account,
 * device name, registration date, last active time, last successful sync,
 * active/revoked status, and safe device revocation (cloud records stay intact).
 */

import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
} from 'lucide-react';
import { Language, UserProfile } from '../types';
import { DeviceLimitConflictState, DeviceRegistration } from '../utils/mdmTypes';
import {
  MAX_ACTIVE_DEVICES_PER_ACCOUNT,
  isCurrentDeviceRevoked,
  refreshRegisteredDevices,
  registerCurrentDeviceWithServer,
  revokeRegisteredDevice,
  subscribeDeviceChanges,
} from '../utils/deviceManager';
import { offlineRoomDb } from '../utils/offlineRoomDb';
import { pick5 } from '../utils/i18nHelper';
import { localizeNumberString } from '../utils/universalTranslator';
import { playTapSound, playSuccessSound } from '../utils/audio';

interface ConnectedDevicesViewProps {
  language: Language;
  user?: UserProfile | null;
  onDeviceLimitConflict?: (conflict: DeviceLimitConflictState) => void;
  onBack?: () => void;
  showToast: (msg: string) => void;
}

export const ConnectedDevicesView: React.FC<ConnectedDevicesViewProps> = ({
  language,
  user,
  onDeviceLimitConflict,
  onBack,
  showToast,
}) => {
  const uid = user && !user.isGuest ? user.uid : '';
  const currentDeviceId = offlineRoomDb.getCurrentDeviceId();
  const [devices, setDevices] = useState<DeviceRegistration[]>(() =>
    uid ? offlineRoomDb.getDeviceListForUid(uid) : []
  );
  const [isLoading, setIsLoading] = useState(false);
  const [confirmRevokeTarget, setConfirmRevokeTarget] = useState<DeviceRegistration | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const p = (en: string, hi: string, bho: string, mai: string, ne: string) =>
    pick5(language, { en, hi, bho, mai, ne }, 'ConnectedDevicesView');

  const reloadLocal = () => {
    if (!uid) {
      setDevices([]);
      return;
    }
    setDevices(offlineRoomDb.getDeviceListForUid(uid));
  };

  const handleRefreshFromServer = async () => {
    if (!uid || isLoading) return;
    setIsLoading(true);
    try {
      const regRes = await registerCurrentDeviceWithServer(uid);
      if (regRes.limitReached && regRes.conflict && onDeviceLimitConflict) {
        onDeviceLimitConflict(regRes.conflict);
      }
      const list = await refreshRegisteredDevices(uid);
      setDevices(list);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    reloadLocal();
    if (uid) {
      void handleRefreshFromServer();
    }
    const unsub = subscribeDeviceChanges(() => reloadLocal());
    return () => unsub();
  }, [uid]);

  const activeDevices = devices.filter((d) => d.authorized !== false && d.deviceStatus !== 'revoked');
  const revokedDevices = devices.filter((d) => d.authorized === false || d.deviceStatus === 'revoked');
  const thisDeviceRevoked = uid ? isCurrentDeviceRevoked(uid) : false;

  const formatTime = (ms: number | null | undefined) =>
    ms ? new Date(ms).toLocaleString() : p('Not synced yet', 'अभी सिंक नहीं हुआ', 'अभी सिंक ना भइल', 'अखन सिंक नहि भेल', 'अहिलेसम्म सिङ्क भएको छैन');

  const handleConfirmRevoke = async () => {
    if (!uid || !confirmRevokeTarget || revokingId) return;
    playTapSound();
    setRevokingId(confirmRevokeTarget.deviceId);
    try {
      const res = await revokeRegisteredDevice(uid, confirmRevokeTarget.deviceId);
      setConfirmRevokeTarget(null);
      if (res.ok) {
        playSuccessSound();
        reloadLocal();
        showToast(
          p(
            'Device revoked cleanly. All your Cloud records remain safe.',
            'डिवाइस हटाया गया। आपका सारा क्लाउड डेटा सुरक्षित है।',
            'डिवाइस हट गइल। राउर सभे क्लाउड डेटा सुरक्षित बा।',
            'डिवाइस हटि गेल। अहाँक सभ क्लाउड डेटा सुरक्षित अछि।',
            'डिभाइस हटाइयो। तपाईंको सबै क्लाउड रेकर्ड सुरक्षित छन्।'
          )
        );
      } else {
        showToast(res.error || 'Could not revoke device.');
      }
    } finally {
      setRevokingId(null);
    }
  };

  return (
    <div className="space-y-4 pb-6 select-none" data-testid="connected-devices-view">
      {/* Header Card */}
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
              <Smartphone className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF] shrink-0" />
              <span>{p('Connected Devices', 'जुड़े हुए फोन', 'जुड़ल फोन', 'जुड़ल फोन', 'जडान भएका फोन')}</span>
            </h2>
            <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] truncate">
              {p(
                `Up to ${MAX_ACTIVE_DEVICES_PER_ACCOUNT} active phones per Google Account`,
                `एक Google Account में अधिकतम ${MAX_ACTIVE_DEVICES_PER_ACCOUNT} सक्रिय फोन`,
                `एक Google Account में अधिक से अधिक ${MAX_ACTIVE_DEVICES_PER_ACCOUNT} फोन`,
                `एक Google Account मे अधिकतम ${MAX_ACTIVE_DEVICES_PER_ACCOUNT} सक्रिय फोन`,
                `एउटा Google Account मा अधिकतम ${MAX_ACTIVE_DEVICES_PER_ACCOUNT} सक्रिय फोन`
              )}
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={!uid || isLoading}
          onClick={() => {
            playTapSound();
            void handleRefreshFromServer();
          }}
          className="px-3 py-2 rounded-xl neu-btn text-xs font-extrabold text-[#2455C5] dark:text-[#7BA5FF] flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          <span>{p('Refresh', 'रिफ्रेश', 'ताजा करीं', 'रिफ्रेश', 'रिफ्रेस')}</span>
        </button>
      </div>

      {!uid ? (
        <div className="neu-card rounded-2xl p-4 text-xs font-semibold text-[#68758A] dark:text-[#94A3B8]">
          {p(
            'Sign in with your Google Account to manage connected phones across devices.',
            'जुड़े हुए फोन देखने और नियंत्रित करने के लिए अपने Google Account से लॉगिन करें।',
            'जुड़ल फोन देखे खातिर अपना Google Account से लॉगिन करीं।',
            'जुड़ल फोन देखबाक लेल अपन Google Account सँ लॉगिन करू।',
            'जडान भएका फोनहरू हेर्न आफ्नो Google Account बाट लगइन गर्नुहोस्।'
          )}
        </div>
      ) : (
        <>
          {thisDeviceRevoked && (
            <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 flex items-start gap-2.5 text-xs font-bold text-rose-700 dark:text-rose-300">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                {p(
                  'This device has been revoked from syncing. Deleted records and cloud sync are blocked until re-authorized.',
                  'इस फोन का सिंक बंद कर दिया गया है। पुनः अनुमति मिलने तक यह फोन क्लाउड से सिंक नहीं करेगा।',
                  'एह फोन के सिंक बंद क दिहल गइल बा।',
                  'एहि फोनक सिंक बंद कएल गेल अछि।',
                  'यस डिभाइसको सिङ्क बन्द गरिएको छ।'
                )}
              </span>
            </div>
          )}

          {/* Active Count Summary Meter */}
          <div className="neu-card rounded-2xl p-4 space-y-2.5">
            <div className="flex items-center justify-between text-xs font-extrabold">
              <span className="text-[#18243A] dark:text-[#EFF4FB]">
                {p('Active Phones', 'सक्रिय फोन', 'सक्रिय फोन', 'सक्रिय फोन', 'सक्रिय फोन')}
              </span>
              <span
                data-testid="connected-devices-count"
                className={`tabular-nums ${
                  activeDevices.length >= MAX_ACTIVE_DEVICES_PER_ACCOUNT
                    ? 'text-amber-700 dark:text-amber-300'
                    : 'text-[#2455C5] dark:text-[#7BA5FF]'
                }`}
              >
                {localizeNumberString(activeDevices.length, language)} /{' '}
                {localizeNumberString(MAX_ACTIVE_DEVICES_PER_ACCOUNT, language)}
              </span>
            </div>
            <div className="w-full h-2.5 rounded-full neu-inset-sm overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  activeDevices.length >= MAX_ACTIVE_DEVICES_PER_ACCOUNT
                    ? 'bg-amber-500'
                    : 'bg-[#2455C5]'
                }`}
                style={{
                  width: `${Math.min(100, (activeDevices.length / MAX_ACTIVE_DEVICES_PER_ACCOUNT) * 100)}%`,
                }}
              />
            </div>
            <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8]">
              {p(
                'Revoking a phone only disconnects that device — it never deletes your saved Cloud Database records.',
                'किसी फोन को हटाने पर केवल उस फोन का सिंक रुकता है — आपका क्लाउड डेटा कभी नहीं हटता।',
                'कौनो फोन हटवला पर सिर्फ ओकर सिंक रुकेला — राउर क्लाउड डेटा ना मिटेला।',
                'कोनो फोन हटएला पर केवल ओकर सिंक रुकि जाएत अछि — अहाँक क्लाउड डेटा सुरक्षित रहैत अछि।',
                'कुनै फोन हटाउँदा त्यस डिभाइसको सिङ्क मात्र रोकिन्छ — तपाईंको क्लाउड डेटा सुरक्षित रहन्छ।'
              )}
            </p>
          </div>

          {/* Active Devices List */}
          <div className="space-y-2.5">
            {activeDevices.length === 0 ? (
              <div className="neu-card rounded-2xl p-6 text-center text-xs font-semibold text-[#68758A] dark:text-[#94A3B8]">
                {p(
                  'No active registered phones found yet. Tap Refresh to register this phone.',
                  'अभी कोई पंजीकृत फोन नहीं दिखा। इस फोन को जोड़ने के लिए रिफ्रेश दबाएँ।',
                  'अभी कौनो जुड़ल फोन नइखे। रिफ्रेश दबाईं।',
                  'अखन कोनो जुड़ल फोन नहि अछि। रिफ्रेश दबाउ।',
                  'अहिलेसम्म कुनै फोन दर्ता भएको छैन। रिफ्रेस थिच्नुहोस्।'
                )}
              </div>
            ) : (
              activeDevices.map((dev) => {
                const isThisPhone = dev.deviceId === currentDeviceId;
                return (
                  <div
                    key={dev.deviceId}
                    data-testid={`device-row-${dev.deviceId}`}
                    className="neu-card rounded-2xl p-4 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate">
                            {dev.deviceName || dev.deviceLabel || 'Registered Device'}
                          </span>
                          {isThisPhone && (
                            <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-lg bg-[#EFF4FF] dark:bg-[#162B52] text-[#2455C5] dark:text-[#93C5FD]">
                              {p('This Phone', 'यह फोन', 'ई फोन', 'ई फोन', 'यो फोन')}
                            </span>
                          )}
                          <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-lg bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>{p('Active', 'सक्रिय', 'चालू', 'सक्रिय', 'सक्रिय')}</span>
                          </span>
                        </div>
                        <p className="text-[10px] text-[#68758A] dark:text-[#94A3B8] mt-0.5 uppercase tracking-wide font-bold">
                          {dev.platform} • v{dev.appVersion || '2.0.0'}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          playTapSound();
                          setConfirmRevokeTarget(dev);
                        }}
                        className="px-2.5 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 text-[11px] font-extrabold flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>{p('Revoke', 'हटाएँ', 'हटाईं', 'हटाबू', 'हटाउनुहोस्')}</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 text-[11px]">
                      <div className="p-2 rounded-xl neu-inset-sm">
                        <span className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8] block">
                          {p('Registered', 'पंजीकरण', 'जुड़ल तारीख', 'पंजीकरण', 'दर्ता मिति')}
                        </span>
                        <span className="font-bold text-[#18243A] dark:text-[#EFF4FB]">
                          {formatTime(dev.registeredAt)}
                        </span>
                      </div>
                      <div className="p-2 rounded-xl neu-inset-sm">
                        <span className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8] block">
                          {p('Last Active', 'अंतिम सक्रिय', 'अंतिम सक्रिय', 'अन्तिम सक्रिय', 'अन्तिम सक्रिय')}
                        </span>
                        <span className="font-bold text-[#18243A] dark:text-[#EFF4FB]">
                          {formatTime(dev.lastActiveAt)}
                        </span>
                      </div>
                      <div className="p-2 rounded-xl neu-inset-sm">
                        <span className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8] block">
                          {p('Last Sync', 'अंतिम सिंक', 'अंतिम सिंक', 'अंतिम सिंक', 'अन्तिम सिङ्क')}
                        </span>
                        <span className="font-bold text-[#18243A] dark:text-[#EFF4FB]">
                          {formatTime(dev.lastSuccessfulSyncAt)}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Revoked Devices History */}
          {revokedDevices.length > 0 && (
            <div className="space-y-2 pt-1">
              <p className="text-[11px] font-extrabold text-[#68758A] dark:text-[#94A3B8] px-1 uppercase tracking-wide">
                {p('Revoked Devices', 'हटाए गए फोन', 'हटावल फोन', 'हटाओल फोन', 'हटाइएका फोन')} (
                {localizeNumberString(revokedDevices.length, language)})
              </p>
              {revokedDevices.map((dev) => (
                <div
                  key={dev.deviceId}
                  className="neu-card rounded-2xl p-3.5 opacity-80 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate">
                      {dev.deviceName || dev.deviceLabel}
                    </p>
                    <p className="text-[10px] text-[#68758A] dark:text-[#94A3B8]">
                      {p('Revoked on', 'हटाया गया:', 'हटावल गइल:', 'हटाओल गेल:', 'हटाइएको मिति:')}{' '}
                      {formatTime(dev.revokedAt)}
                    </p>
                  </div>
                  <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-lg bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 shrink-0">
                    {p('Revoked', 'हटाया गया', 'हटावल गइल', 'हटाओल गेल', 'हटाइयो')}
                  </span>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {/* Revoke Confirmation Modal */}
      {confirmRevokeTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[72] bg-[#18243A]/60 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-sm neu-card rounded-3xl p-5 bg-[#EAF0F8] dark:bg-[#151E2E] space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-rose-100 dark:bg-rose-950/70 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <h3 className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                {p('Revoke This Device?', 'इस फोन को हटाएँ?', 'एह फोन के हटाईं?', 'एहि फोन केँ हटाबू?', 'यो डिभाइस हटाउने?')}
              </h3>
            </div>
            <p className="text-xs text-[#475569] dark:text-[#CBD5E1] leading-relaxed">
              {p(
                `"${confirmRevokeTarget.deviceName || confirmRevokeTarget.deviceLabel}" will immediately stop syncing with your Google Account. Your saved Cloud Database records will NOT be deleted.`,
                `"${confirmRevokeTarget.deviceName || confirmRevokeTarget.deviceLabel}" का सिंक तुरंत बंद हो जाएगा। आपका क्लाउड डेटा सुरक्षित रहेगा।`,
                `"${confirmRevokeTarget.deviceName || confirmRevokeTarget.deviceLabel}" के सिंक बंद हो जाई। राउर क्लाउड डेटा सुरक्षित रही।`,
                `"${confirmRevokeTarget.deviceName || confirmRevokeTarget.deviceLabel}" कें सिंक बंद भऽ जाएत। अहाँक क्लाउड डेटा सुरक्षित रहत।`,
                `"${confirmRevokeTarget.deviceName || confirmRevokeTarget.deviceLabel}" को सिङ्क तुरुन्त रोकिनेछ। तपाईंको क्लाउड रेकर्ड सुरक्षित रहनेछन्।`
              )}
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={Boolean(revokingId)}
                onClick={() => setConfirmRevokeTarget(null)}
                className="min-h-[42px] rounded-xl neu-btn text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] cursor-pointer"
              >
                {p('Cancel', 'रद्द करें', 'रद्द करीं', 'रद्द करू', 'रद्द गर्नुहोस्')}
              </button>
              <button
                type="button"
                disabled={Boolean(revokingId)}
                onClick={() => void handleConfirmRevoke()}
                className="min-h-[42px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {revokingId && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{p('Confirm Revoke', 'हटाने की पुष्टि करें', 'पक्का हटाईं', 'निश्चित हटाबू', 'हटाउन निश्चित गर्नुहोस्')}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
