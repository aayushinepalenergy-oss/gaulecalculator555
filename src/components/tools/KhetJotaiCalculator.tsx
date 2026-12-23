/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * 🚜 खेती एवं ट्रैक्टर हिसाब — Khet Jotai – Tractor Time & Rent Calculator
 *
 * Production module integrated into GAULE CALCULATOR:
 * - Reliable wall-clock timestamp timer (screen OFF / minimize / restart recovery)
 * - Exact proportional NPR rent formula: (Total Working Seconds / 3600) * Hourly Rate
 * - Zero paused-time billing, zero automatic round-up
 * - 100% offline per-UID local storage + existing Firebase SyncEngine
 * - Full History (Search by Farmer Name, Mobile, Date), Edit, Delete
 * - Official Printable, PDF & Shareable Receipt
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  Square,
  RotateCcw,
  Save,
  History,
  Clock,
  Search,
  FileDown,
  Printer,
  Share2,
  Pencil,
  Trash2,
  X,
  CheckCircle2,
  User,
  Phone,
  MapPin,
  Calendar,
  Tractor,
  MessageCircle,
} from 'lucide-react';
import { KhetJotaiActiveJob, KhetJotaiRecord, Language } from '../../types';
import {
  buildKhetJotaiRecordFromJob,
  calculateExactTractorRent,
  computeKhetJotaiLiveMetrics,
  createIdleKhetJotaiJob,
  filterKhetJotaiRecords,
  formatNprAmount,
  formatReadableDuration,
  formatTimeClock,
  getTodayIsoDate,
  pauseKhetJotaiJob,
  recalculateEditedKhetJotaiRecord,
  resumeKhetJotaiJob,
  splitSecondsToDuration,
  startKhetJotaiJob,
  stopKhetJotaiJob,
} from '../../utils/khetJotaiEngine';
import {
  deleteKhetJotaiRecord,
  getActiveKhetJotaiOwnerUid,
  getLastKhetJotaiHourlyRate,
  getStoredActiveKhetJotaiJob,
  getStoredKhetJotaiRecords,
  persistActiveKhetJotaiJob,
  saveKhetJotaiRecord,
  setLastKhetJotaiHourlyRate,
} from '../../utils/khetJotaiStorage';
import {
  downloadKhetJotaiReceiptPDF,
  printKhetJotaiReceipt,
  shareKhetJotaiReceipt,
} from '../../utils/khetJotaiReceipt';
import { formatDateToBS } from '../../utils/nepaliCalendar';
import { NepaliBSDatePicker } from '../common/NepaliBSDatePicker';
import { useCalendarSystem, formatIsoAdDate } from '../../utils/calendarPreference';
import { syncEngine } from '../../firebase/syncEngine';

interface KhetJotaiCalculatorProps {
  language: Language;
  showToast?: (msg: string) => void;
}

const RATE_PRESETS = [800, 1000, 1200, 1500, 2000];

function safeBsDate(adIsoDate: string): string {
  try {
    return formatDateToBS(adIsoDate) || '';
  } catch {
    return '';
  }
}

export const KhetJotaiCalculator: React.FC<KhetJotaiCalculatorProps> = ({
  language,
  showToast,
}) => {
  const isHindiLike = language === 'hi' || language === 'ne' || language === 'bho' || language === 'mai';
  const ownerUid = getActiveKhetJotaiOwnerUid();
  const [calendarSystem] = useCalendarSystem();

  const [activeTab, setActiveTab] = useState<'timer' | 'history'>('timer');
  const [records, setRecords] = useState<KhetJotaiRecord[]>(() => getStoredKhetJotaiRecords());
  const [recoveredNotice, setRecoveredNotice] = useState<boolean>(false);

  const [activeJob, setActiveJob] = useState<KhetJotaiActiveJob>(() => {
    const restored = getStoredActiveKhetJotaiJob();
    if (restored && restored.status !== 'idle') {
      return restored;
    }
    return createIdleKhetJotaiJob(ownerUid, {
      hourlyRate: getLastKhetJotaiHourlyRate(),
      date: getTodayIsoDate(),
    });
  });

  const [rateInputText, setRateInputText] = useState<string>(() =>
    String(activeJob.hourlyRate || getLastKhetJotaiHourlyRate())
  );
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [formError, setFormError] = useState<string | null>(null);

  // History search & filters
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [dateFilter, setDateFilter] = useState<string>('');

  // Selected record for Receipt / Detail modal
  const [selectedRecord, setSelectedRecord] = useState<KhetJotaiRecord | null>(null);

  // Edit record modal state
  const [editingRecord, setEditingRecord] = useState<KhetJotaiRecord | null>(null);
  const [editFarmerName, setEditFarmerName] = useState<string>('');
  const [editFarmerMobile, setEditFarmerMobile] = useState<string>('');
  const [editVillage, setEditVillage] = useState<string>('');
  const [editDate, setEditDate] = useState<string>('');
  const [editTractorOwner, setEditTractorOwner] = useState<string>('');
  const [editHourlyRate, setEditHourlyRate] = useState<string>('');
  const [editHours, setEditHours] = useState<string>('0');
  const [editMinutes, setEditMinutes] = useState<string>('0');
  const [editSeconds, setEditSeconds] = useState<string>('0');

  // Inline delete confirmation state (never uses window.confirm)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const didCheckRecoveryRef = useRef(false);

  // Detect recovered running/paused job on mount
  useEffect(() => {
    if (didCheckRecoveryRef.current) return;
    didCheckRecoveryRef.current = true;
    if (activeJob.status === 'running' || activeJob.status === 'paused') {
      setRecoveredNotice(true);
    }
  }, [activeJob.status]);

  // Persist active job on every state transition or field edit for crash/restart/screen-off recovery
  useEffect(() => {
    persistActiveKhetJotaiJob(activeJob);
  }, [activeJob]);

  // High-reliability wall-clock tick + visibility/focus resync
  useEffect(() => {
    const syncClock = () => setNowMs(Date.now());
    syncClock();

    let timer: ReturnType<typeof setInterval> | null = null;
    if (activeJob.status === 'running' || activeJob.status === 'paused') {
      timer = setInterval(syncClock, 250);
    }

    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        syncClock();
      }
    };

    window.addEventListener('focus', syncClock);
    window.addEventListener('pageshow', syncClock);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      if (timer) clearInterval(timer);
      window.removeEventListener('focus', syncClock);
      window.removeEventListener('pageshow', syncClock);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [activeJob.status]);

  // Listen to Firebase SyncEngine updates for multi-device / login merges
  useEffect(() => {
    const unsub = syncEngine.onDataUpdate((cat) => {
      if (cat === 'khetJotai') {
        setRecords(getStoredKhetJotaiRecords());
      }
    });
    return unsub;
  }, []);

  const liveMetrics = useMemo(
    () => computeKhetJotaiLiveMetrics(activeJob, nowMs),
    [activeJob, nowMs]
  );

  const bsDateDisplay = useMemo(() => safeBsDate(activeJob.date), [activeJob.date]);

  const filteredRecords = useMemo(
    () => filterKhetJotaiRecords(records, searchQuery, dateFilter),
    [records, searchQuery, dateFilter]
  );

  const filteredSummary = useMemo(() => {
    const totalSeconds = filteredRecords.reduce((sum, r) => sum + (r.totalWorkingSeconds || 0), 0);
    const totalAmount = filteredRecords.reduce((sum, r) => sum + (r.finalAmount || 0), 0);
    return {
      count: filteredRecords.length,
      totalSeconds,
      totalAmount: Math.round((totalAmount + Number.EPSILON) * 100) / 100,
    };
  }, [filteredRecords]);

  const savedRecordForActiveJob = useMemo(() => {
    if (!activeJob.savedRecordId) return null;
    return records.find((r) => r.id === activeJob.savedRecordId) || null;
  }, [activeJob.savedRecordId, records]);

  // Field update helper
  const updateJobField = useCallback(
    <K extends keyof KhetJotaiActiveJob>(field: K, value: KhetJotaiActiveJob[K]) => {
      setFormError(null);
      setActiveJob((prev) => ({
        ...prev,
        [field]: value,
        updatedAt: Date.now(),
      }));
    },
    []
  );

  const handleHourlyRateChange = (raw: string) => {
    setRateInputText(raw);
    const parsed = parseFloat(raw);
    if (Number.isFinite(parsed) && parsed >= 0) {
      updateJobField('hourlyRate', parsed);
      if (parsed > 0) setLastKhetJotaiHourlyRate(parsed);
    } else if (raw.trim() === '') {
      updateJobField('hourlyRate', 0);
    }
  };

  // Timer controls
  const handleStart = () => {
    const parsedRate = parseFloat(rateInputText);
    if (!Number.isFinite(parsedRate) || parsedRate <= 0) {
      setFormError(
        isHindiLike
          ? 'कृपया सही प्रति घंटा किराया (NPR) दर्ज करें।'
          : 'Please enter a valid hourly rent rate in NPR.'
      );
      return;
    }
    setFormError(null);
    setRecoveredNotice(false);
    setLastKhetJotaiHourlyRate(parsedRate);
    const ts = Date.now();
    setNowMs(ts);
    setActiveJob((prev) => startKhetJotaiJob({ ...prev, hourlyRate: parsedRate, ownerUid }, ts));
    showToast?.(isHindiLike ? 'ट्रैक्टर टाइमर शुरू हो गया' : 'Tractor timer started');
  };

  const handlePause = () => {
    const ts = Date.now();
    setNowMs(ts);
    setActiveJob((prev) => pauseKhetJotaiJob(prev, ts));
    showToast?.(
      isHindiLike ? 'टाइमर रोका गया (रुका समय बिल में नहीं जुड़ेगा)' : 'Timer paused (paused time excluded)'
    );
  };

  const handleResume = () => {
    const ts = Date.now();
    setNowMs(ts);
    setActiveJob((prev) => resumeKhetJotaiJob(prev, ts));
    showToast?.(isHindiLike ? 'टाइमर फिर से चालू हुआ' : 'Timer resumed');
  };

  const handleStop = () => {
    const ts = Date.now();
    setNowMs(ts);
    setActiveJob((prev) => stopKhetJotaiJob(prev, ts));
    showToast?.(
      isHindiLike ? 'काम समाप्त — अंतिम बिल तैयार है' : 'Work stopped — final bill calculated'
    );
  };

  const handleSaveJob = () => {
    if (activeJob.status !== 'stopped') return;
    if (activeJob.hourlyRate <= 0) {
      setFormError(
        isHindiLike ? 'कृपया प्रति घंटा किराया (NPR) दर्ज करें।' : 'Please enter hourly rate in NPR.'
      );
      return;
    }

    const ts = Date.now();
    const bs = safeBsDate(activeJob.date);
    const recordToSave = buildKhetJotaiRecordFromJob(
      { ...activeJob, ownerUid },
      bs,
      ts
    );

    const { saved, isDuplicateUpdate, allRecords } = saveKhetJotaiRecord(recordToSave);
    setRecords(allRecords);
    setActiveJob((prev) => ({
      ...prev,
      savedRecordId: saved.id,
      updatedAt: ts,
    }));
    setFormError(null);

    showToast?.(
      isDuplicateUpdate
        ? isHindiLike
          ? 'मौजूदा रिकॉर्ड अपडेट हो गया (डुप्लिकेट नहीं बना)'
          : 'Existing record updated (duplicate prevented)'
        : isHindiLike
        ? 'खेत जोताई बिल सुरक्षित हो गया'
        : 'Tractor rent record saved offline'
    );
  };

  const handleStartNewJob = () => {
    const keepRate = activeJob.hourlyRate > 0 ? activeJob.hourlyRate : getLastKhetJotaiHourlyRate();
    const keepTractorOwner = activeJob.tractorOwnerName;
    const fresh = createIdleKhetJotaiJob(ownerUid, {
      hourlyRate: keepRate,
      tractorOwnerName: keepTractorOwner,
      date: getTodayIsoDate(),
    });
    setActiveJob(fresh);
    setRateInputText(String(keepRate));
    setRecoveredNotice(false);
    setFormError(null);
    setNowMs(Date.now());
  };

  // Edit record handlers
  const openEditModal = (rec: KhetJotaiRecord) => {
    setEditingRecord(rec);
    setEditFarmerName(rec.farmerName);
    setEditFarmerMobile(rec.farmerMobile);
    setEditVillage(rec.villageAddress);
    setEditDate(rec.date);
    setEditTractorOwner(rec.tractorOwnerName || '');
    setEditHourlyRate(String(rec.hourlyRate));
    setEditHours(String(rec.workingHours));
    setEditMinutes(String(rec.workingMinutes));
    setEditSeconds(String(rec.workingSeconds));
  };

  const editPreviewAmount = useMemo(() => {
    const h = Math.max(0, parseInt(editHours || '0', 10) || 0);
    const m = Math.max(0, Math.min(59, parseInt(editMinutes || '0', 10) || 0));
    const s = Math.max(0, Math.min(59, parseInt(editSeconds || '0', 10) || 0));
    const r = Math.max(0, parseFloat(editHourlyRate || '0') || 0);
    return calculateExactTractorRent(h * 3600 + m * 60 + s, r);
  }, [editHours, editMinutes, editSeconds, editHourlyRate]);

  const handleCommitEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRecord) return;
    const rate = parseFloat(editHourlyRate);
    if (!Number.isFinite(rate) || rate <= 0) return;

    const updated = recalculateEditedKhetJotaiRecord(editingRecord, {
      farmerName: editFarmerName,
      farmerMobile: editFarmerMobile,
      villageAddress: editVillage,
      date: editDate,
      bsDate: safeBsDate(editDate),
      tractorOwnerName: editTractorOwner,
      hourlyRate: rate,
      workingHours: Math.max(0, parseInt(editHours || '0', 10) || 0),
      workingMinutes: Math.max(0, Math.min(59, parseInt(editMinutes || '0', 10) || 0)),
      workingSeconds: Math.max(0, Math.min(59, parseInt(editSeconds || '0', 10) || 0)),
    });

    const { saved, allRecords } = saveKhetJotaiRecord(updated);
    setRecords(allRecords);
    if (selectedRecord?.id === saved.id) {
      setSelectedRecord(saved);
    }
    setEditingRecord(null);
    showToast?.(isHindiLike ? 'रिकॉर्ड अपडेट हो गया' : 'Record updated');
  };

  const handleConfirmDelete = (id: string) => {
    const next = deleteKhetJotaiRecord(id);
    setRecords(next);
    setConfirmDeleteId(null);
    if (selectedRecord?.id === id) setSelectedRecord(null);
    if (activeJob.savedRecordId === id) {
      setActiveJob((prev) => ({ ...prev, savedRecordId: null }));
    }
    showToast?.(isHindiLike ? 'रिकॉर्ड हटा दिया गया' : 'Record deleted');
  };

  // Receipt actions
  const handleDownloadPdf = (rec: KhetJotaiRecord) => {
    const file = downloadKhetJotaiReceiptPDF(rec);
    showToast?.(isHindiLike ? `PDF रसीद सेव हुई: ${file}` : `PDF saved: ${file}`);
  };

  const handlePrint = (rec: KhetJotaiRecord) => {
    printKhetJotaiReceipt(rec);
    showToast?.(isHindiLike ? 'प्रिंट विंडो खुल रही है...' : 'Opening print dialog...');
  };

  const handleShare = async (rec: KhetJotaiRecord, mode: 'text' | 'pdf' | 'whatsapp' = 'text') => {
    const res = await shareKhetJotaiReceipt(rec, mode);
    if (res.method === 'clipboard') {
      showToast?.(isHindiLike ? 'रसीद कॉपी हो गई — अब कहीं भी पेस्ट करें' : 'Receipt copied to clipboard');
    } else if (res.shared) {
      showToast?.(isHindiLike ? 'रसीद शेयर हो रही है' : 'Sharing receipt');
    }
  };

  const statusText = useMemo(() => {
    if (activeJob.status === 'running') {
      return isHindiLike ? 'काम चल रहा है · समय चालू' : 'Running · Counting Working Time';
    }
    if (activeJob.status === 'paused') {
      return isHindiLike ? 'रोका गया · बिलिंग रुकी है' : 'Paused · Working Time Frozen';
    }
    if (activeJob.status === 'stopped') {
      return isHindiLike ? 'काम पूरा हुआ · अंतिम बिल' : 'Stopped · Final Bill Ready';
    }
    return isHindiLike ? 'शुरू करने के लिए तैयार' : 'Ready to Start';
  }, [activeJob.status, isHindiLike]);

  return (
    <div
      className="w-full max-w-6xl mx-auto pb-8 space-y-5"
      aria-label="Khet Jotai Tractor Time and Rent Calculator"
    >
      {/* Top Workspace Header + Segmented Tabs */}
      <div className="space-y-3">
        <div>
          <h1 className="text-xl font-bold text-[#0F172A] dark:text-[#F8FAFC] tracking-tight">
            {isHindiLike ? '🚜 खेती एवं ट्रैक्टर हिसाब' : '🚜 Khet Jotai – Tractor Rent'}
          </h1>
          <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5">
            {isHindiLike
              ? 'सटीक सेकंड-आधारित प्रति घंटा किराया (NPR) · 100% ऑफ़लाइन'
              : 'Exact proportional hourly billing (NPR) · 100% offline & auto-synced'}
          </p>
        </div>

        {/* Segmented Control Tabs */}
        <div
          className="grid grid-cols-2 p-1 rounded-xl bg-[#E2E8F0]/80 dark:bg-[#1E293B]"
          role="tablist"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'timer'}
            data-testid="kj-tab-timer"
            onClick={() => setActiveTab('timer')}
            className={`min-h-[42px] px-3 rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'timer'
                ? 'bg-white dark:bg-[#0F172A] text-[#14532D] dark:text-[#86EFAC] shadow-xs'
                : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-white'
            }`}
          >
            <Clock className="w-4 h-4 shrink-0" />
            <span>{isHindiLike ? 'लाइव टाइमर' : 'Live Timer'}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'history'}
            data-testid="kj-tab-history"
            onClick={() => setActiveTab('history')}
            className={`min-h-[42px] px-3 rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'history'
                ? 'bg-white dark:bg-[#0F172A] text-[#14532D] dark:text-[#86EFAC] shadow-xs'
                : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-white'
            }`}
          >
            <History className="w-4 h-4 shrink-0" />
            <span>
              {isHindiLike ? 'इतिहास' : 'History'} ({records.length})
            </span>
          </button>
        </div>
      </div>

      {/* Recovered Active Session Notice */}
      {recoveredNotice && activeTab === 'timer' && (
        <div
          data-testid="kj-recovered-banner"
          className="rounded-xl border border-[#BBF7D0] dark:border-[#1E4D31] bg-[#F0FDF4] dark:bg-[#0E2417] px-4 py-3 flex items-center justify-between gap-3 text-xs sm:text-sm text-[#14532D] dark:text-[#BBF7D0]"
        >
          <span>
            {isHindiLike
              ? 'पिछला चल रहा / रुका हुआ ट्रैक्टर काम सुरक्षित रूप से वापस लोड हो गया है।'
              : 'Your previous active tractor session was recovered accurately from saved timestamps.'}
          </span>
          <button
            type="button"
            onClick={() => setRecoveredNotice(false)}
            aria-label="Dismiss recovery notice"
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-[#DCFCE7] dark:hover:bg-[#163823] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 1: LIVE TIMER & FARMER DETAILS                                    */}
      {/* ===================================================================== */}
      {activeTab === 'timer' && (
        <div className="space-y-4">
          {/* PRIMARY CARD: LIVE TIMER, CONTROLS & FINAL BILL */}
          <div className="space-y-4">
            {/* Main Live Timer Card (Focal Anchor) */}
            <section
              className="rounded-2xl border border-[#CBD5E1] dark:border-[#1E293B] bg-white dark:bg-[#111B2E] p-4 sm:p-5 shadow-xs overflow-hidden"
              aria-label="Live Tractor Timer"
            >
              {/* Status & Start Timestamp Metadata Line (Zero-pill clean text) */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold pb-3 border-b border-[#E2E8F0] dark:border-[#1E293B]">
                <div
                  data-testid="kj-status-text"
                  className={`flex items-center gap-2 ${
                    activeJob.status === 'running'
                      ? 'text-[#15803D] dark:text-[#4ADE80]'
                      : activeJob.status === 'paused'
                      ? 'text-[#B45309] dark:text-[#FBBF24]'
                      : activeJob.status === 'stopped'
                      ? 'text-[#1D4ED8] dark:text-[#60A5FA]'
                      : 'text-[#64748B] dark:text-[#94A3B8]'
                  }`}
                >
                  {activeJob.status === 'running' && (
                    <span
                      className="inline-block w-2.5 h-2.5 rounded-full bg-[#16A34A]"
                      aria-hidden="true"
                    />
                  )}
                  <span>{statusText}</span>
                </div>

                <div className="text-[#475569] dark:text-[#94A3B8] font-mono tabular-nums">
                  {activeJob.startTime
                    ? `${isHindiLike ? 'शुरू' : 'Start'}: ${formatTimeClock(activeJob.startTime)}`
                    : `${isHindiLike ? 'दर' : 'Rate'}: NPR ${formatNprAmount(activeJob.hourlyRate)}/hr`}
                  {activeJob.endTime ? ` · ${isHindiLike ? 'बंद' : 'End'}: ${formatTimeClock(activeJob.endTime)}` : ''}
                </div>
              </div>

              {/* Giant Live Timer Display */}
              <div className="py-5 text-center">
                <p className="text-xs font-medium text-[#64748B] dark:text-[#94A3B8] mb-1">
                  {isHindiLike ? 'कुल कार्य समय (घंटा : मिनट : सेकंड)' : 'Total Working Time (HH:MM:SS)'}
                </p>
                <div
                  data-testid="kj-live-timer"
                  className="text-5xl font-mono font-extrabold tabular-nums tracking-tight text-[#0F172A] dark:text-[#F8FAFC]"
                >
                  {liveMetrics.working.hhmmss}
                </div>
                <p
                  data-testid="kj-working-breakdown"
                  className="mt-1.5 text-sm font-medium text-[#475569] dark:text-[#94A3B8] tabular-nums"
                >
                  {liveMetrics.working.hours} {isHindiLike ? 'घंटा' : 'hr'} ·{' '}
                  {liveMetrics.working.minutes} {isHindiLike ? 'मिनट' : 'min'} ·{' '}
                  {liveMetrics.working.seconds} {isHindiLike ? 'सेकंड' : 'sec'}
                </p>
              </div>

              {/* Live Rent & Paused Time Readout Strip */}
              <div className="grid grid-cols-2 gap-3 pt-4 border-t border-[#E2E8F0] dark:border-[#1E293B]">
                <div className="rounded-xl bg-[#F0FDF4] dark:bg-[#0D2316] border border-[#BBF7D0] dark:border-[#1E4D31] p-3 min-w-0">
                  <p className="text-[11px] font-semibold text-[#166534] dark:text-[#86EFAC]">
                    {isHindiLike ? 'कुल देय राशि (NPR)' : 'Total Payable (NPR)'}
                  </p>
                  <p
                    data-testid="kj-payable-amount"
                    className="mt-1 text-xl font-extrabold font-mono tabular-nums text-[#14532D] dark:text-[#DCFCE7] truncate"
                  >
                    NPR {formatNprAmount(liveMetrics.payableAmount)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#166534]/80 dark:text-[#86EFAC]/80 tabular-nums">
                    @ NPR {formatNprAmount(activeJob.hourlyRate)} / {isHindiLike ? 'घंटा' : 'hr'}
                  </p>
                </div>

                <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#162033] border border-[#E2E8F0] dark:border-[#24324B] p-3 min-w-0">
                  <p className="text-[11px] font-semibold text-[#475569] dark:text-[#CBD5E1]">
                    {isHindiLike ? 'रुका समय (बिल फ्री)' : 'Paused (Not Billed)'}
                  </p>
                  <p
                    data-testid="kj-paused-time"
                    className="mt-1 text-xl font-bold font-mono tabular-nums text-[#334155] dark:text-[#E2E8F0]"
                  >
                    {liveMetrics.paused.hhmmss}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                    {activeJob.pauseIntervals.length}{' '}
                    {isHindiLike ? 'बार रोका गया' : activeJob.pauseIntervals.length === 1 ? 'pause' : 'pauses'}
                  </p>
                </div>
              </div>

              {formError && (
                <p
                  role="alert"
                  className="mt-4 text-xs sm:text-sm font-semibold text-[#B91C1C] dark:text-[#FCA5A5]"
                >
                  {formError}
                </p>
              )}

              {/* Primary Large Operator Action Buttons */}
              <div className="mt-4">
                {activeJob.status === 'idle' && (
                  <button
                    type="button"
                    data-testid="kj-btn-start"
                    onClick={handleStart}
                    className="w-full min-h-[54px] px-4 rounded-xl bg-[#15803D] hover:bg-[#166534] active:scale-[0.99] text-white text-base font-bold flex items-center justify-center gap-2 shadow-sm transition-all whitespace-nowrap cursor-pointer"
                  >
                    <Play className="w-5 h-5 fill-current shrink-0" />
                    <span>{isHindiLike ? 'शुरू करें (START)' : 'START WORK'}</span>
                  </button>
                )}

                {activeJob.status === 'running' && (
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      data-testid="kj-btn-pause"
                      onClick={handlePause}
                      className="min-h-[54px] px-3 rounded-xl bg-[#D97706] hover:bg-[#B45309] active:scale-[0.99] text-white text-sm font-bold flex items-center justify-center gap-1.5 shadow-sm transition-all whitespace-nowrap cursor-pointer"
                    >
                      <Pause className="w-4 h-4 shrink-0" />
                      <span>{isHindiLike ? 'रोकें (PAUSE)' : 'PAUSE'}</span>
                    </button>
                    <button
                      type="button"
                      data-testid="kj-btn-stop"
                      onClick={handleStop}
                      className="min-h-[54px] px-3 rounded-xl bg-[#DC2626] hover:bg-[#B91C1C] active:scale-[0.99] text-white text-sm font-bold flex items-center justify-center gap-1.5 shadow-sm transition-all whitespace-nowrap cursor-pointer"
                    >
                      <Square className="w-4 h-4 fill-current shrink-0" />
                      <span>{isHindiLike ? 'बंद करें (STOP)' : 'STOP'}</span>
                    </button>
                  </div>
                )}

                {activeJob.status === 'paused' && (
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      data-testid="kj-btn-resume"
                      onClick={handleResume}
                      className="min-h-[54px] px-3 rounded-xl bg-[#15803D] hover:bg-[#166534] active:scale-[0.99] text-white text-sm font-bold flex items-center justify-center gap-1.5 shadow-sm transition-all whitespace-nowrap cursor-pointer"
                    >
                      <Play className="w-4 h-4 fill-current shrink-0" />
                      <span>{isHindiLike ? 'चालू करें (RESUME)' : 'RESUME'}</span>
                    </button>
                    <button
                      type="button"
                      data-testid="kj-btn-stop"
                      onClick={handleStop}
                      className="min-h-[54px] px-3 rounded-xl bg-[#DC2626] hover:bg-[#B91C1C] active:scale-[0.99] text-white text-sm font-bold flex items-center justify-center gap-1.5 shadow-sm transition-all whitespace-nowrap cursor-pointer"
                    >
                      <Square className="w-4 h-4 fill-current shrink-0" />
                      <span>{isHindiLike ? 'बंद करें (STOP)' : 'STOP'}</span>
                    </button>
                  </div>
                )}

                {activeJob.status === 'stopped' && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <button
                        type="button"
                        data-testid="kj-btn-save"
                        onClick={handleSaveJob}
                        className={`min-h-[54px] rounded-xl text-white text-base font-bold flex items-center justify-center gap-2 shadow-sm transition-all cursor-pointer ${
                          savedRecordForActiveJob
                            ? 'bg-[#15803D] hover:bg-[#166534]'
                            : 'bg-[#1D4ED8] hover:bg-[#1E40AF]'
                        }`}
                      >
                        {savedRecordForActiveJob ? (
                          <>
                            <CheckCircle2 className="w-5 h-5" />
                            <span>{isHindiLike ? 'सेव हो गया · अपडेट करें' : 'Saved · Update Record'}</span>
                          </>
                        ) : (
                          <>
                            <Save className="w-5 h-5" />
                            <span>{isHindiLike ? 'बिल सेव करें' : 'Save Calculation'}</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        data-testid="kj-btn-new-job"
                        onClick={handleStartNewJob}
                        className="min-h-[54px] rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#1E293B] hover:bg-[#F1F5F9] dark:hover:bg-[#273549] text-[#0F172A] dark:text-[#F8FAFC] text-base font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                      >
                        <RotateCcw className="w-4 h-4" />
                        <span>{isHindiLike ? 'नया काम शुरू करें' : 'New Job'}</span>
                      </button>
                    </div>

                    {/* Instant Receipt Actions for Stopped / Saved Bill */}
                    <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#1E293B] flex flex-wrap items-center gap-2">
                      {(() => {
                        const previewRec =
                          savedRecordForActiveJob ||
                          buildKhetJotaiRecordFromJob(
                            { ...activeJob, ownerUid },
                            bsDateDisplay,
                            activeJob.endTime || nowMs
                          );
                        return (
                          <>
                            <button
                              type="button"
                              data-testid="kj-btn-open-receipt"
                              onClick={() => setSelectedRecord(previewRec)}
                              className="min-h-[44px] px-3.5 rounded-xl bg-[#F1F5F9] dark:bg-[#1E293B] hover:bg-[#E2E8F0] dark:hover:bg-[#334155] text-[#0F172A] dark:text-[#F8FAFC] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                            >
                              <Tractor className="w-4 h-4 text-[#15803D] dark:text-[#4ADE80]" />
                              <span>{isHindiLike ? 'रसीद देखें' : 'View Receipt'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownloadPdf(previewRec)}
                              className="min-h-[44px] px-3.5 rounded-xl bg-[#F1F5F9] dark:bg-[#1E293B] hover:bg-[#E2E8F0] dark:hover:bg-[#334155] text-[#0F172A] dark:text-[#F8FAFC] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                            >
                              <FileDown className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" />
                              <span>PDF</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handlePrint(previewRec)}
                              className="min-h-[44px] px-3.5 rounded-xl bg-[#F1F5F9] dark:bg-[#1E293B] hover:bg-[#E2E8F0] dark:hover:bg-[#334155] text-[#0F172A] dark:text-[#F8FAFC] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                            >
                              <Printer className="w-4 h-4 text-[#475569] dark:text-[#CBD5E1]" />
                              <span>{isHindiLike ? 'प्रिंट' : 'Print'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleShare(previewRec, 'text')}
                              className="min-h-[44px] px-3.5 rounded-xl bg-[#F1F5F9] dark:bg-[#1E293B] hover:bg-[#E2E8F0] dark:hover:bg-[#334155] text-[#0F172A] dark:text-[#F8FAFC] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                            >
                              <Share2 className="w-4 h-4 text-[#15803D] dark:text-[#4ADE80]" />
                              <span>{isHindiLike ? 'शेयर' : 'Share'}</span>
                            </button>
                          </>
                        );
                      })()}
                    </div>
                  </div>
                )}
              </div>
            </section>
          </div>

          {/* SECONDARY CARD: HOURLY RATE & FARMER DETAILS FORM */}
          <div className="space-y-4">
            <section
              className="rounded-2xl border border-[#CBD5E1] dark:border-[#1E293B] bg-white dark:bg-[#111B2E] p-4 sm:p-5 shadow-xs space-y-4"
              aria-label="Farmer and Tractor Rate Details"
            >
              <h2 className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                {isHindiLike ? 'किराया दर और किसान विवरण' : 'Hourly Rate & Farmer Details'}
              </h2>

              {/* Hourly Rent Rate (NPR) */}
              <div>
                <label
                  htmlFor="kj-hourly-rate"
                  className="block text-xs font-semibold text-[#334155] dark:text-[#CBD5E1] mb-1.5"
                >
                  {isHindiLike ? 'प्रति घंटा किराया दर (NPR / घंटा)' : 'Hourly Rent Rate (NPR / hour)'}
                </label>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-[#15803D] dark:text-[#4ADE80]">
                    NPR
                  </span>
                  <input
                    id="kj-hourly-rate"
                    data-testid="kj-input-rate"
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="any"
                    value={rateInputText}
                    onChange={(e) => handleHourlyRateChange(e.target.value)}
                    placeholder="1000"
                    className="w-full min-h-[48px] pl-14 pr-16 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0F172A] text-lg font-mono font-bold tabular-nums text-[#0F172A] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#15803D]"
                  />
                  <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-[#64748B] dark:text-[#94A3B8]">
                    / {isHindiLike ? 'घंटा' : 'hr'}
                  </span>
                </div>

                {/* Quick Rate Presets */}
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {RATE_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => handleHourlyRateChange(String(preset))}
                      className={`min-h-[34px] px-2.5 rounded-lg text-xs font-semibold tabular-nums transition-colors cursor-pointer ${
                        activeJob.hourlyRate === preset
                          ? 'bg-[#15803D] text-white'
                          : 'bg-[#F1F5F9] dark:bg-[#1E293B] text-[#334155] dark:text-[#CBD5E1] hover:bg-[#E2E8F0] dark:hover:bg-[#334155]'
                      }`}
                    >
                      Rs. {preset}
                    </button>
                  ))}
                </div>
              </div>

              {/* Farmer Name */}
              <div>
                <label
                  htmlFor="kj-farmer-name"
                  className="block text-xs font-semibold text-[#334155] dark:text-[#CBD5E1] mb-1.5"
                >
                  {isHindiLike ? 'किसान का नाम' : 'Farmer Name'}
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="kj-farmer-name"
                    data-testid="kj-input-farmer-name"
                    type="text"
                    value={activeJob.farmerName}
                    onChange={(e) => updateJobField('farmerName', e.target.value)}
                    placeholder={isHindiLike ? 'किसान का नाम लिखें' : 'Enter farmer name'}
                    className="w-full min-h-[46px] pl-10 pr-3.5 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0F172A] text-sm text-[#0F172A] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#15803D]"
                  />
                </div>
              </div>

              {/* Farmer Mobile + Date */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="kj-farmer-mobile"
                    className="block text-xs font-semibold text-[#334155] dark:text-[#CBD5E1] mb-1.5"
                  >
                    {isHindiLike ? 'किसान मोबाइल नंबर' : 'Farmer Mobile Number'}
                  </label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="kj-farmer-mobile"
                      data-testid="kj-input-farmer-mobile"
                      type="tel"
                      inputMode="tel"
                      value={activeJob.farmerMobile}
                      onChange={(e) => updateJobField('farmerMobile', e.target.value)}
                      placeholder={isHindiLike ? 'मोबाइल नंबर' : 'Mobile number'}
                      className="w-full min-h-[46px] pl-10 pr-3 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0F172A] text-sm font-mono text-[#0F172A] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#15803D]"
                    />
                  </div>
                </div>

                <div>
                  <label
                    className="block text-xs font-semibold text-[#334155] dark:text-[#CBD5E1] mb-1.5"
                  >
                    {calendarSystem === 'ad'
                      ? isHindiLike
                        ? 'तारीख (AD Date)'
                        : 'Date (AD)'
                      : isHindiLike
                      ? 'नेपाली तारीख (BS Date)'
                      : 'Nepali Date (BS)'}
                  </label>
                  <NepaliBSDatePicker
                    value={activeJob.date}
                    onChange={(iso) => updateJobField('date', iso)}
                    language={language}
                    testId="kj-input-date"
                    buttonClassName="w-full min-h-[46px] rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0F172A] text-sm"
                  />
                  {calendarSystem === 'ad' && bsDateDisplay && (
                    <p className="mt-1 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                      BS: {bsDateDisplay}
                    </p>
                  )}
                </div>
              </div>

              {/* Village / Address */}
              <div>
                <label
                  htmlFor="kj-village"
                  className="block text-xs font-semibold text-[#334155] dark:text-[#CBD5E1] mb-1.5"
                >
                  {isHindiLike ? 'गाँव / पता' : 'Village / Address'}
                </label>
                <div className="relative">
                  <MapPin className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="kj-village"
                    data-testid="kj-input-village"
                    type="text"
                    value={activeJob.villageAddress}
                    onChange={(e) => updateJobField('villageAddress', e.target.value)}
                    placeholder={isHindiLike ? 'गाँव / वार्ड / टोल' : 'Village / Ward / Address'}
                    className="w-full min-h-[46px] pl-10 pr-3.5 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0F172A] text-sm text-[#0F172A] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#15803D]"
                  />
                </div>
              </div>

              {/* Tractor Owner Name (Optional) */}
              <div>
                <label
                  htmlFor="kj-tractor-owner"
                  className="block text-xs font-semibold text-[#334155] dark:text-[#CBD5E1] mb-1.5"
                >
                  {isHindiLike ? 'ट्रैक्टर मालिक का नाम (वैकल्पिक)' : 'Tractor Owner Name (Optional)'}
                </label>
                <div className="relative">
                  <Tractor className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="kj-tractor-owner"
                    data-testid="kj-input-tractor-owner"
                    type="text"
                    value={activeJob.tractorOwnerName}
                    onChange={(e) => updateJobField('tractorOwnerName', e.target.value)}
                    placeholder={isHindiLike ? 'ट्रैक्टर मालिक या चालक का नाम' : 'Owner or operator name'}
                    className="w-full min-h-[46px] pl-10 pr-3.5 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0F172A] text-sm text-[#0F172A] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#15803D]"
                  />
                </div>
              </div>
            </section>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: SAVED JOB HISTORY WITH SEARCH, FILTER, RECEIPT, EDIT & DELETE  */}
      {/* ===================================================================== */}
      {activeTab === 'history' && (
        <section
          className="rounded-2xl border border-[#CBD5E1] dark:border-[#1E293B] bg-white dark:bg-[#111B2E] p-5 shadow-xs space-y-4"
          aria-label="Khet Jotai Job History"
        >
          {/* Search & Date Filters */}
          <div className="space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                data-testid="kj-history-search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  isHindiLike
                    ? 'किसान का नाम, मोबाइल नंबर या गाँव से खोजें...'
                    : 'Search by farmer name, mobile number, or village...'
                }
                className="w-full min-h-[46px] pl-10 pr-3.5 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0F172A] text-sm text-[#0F172A] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#15803D]"
              />
            </div>

            <div className="flex items-center gap-2">
              <div className="flex-1 min-w-0">
                <NepaliBSDatePicker
                  value={dateFilter}
                  onChange={(iso) => setDateFilter(iso)}
                  language={language}
                  testId="kj-history-date-filter"
                  placeholder={
                    calendarSystem === 'ad'
                      ? isHindiLike
                        ? 'तारीख से फ़िल्टर करें (AD)'
                        : 'Filter by AD date'
                      : isHindiLike
                      ? 'तारीख से फ़िल्टर करें (BS)'
                      : 'Filter by BS date'
                  }
                  buttonClassName="w-full min-h-[44px] rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0F172A] text-xs"
                />
              </div>
              {(searchQuery || dateFilter) && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setDateFilter('');
                  }}
                  className="min-h-[44px] px-3 rounded-xl border border-[#CBD5E1] dark:border-[#334155] text-xs font-semibold text-[#475569] dark:text-[#CBD5E1] hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B] cursor-pointer whitespace-nowrap"
                >
                  {isHindiLike ? 'साफ़ करें' : 'Clear'}
                </button>
              )}
            </div>
          </div>

          {/* Filtered Summary Strip (clean unboxed metadata) */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-[#475569] dark:text-[#94A3B8] pb-3 border-b border-[#E2E8F0] dark:border-[#1E293B] tabular-nums">
            <span>
              {filteredSummary.count} {isHindiLike ? 'रिकॉर्ड' : 'jobs'} ·{' '}
              {formatReadableDuration(filteredSummary.totalSeconds, isHindiLike)}
            </span>
            <span className="text-sm font-bold text-[#14532D] dark:text-[#86EFAC]">
              {isHindiLike ? 'कुल राशि' : 'Total'}: NPR {formatNprAmount(filteredSummary.totalAmount)}
            </span>
          </div>

          {/* Empty State (zero demo records) */}
          {filteredRecords.length === 0 ? (
            <div data-testid="kj-history-empty" className="py-12 text-center space-y-2">
              <Tractor className="w-10 h-10 mx-auto text-[#94A3B8]" />
              <p className="text-sm font-semibold text-[#334155] dark:text-[#CBD5E1]">
                {records.length === 0
                  ? isHindiLike
                    ? 'अभी कोई ट्रैक्टर बिल सेव नहीं है'
                    : 'No saved tractor jobs yet'
                  : isHindiLike
                  ? 'खोज के अनुसार कोई रिकॉर्ड नहीं मिला'
                  : 'No records match your search'}
              </p>
              <p className="text-xs text-[#64748B] dark:text-[#94A3B8] max-w-sm mx-auto">
                {records.length === 0
                  ? isHindiLike
                    ? 'लाइव टाइमर शुरू करें, काम पूरा होने पर STOP दबाएँ और किसान का बिल सेव करें।'
                    : 'Start the live timer, press STOP when plowing finishes, and save the farmer bill.'
                  : isHindiLike
                  ? 'कृपया नाम, मोबाइल नंबर या तारीख बदलकर देखें।'
                  : 'Try clearing the search query or date filter.'}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#E2E8F0] dark:divide-[#1E293B]">
              {filteredRecords.map((rec) => {
                const workParts = splitSecondsToDuration(rec.totalWorkingSeconds);
                const isConfirmingDel = confirmDeleteId === rec.id;
                return (
                  <div
                    key={rec.id}
                    data-testid="kj-history-row"
                    className="py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedRecord(rec)}
                      className="text-left flex-1 min-w-0 cursor-pointer group"
                    >
                      <div className="flex items-baseline justify-between sm:justify-start sm:gap-3">
                        <span className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC] group-hover:text-[#15803D] dark:group-hover:text-[#4ADE80] truncate">
                          {rec.farmerName}
                        </span>
                        <span className="text-base font-extrabold font-mono tabular-nums text-[#15803D] dark:text-[#4ADE80] shrink-0">
                          NPR {formatNprAmount(rec.finalAmount)}
                        </span>
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#475569] dark:text-[#94A3B8] tabular-nums">
                        {rec.farmerMobile && <span>{rec.farmerMobile}</span>}
                        {rec.farmerMobile && <span aria-hidden="true">·</span>}
                        {rec.villageAddress && (
                          <>
                            <span>{rec.villageAddress}</span>
                            <span aria-hidden="true">·</span>
                          </>
                        )}
                        <span>
                          {calendarSystem === 'bs' && rec.bsDate
                            ? `BS ${rec.bsDate} (${formatIsoAdDate(rec.date, 'en')})`
                            : `${formatIsoAdDate(rec.date, 'en')}${rec.bsDate ? ` (BS ${rec.bsDate})` : ''}`}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono font-semibold text-[#0F172A] dark:text-[#E2E8F0]">
                          {workParts.hhmmss}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>NPR {formatNprAmount(rec.hourlyRate)}/hr</span>
                      </div>
                    </button>

                    {/* Row Quick Actions */}
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setSelectedRecord(rec)}
                        className="min-h-[40px] px-3 rounded-lg bg-[#F0FDF4] dark:bg-[#102A1C] text-[#14532D] dark:text-[#86EFAC] text-xs font-bold hover:bg-[#DCFCE7] dark:hover:bg-[#163823] cursor-pointer"
                      >
                        {isHindiLike ? 'रसीद' : 'Receipt'}
                      </button>

                      <button
                        type="button"
                        onClick={() => openEditModal(rec)}
                        aria-label={`Edit ${rec.farmerName}`}
                        data-testid={`kj-edit-${rec.id}`}
                        className="min-h-[40px] min-w-[40px] rounded-lg border border-[#E2E8F0] dark:border-[#334155] flex items-center justify-center text-[#475569] dark:text-[#CBD5E1] hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B] cursor-pointer"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>

                      {isConfirmingDel ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            data-testid={`kj-confirm-delete-${rec.id}`}
                            onClick={() => handleConfirmDelete(rec.id)}
                            className="min-h-[40px] px-2.5 rounded-lg bg-[#DC2626] text-white text-xs font-bold cursor-pointer"
                          >
                            {isHindiLike ? 'हटाएँ' : 'Confirm'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-[40px] px-2.5 rounded-lg border border-[#CBD5E1] dark:border-[#334155] text-xs font-semibold text-[#475569] dark:text-[#CBD5E1] cursor-pointer"
                          >
                            {isHindiLike ? 'नहीं' : 'Cancel'}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(rec.id)}
                          aria-label={`Delete ${rec.farmerName}`}
                          data-testid={`kj-delete-${rec.id}`}
                          className="min-h-[40px] min-w-[40px] rounded-lg border border-[#FECACA] dark:border-[#4D2427] flex items-center justify-center text-[#DC2626] dark:text-[#FCA5A5] hover:bg-[#FEF2F2] dark:hover:bg-[#2F1719] cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* ===================================================================== */}
      {/* MODAL 1: JOB DETAILS & OFFICIAL RECEIPT (PDF / PRINT / SHARE)         */}
      {/* ===================================================================== */}
      {selectedRecord && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Khet Jotai Tractor Rent Receipt"
        >
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#111B2E] border border-[#CBD5E1] dark:border-[#334155] shadow-xl">
            {/* Official Receipt Header */}
            <div className="bg-[#14532D] text-white px-5 py-4 flex items-start justify-between gap-3">
              <div>
                <p className="text-base font-extrabold tracking-wide">GAULE CALCULATOR</p>
                <p className="text-xs font-medium text-[#DCFCE7] mt-0.5">
                  Khet Jotai – Tractor Rent Receipt
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRecord(null)}
                aria-label="Close receipt"
                className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center hover:bg-white/15 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Receipt Details Table */}
            <div data-testid="kj-receipt-body" className="p-5 space-y-3 text-sm">
              <div className="flex justify-between text-xs text-[#64748B] dark:text-[#94A3B8] pb-2 border-b border-dashed border-[#CBD5E1] dark:border-[#334155] font-mono">
                <span>ID: {selectedRecord.id}</span>
                <span>{selectedRecord.date}</span>
              </div>

              <dl className="divide-y divide-[#F1F5F9] dark:divide-[#1E293B]">
                <div className="py-2 flex justify-between gap-3">
                  <dt className="text-[#64748B] dark:text-[#94A3B8]">Farmer Name</dt>
                  <dd className="font-semibold text-[#0F172A] dark:text-white text-right">
                    {selectedRecord.farmerName}
                  </dd>
                </div>
                <div className="py-2 flex justify-between gap-3">
                  <dt className="text-[#64748B] dark:text-[#94A3B8]">Mobile Number</dt>
                  <dd className="font-mono font-semibold text-[#0F172A] dark:text-white text-right">
                    {selectedRecord.farmerMobile || '-'}
                  </dd>
                </div>
                {selectedRecord.villageAddress && (
                  <div className="py-2 flex justify-between gap-3">
                    <dt className="text-[#64748B] dark:text-[#94A3B8]">Village / Address</dt>
                    <dd className="font-semibold text-[#0F172A] dark:text-white text-right">
                      {selectedRecord.villageAddress}
                    </dd>
                  </div>
                )}
                {selectedRecord.tractorOwnerName && (
                  <div className="py-2 flex justify-between gap-3">
                    <dt className="text-[#64748B] dark:text-[#94A3B8]">Tractor Owner</dt>
                    <dd className="font-semibold text-[#0F172A] dark:text-white text-right">
                      {selectedRecord.tractorOwnerName}
                    </dd>
                  </div>
                )}
                <div className="py-2 flex justify-between gap-3">
                  <dt className="text-[#64748B] dark:text-[#94A3B8]">Date</dt>
                  <dd className="font-mono font-semibold text-[#0F172A] dark:text-white text-right">
                    {calendarSystem === 'bs' && selectedRecord.bsDate
                      ? `BS ${selectedRecord.bsDate} (${selectedRecord.date})`
                      : `${selectedRecord.date}${selectedRecord.bsDate ? ` (BS ${selectedRecord.bsDate})` : ''}`}
                  </dd>
                </div>
                <div className="py-2 flex justify-between gap-3">
                  <dt className="text-[#64748B] dark:text-[#94A3B8]">Start Time</dt>
                  <dd className="font-mono font-semibold text-[#0F172A] dark:text-white text-right">
                    {formatTimeClock(selectedRecord.startTime)}
                  </dd>
                </div>
                <div className="py-2 flex justify-between gap-3">
                  <dt className="text-[#64748B] dark:text-[#94A3B8]">End Time</dt>
                  <dd className="font-mono font-semibold text-[#0F172A] dark:text-white text-right">
                    {formatTimeClock(selectedRecord.endTime)}
                  </dd>
                </div>
                <div className="py-2 flex justify-between gap-3">
                  <dt className="text-[#64748B] dark:text-[#94A3B8]">Total Working Time</dt>
                  <dd className="font-mono font-bold text-[#0F172A] dark:text-white text-right tabular-nums">
                    {splitSecondsToDuration(selectedRecord.totalWorkingSeconds).hhmmss} (
                    {formatReadableDuration(selectedRecord.totalWorkingSeconds, false)})
                  </dd>
                </div>
                <div className="py-2 flex justify-between gap-3">
                  <dt className="text-[#64748B] dark:text-[#94A3B8]">Paused Time</dt>
                  <dd className="font-mono font-semibold text-[#475569] dark:text-[#CBD5E1] text-right tabular-nums">
                    {splitSecondsToDuration(selectedRecord.totalPausedSeconds).hhmmss}
                  </dd>
                </div>
                <div className="py-2 flex justify-between gap-3">
                  <dt className="text-[#64748B] dark:text-[#94A3B8]">Hourly Rate</dt>
                  <dd className="font-mono font-semibold text-[#0F172A] dark:text-white text-right tabular-nums">
                    NPR {formatNprAmount(selectedRecord.hourlyRate)} / hr
                  </dd>
                </div>
              </dl>

              {/* Final Amount Highlight */}
              <div className="rounded-xl bg-[#F0FDF4] dark:bg-[#0D2316] border border-[#BBF7D0] dark:border-[#1E4D31] px-4 py-3.5 flex items-center justify-between">
                <span className="text-sm font-bold text-[#14532D] dark:text-[#86EFAC]">
                  Final Amount (NPR)
                </span>
                <span
                  data-testid="kj-receipt-final-amount"
                  className="text-xl font-extrabold font-mono tabular-nums text-[#14532D] dark:text-[#DCFCE7]"
                >
                  NPR {formatNprAmount(selectedRecord.finalAmount, true)}
                </span>
              </div>

              {/* PDF, Print, Share, WhatsApp Action Grid */}
              <div className="grid grid-cols-2 gap-2.5 pt-2">
                <button
                  type="button"
                  data-testid="kj-receipt-pdf"
                  onClick={() => handleDownloadPdf(selectedRecord)}
                  className="min-h-[46px] rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <FileDown className="w-4 h-4" />
                  <span>{isHindiLike ? 'PDF डाउनलोड' : 'PDF Receipt'}</span>
                </button>

                <button
                  type="button"
                  data-testid="kj-receipt-print"
                  onClick={() => handlePrint(selectedRecord)}
                  className="min-h-[46px] rounded-xl bg-[#0F172A] dark:bg-[#334155] hover:bg-[#1E293B] text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  <span>{isHindiLike ? 'प्रिंट करें' : 'Print Receipt'}</span>
                </button>

                <button
                  type="button"
                  data-testid="kj-receipt-share"
                  onClick={() => void handleShare(selectedRecord, 'text')}
                  className="min-h-[46px] rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#1E293B] text-[#0F172A] dark:text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Share2 className="w-4 h-4" />
                  <span>{isHindiLike ? 'शेयर करें' : 'Share Receipt'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleShare(selectedRecord, 'whatsapp')}
                  className="min-h-[46px] rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>{isHindiLike ? 'टेक्स्ट कॉपी / शेयर' : 'Copy / Share Text'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL 2: EDIT SAVED RECORD                                            */}
      {/* ===================================================================== */}
      {editingRecord && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Edit Khet Jotai Record"
        >
          <form
            onSubmit={handleCommitEdit}
            className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#111B2E] border border-[#CBD5E1] dark:border-[#334155] shadow-xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#0F172A] dark:text-white">
                {isHindiLike ? 'रिकॉर्ड संपादित करें' : 'Edit Saved Record'}
              </h3>
              <button
                type="button"
                onClick={() => setEditingRecord(null)}
                aria-label="Close edit modal"
                className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-[#64748B] hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[#475569] dark:text-[#CBD5E1] mb-1">
                  {isHindiLike ? 'किसान का नाम' : 'Farmer Name'}
                </label>
                <input
                  type="text"
                  data-testid="kj-edit-farmer-name"
                  required
                  value={editFarmerName}
                  onChange={(e) => setEditFarmerName(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0F172A] text-sm text-[#0F172A] dark:text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#475569] dark:text-[#CBD5E1] mb-1">
                    {isHindiLike ? 'मोबाइल नंबर' : 'Mobile'}
                  </label>
                  <input
                    type="tel"
                    value={editFarmerMobile}
                    onChange={(e) => setEditFarmerMobile(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0F172A] text-sm font-mono text-[#0F172A] dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#475569] dark:text-[#CBD5E1] mb-1">
                    {calendarSystem === 'ad'
                      ? isHindiLike
                        ? 'तारीख (AD)'
                        : 'Date (AD)'
                      : isHindiLike
                      ? 'तारीख (BS)'
                      : 'Date (BS)'}
                  </label>
                  <NepaliBSDatePicker
                    value={editDate}
                    onChange={(iso) => setEditDate(iso)}
                    language={language}
                    testId="kj-edit-date"
                    buttonClassName="w-full min-h-[44px] rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0F172A] text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#475569] dark:text-[#CBD5E1] mb-1">
                  {isHindiLike ? 'गाँव / पता' : 'Village / Address'}
                </label>
                <input
                  type="text"
                  value={editVillage}
                  onChange={(e) => setEditVillage(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0F172A] text-sm text-[#0F172A] dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#475569] dark:text-[#CBD5E1] mb-1">
                  {isHindiLike ? 'ट्रैक्टर मालिक (वैकल्पिक)' : 'Tractor Owner (Optional)'}
                </label>
                <input
                  type="text"
                  value={editTractorOwner}
                  onChange={(e) => setEditTractorOwner(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0F172A] text-sm text-[#0F172A] dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#475569] dark:text-[#CBD5E1] mb-1">
                  {isHindiLike ? 'प्रति घंटा दर (NPR)' : 'Hourly Rate (NPR)'}
                </label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  required
                  data-testid="kj-edit-rate"
                  value={editHourlyRate}
                  onChange={(e) => setEditHourlyRate(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0F172A] text-sm font-mono font-bold text-[#0F172A] dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#475569] dark:text-[#CBD5E1] mb-1">
                  {isHindiLike ? 'कार्य समय (घंटा / मिनट / सेकंड)' : 'Working Time (Hours / Min / Sec)'}
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="number"
                    min="0"
                    data-testid="kj-edit-hours"
                    value={editHours}
                    onChange={(e) => setEditHours(e.target.value)}
                    aria-label="Working hours"
                    className="min-h-[44px] px-3 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0F172A] text-sm font-mono text-center text-[#0F172A] dark:text-white"
                  />
                  <input
                    type="number"
                    min="0"
                    max="59"
                    data-testid="kj-edit-minutes"
                    value={editMinutes}
                    onChange={(e) => setEditMinutes(e.target.value)}
                    aria-label="Working minutes"
                    className="min-h-[44px] px-3 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0F172A] text-sm font-mono text-center text-[#0F172A] dark:text-white"
                  />
                  <input
                    type="number"
                    min="0"
                    max="59"
                    data-testid="kj-edit-seconds"
                    value={editSeconds}
                    onChange={(e) => setEditSeconds(e.target.value)}
                    aria-label="Working seconds"
                    className="min-h-[44px] px-3 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0F172A] text-sm font-mono text-center text-[#0F172A] dark:text-white"
                  />
                </div>
              </div>

              <div className="rounded-xl bg-[#F0FDF4] dark:bg-[#0D2316] border border-[#BBF7D0] dark:border-[#1E4D31] px-4 py-3 flex items-center justify-between">
                <span className="text-xs font-semibold text-[#14532D] dark:text-[#86EFAC]">
                  {isHindiLike ? 'अपडेटेड राशि' : 'Recalculated Amount'}
                </span>
                <span className="text-lg font-extrabold font-mono tabular-nums text-[#14532D] dark:text-[#DCFCE7]">
                  NPR {formatNprAmount(editPreviewAmount, true)}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setEditingRecord(null)}
                className="min-h-[46px] rounded-xl border border-[#CBD5E1] dark:border-[#334155] text-sm font-bold text-[#475569] dark:text-[#CBD5E1] cursor-pointer"
              >
                {isHindiLike ? 'रद्द करें' : 'Cancel'}
              </button>
              <button
                type="submit"
                data-testid="kj-edit-save-btn"
                className="min-h-[46px] rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-sm font-bold cursor-pointer"
              >
                {isHindiLike ? 'बदलाव सेव करें' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
