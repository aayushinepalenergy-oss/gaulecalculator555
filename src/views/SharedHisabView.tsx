/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — SHARED HISAB VIEW (VIEWER READ-ONLY + OWNER SHARED RECORDS HUB)
 *
 * Security Guarantees:
 * - Viewer tab displays ONLY authorized read-only fields fetched live from Firestore server.
 * - Zero edit, delete, add-transaction, or owner-account controls exist in Viewer mode.
 * - Clearly shows original owner name, READ ONLY badge, and live status banners
 *   (Shared Successfully, Share Pending, Expired, Revoked, Access Denied).
 * - Owner tab manages only the signed-in user's own shared records.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  Search,
  Lock,
  ShieldCheck,
  User,
  Calendar,
  Ban,
  Copy,
  Check,
  Share2,
  Eye,
  Power,
  RefreshCw,
  Clock,
  WifiOff,
  AlertTriangle,
  Trash2,
  FileText,
  KeyRound,
  ArrowRight,
} from 'lucide-react';
import { Language, UserProfile } from '../types';
import {
  OwnerShareRecord,
  SharedHisabAccessLog,
  SharedHisabDocument,
  SharedHisabSyncState,
  ViewerSavedShareBookmark,
} from '../types/sharedHisab';
import { sharedHisabService } from '../firebase/sharedHisabService';
import {
  buildSharedHisabCopyMessage,
  getDisplaySyncStatus,
  getModuleDisplayLabel,
  getStatusDisplayLabel,
  normalizeShareIdInput,
} from '../utils/sharedHisabEngine';
import { pick5 } from '../utils/i18nHelper';
import { playTapSound, playSuccessSound } from '../utils/audio';
import { localizeNumberString } from '../utils/universalTranslator';
import { copyTextSafe, shareTextNative } from '../utils/androidBridge';
import { reportAppError, sanitizeUserFacingMessage } from '../utils/errorSystem';

interface SharedHisabViewProps {
  language: Language;
  user?: UserProfile | null;
  initialShareId?: string | null;
  onConsumeInitialShareId?: () => void;
  showToast: (msg: string) => void;
}

function getStatusClasses(status: SharedHisabSyncState): string {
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

export const SharedHisabView: React.FC<SharedHisabViewProps> = ({
  language,
  user,
  initialShareId,
  onConsumeInitialShareId,
  showToast,
}) => {
  const p = (en: string, hi: string, bho: string, mai: string, ne: string) =>
    pick5(language, { en, hi, bho, mai, ne }, 'SharedHisabView');

  const [activeTab, setActiveTab] = useState<'search' | 'owned'>('search');

  // Viewer Search State
  const [shareIdInput, setShareIdInput] = useState<string>(() =>
    initialShareId ? normalizeShareIdInput(initialShareId) : ''
  );
  const [isSearching, setIsSearching] = useState<boolean>(false);
  const [viewedRecord, setViewedRecord] = useState<SharedHisabDocument | null>(null);
  const [isOwnerViewingOwn, setIsOwnerViewingOwn] = useState<boolean>(false);
  const [lookupError, setLookupError] = useState<{
    status: 'expired' | 'revoked' | 'access_denied' | 'offline' | 'invalid_id' | 'auth_required';
    message: string;
  } | null>(null);
  const [bookmarks, setBookmarks] = useState<ViewerSavedShareBookmark[]>(() =>
    sharedHisabService.getViewerBookmarks()
  );

  // Owner Management State
  const [ownerShares, setOwnerShares] = useState<OwnerShareRecord[]>(() =>
    sharedHisabService.getLocalOwnerShares()
  );
  const [isRefreshingOwner, setIsRefreshingOwner] = useState<boolean>(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [expandedActivityId, setExpandedActivityId] = useState<string | null>(null);
  const [activityMap, setActivityMap] = useState<Record<string, SharedHisabAccessLog[]>>({});
  const [loadingActivityId, setLoadingActivityId] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true
  );

  const isSignedIn = Boolean(user && !user.isGuest && user.uid && !user.uid.startsWith('guest_'));

  const syncLocalState = useCallback(() => {
    setOwnerShares(sharedHisabService.getLocalOwnerShares());
    setBookmarks(sharedHisabService.getViewerBookmarks());
  }, []);

  useEffect(() => {
    const unsub = sharedHisabService.subscribe(syncLocalState);
    const onOnline = () => {
      setIsOnline(true);
      void sharedHisabService.syncPendingOwnerShares();
    };
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    if (isSignedIn) {
      void sharedHisabService.refreshOwnerSharesFromCloud().then(setOwnerShares);
    }

    return () => {
      unsub();
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [isSignedIn, syncLocalState]);

  useEffect(() => {
    if (!initialShareId) return;
    const normalized = normalizeShareIdInput(initialShareId);
    if (!normalized) return;
    setActiveTab('search');
    setShareIdInput(normalized);
    void handleSearchShare(normalized);
    onConsumeInitialShareId?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialShareId]);

  const handleSearchShare = async (explicitId?: string) => {
    const targetId = normalizeShareIdInput(explicitId ?? shareIdInput);
    if (explicitId) setShareIdInput(targetId);
    playTapSound();
    setIsSearching(true);
    setLookupError(null);
    setViewedRecord(null);

    try {
      const outcome = await sharedHisabService.lookupSharedHisabById(targetId);
      if (outcome.ok) {
        setViewedRecord(outcome.record);
        setIsOwnerViewingOwn(outcome.isOwnerViewing);
        playSuccessSound();
      } else {
        setLookupError({
          status: outcome.status,
          message: sanitizeUserFacingMessage(outcome.message, 'cloud_sync', language),
        });
      }
    } finally {
      setIsSearching(false);
      syncLocalState();
    }
  };

  const handleRefreshOwnerShares = async () => {
    playTapSound();
    setIsRefreshingOwner(true);
    try {
      const merged = await sharedHisabService.refreshOwnerSharesFromCloud();
      setOwnerShares(merged);
      showToast(
        p(
          'Shared records refreshed',
          'शेयर किए गए रिकॉर्ड रिफ्रेश हुए',
          'शेयर रिकॉर्ड रिफ्रेश भइल',
          'शेयर रिकॉर्ड रिफ्रेश भेल',
          'शेयर रेकर्डहरू रिफ्रेस भयो'
        )
      );
    } finally {
      setIsRefreshingOwner(false);
    }
  };

  const handleCopyShareId = async (shareId: string) => {
    playTapSound();
    const ok = await copyTextSafe(shareId);
    if (ok) {
      setCopiedId(shareId);
      setTimeout(() => setCopiedId(null), 1800);
      showToast(`Copy ID: ${shareId}`);
    } else {
      showToast('Copy unavailable');
    }
  };

  const handleShareExternally = async (share: OwnerShareRecord) => {
    playTapSound();
    const text = buildSharedHisabCopyMessage(share, language);
    const ok = await shareTextNative(`GAULE Shared Hisab (${share.shareId})`, text);
    if (!ok) {
      const copiedOk = await copyTextSafe(text);
      if (copiedOk) {
        showToast(p('Copied to clipboard', 'क्लिपबोर्ड पर कॉपी हुआ', 'क्लिपबोर्ड पर कॉपी भइल', 'क्लिपबोर्ड पर कॉपी भेल', 'क्लिपबोर्डमा कपी भयो'));
      }
    }
  };

  const handleToggleOwnerShare = async (share: OwnerShareRecord) => {
    playTapSound();
    try {
      await sharedHisabService.setShareEnabled(share.shareId, share.status !== 'active');
      syncLocalState();
    } catch (err: any) {
      reportAppError(err, { context: 'shared_hisab_toggle', language, silent: true });
      showToast(sanitizeUserFacingMessage(err, 'firebase_database', language));
    }
  };

  const handleRevokeOwnerShare = async (shareId: string) => {
    playTapSound();
    try {
      await sharedHisabService.revokeShare(shareId);
      setConfirmRevokeId(null);
      syncLocalState();
      showToast(
        p(
          'Access revoked immediately',
          'एक्सेस तुरंत रद्द कर दिया गया',
          'एक्सेस तुरंत रद्द भइल',
          'एक्सेस तुरंत रद्द भेल',
          'पहुँच तुरुन्तै रद्द गरियो'
        )
      );
    } catch (err: any) {
      reportAppError(err, { context: 'shared_hisab_revoke', language, silent: true });
      showToast(sanitizeUserFacingMessage(err, 'firebase_database', language));
    }
  };

  const handleDeleteRevokedShare = async (shareId: string) => {
    playTapSound();
    await sharedHisabService.deleteOwnerShareRecord(shareId);
    syncLocalState();
    showToast(
      p('Removed from list', 'सूची से हटाया गया', 'सूची से हटावल गइल', 'सूची सँ हटाओल गेल', 'सूचीबाट हटाइयो')
    );
  };

  const handleToggleActivity = async (shareId: string) => {
    playTapSound();
    if (expandedActivityId === shareId) {
      setExpandedActivityId(null);
      return;
    }
    setExpandedActivityId(shareId);
    setLoadingActivityId(shareId);
    try {
      const logs = await sharedHisabService.getShareActivityLogs(shareId);
      setActivityMap((prev) => ({ ...prev, [shareId]: logs }));
    } finally {
      setLoadingActivityId(null);
    }
  };

  const fmtCurrency = (amount: number, currency: 'NPR' | 'INR') => {
    const sym = currency === 'INR' ? '₹' : language === 'en' ? 'Rs.' : 'रु';
    return `${sym} ${localizeNumberString((amount || 0).toLocaleString(), language)}`;
  };

  const pendingCount = ownerShares.filter((s) => s.syncState === 'share_pending').length;

  return (
    <div className="space-y-4 pb-24" data-no-translate="true">
      {/* Top Security Hero Banner */}
      <section className="neu-blue-panel rounded-2xl p-4 text-white space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-base font-extrabold tracking-tight">SHARED HISAB</h1>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white/15 border border-white/25 text-[10px] font-extrabold uppercase tracking-wider">
                <Lock className="w-3 h-3" />
                READ ONLY
              </span>
            </div>
            <p className="text-xs text-[#DCE7FF] mt-1 leading-snug">
              {p(
                'Enter a unique Share ID to inspect an authorized read-only Hisab record, or manage records you have shared.',
                'किसी शेयर किए गए हिसाब को सुरक्षित (Read Only) देखने के लिए Share ID डालें, या अपने शेयर किए गए रिकॉर्ड प्रबंधित करें।',
                'शेयर कइल हिसाब (Read Only) देखे खातिर Share ID डालीं भा आपन शेयर रिकॉर्ड संभालीं।',
                'शेयर कएल हिसाब (Read Only) देखबाक लेल Share ID डालू वा अपन शेयर रिकॉर्ड प्रबंधित करू।',
                'शेयर गरिएको हिसाब सुरक्षित (Read Only) हेर्न Share ID राख्नुहोस्, वा तपाईंले शेयर गरेका रेकर्ड व्यवस्थापन गर्नुहोस्।'
              )}
            </p>
          </div>
          <ShieldCheck className="w-7 h-7 text-white/90 shrink-0" />
        </div>

        {/* Mode Tabs */}
        <div className="grid grid-cols-2 gap-2 pt-1">
          <button
            type="button"
            onClick={() => {
              playTapSound();
              setActiveTab('search');
            }}
            className={`min-h-[44px] rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              activeTab === 'search'
                ? 'bg-white text-[#2455C5] shadow-sm'
                : 'bg-white/15 text-white hover:bg-white/25 border border-white/20'
            }`}
          >
            <Search className="w-4 h-4" />
            <span>{p('Search Shared Hisab', 'Search Shared Hisab', 'Search Shared Hisab', 'Search Shared Hisab', 'Search Shared Hisab')}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              playTapSound();
              setActiveTab('owned');
            }}
            className={`min-h-[44px] rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              activeTab === 'owned'
                ? 'bg-white text-[#2455C5] shadow-sm'
                : 'bg-white/15 text-white hover:bg-white/25 border border-white/20'
            }`}
          >
            <Share2 className="w-4 h-4" />
            <span>
              {p('Shared Records', 'Shared Records', 'Shared Records', 'Shared Records', 'Shared Records')}
              {ownerShares.length > 0 ? ` (${localizeNumberString(ownerShares.length, language)})` : ''}
            </span>
          </button>
        </div>
      </section>

      {/* Offline Banner */}
      {!isOnline && (
        <div className="rounded-2xl p-3 bg-amber-500/12 border border-amber-500/30 flex items-center gap-2.5 text-amber-800 dark:text-amber-300 text-xs font-semibold">
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>
            {p(
              'Offline mode: Viewing or publishing online Share IDs requires internet connectivity.',
              'ऑफलाइन मोड: ऑनलाइन Share ID देखने या भेजने के लिए इंटरनेट कनेक्शन आवश्यक है।',
              'ऑफलाइन मोड: ऑनलाइन Share ID देखे भा भेजे खातिर इंटरनेट चाहीं।',
              'ऑफलाइन मोड: ऑनलाइन Share ID देखबाक वा भेजबाक लेल इंटरनेट आवश्यक अछि।',
              'अफलाइन मोड: अनलाइन Share ID हेर्न वा पठाउन इन्टरनेट जडान आवश्यक छ।'
            )}
          </span>
        </div>
      )}

      {/* ==================== TAB 1: SEARCH SHARED HISAB (VIEWER READ-ONLY) ==================== */}
      {activeTab === 'search' && (
        <div className="space-y-4">
          {/* Search Input Card */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSearchShare();
            }}
            className="neu-card rounded-2xl p-4 space-y-3"
          >
            <label
              htmlFor="share-id-search-input"
              className="text-xs font-extrabold uppercase tracking-wider text-[#68758A] dark:text-[#94A3B8] flex items-center gap-1.5"
            >
              <KeyRound className="w-3.5 h-3.5 text-[#2455C5] dark:text-[#7BA5FF]" />
              <span>{p('Enter Unique Share ID', 'यूनिक Share ID दर्ज करें', 'यूनिक Share ID डालीं', 'यूनिक Share ID लिखू', 'युनिक Share ID राख्नुहोस्')}</span>
            </label>

            <div className="flex gap-2">
              <input
                id="share-id-search-input"
                type="text"
                value={shareIdInput}
                onChange={(e) => setShareIdInput(e.target.value.toUpperCase())}
                placeholder={p('Enter Share ID', 'Share ID दर्ज करें', 'Share ID डालीं', 'Share ID लिखू', 'Share ID लेख्नुहोस्')}
                autoComplete="off"
                spellCheck={false}
                data-no-translate="true"
                className="flex-1 min-h-[48px] neu-inset rounded-xl px-3.5 text-sm font-mono font-black tracking-wider uppercase text-[#18243A] dark:text-[#EFF4FB] placeholder-[#68758A]/60 dark:placeholder-[#94A3B8]/60 outline-none focus:ring-2 focus:ring-[#2455C5]/30"
              />
              <button
                type="submit"
                disabled={isSearching || !shareIdInput.trim()}
                className="min-h-[48px] px-4 rounded-xl neu-btn-blue text-xs font-extrabold flex items-center gap-1.5 disabled:opacity-50 shrink-0 cursor-pointer"
              >
                {isSearching ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Search className="w-4 h-4" />
                )}
                <span>{p('Open', 'खोलें', 'खोलीं', 'खोलू', 'खोल्नुहोस्')}</span>
              </button>
            </div>

            <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8]">
              {p(
                'Format: PREFIX-XXXX-XXXX or PREFIX-XXXX-XXXX-XXXX. Every lookup is verified live against server permissions.',
                'प्रारूप: PREFIX-XXXX-XXXX या PREFIX-XXXX-XXXX-XXXX। हर खोज सर्वर अनुमति से लाइव सत्यापित होती है।',
                'प्रारूप: PREFIX-XXXX-XXXX भा PREFIX-XXXX-XXXX-XXXX। हर खोज सर्वर पर लाइव जाँचल जाला।',
                'प्रारूप: PREFIX-XXXX-XXXX वा PREFIX-XXXX-XXXX-XXXX। प्रत्येक खोज सर्वर पर लाइव सत्यापित होइत अछि।',
                'ढाँचा: PREFIX-XXXX-XXXX वा PREFIX-XXXX-XXXX-XXXX। प्रत्येक खोज सर्भरमा लाइभ प्रमाणीकरण हुन्छ।'
              )}
            </p>
          </form>

          {/* Lookup Error / Status Banner */}
          {lookupError && (
            <div
              role="alert"
              className="rounded-2xl p-4 bg-rose-500/10 border border-rose-500/30 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-rose-700 dark:text-rose-300">
                  <AlertTriangle className="w-4 h-4" />
                  <span>
                    {lookupError.status === 'expired'
                      ? getStatusDisplayLabel('expired', language)
                      : lookupError.status === 'revoked'
                      ? getStatusDisplayLabel('revoked', language)
                      : lookupError.status === 'offline'
                      ? p('Offline', 'ऑफलाइन', 'ऑफलाइन', 'ऑफलाइन', 'अफलाइन')
                      : getStatusDisplayLabel('access_denied', language)}
                  </span>
                </span>
                <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-lg bg-rose-500/15 text-rose-700 dark:text-rose-300">
                  {lookupError.status.replace('_', ' ')}
                </span>
              </div>
              <p className="text-xs text-[#475569] dark:text-[#CBD5E1] font-medium leading-relaxed">
                {lookupError.message}
              </p>
            </div>
          )}

          {/* ==================== STRICT READ-ONLY RECORD VIEWER ==================== */}
          {viewedRecord && (
            <article
              aria-label="Read-Only Shared Hisab Record"
              className="neu-card rounded-3xl p-4 sm:p-5 space-y-4 border-2 border-[#2455C5]/25"
            >
              {/* Prominent READ ONLY Status Strip */}
              <div className="flex items-center justify-between gap-2 flex-wrap pb-3 border-b border-[#C5CFDD]/60 dark:border-white/10">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-[#2455C5] text-white text-[11px] font-black tracking-wider uppercase">
                    <Lock className="w-3.5 h-3.5" />
                    READ ONLY
                  </span>
                  <span className="text-[11px] font-extrabold px-2.5 py-1 rounded-xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                    {getStatusDisplayLabel('shared_successfully', language)}
                  </span>
                </div>
                <span className="text-[11px] font-mono font-black text-[#2455C5] dark:text-[#7BA5FF]">
                  {viewedRecord.shareId}
                </span>
              </div>

              {/* Owner Attribution Card */}
              <div className="neu-inset-sm rounded-2xl p-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-10 h-10 rounded-xl neu-blue-panel text-white flex items-center justify-center shrink-0">
                    <User className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#68758A] dark:text-[#94A3B8]">
                      {p('Original Record Owner', 'मूल मालिक (Record Owner)', 'मूल मालिक (Record Owner)', 'मूल मालिक (Record Owner)', 'मूल धनी (Record Owner)')}
                    </p>
                    <p className="text-sm font-black text-[#18243A] dark:text-[#EFF4FB] truncate">
                      {viewedRecord.ownerName}
                    </p>
                    {viewedRecord.ownerShopName && (
                      <p className="text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8] truncate">
                        {viewedRecord.ownerShopName}
                      </p>
                    )}
                  </div>
                </div>
                <span className="shrink-0 text-[10px] font-extrabold px-2.5 py-1 rounded-xl neu-card-sm text-[#2455C5] dark:text-[#7BA5FF]">
                  {getModuleDisplayLabel(viewedRecord.moduleType, language)}
                </span>
              </div>

              {/* Record Header Details */}
              <div className="space-y-1">
                <h2 className="text-base font-black text-[#18243A] dark:text-[#EFF4FB]">
                  {viewedRecord.recordTitle}
                </h2>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#68758A] dark:text-[#94A3B8] font-semibold">
                  {viewedRecord.customerName && (
                    <span>
                      {p('Party', 'ग्राहक/पक्ष', 'ग्राहक/पक्ष', 'ग्राहक/पक्ष', 'ग्राहक/पक्ष')}:{' '}
                      <strong className="text-[#18243A] dark:text-[#EFF4FB]">{viewedRecord.customerName}</strong>
                    </span>
                  )}
                  {viewedRecord.periodLabel && (
                    <span>
                      {p('Period', 'अवधि', 'अवधि', 'अवधि', 'अवधि')}:{' '}
                      <strong className="text-[#18243A] dark:text-[#EFF4FB]">{viewedRecord.periodLabel}</strong>
                    </span>
                  )}
                  {viewedRecord.expiresAtMs && (
                    <span className="inline-flex items-center gap-1 tabular-nums">
                      <Calendar className="w-3.5 h-3.5" />
                      {p('Expires', 'समाप्ति', 'समाप्ति', 'समाप्ति', 'म्याद')}:{' '}
                      {new Date(viewedRecord.expiresAtMs).toLocaleDateString()}
                    </span>
                  )}
                </div>
                {isOwnerViewingOwn && (
                  <p className="text-[11px] font-bold text-[#2455C5] dark:text-[#7BA5FF]">
                    {p(
                      'Previewing your own shared record as viewers see it (Read-Only).',
                      'आप अपने ही शेयर रिकॉर्ड का रीड-ओनली पूर्वावलोकन देख रहे हैं।',
                      'रउआ आपन शेयर रिकॉर्ड के रीड-ओनली रूप देख रहल बानी।',
                      'अहाँ अपन शेयर रिकॉर्डक रीड-ओनली पूर्वावलोकन देखि रहल छी।',
                      'तपाईं आफ्नै शेयर रेकर्डको Read-Only दृश्य हेर्दै हुनुहुन्छ।'
                    )}
                  </p>
                )}
              </div>

              {/* Financial Summary Grid */}
              <div className="grid grid-cols-3 gap-2.5 tabular-nums">
                <div className="neu-inset rounded-2xl p-3 text-center">
                  <p className="text-[10px] font-extrabold uppercase text-[#68758A] dark:text-[#94A3B8]">
                    {p('Total Amount', 'कुल रकम', 'कुल रकम', 'कुल रकम', 'कुल रकम')}
                  </p>
                  <p className="text-sm font-black text-[#18243A] dark:text-[#EFF4FB] mt-0.5">
                    {fmtCurrency(viewedRecord.summary.totalAmount, viewedRecord.currency)}
                  </p>
                </div>
                <div className="neu-inset rounded-2xl p-3 text-center">
                  <p className="text-[10px] font-extrabold uppercase text-[#68758A] dark:text-[#94A3B8]">
                    {p('Paid / Credit', 'जमा / भुगतान', 'जमा / भुगतान', 'जमा / भुगतान', 'बुझाएको')}
                  </p>
                  <p className="text-sm font-black text-emerald-700 dark:text-emerald-400 mt-0.5">
                    {fmtCurrency(viewedRecord.summary.paidAmount, viewedRecord.currency)}
                  </p>
                </div>
                <div className="neu-inset rounded-2xl p-3 text-center">
                  <p className="text-[10px] font-extrabold uppercase text-[#68758A] dark:text-[#94A3B8]">
                    {p('Balance Due', 'बाकी बैलेंस', 'बाकी बैलेंस', 'बाकी बैलेंस', 'बाँकी रकम')}
                  </p>
                  <p className="text-sm font-black text-[#2455C5] dark:text-[#7BA5FF] mt-0.5">
                    {fmtCurrency(viewedRecord.summary.balanceAmount, viewedRecord.currency)}
                  </p>
                </div>
              </div>

              {/* Extra Quantity / Rate Summary if present */}
              {(viewedRecord.summary.totalQuantity != null ||
                viewedRecord.summary.rateLabel ||
                viewedRecord.summary.extraLabel) && (
                <div className="flex flex-wrap gap-2 text-xs tabular-nums">
                  {viewedRecord.summary.totalQuantity != null && (
                    <span className="neu-inset-sm px-3 py-1.5 rounded-xl font-bold text-[#18243A] dark:text-[#EFF4FB]">
                      {p('Total Qty', 'कुल मात्रा', 'कुल मात्रा', 'कुल मात्रा', 'कुल परिमाण')}:{' '}
                      {localizeNumberString(viewedRecord.summary.totalQuantity, language)}{' '}
                      {viewedRecord.summary.quantityUnit || ''}
                    </span>
                  )}
                  {viewedRecord.summary.rateLabel && (
                    <span className="neu-inset-sm px-3 py-1.5 rounded-xl font-bold text-[#18243A] dark:text-[#EFF4FB]">
                      {viewedRecord.summary.rateLabel}
                    </span>
                  )}
                  {viewedRecord.summary.extraLabel && viewedRecord.summary.extraValue && (
                    <span className="neu-inset-sm px-3 py-1.5 rounded-xl font-bold text-[#18243A] dark:text-[#EFF4FB]">
                      {viewedRecord.summary.extraLabel}: {viewedRecord.summary.extraValue}
                    </span>
                  )}
                </div>
              )}

              {/* Authorized Entries Table (Strictly Read-Only, zero inputs/edit buttons) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#68758A] dark:text-[#94A3B8] flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5" />
                    <span>
                      {p('Authorized Entries', 'अधिकृत विवरण (Entries)', 'अधिकृत विवरण (Entries)', 'अधिकृत विवरण (Entries)', 'अधिकृत विवरणहरू')} (
                      {localizeNumberString(viewedRecord.entries.length, language)})
                    </span>
                  </h3>
                  <button
                    type="button"
                    onClick={() => void handleSearchShare(viewedRecord.shareId)}
                    className="text-[11px] font-bold text-[#2455C5] dark:text-[#7BA5FF] flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>{p('Re-verify Live', 'लाइव जांचें', 'लाइव जाँचीं', 'लाइव जाँचू', 'लाइभ जाँच्नुहोस्')}</span>
                  </button>
                </div>

                {viewedRecord.entries.length === 0 ? (
                  <div className="neu-inset-sm rounded-xl p-4 text-center text-xs text-[#68758A] dark:text-[#94A3B8]">
                    {p('Summary-only record (no line entries).', 'केवल सारांश रिकॉर्ड।', 'केवल सारांश रिकॉर्ड।', 'केवल सारांश रिकॉर्ड।', 'सारांश मात्र भएको रेकर्ड।')}
                  </div>
                ) : (
                  <div className="neu-inset-sm rounded-2xl overflow-hidden divide-y divide-[#C5CFDD]/50 dark:divide-white/10">
                    {viewedRecord.entries.map((entry, idx) => (
                      <div
                        key={entry.id || idx}
                        className="p-3 flex items-start justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <p className="font-bold text-[#18243A] dark:text-[#EFF4FB] leading-snug">
                            {entry.description}
                          </p>
                          <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-[11px] text-[#68758A] dark:text-[#94A3B8] tabular-nums">
                            {(entry.bsDate || entry.date) && (
                              <span>{entry.bsDate || entry.date}</span>
                            )}
                            {entry.quantity != null && (
                              <span>
                                {localizeNumberString(entry.quantity, language)} {entry.unit || ''}
                              </span>
                            )}
                            {entry.rate != null && (
                              <span>@ {fmtCurrency(entry.rate, viewedRecord.currency)}</span>
                            )}
                          </div>
                        </div>
                        <div className="text-right shrink-0 tabular-nums">
                          <p className="font-black text-[#18243A] dark:text-[#EFF4FB]">
                            {fmtCurrency(entry.amount, viewedRecord.currency)}
                          </p>
                          {entry.paid != null && entry.paid > 0 && (
                            <p className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
                              {p('Paid', 'जमा', 'जमा', 'जमा', 'जम्मा')}: {fmtCurrency(entry.paid, viewedRecord.currency)}
                            </p>
                          )}
                          {entry.balance != null && (
                            <p className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8]">
                              {p('Bal', 'बाकी', 'बाकी', 'बाकी', 'बाँकी')}: {fmtCurrency(entry.balance, viewedRecord.currency)}
                            </p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Notes */}
              {viewedRecord.notes && (
                <div className="neu-inset-sm rounded-xl p-3 text-xs text-[#475569] dark:text-[#CBD5E1]">
                  <span className="font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                    {p('Note:', 'नोट:', 'नोट:', 'नोट:', 'नोट:')}
                  </span>{' '}
                  {viewedRecord.notes}
                </div>
              )}

              {/* Immutable Read-Only Footer Notice */}
              <div className="pt-2 border-t border-[#C5CFDD]/60 dark:border-white/10 flex items-center justify-between gap-2 text-[11px] text-[#68758A] dark:text-[#94A3B8]">
                <span className="flex items-center gap-1 font-bold">
                  <Lock className="w-3.5 h-3.5 text-[#2455C5] dark:text-[#7BA5FF]" />
                  {p('Read-Only Snapshot — Editing Disabled', 'रीड-ओनली रिकॉर्ड — संपादन अक्षम', 'रीड-ओनली रिकॉर्ड — बदलाव बंद', 'रीड-ओनली रिकॉर्ड — संपादन बंद', 'Read-Only रेकर्ड — सच्याउन मिल्दैन')}
                </span>
                <span className="tabular-nums">
                  {new Date(viewedRecord.updatedAtMs).toLocaleDateString()}
                </span>
              </div>
            </article>
          )}

          {/* Recently Viewed Share IDs (Lightweight pointer list — always re-verifies live on server) */}
          {bookmarks.length > 0 && (
            <section className="neu-card rounded-2xl p-4 space-y-2.5">
              <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#68758A] dark:text-[#94A3B8]">
                {p('Recent Shared IDs', 'हाल ही में देखे गए Share ID', 'हाल में देखल Share ID', 'हाल मे देखल Share ID', 'हालै हेरिएका Share ID')}
              </h2>
              <div className="space-y-2">
                {bookmarks.map((bm) => (
                  <div
                    key={bm.shareId}
                    className="neu-inset-sm rounded-xl p-3 flex items-center justify-between gap-2"
                  >
                    <button
                      type="button"
                      onClick={() => void handleSearchShare(bm.shareId)}
                      className="flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-black text-[#2455C5] dark:text-[#7BA5FF]">
                          {bm.shareId}
                        </span>
                        <span className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8]">
                          {getModuleDisplayLabel(bm.moduleType, language)}
                        </span>
                      </div>
                      <p className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] truncate mt-0.5">
                        {bm.recordTitle} • {bm.ownerName}
                      </p>
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleSearchShare(bm.shareId)}
                        aria-label={`Open ${bm.shareId}`}
                        className="w-9 h-9 rounded-xl neu-btn flex items-center justify-center text-[#2455C5] dark:text-[#7BA5FF] cursor-pointer"
                      >
                        <ArrowRight className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          playTapSound();
                          sharedHisabService.removeViewerBookmark(bm.shareId);
                        }}
                        aria-label={`Remove bookmark ${bm.shareId}`}
                        className="w-9 h-9 rounded-xl neu-btn flex items-center justify-center text-rose-600 dark:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* ==================== TAB 2: OWNER SHARED RECORDS HUB ==================== */}
      {activeTab === 'owned' && (
        <div className="space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#68758A] dark:text-[#94A3B8]">
              {p('Records Shared By You', 'आपके द्वारा शेयर किए गए रिकॉर्ड', 'रउआ द्वारा शेयर कइल रिकॉर्ड', 'अहाँ द्वारा शेयर कएल रिकॉर्ड', 'तपाईंले शेयर गरेका रेकर्डहरू')}
            </h2>
            <button
              type="button"
              disabled={isRefreshingOwner || !isSignedIn}
              onClick={handleRefreshOwnerShares}
              className="min-h-[38px] px-3 rounded-xl neu-btn text-xs font-extrabold text-[#2455C5] dark:text-[#7BA5FF] flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingOwner ? 'animate-spin' : ''}`} />
              <span>
                {pendingCount > 0
                  ? p(`Sync Pending (${pendingCount})`, `सिंक बाकी (${pendingCount})`, `सिंक बाकी (${pendingCount})`, `सिंक बाकी (${pendingCount})`, `सिंक बाँकी (${pendingCount})`)
                  : p('Refresh', 'रिफ्रेश', 'रिफ्रेश', 'रिफ्रेश', 'रिफ्रेस')}
              </span>
            </button>
          </div>

          {ownerShares.length === 0 ? (
            <div className="neu-card rounded-2xl p-6 text-center space-y-2.5">
              <div className="w-12 h-12 rounded-2xl neu-inset mx-auto flex items-center justify-center text-[#2455C5] dark:text-[#7BA5FF]">
                <Share2 className="w-6 h-6" />
              </div>
              <p className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                {p('No Shared Records Yet', 'अभी कोई शेयर रिकॉर्ड नहीं है', 'अभी कवनो शेयर रिकॉर्ड नइखे', 'एखन कोनो शेयर रिकॉर्ड नहि अछि', 'अहिलेसम्म कुनै शेयर रेकर्ड छैन')}
              </p>
              <p className="text-xs text-[#68758A] dark:text-[#94A3B8] max-w-xs mx-auto leading-relaxed">
                {p(
                  'Open Milk Hisab, Dairy Hisab, Customer Hisab, Shop Hisab, or Byaj Hisab and tap "Share Hisab" on any record to generate a Read-Only Share ID.',
                  'Milk Hisab, Dairy Hisab, Customer Hisab, Shop Hisab या Byaj Hisab खोलें और किसी भी रिकॉर्ड पर "Share Hisab" दबाएं।',
                  'Milk, Dairy, Customer, Shop भा Byaj Hisab खोलीं आ कवनो रिकॉर्ड पर "Share Hisab" दबाईं।',
                  'Milk, Dairy, Customer, Shop वा Byaj Hisab खोलू आ कोनो रिकॉर्ड पर "Share Hisab" दबाउ।',
                  'Milk, Dairy, Customer, Shop वा Byaj Hisab खोलेर कुनै पनि रेकर्डमा "Share Hisab" थिच्नुहोस्।'
                )}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {ownerShares.map((share) => {
                const status = getDisplaySyncStatus(share);
                const isExpanded = expandedActivityId === share.shareId;
                const logs = activityMap[share.shareId] || [];

                return (
                  <div key={share.shareId} className="neu-card rounded-2xl p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#68758A] dark:text-[#94A3B8]">
                          {getModuleDisplayLabel(share.moduleType, language)}
                        </p>
                        <h3 className="text-sm font-black text-[#18243A] dark:text-[#EFF4FB] truncate">
                          {share.recordTitle}
                        </h3>
                        {share.customerName && (
                          <p className="text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8] truncate">
                            {share.customerName}
                          </p>
                        )}
                      </div>
                      <span
                        className={`shrink-0 text-[10px] font-extrabold px-2.5 py-1 rounded-lg border ${getStatusClasses(
                          status
                        )}`}
                      >
                        {getStatusDisplayLabel(status, language)}
                      </span>
                    </div>

                    {/* Share ID Box */}
                    <div className="neu-inset-sm rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                      <code className="text-xs sm:text-sm font-mono font-black tracking-wider text-[#2455C5] dark:text-[#7BA5FF] select-all">
                        {share.shareId}
                      </code>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleCopyShareId(share.shareId)}
                          className="min-h-[36px] px-2.5 rounded-lg neu-btn text-[11px] font-extrabold text-[#18243A] dark:text-[#EFF4FB] flex items-center gap-1 cursor-pointer"
                        >
                          {copiedId === share.shareId ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5 text-[#2455C5] dark:text-[#7BA5FF]" />
                          )}
                          <span>{p('Copy ID', 'Copy ID', 'Copy ID', 'Copy ID', 'Copy ID')}</span>
                        </button>
                        {share.status !== 'revoked' && (
                          <button
                            type="button"
                            onClick={() => handleShareExternally(share)}
                            aria-label="Share ID"
                            className="w-9 h-9 rounded-lg neu-btn flex items-center justify-center text-[#2455C5] dark:text-[#7BA5FF] cursor-pointer"
                          >
                            <Share2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Meta Strip */}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#68758A] dark:text-[#94A3B8] tabular-nums">
                      <span>
                        {p('Total', 'कुल', 'कुल', 'कुल', 'जम्मा')}:{' '}
                        <strong className="text-[#18243A] dark:text-[#EFF4FB]">
                          {fmtCurrency(share.summary.totalAmount, share.currency)}
                        </strong>
                      </span>
                      <span>
                        {share.expiresAtMs
                          ? `${p('Expires', 'समाप्ति', 'समाप्ति', 'समाप्ति', 'म्याद')}: ${new Date(
                              share.expiresAtMs
                            ).toLocaleDateString()}`
                          : p('No expiry', 'कोई समाप्ति नहीं', 'समाप्ति ना', 'कोनो समाप्ति नहि', 'म्याद छैन')}
                      </span>
                    </div>

                    {/* Action Controls */}
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void handleToggleActivity(share.shareId)}
                        className="flex-1 min-h-[42px] px-2.5 rounded-xl neu-btn text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5 text-[#2455C5] dark:text-[#7BA5FF]" />
                        <span>
                          {p('Activity', 'गतिविधि', 'गतिविधि', 'गतिविधि', 'गतिविधि')}
                          {share.viewCount ? ` (${share.viewCount})` : ''}
                        </span>
                      </button>

                      {share.status !== 'revoked' ? (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleToggleOwnerShare(share)}
                            className="flex-1 min-h-[42px] px-2.5 rounded-xl neu-btn text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <Power className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                            <span>
                              {share.status === 'active'
                                ? p('Disable', 'बंद करें', 'बंद करीं', 'बंद करू', 'रोक्नुहोस्')
                                : p('Enable', 'चालू करें', 'चालू करीं', 'चालू करू', 'खोल्नुहोस्')}
                            </span>
                          </button>

                          {confirmRevokeId !== share.shareId ? (
                            <button
                              type="button"
                              onClick={() => {
                                playTapSound();
                                setConfirmRevokeId(share.shareId);
                              }}
                              className="flex-1 min-h-[42px] px-2.5 rounded-xl neu-btn text-xs font-extrabold text-rose-600 dark:text-rose-400 flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <Ban className="w-3.5 h-3.5" />
                              <span>{p('Revoke Access', 'रद्द करें', 'रद्द करीं', 'रद्द करू', 'रद्द गर्नुहोस्')}</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void handleRevokeOwnerShare(share.shareId)}
                              className="flex-1 min-h-[42px] px-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <Ban className="w-3.5 h-3.5" />
                              <span>{p('Confirm Revoke', 'पक्का रद्द', 'पक्का रद्द', 'पक्का रद्द', 'निश्चित रद्द')}</span>
                            </button>
                          )}
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleDeleteRevokedShare(share.shareId)}
                          className="flex-1 min-h-[42px] px-2.5 rounded-xl neu-btn text-xs font-extrabold text-rose-600 dark:text-rose-400 flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{p('Remove', 'हटाएं', 'हटाईं', 'हटाउ', 'हटाउनुहोस्')}</span>
                        </button>
                      )}
                    </div>

                    {/* Expanded Activity Panel */}
                    {isExpanded && (
                      <div className="neu-inset-sm rounded-xl p-3 space-y-2">
                        <p className="text-[11px] font-extrabold text-[#68758A] dark:text-[#94A3B8] flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5" />
                          <span>{p('Basic Sharing Activity', 'शेयर गतिविधि विवरण', 'शेयर गतिविधि विवरण', 'शेयर गतिविधि विवरण', 'शेयर गतिविधि विवरण')}</span>
                        </p>
                        {loadingActivityId === share.shareId ? (
                          <p className="text-xs text-[#68758A] dark:text-[#94A3B8]">Loading...</p>
                        ) : logs.length === 0 ? (
                          <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8]">
                            {p('No viewer access logged yet.', 'अभी तक कोई एक्सेस लॉग नहीं है।', 'अभी तक कवनो एक्सेस लॉग नइखे।', 'एखन कोनो एक्सेस लॉग नहि अछि।', 'अहिलेसम्म कुनै पहुँच लग छैन।')}
                          </p>
                        ) : (
                          <div className="space-y-1.5 max-h-40 overflow-y-auto">
                            {logs.map((log) => (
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
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
