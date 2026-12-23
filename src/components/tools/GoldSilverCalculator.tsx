/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Nepal Gold & Silver Calculator (नेपाल सुन–चाँदी आसान हिसाब)
 * Designed for rural, village, and urban users across Nepal.
 * Supports:
 * - 24K, 22K (Tejabi), 21K, 20K, 18K, 14K Gold
 * - 999, 925, 900, 800 Silver
 * - Tola, Aana, Laal, Gram, Kilogram, Compound unit input
 * - BUY & SELL modes with pure metal adjustments
 * - 4-Step Easy Mode for rural users + Advanced Mode
 * - Live FENERGOSIDA market rates with Admin Firestore update capability
 * - WhatsApp share, Save to History/Notebook, and Printable Receipt
 */

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Sparkles,
  Scale,
  ShoppingBag,
  ArrowRightLeft,
  Share2,
  Copy,
  Save,
  RotateCcw,
  Receipt,
  Check,
  FileText,
  Coins,
  SlidersHorizontal,
  Zap,
} from 'lucide-react';
import { Language, Currency } from '../../types';
import { appendUserIdentityToShareText } from '../../utils/userIdentityHelper';
import {
  MetalType,
  CalculationMode,
  WeightUnit,
  GOLD_PURITIES,
  SILVER_PURITIES,
  calculateGoldSilver,
  convertToGrams,
  formatNPR,
  toDevDigits,
  CalculationResult,
  GRAMS_PER_TOLA,
} from '../../utils/goldSilverEngine';
import {
  goldSilverRateManager,
  MarketRates,
} from '../../utils/goldSilverRateManager';
import { saveCalculationToHistory, saveNote } from '../../utils/storage';
import { playSuccessSound, playTapSound } from '../../utils/audio';
import { formatDateToBS } from '../../utils/nepaliCalendar';
import { ReceiptModal } from '../ReceiptModal';
import { copyTextSafe, shareTextNative } from '../../utils/androidBridge';
import { loadToolDraft, saveToolDraft, clearToolDraft } from '../../utils/toolDraftStorage';

interface GoldSilverDraft {
  metal: MetalType;
  mode: CalculationMode;
  isEasyMode: boolean;
  ratePerTola: string;
  selectedPurity: string;
  rateBasePurity: string;
  weight: string;
  unit: WeightUnit;
  compoundTola: string;
  compoundAana: string;
  compoundLaal: string;
  makingChargeType: 'flat' | 'per_tola' | 'per_gram' | 'percent';
  makingChargeValue: string;
  otherCharges: string;
  discount: string;
  sellingDeductionPercent: string;
  hasCustomRate: boolean;
}

interface GoldSilverCalculatorProps {
  language: Language;
  currency: Currency;
  initialMetal?: MetalType;
  onOpenNotebook?: () => void;
  showToast: (msg: string) => void;
}

export const GoldSilverCalculator: React.FC<GoldSilverCalculatorProps> = ({
  language,
  currency: _currency,
  initialMetal = 'gold',
  showToast,
  onOpenNotebook,
}) => {
  // Market rates subscription
  const [marketRates, setMarketRates] = useState<MarketRates>(
    goldSilverRateManager.getRates()
  );

  useEffect(() => {
    const unsub = goldSilverRateManager.subscribe((rates) => {
      setMarketRates(rates);
    });
    return unsub;
  }, []);

  const initialDraftRef = useRef<Partial<GoldSilverDraft> | null>(null);
  if (initialDraftRef.current === null) {
    initialDraftRef.current = loadToolDraft<GoldSilverDraft>('gold-silver') || {};
  }
  const initialDraft = initialDraftRef.current;

  // UI State (preserve draft across interruptions; respect initialMetal when explicitly chosen differently)
  const [metal, setMetal] = useState<MetalType>(initialDraft.metal || initialMetal);
  const [mode, setMode] = useState<CalculationMode>(initialDraft.mode || 'buy');
  const [isEasyMode, setIsEasyMode] = useState<boolean>(initialDraft.isEasyMode ?? true);

  const hasCustomRateRef = useRef<boolean>(Boolean(initialDraft.hasCustomRate));
  const prevMetalRef = useRef<MetalType>(metal);

  // Inputs
  const [ratePerTola, setRatePerTola] = useState<string>(
    initialDraft.ratePerTola ??
      String(metal === 'gold' ? marketRates.gold_rate_per_tola : marketRates.silver_rate_per_tola)
  );
  const [selectedPurity, setSelectedPurity] = useState<string>(
    initialDraft.selectedPurity ?? (metal === 'gold' ? '24K' : '999')
  );
  const [rateBasePurity, setRateBasePurity] = useState<string>(
    initialDraft.rateBasePurity ?? (metal === 'gold' ? '24K' : '999')
  );

  const [weight, setWeight] = useState<string>(initialDraft.weight ?? '1');
  const [unit, setUnit] = useState<WeightUnit>(initialDraft.unit ?? 'tola');

  // Compound weight inputs (Tola + Aana + Laal)
  const [compoundTola, setCompoundTola] = useState<string>(initialDraft.compoundTola ?? '1');
  const [compoundAana, setCompoundAana] = useState<string>(initialDraft.compoundAana ?? '0');
  const [compoundLaal, setCompoundLaal] = useState<string>(initialDraft.compoundLaal ?? '0');

  // Making charges & Extras
  const [makingChargeType, setMakingChargeType] = useState<
    'flat' | 'per_tola' | 'per_gram' | 'percent'
  >(initialDraft.makingChargeType ?? 'flat');
  const [makingChargeValue, setMakingChargeValue] = useState<string>(initialDraft.makingChargeValue ?? '0');
  const [otherCharges, setOtherCharges] = useState<string>(initialDraft.otherCharges ?? '0');
  const [discount, setDiscount] = useState<string>(initialDraft.discount ?? '0');
  const [sellingDeductionPercent, setSellingDeductionPercent] = useState<string>(
    initialDraft.sellingDeductionPercent ?? '0'
  );

  // Calculation output
  const [result, setResult] = useState<CalculationResult | null>(null);
  const [copied, setCopied] = useState<boolean>(false);
  const [showReceiptModal, setShowReceiptModal] = useState<boolean>(false);

  // Sync default market rate ONLY when user explicitly switches metal — never clobber custom inputs on background marketRates updates
  useEffect(() => {
    const metalChanged = prevMetalRef.current !== metal;
    if (metalChanged) {
      prevMetalRef.current = metal;
      hasCustomRateRef.current = false;
      if (metal === 'gold') {
        setRatePerTola(String(marketRates.gold_rate_per_tola));
        setSelectedPurity('24K');
        setRateBasePurity('24K');
      } else {
        setRatePerTola(String(marketRates.silver_rate_per_tola));
        setSelectedPurity('999');
        setRateBasePurity('999');
      }
      return;
    }
    if (!hasCustomRateRef.current) {
      setRatePerTola(
        String(metal === 'gold' ? marketRates.gold_rate_per_tola : marketRates.silver_rate_per_tola)
      );
    }
  }, [metal, marketRates]);

  // Persist active draft cleanly
  useEffect(() => {
    saveToolDraft<GoldSilverDraft>('gold-silver', {
      metal,
      mode,
      isEasyMode,
      ratePerTola,
      selectedPurity,
      rateBasePurity,
      weight,
      unit,
      compoundTola,
      compoundAana,
      compoundLaal,
      makingChargeType,
      makingChargeValue,
      otherCharges,
      discount,
      sellingDeductionPercent,
      hasCustomRate: hasCustomRateRef.current,
    });
  }, [
    metal,
    mode,
    isEasyMode,
    ratePerTola,
    selectedPurity,
    rateBasePurity,
    weight,
    unit,
    compoundTola,
    compoundAana,
    compoundLaal,
    makingChargeType,
    makingChargeValue,
    otherCharges,
    discount,
    sellingDeductionPercent,
  ]);

  // Live weight preview conversion
  const weightBreakdown = useMemo(() => {
    const numWeight = parseFloat(weight) || 0;
    const compound = {
      tola: parseFloat(compoundTola) || 0,
      aana: parseFloat(compoundAana) || 0,
      laal: parseFloat(compoundLaal) || 0,
    };
    return convertToGrams(numWeight, unit, compound);
  }, [weight, unit, compoundTola, compoundAana, compoundLaal]);

  // Execute calculation
  const handleCalculate = () => {
    playTapSound();
    try {
      const numRate = parseFloat(ratePerTola) || 0;
      const numWeight = parseFloat(weight) || 0;
      const compound = {
        tola: parseFloat(compoundTola) || 0,
        aana: parseFloat(compoundAana) || 0,
        laal: parseFloat(compoundLaal) || 0,
      };

      const res = calculateGoldSilver({
        metal,
        mode,
        ratePerTola: numRate,
        rateBasePurity,
        selectedPurity,
        weight: numWeight,
        unit,
        compoundWeight: compound,
        makingChargeType,
        makingChargeValue: parseFloat(makingChargeValue) || 0,
        otherCharges: parseFloat(otherCharges) || 0,
        discount: parseFloat(discount) || 0,
        sellingDeductionPercent: parseFloat(sellingDeductionPercent) || 0,
      });

      setResult(res);
      playSuccessSound();
    } catch (err: any) {
      showToast(err.message || 'त्रुटि: कृपया सही वजन र भाव हाल्नुहोस्');
    }
  };

  // Run calculation immediately on initial load
  useEffect(() => {
    handleCalculate();
  }, [metal, mode, isEasyMode]);

  // Reset form (explicit user action clears draft)
  const handleReset = () => {
    playTapSound();
    hasCustomRateRef.current = false;
    clearToolDraft('gold-silver');
    setWeight('1');
    setCompoundTola('1');
    setCompoundAana('0');
    setCompoundLaal('0');
    setMakingChargeValue('0');
    setOtherCharges('0');
    setDiscount('0');
    setSellingDeductionPercent('0');
    if (metal === 'gold') {
      setRatePerTola(String(marketRates.gold_rate_per_tola));
      setSelectedPurity('24K');
      setRateBasePurity('24K');
    } else {
      setRatePerTola(String(marketRates.silver_rate_per_tola));
      setSelectedPurity('999');
      setRateBasePurity('999');
    }
    showToast(
      language === 'ne' ? 'हिसाब रिसेट गरियो' : 'हिसाब रीसेट किया गया'
    );
  };

  // Save to History
  const handleSaveHistory = () => {
    if (!result) return;
    playTapSound();
    const summary = `${metal === 'gold' ? 'सोना (Gold)' : 'चाँदी (Silver)'} ${result.weightTola} तोला = ${formatNPR(result.finalTotal, language !== 'en')}`;
    saveCalculationToHistory({
      toolId: 'gold-silver',
      toolName: language === 'ne' ? 'सुन–चाँदी हिसाब' : 'सोना–चाँदी हिसाब',
      date: new Date().toISOString().split('T')[0],
      bsDate: formatDateToBS(new Date(), 'ne', true),
      title: `${metal === 'gold' ? 'सोना' : 'चाँदी'} (${result.purityKarat}): ${result.weightTola} तोला`,
      summary,
      amount: result.finalTotal,
      currency: 'NPR',
      details: {
        metal,
        mode,
        weightGrams: result.weightGrams,
        weightTola: result.weightTola,
        purity: result.purityKarat,
        ratePerTola: result.ratePerTola,
        rawMetalPrice: result.rawMetalPrice,
        makingCharge: result.makingCharge,
        finalTotal: result.finalTotal,
      },
    });
    playSuccessSound();
    showToast(
      language === 'ne'
        ? 'इतिहास (History) मा सेभ भयो!'
        : 'हिस्ट्री में सुरक्षित किया गया!'
    );
  };

  // Save to Notebook
  const handleSaveToNotebook = () => {
    if (!result) return;
    playTapSound();
    const title = `${metal === 'gold' ? 'सुन' : 'चाँदी'} रसिद: ${result.weightTola} तोला (${mode === 'buy' ? 'खरिद' : 'बिक्री'})`;
    const content = `धातु: ${metal === 'gold' ? 'सोना / सुन' : 'चाँदी'}\nशुद्धता: ${result.purityKarat} (${result.purityPercent}%)\nकुल वजन: ${result.weightTola} तोला (${result.weightGrams} ग्राम)\nदर प्रति तोला: रु. ${result.ratePerTola.toLocaleString('en-IN')}\nधातुको मूल्य: रु. ${result.rawMetalPrice.toLocaleString('en-IN')}\nज्याला/मजदूरी: रु. ${result.makingCharge.toLocaleString('en-IN')}\nछूट: रु. ${result.discount.toLocaleString('en-IN')}\nअन्तिम कुल रकम: ${formatNPR(result.finalTotal, true)}\nमिति: वि.सं. ${formatDateToBS(new Date(), 'ne')}`;

    saveNote({
      title,
      content,
      category: 'Shop',
    });
    playSuccessSound();
    showToast(
      language === 'ne' ? 'नोटबुकमा सुरक्षित गरियो!' : 'नोटबुक में सेव हो गया!'
    );
    if (onOpenNotebook) {
      setTimeout(onOpenNotebook, 600);
    }
  };

  // Generate WhatsApp Share Message
  const getWhatsAppReceipt = (): string => {
    if (!result) return '';
    const metalLabel = metal === 'gold' ? '🟡 सुन (Gold)' : '⚪ चाँदी (Silver)';
    const modeLabel = mode === 'buy' ? 'खरीद (Purchase)' : 'बिक्री (Sell)';
    const baseText = `💎 *नेपाल सुन–चाँदी हिसाब रसिद (GHAULE CALC)*\n` +
      `--------------------------------\n` +
      `कारोबार: ${modeLabel}\n` +
      `धातु: ${metalLabel}\n` +
      `शुद्धता: ${result.purityKarat} (${result.purityPercent}%)\n` +
      `कुल वजन: ${result.weightTola} तोला (${result.weightGrams} ग्राम)\n` +
      `विभाजन: ${result.weightDecomposed.tolas} तोला ${result.weightDecomposed.aanas} आना ${result.weightDecomposed.laals} लाल\n` +
      `दर प्रति तोला: रु. ${result.ratePerTola.toLocaleString('en-IN')}\n` +
      `धातु मूल्य: रु. ${result.rawMetalPrice.toLocaleString('en-IN')}\n` +
      (mode === 'buy'
        ? `ज्याला (Making): रु. ${result.makingCharge.toLocaleString('en-IN')}\n` +
          `अतिरिक्त शुल्क: रु. ${result.otherCharges.toLocaleString('en-IN')}\n` +
          `छूट (Discount): रु. ${result.discount.toLocaleString('en-IN')}\n`
        : `कटौती (Deduction): रु. ${result.deduction.toLocaleString('en-IN')}\n`) +
      `--------------------------------\n` +
      `*अन्तिम कुल रकम: ${formatNPR(result.finalTotal, false)}*\n` +
      `(${formatNPR(result.finalTotal, true)})\n` +
      `मिति: वि.सं. ${formatDateToBS(new Date(), 'ne')} (${new Date().toLocaleDateString('en-GB')} AD)\n` +
      `विश्वसनीय हिसाब: Ghaule Calculator App`;
    return appendUserIdentityToShareText(baseText, language);
  };

  const handleShareWhatsApp = () => {
    playTapSound();
    const body = getWhatsAppReceipt();
    void shareTextNative('GAULE GOLD & SILVER', body).then(async (shared) => {
      if (!shared) {
        const ok = await copyTextSafe(body);
        if (ok) {
          setCopied(true);
          showToast(language === 'ne' ? 'रसिद कपी गरियो!' : 'रसीद कॉपी हो गई!');
          setTimeout(() => setCopied(false), 2000);
        }
      }
    });
  };

  const handleCopyText = async () => {
    playTapSound();
    const ok = await copyTextSafe(getWhatsAppReceipt());
    if (ok) {
      setCopied(true);
      showToast(
        language === 'ne' ? 'रसिद कपी गरियो!' : 'रसीद कॉपी हो गई!'
      );
      setTimeout(() => setCopied(false), 2000);
    } else {
      showToast('Copy unavailable');
    }
  };

  const isGold = metal === 'gold';

  return (
    <div className="space-y-4 pb-24 select-none font-sans">
      {/* ---------------- 2 CHOICES: GOLD OR SILVER ---------------- */}
      <div className="grid grid-cols-2 gap-3">
        {/* Gold Choice Card */}
        <button
          onClick={() => {
            playTapSound();
            setMetal('gold');
          }}
          className={`p-3.5 rounded-2xl cursor-pointer flex items-center gap-3 text-left relative min-h-[68px] ${
            isGold
              ? 'neu-card ring-2 ring-amber-500/70 text-[#18243A] dark:text-[#EFF4FB]'
              : 'neu-pressable text-[#68758A] dark:text-[#94A3B8]'
          }`}
        >
          <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
            isGold
              ? 'bg-amber-500 text-slate-950 shadow-sm'
              : 'neu-inset-sm text-amber-600 dark:text-amber-400'
          }`}>
            <Coins className="w-4.5 h-4.5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-bold tracking-tight truncate">
              {language === 'ne'
                ? 'सुनको हिसाब'
                : language === 'hi'
                ? 'सोने का हिसाब'
                : 'Gold'}
            </div>
            <div className="text-[11px] text-[#68758A] dark:text-[#94A3B8] truncate">
              {language === 'ne' ? '२४K, २२K, १८K' : '24K, 22K, 18K'}
            </div>
          </div>
          {isGold && (
            <div className="w-5 h-5 rounded-full bg-amber-500 text-slate-950 flex items-center justify-center shrink-0">
              <Check className="w-3 h-3 stroke-[3]" />
            </div>
          )}
        </button>

        {/* Silver Choice Card */}
        <button
          onClick={() => {
            playTapSound();
            setMetal('silver');
          }}
          className={`p-3.5 rounded-2xl cursor-pointer flex items-center gap-3 text-left relative min-h-[68px] ${
            !isGold
              ? 'neu-card ring-2 ring-[#2455C5]/70 dark:ring-[#7BA5FF]/70 text-[#18243A] dark:text-[#EFF4FB]'
              : 'neu-pressable text-[#68758A] dark:text-[#94A3B8]'
          }`}
        >
          <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
            !isGold
              ? 'neu-btn-blue'
              : 'neu-inset-sm text-[#68758A] dark:text-[#94A3B8]'
          }`}>
            <Scale className="w-4.5 h-4.5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-bold tracking-tight truncate">
              {language === 'ne'
                ? 'चाँदीको हिसाब'
                : language === 'hi'
                ? 'चाँदी का हिसाब'
                : 'Silver'}
            </div>
            <div className="text-[11px] text-[#68758A] dark:text-[#94A3B8] truncate">
              {language === 'ne' ? '९९९, ९२५ स्टर्लिङ' : 'Fine 999, 925'}
            </div>
          </div>
          {!isGold && (
            <div className="w-5 h-5 rounded-full bg-[#2455C5] text-white flex items-center justify-center shrink-0">
              <Check className="w-3 h-3 stroke-[3]" />
            </div>
          )}
        </button>
      </div>

      {/* ---------------- MODE TOGGLE: BUY (खरिद) vs SELL (बिक्री) & EASY vs DETAILED ---------------- */}
      <div className="flex items-center justify-between gap-2 neu-card p-2.5 rounded-2xl">
        {/* Buy / Sell Segmented Tabs */}
        <div className="flex items-center gap-1.5 neu-inset-sm p-1 rounded-xl">
          <button
            onClick={() => {
              playTapSound();
              setMode('buy');
            }}
            className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 ${
              mode === 'buy'
                ? 'neu-btn-blue'
                : 'text-[#68758A] dark:text-[#94A3B8] hover:text-[#18243A] dark:hover:text-[#EFF4FB]'
            }`}
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            <span>
              {language === 'ne'
                ? 'खरिद (BUY)'
                : language === 'hi'
                ? 'खरीद (BUY)'
                : 'BUY'}
            </span>
          </button>

          <button
            onClick={() => {
              playTapSound();
              setMode('sell');
            }}
            className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 ${
              mode === 'sell'
                ? 'bg-rose-600 text-white shadow-sm'
                : 'text-[#68758A] dark:text-[#94A3B8] hover:text-[#18243A] dark:hover:text-[#EFF4FB]'
            }`}
          >
            <ArrowRightLeft className="w-3.5 h-3.5" />
            <span>
              {language === 'ne'
                ? 'बिक्री (SELL)'
                : language === 'hi'
                ? 'बिक्री (SELL)'
                : 'SELL'}
            </span>
          </button>
        </div>

        {/* Easy vs Detailed Toggle */}
        <button
          onClick={() => {
            playTapSound();
            setIsEasyMode(!isEasyMode);
          }}
          className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer flex items-center gap-1.5 ${
            isEasyMode
              ? 'neu-btn-blue'
              : 'neu-btn text-[#18243A] dark:text-[#EFF4FB]'
          }`}
        >
          {isEasyMode ? <Zap className="w-3.5 h-3.5" /> : <SlidersHorizontal className="w-3.5 h-3.5" />}
          <span>
            {isEasyMode ? 'सरल मोड' : 'विस्तृत मोड'}
          </span>
        </button>
      </div>

      {/* ---------------- CALCULATION CARD ---------------- */}
      <div className="neu-card rounded-2xl p-4 space-y-4">
        {/* 1. RATE INPUT */}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] flex items-center gap-1.5">
              <span className={`w-2 h-2 rounded-full ${isGold ? 'bg-amber-500' : 'bg-slate-400'}`} />
              <span>
                {isGold
                  ? language === 'ne' ? 'सुनको भाव (प्रति तोला रु.)' : 'सोने का भाव (प्रति तोला रु.)'
                  : language === 'ne' ? 'चाँदीको भाव (प्रति तोला रु.)' : 'चाँदी का भाव (प्रति तोला रु.)'}
              </span>
            </label>
            <button
              onClick={() => {
                playTapSound();
                hasCustomRateRef.current = false;
                setRatePerTola(
                  String(isGold ? marketRates.gold_rate_per_tola : marketRates.silver_rate_per_tola)
                );
              }}
              className="text-[11px] font-semibold text-[#2455C5] dark:text-[#7BA5FF] hover:underline cursor-pointer"
            >
              {language === 'ne' ? 'बजार दर भर्नुहोस्' : 'बाजार भाव भरें'}
            </button>
          </div>
          <div className="relative">
            <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-semibold text-[#68758A] dark:text-[#94A3B8] text-sm">
              रु.
            </span>
            <input
              type="number"
              inputMode="decimal"
              value={ratePerTola}
              onChange={(e) => {
                hasCustomRateRef.current = true;
                setRatePerTola(e.target.value);
              }}
              placeholder={language === 'ne' ? 'प्रति तोला दर लेख्नुहोस्' : 'प्रति तोला दर लिखें'}
              className="w-full pl-10 pr-4 py-3 rounded-xl neu-inset-sm focus:ring-2 focus:ring-[#2455C5]/35 focus:outline-none text-base font-bold text-[#18243A] dark:text-[#EFF4FB] tabular-nums"
            />
          </div>
        </div>

        {/* 2. PURITY SELECTOR (In Advanced Mode) */}
        {!isEasyMode && (
          <div className="p-3.5 rounded-2xl neu-inset space-y-2.5">
            <label className="block text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB]">
              {language === 'ne' ? 'शुद्धता छान्नुहोस् (Purity / Karat)' : 'शुद्धता चुनें (Purity / Karat)'}
            </label>
            <div className="grid grid-cols-3 gap-2">
              {isGold
                ? GOLD_PURITIES.map((g) => (
                    <button
                      key={g.karat}
                      onClick={() => {
                        playTapSound();
                        setSelectedPurity(g.karat);
                      }}
                      className={`min-h-[46px] p-2 rounded-xl text-xs font-semibold cursor-pointer text-center ${
                        selectedPurity === g.karat
                          ? 'neu-btn-blue'
                          : 'neu-btn text-[#18243A] dark:text-[#EFF4FB]'
                      }`}
                    >
                      <p className="font-bold tabular-nums">{g.karat}</p>
                      <p className={`text-[10px] tabular-nums ${selectedPurity === g.karat ? 'text-[#DBEAFE]' : 'text-[#68758A] dark:text-[#94A3B8]'}`}>{g.percentage}%</p>
                    </button>
                  ))
                : SILVER_PURITIES.map((s) => (
                    <button
                      key={s.code}
                      onClick={() => {
                        playTapSound();
                        setSelectedPurity(s.code);
                      }}
                      className={`min-h-[46px] p-2 rounded-xl text-xs font-semibold cursor-pointer text-center ${
                        selectedPurity === s.code
                          ? 'neu-btn-blue'
                          : 'neu-btn text-[#18243A] dark:text-[#EFF4FB]'
                      }`}
                    >
                      <p className="font-bold tabular-nums">{s.code}</p>
                      <p className={`text-[10px] tabular-nums ${selectedPurity === s.code ? 'text-[#DBEAFE]' : 'text-[#68758A] dark:text-[#94A3B8]'}`}>{s.percentage}%</p>
                    </button>
                  ))}
            </div>

            <div className="flex items-center justify-between text-[11px] text-[#68758A] dark:text-[#94A3B8] pt-0.5">
              <span>
                {language === 'ne'
                  ? 'दर्ज भाव २४ क्यारेटको हो भने शुद्धता अनुसार स्वतः हिसाब हुनेछ।'
                  : 'दर्ज भाव २४K का है तो शुद्धता अनुपात से गणना होगी।'}
              </span>
            </div>
          </div>
        )}

        {/* 3. WEIGHT & UNIT INPUT */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] flex items-center gap-1.5">
              <Scale className="w-3.5 h-3.5 text-[#2455C5] dark:text-[#7BA5FF]" />
              <span>
                {language === 'ne' ? 'तौल (वजन) हाल्नुहोस्' : 'वजन (Weight) डालें'}
              </span>
            </label>
          </div>

          {/* Unit Selector Tabs */}
          <div className="flex items-center gap-2 overflow-x-auto pb-1.5 pt-0.5 scrollbar-none">
            {(['tola', 'gram', 'aana', 'laal', 'compound', 'kilogram'] as WeightUnit[])
              .filter((u) => (isGold ? u !== 'kilogram' : true))
              .map((u) => (
                <button
                  key={u}
                  onClick={() => {
                    playTapSound();
                    setUnit(u);
                  }}
                  className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap cursor-pointer ${
                    unit === u
                      ? 'neu-btn-blue'
                      : 'neu-btn text-[#68758A] dark:text-[#94A3B8]'
                  }`}
                >
                  {u === 'tola' && (language === 'ne' ? 'तोला (Tola)' : 'तोला')}
                  {u === 'gram' && (language === 'ne' ? 'ग्राम (Gram)' : 'ग्राम')}
                  {u === 'aana' && (language === 'ne' ? 'आना (Aana)' : 'आना')}
                  {u === 'laal' && (language === 'ne' ? 'लाल (Laal)' : 'लाल')}
                  {u === 'compound' && 'तोला+आना+लाल'}
                  {u === 'kilogram' && (language === 'ne' ? 'किलो (Kg)' : 'किलोग्राम')}
                </button>
              ))}
          </div>

          {/* Single Unit Input */}
          {unit !== 'compound' ? (
            <div className="relative">
              <input
                type="number"
                inputMode="decimal"
                step="any"
                value={weight}
                onChange={(e) => setWeight(e.target.value)}
                placeholder="1"
                className="w-full px-4 py-3 pr-20 rounded-xl neu-inset-sm focus:ring-2 focus:ring-[#2455C5]/35 focus:outline-none text-lg font-bold text-[#18243A] dark:text-[#EFF4FB] tabular-nums"
              />
              <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-semibold text-[#68758A] dark:text-[#94A3B8] uppercase">
                {unit}
              </span>
            </div>
          ) : (
            /* Compound Tola + Aana + Laal Input */
            <div className="grid grid-cols-3 gap-2 p-2.5 rounded-2xl neu-inset">
              <div>
                <label className="block text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8] mb-1">
                  तोला (Tola)
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  value={compoundTola}
                  onChange={(e) => setCompoundTola(e.target.value)}
                  className="w-full p-2.5 text-center font-bold rounded-xl neu-inset-sm text-[#18243A] dark:text-[#EFF4FB] tabular-nums outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8] mb-1">
                  आना (Aana)
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  max="15"
                  value={compoundAana}
                  onChange={(e) => setCompoundAana(e.target.value)}
                  className="w-full p-2.5 text-center font-bold rounded-xl neu-inset-sm text-[#18243A] dark:text-[#EFF4FB] tabular-nums outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8] mb-1">
                  लाल (Laal)
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  value={compoundLaal}
                  onChange={(e) => setCompoundLaal(e.target.value)}
                  className="w-full p-2.5 text-center font-bold rounded-xl neu-inset-sm text-[#18243A] dark:text-[#EFF4FB] tabular-nums outline-none"
                />
              </div>
            </div>
          )}

          {/* Real-time Weight Mirror (Village Taraju Helper) */}
          <div className="p-3 rounded-xl neu-inset flex items-center justify-between text-xs">
            <div>
              <span className="text-[10px] text-[#68758A] dark:text-[#94A3B8] block">कुल ग्राम</span>
              <span className="font-bold tabular-nums text-[#18243A] dark:text-[#EFF4FB]">
                {weightBreakdown.totalGrams} g
              </span>
            </div>
            <div>
              <span className="text-[10px] text-[#68758A] dark:text-[#94A3B8] block">कुल तोला</span>
              <span className="font-bold tabular-nums text-[#18243A] dark:text-[#EFF4FB]">
                {weightBreakdown.totalTola} तोला
              </span>
            </div>
            <div className="text-right">
              <span className="text-[10px] text-[#68758A] dark:text-[#94A3B8] block">विभाजित</span>
              <span className="font-bold tabular-nums text-[#2455C5] dark:text-[#7BA5FF]">
                {weightBreakdown.tolas}T {weightBreakdown.aanas}A {weightBreakdown.laals}L
              </span>
            </div>
          </div>
        </div>

        {/* 4. MAKING CHARGES, OTHER CHARGES & DISCOUNT (Advanced Mode) */}
        {!isEasyMode && (
          <div className="space-y-3 pt-2 border-t border-[var(--neu-border-subtle)]">
            {mode === 'buy' ? (
              <>
                {/* Making Charge (मजदूरी / ज्याला) */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB]">
                      {language === 'ne' ? 'मजदूरी / ज्याला (Making Charge)' : 'मजदूरी (Making Charge)'}
                    </label>
                    <div className="flex items-center gap-1.5">
                      {(['flat', 'per_tola', 'percent'] as const).map((t) => (
                        <button
                          key={t}
                          onClick={() => {
                            playTapSound();
                            setMakingChargeType(t);
                          }}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                            makingChargeType === t
                              ? 'neu-btn-blue'
                              : 'neu-btn text-[#68758A] dark:text-[#94A3B8]'
                          }`}
                        >
                          {t === 'flat' && 'रु.'}
                          {t === 'per_tola' && '/तोला'}
                          {t === 'percent' && '%'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <input
                    type="number"
                    inputMode="decimal"
                    value={makingChargeValue}
                    onChange={(e) => setMakingChargeValue(e.target.value)}
                    placeholder="0"
                    className="w-full px-3.5 py-2.5 rounded-xl neu-inset-sm outline-none font-bold text-[#18243A] dark:text-[#EFF4FB] tabular-nums"
                  />
                </div>

                {/* Other Charges (जर्ती, ढुङ्गा, अतिरिक्त) */}
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8] mb-1">
                      {language === 'ne' ? 'जर्ती / अन्य शुल्क (रु.)' : 'जर्ती / अन्य शुल्क'}
                    </label>
                    <input
                      type="number"
                      inputMode="decimal"
                      value={otherCharges}
                      onChange={(e) => setOtherCharges(e.target.value)}
                      placeholder="0"
                      className="w-full px-3 py-2.5 rounded-xl neu-inset-sm outline-none font-bold text-[#18243A] dark:text-[#EFF4FB] tabular-nums"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8] mb-1">
                      {language === 'ne' ? 'छूट (Discount रु.)' : 'छूट (Discount)'}
                    </label>
                    <input
                      type="number"
                      inputMode="decimal"
                      value={discount}
                      onChange={(e) => setDiscount(e.target.value)}
                      placeholder="0"
                      className="w-full px-3 py-2.5 rounded-xl neu-inset-sm outline-none font-bold text-[#18243A] dark:text-[#EFF4FB] tabular-nums"
                    />
                  </div>
                </div>
              </>
            ) : (
              /* SELL MODE: Deductions */
              <div>
                <label className="block text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] mb-1.5">
                  {language === 'ne'
                    ? 'गाल्ने नोक्सानी / जर्ती कटौती (%)'
                    : 'गालने पर कटौती / बट्टा (%)'}
                </label>
                <div className="relative">
                  <input
                    type="number"
                    inputMode="decimal"
                    value={sellingDeductionPercent}
                    onChange={(e) => setSellingDeductionPercent(e.target.value)}
                    placeholder="0"
                    className="w-full px-3.5 py-2.5 pr-9 rounded-xl neu-inset-sm outline-none font-bold text-[#18243A] dark:text-[#EFF4FB] tabular-nums"
                  />
                  <span className="absolute right-3.5 top-1/2 -translate-y-1/2 font-semibold text-[#68758A] dark:text-[#94A3B8]">
                    %
                  </span>
                </div>
                <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] mt-1">
                  {language === 'ne'
                    ? 'बिक्री गर्दा ज्याला जोडिँदैन, शुद्ध धातुको मूल्यमा कटौती घटाइन्छ।'
                    : 'बिक्री में मजदूरी नहीं जुड़ती, केवल लागू कटौती घटाई जाती है।'}
                </p>
              </div>
            )}
          </div>
        )}

        {/* 5. CALCULATE & RESET BUTTONS */}
        <div className="flex items-center gap-2.5 pt-1">
          <button
            onClick={handleCalculate}
            className="flex-1 min-h-[48px] py-3 px-4 rounded-xl font-bold text-sm tracking-wide neu-btn-blue cursor-pointer flex items-center justify-center gap-2"
          >
            <Scale className="w-4 h-4" />
            <span>
              {language === 'ne'
                ? 'हिसाब गर्नुहोस् (Calculate)'
                : language === 'hi'
                ? 'हिसाब करें (Calculate)'
                : 'Calculate Price'}
            </span>
          </button>

          <button
            onClick={handleReset}
            className="min-h-[48px] min-w-[48px] p-3.5 rounded-xl neu-btn text-[#68758A] dark:text-[#94A3B8] cursor-pointer flex items-center justify-center"
            title="Reset"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* ---------------- RESULT DISPLAY CARD ---------------- */}
      {result && (
        <div className="neu-blue-panel rounded-2xl p-4 sm:p-5 text-white space-y-4">
          <div className="flex items-start justify-between border-b border-white/15 pb-3 gap-2">
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#DBEAFE]">
                {mode === 'buy' ? 'खरीद हिसाब (BUY TOTAL)' : 'बिक्री हिसाब (SELL PAYOUT)'}
              </span>
              <p className="text-xs text-[#DBEAFE] mt-0.5 tabular-nums">
                {isGold ? 'सुन' : 'चाँदी'} ({result.purityKarat}) · {result.weightTola} तोला ({result.weightGrams}g)
              </p>
            </div>

            <div className="text-right shrink-0">
              <span className="text-[11px] text-[#DBEAFE] block tabular-nums">
                रु. {result.effectiveRatePerGram.toFixed(1)} / ग्राम
              </span>
            </div>
          </div>

          {/* Grand Total Highlight */}
          <div className="text-center py-3 px-4 bg-white/12 rounded-2xl border border-white/15">
            <span className="text-[11px] font-medium text-[#DBEAFE] block uppercase tracking-wider">
              {mode === 'buy'
                ? language === 'ne' ? 'ग्राहकले तिर्नुपर्ने कुल रकम' : 'ग्राहक द्वारा देय कुल रकम'
                : language === 'ne' ? 'ग्राहकले पाउने कुल रकम' : 'ग्राहक को मिलने वाली रकम'}
            </span>
            <div className="text-3xl font-extrabold text-[#FDE68A] tabular-nums tracking-tight mt-1">
              {formatNPR(result.finalTotal, language !== 'en')}
            </div>
            <p className="text-xs text-[#DBEAFE] tabular-nums mt-0.5">
              ({formatNPR(result.finalTotal, true)})
            </p>
          </div>

          {/* Detailed Financial Table */}
          <div className="rounded-2xl bg-white/10 border border-white/15 divide-y divide-white/10 text-xs">
            <div className="px-3.5 py-2.5 flex items-center justify-between text-[#DBEAFE]">
              <span>{language === 'ne' ? 'धातुको मूल्य (Metal Value)' : 'धातु का मूल्य'}</span>
              <span className="tabular-nums font-semibold text-white">
                रु. {result.rawMetalPrice.toLocaleString('en-IN')}
              </span>
            </div>

            {mode === 'buy' ? (
              <>
                <div className="px-3.5 py-2.5 flex items-center justify-between text-[#DBEAFE]">
                  <span>{language === 'ne' ? 'ज्याला / मजदूरी (Making)' : 'मजदूरी (Making)'}</span>
                  <span className="tabular-nums font-semibold text-[#FDE68A]">
                    + रु. {result.makingCharge.toLocaleString('en-IN')}
                  </span>
                </div>

                {result.otherCharges > 0 && (
                  <div className="px-3.5 py-2.5 flex items-center justify-between text-[#DBEAFE]">
                    <span>{language === 'ne' ? 'जर्ती / अतिरिक्त शुल्क' : 'अतिरिक्त शुल्क'}</span>
                    <span className="tabular-nums font-semibold text-amber-200">
                      + रु. {result.otherCharges.toLocaleString('en-IN')}
                    </span>
                  </div>
                )}

                {result.discount > 0 && (
                  <div className="px-3.5 py-2.5 flex items-center justify-between text-[#DBEAFE]">
                    <span>{language === 'ne' ? 'छूट (Discount)' : 'छूट'}</span>
                    <span className="tabular-nums font-semibold text-emerald-300">
                      - रु. {result.discount.toLocaleString('en-IN')}
                    </span>
                  </div>
                )}
              </>
            ) : (
              result.deduction > 0 && (
                <div className="px-3.5 py-2.5 flex items-center justify-between text-[#DBEAFE]">
                  <span>{language === 'ne' ? 'कटौती / जर्ती (Deduction)' : 'कटौती / बट्टा'}</span>
                  <span className="tabular-nums font-semibold text-rose-300">
                    - रु. {result.deduction.toLocaleString('en-IN')}
                  </span>
                </div>
              )
            )}

            <div className="px-3.5 py-2.5 flex items-center justify-between text-[#DBEAFE] text-[11px]">
              <span>शुद्ध धातु (Pure Content)</span>
              <span className="tabular-nums text-white font-medium">
                {result.pureMetalGrams} g ({result.pureMetalTola} तोला)
              </span>
            </div>
          </div>

          {/* Action Buttons: WhatsApp, Receipt, Save, Copy */}
          <div className="grid grid-cols-4 gap-2 pt-1">
            <button
              onClick={handleShareWhatsApp}
              className="min-h-[44px] py-2.5 px-1 rounded-xl bg-white text-[#1B42A3] hover:bg-[#EAF0F8] font-semibold text-xs flex flex-col items-center justify-center gap-1 cursor-pointer active:scale-95 transition shadow-sm"
            >
              <Share2 className="w-4 h-4" />
              <span className="text-[11px]">{language === 'en' ? 'Share' : language === 'hi' ? 'शेयर' : 'साझा'}</span>
            </button>

            <button
              onClick={() => {
                playTapSound();
                setShowReceiptModal(true);
              }}
              className="min-h-[44px] py-2.5 px-1 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold text-xs flex flex-col items-center justify-center gap-1 cursor-pointer active:scale-95 transition shadow-sm"
            >
              <Receipt className="w-4 h-4" />
              <span className="text-[11px]">रसिद</span>
            </button>

            <button
              onClick={handleSaveHistory}
              className="min-h-[44px] py-2.5 px-1 rounded-xl bg-white/15 hover:bg-white/25 border border-white/20 text-white font-semibold text-xs flex flex-col items-center justify-center gap-1 cursor-pointer active:scale-95 transition"
            >
              <Save className="w-4 h-4" />
              <span className="text-[11px]">सेभ</span>
            </button>

            <button
              onClick={handleCopyText}
              className="min-h-[44px] py-2.5 px-1 rounded-xl bg-white/15 hover:bg-white/25 border border-white/20 text-white font-semibold text-xs flex flex-col items-center justify-center gap-1 cursor-pointer active:scale-95 transition"
            >
              {copied ? <Check className="w-4 h-4 text-emerald-300" /> : <Copy className="w-4 h-4" />}
              <span className="text-[11px]">{copied ? 'Copied' : 'कपी'}</span>
            </button>
          </div>

          {/* Quick Notebook Link */}
          <button
            onClick={handleSaveToNotebook}
            className="w-full min-h-[42px] py-2.5 px-3 rounded-xl bg-white/12 hover:bg-white/20 border border-white/15 text-[#DBEAFE] text-xs font-semibold flex items-center justify-center gap-1.5 transition active:scale-[0.99] cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5 text-[#FDE68A]" />
            <span>नोटबुकमा रसिद राख्नुहोस् (Save Note)</span>
          </button>
        </div>
      )}

      {/* ---------------- UNIVERSAL RECEIPT & BILL MODAL ---------------- */}
      {showReceiptModal && result && (
        <ReceiptModal
          isOpen={showReceiptModal}
          onClose={() => setShowReceiptModal(false)}
          moduleType="gold_silver"
          title={
            metal === 'gold'
              ? language === 'en'
                ? `Gold Bill (${result.purityKarat})`
                : language === 'ne'
                ? `सुन हिसाब बिल (${result.purityKarat})`
                : `सोना हिसाब बिल (${result.purityKarat})`
              : language === 'en'
              ? `Silver Bill (${result.purityKarat})`
              : `चाँदी हिसाब बिल (${result.purityKarat})`
          }
          totalAmountText={formatNPR(result.finalTotal, false)}
          initialDiscount={result.discount}
          initialPaidAmount={result.finalTotal}
          items={[
            {
              label: `${metal === 'gold' ? 'सुन धातु' : 'चाँदी धातु'} (${result.purityKarat}) - ${mode === 'buy' ? 'खरिद' : 'बिक्री'}`,
              value: `रु ${result.rawMetalPrice.toLocaleString('en-IN')}`,
              quantity: result.weightTola,
              unit: 'तोला',
              rate: result.ratePerTola,
              subtotal: result.rawMetalPrice,
              details: `तौल: ${result.weightDecomposed.tolas} तोला ${result.weightDecomposed.aanas} आना ${result.weightDecomposed.laals} लाल (${result.weightGrams}g) @ रु ${result.ratePerTola.toLocaleString('en-IN')}/तोला`,
            },
            ...(mode === 'buy' && result.makingCharge > 0
              ? [
                  {
                    label: 'गहना ज्याला (Making Charge)',
                    value: `रु ${result.makingCharge.toLocaleString('en-IN')}`,
                    quantity: 1,
                    unit: 'गहना',
                    rate: result.makingCharge,
                    subtotal: result.makingCharge,
                  },
                ]
              : []),
            ...(mode === 'buy' && result.otherCharges > 0
              ? [
                  {
                    label: 'जर्ती तथा अन्य शुल्क (Jarti & Charges)',
                    value: `रु ${result.otherCharges.toLocaleString('en-IN')}`,
                    quantity: 1,
                    unit: 'शुल्क',
                    rate: result.otherCharges,
                    subtotal: result.otherCharges,
                  },
                ]
              : []),
            ...(mode === 'sell' && result.deduction > 0
              ? [
                  {
                    label: 'कटौती रकम (Deductions)',
                    value: `- रु ${result.deduction.toLocaleString('en-IN')}`,
                    quantity: 1,
                    unit: 'कटौती',
                    rate: -result.deduction,
                    subtotal: -result.deduction,
                  },
                ]
              : []),
          ]}
          note={
            language === 'en'
              ? 'Verified Gold & Silver Calculation Receipt'
              : language === 'ne'
              ? 'प्रमाणित सुन–चाँदी हिसाब रसिद'
              : 'प्रमाणित सोना–चाँदी हिसाब रसीद'
          }
          language={language}
        />
      )}

    </div>
  );
};
