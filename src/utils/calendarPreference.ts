/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Global Calendar System Preference (BS vs AD)
 *
 * Persists user's chosen calendar mode ('bs' = Nepali Bikram Sambat, 'ad' = English Gregorian)
 * in localStorage so selecting once in Settings applies permanently across the entire app/APK.
 */

import { useEffect, useState } from 'react';
import { Language } from '../types';
import { localizeNumberString } from './universalTranslator';

export type CalendarSystem = 'bs' | 'ad';

export const CALENDAR_SYSTEM_STORAGE_KEY = 'ghaule_calendar_system_v1';

const listeners = new Set<(mode: CalendarSystem) => void>();

export const AD_MONTH_NAMES_EN = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export const AD_MONTH_NAMES_SHORT_EN = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export const AD_MONTH_NAMES_DEVANAGARI = [
  'जनवरी',
  'फरवरी',
  'मार्च',
  'अप्रैल',
  'मई',
  'जून',
  'जुलाई',
  'अगस्त',
  'सितंबर',
  'अक्टूबर',
  'नवंबर',
  'दिसंबर',
];

export const AD_MONTH_NAMES_NEPALI = [
  'जनवरी',
  'फेब्रुअरी',
  'मार्च',
  'अप्रिल',
  'मे',
  'जुन',
  'जुलाई',
  'अगस्ट',
  'सेप्टेम्बर',
  'अक्टोबर',
  'नोभेम्बर',
  'डिसेम्बर',
];

export function normalizeCalendarSystem(raw: unknown): CalendarSystem {
  return raw === 'ad' ? 'ad' : 'bs';
}

export function getStoredCalendarSystem(): CalendarSystem {
  if (typeof window === 'undefined') return 'bs';
  try {
    return normalizeCalendarSystem(window.localStorage.getItem(CALENDAR_SYSTEM_STORAGE_KEY));
  } catch {
    return 'bs';
  }
}

export function setStoredCalendarSystem(mode: CalendarSystem): void {
  const normalized = normalizeCalendarSystem(mode);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(CALENDAR_SYSTEM_STORAGE_KEY, normalized);
    } catch {
      // Ignore storage write errors
    }
  }
  listeners.forEach((fn) => {
    try {
      fn(normalized);
    } catch {
      // Ignore subscriber error
    }
  });
}

export function subscribeCalendarSystem(listener: (mode: CalendarSystem) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useCalendarSystem(): [CalendarSystem, (mode: CalendarSystem) => void] {
  const [mode, setMode] = useState<CalendarSystem>(() => getStoredCalendarSystem());

  useEffect(() => {
    setMode(getStoredCalendarSystem());
    return subscribeCalendarSystem((next) => setMode(next));
  }, []);

  return [mode, setStoredCalendarSystem];
}

export function getAdMonthName(month1to12: number, lang: Language = 'en', short = false): string {
  const idx = Math.max(0, Math.min(11, (month1to12 || 1) - 1));
  if (lang === 'ne') return AD_MONTH_NAMES_NEPALI[idx];
  if (lang === 'hi' || lang === 'bho' || lang === 'mai') return AD_MONTH_NAMES_DEVANAGARI[idx];
  return short ? AD_MONTH_NAMES_SHORT_EN[idx] : AD_MONTH_NAMES_EN[idx];
}

export function getAdDaysInMonth(year: number, month1to12: number): number {
  return new Date(Date.UTC(year, month1to12, 0)).getUTCDate();
}

export function getAdMonthFirstDayOfWeek(year: number, month1to12: number): number {
  return new Date(Date.UTC(year, month1to12 - 1, 1)).getUTCDay();
}

export function parseIsoDateParts(iso: string | undefined): { year: number; month: number; day: number } | null {
  if (!iso || typeof iso !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (match) {
    const year = parseInt(match[1], 10);
    const month = parseInt(match[2], 10);
    const day = parseInt(match[3], 10);
    if (year >= 1900 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return { year, month, day };
    }
  }
  const d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };
}

export function formatIsoAdDate(
  iso: string | undefined,
  lang: Language = 'en',
  includeSuffix = true
): string {
  const parts = parseIsoDateParts(iso);
  if (!parts) return '';
  const mName = getAdMonthName(parts.month, lang, lang === 'en');
  if (lang === 'en') {
    return `${parts.day} ${mName} ${parts.year}${includeSuffix ? ' AD' : ''}`;
  }
  const dStr = localizeNumberString(parts.day, lang);
  const yStr = localizeNumberString(parts.year, lang);
  return `${dStr} ${mName} ${yStr}${includeSuffix ? ' ई.सं.' : ''}`;
}
