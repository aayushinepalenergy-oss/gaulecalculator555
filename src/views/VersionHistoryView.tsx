/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — VERSION HISTORY VIEW (PART 2)
 *
 * Shows Record Name, Module Name, Version Number, Modified Date,
 * Previous Values vs Current Values diff comparison, and safe Restore
 * preserving original ID while creating a new version & blocking deleted records.
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  History,
  Search,
  GitCompare,
  RotateCcw,
  ShieldAlert,
  X,
  CheckCircle2,
} from 'lucide-react';
import { Language, UserProfile } from '../types';
import { VersionDiffItem, VersionHistoryEntry } from '../utils/mdmTypes';
import {
  computeVersionDiff,
  listFilteredVersionHistory,
  restoreVersionFromHistory,
} from '../utils/versionHistoryManager';
import { syncEngine } from '../firebase/syncEngine';
import { extractRecordDisplayName } from '../utils/offlineRoomDb';
import { adToBs, getBSMonthName } from '../utils/nepaliCalendar';
import { pick5 } from '../utils/i18nHelper';
import { localizeNumberString } from '../utils/universalTranslator';
import { playTapSound, playSuccessSound } from '../utils/audio';

interface VersionHistoryViewProps {
  language: Language;
  user?: UserProfile | null;
  onBack?: () => void;
  showToast: (msg: string) => void;
}

function formatVersionDate(ms: number, language: Language): string {
  const safe = Number(ms || Date.now());
  const d = new Date(safe);
  const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const adStr = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  try {
    const bs = adToBs(d);
    const bsMonth = getBSMonthName(bs.month, language);
    return `${bs.year} ${bsMonth} ${bs.day} (${adStr}, ${timeStr})`;
  } catch {
    return `${adStr}, ${timeStr}`;
  }
}

function formatFieldVal(val: unknown): string {
  if (val === undefined) return '—';
  if (val === null) return 'null';
  if (typeof val === 'string') return val || '""';
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

export const VersionHistoryView: React.FC<VersionHistoryViewProps> = ({
  language,
  user,
  onBack,
  showToast,
}) => {
  const uid = user && !user.isGuest ? user.uid : '';
  const [searchQuery, setSearchQuery] = useState('');
  const [moduleFilter, setModuleFilter] = useState('all');
  const [entries, setEntries] = useState<VersionHistoryEntry[]>(() =>
    uid ? listFilteredVersionHistory(uid) : []
  );
  const [compareTarget, setCompareTarget] = useState<VersionHistoryEntry | null>(null);
  const [restoreConfirmTarget, setRestoreConfirmTarget] = useState<VersionHistoryEntry | null>(null);
  const [isRestoring, setIsRestoring] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(20);

  const reload = () => {
    setEntries(uid ? listFilteredVersionHistory(uid, { moduleFilter, searchQuery }) : []);
  };

  useEffect(() => {
    setVisibleLimit(20);
    reload();
  }, [uid, moduleFilter, searchQuery]);

  useEffect(() => {
    const unsub = syncEngine.onDataUpdate(() => reload());
    return () => unsub();
  }, [uid]);

  const moduleOptions = useMemo(() => {
    const all = uid ? listFilteredVersionHistory(uid) : [];
    return Array.from(new Set(all.map((v) => v.moduleName))).sort();
  }, [uid, entries.length]);

  const p = (en: string, hi: string, bho: string, mai: string, ne: string) =>
    pick5(language, { en, hi, bho, mai, ne }, 'VersionHistoryView');

  const compareDiffs: VersionDiffItem[] = useMemo(() => {
    if (!compareTarget) return [];
    const currentSnap = compareTarget.updatedValues ?? compareTarget.snapshot;
    return computeVersionDiff(compareTarget.previousValues, currentSnap);
  }, [compareTarget]);

  const handleConfirmRestore = async () => {
    if (!uid || !restoreConfirmTarget || isRestoring) return;
    playTapSound();
    setIsRestoring(true);
    setErrorBanner(null);
    try {
      const res = await restoreVersionFromHistory(uid, restoreConfirmTarget.versionId);
      setRestoreConfirmTarget(null);
      if (!res.ok) {
        setErrorBanner(res.reason || 'Could not restore this version.');
        showToast(res.reason || 'Restore blocked.');
        reload();
        return;
      }
      playSuccessSound();
      reload();
      showToast(
        p(
          `Restored to new version v${res.restoredVersion}. Original history preserved.`,
          `नए संस्करण v${res.restoredVersion} के रूप में वापस लाया गया। पुराना इतिहास सुरक्षित है।`,
          `नया वर्जन v${res.restoredVersion} के रूप में वापस आ गइल। पुरान इतिहास सुरक्षित बा।`,
          `नव संस्करण v${res.restoredVersion} कें रूप मे वापस आबि गेल। पुरान इतिहास सुरक्षित अछि।`,
          `नयाँ संस्करण v${res.restoredVersion} को रूपमा पुनर्स्थापित गरियो। पुरानो इतिहास सुरक्षित छ।`
        )
      );
    } finally {
      setIsRestoring(false);
    }
  };

  return (
    <div className="space-y-4 pb-6 select-none" data-testid="version-history-view">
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
              <History className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF] shrink-0" />
              <span>{p('Version History', 'संस्करण इतिहास', 'बदलाव इतिहास', 'संस्करण इतिहास', 'संस्करण इतिहास')}</span>
            </h2>
            <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] truncate">
              {p(
                'Inspect previous edits, compare values, and restore safely',
                'पिछले बदलाव देखें, तुलना करें और सुरक्षित वापस लाएँ',
                'पिछला बदलाव देखीं, तुलना करीं आ सुरक्षित वापस लाईं',
                'पिछला परिवर्तन देखू, तुलना करू आ सुरक्षित वापस आनू',
                'अघिल्ला परिवर्तन हेर्नुहोस्, तुलना गर्नुहोस् र सुरक्षित पुनर्स्थापना गर्नुहोस्'
              )}
            </p>
          </div>
        </div>
        <span className="text-xs font-extrabold tabular-nums px-2.5 py-1 rounded-xl neu-inset-sm text-[#2455C5] dark:text-[#7BA5FF] shrink-0">
          {localizeNumberString(entries.length, language)}
        </span>
      </div>

      {!uid && (
        <div className="neu-card rounded-2xl p-4 text-xs font-semibold text-[#68758A] dark:text-[#94A3B8]">
          {p(
            'Sign in with your Google Account to view and restore Version History across devices.',
            'संस्करण इतिहास देखने और वापस लाने के लिए अपने Google Account से लॉगिन करें।',
            'बदलाव इतिहास देखे आ वापस लावे खातिर अपना Google Account से लॉगिन करीं।',
            'संस्करण इतिहास देखबाक आ वापस आनबाक लेल अपन Google Account सँ लॉगिन करू।',
            'संस्करण इतिहास हेर्न र पुनर्स्थापना गर्न आफ्नो Google Account बाट लगइन गर्नुहोस्।'
          )}
        </div>
      )}

      {errorBanner && (
        <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 flex items-start gap-2.5 text-xs font-bold text-rose-700 dark:text-rose-300">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorBanner}</span>
        </div>
      )}

      {uid && (
        <>
          <div className="neu-card rounded-2xl p-3 flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#68758A] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={p(
                  'Search by record name, ID, or module...',
                  'रिकॉर्ड नाम, ID या मॉड्यूल खोजें...',
                  'रिकॉर्ड नाम या ID खोजीं...',
                  'रिकॉर्ड नाम वा ID खोजू...',
                  'रेकर्ड नाम, ID वा मोड्युल खोज्नुहोस्...'
                )}
                className="w-full min-h-[40px] pl-9 pr-3 py-1.5 rounded-xl neu-inset-sm text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] bg-transparent outline-none"
              />
            </div>

            <select
              value={moduleFilter}
              onChange={(e) => setModuleFilter(e.target.value)}
              className="min-h-[40px] px-3 py-1.5 rounded-xl neu-inset-sm text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] bg-transparent outline-none"
            >
              <option value="all">{p('All Modules', 'सभी मॉड्यूल', 'सभे मॉड्यूल', 'सभ मॉड्यूल', 'सबै मोड्युल')}</option>
              {moduleOptions.map((mod) => (
                <option key={mod} value={mod}>
                  {mod}
                </option>
              ))}
            </select>
          </div>

          {entries.length === 0 ? (
            <div className="neu-card rounded-2xl p-8 text-center space-y-2">
              <History className="w-8 h-8 mx-auto text-[#68758A] dark:text-[#94A3B8]" />
              <p className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                {p('No Version History Yet', 'अभी कोई संस्करण इतिहास नहीं है', 'अभी कौनो बदलाव इतिहास नइखे', 'अखन धरि कोनो संस्करण इतिहास नहि अछि', 'अहिलेसम्म कुनै संस्करण इतिहास छैन')}
              </p>
              <p className="text-xs text-[#68758A] dark:text-[#94A3B8]">
                {p(
                  'Whenever you create or edit saved records, previous versions are automatically stored here.',
                  'जब भी आप कोई रिकॉर्ड बनाते या बदलते हैं, उसका पिछला संस्करण यहाँ सुरक्षित रहता है।',
                  'जब भी रउआ कौनो रिकॉर्ड बदलीं त ओकर पुरान कॉपी इहाँ सुरक्षित रही।',
                  'जखन सेहो अहाँ कोनो रिकॉर्ड बदलब, ओकर पुरान कॉपी एहि ठाम सुरक्षित रहत।',
                  'तपाईंले रेकर्ड सिर्जना वा सम्पादन गर्दा अघिल्ला संस्करणहरू यहाँ स्वतः सुरक्षित हुन्छन्।'
                )}
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {entries.slice(0, visibleLimit).map((entry) => {
                const recordName =
                  entry.recordName ||
                  extractRecordDisplayName(entry.moduleName, entry.recordId, entry.snapshot);
                return (
                  <div
                    key={entry.versionId}
                    data-testid={`version-card-${entry.versionId}`}
                    className="neu-card rounded-2xl p-3.5 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate">
                          {recordName}
                        </p>
                        <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] truncate">
                          {entry.moduleName} • {formatVersionDate(entry.createdAt, language)}
                        </p>
                      </div>
                      <span className="px-2 py-0.5 rounded-lg neu-inset-sm text-[11px] font-extrabold text-[#2455C5] dark:text-[#7BA5FF] shrink-0 tabular-nums">
                        v{localizeNumberString(entry.version, language)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="px-2 py-0.5 rounded-lg bg-slate-200/70 dark:bg-slate-800 text-[#18243A] dark:text-[#CBD5E1] font-bold">
                        {entry.operationType === 'CREATE'
                          ? p('Created', 'बनाया गया', 'बनावल गइल', 'बनाओल गेल', 'सिर्जना')
                          : entry.operationType === 'VERSION_RESTORE'
                          ? p('Restored Version', 'वापस लाया गया', 'वापस लावल गइल', 'वापस आनल गेल', 'पुनर्स्थापित संस्करण')
                          : p('Edited', 'बदला गया', 'बदलल गइल', 'बदलल गेल', 'सम्पादित')}
                      </span>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            playTapSound();
                            setCompareTarget(entry);
                          }}
                          className="min-h-[34px] px-3 py-1 rounded-xl neu-btn text-[11px] font-bold text-[#18243A] dark:text-[#EFF4FB] flex items-center gap-1 cursor-pointer"
                        >
                          <GitCompare className="w-3.5 h-3.5 text-[#2455C5] dark:text-[#7BA5FF]" />
                          <span>{p('Compare Versions', 'तुलना करें', 'तुलना करीं', 'तुलना करू', 'तुलना गर्नुहोस्')}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            playTapSound();
                            setRestoreConfirmTarget(entry);
                          }}
                          className="min-h-[34px] px-3 py-1 rounded-xl neu-btn-blue text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>{p('Restore This Version', 'यह संस्करण वापस लाएँ', 'ई वर्जन वापस लाईं', 'ई संस्करण वापस आनू', 'यो संस्करण पुनर्स्थापना')}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
              {entries.length > visibleLimit && (
                <button
                  type="button"
                  onClick={() => {
                    playTapSound();
                    setVisibleLimit((prev) => prev + 20);
                  }}
                  className="w-full min-h-[42px] py-2.5 px-4 rounded-xl neu-btn text-xs font-extrabold text-[#2455C5] dark:text-[#7BA5FF] cursor-pointer"
                >
                  {p(
                    `Show More (${entries.length - visibleLimit} remaining)`,
                    `और दिखाएँ (${entries.length - visibleLimit} शेष)`,
                    `अउर देखीं (${entries.length - visibleLimit} बाकी)`,
                    `आओर देखू (${entries.length - visibleLimit} शेष)`,
                    `थप हेर्नुहोस् (${localizeNumberString(entries.length - visibleLimit, language)} बाँकी)`
                  )}
                </button>
              )}
            </div>
          )}
        </>
      )}

      {/* Compare Versions Diff Modal */}
      {compareTarget && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="version-compare-modal"
          className="fixed inset-0 z-[70] bg-[#18243A]/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setCompareTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-[#EAF0F8] dark:bg-[#151E2E] rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl max-h-[88dvh] flex flex-col gap-3 overflow-hidden"
          >
            <div className="flex items-start justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <h3 className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate">
                  {p('Compare Versions', 'संस्करण तुलना', 'वर्जन तुलना', 'संस्करण तुलना', 'संस्करण तुलना')} • v{compareTarget.version}
                </h3>
                <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] truncate">
                  {compareTarget.recordName || compareTarget.recordId} ({compareTarget.moduleName})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCompareTarget(null)}
                aria-label="Close comparison"
                className="w-8 h-8 rounded-xl neu-btn flex items-center justify-center text-[#68758A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-1">
              {compareDiffs.length === 0 ? (
                <div className="p-4 rounded-2xl neu-inset text-xs font-semibold text-[#68758A] dark:text-[#94A3B8] flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>
                    {p(
                      'Initial version snapshot (no previous edit recorded yet).',
                      'यह पहला संस्करण है (कोई पिछला बदलाव उपलब्ध नहीं है)।',
                      'ई पहिला वर्जन ह (कौनो पिछला बदलाव नइखे)।',
                      'ई पहिल संस्करण अछि।',
                      'यो प्रारम्भिक संस्करण हो।'
                    )}
                  </span>
                </div>
              ) : (
                compareDiffs.map((diff) => (
                  <div key={diff.field} className="p-3 rounded-2xl neu-card space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                        {diff.label}
                      </span>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-slate-200/70 dark:bg-slate-800 text-[#68758A] dark:text-[#94A3B8]">
                        {diff.changeType}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                      <div className="p-2 rounded-xl bg-rose-50/90 dark:bg-rose-950/35 border border-rose-200/80 dark:border-rose-900/50 break-words">
                        <span className="text-[10px] font-bold text-rose-700 dark:text-rose-300 block">
                          {p('Previous Value', 'पिछला मान', 'पुरान मान', 'पुरान मान', 'अघिल्लो मान')}
                        </span>
                        <span className="font-semibold text-[#18243A] dark:text-[#EFF4FB]">
                          {formatFieldVal(diff.previousValue)}
                        </span>
                      </div>
                      <div className="p-2 rounded-xl bg-emerald-50/90 dark:bg-emerald-950/35 border border-emerald-200/80 dark:border-emerald-900/50 break-words">
                        <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 block">
                          {p('Current Value', 'नया मान', 'नया मान', 'नव मान', 'हालको मान')}
                        </span>
                        <span className="font-semibold text-[#18243A] dark:text-[#EFF4FB]">
                          {formatFieldVal(diff.currentValue)}
                        </span>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setCompareTarget(null)}
                className="min-h-[40px] rounded-xl neu-btn text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] cursor-pointer"
              >
                {p('Close', 'बंद करें', 'बंद करीं', 'बंद करू', 'बन्द गर्नुहोस्')}
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = compareTarget;
                  setCompareTarget(null);
                  setRestoreConfirmTarget(target);
                }}
                className="min-h-[40px] rounded-xl neu-btn-blue text-white text-xs font-extrabold cursor-pointer"
              >
                {p('Restore This Version', 'यह संस्करण वापस लाएँ', 'ई वर्जन वापस लाईं', 'ई संस्करण वापस आनू', 'यो संस्करण पुनर्स्थापना')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Restore Confirmation Modal */}
      {restoreConfirmTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[72] bg-[#18243A]/60 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-sm neu-card rounded-3xl p-5 bg-[#EAF0F8] dark:bg-[#151E2E] space-y-3.5">
            <h3 className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
              {p('Restore This Version?', 'यह संस्करण वापस लाएँ?', 'ई वर्जन वापस लाईं?', 'ई संस्करण वापस आनू?', 'यो संस्करण पुनर्स्थापित गर्ने?')}
            </h3>
            <p className="text-xs text-[#68758A] dark:text-[#94A3B8] leading-relaxed">
              {p(
                `Restoring "${restoreConfirmTarget.recordName || restoreConfirmTarget.recordId}" (v${restoreConfirmTarget.version}) preserves the original record ID and creates a new version without erasing history.`,
                `"${restoreConfirmTarget.recordName || restoreConfirmTarget.recordId}" (v${restoreConfirmTarget.version}) को वापस लाने पर मूल ID सुरक्षित रहेगी और पुराना इतिहास बना रहेगा।`,
                `"${restoreConfirmTarget.recordName || restoreConfirmTarget.recordId}" (v${restoreConfirmTarget.version}) वापस लावे पर मूल ID आ इतिहास सुरक्षित रही।`,
                `"${restoreConfirmTarget.recordName || restoreConfirmTarget.recordId}" (v${restoreConfirmTarget.version}) वापस अनबा पर मूल ID आ इतिहास सुरक्षित रहत।`,
                `"${restoreConfirmTarget.recordName || restoreConfirmTarget.recordId}" (v${restoreConfirmTarget.version}) पुनर्स्थापित गर्दा मूल ID र इतिहास सुरक्षित रहनेछ।`
              )}
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={isRestoring}
                onClick={() => setRestoreConfirmTarget(null)}
                className="min-h-[40px] rounded-xl neu-btn text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] cursor-pointer"
              >
                {p('Cancel', 'रद्द करें', 'रद्द करीं', 'रद्द करू', 'रद्द गर्नुहोस्')}
              </button>
              <button
                type="button"
                data-testid="confirm-version-restore-btn"
                disabled={isRestoring}
                onClick={() => void handleConfirmRestore()}
                className="min-h-[40px] rounded-xl neu-btn-blue text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
              >
                {isRestoring
                  ? p('Restoring...', 'वापस ला रहे हैं...', 'वापस आवत बा...', 'वापस आबि रहल...', 'पुनर्स्थापना हुँदै...')
                  : p('Confirm Restore', 'पुष्टि करें', 'पक्का करीं', 'निश्चित करू', 'पुनर्स्थापना निश्चित गर्नुहोस्')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
