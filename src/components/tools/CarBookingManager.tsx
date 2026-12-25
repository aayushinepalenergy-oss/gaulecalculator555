/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * CAR BOOKING MANAGER
 *
 * Complete offline-first & cloud-synced vehicle booking manager integrated inside Tools:
 * - Dashboard stats (Total Bookings, Active/Upcoming, Total Value, Remaining Balance Due)
 * - Full New/Edit Booking form (Customer Details + Photo, Journey Details + BS Date, Payment Details)
 * - Auto-calculated balance: बाकी पैसा = कुल कार बुकिंग कीमत - Advance Payment
 * - Unique Booking ID (`CB-YYYYMMDD-XXXX`) per booking
 * - 1-tap Call (`tel:`), WhatsApp Share, PDF Receipt Download, Print Slip
 * - Soft Delete -> 30-day Recycle Bin (Restore without duplication & Permanent Delete)
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  Camera,
  Car,
  CheckCircle2,
  Clock,
  FileDown,
  Image as ImageIcon,
  MapPin,
  MessageCircle,
  Pencil,
  Phone,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Share2,
  Trash2,
  User,
  Wallet,
  X,
} from 'lucide-react';
import {
  CarBookingRecord,
  CarBookingStatus,
  Currency,
  Language,
} from '../../types';
import {
  buildCarBookingRecord,
  calculateCarBookingBalances,
  computeCarBookingStats,
  filterCarBookings,
  formatCarBookingCallUrl,
  formatJourneyTime12h,
  formatMoneyAmount,
  getCurrentCarBookingTime,
  getTodayCarBookingDate,
  validateCarBookingInput,
} from '../../utils/carBookingEngine';
import {
  deleteCarBookingRecord,
  getActiveCarBookingOwnerUid,
  getStoredCarBookings,
  permanentlyDeleteCarBookingRecord,
  saveCarBookingRecord,
} from '../../utils/carBookingStorage';
import {
  downloadCarBookingReceiptPDF,
  printCarBookingReceipt,
  shareCarBookingReceipt,
} from '../../utils/carBookingReceipt';
import { openExternalUrl } from '../../utils/androidBridge';
import { formatDateToBS } from '../../utils/nepaliCalendar';
import { NepaliBSDatePicker } from '../common/NepaliBSDatePicker';
import { useCalendarSystem, formatIsoAdDate } from '../../utils/calendarPreference';
import { pick5 } from '../../utils/i18nHelper';
import { playTapSound } from '../../utils/audio';
import { syncEngine } from '../../firebase/syncEngine';
import { subscribeRecycleBin } from '../../utils/recycleBinEngine';
import { LazyImage } from '../common/LazyImage';
import { convertImageToWebP } from '../../utils/imageOptimizer';
import { useDuplicateSubmitGuard } from '../../utils/formValidation';

interface CarBookingManagerProps {
  language: Language;
  currency: Currency;
  showToast?: (msg: string) => void;
  onOpenRecycleBin?: () => void;
}

function safeBsDate(adIsoDate: string): string {
  try {
    if (!adIsoDate) return '';
    return formatDateToBS(adIsoDate) || '';
  } catch {
    return '';
  }
}

async function compressCustomerPhoto(file: File): Promise<string> {
  const result = await convertImageToWebP(file, {
    maxWidth: 480,
    maxHeight: 480,
    quality: 0.8,
  });
  if (!result.dataUri) {
    throw new Error('Photo read failed');
  }
  return result.dataUri;
}

function getStatusBadgeStyle(status: CarBookingStatus): string {
  switch (status) {
    case 'ongoing':
      return 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800';
    case 'completed':
      return 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800';
    case 'cancelled':
      return 'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800';
    case 'upcoming':
    default:
      return 'bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800';
  }
}

export const CarBookingManager: React.FC<CarBookingManagerProps> = ({
  language,
  currency,
  showToast,
  onOpenRecycleBin,
}) => {
  const [calendarSystem] = useCalendarSystem();
  const L = useCallback(
    (texts: { en: string; hi: string; ne?: string; bho?: string; mai?: string }): string =>
      pick5(language, {
        en: texts.en,
        hi: texts.hi,
        ne: texts.ne ?? texts.hi,
        bho: texts.bho ?? texts.hi,
        mai: texts.mai ?? texts.hi,
      }),
    [language]
  );

  const ownerUid = getActiveCarBookingOwnerUid();
  const [records, setRecords] = useState<CarBookingRecord[]>(() => getStoredCarBookings());

  // Search & Filter State
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'all' | CarBookingStatus>('all');
  const [dateFilter, setDateFilter] = useState<string>('');

  // Form Modal State (Add / Edit)
  const [isFormOpen, setIsFormOpen] = useState<boolean>(false);
  const [editingRecord, setEditingRecord] = useState<CarBookingRecord | null>(null);
  const [customerName, setCustomerName] = useState<string>('');
  const [customerMobile, setCustomerMobile] = useState<string>('');
  const [customerAddress, setCustomerAddress] = useState<string>('');
  const [customerPhoto, setCustomerPhoto] = useState<string>('');
  const [fromLocation, setFromLocation] = useState<string>('');
  const [toLocation, setToLocation] = useState<string>('');
  const [journeyDate, setJourneyDate] = useState<string>(() => getTodayCarBookingDate());
  const [journeyTime, setJourneyTime] = useState<string>(() => getCurrentCarBookingTime());
  const [journeyPurpose, setJourneyPurpose] = useState<string>('');
  const [vehicleInfo, setVehicleInfo] = useState<string>('');
  const [totalAmountInput, setTotalAmountInput] = useState<string>('');
  const [advanceAmountInput, setAdvanceAmountInput] = useState<string>('0');
  const [bookingStatus, setBookingStatus] = useState<CarBookingStatus>('upcoming');
  const [notes, setNotes] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isPhotoProcessing, setIsPhotoProcessing] = useState<boolean>(false);

  // Details Modal State
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);
  const [extraAdvanceInput, setExtraAdvanceInput] = useState<string>('');

  // Inline Delete Confirmation State (Never window.confirm)
  const [confirmDelete, setConfirmDelete] = useState<{
    record: CarBookingRecord;
    mode: 'recycle' | 'permanent';
  } | null>(null);

  // Sync live updates from Firebase SyncEngine and Recycle Bin Restore
  useEffect(() => {
    const refresh = () => setRecords(getStoredCarBookings());
    const unsubSync = syncEngine.onDataUpdate((cat) => {
      if (cat === 'carBooking' || cat === 'recycleBin') {
        refresh();
      }
    });
    const unsubRb = subscribeRecycleBin(() => {
      refresh();
    });
    return () => {
      unsubSync();
      unsubRb();
    };
  }, []);

  // Intercept Android Hardware Back only when an internal modal is open so back goes Home/Tools cleanly afterward
  useEffect(() => {
    const onHardwareBack = (e: Event) => {
      if (confirmDelete) {
        e.preventDefault();
        setConfirmDelete(null);
      } else if (isFormOpen) {
        e.preventDefault();
        setIsFormOpen(false);
        setEditingRecord(null);
      } else if (selectedRecordId) {
        e.preventDefault();
        setSelectedRecordId(null);
      }
    };
    window.addEventListener('ghaule-hardware-back', onHardwareBack);
    return () => window.removeEventListener('ghaule-hardware-back', onHardwareBack);
  }, [confirmDelete, isFormOpen, selectedRecordId]);

  const selectedRecord = useMemo(
    () => records.find((r) => r.id === selectedRecordId) || null,
    [records, selectedRecordId]
  );

  const [visibleCount, setVisibleCount] = useState<number>(20);
  const { isSubmitting: isSavingBooking, runGuarded: runGuardedSaveBooking } = useDuplicateSubmitGuard();

  const stats = useMemo(() => computeCarBookingStats(records), [records]);
  const filteredRecords = useMemo(
    () => filterCarBookings(records, searchQuery, statusFilter, dateFilter),
    [records, searchQuery, statusFilter, dateFilter]
  );

  useEffect(() => {
    setVisibleCount(20);
  }, [searchQuery, statusFilter, dateFilter]);

  const liveBalance = useMemo(
    () => calculateCarBookingBalances(totalAmountInput, advanceAmountInput),
    [totalAmountInput, advanceAmountInput]
  );

  const getStatusLabel = (status: CarBookingStatus): string => {
    switch (status) {
      case 'ongoing':
        return L({ en: 'Ongoing', hi: 'यात्रा चालू', ne: 'यात्रा चालु', bho: 'यात्रा चालू', mai: 'यात्रा चालू' });
      case 'completed':
        return L({ en: 'Completed', hi: 'पूर्ण', ne: 'सम्पन्न', bho: 'पूरा भइल', mai: 'पूर्ण भेल' });
      case 'cancelled':
        return L({ en: 'Cancelled', hi: 'रद्द', ne: 'रद्द', bho: 'रद्द', mai: 'रद्द' });
      case 'upcoming':
      default:
        return L({ en: 'Upcoming', hi: 'आने वाली', ne: 'आगामी', bho: 'आवे वाला', mai: 'आबय वला' });
    }
  };

  const openNewForm = () => {
    playTapSound();
    setEditingRecord(null);
    setCustomerName('');
    setCustomerMobile('');
    setCustomerAddress('');
    setCustomerPhoto('');
    setFromLocation('');
    setToLocation('');
    setJourneyDate(getTodayCarBookingDate());
    setJourneyTime(getCurrentCarBookingTime());
    setJourneyPurpose('');
    setVehicleInfo('');
    setTotalAmountInput('');
    setAdvanceAmountInput('0');
    setBookingStatus('upcoming');
    setNotes('');
    setFormError(null);
    setIsFormOpen(true);
  };

  const openEditForm = (rec: CarBookingRecord) => {
    playTapSound();
    setEditingRecord(rec);
    setCustomerName(rec.customerName || '');
    setCustomerMobile(rec.customerMobile || '');
    setCustomerAddress(rec.customerAddress || '');
    setCustomerPhoto(rec.customerPhoto || '');
    setFromLocation(rec.fromLocation || '');
    setToLocation(rec.toLocation || '');
    setJourneyDate(rec.journeyDate || getTodayCarBookingDate());
    setJourneyTime(rec.journeyTime || '08:00');
    setJourneyPurpose(rec.journeyPurpose || '');
    setVehicleInfo(rec.vehicleInfo || '');
    setTotalAmountInput(String(rec.totalAmount || ''));
    setAdvanceAmountInput(String(rec.advanceAmount ?? 0));
    setBookingStatus(rec.bookingStatus || 'upcoming');
    setNotes(rec.notes || '');
    setFormError(null);
    setSelectedRecordId(null);
    setIsFormOpen(true);
  };

  const handlePhotoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIsPhotoProcessing(true);
    try {
      const compressed = await compressCustomerPhoto(file);
      setCustomerPhoto(compressed);
    } catch {
      showToast?.(L({ en: 'Could not load photo.', hi: 'फोटो लोड नहीं हो सका।', ne: 'फोटो लोड हुन सकेन।' }));
    } finally {
      setIsPhotoProcessing(false);
    }
  };

  const handleSaveBooking = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingBooking) return;
    playTapSound();
    const inputPayload = {
      id: editingRecord?.id,
      customerName,
      customerMobile,
      customerAddress,
      customerPhoto: customerPhoto || undefined,
      fromLocation,
      toLocation,
      journeyDate,
      journeyBsDate: safeBsDate(journeyDate),
      journeyTime,
      journeyPurpose,
      vehicleInfo,
      totalAmount: totalAmountInput,
      advanceAmount: advanceAmountInput,
      currency: editingRecord?.currency || currency,
      bookingStatus,
      notes,
    };

    const validation = validateCarBookingInput(inputPayload, language);
    if (!validation.valid) {
      setFormError(validation.errorMessage || L({ en: 'Please check required fields.', hi: 'कृपया आवश्यक विवरण भरें।' }));
      return;
    }

    void runGuardedSaveBooking(() => {
      const record = buildCarBookingRecord(inputPayload, ownerUid, {
        existingRecord: editingRecord,
      });

      const { saved, isUpdate, allRecords } = saveCarBookingRecord(record);
      setRecords(allRecords);
      setIsFormOpen(false);
      setEditingRecord(null);
      setSelectedRecordId(saved.id);
      showToast?.(
        isUpdate
          ? L({ en: 'Booking updated successfully', hi: 'बुकिंग अपडेट हो गई', ne: 'बुकिङ अपडेट भयो' })
          : L({ en: `Booking saved (${saved.id})`, hi: `नई बुकिंग सहेजी गई (${saved.id})`, ne: `बुकिङ सेभ भयो (${saved.id})` })
      );
    });
  };

  const handleQuickStatusChange = (rec: CarBookingRecord, nextStatus: CarBookingStatus) => {
    playTapSound();
    const updated: CarBookingRecord = {
      ...rec,
      bookingStatus: nextStatus,
      updatedAt: Date.now(),
    };
    const { allRecords } = saveCarBookingRecord(updated);
    setRecords(allRecords);
    showToast?.(L({ en: 'Status updated', hi: 'स्थिति अपडेट हो गई', ne: 'अवस्था अपडेट भयो' }));
  };

  const handleAddExtraAdvance = (rec: CarBookingRecord) => {
    const addVal = Number(extraAdvanceInput);
    if (!Number.isFinite(addVal) || addVal <= 0) return;
    playTapSound();
    const nextAdv = rec.advanceAmount + addVal;
    const balances = calculateCarBookingBalances(rec.totalAmount, nextAdv);
    const updated: CarBookingRecord = {
      ...rec,
      advanceAmount: balances.advanceAmount,
      remainingBalance: balances.remainingBalance,
      paymentStatus: balances.paymentStatus,
      updatedAt: Date.now(),
    };
    const { allRecords } = saveCarBookingRecord(updated);
    setRecords(allRecords);
    setExtraAdvanceInput('');
    showToast?.(L({ en: 'Payment recorded', hi: 'पेमेंट जुड़ गया', ne: 'भुक्तानी थपियो' }));
  };

  const handleMarkFullyPaid = (rec: CarBookingRecord) => {
    playTapSound();
    const balances = calculateCarBookingBalances(rec.totalAmount, rec.totalAmount);
    const updated: CarBookingRecord = {
      ...rec,
      advanceAmount: balances.advanceAmount,
      remainingBalance: 0,
      paymentStatus: 'paid',
      updatedAt: Date.now(),
    };
    const { allRecords } = saveCarBookingRecord(updated);
    setRecords(allRecords);
    showToast?.(L({ en: 'Full payment marked', hi: 'पूरा भुगतान दर्ज हो गया', ne: 'पूरा भुक्तानी भयो' }));
  };

  const handleExecuteDelete = async () => {
    if (!confirmDelete) return;
    playTapSound();
    const { record, mode } = confirmDelete;
    setConfirmDelete(null);
    if (selectedRecordId === record.id) {
      setSelectedRecordId(null);
    }

    if (mode === 'permanent') {
      const nextList = await permanentlyDeleteCarBookingRecord(record.id);
      setRecords(nextList);
      showToast?.(
        L({
          en: 'Booking permanently deleted',
          hi: 'बुकिंग स्थायी रूप से हटाई गई',
          ne: 'बुकिङ स्थायी रूपमा मेटियो',
        })
      );
    } else {
      const nextList = deleteCarBookingRecord(record.id);
      setRecords(nextList);
      showToast?.(
        L({
          en: 'Moved to Recycle Bin (30-day restore available)',
          hi: 'Recycle Bin में भेजा गया (वापस Restore कर सकते हैं)',
          ne: 'Recycle Bin मा पठाइयो (Restore गर्न सकिन्छ)',
        })
      );
    }
  };

  const handleCallCustomer = (rec: CarBookingRecord) => {
    playTapSound();
    const callUrl = formatCarBookingCallUrl(rec.customerMobile);
    if (!callUrl) {
      showToast?.(L({ en: 'Customer mobile number not added', hi: 'ग्राहक का मोबाइल नंबर दर्ज नहीं है', ne: 'मोबाइल नम्बर राखिएको छैन' }));
      return;
    }
    openExternalUrl(callUrl);
  };

  const handleWhatsAppShare = async (rec: CarBookingRecord) => {
    playTapSound();
    await shareCarBookingReceipt(rec, 'whatsapp', language);
    showToast?.(L({ en: 'Opening WhatsApp confirmation slip', hi: 'WhatsApp पर बुकिंग संदेश खुल रहा है', ne: 'WhatsApp खोल्दैछ' }));
  };

  const handleNativeShare = async (rec: CarBookingRecord) => {
    playTapSound();
    const res = await shareCarBookingReceipt(rec, 'text', language);
    if (res.method === 'clipboard') {
      showToast?.(L({ en: 'Booking slip copied to clipboard', hi: 'बुकिंग विवरण कॉपी हो गया', ne: 'बुकिङ विवरण कपी भयो' }));
    } else {
      showToast?.(L({ en: 'Sharing booking slip', hi: 'बुकिंग विवरण शेयर हो रहा है', ne: 'बुकिङ शेयर हुँदैछ' }));
    }
  };

  const handleDownloadPdf = (rec: CarBookingRecord) => {
    playTapSound();
    downloadCarBookingReceiptPDF(rec);
    showToast?.(L({ en: 'PDF Receipt downloaded', hi: 'PDF रसीद डाउनलोड हो गई', ne: 'PDF रसिद डाउनलोड भयो' }));
  };

  const handlePrint = (rec: CarBookingRecord) => {
    playTapSound();
    printCarBookingReceipt(rec);
  };

  return (
    <div
      className="w-full space-y-4 pb-6 select-none"
      aria-label="Car Booking Manager"
    >
      {/* Top Action Header */}
      <div className="neu-card rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-sm">
            <Car className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate">
              {L({
                en: 'Car Booking Manager',
                hi: 'कार बुकिंग मैनेजर',
                ne: 'कार बुकिङ म्यानेजर',
                bho: 'कार बुकिंग मैनेजर',
                mai: 'कार बुकिंग मैनेजर',
              })}
            </h1>
            <p className="text-[11px] font-medium text-[#68758A] dark:text-[#94A3B8] truncate">
              {L({
                en: 'Offline-first bookings, due tracking & WhatsApp slip',
                hi: 'बुकिंग, Advance, बाकी पैसा व रसीद हिसाब',
                ne: 'बुकिङ, Advance, बाँकी रकम र रसिद हिसाब',
              })}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 ml-auto">
          {onOpenRecycleBin && (
            <button
              type="button"
              onClick={() => {
                playTapSound();
                onOpenRecycleBin();
              }}
              aria-label="Open Recycle Bin"
              data-testid="cb-open-recycle-bin"
              className="min-h-[40px] px-3 rounded-xl neu-btn text-xs font-bold text-[#475569] dark:text-[#CBD5E1] flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{L({ en: 'Bin', hi: 'Recycle Bin', ne: 'Recycle Bin' })}</span>
            </button>
          )}

          <button
            type="button"
            onClick={openNewForm}
            data-testid="cb-new-booking-btn"
            className="min-h-[40px] px-3.5 rounded-xl neu-btn-blue text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer shadow-sm"
          >
            <Plus className="w-4 h-4" />
            <span>{L({ en: 'New Booking', hi: 'नई बुकिंग', ne: 'नयाँ बुकिङ' })}</span>
          </button>
        </div>
      </div>

      {/* 4 KPI Dashboard Cards */}
      <div className="grid grid-cols-2 gap-2.5">
        <div className="neu-card rounded-2xl p-3">
          <p className="text-[11px] font-bold text-[#68758A] dark:text-[#94A3B8]">
            {L({ en: 'Total Bookings', hi: 'कुल बुकिंग', ne: 'कुल बुकिङ' })}
          </p>
          <p
            data-testid="cb-stat-total"
            className="text-lg font-extrabold text-[#18243A] dark:text-[#EFF4FB] tabular-nums mt-0.5"
          >
            {stats.totalBookings}
          </p>
        </div>

        <div className="neu-card rounded-2xl p-3">
          <p className="text-[11px] font-bold text-[#68758A] dark:text-[#94A3B8]">
            {L({ en: 'Upcoming / Ongoing', hi: 'आने वाली / चालू', ne: 'आगामी / चालु' })}
          </p>
          <p
            data-testid="cb-stat-active"
            className="text-lg font-extrabold text-[#1D4ED8] dark:text-[#93C5FD] tabular-nums mt-0.5"
          >
            {stats.upcomingCount + stats.ongoingCount}
          </p>
        </div>

        <div className="neu-card rounded-2xl p-3">
          <p className="text-[11px] font-bold text-[#68758A] dark:text-[#94A3B8]">
            {L({ en: 'Total Booking Value', hi: 'कुल बुकिंग राशि', ne: 'कुल बुकिङ रकम' })}
          </p>
          <p
            data-testid="cb-stat-value"
            className="text-base font-extrabold text-[#047857] dark:text-[#6EE7B7] tabular-nums mt-0.5 truncate"
          >
            {formatMoneyAmount(stats.totalBookingValue, currency)}
          </p>
        </div>

        <div className="neu-card rounded-2xl p-3">
          <p className="text-[11px] font-bold text-[#68758A] dark:text-[#94A3B8]">
            {L({ en: 'Remaining Due (बाकी)', hi: 'कुल बाकी पैसा', ne: 'जम्मा बाँकी रकम' })}
          </p>
          <p
            data-testid="cb-stat-due"
            className="text-base font-extrabold text-[#B91C1C] dark:text-[#FCA5A5] tabular-nums mt-0.5 truncate"
          >
            {formatMoneyAmount(stats.totalRemainingBalance, currency)}
          </p>
        </div>
      </div>

      {/* Search & Filter Controls */}
      <div className="neu-card rounded-2xl p-3 space-y-2.5">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#68758A] dark:text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={L({
                en: 'Search name, Booking ID, route, phone...',
                hi: 'नाम, Booking ID, स्थान या मोबाइल खोजें...',
                ne: 'नाम, Booking ID, स्थान वा फोन खोज्नुहोस्...',
              })}
              aria-label="Search car bookings"
              data-testid="cb-search-input"
              className="w-full min-h-[42px] neu-inset rounded-xl pl-9 pr-8 py-2 text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] placeholder-[#68758A] dark:placeholder-[#94A3B8] outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg flex items-center justify-center text-[#68758A] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="min-w-[138px] max-w-[170px] shrink-0">
            <NepaliBSDatePicker
              value={dateFilter}
              onChange={(iso) => setDateFilter(iso)}
              language={language}
              testId="cb-date-filter"
              placeholder={L({ en: 'Date', hi: 'तारीख', ne: 'मिति' })}
              buttonClassName="neu-inset !border-0 !bg-transparent !min-h-[42px] !rounded-xl text-xs"
            />
          </div>
          {dateFilter && (
            <button
              type="button"
              onClick={() => setDateFilter('')}
              aria-label="Clear date filter"
              className="min-h-[42px] px-2.5 rounded-xl neu-btn text-xs font-bold text-[#68758A] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Status Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-none">
          {(['all', 'upcoming', 'ongoing', 'completed', 'cancelled'] as const).map((st) => {
            const active = statusFilter === st;
            const label =
              st === 'all'
                ? L({ en: 'All', hi: 'सभी', ne: 'सबै' })
                : getStatusLabel(st);
            return (
              <button
                key={st}
                type="button"
                onClick={() => {
                  playTapSound();
                  setStatusFilter(st);
                }}
                data-testid={`cb-filter-${st}`}
                className={`min-h-[34px] px-3 rounded-xl text-[11px] font-bold whitespace-nowrap cursor-pointer transition-colors ${
                  active
                    ? 'neu-btn-blue text-white'
                    : 'neu-btn text-[#68758A] dark:text-[#94A3B8]'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Bookings List */}
      {filteredRecords.length === 0 ? (
        <div className="neu-card rounded-2xl p-6 text-center space-y-3" data-testid="cb-empty-state">
          <div className="w-12 h-12 mx-auto rounded-2xl neu-inset-sm flex items-center justify-center text-[#1D4ED8] dark:text-[#93C5FD]">
            <Car className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h2 className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
              {records.length === 0
                ? L({ en: 'No Car Bookings Yet', hi: 'अभी कोई कार बुकिंग नहीं है', ne: 'अहिले कुनै कार बुकिङ छैन' })
                : L({ en: 'No Matching Bookings', hi: 'कोई मिलती-जुलती बुकिंग नहीं मिली', ne: 'खोजिए अनुसार बुकिङ भेटिएन' })}
            </h2>
            <p className="text-xs text-[#68758A] dark:text-[#94A3B8]">
              {records.length === 0
                ? L({
                    en: 'Add your first customer booking with route, schedule, advance payment & balance tracking.',
                    hi: 'नई बुकिंग जोड़ने के लिए "+ नई बुकिंग" बटन दबाएं।',
                    ne: 'नयाँ कार बुकिङ थप्न "+ नयाँ बुकिङ" बटन थिच्नुहोस्।',
                  })
                : L({
                    en: 'Try clearing the search text or status/date filters.',
                    hi: 'खोज शब्द या फ़िल्टर बदलकर देखें।',
                  })}
            </p>
          </div>
          {records.length === 0 && (
            <button
              type="button"
              onClick={openNewForm}
              className="min-h-[42px] px-4 rounded-xl neu-btn-blue text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{L({ en: 'Add First Booking', hi: 'पहली बुकिंग जोड़ें', ne: 'पहिलो बुकिङ थप्नुहोस्' })}</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3" data-testid="cb-booking-list">
          {filteredRecords.slice(0, visibleCount).map((rec) => {
            const cur = rec.currency || currency;
            const callUrl = formatCarBookingCallUrl(rec.customerMobile);
            return (
              <div
                key={rec.id}
                data-testid={`cb-card-${rec.id}`}
                className="neu-card rounded-2xl p-3.5 space-y-3"
              >
                {/* Top Identity Row */}
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {rec.customerPhoto ? (
                      <LazyImage
                        src={rec.customerPhoto}
                        alt={rec.customerName}
                        className="w-11 h-11 rounded-xl object-cover border border-[#CBD5E1] dark:border-[#334155] shrink-0"
                      />
                    ) : (
                      <div className="w-11 h-11 rounded-xl bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 flex items-center justify-center font-extrabold text-sm shrink-0">
                        {(rec.customerName || 'C').charAt(0).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                          {rec.id}
                        </span>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${getStatusBadgeStyle(
                            rec.bookingStatus
                          )}`}
                        >
                          {getStatusLabel(rec.bookingStatus)}
                        </span>
                      </div>
                      <h3 className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate mt-1">
                        {rec.customerName}
                      </h3>
                      {rec.customerMobile && (
                        <p className="text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8]">
                          {rec.customerMobile}
                        </p>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      playTapSound();
                      setSelectedRecordId(rec.id);
                    }}
                    aria-label={`View details for ${rec.customerName}`}
                    data-testid={`cb-details-btn-${rec.id}`}
                    className="min-h-[34px] px-2.5 rounded-xl neu-btn text-[11px] font-bold text-[#1D4ED8] dark:text-[#93C5FD] shrink-0 cursor-pointer"
                  >
                    {L({ en: 'Details', hi: 'विवरण', ne: 'विवरण' })}
                  </button>
                </div>

                {/* Route & Schedule Box */}
                <div className="neu-inset-sm rounded-xl p-2.5 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] flex-wrap">
                    <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span className="truncate">{rec.fromLocation}</span>
                    <ArrowRight className="w-3.5 h-3.5 text-[#68758A] shrink-0" />
                    <span className="truncate">{rec.toLocation}</span>
                  </div>

                  <div className="flex items-center flex-wrap gap-x-3 gap-y-1 text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="w-3 h-3" />
                      {calendarSystem === 'bs' && rec.journeyBsDate
                        ? `BS ${rec.journeyBsDate} (${formatIsoAdDate(rec.journeyDate, 'en')})`
                        : `${rec.journeyDate}${rec.journeyBsDate ? ` (BS ${rec.journeyBsDate})` : ''}`}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {formatJourneyTime12h(rec.journeyTime)}
                    </span>
                  </div>

                  {(rec.journeyPurpose || rec.vehicleInfo) && (
                    <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] truncate">
                      {rec.journeyPurpose ? `${L({ en: 'Purpose', hi: 'उद्देश्य', ne: 'उद्देश्य' })}: ${rec.journeyPurpose}` : ''}
                      {rec.journeyPurpose && rec.vehicleInfo ? ' · ' : ''}
                      {rec.vehicleInfo ? `🚗 ${rec.vehicleInfo}` : ''}
                    </p>
                  )}
                </div>

                {/* Payment 3-Column Row */}
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-xl bg-slate-100/80 dark:bg-slate-800/60 p-2">
                    <p className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8]">
                      {L({ en: 'Total', hi: 'कुल कीमत', ne: 'कुल रकम' })}
                    </p>
                    <p className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] tabular-nums">
                      {formatMoneyAmount(rec.totalAmount, cur)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 p-2">
                    <p className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                      {L({ en: 'Advance', hi: 'Advance', ne: 'Advance' })}
                    </p>
                    <p className="text-xs font-extrabold text-emerald-800 dark:text-emerald-200 tabular-nums">
                      {formatMoneyAmount(rec.advanceAmount, cur)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 p-2">
                    <p className="text-[10px] font-bold text-rose-700 dark:text-rose-300">
                      {L({ en: 'Remaining Due', hi: 'बाकी पैसा', ne: 'बाँकी रकम' })}
                    </p>
                    <p className="text-xs font-extrabold text-rose-800 dark:text-rose-200 tabular-nums">
                      {formatMoneyAmount(rec.remainingBalance, cur)}
                    </p>
                  </div>
                </div>

                {/* Quick Action Strip */}
                <div className="flex items-center justify-between gap-1.5 pt-0.5 flex-wrap">
                  <div className="flex items-center gap-1.5">
                    {callUrl ? (
                      <a
                        href={callUrl}
                        onClick={(e) => {
                          e.preventDefault();
                          handleCallCustomer(rec);
                        }}
                        aria-label={`Call ${rec.customerName}`}
                        data-testid={`cb-call-btn-${rec.id}`}
                        className="min-h-[36px] px-2.5 rounded-xl bg-emerald-600 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer hover:bg-emerald-700"
                      >
                        <Phone className="w-3.5 h-3.5" />
                        <span>{L({ en: 'Call', hi: 'Call', ne: 'Call' })}</span>
                      </a>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleCallCustomer(rec)}
                        aria-label={`Call ${rec.customerName}`}
                        className="min-h-[36px] px-2.5 rounded-xl neu-btn text-[#68758A] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer opacity-70"
                      >
                        <Phone className="w-3.5 h-3.5" />
                        <span>{L({ en: 'Call', hi: 'Call', ne: 'Call' })}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => void handleWhatsAppShare(rec)}
                      aria-label={`Share ${rec.customerName}`}
                      data-testid={`cb-whatsapp-btn-${rec.id}`}
                      className="min-h-[36px] px-2.5 rounded-xl bg-green-600 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer hover:bg-green-700"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>{L({ en: 'Share', hi: 'शेयर', ne: 'सेयर' })}</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleDownloadPdf(rec)}
                      aria-label={`Download PDF receipt for ${rec.customerName}`}
                      data-testid={`cb-pdf-btn-${rec.id}`}
                      className="min-h-[36px] min-w-[36px] px-2 rounded-xl neu-btn text-[#1D4ED8] dark:text-[#93C5FD] flex items-center justify-center cursor-pointer"
                    >
                      <FileDown className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditForm(rec)}
                      aria-label={`Edit booking ${rec.customerName}`}
                      data-testid={`cb-edit-btn-${rec.id}`}
                      className="min-h-[36px] min-w-[36px] px-2 rounded-xl neu-btn text-[#475569] dark:text-[#CBD5E1] flex items-center justify-center cursor-pointer"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        playTapSound();
                        setConfirmDelete({ record: rec, mode: 'recycle' });
                      }}
                      aria-label={`Delete booking ${rec.customerName}`}
                      data-testid={`cb-delete-btn-${rec.id}`}
                      className="min-h-[36px] min-w-[36px] px-2 rounded-xl neu-btn text-rose-600 dark:text-rose-400 flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
          {filteredRecords.length > visibleCount && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  setVisibleCount((prev) => prev + 20);
                }}
                className="min-h-[40px] px-4 py-2 rounded-xl neu-btn text-xs font-extrabold text-[#1D4ED8] dark:text-[#93C5FD] cursor-pointer"
              >
                {L({
                  en: `Show More (${filteredRecords.length - visibleCount} more)`,
                  hi: `और देखें (${filteredRecords.length - visibleCount} शेष)`,
                  ne: `थप हेर्नुहोस् (${filteredRecords.length - visibleCount} बाँकी)`,
                })}
              </button>
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* ADD / EDIT BOOKING MODAL                                            */}
      {/* =================================================================== */}
      {isFormOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={editingRecord ? 'Edit Car Booking' : 'New Car Booking'}
        >
          <div className="w-full max-w-lg max-h-[92dvh] bg-[#EAF0F8] dark:bg-[#151E2E] rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="px-4 py-3.5 bg-white/80 dark:bg-[#1E293B] border-b border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Car className="w-5 h-5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <h2 className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate">
                  {editingRecord
                    ? L({ en: `Edit Booking (${editingRecord.id})`, hi: `बुकिंग संपादित करें (${editingRecord.id})` })
                    : L({ en: 'New Car Booking', hi: 'नई कार बुकिंग फॉर्म', ne: 'नयाँ कार बुकिङ फारम' })}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  setIsFormOpen(false);
                  setEditingRecord(null);
                }}
                aria-label="Close booking form"
                className="w-9 h-9 rounded-xl neu-btn flex items-center justify-center text-[#68758A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Form Body */}
            <form onSubmit={handleSaveBooking} className="flex-1 overflow-y-auto p-4 space-y-4">
              {formError && (
                <div
                  data-testid="cb-form-error"
                  className="rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 px-3 py-2.5 text-xs font-bold text-rose-700 dark:text-rose-200"
                >
                  {formError}
                </div>
              )}

              {/* 1. Customer Details */}
              <div className="neu-card rounded-2xl p-3.5 space-y-3">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-indigo-700 dark:text-indigo-300 flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5" />
                  <span>{L({ en: '1. Customer Details', hi: '1. ग्राहक विवरण (Customer Details)', ne: '1. ग्राहक विवरण' })}</span>
                </h3>

                {/* Customer Photo Capture / Gallery */}
                <div className="flex items-center gap-3">
                  <div className="relative w-16 h-16 rounded-2xl border-2 border-dashed border-indigo-300 dark:border-indigo-700 bg-white dark:bg-[#0F172A] overflow-hidden flex items-center justify-center shrink-0">
                    {customerPhoto ? (
                      <>
                        <LazyImage src={customerPhoto} alt="Customer preview" className="w-full h-full object-cover" />
                        <button
                          type="button"
                          onClick={() => setCustomerPhoto('')}
                          aria-label="Remove customer photo"
                          className="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-rose-600 text-white text-xs flex items-center justify-center cursor-pointer"
                        >
                          ×
                        </button>
                      </>
                    ) : (
                      <User className="w-6 h-6 text-slate-400" />
                    )}
                  </div>
                  <div className="space-y-1.5 flex-1">
                    <p className="text-[11px] font-bold text-[#475569] dark:text-[#94A3B8]">
                      {isPhotoProcessing
                        ? L({ en: 'Processing photo...', hi: 'फोटो तैयार हो रहा है...' })
                        : L({ en: 'Customer Photo (Camera / Gallery)', hi: 'ग्राहक का फोटो (कैमरा / गैलरी)' })}
                    </p>
                    <div className="flex items-center gap-2 flex-wrap">
                      <label className="min-h-[34px] px-2.5 rounded-xl neu-btn text-[11px] font-bold text-indigo-700 dark:text-indigo-300 inline-flex items-center gap-1 cursor-pointer">
                        <ImageIcon className="w-3.5 h-3.5" />
                        <span>{L({ en: 'Gallery', hi: 'गैलरी', ne: 'ग्यालरी' })}</span>
                        <input
                          type="file"
                          accept="image/*"
                          onChange={handlePhotoFileChange}
                          className="hidden"
                        />
                      </label>
                      <label className="min-h-[34px] px-2.5 rounded-xl neu-btn text-[11px] font-bold text-[#475569] dark:text-[#CBD5E1] inline-flex items-center gap-1 cursor-pointer">
                        <Camera className="w-3.5 h-3.5" />
                        <span>{L({ en: 'Camera', hi: 'कैमरा', ne: 'क्यामरा' })}</span>
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          onChange={handlePhotoFileChange}
                          className="hidden"
                        />
                      </label>
                    </div>
                  </div>
                </div>

                <div className="space-y-2.5">
                  <div>
                    <label htmlFor="cb-customer-name" className="block text-[11px] font-bold text-[#475569] dark:text-[#94A3B8] mb-1">
                      {L({ en: 'Customer Name *', hi: 'ग्राहक का नाम (Customer Name) *', ne: 'ग्राहकको नाम *' })}
                    </label>
                    <input
                      id="cb-customer-name"
                      type="text"
                      value={customerName}
                      onChange={(e) => {
                        setFormError(null);
                        setCustomerName(e.target.value);
                      }}
                      placeholder={L({ en: 'Enter full name', hi: 'ग्राहक का पूरा नाम लिखें' })}
                      className="w-full min-h-[42px] neu-inset rounded-xl px-3 py-2 text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] outline-none"
                    />
                  </div>

                  <div>
                    <label htmlFor="cb-customer-mobile" className="block text-[11px] font-bold text-[#475569] dark:text-[#94A3B8] mb-1">
                      {L({ en: 'Mobile Number', hi: 'मोबाइल नंबर (Mobile Number)', ne: 'मोबाइल नम्बर' })}
                    </label>
                    <input
                      id="cb-customer-mobile"
                      type="tel"
                      inputMode="tel"
                      value={customerMobile}
                      onChange={(e) => {
                        setFormError(null);
                        setCustomerMobile(e.target.value);
                      }}
                      placeholder="+977 98..."
                      className="w-full min-h-[42px] neu-inset rounded-xl px-3 py-2 text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] outline-none"
                    />
                  </div>

                  <div>
                    <label htmlFor="cb-customer-address" className="block text-[11px] font-bold text-[#475569] dark:text-[#94A3B8] mb-1">
                      {L({ en: 'Full Address', hi: 'पूरा पता (Full Address)', ne: 'पूरा ठेगाना' })}
                    </label>
                    <input
                      id="cb-customer-address"
                      type="text"
                      value={customerAddress}
                      onChange={(e) => setCustomerAddress(e.target.value)}
                      placeholder={L({ en: 'Village / Ward / City', hi: 'गाँव / वार्ड / शहर का नाम' })}
                      className="w-full min-h-[42px] neu-inset rounded-xl px-3 py-2 text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* 2. Journey Details */}
              <div className="neu-card rounded-2xl p-3.5 space-y-2.5">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-indigo-700 dark:text-indigo-300 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5" />
                  <span>{L({ en: '2. Journey Details', hi: '2. यात्रा विवरण (Journey Details)', ne: '2. यात्रा विवरण' })}</span>
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="cb-from-location" className="block text-[11px] font-bold text-[#475569] dark:text-[#94A3B8] mb-1">
                      {L({ en: 'From Location (कहाँ से जाना है?) *', hi: 'कहाँ से जाना है? *', ne: 'कहाँबाट जाने? *' })}
                    </label>
                    <input
                      id="cb-from-location"
                      type="text"
                      value={fromLocation}
                      onChange={(e) => {
                        setFormError(null);
                        setFromLocation(e.target.value);
                      }}
                      placeholder={L({ en: 'Pickup point', hi: 'शुरुआती स्थान' })}
                      className="w-full min-h-[42px] neu-inset rounded-xl px-3 py-2 text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] outline-none"
                    />
                  </div>

                  <div>
                    <label htmlFor="cb-to-location" className="block text-[11px] font-bold text-[#475569] dark:text-[#94A3B8] mb-1">
                      {L({ en: 'To Location (कहाँ तक जाना है?) *', hi: 'कहाँ तक जाना है? *', ne: 'कहाँसम्म जाने? *' })}
                    </label>
                    <input
                      id="cb-to-location"
                      type="text"
                      value={toLocation}
                      onChange={(e) => {
                        setFormError(null);
                        setToLocation(e.target.value);
                      }}
                      placeholder={L({ en: 'Destination', hi: 'गंतव्य स्थान' })}
                      className="w-full min-h-[42px] neu-inset rounded-xl px-3 py-2 text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] outline-none"
                    />
                  </div>
                </div>

                <div className="space-y-2.5" data-testid="cb-dual-date-section">
                  <div>
                    <span className="block text-[11px] font-bold text-[#475569] dark:text-[#94A3B8] mb-1">
                      {calendarSystem === 'ad'
                        ? L({
                            en: 'Journey Date (AD Calendar) *',
                            hi: 'यात्रा की तारीख (AD कैलेंडर) *',
                            ne: 'यात्रा मिति (AD पात्रो) *',
                            bho: 'यात्रा के तारीख (AD कैलेंडर) *',
                            mai: 'यात्राक तिथि (AD कैलेंडर) *',
                          })
                        : L({
                            en: 'Nepali Date (BS) *',
                            hi: 'नेपाली तारीख (BS) *',
                            ne: 'नेपाली मिति (BS) *',
                            bho: 'नेपाली तारीख (BS) *',
                            mai: 'नेपाली तिथि (BS) *',
                          })}
                    </span>
                    <NepaliBSDatePicker
                      value={journeyDate}
                      onChange={(iso) => {
                        setFormError(null);
                        setJourneyDate(iso);
                      }}
                      language={language}
                      testId="cb-primary-date-picker"
                      buttonClassName="neu-inset !border-0 !bg-transparent !min-h-[42px] !rounded-xl"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label htmlFor="cb-journey-date" className="block text-[11px] font-bold text-[#475569] dark:text-[#94A3B8] mb-1">
                        {L({
                          en: 'English Date (AD) *',
                          hi: 'अंग्रेजी तारीख (AD) *',
                          ne: 'अंग्रेजी मिति (AD) *',
                          bho: 'अंग्रेजी तारीख (AD) *',
                          mai: 'अंग्रेजी तिथि (AD) *',
                        })}
                      </label>
                      <input
                        id="cb-journey-date"
                        type="date"
                        value={journeyDate}
                        onChange={(e) => {
                          setFormError(null);
                          setJourneyDate(e.target.value);
                        }}
                        className="w-full min-h-[42px] neu-inset rounded-xl px-2.5 py-2 text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] outline-none"
                      />
                    </div>

                    <div>
                      <label htmlFor="cb-journey-time" className="block text-[11px] font-bold text-[#475569] dark:text-[#94A3B8] mb-1">
                        {L({ en: 'Departure Time *', hi: 'जाने का समय *', ne: 'जाने समय *' })}
                      </label>
                      <input
                        id="cb-journey-time"
                        type="time"
                        value={journeyTime}
                        onChange={(e) => {
                          setFormError(null);
                          setJourneyTime(e.target.value);
                        }}
                        className="w-full min-h-[42px] neu-inset rounded-xl px-2.5 py-2 text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] outline-none"
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label htmlFor="cb-journey-purpose" className="block text-[11px] font-bold text-[#475569] dark:text-[#94A3B8] mb-1">
                    {L({
                      en: 'Purpose of Journey (किस काम के लिए?)',
                      hi: 'यात्रा का उद्देश्य (किस काम के लिए कार बुक की गई है?)',
                      ne: 'यात्राको उद्देश्य',
                    })}
                  </label>
                  <input
                    id="cb-journey-purpose"
                    type="text"
                    value={journeyPurpose}
                    onChange={(e) => setJourneyPurpose(e.target.value)}
                    placeholder={L({
                      en: 'e.g. Wedding, Airport drop, Hospital, Tour',
                      hi: 'जैसे: शादी, एयरपोर्ट, अस्पताल, परिवार यात्रा',
                    })}
                    className="w-full min-h-[42px] neu-inset rounded-xl px-3 py-2 text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="cb-vehicle-info" className="block text-[11px] font-bold text-[#475569] dark:text-[#94A3B8] mb-1">
                    {L({ en: 'Car / Vehicle Name & Number (Optional)', hi: 'कार का नाम / नंबर (वैकल्पिक)' })}
                  </label>
                  <input
                    id="cb-vehicle-info"
                    type="text"
                    value={vehicleInfo}
                    onChange={(e) => setVehicleInfo(e.target.value)}
                    placeholder={L({ en: 'e.g. Scorpio / Swift / Ba 2 Cha...', hi: 'जैसे: स्विफ्ट / स्कॉर्पियो / गाड़ी नंबर' })}
                    className="w-full min-h-[42px] neu-inset rounded-xl px-3 py-2 text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] outline-none"
                  />
                </div>
              </div>

              {/* 3. Payment Details */}
              <div className="neu-card rounded-2xl p-3.5 space-y-3">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-indigo-700 dark:text-indigo-300 flex items-center gap-1.5">
                  <Wallet className="w-3.5 h-3.5" />
                  <span>{L({ en: '3. Payment Details', hi: '3. भुगतान विवरण (Payment Details)', ne: '3. भुक्तानी विवरण' })}</span>
                </h3>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="cb-total-amount" className="block text-[11px] font-bold text-[#475569] dark:text-[#94A3B8] mb-1">
                      {L({
                        en: 'Total Booking Price *',
                        hi: 'कुल कार बुकिंग कीमत *',
                        ne: 'कुल कार बुकिङ रकम *',
                      })}
                    </label>
                    <input
                      id="cb-total-amount"
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="any"
                      value={totalAmountInput}
                      onChange={(e) => {
                        setFormError(null);
                        setTotalAmountInput(e.target.value);
                      }}
                      placeholder="0"
                      className="w-full min-h-[42px] neu-inset rounded-xl px-3 py-2 text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] outline-none tabular-nums"
                    />
                  </div>

                  <div>
                    <label htmlFor="cb-advance-amount" className="block text-[11px] font-bold text-[#475569] dark:text-[#94A3B8] mb-1">
                      {L({ en: 'Advance Payment', hi: 'Advance Payment (जमा)', ne: 'Advance रकम' })}
                    </label>
                    <input
                      id="cb-advance-amount"
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="any"
                      value={advanceAmountInput}
                      onChange={(e) => {
                        setFormError(null);
                        setAdvanceAmountInput(e.target.value);
                      }}
                      placeholder="0"
                      className="w-full min-h-[42px] neu-inset rounded-xl px-3 py-2 text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] outline-none tabular-nums"
                    />
                  </div>
                </div>

                {/* Live Formula Box: बाकी पैसा = कुल कार बुकिंग कीमत - Advance Payment */}
                <div
                  data-testid="cb-live-remaining-box"
                  className="rounded-xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 p-3 flex items-center justify-between gap-2"
                >
                  <div>
                    <p className="text-[11px] font-extrabold text-indigo-900 dark:text-indigo-200">
                      {L({ en: 'बाकी पैसा (Remaining Balance)', hi: 'बाकी पैसा (कुल कीमत - Advance)', ne: 'बाँकी रकम (कुल - Advance)' })}
                    </p>
                    <p className="text-[10px] font-semibold text-indigo-700 dark:text-indigo-300">
                      {liveBalance.paymentStatus === 'paid'
                        ? L({ en: 'Fully Paid', hi: 'पूरा भुगतान हो गया' })
                        : liveBalance.paymentStatus === 'partial'
                        ? L({ en: 'Partially Paid', hi: 'आंशिक भुगतान (Advance जमा)' })
                        : L({ en: 'Unpaid', hi: 'बाकी भुगतान शेष' })}
                    </p>
                  </div>
                  <p
                    data-testid="cb-live-remaining-value"
                    className="text-base font-extrabold text-indigo-900 dark:text-indigo-100 tabular-nums"
                  >
                    {formatMoneyAmount(liveBalance.remainingBalance, editingRecord?.currency || currency)}
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="cb-booking-status" className="block text-[11px] font-bold text-[#475569] dark:text-[#94A3B8] mb-1">
                      {L({ en: 'Booking Status', hi: 'बुकिंग स्थिति' })}
                    </label>
                    <select
                      id="cb-booking-status"
                      value={bookingStatus}
                      onChange={(e) => setBookingStatus(e.target.value as CarBookingStatus)}
                      className="w-full min-h-[42px] neu-inset rounded-xl px-3 py-2 text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] outline-none"
                    >
                      <option value="upcoming">{getStatusLabel('upcoming')}</option>
                      <option value="ongoing">{getStatusLabel('ongoing')}</option>
                      <option value="completed">{getStatusLabel('completed')}</option>
                      <option value="cancelled">{getStatusLabel('cancelled')}</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="cb-notes" className="block text-[11px] font-bold text-[#475569] dark:text-[#94A3B8] mb-1">
                      {L({ en: 'Notes (Optional)', hi: 'अतिरिक्त नोट्स' })}
                    </label>
                    <input
                      id="cb-notes"
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder={L({ en: 'Any special instructions', hi: 'कोई विशेष जानकारी' })}
                      className="w-full min-h-[42px] neu-inset rounded-xl px-3 py-2 text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Form Submit Buttons */}
              <div className="flex items-center gap-2.5 pt-1 pb-2">
                <button
                  type="button"
                  onClick={() => {
                    playTapSound();
                    setIsFormOpen(false);
                    setEditingRecord(null);
                  }}
                  className="flex-1 min-h-[44px] rounded-xl neu-btn text-xs font-bold text-[#475569] dark:text-[#CBD5E1] cursor-pointer"
                >
                  {L({ en: 'Cancel', hi: 'रद्द करें', ne: 'रद्द गर्नुहोस्' })}
                </button>
                <button
                  type="submit"
                  disabled={isSavingBooking}
                  data-testid="cb-save-booking-btn"
                  className="flex-[2] min-h-[44px] rounded-xl neu-btn-blue text-white text-xs font-extrabold cursor-pointer shadow-sm disabled:opacity-60"
                >
                  {editingRecord
                    ? L({ en: 'Update Booking', hi: 'बुकिंग अपडेट करें', ne: 'बुकिङ अपडेट गर्नुहोस्' })
                    : L({ en: 'Save Booking', hi: 'बुकिंग सहेजें', ne: 'बुकिङ सेभ गर्नुहोस्' })}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* BOOKING DETAILS & COMMUNICATION MODAL                               */}
      {/* =================================================================== */}
      {selectedRecord && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Booking details ${selectedRecord.id}`}
        >
          <div className="w-full max-w-lg max-h-[92dvh] bg-[#EAF0F8] dark:bg-[#151E2E] rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden">
            {/* Header */}
            <div className="px-4 py-3.5 bg-white/80 dark:bg-[#1E293B] border-b border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="text-[10px] font-mono font-extrabold text-indigo-700 dark:text-indigo-300">
                  {selectedRecord.id}
                </span>
                <h2 className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate">
                  {selectedRecord.customerName}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  setSelectedRecordId(null);
                }}
                aria-label="Close booking details"
                className="w-9 h-9 rounded-xl neu-btn flex items-center justify-center text-[#68758A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
              {/* Customer Photo + Identity */}
              <div className="neu-card rounded-2xl p-3.5 flex items-center gap-3">
                {selectedRecord.customerPhoto ? (
                  <LazyImage
                    src={selectedRecord.customerPhoto}
                    alt={selectedRecord.customerName}
                    className="w-16 h-16 rounded-2xl object-cover border border-slate-300 dark:border-slate-700 shrink-0"
                  />
                ) : (
                  <div className="w-16 h-16 rounded-2xl bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 flex items-center justify-center font-extrabold text-xl shrink-0">
                    {(selectedRecord.customerName || 'C').charAt(0).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate">
                    {selectedRecord.customerName}
                  </p>
                  {selectedRecord.customerMobile && (
                    <p className="text-xs font-bold text-[#1D4ED8] dark:text-[#93C5FD]">
                      {selectedRecord.customerMobile}
                    </p>
                  )}
                  {selectedRecord.customerAddress && (
                    <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8]">
                      {selectedRecord.customerAddress}
                    </p>
                  )}
                </div>
              </div>

              {/* Status Quick Toggle */}
              <div className="neu-card rounded-2xl p-3 space-y-2">
                <p className="text-[11px] font-bold text-[#68758A] dark:text-[#94A3B8]">
                  {L({ en: 'Booking Status', hi: 'बुकिंग स्थिति बदलें', ne: 'बुकिङ अवस्था' })}
                </p>
                <div className="grid grid-cols-4 gap-1.5">
                  {(['upcoming', 'ongoing', 'completed', 'cancelled'] as const).map((st) => {
                    const active = selectedRecord.bookingStatus === st;
                    return (
                      <button
                        key={st}
                        type="button"
                        onClick={() => handleQuickStatusChange(selectedRecord, st)}
                        className={`min-h-[34px] px-1.5 rounded-xl text-[11px] font-bold cursor-pointer ${
                          active
                            ? 'neu-btn-blue text-white'
                            : 'neu-btn text-[#68758A] dark:text-[#94A3B8]'
                        }`}
                      >
                        {getStatusLabel(st)}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Journey Details */}
              <div className="neu-card rounded-2xl p-3.5 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-700">
                  <span className="font-bold text-[#68758A] dark:text-[#94A3B8]">
                    {L({ en: 'Route', hi: 'यात्रा मार्ग' })}
                  </span>
                  <span className="font-extrabold text-[#18243A] dark:text-[#EFF4FB] text-right">
                    {selectedRecord.fromLocation} → {selectedRecord.toLocation}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[#68758A] dark:text-[#94A3B8]">
                    {L({ en: 'Date', hi: 'यात्रा की तारीख' })}
                  </span>
                  <span className="font-bold text-[#18243A] dark:text-[#EFF4FB] text-right">
                    {selectedRecord.journeyDate}
                    {selectedRecord.journeyBsDate ? ` (BS ${selectedRecord.journeyBsDate})` : ''}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[#68758A] dark:text-[#94A3B8]">
                    {L({ en: 'Departure Time', hi: 'जाने का समय' })}
                  </span>
                  <span className="font-bold text-[#18243A] dark:text-[#EFF4FB]">
                    {formatJourneyTime12h(selectedRecord.journeyTime)}
                  </span>
                </div>
                {selectedRecord.journeyPurpose && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[#68758A] dark:text-[#94A3B8]">
                      {L({ en: 'Purpose', hi: 'यात्रा का उद्देश्य' })}
                    </span>
                    <span className="font-bold text-[#18243A] dark:text-[#EFF4FB] text-right">
                      {selectedRecord.journeyPurpose}
                    </span>
                  </div>
                )}
                {selectedRecord.vehicleInfo && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[#68758A] dark:text-[#94A3B8]">
                      {L({ en: 'Car / Vehicle', hi: 'कार / वाहन' })}
                    </span>
                    <span className="font-bold text-[#18243A] dark:text-[#EFF4FB] text-right">
                      {selectedRecord.vehicleInfo}
                    </span>
                  </div>
                )}
                {selectedRecord.notes && (
                  <div className="pt-1 text-[11px] text-[#68758A] dark:text-[#94A3B8]">
                    <strong>{L({ en: 'Notes', hi: 'नोट्स' })}:</strong> {selectedRecord.notes}
                  </div>
                )}
              </div>

              {/* Payment Summary & Quick Settlement */}
              <div className="neu-card rounded-2xl p-3.5 space-y-2.5">
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-xl bg-slate-100/80 dark:bg-slate-800/60 p-2">
                    <p className="text-[10px] font-bold text-[#68758A]">
                      {L({ en: 'Total Price', hi: 'कुल कीमत' })}
                    </p>
                    <p className="text-xs font-extrabold tabular-nums">
                      {formatMoneyAmount(selectedRecord.totalAmount, selectedRecord.currency)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 p-2">
                    <p className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                      {L({ en: 'Advance', hi: 'Advance' })}
                    </p>
                    <p className="text-xs font-extrabold text-emerald-800 dark:text-emerald-200 tabular-nums">
                      {formatMoneyAmount(selectedRecord.advanceAmount, selectedRecord.currency)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 p-2">
                    <p className="text-[10px] font-bold text-rose-700 dark:text-rose-300">
                      {L({ en: 'Remaining Due', hi: 'बाकी पैसा' })}
                    </p>
                    <p
                      data-testid="cb-detail-remaining"
                      className="text-xs font-extrabold text-rose-800 dark:text-rose-200 tabular-nums"
                    >
                      {formatMoneyAmount(selectedRecord.remainingBalance, selectedRecord.currency)}
                    </p>
                  </div>
                </div>

                {selectedRecord.remainingBalance > 0 && (
                  <div className="flex items-center gap-2 pt-1">
                    <input
                      type="number"
                      inputMode="decimal"
                      min="1"
                      value={extraAdvanceInput}
                      onChange={(e) => setExtraAdvanceInput(e.target.value)}
                      placeholder={L({ en: 'Add payment', hi: 'जमा राशि जोड़ें' })}
                      aria-label="Additional payment amount"
                      className="flex-1 min-h-[38px] neu-inset rounded-xl px-3 py-1.5 text-xs font-bold outline-none tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() => handleAddExtraAdvance(selectedRecord)}
                      className="min-h-[38px] px-3 rounded-xl neu-btn text-[11px] font-extrabold text-emerald-700 dark:text-emerald-300 cursor-pointer"
                    >
                      {L({ en: '+ Add', hi: '+ जोड़ें' })}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMarkFullyPaid(selectedRecord)}
                      className="min-h-[38px] px-2.5 rounded-xl bg-emerald-600 text-white text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{L({ en: 'Full Paid', hi: 'चुकता' })}</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Customer Communication & Receipt Actions */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleCallCustomer(selectedRecord)}
                  className="min-h-[42px] rounded-xl bg-emerald-600 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Phone className="w-4 h-4" />
                  <span>{L({ en: 'Call Customer', hi: 'ग्राहक को कॉल करें' })}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleWhatsAppShare(selectedRecord)}
                  className="min-h-[42px] rounded-xl bg-green-600 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>{L({ en: 'Share Slip', hi: 'स्लिप शेयर करें' })}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadPdf(selectedRecord)}
                  className="min-h-[42px] rounded-xl neu-btn text-xs font-extrabold text-[#1D4ED8] dark:text-[#93C5FD] flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <FileDown className="w-4 h-4" />
                  <span>{L({ en: 'Download PDF', hi: 'PDF रसीद' })}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handlePrint(selectedRecord)}
                  className="min-h-[42px] rounded-xl neu-btn text-xs font-extrabold text-[#475569] dark:text-[#CBD5E1] flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  <span>{L({ en: 'Print Slip', hi: 'प्रिंट रसीद' })}</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => void handleNativeShare(selectedRecord)}
                className="w-full min-h-[40px] rounded-xl neu-btn text-xs font-bold text-[#475569] dark:text-[#CBD5E1] flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Share2 className="w-4 h-4" />
                <span>{L({ en: 'Share Booking Text / Copy', hi: 'बुकिंग विवरण शेयर / कॉपी करें' })}</span>
              </button>

              {/* Edit & Delete Management */}
              <div className="grid grid-cols-3 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => openEditForm(selectedRecord)}
                  className="min-h-[40px] rounded-xl neu-btn text-[11px] font-extrabold text-[#18243A] dark:text-[#EFF4FB] flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>{L({ en: 'Edit', hi: 'Edit' })}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    playTapSound();
                    setConfirmDelete({ record: selectedRecord, mode: 'recycle' });
                  }}
                  data-testid="cb-detail-recycle-btn"
                  className="min-h-[40px] rounded-xl neu-btn text-[11px] font-extrabold text-amber-700 dark:text-amber-300 flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{L({ en: 'Recycle Bin', hi: 'Recycle Bin' })}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    playTapSound();
                    setConfirmDelete({ record: selectedRecord, mode: 'permanent' });
                  }}
                  data-testid="cb-detail-perm-delete-btn"
                  className="min-h-[40px] rounded-xl neu-btn text-[11px] font-extrabold text-rose-700 dark:text-rose-400 flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{L({ en: 'Delete Forever', hi: 'स्थायी डिलीट' })}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* INLINE DELETE CONFIRMATION DIALOG (RECYCLE BIN / PERMANENT)         */}
      {/* =================================================================== */}
      {confirmDelete && (
        <div
          className="fixed inset-0 z-[60] bg-slate-900/65 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm booking deletion"
        >
          <div className="w-full max-w-sm neu-card rounded-3xl p-5 space-y-4">
            <div className="space-y-1.5">
              <h3 className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                {confirmDelete.mode === 'permanent'
                  ? L({ en: 'Permanently Delete Booking?', hi: 'बुकिंग हमेशा के लिए हटाएं?' })
                  : L({ en: 'Move Booking to Recycle Bin?', hi: 'बुकिंग को Recycle Bin में भेजें?' })}
              </h3>
              <p className="text-xs text-[#68758A] dark:text-[#94A3B8] leading-relaxed">
                {confirmDelete.mode === 'permanent'
                  ? L({
                      en: `This will permanently delete "${confirmDelete.record.customerName}" (${confirmDelete.record.id}) and it cannot be restored.`,
                      hi: `"${confirmDelete.record.customerName}" (${confirmDelete.record.id}) हमेशा के लिए हट जाएगी और वापस Restore नहीं हो सकेगी।`,
                    })
                  : L({
                      en: `"${confirmDelete.record.customerName}" (${confirmDelete.record.id}) will be moved to the Recycle Bin so you can Restore it later if needed.`,
                      hi: `"${confirmDelete.record.customerName}" (${confirmDelete.record.id}) Recycle Bin में जाएगी ताकि गलती से डिलीट होने पर वापस Restore कर सकें।`,
                    })}
              </p>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="flex-1 min-h-[42px] rounded-xl neu-btn text-xs font-bold text-[#475569] dark:text-[#CBD5E1] cursor-pointer"
              >
                {L({ en: 'Cancel', hi: 'नहीं' })}
              </button>
              <button
                type="button"
                onClick={() => void handleExecuteDelete()}
                data-testid="cb-confirm-delete-btn"
                className="flex-1 min-h-[42px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold cursor-pointer"
              >
                {confirmDelete.mode === 'permanent'
                  ? L({ en: 'Delete Forever', hi: 'स्थायी हटाएं' })
                  : L({ en: 'Move to Bin', hi: 'Recycle Bin में भेजें' })}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
