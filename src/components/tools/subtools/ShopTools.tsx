import React, { useEffect, useRef, useState } from 'react';
import {
  Save,
  Receipt as ReceiptIcon,
  Plus,
  Trash2,
  Share2,
  Delete,
  History,
} from 'lucide-react';
import { Language, Currency, CalculatorMeta } from '../../../types';
import { translations } from '../../../data/translations';
import { getToolName, getToolDesc } from '../../../data/calculatorList';
import { formatCurrency } from '../../../utils/nepaliCalendar';
import { playSuccessSound, playTapSound } from '../../../utils/audio';
import { saveCalculationToHistory } from '../../../utils/storage';
import { ReceiptModal } from '../../ReceiptModal';
import { copyTextSafe, shareTextNative } from '../../../utils/androidBridge';
import { appendUserIdentityToShareText } from '../../../utils/userIdentityHelper';
import { loadToolDraft, saveToolDraft } from '../../../utils/toolDraftStorage';

interface ShopToolsDraft {
  calcDisplay: string;
  calcPrev: number | null;
  calcOp: string | null;
  calcJustEvaluated: boolean;
  calcHistory: { expr: string; res: string }[];
  pctMode: 1 | 2 | 3;
  pctX: number;
  pctY: number;
  customerName: string;
  billItems: BillItem[];
  newItemName: string;
  newItemQty: string;
  newItemRate: string;
  billDiscount: number;
  costPrice: number;
  sellingPrice: number;
  originalPrice: number;
  discountPercent: number;
  unitCategory: 'length' | 'weight' | 'area' | 'volume';
  unitInputValue: number;
  fromUnit: string;
  toUnit: string;
  khataCustomer: string;
  khataAmount: string;
  khataType: 'udharo' | 'jama';
  khataList: KhataEntry[];
}

interface ShopToolsProps {
  tool: CalculatorMeta;
  language: Language;
  currency: Currency;
  showToast: (msg: string) => void;
}

interface BillItem {
  id: string;
  name: string;
  qty: number;
  rate: number;
}

interface KhataEntry {
  id: string;
  customerName: string;
  amount: number;
  type: 'udharo' | 'jama';
  date: string;
}

export const ShopTools: React.FC<ShopToolsProps> = ({
  tool,
  language,
  currency,
  showToast,
}) => {
  const t = translations[language];
  const [isReceiptOpen, setIsReceiptOpen] = useState(false);

  const initialDraftRef = useRef<Partial<ShopToolsDraft> | null>(null);
  if (initialDraftRef.current === null) {
    initialDraftRef.current = loadToolDraft<ShopToolsDraft>('subtools_shop') || {};
  }
  const draft = initialDraftRef.current;

  // 1. Standard Pocket Calculator State
  const [calcDisplay, setCalcDisplay] = useState(draft.calcDisplay ?? '0');
  const [calcPrev, setCalcPrev] = useState<number | null>(draft.calcPrev ?? null);
  const [calcOp, setCalcOp] = useState<string | null>(draft.calcOp ?? null);
  const [calcJustEvaluated, setCalcJustEvaluated] = useState(draft.calcJustEvaluated ?? false);
  const [calcHistory, setCalcHistory] = useState<{ expr: string; res: string }[]>(draft.calcHistory ?? []);

  // 2. Percentage State
  const [pctMode, setPctMode] = useState<1 | 2 | 3>(draft.pctMode ?? 1);
  const [pctX, setPctX] = useState<number>(draft.pctX ?? 15);
  const [pctY, setPctY] = useState<number>(draft.pctY ?? 5000);

  // 3. Shop Billing State
  const [customerName, setCustomerName] = useState<string>(draft.customerName ?? 'राम प्रसाद');
  const [billItems, setBillItems] = useState<BillItem[]>(
    draft.billItems ?? [
      { id: '1', name: 'चामल (Rice 1kg)', qty: 2, rate: 110 },
      { id: '2', name: 'तेल (Mustard Oil 1L)', qty: 1, rate: 260 },
      { id: '3', name: 'चिनी (Sugar 1kg)', qty: 3, rate: 95 },
    ]
  );
  const [newItemName, setNewItemName] = useState(draft.newItemName ?? '');
  const [newItemQty, setNewItemQty] = useState(draft.newItemQty ?? '1');
  const [newItemRate, setNewItemRate] = useState(draft.newItemRate ?? '');
  const [billDiscount, setBillDiscount] = useState<number>(draft.billDiscount ?? 0);

  // 4. Profit & Loss State
  const [costPrice, setCostPrice] = useState<number>(draft.costPrice ?? 800);
  const [sellingPrice, setSellingPrice] = useState<number>(draft.sellingPrice ?? 1050);

  // 5. Discount State
  const [originalPrice, setOriginalPrice] = useState<number>(draft.originalPrice ?? 2500);
  const [discountPercent, setDiscountPercent] = useState<number>(draft.discountPercent ?? 20);

  // 6. Unit Converter State
  const [unitCategory, setUnitCategory] = useState<'length' | 'weight' | 'area' | 'volume'>(
    draft.unitCategory ?? 'weight'
  );
  const [unitInputValue, setUnitInputValue] = useState<number>(draft.unitInputValue ?? 1);
  const [fromUnit, setFromUnit] = useState<string>(draft.fromUnit ?? 'kg');
  const [toUnit, setToUnit] = useState<string>(draft.toUnit ?? 'gram');

  // 7. Smart Khata State
  const [khataCustomer, setKhataCustomer] = useState(draft.khataCustomer ?? '');
  const [khataAmount, setKhataAmount] = useState(draft.khataAmount ?? '');
  const [khataType, setKhataType] = useState<'udharo' | 'jama'>(draft.khataType ?? 'udharo');
  const [khataList, setKhataList] = useState<KhataEntry[]>(
    draft.khataList ?? [
      { id: '1', customerName: 'हरि शर्मा', amount: 1500, type: 'udharo', date: '२०८३/०७/१२' },
      { id: '2', customerName: 'हरि शर्मा', amount: 500, type: 'jama', date: '२०८३/०७/१५' },
      { id: '3', customerName: 'श्याम श्रेष्ठ', amount: 3200, type: 'udharo', date: '२०८३/०७/१८' },
    ]
  );

  useEffect(() => {
    saveToolDraft<ShopToolsDraft>('subtools_shop', {
      calcDisplay,
      calcPrev,
      calcOp,
      calcJustEvaluated,
      calcHistory,
      pctMode,
      pctX,
      pctY,
      customerName,
      billItems,
      newItemName,
      newItemQty,
      newItemRate,
      billDiscount,
      costPrice,
      sellingPrice,
      originalPrice,
      discountPercent,
      unitCategory,
      unitInputValue,
      fromUnit,
      toUnit,
      khataCustomer,
      khataAmount,
      khataType,
      khataList,
    });
  }, [
    calcDisplay,
    calcPrev,
    calcOp,
    calcJustEvaluated,
    calcHistory,
    pctMode,
    pctX,
    pctY,
    customerName,
    billItems,
    newItemName,
    newItemQty,
    newItemRate,
    billDiscount,
    costPrice,
    sellingPrice,
    originalPrice,
    discountPercent,
    unitCategory,
    unitInputValue,
    fromUnit,
    toUnit,
    khataCustomer,
    khataAmount,
    khataType,
    khataList,
  ]);

  // Percentage calculations
  const calculatePercentage = () => {
    if (pctMode === 1) return (pctX * pctY) / 100;
    if (pctMode === 2) return pctY !== 0 ? +((pctX / pctY) * 100).toFixed(2) : 0;
    if (pctMode === 3) return pctX !== 0 ? +(((pctY - pctX) / pctX) * 100).toFixed(2) : 0;
    return 0;
  };
  const percentageResult = calculatePercentage();

  // Shop Billing calculations
  const billSubtotal = billItems.reduce((sum, item) => sum + item.qty * item.rate, 0);
  const billGrandTotal = Math.max(0, billSubtotal - billDiscount);

  // Profit & Loss calculations
  const profitLossAmount = sellingPrice - costPrice;
  const isProfit = profitLossAmount >= 0;
  const profitLossPercent = costPrice > 0 ? +((Math.abs(profitLossAmount) / costPrice) * 100).toFixed(2) : 0;
  const marginPercent = sellingPrice > 0 ? +((profitLossAmount / sellingPrice) * 100).toFixed(2) : 0;

  // Discount calculations
  const discountSavedAmount = Math.round((originalPrice * discountPercent) / 100);
  const finalDiscountedPrice = originalPrice - discountSavedAmount;

  // Unit Converter calculations
  const convertUnits = (val: number, cat: string, from: string, to: string): number => {
    if (cat === 'weight') {
      const toGrams: Record<string, number> = {
        kg: 1000,
        gram: 1,
        pav: 250,
        dharni: 2400,
        pound: 453.592,
        tola: 11.664,
      };
      const grams = val * (toGrams[from] || 1);
      return +(grams / (toGrams[to] || 1)).toFixed(3);
    }
    if (cat === 'length') {
      const toMeters: Record<string, number> = {
        meter: 1,
        feet: 0.3048,
        inch: 0.0254,
        cm: 0.01,
        km: 1000,
        mile: 1609.34,
        haat: 0.4572,
      };
      const meters = val * (toMeters[from] || 1);
      return +(meters / (toMeters[to] || 1)).toFixed(3);
    }
    if (cat === 'area') {
      const toSqFt: Record<string, number> = {
        sqft: 1,
        sqm: 10.7639,
        ropani: 5476,
        aana: 342.25,
        paisa: 85.56,
        bigha: 72900,
        kattha: 3645,
        dhur: 182.25,
      };
      const sqft = val * (toSqFt[from] || 1);
      return +(sqft / (toSqFt[to] || 1)).toFixed(3);
    }
    if (cat === 'volume') {
      const toLiters: Record<string, number> = {
        liter: 1,
        ml: 0.001,
        gallon: 3.78541,
        cft: 28.3168,
        mana: 0.568,
        pathi: 4.544,
      };
      const liters = val * (toLiters[from] || 1);
      return +(liters / (toLiters[to] || 1)).toFixed(3);
    }
    return val;
  };
  const unitResult = convertUnits(unitInputValue, unitCategory, fromUnit, toUnit);

  // Smart Khata calculations
  const totalUdharo = khataList.filter((k) => k.type === 'udharo').reduce((s, k) => s + k.amount, 0);
  const totalJama = khataList.filter((k) => k.type === 'jama').reduce((s, k) => s + k.amount, 0);
  const netDue = totalUdharo - totalJama;

  // Pocket Calc Handler
  const handleCalcPress = (val: string) => {
    playTapSound();
    if (val === 'AC') {
      setCalcDisplay('0');
      setCalcPrev(null);
      setCalcOp(null);
      setCalcJustEvaluated(false);
      return;
    }
    if (val === 'DEL') {
      if (calcJustEvaluated) {
        setCalcDisplay('0');
        setCalcJustEvaluated(false);
        return;
      }
      if (calcDisplay.length <= 1 || (calcDisplay.length === 2 && calcDisplay.startsWith('-'))) {
        setCalcDisplay('0');
      } else {
        setCalcDisplay(calcDisplay.slice(0, -1));
      }
      return;
    }
    if (val === '±') {
      const num = parseFloat(calcDisplay);
      if (!isNaN(num) && num !== 0) setCalcDisplay(String(-num));
      return;
    }
    if (val === '%') {
      const num = parseFloat(calcDisplay);
      if (!isNaN(num)) {
        if (calcPrev !== null && calcOp) {
          setCalcDisplay(String(+((calcPrev * num) / 100).toFixed(6)));
        } else {
          setCalcDisplay(String(+(num / 100).toFixed(6)));
        }
      }
      return;
    }
    if (['+', '-', '×', '÷'].includes(val)) {
      const currentNum = parseFloat(calcDisplay);
      if (calcPrev !== null && calcOp && !calcJustEvaluated) {
        let chained = currentNum;
        if (calcOp === '+') chained = calcPrev + currentNum;
        if (calcOp === '-') chained = calcPrev - currentNum;
        if (calcOp === '×') chained = calcPrev * currentNum;
        if (calcOp === '÷') chained = currentNum !== 0 ? calcPrev / currentNum : 0;
        const formatted = String(+chained.toFixed(6));
        setCalcPrev(+chained.toFixed(6));
        setCalcOp(val);
        setCalcDisplay('0');
        setCalcJustEvaluated(false);
        setCalcHistory((prev) => [{ expr: `${calcPrev} ${calcOp} ${currentNum}`, res: formatted }, ...prev].slice(0, 8));
        return;
      }
      setCalcPrev(isNaN(currentNum) ? 0 : currentNum);
      setCalcOp(val);
      setCalcDisplay('0');
      setCalcJustEvaluated(false);
      return;
    }
    if (val === '=') {
      if (calcPrev !== null && calcOp) {
        const cur = parseFloat(calcDisplay);
        let res = 0;
        if (calcOp === '+') res = calcPrev + cur;
        if (calcOp === '-') res = calcPrev - cur;
        if (calcOp === '×') res = calcPrev * cur;
        if (calcOp === '÷') res = cur !== 0 ? calcPrev / cur : 0;
        const resStr = String(+res.toFixed(6));
        setCalcHistory((prev) => [{ expr: `${calcPrev} ${calcOp} ${cur}`, res: resStr }, ...prev].slice(0, 8));
        setCalcDisplay(resStr);
        setCalcPrev(null);
        setCalcOp(null);
        setCalcJustEvaluated(true);
        playSuccessSound();
      }
      return;
    }
    if (val === '.' && calcDisplay.includes('.')) {
      return;
    }
    if (calcJustEvaluated) {
      setCalcDisplay(val === '.' ? '0.' : val);
      setCalcJustEvaluated(false);
      return;
    }
    if (calcDisplay === '0' && val !== '.') {
      setCalcDisplay(val);
    } else {
      setCalcDisplay(calcDisplay + val);
    }
  };

  const handleAddBillItem = () => {
    if (!newItemName.trim() || !newItemRate) return;
    playTapSound();
    const item: BillItem = {
      id: Date.now().toString(),
      name: newItemName.trim(),
      qty: parseFloat(newItemQty) || 1,
      rate: parseFloat(newItemRate) || 0,
    };
    setBillItems([...billItems, item]);
    setNewItemName('');
    setNewItemQty('1');
    setNewItemRate('');
  };

  const handleRemoveBillItem = (id: string) => {
    playTapSound();
    setBillItems(billItems.filter((i) => i.id !== id));
  };

  const handleAddKhataEntry = () => {
    if (!khataCustomer.trim() || !khataAmount) return;
    playSuccessSound();
    const entry: KhataEntry = {
      id: Date.now().toString(),
      customerName: khataCustomer.trim(),
      amount: parseFloat(khataAmount) || 0,
      type: khataType,
      date: new Date().toLocaleDateString('ne-NP'),
    };
    setKhataList([entry, ...khataList]);
    setKhataCustomer('');
    setKhataAmount('');
    showToast('खाता प्रविष्टि थपियो!');
  };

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

  return (
    <div className="space-y-3.5 pb-20 select-none">
      {/* Tool Header */}
      <div className="p-4 rounded-xl bg-[#12316B] dark:bg-[#0F1B33] text-white border border-[#0E2654] dark:border-[#1E325C]">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-[15px] font-bold text-white truncate">
            {getToolName(tool, language)}
          </h4>
          <span className="bg-white/15 text-[#93C5FD] text-[10px] font-bold px-2 py-0.5 rounded-md shrink-0">
            {language === 'ne' ? 'पसल तथा व्यापार' : 'Shop & Business'}
          </span>
        </div>
        <p className="text-xs text-[#CBD8F5] mt-1">
          {getToolDesc(tool, language)}
        </p>
      </div>

      {/* 1. Pocket Mathematical Calculator */}
      {tool.id === 'calculator' && (
        <div className="space-y-3">
          <div className="bg-white dark:bg-[#111B2E] rounded-xl p-4 border border-[#E4EAF2] dark:border-[#22314F] space-y-3">
            {/* Large Navy Display Screen */}
            <div className="p-4 rounded-xl bg-[#0F1B33] dark:bg-[#091224] text-white border border-[#1E325C] text-right space-y-1">
              <div className="flex items-center justify-between text-xs text-[#93C5FD] min-h-[18px] tabular-nums">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                  {calcOp ? 'Active' : 'Standard'}
                </span>
                <span className="truncate font-mono">
                  {calcPrev !== null && calcOp ? `${calcPrev.toLocaleString('en-IN')} ${calcOp}` : ''}
                </span>
              </div>
              <div className="text-4xl font-mono font-bold text-white truncate tabular-nums tracking-tight">
                {calcDisplay}
              </div>
            </div>

            {/* Keypad Grid: AC, DEL, %, ÷ | 7 8 9 × | 4 5 6 - | 1 2 3 + | ± 0 . = */}
            <div className="grid grid-cols-4 gap-2 text-base font-bold">
              {[
                'AC', 'DEL', '%', '÷',
                '7', '8', '9', '×',
                '4', '5', '6', '-',
                '1', '2', '3', '+',
                '±', '0', '.', '=',
              ].map((k) => {
                const isOp = ['+', '-', '×', '÷'].includes(k);
                const isActiveOp = isOp && calcOp === k;
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => handleCalcPress(k)}
                    aria-label={k === 'DEL' ? 'Backspace' : k}
                    className={`min-h-[54px] rounded-xl transition-transform active:scale-95 flex items-center justify-center cursor-pointer tabular-nums ${
                      k === '='
                        ? 'bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] text-white font-extrabold text-xl shadow-xs'
                        : isActiveOp
                        ? 'bg-[#155EEF] text-white border border-[#155EEF] ring-2 ring-[#155EEF]/30'
                        : isOp
                        ? 'bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] border border-[#C7D7FE] dark:border-[#23417A] text-lg'
                        : k === 'AC'
                        ? 'bg-red-50 dark:bg-[#2C1618] text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900/60 text-sm'
                        : k === 'DEL' || k === '%'
                        ? 'bg-[#EEF2F7] dark:bg-[#17243D] text-[#172B4D] dark:text-[#EFF4FB] border border-[#E4EAF2] dark:border-[#22314F]'
                        : 'bg-[#F7F9FC] dark:bg-[#17243D] hover:bg-[#EEF2F7] dark:hover:bg-[#1E2F4F] text-[#172B4D] dark:text-[#EFF4FB] border border-[#E4EAF2] dark:border-[#22314F]'
                    }`}
                  >
                    {k === 'DEL' ? <Delete className="w-5 h-5" /> : k}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => {
                const val = parseFloat(calcDisplay) || 0;
                handleSaveCurrent('Calculator', `Result: ${calcDisplay}`, val);
              }}
              className="w-full min-h-[42px] bg-[#EFF4FF] dark:bg-[#162B52] hover:bg-[#DCE7FE] text-[#155EEF] dark:text-[#93C5FD] border border-[#C7D7FE] dark:border-[#23417A] rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{language === 'en' ? 'Save Result to History' : 'नतिजा सुरक्षित गर्नुहोस्'}</span>
            </button>
          </div>

          {/* Interactive Calculation Tape */}
          <div className="bg-white dark:bg-[#111B2E] rounded-xl p-4 border border-[#E4EAF2] dark:border-[#22314F] space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-[#155EEF] dark:text-[#93C5FD]" />
                <span>{language === 'en' ? 'Calculation History' : 'हिसाब टेप (History)'}</span>
              </span>
              {calcHistory.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    playTapSound();
                    setCalcHistory([]);
                  }}
                  className="text-[11px] font-semibold text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                >
                  {language === 'en' ? 'Clear' : 'मेटाउनुहोस्'}
                </button>
              )}
            </div>

            {calcHistory.length === 0 ? (
              <p className="text-[11px] text-[#667085] dark:text-[#94A3B8]">
                {language === 'en'
                  ? 'Recent calculations will appear here. Tap any entry to reuse it.'
                  : 'भर्खरका हिसाबहरू यहाँ देखिनेछन्। पुनः प्रयोग गर्न ट्याप गर्नुहोस्।'}
              </p>
            ) : (
              <div className="divide-y divide-[#EEF2F7] dark:divide-[#1E2B45] border border-[#E4EAF2] dark:border-[#22314F] rounded-lg overflow-hidden">
                {calcHistory.map((item, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      playTapSound();
                      setCalcDisplay(item.res);
                      setCalcJustEvaluated(true);
                    }}
                    className="w-full px-3 py-2 bg-[#F7F9FC] dark:bg-[#17243D] hover:bg-[#EFF4FF] dark:hover:bg-[#162B52] flex items-center justify-between text-xs tabular-nums transition-colors cursor-pointer"
                  >
                    <span className="text-[#667085] dark:text-[#94A3B8] font-mono truncate">{item.expr} =</span>
                    <span className="font-bold text-[#155EEF] dark:text-[#93C5FD] font-mono shrink-0 ml-2">{item.res}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 2. Percentage (%) Calculator */}
      {tool.id === 'percentage' && (
        <div className="space-y-3.5">
          <div className="grid grid-cols-3 bg-[#EEF2F7] dark:bg-[#17243D] p-1 rounded-xl border border-[#E4EAF2] dark:border-[#22314F] text-xs font-bold gap-1">
            <button
              onClick={() => { playTapSound(); setPctMode(1); }}
              className={`min-h-[40px] rounded-lg transition cursor-pointer ${
                pctMode === 1 ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white' : 'text-[#667085] dark:text-[#94A3B8]'
              }`}
            >
              X% of Y
            </button>
            <button
              onClick={() => { playTapSound(); setPctMode(2); }}
              className={`min-h-[40px] rounded-lg transition cursor-pointer ${
                pctMode === 2 ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white' : 'text-[#667085] dark:text-[#94A3B8]'
              }`}
            >
              X is % of Y
            </button>
            <button
              onClick={() => { playTapSound(); setPctMode(3); }}
              className={`min-h-[40px] rounded-lg transition cursor-pointer ${
                pctMode === 3 ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white' : 'text-[#667085] dark:text-[#94A3B8]'
              }`}
            >
              % Change
            </button>
          </div>

          <div className="bg-white dark:bg-[#111B2E] rounded-xl p-4 border border-[#E4EAF2] dark:border-[#22314F]">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block mb-1">
                  {pctMode === 1 ? 'प्रतिशत (X %):' : 'पहिलो मान (Value X):'}
                </label>
                <input
                  type="number"
                  value={pctX}
                  onChange={(e) => setPctX(parseFloat(e.target.value) || 0)}
                  className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2.5 px-3 text-sm font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block mb-1">
                  {pctMode === 1 ? 'जम्मा रकम (Total Y):' : 'दोस्रो मान (Value Y):'}
                </label>
                <input
                  type="number"
                  value={pctY}
                  onChange={(e) => setPctY(parseFloat(e.target.value) || 0)}
                  className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2.5 px-3 text-sm font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                />
              </div>
            </div>
          </div>

          <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white rounded-xl p-4 border border-[#0E2654] dark:border-[#1E325C] space-y-3 text-center">
            <span className="text-[11px] text-[#CBD8F5] font-semibold uppercase tracking-wider">नतिजा (Result)</span>
            <div className="text-3xl font-extrabold text-[#FDE68A] tabular-nums">
              {pctMode === 1 && `रु ${percentageResult.toLocaleString('en-IN')}`}
              {pctMode === 2 && `${percentageResult}%`}
              {pctMode === 3 && `${percentageResult > 0 ? `+${percentageResult}% वृद्धि` : `${percentageResult}% घटबढ`}`}
            </div>
            <button
              onClick={() => handleSaveCurrent('Percentage Calc', `Result: ${percentageResult}`, percentageResult)}
              className="w-full min-h-[42px] bg-white text-[#155EEF] hover:bg-[#EFF4FF] rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>हिसाब सुरक्षित गर्नुहोस्</span>
            </button>
          </div>
        </div>
      )}

      {/* 3. Shop Billing / Retail Cash Memo */}
      {tool.id === 'shop-billing' && (
        <div className="space-y-3.5">
          <div className="bg-white dark:bg-[#111B2E] rounded-xl p-4 border border-[#E4EAF2] dark:border-[#22314F] space-y-3.5">
            <div>
              <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block mb-1">
                ग्राहकको नाम (Customer Name):
              </label>
              <input
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2.5 px-3 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none"
              />
            </div>

            {/* Add Item form */}
            <div className="p-3 bg-[#F7F9FC] dark:bg-[#17243D] rounded-xl border border-[#E4EAF2] dark:border-[#22314F] space-y-2">
              <span className="text-[11px] font-bold text-[#667085] dark:text-[#94A3B8] block">
                नयाँ सामान थप्नुहोस् (Add Item):
              </span>
              <div className="grid grid-cols-12 gap-1.5">
                <input
                  type="text"
                  placeholder="सामानको नाम"
                  value={newItemName}
                  onChange={(e) => setNewItemName(e.target.value)}
                  className="col-span-5 bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-lg py-2 px-2 text-xs font-semibold text-[#172B4D] dark:text-[#EFF4FB] outline-none"
                />
                <input
                  type="number"
                  placeholder="मात्रा"
                  value={newItemQty}
                  onChange={(e) => setNewItemQty(e.target.value)}
                  className="col-span-3 bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-lg py-2 px-2 text-xs font-semibold text-[#172B4D] dark:text-[#EFF4FB] outline-none text-center tabular-nums"
                />
                <input
                  type="number"
                  placeholder="दर रु"
                  value={newItemRate}
                  onChange={(e) => setNewItemRate(e.target.value)}
                  className="col-span-4 bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-lg py-2 px-2 text-xs font-semibold text-[#172B4D] dark:text-[#EFF4FB] outline-none text-center tabular-nums"
                />
              </div>
              <button
                onClick={handleAddBillItem}
                className="w-full min-h-[38px] bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] text-white rounded-lg font-bold text-xs flex items-center justify-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> सामान थप्नुहोस् (Add)
              </button>
            </div>

            {/* Item Table */}
            <div className="space-y-1.5">
              <span className="text-[11px] font-bold text-[#667085] dark:text-[#94A3B8] uppercase">
                बिल सूची ({billItems.length} सामान):
              </span>
              <div className="border border-[#E4EAF2] dark:border-[#22314F] rounded-xl overflow-hidden divide-y divide-[#EEF2F7] dark:divide-[#1E2B45]">
                {billItems.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between px-3 py-2.5 bg-white dark:bg-[#111B2E] text-xs"
                  >
                    <div className="min-w-0 flex-1 pr-2">
                      <p className="font-bold text-[#172B4D] dark:text-[#EFF4FB] truncate">{item.name}</p>
                      <p className="text-[11px] text-[#667085] dark:text-[#94A3B8] tabular-nums">
                        {item.qty} × रु {item.rate}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-bold text-[#155EEF] dark:text-[#93C5FD] tabular-nums">
                        रु {item.qty * item.rate}
                      </span>
                      <button
                        onClick={() => handleRemoveBillItem(item.id)}
                        className="text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 p-1.5 rounded-lg cursor-pointer"
                        aria-label="Remove item"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Discount */}
            <div className="flex justify-between items-center pt-1">
              <span className="text-xs font-bold text-[#667085] dark:text-[#94A3B8]">विशेष छुट (Discount रु):</span>
              <input
                type="number"
                value={billDiscount}
                onChange={(e) => setBillDiscount(parseFloat(e.target.value) || 0)}
                className="w-24 bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-lg py-1.5 px-2.5 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] text-right outline-none tabular-nums"
              />
            </div>
          </div>

          {/* Grand Total Card */}
          <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white rounded-xl p-4 border border-[#0E2654] dark:border-[#1E325C] space-y-3">
            <div className="flex justify-between items-start gap-2">
              <div>
                <span className="text-[11px] text-[#CBD8F5] font-semibold uppercase tracking-wider">
                  जम्मा तिर्नुपर्ने रकम
                </span>
                <div className="text-3xl font-extrabold text-[#FDE68A] mt-0.5 tabular-nums">
                  रु {billGrandTotal.toLocaleString('en-IN')}
                </div>
              </div>
              <span className="text-xs bg-white/15 px-2.5 py-1 rounded-lg text-white font-medium truncate max-w-[140px]">
                ग्राहक: {customerName}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                onClick={() => {
                  playTapSound();
                  setIsReceiptOpen(true);
                }}
                className="min-h-[42px] bg-[#155EEF] hover:bg-[#1249C4] text-white rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <ReceiptIcon className="w-3.5 h-3.5" /> बिल रसिद (Print)
              </button>
              <button
                onClick={() => {
                  playTapSound();
                  const billText = `*GAULE DUKAAN BILL*\nग्राहक: ${customerName}\n${billItems.map(i => `${i.name}: ${i.qty} x ${i.rate} = रु ${i.qty * i.rate}`).join('\n')}\nछुट: रु ${billDiscount}\n*कुल रकम: रु ${billGrandTotal}*`;
                  const finalText = appendUserIdentityToShareText(billText, language);
                  void shareTextNative('GAULE DUKAAN BILL', finalText).then(async (shared) => {
                    if (!shared) {
                      const ok = await copyTextSafe(finalText);
                      showToast(ok ? t.copiedToast : 'Copy unavailable');
                    }
                  });
                }}
                className="min-h-[42px] bg-white/15 hover:bg-white/25 text-white rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5" /> {language === 'en' ? 'Share / Copy' : language === 'hi' ? 'शेयर / कॉपी' : 'साझा / कपी'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 4. Profit & Loss Calculator */}
      {tool.id === 'profit-loss' && (
        <div className="space-y-3.5">
          <div className="bg-white dark:bg-[#111B2E] rounded-xl p-4 border border-[#E4EAF2] dark:border-[#22314F]">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block mb-1">खरिद मूल्य (Cost Price):</label>
                <input
                  type="number"
                  value={costPrice}
                  onChange={(e) => setCostPrice(parseFloat(e.target.value) || 0)}
                  className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2.5 px-3 text-sm font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block mb-1">बिक्री मूल्य (Selling Price):</label>
                <input
                  type="number"
                  value={sellingPrice}
                  onChange={(e) => setSellingPrice(parseFloat(e.target.value) || 0)}
                  className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2.5 px-3 text-sm font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                />
              </div>
            </div>
          </div>

          <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white rounded-xl p-4 border border-[#0E2654] dark:border-[#1E325C] space-y-3.5 text-center">
            <span className="text-[11px] text-[#CBD8F5] font-semibold uppercase tracking-wider">
              {isProfit ? 'कुल खुद नाफा (Net Profit)' : 'कुल घाटा (Net Loss)'}
            </span>
            <div className={`text-3xl font-extrabold tabular-nums ${isProfit ? 'text-[#4ADE80]' : 'text-[#FCA5A5]'}`}>
              {isProfit ? `+ रु ${profitLossAmount.toLocaleString('en-IN')}` : `- रु ${Math.abs(profitLossAmount).toLocaleString('en-IN')}`}
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="p-3 bg-white/10 rounded-lg border border-white/15">
                <span className="text-[#CBD8F5] text-[11px]">नाफा/घाटा प्रतिशत</span>
                <p className={`font-bold text-sm mt-0.5 tabular-nums ${isProfit ? 'text-[#4ADE80]' : 'text-[#FCA5A5]'}`}>
                  {profitLossPercent}%
                </p>
              </div>
              <div className="p-3 bg-white/10 rounded-lg border border-white/15">
                <span className="text-[#CBD8F5] text-[11px]">मार्जिन प्रतिशत (Margin)</span>
                <p className="font-bold text-[#FDE68A] text-sm mt-0.5 tabular-nums">{marginPercent}%</p>
              </div>
            </div>
            <button
              onClick={() => handleSaveCurrent('Profit/Loss', `${isProfit ? 'Profit' : 'Loss'}: रु ${profitLossAmount}`, profitLossAmount)}
              className="w-full min-h-[42px] bg-white text-[#155EEF] hover:bg-[#EFF4FF] rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>हिसाब सुरक्षित गर्नुहोस्</span>
            </button>
          </div>
        </div>
      )}

      {/* 5. Discount Calculator */}
      {tool.id === 'discount' && (
        <div className="space-y-3.5">
          <div className="bg-white dark:bg-[#111B2E] rounded-xl p-4 border border-[#E4EAF2] dark:border-[#22314F] space-y-3">
            <div>
              <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block mb-1">
                सामानको साविक मूल्य (Original Price):
              </label>
              <input
                type="number"
                value={originalPrice}
                onChange={(e) => setOriginalPrice(parseFloat(e.target.value) || 0)}
                className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2.5 px-3 text-sm font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
              />
            </div>
            <div>
              <div className="flex justify-between items-center mb-1">
                <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB]">छुट प्रतिशत (Discount %):</label>
                <span className="text-xs font-bold text-[#155EEF] dark:text-[#93C5FD] tabular-nums">{discountPercent}% OFF</span>
              </div>
              <input
                type="number"
                value={discountPercent}
                onChange={(e) => setDiscountPercent(parseFloat(e.target.value) || 0)}
                className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2.5 px-3 text-sm font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
              />
              <div className="flex gap-1.5 mt-2 text-xs font-bold flex-wrap">
                {[5, 10, 15, 20, 25, 50].map((d) => (
                  <button
                    key={d}
                    onClick={() => { playTapSound(); setDiscountPercent(d); }}
                    className={`min-h-[34px] px-3 rounded-lg border text-[11px] cursor-pointer ${
                      discountPercent === d
                        ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white border-[#155EEF]'
                        : 'bg-[#F7F9FC] dark:bg-[#17243D] text-[#667085] dark:text-[#94A3B8] border-[#E4EAF2] dark:border-[#22314F]'
                    }`}
                  >
                    {d}%
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white rounded-xl p-4 border border-[#0E2654] dark:border-[#1E325C] space-y-3.5 text-center">
            <span className="text-[11px] text-[#CBD8F5] font-semibold uppercase tracking-wider">छुट पछिको अन्तिम मूल्य (Final Price)</span>
            <div className="text-3xl font-extrabold text-[#FDE68A] tabular-nums">
              रु {finalDiscountedPrice.toLocaleString('en-IN')}
            </div>
            <div className="p-3 bg-white/10 rounded-lg border border-white/15 text-xs flex justify-between items-center tabular-nums">
              <span className="text-[#CBD8F5]">तपाईंको कुल बचत (You Save):</span>
              <span className="font-bold text-[#4ADE80] text-sm">रु {discountSavedAmount.toLocaleString('en-IN')} ({discountPercent}%)</span>
            </div>
            <button
              onClick={() => handleSaveCurrent('Discount Calc', `रु ${finalDiscountedPrice} (Saved रु ${discountSavedAmount})`, finalDiscountedPrice)}
              className="w-full min-h-[42px] bg-white text-[#155EEF] hover:bg-[#EFF4FF] rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>हिसाब सुरक्षित गर्नुहोस्</span>
            </button>
          </div>
        </div>
      )}

      {/* 6. Unit Converter */}
      {tool.id === 'unit-conv' && (
        <div className="space-y-3.5">
          <div className="grid grid-cols-4 bg-[#EEF2F7] dark:bg-[#17243D] p-1 rounded-xl border border-[#E4EAF2] dark:border-[#22314F] text-[11px] font-bold gap-1">
            {(['weight', 'length', 'area', 'volume'] as const).map((cat) => (
              <button
                key={cat}
                onClick={() => {
                  playTapSound();
                  setUnitCategory(cat);
                  if (cat === 'weight') { setFromUnit('kg'); setToUnit('gram'); }
                  if (cat === 'length') { setFromUnit('meter'); setToUnit('feet'); }
                  if (cat === 'area') { setFromUnit('ropani'); setToUnit('sqft'); }
                  if (cat === 'volume') { setFromUnit('liter'); setToUnit('ml'); }
                }}
                className={`min-h-[38px] px-1 rounded-lg transition truncate cursor-pointer ${
                  unitCategory === cat ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white' : 'text-[#667085] dark:text-[#94A3B8]'
                }`}
              >
                {cat === 'weight' ? 'तौल' : cat === 'length' ? 'लम्बाइ' : cat === 'area' ? 'क्षेत्रफल' : 'आयतन'}
              </button>
            ))}
          </div>

          <div className="bg-white dark:bg-[#111B2E] rounded-xl p-4 border border-[#E4EAF2] dark:border-[#22314F] space-y-3">
            <div>
              <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block mb-1">मान (Value to Convert):</label>
              <input
                type="number"
                value={unitInputValue}
                onChange={(e) => setUnitInputValue(parseFloat(e.target.value) || 0)}
                className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2.5 px-3 text-sm font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-bold text-[#667085] dark:text-[#94A3B8] block mb-1">यसबाट (From):</label>
                <select
                  value={fromUnit}
                  onChange={(e) => setFromUnit(e.target.value)}
                  className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2.5 px-2 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none"
                >
                  {unitCategory === 'weight' && (
                    <>
                      <option value="kg">किलोग्राम (Kg)</option>
                      <option value="gram">ग्राम (Gram)</option>
                      <option value="pav">पाव (Pav 250g)</option>
                      <option value="dharni">धार्नी (Dharni 2.4kg)</option>
                      <option value="pound">पाउन्ड (Pound)</option>
                      <option value="tola">तोला (Tola 11.66g)</option>
                    </>
                  )}
                  {unitCategory === 'length' && (
                    <>
                      <option value="meter">मिटर (Meter)</option>
                      <option value="feet">फिट (Feet)</option>
                      <option value="inch">इन्च (Inch)</option>
                      <option value="cm">सेन्टिमिटर (cm)</option>
                      <option value="km">किलोमिटर (km)</option>
                      <option value="haat">हात (Haat 1.5ft)</option>
                    </>
                  )}
                  {unitCategory === 'area' && (
                    <>
                      <option value="ropani">रोपनी (Ropani)</option>
                      <option value="aana">आना (Aana)</option>
                      <option value="paisa">पैसा (Paisa)</option>
                      <option value="bigha">बिघा (Bigha)</option>
                      <option value="kattha">कठ्ठा (Kattha)</option>
                      <option value="dhur">धुर (Dhur)</option>
                      <option value="sqft">वर्ग फिट (Sq.Ft)</option>
                    </>
                  )}
                  {unitCategory === 'volume' && (
                    <>
                      <option value="liter">लिटर (Liter)</option>
                      <option value="ml">मिलिलिटर (ML)</option>
                      <option value="gallon">ग्यालन (Gallon)</option>
                      <option value="cft">क्युबिक फिट (CFT)</option>
                      <option value="mana">माना (Mana)</option>
                      <option value="pathi">पाथी (Pathi)</option>
                    </>
                  )}
                </select>
              </div>

              <div>
                <label className="text-xs font-bold text-[#667085] dark:text-[#94A3B8] block mb-1">यसमा (To):</label>
                <select
                  value={toUnit}
                  onChange={(e) => setToUnit(e.target.value)}
                  className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2.5 px-2 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none"
                >
                  {unitCategory === 'weight' && (
                    <>
                      <option value="gram">ग्राम (Gram)</option>
                      <option value="kg">किलोग्राम (Kg)</option>
                      <option value="pav">पाव (Pav 250g)</option>
                      <option value="dharni">धार्नी (Dharni 2.4kg)</option>
                      <option value="tola">तोला (Tola 11.66g)</option>
                      <option value="pound">पाउन्ड (Pound)</option>
                    </>
                  )}
                  {unitCategory === 'length' && (
                    <>
                      <option value="feet">फिट (Feet)</option>
                      <option value="meter">मिटर (Meter)</option>
                      <option value="inch">इन्च (Inch)</option>
                      <option value="cm">सेन्टिमिटर (cm)</option>
                      <option value="km">किलोमिटर (km)</option>
                      <option value="haat">हात (Haat 1.5ft)</option>
                    </>
                  )}
                  {unitCategory === 'area' && (
                    <>
                      <option value="sqft">वर्ग फिट (Sq.Ft)</option>
                      <option value="ropani">रोपनी (Ropani)</option>
                      <option value="aana">आना (Aana)</option>
                      <option value="bigha">बिघा (Bigha)</option>
                      <option value="kattha">कठ्ठा (Kattha)</option>
                      <option value="dhur">धुर (Dhur)</option>
                    </>
                  )}
                  {unitCategory === 'volume' && (
                    <>
                      <option value="ml">मिलिलिटर (ML)</option>
                      <option value="liter">लिटर (Liter)</option>
                      <option value="cft">क्युबिक फिट (CFT)</option>
                      <option value="gallon">ग्यालन (Gallon)</option>
                      <option value="mana">माना (Mana)</option>
                      <option value="pathi">पाथी (Pathi)</option>
                    </>
                  )}
                </select>
              </div>
            </div>
          </div>

          <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white rounded-xl p-4 border border-[#0E2654] dark:border-[#1E325C] space-y-3 text-center">
            <span className="text-[11px] text-[#CBD8F5] font-semibold uppercase tracking-wider">रूपान्तरित मान (Converted Result)</span>
            <div className="text-3xl font-extrabold text-[#FDE68A] tabular-nums">
              {unitResult} {toUnit}
            </div>
            <p className="text-xs text-[#CBD8F5] tabular-nums">
              {unitInputValue} {fromUnit} = {unitResult} {toUnit}
            </p>
            <button
              onClick={() => handleSaveCurrent('Unit Conversion', `${unitInputValue} ${fromUnit} = ${unitResult} ${toUnit}`, unitResult)}
              className="w-full min-h-[42px] bg-white text-[#155EEF] hover:bg-[#EFF4FF] rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>हिसाब सुरक्षित गर्नुहोस्</span>
            </button>
          </div>
        </div>
      )}

      {/* 7. Smart Khata */}
      {tool.id === 'smart-khata' && (
        <div className="space-y-3.5">
          <div className="bg-white dark:bg-[#111B2E] rounded-xl p-4 border border-[#E4EAF2] dark:border-[#22314F] space-y-3">
            <span className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block">नयाँ लेनदेन प्रविष्टि (New Entry):</span>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                placeholder="ग्राहकको नाम"
                value={khataCustomer}
                onChange={(e) => setKhataCustomer(e.target.value)}
                className="bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2.5 px-3 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none"
              />
              <input
                type="number"
                placeholder="रकम रु"
                value={khataAmount}
                onChange={(e) => setKhataAmount(e.target.value)}
                className="bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2.5 px-3 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => setKhataType('udharo')}
                className={`min-h-[40px] rounded-xl text-xs font-bold border transition cursor-pointer ${
                  khataType === 'udharo'
                    ? 'bg-rose-600 text-white border-rose-600'
                    : 'bg-[#F7F9FC] dark:bg-[#17243D] text-[#667085] dark:text-[#94A3B8] border-[#E4EAF2] dark:border-[#22314F]'
                }`}
              >
                उधारो दियो (Due)
              </button>
              <button
                onClick={() => setKhataType('jama')}
                className={`min-h-[40px] rounded-xl text-xs font-bold border transition cursor-pointer ${
                  khataType === 'jama'
                    ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white border-[#155EEF]'
                    : 'bg-[#F7F9FC] dark:bg-[#17243D] text-[#667085] dark:text-[#94A3B8] border-[#E4EAF2] dark:border-[#22314F]'
                }`}
              >
                रकम बुझ्यो (Paid)
              </button>
            </div>
            <button
              onClick={handleAddKhataEntry}
              className="w-full min-h-[42px] bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] text-white rounded-xl font-bold text-xs cursor-pointer"
            >
              खातामा चढाउनुहोस्
            </button>
          </div>

          <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white rounded-xl p-4 border border-[#0E2654] dark:border-[#1E325C] space-y-3">
            <div>
              <span className="text-[11px] text-[#CBD8F5] font-semibold uppercase tracking-wider">उठ्न बाँकी कुल रकम (Net Receivable)</span>
              <div className="text-3xl font-extrabold text-[#FDE68A] mt-0.5 tabular-nums">
                रु {netDue.toLocaleString('en-IN')}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="p-3 bg-white/10 rounded-lg border border-white/15">
                <span className="text-[#CBD8F5] text-[11px]">कुल उधारो</span>
                <p className="font-bold text-[#FCA5A5] text-sm mt-0.5 tabular-nums">रु {totalUdharo.toLocaleString('en-IN')}</p>
              </div>
              <div className="p-3 bg-white/10 rounded-lg border border-white/15">
                <span className="text-[#CBD8F5] text-[11px]">कुल असुली (जम्मा)</span>
                <p className="font-bold text-[#4ADE80] text-sm mt-0.5 tabular-nums">रु {totalJama.toLocaleString('en-IN')}</p>
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-[#111B2E] rounded-xl p-4 border border-[#E4EAF2] dark:border-[#22314F] space-y-2">
            <span className="text-xs font-bold text-[#667085] dark:text-[#94A3B8] block">हालैका खाता रेकर्डहरू:</span>
            <div className="border border-[#E4EAF2] dark:border-[#22314F] rounded-xl overflow-hidden divide-y divide-[#EEF2F7] dark:divide-[#1E2B45]">
              {khataList.map((entry) => (
                <div key={entry.id} className="flex items-center justify-between px-3 py-2.5 bg-white dark:bg-[#111B2E] text-xs">
                  <div>
                    <p className="font-bold text-[#172B4D] dark:text-[#EFF4FB]">{entry.customerName}</p>
                    <p className="text-[11px] text-[#667085] dark:text-[#94A3B8]">{entry.date}</p>
                  </div>
                  <div className="text-right tabular-nums">
                    <span className={`font-bold text-xs ${entry.type === 'udharo' ? 'text-rose-600 dark:text-rose-400' : 'text-[#027A48] dark:text-[#4ADE80]'}`}>
                      {entry.type === 'udharo' ? `+ रु ${entry.amount} उधारो` : `- रु ${entry.amount} जमा`}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Universal Bill Receipt Modal */}
      <ReceiptModal
        isOpen={isReceiptOpen}
        onClose={() => setIsReceiptOpen(false)}
        moduleType="shop"
        title="दुकान तथा किराना क्यास मेमो (Shop Cash Memo)"
        initialCustomerName={customerName}
        totalAmountText={formatCurrency(billGrandTotal, currency, language)}
        initialDiscount={billDiscount}
        items={billItems.map((item) => ({
          label: item.name,
          value: `रु ${item.qty * item.rate}`,
          quantity: item.qty,
          unit: 'थान/pcs',
          rate: item.rate,
          subtotal: item.qty * item.rate,
        }))}
        note="GAULE CALCULATOR 100% Offline Shop System"
        language={language}
      />
    </div>
  );
};
