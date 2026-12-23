/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CALENDAR_SYSTEM_STORAGE_KEY,
  formatIsoAdDate,
  getAdDaysInMonth,
  getAdMonthFirstDayOfWeek,
  getAdMonthName,
  getStoredCalendarSystem,
  normalizeCalendarSystem,
  parseIsoDateParts,
  setStoredCalendarSystem,
  subscribeCalendarSystem,
} from './calendarPreference';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

test('normalizeCalendarSystem defaults cleanly to bs and preserves ad', () => {
  assert.equal(normalizeCalendarSystem('ad'), 'ad');
  assert.equal(normalizeCalendarSystem('bs'), 'bs');
  assert.equal(normalizeCalendarSystem(undefined), 'bs');
  assert.equal(normalizeCalendarSystem('anything-else'), 'bs');
});

test('calendar system persists permanently in localStorage across reloads and notifies listeners', () => {
  const originalWindow = (globalThis as { window?: unknown }).window;
  const originalLocalStorage = (globalThis as { localStorage?: Storage }).localStorage;

  const memStorage = createMemoryStorage();
  const fakeWindow = {
    localStorage: memStorage,
    dispatchEvent: () => true,
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  Object.defineProperty(globalThis, 'localStorage', {
    value: memStorage,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'window', {
    value: fakeWindow,
    configurable: true,
    writable: true,
  });

  try {
    // Default before saving should be 'bs'
    assert.equal(getStoredCalendarSystem(), 'bs');

    const observed: string[] = [];
    const unsub = subscribeCalendarSystem((mode) => {
      observed.push(mode);
    });

    // Save AD once
    setStoredCalendarSystem('ad');
    assert.equal(memStorage.getItem(CALENDAR_SYSTEM_STORAGE_KEY), 'ad');
    assert.equal(getStoredCalendarSystem(), 'ad');
    assert.deepEqual(observed, ['ad']);

    // Simulate reload by clearing in-memory listeners and reading fresh from storage
    unsub();
    assert.equal(getStoredCalendarSystem(), 'ad');

    // Switch back to BS
    setStoredCalendarSystem('bs');
    assert.equal(memStorage.getItem(CALENDAR_SYSTEM_STORAGE_KEY), 'bs');
    assert.equal(getStoredCalendarSystem(), 'bs');
  } finally {
    Object.defineProperty(globalThis, 'localStorage', {
      value: originalLocalStorage,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: originalWindow,
      configurable: true,
      writable: true,
    });
  }
});

test('AD calendar date math handles leap years, non-leap years, and UTC formatting accurately', () => {
  // Leap year Feb 2024 vs non-leap year Feb 2026
  assert.equal(getAdDaysInMonth(2024, 2), 29);
  assert.equal(getAdDaysInMonth(2026, 2), 28);
  assert.equal(getAdDaysInMonth(2026, 4), 30);
  assert.equal(getAdDaysInMonth(2026, 12), 31);

  // 2026-11-01 is Sunday (0)
  assert.equal(getAdMonthFirstDayOfWeek(2026, 11), 0);
  // 2026-12-01 is Tuesday (2)
  assert.equal(getAdMonthFirstDayOfWeek(2026, 12), 2);

  const parsed = parseIsoDateParts('2026-12-22');
  assert.deepEqual(parsed, { year: 2026, month: 12, day: 22 });
  assert.equal(parseIsoDateParts('invalid-date'), null);

  assert.equal(formatIsoAdDate('2026-12-22', 'en'), '22 Dec 2026 AD');
  assert.equal(formatIsoAdDate('2026-12-22', 'en', false), '22 Dec 2026');
  assert.equal(getAdMonthName(12, 'en'), 'December');
  assert.equal(getAdMonthName(1, 'hi'), 'जनवरी');
});

test('Settings and all date-aware tools wire into the global calendar preference', () => {
  const root = process.cwd();
  const settingsSrc = fs.readFileSync(path.join(root, 'src/views/SettingsView.tsx'), 'utf8');
  const pickerSrc = fs.readFileSync(path.join(root, 'src/components/common/NepaliBSDatePicker.tsx'), 'utf8');
  const kjSrc = fs.readFileSync(path.join(root, 'src/components/tools/KhetJotaiCalculator.tsx'), 'utf8');
  const cbSrc = fs.readFileSync(path.join(root, 'src/components/tools/CarBookingManager.tsx'), 'utf8');
  const dtSrc = fs.readFileSync(path.join(root, 'src/components/tools/subtools/DateTools.tsx'), 'utf8');

  assert.match(settingsSrc, /settings-calendar-system-card/);
  assert.match(settingsSrc, /settings-calendar-\$\{opt\.id\}/);
  assert.match(settingsSrc, /id: 'bs'/);
  assert.match(settingsSrc, /id: 'ad'/);
  assert.match(pickerSrc, /useCalendarSystem/);
  assert.match(pickerSrc, /data-calendar-system/);
  assert.match(kjSrc, /useCalendarSystem/);
  assert.match(kjSrc, /NepaliBSDatePicker/);
  assert.match(cbSrc, /useCalendarSystem/);
  assert.match(cbSrc, /NepaliBSDatePicker/);
  assert.match(dtSrc, /useCalendarSystem/);
});
