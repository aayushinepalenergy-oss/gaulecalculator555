import React, { useState, useEffect } from 'react';
import {
  Plus,
  Search,
  BookOpen,
  Trash2,
  Edit3,
  Share2,
  Phone,
  DollarSign,
  Calendar,
  CheckCircle2,
  Clock,
  ArrowUpRight,
  ArrowDownLeft,
  X,
  Save,
  ExternalLink,
  AlertCircle,
  Receipt,
  Percent,
  Check,
  Camera,
  Building2,
  QrCode,
  Smartphone,
  User,
  RotateCcw,
  Wallet,
  ChevronDown,
  Download,
  Upload,
  Store,
  Droplets,
  Coins,
  FileText,
  Banknote,
  Sunrise,
  Sunset,
  Inbox,
  ArrowRight,
  Car,
  Printer,
  Lock,
} from 'lucide-react';
import {
  Language,
  Currency,
  NoteItem,
  MilkDiaryEntry,
  ByajLedgerEntry,
  ByajPayment,
  ByajEditLog,
  ByajEditChange,
} from '../types';
import { translations } from '../data/translations';
import {
  getStoredNotes,
  saveNote,
  deleteNote,
  getStoredMilkDiary,
  saveMilkDiaryEntry,
  deleteMilkDiaryEntry,
  getStoredByajLedger,
  saveByajLedgerEntry,
  addByajPhotos,
  deleteByajLedgerEntry,
  addByajPayment,
  toggleByajSettled,
  runScheduledByajAutoAdd,
  deleteByajPayment,
} from '../utils/storage';
import {
  DEFAULT_BYAJ_AUTO_TIME,
  calculateByajEntryMetrics,
  getLocalTodayIso,
} from '../utils/byajAutoEngine';
import { playSuccessSound, playTapSound } from '../utils/audio';
import { formatCurrency, getTodayBS, formatBSDate, formatDateToBS, formatDateToBSNumeric } from '../utils/nepaliCalendar';
import { translateUserData, localizeNumberString } from '../utils/universalTranslator';
import { pasalStorage } from '../hamroPasal/storage/pasalStorage';
import { ShopProfile } from '../hamroPasal/types';
import { UdharKhataView } from '../hamroPasal/views/UdharKhataView';
import { NepaliBSDatePicker } from '../components/common/NepaliBSDatePicker';
import { useCalendarSystem } from '../utils/calendarPreference';
import { AdvancedMilkManager } from '../components/milk/AdvancedMilkManager';
import { CarBookingManager } from '../components/tools/CarBookingManager';
import { getStoredCarBookings } from '../utils/carBookingStorage';
import { ReceiptModal } from '../components/ReceiptModal';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { copyTextSafe, printElementHtml, shareTextNative } from '../utils/androidBridge';
import { appendUserIdentityToShareText, getActiveUserSlipIdentity } from '../utils/userIdentityHelper';
import { syncEngine } from '../firebase/syncEngine';
import { LazyImage } from '../components/common/LazyImage';
import { convertImageToWebP } from '../utils/imageOptimizer';
import { useDuplicateSubmitGuard } from '../utils/formValidation';
import { dairyBranding } from '../utils/dairyBranding';
import {
  UniversalBill,
  generateNextBillNumber,
  generateUniversalBillPDF,
  getFormattedCurrentBSDate,
} from '../utils/universalReceiptEngine';

interface NotebookViewProps {
  language: Language;
  currency: Currency;
  showToast: (msg: string) => void;
  onNavigate?: (view: string) => void;
  initialTab?: NotebookTab;
}

type NotebookTab = 'pasal' | 'dudh' | 'byaj' | 'notes' | 'car';

export const NotebookView: React.FC<NotebookViewProps> = ({
  language,
  currency,
  showToast,
  onNavigate,
  initialTab = 'pasal',
}) => {
  const t = translations[language];
  const [calendarSystem] = useCalendarSystem();
  const pick5 = (en: string, hi: string, bho: string, mai: string, ne: string) =>
    language === 'en' ? en : language === 'hi' ? hi : language === 'bho' ? bho : language === 'mai' ? mai : ne;
  const fmtCur = (amt: number) => formatCurrency(amt, currency, language);
  const fmtNum = (val: string | number) => localizeNumberString(val, language);
  const fmtDailyCur = (amt: number) => {
    const rounded = Math.round((Number(amt) || 0) * 100) / 100;
    const isWhole = Math.abs(rounded - Math.round(rounded)) < 0.005;
    const numStr = isWhole ? Math.round(rounded).toLocaleString('en-IN') : rounded.toFixed(2);
    const sym = currency === 'NPR' ? 'रु' : '₹';
    return `${sym} ${fmtNum(numStr)}`;
  };

  // Active Notebook Tab (Default: initialTab or pasal)
  const [activeTab, setActiveTab] = useState<NotebookTab>(initialTab);

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  const [carBookingsCount, setCarBookingsCount] = useState<number>(() => getStoredCarBookings().length);

  useEffect(() => {
    setCarBookingsCount(getStoredCarBookings().length);
  }, [activeTab]);

  // Refresh synced notebook lists in-place without unmounting active form or resetting tab
  useEffect(() => {
    return syncEngine.onDataUpdate((cat) => {
      if (cat === 'milkDiary') {
        setMilkEntries(getStoredMilkDiary());
      } else if (cat === 'byaj') {
        setByajEntries(getStoredByajLedger());
      } else if (cat === 'notes') {
        setNotes(getStoredNotes());
      } else if (cat === 'carBooking') {
        setCarBookingsCount(getStoredCarBookings().length);
      }
    });
  }, []);

  // Universal Payment Receipt State
  const [selectedPaymentReceipt, setSelectedPaymentReceipt] = useState<{
    entry: ByajLedgerEntry;
    payment: ByajPayment;
  } | null>(null);
  const [deleteByajConfirmId, setDeleteByajConfirmId] = useState<string | null>(null);

  // -------------------------------------------------------------
  // 1. HAMRO PASAL NOTEBOOK STATE
  // -------------------------------------------------------------
  const buildDefaultShop = (): ShopProfile => ({
    id: 'default_shop',
    name: 'हाम्रो पसल',
    ownerName: 'दुकानदार',
    mobile: '',
    address: '',
    businessType: 'grocery_kirana',
    currency: 'NPR',
    language: 'ne',
    vatPercent: 0,
    serviceChargePercent: 0,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ownerUid: 'local_user',
  });

  const [activeShop, setActiveShop] = useState<ShopProfile | null>(
    () => pasalStorage.getActiveShop() || buildDefaultShop()
  );

  useEffect(() => {
    if (!pasalStorage.getActiveShop()) {
      try {
        const saved = pasalStorage.saveShop(buildDefaultShop(), true);
        setActiveShop(saved);
      } catch {}
    }
    const unsub = pasalStorage.subscribe(() => {
      setActiveShop(pasalStorage.getActiveShop());
    });
    return unsub;
  }, []);

  // -------------------------------------------------------------
  // 2. DUDH HISAB (MILK LEDGER) STATE
  // -------------------------------------------------------------
  const [milkEntries, setMilkEntries] = useState<MilkDiaryEntry[]>(() => getStoredMilkDiary());
  const [isMilkModalOpen, setIsMilkModalOpen] = useState(false);
  const [milkDate, setMilkDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [morningLtr, setMorningLtr] = useState<string>('2.5');
  const [eveningLtr, setEveningLtr] = useState<string>('1.5');
  const [milkRate, setMilkRate] = useState<string>('70');
  const [milkNote, setMilkNote] = useState<string>('');
  const [milkFormError, setMilkFormError] = useState<string | null>(null);
  const { isSubmitting: isSavingMilk, runGuarded: runGuardedSaveMilk } = useDuplicateSubmitGuard();

  const refreshMilk = () => {
    setMilkEntries(getStoredMilkDiary());
  };

  const handleSaveMilkEntry = () => {
    if (isSavingMilk) return;
    const m = parseFloat(morningLtr) || 0;
    const e = parseFloat(eveningLtr) || 0;
    const totalLtr = Math.round((m + e) * 100) / 100;
    const rate = parseFloat(milkRate) || 0;
    const totalPrice = Math.round(totalLtr * rate);

    if (totalLtr <= 0) {
      const msg = pick5(
        'Please enter milk quantity!',
        'कृपया दूध की मात्रा दर्ज करें!',
        'कृपया दूध के मात्रा लिखीं!',
        'कृपया दूधक मात्रा लिखू!',
        'कृपया दुधको परिमाण लेख्नुहोस्!'
      );
      setMilkFormError(msg);
      showToast(msg);
      return;
    }

    void runGuardedSaveMilk(() => {
      playSuccessSound();
      const todayBS = getTodayBS();
      const bsStr = formatBSDate(todayBS, 'ne');

      saveMilkDiaryEntry({
        date: milkDate,
        bsDate: bsStr,
        morningLtr: m,
        eveningLtr: e,
        totalLtr,
        ratePerLtr: rate,
        totalPrice,
      });

      setMilkFormError(null);
      refreshMilk();
      setIsMilkModalOpen(false);
      showToast(
        pick5(
          `Milk entry saved: ${totalLtr} L = ${fmtCur(totalPrice)}`,
          `दूध हिसाब सुरक्षित हुआ: ${fmtNum(totalLtr)} लीटर = ${fmtCur(totalPrice)}`,
          `दूध हिसाब सेव भइल: ${fmtNum(totalLtr)} लीटर = ${fmtCur(totalPrice)}`,
          `दूध हिसाब सुरक्षित भेल: ${fmtNum(totalLtr)} लीटर = ${fmtCur(totalPrice)}`,
          `दुध हिसाब सुरक्षित भयो: ${fmtNum(totalLtr)} लिटर = ${fmtCur(totalPrice)}`
        )
      );
    });
  };

  const handleDeleteMilk = (id: string) => {
    playTapSound();
    deleteMilkDiaryEntry(id);
    refreshMilk();
    showToast(
      pick5(
        'Record deleted',
        'रिकॉर्ड हटाया गया',
        'रिकॉर्ड हटावल गइल',
        'रिकॉर्ड हटाएल गेल',
        'रेकर्ड हटाइयो'
      )
    );
  };

  const handleShareMilkWhatsApp = (entry: MilkDiaryEntry) => {
    playTapSound();
    const dateDisplay = entry.bsDate ? translateUserData(entry.bsDate, language) : formatDateToBS(entry.date, language);
    const text =
      pick5(
        `*🥛 Milk Ledger Statement*\n` +
          `---------------------------------\n` +
          `📅 Date: ${dateDisplay}\n` +
          `🌅 Morning: ${entry.morningLtr} L\n` +
          `🌇 Evening: ${entry.eveningLtr} L\n` +
          `🥛 Total Milk: ${entry.totalLtr} L\n` +
          `💵 Rate: ${fmtCur(entry.ratePerLtr)} / L\n` +
          `💰 Total Amount: ${fmtCur(entry.totalPrice)}\n` +
          `---------------------------------\n` +
          `Please reconcile the account. Thank you! 🙏`,
        `*🥛 दूध हिसाब विवरण (Milk Ledger)*\n` +
          `---------------------------------\n` +
          `📅 तारीख: ${dateDisplay}\n` +
          `🌅 सुबह: ${fmtNum(entry.morningLtr)} लीटर\n` +
          `🌇 शाम: ${fmtNum(entry.eveningLtr)} लीटर\n` +
          `🥛 कुल दूध: ${fmtNum(entry.totalLtr)} लीटर\n` +
          `💵 दर: ${fmtCur(entry.ratePerLtr)} / लीटर\n` +
          `💰 कुल राशि: ${fmtCur(entry.totalPrice)}\n` +
          `---------------------------------\n` +
          `कृपया हिसाब मिलान करें। धन्यवाद! 🙏`,
        `*🥛 दूध हिसाब विवरण (Milk Ledger)*\n` +
          `---------------------------------\n` +
          `📅 तारीख: ${dateDisplay}\n` +
          `🌅 बिहान: ${fmtNum(entry.morningLtr)} लीटर\n` +
          `🌇 साँझ: ${fmtNum(entry.eveningLtr)} लीटर\n` +
          `🥛 कुल दूध: ${fmtNum(entry.totalLtr)} लीटर\n` +
          `💵 दर: ${fmtCur(entry.ratePerLtr)} / लीटर\n` +
          `💰 कुल रकम: ${fmtCur(entry.totalPrice)}\n` +
          `---------------------------------\n` +
          `कृपया हिसाब मिला लिहीं। धन्यवाद! 🙏`,
        `*🥛 दूध हिसाब विवरण (Milk Ledger)*\n` +
          `---------------------------------\n` +
          `📅 तिथि: ${dateDisplay}\n` +
          `🌅 भोर: ${fmtNum(entry.morningLtr)} लीटर\n` +
          `🌇 सांझ: ${fmtNum(entry.eveningLtr)} लीटर\n` +
          `🥛 कुल दूध: ${fmtNum(entry.totalLtr)} लीटर\n` +
          `💵 दर: ${fmtCur(entry.ratePerLtr)} / लीटर\n` +
          `💰 कुल राशि: ${fmtCur(entry.totalPrice)}\n` +
          `---------------------------------\n` +
          `कृपया हिसाब मिलान करब। धन्यवाद! 🙏`,
        `*🥛 दुध हिसाब विवरण (Milk Ledger)*\n` +
          `---------------------------------\n` +
          `📅 मिति: ${dateDisplay}\n` +
          `🌅 बिहान: ${fmtNum(entry.morningLtr)} लिटर\n` +
          `🌇 बेलुका: ${fmtNum(entry.eveningLtr)} लिटर\n` +
          `🥛 जम्मा दुध: ${fmtNum(entry.totalLtr)} लिटर\n` +
          `💵 दर: ${fmtCur(entry.ratePerLtr)} / लिटर\n` +
          `💰 कुल रकम: ${fmtCur(entry.totalPrice)}\n` +
          `---------------------------------\n` +
          `कृपया हिसाब मिलान गरिदिनुहोला। धन्यवाद! 🙏`
      );

    const finalText = appendUserIdentityToShareText(text, language);
    void shareTextNative('GAULE MILK LEDGER', finalText).then(async (shared) => {
      if (!shared) {
        const ok = await copyTextSafe(finalText);
        showToast(ok ? pick5('Copied to clipboard', 'कॉपी हो गया!', 'कॉपी भइल!', 'कॉपी भेल!', 'कपी गरियो!') : 'Copy unavailable');
      }
    });
  };

  // Milk Totals
  const totalMilkLiters = milkEntries.reduce((acc, curr) => acc + (curr.totalLtr || 0), 0);
  const totalMilkRevenue = milkEntries.reduce((acc, curr) => acc + (curr.totalPrice || 0), 0);
  const avgMilkRate =
    totalMilkLiters > 0 ? Math.round(totalMilkRevenue / totalMilkLiters) : 70;

  // -------------------------------------------------------------
  // 3. BYAJ (INTEREST) LEDGER STATE
  // -------------------------------------------------------------
  const [byajEntries, setByajEntries] = useState<ByajLedgerEntry[]>(() => getStoredByajLedger());
  const [isByajModalOpen, setIsByajModalOpen] = useState(false);
  const [isByajPaymentModalOpen, setIsByajPaymentModalOpen] = useState(false);
  const [selectedByajId, setSelectedByajId] = useState<string | null>(null);
  const [expandedByajId, setExpandedByajId] = useState<string | null>(null);

  const [photoModalEntryId, setPhotoModalEntryId] = useState<string | null>(null);
  const [pendingNewByajPhotos, setPendingNewByajPhotos] = useState<string[]>([]);
  const [shareBillOptionsEntry, setShareBillOptionsEntry] = useState<ByajLedgerEntry | null>(null);
  const [selectedAccountBillModal, setSelectedAccountBillModal] = useState<{
    entry: ByajLedgerEntry;
    bill: UniversalBill;
  } | null>(null);
  const byajA4PrintRef = React.useRef<HTMLDivElement | null>(null);

  // New Byaj Form (Creation only — saved accounts cannot be edited)
  const [borrowerName, setBorrowerName] = useState('');
  const [borrowerPhone, setBorrowerPhone] = useState('');
  const [principalAmount, setPrincipalAmount] = useState('50000');
  const [monthlyRatePercent, setMonthlyRatePercent] = useState('2');
  const [startDate, setStartDate] = useState(() => getLocalTodayIso());
  const [byajNote, setByajNote] = useState('');
  const [byajPhotos, setByajPhotos] = useState<string[]>([]);
  const [byajLiveNowMs, setByajLiveNowMs] = useState<number>(() => Date.now());

  // Payment Form States
  const [paymentDirection, setPaymentDirection] = useState<'received' | 'made'>('received');
  const [paymentCustomerName, setPaymentCustomerName] = useState('');
  const [paymentCustomerPhone, setPaymentCustomerPhone] = useState('');
  const [paymentDateIso, setPaymentDateIso] = useState(() => getLocalTodayIso());
  const [paymentReturnDateIso, setPaymentReturnDateIso] = useState(() => {
    const d = new Date();
    d.setMonth(d.getMonth() + 1);
    return getLocalTodayIso(d);
  });
  const [isPaymentDatePickerOpen, setIsPaymentDatePickerOpen] = useState(false);
  const [isReturnDatePickerOpen, setIsReturnDatePickerOpen] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentType, setPaymentType] = useState<'interest' | 'principal'>('interest');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'bank' | 'esewa' | 'khalti' | 'qr'>('cash');
  const [paymentBillPhoto, setPaymentBillPhoto] = useState<string>('');
  const [paymentNoteText, setPaymentNoteText] = useState('');
  const [paymentHasInterest, setPaymentHasInterest] = useState<boolean>(true);
  const [paymentInterestRate, setPaymentInterestRate] = useState<string>('2');

  // Payment History State
  const [isByajHistoryModalOpen, setIsByajHistoryModalOpen] = useState(false);
  const [historyByajId, setHistoryByajId] = useState<string | null>(null);
  const [historyFilterType, setHistoryFilterType] = useState<'all' | 'interest' | 'principal' | 'edits'>('all');
  const [previewBillPhoto, setPreviewBillPhoto] = useState<string | null>(null);
  const [deletePaymentConfirm, setDeletePaymentConfirm] = useState<{ entryId: string; paymentId: string } | null>(null);
  const [byajVisibleCount, setByajVisibleCount] = useState<number>(20);
  const [byajFormError, setByajFormError] = useState<string | null>(null);
  const [byajPaymentError, setByajPaymentError] = useState<string | null>(null);
  const { isSubmitting: isSavingByaj, runGuarded: runGuardedSaveByaj } = useDuplicateSubmitGuard();
  const { isSubmitting: isSavingByajPayment, runGuarded: runGuardedSaveByajPayment } = useDuplicateSubmitGuard();
  const { isSubmitting: isSavingByajPhotos, runGuarded: runGuardedSaveByajPhotos } = useDuplicateSubmitGuard();

  const refreshByaj = () => {
    setByajEntries(getStoredByajLedger());
    setByajLiveNowMs(Date.now());
  };

  useEffect(() => {
    let midnightTimeout: number | null = null;

    const syncAccrual = () => {
      const res = runScheduledByajAutoAdd();
      setByajLiveNowMs(Date.now());
      if (res.updatedCount > 0) {
        setByajEntries(getStoredByajLedger());
      }
    };

    const scheduleNextMidnightSync = () => {
      if (midnightTimeout !== null) {
        window.clearTimeout(midnightTimeout);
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
      midnightTimeout = window.setTimeout(() => {
        syncAccrual();
        scheduleNextMidnightSync();
      }, msUntilMidnight);
    };

    syncAccrual();
    scheduleNextMidnightSync();

    const handleVisOrNet = () => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
        syncAccrual();
      }
    };
    const timer = window.setInterval(syncAccrual, 30_000);
    window.addEventListener('online', handleVisOrNet);
    window.addEventListener('offline', handleVisOrNet);
    document.addEventListener('visibilitychange', handleVisOrNet);
    return () => {
      if (midnightTimeout !== null) {
        window.clearTimeout(midnightTimeout);
      }
      window.clearInterval(timer);
      window.removeEventListener('online', handleVisOrNet);
      window.removeEventListener('offline', handleVisOrNet);
      document.removeEventListener('visibilitychange', handleVisOrNet);
    };
  }, [activeTab]);

  const getEntryPhotos = (entry: ByajLedgerEntry): string[] => {
    const merged = [
      ...(entry.photoUrl ? [entry.photoUrl] : []),
      ...(Array.isArray(entry.attachments) ? entry.attachments : []),
    ].filter((src): src is string => typeof src === 'string' && src.trim().length > 0);
    return Array.from(new Set(merged));
  };

  const handleOpenNewByaj = () => {
    playTapSound();
    setBorrowerName('');
    setBorrowerPhone('');
    setPrincipalAmount('50000');
    setMonthlyRatePercent('2');
    setStartDate(getLocalTodayIso());
    setByajNote('');
    setByajPhotos([]);
    setByajFormError(null);
    setIsByajModalOpen(true);
  };

  const handleOpenAddPhotoOnly = (entry: ByajLedgerEntry) => {
    playTapSound();
    setPhotoModalEntryId(entry.id);
    setPendingNewByajPhotos([]);
  };

  const handleSaveAddedPhotos = () => {
    if (!photoModalEntryId || pendingNewByajPhotos.length === 0 || isSavingByajPhotos) return;
    void runGuardedSaveByajPhotos(() => {
      playSuccessSound();
      addByajPhotos(photoModalEntryId, pendingNewByajPhotos);
      refreshByaj();
      setPhotoModalEntryId(null);
      setPendingNewByajPhotos([]);
      showToast(
        pick5(
          'Photo(s) added to account!',
          'फोटो हिसाब में जुड़ गया!',
          'फोटो हिसाब में जुड़ गइल!',
          'फोटो हिसाब मे जुड़ि गेल!',
          'फोटो हिसाबमा थपियो!'
        )
      );
    });
  };

  const buildByajAccountUniversalBill = (entry: ByajLedgerEntry): UniversalBill => {
    const m = calculateByajEntryMetrics(entry, new Date(byajLiveNowMs));
    const branding = dairyBranding.getProfile();
    const issuer = getActiveUserSlipIdentity();
    const borrowerDisp = translateUserData(entry.borrowerName, language);
    const totalLoanPlusInterest = Math.round((entry.principal + m.totalAccruedInterest) * 100) / 100;
    const totalPaid = Math.round((m.totalPaidInterest + m.totalPaidPrincipal) * 100) / 100;

    return {
      id: `BYAJ-STMT-${entry.id}-${Date.now()}`,
      billNumber: generateNextBillNumber('byaj'),
      moduleType: 'byaj',
      moduleTitle: pick5(
        'Loan & Interest Statement',
        'ब्याज हिसाब बिल (Loan Statement)',
        'ब्याज हिसाब बिल (Loan Statement)',
        'ब्याज हिसाब बिल (Loan Statement)',
        'ब्याज हिसाब बिल (Loan Statement)'
      ),
      customerName: borrowerDisp,
      customerMobile: entry.phone || '',
      dateAD: getLocalTodayIso(),
      dateBS: getFormattedCurrentBSDate(),
      createdAt: Date.now(),
      items: [
        {
          id: 'principal',
          description: pick5('Principal Loan Amount', 'मूलधन राशि', 'मूलधन रकम', 'मूलधन राशि', 'साँवा रकम'),
          quantity: 1,
          unit: `${entry.monthlyRate}%/m`,
          rate: entry.principal,
          subtotal: entry.principal,
          details: `${pick5('Loan Date:', 'ऋण तिथि:', 'कर्जा तारीख:', 'ऋण तिथि:', 'ऋण मिति:')} ${formatDateToBS(entry.startDate, language)}`,
        },
        {
          id: 'interest',
          description: pick5(
            `Accrued Interest (${m.months}m ${m.remDays}d)`,
            `अर्जित ब्याज (${m.months} माह ${m.remDays} दिन)`,
            `पाकल ब्याज (${m.months} महीना ${m.remDays} दिन)`,
            `पाकल ब्याज (${m.months} माह ${m.remDays} दिन)`,
            `पाक्ने ब्याज (${m.months} महिना ${m.remDays} दिन)`
          ),
          quantity: m.totalDays,
          unit: pick5('days', 'दिन', 'दिन', 'दिन', 'दिन'),
          rate: Math.round(m.dailyInterest * 100) / 100,
          subtotal: Math.round(m.totalAccruedInterest * 100) / 100,
          details: `${pick5('Monthly:', 'मासिक:', 'मासिक:', 'मासिक:', 'मासिक:')} ${fmtCur(m.monthlyInterest)}`,
        },
      ],
      subtotal: totalLoanPlusInterest,
      discount: 0,
      totalAmount: totalLoanPlusInterest,
      paidAmount: totalPaid,
      remainingDue: Math.max(0, Math.round(m.totalPayable * 100) / 100),
      paymentStatus: m.totalPayable <= 0 ? 'PAID' : totalPaid > 0 ? 'PARTIAL' : 'DUE',
      paymentMethod: 'cash',
      branding,
      issuerProfile:
        issuer.name || issuer.phoneNumber || issuer.address || issuer.photoURL
          ? {
              name: issuer.name,
              phoneNumber: issuer.phoneNumber || undefined,
              address: issuer.address || undefined,
              photoURL: issuer.photoURL || undefined,
              is100Verified: issuer.is100Verified,
            }
          : undefined,
      notes:
        entry.note ||
        pick5(
          `Collected: ${fmtCur(totalPaid)} · Balance Payable: ${fmtCur(m.totalPayable)}`,
          `कुल वसूली: ${fmtCur(totalPaid)} · बकाया चुकता: ${fmtCur(m.totalPayable)}`,
          `कुल वसूली: ${fmtCur(totalPaid)} · बाकी चुकता: ${fmtCur(m.totalPayable)}`,
          `कुल असुली: ${fmtCur(totalPaid)} · बाकी चुकता: ${fmtCur(m.totalPayable)}`,
          `कुल असुली: ${fmtCur(totalPaid)} · बाँकी चुक्ता: ${fmtCur(m.totalPayable)}`
        ),
    };
  };

  const handlePrintByajAccountBill = (entry: ByajLedgerEntry) => {
    playTapSound();
    const borrowerDisp = translateUserData(entry.borrowerName, language);
    printElementHtml(
      byajA4PrintRef.current,
      `GAULE_BYAJ_BILL_${borrowerDisp.replace(/\s+/g, '_')}`
    );
  };

  const handleDownloadByajAccountPdf = (entry: ByajLedgerEntry) => {
    playSuccessSound();
    const bill = buildByajAccountUniversalBill(entry);
    generateUniversalBillPDF(bill);
    showToast(
      pick5(
        'A4 PDF Bill downloaded!',
        'A4 PDF बिल डाउनलोड हो गया!',
        'A4 PDF बिल डाउनलोड भइल!',
        'A4 PDF बिल डाउनलोड भेल!',
        'A4 PDF बिल डाउनलोड भयो!'
      )
    );
  };

  const handleOpenShareBillOptions = (entry: ByajLedgerEntry) => {
    playTapSound();
    setShareBillOptionsEntry(entry);
  };

  const handleSaveByajLoan = () => {
    if (isSavingByaj) return;
    if (!borrowerName.trim()) {
      const msg = pick5(
        'Please enter borrower name!',
        'कृपया ऋणी का नाम दर्ज करें!',
        'कृपया ऋणी के नाम लिखीं!',
        'कृपया ऋणीक नाम लिखू!',
        'कृपया ऋणीको नाम लेख्नुहोस्!'
      );
      setByajFormError(msg);
      showToast(msg);
      return;
    }
    const p = parseFloat(principalAmount) || 0;
    const r = parseFloat(monthlyRatePercent) || 0;
    if (p <= 0 || r <= 0) {
      const msg = pick5(
        'Please enter principal amount and interest rate!',
        'कृपया मूलधन और ब्याज दर दर्ज करें!',
        'कृपया मूलधन आ ब्याज दर लिखीं!',
        'कृपया मूलधन आ ब्याज दर लिखू!',
        'कृपया साँवा रकम र ब्याज दर लेख्नुहोस्!'
      );
      setByajFormError(msg);
      showToast(msg);
      return;
    }

    void runGuardedSaveByaj(() => {
      playSuccessSound();
      saveByajLedgerEntry({
        borrowerName: borrowerName.trim(),
        phone: borrowerPhone.trim(),
        photoUrl: byajPhotos[0] || undefined,
        attachments: byajPhotos.length > 0 ? byajPhotos : undefined,
        principal: p,
        monthlyRate: r,
        startDate,
        autoAddDaily: true,
        autoAddTime: DEFAULT_BYAJ_AUTO_TIME,
        note: byajNote.trim(),
        payments: [],
        isSettled: false,
      });

      setByajFormError(null);
      refreshByaj();
      setIsByajModalOpen(false);
      setBorrowerName('');
      setBorrowerPhone('');
      setPrincipalAmount('50000');
      setMonthlyRatePercent('2');
      setByajNote('');
      setByajPhotos([]);
      showToast(
        pick5(
          'New interest account saved!',
          'नया ब्याज खाता सुरक्षित हुआ!',
          'नया ब्याज खाता सेव भइल!',
          'नव ब्याज खाता सुरक्षित भेल!',
          'नयाँ ब्याज खाता सुरक्षित भयो!'
        )
      );
    });
  };

  const formatBSWithAD = (isoStr: string) => {
    if (!isoStr) return '';
    try {
      const d = new Date(isoStr);
      if (isNaN(d.getTime())) return isoStr;
      const bsNum = formatDateToBSNumeric(d, false);
      const adStr = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
      return `${bsNum} (${adStr})`;
    } catch {
      return isoStr;
    }
  };

  const compressImageFile = async (file: File): Promise<string | null> => {
    try {
      const result = await convertImageToWebP(file, {
        maxWidth: 800,
        maxHeight: 800,
        quality: 0.82,
      });
      return result.dataUri || null;
    } catch {
      return null;
    }
  };

  const compressSelectedImage = (
    e: React.ChangeEvent<HTMLInputElement>,
    onCompressed: (dataUrl: string) => void
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    compressImageFile(file).then((compressed) => {
      if (compressed) {
        onCompressed(compressed);
        playSuccessSound();
      }
    });
  };

  const compressMultipleImages = (
    e: React.ChangeEvent<HTMLInputElement>,
    onAppend: (dataUrls: string[]) => void
  ) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    Promise.all(files.map((f) => compressImageFile(f))).then((results) => {
      const valid = results.filter((r): r is string => !!r);
      if (valid.length > 0) {
        onAppend(valid);
        playSuccessSound();
      }
    });
  };

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    compressSelectedImage(e, setPaymentBillPhoto);
  };

  const handleResetPaymentForm = () => {
    playTapSound();
    setPaymentDirection('received');
    const existing = byajEntries.find((e) => e.id === selectedByajId);
    setPaymentCustomerName(existing ? existing.borrowerName : '');
    setPaymentCustomerPhone(existing ? (existing.phone || '') : '');
    setPaymentDateIso(new Date().toISOString().split('T')[0]);
    const ret = new Date();
    ret.setMonth(ret.getMonth() + 1);
    setPaymentReturnDateIso(ret.toISOString().split('T')[0]);
    setPaymentAmount('');
    setPaymentType('interest');
    setPaymentMethod('cash');
    setPaymentBillPhoto('');
    setPaymentNoteText('');
    setPaymentHasInterest(true);
    setPaymentInterestRate(existing ? String(existing.monthlyRate || '2') : '2');
    showToast(
      pick5(
        'Form reset',
        'फॉर्म रीसेट किया गया',
        'फॉर्म रीसेट भइल',
        'फॉर्म रीसेट कएल गेल',
        'फारम रिसेट गरियो'
      )
    );
  };

  const handleOpenPayment = (id: string) => {
    playTapSound();
    setSelectedByajId(id);
    const entry = byajEntries.find((e) => e.id === id);
    if (entry) {
      setPaymentCustomerName(entry.borrowerName);
      setPaymentCustomerPhone(entry.phone || '');
      setPaymentAmount('');
      setPaymentInterestRate(String(entry.monthlyRate || '2'));
    } else {
      setPaymentCustomerName('');
      setPaymentCustomerPhone('');
      setPaymentAmount('');
      setPaymentInterestRate('2');
    }
    setPaymentDirection('received');
    setPaymentType('interest');
    setPaymentMethod('cash');
    setPaymentBillPhoto('');
    setPaymentNoteText('');
    setPaymentDateIso(new Date().toISOString().split('T')[0]);
    const ret = new Date();
    ret.setMonth(ret.getMonth() + 1);
    setPaymentReturnDateIso(ret.toISOString().split('T')[0]);
    setPaymentHasInterest(true);
    setByajPaymentError(null);
    setIsByajPaymentModalOpen(true);
  };

  const handleSavePayment = () => {
    if (isSavingByajPayment) return;
    const amt = parseFloat(paymentAmount) || 0;
    if (amt <= 0) {
      const msg = pick5(
        'Please enter payment amount!',
        'कृपया भुगतान राशि दर्ज करें!',
        'कृपया भुगतान रकम लिखीं!',
        'कृपया भुगतान राशि लिखू!',
        'कृपया भुक्तानी रकम लेख्नुहोस्!'
      );
      setByajPaymentError(msg);
      showToast(msg);
      return;
    }

    let targetId = selectedByajId;

    if (!targetId && !paymentCustomerName.trim()) {
      const msg = pick5(
        'Please enter customer name!',
        'कृपया ग्राहक का नाम दर्ज करें!',
        'कृपया ग्राहक के नाम लिखीं!',
        'कृपया ग्राहकक नाम लिखू!',
        'कृपया ग्राहकको नाम लेख्नुहोस्!'
      );
      setByajPaymentError(msg);
      showToast(msg);
      return;
    }

    void runGuardedSaveByajPayment(() => {
      playSuccessSound();

      if (!targetId) {
        const existing = byajEntries.find(
          (e) => e.borrowerName.toLowerCase() === paymentCustomerName.trim().toLowerCase()
        );
        if (existing) {
          targetId = existing.id;
        } else {
          const newEntry: ByajLedgerEntry = {
            id: 'byaj_' + Date.now(),
            borrowerName: paymentCustomerName.trim(),
            phone: paymentCustomerPhone.trim(),
            principal: amt,
            monthlyRate: parseFloat(paymentInterestRate) || 2,
            startDate: paymentDateIso,
            note: paymentNoteText,
            payments: [],
            isSettled: false,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
          saveByajLedgerEntry(newEntry);
          targetId = newEntry.id;
        }
      }

      if (targetId) {
        addByajPayment(targetId, amt, paymentType, paymentNoteText, {
          date: paymentDateIso,
          direction: paymentDirection,
          method: paymentMethod,
          billPhoto: paymentBillPhoto || undefined,
          returnDate: paymentReturnDateIso || undefined,
          interestRate: paymentHasInterest ? parseFloat(paymentInterestRate) : 0,
        });
      }

      setByajPaymentError(null);
      refreshByaj();
      setIsByajPaymentModalOpen(false);
      showToast(
        pick5(
          `Payment of ${fmtCur(amt)} saved!`,
          `${fmtCur(amt)} राशि भुगतान सुरक्षित हुआ!`,
          `${fmtCur(amt)} भुगतान सेव भइल!`,
          `${fmtCur(amt)} भुगतान सुरक्षित भेल!`,
          `${fmtCur(amt)} रकम भुक्तानी सुरक्षित भयो!`
        )
      );
    });
  };

  const handleToggleSettled = (id: string) => {
    playTapSound();
    toggleByajSettled(id);
    refreshByaj();
    showToast(
      pick5(
        'Account status updated!',
        'खाता स्थिति अपडेट हुई!',
        'खाता स्थिति बदलल गइल!',
        'खाता स्थिति अपडेट भेल!',
        'खाता स्थिति परिवर्तन भयो!'
      )
    );
  };

  const handleDeleteByaj = (id: string) => {
    playTapSound();
    deleteByajLedgerEntry(id);
    refreshByaj();
    showToast(
      pick5(
        'Interest account deleted',
        'ब्याज खाता हटाया गया',
        'ब्याज खाता हटावल गइल',
        'ब्याज खाता हटाएल गेल',
        'ब्याज खाता हटाइयो'
      )
    );
  };

  const handleOpenHistory = (
    entryId: string | null = null,
    initialFilter: 'all' | 'interest' | 'principal' | 'edits' = 'all'
  ) => {
    playTapSound();
    setHistoryByajId(entryId);
    setHistoryFilterType(initialFilter);
    setIsByajHistoryModalOpen(true);
  };

  const getEditFieldLabel = (field: ByajEditChange['field']) => {
    switch (field) {
      case 'borrowerName':
        return pick5('Borrower Name', 'ऋणी का नाम', 'ऋणी के नाम', 'ऋणीक नाम', 'ऋणीको नाम');
      case 'phone':
        return pick5('Contact Number', 'संपर्क नंबर', 'फोन नंबर', 'सम्पर्क नम्बर', 'सम्पर्क नम्बर');
      case 'principal':
        return pick5('Principal Amount', 'मूलधन राशि', 'मूलधन रकम', 'मूलधन राशि', 'साँवा रकम');
      case 'monthlyRate':
        return pick5('Interest Rate', 'ब्याज दर', 'ब्याज दर', 'ब्याज दर', 'ब्याज दर');
      case 'startDate':
        return pick5('Loan Date', 'ऋण तिथि', 'कर्जा तारीख', 'ऋण तिथि', 'ऋण मिति');
      case 'note':
        return pick5('Notes / Collateral', 'विवरण / गिरवी', 'विवरण / गिरवी', 'विवरण / धितो', 'विवरण / धितो');
      case 'photos':
        return pick5('Photos', 'फोटो', 'फोटो', 'फोटो', 'फोटो');
      case 'isSettled':
        return pick5('Status', 'खाता स्थिति', 'खाता स्थिति', 'खाता स्थिति', 'खाता स्थिति');
      default:
        return field;
    }
  };

  const formatEditFieldValue = (field: ByajEditChange['field'], val: string) => {
    if (field === 'principal') {
      return fmtCur(parseFloat(val) || 0);
    }
    if (field === 'monthlyRate') {
      return `${fmtNum(val || '0')}%`;
    }
    if (field === 'startDate') {
      return val ? formatDateToBS(val, language) : '—';
    }
    if (field === 'photos') {
      const count = parseInt(val || '0', 10) || 0;
      return `${fmtNum(count)} ${pick5('photo(s)', 'फोटो', 'फोटो', 'फोटो', 'फोटो')}`;
    }
    if (field === 'isSettled') {
      return val === 'settled'
        ? pick5('Settled', 'चुकता', 'चुकता', 'चुकता', 'चुक्ता')
        : pick5('Active', 'सक्रिय', 'सक्रिय', 'सक्रिय', 'सक्रिय');
    }
    return val ? translateUserData(val, language) : pick5('Empty', 'खाली', 'खाली', 'खाली', 'खाली');
  };

  const formatEditTimestamp = (ms: number) => {
    try {
      const d = new Date(ms);
      if (isNaN(d.getTime())) return '';
      const datePart = formatDateToBS(d, language);
      const timePart = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      return `${datePart} · ${timePart}`;
    } catch {
      return '';
    }
  };

  const getPaymentSortTimestamp = (p: ByajPayment) => {
    const match = /^pay_(\d+)_/.exec(p.id || '');
    if (match) {
      const parsed = Number(match[1]);
      if (Number.isFinite(parsed)) return parsed;
    }
    const dt = new Date(p.date || '').getTime();
    return Number.isFinite(dt) ? dt : 0;
  };

  const handleDeleteSinglePayment = (entryId: string, paymentId: string) => {
    playTapSound();
    deleteByajPayment(entryId, paymentId);
    refreshByaj();
    showToast(
      pick5(
        'Payment record deleted',
        'भुगतान रिकॉर्ड हटाया गया',
        'भुगतान रिकॉर्ड हटावल गइल',
        'भुगतान रिकॉर्ड हटाएल गेल',
        'भुक्तानी रेकर्ड हटाइयो'
      )
    );
  };

  const handleSharePaymentReceipt = (entry: ByajLedgerEntry, payment: ByajPayment) => {
    playTapSound();
    setSelectedPaymentReceipt({ entry, payment });
  };

  // Calculate Byaj Metrics (uses 100% local calendar date + 1-day rate)
  const calculateByajMetrics = (entry: ByajLedgerEntry) => {
    return calculateByajEntryMetrics(entry, new Date(byajLiveNowMs));
  };

  const handleShareByajWhatsApp = (entry: ByajLedgerEntry) => {
    playTapSound();
    const m = calculateByajMetrics(entry);
    const borrowerDisp = translateUserData(entry.borrowerName, language);
    const bsDateDisp = formatDateToBS(entry.startDate, language);
    const durationDisp = pick5(
      `${m.months} months ${m.remDays} days`,
      `${fmtNum(m.months)} महीने ${fmtNum(m.remDays)} दिन`,
      `${fmtNum(m.months)} महीना ${fmtNum(m.remDays)} दिन`,
      `${fmtNum(m.months)} माह ${fmtNum(m.remDays)} दिन`,
      `${fmtNum(m.months)} महिना ${fmtNum(m.remDays)} दिन`
    );
    const text = pick5(
      `*🪙 Gaule Loan & Interest Statement*\n` +
        `---------------------------------\n` +
        `👤 Borrower: ${borrowerDisp}\n` +
        `📅 Loan Date: ${bsDateDisp}\n` +
        `💰 Principal: ${fmtCur(entry.principal)}\n` +
        `📈 Monthly Rate: ${entry.monthlyRate}% (${fmtCur(m.monthlyInterest)}/month)\n` +
        `⏳ Duration: ${durationDisp}\n` +
        `📊 Accrued Interest: ${fmtCur(m.totalAccruedInterest)}\n` +
        (m.totalPaidInterest > 0 ? `💵 Paid Interest: ${fmtCur(m.totalPaidInterest)}\n` : '') +
        (m.totalPaidPrincipal > 0 ? `💵 Returned Principal: ${fmtCur(m.totalPaidPrincipal)}\n` : '') +
        `---------------------------------\n` +
        `🔴 *Total Payable Balance: ${fmtCur(m.totalPayable)}*\n` +
        `---------------------------------\n` +
        `Please settle the account at your earliest convenience. Thank you! 🙏`,
      `*🪙 गाँवले ब्याज हिसाब विवरण (Loan & Interest Statement)*\n` +
        `---------------------------------\n` +
        `👤 ऋणी: ${borrowerDisp}\n` +
        `📅 ऋण लेने की तारीख: ${bsDateDisp}\n` +
        `💰 मूलधन राशि: ${fmtCur(entry.principal)}\n` +
        `📈 मासिक ब्याज दर: ${fmtNum(entry.monthlyRate)}% (प्रति माह ${fmtCur(m.monthlyInterest)})\n` +
        `⏳ अवधि: ${durationDisp}\n` +
        `📊 कुल अर्जित ब्याज: ${fmtCur(m.totalAccruedInterest)}\n` +
        (m.totalPaidInterest > 0 ? `💵 चुकाया गया ब्याज: ${fmtCur(m.totalPaidInterest)}\n` : '') +
        (m.totalPaidPrincipal > 0 ? `💵 वापस मूलधन: ${fmtCur(m.totalPaidPrincipal)}\n` : '') +
        `---------------------------------\n` +
        `🔴 *कुल बकाया चुकता राशि: ${fmtCur(m.totalPayable)}*\n` +
        `---------------------------------\n` +
        `कृपया जल्द से जल्द हिसाब क्लियर करें। धन्यवाद! 🙏`,
      `*🪙 गाँव के ब्याज हिसाब विवरण (Loan & Interest Statement)*\n` +
        `---------------------------------\n` +
        `👤 ऋणी: ${borrowerDisp}\n` +
        `📅 कर्जा लेवे के तारीख: ${bsDateDisp}\n` +
        `💰 मूलधन रकम: ${fmtCur(entry.principal)}\n` +
        `📈 मासिक ब्याज दर: ${fmtNum(entry.monthlyRate)}% (हर महीना ${fmtCur(m.monthlyInterest)})\n` +
        `⏳ अवधि: ${durationDisp}\n` +
        `📊 कुल पाकल ब्याज: ${fmtCur(m.totalAccruedInterest)}\n` +
        (m.totalPaidInterest > 0 ? `💵 देवल ब्याज: ${fmtCur(m.totalPaidInterest)}\n` : '') +
        (m.totalPaidPrincipal > 0 ? `💵 वापस मूलधन: ${fmtCur(m.totalPaidPrincipal)}\n` : '') +
        `---------------------------------\n` +
        `🔴 *कुल बाकी चुकता रकम: ${fmtCur(m.totalPayable)}*\n` +
        `---------------------------------\n` +
        `कृपया जल्दी हिसाब क्लियर कर दिहीं। धन्यवाद! 🙏`,
      `*🪙 गामक ब्याज हिसाब विवरण (Loan & Interest Statement)*\n` +
        `---------------------------------\n` +
        `👤 ऋणी: ${borrowerDisp}\n` +
        `📅 ऋण लेबाक तिथि: ${bsDateDisp}\n` +
        `💰 मूलधन राशि: ${fmtCur(entry.principal)}\n` +
        `📈 मासिक ब्याज दर: ${fmtNum(entry.monthlyRate)}% (प्रति माह ${fmtCur(m.monthlyInterest)})\n` +
        `⏳ अवधि: ${durationDisp}\n` +
        `📊 कुल पाकल ब्याज: ${fmtCur(m.totalAccruedInterest)}\n` +
        (m.totalPaidInterest > 0 ? `💵 देल गेल ब्याज: ${fmtCur(m.totalPaidInterest)}\n` : '') +
        (m.totalPaidPrincipal > 0 ? `💵 वापस मूलधन: ${fmtCur(m.totalPaidPrincipal)}\n` : '') +
        `---------------------------------\n` +
        `🔴 *कुल बाकी चुकता राशि: ${fmtCur(m.totalPayable)}*\n` +
        `---------------------------------\n` +
        `कृपया शीघ्र हिसाब क्लियर करू। धन्यवाद! 🙏`,
      `*🪙 गाउँले ब्याज हिसाब विवरण (Loan & Interest Statement)*\n` +
        `---------------------------------\n` +
        `👤 ऋणी: ${borrowerDisp}\n` +
        `📅 ऋण लिएको मिति: ${bsDateDisp}\n` +
        `💰 साँवा रकम: ${fmtCur(entry.principal)}\n` +
        `📈 मासिक ब्याज दर: ${fmtNum(entry.monthlyRate)}% (प्रति महिना ${fmtCur(m.monthlyInterest)})\n` +
        `⏳ अवधि: ${durationDisp}\n` +
        `📊 जम्मा पाक्ने ब्याज: ${fmtCur(m.totalAccruedInterest)}\n` +
        (m.totalPaidInterest > 0 ? `💵 बुझाएको ब्याज: ${fmtCur(m.totalPaidInterest)}\n` : '') +
        (m.totalPaidPrincipal > 0 ? `💵 फिर्ता साँवा: ${fmtCur(m.totalPaidPrincipal)}\n` : '') +
        `---------------------------------\n` +
        `🔴 *कुल बाँकी चुक्ता गर्नुपर्ने: ${fmtCur(m.totalPayable)}*\n` +
        `---------------------------------\n` +
        `कृपया यथाशीघ्र हिसाब क्लियर गरिदिनुहोला। धन्यवाद! 🙏`
    );

    const finalText = appendUserIdentityToShareText(text, language);
    void shareTextNative('GAULE BYAJ LEDGER', finalText).then(async (shared) => {
      if (!shared) {
        const ok = await copyTextSafe(finalText);
        showToast(ok ? pick5('Copied to clipboard', 'कॉपी हो गया!', 'कॉपी भइल!', 'कॉपी भेल!', 'कपी गरियो!') : 'Copy unavailable');
      }
    });
  };

  // Byaj Totals
  const totalPrincipalLent = byajEntries.reduce((sum, e) => sum + (e.principal || 0), 0);
  const totalAccruedInterestSum = byajEntries.reduce((sum, e) => {
    const m = calculateByajMetrics(e);
    return sum + m.totalAccruedInterest;
  }, 0);
  const totalCollectedSum = byajEntries.reduce((sum, e) => {
    const paid = (e.payments || []).reduce((pSum, p) => pSum + p.amount, 0);
    return sum + paid;
  }, 0);

  // -------------------------------------------------------------
  // 4. NOTES STATE (Legacy compatibility so notes aren't lost)
  // -------------------------------------------------------------
  const [notes, setNotes] = useState<NoteItem[]>(() => getStoredNotes());
  const [noteFilter, setNoteFilter] = useState<string>('All');
  const [noteSearch, setNoteSearch] = useState<string>('');
  const [isNoteModalOpen, setIsNoteModalOpen] = useState(false);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteContent, setNoteContent] = useState('');
  const [noteCategory, setNoteCategory] = useState<NoteItem['category']>('Personal');
  const [notePhoto, setNotePhoto] = useState('');
  const [notesVisibleCount, setNotesVisibleCount] = useState<number>(20);
  const { isSubmitting: isSavingNote, runGuarded: runGuardedSaveNote } = useDuplicateSubmitGuard();

  useEffect(() => {
    setNotesVisibleCount(20);
  }, [noteFilter, noteSearch]);

  const filteredNotes = notes.filter((n) => {
    const matchesCat = noteFilter === 'All' || n.category === noteFilter;
    const matchesSearch =
      !noteSearch.trim() ||
      n.title.toLowerCase().includes(noteSearch.toLowerCase()) ||
      n.content.toLowerCase().includes(noteSearch.toLowerCase());
    return matchesCat && matchesSearch;
  });

  const handleOpenNewNote = () => {
    playTapSound();
    setEditingNoteId(null);
    setNoteTitle('');
    setNoteContent('');
    setNoteCategory('Personal');
    setNotePhoto('');
    setIsNoteModalOpen(true);
  };

  const handleEditNote = (note: NoteItem) => {
    playTapSound();
    setEditingNoteId(note.id);
    setNoteTitle(note.title);
    setNoteContent(note.content);
    setNoteCategory(note.category);
    setNotePhoto(note.photoUrl || '');
    setIsNoteModalOpen(true);
  };

  const handleSaveNote = () => {
    if (isSavingNote) return;
    if (!noteTitle.trim() && !noteContent.trim() && !notePhoto) return;
    void runGuardedSaveNote(() => {
      playSuccessSound();
      saveNote(
        {
          title: noteTitle.trim() || 'Untitled Note',
          content: noteContent.trim(),
          category: noteCategory,
          photoUrl: notePhoto || undefined,
        },
        editingNoteId || undefined
      );
      setNotes(getStoredNotes());
      setNotePhoto('');
      setIsNoteModalOpen(false);
      showToast(
        pick5(
          'Note saved!',
          'नोट सुरक्षित हुआ!',
          'नोट सेव भइल!',
          'नोट सुरक्षित भेल!',
          'नोट सुरक्षित भयो!'
        )
      );
    });
  };

  const handleDeleteNote = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    playTapSound();
    deleteNote(id);
    setNotes(getStoredNotes());
  };

  return (
    <div className="space-y-4 pb-2 select-none">
      {/* ========================================================= */}
      {/* MASTER NOTEBOOKS TAB SELECTOR                             */}
      {/* ========================================================= */}
      <div className="neu-inset rounded-2xl p-1.5 grid grid-cols-2 sm:grid-cols-5 gap-1.5">
        {/* Notebook 1: Hamro Pasal */}
        <button
          type="button"
          onClick={() => {
            playTapSound();
            setActiveTab('pasal');
          }}
          className={`flex flex-col items-center justify-center py-2.5 px-1.5 rounded-xl transition-all cursor-pointer min-h-[48px] min-w-0 ${
            activeTab === 'pasal'
              ? 'neu-btn-blue font-bold'
              : 'bg-transparent text-[#68758A] dark:text-[#94A3B8] hover:text-[#18243A] dark:hover:text-[#EFF4FB] font-medium'
          }`}
        >
          <div className="flex items-center justify-center gap-1.5 max-w-full min-w-0">
            <Store className="w-4 h-4 shrink-0" />
            <span className="text-xs tracking-tight truncate">
              {pick5('My Shop', 'हमारा दुकान', 'हमार दोकान', 'हमर दोकान', 'हाम्रो पसल')}
            </span>
          </div>
          <span
            className={`text-[10px] mt-0.5 truncate max-w-full ${
              activeTab === 'pasal' ? 'text-[#DBEAFE]' : 'text-[#68758A] dark:text-[#94A3B8]'
            }`}
          >
            {pick5('Credit Ledger', 'उधार खाता', 'उधार खाता', 'उधार खाता', 'उधार खाता')}
          </span>
        </button>

        {/* Notebook 2: Dudh Hisab */}
        <button
          type="button"
          onClick={() => {
            playTapSound();
            setActiveTab('dudh');
          }}
          className={`flex flex-col items-center justify-center py-2.5 px-1.5 rounded-xl transition-all cursor-pointer min-h-[48px] min-w-0 ${
            activeTab === 'dudh'
              ? 'neu-btn-blue font-bold'
              : 'bg-transparent text-[#68758A] dark:text-[#94A3B8] hover:text-[#18243A] dark:hover:text-[#EFF4FB] font-medium'
          }`}
        >
          <div className="flex items-center justify-center gap-1.5 max-w-full min-w-0">
            <Droplets className="w-4 h-4 shrink-0" />
            <span className="text-xs tracking-tight truncate">
              {pick5('Milk Ledger', 'दूध हिसाब', 'दूध हिसाब', 'दूध हिसाब', 'दुध हिसाब')}
            </span>
          </div>
          <span
            className={`text-[10px] mt-0.5 truncate max-w-full ${
              activeTab === 'dudh' ? 'text-[#DBEAFE]' : 'text-[#68758A] dark:text-[#94A3B8]'
            }`}
          >
            {pick5('Customers & Bills', 'ग्राहक व भुगतान', 'ग्राहक आ भुगतान', 'ग्राहक आ भुगतान', 'ग्राहक तथा भुक्तानी')}
          </span>
        </button>

        {/* Notebook 3: Byaj Hisab */}
        <button
          type="button"
          onClick={() => {
            playTapSound();
            setActiveTab('byaj');
          }}
          className={`flex flex-col items-center justify-center py-2.5 px-1.5 rounded-xl transition-all cursor-pointer min-h-[48px] min-w-0 ${
            activeTab === 'byaj'
              ? 'neu-btn-blue font-bold'
              : 'bg-transparent text-[#68758A] dark:text-[#94A3B8] hover:text-[#18243A] dark:hover:text-[#EFF4FB] font-medium'
          }`}
        >
          <div className="flex items-center justify-center gap-1.5 max-w-full min-w-0">
            <Coins className="w-4 h-4 shrink-0" />
            <span className="text-xs tracking-tight truncate">
              {pick5('Interest Ledger', 'ब्याज हिसाब', 'ब्याज हिसाब', 'ब्याज हिसाब', 'ब्याज हिसाब')}
            </span>
          </div>
          <span
            className={`text-[10px] mt-0.5 tabular-nums truncate max-w-full ${
              activeTab === 'byaj' ? 'text-[#DBEAFE]' : 'text-[#68758A] dark:text-[#94A3B8]'
            }`}
          >
            {fmtNum(byajEntries.length)} {pick5('accounts', 'खाते', 'खाता', 'खाता', 'खाता')}
          </span>
        </button>

        {/* Notebook 4: My Personal Notes */}
        <button
          type="button"
          onClick={() => {
            playTapSound();
            setActiveTab('notes');
          }}
          className={`flex flex-col items-center justify-center py-2.5 px-1.5 rounded-xl transition-all cursor-pointer min-h-[48px] min-w-0 ${
            activeTab === 'notes'
              ? 'neu-btn-blue font-bold'
              : 'bg-transparent text-[#68758A] dark:text-[#94A3B8] hover:text-[#18243A] dark:hover:text-[#EFF4FB] font-medium'
          }`}
        >
          <div className="flex items-center justify-center gap-1.5 max-w-full min-w-0">
            <FileText className="w-4 h-4 shrink-0" />
            <span className="text-xs tracking-tight truncate">
              {pick5('My Notes', 'मेरे नोट्स', 'हमर नोट्स', 'हमर नोट्स', 'मेरो नोट्स')}
            </span>
          </div>
          <span
            className={`text-[10px] mt-0.5 tabular-nums truncate max-w-full ${
              activeTab === 'notes' ? 'text-[#DBEAFE]' : 'text-[#68758A] dark:text-[#94A3B8]'
            }`}
          >
            {fmtNum(notes.length)} {pick5('notes', 'नोट्स', 'नोट्स', 'नोट्स', 'नोट्स')}
          </span>
        </button>
        {/* Notebook 5: Car Booking Khata */}
        <button
          type="button"
          data-testid="khata-tab-car-booking"
          onClick={() => {
            playTapSound();
            setActiveTab('car');
          }}
          className={`col-span-2 sm:col-span-1 flex flex-col items-center justify-center py-2.5 px-1.5 rounded-xl transition-all cursor-pointer min-h-[48px] min-w-0 ${
            activeTab === 'car'
              ? 'neu-btn-blue font-bold'
              : 'bg-transparent text-[#68758A] dark:text-[#94A3B8] hover:text-[#18243A] dark:hover:text-[#EFF4FB] font-medium'
          }`}
        >
          <div className="flex items-center justify-center gap-1.5 max-w-full min-w-0">
            <Car className="w-4 h-4 shrink-0" />
            <span className="text-xs tracking-tight truncate">
              {pick5('Car Booking', 'कार बुकिंग', 'कार बुकिंग', 'कार बुकिंग', 'कार बुकिङ')}
            </span>
          </div>
          <span
            className={`text-[10px] mt-0.5 tabular-nums truncate max-w-full ${
              activeTab === 'car' ? 'text-[#DBEAFE]' : 'text-[#68758A] dark:text-[#94A3B8]'
            }`}
          >
            {fmtNum(carBookingsCount)} {pick5('bookings', 'बुकिंग', 'बुकिंग', 'बुकिंग', 'बुकिङ')}
          </span>
        </button>
      </div>

      {/* ========================================================= */}
      {/* 1. NOTEBOOK 1: HAMRO PASAL KHATA                          */}
      {/* ========================================================= */}
      {activeTab === 'pasal' && (
        <div className="space-y-4">
          {activeShop && <UdharKhataView shop={activeShop} appLanguage={language} />}
        </div>
      )}

      {/* ========================================================= */}
      {/* 2. NOTEBOOK 2: DUDH HISAB KHATA                           */}
      {/* ========================================================= */}
      {activeTab === 'dudh' && (
        <div className="space-y-4">
          <AdvancedMilkManager
            language={language}
            showToast={showToast}
            onNavigateToCalendarTool={() => onNavigate && onNavigate('tool_doodh')}
          />
        </div>
      )}

      {/* ========================================================= */}
      {/* 2B. NOTEBOOK 5: CAR BOOKING KHATA                         */}
      {/* ========================================================= */}
      {activeTab === 'car' && (
        <div className="space-y-4">
          <CarBookingManager
            language={language}
            currency={currency}
            showToast={showToast}
            onOpenRecycleBin={() => onNavigate?.('recycle_bin')}
          />
        </div>
      )}

      {/* ========================================================= */}
      {/* 3. NOTEBOOK 3: BYAJ HISAB KHATA                           */}
      {/* ========================================================= */}
      {activeTab === 'byaj' && (
        <div className="space-y-4">
          {/* Top Byaj Metrics Card */}
          <div className="neu-blue-panel rounded-2xl p-4 space-y-3.5">
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-white/15 border border-white/20 flex items-center justify-center shrink-0">
                  <Coins className="w-5 h-5 text-white" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold tracking-tight text-white truncate">
                    {pick5(
                      'Village Interest Ledger',
                      'गाँवले ब्याज खाता',
                      'गाँव के ब्याज खाता',
                      'गामक ब्याज खाता',
                      'गाउँले ब्याज खाता'
                    )}
                  </h3>
                  <p className="text-[11px] text-[#DCE6FA] truncate">
                    {pick5(
                      'Monthly interest, principal lending & collection diary',
                      'मासिक ब्याज (सैकड़ा हिसाब), मूलधन और वसूली डायरी',
                      'हर महीना के ब्याज (सैकड़ा हिसाब), मूलधन आ वसूली डायरी',
                      'मासिक ब्याज (सैकड़ा हिसाब), मूलधन आ असुली डायरी',
                      'मासिक ब्याज (सैकड़ा हिसाब), साँवा लगानी तथा असुली डायरी'
                    )}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleOpenNewByaj}
                className="flex items-center gap-1.5 bg-[#EAF0F8] text-[#2455C5] hover:bg-white px-3.5 py-2 rounded-xl text-xs font-bold shadow-sm active:scale-[0.97] transition cursor-pointer shrink-0 min-h-[40px]"
              >
                <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                <span className="whitespace-nowrap">
                  {pick5('New Account', 'नया ब्याज खाता', 'नया ब्याज खाता', 'नव ब्याज खाता', 'नयाँ ब्याज खाता')}
                </span>
              </button>
            </div>

            {/* 3 Summary Metrics */}
            <div className="grid grid-cols-3 gap-2 pt-1 text-center">
              <div className="bg-white/10 rounded-lg p-2.5 border border-white/10">
                <span className="text-[10px] text-[#CBD8F5] block font-medium truncate">
                  {pick5('Total Principal Lent', 'कुल निवेश मूलधन', 'कुल देवल मूलधन', 'कुल निवेश मूलधन', 'कुल लगानी साँवा')}
                </span>
                <span className="text-sm sm:text-base font-bold text-white tabular-nums block mt-0.5">
                  {fmtCur(totalPrincipalLent)}
                </span>
              </div>
              <div className="bg-white/10 rounded-lg p-2.5 border border-white/10">
                <span className="text-[10px] text-[#CBD8F5] block font-medium truncate">
                  {pick5('Accrued Interest', 'कुल अर्जित ब्याज', 'कुल पाकल ब्याज', 'कुल पाकल ब्याज', 'जम्मा पाक्ने ब्याज')}
                </span>
                <span className="text-sm sm:text-base font-bold text-[#FDE68A] tabular-nums block mt-0.5">
                  {fmtCur(totalAccruedInterestSum)}
                </span>
              </div>
              <div className="bg-white/10 rounded-lg p-2.5 border border-white/10">
                <span className="text-[10px] text-[#CBD8F5] block font-medium truncate">
                  {pick5('Total Collected', 'कुल वसूली', 'कुल वसूली', 'कुल असुली', 'कुल असुल जम्मा')}
                </span>
                <span className="text-sm sm:text-base font-bold text-[#86EFAC] tabular-nums block mt-0.5">
                  {fmtCur(totalCollectedSum)}
                </span>
              </div>
            </div>
          </div>

          {/* Byaj Records List */}
          <div className="neu-card rounded-2xl p-4 space-y-3.5">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--neu-border-subtle)] flex-wrap">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl neu-inset-sm text-[#2455C5] dark:text-[#7BA5FF] flex items-center justify-center shrink-0">
                  <FileText className="w-4 h-4" />
                </div>
                <h4 className="text-sm font-bold text-[#18243A] dark:text-[#EFF4FB] tracking-tight tabular-nums">
                  {pick5('Account Details', 'खाता विवरण', 'खाता के जानकारी', 'खाता विवरण', 'खाता जानकारी')} ({fmtNum(byajEntries.length)})
                </h4>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleOpenHistory(null)}
                  className="neu-btn text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] px-3 py-1.5 rounded-xl flex items-center gap-1.5 cursor-pointer whitespace-nowrap min-h-[38px]"
                  title={pick5('View all payment history', 'सभी भुगतान इतिहास देखें', 'सब भुगतान इतिहास देखीं', 'सभ भुगतान इतिहास देखू', 'सबै भुक्तानी इतिहास हेर्नुहोस्')}
                >
                  <Clock className="w-3.5 h-3.5 text-[#2455C5] dark:text-[#7BA5FF]" />
                  <span>{pick5('Payment History', 'भुगतान इतिहास', 'भुगतान इतिहास', 'भुगतान इतिहास', 'भुक्तानी इतिहास')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    playTapSound();
                    if (onNavigate) {
                      onNavigate('tool_byaj');
                    } else {
                      setIsByajModalOpen(true);
                    }
                  }}
                  className="text-xs font-semibold text-[#2455C5] dark:text-[#7BA5FF] hover:underline flex items-center gap-1 transition cursor-pointer whitespace-nowrap px-1.5 py-1.5"
                >
                  <span>{pick5('Full Calculator', 'ब्याज कैलकुलेटर', 'पूरा विवरण देखीं', 'विस्तृत विवरण देखू', 'विस्तृत हिसाब')}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {byajEntries.length === 0 ? (
              <div className="py-10 text-center space-y-3">
                <div className="w-12 h-12 mx-auto rounded-2xl neu-inset-sm flex items-center justify-center text-[#2455C5] dark:text-[#7BA5FF]">
                  <Coins className="w-6 h-6" />
                </div>
                <div className="space-y-1 max-w-xs mx-auto">
                  <h5 className="text-sm font-bold text-[#18243A] dark:text-[#EFF4FB]">
                    {pick5('No Interest Accounts', 'कोई ब्याज खाता नहीं है', 'कवनो ब्याज खाता नइखे', 'कोनो ब्याज खाता नहि अछि', 'कुनै ब्याज खाता छैन')}
                  </h5>
                  <p className="text-xs text-[#68758A] dark:text-[#94A3B8] leading-relaxed">
                    {pick5(
                      'Tap "New Account" above to track loans, principal and 1%, 2%, 3% monthly interest.',
                      'गाँव के कर्ज, मूलधन और 1%, 2%, 3% मासिक ब्याज का हिसाब रखने के लिए ऊपर "नया ब्याज खाता" दबाएं।',
                      'गाँव के कर्जा, मूलधन आ १%, २%, ३% महीना के ब्याज हिसाब राखे खातिर ऊपर "नया ब्याज खाता" दबाईं।',
                      'गामक ऋण, मूलधन आ १%, २%, ३% मासिक ब्याज हिसाब राखबाक लेल ऊपर "नव ब्याज खाता" दबाउ।',
                      'गाउँले ऋण, साँवा र १%, २%, ३% मासिक ब्याज हिसाब राख्न माथि "नयाँ ब्याज खाता" थिच्नुहोस्।'
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleOpenNewByaj}
                  className="neu-btn-blue inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl text-xs font-bold cursor-pointer min-h-[44px]"
                >
                  <Plus className="w-4 h-4 stroke-[2.5]" />
                  <span>
                    {pick5('Add New Interest Account', 'नया ब्याज खाता जोड़ें', 'नया ब्याज खाता जोड़ीं', 'नव ब्याज खाता जोड़ू', 'नयाँ ब्याज खाता थप्नुहोस्')}
                  </span>
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {byajEntries.slice(0, byajVisibleCount).map((entry) => {
                  const m = calculateByajMetrics(entry);
                  const clean = (entry.borrowerName || '').trim();
                  const parts = clean.split(/[\s.]+/).filter(Boolean);
                  const initials =
                    parts.length >= 2 && /^[a-zA-Z]/.test(parts[0])
                      ? `${parts[0][0]}${parts[1][0]}`.toUpperCase()
                      : /^[a-zA-Z]/.test(clean)
                      ? clean.slice(0, 2).toUpperCase()
                      : parts.length >= 2
                      ? `${parts[0].slice(0, 1)}${parts[1].slice(0, 1)}`
                      : clean.slice(0, 2) || 'NJ';
                  const isExpanded = expandedByajId === entry.id;
                  const entryPhotos = getEntryPhotos(entry);
                  const editCount = entry.editHistory?.length || 0;

                  return (
                    <div
                      key={entry.id}
                      onClick={() => {
                        playTapSound();
                        setExpandedByajId((prev) => (prev === entry.id ? null : entry.id));
                      }}
                      className={`p-3.5 sm:p-4 rounded-2xl space-y-3 cursor-pointer transition-all ${
                        isExpanded
                          ? 'neu-card ring-2 ring-[#2455C5]/35 dark:ring-[#7BA5FF]/35'
                          : entry.isSettled
                          ? 'neu-inset opacity-85'
                          : 'neu-pressable'
                      }`}
                    >
                      {/* Top Header Section: Avatar + Details + Highlight Box */}
                      <div className="flex items-center justify-between gap-2.5">
                        <div className="flex items-center gap-3 min-w-0">
                          {entryPhotos.length > 0 ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setPreviewBillPhoto(entryPhotos[0] || null);
                              }}
                              className="relative w-11 h-11 rounded-xl neu-inset-sm overflow-hidden shrink-0 cursor-pointer hover:opacity-90 transition"
                              title={pick5('View photo', 'फोटो देखें', 'फोटो देखीं', 'फोटो देखू', 'फोटो हेर्नुहोस्')}
                            >
                              <LazyImage
                                src={entryPhotos[0]}
                                alt={translateUserData(entry.borrowerName, language)}
                                className="w-full h-full object-cover"
                              />
                              {entryPhotos.length > 1 && (
                                <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-[#0F172A]/80 text-white text-[9px] font-bold leading-tight tabular-nums">
                                  +{fmtNum(entryPhotos.length - 1)}
                                </span>
                              )}
                            </button>
                          ) : (
                            <div className="w-11 h-11 rounded-xl neu-inset-sm text-[#2455C5] dark:text-[#7BA5FF] font-bold text-sm flex items-center justify-center shrink-0">
                              {initials}
                            </div>
                          )}

                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <h5 className="font-bold text-[#18243A] dark:text-[#EFF4FB] text-sm truncate leading-snug">
                                {translateUserData(entry.borrowerName, language)}
                              </h5>
                              {entry.isSettled && (
                                <span className="text-[10px] font-semibold text-[#027A48] dark:text-[#4ADE80]">
                                  · {pick5('Settled', 'चुकता', 'चुकता', 'चुकता', 'चुक्ता')}
                                </span>
                              )}
                            </div>

                            {entry.phone && (
                              <div className="flex items-center gap-1.5 text-xs text-[#68758A] dark:text-[#94A3B8] mt-0.5 tabular-nums">
                                <Phone className="w-3 h-3 shrink-0" />
                                <span className="truncate">{fmtNum(entry.phone)}</span>
                              </div>
                            )}

                            <div className="flex items-center gap-1.5 text-[11px] text-[#68758A] dark:text-[#94A3B8] mt-0.5 tabular-nums">
                              <Calendar className="w-3 h-3 shrink-0" />
                              <span className="truncate">
                                {formatDateToBS(entry.startDate, language)} · {fmtNum(m.totalDays)} {pick5('days', 'दिन', 'दिन', 'दिन', 'दिन')}
                              </span>
                            </div>

                            {!entry.isSettled && (
                              <div
                                data-testid={`byaj-auto-status-${entry.id}`}
                                className="flex items-center gap-1 text-[10px] font-semibold mt-0.5 text-[#027A48] dark:text-[#4ADE80]"
                              >
                                <Calendar className="w-3 h-3 shrink-0" />
                                <span className="truncate">
                                  {pick5(
                                    'Auto-adds daily by date',
                                    'तारीख के अनुसार रोज़ ऑटो जुड़ेगा',
                                    'तारीख के हिसाब से रोज़ ऑटो जुड़ी',
                                    'तिथि अनुसार दैनिक ऑटो जुड़त',
                                    'मिति अनुसार दैनिक स्वतः थपिन्छ'
                                  )}
                                </span>
                              </div>
                            )}

                            {entry.note && (
                              <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] mt-0.5 truncate">
                                {translateUserData(entry.note, language)}
                              </p>
                            )}

                            {editCount > 0 && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleOpenHistory(entry.id, 'edits');
                                }}
                                className="inline-flex items-center gap-1 mt-1 px-2 py-0.5 rounded-lg bg-[#2455C5]/10 dark:bg-[#7BA5FF]/15 text-[#2455C5] dark:text-[#7BA5FF] text-[10px] font-bold hover:underline cursor-pointer tabular-nums"
                                title={pick5('View edit history', 'संपादन इतिहास देखें', 'एडिट इतिहास देखीं', 'एडिट इतिहास देखू', 'सच्याइएको इतिहास हेर्नुहोस्')}
                              >
                                <Edit3 className="w-2.5 h-2.5 shrink-0" />
                                <span>
                                  {pick5(
                                    `Edited ${fmtNum(editCount)}x · History`,
                                    `${fmtNum(editCount)} बार बदला गया · इतिहास`,
                                    `${fmtNum(editCount)} बेरी बदलल · इतिहास`,
                                    `${fmtNum(editCount)} बेर बदलल · इतिहास`,
                                    `${fmtNum(editCount)} पटक सच्याइएको · इतिहास`
                                  )}
                                </span>
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Top Right Highlight */}
                        <div className="neu-inset-sm rounded-xl px-3 py-2 text-right shrink-0 min-w-[108px]">
                          <span className="text-[10px] font-semibold text-[#B91C1C] dark:text-[#FCA5A5] block">
                            {pick5('Monthly Interest', 'मासिक ब्याज', 'मासिक ब्याज', 'मासिक ब्याज', 'मासिक ब्याज')}
                          </span>
                          <span className="text-base sm:text-lg font-bold text-[#B91C1C] dark:text-[#F87171] block leading-tight mt-0.5 tabular-nums">
                            {fmtCur(m.monthlyInterest)}
                          </span>
                          <span
                            data-testid={`byaj-1day-chip-${entry.id}`}
                            className="text-[10px] font-bold text-[#027A48] dark:text-[#4ADE80] block mt-0.5 tabular-nums"
                          >
                            {pick5('1 Day:', '1 दिन:', '१ दिन:', '१ दिन:', '१ दिन:')} {fmtDailyCur(m.dailyInterest)}
                          </span>
                        </div>
                      </div>

                      {/* Quick Action Strip (Always reachable on card: Collect Money, Add Photo, Share & Bill) */}
                      {!isExpanded && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="grid grid-cols-3 gap-1.5 pt-2 border-t border-[var(--neu-border-subtle)]"
                        >
                          <button
                            type="button"
                            onClick={() => handleOpenPayment(entry.id)}
                            className="neu-btn-blue min-h-[36px] px-2 py-1.5 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <Banknote className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">
                              {pick5('Add Money', 'पैसा जोड़ें', 'पइसा जोड़ीं', 'पैसा जोड़ू', 'पैसा थप्नुहोस्')}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleOpenAddPhotoOnly(entry)}
                            className="neu-btn min-h-[36px] px-2 py-1.5 rounded-xl text-[11px] font-semibold text-[#18243A] dark:text-[#EFF4FB] flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <Camera className="w-3.5 h-3.5 shrink-0 text-[#2455C5] dark:text-[#7BA5FF]" />
                            <span className="truncate">
                              {pick5('Add Photo', 'फोटो जोड़ें', 'फोटो जोड़ीं', 'फोटो जोड़ू', 'फोटो थप्नुहोस्')}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleOpenShareBillOptions(entry)}
                            className="neu-btn min-h-[36px] px-2 py-1.5 rounded-xl text-[11px] font-bold text-[#2455C5] dark:text-[#7BA5FF] flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <Share2 className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">
                              {pick5('Share / Bill', 'शेयर / बिल', 'शेयर / बिल', 'साझा / बिल', 'साझा / बिल')}
                            </span>
                          </button>
                        </div>
                      )}

                      {/* Expanded Full Byaj Account Details */}
                      {isExpanded && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="space-y-3 pt-2.5 border-t border-[var(--neu-border-subtle)] cursor-default"
                        >
                          {/* Principal & Monthly Rate Summary */}
                          <div className="flex items-center justify-between neu-inset-sm rounded-xl px-3 py-2 text-xs tabular-nums">
                            <span className="font-medium text-[#68758A] dark:text-[#94A3B8]">
                              {pick5('Principal:', 'मूलधन राशि:', 'मूलधन रकम:', 'मूलधन राशि:', 'साँवा लगानी:')}{' '}
                              <strong className="font-bold text-[#18243A] dark:text-[#EFF4FB]">{fmtCur(entry.principal)}</strong>
                            </span>
                            <span className="font-medium text-[#68758A] dark:text-[#94A3B8]">
                              {pick5('Rate:', 'ब्याज दर:', 'ब्याज दर:', 'ब्याज दर:', 'ब्याज दर:')}{' '}
                              <strong className="font-bold text-[#18243A] dark:text-[#EFF4FB]">
                                {fmtNum(entry.monthlyRate)}% {pick5('monthly', 'मासिक', 'महीना के', 'मासिक', 'मासिक')}
                              </strong>
                            </span>
                          </div>

                          {/* Middle Financial Row — Includes Explicit 1-Day Interest */}
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 neu-inset-sm rounded-xl p-2.5 text-center">
                            <div className="px-1.5 py-1 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-800/40">
                              <span className="text-[11px] font-semibold text-[#027A48] dark:text-[#4ADE80] block mb-0.5">
                                {pick5('1 Day Interest', '1 दिन का ब्याज', '१ दिन के ब्याज', '१ दिनक ब्याज', '१ दिनको ब्याज')}
                              </span>
                              <span
                                data-testid={`byaj-1day-value-${entry.id}`}
                                className="text-xs sm:text-sm font-bold text-[#027A48] dark:text-[#4ADE80] tabular-nums"
                              >
                                {fmtDailyCur(m.dailyInterest)}
                              </span>
                            </div>

                            <div className="px-1.5 py-1">
                              <span className="text-[11px] font-medium text-[#68758A] dark:text-[#94A3B8] block mb-0.5">
                                {pick5('Monthly', 'मासिक ब्याज', 'महीना ब्याज', 'मासिक ब्याज', 'मासिक ब्याज')}
                              </span>
                              <span className="text-xs sm:text-sm font-bold text-[#18243A] dark:text-[#EFF4FB] tabular-nums">
                                {fmtCur(m.monthlyInterest)}
                              </span>
                            </div>

                            <div className="px-1.5 py-1">
                              <span className="text-[11px] font-medium text-[#68758A] dark:text-[#94A3B8] block mb-0.5">
                                {pick5('Due Interest', 'बकाया ब्याज', 'बाकी ब्याज', 'बाकी ब्याज', 'बाँकी ब्याज')}
                              </span>
                              <span className="text-xs sm:text-sm font-bold text-[#B45309] dark:text-[#FBBF24] tabular-nums">
                                {fmtCur(m.remainingInterest)}
                              </span>
                            </div>

                            <div className="px-1.5 py-1">
                              <span className="text-[11px] font-medium text-[#68758A] dark:text-[#94A3B8] block mb-0.5">
                                {pick5('Receivable', 'कुल देय राशि', 'कुल मिले रकम', 'कुल देय राशि', 'पाउनुपर्ने रकम')}
                              </span>
                              <span className="text-xs sm:text-sm font-bold text-[#2455C5] dark:text-[#7BA5FF] tabular-nums">
                                {fmtCur(m.totalPayable)}
                              </span>
                            </div>
                          </div>

                          {/* Daily Date-Based Automatic Interest Accrual Bar (Always Active, Online & Offline) */}
                          <div
                            data-testid={`byaj-auto-bar-${entry.id}`}
                            className={`rounded-xl px-3 py-2.5 flex items-center justify-between gap-2 border ${
                              entry.isSettled
                                ? 'bg-slate-50/70 dark:bg-slate-900/40 border-[var(--neu-border-subtle)]'
                                : 'bg-emerald-50/75 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/50'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0 flex-1">
                              <Calendar
                                className={`w-4 h-4 shrink-0 ${
                                  entry.isSettled
                                    ? 'text-[#68758A]'
                                    : 'text-[#027A48] dark:text-[#4ADE80]'
                                }`}
                              />
                              <div className="min-w-0">
                                <span className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] block leading-snug">
                                  {entry.isSettled
                                    ? pick5('Settled — daily accrual stopped', 'हिसाब चुकता — दैनिक ब्याज रुक गया', 'चुकता — दैनिक ब्याज रुकल', 'चुकता — दैनिक ब्याज रुकल', 'चुक्ता — दैनिक ब्याज रोकियो')
                                    : pick5(
                                        `Auto-adds ${fmtDailyCur(m.dailyInterest)}/day automatically by date`,
                                        `तारीख के अनुसार रोज़ ${fmtDailyCur(m.dailyInterest)}/दिन अपने आप जुड़ेगा`,
                                        `तारीख के हिसाब से रोज़ ${fmtDailyCur(m.dailyInterest)}/दिन ऑटो जुड़ी`,
                                        `तिथि अनुसार दैनिक ${fmtDailyCur(m.dailyInterest)}/दिन स्वतः जुड़त`,
                                        `मिति अनुसार दैनिक ${fmtDailyCur(m.dailyInterest)}/दिन स्वतः थपिन्छ`
                                      )}
                                </span>
                                {!entry.isSettled && (
                                  <span className="text-[10px] text-[#68758A] dark:text-[#94A3B8] block">
                                    {pick5(
                                      'Updates automatically on every new date (Online & Offline)',
                                      'हर नई तारीख बदलते ही अपने आप जुड़ता है (Online व Offline)',
                                      'हर नया तारीख बदलते ही अपने आप जुड़ेला (Online आ Offline)',
                                      'प्रत्येक नव तिथि पर स्वतः जुड़ैत अछि (Online आ Offline)',
                                      'हरेक नयाँ मितिमा स्वतः थपिन्छ (Online र Offline)'
                                    )}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          {/* Payment History Preview Strip */}
                          {(entry.payments?.length || 0) > 0 && (
                            <div className="flex items-center justify-between neu-inset-sm rounded-xl px-3 py-2 text-xs">
                              <div className="flex items-center gap-1.5 text-[#68758A] dark:text-[#94A3B8] font-medium truncate">
                                <Clock className="w-3.5 h-3.5 text-[#2455C5] dark:text-[#7BA5FF] shrink-0" />
                                <span className="truncate tabular-nums">
                                  {pick5('Payments:', 'भुगतान रिकॉर्ड:', 'भुगतान रिकॉर्ड:', 'भुगतान रिकॉर्ड:', 'भुक्तानी रेकर्ड:')}{' '}
                                  <strong className="font-bold text-[#18243A] dark:text-[#EFF4FB]">
                                    {fmtNum(entry.payments.length)} {pick5('times', 'बार', 'बेरी', 'बेर', 'पटक')}
                                  </strong>{' '}
                                  ({fmtCur((entry.payments || []).reduce((s, p) => s + p.amount, 0))})
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleOpenHistory(entry.id)}
                                className="font-semibold text-[#2455C5] dark:text-[#7BA5FF] hover:underline text-[11px] flex items-center gap-1 shrink-0 cursor-pointer ml-2"
                              >
                                <span>{pick5('View History', 'इतिहास देखें', 'इतिहास देखीं', 'इतिहास देखू', 'इतिहास हेर्नुहोस्')}</span>
                                <ArrowRight className="w-3 h-3" />
                              </button>
                            </div>
                          )}

                          {/* Edit History Preview Strip */}
                          {editCount > 0 && entry.editHistory && (
                            <div className="flex items-center justify-between neu-inset-sm rounded-xl px-3 py-2 text-xs gap-2">
                              <div className="flex items-center gap-1.5 text-[#68758A] dark:text-[#94A3B8] font-medium min-w-0">
                                <Edit3 className="w-3.5 h-3.5 text-[#B45309] dark:text-[#FBBF24] shrink-0" />
                                <span className="truncate tabular-nums">
                                  {pick5('Edited:', 'बदलाव:', 'बदलाव:', 'परिवर्तन:', 'सच्याइएको:')}{' '}
                                  <strong className="font-bold text-[#18243A] dark:text-[#EFF4FB]">
                                    {fmtNum(editCount)} {pick5('times', 'बार', 'बेरी', 'बेर', 'पटक')}
                                  </strong>{' '}
                                  ({entry.editHistory[0].changes.map((c) => getEditFieldLabel(c.field)).join(', ')})
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleOpenHistory(entry.id, 'edits')}
                                className="font-semibold text-[#2455C5] dark:text-[#7BA5FF] hover:underline text-[11px] flex items-center gap-1 shrink-0 cursor-pointer"
                              >
                                <span>{pick5('See Changes', 'बदलाव देखें', 'बदलाव देखीं', 'परिवर्तन देखू', 'विवरण हेर्नुहोस्')}</span>
                                <ArrowRight className="w-3 h-3" />
                              </button>
                            </div>
                          )}

                          {/* Attached Loan & Document Photos Strip */}
                          <div className="neu-inset-sm rounded-xl p-2.5 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB]">
                                <Camera className="w-3.5 h-3.5 text-[#2455C5] dark:text-[#7BA5FF]" />
                                <span>
                                  {pick5(
                                    'Loan & Document Photos',
                                    'ऋण और कागज़ात की फोटो',
                                    'कर्जा आ कागज के फोटो',
                                    'ऋण आ कागजातक फोटो',
                                    'ऋण र कागजातको फोटो'
                                  )}{' '}
                                  ({fmtNum(entryPhotos.length)})
                                </span>
                              </div>
                            </div>
                            {entryPhotos.length > 0 && (
                              <div className="flex items-center gap-2 flex-wrap">
                                {entryPhotos.map((src, idx) => (
                                  <button
                                    key={`${entry.id}-photo-${idx}`}
                                    type="button"
                                    onClick={() => setPreviewBillPhoto(src)}
                                    className="w-14 h-14 rounded-xl neu-card-sm overflow-hidden shrink-0 cursor-pointer hover:opacity-90 transition"
                                    title={pick5('Tap to view photo', 'फोटो बड़ा देखें', 'फोटो बड़ा देखीं', 'फोटो पैघ देखू', 'फोटो ठूलो हेर्नुहोस्')}
                                  >
                                    <LazyImage
                                      src={src}
                                      alt={`${translateUserData(entry.borrowerName, language)} ${idx + 1}`}
                                      className="w-full h-full object-cover"
                                    />
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>

                          {/* Locked Hisab Notice */}
                          <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#68758A] dark:text-[#94A3B8] px-1">
                            <Lock className="w-3 h-3 shrink-0 text-[#2455C5] dark:text-[#7BA5FF]" />
                            <span>
                              {pick5(
                                'Saved hisab is locked — only money payments and new photos can be added.',
                                'सेव हिसाब लॉक है — अब केवल दिया हुआ पैसा और फोटो जोड़ा जा सकता है।',
                                'सेव हिसाब लॉक बा — अब केवल देवल पइसा आ फोटो जोड़ल जा सकेला।',
                                'सेव हिसाब लॉक अछि — आब केवल देल गेल पैसा आ फोटो जोड़ल जा सकैत अछि।',
                                'सुरक्षित हिसाब लक छ — अब बुझाएको रकम र फोटो मात्र थप्न मिल्छ।'
                              )}
                            </span>
                          </div>

                          {/* Action Buttons Row */}
                          <div className="flex items-center gap-2 pt-1 flex-wrap sm:flex-nowrap">
                            <button
                              type="button"
                              onClick={() => handleOpenPayment(entry.id)}
                              className="neu-btn-blue flex-[2] min-w-[100px] min-h-[42px] py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <Banknote className="w-4 h-4 shrink-0" />
                              <span>{pick5('Add Money', 'पैसा जोड़ें', 'पइसा जोड़ीं', 'पैसा जोड़ू', 'पैसा थप्नुहोस्')}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleOpenHistory(entry.id)}
                              className="neu-btn flex-[2] min-w-[90px] min-h-[42px] py-2 px-3 text-[#18243A] dark:text-[#EFF4FB] rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                              title={pick5('View payment history', 'भुगतान इतिहास देखें', 'भुगतान इतिहास देखीं', 'भुगतान इतिहास देखू', 'भुक्तानी इतिहास हेर्नुहोस्')}
                            >
                              <Clock className="w-3.5 h-3.5 shrink-0 text-[#2455C5] dark:text-[#7BA5FF]" />
                              <span className="tabular-nums">
                                {pick5('History', 'इतिहास', 'इतिहास', 'इतिहास', 'इतिहास')} ({fmtNum((entry.payments?.length || 0) + editCount)})
                              </span>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleOpenShareBillOptions(entry)}
                              className="neu-btn flex-[2] min-w-[96px] min-h-[42px] py-2 px-3 text-[#2455C5] dark:text-[#7BA5FF] rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                              title={pick5('Bill Print, A4 Download & Share', 'बिल प्रिंट, A4 डाउनलोड और शेयर', 'बिल प्रिंट, A4 डाउनलोड आ शेयर', 'बिल प्रिंट, A4 डाउनलोड आ साझा', 'बिल प्रिन्ट, A4 डाउनलोड र साझा')}
                            >
                              <Share2 className="w-3.5 h-3.5 shrink-0" />
                              <span>{pick5('Share', 'साझा / बिल', 'शेयर / बिल', 'साझा / बिल', 'साझा / बिल')}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleToggleSettled(entry.id)}
                              className={`w-[42px] h-[42px] rounded-xl flex items-center justify-center shrink-0 cursor-pointer ${
                                entry.isSettled
                                  ? 'bg-[#027A48] dark:bg-[#059669] text-white shadow-sm'
                                  : 'neu-btn text-[#68758A] dark:text-[#94A3B8]'
                              }`}
                              title={pick5('Toggle settled status', 'हिसाब चुकता स्थिति बदलें', 'हिसाब चुकता स्थिति बदलीं', 'हिसाब चुकता स्थिति बदलू', 'हिसाब चुक्ता स्थिति बदल्नुहोस्')}
                            >
                              <CheckCircle2 className="w-4 h-4" />
                            </button>

                            <button
                              type="button"
                              onClick={() => setDeleteByajConfirmId(entry.id)}
                              className="neu-btn w-[42px] h-[42px] rounded-xl text-[#B91C1C] dark:text-[#F87171] flex items-center justify-center shrink-0 cursor-pointer"
                              title={pick5('Delete account', 'खाता हटाएं', 'खाता हटाईं', 'खाता हटाउ', 'मेटाउनुहोस्')}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
                {byajEntries.length > byajVisibleCount && (
                  <div className="flex justify-center pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        playTapSound();
                        setByajVisibleCount((prev) => prev + 20);
                      }}
                      className="neu-btn px-4 py-2 rounded-xl text-xs font-bold text-[#2455C5] dark:text-[#7BA5FF] cursor-pointer min-h-[40px]"
                    >
                      {pick5(
                        `Show More (${byajEntries.length - byajVisibleCount} more)`,
                        `और देखें (${byajEntries.length - byajVisibleCount} शेष)`,
                        `अउर देखीं (${byajEntries.length - byajVisibleCount} बाकी)`,
                        `आओर देखू (${byajEntries.length - byajVisibleCount} शेष)`,
                        `थप हेर्नुहोस् (${fmtNum(byajEntries.length - byajVisibleCount)} बाँकी)`
                      )}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* 4. NOTEBOOK 4: PERSONAL NOTES (OPTIONAL TAB)             */}
      {/* ========================================================= */}
      {activeTab === 'notes' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between px-1">
            <div>
              <h3 className="text-sm font-bold text-[#18243A] dark:text-[#EFF4FB] flex items-center gap-1.5">
                <BookOpen className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF]" />
                <span>{pick5('My Notes', 'मेरे नोट्स', 'हमार नोट्स', 'हमर नोट्स', 'मेरा नोटहरू')}</span>
              </h3>
              <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8]">{t.tapNoteToEdit}</p>
            </div>
            <button
              onClick={handleOpenNewNote}
              className="neu-btn-blue flex items-center gap-1.5 font-bold text-xs py-2 px-3.5 rounded-xl cursor-pointer min-h-[40px]"
            >
              <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
              <span>{t.newNote}</span>
            </button>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-[#68758A] dark:text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={noteSearch}
              onChange={(e) => setNoteSearch(e.target.value)}
              placeholder={t.searchNotes}
              className="neu-inset w-full rounded-xl py-2.5 pl-9 pr-4 text-xs font-medium text-[#18243A] dark:text-[#EFF4FB] placeholder-[#68758A] dark:placeholder-[#94A3B8] outline-none"
            />
          </div>

          {filteredNotes.length === 0 ? (
            <div className="neu-card rounded-2xl p-8 text-center space-y-3.5 my-2">
              <div className="w-12 h-12 mx-auto rounded-2xl neu-inset-sm flex items-center justify-center text-[#2455C5] dark:text-[#7BA5FF]">
                <FileText className="w-6 h-6" />
              </div>
              <div className="space-y-1 max-w-xs mx-auto">
                <h4 className="text-sm font-bold text-[#18243A] dark:text-[#EFF4FB]">{t.noNotesYet}</h4>
                <p className="text-xs text-[#68758A] dark:text-[#94A3B8] leading-relaxed">{t.noNotesDesc}</p>
              </div>
              <button
                onClick={handleOpenNewNote}
                className="neu-btn-blue inline-flex items-center gap-1.5 font-bold text-xs py-2.5 px-5 rounded-xl cursor-pointer min-h-[44px]"
              >
                <Plus className="w-4 h-4 stroke-[2.5]" />
                <span>{t.writeNewNote}</span>
              </button>
            </div>
          ) : (
              <div className="space-y-3">
                {filteredNotes.slice(0, notesVisibleCount).map((note) => (
                <div
                  key={note.id}
                  onClick={() => handleEditNote(note)}
                  className="neu-pressable p-3.5 rounded-2xl cursor-pointer space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <h4 className="font-bold text-[#18243A] dark:text-[#EFF4FB] text-sm">
                      {translateUserData(note.title, language)}
                    </h4>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[11px] text-[#68758A] dark:text-[#94A3B8] font-medium">
                        {translateUserData(note.category, language)}
                      </span>
                      <button
                        onClick={(e) => handleDeleteNote(note.id, e)}
                        className="neu-btn p-1.5 rounded-lg text-[#68758A] dark:text-[#94A3B8] hover:text-[#B91C1C] dark:hover:text-[#F87171] cursor-pointer"
                        aria-label="Delete note"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="flex items-start gap-2.5">
                    {note.photoUrl && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setPreviewBillPhoto(note.photoUrl || null);
                        }}
                        className="w-14 h-14 rounded-xl neu-card-sm overflow-hidden shrink-0 hover:opacity-85 transition cursor-pointer"
                        title={pick5('View photo', 'फोटो देखें', 'फोटो देखीं', 'फोटो देखू', 'फोटो हेर्नुहोस्')}
                      >
                        <LazyImage src={note.photoUrl} alt={note.title || 'Note'} className="w-full h-full object-cover" />
                      </button>
                    )}
                    <p className="text-xs text-[#68758A] dark:text-[#94A3B8] line-clamp-2 leading-relaxed flex-1">
                      {translateUserData(note.content, language)}
                    </p>
                  </div>
                  <div className="text-[10px] text-[#68758A] dark:text-[#94A3B8] font-medium pt-0.5 tabular-nums">
                    {formatDateToBS(note.updatedAt, language)}
                  </div>
                </div>
              ))}
              {filteredNotes.length > notesVisibleCount && (
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      playTapSound();
                      setNotesVisibleCount((prev) => prev + 20);
                    }}
                    className="neu-btn px-4 py-2 rounded-xl text-xs font-bold text-[#2455C5] dark:text-[#7BA5FF] cursor-pointer min-h-[40px]"
                  >
                    {pick5(
                      `Show More (${filteredNotes.length - notesVisibleCount} more)`,
                      `और देखें (${filteredNotes.length - notesVisibleCount} शेष)`,
                      `अउर देखीं (${filteredNotes.length - notesVisibleCount} बाकी)`,
                      `आओर देखू (${filteredNotes.length - notesVisibleCount} शेष)`,
                      `थप हेर्नुहोस् (${fmtNum(filteredNotes.length - notesVisibleCount)} बाँकी)`
                    )}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ========================================================= */}
      {/* MODAL 1: ADD MILK ENTRY                                   */}
      {/* ========================================================= */}
      {isMilkModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/60 p-4">
          <div className="w-full max-w-sm bg-[#EAF0F8] dark:bg-[#151E2E] neu-card rounded-3xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-[var(--neu-border-subtle)] pb-3">
              <div className="flex items-center gap-2">
                <Droplets className="w-5 h-5 text-[#2455C5] dark:text-[#7BA5FF]" />
                <h4 className="font-bold text-sm text-[#18243A] dark:text-[#EFF4FB]">
                  {pick5('Add Milk Entry', 'नया दूध हिसाब लिखें', 'नया दूध हिसाब लिखीं', 'नव दूध हिसाब लिखू', 'नयाँ दुध हिसाब लेख्नुहोस्')}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setIsMilkModalOpen(false)}
                className="neu-btn p-1.5 text-[#68758A] dark:text-[#94A3B8] hover:text-[#18243A] dark:hover:text-[#EFF4FB] rounded-xl cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <NepaliBSDatePicker
                label={pick5('Date (BS):', 'तिथि (वि.सं.):', 'तारीख (वि.सं.):', 'तिथि (वि.सं.):', 'मिति (वि.सं.):')}
                value={milkDate}
                onChange={(iso) => setMilkDate(iso)}
                language={language}
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8] flex items-center gap-1 mb-1">
                  <Sunrise className="w-3.5 h-3.5" />
                  <span>{pick5('Morning (Ltr)', 'सुबह का दूध (लीटर)', 'बिहान के दूध (लीटर)', 'भोरक दूध (लीटर)', 'बिहानको दुध (लिटर)')}</span>
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.1"
                  value={morningLtr}
                  onChange={(e) => {
                    setMorningLtr(e.target.value);
                    setMilkFormError(null);
                  }}
                  placeholder="2.5"
                  className="neu-inset w-full rounded-xl p-2.5 text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] outline-none tabular-nums"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8] flex items-center gap-1 mb-1">
                  <Sunset className="w-3.5 h-3.5" />
                  <span>{pick5('Evening (Ltr)', 'शाम का दूध (लीटर)', 'साँझ के दूध (लीटर)', 'सांझक दूध (लीटर)', 'बेलुकाको दुध (लिटर)')}</span>
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.1"
                  value={eveningLtr}
                  onChange={(e) => {
                    setEveningLtr(e.target.value);
                    setMilkFormError(null);
                  }}
                  placeholder="1.5"
                  className="neu-inset w-full rounded-xl p-2.5 text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] outline-none tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8] block mb-1">
                {pick5('Rate per Liter:', 'दर प्रति लीटर:', 'दर प्रति लीटर:', 'दर प्रति लीटर:', 'दर प्रति लिटर:')}
              </label>
              <input
                type="number"
                inputMode="decimal"
                value={milkRate}
                onChange={(e) => {
                  setMilkRate(e.target.value);
                  setMilkFormError(null);
                }}
                placeholder="70"
                className="neu-inset w-full rounded-xl p-2.5 text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] outline-none tabular-nums"
              />
            </div>

            {/* Calculated Preview */}
            <div className="neu-inset-sm rounded-xl p-3 flex items-center justify-between text-xs tabular-nums">
              <div>
                <span className="text-[10px] text-[#68758A] dark:text-[#94A3B8] font-semibold block">
                  {pick5('Total Milk', 'कुल दूध', 'कुल दूध', 'कुल दूध', 'जम्मा दुध')}
                </span>
                <span className="text-sm font-bold text-[#18243A] dark:text-[#EFF4FB]">
                  {fmtNum(((parseFloat(morningLtr) || 0) + (parseFloat(eveningLtr) || 0)).toFixed(1))}{' '}
                  {pick5('Liters', 'लीटर', 'लीटर', 'लिटर', 'लिटर')}
                </span>
              </div>
              <div className="text-right">
                <span className="text-[10px] text-[#68758A] dark:text-[#94A3B8] font-semibold block">
                  {pick5('Total Amount', 'कुल राशि', 'कुल रकम', 'कुल राशि', 'कुल रकम')}
                </span>
                <span className="text-sm font-bold text-[#2455C5] dark:text-[#7BA5FF]">
                  {fmtCur(
                    ((parseFloat(morningLtr) || 0) + (parseFloat(eveningLtr) || 0)) *
                      (parseFloat(milkRate) || 0)
                  )}
                </span>
              </div>
            </div>

            {milkFormError && (
              <p className="text-xs font-bold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 px-3 py-2 rounded-xl">
                {milkFormError}
              </p>
            )}

            <button
              type="button"
              disabled={isSavingMilk}
              onClick={handleSaveMilkEntry}
              className="neu-btn-blue w-full py-3 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer min-h-[44px] disabled:opacity-60"
            >
              <Save className="w-4 h-4" />
              <span>{pick5('Save Milk Entry', 'दूध हिसाब सुरक्षित करें', 'दूध हिसाब सेव करीं', 'दूध हिसाब सुरक्षित करू', 'दुध हिसाब सुरक्षित गर्नुहोस्')}</span>
            </button>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* MODAL 2: ADD BYAJ (LOAN) ENTRY                            */}
      {/* ========================================================= */}
      {isByajModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/60 p-4">
          <div className="w-full max-w-sm bg-[#EAF0F8] dark:bg-[#151E2E] neu-card rounded-3xl p-5 space-y-3.5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[var(--neu-border-subtle)] pb-3">
              <div className="flex items-center gap-2">
                <Coins className="w-5 h-5 text-[#2455C5] dark:text-[#7BA5FF]" />
                <h4 className="font-bold text-sm text-[#18243A] dark:text-[#EFF4FB]">
                  {pick5('Add New Interest Account', 'नया ब्याज खाता जोड़ें', 'नया ब्याज खाता जोड़ीं', 'नव ब्याज खाता जोड़ू', 'नयाँ ब्याज खाता थप्नुहोस्')}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setIsByajModalOpen(false)}
                className="neu-btn p-1.5 text-[#68758A] dark:text-[#94A3B8] hover:text-[#18243A] dark:hover:text-[#EFF4FB] rounded-xl cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <label className="text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8] block mb-1">
                {pick5('Borrower Name:', 'ऋणी का नाम:', 'ऋणी के नाम:', 'ऋणीक नाम:', 'ऋणीको नाम:')}
              </label>
              <input
                type="text"
                value={borrowerName}
                onChange={(e) => {
                  setBorrowerName(e.target.value);
                  setByajFormError(null);
                }}
                placeholder={pick5('Borrower name', 'ऋणी का नाम', 'ऋणी के नाम', 'ऋणीक नाम', 'ऋणीको नाम')}
                className="neu-inset w-full rounded-xl p-2.5 text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] outline-none"
              />
            </div>

            <div>
              <label className="text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8] block mb-1">
                {pick5('Contact Number:', 'संपर्क नंबर:', 'फोन नंबर:', 'सम्पर्क नम्बर:', 'सम्पर्क नम्बर:')}
              </label>
              <input
                type="tel"
                inputMode="tel"
                value={borrowerPhone}
                onChange={(e) => {
                  setBorrowerPhone(e.target.value);
                  setByajFormError(null);
                }}
                placeholder={pick5('Mobile number', 'मोबाइल नंबर', 'मोबाइल नंबर', 'मोबाइल नम्बर', 'मोबाइल नम्बर')}
                className="neu-inset w-full rounded-xl p-2.5 text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] outline-none tabular-nums"
              />
            </div>

            <div>
              <label className="text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8] block mb-1">
                {pick5('Principal Amount:', 'मूलधन राशि:', 'मूलधन रकम:', 'मूलधन राशि:', 'साँवा रकम:')}
              </label>
              <input
                type="number"
                inputMode="decimal"
                value={principalAmount}
                onChange={(e) => {
                  setPrincipalAmount(e.target.value);
                  setByajFormError(null);
                }}
                placeholder="50000"
                className="neu-inset w-full rounded-xl p-2.5 text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] outline-none tabular-nums"
              />
            </div>

            <div>
              <label className="text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8] block mb-1">
                {pick5('Monthly Interest Rate (%):', 'मासिक ब्याज दर (%):', 'हर महीना ब्याज दर (%):', 'मासिक ब्याज दर (%):', 'मासिक ब्याज दर (%):')}
              </label>
              <div className="flex items-center gap-1.5 mb-2">
                {['1', '1.5', '2', '2.5', '3', '5'].map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => {
                      playTapSound();
                      setMonthlyRatePercent(r);
                      setByajFormError(null);
                    }}
                    className={`flex-1 py-1.5 rounded-xl text-xs font-bold cursor-pointer tabular-nums ${
                      monthlyRatePercent === r
                        ? 'neu-btn-blue'
                        : 'neu-btn text-[#68758A] dark:text-[#94A3B8]'
                    }`}
                  >
                    {r}%
                  </button>
                ))}
              </div>
              <input
                type="number"
                inputMode="decimal"
                step="0.1"
                value={monthlyRatePercent}
                onChange={(e) => {
                  setMonthlyRatePercent(e.target.value);
                  setByajFormError(null);
                }}
                placeholder="2"
                className="neu-inset w-full rounded-xl p-2.5 text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] outline-none tabular-nums"
              />
              <div className="flex items-center justify-between gap-2 text-[10px] mt-1.5 tabular-nums flex-wrap">
                <span className="text-[#68758A] dark:text-[#94A3B8]">
                  {pick5('1 Month Interest:', '1 महीने का ब्याज:', '१ महीना के ब्याज:', '१ माहक ब्याज:', '१ महिनाको ब्याज:')}{' '}
                  <strong>{fmtCur(((parseFloat(principalAmount) || 0) * (parseFloat(monthlyRatePercent) || 0)) / 100)}</strong>
                </span>
                <span className="text-[#027A48] dark:text-[#4ADE80] font-bold">
                  {pick5('1 Day Interest:', '1 दिन का ब्याज:', '१ दिन के ब्याज:', '१ दिनक ब्याज:', '१ दिनको ब्याज:')}{' '}
                  {fmtDailyCur((((parseFloat(principalAmount) || 0) * (parseFloat(monthlyRatePercent) || 0)) / 100) / 30)}/दिन
                </span>
              </div>
            </div>

            <div>
              <NepaliBSDatePicker
                label={pick5('Loan Date (BS Calendar):', 'ऋण लेने की तिथि (वि.सं.):', 'कर्जा लेवे के तारीख (वि.सं.):', 'ऋण लेबाक तिथि (वि.सं.):', 'ऋण लिएको मिति (वि.सं.):')}
                value={startDate}
                onChange={(iso) => setStartDate(iso)}
                language={language}
              />
            </div>

            {/* Automatic Date-Based Daily Interest Info */}
            <div className="neu-inset-sm rounded-2xl p-3 flex items-start gap-2.5">
              <Calendar className="w-4 h-4 shrink-0 mt-0.5 text-[#027A48] dark:text-[#4ADE80]" />
              <div className="space-y-0.5">
                <span className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] block">
                  {pick5(
                    'Automatic daily interest by calendar date',
                    'तारीख के अनुसार रोज़ 1 दिन का ब्याज अपने आप जुड़ेगा',
                    'तारीख के हिसाब से रोज़ १ दिन के ब्याज अपने आप जुड़ी',
                    'तिथि अनुसार दैनिक १ दिनक ब्याज स्वतः जुड़त',
                    'मिति अनुसार दैनिक १ दिनको ब्याज स्वतः थपिन्छ'
                  )}
                </span>
                <span className="text-[11px] text-[#68758A] dark:text-[#94A3B8] block">
                  {pick5(
                    'Updates automatically as soon as the date changes (Online & Offline).',
                    'नई तारीख लगते ही अपने आप पैसा जुड़ जाएगा (Online व Offline)।',
                    'नया तारीख लगते ही अपने आप पैसा जुड़ जाई (Online आ Offline)।',
                    'नव तिथि लगितहि स्वतः पैसा जुड़ि जाएत (Online आ Offline)।',
                    'नयाँ मिति सुरु हुनासाथ स्वतः रकम थपिन्छ (Online र Offline)।'
                  )}
                </span>
              </div>
            </div>

            <div>
              <label className="text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8] block mb-1">
                {pick5('Notes / Collateral:', 'विवरण या गिरवी:', 'विवरण भा गिरवी:', 'विवरण वा धितो:', 'विवरण वा धितो:')}
              </label>
              <input
                type="text"
                value={byajNote}
                onChange={(e) => setByajNote(e.target.value)}
                placeholder={pick5('e.g. Household need or Land security', 'उदा. घरेलू खर्च या ज़मीन गिरवी', 'जइसे घर के खरच भा जमीन गिरवी', 'जेना घरेलू खर्च वा जमीन धितो', 'उदा. घरायसी खर्च वा जग्गा धितो')}
                className="neu-inset w-full rounded-xl p-2.5 text-xs font-medium text-[#18243A] dark:text-[#EFF4FB] outline-none"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-1.5 text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8]">
                  <Camera className="w-3.5 h-3.5 text-[#2455C5] dark:text-[#7BA5FF]" />
                  <span>
                    {pick5(
                      'Loan & Borrower Photos (Multiple allowed):',
                      'फोटो (ऋणी, कागज़ात या नए ऋण की फोटो):',
                      'फोटो (ऋणी, कागज भा नया कर्जा के फोटो):',
                      'फोटो (ऋणी, कागजात वा नव ऋणक फोटो):',
                      'फोटो (ऋणी, कागजात वा थप ऋणको फोटो):'
                    )}
                  </span>
                </label>
                {byajPhotos.length > 0 && (
                  <span className="text-[10px] font-bold text-[#2455C5] dark:text-[#7BA5FF] tabular-nums">
                    {fmtNum(byajPhotos.length)} {pick5('added', 'फोटो', 'फोटो', 'फोटो', 'फोटो')}
                  </span>
                )}
              </div>

              {byajPhotos.length > 0 && (
                <div className="flex items-center gap-2 flex-wrap">
                  {byajPhotos.map((src, idx) => (
                    <div
                      key={`byaj-photo-preview-${idx}`}
                      className="relative w-16 h-16 rounded-xl neu-card-sm overflow-hidden shrink-0"
                    >
                      <img
                        src={src}
                        alt={`Byaj Photo ${idx + 1}`}
                        onClick={() => setPreviewBillPhoto(src)}
                        className="w-full h-full object-cover cursor-pointer"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setByajPhotos((prev) => prev.filter((_, photoIdx) => photoIdx !== idx))
                        }
                        className="absolute top-1 right-1 w-5 h-5 bg-[#B91C1C] text-white rounded-full flex items-center justify-center hover:bg-[#991B1B] cursor-pointer"
                        title={pick5('Remove photo', 'फोटो हटाएं', 'फोटो हटाईं', 'फोटो हटाउ', 'फोटो हटाउनुहोस्')}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-3 gap-2">
                <label className="col-span-2 neu-inset-sm min-h-[64px] border border-dashed border-[#2455C5]/35 dark:border-[#7BA5FF]/35 rounded-xl flex flex-col items-center justify-center p-2 text-center cursor-pointer transition">
                  <div className="flex items-center gap-1 text-[#2455C5] dark:text-[#7BA5FF] mb-0.5">
                    <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                    <Camera className="w-4 h-4" />
                  </div>
                  <span className="text-[11px] font-semibold text-[#18243A] dark:text-[#EFF4FB] leading-tight">
                    {byajPhotos.length > 0
                      ? pick5(
                          'Add Another Photo',
                          'एक और फोटो जोड़ें',
                          'एक अउर फोटो जोड़ीं',
                          'एक आओर फोटो जोड़ू',
                          'थप अर्को फोटो राख्नुहोस्'
                        )
                      : pick5(
                          'Tap to add photo(s)',
                          'फोटो जोड़ने के लिए दबाएं',
                          'फोटो राखे खातिर दबाईं',
                          'फोटो जोड़बाक लेल दबाउ',
                          'फोटो राख्न यहाँ थिच्नुहोस्'
                        )}
                  </span>
                  <span className="text-[10px] text-[#68758A] dark:text-[#94A3B8]">
                    {pick5('Gallery · Multiple', 'गैलरी · एक से अधिक', 'गैलरी · कई गो', 'गैलरी · एक सँ अधिक', 'ग्यालरी · धेरै फोटो')}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={(e) =>
                      compressMultipleImages(e, (urls) =>
                        setByajPhotos((prev) => [...prev, ...urls])
                      )
                    }
                    className="hidden"
                  />
                </label>

                <label className="neu-inset-sm min-h-[64px] border border-dashed border-[#2455C5]/35 dark:border-[#7BA5FF]/35 rounded-xl flex flex-col items-center justify-center p-2 text-center cursor-pointer transition">
                  <Camera className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF] mb-0.5" />
                  <span className="text-[11px] font-semibold text-[#18243A] dark:text-[#EFF4FB] leading-tight">
                    {pick5('Camera', 'कैमरा', 'कैमरा', 'कैमरा', 'क्यामरा')}
                  </span>
                  <span className="text-[10px] text-[#68758A] dark:text-[#94A3B8]">
                    {pick5('Click', 'खींचें', 'खींचीं', 'खींचू', 'खिच्नुहोस्')}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={(e) =>
                      compressMultipleImages(e, (urls) =>
                        setByajPhotos((prev) => [...prev, ...urls])
                      )
                    }
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            {byajFormError && (
              <p className="text-xs font-bold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 px-3 py-2 rounded-xl">
                {byajFormError}
              </p>
            )}

            <button
              type="button"
              disabled={isSavingByaj}
              onClick={handleSaveByajLoan}
              className="neu-btn-blue w-full py-3 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer min-h-[44px] disabled:opacity-60"
            >
              <Save className="w-4 h-4" />
              <span>
                {pick5('Save Interest Account', 'ब्याज खाता सुरक्षित करें', 'ब्याज खाता सेव करीं', 'ब्याज खाता सुरक्षित करू', 'ब्याज खाता सुरक्षित गर्नुहोस्')}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* MODAL 3: RECORD BYAJ PAYMENT                              */}
      {/* ========================================================= */}
      {isByajPaymentModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/60 p-3 sm:p-4 overflow-y-auto">
          <div className="w-full max-w-lg bg-[#EAF0F8] dark:bg-[#151E2E] neu-card rounded-3xl overflow-hidden my-auto max-h-[96vh] flex flex-col">
            {/* 1. Header */}
            <div className="neu-blue-panel px-5 py-3.5 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-white/15 border border-white/20 flex items-center justify-center shrink-0">
                  <Banknote className="w-5 h-5 text-white" />
                </div>
                <div>
                  <h3 className="font-bold text-base text-white leading-tight">
                    {pick5('Payment Collection', 'रकम वसूली / भुगतान', 'रकम वसूली / भुगतान', 'असुली / भुगतान', 'रकम असुली / भुक्तानी')}
                  </h3>
                  <p className="text-xs text-[#DCE6FA]">
                    {pick5('Record interest or principal payment', 'ब्याज या मूलधन भुगतान दर्ज करें', 'ब्याज भा मूलधन भुगतान लिखीं', 'ब्याज वा मूलधन भुगतान दर्ज करू', 'ब्याज वा साँवा भुक्तानी रेकर्ड गर्नुहोस्')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsByajPaymentModalOpen(false)}
                className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition cursor-pointer"
                title={pick5('Close', 'बंद करें', 'बंद करीं', 'बन्द करू', 'बन्द गर्नुहोस्')}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Scrollable Form Body */}
            <div className="p-4 sm:p-5 space-y-3.5 overflow-y-auto flex-1">
              {/* 2. Direction Toggle */}
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setPaymentDirection('received')}
                  className={`p-2.5 rounded-xl font-semibold text-center flex items-center justify-center gap-1.5 cursor-pointer min-h-[44px] ${
                    paymentDirection === 'received'
                      ? 'neu-btn-blue font-bold'
                      : 'neu-btn text-[#68758A] dark:text-[#94A3B8]'
                  }`}
                >
                  <ArrowDownLeft className="w-4 h-4 shrink-0" />
                  <span className="text-xs">{pick5('Received Payment', 'भुगतान प्राप्त हुआ', 'पैसा मिलल', 'भुगतान प्राप्त भेल', 'भुक्तानी पाउनु भयो')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setPaymentDirection('made')}
                  className={`p-2.5 rounded-xl font-semibold text-center flex items-center justify-center gap-1.5 cursor-pointer min-h-[44px] ${
                    paymentDirection === 'made'
                      ? 'neu-btn-blue font-bold'
                      : 'neu-btn text-[#68758A] dark:text-[#94A3B8]'
                  }`}
                >
                  <ArrowUpRight className="w-4 h-4 shrink-0" />
                  <span className="text-xs">{pick5('Make Payment', 'भुगतान किया', 'पैसा देनी', 'भुगतान कएल', 'भुक्तानी गर्नु भयो')}</span>
                </button>
              </div>

              {/* Payment Type (Interest vs Principal) */}
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setPaymentType('interest')}
                  className={`py-2.5 px-3 rounded-xl text-xs font-semibold cursor-pointer ${
                    paymentType === 'interest'
                      ? 'neu-inset-sm text-[#B45309] dark:text-[#FBBF24] font-bold ring-1 ring-[#D97706]/40'
                      : 'neu-btn text-[#68758A] dark:text-[#94A3B8]'
                  }`}
                >
                  {pick5('Interest Payment', 'ब्याज भुगतान', 'ब्याज भुगतान', 'ब्याज भुगतान', 'ब्याज भुक्तानी')}
                </button>
                <button
                  type="button"
                  onClick={() => setPaymentType('principal')}
                  className={`py-2.5 px-3 rounded-xl text-xs font-semibold cursor-pointer ${
                    paymentType === 'principal'
                      ? 'neu-inset-sm text-[#2455C5] dark:text-[#7BA5FF] font-bold ring-1 ring-[#2455C5]/40'
                      : 'neu-btn text-[#68758A] dark:text-[#94A3B8]'
                  }`}
                >
                  {pick5('Principal Returned', 'मूलधन वापसी', 'मूलधन वापसी', 'मूलधन वापसी', 'साँवा फिर्ता')}
                </button>
              </div>

              {/* 3. Row 1: Customer Name & Mobile No */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] mb-1">
                    <User className="w-3.5 h-3.5 text-[#2455C5] dark:text-[#7BA5FF]" />
                    <span>{pick5('Customer Name', 'ग्राहक का नाम', 'ग्राहक के नाम', 'ग्राहकक नाम', 'ग्राहकको नाम')} <span className="text-[#B91C1C]">*</span></span>
                  </label>
                  <div className="relative flex items-center">
                    <div className="absolute left-3 text-[#68758A] dark:text-[#94A3B8] pointer-events-none">
                      <User className="w-4 h-4" />
                    </div>
                    <input
                      type="text"
                      value={paymentCustomerName}
                      readOnly={!!selectedByajId}
                      onChange={(e) => {
                        if (selectedByajId) return;
                        setPaymentCustomerName(e.target.value);
                        setByajPaymentError(null);
                      }}
                      placeholder={pick5('Customer Name', 'ग्राहक का नाम', 'ग्राहक के नाम', 'ग्राहकक नाम', 'ग्राहकको नाम')}
                      className={`neu-inset w-full rounded-xl py-2.5 pl-9 pr-8 text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] outline-none ${
                        selectedByajId ? 'opacity-75 cursor-not-allowed' : ''
                      }`}
                    />
                    <div className="absolute right-3 text-[#68758A] pointer-events-none">
                      {selectedByajId ? <Lock className="w-3.5 h-3.5" /> : <ChevronDown className="w-4 h-4" />}
                    </div>
                  </div>
                </div>

                <div>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] mb-1">
                    <Phone className="w-3.5 h-3.5 text-[#2455C5] dark:text-[#7BA5FF]" />
                    <span>{pick5('Mobile No.', 'मोबाइल नं.', 'मोबाइल नंबर', 'मोबाइल नं.', 'मोबाइल नं.')}</span>
                  </label>
                  <div className="relative flex items-center">
                    <div className="absolute left-3 text-[#68758A] dark:text-[#94A3B8] pointer-events-none">
                      <Smartphone className="w-4 h-4" />
                    </div>
                    <input
                      type="tel"
                      inputMode="tel"
                      value={paymentCustomerPhone}
                      readOnly={!!selectedByajId}
                      onChange={(e) => {
                        if (selectedByajId) return;
                        setPaymentCustomerPhone(e.target.value);
                      }}
                      placeholder={pick5('Mobile number', 'मोबाइल नंबर', 'मोबाइल नंबर', 'मोबाइल नम्बर', 'मोबाइल नम्बर')}
                      className={`neu-inset w-full rounded-xl py-2.5 pl-9 pr-3 text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] outline-none tabular-nums ${
                        selectedByajId ? 'opacity-75 cursor-not-allowed' : ''
                      }`}
                    />
                  </div>
                </div>
              </div>

              {/* 4. Row 2: Payment Date & Amount */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] mb-1">
                    <Calendar className="w-3.5 h-3.5 text-[#2455C5] dark:text-[#7BA5FF]" />
                    <span>{pick5('Payment Date', 'भुगतान तिथि', 'भुगतान के तारीख', 'भुगतान तिथि', 'भुक्तानी मिति')} <span className="text-[#B91C1C]">*</span></span>
                  </label>
                  <div className="flex items-center gap-1.5">
                    <div
                      onClick={() => setIsPaymentDatePickerOpen(true)}
                      className="neu-inset flex-1 rounded-xl py-2.5 px-3 text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] truncate cursor-pointer tabular-nums"
                      title={pick5('Click to open calendar', 'कैलेंडर खोलने के लिए क्लिक करें', 'कैलेंडर खोले खातिर दबाईं', 'कैलेन्डर खोलबाक लेल क्लिक करू', 'पात्रो खोल्न क्लिक गर्नुहोस्')}
                    >
                      {formatBSWithAD(paymentDateIso)}
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsPaymentDatePickerOpen(true)}
                      className="neu-btn-blue w-10 h-10 rounded-xl flex items-center justify-center shrink-0 cursor-pointer"
                      title={pick5('Open Calendar', 'कैलेंडर खोलें', 'कैलेंडर खोलीं', 'कैलेन्डर खोलू', 'पात्रो खोल्नुहोस्')}
                    >
                      <Calendar className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] mb-1">
                    <DollarSign className="w-3.5 h-3.5 text-[#2455C5] dark:text-[#7BA5FF]" />
                    <span>{pick5('Amount', 'राशि', 'केतना रकम?', 'राशि', 'कति रकम ?')} <span className="text-[#B91C1C]">*</span></span>
                  </label>
                  <div className="neu-inset relative flex items-center rounded-xl px-3 py-2 ring-1 ring-[#2455C5]/30">
                    <span className="text-sm font-bold text-[#2455C5] dark:text-[#7BA5FF] mr-2">{currency === 'NPR' ? 'रु' : '₹'}</span>
                    <input
                      type="number"
                      inputMode="decimal"
                      value={paymentAmount}
                      onChange={(e) => {
                        setPaymentAmount(e.target.value);
                        setByajPaymentError(null);
                      }}
                      placeholder="10000"
                      className="w-full bg-transparent font-bold text-base text-[#18243A] dark:text-[#EFF4FB] outline-none tabular-nums"
                    />
                  </div>
                </div>
              </div>

              {/* 5. Row 3: Payment Method */}
              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] mb-1.5">
                  <Receipt className="w-3.5 h-3.5 text-[#2455C5] dark:text-[#7BA5FF]" />
                  <span>{pick5('Payment Method', 'भुगतान माध्यम', 'भुगतान के तरीका', 'भुगतान माध्यम', 'भुक्तानी विधि')}</span>
                </label>
                <div className="grid grid-cols-5 gap-2">
                  {/* Cash */}
                  <button
                    type="button"
                    onClick={() => setPaymentMethod('cash')}
                    className={`relative py-2 px-1 rounded-xl text-center flex flex-col items-center justify-center cursor-pointer min-h-[54px] ${
                      paymentMethod === 'cash'
                        ? 'neu-btn-blue'
                        : 'neu-btn text-[#18243A] dark:text-[#EFF4FB]'
                    }`}
                  >
                    <Banknote className={`w-4 h-4 mb-0.5 ${paymentMethod === 'cash' ? 'text-white' : 'text-[#2455C5] dark:text-[#7BA5FF]'}`} />
                    <span className="text-[11px] font-bold leading-tight">
                      {pick5('Cash', 'नकद', 'नगद', 'नगद', 'नगद')}
                    </span>
                  </button>

                  {/* Bank */}
                  <button
                    type="button"
                    onClick={() => setPaymentMethod('bank')}
                    className={`relative py-2 px-1 rounded-xl text-center flex flex-col items-center justify-center cursor-pointer min-h-[54px] ${
                      paymentMethod === 'bank'
                        ? 'neu-btn-blue'
                        : 'neu-btn text-[#18243A] dark:text-[#EFF4FB]'
                    }`}
                  >
                    <Building2 className={`w-4 h-4 mb-0.5 ${paymentMethod === 'bank' ? 'text-white' : 'text-[#2455C5] dark:text-[#7BA5FF]'}`} />
                    <span className="text-[11px] font-bold leading-tight">
                      {pick5('Bank', 'बैंक', 'बैंक', 'बैंक', 'बैंक')}
                    </span>
                  </button>

                  {/* eSewa */}
                  <button
                    type="button"
                    onClick={() => setPaymentMethod('esewa')}
                    className={`relative py-2 px-1 rounded-xl text-center flex flex-col items-center justify-center cursor-pointer min-h-[54px] ${
                      paymentMethod === 'esewa'
                        ? 'neu-btn-blue'
                        : 'neu-btn text-[#18243A] dark:text-[#EFF4FB]'
                    }`}
                  >
                    <div className="w-4 h-4 rounded bg-[#4D9E38] text-white flex items-center justify-center text-[10px] font-bold mb-0.5">
                      e
                    </div>
                    <span className="text-[11px] font-bold leading-tight">eSewa</span>
                  </button>

                  {/* Khalti */}
                  <button
                    type="button"
                    onClick={() => setPaymentMethod('khalti')}
                    className={`relative py-2 px-1 rounded-xl text-center flex flex-col items-center justify-center cursor-pointer min-h-[54px] ${
                      paymentMethod === 'khalti'
                        ? 'neu-btn-blue'
                        : 'neu-btn text-[#18243A] dark:text-[#EFF4FB]'
                    }`}
                  >
                    <div className="w-4 h-4 rounded bg-[#4A3B7C] text-white flex items-center justify-center text-[10px] font-bold mb-0.5">
                      K
                    </div>
                    <span className="text-[11px] font-bold leading-tight">Khalti</span>
                  </button>

                  {/* QR */}
                  <button
                    type="button"
                    onClick={() => setPaymentMethod('qr')}
                    className={`relative py-2 px-1 rounded-xl text-center flex flex-col items-center justify-center cursor-pointer min-h-[54px] ${
                      paymentMethod === 'qr'
                        ? 'neu-btn-blue'
                        : 'neu-btn text-[#18243A] dark:text-[#EFF4FB]'
                    }`}
                  >
                    <QrCode className={`w-4 h-4 mb-0.5 ${paymentMethod === 'qr' ? 'text-white' : 'text-[#2455C5] dark:text-[#7BA5FF]'}`} />
                    <span className="text-[11px] font-bold leading-tight">QR</span>
                  </button>
                </div>
              </div>

              {/* 6. Row 4: Photo Upload & Remarks */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] mb-1">
                    <Camera className="w-3.5 h-3.5 text-[#2455C5] dark:text-[#7BA5FF]" />
                    <span>{pick5('Upload Photo', 'फोटो अपलोड करें', 'फोटो अपलोड करीं', 'फोटो अपलोड करू', 'फोटो अपलोड गर्नुहोस्')}</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <label className="neu-inset-sm flex-1 min-h-[76px] border border-dashed border-[#2455C5]/35 dark:border-[#7BA5FF]/35 rounded-xl flex flex-col items-center justify-center p-2 text-center cursor-pointer transition">
                      <Camera className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF] mb-1" />
                      <span className="text-[11px] font-semibold text-[#18243A] dark:text-[#EFF4FB] leading-tight">
                        {pick5('Tap here to select photo', 'फोटो चुनने के लिए क्लिक करें', 'फोटो चुने खातिर दबाईं', 'फोटो चुनबाक लेल क्लिक करू', 'यहाँ क्लिक गरेर फोटो छान्नुहोस्')}
                      </span>
                      <span className="text-[10px] text-[#68758A] dark:text-[#94A3B8]">JPG / PNG</span>
                      <input type="file" accept="image/*" onChange={handlePhotoUpload} className="hidden" />
                    </label>

                    {paymentBillPhoto && (
                      <div className="relative w-20 h-[76px] rounded-xl neu-card-sm overflow-hidden shrink-0">
                        <LazyImage src={paymentBillPhoto} alt="Bill Preview" className="w-full h-full object-cover" />
                        <button
                          type="button"
                          onClick={() => setPaymentBillPhoto('')}
                          className="absolute top-1 right-1 w-5 h-5 bg-[#B91C1C] text-white rounded-full flex items-center justify-center hover:bg-[#991B1B] cursor-pointer"
                          title={pick5('Remove photo', 'फोटो हटाएं', 'फोटो हटाईं', 'फोटो हटाउ', 'फोटो हटाउनुहोस्')}
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <div>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] mb-1">
                    <Edit3 className="w-3.5 h-3.5 text-[#2455C5] dark:text-[#7BA5FF]" />
                    <span>{pick5('Remarks', 'टिप्पणी / विवरण', 'विवरण / नोट', 'टिप्पणी / विवरण', 'कैफियत')}</span>
                  </label>
                  <div className="h-[76px] flex items-center">
                    <input
                      type="text"
                      value={paymentNoteText}
                      onChange={(e) => setPaymentNoteText(e.target.value)}
                      placeholder={pick5('Loan installment payment', 'ऋण किस्त का भुगतान', 'कर्जा किस्त के भुगतान', 'ऋण किस्तक भुगतान', 'कर्जा किस्ताको भुक्तानी')}
                      className="neu-inset w-full h-full rounded-xl p-3 text-xs font-medium text-[#18243A] dark:text-[#EFF4FB] outline-none"
                    />
                  </div>
                </div>
              </div>

              {byajPaymentError && (
                <p className="text-xs font-bold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 px-3 py-2 rounded-xl">
                  {byajPaymentError}
                </p>
              )}

              {/* 9. Action Buttons */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={handleResetPaymentForm}
                  className="neu-btn py-2.5 px-4 text-[#18243A] dark:text-[#EFF4FB] rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer min-h-[44px]"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>{pick5('Reset', 'रीसेट करें', 'रीसेट करीं', 'रीसेट करू', 'रिसेट गर्नुहोस्')}</span>
                </button>

                <button
                  type="button"
                  disabled={isSavingByajPayment}
                  onClick={handleSavePayment}
                  className="neu-btn-blue py-2.5 px-4 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer min-h-[44px] disabled:opacity-60"
                >
                  <Check className="w-4 h-4 stroke-[2.5]" />
                  <span>{pick5('Save Record', 'रिकॉर्ड सुरक्षित करें', 'रिकॉर्ड सेव करीं', 'रिकॉर्ड सुरक्षित करू', 'रेकर्ड सुरक्षित गर्नुहोस्')}</span>
                </button>
              </div>
            </div>

            {/* BS Date Picker Modal for Payment Date */}
            {isPaymentDatePickerOpen && (
              <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#0F172A]/60 p-3">
                <div className="bg-[#EAF0F8] dark:bg-[#151E2E] neu-card rounded-3xl p-4 max-h-[95vh] overflow-y-auto w-full max-w-sm">
                  <div className="flex items-center justify-between pb-2 mb-2 border-b border-[var(--neu-border-subtle)]">
                    <h4 className="font-bold text-sm text-[#18243A] dark:text-[#EFF4FB]">
                      {calendarSystem === 'ad'
                        ? pick5('Select Payment Date (AD)', 'भुगतान तिथि चुनें (AD)', 'भुगतान के तारीख चुनीं (AD)', 'भुगतान तिथि चुनू (AD)', 'भुक्तानी मिति छान्नुहोस् (AD)')
                        : pick5('Select Payment Date (BS)', 'भुगतान तिथि चुनें (वि.सं.)', 'भुगतान के तारीख चुनीं (वि.सं.)', 'भुगतान तिथि चुनू (वि.सं.)', 'भुक्तानी मिति छान्नुहोस् (वि.सं.)')}
                    </h4>
                    <button
                      type="button"
                      onClick={() => setIsPaymentDatePickerOpen(false)}
                      className="neu-btn p-1.5 text-[#68758A] hover:text-[#18243A] dark:hover:text-[#EFF4FB] rounded-xl cursor-pointer"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>
                  <NepaliBSDatePicker
                    inline
                    language={language}
                    value={paymentDateIso}
                    onChange={(iso) => {
                      setPaymentDateIso(iso);
                      setIsPaymentDatePickerOpen(false);
                    }}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* MODAL 3B: BYAJ PAYMENT HISTORY                            */}
      {/* ========================================================= */}
      {isByajHistoryModalOpen && (() => {
        const targetEntry = historyByajId ? byajEntries.find((e) => e.id === historyByajId) : null;

        let paymentList: { entry: ByajLedgerEntry; payment: ByajPayment }[] = [];
        let editLogList: { entry: ByajLedgerEntry; log: ByajEditLog }[] = [];
        if (targetEntry) {
          paymentList = (targetEntry.payments || []).map((p) => ({ entry: targetEntry, payment: p }));
          editLogList = (targetEntry.editHistory || []).map((log) => ({ entry: targetEntry, log }));
        } else {
          byajEntries.forEach((entry) => {
            (entry.payments || []).forEach((p) => {
              paymentList.push({ entry, payment: p });
            });
            (entry.editHistory || []).forEach((log) => {
              editLogList.push({ entry, log });
            });
          });
        }

        editLogList.sort((a, b) => (b.log.editedAt || 0) - (a.log.editedAt || 0));

        type TimelineItem =
          | { kind: 'payment'; sortTs: number; entry: ByajLedgerEntry; payment: ByajPayment }
          | { kind: 'edit'; sortTs: number; entry: ByajLedgerEntry; log: ByajEditLog };

        const timelineItems: TimelineItem[] = [];
        if (historyFilterType === 'all' || historyFilterType === 'interest' || historyFilterType === 'principal') {
          paymentList
            .filter(({ payment }) => {
              if (historyFilterType === 'interest') return payment.type === 'interest';
              if (historyFilterType === 'principal') return payment.type === 'principal';
              return true;
            })
            .forEach(({ entry, payment }) => {
              timelineItems.push({
                kind: 'payment',
                sortTs: getPaymentSortTimestamp(payment),
                entry,
                payment,
              });
            });
        }
        if (historyFilterType === 'all' || historyFilterType === 'edits') {
          editLogList.forEach(({ entry, log }) => {
            timelineItems.push({
              kind: 'edit',
              sortTs: log.editedAt || 0,
              entry,
              log,
            });
          });
        }
        timelineItems.sort((a, b) => b.sortTs - a.sortTs);

        const totalInterestPaid = paymentList
          .filter(({ payment }) => payment.type === 'interest')
          .reduce((sum, { payment }) => sum + payment.amount, 0);

        const totalPrincipalPaid = paymentList
          .filter(({ payment }) => payment.type === 'principal')
          .reduce((sum, { payment }) => sum + payment.amount, 0);

        const totalPaidAll = totalInterestPaid + totalPrincipalPaid;
        const metrics = targetEntry ? calculateByajMetrics(targetEntry) : null;

        const methodLabel = (m?: string) => {
          switch ((m || 'cash').toLowerCase()) {
            case 'bank':
              return pick5('Bank', 'बैंक', 'बैंक', 'बैंक', 'बैंक');
            case 'esewa':
              return 'eSewa';
            case 'khalti':
              return 'Khalti';
            case 'qr':
              return 'QR';
            default:
              return pick5('Cash', 'नकद', 'नगद', 'नगद', 'नगद');
          }
        };

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/60 p-3 sm:p-4 overflow-y-auto">
            <div className="w-full max-w-xl bg-[#EAF0F8] dark:bg-[#151E2E] neu-card rounded-3xl overflow-hidden my-auto max-h-[96vh] flex flex-col">
              {/* Header */}
              <div className="neu-blue-panel px-5 py-3.5 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-white/15 border border-white/20 flex items-center justify-center shrink-0">
                    <Receipt className="w-5 h-5 text-white" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-bold text-base text-white leading-tight truncate">
                      {targetEntry
                        ? `${translateUserData(targetEntry.borrowerName, language)} - ${pick5('Account History', 'खाता इतिहास', 'खाता इतिहास', 'खाता इतिहास', 'खाता इतिहास')}`
                        : pick5('All Payments & Edit History', 'सभी भुगतान व संपादन इतिहास', 'सब भुगतान आ एडिट इतिहास', 'सभ भुगतान आ एडिट इतिहास', 'सबै भुक्तानी तथा सच्याइएको इतिहास')}
                    </h3>
                    <p className="text-xs text-[#DCE6FA] truncate tabular-nums">
                      {targetEntry
                        ? `${targetEntry.phone || pick5('No phone', 'नंबर नहीं', 'नंबर नइखे', 'नम्बर नहि', 'नम्बर नभएको')} · ${pick5('Loan Date:', 'ऋण तिथि:', 'कर्जा तारीख:', 'ऋण तिथि:', 'ऋण मिति:')} ${formatDateToBS(targetEntry.startDate, language)}`
                        : pick5(
                            `Payments & edits across ${fmtNum(byajEntries.length)} accounts`,
                            `कुल ${fmtNum(byajEntries.length)} खातों का भुगतान और बदलाव विवरण`,
                            `कुल ${fmtNum(byajEntries.length)} खाता के भुगतान आ बदलाव विवरण`,
                            `कुल ${fmtNum(byajEntries.length)} खाताक भुगतान आ परिवर्तन विवरण`,
                            `कुल ${fmtNum(byajEntries.length)} खाताहरूका भुक्तानी र सच्याइएको विवरण`
                          )}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setIsByajHistoryModalOpen(false)}
                  className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition cursor-pointer shrink-0 ml-2"
                  title={pick5('Close', 'बंद करें', 'बंद करीं', 'बन्द करू', 'बन्द गर्नुहोस्')}
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Scrollable Body */}
              <div className="p-4 sm:p-5 space-y-3.5 overflow-y-auto flex-1">
                {/* Borrower Selector */}
                <div className="flex items-center gap-2 neu-inset p-2 rounded-2xl">
                  <span className="text-xs font-semibold text-[#68758A] dark:text-[#94A3B8] whitespace-nowrap pl-1">
                    {pick5('Borrower:', 'ऋणी चुनें:', 'ऋणी चुनीं:', 'ऋणी चुनू:', 'ऋणी छान्नुहोस्:')}
                  </span>
                  <select
                    value={historyByajId || 'all'}
                    onChange={(e) => {
                      playTapSound();
                      setHistoryByajId(e.target.value === 'all' ? null : e.target.value);
                    }}
                    className="neu-card-sm flex-1 rounded-xl px-2.5 py-2 text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] outline-none cursor-pointer"
                  >
                    <option value="all">
                      {pick5('All Borrowers', 'सभी ऋणी', 'सब ऋणी', 'सभ ऋणी', 'सबै ऋणीहरू')} ({fmtNum(byajEntries.length)})
                    </option>
                    {byajEntries.map((e) => {
                      const editsLen = e.editHistory?.length || 0;
                      const payLen = e.payments?.length || 0;
                      return (
                        <option key={e.id} value={e.id}>
                          {translateUserData(e.borrowerName, language)} ({fmtNum(payLen)}{' '}
                          {pick5('payments', 'भुगतान', 'भुगतान', 'भुगतान', 'भुक्तानी')}
                          {editsLen > 0
                            ? `, ${fmtNum(editsLen)} ${pick5('edits', 'बदलाव', 'एडिट', 'एडिट', 'सच्याइएको')}`
                            : ''}
                          )
                        </option>
                      );
                    })}
                  </select>
                </div>

                {/* Summary Metrics Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center tabular-nums">
                  <div className="neu-card-sm rounded-xl p-2.5">
                    <span className="text-[10px] font-semibold text-[#B45309] dark:text-[#FBBF24] block">
                      {pick5('Interest Collected', 'कुल वसूल ब्याज', 'कुल मिलल ब्याज', 'कुल असुल ब्याज', 'जम्मा असुल ब्याज')}
                    </span>
                    <span className="text-sm font-bold text-[#18243A] dark:text-[#EFF4FB] block mt-0.5">
                      {fmtCur(totalInterestPaid)}
                    </span>
                  </div>

                  <div className="neu-card-sm rounded-xl p-2.5">
                    <span className="text-[10px] font-semibold text-[#68758A] dark:text-[#94A3B8] block">
                      {pick5('Principal Returned', 'कुल वापस मूलधन', 'कुल वापस मूलधन', 'कुल वापस मूलधन', 'जम्मा फिर्ता साँवा')}
                    </span>
                    <span className="text-sm font-bold text-[#18243A] dark:text-[#EFF4FB] block mt-0.5">
                      {fmtCur(totalPrincipalPaid)}
                    </span>
                  </div>

                  <div className="neu-card-sm rounded-xl p-2.5">
                    <span className="text-[10px] font-semibold text-[#2455C5] dark:text-[#7BA5FF] block">
                      {pick5('Total Received', 'कुल प्राप्त राशि', 'कुल मिलल रकम', 'कुल प्राप्त राशि', 'कुल प्राप्त रकम')}
                    </span>
                    <span className="text-sm font-bold text-[#2455C5] dark:text-[#7BA5FF] block mt-0.5">
                      {fmtCur(totalPaidAll)}
                    </span>
                  </div>

                  <div className="neu-card-sm rounded-xl p-2.5">
                    <span className="text-[10px] font-semibold text-[#B91C1C] dark:text-[#FCA5A5] block">
                      {targetEntry
                        ? pick5('Remaining Payable', 'शेष चुकता राशि', 'बाकी चुकता रकम', 'बाकी चुकता राशि', 'बाँकी चुक्ता गर्नुपर्ने')
                        : pick5('Total Payments', 'कुल भुगतान संख्या', 'कुल भुगतान संख्या', 'कुल भुगतान संख्या', 'जम्मा भुक्तानी संख्या')}
                    </span>
                    <span className="text-sm font-bold text-[#B91C1C] dark:text-[#F87171] block mt-0.5">
                      {targetEntry && metrics
                        ? fmtCur(metrics.totalPayable)
                        : `${fmtNum(paymentList.length)} ${pick5('times', 'बार', 'बेरी', 'बेर', 'पटक')}`}
                    </span>
                  </div>
                </div>

                {/* Filter Tabs */}
                <div className="flex items-center gap-1.5 border-b border-[var(--neu-border-subtle)] pb-2.5 overflow-x-auto scrollbar-none">
                  <button
                    type="button"
                    onClick={() => {
                      playTapSound();
                      setHistoryFilterType('all');
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer whitespace-nowrap tabular-nums ${
                      historyFilterType === 'all'
                        ? 'neu-btn-blue'
                        : 'neu-btn text-[#68758A] dark:text-[#94A3B8]'
                    }`}
                  >
                    {pick5('All', 'सभी', 'सब', 'सभ', 'सबै')} ({fmtNum(paymentList.length + editLogList.length)})
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      playTapSound();
                      setHistoryFilterType('edits');
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer whitespace-nowrap tabular-nums flex items-center gap-1 ${
                      historyFilterType === 'edits'
                        ? 'neu-btn-blue'
                        : 'neu-btn text-[#68758A] dark:text-[#94A3B8]'
                    }`}
                  >
                    <Edit3 className="w-3 h-3" />
                    <span>
                      {pick5('Edit History', 'संपादन इतिहास', 'एडिट इतिहास', 'एडिट इतिहास', 'सच्याइएको इतिहास')} ({fmtNum(editLogList.length)})
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      playTapSound();
                      setHistoryFilterType('interest');
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer whitespace-nowrap tabular-nums ${
                      historyFilterType === 'interest'
                        ? 'neu-btn-blue'
                        : 'neu-btn text-[#68758A] dark:text-[#94A3B8]'
                    }`}
                  >
                    {pick5('Interest Paid', 'ब्याज भुगतान', 'ब्याज भुगतान', 'ब्याज भुगतान', 'ब्याज भुक्तानी')} (
                    {fmtNum(paymentList.filter(({ payment }) => payment.type === 'interest').length)})
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      playTapSound();
                      setHistoryFilterType('principal');
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer whitespace-nowrap tabular-nums ${
                      historyFilterType === 'principal'
                        ? 'neu-btn-blue'
                        : 'neu-btn text-[#68758A] dark:text-[#94A3B8]'
                    }`}
                  >
                    {pick5('Principal Returned', 'मूलधन वापसी', 'मूलधन वापसी', 'मूलधन वापसी', 'साँवा फिर्ता')} (
                    {fmtNum(paymentList.filter(({ payment }) => payment.type === 'principal').length)})
                  </button>
                </div>

                {/* History Timeline List (Payments & Edits) */}
                {timelineItems.length === 0 ? (
                  <div className="py-10 text-center space-y-3 neu-inset rounded-2xl">
                    <div className="w-12 h-12 mx-auto rounded-2xl neu-card-sm flex items-center justify-center text-[#68758A] dark:text-[#94A3B8]">
                      <Inbox className="w-6 h-6" />
                    </div>
                    <div className="px-4">
                      <h5 className="text-sm font-bold text-[#18243A] dark:text-[#EFF4FB]">
                        {historyFilterType === 'edits'
                          ? pick5('No Edits Recorded Yet', 'अभी तक कोई बदलाव नहीं हुआ', 'अभी तक कवनो बदलाव नइखे भइल', 'अखन धरि कोनो परिवर्तन नहि भेल', 'अहिलेसम्म कुनै सच्याइएको रेकर्ड छैन')
                          : pick5('No History Records', 'कोई इतिहास रिकॉर्ड नहीं', 'कवनो इतिहास रिकॉर्ड नइखे', 'कोनो इतिहास रिकॉर्ड नहि अछि', 'कुनै इतिहास रेकर्ड छैन')}
                      </h5>
                      <p className="text-xs text-[#68758A] dark:text-[#94A3B8] mt-0.5">
                        {historyFilterType === 'edits'
                          ? pick5(
                              'Every time you edit this account, what was changed and when will appear here.',
                              'जब भी आप इस हिसाब को एडिट करेंगे, क्या-क्या बदला गया वह सब यहाँ दिखेगा।',
                              'जब भी रउआ ई हिसाब के एडिट करब, का-का बदलल सब एहिजा देखाई।',
                              'जखन अहाँ ई हिसाब केँ एडिट करब, की-की बदलल से सभ एतय देखायत।',
                              'जब तपाईं यो हिसाब सच्याउनुहुन्छ, के-के बदलियो सबै यहाँ देखिनेछ।'
                            )
                          : targetEntry
                          ? pick5(
                              `${translateUserData(targetEntry.borrowerName, language)} has no payments or edits yet.`,
                              `${translateUserData(targetEntry.borrowerName, language)} में अभी तक कोई भुगतान या बदलाव नहीं है।`,
                              `${translateUserData(targetEntry.borrowerName, language)} में अभी तक कवनो भुगतान भा बदलाव नइखे।`,
                              `${translateUserData(targetEntry.borrowerName, language)} मे अखन धरि कोनो भुगतान वा परिवर्तन नहि अछि।`,
                              `${translateUserData(targetEntry.borrowerName, language)} मा अहिलेसम्म कुनै भुक्तानी वा सच्याइएको रेकर्ड छैन।`
                            )
                          : pick5(
                              'No records found in the selected filter.',
                              'चुनी गई श्रेणी में कोई रिकॉर्ड नहीं मिला।',
                              'चुनल तरीका में कवनो रिकॉर्ड ना मिलल।',
                              'चुनल प्रकार मे कोनो रिकॉर्ड नहि भेटल।',
                              'छानिएको प्रकारमा कुनै रेकर्ड फेला परेन।'
                            )}
                      </p>
                    </div>
                    {targetEntry && historyFilterType !== 'edits' && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsByajHistoryModalOpen(false);
                          handleOpenPayment(targetEntry.id);
                        }}
                        className="neu-btn-blue inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold cursor-pointer min-h-[40px]"
                      >
                        <Plus className="w-4 h-4" />
                        <span>
                          {pick5('Collect Payment Here', 'इस खाते में भुगतान जोड़ें', 'एह खाता में वसूली जोड़ीं', 'एहि खाता मे असुली जोड़ू', 'यस खातामा भुक्तानी असुल गर्नुहोस्')}
                        </span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {timelineItems.map((item) => {
                      if (item.kind === 'edit') {
                        const { entry, log } = item;
                        return (
                          <div
                            key={log.id}
                            className="neu-card-sm rounded-2xl p-3.5 space-y-2.5 border border-amber-300/60 dark:border-amber-700/40"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                {!targetEntry && (
                                  <span className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] block mb-0.5 truncate">
                                    {translateUserData(entry.borrowerName, language)}
                                  </span>
                                )}
                                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#68758A] dark:text-[#94A3B8] tabular-nums">
                                  <Clock className="w-3.5 h-3.5 text-[#B45309] dark:text-[#FBBF24] shrink-0" />
                                  <span>{formatEditTimestamp(log.editedAt)}</span>
                                </div>
                              </div>

                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-100/90 dark:bg-amber-900/40 text-[#B45309] dark:text-[#FBBF24] text-[10px] font-bold shrink-0">
                                <Edit3 className="w-3 h-3" />
                                <span>
                                  {pick5('Account Edited', 'हिसाब संपादित', 'हिसाब एडिट भइल', 'हिसाब संपादित', 'हिसाब सच्याइयो')}
                                </span>
                              </span>
                            </div>

                            <div className="space-y-1.5 pt-1 border-t border-[var(--neu-border-subtle)]">
                              {log.changes.map((chg, idx) => {
                                const oldFormatted = formatEditFieldValue(chg.field, chg.oldValue);
                                const newFormatted = formatEditFieldValue(chg.field, chg.newValue);
                                const photoDiff =
                                  chg.field === 'photos'
                                    ? (parseInt(chg.newValue, 10) || 0) - (parseInt(chg.oldValue, 10) || 0)
                                    : 0;

                                return (
                                  <div
                                    key={`${log.id}-chg-${idx}`}
                                    className="neu-inset-sm rounded-xl px-2.5 py-2 text-[11px] flex flex-wrap items-center justify-between gap-1.5"
                                  >
                                    <span className="font-bold text-[#18243A] dark:text-[#EFF4FB]">
                                      {getEditFieldLabel(chg.field)}
                                    </span>
                                    <div className="flex items-center gap-1.5 flex-wrap tabular-nums">
                                      <span className="text-[#68758A] dark:text-[#94A3B8] line-through">
                                        {oldFormatted}
                                      </span>
                                      <ArrowRight className="w-3 h-3 text-[#2455C5] dark:text-[#7BA5FF] shrink-0" />
                                      <span className="font-bold text-[#2455C5] dark:text-[#7BA5FF]">
                                        {newFormatted}
                                      </span>
                                      {chg.field === 'photos' && photoDiff !== 0 && (
                                        <span
                                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                            photoDiff > 0
                                              ? 'bg-emerald-100 text-[#027A48] dark:bg-emerald-950/50 dark:text-[#4ADE80]'
                                              : 'bg-rose-100 text-[#B91C1C] dark:bg-rose-950/50 dark:text-[#F87171]'
                                          }`}
                                        >
                                          {photoDiff > 0 ? `+${fmtNum(photoDiff)}` : fmtNum(photoDiff)}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      }

                      const { entry, payment } = item;
                      return (
                        <div
                          key={payment.id}
                          className="neu-card-sm rounded-2xl p-3.5 space-y-2"
                        >
                          {/* Top row */}
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              {!targetEntry && (
                                <span className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] block mb-0.5">
                                  {translateUserData(entry.borrowerName, language)}
                                </span>
                              )}
                              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#68758A] dark:text-[#94A3B8] tabular-nums">
                                <Calendar className="w-3.5 h-3.5 text-[#2455C5] dark:text-[#7BA5FF] shrink-0" />
                                <span>{formatDateToBS(payment.date, language)}</span>
                              </div>
                            </div>

                            <div className="text-right">
                              <span className="text-base font-bold text-[#027A48] dark:text-[#4ADE80] block leading-tight tabular-nums">
                                + {fmtCur(payment.amount)}
                              </span>
                            </div>
                          </div>

                          {/* Unboxed Metadata Row */}
                          <div className="flex items-center gap-2 text-[11px] font-medium text-[#68758A] dark:text-[#94A3B8] flex-wrap">
                            <span className={payment.type === 'interest' ? 'text-[#B45309] dark:text-[#FBBF24] font-semibold' : 'text-[#2455C5] dark:text-[#7BA5FF] font-semibold'}>
                              {payment.type === 'interest'
                                ? pick5('Interest Payment', 'ब्याज भुगतान', 'ब्याज भुगतान', 'ब्याज भुगतान', 'ब्याज भुक्तानी')
                                : pick5('Principal Returned', 'मूलधन वापसी', 'मूलधन वापसी', 'मूलधन वापसी', 'साँवा फिर्ता')}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{methodLabel(payment.method)}</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {payment.direction === 'made'
                                ? pick5('Paid Out', 'भुगतान किया', 'देवल गइल', 'भुगतान कएल', 'भुक्तानी गर्नुभयो')
                                : pick5('Received', 'प्राप्त हुआ', 'मिलल', 'प्राप्त भेल', 'प्राप्त भयो')}
                            </span>
                          </div>

                          {/* Note & Thumbnail */}
                          <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--neu-border-subtle)] text-xs">
                            <div className="flex items-center gap-2 min-w-0">
                              {payment.billPhoto && (
                                <button
                                  type="button"
                                  onClick={() => setPreviewBillPhoto(payment.billPhoto || null)}
                                  className="w-10 h-10 rounded-xl neu-card-sm overflow-hidden shrink-0 hover:opacity-80 transition cursor-pointer"
                                  title={pick5('View voucher photo', 'बिल / वाउचर फोटो देखें', 'बिल फोटो देखीं', 'बिल फोटो देखू', 'बिल / भौचर फोटो हेर्नुहोस्')}
                                >
                                  <LazyImage src={payment.billPhoto} alt="Bill" className="w-full h-full object-cover" />
                                </button>
                              )}
                              <p className="text-[#68758A] dark:text-[#94A3B8] font-medium text-[11px] truncate">
                                {payment.note
                                  ? translateUserData(payment.note, language)
                                  : pick5('Loan installment payment', 'ऋण किस्त का भुगतान', 'कर्जा किस्त के भुगतान', 'ऋण किस्तक भुगतान', 'कर्जा किस्ताको भुक्तानी')}
                              </p>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleSharePaymentReceipt(entry, payment)}
                                className="neu-btn p-2 text-[#2455C5] dark:text-[#7BA5FF] rounded-xl cursor-pointer"
                                title={pick5('Share receipt', 'रसीद साझा करें', 'रसीद भेजीं', 'रसीद साझा करू', 'रसिद साझा गर्नुहोस्')}
                              >
                                <Share2 className="w-3.5 h-3.5" />
                              </button>

                              <button
                                type="button"
                                onClick={() => setDeletePaymentConfirm({ entryId: entry.id, paymentId: payment.id })}
                                className="neu-btn p-2 text-[#B91C1C] dark:text-[#F87171] rounded-xl cursor-pointer"
                                title={pick5('Delete this payment', 'यह भुगतान हटाएं', 'ई भुगतान हटाईं', 'ई भुगतान हटाउ', 'यो भुक्तानी मेटाउनुहोस्')}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Bottom Actions */}
              <div className="p-3.5 sm:p-4 bg-[#EAF0F8] dark:bg-[#151E2E] border-t border-[var(--neu-border-subtle)] flex items-center justify-between gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsByajHistoryModalOpen(false)}
                  className="neu-btn py-2.5 px-4 rounded-xl text-[#18243A] dark:text-[#EFF4FB] text-xs font-bold cursor-pointer min-h-[40px]"
                >
                  {pick5('Close', 'बंद करें', 'बंद करीं', 'बन्द करू', 'बन्द गर्नुहोस्')}
                </button>

                {targetEntry && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsByajHistoryModalOpen(false);
                      handleOpenPayment(targetEntry.id);
                    }}
                    className="neu-btn-blue py-2.5 px-4 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer min-h-[40px]"
                  >
                    <Plus className="w-4 h-4" />
                    <span>
                      {pick5('Add New Payment', 'नया भुगतान जोड़ें', 'नया वसूली जोड़ीं', 'नव असुली जोड़ू', 'नयाँ रकम असुली थप्नुहोस्')}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Confirm Delete Single Byaj Payment */}
      <ConfirmDialog
        isOpen={!!deletePaymentConfirm}
        onCancel={() => setDeletePaymentConfirm(null)}
        onConfirm={() => {
          if (deletePaymentConfirm) {
            handleDeleteSinglePayment(deletePaymentConfirm.entryId, deletePaymentConfirm.paymentId);
            setDeletePaymentConfirm(null);
          }
        }}
        title={pick5('Delete Payment?', 'भुगतान हटाएं?', 'भुगतान हटाईं?', 'भुगतान हटाउ?', 'भुक्तानी मेटाउने?')}
        message={pick5(
          'Are you sure you want to delete this payment record?',
          'क्या आप वाकई इस भुगतान रिकॉर्ड को हटाना चाहते हैं?',
          'का रउआ ई भुगतान रिकॉर्ड हटावल चाहत बानी?',
          'की अहाँ ई भुगतान रिकॉर्ड हटाबय चाहैत छी?',
          'के तपाईं यो भुक्तानी रेकर्ड मेटाउन निश्चित हुनुहुन्छ?'
        )}
        confirmLabel={pick5('Delete', 'हटाएं', 'हटाईं', 'हटाउ', 'मेटाउनुहोस्')}
        cancelLabel={pick5('Cancel', 'रद्द करें', 'रद्द करीं', 'रद्द करू', 'रद्द गर्नुहोस्')}
        destructive={true}
        language={language}
      />

      {/* Confirm Delete Byaj Account */}
      <ConfirmDialog
        isOpen={!!deleteByajConfirmId}
        onCancel={() => setDeleteByajConfirmId(null)}
        onConfirm={() => {
          if (deleteByajConfirmId) {
            handleDeleteByaj(deleteByajConfirmId);
            setDeleteByajConfirmId(null);
          }
        }}
        title={pick5('Delete Interest Account?', 'ब्याज खाता हटाएं?', 'ब्याज खाता हटाईं?', 'ब्याज खाता हटाउ?', 'ब्याज खाता मेटाउने?')}
        message={pick5(
          'All loan details and payment records for this borrower will be removed.',
          'इस ऋणी के सभी ऋण विवरण और भुगतान रिकॉर्ड हट जाएंगे।',
          'एह ऋणी के सब कर्जा आ भुगतान रिकॉर्ड हट जाई।',
          'एहि ऋणीक सभ ऋण आ भुगतान रिकॉर्ड हटि जाएत।',
          'यस ऋणीको सम्पूर्ण ऋण तथा भुक्तानी रेकर्ड मेटिनेछ।'
        )}
        confirmLabel={pick5('Delete', 'हटाएं', 'हटाईं', 'हटाउ', 'मेटाउनुहोस्')}
        cancelLabel={pick5('Cancel', 'रद्द करें', 'रद्द करीं', 'रद्द करू', 'रद्द गर्नुहोस्')}
        destructive={true}
        language={language}
      />

      {/* Bill Photo Enlarged Preview Modal */}
      {previewBillPhoto && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-[#0F172A]/65 p-4">
          <div className="relative max-w-lg w-full bg-[#EAF0F8] dark:bg-[#151E2E] neu-card rounded-3xl overflow-hidden p-4 space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-[var(--neu-border-subtle)]">
              <span className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB]">
                {pick5('Voucher / Bill Photo Preview', 'वाउचर / बिल फोटो पूर्वावलोकन', 'वाउचर / बिल फोटो', 'वाउचर / बिल फोटो पूर्वावलोकन', 'भौचर / बिल फोटो पूर्वावलोकन')}
              </span>
              <button
                type="button"
                onClick={() => setPreviewBillPhoto(null)}
                className="neu-btn w-8 h-8 rounded-xl flex items-center justify-center text-[#18243A] dark:text-[#EFF4FB] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-[75vh] overflow-auto flex items-center justify-center rounded-2xl neu-inset p-2">
              <LazyImage src={previewBillPhoto} alt="Voucher" className="max-w-full max-h-[70vh] object-contain rounded-xl" />
            </div>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* MODAL 4: NOTE CREATE/EDIT MODAL                           */}
      {/* ========================================================= */}
      {isNoteModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/60 p-4">
          <div className="w-full max-w-sm bg-[#EAF0F8] dark:bg-[#151E2E] neu-card rounded-3xl p-5 space-y-3.5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[var(--neu-border-subtle)] pb-2.5">
              <h4 className="font-bold text-sm text-[#18243A] dark:text-[#EFF4FB]">
                {editingNoteId
                  ? pick5('Edit Note', 'नोट संपादित करें', 'नोट बदलीं', 'नोट सम्पादन करू', 'नोट सम्पादन गर्नुहोस्')
                  : pick5('Write New Note', 'नया नोट लिखें', 'नया नोट लिखीं', 'नव नोट लिखू', 'नयाँ नोट लेख्नुहोस्')}
              </h4>
              <button
                onClick={() => setIsNoteModalOpen(false)}
                className="neu-btn p-1.5 text-[#68758A] dark:text-[#94A3B8] hover:text-[#18243A] dark:hover:text-[#EFF4FB] rounded-xl cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <input
              type="text"
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              placeholder={pick5('Title...', 'शीर्षक...', 'शीर्षक...', 'शीर्षक...', 'शीर्षक...')}
              className="neu-inset w-full rounded-xl p-2.5 text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] outline-none"
            />

            <textarea
              rows={5}
              value={noteContent}
              onChange={(e) => setNoteContent(e.target.value)}
              placeholder={pick5('Write your note or details here...', 'यहाँ अपना नोट या विवरण लिखें...', 'इहाँ आपन नोट भा बात लिखीं...', 'एतय अपन नोट वा विवरण लिखू...', 'यहाँ आफ्नो नोट वा विवरण लेख्नुहोस्...')}
              className="neu-inset w-full rounded-xl p-2.5 text-xs font-normal text-[#18243A] dark:text-[#EFF4FB] outline-none resize-none"
            />

            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[#68758A] dark:text-[#94A3B8]">
                {pick5('Category:', 'श्रेणी:', 'वर्ग:', 'वर्ग:', 'वर्ग:')}
              </span>
              <select
                value={noteCategory}
                onChange={(e) => setNoteCategory(e.target.value as NoteItem['category'])}
                className="neu-inset-sm rounded-xl px-3 py-1.5 font-semibold text-[#18243A] dark:text-[#EFF4FB] outline-none"
              >
                <option value="Personal">{pick5('Personal', 'व्यक्तिगत', 'निजी', 'व्यक्तिगत', 'व्यक्तिगत')}</option>
                <option value="Daily Tasks">{pick5('Daily Tasks', 'दैनिक कार्य', 'रोज के काम', 'दैनिक काज', 'दैनिक कार्य')}</option>
                <option value="Milk Ledger">{pick5('Milk Ledger', 'दूध खाता', 'दूध खाता', 'दूध खाता', 'दुध खाता')}</option>
                <option value="Shop">{pick5('Shop', 'दुकान', 'दोकान', 'दोकान', 'पसल')}</option>
                <option value="Uncategorized">{pick5('Uncategorized', 'अन्य', 'अन्य', 'अन्य', 'अन्य')}</option>
              </select>
            </div>

            <div>
              <label className="flex items-center gap-1.5 text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8] mb-1">
                <Camera className="w-3.5 h-3.5 text-[#2455C5] dark:text-[#7BA5FF]" />
                <span>{pick5('Photo (Optional):', 'फोटो (वैकल्पिक):', 'फोटो (वैकल्पिक):', 'फोटो (वैकल्पिक):', 'फोटो (वैकल्पिक):')}</span>
              </label>
              <div className="flex items-center gap-2">
                <label className="neu-inset-sm flex-1 min-h-[70px] border border-dashed border-[#2455C5]/35 dark:border-[#7BA5FF]/35 rounded-xl flex flex-col items-center justify-center p-2 text-center cursor-pointer transition">
                  <Camera className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF] mb-1" />
                  <span className="text-[11px] font-semibold text-[#18243A] dark:text-[#EFF4FB] leading-tight">
                    {pick5('Tap to add photo', 'फोटो चुनने के लिए क्लिक करें', 'फोटो राखे खातिर दबाईं', 'फोटो चुनबाक लेल क्लिक करू', 'फोटो राख्न यहाँ थिच्नुहोस्')}
                  </span>
                  <span className="text-[10px] text-[#68758A] dark:text-[#94A3B8]">JPG / PNG</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => compressSelectedImage(e, setNotePhoto)}
                    className="hidden"
                  />
                </label>

                {notePhoto && (
                  <div className="relative w-20 h-[70px] rounded-xl neu-card-sm overflow-hidden shrink-0">
                    <img
                      src={notePhoto}
                      alt="Note Preview"
                      onClick={() => setPreviewBillPhoto(notePhoto)}
                      className="w-full h-full object-cover cursor-pointer"
                    />
                    <button
                      type="button"
                      onClick={() => setNotePhoto('')}
                      className="absolute top-1 right-1 w-5 h-5 bg-[#B91C1C] text-white rounded-full flex items-center justify-center hover:bg-[#991B1B] cursor-pointer"
                      title={pick5('Remove photo', 'फोटो हटाएं', 'फोटो हटाईं', 'फोटो हटाउ', 'फोटो हटाउनुहोस्')}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </div>

            <button
              onClick={handleSaveNote}
              disabled={isSavingNote}
              className="neu-btn-blue w-full py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer min-h-[44px] disabled:opacity-60"
            >
              <Save className="w-4 h-4" />
              <span>{pick5('Save Note', 'सुरक्षित करें', 'सेव करीं', 'सुरक्षित करू', 'सुरक्षित गर्नुहोस्')}</span>
            </button>
          </div>
        </div>
      )}

      {/* Universal Payment Receipt Modal */}
      {selectedPaymentReceipt && (
        <ReceiptModal
          isOpen={!!selectedPaymentReceipt}
          onClose={() => setSelectedPaymentReceipt(null)}
          moduleType="advance_payment"
          title={`${pick5('Loan Payment & Collection Receipt', 'ऋण भुगतान व वसूली रसीद', 'कर्जा भुगतान आ वसूली रसीद', 'ऋण भुगतान आ असुली रसीद', 'ऋण भुक्तानी तथा असुली रसिद')} (${
            selectedPaymentReceipt.payment.type === 'interest'
              ? pick5('Interest', 'ब्याज', 'ब्याज', 'ब्याज', 'ब्याज')
              : pick5('Principal', 'मूलधन', 'मूलधन', 'मूलधन', 'साँवा')
          })`}
          initialCustomerName={selectedPaymentReceipt.entry.borrowerName}
          initialCustomerMobile={selectedPaymentReceipt.entry.phone}
          initialPaidAmount={selectedPaymentReceipt.payment.amount}
          totalAmountText={formatCurrency(selectedPaymentReceipt.payment.amount, currency, language)}
          items={[
            {
              label:
                selectedPaymentReceipt.payment.type === 'interest'
                  ? pick5('Interest Paid', 'ब्याज भुगतान', 'ब्याज भुगतान', 'ब्याज भुगतान', 'ब्याज भुक्तानी')
                  : pick5('Principal Returned', 'मूलधन वापसी', 'मूलधन वापसी', 'मूलधन वापसी', 'साँवा फिर्ता'),
              value: formatCurrency(selectedPaymentReceipt.payment.amount, currency, language),
              quantity: 1,
              unit: pick5('Installment', 'किस्त', 'किस्त', 'किस्त', 'किस्ता'),
              rate: selectedPaymentReceipt.payment.amount,
              subtotal: selectedPaymentReceipt.payment.amount,
              details: `${pick5('Borrower:', 'ऋणी:', 'ऋणी:', 'ऋणी:', 'ऋणी:')} ${translateUserData(selectedPaymentReceipt.entry.borrowerName, language)} | ${pick5('Date:', 'दिनांक:', 'तारीख:', 'तिथि:', 'मिति:')} ${formatDateToBS(selectedPaymentReceipt.payment.date, language)} | ${pick5('Method:', 'माध्यम:', 'तरीका:', 'माध्यम:', 'विधि:')} ${
                selectedPaymentReceipt.payment.method === 'bank'
                  ? pick5('Bank', 'बैंक', 'बैंक', 'बैंक', 'बैंक')
                  : selectedPaymentReceipt.payment.method === 'esewa'
                  ? 'eSewa'
                  : selectedPaymentReceipt.payment.method === 'khalti'
                  ? 'Khalti'
                  : selectedPaymentReceipt.payment.method === 'qr'
                  ? 'QR'
                  : pick5('Cash', 'नकद', 'नगद', 'नगद', 'नगद')
              }`,
            },
          ]}
          note={
            selectedPaymentReceipt.payment.note ||
            pick5('Loan installment payment receipt', 'ऋण किस्त भुगतान रसीद', 'कर्जा किस्त भुगतान रसीद', 'ऋण किस्त भुगतान रसीद', 'कर्जा किस्ता भुक्तानी भरपाई')
          }
          language={language}
        />
      )}

      {/* Share & Bill Options Modal (Bill Print, A4 Download, Share & Full Preview) */}
      {shareBillOptionsEntry && (() => {
        const entry = shareBillOptionsEntry;
        const m = calculateByajMetrics(entry);
        const existingPhotos = getEntryPhotos(entry);
        const totalPaidInterest = m.totalPaidInterest;
        const totalPaidPrincipal = m.totalPaidPrincipal;
        const totalPaid = totalPaidInterest + totalPaidPrincipal;
        const branding = dairyBranding.getProfile();
        const issuer = getActiveUserSlipIdentity();
        const lenderName = issuer.name || branding.dairyName || 'GAULE CALCULATOR';

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/65 p-3 sm:p-4 overflow-y-auto">
            <div className="w-full max-w-md bg-[#EAF0F8] dark:bg-[#151E2E] neu-card rounded-3xl overflow-hidden my-auto">
              <div className="neu-blue-panel px-5 py-3.5 flex items-center justify-between">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-white/15 border border-white/20 flex items-center justify-center shrink-0">
                    <Share2 className="w-4 h-4 text-white" />
                  </div>
                  <div className="min-w-0">
                    <h4 className="font-bold text-sm text-white truncate">
                      {pick5(
                        'Share & Bill Options',
                        'बिल प्रिंट, A4 डाउनलोड व शेयर',
                        'बिल प्रिंट, A4 डाउनलोड आ शेयर',
                        'बिल प्रिंट, A4 डाउनलोड आ साझा',
                        'बिल प्रिन्ट, A4 डाउनलोड र साझा'
                      )}
                    </h4>
                    <p className="text-[11px] text-[#DCE6FA] truncate">
                      {translateUserData(entry.borrowerName, language)} · {fmtCur(m.totalPayable)}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShareBillOptionsEntry(null)}
                  className="w-8 h-8 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center text-white cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 space-y-3">
                {/* Summary Strip */}
                <div className="neu-inset-sm rounded-2xl p-3 grid grid-cols-3 gap-2 text-center tabular-nums">
                  <div>
                    <span className="text-[10px] text-[#68758A] dark:text-[#94A3B8] block">
                      {pick5('Principal', 'मूलधन', 'मूलधन', 'मूलधन', 'साँवा')}
                    </span>
                    <span className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB]">
                      {fmtCur(entry.principal)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-[#68758A] dark:text-[#94A3B8] block">
                      {pick5('Paid', 'वसूली', 'वसूली', 'असुली', 'असुली')}
                    </span>
                    <span className="text-xs font-bold text-[#027A48] dark:text-[#4ADE80]">
                      {fmtCur(totalPaid)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-[#B91C1C] dark:text-[#FCA5A5] block">
                      {pick5('Due Total', 'कुल बाकी', 'कुल बाकी', 'कुल बाकी', 'कुल बाँकी')}
                    </span>
                    <span className="text-xs font-bold text-[#B91C1C] dark:text-[#F87171]">
                      {fmtCur(m.totalPayable)}
                    </span>
                  </div>
                </div>

                {/* 3 Primary Action Options: Bill Print, A4 Download, Share */}
                <div className="grid grid-cols-1 gap-2.5">
                  <button
                    type="button"
                    onClick={() => handlePrintByajAccountBill(entry)}
                    className="neu-btn-blue min-h-[48px] px-4 py-3 rounded-2xl flex items-center justify-between gap-3 cursor-pointer"
                  >
                    <div className="flex items-center gap-3 text-left">
                      <Printer className="w-5 h-5 shrink-0" />
                      <div>
                        <span className="text-xs font-extrabold block leading-tight">
                          {pick5('Bill Print', 'बिल प्रिंट करें (Bill Print)', 'बिल प्रिंट करीं (Bill Print)', 'बिल प्रिंट करू (Bill Print)', 'बिल प्रिन्ट गर्नुहोस् (Bill Print)')}
                        </span>
                        <span className="text-[10px] text-white/80 block">
                          {pick5('Print formatted A4 statement', 'A4 पेपर पर पूरा हिसाब बिल प्रिंट करें', 'A4 पन्ना पर पूरा हिसाब बिल प्रिंट करीं', 'A4 पन्ना पर पूरा हिसाब बिल प्रिंट करू', 'A4 कागजमा पूरा हिसाब बिल प्रिन्ट गर्नुहोस्')}
                        </span>
                      </div>
                    </div>
                    <ArrowRight className="w-4 h-4 shrink-0" />
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDownloadByajAccountPdf(entry)}
                    className="neu-btn min-h-[48px] px-4 py-3 rounded-2xl flex items-center justify-between gap-3 text-[#18243A] dark:text-[#EFF4FB] cursor-pointer"
                  >
                    <div className="flex items-center gap-3 text-left">
                      <Download className="w-5 h-5 shrink-0 text-[#2455C5] dark:text-[#7BA5FF]" />
                      <div>
                        <span className="text-xs font-extrabold block leading-tight">
                          {pick5('A4 Download (PDF)', 'A4 PDF डाउनलोड (A4 Download)', 'A4 PDF डाउनलोड (A4 Download)', 'A4 PDF डाउनलोड (A4 Download)', 'A4 PDF डाउनलोड (A4 Download)')}
                        </span>
                        <span className="text-[10px] text-[#68758A] dark:text-[#94A3B8] block">
                          {pick5('Save ready-to-print A4 PDF bill', 'मोबाइल में A4 साइज PDF बिल सेव करें', 'मोबाइल में A4 साइज PDF बिल सेव करीं', 'मोबाइल मे A4 साइज PDF बिल सेव करू', 'मोबाइलमा A4 साइज PDF बिल सेभ गर्नुहोस्')}
                        </span>
                      </div>
                    </div>
                    <ArrowRight className="w-4 h-4 shrink-0 text-[#68758A]" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      handleShareByajWhatsApp(entry);
                      setShareBillOptionsEntry(null);
                    }}
                    className="neu-btn min-h-[48px] px-4 py-3 rounded-2xl flex items-center justify-between gap-3 text-[#027A48] dark:text-[#4ADE80] cursor-pointer"
                  >
                    <div className="flex items-center gap-3 text-left">
                      <Share2 className="w-5 h-5 shrink-0" />
                      <div>
                        <span className="text-xs font-extrabold block leading-tight">
                          {pick5('Share Statement', 'शेयर करें (WhatsApp / Share)', 'भेजीं (WhatsApp / Share)', 'साझा करू (WhatsApp / Share)', 'साझा गर्नुहोस् (WhatsApp / Share)')}
                        </span>
                        <span className="text-[10px] text-[#68758A] dark:text-[#94A3B8] block">
                          {pick5('Send full hisab text summary', 'व्हाट्सएप या किसी भी ऐप पर भेजें', 'व्हाट्सएप भा कवनो ऐप पर भेजीं', 'व्हाट्सएप वा कोनो ऐप पर पठाउ', 'ह्वाट्सएप वा अन्य एपमा पठाउनुहोस्')}
                        </span>
                      </div>
                    </div>
                    <ArrowRight className="w-4 h-4 shrink-0" />
                  </button>
                </div>

                {/* Optional Full Preview Button (A4 + 58/80mm Thermal POS) */}
                <button
                  type="button"
                  onClick={() => {
                    playTapSound();
                    const bill = buildByajAccountUniversalBill(entry);
                    setShareBillOptionsEntry(null);
                    setSelectedAccountBillModal({ entry, bill });
                  }}
                  className="w-full py-2 text-[11px] font-bold text-[#2455C5] dark:text-[#7BA5FF] hover:underline flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>
                    {pick5(
                      'Open Full Bill Preview (A4 & Thermal POS)',
                      'पूरा बिल प्रीव्यू खोलें (A4 व थर्मल रसीद)',
                      'पूरा बिल प्रीव्यू खोलीं (A4 आ थर्मल रसीद)',
                      'पूरा बिल प्रीव्यू खोलू (A4 आ थर्मल रसीद)',
                      'पूरा बिल पूर्वावलोकन खोल्नुहोस् (A4 र थर्मल)'
                    )}
                  </span>
                </button>
              </div>
            </div>

            {/* Offscreen Printable A4 Bill Template */}
            <div className="sr-only" aria-hidden="true">
              <div
                ref={byajA4PrintRef}
                style={{
                  width: '760px',
                  padding: '28px',
                  backgroundColor: '#ffffff',
                  color: '#0f172a',
                  fontFamily: 'system-ui, -apple-system, sans-serif',
                  lineHeight: 1.5,
                }}
              >
                <div style={{ borderBottom: '2px solid #12316b', paddingBottom: '12px', marginBottom: '16px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <div>
                    <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 800, color: '#12316b' }}>
                      {lenderName}
                    </h2>
                    {issuer.phoneNumber && (
                      <p style={{ margin: '2px 0', fontSize: '12px', color: '#475569' }}>
                        Mob: {issuer.phoneNumber}
                      </p>
                    )}
                    {issuer.address && (
                      <p style={{ margin: '2px 0', fontSize: '12px', color: '#475569' }}>
                        {issuer.address}
                      </p>
                    )}
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: '14px', fontWeight: 800, color: '#12316b' }}>
                      BYAJ HISAB A4 STATEMENT
                    </div>
                    <div style={{ fontSize: '11px', color: '#475569' }}>
                      Date: {formatDateToBS(new Date(), language)} ({getLocalTodayIso()})
                    </div>
                    <div style={{ fontSize: '11px', color: '#475569' }}>
                      Photos attached: {existingPhotos.length}
                    </div>
                  </div>
                </div>

                <div style={{ background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '8px', padding: '12px', marginBottom: '16px', display: 'flex', justifyContent: 'space-between' }}>
                  <div>
                    <div style={{ fontSize: '11px', color: '#64748b' }}>Borrower Name</div>
                    <div style={{ fontSize: '15px', fontWeight: 700 }}>{translateUserData(entry.borrowerName, language)}</div>
                    {entry.phone && <div style={{ fontSize: '12px', color: '#475569' }}>Phone: {entry.phone}</div>}
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: '11px', color: '#64748b' }}>Loan Date & Rate</div>
                    <div style={{ fontSize: '13px', fontWeight: 700 }}>{formatDateToBS(entry.startDate, language)}</div>
                    <div style={{ fontSize: '12px', color: '#475569' }}>{entry.monthlyRate}% / month · {m.months}m {m.remDays}d</div>
                  </div>
                </div>

                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px', marginBottom: '16px' }}>
                  <thead>
                    <tr style={{ background: '#12316b', color: '#ffffff' }}>
                      <th style={{ textAlign: 'left', padding: '8px 10px' }}>Particulars</th>
                      <th style={{ textAlign: 'right', padding: '8px 10px' }}>Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr style={{ borderBottom: '1px solid #e2e8f0' }}>
                      <td style={{ padding: '8px 10px' }}>Principal Amount</td>
                      <td style={{ textAlign: 'right', padding: '8px 10px', fontWeight: 700 }}>{fmtCur(entry.principal)}</td>
                    </tr>
                    <tr style={{ borderBottom: '1px solid #e2e8f0' }}>
                      <td style={{ padding: '8px 10px' }}>Accrued Interest ({m.totalDays} days @ {fmtCur(m.monthlyInterest)}/month)</td>
                      <td style={{ textAlign: 'right', padding: '8px 10px', fontWeight: 700 }}>{fmtCur(m.totalAccruedInterest)}</td>
                    </tr>
                    <tr style={{ borderBottom: '1px solid #e2e8f0' }}>
                      <td style={{ padding: '8px 10px' }}>Total Interest Paid</td>
                      <td style={{ textAlign: 'right', padding: '8px 10px', color: '#047857', fontWeight: 700 }}>- {fmtCur(totalPaidInterest)}</td>
                    </tr>
                    <tr style={{ borderBottom: '1px solid #e2e8f0' }}>
                      <td style={{ padding: '8px 10px' }}>Total Principal Returned</td>
                      <td style={{ textAlign: 'right', padding: '8px 10px', color: '#047857', fontWeight: 700 }}>- {fmtCur(totalPaidPrincipal)}</td>
                    </tr>
                    <tr style={{ background: '#fef2f2' }}>
                      <td style={{ padding: '10px', fontWeight: 800, color: '#991b1b' }}>Net Balance Payable</td>
                      <td style={{ textAlign: 'right', padding: '10px', fontWeight: 800, color: '#991b1b', fontSize: '15px' }}>{fmtCur(m.totalPayable)}</td>
                    </tr>
                  </tbody>
                </table>

                {(entry.payments?.length || 0) > 0 && (
                  <div>
                    <div style={{ fontSize: '12px', fontWeight: 700, marginBottom: '6px', color: '#1e293b' }}>
                      Payment History ({entry.payments.length})
                    </div>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                      <thead>
                        <tr style={{ background: '#f1f5f9', color: '#334155' }}>
                          <th style={{ textAlign: 'left', padding: '6px 8px' }}>Date</th>
                          <th style={{ textAlign: 'left', padding: '6px 8px' }}>Type / Method</th>
                          <th style={{ textAlign: 'right', padding: '6px 8px' }}>Amount</th>
                        </tr>
                      </thead>
                      <tbody>
                        {entry.payments.map((pay) => (
                          <tr key={pay.id} style={{ borderBottom: '1px solid #e2e8f0' }}>
                            <td style={{ padding: '6px 8px' }}>{formatDateToBS(pay.date, language)}</td>
                            <td style={{ padding: '6px 8px' }}>{pay.type} ({pay.method || 'cash'})</td>
                            <td style={{ textAlign: 'right', padding: '6px 8px', fontWeight: 600 }}>{fmtCur(pay.amount)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Add Photo Only Modal for Saved Byaj Account */}
      {photoModalEntryId && (() => {
        const target = byajEntries.find((e) => e.id === photoModalEntryId);
        if (!target) return null;
        const existingPhotos = getEntryPhotos(target);

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/65 p-4 overflow-y-auto">
            <div className="w-full max-w-sm bg-[#EAF0F8] dark:bg-[#151E2E] neu-card rounded-3xl p-5 space-y-4 my-auto">
              <div className="flex items-center justify-between border-b border-[var(--neu-border-subtle)] pb-3">
                <div className="flex items-center gap-2 min-w-0">
                  <Camera className="w-5 h-5 text-[#2455C5] dark:text-[#7BA5FF] shrink-0" />
                  <div className="min-w-0">
                    <h4 className="font-bold text-sm text-[#18243A] dark:text-[#EFF4FB] truncate">
                      {pick5('Add Photo Only', 'केवल फोटो जोड़ें', 'सिर्फ फोटो जोड़ीं', 'केवल फोटो जोड़ू', 'फोटो मात्र थप्नुहोस्')}
                    </h4>
                    <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] truncate">
                      {translateUserData(target.borrowerName, language)} · {fmtCur(target.principal)}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPhotoModalEntryId(null);
                    setPendingNewByajPhotos([]);
                  }}
                  className="neu-btn p-1.5 text-[#68758A] dark:text-[#94A3B8] rounded-xl cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="neu-inset-sm rounded-xl px-3 py-2 flex items-center gap-2 text-[11px] text-[#68758A] dark:text-[#94A3B8]">
                <Lock className="w-3.5 h-3.5 text-[#2455C5] dark:text-[#7BA5FF] shrink-0" />
                <span>
                  {pick5(
                    'Saved hisab amounts are locked. You can attach new photos here.',
                    'सेव हिसाब की रकम लॉक है। आप यहाँ नई फोटो जोड़ सकते हैं।',
                    'सेव हिसाब के रकम लॉक बा। इहाँ नया फोटो जोड़ल जा सकेला।',
                    'सेव हिसाबक राशि लॉक अछि। एतय नव फोटो जोड़ि सकैत छी।',
                    'सुरक्षित हिसाबको रकम लक छ। यहाँ नयाँ फोटो थप्न सक्नुहुन्छ।'
                  )}
                </span>
              </div>

              {existingPhotos.length > 0 && (
                <div className="space-y-1.5">
                  <span className="text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8] block">
                    {pick5('Already Saved Photos', 'पहले से सेव फोटो', 'पहिले से सेव फोटो', 'पहिनहि सँ सेव फोटो', 'पहिले नै सुरक्षित फोटो')} ({fmtNum(existingPhotos.length)})
                  </span>
                  <div className="flex items-center gap-2 flex-wrap">
                    {existingPhotos.map((src, idx) => (
                      <button
                        key={`existing-photo-${idx}`}
                        type="button"
                        onClick={() => setPreviewBillPhoto(src)}
                        className="w-12 h-12 rounded-xl neu-card-sm overflow-hidden shrink-0 cursor-pointer"
                      >
                        <LazyImage src={src} alt={`Saved ${idx + 1}`} className="w-full h-full object-cover" />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {pendingNewByajPhotos.length > 0 && (
                <div className="space-y-1.5">
                  <span className="text-[11px] font-bold text-[#027A48] dark:text-[#4ADE80] block">
                    {pick5('New Photos to Add', 'जुड़ने वाली नई फोटो', 'जुड़े वाला नया फोटो', 'जोड़बाक लेल नव फोटो', 'थपिने नयाँ फोटो')} ({fmtNum(pendingNewByajPhotos.length)})
                  </span>
                  <div className="flex items-center gap-2 flex-wrap">
                    {pendingNewByajPhotos.map((src, idx) => (
                      <div key={`pending-photo-${idx}`} className="relative w-16 h-16 rounded-xl neu-card-sm overflow-hidden shrink-0">
                        <img
                          src={src}
                          alt={`New ${idx + 1}`}
                          onClick={() => setPreviewBillPhoto(src)}
                          className="w-full h-full object-cover cursor-pointer"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setPendingNewByajPhotos((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="absolute top-1 right-1 w-5 h-5 bg-[#B91C1C] text-white rounded-full flex items-center justify-center cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-3 gap-2">
                <label className="col-span-2 neu-inset-sm min-h-[64px] border border-dashed border-[#2455C5]/35 dark:border-[#7BA5FF]/35 rounded-xl flex flex-col items-center justify-center p-2 text-center cursor-pointer">
                  <div className="flex items-center gap-1 text-[#2455C5] dark:text-[#7BA5FF] mb-0.5">
                    <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                    <Camera className="w-4 h-4" />
                  </div>
                  <span className="text-[11px] font-semibold text-[#18243A] dark:text-[#EFF4FB]">
                    {pick5('Select Photo(s)', 'गैलरी से चुनें', 'गैलरी से चुनीं', 'गैलरी सँ चुनू', 'ग्यालरीबाट छान्नुहोस्')}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={(e) =>
                      compressMultipleImages(e, (urls) =>
                        setPendingNewByajPhotos((prev) => [...prev, ...urls])
                      )
                    }
                    className="hidden"
                  />
                </label>

                <label className="neu-inset-sm min-h-[64px] border border-dashed border-[#2455C5]/35 dark:border-[#7BA5FF]/35 rounded-xl flex flex-col items-center justify-center p-2 text-center cursor-pointer">
                  <Camera className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF] mb-0.5" />
                  <span className="text-[11px] font-semibold text-[#18243A] dark:text-[#EFF4FB]">
                    {pick5('Camera', 'कैमरा', 'कैमरा', 'कैमरा', 'क्यामरा')}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={(e) =>
                      compressMultipleImages(e, (urls) =>
                        setPendingNewByajPhotos((prev) => [...prev, ...urls])
                      )
                    }
                    className="hidden"
                  />
                </label>
              </div>

              <button
                type="button"
                disabled={pendingNewByajPhotos.length === 0 || isSavingByajPhotos}
                onClick={handleSaveAddedPhotos}
                className="neu-btn-blue w-full py-3 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer min-h-[44px] disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                <span>
                  {pick5('Save Added Photos', 'फोटो सुरक्षित करें', 'फोटो सेव करीं', 'फोटो सुरक्षित करू', 'फोटो सुरक्षित गर्नुहोस्')}
                </span>
              </button>
            </div>
          </div>
        );
      })()}

      {/* Full Byaj Account A4 & Thermal Bill Preview Modal */}
      {selectedAccountBillModal && (
        <ReceiptModal
          isOpen={!!selectedAccountBillModal}
          onClose={() => setSelectedAccountBillModal(null)}
          moduleType="byaj"
          title={selectedAccountBillModal.bill.moduleTitle}
          initialCustomerName={selectedAccountBillModal.bill.customerName}
          initialCustomerMobile={selectedAccountBillModal.bill.customerMobile}
          initialPaidAmount={selectedAccountBillModal.bill.paidAmount}
          totalAmountText={fmtCur(selectedAccountBillModal.bill.totalAmount)}
          items={selectedAccountBillModal.bill.items.map((it) => ({
            label: it.description,
            value: fmtCur(it.subtotal),
            quantity: it.quantity,
            unit: it.unit,
            rate: it.rate,
            subtotal: it.subtotal,
            details: it.details,
          }))}
          initialBillData={selectedAccountBillModal.bill}
          note={selectedAccountBillModal.bill.notes}
          language={language}
        />
      )}
    </div>
  );
};
