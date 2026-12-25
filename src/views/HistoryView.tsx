/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * HISTORY & UNIVERSAL BILL MANAGEMENT VIEW
 * Gaule Calculator - Offline Smart History & Invoice Ledger
 */

import React, { useState, useMemo, useEffect } from 'react';
import {
  Clock,
  Trash2,
  Receipt as ReceiptIcon,
  Share2,
  Copy,
  Filter,
  X,
  Search,
  User,
  ChevronRight,
} from 'lucide-react';
import { Language, Currency, CalculationHistoryItem } from '../types';
import { translations } from '../data/translations';
import { getStoredHistory, deleteHistoryItem, clearAllHistory } from '../utils/storage';
import { formatCurrency, formatDateToBS } from '../utils/nepaliCalendar';
import { playTapSound } from '../utils/audio';
import { ReceiptModal } from '../components/ReceiptModal';
import { NepaliBSDatePicker } from '../components/common/NepaliBSDatePicker';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import {
  UniversalBill,
  getAllUniversalBills,
  deleteUniversalBill,
} from '../utils/universalReceiptEngine';
import { resolveBillModuleFromToolId } from '../utils/billBrandingResolver';
import { translateUserData, localizeNumberString } from '../utils/universalTranslator';
import { copyTextSafe, shareTextNative } from '../utils/androidBridge';
import { pick5 } from '../utils/i18nHelper';
import {
  getActiveUserSlipIdentity,
  appendUserIdentityToShareText,
} from '../utils/userIdentityHelper';
import { syncEngine } from '../firebase/syncEngine';
import { DirectAdSlot } from '../components/ads/DirectAdSlot';
import { LazyImage } from '../components/common/LazyImage';

const ISSUER_DETAIL_KEYS = new Set([
  'issuerName',
  'issuerPhone',
  'issuerAddress',
  'issuerVerified100',
]);

interface HistoryViewProps {
  language: Language;
  currency: Currency;
  showToast: (msg: string) => void;
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  language,
  currency,
  showToast,
}) => {
  const t = translations[language];

  const [activeTab, setActiveTab] = useState<'bills' | 'calculations'>('bills');

  // Calculation History State
  const [history, setHistory] = useState<CalculationHistoryItem[]>(getStoredHistory());
  const [selectedCalcReceipt, setSelectedCalcReceipt] = useState<CalculationHistoryItem | null>(null);
  const [filterDate, setFilterDate] = useState<string>('');
  const [showDateFilter, setShowDateFilter] = useState<boolean>(false);

  // Universal Bills State
  const [bills, setBills] = useState<UniversalBill[]>(() => getAllUniversalBills());
  const [selectedUniversalBill, setSelectedUniversalBill] = useState<UniversalBill | null>(null);
  const [billSearchQuery, setBillSearchQuery] = useState('');
  const [billStatusFilter, setBillStatusFilter] = useState<'ALL' | 'PAID' | 'PARTIAL' | 'DUE'>('ALL');
  const [visibleBillsCount, setVisibleBillsCount] = useState(20);
  const [visibleCalcCount, setVisibleCalcCount] = useState(20);

  // Confirmation Dialog State (replaces window.confirm)
  const [confirmState, setConfirmState] = useState<
    | { type: 'clear_all_calc' }
    | { type: 'delete_bill'; id: string }
    | null
  >(null);

  useEffect(() => {
    setVisibleBillsCount(20);
  }, [billSearchQuery, billStatusFilter]);

  useEffect(() => {
    setVisibleCalcCount(20);
  }, [filterDate]);

  useEffect(() => {
    const handleBillsUpdate = () => {
      setBills(getAllUniversalBills());
    };
    window.addEventListener('ghaule_bills_updated', handleBillsUpdate);
    const unsubSync = syncEngine.onDataUpdate((cat) => {
      if (cat === 'history') {
        setHistory(getStoredHistory());
      } else if (cat === 'universalBills') {
        setBills(getAllUniversalBills());
      }
    });
    return () => {
      window.removeEventListener('ghaule_bills_updated', handleBillsUpdate);
      unsubSync();
    };
  }, []);

  const handleDeleteCalc = (id: string) => {
    playTapSound();
    deleteHistoryItem(id);
    setHistory(getStoredHistory());
    showToast(
      pick5(language, {
        en: 'Calculation removed',
        hi: 'हिसाब हटाया गया',
        bho: 'हिसाब हटा दिहल गइल',
        mai: 'हिसाब हटा देल गेल',
        ne: 'हिसाब मेटाइयो',
      })
    );
  };

  const handleConfirmAction = () => {
    if (!confirmState) return;
    if (confirmState.type === 'clear_all_calc') {
      clearAllHistory();
      setHistory([]);
      showToast(
        pick5(language, {
          en: 'All history cleared',
          hi: 'सभी हिसाब हटा दिए गए',
          bho: 'सब हिसाब मिटा दिहल गइल',
          mai: 'सभ हिसाब मेटा देल गेल',
          ne: 'सबै हिसाब मेटाइयो',
        })
      );
    } else if (confirmState.type === 'delete_bill') {
      deleteUniversalBill(confirmState.id);
      setBills(getAllUniversalBills());
      showToast(
        pick5(language, {
          en: 'Bill deleted',
          hi: 'बिल हटाया गया',
          bho: 'बिल हटा दिहल गइल',
          mai: 'बिल हटा देल गेल',
          ne: 'बिल मेटाइयो',
        })
      );
    }
    setConfirmState(null);
  };

  const formatCalcShareText = (item: CalculationHistoryItem) => {
    const dateLabel = pick5(language, { en: 'Date', hi: 'तारीख', bho: 'तारीख', mai: 'तारीख', ne: 'मिति' });
    const amountLabel = pick5(language, { en: 'Amount', hi: 'रकम', bho: 'पइसा', mai: 'रकम', ne: 'रकम' });
    const displayDate = item.bsDate
      ? translateUserData(item.bsDate, language)
      : formatDateToBS(item.date, language);
    const body =
      `*${translateUserData(item.toolName, language)}*\n` +
      `${dateLabel}: ${displayDate}\n` +
      `${translateUserData(item.title, language)}\n` +
      `*${amountLabel}: ${formatCurrency(item.amount, currency, language)}*\n` +
      Object.entries(item.details)
        .filter(([k]) => !ISSUER_DETAIL_KEYS.has(k))
        .map(([k, v]) => `${translateUserData(k, language)}: ${translateUserData(String(v), language)}`)
        .join('\n');

    const storedName = String(item.details?.issuerName || '').trim();
    const storedPhone = String(item.details?.issuerPhone || '').trim();
    const storedAddress = String(item.details?.issuerAddress || '').trim();
    const storedVerified = String(item.details?.issuerVerified100 || '') === 'Yes';

    if (storedName || storedPhone || storedAddress) {
      const lines: string[] = [];
      if (storedName) {
        lines.push(`👤 *${storedName}*${storedVerified ? ' (✅ 100% Verified)' : ''}`);
      }
      if (storedPhone) {
        lines.push(`📱 ${pick5(language, { en: 'Phone', hi: 'फ़ोन', bho: 'फोन', mai: 'फोन', ne: 'फोन' })}: ${storedPhone}`);
      }
      if (storedAddress) {
        lines.push(`📍 ${pick5(language, { en: 'Address', hi: 'पता', bho: 'पता', mai: 'पता', ne: 'ठेगाना' })}: ${storedAddress}`);
      }
      return `${body}\n--------------------------------\n${lines.join('\n')}`;
    }

    return appendUserIdentityToShareText(body, language);
  };

  const handleCopyCalc = (item: CalculationHistoryItem) => {
    playTapSound();
    void copyTextSafe(formatCalcShareText(item)).then((ok) => {
      showToast(ok ? t.copiedToast : 'Copy unavailable');
    });
  };

  const handleWhatsAppCalc = (item: CalculationHistoryItem) => {
    playTapSound();
    const formatted = formatCalcShareText(item);
    void shareTextNative(item.toolName || 'GAULE CALCULATOR', formatted).then(async (shared) => {
      if (!shared) {
        const ok = await copyTextSafe(formatted);
        showToast(ok ? t.copiedToast : 'Copy unavailable');
      }
    });
  };

  const filteredHistory = useMemo(() => {
    if (!filterDate) return history;
    const targetBs = formatDateToBS(filterDate, 'ne');
    return history.filter((item) => {
      if (item.bsDate && item.bsDate.includes(targetBs)) return true;
      if (item.date && item.date.includes(filterDate)) return true;
      const itemBs = formatDateToBS(item.date, 'ne');
      return itemBs.includes(targetBs);
    });
  }, [history, filterDate]);

  const filteredBills = useMemo(() => {
    return bills.filter((b) => {
      if (billStatusFilter !== 'ALL' && b.paymentStatus !== billStatusFilter) {
        return false;
      }
      if (billSearchQuery.trim()) {
        const q = billSearchQuery.toLowerCase();
        const matchName = b.customerName?.toLowerCase().includes(q);
        const matchMobile = b.customerMobile?.includes(q);
        const matchNumber = b.billNumber?.toLowerCase().includes(q);
        const matchTitle = b.moduleTitle?.toLowerCase().includes(q);
        if (!matchName && !matchMobile && !matchNumber && !matchTitle) return false;
      }
      return true;
    });
  }, [bills, billSearchQuery, billStatusFilter]);

  const billStats = useMemo(() => {
    let totalBilled = 0;
    let totalPaid = 0;
    let totalDue = 0;
    bills.forEach((b) => {
      totalBilled += b.totalAmount || 0;
      totalPaid += b.paidAmount || 0;
      totalDue += b.remainingDue || 0;
    });
    return { totalBilled, totalPaid, totalDue };
  }, [bills]);

  return (
    <div className="space-y-4 pb-24 select-none">
      {/* Segmented Mode Switcher (Inset Track + Raised Blue Active) */}
      <div className="neu-inset p-1.5 rounded-2xl flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            playTapSound();
            setActiveTab('bills');
          }}
          className={`flex-1 min-h-[42px] py-2 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
            activeTab === 'bills'
              ? 'neu-btn-blue text-white'
              : 'text-[#68758A] dark:text-[#94A3B8] hover:text-[#18243A] dark:hover:text-white'
          }`}
        >
          <ReceiptIcon className="w-4 h-4 shrink-0" />
          <span className="truncate">
            {pick5(language, {
              en: 'Bills & Invoices',
              hi: 'जारी बिल और रसीद',
              bho: 'बिल आ रसीद',
              mai: 'बिल आ रसीद',
              ne: 'बिल रसिदहरू',
            })}
          </span>
          <span
            className={`px-1.5 py-0.5 rounded-lg text-[10px] font-extrabold tabular-nums ${
              activeTab === 'bills'
                ? 'bg-white/20 text-white'
                : 'neu-card-sm text-[#18243A] dark:text-[#EFF4FB]'
            }`}
          >
            {localizeNumberString(bills.length, language)}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            playTapSound();
            setActiveTab('calculations');
          }}
          className={`flex-1 min-h-[42px] py-2 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
            activeTab === 'calculations'
              ? 'neu-btn-blue text-white'
              : 'text-[#68758A] dark:text-[#94A3B8] hover:text-[#18243A] dark:hover:text-white'
          }`}
        >
          <Clock className="w-4 h-4 shrink-0" />
          <span className="truncate">
            {pick5(language, {
              en: 'Calculation Log',
              hi: 'हिसाब लॉग',
              bho: 'हिसाब लॉग',
              mai: 'हिसाब लॉग',
              ne: 'हिसाब लग',
            })}
          </span>
          <span
            className={`px-1.5 py-0.5 rounded-lg text-[10px] font-extrabold tabular-nums ${
              activeTab === 'calculations'
                ? 'bg-white/20 text-white'
                : 'neu-card-sm text-[#18243A] dark:text-[#EFF4FB]'
            }`}
          >
            {localizeNumberString(history.length, language)}
          </span>
        </button>
      </div>

      {/* SUBTAB 1: UNIVERSAL BILLS & INVOICES VIEW */}
      {activeTab === 'bills' && (
        <div className="space-y-3.5">
          {/* 3-Column Financial Summary Strip */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="p-3 rounded-2xl neu-card-sm space-y-0.5">
              <span className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8] uppercase block">
                {pick5(language, {
                  en: 'Total Billed',
                  hi: 'कुल बिल रकम',
                  bho: 'कुल बिल पइसा',
                  mai: 'कुल बिल रकम',
                  ne: 'कुल बिल रकम',
                })}
              </span>
              <p className="text-xs sm:text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB] tabular-nums truncate">
                {formatCurrency(billStats.totalBilled, currency, language)}
              </p>
            </div>

            <div className="p-3 rounded-2xl neu-card-sm space-y-0.5">
              <span className="text-[10px] font-bold text-[#027A48] dark:text-[#34D399] uppercase block">
                {pick5(language, {
                  en: 'Total Paid',
                  hi: 'कुल जमा',
                  bho: 'कुल जमा पइसा',
                  mai: 'कुल जमा रकम',
                  ne: 'जम्मा प्राप्त',
                })}
              </span>
              <p className="text-xs sm:text-sm font-extrabold text-[#027A48] dark:text-[#4ADE80] tabular-nums truncate">
                {formatCurrency(billStats.totalPaid, currency, language)}
              </p>
            </div>

            <div className="p-3 rounded-2xl neu-card-sm space-y-0.5">
              <span className="text-[10px] font-bold text-red-700 dark:text-red-300 uppercase block">
                {pick5(language, {
                  en: 'Total Due',
                  hi: 'कुल बाकी',
                  bho: 'कुल बाकी पइसा',
                  mai: 'कुल बाँकी',
                  ne: 'कुल बाँकी',
                })}
              </span>
              <p className="text-xs sm:text-sm font-extrabold text-red-700 dark:text-red-400 tabular-nums truncate">
                {formatCurrency(billStats.totalDue, currency, language)}
              </p>
            </div>
          </div>

          {/* Search & Status Filters */}
          <div className="p-3.5 neu-card rounded-2xl space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-[#68758A] dark:text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={billSearchQuery}
                onChange={(e) => setBillSearchQuery(e.target.value)}
                placeholder={pick5(language, {
                  en: 'Search by customer name, phone or bill no...',
                  hi: 'ग्राहक का नाम, मोबाइल या बिल नं. खोजें...',
                  bho: 'ग्राहक के नाम, मोबाइल भा बिल नं. खोजीं...',
                  mai: 'ग्राहकक नाम, मोबाइल वा बिल नं. ताकू...',
                  ne: 'ग्राहकको नाम, मोबाइल वा बिल नं. खोज्नुहोस्...',
                })}
                className="w-full min-h-[42px] py-2 pl-10 pr-9 rounded-xl neu-inset-sm text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] placeholder-[#68758A] dark:placeholder-[#94A3B8] outline-none focus:ring-2 focus:ring-[#2455C5]/20"
              />
              {billSearchQuery && (
                <button
                  type="button"
                  onClick={() => setBillSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg neu-btn flex items-center justify-center text-[#68758A] hover:text-[#18243A] dark:hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 overflow-x-auto text-[11px] font-bold py-0.5 px-0.5 scrollbar-none">
              {[
                { id: 'ALL', label: pick5(language, { en: 'All', hi: 'सभी', bho: 'सब', mai: 'सभ', ne: 'सबै' }) },
                { id: 'PAID', label: pick5(language, { en: 'Paid', hi: 'चुकता', bho: 'चुकता', mai: 'चुकता', ne: 'चुक्ता' }) },
                { id: 'PARTIAL', label: pick5(language, { en: 'Partial', hi: 'आंशिक', bho: 'आंशिक', mai: 'आंशिक', ne: 'आंशिक' }) },
                { id: 'DUE', label: pick5(language, { en: 'Due', hi: 'बाकी', bho: 'बाकी', mai: 'बाँकी', ne: 'बाँकी' }) },
              ].map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => {
                    playTapSound();
                    setBillStatusFilter(st.id as 'ALL' | 'PAID' | 'PARTIAL' | 'DUE');
                  }}
                  className={`min-h-[34px] py-1.5 px-3.5 rounded-xl whitespace-nowrap cursor-pointer ${
                    billStatusFilter === st.id
                      ? 'neu-btn-blue text-white'
                      : 'neu-btn text-[#68758A] dark:text-[#94A3B8]'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>
          </div>

          {/* Bills List */}
          {filteredBills.length > 0 ? (
            <div className="space-y-2.5">
              {filteredBills.slice(0, visibleBillsCount).map((b) => (
                <div
                  key={b.id}
                  onClick={() => {
                    playTapSound();
                    setSelectedUniversalBill(b);
                  }}
                  className="p-3.5 neu-pressable rounded-2xl cursor-pointer space-y-2"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-2 text-[11px]">
                        <span className="font-extrabold text-[#2455C5] dark:text-[#7BA5FF] tabular-nums">
                          #{b.billNumber}
                        </span>
                        <span aria-hidden="true" className="text-[#68758A]">·</span>
                        <span
                          className={`font-extrabold uppercase ${
                            b.paymentStatus === 'PAID'
                              ? 'text-[#027A48] dark:text-[#4ADE80]'
                              : b.paymentStatus === 'PARTIAL'
                              ? 'text-amber-700 dark:text-amber-300'
                              : 'text-red-700 dark:text-red-400'
                          }`}
                        >
                          {b.paymentStatus === 'PAID'
                            ? pick5(language, { en: 'PAID', hi: 'चुकता', bho: 'चुकता', mai: 'चुकता', ne: 'चुक्ता' })
                            : b.paymentStatus === 'PARTIAL'
                            ? pick5(language, { en: 'PARTIAL', hi: 'आंशिक', bho: 'आंशिक', mai: 'आंशिक', ne: 'आंशिक' })
                            : pick5(language, { en: 'DUE', hi: 'बाकी', bho: 'बाकी', mai: 'बाँकी', ne: 'बाँकी' })}
                        </span>
                      </div>
                      <h4 className="font-bold text-sm text-[#18243A] dark:text-[#EFF4FB] flex items-center gap-1.5 truncate">
                        <User className="w-3.5 h-3.5 text-[#68758A] dark:text-[#94A3B8] shrink-0" />
                        <span className="truncate">{translateUserData(b.customerName, language)}</span>
                      </h4>
                      <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] truncate">
                        {b.customerMobile
                          ? `${pick5(language, { en: 'Phone:', hi: 'फोन:', bho: 'फोन:', mai: 'फोन:', ne: 'फोन:' })} ${localizeNumberString(b.customerMobile, language)} · `
                          : ''}
                        {translateUserData(b.moduleTitle, language)} ({localizeNumberString(b.items?.length || 1, language)}{' '}
                        {pick5(language, { en: 'items', hi: 'सामान', bho: 'सामान', mai: 'वस्तु', ne: 'वस्तु' })})
                      </p>
                    </div>

                    <div className="text-right space-y-0.5 shrink-0 tabular-nums">
                      <span className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB] block">
                        {formatCurrency(b.totalAmount, currency, language)}
                      </span>
                      {b.remainingDue > 0 ? (
                        <span className="text-[11px] font-bold text-red-700 dark:text-red-400 block">
                          {pick5(language, { en: 'Due:', hi: 'बाकी:', bho: 'बाकी:', mai: 'बाँकी:', ne: 'बाँकी:' })}{' '}
                          {formatCurrency(b.remainingDue, currency, language)}
                        </span>
                      ) : (
                        <span className="text-[11px] font-bold text-[#027A48] dark:text-[#4ADE80] block">
                          {pick5(language, {
                            en: 'Full Paid',
                            hi: 'पूरा भुगतान',
                            bho: 'पूरा भुगतान',
                            mai: 'पूरा भुगतान',
                            ne: 'पूर्ण भुक्तानी',
                          })}
                        </span>
                      )}
                      <span className="text-[10px] text-[#68758A] dark:text-[#94A3B8] block">
                        BS: {localizeNumberString(b.dateBS, language)}
                      </span>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-[#C5CFDD]/55 dark:border-white/10 flex items-center justify-between text-[11px] text-[#68758A] dark:text-[#94A3B8]">
                    <span className="truncate max-w-[200px]">
                      {translateUserData(
                        b.branding?.dairyName ||
                          pick5(language, {
                            en: 'Shop Bill',
                            hi: 'दुकान बिल',
                            bho: 'दुकान बिल',
                            mai: 'दोकान बिल',
                            ne: 'पसल बिल',
                          }),
                        language
                      )}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="text-[#2455C5] dark:text-[#7BA5FF] font-bold flex items-center gap-0.5">
                        {pick5(language, {
                          en: 'Open / Print',
                          hi: 'खोलें / प्रिंट',
                          bho: 'खोलीं / प्रिंट',
                          mai: 'खोलू / प्रिंट',
                          ne: 'खोल्नुहोस् / प्रिन्ट',
                        })}{' '}
                        <ChevronRight className="w-3.5 h-3.5" />
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          playTapSound();
                          setConfirmState({ type: 'delete_bill', id: b.id });
                        }}
                        className="w-8 h-8 flex items-center justify-center neu-btn text-[#68758A] hover:text-red-600 dark:hover:text-red-400 rounded-xl cursor-pointer"
                        title={pick5(language, {
                          en: 'Delete',
                          hi: 'हटाएं',
                          bho: 'हटाईं',
                          mai: 'मेटाउ',
                          ne: 'डिलिट गर्नुहोस्',
                        })}
                        aria-label="Delete Bill"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
              {filteredBills.length > visibleBillsCount && (
                <button
                  type="button"
                  onClick={() => {
                    playTapSound();
                    setVisibleBillsCount((prev) => prev + 20);
                  }}
                  className="w-full min-h-[42px] py-2.5 px-4 rounded-xl neu-btn text-xs font-extrabold text-[#2455C5] dark:text-[#7BA5FF] cursor-pointer"
                >
                  {pick5(language, {
                    en: `Show More (${filteredBills.length - visibleBillsCount} remaining)`,
                    hi: `और दिखाएँ (${filteredBills.length - visibleBillsCount} शेष)`,
                    bho: `अउर देखीं (${filteredBills.length - visibleBillsCount} बाकी)`,
                    mai: `आओर देखू (${filteredBills.length - visibleBillsCount} शेष)`,
                    ne: `थप हेर्नुहोस् (${localizeNumberString(filteredBills.length - visibleBillsCount, language)} बाँकी)`,
                  })}
                </button>
              )}
            </div>
          ) : (
            <div className="p-8 text-center neu-card rounded-2xl space-y-2.5">
              <div className="w-12 h-12 rounded-2xl neu-inset-sm text-[#2455C5] dark:text-[#7BA5FF] flex items-center justify-center mx-auto">
                <ReceiptIcon className="w-6 h-6" />
              </div>
              <h4 className="font-bold text-sm text-[#18243A] dark:text-[#EFF4FB]">
                {pick5(language, {
                  en: 'No Bills Found',
                  hi: 'कोई बिल रसीद नहीं मिली',
                  bho: 'कवनो बिल रसीद ना मिलल',
                  mai: 'कोनो बिल रसीद नहि भेटल',
                  ne: 'कुनै बिल रसिद फेला परेन',
                })}
              </h4>
              <p className="text-xs text-[#68758A] dark:text-[#94A3B8] max-w-xs mx-auto leading-relaxed">
                {pick5(language, {
                  en: 'After calculating in any calculator (milk, interest, gold or shop), tap Generate Bill Receipt.',
                  hi: 'किसी भी कैलकुलेटर (दूध, ब्याज, सोना-चाँदी या किराना) में हिसाब करने के बाद "बिल रसीद बनाएं" दबाएं।',
                  bho: 'कवनो कैलकुलेटर (दूध, ब्याज, सोना-चाँदी भा दुकान) में हिसाब कइला के बाद "बिल रसीद बनाईं" दबाईं।',
                  mai: 'कोनो भी कैलकुलेटर (दूध, ब्याज, सोना-चान्ही वा दोकान) मे हिसाब केलाक बाद "बिल रसीद बनाउ" दबाउ।',
                  ne: 'कुनै पनि क्याल्कुलेटर (दूध, ब्याज, सुनचाँदी वा किराना) मा हिसाब गरेपछि "बिल रसिद बनाउनुहोस्" थिच्नुहोस्।',
                })}
              </p>
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 2: CALCULATION HISTORY LOG */}
      {activeTab === 'calculations' && (
        <div className="space-y-3.5">
          {history.length > 0 && (
            <div className="flex items-center justify-between px-0.5 gap-2">
              <span className="text-xs font-bold text-[#68758A] dark:text-[#94A3B8] tabular-nums">
                {pick5(language, {
                  en: 'Saved Calculations',
                  hi: 'सुरक्षित हिसाब',
                  bho: 'सेव कइल हिसाब',
                  mai: 'सुरक्षित हिसाब',
                  ne: 'सुरक्षित हिसाबहरू',
                })}{' '}
                ({localizeNumberString(filteredHistory.length, language)}/
                {localizeNumberString(history.length, language)})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    playTapSound();
                    setShowDateFilter((prev) => !prev);
                  }}
                  className={`min-h-[36px] text-xs font-bold px-3 py-1.5 rounded-xl flex items-center gap-1.5 cursor-pointer ${
                    filterDate
                      ? 'neu-btn-blue text-white'
                      : 'neu-btn text-[#68758A] dark:text-[#94A3B8]'
                  }`}
                >
                  <Filter className="w-3.5 h-3.5" />
                  <span>
                    {filterDate
                      ? formatDateToBS(filterDate, language)
                      : pick5(language, { en: 'Filter Date', hi: 'तारीख चुनें', bho: 'तारीख चुनीं', mai: 'तारीख चुनू', ne: 'मिति छान्नुहोस्' })}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    playTapSound();
                    setConfirmState({ type: 'clear_all_calc' });
                  }}
                  className="min-h-[36px] text-xs text-red-700 dark:text-red-400 neu-btn font-bold px-3 py-1.5 rounded-xl cursor-pointer"
                >
                  {t.clearAll}
                </button>
              </div>
            </div>
          )}

          {/* Date Picker Filter Bar */}
          {showDateFilter && (
            <div className="p-3.5 neu-card rounded-2xl space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB]">
                  {pick5(language, {
                    en: 'Search by Nepali BS Date:',
                    hi: 'नेपाली वि.सं. तारीख अनुसार खोजें:',
                    bho: 'नेपाली वि.सं. तारीख से खोजीं:',
                    mai: 'नेपाली वि.सं. तारीख सँ ताकू:',
                    ne: 'नेपाली वि.सं. मिति अनुसार खोज्नुहोस्:',
                  })}
                </span>
                {filterDate && (
                  <button
                    type="button"
                    onClick={() => setFilterDate('')}
                    className="text-[11px] text-red-600 dark:text-red-400 font-bold hover:underline flex items-center gap-0.5 cursor-pointer"
                  >
                    <X className="w-3 h-3" />{' '}
                    {pick5(language, {
                      en: 'Clear Filter',
                      hi: 'फिल्टर हटाएं',
                      bho: 'फिल्टर हटाईं',
                      mai: 'फिल्टर हटाउ',
                      ne: 'फिल्टर हटाउनुहोस्',
                    })}
                  </button>
                )}
              </div>
              <NepaliBSDatePicker
                value={filterDate || new Date().toISOString().split('T')[0]}
                onChange={(adDate) => setFilterDate(adDate)}
                language={language}
              />
            </div>
          )}

          {filteredHistory.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center neu-card rounded-2xl p-6">
              <div className="w-12 h-12 rounded-2xl neu-inset-sm flex items-center justify-center text-[#2455C5] dark:text-[#7BA5FF] mb-3">
                <Clock className="w-6 h-6 stroke-[1.8]" />
              </div>
              <h3 className="font-bold text-[#18243A] dark:text-[#EFF4FB] text-sm">
                {pick5(language, {
                  en: 'No Saved Calculations',
                  hi: 'कोई सुरक्षित हिसाब नहीं है',
                  bho: 'कवनो सेव हिसाब नइखे',
                  mai: 'कोनो सुरक्षित हिसाब नहि अछि',
                  ne: 'कुनै सुरक्षित हिसाब छैन',
                })}
              </h3>
              <p className="text-xs text-[#68758A] dark:text-[#94A3B8] mt-1 max-w-xs">
                {pick5(language, {
                  en: 'Saved calculations from any calculator will appear here.',
                  hi: 'किसी भी कैलकुलेटर से सेव किया गया हिसाब यहाँ दिखेगा।',
                  bho: 'कवनो भी कैलकुलेटर से सेव कइल हिसाब इहाँ देखाई।',
                  mai: 'कोनो भी कैलकुलेटर सँ सुरक्षित हिसाब एतय देखायत।',
                  ne: 'तपाईंले कुनै पनि क्याल्कुलेटरबाट सुरक्षित गरेको हिसाब यहाँ देखिनेछ।',
                })}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredHistory.slice(0, visibleCalcCount).map((item) => (
                <div
                  key={item.id}
                  className="p-4 rounded-2xl neu-card space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#2455C5] dark:text-[#7BA5FF]">
                        {translateUserData(item.toolName, language)}
                      </span>
                      <h4 className="font-bold text-[#18243A] dark:text-[#EFF4FB] text-sm">
                        {translateUserData(item.title, language)}
                      </h4>
                      <p className="text-xs text-[#68758A] dark:text-[#94A3B8]">
                        {translateUserData(item.summary, language)}
                      </p>
                    </div>
                    <div className="text-right shrink-0 tabular-nums">
                      <span className="font-extrabold text-[#18243A] dark:text-[#EFF4FB] text-base">
                        {formatCurrency(item.amount, item.currency, language)}
                      </span>
                      <div className="text-[10px] font-medium text-[#68758A] dark:text-[#94A3B8] flex flex-col items-end mt-0.5">
                        <span>{item.bsDate ? translateUserData(item.bsDate, language) : formatDateToBS(item.date, language)}</span>
                        <span className="text-[9px] text-[#68758A] dark:text-[#94A3B8]">
                          AD: {localizeNumberString(item.date, language)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Structured Key-Value Breakdown */}
                  {(() => {
                    const visibleDetails = Object.entries(item.details).filter(
                      ([k]) => !ISSUER_DETAIL_KEYS.has(k)
                    );
                    const activeId = getActiveUserSlipIdentity();
                    const issuerName = String(item.details?.issuerName || activeId.name || '').trim();
                    const issuerPhone = String(item.details?.issuerPhone || activeId.phoneNumber || '').trim();
                    const issuerAddress = String(item.details?.issuerAddress || activeId.address || '').trim();
                    const issuerVerified =
                      String(item.details?.issuerVerified100 || '') === 'Yes' || activeId.is100Verified;
                    const issuerPhoto = activeId.photoURL;

                    return (
                      <>
                        {visibleDetails.length > 0 && (
                          <div className="p-2.5 rounded-xl neu-inset-sm grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
                            {visibleDetails.map(([key, val]) => (
                              <div key={key} className="flex items-baseline justify-between gap-1 text-[#68758A] dark:text-[#94A3B8]">
                                <span className="truncate">{translateUserData(key, language)}:</span>
                                <span className="font-bold text-[#18243A] dark:text-[#EFF4FB] tabular-nums shrink-0">
                                  {translateUserData(String(val), language)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                        {(issuerName || issuerPhone || issuerAddress || issuerPhoto) && (
                          <div className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] text-[10px]">
                            {issuerPhoto && (
                              <LazyImage
                                src={issuerPhoto}
                                alt={issuerName || 'User profile'}
                                className="w-7 h-7 rounded-full object-cover border border-[#155EEF] shrink-0"
                              />
                            )}
                            <div className="min-w-0 flex-1 text-left">
                              {issuerName && (
                                <p className="font-bold text-[#18243A] dark:text-[#EFF4FB] truncate">
                                  {issuerName}
                                  {issuerVerified && (
                                    <span className="ml-1 text-emerald-700 dark:text-emerald-300 font-extrabold">
                                      (100% Verify ✓)
                                    </span>
                                  )}
                                </p>
                              )}
                              <p className="text-[#68758A] dark:text-[#94A3B8] truncate tabular-nums">
                                {[issuerPhone && `📱 ${issuerPhone}`, issuerAddress && `📍 ${issuerAddress}`]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </p>
                            </div>
                          </div>
                        )}
                      </>
                    );
                  })()}

                  {/* Actions Bar */}
                  <div className="pt-2 border-t border-[#C5CFDD]/55 dark:border-white/10 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        playTapSound();
                        setSelectedCalcReceipt(item);
                      }}
                      className="min-h-[38px] flex items-center gap-1.5 py-1.5 px-3.5 rounded-xl neu-btn-blue text-xs font-bold cursor-pointer"
                    >
                      <ReceiptIcon className="w-3.5 h-3.5" />
                      <span>{t.viewBill}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleWhatsAppCalc(item)}
                      className="w-9 h-9 flex items-center justify-center neu-btn text-[#2455C5] dark:text-[#7BA5FF] rounded-xl cursor-pointer"
                      title="Share"
                      aria-label="Share"
                    >
                      <Share2 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopyCalc(item)}
                      className="w-9 h-9 flex items-center justify-center neu-btn text-[#68758A] dark:text-[#94A3B8] rounded-xl cursor-pointer"
                      title="Copy"
                      aria-label="Copy"
                    >
                      <Copy className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteCalc(item.id)}
                      className="w-9 h-9 flex items-center justify-center neu-btn text-[#68758A] hover:text-red-700 dark:hover:text-red-400 rounded-xl cursor-pointer"
                      title="Delete"
                      aria-label="Delete"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
              {filteredHistory.length > visibleCalcCount && (
                <button
                  type="button"
                  onClick={() => {
                    playTapSound();
                    setVisibleCalcCount((prev) => prev + 20);
                  }}
                  className="w-full min-h-[42px] py-2.5 px-4 rounded-xl neu-btn text-xs font-extrabold text-[#2455C5] dark:text-[#7BA5FF] cursor-pointer"
                >
                  {pick5(language, {
                    en: `Show More (${filteredHistory.length - visibleCalcCount} remaining)`,
                    hi: `और दिखाएँ (${filteredHistory.length - visibleCalcCount} शेष)`,
                    bho: `अउर देखीं (${filteredHistory.length - visibleCalcCount} बाकी)`,
                    mai: `आओर देखू (${filteredHistory.length - visibleCalcCount} शेष)`,
                    ne: `थप हेर्नुहोस् (${localizeNumberString(filteredHistory.length - visibleCalcCount, language)} बाँकी)`,
                  })}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Confirmation Dialog */}
      <ConfirmDialog
        isOpen={!!confirmState}
        language={language}
        message={
          confirmState?.type === 'clear_all_calc'
            ? pick5(language, {
                en: 'Clear all saved calculations? This cannot be undone.',
                hi: 'क्या सभी सुरक्षित हिसाब मिटाना चाहते हैं?',
                bho: 'का सब सेव कइल हिसाब मिटावल चाहत बानी?',
                mai: 'की सभ सुरक्षित हिसाब मेटाबय चाहैत छी?',
                ne: 'सबै हिसाब मेटाउने हो? यो कार्य फिर्ता गर्न सकिने छैन।',
              })
            : pick5(language, {
                en: 'Delete this bill permanently?',
                hi: 'क्या आप यह बिल हटाना चाहते हैं?',
                bho: 'का ई बिल हटावे के बा?',
                mai: 'की ई बिल मेटाउ?',
                ne: 'के यो बिल मेटाउन निश्चित हुनुहुन्छ?',
              })
        }
        onConfirm={handleConfirmAction}
        onCancel={() => setConfirmState(null)}
      />

      {/* Calculation Receipt Modal */}
      {selectedCalcReceipt && (
        <ReceiptModal
          isOpen={!!selectedCalcReceipt}
          onClose={() => setSelectedCalcReceipt(null)}
          moduleType={resolveBillModuleFromToolId(selectedCalcReceipt.toolId)}
          title={selectedCalcReceipt.toolName}
          totalAmountText={formatCurrency(selectedCalcReceipt.amount, currency, language)}
          items={Object.entries(selectedCalcReceipt.details)
            .filter(([k]) => !ISSUER_DETAIL_KEYS.has(k))
            .map(([k, v]) => ({
              label: k,
              value: String(v),
              details: String(v),
              subtotal: 0,
              isInfo: true,
            }))}
          note="GHAULE CALCULATOR 100% Offline Verified"
          language={language}
        />
      )}

      {/* Universal Bill Modal */}
      {selectedUniversalBill && (
        <ReceiptModal
          isOpen={!!selectedUniversalBill}
          onClose={() => setSelectedUniversalBill(null)}
          moduleType={selectedUniversalBill.moduleType}
          title={selectedUniversalBill.moduleTitle}
          initialBillData={selectedUniversalBill}
          language={language}
        />
      )}
      {/* Direct Sponsored Advertisement Slot (renders null when no active campaign) */}
      <DirectAdSlot placement="history" />
    </div>
  );
};
