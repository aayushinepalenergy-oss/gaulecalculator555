import React, { useState, useMemo, useEffect } from 'react';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  X,
  Check,
  RotateCcw,
} from 'lucide-react';
import {
  BS_MIN_YEAR,
  BS_MAX_YEAR,
  NEPALI_MONTHS,
  WEEKDAYS,
  getBSMonthName,
  getWeekdayShort,
  toDevanagari,
  getBSDaysInMonth,
  getBSMonthFirstDayOfWeek,
  bsToAd,
  adToBs,
  getTodayBS,
} from '../../utils/nepaliCalendar';
import {
  CalendarSystem,
  formatIsoAdDate,
  getAdDaysInMonth,
  getAdMonthFirstDayOfWeek,
  getAdMonthName,
  parseIsoDateParts,
  useCalendarSystem,
} from '../../utils/calendarPreference';
import { playTapSound, playSuccessSound } from '../../utils/audio';
import { Language } from '../../types';
import { localizeNumberString } from '../../utils/universalTranslator';
import { pick5 } from '../../utils/i18nHelper';

export interface NepaliBSDatePickerProps {
  value?: string; // ISO date string "YYYY-MM-DD"
  onChange: (dateIso: string, bsDate: { year: number; month: number; day: number; formatted: string }) => void;
  label?: string;
  placeholder?: string;
  inline?: boolean;
  className?: string;
  buttonClassName?: string;
  minYear?: number;
  maxYear?: number;
  language?: Language;
  disabled?: boolean;
  calendarSystemOverride?: CalendarSystem;
  testId?: string;
}

function adaptLabelForCalendarSystem(label: string | undefined, system: CalendarSystem): string | undefined {
  if (!label || system === 'bs') return label;
  return label
    .replace(/\(BS Calendar\)/gi, '(AD Calendar)')
    .replace(/\(Start Date - वि\.सं\.\)/gi, '(Start Date - AD)')
    .replace(/\(End Date - वि\.सं\.\)/gi, '(End Date - AD)')
    .replace(/\(Date - वि\.सं\.\)/gi, '(Date - AD)')
    .replace(/\(वि\.सं\.\)/gi, '(AD)')
    .replace(/\(BS\)/gi, '(AD)')
    .replace(/- वि\.सं\./gi, '- AD')
    .replace(/नेपाली मिति/gi, 'अंग्रेजी मिति')
    .replace(/नेपाली तारीख/gi, 'अंग्रेजी तारीख');
}

export const NepaliBSDatePicker: React.FC<NepaliBSDatePickerProps> = ({
  value,
  onChange,
  label,
  placeholder,
  inline = false,
  className = '',
  buttonClassName = '',
  minYear = BS_MIN_YEAR,
  maxYear = BS_MAX_YEAR,
  language = 'ne',
  disabled = false,
  calendarSystemOverride,
  testId,
}) => {
  const [globalCalendarSystem] = useCalendarSystem();
  const activeSystem: CalendarSystem = calendarSystemOverride || globalCalendarSystem;
  const isAdMode = activeSystem === 'ad';

  const resolvedLabel = adaptLabelForCalendarSystem(label, activeSystem);

  const effectivePlaceholder =
    placeholder ||
    (isAdMode
      ? pick5(language, {
          en: 'Select AD Date',
          hi: 'अंग्रेजी तारीख चुनें',
          bho: 'अंग्रेजी तारीख चुनीं',
          mai: 'अंग्रेजी तिथि चुनू',
          ne: 'अंग्रेजी मिति छान्नुहोस्',
        })
      : pick5(language, {
          en: 'Select Nepali Date',
          hi: 'नेपाली तारीख चुनें',
          bho: 'नेपाली तारीख चुनीं',
          mai: 'नेपाली तारीख चुनू',
          ne: 'नेपाली मिति छान्नुहोस्',
        }));

  // Strict active boundary enforcement [BS 2060 to BS 2090] (~2003 to 2034 AD)
  const effectiveMinYear = Math.max(BS_MIN_YEAR, minYear ?? BS_MIN_YEAR);
  const effectiveMaxYear = Math.min(BS_MAX_YEAR, maxYear ?? BS_MAX_YEAR);
  const effectiveMinAdYear = Math.max(2003, effectiveMinYear - 57);
  const effectiveMaxAdYear = Math.min(2034, effectiveMaxYear - 56);

  const todayBs = useMemo(() => getTodayBS(), []);
  const todayAdParts = useMemo(() => {
    const now = new Date();
    return {
      year: Math.max(effectiveMinAdYear, Math.min(effectiveMaxAdYear, now.getFullYear())),
      month: now.getMonth() + 1,
      day: now.getDate(),
    };
  }, [effectiveMinAdYear, effectiveMaxAdYear]);

  // Parse initial BS date from value or fallback to today with hard boundary clamping
  const initialBs = useMemo(() => {
    if (!value) return todayBs;
    try {
      const parsed = parseIsoDateParts(value);
      const d = parsed
        ? new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day))
        : new Date(value);
      if (isNaN(d.getTime())) return todayBs;
      const bs = adToBs(d);
      const safeYear = Math.max(effectiveMinYear, Math.min(effectiveMaxYear, bs.year));
      const maxDays = getBSDaysInMonth(safeYear, bs.month);
      const safeDay = Math.max(1, Math.min(maxDays, bs.day));
      return { year: safeYear, month: bs.month, day: safeDay, dayOfWeek: bs.dayOfWeek };
    } catch {
      return todayBs;
    }
  }, [value, todayBs, effectiveMinYear, effectiveMaxYear]);

  // Parse initial AD date from value or fallback to today
  const initialAd = useMemo(() => {
    if (!value) return todayAdParts;
    const parsed = parseIsoDateParts(value);
    if (!parsed) return todayAdParts;
    const safeYear = Math.max(effectiveMinAdYear, Math.min(effectiveMaxAdYear, parsed.year));
    const maxDays = getAdDaysInMonth(safeYear, parsed.month);
    const safeDay = Math.max(1, Math.min(maxDays, parsed.day));
    return { year: safeYear, month: parsed.month, day: safeDay };
  }, [value, todayAdParts, effectiveMinAdYear, effectiveMaxAdYear]);

  const [isOpen, setIsOpen] = useState<boolean>(inline);
  // BS view state
  const [currentYear, setCurrentYear] = useState<number>(initialBs.year);
  const [currentMonth, setCurrentMonth] = useState<number>(initialBs.month);
  const [selectedDay, setSelectedDay] = useState<number>(initialBs.day);

  // AD view state
  const [currentAdYear, setCurrentAdYear] = useState<number>(initialAd.year);
  const [currentAdMonth, setCurrentAdMonth] = useState<number>(initialAd.month);
  const [selectedAdDay, setSelectedAdDay] = useState<number>(initialAd.day);

  // Sync internal view when value prop changes externally
  useEffect(() => {
    if (value) {
      try {
        const parsed = parseIsoDateParts(value);
        const d = parsed
          ? new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day))
          : new Date(value);
        if (!isNaN(d.getTime())) {
          const bs = adToBs(d);
          const safeYear = Math.max(effectiveMinYear, Math.min(effectiveMaxYear, bs.year));
          const maxDays = getBSDaysInMonth(safeYear, bs.month);
          const safeDay = Math.max(1, Math.min(maxDays, bs.day));
          setCurrentYear(safeYear);
          setCurrentMonth(bs.month);
          setSelectedDay(safeDay);

          const adY = Math.max(effectiveMinAdYear, Math.min(effectiveMaxAdYear, d.getUTCFullYear()));
          const adM = d.getUTCMonth() + 1;
          const maxAdDays = getAdDaysInMonth(adY, adM);
          const adD = Math.max(1, Math.min(maxAdDays, d.getUTCDate()));
          setCurrentAdYear(adY);
          setCurrentAdMonth(adM);
          setSelectedAdDay(adD);
        }
      } catch {
        // keep current
      }
    }
  }, [value, effectiveMinYear, effectiveMaxYear, effectiveMinAdYear, effectiveMaxAdYear]);

  // BS Calendar calculations
  const daysInMonth = useMemo(() => getBSDaysInMonth(currentYear, currentMonth), [currentYear, currentMonth]);
  const firstDayOfWeek = useMemo(
    () => getBSMonthFirstDayOfWeek(currentYear, currentMonth),
    [currentYear, currentMonth]
  );

  // AD Calendar calculations
  const daysInAdMonth = useMemo(
    () => getAdDaysInMonth(currentAdYear, currentAdMonth),
    [currentAdYear, currentAdMonth]
  );
  const firstAdDayOfWeek = useMemo(
    () => getAdMonthFirstDayOfWeek(currentAdYear, currentAdMonth),
    [currentAdYear, currentAdMonth]
  );

  // Clamp selected day when month/year changes
  useEffect(() => {
    const maxDays = getBSDaysInMonth(currentYear, currentMonth);
    if (selectedDay > maxDays) setSelectedDay(maxDays);
  }, [currentYear, currentMonth, selectedDay]);

  useEffect(() => {
    const maxDays = getAdDaysInMonth(currentAdYear, currentAdMonth);
    if (selectedAdDay > maxDays) setSelectedAdDay(maxDays);
  }, [currentAdYear, currentAdMonth, selectedAdDay]);

  const numFmt = (n: number) => localizeNumberString(n, language);

  // BS header helpers
  const adYearStart = currentYear - 57;
  const adYearEnd = currentYear - 56;
  const adYearText = `${numFmt(adYearStart)} / ${numFmt(adYearEnd)} AD`;

  const selectedBsText = useMemo(() => {
    const sMonthName = getBSMonthName(currentMonth, language);
    return `${numFmt(selectedDay)} ${sMonthName} ${numFmt(currentYear)}`;
  }, [currentYear, currentMonth, selectedDay, language]);

  const selectedAdDateFromBs = useMemo(
    () => bsToAd(currentYear, currentMonth, selectedDay),
    [currentYear, currentMonth, selectedDay]
  );

  const selectedAdIsoFromBs = useMemo(() => {
    const y = selectedAdDateFromBs.getUTCFullYear();
    const m = String(selectedAdDateFromBs.getUTCMonth() + 1).padStart(2, '0');
    const d = String(selectedAdDateFromBs.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }, [selectedAdDateFromBs]);

  // AD header helpers
  const bsYearApproxRange = useMemo(() => {
    const startBs = adToBs(new Date(Date.UTC(currentAdYear, currentAdMonth - 1, 1)));
    const endBs = adToBs(new Date(Date.UTC(currentAdYear, currentAdMonth - 1, daysInAdMonth)));
    if (startBs.year === endBs.year) {
      return `${numFmt(startBs.year)} BS`;
    }
    return `${numFmt(startBs.year)} / ${numFmt(endBs.year)} BS`;
  }, [currentAdYear, currentAdMonth, daysInAdMonth, language]);

  const selectedAdIsoDirect = useMemo(() => {
    const m = String(currentAdMonth).padStart(2, '0');
    const d = String(selectedAdDay).padStart(2, '0');
    return `${currentAdYear}-${m}-${d}`;
  }, [currentAdYear, currentAdMonth, selectedAdDay]);

  const selectedBsEquivalentText = useMemo(() => {
    const d = new Date(Date.UTC(currentAdYear, currentAdMonth - 1, selectedAdDay));
    const bs = adToBs(d);
    const mName = getBSMonthName(bs.month, language);
    return language === 'en'
      ? `${bs.day} ${mName} ${bs.year} BS`
      : `${toDevanagari(bs.day)} ${mName} ${toDevanagari(bs.year)} वि.सं.`;
  }, [currentAdYear, currentAdMonth, selectedAdDay, language]);

  // Navigation handlers (BS & AD)
  const handlePrevMonth = () => {
    playTapSound();
    if (isAdMode) {
      if (currentAdMonth === 1) {
        if (currentAdYear > effectiveMinAdYear) {
          setCurrentAdYear((y) => y - 1);
          setCurrentAdMonth(12);
        }
      } else {
        setCurrentAdMonth((m) => m - 1);
      }
      return;
    }
    if (currentMonth === 1) {
      if (currentYear > effectiveMinYear) {
        setCurrentYear((y) => y - 1);
        setCurrentMonth(12);
      }
    } else {
      setCurrentMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    playTapSound();
    if (isAdMode) {
      if (currentAdMonth === 12) {
        if (currentAdYear < effectiveMaxAdYear) {
          setCurrentAdYear((y) => y + 1);
          setCurrentAdMonth(1);
        }
      } else {
        setCurrentAdMonth((m) => m + 1);
      }
      return;
    }
    if (currentMonth === 12) {
      if (currentYear < effectiveMaxYear) {
        setCurrentYear((y) => y + 1);
        setCurrentMonth(1);
      }
    } else {
      setCurrentMonth((m) => m + 1);
    }
  };

  const handlePrevYear = () => {
    playTapSound();
    if (isAdMode) {
      if (currentAdYear > effectiveMinAdYear) setCurrentAdYear((y) => y - 1);
      return;
    }
    if (currentYear > effectiveMinYear) setCurrentYear((y) => y - 1);
  };

  const handleNextYear = () => {
    playTapSound();
    if (isAdMode) {
      if (currentAdYear < effectiveMaxAdYear) setCurrentAdYear((y) => y + 1);
      return;
    }
    if (currentYear < effectiveMaxYear) setCurrentYear((y) => y + 1);
  };

  const handleJumpToToday = () => {
    playTapSound();
    if (isAdMode) {
      setCurrentAdYear(todayAdParts.year);
      setCurrentAdMonth(todayAdParts.month);
      setSelectedAdDay(todayAdParts.day);
      return;
    }
    const safeYear = Math.max(effectiveMinYear, Math.min(effectiveMaxYear, todayBs.year));
    setCurrentYear(safeYear);
    setCurrentMonth(todayBs.month);
    setSelectedDay(todayBs.day);
  };

  const handleSelectBsDay = (dayNum: number) => {
    playTapSound();
    const safeYear = Math.max(effectiveMinYear, Math.min(effectiveMaxYear, currentYear));
    const maxDays = getBSDaysInMonth(safeYear, currentMonth);
    const safeDay = Math.max(1, Math.min(maxDays, dayNum));
    setSelectedDay(safeDay);
    const ad = bsToAd(safeYear, currentMonth, safeDay);
    const y = ad.getUTCFullYear();
    const m = String(ad.getUTCMonth() + 1).padStart(2, '0');
    const d = String(ad.getUTCDate()).padStart(2, '0');
    const iso = `${y}-${m}-${d}`;

    const sMonthName = getBSMonthName(currentMonth, language);
    const formatted =
      language === 'en'
        ? `${safeDay} ${sMonthName} ${safeYear} BS`
        : `${toDevanagari(safeDay)} ${sMonthName} ${toDevanagari(safeYear)} वि.सं.`;

    onChange(iso, {
      year: safeYear,
      month: currentMonth,
      day: safeDay,
      formatted,
    });

    if (!inline) {
      setIsOpen(false);
    }
  };

  const handleSelectAdDay = (dayNum: number) => {
    playTapSound();
    const safeYear = Math.max(effectiveMinAdYear, Math.min(effectiveMaxAdYear, currentAdYear));
    const maxDays = getAdDaysInMonth(safeYear, currentAdMonth);
    const safeDay = Math.max(1, Math.min(maxDays, dayNum));
    setSelectedAdDay(safeDay);

    const m = String(currentAdMonth).padStart(2, '0');
    const d = String(safeDay).padStart(2, '0');
    const iso = `${safeYear}-${m}-${d}`;

    const adUtc = new Date(Date.UTC(safeYear, currentAdMonth - 1, safeDay));
    const bs = adToBs(adUtc);
    const sMonthName = getBSMonthName(bs.month, language);
    const formatted =
      language === 'en'
        ? `${bs.day} ${sMonthName} ${bs.year} BS`
        : `${toDevanagari(bs.day)} ${sMonthName} ${toDevanagari(bs.year)} वि.सं.`;

    onChange(iso, {
      year: bs.year,
      month: bs.month,
      day: bs.day,
      formatted,
    });

    if (!inline) {
      setIsOpen(false);
    }
  };

  const handleConfirm = () => {
    playSuccessSound();
    if (isAdMode) {
      handleSelectAdDay(selectedAdDay);
    } else {
      handleSelectBsDay(selectedDay);
    }
    if (!inline) {
      setIsOpen(false);
    }
  };

  // Trigger button primary & secondary text
  const displayBsPrimary = useMemo(() => {
    if (!value) return '';
    try {
      const parsed = parseIsoDateParts(value);
      const d = parsed
        ? new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day))
        : new Date(value);
      if (isNaN(d.getTime())) return '';
      const bs = adToBs(d);
      const mName = getBSMonthName(bs.month, language);
      return language === 'en'
        ? `${bs.day} ${mName} ${bs.year} BS`
        : `${toDevanagari(bs.day)} ${mName} ${toDevanagari(bs.year)} वि.सं.`;
    } catch {
      return '';
    }
  }, [value, language]);

  const displayAdIso = useMemo(() => {
    if (!value) return '';
    const parsed = parseIsoDateParts(value);
    if (!parsed) return '';
    const mm = String(parsed.month).padStart(2, '0');
    const dd = String(parsed.day).padStart(2, '0');
    return `${parsed.year}-${mm}-${dd} AD`;
  }, [value]);

  const displayAdPrimary = useMemo(() => {
    if (!value) return '';
    return formatIsoAdDate(value, language, true);
  }, [value, language]);

  const displayPrimaryButtonText = useMemo(() => {
    if (!value) return effectivePlaceholder;
    if (isAdMode) {
      return displayAdPrimary || effectivePlaceholder;
    }
    return displayBsPrimary || effectivePlaceholder;
  }, [value, isAdMode, displayAdPrimary, displayBsPrimary, effectivePlaceholder]);

  const displaySecondaryButtonText = useMemo(() => {
    if (!value) return '';
    if (isAdMode) {
      return displayBsPrimary ? `BS: ${displayBsPrimary}` : '';
    }
    return displayAdIso;
  }, [value, isAdMode, displayBsPrimary, displayAdIso]);

  const calendarContent = (
    <div
      data-testid="nepali-bs-calendar-dialog"
      data-calendar-system={activeSystem}
      className="bg-white dark:bg-[#111B2E] rounded-2xl p-4 sm:p-5 shadow-2xl border border-[#E4EAF2] dark:border-[#22314F] space-y-3.5 select-none text-[#172B4D] dark:text-[#EFF4FB] max-w-sm w-full mx-auto"
    >
      {/* 1. Modal Top Bar (if not inline) */}
      {!inline && (
        <div className="flex items-center justify-between border-b border-[#E4EAF2] dark:border-[#22314F] pb-2.5">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-lg bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] flex items-center justify-center">
              <CalendarIcon className="w-4 h-4 stroke-[2.2]" />
            </span>
            <div>
              <h3 className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                {isAdMode
                  ? pick5(language, {
                      en: 'English AD Calendar',
                      hi: 'अंग्रेजी कैलेंडर (AD / ई.सं.)',
                      bho: 'अंग्रेजी कैलेंडर (AD / ई.सं.)',
                      mai: 'अंग्रेजी कैलेंडर (AD / ई.सं.)',
                      ne: 'अंग्रेजी पात्रो (AD)',
                    })
                  : pick5(language, {
                      en: 'Nepali BS Calendar',
                      hi: 'नेपाली कैलेंडर (वि.सं.)',
                      bho: 'नेपाली कैलेंडर (वि.सं.)',
                      mai: 'नेपाली कैलेंडर (वि.सं.)',
                      ne: 'नेपाली पात्रो (वि.सं.)',
                    })}
              </h3>
              <p className="text-[10px] text-[#667085] dark:text-[#94A3B8] font-medium tabular-nums">
                {isAdMode
                  ? `${numFmt(effectiveMinAdYear)} – ${numFmt(effectiveMaxAdYear)} AD`
                  : `${numFmt(effectiveMinYear)} – ${numFmt(effectiveMaxYear)} BS`}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={() => setIsOpen(false)}
            className="p-2 rounded-lg hover:bg-[#F7F9FC] dark:hover:bg-[#17243D] text-[#667085] dark:text-[#94A3B8] transition active:scale-90 cursor-pointer"
            title={pick5(language, {
              en: 'Close',
              hi: 'बंद करें',
              bho: 'बंद करीं',
              mai: 'बंद करू',
              ne: 'बन्द गर्नुहोस्',
            })}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 2. Calendar Header */}
      <div className="bg-[#F7F9FC] dark:bg-[#17243D] rounded-xl p-3 border border-[#E4EAF2] dark:border-[#22314F] space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="text-left">
            <div className="text-2xl sm:text-3xl font-black text-[#155EEF] dark:text-[#93C5FD] tracking-tight leading-none tabular-nums">
              {isAdMode ? numFmt(currentAdYear) : numFmt(currentYear)}
            </div>
            <div className="text-[11px] font-semibold text-[#667085] dark:text-[#94A3B8] mt-0.5 tabular-nums">
              <small>{isAdMode ? bsYearApproxRange : adYearText}</small>
            </div>
          </div>

          <button
            type="button"
            onClick={handleJumpToToday}
            className="px-3 py-1.5 min-h-[34px] rounded-lg bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] active:scale-95 text-white text-[11px] font-bold transition flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>
              {pick5(language, {
                en: 'Today',
                hi: 'आज',
                bho: 'आज',
                mai: 'आई',
                ne: 'आज',
              })}
            </span>
          </button>
        </div>

        {/* Month Selector + Year Selector + Chevrons */}
        <div className="flex items-center justify-between gap-1 pt-2 border-t border-[#E4EAF2] dark:border-[#22314F]">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handlePrevYear}
              disabled={isAdMode ? currentAdYear <= effectiveMinAdYear : currentYear <= effectiveMinYear}
              className="p-1.5 rounded-lg bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] text-[#667085] dark:text-[#94A3B8] hover:bg-[#EFF4FF] dark:hover:bg-[#162B52] disabled:opacity-30 active:scale-90 transition cursor-pointer"
              title={pick5(language, {
                en: 'Previous Year',
                hi: 'पिछला साल',
                bho: 'पिछला साल',
                mai: 'पाछिला बरख',
                ne: 'अघिल्लो वर्ष',
              })}
            >
              <ChevronsLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handlePrevMonth}
              disabled={
                isAdMode
                  ? currentAdYear <= effectiveMinAdYear && currentAdMonth <= 1
                  : currentYear <= effectiveMinYear && currentMonth <= 1
              }
              className="p-1.5 rounded-lg bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] text-[#667085] dark:text-[#94A3B8] hover:bg-[#EFF4FF] dark:hover:bg-[#162B52] disabled:opacity-30 active:scale-90 transition cursor-pointer"
              title={pick5(language, {
                en: 'Previous Month',
                hi: 'पिछला महीना',
                bho: 'पिछला महीना',
                mai: 'पाछिला माह',
                ne: 'अघिल्लो महिना',
              })}
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-1.5 flex-1 justify-center">
            {isAdMode ? (
              <>
                <select
                  value={currentAdMonth}
                  onChange={(e) => {
                    playTapSound();
                    setCurrentAdMonth(parseInt(e.target.value, 10));
                  }}
                  className="py-1.5 px-2 rounded-lg bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none focus:border-[#155EEF] dark:focus:border-[#3B82F6] cursor-pointer"
                >
                  {Array.from({ length: 12 }, (_, idx) => idx + 1).map((m) => (
                    <option key={m} value={m}>
                      {getAdMonthName(m, language)} ({numFmt(m)})
                    </option>
                  ))}
                </select>
                <select
                  value={currentAdYear}
                  onChange={(e) => {
                    playTapSound();
                    const y = parseInt(e.target.value, 10);
                    setCurrentAdYear(Math.max(effectiveMinAdYear, Math.min(effectiveMaxAdYear, y)));
                  }}
                  className="py-1.5 px-2 rounded-lg bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none focus:border-[#155EEF] dark:focus:border-[#3B82F6] cursor-pointer tabular-nums"
                >
                  {Array.from({ length: effectiveMaxAdYear - effectiveMinAdYear + 1 }, (_, i) => effectiveMinAdYear + i).map(
                    (y) => (
                      <option key={y} value={y}>
                        {language === 'en' ? `${y} AD` : `${numFmt(y)} ई.सं.`}
                      </option>
                    )
                  )}
                </select>
              </>
            ) : (
              <>
                <select
                  value={currentMonth}
                  onChange={(e) => {
                    playTapSound();
                    setCurrentMonth(parseInt(e.target.value, 10));
                  }}
                  className="py-1.5 px-2 rounded-lg bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none focus:border-[#155EEF] dark:focus:border-[#3B82F6] cursor-pointer"
                >
                  {NEPALI_MONTHS.map((m) => (
                    <option key={m.bsMonth} value={m.bsMonth}>
                      {getBSMonthName(m.bsMonth, language)} ({numFmt(m.bsMonth)})
                    </option>
                  ))}
                </select>
                <select
                  value={currentYear}
                  onChange={(e) => {
                    playTapSound();
                    const selectedY = parseInt(e.target.value, 10);
                    const safeY = Math.max(effectiveMinYear, Math.min(effectiveMaxYear, selectedY));
                    setCurrentYear(safeY);
                  }}
                  className="py-1.5 px-2 rounded-lg bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none focus:border-[#155EEF] dark:focus:border-[#3B82F6] cursor-pointer tabular-nums"
                >
                  {Array.from({ length: effectiveMaxYear - effectiveMinYear + 1 }, (_, i) => effectiveMinYear + i).map(
                    (y) => (
                      <option key={y} value={y}>
                        {language === 'en' ? `${y} BS` : `${numFmt(y)} वि.सं.`}
                      </option>
                    )
                  )}
                </select>
              </>
            )}
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleNextMonth}
              disabled={
                isAdMode
                  ? currentAdYear >= effectiveMaxAdYear && currentAdMonth >= 12
                  : currentYear >= effectiveMaxYear && currentMonth >= 12
              }
              className="p-1.5 rounded-lg bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] text-[#667085] dark:text-[#94A3B8] hover:bg-[#EFF4FF] dark:hover:bg-[#162B52] disabled:opacity-30 active:scale-90 transition cursor-pointer"
              title={pick5(language, {
                en: 'Next Month',
                hi: 'अगला महीना',
                bho: 'अगिला महीना',
                mai: 'आगू माह',
                ne: 'अर्को महिना',
              })}
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleNextYear}
              disabled={isAdMode ? currentAdYear >= effectiveMaxAdYear : currentYear >= effectiveMaxYear}
              className="p-1.5 rounded-lg bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] text-[#667085] dark:text-[#94A3B8] hover:bg-[#EFF4FF] dark:hover:bg-[#162B52] disabled:opacity-30 active:scale-90 transition cursor-pointer"
              title={pick5(language, {
                en: 'Next Year',
                hi: 'अगला साल',
                bho: 'अगिला साल',
                mai: 'आगू बरख',
                ne: 'अर्को वर्ष',
              })}
            >
              <ChevronsRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* 3. Weekdays Header Row (Sun to Sat) */}
      <div className="grid grid-cols-7 gap-1 text-center text-xs font-bold pt-1">
        {WEEKDAYS.map((w, idx) => (
          <div
            key={idx}
            className={`py-1 rounded-lg ${
              (isAdMode ? idx === 0 : w.isHoliday)
                ? 'text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/30 font-extrabold'
                : 'text-[#667085] dark:text-[#94A3B8]'
            }`}
          >
            {getWeekdayShort(idx, language)}
          </div>
        ))}
      </div>

      {/* 4. Calendar Days Grid */}
      <div className="grid grid-cols-7 gap-1 text-center text-xs pt-0.5 tabular-nums">
        {Array.from({ length: isAdMode ? firstAdDayOfWeek : firstDayOfWeek }).map((_, idx) => (
          <div key={`spacer-${idx}`} className="h-11 rounded-lg bg-transparent" />
        ))}

        {isAdMode
          ? Array.from({ length: daysInAdMonth }).map((_, i) => {
              const dayNum = i + 1;
              const adDateUtc = new Date(Date.UTC(currentAdYear, currentAdMonth - 1, dayNum));
              const bsEquiv = adToBs(adDateUtc);
              const dayOfWeek = (firstAdDayOfWeek + i) % 7;
              const isSunday = dayOfWeek === 0;
              const isToday =
                currentAdYear === todayAdParts.year &&
                currentAdMonth === todayAdParts.month &&
                dayNum === todayAdParts.day;
              const isSelected = dayNum === selectedAdDay;

              return (
                <button
                  key={dayNum}
                  type="button"
                  onClick={() => handleSelectAdDay(dayNum)}
                  className={`h-11 rounded-lg flex flex-col items-center justify-center p-0.5 transition active:scale-90 border cursor-pointer ${
                    isSelected
                      ? 'border-[#155EEF] dark:border-[#3B82F6] bg-[#155EEF] dark:bg-[#2563EB] text-white font-bold shadow-xs'
                      : isToday
                      ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-300 ring-1 ring-amber-400/60'
                      : isSunday
                      ? 'border-rose-200/70 dark:border-rose-900/40 bg-rose-50/60 dark:bg-rose-950/20 hover:bg-rose-100/70 dark:hover:bg-rose-950/35 text-rose-700 dark:text-rose-400'
                      : 'border-[#E4EAF2] dark:border-[#22314F] bg-white dark:bg-[#17243D] hover:bg-[#EFF4FF] dark:hover:bg-[#1E2E4D] text-[#172B4D] dark:text-[#EFF4FB]'
                  }`}
                >
                  <span
                    className={`text-sm font-extrabold leading-tight ${
                      isSelected
                        ? 'text-white'
                        : isSunday
                        ? 'text-rose-700 dark:text-rose-400'
                        : 'text-[#172B4D] dark:text-[#EFF4FB]'
                    }`}
                  >
                    {numFmt(dayNum)}
                  </span>
                  <span
                    className={`text-[9px] font-mono leading-none ${
                      isSelected
                        ? 'text-[#DBEAFE] opacity-95'
                        : isSunday
                        ? 'text-rose-500 dark:text-rose-400'
                        : 'text-[#667085] dark:text-[#94A3B8]'
                    }`}
                  >
                    {bsEquiv.day}
                  </span>
                </button>
              );
            })
          : Array.from({ length: daysInMonth }).map((_, i) => {
              const dayNum = i + 1;
              const adDate = bsToAd(currentYear, currentMonth, dayNum);
              const adDay = adDate.getUTCDate();
              const dayOfWeek = (firstDayOfWeek + i) % 7;
              const isSaturday = dayOfWeek === 6;
              const isToday =
                currentYear === todayBs.year &&
                currentMonth === todayBs.month &&
                dayNum === todayBs.day;
              const isSelected = dayNum === selectedDay;

              return (
                <button
                  key={dayNum}
                  type="button"
                  onClick={() => handleSelectBsDay(dayNum)}
                  className={`h-11 rounded-lg flex flex-col items-center justify-center p-0.5 transition active:scale-90 border cursor-pointer ${
                    isSelected
                      ? 'border-[#155EEF] dark:border-[#3B82F6] bg-[#155EEF] dark:bg-[#2563EB] text-white font-bold shadow-xs'
                      : isToday
                      ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-300 ring-1 ring-amber-400/60'
                      : isSaturday
                      ? 'border-rose-200/70 dark:border-rose-900/40 bg-rose-50/60 dark:bg-rose-950/20 hover:bg-rose-100/70 dark:hover:bg-rose-950/35 text-rose-700 dark:text-rose-400'
                      : 'border-[#E4EAF2] dark:border-[#22314F] bg-white dark:bg-[#17243D] hover:bg-[#EFF4FF] dark:hover:bg-[#1E2E4D] text-[#172B4D] dark:text-[#EFF4FB]'
                  }`}
                >
                  <span
                    className={`text-sm font-extrabold leading-tight ${
                      isSelected
                        ? 'text-white'
                        : isSaturday
                        ? 'text-rose-700 dark:text-rose-400'
                        : 'text-[#172B4D] dark:text-[#EFF4FB]'
                    }`}
                  >
                    {numFmt(dayNum)}
                  </span>
                  <span
                    className={`text-[9px] font-mono leading-none ${
                      isSelected
                        ? 'text-[#DBEAFE] opacity-95'
                        : isSaturday
                        ? 'text-rose-500 dark:text-rose-400'
                        : 'text-[#667085] dark:text-[#94A3B8]'
                    }`}
                  >
                    {adDay}
                  </span>
                </button>
              );
            })}
      </div>

      {/* 5. Selected Summary + Confirmation Bar */}
      <div className="pt-2.5 border-t border-[#E4EAF2] dark:border-[#22314F] flex items-center justify-between gap-2">
        <div className="text-left">
          {isAdMode ? (
            <>
              <div className="text-xs font-extrabold text-[#155EEF] dark:text-[#93C5FD] tabular-nums">
                {formatIsoAdDate(selectedAdIsoDirect, language, true)}
              </div>
              <div className="text-[10px] text-[#667085] dark:text-[#94A3B8] font-medium tabular-nums">
                {selectedBsEquivalentText}
              </div>
            </>
          ) : (
            <>
              <div className="text-xs font-extrabold text-[#155EEF] dark:text-[#93C5FD] tabular-nums">
                {language === 'en' ? `${selectedBsText} BS` : `${selectedBsText} वि.सं.`}
              </div>
              <div className="text-[10px] text-[#667085] dark:text-[#94A3B8] font-medium tabular-nums">
                {selectedAdIsoFromBs} AD
              </div>
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {!inline && (
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="py-2 px-3 min-h-[38px] rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] hover:bg-[#EFF4FF] dark:hover:bg-[#1E2E4D] text-[#667085] dark:text-[#94A3B8] text-xs font-bold active:scale-95 transition cursor-pointer"
            >
              {pick5(language, {
                en: 'Cancel',
                hi: 'रद्द',
                bho: 'रद्द करीं',
                mai: 'रद्द करू',
                ne: 'रद्द',
              })}
            </button>
          )}
          <button
            type="button"
            onClick={handleConfirm}
            className="py-2 px-3.5 min-h-[38px] rounded-xl bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] text-white text-xs font-bold active:scale-95 transition flex items-center gap-1 cursor-pointer"
          >
            <Check className="w-3.5 h-3.5 stroke-[2.5]" />
            <span>
              {pick5(language, {
                en: 'Select',
                hi: 'चुनें',
                bho: 'चुनीं',
                mai: 'चुनू',
                ne: 'छान्नुहोस्',
              })}
            </span>
          </button>
        </div>
      </div>
    </div>
  );

  if (inline) {
    return <div className={className}>{calendarContent}</div>;
  }

  return (
    <div className={`relative ${className}`}>
      {resolvedLabel && (
        <label className="text-xs font-bold text-[#667085] dark:text-[#94A3B8] block mb-1">
          {resolvedLabel}
        </label>
      )}

      {/* Main Trigger Button */}
      <button
        type="button"
        data-testid={testId}
        data-calendar-system={activeSystem}
        disabled={disabled}
        onClick={() => {
          playTapSound();
          setIsOpen(true);
        }}
        className={`w-full flex items-center justify-between p-2.5 min-h-[48px] rounded-xl bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] hover:border-[#155EEF] focus:border-[#155EEF] focus:ring-2 focus:ring-[#155EEF]/15 text-left transition disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${buttonClassName}`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] flex items-center justify-center shrink-0">
            <CalendarIcon className="w-4 h-4 stroke-[2.2]" />
          </div>
          <div className="min-w-0">
            <span className="text-xs font-extrabold text-[#172B4D] dark:text-[#EFF4FB] block truncate tabular-nums">
              {displayPrimaryButtonText}
            </span>
            {displaySecondaryButtonText && (
              <span className="text-[10px] text-[#667085] dark:text-[#94A3B8] block font-mono tabular-nums truncate">
                {displaySecondaryButtonText}
              </span>
            )}
          </div>
        </div>

        <span className="text-[10px] font-bold text-[#155EEF] dark:text-[#93C5FD] bg-[#EFF4FF] dark:bg-[#162B52] px-2.5 py-1 rounded-lg border border-[#C7D7FE] dark:border-[#23417A] shrink-0">
          {isAdMode
            ? pick5(language, {
                en: 'AD Date',
                hi: 'AD कैलेंडर',
                bho: 'AD कैलेंडर',
                mai: 'AD कैलेंडर',
                ne: 'AD पात्रो',
              })
            : pick5(language, {
                en: 'BS Date',
                hi: 'BS कैलेंडर',
                bho: 'BS कैलेंडर',
                mai: 'BS कैलेंडर',
                ne: 'BS पात्रो',
              })}
        </span>
      </button>

      {/* Modal Popup */}
      {isOpen && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsOpen(false);
          }}
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/60 p-3 sm:p-4"
        >
          <div className="max-h-[96vh] overflow-y-auto w-full max-w-sm">
            {calendarContent}
          </div>
        </div>
      )}
    </div>
  );
};
