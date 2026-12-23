import React, { useEffect, useRef, useState } from 'react';
import {
  RotateCcw,
  Info,
  Calendar,
  Share2,
  Copy,
  Receipt as ReceiptIcon,
  Save,
  CheckCircle2,
  CalendarDays,
  Plus,
  Minus,
  Sparkles,
  ShieldCheck,
  BadgePercent,
} from 'lucide-react';
import { Language, Currency } from '../../types';
import { translations } from '../../data/translations';
import { formatCurrency, toDevanagari, formatDateToBS } from '../../utils/nepaliCalendar';
import { playSuccessSound, playTapSound } from '../../utils/audio';
import { saveCalculationToHistory } from '../../utils/storage';
import { ReceiptModal } from '../ReceiptModal';
import { NepaliBSDatePicker } from '../common/NepaliBSDatePicker';
import { copyTextSafe, shareTextNative } from '../../utils/androidBridge';
import { appendUserIdentityToShareText } from '../../utils/userIdentityHelper';
import { loadToolDraft, saveToolDraft, clearToolDraft } from '../../utils/toolDraftStorage';

interface ByajDraft {
  principal: number;
  principalInput: string;
  monthlyRate: number;
  rateInput: string;
  months: number;
  monthsInput: string;
  showDays: boolean;
  days: number;
  durationMode: 'months' | 'calendar';
  startDate: string;
  endDate: string;
}

interface ByajCalculatorProps {
  language: Language;
  currency: Currency;
  showToast: (msg: string) => void;
}

export const ByajCalculator: React.FC<ByajCalculatorProps> = ({
  language,
  currency,
  showToast,
}) => {
  const t = translations[language];

  const initialDraftRef = useRef<Partial<ByajDraft> | null>(null);
  if (initialDraftRef.current === null) {
    initialDraftRef.current = loadToolDraft<ByajDraft>('byaj') || {};
  }
  const initialDraft = initialDraftRef.current;

  // Principal Amount
  const [principal, setPrincipal] = useState<number>(initialDraft.principal ?? 100000);
  const [principalInput, setPrincipalInput] = useState<string>(initialDraft.principalInput ?? '100000');

  // Monthly Rate (%)
  const [monthlyRate, setMonthlyRate] = useState<number>(initialDraft.monthlyRate ?? 3);
  const [rateInput, setRateInput] = useState<string>(initialDraft.rateInput ?? '3');

  // Time Duration
  const [months, setMonths] = useState<number>(initialDraft.months ?? 5);
  const [monthsInput, setMonthsInput] = useState<string>(initialDraft.monthsInput ?? '5');
  const [showDays, setShowDays] = useState<boolean>(initialDraft.showDays ?? false);
  const [days, setDays] = useState<number>(initialDraft.days ?? 0);

  // Date Mode State (From Nepali BS Calendar)
  const [durationMode, setDurationMode] = useState<'months' | 'calendar'>(
    initialDraft.durationMode ?? 'months'
  );
  const [startDate, setStartDate] = useState<string>(initialDraft.startDate ?? '2026-04-14');
  const [endDate, setEndDate] = useState<string>(
    initialDraft.endDate ?? new Date().toISOString().split('T')[0]
  );

  useEffect(() => {
    saveToolDraft<ByajDraft>('byaj', {
      principal,
      principalInput,
      monthlyRate,
      rateInput,
      months,
      monthsInput,
      showDays,
      days,
      durationMode,
      startDate,
      endDate,
    });
  }, [
    principal,
    principalInput,
    monthlyRate,
    rateInput,
    months,
    monthsInput,
    showDays,
    days,
    durationMode,
    startDate,
    endDate,
  ]);

  // Recalculate duration when calendar dates change
  const handleDateChange = (startIso: string, endIso: string) => {
    try {
      const d1 = new Date(startIso);
      const d2 = new Date(endIso);
      if (!isNaN(d1.getTime()) && !isNaN(d2.getTime())) {
        const diffMs = Math.max(0, d2.getTime() - d1.getTime());
        const totalDays = Math.floor(diffMs / 86400000);
        const m = Math.floor(totalDays / 30);
        const remDays = totalDays % 30;
        setMonths(m);
        setMonthsInput(String(m));
        setDays(remDays);
        setShowDays(remDays > 0);
      }
    } catch {
      // ignore
    }
  };

  // Receipt Modal
  const [isReceiptOpen, setIsReceiptOpen] = useState(false);

  // Calculations:
  // Village Interest formula:
  // Monthly Interest = Principal * (Rate / 100)
  // Per Day Interest = Monthly Interest / 30
  // Total Interest = (Monthly Interest * months) + (Per Day Interest * days)
  // Grand Total = Principal + Total Interest
  const monthlyInterest = (principal * monthlyRate) / 100;
  const perDayInterest = monthlyInterest / 30;
  const totalInterest = Math.round(monthlyInterest * months + perDayInterest * days);
  const grandTotal = principal + totalInterest;
  const yearlyRate = +(monthlyRate * 12).toFixed(1);

  const handleReset = () => {
    playTapSound();
    clearToolDraft('byaj');
    setPrincipal(100000);
    setPrincipalInput('100000');
    setMonthlyRate(3);
    setRateInput('3');
    setMonths(5);
    setMonthsInput('5');
    setDays(0);
    setShowDays(false);
  };

  const handleSetPrincipalPreset = (val: number) => {
    playTapSound();
    setPrincipal(val);
    setPrincipalInput(String(val));
  };

  const handleSetRatePreset = (val: number) => {
    playTapSound();
    setMonthlyRate(val);
    setRateInput(String(val));
  };

  const handleSetDurationPreset = (m: number) => {
    playTapSound();
    setMonths(m);
    setMonthsInput(String(m));
  };

  const handleSave = () => {
    playSuccessSound();
    saveCalculationToHistory({
      toolId: 'byaj',
      toolName: language === 'ne' ? 'गाउँले ब्याज (Village Interest)' : 'Byaj Calculator (Village Interest)',
      date: new Date().toLocaleDateString('en-GB'),
      bsDate: durationMode === 'calendar'
        ? `${formatDateToBS(startDate, 'ne')} देखि ${formatDateToBS(endDate, 'ne')}`
        : formatDateToBS(new Date(), 'ne', true),
      title: `${formatCurrency(principal, currency, language)} @ ${monthlyRate}% / mo for ${months} mo ${days > 0 ? `+ ${days} दिन` : ''}`,
      summary: `${t.grandTotalDue}: ${formatCurrency(grandTotal, currency, language)}`,
      amount: grandTotal,
      currency,
      details: {
        [t.principalAmount]: formatCurrency(principal, currency, language),
        [t.monthlyInterestRate]: `${monthlyRate}% / month (${yearlyRate}% yearly)`,
        [t.oneMonthInterest]: formatCurrency(monthlyInterest, currency, language),
        [t.timeDuration]: `${months} Months ${days > 0 ? `+ ${days} Days` : ''}`,
        [t.totalInterest]: formatCurrency(totalInterest, currency, language),
      },
    });
    showToast(t.savedToast);
  };

  const handleCopy = () => {
    playTapSound();
    const text =
      `*🪙 GHAULE BYAJ CALCULATOR (गाउँले ब्याज)*\n` +
      `---------------------------\n` +
      `साँवा रकम (Principal): ${formatCurrency(principal, currency, language)}\n` +
      `मासिक ब्याज दर: ${monthlyRate}% प्रति महिना (${yearlyRate}% वार्षिक)\n` +
      `समय अवधि: ${months} महिना ${days > 0 ? `र ${days} दिन` : ''}\n` +
      `१ महिनाको ब्याज: ${formatCurrency(monthlyInterest, currency, language)}\n` +
      `प्रति दिन ब्याज: ${formatCurrency(perDayInterest, currency, language)}/day\n` +
      `*कुल ब्याज (Total Interest): +${formatCurrency(totalInterest, currency, language)}*\n` +
      `*कुल तिर्नुपर्ने रकम (Grand Total): ${formatCurrency(grandTotal, currency, language)}*`;

    void copyTextSafe(appendUserIdentityToShareText(text, language)).then((ok) => {
      showToast(ok ? t.copiedToast : 'Copy unavailable');
    });
  };

  const handleWhatsApp = () => {
    playTapSound();
    const text =
      `*🪙 GHAULE BYAJ CALCULATOR (गाउँले ब्याज)*\n` +
      `---------------------------\n` +
      `साँवा रकम (Principal): ${formatCurrency(principal, currency, language)}\n` +
      `मासिक ब्याज दर: ${monthlyRate}% प्रति महिना (${yearlyRate}% वार्षिक)\n` +
      `समय अवधि: ${months} महिना ${days > 0 ? `र ${days} दिन` : ''}\n` +
      `१ महिनाको ब्याज: ${formatCurrency(monthlyInterest, currency, language)}\n` +
      `प्रति दिन ब्याज: ${formatCurrency(perDayInterest, currency, language)}/day\n` +
      `*कुल ब्याज (Total Interest): +${formatCurrency(totalInterest, currency, language)}*\n` +
      `*कुल तिर्नुपर्ने रकम (Grand Total): ${formatCurrency(grandTotal, currency, language)}*`;
    const finalText = appendUserIdentityToShareText(text, language);
    void shareTextNative('GAULE BYAJ CALCULATOR', finalText).then(async (shared) => {
      if (!shared) {
        const ok = await copyTextSafe(finalText);
        showToast(ok ? t.copiedToast : 'Copy unavailable');
      }
    });
  };

  return (
    <div className="space-y-4 pb-20 select-none">
      {/* Header Card */}
      <div className="neu-blue-panel rounded-2xl p-4 text-white">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-white/15 border border-white/20 flex items-center justify-center shrink-0">
              <BadgePercent className="w-5 h-5 text-white" />
            </div>

            <div className="min-w-0">
              <h4 className="text-sm font-bold tracking-tight text-white truncate">
                गाउँले ब्याज (Village Interest)
              </h4>
              <p className="text-[11px] text-white/80 mt-0.5 leading-snug">
                {language === 'ne'
                  ? 'स्थानीय ३०-दिने महिना र दिनको शुद्ध ब्याज गणना'
                  : language === 'hi'
                  ? 'स्थानीय ३०-दिन महीना और दिन की सटीक ब्याज गणना'
                  : '30-day monthly & daily village interest calculation'}
              </p>
              <div className="flex items-center gap-2 mt-1.5 text-[10px] text-[#DCE7FE] font-medium">
                <span>३०-दिने नियम</span>
                <span aria-hidden="true">·</span>
                <span>महिना + दिन</span>
              </div>
            </div>
          </div>

          <button
            onClick={handleReset}
            className="w-10 h-10 rounded-xl bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition cursor-pointer shrink-0"
            aria-label="Reset"
            title="रिसेट गर्नुहोस्"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Section 1: Principal Amount */}
      <div className="neu-card rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB]">
            {t.principalAmount} <span className="text-rose-600">*</span>
          </span>
          <span className="text-xs font-bold text-[#2455C5] dark:text-[#7BA5FF] tabular-nums">
            {formatCurrency(principal, currency, language)}
          </span>
        </div>

        <div className="relative">
          <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-[#68758A] dark:text-[#94A3B8]">
            {currency === 'NPR' ? 'रु' : '₹'}
          </span>
          <input
            type="number"
            inputMode="decimal"
            value={principalInput}
            onChange={(e) => {
              setPrincipalInput(e.target.value);
              const p = parseFloat(e.target.value);
              if (!isNaN(p)) setPrincipal(p);
            }}
            className="neu-inset w-full rounded-xl py-2.5 pl-9 pr-4 text-sm font-bold text-[#18243A] dark:text-[#EFF4FB] outline-none tabular-nums"
          />
        </div>

        {/* Presets: 10K, 50K, 1 Lakh, 2 Lakh, 5 Lakh */}
        <div className="flex items-center gap-2 overflow-x-auto scrollbar-none py-0.5 text-xs font-semibold">
          {[
            { label: '10K', val: 10000 },
            { label: '50K', val: 50000 },
            { label: '1 Lakh', val: 100000 },
            { label: '2 Lakh', val: 200000 },
            { label: '5 Lakh', val: 500000 },
          ].map((chip) => {
            const isSel = principal === chip.val;
            return (
              <button
                key={chip.val}
                onClick={() => handleSetPrincipalPreset(chip.val)}
                className={`py-1.5 px-3 rounded-xl whitespace-nowrap cursor-pointer ${
                  isSel
                    ? 'neu-btn-blue'
                    : 'neu-btn text-[#68758A] dark:text-[#94A3B8]'
                }`}
              >
                {chip.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Section 2: Monthly Interest Rate (%) */}
      <div className="neu-card rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB]">
            {t.monthlyInterestRate} <span className="text-rose-600">*</span>
          </span>
          <span className="text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8] tabular-nums">
            {yearlyRate}% / yr
          </span>
        </div>

        <div className="relative">
          <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-[#68758A] dark:text-[#94A3B8]">
            Rate
          </span>
          <input
            type="number"
            inputMode="decimal"
            step="0.5"
            value={rateInput}
            onChange={(e) => {
              setRateInput(e.target.value);
              const r = parseFloat(e.target.value);
              if (!isNaN(r)) setMonthlyRate(r);
            }}
            className="neu-inset w-full rounded-xl py-2.5 pl-14 pr-16 text-sm font-bold text-[#18243A] dark:text-[#EFF4FB] outline-none tabular-nums"
          />
          <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-[#68758A] dark:text-[#94A3B8]">
            % / mo
          </span>
        </div>

        {/* Common rates */}
        <div className="space-y-1.5">
          <span className="text-[11px] text-[#68758A] dark:text-[#94A3B8] font-medium block">{t.commonRateLabel}</span>
          <div className="flex items-center gap-2 flex-wrap text-xs font-semibold">
            {[
              { label: '1% Rate', val: 1 },
              { label: '1.5% Rate', val: 1.5 },
              { label: '2% Rate', val: 2 },
              { label: '2.5% Rate', val: 2.5 },
              { label: '3% (Common)', val: 3 },
              { label: '4% Rate', val: 4 },
              { label: '5% Rate', val: 5 },
            ].map((r) => {
              const isSel = monthlyRate === r.val;
              return (
                <button
                  key={r.val}
                  onClick={() => handleSetRatePreset(r.val)}
                  className={`py-1.5 px-2.5 rounded-xl text-[11px] cursor-pointer ${
                    isSel
                      ? 'neu-btn-blue'
                      : 'neu-btn text-[#68758A] dark:text-[#94A3B8]'
                  }`}
                >
                  {r.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-1.5 text-[11px] text-[#68758A] dark:text-[#94A3B8] pt-0.5">
          <Info className="w-3.5 h-3.5 text-[#2455C5] dark:text-[#7BA5FF] shrink-0" />
          <span>
            {language === 'ne'
              ? `३% ब्याजको अर्थ प्रति १०० रुपैयाँ साँवामा महिनाको रु ३ ब्याज हुन्छ।`
              : `A rate of ${monthlyRate}% means रु ${monthlyRate} monthly interest per रु 100 principal.`}
          </span>
        </div>
      </div>

      {/* Section 3: Time Duration */}
      <div className="neu-card rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB]">
              {t.timeDuration} <span className="text-rose-600">*</span>
            </span>
            {(months > 0 || days > 0) && (
              <span className="text-[11px] font-semibold text-[#2455C5] dark:text-[#7BA5FF] tabular-nums">
                · {months} महिना {days > 0 ? `${days} दिन` : ''}
              </span>
            )}
          </div>
          <div className="neu-inset-sm flex items-center gap-1 p-1 rounded-xl text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => {
                playTapSound();
                setDurationMode('months');
              }}
              className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                durationMode === 'months'
                  ? 'neu-btn-blue'
                  : 'text-[#68758A] dark:text-[#94A3B8]'
              }`}
            >
              महिना र दिन
            </button>
            <button
              type="button"
              onClick={() => {
                playTapSound();
                setDurationMode('calendar');
                handleDateChange(startDate, endDate);
              }}
              className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                durationMode === 'calendar'
                  ? 'neu-btn-blue'
                  : 'text-[#68758A] dark:text-[#94A3B8]'
              }`}
            >
              पात्रो मिति
            </button>
          </div>
        </div>

        {durationMode === 'calendar' ? (
          <div className="neu-inset p-3 rounded-2xl space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <NepaliBSDatePicker
                  label="ऋण लिएको मिति (Start Date - वि.सं.):"
                  value={startDate}
                  onChange={(iso) => {
                    setStartDate(iso);
                    handleDateChange(iso, endDate);
                  }}
                  language={language}
                />
              </div>
              <div>
                <NepaliBSDatePicker
                  label="हिसाब गर्ने मिति (End Date - वि.सं.):"
                  value={endDate}
                  onChange={(iso) => {
                    setEndDate(iso);
                    handleDateChange(startDate, iso);
                  }}
                  language={language}
                />
              </div>
            </div>
            <div className="neu-card-sm flex items-center justify-between text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] p-2.5 rounded-xl tabular-nums">
              <span>पात्रो अनुसार जम्मा अवधि:</span>
              <span className="text-[#2455C5] dark:text-[#7BA5FF] font-bold">
                {toDevanagari(months)} महिना {days > 0 ? `${toDevanagari(days)} दिन` : ''}
              </span>
            </div>
          </div>
        ) : (
          /* Dual Inputs: Months (महिना) and Days (दिन) */
          <div className="grid grid-cols-2 gap-2.5">
            {/* Months */}
            <div className="space-y-1">
              <span className="text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8]">महिना (Months):</span>
              <div className="relative">
                <Calendar className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  value={monthsInput}
                  onChange={(e) => {
                    setMonthsInput(e.target.value);
                    const m = parseInt(e.target.value);
                    setMonths(isNaN(m) ? 0 : Math.max(0, m));
                  }}
                  className="neu-inset w-full rounded-xl py-2.5 pl-9 pr-14 text-sm font-bold text-[#18243A] dark:text-[#EFF4FB] outline-none tabular-nums"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-[#68758A] dark:text-[#94A3B8]">
                  महिना
                </span>
              </div>
            </div>

            {/* Days */}
            <div className="space-y-1">
              <span className="text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8]">थप दिन (Days):</span>
              <div className="relative">
                <CalendarDays className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  max="30"
                  placeholder="० दिन"
                  value={days === 0 ? '' : days}
                  onChange={(e) => {
                    const d = parseInt(e.target.value);
                    setDays(isNaN(d) ? 0 : Math.max(0, d));
                  }}
                  className="neu-inset w-full rounded-xl py-2.5 pl-9 pr-12 text-sm font-bold text-[#18243A] dark:text-[#EFF4FB] outline-none tabular-nums"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-[#68758A] dark:text-[#94A3B8]">
                  दिन
                </span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Result Card: GRAND TOTAL DUE */}
      <div className="neu-blue-panel text-white rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <span className="text-[11px] font-medium text-white/80">
              {t.grandTotalDue}
            </span>
            <div className="text-2xl sm:text-3xl font-bold text-white flex items-baseline gap-1 mt-0.5 tabular-nums">
              <span className="text-[#FDE68A] text-xl">{currency === 'NPR' ? 'रु' : '₹'}</span>
              <span>{grandTotal.toLocaleString('en-IN')}</span>
            </div>
          </div>
          <div className="text-right">
            <span className="text-[11px] font-medium text-white/80">
              {t.totalInterest}
            </span>
            <div className="text-lg sm:text-xl font-bold text-[#86EFAC] tabular-nums mt-0.5">
              + {currency === 'NPR' ? 'रु' : '₹'} {totalInterest.toLocaleString('en-IN')}
            </div>
          </div>
        </div>

        {/* Financial Summary Table */}
        <div className="rounded-xl bg-white/10 border border-white/15 divide-y divide-white/10 text-xs tabular-nums">
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-white/80">{t.principalAmount}</span>
            <span className="font-bold text-white">{currency === 'NPR' ? 'रु' : '₹'} {principal.toLocaleString('en-IN')}</span>
          </div>
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-white/80">Monthly Rate</span>
            <span className="font-bold text-[#FDE68A]">{monthlyRate}% / month</span>
          </div>
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-white/80">{t.oneMonthInterest}</span>
            <span className="font-bold text-white">{currency === 'NPR' ? 'रु' : '₹'} {Math.round(monthlyInterest).toLocaleString('en-IN')} / mo</span>
          </div>
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-white/80">{t.perDayInterest}</span>
            <span className="font-bold text-white">{currency === 'NPR' ? 'रु' : '₹'} {perDayInterest.toFixed(2)} / day</span>
          </div>
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-white/80">Time Duration</span>
            <span className="font-bold text-white">{months} Months {days > 0 ? `+ ${days}d` : ''}</span>
          </div>
        </div>

        {/* Action Buttons: Receipt | WhatsApp | Copy */}
        <div className="grid grid-cols-3 gap-2">
          <button
            onClick={() => {
              playTapSound();
              setIsReceiptOpen(true);
            }}
            className="flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl bg-[#D97706] hover:bg-[#B45309] text-white font-bold text-xs transition cursor-pointer min-h-[42px]"
          >
            <ReceiptIcon className="w-3.5 h-3.5" />
            <span>{t.receipt}</span>
          </button>
          <button
            onClick={handleWhatsApp}
            className="flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl bg-white/15 hover:bg-white/25 text-white font-semibold text-xs transition cursor-pointer min-h-[42px]"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span>{language === 'en' ? 'Share' : language === 'hi' ? 'शेयर' : 'साझा'}</span>
          </button>
          <button
            onClick={handleCopy}
            className="flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl bg-white/15 hover:bg-white/25 text-white font-semibold text-xs transition cursor-pointer min-h-[42px]"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>{t.copy}</span>
          </button>
        </div>

        {/* Full-width Save button */}
        <button
          onClick={handleSave}
          className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-white hover:bg-[#EAF0F8] text-[#1B42A3] font-bold text-xs transition cursor-pointer min-h-[44px]"
        >
          <Save className="w-4 h-4" />
          <span>{t.save}</span>
        </button>
      </div>

      {/* 1 LAKH (100K) MONTHLY INTEREST RATES Reference */}
      <div className="neu-card rounded-2xl p-4 space-y-2.5">
        <h5 className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB]">
          {t.referenceInterestHeader}
        </h5>
        <div className="grid grid-cols-3 gap-2 text-center text-xs tabular-nums">
          <div className="neu-inset p-2.5 rounded-xl">
            <span className="text-[10px] text-[#68758A] dark:text-[#94A3B8] font-medium block">2% Rate</span>
            <p className="font-bold text-[#18243A] dark:text-[#EFF4FB] mt-0.5">रु 2,000/mo</p>
          </div>
          <div className="neu-inset p-2.5 rounded-xl">
            <span className="text-[10px] text-[#68758A] dark:text-[#94A3B8] font-medium block">3% Rate</span>
            <p className="font-bold text-[#18243A] dark:text-[#EFF4FB] mt-0.5">रु 3,000/mo</p>
          </div>
          <div className="neu-inset p-2.5 rounded-xl">
            <span className="text-[10px] text-[#68758A] dark:text-[#94A3B8] font-medium block">5% Rate</span>
            <p className="font-bold text-[#18243A] dark:text-[#EFF4FB] mt-0.5">रु 5,000/mo</p>
          </div>
        </div>
      </div>

      {/* Universal Receipt Modal */}
      <ReceiptModal
        isOpen={isReceiptOpen}
        onClose={() => setIsReceiptOpen(false)}
        moduleType="byaj"
        title="गाउँले ब्याज हिसाब तथा भरपाई (Interest Bill)"
        totalAmountText={formatCurrency(grandTotal, currency, language)}
        items={[
          {
            label: 'साँवा रकम (Principal Amount)',
            value: formatCurrency(principal, currency, language),
            quantity: 1,
            unit: 'ऋण',
            rate: principal,
            subtotal: principal,
          },
          {
            label: 'ब्याज रकम (Total Interest)',
            value: formatCurrency(totalInterest, currency, language),
            quantity: 1,
            unit: 'ब्याज',
            rate: totalInterest,
            subtotal: totalInterest,
            details: `दर: ${monthlyRate}% मासिक (${yearlyRate}% वार्षिक) | अवधि: ${months} महिना ${days > 0 ? `${days} दिन` : ''}`,
          },
        ]}
        note="GHAULE CALCULATOR 100% Offline Village Interest System"
        language={language}
      />
    </div>
  );
};
