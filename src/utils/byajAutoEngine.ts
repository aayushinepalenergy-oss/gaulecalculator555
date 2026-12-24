import { ByajLedgerEntry, Language } from '../types';

export const DEFAULT_BYAJ_AUTO_TIME = '00:01';

export interface ByajComputedMetrics {
  totalDays: number;
  months: number;
  remDays: number;
  monthlyInterest: number;
  dailyInterest: number;
  totalAccruedInterest: number;
  totalPaidInterest: number;
  totalPaidPrincipal: number;
  remainingPrincipal: number;
  remainingInterest: number;
  totalPayable: number;
  cutoffIso: string;
  scheduledTime: string;
  isAutoEnabled: boolean;
}

export function normalizeByajAutoTime(value?: string): string {
  if (!value || typeof value !== 'string') return DEFAULT_BYAJ_AUTO_TIME;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  return match ? `${match[1]}:${match[2]}` : DEFAULT_BYAJ_AUTO_TIME;
}

export function getLocalTodayIso(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getLocalHHMM(now: Date = new Date()): string {
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function shiftByajIsoDate(iso: string, deltaDays: number): string {
  const baseMs = Date.parse(`${iso}T00:00:00Z`);
  const safeMs = Number.isFinite(baseMs) ? baseMs : Date.now();
  const next = new Date(safeMs + deltaDays * 86400000);
  return next.toISOString().split('T')[0];
}

export function normalizeIsoDateOnly(input?: string, fallbackDate: Date = new Date()): string {
  if (input && typeof input === 'string') {
    const clean = input.trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
      return clean;
    }
    const parsed = new Date(input);
    if (!Number.isNaN(parsed.getTime())) {
      return getLocalTodayIso(parsed);
    }
  }
  return getLocalTodayIso(fallbackDate);
}

export function diffByajIsoDays(startIso: string, endIso: string): number {
  const s = Date.parse(`${startIso}T00:00:00Z`);
  const e = Date.parse(`${endIso}T00:00:00Z`);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return 0;
  return Math.round((e - s) / 86400000);
}

/**
 * Returns the latest calendar date (YYYY-MM-DD) for which daily interest has triggered.
 * At default 00:01 (12:01 AM):
 * - 00:00 AM -> yesterday (not yet 12:01 AM)
 * - 00:01 AM .. 23:59 PM -> today (12:01 AM has arrived!)
 */
export function computeByajCutoffIso(
  scheduledHHMM: string = DEFAULT_BYAJ_AUTO_TIME,
  now: Date = new Date()
): string {
  const todayIso = getLocalTodayIso(now);
  const currentHHMM = getLocalHHMM(now);
  const target = normalizeByajAutoTime(scheduledHHMM);
  return currentHHMM >= target ? todayIso : shiftByajIsoDate(todayIso, -1);
}

export function formatByajAutoTimeDisplay(hhmm?: string, language: Language = 'hi'): string {
  const normalized = normalizeByajAutoTime(hhmm);
  const [hStr, mStr] = normalized.split(':');
  const h24 = parseInt(hStr, 10);
  const isPM = h24 >= 12;
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const timeStr = `${h12}:${mStr}`;

  if (h24 === 0 && mStr === '01') {
    if (language === 'en') return '12:01 AM';
    if (language === 'ne') return 'राति 12:01 AM';
    if (language === 'bho') return 'रात 12:01 AM';
    if (language === 'mai') return 'राति 12:01 AM';
    return 'रात 12:01 AM';
  }
  const suffix = isPM ? 'PM' : 'AM';
  return `${timeStr} ${suffix}`;
}

export function calculateByajEntryMetrics(
  entry: ByajLedgerEntry,
  now: Date = new Date()
): ByajComputedMetrics {
  const startIso = normalizeIsoDateOnly(entry.startDate, now);
  const scheduledTime = normalizeByajAutoTime(entry.autoAddTime);
  const isAutoEnabled = entry.autoAddDaily !== false;
  const cutoffIso = computeByajCutoffIso(scheduledTime, now);

  let effectiveEndIso = cutoffIso;
  if (entry.isSettled) {
    effectiveEndIso = normalizeIsoDateOnly(
      entry.settledDate || entry.lastAutoAccrualDate || (entry.updatedAt ? getLocalTodayIso(new Date(entry.updatedAt)) : undefined),
      now
    );
  } else if (!isAutoEnabled) {
    effectiveEndIso = normalizeIsoDateOnly(
      entry.pausedAtDate || entry.lastAutoAccrualDate || startIso,
      now
    );
  }

  const totalDays = diffByajIsoDays(startIso, effectiveEndIso);
  const months = Math.floor(totalDays / 30);
  const remDays = totalDays % 30;

  const principal = Math.max(0, Number(entry.principal) || 0);
  const monthlyRate = Math.max(0, Number(entry.monthlyRate) || 0);
  const monthlyInterest = (principal * monthlyRate) / 100;
  const dailyInterest = monthlyInterest / 30;
  const totalAccruedInterest = Math.round(monthlyInterest * months + dailyInterest * remDays);

  const totalPaidInterest = (entry.payments || [])
    .filter((p) => p.type === 'interest')
    .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

  const totalPaidPrincipal = (entry.payments || [])
    .filter((p) => p.type === 'principal')
    .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

  const remainingPrincipal = Math.max(0, principal - totalPaidPrincipal);
  const remainingInterest = Math.max(0, totalAccruedInterest - totalPaidInterest);
  const totalPayable = remainingPrincipal + remainingInterest;

  return {
    totalDays,
    months,
    remDays,
    monthlyInterest,
    dailyInterest,
    totalAccruedInterest,
    totalPaidInterest,
    totalPaidPrincipal,
    remainingPrincipal,
    remainingInterest,
    totalPayable,
    cutoffIso: effectiveEndIso,
    scheduledTime,
    isAutoEnabled,
  };
}
