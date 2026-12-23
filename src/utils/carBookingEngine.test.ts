import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildCarBookingRecord,
  calculateCarBookingBalances,
  computeCarBookingStats,
  filterCarBookings,
  formatCarBookingCallUrl,
  formatCarBookingWhatsAppMessage,
  formatCarBookingWhatsAppUrl,
  formatJourneyTime12h,
  generateCarBookingId,
  validateCarBookingInput,
} from './carBookingEngine';
import {
  deleteCarBookingForPrefix,
  getCarBookingPrefixForUid,
  readCarBookingsForPrefix,
  StorageLike,
  upsertCarBookingForPrefix,
} from './carBookingStorage';
import { isValidAppView } from './navigationSession';

class MemoryStorage implements StorageLike {
  private map = new Map<string, string>();
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, v);
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
}

test('calculateCarBookingBalances computes Remaining = Total - Advance cleanly', () => {
  const b1 = calculateCarBookingBalances(5000, 1500);
  assert.equal(b1.totalAmount, 5000);
  assert.equal(b1.advanceAmount, 1500);
  assert.equal(b1.remainingBalance, 3500);
  assert.equal(b1.overpaidAmount, 0);
  assert.equal(b1.paymentStatus, 'partial');

  const b2 = calculateCarBookingBalances(4000, 0);
  assert.equal(b2.remainingBalance, 4000);
  assert.equal(b2.paymentStatus, 'unpaid');

  const b3 = calculateCarBookingBalances(3500, 3500);
  assert.equal(b3.remainingBalance, 0);
  assert.equal(b3.paymentStatus, 'paid');

  const b4 = calculateCarBookingBalances(3000, 3500);
  assert.equal(b4.remainingBalance, 0);
  assert.equal(b4.overpaidAmount, 500);
  assert.equal(b4.paymentStatus, 'paid');
});

test('generateCarBookingId produces unique Firestore-safe Booking IDs', () => {
  const ids = new Set<string>();
  for (let i = 0; i < 30; i += 1) {
    const id = generateCarBookingId(1796486000000);
    assert.match(id, /^CB-\d{8}-[A-Z2-9]{4}$/);
    ids.add(id);
  }
  assert.ok(ids.size >= 28);
});

test('validateCarBookingInput rejects missing required fields and passes complete booking', () => {
  const badName = validateCarBookingInput({
    customerName: '',
    customerMobile: '9811223344',
    customerAddress: 'Janakpur',
    fromLocation: 'Janakpur',
    toLocation: 'Kathmandu',
    journeyDate: '2026-12-10',
    journeyTime: '08:30',
    journeyPurpose: 'Family Trip',
    totalAmount: '8500',
    advanceAmount: '2000',
  });
  assert.equal(badName.valid, false);
  assert.equal(badName.errorField, 'customerName');

  const badPrice = validateCarBookingInput({
    customerName: 'Suresh Yadav',
    customerMobile: '9811223344',
    customerAddress: 'Janakpur',
    fromLocation: 'Janakpur',
    toLocation: 'Kathmandu',
    journeyDate: '2026-12-10',
    journeyTime: '08:30',
    journeyPurpose: 'Family Trip',
    totalAmount: '0',
    advanceAmount: '0',
  });
  assert.equal(badPrice.valid, false);
  assert.equal(badPrice.errorField, 'totalAmount');

  const good = validateCarBookingInput({
    customerName: 'Suresh Yadav',
    customerMobile: '9811223344',
    customerAddress: 'Janakpur Dham',
    fromLocation: 'Janakpur',
    toLocation: 'Kathmandu',
    journeyDate: '2026-12-10',
    journeyTime: '08:30',
    journeyPurpose: 'Hospital Visit',
    totalAmount: '8500',
    advanceAmount: '2500',
  });
  assert.equal(good.valid, true);
});

test('Per-UID Car Booking storage isolates User A vs User B and updates idempotently', () => {
  const storage = new MemoryStorage();
  const uidA = 'uid_car_user_A';
  const uidB = 'uid_car_user_B';
  const prefixA = getCarBookingPrefixForUid(uidA);
  const prefixB = getCarBookingPrefixForPrefixSafe(uidB);

  const recA = buildCarBookingRecord(
    {
      customerName: 'Mahesh Sah',
      customerMobile: '9812345001',
      customerAddress: 'Birgunj',
      fromLocation: 'Birgunj',
      toLocation: 'Pokhara',
      journeyDate: '2026-12-12',
      journeyTime: '06:15',
      journeyPurpose: 'Wedding',
      totalAmount: 12000,
      advanceAmount: 4000,
    },
    uidA
  );

  upsertCarBookingForPrefix(prefixA, uidA, recA, storage);
  assert.equal(readCarBookingsForPrefix(prefixA, uidA, storage).length, 1);
  assert.equal(readCarBookingsForPrefix(prefixB, uidB, storage).length, 0);

  // Edit recalculates remaining balance without creating a duplicate booking
  const updatedA = buildCarBookingRecord(
    {
      ...recA,
      advanceAmount: 7000,
      bookingStatus: 'completed',
    },
    uidA,
    { existingRecord: recA }
  );
  const res = upsertCarBookingForPrefix(prefixA, uidA, updatedA, storage);
  assert.equal(res.isUpdate, true);
  assert.equal(res.allRecords.length, 1);
  assert.equal(res.saved.remainingBalance, 5000);
  assert.equal(res.saved.paymentStatus, 'partial');
  assert.equal(res.saved.bookingStatus, 'completed');

  deleteCarBookingForPrefix(prefixA, uidA, recA.id, storage);
  assert.equal(readCarBookingsForPrefix(prefixA, uidA, storage).length, 0);
});

function getCarBookingPrefixForPrefixSafe(uid: string): string {
  return getCarBookingPrefixForUid(uid);
}

test('Filtering, dashboard stats, tel call link, and WhatsApp communication formatting', () => {
  const r1 = buildCarBookingRecord(
    {
      customerName: 'Ramesh Mandal',
      customerMobile: '9814455667',
      customerAddress: 'Lahan',
      fromLocation: 'Lahan',
      toLocation: 'Kathmandu',
      journeyDate: '2026-12-15',
      journeyBsDate: '2083-08-29',
      journeyTime: '07:00',
      journeyPurpose: 'Business',
      totalAmount: 9000,
      advanceAmount: 3000,
      bookingStatus: 'upcoming',
    },
    'u1'
  );
  const r2 = buildCarBookingRecord(
    {
      customerName: 'Anita Sharma',
      customerMobile: '9800112233',
      customerAddress: 'Butwal',
      fromLocation: 'Butwal',
      toLocation: 'Lumbini',
      journeyDate: '2026-12-16',
      journeyTime: '14:30',
      journeyPurpose: 'Temple Darshan',
      totalAmount: 4500,
      advanceAmount: 4500,
      bookingStatus: 'completed',
    },
    'u1'
  );

  const stats = computeCarBookingStats([r1, r2]);
  assert.equal(stats.totalBookings, 2);
  assert.equal(stats.upcomingCount, 1);
  assert.equal(stats.completedCount, 1);
  assert.equal(stats.totalBookingValue, 13500);
  assert.equal(stats.totalAdvanceReceived, 7500);
  assert.equal(stats.totalRemainingBalance, 6000);

  assert.equal(filterCarBookings([r1, r2], 'Lumbini').length, 1);
  assert.equal(filterCarBookings([r1, r2], r1.id).length, 1);
  assert.equal(filterCarBookings([r1, r2], '', 'completed').length, 1);

  assert.equal(formatCarBookingCallUrl('9814455667'), 'tel:9814455667');
  assert.equal(formatJourneyTime12h('14:30'), '02:30 PM');

  const waMsg = formatCarBookingWhatsAppMessage(r1, 'hi');
  assert.ok(waMsg.includes(r1.id));
  assert.ok(waMsg.includes('Lahan → Kathmandu'));
  assert.ok(waMsg.includes('6,000'));
  assert.ok(formatCarBookingWhatsAppUrl(r1, 'hi').startsWith('https://wa.me/9779814455667?text='));
});

test('Car Booking is placed inside Khata (NotebookView) and excluded from ToolsView grid', () => {
  assert.equal(isValidAppView('notebook_car'), true);

  const rootDir = path.resolve(process.cwd());
  const toolsViewSrc = fs.readFileSync(path.join(rootDir, 'src/views/ToolsView.tsx'), 'utf8');
  const notebookViewSrc = fs.readFileSync(path.join(rootDir, 'src/views/NotebookView.tsx'), 'utf8');
  const appSrc = fs.readFileSync(path.join(rootDir, 'src/App.tsx'), 'utf8');

  assert.ok(toolsViewSrc.includes("KHATA_MOVED_TOOL_IDS = new Set<string>(['car-booking'])"));
  assert.ok(toolsViewSrc.includes('!KHATA_MOVED_TOOL_IDS.has(tool.id)'));

  assert.ok(notebookViewSrc.includes("data-testid=\"khata-tab-car-booking\""));
  assert.ok(notebookViewSrc.includes('<CarBookingManager'));

  assert.ok(appSrc.includes("navigateTo('notebook_car')"));
  assert.ok(appSrc.includes("currentView === 'notebook_car'"));
});

test('CarBookingManager form provides synchronized Nepali Date (BS) and English Date (AD) inputs', () => {
  const rootDir = path.resolve(process.cwd());
  const cbSrc = fs.readFileSync(path.join(rootDir, 'src/components/tools/CarBookingManager.tsx'), 'utf8');

  assert.ok(cbSrc.includes("import { NepaliBSDatePicker } from '../common/NepaliBSDatePicker'"));
  assert.ok(cbSrc.includes('data-testid="cb-dual-date-section"'));
  assert.ok(cbSrc.includes('<NepaliBSDatePicker'));
  assert.ok(cbSrc.includes('id="cb-journey-date"'));
  assert.ok(cbSrc.includes('Nepali Date (BS)'));
  assert.ok(cbSrc.includes('English Date (AD)'));
});
