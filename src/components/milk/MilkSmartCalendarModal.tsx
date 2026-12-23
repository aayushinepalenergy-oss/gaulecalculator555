/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo, useEffect } from 'react';
import {
  X,
  Check,
  CheckSquare,
  CalendarDays,
  Plus,
  AlertCircle,
  DollarSign,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import {
  MilkCustomer,
  DailyMilkRecord,
  MilkPayment,
  NoMilkDayRecord,
} from '../../types/milkManagement';
import { calculateCustomerBillingCycles, getTodayISOLocal } from '../../utils/milkManagementStorage';
import {
  NEPALI_MONTHS,
  WEEKDAYS,
  getBSDaysInMonth,
  getBSMonthFirstDayOfWeek,
  bsToAd,
} from '../../utils/nepaliCalendar';
import { playTapSound } from '../../utils/audio';
import { Language } from '../../types';
import { translateUserData, localizeNumberString } from '../../utils/universalTranslator';

interface MilkSmartCalendarModalProps {
  isOpen: boolean;
  onClose: () => void;
  customers: MilkCustomer[];
  targetCustomer: MilkCustomer | null;
  onSelectCustomer: (cust: MilkCustomer | null) => void;
  dailyRecords: DailyMilkRecord[];
  payments: MilkPayment[];
  noMilkDays: NoMilkDayRecord[];
  todayBS: { year: number; month: number; day: number };
  onQuickDailyEntry: (cust: MilkCustomer, dateISO: string) => void;
  onQuickNoMilkDay: (cust: MilkCustomer, dateISO: string) => void;
  onQuickPayment: (cust: MilkCustomer) => void;
  onBatchNoMilkDays?: (
    cust: MilkCustomer,
    dates: Array<{ bsDate: string; isoDate: string }>,
    reason?: string
  ) => void;
  onBatchDailyEntries?: (
    cust: MilkCustomer,
    dates: Array<{ bsDate: string; isoDate: string }>
  ) => void;
  language?: Language;
}

export const MilkSmartCalendarModal: React.FC<MilkSmartCalendarModalProps> = ({
  isOpen,
  onClose,
  customers,
  targetCustomer,
  onSelectCustomer,
  dailyRecords,
  payments,
  noMilkDays,
  todayBS,
  onQuickDailyEntry,
  onQuickNoMilkDay,
  onQuickPayment,
  onBatchNoMilkDays,
  onBatchDailyEntries,
  language = 'ne',
}) => {
  const trData = (s?: string) => translateUserData(s || '', language);
  const trNum = (v: string | number) => localizeNumberString(v, language);
  const rsPrefix = language === 'en' ? 'Rs.' : 'रु';
  const fmtCur = (n: number) => `${rsPrefix} ${trNum((n || 0).toLocaleString())}`;
  const [calYear, setCalYear] = useState<number>(todayBS.year);
  const [calMonth, setCalMonth] = useState<number>(todayBS.month);
  const [selectedDayNum, setSelectedDayNum] = useState<number>(todayBS.day);
  const [isMultiSelect, setIsMultiSelect] = useState(false);
  const [multiDates, setMultiDates] = useState<Map<string, string>>(() => new Map());
  const [multiReason, setMultiReason] = useState('');

  useEffect(() => {
    if (isOpen) {
      setCalYear(todayBS.year);
      setCalMonth(todayBS.month);
      setSelectedDayNum(todayBS.day);
      setIsMultiSelect(false);
      setMultiDates(new Map());
      setMultiReason('');
    }
  }, [isOpen, todayBS.year, todayBS.month, todayBS.day]);

  useEffect(() => {
    setIsMultiSelect(false);
    setMultiDates(new Map());
    setMultiReason('');
  }, [targetCustomer?.id]);

  const toggleMultiDate = (bsStr: string, dayNum: number) => {
    let isoStr = todayIso;
    try {
      isoStr = bsToAd(calYear, calMonth, dayNum).toISOString().split('T')[0];
    } catch {}
    setMultiDates((prev) => {
      const next = new Map(prev);
      if (next.has(bsStr)) next.delete(bsStr);
      else next.set(bsStr, isoStr);
      return next;
    });
  };

  const labelMultiToggle =
    language === 'en' ? 'Select Multiple' : language === 'hi' ? 'एक साथ चुनें' : 'एकैसाथ छान्नुहोस्';
  const labelMultiCancel =
    language === 'en' ? 'Cancel' : language === 'hi' ? 'रद्द करें' : 'रद्द गर्नुहोस्';
  const labelMultiClear =
    language === 'en' ? 'Clear' : language === 'hi' ? 'साफ करें' : 'साफ गर्नुहोस्';
  const labelMultiHint =
    language === 'en'
      ? 'Tap dates to tick them, then press Done'
      : language === 'hi'
      ? 'तारीख पर टैप करके टिक लगाएँ, फिर Done दबाएँ'
      : 'मितिमा ट्याप गरी टिक लगाउनुहोस्, अनि Done थिच्नुहोस्';
  const labelReasonPh =
    language === 'en'
      ? 'Reason (optional): Holiday / No milk'
      : language === 'hi'
      ? 'कारण (वैकल्पिक): जैसे छुट्टी / दूध नहीं गया'
      : 'कारण (वैकल्पिक): जस्तै छुट्टी / दूध गएन';
  const labelNoMilkDone =
    language === 'en' ? 'Done · No Milk' : language === 'hi' ? 'Done · दूध नहीं गया' : 'Done · दूध गएन';
  const labelMilkFill =
    language === 'en' ? 'Fill Milk' : language === 'hi' ? 'दूध भरें' : 'दूध भर्नुहोस्';

  const todayIso = useMemo(() => getTodayISOLocal(), [isOpen]);

  const activeCust = targetCustomer;
  const custCycles = useMemo(
    () => (activeCust ? calculateCustomerBillingCycles(activeCust) : []),
    [activeCust, dailyRecords, payments]
  );

  const allCustomersDueByBsMap = useMemo(() => {
    const map = new Map<string, MilkCustomer[]>();
    if (activeCust) return map;
    customers
      .filter((c) => c.status !== 'inactive')
      .forEach((c) => {
        const cycles = calculateCustomerBillingCycles(c);
        cycles.forEach((cyc) => {
          const list = map.get(cyc.dueDateBS) || [];
          if (!list.some((existing) => existing.id === c.id)) {
            list.push(c);
          }
          map.set(cyc.dueDateBS, list);
        });
      });
    return map;
  }, [activeCust, customers, dailyRecords, payments]);

  const custDailyMap = useMemo(() => {
    const map = new Map<string, DailyMilkRecord>();
    if (!activeCust) return map;
    dailyRecords
      .filter((r) => r.customerId === activeCust.id)
      .forEach((r) => map.set(r.bsDate, r));
    return map;
  }, [activeCust, dailyRecords]);

  const custNoMilkMap = useMemo(() => {
    const map = new Map<string, NoMilkDayRecord>();
    if (!activeCust) return map;
    noMilkDays
      .filter((n) => n.customerId === activeCust.id)
      .forEach((n) => map.set(n.bsDate, n));
    return map;
  }, [activeCust, noMilkDays]);

  const custPaymentMap = useMemo(() => {
    const map = new Map<string, MilkPayment[]>();
    if (!activeCust) return map;
    payments
      .filter((p) => p.customerId === activeCust.id)
      .forEach((p) => {
        const list = map.get(p.bsDate) || [];
        list.push(p);
        map.set(p.bsDate, list);
      });
    return map;
  }, [activeCust, payments]);

  if (!isOpen) return null;

  const daysInMonth = getBSDaysInMonth(calYear, calMonth);
  const firstDow = getBSMonthFirstDayOfWeek(calYear, calMonth);

  const selectedBsStr = `${calYear}-${String(calMonth).padStart(2, '0')}-${String(
    Math.min(selectedDayNum, daysInMonth)
  ).padStart(2, '0')}`;

  let selectedIso = todayIso;
  try {
    selectedIso = bsToAd(calYear, calMonth, Math.min(selectedDayNum, daysInMonth))
      .toISOString()
      .split('T')[0];
  } catch {}

  const selectedDayRecord = custDailyMap.get(selectedBsStr);
  const selectedDayNoMilk = custNoMilkMap.get(selectedBsStr);
  const selectedDayPayments = custPaymentMap.get(selectedBsStr) || [];
  const selectedDayDueCycle = custCycles.find((c) => c.dueDateBS === selectedBsStr);
  const isSelectedStartDay = activeCust?.startBsDate === selectedBsStr;

  const getDueColorStyle = (dueDateISO: string, remainingBalance: number) => {
    if (remainingBalance <= 0) {
      return {
        cellClass: 'bg-emerald-500 border-emerald-600 text-white shadow-xs',
        label: 'Paid ✓',
      };
    }
    const dueTime = new Date(dueDateISO + 'T00:00:00Z').getTime();
    const todayTime = new Date(todayIso + 'T00:00:00Z').getTime();
    const diffDays = Math.round((dueTime - todayTime) / (1000 * 60 * 60 * 24));

    if (diffDays < 0) {
      return {
        cellClass: 'bg-rose-900 border-rose-950 text-white shadow-xs',
        label: `${Math.abs(diffDays)}d Overdue`,
      };
    }
    if (diffDays === 0) {
      return {
        cellClass: 'bg-red-600 border-red-800 text-white ring-2 ring-red-400 shadow-sm',
        label: 'Due Today ✓',
      };
    }
    if (diffDays === 1) {
      return {
        cellClass: 'bg-red-500 border-red-600 text-white shadow-xs',
        label: '1d Left',
      };
    }
    if (diffDays === 2) {
      return {
        cellClass: 'bg-orange-400 border-orange-500 text-white shadow-xs',
        label: '2d Left',
      };
    }
    if (diffDays === 3) {
      return {
        cellClass: 'bg-yellow-200 border-yellow-400 text-yellow-900 shadow-xs',
        label: '3d Left',
      };
    }
    return {
      cellClass: 'bg-amber-50 border-amber-300 text-amber-900',
      label: 'Due ✓',
    };
  };

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[55] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-3 animate-in fade-in duration-150"
    >
      <div className="bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] w-full max-w-xl max-h-[95vh] rounded-t-2xl sm:rounded-2xl shadow-xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="p-4 border-b border-[#0E2654] dark:border-[#1E325C] bg-[#12316B] dark:bg-[#0F1B33] text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <CalendarDays className="w-5 h-5 text-[#93C5FD] shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-bold truncate">
                स्मार्ट नेपाली BS क्यालेन्डर (Smart BS Calendar)
              </h3>
              <p className="text-[11px] text-[#CBD8F5] truncate tabular-nums">
                {activeCust
                  ? `${trData(activeCust.name)} · सुरु: ${trNum(activeCust.startBsDate)}`
                  : 'सबै ग्राहकहरूको भुक्तानी Due मिति'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-lg bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3.5 sm:p-4 overflow-y-auto space-y-3 tabular-nums">
          {/* Customer Switcher */}
          <div className="flex items-center gap-2 bg-[#F7F9FC] dark:bg-[#17243D] p-2 rounded-xl border border-[#E4EAF2] dark:border-[#22314F]">
            <span className="text-[11px] font-bold text-[#667085] dark:text-[#94A3B8] pl-1 whitespace-nowrap">
              ग्राहक:
            </span>
            <select
              value={activeCust?.id || 'all'}
              onChange={(e) => {
                playTapSound();
                const val = e.target.value;
                onSelectCustomer(val === 'all' ? null : customers.find((c) => c.id === val) || null);
              }}
              className="flex-1 min-w-0 bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-lg px-2 py-2 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none cursor-pointer truncate"
            >
              <option value="all">सबै ग्राहक (All Customers Due View)</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {trData(c.name)} (सुरु: {trNum(c.startBsDate)})
                </option>
              ))}
            </select>
            {activeCust && (onBatchNoMilkDays || onBatchDailyEntries) && (
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  if (isMultiSelect) {
                    setIsMultiSelect(false);
                    setMultiDates(new Map());
                    setMultiReason('');
                  } else {
                    setIsMultiSelect(true);
                  }
                }}
                className={`shrink-0 inline-flex items-center gap-1 px-2 py-2 rounded-lg text-[10.5px] font-bold whitespace-nowrap border transition cursor-pointer ${
                  isMultiSelect
                    ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                    : 'bg-[#155EEF] hover:bg-[#1249C4] border-[#155EEF] text-white'
                }`}
                title={labelMultiToggle}
              >
                {isMultiSelect ? (
                  <>
                    <X className="w-3.5 h-3.5 shrink-0" />
                    <span>{labelMultiCancel}</span>
                  </>
                ) : (
                  <>
                    <CheckSquare className="w-3.5 h-3.5 shrink-0" />
                    <span>{labelMultiToggle}</span>
                  </>
                )}
              </button>
            )}
          </div>

          {isMultiSelect && activeCust && (
            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#EFF4FF] dark:bg-[#162B52] border border-[#C7D7FE] dark:border-[#23417A] text-[11px] font-semibold text-[#12316B] dark:text-[#DBEAFE]">
              <span className="truncate">{labelMultiHint}</span>
              <span className="shrink-0 px-2 py-0.5 rounded bg-[#155EEF] text-white text-[10px] font-bold tabular-nums">
                {trNum(multiDates.size)}
              </span>
            </div>
          )}

          {/* Month/Year Navigation */}
          <div className="flex items-center justify-between bg-[#EFF4FF] dark:bg-[#162B52] px-3 py-2 rounded-xl border border-[#C7D7FE] dark:border-[#23417A]">
            <button
              type="button"
              onClick={() => {
                playTapSound();
                if (calMonth === 1) {
                  setCalYear((y) => y - 1);
                  setCalMonth(12);
                } else {
                  setCalMonth((m) => m - 1);
                }
              }}
              className="w-9 h-9 rounded-lg bg-white dark:bg-[#111B2E] border border-[#C7D7FE] dark:border-[#23417A] text-[#155EEF] dark:text-[#93C5FD] flex items-center justify-center hover:bg-[#EFF4FF] dark:hover:bg-[#17243D] active:scale-95 transition cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-2">
              <div className="text-center">
                <div className="text-sm font-bold text-[#12316B] dark:text-[#EFF4FB]">
                  {language === 'en' ? NEPALI_MONTHS[calMonth - 1]?.nameEn : NEPALI_MONTHS[calMonth - 1]?.nameNe}{' '}
                  {trNum(calYear)}
                </div>
                <div className="text-[10px] font-semibold text-[#667085] dark:text-[#CBD8F5]">
                  {NEPALI_MONTHS[calMonth - 1]?.nameEn} {calYear} BS
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  setCalYear(todayBS.year);
                  setCalMonth(todayBS.month);
                  setSelectedDayNum(todayBS.day);
                }}
                className="text-[11px] font-bold bg-white dark:bg-[#111B2E] border border-[#C7D7FE] dark:border-[#23417A] text-[#155EEF] dark:text-[#93C5FD] hover:bg-[#EFF4FF] dark:hover:bg-[#17243D] px-2.5 py-1 rounded-lg cursor-pointer"
              >
                आज
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                playTapSound();
                if (calMonth === 12) {
                  setCalYear((y) => y + 1);
                  setCalMonth(1);
                } else {
                  setCalMonth((m) => m + 1);
                }
              }}
              className="w-9 h-9 rounded-lg bg-white dark:bg-[#111B2E] border border-[#C7D7FE] dark:border-[#23417A] text-[#155EEF] dark:text-[#93C5FD] flex items-center justify-center hover:bg-[#EFF4FF] dark:hover:bg-[#17243D] active:scale-95 transition cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {/* Calendar Grid */}
          <div className="grid grid-cols-7 gap-1 text-center">
            {WEEKDAYS.map((w) => (
              <div
                key={w.shortEn}
                className={`text-[10px] font-bold py-1 ${
                  w.isHoliday ? 'text-rose-600 dark:text-rose-400' : 'text-[#667085] dark:text-[#94A3B8]'
                }`}
              >
                {language === 'en' ? w.shortEn : w.shortNe}
              </div>
            ))}

            {Array.from({ length: firstDow }).map((_, i) => (
              <div key={`blank_${i}`} className="h-12 rounded-lg bg-[#EEF2F7]/60 dark:bg-[#17243D]/40" />
            ))}

            {Array.from({ length: daysInMonth }).map((_, i) => {
              const dayNum = i + 1;
              const bsStr = `${calYear}-${String(calMonth).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
              const isToday =
                todayBS.year === calYear && todayBS.month === calMonth && todayBS.day === dayNum;
              const isSelected = selectedDayNum === dayNum;

              if (!activeCust) {
                const dueCustomers = allCustomersDueByBsMap.get(bsStr) || [];
                return (
                  <button
                    key={`g_${dayNum}`}
                    type="button"
                    onClick={() => {
                      playTapSound();
                      setSelectedDayNum(dayNum);
                    }}
                    className={`h-12 rounded-lg p-1 border flex flex-col justify-between text-left transition cursor-pointer ${
                      isSelected
                        ? 'ring-2 ring-[#155EEF] dark:ring-[#3B82F6] border-[#155EEF] dark:border-[#3B82F6] bg-[#EFF4FF] dark:bg-[#162B52]'
                        : isToday
                        ? 'bg-[#EFF4FF] dark:bg-[#162B52] border-[#155EEF] dark:border-[#3B82F6] font-bold'
                        : dueCustomers.length > 0
                        ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800'
                        : 'bg-white dark:bg-[#17243D] border-[#E4EAF2] dark:border-[#22314F]'
                    }`}
                  >
                    <span
                      className={`text-[11px] font-bold ${
                        isToday
                          ? 'text-[#155EEF] dark:text-[#93C5FD]'
                          : 'text-[#172B4D] dark:text-[#EFF4FB]'
                      }`}
                    >
                      {trNum(dayNum)}
                    </span>
                    {dueCustomers.length > 0 && (
                      <span className="text-[8px] font-bold text-amber-900 dark:text-amber-200 bg-amber-200 dark:bg-amber-900/60 px-1 rounded truncate w-full text-center">
                        {trNum(dueCustomers.length)} Due
                      </span>
                    )}
                  </button>
                );
              }

              // Per-Customer Smart BS Calendar View
              const daily = custDailyMap.get(bsStr);
              const noMilk = custNoMilkMap.get(bsStr) || daily?.isNoMilk;
              const dayPays = custPaymentMap.get(bsStr) || [];
              const dueCycle = custCycles.find((c) => c.dueDateBS === bsStr);
              const isStartDate = activeCust.startBsDate === bsStr;

              let cellClass =
                'bg-white dark:bg-[#17243D] border-[#E4EAF2] dark:border-[#22314F] text-[#172B4D] dark:text-[#EFF4FB] hover:bg-[#EFF4FF] dark:hover:bg-[#1E3156]';
              if (dueCycle) {
                cellClass = getDueColorStyle(dueCycle.dueDateISO, dueCycle.remainingBalance).cellClass;
              } else if (dayPays.length > 0) {
                cellClass = 'bg-emerald-600 border-emerald-700 text-white';
              } else if (noMilk) {
                cellClass = 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200';
              } else if (isStartDate) {
                cellClass = 'bg-[#12316B] border-[#0E2654] text-white';
              } else if (daily && daily.totalMilk > 0) {
                cellClass = 'bg-[#EFF4FF] dark:bg-[#162B52] border-[#C7D7FE] dark:border-[#23417A] text-[#155EEF] dark:text-[#93C5FD]';
              }

              const isTicked = isMultiSelect && multiDates.has(bsStr);

              return (
                <button
                  key={`c_${dayNum}`}
                  type="button"
                  onClick={() => {
                    playTapSound();
                    if (isMultiSelect) {
                      toggleMultiDate(bsStr, dayNum);
                    } else {
                      setSelectedDayNum(dayNum);
                    }
                  }}
                  aria-pressed={isMultiSelect ? isTicked : undefined}
                  className={`h-12 rounded-lg p-1 border flex flex-col justify-between text-left transition cursor-pointer relative ${
                    isTicked
                      ? 'bg-[#155EEF] border-[#12316B] text-white ring-2 ring-[#60A5FA] shadow-sm'
                      : cellClass
                  } ${
                    !isMultiSelect && isSelected
                      ? 'ring-2 ring-[#155EEF] dark:ring-[#60A5FA] ring-offset-1 dark:ring-offset-[#111B2E]'
                      : ''
                  } ${
                    !isTicked && isToday && !dueCycle && dayPays.length === 0
                      ? 'border-[#155EEF] dark:border-[#3B82F6] border-2'
                      : ''
                  }`}
                >
                  <div className="flex items-center justify-between w-full">
                    <span className="text-[11px] font-bold leading-none">{trNum(dayNum)}</span>
                    {isMultiSelect ? (
                      <span
                        className={`w-3.5 h-3.5 rounded flex items-center justify-center border shrink-0 ${
                          isTicked
                            ? 'bg-white border-white text-[#155EEF]'
                            : 'bg-white/70 dark:bg-black/20 border-current/40'
                        }`}
                      >
                        {isTicked && <Check className="w-2.5 h-2.5 stroke-[3.5]" />}
                      </span>
                    ) : (
                      <>
                        {dueCycle && <Check className="w-3 h-3 stroke-[3]" />}
                        {!dueCycle && isStartDate && <span className="text-[8px] font-bold">सुरु</span>}
                        {!dueCycle && !isStartDate && dayPays.length > 0 && (
                          <span className="text-[8px] font-bold">रु</span>
                        )}
                      </>
                    )}
                  </div>

                  <div className="w-full text-center">
                    {noMilk ? (
                      <span className="text-[8px] font-bold block leading-none">{trNum(0)}L</span>
                    ) : daily && daily.totalMilk > 0 ? (
                      <span className="text-[8px] font-bold block leading-none truncate">
                        {trNum(daily.totalMilk)}L
                      </span>
                    ) : dueCycle ? (
                      <span className="text-[7px] font-bold block leading-none truncate">
                        {dueCycle.remainingBalance <= 0 ? 'Paid' : 'DUE'}
                      </span>
                    ) : null}
                  </div>
                </button>
              );
            })}
          </div>

          {/* 6-Color Automatic Warning Legend (hidden during multi-select so Done bar fits on mobile) */}
          {!isMultiSelect && (
            <div className="bg-[#F7F9FC] dark:bg-[#0D1526] rounded-xl p-2.5 border border-[#E4EAF2] dark:border-[#22314F] space-y-1.5">
              <div className="text-[10px] font-bold text-[#667085] dark:text-[#94A3B8] uppercase">
                रङ संकेत (Smart Calendar Color Guide)
              </div>
              <div className="grid grid-cols-3 gap-1.5 text-[10px] font-semibold text-[#172B4D] dark:text-[#EFF4FB]">
                <div className="flex items-center gap-1">
                  <span className="w-3 h-3 rounded bg-yellow-200 border border-yellow-400 shrink-0" />
                  <span>३ दिन बाँकी</span>
                </div>
                <div className="flex items-center gap-1">
                  <span className="w-3 h-3 rounded bg-orange-400 shrink-0" />
                  <span>२ दिन बाँकी</span>
                </div>
                <div className="flex items-center gap-1">
                  <span className="w-3 h-3 rounded bg-red-500 shrink-0" />
                  <span>१ दिन बाँकी</span>
                </div>
                <div className="flex items-center gap-1">
                  <span className="w-3 h-3 rounded bg-red-600 shrink-0" />
                  <span>Due Date</span>
                </div>
                <div className="flex items-center gap-1">
                  <span className="w-3 h-3 rounded bg-rose-900 shrink-0" />
                  <span>Overdue</span>
                </div>
                <div className="flex items-center gap-1">
                  <span className="w-3 h-3 rounded bg-emerald-500 shrink-0" />
                  <span>Paid / भुक्तानी</span>
                </div>
              </div>
            </div>
          )}

          {/* Selected Day Details Card or Multi-Select Done Bar */}
          {activeCust && isMultiSelect ? (
            <div className="bg-white dark:bg-[#0D1526] rounded-xl p-3 border border-[#C7D7FE] dark:border-[#23417A] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#12316B] dark:text-[#EFF4FB] tabular-nums">
                  {multiDates.size === 0
                    ? language === 'en'
                      ? '0 dates selected'
                      : language === 'hi'
                      ? '0 दिन चुने गए'
                      : '० दिन छानियो'
                    : language === 'en'
                    ? `${multiDates.size} date${multiDates.size > 1 ? 's' : ''} selected`
                    : language === 'hi'
                    ? `${trNum(multiDates.size)} दिन चुने गए`
                    : `${trNum(multiDates.size)} दिन छानियो`}
                </span>
                {multiDates.size > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      playTapSound();
                      setMultiDates(new Map());
                    }}
                    className="text-[10px] font-bold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                  >
                    {labelMultiClear}
                  </button>
                )}
              </div>

              <input
                type="text"
                value={multiReason}
                onChange={(e) => setMultiReason(e.target.value)}
                placeholder={labelReasonPh}
                className="w-full px-3 py-2 rounded-lg bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] text-xs font-semibold text-[#172B4D] dark:text-[#EFF4FB] outline-none"
              />

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={multiDates.size === 0 || !onBatchNoMilkDays}
                  onClick={() => {
                    if (multiDates.size === 0 || !onBatchNoMilkDays) return;
                    const list = Array.from(multiDates.entries()).map(([bsDate, isoDate]) => ({
                      bsDate,
                      isoDate,
                    }));
                    onBatchNoMilkDays(activeCust, list, multiReason);
                    setIsMultiSelect(false);
                    setMultiDates(new Map());
                    setMultiReason('');
                  }}
                  className="min-h-[42px] px-2.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-600 disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-400 text-white text-[11px] font-bold flex items-center justify-center gap-1 transition cursor-pointer disabled:cursor-not-allowed"
                >
                  <Check className="w-3.5 h-3.5 shrink-0 stroke-[3]" />
                  <span className="truncate">
                    {labelNoMilkDone} ({trNum(multiDates.size)})
                  </span>
                </button>
                <button
                  type="button"
                  disabled={multiDates.size === 0 || !onBatchDailyEntries}
                  onClick={() => {
                    if (multiDates.size === 0 || !onBatchDailyEntries) return;
                    const list = Array.from(multiDates.entries()).map(([bsDate, isoDate]) => ({
                      bsDate,
                      isoDate,
                    }));
                    onBatchDailyEntries(activeCust, list);
                    setIsMultiSelect(false);
                    setMultiDates(new Map());
                    setMultiReason('');
                  }}
                  className="min-h-[42px] px-2.5 py-2 rounded-lg bg-[#155EEF] hover:bg-[#1249C4] disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-400 text-white text-[11px] font-bold flex items-center justify-center gap-1 transition cursor-pointer disabled:cursor-not-allowed"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    {labelMilkFill} ({trNum(multiDates.size)})
                  </span>
                </button>
              </div>
            </div>
          ) : activeCust ? (
            <div className="bg-white dark:bg-[#0D1526] rounded-xl p-3 border border-[#E4EAF2] dark:border-[#22314F] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <span className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                    मिति: {trNum(selectedBsStr)} BS
                  </span>
                  <span className="text-[10px] text-[#667085] dark:text-[#94A3B8] block font-mono">
                    ({trNum(selectedIso)} AD)
                  </span>
                </div>
                {isSelectedStartDay && (
                  <span className="text-[10px] bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] px-2 py-0.5 rounded font-bold">
                    सुरु मिति (Start Date)
                  </span>
                )}
              </div>

              {selectedDayDueCycle && (
                <div
                  className={`p-2 rounded-lg text-xs font-bold flex items-center justify-between ${
                    selectedDayDueCycle.remainingBalance <= 0
                      ? 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/50'
                      : 'bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-300 border border-rose-200 dark:border-rose-800/50'
                  }`}
                >
                  <span>बिल Due मिति ({trData(selectedDayDueCycle.cycleName)})</span>
                  <span className="font-bold">
                    {selectedDayDueCycle.remainingBalance <= 0
                      ? 'चुक्ता (Paid)'
                      : `बाँकी: ${fmtCur(selectedDayDueCycle.remainingBalance)}`}
                  </span>
                </div>
              )}

              {selectedDayNoMilk && (
                <div className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50 text-rose-800 dark:text-rose-300 text-xs font-bold">
                  दूध गएन (No Milk Day): {selectedDayNoMilk.reason ? trData(selectedDayNoMilk.reason) : 'छुट्टी'}
                </div>
              )}

              {selectedDayRecord && !selectedDayRecord.isNoMilk && (
                <div className="p-2 rounded-lg bg-[#EFF4FF] dark:bg-[#162B52] border border-[#C7D7FE] dark:border-[#23417A] text-[#12316B] dark:text-[#DBEAFE] text-xs font-bold flex items-center justify-between">
                  <span>
                    बिहान: {trNum(selectedDayRecord.morningMilk)}L · बेलुका: {trNum(selectedDayRecord.eveningMilk)}L
                  </span>
                  <span className="font-bold">
                    {trNum(selectedDayRecord.totalMilk)}L = {fmtCur(selectedDayRecord.totalAmount)}
                  </span>
                </div>
              )}

              {selectedDayPayments.map((pay) => (
                <div
                  key={pay.id}
                  className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/50 text-emerald-900 dark:text-emerald-300 text-xs font-bold flex items-center justify-between"
                >
                  <span>भुक्तानी प्राप्त ({pay.paymentMethod.toUpperCase()})</span>
                  <span className="font-bold">{fmtCur(pay.amount)}</span>
                </div>
              ))}

              {/* Quick Actions for Selected Day */}
              <div className="grid grid-cols-3 gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onQuickDailyEntry(activeCust, selectedIso);
                  }}
                  className="min-h-[40px] py-2 px-2 rounded-lg bg-[#155EEF] hover:bg-[#1249C4] dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8] text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>दूध प्रविष्टि</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onQuickNoMilkDay(activeCust, selectedIso);
                  }}
                  className="min-h-[40px] py-2 px-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 hover:bg-amber-100 dark:hover:bg-amber-900/40 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-800/50 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                >
                  <AlertCircle className="w-3.5 h-3.5" />
                  <span>दूध गएन</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onQuickPayment(activeCust);
                  }}
                  className="min-h-[40px] py-2 px-2 rounded-lg bg-[#12316B] hover:bg-[#0E2654] text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                >
                  <DollarSign className="w-3.5 h-3.5" />
                  <span>भुक्तानी</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="bg-[#F7F9FC] dark:bg-[#0D1526] rounded-xl p-3 border border-[#E4EAF2] dark:border-[#22314F] text-xs">
              <div className="font-bold text-[#172B4D] dark:text-[#EFF4FB] mb-1">
                {trNum(selectedBsStr)} BS मा भुक्तानी Due भएका ग्राहकहरू:
              </div>
              {(() => {
                const dueList = allCustomersDueByBsMap.get(selectedBsStr) || [];
                if (dueList.length === 0) {
                  return (
                    <p className="text-[#667085] dark:text-[#94A3B8] text-[11px]">
                      यस मितिमा कुनै ग्राहकको Due मिति छैन।
                    </p>
                  );
                }
                return (
                  <div className="space-y-1">
                    {dueList.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          playTapSound();
                          onSelectCustomer(c);
                        }}
                        className="w-full text-left p-2.5 rounded-lg bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] hover:border-[#155EEF] dark:hover:border-[#3B82F6] flex items-center justify-between cursor-pointer"
                      >
                        <span className="font-bold text-[#172B4D] dark:text-[#EFF4FB]">{trData(c.name)}</span>
                        <span className="text-[11px] font-bold text-[#155EEF] dark:text-[#93C5FD]">
                          क्यालेन्डर हेर्नुहोस् →
                        </span>
                      </button>
                    ))}
                  </div>
                );
              })()}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
