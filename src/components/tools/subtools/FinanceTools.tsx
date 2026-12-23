import React, { useEffect, useRef, useState } from 'react';
import {
  RotateCcw,
  Copy,
  Save,
  Receipt as ReceiptIcon,
} from 'lucide-react';
import { Language, Currency, CalculatorMeta } from '../../../types';
import { translations } from '../../../data/translations';
import { getToolName, getToolDesc } from '../../../data/calculatorList';
import { formatCurrency } from '../../../utils/nepaliCalendar';
import { playSuccessSound, playTapSound } from '../../../utils/audio';
import { saveCalculationToHistory } from '../../../utils/storage';
import { ReceiptModal } from '../../ReceiptModal';
import { copyTextSafe } from '../../../utils/androidBridge';
import { loadToolDraft, saveToolDraft } from '../../../utils/toolDraftStorage';

interface FinanceToolsDraft {
  emiPrincipal: number;
  emiRate: number;
  emiTenureYears: number;
  sipPeriod: 'annually' | 'monthly' | 'quarterly' | 'half_yearly';
  sipAmount: number;
  sipRate: number;
  sipYears: number;
  fdPrincipal: number;
  fdRate: number;
  fdTenureYears: number;
  fdCompounding: 1 | 2 | 4 | 12;
  vatAmount: number;
  vatMode: 'add' | 'extract';
  currencyAmount: number;
  nprToInrMode: 'nprToInr' | 'inrToNpr';
  customBatta: number;
  neaUnits: number;
  neaPhase: '5A' | '15A' | '30A';
  monthlySalary: number;
  maritalStatus: 'single' | 'married';
  citDeduction: number;
  landAreaUnits: 'aana' | 'kattha';
  landUnitsCount: number;
  govtMalpotRate: number;
  marketRate: number;
}

interface FinanceToolsProps {
  tool: CalculatorMeta;
  language: Language;
  currency: Currency;
  showToast: (msg: string) => void;
}

const pick5 = (
  language: Language,
  en: string,
  ne: string,
  hi?: string,
  bho?: string,
  mai?: string
): string => {
  if (language === 'ne') return ne;
  if (language === 'hi') return hi ?? ne;
  if (language === 'bho') return bho ?? hi ?? ne;
  if (language === 'mai') return mai ?? hi ?? ne;
  return en;
};

export const FinanceTools: React.FC<FinanceToolsProps> = ({
  tool,
  language,
  currency,
  showToast,
}) => {
  const t = translations[language];
  const [isReceiptOpen, setIsReceiptOpen] = useState(false);
  const [receiptData, setReceiptData] = useState<{
    title: string;
    totalAmountText: string;
    items: Array<{
      label: string;
      value: string | number;
      quantity?: number | string;
      unit?: string;
      rate?: number;
      subtotal: number;
      details?: string;
      isInfo?: boolean;
    }>;
    note?: string;
  }>({
    title: 'वित्त तथा ऋण हिसाब बिल',
    totalAmountText: 'रु ०',
    items: [],
  });

  const openFinanceReceipt = (
    title: string,
    totalText: string,
    items: Array<{
      label: string;
      value: string | number;
      quantity?: number | string;
      unit?: string;
      rate?: number;
      subtotal: number;
      details?: string;
      isInfo?: boolean;
    }>,
    note: string
  ) => {
    playTapSound();
    setReceiptData({
      title,
      totalAmountText: totalText,
      items,
      note,
    });
    setIsReceiptOpen(true);
  };

  const initialDraftRef = useRef<Partial<FinanceToolsDraft> | null>(null);
  if (initialDraftRef.current === null) {
    initialDraftRef.current = loadToolDraft<FinanceToolsDraft>('subtools_finance') || {};
  }
  const draft = initialDraftRef.current;

  // EMI State (Home > EMI Calculator defaults: 12,00,000 | 16 Yrs | 8.6%)
  const [emiPrincipal, setEmiPrincipal] = useState<number>(draft.emiPrincipal ?? 1200000);
  const [emiRate, setEmiRate] = useState<number>(draft.emiRate ?? 8.6);
  const [emiTenureYears, setEmiTenureYears] = useState<number>(draft.emiTenureYears ?? 16);

  // SIP Calculator State
  const [sipPeriod, setSipPeriod] = useState<'annually' | 'monthly' | 'quarterly' | 'half_yearly'>(
    draft.sipPeriod ?? 'annually'
  );
  const [sipAmount, setSipAmount] = useState<number>(draft.sipAmount ?? 120000);
  const [sipRate, setSipRate] = useState<number>(draft.sipRate ?? 12);
  const [sipYears, setSipYears] = useState<number>(draft.sipYears ?? 10);

  // FD Calculator State
  const [fdPrincipal, setFdPrincipal] = useState<number>(draft.fdPrincipal ?? 500000);
  const [fdRate, setFdRate] = useState<number>(draft.fdRate ?? 8.5);
  const [fdTenureYears, setFdTenureYears] = useState<number>(draft.fdTenureYears ?? 5);
  const [fdCompounding, setFdCompounding] = useState<1 | 2 | 4 | 12>(draft.fdCompounding ?? 4);

  // VAT State
  const [vatAmount, setVatAmount] = useState<number>(draft.vatAmount ?? 10000);
  const [vatMode, setVatMode] = useState<'add' | 'extract'>(draft.vatMode ?? 'add');

  // NPR to INR State
  const [currencyAmount, setCurrencyAmount] = useState<number>(draft.currencyAmount ?? 1000);
  const [nprToInrMode, setNprToInrMode] = useState<'nprToInr' | 'inrToNpr'>(draft.nprToInrMode ?? 'nprToInr');
  const [customBatta, setCustomBatta] = useState<number>(draft.customBatta ?? 1.60);

  // NEA Electricity Bill State
  const [neaUnits, setNeaUnits] = useState<number>(draft.neaUnits ?? 85);
  const [neaPhase, setNeaPhase] = useState<'5A' | '15A' | '30A'>(draft.neaPhase ?? '5A');

  // Income Tax State
  const [monthlySalary, setMonthlySalary] = useState<number>(draft.monthlySalary ?? 75000);
  const [maritalStatus, setMaritalStatus] = useState<'single' | 'married'>(draft.maritalStatus ?? 'single');
  const [citDeduction, setCitDeduction] = useState<number>(draft.citDeduction ?? 0);

  // Land Valuation State
  const [landAreaUnits, setLandAreaUnits] = useState<'aana' | 'kattha'>(draft.landAreaUnits ?? 'aana');
  const [landUnitsCount, setLandUnitsCount] = useState<number>(draft.landUnitsCount ?? 4);
  const [govtMalpotRate, setGovtMalpotRate] = useState<number>(draft.govtMalpotRate ?? 1500000);
  const [marketRate, setMarketRate] = useState<number>(draft.marketRate ?? 3500000);

  useEffect(() => {
    saveToolDraft<FinanceToolsDraft>('subtools_finance', {
      emiPrincipal,
      emiRate,
      emiTenureYears,
      sipPeriod,
      sipAmount,
      sipRate,
      sipYears,
      fdPrincipal,
      fdRate,
      fdTenureYears,
      fdCompounding,
      vatAmount,
      vatMode,
      currencyAmount,
      nprToInrMode,
      customBatta,
      neaUnits,
      neaPhase,
      monthlySalary,
      maritalStatus,
      citDeduction,
      landAreaUnits,
      landUnitsCount,
      govtMalpotRate,
      marketRate,
    });
  }, [
    emiPrincipal,
    emiRate,
    emiTenureYears,
    sipPeriod,
    sipAmount,
    sipRate,
    sipYears,
    fdPrincipal,
    fdRate,
    fdTenureYears,
    fdCompounding,
    vatAmount,
    vatMode,
    currencyAmount,
    nprToInrMode,
    customBatta,
    neaUnits,
    neaPhase,
    monthlySalary,
    maritalStatus,
    citDeduction,
    landAreaUnits,
    landUnitsCount,
    govtMalpotRate,
    marketRate,
  ]);

  // 1. EMI Calculation
  const emiMonths = Math.max(0, Math.round(emiTenureYears * 12));
  const r = Math.max(0, emiRate) / (12 * 100);
  const emiExact =
    emiPrincipal <= 0 || emiMonths <= 0
      ? 0
      : r === 0
      ? emiPrincipal / emiMonths
      : (emiPrincipal * r * Math.pow(1 + r, emiMonths)) / (Math.pow(1 + r, emiMonths) - 1);
  const emiMonthly = Math.round(emiExact);
  const emiTotalPayable = Math.round(emiExact * emiMonths);
  const emiTotalInterest = Math.max(0, emiTotalPayable - emiPrincipal);

  // 1b. SIP Calculation
  const sipPeriodsPerYear =
    sipPeriod === 'annually' ? 1 : sipPeriod === 'half_yearly' ? 2 : sipPeriod === 'quarterly' ? 4 : 12;
  const sipTotalPeriods = Math.max(0, Math.round(Math.max(0, sipYears) * sipPeriodsPerYear));
  const sipPeriodRate = Math.max(0, sipRate) / 100 / sipPeriodsPerYear;
  const sipTotalInvested = Math.round(Math.max(0, sipAmount) * sipTotalPeriods);
  const sipMaturityExact =
    sipAmount <= 0 || sipTotalPeriods <= 0
      ? 0
      : sipPeriodRate === 0
      ? sipAmount * sipTotalPeriods
      : sipAmount * (((Math.pow(1 + sipPeriodRate, sipTotalPeriods) - 1) / sipPeriodRate) * (1 + sipPeriodRate));
  const sipMaturityValue = Math.round(sipMaturityExact);
  const sipEstimatedReturn = Math.max(0, sipMaturityValue - sipTotalInvested);

  // 1c. FD Calculation
  const fdPrincipalSafe = Math.max(0, fdPrincipal);
  const fdRateSafe = Math.max(0, fdRate) / 100;
  const fdYearsSafe = Math.max(0, fdTenureYears);
  const fdMaturityExact = fdPrincipalSafe * Math.pow(1 + fdRateSafe / fdCompounding, fdCompounding * fdYearsSafe);
  const fdMaturityAmount = Math.round(fdMaturityExact);
  const fdInterestEarned = Math.max(0, fdMaturityAmount - fdPrincipalSafe);

  // 2. VAT Calculation
  const vatCalculated =
    vatMode === 'add'
      ? Math.round(vatAmount * 0.13)
      : Math.round(vatAmount - vatAmount / 1.13);
  const vatFinalTotal =
    vatMode === 'add'
      ? vatAmount + vatCalculated
      : Math.max(0, vatAmount - vatCalculated);

  // 3. NPR to INR Calculation
  const nprInrResult =
    nprToInrMode === 'nprToInr'
      ? +(currencyAmount / customBatta).toFixed(2)
      : +(currencyAmount * customBatta).toFixed(2);

  // 4. NEA Bill Calculation
  const calculateNeaBill = (units: number, phase: '5A' | '15A' | '30A') => {
    const serviceCharge = phase === '5A' ? 30 : phase === '15A' ? 50 : 75;
    let energyCharge = 0;
    if (units <= 20) {
      energyCharge = units * 3;
    } else if (units <= 30) {
      energyCharge = 20 * 3 + (units - 20) * 6.5;
    } else if (units <= 50) {
      energyCharge = 20 * 3 + 10 * 6.5 + (units - 30) * 8;
    } else if (units <= 150) {
      energyCharge = 20 * 3 + 10 * 6.5 + 20 * 8 + (units - 50) * 9.5;
    } else if (units <= 250) {
      energyCharge = 20 * 3 + 10 * 6.5 + 20 * 8 + 100 * 9.5 + (units - 150) * 10;
    } else {
      energyCharge = 20 * 3 + 10 * 6.5 + 20 * 8 + 100 * 9.5 + 100 * 10 + (units - 250) * 11;
    }
    return Math.round(serviceCharge + energyCharge);
  };
  const neaTotal = calculateNeaBill(neaUnits, neaPhase);

  // 5. Income Tax Calculation
  const annualGross = monthlySalary * 12;
  const annualTaxable = Math.max(0, annualGross - citDeduction * 12);
  const calculateNepalIncomeTax = (taxableIncome: number, isMarried: boolean) => {
    let tax = 0;
    const slab1Limit = isMarried ? 600000 : 500000;
    const slab2Limit = isMarried ? 800000 : 700000;
    const slab3Limit = isMarried ? 1100000 : 1000000;
    const slab4Limit = 2000000;
    const slab5Limit = 5000000;

    const slab1 = Math.min(taxableIncome, slab1Limit);
    tax += slab1 * 0.01;

    if (taxableIncome > slab1Limit) {
      tax += (Math.min(taxableIncome, slab2Limit) - slab1Limit) * 0.10;
    }
    if (taxableIncome > slab2Limit) {
      tax += (Math.min(taxableIncome, slab3Limit) - slab2Limit) * 0.20;
    }
    if (taxableIncome > slab3Limit) {
      tax += (Math.min(taxableIncome, slab4Limit) - slab3Limit) * 0.30;
    }
    if (taxableIncome > slab4Limit) {
      tax += (Math.min(taxableIncome, slab5Limit) - slab4Limit) * 0.36;
    }
    if (taxableIncome > slab5Limit) {
      tax += (taxableIncome - slab5Limit) * 0.39;
    }
    return Math.round(tax);
  };
  const annualTax = calculateNepalIncomeTax(annualTaxable, maritalStatus === 'married');
  const monthlyTax = Math.round(annualTax / 12);
  const monthlyTakeHome = monthlySalary - monthlyTax - citDeduction;

  // 6. Land Valuation Calculation
  const totalGovtValue = landUnitsCount * govtMalpotRate;
  const totalMarketValue = landUnitsCount * marketRate;
  const registryTaxRate = 0.05;
  const estimatedRegistryTax = Math.round(totalGovtValue * registryTaxRate);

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
        Tool: tool.nameEn,
        Date: new Date().toLocaleDateString('en-GB'),
      },
    });
    showToast(t.savedToast);
  };

  const handleCopyText = (text: string) => {
    playTapSound();
    void copyTextSafe(text).then((ok) => {
      showToast(ok ? t.copiedToast : 'Copy unavailable');
    });
  };

  const saveButtonLabel = pick5(
    language,
    'Save Calculation',
    'हिसाब सुरक्षित गर्नुहोस्',
    'हिसाब सहेजें'
  );

  return (
    <div className="space-y-3.5 pb-20 select-none">
      {/* Tool Header */}
      <div className="p-4 rounded-xl bg-[#12316B] dark:bg-[#0F1B33] text-white border border-[#0E2654] dark:border-[#1E325C]">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-[15px] font-bold text-white truncate">
            {getToolName(tool, language)}
          </h4>
          <span className="bg-white/15 text-[#93C5FD] text-[10px] font-bold px-2 py-0.5 rounded-md shrink-0">
            {pick5(language, 'Finance', 'वित्त हिसाब', 'वित्त')}
          </span>
        </div>
        <p className="text-xs text-[#CBD8F5] mt-1">
          {getToolDesc(tool, language)}
        </p>
      </div>

      {/* 1. EMI Loan Calculator */}
      {tool.id === 'emi' && (
        <div className="space-y-3.5">
          <div className="bg-white dark:bg-[#111B2E] rounded-xl p-4 border border-[#E4EAF2] dark:border-[#22314F] space-y-4">
            <div className="flex items-center justify-between border-b border-[#E4EAF2] dark:border-[#22314F] pb-2.5">
              <span className="text-xs font-bold text-[#667085] dark:text-[#94A3B8]">
                {pick5(language, 'Loan & EMI Parameters', 'कर्जा तथा किस्ता विवरण', 'लोन व EMI विवरण')}
              </span>
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  setEmiPrincipal(1200000);
                  setEmiTenureYears(16);
                  setEmiRate(8.6);
                }}
                className="text-xs font-bold text-[#155EEF] dark:text-[#93C5FD] hover:underline flex items-center gap-1 cursor-pointer min-h-[32px] px-1"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{pick5(language, 'Reset', 'रिसेट', 'रीसेट')}</span>
              </button>
            </div>

            {/* Loan Amount */}
            <div className="space-y-1.5">
              <div className="flex justify-between items-center gap-2">
                <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                  {pick5(language, 'Loan Amount (NPR):', 'कर्जा रकम (रु):', 'लोन राशि (NPR):')}
                </label>
                <input
                  type="number"
                  min={0}
                  value={emiPrincipal}
                  onChange={(e) => setEmiPrincipal(Math.max(0, parseFloat(e.target.value) || 0))}
                  className="w-36 text-right bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] dark:focus:border-[#3B82F6] rounded-xl py-2 px-2.5 text-sm font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                />
              </div>
              <input
                type="range"
                min={0}
                max={1500000}
                step={10000}
                value={Math.min(1500000, emiPrincipal)}
                onChange={(e) => setEmiPrincipal(parseFloat(e.target.value) || 0)}
                className="w-full accent-[#155EEF] dark:accent-[#3B82F6] cursor-pointer"
              />
              <div className="flex justify-between text-[10px] font-semibold text-[#667085] dark:text-[#94A3B8] tabular-nums">
                <span>0</span>
                <span>15,00,000</span>
              </div>
            </div>

            {/* Loan Term */}
            <div className="space-y-1.5">
              <div className="flex justify-between items-center gap-2">
                <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                  {pick5(language, 'Loan Term (Years):', 'कर्जा अवधि (वर्ष):', 'लोन अवधि (वर्ष):')}
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={0}
                    max={40}
                    value={emiTenureYears}
                    onChange={(e) => setEmiTenureYears(Math.max(0, parseFloat(e.target.value) || 0))}
                    className="w-20 text-right bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] dark:focus:border-[#3B82F6] rounded-xl py-2 px-2.5 text-sm font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                  />
                  <span className="text-xs font-semibold text-[#667085] dark:text-[#94A3B8]">Yrs</span>
                </div>
              </div>
              <input
                type="range"
                min={0}
                max={20}
                step={1}
                value={Math.min(20, emiTenureYears)}
                onChange={(e) => setEmiTenureYears(parseFloat(e.target.value) || 0)}
                className="w-full accent-[#155EEF] dark:accent-[#3B82F6] cursor-pointer"
              />
              <div className="flex justify-between text-[10px] font-semibold text-[#667085] dark:text-[#94A3B8] tabular-nums">
                <span>0</span>
                <span>20 Yrs</span>
              </div>
            </div>

            {/* Interest Rate */}
            <div className="space-y-1.5">
              <div className="flex justify-between items-center gap-2">
                <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                  {pick5(language, 'Interest Rate (%):', 'ब्याज दर (%):', 'ब्याज दर (%):')}
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={0}
                    max={50}
                    step={0.1}
                    value={emiRate}
                    onChange={(e) => setEmiRate(Math.max(0, parseFloat(e.target.value) || 0))}
                    className="w-20 text-right bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] dark:focus:border-[#3B82F6] rounded-xl py-2 px-2.5 text-sm font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                  />
                  <span className="text-xs font-semibold text-[#667085] dark:text-[#94A3B8]">%</span>
                </div>
              </div>
              <input
                type="range"
                min={0}
                max={20}
                step={0.1}
                value={Math.min(20, emiRate)}
                onChange={(e) => setEmiRate(parseFloat(e.target.value) || 0)}
                className="w-full accent-[#155EEF] dark:accent-[#3B82F6] cursor-pointer"
              />
              <div className="flex justify-between text-[10px] font-semibold text-[#667085] dark:text-[#94A3B8] tabular-nums">
                <span>0</span>
                <span>20%</span>
              </div>
            </div>
          </div>

          <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white rounded-xl p-4 border border-[#0E2654] dark:border-[#1E325C] space-y-3.5">
            <div>
              <span className="text-[11px] text-[#93C5FD] font-semibold uppercase tracking-wider">
                {pick5(language, 'Monthly EMI', 'मासिक किस्ता (Monthly EMI)', 'मासिक ईएमआई (EMI)')}
              </span>
              <div className="text-3xl font-extrabold text-[#FDE68A] mt-0.5 tabular-nums">
                {formatCurrency(emiMonthly, currency, language)}
              </div>
            </div>

            {emiTotalPayable > 0 && (
              <div className="space-y-1">
                <div className="h-2 w-full rounded-full overflow-hidden bg-white/15 flex">
                  <div
                    className="bg-[#93C5FD] h-full"
                    style={{ width: `${Math.round((emiPrincipal / emiTotalPayable) * 100)}%` }}
                  />
                  <div
                    className="bg-[#FDE68A] h-full"
                    style={{ width: `${Math.round((emiTotalInterest / emiTotalPayable) * 100)}%` }}
                  />
                </div>
                <div className="flex justify-between text-[11px] text-[#CBD8F5] font-medium tabular-nums">
                  <span>{pick5(language, 'Principal', 'साँवा', 'मूलधन')} {Math.round((emiPrincipal / emiTotalPayable) * 100)}%</span>
                  <span>{pick5(language, 'Interest', 'ब्याज', 'ब्याज')} {Math.round((emiTotalInterest / emiTotalPayable) * 100)}%</span>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="p-3 bg-white/10 rounded-lg border border-white/15">
                <span className="text-[#CBD8F5] text-[11px]">
                  {pick5(language, 'Total Interest', 'कुल ब्याज रकम', 'कुल ब्याज')}
                </span>
                <p className="font-bold text-[#FDE68A] text-sm mt-0.5 tabular-nums">
                  {formatCurrency(emiTotalInterest, currency, language)}
                </p>
              </div>
              <div className="p-3 bg-white/10 rounded-lg border border-white/15">
                <span className="text-[#CBD8F5] text-[11px]">
                  {pick5(language, 'Total Payable', 'कुल तिर्नुपर्ने रकम', 'कुल देय राशि')}
                </span>
                <p className="font-bold text-white text-sm mt-0.5 tabular-nums">
                  {formatCurrency(emiTotalPayable, currency, language)}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <button
                onClick={() =>
                  handleCopyText(
                    `Monthly EMI: ${formatCurrency(emiMonthly, currency, 'en')} | Loan: ${formatCurrency(
                      emiPrincipal,
                      currency,
                      'en'
                    )} | Interest: ${formatCurrency(emiTotalInterest, currency, 'en')} | Total Payable: ${formatCurrency(
                      emiTotalPayable,
                      currency,
                      'en'
                    )}`
                  )
                }
                className="min-h-[42px] bg-white/15 hover:bg-white/25 rounded-xl font-bold text-xs flex items-center justify-center gap-1 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{pick5(language, 'Copy', 'कपी', 'कॉपी')}</span>
              </button>
              <button
                onClick={() =>
                  handleSaveCurrent(
                    'EMI Calculator',
                    `${formatCurrency(emiMonthly, currency, 'en')}/mo (${emiTenureYears} Yrs @ ${emiRate}%)`,
                    emiMonthly
                  )
                }
                className="min-h-[42px] bg-white/15 hover:bg-white/25 rounded-xl font-bold text-xs flex items-center justify-center gap-1 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{pick5(language, 'Save', 'सेभ', 'सहेजें')}</span>
              </button>
              <button
                onClick={() =>
                  openFinanceReceipt(
                    'ऋण तथा मासिक किस्ता बिल (EMI Loan Voucher)',
                    formatCurrency(emiTotalPayable, currency, language),
                    [
                      {
                        label: 'Loan Amount (Principal)',
                        value: formatCurrency(emiPrincipal, currency, language),
                        subtotal: emiPrincipal,
                      },
                      {
                        label: 'Interest Amount',
                        value: formatCurrency(emiTotalInterest, currency, language),
                        subtotal: emiTotalInterest,
                        details: `Rate: ${emiRate}% p.a. | Term: ${emiTenureYears} Yrs (${emiMonths} mo)`,
                      },
                      {
                        label: 'Monthly EMI',
                        value: formatCurrency(emiMonthly, currency, language),
                        details: `${formatCurrency(emiMonthly, currency, language)} × ${emiMonths} months`,
                        subtotal: 0,
                        isInfo: true,
                      },
                    ],
                    `Monthly EMI: ${formatCurrency(emiMonthly, currency, language)} x ${emiMonths} months`
                  )
                }
                className="min-h-[42px] bg-[#D97706] hover:bg-[#B45309] text-white rounded-xl font-bold text-xs flex items-center justify-center gap-1 cursor-pointer"
              >
                <ReceiptIcon className="w-3.5 h-3.5" />
                <span>{pick5(language, 'Receipt', 'रसिद', 'रसीद')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 1b. SIP Calculator */}
      {tool.id === 'sip-calc' && (
        <div className="space-y-3.5">
          <div className="bg-white dark:bg-[#111B2E] rounded-xl p-4 border border-[#E4EAF2] dark:border-[#22314F] space-y-4">
            <div>
              <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block mb-1.5">
                {pick5(language, 'Investment Period:', 'लगानी अवधि:', 'निवेश अवधि:')}
              </label>
              <div className="grid grid-cols-4 gap-1 bg-[#EEF2F7] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] p-1 rounded-xl text-[11px] font-bold">
                {(
                  [
                    { id: 'annually', en: 'Annually', ne: 'वार्षिक' },
                    { id: 'monthly', en: 'Monthly', ne: 'मासिक' },
                    { id: 'quarterly', en: 'Quarterly', ne: 'त्रैमासिक' },
                    { id: 'half_yearly', en: 'Half-Yr', ne: 'अर्धवार्षिक' },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      playTapSound();
                      setSipPeriod(p.id);
                    }}
                    className={`min-h-[38px] px-1 rounded-lg transition cursor-pointer ${
                      sipPeriod === p.id
                        ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white'
                        : 'text-[#667085] dark:text-[#94A3B8]'
                    }`}
                  >
                    {language === 'ne' ? p.ne : p.en}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between items-center gap-2">
                <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                  {sipPeriod === 'annually'
                    ? pick5(language, 'Annual Investment:', 'वार्षिक लगानी:', 'वार्षिक निवेश:')
                    : sipPeriod === 'monthly'
                    ? pick5(language, 'Monthly Investment:', 'मासिक लगानी:', 'मासिक निवेश:')
                    : sipPeriod === 'quarterly'
                    ? pick5(language, 'Quarterly Investment:', 'त्रैमासिक लगानी:', 'त्रैमासिक निवेश:')
                    : pick5(language, 'Half-Yearly Investment:', 'अर्धवार्षिक लगानी:', 'अर्धवार्षिक निवेश:')}
                </label>
                <span className="text-xs font-bold text-[#155EEF] dark:text-[#93C5FD] tabular-nums">
                  {formatCurrency(sipAmount, currency, language)}
                </span>
              </div>
              <input
                type="number"
                min={0}
                value={sipAmount}
                onChange={(e) => setSipAmount(Math.max(0, parseFloat(e.target.value) || 0))}
                className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2.5 px-3 text-sm font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block mb-1">
                  {pick5(language, 'Expected Return (%):', 'अनुमानित प्रतिफल (%):', 'अपेक्षित रिटर्न (%):')}
                </label>
                <input
                  type="number"
                  min={0}
                  max={50}
                  step={0.5}
                  value={sipRate}
                  onChange={(e) => setSipRate(Math.max(0, parseFloat(e.target.value) || 0))}
                  className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2.5 px-3 text-sm font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block mb-1">
                  {pick5(language, 'Duration (Years):', 'समय अवधि (वर्ष):', 'अवधि (वर्ष):')}
                </label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={sipYears}
                  onChange={(e) => setSipYears(Math.max(0, parseFloat(e.target.value) || 0))}
                  className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2.5 px-3 text-sm font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                />
              </div>
            </div>
          </div>

          <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white rounded-xl p-4 border border-[#0E2654] dark:border-[#1E325C] space-y-3.5">
            <div>
              <span className="text-[11px] text-[#CBD8F5] font-semibold uppercase tracking-wider">
                {pick5(language, 'Total Future Value', 'कुल अनुमानित रकम (Maturity)', 'कुल अनुमानित राशि')}
              </span>
              <div className="text-3xl font-extrabold text-[#FDE68A] mt-0.5 tabular-nums">
                {formatCurrency(sipMaturityValue, currency, language)}
              </div>
            </div>

            {sipMaturityValue > 0 && (
              <div className="h-2 w-full rounded-full overflow-hidden bg-white/15 flex">
                <div
                  className="bg-[#93C5FD] h-full"
                  style={{ width: `${Math.round((sipTotalInvested / sipMaturityValue) * 100)}%` }}
                />
                <div
                  className="bg-[#FDE68A] h-full"
                  style={{ width: `${Math.round((sipEstimatedReturn / sipMaturityValue) * 100)}%` }}
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="p-3 bg-white/10 rounded-lg border border-white/15">
                <span className="text-[#CBD8F5] text-[11px]">
                  {pick5(language, 'Total Invested', 'जम्मा लगानी', 'कुल निवेश')}
                </span>
                <p className="font-bold text-white text-sm mt-0.5 tabular-nums">
                  {formatCurrency(sipTotalInvested, currency, language)}
                </p>
              </div>
              <div className="p-3 bg-white/10 rounded-lg border border-white/15">
                <span className="text-[#CBD8F5] text-[11px]">
                  {pick5(language, 'Est. Returns', 'अनुमानित लाभ', 'अनुमानित लाभ')}
                </span>
                <p className="font-bold text-[#93C5FD] text-sm mt-0.5 tabular-nums">
                  {formatCurrency(sipEstimatedReturn, currency, language)}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <button
                onClick={() =>
                  handleCopyText(
                    `SIP (${sipPeriod}): Invested ${formatCurrency(sipTotalInvested, currency, 'en')} | Returns ${formatCurrency(
                      sipEstimatedReturn,
                      currency,
                      'en'
                    )} | Total ${formatCurrency(sipMaturityValue, currency, 'en')}`
                  )
                }
                className="min-h-[42px] bg-white/15 hover:bg-white/25 rounded-xl font-bold text-xs flex items-center justify-center gap-1 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{pick5(language, 'Copy', 'कपी', 'कॉपी')}</span>
              </button>
              <button
                onClick={() =>
                  handleSaveCurrent(
                    'SIP Calculator',
                    `${sipPeriod} ${formatCurrency(sipAmount, currency, 'en')} @ ${sipRate}% for ${sipYears}y → ${formatCurrency(
                      sipMaturityValue,
                      currency,
                      'en'
                    )}`,
                    sipMaturityValue
                  )
                }
                className="min-h-[42px] bg-white/15 hover:bg-white/25 rounded-xl font-bold text-xs flex items-center justify-center gap-1 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{pick5(language, 'Save', 'सेभ', 'सहेजें')}</span>
              </button>
              <button
                onClick={() =>
                  openFinanceReceipt(
                    'SIP लगानी अनुमानित विवरण (SIP Statement)',
                    formatCurrency(sipMaturityValue, currency, language),
                    [
                      {
                        label: `Investment (${sipPeriod})`,
                        value: formatCurrency(sipAmount, currency, language),
                        subtotal: sipTotalInvested,
                        details: `${sipTotalPeriods} installments (${sipYears} years)`,
                      },
                      {
                        label: 'Expected Annual Return',
                        value: `${sipRate}% p.a.`,
                        subtotal: sipEstimatedReturn,
                        details: 'Estimated wealth gain',
                      },
                    ],
                    'Illustrative SIP projection based on user-entered expected annual return'
                  )
                }
                className="min-h-[42px] bg-[#D97706] hover:bg-[#B45309] text-white rounded-xl font-bold text-xs flex items-center justify-center gap-1 cursor-pointer"
              >
                <ReceiptIcon className="w-3.5 h-3.5" />
                <span>{pick5(language, 'Receipt', 'रसिद', 'रसीद')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 1c. FD Calculator */}
      {tool.id === 'fd-calc' && (
        <div className="space-y-3.5">
          <div className="bg-white dark:bg-[#111B2E] rounded-xl p-4 border border-[#E4EAF2] dark:border-[#22314F] space-y-4">
            <div>
              <div className="flex justify-between items-center mb-1">
                <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                  {pick5(language, 'Principal Amount:', 'साँवा रकम:', 'मूलधन राशि:')}
                </label>
                <span className="text-xs font-bold text-[#155EEF] dark:text-[#93C5FD] tabular-nums">
                  {formatCurrency(fdPrincipal, currency, language)}
                </span>
              </div>
              <input
                type="number"
                min={0}
                value={fdPrincipal}
                onChange={(e) => setFdPrincipal(Math.max(0, parseFloat(e.target.value) || 0))}
                className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] dark:focus:border-[#3B82F6] rounded-xl py-2.5 px-3 text-sm font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
              />
              <div className="flex gap-1.5 mt-2 overflow-x-auto text-xs font-bold">
                {[100000, 300000, 500000, 1000000, 2500000].map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => {
                      playTapSound();
                      setFdPrincipal(amt);
                    }}
                    className={`min-h-[34px] px-3 rounded-lg border text-[11px] cursor-pointer ${
                      fdPrincipal === amt
                        ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white border-[#155EEF] dark:border-[#2563EB]'
                        : 'bg-[#F7F9FC] dark:bg-[#17243D] text-[#667085] dark:text-[#94A3B8] border-[#E4EAF2] dark:border-[#22314F]'
                    }`}
                  >
                    {amt / 100000}L
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block mb-1">
                  {pick5(language, 'Interest Rate (%):', 'ब्याज दर (%):', 'ब्याज दर (%):')}
                </label>
                <input
                  type="number"
                  min={0}
                  max={30}
                  step={0.1}
                  value={fdRate}
                  onChange={(e) => setFdRate(Math.max(0, parseFloat(e.target.value) || 0))}
                  className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] dark:focus:border-[#3B82F6] rounded-xl py-2.5 px-3 text-sm font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block mb-1">
                  {pick5(language, 'Tenure (Years):', 'अवधि (वर्ष):', 'अवधि (वर्ष):')}
                </label>
                <input
                  type="number"
                  min={0}
                  max={30}
                  step={0.5}
                  value={fdTenureYears}
                  onChange={(e) => setFdTenureYears(Math.max(0, parseFloat(e.target.value) || 0))}
                  className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] dark:focus:border-[#3B82F6] rounded-xl py-2.5 px-3 text-sm font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block mb-1.5">
                {pick5(language, 'Interest Compounding:', 'चक्रवृद्धि प्रकार:', 'चक्रवृद्धि प्रकार:')}
              </label>
              <div className="grid grid-cols-4 gap-1 bg-[#EEF2F7] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] p-1 rounded-xl text-[11px] font-bold">
                {(
                  [
                    { val: 4, label: 'Quarterly' },
                    { val: 1, label: 'Yearly' },
                    { val: 2, label: 'Half-Yr' },
                    { val: 12, label: 'Monthly' },
                  ] as const
                ).map((c) => (
                  <button
                    key={c.val}
                    type="button"
                    onClick={() => {
                      playTapSound();
                      setFdCompounding(c.val);
                    }}
                    className={`min-h-[36px] rounded-lg transition cursor-pointer ${
                      fdCompounding === c.val
                        ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white'
                        : 'text-[#667085] dark:text-[#94A3B8]'
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white rounded-xl p-4 border border-[#0E2654] dark:border-[#1E325C] space-y-3.5">
            <div>
              <span className="text-[11px] text-[#CBD8F5] font-semibold uppercase tracking-wider">
                {pick5(language, 'Total Maturity Amount', 'कुल परिपक्वता रकम', 'कुल परिपक्वता राशि')}
              </span>
              <div className="text-3xl font-extrabold text-[#FDE68A] mt-0.5 tabular-nums">
                {formatCurrency(fdMaturityAmount, currency, language)}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="p-3 bg-white/10 rounded-lg border border-white/15">
                <span className="text-[#CBD8F5] text-[11px]">
                  {pick5(language, 'Principal', 'साँवा रकम', 'मूलधन')}
                </span>
                <p className="font-bold text-white text-sm mt-0.5 tabular-nums">
                  {formatCurrency(fdPrincipalSafe, currency, language)}
                </p>
              </div>
              <div className="p-3 bg-white/10 rounded-lg border border-white/15">
                <span className="text-[#CBD8F5] text-[11px]">
                  {pick5(language, 'Interest Earned', 'कुल ब्याज', 'कुल ब्याज')}
                </span>
                <p className="font-bold text-[#93C5FD] text-sm mt-0.5 tabular-nums">
                  {formatCurrency(fdInterestEarned, currency, language)}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <button
                onClick={() =>
                  handleCopyText(
                    `FD Maturity: ${formatCurrency(fdMaturityAmount, currency, 'en')} | Principal: ${formatCurrency(
                      fdPrincipalSafe,
                      currency,
                      'en'
                    )} | Interest: ${formatCurrency(fdInterestEarned, currency, 'en')}`
                  )
                }
                className="min-h-[42px] bg-white/15 hover:bg-white/25 rounded-xl font-bold text-xs flex items-center justify-center gap-1 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{pick5(language, 'Copy', 'कपी', 'कॉपी')}</span>
              </button>
              <button
                onClick={() =>
                  handleSaveCurrent(
                    'FD Calculator',
                    `${formatCurrency(fdPrincipalSafe, currency, 'en')} @ ${fdRate}% for ${fdTenureYears}y → ${formatCurrency(
                      fdMaturityAmount,
                      currency,
                      'en'
                    )}`,
                    fdMaturityAmount
                  )
                }
                className="min-h-[42px] bg-white/15 hover:bg-white/25 rounded-xl font-bold text-xs flex items-center justify-center gap-1 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{pick5(language, 'Save', 'सेभ', 'सहेजें')}</span>
              </button>
              <button
                onClick={() =>
                  openFinanceReceipt(
                    'मुद्दती निक्षेप विवरण (Fixed Deposit Statement)',
                    formatCurrency(fdMaturityAmount, currency, language),
                    [
                      {
                        label: 'Principal Deposit',
                        value: formatCurrency(fdPrincipalSafe, currency, language),
                        subtotal: fdPrincipalSafe,
                      },
                      {
                        label: 'Interest Earned',
                        value: formatCurrency(fdInterestEarned, currency, language),
                        subtotal: fdInterestEarned,
                        details: `Rate: ${fdRate}% p.a. | Tenure: ${fdTenureYears} Yrs`,
                      },
                    ],
                    `Compounded ${fdCompounding}x/yr | Tenure: ${fdTenureYears} Years`
                  )
                }
                className="min-h-[42px] bg-[#D97706] hover:bg-[#B45309] text-white rounded-xl font-bold text-xs flex items-center justify-center gap-1 cursor-pointer"
              >
                <ReceiptIcon className="w-3.5 h-3.5" />
                <span>{pick5(language, 'Receipt', 'रसिद', 'रसीद')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2. 13% VAT Calculator */}
      {tool.id === 'vat' && (
        <div className="space-y-3.5">
          <div className="bg-white dark:bg-[#111B2E] rounded-xl p-4 border border-[#E4EAF2] dark:border-[#22314F] space-y-3">
            <div className="grid grid-cols-2 gap-1 bg-[#EEF2F7] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] p-1 rounded-xl text-xs font-bold">
              <button
                onClick={() => { playTapSound(); setVatMode('add'); }}
                className={`min-h-[40px] rounded-lg transition cursor-pointer ${
                  vatMode === 'add' ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white' : 'text-[#667085] dark:text-[#94A3B8]'
                }`}
              >
                + १३% भ्याट जोड्नुहोस्
              </button>
              <button
                onClick={() => { playTapSound(); setVatMode('extract'); }}
                className={`min-h-[40px] rounded-lg transition cursor-pointer ${
                  vatMode === 'extract' ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white' : 'text-[#667085] dark:text-[#94A3B8]'
                }`}
              >
                - १३% भ्याट छुट्याउनुहोस्
              </button>
            </div>
            <div>
              <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block mb-1">
                मूल रकम (Amount):
              </label>
              <input
                type="number"
                value={vatAmount}
                onChange={(e) => setVatAmount(parseFloat(e.target.value) || 0)}
                className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] dark:focus:border-[#3B82F6] rounded-xl py-2.5 px-3 text-sm font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
              />
            </div>
          </div>

          <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white rounded-xl p-4 border border-[#0E2654] dark:border-[#1E325C] space-y-3">
            <div>
              <span className="text-[11px] text-[#CBD8F5] font-semibold uppercase tracking-wider">
                {vatMode === 'add' ? 'भ्याट सहित कुल रकम (Gross Total)' : 'भ्याट बाहेक खुद रकम (Net Amount)'}
              </span>
              <div className="text-3xl font-extrabold text-[#FDE68A] mt-0.5 tabular-nums">
                रु {vatFinalTotal.toLocaleString('en-IN')}
              </div>
            </div>
            <div className="p-3 bg-white/10 rounded-lg text-xs flex justify-between border border-white/15 tabular-nums">
              <span className="text-[#CBD8F5]">१३% VAT रकम:</span>
              <span className="font-bold text-[#93C5FD]">रु {vatCalculated.toLocaleString('en-IN')}</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => handleSaveCurrent('13% VAT', `रु ${vatFinalTotal} (VAT: रु ${vatCalculated})`, vatFinalTotal)}
                className="min-h-[42px] bg-white/15 hover:bg-white/25 rounded-xl font-bold text-xs flex items-center justify-center gap-1 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saveButtonLabel}</span>
              </button>
              <button
                onClick={() =>
                  openFinanceReceipt(
                    'नेपाल १३% भ्याट हिसाब बिल (VAT Invoice)',
                    formatCurrency(vatMode === 'add' ? vatFinalTotal : vatAmount, currency, language),
                    [
                      {
                        label: 'वस्तु/सेवा खुद रकम (Net Base Amount)',
                        value: formatCurrency(vatMode === 'add' ? vatAmount : vatFinalTotal, currency, language),
                        subtotal: vatMode === 'add' ? vatAmount : vatFinalTotal,
                      },
                      {
                        label: '१३% सरकारी भ्याट (13% VAT)',
                        value: formatCurrency(vatCalculated, currency, language),
                        subtotal: vatCalculated,
                        details: vatMode === 'add' ? '१३% थप गरिएको' : 'कुल रकम भित्र समावेश भएको १३%',
                      },
                    ],
                    'GAULE CALCULATOR 100% Offline Tax Verified'
                  )
                }
                className="min-h-[42px] bg-[#D97706] hover:bg-[#B45309] rounded-xl font-bold text-xs flex items-center justify-center gap-1 cursor-pointer"
              >
                <ReceiptIcon className="w-3.5 h-3.5" />
                <span>भ्याट बिल रसिद</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 3. NPR ⇄ INR Currency Converter */}
      {tool.id === 'npr-inr' && (
        <div className="space-y-3.5">
          <div className="bg-white dark:bg-[#111B2E] rounded-xl p-4 border border-[#E4EAF2] dark:border-[#22314F] space-y-3">
            <div className="grid grid-cols-2 gap-1 bg-[#EEF2F7] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] p-1 rounded-xl text-xs font-bold">
              <button
                onClick={() => { playTapSound(); setNprToInrMode('nprToInr'); }}
                className={`min-h-[40px] rounded-lg transition cursor-pointer ${
                  nprToInrMode === 'nprToInr' ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white' : 'text-[#667085] dark:text-[#94A3B8]'
                }`}
              >
                नेपाली (NPR) → भारु (INR)
              </button>
              <button
                onClick={() => { playTapSound(); setNprToInrMode('inrToNpr'); }}
                className={`min-h-[40px] rounded-lg transition cursor-pointer ${
                  nprToInrMode === 'inrToNpr' ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white' : 'text-[#667085] dark:text-[#94A3B8]'
                }`}
              >
                भारु (INR) → नेपाली (NPR)
              </button>
            </div>
            <div>
              <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block mb-1">
                {nprToInrMode === 'nprToInr' ? 'रकम (नेपाली रुपैयाँ NPR):' : 'रकम (भारतीय रुपया INR):'}
              </label>
              <input
                type="number"
                value={currencyAmount}
                onChange={(e) => setCurrencyAmount(parseFloat(e.target.value) || 0)}
                className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] dark:focus:border-[#3B82F6] rounded-xl py-2.5 px-3 text-sm font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
              />
            </div>
            <div className="flex items-center justify-between text-xs pt-1">
              <span className="text-[#667085] dark:text-[#94A3B8] font-medium">विनिमय दर (Exchange Rate):</span>
              <div className="flex items-center gap-1.5">
                <span className="text-[#172B4D] dark:text-[#EFF4FB] font-bold">१ INR = </span>
                <input
                  type="number"
                  step="0.01"
                  value={customBatta}
                  onChange={(e) => setCustomBatta(parseFloat(e.target.value) || 1.6)}
                  className="w-16 bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] dark:focus:border-[#3B82F6] rounded-lg text-center font-bold text-[#155EEF] dark:text-[#93C5FD] py-1.5 tabular-nums outline-none"
                />
                <span className="text-[#172B4D] dark:text-[#EFF4FB] font-bold">NPR</span>
              </div>
            </div>
          </div>

          <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white rounded-xl p-4 border border-[#0E2654] dark:border-[#1E325C] space-y-3 text-center">
            <span className="text-[11px] text-[#CBD8F5] font-semibold uppercase tracking-wider">परिवर्तित रकम (Converted Result)</span>
            <div className="text-3xl font-extrabold text-[#FDE68A] tabular-nums">
              {nprToInrMode === 'nprToInr' ? `₹ ${nprInrResult.toLocaleString('en-IN')} INR` : `रु ${nprInrResult.toLocaleString('en-IN')} NPR`}
            </div>
            <button
              onClick={() => handleSaveCurrent('NPR ⇄ INR', `${currencyAmount} → ${nprInrResult}`, nprInrResult)}
              className="w-full min-h-[42px] bg-white text-[#12316B] hover:bg-[#EFF4FF] rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saveButtonLabel}</span>
            </button>
          </div>
        </div>
      )}

      {/* 4. NEA Electricity Bill Calculator */}
      {tool.id === 'nea-bill' && (
        <div className="space-y-3.5">
          <div className="bg-white dark:bg-[#111B2E] rounded-xl p-4 border border-[#E4EAF2] dark:border-[#22314F] space-y-3">
            <div>
              <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block mb-1">
                खपत भएको युनिट (Electricity Units):
              </label>
              <input
                type="number"
                value={neaUnits}
                onChange={(e) => setNeaUnits(parseInt(e.target.value) || 0)}
                className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] dark:focus:border-[#3B82F6] rounded-xl py-2.5 px-3 text-sm font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block mb-1.5">
                घरेलु मिटर क्षमता (Phase Ampere):
              </label>
              <div className="grid grid-cols-3 gap-2 text-xs font-bold">
                {(['5A', '15A', '30A'] as const).map((p) => (
                  <button
                    key={p}
                    onClick={() => { playTapSound(); setNeaPhase(p); }}
                    className={`min-h-[40px] rounded-xl border transition cursor-pointer ${
                      neaPhase === p
                        ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white border-[#155EEF] dark:border-[#2563EB]'
                        : 'bg-[#F7F9FC] dark:bg-[#17243D] text-[#667085] dark:text-[#94A3B8] border-[#E4EAF2] dark:border-[#22314F]'
                    }`}
                  >
                    {p} Capacity
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white rounded-xl p-4 border border-[#0E2654] dark:border-[#1E325C] space-y-3 text-center">
            <span className="text-[11px] text-[#CBD8F5] font-semibold uppercase tracking-wider">अनुमानित बिजुली बिल (Estimated Bill)</span>
            <div className="text-3xl font-extrabold text-[#FDE68A] tabular-nums">
              रु {neaTotal.toLocaleString('en-IN')}
            </div>
            <p className="text-xs text-[#CBD8F5]">
              {neaUnits} युनिट ({neaPhase} मिटर स्ल्याब दर + न्यूनतम सेवा शुल्क)
            </p>
            <button
              onClick={() => handleSaveCurrent('NEA Electricity Bill', `रु ${neaTotal} (${neaUnits} Units)`, neaTotal)}
              className="w-full min-h-[42px] bg-white text-[#12316B] hover:bg-[#EFF4FF] rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saveButtonLabel}</span>
            </button>
          </div>
        </div>
      )}

      {/* 5. Income Tax Calculator */}
      {tool.id === 'income-tax' && (
        <div className="space-y-3.5">
          <div className="bg-white dark:bg-[#111B2E] rounded-xl p-4 border border-[#E4EAF2] dark:border-[#22314F] space-y-3">
            <div className="grid grid-cols-2 gap-1 bg-[#EEF2F7] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] p-1 rounded-xl text-xs font-bold">
              <button
                onClick={() => { playTapSound(); setMaritalStatus('single'); }}
                className={`min-h-[40px] rounded-lg transition cursor-pointer ${
                  maritalStatus === 'single' ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white' : 'text-[#667085] dark:text-[#94A3B8]'
                }`}
              >
                अविवाहित (Single)
              </button>
              <button
                onClick={() => { playTapSound(); setMaritalStatus('married'); }}
                className={`min-h-[40px] rounded-lg transition cursor-pointer ${
                  maritalStatus === 'married' ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white' : 'text-[#667085] dark:text-[#94A3B8]'
                }`}
              >
                विवाहित (Married)
              </button>
            </div>

            <div>
              <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block mb-1">
                मासिक तलब (Monthly Gross Salary):
              </label>
              <input
                type="number"
                value={monthlySalary}
                onChange={(e) => setMonthlySalary(parseFloat(e.target.value) || 0)}
                className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] dark:focus:border-[#3B82F6] rounded-xl py-2.5 px-3 text-sm font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block mb-1">
                मासिक कट्टी (EPF / CIT / Insurance):
              </label>
              <input
                type="number"
                value={citDeduction}
                onChange={(e) => setCitDeduction(parseFloat(e.target.value) || 0)}
                className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] dark:focus:border-[#3B82F6] rounded-xl py-2.5 px-3 text-sm font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
              />
            </div>
          </div>

          <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white rounded-xl p-4 border border-[#0E2654] dark:border-[#1E325C] space-y-3.5">
            <div>
              <span className="text-[11px] text-[#CBD8F5] font-semibold uppercase tracking-wider">मासिक आयकर (Monthly TDS)</span>
              <div className="text-3xl font-extrabold text-[#FCA5A5] mt-0.5 tabular-nums">
                रु {monthlyTax.toLocaleString('en-IN')} / mo
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="p-3 bg-white/10 rounded-lg border border-white/15">
                <span className="text-[#CBD8F5] text-[11px]">हात पर्ने तलब (Net Pay)</span>
                <p className="font-bold text-[#93C5FD] text-sm mt-0.5 tabular-nums">
                  रु {monthlyTakeHome.toLocaleString('en-IN')}
                </p>
              </div>
              <div className="p-3 bg-white/10 rounded-lg border border-white/15">
                <span className="text-[#CBD8F5] text-[11px]">वार्षिक कुल कर (Annual)</span>
                <p className="font-bold text-[#FDE68A] text-sm mt-0.5 tabular-nums">
                  रु {annualTax.toLocaleString('en-IN')}
                </p>
              </div>
            </div>
            <button
              onClick={() => handleSaveCurrent('Income Tax', `TDS: रु ${monthlyTax}/mo | Net: रु ${monthlyTakeHome}`, monthlyTax)}
              className="w-full min-h-[42px] bg-white text-[#12316B] hover:bg-[#EFF4FF] rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saveButtonLabel}</span>
            </button>
          </div>
        </div>
      )}

      {/* 6. Land Valuation Calculator */}
      {tool.id === 'land-valuation' && (
        <div className="space-y-3.5">
          <div className="bg-white dark:bg-[#111B2E] rounded-xl p-4 border border-[#E4EAF2] dark:border-[#22314F] space-y-3">
            <div className="grid grid-cols-2 gap-1 bg-[#EEF2F7] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] p-1 rounded-xl text-xs font-bold">
              <button
                onClick={() => { playTapSound(); setLandAreaUnits('aana'); }}
                className={`min-h-[40px] rounded-lg transition cursor-pointer ${
                  landAreaUnits === 'aana' ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white' : 'text-[#667085] dark:text-[#94A3B8]'
                }`}
              >
                आना (पहाडी प्रणाली)
              </button>
              <button
                onClick={() => { playTapSound(); setLandAreaUnits('kattha'); }}
                className={`min-h-[40px] rounded-lg transition cursor-pointer ${
                  landAreaUnits === 'kattha' ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white' : 'text-[#667085] dark:text-[#94A3B8]'
                }`}
              >
                कठ्ठा (तराई प्रणाली)
              </button>
            </div>

            <div>
              <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block mb-1">
                जग्गाको परिणाम ({landAreaUnits === 'aana' ? 'आना' : 'कठ्ठा'}):
              </label>
              <input
                type="number"
                value={landUnitsCount}
                onChange={(e) => setLandUnitsCount(parseFloat(e.target.value) || 0)}
                className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] dark:focus:border-[#3B82F6] rounded-xl py-2.5 px-3 text-sm font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-[11px] font-bold text-[#667085] dark:text-[#94A3B8] block mb-1">मालपोत सरकारी दर (रु):</label>
                <input
                  type="number"
                  value={govtMalpotRate}
                  onChange={(e) => setGovtMalpotRate(parseFloat(e.target.value) || 0)}
                  className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] dark:focus:border-[#3B82F6] rounded-xl py-2 px-2.5 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-[#667085] dark:text-[#94A3B8] block mb-1">बजार चलनचल्ती दर (रु):</label>
                <input
                  type="number"
                  value={marketRate}
                  onChange={(e) => setMarketRate(parseFloat(e.target.value) || 0)}
                  className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] dark:focus:border-[#3B82F6] rounded-xl py-2 px-2.5 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                />
              </div>
            </div>
          </div>

          <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white rounded-xl p-4 border border-[#0E2654] dark:border-[#1E325C] space-y-3.5">
            <div>
              <span className="text-[11px] text-[#CBD8F5] font-semibold uppercase tracking-wider">बजार कुल मूल्याङ्कन (Market Value)</span>
              <div className="text-3xl font-extrabold text-[#FDE68A] mt-0.5 tabular-nums">
                रु {totalMarketValue.toLocaleString('en-IN')}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="p-3 bg-white/10 rounded-lg border border-white/15">
                <span className="text-[#CBD8F5] text-[11px]">सरकारी मालपोत मूल्य</span>
                <p className="font-bold text-white text-sm mt-0.5 tabular-nums">
                  रु {totalGovtValue.toLocaleString('en-IN')}
                </p>
              </div>
              <div className="p-3 bg-white/10 rounded-lg border border-white/15">
                <span className="text-[#CBD8F5] text-[11px]">रजिष्ट्रेसन दस्तुर (५%)</span>
                <p className="font-bold text-[#93C5FD] text-sm mt-0.5 tabular-nums">
                  रु {estimatedRegistryTax.toLocaleString('en-IN')}
                </p>
              </div>
            </div>
            <button
              onClick={() => handleSaveCurrent('Land Valuation', `Market: रु ${totalMarketValue} | Govt: रु ${totalGovtValue}`, totalMarketValue)}
              className="w-full min-h-[42px] bg-white text-[#12316B] hover:bg-[#EFF4FF] rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saveButtonLabel}</span>
            </button>
          </div>
        </div>
      )}

      {/* Universal Receipt Modal */}
      <ReceiptModal
        isOpen={isReceiptOpen}
        onClose={() => setIsReceiptOpen(false)}
        moduleType="finance_general"
        title={receiptData.title}
        totalAmountText={receiptData.totalAmountText}
        items={receiptData.items}
        note={receiptData.note}
        language={language}
      />
    </div>
  );
};
