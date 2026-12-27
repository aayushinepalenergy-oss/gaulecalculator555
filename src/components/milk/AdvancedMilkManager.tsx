/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Users,
  Plus,
  Search,
  Share2,
  Printer,
  FileSpreadsheet,
  Clock,
  Bell,
  Trash2,
  Edit3,
  Camera,
  X,
  RefreshCw,
  Download,
  Upload,
  Receipt,
  DollarSign,
  CalendarDays,
  AlertCircle,
  FileText,
  ChevronDown,
  ChevronUp,
  Lock,
} from 'lucide-react';
import {
  printGauleDoodhBill,
} from '../../utils/milkExportUtils';
import { printElementHtml, downloadTextFile } from '../../utils/androidBridge';
import { ownerSecurity } from '../../utils/ownerSecurity';
import {
  getActiveUserSlipIdentity,
  appendUserIdentityToShareText,
} from '../../utils/userIdentityHelper';
import {
  MilkCustomer,
  DailyMilkRecord,
  MonthlyMilkBill,
  MilkPayment,
  MilkNotificationItem,
  MilkPaymentMethod,
  NoMilkDayRecord,
  MilkAuditLog,
  MilkRateHistoryItem,
  MilkFinalBill,
} from '../../types/milkManagement';
import {
  getStoredMilkCustomers,
  saveMilkCustomer,
  deleteMilkCustomer,
  toggleMilkCustomerStatus,
  getStoredDailyMilkRecords,
  saveDailyMilkRecord,
  deleteDailyMilkRecord,
  autoFillMissingDailyEntriesForCycle,
  calculateCustomerBillingCycles,
  getStoredMilkPayments,
  saveMilkPayment,
  updateMilkPayment,
  deleteMilkPayment,
  generateMilkNotifications,
  dismissMilkNotification,
  dispatchDailyMilkLocalNotifications,
  requestLocalNotificationPermission,
  generateWhatsAppBillText,
  openWhatsAppShare,
  exportMilkDataToCSV,
  exportMilkBackupJSON,
  importMilkBackupJSON,
  getStoredNoMilkDays,
  saveNoMilkDay,
  saveNoMilkDaysBatch,
  saveDailyMilkDatesBatch,
  deleteNoMilkDay,
  getStoredAuditLogs,
  getStoredRateHistory,
  saveRateHistory,
  getStoredFinalBills,
  generateFinalEndBill,
  getUnpaidMonthsDetail,
  calculatePendingBalance,
  getEffectiveRatesForDate,
  getTodayISOLocal,
  getMissingRegularMilkDaysSummary,
  DEFAULT_MILK_AUTO_ADD_TIME,
  shiftIsoDate,
  runScheduledDailyMilkAutoAdd,
} from '../../utils/milkManagementStorage';
import {
  getTodayBS,
  formatDateToBS,
  adToBs,
  NEPALI_MONTHS,
} from '../../utils/nepaliCalendar';
import { Language } from '../../types';
import {
  translateUserData,
  localizeNumberString,
  isDevanagariLanguage,
} from '../../utils/universalTranslator';
import { NepaliBSDatePicker } from '../common/NepaliBSDatePicker';
import { playTapSound, playSuccessSound } from '../../utils/audio';
import { authManager } from '../../utils/authManager';
import { syncEngine } from '../../firebase/syncEngine';
import { MilkSmartCalendarModal } from './MilkSmartCalendarModal';
import {
  NoMilkDayModal,
  EndBillModal,
  FinalBillViewerModal,
  StopResumeModal,
} from './MilkEndBillModals';
import {
  CustomerHistoryModal,
  MilkReportsModal,
} from './MilkHistoryAndReportsModal';
import {
  buildGauleDoodhBillSummary,
  buildFullCustomerBillSummary,
  formatDualDate,
  formatPaymentMethodLabel,
  GauleDoodhBillSummary,
} from '../../utils/gauleDoodhBillEngine';
import { GauleDoodhTraditionalBill } from './GauleDoodhTraditionalBill';

// Quick Presets for Milk Quantities (पाव, आधा, तीन पाव, १ केजी, १.५ केजी, आदि)
export const MILK_QTY_PRESETS = [
  { label: '0', value: '0', num: 0 },
  { label: 'पाव (0.25)', value: '0.25', num: 0.25 },
  { label: 'आधा (0.5)', value: '0.5', num: 0.5 },
  { label: '3 पाव (0.75)', value: '0.75', num: 0.75 },
  { label: '1 kg/L', value: '1', num: 1 },
  { label: '1.5 kg/L', value: '1.5', num: 1.5 },
  { label: '2 kg/L', value: '2', num: 2 },
];

export const getMilkQtyDisplayLabel = (qty: number | string): string => {
  const val = typeof qty === 'string' ? parseFloat(qty) : qty;
  if (isNaN(val) || val === 0) return '0 (कुनै छैन)';
  if (val === 0.25) return 'पाव भर (0.25 kg/L)';
  if (val === 0.5) return 'आधा केजी (0.5 kg/L)';
  if (val === 0.75) return 'तीन पाव (0.75 kg/L)';
  if (val === 1) return '1 केजी/लिटर';
  if (val === 1.5) return '1.5 केजी (डेढ kg/L)';
  if (val === 2) return '2 केजी/लिटर';
  return `${val} kg/L`;
};

export const formatMilkQtyLabel = (qty: number | string): string => {
  const val = typeof qty === 'string' ? parseFloat(qty) : qty;
  if (isNaN(val) || val === 0) return '0 Ltr';
  if (val === 0.25) return '0.25 L (पाव)';
  if (val === 0.5) return '0.5 L (आधा)';
  if (val === 0.75) return '0.75 L (3 पाव)';
  if (val === 1) return '1 L (1 kg)';
  if (val === 1.5) return '1.5 L (डेढ)';
  if (val === 2) return '2 L (2 kg)';
  return `${val} Ltr`;
};

interface AdvancedMilkManagerProps {
  language: Language;
  showToast: (msg: string) => void;
  onNavigateToCalendarTool?: () => void;
}

export const AdvancedMilkManager: React.FC<AdvancedMilkManagerProps> = ({
  language,
  showToast,
  onNavigateToCalendarTool,
}) => {
  const trData = (val: string | undefined | null) => translateUserData(val || '', language);
  const trNum = (val: string | number) => localizeNumberString(val, language);
  const devNum = (n: number) => localizeNumberString(n, language);
  // Core Data States
  const [customers, setCustomers] = useState<MilkCustomer[]>([]);
  const [dailyRecords, setDailyRecords] = useState<DailyMilkRecord[]>([]);
  const [payments, setPayments] = useState<MilkPayment[]>([]);
  const [notifications, setNotifications] = useState<MilkNotificationItem[]>([]);

  // Customer Filter & Search
  const [searchQuery, setSearchQuery] = useState('');
  const [customerFilter, setCustomerFilter] = useState<'all' | 'active' | 'due' | 'overdue' | 'stopped'>('all');

  // Selected Customer for Detailed Profile & Bills Modal
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  // Expanded Customer Card in list (first click opens full details, second click closes)
  const [expandedCustomerId, setExpandedCustomerId] = useState<string | null>(null);
  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedCustomerId) || null,
    [customers, selectedCustomerId]
  );

  // Modals
  const [isCustomerModalOpen, setIsCustomerModalOpen] = useState(false);
  const [editingCustomerId, setEditingCustomerId] = useState<string | null>(null);

  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [paymentTargetCustomer, setPaymentTargetCustomer] = useState<MilkCustomer | null>(null);

  const [isDailyEntryModalOpen, setIsDailyEntryModalOpen] = useState(false);
  const [dailyEntryCustomer, setDailyEntryCustomer] = useState<MilkCustomer | null>(null);

  const [isReceiptModalOpen, setIsReceiptModalOpen] = useState(false);
  const [activeReceiptPayment, setActiveReceiptPayment] = useState<MilkPayment | null>(null);
  const [activeReceiptCustomer, setActiveReceiptCustomer] = useState<MilkCustomer | null>(null);
  const [activeReceiptBill, setActiveReceiptBill] = useState<MonthlyMilkBill | null>(null);
  const [activeReceiptFullSummary, setActiveReceiptFullSummary] = useState<GauleDoodhBillSummary | null>(null);

  const [isStopResumeModalOpen, setIsStopResumeModalOpen] = useState(false);
  const [stopResumeCustomer, setStopResumeCustomer] = useState<MilkCustomer | null>(null);
  const [stopReasonInput, setStopReasonInput] = useState('');

  const [isDueCalendarOpen, setIsDueCalendarOpen] = useState(false);
  const [isBackupModalOpen, setIsBackupModalOpen] = useState(false);
  const [isReportsModalOpen, setIsReportsModalOpen] = useState(false);
  const [reportsInitialCustomer, setReportsInitialCustomer] = useState<MilkCustomer | null>(null);

  const [isFutureRateOpen, setIsFutureRateOpen] = useState(false);
  const [futureRateTargetCustomer, setFutureRateTargetCustomer] = useState<MilkCustomer | null>(null);
  const [scheduledRateVal, setScheduledRateVal] = useState('85');
  const [scheduledEveningRateVal, setScheduledEveningRateVal] = useState('');
  const [scheduledRateDateISO, setScheduledRateDateISO] = useState(() => getTodayISOLocal());
  const [scheduledRateNote, setScheduledRateNote] = useState('');

  // Notifications Alert Strip State (NO Dashboard - only alerts drawer)
  const [isNotifDrawerOpen, setIsNotifDrawerOpen] = useState(false);
  const [notifPermGranted, setNotifPermGranted] = useState<boolean>(
    () => typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted'
  );

  // In-App Delete Confirmation State (Bypasses iframe window.confirm restriction)
  const [deleteConfirmTarget, setDeleteConfirmTarget] = useState<{
    id: string;
    name: string;
    type: 'customer' | 'payment' | 'daily';
  } | null>(null);

  // Owner Security PIN Modal & States
  const [isSecurityPinModalOpen, setIsSecurityPinModalOpen] = useState(false);
  const [inputSecurityPin, setInputSecurityPin] = useState('');
  const [securityPinError, setSecurityPinError] = useState('');
  const [isSetPinMode, setIsSetPinMode] = useState(false);
  const [newPinValue, setNewPinValue] = useState('');

  // No Milk Day Modal States
  const [isNoMilkModalOpen, setIsNoMilkModalOpen] = useState(false);
  const [noMilkTargetCustomer, setNoMilkTargetCustomer] = useState<MilkCustomer | null>(null);
  const [noMilkDateISO, setNoMilkDateISO] = useState<string>(() => getTodayISOLocal());
  const [noMilkReasonInput, setNoMilkReasonInput] = useState('दूध गएन (No Milk)');
  const [noMilkConflictConfirm, setNoMilkConflictConfirm] = useState<{
    dateBS: string;
    existingLiters: number;
  } | null>(null);

  // End Bill Modal & Final Bill Viewer States
  const [isEndBillModalOpen, setIsEndBillModalOpen] = useState(false);
  const [endBillTargetCustomer, setEndBillTargetCustomer] = useState<MilkCustomer | null>(null);
  const [endBillStartDateISO, setEndBillStartDateISO] = useState<string>(() => getTodayISOLocal());
  const [endBillStopDateISO, setEndBillStopDateISO] = useState<string>(() => getTodayISOLocal());
  const [endBillReasonInput, setEndBillReasonInput] = useState('दूध बन्द');
  const [isFinalBillViewerOpen, setIsFinalBillViewerOpen] = useState(false);
  const [activeFinalBill, setActiveFinalBill] = useState<MilkFinalBill | null>(null);

  // Customer History Modal States
  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState(false);
  const [historyTargetCustomer, setHistoryTargetCustomer] = useState<MilkCustomer | null>(null);
  const [historyActiveTab, setHistoryActiveTab] = useState<'bills' | 'payments' | 'daily' | 'nomilk' | 'audit'>('bills');

  // Customer Smart BS Calendar Target
  const [customerCalendarTarget, setCustomerCalendarTarget] = useState<MilkCustomer | null>(null);
  const [isBalanceBreakdownExpanded, setIsBalanceBreakdownExpanded] = useState(false);

  // Persistent storage arrays for extra features
  const [noMilkDays, setNoMilkDays] = useState<NoMilkDayRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<MilkAuditLog[]>([]);
  const [rateHistory, setRateHistory] = useState<MilkRateHistoryItem[]>([]);
  const [finalBills, setFinalBills] = useState<MilkFinalBill[]>([]);

  // Customer Form States (All Required Fields)
  const [custName, setCustName] = useState('');
  const [custAddress, setCustAddress] = useState('');
  const [custMobile, setCustMobile] = useState('');
  const [custPhoto, setCustPhoto] = useState<string | undefined>(undefined);
  const [custStartDateISO, setCustStartDateISO] = useState<string>(() => getTodayISOLocal());
  const [custMorningMilk, setCustMorningMilk] = useState<string>('2.0');
  const [custEveningMilk, setCustEveningMilk] = useState<string>('1.0');
  const [custRate, setCustRate] = useState<string>('80');
  const [useSeparateEveningRate, setUseSeparateEveningRate] = useState<boolean>(false);
  const [custEveningRate, setCustEveningRate] = useState<string>('');
  const [custStatus, setCustStatus] = useState<'active' | 'stopped' | 'inactive'>('active');
  const [custOpeningBalance, setCustOpeningBalance] = useState<string>('0');
  const [autoFillNewCustomer, setAutoFillNewCustomer] = useState<boolean>(true);
  const [custNotes, setCustNotes] = useState<string>('');

  // Daily Entry Form State (for individual customer quick log & edit)
  const [editingDailyRecordId, setEditingDailyRecordId] = useState<string | null>(null);
  const [entryDateISO, setEntryDateISO] = useState<string>(() => getTodayISOLocal());
  const [entryMorningLtr, setEntryMorningLtr] = useState<number>(2.0);
  const [entryEveningLtr, setEntryEveningLtr] = useState<number>(1.0);
  const [entryIsNoMilk, setEntryIsNoMilk] = useState<boolean>(false);
  const [entryNote, setEntryNote] = useState<string>('');

  // Payment Form States
  const [paymentAmountInput, setPaymentAmountInput] = useState<string>('');
  const [paymentTypeOption, setPaymentTypeOption] = useState<'full' | 'partial' | 'advance'>('full');
  const [paymentMethodOption, setPaymentMethodOption] = useState<MilkPaymentMethod>('cash');
  const [paymentDateISO, setPaymentDateISO] = useState<string>(() => getTodayISOLocal());
  const [paymentNoteInput, setPaymentNoteInput] = useState<string>('');
  const [paymentTxRefInput, setPaymentTxRefInput] = useState<string>('');
  const [isPaymentSubmitting, setIsPaymentSubmitting] = useState(false);

  // Calendar Today BS
  const todayBS = useMemo(() => getTodayBS(), []);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);
  const paymentReceiptPrintRef = useRef<HTMLDivElement>(null);

  // Initial Load & Refresh
  const reloadData = () => {
    const custs = getStoredMilkCustomers();
    setCustomers(custs);
    setDailyRecords(getStoredDailyMilkRecords());
    setPayments(getStoredMilkPayments());
    const notifs = generateMilkNotifications();
    setNotifications(notifs);
    setNoMilkDays(getStoredNoMilkDays());
    setAuditLogs(getStoredAuditLogs());
    setRateHistory(getStoredRateHistory());
    setFinalBills(getStoredFinalBills());
    return notifs;
  };

  useEffect(() => {
    let active = true;
    let lastUid: string | null = '__init__';
    let midnightTimeout: ReturnType<typeof setTimeout> | null = null;

    const runDateAutoSync = () => {
      if (!active) return;
      const res = runScheduledDailyMilkAutoAdd();
      if (res.totalAddedDays > 0) {
        reloadData();
        showToast(
          language === 'en'
            ? `Auto-added daily milk by date (${res.totalAddedDays} entry).`
            : `${trNum(res.totalAddedDays)} दिन का नियमित दूध व पैसा तारीख के अनुसार स्वतः जुड़ गया!`
        );
      }
    };

    const scheduleNextMidnightSync = () => {
      if (midnightTimeout !== null) {
        clearTimeout(midnightTimeout);
      }
      const now = new Date();
      const nextMidnight = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + 1,
        0,
        0,
        0,
        50
      );
      const msUntilMidnight = Math.max(1000, nextMidnight.getTime() - now.getTime());
      midnightTimeout = setTimeout(() => {
        runDateAutoSync();
        scheduleNextMidnightSync();
      }, msUntilMidnight);
    };

    const unsub = authManager.subscribe((user) => {
      if (!active) return;
      const uid = user ? user.uid : 'guest_local';
      if (uid === lastUid) return;
      lastUid = uid;

      const autoRes = runScheduledDailyMilkAutoAdd();
      const notifs = reloadData();
      dispatchDailyMilkLocalNotifications(notifs);
      if (autoRes.totalAddedDays > 0) {
        showToast(
          language === 'en'
            ? `Auto-added ${autoRes.totalAddedDays} daily milk record(s) by date.`
            : `${trNum(autoRes.totalAddedDays)} दिन का नियमित दूध और पैसा स्वतः हिसाब में जुड़ गया!`
        );
      }
    });

    const unsubData = syncEngine.onDataUpdate((cat) => {
      if (!active) return;
      if (cat === 'milkManagement') {
        reloadData();
      }
    });

    scheduleNextMidnightSync();

    // Live foreground 60-second & visibility check so date changes auto-add immediately while screen is open
    const autoTick = setInterval(runDateAutoSync, 60_000);
    const handleVisOrNet = () => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
        runDateAutoSync();
      }
    };
    window.addEventListener('online', handleVisOrNet);
    document.addEventListener('visibilitychange', handleVisOrNet);

    return () => {
      active = false;
      if (midnightTimeout !== null) {
        clearTimeout(midnightTimeout);
      }
      clearInterval(autoTick);
      window.removeEventListener('online', handleVisOrNet);
      document.removeEventListener('visibilitychange', handleVisOrNet);
      unsub();
      unsubData();
    };
  }, []);

  // Format English BS Date string helper: e.g. "2083 Kartik 22 (2083-07-22 BS)"
  const formatEnglishBSDate = (isoStr: string) => {
    try {
      const d = new Date(isoStr);
      const bs = adToBs(isNaN(d.getTime()) ? new Date() : d);
      const monthObj = NEPALI_MONTHS[bs.month - 1];
      const mNameEn = monthObj ? monthObj.nameEn : `Month ${bs.month}`;
      return `${bs.year} ${mNameEn} ${bs.day} (${bs.year}-${String(bs.month).padStart(2, '0')}-${String(bs.day).padStart(2, '0')} BS)`;
    } catch {
      return isoStr;
    }
  };

  // Selected Customer Billing Cycles
  const selectedCustomerBillingCycles = useMemo(() => {
    if (!selectedCustomer) return [];
    return calculateCustomerBillingCycles(selectedCustomer);
  }, [selectedCustomer, dailyRecords, payments]);

  // Overall customer dues map with unpaid bills sum, prior balance, exact day counts & status
  const customerDuesMap = useMemo(() => {
    const map = new Map<
      string,
      {
        totalDue: number;
        totalBilled: number;
        totalPaid: number;
        status: 'paid' | 'due' | 'partial' | 'overdue';
        activeCycle?: MonthlyMilkBill;
        unpaidMonths: number;
        unpaidBillsCount: number;
        unpaidCycleBillsSum: number;
        unpaidPriorBalance: number;
        advanceCredit: number;
        totalBillingDays: number;
        pendingDays: number;
        pendingSinceDays: number;
        overdueDays: number;
        missingSummary: {
          missingDaysCount: number;
          estimatedAmount: number;
          fromIso: string;
          toIso: string;
        };
      }
    >();
    customers.forEach((c) => {
      const cycles = calculateCustomerBillingCycles(c);
      const latest = cycles[0];
      const detail = getUnpaidMonthsDetail(c);
      const custDailyTotal = Math.round(
        dailyRecords
          .filter((r) => r.customerId === c.id && !r.isNoMilk)
          .reduce((sum, r) => sum + (r.totalAmount || 0), 0)
      );
      const totalBilled = custDailyTotal + Math.max(0, Math.round(c.openingBalance || 0));
      const totalPaid = Math.round(
        payments
          .filter((p) => p.customerId === c.id)
          .reduce((sum, p) => sum + (p.amount || 0), 0)
      );
      const missingSummary = getMissingRegularMilkDaysSummary(c);

      map.set(c.id, {
        totalDue: detail.totalRemaining,
        totalBilled,
        totalPaid,
        status: detail.status,
        activeCycle: latest,
        unpaidMonths: detail.unpaidMonths,
        unpaidBillsCount: detail.unpaidBillsCount,
        unpaidCycleBillsSum: detail.unpaidCycleBillsSum,
        unpaidPriorBalance: detail.unpaidPriorBalance,
        advanceCredit: detail.advanceCredit,
        totalBillingDays: detail.totalBillingDays,
        pendingDays: detail.pendingDays,
        pendingSinceDays: detail.pendingSinceDays,
        overdueDays: detail.overdueDays,
        missingSummary,
      });
    });
    return map;
  }, [customers, dailyRecords, payments]);

  // Filtered Customer List
  const filteredCustomers = useMemo(() => {
    return customers.filter((c) => {
      const q = searchQuery.toLowerCase().trim();
      const matchesSearch =
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.mobile.includes(q) ||
        c.address.toLowerCase().includes(q);

      if (!matchesSearch) return false;

      const dueInfo = customerDuesMap.get(c.id);
      if (customerFilter === 'active') return c.status === 'active';
      if (customerFilter === 'stopped') return c.status === 'stopped' || c.status === 'inactive';
      if (customerFilter === 'due') return (dueInfo?.totalDue || 0) > 0;
      if (customerFilter === 'overdue') return dueInfo?.status === 'overdue';
      return true;
    });
  }, [customers, searchQuery, customerFilter, customerDuesMap]);

  // -------------------------------------------------------------
  // CUSTOMER ADD / EDIT HANDLERS
  // -------------------------------------------------------------

  const handleOpenAddCustomer = () => {
    playTapSound();
    setEditingCustomerId(null);
    setCustName('');
    setCustAddress('');
    setCustMobile('');
    setCustPhoto(undefined);
    setCustStartDateISO(getTodayISOLocal());
    setCustMorningMilk('1.0');
    setCustEveningMilk('0.5');
    setCustRate('80');
    setUseSeparateEveningRate(false);
    setCustEveningRate('');
    setCustStatus('active');
    setCustOpeningBalance('0');
    setAutoFillNewCustomer(true);
    setCustNotes('');
    setIsCustomerModalOpen(true);
  };

  const handleOpenEditCustomer = (cust: MilkCustomer, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    playTapSound();
    setEditingCustomerId(cust.id);
    setCustName(cust.name);
    setCustAddress(cust.address);
    setCustMobile(cust.mobile);
    setCustPhoto(cust.photoUrl);
    setCustStartDateISO(cust.startDate);
    setCustMorningMilk(String(cust.morningMilk));
    setCustEveningMilk(String(cust.eveningMilk));
    setCustRate(String(cust.milkRate));
    const hasSepEvening = cust.eveningMilkRate !== undefined && cust.eveningMilkRate !== cust.milkRate;
    setUseSeparateEveningRate(hasSepEvening);
    setCustEveningRate(hasSepEvening ? String(cust.eveningMilkRate) : '');
    setCustStatus(cust.status || 'active');
    setCustOpeningBalance(String(cust.openingBalance || 0));
    setAutoFillNewCustomer(false);
    setCustNotes(cust.notes || '');
    setIsCustomerModalOpen(true);
  };

  const handleSaveCustomer = () => {
    if (!custName.trim()) {
      showToast('कृपया ग्राहकको नाम लेख्नुहोस् (Please enter Customer Name)');
      return;
    }

    const startAd = new Date(custStartDateISO);
    const startBs = adToBs(isNaN(startAd.getTime()) ? new Date() : startAd);
    const startBsStr = `${startBs.year}-${String(startBs.month).padStart(2, '0')}-${String(
      startBs.day
    ).padStart(2, '0')}`;

    const m = parseFloat(custMorningMilk) || 0;
    const ev = parseFloat(custEveningMilk) || 0;
    const r = parseFloat(custRate) || 80;
    const evRateParsed = useSeparateEveningRate ? parseFloat(custEveningRate) : undefined;
    const finalEveningRate = evRateParsed && evRateParsed > 0 ? evRateParsed : undefined;
    const openingBal = Math.max(0, Math.round(parseFloat(custOpeningBalance) || 0));

    const existingCust = editingCustomerId ? customers.find((c) => c.id === editingCustomerId) : undefined;
    const finalStatus = editingCustomerId ? custStatus : 'active';
    const todayIso = getTodayISOLocal();
    const nextAutoFromDate =
      !editingCustomerId && !autoFillNewCustomer && custStartDateISO <= todayIso
        ? shiftIsoDate(todayIso, 1)
        : existingCust?.autoAddFromDate;

    playSuccessSound();
    const saved = saveMilkCustomer(
      {
        name: custName.trim(),
        address: custAddress.trim(),
        mobile: custMobile.trim(),
        photoUrl: custPhoto,
        startDate: custStartDateISO,
        startBsDate: startBsStr,
        startBsYear: startBs.year,
        startBsMonth: startBs.month,
        startBsDay: startBs.day,
        morningMilk: m,
        eveningMilk: ev,
        milkRate: r,
        eveningMilkRate: finalEveningRate,
        openingBalance: openingBal,
        futureRate: existingCust?.futureRate,
        status: finalStatus,
        autoAddDaily: true,
        autoAddTime: DEFAULT_MILK_AUTO_ADD_TIME,
        ...(nextAutoFromDate ? { autoAddFromDate: nextAutoFromDate } : {}),
        notes: custNotes.trim(),
      },
      editingCustomerId || undefined
    );

    let autoFilledDays = 0;
    if (!editingCustomerId && autoFillNewCustomer && finalStatus === 'active' && m + ev > 0 && custStartDateISO <= todayIso) {
      autoFilledDays = autoFillMissingDailyEntriesForCycle(saved, custStartDateISO, todayIso);
    } else if (finalStatus === 'active' && m + ev > 0) {
      const scheduledRes = runScheduledDailyMilkAutoAdd({ customerId: saved.id });
      autoFilledDays = scheduledRes.totalAddedDays;
    }

    setIsCustomerModalOpen(false);
    reloadData();
    showToast(
      autoFilledDays > 0
        ? `ग्राहक ${trData(saved.name)} सुरक्षित भयो (${trNum(autoFilledDays)} दिनको नियमित दूध हिसाब जोडियो)!`
        : language === 'en'
          ? `${trData(saved.name)} saved! Auto-adds daily by date.`
          : `ग्राहक ${trData(saved.name)} सुरक्षित भयो! (तारीख अनुसार स्वतः हिसाब चालु)`
    );
  };

  const handleDeleteCustomer = (id: string, name: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    playTapSound();
    setDeleteConfirmTarget({ id, name, type: 'customer' });
  };

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const maxDim = 400;
        let width = img.width;
        let height = img.height;
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx?.drawImage(img, 0, 0, width, height);
        const compressed = canvas.toDataURL('image/jpeg', 0.8);
        setCustPhoto(compressed);
        playSuccessSound();
      };
      img.src = event.target?.result as string;
    };
    reader.readAsDataURL(file);
  };

  // -------------------------------------------------------------
  // DAILY MILK ENTRY PER CUSTOMER
  // -------------------------------------------------------------

  const handleOpenDailyEntry = (
    cust: MilkCustomer,
    e?: React.MouseEvent,
    targetDateISO?: string,
    existingRecord?: DailyMilkRecord
  ) => {
    if (e) e.stopPropagation();
    playTapSound();
    setDailyEntryCustomer(cust);

    if (existingRecord) {
      setEditingDailyRecordId(existingRecord.id);
      setEntryDateISO(existingRecord.date);
      setEntryMorningLtr(existingRecord.morningMilk);
      setEntryEveningLtr(existingRecord.eveningMilk);
      setEntryIsNoMilk(existingRecord.isNoMilk);
      setEntryNote(existingRecord.note || '');
    } else {
      setEditingDailyRecordId(null);
      const dateIso = targetDateISO || getTodayISOLocal();
      setEntryDateISO(dateIso);

      const existing = dailyRecords.find((r) => r.customerId === cust.id && r.date === dateIso);
      if (existing) {
        setEditingDailyRecordId(existing.id);
        setEntryMorningLtr(existing.morningMilk);
        setEntryEveningLtr(existing.eveningMilk);
        setEntryIsNoMilk(existing.isNoMilk);
        setEntryNote(existing.note || '');
      } else {
        setEntryMorningLtr(cust.morningMilk);
        setEntryEveningLtr(cust.eveningMilk);
        setEntryIsNoMilk(cust.status === 'stopped' || cust.status === 'inactive');
        setEntryNote('');
      }
    }
    setIsDailyEntryModalOpen(true);
  };

  const handleSaveDailyEntry = () => {
    if (!dailyEntryCustomer) return;
    playSuccessSound();

    const d = new Date(entryDateISO);
    const bs = adToBs(isNaN(d.getTime()) ? new Date() : d);
    const bsDateStr = `${bs.year}-${String(bs.month).padStart(2, '0')}-${String(bs.day).padStart(2, '0')}`;

    const rates = getEffectiveRatesForDate(dailyEntryCustomer, entryDateISO);
    const totalMilk = entryIsNoMilk ? 0 : Math.round((entryMorningLtr + entryEveningLtr) * 100) / 100;
    const totalAmount = entryIsNoMilk
      ? 0
      : Math.round(entryMorningLtr * rates.morningRate + entryEveningLtr * rates.eveningRate);

    saveDailyMilkRecord(
      {
        customerId: dailyEntryCustomer.id,
        customerName: dailyEntryCustomer.name,
        date: entryDateISO,
        bsDate: bsDateStr,
        bsYear: bs.year,
        bsMonth: bs.month,
        bsDay: bs.day,
        morningMilk: entryIsNoMilk ? 0 : entryMorningLtr,
        eveningMilk: entryIsNoMilk ? 0 : entryEveningLtr,
        totalMilk,
        ratePerLtr: rates.morningRate,
        eveningRatePerLtr: rates.eveningRate,
        totalAmount,
        isNoMilk: entryIsNoMilk,
        note: entryNote.trim() || undefined,
      },
      editingDailyRecordId || undefined
    );

    setIsDailyEntryModalOpen(false);
    setEditingDailyRecordId(null);
    reloadData();
    showToast(
      entryIsNoMilk
        ? `${trData(dailyEntryCustomer.name)}: दूध गएन (रु ०) रेकर्ड भयो!`
        : `${trData(dailyEntryCustomer.name)}: ${trNum(totalMilk)}L दुध रेकर्ड भयो (रु ${trNum(totalAmount.toLocaleString())})!`
    );
  };

  // -------------------------------------------------------------
  // PAYMENT COLLECTION & DUPLICATE PROTECTION
  // -------------------------------------------------------------

  const handleOpenPaymentModal = (cust: MilkCustomer, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    playTapSound();
    setPaymentTargetCustomer(cust);

    const dueAmount = getUnpaidMonthsDetail(cust).totalRemaining;

    setPaymentAmountInput(dueAmount > 0 ? String(dueAmount) : '1000');
    setPaymentTypeOption(dueAmount > 0 ? 'full' : 'advance');
    setPaymentMethodOption('cash');
    setPaymentDateISO(getTodayISOLocal());
    setPaymentTxRefInput('');
    setPaymentNoteInput('');
    setIsPaymentModalOpen(true);
  };

  const handleConfirmPayment = () => {
    if (!paymentTargetCustomer || isPaymentSubmitting) return;

    const amt = parseFloat(paymentAmountInput) || 0;
    if (amt <= 0) {
      showToast('कृपया भुक्तानी रकम लेख्नुहोस् (Enter payment amount)');
      return;
    }

    setIsPaymentSubmitting(true);
    playSuccessSound();

    const payAd = new Date(paymentDateISO);
    const payBs = adToBs(isNaN(payAd.getTime()) ? new Date() : payAd);
    const payBsStr = `${payBs.year}-${String(payBs.month).padStart(2, '0')}-${String(payBs.day).padStart(2, '0')}`;

    const cycles = calculateCustomerBillingCycles(paymentTargetCustomer);
    const activeCycle = cycles[0];
    const prevDue = getUnpaidMonthsDetail(paymentTargetCustomer).totalRemaining;
    const remainingAfter = Math.max(0, prevDue - amt);

    const { payment, duplicateDetected } = saveMilkPayment({
      customerId: paymentTargetCustomer.id,
      customerName: paymentTargetCustomer.name,
      billId: activeCycle?.id,
      billingPeriod: activeCycle ? `${activeCycle.fromBsDate} → ${activeCycle.toBsDate}` : undefined,
      totalBillAtPayment: prevDue,
      date: paymentDateISO,
      bsDate: payBsStr,
      amount: amt,
      paymentType: paymentTypeOption,
      paymentMethod: paymentMethodOption,
      remainingBalanceAfter: remainingAfter,
      transactionRef: paymentTxRefInput.trim() || undefined,
      note: paymentNoteInput.trim() || undefined,
    });

    setIsPaymentSubmitting(false);
    setIsPaymentModalOpen(false);
    reloadData();

    if (duplicateDetected) {
      showToast('चेतावनी: डुप्लिकेट भुक्तानी रोकियो (Duplicate payment prevented)');
    } else {
      showToast(`रु ${amt.toLocaleString()} रकम भुक्तानी सुरक्षित भयो!`);
      setActiveReceiptPayment(payment);
      setActiveReceiptCustomer(paymentTargetCustomer);
      setActiveReceiptBill(activeCycle || null);
      setIsReceiptModalOpen(true);
    }
  };

  // -------------------------------------------------------------
  // NO MILK DAY HANDLERS (Section 4)
  // -------------------------------------------------------------

  const handleOpenNoMilkDayModal = (cust: MilkCustomer, e?: React.MouseEvent, targetDateISO?: string) => {
    if (e) e.stopPropagation();
    playTapSound();
    setNoMilkTargetCustomer(cust);
    setNoMilkDateISO(targetDateISO || getTodayISOLocal());
    setNoMilkReasonInput('दूध गएन (No Milk Day)');
    setNoMilkConflictConfirm(null);
    setIsNoMilkModalOpen(true);
  };

  const handleSaveNoMilkDayEntry = (overrideConflict = false) => {
    if (!noMilkTargetCustomer) return;
    const d = new Date(noMilkDateISO);
    const bs = adToBs(isNaN(d.getTime()) ? new Date() : d);
    const bsDateStr = `${bs.year}-${String(bs.month).padStart(2, '0')}-${String(bs.day).padStart(2, '0')}`;

    if (!overrideConflict) {
      const existing = dailyRecords.find(
        (r) =>
          r.customerId === noMilkTargetCustomer.id &&
          (r.bsDate === bsDateStr || r.date === noMilkDateISO) &&
          !r.isNoMilk &&
          r.totalMilk > 0
      );
      if (existing) {
        setNoMilkConflictConfirm({
          dateBS: bsDateStr,
          existingLiters: existing.totalMilk,
        });
        return;
      }
    }

    playSuccessSound();
    saveNoMilkDay({
      customerId: noMilkTargetCustomer.id,
      customerName: noMilkTargetCustomer.name,
      bsDate: bsDateStr,
      isoDate: noMilkDateISO,
      reason: noMilkReasonInput.trim() || 'दूध गएन',
    });

    setNoMilkConflictConfirm(null);
    setIsNoMilkModalOpen(false);
    reloadData();
    showToast(`${trData(noMilkTargetCustomer.name)}: ${trNum(bsDateStr)} मा 'दूध गएन (No Milk)' रेकर्ड गरियो!`);
  };

  // -------------------------------------------------------------
  // END BILL (अन्तिम बिल) HANDLERS (Section 12)
  // -------------------------------------------------------------

  const handleOpenEndBillModal = (cust: MilkCustomer, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    playTapSound();
    setEndBillTargetCustomer(cust);
    setEndBillStartDateISO(cust.startDate || getTodayISOLocal());
    setEndBillStopDateISO(getTodayISOLocal());
    setEndBillReasonInput('दूध बन्द');
    setIsEndBillModalOpen(true);
  };

  const handleGenerateFinalBill = () => {
    if (!endBillTargetCustomer) return;
    playSuccessSound();
    const startD = new Date(`${endBillStartDateISO}T00:00:00Z`);
    const startBs = adToBs(isNaN(startD.getTime()) ? new Date() : startD);
    const startBsStr = `${startBs.year}-${String(startBs.month).padStart(2, '0')}-${String(startBs.day).padStart(2, '0')}`;

    const d = new Date(`${endBillStopDateISO}T00:00:00Z`);
    const bs = adToBs(isNaN(d.getTime()) ? new Date() : d);
    const bsDateStr = `${bs.year}-${String(bs.month).padStart(2, '0')}-${String(bs.day).padStart(2, '0')}`;

    const bill = generateFinalEndBill(
      endBillTargetCustomer,
      endBillStopDateISO,
      bsDateStr,
      endBillReasonInput.trim() || undefined,
      endBillStartDateISO,
      startBsStr
    );

    setIsEndBillModalOpen(false);
    setActiveFinalBill(bill);
    setIsFinalBillViewerOpen(true);
    reloadData();
    showToast(`${trData(endBillTargetCustomer.name)} को अन्तिम बिल (Final Bill) सफलतापूर्वक तयार भयो!`);
  };

  // -------------------------------------------------------------
  // CUSTOMER HISTORY HANDLERS (Section 11)
  // -------------------------------------------------------------

  const handleOpenCustomerHistory = (cust: MilkCustomer, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    playTapSound();
    setHistoryTargetCustomer(cust);
    setHistoryActiveTab('bills');
    setIsHistoryModalOpen(true);
  };

  // -------------------------------------------------------------
  // SMART BS CALENDAR HANDLER (Section 6)
  // -------------------------------------------------------------

  const handleOpenCustomerSmartCalendar = (cust: MilkCustomer, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    playTapSound();
    setCustomerCalendarTarget(cust);
    setIsDueCalendarOpen(true);
  };

  // -------------------------------------------------------------
  // MILK STOP / RESUME
  // -------------------------------------------------------------

  const handleToggleStopResume = (cust: MilkCustomer, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    playTapSound();
    setStopResumeCustomer(cust);
    setStopReasonInput(cust.stoppedReason || '');
    setIsStopResumeModalOpen(true);
  };

  const handleConfirmStopResume = () => {
    if (!stopResumeCustomer) return;
    playSuccessSound();
    const isStopped = stopResumeCustomer.status === 'stopped' || stopResumeCustomer.status === 'inactive';
    const newStatus = isStopped ? 'active' : 'stopped';
    toggleMilkCustomerStatus(stopResumeCustomer.id, newStatus, stopReasonInput);
    setIsStopResumeModalOpen(false);
    reloadData();
    showToast(newStatus === 'stopped' ? 'दूध आपूर्ति बन्द गरियो (Paused)' : 'दूध आपूर्ति पुनः सुरु गरियो (Resumed)');
  };

  // -------------------------------------------------------------
  // FUTURE & DATE-WISE MILK RATE SCHEDULING
  // -------------------------------------------------------------

  const handleSaveFutureRate = () => {
    if (!futureRateTargetCustomer) return;
    const rateVal = parseFloat(scheduledRateVal);
    if (!rateVal || rateVal <= 0) {
      showToast('कृपया मान्य दर लेख्नुहोस्');
      return;
    }
    const evRateVal = scheduledEveningRateVal.trim() ? parseFloat(scheduledEveningRateVal) : undefined;
    const finalEvRate = evRateVal && evRateVal > 0 ? evRateVal : undefined;

    const d = new Date(scheduledRateDateISO);
    const bs = adToBs(isNaN(d.getTime()) ? new Date() : d);
    const bsDateStr = `${bs.year}-${String(bs.month).padStart(2, '0')}-${String(bs.day).padStart(2, '0')}`;
    const todayIso = getTodayISOLocal();

    saveRateHistory({
      customerId: futureRateTargetCustomer.id,
      rate: rateVal,
      morningRate: rateVal,
      eveningRate: finalEvRate ?? rateVal,
      effectiveDateBS: bsDateStr,
      effectiveDateISO: scheduledRateDateISO,
      note: scheduledRateNote.trim() || undefined,
    });

    const isEffectiveTodayOrPast = scheduledRateDateISO <= todayIso;

    const updatedCustomer: Omit<MilkCustomer, 'id' | 'createdAt' | 'updatedAt'> = {
      ...futureRateTargetCustomer,
      milkRate: isEffectiveTodayOrPast ? rateVal : futureRateTargetCustomer.milkRate,
      eveningMilkRate: isEffectiveTodayOrPast ? finalEvRate : futureRateTargetCustomer.eveningMilkRate,
      futureRate: isEffectiveTodayOrPast
        ? undefined
        : {
            rate: rateVal,
            eveningRate: finalEvRate,
            effectiveDateISO: scheduledRateDateISO,
            effectiveDateBS: bsDateStr,
          },
    };

    saveMilkCustomer(updatedCustomer, futureRateTargetCustomer.id);
    setIsFutureRateOpen(false);
    reloadData();
    showToast(`नयाँ दर रु ${rateVal}/L (${bsDateStr} देखि) सुरक्षित भयो! पुराना रेकर्ड सुरक्षित छन्।`);
  };

  // -------------------------------------------------------------
  // WHATSAPP SHARE
  // -------------------------------------------------------------

  const handleShareWhatsAppBill = (cust: MilkCustomer, bill: MonthlyMilkBill) => {
    playTapSound();
    const text = generateWhatsAppBillText(cust, bill);
    openWhatsAppShare(cust.mobile, text);
  };

  const handleShareWhatsAppReceipt = (cust: MilkCustomer, pay: MilkPayment) => {
    playTapSound();
    const custDisp = trData(cust.name);
    const dateDisp = trNum(pay.bsDate);
    const amtDisp = trNum(pay.amount.toLocaleString());
    const remDisp = trNum(pay.remainingBalanceAfter.toLocaleString());
    const noteDisp = pay.note ? trData(pay.note) : '';
    const text =
      language === 'en'
        ? `*🥛 Payment Receipt*\n` +
          `---------------------------------\n` +
          `Receipt No: *${pay.receiptNumber}*\n` +
          `Customer: *${custDisp}*\n` +
          `Date: *${dateDisp}*\n` +
          `Amount Paid: *Rs. ${amtDisp}*\n` +
          `Method: *${pay.paymentMethod.toUpperCase()}*\n` +
          `Remaining Due: *Rs. ${remDisp}*\n` +
          (noteDisp ? `Remarks: ${noteDisp}\n` : '') +
          `---------------------------------\n` +
          `Thank you for your payment! 🙏`
        : `*🥛 भुक्तानी रसिद (Payment Receipt)*\n` +
          `---------------------------------\n` +
          `रसिद नं: *${pay.receiptNumber}*\n` +
          `ग्राहक: *${custDisp}*\n` +
          `मिति: *${dateDisp}*\n` +
          `भुक्तानी रकम: *रु ${amtDisp}*\n` +
          `विधि: *${pay.paymentMethod.toUpperCase()}*\n` +
          `बाँकी बक्यौता: *रु ${remDisp}*\n` +
          (noteDisp ? `कैफियत: ${noteDisp}\n` : '') +
          `---------------------------------\n` +
          `भुक्तानी गर्नुभएकोमा धन्यवाद! 🙏`;

    const finalText = appendUserIdentityToShareText(text, language);
    openWhatsAppShare(cust.mobile, finalText);
  };

  const formatMonthDaysDuration = (totalDays: number): string => {
    const safe = Math.max(0, Math.round(totalDays));
    const months = Math.floor(safe / 30);
    const remDays = safe % 30;
    const fmt = (n: number) => (isDevanagariLanguage(language) ? localizeNumberString(n, language) : String(n));
    if (language === 'en') {
      const mLabel = months === 1 ? 'month' : 'months';
      const dLabel = remDays === 1 ? 'day' : 'days';
      if (months > 0 && remDays > 0) return `${months} ${mLabel} ${remDays} ${dLabel}`;
      if (months > 0) return `${months} ${mLabel}`;
      return `${remDays} ${dLabel}`;
    }
    const mWord = language === 'mai' ? 'माह' : language === 'hi' || language === 'bho' ? 'महीना' : 'महिना';
    const dWord = 'दिन';
    if (months > 0 && remDays > 0) {
      return `${fmt(months)} ${mWord} ${fmt(remDays)} ${dWord}`;
    }
    if (months > 0) {
      return `${fmt(months)} ${mWord}`;
    }
    return `${fmt(remDays)} ${dWord}`;
  };

  return (
    <div className="space-y-3.5 pb-20 select-none text-[#172B4D] dark:text-[#EFF4FB]">
      {/* ========================================================= */}
      {/* 2. PRIMARY "+ ADD CUSTOMER" ACTION                        */}
      {/* ========================================================= */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={handleOpenAddCustomer}
          className="flex-1 min-w-0 min-h-[46px] bg-[#155EEF] hover:bg-[#1249C4] dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8] text-white py-2.5 px-3 rounded-xl text-xs sm:text-sm font-bold shadow-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
        >
          <Plus className="w-4 h-4 shrink-0" />
          <span className="truncate">
            {language === 'en' ? 'Add Customer' : 'नयाँ ग्राहक थप्नुहोस्'}
          </span>
        </button>
      </div>

      {/* ========================================================= */}
      {/* 3. CUSTOMER-WISE SEARCH & FILTER BAR                     */}
      {/* ========================================================= */}
      <div className="bg-white dark:bg-[#111B2E] rounded-xl p-2.5 border border-[#E4EAF2] dark:border-[#22314F]">
        <div className="relative">
          <Search className="w-4 h-4 text-[#667085] dark:text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ग्राहकको नाम, मोबाइल वा ठेगाना खोज्नुहोस्..."
            className="w-full pl-9 pr-8 py-2.5 text-xs font-semibold rounded-xl bg-[#F7F9FC] dark:bg-[#0D1526] border border-[#E4EAF2] dark:border-[#22314F] text-[#172B4D] dark:text-[#EFF4FB] placeholder:text-[#667085] dark:placeholder:text-[#94A3B8] focus:bg-white dark:focus:bg-[#111B2E] focus:border-[#155EEF] dark:focus:border-[#3B82F6] focus:outline-none transition"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#667085] hover:text-[#172B4D] dark:hover:text-[#EFF4FB] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* ========================================================= */}
      {/* 4. CUSTOMER CARDS LIST (SHOWING ALL FIELDS & ACTIONS)    */}
      {/* ========================================================= */}
      {filteredCustomers.length === 0 ? (
        <div className="bg-white dark:bg-[#111B2E] rounded-xl p-8 text-center border border-[#E4EAF2] dark:border-[#22314F] space-y-3">
          <div className="w-12 h-12 mx-auto rounded-xl bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] flex items-center justify-center">
            <Users className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h4 className="text-sm font-bold text-[#172B4D] dark:text-[#EFF4FB]">कुनै ग्राहक दर्ता गरिएको छैन</h4>
            <p className="text-xs text-[#667085] dark:text-[#94A3B8] max-w-xs mx-auto leading-relaxed">
              माथिको "+ नयाँ ग्राहक थप्नुहोस्" बटन थिचेर नयाँ ग्राहकको नाम, ठेगाना, मोबाइल, सुरु मिति र दुध दर दर्ता गर्नुहोस्।
            </p>
          </div>
          <button
            type="button"
            onClick={handleOpenAddCustomer}
            className="inline-flex items-center gap-1.5 min-h-[42px] bg-[#155EEF] hover:bg-[#1249C4] dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8] text-white px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>+ नयाँ ग्राहक दर्ता गर्नुहोस्</span>
          </button>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredCustomers.map((cust) => {
            const dueInfo = customerDuesMap.get(cust.id);
            const hasPending = (dueInfo?.totalDue || 0) > 0;
            const isPaused = cust.status === 'stopped' || cust.status === 'inactive';
            const isExpanded = expandedCustomerId === cust.id;

            return (
              <div
                key={cust.id}
                onClick={() => {
                  playTapSound();
                  setExpandedCustomerId((prev) => (prev === cust.id ? null : cust.id));
                }}
                className={`bg-white dark:bg-[#111B2E] rounded-xl p-3.5 border transition cursor-pointer ${
                  isExpanded
                    ? 'border-[#155EEF] dark:border-[#3B82F6] ring-1 ring-[#155EEF]/20 dark:ring-[#3B82F6]/20'
                    : isPaused
                    ? 'border-[#E4EAF2] dark:border-[#22314F] opacity-90'
                    : dueInfo?.status === 'overdue'
                    ? 'border-rose-300 dark:border-rose-800/70'
                    : 'border-[#E4EAF2] dark:border-[#22314F] hover:border-[#93C5FD] dark:hover:border-[#3B82F6]'
                }`}
              >
                {/* Customer Top Header Info */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0 flex-1 group">
                    {/* Customer Photo */}
                    {cust.photoUrl ? (
                      <img
                        src={cust.photoUrl}
                        alt={cust.name}
                        className="w-11 h-11 rounded-xl object-cover border border-[#E4EAF2] dark:border-[#22314F] flex-shrink-0"
                      />
                    ) : (
                      <div
                        data-no-translate="true"
                        className="w-11 h-11 rounded-xl bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] border border-[#C7D7FE] dark:border-[#23417A] font-bold flex items-center justify-center text-base flex-shrink-0"
                      >
                        {(cust.name || '').trim().substring(0, 1)}
                      </div>
                    )}

                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <h3 className="text-sm font-bold text-[#172B4D] dark:text-[#EFF4FB] group-hover:text-[#155EEF] dark:group-hover:text-[#93C5FD] transition truncate">
                          {trData(cust.name)}
                        </h3>
                        {isPaused ? (
                          <span className="text-[10px] bg-[#EEF2F7] dark:bg-[#17243D] text-[#667085] dark:text-[#94A3B8] px-2 py-0.5 rounded font-semibold">
                            दूध बन्द
                          </span>
                        ) : (
                          <span className="text-[10px] bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 px-2 py-0.5 rounded font-semibold">
                            सक्रिय
                          </span>
                        )}
                      </div>

                      {/* Address & Mobile */}
                      {(cust.address || cust.mobile) && (
                        <div className="text-[11px] text-[#667085] dark:text-[#94A3B8] font-medium flex items-center gap-1.5 flex-wrap tabular-nums">
                          {cust.address && <span>{trData(cust.address)}</span>}
                          {cust.address && cust.mobile && <span>·</span>}
                          {cust.mobile && <span>{trNum(cust.mobile)}</span>}
                        </div>
                      )}

                      {/* Start Date (BS Date) & Exact Total Billing Days */}
                      <div className="text-[11px] text-[#155EEF] dark:text-[#93C5FD] font-semibold tabular-nums">
                        सुरु: {trNum(cust.startBsDate)} · कुल अवधि: {devNum(dueInfo?.totalBillingDays || 0)} दिन
                      </div>
                    </div>
                  </div>

                  {/* Due Amount, Status Badge & Quick Delete */}
                  <div className="text-right flex-shrink-0 flex flex-col items-end">
                    <span className="text-[10px] text-[#667085] dark:text-[#94A3B8] font-semibold block uppercase tracking-wider">
                      बाँकी पैसा
                    </span>
                    <span
                      className={`text-base font-bold tabular-nums ${
                        hasPending ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      रु {(dueInfo?.totalDue || 0).toLocaleString()}
                    </span>
                    <div className="flex items-center gap-1 mt-0.5 flex-wrap justify-end">
                      {dueInfo && dueInfo.advanceCredit > 0 && (
                        <span className="text-[9px] bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] font-bold tabular-nums px-1.5 py-0.5 rounded border border-[#C7D7FE] dark:border-[#23417A]">
                          Advance: रु {dueInfo.advanceCredit.toLocaleString()}
                        </span>
                      )}
                      {dueInfo && hasPending ? (
                        dueInfo.overdueDays > 0 ? (
                          <span className="text-[9px] bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 font-bold px-1.5 py-0.5 rounded border border-rose-200 dark:border-rose-800/50">
                            {formatMonthDaysDuration(dueInfo.pendingDays > 0 ? dueInfo.pendingDays : dueInfo.pendingSinceDays)} बाँकी ({formatMonthDaysDuration(dueInfo.overdueDays)} म्याद नाघ्यो)
                          </span>
                        ) : (dueInfo.pendingDays > 0 || dueInfo.pendingSinceDays > 0) ? (
                          <span className="text-[9px] bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 font-bold px-1.5 py-0.5 rounded border border-rose-200 dark:border-rose-800/50">
                            {formatMonthDaysDuration(dueInfo.pendingDays > 0 ? dueInfo.pendingDays : dueInfo.pendingSinceDays)} बाँकी
                          </span>
                        ) : dueInfo.unpaidPriorBalance > 0 ? (
                          <span className="text-[9px] bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 font-bold px-1.5 py-0.5 rounded border border-rose-200 dark:border-rose-800/50">
                            पुरानो बाँकी
                          </span>
                        ) : null
                      ) : null}
                      <span
                        className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${
                          dueInfo?.status === 'paid'
                            ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                            : dueInfo?.status === 'overdue'
                            ? 'bg-rose-100 dark:bg-rose-950/50 text-rose-800 dark:text-rose-300'
                            : dueInfo?.status === 'partial'
                            ? 'bg-sky-100 dark:bg-sky-950/50 text-sky-800 dark:text-sky-300'
                            : 'bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        {dueInfo?.status === 'paid'
                          ? 'क्लियर (Paid)'
                          : dueInfo?.status === 'overdue'
                          ? language === 'en' ? 'Overdue' : 'म्याद नाघ्यो'
                          : dueInfo?.status === 'partial'
                          ? language === 'en' ? 'Partial' : 'आंशिक'
                          : language === 'en' ? 'Pending' : 'बाँकी'}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => handleDeleteCustomer(cust.id, cust.name, e)}
                      className="p-1.5 mt-1 text-[#667085] dark:text-[#94A3B8] hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-lg transition cursor-pointer"
                      title="ग्राहक हटाउनुहोस् (Delete Customer)"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Expanded Customer Details */}
                {isExpanded && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="animate-in fade-in duration-150 cursor-default"
                  >
                    {/* Daily Milk Quantities & Rate Banner */}
                    <div className="grid grid-cols-4 gap-1.5 bg-[#F7F9FC] dark:bg-[#17243D] p-2.5 rounded-xl border border-[#E4EAF2] dark:border-[#22314F] mt-3 text-center text-xs">
                      <div>
                        <span className="text-[10px] text-[#667085] dark:text-[#94A3B8] font-semibold block">बिहान</span>
                        <span className="font-bold tabular-nums text-[#172B4D] dark:text-[#EFF4FB]">{formatMilkQtyLabel(cust.morningMilk)}</span>
                      </div>
                      <div>
                        <span className="text-[10px] text-[#667085] dark:text-[#94A3B8] font-semibold block">बेलुका</span>
                        <span className="font-bold tabular-nums text-[#172B4D] dark:text-[#EFF4FB]">{formatMilkQtyLabel(cust.eveningMilk)}</span>
                      </div>
                      <div>
                        <span className="text-[10px] text-[#667085] dark:text-[#94A3B8] font-semibold block">दैनिक जम्मा</span>
                        <span className="font-bold tabular-nums text-[#172B4D] dark:text-[#EFF4FB]">
                          {((cust.morningMilk || 0) + (cust.eveningMilk || 0)).toFixed(2)} L
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] text-[#667085] dark:text-[#94A3B8] font-semibold block">दर (Rate)</span>
                        <span className="font-bold tabular-nums text-[#155EEF] dark:text-[#93C5FD]">
                          रु {cust.milkRate}
                          {cust.eveningMilkRate && cust.eveningMilkRate !== cust.milkRate ? `/${cust.eveningMilkRate}` : ''}/L
                        </span>
                      </div>
                    </div>

                    {/* Clear Customer Account Summary */}
                    <div className="grid grid-cols-3 gap-1.5 bg-[#12316B] dark:bg-[#0F1B33] border border-[#0E2654] dark:border-[#1E325C] text-white p-2.5 rounded-xl mt-2 text-center text-[11px]">
                      <div>
                        <span className="text-[9px] text-[#CBD8F5] font-semibold block">कुल बिल (Total Bill)</span>
                        <span className="font-bold tabular-nums text-white">रु {(dueInfo?.totalBilled || 0).toLocaleString()}</span>
                      </div>
                      <div className="border-x border-white/15">
                        <span className="text-[9px] text-[#CBD8F5] font-semibold block">भुक्तानी (Paid)</span>
                        <span className="font-bold tabular-nums text-emerald-300">रु {(dueInfo?.totalPaid || 0).toLocaleString()}</span>
                      </div>
                      <div>
                        <span className="text-[9px] text-[#CBD8F5] font-semibold block">कति पैसा बाँकी (Due)</span>
                        <span className={`font-bold tabular-nums ${hasPending ? 'text-rose-300' : 'text-emerald-300'}`}>
                          रु {(dueInfo?.totalDue || 0).toLocaleString()}
                        </span>
                      </div>
                    </div>

                    {/* Customer Notes / Future Rate if present */}
                    {(cust.notes || cust.futureRate) && (
                      <div className="mt-2 space-y-1 text-[11px]">
                        {cust.notes && (
                          <div className="bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] rounded-xl px-2.5 py-1.5 text-[#667085] dark:text-[#94A3B8] font-medium">
                            नोट: {trData(cust.notes)}
                          </div>
                        )}
                        {cust.futureRate && (
                          <div className="bg-[#EFF4FF] dark:bg-[#162B52] border border-[#C7D7FE] dark:border-[#23417A] rounded-xl px-2.5 py-1.5 text-[#155EEF] dark:text-[#93C5FD] font-bold">
                            नयाँ दर: रु {trNum(cust.futureRate.rate)}/L ({trNum(cust.futureRate.effectiveDateBS)} देखि लागु)
                          </div>
                        )}
                      </div>
                    )}

                    {/* Daily Date-Based Automatic Milk & Rupee Addition Bar (Always Active, Online & Offline) */}
                    {!isPaused && (cust.morningMilk + cust.eveningMilk > 0) && (() => {
                      const missingCnt = dueInfo?.missingSummary.missingDaysCount || 0;
                      const missingAmt = dueInfo?.missingSummary.estimatedAmount || 0;

                      return (
                        <div
                          data-testid={`milk-auto-add-bar-${cust.id}`}
                          className={`mt-2 rounded-xl px-3 py-2.5 border text-[11px] space-y-2 ${
                            missingCnt > 0
                              ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/50'
                              : 'bg-emerald-50/80 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-800/50'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <CalendarDays className="w-4 h-4 shrink-0 text-emerald-700 dark:text-emerald-300" />
                            <div className="min-w-0">
                              <span className="font-bold text-[#172B4D] dark:text-[#EFF4FB] block leading-snug">
                                {language === 'en'
                                  ? 'Auto-adds daily milk & rupees automatically by date'
                                  : 'तारीख के अनुसार रोज़ दूध व पैसा अपने आप जुड़ेगा'}
                              </span>
                              <span className="text-[10px] text-[#667085] dark:text-[#94A3B8] block">
                                {language === 'en'
                                  ? 'Updates automatically on every new date (Online & Offline)'
                                  : 'हर नई तारीख बदलते ही अपने आप जुड़ता है (Online व Offline)'}
                              </span>
                            </div>
                          </div>

                          {missingCnt > 0 && (
                            <div className="flex items-center justify-between gap-2 pt-1 border-t border-amber-200/70 dark:border-amber-800/40">
                              <div className="text-amber-900 dark:text-amber-200 font-semibold leading-tight">
                                <span>{trNum(missingCnt)} दिन का दूध अभी शेष है </span>
                                <span className="text-amber-800 dark:text-amber-300 font-bold tabular-nums">
                                  (+ रु {trNum(missingAmt.toLocaleString())})
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  playSuccessSound();
                                  const added = autoFillMissingDailyEntriesForCycle(
                                    cust,
                                    dueInfo!.missingSummary.fromIso,
                                    dueInfo!.missingSummary.toIso
                                  );
                                  reloadData();
                                  showToast(`${trData(cust.name)}: ${trNum(added)} दिन का नियमित दूध हिसाब जुड़ गया!`);
                                }}
                                className="shrink-0 min-h-[30px] bg-amber-600 hover:bg-amber-700 text-white px-2.5 py-1 rounded-lg text-[10px] font-bold transition cursor-pointer"
                              >
                                अभी जोड़ें
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {/* 6 Essential Action Buttons */}
                    <div className="grid grid-cols-6 gap-1.5 mt-3 pt-3 border-t border-[#E4EAF2] dark:border-[#22314F]">
                      {/* Action 1: Payment Received */}
                      <button
                        type="button"
                        onClick={(e) => handleOpenPaymentModal(cust, e)}
                        className="min-h-[46px] flex flex-col items-center justify-center py-2 px-0.5 rounded-xl bg-[#155EEF] hover:bg-[#1249C4] dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8] text-white text-[10px] font-bold transition cursor-pointer"
                        title="भुक्तानी प्राप्त (Payment Received)"
                      >
                        <DollarSign className="w-3.5 h-3.5 mb-0.5" />
                        <span className="truncate">भुक्तानी</span>
                      </button>

                      {/* Action 2: Monthly Bill */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          playTapSound();
                          setSelectedCustomerId(cust.id);
                        }}
                        className="min-h-[46px] flex flex-col items-center justify-center py-2 px-0.5 rounded-xl bg-[#EFF4FF] dark:bg-[#162B52] hover:bg-[#E0EAFF] text-[#155EEF] dark:text-[#93C5FD] text-[10px] font-bold transition border border-[#C7D7FE] dark:border-[#23417A] cursor-pointer"
                        title="बिल विवरण (Billing Periods)"
                      >
                        <Receipt className="w-3.5 h-3.5 mb-0.5" />
                        <span className="truncate">बिल विवरण</span>
                      </button>

                      {/* Action 3: No Milk Day */}
                      <button
                        type="button"
                        onClick={(e) => handleOpenNoMilkDayModal(cust, e)}
                        className="min-h-[46px] flex flex-col items-center justify-center py-2 px-0.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 hover:bg-amber-100 text-amber-800 dark:text-amber-300 text-[10px] font-bold transition border border-amber-200 dark:border-amber-800/50 cursor-pointer"
                        title="दूध गएन (No Milk Day)"
                      >
                        <AlertCircle className="w-3.5 h-3.5 mb-0.5" />
                        <span className="truncate">दूध गएन</span>
                      </button>

                      {/* Action 4: End Bill */}
                      <button
                        type="button"
                        onClick={(e) => handleOpenEndBillModal(cust, e)}
                        className="min-h-[46px] flex flex-col items-center justify-center py-2 px-0.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 hover:bg-rose-100 text-rose-800 dark:text-rose-300 text-[10px] font-bold transition border border-rose-200 dark:border-rose-800/50 cursor-pointer"
                        title="अन्तिम बिल (End Bill)"
                      >
                        <FileText className="w-3.5 h-3.5 mb-0.5" />
                        <span className="truncate">अन्तिम बिल</span>
                      </button>

                      {/* Action 5: Edit Customer */}
                      <button
                        type="button"
                        onClick={(e) => handleOpenEditCustomer(cust, e)}
                        className="min-h-[46px] flex flex-col items-center justify-center py-2 px-0.5 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] hover:bg-[#EEF2F7] dark:hover:bg-[#1E2E4E] text-[#172B4D] dark:text-[#EFF4FB] text-[10px] font-bold transition border border-[#E4EAF2] dark:border-[#22314F] cursor-pointer"
                        title="ग्राहक विवरण सम्पादन (Edit Customer)"
                      >
                        <Edit3 className="w-3.5 h-3.5 mb-0.5" />
                        <span className="truncate">सम्पादन</span>
                      </button>

                      {/* Action 6: Customer History */}
                      <button
                        type="button"
                        onClick={(e) => handleOpenCustomerHistory(cust, e)}
                        className="min-h-[46px] flex flex-col items-center justify-center py-2 px-0.5 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] hover:bg-[#EEF2F7] dark:hover:bg-[#1E2E4E] text-[#155EEF] dark:text-[#93C5FD] text-[10px] font-bold transition border border-[#E4EAF2] dark:border-[#22314F] cursor-pointer"
                        title="ग्राहक इतिहास (Customer History)"
                      >
                        <Clock className="w-3.5 h-3.5 mb-0.5" />
                        <span className="truncate">इतिहास</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* ========================================================= */}
      {/* 5. ADD / EDIT CUSTOMER MODAL (ALL 8 REQUIRED FIELDS)      */}
      {/* ========================================================= */}
      {isCustomerModalOpen && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsCustomerModalOpen(false);
          }}
          className="fixed inset-0 z-[65] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150"
        >
          <div className="bg-white dark:bg-[#111B2E] w-full max-w-md rounded-t-2xl sm:rounded-2xl shadow-xl border border-[#E4EAF2] dark:border-[#22314F] max-h-[92vh] flex flex-col overflow-hidden">
            {/* Modal Title */}
            <div className="bg-[#12316B] dark:bg-[#0F1B33] border-b border-[#0E2654] dark:border-[#1E325C] px-4 py-3.5 text-white flex items-center justify-between shrink-0">
              <h3 className="text-sm font-bold tracking-tight flex items-center gap-2">
                <Users className="w-4 h-4 text-[#93C5FD]" />
                <span>{editingCustomerId ? 'ग्राहक विवरण सम्पादन' : 'नयाँ दुध ग्राहक फारम (New Customer)'}</span>
              </h3>
              <button
                type="button"
                onClick={() => setIsCustomerModalOpen(false)}
                className="p-1.5 bg-white/10 hover:bg-white/20 text-white rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-4 overflow-y-auto">
              {/* Field 1: Customer Photo */}
              <div className="flex items-center gap-3 bg-[#F7F9FC] dark:bg-[#17243D] p-3 rounded-xl border border-[#E4EAF2] dark:border-[#22314F]">
                {custPhoto ? (
                  <div className="relative">
                    <img
                      src={custPhoto}
                      alt="Customer"
                      className="w-14 h-14 rounded-xl object-cover border border-[#E4EAF2] dark:border-[#22314F]"
                    />
                    <button
                      type="button"
                      onClick={() => setCustPhoto(undefined)}
                      className="absolute -top-1.5 -right-1.5 bg-rose-600 text-white rounded-full p-0.5 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ) : (
                  <div className="w-14 h-14 rounded-xl bg-white dark:bg-[#111B2E] border border-dashed border-[#93C5FD] dark:border-[#23417A] flex items-center justify-center text-[#155EEF] dark:text-[#93C5FD]">
                    <Camera className="w-5 h-5" />
                  </div>
                )}

                <div className="space-y-1">
                  <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block">
                    ग्राहकको फोटो (Customer Photo)
                  </label>
                  <label className="inline-flex items-center bg-white dark:bg-[#111B2E] hover:bg-[#F7F9FC] dark:hover:bg-[#1E2E4E] text-[#172B4D] dark:text-[#EFF4FB] text-xs font-semibold py-1.5 px-3 rounded-lg border border-[#E4EAF2] dark:border-[#22314F] cursor-pointer transition">
                    <span>फोटो छान्नुहोस् / क्यामरा</span>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handlePhotoUpload}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              {/* Field 2: Customer Name */}
              <div>
                <label className="text-xs font-semibold text-[#667085] dark:text-[#94A3B8] block mb-1">
                  १. ग्राहकको पूरा नाम (Customer Name) *
                </label>
                <input
                  type="text"
                  value={custName}
                  onChange={(e) => setCustName(e.target.value)}
                  placeholder="ग्राहकको पूरा नाम लेख्नुहोस्"
                  className="w-full p-2.5 rounded-xl bg-white dark:bg-[#0D1526] border border-[#E4EAF2] dark:border-[#22314F] font-bold text-xs text-[#172B4D] dark:text-[#EFF4FB] focus:border-[#155EEF] dark:focus:border-[#3B82F6] focus:outline-none"
                />
              </div>

              {/* Field 3: Address & Field 4: Mobile Number */}
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div>
                  <label className="font-semibold text-[#667085] dark:text-[#94A3B8] block mb-1">
                    २. ठेगाना (Address)
                  </label>
                  <input
                    type="text"
                    value={custAddress}
                    onChange={(e) => setCustAddress(e.target.value)}
                    placeholder="ठेगाना (गाउँ / टोल / वडा)"
                    className="w-full p-2.5 rounded-xl bg-white dark:bg-[#0D1526] border border-[#E4EAF2] dark:border-[#22314F] font-semibold text-[#172B4D] dark:text-[#EFF4FB] focus:border-[#155EEF] dark:focus:border-[#3B82F6] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="font-semibold text-[#667085] dark:text-[#94A3B8] block mb-1">
                    ३. मोबाइल नम्बर (Mobile Number)
                  </label>
                  <input
                    type="tel"
                    inputMode="tel"
                    value={custMobile}
                    onChange={(e) => setCustMobile(e.target.value)}
                    placeholder="मोबाइल नम्बर"
                    className="w-full p-2.5 rounded-xl bg-white dark:bg-[#0D1526] border border-[#E4EAF2] dark:border-[#22314F] font-bold tabular-nums text-[#172B4D] dark:text-[#EFF4FB] focus:border-[#155EEF] dark:focus:border-[#3B82F6] focus:outline-none"
                  />
                </div>
              </div>

              {/* Field 5: Milk Start Date (Nepali BS Calendar) */}
              <div className="bg-[#EFF4FF] dark:bg-[#162B52] p-3 rounded-xl border border-[#C7D7FE] dark:border-[#23417A] space-y-1.5">
                <label className="text-xs font-bold text-[#12316B] dark:text-[#DBEAFE] block">
                  ४. दूध सुरु मिति (Milk Start Date - BS Calendar) *
                </label>
                <NepaliBSDatePicker
                  value={custStartDateISO}
                  onChange={(iso) => setCustStartDateISO(iso)}
                  buttonClassName="w-full bg-white dark:bg-[#111B2E] text-xs font-bold py-2"
                />
                <div className="text-[11px] text-[#155EEF] dark:text-[#93C5FD] font-bold mt-1 tabular-nums">
                  बिलिंग अवधि सुरु: {formatEnglishBSDate(custStartDateISO)}
                </div>
                <p className="text-[10px] text-[#667085] dark:text-[#CBD8F5] leading-snug">
                  ग्राहकको बिलिंग अवधि र बकाया समय यही सुरु मितिदेखि आजसम्मको सटीक दिनको गन्ती (३० दिनको चक्र) अनुसार गणना हुनेछ।
                </p>
              </div>

              {/* Field 6: Morning Milk, Field 7: Evening Milk & Field 8: Milk Rate */}
              <div className="space-y-3 text-xs">
                {/* Morning Milk */}
                <div className="bg-[#F7F9FC] dark:bg-[#17243D] p-3 rounded-xl border border-[#E4EAF2] dark:border-[#22314F] space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                      ५. बिहान दुध (Morning Milk)
                    </label>
                    <span className="text-[11px] font-bold tabular-nums text-[#155EEF] dark:text-[#93C5FD] bg-[#EFF4FF] dark:bg-[#162B52] px-2 py-0.5 rounded border border-[#C7D7FE] dark:border-[#23417A]">
                      {getMilkQtyDisplayLabel(custMorningMilk)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      inputMode="decimal"
                      step="any"
                      value={custMorningMilk}
                      onChange={(e) => setCustMorningMilk(e.target.value)}
                      placeholder="०.२५, ०.५, १.५..."
                      className="w-24 p-2 rounded-xl border border-[#E4EAF2] dark:border-[#22314F] font-bold tabular-nums text-center bg-white dark:bg-[#0D1526] text-sm text-[#172B4D] dark:text-[#EFF4FB] focus:border-[#155EEF] dark:focus:border-[#3B82F6] focus:outline-none"
                    />
                    <div className="flex-1 flex flex-wrap gap-1">
                      {MILK_QTY_PRESETS.map((p) => {
                        const isSelected = parseFloat(custMorningMilk) === p.num;
                        return (
                          <button
                            key={p.value}
                            type="button"
                            onClick={() => setCustMorningMilk(p.value)}
                            className={`text-[10px] font-bold px-2 py-1 rounded-lg border transition cursor-pointer ${
                              isSelected
                                ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white border-[#155EEF] dark:border-[#2563EB]'
                                : 'bg-white dark:bg-[#111B2E] text-[#667085] dark:text-[#94A3B8] border-[#E4EAF2] dark:border-[#22314F] hover:bg-[#F7F9FC]'
                            }`}
                          >
                            {p.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Evening Milk */}
                <div className="bg-[#F7F9FC] dark:bg-[#17243D] p-3 rounded-xl border border-[#E4EAF2] dark:border-[#22314F] space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                      ६. बेलुका दुध (Evening Milk)
                    </label>
                    <span className="text-[11px] font-bold tabular-nums text-[#155EEF] dark:text-[#93C5FD] bg-[#EFF4FF] dark:bg-[#162B52] px-2 py-0.5 rounded border border-[#C7D7FE] dark:border-[#23417A]">
                      {getMilkQtyDisplayLabel(custEveningMilk)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      inputMode="decimal"
                      step="any"
                      value={custEveningMilk}
                      onChange={(e) => setCustEveningMilk(e.target.value)}
                      placeholder="०.२५, ०.५, १.५..."
                      className="w-24 p-2 rounded-xl border border-[#E4EAF2] dark:border-[#22314F] font-bold tabular-nums text-center bg-white dark:bg-[#0D1526] text-sm text-[#172B4D] dark:text-[#EFF4FB] focus:border-[#155EEF] dark:focus:border-[#3B82F6] focus:outline-none"
                    />
                    <div className="flex-1 flex flex-wrap gap-1">
                      {MILK_QTY_PRESETS.map((p) => {
                        const isSelected = parseFloat(custEveningMilk) === p.num;
                        return (
                          <button
                            key={p.value}
                            type="button"
                            onClick={() => setCustEveningMilk(p.value)}
                            className={`text-[10px] font-bold px-2 py-1 rounded-lg border transition cursor-pointer ${
                              isSelected
                                ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white border-[#155EEF] dark:border-[#2563EB]'
                                : 'bg-white dark:bg-[#111B2E] text-[#667085] dark:text-[#94A3B8] border-[#E4EAF2] dark:border-[#22314F] hover:bg-[#F7F9FC]'
                            }`}
                          >
                            {p.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Milk Rate (+ Optional Separate Evening Rate) */}
                <div className="bg-[#EFF4FF] dark:bg-[#162B52] p-3 rounded-xl border border-[#C7D7FE] dark:border-[#23417A] space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                      ७. दुध दर (Milk Rate प्रति Ltr/kg) *
                    </label>
                    <span className="text-[11px] font-bold tabular-nums text-[#155EEF] dark:text-[#93C5FD]">
                      रु {custRate} / L
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-[#667085] dark:text-[#94A3B8]">रु</span>
                    <input
                      type="number"
                      inputMode="decimal"
                      step="any"
                      value={custRate}
                      onChange={(e) => setCustRate(e.target.value)}
                      placeholder="80"
                      className="w-24 p-2 rounded-xl border border-[#C7D7FE] dark:border-[#23417A] font-bold tabular-nums text-center bg-white dark:bg-[#0D1526] text-sm text-[#155EEF] dark:text-[#93C5FD] focus:border-[#155EEF] dark:focus:border-[#3B82F6] focus:outline-none"
                    />
                    <div className="flex-1 flex flex-wrap gap-1">
                      {['60', '70', '75', '80', '85', '90', '100'].map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setCustRate(r)}
                          className={`text-[10px] font-bold tabular-nums px-2 py-1 rounded-lg border transition cursor-pointer ${
                            custRate === r
                              ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white border-[#155EEF] dark:border-[#2563EB]'
                              : 'bg-white dark:bg-[#111B2E] text-[#667085] dark:text-[#94A3B8] border-[#E4EAF2] dark:border-[#22314F] hover:bg-[#F7F9FC]'
                          }`}
                        >
                          रु {r}
                        </button>
                      ))}
                    </div>
                  </div>

                  <label className="flex items-center gap-2 pt-1 text-[11px] font-semibold text-[#172B4D] dark:text-[#EFF4FB] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useSeparateEveningRate}
                      onChange={(e) => {
                        setUseSeparateEveningRate(e.target.checked);
                        if (e.target.checked && !custEveningRate) {
                          setCustEveningRate(custRate);
                        }
                      }}
                      className="rounded border-[#C7D7FE] accent-[#155EEF]"
                    />
                    <span>बेलुकाको दूधको अलग दर राख्ने? (Separate Evening Rate)</span>
                  </label>

                  {useSeparateEveningRate && (
                    <div className="flex items-center gap-2 pt-1">
                      <span className="text-[11px] font-bold text-[#155EEF] dark:text-[#93C5FD]">बेलुका दर: रु</span>
                      <input
                        type="number"
                        inputMode="decimal"
                        step="any"
                        value={custEveningRate}
                        onChange={(e) => setCustEveningRate(e.target.value)}
                        placeholder={custRate}
                        className="w-24 p-1.5 rounded-xl border border-[#C7D7FE] dark:border-[#23417A] font-bold tabular-nums text-center bg-white dark:bg-[#0D1526] text-xs text-[#155EEF] dark:text-[#93C5FD] focus:border-[#155EEF] focus:outline-none"
                      />
                      <span className="text-[10px] text-[#667085] dark:text-[#94A3B8]">प्रति लिटर</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Customer Status (Active / Stopped / Inactive) when Editing */}
              {editingCustomerId && (
                <div>
                  <label className="text-xs font-semibold text-[#667085] dark:text-[#94A3B8] block mb-1">
                    ग्राहक स्थिति (Customer Status)
                  </label>
                  <div className="grid grid-cols-3 gap-1.5 text-xs font-bold">
                    {(
                      [
                        { id: 'active', label: 'सक्रिय (Active)' },
                        { id: 'stopped', label: 'रोकिएको (Stopped)' },
                        { id: 'inactive', label: 'बन्द (Inactive)' },
                      ] as const
                    ).map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => setCustStatus(st.id)}
                        className={`min-h-[38px] py-2 rounded-xl border text-center cursor-pointer transition ${
                          custStatus === st.id
                            ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white border-[#155EEF] dark:border-[#2563EB]'
                            : 'bg-[#F7F9FC] dark:bg-[#17243D] text-[#667085] dark:text-[#94A3B8] border-[#E4EAF2] dark:border-[#22314F]'
                        }`}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Opening Previous Balance (Optional) */}
              <div>
                <label className="text-xs font-semibold text-[#667085] dark:text-[#94A3B8] block mb-1">
                  ८. अघिल्लो / पुरानो बाँकी रकम (Opening Balance - रु, Optional)
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="any"
                  value={custOpeningBalance}
                  onChange={(e) => setCustOpeningBalance(e.target.value)}
                  placeholder="0"
                  className="w-full p-2.5 rounded-xl bg-white dark:bg-[#0D1526] border border-[#E4EAF2] dark:border-[#22314F] font-bold tabular-nums text-xs text-rose-700 dark:text-rose-400 focus:border-[#155EEF] dark:focus:border-[#3B82F6] focus:outline-none"
                />
              </div>

              {/* Automatic Date-Based Daily Milk & Rupee Addition Info */}
              <div className="bg-emerald-50/80 dark:bg-emerald-950/30 p-3 rounded-xl border border-emerald-200 dark:border-emerald-800/50 space-y-2 text-[11px]">
                <div className="flex items-start gap-2">
                  <CalendarDays className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700 dark:text-emerald-300" />
                  <div className="space-y-0.5">
                    <span className="font-bold text-[#12316B] dark:text-[#DBEAFE] block">
                      {language === 'en'
                        ? 'Automatic daily milk & rupees by calendar date'
                        : 'तारीख के अनुसार रोज़ दूध व पैसा अपने आप जुड़ेगा'}
                    </span>
                    <span className="text-[10px] text-[#475467] dark:text-[#CBD5E1] block">
                      {language === 'en'
                        ? 'Updates automatically as soon as the date changes (Online & Offline).'
                        : 'नई तारीख लगते ही अपने आप दूध और पैसा जुड़ जाएगा (Online व Offline)।'}
                    </span>
                  </div>
                </div>

                {!editingCustomerId && (
                  <label className="flex items-start gap-2 pt-1.5 border-t border-emerald-200/80 dark:border-emerald-800/40 font-semibold text-[#12316B] dark:text-[#DBEAFE] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoFillNewCustomer}
                      onChange={(e) => setAutoFillNewCustomer(e.target.checked)}
                      className="mt-0.5 rounded border-[#C7D7FE] accent-[#155EEF]"
                    />
                    <span>
                      सुरु मितिदेखि आजसम्मको नियमित दूध रेकर्ड तुरुन्तै जोड्नुहोस् (Auto-fill Start Date to Today)
                    </span>
                  </label>
                )}
              </div>

              {/* Optional Notes */}
              <div>
                <label className="text-xs font-semibold text-[#667085] dark:text-[#94A3B8] block mb-1">
                  ९. कैफियत / नोट (Notes - Optional)
                </label>
                <input
                  type="text"
                  value={custNotes}
                  onChange={(e) => setCustNotes(e.target.value)}
                  placeholder="उदा. भैंसीको शुद्ध दुध, दैनिक नियमित"
                  className="w-full p-2.5 rounded-xl bg-white dark:bg-[#0D1526] border border-[#E4EAF2] dark:border-[#22314F] font-semibold text-xs text-[#172B4D] dark:text-[#EFF4FB] focus:border-[#155EEF] dark:focus:border-[#3B82F6] focus:outline-none"
                />
              </div>

              {/* Save and Delete Actions */}
              <div className="pt-1 flex items-center justify-between gap-2">
                {editingCustomerId ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const cust = customers.find((c) => c.id === editingCustomerId);
                        if (cust) {
                          handleDeleteCustomer(cust.id, cust.name);
                          setIsCustomerModalOpen(false);
                        }
                      }}
                      className="min-h-[44px] py-2.5 px-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 hover:bg-rose-100 text-rose-700 dark:text-rose-300 font-bold text-xs flex items-center justify-center gap-1 transition border border-rose-200 dark:border-rose-800/50 cursor-pointer"
                      title="यो ग्राहक हटाउनुहोस्"
                    >
                      <Trash2 className="w-4 h-4" />
                      <span>हटाउनुहोस्</span>
                    </button>
                    <div className="flex items-center gap-2 flex-1">
                      <button
                        type="button"
                        onClick={() => setIsCustomerModalOpen(false)}
                        className="w-1/2 min-h-[44px] py-2.5 rounded-xl bg-[#EEF2F7] dark:bg-[#17243D] text-[#172B4D] dark:text-[#EFF4FB] font-bold text-xs hover:bg-[#E4EAF2] transition cursor-pointer"
                      >
                        रद्द
                      </button>
                      <button
                        type="button"
                        onClick={handleSaveCustomer}
                        className="w-1/2 min-h-[44px] py-2.5 rounded-xl bg-[#155EEF] hover:bg-[#1249C4] dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8] text-white font-bold text-xs transition cursor-pointer"
                      >
                        अपडेट गर्नुहोस्
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setIsCustomerModalOpen(false)}
                      className="w-1/3 min-h-[44px] py-2.5 rounded-xl bg-[#EEF2F7] dark:bg-[#17243D] text-[#172B4D] dark:text-[#EFF4FB] font-bold text-xs hover:bg-[#E4EAF2] transition cursor-pointer"
                    >
                      रद्द गर्नुहोस्
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveCustomer}
                      className="w-2/3 min-h-[44px] py-2.5 rounded-xl bg-[#155EEF] hover:bg-[#1249C4] dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8] text-white font-bold text-xs transition cursor-pointer"
                    >
                      सुरक्षित गर्नुहोस् (Save Customer)
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* 6. DAILY MILK ENTRY MODAL (FOR SELECTED CUSTOMER)        */}
      {/* ========================================================= */}
      {isDailyEntryModalOpen && dailyEntryCustomer && (() => {
        const effRates = getEffectiveRatesForDate(dailyEntryCustomer, entryDateISO);
        const liveTotalMilk = entryIsNoMilk ? 0 : Math.round((entryMorningLtr + entryEveningLtr) * 100) / 100;
        const liveTotalAmt = entryIsNoMilk
          ? 0
          : Math.round(entryMorningLtr * effRates.morningRate + entryEveningLtr * effRates.eveningRate);

        return (
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setIsDailyEntryModalOpen(false);
                setEditingDailyRecordId(null);
              }
            }}
            className="fixed inset-0 z-[65] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150"
          >
            <div className="bg-white dark:bg-[#111B2E] w-full max-w-sm rounded-t-2xl sm:rounded-2xl shadow-xl border border-[#E4EAF2] dark:border-[#22314F] max-h-[92vh] flex flex-col overflow-hidden">
              <div className="bg-[#12316B] dark:bg-[#0F1B33] px-4 py-3.5 text-white flex items-center justify-between shrink-0 border-b border-[#0E2654] dark:border-[#1E325C]">
                <div>
                  <h3 className="text-sm font-bold tracking-tight">
                    {editingDailyRecordId ? 'दैनिक दुध सम्पादन (Edit Entry)' : 'दैनिक दुध प्रविष्टि (Daily Entry)'}
                  </h3>
                  <p className="text-[11px] text-[#CBD8F5] font-semibold">
                    {trData(dailyEntryCustomer.name)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsDailyEntryModalOpen(false);
                    setEditingDailyRecordId(null);
                  }}
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 space-y-3.5 overflow-y-auto">
                {/* Date Selector */}
                <div>
                  <label className="text-xs font-semibold text-[#667085] dark:text-[#94A3B8] block mb-1">
                    प्रविष्टि मिति (BS Date)
                  </label>
                  <NepaliBSDatePicker
                    value={entryDateISO}
                    onChange={(iso) => {
                      setEntryDateISO(iso);
                      const existing = dailyRecords.find(
                        (r) => r.customerId === dailyEntryCustomer.id && r.date === iso
                      );
                      if (existing) {
                        setEditingDailyRecordId(existing.id);
                        setEntryMorningLtr(existing.morningMilk);
                        setEntryEveningLtr(existing.eveningMilk);
                        setEntryIsNoMilk(existing.isNoMilk);
                        setEntryNote(existing.note || '');
                      } else {
                        setEditingDailyRecordId(null);
                        setEntryMorningLtr(dailyEntryCustomer.morningMilk);
                        setEntryEveningLtr(dailyEntryCustomer.eveningMilk);
                        setEntryIsNoMilk(false);
                        setEntryNote('');
                      }
                    }}
                    buttonClassName="w-full text-xs"
                  />
                </div>

                {/* No Milk (छुट्टी) Toggle Button */}
                <button
                  type="button"
                  onClick={() => setEntryIsNoMilk(!entryIsNoMilk)}
                  className={`w-full min-h-[42px] py-2.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center justify-center gap-1.5 ${
                    entryIsNoMilk
                      ? 'bg-rose-600 text-white'
                      : 'bg-[#EEF2F7] dark:bg-[#17243D] text-[#172B4D] dark:text-[#EFF4FB] hover:bg-[#E4EAF2] dark:hover:bg-[#1E2E4E]'
                  }`}
                >
                  {entryIsNoMilk ? 'आज दूध बन्द छ (छुट्टी / रु ० रेकर्ड हुनेछ)' : 'आज दूध छुट्टी / बन्द गर्ने हो?'}
                </button>

                {!entryIsNoMilk ? (
                  <div className="space-y-3">
                    <div className="space-y-2.5 text-xs">
                      {/* Morning Milk */}
                      <div className="bg-[#F7F9FC] dark:bg-[#17243D] p-3 rounded-xl border border-[#E4EAF2] dark:border-[#22314F]">
                        <div className="flex items-center justify-between mb-1.5">
                          <label className="font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                            बिहान दुध (Morning Ltr)
                          </label>
                          <span className="text-[11px] font-bold tabular-nums text-[#155EEF] dark:text-[#93C5FD] bg-[#EFF4FF] dark:bg-[#162B52] px-2 py-0.5 rounded border border-[#C7D7FE] dark:border-[#23417A]">
                            {getMilkQtyDisplayLabel(entryMorningLtr)} · रु {effRates.morningRate}/L
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            inputMode="decimal"
                            step="any"
                            value={entryMorningLtr === 0 ? '' : entryMorningLtr}
                            onChange={(e) => setEntryMorningLtr(parseFloat(e.target.value) || 0)}
                            placeholder="0"
                            className="w-20 p-2 rounded-xl border border-[#E4EAF2] dark:border-[#22314F] font-bold tabular-nums text-center bg-white dark:bg-[#0D1526] text-sm text-[#172B4D] dark:text-[#EFF4FB] focus:border-[#155EEF] dark:focus:border-[#3B82F6] outline-none"
                          />
                          <div className="flex-1 flex flex-wrap gap-1">
                            {MILK_QTY_PRESETS.map((p) => (
                              <button
                                key={p.value}
                                type="button"
                                onClick={() => setEntryMorningLtr(p.num)}
                                className={`text-[10px] font-bold px-1.5 py-1 rounded-lg border transition cursor-pointer ${
                                  entryMorningLtr === p.num
                                    ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white border-[#155EEF] dark:border-[#2563EB]'
                                    : 'bg-white dark:bg-[#111B2E] text-[#667085] dark:text-[#94A3B8] border-[#E4EAF2] dark:border-[#22314F]'
                                }`}
                              >
                                {p.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>

                      {/* Evening Milk */}
                      <div className="bg-[#F7F9FC] dark:bg-[#17243D] p-3 rounded-xl border border-[#E4EAF2] dark:border-[#22314F]">
                        <div className="flex items-center justify-between mb-1.5">
                          <label className="font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                            बेलुका दुध (Evening Ltr)
                          </label>
                          <span className="text-[11px] font-bold tabular-nums text-[#155EEF] dark:text-[#93C5FD] bg-[#EFF4FF] dark:bg-[#162B52] px-2 py-0.5 rounded border border-[#C7D7FE] dark:border-[#23417A]">
                            {getMilkQtyDisplayLabel(entryEveningLtr)} · रु {effRates.eveningRate}/L
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            inputMode="decimal"
                            step="any"
                            value={entryEveningLtr === 0 ? '' : entryEveningLtr}
                            onChange={(e) => setEntryEveningLtr(parseFloat(e.target.value) || 0)}
                            placeholder="0"
                            className="w-20 p-2 rounded-xl border border-[#E4EAF2] dark:border-[#22314F] font-bold tabular-nums text-center bg-white dark:bg-[#0D1526] text-sm text-[#172B4D] dark:text-[#EFF4FB] focus:border-[#155EEF] dark:focus:border-[#3B82F6] outline-none"
                          />
                          <div className="flex-1 flex flex-wrap gap-1">
                            {MILK_QTY_PRESETS.map((p) => (
                              <button
                                key={p.value}
                                type="button"
                                onClick={() => setEntryEveningLtr(p.num)}
                                className={`text-[10px] font-bold px-1.5 py-1 rounded-lg border transition cursor-pointer ${
                                  entryEveningLtr === p.num
                                    ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white border-[#155EEF] dark:border-[#2563EB]'
                                    : 'bg-white dark:bg-[#111B2E] text-[#667085] dark:text-[#94A3B8] border-[#E4EAF2] dark:border-[#22314F]'
                                }`}
                              >
                                {p.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Live Amount Calculation */}
                    <div className="bg-[#EFF4FF] dark:bg-[#162B52] p-3 rounded-xl text-center text-xs border border-[#C7D7FE] dark:border-[#23417A]">
                      <span className="text-[#155EEF] dark:text-[#93C5FD] font-semibold block text-[11px] tabular-nums">
                        जम्मा दुध: {liveTotalMilk.toFixed(2)} Ltr (बिहान रु{effRates.morningRate} · बेलुका रु{effRates.eveningRate})
                      </span>
                      <span className="text-base font-bold tabular-nums text-[#12316B] dark:text-[#EFF4FB]">
                        कुल दैनिक रकम: रु {liveTotalAmt.toLocaleString()}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="p-4 bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-200 rounded-xl text-center text-xs font-bold border border-rose-200 dark:border-rose-800/50">
                    यो मितिमा कुनै दुध आपूर्ति भएको छैन भनी रेकर्ड हुनेछ।
                  </div>
                )}

                <div>
                  <label className="text-[11px] font-semibold text-[#667085] dark:text-[#94A3B8] block mb-1">
                    टिप्पणी / कैफियत (Remarks - Optional)
                  </label>
                  <input
                    type="text"
                    value={entryNote}
                    onChange={(e) => setEntryNote(e.target.value)}
                    placeholder="उदा. बिहान मात्र दूध लगियो"
                    className="w-full p-2.5 rounded-xl bg-white dark:bg-[#0D1526] border border-[#E4EAF2] dark:border-[#22314F] text-xs font-semibold text-[#172B4D] dark:text-[#EFF4FB] focus:border-[#155EEF] dark:focus:border-[#3B82F6] outline-none"
                  />
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setIsDailyEntryModalOpen(false);
                      setEditingDailyRecordId(null);
                    }}
                    className="w-1/3 min-h-[44px] py-2.5 rounded-xl bg-[#EEF2F7] dark:bg-[#17243D] text-[#172B4D] dark:text-[#EFF4FB] font-bold text-xs cursor-pointer"
                  >
                    रद्द
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveDailyEntry}
                    className="w-2/3 min-h-[44px] py-2.5 rounded-xl bg-[#155EEF] hover:bg-[#1249C4] dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8] text-white font-bold text-xs transition cursor-pointer"
                  >
                    {editingDailyRecordId ? 'अपडेट सुरक्षित गर्नुहोस्' : 'रेकर्ड सुरक्षित गर्नुहोस्'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ========================================================= */}
      {/* 7. CUSTOMER DETAILED PROFILE & MONTHLY BILLS MODAL        */}
      {/* ========================================================= */}
      {selectedCustomer && (() => {
        const custFinalBills = finalBills.filter((b) => b.customerId === selectedCustomer.id);
        const custDaily = dailyRecords.filter((r) => r.customerId === selectedCustomer.id);
        const custPaymentsForProfile = payments.filter((p) => p.customerId === selectedCustomer.id);
        const todayIso = getTodayISOLocal();

        const balanceBreakdown = calculatePendingBalance(
          selectedCustomer,
          selectedCustomerBillingCycles,
          custPaymentsForProfile,
          custDaily
        );
        const unpaidPriorBalance = balanceBreakdown.unpaidPriorBalance;
        const profileRemainingBalance = balanceBreakdown.remainingBalance;
        const profileTotalBilled = balanceBreakdown.totalBilledAll;
        const profileTotalPaid = balanceBreakdown.totalPaymentsRecorded;
        const profilePendingDays =
          balanceBreakdown.pendingDays > 0
            ? balanceBreakdown.pendingDays
            : balanceBreakdown.pendingSinceDays;

        const suppliedDailyRecords = custDaily.filter(
          (r) => !r.isNoMilk && ((r.totalAmount || 0) > 0 || (r.totalMilk || 0) > 0)
        );
        const totalSuppliedDays = suppliedDailyRecords.length;
        const totalSuppliedMilkLtr =
          Math.round(suppliedDailyRecords.reduce((sum, r) => sum + (r.totalMilk || 0), 0) * 100) / 100;

        const suppliedDateSet = new Set(
          suppliedDailyRecords.map((r) => r.date.slice(0, 10)).filter(Boolean)
        );
        const startIso = selectedCustomer.startDate ? selectedCustomer.startDate.slice(0, 10) : '';
        const noMilkDateSet = new Set<string>();
        custDaily.forEach((r) => {
          if (r.isNoMilk && r.date) {
            const dIso = r.date.slice(0, 10);
            if (dIso <= todayIso && !suppliedDateSet.has(dIso)) {
              noMilkDateSet.add(dIso);
            }
          }
        });
        noMilkDays.forEach((n) => {
          if (n.customerId === selectedCustomer.id && n.isoDate) {
            const dIso = n.isoDate.slice(0, 10);
            if (dIso <= todayIso && (!startIso || dIso >= startIso) && !suppliedDateSet.has(dIso)) {
              noMilkDateSet.add(dIso);
            }
          }
        });
        const noMilkDaysCount = noMilkDateSet.size;
        let noMilkDeductedAmount = 0;
        noMilkDateSet.forEach((dIso) => {
          const r = getEffectiveRatesForDate(selectedCustomer, dIso);
          noMilkDeductedAmount += Math.round(
            (selectedCustomer.morningMilk || 0) * r.morningRate +
              (selectedCustomer.eveningMilk || 0) * r.eveningRate
          );
        });

        const suppliedBillAmount = Math.max(0, profileTotalBilled - balanceBreakdown.totalPriorBalance);
        const grossRegularMilkAmount = suppliedBillAmount + noMilkDeductedAmount;
        const grossCalendarDays = totalSuppliedDays + noMilkDaysCount;

        const todayRecord = custDaily.find((r) => r.date === todayIso);
        const todayRates = getEffectiveRatesForDate(selectedCustomer, todayIso);
        const scheduledDailyLtr =
          Math.round(((selectedCustomer.morningMilk || 0) + (selectedCustomer.eveningMilk || 0)) * 100) / 100;
        const scheduledDailyAmt = Math.round(
          (selectedCustomer.morningMilk || 0) * todayRates.morningRate +
            (selectedCustomer.eveningMilk || 0) * todayRates.eveningRate
        );

        const custPaymentsSorted = [...custPaymentsForProfile].sort(
          (a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt
        );
        const buildSelectedCustomerFullBill = () =>
          buildFullCustomerBillSummary(selectedCustomer, {
            dailyRecordsOverride: custDaily,
            paymentsOverride: custPaymentsForProfile,
            todayIsoOverride: todayIso,
          });

        return (
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setSelectedCustomerId(null);
            }}
            className="fixed inset-0 z-[45] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150"
          >
            <div className="bg-white dark:bg-[#111B2E] w-full max-w-lg max-h-[93vh] rounded-t-2xl sm:rounded-2xl shadow-xl border border-[#E4EAF2] dark:border-[#22314F] flex flex-col overflow-hidden">
              {/* Header */}
              <div className="px-4 py-3.5 bg-[#12316B] dark:bg-[#0F1B33] text-white flex items-center justify-between shrink-0 border-b border-[#0E2654] dark:border-[#1E325C]">
                <div className="flex items-center gap-2.5 min-w-0">
                  {selectedCustomer.photoUrl ? (
                    <img
                      src={selectedCustomer.photoUrl}
                      alt={selectedCustomer.name}
                      className="w-11 h-11 rounded-xl object-cover border border-white/25 shrink-0"
                    />
                  ) : (
                    <div className="w-11 h-11 rounded-xl bg-white/15 text-white font-bold flex items-center justify-center text-base shrink-0">
                      {trData(selectedCustomer.name).substring(0, 1)}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <h3 className="text-sm font-bold text-white truncate">
                        {trData(selectedCustomer.name)}
                      </h3>
                      <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-white/15 text-[#DBEAFE]">
                        {selectedCustomer.status}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#CBD8F5] truncate">
                      {selectedCustomer.address ? trData(selectedCustomer.address) : 'स्थानीय'} · बिल, प्रिन्ट, डाउनलोड, सेयर र भुक्तानी रेकर्ड
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleDeleteCustomer(selectedCustomer.id, selectedCustomer.name)}
                    className="p-2 bg-rose-500/20 hover:bg-rose-600 text-rose-100 hover:text-white rounded-lg transition cursor-pointer"
                    title="ग्राहक हटाउनुहोस्"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedCustomerId(null)}
                    className="p-2 bg-white/10 hover:bg-white/20 text-white rounded-lg transition cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Scrollable Profile Content */}
              <div className="p-4 overflow-y-auto space-y-3.5">

                {/* Always-Visible Total Bill, Akaaj (No Milk), Paid & Remaining Summary */}
                <div className="rounded-xl bg-[#12316B] dark:bg-[#0F1B33] border border-[#0E2654] dark:border-[#1E325C] text-white p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#93C5FD]">
                      कुल हिसाब सारांश (Account Summary)
                    </span>
                    {todayRecord ? (
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-md tabular-nums ${
                          todayRecord.isNoMilk
                            ? 'bg-rose-500/25 text-rose-200 border border-rose-400/30'
                            : 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/30'
                        }`}
                      >
                        {todayRecord.isNoMilk
                          ? 'आज: दूध गएन (अकाज)'
                          : `आज: ${todayRecord.totalMilk} L (रु ${Math.round(todayRecord.totalAmount || 0).toLocaleString()})`}
                      </span>
                    ) : selectedCustomer.status === 'active' && scheduledDailyLtr > 0 ? (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-white/10 text-[#DBEAFE] border border-white/15 tabular-nums">
                        दैनिक: {scheduledDailyLtr} L (रु {scheduledDailyAmt.toLocaleString()}/दिन)
                      </span>
                    ) : null}
                  </div>

                  <div className="space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#DBEAFE] font-medium">
                        {noMilkDaysCount > 0
                          ? `कुल नियमित दूध (${devNum(grossCalendarDays)} दिन)`
                          : `कुल दूध पैसा (${devNum(totalSuppliedDays)} दिन · ${totalSuppliedMilkLtr} L)`}
                      </span>
                      <span className="font-bold text-white tabular-nums">
                        रु {grossRegularMilkAmount.toLocaleString()}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#CBD8F5] font-medium">
                        दूध गएन / अकाज ({devNum(noMilkDaysCount)} दिन)
                      </span>
                      <span
                        className={`font-bold tabular-nums ${
                          noMilkDeductedAmount > 0 ? 'text-amber-300' : 'text-[#CBD8F5]'
                        }`}
                      >
                        {noMilkDeductedAmount > 0
                          ? `- रु ${noMilkDeductedAmount.toLocaleString()}`
                          : 'रु ०'}
                      </span>
                    </div>

                    {noMilkDaysCount > 0 && (
                      <div className="flex items-center justify-between gap-2 text-[11px] text-[#93C5FD]">
                        <span>
                          पक्का दूध बिल ({devNum(totalSuppliedDays)} दिन · {totalSuppliedMilkLtr} L)
                        </span>
                        <span className="font-bold tabular-nums">
                          रु {suppliedBillAmount.toLocaleString()}
                        </span>
                      </div>
                    )}

                    {balanceBreakdown.totalPriorBalance > 0 && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#DBEAFE] font-medium">
                          पुरानो / अघिल्लो बाँकी (Opening)
                        </span>
                        <span className="font-bold text-white tabular-nums">
                          + रु {balanceBreakdown.totalPriorBalance.toLocaleString()}
                        </span>
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-emerald-200 font-medium">
                        दिएको / भुक्तानी ({devNum(custPaymentsSorted.length)} पटक)
                      </span>
                      <span className="font-bold text-emerald-300 tabular-nums">
                        {profileTotalPaid > 0 ? `- रु ${profileTotalPaid.toLocaleString()}` : 'रु ०'}
                      </span>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-white/15 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-bold text-white">अहिले बाँकी (Remaining):</span>
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded tabular-nums ${
                          profileRemainingBalance > 0
                            ? 'bg-rose-500/30 text-rose-100 border border-rose-400/40'
                            : 'bg-emerald-500/30 text-emerald-100 border border-emerald-400/40'
                        }`}
                      >
                        {profileRemainingBalance > 0
                          ? `${devNum(profilePendingDays)} दिन बाँकी`
                          : 'चुक्ता (Paid)'}
                      </span>
                    </div>
                    <span
                      className={`text-lg font-extrabold tabular-nums ${
                        profileRemainingBalance > 0 ? 'text-amber-300' : 'text-emerald-300'
                      }`}
                    >
                      रु {profileRemainingBalance.toLocaleString()}
                    </span>
                  </div>

                  {balanceBreakdown.advanceCredit > 0 && (
                    <div className="flex items-center justify-between text-[11px] font-bold text-emerald-300 bg-emerald-500/15 border border-emerald-400/30 rounded-lg px-2.5 py-1.5 tabular-nums">
                      <span>अग्रिम जमा (Advance Credit)</span>
                      <span>रु {balanceBreakdown.advanceCredit.toLocaleString()}</span>
                    </div>
                  )}

                  <div className="text-[10px] text-[#CBD8F5] bg-white/10 rounded-lg px-2.5 py-1.5 tabular-nums">
                    हिसाब: रु {(grossRegularMilkAmount + balanceBreakdown.totalPriorBalance).toLocaleString()} − अकाज रु {noMilkDeductedAmount.toLocaleString()} − भुक्तानी रु {profileTotalPaid.toLocaleString()} = रु {profileRemainingBalance.toLocaleString()} बाँकी
                    {balanceBreakdown.advanceCredit > 0 && (
                      <span> (अग्रिम रु {balanceBreakdown.advanceCredit.toLocaleString()})</span>
                    )}
                  </div>
                </div>

                {/* Balance Breakdown View */}
                <div className="rounded-xl border border-[#E4EAF2] dark:border-[#22314F] bg-[#F7F9FC] dark:bg-[#17243D] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setIsBalanceBreakdownExpanded((prev) => !prev)}
                    className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 bg-[#EEF2F7] dark:bg-[#17243D] hover:bg-[#E4EAF2] dark:hover:bg-[#1E2E4E] transition cursor-pointer text-left"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                        बाँकी रकम विवरण (Balance Breakdown)
                      </span>
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                          profileRemainingBalance > 0
                            ? 'bg-rose-100 dark:bg-rose-950/50 text-rose-800 dark:text-rose-300'
                            : 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300'
                        }`}
                      >
                        {profileRemainingBalance > 0
                          ? `${devNum(profilePendingDays)} दिन बाँकी`
                          : 'Paid'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-xs font-bold tabular-nums text-[#172B4D] dark:text-[#EFF4FB]">
                        रु {profileRemainingBalance.toLocaleString()}
                      </span>
                      {isBalanceBreakdownExpanded ? (
                        <ChevronUp className="w-4 h-4 text-[#667085] dark:text-[#94A3B8]" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-[#667085] dark:text-[#94A3B8]" />
                      )}
                    </div>
                  </button>

                  {isBalanceBreakdownExpanded && (
                    <div className="p-3 space-y-2 text-xs">
                      {balanceBreakdown.unpaidMonths.length === 0 && unpaidPriorBalance === 0 ? (
                        <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/50 text-emerald-800 dark:text-emerald-300 text-[11px] font-bold flex items-center justify-between gap-2">
                          <span>सबै बिलहरू चुक्ता भइसकेका छन्। (All bills paid)</span>
                          <span className="font-bold tabular-nums shrink-0">रु ०</span>
                        </div>
                      ) : (
                        <>
                          <div className="space-y-1.5">
                            {unpaidPriorBalance > 0 && (
                              <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="font-bold text-amber-950 dark:text-amber-200 text-[11px]">
                                      सुरुवाती / पुरानो बाँकी (Prior Balance)
                                    </span>
                                  </div>
                                  <div className="text-[10px] text-amber-800 dark:text-amber-300 font-medium mt-0.5 tabular-nums">
                                    सुरुको बाँकी: रु {balanceBreakdown.totalPriorBalance.toLocaleString()}
                                    {balanceBreakdown.priorPaymentApplied > 0 && (
                                      <span className="text-emerald-700 dark:text-emerald-400 font-bold">
                                        {' '}· भुक्तानी: - रु {balanceBreakdown.priorPaymentApplied.toLocaleString()}
                                      </span>
                                    )}
                                  </div>
                                </div>
                                <span className="text-xs font-bold tabular-nums text-rose-700 dark:text-rose-400 shrink-0">
                                  रु {unpaidPriorBalance.toLocaleString()}
                                </span>
                              </div>
                            )}

                            {balanceBreakdown.unpaidMonths.map((item) => (
                              <div
                                key={item.billId}
                                className="p-2.5 rounded-xl bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] flex items-center justify-between gap-2"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="font-bold text-[#172B4D] dark:text-[#EFF4FB] text-[11px]">
                                      चक्र #{trNum(item.cycleNumber)}: {trData(item.cycleName)}
                                    </span>
                                    <span
                                      className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${
                                        item.status === 'overdue'
                                          ? 'bg-rose-100 dark:bg-rose-950/50 text-rose-800 dark:text-rose-300'
                                          : item.status === 'partial'
                                          ? 'bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD]'
                                          : 'bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300'
                                      }`}
                                    >
                                      {item.status === 'overdue'
                                        ? 'Overdue'
                                        : item.status === 'partial'
                                        ? 'Partial'
                                        : 'Due'}
                                    </span>
                                  </div>
                                  <div className="text-[10px] text-[#667085] dark:text-[#94A3B8] font-medium mt-0.5 tabular-nums">
                                    बिल रकम: <span className="font-bold text-[#172B4D] dark:text-[#EFF4FB]">रु {item.billAmount.toLocaleString()}</span>
                                    {item.partialPaidApplied > 0 ? (
                                      <span className="text-emerald-700 dark:text-emerald-400 font-bold">
                                        {' '}· आंशिक भुक्तानी: - रु {item.partialPaidApplied.toLocaleString()}
                                      </span>
                                    ) : (
                                      <span> · भुक्तानी: रु ०</span>
                                    )}
                                  </div>
                                </div>
                                <div className="text-right shrink-0">
                                  <span className="text-[9px] text-[#667085] dark:text-[#94A3B8] font-semibold block">बाँकी</span>
                                  <span className="text-xs font-bold tabular-nums text-rose-700 dark:text-rose-400">
                                    रु {item.unpaidAmount.toLocaleString()}
                                  </span>
                                </div>
                              </div>
                            ))}
                          </div>

                          <div className="p-2.5 rounded-xl bg-[#12316B] dark:bg-[#162B52] text-white space-y-1 text-[11px]">
                            {unpaidPriorBalance > 0 && (
                              <div className="flex items-center justify-between text-[#DBEAFE]">
                                <span>पुरानो बाँकी (Prior Due)</span>
                                <span className="font-bold tabular-nums">+ रु {unpaidPriorBalance.toLocaleString()}</span>
                              </div>
                            )}
                            {balanceBreakdown.unpaidCyclesTotalAmount > 0 && (
                              <div className="flex items-center justify-between text-[#DBEAFE]">
                                <span>अनपेड अवधिको कुल बिल ({devNum(profilePendingDays)} दिन)</span>
                                <span className="font-bold tabular-nums">+ रु {balanceBreakdown.unpaidCyclesTotalAmount.toLocaleString()}</span>
                              </div>
                            )}
                            {balanceBreakdown.unpaidCyclesPaidApplied > 0 && (
                              <div className="flex items-center justify-between text-emerald-300">
                                <span>घटाइएको आंशिक भुक्तानी (Partial Payments Applied)</span>
                                <span className="font-bold tabular-nums">- रु {balanceBreakdown.unpaidCyclesPaidApplied.toLocaleString()}</span>
                              </div>
                            )}
                            <div className="flex items-center justify-between pt-1 border-t border-white/15 font-bold text-xs">
                              <span>अन्तिम बाँकी रकम (Remaining Balance)</span>
                              <span className="text-amber-300 tabular-nums">रु {profileRemainingBalance.toLocaleString()}</span>
                            </div>
                            <div className="text-[9px] text-[#CBD8F5] pt-0.5 tabular-nums">
                              जम्मा हिसाब: कुल बिल रु {profileTotalBilled.toLocaleString()} − कुल भुक्तानी रु {profileTotalPaid.toLocaleString()} = रु {profileRemainingBalance.toLocaleString()}
                            </div>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>

                {selectedCustomer.notes && (
                  <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 rounded-xl px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200 font-semibold">
                    नोट: {trData(selectedCustomer.notes)}
                  </div>
                )}

                {selectedCustomer.futureRate && (
                  <div className="bg-[#EFF4FF] dark:bg-[#162B52] border border-[#C7D7FE] dark:border-[#23417A] rounded-xl px-3 py-2 text-[11px] text-[#155EEF] dark:text-[#93C5FD] font-bold">
                    तालिकाबद्ध नयाँ दर: रु {trNum(selectedCustomer.futureRate.rate)}/L ({trNum(selectedCustomer.futureRate.effectiveDateBS)} देखि लागु)
                  </div>
                )}


                {/* Final Bills Banner if generated */}
                {custFinalBills.length > 0 && (
                  <div className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50 rounded-xl p-3 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="font-bold text-rose-900 dark:text-rose-200 block">
                        अन्तिम बिल (Final Bill) उपलब्ध छ
                      </span>
                      <span className="text-[10px] text-rose-700 dark:text-rose-300 font-semibold tabular-nums">
                        {custFinalBills[0].startDateBS} → {custFinalBills[0].endDateBS} · कुल {custFinalBills[0].totalMilkLtr}L
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveFinalBill(custFinalBills[0]);
                        setIsFinalBillViewerOpen(true);
                      }}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer shrink-0"
                    >
                      अन्तिम बिल हेर्नुहोस्
                    </button>
                  </div>
                )}


                {/* Complete Paid Payments Record for this customer */}
                <div className="space-y-2 pt-2 border-t border-[#E4EAF2] dark:border-[#22314F]">
                  <div className="flex items-center justify-between gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        playTapSound();
                        handleOpenCustomerSmartCalendar(selectedCustomer);
                      }}
                      className="w-7 h-7 inline-flex items-center justify-center rounded-md bg-[#EFF4FF] dark:bg-[#162B52] hover:bg-[#E0EAFF] dark:hover:bg-[#1E3A6E] border border-[#C7D7FE] dark:border-[#23417A] text-[#155EEF] dark:text-[#93C5FD] transition cursor-pointer shrink-0"
                      title="क्यालेन्डर खोल्नुहोस्"
                      aria-label="क्यालेन्डर खोल्नुहोस्"
                    >
                      <CalendarDays className="w-3.5 h-3.5 shrink-0" />
                    </button>

                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/50 tabular-nums truncate leading-tight">
                        भुक्तानी ({custPaymentsSorted.length}): रु {profileTotalPaid.toLocaleString()}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          playTapSound();
                          printGauleDoodhBill(buildSelectedCustomerFullBill());
                        }}
                        className="h-7 inline-flex items-center gap-1 px-2 rounded-md bg-[#155EEF] hover:bg-[#1249C4] text-white text-[10px] font-bold cursor-pointer shrink-0"
                        title="सबै भुक्तानी रेकर्डसहित A4 बिल प्रिन्ट गर्नुहोस्"
                      >
                        <Printer className="w-3 h-3" />
                        <span>प्रिन्ट</span>
                      </button>
                    </div>
                  </div>

                  {custPaymentsSorted.length === 0 ? (
                    <div className="p-3 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] text-xs text-[#667085] dark:text-[#94A3B8] text-center">
                      कुनै भुक्तानी रेकर्ड छैन।
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {custPaymentsSorted.map((pay, idx) => {
                        const dual = formatDualDate(pay.date, pay.bsDate);
                        return (
                          <div
                            key={pay.id}
                            className="p-2.5 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] flex items-start justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-[10px] font-bold text-[#667085] dark:text-[#94A3B8] tabular-nums">
                                  #{custPaymentsSorted.length - idx}
                                </span>
                                <span className="font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                                  रु {pay.amount.toLocaleString()}
                                </span>
                                <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD]">
                                  {formatPaymentMethodLabel(pay.paymentMethod)}
                                </span>
                                {pay.paymentType === 'advance' && (
                                  <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-950/50 text-blue-800 dark:text-blue-300">
                                    Advance
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] text-[#667085] dark:text-[#94A3B8] font-medium tabular-nums">
                                {dual.bsDisplayShort} BS ({dual.adDisplay}) · रसिद नं: {pay.receiptNumber}
                              </div>
                              {(pay.transactionRef || pay.note) && (
                                <div className="text-[10px] text-[#475467] dark:text-[#CBD5E1] truncate">
                                  {[pay.transactionRef ? `Ref: ${pay.transactionRef}` : '', pay.note || '']
                                    .filter(Boolean)
                                    .join(' · ')}
                                </div>
                              )}
                              <div className="text-[10px] text-[#667085] dark:text-[#94A3B8] tabular-nums">
                                भुक्तानी पछि बाँकी: रु {Math.max(0, pay.remainingBalanceAfter || 0).toLocaleString()}
                              </div>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  playTapSound();
                                  setActiveReceiptFullSummary(null);
                                  setActiveReceiptBill(null);
                                  setActiveReceiptPayment(pay);
                                  setActiveReceiptCustomer(selectedCustomer);
                                  setIsReceiptModalOpen(true);
                                }}
                                className="p-1.5 bg-white dark:bg-[#111B2E] text-[#172B4D] dark:text-[#EFF4FB] border border-[#E4EAF2] dark:border-[#22314F] rounded-lg transition cursor-pointer"
                                title="भुक्तानी रसिद हेर्नुहोस् / प्रिन्ट गर्नुहोस्"
                              >
                                <Printer className="w-3.5 h-3.5 text-[#155EEF] dark:text-[#93C5FD]" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleShareWhatsAppReceipt(selectedCustomer, pay)}
                                className="p-1.5 bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] hover:bg-[#E0EAFF] rounded-lg transition cursor-pointer"
                                title="रसिद सेयर"
                              >
                                <Share2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setDeleteConfirmTarget({
                                    id: pay.id,
                                    name: `रु ${pay.amount.toLocaleString()} को भुक्तानी`,
                                    type: 'payment',
                                  });
                                }}
                                className="p-1.5 text-[#667085] dark:text-[#94A3B8] hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-lg transition cursor-pointer"
                                title="भुक्तानी हटाउनुहोस्"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ========================================================= */}
      {/* 8. PAYMENT COLLECTION MODAL                               */}
      {/* ========================================================= */}
      {isPaymentModalOpen && paymentTargetCustomer && (() => {
        const payCycles = calculateCustomerBillingCycles(paymentTargetCustomer);
        const activePayCycle = payCycles[0];
        const totalPending = getUnpaidMonthsDetail(paymentTargetCustomer).totalRemaining;
        const parsedPayAmt = parseFloat(paymentAmountInput) || 0;
        const remainingPreview = Math.max(0, totalPending - parsedPayAmt);
        const advancePreview = parsedPayAmt > totalPending ? parsedPayAmt - totalPending : 0;

        return (
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setIsPaymentModalOpen(false);
            }}
            className="fixed inset-0 z-[65] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150"
          >
            <div className="bg-white dark:bg-[#111B2E] w-full max-w-sm rounded-t-2xl sm:rounded-2xl shadow-xl border border-[#E4EAF2] dark:border-[#22314F] max-h-[92vh] flex flex-col overflow-hidden">
              <div className="bg-[#12316B] dark:bg-[#0F1B33] px-4 py-3.5 text-white flex items-center justify-between shrink-0">
                <div>
                  <h3 className="text-sm font-bold tracking-tight">
                    रकम भुक्तानी संकलन (Payment Received)
                  </h3>
                  <p className="text-[11px] text-[#93C5FD] font-semibold">
                    {trData(paymentTargetCustomer.name)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsPaymentModalOpen(false)}
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 space-y-3.5 overflow-y-auto">
                {/* Billing Period & Pending Breakdown */}
                <div className="bg-[#F7F9FC] dark:bg-[#17243D] rounded-xl p-3 border border-[#E4EAF2] dark:border-[#22314F] text-xs space-y-1.5">
                  <div className="flex justify-between items-center">
                    <span className="text-[#667085] dark:text-[#94A3B8] font-semibold">बिल अवधि (Period):</span>
                    <span className="font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                      {activePayCycle ? activePayCycle.cycleName : 'नियमित हिसाब'}
                    </span>
                  </div>
                  {activePayCycle && (
                    <>
                      <div className="flex justify-between text-[11px]">
                        <span className="text-[#667085] dark:text-[#94A3B8]">यस अवधि ({activePayCycle.totalDays} दिन) + पुरानो बाँकी:</span>
                        <span className="font-semibold tabular-nums text-[#172B4D] dark:text-[#EFF4FB]">
                          रु {activePayCycle.currentBillAmount.toLocaleString()} + रु {activePayCycle.previousPendingAmount.toLocaleString()}
                        </span>
                      </div>
                      <div className="flex justify-between border-t border-[#E4EAF2] dark:border-[#22314F] pt-1.5">
                        <span className="font-bold text-rose-700 dark:text-rose-400">कुल बाँकी बिल (Total Due):</span>
                        <span className="font-bold tabular-nums text-rose-700 dark:text-rose-400">रु {totalPending.toLocaleString()}</span>
                      </div>
                    </>
                  )}
                </div>

                {/* Full / Partial / Advance */}
                <div className="grid grid-cols-3 gap-1.5 text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => {
                      setPaymentTypeOption('full');
                      if (totalPending > 0) setPaymentAmountInput(String(totalPending));
                    }}
                    className={`min-h-[38px] py-2 rounded-xl border text-center transition cursor-pointer ${
                      paymentTypeOption === 'full'
                        ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white border-[#155EEF] dark:border-[#2563EB]'
                        : 'bg-[#F7F9FC] dark:bg-[#17243D] text-[#667085] dark:text-[#94A3B8] border-[#E4EAF2] dark:border-[#22314F]'
                    }`}
                  >
                    पूरा (Full)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentTypeOption('partial')}
                    className={`min-h-[38px] py-2 rounded-xl border text-center transition cursor-pointer ${
                      paymentTypeOption === 'partial'
                        ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white border-[#155EEF] dark:border-[#2563EB]'
                        : 'bg-[#F7F9FC] dark:bg-[#17243D] text-[#667085] dark:text-[#94A3B8] border-[#E4EAF2] dark:border-[#22314F]'
                    }`}
                  >
                    आंशिक (Partial)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentTypeOption('advance')}
                    className={`min-h-[38px] py-2 rounded-xl border text-center transition cursor-pointer ${
                      paymentTypeOption === 'advance'
                        ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white border-[#155EEF] dark:border-[#2563EB]'
                        : 'bg-[#F7F9FC] dark:bg-[#17243D] text-[#667085] dark:text-[#94A3B8] border-[#E4EAF2] dark:border-[#22314F]'
                    }`}
                  >
                    अग्रिम (Advance)
                  </button>
                </div>

                {/* Payment Amount */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-[#667085] dark:text-[#94A3B8] block">
                    प्राप्त रकम (Amount Received - रु) *
                  </label>
                  <input
                    type="number"
                    inputMode="decimal"
                    value={paymentAmountInput}
                    onChange={(e) => setPaymentAmountInput(e.target.value)}
                    placeholder="उदा. 2500"
                    className="w-full text-lg font-bold tabular-nums p-2.5 rounded-xl bg-white dark:bg-[#0D1526] border border-[#E4EAF2] dark:border-[#22314F] text-[#172B4D] dark:text-[#EFF4FB] focus:border-[#155EEF] dark:focus:border-[#3B82F6] focus:outline-none"
                  />
                  <div className="flex justify-between text-[11px] font-semibold px-0.5">
                    <span className="text-[#667085] dark:text-[#94A3B8]">भुक्तानी पछि बाँकी (Remaining):</span>
                    {advancePreview > 0 ? (
                      <span className="text-emerald-700 dark:text-emerald-400 font-bold tabular-nums">
                        Advance Credit: रु {advancePreview.toLocaleString()}
                      </span>
                    ) : (
                      <span className={remainingPreview === 0 ? 'text-emerald-700 dark:text-emerald-400 font-bold tabular-nums' : 'text-rose-700 dark:text-rose-400 font-bold tabular-nums'}>
                        रु {remainingPreview.toLocaleString()}
                      </span>
                    )}
                  </div>
                </div>

                {/* Payment Method */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-[#667085] dark:text-[#94A3B8] block">भुक्तानी माध्यम (Method)</label>
                  <div className="grid grid-cols-5 gap-1.5 text-[11px] font-bold">
                    {(['cash', 'esewa', 'khalti', 'bank', 'qr'] as MilkPaymentMethod[]).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setPaymentMethodOption(m)}
                        className={`min-h-[36px] py-1.5 rounded-xl border text-center uppercase transition cursor-pointer ${
                          paymentMethodOption === m
                            ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white border-[#155EEF] dark:border-[#2563EB]'
                            : 'bg-[#F7F9FC] dark:bg-[#17243D] text-[#667085] dark:text-[#94A3B8] border-[#E4EAF2] dark:border-[#22314F]'
                        }`}
                      >
                        {m === 'cash' ? 'नगद' : m}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Payment Date */}
                <div>
                  <label className="text-xs font-semibold text-[#667085] dark:text-[#94A3B8] block mb-1">भुक्तानी मिति (BS Date)</label>
                  <NepaliBSDatePicker
                    value={paymentDateISO}
                    onChange={(iso) => setPaymentDateISO(iso)}
                    buttonClassName="w-full text-xs"
                  />
                </div>

                {/* Transaction Reference & Remarks */}
                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div>
                    <label className="text-[11px] font-semibold text-[#667085] dark:text-[#94A3B8] block mb-1">
                      Ref / Tx ID (Optional)
                    </label>
                    <input
                      type="text"
                      value={paymentTxRefInput}
                      onChange={(e) => setPaymentTxRefInput(e.target.value)}
                      placeholder="Transaction ID (ऐच्छिक)"
                      className="w-full p-2.5 rounded-xl bg-white dark:bg-[#0D1526] border border-[#E4EAF2] dark:border-[#22314F] font-semibold text-[#172B4D] dark:text-[#EFF4FB] outline-none focus:border-[#155EEF] dark:focus:border-[#3B82F6]"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#667085] dark:text-[#94A3B8] block mb-1">
                      कैफियत (Remarks)
                    </label>
                    <input
                      type="text"
                      value={paymentNoteInput}
                      onChange={(e) => setPaymentNoteInput(e.target.value)}
                      placeholder="उदा. eSewa बाट प्राप्त"
                      className="w-full p-2.5 rounded-xl bg-white dark:bg-[#0D1526] border border-[#E4EAF2] dark:border-[#22314F] font-semibold text-[#172B4D] dark:text-[#EFF4FB] outline-none focus:border-[#155EEF] dark:focus:border-[#3B82F6]"
                    />
                  </div>
                </div>

                <div className="pt-1 flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setIsPaymentModalOpen(false)}
                    className="w-1/3 min-h-[44px] py-2.5 rounded-xl bg-[#EEF2F7] dark:bg-[#17243D] text-[#172B4D] dark:text-[#EFF4FB] font-bold text-xs cursor-pointer"
                  >
                    रद्द
                  </button>
                  <button
                    type="button"
                    disabled={isPaymentSubmitting}
                    onClick={handleConfirmPayment}
                    className="w-2/3 min-h-[44px] py-2.5 rounded-xl bg-[#155EEF] hover:bg-[#1249C4] dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8] text-white font-bold text-xs transition cursor-pointer disabled:opacity-60"
                  >
                    {isPaymentSubmitting ? 'सुरक्षित हुँदै...' : 'भुक्तानी लिनुहोस्'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ========================================================= */}
      {/* 9. PAYMENT RECEIPT & GAULE DOODH MONTHLY BILL MODAL       */}
      {/* ========================================================= */}
      {isReceiptModalOpen && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setIsReceiptModalOpen(false);
              setActiveReceiptPayment(null);
              setActiveReceiptBill(null);
              setActiveReceiptFullSummary(null);
            }
          }}
          className="fixed inset-0 z-[75] bg-black/60 flex items-center justify-center p-3 animate-in fade-in duration-150"
        >
          {!activeReceiptPayment && (activeReceiptFullSummary || (activeReceiptBill && activeReceiptCustomer)) ? (
            <div className="bg-[#F7F9FC] dark:bg-[#0B1220] w-full max-w-2xl rounded-2xl shadow-xl border border-[#E4EAF2] dark:border-[#22314F] max-h-[94vh] flex flex-col overflow-hidden">
              <div className="px-4 py-3.5 bg-[#12316B] dark:bg-[#0F1B33] text-white flex items-center justify-between shrink-0">
                <div>
                  <h3 className="text-sm font-bold tracking-tight">GAULE DOODH — A4 दुध हिसाब बिल</h3>
                  <p className="text-[11px] text-[#93C5FD] font-semibold">
                    {activeReceiptFullSummary
                      ? `${activeReceiptFullSummary.customer.name} · सम्पूर्ण A4 बिल र भुक्तानी रेकर्ड`
                      : `${activeReceiptCustomer!.name} · चक्र #${activeReceiptBill!.cycleNumber} (${activeReceiptBill!.totalDays} दिन: ${activeReceiptBill!.cycleName})`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsReceiptModalOpen(false);
                    setActiveReceiptPayment(null);
                    setActiveReceiptBill(null);
                    setActiveReceiptFullSummary(null);
                  }}
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-3 sm:p-4 overflow-y-auto">
                <GauleDoodhTraditionalBill
                  summary={
                    activeReceiptFullSummary ||
                    buildGauleDoodhBillSummary(
                      activeReceiptCustomer!,
                      activeReceiptBill!.fromIso,
                      activeReceiptBill!.toIso,
                      {
                        billNumber: `GD-C${activeReceiptBill!.cycleNumber}-${activeReceiptBill!.fromBsDate.replace(/-/g, '').slice(2)}`,
                        billTitle: `दुध बिल — चक्र #${activeReceiptBill!.cycleNumber} (${activeReceiptBill!.totalDays} दिन: ${activeReceiptBill!.cycleName})`,
                      }
                    )
                  }
                  onToast={showToast}
                />
              </div>
            </div>
          ) : (() => {
            const issuer = getActiveUserSlipIdentity();
            return (
            <div className="bg-white dark:bg-[#111B2E] w-full max-w-sm rounded-2xl shadow-xl p-5 space-y-4 border border-[#E4EAF2] dark:border-[#22314F] max-h-[92vh] overflow-y-auto">
              <div ref={paymentReceiptPrintRef} className="space-y-4">
              <div className="text-center space-y-1 border-b border-dashed border-[#E4EAF2] dark:border-[#22314F] pb-3.5">
                {issuer.photoURL ? (
                  <img
                    src={issuer.photoURL}
                    alt={issuer.name || 'User'}
                    className="w-12 h-12 mx-auto rounded-full object-cover border-2 border-[#155EEF] mb-1.5"
                  />
                ) : (
                  <div className="w-10 h-10 mx-auto rounded-xl bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] flex items-center justify-center mb-1.5">
                    <Receipt className="w-5 h-5" />
                  </div>
                )}
                <h3 className="text-sm font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                  गौले दूध · GAULE DOODH
                </h3>
                {(issuer.name || issuer.phoneNumber || issuer.address) && (
                  <div className="text-[11px] text-[#172B4D] dark:text-[#EFF4FB] space-y-0.5 pt-0.5">
                    {issuer.name && (
                      <p className="font-bold">
                        {issuer.name}
                        {issuer.is100Verified && (
                          <span className="ml-1 inline-block text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300">
                            (100% Verify ✓)
                          </span>
                        )}
                      </p>
                    )}
                    {issuer.phoneNumber && (
                      <p className="text-[10px] text-[#667085] dark:text-[#94A3B8] tabular-nums">
                        📱 {issuer.phoneNumber}
                      </p>
                    )}
                    {issuer.address && (
                      <p className="text-[10px] text-[#667085] dark:text-[#94A3B8]">
                        📍 {issuer.address}
                      </p>
                    )}
                  </div>
                )}
                <p className="text-[11px] text-[#667085] dark:text-[#94A3B8] font-medium">
                  दुध हिसाब भुक्तानी रसिद (Payment Voucher)
                </p>
                {activeReceiptPayment && (
                  <div className="text-[10px] text-[#667085] dark:text-[#94A3B8] font-semibold tabular-nums">
                    रसिद नं: {activeReceiptPayment.receiptNumber}
                  </div>
                )}
              </div>

              <div className="space-y-1.5 text-xs">
                <div className="flex justify-between py-1.5 border-b border-[#E4EAF2] dark:border-[#22314F]">
                  <span className="text-[#667085] dark:text-[#94A3B8] font-semibold">ग्राहक (Customer):</span>
                  <span className="font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                    {activeReceiptCustomer?.name ? trData(activeReceiptCustomer.name) : 'ग्राहक'}
                  </span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-[#E4EAF2] dark:border-[#22314F]">
                  <span className="text-[#667085] dark:text-[#94A3B8] font-semibold">सम्पर्क (Mobile):</span>
                  <span className="font-bold tabular-nums text-[#172B4D] dark:text-[#EFF4FB]">
                    {activeReceiptCustomer?.mobile ? trNum(activeReceiptCustomer.mobile) : 'N/A'}
                  </span>
                </div>

                {activeReceiptPayment && (() => {
                  const dual = formatDualDate(activeReceiptPayment.date, activeReceiptPayment.bsDate);
                  return (
                    <>
                      <div className="flex justify-between py-1.5 border-b border-[#E4EAF2] dark:border-[#22314F]">
                        <span className="text-[#667085] dark:text-[#94A3B8] font-semibold">मिति (BS / AD):</span>
                        <span className="font-bold tabular-nums text-[#172B4D] dark:text-[#EFF4FB] text-right">
                          {dual.bsDisplayShort} BS ({dual.adDisplay})
                        </span>
                      </div>
                      <div className="flex justify-between py-1.5 border-b border-[#E4EAF2] dark:border-[#22314F]">
                        <span className="text-[#667085] dark:text-[#94A3B8] font-semibold">माध्यम (Method):</span>
                        <span className="font-bold text-[#155EEF] dark:text-[#93C5FD] uppercase">
                          {activeReceiptPayment.paymentMethod}
                        </span>
                      </div>
                      {activeReceiptPayment.billingPeriod && (
                        <div className="flex justify-between py-1.5 border-b border-[#E4EAF2] dark:border-[#22314F]">
                          <span className="text-[#667085] dark:text-[#94A3B8] font-semibold">बिल अवधि:</span>
                          <span className="font-semibold text-[#172B4D] dark:text-[#EFF4FB]">{activeReceiptPayment.billingPeriod}</span>
                        </div>
                      )}
                      {activeReceiptPayment.transactionRef && (
                        <div className="flex justify-between py-1.5 border-b border-[#E4EAF2] dark:border-[#22314F]">
                          <span className="text-[#667085] dark:text-[#94A3B8] font-semibold">Ref ID:</span>
                          <span className="font-semibold tabular-nums text-[#172B4D] dark:text-[#EFF4FB]">{activeReceiptPayment.transactionRef}</span>
                        </div>
                      )}
                      <div className="flex justify-between py-2 bg-[#EFF4FF] dark:bg-[#162B52] px-3 rounded-xl text-[#155EEF] dark:text-[#93C5FD] font-bold">
                        <span>भुक्तानी प्राप्त रकम:</span>
                        <span className="tabular-nums">रु {activeReceiptPayment.amount.toLocaleString()}</span>
                      </div>
                      <div className="flex justify-between py-1 text-[#667085] dark:text-[#94A3B8] font-semibold">
                        <span>बाँकी बक्यौता:</span>
                        <span className="text-rose-600 dark:text-rose-400 font-bold tabular-nums">
                          रु {activeReceiptPayment.remainingBalanceAfter.toLocaleString()}
                        </span>
                      </div>
                    </>
                  );
                })()}
              </div>
              </div>

              <div className="grid grid-cols-3 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => printElementHtml(paymentReceiptPrintRef.current, 'Gaule Doodh Receipt')}
                  className="min-h-[42px] py-2 rounded-xl bg-[#EEF2F7] dark:bg-[#17243D] hover:bg-[#E4EAF2] dark:hover:bg-[#1E2E4E] text-[#172B4D] dark:text-[#EFF4FB] text-xs font-bold flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>प्रिन्ट</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!activeReceiptCustomer) return;
                    playTapSound();
                    const full = buildFullCustomerBillSummary(activeReceiptCustomer);
                    setActiveReceiptPayment(null);
                    setActiveReceiptBill(null);
                    setActiveReceiptFullSummary(full);
                  }}
                  className="min-h-[42px] py-2 rounded-xl bg-[#EFF4FF] dark:bg-[#162B52] hover:bg-[#E0EAFF] text-[#155EEF] dark:text-[#93C5FD] border border-[#C7D7FE] dark:border-[#23417A] text-xs font-bold flex items-center justify-center gap-1 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>A4 बिल</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!activeReceiptCustomer || !activeReceiptPayment) return;
                    handleShareWhatsAppReceipt(activeReceiptCustomer, activeReceiptPayment);
                  }}
                  className="min-h-[42px] py-2 rounded-xl bg-[#155EEF] hover:bg-[#1249C4] dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8] text-white text-xs font-bold flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>सेयर</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setIsReceiptModalOpen(false);
                  setActiveReceiptPayment(null);
                  setActiveReceiptBill(null);
                  setActiveReceiptFullSummary(null);
                }}
                className="w-full min-h-[38px] py-2 rounded-xl text-[#667085] dark:text-[#94A3B8] hover:text-[#172B4D] dark:hover:text-[#EFF4FB] text-xs font-bold cursor-pointer"
              >
                बन्द गर्नुहोस्
              </button>
            </div>
            );
          })()}
        </div>
      )}

      {/* ========================================================= */}
      {/* 10. SMART BS CALENDAR MODAL (6-COLOR AUTOMATIC WARNINGS)  */}
      {/* ========================================================= */}
      <MilkSmartCalendarModal
        isOpen={isDueCalendarOpen}
        onClose={() => setIsDueCalendarOpen(false)}
        customers={customers}
        targetCustomer={
          customerCalendarTarget
            ? customers.find((c) => c.id === customerCalendarTarget.id) || customerCalendarTarget
            : null
        }
        onSelectCustomer={(c) => setCustomerCalendarTarget(c)}
        dailyRecords={dailyRecords}
        payments={payments}
        noMilkDays={noMilkDays}
        todayBS={todayBS}
        onQuickDailyEntry={(cust, dateISO) => handleOpenDailyEntry(cust, undefined, dateISO)}
        onQuickNoMilkDay={(cust, dateISO) => handleOpenNoMilkDayModal(cust, undefined, dateISO)}
        onQuickPayment={(cust) => handleOpenPaymentModal(cust)}
        onBatchNoMilkDays={(cust, dates, reason) => {
          const count = saveNoMilkDaysBatch(cust, dates, reason);
          if (count > 0) {
            playSuccessSound();
            reloadData();
            showToast(
              `${trData(cust.name)}: ${trNum(count)} दिन 'दूध गएन (No Milk)' सेव गरियो!`
            );
          }
        }}
        onBatchDailyEntries={(cust, dates) => {
          const count = saveDailyMilkDatesBatch(cust, dates);
          if (count > 0) {
            playSuccessSound();
            reloadData();
            showToast(
              `${trData(cust.name)}: ${trNum(count)} दिनको नियमित दूध सेव गरियो!`
            );
          }
        }}
        language={language}
      />

      {/* ========================================================= */}
      {/* 11. BACKUP, EXCEL EXPORT & REPORTS TOOLS MODAL            */}
      {/* ========================================================= */}
      {isBackupModalOpen && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsBackupModalOpen(false);
          }}
          className="fixed inset-0 z-[55] bg-black/60 flex items-center justify-center p-4 animate-in fade-in duration-150"
        >
          <div className="bg-white dark:bg-[#111B2E] w-full max-w-sm rounded-2xl shadow-xl border border-[#E4EAF2] dark:border-[#22314F] overflow-hidden">
            <div className="bg-[#12316B] dark:bg-[#0F1B33] px-4 py-3.5 text-white flex items-center justify-between">
              <h3 className="text-sm font-bold tracking-tight">
                एक्सेल रिपोर्ट तथा ब्याकअप (Tools)
              </h3>
              <button
                type="button"
                onClick={() => setIsBackupModalOpen(false)}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-2.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  setIsBackupModalOpen(false);
                  setReportsInitialCustomer(customers[0] || null);
                  setIsReportsModalOpen(true);
                }}
                className="w-full min-h-[44px] bg-[#155EEF] hover:bg-[#1249C4] dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8] text-white py-2.5 px-3 rounded-xl font-bold flex items-center justify-center gap-2 transition cursor-pointer"
              >
                <FileText className="w-4 h-4" />
                <span>रिपोर्ट र स्टेटमेन्ट खोल्नुहोस्</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  exportMilkDataToCSV();
                  showToast('Excel CSV डाउनलोड भयो!');
                }}
                className="w-full min-h-[44px] bg-[#EFF4FF] dark:bg-[#162B52] hover:bg-[#E0EAFF] dark:hover:bg-[#1E3A6E] text-[#155EEF] dark:text-[#93C5FD] border border-[#C7D7FE] dark:border-[#23417A] py-2.5 px-3 rounded-xl font-bold flex items-center justify-center gap-2 transition cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>एक्सेल (Excel CSV) डाउनलोड</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const json = exportMilkBackupJSON();
                  void downloadTextFile(json, `Milk_Backup_${Date.now()}.json`, 'application/json');
                  showToast('ब्याकअप डाउनलोड भयो!');
                }}
                className="w-full min-h-[44px] bg-[#EEF2F7] dark:bg-[#17243D] hover:bg-[#E4EAF2] dark:hover:bg-[#1E2E4E] text-[#172B4D] dark:text-[#EFF4FB] border border-[#E4EAF2] dark:border-[#22314F] py-2.5 px-3 rounded-xl font-bold flex items-center justify-center gap-2 transition cursor-pointer"
              >
                <Download className="w-4 h-4 text-[#155EEF] dark:text-[#93C5FD]" />
                <span>JSON ब्याकअप डाउनलोड</span>
              </button>

              <label className="w-full min-h-[44px] bg-[#EEF2F7] dark:bg-[#17243D] hover:bg-[#E4EAF2] dark:hover:bg-[#1E2E4E] text-[#172B4D] dark:text-[#EFF4FB] py-2.5 px-3 rounded-xl font-bold flex items-center justify-center gap-2 border border-[#E4EAF2] dark:border-[#22314F] transition cursor-pointer">
                <Upload className="w-4 h-4 text-[#155EEF] dark:text-[#93C5FD]" />
                <span>ब्याकअप फाइल रिस्टोर</span>
                <input
                  ref={backupInputRef}
                  type="file"
                  accept=".json"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = (ev) => {
                      const res = importMilkBackupJSON(ev.target?.result as string);
                      if (res.success) {
                        reloadData();
                        setIsBackupModalOpen(false);
                      }
                      showToast(res.message);
                    };
                    reader.readAsText(file);
                  }}
                  className="hidden"
                />
              </label>

              {onNavigateToCalendarTool && (
                <button
                  type="button"
                  onClick={() => {
                    setIsBackupModalOpen(false);
                    onNavigateToCalendarTool();
                  }}
                  className="w-full min-h-[42px] bg-white dark:bg-[#0D1526] hover:bg-[#F7F9FC] dark:hover:bg-[#17243D] text-[#667085] dark:text-[#94A3B8] py-2 px-3 rounded-xl font-bold border border-[#E4EAF2] dark:border-[#22314F] flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <CalendarDays className="w-4 h-4 text-[#155EEF] dark:text-[#93C5FD]" />
                  <span>{language === 'en' ? 'Open Quick Milk Calculator Tool' : 'छिटो दूध हिसाब क्याल्कुलेटर खोल्नुहोस्'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* 12. RATE MANAGEMENT & HISTORY MODAL                       */}
      {/* ========================================================= */}
      {isFutureRateOpen && futureRateTargetCustomer && (() => {
        const custRates = rateHistory.filter((h) => h.customerId === futureRateTargetCustomer.id);
        return (
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setIsFutureRateOpen(false);
            }}
            className="fixed inset-0 z-[65] bg-black/60 flex items-center justify-center p-4 animate-in fade-in duration-150"
          >
            <div className="bg-white dark:bg-[#111B2E] w-full max-w-sm rounded-2xl shadow-xl border border-[#E4EAF2] dark:border-[#22314F] overflow-hidden max-h-[90vh] flex flex-col">
              <div className="bg-[#12316B] dark:bg-[#0F1B33] px-4 py-3.5 text-white flex items-center justify-between shrink-0">
                <div>
                  <h3 className="text-sm font-bold tracking-tight">
                    दुध दर व्यवस्थापन (Milk Rate Management)
                  </h3>
                  <p className="text-[11px] text-[#93C5FD] font-semibold">
                    {trData(futureRateTargetCustomer.name)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsFutureRateOpen(false)}
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 space-y-3.5 overflow-y-auto">
                <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 rounded-xl p-2.5 text-[11px] font-semibold text-amber-900 dark:text-amber-200 leading-snug">
                  नयाँ दर छानिएको मितिदेखि मात्र लागू हुनेछ — पुराना बिल र रेकर्ड परिवर्तन हुँदैनन्!
                </div>

                <div className="space-y-3 text-xs">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="font-semibold text-[#667085] dark:text-[#94A3B8] block mb-1">
                        बिहान / मुख्य दर (रु/L) *
                      </label>
                      <input
                        type="number"
                        inputMode="decimal"
                        value={scheduledRateVal}
                        onChange={(e) => setScheduledRateVal(e.target.value)}
                        className="w-full p-2.5 rounded-xl bg-white dark:bg-[#0D1526] border border-[#E4EAF2] dark:border-[#22314F] font-bold tabular-nums text-[#155EEF] dark:text-[#93C5FD] outline-none focus:border-[#155EEF] dark:focus:border-[#3B82F6]"
                      />
                    </div>
                    <div>
                      <label className="font-semibold text-[#667085] dark:text-[#94A3B8] block mb-1">
                        बेलुका दर (Optional)
                      </label>
                      <input
                        type="number"
                        inputMode="decimal"
                        value={scheduledEveningRateVal}
                        onChange={(e) => setScheduledEveningRateVal(e.target.value)}
                        placeholder={scheduledRateVal}
                        className="w-full p-2.5 rounded-xl bg-white dark:bg-[#0D1526] border border-[#E4EAF2] dark:border-[#22314F] font-bold tabular-nums text-[#172B4D] dark:text-[#EFF4FB] outline-none focus:border-[#155EEF] dark:focus:border-[#3B82F6]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="font-semibold text-[#667085] dark:text-[#94A3B8] block mb-1">
                      लागु हुने मिति (Effective Date - BS)
                    </label>
                    <NepaliBSDatePicker
                      value={scheduledRateDateISO}
                      onChange={(iso) => setScheduledRateDateISO(iso)}
                      buttonClassName="w-full text-xs font-bold"
                    />
                  </div>

                  <div>
                    <label className="font-semibold text-[#667085] dark:text-[#94A3B8] block mb-1">
                      टिप्पणी (Note - Optional)
                    </label>
                    <input
                      type="text"
                      value={scheduledRateNote}
                      onChange={(e) => setScheduledRateNote(e.target.value)}
                      placeholder="उदा. सिजनल मूल्य समायोजन"
                      className="w-full p-2.5 rounded-xl bg-white dark:bg-[#0D1526] border border-[#E4EAF2] dark:border-[#22314F] font-semibold text-[#172B4D] dark:text-[#EFF4FB] outline-none focus:border-[#155EEF] dark:focus:border-[#3B82F6]"
                    />
                  </div>
                </div>

                {custRates.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <div className="text-[10px] font-bold text-[#667085] dark:text-[#94A3B8] uppercase tracking-wider">
                      दर परिवर्तन इतिहास (Rate History)
                    </div>
                    <div className="max-h-28 overflow-y-auto space-y-1.5">
                      {custRates.map((rh) => (
                        <div
                          key={rh.id}
                          className="p-2.5 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] flex items-center justify-between text-[11px]"
                        >
                          <div>
                            <span className="font-bold text-[#172B4D] dark:text-[#EFF4FB]">{rh.effectiveDateBS} देखि</span>
                            {rh.note && <span className="text-[#667085] dark:text-[#94A3B8] ml-1">({rh.note})</span>}
                          </div>
                          <span className="font-bold tabular-nums text-[#155EEF] dark:text-[#93C5FD]">
                            रु {rh.morningRate ?? rh.rate}
                            {rh.eveningRate && rh.eveningRate !== (rh.morningRate ?? rh.rate)
                              ? ` / रु ${rh.eveningRate}`
                              : ''}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setIsFutureRateOpen(false)}
                    className="w-1/2 min-h-[42px] py-2.5 rounded-xl bg-[#EEF2F7] dark:bg-[#17243D] hover:bg-[#E4EAF2] dark:hover:bg-[#1E2E4E] text-[#172B4D] dark:text-[#EFF4FB] text-xs font-bold cursor-pointer"
                  >
                    रद्द
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveFutureRate}
                    className="w-1/2 min-h-[42px] py-2.5 rounded-xl bg-[#155EEF] hover:bg-[#1249C4] dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8] text-white text-xs font-bold cursor-pointer"
                  >
                    दर सुरक्षित गर्नुहोस्
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ========================================================= */}
      {/* 12B. NO MILK, END BILL, FINAL BILL, STOP/RESUME, HISTORY & REPORTS */}
      {/* ========================================================= */}
      <NoMilkDayModal
        isOpen={isNoMilkModalOpen}
        customer={noMilkTargetCustomer}
        dateISO={noMilkDateISO}
        onChangeDateISO={(iso) => setNoMilkDateISO(iso)}
        reason={noMilkReasonInput}
        onChangeReason={(r) => setNoMilkReasonInput(r)}
        conflict={noMilkConflictConfirm}
        onCancelConflict={() => setNoMilkConflictConfirm(null)}
        onConfirmSave={(override) => handleSaveNoMilkDayEntry(Boolean(override))}
        existingNoMilkDays={noMilkDays}
        onBatchSave={(dates, r) => {
          if (!noMilkTargetCustomer) return;
          const count = saveNoMilkDaysBatch(noMilkTargetCustomer, dates, r);
          setNoMilkConflictConfirm(null);
          setIsNoMilkModalOpen(false);
          reloadData();
          if (count > 0) {
            playSuccessSound();
            showToast(
              `${trData(noMilkTargetCustomer.name)}: ${trNum(count)} दिन 'दूध गएन (No Milk)' सेव गरियो!`
            );
          }
        }}
        onClose={() => {
          setNoMilkConflictConfirm(null);
          setIsNoMilkModalOpen(false);
        }}
        language={language}
      />

      <EndBillModal
        isOpen={isEndBillModalOpen}
        customer={endBillTargetCustomer}
        startDateISO={endBillStartDateISO}
        onChangeStartDateISO={(iso) => setEndBillStartDateISO(iso)}
        stopDateISO={endBillStopDateISO}
        onChangeStopDateISO={(iso) => setEndBillStopDateISO(iso)}
        reason={endBillReasonInput}
        onChangeReason={(r) => setEndBillReasonInput(r)}
        onConfirmGenerate={handleGenerateFinalBill}
        onClose={() => setIsEndBillModalOpen(false)}
        language={language}
      />

      <FinalBillViewerModal
        isOpen={isFinalBillViewerOpen}
        bill={activeFinalBill}
        customer={
          activeFinalBill
            ? customers.find((c) => c.id === activeFinalBill.customerId) || null
            : null
        }
        allCustomerPayments={
          activeFinalBill
            ? payments.filter((p) => p.customerId === activeFinalBill.customerId)
            : []
        }
        onCollectPayment={(cust) => handleOpenPaymentModal(cust)}
        onToast={showToast}
        onClose={() => setIsFinalBillViewerOpen(false)}
        language={language}
      />

      <StopResumeModal
        isOpen={isStopResumeModalOpen}
        customer={stopResumeCustomer}
        reason={stopReasonInput}
        onChangeReason={(r) => setStopReasonInput(r)}
        onConfirm={handleConfirmStopResume}
        onClose={() => setIsStopResumeModalOpen(false)}
        language={language}
      />

      <CustomerHistoryModal
        isOpen={isHistoryModalOpen}
        onClose={() => setIsHistoryModalOpen(false)}
        customer={
          historyTargetCustomer
            ? customers.find((c) => c.id === historyTargetCustomer.id) || historyTargetCustomer
            : null
        }
        activeTab={historyActiveTab}
        onChangeTab={(t) => setHistoryActiveTab(t)}
        dailyRecords={dailyRecords}
        payments={payments}
        noMilkDays={noMilkDays}
        auditLogs={auditLogs}
        finalBills={finalBills}
        onEditDailyRecord={(cust, rec) => handleOpenDailyEntry(cust, undefined, rec.date, rec)}
        onDeleteDailyRecord={(rec) =>
          setDeleteConfirmTarget({
            id: rec.id,
            name: `${rec.bsDate} को ${rec.totalMilk}L दुध रेकर्ड`,
            type: 'daily',
          })
        }
        onUpdatePayment={(id, amount, method, note) => {
          updateMilkPayment(id, amount, method, note);
          reloadData();
          showToast('भुक्तानी संशोधन सुरक्षित भयो!');
        }}
        onDeletePayment={(pay) =>
          setDeleteConfirmTarget({
            id: pay.id,
            name: `रु ${pay.amount.toLocaleString()} को भुक्तानी`,
            type: 'payment',
          })
        }
        onDeleteNoMilkDay={(nm) => {
          deleteNoMilkDay(nm.id);
          reloadData();
          showToast(`${trNum(nm.bsDate)} को No Milk रेकर्ड हटाइयो`);
        }}
        onViewReceipt={(cust, pay, bill) => {
          setActiveReceiptCustomer(cust);
          setActiveReceiptPayment(pay);
          setActiveReceiptBill(bill);
          setIsReceiptModalOpen(true);
        }}
        onShareWhatsAppBill={handleShareWhatsAppBill}
        onShareWhatsAppReceipt={handleShareWhatsAppReceipt}
        onViewFinalBill={(fb) => {
          setActiveFinalBill(fb);
          setIsFinalBillViewerOpen(true);
        }}
        language={language}
      />

      <MilkReportsModal
        isOpen={isReportsModalOpen}
        onClose={() => setIsReportsModalOpen(false)}
        customers={customers}
        initialCustomer={reportsInitialCustomer}
        dailyRecords={dailyRecords}
        payments={payments}
        finalBills={finalBills}
        showToast={showToast}
        language={language}
      />

      {/* ========================================================= */}
      {/* 13. IN-APP DELETE CONFIRMATION MODAL (100% IFRAME SAFE)   */}
      {/* ========================================================= */}
      {deleteConfirmTarget && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setDeleteConfirmTarget(null);
          }}
          className="fixed inset-0 z-[85] bg-black/60 flex items-center justify-center p-4 animate-in fade-in duration-150"
        >
          <div className="bg-white dark:bg-[#111B2E] w-full max-w-sm rounded-2xl shadow-xl p-5 space-y-4 border border-rose-200 dark:border-rose-900/50">
            <div className="w-11 h-11 mx-auto rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/50 text-rose-600 dark:text-rose-400 flex items-center justify-center">
              <Trash2 className="w-5 h-5" />
            </div>

            <div className="text-center space-y-1.5">
              <h3 className="text-base font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                {deleteConfirmTarget.type === 'customer'
                  ? 'ग्राहक हटाउने निश्चित हुनुहुन्छ?'
                  : deleteConfirmTarget.type === 'payment'
                  ? 'भुक्तानी रेकर्ड हटाउने?'
                  : 'दैनिक दुध रेकर्ड हटाउने?'}
              </h3>
              <p className="text-xs text-[#667085] dark:text-[#94A3B8] leading-relaxed">
                {deleteConfirmTarget.type === 'customer' ? (
                  <>
                    <strong className="text-[#172B4D] dark:text-[#EFF4FB] font-bold">{trData(deleteConfirmTarget.name)}</strong> को सम्पूर्ण दुध रेकर्ड, मासिक बिल र भुक्तानी खाता सधैंका लागि हटाइनेछ।
                  </>
                ) : (
                  <>
                    <strong className="text-[#172B4D] dark:text-[#EFF4FB] font-bold">{trData(deleteConfirmTarget.name)}</strong> सधैंका लागि हटाइनेछ। के तपाईं अगाडि बढ्न चाहनुहुन्छ?
                  </>
                )}
              </p>
            </div>

            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setDeleteConfirmTarget(null)}
                className="w-1/2 min-h-[42px] py-2.5 rounded-xl bg-[#EEF2F7] dark:bg-[#17243D] hover:bg-[#E4EAF2] dark:hover:bg-[#1E2E4E] text-[#172B4D] dark:text-[#EFF4FB] font-bold text-xs transition cursor-pointer"
              >
                रद्द (Cancel)
              </button>
              <button
                type="button"
                onClick={() => {
                  if (ownerSecurity.isPinEnabled()) {
                    setIsSecurityPinModalOpen(true);
                    setSecurityPinError('');
                    setInputSecurityPin('');
                    setIsSetPinMode(false);
                    return;
                  }

                  playSuccessSound();
                  if (deleteConfirmTarget.type === 'customer') {
                    deleteMilkCustomer(deleteConfirmTarget.id);
                    if (selectedCustomerId === deleteConfirmTarget.id) setSelectedCustomerId(null);
                    if (editingCustomerId === deleteConfirmTarget.id) setIsCustomerModalOpen(false);
                    showToast(`${trData(deleteConfirmTarget.name)} हटाइयो (Customer Deleted)`);
                  } else if (deleteConfirmTarget.type === 'payment') {
                    deleteMilkPayment(deleteConfirmTarget.id);
                    showToast('भुक्तानी रेकर्ड हटाइयो');
                  } else if (deleteConfirmTarget.type === 'daily') {
                    deleteDailyMilkRecord(deleteConfirmTarget.id);
                    showToast('दैनिक रेकर्ड हटाइयो');
                  }
                  reloadData();
                  setDeleteConfirmTarget(null);
                }}
                className="w-1/2 min-h-[42px] py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs transition cursor-pointer"
              >
                हो, हटाउनुहोस् (Delete)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* 14. OWNER SECURITY PIN MODAL (PROTECT DATA AGAINST TAMPER) */}
      {/* ========================================================= */}
      {isSecurityPinModalOpen && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsSecurityPinModalOpen(false);
          }}
          className="fixed inset-0 z-[90] bg-black/60 flex items-center justify-center p-4 animate-in fade-in duration-150"
        >
          <div className="bg-white dark:bg-[#111B2E] w-full max-w-sm rounded-2xl shadow-xl p-5 space-y-4 border border-[#E4EAF2] dark:border-[#22314F]">
            <div className="w-11 h-11 mx-auto rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/50 text-amber-700 dark:text-amber-300 flex items-center justify-center">
              <Lock className="w-5 h-5" />
            </div>

            <div className="text-center space-y-1.5">
              <h3 className="text-base font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                {isSetPinMode ? 'मालिक सुरक्षा पिन सेट गर्नुहोस् (Owner PIN)' : 'मालिक सुरक्षा पिन प्रविष्ट गर्नुहोस्'}
              </h3>
              <p className="text-xs text-[#667085] dark:text-[#94A3B8] leading-relaxed">
                {isSetPinMode
                  ? 'स्टाफ वा अरू कसैले पुराना रेकर्ड वा ग्राहक मेटाउन नसकून् भन्नाका लागि ४-अंकको गोप्य पिन राख्नुहोस्।'
                  : 'डेटा मेटाउन वा सुरक्षित गर्न कृपया आफ्नो ४-अंकको मालिक पिन प्रविष्ट गर्नुहोस्।'}
              </p>
            </div>

            {isSetPinMode ? (
              <div className="space-y-3">
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  value={newPinValue}
                  onChange={(e) => setNewPinValue(e.target.value.replace(/\D/g, ''))}
                  placeholder="नयाँ ४ वा ६ अंकको पिन"
                  className="w-full text-center text-lg tracking-widest font-bold tabular-nums py-2.5 px-3 rounded-xl bg-[#F7F9FC] dark:bg-[#0D1526] border border-[#E4EAF2] dark:border-[#22314F] text-[#172B4D] dark:text-[#EFF4FB] focus:border-[#155EEF] dark:focus:border-[#3B82F6] outline-none"
                />

                {securityPinError && (
                  <p className="text-xs font-semibold text-rose-600 dark:text-rose-400 text-center">{securityPinError}</p>
                )}

                <div className="flex gap-2.5">
                  <button
                    type="button"
                    onClick={() => setIsSecurityPinModalOpen(false)}
                    className="w-1/2 min-h-[42px] py-2.5 rounded-xl bg-[#EEF2F7] dark:bg-[#17243D] text-[#172B4D] dark:text-[#EFF4FB] font-bold text-xs cursor-pointer"
                  >
                    रद्द
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (newPinValue.length < 4) {
                        setSecurityPinError('कम्तीमा ४ अंकको पिन राख्नुहोस्!');
                        return;
                      }
                      ownerSecurity.setPin(newPinValue);
                      setIsSecurityPinModalOpen(false);
                      setNewPinValue('');
                      showToast('मालिक सुरक्षा पिन सफलतापूर्वक सेट भयो!');
                    }}
                    className="w-1/2 min-h-[42px] py-2.5 rounded-xl bg-[#155EEF] hover:bg-[#1249C4] dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8] text-white font-bold text-xs transition cursor-pointer"
                  >
                    पिन सेभ गर्नुहोस्
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  value={inputSecurityPin}
                  onChange={(e) => setInputSecurityPin(e.target.value.replace(/\D/g, ''))}
                  placeholder="मालिक पिन लेख्नुहोस्"
                  className="w-full text-center text-lg tracking-widest font-bold tabular-nums py-2.5 px-3 rounded-xl bg-[#F7F9FC] dark:bg-[#0D1526] border border-[#E4EAF2] dark:border-[#22314F] text-[#172B4D] dark:text-[#EFF4FB] focus:border-[#155EEF] dark:focus:border-[#3B82F6] outline-none"
                />

                {securityPinError && (
                  <p className="text-xs font-semibold text-rose-600 dark:text-rose-400 text-center">{securityPinError}</p>
                )}

                <div className="flex gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setIsSecurityPinModalOpen(false);
                      setInputSecurityPin('');
                      setSecurityPinError('');
                    }}
                    className="w-1/2 min-h-[42px] py-2.5 rounded-xl bg-[#EEF2F7] dark:bg-[#17243D] text-[#172B4D] dark:text-[#EFF4FB] font-bold text-xs cursor-pointer"
                  >
                    रद्द
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!ownerSecurity.verifyPin(inputSecurityPin)) {
                        setSecurityPinError('गलत पिन! कृपया सही मालिक पिन लेख्नुहोस्।');
                        return;
                      }

                      setIsSecurityPinModalOpen(false);
                      setInputSecurityPin('');
                      setSecurityPinError('');

                      // If there was a pending delete action, complete it
                      if (deleteConfirmTarget) {
                        playSuccessSound();
                        if (deleteConfirmTarget.type === 'customer') {
                          deleteMilkCustomer(deleteConfirmTarget.id);
                          if (selectedCustomerId === deleteConfirmTarget.id) setSelectedCustomerId(null);
                          if (editingCustomerId === deleteConfirmTarget.id) setIsCustomerModalOpen(false);
                          showToast(`${deleteConfirmTarget.name} हटाइयो (Customer Deleted)`);
                        } else if (deleteConfirmTarget.type === 'payment') {
                          deleteMilkPayment(deleteConfirmTarget.id);
                          showToast('भुक्तानी रेकर्ड हटाइयो');
                        } else if (deleteConfirmTarget.type === 'daily') {
                          deleteDailyMilkRecord(deleteConfirmTarget.id);
                          showToast('दैनिक रेकर्ड हटाइयो');
                        }
                        reloadData();
                        setDeleteConfirmTarget(null);
                      }
                    }}
                    className="w-1/2 min-h-[42px] py-2.5 rounded-xl bg-[#155EEF] hover:bg-[#1249C4] dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8] text-white font-bold text-xs transition cursor-pointer"
                  >
                    पिन प्रमाणित गर्नुहोस्
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

    </div>
  );
};
