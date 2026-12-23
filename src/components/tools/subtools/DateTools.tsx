import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Sun,
  Moon,
  Copy,
  Save,
  Check,
  CalendarDays,
  Flame,
} from 'lucide-react';
import { Language, Currency, CalculatorMeta } from '../../../types';
import { translations } from '../../../data/translations';
import { NepaliPatroView } from '../../panchang/NepaliPatroView';
import { NepaliBSDatePicker } from '../../common/NepaliBSDatePicker';
import {
  convertBSToAD,
  convertADToBS,
  calculatePanchang,
  BS_MIN_YEAR,
  BS_MAX_YEAR,
} from '../../../utils/panchangEngine';
import {
  toDevanagari,
  NEPALI_MONTHS,
  WEEKDAYS,
  bsToAd,
  getTodayBS,
  getBSDaysInMonth,
  formatBSDate,
  getFestivalForDay,
  BS_FESTIVALS,
  getBSMonthFirstDayOfWeek,
} from '../../../utils/nepaliCalendar';
import { playSuccessSound, playTapSound } from '../../../utils/audio';
import { saveCalculationToHistory } from '../../../utils/storage';
import { getToolName, getToolDesc } from '../../../data/calculatorList';
import { copyTextSafe } from '../../../utils/androidBridge';
import { loadToolDraft, saveToolDraft } from '../../../utils/toolDraftStorage';
import { useCalendarSystem, parseIsoDateParts } from '../../../utils/calendarPreference';

function getTithiInfo(bsYear: number, bsMonth: number, bsDay: number) {
  const ad = bsToAd(bsYear, bsMonth, bsDay);
  const p = calculatePanchang(ad, bsYear);
  return {
    tithiNe: p.tithi.ne,
    tithiHi: p.tithi.hi,
    tithiEn: p.tithi.en,
    pakshaNe: p.pakshaNe,
    pakshaHi: p.pakshaHi,
    pakshaEn: p.pakshaEn,
  };
}

interface DateToolsDraft {
  patroYear: number;
  patroMonth: number;
  selectedDay: number;
  convMode: 'bsToAd' | 'adToBs';
  bsYearInput: number;
  bsMonthInput: number;
  bsDayInput: number;
  adDateInput: string;
  birthYear: number;
  birthMonth: number;
  birthDay: number;
  diffDate1: string;
  diffDate2: string;
}

interface DateToolsProps {
  tool: CalculatorMeta;
  language: Language;
  currency: Currency;
  showToast: (msg: string) => void;
  onBack?: () => void;
}

export const DateTools: React.FC<DateToolsProps> = (props) => {
  if (props.tool.id === 'nepali-patro') {
    return (
      <NepaliPatroView
        language={props.language}
        currency={props.currency}
        showToast={props.showToast}
        onBack={props.onBack}
      />
    );
  }
  return <DateSubToolsInner {...props} />;
};

const DateSubToolsInner: React.FC<DateToolsProps> = ({
  tool,
  language,
  currency,
  showToast,
}) => {
  const t = translations[language];
  const [calendarSystem] = useCalendarSystem();
  const todayBs = useMemo(() => getTodayBS(), []);

  const initialDraftRef = useRef<Partial<DateToolsDraft> | null>(null);
  if (initialDraftRef.current === null) {
    initialDraftRef.current = loadToolDraft<DateToolsDraft>('subtools_dates') || {};
  }
  const draft = initialDraftRef.current;

  // --- 1. Bikram Sambat Patro Fallback State ---
  const [patroYear, setPatroYear] = useState<number>(draft.patroYear ?? todayBs.year);
  const [patroMonth, setPatroMonth] = useState<number>(draft.patroMonth ?? todayBs.month);
  const [selectedDay, setSelectedDay] = useState<number>(draft.selectedDay ?? todayBs.day);
  const [copiedDate, setCopiedDate] = useState<boolean>(false);

  // --- 2. Date Converter State ---
  const [convMode, setConvMode] = useState<'bsToAd' | 'adToBs'>(
    draft.convMode ?? (calendarSystem === 'ad' ? 'adToBs' : 'bsToAd')
  );
  const [bsYearInput, setBsYearInput] = useState<number>(draft.bsYearInput ?? todayBs.year);
  const [bsMonthInput, setBsMonthInput] = useState<number>(draft.bsMonthInput ?? todayBs.month);
  const [bsDayInput, setBsDayInput] = useState<number>(draft.bsDayInput ?? todayBs.day);
  const [adDateInput, setAdDateInput] = useState<string>(
    draft.adDateInput ?? (new Date().toISOString().split('T')[0] || '2026-11-07')
  );

  useEffect(() => {
    const maxDays = getBSDaysInMonth(bsYearInput, bsMonthInput);
    if (bsDayInput > maxDays) {
      setBsDayInput(maxDays);
    }
  }, [bsYearInput, bsMonthInput, bsDayInput]);

  // --- 3. Age Calculator State ---
  const [birthYear, setBirthYear] = useState<number>(draft.birthYear ?? 2055);
  const [birthMonth, setBirthMonth] = useState<number>(draft.birthMonth ?? 3);
  const [birthDay, setBirthDay] = useState<number>(draft.birthDay ?? 15);
  const [birthAdIso, setBirthAdIso] = useState<string>('1998-06-29');

  // --- 4. Date Diff State ---
  const [diffDate1, setDiffDate1] = useState<string>(draft.diffDate1 ?? '2026-01-01');
  const [diffDate2, setDiffDate2] = useState<string>(
    draft.diffDate2 ?? (new Date().toISOString().split('T')[0] || '2026-11-07')
  );

  useEffect(() => {
    saveToolDraft<DateToolsDraft>('subtools_dates', {
      patroYear,
      patroMonth,
      selectedDay,
      convMode,
      bsYearInput,
      bsMonthInput,
      bsDayInput,
      adDateInput,
      birthYear,
      birthMonth,
      birthDay,
      diffDate1,
      diffDate2,
    });
  }, [
    patroYear,
    patroMonth,
    selectedDay,
    convMode,
    bsYearInput,
    bsMonthInput,
    bsDayInput,
    adDateInput,
    birthYear,
    birthMonth,
    birthDay,
    diffDate1,
    diffDate2,
  ]);

  // --- Patro Calculations ---
  const daysInPatroMonth = useMemo(() => getBSDaysInMonth(patroYear, patroMonth), [patroYear, patroMonth]);
  const monthFirstDayOfWeek = useMemo(() => getBSMonthFirstDayOfWeek(patroYear, patroMonth), [patroYear, patroMonth]);

  const currentMonthObj = NEPALI_MONTHS[patroMonth - 1] || NEPALI_MONTHS[0];
  const currentMonthName =
    language === 'hi'
      ? currentMonthObj.nameHi
      : language === 'ne'
      ? currentMonthObj.nameNe
      : currentMonthObj.nameEn;

  const selectedDayAd = useMemo(() => bsToAd(patroYear, patroMonth, selectedDay), [patroYear, patroMonth, selectedDay]);
  const selectedDayWeekday = WEEKDAYS[selectedDayAd.getUTCDay()] || WEEKDAYS[0];
  const selectedDayFestival = useMemo(() => getFestivalForDay(patroMonth, selectedDay), [patroMonth, selectedDay]);
  const selectedDayTithi = useMemo(() => getTithiInfo(patroYear, patroMonth, selectedDay), [patroYear, patroMonth, selectedDay]);

  const handlePrevMonth = () => {
    playTapSound();
    if (patroMonth === 1) {
      setPatroYear((y) => Math.max(BS_MIN_YEAR, y - 1));
      setPatroMonth(12);
    } else {
      setPatroMonth((m) => m - 1);
    }
    setSelectedDay(1);
  };

  const handleNextMonth = () => {
    playTapSound();
    if (patroMonth === 12) {
      setPatroYear((y) => Math.min(BS_MAX_YEAR, y + 1));
      setPatroMonth(1);
    } else {
      setPatroMonth((m) => m + 1);
    }
    setSelectedDay(1);
  };

  const handleJumpToToday = () => {
    playTapSound();
    setPatroYear(todayBs.year);
    setPatroMonth(todayBs.month);
    setSelectedDay(todayBs.day);
    showToast(
      language === 'ne' || language === 'hi'
        ? `आज: ${formatBSDate(todayBs, language)}`
        : `Today: ${todayBs.year}/${todayBs.month}/${todayBs.day}`
    );
  };

  const handleCopySelectedDate = () => {
    playTapSound();
    const adStr = selectedDayAd.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
    const weekdayName =
      language === 'hi'
        ? selectedDayWeekday.fullHi
        : language === 'ne'
        ? selectedDayWeekday.fullNe
        : selectedDayWeekday.fullEn;
    const text =
      `GAULE BIKRAM SAMBAT CALENDAR\n` +
      `वि.सं. ${toDevanagari(patroYear)} ${currentMonthName} ${toDevanagari(selectedDay)} गते, ${weekdayName}\n` +
      `AD: ${adStr} (${selectedDayWeekday.fullEn})\n` +
      `तिथि: ${selectedDayTithi.tithiNe} (${selectedDayTithi.pakshaNe})\n` +
      (selectedDayFestival ? `चाडपर्व: ${selectedDayFestival.nameNe}\n` : '');

    void copyTextSafe(text).then((ok) => {
      if (ok) {
        setCopiedDate(true);
        setTimeout(() => setCopiedDate(false), 2000);
        showToast(t.copiedToast);
      } else {
        showToast('Copy unavailable');
      }
    });
  };

  // Convert BS to AD
  const bsToAdResult = useMemo(() => {
    try {
      const ad = convertBSToAD(bsYearInput, bsMonthInput, bsDayInput);
      const dayOfWeek = ad.getUTCDay();
      const wd = WEEKDAYS[dayOfWeek] || WEEKDAYS[0];
      const mNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      return {
        formatted: `${ad.getUTCDate()} ${mNames[ad.getUTCMonth()]} ${ad.getUTCFullYear()}`,
        dayName: language === 'hi' ? wd.fullHi : language === 'ne' ? wd.fullNe : wd.fullEn,
        dateObj: ad,
      };
    } catch {
      return { formatted: 'Invalid Date', dayName: '', dateObj: new Date() };
    }
  }, [bsYearInput, bsMonthInput, bsDayInput, language]);

  // Convert AD to BS
  const adToBsResult = useMemo(() => {
    try {
      const parts = adDateInput.split('-').map(Number);
      const d = new Date(Date.UTC(parts[0], (parts[1] || 1) - 1, parts[2] || 1));
      const bs = convertADToBS(d);
      const mObj = NEPALI_MONTHS[bs.month - 1] || NEPALI_MONTHS[0];
      const mName = language === 'hi' ? mObj.nameHi : language === 'ne' ? mObj.nameNe : mObj.nameEn;
      const wd = WEEKDAYS[bs.dayOfWeek] || WEEKDAYS[0];
      const wdName = language === 'hi' ? wd.fullHi : language === 'ne' ? wd.fullNe : wd.fullEn;
      const tithi = getTithiInfo(bs.year, bs.month, bs.day);
      const fest = getFestivalForDay(bs.month, bs.day);
      return {
        formatted: `वि.सं. ${toDevanagari(bs.year)} ${mName} ${toDevanagari(bs.day)} गते`,
        dayName: wdName,
        tithi: `${tithi.tithiNe} (${tithi.pakshaNe})`,
        festival: fest?.nameNe,
        bs,
      };
    } catch {
      return {
        formatted: 'Invalid Date',
        dayName: '',
        tithi: '',
        festival: null,
        bs: { year: 2083, month: 7, day: 22, dayOfWeek: 6 },
      };
    }
  }, [adDateInput, language]);

  // Age Calculation (Adapts automatically to BS or AD system from Settings)
  const ageResult = useMemo(() => {
    if (calendarSystem === 'ad') {
      const now = new Date();
      const todayY = now.getFullYear();
      const todayM = now.getMonth() + 1;
      const todayD = now.getDate();
      const parsed = parseIsoDateParts(birthAdIso) || { year: 1998, month: 6, day: 29 };

      let y = todayY - parsed.year;
      let m = todayM - parsed.month;
      let d = todayD - parsed.day;

      if (d < 0) {
        m -= 1;
        const prevMonthDays = new Date(Date.UTC(todayY, todayM - 1, 0)).getUTCDate();
        d += prevMonthDays;
      }
      if (m < 0) {
        y -= 1;
        m += 12;
      }

      const birthAd = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day));
      const todayAd = new Date(Date.UTC(todayY, todayM - 1, todayD));
      const diffTime = todayAd.getTime() - birthAd.getTime();
      const totalDays = Math.max(0, Math.floor(diffTime / 86400000));
      const daysToBirthday = Math.max(0, (12 - m) * 30 - d);
      return { years: Math.max(0, y), months: Math.max(0, m), days: Math.max(0, d), totalDays, daysToBirthday };
    }

    let y = todayBs.year - birthYear;
    let m = todayBs.month - birthMonth;
    let d = todayBs.day - birthDay;

    if (d < 0) {
      m -= 1;
      const prevM = todayBs.month === 1 ? 12 : todayBs.month - 1;
      const prevY = todayBs.month === 1 ? todayBs.year - 1 : todayBs.year;
      d += getBSDaysInMonth(prevY, prevM);
    }
    if (m < 0) {
      y -= 1;
      m += 12;
    }
    const birthAd = bsToAd(birthYear, birthMonth, birthDay);
    const todayAd = bsToAd(todayBs.year, todayBs.month, todayBs.day);
    const diffTime = todayAd.getTime() - birthAd.getTime();
    const totalDays = Math.max(0, Math.floor(diffTime / 86400000));
    const daysToBirthday = Math.max(0, (12 - m) * 30 - d);
    return { years: Math.max(0, y), months: Math.max(0, m), days: Math.max(0, d), totalDays, daysToBirthday };
  }, [calendarSystem, birthAdIso, birthYear, birthMonth, birthDay, todayBs]);

  // Date Diff Calculation
  const dateDiffResult = useMemo(() => {
    try {
      const d1 = new Date(diffDate1);
      const d2 = new Date(diffDate2);
      const diffMs = Math.abs(d2.getTime() - d1.getTime());
      const totalDays = Math.round(diffMs / (1000 * 60 * 60 * 24));
      const weeks = Math.floor(totalDays / 7);
      const remainingDays = totalDays % 7;
      const months = +(totalDays / 30.417).toFixed(1);
      return { totalDays, weeks, remainingDays, months };
    } catch {
      return { totalDays: 0, weeks: 0, remainingDays: 0, months: 0 };
    }
  }, [diffDate1, diffDate2]);

  const handleSaveCurrent = (title: string, summary: string, amount: number) => {
    playSuccessSound();
    saveCalculationToHistory({
      toolId: tool.id,
      toolName: getToolName(tool, language),
      date: new Date().toLocaleDateString('en-GB'),
      title,
      summary,
      amount,
      currency,
      details: {
        Tool: getToolName(tool, language),
        Date: new Date().toLocaleDateString('en-GB'),
      },
    });
    showToast(t.savedToast);
  };

  return (
    <div className="space-y-4 pb-24 select-none">
      {/* Tool Header Card */}
      <div className="neu-blue-panel p-4 rounded-2xl text-white">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-[15px] font-bold text-white truncate">
            {getToolName(tool, language)}
          </h4>
          <span className="bg-white/15 border border-white/20 text-[#DBEAFE] text-[10px] font-bold px-2.5 py-0.5 rounded-lg shrink-0">
            {calendarSystem === 'ad' ? 'ई.सं. (AD Date)' : 'वि.सं. पात्रो (BS)'}
          </span>
        </div>
        <p className="text-xs text-[#DBEAFE] mt-1">
          {getToolDesc(tool, language)}
        </p>
      </div>

      {/* 1. Fallback Nepali Patro */}
      {tool.id === 'nepali-patro' && (
        <div className="space-y-4">
          <div className="neu-card rounded-2xl p-4 space-y-3.5">
            <div className="flex items-center justify-between pb-2.5 border-b border-[var(--neu-border-subtle)]">
              <div>
                <div className="text-2xl font-extrabold text-[#2455C5] dark:text-[#7BA5FF] leading-none tabular-nums">
                  {toDevanagari(patroYear)}
                </div>
                <div className="text-xs text-[#68758A] dark:text-[#94A3B8] font-semibold mt-0.5 tabular-nums">
                  {patroYear - 57} / {patroYear - 56} AD
                </div>
              </div>
              <div className="text-right">
                <span className="text-base font-bold text-[#18243A] dark:text-[#EFF4FB] block">
                  {currentMonthName}
                </span>
                <span className="text-xs text-[#68758A] dark:text-[#94A3B8] font-semibold">
                  वि.सं. {toDevanagari(patroYear)}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  onClick={handlePrevMonth}
                  className="neu-btn p-2 rounded-xl text-[#18243A] dark:text-[#EFF4FB] cursor-pointer"
                  title="अघिल्लो महिना"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <button
                  onClick={handleNextMonth}
                  className="neu-btn p-2 rounded-xl text-[#18243A] dark:text-[#EFF4FB] cursor-pointer"
                  title="पछिल्लो महिना"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              </div>

              <div className="flex items-center gap-1.5 flex-1 justify-center">
                <select
                  value={patroMonth}
                  onChange={(e) => {
                    playTapSound();
                    setPatroMonth(parseInt(e.target.value));
                    setSelectedDay(1);
                  }}
                  className="neu-inset-sm focus:ring-2 focus:ring-[#2455C5]/35 rounded-xl py-1.5 px-2 text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] outline-none"
                >
                  {NEPALI_MONTHS.map((m) => (
                    <option key={m.bsMonth} value={m.bsMonth}>
                      {language === 'hi' ? m.nameHi : language === 'ne' ? m.nameNe : m.nameEn}
                    </option>
                  ))}
                </select>
                <select
                  value={patroYear}
                  onChange={(e) => {
                    playTapSound();
                    setPatroYear(parseInt(e.target.value));
                    setSelectedDay(1);
                  }}
                  className="neu-inset-sm focus:ring-2 focus:ring-[#2455C5]/35 rounded-xl py-1.5 px-2 text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] outline-none"
                >
                  {Array.from({ length: BS_MAX_YEAR - BS_MIN_YEAR + 1 }, (_, i) => BS_MIN_YEAR + i).map((y) => (
                    <option key={y} value={y}>
                      {toDevanagari(y)} BS
                    </option>
                  ))}
                </select>
              </div>

              <button
                onClick={handleJumpToToday}
                className="neu-btn py-1.5 px-3 rounded-xl text-[#2455C5] dark:text-[#7BA5FF] font-bold text-xs cursor-pointer"
              >
                आज
              </button>
            </div>

            <div className="grid grid-cols-7 gap-1 text-center text-xs font-bold pt-1">
              {WEEKDAYS.map((w, idx) => (
                <div
                  key={idx}
                  className={`py-1 rounded-lg ${
                    w.isHoliday ? 'text-rose-600 dark:text-rose-400' : 'text-[#68758A] dark:text-[#94A3B8]'
                  }`}
                >
                  {language === 'hi' ? w.shortHi : language === 'ne' ? w.shortNe : w.shortEn}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1.5 text-center text-xs pt-1">
              {Array.from({ length: monthFirstDayOfWeek }).map((_, idx) => (
                <div key={`empty-${idx}`} className="h-12" />
              ))}
              {Array.from({ length: daysInPatroMonth }).map((_, i) => {
                const dayNum = i + 1;
                const adDate = bsToAd(patroYear, patroMonth, dayNum);
                const isSaturday = (monthFirstDayOfWeek + i) % 7 === 6;
                const isToday =
                  patroYear === todayBs.year &&
                  patroMonth === todayBs.month &&
                  dayNum === todayBs.day;
                const isSelected = dayNum === selectedDay;
                const fest = getFestivalForDay(patroMonth, dayNum);

                return (
                  <button
                    key={dayNum}
                    onClick={() => {
                      playTapSound();
                      setSelectedDay(dayNum);
                    }}
                    className={`h-12 rounded-xl p-1 flex flex-col items-center justify-between relative cursor-pointer ${
                      isSelected
                        ? 'neu-btn-blue'
                        : isToday
                        ? 'neu-btn text-[#2455C5] dark:text-[#7BA5FF] ring-2 ring-[#2455C5]/40 font-bold'
                        : isSaturday
                        ? 'neu-btn text-rose-700 dark:text-rose-300 font-bold'
                        : 'neu-btn text-[#18243A] dark:text-[#EFF4FB] font-semibold'
                    }`}
                  >
                    <span className="text-xs leading-none font-bold">{toDevanagari(dayNum)}</span>
                    <span className={`text-[9px] leading-none tabular-nums ${isSelected ? 'text-[#DBEAFE]' : 'text-[#68758A] dark:text-[#94A3B8]'}`}>
                      {adDate.getDate()}
                    </span>
                    {fest && (
                      <span
                        className={`absolute top-1 right-1 w-1.5 h-1.5 rounded-full ${
                          isSelected ? 'bg-[#FDE68A]' : 'bg-rose-600'
                        }`}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="neu-blue-panel text-white rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-white/15 pb-3">
              <div>
                <span className="text-[11px] text-[#FDE68A] font-bold uppercase tracking-wider">
                  {language === 'ne' ? 'छानिएको मिति विवरण' : language === 'hi' ? 'चयनित तारीख विवरण' : 'Selected Date Details'}
                </span>
                <h3 className="text-base font-bold text-white mt-0.5">
                  वि.सं. {toDevanagari(patroYear)} {currentMonthName} {toDevanagari(selectedDay)} गते,{' '}
                  {language === 'hi' ? selectedDayWeekday.fullHi : language === 'ne' ? selectedDayWeekday.fullNe : selectedDayWeekday.fullEn}
                </h3>
                <p className="text-xs text-[#DBEAFE] mt-0.5">
                  AD: {selectedDayAd.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })} ({selectedDayWeekday.fullEn})
                </p>
              </div>
              <button
                onClick={handleCopySelectedDate}
                className="p-2.5 rounded-xl bg-white/15 hover:bg-white/25 border border-white/20 text-white flex items-center gap-1 text-xs font-bold cursor-pointer"
              >
                {copiedDate ? <Check className="w-4 h-4 text-[#BFDBFE]" /> : <Copy className="w-4 h-4" />}
                <span>{copiedDate ? 'Copied' : 'Copy'}</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="p-3 bg-white/12 rounded-xl border border-white/15 space-y-0.5">
                <span className="text-[#DBEAFE] text-[10px] flex items-center gap-1 font-semibold">
                  <Moon className="w-3 h-3 text-[#BFDBFE]" />
                  <span>पञ्चाङ्ग तिथि (Tithi)</span>
                </span>
                <p className="font-bold text-[#BFDBFE] text-xs">{selectedDayTithi.tithiNe}</p>
                <p className="text-[10px] text-[#DBEAFE]">{selectedDayTithi.pakshaNe}</p>
              </div>
              <div className="p-3 bg-white/12 rounded-xl border border-white/15 space-y-0.5">
                <span className="text-[#DBEAFE] text-[10px] flex items-center gap-1 font-semibold">
                  <Sun className="w-3 h-3 text-[#FDE68A]" />
                  <span>सूर्योदय / सूर्यास्त</span>
                </span>
                <p className="font-bold text-[#FDE68A] text-xs tabular-nums">०६:१९ AM • ०५:१४ PM</p>
                <p className="text-[10px] text-[#DBEAFE]">दिनमान: २७ घडी २८ पला</p>
              </div>
            </div>

            {selectedDayFestival && (
              <div className="p-3 bg-rose-500/20 border border-rose-400/30 rounded-xl flex items-center gap-2.5">
                <Flame className="w-4 h-4 text-[#FDE68A] shrink-0" />
                <div className="min-w-0">
                  <p className="font-bold text-white text-xs truncate">
                    {language === 'hi' ? selectedDayFestival.nameHi : selectedDayFestival.nameNe}
                  </p>
                  <p className="text-[10px] text-rose-100">
                    {selectedDayFestival.isHoliday ? 'सार्वजनिक बिदा (Public Holiday)' : 'चाडपर्व उत्सव'}
                  </p>
                </div>
              </div>
            )}

            <button
              onClick={() =>
                handleSaveCurrent(
                  'Bikram Sambat Patro',
                  `वि.सं. ${patroYear} ${currentMonthName} ${selectedDay} | ${selectedDayTithi.tithiNe}`,
                  selectedDay
                )
              }
              className="w-full min-h-[44px] bg-white text-[#1B42A3] hover:bg-[#EAF0F8] rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
            >
              <Save className="w-4 h-4" />
              <span>{language === 'ne' ? 'यो मिति सुरक्षित गर्नुहोस्' : 'Save this BS Date'}</span>
            </button>
          </div>

          <div className="neu-card rounded-2xl p-4 space-y-2.5">
            <span className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] flex items-center gap-2">
              <CalendarDays className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF]" />
              <span>{currentMonthName} महिनाका मुख्य चाडपर्वहरू ({(BS_FESTIVALS[patroMonth] || []).length}):</span>
            </span>
            {(BS_FESTIVALS[patroMonth] || []).length === 0 ? (
              <p className="text-xs text-[#68758A] dark:text-[#94A3B8] py-3 text-center">
                यस महिना कुनै विशेष सार्वजनिक बिदा छैन।
              </p>
            ) : (
              <div className="space-y-2">
                {(BS_FESTIVALS[patroMonth] || []).map((fest) => {
                  const isCurSel = fest.day === selectedDay;
                  return (
                    <div
                      key={fest.nameNe}
                      onClick={() => { playTapSound(); setSelectedDay(fest.day); }}
                      className={`flex justify-between items-center p-2.5 rounded-xl text-xs cursor-pointer ${
                        isCurSel
                          ? 'neu-btn-blue'
                          : 'neu-pressable'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <span className={`w-7 h-7 rounded-lg font-bold text-[11px] flex items-center justify-center ${
                          isCurSel
                            ? 'bg-white/20 text-white'
                            : 'neu-inset-sm text-[#2455C5] dark:text-[#7BA5FF]'
                        }`}>
                          {toDevanagari(fest.day)}
                        </span>
                        <div>
                          <p className={`font-bold ${isCurSel ? 'text-white' : 'text-[#18243A] dark:text-[#EFF4FB]'}`}>
                            {language === 'hi' ? fest.nameHi : fest.nameNe}
                          </p>
                          <p className={`text-[10px] ${isCurSel ? 'text-[#DBEAFE]' : 'text-[#68758A] dark:text-[#94A3B8]'}`}>
                            {fest.isHoliday ? 'सार्वजनिक बिदा' : 'पर्व'}
                          </p>
                        </div>
                      </div>
                      <span className={`text-[11px] font-bold ${isCurSel ? 'text-white' : 'text-[#2455C5] dark:text-[#7BA5FF]'}`}>
                        {toDevanagari(fest.day)} गते ›
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 2. DATE CONVERTER (BS ⇄ AD) */}
      {tool.id === 'date-conv' && (
        <div className="space-y-3.5">
          <div className="grid grid-cols-2 bg-[#EEF2F7] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] p-1 rounded-xl text-xs font-bold gap-1">
            <button
              onClick={() => { playTapSound(); setConvMode('bsToAd'); }}
              className={`min-h-[40px] rounded-lg transition cursor-pointer ${
                convMode === 'bsToAd' ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white' : 'text-[#667085] dark:text-[#94A3B8]'
              }`}
            >
              वि.सं. (BS) → ई.सं. (AD)
            </button>
            <button
              onClick={() => { playTapSound(); setConvMode('adToBs'); }}
              className={`min-h-[40px] rounded-lg transition cursor-pointer ${
                convMode === 'adToBs' ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white' : 'text-[#667085] dark:text-[#94A3B8]'
              }`}
            >
              ई.सं. (AD) → वि.सं. (BS)
            </button>
          </div>

          <div className="bg-white dark:bg-[#111B2E] rounded-xl p-4 border border-[#E4EAF2] dark:border-[#22314F] space-y-3">
            {convMode === 'bsToAd' ? (
              <div className="space-y-2.5">
                <span className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block">
                  नेपाली मिति छान्नुहोस् (Bikram Sambat BS):
                </span>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="text-[11px] font-semibold text-[#667085] dark:text-[#94A3B8] block mb-1">वर्ष (Year)</label>
                    <select
                      value={bsYearInput}
                      onChange={(e) => setBsYearInput(parseInt(e.target.value))}
                      className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2 px-1 text-center text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                    >
                      {Array.from({ length: BS_MAX_YEAR - BS_MIN_YEAR + 1 }, (_, i) => BS_MIN_YEAR + i).map((y) => (
                        <option key={y} value={y}>
                          {y} ({toDevanagari(y)})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#667085] dark:text-[#94A3B8] block mb-1">महिना (Month)</label>
                    <select
                      value={bsMonthInput}
                      onChange={(e) => setBsMonthInput(parseInt(e.target.value))}
                      className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2 px-1 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none"
                    >
                      {NEPALI_MONTHS.map((m) => (
                        <option key={m.bsMonth} value={m.bsMonth}>
                          {m.nameNe} ({m.bsMonth})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#667085] dark:text-[#94A3B8] block mb-1">
                      गते (1-{getBSDaysInMonth(bsYearInput, bsMonthInput)})
                    </label>
                    <input
                      type="number"
                      min="1"
                      max={getBSDaysInMonth(bsYearInput, bsMonthInput)}
                      value={bsDayInput}
                      onChange={(e) => {
                        const maxD = getBSDaysInMonth(bsYearInput, bsMonthInput);
                        setBsDayInput(Math.max(1, Math.min(maxD, parseInt(e.target.value) || 1)));
                      }}
                      className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2 text-center text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                    />
                  </div>
                </div>
                <div className="text-[11px] text-[#667085] dark:text-[#94A3B8] text-center pt-1">
                  प्रमाणित दायरा: वि.सं. २०६० देखि २०९० सम्म (100% Offline Certified)
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block mb-1">
                  अंग्रेजी मिति छान्नुहोस् (Gregorian AD Date):
                </label>
                <input
                  type="date"
                  value={adDateInput}
                  min="2003-04-14"
                  max="2034-04-13"
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val < '2003-04-14') setAdDateInput('2003-04-14');
                    else if (val > '2034-04-13') setAdDateInput('2034-04-13');
                    else setAdDateInput(val);
                  }}
                  className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2.5 px-3 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                />
                <div className="text-[11px] text-[#667085] dark:text-[#94A3B8] flex items-center justify-between pt-1">
                  <span>दायरा: 2003-04-14 देखि 2034-04-13</span>
                  <span className="text-[#155EEF] dark:text-[#93C5FD] font-bold">BS 2060 – 2090</span>
                </div>
              </div>
            )}
          </div>

          <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white rounded-xl p-4 border border-[#0E2654] dark:border-[#1E325C] space-y-3 text-center">
            <span className="text-[11px] text-[#93C5FD] font-semibold uppercase tracking-wider">
              {convMode === 'bsToAd' ? 'अंग्रेजी रूपान्तरण (AD Gregorian Date)' : 'नेपाली रूपान्तरण (BS Bikram Sambat)'}
            </span>
            <div className="text-2xl font-extrabold text-[#FDE68A] tabular-nums">
              {convMode === 'bsToAd' ? bsToAdResult.formatted : adToBsResult.formatted}
            </div>
            <div className="p-2.5 rounded-lg bg-white/10 border border-white/15 text-xs space-y-1">
              <p className="font-bold text-white">
                बार: {convMode === 'bsToAd' ? bsToAdResult.dayName : adToBsResult.dayName}
              </p>
              {convMode === 'adToBs' && adToBsResult.tithi && (
                <p className="text-[#93C5FD] text-[11px]">तिथि: {adToBsResult.tithi}</p>
              )}
            </div>
            <button
              onClick={() =>
                handleSaveCurrent(
                  'Date Converter',
                  convMode === 'bsToAd'
                    ? `${bsYearInput}/${bsMonthInput}/${bsDayInput} BS -> ${bsToAdResult.formatted} AD`
                    : `${adDateInput} AD -> ${adToBsResult.formatted}`,
                  1
                )
              }
              className="w-full min-h-[42px] bg-white text-[#12316B] hover:bg-[#EFF4FF] rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>मिति सुरक्षित गर्नुहोस्</span>
            </button>
          </div>
        </div>
      )}

      {/* 3. AGE CALCULATOR */}
      {tool.id === 'age-calc' && (
        <div className="space-y-3.5">
          <div className="bg-white dark:bg-[#111B2E] rounded-xl p-4 border border-[#E4EAF2] dark:border-[#22314F] space-y-3">
            {calendarSystem === 'ad' ? (
              <div>
                <NepaliBSDatePicker
                  calendarSystemOverride="ad"
                  label="जन्म मिति (Date of Birth - AD):"
                  value={birthAdIso}
                  onChange={(iso, bs) => {
                    setBirthAdIso(iso);
                    setBirthYear(bs.year);
                    setBirthMonth(bs.month);
                    setBirthDay(bs.day);
                  }}
                  language={language}
                  testId="age-calc-ad-picker"
                />
              </div>
            ) : (
              <>
                <span className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block">
                  जन्म मिति (Date of Birth - वि.सं.):
                </span>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="text-[11px] font-semibold text-[#667085] dark:text-[#94A3B8] block mb-1">जन्म वर्ष</label>
                    <input
                      type="number"
                      value={birthYear}
                      onChange={(e) => setBirthYear(parseInt(e.target.value) || 2050)}
                      className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2 text-center text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#667085] dark:text-[#94A3B8] block mb-1">महिना</label>
                    <select
                      value={birthMonth}
                      onChange={(e) => setBirthMonth(parseInt(e.target.value) || 1)}
                      className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2 px-1 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none"
                    >
                      {NEPALI_MONTHS.map((m) => (
                        <option key={m.bsMonth} value={m.bsMonth}>
                          {m.nameNe}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#667085] dark:text-[#94A3B8] block mb-1">गते</label>
                    <input
                      type="number"
                      value={birthDay}
                      onChange={(e) => setBirthDay(parseInt(e.target.value) || 1)}
                      className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2 text-center text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                    />
                  </div>
                </div>
              </>
            )}
          </div>

          <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white rounded-xl p-4 border border-[#0E2654] dark:border-[#1E325C] space-y-3.5 text-center">
            <span className="text-[11px] text-[#93C5FD] font-semibold uppercase tracking-wider">यथार्थ उमेर (Exact Age)</span>
            <div className="text-2xl sm:text-3xl font-extrabold text-white tabular-nums">
              {ageResult.years} वर्ष, {ageResult.months} महिना, {ageResult.days} दिन
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="p-2.5 bg-white/10 rounded-lg border border-white/15">
                <span className="text-[#CBD8F5] text-[10px]">बाँचेको जम्मा दिन</span>
                <p className="font-bold text-[#FDE68A] text-xs mt-0.5 tabular-nums">
                  {ageResult.totalDays.toLocaleString('en-IN')} दिन
                </p>
              </div>
              <div className="p-2.5 bg-white/10 rounded-lg border border-white/15">
                <span className="text-[#CBD8F5] text-[10px]">अर्को जन्मदिन आउन</span>
                <p className="font-bold text-[#93C5FD] text-xs mt-0.5 tabular-nums">
                  {ageResult.daysToBirthday} दिन बाँकी
                </p>
              </div>
            </div>
            <button
              onClick={() =>
                handleSaveCurrent(
                  'Age Calculation',
                  `${ageResult.years}y ${ageResult.months}m ${ageResult.days}d`,
                  ageResult.years
                )
              }
              className="w-full min-h-[42px] bg-white text-[#12316B] hover:bg-[#EFF4FF] rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>उमेर सुरक्षित गर्नुहोस्</span>
            </button>
          </div>
        </div>
      )}

      {/* 4. DATE DIFF */}
      {tool.id === 'date-diff' && (
        <div className="space-y-3.5">
          <div className="bg-white dark:bg-[#111B2E] rounded-xl p-4 border border-[#E4EAF2] dark:border-[#22314F] space-y-3">
            <div>
              <NepaliBSDatePicker
                label="सुरु मिति (Start Date - वि.सं.):"
                value={diffDate1}
                onChange={(iso) => setDiffDate1(iso)}
                language={language}
              />
            </div>
            <div>
              <NepaliBSDatePicker
                label="अन्तिम मिति (End Date - वि.सं.):"
                value={diffDate2}
                onChange={(iso) => setDiffDate2(iso)}
                language={language}
              />
            </div>
          </div>

          <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white rounded-xl p-4 border border-[#0E2654] dark:border-[#1E325C] space-y-3.5 text-center">
            <span className="text-[11px] text-[#93C5FD] font-semibold uppercase tracking-wider">कुल दिन अन्तर (Total Days Difference)</span>
            <div className="text-3xl font-extrabold text-[#FDE68A] tabular-nums">
              {dateDiffResult.totalDays} दिन
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="p-2.5 bg-white/10 rounded-lg border border-white/15">
                <span className="text-[#CBD8F5] text-[10px]">हप्ता तथा दिन</span>
                <p className="font-bold text-white text-xs mt-0.5 tabular-nums">
                  {dateDiffResult.weeks} हप्ता {dateDiffResult.remainingDays} दिन
                </p>
              </div>
              <div className="p-2.5 bg-white/10 rounded-lg border border-white/15">
                <span className="text-[#CBD8F5] text-[10px]">लगभग महिना</span>
                <p className="font-bold text-[#93C5FD] text-xs mt-0.5 tabular-nums">
                  {dateDiffResult.months} महिना
                </p>
              </div>
            </div>
            <button
              onClick={() =>
                handleSaveCurrent(
                  'Date Difference',
                  `${dateDiffResult.totalDays} Days`,
                  dateDiffResult.totalDays
                )
              }
              className="w-full min-h-[42px] bg-white text-[#12316B] hover:bg-[#EFF4FF] rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>हिसाब सुरक्षित गर्नुहोस्</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
