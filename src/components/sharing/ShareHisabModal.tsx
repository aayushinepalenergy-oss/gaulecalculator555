/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — OWNER SHARE HISAB MODAL
 *
 * Lets the record owner generate an unpredictable cryptographic Share ID,
 * copy/share it, set an optional expiration date, enable/disable sharing,
 * revoke access immediately, and inspect basic sharing activity.
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Share2,
  Copy,
  Check,
  ShieldCheck,
  Lock,
  Calendar,
  Eye,
  RefreshCw,
  Ban,
  Power,
  WifiOff,
  Clock,
  ExternalLink,
  KeyRound,
} from 'lucide-react';
import { Language } from '../../types';
import {
  OwnerShareRecord,
  SharedHisabAccessLog,
  SharedHisabSyncState,
  ShareRecordDraft,
} from '../../types/sharedHisab';
import { sharedHisabService } from '../../firebase/sharedHisabService';
import {
  buildSharedHisabCopyMessage,
  getDisplaySyncStatus,
  getModuleDisplayLabel,
  getStatusDisplayLabel,
} from '../../utils/sharedHisabEngine';
import { pick5 } from '../../utils/i18nHelper';
import { playTapSound, playSuccessSound } from '../../utils/audio';
import { NepaliBSDatePicker } from '../common/NepaliBSDatePicker';
import { localizeNumberString } from '../../utils/universalTranslator';
import { copyTextSafe, shareTextNative } from '../../utils/androidBridge';
import { reportAppError, sanitizeUserFacingMessage } from '../../utils/errorSystem';
import { authManager } from '../../utils/authManager';

export interface ShareHisabModalProps {
  isOpen: boolean;
  onClose: () => void;
  language: Language;
  draft: ShareRecordDraft | null;
  preferredShareId?: string;
  showToast?: (msg: string) => void;
}

type ExpiryPreset = 'none' | '24h' | '7d' | '30d' | 'custom';

function statusBadgeStyle(status: SharedHisabSyncState): string {
  switch (status) {
    case 'shared_successfully':
      return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
    case 'share_pending':
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30';
    case 'disabled':
      return 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30';
    case 'expired':
      return 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30';
    case 'revoked':
    case 'access_denied':
    default:
      return 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30';
  }
}

export const ShareHisabModal: React.FC<ShareHisabModalProps> = ({
  isOpen,
  onClose,
  language,
  draft,
  preferredShareId,
  showToast,
}) => {
  const p = (en: string, hi: string, bho: string, mai: string, ne: string) =>
    pick5(language, { en, hi, bho, mai, ne }, 'ShareHisabModal');

  const [activeShare, setActiveShare] = useState<OwnerShareRecord | null>(null);
  const [expiryPreset, setExpiryPreset] = useState<ExpiryPreset>('none');
  const [customExpiryDate, setCustomExpiryDate] = useState<string>('');
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean>(false);
  const [confirmRevoke, setConfirmRevoke] = useState<boolean>(false);
  const [showActivity, setShowActivity] = useState<boolean>(false);
  const [activityLogs, setActivityLogs] = useState<SharedHisabAccessLog[]>([]);
  const [loadingLogs, setLoadingLogs] = useState<boolean>(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true
  );

  const [currentUser, setCurrentUser] = useState(() => authManager.getCurrentUser());
  const isSignedInAccount = Boolean(
    currentUser && !currentUser.isGuest && currentUser.uid && !currentUser.uid.startsWith('guest_')
  );

  useEffect(() => {
    const unsubAuth = authManager.subscribe((u) => setCurrentUser(u));
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      unsubAuth();
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    if (!isOpen || !draft) return;
    setErrorMsg(null);
    setConfirmRevoke(false);
    setShowActivity(false);
    setActivityLogs([]);

    const existing = sharedHisabService.findExistingShareForRecord(
      draft.originalRecordId,
      draft.moduleType
    );
    setActiveShare(existing);

    if (existing?.expiresAtMs) {
      setExpiryPreset('custom');
      const d = new Date(existing.expiresAtMs);
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      setCustomExpiryDate(`${yyyy}-${mm}-${dd}`);
    } else {
      setExpiryPreset('none');
      setCustomExpiryDate('');
    }

    const onHardwareBack = (ev: Event) => {
      ev.preventDefault();
      onClose();
    };
    window.addEventListener('ghaule-hardware-back', onHardwareBack);
    return () => window.removeEventListener('ghaule-hardware-back', onHardwareBack);
  }, [isOpen, draft, onClose]);

  const computedExpiryMs = useMemo<number | null>(() => {
    const now = Date.now();
    if (expiryPreset === 'none') return null;
    if (expiryPreset === '24h') return now + 24 * 60 * 60 * 1000;
    if (expiryPreset === '7d') return now + 7 * 24 * 60 * 60 * 1000;
    if (expiryPreset === '30d') return now + 30 * 24 * 60 * 60 * 1000;
    if (expiryPreset === 'custom' && customExpiryDate) {
      const parsed = new Date(`${customExpiryDate}T23:59:59`);
      if (!Number.isNaN(parsed.getTime()) && parsed.getTime() > now) {
        return parsed.getTime();
      }
    }
    return null;
  }, [expiryPreset, customExpiryDate]);

  if (!isOpen || !draft) return null;

  const currencySymbol = draft.currency === 'INR' ? '₹' : language === 'en' ? 'Rs.' : 'रु';
  const fmtMoney = (n: number) => `${currencySymbol} ${localizeNumberString((n || 0).toLocaleString(), language)}`;
  const effectiveStatus = activeShare ? getDisplaySyncStatus(activeShare) : null;

  const handleGenerateOrUpdate = async (forceNewId = false) => {
    playTapSound();
    setErrorMsg(null);
    if (expiryPreset === 'custom' && !computedExpiryMs) {
      setErrorMsg(
        p(
          'Please pick a future expiration date.',
          'कृपया भविष्य की समाप्ति तिथि चुनें।',
          'कृपया आगे के समाप्ति तारीख चुनीं।',
          'कृपया भविष्यक समाप्ति तिथि चुनू।',
          'कृपया भविष्यको म्याद मिति छान्नुहोस्।'
        )
      );
      return;
    }

    setIsBusy(true);
    try {
      const result = await sharedHisabService.createOrUpdateShare(draft, {
        expiresAtMs: computedExpiryMs,
        existingShareId: forceNewId ? undefined : activeShare?.status !== 'revoked' ? activeShare?.shareId : undefined,
        preferredShareId: forceNewId ? undefined : preferredShareId,
      });
      setActiveShare(result);
      playSuccessSound();
      if (showToast) {
        showToast(
          result.syncState === 'shared_successfully'
            ? p(
                `Shared Successfully: ${result.shareId}`,
                `सफलतापूर्वक शेयर हुआ: ${result.shareId}`,
                `सफलतापूर्वक शेयर भइल: ${result.shareId}`,
                `सफलतापूर्वक शेयर भेल: ${result.shareId}`,
                `सफलतापूर्वक शेयर भयो: ${result.shareId}`
              )
            : p(
                'Saved as Share Pending. Will publish automatically when online.',
                'Share Pending के रूप में सहेजा गया। ऑनलाइन होने पर अपने-आप शेयर होगा।',
                'Share Pending में सेव भइल। ऑनलाइन होखते अपने-आप शेयर हो जाई।',
                'Share Pending मे सेव भेल। ऑनलाइन भेला पर स्वतः शेयर होयत।',
                'Share Pending मा सुरक्षित भयो। इन्टरनेट जोडिएपछि स्वतः शेयर हुनेछ।'
              )
        );
      }
    } catch (err: any) {
      reportAppError(err, { context: 'shared_hisab_create', language, silent: true });
      setErrorMsg(sanitizeUserFacingMessage(err, 'firebase_database', language));
    } finally {
      setIsBusy(false);
    }
  };

  const handleCopyId = async () => {
    if (!activeShare) return;
    playTapSound();
    const ok = await copyTextSafe(activeShare.shareId);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      showToast?.(
        p(
          `Share ID copied: ${activeShare.shareId}`,
          `Share ID कॉपी हुआ: ${activeShare.shareId}`,
          `Share ID कॉपी भइल: ${activeShare.shareId}`,
          `Share ID कॉपी भेल: ${activeShare.shareId}`,
          `Share ID कपी भयो: ${activeShare.shareId}`
        )
      );
    } else {
      setErrorMsg('Clipboard copy unavailable on this browser.');
    }
  };

  const handleNativeShare = async () => {
    if (!activeShare) return;
    playTapSound();
    const message = buildSharedHisabCopyMessage(activeShare, language);
    const sharedNatively = await shareTextNative(
      `GAULE Shared Hisab (${activeShare.shareId})`,
      message
    );
    if (!sharedNatively) {
      const copiedOk = await copyTextSafe(message);
      if (copiedOk) {
        showToast?.(p('Copied to clipboard', 'क्लिपबोर्ड पर कॉपी हुआ', 'क्लिपबोर्ड पर कॉपी भइल', 'क्लिपबोर्ड पर कॉपी भेल', 'क्लिपबोर्डमा कपी भयो'));
      }
    }
  };

  const handleToggleEnabled = async () => {
    if (!activeShare || activeShare.status === 'revoked') return;
    playTapSound();
    setIsBusy(true);
    setErrorMsg(null);
    try {
      const nextEnabled = activeShare.status !== 'active';
      const updated = await sharedHisabService.setShareEnabled(activeShare.shareId, nextEnabled);
      setActiveShare(updated);
      showToast?.(
        nextEnabled
          ? p('Sharing enabled', 'शेयरिंग चालू की गई', 'शेयरिंग चालू भइल', 'शेयरिंग चालू भेल', 'शेयरिङ सक्रिय भयो')
          : p('Sharing paused', 'शेयरिंग अस्थायी रूप से बंद की गई', 'शेयरिंग बंद भइल', 'शेयरिंग बंद भेल', 'शेयरिङ निष्क्रिय भयो')
      );
    } catch (err: any) {
      reportAppError(err, { context: 'shared_hisab_toggle', language, silent: true });
      setErrorMsg(sanitizeUserFacingMessage(err, 'firebase_database', language));
    } finally {
      setIsBusy(false);
    }
  };

  const handleRevoke = async () => {
    if (!activeShare) return;
    playTapSound();
    setIsBusy(true);
    setErrorMsg(null);
    try {
      const revoked = await sharedHisabService.revokeShare(activeShare.shareId);
      setActiveShare(revoked);
      setConfirmRevoke(false);
      showToast?.(
        p(
          'Share ID revoked immediately. Viewers can no longer access it.',
          'Share ID तुरंत रद्द कर दिया गया। अब कोई इसे नहीं देख सकेगा।',
          'Share ID तुरंत रद्द हो गइल। अब केहू एकरा ना देख पाई।',
          'Share ID तुरंत रद्द भेल। आब कोनो दर्शक नहि देखि सकत।',
          'Share ID तुरुन्तै रद्द गरियो। अब कसैले हेर्न सक्नेछैन।'
        )
      );
    } catch (err: any) {
      reportAppError(err, { context: 'shared_hisab_revoke', language, silent: true });
      setErrorMsg(sanitizeUserFacingMessage(err, 'firebase_database', language));
    } finally {
      setIsBusy(false);
    }
  };

  const handleLoadActivity = async () => {
    if (!activeShare) return;
    playTapSound();
    const nextOpen = !showActivity;
    setShowActivity(nextOpen);
    if (!nextOpen) return;
    setLoadingLogs(true);
    try {
      const logs = await sharedHisabService.getShareActivityLogs(activeShare.shareId);
      setActivityLogs(logs);
    } finally {
      setLoadingLogs(false);
    }
  };

  const minDateStr = (() => {
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    return `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(
      tomorrow.getDate()
    ).padStart(2, '0')}`;
  })();

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#18243A]/55 p-3 overflow-y-auto" data-no-translate="true">
      <div className="w-full max-w-md bg-[#EAF0F8] dark:bg-[#151E2E] rounded-3xl shadow-2xl border border-white/60 dark:border-white/10 overflow-hidden my-auto max-h-[92vh] flex flex-col text-[#18243A] dark:text-[#EFF4FB]">
        {/* Header */}
        <div className="neu-blue-panel px-4 py-3.5 flex items-center justify-between gap-2.5 text-white shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
              <Share2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold tracking-tight truncate">
                {p('Share Hisab (Read-Only)', 'हिसाब शेयर करें (Read-Only)', 'हिसाब शेयर करीं (Read-Only)', 'हिसाब शेयर करू (Read-Only)', 'हिसाब शेयर गर्नुहोस् (Read-Only)')}
              </h3>
              <p className="text-[11px] text-[#DCE7FF] truncate">
                {getModuleDisplayLabel(draft.moduleType, language)} • {draft.recordTitle}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              playTapSound();
              onClose();
            }}
            aria-label="Close Share Modal"
            className="w-9 h-9 rounded-xl bg-white/15 hover:bg-white/25 border border-white/20 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
          {/* Read-Only Security Notice */}
          <div className="neu-inset-sm rounded-2xl p-3 flex items-start gap-2.5">
            <ShieldCheck className="w-4.5 h-4.5 text-[#2455C5] dark:text-[#7BA5FF] shrink-0 mt-0.5" />
            <div className="text-[11px] text-[#475569] dark:text-[#CBD5E1] leading-relaxed">
              <span className="font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                {p('Strict Read-Only Protection:', 'सख्त रीड-ओनली सुरक्षा:', 'सख्त रीड-ओनली सुरक्षा:', 'सख्त रीड-ओनली सुरक्षा:', 'कडा Read-Only सुरक्षा:')}
              </span>{' '}
              {p(
                'Only this selected record snapshot is shared. Viewers cannot edit, delete, add entries, or access your other private records.',
                'केवल यही चुना हुआ रिकॉर्ड शेयर होगा। देखने वाला व्यक्ति इसे बदल, हटा या आपके अन्य निजी रिकॉर्ड नहीं देख सकता।',
                'सिर्फ इहे चुनल रिकॉर्ड शेयर होई। देखे वाला आदमी बदल, हटा भा दोसर निजी रिकॉर्ड ना देख पाई।',
                'केवल इहे चुनल रिकॉर्ड शेयर होयत। दर्शक बदल, मेटा वा अहाँक अन्य निजी रिकॉर्ड नहि देखि सकैत छथि।',
                'छानिएको यो रेकर्ड मात्र शेयर हुन्छ। हेर्ने व्यक्तिले सच्याउन, मेटाउन वा तपाईंको अन्य निजी रेकर्ड हेर्न सक्दैन।'
              )}
            </div>
          </div>

          {/* Offline Warning */}
          {!isOnline && (
            <div className="rounded-2xl p-3 bg-amber-500/12 border border-amber-500/30 flex items-start gap-2.5 text-amber-800 dark:text-amber-300 text-xs">
              <WifiOff className="w-4 h-4 shrink-0 mt-0.5" />
              <p className="leading-snug font-semibold">
                {p(
                  'You are offline. Sharing requires internet—you can generate a Share ID now and it will queue as Share Pending until you reconnect.',
                  'आप ऑफलाइन हैं। शेयर करने के लिए इंटरनेट चाहिए—अभी Share ID बन जाएगी और ऑनलाइन होते ही शेयर हो जाएगी।',
                  'रउआ ऑफलाइन बानी। शेयर खातिर इंटरनेट चाहीं—अभी Share Pending में सेव होई आ ऑनलाइन होखते शेयर हो जाई।',
                  'अहाँ ऑफलाइन छी। शेयर लेल इंटरनेट चाही—एखन Share Pending मे सेव होयत आ ऑनलाइन भेला पर शेयर होयत।',
                  'तपाईं अफलाइन हुनुहुन्छ। शेयर गर्न इन्टरनेट चाहिन्छ—अहिले Share Pending मा बसिन्छ र अनलाइन हुँदा स्वतः शेयर हुन्छ।'
                )}
              </p>
            </div>
          )}

          {/* Pure Offline Mode Note */}
          {!isSignedInAccount && (
            <div className="rounded-2xl p-3 bg-[#2455C5]/10 border border-[#2455C5]/25 flex items-start gap-2.5 text-[#18243A] dark:text-[#CBD5E1] text-xs">
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-[#2455C5] dark:text-[#7BA5FF]" />
              <p className="leading-snug font-semibold">
                {p(
                  'Offline Device Mode: All records stay safely on this device. Use Export PDF or Share Text from the record menu anytime.',
                  'ऑफलाइन मोड: सभी रिकॉर्ड इस डिवाइस पर सुरक्षित हैं। रिकॉर्ड मेनू से कभी भी PDF या टेक्स्ट शेयर करें।',
                  'ऑफलाइन मोड: सब रिकॉर्ड एह डिवाइस पर सुरक्षित बा। रिकॉर्ड मेनू से कभी भी PDF भा टेक्स्ट शेयर करीं।',
                  'ऑफलाइन मोड: सभ रिकॉर्ड एहि डिवाइस पर सुरक्षित अछि। रिकॉर्ड मेनू सँ कखनो PDF वा टेक्स्ट शेयर करू।',
                  'अफलाइन मोड: सबै रेकर्ड यस उपकरणमा सुरक्षित छन्। रेकर्ड मेनुबाट जहिले पनि PDF वा टेक्स्ट शेयर गर्नुहोस्।'
                )}
              </p>
            </div>
          )}

          {/* Selected Record Preview Card */}
          <div className="neu-card rounded-2xl p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#68758A] dark:text-[#94A3B8]">
                  {getModuleDisplayLabel(draft.moduleType, language)}
                </p>
                <p className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate">
                  {draft.recordTitle}
                </p>
                {draft.customerName && (
                  <p className="text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8] truncate">
                    {draft.customerName}
                    {draft.periodLabel ? ` • ${draft.periodLabel}` : ''}
                  </p>
                )}
              </div>
              <span className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-[#2455C5]/10 text-[#2455C5] dark:text-[#7BA5FF] text-[10px] font-extrabold">
                <Lock className="w-3 h-3" />
                READ ONLY
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2 pt-1 tabular-nums">
              <div className="neu-inset-sm rounded-xl p-2 text-center">
                <p className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8]">
                  {p('Total', 'कुल', 'कुल', 'कुल', 'जम्मा')}
                </p>
                <p className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate">
                  {fmtMoney(draft.summary.totalAmount)}
                </p>
              </div>
              <div className="neu-inset-sm rounded-xl p-2 text-center">
                <p className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8]">
                  {p('Paid', 'जमा', 'जमा', 'जमा', 'भुक्तानी')}
                </p>
                <p className="text-xs font-extrabold text-emerald-700 dark:text-emerald-400 truncate">
                  {fmtMoney(draft.summary.paidAmount)}
                </p>
              </div>
              <div className="neu-inset-sm rounded-xl p-2 text-center">
                <p className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8]">
                  {p('Balance', 'बाकी', 'बाकी', 'बाकी', 'बाँकी')}
                </p>
                <p className="text-xs font-extrabold text-[#2455C5] dark:text-[#7BA5FF] truncate">
                  {fmtMoney(draft.summary.balanceAmount)}
                </p>
              </div>
            </div>
          </div>

          {/* Active Share ID Card */}
          {activeShare && (
            <div className="neu-card rounded-2xl p-3.5 space-y-3 border border-[#2455C5]/20">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#68758A] dark:text-[#94A3B8] flex items-center gap-1">
                  <KeyRound className="w-3.5 h-3.5 text-[#2455C5] dark:text-[#7BA5FF]" />
                  <span>{p('Unique Share ID', 'यूनिक Share ID', 'यूनिक Share ID', 'यूनिक Share ID', 'युनिक Share ID')}</span>
                </span>
                {effectiveStatus && (
                  <span
                    className={`text-[10px] font-extrabold px-2.5 py-0.5 rounded-lg border ${statusBadgeStyle(
                      effectiveStatus
                    )}`}
                  >
                    {getStatusDisplayLabel(effectiveStatus, language)}
                  </span>
                )}
              </div>

              <div className="neu-inset rounded-2xl px-3.5 py-3 flex items-center justify-between gap-2">
                <code className="text-base sm:text-lg font-black tracking-widest text-[#2455C5] dark:text-[#7BA5FF] font-mono select-all">
                  {activeShare.shareId}
                </code>
                <button
                  type="button"
                  onClick={handleCopyId}
                  className="min-h-[40px] px-3 rounded-xl neu-btn-blue text-xs font-extrabold flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  <span>{copied ? p('Copied', 'कॉपी हुआ', 'कॉपी भइल', 'कॉपी भेल', 'कपी भयो') : p('Copy ID', 'Copy ID', 'Copy ID', 'Copy ID', 'Copy ID')}</span>
                </button>
              </div>

              {/* Quick Share & Activity Row */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleNativeShare}
                  disabled={activeShare.status === 'revoked'}
                  className="min-h-[44px] px-3 rounded-xl neu-btn text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  <ExternalLink className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF]" />
                  <span>{p('Share ID', 'शेयर करें', 'शेयर करीं', 'शेयर करू', 'शेयर गर्नुहोस्')}</span>
                </button>
                <button
                  type="button"
                  onClick={handleLoadActivity}
                  className="min-h-[44px] px-3 rounded-xl neu-btn text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Eye className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF]" />
                  <span>
                    {p('Activity', 'गतिविधि', 'गतिविधि', 'गतिविधि', 'गतिविधि')}
                    {typeof activeShare.viewCount === 'number' && activeShare.viewCount > 0
                      ? ` (${activeShare.viewCount})`
                      : ''}
                  </span>
                </button>
              </div>

              {/* Owner Controls: Enable/Disable & Revoke */}
              {activeShare.status !== 'revoked' ? (
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleToggleEnabled}
                    className={`min-h-[44px] px-3 rounded-xl neu-btn text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer ${
                      activeShare.status === 'active'
                        ? 'text-amber-700 dark:text-amber-300'
                        : 'text-emerald-700 dark:text-emerald-300'
                    }`}
                  >
                    <Power className="w-4 h-4" />
                    <span>
                      {activeShare.status === 'active'
                        ? p('Disable Share', 'शेयर रोकें', 'शेयर रोकीं', 'शेयर रोकू', 'शेयर रोक्नुहोस्')
                        : p('Enable Share', 'शेयर चालू करें', 'शेयर चालू करीं', 'शेयर चालू करू', 'शेयर खोल्नुहोस्')}
                    </span>
                  </button>

                  {!confirmRevoke ? (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        playTapSound();
                        setConfirmRevoke(true);
                      }}
                      className="min-h-[44px] px-3 rounded-xl neu-btn text-xs font-extrabold text-rose-600 dark:text-rose-400 flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Ban className="w-4 h-4" />
                      <span>{p('Revoke Access', 'एक्सेस रद्द करें', 'एक्सेस रद्द करीं', 'एक्सेस रद्द करू', 'पहुँच रद्द गर्नुहोस्')}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={handleRevoke}
                      className="min-h-[44px] px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Ban className="w-4 h-4" />
                      <span>{p('Confirm Revoke', 'पक्का रद्द करें', 'पक्का रद्द करीं', 'पक्का रद्द करू', 'रद्द निश्चित गर्नुहोस्')}</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="rounded-xl p-2.5 bg-rose-500/10 border border-rose-500/25 text-xs font-semibold text-rose-700 dark:text-rose-300">
                  {p(
                    'This Share ID is permanently revoked. Generate a brand-new Share ID below if you wish to share this record again.',
                    'यह Share ID स्थायी रूप से रद्द है। दुबारा शेयर करने के लिए नीचे नया Share ID बनाएं।',
                    'ई Share ID हमेशा खातिर रद्द बा। फेर शेयर करे खातिर नीचे नया Share ID बनाईं।',
                    'ई Share ID स्थायी रूप सँ रद्द अछि। पुनः शेयर करबाक लेल नीचे नव Share ID बनाउ।',
                    'यो Share ID स्थायी रूपमा रद्द गरिएको छ। पुनः शेयर गर्न तल नयाँ Share ID बनाउनुहोस्।'
                  )}
                </div>
              )}

              {/* Activity Logs Drawer */}
              {showActivity && (
                <div className="neu-inset-sm rounded-xl p-3 space-y-2">
                  <p className="text-[11px] font-extrabold text-[#68758A] dark:text-[#94A3B8] flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5" />
                    <span>{p('Recent Sharing Activity', 'हालिया शेयर गतिविधि', 'हाल के शेयर गतिविधि', 'हालक शेयर गतिविधि', 'हालको शेयर गतिविधि')}</span>
                  </p>
                  {loadingLogs ? (
                    <p className="text-xs text-[#68758A] dark:text-[#94A3B8]">Loading...</p>
                  ) : activityLogs.length === 0 ? (
                    <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8]">
                      {p(
                        'No viewer views recorded yet.',
                        'अभी तक किसी दर्शक ने यह रिकॉर्ड नहीं खोला है।',
                        'अभी तक केहू ई रिकॉर्ड ना खोलले बा।',
                        'एखन धरि कोनो दर्शक ई रिकॉर्ड नहि खोलने छथि।',
                        'अहिलेसम्म कसैले यो रेकर्ड खोलेको छैन।'
                      )}
                    </p>
                  ) : (
                    <div className="space-y-1.5 max-h-36 overflow-y-auto">
                      {activityLogs.map((log) => (
                        <div
                          key={log.id}
                          className="flex items-center justify-between gap-2 text-[11px] bg-white/60 dark:bg-white/5 px-2.5 py-1.5 rounded-lg"
                        >
                          <span className="font-bold text-[#18243A] dark:text-[#EFF4FB] truncate">
                            {log.viewerLabel}
                          </span>
                          <span className="text-[10px] text-[#68758A] dark:text-[#94A3B8] shrink-0 tabular-nums">
                            {new Date(log.accessedAtMs).toLocaleString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Optional Expiration Date Controls */}
          <div className="neu-card rounded-2xl p-3.5 space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
              <Calendar className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF]" />
              <span>{p('Optional Expiration Date', 'वैकल्पिक समाप्ति तिथि', 'वैकल्पिक समाप्ति तारीख', 'वैकल्पिक समाप्ति तिथि', 'वैकल्पिक म्याद मिति')}</span>
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {(
                [
                  { id: 'none', label: p('Never', 'कोई नहीं', 'ना', 'नहि', 'छैन') },
                  { id: '24h', label: '24h' },
                  { id: '7d', label: '7d' },
                  { id: '30d', label: '30d' },
                  { id: 'custom', label: p('Date', 'तिथि', 'तारीख', 'तिथि', 'मिति') },
                ] as Array<{ id: ExpiryPreset; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    playTapSound();
                    setExpiryPreset(opt.id);
                  }}
                  className={`min-h-[38px] rounded-xl text-[11px] font-extrabold transition-all cursor-pointer ${
                    expiryPreset === opt.id
                      ? 'neu-btn-blue text-white'
                      : 'neu-btn text-[#68758A] dark:text-[#94A3B8]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {expiryPreset === 'custom' && (
              <NepaliBSDatePicker
                value={customExpiryDate || minDateStr}
                onChange={(iso) => setCustomExpiryDate(iso)}
                language={language}
              />
            )}
          </div>

          {/* Error Banner */}
          {errorMsg && (
            <div className="rounded-xl p-3 bg-rose-500/12 border border-rose-500/30 text-xs font-bold text-rose-700 dark:text-rose-300">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Footer Primary CTA */}
        <div className="p-3.5 border-t border-[#C5CFDD]/60 dark:border-white/10 bg-[#EAF0F8] dark:bg-[#151E2E] flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isBusy || !isSignedInAccount}
            onClick={() => handleGenerateOrUpdate(activeShare?.status === 'revoked')}
            className="flex-1 min-h-[48px] rounded-2xl neu-btn-blue text-xs font-extrabold flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
          >
            {isBusy ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <KeyRound className="w-4 h-4" />
            )}
            <span>
              {!activeShare || activeShare.status === 'revoked'
                ? p('Generate Share ID', 'Generate Share ID', 'Generate Share ID', 'Generate Share ID', 'Generate Share ID')
                : p('Update Shared Snapshot', 'शेयर रिकॉर्ड अपडेट करें', 'शेयर रिकॉर्ड अपडेट करीं', 'शेयर रिकॉर्ड अपडेट करू', 'शेयर रेकर्ड अपडेट गर्नुहोस्')}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
