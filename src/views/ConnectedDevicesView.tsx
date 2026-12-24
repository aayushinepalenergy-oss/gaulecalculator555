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
  Copy,
  KeyRound,
  Loader2,
  Lock,
  RefreshCw,
  RotateCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  Unlock,
} from 'lucide-react';
import { Language, UserProfile } from '../types';
import { DeviceLimitConflictState, DeviceRegistration } from '../utils/mdmTypes';
import {
  MAX_ACTIVE_DEVICES_PER_ACCOUNT,
  isCurrentDeviceRevoked,
  refreshRegisteredDevices,
  registerCurrentDeviceWithServer,
  subscribeDeviceChanges,
} from '../utils/deviceManager';
import { offlineRoomDb } from '../utils/offlineRoomDb';
import { getKeyLossPermanentWarning, userDriveCrypto } from '../security/userDriveCrypto';
import { keyEscrowManager } from '../security/keyEscrowManager';
import { syncEngine } from '../firebase/syncEngine';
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
  const [rotateOnRevoke, setRotateOnRevoke] = useState(true);

  const [keyStatus, setKeyStatus] = useState<{
    ready: boolean;
    fingerprint: string | null;
    keyEpoch: number;
    epochCount: number;
    hasRecoveryPassphrase: boolean;
    hasRecoveryCode: boolean;
  }>({
    ready: false,
    fingerprint: null,
    keyEpoch: 0,
    epochCount: 0,
    hasRecoveryPassphrase: false,
    hasRecoveryCode: false,
  });

  const [passphraseInput, setPassphraseInput] = useState('');
  const [generatedRecoveryCode, setGeneratedRecoveryCode] = useState<string | null>(null);
  const [unlockSecretInput, setUnlockSecretInput] = useState('');
  const [unlockMode, setUnlockMode] = useState<'passphrase' | 'recovery_code' | 'portable_key'>('passphrase');
  const [showUnlockModal, setShowUnlockModal] = useState(false);
  const [keyBusy, setKeyBusy] = useState<string | null>(null);

  const p = (en: string, hi: string, bho: string, mai: string, ne: string) =>
    pick5(language, { en, hi, bho, mai, ne }, 'ConnectedDevicesView');

  const reloadLocal = () => {
    if (!uid) {
      setDevices([]);
      return;
    }
    setDevices(offlineRoomDb.getDeviceListForUid(uid));
    void userDriveCrypto.getVaultStatus(uid).then((st) => {
      setKeyStatus({
        ready: st.ready,
        fingerprint: st.fingerprint,
        keyEpoch: st.keyEpoch,
        epochCount: st.epochCount,
        hasRecoveryPassphrase: st.hasRecoveryPassphrase,
        hasRecoveryCode: st.hasRecoveryCode,
      });
    });
  };

  const handleRefreshFromServer = async () => {
    if (!uid || isLoading) return;
    setIsLoading(true);
    try {
      const regRes = await registerCurrentDeviceWithServer(uid);
      if (regRes.limitReached && regRes.conflict && onDeviceLimitConflict) {
        onDeviceLimitConflict(regRes.conflict);
      }
      await keyEscrowManager.publishCurrentDevicePublicKey(uid).catch(() => null);
      await keyEscrowManager.tryAutoUnlockFromDeviceGrant(uid).catch(() => null);
      await keyEscrowManager.authorizePendingDevicesWithEncryptedGrants(uid).catch(() => null);
      const list = await refreshRegisteredDevices(uid);
      setDevices(list);
      const st = await userDriveCrypto.getVaultStatus(uid);
      setKeyStatus({
        ready: st.ready,
        fingerprint: st.fingerprint,
        keyEpoch: st.keyEpoch,
        epochCount: st.epochCount,
        hasRecoveryPassphrase: st.hasRecoveryPassphrase,
        hasRecoveryCode: st.hasRecoveryCode,
      });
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

  const handleSavePassphrase = async () => {
    if (!uid || keyBusy) return;
    const clean = passphraseInput.trim();
    if (clean.length < 6) {
      showToast(
        p(
          'Recovery passphrase must be at least 6 characters.',
          'रिकवरी पासफ़्रेज़ कम से कम ६ अक्षरों का होना चाहिए।',
          'रिकवरी पासफ़्रेज़ कम से कम ६ अक्षर के होखे के चाहीं।',
          'रिकवरी पासफ़्रेज़ कम सँ कम ६ अक्षरक होयबाक चाही।',
          'रिकभरी पासफ्रेज कम्तिमा ६ अक्षरको हुनुपर्छ।'
        )
      );
      return;
    }
    playTapSound();
    setKeyBusy('passphrase');
    try {
      await keyEscrowManager.configureRecoveryPassphrase(uid, clean);
      setPassphraseInput('');
      playSuccessSound();
      reloadLocal();
      showToast(
        p(
          'Recovery passphrase saved and encrypted.',
          'रिकवरी पासफ़्रेज़ सुरक्षित रूप से सेव हो गया।',
          'रिकवरी पासफ़्रेज़ सुरक्षित सेव भइल।',
          'रिकवरी पासफ़्रेज़ सुरक्षित सेव भेल।',
          'रिकभरी पासफ्रेज सुरक्षित रूपमा सेभ भयो।'
        )
      );
    } catch (err: any) {
      showToast(err?.message || 'Could not save recovery passphrase.');
    } finally {
      setKeyBusy(null);
    }
  };

  const handleGenerateRecoveryCode = async () => {
    if (!uid || keyBusy) return;
    playTapSound();
    setKeyBusy('code');
    try {
      const res = await keyEscrowManager.generateAndSyncRecoveryCode(uid);
      setGeneratedRecoveryCode(res.recoveryCode);
      playSuccessSound();
      reloadLocal();
      showToast(
        p(
          'Recovery Code generated. Store it offline in a safe place.',
          'रिकवरी कोड बन गया। इसे किसी सुरक्षित जगह पर लिखकर रखें।',
          'रिकवरी कोड बन गइल। सुरक्षित जगह प राखीं।',
          'रिकवरी कोड बनि गेल। सुरक्षित जगह पर राखू।',
          'रिकभरी कोड तयार भयो। सुरक्षित स्थानमा राख्नुहोस्।'
        )
      );
    } catch (err: any) {
      showToast(err?.message || 'Failed to generate recovery code.');
    } finally {
      setKeyBusy(null);
    }
  };

  const handleRotateEncryptionKey = async () => {
    if (!uid || keyBusy) return;
    playTapSound();
    setKeyBusy('rotate');
    try {
      const res = await userDriveCrypto.rotateAccountEncryptionKey(uid);
      await keyEscrowManager.authorizePendingDevicesWithEncryptedGrants(uid).catch(() => null);
      playSuccessSound();
      reloadLocal();
      showToast(
        p(
          `Encryption key rotated cleanly (Version ${res.newEpoch}).`,
          `एन्क्रिप्शन कुंजी सफलतापूर्वक बदली गई (संस्करण ${res.newEpoch})।`,
          `एन्क्रिप्शन कुंजी बदल गइल (संस्करण ${res.newEpoch})।`,
          `एन्क्रिप्शन कुंजी बदलि गेल (संस्करण ${res.newEpoch})।`,
          `इन्क्रिप्सन की सफलतापूर्वक परिवर्तन भयो (संस्करण ${res.newEpoch})।`
        )
      );
    } catch (err: any) {
      showToast(err?.message || 'Key rotation failed.');
    } finally {
      setKeyBusy(null);
    }
  };

  const handleUnlockOnReplacementPhone = async () => {
    if (!uid || keyBusy) return;
    playTapSound();
    setKeyBusy('unlock');
    try {
      const res = await keyEscrowManager.recoverAccessOnNewPhone(uid, unlockSecretInput, unlockMode);
      setUnlockSecretInput('');
      setShowUnlockModal(false);
      playSuccessSound();
      reloadLocal();
      await syncEngine.pullAllUserDataFromCloud(uid).catch(() => null);
      showToast(
        p(
          `Encryption access unlocked (Key Epoch ${res.keyEpoch}). Encrypted records restored.`,
          `एन्क्रिप्शन एक्सेस अनलॉक हो गया (Key Epoch ${res.keyEpoch})।`,
          `एन्क्रिप्शन एक्सेस अनलॉक भइल (Key Epoch ${res.keyEpoch})।`,
          `एन्क्रिप्शन एक्सेस अनलॉक भेल (Key Epoch ${res.keyEpoch})।`,
          `इन्क्रिप्सन पहुँच अनलक भयो (Key Epoch ${res.keyEpoch})।`
        )
      );
    } catch (err: any) {
      showToast(err?.message || 'Recovery unlock failed. Check your passphrase or code.');
    } finally {
      setKeyBusy(null);
    }
  };

  const handleConfirmRevoke = async () => {
    if (!uid || !confirmRevokeTarget || revokingId) return;
    playTapSound();
    setRevokingId(confirmRevokeTarget.deviceId);
    try {
      if (rotateOnRevoke && keyStatus.ready) {
        const res = await keyEscrowManager.revokeLostDeviceAndRotateKey(uid, confirmRevokeTarget.deviceId);
        setConfirmRevokeTarget(null);
        if (res.revokedOk) {
          playSuccessSound();
          reloadLocal();
          showToast(
            p(
              `Device revoked and key rotated to version ${res.newEpoch}. Cloud records stay intact.`,
              `डिवाइस हटाया गया और सुरक्षा कुंजी संस्करण ${res.newEpoch} पर बदली गई। आपका क्लाउड डेटा सुरक्षित है।`,
              'डिवाइस हट गइल आ सुरक्षा कुंजी बदल गइल। राउर डेटा सुरक्षित बा।',
              'डिवाइस हटि गेल आ सुरक्षा कुंजी बदलि गेल। अहाँक डेटा सुरक्षित अछि।',
              'डिभाइस हटाइयो र सुरक्षा की नयाँ संस्करणमा सारियो। तपाईंको डेटा सुरक्षित छ।'
            )
          );
        } else {
          showToast('Could not revoke device.');
        }
      } else {
        const { revokeRegisteredDevice } = await import('../utils/deviceManager');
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
              <span>{p('Connected Devices & Keys', 'जुड़े हुए फोन और सुरक्षा कुंजी', 'जुड़ल फोन आ कुंजी', 'जुड़ल फोन आ कुंजी', 'जडान भएका फोन र सुरक्षा की')}</span>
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
            'Sign in with your Google Account to manage connected phones and encryption keys.',
            'जुड़े हुए फोन और सुरक्षा कुंजी नियंत्रित करने के लिए अपने Google Account से लॉगिन करें।',
            'जुड़ल फोन देखे खातिर अपना Google Account से लॉगिन करीं।',
            'जुड़ल फोन देखबाक लेल अपन Google Account सँ लॉगिन करू।',
            'जडान भएका फोनहरू र सुरक्षा की व्यवस्थापन गर्न Google Account बाट लगइन गर्नुहोस्।'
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

          {/* End-to-End Encryption & Key Recovery Card */}
          <div className="neu-card rounded-2xl p-4 space-y-3" data-testid="e2ee-key-management-card">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Lock className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <div>
                  <h3 className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                    {p('End-to-End Encryption Vault', 'एंड-टू-एंड एन्क्रिप्शन तिजोरी', 'एंड-टू-एंड एन्क्रिप्शन तिजोरी', 'एंड-टू-एंड एन्क्रिप्शन तिजोरी', 'एन्ड-टु-एन्ड इन्क्रिप्सन भल्ट')}
                  </h3>
                  <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8]">
                    {keyStatus.ready
                      ? p(
                          `Active Key Epoch ${keyStatus.keyEpoch} • ID ${keyStatus.fingerprint?.slice(0, 8) || ''}`,
                          `सक्रिय कुंजी संस्करण ${keyStatus.keyEpoch} • पहचान ${keyStatus.fingerprint?.slice(0, 8) || ''}`,
                          `सक्रिय कुंजी ${keyStatus.keyEpoch} • पहचान ${keyStatus.fingerprint?.slice(0, 8) || ''}`,
                          `सक्रिय कुंजी ${keyStatus.keyEpoch} • पहचान ${keyStatus.fingerprint?.slice(0, 8) || ''}`,
                          `सक्रिय की संस्करण ${keyStatus.keyEpoch} • ID ${keyStatus.fingerprint?.slice(0, 8) || ''}`
                        )
                      : p(
                          'Unlock required on this replacement phone',
                          'इस नए फोन पर एन्क्रिप्शन कुंजी अनलॉक करें',
                          'एह नया फोन पर कुंजी अनलॉक करीं',
                          'एहि नव फोन पर कुंजी अनलॉक करू',
                          'यो नयाँ फोनमा इन्क्रिप्सन की अनलक गर्नुहोस्'
                        )}
                  </p>
                </div>
              </div>
              <span
                className={`text-[10px] font-extrabold px-2 py-0.5 rounded-lg shrink-0 ${
                  keyStatus.ready
                    ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                }`}
              >
                {keyStatus.ready
                  ? p('Unlocked', 'अनलॉक', 'अनलॉक', 'अनलॉक', 'अनलक')
                  : p('Locked', 'लॉक', 'लॉक', 'लॉक', 'लक')}
              </span>
            </div>

            <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-[11px] font-semibold text-amber-900 dark:text-amber-200 leading-relaxed">
              {getKeyLossPermanentWarning(language)}
            </div>

            {/* Passphrase Setup */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-bold text-[#18243A] dark:text-[#EFF4FB]">
                  {p('Recovery Passphrase', 'रिकवरी पासफ़्रेज़', 'रिकवरी पासफ़्रेज़', 'रिकवरी पासफ़्रेज़', 'रिकभरी पासफ्रेज')}
                </span>
                <span className="font-bold text-[#68758A] dark:text-[#94A3B8]">
                  {keyStatus.hasRecoveryPassphrase
                    ? p('Configured', 'सेट है', 'सेट बा', 'सेट अछि', 'सेट छ')
                    : p('Not Set', 'सेट नहीं', 'सेट नइखे', 'सेट नहि', 'सेट छैन')}
                </span>
              </div>
              <div className="flex gap-2">
                <input
                  type="password"
                  value={passphraseInput}
                  onChange={(e) => setPassphraseInput(e.target.value)}
                  placeholder={p(
                    'Enter new passphrase (min 6 chars)',
                    'नया पासफ़्रेज़ लिखें (कम से कम ६ अक्षर)',
                    'नया पासफ़्रेज़ लिखीं',
                    'नव पासफ़्रेज़ लिखू',
                    'नयाँ पासफ्रेज लेख्नुहोस्'
                  )}
                  className="flex-1 min-w-0 px-3 py-2 rounded-xl neu-inset-sm bg-transparent text-xs text-[#18243A] dark:text-[#EFF4FB] outline-none"
                />
                <button
                  type="button"
                  disabled={Boolean(keyBusy) || passphraseInput.trim().length < 6}
                  onClick={() => void handleSavePassphrase()}
                  className="px-3 py-2 rounded-xl neu-btn-blue text-white text-xs font-extrabold cursor-pointer disabled:opacity-50 shrink-0"
                >
                  {p('Save', 'सेव करें', 'सेव करीं', 'सेव करू', 'सेभ')}
                </button>
              </div>
            </div>

            {/* Recovery Code + Key Rotation + Unlock New Phone Actions */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                disabled={Boolean(keyBusy)}
                onClick={() => void handleGenerateRecoveryCode()}
                className="min-h-[38px] px-3 py-1.5 rounded-xl neu-btn text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <KeyRound className="w-3.5 h-3.5 text-[#2455C5] dark:text-[#7BA5FF]" />
                <span>{p('Recovery Code', 'रिकवरी कोड', 'रिकवरी कोड', 'रिकवरी कोड', 'रिकभरी कोड')}</span>
              </button>

              <button
                type="button"
                disabled={Boolean(keyBusy) || !keyStatus.ready}
                onClick={() => void handleRotateEncryptionKey()}
                className="min-h-[38px] px-3 py-1.5 rounded-xl neu-btn text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RotateCw className="w-3.5 h-3.5 text-[#2455C5] dark:text-[#7BA5FF]" />
                <span>{p('Rotate Key', 'कुंजी बदलें', 'कुंजी बदलीं', 'कुंजी बदलू', 'की परिवर्तन')}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  setShowUnlockModal(true);
                }}
                className="min-h-[38px] px-3 py-1.5 rounded-xl neu-btn text-xs font-extrabold text-[#2455C5] dark:text-[#7BA5FF] flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>{p('Recover Key', 'नया फोन अनलॉक', 'नया फोन अनलॉक', 'नव फोन अनलॉक', 'नयाँ फोन अनलक')}</span>
              </button>
            </div>

            {generatedRecoveryCode && (
              <div className="p-3 rounded-xl neu-inset-sm space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300 uppercase">
                    {p('Save This Recovery Code Safely', 'यह रिकवरी कोड सुरक्षित स्थान पर रखें', 'ई रिकवरी कोड सुरक्षित राखीं', 'ई रिकवरी कोड सुरक्षित राखू', 'यो रिकभरी कोड सुरक्षित राख्नुहोस्')}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(generatedRecoveryCode).catch(() => {});
                      showToast(p('Recovery Code copied.', 'रिकवरी कोड कॉपी हुआ।', 'रिकवरी कोड कॉपी भइल।', 'रिकवरी कोड कॉपी भेल।', 'रिकभरी कोड कपी भयो।'));
                    }}
                    className="text-[11px] font-extrabold text-[#2455C5] dark:text-[#7BA5FF] flex items-center gap-1 cursor-pointer"
                  >
                    <Copy className="w-3 h-3" />
                    <span>{p('Copy', 'कॉपी', 'कॉपी', 'कॉपी', 'कपी')}</span>
                  </button>
                </div>
                <p className="text-xs font-mono font-extrabold text-[#18243A] dark:text-[#EFF4FB] break-all select-text">
                  {generatedRecoveryCode}
                </p>
              </div>
            )}
          </div>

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
                'Revoking a lost phone stops its sync access and can rotate your encryption key — your saved Cloud Database records stay intact.',
                'खोए हुए फोन को हटाने से उसका सिंक रुकता है और सुरक्षा कुंजी बदली जा सकती है — आपका क्लाउड डेटा कभी नहीं हटता।',
                'कौनो फोन हटवला पर सिर्फ ओकर सिंक रुकेला — राउर क्लाउड डेटा ना मिटेला।',
                'कोनो फोन हटएला पर केवल ओकर सिंक रुकि जाएत अछि — अहाँक क्लाउड डेटा सुरक्षित रहैत अछि।',
                'हराएको फोन हटाउँदा त्यस डिभाइसको सिङ्क रोकिन्छ र सुरक्षा की परिवर्तन गर्न सकिन्छ — तपाईंको क्लाउड डेटा सुरक्षित रहन्छ।'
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
            <label className="flex items-center gap-2 text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] cursor-pointer">
              <input
                type="checkbox"
                checked={rotateOnRevoke}
                onChange={(e) => setRotateOnRevoke(e.target.checked)}
                className="rounded"
              />
              <span>
                {p(
                  'Also rotate account encryption key (recommended if phone was lost)',
                  'सुरक्षा कुंजी भी बदलें (फोन खो जाने पर अनुशंसित)',
                  'सुरक्षा कुंजी भी बदलीं',
                  'सुरक्षा कुंजी सेहो बदलू',
                  'सुरक्षा की पनि परिवर्तन गर्नुहोस् (फोन हराएमा सिफारिस)'
                )}
              </span>
            </label>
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

      {/* Recover Encryption Key on Replacement Phone Modal */}
      {showUnlockModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[72] bg-[#18243A]/60 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-sm neu-card rounded-3xl p-5 bg-[#EAF0F8] dark:bg-[#151E2E] space-y-4">
            <h3 className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
              {p('Unlock Encrypted Records', 'एन्क्रिप्टेड रिकॉर्ड अनलॉक करें', 'एन्क्रिप्टेड रिकॉर्ड अनलॉक करीं', 'एन्क्रिप्टेड रिकॉर्ड अनलॉक करू', 'इन्क्रिप्टेड रेकर्ड अनलक गर्नुहोस्')}
            </h3>
            <div className="grid grid-cols-3 gap-1.5 text-[11px]">
              {(['passphrase', 'recovery_code', 'portable_key'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setUnlockMode(m)}
                  className={`py-1.5 px-2 rounded-lg font-extrabold cursor-pointer ${
                    unlockMode === m
                      ? 'neu-btn-blue text-white'
                      : 'neu-btn text-[#68758A] dark:text-[#94A3B8]'
                  }`}
                >
                  {m === 'passphrase'
                    ? p('Passphrase', 'पासफ़्रेज़', 'पासफ़्रेज़', 'पासफ़्रेज़', 'पासफ्रेज')
                    : m === 'recovery_code'
                    ? p('Code', 'कोड', 'कोड', 'कोड', 'कोड')
                    : p('Key', 'कुंजी', 'कुंजी', 'कुंजी', 'की')}
                </button>
              ))}
            </div>
            <input
              type={unlockMode === 'passphrase' ? 'password' : 'text'}
              value={unlockSecretInput}
              onChange={(e) => setUnlockSecretInput(e.target.value)}
              placeholder={
                unlockMode === 'passphrase'
                  ? p('Enter recovery passphrase', 'रिकवरी पासफ़्रेज़ लिखें', 'रिकवरी पासफ़्रेज़ लिखीं', 'रिकवरी पासफ़्रेज़ लिखू', 'रिकभरी पासफ्रेज लेख्नुहोस्')
                  : unlockMode === 'recovery_code'
                  ? 'GAULE-REC-...'
                  : 'GHAULE-KEY-V3:...'
              }
              className="w-full px-3 py-2.5 rounded-xl neu-inset-sm bg-transparent text-xs text-[#18243A] dark:text-[#EFF4FB] outline-none"
            />
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setShowUnlockModal(false)}
                className="min-h-[42px] rounded-xl neu-btn text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] cursor-pointer"
              >
                {p('Cancel', 'रद्द करें', 'रद्द करीं', 'रद्द करू', 'रद्द गर्नुहोस्')}
              </button>
              <button
                type="button"
                disabled={Boolean(keyBusy) || !unlockSecretInput.trim()}
                onClick={() => void handleUnlockOnReplacementPhone()}
                className="min-h-[42px] rounded-xl neu-btn-blue text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
              >
                {p('Unlock', 'अनलॉक करें', 'अनलॉक करीं', 'अनलॉक करू', 'अनलक गर्नुहोस्')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

