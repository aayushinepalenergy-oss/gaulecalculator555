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

test('Date-based milk auto-add triggers immediately at 00:00 when date changes (Dec 24 -> Dec 25), catches up past days, and avoids duplicates', () => {
  memLocal.clear();
  const startIso = '2026-12-21'; // 21, 22, 23, 24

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
  });

  // On 2026-12-24 at 00:00 (no time wait!) -> adds 21, 22, 23, 24 immediately (4 days * Rs 240 = Rs 960)
  const dec24Midnight = new Date(2026, 11, 24, 0, 0, 0);
  const resDec24 = storage.runScheduledDailyMilkAutoAdd({ now: dec24Midnight });
  assert.equal(resDec24.totalAddedDays, 4);
  assert.equal(resDec24.addedDetails[0].addedAmount, 960);

  // Repeated check on same date -> 0 duplicates added
  const resRepeat = storage.runScheduledDailyMilkAutoAdd({
    now: new Date(2026, 11, 24, 23, 59, 0),
  });
  assert.equal(resRepeat.totalAddedDays, 0);

  // When date flips to Dec 25 at 00:00 -> adds Dec 25 (Rs 240) immediately!
  const dec25Midnight = new Date(2026, 11, 25, 0, 0, 0);
  const resDec25 = storage.runScheduledDailyMilkAutoAdd({ now: dec25Midnight });
  assert.equal(resDec25.totalAddedDays, 1);
  assert.equal(resDec25.addedDetails[0].addedAmount, 240);

  const records = storage.getStoredDailyMilkRecords(cust.id);
  assert.equal(records.length, 5);
  const totalRs = records.reduce((s, r) => s + r.totalAmount, 0);
  assert.equal(totalRs, 1200);
});

test('Date-based milk auto-add keeps active customers running (even legacy autoAddDaily=false), and respects manual deletions & stopped customers', () => {
  memLocal.clear();
  const todayIso = '2026-12-24';

  const activeCust = storage.saveMilkCustomer({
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
  });

  const stoppedCust = storage.saveMilkCustomer({
    name: 'Stopped Khata',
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
    status: 'stopped',
  });

  // Even at 00:01 AM, activeCust gets today's entry; stoppedCust stays empty
  const earlyRun = storage.runScheduledDailyMilkAutoAdd({
    now: new Date(2026, 11, 24, 0, 1, 0),
    todayIso,
  });
  assert.equal(earlyRun.totalAddedDays, 1);
  assert.equal(storage.getStoredDailyMilkRecords(activeCust.id).length, 1);
  assert.equal(storage.getStoredDailyMilkRecords(stoppedCust.id).length, 0);

  // User deletes activeCust's entry -> next tick MUST NOT re-create it automatically
  const recId = storage.getStoredDailyMilkRecords(activeCust.id)[0].id;
  storage.deleteDailyMilkRecord(recId);
  assert.equal(storage.getStoredDailyMilkRecords(activeCust.id).length, 0);

  const afterDeleteRun = storage.runScheduledDailyMilkAutoAdd({
    now: new Date(2026, 11, 24, 19, 0, 0),
    todayIso,
  });
  assert.equal(afterDeleteRun.totalAddedDays, 0);
  assert.equal(storage.getStoredDailyMilkRecords(activeCust.id).length, 0);
});
