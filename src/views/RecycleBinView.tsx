/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — RECYCLE BIN VIEW (30-DAY AUTOMATIC RETENTION)
 *
 * Shows strictly the active user's soft-deleted records with deletion date,
 * remaining retention countdown, cloud sync status, conflict-safe Restore,
 * and confirmed Delete Forever / Empty Bin controls.
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  Trash2,
  RotateCcw,
  AlertTriangle,
  Search,
  Clock,
  ShieldCheck,
  X,
  FolderOpen,
  Layers,
  Eye,
  Calendar,
} from 'lucide-react';
import { Language, RecycleBinItem, UserProfile } from '../types';
import {
  getRecycleBinItems,
  getRemainingRetentionInfo,
  restoreFromRecycleBin,
  deleteForeverFromRecycleBin,
  emptyRecycleBinForever,
  autoPurgeExpiredRecycleBin,
  subscribeRecycleBin,
  RECYCLE_BIN_RETENTION_DAYS,
} from '../utils/recycleBinEngine';
import { syncEngine } from '../firebase/syncEngine';
import { adToBs, getBSMonthName } from '../utils/nepaliCalendar';
import { playTapSound, playSuccessSound } from '../utils/audio';
import { pick5 } from '../utils/i18nHelper';
import { localizeNumberString } from '../utils/universalTranslator';

interface RecycleBinViewProps {
  language: Language;
  user?: UserProfile | null;
  showToast: (msg: string) => void;
}

interface ConflictDialogState {
  item: RecycleBinItem;
  reason: string;
  existingUpdatedAt?: number;
}

function formatDeletedDate(ms: number, language: Language): string {
  const safeMs = Number(ms || Date.now());
  const d = new Date(safeMs);
  const adStr = d.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  try {
    const bs = adToBs(d);
    const bsMonth = getBSMonthName(bs.month, language);
    if (language === 'ne' || language === 'hi' || language === 'bho' || language === 'mai') {
      return `${localizeNumberString(bs.year, language)} ${bsMonth} ${localizeNumberString(bs.day, language)} (${adStr})`;
    }
    return `${adStr} (${bs.year} ${bsMonth} ${bs.day} BS)`;
  } catch {
    return adStr;
  }
}

export const RecycleBinView: React.FC<RecycleBinViewProps> = ({
  language,
  user,
  showToast,
}) => {
  const activeUid = user && !user.isGuest ? user.uid : user?.uid || 'guest_local';

  const [items, setItems] = useState<RecycleBinItem[]>(() =>
    getRecycleBinItems({ uid: activeUid })
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [moduleFilter, setModuleFilter] = useState<string>('all');
  const [dateFilter, setDateFilter] = useState<'all' | 'today' | 'last7days' | 'last30days' | 'expiring_soon'>('all');
  const [exactDate, setExactDate] = useState<string>('');
  const [busyRecordId, setBusyRecordId] = useState<string | null>(null);
  const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<RecycleBinItem | null>(null);
  const [detailTarget, setDetailTarget] = useState<RecycleBinItem | null>(null);
  const [confirmEmptyOpen, setConfirmEmptyOpen] = useState(false);
  const [conflictState, setConflictState] = useState<ConflictDialogState | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [visibleLimit, setVisibleLimit] = useState(20);

  useEffect(() => {
    setVisibleLimit(20);
  }, [searchQuery, moduleFilter, dateFilter, exactDate]);

  const reloadItems = () => {
    setItems(getRecycleBinItems({ uid: activeUid }));
    setNowMs(Date.now());
  };

  useEffect(() => {
    reloadItems();
    void autoPurgeExpiredRecycleBin(activeUid).then((purged) => {
      if (purged > 0) reloadItems();
    });
    const unsubBin = subscribeRecycleBin(reloadItems);
    const unsubData = syncEngine.onDataUpdate((cat) => {
      if (cat === 'recycleBin') {
        reloadItems();
      }
    });
    const timer = setInterval(() => {
      setNowMs(Date.now());
      void autoPurgeExpiredRecycleBin(activeUid).then((purged) => {
        if (purged > 0) reloadItems();
      });
    }, 60_000);
    return () => {
      unsubBin();
      unsubData();
      clearInterval(timer);
    };
  }, [activeUid]);

  const moduleOptions = useMemo(() => {
    const set = new Set<string>();
    items.forEach((it) => {
      if (it.originalModule) set.add(it.originalModule);
    });
    return Array.from(set).sort();
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const dayMs = 24 * 60 * 60 * 1000;
    const startOfToday = new Date(nowMs);
    startOfToday.setHours(0, 0, 0, 0);
    const todayMs = startOfToday.getTime();

    return items.filter((item) => {
      if (moduleFilter !== 'all' && item.originalModule !== moduleFilter) return false;

      const deletedMs = Number(item.deletedAt || 0);
      if (dateFilter === 'today' && deletedMs < todayMs) return false;
      if (dateFilter === 'last7days' && deletedMs < nowMs - 7 * dayMs) return false;
      if (dateFilter === 'last30days' && deletedMs < nowMs - 30 * dayMs) return false;
      if (dateFilter === 'expiring_soon') {
        const ret = getRemainingRetentionInfo(item, nowMs);
        if (ret.isExpired || ret.remainingDays > 5) return false;
      }

      if (exactDate) {
        const d = new Date(deletedMs);
        const yyyy = d.getFullYear();
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        const dd = String(d.getDate()).padStart(2, '0');
        if (`${yyyy}-${mm}-${dd}` !== exactDate) return false;
      }

      if (!q) return true;
      return (
        item.recordName.toLowerCase().includes(q) ||
        item.recordType.toLowerCase().includes(q) ||
        item.originalModule.toLowerCase().includes(q) ||
        item.originalDocumentId.toLowerCase().includes(q)
      );
    });
  }, [items, searchQuery, moduleFilter, dateFilter, exactDate, nowMs]);

  const handleRestore = async (
    item: RecycleBinItem,
    strategy: 'check' | 'overwrite' | 'keep_both' = 'check'
  ) => {
    playTapSound();
    setBusyRecordId(item.recordId);
    try {
      const res = await restoreFromRecycleBin(item.recordId, {
        uid: activeUid,
        conflictStrategy: strategy,
      });
      if (res.conflict) {
        setConflictState({
          item,
          reason: res.reason || 'An active record with this ID already exists.',
          existingUpdatedAt: res.existingUpdatedAt,
        });
        return;
      }
      if (!res.ok) {
        showToast(res.reason || 'Could not restore record.');
        return;
      }
      playSuccessSound();
      setConflictState(null);
      reloadItems();
      showToast(
        pick5(language, {
          en: `Restored "${item.recordName}" to ${item.originalModule}`,
          hi: `"${item.recordName}" को ${item.originalModule} में वापस लाया गया`,
          bho: `"${item.recordName}" के ${item.originalModule} में वापस लावल गइल`,
          mai: `"${item.recordName}" केँ ${item.originalModule} मे वापस आनल गेल`,
          ne: `"${item.recordName}" लाई ${item.originalModule} मा पुनर्स्थापित गरियो`,
        })
      );
    } catch {
      showToast(
        pick5(language, {
          en: 'Could not restore record. Please try again.',
          hi: 'रिकॉर्ड वापस नहीं आ सका। कृपया दोबारा प्रयास करें।',
          bho: 'रिकॉर्ड वापस ना आ सकल। फिर से कोशिश करीं।',
          mai: 'रिकॉर्ड वापस नहि आबि सकल। दोबारा प्रयास करू।',
          ne: 'रेकर्ड पुनर्स्थापित हुन सकेन। कृपया पुनः प्रयास गर्नुहोस्।',
        })
      );
    } finally {
      setBusyRecordId(null);
    }
  };

  const handleConfirmDeleteForever = async () => {
    if (!confirmDeleteTarget) return;
    const target = confirmDeleteTarget;
    playTapSound();
    setBusyRecordId(target.recordId);
    try {
      const res = await deleteForeverFromRecycleBin(target.recordId, { uid: activeUid });
      setConfirmDeleteTarget(null);
      reloadItems();
      if (res.ok) {
        showToast(
          pick5(language, {
            en: `Permanently deleted "${target.recordName}"`,
            hi: `"${target.recordName}" हमेशा के लिए हटाया गया`,
            bho: `"${target.recordName}" हमेशा खातिर डिलीट हो गइल`,
            mai: `"${target.recordName}" हमेशा लेल हटाओल गेल`,
            ne: `"${target.recordName}" स्थायी रूपमा मेटाइयो`,
          })
        );
      }
    } catch {
      showToast(
        pick5(language, {
          en: 'Could not permanently delete this record. Please try again.',
          hi: 'रिकॉर्ड स्थायी रूप से नहीं हट सका। कृपया दोबारा प्रयास करें।',
          bho: 'रिकॉर्ड हमेशा खातिर ना हट सकल। फिर से कोशिश करीं।',
          mai: 'रिकॉर्ड स्थायी रूप सँ नहि हटि सकल। दोबारा प्रयास करू।',
          ne: 'रेकर्ड स्थायी रूपमा मेट्न सकिएन। कृपया पुनः प्रयास गर्नुहोस्।',
        })
      );
    } finally {
      setBusyRecordId(null);
    }
  };

  const handleConfirmEmptyBin = async () => {
    playTapSound();
    setBusyRecordId('__all__');
    try {
      const count = await emptyRecycleBinForever(activeUid);
      setConfirmEmptyOpen(false);
      reloadItems();
      showToast(
        pick5(language, {
          en: `Permanently deleted ${count} record(s) from Recycle Bin`,
          hi: `रीसायकल बिन से ${count} रिकॉर्ड हमेशा के लिए हटाए गए`,
          bho: `रीसायकल बिन से ${count} रिकॉर्ड हमेशा खातिर हट गइल`,
          mai: `रीसायकल बिन सँ ${count} रिकॉर्ड हमेशा लेल हटाओल गेल`,
          ne: `रिसाइकल बिनबाट ${count} रेकर्ड स्थायी रूपमा मेटाइयो`,
        })
      );
    } catch {
      showToast(
        pick5(language, {
          en: 'Could not empty Recycle Bin. Please try again.',
          hi: 'रीसायकल बिन खाली नहीं हो सका। कृपया दोबारा प्रयास करें।',
          bho: 'रीसायकल बिन खाली ना हो सकल। फिर से कोशिश करीं।',
          mai: 'रीसायकल बिन खाली नहि भ सकल। दोबारा प्रयास करू।',
          ne: 'रिसाइकल बिन खाली हुन सकेन। कृपया पुनः प्रयास गर्नुहोस्।',
        })
      );
    } finally {
      setBusyRecordId(null);
    }
  };

  return (
    <div className="space-y-4 pb-24">
      {/* Retention Policy & Controls Card */}
      <section className="neu-card rounded-2xl p-4 space-y-3" aria-label="Recycle Bin summary">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl neu-blue-panel text-white flex items-center justify-center shrink-0">
              <Trash2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-extrabold text-[#18243A] dark:text-[#EFF4FB] leading-tight">
                {pick5(language, {
                  en: 'Recycle Bin',
                  hi: 'रीसायकल बिन',
                  bho: 'रीसायकल बिन',
                  mai: 'रीसायकल बिन',
                  ne: 'रिसाइकल बिन',
                })}
              </h2>
              <p className="text-xs text-[#68758A] dark:text-[#94A3B8] mt-0.5 leading-snug">
                {pick5(language, {
                  en: `Deleted records are kept safely for ${RECYCLE_BIN_RETENTION_DAYS} days, then permanently deleted automatically.`,
                  hi: `हटाए गए रिकॉर्ड ${RECYCLE_BIN_RETENTION_DAYS} दिनों तक सुरक्षित रहते हैं, फिर अपने आप हमेशा के लिए मिट जाते हैं।`,
                  bho: `डिलीट कइल रिकॉर्ड ${RECYCLE_BIN_RETENTION_DAYS} दिन ले सुरक्षित रहेला, ओकरा बाद अपने आप हमेशा खातिर मिट जाला।`,
                  mai: `हटाओल गेल रिकॉर्ड ${RECYCLE_BIN_RETENTION_DAYS} दिन धरि सुरक्षित रहैत अछि, फेर अपनहि हमेशा लेल मिट जाइत अछि।`,
                  ne: `मेटाइएका रेकर्डहरू ${localizeNumberString(RECYCLE_BIN_RETENTION_DAYS, language)} दिनसम्म सुरक्षित रहन्छन्, त्यसपछि स्वचालित रूपमा स्थायी रूपमा मेटिन्छन्।`,
                })}
              </p>
            </div>
          </div>

          <span
            data-testid="recycle-bin-count"
            className="text-xs font-extrabold tabular-nums px-2.5 py-1 rounded-xl neu-inset-sm text-[#2455C5] dark:text-[#7BA5FF] shrink-0"
          >
            {localizeNumberString(items.length, language)}
          </span>
        </div>

        {/* Action Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-2 text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8]">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>
              {pick5(language, {
                en: 'Saved safely on this device (100% Offline)',
                hi: 'इस डिवाइस में सुरक्षित सेव है (१००% ऑफलाइन)',
                bho: 'एही डिवाइस में सुरक्षित सेव बा (१००% ऑफलाइन)',
                mai: 'एहि डिवाइस मे सुरक्षित सेव अछि (१००% ऑफलाइन)',
                ne: 'यस डिभाइसमा सुरक्षित छ (१००% अफलाइन)',
              })}
            </span>
          </div>

          <div className="flex items-center gap-2">

            {items.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  setConfirmEmptyOpen(true);
                }}
                disabled={busyRecordId !== null}
                aria-label="Empty Recycle Bin forever"
                className="min-h-[36px] px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>
                  {pick5(language, {
                    en: 'Empty Bin',
                    hi: 'सब खाली करें',
                    bho: 'सभे खाली करीं',
                    mai: 'सभ खाली करू',
                    ne: 'सबै खाली गर्नुहोस्',
                  })}
                </span>
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Search, Module & Date Filter */}
      {items.length > 0 && (
        <div className="space-y-2.5">
          <div className="grid grid-cols-1 sm:grid-cols-6 gap-2.5">
            <div className="sm:col-span-3 relative">
              <Search className="w-4 h-4 text-[#68758A] dark:text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Search deleted records"
                placeholder={pick5(language, {
                  en: 'Search deleted records...',
                  hi: 'हटाए गए रिकॉर्ड खोजें...',
                  bho: 'डिलीट रिकॉर्ड खोजीं...',
                  mai: 'हटाओल रिकॉर्ड खोजू...',
                  ne: 'मेटाइएका रेकर्ड खोज्नुहोस्...',
                })}
                className="w-full min-h-[42px] pl-9 pr-3 py-2 rounded-xl neu-inset text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] placeholder:text-[#68758A] bg-transparent focus:outline-none"
              />
            </div>

            <div className="sm:col-span-3 grid grid-cols-2 gap-2">
              <select
                value={moduleFilter}
                onChange={(e) => setModuleFilter(e.target.value)}
                aria-label="Filter deleted records by module"
                className="w-full min-h-[42px] px-2.5 py-2 rounded-xl neu-inset text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] bg-[#EAF0F8] dark:bg-[#151E2E] focus:outline-none cursor-pointer"
              >
                <option value="all">
                  {pick5(language, {
                    en: 'All Modules',
                    hi: 'सभी मॉड्यूल',
                    bho: 'सभे मॉड्यूल',
                    mai: 'सभ मॉड्यूल',
                    ne: 'सबै मोड्युलहरू',
                  })}
                </option>
                {moduleOptions.map((mod) => (
                  <option key={mod} value={mod}>
                    {mod}
                  </option>
                ))}
              </select>

              <select
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value as any)}
                aria-label="Filter deleted records by date"
                data-testid="recycle-bin-date-filter"
                className="w-full min-h-[42px] px-2.5 py-2 rounded-xl neu-inset text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] bg-[#EAF0F8] dark:bg-[#151E2E] focus:outline-none cursor-pointer"
              >
                <option value="all">
                  {pick5(language, {
                    en: 'All Dates',
                    hi: 'सभी तिथियाँ',
                    bho: 'सभे तारीख',
                    mai: 'सभ तिथि',
                    ne: 'सबै मिति',
                  })}
                </option>
                <option value="today">
                  {pick5(language, {
                    en: 'Deleted Today',
                    hi: 'आज हटाए गए',
                    bho: 'आज डिलीट भइल',
                    mai: 'आइ हटाओल गेल',
                    ne: 'आज मेटाइएका',
                  })}
                </option>
                <option value="last7days">
                  {pick5(language, {
                    en: 'Last 7 Days',
                    hi: 'पिछले ७ दिन',
                    bho: 'पिछला ७ दिन',
                    mai: 'पिछला ७ दिन',
                    ne: 'पछिल्लो ७ दिन',
                  })}
                </option>
                <option value="last30days">
                  {pick5(language, {
                    en: 'Last 30 Days',
                    hi: 'पिछले ३० दिन',
                    bho: 'पिछला ३० दिन',
                    mai: 'पिछला ३० दिन',
                    ne: 'पछिल्लो ३० दिन',
                  })}
                </option>
                <option value="expiring_soon">
                  {pick5(language, {
                    en: 'Expiring Soon (≤5d)',
                    hi: 'जल्द समाप्त (≤५ दिन)',
                    bho: 'जल्दी खत्म (≤५ दिन)',
                    mai: 'जल्द समाप्त (≤५ दिन)',
                    ne: 'चाँडै सकिने (≤५ दिन)',
                  })}
                </option>
              </select>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-[11px] font-bold text-[#68758A] dark:text-[#94A3B8]">
              <Calendar className="w-3.5 h-3.5 shrink-0" />
              <span>
                {pick5(language, {
                  en: 'Specific date:',
                  hi: 'विशेष तारीख:',
                  bho: 'खास तारीख:',
                  mai: 'विशेष तिथि:',
                  ne: 'निश्चित मिति:',
                })}
              </span>
              <input
                type="date"
                value={exactDate}
                onChange={(e) => setExactDate(e.target.value)}
                aria-label="Filter deleted records by exact date"
                className="px-2.5 py-1 rounded-lg neu-inset text-[11px] font-bold text-[#18243A] dark:text-[#EFF4FB] bg-transparent focus:outline-none"
              />
            </label>
            {(exactDate || dateFilter !== 'all' || moduleFilter !== 'all' || searchQuery) && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setModuleFilter('all');
                  setDateFilter('all');
                  setExactDate('');
                }}
                className="text-[11px] font-bold text-[#2455C5] dark:text-[#7BA5FF] cursor-pointer px-2 py-1 rounded-lg neu-btn"
              >
                {pick5(language, {
                  en: 'Reset Filters',
                  hi: 'फ़िल्टर साफ़ करें',
                  bho: 'फ़िल्टर साफ करीं',
                  mai: 'फ़िल्टर साफ करू',
                  ne: 'फिल्टर रिसेट',
                })}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Records List or Empty State */}
      {items.length === 0 ? (
        <section
          data-testid="recycle-bin-empty"
          className="neu-card rounded-2xl p-8 text-center space-y-3"
        >
          <div className="w-14 h-14 mx-auto rounded-2xl neu-inset flex items-center justify-center text-[#68758A] dark:text-[#94A3B8]">
            <FolderOpen className="w-7 h-7" />
          </div>
          <div className="space-y-1">
            <h3 className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
              {pick5(language, {
                en: 'Recycle Bin is Empty',
                hi: 'रीसायकल बिन खाली है',
                bho: 'रीसायकल बिन खाली बा',
                mai: 'रीसायकल बिन खाली अछि',
                ne: 'रिसाइकल बिन खाली छ',
              })}
            </h3>
            <p className="text-xs text-[#68758A] dark:text-[#94A3B8] max-w-xs mx-auto leading-relaxed">
              {pick5(language, {
                en: 'Any customer, khata, dairy, byaj, shop, bank, tractor, note, or history record you delete will appear here for 30 days so you can restore it anytime.',
                hi: 'ग्राहक, खाता, दूध, ब्याज, दुकान, बैंक, ट्रैक्टर, नोट या इतिहास से हटाया गया कोई भी रिकॉर्ड ३० दिनों तक यहाँ सुरक्षित रहेगा।',
                bho: 'ग्राहक, खाता, दूध, ब्याज, दुकान, बैंक, ट्रैक्टर, नोट या इतिहास से हटावल रिकॉर्ड ३० दिन ले इहाँ सुरक्षित रही।',
                mai: 'ग्राहक, खाता, दूध, ब्याज, दोकान, बैंक, ट्रैक्टर, नोट वा इतिहास सँ हटाओल रिकॉर्ड ३० दिन धरि एतय सुरक्षित रहत।',
                ne: 'ग्राहक, खाता, दूध, ब्याज, पसल, बैंक, ट्याक्टर, नोट वा इतिहासबाट मेटाइएको कुनै पनि रेकर्ड ३० दिनसम्म यहाँ सुरक्षित रहनेछ।',
              })}
            </p>
          </div>
        </section>
      ) : filteredItems.length === 0 ? (
        <section className="neu-card rounded-2xl p-6 text-center space-y-2.5">
          <p className="text-xs font-bold text-[#68758A] dark:text-[#94A3B8]">
            {pick5(language, {
              en: 'No deleted records match your search or filter.',
              hi: 'आपकी खोज से मेल खाने वाला कोई रिकॉर्ड नहीं मिला।',
              bho: 'राउर खोज से मिलल कवनो रिकॉर्ड नइखे।',
              mai: 'अहाँक खोज सँ मेल खाएबला कोनो रिकॉर्ड नहि भेटल।',
              ne: 'तपाईंको खोजीसँग मिल्ने कुनै रेकर्ड भेटिएन।',
            })}
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setModuleFilter('all');
              setDateFilter('all');
              setExactDate('');
            }}
            className="min-h-[36px] px-3.5 py-1.5 rounded-xl neu-btn text-xs font-bold text-[#2455C5] dark:text-[#7BA5FF] cursor-pointer"
          >
            {pick5(language, {
              en: 'Clear Filters',
              hi: 'फ़िल्टर हटाएँ',
              bho: 'फ़िल्टर हटाईं',
              mai: 'फ़िल्टर हटाबू',
              ne: 'फिल्टर हटाउनुहोस्',
            })}
          </button>
        </section>
      ) : (
        <ul className="space-y-3" data-testid="recycle-bin-list">
          {filteredItems.slice(0, visibleLimit).map((item) => {
            const retention = getRemainingRetentionInfo(item, nowMs);
            const isBusy = busyRecordId === item.recordId || busyRecordId === '__all__';
            const childCount = item.cascadeChildren?.length || 0;
            const isExpiringSoon = !retention.isExpired && retention.remainingDays <= 5;

            return (
              <li
                key={item.recordId}
                data-testid={`recycle-item-${item.originalDocumentId}`}
                className="neu-card rounded-2xl p-3.5 space-y-3"
              >
                <div className="flex items-start justify-between gap-2.5">
                  <div className="min-w-0 space-y-1">
                    <h3 className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB] leading-snug break-words">
                      {item.recordName}
                    </h3>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
                      <span className="px-2 py-0.5 rounded-lg bg-[#EFF4FF] dark:bg-[#162B52] text-[#2455C5] dark:text-[#93C5FD]">
                        {item.recordType}
                      </span>
                      <span className="text-[#68758A] dark:text-[#94A3B8]">
                        {item.originalModule}
                      </span>
                      {childCount > 0 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg neu-inset-sm text-[#18243A] dark:text-[#CBD5E1]">
                          <Layers className="w-3 h-3" />
                          +{localizeNumberString(childCount, language)}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Retention Countdown */}
                  <div
                    className={`shrink-0 px-2.5 py-1 rounded-xl text-[11px] font-extrabold tabular-nums flex items-center gap-1 ${
                      retention.isExpired
                        ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                        : isExpiringSoon
                        ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                        : 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300'
                    }`}
                  >
                    <Clock className="w-3 h-3" />
                    <span>
                      {retention.isExpired
                        ? pick5(language, {
                            en: 'Expired',
                            hi: 'समय समाप्त',
                            bho: 'समय खत्म',
                            mai: 'समय समाप्त',
                            ne: 'म्याद सकियो',
                          })
                        : pick5(language, {
                            en: `${retention.remainingDays}d left`,
                            hi: `${localizeNumberString(retention.remainingDays, language)} दिन बाकी`,
                            bho: `${localizeNumberString(retention.remainingDays, language)} दिन बाकी`,
                            mai: `${localizeNumberString(retention.remainingDays, language)} दिन बाकी`,
                            ne: `${localizeNumberString(retention.remainingDays, language)} दिन बाँकी`,
                          })}
                    </span>
                  </div>
                </div>

                {/* Metadata row */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#68758A] dark:text-[#94A3B8] px-2.5 py-2 rounded-xl neu-inset-sm">
                  <div className="space-y-0.5">
                    <div>
                      <span className="font-bold text-[#18243A] dark:text-[#CBD5E1]">
                        {pick5(language, {
                          en: 'Deleted:',
                          hi: 'हटाया गया:',
                          bho: 'डिलीट भइल:',
                          mai: 'हटाओल गेल:',
                          ne: 'मेटाइएको:',
                        })}
                      </span>{' '}
                      {formatDeletedDate(item.deletedAt, language)}
                    </div>
                    <div>
                      <span className="font-bold text-[#18243A] dark:text-[#CBD5E1]">
                        {pick5(language, {
                          en: 'Auto-delete:',
                          hi: 'स्थायी विलोपन:',
                          bho: 'स्थायी डिलीट:',
                          mai: 'स्थायी विलोपन:',
                          ne: 'स्थायी मेटिने:',
                        })}
                      </span>{' '}
                      {formatDeletedDate(item.expiresAt, language)}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 font-bold">
                    <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>
                        {pick5(language, {
                          en: 'Saved Safely',
                          hi: 'सुरक्षित रूप से सेव है',
                          bho: 'सुरक्षित सेव बा',
                          mai: 'सुरक्षित सेव अछि',
                          ne: 'सुरक्षित सेव छ',
                        })}
                      </span>
                    </span>
                  </div>
                </div>

                {/* Action Buttons */}
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      playTapSound();
                      setDetailTarget(item);
                    }}
                    aria-label={`View details ${item.recordName}`}
                    className="min-h-[40px] px-2.5 py-2 rounded-xl neu-btn text-[#18243A] dark:text-[#EFF4FB] text-xs font-extrabold flex items-center justify-center gap-1 cursor-pointer transition-transform active:scale-[0.98]"
                  >
                    <Eye className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      {pick5(language, {
                        en: 'Details',
                        hi: 'विवरण',
                        bho: 'विवरण',
                        mai: 'विवरण',
                        ne: 'विवरण',
                      })}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={isBusy || retention.isExpired}
                    onClick={() => void handleRestore(item, 'check')}
                    aria-label={`Restore ${item.recordName}`}
                    className="min-h-[40px] px-2.5 py-2 rounded-xl neu-blue-panel text-white text-xs font-extrabold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-45 transition-transform active:scale-[0.98]"
                  >
                    <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      {pick5(language, {
                        en: 'Restore',
                        hi: 'वापस लाएँ',
                        bho: 'वापस लाईं',
                        mai: 'वापस आनू',
                        ne: 'पुनर्स्थापना',
                      })}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      playTapSound();
                      setConfirmDeleteTarget(item);
                    }}
                    aria-label={`Delete forever ${item.recordName}`}
                    className="min-h-[40px] px-2.5 py-2 rounded-xl neu-btn text-rose-600 dark:text-rose-400 text-xs font-extrabold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-45 transition-transform active:scale-[0.98]"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      {pick5(language, {
                        en: 'Delete',
                        hi: 'हमेशा हटाएँ',
                        bho: 'हमेशा हटाईं',
                        mai: 'हमेशा हटाबू',
                        ne: 'स्थायी मेट्नुहोस्',
                      })}
                    </span>
                  </button>
                </div>
              </li>
            );
          })}
          {filteredItems.length > visibleLimit && (
            <li>
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  setVisibleLimit((prev) => prev + 20);
                }}
                className="w-full min-h-[42px] py-2.5 px-4 rounded-xl neu-btn text-xs font-extrabold text-[#2455C5] dark:text-[#7BA5FF] cursor-pointer"
              >
                {pick5(language, {
                  en: `Show More (${filteredItems.length - visibleLimit} remaining)`,
                  hi: `और दिखाएँ (${filteredItems.length - visibleLimit} शेष)`,
                  bho: `अउर देखीं (${filteredItems.length - visibleLimit} बाकी)`,
                  mai: `आओर देखू (${filteredItems.length - visibleLimit} शेष)`,
                  ne: `थप हेर्नुहोस् (${localizeNumberString(filteredItems.length - visibleLimit, language)} बाँकी)`,
                })}
              </button>
            </li>
          )}
        </ul>
      )}

      {/* Strong Confirmation Dialog: Delete Forever (Single Record) */}
      {confirmDeleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="recycle-delete-forever-title"
          className="fixed inset-0 z-50 bg-[#18243A]/60 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-sm neu-card rounded-3xl p-5 space-y-4 bg-[#EAF0F8] dark:bg-[#151E2E]">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-rose-100 dark:bg-rose-950/70 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <h3
                  id="recycle-delete-forever-title"
                  className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB]"
                >
                  {pick5(language, {
                    en: 'Delete Permanently?',
                    hi: 'हमेशा के लिए हटाएँ?',
                    bho: 'हमेशा खातिर डिलीट करीं?',
                    mai: 'हमेशा लेल हटाबू?',
                    ne: 'स्थायी रूपमा मेटाउने?',
                  })}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setConfirmDeleteTarget(null)}
                aria-label="Close permanent delete confirmation"
                className="w-8 h-8 rounded-xl neu-btn flex items-center justify-center text-[#68758A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-xl neu-inset-sm space-y-1">
              <p className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] break-words">
                {confirmDeleteTarget.recordName}
              </p>
              <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8]">
                {confirmDeleteTarget.recordType} • {confirmDeleteTarget.originalModule}
              </p>
            </div>

            <p className="text-xs text-rose-700 dark:text-rose-300 font-semibold leading-relaxed">
              {pick5(language, {
                en: 'This action cannot be undone. The record and its exclusive attachments will be permanently removed from this device.',
                hi: 'यह क्रिया वापस नहीं हो सकती। यह रिकॉर्ड और इससे जुड़ी फ़ाइलें इस डिवाइस से हमेशा के लिए हट जाएँगी।',
                bho: 'ई काम वापस ना हो सकेला। ई रिकॉर्ड आ ओकर फाइल एही डिवाइस से हमेशा खातिर मिट जाई।',
                mai: 'ई काज वापस नहि भ सकैत अछि। ई रिकॉर्ड आ एकर फाइल एहि डिवाइस सँ हमेशा लेल मिट जाएत।',
                ne: 'यो कार्य फिर्ता गर्न सकिँदैन। यो रेकर्ड र यसका संलग्न फाइलहरू यस डिभाइसबाट स्थायी रूपमा मेटिनेछन्।',
              })}
            </p>

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setConfirmDeleteTarget(null)}
                className="min-h-[42px] rounded-xl neu-btn text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] cursor-pointer"
              >
                {pick5(language, {
                  en: 'Cancel',
                  hi: 'रद्द करें',
                  bho: 'रद्द करीं',
                  mai: 'रद्द करू',
                  ne: 'रद्द गर्नुहोस्',
                })}
              </button>
              <button
                type="button"
                disabled={busyRecordId !== null}
                onClick={() => void handleConfirmDeleteForever()}
                className="min-h-[42px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
              >
                {pick5(language, {
                  en: 'Confirm Delete Forever',
                  hi: 'हमेशा के लिए हटाएँ',
                  bho: 'पक्का हमेशा हटाईं',
                  mai: 'निश्चित हमेशा हटाबू',
                  ne: 'स्थायी मेटाउन निश्चित गर्नुहोस्',
                })}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Strong Confirmation Dialog: Empty Recycle Bin */}
      {confirmEmptyOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="recycle-empty-bin-title"
          className="fixed inset-0 z-50 bg-[#18243A]/60 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-sm neu-card rounded-3xl p-5 space-y-4 bg-[#EAF0F8] dark:bg-[#151E2E]">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-rose-100 dark:bg-rose-950/70 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <h3
                  id="recycle-empty-bin-title"
                  className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB]"
                >
                  {pick5(language, {
                    en: `Empty Recycle Bin (${items.length})?`,
                    hi: `पूरा रीसायकल बिन खाली करें (${items.length})?`,
                    bho: `पूरा रीसायकल बिन खाली करीं (${items.length})?`,
                    mai: `पूरा रीसायकल बिन खाली करू (${items.length})?`,
                    ne: `रिसाइकल बिन खाली गर्ने (${localizeNumberString(items.length, language)})?`,
                  })}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setConfirmEmptyOpen(false)}
                aria-label="Close empty bin confirmation"
                className="w-8 h-8 rounded-xl neu-btn flex items-center justify-center text-[#68758A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-rose-700 dark:text-rose-300 font-semibold leading-relaxed">
              {pick5(language, {
                en: 'All records currently in your Recycle Bin will be permanently deleted. This action cannot be undone.',
                hi: 'रीसायकल बिन में मौजूद सभी रिकॉर्ड हमेशा के लिए हट जाएँगे। इसे वापस नहीं लाया जा सकता।',
                bho: 'रीसायकल बिन के सभे रिकॉर्ड हमेशा खातिर डिलीट हो जाई। ई वापस ना आई।',
                mai: 'रीसायकल बिनक सभ रिकॉर्ड हमेशा लेल हटाओल जाएत। ई वापस नहि आओत।',
                ne: 'रिसाइकल बिनमा रहेका सबै रेकर्डहरू स्थायी रूपमा मेटिनेछन्। यो कार्य फिर्ता गर्न सकिँदैन।',
              })}
            </p>

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setConfirmEmptyOpen(false)}
                className="min-h-[42px] rounded-xl neu-btn text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] cursor-pointer"
              >
                {pick5(language, {
                  en: 'Cancel',
                  hi: 'रद्द करें',
                  bho: 'रद्द करीं',
                  mai: 'रद्द करू',
                  ne: 'रद्द गर्नुहोस्',
                })}
              </button>
              <button
                type="button"
                disabled={busyRecordId !== null}
                onClick={() => void handleConfirmEmptyBin()}
                className="min-h-[42px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
              >
                {pick5(language, {
                  en: 'Empty Forever',
                  hi: 'हमेशा खाली करें',
                  bho: 'हमेशा खाली करीं',
                  mai: 'हमेशा खाली करू',
                  ne: 'स्थायी खाली गर्नुहोस्',
                })}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Safe Restore Conflict Resolution Dialog */}
      {conflictState && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="recycle-conflict-title"
          className="fixed inset-0 z-50 bg-[#18243A]/60 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-sm neu-card rounded-3xl p-5 space-y-4 bg-[#EAF0F8] dark:bg-[#151E2E]">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <h3
                  id="recycle-conflict-title"
                  className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB]"
                >
                  {pick5(language, {
                    en: 'Record ID Conflict Detected',
                    hi: 'समान रिकॉर्ड पहले से मौजूद है',
                    bho: 'एके आईडी वाला रिकॉर्ड पहिले से बा',
                    mai: 'समान रिकॉर्ड पहिने सँ मौजूद अछि',
                    ne: 'उही आईडीको रेकर्ड पहिले नै छ',
                  })}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setConflictState(null)}
                aria-label="Close conflict dialog"
                className="w-8 h-8 rounded-xl neu-btn flex items-center justify-center text-[#68758A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-[#68758A] dark:text-[#94A3B8] leading-relaxed">
              {conflictState.reason} Choose how to restore{' '}
              <strong className="text-[#18243A] dark:text-[#EFF4FB]">
                {conflictState.item.recordName}
              </strong>{' '}
              without losing newer edits:
            </p>

            <div className="space-y-2">
              <button
                type="button"
                disabled={busyRecordId !== null}
                onClick={() => void handleRestore(conflictState.item, 'keep_both')}
                className="w-full min-h-[42px] px-3 rounded-xl neu-blue-panel text-white text-xs font-extrabold cursor-pointer"
              >
                {pick5(language, {
                  en: 'Keep Both (Restore as New Copy)',
                  hi: 'दोनों रखें (नई कॉपी के रूप में लाएँ)',
                  bho: 'दूनो राखीं (नया कॉपी बनाईं)',
                  mai: 'दूनू राखू (नव कॉपी बनाबू)',
                  ne: 'दुवै राख्नुहोस् (नयाँ प्रतिलिपिको रूपमा)',
                })}
              </button>

              <button
                type="button"
                disabled={busyRecordId !== null}
                onClick={() => void handleRestore(conflictState.item, 'overwrite')}
                className="w-full min-h-[42px] px-3 rounded-xl neu-btn text-amber-700 dark:text-amber-300 text-xs font-extrabold cursor-pointer"
              >
                {pick5(language, {
                  en: 'Overwrite Existing Active Record',
                  hi: 'मौजूदा रिकॉर्ड को बदलें',
                  bho: 'पहिले वाला रिकॉर्ड बदलीं',
                  mai: 'मौजूदा रिकॉर्ड बदलू',
                  ne: 'हालको रेकर्ड प्रतिस्थापन गर्नुहोस्',
                })}
              </button>

              <button
                type="button"
                onClick={() => setConflictState(null)}
                className="w-full min-h-[40px] px-3 rounded-xl neu-btn text-xs font-bold text-[#68758A] dark:text-[#94A3B8] cursor-pointer"
              >
                {pick5(language, {
                  en: 'Cancel',
                  hi: 'रद्द करें',
                  bho: 'रद्द करीं',
                  mai: 'रद्द करू',
                  ne: 'रद्द गर्नुहोस्',
                })}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Original Record Details Dialog */}
      {detailTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="recycle-detail-title"
          className="fixed inset-0 z-50 bg-[#18243A]/60 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md neu-card rounded-3xl p-5 space-y-4 bg-[#EAF0F8] dark:bg-[#151E2E] max-h-[85vh] flex flex-col">
            <div className="flex items-start justify-between gap-2 shrink-0">
              <div>
                <h3
                  id="recycle-detail-title"
                  className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB]"
                >
                  {detailTarget.recordName}
                </h3>
                <p className="text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8]">
                  {detailTarget.recordType} • {detailTarget.originalModule}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailTarget(null)}
                aria-label="Close record details"
                className="w-8 h-8 rounded-xl neu-btn flex items-center justify-center text-[#68758A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-2xl neu-inset-sm space-y-2 overflow-y-auto text-xs">
              <div className="flex justify-between gap-3 py-1 border-b border-black/5 dark:border-white/5">
                <span className="font-bold text-[#68758A] dark:text-[#94A3B8]">
                  {pick5(language, {
                    en: 'Deleted on',
                    hi: 'हटाया गया',
                    bho: 'डिलीट तारीख',
                    mai: 'हटाओल तिथि',
                    ne: 'मेटाइएको मिति',
                  })}
                </span>
                <span className="font-bold text-[#18243A] dark:text-[#EFF4FB] text-right">
                  {formatDeletedDate(detailTarget.deletedAt, language)}
                </span>
              </div>
              <div className="flex justify-between gap-3 py-1 border-b border-black/5 dark:border-white/5">
                <span className="font-bold text-[#68758A] dark:text-[#94A3B8]">
                  {pick5(language, {
                    en: 'Remaining time',
                    hi: 'बाकी समय',
                    bho: 'बाचल समय',
                    mai: 'बाचल समय',
                    ne: 'बाँकी समय',
                  })}
                </span>
                <span className="font-bold text-[#18243A] dark:text-[#EFF4FB] text-right">
                  {getRemainingRetentionInfo(detailTarget, nowMs).remainingDays}d
                </span>
              </div>
              {Object.entries((detailTarget.originalData && typeof detailTarget.originalData === 'object') ? detailTarget.originalData : {})
                .filter(([k, v]) => {
                  if (v === null || v === undefined || v === '') return false;
                  if (
                    k.startsWith('_') ||
                    k === 'id' ||
                    k === 'recordId' ||
                    k === 'ownerUid' ||
                    k === 'operationId' ||
                    k === 'deletionGeneration' ||
                    k === 'deleted' ||
                    k === 'syncStatus' ||
                    k === 'deletionStatus' ||
                    k === 'moduleName'
                  ) {
                    return false;
                  }
                  return true;
                })
                .slice(0, 18)
                .map(([key, val]) => {
                  const isEpochMs =
                    typeof val === 'number' &&
                    Number.isFinite(val) &&
                    val >= 1_000_000_000_000 &&
                    (key.toLowerCase().includes('at') || key.toLowerCase().includes('date') || key.toLowerCase().includes('time'));
                  const displayVal = isEpochMs
                    ? formatDeletedDate(val, language)
                    : typeof val === 'object'
                    ? JSON.stringify(val).slice(0, 160)
                    : String(val);
                  return (
                    <div key={key} className="flex justify-between gap-3 py-1 border-b border-black/5 dark:border-white/5 last:border-0">
                      <span className="font-bold text-[#68758A] dark:text-[#94A3B8] capitalize break-words">
                        {key.replace(/([A-Z])/g, ' $1').replace(/_/g, ' ')}
                      </span>
                      <span className="font-semibold text-[#18243A] dark:text-[#EFF4FB] text-right break-words max-w-[60%]">
                        {displayVal}
                      </span>
                    </div>
                  );
                })}
              {(detailTarget.cascadeChildren?.length || 0) > 0 && (
                <div className="pt-2">
                  <p className="font-extrabold text-[#2455C5] dark:text-[#7BA5FF]">
                    {pick5(language, {
                      en: `Linked sub-records: ${detailTarget.cascadeChildren?.length}`,
                      hi: `जुड़े उप-रिकॉर्ड: ${detailTarget.cascadeChildren?.length}`,
                      bho: `जुड़ल उप-रिकॉर्ड: ${detailTarget.cascadeChildren?.length}`,
                      mai: `जुड़ल उप-रिकॉर्ड: ${detailTarget.cascadeChildren?.length}`,
                      ne: `सम्बन्धित उप-रेकर्डहरू: ${detailTarget.cascadeChildren?.length}`,
                    })}
                  </p>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  const target = detailTarget;
                  setDetailTarget(null);
                  void handleRestore(target, 'check');
                }}
                disabled={busyRecordId !== null || getRemainingRetentionInfo(detailTarget, nowMs).isExpired}
                className="min-h-[42px] rounded-xl neu-blue-panel text-white text-xs font-extrabold cursor-pointer disabled:opacity-45"
              >
                {pick5(language, {
                  en: 'Restore',
                  hi: 'पुनर्स्थापित करें',
                  bho: 'वापस लाईं',
                  mai: 'वापस आनू',
                  ne: 'पुनर्स्थापित गर्नुहोस्',
                })}
              </button>
              <button
                type="button"
                onClick={() => setDetailTarget(null)}
                className="min-h-[42px] rounded-xl neu-btn text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] cursor-pointer"
              >
                {pick5(language, {
                  en: 'Close',
                  hi: 'बंद करें',
                  bho: 'बंद करीं',
                  mai: 'बंद करू',
                  ne: 'बन्द गर्नुहोस्',
                })}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
