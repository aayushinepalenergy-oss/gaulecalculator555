import React, { useEffect, useRef, useState } from 'react';
import { RotateCcw, Copy, Save, BookOpen, Receipt as ReceiptIcon, ArrowRightLeft, Scale } from 'lucide-react';
import { Language, Currency } from '../../types';
import { translations } from '../../data/translations';
import { formatCurrency, toDevanagari } from '../../utils/nepaliCalendar';
import { playSuccessSound, playTapSound } from '../../utils/audio';
import { saveCalculationToHistory } from '../../utils/storage';
import { ReceiptModal } from '../ReceiptModal';
import { pick5 } from '../../utils/i18nHelper';
import { copyTextSafe } from '../../utils/androidBridge';
import { loadToolDraft, saveToolDraft, clearToolDraft } from '../../utils/toolDraftStorage';

interface PriceWeightDraft {
  mode: 1 | 2;
  refWeightGrams: number;
  refPrice: number;
  refPriceInput: string;
  payingAmount: number;
  payingAmountInput: string;
  wantedGrams: number;
  wantedGramsInput: string;
}

interface PriceWeightCalculatorProps {
  language: Language;
  currency: Currency;
  onOpenNotebook: () => void;
  showToast: (msg: string) => void;
}

export const PriceWeightCalculator: React.FC<PriceWeightCalculatorProps> = ({
  language,
  currency,
  onOpenNotebook,
  showToast,
}) => {
  const t = translations[language];

  const initialDraftRef = useRef<Partial<PriceWeightDraft> | null>(null);
  if (initialDraftRef.current === null) {
    initialDraftRef.current = loadToolDraft<PriceWeightDraft>('price-weight') || {};
  }
  const initialDraft = initialDraftRef.current;

  // Mode: 1: Money to Grams | 2: Grams to Money
  const [mode, setMode] = useState<1 | 2>(initialDraft.mode ?? 1);

  // Reference Rate
  const [refWeightGrams, setRefWeightGrams] = useState<number>(initialDraft.refWeightGrams ?? 1000); // 1000g = 1kg
  const [refPrice, setRefPrice] = useState<number>(initialDraft.refPrice ?? 100);
  const [refPriceInput, setRefPriceInput] = useState<string>(initialDraft.refPriceInput ?? '100');

  // Input for Mode 1: Customer Paying Amount (Money)
  const [payingAmount, setPayingAmount] = useState<number>(initialDraft.payingAmount ?? 5);
  const [payingAmountInput, setPayingAmountInput] = useState<string>(initialDraft.payingAmountInput ?? '5');

  // Input for Mode 2: Wanted Weight (in grams)
  const [wantedGrams, setWantedGrams] = useState<number>(initialDraft.wantedGrams ?? 250);
  const [wantedGramsInput, setWantedGramsInput] = useState<string>(initialDraft.wantedGramsInput ?? '250');

  // Receipt Modal
  const [isReceiptOpen, setIsReceiptOpen] = useState(false);

  useEffect(() => {
    saveToolDraft<PriceWeightDraft>('price-weight', {
      mode,
      refWeightGrams,
      refPrice,
      refPriceInput,
      payingAmount,
      payingAmountInput,
      wantedGrams,
      wantedGramsInput,
    });
  }, [
    mode,
    refWeightGrams,
    refPrice,
    refPriceInput,
    payingAmount,
    payingAmountInput,
    wantedGrams,
    wantedGramsInput,
  ]);

  // Calculations:
  // Mode 1: Weight in grams = (payingAmount / refPrice) * refWeightGrams
  const calculatedGrams = +( (payingAmount / Math.max(0.01, refPrice)) * refWeightGrams ).toFixed(2);
  const calculatedKg = +(calculatedGrams / 1000).toFixed(3);

  // Mode 2: Money = (wantedGrams / refWeightGrams) * refPrice
  const calculatedMoney = Math.round((wantedGrams / Math.max(1, refWeightGrams)) * refPrice);

  const handleReset = () => {
    playTapSound();
    clearToolDraft('price-weight');
    setRefWeightGrams(1000);
    setRefPrice(100);
    setRefPriceInput('100');
    setPayingAmount(5);
    setPayingAmountInput('5');
    setWantedGrams(250);
    setWantedGramsInput('250');
  };

  const handleSave = () => {
    playSuccessSound();
    if (mode === 1) {
      saveCalculationToHistory({
        toolId: 'price-weight',
        toolName: language === 'ne' ? 'रुपैयाँ ↔ तौल (Price to Weight)' : 'Price ↔ Weight Calculator',
        date: new Date().toLocaleDateString('en-GB'),
        title: `रु ${payingAmount} → ${calculatedGrams}g (${calculatedKg}kg)`,
        summary: `दर: रु ${refPrice} / ${refWeightGrams}g`,
        amount: payingAmount,
        currency,
        details: {
          'दर (Rate)': `${formatCurrency(refPrice, currency, language)} / ${refWeightGrams}g`,
          'ग्राहकको रकम': formatCurrency(payingAmount, currency, language),
          'प्राप्त हुने तौल (Grams)': `${calculatedGrams} ग्राम (g)`,
          'किलोग्राम (Kg)': `${calculatedKg} kg`,
        },
      });
    } else {
      saveCalculationToHistory({
        toolId: 'price-weight',
        toolName: language === 'ne' ? 'तौल ↔ रुपैयाँ (Weight to Price)' : 'Weight ↔ Price Calculator',
        date: new Date().toLocaleDateString('en-GB'),
        title: `${wantedGrams}g → रु ${calculatedMoney}`,
        summary: `दर: रु ${refPrice} / ${refWeightGrams}g`,
        amount: calculatedMoney,
        currency,
        details: {
          'दर (Rate)': `${formatCurrency(refPrice, currency, language)} / ${refWeightGrams}g`,
          'चाहिएको तौल': `${wantedGrams} ग्राम`,
          'तिर्नुपर्ने रकम': formatCurrency(calculatedMoney, currency, language),
        },
      });
    }
    showToast(t.savedToast);
  };

  const handleCopy = () => {
    playTapSound();
    const text =
      mode === 1
        ? `*⚖️ GHAULE PRICE ↔ WEIGHT*\n` +
          `दर: रु ${refPrice} प्रति ${refWeightGrams === 1000 ? '१ किलो' : `${refWeightGrams}g`}\n` +
          `ग्राहकको रकम: रु ${payingAmount}\n` +
          `*पाउने वजन: ${calculatedGrams} ग्राम (${calculatedKg} kg)*`
        : `*⚖️ GHAULE WEIGHT ↔ PRICE*\n` +
          `दर: रु ${refPrice} प्रति ${refWeightGrams === 1000 ? '१ किलो' : `${refWeightGrams}g`}\n` +
          `सामानको वजन: ${wantedGrams} ग्राम\n` +
          `*तिर्नुपर्ने रकम: रु ${calculatedMoney}*`;

    void copyTextSafe(text).then((ok) => {
      showToast(ok ? t.copiedToast : 'Copy unavailable');
    });
  };

  return (
    <div className="space-y-4 pb-20 select-none">
      {/* Breadcrumb */}
      <div className="flex items-center justify-between px-1 text-xs">
        <span className="text-[#68758A] dark:text-[#94A3B8] font-medium">Shop &amp; Dukaan</span>
        <span className="text-[#68758A] dark:text-[#94A3B8] font-medium">Rate &amp; Weight</span>
      </div>

      {/* Header Card */}
      <div className="neu-blue-panel p-4 rounded-2xl text-white flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-11 h-11 rounded-xl bg-white/15 border border-white/20 flex items-center justify-center shrink-0">
            <Scale className="w-5 h-5 text-white" />
          </div>
          <div className="min-w-0">
            <h4 className="text-sm font-bold text-white truncate">Price ↔ Weight Calculator</h4>
            <p className="text-[11px] text-white/80 mt-0.5 truncate">
              Calculate grams from money &amp; price from weight
            </p>
          </div>
        </div>
        <button
          onClick={handleReset}
          className="w-10 h-10 rounded-xl bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition cursor-pointer shrink-0"
          aria-label="Reset"
        >
          <RotateCcw className="w-4 h-4" />
        </button>
      </div>

      {/* Mode Switcher: 1. Money -> Grams | 2. Grams -> Money */}
      <div className="neu-inset flex items-center p-1.5 rounded-2xl gap-1.5 text-xs font-semibold">
        <button
          onClick={() => {
            playTapSound();
            setMode(1);
          }}
          className={`flex-1 flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl transition cursor-pointer min-h-[42px] ${
            mode === 1
              ? 'neu-btn-blue font-bold'
              : 'text-[#68758A] dark:text-[#94A3B8] hover:text-[#18243A] dark:hover:text-[#EFF4FB]'
          }`}
        >
          <ArrowRightLeft className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{t.moneyToGrams}</span>
        </button>
        <button
          onClick={() => {
            playTapSound();
            setMode(2);
          }}
          className={`flex-1 flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl transition cursor-pointer min-h-[42px] ${
            mode === 2
              ? 'neu-btn-blue font-bold'
              : 'text-[#68758A] dark:text-[#94A3B8] hover:text-[#18243A] dark:hover:text-[#EFF4FB]'
          }`}
        >
          <Scale className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{t.gramsToMoney}</span>
        </button>
      </div>

      {/* Card 1: Reference Rate / Unit Price */}
      <div className="neu-card rounded-2xl p-4 space-y-3">
        <div className="flex items-center gap-2 text-xs font-bold text-[#18243A] dark:text-[#EFF4FB]">
          <Scale className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF]" />
          <span>{t.refRateHeader}</span>
        </div>

        <div>
          <label className="text-xs text-[#68758A] dark:text-[#94A3B8] font-medium block mb-1">
            {t.refWeightLabel}
          </label>
          <select
            value={refWeightGrams}
            onChange={(e) => setRefWeightGrams(parseInt(e.target.value))}
            className="neu-inset w-full rounded-xl py-2.5 px-3 text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] outline-none"
          >
            <option value={1000}>1 Kilogram (1000g)</option>
            <option value={500}>Half Kilogram (500g)</option>
            <option value={250}>1 Pav (250g)</option>
            <option value={100}>100 Grams (100g)</option>
            <option value={40000}>1 Man (40 Kilogram / धार्नी)</option>
          </select>
        </div>

        <div>
          <label className="text-xs text-[#68758A] dark:text-[#94A3B8] font-medium block mb-1">
            {t.priceForThisWeight}
          </label>
          <div className="relative">
            <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-[#68758A] dark:text-[#94A3B8]">
              {currency === 'NPR' ? 'रु' : '₹'}
            </span>
            <input
              type="number"
              inputMode="decimal"
              value={refPriceInput}
              onChange={(e) => {
                setRefPriceInput(e.target.value);
                const p = parseFloat(e.target.value);
                if (!isNaN(p)) setRefPrice(p);
              }}
              className="neu-inset w-full rounded-xl py-2.5 pl-9 pr-4 text-sm font-bold text-[#18243A] dark:text-[#EFF4FB] outline-none tabular-nums"
            />
          </div>
        </div>
      </div>

      {/* Card 2: Customer Paying Amount (Mode 1) or Wanted Grams (Mode 2) */}
      <div className="neu-card rounded-2xl p-4 space-y-2.5">
        <div className="flex items-center justify-between text-xs font-bold text-[#18243A] dark:text-[#EFF4FB]">
          <span>{mode === 1 ? t.customerPayingAmount : 'Customer Wanted Weight (Grams)'}</span>
          <span className="text-[#68758A] dark:text-[#94A3B8] font-normal tabular-nums">e.g. {mode === 1 ? '5' : '250'}</span>
        </div>

        <div className="relative">
          {mode === 1 && (
            <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-[#2455C5] dark:text-[#7BA5FF]">
              {currency === 'NPR' ? 'रु' : '₹'}
            </span>
          )}
          <input
            type="number"
            inputMode="decimal"
            value={mode === 1 ? payingAmountInput : wantedGramsInput}
            onChange={(e) => {
              if (mode === 1) {
                setPayingAmountInput(e.target.value);
                const val = parseFloat(e.target.value);
                if (!isNaN(val)) setPayingAmount(val);
              } else {
                setWantedGramsInput(e.target.value);
                const val = parseFloat(e.target.value);
                if (!isNaN(val)) setWantedGrams(val);
              }
            }}
            className={`neu-inset w-full rounded-xl py-3 text-lg font-bold text-[#18243A] dark:text-[#EFF4FB] outline-none tabular-nums ${
              mode === 1 ? 'pl-9 pr-14' : 'pl-4 pr-16'
            }`}
          />
          <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-bold text-[#2455C5] dark:text-[#7BA5FF]">
            {mode === 1 ? (currency === 'NPR' ? 'NPR' : 'INR') : 'GRAMS'}
          </span>
        </div>
      </div>

      {/* Card 3: CALCULATION RESULT */}
      <div className="neu-blue-panel text-white rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between text-xs border-b border-white/15 pb-2.5">
          <span className="font-bold text-[#CBD8F5]">
            {t.calculationResult}
          </span>
          <span className="font-semibold text-[#93C5FD]">
            {mode === 1 ? 'रुपैयाँ → ग्राम' : 'ग्राम → रुपैयाँ'}
          </span>
        </div>

        {mode === 1 ? (
          <div className="space-y-1 text-center py-1">
            <p className="text-xs text-[#CBD8F5]">
              {t.weightCustomerReceives} {currency === 'NPR' ? 'रु' : '₹'} {payingAmount}:
            </p>
            <div className="text-3xl sm:text-4xl font-bold text-[#FDE68A] tracking-tight tabular-nums">
              {calculatedGrams} ग्राम (g)
            </div>
            <p className="text-xs text-[#93C5FD] font-semibold tabular-nums">= {calculatedKg} किलोग्राम (kg)</p>
          </div>
        ) : (
          <div className="space-y-1 text-center py-1">
            <p className="text-xs text-[#CBD8F5]">
              Price customer pays for {wantedGrams} grams:
            </p>
            <div className="text-3xl sm:text-4xl font-bold text-[#FDE68A] tracking-tight tabular-nums">
              {currency === 'NPR' ? 'रु' : '₹'} {calculatedMoney.toLocaleString('en-IN')}
            </div>
            <p className="text-xs text-[#93C5FD] font-semibold tabular-nums">
              (= {currency === 'NPR' ? 'रु' : '₹'} {refPrice} प्रति {refWeightGrams} ग्राम दर)
            </p>
          </div>
        )}

        {/* Action Buttons */}
        <div className="grid grid-cols-2 gap-2 pt-1">
          <button
            onClick={handleCopy}
            className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-white/15 hover:bg-white/25 text-white font-semibold text-xs transition cursor-pointer min-h-[42px]"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>{t.copy}</span>
          </button>
          <button
            onClick={handleSave}
            className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-white text-[#1B42A3] hover:bg-[#EAF0F8] font-bold text-xs transition cursor-pointer min-h-[42px]"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{t.saveHistory}</span>
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={() => {
              playTapSound();
              onOpenNotebook();
            }}
            className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-white/12 hover:bg-white/20 text-white font-semibold text-xs transition border border-white/15 cursor-pointer min-h-[42px]"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>{t.notebook}</span>
          </button>
          <button
            onClick={() => {
              playTapSound();
              setIsReceiptOpen(true);
            }}
            className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[#D97706] hover:bg-[#B45309] text-white font-bold text-xs transition cursor-pointer min-h-[42px]"
          >
            <ReceiptIcon className="w-3.5 h-3.5" />
            <span>{t.viewBill}</span>
          </button>
        </div>
      </div>

      {/* Universal Printable Receipt Modal */}
      <ReceiptModal
        isOpen={isReceiptOpen}
        onClose={() => setIsReceiptOpen(false)}
        moduleType="shop"
        title={pick5(language, {
          en: 'Price to Weight Bill',
          hi: 'दाम एवं तौल बिल',
          bho: 'दाम आ तौल बिल',
          mai: 'दाम आ तौल बिल',
          ne: 'दाम तथा तौल हिसाब बिल (Price to Weight Bill)',
        }, 'PriceWeightCalculator')}
        totalAmountText={
          mode === 1
            ? formatCurrency(payingAmount, currency, language)
            : formatCurrency(calculatedMoney, currency, language)
        }
        items={[
          {
            label: pick5(language, {
              en: 'Item Description',
              hi: 'सामान विवरण',
              bho: 'सामान के विवरण',
              mai: 'सामान विवरण',
              ne: 'सामान विवरण (Item)',
            }, 'PriceWeightCalculator'),
            value: mode === 1
              ? `${pick5(language, { en: 'Weight', hi: 'वजन', bho: 'तौल', mai: 'तौल', ne: 'तौल' }, 'PriceWeightCalculator')}: ${calculatedGrams}g (${calculatedKg} kg)`
              : `${pick5(language, { en: 'Weight', hi: 'वजन', bho: 'तौल', mai: 'तौल', ne: 'तौल' }, 'PriceWeightCalculator')}: ${wantedGrams}g`,
            quantity: mode === 1 ? calculatedGrams : wantedGrams,
            unit: pick5(language, { en: 'g', hi: 'ग्राम', bho: 'ग्राम', mai: 'ग्राम', ne: 'ग्राम (g)' }, 'PriceWeightCalculator'),
            rate: Math.round((refPrice / (refWeightGrams || 1000)) * 1000),
            subtotal: mode === 1 ? payingAmount : calculatedMoney,
            details: `${pick5(language, { en: 'Rate', hi: 'दर', bho: 'दर', mai: 'दर', ne: 'दर' }, 'PriceWeightCalculator')}: ${language === 'en' ? 'Rs.' : 'रु'} ${refPrice} / ${refWeightGrams}g`,
          },
        ]}
        note="GHAULE CALCULATOR 100% Offline Shop & Weighing System"
        language={language}
      />
    </div>
  );
};
