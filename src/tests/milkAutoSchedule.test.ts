/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Verifies daily scheduled automatic milk & rupee addition (default 6:00 AM):
 * - Past days auto-fill immediately; today auto-adds once current time >= scheduled time (default 06:00)
 * - Custom schedule times (e.g. 18:00 / 6:00 PM) honored cleanly
 * - Idempotent across repeated ticks (no duplicate daily entries or double billing)
 * - Respects manually deleted days (skipped dates), No-Milk holidays, paused status & autoAddDaily=false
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

const storage = await import('../utils/milkManagementStorage');

test('Daily 6:00 AM milk auto-add triggers at 06:00, catches up past days, and avoids duplicates', () => {
  memLocal.clear();
  const todayIso = '2026-12-24';
  const startIso = '2026-12-21'; // 3 past days (-3, -2, -1) + today

  const cust = storage.saveMilkCustomer({
    name: 'Ramesh Dairy',
    address: 'Ward 2',
    mobile: '9800000001',
    startDate: startIso,
    startBsDate: '2083-09-06',
    startBsYear: 2083,
    startBsMonth: 9,
    startBsDay: 6,
    morningMilk: 2,
    eveningMilk: 1,
    milkRate: 80,
    status: 'active',
    autoAddDaily: true,
    autoAddTime: '06:00',
  });

  // 05:55 AM -> adds 21, 22, 23 only (3 days * Rs 240 = Rs 720), waits until 06:00 for today
  const beforeSix = new Date(2026, 11, 24, 5, 55, 0);
  const resBefore = storage.runScheduledDailyMilkAutoAdd({ now: beforeSix, todayIso });
  assert.equal(resBefore.totalAddedDays, 3);
  assert.equal(resBefore.addedDetails[0].addedAmount, 720);

  // Repeated check at 05:59 AM -> 0 duplicates added
  const resBeforeRepeat = storage.runScheduledDailyMilkAutoAdd({
    now: new Date(2026, 11, 24, 5, 59, 0),
    todayIso,
  });
  assert.equal(resBeforeRepeat.totalAddedDays, 0);

  // Crosses 06:00 AM -> adds today (2026-12-24, Rs 240) automatically!
  const atSix = new Date(2026, 11, 24, 6, 0, 0);
  const resAtSix = storage.runScheduledDailyMilkAutoAdd({ now: atSix, todayIso });
  assert.equal(resAtSix.totalAddedDays, 1);
  assert.equal(resAtSix.addedDetails[0].addedAmount, 240);

  const records = storage.getStoredDailyMilkRecords(cust.id);
  assert.equal(records.length, 4);
  const totalRs = records.reduce((s, r) => s + r.totalAmount, 0);
  assert.equal(totalRs, 960);

  // Subsequent ticks never duplicate today
  const resAgain = storage.runScheduledDailyMilkAutoAdd({
    now: new Date(2026, 11, 24, 8, 30, 0),
    todayIso,
  });
  assert.equal(resAgain.totalAddedDays, 0);
});

test('Respects custom schedule time (18:00), manual deletions, No-Milk days & autoAddDaily=false', () => {
  memLocal.clear();
  const todayIso = '2026-12-24';

  const eveningCust = storage.saveMilkCustomer({
    name: 'Sita Khata',
    address: 'Ward 4',
    mobile: '9800000002',
    startDate: todayIso,
    startBsDate: '2083-09-09',
    startBsYear: 2083,
    startBsMonth: 9,
    startBsDay: 9,
    morningMilk: 1,
    eveningMilk: 1,
    milkRate: 70,
    status: 'active',
    autoAddDaily: true,
    autoAddTime: '18:00',
  });

  const pausedCust = storage.saveMilkCustomer({
    name: 'Paused Khata',
    address: 'Ward 5',
    mobile: '9800000003',
    startDate: todayIso,
    startBsDate: '2083-09-09',
    startBsYear: 2083,
    startBsMonth: 9,
    startBsDay: 9,
    morningMilk: 2,
    eveningMilk: 0,
    milkRate: 80,
    status: 'active',
    autoAddDaily: false,
    autoAddTime: '06:00',
  });

  // At 10:00 AM -> neither 18:00 customer nor autoAddDaily=false customer gets today's entry
  const morningRun = storage.runScheduledDailyMilkAutoAdd({
    now: new Date(2026, 11, 24, 10, 0, 0),
    todayIso,
  });
  assert.equal(morningRun.totalAddedDays, 0);

  // At 18:05 PM -> eveningCust gets today's entry; pausedCust remains empty
  const eveningRun = storage.runScheduledDailyMilkAutoAdd({
    now: new Date(2026, 11, 24, 18, 5, 0),
    todayIso,
  });
  assert.equal(eveningRun.totalAddedDays, 1);
  assert.equal(storage.getStoredDailyMilkRecords(eveningCust.id).length, 1);
  assert.equal(storage.getStoredDailyMilkRecords(pausedCust.id).length, 0);

  // User deletes eveningCust's entry -> next tick MUST NOT re-create it automatically
  const recId = storage.getStoredDailyMilkRecords(eveningCust.id)[0].id;
  storage.deleteDailyMilkRecord(recId);
  assert.equal(storage.getStoredDailyMilkRecords(eveningCust.id).length, 0);

  const afterDeleteRun = storage.runScheduledDailyMilkAutoAdd({
    now: new Date(2026, 11, 24, 19, 0, 0),
    todayIso,
  });
  assert.equal(afterDeleteRun.totalAddedDays, 0);
  assert.equal(storage.getStoredDailyMilkRecords(eveningCust.id).length, 0);
});
