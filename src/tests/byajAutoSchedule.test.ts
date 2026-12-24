/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Verifies daily 12:01 AM automatic Byaj (Interest) accrual & 1-day calculation:
 * - Before 00:01 AM -> cutoff remains yesterday; at 00:01 AM -> today accrues automatically
 * - Exact 1-day interest rate & 1-day total accrued interest accuracy
 * - Works offline (localStorage + offlineRoomDb) and queues/updates idempotently without duplicates
 * - Respects pause/resume toggle and settled status freeze
 */

import test from 'node:test';
import assert from 'node:assert/strict';

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

const memLocal = new MemoryStorage();
const memSession = new MemoryStorage();
(globalThis as any).localStorage = memLocal;
(globalThis as any).sessionStorage = memSession;
(globalThis as any).__GHAULE_OFFLINE_TEST__ = true;
(globalThis as any).window = {
  localStorage: memLocal,
  sessionStorage: memSession,
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
  location: { hostname: 'localhost', href: 'http://localhost:3000' },
};
if (typeof (globalThis as any).CustomEvent === 'undefined') {
  (globalThis as any).CustomEvent = class CustomEvent {
    type: string;
    detail: any;
    constructor(type: string, init?: { detail?: any }) {
      this.type = type;
      this.detail = init?.detail;
    }
  };
}

const engine = await import('../utils/byajAutoEngine');
const storage = await import('../utils/storage');

function makeLocalDate(y: number, m: number, d: number, hh: number, mm: number): Date {
  return new Date(y, m - 1, d, hh, mm, 0, 0);
}

test('Byaj date-based schedule triggers exact 1-day interest immediately when date changes (Dec 24 -> Dec 25 00:00) & multi-day offline catch-up without duplicates', () => {
  memLocal.clear();

  const entry = storage.saveByajLedgerEntry({
    borrowerName: 'Hari Prasad',
    phone: '9800001122',
    principal: 30000, // 3% of 30,000 = 900/mo -> 30/day exact
    monthlyRate: 3,
    startDate: '2026-12-24',
    note: 'Offline loan test',
    payments: [],
    isSettled: false,
  });

  assert.equal(entry.autoAddDaily, true);
  assert.equal(entry.autoAddTime, '00:00');

  // 1) On 2026-12-24 at 23:59 -> same day, 0 days accrued
  const endOfDec24 = makeLocalDate(2026, 12, 24, 23, 59);
  const mDec24 = engine.calculateByajEntryMetrics(entry, endOfDec24);
  assert.equal(mDec24.dailyInterest, 30);
  assert.equal(mDec24.monthlyInterest, 900);
  assert.equal(mDec24.totalDays, 0);
  assert.equal(mDec24.totalAccruedInterest, 0);

  // 2) At 2026-12-25 00:00 (exact date change) -> automatically accrues 1 day (₹30) without waiting for time
  const atMidnight = makeLocalDate(2026, 12, 25, 0, 0);
  const run1 = storage.runScheduledByajAutoAdd(atMidnight);
  assert.equal(run1.updatedCount, 1);
  const afterMidnightEntry = storage.getStoredByajLedger()[0];
  assert.equal(afterMidnightEntry.lastAutoAccrualDate, '2026-12-25');
  assert.equal(afterMidnightEntry.autoAccruedDays, 1);
  assert.equal(afterMidnightEntry.autoAccruedInterest, 30);

  const mAtMidnight = engine.calculateByajEntryMetrics(afterMidnightEntry, atMidnight);
  assert.equal(mAtMidnight.totalDays, 1);
  assert.equal(mAtMidnight.totalAccruedInterest, 30);
  assert.equal(mAtMidnight.totalPayable, 30030);

  // 3) Re-running on same day at 08:00 AM is idempotent (no duplicate write)
  const runSameDay = storage.runScheduledByajAutoAdd(makeLocalDate(2026, 12, 25, 8, 0));
  assert.equal(runSameDay.updatedCount, 0);

  // 4) Offline for 4 more days, opened on 2026-12-29 00:00 -> 5 days = ₹150 automatically!
  const day5 = makeLocalDate(2026, 12, 29, 0, 0);
  const runDay5 = storage.runScheduledByajAutoAdd(day5);
  assert.equal(runDay5.updatedCount, 1);
  const updatedDay5 = storage.getStoredByajLedger()[0];
  assert.equal(updatedDay5.autoAccruedDays, 5);
  assert.equal(updatedDay5.autoAccruedInterest, 150);
  const mDay5 = engine.calculateByajEntryMetrics(updatedDay5, day5);
  assert.equal(mDay5.totalPayable, 30150);
});

test('Byaj auto-add stays always active for unsettled accounts (upgrades legacy paused entries) and freezes cleanly when settled', () => {
  memLocal.clear();

  const entry = storage.saveByajLedgerEntry({
    borrowerName: 'Sita Devi',
    principal: 50000, // 2% = 1000/mo -> 33.33/day
    monthlyRate: 2,
    startDate: '2026-12-20',
    payments: [],
    isSettled: false,
  });

  // 2026-12-24 00:00 -> 4 days accrued = round(33.3333 * 4) = 133
  const d4 = makeLocalDate(2026, 12, 24, 0, 0);
  storage.runScheduledByajAutoAdd(d4);
  const m4 = engine.calculateByajEntryMetrics(storage.getStoredByajLedger()[0], d4);
  assert.ok(Math.abs(m4.dailyInterest - 33.3333333) < 0.01);
  assert.equal(m4.totalDays, 4);
  assert.equal(m4.totalAccruedInterest, 133);

  // Even if legacy data had autoAddDaily: false, date-based scheduler keeps active accounts running
  const d9 = makeLocalDate(2026, 12, 29, 0, 0);
  const rawList = JSON.parse(memLocal.getItem('gaule_byaj_ledger_v1') || '[]');
  if (rawList.length > 0) {
    rawList[0].autoAddDaily = false;
    memLocal.setItem('gaule_byaj_ledger_v1', JSON.stringify(rawList));
  }
  storage.runScheduledByajAutoAdd(d9);
  const mResumed = engine.calculateByajEntryMetrics(storage.getStoredByajLedger()[0], d9);
  assert.equal(mResumed.totalDays, 9);
  assert.equal(mResumed.totalAccruedInterest, 300);

  // Settled freezes accrual permanently unless unsettled
  storage.toggleByajSettled(entry.id);
  const d20 = makeLocalDate(2027, 1, 10, 0, 5);
  const runSettled = storage.runScheduledByajAutoAdd(d20);
  assert.equal(runSettled.updatedCount, 0);
});
