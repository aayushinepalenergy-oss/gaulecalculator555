/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * KHET JOTAI – TRACTOR TIME & RENT CALCULATOR ENGINE
 *
 * Pure, deterministic, timestamp-based timing & proportional NPR billing engine.
 * Guarantees:
 * - Zero drift when screen turns OFF, app is minimized, or device restarts (wall-clock timestamps).
 * - Paused duration is strictly excluded from billable working time.
 * - Exact proportional rent formula: (Total Working Seconds / 3600) * Hourly Rate.
 * - No automatic rounding up to the next hour; supports exact decimal amounts to 2 decimal places.
 */

import {
  KhetJotaiActiveJob,
  KhetJotaiJobStatus,
  KhetJotaiPauseInterval,
  KhetJotaiRecord,
} from '../types';

export const KHET_JOTAI_RECORD_PREFIX = 'kj_';
export const DEFAULT_HOURLY_RATE_NPR = 1000;

export interface KhetJotaiDurationParts {
  totalSeconds: number;
  hours: number;
  minutes: number;
  seconds: number;
  hhmmss: string;
}

export interface KhetJotaiLiveMetrics {
  workingMs: number;
  pausedMs: number;
  working: KhetJotaiDurationParts;
  paused: KhetJotaiDurationParts;
  payableAmount: number;
  exactHourlyFraction: number;
}

export function getTodayIsoDate(nowMs: number = Date.now()): string {
  const d = new Date(nowMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function generateKhetJotaiJobId(nowMs: number = Date.now()): string {
  const rand = Math.random().toString(36).slice(2, 7);
  return `${KHET_JOTAI_RECORD_PREFIX}${nowMs}_${rand}`;
}

export function createIdleKhetJotaiJob(
  ownerUid: string,
  overrides?: Partial<Pick<KhetJotaiActiveJob, 'hourlyRate' | 'tractorOwnerName' | 'date'>>
): KhetJotaiActiveJob {
  const now = Date.now();
  return {
    jobId: generateKhetJotaiJobId(now),
    ownerUid,
    farmerName: '',
    farmerMobile: '',
    villageAddress: '',
    date: overrides?.date || getTodayIsoDate(now),
    tractorOwnerName: overrides?.tractorOwnerName || '',
    hourlyRate:
      typeof overrides?.hourlyRate === 'number' && Number.isFinite(overrides.hourlyRate) && overrides.hourlyRate > 0
        ? overrides.hourlyRate
        : DEFAULT_HOURLY_RATE_NPR,
    status: 'idle',
    startTime: null,
    endTime: null,
    accumulatedWorkingMs: 0,
    currentSegmentStartMs: null,
    accumulatedPausedMs: 0,
    currentPauseStartMs: null,
    pauseIntervals: [],
    savedRecordId: null,
    updatedAt: now,
  };
}

/**
 * Splits a non-negative second count into hours, minutes, seconds and formatted HH:MM:SS.
 */
export function splitSecondsToDuration(totalSecondsInput: number): KhetJotaiDurationParts {
  const totalSeconds = Math.max(0, Math.floor(Number.isFinite(totalSecondsInput) ? totalSecondsInput : 0));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const hh = String(hours).padStart(2, '0');
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return {
    totalSeconds,
    hours,
    minutes,
    seconds,
    hhmmss: `${hh}:${mm}:${ss}`,
  };
}

/**
 * Exact Proportional Tractor Rent Calculation (NPR):
 *   Total Rent = (Total Working Seconds / 3600) * Hourly Rate
 *
 * Examples at NPR 1000/hour:
 * - 30 min (1800s) -> 500
 * - 1 hr (3600s) -> 1000
 * - 1 hr 20 min (4800s) -> 1333.33
 * - 2 hr 30 min (9000s) -> 2500
 */
export function calculateExactTractorRent(totalWorkingSeconds: number, hourlyRate: number): number {
  if (
    !Number.isFinite(totalWorkingSeconds) ||
    totalWorkingSeconds <= 0 ||
    !Number.isFinite(hourlyRate) ||
    hourlyRate <= 0
  ) {
    return 0;
  }
  const raw = (totalWorkingSeconds / 3600) * hourlyRate;
  return Math.round((raw + Number.EPSILON) * 100) / 100;
}

/**
 * Formats an NPR amount cleanly with commas and up to 2 decimal places.
 * Whole values show without unnecessary trailing .00 unless `forceDecimals` is true.
 */
export function formatNprAmount(amount: number, forceDecimals = false): string {
  const safe = Number.isFinite(amount) ? Math.max(0, amount) : 0;
  const isWhole = Math.abs(safe - Math.round(safe)) < 0.0001;
  return safe.toLocaleString('en-IN', {
    minimumFractionDigits: forceDecimals ? 2 : isWhole ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

/**
 * Computes live working time, paused time, and proportional payable rent
 * strictly from persisted wall-clock timestamps (never from tick counters).
 */
export function computeKhetJotaiLiveMetrics(
  job: KhetJotaiActiveJob,
  nowMs: number = Date.now()
): KhetJotaiLiveMetrics {
  let workingMs = Math.max(0, job.accumulatedWorkingMs || 0);
  let pausedMs = Math.max(0, job.accumulatedPausedMs || 0);

  if (job.status === 'running' && typeof job.currentSegmentStartMs === 'number') {
    const liveSegmentMs = Math.max(0, nowMs - job.currentSegmentStartMs);
    workingMs += liveSegmentMs;
  } else if (job.status === 'paused' && typeof job.currentPauseStartMs === 'number') {
    const livePauseMs = Math.max(0, nowMs - job.currentPauseStartMs);
    pausedMs += livePauseMs;
  } else if (job.status === 'idle') {
    workingMs = 0;
    pausedMs = 0;
  }

  const workingSeconds = Math.floor(workingMs / 1000);
  const pausedSeconds = Math.floor(pausedMs / 1000);
  const working = splitSecondsToDuration(workingSeconds);
  const paused = splitSecondsToDuration(pausedSeconds);
  const payableAmount = calculateExactTractorRent(working.totalSeconds, job.hourlyRate);

  return {
    workingMs,
    pausedMs,
    working,
    paused,
    payableAmount,
    exactHourlyFraction: working.totalSeconds / 3600,
  };
}

/**
 * START transition: starts immediately and records exact start timestamp.
 */
export function startKhetJotaiJob(
  currentJob: KhetJotaiActiveJob,
  nowMs: number = Date.now()
): KhetJotaiActiveJob {
  const jobId =
    currentJob.status === 'idle' && currentJob.jobId && !currentJob.savedRecordId
      ? currentJob.jobId
      : generateKhetJotaiJobId(nowMs);

  return {
    ...currentJob,
    jobId,
    date: currentJob.date || getTodayIsoDate(nowMs),
    status: 'running',
    startTime: nowMs,
    endTime: null,
    accumulatedWorkingMs: 0,
    currentSegmentStartMs: nowMs,
    accumulatedPausedMs: 0,
    currentPauseStartMs: null,
    pauseIntervals: [],
    savedRecordId: null,
    updatedAt: nowMs,
  };
}

/**
 * PAUSE transition: freezes accumulated working time and records exact pause timestamp.
 */
export function pauseKhetJotaiJob(
  job: KhetJotaiActiveJob,
  nowMs: number = Date.now()
): KhetJotaiActiveJob {
  if (job.status !== 'running') return job;

  const segMs =
    typeof job.currentSegmentStartMs === 'number' ? Math.max(0, nowMs - job.currentSegmentStartMs) : 0;
  const nextIntervals: KhetJotaiPauseInterval[] = [
    ...(job.pauseIntervals || []),
    { pausedAt: nowMs, resumedAt: null },
  ];

  return {
    ...job,
    status: 'paused',
    accumulatedWorkingMs: Math.max(0, (job.accumulatedWorkingMs || 0) + segMs),
    currentSegmentStartMs: null,
    currentPauseStartMs: nowMs,
    pauseIntervals: nextIntervals,
    updatedAt: nowMs,
  };
}

/**
 * RESUME transition: records paused interval duration (excluded from billable time)
 * and continues working timer from accumulated working duration without resetting.
 */
export function resumeKhetJotaiJob(
  job: KhetJotaiActiveJob,
  nowMs: number = Date.now()
): KhetJotaiActiveJob {
  if (job.status !== 'paused') return job;

  const pauseSegMs =
    typeof job.currentPauseStartMs === 'number' ? Math.max(0, nowMs - job.currentPauseStartMs) : 0;

  const nextIntervals = [...(job.pauseIntervals || [])];
  if (nextIntervals.length > 0 && nextIntervals[nextIntervals.length - 1].resumedAt === null) {
    nextIntervals[nextIntervals.length - 1] = {
      ...nextIntervals[nextIntervals.length - 1],
      resumedAt: nowMs,
    };
  }

  return {
    ...job,
    status: 'running',
    accumulatedPausedMs: Math.max(0, (job.accumulatedPausedMs || 0) + pauseSegMs),
    currentPauseStartMs: null,
    currentSegmentStartMs: nowMs,
    pauseIntervals: nextIntervals,
    updatedAt: nowMs,
  };
}

/**
 * STOP transition: finalizes working and paused durations cleanly and records exact end timestamp.
 */
export function stopKhetJotaiJob(
  job: KhetJotaiActiveJob,
  nowMs: number = Date.now()
): KhetJotaiActiveJob {
  if (job.status !== 'running' && job.status !== 'paused') return job;

  let accumulatedWorkingMs = Math.max(0, job.accumulatedWorkingMs || 0);
  let accumulatedPausedMs = Math.max(0, job.accumulatedPausedMs || 0);
  const nextIntervals = [...(job.pauseIntervals || [])];

  if (job.status === 'running' && typeof job.currentSegmentStartMs === 'number') {
    accumulatedWorkingMs += Math.max(0, nowMs - job.currentSegmentStartMs);
  } else if (job.status === 'paused' && typeof job.currentPauseStartMs === 'number') {
    accumulatedPausedMs += Math.max(0, nowMs - job.currentPauseStartMs);
    if (nextIntervals.length > 0 && nextIntervals[nextIntervals.length - 1].resumedAt === null) {
      nextIntervals[nextIntervals.length - 1] = {
        ...nextIntervals[nextIntervals.length - 1],
        resumedAt: nowMs,
      };
    }
  }

  return {
    ...job,
    status: 'stopped',
    endTime: nowMs,
    accumulatedWorkingMs,
    currentSegmentStartMs: null,
    accumulatedPausedMs,
    currentPauseStartMs: null,
    pauseIntervals: nextIntervals,
    updatedAt: nowMs,
  };
}

/**
 * Builds a deterministic KhetJotaiRecord from a stopped active job.
 * Uses `job.jobId` as record `id` to guarantee duplicate save prevention.
 */
export function buildKhetJotaiRecordFromJob(
  job: KhetJotaiActiveJob,
  bsDate: string,
  nowMs: number = Date.now(),
  notes?: string
): KhetJotaiRecord {
  const metrics = computeKhetJotaiLiveMetrics(job, job.endTime || nowMs);
  const recordId = job.savedRecordId || job.jobId || generateKhetJotaiJobId(nowMs);
  const startTime = job.startTime || nowMs;
  const endTime = job.endTime || nowMs;

  return {
    id: recordId.startsWith(KHET_JOTAI_RECORD_PREFIX) ? recordId : `${KHET_JOTAI_RECORD_PREFIX}${recordId}`,
    recordType: 'khet_jotai',
    ownerUid: job.ownerUid,
    farmerName: job.farmerName.trim() || 'किसान / Farmer',
    farmerMobile: job.farmerMobile.trim(),
    villageAddress: job.villageAddress.trim(),
    date: job.date || getTodayIsoDate(startTime),
    bsDate,
    tractorOwnerName: job.tractorOwnerName.trim() || undefined,
    hourlyRate: Math.max(0, Number(job.hourlyRate) || 0),
    currency: 'NPR',
    startTime,
    endTime,
    totalPausedSeconds: metrics.paused.totalSeconds,
    totalWorkingSeconds: metrics.working.totalSeconds,
    workingHours: metrics.working.hours,
    workingMinutes: metrics.working.minutes,
    workingSeconds: metrics.working.seconds,
    finalAmount: metrics.payableAmount,
    jobStatus: 'completed',
    pauseCount: (job.pauseIntervals || []).length,
    notes: notes?.trim() || undefined,
    createdAt: startTime,
    updatedAt: nowMs,
  };
}

/**
 * Recalculates a saved record after user edits (rate, duration, or farmer details).
 */
export function recalculateEditedKhetJotaiRecord(
  existing: KhetJotaiRecord,
  updates: {
    farmerName?: string;
    farmerMobile?: string;
    villageAddress?: string;
    date?: string;
    bsDate?: string;
    tractorOwnerName?: string;
    hourlyRate?: number;
    workingHours?: number;
    workingMinutes?: number;
    workingSeconds?: number;
    totalPausedSeconds?: number;
    notes?: string;
  },
  nowMs: number = Date.now()
): KhetJotaiRecord {
  const nextHours =
    typeof updates.workingHours === 'number' && Number.isFinite(updates.workingHours)
      ? Math.max(0, Math.floor(updates.workingHours))
      : existing.workingHours;
  const nextMinutes =
    typeof updates.workingMinutes === 'number' && Number.isFinite(updates.workingMinutes)
      ? Math.max(0, Math.min(59, Math.floor(updates.workingMinutes)))
      : existing.workingMinutes;
  const nextSeconds =
    typeof updates.workingSeconds === 'number' && Number.isFinite(updates.workingSeconds)
      ? Math.max(0, Math.min(59, Math.floor(updates.workingSeconds)))
      : existing.workingSeconds;

  const totalWorkingSeconds = nextHours * 3600 + nextMinutes * 60 + nextSeconds;
  const parts = splitSecondsToDuration(totalWorkingSeconds);

  const hourlyRate =
    typeof updates.hourlyRate === 'number' && Number.isFinite(updates.hourlyRate) && updates.hourlyRate >= 0
      ? updates.hourlyRate
      : existing.hourlyRate;

  const finalAmount = calculateExactTractorRent(parts.totalSeconds, hourlyRate);

  return {
    ...existing,
    farmerName:
      updates.farmerName !== undefined ? updates.farmerName.trim() || existing.farmerName : existing.farmerName,
    farmerMobile:
      updates.farmerMobile !== undefined ? updates.farmerMobile.trim() : existing.farmerMobile,
    villageAddress:
      updates.villageAddress !== undefined ? updates.villageAddress.trim() : existing.villageAddress,
    date: updates.date !== undefined ? updates.date : existing.date,
    bsDate: updates.bsDate !== undefined ? updates.bsDate : existing.bsDate,
    tractorOwnerName:
      updates.tractorOwnerName !== undefined
        ? updates.tractorOwnerName.trim() || undefined
        : existing.tractorOwnerName,
    hourlyRate,
    totalWorkingSeconds: parts.totalSeconds,
    workingHours: parts.hours,
    workingMinutes: parts.minutes,
    workingSeconds: parts.seconds,
    totalPausedSeconds:
      typeof updates.totalPausedSeconds === 'number' && Number.isFinite(updates.totalPausedSeconds)
        ? Math.max(0, Math.floor(updates.totalPausedSeconds))
        : existing.totalPausedSeconds,
    finalAmount,
    notes: updates.notes !== undefined ? updates.notes.trim() || undefined : existing.notes,
    updatedAt: nowMs,
  };
}

/**
 * Searches saved Khet Jotai records by farmer name, mobile number, village, tractor owner, or date.
 */
export function filterKhetJotaiRecords(
  records: KhetJotaiRecord[],
  searchQuery: string,
  dateFilter = ''
): KhetJotaiRecord[] {
  const q = searchQuery.trim().toLowerCase();
  const df = dateFilter.trim().toLowerCase();

  return records
    .filter((rec) => {
      if (df) {
        const matchesDate =
          (rec.date || '').toLowerCase().includes(df) || (rec.bsDate || '').toLowerCase().includes(df);
        if (!matchesDate) return false;
      }
      if (!q) return true;
      const hay = [
        rec.farmerName,
        rec.farmerMobile,
        rec.villageAddress,
        rec.tractorOwnerName || '',
        rec.date,
        rec.bsDate,
        rec.id,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    })
    .sort((a, b) => (b.startTime || b.createdAt || 0) - (a.startTime || a.createdAt || 0));
}

/**
 * Sanitizes a recovered active job loaded from localStorage after app kill / device restart.
 * Prevents corruption or cross-UID leakage.
 */
export function validateRecoveredActiveJob(
  raw: unknown,
  expectedOwnerUid: string
): KhetJotaiActiveJob | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<KhetJotaiActiveJob>;
  if (obj.ownerUid && expectedOwnerUid && obj.ownerUid !== expectedOwnerUid) {
    return null;
  }
  const validStatuses: KhetJotaiJobStatus[] = ['idle', 'running', 'paused', 'stopped'];
  if (!obj.status || !validStatuses.includes(obj.status)) return null;

  return {
    jobId: typeof obj.jobId === 'string' && obj.jobId.trim() ? obj.jobId : generateKhetJotaiJobId(),
    ownerUid: expectedOwnerUid,
    farmerName: typeof obj.farmerName === 'string' ? obj.farmerName : '',
    farmerMobile: typeof obj.farmerMobile === 'string' ? obj.farmerMobile : '',
    villageAddress: typeof obj.villageAddress === 'string' ? obj.villageAddress : '',
    date: typeof obj.date === 'string' && obj.date ? obj.date : getTodayIsoDate(),
    tractorOwnerName: typeof obj.tractorOwnerName === 'string' ? obj.tractorOwnerName : '',
    hourlyRate:
      typeof obj.hourlyRate === 'number' && Number.isFinite(obj.hourlyRate) && obj.hourlyRate >= 0
        ? obj.hourlyRate
        : DEFAULT_HOURLY_RATE_NPR,
    status: obj.status,
    startTime: typeof obj.startTime === 'number' ? obj.startTime : null,
    endTime: typeof obj.endTime === 'number' ? obj.endTime : null,
    accumulatedWorkingMs:
      typeof obj.accumulatedWorkingMs === 'number' && Number.isFinite(obj.accumulatedWorkingMs)
        ? Math.max(0, obj.accumulatedWorkingMs)
        : 0,
    currentSegmentStartMs:
      typeof obj.currentSegmentStartMs === 'number' && Number.isFinite(obj.currentSegmentStartMs)
        ? obj.currentSegmentStartMs
        : null,
    accumulatedPausedMs:
      typeof obj.accumulatedPausedMs === 'number' && Number.isFinite(obj.accumulatedPausedMs)
        ? Math.max(0, obj.accumulatedPausedMs)
        : 0,
    currentPauseStartMs:
      typeof obj.currentPauseStartMs === 'number' && Number.isFinite(obj.currentPauseStartMs)
        ? obj.currentPauseStartMs
        : null,
    pauseIntervals: Array.isArray(obj.pauseIntervals) ? obj.pauseIntervals : [],
    savedRecordId: typeof obj.savedRecordId === 'string' ? obj.savedRecordId : null,
    updatedAt: typeof obj.updatedAt === 'number' ? obj.updatedAt : Date.now(),
  };
}

export function formatTimeClock(epochMs: number | null | undefined): string {
  if (!epochMs || !Number.isFinite(epochMs)) return '--:--:--';
  try {
    return new Date(epochMs).toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    });
  } catch {
    const d = new Date(epochMs);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(
      d.getSeconds()
    ).padStart(2, '0')}`;
  }
}

export function formatReadableDuration(totalSeconds: number, isHindiLike = false): string {
  const { hours, minutes, seconds } = splitSecondsToDuration(totalSeconds);
  if (isHindiLike) {
    const parts: string[] = [];
    if (hours > 0) parts.push(`${hours} घंटा`);
    if (minutes > 0) parts.push(`${minutes} मिनट`);
    if (seconds > 0 || parts.length === 0) parts.push(`${seconds} सेकंड`);
    return parts.join(' ');
  }
  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0) parts.push(`${minutes}m`);
  if (seconds > 0 || parts.length === 0) parts.push(`${seconds}s`);
  return parts.join(' ');
}
