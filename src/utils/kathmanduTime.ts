/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Asia/Kathmandu Timezone Helpers for Daily Active Users (DAU) & Operational Logs
 * Nepal Standard Time is UTC+05:45 with no DST.
 */

export const KATHMANDU_TIMEZONE = 'Asia/Kathmandu';

export function getKathmanduDateKey(epochMs: number = Date.now()): string {
  const safeMs = Number.isFinite(epochMs) ? epochMs : Date.now();
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: KATHMANDU_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(safeMs));

    const year = parts.find((p) => p.type === 'year')?.value;
    const month = parts.find((p) => p.type === 'month')?.value;
    const day = parts.find((p) => p.type === 'day')?.value;
    if (year && month && day) {
      return `${year}-${month}-${day}`;
    }
  } catch {
    // Deterministic fallback to UTC+05:45 offset
  }
  const NPT_OFFSET_MS = (5 * 60 + 45) * 60 * 1000;
  return new Date(safeMs + NPT_OFFSET_MS).toISOString().slice(0, 10);
}

export function isSameKathmanduDay(aMs: number | null | undefined, bMs: number = Date.now()): boolean {
  if (!aMs || !Number.isFinite(aMs)) return false;
  return getKathmanduDateKey(aMs) === getKathmanduDateKey(bMs);
}

export function formatKathmanduDateTime(epochMs: number | null | undefined): string {
  if (!epochMs || !Number.isFinite(epochMs)) return '—';
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: KATHMANDU_TIMEZONE,
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(epochMs));
  } catch {
    return new Date(epochMs).toISOString();
  }
}

export function formatKathmanduDate(epochMs: number | null | undefined): string {
  if (!epochMs || !Number.isFinite(epochMs)) return '—';
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: KATHMANDU_TIMEZONE,
      year: 'numeric',
      month: 'short',
      day: '2-digit',
    }).format(new Date(epochMs));
  } catch {
    return new Date(epochMs).toISOString().slice(0, 10);
  }
}

export function computeUniqueKathmanduDau(
  entries: Array<{ uid?: string; lastActiveDateKathmandu?: string; lastActiveAt?: number | null }>,
  referenceEpochMs: number = Date.now()
): { dateKey: string; uniqueUids: Set<string>; count: number } {
  const dateKey = getKathmanduDateKey(referenceEpochMs);
  const uniqueUids = new Set<string>();
  for (const item of entries) {
    const uid = typeof item.uid === 'string' ? item.uid.trim() : '';
    if (!uid || uid.startsWith('guest_')) continue;
    const matchesDate =
      item.lastActiveDateKathmandu === dateKey ||
      (typeof item.lastActiveAt === 'number' && getKathmanduDateKey(item.lastActiveAt) === dateKey);
    if (matchesDate) {
      uniqueUids.add(uid);
    }
  }
  return { dateKey, uniqueUids, count: uniqueUids.size };
}
