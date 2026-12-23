import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  Minus,
  Plus,
  Check,
  Calendar,
  Share2,
  Copy,
  Receipt as ReceiptIcon,
  Save,
  Trash2,
  Milk,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  Users,
  ArrowRight,
  Calculator,
  BookOpen,
} from 'lucide-react';
import { Language, Currency } from '../../types';
import { translations } from '../../data/translations';
import {
  formatCurrency,
  toDevanagari,
  NEPALI_MONTHS,
  WEEKDAYS,
  bsToAd,
  adToBs,
  formatDateToBS,
  BS_MIN_YEAR,
  BS_MAX_YEAR,
  getTodayBS,
  getBSDaysInMonth,
  getBSMonthFirstDayOfWeek,
} from '../../utils/nepaliCalendar';
import { playSuccessSound, playTapSound } from '../../utils/audio';
import { saveCalculationToHistory, saveMilkDiaryEntry, getStoredMilkDiary, deleteMilkDiaryEntry } from '../../utils/storage';
import { ReceiptModal } from '../ReceiptModal';
import { NepaliBSDatePicker } from '../common/NepaliBSDatePicker';
import { copyTextSafe, shareTextNative } from '../../utils/androidBridge';
import { appendUserIdentityToShareText } from '../../utils/userIdentityHelper';
import { syncEngine } from '../../firebase/syncEngine';
import { loadToolDraft, saveToolDraft } from '../../utils/toolDraftStorage';
export {
  calculatePendingBalance,
  type UnpaidMonthBreakdownItem,
  type PendingBalanceBreakdown,
} from '../../utils/milkManagementStorage';

/**
 * Formats exact day count cleanly without converting into estimated 30-day months
 * (e.g., 37 days -> "३७ दिन" / "37 दिन" / "37 Days").
 */
export function formatDurationMonthDays(
  daysCount: number,
  language: Language
): { text: string; months: number; days: number } {
  const safe = Math.max(0, daysCount);
  const displayNum = safe % 1 === 0 ? Math.round(safe) : +safe.toFixed(1);

  if (language === 'hi') {
    return { text: `${displayNum} दिन`, months: 0, days: displayNum };
  }

  if (language === 'ne') {
    return { text: `${toDevanagari(displayNum)} दिन`, months: 0, days: displayNum };
  }

  return {
    text: `${displayNum} ${displayNum === 1 ? 'Day' : 'Days'}`,
    months: 0,
    days: displayNum,
  };
}

interface DoodhCalculatorProps {
  language: Language;
  currency: Currency;
  onOpenNotebook: () => void;
  showToast: (msg: string) => void;
}

export const DoodhCalculator: React.FC<DoodhCalculatorProps> = ({
  language,
  currency,
  onOpenNotebook,
  showToast,
}) => {
  const t = translations[language];

  // Dynamic Today BS Date
  const todayBs = useMemo(() => getTodayBS(), []);

  interface DoodhDraft {
    subTab: 'calendar' | 'quick' | 'diary';
    dailyQty: number;
    rate: number;
    rateInput: string;
    startDay: number;
    startMonth: number;
    startYear: number;
    endDay: number;
    endMonth: number;
    endYear: number;
    absentDays: number;
    calendarPaidDays: number;
    quickStartBs: { year: number; month: number; day: number };
    quickEndBs: { year: number; month: number; day: number };
    quickPaidAmount: number;
    quickPaidInput: string;
    diaryDate: string;
    morningLtr: string;
    eveningLtr: string;
  }

  const initialDraftRef = useRef<Partial<DoodhDraft> | null>(null);
  if (initialDraftRef.current === null) {
    initialDraftRef.current = loadToolDraft<DoodhDraft>('doodh') || {};
  }
  const initialDraft = initialDraftRef.current;

  // Active sub-tab: 'calendar' | 'quick' | 'diary'
  const [subTab, setSubTab] = useState<'calendar' | 'quick' | 'diary'>(initialDraft.subTab ?? 'quick');

  // Daily Quantity (in liters)
  const [dailyQty, setDailyQty] = useState<number>(initialDraft.dailyQty ?? 1);

  // Rate per liter
  const [rate, setRate] = useState<number>(initialDraft.rate ?? 85);
  const [rateInput, setRateInput] = useState<string>(initialDraft.rateInput ?? '85');

  // Calendar Log Tab State - Dynamic Start (1st of current BS month) & End (Today BS date)
  const [startDay, setStartDay] = useState<number>(initialDraft.startDay ?? 1);
  const [startMonth, setStartMonth] = useState<number>(initialDraft.startMonth ?? todayBs.month);
  const [startYear, setStartYear] = useState<number>(initialDraft.startYear ?? todayBs.year);

  const [endDay, setEndDay] = useState<number>(initialDraft.endDay ?? todayBs.day);
  const [endMonth, setEndMonth] = useState<number>(initialDraft.endMonth ?? todayBs.month);
  const [endYear, setEndYear] = useState<number>(initialDraft.endYear ?? todayBs.year);

  const [absentDays, setAbsentDays] = useState<number>(initialDraft.absentDays ?? 0);
  const [datePickerTarget, setDatePickerTarget] = useState<'start' | 'end' | null>(null);

  // Calendar Payment / Paid Days State
  const [calendarPaidDays, setCalendarPaidDays] = useState<number>(initialDraft.calendarPaidDays ?? 0);

  // Quick Calc Tab State (Driven by BS Calendar Start & End Dates)
  const [quickStartBs, setQuickStartBs] = useState<{ year: number; month: number; day: number }>(
    initialDraft.quickStartBs ?? {
      year: todayBs.year,
      month: todayBs.month,
      day: 1,
    }
  );
  const [quickEndBs, setQuickEndBs] = useState<{ year: number; month: number; day: number }>(
    initialDraft.quickEndBs ?? {
      year: todayBs.year,
      month: todayBs.month,
      day: todayBs.day,
    }
  );
  const [quickCalViewYear, setQuickCalViewYear] = useState<number>(todayBs.year);
  const [quickCalViewMonth, setQuickCalViewMonth] = useState<number>(todayBs.month);
  const [quickCalPicking, setQuickCalPicking] = useState<'start' | 'end'>('start');
  const [isQuickCalOpen, setIsQuickCalOpen] = useState<boolean>(false);
  const [quickPaidAmount, setQuickPaidAmount] = useState<number>(initialDraft.quickPaidAmount ?? 0);
  const [quickPaidInput, setQuickPaidInput] = useState<string>(initialDraft.quickPaidInput ?? '0');

  // Daily Diary State
  const [diaryDate, setDiaryDate] = useState<string>(
    initialDraft.diaryDate ?? new Date().toISOString().split('T')[0]
  );
  const [morningLtr, setMorningLtr] = useState<string>(initialDraft.morningLtr ?? '1');
  const [eveningLtr, setEveningLtr] = useState<string>(initialDraft.eveningLtr ?? '0.5');
  const [diaryRecords, setDiaryRecords] = useState(getStoredMilkDiary());

  useEffect(() => {
    saveToolDraft<DoodhDraft>('doodh', {
      subTab,
      dailyQty,
      rate,
      rateInput,
      startDay,
      startMonth,
      startYear,
      endDay,
      endMonth,
      endYear,
      absentDays,
      calendarPaidDays,
      quickStartBs,
      quickEndBs,
      quickPaidAmount,
      quickPaidInput,
      diaryDate,
      morningLtr,
      eveningLtr,
    });
  }, [
    subTab,
    dailyQty,
    rate,
    rateInput,
    startDay,
    startMonth,
    startYear,
    endDay,
    endMonth,
    endYear,
    absentDays,
    calendarPaidDays,
    quickStartBs,
    quickEndBs,
    quickPaidAmount,
    quickPaidInput,
    diaryDate,
    morningLtr,
    eveningLtr,
  ]);

  // Refresh diary records in-place on cloud sync without resetting entered form inputs
  useEffect(() => {
    return syncEngine.onDataUpdate((cat) => {
      if (cat === 'milkDiary') {
        setDiaryRecords(getStoredMilkDiary());
      }
    });
  }, []);

  const diaryBs = useMemo(() => {
    try {
      const d = new Date(diaryDate);
      return isNaN(d.getTime()) ? adToBs(new Date()) : adToBs(d);
    } catch {
      return adToBs(new Date());
    }
  }, [diaryDate]);

  const handleDiaryBsChange = (year: number, month: number, day: number) => {
    const maxDays = getBSDaysInMonth(year, month);
    const safeDay = Math.min(Math.max(1, day), maxDays);
    const ad = bsToAd(year, month, safeDay);
    const iso = ad.toISOString().split('T')[0];
    setDiaryDate(iso);
  };

  // Receipt Modal State
  const [isReceiptOpen, setIsReceiptOpen] = useState(false);

  // Calculations for Calendar Log - Handles Same Month and Different Month Ranges!
  const totalDays = useMemo(() => {
    try {
      const sDate = bsToAd(startYear, startMonth, startDay);
      const eDate = bsToAd(endYear, endMonth, endDay);
      const diffMs = eDate.getTime() - sDate.getTime();
      const days = Math.round(diffMs / (1000 * 60 * 60 * 24)) + 1;
      return Math.max(1, days);
    } catch {
      return Math.max(1, endDay - startDay + 1);
    }
  }, [startYear, startMonth, startDay, endYear, endMonth, endDay]);

  const effectiveDays = Math.max(0, totalDays - absentDays);
  const totalMilkCalendar = +(effectiveDays * dailyQty).toFixed(2);
  const totalBillCalendar = Math.round(totalMilkCalendar * rate);
  const calendarRemainingDays = Math.max(0, effectiveDays - calendarPaidDays);
  const calendarPaidAmount = Math.round(calendarPaidDays * dailyQty * rate);
  const calendarRemainingBill = Math.max(0, totalBillCalendar - calendarPaidAmount);

  // Calculations for Quick Calc (from BS Calendar range)
  const quickStartAdTime = useMemo(
    () => bsToAd(quickStartBs.year, quickStartBs.month, quickStartBs.day).getTime(),
    [quickStartBs]
  );
  const quickEndAdTime = useMemo(
    () => bsToAd(quickEndBs.year, quickEndBs.month, quickEndBs.day).getTime(),
    [quickEndBs]
  );
  const quickDays = useMemo(() => {
    const days = Math.round((quickEndAdTime - quickStartAdTime) / (1000 * 60 * 60 * 24)) + 1;
    return Math.max(1, days);
  }, [quickStartAdTime, quickEndAdTime]);

  const quickCalDaysCount = getBSDaysInMonth(quickCalViewYear, quickCalViewMonth);
  const quickCalFirstDayOfWeek = getBSMonthFirstDayOfWeek(quickCalViewYear, quickCalViewMonth);

  const getQuickMonthName = (m: number) => {
    const obj = NEPALI_MONTHS[m - 1] || NEPALI_MONTHS[0];
    return language === 'hi' ? obj.nameHi : language === 'ne' ? obj.nameNe : obj.nameEn;
  };
  const quickStartBsText = `${toDevanagari(quickStartBs.day)} ${getQuickMonthName(quickStartBs.month)} ${toDevanagari(quickStartBs.year)}`;
  const quickEndBsText = `${toDevanagari(quickEndBs.day)} ${getQuickMonthName(quickEndBs.month)} ${toDevanagari(quickEndBs.year)}`;

  const handleQuickCalendarDayClick = (d: number) => {
    playTapSound();
    const clicked = { year: quickCalViewYear, month: quickCalViewMonth, day: d };
    const clickedAd = bsToAd(clicked.year, clicked.month, clicked.day).getTime();

    if (quickCalPicking === 'start') {
      setQuickStartBs(clicked);
      if (clickedAd > quickEndAdTime) {
        setQuickEndBs(clicked);
      }
      setQuickCalPicking('end');
    } else {
      if (clickedAd < quickStartAdTime) {
        setQuickStartBs(clicked);
        setQuickCalPicking('end');
      } else {
        setQuickEndBs(clicked);
        setQuickCalPicking('start');
      }
    }
  };

  const quickTotalMilk = +(quickDays * dailyQty).toFixed(2);
  const quickTotalBill = Math.round(quickTotalMilk * rate);
  const dailyMilkBill = dailyQty * rate;
  const quickPaidDays = dailyMilkBill > 0 ? +(quickPaidAmount / dailyMilkBill).toFixed(1) : 0;
  const quickRemainingBill = Math.max(0, quickTotalBill - quickPaidAmount);
  const quickAdvanceAmount = Math.max(0, quickPaidAmount - quickTotalBill);
  const quickRemainingDays = dailyMilkBill > 0 ? +(quickRemainingBill / dailyMilkBill).toFixed(1) : 0;
  const quickRemainingMilk = rate > 0 ? +(quickRemainingBill / rate).toFixed(2) : 0;

  const startMonthObj = NEPALI_MONTHS[startMonth - 1] || NEPALI_MONTHS[6];
  const endMonthObj = NEPALI_MONTHS[endMonth - 1] || NEPALI_MONTHS[6];

  const startMonthName =
    language === 'hi'
      ? startMonthObj.nameHi
      : language === 'ne'
      ? startMonthObj.nameNe
      : startMonthObj.nameEn;
  const endMonthName =
    language === 'hi'
      ? endMonthObj.nameHi
      : language === 'ne'
      ? endMonthObj.nameNe
      : endMonthObj.nameEn;

  const startBsText = `${toDevanagari(startDay)} ${startMonthName} ${toDevanagari(startYear)}`;
  const endBsText = `${toDevanagari(endDay)} ${endMonthName} ${toDevanagari(endYear)}`;

  const targetYear = datePickerTarget === 'start' ? startYear : endYear;
  const targetMonth = datePickerTarget === 'start' ? startMonth : endMonth;
  const targetDaysCount = getBSDaysInMonth(targetYear, targetMonth);
  const targetFirstDayOfWeek = getBSMonthFirstDayOfWeek(targetYear, targetMonth);

  const handleSetRate = () => {
    playTapSound();
    const parsed = parseFloat(rateInput);
    if (!isNaN(parsed) && parsed > 0) {
      setRate(parsed);
      showToast(`Rate updated to ${formatCurrency(parsed, currency, language)}`);
    }
  };

  const handleAdjustRate = (delta: number) => {
    playTapSound();
    const newRate = Math.max(1, rate + delta);
    setRate(newRate);
    setRateInput(String(newRate));
  };

  const handleSaveToHistory = () => {
    playSuccessSound();
    const isCalendar = subTab === 'calendar';
    const totalD = isCalendar ? effectiveDays : quickDays;
    const paidAmt = isCalendar ? calendarPaidAmount : quickPaidAmount;
    const remD = isCalendar ? calendarRemainingDays : quickRemainingDays;
    const totalAmt = isCalendar ? totalBillCalendar : quickTotalBill;
    const remAmt = isCalendar ? calendarRemainingBill : quickRemainingBill;
    const milkQtyUsed = isCalendar ? totalMilkCalendar : quickTotalMilk;

    const totalDur = formatDurationMonthDays(totalD, language).text;
    const remDur = formatDurationMonthDays(remD, language).text;

    saveCalculationToHistory({
      toolId: 'doodh',
      toolName: language === 'ne' ? 'दूध हिसाब (Milk Ledger)' : 'Doodh Calculator (Milk)',
      date: new Date().toLocaleDateString('en-GB'),
      bsDate: isCalendar ? `${startBsText} - ${endBsText}` : `${quickStartBsText} - ${quickEndBsText}`,
      title: `${totalDur} - बाँकी: ${formatCurrency(remAmt, currency, language)}`,
      summary: `बाँकी: ${formatCurrency(remAmt, currency, language)} (कुल: ${formatCurrency(totalAmt, currency, language)})`,
      amount: remAmt,
      currency,
      details: {
        [t.dailyMilkQuantity]: `${dailyQty} L/day`,
        [t.milkRatePerLitre]: `${formatCurrency(rate, currency, language)}/L`,
        'कुल अवधि': totalDur,
        'दिएको / तिरेको रकम': formatCurrency(paidAmt, currency, language),
        'बाँकी रकम': `${formatCurrency(remAmt, currency, language)} (${remDur})`,
        [t.totalMilk]: `${milkQtyUsed} Liters`,
      },
    });

    showToast(t.savedToast);
  };

  const handleSaveDiaryEntry = () => {
    playSuccessSound();
    const m = parseFloat(morningLtr) || 0;
    const e = parseFloat(eveningLtr) || 0;
    const total = +(m + e).toFixed(2);
    const price = Math.round(total * rate);

    saveMilkDiaryEntry({
      date: diaryDate,
      bsDate: formatDateToBS(diaryDate, 'ne', true),
      morningLtr: m,
      eveningLtr: e,
      totalLtr: total,
      ratePerLtr: rate,
      totalPrice: price,
    });

    setDiaryRecords(getStoredMilkDiary());
    showToast(language === 'ne' ? 'डायरीमा सुरक्षित भयो!' : 'Diary entry saved!');
  };

  const handleDeleteDiary = (id: string) => {
    playTapSound();
    deleteMilkDiaryEntry(id);
    setDiaryRecords(getStoredMilkDiary());
  };

  const handleCopy = () => {
    playTapSound();
    const isCalendar = subTab === 'calendar';
    const totalD = isCalendar ? effectiveDays : quickDays;
    const remD = isCalendar ? calendarRemainingDays : quickRemainingDays;
    const totalAmt = isCalendar ? totalBillCalendar : quickTotalBill;
    const paidAmt = isCalendar ? calendarPaidAmount : quickPaidAmount;
    const remAmt = isCalendar ? calendarRemainingBill : quickRemainingBill;

    const totalDur = formatDurationMonthDays(totalD, language).text;
    const remDur = formatDurationMonthDays(remD, language).text;

    const text =
      `*🥛 GHAULE DOODH LEDGER (दूध हिसाब)*\n` +
      `---------------------------\n` +
      `दैनिक दूध: ${dailyQty} L/दिन\n` +
      `दर: ${formatCurrency(rate, currency, language)}/L\n` +
      `कुल अवधि: ${totalDur}\n` +
      `कुल रकम: ${formatCurrency(totalAmt, currency, language)}\n` +
      (paidAmt > 0
        ? `दिएको / तिरेको रकम: ${formatCurrency(paidAmt, currency, language)}\n`
        : '') +
      `---------------------------\n` +
      (remAmt > 0
        ? `🔴 *बाँकी रकम:* ${formatCurrency(remAmt, currency, language)} (${remDur})\n`
        : `✅ *हिसाब चुक्ता भयो (PAID)*\n`) +
      (isCalendar
        ? `अवधि: ${startBsText} देखि ${endBsText}\n`
        : `अवधि: ${quickStartBsText} देखि ${quickEndBsText}\n`) +
      `---------------------------`;

    void copyTextSafe(appendUserIdentityToShareText(text, language)).then((ok) => {
      showToast(ok ? t.copiedToast : 'Copy unavailable');
    });
  };

  const handleWhatsAppShare = () => {
    playTapSound();
    const isCalendar = subTab === 'calendar';
    const totalD = isCalendar ? effectiveDays : quickDays;
    const remD = isCalendar ? calendarRemainingDays : quickRemainingDays;
    const totalAmt = isCalendar ? totalBillCalendar : quickTotalBill;
    const paidAmt = isCalendar ? calendarPaidAmount : quickPaidAmount;
    const remAmt = isCalendar ? calendarRemainingBill : quickRemainingBill;

    const totalDur = formatDurationMonthDays(totalD, language).text;
    const remDur = formatDurationMonthDays(remD, language).text;

    const text =
      `*🥛 GHAULE DOODH LEDGER (दूध हिसाब)*\n` +
      `---------------------------\n` +
      `दैनिक दूध: ${dailyQty} L/दिन\n` +
      `दर: ${formatCurrency(rate, currency, language)}/L\n` +
      `कुल अवधि: ${totalDur}\n` +
      `कुल रकम: ${formatCurrency(totalAmt, currency, language)}\n` +
      (paidAmt > 0
        ? `दिएको / तिरेको रकम: ${formatCurrency(paidAmt, currency, language)}\n`
        : '') +
      `---------------------------\n` +
      (remAmt > 0
        ? `🔴 *बाँकी रकम:* ${formatCurrency(remAmt, currency, language)} (${remDur})\n`
        : `✅ *हिसाब चुक्ता भयो (PAID)*\n`) +
      (isCalendar
        ? `अवधि: ${startBsText} देखि ${endBsText}\n`
        : `अवधि: ${quickStartBsText} देखि ${quickEndBsText}\n`) +
      `---------------------------`;

    const finalText = appendUserIdentityToShareText(text, language);
    void shareTextNative('GAULE DOODH LEDGER', finalText).then(async (shared) => {
      if (!shared) {
        const ok = await copyTextSafe(finalText);
        showToast(ok ? t.copiedToast : 'Copy unavailable');
      }
    });
  };

  return (
    <div className="space-y-3.5 pb-20 select-none">
      {/* Quick Switch to Customer & Payment Management */}
      <div
        onClick={() => {
          playTapSound();
          onOpenNotebook();
        }}
        className="bg-[#12316B] dark:bg-[#0F1B33] text-white rounded-xl p-3.5 border border-[#0E2654] dark:border-[#1E325C] flex items-center justify-between gap-2.5 cursor-pointer active:scale-[0.99] transition"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-white/15 flex items-center justify-center shrink-0">
            <Users className="w-4.5 h-4.5 text-[#93C5FD]" />
          </div>
          <div className="min-w-0">
            <h4 className="text-xs font-bold text-white truncate">
              दुध ग्राहक तथा मासिक भुक्तानी व्यवस्थापन
            </h4>
            <p className="text-[11px] text-[#CBD8F5] truncate">
              दैनिक हाजिरी, ग्राहक अनुसार मासिक बिल र रसिद
            </p>
          </div>
        </div>
        <div className="bg-white/15 hover:bg-white/25 text-white px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 shrink-0">
          <span>खोल्नुहोस्</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </div>
      </div>

      {/* Sub Tabs: Calendar Log | Quick Calc */}
      <div className="flex items-center p-1 bg-[#EEF2F7] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] rounded-xl gap-1 text-xs font-semibold">
        <button
          onClick={() => {
            playTapSound();
            setSubTab('calendar');
          }}
          className={`flex-1 min-h-[38px] flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg transition cursor-pointer ${
            subTab === 'calendar'
              ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white'
              : 'text-[#667085] dark:text-[#94A3B8] hover:text-[#172B4D] dark:hover:text-[#EFF4FB]'
          }`}
        >
          <Calendar className="w-3.5 h-3.5" />
          <span>{t.calendarLog}</span>
        </button>
        <button
          onClick={() => {
            playTapSound();
            setSubTab('quick');
          }}
          className={`flex-1 min-h-[38px] flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg transition cursor-pointer ${
            subTab === 'quick'
              ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white'
              : 'text-[#667085] dark:text-[#94A3B8] hover:text-[#172B4D] dark:hover:text-[#EFF4FB]'
          }`}
        >
          <Calculator className="w-3.5 h-3.5" />
          <span>{t.quickCalc}</span>
        </button>
      </div>

      {/* Common Section 1: Daily Milk Quantity */}
      <div className="bg-white dark:bg-[#111B2E] rounded-xl p-4 border border-[#E4EAF2] dark:border-[#22314F] space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-[#172B4D] dark:text-[#EFF4FB] tracking-wide flex items-center gap-1.5">
            <Milk className="w-4 h-4 text-[#155EEF] dark:text-[#93C5FD]" />
            <span>{t.dailyMilkQuantity}</span>
          </span>
          <span className="text-xs font-bold text-[#155EEF] dark:text-[#93C5FD] tabular-nums">
            {dailyQty} L/day
          </span>
        </div>

        {/* 4 Presets Grid */}
        <div className="grid grid-cols-2 gap-2">
          {[
            { label: '1 Pav (250g)', sub: '250 ml / gm', val: 0.25 },
            { label: 'Half Liter', sub: '500 ml / gm', val: 0.5 },
            { label: '1 Liter', sub: '1000 ml / 1 L', val: 1 },
            { label: '1.5 Liter', sub: '1500 ml / 1.5 L', val: 1.5 },
          ].map((preset) => {
            const isSelected = dailyQty === preset.val;
            return (
              <button
                key={preset.val}
                onClick={() => {
                  playTapSound();
                  setDailyQty(preset.val);
                }}
                className={`p-3 rounded-xl text-left border transition active:scale-[0.98] cursor-pointer ${
                  isSelected
                    ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white border-[#155EEF] dark:border-[#3B82F6]'
                    : 'bg-[#F7F9FC] dark:bg-[#17243D] hover:bg-[#EFF4FF] dark:hover:bg-[#1E2E4D] text-[#172B4D] dark:text-[#EFF4FB] border-[#E4EAF2] dark:border-[#22314F]'
                }`}
              >
                <div className={`text-xs font-bold ${isSelected ? 'text-white' : 'text-[#172B4D] dark:text-[#EFF4FB]'}`}>
                  {preset.label}
                </div>
                <div className={`text-[11px] tabular-nums mt-0.5 ${isSelected ? 'text-[#DBEAFE]' : 'text-[#667085] dark:text-[#94A3B8]'}`}>
                  {preset.sub}
                </div>
              </button>
            );
          })}
        </div>

        {/* Custom Quantity Stepper */}
        <div className="flex items-center justify-between pt-1">
          <span className="text-xs text-[#667085] dark:text-[#94A3B8] font-medium">{t.customQuantity}</span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                playTapSound();
                setDailyQty((prev) => Math.max(0.1, +(prev - 0.25).toFixed(2)));
              }}
              className="w-9 h-9 rounded-lg bg-[#F7F9FC] dark:bg-[#17243D] hover:bg-[#EFF4FF] dark:hover:bg-[#1E2E4D] border border-[#E4EAF2] dark:border-[#22314F] active:scale-95 flex items-center justify-center text-[#172B4D] dark:text-[#EFF4FB] cursor-pointer"
            >
              <Minus className="w-4 h-4" />
            </button>
            <div className="min-w-[78px] text-center px-2.5 py-2 bg-[#F7F9FC] dark:bg-[#0D1526] border border-[#E4EAF2] dark:border-[#22314F] rounded-lg text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] tabular-nums">
              {dailyQty} L/Kg
            </div>
            <button
              onClick={() => {
                playTapSound();
                setDailyQty((prev) => +(prev + 0.25).toFixed(2));
              }}
              className="w-9 h-9 rounded-lg bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] dark:hover:bg-[#1D4ED8] active:scale-95 flex items-center justify-center text-white cursor-pointer"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Common Section 2: Milk Rate per Litre */}
      <div className="bg-white dark:bg-[#111B2E] rounded-xl p-4 border border-[#E4EAF2] dark:border-[#22314F] space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-[#172B4D] dark:text-[#EFF4FB] tracking-wide flex items-center gap-1.5">
            <span className="w-5 h-5 rounded-md bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] flex items-center justify-center text-[11px] font-bold">
              रु
            </span>
            <span>{t.milkRatePerLitre}</span>
          </span>
          <span className="text-xs font-bold text-[#155EEF] dark:text-[#93C5FD] tabular-nums">
            {formatCurrency(rate, currency, language)} / L
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => handleAdjustRate(-5)}
            className="w-10 h-10 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] hover:bg-[#EFF4FF] dark:hover:bg-[#1E2E4D] active:scale-95 flex items-center justify-center text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] border border-[#E4EAF2] dark:border-[#22314F] tabular-nums cursor-pointer"
          >
            -5
          </button>
          <div className="flex-1 relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-semibold text-[#667085] dark:text-[#94A3B8]">
              रु
            </span>
            <input
              type="number"
              inputMode="decimal"
              value={rateInput}
              onChange={(e) => {
                setRateInput(e.target.value);
                const p = parseFloat(e.target.value);
                if (!isNaN(p) && p > 0) setRate(p);
              }}
              className="w-full bg-[#F7F9FC] dark:bg-[#0D1526] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] dark:focus:border-[#3B82F6] rounded-xl py-2.5 pl-9 pr-8 text-sm font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none text-center tabular-nums"
            />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-[#667085] dark:text-[#94A3B8]">
              /L
            </span>
          </div>
          <button
            onClick={() => handleAdjustRate(+5)}
            className="w-10 h-10 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] hover:bg-[#EFF4FF] dark:hover:bg-[#1E2E4D] active:scale-95 flex items-center justify-center text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] border border-[#E4EAF2] dark:border-[#22314F] tabular-nums cursor-pointer"
          >
            +5
          </button>
          <button
            onClick={handleSetRate}
            className="h-10 px-3.5 bg-[#155EEF] hover:bg-[#1249C4] dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8] active:scale-95 text-white rounded-xl text-xs font-semibold flex items-center gap-1 cursor-pointer"
          >
            <Check className="w-4 h-4 stroke-[2.5]" />
            <span>{t.setRate}</span>
          </button>
        </div>
      </div>

      {/* Sub-Tab 1: Calendar Log */}
      {subTab === 'calendar' && (
        <>
          <div className="bg-white dark:bg-[#111B2E] rounded-xl p-4 border border-[#E4EAF2] dark:border-[#22314F] space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#172B4D] dark:text-[#EFF4FB] flex items-center gap-1.5">
                <Calendar className="w-4 h-4 text-[#155EEF] dark:text-[#93C5FD]" />
                <span>{t.nepaliDateRange}</span>
              </span>
              <span className="text-[11px] font-medium text-[#667085] dark:text-[#94A3B8]">
                {t.bikramSambat}
              </span>
            </div>

            {/* Start Date Card */}
            <div
              onClick={() => {
                playTapSound();
                setDatePickerTarget((prev) => (prev === 'start' ? null : 'start'));
              }}
              className={`p-3 rounded-xl border transition cursor-pointer active:scale-[0.99] select-none ${
                datePickerTarget === 'start'
                  ? 'bg-[#EFF4FF] dark:bg-[#162B52] border-[#155EEF] dark:border-[#3B82F6]'
                  : 'bg-[#F7F9FC] dark:bg-[#17243D] hover:bg-[#EFF4FF]/60 dark:hover:bg-[#1E2E4D] border-[#E4EAF2] dark:border-[#22314F]'
              }`}
            >
              <div className="flex items-center justify-between text-[11px] text-[#667085] dark:text-[#94A3B8]">
                <span className="flex items-center gap-1.5 font-semibold text-[#172B4D] dark:text-[#EFF4FB]">
                  <Calendar className="w-3.5 h-3.5 text-[#155EEF] dark:text-[#93C5FD]" /> {t.startDate} (सुरु मिति)
                </span>
                <span className="text-[11px] text-[#155EEF] dark:text-[#93C5FD] font-semibold">
                  {datePickerTarget === 'start'
                    ? language === 'ne' ? '▲ बन्द गर्नुहोस्' : language === 'hi' ? '▲ बंद करें' : '▲ Close'
                    : language === 'ne' ? '▼ सुरु मिति छान्नुहोस्' : language === 'hi' ? '▼ शुरू तारीख चुनें' : '▼ Set Start Date'}
                </span>
              </div>
              <div className="flex items-center justify-between pt-2">
                <div className="flex items-center gap-2.5">
                  <span className="w-8 h-8 rounded-lg bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] font-bold text-xs flex items-center justify-center border border-[#C7D7FE] dark:border-[#23417A] tabular-nums">
                    {toDevanagari(startDay)}
                  </span>
                  <div>
                    <p className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] tabular-nums">{startBsText}</p>
                    <p className="text-[11px] text-[#667085] dark:text-[#94A3B8]">
                      {startMonthName} · वि.सं. {toDevanagari(startYear)}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      playTapSound();
                      setStartDay((d) => Math.max(1, d - 1));
                    }}
                    className="w-8 h-8 rounded-lg bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] hover:bg-[#EFF4FF] dark:hover:bg-[#1E2E4D] flex items-center justify-center text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] active:scale-95 transition cursor-pointer"
                    title="-1 दिन"
                  >
                    -
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      playTapSound();
                      const maxDays = getBSDaysInMonth(startYear, startMonth);
                      setStartDay((d) => Math.min(maxDays, d + 1));
                    }}
                    className="w-8 h-8 rounded-lg bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] hover:bg-[#EFF4FF] dark:hover:bg-[#1E2E4D] flex items-center justify-center text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] active:scale-95 transition cursor-pointer"
                    title="+1 दिन"
                  >
                    +
                  </button>
                  <span className="px-2.5 py-1 text-[11px] font-semibold text-[#155EEF] dark:text-[#93C5FD] bg-white dark:bg-[#111B2E] border border-[#C7D7FE] dark:border-[#23417A] rounded-lg ml-1">
                    {datePickerTarget === 'start'
                      ? language === 'ne' ? 'खुला छ' : language === 'hi' ? 'खुला है' : 'Open'
                      : t.change}
                  </span>
                </div>
              </div>
            </div>

            {/* End Date Card */}
            <div
              onClick={() => {
                playTapSound();
                setDatePickerTarget((prev) => (prev === 'end' ? null : 'end'));
              }}
              className={`p-3 rounded-xl border transition cursor-pointer active:scale-[0.99] select-none ${
                datePickerTarget === 'end'
                  ? 'bg-[#EFF4FF] dark:bg-[#162B52] border-[#155EEF] dark:border-[#3B82F6]'
                  : 'bg-[#F7F9FC] dark:bg-[#17243D] hover:bg-[#EFF4FF]/60 dark:hover:bg-[#1E2E4D] border-[#E4EAF2] dark:border-[#22314F]'
              }`}
            >
              <div className="flex items-center justify-between text-[11px] text-[#667085] dark:text-[#94A3B8]">
                <span className="flex items-center gap-1.5 font-semibold text-[#172B4D] dark:text-[#EFF4FB]">
                  <Calendar className="w-3.5 h-3.5 text-[#155EEF] dark:text-[#93C5FD]" /> {t.endDate} (अन्तिम मिति)
                </span>
                <span className="text-[11px] text-[#155EEF] dark:text-[#93C5FD] font-semibold">
                  {datePickerTarget === 'end'
                    ? language === 'ne' ? '▲ बन्द गर्नुहोस्' : language === 'hi' ? '▲ बंद करें' : '▲ Close'
                    : language === 'ne' ? '▼ अन्तिम मिति छान्नुहोस्' : language === 'hi' ? '▼ अंतिम तारीख चुनें' : '▼ Set End Date'}
                </span>
              </div>
              <div className="flex items-center justify-between pt-2">
                <div className="flex items-center gap-2.5">
                  <span className="w-8 h-8 rounded-lg bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] font-bold text-xs flex items-center justify-center border border-[#C7D7FE] dark:border-[#23417A] tabular-nums">
                    {toDevanagari(endDay)}
                  </span>
                  <div>
                    <p className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] tabular-nums">{endBsText}</p>
                    <p className="text-[11px] text-[#667085] dark:text-[#94A3B8]">
                      {endMonthName} · वि.सं. {toDevanagari(endYear)}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      playTapSound();
                      setEndDay((d) => Math.max(1, d - 1));
                    }}
                    className="w-8 h-8 rounded-lg bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] hover:bg-[#EFF4FF] dark:hover:bg-[#1E2E4D] flex items-center justify-center text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] active:scale-95 transition cursor-pointer"
                    title="-1 दिन"
                  >
                    -
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      playTapSound();
                      const maxDays = getBSDaysInMonth(endYear, endMonth);
                      setEndDay((d) => Math.min(maxDays, d + 1));
                    }}
                    className="w-8 h-8 rounded-lg bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] hover:bg-[#EFF4FF] dark:hover:bg-[#1E2E4D] flex items-center justify-center text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] active:scale-95 transition cursor-pointer"
                    title="+1 दिन"
                  >
                    +
                  </button>
                  <span className="px-2.5 py-1 text-[11px] font-semibold text-[#155EEF] dark:text-[#93C5FD] bg-white dark:bg-[#111B2E] border border-[#C7D7FE] dark:border-[#23417A] rounded-lg ml-1">
                    {datePickerTarget === 'end'
                      ? language === 'ne' ? 'खुला छ' : language === 'hi' ? 'खुला है' : 'Open'
                      : t.change}
                  </span>
                </div>
              </div>
            </div>

            {/* Interactive Bikram Sambat Visual Date Picker Sheet */}
            {datePickerTarget && (
              <div className="p-3.5 bg-[#F7F9FC] dark:bg-[#0D1526] rounded-xl border border-[#C7D7FE] dark:border-[#23417A] space-y-3 text-xs">
                {/* Master Header: Big BS Year & Small AD Year */}
                <div className="flex items-center justify-between pb-2 border-b border-[#E4EAF2] dark:border-[#22314F]">
                  <div>
                    <div className="text-2xl font-bold text-[#155EEF] dark:text-[#93C5FD] leading-none tabular-nums">
                      {toDevanagari(targetYear)}
                    </div>
                    <div className="text-[11px] font-medium text-[#667085] dark:text-[#94A3B8] mt-0.5 tabular-nums">
                      {targetYear - 57} / {targetYear - 56} AD
                    </div>
                  </div>
                  <div className="text-right">
                    <span className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block tabular-nums">
                      {datePickerTarget === 'start' ? `सुरु: ${startBsText}` : `अन्तिम: ${endBsText}`}
                    </span>
                    <span className="text-[10px] text-[#155EEF] dark:text-[#93C5FD] font-semibold">
                      {datePickerTarget === 'start' ? 'Start Date' : 'End Date'}
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#172B4D] dark:text-[#EFF4FB] text-xs flex items-center gap-1.5 truncate">
                    <Calendar className="w-3.5 h-3.5 text-[#155EEF] dark:text-[#93C5FD] shrink-0" />
                    <span className="truncate">
                      {datePickerTarget === 'start'
                        ? language === 'ne'
                          ? 'सुरु मिति सेट गर्नुहोस्'
                          : language === 'hi'
                          ? 'शुरू तारीख सेट करें'
                          : 'Set Start Date'
                        : language === 'ne'
                          ? 'अन्तिम मिति सेट गर्नुहोस्'
                          : language === 'hi'
                          ? 'अंतिम तारीख सेट करें'
                          : 'Set End Date'}
                    </span>
                  </span>

                  {/* Independent Month & Year Selector Controls */}
                  <div className="flex items-center gap-1 shrink-0">
                    <select
                      value={targetMonth}
                      onChange={(e) => {
                        playTapSound();
                        const newM = parseInt(e.target.value);
                        if (datePickerTarget === 'start') {
                          setStartMonth(newM);
                          const max = getBSDaysInMonth(startYear, newM);
                          if (startDay > max) setStartDay(max);
                        } else {
                          setEndMonth(newM);
                          const max = getBSDaysInMonth(endYear, newM);
                          if (endDay > max) setEndDay(max);
                        }
                      }}
                      className="py-1.5 px-2 rounded-lg bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] font-semibold text-[#172B4D] dark:text-[#EFF4FB] outline-none text-xs"
                    >
                      {NEPALI_MONTHS.map((m) => (
                        <option key={m.bsMonth} value={m.bsMonth}>
                          {language === 'hi' ? m.nameHi : language === 'ne' ? m.nameNe : m.nameEn}
                        </option>
                      ))}
                    </select>

                    <select
                      value={targetYear}
                      onChange={(e) => {
                        playTapSound();
                        const newY = parseInt(e.target.value);
                        if (datePickerTarget === 'start') {
                          setStartYear(newY);
                          const max = getBSDaysInMonth(newY, startMonth);
                          if (startDay > max) setStartDay(max);
                        } else {
                          setEndYear(newY);
                          const max = getBSDaysInMonth(newY, endMonth);
                          if (endDay > max) setEndDay(max);
                        }
                      }}
                      className="py-1.5 px-2 rounded-lg bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] font-semibold text-[#172B4D] dark:text-[#EFF4FB] outline-none text-xs tabular-nums"
                    >
                      {Array.from({ length: BS_MAX_YEAR - BS_MIN_YEAR + 1 }, (_, i) => BS_MIN_YEAR + i).map((y) => (
                        <option key={y} value={y}>
                          {toDevanagari(y)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Weekday Labels Header */}
                <div className="grid grid-cols-7 gap-1 text-center font-semibold text-[10px] text-[#667085] dark:text-[#94A3B8] pt-1 border-t border-[#E4EAF2] dark:border-[#22314F]">
                  {WEEKDAYS.map((w, idx) => (
                    <div key={idx} className={w.isHoliday ? 'text-rose-600 dark:text-rose-400 font-bold' : ''}>
                      {language === 'hi' ? w.shortHi : language === 'ne' ? w.shortNe : w.shortEn}
                    </div>
                  ))}
                </div>

                {/* Calendar Days Matrix */}
                <div className="grid grid-cols-7 gap-1 text-center font-bold">
                  {Array.from({ length: targetFirstDayOfWeek }).map((_, idx) => (
                    <div key={`spacer-${idx}`} className="h-10" />
                  ))}

                  {Array.from({ length: targetDaysCount }).map((_, i) => {
                    const d = i + 1;
                    const isSelected = datePickerTarget === 'start' ? d === startDay : d === endDay;
                    const isSat = (targetFirstDayOfWeek + i) % 7 === 6;
                    const adDate = bsToAd(targetYear, targetMonth, d);

                    return (
                      <button
                        key={d}
                        type="button"
                        onClick={() => {
                          playTapSound();
                          if (datePickerTarget === 'start') {
                            setStartDay(d);
                          } else {
                            setEndDay(d);
                          }
                        }}
                        className={`h-10 rounded-lg flex flex-col items-center justify-center p-0.5 transition active:scale-95 cursor-pointer border ${
                          isSelected
                            ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white border-[#155EEF] dark:border-[#3B82F6] font-bold'
                            : isSat
                            ? 'bg-rose-50 dark:bg-rose-950/30 hover:bg-rose-100 dark:hover:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/40'
                            : 'bg-white dark:bg-[#111B2E] hover:bg-[#EFF4FF] dark:hover:bg-[#162B52] text-[#172B4D] dark:text-[#EFF4FB] border-[#E4EAF2] dark:border-[#22314F]'
                        }`}
                      >
                        <span className={`text-xs font-bold leading-tight tabular-nums ${isSelected ? 'text-white' : isSat ? 'text-rose-700 dark:text-rose-300' : 'text-[#172B4D] dark:text-[#EFF4FB]'}`}>
                          {toDevanagari(d)}
                        </span>
                        <span className={`text-[8px] tabular-nums leading-none ${isSelected ? 'text-[#DBEAFE]' : isSat ? 'text-rose-500 dark:text-rose-400' : 'text-[#667085] dark:text-[#94A3B8]'}`}>
                          {adDate.getUTCDate()}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Target Specific Presets & Done Action */}
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#E4EAF2] dark:border-[#22314F]">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {datePickerTarget === 'start' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            playTapSound();
                            setStartDay(1);
                          }}
                          className="py-1 px-2.5 rounded-lg bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] text-[#172B4D] dark:text-[#EFF4FB] text-[11px] font-semibold hover:bg-[#EFF4FF] dark:hover:bg-[#162B52] cursor-pointer"
                        >
                          १ गते (सुरु)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            playTapSound();
                            setStartDay(15);
                          }}
                          className="py-1 px-2.5 rounded-lg bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] text-[#172B4D] dark:text-[#EFF4FB] text-[11px] font-semibold hover:bg-[#EFF4FF] dark:hover:bg-[#162B52] cursor-pointer"
                        >
                          १५ गते
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            playTapSound();
                            setStartDay(16);
                          }}
                          className="py-1 px-2.5 rounded-lg bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] text-[#172B4D] dark:text-[#EFF4FB] text-[11px] font-semibold hover:bg-[#EFF4FF] dark:hover:bg-[#162B52] cursor-pointer"
                        >
                          १६ गते
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            playTapSound();
                            setEndDay(15);
                          }}
                          className="py-1 px-2.5 rounded-lg bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] text-[#172B4D] dark:text-[#EFF4FB] text-[11px] font-semibold hover:bg-[#EFF4FF] dark:hover:bg-[#162B52] cursor-pointer"
                        >
                          १५ गते
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            playTapSound();
                            setEndDay(targetDaysCount);
                          }}
                          className="py-1 px-2.5 rounded-lg bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] text-[#172B4D] dark:text-[#EFF4FB] text-[11px] font-semibold hover:bg-[#EFF4FF] dark:hover:bg-[#162B52] cursor-pointer"
                        >
                          {toDevanagari(targetDaysCount)} गते (अन्त्य)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            playTapSound();
                            setEndDay(21);
                          }}
                          className="py-1 px-2.5 rounded-lg bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] text-[#172B4D] dark:text-[#EFF4FB] text-[11px] font-semibold hover:bg-[#EFF4FF] dark:hover:bg-[#162B52] cursor-pointer"
                        >
                          २१ गते
                        </button>
                      </>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      playTapSound();
                      setDatePickerTarget(null);
                    }}
                    className="py-1.5 px-3.5 bg-[#155EEF] hover:bg-[#1249C4] dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8] active:scale-95 text-white rounded-lg font-semibold text-xs transition cursor-pointer"
                  >
                    ठीक छ (Done)
                  </button>
                </div>
              </div>
            )}

            {/* Absent Days Stepper */}
            <div className="pt-2.5 border-t border-[#E4EAF2] dark:border-[#22314F] flex items-center justify-between">
              <div>
                <p className="text-xs font-semibold text-[#172B4D] dark:text-[#EFF4FB]">{t.absentDays}</p>
                <p className="text-[11px] text-[#667085] dark:text-[#94A3B8]">{t.absentSub}</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    playTapSound();
                    setAbsentDays((prev) => Math.max(0, prev - 1));
                  }}
                  className="w-8 h-8 rounded-lg bg-[#F7F9FC] dark:bg-[#17243D] hover:bg-[#EFF4FF] dark:hover:bg-[#1E2E4D] border border-[#E4EAF2] dark:border-[#22314F] active:scale-95 flex items-center justify-center text-[#172B4D] dark:text-[#EFF4FB] cursor-pointer"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <div className="min-w-[56px] text-center px-2 py-1.5 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/40 rounded-lg text-xs font-bold text-rose-700 dark:text-rose-300 tabular-nums">
                  {toDevanagari(absentDays)} {t.daysCount}
                </div>
                <button
                  onClick={() => {
                    playTapSound();
                    setAbsentDays((prev) => prev + 1);
                  }}
                  className="w-8 h-8 rounded-lg bg-[#F7F9FC] dark:bg-[#17243D] hover:bg-[#EFF4FF] dark:hover:bg-[#1E2E4D] border border-[#E4EAF2] dark:border-[#22314F] active:scale-95 flex items-center justify-center text-[#172B4D] dark:text-[#EFF4FB] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Result Card: TOTAL BILL */}
          <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white rounded-xl p-4 sm:p-5 border border-[#0E2654] dark:border-[#1E325C] space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[11px] font-semibold tracking-wider text-[#93C5FD] uppercase">
                    {calendarPaidDays > 0 ? 'बाँकी बुझाउनुपर्ने रकम' : t.totalBill}
                  </span>
                  <span className="text-[11px] font-semibold text-amber-300 tabular-nums">
                    · {formatDurationMonthDays(calendarRemainingDays, language).text} बाँकी
                  </span>
                </div>
                <div className="text-3xl font-extrabold text-white flex items-baseline gap-1 mt-1 tabular-nums">
                  <span className="text-amber-300 font-bold text-xl">रु</span>
                  <span>{calendarRemainingBill.toLocaleString('en-IN')}</span>
                  {calendarPaidDays > 0 && (
                    <span className="text-xs font-semibold text-[#CBD8F5] line-through ml-2">
                      रु {totalBillCalendar.toLocaleString('en-IN')}
                    </span>
                  )}
                </div>
              </div>
              <div className="text-right shrink-0">
                <span className="text-[11px] font-semibold tracking-wider text-[#CBD8F5] uppercase">
                  {t.totalMilk}
                </span>
                <div className="text-lg font-bold text-[#93C5FD] tabular-nums mt-0.5">
                  {totalMilkCalendar} L
                </div>
              </div>
            </div>

            {/* 4 Stats Grid */}
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="p-2.5 rounded-lg bg-white/10 border border-white/15">
                <span className="text-[10px] text-[#CBD8F5] font-medium">कुल अवधि</span>
                <p className="text-sm font-bold text-white mt-0.5 tabular-nums">
                  {toDevanagari(effectiveDays)} दिन
                </p>
                <p className="text-[10px] text-[#93C5FD] truncate tabular-nums">
                  {totalDays !== effectiveDays ? `कुल ${toDevanagari(totalDays)} − ${toDevanagari(absentDays)} अनुपस्थित` : 'सटीक दिन गन्ती'}
                </p>
              </div>
              <div className="p-2.5 rounded-lg bg-white/10 border border-white/15">
                <span className="text-[10px] text-[#CBD8F5] font-medium">तिरेको दिन</span>
                <p className="text-sm font-bold text-emerald-300 mt-0.5 tabular-nums">
                  {toDevanagari(calendarPaidDays)} दिन
                </p>
                <p className="text-[10px] text-[#CBD8F5] truncate tabular-nums">
                  रु {calendarPaidAmount.toLocaleString('en-IN')}
                </p>
              </div>
              <div className="p-2.5 rounded-lg bg-white/10 border border-white/15">
                <span className="text-[10px] text-[#CBD8F5] font-medium">{t.absent}</span>
                <p className="text-sm font-bold text-white mt-0.5 tabular-nums">
                  {toDevanagari(absentDays)} {t.daysCount}
                </p>
              </div>
              <div className="p-2.5 rounded-lg bg-white/10 border border-white/15">
                <span className="text-[10px] text-[#CBD8F5] font-medium">बाँकी अवधि</span>
                <p className="text-sm font-bold text-amber-300 mt-0.5 tabular-nums">
                  {toDevanagari(calendarRemainingDays)} दिन
                </p>
                <p className="text-[10px] text-[#CBD8F5] truncate">
                  {calendarRemainingDays > 0 ? 'बकाया अवधि' : 'चुक्ता'}
                </p>
              </div>
            </div>

            {/* Duration strip */}
            <div className="pt-2 border-t border-white/15 flex items-center justify-between text-[11px] text-[#CBD8F5] gap-2">
              <span className="text-[#93C5FD]">{t.duration}:</span>
              <span className="font-semibold text-white tabular-nums truncate">
                {startBsText} {t.from} {endBsText}
              </span>
            </div>

            {/* Action Buttons: रसीद | WhatsApp | कपि | सुरक्षित */}
            <div className="grid grid-cols-4 gap-2 pt-1">
              <button
                onClick={() => {
                  playTapSound();
                  setIsReceiptOpen(true);
                }}
                className="min-h-[42px] flex items-center justify-center gap-1 py-2 px-1 rounded-lg bg-amber-500 hover:bg-amber-400 active:scale-95 text-slate-950 font-semibold text-xs transition cursor-pointer"
              >
                <ReceiptIcon className="w-3.5 h-3.5" />
                <span>{t.receipt}</span>
              </button>
              <button
                onClick={handleWhatsAppShare}
                className="min-h-[42px] flex items-center justify-center gap-1 py-2 px-1 rounded-lg bg-[#155EEF] hover:bg-[#1249C4] active:scale-95 text-white font-semibold text-xs transition cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>{language === 'en' ? 'Share' : language === 'hi' ? 'शेयर' : 'साझा'}</span>
              </button>
              <button
                onClick={handleCopy}
                className="min-h-[42px] flex items-center justify-center gap-1 py-2 px-1 rounded-lg bg-white/15 hover:bg-white/25 active:scale-95 text-white font-semibold text-xs transition cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{t.copy}</span>
              </button>
              <button
                onClick={handleSaveToHistory}
                className="min-h-[42px] flex items-center justify-center gap-1 py-2 px-1 rounded-lg bg-white/15 hover:bg-white/25 active:scale-95 text-white font-semibold text-xs transition cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{t.save}</span>
              </button>
            </div>
          </div>
        </>
      )}

      {/* Sub-Tab 2: Quick Calc */}
      {subTab === 'quick' && (
        <div className="space-y-3.5">
          {/* Card 1: Nepali BS Calendar Date Range Picker */}
          <div className="bg-white dark:bg-[#111B2E] rounded-xl p-4 border border-[#E4EAF2] dark:border-[#22314F] space-y-3">
            <div
              onClick={() => {
                playTapSound();
                setIsQuickCalOpen((prev) => !prev);
              }}
              className="flex items-center justify-between gap-2 cursor-pointer select-none active:scale-[0.99] transition"
            >
              <h4 className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] flex items-center gap-1.5">
                <Calendar className="w-4 h-4 text-[#155EEF] dark:text-[#93C5FD]" />
                <span>
                  {language === 'hi'
                    ? 'नेपाली BS कैलेंडर'
                    : language === 'en'
                    ? 'Nepali BS Calendar'
                    : 'नेपाली पात्रो'}
                </span>
              </h4>
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="text-xs font-bold text-[#155EEF] dark:text-[#93C5FD] tabular-nums">
                  {formatDurationMonthDays(quickDays, language).text} ({quickDays}d)
                </span>
                <span className="text-[10px] font-bold text-[#155EEF] dark:text-[#93C5FD] bg-[#EFF4FF] dark:bg-[#162B52] px-1.5 py-0.5 rounded-md border border-[#C7D7FE] dark:border-[#23417A]">
                  {isQuickCalOpen ? '▲' : '▼'}
                </span>
              </div>
            </div>

            {/* Start Date & End Date Selector Buttons */}
            <div className="grid grid-cols-2 gap-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  if (isQuickCalOpen && quickCalPicking === 'start') {
                    setIsQuickCalOpen(false);
                  } else {
                    setQuickCalPicking('start');
                    setQuickCalViewYear(quickStartBs.year);
                    setQuickCalViewMonth(quickStartBs.month);
                    setIsQuickCalOpen(true);
                  }
                }}
                className={`p-2.5 rounded-xl border text-left transition cursor-pointer active:scale-[0.98] ${
                  isQuickCalOpen && quickCalPicking === 'start'
                    ? 'bg-[#EFF4FF] dark:bg-[#162B52] border-[#155EEF] dark:border-[#3B82F6]'
                    : 'bg-[#F7F9FC] dark:bg-[#17243D] border-[#E4EAF2] dark:border-[#22314F] hover:bg-[#EFF4FF]/60 dark:hover:bg-[#1E2E4D]'
                }`}
              >
                <span className="text-[10px] font-semibold text-[#155EEF] dark:text-[#93C5FD] block">
                  {language === 'hi' ? 'शुरू तारीख (Start)' : language === 'en' ? 'Start Date (BS)' : 'सुरु मिति (Start BS)'}
                </span>
                <span className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block truncate mt-0.5 tabular-nums">
                  {quickStartBsText}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  if (isQuickCalOpen && quickCalPicking === 'end') {
                    setIsQuickCalOpen(false);
                  } else {
                    setQuickCalPicking('end');
                    setQuickCalViewYear(quickEndBs.year);
                    setQuickCalViewMonth(quickEndBs.month);
                    setIsQuickCalOpen(true);
                  }
                }}
                className={`p-2.5 rounded-xl border text-left transition cursor-pointer active:scale-[0.98] ${
                  isQuickCalOpen && quickCalPicking === 'end'
                    ? 'bg-[#EFF4FF] dark:bg-[#162B52] border-[#155EEF] dark:border-[#3B82F6]'
                    : 'bg-[#F7F9FC] dark:bg-[#17243D] border-[#E4EAF2] dark:border-[#22314F] hover:bg-[#EFF4FF]/60 dark:hover:bg-[#1E2E4D]'
                }`}
              >
                <span className="text-[10px] font-semibold text-[#155EEF] dark:text-[#93C5FD] block">
                  {language === 'hi' ? 'अंतिम तारीख (End)' : language === 'en' ? 'End Date (BS)' : 'अन्तिम मिति (End BS)'}
                </span>
                <span className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block truncate mt-0.5 tabular-nums">
                  {quickEndBsText}
                </span>
              </button>
            </div>

            {/* Inline BS Calendar Sheet */}
            {isQuickCalOpen && (
            <div className="p-3 bg-[#F7F9FC] dark:bg-[#0D1526] rounded-xl border border-[#C7D7FE] dark:border-[#23417A] space-y-2.5">
              {/* Header: Big BS Year / Small AD Year & Today button */}
              <div className="flex items-center justify-between pb-2 border-b border-[#E4EAF2] dark:border-[#22314F]">
                <div>
                  <div className="text-2xl font-bold text-[#155EEF] dark:text-[#93C5FD] leading-none tabular-nums">
                    {toDevanagari(quickCalViewYear)}
                  </div>
                  <div className="text-[10px] font-medium text-[#667085] dark:text-[#94A3B8] mt-0.5 tabular-nums">
                    {quickCalViewYear - 57} / {quickCalViewYear - 56} AD
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-semibold text-[#155EEF] dark:text-[#93C5FD] bg-white dark:bg-[#111B2E] px-2 py-1 rounded-lg border border-[#E4EAF2] dark:border-[#22314F]">
                    {quickCalPicking === 'start'
                      ? language === 'hi' ? 'शुरू तारीख चुनें' : 'सुरु मिति छान्नुहोस्'
                      : language === 'hi' ? 'अंतिम तारीख चुनें' : 'अन्तिम मिति छान्नुहोस्'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      playTapSound();
                      setQuickCalViewYear(todayBs.year);
                      setQuickCalViewMonth(todayBs.month);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-[#155EEF] hover:bg-[#1249C4] dark:bg-[#2563EB] text-white text-[10px] font-semibold active:scale-95 transition cursor-pointer"
                  >
                    आज
                  </button>
                </div>
              </div>

              {/* Month / Year Navigation Controls */}
              <div className="flex items-center justify-between gap-1">
                <button
                  type="button"
                  onClick={() => {
                    playTapSound();
                    if (quickCalViewMonth === 1) {
                      if (quickCalViewYear > BS_MIN_YEAR) {
                        setQuickCalViewYear((y) => y - 1);
                        setQuickCalViewMonth(12);
                      }
                    } else {
                      setQuickCalViewMonth((m) => m - 1);
                    }
                  }}
                  disabled={quickCalViewYear <= BS_MIN_YEAR && quickCalViewMonth <= 1}
                  className="p-1.5 rounded-lg bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] text-[#172B4D] dark:text-[#EFF4FB] hover:bg-[#EFF4FF] dark:hover:bg-[#162B52] disabled:opacity-30 active:scale-95 transition cursor-pointer"
                  title="अघिल्लो महिना"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>

                <div className="flex items-center gap-1.5">
                  <select
                    value={quickCalViewMonth}
                    onChange={(e) => {
                      playTapSound();
                      setQuickCalViewMonth(parseInt(e.target.value));
                    }}
                    className="py-1 px-2 rounded-lg bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] font-semibold text-[#172B4D] dark:text-[#EFF4FB] text-xs outline-none cursor-pointer"
                  >
                    {NEPALI_MONTHS.map((m) => (
                      <option key={m.bsMonth} value={m.bsMonth}>
                        {language === 'hi' ? m.nameHi : language === 'ne' ? m.nameNe : m.nameEn}
                      </option>
                    ))}
                  </select>

                  <select
                    value={quickCalViewYear}
                    onChange={(e) => {
                      playTapSound();
                      setQuickCalViewYear(parseInt(e.target.value));
                    }}
                    className="py-1 px-2 rounded-lg bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] font-semibold text-[#172B4D] dark:text-[#EFF4FB] text-xs outline-none cursor-pointer tabular-nums"
                  >
                    {Array.from({ length: BS_MAX_YEAR - BS_MIN_YEAR + 1 }, (_, i) => BS_MIN_YEAR + i).map((y) => (
                      <option key={y} value={y}>
                        {toDevanagari(y)}
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    playTapSound();
                    if (quickCalViewMonth === 12) {
                      if (quickCalViewYear < BS_MAX_YEAR) {
                        setQuickCalViewYear((y) => y + 1);
                        setQuickCalViewMonth(1);
                      }
                    } else {
                      setQuickCalViewMonth((m) => m + 1);
                    }
                  }}
                  disabled={quickCalViewYear >= BS_MAX_YEAR && quickCalViewMonth >= 12}
                  className="p-1.5 rounded-lg bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] text-[#172B4D] dark:text-[#EFF4FB] hover:bg-[#EFF4FF] dark:hover:bg-[#162B52] disabled:opacity-30 active:scale-95 transition cursor-pointer"
                  title="अर्को महिना"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              {/* Weekdays Header */}
              <div className="grid grid-cols-7 gap-1 text-center font-semibold text-[10px] text-[#667085] dark:text-[#94A3B8] pt-1">
                {WEEKDAYS.map((w, idx) => (
                  <div key={idx} className={w.isHoliday ? 'text-rose-600 dark:text-rose-400 font-bold' : ''}>
                    {language === 'hi' ? w.shortHi : language === 'ne' ? w.shortNe : w.shortEn}
                  </div>
                ))}
              </div>

              {/* BS Calendar Days Grid */}
              <div className="grid grid-cols-7 gap-1 text-center font-bold">
                {Array.from({ length: quickCalFirstDayOfWeek }).map((_, idx) => (
                  <div key={`q-spacer-${idx}`} className="h-10" />
                ))}

                {Array.from({ length: quickCalDaysCount }).map((_, i) => {
                  const d = i + 1;
                  const adDate = bsToAd(quickCalViewYear, quickCalViewMonth, d);
                  const cellTime = adDate.getTime();
                  const isSat = (quickCalFirstDayOfWeek + i) % 7 === 6;
                  const isStart =
                    quickStartBs.year === quickCalViewYear &&
                    quickStartBs.month === quickCalViewMonth &&
                    quickStartBs.day === d;
                  const isEnd =
                    quickEndBs.year === quickCalViewYear &&
                    quickEndBs.month === quickCalViewMonth &&
                    quickEndBs.day === d;
                  const isInRange = cellTime > quickStartAdTime && cellTime < quickEndAdTime;
                  const isToday =
                    todayBs.year === quickCalViewYear &&
                    todayBs.month === quickCalViewMonth &&
                    todayBs.day === d;

                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() => handleQuickCalendarDayClick(d)}
                      className={`h-10 rounded-lg flex flex-col items-center justify-center p-0.5 transition active:scale-95 cursor-pointer border ${
                        isStart || isEnd
                          ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white border-[#155EEF] dark:border-[#3B82F6] font-bold'
                          : isInRange
                          ? 'bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#DBEAFE] border-[#C7D7FE] dark:border-[#23417A]'
                          : isToday
                          ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 border-amber-400 dark:border-amber-600'
                          : isSat
                          ? 'bg-rose-50 dark:bg-rose-950/30 hover:bg-rose-100 dark:hover:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/40'
                          : 'bg-white dark:bg-[#111B2E] hover:bg-[#EFF4FF] dark:hover:bg-[#162B52] text-[#172B4D] dark:text-[#EFF4FB] border-[#E4EAF2] dark:border-[#22314F]'
                      }`}
                    >
                      <span
                        className={`text-xs font-bold leading-tight tabular-nums ${
                          isStart || isEnd
                            ? 'text-white'
                            : isSat
                            ? 'text-rose-700 dark:text-rose-300'
                            : 'text-[#172B4D] dark:text-[#EFF4FB]'
                        }`}
                      >
                        {toDevanagari(d)}
                      </span>
                      <span
                        className={`text-[8px] tabular-nums leading-none ${
                          isStart || isEnd
                            ? 'text-[#DBEAFE]'
                            : isSat
                            ? 'text-rose-500 dark:text-rose-400'
                            : 'text-[#667085] dark:text-[#94A3B8]'
                        }`}
                      >
                        {adDate.getUTCDate()}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
            )}

            {/* Selected Range & Total Days Footer */}
            <div className="flex items-center justify-between pt-2 border-t border-[#E4EAF2] dark:border-[#22314F] text-xs">
              <span className="text-[#667085] dark:text-[#94A3B8] font-medium truncate pr-2 tabular-nums">
                {quickStartBsText} — {quickEndBsText}
              </span>
              <span className="font-bold text-[#155EEF] dark:text-[#93C5FD] shrink-0 tabular-nums">
                कुल: {toDevanagari(quickDays)} दिन
              </span>
            </div>
          </div>

          {/* Card 2: Paid Amount */}
          <div className="bg-white dark:bg-[#111B2E] rounded-xl p-4 border border-[#E4EAF2] dark:border-[#22314F] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] uppercase tracking-wide">
                  {language === 'hi'
                    ? 'कितना पैसा दिया (Paid Amount)'
                    : language === 'en'
                    ? 'Paid Amount'
                    : 'कति पैसा दियो / तिरेको रकम'}
                </h4>
                <p className="text-[11px] text-[#667085] dark:text-[#94A3B8] mt-0.5">
                  {language === 'ne'
                    ? 'ग्राहकले कति रुपैयाँ बुझायो?'
                    : language === 'hi'
                    ? 'ग्राहक ने कितने रुपये दिए?'
                    : 'How much money (Rs) did customer pay?'}
                </p>
              </div>
              <span className="text-xs font-bold text-[#155EEF] dark:text-[#93C5FD] tabular-nums shrink-0">
                {quickPaidAmount > 0
                  ? `रु ${quickPaidAmount.toLocaleString('en-IN')}`
                  : 'रु ०'}
              </span>
            </div>

            {/* Quick Paid Amount Preset Chips */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none text-xs font-semibold">
              {[
                { val: 0, label: 'रु ० (बाँकी)' },
                { val: 500, label: 'रु ५००' },
                { val: 1000, label: 'रु १,०००' },
                { val: 1500, label: 'रु १,५००' },
                { val: 2000, label: 'रु २,०००' },
                { val: 3000, label: 'रु ३,०००' },
                { val: quickTotalBill, label: `पूरा चुक्ता (रु ${quickTotalBill.toLocaleString('en-IN')})` },
              ].map((chip, idx) => {
                const isSelected = quickPaidAmount === chip.val;
                return (
                  <button
                    key={`${chip.val}-${idx}`}
                    type="button"
                    onClick={() => {
                      playTapSound();
                      setQuickPaidAmount(chip.val);
                      setQuickPaidInput(String(chip.val));
                    }}
                    className={`min-h-[34px] py-1.5 px-2.5 rounded-lg text-center whitespace-nowrap transition cursor-pointer active:scale-95 text-[11px] tabular-nums ${
                      isSelected
                        ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white font-semibold'
                        : 'bg-[#F7F9FC] dark:bg-[#17243D] text-[#667085] dark:text-[#94A3B8] border border-[#E4EAF2] dark:border-[#22314F] hover:text-[#172B4D] dark:hover:text-[#EFF4FB]'
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>

            {/* Paid Amount Input & Stepper */}
            <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#E4EAF2] dark:border-[#22314F]">
              <span className="text-xs text-[#667085] dark:text-[#94A3B8] font-semibold">
                {language === 'hi' ? 'दिया गया पैसा (रु):' : language === 'en' ? 'Amount Paid:' : 'दिएको पैसा (रु):'}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    playTapSound();
                    const next = Math.max(0, quickPaidAmount - 100);
                    setQuickPaidAmount(next);
                    setQuickPaidInput(String(next));
                  }}
                  className="w-9 h-9 rounded-lg bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] hover:bg-[#EFF4FF] dark:hover:bg-[#1E2E4D] active:scale-95 flex items-center justify-center text-[#172B4D] dark:text-[#EFF4FB] cursor-pointer"
                  title="-100"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <div className="relative">
                  <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-[#667085] dark:text-[#94A3B8] font-semibold pointer-events-none">
                    रु
                  </span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    value={quickPaidInput}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setQuickPaidInput(raw);
                      if (raw.trim() === '') {
                        setQuickPaidAmount(0);
                        return;
                      }
                      const parsed = parseFloat(raw);
                      if (!isNaN(parsed)) {
                        setQuickPaidAmount(Math.max(0, Math.round(parsed)));
                      }
                    }}
                    placeholder="0"
                    className="w-28 text-center py-2 pl-7 pr-2 bg-[#F7F9FC] dark:bg-[#0D1526] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-lg text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    playTapSound();
                    const next = quickPaidAmount + 100;
                    setQuickPaidAmount(next);
                    setQuickPaidInput(String(next));
                  }}
                  className="w-9 h-9 rounded-lg bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] hover:bg-[#EFF4FF] dark:hover:bg-[#1E2E4D] active:scale-95 flex items-center justify-center text-[#172B4D] dark:text-[#EFF4FB] cursor-pointer"
                  title="+100"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Quick Calc Result Card */}
          <div className="bg-[#12316B] dark:bg-[#0F1B33] rounded-xl p-4 sm:p-5 border border-[#0E2654] dark:border-[#1E325C] text-white space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 pr-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[11px] font-semibold tracking-wider text-[#93C5FD] uppercase">
                    {quickRemainingBill > 0 ? 'बाँकी रकम (REMAINING DUE)' : 'चुक्ता (PAID)'}
                  </span>
                  {quickAdvanceAmount > 0 ? (
                    <span className="text-[11px] font-semibold text-emerald-300 tabular-nums">
                      · अग्रिम: रु {quickAdvanceAmount.toLocaleString('en-IN')}
                    </span>
                  ) : (
                    <span className="text-[11px] font-semibold text-amber-300 tabular-nums">
                      · {quickRemainingBill > 0
                        ? `${formatDurationMonthDays(quickRemainingDays, language).text} बराबर बाँकी`
                        : '० बाँकी'}
                    </span>
                  )}
                </div>

                <div className="text-3xl font-extrabold text-white mt-1 flex items-baseline gap-1 tabular-nums">
                  <span className="text-amber-300 font-bold text-xl">रु</span>
                  <span>{quickRemainingBill.toLocaleString('en-IN')}</span>
                  {quickPaidAmount > 0 && (
                    <span className="text-xs font-semibold text-[#CBD8F5] line-through ml-2">
                      रु {quickTotalBill.toLocaleString('en-IN')}
                    </span>
                  )}
                </div>

                <p className="text-xs text-[#CBD8F5] mt-1 font-medium tabular-nums">
                  {`${quickTotalMilk} L · ${quickDays} दिन`}
                </p>
              </div>

              <div className="w-11 h-11 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
                <Milk className="w-5 h-5 text-[#93C5FD]" />
              </div>
            </div>

            {/* 3 Breakdown Columns: 1. कुल हिसाब | 2. दिएको पैसा | 3. बाँकी रकम */}
            <div className="grid grid-cols-3 gap-2 text-xs">
              {/* Card 1: Total Period */}
              <div className="p-2.5 rounded-lg bg-white/10 border border-white/15 flex flex-col justify-between">
                <span className="text-[10px] text-[#CBD8F5] font-medium block truncate">
                  १. कुल हिसाब
                </span>
                <p className="font-bold text-white text-sm mt-0.5 tabular-nums">
                  रु {quickTotalBill.toLocaleString('en-IN')}
                </p>
                <p className="text-[10px] text-[#93C5FD] font-medium truncate tabular-nums">
                  {toDevanagari(quickDays)} दिन ({quickTotalMilk} L)
                </p>
              </div>

              {/* Card 2: Paid Amount */}
              <div className="p-2.5 rounded-lg bg-white/10 border border-white/15 flex flex-col justify-between">
                <span className="text-[10px] text-[#CBD8F5] font-medium block truncate">
                  २. दिएको पैसा
                </span>
                <p className="font-bold text-emerald-300 text-sm mt-0.5 tabular-nums">
                  रु {quickPaidAmount.toLocaleString('en-IN')}
                </p>
                <p className="text-[10px] text-[#CBD8F5] font-medium truncate tabular-nums">
                  {quickPaidAmount > 0 && dailyMilkBill > 0
                    ? `${toDevanagari(quickPaidDays)} दिन बराबर`
                    : '० रु तिरेको'}
                </p>
              </div>

              {/* Card 3: Remaining Due */}
              <div className="p-2.5 rounded-lg bg-black/20 border border-amber-400/40 flex flex-col justify-between">
                <span className="text-[10px] text-amber-200 font-semibold block truncate">
                  ३. बाँकी रकम
                </span>
                <p className="font-bold text-amber-300 text-sm mt-0.5 tabular-nums">
                  रु {quickRemainingBill.toLocaleString('en-IN')}
                </p>
                <p className="text-[10px] text-[#CBD8F5] font-medium truncate tabular-nums">
                  {quickAdvanceAmount > 0
                    ? `अग्रिम: रु ${quickAdvanceAmount.toLocaleString('en-IN')}`
                    : quickRemainingBill > 0
                    ? `${quickRemainingMilk} L · ${toDevanagari(quickRemainingDays)} दिन`
                    : 'चुक्ता'}
                </p>
              </div>
            </div>

            {/* Quick Reference Strip */}
            <div className="p-2.5 bg-white/10 rounded-lg border border-white/15 flex items-center justify-between text-[11px] text-[#CBD8F5] tabular-nums">
              <span>
                <strong>१ दिन:</strong> रु {Math.round(dailyQty * rate)}
              </span>
              <span>
                <strong>७ दिन:</strong> रु {Math.round(7 * dailyQty * rate)}
              </span>
              <span>
                <strong>३० दिन:</strong> रु {Math.round(30 * dailyQty * rate)}
              </span>
            </div>

            {/* Action Buttons: रसीद | WhatsApp | कपि | सुरक्षित */}
            <div className="grid grid-cols-4 gap-2 pt-1">
              <button
                onClick={() => {
                  playTapSound();
                  setIsReceiptOpen(true);
                }}
                className="min-h-[42px] py-2 px-1 rounded-lg bg-amber-500 hover:bg-amber-400 active:scale-95 text-slate-950 font-semibold text-xs flex items-center justify-center gap-1 transition cursor-pointer"
              >
                <ReceiptIcon className="w-3.5 h-3.5" />
                <span>{t.receipt}</span>
              </button>
              <button
                onClick={handleWhatsAppShare}
                className="min-h-[42px] py-2 px-1 rounded-lg bg-[#155EEF] hover:bg-[#1249C4] active:scale-95 text-white font-semibold text-xs flex items-center justify-center gap-1 transition cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>{language === 'en' ? 'Share' : language === 'hi' ? 'शेयर' : 'साझा'}</span>
              </button>
              <button
                onClick={handleCopy}
                className="min-h-[42px] py-2 px-1 rounded-lg bg-white/15 hover:bg-white/25 active:scale-95 text-white font-semibold text-xs flex items-center justify-center gap-1 transition cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{t.copy}</span>
              </button>
              <button
                onClick={handleSaveToHistory}
                className="min-h-[42px] py-2 px-1 rounded-lg bg-white/15 hover:bg-white/25 active:scale-95 text-white font-semibold text-xs flex items-center justify-center gap-1 transition cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{t.save}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Sub-Tab 3: Daily Diary */}
      {subTab === 'diary' && (
        <div className="space-y-3.5">
          <div className="bg-white dark:bg-[#111B2E] rounded-xl p-4 border border-[#E4EAF2] dark:border-[#22314F] space-y-4">
            <div>
              <h4 className="text-sm font-bold text-[#172B4D] dark:text-[#EFF4FB] flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-[#155EEF] dark:text-[#93C5FD]" />
                <span>दैनिक दूध टिपोट डायरी</span>
              </h4>
              <p className="text-xs text-[#667085] dark:text-[#94A3B8] mt-0.5">बिहान र बेलुकाको दूध छुट्टाएर टिप्नुहोस्</p>
            </div>

            <div className="space-y-3">
              <div>
                <NepaliBSDatePicker
                  label="नेपाली मिति (Date - वि.सं.):"
                  value={diaryDate}
                  onChange={(iso) => setDiaryDate(iso)}
                  language={language}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-[#667085] dark:text-[#94A3B8] block mb-1">बिहान (Ltr):</label>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.25"
                    value={morningLtr}
                    onChange={(e) => setMorningLtr(e.target.value)}
                    className="w-full bg-[#F7F9FC] dark:bg-[#0D1526] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-lg py-2.5 px-3 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-[#667085] dark:text-[#94A3B8] block mb-1">बेलुका (Ltr):</label>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.25"
                    value={eveningLtr}
                    onChange={(e) => setEveningLtr(e.target.value)}
                    className="w-full bg-[#F7F9FC] dark:bg-[#0D1526] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-lg py-2.5 px-3 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                  />
                </div>
              </div>

              <button
                onClick={handleSaveDiaryEntry}
                className="w-full min-h-[44px] py-3 bg-[#155EEF] hover:bg-[#1249C4] dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8] active:scale-[0.99] text-white rounded-xl font-semibold text-xs flex items-center justify-center gap-2 transition cursor-pointer"
              >
                <Save className="w-4 h-4" />
                <span>डायरीमा सुरक्षित गर्नुहोस्</span>
              </button>
            </div>
          </div>

          {/* Past Diary Records List */}
          <div className="bg-white dark:bg-[#111B2E] rounded-xl p-4 border border-[#E4EAF2] dark:border-[#22314F] space-y-3">
            <h5 className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] flex items-center justify-between">
              <span>रेकर्ड गरिएका दिनहरू ({diaryRecords.length})</span>
              <span className="text-xs text-[#155EEF] dark:text-[#93C5FD] tabular-nums">दर: रु {rate}/L</span>
            </h5>

            {diaryRecords.length === 0 ? (
              <p className="text-xs text-[#667085] dark:text-[#94A3B8] text-center py-4">कुनै डायरी रेकर्ड छैन।</p>
            ) : (
              <div className="space-y-2">
                {diaryRecords.map((rec) => (
                  <div
                    key={rec.id}
                    className="flex items-center justify-between p-3 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] text-xs"
                  >
                    <div>
                      <p className="font-bold text-[#172B4D] dark:text-[#EFF4FB] tabular-nums">{rec.date}</p>
                      <p className="text-[11px] text-[#667085] dark:text-[#94A3B8] tabular-nums">
                        बिहान: {rec.morningLtr}L · बेलुका: {rec.eveningLtr}L = {rec.totalLtr}L
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-[#155EEF] dark:text-[#93C5FD] tabular-nums">रु {rec.totalPrice}</span>
                      <button
                        onClick={() => handleDeleteDiary(rec.id)}
                        className="p-1.5 text-[#667085] dark:text-[#94A3B8] hover:text-rose-600 dark:hover:text-rose-400 transition cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Printable / Shareable Universal Receipt Modal */}
      <ReceiptModal
        isOpen={isReceiptOpen}
        onClose={() => setIsReceiptOpen(false)}
        moduleType="milk"
        title="दुध हिसाब बिल (Milk Ledger)"
        totalAmountText={formatCurrency(
          subTab === 'calendar' ? totalBillCalendar : quickTotalBill,
          currency,
          language
        )}
        initialPaidAmount={subTab === 'calendar' ? calendarPaidAmount : quickPaidAmount}
        items={[
          {
            label: 'दुध परिमाण (Milk Quantity)',
            value: `${subTab === 'calendar' ? totalMilkCalendar : quickTotalMilk} Liters`,
            quantity: subTab === 'calendar' ? totalMilkCalendar : quickTotalMilk,
            unit: 'Liters',
            rate: rate,
            subtotal: subTab === 'calendar' ? totalBillCalendar : quickTotalBill,
            details: `${dailyQty} L/दिन @ रु ${rate}/L × ${formatDurationMonthDays(subTab === 'calendar' ? effectiveDays : quickDays, language).text}`,
          },
          {
            label: 'कुल हिसाब अवधि (Total Duration)',
            value: formatDurationMonthDays(subTab === 'calendar' ? effectiveDays : quickDays, language).text,
            details: formatDurationMonthDays(subTab === 'calendar' ? effectiveDays : quickDays, language).text,
            subtotal: 0,
            isInfo: true,
          },
          {
            label: 'दैनिक दूध (Daily Supply)',
            value: `${dailyQty} L/दिन @ रु ${rate}/L`,
            details: `${dailyQty} L/दिन @ रु ${rate}/L`,
            subtotal: 0,
            isInfo: true,
          },
          ...((subTab === 'calendar' ? calendarPaidAmount : quickPaidAmount) > 0
            ? [
                {
                  label: 'बाँकी अवधि (Remaining Days)',
                  value: formatDurationMonthDays(subTab === 'calendar' ? calendarRemainingDays : quickRemainingDays, language).text,
                  details: `${formatDurationMonthDays(subTab === 'calendar' ? calendarRemainingDays : quickRemainingDays, language).text} बराबर बाँकी`,
                  subtotal: 0,
                  isInfo: true,
                },
              ]
            : []),
        ]}
        note="GHAULE CALCULATOR 100% Offline Milk Ledger"
        language={language}
      />
    </div>
  );
};
