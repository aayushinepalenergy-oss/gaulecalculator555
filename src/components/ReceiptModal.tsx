/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * UNIVERSAL ADVANCED RECEIPT & BILL MANAGEMENT MODAL
 * Gaule Calculator - Offline Smart Billing, Thermal & PDF Slip Hub
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Printer,
  Share2,
  Copy,
  Check,
  Download,
  Save,
  Search,
  User,
  Phone,
  MapPin,
  Calendar,
  FileText,
  BadgePercent,
  History,
  Store,
  ChevronDown,
  Clock,
  Sparkles,
} from 'lucide-react';
import { playTapSound, playSuccessSound } from '../utils/audio';
import { Language } from '../types';
import {
  translateUserData,
  localizeNumberString,
} from '../utils/universalTranslator';
import { pick5 } from '../utils/i18nHelper';
import { dairyBranding, DairyBrandingProfile, sanitizeDemoMobile } from '../utils/dairyBranding';
import {
  DEFAULT_DAIRY_ADDRESS,
  DEFAULT_DAIRY_MOBILE,
  DEFAULT_DAIRY_PROPRIETOR,
  resolveModuleBillBranding,
} from '../utils/billBrandingResolver';
import { getActiveUserSlipIdentity, isMeaningfulName, UserSlipIdentity } from '../utils/userIdentityHelper';
import {
  UniversalBill,
  BillModuleType,
  BillLineItem,
  PaymentStatusType,
  generateNextBillNumber,
  getFormattedCurrentBSDate,
  saveUniversalBill,
  getAllRegisteredCustomers,
  getCustomerBillsAndHistory,
  formatWhatsAppBillText,
  generateUniversalBillPDF,
} from '../utils/universalReceiptEngine';
import {
  copyTextSafe,
  shareTextNative,
  printElementHtml,
  isBluetoothEscPosAvailable,
  getPairedBluetoothPrinters,
  sendEscPosToBluetoothPrinter,
  PairedBluetoothPrinter,
} from '../utils/androidBridge';
import { buildUniversalReceiptEscPos } from '../utils/thermalEscPosBuilder';
import {
  computeReceiptFinancials,
  normalizeReceiptItems,
} from '../utils/receiptMath';

export interface ReceiptModalProps {
  isOpen: boolean;
  onClose: () => void;
  language: Language;
  
  // Standard simple props (backwards-compatible)
  title?: string;
  totalAmountText?: string;
  items?: Array<{
    label: string;
    value: string | number;
    quantity?: number | string;
    unit?: string;
    rate?: number;
    subtotal?: number;
    details?: string;
    isInfo?: boolean;
  }>;
  note?: string;

  // Advanced Universal Bill Props
  moduleType?: BillModuleType;
  initialCustomerName?: string;
  initialCustomerMobile?: string;
  initialCustomerAddress?: string;
  initialDiscount?: number;
  initialPaidAmount?: number;
  initialPaymentMethod?: 'cash' | 'esewa' | 'khalti' | 'bank' | 'udhar';
  initialBillData?: Partial<UniversalBill>;
  onBillSaved?: (bill: UniversalBill) => void;
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({
  isOpen,
  onClose,
  language,
  title,
  totalAmountText,
  items = [],
  note = '',
  moduleType = 'shop',
  initialCustomerName = '',
  initialCustomerMobile = '',
  initialCustomerAddress = '',
  initialDiscount = 0,
  initialPaidAmount,
  initialPaymentMethod = 'cash',
  initialBillData,
  onBillSaved,
}) => {
  const p = (en: string, hi: string, bho: string, mai: string, ne: string) =>
    pick5(language, { en, hi, bho, mai, ne }, 'ReceiptModal');
  const effectiveTitle = title || p('Bill & Receipt', 'हिसाब बिल एवं रसीद', 'हिसाब बिल आ रसीद', 'हिसाब बिल आ रसीद', 'हिसाब बिल तथा रसिद');
  const [branding, setBranding] = useState<DairyBrandingProfile>(() => dairyBranding.getProfile());
  const moduleBranding = React.useMemo(
    () =>
      resolveModuleBillBranding({
        moduleType,
        branding,
        language,
        title: effectiveTitle,
      }),
    [moduleType, branding, language, effectiveTitle]
  );

  // Active Tab: 'standard' (A4/Invoice) | 'thermal' (58/80mm POS) | 'history' (Customer Ledger)
  const [activeTab, setActiveTab] = useState<'standard' | 'thermal' | 'history'>('standard');
  const [thermalWidth, setThermalWidth] = useState<'58mm' | '80mm'>('58mm');

  // Logged-in User Identity
  const [userIdentity, setUserIdentity] = useState<UserSlipIdentity>(() => getActiveUserSlipIdentity());

  // Customer selection & suggestions
  const [customerName, setCustomerName] = useState(initialCustomerName);
  const [customerMobile, setCustomerMobile] = useState(initialCustomerMobile);
  const [customerAddress, setCustomerAddress] = useState(initialCustomerAddress);
  const [showCustomerDropdown, setShowCustomerDropdown] = useState(false);
  const [customerSearchTerm, setCustomerSearchTerm] = useState('');
  const [allCustomers, setAllCustomers] = useState<Array<{ name: string; mobile: string; address: string; source: string }>>([]);

  // Bill Financial States
  const [billNumber, setBillNumber] = useState('');
  const [dateBS, setDateBS] = useState('');
  const [dateAD, setDateAD] = useState('');
  const [discount, setDiscount] = useState<number>(initialDiscount);
  const [paidAmount, setPaidAmount] = useState<number>(0);
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'esewa' | 'khalti' | 'bank' | 'udhar'>(initialPaymentMethod);
  const [billNotes, setBillNotes] = useState(note);
  const [isSaved, setIsSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [pairedPrinters, setPairedPrinters] = useState<PairedBluetoothPrinter[]>([]);
  const [selectedPrinterAddr, setSelectedPrinterAddr] = useState<string>('');
  const [btStatusMsg, setBtStatusMsg] = useState<string | null>(null);

  const standardPrintRef = useRef<HTMLDivElement>(null);
  const thermalPrintRef = useRef<HTMLDivElement>(null);

  const trData = (s?: string) => translateUserData(s || '', language);
  const trNum = (v: string | number) => localizeNumberString(v, language);
  const rsPrefix = language === 'en' ? 'Rs.' : 'रु';
  const fmtCur = (n: number) => `${rsPrefix} ${trNum((n || 0).toLocaleString())}`;

  // Sync latest branding & customers when modal opens
  useEffect(() => {
    if (!isOpen) return;

    // Load fresh single source branding & user identity
    setBranding(dairyBranding.getProfile());
    setUserIdentity(getActiveUserSlipIdentity());
    const unsubBrand = dairyBranding.subscribe((newBrand) => {
      setBranding(newBrand);
      setUserIdentity(getActiveUserSlipIdentity());
    });

    // Populate registered customers from milk, udhar, byaj, bills
    const custs = getAllRegisteredCustomers(language);
    setAllCustomers(custs);

    // If initialBillData provided (reopening old bill)
    if (initialBillData && initialBillData.id) {
      setBillNumber(initialBillData.billNumber || generateNextBillNumber(moduleType));
      setDateBS(initialBillData.dateBS || getFormattedCurrentBSDate());
      setDateAD(initialBillData.dateAD || new Date().toISOString().split('T')[0]);
      setCustomerName(initialBillData.customerName || '');
      setCustomerMobile(initialBillData.customerMobile || '');
      setCustomerAddress(initialBillData.customerAddress || '');
      setDiscount(initialBillData.discount || 0);
      setPaidAmount(initialBillData.paidAmount || 0);
      setPaymentMethod(initialBillData.paymentMethod || 'cash');
      setBillNotes(initialBillData.notes || '');
      setIsSaved(true);
    } else {
      // New Bill
      setBillNumber(generateNextBillNumber(moduleType));
      setDateBS(getFormattedCurrentBSDate());
      setDateAD(new Date().toISOString().split('T')[0]);
      setCustomerName(initialCustomerName || '');
      setCustomerMobile(initialCustomerMobile || '');
      setCustomerAddress(initialCustomerAddress || '');
      setDiscount(initialDiscount || 0);
      setBillNotes(note || '');
      setIsSaved(false);
    }

    if (isBluetoothEscPosAvailable()) {
      const printers = getPairedBluetoothPrinters();
      setPairedPrinters(printers);
      if (printers.length > 0 && !selectedPrinterAddr) {
        setSelectedPrinterAddr(printers[0].address);
      }
    }

    const onHardwareBack = (ev: Event) => {
      ev.preventDefault();
      onClose();
    };
    window.addEventListener('ghaule-hardware-back', onHardwareBack);

    return () => {
      unsubBrand();
      window.removeEventListener('ghaule-hardware-back', onHardwareBack);
    };
  }, [isOpen, moduleType, initialCustomerName, initialCustomerMobile, initialCustomerAddress, initialDiscount, note, initialBillData, language, onClose, selectedPrinterAddr]);

  // Construct Line Items (never parsing dates, percentages, or non-currency text into fake rupees)
  const lineItems: BillLineItem[] = React.useMemo(() => {
    if (initialBillData?.items && initialBillData.items.length > 0) {
      return initialBillData.items;
    }
    return normalizeReceiptItems(items, effectiveTitle, totalAmountText);
  }, [items, initialBillData, effectiveTitle, totalAmountText]);

  // Compute accurate Subtotal and Grand Total (supports info-only History bills via totalAmountText)
  const baseFinancials = React.useMemo(
    () =>
      computeReceiptFinancials({
        lineItems,
        explicitSubtotal: initialBillData?.subtotal,
        totalAmountText,
        discount,
        paidAmount:
          initialPaidAmount !== undefined
            ? initialPaidAmount
            : initialBillData?.paidAmount,
      }),
    [lineItems, initialBillData, totalAmountText, discount, initialPaidAmount]
  );

  const subtotal = baseFinancials.subtotal;
  const totalAmount = baseFinancials.totalAmount;

  // Initialize paid amount when bill opens or total updates
  useEffect(() => {
    if (initialPaidAmount !== undefined) {
      setPaidAmount(initialPaidAmount);
    } else if (initialBillData?.paidAmount !== undefined) {
      setPaidAmount(initialBillData.paidAmount);
    } else {
      setPaidAmount(totalAmount);
    }
  }, [totalAmount, initialPaidAmount, initialBillData]);

  const liveFinancials = React.useMemo(
    () =>
      computeReceiptFinancials({
        lineItems,
        explicitSubtotal: subtotal,
        totalAmountText,
        discount,
        paidAmount,
      }),
    [lineItems, subtotal, totalAmountText, discount, paidAmount]
  );

  const remainingDue = liveFinancials.remainingDue;
  const advanceAmount = liveFinancials.advanceAmount;
  const paymentStatus: PaymentStatusType = liveFinancials.paymentStatus;

  // Build the live UniversalBill Object
  const currentBill: UniversalBill = React.useMemo(() => {
    const defaultCustomer = p('General Customer', 'सामान्य ग्राहक', 'साधारण ग्राहक', 'सामान्य ग्राहक', 'साधारण ग्राहक');
    return {
      id: initialBillData?.id || `BILL-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      billNumber: billNumber || `GH-83-1001`,
      moduleType,
      moduleTitle: effectiveTitle,
      customerName: customerName.trim() || defaultCustomer,
      customerMobile: customerMobile.trim(),
      customerAddress: customerAddress.trim(),
      dateAD: dateAD || new Date().toISOString().split('T')[0],
      dateBS: dateBS || getFormattedCurrentBSDate(),
      createdAt: initialBillData?.createdAt || Date.now(),
      items: lineItems,
      subtotal,
      discount,
      totalAmount,
      paidAmount,
      remainingDue,
      advanceAmount,
      paymentStatus,
      paymentMethod,
      branding,
      issuerProfile:
        initialBillData?.issuerProfile ||
        (userIdentity.name || userIdentity.phoneNumber || userIdentity.address || userIdentity.photoURL
          ? {
              name: userIdentity.name,
              phoneNumber: userIdentity.phoneNumber || undefined,
              address: userIdentity.address || undefined,
              photoURL: userIdentity.photoURL || undefined,
              is100Verified: userIdentity.is100Verified,
            }
          : undefined),
      notes: billNotes,
    };
  }, [
    initialBillData,
    billNumber,
    moduleType,
    effectiveTitle,
    customerName,
    customerMobile,
    customerAddress,
    dateAD,
    dateBS,
    lineItems,
    subtotal,
    discount,
    totalAmount,
    paidAmount,
    remainingDue,
    advanceAmount,
    paymentStatus,
    paymentMethod,
    branding,
    userIdentity,
    billNotes,
  ]);

  const milkSummary = React.useMemo(() => {
    if (moduleType !== 'milk') return null;
    const primaryMilkItem = lineItems.find(
      (it) =>
        !it.isInfo &&
        typeof it.quantity === 'number' &&
        Number.isFinite(it.quantity) &&
        /lit|ltr|l\b/i.test(it.unit || '')
    );
    if (!primaryMilkItem) return null;
    const totalMilkL = Number(primaryMilkItem.quantity) || 0;
    const milkRate = Number(primaryMilkItem.rate) || 0;
    const remainingMilkL =
      milkRate > 0 && remainingDue > 0 ? +(remainingDue / milkRate).toFixed(2) : 0;
    const advanceMilkL =
      milkRate > 0 && advanceAmount > 0 ? +(advanceAmount / milkRate).toFixed(2) : 0;
    const paidMilkL =
      milkRate > 0 && paidAmount > 0
        ? +(Math.min(paidAmount, totalAmount) / milkRate).toFixed(2)
        : 0;
    return {
      totalMilkL,
      milkRate,
      remainingMilkL,
      advanceMilkL,
      paidMilkL,
    };
  }, [moduleType, lineItems, remainingDue, advanceAmount, paidAmount, totalAmount]);

  // Customer previous history ledger summary
  const customerHistory = React.useMemo(() => {
    if (!customerName.trim()) return null;
    return getCustomerBillsAndHistory(customerName.trim());
  }, [customerName, isSaved]);

  if (!isOpen) return null;

  // Filtered customer suggestions
  const filteredCustomers = allCustomers.filter((c) => {
    if (!customerSearchTerm.trim()) return true;
    const term = customerSearchTerm.toLowerCase();
    return c.name.toLowerCase().includes(term) || c.mobile.includes(term) || c.address.toLowerCase().includes(term);
  });

  // Action Handlers
  const handleSaveBill = () => {
    playSuccessSound();
    saveUniversalBill(currentBill);
    setIsSaved(true);
    if (onBillSaved) onBillSaved(currentBill);
  };

  const getLocalizedShareText = () => {
    return formatWhatsAppBillText(currentBill, language);
  };

  const handleCopySlip = async () => {
    playTapSound();
    const text = getLocalizedShareText();
    const ok = await copyTextSafe(text);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleWhatsAppShare = () => {
    playTapSound();
    // Auto-save raw bill on share
    saveUniversalBill(currentBill);
    setIsSaved(true);

    const shareText = getLocalizedShareText();
    void shareTextNative(`Bill #${currentBill.billNumber}`, shareText).then(async (shared) => {
      if (!shared) {
        const ok = await copyTextSafe(shareText);
        if (ok) {
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        }
      }
    });
  };

  const handleDownloadPDF = () => {
    playTapSound();
    saveUniversalBill(currentBill);
    setIsSaved(true);
    generateUniversalBillPDF(currentBill);
  };

  const handlePrint = () => {
    playTapSound();
    saveUniversalBill(currentBill);
    setIsSaved(true);
    const targetNode =
      activeTab === 'thermal' ? thermalPrintRef.current : standardPrintRef.current;
    printElementHtml(targetNode, `${moduleBranding.jobTitlePrefix} #${currentBill.billNumber}`);
  };

  const handleBluetoothEscPosPrint = () => {
    playTapSound();
    saveUniversalBill(currentBill);
    setIsSaved(true);
    if (!isBluetoothEscPosAvailable()) {
      setBtStatusMsg(
        p(
          'Bluetooth ESC/POS printing works inside the Android APK. Using system print fallback.',
          'ब्लूटूथ ESC/POS प्रिंटिंग Android APK में काम करती है। सिस्टम प्रिंट उपयोग हो रहा है।',
          'ब्लूटूथ ESC/POS प्रिंटिंग Android APK में काम करेला। सिस्टम प्रिंट खुल रहल बा।',
          'ब्लूटूथ ESC/POS प्रिंटिंग Android APK मे काज करैत अछि। सिस्टम प्रिंट उपयोग हो रहल अछि।',
          'ब्लुटुथ ESC/POS प्रिन्ट Android APK मा चल्छ। सिस्टम प्रिन्ट खुल्दैछ।'
        )
      );
      printElementHtml(thermalPrintRef.current, `${moduleBranding.jobTitlePrefix} Thermal #${currentBill.billNumber}`);
      return;
    }
    const bytes = buildUniversalReceiptEscPos(currentBill, branding, thermalWidth);
    const res = sendEscPosToBluetoothPrinter(bytes, selectedPrinterAddr || undefined);
    setBtStatusMsg(res.message);
  };

  const handleSelectCustomer = (c: { name: string; mobile: string; address: string }) => {
    playTapSound();
    setCustomerName(c.name);
    if (c.mobile) setCustomerMobile(c.mobile);
    if (c.address) setCustomerAddress(c.address);
    setShowCustomerDropdown(false);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-2 sm:p-4 overflow-y-auto">
      <div className="relative w-full max-w-2xl bg-white dark:bg-[#111B2E] rounded-2xl shadow-2xl overflow-hidden border border-[#E4EAF2] dark:border-[#22314F] flex flex-col max-h-[95vh] my-auto text-[#172B4D] dark:text-[#EFF4FB]">
        
        {/* Top Header Bar */}
        <div className="px-4 py-3.5 bg-[#12316B] dark:bg-[#0F1B33] text-white flex items-center justify-between select-none border-b border-[#0E2654] dark:border-[#1E325C]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center">
              <FileText className="w-4 h-4 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-extrabold text-sm text-white tracking-wide">
                  {language === 'en'
                    ? 'Universal Receipt & Bill Hub'
                    : language === 'hi'
                    ? 'यूनिवर्सल बिल एवं रसीद प्रणाली'
                    : language === 'bho'
                    ? 'यूनिवर्सल बिल आ रसीद सिस्टम'
                    : language === 'mai'
                    ? 'यूनिवर्सल बिल आ रसीद प्रणाली'
                    : 'युनिभर्सल बिल तथा रसिद प्रणाली'}
                </h3>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-white/15 text-[#DBEAFE] border border-white/20 tabular-nums">
                  #{trNum(currentBill.billNumber)}
                </span>
              </div>
              <p className="text-[11px] text-[#CBD8F5] truncate max-w-[260px] sm:max-w-md">
                {trData(moduleBranding.centerTitle)} • {trData(effectiveTitle)}
              </p>
            </div>
          </div>

          <button
            onClick={() => {
              playTapSound();
              onClose();
            }}
            className="p-2 rounded-lg bg-white/10 hover:bg-white/20 active:scale-95 text-white transition cursor-pointer"
            title={p('Close', 'बंद करें', 'बंद करीं', 'बन्द करू', 'बन्द गर्नुहोस्')}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Navigation Strip */}
        <div className="bg-[#EEF2F7] dark:bg-[#17243D] border-b border-[#E4EAF2] dark:border-[#22314F] px-3 py-1.5 flex items-center justify-between gap-2 flex-wrap select-none">
          <div className="flex items-center gap-1">
            <button
              onClick={() => {
                playTapSound();
                setActiveTab('standard');
              }}
              className={`py-1.5 px-3 min-h-[36px] rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'standard'
                  ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white'
                  : 'bg-white dark:bg-[#111B2E] text-[#667085] dark:text-[#94A3B8] hover:bg-[#F7F9FC] dark:hover:bg-[#1E2E4E] border border-[#E4EAF2] dark:border-[#22314F]'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>
                {language === 'en'
                  ? 'Standard Invoice'
                  : language === 'hi'
                  ? 'स्टैंडर्ड बिल (A4/Invoice)'
                  : language === 'bho'
                  ? 'स्टैंडर्ड बिल (A4/Invoice)'
                  : language === 'mai'
                  ? 'स्टैंडर्ड बिल (A4/Invoice)'
                  : 'स्ट्यान्डर्ड बिल (A4/Invoice)'}
              </span>
            </button>

            <button
              onClick={() => {
                playTapSound();
                setActiveTab('thermal');
              }}
              className={`py-1.5 px-3 min-h-[36px] rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'thermal'
                  ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white'
                  : 'bg-white dark:bg-[#111B2E] text-[#667085] dark:text-[#94A3B8] hover:bg-[#F7F9FC] dark:hover:bg-[#1E2E4E] border border-[#E4EAF2] dark:border-[#22314F]'
              }`}
            >
              <Printer className="w-3.5 h-3.5" />
              <span>
                {language === 'en'
                  ? 'Thermal Slip'
                  : language === 'hi'
                  ? 'थर्मल रसीद (58/80mm)'
                  : language === 'bho'
                  ? 'थर्मल रसीद (58/80mm)'
                  : language === 'mai'
                  ? 'थर्मल रसीद (58/80mm)'
                  : 'थर्मल रसिद (58/80mm)'}
              </span>
            </button>

          </div>

          {activeTab === 'thermal' && (
            <div className="flex items-center gap-1 bg-white dark:bg-[#111B2E] p-0.5 rounded-lg border border-[#E4EAF2] dark:border-[#22314F] text-[10px] font-bold">
              <button
                onClick={() => setThermalWidth('58mm')}
                className={`px-2 py-1 rounded cursor-pointer ${thermalWidth === '58mm' ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white' : 'text-[#667085] dark:text-[#94A3B8]'}`}
              >
                58mm
              </button>
              <button
                onClick={() => setThermalWidth('80mm')}
                className={`px-2 py-1 rounded cursor-pointer ${thermalWidth === '80mm' ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white' : 'text-[#667085] dark:text-[#94A3B8]'}`}
              >
                80mm
              </button>
            </div>
          )}
        </div>

        {/* Modal Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-4 bg-[#F7F9FC] dark:bg-[#0B1220] space-y-3.5">

          {/* TAB 1: STANDARD A4/INVOICE VIEW (Crisp white paper preview for printing) */}
          {activeTab === 'standard' && (
            <div
              ref={standardPrintRef}
              className="bg-white p-4 sm:p-6 rounded-xl border border-[#E4EAF2] shadow-xs space-y-4 font-sans text-slate-800"
            >
              
              {/* Official Module-Aware Branding Header */}
              {(() => {
                const hasCustomAddress =
                  moduleBranding.shouldShowCustomShopMeta &&
                  Boolean(branding.address?.trim()) &&
                  branding.address !== DEFAULT_DAIRY_ADDRESS;
                const cleanBrandMobile = sanitizeDemoMobile(branding.mobile);
                const hasCustomMobile =
                  moduleBranding.shouldShowCustomShopMeta &&
                  Boolean(cleanBrandMobile) &&
                  cleanBrandMobile !== DEFAULT_DAIRY_MOBILE;
                const hasCustomProp =
                  moduleBranding.shouldShowCustomShopMeta &&
                  Boolean(branding.proprietorName?.trim()) &&
                  branding.proprietorName !== DEFAULT_DAIRY_PROPRIETOR;
                const hasCustomPan =
                  moduleBranding.shouldShowCustomShopMeta && Boolean(branding.panVatNumber?.trim());

                return (
                  <div className="text-center pb-3.5 border-b-2 border-[#12316B] space-y-2 bg-gradient-to-b from-[#F7F9FC] to-white px-3 pt-3 rounded-t-xl">
                    <div className="flex items-center justify-center gap-1.5 text-[10px] font-extrabold tracking-[0.2em] text-[#155EEF] uppercase">
                      <span>GAULE CALCULATOR</span>
                      <span aria-hidden="true">•</span>
                      <span>गाउँले क्याल्कुलेटर</span>
                    </div>

                    <div className="space-y-0.5">
                      <div className="flex items-center justify-center gap-1.5">
                        <Store className="w-4 h-4 text-[#12316B] shrink-0" />
                        <h2 className="text-base sm:text-lg font-black text-[#12316B] tracking-wide uppercase leading-snug">
                          {trData(moduleBranding.centerTitle)}
                        </h2>
                      </div>
                      <p className="text-[11px] font-semibold text-slate-600 italic">
                        {trData(moduleBranding.tagline)}
                      </p>
                    </div>

                    <div className="pt-0.5">
                      <span className="inline-block px-3.5 py-1 bg-[#12316B] text-white text-[11px] font-black tracking-wider uppercase rounded-md shadow-xs">
                        {trData(moduleBranding.billHeading)}
                      </span>
                    </div>

                    {(hasCustomAddress || hasCustomMobile || hasCustomProp || hasCustomPan) && (
                      <div className="text-[11px] text-slate-600 flex flex-wrap justify-center gap-x-3 gap-y-0.5 font-medium pt-0.5 tabular-nums">
                        {hasCustomAddress && <span>{trData(branding.address)}</span>}
                        {hasCustomMobile && <span>{p('Phone', 'फ़ोन', 'फोन', 'फोन', 'फोन')}: {trNum(branding.mobile)}</span>}
                        {hasCustomProp && (
                          <span>
                            {p('Prop.', 'प्रो.', 'प्रो.', 'प्रो.', 'प्रो.')}:{' '}
                            {trData(branding.proprietorName)}
                          </span>
                        )}
                        {hasCustomPan && (
                          <span>PAN/VAT: {trNum(branding.panVatNumber || '')}</span>
                        )}
                      </div>
                    )}

                    {/* User Verified Identity Stamp (Photo, Name, Phone, Address) */}
                    {(userIdentity.photoURL || isMeaningfulName(userIdentity.name) || userIdentity.phoneNumber || userIdentity.address) && (
                      <div className="mt-1.5 pt-2 border-t border-slate-200 flex items-center justify-center gap-2.5 text-left">
                        {userIdentity.photoURL && (
                          <img
                            src={userIdentity.photoURL}
                            alt={userIdentity.name || 'User'}
                            className="w-9 h-9 rounded-full object-cover border border-[#155EEF] shrink-0"
                          />
                        )}
                        <div className="text-[11px] leading-snug text-slate-700">
                          {userIdentity.name && (
                            <p className="font-extrabold text-slate-900 flex items-center gap-1">
                              <span>{userIdentity.name}</span>
                              {userIdentity.is100Verified && (
                                <span className="text-[9px] font-black px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-800">
                                  100% Verify ✓
                                </span>
                              )}
                            </p>
                          )}
                          <div className="flex flex-wrap gap-x-2.5 text-[10px] text-slate-600 tabular-nums">
                            {userIdentity.phoneNumber && (
                              <span>{p('Phone', 'फ़ोन', 'फोन', 'फोन', 'फोन')}: {trNum(userIdentity.phoneNumber)}</span>
                            )}
                            {userIdentity.address && (
                              <span>{p('Address', 'पता', 'पता', 'पता', 'ठेगाना')}: {trData(userIdentity.address)}</span>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Bill & Customer Metadata Row */}
              <div className="grid grid-cols-2 text-xs gap-3 bg-[#F7F9FC] p-3 rounded-xl border border-[#E4EAF2]">
                <div className="space-y-0.5">
                  <p className="text-[10px] font-bold text-slate-500 uppercase">
                    {p('Bill To', 'ग्राहक विवरण (Bill To)', 'ग्राहक विवरण (Bill To)', 'ग्राहक विवरण (Bill To)', 'ग्राहक विवरण (Bill To)')}
                  </p>
                  <p className="font-extrabold text-slate-900 text-sm">{trData(currentBill.customerName)}</p>
                  {currentBill.customerMobile && <p className="text-slate-600 tabular-nums">{p('Phone', 'फ़ोन', 'फोन', 'फोन', 'फोन')}: {trNum(currentBill.customerMobile)}</p>}
                  {currentBill.customerAddress && <p className="text-slate-600">{p('Address', 'पता', 'पता', 'पता', 'ठेगाना')}: {trData(currentBill.customerAddress)}</p>}
                </div>

                <div className="space-y-0.5 text-right tabular-nums">
                  <p className="text-[10px] font-bold text-slate-500 uppercase">
                    {p('Invoice Meta', 'बिल जानकारी (Invoice Meta)', 'बिल जानकारी (Invoice Meta)', 'बिल जानकारी (Invoice Meta)', 'बिल जानकारी (Invoice Meta)')}
                  </p>
                  <p className="font-extrabold text-[#155EEF]">{p('Bill No', 'बिल नं.', 'बिल नं.', 'बिल नं.', 'बिल नं')}: #{trNum(currentBill.billNumber)}</p>
                  <p className="text-slate-600">{p('Date (BS)', 'तिथि (BS)', 'तारीख (BS)', 'तिथि (BS)', 'मिति (BS)')}: {trData(currentBill.dateBS)}</p>
                  <p className="text-slate-500 text-[10px]">Date (AD): {trNum(currentBill.dateAD)}</p>
                </div>
              </div>

              {/* Items Table */}
              <div className="border border-slate-200 rounded-xl overflow-x-auto">
                <table className="w-full text-[11px] sm:text-xs text-left">
                  <thead className="bg-slate-100 text-slate-700 font-extrabold border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-2 text-center w-8">{p('S.N.', 'क्र.', 'क्र.', 'क्र.', 'क्र.')}</th>
                      <th className="py-2 px-2">{p('Description', 'विवरण', 'विवरण', 'विवरण', 'विवरण')}</th>
                      <th className="py-2 px-2 text-center whitespace-nowrap">{p('Qty', 'मात्रा', 'मात्रा', 'मात्रा', 'मात्रा')}</th>
                      <th className="py-2 px-2 text-right whitespace-nowrap">{p('Rate', 'दर', 'दर', 'दर', 'दर')}</th>
                      <th className="py-2 px-2 text-right whitespace-nowrap">{p('Total', 'रकम', 'रकम', 'रकम', 'रकम')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {currentBill.items.map((it, idx) => (
                      <tr key={idx} className="hover:bg-slate-50/80">
                        <td className="py-2 px-2 text-center text-slate-500 tabular-nums">{trNum(idx + 1)}</td>
                        <td className="py-2 px-2 font-bold text-slate-900">
                          <div>{trData(it.description)}</div>
                          {it.details && <div className="text-[10px] text-slate-500 font-normal leading-snug">{trData(it.details)}</div>}
                        </td>
                        <td className="py-2 px-2 text-center text-slate-700 font-medium whitespace-nowrap tabular-nums">
                          {typeof it.quantity === 'number' || (typeof it.quantity === 'string' && it.quantity.trim() !== '')
                            ? `${trNum(it.quantity)} ${it.unit ? trData(it.unit) : ''}`.trim()
                            : '-'}
                        </td>
                        <td className="py-2 px-2 text-right text-slate-700 font-medium whitespace-nowrap tabular-nums">
                          {it.rate ? fmtCur(it.rate) : '-'}
                        </td>
                        <td className="py-2 px-2 text-right font-black text-slate-900 whitespace-nowrap tabular-nums">
                          {it.isInfo ? (it.displayValue ? trData(it.displayValue) : '-') : fmtCur(it.subtotal)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {/* Paid / Remaining Due / Advance / Milk Balance Breakdown Inside Items Table */}
                <div className="border-t border-slate-200 bg-[#F7F9FC] p-2.5 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] tabular-nums">
                  <div className="rounded-lg bg-white border border-emerald-200 px-2.5 py-1.5">
                    <span className="block text-[10px] font-semibold text-emerald-700">
                      {p('Paid Amount', 'दिया गया पैसा', 'दिहल पैसा', 'देल गेल पैसा', 'बुझाएको पैसा')}
                    </span>
                    <span className="block font-black text-emerald-800 text-xs mt-0.5">
                      {fmtCur(currentBill.paidAmount)}
                    </span>
                  </div>

                  <div className={`rounded-lg bg-white border px-2.5 py-1.5 ${currentBill.remainingDue > 0 ? 'border-rose-200' : 'border-slate-200'}`}>
                    <span className={`block text-[10px] font-semibold ${currentBill.remainingDue > 0 ? 'text-rose-700' : 'text-slate-600'}`}>
                      {p('Remaining Due', 'बाकी पैसा', 'बाकी पैसा', 'बाकी पैसा', 'बाँकी पैसा')}
                    </span>
                    <span className={`block font-black text-xs mt-0.5 ${currentBill.remainingDue > 0 ? 'text-rose-700' : 'text-slate-800'}`}>
                      {fmtCur(currentBill.remainingDue)}
                    </span>
                  </div>

                  <div className={`rounded-lg bg-white border px-2.5 py-1.5 ${advanceAmount > 0 ? 'border-blue-200' : 'border-slate-200'}`}>
                    <span className={`block text-[10px] font-semibold ${advanceAmount > 0 ? 'text-[#155EEF]' : 'text-slate-600'}`}>
                      {p('Advance', 'एडवांस', 'एडवांस', 'एडवांस', 'एडभान्स')}
                    </span>
                    <span className={`block font-black text-xs mt-0.5 ${advanceAmount > 0 ? 'text-[#155EEF]' : 'text-slate-800'}`}>
                      {fmtCur(advanceAmount)}
                    </span>
                  </div>

                  {milkSummary ? (
                    <div className="rounded-lg bg-white border border-amber-200 px-2.5 py-1.5">
                      <span className="block text-[10px] font-semibold text-amber-800">
                        {advanceAmount > 0
                          ? p('Total / Adv. Milk', 'कुल / एडवांस दूध', 'कुल / एडवांस दूध', 'कुल / एडवांस दूध', 'कुल / एडभान्स दुध')
                          : p('Total / Due Milk', 'कुल / बाकी दूध', 'कुल / बाकी दूध', 'कुल / बाकी दूध', 'कुल / बाँकी दुध')}
                      </span>
                      <span className="block font-black text-slate-900 text-xs mt-0.5">
                        {trNum(milkSummary.totalMilkL)} L /{' '}
                        <span className={advanceAmount > 0 ? 'text-[#155EEF]' : milkSummary.remainingMilkL > 0 ? 'text-rose-700' : 'text-emerald-700'}>
                          {advanceAmount > 0
                            ? `+${trNum(milkSummary.advanceMilkL)} L`
                            : `${trNum(milkSummary.remainingMilkL)} L`}
                        </span>
                      </span>
                    </div>
                  ) : (
                    <div className="rounded-lg bg-white border border-slate-200 px-2.5 py-1.5">
                      <span className="block text-[10px] font-semibold text-slate-600">
                        {p('Total Bill', 'कुल बिल', 'कुल बिल', 'कुल बिल', 'कुल बिल')}
                      </span>
                      <span className="block font-black text-slate-900 text-xs mt-0.5">
                        {fmtCur(currentBill.totalAmount)}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Calculation Summary Block */}
              <div className="flex flex-col sm:flex-row justify-between items-start gap-4 pt-2">
                <div className="space-y-1.5 text-xs text-slate-600 max-w-xs">
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold">{p('Payment Status', 'भुगतान स्थिति', 'भुगतान स्थिति', 'भुगतान स्थिति', 'भुक्तानी स्थिति')}:</span>
                    <span
                      className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                        paymentStatus === 'PAID'
                          ? 'bg-emerald-100 text-emerald-800'
                          : paymentStatus === 'PARTIAL'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-rose-100 text-rose-800'
                      }`}
                    >
                      {paymentStatus === 'PAID'
                        ? p('Paid in Full', 'पूर्ण चुकता', 'पूरा चुकता', 'पूर्ण चुकता', 'पूर्ण चुक्ता')
                        : paymentStatus === 'PARTIAL'
                        ? p('Partial Payment', 'आंशिक भुगतान', 'आंशिक भुगतान', 'आंशिक भुगतान', 'आंशिक भुक्तानी')
                        : p('Due', 'बाकी (DUE)', 'बाकी (DUE)', 'बाकी (DUE)', 'बाँकी (DUE)')}
                    </span>
                  </div>
                  {currentBill.notes && (
                    <p className="text-[11px] italic bg-slate-50 p-2 rounded-lg border border-slate-200">
                      {p('Note', 'नोट', 'नोट', 'नोट', 'नोट')}: {trData(currentBill.notes)}
                    </p>
                  )}
                  <p className="text-[11px] text-slate-500">
                    {p('Thank you for choosing our service! Visit again 🙏', 'हमारी सेवा चुनने के लिए हार्दिक धन्यवाद! फिर पधारें 🙏', 'हमार सेवा चुने खातिर हार्दिक धन्यवाद! फेर आईं 🙏', 'हमर सेवा चुनबाक लेल हार्दिक धन्यवाद! फेर आउ 🙏', 'हाम्रो सेवा रोज्नुभएकोमा हार्दिक धन्यवाद! फेरि पाल्नुहोला 🙏')}
                  </p>
                </div>

                <div className="w-full sm:w-64 bg-slate-50 p-3 rounded-xl border border-slate-200 text-xs space-y-1.5 font-medium">
                  <div className="flex justify-between text-slate-600">
                    <span>{p('Subtotal', 'उप-कुल (Subtotal)', 'उप-कुल (Subtotal)', 'उप-कुल (Subtotal)', 'उप-कुल (Subtotal)')}:</span>
                    <span className="font-bold text-slate-900">{fmtCur(currentBill.subtotal)}</span>
                  </div>
                  {currentBill.discount > 0 && (
                    <div className="flex justify-between text-emerald-600">
                      <span>{p('Discount', 'छूट (Discount)', 'छूट (Discount)', 'छूट (Discount)', 'छुट (Discount)')}:</span>
                      <span className="font-bold">- {fmtCur(currentBill.discount)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-sm font-black text-slate-900 border-t border-dashed border-slate-300 pt-1.5 tabular-nums">
                    <span>{p('Grand Total', 'कुल योग (Total)', 'कुल जोड़ (Total)', 'कुल जोड़ (Total)', 'कुल जम्मा (Total)')}:</span>
                    <span className="text-[#155EEF]">{fmtCur(currentBill.totalAmount)}</span>
                  </div>
                  <div className="flex justify-between text-slate-700 border-t border-slate-200 pt-1">
                    <span>{p('Paid', 'भुगतान किया (Paid)', 'दिहल रकम (Paid)', 'देने रकम (Paid)', 'बुझाएको (Paid)')}:</span>
                    <span className="font-bold text-emerald-700">{fmtCur(currentBill.paidAmount)}</span>
                  </div>
                  <div className="flex justify-between text-xs font-black border-t border-dashed border-slate-300 pt-1">
                    <span>{p('Due Amount', 'बाकी राशि (Due)', 'बाकी रकम (Due)', 'बाकी रकम (Due)', 'बाँकी रकम (Due)')}:</span>
                    <span className={currentBill.remainingDue > 0 ? 'text-rose-600 font-black' : 'text-slate-700'}>
                      {fmtCur(currentBill.remainingDue)}
                    </span>
                  </div>
                  <div className="flex justify-between text-xs font-bold border-t border-slate-200 pt-1">
                    <span>{p('Advance', 'एडवांस (Advance)', 'एडवांस (Advance)', 'एडवांस (Advance)', 'एडभान्स (Advance)')}:</span>
                    <span className={advanceAmount > 0 ? 'text-[#155EEF] font-black' : 'text-slate-600'}>
                      {fmtCur(advanceAmount)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Signature Line */}
              <div className="pt-6 flex justify-between items-end text-xs text-slate-600 border-t border-dashed border-slate-300">
                <div>
                  <p className="text-[10px] font-semibold text-slate-500">Gaule Calculator • {moduleBranding.jobTitlePrefix}</p>
                  <p className="text-[10px] text-slate-400">100% Verified Computation</p>
                </div>
                <div className="text-center">
                  <div className="w-36 border-b border-slate-400 mb-1" />
                  <p className="font-bold text-slate-800">
                    {trData(moduleBranding.signLabel)}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: THERMAL PRINT 58mm / 80mm VIEW */}
          {activeTab === 'thermal' && (
            <div className="space-y-2.5">
              {/* Bluetooth ESC/POS Printer Bar (58mm & 80mm) */}
              <div className="bg-white dark:bg-[#111B2E] p-2.5 rounded-xl border border-[#E4EAF2] dark:border-[#22314F] flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 flex-1 min-w-[160px]">
                  <span className="font-bold text-[#172B4D] dark:text-[#EFF4FB] whitespace-nowrap">Bluetooth ESC/POS:</span>
                  {pairedPrinters.length > 0 ? (
                    <select
                      value={selectedPrinterAddr}
                      onChange={(e) => setSelectedPrinterAddr(e.target.value)}
                      className="flex-1 bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] rounded-lg px-2 py-1 text-[11px] font-semibold text-[#172B4D] dark:text-[#EFF4FB]"
                    >
                      {pairedPrinters.map((pr) => (
                        <option key={pr.address} value={pr.address}>
                          {pr.name} ({pr.address})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="text-[11px] text-[#667085] dark:text-[#94A3B8]">
                      {isBluetoothEscPosAvailable()
                        ? p('No paired Bluetooth printer found', 'कोई पेयर प्रिंटर नहीं मिला', 'कवनो पेयर प्रिंटर ना मिलल', 'कोनो पेयर प्रिंटर नहि भेटल', 'पेयर गरिएको ब्लुटुथ प्रिन्टर भेटिएन')
                        : `${thermalWidth} POS`}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleBluetoothEscPosPrint}
                  className="px-3 py-1.5 min-h-[34px] rounded-lg bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] dark:hover:bg-[#1D4ED8] text-white font-bold text-[11px] flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>{`ESC/POS Print (${thermalWidth})`}</span>
                </button>
              </div>
              {btStatusMsg && (
                <div className="px-3 py-2 rounded-lg bg-[#EFF4FF] dark:bg-[#162B52] border border-[#C7D7FE] dark:border-[#23417A] text-[#155EEF] dark:text-[#93C5FD] text-[11px] font-semibold">
                  {btStatusMsg}
                </div>
              )}

              <div className="flex justify-center p-2.5 bg-[#EEF2F7] dark:bg-[#17243D] rounded-xl">
              <div
                ref={thermalPrintRef}
                style={{ width: thermalWidth === '58mm' ? '280px' : '360px' }}
                className="bg-white p-4 rounded-xl shadow-md border border-slate-300 font-mono text-[11px] text-slate-900 leading-tight space-y-2 select-text"
              >
                {/* Thermal Header */}
                <div className="text-center space-y-0.5">
                  {userIdentity.photoURL && (
                    <div className="flex justify-center mb-1">
                      <img
                        src={userIdentity.photoURL}
                        alt={userIdentity.name || 'User'}
                        className="w-10 h-10 rounded-full object-cover border border-slate-700"
                      />
                    </div>
                  )}
                  <h3 className="font-black text-sm uppercase tracking-wider">{trData(moduleBranding.centerTitle)}</h3>
                  <p className="text-[10px] italic">"{trData(moduleBranding.tagline)}"</p>
                  <p className="text-[10px] font-bold uppercase tracking-wide">[{trData(moduleBranding.billHeading)}]</p>
                  {isMeaningfulName(userIdentity.name) && (
                    <p className="text-[10px] font-bold">
                      {userIdentity.name} {userIdentity.is100Verified ? '[100% Verify ✓]' : ''}
                    </p>
                  )}
                  {(userIdentity.address || (moduleBranding.shouldShowCustomShopMeta && branding.address && branding.address !== DEFAULT_DAIRY_ADDRESS)) && (
                    <p className="text-[10px]">{trData(userIdentity.address || branding.address)}</p>
                  )}
                  {(sanitizeDemoMobile(userIdentity.phoneNumber) || (moduleBranding.shouldShowCustomShopMeta && sanitizeDemoMobile(branding.mobile) && sanitizeDemoMobile(branding.mobile) !== DEFAULT_DAIRY_MOBILE)) && (
                    <p className="text-[10px]">{p('Phone', 'फ़ोन', 'फोन', 'फोन', 'फोन')}: {trNum(sanitizeDemoMobile(userIdentity.phoneNumber) || sanitizeDemoMobile(branding.mobile))}</p>
                  )}
                  {moduleBranding.shouldShowCustomShopMeta && branding.panVatNumber && (
                    <p className="text-[10px] font-bold">PAN: {trNum(branding.panVatNumber)}</p>
                  )}
                </div>

                <div className="border-t border-dashed border-slate-400 my-1.5" />

                <div className="flex justify-between text-[10px]">
                  <span>{p('Bill No', 'बिल नं.', 'बिल नं.', 'बिल नं.', 'बिल नं')}: #{trNum(currentBill.billNumber)}</span>
                  <span>{trData(currentBill.dateBS)}</span>
                </div>
                <div className="text-[10px]">
                  <span>{p('Customer', 'ग्राहक', 'ग्राहक', 'ग्राहक', 'ग्राहक')}: <strong>{trData(currentBill.customerName)}</strong></span>
                  {currentBill.customerMobile && <span> ({trNum(currentBill.customerMobile)})</span>}
                </div>
                {currentBill.customerAddress && (
                  <div className="text-[10px] text-slate-600">{p('Address', 'पता', 'पता', 'पता', 'ठेगाना')}: {trData(currentBill.customerAddress)}</div>
                )}

                <div className="border-t border-dashed border-slate-400 my-1.5" />

                {/* Items */}
                <div className="space-y-1">
                  <div className="flex justify-between font-bold border-b border-slate-300 pb-0.5 text-[10px]">
                    <span className="w-1/2">{p('Item', 'विवरण', 'विवरण', 'विवरण', 'विवरण')}</span>
                    <span className="w-1/4 text-center">{p('Qty', 'मात्रा', 'मात्रा', 'मात्रा', 'मात्रा')}</span>
                    <span className="w-1/4 text-right">{p('Amt', 'राशि', 'रकम', 'राशि', 'रकम')}</span>
                  </div>
                  {currentBill.items.map((it, idx) => (
                    <div key={idx} className="flex justify-between text-[10px]">
                      <span className="w-1/2 truncate pr-1">{trData(it.description)}</span>
                      <span className="w-1/4 text-center">
                        {typeof it.quantity === 'number' || (typeof it.quantity === 'string' && it.quantity.trim() !== '')
                          ? trNum(it.quantity)
                          : '-'}
                      </span>
                      <span className="w-1/4 text-right">
                        {it.isInfo ? (it.displayValue ? trData(it.displayValue) : '-') : fmtCur(it.subtotal)}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="border-t border-dashed border-slate-400 my-1.5" />

                {/* Totals */}
                <div className="space-y-0.5 text-[11px]">
                  <div className="flex justify-between">
                    <span>{p('Subtotal', 'उप-कुल (Subtotal)', 'उप-कुल (Subtotal)', 'उप-कुल (Subtotal)', 'उप-कुल (Subtotal)')}:</span>
                    <span>{fmtCur(currentBill.subtotal)}</span>
                  </div>
                  {currentBill.discount > 0 && (
                    <div className="flex justify-between">
                      <span>{p('Discount', 'छूट (Discount)', 'छूट (Discount)', 'छूट (Discount)', 'छुट (Discount)')}:</span>
                      <span>- {fmtCur(currentBill.discount)}</span>
                    </div>
                  )}
                  <div className="flex justify-between font-bold text-xs pt-1 border-t border-slate-300">
                    <span>{p('Total', 'कुल योग (Total)', 'कुल जोड़ (Total)', 'कुल जोड़ (Total)', 'कुल जम्मा (Total)')}:</span>
                    <span>{fmtCur(currentBill.totalAmount)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>{p('Paid', 'भुगतान किया (Paid)', 'दिहल रकम (Paid)', 'देने रकम (Paid)', 'बुझाएको रकम (Paid)')}:</span>
                    <span>{fmtCur(currentBill.paidAmount)}</span>
                  </div>
                  <div className="flex justify-between font-bold border-t border-dashed border-slate-300 pt-0.5">
                    <span>{p('Due', 'बाकी राशि (Due)', 'बाकी रकम (Due)', 'बाकी रकम (Due)', 'बाँकी रकम (Due)')}:</span>
                    <span className={currentBill.remainingDue > 0 ? 'text-rose-600' : ''}>
                      {fmtCur(currentBill.remainingDue)}
                    </span>
                  </div>
                  <div className="flex justify-between font-bold">
                    <span>{p('Advance', 'एडवांस (Advance)', 'एडवांस (Advance)', 'एडवांस (Advance)', 'एडभान्स (Advance)')}:</span>
                    <span className={advanceAmount > 0 ? 'text-[#155EEF]' : ''}>
                      {fmtCur(advanceAmount)}
                    </span>
                  </div>
                  <div className="flex justify-between text-[10px] pt-1">
                    <span>{p('Status', 'स्थिति', 'स्थिति', 'स्थिति', 'स्थिति')}:</span>
                    <span className="font-bold uppercase">{currentBill.paymentStatus}</span>
                  </div>
                </div>

                {/* Barcode Graphic Effect */}
                <div className="pt-2 text-center">
                  <div className="flex justify-center items-center gap-[2px] h-6 opacity-75">
                    {[2, 4, 1, 3, 5, 2, 1, 4, 3, 2, 5, 1, 3, 2, 4, 2, 1, 3, 4, 1, 2, 3, 5, 1, 2, 4].map(
                      (w, i) => (
                        <span
                          key={i}
                          style={{ width: `${w}px` }}
                          className="h-full bg-slate-800 inline-block"
                        />
                      )
                    )}
                  </div>
                  <p className="text-[9px] text-slate-500 mt-1 font-sans">
                    {p('Thank you! Visit again 🙏', 'धन्यवाद! फिर पधारें 🙏', 'धन्यवाद! फेर आईं 🙏', 'धन्यवाद! फेर आउ 🙏', 'धन्यवाद! फेरि पाल्नुहोला 🙏')}
                  </p>
                </div>
              </div>
            </div>
            </div>
          )}

          {/* TAB 3: CUSTOMER BILL & PAYMENT HISTORY */}
          {activeTab === 'history' && (
            <div className="p-3.5 bg-white dark:bg-[#111B2E] rounded-xl border border-[#E4EAF2] dark:border-[#22314F] space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="font-extrabold text-xs text-[#172B4D] dark:text-[#EFF4FB] flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-[#155EEF] dark:text-[#93C5FD]" />
                    <span>
                      {`${trData(customerName) || p('Customer', 'ग्राहक', 'ग्राहक', 'ग्राहक', 'ग्राहक')} ${p('Bill & Payment History', 'के पुराने बिल एवं भुगतान इतिहास', 'के पुरान बिल आ भुगतान इतिहास', 'केर पुरान बिल आ भुगतान इतिहास', 'को पुराना बिल तथा भुक्तानी इतिहास')}`}
                    </span>
                  </h4>
                  <p className="text-[10px] text-[#667085] dark:text-[#94A3B8]">
                    {p('All bills and remaining balance for this customer so far', 'इस ग्राहक द्वारा अब तक किए गए सभी हिसाब एवं बाकी राशि', 'एह ग्राहक के अभी ले कइल सगरी हिसाब आ बाकी रकम', 'एहि ग्राहक द्वारा अखन धरि कएल गेल सभ हिसाब आ बाकी रकम', 'यस ग्राहकले अहिलेसम्म गरेका सम्पूर्ण हिसाब तथा बाँकी रकम')}
                  </p>
                </div>

                {customerHistory && (
                  <div className="text-right tabular-nums">
                    <span className="text-[10px] text-[#667085] dark:text-[#94A3B8] block">{p('Total Due Credit', 'कुल बाकी उधार', 'कुल बाकी उधार', 'कुल बाकी उधार', 'कुल बाँकी उधारो')}:</span>
                    <span className={`text-sm font-black ${customerHistory.totalDue > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                      {fmtCur(customerHistory.totalDue)}
                    </span>
                  </div>
                )}
              </div>

              {/* History Stats Cards */}
              {customerHistory && (
                <div className="grid grid-cols-3 gap-2 tabular-nums">
                  <div className="p-2.5 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] text-center">
                    <span className="text-[10px] text-[#667085] dark:text-[#94A3B8] block">{p('Total Billed', 'कुल बिल राशि', 'कुल बिल रकम', 'कुल बिल राशि', 'कुल बिल रकम')}</span>
                    <span className="text-xs font-extrabold text-[#172B4D] dark:text-[#EFF4FB]">{fmtCur(customerHistory.totalBilled)}</span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 text-center">
                    <span className="text-[10px] text-emerald-700 dark:text-emerald-300 block">{p('Total Paid', 'कुल भुगतान', 'कुल जमा', 'कुल जमा', 'जम्मा बुझाएको')}</span>
                    <span className="text-xs font-extrabold text-emerald-800 dark:text-emerald-200">{fmtCur(customerHistory.totalPaid)}</span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50 text-center">
                    <span className="text-[10px] text-rose-700 dark:text-rose-300 block">{p('Total Due', 'कुल बाकी (Due)', 'कुल बाकी (Due)', 'कुल बाकी (Due)', 'कुल बाँकी (Due)')}</span>
                    <span className="text-xs font-extrabold text-rose-800 dark:text-rose-200">{fmtCur(customerHistory.totalDue)}</span>
                  </div>
                </div>
              )}

              {/* Bills List */}
              {customerHistory && customerHistory.bills.length > 0 ? (
                <div className="space-y-2">
                  {customerHistory.bills.map((b) => (
                    <div
                      key={b.id}
                      className="p-2.5 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] hover:bg-[#EFF4FF] dark:hover:bg-[#1E2E4E] border border-[#E4EAF2] dark:border-[#22314F] flex items-center justify-between text-xs transition tabular-nums"
                    >
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-extrabold text-[#155EEF] dark:text-[#93C5FD]">#{trNum(b.billNumber)}</span>
                          <span className="text-[10px] text-[#667085] dark:text-[#94A3B8] font-bold">{trData(b.dateBS)}</span>
                          <span
                            className={`text-[9px] font-bold px-1.5 py-0.5 rounded uppercase ${
                              b.paymentStatus === 'PAID'
                                ? 'bg-emerald-100 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                                : b.paymentStatus === 'PARTIAL'
                                ? 'bg-amber-100 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                                : 'bg-rose-100 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300'
                            }`}
                          >
                            {b.paymentStatus}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#667085] dark:text-[#94A3B8] truncate max-w-[200px] sm:max-w-xs">
                          {trData(b.moduleTitle)} • {trNum(b.items.length)} {p('items', 'वस्तुएँ', 'सामान', 'वस्तु', 'वस्तु')}
                        </p>
                      </div>

                      <div className="text-right flex items-center gap-2">
                        <div>
                          <p className="font-extrabold text-[#172B4D] dark:text-[#EFF4FB]">{fmtCur(b.totalAmount)}</p>
                          {b.remainingDue > 0 && (
                            <p className="text-[10px] text-rose-600 dark:text-rose-400 font-bold">{p('Due', 'बाकी', 'बाकी', 'बाकी', 'बाँकी')}: {fmtCur(b.remainingDue)}</p>
                          )}
                        </div>
                        <button
                          onClick={() => {
                            playTapSound();
                            setBillNumber(b.billNumber);
                            setDateBS(b.dateBS);
                            setDateAD(b.dateAD);
                            setCustomerName(b.customerName);
                            setCustomerMobile(b.customerMobile || '');
                            setCustomerAddress(b.customerAddress || '');
                            setDiscount(b.discount || 0);
                            setPaidAmount(b.paidAmount || 0);
                            setActiveTab('standard');
                          }}
                          className="py-1.5 px-2.5 rounded-lg bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] dark:hover:bg-[#1D4ED8] text-white font-bold text-[10px] active:scale-95 transition cursor-pointer"
                        >
                          {p('Open', 'खोलें', 'खोलीं', 'खोलू', 'खोल्नुहोस्')}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-center py-6 text-[#667085] dark:text-[#94A3B8] text-xs">
                  {p('No previous bills found for this customer.', 'इस ग्राहक का कोई पिछला बिल नहीं मिला।', 'एह ग्राहक के कवनो पुरान बिल ना मिलल।', 'एहि ग्राहक केर कोनो पुरान बिल नहि भेटल।', 'यस ग्राहकको कुनै अघिल्लो बिल फेला परेन।')}
                </div>
              )}
            </div>
          )}

        </div>

        {/* Modal Bottom Action Bar */}
        <div className="p-3 bg-white dark:bg-[#111B2E] border-t border-[#E4EAF2] dark:border-[#22314F] grid grid-cols-2 sm:grid-cols-6 gap-2 select-none">
          
          {/* Save Bill Button */}
          <button
            onClick={handleSaveBill}
            className={`flex items-center justify-center gap-1.5 py-2.5 px-3 min-h-[42px] rounded-xl text-xs font-bold transition active:scale-95 cursor-pointer ${
              isSaved
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                : 'bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] dark:hover:bg-[#1D4ED8] text-white'
            }`}
          >
            {isSaved ? <Check className="w-4 h-4" /> : <Save className="w-4 h-4" />}
            <span>
              {isSaved
                ? p('Saved ✓', 'सुरक्षित ✓', 'सेव भइल ✓', 'सुरक्षित भेल ✓', 'सुरक्षित भयो ✓')
                : p('Save Bill', 'बिल सेव करें', 'बिल सेव करीं', 'बिल सेव करू', 'बिल सेभ (Save)')}
            </span>
          </button>

          {/* Share / Copy Button */}
          <button
            onClick={handleWhatsAppShare}
            className="flex items-center justify-center gap-1.5 py-2.5 px-3 min-h-[42px] bg-[#027A48] hover:bg-[#05603A] active:scale-95 text-white rounded-xl text-xs font-bold transition cursor-pointer"
          >
            <Share2 className="w-4 h-4" />
            <span>{p('Share', 'शेयर', 'भेजीं', 'साझा', 'साझा')}</span>
          </button>

          {/* Download PDF Button */}
          <button
            onClick={handleDownloadPDF}
            className="flex items-center justify-center gap-1.5 py-2.5 px-3 min-h-[42px] bg-[#12316B] dark:bg-[#1D4ED8] hover:bg-[#0E2654] dark:hover:bg-[#1E40AF] active:scale-95 text-white rounded-xl text-xs font-bold transition cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>
              {p('Download PDF', 'PDF डाउनलोड', 'PDF डाउनलोड', 'PDF डाउनलोड', 'PDF डाउनलोड')}
            </span>
          </button>

          {/* Print Button */}
          <button
            onClick={handlePrint}
            className="flex items-center justify-center gap-1.5 py-2.5 px-3 min-h-[42px] bg-[#475467] dark:bg-[#1E2E4E] hover:bg-[#344054] dark:hover:bg-[#253961] active:scale-95 text-white rounded-xl text-xs font-bold transition cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span>{p('Print', 'प्रिंट', 'प्रिंट', 'प्रिंट', 'प्रिन्ट')}</span>
          </button>

          {/* Copy Button */}
          <button
            onClick={handleCopySlip}
            className="flex items-center justify-center gap-1.5 py-2.5 px-3 min-h-[42px] bg-[#F7F9FC] dark:bg-[#17243D] hover:bg-[#EEF2F7] dark:hover:bg-[#1E2E4E] border border-[#E4EAF2] dark:border-[#22314F] active:scale-95 text-[#172B4D] dark:text-[#EFF4FB] rounded-xl text-xs font-bold transition cursor-pointer"
          >
            {copied ? <Check className="w-4 h-4 text-[#155EEF] dark:text-[#93C5FD]" /> : <Copy className="w-4 h-4" />}
            <span>
              {copied
                ? p('Copied!', 'कॉपी हो गया!', 'कॉपी भइल!', 'कॉपी भेल!', 'कपी भयो!')
                : p('Copy Slip', 'स्लिप कॉपी', 'रसीद कॉपी', 'स्लिप कॉपी', 'रसिद कपी')}
            </span>
          </button>
        </div>

      </div>
    </div>
  );
};
