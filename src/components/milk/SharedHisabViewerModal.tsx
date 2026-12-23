/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Read-Only Shared Milk Hisab Viewer & Favourites Modal (User B Experience)
 *
 * Strictly Read-Only Guarantees:
 * - Zero edit, add, delete, payment, no-milk, or end-bill actions exist inside the viewer.
 * - Shows complete hisab details: start date, milk rate & schedule, total milk, total bill,
 *   total paid, remaining balance, monthly bills, payments, no-milk / off days, and daily records.
 * - User B can Star/Favourite (⭐) any hisab code so it stays pinned locally and syncs to
 *   their own `/users/{uid}/savedSharedHisab` when signed in with Google.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  X,
  Search,
  Lock,
  Star,
  RefreshCw,
  Copy,
  Check,
  Calendar,
  Droplets,
  Receipt,
  DollarSign,
  Ban,
  AlertCircle,
  Trash2,
  User,
  ShieldCheck,
  ArrowRight,
  Clock,
  Info,
} from 'lucide-react';
import { Language } from '../../types';
import {
  SharedHisabDocument,
  SharedHisabEntry,
  ViewerSavedShareBookmark,
} from '../../types/sharedHisab';
import { sharedHisabService } from '../../firebase/sharedHisabService';
import {
  isValidShareIdFormat,
  normalizeShareIdInput,
} from '../../utils/sharedHisabEngine';
import {
  classifyMilkSharedEntry,
  cleanMilkSharedDescription,
  MilkSharedEntryCategory,
} from '../../utils/milkShareHelper';
import { copyTextSafe } from '../../utils/androidBridge';
import { localizeNumberString } from '../../utils/universalTranslator';
import { playSuccessSound, playTapSound } from '../../utils/audio';

interface SharedHisabViewerModalProps {
  isOpen: boolean;
  onClose: () => void;
  language: Language;
  initialCode?: string | null;
  showToast: (msg: string) => void;
  /** Optional same-device fallback preview builder when code belongs to owner's local milk data */
  resolveLocalPreviewByCode?: (normalizedCode: string) => SharedHisabDocument | null;
}

type ViewerTab = 'search' | 'favourites';
type DetailFilterTab = 'all' | 'no_milk' | 'payment' | 'bill' | 'daily';

export const SharedHisabViewerModal: React.FC<SharedHisabViewerModalProps> = ({
  isOpen,
  onClose,
  language,
  initialCode,
  showToast,
  resolveLocalPreviewByCode,
}) => {
  const [activeTab, setActiveTab] = useState<ViewerTab>('search');
  const [codeInput, setCodeInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [viewedDoc, setViewedDoc] = useState<SharedHisabDocument | null>(null);
  const [isLocalPreview, setIsLocalPreview] = useState(false);
  const [isOwnerViewing, setIsOwnerViewing] = useState(false);
  const [errorState, setErrorState] = useState<{
    status: string;
    message: string;
  } | null>(null);
  const [detailFilter, setDetailFilter] = useState<DetailFilterTab>('all');
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [bookmarks, setBookmarks] = useState<ViewerSavedShareBookmark[]>(() =>
    sharedHisabService.getViewerBookmarks()
  );

  const isEn = language === 'en';
  const trNum = useCallback(
    (v: string | number) => localizeNumberString(v, language),
    [language]
  );

  const refreshBookmarks = useCallback(() => {
    setBookmarks(sharedHisabService.getViewerBookmarks());
  }, []);

  const favourites = useMemo(
    () => bookmarks.filter((b) => b.isFavourite === true),
    [bookmarks]
  );
  const recentBookmarks = useMemo(
    () => bookmarks.filter((b) => b.isFavourite !== true),
    [bookmarks]
  );

  const handleSearch = useCallback(
    async (explicitCode?: string) => {
      const normalized = normalizeShareIdInput(explicitCode ?? codeInput);
      if (explicitCode) setCodeInput(normalized);
      if (!normalized) {
        setErrorState({
          status: 'invalid_id',
          message: isEn
            ? 'Please enter a Share Code (e.g. MLK-58A5-K9X2-7P4M).'
            : 'कृपया हिसाब कोड डालें (उदाहरण: MLK-58A5-K9X2-7P4M)।',
        });
        return;
      }

      if (!isValidShareIdFormat(normalized)) {
        setErrorState({
          status: 'invalid_id',
          message: isEn
            ? 'Invalid code format. Example: MLK-58A5-K9X2-7P4M'
            : 'कोड का फॉर्मेट सही नहीं है। उदाहरण: MLK-58A5-K9X2-7P4M',
        });
        return;
      }

      playTapSound();
      setActiveTab('search');
      setIsLoading(true);
      setErrorState(null);
      setViewedDoc(null);
      setIsLocalPreview(false);
      setIsOwnerViewing(false);
      setDetailFilter('all');

      try {
        const outcome = await sharedHisabService.lookupSharedHisabById(normalized);
        if (outcome.ok) {
          setViewedDoc(outcome.record);
          setIsOwnerViewing(outcome.isOwnerViewing);
          setIsLocalPreview(false);
          playSuccessSound();
        } else {
          // If the code matches one of this device's own local milk records (e.g. owner testing before signing in or syncing), show safe Read-Only preview with clear notice.
          const localMatch = resolveLocalPreviewByCode?.(normalized) || null;
          if (
            localMatch &&
            (outcome.status === 'auth_required' ||
              outcome.status === 'offline' ||
              outcome.status === 'access_denied')
          ) {
            setViewedDoc(localMatch);
            setIsOwnerViewing(true);
            setIsLocalPreview(true);
            playSuccessSound();
          } else {
            const friendlyMsg =
              outcome.status === 'auth_required'
                ? isEn
                  ? 'Please sign in with Google Account to search codes from another phone.'
                  : 'दूसरे फोन का हिसाब कोड देखने के लिए पहले Google से Login करें।'
                : outcome.status === 'offline'
                ? isEn
                  ? 'Internet connection required to fetch latest hisab.'
                  : 'हिसाब देखने के लिए इंटरनेट चालू होना जरूरी है।'
                : outcome.status === 'revoked'
                ? isEn
                  ? 'This Share Code has been revoked by the owner.'
                  : 'यह कोड मालिक द्वारा बंद/रद्द (Revoke) कर दिया गया है।'
                : outcome.status === 'expired'
                ? isEn
                  ? 'This Share Code has expired.'
                  : 'इस कोड की वैधता (Expiry) समाप्त हो चुकी है।'
                : isEn
                ? 'Code not found or sharing is paused by owner. Ask owner to sync/share first.'
                : 'यह कोड नहीं मिला या मालिक ने शेयरिंग अभी लाइव सिंक/चालू नहीं की है।';
            setErrorState({ status: outcome.status, message: friendlyMsg });
          }
        }
      } finally {
        setIsLoading(false);
        refreshBookmarks();
      }
    },
    [codeInput, isEn, refreshBookmarks, resolveLocalPreviewByCode]
  );

  useEffect(() => {
    if (!isOpen) return;
    refreshBookmarks();
    void sharedHisabService.loadViewerFavouritesFromCloud().then(() => {
      refreshBookmarks();
    });
    const unsub = sharedHisabService.subscribe(refreshBookmarks);
    const onBack = (ev: Event) => {
      ev.preventDefault();
      onClose();
    };
    window.addEventListener('ghaule-hardware-back', onBack);
    return () => {
      unsub();
      window.removeEventListener('ghaule-hardware-back', onBack);
    };
  }, [isOpen, onClose, refreshBookmarks]);

  useEffect(() => {
    if (isOpen && initialCode) {
      const normalized = normalizeShareIdInput(initialCode);
      setCodeInput(normalized);
      setActiveTab('search');
      void handleSearch(normalized);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialCode]);

  const handleCopyCode = async (code: string) => {
    playTapSound();
    const ok = await copyTextSafe(code);
    if (ok) {
      setCopiedCode(code);
      setTimeout(() => setCopiedCode(null), 1800);
      showToast(isEn ? `Code copied: ${code}` : `कोड कॉपी हुआ: ${code}`);
    }
  };

  const handleToggleFavourite = (docToFav: SharedHisabDocument) => {
    playTapSound();
    const nextFav = sharedHisabService.toggleViewerFavourite(docToFav.shareId, {
      moduleType: docToFav.moduleType,
      recordTitle: docToFav.recordTitle,
      ownerName: docToFav.ownerName,
      ownerShopName: docToFav.ownerShopName,
      expiresAtMs: docToFav.expiresAtMs,
      lastKnownStatus: 'active',
    });
    refreshBookmarks();
    if (nextFav) {
      playSuccessSound();
      showToast(
        isEn
          ? 'Added to Favourites'
          : 'पसंदीदा (Favourite) में सेव हो गया ⭐'
      );
    } else {
      showToast(
        isEn
          ? 'Removed from Favourites'
          : 'पसंदीदा (Favourite) से हटाया गया'
      );
    }
  };

  const classifiedEntries = useMemo(() => {
    if (!viewedDoc) {
      return {
        start: [] as SharedHisabEntry[],
        no_milk: [] as SharedHisabEntry[],
        payment: [] as SharedHisabEntry[],
        bill: [] as SharedHisabEntry[],
        daily: [] as SharedHisabEntry[],
        allNonStart: [] as SharedHisabEntry[],
      };
    }
    const buckets: Record<MilkSharedEntryCategory, SharedHisabEntry[]> = {
      start: [],
      no_milk: [],
      payment: [],
      bill: [],
      daily: [],
    };
    for (const entry of viewedDoc.entries || []) {
      buckets[classifyMilkSharedEntry(entry)].push(entry);
    }
    return {
      ...buckets,
      allNonStart: [...buckets.payment, ...buckets.no_milk, ...buckets.bill, ...buckets.daily],
    };
  }, [viewedDoc]);

  const displayedEntries = useMemo(() => {
    if (detailFilter === 'all') return classifiedEntries.allNonStart;
    return classifiedEntries[detailFilter];
  }, [classifiedEntries, detailFilter]);

  if (!isOpen) return null;

  const isDocFavourited = viewedDoc
    ? bookmarks.some((b) => b.shareId === viewedDoc.shareId && b.isFavourite === true)
    : false;

  const currencySymbol =
    viewedDoc?.currency === 'INR' ? '₹' : isEn ? 'Rs.' : 'रु';
  const fmtMoney = (n: number) =>
    `${currencySymbol} ${trNum(Math.round(n || 0).toLocaleString())}`;

  const startDateDisplay =
    viewedDoc?.summary.extraValue ||
    classifiedEntries.start[0]?.bsDate ||
    classifiedEntries.start[0]?.date ||
    '';

  return (
    <div
      className="fixed inset-0 z-[90] bg-slate-950/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isEn ? 'Search Shared Hisab by Code' : 'कोड से हिसाब देखें'}
        className="w-full sm:max-w-lg max-h-[92vh] bg-[#F7F9FC] dark:bg-[#0B1220] rounded-t-2xl sm:rounded-2xl border border-[#E4EAF2] dark:border-[#22314F] flex flex-col overflow-hidden shadow-2xl"
      >
        {/* Top Header */}
        <div className="bg-white dark:bg-[#111B2E] px-4 py-3 border-b border-[#E4EAF2] dark:border-[#22314F] flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h2 className="text-sm font-black text-[#172B4D] dark:text-[#EFF4FB] flex items-center gap-1.5">
              <Search className="w-4 h-4 text-[#155EEF] dark:text-[#60A5FA]" />
              <span className="truncate">
                {isEn ? 'View Hisab by Code' : 'कोड से हिसाब देखें'}
              </span>
            </h2>
            <p className="text-[11px] font-semibold text-[#667085] dark:text-[#94A3B8] flex items-center gap-1">
              <Lock className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
              <span>
                {isEn ? 'Read-Only • Editing disabled' : 'केवल देखने के लिए — बदलाव बंद है'}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isEn ? 'Close' : 'बंद करें'}
            className="w-9 h-9 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] flex items-center justify-center text-[#475467] dark:text-[#CBD5E1] cursor-pointer hover:bg-[#EEF2F7]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Two Equal Navigation Tabs: Search / Favourites */}
        <div className="bg-white dark:bg-[#111B2E] px-3 pt-2 pb-2.5 border-b border-[#E4EAF2] dark:border-[#22314F] shrink-0">
          <div className="grid grid-cols-2 gap-1.5 bg-[#F2F4F7] dark:bg-[#0D1526] p-1 rounded-xl">
            <button
              type="button"
              onClick={() => {
                playTapSound();
                setActiveTab('search');
              }}
              className={`min-h-[38px] rounded-lg text-xs font-extrabold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                activeTab === 'search'
                  ? 'bg-[#155EEF] text-white shadow-xs'
                  : 'text-[#475467] dark:text-[#94A3B8]'
              }`}
            >
              <Search className="w-3.5 h-3.5" />
              <span>{isEn ? 'Search Code' : 'कोड खोजें'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                playTapSound();
                setActiveTab('favourites');
              }}
              className={`min-h-[38px] rounded-lg text-xs font-extrabold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                activeTab === 'favourites'
                  ? 'bg-amber-500 text-white shadow-xs'
                  : 'text-[#475467] dark:text-[#94A3B8]'
              }`}
            >
              <Star
                className={`w-3.5 h-3.5 ${
                  activeTab === 'favourites' ? 'fill-white' : 'fill-amber-400 text-amber-500'
                }`}
              />
              <span>
                {isEn ? 'Favourites' : 'पसंदीदा'} ({trNum(favourites.length)})
              </span>
            </button>
          </div>
        </div>

        {/* Scrollable Content Body */}
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
          {activeTab === 'search' && (
            <>
              {/* Search Form */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSearch();
                }}
                className="bg-white dark:bg-[#111B2E] rounded-xl p-3 border border-[#E4EAF2] dark:border-[#22314F] space-y-2.5"
              >
                <label className="text-[11px] font-bold text-[#475467] dark:text-[#94A3B8] block">
                  {isEn
                    ? 'Enter Hisab Share Code from User A:'
                    : 'User A से मिला हिसाब कोड यहाँ डालें:'}
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={codeInput}
                    onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                    placeholder="MLK-XXXX-XXXX-XXXX"
                    autoCapitalize="characters"
                    spellCheck={false}
                    className="flex-1 min-w-0 px-3 py-2.5 rounded-xl bg-[#F7F9FC] dark:bg-[#0D1526] border border-[#CBD5E1] dark:border-[#22314F] font-mono text-xs font-black tracking-wider text-[#172B4D] dark:text-[#EFF4FB] placeholder:text-[#94A3B8] focus:border-[#155EEF] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={isLoading}
                    className="shrink-0 min-h-[42px] px-4 rounded-xl bg-[#155EEF] hover:bg-[#1249C4] disabled:opacity-60 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer transition"
                  >
                    {isLoading ? (
                      <RefreshCw className="w-4 h-4 animate-spin" />
                    ) : (
                      <Search className="w-4 h-4" />
                    )}
                    <span>{isEn ? 'Search' : 'खोजें'}</span>
                  </button>
                </div>
              </form>

              {/* Error State */}
              {errorState && (
                <div className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 rounded-xl p-3 flex items-start gap-2.5 text-xs text-rose-800 dark:text-rose-200">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                  <p className="font-semibold leading-relaxed">{errorState.message}</p>
                </div>
              )}

              {/* Read-Only Shared Hisab Display */}
              {viewedDoc && (
                <article
                  data-testid="shared-hisab-readonly-view"
                  className="bg-white dark:bg-[#111B2E] rounded-xl border border-[#CBD5E1] dark:border-[#22314F] overflow-hidden"
                >
                  {/* Read-Only Lock Strip + Favourite Toggle */}
                  <div className="bg-[#EFF4FF] dark:bg-[#162B52] px-3 py-2 border-b border-[#C7D7FE] dark:border-[#23417A] flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wide text-[#12316B] dark:text-[#DBEAFE]">
                      <Lock className="w-3 h-3 text-[#155EEF] dark:text-[#60A5FA]" />
                      {isEn ? 'Read-Only View' : 'केवल देखने के लिए'}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        data-testid="shared-hisab-favourite-toggle"
                        onClick={() => handleToggleFavourite(viewedDoc)}
                        className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-extrabold flex items-center gap-1 border transition cursor-pointer ${
                          isDocFavourited
                            ? 'bg-amber-500 text-white border-amber-500'
                            : 'bg-white dark:bg-[#0D1526] text-[#172B4D] dark:text-[#EFF4FB] border-[#CBD5E1] dark:border-[#22314F]'
                        }`}
                      >
                        <Star
                          className={`w-3.5 h-3.5 ${
                            isDocFavourited ? 'fill-white' : 'text-amber-500'
                          }`}
                        />
                        <span>
                          {isDocFavourited
                            ? isEn
                              ? 'Saved'
                              : 'पसंदीदा'
                            : isEn
                            ? 'Favourite'
                            : 'सेव करें'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSearch(viewedDoc.shareId)}
                        title={isEn ? 'Refresh live' : 'ताजा करें'}
                        className="w-[30px] h-[30px] rounded-lg bg-white dark:bg-[#0D1526] border border-[#CBD5E1] dark:border-[#22314F] flex items-center justify-center text-[#155EEF] dark:text-[#60A5FA] cursor-pointer"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
                      </button>
                    </div>
                  </div>

                  <div className="p-3.5 space-y-3">
                    {/* Same-device local preview note */}
                    {isLocalPreview && (
                      <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 rounded-lg px-2.5 py-2 flex items-start gap-2 text-[11px] text-amber-900 dark:text-amber-200 font-semibold">
                        <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600" />
                        <span>
                          {isEn
                            ? 'Local preview on this phone. Sign in with Google and sync to share live with another phone.'
                            : 'यह लोकल प्रिव्यू है। दूसरे फोन पर कोड से देखने के लिए Google से लॉगिन कर लाइव सिंक करें।'}
                        </span>
                      </div>
                    )}

                    {/* Title, Owner & Share Code */}
                    <div className="space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="text-base font-black text-[#172B4D] dark:text-[#EFF4FB] leading-tight">
                            {viewedDoc.customerName || viewedDoc.recordTitle}
                          </h3>
                          <p className="text-[11px] font-semibold text-[#667085] dark:text-[#94A3B8] flex items-center gap-1 mt-0.5">
                            <User className="w-3 h-3" />
                            <span>
                              {isEn ? 'From' : 'हिसाब मालिक'}:{' '}
                              <strong className="text-[#172B4D] dark:text-[#EFF4FB]">
                                {viewedDoc.ownerShopName || viewedDoc.ownerName}
                              </strong>
                            </span>
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleCopyCode(viewedDoc.shareId)}
                          className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#F7F9FC] dark:bg-[#0D1526] border border-[#E4EAF2] dark:border-[#22314F] font-mono text-[10px] font-black text-[#155EEF] dark:text-[#93C5FD] cursor-pointer"
                        >
                          <span>{viewedDoc.shareId}</span>
                          {copiedCode === viewedDoc.shareId ? (
                            <Check className="w-3 h-3 text-emerald-600" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      </div>

                      {isOwnerViewing && !isLocalPreview && (
                        <p className="text-[10px] font-bold text-[#155EEF] dark:text-[#60A5FA] flex items-center gap-1">
                          <ShieldCheck className="w-3 h-3" />
                          <span>
                            {isEn
                              ? 'Previewing your live shared hisab as User B sees it.'
                              : 'आप अपना लाइव शेयर हिसाब User B की तरह देख रहे हैं।'}
                          </span>
                        </p>
                      )}
                    </div>

                    {/* Start Date, Rate & Off-Days Strip */}
                    <div className="bg-[#F7F9FC] dark:bg-[#17243D] rounded-xl p-2.5 border border-[#E4EAF2] dark:border-[#22314F] grid grid-cols-2 gap-2 text-[11px]">
                      <div className="flex items-start gap-1.5 min-w-0">
                        <Calendar className="w-3.5 h-3.5 text-[#155EEF] dark:text-[#60A5FA] shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <span className="text-[10px] font-semibold text-[#667085] dark:text-[#94A3B8] block">
                            {isEn ? 'Milk Start Date' : 'दूध शुरू तारीख'}
                          </span>
                          <span className="font-black text-[#172B4D] dark:text-[#EFF4FB] tabular-nums">
                            {startDateDisplay ? trNum(startDateDisplay) : '—'}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-start gap-1.5 min-w-0">
                        <Droplets className="w-3.5 h-3.5 text-[#155EEF] dark:text-[#60A5FA] shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <span className="text-[10px] font-semibold text-[#667085] dark:text-[#94A3B8] block">
                            {isEn ? 'Rate & Off Days' : 'दर / छुट्टी दिन'}
                          </span>
                          <span className="font-black text-[#172B4D] dark:text-[#EFF4FB] tabular-nums">
                            {viewedDoc.summary.rateLabel || '—'} ·{' '}
                            <span className="text-amber-600 dark:text-amber-400">
                              {trNum(classifiedEntries.no_milk.length)}{' '}
                              {isEn ? 'off' : 'छुट्टी'}
                            </span>
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* 4 Core KPI Summary */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 tabular-nums">
                      <div className="bg-[#F7F9FC] dark:bg-[#0D1526] rounded-xl p-2.5 border border-[#E4EAF2] dark:border-[#22314F] text-center">
                        <span className="text-[10px] font-bold text-[#667085] dark:text-[#94A3B8] block">
                          {isEn ? 'Total Milk' : 'कुल दूध'}
                        </span>
                        <span className="text-sm font-black text-[#155EEF] dark:text-[#93C5FD]">
                          {trNum(viewedDoc.summary.totalQuantity ?? 0)}{' '}
                          {viewedDoc.summary.quantityUnit || 'L'}
                        </span>
                      </div>
                      <div className="bg-[#F7F9FC] dark:bg-[#0D1526] rounded-xl p-2.5 border border-[#E4EAF2] dark:border-[#22314F] text-center">
                        <span className="text-[10px] font-bold text-[#667085] dark:text-[#94A3B8] block">
                          {isEn ? 'Total Bill' : 'कुल बिल'}
                        </span>
                        <span className="text-sm font-black text-[#172B4D] dark:text-[#EFF4FB]">
                          {fmtMoney(viewedDoc.summary.totalAmount)}
                        </span>
                      </div>
                      <div className="bg-emerald-50 dark:bg-emerald-950/30 rounded-xl p-2.5 border border-emerald-200 dark:border-emerald-800/50 text-center">
                        <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 block">
                          {isEn ? 'Total Paid' : 'दिया / जमा'}
                        </span>
                        <span className="text-sm font-black text-emerald-700 dark:text-emerald-300">
                          {fmtMoney(viewedDoc.summary.paidAmount)}
                        </span>
                      </div>
                      <div className="bg-rose-50 dark:bg-rose-950/30 rounded-xl p-2.5 border border-rose-200 dark:border-rose-800/50 text-center">
                        <span className="text-[10px] font-bold text-rose-700 dark:text-rose-300 block">
                          {isEn ? 'Balance Due' : 'बाँकी'}
                        </span>
                        <span className="text-sm font-black text-rose-700 dark:text-rose-300">
                          {fmtMoney(viewedDoc.summary.balanceAmount)}
                        </span>
                      </div>
                    </div>

                    {/* Account Start Details Note if present */}
                    {classifiedEntries.start[0] && (
                      <div className="text-[11px] font-semibold text-[#475467] dark:text-[#CBD5E1] bg-[#F7F9FC] dark:bg-[#0D1526] rounded-lg px-2.5 py-2 border border-[#E4EAF2] dark:border-[#22314F]">
                        {cleanMilkSharedDescription(classifiedEntries.start[0].description)}
                      </div>
                    )}

                    {/* Equal Filter Tabs */}
                    <div className="grid grid-cols-5 gap-1 bg-[#F2F4F7] dark:bg-[#0D1526] p-1 rounded-xl">
                      {(
                        [
                          { id: 'all', label: isEn ? 'All' : 'सबै', count: classifiedEntries.allNonStart.length },
                          { id: 'no_milk', label: isEn ? 'Off' : 'छुट्टी', count: classifiedEntries.no_milk.length },
                          { id: 'payment', label: isEn ? 'Paid' : 'जमा', count: classifiedEntries.payment.length },
                          { id: 'bill', label: isEn ? 'Bills' : 'बिल', count: classifiedEntries.bill.length },
                          { id: 'daily', label: isEn ? 'Daily' : 'दैनिक', count: classifiedEntries.daily.length },
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => {
                            playTapSound();
                            setDetailFilter(tab.id);
                          }}
                          className={`min-h-[36px] px-0.5 rounded-lg text-[10px] font-extrabold leading-tight flex flex-col items-center justify-center transition cursor-pointer ${
                            detailFilter === tab.id
                              ? 'bg-[#155EEF] text-white'
                              : 'text-[#475467] dark:text-[#94A3B8]'
                          }`}
                        >
                          <span className="truncate max-w-full">{tab.label}</span>
                          <span className="text-[9px] opacity-85 tabular-nums">
                            {trNum(tab.count)}
                          </span>
                        </button>
                      ))}
                    </div>

                    {/* Entries List (Strictly Read-Only — ZERO edit/delete actions) */}
                    {displayedEntries.length === 0 ? (
                      <div className="py-6 text-center text-xs font-semibold text-[#667085] dark:text-[#94A3B8] bg-[#F7F9FC] dark:bg-[#0D1526] rounded-xl border border-dashed border-[#CBD5E1] dark:border-[#22314F]">
                        {detailFilter === 'no_milk'
                          ? isEn
                            ? 'No off-days recorded.'
                            : 'कोई छुट्टी / दूध न जाने का दिन दर्ज नहीं है।'
                          : isEn
                          ? 'No entries in this section.'
                          : 'इस हिस्से में कोई रिकॉर्ड नहीं है।'}
                      </div>
                    ) : (
                      <div className="divide-y divide-[#E4EAF2] dark:divide-[#22314F] border border-[#E4EAF2] dark:border-[#22314F] rounded-xl overflow-hidden max-h-[300px] overflow-y-auto">
                        {displayedEntries.map((entry, idx) => {
                          const cat = classifyMilkSharedEntry(entry);
                          const isOff = cat === 'no_milk';
                          const isPay = cat === 'payment';
                          const isBill = cat === 'bill';
                          return (
                            <div
                              key={entry.id || idx}
                              className={`px-3 py-2.5 flex items-start justify-between gap-2.5 text-xs ${
                                isOff
                                  ? 'bg-amber-50/70 dark:bg-amber-950/20'
                                  : isPay
                                  ? 'bg-emerald-50/60 dark:bg-emerald-950/20'
                                  : 'bg-white dark:bg-[#0D1526]'
                              }`}
                            >
                              <div className="min-w-0 flex items-start gap-2">
                                <span
                                  className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                                    isOff
                                      ? 'bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300'
                                      : isPay
                                      ? 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300'
                                      : isBill
                                      ? 'bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD]'
                                      : 'bg-[#F2F4F7] dark:bg-[#17243D] text-[#475467] dark:text-[#94A3B8]'
                                  }`}
                                >
                                  {isOff ? (
                                    <Ban className="w-3.5 h-3.5" />
                                  ) : isPay ? (
                                    <DollarSign className="w-3.5 h-3.5" />
                                  ) : isBill ? (
                                    <Receipt className="w-3.5 h-3.5" />
                                  ) : (
                                    <Droplets className="w-3.5 h-3.5" />
                                  )}
                                </span>
                                <div className="min-w-0 space-y-0.5">
                                  <p className="font-bold text-[#172B4D] dark:text-[#EFF4FB] leading-snug break-words">
                                    {cleanMilkSharedDescription(entry.description)}
                                  </p>
                                  <p className="text-[10px] font-semibold text-[#667085] dark:text-[#94A3B8] tabular-nums">
                                    {entry.bsDate || entry.date || '—'}
                                    {entry.quantity != null && entry.quantity > 0
                                      ? ` • ${trNum(entry.quantity)} ${entry.unit || 'L'}`
                                      : ''}
                                    {entry.rate != null && entry.rate > 0
                                      ? ` @ ${fmtMoney(entry.rate)}`
                                      : ''}
                                  </p>
                                </div>
                              </div>
                              <div className="text-right shrink-0 tabular-nums">
                                {isOff ? (
                                  <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-amber-200/80 dark:bg-amber-900/60 text-amber-900 dark:text-amber-200">
                                    {isEn ? 'NO MILK' : 'छुट्टी'}
                                  </span>
                                ) : (
                                  <p
                                    className={`font-black ${
                                      isPay
                                        ? 'text-emerald-700 dark:text-emerald-400'
                                        : 'text-[#172B4D] dark:text-[#EFF4FB]'
                                    }`}
                                  >
                                    {isPay ? '+' : ''}
                                    {fmtMoney(entry.amount)}
                                  </p>
                                )}
                                {isBill && entry.paid != null && entry.paid > 0 && (
                                  <p className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
                                    {isEn ? 'Paid' : 'जमा'}: {fmtMoney(entry.paid)}
                                  </p>
                                )}
                                {entry.balance != null && (isPay || isBill) && (
                                  <p className="text-[10px] font-semibold text-[#667085] dark:text-[#94A3B8]">
                                    {isEn ? 'Bal' : 'बाँकी'}: {fmtMoney(entry.balance)}
                                  </p>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Immutable Read-Only Footer */}
                    <div className="pt-2 border-t border-[#E4EAF2] dark:border-[#22314F] flex items-center justify-between gap-2 text-[10px] font-bold text-[#667085] dark:text-[#94A3B8]">
                      <span className="flex items-center gap-1">
                        <Lock className="w-3 h-3 text-[#155EEF] dark:text-[#60A5FA]" />
                        {isEn
                          ? 'Read-Only — You cannot edit this hisab'
                          : 'केवल देखने के लिए — बदलाव संभव नहीं है'}
                      </span>
                      <span className="tabular-nums flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {new Date(viewedDoc.updatedAtMs).toLocaleDateString()}
                      </span>
                    </div>
                  </div>
                </article>
              )}

              {/* Recent Searches */}
              {!viewedDoc && recentBookmarks.length > 0 && (
                <div className="bg-white dark:bg-[#111B2E] rounded-xl p-3 border border-[#E4EAF2] dark:border-[#22314F] space-y-2">
                  <h3 className="text-[11px] font-extrabold uppercase tracking-wider text-[#667085] dark:text-[#94A3B8]">
                    {isEn ? 'Recently Searched' : 'हाल ही में देखे गए कोड'}
                  </h3>
                  <div className="space-y-1.5">
                    {recentBookmarks.map((bm) => (
                      <div
                        key={bm.shareId}
                        className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#F7F9FC] dark:bg-[#0D1526] border border-[#E4EAF2] dark:border-[#22314F]"
                      >
                        <button
                          type="button"
                          onClick={() => void handleSearch(bm.shareId)}
                          className="min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <p className="font-mono text-[11px] font-black text-[#155EEF] dark:text-[#93C5FD]">
                            {bm.shareId}
                          </p>
                          <p className="text-[11px] font-semibold text-[#172B4D] dark:text-[#EFF4FB] truncate">
                            {bm.recordTitle}
                          </p>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            playTapSound();
                            sharedHisabService.toggleViewerFavourite(bm.shareId, bm);
                            refreshBookmarks();
                          }}
                          title={isEn ? 'Add to Favourites' : 'पसंदीदा बनाएं'}
                          className="w-8 h-8 rounded-lg bg-white dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] flex items-center justify-center text-amber-500 cursor-pointer"
                        >
                          <Star className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {/* Tab 2: Favourites List */}
          {activeTab === 'favourites' && (
            <div className="space-y-2.5">
              {favourites.length === 0 ? (
                <div className="bg-white dark:bg-[#111B2E] rounded-xl p-8 text-center border border-[#E4EAF2] dark:border-[#22314F] space-y-2">
                  <div className="w-11 h-11 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-500 flex items-center justify-center mx-auto border border-amber-200 dark:border-amber-800/50">
                    <Star className="w-5 h-5" />
                  </div>
                  <h3 className="text-sm font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                    {isEn ? 'No Favourite Codes Yet' : 'अभी कोई पसंदीदा हिसाब नहीं है'}
                  </h3>
                  <p className="text-xs text-[#667085] dark:text-[#94A3B8] max-w-xs mx-auto leading-relaxed">
                    {isEn
                      ? 'Search a hisab code and tap the Star button to pin it here for quick read-only access.'
                      : 'किसी हिसाब कोड को खोजकर ⭐ बटन दबाएं — वह यहाँ हमेशा सेव रहेगा।'}
                  </p>
                </div>
              ) : (
                favourites.map((bm) => (
                  <div
                    key={bm.shareId}
                    data-testid={`favourite-item-${bm.shareId}`}
                    className="bg-white dark:bg-[#111B2E] rounded-xl p-3 border border-amber-200 dark:border-amber-800/50 flex items-center justify-between gap-2.5"
                  >
                    <button
                      type="button"
                      onClick={() => void handleSearch(bm.shareId)}
                      className="flex-1 min-w-0 text-left cursor-pointer space-y-0.5"
                    >
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500 shrink-0" />
                        <span className="font-mono text-xs font-black text-[#155EEF] dark:text-[#93C5FD]">
                          {bm.shareId}
                        </span>
                      </div>
                      <p className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] truncate">
                        {bm.recordTitle}
                      </p>
                      <p className="text-[10px] font-semibold text-[#667085] dark:text-[#94A3B8] truncate">
                        {isEn ? 'Owner' : 'मालिक'}: {bm.ownerShopName || bm.ownerName}
                      </p>
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleSearch(bm.shareId)}
                        aria-label={`Open ${bm.shareId}`}
                        className="w-9 h-9 rounded-xl bg-[#155EEF] text-white flex items-center justify-center cursor-pointer"
                      >
                        <ArrowRight className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          playTapSound();
                          sharedHisabService.removeViewerBookmark(bm.shareId);
                          refreshBookmarks();
                          showToast(
                            isEn ? 'Removed from Favourites' : 'पसंदीदा से हटाया गया'
                          );
                        }}
                        aria-label={`Remove favourite ${bm.shareId}`}
                        className="w-9 h-9 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50 text-rose-600 dark:text-rose-400 flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
