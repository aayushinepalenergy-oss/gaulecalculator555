/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo, useEffect } from 'react';
import {
  X,
  Search,
  Edit3,
  Trash2,
  Receipt,
  Share2,
  Printer,
  FileSpreadsheet,
  FileText,
  History,
  Droplets,
  Wallet,
  CalendarOff,
  ClipboardList,
  Phone,
  CheckCircle2,
  AlertCircle,
  Clock,
} from 'lucide-react';
import {
  MilkCustomer,
  DailyMilkRecord,
  MonthlyMilkBill,
  MilkPayment,
  MilkPaymentMethod,
  NoMilkDayRecord,
  MilkAuditLog,
  MilkFinalBill,
} from '../../types/milkManagement';
import { NepaliBSDatePicker } from '../common/NepaliBSDatePicker';
import {
  calculateCustomerBillingCycles,
  exportMilkDataToCSV,
  getTodayISOLocal,
} from '../../utils/milkManagementStorage';
import { buildGauleDoodhBillSummary } from '../../utils/gauleDoodhBillEngine';
import { GauleDoodhTraditionalBill } from './GauleDoodhTraditionalBill';
import { playTapSound, playSuccessSound } from '../../utils/audio';
import { Language } from '../../types';
import { translateUserData, localizeNumberString } from '../../utils/universalTranslator';

interface CustomerHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  customer: MilkCustomer | null;
  activeTab: 'bills' | 'payments' | 'daily' | 'nomilk' | 'audit';
  onChangeTab: (tab: 'bills' | 'payments' | 'daily' | 'nomilk' | 'audit') => void;
  dailyRecords: DailyMilkRecord[];
  payments: MilkPayment[];
  noMilkDays: NoMilkDayRecord[];
  auditLogs: MilkAuditLog[];
  finalBills: MilkFinalBill[];
  onEditDailyRecord: (cust: MilkCustomer, rec: DailyMilkRecord) => void;
  onDeleteDailyRecord: (rec: DailyMilkRecord) => void;
  onUpdatePayment: (id: string, amount: number, method: MilkPaymentMethod, note?: string) => void;
  onDeletePayment: (pay: MilkPayment) => void;
  onDeleteNoMilkDay: (nm: NoMilkDayRecord) => void;
  onViewReceipt: (cust: MilkCustomer, pay: MilkPayment | null, bill: MonthlyMilkBill | null) => void;
  onShareWhatsAppBill: (cust: MilkCustomer, bill: MonthlyMilkBill) => void;
  onShareWhatsAppReceipt: (cust: MilkCustomer, pay: MilkPayment) => void;
  onViewFinalBill: (bill: MilkFinalBill) => void;
  language?: Language;
}

type LangKey = 'hi' | 'ne' | 'en';

function getLangKey(language?: Language): LangKey {
  if (language === 'hi') return 'hi';
  if (language === 'en') return 'en';
  return 'ne';
}

function cleanDisplayText(raw: string | undefined | null, lk: LangKey): string {
  if (!raw) return '';
  let text = raw.trim();
  // Remove noisy duplicated bilingual suffixes from legacy stored/translated strings
  if (lk !== 'en') {
    text = text.replace(/\s*\(No Milk Day\)/gi, '');
    text = text.replace(/\s*\(दूध नहीं गया दिन\)/gi, '');
    text = text.replace(/\s*\(दूध गएन दिन\)/gi, '');
    text = text.replace(/\s*\(Edit Payment\)/gi, '');
  }
  return text.replace(/\s{2,}/g, ' ').trim();
}

function formatShortDateTime(ts: number, lk: LangKey): string {
  if (!ts || Number.isNaN(ts)) return '';
  try {
    const d = new Date(ts);
    const day = d.getDate();
    const months =
      lk === 'en'
        ? ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
        : ['जन', 'फर', 'मार्च', 'अप्रै', 'मई', 'जून', 'जुल', 'अग', 'सित', 'अक्टू', 'नव', 'दिस'];
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${day} ${months[d.getMonth()]}, ${hh}:${mm}`;
  } catch {
    return '';
  }
}

function formatMoney(n: number, trNum: (v: string | number) => string): string {
  return trNum(Math.round(n || 0).toLocaleString('en-IN'));
}

function formatLiters(n: number, trNum: (v: string | number) => string): string {
  const rounded = Math.round((n || 0) * 100) / 100;
  return trNum(Number.isInteger(rounded) ? rounded : rounded.toFixed(2).replace(/\.?0+$/, ''));
}

const HISTORY_COPY = {
  hi: {
    start: 'शुरू',
    perDay: 'दिन',
    perLtr: 'L',
    active: 'सक्रिय',
    stopped: 'बंद',
    inactive: 'निष्क्रिय',
    totalMilk: 'कुल दूध',
    totalBill: 'कुल बिल',
    received: 'प्राप्त',
    due: 'बाकी',
    advance: 'एडवांस',
    settled: 'चुकता',
    suppliedDays: 'दूध गया',
    noMilkShort: 'नहीं गया',
    priorShort: 'पुराना बाकी',
    receipts: 'रसीद',
    days: 'दिन',
    tabBills: 'बिल',
    tabPayments: 'भुगतान',
    tabDaily: 'दैनिक',
    tabNoMilk: 'छुट्टी',
    tabAudit: 'लॉग',
    searchPlaceholder: 'तारीख (2083-...), रसीद या नोट खोजें...',
    finalBillsTitle: 'अंतिम बिल',
    finalBillLabel: 'अंतिम बिल',
    viewBtn: 'देखें',
    cycleLabel: 'चक्र',
    dueDate: 'अंतिम तिथि',
    cycleBill: 'अवधि बिल',
    prevDueIncl: 'पिछला बाकी शामिल',
    advanceCredit: 'एडवांस जमा',
    share: 'शेयर',
    receiptPrint: 'रसीद / प्रिंट',
    openingBalanceTitle: 'पिछला / पुराना बाकी',
    openingBalanceDesc: 'ग्राहक जोड़ते समय दर्ज बकाया राशि',
    noBills: 'अभी कोई बिल रिकॉर्ड नहीं है।',
    noPayments: 'कोई भुगतान दर्ज नहीं है।',
    noDaily: 'कोई दैनिक दूध रिकॉर्ड नहीं है।',
    noNoMilk: 'कोई छुट्टी / दूध न जाने का दिन नहीं है।',
    noAudit: 'कोई गतिविधि लॉग उपलब्ध नहीं है।',
    editPayment: 'भुगतान संपादित करें',
    amountRs: 'रकम (रु)',
    method: 'माध्यम',
    cash: 'नगद',
    bank: 'बैंक',
    full: 'पूर्ण',
    partial: 'आंशिक',
    advanceType: 'एडवांस',
    editReasonPlaceholder: 'संशोधन कारण / टिप्पणी...',
    cancel: 'रद्द',
    saveUpdate: 'अपडेट सेव',
    receiptNo: 'रसीद',
    period: 'अवधि',
    editHistory: 'संशोधन इतिहास',
    morning: 'सुबह',
    evening: 'शाम',
    noMilkBadge: 'दूध नहीं गया',
    reason: 'कारण',
    defaultNoMilkReason: 'छुट्टी / दूध नहीं गया',
    totalPaidSummary: 'कुल प्राप्त भुगतान',
    totalFilteredSummary: 'कुल',
    noMilkSummary: 'कुल दूध न जाने के दिन',
    statusPaid: 'चुकता',
    statusPartial: 'आंशिक',
    statusOverdue: 'समय पार',
    statusDue: 'बाकी',
    auditCreated: 'बनाया',
    auditUpdated: 'अपडेट',
    auditCancelled: 'रद्द',
  },
  ne: {
    start: 'सुरु',
    perDay: 'दिन',
    perLtr: 'L',
    active: 'सक्रिय',
    stopped: 'रोकिएको',
    inactive: 'निष्क्रिय',
    totalMilk: 'कुल दूध',
    totalBill: 'कुल बिल',
    received: 'प्राप्त',
    due: 'बाँकी',
    advance: 'एडभान्स',
    settled: 'चुक्ता',
    suppliedDays: 'दूध गयो',
    noMilkShort: 'गएन',
    priorShort: 'पुरानो बाँकी',
    receipts: 'रसिद',
    days: 'दिन',
    tabBills: 'बिल',
    tabPayments: 'भुक्तानी',
    tabDaily: 'दैनिक',
    tabNoMilk: 'छुट्टी',
    tabAudit: 'लग',
    searchPlaceholder: 'मिति (2083-...), रसिद वा विवरण खोज्नुहोस्...',
    finalBillsTitle: 'अन्तिम बिलहरू',
    finalBillLabel: 'अन्तिम बिल',
    viewBtn: 'हेर्नुहोस्',
    cycleLabel: 'चक्र',
    dueDate: 'अन्तिम मिति',
    cycleBill: 'अवधि बिल',
    prevDueIncl: 'अघिल्लो बाँकी सहित',
    advanceCredit: 'एडभान्स जमा',
    share: 'सेयर',
    receiptPrint: 'रसिद / प्रिन्ट',
    openingBalanceTitle: 'अघिल्लो / पुरानो बाँकी',
    openingBalanceDesc: 'ग्राहक दर्ता गर्दाको पुरानो बाँकी रकम',
    noBills: 'अहिले कुनै बिल रेकर्ड छैन।',
    noPayments: 'कुनै भुक्तानी भेटिएन।',
    noDaily: 'कुनै दैनिक रेकर्ड भेटिएन।',
    noNoMilk: 'कुनै दूध नदिएको दिन दर्ता छैन।',
    noAudit: 'कुनै गतिविधि लग उपलब्ध छैन।',
    editPayment: 'भुक्तानी सम्पादन',
    amountRs: 'रकम (रु)',
    method: 'माध्यम',
    cash: 'नगद',
    bank: 'बैंक',
    full: 'पूर्ण',
    partial: 'आंशिक',
    advanceType: 'एडभान्स',
    editReasonPlaceholder: 'संशोधन कारण / टिप्पणी...',
    cancel: 'रद्द',
    saveUpdate: 'अपडेट सेभ',
    receiptNo: 'रसिद',
    period: 'अवधि',
    editHistory: 'संशोधन इतिहास',
    morning: 'बिहान',
    evening: 'बेलुका',
    noMilkBadge: 'दूध गएन',
    reason: 'कारण',
    defaultNoMilkReason: 'छुट्टी / दूध गएन',
    totalPaidSummary: 'कुल प्राप्त भुक्तानी',
    totalFilteredSummary: 'कुल',
    noMilkSummary: 'कुल दूध नदिएको दिन',
    statusPaid: 'चुक्ता',
    statusPartial: 'आंशिक',
    statusOverdue: 'म्याद नाघ्यो',
    statusDue: 'बाँकी',
    auditCreated: 'सिर्जना',
    auditUpdated: 'अपडेट',
    auditCancelled: 'रद्द',
  },
  en: {
    start: 'Start',
    perDay: 'day',
    perLtr: 'L',
    active: 'Active',
    stopped: 'Stopped',
    inactive: 'Inactive',
    totalMilk: 'Total Milk',
    totalBill: 'Total Bill',
    received: 'Received',
    due: 'Balance',
    advance: 'Advance',
    settled: 'Settled',
    suppliedDays: 'Delivered',
    noMilkShort: 'Skipped',
    priorShort: 'Opening due',
    receipts: 'receipts',
    days: 'days',
    tabBills: 'Bills',
    tabPayments: 'Paid',
    tabDaily: 'Daily',
    tabNoMilk: 'Skipped',
    tabAudit: 'Log',
    searchPlaceholder: 'Search BS date (2083-...), receipt or note...',
    finalBillsTitle: 'Final Bills',
    finalBillLabel: 'Final Bill',
    viewBtn: 'View',
    cycleLabel: 'Cycle',
    dueDate: 'Due',
    cycleBill: 'Cycle Bill',
    prevDueIncl: 'Includes prior due',
    advanceCredit: 'Advance Credit',
    share: 'Share',
    receiptPrint: 'Receipt / Print',
    openingBalanceTitle: 'Opening / Prior Balance',
    openingBalanceDesc: 'Previous balance carried in at registration',
    noBills: 'No billing records yet.',
    noPayments: 'No payments recorded yet.',
    noDaily: 'No daily milk records yet.',
    noNoMilk: 'No skipped milk days recorded.',
    noAudit: 'No activity logs yet.',
    editPayment: 'Edit Payment',
    amountRs: 'Amount (Rs)',
    method: 'Method',
    cash: 'Cash',
    bank: 'Bank',
    full: 'Full',
    partial: 'Partial',
    advanceType: 'Advance',
    editReasonPlaceholder: 'Reason for update / note...',
    cancel: 'Cancel',
    saveUpdate: 'Save Update',
    receiptNo: 'Receipt',
    period: 'Period',
    editHistory: 'Edit History',
    morning: 'Morning',
    evening: 'Evening',
    noMilkBadge: 'No Milk',
    reason: 'Reason',
    defaultNoMilkReason: 'Skipped / No Milk',
    totalPaidSummary: 'Total Paid',
    totalFilteredSummary: 'Total',
    noMilkSummary: 'Total skipped days',
    statusPaid: 'Paid',
    statusPartial: 'Partial',
    statusOverdue: 'Overdue',
    statusDue: 'Due',
    auditCreated: 'Created',
    auditUpdated: 'Updated',
    auditCancelled: 'Cancelled',
  },
} as const;

function getAuditBadgeMeta(
  action: MilkAuditLog['action'],
  lk: LangKey
): { label: string; cls: string } {
  const map: Record<
    MilkAuditLog['action'],
    { hi: string; ne: string; en: string; cls: string }
  > = {
    create_customer: {
      hi: 'नया ग्राहक',
      ne: 'नयाँ ग्राहक',
      en: 'New Customer',
      cls: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60',
    },
    update_customer: {
      hi: 'विवरण अपडेट',
      ne: 'विवरण अपडेट',
      en: 'Profile Updated',
      cls: 'bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] border-[#C7D7FE] dark:border-[#23417A]',
    },
    status_change: {
      hi: 'स्थिति बदली',
      ne: 'स्थिति परिवर्तन',
      en: 'Status Changed',
      cls: 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/60',
    },
    daily_entry: {
      hi: 'दैनिक दूध',
      ne: 'दैनिक दूध',
      en: 'Daily Milk',
      cls: 'bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] border-[#C7D7FE] dark:border-[#23417A]',
    },
    edit_daily_entry: {
      hi: 'दूध संपादन',
      ne: 'दूध सम्पादन',
      en: 'Milk Edited',
      cls: 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800/60',
    },
    delete_daily_entry: {
      hi: 'दूध हटाया',
      ne: 'दूध हटाइयो',
      en: 'Milk Deleted',
      cls: 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/60',
    },
    no_milk_day: {
      hi: 'छुट्टी / नहीं गया',
      ne: 'दूध गएन',
      en: 'No Milk Day',
      cls: 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/60',
    },
    end_bill: {
      hi: 'अंतिम बिल',
      ne: 'अन्तिम बिल',
      en: 'Final Bill',
      cls: 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/60',
    },
    payment_received: {
      hi: 'भुगतान प्राप्त',
      ne: 'भुक्तानी प्राप्त',
      en: 'Payment Received',
      cls: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60',
    },
    edit_payment: {
      hi: 'भुगतान संपादन',
      ne: 'भुक्तानी सम्पादन',
      en: 'Payment Edited',
      cls: 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/60',
    },
    delete_payment: {
      hi: 'भुगतान हटाया',
      ne: 'भुक्तानी हटाइयो',
      en: 'Payment Deleted',
      cls: 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/60',
    },
    rate_change: {
      hi: 'दर बदली',
      ne: 'दर परिवर्तन',
      en: 'Rate Changed',
      cls: 'bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-800/60',
    },
  };
  const entry = map[action];
  if (!entry) {
    return {
      label: action.replace(/_/g, ' '),
      cls: 'bg-[#F2F4F7] dark:bg-[#17243D] text-[#344054] dark:text-[#CBD5E1] border-[#E4EAF2] dark:border-[#22314F]',
    };
  }
  return { label: entry[lk], cls: entry.cls };
}

export const CustomerHistoryModal: React.FC<CustomerHistoryModalProps> = ({
  isOpen,
  onClose,
  customer,
  activeTab,
  onChangeTab,
  dailyRecords,
  payments,
  noMilkDays,
  auditLogs,
  finalBills,
  onEditDailyRecord,
  onDeleteDailyRecord,
  onUpdatePayment,
  onDeletePayment,
  onDeleteNoMilkDay,
  onViewReceipt,
  onShareWhatsAppBill,
  onShareWhatsAppReceipt,
  onViewFinalBill,
  language = 'ne',
}) => {
  const lk = getLangKey(language);
  const t = HISTORY_COPY[lk];
  const trData = (v?: string | null) =>
    cleanDisplayText(translateUserData(cleanDisplayText(v, lk), language), lk);
  const trNum = (v: string | number) => localizeNumberString(v, language);

  const [searchTerm, setSearchTerm] = useState('');
  const [editingPaymentId, setEditingPaymentId] = useState<string | null>(null);
  const [editPayAmount, setEditPayAmount] = useState('');
  const [editPayMethod, setEditPayMethod] = useState<MilkPaymentMethod>('cash');
  const [editPayNote, setEditPayNote] = useState('');

  useEffect(() => {
    setSearchTerm('');
    setEditingPaymentId(null);
  }, [isOpen, customer?.id]);

  // All real records for this customer (unsorted/filtered)
  const allCustDaily = useMemo(
    () =>
      customer
        ? dailyRecords
            .filter((r) => r.customerId === customer.id)
            .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt)
        : [],
    [customer, dailyRecords]
  );

  const allCustPayments = useMemo(
    () =>
      customer
        ? payments
            .filter((p) => p.customerId === customer.id)
            .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt)
        : [],
    [customer, payments]
  );

  const allCustNoMilk = useMemo(
    () =>
      customer
        ? noMilkDays
            .filter((n) => n.customerId === customer.id)
            .sort((a, b) => b.isoDate.localeCompare(a.isoDate) || b.createdAt - a.createdAt)
        : [],
    [customer, noMilkDays]
  );

  const allCustAudits = useMemo(
    () =>
      customer
        ? auditLogs
            .filter((a) => a.customerId === customer.id)
            .sort((a, b) => b.timestamp - a.timestamp)
        : [],
    [customer, auditLogs]
  );

  const custCycles = useMemo(
    () => (customer ? calculateCustomerBillingCycles(customer) : []),
    [customer, dailyRecords, payments]
  );

  // Real reconciled summary computed strictly from actual records
  const summary = useMemo(() => {
    const totalMilkLtr =
      Math.round(
        allCustDaily
          .filter((r) => !r.isNoMilk)
          .reduce((sum, r) => sum + (r.totalMilk || 0), 0) * 100
      ) / 100;
    const suppliedDays = allCustDaily.filter((r) => !r.isNoMilk && (r.totalMilk || 0) > 0).length;
    const milkAmountTotal = Math.round(
      allCustDaily
        .filter((r) => !r.isNoMilk)
        .reduce((sum, r) => sum + (r.totalAmount || 0), 0)
    );
    const noMilkDateSet = new Set<string>();
    allCustNoMilk.forEach((n) => noMilkDateSet.add(n.bsDate));
    allCustDaily.forEach((r) => {
      if (r.isNoMilk) noMilkDateSet.add(r.bsDate);
    });
    const openingBalance = Math.max(0, Math.round(customer?.openingBalance || 0));
    const totalBilled = milkAmountTotal + openingBalance;
    const totalPaid = Math.round(
      allCustPayments.reduce((sum, p) => sum + (p.amount || 0), 0)
    );
    const netBalance = totalBilled - totalPaid;

    return {
      totalMilkLtr,
      suppliedDays,
      noMilkCount: noMilkDateSet.size,
      milkAmountTotal,
      openingBalance,
      totalBilled,
      totalPaid,
      netBalance,
      receiptCount: allCustPayments.length,
    };
  }, [allCustDaily, allCustNoMilk, allCustPayments, customer?.openingBalance]);

  const custPayments = useMemo(() => {
    const q = searchTerm.toLowerCase().trim();
    return allCustPayments.filter(
      (p) =>
        !q ||
        p.bsDate.includes(q) ||
        p.receiptNumber.toLowerCase().includes(q) ||
        p.paymentMethod.toLowerCase().includes(q) ||
        (p.transactionRef || '').toLowerCase().includes(q) ||
        (p.note || '').toLowerCase().includes(q)
    );
  }, [allCustPayments, searchTerm]);

  const custDaily = useMemo(() => {
    const q = searchTerm.toLowerCase().trim();
    return allCustDaily.filter(
      (r) => !q || r.bsDate.includes(q) || (r.note || '').toLowerCase().includes(q)
    );
  }, [allCustDaily, searchTerm]);

  const filteredDailyTotals = useMemo(() => {
    const milkLtr =
      Math.round(
        custDaily.filter((r) => !r.isNoMilk).reduce((s, r) => s + (r.totalMilk || 0), 0) * 100
      ) / 100;
    const amount = Math.round(
      custDaily.filter((r) => !r.isNoMilk).reduce((s, r) => s + (r.totalAmount || 0), 0)
    );
    return { count: custDaily.length, milkLtr, amount };
  }, [custDaily]);

  const filteredPaymentTotal = useMemo(
    () => Math.round(custPayments.reduce((s, p) => s + (p.amount || 0), 0)),
    [custPayments]
  );

  const custNoMilk = useMemo(() => {
    const q = searchTerm.toLowerCase().trim();
    return allCustNoMilk.filter(
      (n) => !q || n.bsDate.includes(q) || (n.reason || '').toLowerCase().includes(q)
    );
  }, [allCustNoMilk, searchTerm]);

  const custAudits = useMemo(() => {
    const q = searchTerm.toLowerCase().trim();
    return allCustAudits.filter(
      (a) =>
        !q ||
        a.description.toLowerCase().includes(q) ||
        (a.targetDateBS || '').includes(q) ||
        a.action.toLowerCase().includes(q)
    );
  }, [allCustAudits, searchTerm]);

  const custFinalBills = useMemo(() => {
    if (!customer) return [];
    return finalBills
      .filter((b) => b.customerId === customer.id)
      .sort((a, b) => b.generatedAt - a.generatedAt);
  }, [customer, finalBills]);

  if (!isOpen || !customer) return null;

  const dailyDefaultLtr =
    Math.round(((customer.morningMilk || 0) + (customer.eveningMilk || 0)) * 100) / 100;
  const custInitial = (customer.name || '?').trim().charAt(0).toUpperCase();

  const getMethodLabel = (method: MilkPaymentMethod) => {
    if (method === 'cash') return t.cash;
    if (method === 'bank') return t.bank;
    if (method === 'esewa') return 'eSewa';
    if (method === 'khalti') return 'Khalti';
    return 'QR';
  };

  const getTypeLabel = (type: MilkPayment['paymentType']) => {
    if (type === 'full') return t.full;
    if (type === 'advance') return t.advanceType;
    return t.partial;
  };

  const getBillStatusMeta = (status: MonthlyMilkBill['status']) => {
    if (status === 'paid') {
      return {
        label: t.statusPaid,
        cls: 'bg-emerald-100 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300',
      };
    }
    if (status === 'overdue') {
      return {
        label: t.statusOverdue,
        cls: 'bg-rose-100 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300',
      };
    }
    if (status === 'partial') {
      return {
        label: t.statusPartial,
        cls: 'bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD]',
      };
    }
    return {
      label: t.statusDue,
      cls: 'bg-amber-100 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300',
    };
  };

  const tabs: Array<{
    key: 'bills' | 'payments' | 'daily' | 'nomilk' | 'audit';
    label: string;
    count: number;
  }> = [
    { key: 'bills', label: t.tabBills, count: custCycles.length },
    { key: 'payments', label: t.tabPayments, count: allCustPayments.length },
    { key: 'daily', label: t.tabDaily, count: allCustDaily.length },
    { key: 'nomilk', label: t.tabNoMilk, count: allCustNoMilk.length },
    { key: 'audit', label: t.tabAudit, count: allCustAudits.length },
  ];

  const statusLabel =
    customer.status === 'active'
      ? t.active
      : customer.status === 'stopped'
      ? t.stopped
      : t.inactive;

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[55] bg-black/60 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150"
    >
      <div className="bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] w-full max-w-lg max-h-[94vh] rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header — Customer-first, clean real metadata, zero raw machine IDs */}
        <div className="px-4 py-3.5 bg-[#12316B] dark:bg-[#0F1B33] border-b border-[#0E2654] dark:border-[#1E325C] text-white shrink-0 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              {customer.photoUrl ? (
                <img
                  src={customer.photoUrl}
                  alt={customer.name}
                  className="w-10 h-10 rounded-xl object-cover border border-white/25 shrink-0"
                />
              ) : (
                <div
                  data-no-translate="true"
                  className="w-10 h-10 rounded-xl bg-white/15 border border-white/20 flex items-center justify-center text-sm font-black text-white shrink-0"
                >
                  {custInitial}
                </div>
              )}
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <h3 data-no-translate="true" className="text-[15px] font-bold truncate leading-tight">
                    {customer.name}
                  </h3>
                  <span
                    className={`text-[9.5px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
                      customer.status === 'active'
                        ? 'bg-emerald-500/25 text-emerald-100 border border-emerald-400/30'
                        : 'bg-white/15 text-[#CBD8F5] border border-white/20'
                    }`}
                  >
                    {statusLabel}
                  </span>
                </div>
                <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-[#CBD8F5] font-medium tabular-nums mt-0.5">
                  <span>
                    {t.start}: {trNum(customer.startBsDate || customer.startDate)}
                  </span>
                  <span>·</span>
                  <span>
                    रु {formatMoney(customer.milkRate, trNum)}/{t.perLtr}
                  </span>
                  <span>·</span>
                  <span>
                    {formatLiters(dailyDefaultLtr, trNum)} {t.perLtr}/{t.perDay}
                  </span>
                  {customer.mobile && (
                    <>
                      <span>·</span>
                      <span className="inline-flex items-center gap-0.5">
                        <Phone className="w-2.5 h-2.5" />
                        {customer.mobile}
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="बन्द गर्नुहोस्"
              className="w-8 h-8 rounded-lg bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer shrink-0 transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Live Reconciled 4-KPI Summary Strip */}
          <div className="grid grid-cols-4 gap-1.5 tabular-nums">
            <div className="rounded-xl bg-white/10 border border-white/15 px-2 py-2 text-center">
              <div className="text-[9.5px] font-semibold text-[#CBD8F5] leading-tight">
                {t.totalMilk}
              </div>
              <div className="text-[13px] font-bold text-white leading-tight mt-0.5">
                {formatLiters(summary.totalMilkLtr, trNum)} L
              </div>
              <div className="text-[9px] text-[#93C5FD] leading-tight mt-0.5">
                {trNum(summary.suppliedDays)} {t.days}
              </div>
            </div>

            <div className="rounded-xl bg-white/10 border border-white/15 px-2 py-2 text-center">
              <div className="text-[9.5px] font-semibold text-[#CBD8F5] leading-tight">
                {t.totalBill}
              </div>
              <div className="text-[13px] font-bold text-white leading-tight mt-0.5">
                रु {formatMoney(summary.totalBilled, trNum)}
              </div>
              <div className="text-[9px] text-[#CBD8F5]/80 leading-tight mt-0.5 truncate">
                {summary.openingBalance > 0
                  ? `+${formatMoney(summary.openingBalance, trNum)}`
                  : `${trNum(custCycles.length)} ${t.cycleLabel}`}
              </div>
            </div>

            <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/25 px-2 py-2 text-center">
              <div className="text-[9.5px] font-semibold text-emerald-100 leading-tight">
                {t.received}
              </div>
              <div className="text-[13px] font-bold text-emerald-200 leading-tight mt-0.5">
                रु {formatMoney(summary.totalPaid, trNum)}
              </div>
              <div className="text-[9px] text-emerald-100/80 leading-tight mt-0.5">
                {trNum(summary.receiptCount)} {t.receipts}
              </div>
            </div>

            <div
              className={`rounded-xl px-2 py-2 text-center border ${
                summary.netBalance > 0
                  ? 'bg-rose-500/20 border-rose-400/35'
                  : 'bg-emerald-500/20 border-emerald-400/35'
              }`}
            >
              <div
                className={`text-[9.5px] font-semibold leading-tight ${
                  summary.netBalance > 0 ? 'text-rose-100' : 'text-emerald-100'
                }`}
              >
                {summary.netBalance > 0
                  ? t.due
                  : summary.netBalance < 0
                  ? t.advance
                  : t.settled}
              </div>
              <div
                className={`text-[13px] font-bold leading-tight mt-0.5 ${
                  summary.netBalance > 0 ? 'text-rose-100' : 'text-emerald-100'
                }`}
              >
                रु {formatMoney(Math.abs(summary.netBalance), trNum)}
              </div>
              <div
                className={`text-[9px] leading-tight mt-0.5 ${
                  summary.netBalance > 0 ? 'text-rose-200/85' : 'text-emerald-200/85'
                }`}
              >
                {summary.noMilkCount > 0
                  ? `${t.noMilkShort}: ${trNum(summary.noMilkCount)}`
                  : t.suppliedDays}
              </div>
            </div>
          </div>
        </div>

        {/* 5 Equal Tabs — fits 390px cleanly with ZERO clipping */}
        <div className="px-2.5 py-2 border-b border-[#E4EAF2] dark:border-[#22314F] bg-[#F7F9FC] dark:bg-[#0B1220] grid grid-cols-5 gap-1 shrink-0">
          {tabs.map((tab) => {
            const isActive = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => {
                  playTapSound();
                  onChangeTab(tab.key);
                }}
                className={`px-1 py-1.5 rounded-xl flex flex-col items-center justify-center transition cursor-pointer leading-tight ${
                  isActive
                    ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white shadow-sm'
                    : 'bg-white dark:bg-[#111B2E] text-[#475467] dark:text-[#94A3B8] border border-[#E4EAF2] dark:border-[#22314F] hover:border-[#C7D7FE]'
                }`}
              >
                <span className="text-[11px] font-bold whitespace-nowrap">{tab.label}</span>
                <span
                  className={`text-[10px] font-bold tabular-nums mt-0.5 px-1.5 rounded-full ${
                    isActive
                      ? 'bg-white/20 text-white'
                      : 'bg-[#F2F4F7] dark:bg-[#17243D] text-[#667085] dark:text-[#94A3B8]'
                  }`}
                >
                  {trNum(tab.count)}
                </span>
              </button>
            );
          })}
        </div>

        {/* Search Filter */}
        {activeTab !== 'bills' && (
          <div className="px-3.5 pt-2.5 shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#667085] dark:text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={t.searchPlaceholder}
                className="w-full pl-8 pr-8 py-2 text-xs font-medium rounded-xl bg-[#F7F9FC] dark:bg-[#0D1526] border border-[#E4EAF2] dark:border-[#22314F] text-[#172B4D] dark:text-[#EFF4FB] placeholder:text-[#98A2B3] focus:border-[#155EEF] dark:focus:border-[#3B82F6] focus:outline-none"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#98A2B3] hover:text-[#475467] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Tab Body */}
        <div className="p-3.5 overflow-y-auto space-y-2.5 flex-1 tabular-nums bg-[#F7F9FC]/60 dark:bg-[#0B1220]/40">
          {/* TAB 1: MONTHLY BILLS & FINAL BILLS */}
          {activeTab === 'bills' && (
            <div className="space-y-2.5">
              {/* Opening / Prior balance row if present */}
              {summary.openingBalance > 0 && (() => {
                const settledOpening = Math.min(summary.openingBalance, summary.totalPaid);
                const unpaidOpening = Math.max(0, summary.openingBalance - settledOpening);
                return (
                  <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800/50 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-bold text-amber-950 dark:text-amber-200">
                        {t.openingBalanceTitle}
                      </div>
                      <div className="text-[11px] text-amber-800 dark:text-amber-300/90">
                        {settledOpening > 0
                          ? `${t.received}: रु ${formatMoney(settledOpening, trNum)} · ${
                              unpaidOpening > 0
                                ? `${t.due}: रु ${formatMoney(unpaidOpening, trNum)}`
                                : t.settled
                            }`
                          : t.openingBalanceDesc}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="text-sm font-bold text-amber-900 dark:text-amber-200 block leading-tight">
                        रु {formatMoney(summary.openingBalance, trNum)}
                      </span>
                      {settledOpening > 0 && unpaidOpening === 0 && (
                        <span className="text-[9.5px] font-bold text-emerald-700 dark:text-emerald-400">
                          {t.settled}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* Final Bills */}
              {custFinalBills.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[10.5px] font-bold text-rose-700 dark:text-rose-400 tracking-wide px-0.5">
                    {t.finalBillsTitle} ({trNum(custFinalBills.length)})
                  </div>
                  {custFinalBills.map((fb) => (
                    <div
                      key={fb.id}
                      className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50 flex items-center justify-between text-xs gap-2"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="font-bold text-rose-950 dark:text-rose-200">
                          {t.finalBillLabel} · {trNum(fb.startDateBS)} → {trNum(fb.endDateBS)}
                        </div>
                        <div className="text-[11px] text-rose-700 dark:text-rose-300 font-medium">
                          {t.totalMilk}: {formatLiters(fb.totalMilkLtr, trNum)} L · रु{' '}
                          {formatMoney(fb.totalMilkAmount, trNum)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onViewFinalBill(fb)}
                        className="px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-bold cursor-pointer shrink-0 transition"
                      >
                        {t.viewBtn}
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {custCycles.length === 0 && custFinalBills.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <History className="w-8 h-8 mx-auto text-[#98A2B3] dark:text-[#475569]" />
                  <p className="text-xs font-medium text-[#667085] dark:text-[#94A3B8]">
                    {t.noBills}
                  </p>
                </div>
              ) : (
                custCycles.map((bill) => {
                  const statusMeta = getBillStatusMeta(bill.status);
                  return (
                    <div
                      key={bill.id}
                      className="p-3.5 rounded-xl bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] shadow-sm space-y-2.5 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold text-[13px] text-[#172B4D] dark:text-[#EFF4FB] leading-snug">
                            {t.cycleLabel} #{trNum(bill.cycleNumber)} · {trNum(bill.cycleName)}
                          </div>
                          <div className="text-[11px] text-[#667085] dark:text-[#94A3B8] font-medium mt-0.5 space-y-0.5">
                            <div>
                              {trNum(bill.fromBsDate)} → {trNum(bill.toBsDate)} (
                              {trNum(bill.totalDays)} {t.days})
                            </div>
                            <div className="text-[10.5px] opacity-90">
                              {t.dueDate}: {trNum(bill.dueDateBS)}
                            </div>
                          </div>
                        </div>
                        <span
                          className={`text-[10.5px] font-bold px-2 py-0.5 rounded-md shrink-0 ${statusMeta.cls}`}
                        >
                          {statusMeta.label}
                        </span>
                      </div>

                      {/* Delivery counts */}
                      <div className="flex items-center flex-wrap gap-1.5 text-[10.5px] font-semibold">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300">
                          <CheckCircle2 className="w-3 h-3" />
                          {t.suppliedDays}: {trNum(bill.suppliedDays)} {t.days}
                        </span>
                        {bill.noMilkDays > 0 && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300">
                            <CalendarOff className="w-3 h-3" />
                            {t.noMilkShort}: {trNum(bill.noMilkDays)} {t.days}
                          </span>
                        )}
                        {(bill.advanceCredit || 0) > 0 && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300">
                            {t.advanceCredit}: रु {formatMoney(bill.advanceCredit || 0, trNum)}
                          </span>
                        )}
                      </div>

                      {/* Reconciled 4-cell cycle ledger */}
                      <div className="grid grid-cols-4 gap-1 bg-[#F7F9FC] dark:bg-[#0D1526] p-2.5 rounded-lg border border-[#E4EAF2] dark:border-[#22314F] text-center">
                        <div>
                          <span className="text-[10px] font-medium text-[#667085] dark:text-[#94A3B8] block">
                            {t.totalMilk.split(' ').pop()}
                          </span>
                          <span className="text-[12px] text-[#172B4D] dark:text-[#EFF4FB] font-bold">
                            {formatLiters(bill.totalMilkLtr, trNum)} L
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] font-medium text-[#667085] dark:text-[#94A3B8] block">
                            {t.cycleBill}
                          </span>
                          <span className="text-[12px] text-[#172B4D] dark:text-[#EFF4FB] font-bold">
                            रु {formatMoney(bill.currentBillAmount, trNum)}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] font-medium text-[#667085] dark:text-[#94A3B8] block">
                            {t.received}
                          </span>
                          <span className="text-[12px] text-emerald-700 dark:text-emerald-400 font-bold">
                            रु {formatMoney(bill.allocatedPaid || 0, trNum)}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] font-medium text-[#667085] dark:text-[#94A3B8] block">
                            {t.due}
                          </span>
                          <span
                            className={`text-[12px] font-bold ${
                              bill.remainingBalance > 0
                                ? 'text-rose-700 dark:text-rose-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            रु {formatMoney(bill.remainingBalance, trNum)}
                          </span>
                        </div>
                      </div>

                      {bill.previousPendingAmount > 0 && (
                        <div className="flex items-center gap-1.5 text-[10.5px] font-medium text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/25 border border-amber-200/70 dark:border-amber-800/40 rounded-lg px-2.5 py-1.5">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {t.prevDueIncl}: +रु {formatMoney(bill.previousPendingAmount, trNum)}
                          </span>
                        </div>
                      )}

                      <div className="flex items-center justify-end gap-1.5 pt-0.5">
                        <button
                          type="button"
                          onClick={() => onShareWhatsAppBill(customer, bill)}
                          className="px-3 py-1.5 rounded-lg bg-[#EFF4FF] dark:bg-[#162B52] hover:bg-[#DCE7FF] text-[#155EEF] dark:text-[#93C5FD] border border-[#C7D7FE] dark:border-[#23417A] text-[11px] font-bold flex items-center gap-1.5 cursor-pointer transition"
                        >
                          <Share2 className="w-3 h-3" />
                          <span>{t.share}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onViewReceipt(customer, null, bill)}
                          className="px-3 py-1.5 rounded-lg bg-[#12316B] hover:bg-[#0E2654] dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8] text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer transition"
                        >
                          <Printer className="w-3 h-3" />
                          <span>{t.receiptPrint}</span>
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* TAB 2: PAYMENTS (NEWEST FIRST + LOCALIZED + INLINE EDIT) */}
          {activeTab === 'payments' && (
            <div className="space-y-2">
              {custPayments.length > 0 && (
                <div className="px-3 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-800/50 flex items-center justify-between text-[11.5px] font-bold text-emerald-900 dark:text-emerald-200">
                  <span>
                    {t.totalPaidSummary} ({trNum(custPayments.length)} {t.receipts})
                  </span>
                  <span className="text-sm">रु {formatMoney(filteredPaymentTotal, trNum)}</span>
                </div>
              )}

              {custPayments.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <Wallet className="w-8 h-8 mx-auto text-[#98A2B3] dark:text-[#475569]" />
                  <p className="text-xs font-medium text-[#667085] dark:text-[#94A3B8]">
                    {t.noPayments}
                  </p>
                </div>
              ) : (
                custPayments.map((pay) => {
                  const isEditing = editingPaymentId === pay.id;
                  return (
                    <div
                      key={pay.id}
                      className="p-3.5 rounded-xl bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] shadow-sm space-y-2 text-xs"
                    >
                      {isEditing ? (
                        <div className="space-y-2.5 bg-[#F7F9FC] dark:bg-[#0D1526] p-3 rounded-lg border border-[#155EEF] dark:border-[#3B82F6]">
                          <div className="font-bold text-[#155EEF] dark:text-[#93C5FD]">
                            {t.editPayment} ({pay.receiptNumber})
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="text-[10px] font-bold text-[#667085] dark:text-[#94A3B8] block mb-1">
                                {t.amountRs}
                              </label>
                              <input
                                type="number"
                                inputMode="decimal"
                                value={editPayAmount}
                                onChange={(e) => setEditPayAmount(e.target.value)}
                                className="w-full p-2 rounded-lg border border-[#E4EAF2] dark:border-[#22314F] bg-white dark:bg-[#111B2E] text-[#172B4D] dark:text-[#EFF4FB] font-bold text-xs focus:outline-none focus:border-[#155EEF]"
                              />
                            </div>
                            <div>
                              <label className="text-[10px] font-bold text-[#667085] dark:text-[#94A3B8] block mb-1">
                                {t.method}
                              </label>
                              <select
                                value={editPayMethod}
                                onChange={(e) =>
                                  setEditPayMethod(e.target.value as MilkPaymentMethod)
                                }
                                className="w-full p-2 rounded-lg border border-[#E4EAF2] dark:border-[#22314F] bg-white dark:bg-[#111B2E] text-[#172B4D] dark:text-[#EFF4FB] font-bold text-xs focus:outline-none focus:border-[#155EEF]"
                              >
                                <option value="cash">{t.cash}</option>
                                <option value="esewa">eSewa</option>
                                <option value="khalti">Khalti</option>
                                <option value="bank">{t.bank}</option>
                                <option value="qr">QR</option>
                              </select>
                            </div>
                          </div>
                          <input
                            type="text"
                            value={editPayNote}
                            onChange={(e) => setEditPayNote(e.target.value)}
                            placeholder={t.editReasonPlaceholder}
                            className="w-full p-2 rounded-lg border border-[#E4EAF2] dark:border-[#22314F] bg-white dark:bg-[#111B2E] text-[#172B4D] dark:text-[#EFF4FB] text-xs font-medium focus:outline-none focus:border-[#155EEF]"
                          />
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingPaymentId(null)}
                              className="w-1/2 py-2 rounded-lg bg-[#EEF2F7] dark:bg-[#17243D] text-[#475467] dark:text-[#94A3B8] font-bold text-[11px] cursor-pointer"
                            >
                              {t.cancel}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const amt = parseFloat(editPayAmount) || 0;
                                if (amt > 0) {
                                  playSuccessSound();
                                  onUpdatePayment(pay.id, amt, editPayMethod, editPayNote);
                                  setEditingPaymentId(null);
                                }
                              }}
                              className="w-1/2 py-2 rounded-lg bg-[#155EEF] hover:bg-[#1249C4] dark:bg-[#2563EB] text-white font-bold text-[11px] cursor-pointer"
                            >
                              {t.saveUpdate}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-bold text-emerald-700 dark:text-emerald-400 text-[15px]">
                                  रु {formatMoney(pay.amount, trNum)}
                                </span>
                                <span className="text-[10px] font-bold bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] px-1.5 py-0.5 rounded">
                                  {getMethodLabel(pay.paymentMethod)}
                                </span>
                                <span className="text-[10px] font-bold bg-[#F2F4F7] dark:bg-[#17243D] text-[#475467] dark:text-[#CBD5E1] px-1.5 py-0.5 rounded">
                                  {getTypeLabel(pay.paymentType)}
                                </span>
                              </div>
                              <div className="text-[11px] text-[#667085] dark:text-[#94A3B8] font-medium">
                                {trNum(pay.bsDate)} BS · {t.receiptNo}: #{pay.receiptNumber}
                                {pay.transactionRef ? ` · Ref: ${pay.transactionRef}` : ''}
                              </div>
                              {pay.billingPeriod && (
                                <div className="text-[11px] text-[#155EEF] dark:text-[#93C5FD] font-semibold">
                                  {t.period}: {trNum(pay.billingPeriod)}
                                </div>
                              )}
                              {pay.note && (
                                <div className="text-[11px] text-[#475467] dark:text-[#CBD5E1] bg-[#F7F9FC] dark:bg-[#0D1526] rounded-md px-2 py-1 mt-1 inline-block">
                                  {trData(pay.note)}
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center justify-end gap-1.5 pt-1 border-t border-[#F2F4F7] dark:border-[#1E293B]">
                            <button
                              type="button"
                              onClick={() => onShareWhatsAppReceipt(customer, pay)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Share2 className="w-3 h-3" />
                              <span>{t.share}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onViewReceipt(customer, pay, null)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#F7F9FC] dark:bg-[#0D1526] border border-[#E4EAF2] dark:border-[#22314F] text-[#172B4D] dark:text-[#EFF4FB] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Receipt className="w-3 h-3" />
                              <span>{t.receiptNo}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingPaymentId(pay.id);
                                setEditPayAmount(String(pay.amount));
                                setEditPayMethod(pay.paymentMethod);
                                setEditPayNote(pay.note || '');
                              }}
                              className="p-1.5 rounded-lg bg-[#F7F9FC] dark:bg-[#0D1526] border border-[#E4EAF2] dark:border-[#22314F] text-[#667085] dark:text-[#94A3B8] hover:text-[#155EEF] cursor-pointer"
                              title={t.editPayment}
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeletePayment(pay)}
                              className="p-1.5 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                              title={t.cancel}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          {pay.auditHistory && pay.auditHistory.length > 1 && (
                            <div className="bg-amber-50 dark:bg-amber-950/25 rounded-lg p-2 border border-amber-200 dark:border-amber-800/50 text-[10.5px] text-amber-900 dark:text-amber-200 space-y-1">
                              <span className="font-bold block">{t.editHistory}:</span>
                              {pay.auditHistory.map((h, i) => (
                                <div key={i} className="flex items-start justify-between gap-2">
                                  <span>
                                    ·{' '}
                                    {h.action === 'created'
                                      ? t.auditCreated
                                      : h.action === 'cancelled'
                                      ? t.auditCancelled
                                      : t.auditUpdated}
                                    : {cleanDisplayText(h.note, lk)}
                                  </span>
                                  <span className="text-[9.5px] opacity-80 shrink-0">
                                    {formatShortDateTime(h.timestamp, lk)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* TAB 3: DAILY MILK RECORDS (NEWEST FIRST + CLEAR SPLIT) */}
          {activeTab === 'daily' && (
            <div className="space-y-1.5">
              {custDaily.length > 0 && (
                <div className="px-3 py-2 rounded-xl bg-[#EFF4FF] dark:bg-[#162B52] border border-[#C7D7FE] dark:border-[#23417A] flex items-center justify-between text-[11.5px] font-bold text-[#12316B] dark:text-[#DBEAFE]">
                  <span>
                    {t.totalFilteredSummary}: {trNum(filteredDailyTotals.count)} {t.days} ·{' '}
                    {formatLiters(filteredDailyTotals.milkLtr, trNum)} L
                  </span>
                  <span>रु {formatMoney(filteredDailyTotals.amount, trNum)}</span>
                </div>
              )}

              {custDaily.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <Droplets className="w-8 h-8 mx-auto text-[#98A2B3] dark:text-[#475569]" />
                  <p className="text-xs font-medium text-[#667085] dark:text-[#94A3B8]">
                    {t.noDaily}
                  </p>
                </div>
              ) : (
                custDaily.map((rec) => (
                  <div
                    key={rec.id}
                    className={`p-3 rounded-xl bg-white dark:bg-[#111B2E] border shadow-sm flex items-center justify-between text-xs gap-2 ${
                      rec.isNoMilk
                        ? 'border-rose-200 dark:border-rose-900/50'
                        : 'border-[#E4EAF2] dark:border-[#22314F]'
                    }`}
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span
                        className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${
                          rec.isNoMilk ? 'bg-rose-500' : 'bg-[#155EEF]'
                        }`}
                      />
                      <div className="min-w-0">
                        <div className="font-bold text-[#172B4D] dark:text-[#EFF4FB] flex items-center gap-1.5 flex-wrap">
                          <span>{trNum(rec.bsDate)} BS</span>
                          {rec.isNoMilk && (
                            <span className="text-[10px] bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/60 px-1.5 py-0.5 rounded font-bold">
                              {t.noMilkBadge}
                            </span>
                          )}
                        </div>
                        {rec.isNoMilk ? (
                          rec.note && (
                            <div className="text-[11px] text-[#667085] dark:text-[#94A3B8] mt-0.5 truncate">
                              {trData(rec.note)}
                            </div>
                          )
                        ) : (
                          <div className="text-[11px] text-[#667085] dark:text-[#94A3B8] font-medium mt-0.5">
                            {t.morning}: {formatLiters(rec.morningMilk, trNum)}L · {t.evening}:{' '}
                            {formatLiters(rec.eveningMilk, trNum)}L · @ रु{' '}
                            {formatMoney(rec.ratePerLtr, trNum)}/L
                            {rec.note ? ` · ${trData(rec.note)}` : ''}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <div className="text-right">
                        {rec.isNoMilk ? (
                          <div className="text-[11px] font-bold text-rose-600 dark:text-rose-400">
                            रु {trNum(0)}
                          </div>
                        ) : (
                          <>
                            <div className="text-[12px] font-bold text-[#172B4D] dark:text-[#EFF4FB] leading-tight">
                              रु {formatMoney(rec.totalAmount, trNum)}
                            </div>
                            <div className="text-[10.5px] font-semibold text-[#155EEF] dark:text-[#93C5FD] leading-tight">
                              {formatLiters(rec.totalMilk, trNum)} L
                            </div>
                          </>
                        )}
                      </div>
                      <div className="flex items-center gap-0.5 border-l border-[#F2F4F7] dark:border-[#1E293B] pl-1.5">
                        <button
                          type="button"
                          onClick={() => onEditDailyRecord(customer, rec)}
                          className="p-1.5 rounded-lg text-[#155EEF] dark:text-[#93C5FD] hover:bg-[#EFF4FF] dark:hover:bg-[#162B52] cursor-pointer"
                          title={t.editPayment}
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteDailyRecord(rec)}
                          className="p-1.5 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                          title={t.cancel}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* TAB 4: NO MILK DAYS (NEWEST FIRST) */}
          {activeTab === 'nomilk' && (
            <div className="space-y-1.5">
              {custNoMilk.length > 0 && (
                <div className="px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800/50 flex items-center justify-between text-[11.5px] font-bold text-amber-900 dark:text-amber-200">
                  <span>
                    {t.noMilkSummary}: {trNum(custNoMilk.length)} {t.days}
                  </span>
                  <span>रु {trNum(0)}</span>
                </div>
              )}

              {custNoMilk.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <CalendarOff className="w-8 h-8 mx-auto text-[#98A2B3] dark:text-[#475569]" />
                  <p className="text-xs font-medium text-[#667085] dark:text-[#94A3B8]">
                    {t.noNoMilk}
                  </p>
                </div>
              ) : (
                custNoMilk.map((nm) => (
                  <div
                    key={nm.id}
                    className="p-3 rounded-xl bg-white dark:bg-[#111B2E] border border-amber-200 dark:border-amber-800/50 shadow-sm flex items-center justify-between text-xs gap-2"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                        <CalendarOff className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                          {trNum(nm.bsDate)} BS
                        </div>
                        <div className="text-[11px] text-[#667085] dark:text-[#94A3B8] font-medium truncate">
                          {t.reason}:{' '}
                          {nm.reason ? trData(nm.reason) : t.defaultNoMilkReason} · रु {trNum(0)}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDeleteNoMilkDay(nm)}
                      className="p-1.5 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer shrink-0"
                      title={t.cancel}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          )}

          {/* TAB 5: ACTIVITY / AUDIT LOGS (CLEAN HUMAN LABELS) */}
          {activeTab === 'audit' && (
            <div className="space-y-1.5">
              {custAudits.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <ClipboardList className="w-8 h-8 mx-auto text-[#98A2B3] dark:text-[#475569]" />
                  <p className="text-xs font-medium text-[#667085] dark:text-[#94A3B8]">
                    {t.noAudit}
                  </p>
                </div>
              ) : (
                custAudits.map((log) => {
                  const meta = getAuditBadgeMeta(log.action, lk);
                  return (
                    <div
                      key={log.id}
                      className="p-3 rounded-xl bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] shadow-sm text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${meta.cls}`}
                        >
                          {meta.label}
                        </span>
                        <span className="text-[10px] text-[#667085] dark:text-[#94A3B8] inline-flex items-center gap-1 font-medium">
                          <Clock className="w-2.5 h-2.5" />
                          {formatShortDateTime(log.timestamp, lk)}
                        </span>
                      </div>
                      <div className="font-semibold text-[#172B4D] dark:text-[#EFF4FB] leading-snug">
                        {trData(log.description)}
                      </div>
                      {log.targetDateBS && (
                        <div className="text-[10.5px] text-[#155EEF] dark:text-[#93C5FD] font-semibold">
                          {trNum(log.targetDateBS)} BS
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

// -------------------------------------------------------------
// SECTION 14: DEDICATED REPORTS & STATEMENTS MODAL
// -------------------------------------------------------------

interface MilkReportsModalProps {
  isOpen: boolean;
  onClose: () => void;
  customers: MilkCustomer[];
  initialCustomer: MilkCustomer | null;
  dailyRecords: DailyMilkRecord[];
  payments: MilkPayment[];
  finalBills: MilkFinalBill[];
  showToast: (msg: string) => void;
  language?: Language;
}

type ReportKind = 'daily' | 'monthly' | 'custom_range' | 'all_time' | 'pending_statement' | 'final_bill';

export const MilkReportsModal: React.FC<MilkReportsModalProps> = ({
  isOpen,
  onClose,
  customers,
  initialCustomer,
  dailyRecords,
  payments,
  finalBills,
  showToast,
  language = 'ne',
}) => {
  const trData = (v?: string | null) => translateUserData(v || '', language);
  const trNum = (v: string | number) => localizeNumberString(v, language);
  const [selectedCustId, setSelectedCustId] = useState<string>(
    initialCustomer?.id || customers[0]?.id || ''
  );
  const [reportKind, setReportKind] = useState<ReportKind>('custom_range');
  const [fromDateISO, setFromDateISO] = useState<string>(() => {
    const c = initialCustomer || customers[0];
    return c?.startDate || getTodayISOLocal();
  });
  const [toDateISO, setToDateISO] = useState<string>(() => getTodayISOLocal());
  const [selectedCycleIndex, setSelectedCycleIndex] = useState<number>(0);

  useEffect(() => {
    if (!isOpen) return;
    const preferred = initialCustomer || customers[0];
    if (preferred) {
      setSelectedCustId(preferred.id);
      setFromDateISO(preferred.startDate || getTodayISOLocal());
      setToDateISO(getTodayISOLocal());
      setSelectedCycleIndex(0);
    }
  }, [isOpen, initialCustomer?.id]);

  const activeCustomer = useMemo(
    () => customers.find((c) => c.id === selectedCustId) || initialCustomer || customers[0] || null,
    [customers, selectedCustId, initialCustomer]
  );

  const custCycles = useMemo(
    () => (activeCustomer ? calculateCustomerBillingCycles(activeCustomer) : []),
    [activeCustomer, dailyRecords, payments]
  );

  const activeFinalBill = useMemo(
    () => (activeCustomer ? finalBills.find((b) => b.customerId === activeCustomer.id) || null : null),
    [activeCustomer, finalBills]
  );

  const billSummary = useMemo(() => {
    if (!activeCustomer) return null;

    let periodStartISO = activeCustomer.startDate;
    let periodEndISO = getTodayISOLocal();
    let title = 'दुध आपूर्ति तथा हिसाब बिल (MILK SUPPLY BILL)';
    let billNo: string | undefined;
    let includePostEnd = false;

    if (reportKind === 'daily') {
      periodStartISO = toDateISO;
      periodEndISO = toDateISO;
      title = 'दैनिक दुध बिल विवरण (DAY SUMMARY BILL)';
    } else if (reportKind === 'monthly') {
      const cyc = custCycles[selectedCycleIndex] || custCycles[0];
      if (cyc) {
        periodStartISO = cyc.fromIso;
        periodEndISO = cyc.toIso;
        title = `मासिक दुध बिल — चक्र #${cyc.cycleNumber} (${cyc.cycleName})`;
        billNo = `GD-C${cyc.cycleNumber}-${cyc.fromBsDate.replace(/-/g, '').slice(2)}`;
      }
    } else if (reportKind === 'custom_range') {
      periodStartISO = fromDateISO <= toDateISO ? fromDateISO : toDateISO;
      periodEndISO = fromDateISO <= toDateISO ? toDateISO : fromDateISO;
      title = 'अवधिगत दुध बिल (PERIOD MILK BILL)';
    } else if (reportKind === 'final_bill' && activeFinalBill) {
      periodStartISO = activeFinalBill.startDateISO;
      periodEndISO = activeFinalBill.endDateISO;
      title = 'अन्तिम दुध हिसाब तथा अन्तिम बिल (FINAL END BILL)';
      billNo = `GD-FINAL-${activeFinalBill.id.slice(-5).toUpperCase()}`;
      includePostEnd = true;
    } else if (reportKind === 'pending_statement') {
      periodStartISO = activeCustomer.startDate;
      periodEndISO = getTodayISOLocal();
      title = 'कुल बक्यौता तथा भुक्तानी विवरण (PENDING STATEMENT)';
      includePostEnd = true;
    } else {
      periodStartISO = activeCustomer.startDate;
      periodEndISO = getTodayISOLocal();
      title = 'सम्पूर्ण दुध हिसाब बिल (ALL-TIME STATEMENT)';
      includePostEnd = true;
    }

    return buildGauleDoodhBillSummary(activeCustomer, periodStartISO, periodEndISO, {
      billNumber: billNo,
      billTitle: title,
      includePostEndPayments: includePostEnd,
      dailyRecordsOverride: dailyRecords.filter((r) => r.customerId === activeCustomer.id),
      paymentsOverride: payments.filter((p) => p.customerId === activeCustomer.id),
    });
  }, [
    activeCustomer,
    reportKind,
    fromDateISO,
    toDateISO,
    selectedCycleIndex,
    custCycles,
    activeFinalBill,
    dailyRecords,
    payments,
  ]);

  if (!isOpen) return null;

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[55] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150"
    >
      <div className="bg-[#F7F9FC] dark:bg-[#0B1220] border border-[#E4EAF2] dark:border-[#22314F] w-full max-w-2xl max-h-[94vh] rounded-t-2xl sm:rounded-2xl shadow-xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="p-4 bg-[#12316B] dark:bg-[#0F1B33] border-b border-[#0E2654] dark:border-[#1E325C] text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileText className="w-5 h-5 text-[#93C5FD] shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-bold truncate">GAULE DOODH — बिल तथा रिपोर्ट (Bill &amp; Statements)</h3>
              <p className="text-[11px] text-[#CBD8F5] truncate">
                Start Date → End Date · पारम्परिक प्रिन्ट, A4 PDF, Download र Share
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-lg bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3.5 sm:p-4 overflow-y-auto space-y-3 text-xs tabular-nums">
          {/* Customer Selector */}
          <div className="flex items-center gap-2 bg-white dark:bg-[#111B2E] p-2 rounded-xl border border-[#E4EAF2] dark:border-[#22314F]">
            <span className="font-bold text-[#667085] dark:text-[#94A3B8] pl-1">ग्राहक:</span>
            <select
              value={activeCustomer?.id || ''}
              onChange={(e) => {
                playTapSound();
                const nextId = e.target.value;
                const nextCust = customers.find((c) => c.id === nextId);
                setSelectedCustId(nextId);
                if (nextCust?.startDate) setFromDateISO(nextCust.startDate);
                setSelectedCycleIndex(0);
              }}
              className="flex-1 bg-[#F7F9FC] dark:bg-[#0D1526] border border-[#E4EAF2] dark:border-[#22314F] rounded-lg px-2.5 py-2 font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none focus:border-[#155EEF]"
            >
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {trData(c.name)} ({trNum(c.startBsDate)})
                </option>
              ))}
            </select>
          </div>

          {/* Report Type Selector */}
          <div className="flex flex-wrap gap-1.5">
            {[
              { id: 'custom_range', label: 'मिति अवधि (Start → End)' },
              { id: 'monthly', label: 'बिल चक्र (Billing Cycles)' },
              { id: 'all_time', label: 'सम्पूर्ण (All-Time)' },
              { id: 'pending_statement', label: 'बाँकी विवरण (Pending)' },
              { id: 'daily', label: 'एक दिन (Single Day)' },
              ...(activeFinalBill
                ? [{ id: 'final_bill', label: 'अन्तिम बिल (Final Bill)' }]
                : []),
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  playTapSound();
                  setReportKind(item.id as ReportKind);
                }}
                className={`px-3 py-1.5 rounded-lg font-bold text-[11px] border transition cursor-pointer ${
                  reportKind === item.id
                    ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white border-[#155EEF] dark:border-[#2563EB]'
                    : 'bg-white dark:bg-[#111B2E] text-[#667085] dark:text-[#94A3B8] border-[#E4EAF2] dark:border-[#22314F] hover:bg-[#F7F9FC] dark:hover:bg-[#17243D]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {/* Report Date Parameters */}
          {reportKind === 'monthly' && custCycles.length > 0 && (
            <select
              value={selectedCycleIndex}
              onChange={(e) => setSelectedCycleIndex(parseInt(e.target.value, 10))}
              className="w-full p-2.5 rounded-xl border border-[#E4EAF2] dark:border-[#22314F] bg-white dark:bg-[#111B2E] font-bold text-[#172B4D] dark:text-[#EFF4FB]"
            >
              {custCycles.map((cyc, idx) => (
                <option key={cyc.id} value={idx}>
                  चक्र #{cyc.cycleNumber}: {cyc.cycleName} ({cyc.fromBsDate} → {cyc.toBsDate})
                </option>
              ))}
            </select>
          )}

          {reportKind === 'daily' && (
            <div className="bg-white dark:bg-[#111B2E] p-2.5 rounded-xl border border-[#E4EAF2] dark:border-[#22314F]">
              <label className="font-bold text-[#667085] dark:text-[#94A3B8] block mb-1">मिति छान्नुहोस् (BS Date)</label>
              <NepaliBSDatePicker value={toDateISO} onChange={(iso) => setToDateISO(iso)} buttonClassName="w-full text-xs" />
            </div>
          )}

          {reportKind === 'custom_range' && (
            <div className="grid grid-cols-2 gap-2 bg-white dark:bg-[#111B2E] p-2.5 rounded-xl border border-[#E4EAF2] dark:border-[#22314F]">
              <div>
                <label className="font-bold text-[#667085] dark:text-[#94A3B8] block mb-1">सुरु मिति (Start Date - BS)</label>
                <NepaliBSDatePicker value={fromDateISO} onChange={(iso) => setFromDateISO(iso)} buttonClassName="w-full text-xs" />
              </div>
              <div>
                <label className="font-bold text-[#667085] dark:text-[#94A3B8] block mb-1">अन्तिम मिति (End Date - BS)</label>
                <NepaliBSDatePicker value={toDateISO} onChange={(iso) => setToDateISO(iso)} buttonClassName="w-full text-xs" />
              </div>
            </div>
          )}

          {/* GAULE DOODH Traditional Printed Bill (Period Summary Only — NO Daily Entries Table) */}
          {activeCustomer && billSummary && (
            <GauleDoodhTraditionalBill
              summary={billSummary}
              isFinalEndBill={reportKind === 'final_bill'}
              onToast={showToast}
              extraActionSlot={
                <button
                  type="button"
                  onClick={() => {
                    exportMilkDataToCSV(activeCustomer);
                    showToast(`${trData(activeCustomer.name)} को Excel CSV डाउनलोड भयो!`);
                  }}
                  className="w-full min-h-[42px] py-2 rounded-lg bg-white dark:bg-[#111B2E] hover:bg-[#F7F9FC] dark:hover:bg-[#17243D] text-[#172B4D] dark:text-[#EFF4FB] border border-[#E4EAF2] dark:border-[#22314F] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-[#155EEF] dark:text-[#93C5FD]" />
                  <span>ग्राहक Excel / CSV डेटा डाउनलोड (Backup Export)</span>
                </button>
              }
            />
          )}
        </div>
      </div>
    </div>
  );
};
